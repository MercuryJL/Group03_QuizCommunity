require('dotenv').config({ path: '.env.local' });

const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { initializeApp, getApps, cert, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

const app = express();
const port = Number(process.env.PORT || 3000);
const sessions = new Map();

function initializeFirebase() {
    if (getApps().length) return;
    const options = {};
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        options.credential = cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON));
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        options.credential = applicationDefault();
    } else {
        throw new Error('Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.');
    }
    if (process.env.FIREBASE_PROJECT_ID) options.projectId = process.env.FIREBASE_PROJECT_ID;
    initializeApp(options);
}

const db = () => getFirestore();
const timestamp = () => new Date().toISOString();
const userRef = (id) => db().collection('users').doc(String(id));
const usernameRef = (username) => db().collection('username_index').doc(crypto.createHash('sha256').update(username.toLowerCase()).digest('hex'));
const publicUser = (user) => ({ id: user.id, first_name: user.first_name || '', last_name: user.last_name || '', username: user.username });
const usernamePattern = /^(?=[a-zA-Z0-9._-]{3,20}$)(?!.*[._-]{2})[a-zA-Z0-9][a-zA-Z0-9._-]*[a-zA-Z0-9]$/;

app.use(express.json({ limit: '12mb' }));
app.use(express.static(__dirname));
// The game engine: GitHub Pages copies it to vendor/, the local server serves it from node_modules.
app.get('/vendor/phaser.min.js', (_req, res) => res.sendFile(path.join(__dirname, 'node_modules', 'phaser', 'dist', 'phaser.min.js')));

function setSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, userId);
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `quiz_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}`);
}
function sessionToken(req) {
    return (req.headers.cookie || '').split(';').map((part) => part.trim())
        .find((part) => part.startsWith('quiz_session='))?.slice('quiz_session='.length);
}
function clearSession(req, res) {
    const token = sessionToken(req);
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', 'quiz_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}
// Log a user out everywhere (after a suspension or ban).
function endSessions(userId) {
    for (const [token, id] of sessions) if (id === userId) sessions.delete(token);
}
// Why a suspended or banned account can't log in, or '' when it can.
function blockedMessage(user) {
    if (user.banned) return 'This account is banned.' + (user.ban_reason ? ' Reason: ' + user.ban_reason : '');
    if (user.suspended_until && Date.parse(user.suspended_until) > Date.now()) {
        const until = new Date(user.suspended_until).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return 'This account is suspended until ' + until + '.' + (user.suspend_reason ? ' Reason: ' + user.suspend_reason : '');
    }
    return '';
}
function requireSession(req, res, next) {
    const userId = sessions.get(sessionToken(req));
    if (!userId) return res.status(401).json({ error: 'Please log in to continue.' });
    req.userId = userId;
    next();
}
async function allFriendships() {
    const snapshot = await db().collection('friendships').get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}
app.get('/api/firebase-config', (_req, res) => {
    if (!process.env.FIREBASE_API_KEY) return res.status(503).json({ error: 'Firebase Authentication API key is not configured.' });
    res.json({ apiKey: process.env.FIREBASE_API_KEY });
});

app.post('/api/register', async (req, res) => {
    const first_name = String(req.body.firstName || '').trim();
    const last_name = String(req.body.lastName || '').trim();
    const username = String(req.body.username || '').trim();
    const idToken = String(req.body.idToken || '');
    if (!first_name || !last_name || !username || !idToken) return res.status(400).json({ error: 'Name, username, and Firebase sign-in are required.' });
    if (!usernamePattern.test(username)) return res.status(400).json({ error: 'Username must be 3-20 characters and use only letters, numbers, dots, underscores, or hyphens.' });
    try {
        const identity = await getAuth().verifyIdToken(idToken);
        const usernameKey = username.toLowerCase();
        const userId = identity.uid;
        const user = { id: userId, email: identity.email || '', first_name, last_name, username, username_lower: usernameKey,
            created_at: timestamp() };
        await db().runTransaction(async (tx) => {
            const index = usernameRef(usernameKey);
            const [indexSnap, accountSnap] = await Promise.all([tx.get(index), tx.get(userRef(userId))]);
            if (indexSnap.exists || accountSnap.exists) throw Object.assign(new Error('duplicate'), { code: 'USERNAME_EXISTS' });
            tx.create(index, { user_id: userId });
            tx.create(userRef(userId), user);
        });
        setSession(res, userId);
        res.status(201).json({ ok: true });
    } catch (error) {
        if (error.code === 'USERNAME_EXISTS') return res.status(409).json({ error: 'That username is already registered.' });
        if (error.code === 'auth/invalid-id-token' || error.code === 'auth/id-token-expired') return res.status(401).json({ error: 'Your Firebase sign-in expired. Please register again.' });
        console.error('Registration failed:', error.message);
        res.status(500).json({ error: 'Unable to register right now.' });
    }
});

app.post('/api/login', async (req, res) => {
    const idToken = String(req.body.idToken || '');
    if (!idToken) return res.status(400).json({ error: 'Firebase sign-in is required.' });
    try {
        const identity = await getAuth().verifyIdToken(idToken);
        const snap = await userRef(identity.uid).get();
        if (!snap.exists) return res.status(403).json({ error: 'This Firebase account does not have a Quiz Community profile. Register first.' });
        const user = snap.data();
        const blocked = blockedMessage(user);
        if (blocked) return res.status(403).json({ error: blocked });
        await userRef(identity.uid).update({ last_login_at: timestamp() });
        setSession(res, identity.uid);
        res.json({ ok: true, admin: user.role === 'admin' });
    } catch (error) {
        if (error.code === 'auth/invalid-id-token' || error.code === 'auth/id-token-expired') return res.status(401).json({ error: 'Your Firebase sign-in expired. Please sign in again.' });
        console.error('Login failed:', error.message);
        res.status(500).json({ error: 'Unable to log in right now.' });
    }
});

app.post('/api/logout', requireSession, (req, res) => { clearSession(req, res); res.json({ ok: true }); });
app.get('/api/me', requireSession, async (req, res) => {
    try {
        const snap = await userRef(req.userId).get();
        if (!snap.exists) return res.status(401).json({ error: 'Account not found.' });
        const user = snap.data();
        const mediaRef = userRef(req.userId).collection('profile_media');
        const [profilePhoto, coverPhoto] = await Promise.all([mediaRef.doc('profile').get(), mediaRef.doc('cover').get()]);
        res.json({ user: { ...publicUser(user), profile_photo: profilePhoto.data()?.data || '', cover_photo: coverPhoto.data()?.data || '' } });
    } catch (error) { console.error('Profile lookup failed:', error.message); res.status(500).json({ error: 'Unable to load profile.' }); }
});

app.patch('/api/me/photos', requireSession, async (req, res) => {
    const updates = {};
    for (const [field, value] of [['profile_photo', req.body.profilePhoto], ['cover_photo', req.body.coverPhoto]]) {
        if (value === undefined) continue;
        if (typeof value !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) || value.length > 900000) {
            return res.status(400).json({ error: 'Choose a valid image smaller than 1 MB after resizing.' });
        }
        updates[field] = value;
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Choose a profile or cover photo to save.' });
    try {
        await Promise.all(Object.entries(updates).map(([field, data]) => {
            const photoType = field === 'profile_photo' ? 'profile' : 'cover';
            return userRef(req.userId).collection('profile_media').doc(photoType).set({ data, updated_at: timestamp() });
        }));
        res.json({ ok: true });
    } catch (error) {
        console.error('Profile photo update failed:', error.message);
        res.status(500).json({ error: 'Unable to save this photo right now.' });
    }
});

app.get('/api/quiz-folders', requireSession, async (req, res) => {
    try {
        const snapshot = await db().collection('quiz_folders').where('user_id', '==', req.userId).get();
        const folders = snapshot.docs.map((doc) => {
            const folder = doc.data();
            return { id: doc.id, name: folder.name, is_public: folder.is_public, created_at: folder.created_at,
                files: [] };
        });
        folders.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
        res.json({ folders });
    } catch (error) { console.error('Quiz folder lookup failed:', error.message); res.status(500).json({ error: 'Unable to load quiz folders.' }); }
});

app.post('/api/quiz-folders', requireSession, async (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Enter a folder name.' });
    if (name.length > 40) return res.status(400).json({ error: 'Folder names must be 40 characters or fewer.' });
    try {
        const existing = await db().collection('quiz_folders').where('user_id', '==', req.userId).get();
        if (existing.docs.some((doc) => doc.data().name_lower === name.toLowerCase())) return res.status(409).json({ error: 'A folder with that name already exists.' });
        const data = { user_id: req.userId, name, name_lower: name.toLowerCase(), is_public: req.body.isPublic === true, created_at: timestamp() };
        const ref = await db().collection('quiz_folders').add(data);
        res.status(201).json({ folder: { id: ref.id, name, is_public: data.is_public, created_at: data.created_at, files: [] } });
    } catch (error) { console.error('Quiz folder creation failed:', error.message); res.status(500).json({ error: 'Unable to create quiz folder.' }); }
});

app.patch('/api/quiz-folders/:folderId', requireSession, async (req, res) => {
    if (typeof req.body.isPublic !== 'boolean') return res.status(400).json({ error: 'Choose public or private visibility.' });
    try {
        const ref = db().collection('quiz_folders').doc(req.params.folderId);
        const snap = await ref.get();
        if (!snap.exists || snap.data().user_id !== req.userId) return res.status(404).json({ error: 'Folder not found.' });
        await ref.update({ is_public: req.body.isPublic });
        res.json({ folder: { id: snap.id, name: snap.data().name, is_public: req.body.isPublic, created_at: snap.data().created_at } });
    } catch (error) { console.error('Quiz folder visibility update failed:', error.message); res.status(500).json({ error: 'Unable to update folder visibility.' }); }
});
app.delete('/api/quiz-folders/:folderId', requireSession, async (req, res) => {
    try {
        const ref = db().collection('quiz_folders').doc(req.params.folderId);
        const snap = await ref.get();
        if (!snap.exists || snap.data().user_id !== req.userId) return res.status(404).json({ error: 'Folder not found.' });
        await ref.delete();
        res.json({ ok: true });
    } catch (error) { console.error('Quiz folder deletion failed:', error.message); res.status(500).json({ error: 'Unable to delete quiz folder.' }); }
});

app.get('/api/public-folders', requireSession, async (req, res) => {
    try {
        const snapshot = await db().collection('quiz_folders').where('is_public', '==', true).get();
        const folders = await Promise.all(snapshot.docs.map(async (doc) => {
            const folder = doc.data();
            if (folder.hidden) return null; // hidden by an admin
            const userSnap = await userRef(folder.user_id).get();
            if (!userSnap.exists) return null;
            const user = userSnap.data();
            return { id: doc.id, name: folder.name, created_at: folder.created_at, user_id: user.id, mine: user.id === req.userId,
                first_name: user.first_name || '', last_name: user.last_name || '', username: user.username, file_count: (await db().collection("quizzes").where("folder_id", "==", doc.id).where("status", "==", "ready").count().get()).data().count };
        }));
        res.json({ folders: folders.filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)) });
    } catch (error) { console.error('Public folder lookup failed:', error.message); res.status(500).json({ error: 'Unable to load public folders.' }); }
});

app.get('/api/users', requireSession, async (req, res) => {
    const query = String(req.query.query || '').trim().toLowerCase();
    if (query.length < 2) return res.status(400).json({ error: 'Enter at least 2 characters to search.' });
    try {
        const [users, friendships] = await Promise.all([db().collection('users').get(), allFriendships()]);
        const related = new Set(friendships.filter((f) => f.status === 'pending' || f.status === 'accepted')
            .filter((f) => f.user_id === req.userId || f.friend_id === req.userId)
            .map((f) => f.user_id === req.userId ? f.friend_id : f.user_id));
        const matches = users.docs.map((doc) => doc.data()).filter((u) => u.id !== req.userId && u.role !== 'admin' && u.username_lower.includes(query) && !related.has(u.id))
            .sort((a, b) => a.username.localeCompare(b.username)).slice(0, 10).map(publicUser);
        res.json({ users: matches });
    } catch (error) { console.error('User search failed:', error.message); res.status(500).json({ error: 'Unable to search users.' }); }
});
app.get('/api/friends', requireSession, async (req, res) => {
    try {
        const friendships = await allFriendships();
        const mine = friendships.filter((f) => (f.user_id === req.userId || f.friend_id === req.userId));
        const resolve = async (id) => { const snap = await userRef(id).get(); return snap.exists ? publicUser(snap.data()) : null; };
        const friends = [], incoming = [], outgoing = [];
        for (const f of mine) {
            const other = f.user_id === req.userId ? f.friend_id : f.user_id;
            const user = await resolve(other);
            if (!user) continue;
            if (f.status === 'accepted') friends.push(user);
            else if (f.requester_id === req.userId) outgoing.push({ ...user, created_at: f.created_at });
            else incoming.push({ ...user, created_at: f.created_at });
        }
        friends.sort((a, b) => a.username.localeCompare(b.username));
        res.json({ friends, incoming: incoming.sort((a, b) => b.created_at.localeCompare(a.created_at)), outgoing: outgoing.sort((a, b) => b.created_at.localeCompare(a.created_at)) });
    } catch (error) { console.error('Friends lookup failed:', error.message); res.status(500).json({ error: 'Unable to load friends.' }); }
});
app.post('/api/friends', requireSession, async (req, res) => {
    const username = String(req.body.username || '').trim();
    if (!username) return res.status(400).json({ error: 'Enter a username.' });
    try {
        const index = await usernameRef(username).get();
        if (!index.exists) return res.status(404).json({ error: 'No account found with that username.' });
        const friendId = index.data().user_id;
        if (friendId === req.userId) return res.status(400).json({ error: 'You cannot add yourself.' });
        const [user_id, friend_id] = [req.userId, friendId].sort();
        const ref = db().collection('friendships').doc(`${user_id}_${friend_id}`);
        await db().runTransaction(async (tx) => {
            const existing = await tx.get(ref);
            if (!existing.exists) tx.create(ref, { user_id, friend_id, requester_id: req.userId, status: 'pending', created_at: timestamp() });
        });
        res.status(201).json({ ok: true, pending: true });
    } catch (error) { console.error('Adding friend failed:', error.message); res.status(500).json({ error: 'Unable to add friend.' }); }
});
app.patch('/api/friends/:friendId/accept', requireSession, async (req, res) => {
    try {
        const [user_id, friend_id] = [req.userId, req.params.friendId].sort();
        const ref = db().collection('friendships').doc(`${user_id}_${friend_id}`);
        const snap = await ref.get();
        if (!snap.exists || snap.data().status !== 'pending' || snap.data().requester_id === req.userId) return res.status(404).json({ error: 'No pending friend request found.' });
        await ref.update({ status: 'accepted' });
        res.json({ ok: true });
    } catch (error) { console.error('Accepting friend request failed:', error.message); res.status(500).json({ error: 'Unable to accept friend request.' }); }
});
app.delete('/api/friends/:friendId', requireSession, async (req, res) => {
    try {
        const [user_id, friend_id] = [req.userId, req.params.friendId].sort();
        await db().collection('friendships').doc(`${user_id}_${friend_id}`).delete();
        res.json({ ok: true });
    } catch (error) { console.error('Removing friend failed:', error.message); res.status(500).json({ error: 'Unable to remove friend.' }); }
});

const quizApi = require('./quiz-api')(app, { db, requireSession, userRef, publicUser, timestamp });
require('./admin-api')(app, { db, requireSession, userRef, timestamp, endSessions, ...quizApi });

app.get('/api/health', async (_req, res) => {
    try { await db().collection('users').limit(1).get(); res.json({ ok: true, database: 'connected' }); }
    catch { res.status(503).json({ ok: false, database: 'disconnected' }); }
});
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'login_register.html')));

try {
    initializeFirebase();
    app.listen(port, () => console.log(`Quiz Community running at http://localhost:${port} (Firestore)`));
} catch (error) {
    console.error(`Could not initialize Firebase: ${error.message}`);
    process.exitCode = 1;
}
