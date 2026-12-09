// The "!" report button: on public folders (Home) and next to the question in a game.
(function () {
    'use strict';

    var FOLDER_REASONS = ['Wrong answers', 'Copied from someone else', 'Rude or offensive', 'Spam or not a quiz', 'Something else'];
    var QUESTION_REASONS = ['Wrong answer key', 'Confusing question', 'Rude or offensive'];

    function h(tag, props, kids) {
        var el = document.createElement(tag);
        Object.keys(props || {}).forEach(function (key) {
            var v = props[key];
            if (v == null) return;
            if (key === 'class') el.className = v;
            else if (key === 'text') el.textContent = v;
            else if (key.slice(0, 2) === 'on') el.addEventListener(key.slice(2), v);
            else el.setAttribute(key, v);
        });
        (kids || []).forEach(function (k) { if (k) el.appendChild(k); });
        return el;
    }
    async function send(body) {
        var response = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        var data = await response.json().catch(function () { return {}; });
        if (!response.ok) throw new Error(data.error || 'Unable to send the report.');
        return data;
    }

    // Home: the "!" next to a public folder's badge. folder = { id, name, username, first_name }
    function folderButton(folder) {
        var btn = h('button', { type: 'button', class: 'rp-bang', 'aria-label': 'Report this folder', 'data-tip': 'Report this folder', text: '!' });
        btn.addEventListener('click', function (e) { e.stopPropagation(); openFolderDialog(folder, btn); });
        return btn;
    }

    function openFolderDialog(folder, btn) {
        var picked = null;
        var dlg = h('dialog', { class: 'rp-dialog', 'aria-labelledby': 'rp_title' });
        var note = h('input', { class: 'rp-note', type: 'text', maxlength: 300, placeholder: 'Add details (optional)', 'aria-label': 'Add details (optional)' });
        var error = h('p', { class: 'rp-error', role: 'alert' });
        var sendBtn = h('button', { type: 'submit', class: 'rp-primary', text: 'Send report', disabled: 'disabled' });
        var reasons = h('div', { class: 'rp-reasons', role: 'radiogroup', 'aria-label': "What's wrong?" });
        FOLDER_REASONS.forEach(function (r, i) {
            var input = h('input', { type: 'radio', name: 'rp_reason', value: r, id: 'rp_reason_' + i });
            input.addEventListener('change', function () { picked = r; sendBtn.removeAttribute('disabled'); });
            reasons.appendChild(h('label', { class: 'rp-reason', for: 'rp_reason_' + i }, [input, h('span', { text: r })]));
        });
        var owner = folder.first_name || folder.username;
        var form = h('form', { method: 'dialog', class: 'rp-body' }, [
            h('div', null, [h('h2', { id: 'rp_title', text: 'Report this folder' }), h('p', { class: 'rp-sub', text: folder.name + ' · by @' + folder.username })]),
            h('p', { class: 'rp-label', text: "What's wrong?" }), reasons, note, error,
            h('div', { class: 'rp-actions' }, [sendBtn, h('button', { type: 'button', class: 'rp-text', text: 'Cancel', onclick: function () { dlg.close(); } }),
                h('span', { class: 'rp-hint', text: owner + " won't see your name." })])]);
        form.addEventListener('submit', function (e) {
            e.preventDefault();
            if (!picked) return;
            sendBtn.setAttribute('disabled', 'disabled');
            sendBtn.textContent = 'Sending...';
            send({ kind: 'folder', folderId: folder.id, reason: picked, note: note.value }).then(function () {
                var done = h('button', { type: 'button', class: 'rp-primary rp-block', text: 'Back to Home', onclick: function () { dlg.close(); } });
                form.replaceChildren(h('h2', { id: 'rp_title', text: 'Report sent' }), h('p', { class: 'rp-sub', text: 'Thanks. An admin will check this folder.' }), done);
                done.focus();
                if (btn) btn.replaceWith(h('span', { class: 'rp-tag', text: 'Reported' }));
            }).catch(function (err) { error.textContent = err.message; sendBtn.removeAttribute('disabled'); sendBtn.textContent = 'Send report'; });
        });
        dlg.appendChild(form);
        dlg.addEventListener('close', function () { dlg.remove(); });
        dlg.addEventListener('click', function (e) { e.stopPropagation(); });
        document.body.appendChild(dlg);
        dlg.showModal();
    }

    // Game: the "!" next to the question card. One tap on a reason sends it; the game keeps going.
    // current() returns { quizId, question } for the question on screen.
    function gameButton(stage, current) {
        var btn = h('button', { type: 'button', class: 'rp-game-bang', 'aria-label': 'Report this question', title: 'Report this question', text: '!' });
        var pop = null, sentFor = null;
        function stop(e) { e.stopPropagation(); }
        function close() { if (pop) { pop.remove(); pop = null; btn.setAttribute('aria-expanded', 'false'); } }
        function toast(text) {
            var t = h('div', { class: 'rp-game-toast', role: 'status', text: text });
            stage.appendChild(t);
            setTimeout(function () { t.remove(); }, 2200);
        }
        btn.addEventListener('pointerdown', stop);
        btn.addEventListener('click', function () {
            if (pop) return close();
            var c = current();
            if (!c || !c.question) return;
            if (sentFor === c.question.id) return toast('Already reported. Thanks!');
            pop = h('div', { class: 'rp-pop', role: 'dialog', 'aria-label': 'Report this question' }, [h('strong', { text: 'Report this question' })]);
            QUESTION_REASONS.forEach(function (r) {
                pop.appendChild(h('button', { type: 'button', class: 'rp-pop-option', text: r, onclick: function () {
                    close();
                    sentFor = c.question.id;
                    btn.classList.add('rp-done');
                    send({ kind: 'question', quizId: c.quizId, questionId: c.question.id, reason: r })
                        .then(function () { toast('Reported. Thanks!'); })
                        .catch(function (err) { sentFor = null; btn.classList.remove('rp-done'); toast(err.message); });
                } }));
            });
            pop.appendChild(h('small', { text: 'One tap sends it. The game keeps going.' }));
            pop.addEventListener('pointerdown', stop);
            stage.appendChild(pop);
            btn.setAttribute('aria-expanded', 'true');
            pop.querySelector('button').focus();
        });
        stage.addEventListener('pointerdown', close);
        stage.appendChild(btn);
        return {
            // a new question on screen: the button can report again
            next: function () { close(); btn.classList.remove('rp-done'); }
        };
    }

    window.QuizReport = { folderButton: folderButton, gameButton: gameButton };
})();
