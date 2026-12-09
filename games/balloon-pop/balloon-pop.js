// Balloon Pop - a Phaser 3 minigame for Multiple Choice and True or False quizzes.
// Layout = the Figma frames "Balloon Pop - ..." (1280 x 720). The shared stage (HUD, curtains, counter, race, READY? GO!)
// is games/shared/quiz-stage.js; this file draws the hills and the balloons.
// Use: BalloonPop.start({ parent, quiz, multiplayer: { code } | null, run, onFinish(answers, state) }) -> { destroy() }
(function () {
    'use strict';

    var Q = window.QuizStage;
    var W = Q.W, H = Q.H, RES = Q.RES;
    var BASE = 'games/balloon-pop/assets/';
    var CONFETTI = [0x3e9be0, 0xf2b830, 0x5dbb4a, 0xe8574a, 0xffffff];
    var MISS_CONFETTI = [0xe8574a, 0xb9483c];

    // Balloon slots from the Figma frames (centre of each rotated balloon, angle, scale).
    var SLOTS_4 = [
        { x: 283.6, y: 428.2, angle: 4, color: 'red', letter: 'A' },
        { x: 533.2, y: 382.8, angle: -3, color: 'blue', letter: 'B' },
        { x: 749.4, y: 435.2, angle: 2, color: 'green', letter: 'C' },
        { x: 995.9, y: 389.0, angle: -4, color: 'yellow', letter: 'D' }
    ];
    var SLOTS_2 = [
        { x: 478.7, y: 429.5, angle: -4, color: 'green', letter: '', scale: 1.18 },
        { x: 848.7, y: 439.5, angle: 4, color: 'red', letter: '', scale: 1.18 }
    ];
    var HOWTO = {                                                                                 // 20:524 - 20:530
        key: 'bp_howto_seen',
        card: { x: 376, y: 230, w: 528, h: 198 },
        lines: [
            { text: 'Balloon Pop', size: 44, color: '#e8574a', y: 261 },
            { text: 'Pop the balloon with the right answer.', size: 26, color: Q.INK, y: 328 },
            { text: 'One try per question. Faster = a few more points.', size: 20, color: '#7a7280', y: 373 }
        ],
        ready: { x: 640, y: 491 }, go: { x: 640.5, y: 571 }
    };

    function makeScene(opts) {
        var quiz = opts.quiz;
        var isTF = quiz.type === 'True or False';
        var k; // the shared stage kit

        var config = {
            key: 'BalloonPop',
            preload: function () {
                Q.preload(this, ['hills']);
                var l = this.load;
                l.setPath(BASE);
                ['red', 'blue', 'green', 'yellow'].forEach(function (c) { l.svg('balloon_' + c, 'balloon_' + c + '.svg', { width: 190 * RES, height: 320 * RES }); });
                l.svg('glow', 'glow.svg', { width: 310 * RES, height: 350 * RES });
                l.audio('pop', 'pop.ogg');
            },
            create: function () {
                var s = this;
                s.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
                opts.parent.__scene = s; // for the automated test
                s.cameras.main.setBackgroundColor('#ddefff');
                // purple character = beige tinted (Kenney purple was not in the Figma kit)
                s.textures.exists('char_purple') || s.textures.addImage('char_purple', s.textures.get('char_beige').getSourceImage());
                k = config.kit = s.kit = Q.kit(s, opts, HOWTO);
                s.add.tileSprite(0, 0, W, H, 'hills').setOrigin(0).setTileScale(720 / 256);           // 19:201
                k.drawFrame();
                k.drawHud();
                s.balloons = [];
                k.drawRace();
                s.input.keyboard.on('keydown', function (e) {
                    var map = { '1': 0, '2': 1, '3': 2, '4': 3, a: 0, b: 1, c: 2, d: 3, t: 0, f: 1 };
                    var i = map[String(e.key).toLowerCase()];
                    if (i != null && s.balloons[i] && s.accepting) pick(s, s.balloons[i]);
                });
                k.setQuestion(k.questionText(quiz.questions[0]));
                k.intro(function () { nextQuestion(s); });
            }
        };
        return config;

        // ---------- balloons ----------
        function makeBalloon(s, slot, answer) {
            var c = s.add.container(slot.x, slot.y + 420).setDepth(10).setAngle(slot.angle).setScale(slot.scale || 1);
            c.add(s.add.image(0, 0, 'balloon_' + slot.color).setDisplaySize(190, 320));
            if (slot.letter) c.add(k.text(0, -108, slot.letter, 18, 'rgba(255,255,255,0.8)').setOrigin(0.5));
            var size = isTF ? 28 : 24;
            var label = k.text(0, -34, answer, size, '#ffffff', { align: 'center', wordWrap: { width: 150, useAdvancedWrap: true } }).setOrigin(0.5);
            while (label.height > 120 && size > 14) { size -= 2; label.setFontSize(size); }
            c.add(label);
            // click area = the whole balloon body + knot (art body: x 5-185, y 8-236 in the 190 x 320 svg), a little bigger
            // so edge clicks count. A container's hit shape is measured from its top-left corner, not its centre.
            c.setSize(190, 320);
            c.setInteractive(new Phaser.Geom.Ellipse(95, 122, 200, 244), Phaser.Geom.Ellipse.Contains);
            c.input.cursor = 'pointer';
            c.answer = answer; c.slot = slot;
            c.on('pointerover', function () { if (s.accepting) s.tweens.add({ targets: c, scale: (slot.scale || 1) * 1.05, duration: 120 }); });
            c.on('pointerout', function () { s.tweens.add({ targets: c, scale: slot.scale || 1, duration: 120 }); });
            c.on('pointerdown', function () { if (s.accepting) pick(s, c); });
            return c;
        }
        function floatIn(s, list) {
            list.forEach(function (b, i) {
                s.tweens.add({ targets: b, y: b.slot.y, duration: 700, delay: i * 90, ease: 'Back.Out', onComplete: function () {
                    b.bob = s.tweens.add({ targets: b, y: b.slot.y - 8, angle: b.slot.angle + 1.5, duration: 1500 + i * 230, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
                } });
            });
        }
        function clearBalloons(s) {
            s.balloons.forEach(function (b) {
                s.tweens.killTweensOf(b);
                s.tweens.add({ targets: b, y: b.y - 500, alpha: 0, duration: 600, ease: 'Sine.In', onComplete: function () { b.destroy(); } });
            });
            s.balloons = [];
        }

        // ---------- questions ----------
        function nextQuestion(s) {
            if (k.index >= quiz.questions.length) return k.finish();
            var q = quiz.questions[k.index];
            k.setCount();
            k.setQuestion(k.questionText(q));
            var choices = isTF ? ['True', 'False'] : Q.shuffle(q.choices);
            var slots = isTF ? SLOTS_2 : SLOTS_4;
            s.balloons = choices.map(function (c, i) { return makeBalloon(s, slots[i], c); });
            floatIn(s, s.balloons);
            k.startClock(function () { timeUp(s); });
        }
        function pick(s, balloon) {
            k.stopClock();
            var r = k.answer(balloon.answer);
            pop(s, balloon, r.right ? CONFETTI : MISS_CONFETTI);
            if (r.right) k.floatText(balloon.x, balloon.y - 30, '+' + r.gain, 'Correct!', '#3d8b2c');   // 20:305, 20:306
            else { k.floatText(balloon.x, balloon.y - 30, null, 'Missed', '#b9483c'); showRight(s); }   // 20:378
            fadeOthers(s, balloon);
            next(s, r.right ? 1500 : 2600);
        }
        function timeUp(s) {
            k.answer('');
            k.floatText(640, 540, null, 'Time’s up!', '#b9483c');
            showRight(s);
            fadeOthers(s, null);
            next(s, 2600);
        }
        function next(s, wait) {
            s.time.delayedCall(wait, function () {
                if (s.glow) { s.tweens.killTweensOf(s.glow); s.glow.destroy(); s.glow = null; }
                if (s.chip) { s.tweens.killTweensOf(s.chip); s.chip.destroy(); s.chip = null; }
                clearBalloons(s);
                k.index++;
                s.time.delayedCall(350, function () { nextQuestion(s); });
            });
        }
        function fadeOthers(s, chosen) {
            var q = quiz.questions[k.index];
            s.balloons.forEach(function (b) {
                if (b === chosen || (b.answer === q.answer && chosen && chosen.answer !== q.answer) || (!chosen && b.answer === q.answer)) return;
                if (b.bob) b.bob.stop();
                s.tweens.add({ targets: b, alpha: 0.5, y: b.y - 110, duration: 700, ease: 'Sine.Out' });
            });
        }
        function showRight(s) {
            var q = quiz.questions[k.index];
            var b = s.balloons.find(function (x) { return x.answer === q.answer; });
            if (!b) return;
            var sc = b.slot.scale || 1;
            s.glow = s.add.image(b.x - 8 * sc, b.y - 30 * sc, 'glow').setDisplaySize(310 * sc, 350 * sc).setDepth(9).setAlpha(0); // 20:387
            s.tweens.add({ targets: s.glow, alpha: 1, duration: 300 });
            s.tweens.add({ targets: s.glow, scale: s.glow.scale * 1.06, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
            s.chip = k.answerChip(b.x - 8 * sc, Math.max(225, b.y - 190 * sc), q.answer, 24);               // 20:404
        }
        function pop(s, balloon, colors) {
            if (balloon.bob) balloon.bob.stop();
            s.sound.play('pop', { volume: 0.7 });
            s.tweens.add({ targets: balloon, scale: balloon.scale * 1.18, duration: 90, onComplete: function () { balloon.setVisible(false); } });
            k.confetti(balloon.x, balloon.y - 40, colors);
        }
    }

    window.BalloonPop = {
        supports: function (quiz) { return quiz.type === 'Multiple Choice' || quiz.type === 'True or False'; },
        start: function (opts) { return Q.boot(opts, makeScene(opts)); }
    };
})();
