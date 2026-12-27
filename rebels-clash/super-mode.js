/*
 * SUPER mode for Rebels Clash (single player only).
 *
 * - Draws a red outline around every alive bot. The outline is an overlay
 *   canvas, so bots stay visible through walls.
 * - Auto-aim: the camera turns to the closest alive bot while the mode is on.
 *
 * Toggle from the special client (toggle bar) or from the console:
 *   SuperMode.setEnabled(true) / SuperMode.toggle()
 * The state is stored in localStorage under "SuperMode".
 */
(function () {
    'use strict';

    var win = window;
    var STORAGE_KEY = 'SuperMode';
    var AUTO_AIM_RANGE = 180;   // game units
    var DRAW_RANGE = 400;       // game units

    var enabled = false;
    var overlay = null;
    var ctx = null;
    var hitboxCache = new WeakMap();
    var cornerVecs = null;
    var scratch = null;

    /* ---------- Storage / URL ---------- */

    function readStored() {
        try { return localStorage.getItem(STORAGE_KEY) === 'true'; } catch (e) { return false; }
    }

    function readParam() {
        var m = /[?&]super=([01])/.exec(win.location.search || '');
        return m ? m[1] === '1' : null;
    }

    function persist(value) {
        try { localStorage.setItem(STORAGE_KEY, value ? 'true' : 'false'); } catch (e) { /* ignore */ }
    }

    /* ---------- Game access ---------- */

    function getGameManager() {
        try {
            var sm = win.self_gamemanager;
            var gm = sm && sm.script && sm.script.gameManager;
            return gm || null;
        } catch (e) {
            return null;
        }
    }

    function getGameUi(gm) {
        try {
            return gm && gm.entity && gm.entity.script && gm.entity.script.gameUi;
        } catch (e) {
            return null;
        }
    }

    function getAimanager(gm) {
        try {
            var ai = win.self_Aimanager;
            if (ai && ai.entity && ai.entity.script && ai.entity.script.orestisCrowd) return ai;
            ai = gm && gm.AIManager && gm.AIManager.script && gm.AIManager.script.aimanager;
            if (ai && ai.entity && ai.entity.script && ai.entity.script.orestisCrowd) return ai;
        } catch (e) { /* ignore */ }
        return null;
    }

    function getAliveBots(gm) {
        var ai = getAimanager(gm);
        if (!ai) return [];
        try {
            if (typeof ai.GetAliveBots === 'function') {
                var list = ai.GetAliveBots();
                if (list) return list;
            }
        } catch (e) { /* ignore */ }
        try {
            var agents = ai.entity.script.orestisCrowd.agents || [];
            var out = [];
            for (var i = 0; i < agents.length; i++) {
                var a = agents[i];
                if (a && a.enabled && a.script && a.script.botAi && a.script.botAi.health_ > 0) out.push(a);
            }
            return out;
        } catch (e2) {
            return [];
        }
    }

    function isSinglePlayerActive(gm) {
        if (!gm || gm.singleplayer !== true) return false;
        var player = gm.player;
        if (!player || player.enabled !== true) return false;
        var pm = player.script && player.script.playerMovement;
        if (!pm || pm.dying === true) return false;
        var gui = getGameUi(gm);
        if (gui && gui.BattleRoyaleEndGame && gui.BattleRoyaleEndGame.enabled === true) return false;
        return true;
    }

    function getCamera(player) {
        try {
            var lookCam = player.findByName('LookCamera');
            if (!lookCam) return null;
            var camEnt = lookCam.findByName('Camera');
            if (!camEnt || !camEnt.camera) return null;
            var script = camEnt.script && camEnt.script.cameraMovement;
            if (!script || !script.eulers) return null;
            return { lookCam: lookCam, cameraEntity: camEnt, camera: camEnt.camera, script: script };
        } catch (e) {
            return null;
        }
    }

    /* ---------- Hitboxes ---------- */

    function getHitboxes(bot) {
        var cached = hitboxCache.get(bot);
        if (cached && cached.length) return cached;
        var list = [];
        (function walk(e) {
            try {
                if (e.tags && typeof e.tags.has === 'function' && e.tags.has('BotHitbox')) list.push(e);
                var ch = e.children;
                for (var i = 0; i < ch.length; i++) walk(ch[i]);
            } catch (err) { /* ignore */ }
        })(bot);
        if (list.length) hitboxCache.set(bot, list);
        return list;
    }

    function getAimPoint(bot) {
        var boxes = getHitboxes(bot);
        var best = null;
        var bestScore = -1;
        for (var i = 0; i < boxes.length; i++) {
            var name = String(boxes[i].name || '');
            var score = 0;
            if (name === 'Head' || /:Head$/.test(name)) score = 3;
            else if (name === 'Spine' || /Spine/.test(name)) score = 2;
            if (score > bestScore) {
                bestScore = score;
                best = boxes[i];
            }
        }
        if (best) return best.getPosition();
        return bot.getPosition();
    }

    /* ---------- Overlay ---------- */

    function ensureOverlay() {
        if (overlay) {
            overlay.style.display = 'block';
            return;
        }
        overlay = document.createElement('canvas');
        overlay.id = 'super-mode-overlay';
        overlay.style.position = 'fixed';
        overlay.style.left = '0';
        overlay.style.top = '0';
        overlay.style.width = '100%';
        overlay.style.height = '100%';
        overlay.style.pointerEvents = 'none';
        overlay.style.zIndex = '2147483000';
        overlay.style.display = 'block';
        ctx = overlay.getContext('2d');
        document.body.appendChild(overlay);
    }

    function clearOverlay() {
        if (!ctx || !overlay) return;
        var w = win.innerWidth || 0;
        var h = win.innerHeight || 0;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        void w; void h;
    }

    function roundRect(c, x, y, w, h, r) {
        if (w < 2 * r) r = w / 2;
        if (h < 2 * r) r = h / 2;
        c.beginPath();
        c.moveTo(x + r, y);
        c.lineTo(x + w - r, y);
        c.quadraticCurveTo(x + w, y, x + w, y + r);
        c.lineTo(x + w, y + h - r);
        c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        c.lineTo(x + r, y + h);
        c.quadraticCurveTo(x, y + h, x, y + h - r);
        c.lineTo(x, y + r);
        c.quadraticCurveTo(x, y, x + r, y);
        c.closePath();
    }

    /* ---------- Main per-frame work ---------- */

    function update() {
        if (!enabled) {
            clearOverlay();
            return;
        }

        var gm = getGameManager();
        if (!isSinglePlayerActive(gm)) {
            clearOverlay();
            return;
        }

        var player = gm.player;
        var cam = getCamera(player);
        if (!cam) {
            clearOverlay();
            return;
        }

        var bots = getAliveBots(gm);
        var camPos = cam.cameraEntity.getPosition();
        var fwd = cam.cameraEntity.forward;
        var cssW = win.innerWidth || 0;
        var cssH = win.innerHeight || 0;
        if (!cssW || !cssH) return;

        ensureOverlay();
        if (!scratch && win.pc && win.pc.Vec3) scratch = new win.pc.Vec3();
        if (!cornerVecs && win.pc && win.pc.Vec3) {
            cornerVecs = [];
            for (var n = 0; n < 8; n++) cornerVecs.push(new win.pc.Vec3());
        }
        if (!scratch || !cornerVecs) return;

        var dpr = win.devicePixelRatio || 1;
        var targetW = Math.max(1, Math.round(cssW * dpr));
        var targetH = Math.max(1, Math.round(cssH * dpr));
        if (overlay.width !== targetW || overlay.height !== targetH) {
            overlay.width = targetW;
            overlay.height = targetH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        // Auto-aim (only while the player looks around / plays).
        var canAim = win.cursorIsLooked !== false;
        var aimTarget = canAim ? findAimTarget(bots, cam.lookCam.getPosition()) : null;
        if (aimTarget) applyAim(cam, aimTarget);

        // Red outlines (always drawn on top, so through walls).
        for (var i = 0; i < bots.length; i++) {
            drawBotOutline(bots[i], cam, camPos, fwd, cssW, cssH);
        }
    }

    function findAimTarget(bots, origin) {
        var best = null;
        var bestDistSq = AUTO_AIM_RANGE * AUTO_AIM_RANGE;
        for (var i = 0; i < bots.length; i++) {
            var bot = bots[i];
            var p = getAimPoint(bot);
            var dx = p.x - origin.x;
            var dy = p.y - origin.y;
            var dz = p.z - origin.z;
            var dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                best = targetCopy(p);
            }
        }
        return best;
    }

    var targetPool = [];
    var targetPoolIndex = 0;
    function targetCopy(p) {
        var v = targetPool[targetPoolIndex];
        if (!v) {
            v = { x: 0, y: 0, z: 0 };
            targetPool[targetPoolIndex] = v;
        }
        targetPoolIndex = (targetPoolIndex + 1) % 8;
        v.x = p.x; v.y = p.y; v.z = p.z;
        return v;
    }

    function applyAim(cam, target) {
        var origin = cam.lookCam.getPosition();
        var dx = target.x - origin.x;
        var dy = target.y - origin.y;
        var dz = target.z - origin.z;
        if (dx === 0 && dy === 0 && dz === 0) return;
        var yaw = Math.atan2(dx, dz) * 180 / Math.PI;
        if (yaw < 0) yaw += 360;
        var pitch = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz)) * 180 / Math.PI;
        cam.script.eulers.x = yaw;
        cam.script.eulers.y = Math.max(272, Math.min(448, 360 - pitch));
    }

    function drawBotOutline(bot, cam, camPos, fwd, cssW, cssH) {
        var pos = bot.getPosition();
        var cx = pos.x, cy = pos.y, cz = pos.z;

        // Quick distance / front check against the bot center.
        var rx = cx - camPos.x, ry = cy - camPos.y, rz = cz - camPos.z;
        var distSq = rx * rx + ry * ry + rz * rz;
        if (distSq > DRAW_RANGE * DRAW_RANGE) return;
        if (rx * fwd.x + ry * fwd.y + rz * fwd.z < 0.25) return;

        var boxes = getHitboxes(bot);
        var minX = Infinity, minY = Infinity, minZ = Infinity;
        var maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        if (boxes.length) {
            for (var i = 0; i < boxes.length; i++) {
                var p = boxes[i].getPosition();
                if (p.x < minX) minX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.z < minZ) minZ = p.z;
                if (p.x > maxX) maxX = p.x;
                if (p.y > maxY) maxY = p.y;
                if (p.z > maxZ) maxZ = p.z;
            }
            minX -= 0.26; maxX += 0.26;
            minZ -= 0.26; maxZ += 0.26;
            minY -= 0.2; maxY += 0.22;
        } else {
            minX = cx - 0.45; maxX = cx + 0.45;
            minZ = cz - 0.45; maxZ = cz + 0.45;
            minY = cy - 0.9; maxY = cy + 0.9;
        }

        var xs = [minX, maxX, minX, maxX, minX, maxX, minX, maxX];
        var ys = [minY, minY, maxY, maxY, minY, minY, maxY, maxY];
        var zs = [minZ, minZ, minZ, minZ, maxZ, maxZ, maxZ, maxZ];

        var sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
        var anyInFront = false;
        for (var c = 0; c < 8; c++) {
            var vx = xs[c] - camPos.x, vy = ys[c] - camPos.y, vz = zs[c] - camPos.z;
            if (vx * fwd.x + vy * fwd.y + vz * fwd.z > 0.2) anyInFront = true;
            cornerVecs[c].set(xs[c], ys[c], zs[c]);
            cam.camera.worldToScreen(cornerVecs[c], cssW, cssH, scratch);
            if (scratch.x < sMinX) sMinX = scratch.x;
            if (scratch.x > sMaxX) sMaxX = scratch.x;
            if (scratch.y < sMinY) sMinY = scratch.y;
            if (scratch.y > sMaxY) sMaxY = scratch.y;
        }
        if (!anyInFront) return;
        if (!isFinite(sMinX) || !isFinite(sMinY) || !isFinite(sMaxX) || !isFinite(sMaxY)) return;

        // Ignore points projected behind the camera (they flip the box).
        var maxSpan = Math.max(cssW, cssH) * 2.5;
        if (sMaxX - sMinX > maxSpan || sMaxY - sMinY > maxSpan) return;

        var w = sMaxX - sMinX;
        var h = sMaxY - sMinY;
        if (w < 10) { sMinX -= (10 - w) / 2; sMaxX += (10 - w) / 2; w = 10; }
        if (h < 18) { sMinY -= (18 - h) / 2; sMaxY += (18 - h) / 2; h = 18; }

        // Off-screen check.
        if (sMaxX < -40 || sMinX > cssW + 40 || sMaxY < -40 || sMinY > cssH + 40) return;

        ctx.save();
        ctx.shadowColor = 'rgba(255, 30, 30, 0.95)';
        ctx.shadowBlur = 12;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ff2b2b';
        roundRect(ctx, sMinX, sMinY, w, h, Math.min(6, w / 4));
        ctx.fillStyle = 'rgba(255, 40, 40, 0.10)';
        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 170, 170, 0.9)';
        roundRect(ctx, sMinX + 2.5, sMinY + 2.5, Math.max(1, w - 5), Math.max(1, h - 5), Math.min(4, w / 5));
        ctx.stroke();
        ctx.restore();
    }

    /* ---------- Loop ---------- */

    function loop() {
        win.requestAnimationFrame(loop);
        try {
            update();
        } catch (e) {
            // Never break the game because of the overlay.
        }
    }

    /* ---------- Public API ---------- */

    function setEnabled(value, shouldPersist) {
        enabled = !!value;
        if (shouldPersist !== false) persist(enabled);
        if (enabled) {
            ensureOverlay();
        } else if (overlay) {
            clearOverlay();
            overlay.style.display = 'none';
        }
        return enabled;
    }

    win.SuperMode = {
        STORAGE_KEY: STORAGE_KEY,
        setEnabled: function (value) { return setEnabled(value, true); },
        toggle: function () { return setEnabled(!enabled, true); },
        isEnabled: function () { return enabled; },
        getState: function () {
            var gm = getGameManager();
            return {
                enabled: enabled,
                singleplayer: !!(gm && gm.singleplayer === true),
                active: isSinglePlayerActive(gm),
                bots: getAliveBots(gm).length,
                overlay: !!overlay
            };
        }
    };

    win.addEventListener('message', function (ev) {
        var d = ev && ev.data;
        if (d && typeof d === 'object' && d.type === 'super-mode-set') {
            setEnabled(!!d.enabled, false);
        }
    });

    /* ---------- Init ---------- */

    var param = readParam();
    if (param !== null) {
        enabled = param;
        persist(enabled);
    } else {
        enabled = readStored();
    }
    if (enabled) ensureOverlay();
    win.requestAnimationFrame(loop);
})();
