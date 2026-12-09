// Admin panel (players, reports, quizzes, live games) and the report button every player has.
// Every /api/admin route checks the admin role on the server. The role is set by hand in the database, never by the app.

const crypto = require('node:crypto');

const REPORT_REASONS = {
    folder: ['Wrong answers', 'Copied from someone else', 'Rude or offensive', 'Spam or not a quiz', 'Something else'],
    question: ['Wrong answer key', 'Confusing question', 'Rude or offensive'],
};
const SUSPEND_DAYS = [1, 3, 7, 30];
const DAY_MS = 24 * 3600 * 1000;

module.exports = function mountAdminApi(app, deps) {
    const { db, requireSession, userRef, timestamp, endSessions, lobbies, quizForUser, loadFolder, loadQuiz } = deps;
    const col = (name) => db().collection(name);
    const all = async (name) => (await col(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

    function requireAdmin(req, res, next) {
        requireSession(req, res, async () => {
            try {
                const snap = await userRef(req.userId).get();
                if (!snap.exists || snap.data().role !== 'admin') return res.status(403).json({ error: 'Admins only.' });
                next();
            } catch (error) { console.error('Admin check failed:', error.message); res.status(500).json({ error: 'Unable to check your account.' }); }
        });
    }

    const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username;
    function accountStatus(u) {
        if (u.banned) return 'banned';
        if (u.suspended_until && Date.parse(u.suspended_until) > Date.now()) return 'suspended';
        return 'active';
    }
    function playerRow(u) {
        return { id: u.id, name: fullName(u), username: u.username, joined: u.created_at || '', status: accountStatus(u),
            suspended_until: accountStatus(u) === 'suspended' ? u.suspended_until : null,
            reason: u.banned ? u.ban_reason || '' : u.suspend_reason || '', last_login_at: u.last_login_at || null };
    }
    function folderStatus(f) { return f.hidden ? 'Hidden' : f.is_public ? 'Public' : 'Private'; }

    // One pass over the small classroom collections, shared by the screens below.
    async function snapshot() {
        const [users, folders, quizzes, results, reports] = await Promise.all(
            ['users', 'quiz_folders', 'quizzes', 'quiz_results', 'reports'].map(all));
        const userById = new Map(users.map((u) => [u.id, u]));
        const quizById = new Map(quizzes.map((q) => [q.id, q]));
        const playsByQuiz = new Map();
        for (const r of results) playsByQuiz.set(r.quiz_id, (playsByQuiz.get(r.quiz_id) || 0) + 1);
        function folderFacts(f) {
            const own = quizzes.filter((q) => q.folder_id === f.id && q.status === 'ready');
            const owner = userById.get(f.user_id);
            return { id: f.id, name: f.name, owner: owner ? owner.username : '', owner_id: f.user_id, created_at: f.created_at || '',
                quizzes: own.length, questions: own.reduce((n, q) => n + (q.questions || []).length, 0),
                plays: own.reduce((n, q) => n + (playsByQuiz.get(q.id) || 0), 0),
                open_reports: reports.filter((r) => r.status === 'open' && r.folder_id === f.id).length, status: folderStatus(f) };
        }
        return { users, folders, quizzes, results, reports, userById, quizById, folderFacts };
    }

    // ---------- Report button (any player) ----------
    app.post('/api/reports', requireSession, async (req, res) => {
        const kind = String(req.body.kind || '');
        const reason = String(req.body.reason || '');
        const note = String(req.body.note || '').trim().slice(0, 300);
        if (!REPORT_REASONS[kind]) return res.status(400).json({ error: 'Choose what to report.' });
        if (!REPORT_REASONS[kind].includes(reason)) return res.status(400).json({ error: "Choose what's wrong." });
        try {
            let report;
            if (kind === 'folder') {
                const folder = await loadFolder(req.body.folderId);
                if (!folder || !folder.is_public || folder.hidden) return res.status(404).json({ error: 'Folder not found.' });
                if (folder.user_id === req.userId) return res.status(400).json({ error: "You can't report your own folder." });
                report = { kind, target_key: 'folder:' + folder.id, target_name: folder.name, folder_id: folder.id, owner_id: folder.user_id };
            } else {
                const quizId = String(req.body.quizId || '');
                // A player in a lobby can report the lobby's quiz even when the host's folder is private.
                const inGame = [...lobbies.values()].some((l) => l.quiz.id === quizId && l.players.some((p) => p.id === req.userId));
                const quiz = inGame ? await loadQuiz(quizId) : await quizForUser(quizId, req.userId);
                if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
                const index = (quiz.questions || []).findIndex((q) => q.id === String(req.body.questionId || ''));
                if (index < 0) return res.status(404).json({ error: 'Question not found.' });
                report = { kind, target_key: 'question:' + quiz.id + ':' + quiz.questions[index].id, target_name: quiz.name + ' · Question ' + (index + 1),
                    folder_id: quiz.folder_id, quiz_id: quiz.id, question_id: quiz.questions[index].id, question_number: index + 1, owner_id: quiz.user_id };
            }
            // one open report per player per thing, so the button can't be used to flood the list
            const id = crypto.createHash('sha256').update(req.userId + '|' + report.target_key).digest('hex').slice(0, 32);
            const ref = col('reports').doc(id);
            const old = await ref.get();
            if (old.exists && old.data().status === 'open') return res.json({ ok: true, already: true });
            await ref.set({ ...report, reason, note, reporter_id: req.userId, status: 'open', result: '', created_at: timestamp() });
            res.status(201).json({ ok: true });
        } catch (error) { console.error('Report failed:', error.message); res.status(500).json({ error: 'Unable to send the report right now.' }); }
    });

    // ---------- Sidebar counts ----------
    app.get('/api/admin/summary', requireAdmin, async (req, res) => {
        try {
            const open = (await col('reports').where('status', '==', 'open').count().get()).data().count;
            const live = [...lobbies.values()].filter((l) => l.status === 'playing' || l.status === 'waiting').length;
            const me = (await userRef(req.userId).get()).data();
            res.json({ open_reports: open, live_games: live, me: { username: me.username } });
        } catch (error) { console.error('Admin summary failed:', error.message); res.status(500).json({ error: 'Unable to load the admin panel.' }); }
    });

    // ---------- Players ----------
    app.get('/api/admin/players', requireAdmin, async (_req, res) => {
        try {
            const s = await snapshot();
            const players = s.users.filter((u) => u.role !== 'admin').map((u) => ({ ...playerRow(u),
                quizzes: s.quizzes.filter((q) => q.user_id === u.id && q.status === 'ready').length,
                games: s.results.filter((r) => r.user_id === u.id).length,
                open_reports: s.reports.filter((r) => r.status === 'open' && r.owner_id === u.id).length }))
                .sort((a, b) => a.name.localeCompare(b.name));
            res.json({ players });
        } catch (error) { console.error('Admin players failed:', error.message); res.status(500).json({ error: 'Unable to load players.' }); }
    });

    app.get('/api/admin/players/:id', requireAdmin, async (req, res) => {
        try {
            const s = await snapshot();
            const u = s.userById.get(req.params.id);
            if (!u || u.role === 'admin') return res.status(404).json({ error: 'Player not found.' });
            const results = s.results.filter((r) => r.user_id === u.id);
            const right = results.reduce((n, r) => n + (r.correct || 0), 0), asked = results.reduce((n, r) => n + (r.total || 0), 0);
            const at = (x) => x || '';
            const name = (id) => { const o = s.userById.get(id); return o ? '@' + o.username : 'someone'; };
            const activity = [
                ...results.map((r) => ({ text: 'Played ' + ((s.quizById.get(r.quiz_id) || {}).name || 'a quiz') + ' · ' + r.correct + ' of ' + r.total + ' right'
                    + (r.mode === 'multiplayer' ? ' (with friends)' : ''), at: at(r.created_at) })),
                ...s.quizzes.filter((q) => q.user_id === u.id).map((q) => ({ text: 'Made the quiz ' + q.name, at: at(q.created_at) })),
                ...s.folders.filter((f) => f.user_id === u.id).map((f) => ({ text: 'Made the folder ' + f.name, at: at(f.created_at) })),
                ...s.reports.filter((r) => r.owner_id === u.id).map((r) => ({ text: 'Reported by ' + name(r.reporter_id) + ': ' + r.reason, at: at(r.created_at), bad: true })),
            ].filter((a) => a.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
            res.json({ player: { ...playerRow(u), stats: { quizzes: s.quizzes.filter((q) => q.user_id === u.id && q.status === 'ready').length,
                games: results.length, percent_right: asked ? Math.round((right / asked) * 100) : null },
                open_reports: s.reports.filter((r) => r.status === 'open' && r.owner_id === u.id).length,
                activity, folders: s.folders.filter((f) => f.user_id === u.id).map(s.folderFacts) } });
        } catch (error) { console.error('Admin player failed:', error.message); res.status(500).json({ error: 'Unable to load this player.' }); }
    });

    async function closeReports(filter, result, adminId) {
        const open = (await col('reports').where('status', '==', 'open').get()).docs.filter((d) => filter(d.data()));
        await Promise.all(open.map((d) => d.ref.update({ status: 'done', result, resolved_at: timestamp(), resolved_by: adminId })));
    }

    app.post('/api/admin/players/:id/suspend', requireAdmin, async (req, res) => {
        const days = req.body.days === 'forever' ? 'forever' : Number(req.body.days);
        const reason = String(req.body.reason || '').trim().slice(0, 200);
        if (days !== 'forever' && !SUSPEND_DAYS.includes(days)) return res.status(400).json({ error: 'Choose how long.' });
        if (!reason) return res.status(400).json({ error: 'Write the reason. The player sees it when they try to log in.' });
        try {
            const ref = userRef(req.params.id);
            const snap = await ref.get();
            if (!snap.exists || snap.data().role === 'admin') return res.status(404).json({ error: 'Player not found.' });
            const update = days === 'forever'
                ? { banned: true, ban_reason: reason, suspended_until: null, suspend_reason: '' }
                : { banned: false, ban_reason: '', suspended_until: new Date(Date.now() + days * DAY_MS).toISOString(), suspend_reason: reason };
            await ref.update({ ...update, moderated_at: timestamp(), moderated_by: req.userId });
            endSessions(req.params.id); // logged out now, everywhere
            if (req.body.reportId) {
                const result = days === 'forever' ? 'Owner banned' : 'Owner suspended for ' + days + (days === 1 ? ' day' : ' days');
                await closeReports((r) => r.owner_id === req.params.id, result, req.userId);
            }
            res.json({ player: playerRow({ ...snap.data(), ...update }) });
        } catch (error) { console.error('Suspend failed:', error.message); res.status(500).json({ error: 'Unable to suspend this player.' }); }
    });

    app.post('/api/admin/players/:id/lift', requireAdmin, async (req, res) => {
        try {
            const ref = userRef(req.params.id);
            const snap = await ref.get();
            if (!snap.exists || snap.data().role === 'admin') return res.status(404).json({ error: 'Player not found.' });
            const update = { banned: false, ban_reason: '', suspended_until: null, suspend_reason: '', moderated_at: timestamp(), moderated_by: req.userId };
            await ref.update(update);
            res.json({ player: playerRow({ ...snap.data(), ...update }) });
        } catch (error) { console.error('Lift failed:', error.message); res.status(500).json({ error: 'Unable to lift this.' }); }
    });

    // ---------- Reports ----------
    app.get('/api/admin/reports', requireAdmin, async (req, res) => {
        const status = req.query.status === 'done' ? 'done' : 'open';
        try {
            const s = await snapshot();
            const name = (id) => { const o = s.userById.get(id); return o ? o.username : ''; };
            const folderById = new Map(s.folders.map((f) => [f.id, f]));
            const list = s.reports.filter((r) => r.status === status).map((r) => {
                const folder = folderById.get(r.folder_id);
                const quiz = r.quiz_id ? s.quizById.get(r.quiz_id) : null;
                const question = quiz ? (quiz.questions || []).find((q) => q.id === r.question_id) : null;
                return { id: r.id, kind: r.kind, reason: r.reason, note: r.note || '', status: r.status, result: r.result || '',
                    created_at: r.created_at, resolved_at: r.resolved_at || null, target_name: r.target_name,
                    reporter: name(r.reporter_id), owner: name(r.owner_id), owner_id: r.owner_id, folder_id: r.folder_id,
                    folder: folder ? s.folderFacts(folder) : null, question_number: r.question_number || null,
                    question: question ? { text: question.text, answer: question.answer, choices: question.choices || [] } : null,
                    others: s.reports.filter((o) => o.id !== r.id && o.status === 'open' && o.target_key === r.target_key)
                        .map((o) => '@' + name(o.reporter_id) + ': ' + o.reason) };
            }).sort((a, b) => (status === 'done' ? (b.resolved_at || '').localeCompare(a.resolved_at || '') : b.created_at.localeCompare(a.created_at)));
            res.json({ reports: list });
        } catch (error) { console.error('Admin reports failed:', error.message); res.status(500).json({ error: 'Unable to load reports.' }); }
    });

    app.post('/api/admin/reports/:id/resolve', requireAdmin, async (req, res) => {
        const action = String(req.body.action || '');
        if (action !== 'hide' && action !== 'dismiss') return res.status(400).json({ error: 'Unknown action.' });
        try {
            const ref = col('reports').doc(req.params.id);
            const snap = await ref.get();
            if (!snap.exists) return res.status(404).json({ error: 'Report not found.' });
            const report = snap.data();
            if (action === 'dismiss') {
                await ref.update({ status: 'done', result: 'Dismissed', resolved_at: timestamp(), resolved_by: req.userId });
            } else {
                const folder = await loadFolder(report.folder_id);
                if (!folder) return res.status(404).json({ error: 'The folder is gone.' });
                await col('quiz_folders').doc(folder.id).update({ hidden: true });
                await closeReports((r) => r.folder_id === folder.id, 'Folder hidden', req.userId);
            }
            res.json({ ok: true });
        } catch (error) { console.error('Resolve report failed:', error.message); res.status(500).json({ error: 'Unable to update the report.' }); }
    });

    // ---------- Quizzes ----------
    app.get('/api/admin/folders', requireAdmin, async (_req, res) => {
        try {
            const s = await snapshot();
            res.json({ folders: s.folders.map(s.folderFacts).sort((a, b) => b.created_at.localeCompare(a.created_at)) });
        } catch (error) { console.error('Admin folders failed:', error.message); res.status(500).json({ error: 'Unable to load quiz folders.' }); }
    });

    app.get('/api/admin/folders/:id', requireAdmin, async (req, res) => {
        try {
            const folder = await loadFolder(req.params.id);
            if (!folder) return res.status(404).json({ error: 'Folder not found.' });
            const owner = await userRef(folder.user_id).get();
            const quizzes = (await col('quizzes').where('folder_id', '==', folder.id).get()).docs.map((d) => ({ id: d.id, ...d.data() }))
                .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
                .map((q) => ({ id: q.id, name: q.name, type: q.type, status: q.status, questions: (q.questions || []).map((x) => ({ id: x.id, text: x.text, choices: x.choices || [], answer: x.answer })) }));
            res.json({ folder: { id: folder.id, name: folder.name, status: folderStatus(folder), owner: owner.exists ? owner.data().username : '' }, quizzes });
        } catch (error) { console.error('Admin folder failed:', error.message); res.status(500).json({ error: 'Unable to open this folder.' }); }
    });

    app.post('/api/admin/folders/:id/visibility', requireAdmin, async (req, res) => {
        const hidden = req.body.hidden === true;
        try {
            const folder = await loadFolder(req.params.id);
            if (!folder) return res.status(404).json({ error: 'Folder not found.' });
            await col('quiz_folders').doc(folder.id).update({ hidden });
            if (hidden) await closeReports((r) => r.folder_id === folder.id, 'Folder hidden', req.userId);
            res.json({ ok: true, status: folderStatus({ ...folder, hidden }) });
        } catch (error) { console.error('Folder visibility failed:', error.message); res.status(500).json({ error: 'Unable to change this folder.' }); }
    });

    // ---------- Live games ----------
    app.get('/api/admin/games', requireAdmin, (_req, res) => {
        const games = [...lobbies.values()].filter((l) => l.status !== 'ended').map((l) => {
            const rightBy = new Map();
            for (const m of l.marks.values()) for (const [uid, ok] of m) if (ok) rightBy.set(uid, (rightBy.get(uid) || 0) + 1);
            const players = l.players.map((p) => {
                const pr = l.progress.get(p.id) || {};
                const done = l.results.get(p.id);
                return { id: p.id, username: p.username, name: fullName(p), host: p.id === l.host.id,
                    points: done ? done.points : pr.points || 0, answered: done ? done.total : pr.answered || 0,
                    right: done ? done.correct : rightBy.get(p.id) || 0, finished: !!done, left: !!(l.quit && l.quit.has(p.id)) };
            }).sort((a, b) => b.points - a.points || b.right - a.right);
            const furthest = Math.max(0, ...players.map((p) => p.answered));
            return { code: l.code, status: l.status, quiz: l.quiz, host: l.host.username, players, requests: l.requests.length,
                question: Math.min(l.quiz.question_count, furthest + 1), created: new Date(l.created).toISOString(),
                started: l.started ? new Date(l.started).toISOString() : null };
        }).sort((a, b) => b.created.localeCompare(a.created));
        res.json({ games });
    });

    app.post('/api/admin/games/:code/end', requireAdmin, (req, res) => {
        const lobby = lobbies.get(String(req.params.code || '').toUpperCase());
        if (!lobby || lobby.status === 'ended') return res.status(404).json({ error: 'This game already ended.' });
        lobby.status = 'ended';
        lobby.end_message = String(req.body.message || '').trim().slice(0, 140) || 'This game was ended by the admin.';
        // players see the message on their next update (about a second), then the lobby is cleared
        setTimeout(() => { if (lobbies.get(lobby.code) === lobby) lobbies.delete(lobby.code); }, 10 * 60 * 1000).unref();
        res.json({ ok: true });
    });
};
