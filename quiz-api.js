// Quizzes, lobbies and game results.
// Mounted from server.js: require('./quiz-api')(app, helpers)
const crypto = require('node:crypto');
const { writeQuestions } = require('./quiz-writer');

const TYPES = ['Multiple Choice', 'True or False', 'Fill in the blank'];
const COUNTS = [10, 20, 30];
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_PLAYERS = 8;
const SECONDS_PER_QUESTION = 20;

module.exports = function mountQuizApi(app, { db, requireSession, userRef, publicUser, timestamp }) {
    const quizzes = () => db().collection('quizzes');
    const folders = () => db().collection('quiz_folders');
    // Uploaded files stay in memory only, so 'Make new ones' can ask the AI again (gone after a restart).
    const sourceFiles = new Map();

    async function loadUser(id) {
        const snap = await userRef(id).get();
        return snap.exists ? publicUser(snap.data()) : null;
    }
    async function loadFolder(folderId) {
        const snap = await folders().doc(String(folderId)).get();
        return snap.exists ? { id: snap.id, ...snap.data() } : null;
    }
    // a folder an admin hid stays visible to its owner only
    const canSeeFolder = (folder, userId) => folder && (folder.user_id === userId || (folder.is_public === true && folder.hidden !== true));

    async function loadQuiz(quizId) {
        const snap = await quizzes().doc(String(quizId)).get();
        return snap.exists ? { id: snap.id, ...snap.data() } : null;
    }
    async function quizForUser(quizId, userId) {
        const quiz = await loadQuiz(quizId);
        if (!quiz) return null;
        if (quiz.user_id === userId) return quiz;
        const folder = await loadFolder(quiz.folder_id);
        return canSeeFolder(folder, userId) && quiz.status === 'ready' ? quiz : null;
    }
    const quizSummary = (quiz) => ({ id: quiz.id, name: quiz.name, type: quiz.type, status: quiz.status,
        question_count: (quiz.questions || []).length, source_file: quiz.source_file || '', folder_id: quiz.folder_id,
        user_id: quiz.user_id, created_at: quiz.created_at });

    function cleanQuestions(list, type) {
        if (!Array.isArray(list) || !list.length) throw new Error('A quiz needs at least one question.');
        if (list.length > 50) throw new Error('A quiz can have at most 50 questions.');
        return list.map((q, i) => {
            const text = String(q.text || '').trim().slice(0, 300);
            const answer = String(q.answer || '').trim().slice(0, 120);
            if (!text || !answer) throw new Error(`Question ${i + 1} needs a question and an answer.`);
            let choices = [];
            if (type === 'Multiple Choice') {
                choices = (Array.isArray(q.choices) ? q.choices : []).map((c) => String(c || '').trim().slice(0, 120)).filter(Boolean);
                if (choices.length < 2 || choices.length > 4) throw new Error(`Question ${i + 1} needs 2 to 4 choices.`);
                if (!choices.includes(answer)) throw new Error(`Question ${i + 1}: mark one choice as the right answer.`);
            } else if (type === 'True or False') {
                choices = ['True', 'False'];
                if (!choices.includes(answer)) throw new Error(`Question ${i + 1}: the answer must be True or False.`);
            }
            return { id: String(q.id || crypto.randomBytes(6).toString('hex')), text, choices, answer };
        });
    }

    // ---------- Scoring (one place, used by solo and multiplayer) ----------
    const TOWER_HEARTS = 3, HEART_BONUS = 100;
    // Right answer = 100 points + up to 20 for speed. Knowing beats fast hands: the speed bonus stays small.
    function normal(text) { return String(text || '').trim().toLowerCase().replace(/\s+/g, ' '); }
    function closeEnough(given, answer) {
        const a = normal(given), b = normal(answer);
        if (a === b) return true;
        if (b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
        // one typo allowed on longer words (Levenshtein distance <= 1)
        let i = 0, j = 0, edits = 0;
        while (i < a.length && j < b.length) {
            if (a[i] === b[j]) { i++; j++; continue; }
            if (++edits > 1) return false;
            if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
        }
        return edits + (a.length - i) + (b.length - j) <= 1;
    }
    function scoreRun(quiz, answers) {
        const given = new Map((Array.isArray(answers) ? answers : []).map((a) => [String(a.questionId), a]));
        let correct = 0, points = 0;
        const review = quiz.questions.map((q, index) => {
            const a = given.get(q.id) || {};
            const answer = a.answer == null ? '' : String(a.answer).slice(0, 200);
            const ms = Math.max(0, Number(a.ms) || 0);
            const right = answer !== '' && (quiz.type === 'Fill in the blank' ? closeEnough(answer, q.answer) : answer === q.answer);
            if (right) {
                correct++;
                const tries = Math.max(1, Number(a.tries) || 1);
                const speed = Math.max(0, Math.round(20 * (1 - ms / (SECONDS_PER_QUESTION * 1000))));
                points += Math.max(40, 100 - (tries - 1) * 20) + speed;
            }
            return { number: index + 1, text: q.text, given: answer, answer: q.answer, right };
        });
        // Typing Defense: 3 tower hearts; each question not answered right in time costs one (the slime reached the
        // tower). Hearts left at the end = +100 each. Worked out here from the answers, never taken from the browser.
        let heartBonus = 0;
        if (quiz.type === 'Fill in the blank') heartBonus = HEART_BONUS * Math.max(0, TOWER_HEARTS - (quiz.questions.length - correct));
        points += heartBonus;
        return { correct, total: quiz.questions.length, points, heart_bonus: heartBonus, review };
    }

    // ---------- Quizzes ----------
    app.get('/api/quiz-folders/:folderId/quizzes', requireSession, async (req, res) => {
        try {
            const folder = await loadFolder(req.params.folderId);
            if (!canSeeFolder(folder, req.userId)) return res.status(404).json({ error: 'Folder not found.' });
            const owner = await loadUser(folder.user_id);
            const snap = await quizzes().where('folder_id', '==', folder.id).get();
            const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
                .filter((q) => folder.user_id === req.userId || q.status === 'ready')
                .sort((a, b) => a.created_at.localeCompare(b.created_at)).map(quizSummary);
            res.json({ folder: { id: folder.id, name: folder.name, is_public: folder.is_public, mine: folder.user_id === req.userId,
                owner: owner ? owner.username : '' }, quizzes: list });
        } catch (error) { console.error('Folder quizzes failed:', error.message); res.status(500).json({ error: 'Unable to load this folder.' }); }
    });

    app.post('/api/quizzes/generate', requireSession, async (req, res) => {
        const fileName = String(req.body.fileName || '').trim();
        const name = String(req.body.name || '').trim().slice(0, 80);
        const type = String(req.body.type || '');
        const count = Number(req.body.count);
        const folderId = String(req.body.folderId || '');
        const data = String(req.body.fileData || '');
        if (!fileName || !data) return res.status(400).json({ error: 'Choose a PDF or DOCX file first.', field: 'file' });
        const ext = fileName.toLowerCase().split('.').pop();
        if (!['pdf', 'docx'].includes(ext)) return res.status(400).json({ error: 'That file type is not supported. Upload a PDF or DOCX file.', field: 'file' });
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length > MAX_FILE_BYTES) return res.status(400).json({ error: 'That file is bigger than 8 MB. Upload a smaller file.', field: 'file' });
        const magic = bytes.subarray(0, 4).toString('latin1');
        if ((ext === 'pdf' && magic !== '%PDF') || (ext === 'docx' && !magic.startsWith('PK'))) {
            return res.status(400).json({ error: 'This file looks damaged or is not a real ' + ext.toUpperCase() + '. Try saving it again.', field: 'file' });
        }
        if (!name) return res.status(400).json({ error: 'Give the quiz a name.', field: 'name' });
        if (!TYPES.includes(type)) return res.status(400).json({ error: 'Choose a game type.', field: 'type' });
        if (!COUNTS.includes(count)) return res.status(400).json({ error: 'Choose 10, 20 or 30 questions.', field: 'count' });
        try {
            const folder = await loadFolder(folderId);
            if (!folder || folder.user_id !== req.userId) return res.status(400).json({ error: 'Choose one of your folders to save the quiz in.', field: 'folder' });
            let written;
            try { written = await writeQuestions({ fileName, bytes, type, count }); }
            catch (error) { return res.status(502).json({ error: error.userMessage || 'Unable to make the quiz right now.' }); }
            const questions = cleanQuestions(written.questions, type);
            const quiz = { user_id: req.userId, folder_id: folder.id, name, type, status: 'draft', source_file: fileName,
                questions, created_at: timestamp() };
            const ref = await quizzes().add(quiz);
            sourceFiles.set(ref.id, { fileName, bytes });
            if (sourceFiles.size > 50) sourceFiles.delete(sourceFiles.keys().next().value);
            res.status(201).json({ quiz: { ...quizSummary({ id: ref.id, ...quiz }), questions, folder_name: folder.name } });
        } catch (error) { console.error('Quiz generation failed:', error.message); res.status(500).json({ error: 'Unable to make the quiz right now.' }); }
    });

    app.get('/api/quizzes/:quizId', requireSession, async (req, res) => {
        try {
            const quiz = await quizForUser(req.params.quizId, req.userId);
            if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
            const [folder, owner] = await Promise.all([loadFolder(quiz.folder_id), loadUser(quiz.user_id)]);
            const best = await db().collection('quiz_results').where('quiz_id', '==', quiz.id).where('user_id', '==', req.userId).get();
            res.json({ quiz: { ...quizSummary(quiz), questions: quiz.questions, folder_name: folder ? folder.name : '',
                owner: owner ? owner.username : '', mine: quiz.user_id === req.userId,
                best_points: best.docs.reduce((m, d) => Math.max(m, d.data().points || 0), 0) } });
        } catch (error) { console.error('Quiz lookup failed:', error.message); res.status(500).json({ error: 'Unable to load the quiz.' }); }
    });

    app.put('/api/quizzes/:quizId', requireSession, async (req, res) => {
        try {
            const quiz = await loadQuiz(req.params.quizId);
            if (!quiz || quiz.user_id !== req.userId) return res.status(404).json({ error: 'Quiz not found.' });
            const questions = cleanQuestions(req.body.questions, quiz.type);
            await quizzes().doc(quiz.id).update({ questions, status: 'ready' });
            res.json({ quiz: { ...quizSummary({ ...quiz, questions, status: 'ready' }), questions } });
        } catch (error) {
            if (error.message && /question|choice|answer/i.test(error.message)) return res.status(400).json({ error: error.message });
            console.error('Quiz save failed:', error.message); res.status(500).json({ error: 'Unable to save the quiz.' });
        }
    });

    app.post('/api/quizzes/:quizId/regenerate', requireSession, async (req, res) => {
        try {
            const quiz = await loadQuiz(req.params.quizId);
            if (!quiz || quiz.user_id !== req.userId) return res.status(404).json({ error: 'Quiz not found.' });
            const file = sourceFiles.get(quiz.id);
            if (!file) return res.status(409).json({ error: 'To make new questions, make the quiz again from the file (the server only keeps files until it restarts).' });
            let written;
            try { written = await writeQuestions({ fileName: file.fileName, bytes: file.bytes, type: quiz.type, count: quiz.questions.length || 10 }); }
            catch (error) { return res.status(502).json({ error: error.userMessage || 'Unable to make new questions.' }); }
            res.json({ questions: cleanQuestions(written.questions, quiz.type) });
        } catch (error) { console.error('Regenerate failed:', error.message); res.status(500).json({ error: 'Unable to make new questions.' }); }
    });

    app.delete('/api/quizzes/:quizId', requireSession, async (req, res) => {
        try {
            const quiz = await loadQuiz(req.params.quizId);
            if (!quiz || quiz.user_id !== req.userId) return res.status(404).json({ error: 'Quiz not found.' });
            await quizzes().doc(quiz.id).delete();
            res.json({ ok: true });
        } catch (error) { console.error('Quiz delete failed:', error.message); res.status(500).json({ error: 'Unable to delete the quiz.' }); }
    });

    // ---------- Solo results ----------
    app.post('/api/quizzes/:quizId/results', requireSession, async (req, res) => {
        try {
            const quiz = await quizForUser(req.params.quizId, req.userId);
            if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
            const run = scoreRun(quiz, req.body.answers);
            const old = await db().collection('quiz_results').where('quiz_id', '==', quiz.id).where('user_id', '==', req.userId).get();
            const best = old.docs.reduce((m, d) => Math.max(m, d.data().points || 0), 0);
            await db().collection('quiz_results').add({ quiz_id: quiz.id, user_id: req.userId, correct: run.correct,
                total: run.total, points: run.points, mode: 'solo', created_at: timestamp() });
            res.json({ result: { ...run, quiz_name: quiz.name, mode: 'solo', best_points: Math.max(best, run.points), new_best: run.points > best } });
        } catch (error) { console.error('Saving result failed:', error.message); res.status(500).json({ error: 'Unable to save your result.' }); }
    });

    // ---------- Lobbies (kept in server memory: one classroom, one server) ----------
    const lobbies = new Map();
    const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
    function newCode() {
        let code;
        do {
            const pick = () => LETTERS[crypto.randomInt(LETTERS.length)];
            code = `${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}`;
        } while (lobbies.has(code));
        return code;
    }
    function findLobby(code) { return lobbies.get(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{3})(.{3})$/, '$1-$2')); }
    // An admin ended this game: every call about it answers with the admin's message.
    function ended(lobby, res) {
        if (!lobby || lobby.status !== 'ended') return false;
        res.status(410).json({ error: lobby.end_message, ended: true });
        return true;
    }
    function isFriend(friendships, a, b) { return friendships.some((f) => f.status === 'accepted' && ((f.user_id === a && f.friend_id === b) || (f.user_id === b && f.friend_id === a))); }
    function lobbyView(lobby, userId) {
        const role = lobby.host.id === userId ? 'host' : lobby.players.some((p) => p.id === userId) ? 'player'
            : lobby.requests.some((p) => p.id === userId) ? 'asking' : 'none';
        return { code: lobby.code, role, status: lobby.status, host: lobby.host, quiz: lobby.quiz,
            players: lobby.players.map((p) => ({ ...p, done: lobby.results.has(p.id) })), max_players: MAX_PLAYERS,
            requests: role === 'host' ? lobby.requests : [], invited: role === 'host' ? [...lobby.invited] : [],
            done_count: lobby.results.size };
    }
    // ---------- the room moment: how the room did on the same questions ----------
    // marks: questionId -> Map(userId -> right). Right / wrong is worked out here with the scoring rule, never taken
    // from the browser.
    function markAnswers(lobby, quiz, answers, userId) {
        const byId = new Map(quiz.questions.map((q) => [q.id, q]));
        for (const a of Array.isArray(answers) ? answers : []) {
            const q = byId.get(String(a && a.questionId));
            if (!q) continue;
            const answer = a.answer == null ? '' : String(a.answer).slice(0, 200);
            const right = answer !== '' && (quiz.type === 'Fill in the blank' ? closeEnough(answer, q.answer) : answer === q.answer);
            if (!lobby.marks.has(q.id)) lobby.marks.set(q.id, new Map());
            lobby.marks.get(q.id).set(userId, right);
        }
    }
    // One line about the room for these questions (default: the whole quiz). Kinds, best first:
    // only_you (you were the only one of 2+ who got one), hardest (fewest got it), everyone (all got all), ahead (no one
    // else has reached these questions yet).
    function roomMoment(lobby, quiz, userId, questionIds) {
        const ids = questionIds ? new Set(questionIds.map(String)) : null;
        const rows = quiz.questions.map((q, index) => {
            const m = lobby.marks.get(q.id) || new Map();
            const values = [...m.values()];
            return { number: index + 1, text: q.text, answer: q.answer, answered: values.length,
                right: values.filter(Boolean).length, mine: m.get(userId) };
        }).filter((r) => (!ids || ids.has(quiz.questions[r.number - 1].id)) && r.answered >= 2);
        const base = { players: lobby.players.filter((p) => !hasLeft(lobby, p)).length, questions: rows.length };
        if (!rows.length) return { kind: 'ahead', ...base };
        const pick = (r, kind) => ({ kind, number: r.number, text: r.text, answer: r.answer, right: r.right, answered: r.answered, ...base });
        const onlyYou = rows.find((r) => r.mine === true && r.right === 1);
        if (onlyYou) return pick(onlyYou, 'only_you');
        const hardest = rows.slice().sort((a, b) => a.right / a.answered - b.right / b.answered || a.right - b.right || a.number - b.number)[0];
        if (hardest.right === hardest.answered) return { kind: 'everyone', answered: Math.min(...rows.map((r) => r.answered)), ...base };
        return pick(hardest, 'hardest');
    }

    // A player who closed the game: no progress for GONE_MS while the game runs. The game sends progress every second
    // (the race), so 45 s of silence means the tab is gone. They stop holding up "Waiting for the others".
    const GONE_MS = 45000;
    function seen(lobby, userId) { if (lobby.seen) lobby.seen.set(userId, Date.now()); }
    // Left = quit on purpose (Quit button, or the tab closed: the page sends /quit as it unloads) or silent for GONE_MS.
    // A player who finished never counts as left.
    function hasLeft(lobby, p) {
        if (lobby.results.has(p.id) || lobby.status === 'waiting') return false;
        if (lobby.quit && lobby.quit.has(p.id)) return true;
        return lobby.status === 'done' || (lobby.seen.get(p.id) || lobby.started) < Date.now() - GONE_MS;
    }
    function leftNames(lobby) { return lobby.players.filter((p) => hasLeft(lobby, p)).map((p) => p.first_name || p.username); }
    function checkDone(lobby) {
        if (lobby.status !== 'playing') return;
        const waitingOn = lobby.players.filter((p) => !lobby.results.has(p.id) && !hasLeft(lobby, p));
        if (lobby.results.size > 0 && waitingOn.length === 0) lobby.status = 'done';
    }

    // Lobbies older than 3 hours are cleared.
    setInterval(() => { const cut = Date.now() - 3 * 3600 * 1000; for (const [code, l] of lobbies) if (l.created < cut) lobbies.delete(code); }, 600000).unref();

    app.post('/api/lobbies', requireSession, async (req, res) => {
        try {
            const quiz = await quizForUser(req.body.quizId, req.userId);
            if (!quiz || quiz.status !== 'ready') return res.status(404).json({ error: 'Quiz not found.' });
            const host = await loadUser(req.userId);
            for (const [code, l] of lobbies) if (l.host.id === req.userId && l.status === 'waiting') lobbies.delete(code);
            const lobby = { code: newCode(), host, quiz: { id: quiz.id, name: quiz.name, type: quiz.type, question_count: quiz.questions.length },
                players: [host], requests: [], invited: new Set(), status: 'waiting', results: new Map(), progress: new Map(), marks: new Map(), created: Date.now() };
            lobbies.set(lobby.code, lobby);
            res.status(201).json({ lobby: lobbyView(lobby, req.userId) });
        } catch (error) { console.error('Lobby create failed:', error.message); res.status(500).json({ error: 'Unable to make a lobby.' }); }
    });

    app.get('/api/lobbies/:code', requireSession, (req, res) => {
        const lobby = findLobby(req.params.code);
        if (!lobby) return res.status(404).json({ error: 'No game with this ID. Check the letters with the host.', closed: true });
        if (ended(lobby, res)) return;
        const view = lobbyView(lobby, req.userId);
        if (view.role === 'none') return res.status(404).json({ error: 'You are not in this game anymore.', closed: true });
        res.json({ lobby: view });
    });

    app.post('/api/lobbies/:code/join', requireSession, async (req, res) => {
        const lobby = findLobby(req.params.code);
        if (!lobby) return res.status(404).json({ error: 'No game with this ID. Check the letters with the host.' });
        if (ended(lobby, res)) return;
        if (lobby.status !== 'waiting') return res.status(409).json({ error: 'This game has already started.' });
        if (lobby.players.some((p) => p.id === req.userId) || lobby.requests.some((p) => p.id === req.userId)) return res.json({ lobby: lobbyView(lobby, req.userId) });
        if (lobby.players.length >= MAX_PLAYERS) return res.status(409).json({ error: 'This lobby is full.' });
        const me = await loadUser(req.userId);
        if (lobby.invited.has(req.userId)) { lobby.players.push(me); lobby.invited.delete(req.userId); }
        else lobby.requests.push(me);
        res.json({ lobby: lobbyView(lobby, req.userId) });
    });

    app.post('/api/lobbies/:code/leave', requireSession, (req, res) => {
        const lobby = findLobby(req.params.code);
        if (!lobby) return res.json({ ok: true });
        if (lobby.host.id === req.userId) { lobbies.delete(lobby.code); return res.json({ ok: true }); }
        lobby.requests = lobby.requests.filter((p) => p.id !== req.userId);
        if (lobby.status === 'waiting') lobby.players = lobby.players.filter((p) => p.id !== req.userId);
        res.json({ ok: true });
    });

    // Quit in the middle of a game (the in-game Quit button, or the page closing). The lobby stays for the others, even
    // when the host quits; the player's answers never count. Before the game starts this is the same as Leave.
    app.post('/api/lobbies/:code/quit', requireSession, (req, res) => {
        const lobby = findLobby(req.params.code);
        if (!lobby || !lobby.players.some((p) => p.id === req.userId)) return res.json({ ok: true });
        if (lobby.status !== 'playing' || lobby.results.has(req.userId)) return res.json({ ok: true });
        lobby.quit.set(req.userId, Date.now());
        checkDone(lobby);
        res.json({ ok: true });
    });

    function hostOnly(req, res) {
        const lobby = findLobby(req.params.code);
        if (!lobby || lobby.host.id !== req.userId) { res.status(404).json({ error: 'Lobby not found.' }); return null; }
        return lobby;
    }
    app.post('/api/lobbies/:code/admit', requireSession, (req, res) => {
        const lobby = hostOnly(req, res); if (!lobby) return;
        const person = lobby.requests.find((p) => p.id === String(req.body.userId));
        if (!person) return res.status(404).json({ error: 'That request is gone.' });
        if (lobby.players.length >= MAX_PLAYERS) return res.status(409).json({ error: 'The lobby is full.' });
        lobby.requests = lobby.requests.filter((p) => p.id !== person.id);
        lobby.players.push(person);
        res.json({ lobby: lobbyView(lobby, req.userId) });
    });
    app.post('/api/lobbies/:code/remove', requireSession, (req, res) => {
        const lobby = hostOnly(req, res); if (!lobby) return;
        const id = String(req.body.userId);
        if (id === lobby.host.id) return res.status(400).json({ error: 'The host cannot be removed.' });
        lobby.players = lobby.players.filter((p) => p.id !== id);
        lobby.requests = lobby.requests.filter((p) => p.id !== id);
        res.json({ lobby: lobbyView(lobby, req.userId) });
    });
    app.post('/api/lobbies/:code/invite', requireSession, async (req, res) => {
        const lobby = hostOnly(req, res); if (!lobby) return;
        try {
            const id = String(req.body.userId);
            const friendships = await db().collection('friendships').get();
            if (!isFriend(friendships.docs.map((d) => d.data()), req.userId, id)) return res.status(400).json({ error: 'You can only invite friends.' });
            lobby.invited.add(id);
            res.json({ lobby: lobbyView(lobby, req.userId) });
        } catch (error) { console.error('Invite failed:', error.message); res.status(500).json({ error: 'Unable to invite.' }); }
    });
    app.post('/api/lobbies/:code/start', requireSession, (req, res) => {
        const lobby = hostOnly(req, res); if (!lobby) return;
        if (lobby.status !== 'waiting') return res.status(409).json({ error: 'The game has already started.' });
        lobby.status = 'playing';
        lobby.started = Date.now();
        lobby.seen = new Map();
        lobby.quit = new Map();
        lobby.requests = [];
        res.json({ lobby: lobbyView(lobby, req.userId) });
    });

    app.get('/api/lobbies/:code/questions', requireSession, async (req, res) => {
        const lobby = findLobby(req.params.code);
        if (ended(lobby, res)) return;
        if (!lobby || !lobby.players.some((p) => p.id === req.userId) || lobby.status === 'waiting') return res.status(404).json({ error: 'The game has not started.' });
        const quiz = await loadQuiz(lobby.quiz.id);
        if (!quiz) return res.status(404).json({ error: 'The quiz was deleted.' });
        res.json({ quiz: { ...quizSummary(quiz), questions: quiz.questions } });
    });

    // Race on the game screen: each player sends how many questions they answered; everyone's progress comes back.
    app.post('/api/lobbies/:code/progress', requireSession, (req, res) => {
        const lobby = findLobby(req.params.code);
        if (ended(lobby, res)) return;
        if (!lobby || !lobby.players.some((p) => p.id === req.userId)) return res.status(404).json({ error: 'Lobby not found.' });
        if (lobby.quit && lobby.quit.has(req.userId)) return res.status(409).json({ error: 'You left this game.' });
        const answered = Math.max(0, Math.min(lobby.quiz.question_count, Number(req.body.answered) || 0));
        lobby.progress.set(req.userId, { answered, points: Math.max(0, Number(req.body.points) || 0) });
        seen(lobby, req.userId);
        res.json({ players: lobby.players.map((p) => ({ id: p.id, first_name: p.first_name || p.username, me: p.id === req.userId,
            answered: (lobby.progress.get(p.id) || {}).answered || 0, left: hasLeft(lobby, p) })) });
    });

    // Between minigame runs: the run's answers come in, the room's moment for those questions goes back.
    app.post('/api/lobbies/:code/marks', requireSession, async (req, res) => {
        const lobby = findLobby(req.params.code);
        if (ended(lobby, res)) return;
        if (!lobby || !lobby.players.some((p) => p.id === req.userId) || lobby.status === 'waiting') return res.status(404).json({ error: 'Lobby not found.' });
        if (lobby.quit && lobby.quit.has(req.userId)) return res.status(409).json({ error: 'You left this game.' });
        try {
            const quiz = await loadQuiz(lobby.quiz.id);
            if (!quiz) return res.status(404).json({ error: 'The quiz was deleted.' });
            const answers = (Array.isArray(req.body.answers) ? req.body.answers : []).slice(0, quiz.questions.length);
            markAnswers(lobby, quiz, answers, req.userId);
            seen(lobby, req.userId);
            res.json({ moment: roomMoment(lobby, quiz, req.userId, answers.map((a) => a && a.questionId)) });
        } catch (error) { console.error('Marks failed:', error.message); res.status(500).json({ error: 'Unable to check the room.' }); }
    });

    app.post('/api/lobbies/:code/finish', requireSession, async (req, res) => {
        const lobby = findLobby(req.params.code);
        if (ended(lobby, res)) return;
        if (!lobby || !lobby.players.some((p) => p.id === req.userId)) return res.status(404).json({ error: 'Lobby not found.' });
        if (lobby.quit && lobby.quit.has(req.userId)) return res.status(409).json({ error: 'You left this game, so this score does not count.' });
        try {
            const quiz = await loadQuiz(lobby.quiz.id);
            const run = scoreRun(quiz, req.body.answers);
            markAnswers(lobby, quiz, req.body.answers, req.userId);
            lobby.results.set(req.userId, run);
            if (lobby.results.size >= lobby.players.length) lobby.status = 'done';
            checkDone(lobby);
            await db().collection('quiz_results').add({ quiz_id: quiz.id, user_id: req.userId, correct: run.correct,
                total: run.total, points: run.points, mode: 'multiplayer', created_at: timestamp() });
            res.json({ lobby: lobbyView(lobby, req.userId) });
        } catch (error) { console.error('Finish failed:', error.message); res.status(500).json({ error: 'Unable to save your result.' }); }
    });

    app.get('/api/lobbies/:code/results', requireSession, async (req, res) => {
        const lobby = findLobby(req.params.code);
        if (ended(lobby, res)) return;
        if (!lobby || !lobby.players.some((p) => p.id === req.userId)) return res.status(404).json({ error: 'Lobby not found.' });
        const ranking = lobby.players.filter((p) => lobby.results.has(p.id))
            .map((p) => ({ ...p, correct: lobby.results.get(p.id).correct, total: lobby.results.get(p.id).total, points: lobby.results.get(p.id).points }))
            .sort((a, b) => b.points - a.points || b.correct - a.correct);
        checkDone(lobby);
        const mine = lobby.results.get(req.userId);
        const left = leftNames(lobby); // shown while waiting too, so nobody waits on a player who is gone
        let moment = null;
        if (lobby.status === 'done' && lobby.players.length > 1) {
            if (!lobby.moment) {
                const quiz = await loadQuiz(lobby.quiz.id).catch(() => null);
                // the room's line at the end is the same for everyone, so it leaves out "only you"
                if (quiz) lobby.moment = roomMoment(lobby, quiz, null);
                if (lobby.moment && lobby.moment.kind === 'ahead') lobby.moment = null; // nobody else answered (they left): no line
            }
            moment = lobby.moment || null;
        }
        res.json({ result: { mode: 'multiplayer', quiz_name: lobby.quiz.name, quiz_id: lobby.quiz.id, status: lobby.status,
            players: lobby.players.length, ranking, left, moment, ...(mine || {}) } });
    });

    app.get('/api/invites', requireSession, (req, res) => {
        const invites = [];
        for (const lobby of lobbies.values()) {
            if (lobby.status === 'waiting' && lobby.invited.has(req.userId)) invites.push({ code: lobby.code, host: lobby.host, quiz: lobby.quiz });
        }
        res.json({ invites });
    });

    return { lobbies, quizForUser, loadFolder, loadQuiz };
};
