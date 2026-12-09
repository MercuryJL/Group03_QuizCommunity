// Admin panel: Players, Reports, Quizzes, Live games (Figma: "Admin panel" page).
(function () {
    'use strict';

    var main = document.getElementById('admin_main');
    var state = { view: 'players', players: null, playerFilter: 'All', playerQuery: '', reportTab: 'open', reportId: null,
        folderFilter: 'All', folderQuery: '', gameFilter: 'All', gameCode: null, summary: { open_reports: 0, live_games: 0 } };
    var gameTimer = null;

    // ---------- helpers ----------
    function h(tag, props) {
        var el = document.createElement(tag);
        Object.keys(props || {}).forEach(function (key) {
            var v = props[key];
            if (v == null || v === false) return;
            if (key === 'class') el.className = v;
            else if (key === 'text') el.textContent = v;
            else if (key.slice(0, 2) === 'on') el.addEventListener(key.slice(2), v);
            else el.setAttribute(key, v === true ? '' : v);
        });
        for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
        return el;
    }
    function add(el, kid) {
        if (kid == null || kid === false) return;
        if (Array.isArray(kid)) return kid.forEach(function (k) { add(el, k); });
        el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    }
    async function api(url, body) {
        var options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
        var response = await fetch(url, options);
        var data = await response.json().catch(function () { return {}; });
        if (response.status === 401) { window.location.href = 'login_register.html'; throw new Error('Please log in again.'); }
        if (response.status === 403 && /Admins only/.test(data.error || '')) { window.location.href = 'home.html'; throw new Error(data.error); }
        if (!response.ok) throw new Error(data.error || 'Request failed (HTTP ' + response.status + ').');
        return data;
    }
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function day(iso, withYear) {
        if (!iso) return '-';
        var d = new Date(iso);
        return MONTHS[d.getMonth()] + ' ' + d.getDate() + (withYear ? ', ' + d.getFullYear() : '');
    }
    function clock(iso) { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }
    function when(iso) {
        if (!iso) return '-';
        var d = new Date(iso), now = new Date();
        return d.toDateString() === now.toDateString() ? 'today, ' + clock(iso) : day(iso) + ', ' + clock(iso);
    }
    function ago(iso) {
        var m = Math.round((Date.now() - Date.parse(iso)) / 60000);
        if (m < 1) return 'just now';
        if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
        var hrs = Math.round(m / 60);
        if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
        return hrs < 48 ? 'Yesterday' : day(iso);
    }
    function untilText(iso) { return new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    function initials(name) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(function (p) { return p[0]; }).join('').toUpperCase() || '?'; }
    function firstName(name) { return name.split(/\s+/)[0]; }
    function badge(text, kind) { return h('span', { class: 'ad-badge' + (kind ? ' ad-badge-' + kind : ''), text: text }); }
    function who(name, sub) { return h('div', { class: 'ad-who' }, h('span', { class: 'ad-avatar', 'aria-hidden': 'true', text: initials(name) }), h('div', null, h('strong', { text: name }), h('small', { text: sub }))); }
    function num(n) { return h('span', { class: n > 0 ? 'ad-num-bad' : 'ad-num-zero', text: String(n) }); }
    function small(text, onclick) { return h('button', { type: 'button', class: 'ad-small-btn', onclick: onclick }, text); }
    function chip(text, on, onclick, extra) { return h('button', { type: 'button', class: 'ad-chip' + (extra ? ' ' + extra : ''), 'aria-pressed': on ? 'true' : 'false', onclick: onclick }, text); }
    function head(title, sub) { return h('div', { class: 'ad-head' }, h('div', null, h('h1', { text: title }), sub ? h('p', { class: 'ad-sub', text: sub }) : null)); }
    function table(cols, rows) {
        var tpl = cols.map(function (c) { return c[1] ? c[1] + 'px' : 'minmax(0, 1fr)'; }).join(' ');
        var t = h('div', { class: 'ad-table', role: 'table' });
        t.appendChild(h('div', { class: 'ad-tr ad-th', role: 'row', style: 'grid-template-columns:' + tpl }, cols.map(function (c) { return h('span', { role: 'columnheader', text: c[0] }); })));
        rows.forEach(function (r) {
            var row = h('div', { class: 'ad-tr' + (r.onclick ? ' ad-click' : '') + (r.faded ? ' ad-faded' : ''), role: 'row', style: 'grid-template-columns:' + tpl });
            if (r.onclick) row.addEventListener('click', function (e) { if (!e.target.closest('button')) r.onclick(); });
            r.cells.forEach(function (c) { row.appendChild(h('span', { role: 'cell' }, c)); });
            t.appendChild(row);
        });
        return t;
    }
    function statusBadge(p) {
        if (p.status === 'banned') return badge('Banned', 'bad');
        if (p.status === 'suspended') {
            var days = Math.ceil((Date.parse(p.suspended_until) - Date.now()) / 86400000);
            return badge('Suspended · ' + days + (days === 1 ? ' day left' : ' days left'), 'warn');
        }
        return badge('Active', 'ok');
    }
    function folderBadge(status) { return badge(status, status === 'Public' ? 'ok' : status === 'Hidden' ? 'bad' : null); }
    var toastTimer;
    function toast(text, undo) {
        var el = document.getElementById('admin_toast');
        el.replaceChildren(h('span', { text: text }), undo ? h('button', { type: 'button', class: 'ad-textbtn ad-link', onclick: function () { el.hidden = true; undo(); } }, 'Undo') : null);
        el.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.hidden = true; }, undo ? 6000 : 3500);
    }
    function failed(e) { main.replaceChildren(h('p', { class: 'ad-error', text: e.message })); }

    // ---------- navigation ----------
    var navButtons = Array.from(document.querySelectorAll('.ad-nav button'));
    navButtons.forEach(function (b) { b.addEventListener('click', function () { go(b.dataset.view); }); });
    function go(view, arg) {
        if (gameTimer) { clearInterval(gameTimer); gameTimer = null; }
        state.view = view;
        var navView = view === 'player' ? 'players' : view;
        navButtons.forEach(function (b) { if (b.dataset.view === navView) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
        main.replaceChildren(h('p', { class: 'ad-muted', text: 'Loading...' }));
        ({ players: showPlayers, player: showPlayer, reports: showReports, quizzes: showQuizzes, games: showGames })[view](arg);
        window.scrollTo(0, 0);
    }
    function refreshSummary() {
        return api('/api/admin/summary').then(function (s) {
            state.summary = s;
            document.getElementById('admin_name').textContent = s.me.username;
            var r = document.getElementById('count_reports'), g = document.getElementById('count_games');
            r.textContent = s.open_reports; r.hidden = !s.open_reports;
            g.textContent = s.live_games; g.hidden = !s.live_games;
        });
    }
    document.getElementById('admin_logout').addEventListener('click', function () {
        fetch('/api/logout', { method: 'POST' }).finally(function () { window.location.href = 'login_register.html'; });
    });

    // ---------- Players ----------
    function showPlayers() {
        api('/api/admin/players').then(function (r) { state.players = r.players; drawPlayers(); }).catch(failed);
    }
    function drawPlayers() {
        var all = state.players;
        var count = function (s) { return all.filter(function (p) { return p.status === s; }).length; };
        var search = h('input', { class: 'ad-search', type: 'search', placeholder: 'Search name or @username', 'aria-label': 'Search players', value: state.playerQuery });
        var box = h('div');
        function list() {
            var q = state.playerQuery.trim().toLowerCase().replace(/^@/, '');
            var rows = all.filter(function (p) {
                return (state.playerFilter === 'All' || p.status === state.playerFilter.toLowerCase()) &&
                    (!q || p.name.toLowerCase().indexOf(q) >= 0 || p.username.toLowerCase().indexOf(q) >= 0);
            });
            box.replaceChildren(rows.length ? table([['PLAYER'], ['JOINED', 110], ['QUIZZES', 80], ['GAMES', 80], ['REPORTS', 80], ['STATUS', 190], ['', 70]],
                rows.map(function (p) {
                    var open = function () { go('player', p.id); };
                    return { onclick: open, cells: [who(p.name, '@' + p.username), day(p.joined), String(p.quizzes), String(p.games), num(p.open_reports), statusBadge(p), small('View', open)] };
                })) : h('p', { class: 'ad-empty', text: all.length ? 'No players match.' : 'No players yet.' }),
                h('p', { class: 'ad-muted ad-small', text: 'Showing ' + rows.length + ' of ' + all.length }));
        }
        search.addEventListener('input', function () { state.playerQuery = search.value; list(); });
        var chips = h('div', { class: 'ad-toolbar' }, search, ['All', 'Active', 'Suspended', 'Banned'].map(function (f) {
            return chip(f, state.playerFilter === f, function () { state.playerFilter = f; drawPlayers(); });
        }));
        list();
        main.replaceChildren(head('Players', all.length + ' players · ' + count('suspended') + ' suspended · ' + count('banned') + ' banned'), chips, box);
        if (state.playerQuery) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
    }

    function showPlayer(id) {
        api('/api/admin/players/' + encodeURIComponent(id)).then(function (r) { drawPlayer(r.player); }).catch(failed);
    }
    function drawPlayer(p) {
        var right;
        if (p.status === 'active') right = h('button', { type: 'button', class: 'ad-btn ad-btn-danger', onclick: function () { suspendDialog(p, null, function () { go('player', p.id); }); } }, 'Suspend or ban');
        else right = h('div', { class: 'ad-push' },
            h('span', { class: 'ad-muted ad-small', text: (p.status === 'banned' ? 'Banned' : 'Suspended until ' + untilText(p.suspended_until)) + (p.reason ? ' · ' + p.reason : '') }),
            small(p.status === 'banned' ? 'Lift ban' : 'Lift suspension', function () {
                api('/api/admin/players/' + encodeURIComponent(p.id) + '/lift', {}).then(function () { toast(firstName(p.name) + ' can log in again.'); go('player', p.id); }).catch(function (e) { toast(e.message); });
            }));
        var header = h('div', { class: 'ad-player-head' }, h('span', { class: 'ad-avatar ad-avatar-big', 'aria-hidden': 'true', text: initials(p.name) }),
            h('div', null, h('h1', { text: p.name }),
                h('p', { class: 'ad-sub', text: '@' + p.username + ' · joined ' + day(p.joined, true) + (p.last_login_at ? ' · last seen ' + when(p.last_login_at) : '') }),
                h('div', { class: 'ad-badges' }, statusBadge(p), p.open_reports ? badge(p.open_reports + (p.open_reports === 1 ? ' open report' : ' open reports'), 'bad') : null)),
            p.status === 'active' ? h('div', { class: 'ad-push' }, right) : right);
        var stats = h('div', { class: 'ad-stats' }, [[p.stats.quizzes, 'quizzes made'], [p.stats.games, 'games played'], [p.stats.percent_right == null ? '-' : p.stats.percent_right + '%', 'answers right']]
            .map(function (s) { return h('div', { class: 'ad-stat' }, h('strong', { text: String(s[0]) }), h('small', { text: s[1] })); }));
        var activity = h('section', { class: 'ad-panel' }, h('h2', { text: 'Activity' }));
        var shown = 6;
        function drawActivity() {
            activity.replaceChildren(h('h2', { text: 'Activity' }));
            if (!p.activity.length) activity.appendChild(h('p', { class: 'ad-muted', text: 'Nothing yet.' }));
            p.activity.slice(0, shown).forEach(function (a) { activity.appendChild(h('div', { class: 'ad-item' + (a.bad ? ' ad-bad' : '') }, h('span', { text: a.text }), h('span', { class: 'ad-push', text: when(a.at) }))); });
            if (p.activity.length > shown) activity.appendChild(h('button', { type: 'button', class: 'ad-textbtn ad-link', style: 'align-self:flex-start', onclick: function () { shown += 10; drawActivity(); } }, 'Show older activity'));
        }
        drawActivity();
        var folders = h('section', { class: 'ad-panel' }, h('h2', { text: 'Quizzes (' + p.folders.length + ')' }),
            p.folders.length ? p.folders.map(function (f) {
                return h('div', { class: 'ad-item' }, h('div', null, h('strong', { text: f.name }), h('div', { class: 'ad-muted ad-small', text: f.questions + ' questions · ' + f.plays + ' plays' })),
                    h('span', { class: 'ad-push' }, folderBadge(f.status)), small('Open', function () { folderDialog(f.id); }));
            }) : h('p', { class: 'ad-muted', text: 'No quiz folders yet.' }));
        main.replaceChildren(h('button', { type: 'button', class: 'ad-textbtn ad-link', style: 'align-self:flex-start', onclick: function () { go('players'); } }, 'Back to players'),
            header, stats, h('div', { class: 'ad-cols ad-cols-player' }, activity, folders));
    }

    // Suspend or ban: one dialog. reportId closes that player's open reports too.
    function suspendDialog(p, reportId, done) {
        var choice = 3;
        var first = firstName(p.name);
        var dlg = h('dialog', { class: 'ad-dialog', 'aria-labelledby': 'suspend_title' });
        var reason = h('input', { class: 'ad-field', type: 'text', maxlength: 200, placeholder: 'Write the reason', 'aria-label': 'Reason' });
        var preview = h('p', { class: 'ad-muted', style: 'font-size:14px' });
        var error = h('p', { class: 'ad-error', role: 'alert' });
        var confirm = h('button', { type: 'submit', class: 'ad-btn ad-btn-danger' });
        var chips = h('div', { class: 'ad-toolbar', role: 'radiogroup', 'aria-label': 'How long' });
        [1, 3, 7, 30, 'forever'].forEach(function (d) {
            chips.appendChild(h('button', { type: 'button', role: 'radio', class: 'ad-chip' + (d === 'forever' ? ' ad-chip-danger' : ''), 'data-days': d,
                onclick: function () { choice = d; sync(); } }, d === 'forever' ? 'Ban forever' : d + (d === 1 ? ' day' : ' days')));
        });
        function sync() {
            Array.from(chips.children).forEach(function (c) { c.setAttribute('aria-checked', String(c.dataset.days) === String(choice) ? 'true' : 'false'); });
            if (choice === 'forever') {
                confirm.textContent = 'Ban ' + first;
                preview.textContent = first + " can't log in again until you lift the ban.";
            } else {
                confirm.textContent = 'Suspend for ' + choice + (choice === 1 ? ' day' : ' days');
                preview.textContent = first + " can't log in until " + untilText(new Date(Date.now() + choice * 86400000).toISOString()) + '. You can lift it any time.';
            }
            confirm.disabled = !reason.value.trim();
        }
        reason.addEventListener('input', sync);
        var form = h('form', { method: 'dialog' }, h('h2', { id: 'suspend_title', text: 'Suspend or ban ' + p.name }),
            h('div', { class: 'ad-group' }, h('span', { class: 'ad-label', text: 'How long' }), chips),
            h('label', { class: 'ad-group' }, h('span', { class: 'ad-label', text: 'Reason (' + first + ' sees this)' }), reason),
            preview, error,
            h('div', { class: 'ad-row' }, confirm, h('button', { type: 'button', class: 'ad-textbtn', onclick: function () { dlg.close(); } }, 'Cancel')));
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            confirm.disabled = true;
            api('/api/admin/players/' + encodeURIComponent(p.id) + '/suspend', { days: choice, reason: reason.value.trim(), reportId: reportId || undefined })
                .then(function (r) {
                    dlg.close();
                    toast(r.player.status === 'banned' ? first + ' is banned.' : first + ' is suspended until ' + untilText(r.player.suspended_until) + '.');
                    refreshSummary().catch(function () {});
                    done();
                }).catch(function (err) { error.textContent = err.message; confirm.disabled = false; });
        });
        dlg.appendChild(form);
        dlg.addEventListener('close', function () { dlg.remove(); });
        document.body.appendChild(dlg);
        sync();
        dlg.showModal();
        reason.focus();
    }

    // ---------- Reports ----------
    function showReports() {
        api('/api/admin/reports?status=' + state.reportTab).then(function (r) { drawReports(r.reports); }).catch(failed);
    }
    var KIND = { folder: 'Quiz folder', question: 'Question' };
    function drawReports(list) {
        if (!list.some(function (r) { return r.id === state.reportId; })) state.reportId = list.length ? list[0].id : null;
        var open = state.reportTab === 'open';
        var chips = h('div', { class: 'ad-toolbar' },
            chip('Open (' + state.summary.open_reports + ')', open, function () { state.reportTab = 'open'; go('reports'); }),
            chip('Done', !open, function () { state.reportTab = 'done'; go('reports'); }));
        if (!list.length) {
            main.replaceChildren(head('Reports', state.summary.open_reports + ' open'), chips,
                h('p', { class: 'ad-empty', text: open ? 'No open reports. All clear.' : 'Nothing handled yet.' }));
            return;
        }
        var cards = h('div', { class: 'ad-list' }, list.map(function (r) {
            return h('button', { type: 'button', class: 'ad-card', 'aria-current': r.id === state.reportId ? 'true' : 'false', onclick: function () { state.reportId = r.id; drawReports(list); } },
                h('span', { class: 'ad-card-top' }, badge(KIND[r.kind] || r.kind, 'accent'), h('span', { text: open ? ago(r.created_at) : r.result })),
                h('strong', { text: r.target_name }), h('span', { class: 'ad-line', text: r.reason + ' · by @' + r.reporter }));
        }));
        var r = list.find(function (x) { return x.id === state.reportId; });
        var f = r.folder;
        var detail = h('section', { class: 'ad-panel' },
            h('p', { class: 'ad-eyebrow', text: r.kind === 'question' ? 'REPORT ON A QUESTION' : 'REPORT ON A QUIZ FOLDER' }),
            h('h2', { class: 'ad-detail-title', text: r.kind === 'question' ? r.target_name : (f ? f.name : r.target_name) }),
            h('p', { class: 'ad-muted', text: f ? 'by @' + f.owner + ' · ' + f.questions + ' questions · ' + f.status + ' · ' + f.plays + ' plays' : 'The folder was deleted.' }),
            r.question ? h('div', { class: 'ad-quote' }, h('div', { text: r.question.text }), h('div', { class: 'ad-muted ad-small', style: 'margin-top:6px', text: 'Answer key: ' + r.question.answer })) : null,
            h('div', { class: 'ad-divider' }),
            fact('Reason', r.reason), r.note ? fact('Their note', '"' + r.note + '"') : null,
            fact('Reported by', '@' + r.reporter + ' · ' + day(r.created_at) + ', ' + clock(r.created_at)),
            r.others.length ? fact('Also reported', r.others.length + (r.others.length === 1 ? ' more time' : ' more times') + ' (' + r.others.join('; ') + ')', 'ad-danger') : null,
            h('div', { class: 'ad-divider' }),
            open ? reportActions(r) : fact('Result', r.result + (r.resolved_at ? ' · ' + day(r.resolved_at) + ', ' + clock(r.resolved_at) : '')));
        main.replaceChildren(head('Reports', state.summary.open_reports + ' open'), chips, h('div', { class: 'ad-cols' }, cards, detail));
    }
    function fact(label, value, cls) { return h('div', { class: 'ad-fact' }, h('span', { text: label }), h('span', { class: cls, text: value })); }
    function reportActions(r) {
        var error = h('p', { class: 'ad-error', role: 'alert' });
        function resolve(action, msg) {
            api('/api/admin/reports/' + encodeURIComponent(r.id) + '/resolve', { action: action })
                .then(function () { toast(msg); return refreshSummary(); }).then(function () { go('reports'); })
                .catch(function (e) { error.textContent = e.message; });
        }
        var hidden = r.folder && r.folder.status === 'Hidden';
        return h('div', { class: 'ad-group' },
            h('div', { class: 'ad-row' },
                r.folder && !hidden ? h('button', { type: 'button', class: 'ad-btn', onclick: function () { resolve('hide', 'Folder hidden from Home.'); } }, 'Hide folder') : null,
                r.folder ? small('Open folder', function () { folderDialog(r.folder_id, r.question ? r.question.text : null); }) : null,
                small('Suspend owner', function () {
                    suspendDialog({ id: r.owner_id, name: r.owner }, r.id, function () { go('reports'); });
                }),
                h('button', { type: 'button', class: 'ad-textbtn ad-push', onclick: function () { resolve('dismiss', 'Report dismissed.'); } }, 'Dismiss')),
            error,
            h('p', { class: 'ad-muted ad-small', text: hidden ? 'This folder is already hidden.' : 'Hiding takes it off Home. The owner still sees it in their profile.' }));
    }

    // Read-only view of a folder's quizzes, with the answer key. flagText marks the reported question.
    function folderDialog(folderId, flagText) {
        var dlg = h('dialog', { class: 'ad-dialog ad-dialog-wide', 'aria-labelledby': 'folder_title' });
        var body = h('div', { class: 'ad-dialog-body' }, h('p', { class: 'ad-muted', text: 'Loading...' }));
        dlg.appendChild(body);
        dlg.addEventListener('close', function () { dlg.remove(); });
        document.body.appendChild(dlg);
        dlg.showModal();
        api('/api/admin/folders/' + encodeURIComponent(folderId)).then(function (r) {
            body.replaceChildren(h('div', { class: 'ad-row' }, h('div', null, h('h2', { id: 'folder_title', text: r.folder.name }),
                h('p', { class: 'ad-sub', text: 'by @' + r.folder.owner + ' · ' + r.folder.status })),
                h('button', { type: 'button', class: 'ad-small-btn ad-push', onclick: function () { dlg.close(); } }, 'Close')),
                r.quizzes.length ? r.quizzes.map(function (q) {
                    return h('div', { class: 'ad-group' }, h('h3', { text: q.name + ' · ' + q.type + (q.status !== 'ready' ? ' · draft' : '') }),
                        q.questions.map(function (x, i) {
                            return h('div', { class: 'ad-q' + (flagText && x.text === flagText ? ' ad-q-flag' : '') },
                                h('strong', { text: (i + 1) + '. ' + x.text }),
                                x.choices.length ? h('ol', { type: 'A' }, x.choices.map(function (c) { return h('li', { class: c === x.answer ? 'ad-answer' : null, text: c + (c === x.answer ? '  (answer)' : '') }); }))
                                    : h('p', { class: 'ad-small', style: 'margin-top:6px;color:#7ed69a', text: 'Answer: ' + x.answer }));
                        }));
                }) : h('p', { class: 'ad-muted', text: 'No quizzes in this folder.' }));
            var flagged = body.querySelector('.ad-q-flag');
            if (flagged) flagged.scrollIntoView({ block: 'center' });
        }).catch(function (e) { body.replaceChildren(h('p', { class: 'ad-error', text: e.message }), small('Close', function () { dlg.close(); })); });
    }

    // ---------- Quizzes ----------
    function showQuizzes() {
        api('/api/admin/folders').then(function (r) { drawQuizzes(r.folders); }).catch(failed);
    }
    function drawQuizzes(all) {
        var search = h('input', { class: 'ad-search', type: 'search', placeholder: 'Search folder or owner', 'aria-label': 'Search quiz folders', value: state.folderQuery });
        var box = h('div');
        function setHidden(f, hidden) {
            api('/api/admin/folders/' + encodeURIComponent(f.id) + '/visibility', { hidden: hidden }).then(function () {
                refreshSummary().catch(function () {});
                toast(hidden ? '"' + f.name + '" is hidden from Home.' : '"' + f.name + '" is back on Home.', function () { setHidden(f, !hidden); });
                showQuizzes();
            }).catch(function (e) { toast(e.message); });
        }
        function list() {
            var q = state.folderQuery.trim().toLowerCase().replace(/^@/, '');
            var rows = all.filter(function (f) {
                var keep = state.folderFilter === 'All' || (state.folderFilter === 'Reported' ? f.open_reports > 0 : f.status === state.folderFilter);
                return keep && (!q || f.name.toLowerCase().indexOf(q) >= 0 || f.owner.toLowerCase().indexOf(q) >= 0);
            });
            box.replaceChildren(rows.length ? table([['FOLDER'], ['OWNER', 130], ['QUESTIONS', 90], ['PLAYS', 70], ['REPORTS', 80], ['STATUS', 90], ['', 150]],
                rows.map(function (f) {
                    return { cells: [h('div', { class: 'ad-who' }, h('div', null, h('strong', { text: f.name }), h('small', { text: 'Made ' + day(f.created_at) }))),
                        '@' + f.owner, String(f.questions), String(f.plays), num(f.open_reports), folderBadge(f.status),
                        h('div', { class: 'ad-actions' }, small('Open', function () { folderDialog(f.id); }),
                            f.status === 'Public' ? small('Hide', function () { setHidden(f, true); }) : f.status === 'Hidden' ? small('Unhide', function () { setHidden(f, false); }) : null)] };
                })) : h('p', { class: 'ad-empty', text: all.length ? 'No folders match.' : 'No quiz folders yet.' }),
                h('p', { class: 'ad-muted ad-small', text: 'Showing ' + rows.length + ' of ' + all.length + ' · Open shows every question and answer' }));
        }
        search.addEventListener('input', function () { state.folderQuery = search.value; list(); });
        var count = function (fn) { return all.filter(fn).length; };
        var toolbar = h('div', { class: 'ad-toolbar' }, search, ['All', 'Public', 'Reported', 'Hidden'].map(function (f) {
            return chip(f, state.folderFilter === f, function () { state.folderFilter = f; drawQuizzes(all); });
        }));
        list();
        main.replaceChildren(head('Quizzes', all.length + ' folders · ' + count(function (f) { return f.open_reports > 0; }) + ' with reports · ' + count(function (f) { return f.status === 'Hidden'; }) + ' hidden'), toolbar, box);
        if (state.folderQuery) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
    }

    // ---------- Live games ----------
    function showGames() {
        function load() {
            return api('/api/admin/games').then(function (r) { if (state.view === 'games') drawGames(r.games); });
        }
        load().catch(failed);
        gameTimer = setInterval(function () { load().catch(function () {}); }, 1000);
    }
    function drawGames(all) {
        var games = all.filter(function (g) { return state.gameFilter === 'All' || (state.gameFilter === 'Playing' ? g.status !== 'waiting' : g.status === 'waiting'); });
        if (!games.some(function (g) { return g.code === state.gameCode; })) state.gameCode = games.length ? games[0].code : null;
        var playing = all.filter(function (g) { return g.status !== 'waiting'; }).length;
        var chips = h('div', { class: 'ad-toolbar' }, ['All', 'Playing', 'Waiting'].map(function (f) {
            return chip(f, state.gameFilter === f, function () { state.gameFilter = f; drawGames(all); });
        }));
        var header = head('Live games', playing + ' playing · ' + (all.length - playing) + ' waiting in a lobby');
        if (!games.length) {
            main.replaceChildren(header, chips, h('p', { class: 'ad-empty', text: 'No games right now. Games show here as soon as someone opens a lobby.' }));
            return;
        }
        var cards = h('div', { class: 'ad-list' }, games.map(function (g) {
            var waiting = g.status === 'waiting';
            var line = 'host @' + g.host + ' · ' + g.players.length + (g.players.length === 1 ? ' player' : ' players') +
                (waiting ? ' · open ' + Math.max(1, Math.round((Date.now() - Date.parse(g.created)) / 60000)) + ' min' : g.status === 'done' ? ' · finished' : ' · Q ' + g.question + ' of ' + g.quiz.question_count);
            return h('button', { type: 'button', class: 'ad-card', 'aria-current': g.code === state.gameCode ? 'true' : 'false', onclick: function () { state.gameCode = g.code; drawGames(all); } },
                h('span', { class: 'ad-card-top' }, waiting ? badge('Waiting in lobby', 'warn') : g.status === 'done' ? badge('Finished') : badge('Playing', 'ok'), h('span', { text: g.code })),
                h('strong', { text: g.quiz.name }), h('span', { class: 'ad-line', text: line }));
        }));
        var g = games.find(function (x) { return x.code === state.gameCode; });
        var waiting = g.status === 'waiting';
        var sub = waiting ? 'Waiting in the lobby · opened ' + clock(g.created) + (g.requests ? ' · ' + g.requests + ' asking to join' : '')
            : g.quiz.type + ' · Question ' + g.question + ' of ' + g.quiz.question_count + ' · started ' + clock(g.started);
        var detail = h('section', { class: 'ad-panel' },
            h('div', { class: 'ad-eyebrow-row' }, h('p', { class: 'ad-eyebrow', text: 'GAME ' + g.code }), h('span', { class: 'ad-badge ad-badge-ok' }, h('span', { class: 'ad-pulse', 'aria-hidden': 'true' }), 'Live · updates every second')),
            h('h2', { class: 'ad-detail-title', text: g.quiz.name }), h('p', { class: 'ad-muted', text: sub }),
            table([['#', 30], ['PLAYER'], ['SCORE', 80], ['RIGHT', 90]], g.players.map(function (p, i) {
                return { faded: p.left, cells: [h('strong', { style: i === 0 && !waiting ? 'color:var(--eyebrow)' : 'color:var(--muted)', text: String(i + 1) }),
                    who(p.name + (p.left ? ' (left)' : ''), '@' + p.username + (p.host ? ' · host' : '') + (p.finished ? ' · done' : '')),
                    h('strong', { text: String(p.points) }), p.right + ' of ' + p.answered] };
            })),
            h('div', { class: 'ad-divider' }),
            h('div', { class: 'ad-row' }, h('button', { type: 'button', class: 'ad-btn ad-btn-danger', onclick: function () { endDialog(g); } }, waiting ? 'Close lobby' : 'End game'),
                h('span', { class: 'ad-muted ad-small ad-push', text: 'Players see your message, then go back to Home.' })));
        main.replaceChildren(header, chips, h('div', { class: 'ad-cols' }, cards, detail));
    }
    function endDialog(g) {
        var waiting = g.status === 'waiting';
        var dlg = h('dialog', { class: 'ad-dialog', 'aria-labelledby': 'end_title' });
        var message = h('input', { class: 'ad-field', type: 'text', maxlength: 140, value: 'This game was ended by the admin.', 'aria-label': 'Message to players' });
        var error = h('p', { class: 'ad-error', role: 'alert' });
        var n = g.players.length;
        var form = h('form', { method: 'dialog' },
            h('h2', { id: 'end_title', text: (waiting ? 'Close lobby ' : 'End game ') + g.code }),
            h('p', { class: 'ad-muted', style: 'font-size:14px', text: n + (n === 1 ? ' player goes' : ' players go') + ' back to Home.' + (waiting ? '' : " Anyone still playing loses this game's score.") }),
            h('label', { class: 'ad-group' }, h('span', { class: 'ad-label', text: 'Message to players' }), message), error,
            h('div', { class: 'ad-row' }, h('button', { type: 'submit', class: 'ad-btn ad-btn-danger' }, waiting ? 'Close lobby' : 'End game'),
                h('button', { type: 'button', class: 'ad-textbtn', onclick: function () { dlg.close(); } }, waiting ? 'Keep it open' : 'Keep it running')));
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            api('/api/admin/games/' + encodeURIComponent(g.code) + '/end', { message: message.value })
                .then(function () { dlg.close(); toast((waiting ? 'Lobby ' : 'Game ') + g.code + ' ended.'); refreshSummary().catch(function () {}); })
                .catch(function (err) { error.textContent = err.message; });
        });
        dlg.appendChild(form);
        dlg.addEventListener('close', function () { dlg.remove(); });
        document.body.appendChild(dlg);
        dlg.showModal();
        message.select();
    }

    // ---------- start ----------
    refreshSummary().then(function () { go('players'); }).catch(failed);
    setInterval(function () { refreshSummary().catch(function () {}); }, 5000);
})();
