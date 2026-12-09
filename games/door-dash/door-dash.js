// Door Dash - a Phaser 3 minigame for Multiple Choice and True or False quizzes.
// Layout = the Figma frames "Door Dash - ..." (1280 x 720, page "Game - Door Dash"). The shared stage (HUD, curtains,
// counter, race, READY? GO!) is games/shared/quiz-stage.js; this file draws the brick wall, the doors and the player.
// Controls: arrow keys or A / D to walk, Space (or Up / W / Enter) to go in; or click a door; or keys 1-4 (T / F)
// to walk to that door and go in.
// Use: DoorDash.start({ parent, quiz, multiplayer: { code } | null, run, onFinish(answers, state) }) -> { destroy() }
(function () {
    'use strict';

    var Q = window.QuizStage;
    var W = Q.W, H = Q.H, RES = Q.RES;
    var BASE = 'games/door-dash/assets/';
    var CONFETTI = [0x3e9be0, 0xf2b830, 0x5dbb4a, 0xe8574a, 0xffffff];
    var SPEED = 420;              // walk speed, stage px per second (end to end in about 2 s)
    var NEAR = 56;                // how close (px from the door centre) the player must be to go in
    var MIN_X = 180, MAX_X = 1100; // the curtains
    var START_X = 640;            // each question starts in the middle, the same distance from the two middle doors
    var PLAYER_Y = 456;           // Player node: top 392, 128 high
    var SIGN_BOTTOM = 308;        // signs grow upward from here (Sign A: 210 + 98, Sign B: 234 + 74)

    // Doors from the Figma frames: centre x (frame x + 48), sign colour, letter.
    var DOORS_4 = [
        { x: 310, hex: 0xe8574a, letter: 'A' },   // Door A 23:269, Sign A 23:272
        { x: 530, hex: 0x3e9be0, letter: 'B' },   // Door B 23:276, Sign B 23:279
        { x: 750, hex: 0x5dbb4a, letter: 'C' },   // Door C 23:283, Sign C 23:286
        { x: 970, hex: 0xf2b830, letter: 'D' }    // Door D 23:290, Sign D 23:293
    ];
    var DOORS_2 = [
        { x: 470, hex: 0x5dbb4a, letter: '' },    // True  23:461 / 23:464
        { x: 810, hex: 0xe8574a, letter: '' }     // False 23:468 / 23:471
    ];
    var TORCHES_4 = [420, 640, 860];              // 23:297 - 23:299 (x + 32)
    var TORCHES_2 = [640];                        // 23:490
    var HOWTO = {                                                                                 // 23:587 - 23:594
        key: 'dd_howto_seen',
        card: { x: 369.5, y: 220, w: 541, h: 230 },
        lines: [
            { text: 'Door Dash', size: 44, color: '#3e9be0', y: 251 },
            { text: 'Walk to the door with the right answer.', size: 26, color: Q.INK, y: 316 },
            { text: 'Arrow keys or A / D to move, Space to go in.', size: 20, color: '#7a7280', y: 359 },
            { text: 'Or just click a door.', size: 20, color: '#7a7280', y: 395 }
        ],
        ready: { x: 640, y: 513 }, go: { x: 640.5, y: 593 }
    };

    function makeScene(opts) {
        var quiz = opts.quiz;
        var isTF = quiz.type === 'True or False';
        var k; // the shared stage kit

        var config = {
            key: 'DoorDash',
            preload: function () {
                Q.preload(this);
                var l = this.load;
                l.setPath(BASE);
                ['bricks', 'floor', 'door_closed', 'door_closed_top', 'door_open', 'door_open_top', 'torch', 'torch_b',
                    'lock_red', 'char_walk', 'char_walk_b', 'char_hit', 'char_jump'].forEach(function (n) { l.image(n, n + '.png'); });
                l.svg('glow', 'glow.svg', { width: 226 * RES, height: 336 * RES });
                l.audio('bump', 'bump.ogg'); l.audio('jump', 'jump.ogg');
            },
            create: function () {
                var s = this;
                s.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
                opts.parent.__scene = s; // for the automated test
                s.textures.exists('char_purple') || s.textures.addImage('char_purple', s.textures.get('char_beige').getSourceImage());
                k = config.kit = s.kit = Q.kit(s, opts, HOWTO);

                // wall + floor
                s.add.tileSprite(0, 0, W, H, 'bricks').setOrigin(0).setTileScale(80 / 128);             // Brick wall 23:267
                s.add.rectangle(0, 0, W, H, 0x1a0d05, 0.18).setOrigin(0);                              //   + its dark overlay
                s.add.tileSprite(0, 516, W, 64, 'floor').setOrigin(0).setTileScale(64 / 128).setDepth(2); // Floor 23:268
                k.drawFrame();
                k.drawHud();
                k.drawRace();

                // torches (two frames, flickering)
                s.anims.create({ key: 'torch', frames: [{ key: 'torch' }, { key: 'torch_b' }], frameRate: 5, repeat: -1 });
                (isTF ? TORCHES_2 : TORCHES_4).forEach(function (x, i) {
                    var t = s.add.sprite(x, 392, 'torch').setDisplaySize(64, 64).setDepth(11);
                    s.time.delayedCall(i * 130, function () { t.play('torch'); });
                });

                // doors (built once; the signs change every question)
                s.doors = (isTF ? DOORS_2 : DOORS_4).map(function (d) { return makeDoor(s, d); });

                // player
                s.anims.create({ key: 'walk', frames: [{ key: 'char_walk_b' }, { key: 'char_walk' }], frameRate: 9, repeat: -1 });
                s.player = s.add.sprite(START_X, PLAYER_Y, 'char_walk').setDisplaySize(128, 128).setDepth(12); // Player 23:300
                s.lastDir = -1;

                // keys
                s.keys = s.input.keyboard.addKeys('LEFT,RIGHT,A,D,SPACE,UP,W,ENTER');
                s.input.keyboard.on('keydown', function (e) {
                    if (!s.accepting) return;
                    var key = String(e.key).toLowerCase();
                    if (key === ' ' || key === 'arrowup' || key === 'w' || key === 'enter') {
                        if (s.near || s.lit) walkTo(s, s.near || s.lit);
                        else bumpNothing(s);
                        return;
                    }
                    var map = isTF ? { '1': 0, '2': 1, t: 0, f: 1 } : { '1': 0, '2': 1, '3': 2, '4': 3 };
                    var i = map[key];
                    if (i != null && s.doors[i] && s.doors[i].answer != null) walkTo(s, s.doors[i]);
                });

                k.setQuestion(k.questionText(quiz.questions[0]));
                k.intro(function () { nextQuestion(s); });
            },
            update: function (time, delta) { if (this.player) move(this, Math.min(delta, 50) / 1000); }
        };
        return config;

        // ---------- doors + signs ----------
        function makeDoor(s, d) {
            var door = { x: d.x, hex: d.hex, letter: d.letter, answer: null, sign: null };
            door.top = s.add.image(d.x, 372, 'door_closed_top').setDisplaySize(96, 96).setDepth(10);     // Door top (324 + 48)
            door.bottom = s.add.image(d.x, 468, 'door_closed').setDisplaySize(96, 96).setDepth(10);      // Door bottom
            // click area: the door + its sign (the sign's top changes, so the zone is made tall enough for both)
            door.zone = s.add.zone(d.x, 200 + 158, 196, 316).setDepth(15).setInteractive({ cursor: 'pointer' });
            door.zone.on('pointerdown', function () { if (s.accepting) walkTo(s, door); });
            return door;
        }
        function setDoorOpen(door, open) {
            door.top.setTexture(open ? 'door_open_top' : 'door_closed_top').setDisplaySize(96, 96);
            door.bottom.setTexture(open ? 'door_open' : 'door_closed').setDisplaySize(96, 96);
        }
        // White sign with a coloured border, letter chip (A-D) and the answer; grows upward from y 308.
        // It stays below the question card: long answers get a smaller font first.
        function makeSign(s, door, answer, cardBottom) {
            var c = s.add.container(door.x, 0).setDepth(14);
            var g = s.add.graphics();
            c.add(g);
            var size = isTF ? 26 : 20;
            var label = k.text(0, 0, answer, size, Q.INK, { align: 'center', wordWrap: { width: 168, useAdvancedWrap: true } }).setOrigin(0.5, 0);
            var head = isTF ? 12 : 36;                       // answer text y inside the sign (Figma: 12 for T/F, 36 under the letter)
            function height() { return head + label.height + 14; }
            var room = SIGN_BOTTOM - (cardBottom + 10);
            while (height() > room && size > 14) { size -= 1; label.setFontSize(size); }
            var h = height();
            var top = Math.max(cardBottom + 10, SIGN_BOTTOM - h);
            c.y = top; c.baseY = top;
            g.fillStyle(0xffffff, 1).fillRoundedRect(-98, 0, 196, h, 12);
            g.lineStyle(4, door.hex, 1).strokeRoundedRect(-96, 2, 192, h - 4, 10);
            label.y = head;
            c.add(label);
            if (door.letter) {                               // Letter chip
                var letter = k.text(0, 13, door.letter, 15, '#ffffff').setOrigin(0.5, 0);
                var chip = s.add.graphics();
                var w = letter.width + 18;
                chip.fillStyle(door.hex, 1).fillRoundedRect(-w / 2, 12, w, 20, 10);
                c.add([chip, letter]);
            }
            c.setScale(1, 0);
            s.tweens.add({ targets: c, scaleY: 1, duration: 260, ease: 'Back.Out' });
            return c;
        }
        function lift(s, door, up) {
            if (!door.sign) return;
            s.tweens.killTweensOf(door.sign);
            s.tweens.add({ targets: door.sign, y: door.sign.baseY - (up ? 8 : 0), scaleY: 1, scaleX: up ? 1.04 : 1, duration: 140, ease: 'Sine.Out' });
        }

        // ---------- moving ----------
        function move(s, dt) {
            var p = s.player, keys = s.keys;
            var dir = 0;
            if (s.accepting && !s.entering) {
                dir = ((keys.RIGHT.isDown || keys.D.isDown) ? 1 : 0) - ((keys.LEFT.isDown || keys.A.isDown) ? 1 : 0);
                if (dir) s.target = null;                                     // the keys take over from a click
                else if (s.target) {
                    var dx = s.target.x - p.x;
                    if (Math.abs(dx) <= SPEED * dt) { p.x = s.target.x; var d = s.target; s.target = null; walking(s, 0); enter(s, d); return; }
                    dir = dx > 0 ? 1 : -1;
                }
            }
            if (dir) {
                p.x = Phaser.Math.Clamp(p.x + dir * SPEED * dt, MIN_X, MAX_X);
                s.lastDir = dir;
                p.setFlipX(dir < 0);
            }
            walking(s, dir);
            // the door the player stands at lifts its sign, and stays lifted after walking away, until the player
            // stands at another door. Nothing is lifted before the first door of a question.
            var near = null;
            if (s.accepting && !s.entering) {
                s.doors.forEach(function (d) { if (d.answer != null && Math.abs(d.x - p.x) <= NEAR && (!near || Math.abs(d.x - p.x) < Math.abs(near.x - p.x))) near = d; });
            }
            s.near = near;
            var lit = near || (s.accepting && !s.entering ? s.lit : null);
            if (lit !== s.lit) { if (s.lit) lift(s, s.lit, false); if (lit) lift(s, lit, true); s.lit = lit; }
        }
        function walking(s, dir) {
            var p = s.player;
            if (dir && !p.anims.isPlaying) p.play('walk');
            else if (!dir && p.anims.isPlaying) { p.stop(); p.setTexture('char_walk'); }
        }
        function walkTo(s, door) {
            if (!s.accepting || s.entering) return;
            if (Math.abs(door.x - s.player.x) <= NEAR) { s.target = null; walking(s, 0); enter(s, door); }
            else s.target = door;
        }
        function bumpNothing(s) {                            // Space away from a door: a small hop, nothing else
            if (s.hopping) return;
            s.hopping = true;
            s.tweens.add({ targets: s.player, y: PLAYER_Y - 14, duration: 120, yoyo: true, ease: 'Sine.Out', onComplete: function () { s.hopping = false; } });
        }

        // ---------- questions ----------
        function nextQuestion(s) {
            if (k.index >= quiz.questions.length) return k.finish();
            var q = quiz.questions[k.index];
            k.setCount();
            var cardBottom = k.setQuestion(k.questionText(q));
            var choices = isTF ? ['True', 'False'] : Q.shuffle(q.choices);
            s.doors.forEach(function (d, i) {
                d.answer = i < choices.length ? choices[i] : null;
                d.sign = d.answer != null ? makeSign(s, d, d.answer, cardBottom) : null;
                d.zone.input.enabled = d.answer != null;
            });
            s.entering = false;
            k.startClock(function () { timeUp(s); });
        }
        function enter(s, door) {
            if (!s.accepting || s.entering) return;
            s.entering = true;
            k.stopClock();
            var p = s.player;
            walking(s, 0);
            var r = k.answer(door.answer);
            s.tweens.add({ targets: p, x: door.x, duration: 90, onComplete: function () {
                if (r.right) goIn(s, door, r); else locked(s, door);
            } });
        }
        function goIn(s, door, r) {                          // "Door Dash - right answer" 23:301
            var p = s.player;
            setDoorOpen(door, true);
            s.sound.play('jump', { volume: 0.5 });
            p.setTexture('char_jump').setDisplaySize(128, 128);
            k.confetti(door.x, 400, CONFETTI, 22);
            k.floatText(door.x, 384, '+' + r.gain, null, '#3d8b2c');                                      // +120 23:387
            s.tweens.add({ targets: p, y: PLAYER_Y - 34, duration: 220, ease: 'Sine.Out', yoyo: true, hold: 60, onComplete: function () {
                p.y = PLAYER_Y - 8;                                                                         // Player 23:334 (top 384)
                s.tweens.add({ targets: p, scaleX: p.scaleX * 0.7, scaleY: p.scaleY * 0.7, alpha: 0, y: PLAYER_Y - 20, delay: 250, duration: 320, ease: 'Sine.In' });
            } });
            next(s, 1700);
        }
        function locked(s, door) {                           // "Door Dash - wrong answer" 23:390
            var p = s.player;
            s.sound.play('bump', { volume: 0.6 });
            p.setTexture('char_hit').setDisplaySize(128, 128);                                              // Player 23:423
            var back = s.lastDir > 0 ? -40 : 40;                                                             // bounce back the way it came
            s.tweens.add({ targets: p, x: Phaser.Math.Clamp(door.x + back, MIN_X, MAX_X), duration: 260, ease: 'Quad.Out' });
            s.tweens.add({ targets: p, y: PLAYER_Y - 16, duration: 130, yoyo: true, ease: 'Sine.Out' });
            s.lock = s.add.image(door.x, 420, 'lock_red').setDisplaySize(72, 72).setDepth(13);             // Sprite/lock_red 23:454
            var sc = s.lock.scaleX;
            s.lock.setScale(0);
            s.tweens.add({ targets: s.lock, scale: sc, duration: 260, ease: 'Back.Out', onComplete: function () {
                s.tweens.add({ targets: s.lock, angle: { from: -10, to: 10 }, duration: 70, yoyo: true, repeat: 2, onComplete: function () { if (s.lock) s.lock.angle = 0; } });
            } });
            s.locked = k.text(door.x, 336, 'Locked!', 30, '#ffffff', { stroke: '#b9483c', strokeThickness: 7 }).setOrigin(0.5).setDepth(45); // 23:455
            s.tweens.add({ targets: s.locked, scale: { from: 0.4, to: 1 }, duration: 260, ease: 'Back.Out' });
            s.time.delayedCall(450, function () { showRight(s); });
            next(s, 2900);
        }
        function timeUp(s) {
            s.entering = true;
            s.target = null;
            walking(s, 0);
            k.answer('');
            s.player.setTexture('char_hit').setDisplaySize(128, 128);
            k.floatText(s.player.x, 360, null, 'Time’s up!', '#b9483c');
            showRight(s);
            next(s, 2900);
        }
        function showRight(s) {
            var q = quiz.questions[k.index];
            var d = s.doors.find(function (x) { return x.answer === q.answer; });
            if (!d) return;
            setDoorOpen(d, true);
            s.glow = s.add.image(d.x, 434, 'glow').setDisplaySize(226, 336).setDepth(9).setAlpha(0);        // Right answer glow 23:456
            s.tweens.add({ targets: s.glow, alpha: 1, duration: 300 });
            s.tweens.add({ targets: s.glow, scale: s.glow.scale * 1.06, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
            s.chip = k.answerChip(d.x, 415.5, q.answer, 22);                                                // Chip 23:457
        }
        function next(s, wait) {
            s.time.delayedCall(wait, function () {
                ['glow', 'chip', 'lock', 'locked'].forEach(function (n) { if (s[n]) { s.tweens.killTweensOf(s[n]); s[n].destroy(); s[n] = null; } });
                s.lit = null;
                s.doors.forEach(function (d) {
                    setDoorOpen(d, false);
                    if (d.sign) { var sign = d.sign; s.tweens.killTweensOf(sign); s.tweens.add({ targets: sign, scaleY: 0, duration: 160, onComplete: function () { sign.destroy(); } }); }
                    d.sign = null; d.answer = null;
                });
                var p = s.player;
                s.tweens.killTweensOf(p);
                p.setTexture('char_walk').setFlipX(false).setAlpha(0).setDisplaySize(128, 128);
                p.x = START_X; p.y = PLAYER_Y;
                s.tweens.add({ targets: p, alpha: 1, duration: 200 });
                k.index++;
                s.time.delayedCall(250, function () { nextQuestion(s); });
            });
        }
    }

    window.DoorDash = {
        supports: function (quiz) { return quiz.type === 'Multiple Choice' || quiz.type === 'True or False'; },
        start: function (opts) { return Q.boot(opts, makeScene(opts)); }
    };
})();
