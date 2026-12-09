// Shared stage for the quiz minigames (Balloon Pop, Door Dash). Everything both Figma pages have in common lives here:
// the 1280 x 720 stage drawn at 2x and scaled to fit (Phaser Scale.FIT), the curtains + wood counter, the HUD (count,
// timer, streak, score, question card), how to play + READY? GO!, the multiplayer race, points, and the hand-off between
// runs (a quiz is played as runs of 3-4 questions, each run in one minigame).
// A minigame only draws its own play area and decides right / wrong.
(function () {
    'use strict';

    var W = 1280, H = 720, RES = 2, SECONDS = 20;
    var SHARED = 'games/shared/assets/';
    var FONT = 'Fredoka, "Trebuchet MS", sans-serif';
    var INK = '#3b3442', CARD_BORDER = 0xe3d7c7;
    var RACE_CHARS = ['char_green', 'char_pink', 'char_purple'];

    function points(ms, tries) {
        return Math.max(40, 100 - (Math.max(1, tries) - 1) * 20) + Math.max(0, Math.round(20 * (1 - ms / (SECONDS * 1000))));
    }
    function shuffle(list) {
        var a = list.slice();
        for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
        return a;
    }
    // Small typos count as right on words of 5+ letters (one letter off). Same rule as the server (quiz-api.js).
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
    // extra = shared images this minigame also needs (e.g. ['hills'])
    function preload(scene, extra) {
        var l = scene.load;
        l.setPath(SHARED);
        (extra || []).forEach(function (k) { l.image(k, k + '.png'); });
        ['wood', 'curtain', 'curtain_top', 'curtain_rope', 'star', 'star_outline', 'text_ready', 'text_go',
            'char_beige', 'char_green', 'char_pink'].forEach(function (k) { l.image(k, k + '.png'); });
        l.audio('correct', 'correct.ogg'); l.audio('wrong', 'wrong.ogg'); l.audio('go', 'go.ogg');
        l.setPath('');
    }

    // kit(scene, opts, howto) -> the shared helpers for one run, bound to the scene.
    // howto = { key, card: {x, y, w, h}, lines: [{ text, size, color, y }], ready: {x, y}, go: {x, y} } (Figma values)
    function kit(s, opts, howto) {
        var quiz = opts.quiz;
        var run = opts.run || { offset: 0, total: quiz.questions.length, score: 0, streak: 0, last: true };
        var k = { s: s, quiz: quiz, run: run, answers: [], score: run.score, streak: run.streak, index: 0, raceTimer: null,
            hearts: run.hearts == null ? 3 : run.hearts };

        function text(x, y, str, size, color, extra) {
            var t = s.add.text(x, y, str, Object.assign({ fontFamily: FONT, fontSize: size + 'px', fontStyle: '600', color: color || INK }, extra || {}));
            t.setResolution(RES * 1.5);
            return t;
        }
        function pill(g, x, y, w, h, fill, border) {
            g.clear();
            g.fillStyle(fill, 1).fillRoundedRect(x, y, w, h, h / 2);
            if (border != null) g.lineStyle(3, border, 1).strokeRoundedRect(x + 1.5, y + 1.5, w - 3, h - 3, (h - 3) / 2);
        }
        k.text = text; k.pill = pill;

        // ---------- stage frame: wood counter + curtains (same nodes on both Figma pages) ----------
        k.drawFrame = function () {
            s.add.tileSprite(0, 580, W, 140, 'wood').setOrigin(0).setTileScale(192 / 256).setDepth(3);           // Counter (wood)
            s.add.rectangle(0, 580, W, 14, 0x7a4a22).setOrigin(0).setDepth(3);                                    // Counter edge
            s.add.tileSprite(-60, 0, 1400, 63, 'curtain_top').setOrigin(0).setDepth(20);                          // Curtain top
            s.add.image(-24, 40, 'curtain').setOrigin(0).setDisplaySize(164, 533).setDepth(21);                   // Sprite/curtain
            s.add.image(1140, 40, 'curtain').setOrigin(0).setDisplaySize(164, 533).setFlipX(true).setDepth(21);
            s.add.image(-14, 291, 'curtain_rope').setOrigin(0).setDisplaySize(60, 32).setDepth(22);               // Sprite/curtain_rope
            s.add.image(1234, 291, 'curtain_rope').setOrigin(0).setDisplaySize(60, 32).setFlipX(true).setDepth(22);
        };

        // ---------- HUD ----------
        k.drawHud = function () {
            var hud = k.hud = {};
            hud.countBg = s.add.graphics().setDepth(30);                                           // Question count
            hud.count = text(166, 85, '', 22).setDepth(31);
            hud.timerBg = s.add.graphics().setDepth(30);                                           // Timer
            hud.timerFill = s.add.graphics().setDepth(31);
            hud.timerBorder = s.add.graphics().setDepth(32);
            hud.timerBorder.lineStyle(3, CARD_BORDER, 1).strokeRoundedRect(431.5, 87.5, 417, 19, 9.5);
            hud.timerBg.fillStyle(0xffffff, 1).fillRoundedRect(430, 86, 420, 22, 11);
            hud.secs = text(862, 83, '', 20).setDepth(31);                                         // 9s
            hud.stars = [0, 1, 2].map(function (i) { return s.add.image(905 + i * 34, 79, 'star_outline').setOrigin(0).setDisplaySize(32, 30).setDepth(31); }); // Streak
            hud.comboBg = s.add.graphics().setDepth(33);                                           // Combo
            hud.combo = text(1015, 52, '', 18, '#5a3414').setDepth(34);
            hud.scoreBg = s.add.graphics().setDepth(30);                                           // Score
            hud.score = text(1051, 85, '0', 22).setDepth(31);
            hud.cardBg = s.add.graphics().setDepth(30);                                            // Question card
            hud.question = text(640, 140, '', 30, INK, { align: 'center', wordWrap: { width: 844, useAdvancedWrap: true } }).setOrigin(0.5, 0).setDepth(31);
            k.setCount(); k.setScore(); k.setTimer(SECONDS); k.setStreak(true);
            return hud;
        };
        k.setCount = function () {
            k.hud.count.setText((run.offset + k.index + 1) + ' / ' + run.total);
            pill(k.hud.countBg, 150, 76, k.hud.count.width + 38, 45, 0xffffff, CARD_BORDER);
        };
        k.setScore = function () {
            k.hud.score.setText(String(k.score));
            k.hud.score.x = 1035 + 19;
            pill(k.hud.scoreBg, 1035, 76, k.hud.score.width + 38, 45, 0xffffff, CARD_BORDER);
        };
        k.setStreak = function (quiet) {
            var hud = k.hud;
            hud.stars.forEach(function (star, i) { star.setTexture(i < Math.min(3, k.streak) ? 'star' : 'star_outline').setDisplaySize(32, 30); });
            if (k.streak >= 2) {
                hud.combo.setText('x' + k.streak).setVisible(true);
                pill(hud.comboBg, 1005, 48, hud.combo.width + 20, 30, 0xf2b830, null);
                hud.comboBg.setVisible(true);
                if (!quiet) s.tweens.add({ targets: [hud.combo], scale: { from: 1.4, to: 1 }, duration: 250, ease: 'Back.Out' });
            } else { hud.combo.setVisible(false); hud.comboBg.setVisible(false); }
        };
        // returns the bottom edge of the card, so the play area can stay clear of it
        k.setQuestion = function (str) {
            var t = k.hud.question;
            var size = 30;
            t.setFontSize(size).setText(str);
            while (t.height > 80 && size > 20) { size -= 2; t.setFontSize(size); }
            var h = Math.max(74, t.height + 32);
            t.y = 124 + (h - t.height) / 2;
            var g = k.hud.cardBg;
            g.clear();
            g.fillStyle(0xffffff, 1).fillRoundedRect(190, 124, 900, h, 16);
            g.lineStyle(3, CARD_BORDER, 1).strokeRoundedRect(191.5, 125.5, 897, h - 3, 14.5);
            return 124 + h;
        };
        k.setTimer = function (left) {
            var ratio = Math.max(0, left / SECONDS);
            var g = k.hud.timerFill;
            g.clear();
            var color = left <= 3 ? 0xe8574a : left <= 6 ? 0xf2b830 : 0x5dbb4a;
            if (ratio > 0) g.fillStyle(color, 1).fillRoundedRect(430, 86, Math.max(22, 420 * ratio), 22, 11);
            k.hud.secs.setText(Math.ceil(left) + 's');
        };
        k.questionText = function (q) {
            if (opts.onQuestion) opts.onQuestion(q); // the report button needs the question on screen
            return quiz.type === 'True or False' && !/^true or false/i.test(q.text) ? 'True or false: ' + q.text : q.text;
        };

        // ---------- clock ----------
        k.startClock = function (onTimeUp) {
            k.started = s.time.now;
            s.accepting = true;
            k.setTimer(SECONDS);
            k.tick = s.time.addEvent({ delay: 100, loop: true, callback: function () {
                var left = SECONDS - (s.time.now - k.started) / 1000;
                k.setTimer(left);
                if (left <= 0) { k.stopClock(); onTimeUp(); }
            } });
        };
        k.stopClock = function () { s.accepting = false; if (k.tick) { k.tick.remove(); k.tick = null; } };

        // ---------- scoring: record one answer, update the HUD, return the points gained ----------
        // extra = { tries, late } for Fill in the blank (retries cost points; time up keeps the last wrong word)
        k.answer = function (given, extra) {
            extra = extra || {};
            var q = quiz.questions[k.index];
            var tries = Math.max(1, extra.tries || 1);
            var ms = given === '' || extra.late ? SECONDS * 1000 : Math.round(s.time.now - k.started);
            var right = given !== '' && !extra.late && (quiz.type === 'Fill in the blank' ? closeEnough(given, q.answer) : given === q.answer);
            k.answers.push({ questionId: q.id, answer: given, ms: ms, tries: tries });
            var gain = 0;
            if (right) { gain = points(ms, tries); k.score += gain; k.streak++; s.sound.play('correct', { volume: 0.6 }); k.setScore(); }
            else { k.streak = 0; s.sound.play('wrong', { volume: 0.6 }); }
            k.setStreak();
            return { right: right, gain: gain, q: q };
        };

        // ---------- effects ----------
        k.floatText = function (x, y, big, small, stroke) {
            var items = [];
            if (big) items.push(text(x, y - 36, big, 56, '#ffffff', { stroke: stroke, strokeThickness: 8 }).setOrigin(0.5).setDepth(45));
            if (small) items.push(text(x, big ? y + 22 : y, small, 30, '#ffffff', { stroke: stroke, strokeThickness: 7 }).setOrigin(0.5).setDepth(45));
            items.forEach(function (t) {
                s.tweens.add({ targets: t, scale: { from: 0.4, to: 1 }, duration: 260, ease: 'Back.Out' });
                s.tweens.add({ targets: t, y: t.y - 30, alpha: 0, delay: 1100, duration: 500, onComplete: function () { t.destroy(); } });
            });
        };
        k.confetti = function (cx, cy, colors, count) {
            for (var i = 0; i < (count || 22); i++) {
                var piece = s.add.rectangle(cx, cy, Phaser.Math.Between(10, 18), 6, colors[i % colors.length]).setDepth(35).setAngle(Phaser.Math.Between(0, 180));
                var a = Phaser.Math.FloatBetween(0, Math.PI * 2), d = Phaser.Math.Between(50, 120);
                s.tweens.add({ targets: piece, x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d + 30, angle: piece.angle + Phaser.Math.Between(-200, 200),
                    alpha: 0, duration: Phaser.Math.Between(700, 1100), ease: 'Cubic.Out', onComplete: function (tw, targets) { targets[0].destroy(); } });
            }
        };
        // green "Answer: ..." chip, centred on x and kept inside the stage
        k.answerChip = function (x, y, answer, size) {
            var label = text(0, 0, 'Answer: ' + answer, size || 22, '#ffffff').setOrigin(0.5);
            if (label.width > 560) label.setWordWrapWidth(560).setAlign('center');
            var g = s.add.graphics();
            var w = label.width + 36, h = label.height + 16;
            g.fillStyle(0x5dbb4a, 1).fillRoundedRect(-w / 2, -h / 2, w, h, Math.min(h / 2, 22));
            var chip = s.add.container(Phaser.Math.Clamp(x, 160 + w / 2, 1120 - w / 2), y, [g, label]).setDepth(40).setScale(0);
            s.tweens.add({ targets: chip, scale: 1, duration: 300, ease: 'Back.Out' });
            return chip;
        };

        // ---------- race (multiplayer only) ----------
        k.drawRace = function () {
            if (!opts.multiplayer) return;
            var runners = {};
            s.add.rectangle(120, 668, 1040, 6, 0xffffff, 0.45).setOrigin(0).setDepth(5);           // Track
            text(1100, 638, 'FINISH', 16, '#ffffff').setDepth(5);                                   // FINISH
            function poll() {
                k.postProgress().then(function (res) {
                    // 410: an admin ended this game
                    if (res.status === 410) return res.json().then(function (b) { k.stopRace(); if (opts.onEnded) opts.onEnded(b.error || 'This game was ended.'); return {}; });
                    return res.json();
                }).then(function (r) {
                    if (!r.players || !s.sys || !s.sys.isActive()) return;
                    var others = 0;
                    r.players.forEach(function (p) {
                        var key = p.me ? 'char_beige' : RACE_CHARS[others++ % RACE_CHARS.length];
                        var runner = runners[p.id];
                        if (!runner) {
                            var img = s.add.image(0, 640, key).setDisplaySize(64, 64).setDepth(p.me ? 7 : 6);
                            if (key === 'char_purple') img.setTint(0xb9a0ff);
                            var label = text(0, 674, p.me ? 'You' : p.first_name, 15, '#ffffff').setOrigin(0.5, 0).setDepth(p.me ? 7 : 6);
                            runner = runners[p.id] = { img: img, label: label, placed: false };
                        }
                        // a player who quit (or whose tab closed) stays on the track, faded, marked "left"
                        if (p.left && !runner.left) {
                            runner.left = true;
                            runner.img.setAlpha(0.35);
                            runner.label.setText(p.first_name + ' (left)').setAlpha(0.6);
                            if (opts.onPlayerLeft) opts.onPlayerLeft(p.id, p.first_name);
                        }
                        var x = 120 + 32 + (p.answered / run.total) * (980 - 64);
                        if (!runner.placed) { runner.img.x = runner.label.x = x; runner.placed = true; }
                        else s.tweens.add({ targets: [runner.img, runner.label], x: x, duration: 600, ease: 'Sine.Out' });
                    });
                }).catch(function () {});
            }
            poll();
            k.raceTimer = setInterval(poll, 1000);
        };
        k.postProgress = function () {
            return fetch('/api/lobbies/' + encodeURIComponent(opts.multiplayer.code) + '/progress', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answered: run.offset + k.answers.length, points: k.score }) });
        };
        k.stopRace = function () { if (k.raceTimer) { clearInterval(k.raceTimer); k.raceTimer = null; } };

        // ---------- how to play (first time per game) + READY? GO! (every run) ----------
        k.intro = function (done) {
            var first = !localStorage.getItem(howto.key);
            localStorage.setItem(howto.key, '1');
            var parts = [s.add.rectangle(0, 0, W, H, 0x1a1420, 0.55).setOrigin(0).setDepth(50)];  // Dim
            if (first) {
                var c = howto.card, card = s.add.graphics().setDepth(51);                           // How to play card
                card.fillStyle(0xffffff, 1).fillRoundedRect(c.x, c.y, c.w, c.h, 20);
                card.lineStyle(3, CARD_BORDER, 1).strokeRoundedRect(c.x + 1.5, c.y + 1.5, c.w - 3, c.h - 3, 18.5);
                parts.push(card);
                howto.lines.forEach(function (l) { parts.push(text(640, l.y, l.text, l.size, l.color).setOrigin(0.5, 0).setDepth(52)); });
            }
            var ready = s.add.image(howto.ready.x, howto.ready.y, 'text_ready').setDepth(52).setScale(0);
            var go = s.add.image(howto.go.x, howto.go.y, 'text_go').setDepth(52).setAlpha(0.35);
            parts.push(ready, go);
            s.tweens.add({ targets: ready, scale: 1, duration: 350, ease: 'Back.Out', delay: first ? 400 : 0 });
            s.time.delayedCall(first ? 2800 : 600, function () {
                s.sound.play('go', { volume: 0.6 });
                go.setAlpha(1);
                s.tweens.add({ targets: go, scale: { from: 1.5, to: 1 }, duration: 300, ease: 'Back.Out' });
                s.time.delayedCall(650, function () {
                    s.tweens.add({ targets: parts, alpha: 0, duration: 300, onComplete: function () { parts.forEach(function (p) { p.destroy(); }); done(); } });
                });
            });
        };

        // ---------- end of the run ----------
        k.finish = function () {
            k.stopRace();
            s.accepting = false;
            var state = { score: k.score, streak: k.streak, hearts: k.hearts };
            if (!run.last) { s.time.delayedCall(200, function () { opts.onFinish(k.answers, state); }); return; }
            var done = text(640, 400, 'Quiz done!', 56, '#ffffff', { stroke: '#3d8b2c', strokeThickness: 8 }).setOrigin(0.5).setDepth(45).setScale(0);
            s.tweens.add({ targets: done, scale: 1, duration: 350, ease: 'Back.Out' });
            if (opts.multiplayer) k.postProgress().catch(function () {}); // so the race shows everyone at the finish
            s.time.delayedCall(1200, function () { opts.onFinish(k.answers, state); });
        };
        return k;
    }

    // Start a minigame scene in opts.parent. Returns { destroy() }.
    function boot(opts, scene) {
        var game = null, dead = false;
        // wait for the Fredoka font so the first texts are drawn in it
        var ready = document.fonts && document.fonts.load ? document.fonts.load('600 30px Fredoka') : Promise.resolve();
        ready.catch(function () {}).then(function () {
            if (dead) return;
            game = new Phaser.Game({
                type: Phaser.AUTO, parent: opts.parent, width: W * RES, height: H * RES, backgroundColor: '#ddefff',
                scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
                render: { antialias: true, roundPixels: false },
                scene: scene
            });
        });
        // The game menu: pause = the whole scene stops (clock, tweens, sounds); keys off = the scene ignores the keyboard
        // (multiplayer keeps running, but the answer keys must not fire behind the menu).
        function scenes() { return game && game.scene ? game.scene.getScenes(false) : []; }
        return { pause: function () {
            scenes().forEach(function (sc) { if (sc.sys.isActive()) sc.scene.pause(); });
            if (game) game.sound.pauseAll();
        }, resume: function () {
            scenes().forEach(function (sc) { if (sc.sys.isPaused()) sc.scene.resume(); });
            if (game) game.sound.resumeAll();
        }, keys: function (on) {
            scenes().forEach(function (sc) { if (sc.input && sc.input.keyboard) sc.input.keyboard.enabled = on; });
        }, destroy: function () {
            dead = true;
            if (scene.kit) scene.kit.stopRace();
            if (scene.cleanup) scene.cleanup(); // e.g. Typing Defense's HTML type box
            if (game) game.destroy(true);
        } };
    }

    window.QuizStage = { W: W, H: H, RES: RES, SECONDS: SECONDS, FONT: FONT, INK: INK, CARD_BORDER: CARD_BORDER,
        points: points, shuffle: shuffle, closeEnough: closeEnough, preload: preload, kit: kit, boot: boot };
})();
