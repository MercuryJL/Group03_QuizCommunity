// New screens: make a quiz, folder + quiz details, lobby, play, results.
// Each screen draws into #flow_container; the old sections are hidden while it shows.
(function () {
    'use strict';

    var SECONDS_PER_QUESTION = 20;
    var TYPES = ['Multiple Choice', 'True or False', 'Fill in the blank'];
    var COUNTS = [10, 20, 30];
    var SECTIONS = ['home_container', 'profile_container', 'addFile_container', 'settings_container'];
    var poller = null;
    var timers = [];
    var me = null;
    var game = null; // the running minigame, if any
    var match = null; // the game being played: { multi, code, menu } - null outside a game
    var cleanups = []; // run once when the screen changes

    // ---------- helpers ----------
    function h(tag, props) {
        var el = document.createElement(tag);
        Object.keys(props || {}).forEach(function (key) {
            var value = props[key];
            if (value == null || value === false) return;
            if (key === 'class') el.className = value;
            else if (key === 'text') el.textContent = value;
            else if (key.slice(0, 2) === 'on') el.addEventListener(key.slice(2), value);
            else if (key === 'dataset') Object.assign(el.dataset, value);
            else el.setAttribute(key, value === true ? '' : value);
        });
        for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
        return el;
    }
    function append(el, kid) {
        if (kid == null || kid === false) return;
        if (Array.isArray(kid)) { kid.forEach(function (k) { append(el, k); }); return; }
        el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    }
    // Fixed icons only (never user text).
    var ICONS = {
        upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4"/><path d="M7 9l5-5 5 5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>',
        file: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 2h8l6 6v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm8 1.5V8h4.5"/></svg>',
        x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
        check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
        folder: '<svg viewBox="0 0 24 24"><path fill="#f4b73f" d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/><path fill="#ffcf5c" d="M2 9h20v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg>',
        play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12-7.5z"/></svg>',
        users: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 19c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z"/><circle cx="17" cy="9" r="2.8"/><path d="M15.5 13.3c3.4-.6 6 1.6 6 5.7h-4.5"/></svg>',
        copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
        pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.6"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.6"/></svg>',
        chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>'
    };
    function icon(name, cls) {
        var span = h('span', { class: 'qf-icon ' + (cls || ''), 'aria-hidden': 'true' });
        span.innerHTML = ICONS[name];
        return span;
    }
    async function api(url, options) {
        options = options || {};
        if (options.body && typeof options.body !== 'string') {
            options.headers = { 'Content-Type': 'application/json' };
            options.body = JSON.stringify(options.body);
        }
        var response = await fetch(url, options);
        var body = await response.json().catch(function () { return {}; });
        if (response.status === 401) { window.location.href = 'login_register.html'; throw new Error('Please log in again.'); }
        if (!response.ok) { var err = new Error(body.error || 'Request failed (HTTP ' + response.status + ').'); err.body = body; throw err; }
        return body;
    }
    function ordinal(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
    function fullName(u) { return [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username; }
    function sizeText(bytes) { return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'; }
    function later(fn, ms) { var t = setTimeout(fn, ms); timers.push(t); return t; }
    function stopAll() {
        if (poller) { clearInterval(poller); poller = null; }
        timers.forEach(clearTimeout); timers = [];
        document.onkeydown = null;
        cleanups.splice(0).forEach(function (fn) { fn(); });
        match = null;
        if (game) { game.destroy(); game = null; }
    }
    function poll(fn, ms) { if (poller) clearInterval(poller); fn(); poller = setInterval(fn, ms || 1000); }
    function getMe() { return me ? Promise.resolve(me) : api('/api/me').then(function (r) { me = r.user; return me; }); }

    // ---------- screen switching ----------
    var root = h('div', { id: 'flow_container', hidden: true });
    document.body.insertBefore(root, document.getElementById('bottom_bar'));

    function show(build) {
        stopAll();
        root.classList.remove('qf-gamemode');
        SECTIONS.forEach(function (id) { var el = document.getElementById(id); if (el) el.style.display = 'none'; });
        root.hidden = false;
        root.replaceChildren();
        window.scrollTo(0, 0);
        return build(root);
    }
    function closeFlow() { stopAll(); root.hidden = true; root.replaceChildren(); }
    function goHome() {
        closeFlow();
        document.getElementById('bottom_bar').children[0].click();
    }
    function panel(cls) { return h('section', { class: 'qf-panel ' + (cls || '') }); }

    // Bottom bar: "+" opens Make a quiz; every other tab closes the new screens first.
    document.getElementById('bottom_bar').addEventListener('click', function (event) {
        var tab = event.target.closest('#bottom_bar > div');
        if (!tab) return;
        // In the middle of a game a tab click would end it without asking: open the quit question first.
        if (match) {
            event.stopPropagation();
            event.preventDefault();
            match.menu.open('confirm', function () { tab.click(); });
            return;
        }
        if (tab === this.children[2]) {
            event.stopPropagation();
            makeQuiz();
            return;
        }
        closeFlow();
        // Lists may have changed on the new screens (a folder or quiz was made): load them again.
        if (tab === this.children[1] && window.loadQuizFolders) window.loadQuizFolders().catch(function () {});
        if (tab === this.children[0] && window.loadPublicFolders) window.loadPublicFolders();
    }, true);

    // Profile: a folder opens its quiz list.
    var folderList = document.getElementById('quiz_folders_ulists');
    if (folderList) folderList.addEventListener('click', function (event) {
        var button = event.target.closest('.quiz_folder_button');
        if (!button || !button.dataset.folderId) return;
        event.stopPropagation();
        folderView(button.dataset.folderId);
    }, true);

    // Home: public folder cards open, plus "Join a game" and invites.
    var feed = document.getElementById('friend_public_folders');
    if (feed) feed.addEventListener('click', function (event) {
        var card = event.target.closest('.friend_folder_card');
        if (card && card.dataset.folderId) folderView(card.dataset.folderId);
    });
    var feedHeader = document.querySelector('#home_feed .feed_header');
    var inviteBox = h('div', { id: 'qf_invites', 'aria-live': 'polite' });
    if (feedHeader) {
        feedHeader.appendChild(h('button', { type: 'button', class: 'qf-btn qf-btn-primary qf-join-open', onclick: function () { joinGame(); } }, 'Join a game'));
        feedHeader.after(inviteBox);
    }
    function refreshInvites() {
        var home = document.getElementById('home_container');
        if (!home || home.style.display === 'none' || !root.hidden) return;
        api('/api/invites').then(function (r) {
            inviteBox.replaceChildren();
            r.invites.forEach(function (inv) {
                inviteBox.appendChild(h('div', { class: 'qf-invite' },
                    icon('users'),
                    h('span', null, h('strong', { text: fullName(inv.host) }), ' invited you to play ', h('strong', { text: inv.quiz.name })),
                    h('button', { type: 'button', class: 'qf-btn qf-btn-primary qf-btn-sm', onclick: function () { joinGame(inv.code, true); } }, 'Join')));
            });
        }).catch(function () {});
    }
    setInterval(refreshInvites, 3000);
    refreshInvites();

    // ---------- 1. Make a quiz ----------
    function makeQuiz(state) {
        state = state || { file: null, name: '', type: TYPES[0], count: 10, folderId: '' };
        show(function (root) {
            var box = panel('qf-narrow');
            root.appendChild(box);
            var error = h('p', { class: 'qf-error', role: 'alert', text: state.error || '' });
            var fileInput = h('input', { type: 'file', accept: '.pdf,.docx', hidden: true });
            var nameInput = h('input', { class: 'qf-input', type: 'text', maxlength: 80, placeholder: 'Quiz name', value: state.name, oninput: function () { state.name = nameInput.value; } });
            var chosen = h('div');
            var folderSelect = h('select', { class: 'qf-input qf-select' }, h('option', { value: '', text: 'Loading folders...' }));
            var newFolderRow = h('div', { class: 'qf-newfolder', hidden: true });

            function pickFile(file) {
                if (!file) return;
                var ext = file.name.toLowerCase().split('.').pop();
                if (ext !== 'pdf' && ext !== 'docx') { state.file = null; drawFile(); return setError('That file type is not supported. Upload a PDF or DOCX file.'); }
                if (file.size > 8 * 1024 * 1024) { state.file = null; drawFile(); return setError('That file is bigger than 8 MB. Upload a smaller file.'); }
                var reader = new FileReader();
                reader.onload = function () {
                    state.file = { name: file.name, size: file.size, data: String(reader.result).split(',')[1] };
                    if (!state.name) { state.name = file.name.replace(/\.(pdf|docx)$/i, ''); nameInput.value = state.name; }
                    setError('');
                    drawFile();
                };
                reader.readAsDataURL(file);
            }
            function drawFile() {
                chosen.replaceChildren();
                if (!state.file) return;
                chosen.appendChild(h('div', { class: 'qf-chosen' }, icon('file', 'qf-accent'),
                    h('strong', { class: 'qf-grow', text: state.file.name }),
                    h('span', { class: 'qf-muted', text: sizeText(state.file.size) }),
                    h('button', { type: 'button', class: 'qf-iconbtn', 'aria-label': 'Remove file', onclick: function () { state.file = null; fileInput.value = ''; drawFile(); } }, icon('x'))));
            }
            function setError(text) { error.textContent = text; }

            var drop = h('label', { class: 'qf-drop', tabindex: 0 },
                icon('upload', 'qf-accent qf-icon-lg'),
                h('span', null, 'Drop a PDF or DOCX here, or ', h('span', { class: 'qf-link', text: 'choose a file' })),
                h('small', { class: 'qf-muted', text: 'Max 8 MB' }), fileInput);
            fileInput.addEventListener('change', function () { pickFile(fileInput.files[0]); });
            ['dragover', 'dragenter'].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add('qf-drag'); }); });
            ['dragleave', 'drop'].forEach(function (n) { drop.addEventListener(n, function () { drop.classList.remove('qf-drag'); }); });
            drop.addEventListener('drop', function (e) { e.preventDefault(); pickFile(e.dataTransfer.files[0]); });

            function segmented(options, current, onPick, label) {
                var wrap = h('div', { class: 'qf-seg', role: 'radiogroup', 'aria-label': label });
                options.forEach(function (opt) {
                    wrap.appendChild(h('button', { type: 'button', role: 'radio', 'aria-checked': String(opt === current), class: opt === current ? 'qf-on' : '',
                        onclick: function () {
                            Array.from(wrap.children).forEach(function (b) { b.className = ''; b.setAttribute('aria-checked', 'false'); });
                            this.className = 'qf-on'; this.setAttribute('aria-checked', 'true'); onPick(opt);
                        } }, String(opt)));
                });
                return wrap;
            }

            api('/api/quiz-folders').then(function (r) {
                folderSelect.replaceChildren(h('option', { value: '', text: r.folders.length ? 'Choose a folder' : 'No folders yet' }));
                r.folders.forEach(function (f) { folderSelect.appendChild(h('option', { value: f.id, text: f.name })); });
                folderSelect.appendChild(h('option', { value: '__new', text: '+ New folder' }));
                if (!state.folderId && r.folders.length === 1) state.folderId = r.folders[0].id;
                folderSelect.value = state.folderId || '';
                state.folderName = folderSelect.selectedOptions[0] ? folderSelect.selectedOptions[0].textContent : '';
            }).catch(function (e) { setError(e.message); });
            folderSelect.addEventListener('change', function () {
                if (folderSelect.value === '__new') { folderSelect.value = state.folderId || ''; newFolderRow.hidden = false; newFolderRow.querySelector('input').focus(); return; }
                state.folderId = folderSelect.value;
                state.folderName = folderSelect.selectedOptions[0].textContent;
            });
            var newName = h('input', { class: 'qf-input', type: 'text', maxlength: 40, placeholder: 'New folder name' });
            append(newFolderRow, [newName,
                h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: async function () {
                    try {
                        var r = await api('/api/quiz-folders', { method: 'POST', body: { name: newName.value.trim(), isPublic: false } });
                        folderSelect.insertBefore(h('option', { value: r.folder.id, text: r.folder.name }), folderSelect.lastChild);
                        folderSelect.value = state.folderId = r.folder.id;
                        state.folderName = r.folder.name;
                        newFolderRow.hidden = true; newName.value = ''; setError('');
                    } catch (e) { setError(e.message); }
                } }, 'Create'),
                h('button', { type: 'button', class: 'qf-textbtn', onclick: function () { newFolderRow.hidden = true; } }, 'Cancel')]);

            append(box, [
                h('header', { class: 'qf-head' }, h('h1', { text: 'Make a quiz' }), h('p', { class: 'qf-sub', text: 'Upload a handout. We write the questions for you.' })),
                drop, chosen,
                h('label', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Quiz name' }), nameInput),
                h('div', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Game type' }),
                    segmented(TYPES, state.type, function (v) { state.type = v; }, 'Game type')),
                h('div', { class: 'qf-two' },
                    h('div', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Number of questions' }),
                        segmented(COUNTS, state.count, function (v) { state.count = v; }, 'Number of questions')),
                    h('label', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Save to folder' }),
                        h('div', { class: 'qf-selectwrap' }, folderSelect, icon('chev')), newFolderRow)),
                error,
                h('button', { type: 'button', class: 'qf-btn qf-btn-primary qf-btn-block', onclick: function () {
                    if (!state.file) return setError('Choose a PDF or DOCX file first.');
                    if (!state.name.trim()) return setError('Give the quiz a name.');
                    if (!state.folderId) return setError('Choose a folder to save the quiz in.');
                    state.error = '';
                    makingQuiz(state);
                } }, 'Generate quiz')
            ]);
            drawFile();
        });
    }

    // ---------- 1b. Making the quiz (loading) ----------
    function makingQuiz(state) {
        show(function (root) {
            var abort = new AbortController();
            var bar = h('div', { class: 'qf-bar-fill', style: 'width:8%' });
            function step(text) { return h('li', { class: 'qf-step' }, h('span', { class: 'qf-step-mark' }), h('span', { text: text })); }
            var steps = [step('Reading the file'), step('Writing ' + state.count + ' questions...'), step('Saving to ' + (state.folderName || 'your folder'))];
            function setStep(i) {
                steps.forEach(function (s, k) {
                    s.className = 'qf-step' + (k < i ? ' qf-done' : k === i ? ' qf-now' : '');
                    var mark = s.firstChild; mark.replaceChildren(); if (k < i) mark.appendChild(icon('check'));
                });
                bar.style.width = [15, 55, 90, 100][i] + '%';
            }
            var box = panel('qf-narrow');
            append(box, [
                h('header', { class: 'qf-head' }, h('h1', { text: 'Making your quiz' }),
                    h('p', { class: 'qf-sub', text: state.file.name + ' · ' + state.count + ' questions · ' + state.type })),
                h('div', { class: 'qf-bar' }, bar),
                h('ul', { class: 'qf-steps' }, steps),
                h('p', { class: 'qf-muted qf-small', text: 'This takes a few seconds. You can leave this page; the quiz will be in your folder.' }),
                h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () { abort.abort(); makeQuiz(state); } }, 'Cancel')
            ]);
            root.appendChild(box);
            setStep(0);
            later(function () { setStep(1); }, 900);
            api('/api/quizzes/generate', { method: 'POST', signal: abort.signal, body: {
                fileName: state.file.name, fileData: state.file.data, name: state.name.trim(), type: state.type,
                count: state.count, folderId: state.folderId } })
                .then(function (r) {
                    setStep(2);
                    later(function () { setStep(3); later(function () { checkQuestions(r.quiz, 'new'); }, 350); }, 500);
                })
                .catch(function (e) {
                    if (e.name === 'AbortError') return;
                    state.error = e.message;
                    if (e.body && e.body.field === 'file') state.file = null;
                    makeQuiz(state);
                });
        });
    }

    // ---------- 1c. Check questions ----------
    function checkQuestions(quiz, mode) {
        var questions = quiz.questions.map(function (q) { return { id: q.id, text: q.text, choices: q.choices.slice(), answer: q.answer }; });
        var removed = null;
        show(function (root) {
            var box = panel('qf-wide');
            var list = h('div', { class: 'qf-qlist' });
            var error = h('p', { class: 'qf-error', role: 'alert' });
            var sub = h('p', { class: 'qf-sub' });
            var saveBtn = h('button', { type: 'button', class: 'qf-btn qf-btn-primary', onclick: save }, 'Save quiz');

            function blank() {
                return { id: 'new' + Date.now(), text: '', answer: '', editing: true, isNew: true,
                    choices: quiz.type === 'Multiple Choice' ? ['', '', '', ''] : quiz.type === 'True or False' ? ['True', 'False'] : [] };
            }
            function draw() {
                sub.textContent = questions.length + ' questions' + (quiz.source_file ? ' from ' + quiz.source_file : '');
                list.replaceChildren();
                questions.forEach(function (q, i) { list.appendChild(q.editing ? editor(q, i) : card(q, i)); });
                if (removed) list.insertBefore(undoRow(), list.children[removed.index] || null);
            }
            function undoRow() {
                return h('div', { class: 'qf-removed' }, h('span', { text: 'Question ' + (removed.index + 1) + ' removed.' }),
                    h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: function () {
                        questions.splice(removed.index, 0, removed.q); removed = null; draw();
                    } }, 'Undo'));
            }
            function card(q, i) {
                var body;
                if (quiz.type === 'Fill in the blank') {
                    body = h('div', { class: 'qf-choice qf-right' }, icon('check'), h('span', { text: 'Answer: ' + q.answer }));
                } else {
                    body = q.choices.map(function (c) {
                        return h('div', { class: 'qf-choice' + (c === q.answer ? ' qf-right' : '') }, c === q.answer ? icon('check') : h('span', { class: 'qf-icon' }), h('span', { text: c }));
                    });
                }
                return h('article', { class: 'qf-qcard' },
                    h('div', { class: 'qf-qtitle' }, h('strong', { text: (i + 1) + '. ' + q.text }),
                        h('span', { class: 'qf-actions' },
                            h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: function () { q.editing = true; draw(); } }, 'Edit'),
                            h('button', { type: 'button', class: 'qf-textbtn qf-danger', onclick: function () {
                                removed = { index: i, q: questions.splice(i, 1)[0] }; draw();
                            } }, 'Remove'))),
                    h('div', { class: 'qf-choices' }, body));
            }
            function editor(q, i) {
                var text = h('textarea', { class: 'qf-input', rows: 2, maxlength: 300, placeholder: 'Question' });
                text.value = q.text;
                var fields = h('div', { class: 'qf-editfields' });
                var choiceInputs = [], answerInput = null, group = 'ans' + q.id;
                if (quiz.type === 'Multiple Choice') {
                    q.choices.forEach(function (c, k) {
                        var input = h('input', { class: 'qf-input', type: 'text', maxlength: 120, placeholder: 'Choice ' + (k + 1), value: c });
                        var radio = h('input', { type: 'radio', name: group, 'aria-label': 'Right answer' });
                        radio.checked = c !== '' && c === q.answer;
                        choiceInputs.push({ input: input, radio: radio });
                        fields.appendChild(h('label', { class: 'qf-editchoice' }, radio, input));
                    });
                    fields.appendChild(h('small', { class: 'qf-muted', text: 'Pick the dot next to the right answer.' }));
                } else if (quiz.type === 'True or False') {
                    answerInput = h('select', { class: 'qf-input qf-select' }, h('option', { value: 'True', text: 'True' }), h('option', { value: 'False', text: 'False' }));
                    answerInput.value = q.answer || 'True';
                    fields.appendChild(h('label', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Answer' }), answerInput));
                } else {
                    answerInput = h('input', { class: 'qf-input', type: 'text', maxlength: 120, placeholder: 'The missing word', value: q.answer });
                    fields.appendChild(h('label', { class: 'qf-field' }, h('span', { class: 'qf-label', text: 'Answer (write ____ in the question where it goes)' }), answerInput));
                }
                var err = h('p', { class: 'qf-error' });
                return h('article', { class: 'qf-qcard qf-editing' },
                    h('span', { class: 'qf-label', text: 'Question ' + (i + 1) }), text, fields, err,
                    h('div', { class: 'qf-row' },
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm qf-btn-primary', onclick: function () {
                            var next = { text: text.value.trim() };
                            if (quiz.type === 'Multiple Choice') {
                                next.choices = choiceInputs.map(function (c) { return c.input.value.trim(); }).filter(Boolean);
                                var picked = choiceInputs.find(function (c) { return c.radio.checked; });
                                next.answer = picked ? picked.input.value.trim() : '';
                                if (next.choices.length < 2) return (err.textContent = 'Write at least 2 choices.');
                                if (!next.answer) return (err.textContent = 'Pick the right answer.');
                            } else {
                                next.answer = answerInput.value.trim();
                                next.choices = quiz.type === 'True or False' ? ['True', 'False'] : [];
                                if (!next.answer) return (err.textContent = 'Write the answer.');
                            }
                            if (!next.text) return (err.textContent = 'Write the question.');
                            Object.assign(q, next, { editing: false, isNew: false });
                            draw();
                        } }, 'Done'),
                        h('button', { type: 'button', class: 'qf-textbtn', onclick: function () {
                            if (q.isNew) questions.splice(i, 1); else q.editing = false;
                            draw();
                        } }, 'Cancel')));
            }
            async function save() {
                if (questions.some(function (q) { return q.editing; })) return (error.textContent = 'Finish editing the open question first (Done or Cancel).');
                saveBtn.disabled = true; error.textContent = '';
                try {
                    await api('/api/quizzes/' + encodeURIComponent(quiz.id), { method: 'PUT', body: { questions: questions } });
                    quizDetails(quiz.id);
                } catch (e) { error.textContent = e.message; saveBtn.disabled = false; }
            }

            append(box, [
                h('header', { class: 'qf-head qf-head-row' },
                    h('div', null, h('h1', { text: mode === 'edit' ? 'Edit questions' : 'Check your questions' }), sub),
                    h('div', { class: 'qf-row' },
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () {
                            questions.push(blank()); draw(); list.lastChild.scrollIntoView({ block: 'center' });
                        } }, 'Add question'),
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: async function () {
                            var btn = this; btn.disabled = true; btn.textContent = 'Making...';
                            try {
                                var r = await api('/api/quizzes/' + encodeURIComponent(quiz.id) + '/regenerate', { method: 'POST' });
                                questions = r.questions; removed = null; draw();
                            } catch (e) { error.textContent = e.message; }
                            btn.disabled = false; btn.textContent = 'Make new ones';
                        } }, 'Make new ones'))),
                list,
                error,
                h('footer', { class: 'qf-foot' }, h('span', { class: 'qf-muted', text: 'Saves to: ' + (quiz.folder_name || 'your folder') }), saveBtn)
            ]);
            root.appendChild(box);
            draw();
        });
    }

    // ---------- 2a. Folder - quizzes ----------
    function folderView(folderId) {
        show(function (root) {
            var box = panel('qf-wide');
            box.appendChild(h('p', { class: 'qf-muted', text: 'Loading...' }));
            root.appendChild(box);
            api('/api/quiz-folders/' + encodeURIComponent(folderId) + '/quizzes').then(function (r) {
                var f = r.folder;
                var ready = r.quizzes.filter(function (q) { return q.status === 'ready'; }).length;
                box.replaceChildren(
                    h('header', { class: 'qf-folderhead' }, icon('folder', 'qf-icon-xl'),
                        h('div', { class: 'qf-grow' }, h('h1', { text: f.name }),
                            h('p', { class: 'qf-sub', text: (f.is_public ? 'Public' : 'Private') + ' · ' + ready + (ready === 1 ? ' quiz' : ' quizzes') + ' · @' + f.owner })),
                        f.mine ? h('button', { type: 'button', class: 'qf-btn qf-btn-sm qf-btn-primary', onclick: function () {
                            makeQuiz({ file: null, name: '', type: TYPES[0], count: 10, folderId: f.id, folderName: f.name });
                        } }, 'Make a quiz here') : null),
                    r.quizzes.length ? h('div', { class: 'qf-list' }, r.quizzes.map(function (q) {
                        var draft = q.status !== 'ready';
                        return h('div', { class: 'qf-item', role: 'button', tabindex: 0, onclick: function () {
                            if (draft) api('/api/quizzes/' + encodeURIComponent(q.id)).then(function (d) { checkQuestions(d.quiz, 'new'); });
                            else quizDetails(q.id);
                        } }, icon('file', 'qf-accent'),
                            h('div', { class: 'qf-grow' }, h('strong', { text: q.name }),
                                h('small', { class: 'qf-muted', text: q.type + ' · ' + q.question_count + ' questions' + (draft ? ' · not saved yet' : '') })),
                            h('button', { type: 'button', class: 'qf-btn qf-btn-sm' + (draft ? '' : ' qf-btn-primary') }, draft ? 'Check' : 'Play'));
                    })) : h('div', { class: 'qf-empty' }, h('span', { text: 'No quizzes yet.' }),
                        f.mine ? h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: function () {
                            makeQuiz({ file: null, name: '', type: TYPES[0], count: 10, folderId: f.id, folderName: f.name });
                        } }, 'Make a quiz here') : null)
                );
            }).catch(function (e) { box.replaceChildren(h('p', { class: 'qf-error', text: e.message })); });
        });
    }

    // ---------- 2b. Quiz details ----------
    function quizDetails(quizId) {
        show(function (root) {
            var box = panel('qf-narrow');
            box.appendChild(h('p', { class: 'qf-muted', text: 'Loading...' }));
            root.appendChild(box);
            api('/api/quizzes/' + encodeURIComponent(quizId)).then(function (r) {
                var q = r.quiz;
                var error = h('p', { class: 'qf-error', role: 'alert' });
                var more = h('div', { class: 'qf-row' });
                function drawMore() {
                    more.replaceChildren();
                    if (!q.mine) return;
                    append(more, [
                        h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: function () { checkQuestions(q, 'edit'); } }, 'Edit questions'),
                        h('button', { type: 'button', class: 'qf-textbtn qf-danger', onclick: function () {
                            more.replaceChildren(h('span', { text: 'Delete this quiz for good?' }),
                                h('button', { type: 'button', class: 'qf-textbtn qf-danger', onclick: async function () {
                                    try { await api('/api/quizzes/' + encodeURIComponent(q.id), { method: 'DELETE' }); folderView(q.folder_id); }
                                    catch (e) { error.textContent = e.message; }
                                } }, 'Yes, delete'),
                                h('button', { type: 'button', class: 'qf-textbtn', onclick: drawMore }, 'No'));
                        } }, 'Delete quiz')]);
                }
                drawMore();
                box.replaceChildren(
                    h('header', { class: 'qf-folderhead' }, icon('file', 'qf-accent qf-icon-xl'),
                        h('div', null, h('h1', { text: q.name }), h('p', { class: 'qf-sub', text: 'by @' + q.owner + ' · in ' + q.folder_name }))),
                    h('div', { class: 'qf-chips' }, h('span', { text: q.type }), h('span', { text: q.question_count + ' questions' }),
                        q.source_file ? h('span', { text: 'From ' + q.source_file }) : null,
                        q.best_points ? h('span', { text: 'Your best: ' + q.best_points }) : null),
                    h('div', { class: 'qf-modes' },
                        h('button', { type: 'button', class: 'qf-mode qf-mode-on', onclick: function () { play(q, { mode: 'solo' }); } },
                            icon('play', 'qf-icon-lg'), h('strong', { text: 'Play solo' }), h('small', { text: 'Start now, by yourself' })),
                        h('button', { type: 'button', class: 'qf-mode', onclick: async function () {
                            try { var l = await api('/api/lobbies', { method: 'POST', body: { quizId: q.id } }); hostLobby(l.lobby.code); }
                            catch (e) { error.textContent = e.message; }
                        } }, icon('users', 'qf-icon-lg'), h('strong', { text: 'Play with friends' }), h('small', { text: 'Make a lobby and share a Game ID' }))),
                    error, more);
            }).catch(function (e) { box.replaceChildren(h('p', { class: 'qf-error', text: e.message })); });
        });
    }

    // ---------- 3. Lobby ----------
    function gameIdBox(code) {
        var copy = h('button', { type: 'button', class: 'qf-copy', onclick: function () {
            var done = function () { copy.lastChild.textContent = 'Copied'; later(function () { copy.lastChild.textContent = 'Copy'; }, 1500); };
            if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(code).then(done);
            else { var t = h('textarea'); t.value = code; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); done(); }
        } }, icon('copy'), h('span', { text: 'Copy' }));
        return h('div', { class: 'qf-gameid' }, h('span', { class: 'qf-eyebrow', text: 'GAME ID' }), h('div', { class: 'qf-code' }, h('strong', { text: code }), copy));
    }
    function personRow(p, right) {
        return h('div', { class: 'qf-person' }, h('div', { class: 'qf-grow' }, h('strong', { text: fullName(p) }), h('small', { class: 'qf-muted', text: '@' + p.username })), right);
    }
    function tag(text) { return h('span', { class: 'qf-tag', text: text }); }

    function joinGame(code, auto) {
        show(function (root) {
            var box = panel('qf-small');
            var input = h('input', { class: 'qf-input qf-codeinput', type: 'text', maxlength: 7, placeholder: 'ABC-123', autocomplete: 'off', 'aria-label': 'Game ID', value: code || '' });
            var status = h('div');
            var error = h('p', { class: 'qf-error', role: 'alert' });
            var askBtn = h('button', { type: 'button', class: 'qf-btn qf-btn-primary qf-btn-block', onclick: ask }, 'Ask to join');
            input.addEventListener('input', function () {
                var raw = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
                input.value = raw.length > 3 ? raw.slice(0, 3) + '-' + raw.slice(3) : raw;
            });
            input.addEventListener('keydown', function (e) { if (e.key === 'Enter') ask(); });
            async function ask() {
                error.textContent = '';
                if (input.value.length !== 7) return (error.textContent = 'A Game ID has 6 letters and numbers, like K7Q-42M.');
                askBtn.disabled = true;
                try {
                    var r = await api('/api/lobbies/' + encodeURIComponent(input.value) + '/join', { method: 'POST' });
                    if (r.lobby.role === 'player') return playerLobby(r.lobby.code);
                    status.replaceChildren(h('div', { class: 'qf-waiting' }, h('span', { class: 'qf-pulse' }),
                        h('span', { class: 'qf-grow', text: 'Request sent. Waiting for @' + r.lobby.host.username + ' to let you in...' }),
                        h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: function () {
                            api('/api/lobbies/' + encodeURIComponent(r.lobby.code) + '/leave', { method: 'POST' });
                            stopAll(); status.replaceChildren(); askBtn.disabled = false;
                        } }, 'Cancel')));
                    poll(function () {
                        api('/api/lobbies/' + encodeURIComponent(r.lobby.code)).then(function (s) {
                            if (s.lobby.role === 'player') playerLobby(s.lobby.code);
                        }).catch(function (e) { stopAll(); status.replaceChildren(); askBtn.disabled = false; error.textContent = e.body && e.body.closed ? 'The host did not let you in, or closed the lobby.' : e.message; });
                    }, 1000);
                } catch (e) { error.textContent = e.message; askBtn.disabled = false; }
            }
            append(box, [h('h1', { text: 'Join a game' }), h('p', { class: 'qf-sub', text: 'Ask the host for the Game ID.' }), input, askBtn, status, error]);
            root.appendChild(box);
            if (auto && code) ask(); else input.focus();
        });
    }

    function hostLobby(code) {
        show(function (root) {
            var left = panel('qf-lobby-main'), right = panel('qf-lobby-side');
            root.appendChild(h('div', { class: 'qf-lobby' }, left, right));
            var error = h('p', { class: 'qf-error', role: 'alert' });
            var friends = [];
            api('/api/friends').then(function (r) { friends = r.friends; }).catch(function () {});
            function act(path, body) {
                return api('/api/lobbies/' + encodeURIComponent(code) + path, { method: 'POST', body: body || {} }).then(function (r) { draw(r.lobby); }).catch(function (e) { error.textContent = e.message; });
            }
            var drawn = false, startBtn, closeBtn, playersBox, playersHead, reqBox, reqCount, inviteBox;
            function draw(l) {
                if (l.status !== 'waiting') { stopAll(); return startGame(l); }
                if (!drawn) {
                    drawn = true;
                    playersHead = h('span', { class: 'qf-muted' });
                    playersBox = h('div', { class: 'qf-people' });
                    startBtn = h('button', { type: 'button', class: 'qf-btn qf-btn-primary', onclick: function () { act('/start'); } }, 'Start game');
                    closeBtn = h('button', { type: 'button', class: 'qf-textbtn qf-danger', onclick: function () {
                        api('/api/lobbies/' + encodeURIComponent(code) + '/leave', { method: 'POST' }).finally(function () { quizDetails(l.quiz.id); });
                    } }, 'Close lobby');
                    append(left, [h('h1', { text: 'Your lobby' }),
                        h('p', { class: 'qf-sub', text: l.quiz.name + ' · ' + l.quiz.type + ' · ' + l.quiz.question_count + ' questions' }),
                        gameIdBox(l.code), h('div', { class: 'qf-subhead' }, h('h2', { text: 'Players' }), playersHead), playersBox, error,
                        h('div', { class: 'qf-row' }, startBtn, closeBtn)]);
                    reqCount = h('span', { class: 'qf-muted' });
                    reqBox = h('div', { class: 'qf-people' });
                    inviteBox = h('div', { class: 'qf-people' });
                    append(right, [h('div', { class: 'qf-subhead' }, h('h2', { text: 'Asking to join' }), reqCount), reqBox,
                        h('h2', { text: 'Invite friends' }), inviteBox, h('small', { class: 'qf-muted', text: 'Friends get the invite on their Home page.' })]);
                }
                playersHead.textContent = l.players.length + ' of ' + l.max_players;
                playersBox.replaceChildren.apply(playersBox, l.players.map(function (p) {
                    return personRow(p, p.id === l.host.id ? tag('Host · You') :
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () { act('/remove', { userId: p.id }); } }, 'Remove'));
                }));
                startBtn.disabled = l.players.length < 2;
                startBtn.title = l.players.length < 2 ? 'Wait for at least one more player' : '';
                reqCount.textContent = String(l.requests.length);
                reqBox.replaceChildren.apply(reqBox, l.requests.length ? l.requests.map(function (p) {
                    return personRow(p, h('button', { type: 'button', class: 'qf-btn qf-btn-sm qf-btn-primary', onclick: function () { act('/admit', { userId: p.id }); } }, 'Let in'));
                }) : [h('small', { class: 'qf-muted', text: 'Nobody yet. Share the Game ID.' })]);
                var inLobby = l.players.map(function (p) { return p.id; });
                var open = friends.filter(function (f) { return inLobby.indexOf(f.id) < 0; });
                inviteBox.replaceChildren.apply(inviteBox, open.length ? open.map(function (f) {
                    return personRow(f, l.invited.indexOf(f.id) >= 0 ? tag('Invited') :
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () { act('/invite', { userId: f.id }); } }, 'Invite'));
                }) : [h('small', { class: 'qf-muted', text: 'No friends to invite. Add friends on your Profile.' })]);
            }
            poll(function () {
                api('/api/lobbies/' + encodeURIComponent(code)).then(function (r) { draw(r.lobby); })
                    .catch(function (e) { stopAll(); left.replaceChildren(h('p', { class: 'qf-error', text: e.message })); });
            }, 1000);
        });
    }

    function playerLobby(code) {
        show(function (root) {
            var box = panel('qf-narrow');
            root.appendChild(box);
            var drawn = false, playersBox;
            function draw(l) {
                if (l.status !== 'waiting') { stopAll(); return startGame(l); }
                if (!drawn) {
                    drawn = true;
                    playersBox = h('div', { class: 'qf-people' });
                    append(box, [h('h1', { text: l.host.first_name + '’s lobby' }),
                        h('p', { class: 'qf-sub', text: l.quiz.name + ' · ' + l.quiz.type + ' · ' + l.quiz.question_count + ' questions' }),
                        gameIdBox(l.code),
                        h('div', { class: 'qf-waiting qf-plain' }, h('span', { class: 'qf-pulse qf-green' }), h('strong', { text: 'You are in. Waiting for the host to start...' })),
                        playersBox,
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () {
                            api('/api/lobbies/' + encodeURIComponent(code) + '/leave', { method: 'POST' }).finally(goHome);
                        } }, 'Leave lobby')]);
                }
                getMe().then(function (u) {
                    playersBox.replaceChildren.apply(playersBox, l.players.map(function (p) {
                        return personRow(p, p.id === l.host.id ? tag('Host') : p.id === u.id ? tag('You') : null);
                    }));
                });
            }
            poll(function () {
                api('/api/lobbies/' + encodeURIComponent(code)).then(function (r) { draw(r.lobby); })
                    .catch(function (e) {
                        stopAll();
                        box.replaceChildren(h('h1', { text: 'Lobby closed' }), h('p', { class: 'qf-sub', text: e.body && e.body.closed ? 'The host closed the lobby or removed you.' : e.message }),
                            h('button', { type: 'button', class: 'qf-btn qf-btn-primary', onclick: goHome }, 'Back to home'));
                    });
            }, 1000);
        });
    }

    function startGame(lobby) {
        api('/api/lobbies/' + encodeURIComponent(lobby.code) + '/questions').then(function (r) {
            play(r.quiz, { mode: 'multiplayer', code: lobby.code });
        }).catch(function (e) { show(function (root) { root.appendChild(panel('qf-narrow')).appendChild(h('p', { class: 'qf-error', text: e.message })); }); });
    }

    // ---------- The game (plain question screen until the minigames plug in here) ----------
    // A game gets the quiz and must call finish(answers) with [{questionId, answer, ms, tries}].
    function play(quiz, ctx) {
        // The minigames take over when they support this quiz type; the plain screen below is the fallback.
        var games = window.Phaser ? [window.BalloonPop, window.DoorDash, window.TypingDefense].filter(function (g) { return g && g.supports(quiz); }) : [];
        if (games.length) return playRuns(games);
        var answers = [];
        var index = 0;
        var points = 0;
        show(function (root) {
            var box = panel('qf-play');
            root.appendChild(box);
            function next() {
                if (index >= quiz.questions.length) return finish(answers);
                var q = quiz.questions[index];
                var started = Date.now();
                var tries = 0;
                var over = false;
                var fill = h('div', { class: 'qf-timer-fill' });
                var feedback = h('p', { class: 'qf-feedback', 'aria-live': 'assertive' });
                var area = h('div', { class: 'qf-answers' });
                box.replaceChildren(
                    h('div', { class: 'qf-playtop' }, h('span', { class: 'qf-eyebrow', text: quiz.name.toUpperCase() }),
                        h('span', { class: 'qf-muted', text: 'Question ' + (index + 1) + ' of ' + quiz.questions.length + ' · ' + points + ' points' })),
                    h('div', { class: 'qf-timer' }, fill),
                    h('h1', { class: 'qf-question', text: q.text }), area, feedback);
                fill.style.transitionDuration = SECONDS_PER_QUESTION + 's';
                requestAnimationFrame(function () { requestAnimationFrame(function () { fill.style.width = '0%'; }); });
                var timeUp = later(function () { end('', false, true); }, SECONDS_PER_QUESTION * 1000);

                function end(answer, right, late) {
                    if (over) return;
                    over = true;
                    clearTimeout(timeUp);
                    var ms = Date.now() - started;
                    answers.push({ questionId: q.id, answer: answer, ms: ms, tries: Math.max(1, tries) });
                    fill.style.transitionDuration = '0s'; fill.style.width = getComputedStyle(fill).width;
                    if (right) {
                        var gain = Math.max(40, 100 - (Math.max(1, tries) - 1) * 20) + Math.max(0, Math.round(20 * (1 - ms / (SECONDS_PER_QUESTION * 1000))));
                        points += gain;
                        feedback.className = 'qf-feedback qf-good';
                        feedback.textContent = 'Correct! +' + gain;
                    } else {
                        feedback.className = 'qf-feedback qf-bad';
                        feedback.textContent = (late ? 'Too late! ' : 'Missed. ') + 'Answer: ' + q.answer;
                    }
                    Array.from(area.querySelectorAll('button, input')).forEach(function (el) { el.disabled = true; });
                    Array.from(area.querySelectorAll('.qf-answer')).forEach(function (b) {
                        if (b.dataset.value === q.answer) b.classList.add('qf-answer-right');
                        else if (b.dataset.value === answer) b.classList.add('qf-answer-wrong');
                    });
                    index++;
                    later(next, right ? 1100 : 2200);
                }
                if (quiz.type === 'Fill in the blank') {
                    var input = h('input', { class: 'qf-input qf-fill', type: 'text', maxlength: 60, autocomplete: 'off', placeholder: 'Type the missing word, then Enter', 'aria-label': 'Your answer' });
                    var hint = h('small', { class: 'qf-muted', text: 'Small typos are OK. A wrong word can be tried again.' });
                    function submit() {
                        var v = input.value.trim();
                        if (!v || over) return;
                        tries++;
                        if (closeEnough(v, q.answer)) return end(v, true);
                        feedback.className = 'qf-feedback qf-bad';
                        feedback.textContent = 'Not it - try again.' + (tries === 1 ? ' Hint: starts with ' + q.answer.charAt(0).toUpperCase() : '');
                        input.select();
                        lastWrong = v;
                    }
                    var lastWrong = '';
                    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
                    append(area, [h('div', { class: 'qf-row' }, input, h('button', { type: 'button', class: 'qf-btn qf-btn-primary', onclick: submit }, 'Fire')), hint]);
                    // time running out keeps the last wrong word as the answer
                    clearTimeout(timeUp);
                    timeUp = later(function () { end(lastWrong, false, true); }, SECONDS_PER_QUESTION * 1000);
                    input.focus();
                } else {
                    q.choices.forEach(function (c, k) {
                        area.appendChild(h('button', { type: 'button', class: 'qf-answer', dataset: { value: c }, onclick: function () { tries = 1; end(c, c === q.answer); } },
                            h('span', { class: 'qf-key', text: String(k + 1) }), h('span', { text: c })));
                    });
                    document.onkeydown = function (e) {
                        var n = Number(e.key);
                        if (n >= 1 && n <= q.choices.length && !over) area.children[n - 1].click();
                    };
                }
            }
            next();
        });

        // A quiz is played as runs of 3-4 questions, each run in one minigame, taking turns (a new minigame every question
        // costs reading time; runs of 3-4 keep the variety). Score and streak carry over between runs.
        // The order comes from the quiz id + Game ID, so everyone in a lobby gets the same minigames in the same order.
        function playRuns(games) {
            // one minigame for this type (Fill in the blank = Typing Defense): the whole quiz is one run, so the slime wave
            // and the tower hearts last the whole quiz
            var n = quiz.questions.length, count = games.length > 1 ? Math.max(1, Math.ceil(n / 4)) : 1, sizes = [];
            for (var i = 0; i < count; i++) sizes.push(Math.floor(n / count) + (i < n % count ? 1 : 0)); // 10 -> 4, 3, 3
            var seed = String(quiz.id || '') + (ctx.code || ''), first = 0;
            for (var c = 0; c < seed.length; c++) first = (first * 31 + seed.charCodeAt(c)) % 9973;
            var all = [], state = { score: 0, streak: 0 }, offset = 0, run = 0;
            show(function (root) {
                root.classList.add('qf-gamemode');
                var stage = h('div', { class: 'qf-game' });
                root.appendChild(stage);
                match = { multi: ctx.mode === 'multiplayer', code: ctx.code, announced: {} };
                match.menu = gameMenu(stage, match);
                var current = null;
                var reporter = window.QuizReport ? window.QuizReport.gameButton(stage, function () { return { quizId: quiz.id, question: current }; }) : null;
                function startRun() {
                    var size = sizes[run];
                    var part = Object.assign({}, quiz, { questions: quiz.questions.slice(offset, offset + size) });
                    game = games[(first + run) % games.length].start({ parent: stage, quiz: part,
                        multiplayer: ctx.mode === 'multiplayer' ? { code: ctx.code } : null,
                        onPlayerLeft: function (id, name) { if (match && !match.announced[id]) { match.announced[id] = true; leftToast(stage, name); } },
                        onQuestion: function (q) { current = q; if (reporter) reporter.next(); },
                        onEnded: endedByAdmin,
                        run: { offset: offset, total: n, score: state.score, streak: state.streak, hearts: state.hearts, last: run === sizes.length - 1 },
                        onFinish: function (list, st) {
                            all = all.concat(list); state = st; offset += size; run++;
                            if (run >= sizes.length) return finish(all);
                            if (game) { game.destroy(); game = null; }
                            if (ctx.mode === 'multiplayer') return roomCheck(stage, ctx.code, list, games[(first + run) % games.length], startRun);
                            later(startRun, 0);
                        } });
                }
                startRun();
            });
        }

        function finish(list) {
            loading('Adding up your score...', ctx.mode === 'solo' ? 'Checking your answers' : 'Sending your answers to the lobby');
            if (ctx.mode === 'solo') {
                api('/api/quizzes/' + encodeURIComponent(quiz.id) + '/results', { method: 'POST', body: { answers: list } })
                    .then(function (r) { results(r.result, { mode: 'solo', quiz: quiz }); })
                    .catch(function (e) { alertBox(e.message); });
            } else {
                api('/api/lobbies/' + encodeURIComponent(ctx.code) + '/finish', { method: 'POST', body: { answers: list } })
                    .then(function () { waitForOthers(ctx.code, quiz); })
                    .catch(function (e) { if (e.body && e.body.ended) return endedByAdmin(e.message); alertBox(e.message); });
            }
        }
    }
    // ---------- game menu: pause (solo) / menu (multiplayer), quit with a confirm ----------
    // A pause menu, and a confirm step before the one action that loses progress, with the safe choice focused. Multiplayer never pauses (the others keep playing), it only blocks input behind the menu.
    function gameMenu(stage, m) {
        var cover = null, after = null;
        function stop(e) { e.stopPropagation(); }
        var btn = h('button', { type: 'button', class: 'qf-menu-btn', 'aria-label': 'Game menu (Esc)', title: 'Game menu (Esc)',
            onpointerdown: stop, onclick: function () { open('menu'); } }, icon('pause'));
        stage.appendChild(btn);
        // Esc opens / closes. While the menu is open, keys meant for the game (1-4, typing, Enter) are stopped before
        // the game hears them; keys inside the menu work but stop at the menu.
        function onKey(e) {
            if (e.key === 'Escape') { if (e.repeat) return; e.preventDefault(); e.stopPropagation(); return cover ? close() : open('menu'); }
            if (cover && !cover.contains(e.target)) { e.preventDefault(); e.stopPropagation(); }
        }
        window.addEventListener('keydown', onKey, true);
        cleanups.push(function () { window.removeEventListener('keydown', onKey, true); });

        function open(view, then) {
            after = then || null;
            if (!cover) {
                cover = h('div', { class: 'qf-menu-cover', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qf-menu-title',
                    onpointerdown: stop, onkeydown: stop });
                stage.appendChild(cover);
                if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
                if (!m.multi && game && game.pause) game.pause();
                btn.hidden = true;
            }
            draw(view);
        }
        function close() {
            if (!cover) return;
            cover.remove(); cover = null; after = null; btn.hidden = false;
            if (!m.multi && game && game.resume) game.resume();
            var input = stage.querySelector('input:not([readonly])'); // Typing Defense: back in the type box
            if (input) input.focus();
        }
        function draw(view) {
            var keep = h('button', { type: 'button', class: 'qf-menu-keep', onclick: close }, 'Keep playing');
            var card = h('div', { class: 'qf-moment-card qf-menu-card' });
            if (view === 'menu') {
                append(card, [h('span', { class: 'qf-moment-eyebrow', text: m.multi ? 'GAME MENU' : 'PAUSED' }),
                    h('h2', { id: 'qf-menu-title', text: m.multi ? 'Game menu' : 'Paused' }),
                    h('p', { class: 'qf-moment-line', text: m.multi ? 'The game keeps going. The others are still playing.' : 'The game waits for you.' }),
                    h('div', { class: 'qf-menu-actions' }, keep,
                        h('button', { type: 'button', class: 'qf-menu-quit', onclick: function () { draw('confirm'); } }, 'Quit game'))]);
            } else {
                append(card, [h('span', { class: 'qf-moment-eyebrow', text: 'QUIT GAME' }),
                    h('h2', { id: 'qf-menu-title', text: 'Quit this game?' }),
                    h('p', { class: 'qf-moment-line', text: m.multi ? "Your score won't count, and you'll leave the room. The others keep playing."
                        : "Your answers so far won't be saved." }),
                    h('div', { class: 'qf-menu-actions' }, keep,
                        h('button', { type: 'button', class: 'qf-menu-quit qf-menu-yes', onclick: quitNow }, 'Yes, quit'))]);
            }
            cover.replaceChildren(card);
            keep.focus();
        }
        function quitNow() {
            var then = after;
            if (m.multi) sendQuit(m.code);
            stopAll(); // ends the minigame, the race and these key handlers
            if (then) then(); else goHome();
        }
        return { open: open };
    }
    // keepalive: the request still goes out when the page is closing
    function sendQuit(code) {
        try {
            fetch('/api/lobbies/' + encodeURIComponent(code) + '/quit', { method: 'POST', keepalive: true,
                headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(function () {});
        } catch (e) { /* page already gone */ }
    }
    // A sudden quit (tab closed, refresh, browser closed): ask first, and if the page really goes, tell the lobby at once
    // so the others see "<name> left the game" now instead of after 45 s of silence.
    window.addEventListener('beforeunload', function (e) { if (match) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pagehide', function () { if (match && match.multi) sendQuit(match.code); });
    // "<name> left the game" over the stage, for 4 s. Several stack.
    function leftToast(stage, name) {
        var list = stage.querySelector('.qf-toasts') || stage.appendChild(h('div', { class: 'qf-toasts', 'aria-live': 'polite' }));
        var toast = h('div', { class: 'qf-left-toast' }, h('span', { class: 'qf-left-dot' }), h('span', { text: name + ' left the game' }));
        list.appendChild(toast);
        later(function () { toast.classList.add('qf-toast-out'); later(function () { toast.remove(); }, 400); }, 4000);
    }

    // ---------- shared moment between runs (multiplayer) ----------
    var GAME_NAMES = [['BalloonPop', 'Balloon Pop'], ['DoorDash', 'Door Dash'], ['TypingDefense', 'Typing Defense']];
    function gameName(g) { var m = GAME_NAMES.find(function (n) { return window[n[0]] === g; }); return m ? m[1] : 'the next game'; }
    function cut(text, n) { text = String(text || ''); return text.length > n ? text.slice(0, n - 1).trim() + '...' : text; }
    // What the card says. "so far" while some players have not reached those questions yet.
    function momentLines(m, forResults) {
        var soFar = !forResults && m.answered < m.players ? ' so far' : '';
        var of = m.right + ' of ' + m.answered;
        if (m.kind === 'only_you') return { title: 'Only you got Q' + m.number + '!', line: 'You were the only one of ' + m.answered + ' who knew it' + soFar + '.', question: m.text, answer: m.answer };
        if (m.kind === 'hardest') return { title: (forResults ? 'Hardest question: Q' : 'Tough one: Q') + m.number,
            line: m.right === 0 ? 'Nobody got it' + soFar + ' (' + m.answered + ' tried).' : 'Only ' + of + ' got it' + soFar + '.', question: m.text, answer: m.answer };
        if (m.kind === 'everyone') return { title: 'Everyone got them all!', line: forResults ? 'The whole room got every question right.' : 'All ' + m.answered + ' of you got every question' + soFar + '.' };
        return { title: "You're in front!", line: 'The others have not reached these questions yet.' };
    }
    function roomCheck(stage, code, list, nextGame, go) {
        var started = Date.now(), done = false, cover;
        function next() { if (done) return; done = true; later(function () { cover.remove(); go(); }, 0); }
        var card = h('div', { class: 'qf-moment-card' }, h('span', { class: 'qf-moment-eyebrow', text: 'ROOM CHECK' }), h('div', { class: 'qf-moment-dots' }, h('span'), h('span'), h('span')));
        cover = h('div', { class: 'qf-moment-cover' }, card);
        stage.appendChild(cover);
        var timeout = later(next, 2500); // a slow server never holds up the game
        api('/api/lobbies/' + encodeURIComponent(code) + '/marks', { method: 'POST', body: { answers: list } }).then(function (r) {
            if (done) return;
            clearTimeout(timeout);
            var t = momentLines(r.moment, false);
            var bar = h('div', { class: 'qf-moment-bar' }, h('i'));
            card.replaceChildren();
            append(card, [h('span', { class: 'qf-moment-eyebrow', text: 'ROOM CHECK' }),
                h('h2', { text: t.title }), h('p', { class: 'qf-moment-line', text: t.line }),
                t.question ? h('p', { class: 'qf-moment-q', text: cut(t.question, 140) }) : null,
                t.answer ? h('span', { class: 'qf-moment-answer', text: 'Answer: ' + cut(t.answer, 60) }) : null,
                h('div', { class: 'qf-moment-next' }, h('span', { text: 'Next: ' + gameName(nextGame) }), bar)]); // append skips the empty parts
            var hold = t.question ? 4500 : 3000;
            requestAnimationFrame(function () { requestAnimationFrame(function () { bar.firstChild.style.transitionDuration = hold + 'ms'; bar.firstChild.style.width = '100%'; }); });
            later(next, Math.max(0, hold - (Date.now() - started) + 400));
        }).catch(next);
    }

    function closeEnough(given, answer) {
        var a = String(given).trim().toLowerCase().replace(/\s+/g, ' '), b = String(answer).trim().toLowerCase().replace(/\s+/g, ' ');
        if (a === b) return true;
        if (b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
        var i = 0, j = 0, edits = 0;
        while (i < a.length && j < b.length) {
            if (a[i] === b[j]) { i++; j++; continue; }
            if (++edits > 1) return false;
            if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
        }
        return edits + (a.length - i) + (b.length - j) <= 1;
    }
    // Loading screen between steps (game end -> results), so the page never sits blank while the server works.
    function loading(title, sub) {
        show(function (root) {
            var box = panel('qf-narrow qf-loading');
            append(box, [h('span', { class: 'qf-spinner', role: 'status', 'aria-label': 'Loading' }),
                h('h1', { text: title }), sub ? h('p', { class: 'qf-sub', text: sub }) : null]);
            root.appendChild(box);
        });
    }
    // An admin ended the game: say so with their message, then home.
    function endedByAdmin(message) {
        show(function (root) {
            var box = panel('qf-narrow');
            append(box, [h('h1', { text: 'Game ended' }), h('p', { class: 'qf-sub', text: message }),
                h('button', { type: 'button', class: 'qf-btn qf-btn-primary', onclick: goHome }, 'Back to home')]);
            root.appendChild(box);
        });
    }
    function alertBox(text) { show(function (root) { root.appendChild(panel('qf-narrow')).appendChild(h('p', { class: 'qf-error', text: text })); }); }

    function waitForOthers(code, quiz) {
        show(function (root) {
            var box = panel('qf-narrow');
            var line = h('p', { class: 'qf-sub' });
            var gone = h('p', { class: 'qf-muted qf-small' });
            append(box, [h('h1', { text: 'Nice! You finished.' }), h('div', { class: 'qf-waiting qf-plain' }, h('span', { class: 'qf-pulse' }), line), gone]);
            root.appendChild(box);
            poll(function () {
                api('/api/lobbies/' + encodeURIComponent(code) + '/results').then(function (r) {
                    if (r.result.status === 'done') { stopAll(); return results(r.result, { mode: 'multiplayer', quiz: quiz, code: code }); }
                    var left = r.result.left || [];
                    line.textContent = 'Waiting for the others: ' + r.result.ranking.length + ' of ' + (r.result.players - left.length) + ' done...';
                    gone.textContent = left.length ? left.join(', ') + ' left the game.' : '';
                }).catch(function (e) { stopAll(); line.textContent = e.message; });
            }, 1000);
        });
    }

    // ---------- 4a. Game results ----------
    function results(result, ctx) {
        getMe().then(function (u) {
            show(function (root) {
                var box = panel('qf-results');
                var multi = ctx.mode === 'multiplayer';
                var place = multi ? result.ranking.findIndex(function (p) { return p.id === u.id; }) + 1 : 0;
                var stat = function (big, small) { return h('div', { class: 'qf-stat' }, h('strong', { text: big }), h('small', { class: 'qf-muted', text: small })); };
                append(box, [
                    h('header', { class: 'qf-head' }, h('span', { class: 'qf-eyebrow', text: result.quiz_name.toUpperCase() + ' · GAME OVER' }),
                        h('h1', { class: 'qf-big', text: multi ? 'You placed ' + ordinal(place) : (result.new_best ? 'New best score!' : 'Quiz complete') })),
                    h('div', { class: 'qf-stats' },
                        stat(result.correct + ' / ' + result.total, 'correct'),
                        stat(String(result.points), result.heart_bonus ? 'points (+' + result.heart_bonus + ' tower bonus)' : 'points'),
                        multi ? stat(ordinal(place), 'of ' + result.players + ' players') : stat(String(result.best_points), 'your best on this quiz')),
                    multi ? h('div', { class: 'qf-ranking' }, result.ranking.map(function (p, i) {
                        return h('div', { class: 'qf-rank' + (p.id === u.id ? ' qf-rank-me' : '') },
                            h('span', { class: 'qf-place' + (i === 0 ? ' qf-gold' : ''), text: String(i + 1) }),
                            h('strong', { class: 'qf-grow', text: fullName(p) + (p.id === u.id ? ' (you)' : '') }),
                            h('small', { class: 'qf-muted', text: p.correct + ' / ' + p.total + ' correct' }),
                            h('strong', { text: String(p.points) }));
                    })) : null,
                    multi && result.left && result.left.length ? h('p', { class: 'qf-muted qf-small', text: result.left.join(', ') + ' left the game before the end.' }) : null,
                    multi && result.moment ? resultMoment(result.moment) : null,
                    h('div', { class: 'qf-row' },
                        h('button', { type: 'button', class: 'qf-btn qf-btn-primary qf-btn-wide', onclick: function () { playAgain(ctx, u); } }, 'Play again'),
                        h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () { checkAnswers(result, ctx); } }, 'Check answers'),
                        h('button', { type: 'button', class: 'qf-textbtn qf-link', onclick: goHome }, 'Back to home'))
                ]);
                root.appendChild(box);
            });
        });
    }
    function resultMoment(m) {
        var t = momentLines(m, true);
        return h('div', { class: 'qf-room' },
            h('span', { class: 'qf-eyebrow', text: 'ROOM MOMENT' }),
            h('strong', { class: 'qf-room-title', text: t.title + ' - ' + t.line }),
            t.question ? h('p', { class: 'qf-sub', text: cut(t.question, 160) }) : null,
            t.answer ? h('span', { class: 'qf-room-answer', text: 'Answer: ' + cut(t.answer, 80) }) : null);
    }
    function playAgain(ctx, u) {
        if (ctx.mode === 'solo') return play(ctx.quiz, { mode: 'solo' });
        // Multiplayer: the host opens a new lobby with the same quiz; players go to Join a game.
        api('/api/lobbies/' + encodeURIComponent(ctx.code)).then(function (r) {
            if (r.lobby.host.id === u.id) {
                return api('/api/lobbies', { method: 'POST', body: { quizId: ctx.quiz.id } }).then(function (n) { hostLobby(n.lobby.code); });
            }
            joinGame();
        }).catch(function () { joinGame(); });
    }

    // ---------- 4b. Check answers ----------
    function checkAnswers(result, ctx) {
        var filter = result.correct < result.total ? 'wrong' : 'all';
        show(function (root) {
            var box = panel('qf-results');
            var list = h('div', { class: 'qf-qlist' });
            var seg = h('div', { class: 'qf-seg qf-seg-sm' });
            function draw() {
                seg.replaceChildren(
                    h('button', { type: 'button', class: filter === 'all' ? 'qf-on' : '', onclick: function () { filter = 'all'; draw(); } }, 'All'),
                    h('button', { type: 'button', class: filter === 'wrong' ? 'qf-on' : '', onclick: function () { filter = 'wrong'; draw(); } }, 'Wrong only'));
                var rows = result.review.filter(function (r) { return filter === 'all' || !r.right; });
                list.replaceChildren.apply(list, rows.length ? rows.map(function (r) {
                    return h('article', { class: 'qf-qcard' }, h('strong', { text: r.number + '. ' + r.text }),
                        r.right ? h('div', { class: 'qf-choice qf-right' }, icon('check'), h('span', { text: 'You: ' + r.given })) : [
                            h('div', { class: 'qf-choice qf-wrong' }, icon('x'), h('span', { text: 'You: ' + (r.given || '(no answer)') })),
                            h('div', { class: 'qf-choice qf-right' }, icon('check'), h('span', { text: 'Answer: ' + r.answer }))]);
                }) : [h('div', { class: 'qf-empty', text: 'No wrong answers. Well done!' })]);
            }
            append(box, [
                h('header', { class: 'qf-head qf-head-row' },
                    h('div', null, h('h1', { text: 'Check your answers' }), h('p', { class: 'qf-sub', text: result.correct + ' of ' + result.total + ' correct' })), seg),
                list,
                h('div', { class: 'qf-row' },
                    h('button', { type: 'button', class: 'qf-btn qf-btn-sm', onclick: function () { results(result, ctx); } }, 'Back to results'),
                    h('button', { type: 'button', class: 'qf-btn qf-btn-sm qf-btn-primary', onclick: function () { getMe().then(function (u) { playAgain(ctx, u); }); } }, 'Play again'))
            ]);
            root.appendChild(box);
            draw();
        });
    }

    // For testing and for the minigames later.
    window.QuizFlow = { makeQuiz: makeQuiz, folderView: folderView, quizDetails: quizDetails, joinGame: joinGame, hostLobby: hostLobby, playerLobby: playerLobby, play: play };
})();
