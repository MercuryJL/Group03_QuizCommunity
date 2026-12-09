// Typing Defense - a Phaser 3 minigame for Fill in the blank quizzes.
// Layout = the Figma frames "Typing Defense - ..." (1280 x 720, page "Game - Typing Defense"). The shared stage (HUD,
// curtains, counter, race, READY? GO!) is games/shared/quiz-stage.js; this file draws the hills, the tower, the slime
// wave, the fireballs and the type box.
// Rules (knowing the answer matters more than fast hands): small typos count; a wrong word can be tried again until the slime arrives
// (-20 points per retry); a wrong try shows the first letter. A slime that reaches the tower costs a heart; hearts never
// end the run. Hearts left at the end = +100 each (the server adds the same bonus).
// The type box is a real HTML input over the canvas (typing, paste, phone keyboards), sized in container units so it
// scales with the stage like everything else.
// Use: TypingDefense.start({ parent, quiz, multiplayer: { code } | null, run, onFinish(answers, state) }) -> { destroy() }
(function () {
    'use strict';

    var Q = window.QuizStage;
    var W = Q.W, H = Q.H, RES = Q.RES, SECONDS = Q.SECONDS;
    var BASE = 'games/typing-defense/assets/';
    var CONFETTI = [0x3e9be0, 0xf2b830, 0x5dbb4a, 0xe8574a, 0xffffff];
    var HEART_BONUS = 100;
    var GROUND = 528;              // slime bottoms (Slime 24:283: 418 + 110)
    var START_X = 1400;            // the first slime walks in from behind the right curtain ...
    var TOWER_X = 330;             // ... to the tower (Slime 25:329 in "too late": left 275 + 55)
    var WAVE = [                   // this question's slime + the next two (Figma 24:283, 27:200, 27:206)
        { size: 110, gap: 0, bottom: 528 },
        { size: 100, gap: 155, bottom: 528 },
        { size: 96, gap: 298, bottom: 532 }
    ];
    var HOWTO = {                                                                                 // 25:418 - 25:425
        key: 'td_howto_seen',
        card: { x: 330, y: 220, w: 620, h: 266 },
        lines: [
            { text: 'Typing Defense', size: 44, color: '#5dbb4a', y: 251 },
            { text: 'Type the missing word and press Enter.', size: 26, color: Q.INK, y: 316 },
            { text: 'Small typos are fine.', size: 20, color: '#7a7280', y: 359 },
            { text: 'Wrong word? Try again before the slime reaches you.', size: 20, color: '#7a7280', y: 395 },
            { text: 'Slimes keep coming. Answer fast to save your tower hearts.', size: 20, color: '#c0392b', y: 431 }
        ],
        ready: { x: 640, y: 513 }, go: { x: 640.5, y: 593 }
    };

    // The type box (Figma "Type box" 24:286: x 330, y 248, field 520 x 62, Enter key 88 x 51), in % of the stage and
    // cqw (1cqw = 12.8 stage px), so it scales with the canvas.
    function css() {
        if (document.getElementById('td-style')) return;
        var px = function (v) { return (v / 12.8).toFixed(4) + 'cqw'; };
        var st = document.createElement('style');
        st.id = 'td-style';
        st.textContent = [
            '.td-box{position:absolute;left:' + (330 / 12.8) + '%;top:' + (248 / 7.2) + '%;display:flex;align-items:center;gap:' + px(12) + ';',
            '  font-family:Fredoka,"Trebuchet MS",sans-serif;font-weight:600;font-size:' + px(22) + ';z-index:2;transition:filter .3s}',
            '.td-box.td-dim{filter:brightness(.45)}.td-box.td-hide{visibility:hidden}',
            '.td-field{box-sizing:border-box;width:' + px(520) + ';height:' + px(62) + ';display:flex;align-items:center;gap:' + px(6) + ';',
            '  padding:0 ' + px(20) + ';background:#fff;border:' + px(4) + ' solid #3e9be0;border-radius:' + px(14) + '}',
            '.td-field.td-bad{border-color:#e8574a}.td-field.td-good{border-color:#5dbb4a}',
            '.td-field input{flex:1;min-width:0;border:0;outline:0;background:transparent;padding:0;margin:0;',
            '  font:inherit;font-size:' + px(24) + ';color:#3b3442;caret-color:#3b3442}',
            '.td-field input::placeholder{color:#a39baa;opacity:1}',
            '.td-letters{font-size:' + px(18) + ';color:#a39baa;white-space:nowrap}',
            '.td-enter{box-sizing:border-box;height:' + px(51) + ';padding:0 ' + px(16) + ';border:0;border-radius:' + px(12) + ';',
            '  background:#3e9be0;color:#fff;font:inherit;font-size:' + px(22) + ';cursor:pointer}',
            '.td-enter:active{transform:translateY(1px)}'
        ].join('\n');
        document.head.appendChild(st);
    }

    function letterCount(answer) {
        var words = String(answer).trim().split(/\s+/);
        var n = words.join('').length;
        return n + ' letters' + (words.length > 1 ? ', ' + words.length + ' words' : '');
    }

    function makeScene(opts) {
        var quiz = opts.quiz;
        var k; // the shared stage kit
        var box = null;

        var config = {
            key: 'TypingDefense',
            preload: function () {
                Q.preload(this, ['hills']);
                var l = this.load;
                l.setPath(BASE);
                ['char_idle', 'char_hit', 'fireball', 'flag_a', 'flag_b', 'ground', 'heart', 'heart_empty', 'planks', 'crosshair',
                    'normal_walk_a', 'normal_walk_b', 'normal_flat', 'spike_walk_a', 'spike_walk_b', 'spike_flat'].forEach(function (n) { l.image(n, n + '.png'); });
                l.audio('throw', 'throw.ogg'); l.audio('hurt', 'hurt.ogg');
            },
            create: function () {
                var s = this;
                s.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
                opts.parent.__scene = s; // for the automated test
                s.textures.exists('char_purple') || s.textures.addImage('char_purple', s.textures.get('char_beige').getSourceImage());
                k = config.kit = s.kit = Q.kit(s, opts, HOWTO);

                s.add.tileSprite(0, 0, W, H, 'hills').setOrigin(0).setTileScale(720 / 256);              // Background hills 24:211
                s.add.tileSprite(0, 516, W, 64, 'ground').setOrigin(0).setTileScale(64 / 128).setDepth(2); // Ground 24:277
                k.drawFrame();
                k.drawHud();
                k.drawRace();

                // tower, flag, player
                s.tower = [372, 468].map(function (y) { return s.add.image(218, y, 'planks').setDisplaySize(96, 96).setDepth(4); }); // Tower 24:278
                s.anims.create({ key: 'flag', frames: [{ key: 'flag_a' }, { key: 'flag_b' }], frameRate: 4, repeat: -1 });
                s.add.sprite(212, 284, 'flag_a').setDisplaySize(80, 80).setDepth(4).play('flag');           // Sprite/flag_blue_a 24:281
                s.player = s.add.image(264, 266, 'char_idle').setDisplaySize(128, 128).setDepth(5);         // Player 24:282
                s.tweens.add({ targets: s.player, y: 262, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.InOut' });

                // tower hearts (27:218)
                s.hearts = [0, 1, 2].map(function (i) {
                    return s.add.image(275 + 15 + i * 34, 80 + 15, i < k.hearts ? 'heart' : 'heart_empty').setDisplaySize(30, 30).setDepth(31);
                });

                // slime wave
                ['normal', 'spike'].forEach(function (t) {
                    s.anims.create({ key: t + '_walk', frames: [{ key: t + '_walk_a' }, { key: t + '_walk_b' }], frameRate: 5, repeat: -1 });
                });
                s.wave = [];
                for (var i = 0; i < Math.min(WAVE.length, quiz.questions.length); i++) s.wave.push(makeSlime(s, i, START_X + WAVE[i].gap, WAVE[i]));
                s.marker = s.add.image(0, 384, 'crosshair').setDisplaySize(44, 44).setDepth(16).setVisible(false); // Target marker 27:217
                s.tweens.add({ targets: s.marker, scale: { from: s.marker.scale, to: s.marker.scale * 1.12 }, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });

                // hint line (25:318)
                s.hintNo = k.text(338, 320, 'Not it - try again.', 20, '#c0392b').setDepth(16).setVisible(false);
                s.hintLetter = k.text(338, 320, '', 20, '#3e7db8').setDepth(16).setVisible(false);

                makeBox(s);
                box.root.classList.add('td-hide');                 // under the how-to card and READY? GO! (Figma: under the Dim)
                k.setQuestion(k.questionText(quiz.questions[0]));
                k.intro(function () { box.root.classList.remove('td-hide'); nextQuestion(s); });
            },
            update: function (time, delta) { if (this.wave) walk(this, delta / 1000); }
        };
        config.cleanup = function () { if (box) { box.root.remove(); box = null; } };
        return config;

        // ---------- type box (HTML) ----------
        function makeBox(s) {
            css();
            var parent = opts.parent;
            if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
            parent.style.containerType = 'inline-size';
            var root = document.createElement('div');
            root.className = 'td-box';
            root.innerHTML = '<div class="td-field"><input type="text" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
                'placeholder="Type the missing word" aria-label="Your answer"><span class="td-letters"></span></div>' +
                '<button type="button" class="td-enter">Enter</button>';
            parent.appendChild(root);
            box = { root: root, field: root.querySelector('.td-field'), input: root.querySelector('input'),
                letters: root.querySelector('.td-letters'), enter: root.querySelector('.td-enter') };
            box.input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submit(s); } });
            box.input.addEventListener('keydown', function (e) {
                if (!s.freshWord || e.key === 'Enter' || e.key.length > 1 && e.key !== 'Backspace' && e.key !== 'Delete') return;
                s.freshWord = false;                                 // first key after a wrong word: start over
                box.input.value = '';
                if (e.key === 'Backspace' || e.key === 'Delete') e.preventDefault();
            });
            box.input.addEventListener('input', function () { if (s.accepting) setField(''); });
            box.enter.addEventListener('click', function () { submit(s); box.input.focus(); });
            // a click anywhere on the stage puts the cursor back in the box
            parent.addEventListener('pointerdown', function (e) { if (box && e.target !== box.input && s.accepting) setTimeout(function () { if (box) box.input.focus(); }, 0); });
        }
        function setField(state) { if (box) box.field.className = 'td-field' + (state ? ' td-' + state : ''); }

        // ---------- slimes ----------
        function makeSlime(s, globalIndex, x, slot) {
            var type = globalIndex % 2 ? 'spike' : 'normal';
            var sl = s.add.sprite(x, slot.bottom, type + '_walk_a').setOrigin(0.5, 1).setDisplaySize(slot.size, slot.size).setDepth(10);
            sl.type = type; sl.size = slot.size;
            sl.play({ key: type + '_walk', startFrame: globalIndex % 2 });
            sl.trail = s.add.graphics().setDepth(9);   // speed lines + dust behind it (27:201 - 27:216)
            sl.qIndex = globalIndex;
            return sl;
        }
        function drawTrail(s, sl, t) {
            var g = sl.trail, k2 = sl.displayWidth / 110, x = sl.x, y = sl.y;
            g.clear();
            if (!sl.visible || sl.alpha < 0.5 || sl.dead) return;
            var wob = Math.sin(t / 90 + sl.qIndex) * 3;
            g.fillStyle(0xffffff, 0.75);
            g.fillRoundedRect(x + 59 * k2 + wob, y - 27.5 * k2, 22 * k2, 5, 2.5);
            g.fillRoundedRect(x + 69 * k2 - wob, y - 49.5 * k2, 18 * k2, 5, 2.5);
            g.fillRoundedRect(x + 61 * k2 + wob, y - 71.5 * k2, 26 * k2, 5, 2.5);
            var puff = (Math.sin(t / 140 + sl.qIndex) + 1) / 2;
            g.fillStyle(0xede6da, 0.5).fillCircle(x + 76.5 * k2 + puff * 6, y - 3.5, 5.5 * (0.8 + puff * 0.4));
            g.fillStyle(0xede6da, 0.7).fillCircle(x + 57 * k2 + puff * 4, y - 6, 8 * (0.8 + puff * 0.3));
        }
        // the target walks from where it started this question to the tower in exactly the 20 s of the timer;
        // the rest of the wave keeps its gaps behind it
        function walk(s, dt) {
            var target = s.wave[0];
            if (target && s.walking) {
                var t = Math.min(1, (s.time.now - k.started) / (SECONDS * 1000));
                target.x = s.fromX + (TOWER_X - s.fromX) * t;
            }
            s.wave.forEach(function (sl, i) {
                if (i > 0 && target && s.walking) sl.x += (target.x + WAVE[i].gap - sl.x) * Math.min(1, dt * 3); // ease into their gap
                drawTrail(s, sl, s.time.now);
            });
            if (target && s.marker.visible) s.marker.x = target.x;
        }

        // ---------- questions ----------
        function nextQuestion(s) {
            if (k.index >= quiz.questions.length) return endRun(s);
            var q = quiz.questions[k.index];
            k.setCount();
            k.setQuestion(k.questionText(q));
            s.tries = 0; s.lastWrong = ''; s.freshWord = false;
            s.hintNo.setVisible(false); s.hintLetter.setVisible(false);
            box.input.value = ''; box.input.readOnly = false;
            box.letters.textContent = letterCount(q.answer);
            setField('');
            box.input.focus();
            var target = s.wave[0];
            s.fromX = target.x;
            s.marker.setVisible(true).setPosition(target.x, 384);
            s.walking = true;
            k.startClock(function () { tooLate(s); });
        }
        function submit(s) {
            if (!s.accepting || !box) return;
            var v = box.input.value.trim();
            if (!v) return;
            var q = quiz.questions[k.index];
            s.tries++;
            if (Q.closeEnough(v, q.answer)) return hit(s, v);
            // wrong word: red box, hint, try again (25:271)
            s.lastWrong = v;
            setField('bad');
            s.sound.play('wrong', { volume: 0.35 });
            box.root.animate && box.root.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-1.5%)' }, { transform: 'translateX(1.5%)' }, { transform: 'translateX(0)' }], { duration: 220 });
            s.hintNo.setVisible(true);
            s.hintLetter.setText('Hint: starts with ' + q.answer.trim().charAt(0).toUpperCase()).setX(338 + s.hintNo.width + 16).setVisible(true);
            s.freshWord = true;
            var end = box.input.value.length;
            box.input.setSelectionRange(end, end);
        }
        function hit(s, word) {                               // "Typing Defense - right answer" 25:200
            k.stopClock();
            s.walking = false;
            box.input.readOnly = true;
            setField('good');
            s.hintNo.setVisible(false); s.hintLetter.setVisible(false);
            s.marker.setVisible(false);
            var r = k.answer(word, { tries: s.tries });
            var target = s.wave[0];
            fire(s, target, function () {
                target.dead = true;
                target.stop();
                target.setTexture(target.type + '_flat');
                var back = Math.min(target.x + 100, 1060);                                                  // knocked back (25:208)
                s.tweens.add({ targets: target, x: back, duration: 260, ease: 'Quad.Out' });
                k.confetti(Math.min(target.x + 50, 1060), 470, CONFETTI, 22);
                k.floatText(back, 423, '+' + r.gain, null, '#3d8b2c');                                     // +120 25:270
                s.tweens.add({ targets: target, alpha: 0, delay: 700, duration: 400 });
            });
            next(s, 1900);
        }
        function fire(s, target, onHit) {                     // three fireballs in a row = the flight path (25:247 - 25:249)
            s.sound.play('throw', { volume: 0.6 });
            var from = { x: 330, y: 280 }, to = { x: target.x, y: target.y - target.displayHeight * 0.45 };
            var ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 90 };
            var ball = s.add.image(from.x, from.y, 'fireball').setDisplaySize(30, 30).setDepth(17);
            var last = 0;
            s.tweens.addCounter({ from: 0, to: 1, duration: 420, ease: 'Sine.In',
                onUpdate: function (tw) {
                    var t = tw.getValue(), u = 1 - t;
                    ball.x = u * u * from.x + 2 * u * t * ctrl.x + t * t * to.x;
                    ball.y = u * u * from.y + 2 * u * t * ctrl.y + t * t * to.y;
                    var size = 30 + 40 * t;
                    ball.setDisplaySize(size, size).setAngle(t * 540);
                    if (s.time.now - last > 45) {                // trail
                        last = s.time.now;
                        var ghost = s.add.image(ball.x, ball.y, 'fireball').setDisplaySize(size * 0.7, size * 0.7).setDepth(16).setAlpha(0.7);
                        s.tweens.add({ targets: ghost, alpha: 0, scale: ghost.scale * 0.5, duration: 260, onComplete: function () { ghost.destroy(); } });
                    }
                },
                onComplete: function () { ball.destroy(); onHit(); } });
        }
        function tooLate(s) {                                 // "Typing Defense - too late" 25:321
            s.walking = false;
            box.input.readOnly = true;
            s.marker.setVisible(false);
            s.hintNo.setVisible(false); s.hintLetter.setVisible(false);
            var q = quiz.questions[k.index];
            k.answer(s.lastWrong || '', { tries: Math.max(1, s.tries), late: true });
            var target = s.wave[0];
            target.x = TOWER_X;
            s.sound.play('hurt', { volume: 0.6 });
            // the tower shakes, a heart is lost
            s.tweens.add({ targets: s.tower.concat([s.player]), x: '-=6', duration: 60, yoyo: true, repeat: 2 });
            s.tweens.add({ targets: target, x: TOWER_X + 30, duration: 200, yoyo: true, ease: 'Quad.Out' });
            s.player.setTexture('char_hit').setDisplaySize(128, 128);
            if (k.hearts > 0) {
                k.hearts--;
                var heart = s.hearts[k.hearts];
                heart.setTexture('heart_empty').setDisplaySize(30, 30);
                s.tweens.add({ targets: heart, scale: { from: heart.scale * 1.8, to: heart.scale }, duration: 350, ease: 'Back.Out' });
            }
            var late = k.text(397, 400.5, 'Too late!', 34, '#ffffff', { stroke: '#a32b20', strokeThickness: 8 }).setOrigin(0.5).setDepth(45); // 25:368
            s.tweens.add({ targets: late, scale: { from: 0.4, to: 1 }, duration: 260, ease: 'Back.Out' });
            s.late = late;
            s.chip = k.answerChip(640, 351.5, q.answer, 22);                                              // Chip 25:369
            box.input.value = '';
            setField('');
            s.tweens.add({ targets: target, alpha: 0, delay: 900, duration: 500, onComplete: function () { target.dead = true; } });
            next(s, 2900);
        }
        function next(s, wait) {
            s.time.delayedCall(wait, function () {
                ['late', 'chip'].forEach(function (n) { if (s[n]) { s.tweens.killTweensOf(s[n]); s[n].destroy(); s[n] = null; } });
                s.player.setTexture('char_idle').setDisplaySize(128, 128);
                // the dead slime leaves, the next one in the wave becomes this question's slime and grows to full size
                var gone = s.wave.shift();
                if (gone) { gone.trail.destroy(); gone.destroy(); }
                var spawn = k.index + WAVE.length;            // keep three slimes coming while there are questions left
                if (spawn < quiz.questions.length) {
                    var lastX = s.wave.length ? s.wave[s.wave.length - 1].x : START_X;
                    s.wave.push(makeSlime(s, spawn, Math.max(START_X, lastX + 150), WAVE[WAVE.length - 1]));
                }
                s.wave.forEach(function (sl, i) {
                    var slot = WAVE[i];
                    s.tweens.add({ targets: sl, displayWidth: slot.size, displayHeight: slot.size, y: slot.bottom, duration: 300 });
                });
                k.index++;
                s.time.delayedCall(320, function () { nextQuestion(s); });
            });
        }
        function endRun(s) {
            box.input.readOnly = true;
            box.root.classList.add('td-dim');
            if (k.run.last && k.hearts > 0) {                 // hearts left = bonus (server adds the same)
                var bonus = HEART_BONUS * k.hearts;
                k.score += bonus;
                k.setScore();
                k.floatText(640, 330, '+' + bonus, 'Tower bonus', '#3e7db8');
                s.sound.play('correct', { volume: 0.6 });
                s.time.delayedCall(1400, function () { k.finish(); });
            } else k.finish();
        }
    }

    window.TypingDefense = {
        HEART_BONUS: HEART_BONUS,
        supports: function (quiz) { return quiz.type === 'Fill in the blank'; },
        start: function (opts) { return Q.boot(opts, makeScene(opts)); }
    };
})();
