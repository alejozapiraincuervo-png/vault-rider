/* Vault Rider - game loop, input, audio, drawing and UI. */
(function () {
  'use strict';

  var levelsApi = window.VaultLevels;
  var physicsApi = window.VaultPhysics;
  if (!levelsApi || !physicsApi) return;

  var LEVELS = levelsApi.LEVELS;
  var createTerrain = levelsApi.createTerrain;
  var BikePhysics = physicsApi.BikePhysics;
  var FIXED_DT = physicsApi.FIXED_DT;
  var WHEEL_R = physicsApi.CFG.R;

  var TAU = Math.PI * 2;
  var BEST_KEY = 'vault-rider-best-v1';
  var DIRT_COLORS = ['#8a5a2b', '#a97443', '#6e4520', '#c08a52'];

  /* ---------- DOM ---------- */

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d', { alpha: false });
  var overlayEl = document.getElementById('overlay');
  var badgeEl = document.getElementById('ov-badge');
  var titleEl = document.getElementById('ov-title');
  var subEl = document.getElementById('ov-sub');
  var statsEl = document.getElementById('ov-stats');
  var btnEl = document.getElementById('ov-btn');
  var hintEl = document.getElementById('ov-hint');
  var timeEl = document.getElementById('hud-time');
  var bestEl = document.getElementById('hud-best');
  var levelEl = document.getElementById('hud-level');
  var touchBtns = document.querySelectorAll('.tbtn');

  /* ---------- Small helpers ---------- */

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function mod(v, m) {
    return ((v % m) + m) % m;
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    if (sec >= 60) {
      var m = Math.floor(sec / 60);
      var s = sec - m * 60;
      return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
    }
    return sec.toFixed(2);
  }

  /* ---------- Best times ---------- */

  function loadBest() {
    try {
      var raw = window.localStorage.getItem(BEST_KEY);
      if (!raw) return {};
      var data = JSON.parse(raw);
      return data && typeof data === 'object' ? data : {};
    } catch (err) {
      return {};
    }
  }

  function saveBest() {
    try {
      window.localStorage.setItem(BEST_KEY, JSON.stringify(state.best));
    } catch (err) {
      /* storage can be blocked; the game still works */
    }
  }

  /* ---------- State ---------- */

  var view = { w: 0, h: 0, dpr: 1, scale: 1 };
  var skyGrad = null;
  var sunGrad = null;
  var terrain = null;
  var bike = null;

  var state = {
    phase: 'menu',
    levelIndex: 0,
    time: 0,
    started: false,
    newBest: false,
    best: loadBest(),
    overlayVisible: true,
    crashDelay: 0,
    baseCamY: 0,
    startX: 140
  };

  var input = { gas: false, brake: false, leanBack: false, leanForward: false };
  var cam = { x: 0, y: 0, shake: 0 };
  var acc = 0;
  var dirtTimer = 0;
  var pendingImpact = 0;
  var lastHudTime = '';
  var lastHudBest = '';

  var clouds = [];

  (function seedClouds() {
    var seed = 987654321;
    function rnd() {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    }
    for (var i = 0; i < 9; i++) {
      clouds.push({ x: i * 430 + rnd() * 200, y: 0.07 + rnd() * 0.24, s: 0.55 + rnd() * 0.7 });
    }
  })();

  /* ---------- Particles (fixed pool, no GC churn) ---------- */

  var MAX_PARTICLES = 180;
  var particles = [];
  var particleIdx = 0;

  (function initParticles() {
    for (var i = 0; i < MAX_PARTICLES; i++) {
      particles.push({ alive: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 3, color: '#8a5a2b' });
    }
  })();

  function spawnParticle(x, y, vx, vy, life, size, color) {
    var p = particles[particleIdx];
    particleIdx = (particleIdx + 1) % MAX_PARTICLES;
    p.alive = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.max = life;
    p.size = size;
    p.color = color;
  }

  function spawnDust(x, y, count, power) {
    for (var i = 0; i < count; i++) {
      var vx = (Math.random() - 0.5) * power * 1.7;
      var vy = -(0.25 + Math.random() * 0.75) * power;
      spawnParticle(
        x + (Math.random() - 0.5) * 26,
        y - 2,
        vx, vy,
        0.3 + Math.random() * 0.4,
        2 + Math.random() * 4,
        DIRT_COLORS[(Math.random() * DIRT_COLORS.length) | 0]
      );
    }
  }

  function spawnSpray() {
    var fx = Math.cos(bike.angle);
    var fy = Math.sin(bike.angle);
    var wx = bike.x - fx * 48;
    var wy = bike.y - fy * 48;
    var gy = terrain.heightAt(wx);
    spawnParticle(
      wx + (Math.random() - 0.5) * 6,
      gy - 3,
      bike.vx * 0.22 - 80 - Math.random() * 130,
      -(75 + Math.random() * 160),
      0.3 + Math.random() * 0.35,
      2 + Math.random() * 3.5,
      DIRT_COLORS[(Math.random() * DIRT_COLORS.length) | 0]
    );
  }

  function clearParticles() {
    for (var i = 0; i < MAX_PARTICLES; i++) particles[i].alive = false;
  }

  function updateParticles(dt) {
    for (var i = 0; i < MAX_PARTICLES; i++) {
      var p = particles[i];
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.alive = false;
        continue;
      }
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.y > terrain.heightAt(p.x) + 2) p.alive = false;
    }
  }

  /* ---------- Audio (tiny WebAudio engine, no files) ---------- */

  var audio = {
    ctx: null,
    master: null,
    osc: null,
    filter: null,
    gain: null,
    muted: false
  };

  function initAudio() {
    if (audio.ctx) {
      if (audio.ctx.state === 'suspended') {
        try { audio.ctx.resume(); } catch (err) { /* ignore */ }
      }
      return;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      var ac = new AC();
      audio.ctx = ac;
      audio.master = ac.createGain();
      audio.master.gain.value = audio.muted ? 0 : 0.55;
      audio.master.connect(ac.destination);

      var osc = ac.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      var filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      var gain = ac.createGain();
      gain.gain.value = 0;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(audio.master);
      osc.start();
      audio.osc = osc;
      audio.filter = filter;
      audio.gain = gain;
    } catch (err) {
      audio.ctx = null;
    }
  }

  function updateAudio() {
    if (!audio.ctx) return;
    var now = audio.ctx.currentTime;
    var target = 0;
    var freq = 55;
    var cutoff = 380;
    if (state.phase === 'playing' && bike && !bike.crashed) {
      var spd = clamp(Math.max(0, bike.vx) / 700, 0, 1);
      if (bike.rearGrounded) {
        if (input.gas) {
          target = 0.055;
          freq = 62 + spd * 118;
          cutoff = 420 + spd * 620;
        } else {
          target = 0.014;
          freq = 46 + spd * 70;
          cutoff = 300;
        }
      } else if (input.gas) {
        target = 0.022;
        freq = 84 + spd * 110;
        cutoff = 520;
      }
    }
    audio.gain.gain.setTargetAtTime(target, now, 0.05);
    audio.osc.frequency.setTargetAtTime(freq, now, 0.06);
    audio.filter.frequency.setTargetAtTime(cutoff, now, 0.08);
  }

  function beep(type, f0, f1, start, dur, vol) {
    if (!audio.ctx) return;
    var ac = audio.ctx;
    var t = ac.currentTime + start;
    var osc = ac.createOscillator();
    var g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g);
    g.connect(audio.master);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  function crashSfx() {
    beep('sawtooth', 170, 40, 0, 0.28, 0.22);
    beep('square', 90, 45, 0.02, 0.2, 0.1);
  }

  function finishSfx() {
    beep('triangle', 660, 660, 0, 0.12, 0.22);
    beep('triangle', 880, 880, 0.13, 0.12, 0.22);
    beep('triangle', 1320, 1320, 0.26, 0.26, 0.22);
  }

  function toggleMute() {
    audio.muted = !audio.muted;
    if (audio.master) audio.master.gain.value = audio.muted ? 0 : 0.55;
  }

  /* ---------- View / camera ---------- */

  function resize() {
    var w = Math.max(1, window.innerWidth);
    var h = Math.max(1, window.innerHeight);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = w;
    view.h = h;
    view.dpr = dpr;
    view.scale = clamp(Math.min(w / 900, h / 500), 0.5, 1.1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, '#46aee6');
    skyGrad.addColorStop(0.55, '#9fdcf7');
    skyGrad.addColorStop(1, '#e9f8ff');

    var sx = w * 0.8;
    var sy = h * 0.2;
    sunGrad = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(w, h) * 0.28);
    sunGrad.addColorStop(0, 'rgba(255,244,190,0.95)');
    sunGrad.addColorStop(0.22, 'rgba(255,236,160,0.5)');
    sunGrad.addColorStop(1, 'rgba(255,236,160,0)');
  }

  function centerCamera() {
    cam.x = bike.x - view.w * 0.38 / view.scale;
    cam.y = bike.y - view.h * 0.58 / view.scale;
    state.baseCamY = cam.y;
    cam.shake = 0;
  }

  function updateCamera(dt) {
    var s = view.scale;
    var lookAhead = clamp(bike.vx * 0.22, -70, 150);
    var tx = bike.x + lookAhead - view.w * 0.38 / s;
    var ty = bike.y - view.h * 0.58 / s;
    var k = 1 - Math.exp(-7 * dt);
    cam.x += (tx - cam.x) * k;
    cam.y += (ty - cam.y) * k;
    if (cam.shake > 0.15) cam.shake *= Math.exp(-9 * dt);
    else cam.shake = 0;
  }

  /* ---------- Level flow ---------- */

  function clearInput() {
    input.gas = false;
    input.brake = false;
    input.leanBack = false;
    input.leanForward = false;
    for (var i = 0; i < touchBtns.length; i++) touchBtns[i].classList.remove('active');
  }

  function loadLevel(index) {
    state.levelIndex = index;
    var level = LEVELS[index];
    terrain = createTerrain(level);
    bike = new BikePhysics(terrain);
    state.startX = 140;
    bike.reset(state.startX, terrain.heightAt(state.startX) - WHEEL_R);
    state.time = 0;
    state.started = false;
    state.newBest = false;
    state.crashDelay = 0;
    acc = 0;
    dirtTimer = 0;
    pendingImpact = 0;
    clearParticles();
    centerCamera();
    levelEl.textContent = (index + 1) + '/' + LEVELS.length + ' \u00b7 ' + level.name;
    lastHudTime = '';
    updateHud(true);
  }

  function startRun() {
    initAudio();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    clearInput();
    acc = 0;
    dirtTimer = 0;
    pendingImpact = 0;
    cam.shake = 0;
    state.time = 0;
    state.started = false;
    state.newBest = false;
    state.phase = 'playing';
    setOverlay(false);
  }

  function retry() {
    loadLevel(state.levelIndex);
    startRun();
  }

  function primaryAction() {
    if (state.phase === 'menu') {
      startRun();
    } else if (state.phase === 'finished') {
      if (state.levelIndex >= LEVELS.length - 1) loadLevel(0);
      else loadLevel(state.levelIndex + 1);
      startRun();
    } else if (state.phase === 'crashed') {
      retry();
    }
  }

  function setOverlay(visible) {
    state.overlayVisible = visible;
    overlayEl.classList.toggle('hidden', !visible);
  }

  function renderStats(html) {
    statsEl.innerHTML = html;
    statsEl.classList.toggle('show', !!html);
  }

  function showMenu() {
    state.phase = 'menu';
    badgeEl.textContent = 'ARCADE MOTOCROSS';
    titleEl.textContent = 'VAULT RIDER';
    subEl.textContent = 'Ride to the finish line. Hold wheelies, clear the jumps, and beat your best time.';
    renderStats('');
    btnEl.textContent = 'Start Ride';
    hintEl.innerHTML = '<b>Gas</b> \u2192 / D &nbsp;\u00b7&nbsp; <b>Brake</b> \u2190 / A<br>' +
      '<b>Lean back</b> \u2191 / W &nbsp;\u00b7&nbsp; <b>Lean forward</b> \u2193 / S<br>' +
      '<b>R</b> restart &nbsp;\u00b7&nbsp; <b>M</b> sound';
    setOverlay(true);
  }

  function showCrash() {
    badgeEl.textContent = 'TRY AGAIN';
    titleEl.textContent = 'CRASHED!';
    subEl.textContent = 'Keep the bike upright. Lean in the air to match the landing slope.';
    renderStats('');
    btnEl.textContent = 'Retry';
    hintEl.innerHTML = '<b>Enter</b> or <b>R</b> to retry';
    state.overlayVisible = true;
    overlayEl.classList.remove('hidden');
  }

  function showFinish() {
    var lv = LEVELS[state.levelIndex];
    var bestMs = state.best[state.levelIndex];
    var bestStr = bestMs != null ? formatTime(bestMs / 1000) : '--';
    var isLast = state.levelIndex >= LEVELS.length - 1;
    badgeEl.textContent = isLast ? 'ALL LEVELS DONE' : 'LEVEL ' + (state.levelIndex + 1) + ' COMPLETE';
    titleEl.textContent = 'FINISH!';
    subEl.textContent = lv.name;
    renderStats(
      '<div class="row"><span>Your time</span><strong>' + formatTime(state.time) + 's</strong></div>' +
      '<div class="row best"><span>Best time</span><strong>' + bestStr + 's' +
      (state.newBest ? '<span class="tag">NEW BEST</span>' : '') + '</strong></div>'
    );
    btnEl.textContent = isLast ? 'Play Again' : 'Next Level';
    hintEl.innerHTML = '<b>Enter</b> ' + (isLast ? 'restart' : 'next level') + ' &nbsp;\u00b7&nbsp; <b>R</b> retry';
    state.overlayVisible = true;
    overlayEl.classList.remove('hidden');
  }

  function onCrash() {
    state.phase = 'crashed';
    state.crashDelay = 0.55;
    state.overlayVisible = false;
    cam.shake = 9;
    spawnDust(bike.x, terrain.heightAt(bike.x), 16, 330);
    crashSfx();
  }

  function onFinish() {
    state.phase = 'finished';
    var ms = Math.round(state.time * 1000);
    var prev = state.best[state.levelIndex];
    if (prev == null || ms < prev) {
      state.best[state.levelIndex] = ms;
      state.newBest = true;
      saveBest();
    }
    clearInput();
    finishSfx();
    updateHud(true);
    showFinish();
  }

  /* ---------- Fixed-step simulation ---------- */

  function physicsTick(dt) {
    if (!state.started && (input.gas || input.brake)) state.started = true;

    bike.step(dt, input);
    if (state.started) state.time += dt;

    if (bike.landingImpact > 220) {
      if (bike.landingImpact > pendingImpact) pendingImpact = bike.landingImpact;
    }

    if (bike.crashed) {
      onCrash();
    } else if (state.started && bike.x >= terrain.finishX) {
      onFinish();
    }
  }

  function updateEffects(dt) {
    if (state.phase === 'playing' && !bike.crashed && input.gas && bike.rearGrounded) {
      dirtTimer += dt;
      var guard = 0;
      while (dirtTimer > 0.018 && guard++ < 4) {
        dirtTimer -= 0.018;
        spawnSpray();
      }
    } else {
      dirtTimer = 0;
    }

    if (pendingImpact > 0) {
      var gy = terrain.heightAt(bike.x);
      spawnDust(bike.x - 30, gy, 6, pendingImpact * 0.55);
      spawnDust(bike.x + 30, gy, 6, pendingImpact * 0.55);
      cam.shake = Math.min(11, Math.max(cam.shake, pendingImpact / 55));
      pendingImpact = 0;
    }

    updateParticles(dt);
  }

  function update(dt) {
    if (state.phase === 'playing') {
      acc += dt;
      var steps = 0;
      while (acc >= FIXED_DT && steps < 12 && state.phase === 'playing') {
        physicsTick(FIXED_DT);
        acc -= FIXED_DT;
        steps++;
      }
      if (steps >= 12) acc = 0;
      updateEffects(dt);
      updateCamera(dt);
    } else if (state.phase === 'crashed') {
      updateEffects(dt);
      updateCamera(dt);
      if (!state.overlayVisible) {
        state.crashDelay -= dt;
        if (state.crashDelay <= 0) showCrash();
      }
    } else if (state.phase === 'finished') {
      updateEffects(dt);
      updateCamera(dt);
    }
    updateAudio();
    updateHud(false);
  }

  function updateHud(force) {
    var tStr = formatTime(state.phase === 'menu' ? 0 : state.time);
    if (force || tStr !== lastHudTime) {
      lastHudTime = tStr;
      timeEl.textContent = tStr;
    }
    var bestMs = state.best[state.levelIndex];
    var bStr = bestMs != null ? formatTime(bestMs / 1000) : '--';
    if (force || bStr !== lastHudBest) {
      lastHudBest = bStr;
      bestEl.textContent = bStr;
    }
  }

  /* ---------- Drawing ---------- */

  function drawCloud(x, y, s) {
    ctx.beginPath();
    ctx.arc(x, y, 26 * s, 0, TAU);
    ctx.arc(x + 30 * s, y - 10 * s, 32 * s, 0, TAU);
    ctx.arc(x + 66 * s, y, 24 * s, 0, TAU);
    ctx.arc(x + 32 * s, y + 10 * s, 26 * s, 0, TAU);
    ctx.fill();
  }

  function drawRidge(factor, baseY, amp, color, seed) {
    var w = view.w;
    var h = view.h;
    var s = view.scale;
    var step = 22;
    var shift = cam.x * factor * s;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-step, h);
    for (var px = -step; px <= w + step; px += step) {
      var wx = px + shift;
      var n = 0.55 + 0.28 * Math.sin(wx * 0.0041 + seed) + 0.17 * Math.sin(wx * 0.0107 + seed * 2.7);
      ctx.lineTo(px, baseY - amp * n);
    }
    ctx.lineTo(w + step, h);
    ctx.closePath();
    ctx.fill();
  }

  function drawBackground() {
    var w = view.w;
    var h = view.h;
    var s = view.scale;

    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.arc(w * 0.8, h * 0.2, Math.min(w, h) * 0.048, 0, TAU);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.86)';
    var span = w + 700;
    var dy = (cam.y - state.baseCamY) * s * 0.06;
    for (var i = 0; i < clouds.length; i++) {
      var c = clouds[i];
      var cx = mod(c.x - cam.x * 0.10 * s, span) - 250;
      var cy = h * c.y - dy;
      drawCloud(cx, cy, c.s);
    }

    var horizon = h * 0.56 + (cam.y - state.baseCamY) * s * 0.18;
    drawRidge(0.10, horizon - h * 0.10, h * 0.17, '#b7dcea', 1.7);
    drawRidge(0.20, horizon - h * 0.03, h * 0.12, '#8fc0cf', 4.1);
    drawRidge(0.36, horizon + h * 0.035, h * 0.075, '#6aa79c', 7.3);
  }

  function drawTerrain() {
    var s = view.scale;
    var heights = terrain.heights;
    var count = heights.length;
    var step = terrain.step;
    var left = cam.x - 40;
    var right = cam.x + view.w / s + 40;
    var i0 = Math.floor(left / step);
    var i1 = Math.ceil(right / step);
    if (i0 < 0) i0 = 0;
    if (i1 > count - 1) i1 = count - 1;

    var firstX = i0 === 0 ? left : i0 * step;
    var lastX = i1 >= count - 1 ? right : i1 * step;
    var firstY = i0 === 0 ? heights[0] : heights[i0];
    var lastY = i1 >= count - 1 ? heights[count - 1] : heights[i1];
    var bottom = cam.y + view.h / s + 120;

    // Dirt body.
    ctx.beginPath();
    ctx.moveTo(firstX, firstY);
    for (var i = i0 + 1; i <= i1; i++) {
      ctx.lineTo(i * step, heights[i]);
    }
    ctx.lineTo(lastX, lastY);
    ctx.lineTo(lastX, bottom);
    ctx.lineTo(firstX, bottom);
    ctx.closePath();

    var top = cam.y + view.h / s * 0.42;
    var grad = ctx.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, '#a06c3a');
    grad.addColorStop(0.4, '#7f5129');
    grad.addColorStop(1, '#472a13');
    ctx.fillStyle = grad;
    ctx.fill();

    // Grass cap (two strokes: dark base + bright edge).
    ctx.beginPath();
    ctx.moveTo(firstX, firstY);
    for (var j = i0 + 1; j <= i1; j++) {
      ctx.lineTo(j * step, heights[j]);
    }
    ctx.lineTo(lastX, lastY);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#4f9a2e';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = '#84d64c';
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }

  function drawFinish() {
    var x = terrain.finishX;
    var ground = terrain.heightAt(x);
    var poleH = 150;
    var top = ground - poleH;

    ctx.fillStyle = 'rgba(15, 12, 8, 0.25)';
    ctx.beginPath();
    ctx.ellipse(x, ground + 3, 14, 5, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#2a2e36';
    ctx.fillRect(x - 4, top, 8, poleH);

    var fw = 94;
    var fh = 52;
    var cols = 7;
    var rows = 4;
    var cw = fw / cols;
    var ch = fh / rows;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#171a20' : '#f5f7fa';
        ctx.fillRect(x + 4 + c * cw, top + r * ch, cw + 0.5, ch + 0.5);
      }
    }
    ctx.strokeStyle = '#171a20';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 4, top, fw, fh);

    ctx.fillStyle = '#171a20';
    ctx.font = '800 15px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FINISH', x, top - 12);
    ctx.textAlign = 'left';
  }

  function drawParticles() {
    for (var i = 0; i < MAX_PARTICLES; i++) {
      var p = particles[i];
      if (!p.alive) continue;
      var a = p.life / p.max;
      ctx.globalAlpha = a > 1 ? 1 : (a < 0 ? 0 : a);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  function drawWheel(spin) {
    ctx.fillStyle = '#1b1e24';
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#2b303a';
    ctx.beginPath();
    ctx.arc(0, 0, 15.5, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.rotate(spin);
    ctx.strokeStyle = '#c9d1dc';
    ctx.lineWidth = 2.6;
    for (var i = 0; i < 5; i++) {
      var a = i * TAU / 5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 15, Math.sin(a) * 15);
      ctx.stroke();
    }
    ctx.strokeStyle = '#b8c0cc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 15.5, 0, TAU);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ff6a1a';
    ctx.beginPath();
    ctx.arc(0, 0, 4.2, 0, TAU);
    ctx.fill();
  }

  function drawBikeShadow() {
    var gy = terrain.heightAt(bike.x);
    var air = Math.max(0, gy - (bike.y + WHEEL_R));
    var alpha = clamp(0.3 - air / 900, 0.04, 0.3);
    ctx.fillStyle = 'rgba(18, 12, 6, ' + alpha.toFixed(3) + ')';
    ctx.beginPath();
    ctx.ellipse(bike.x, gy + 3, 56, 9, 0, 0, TAU);
    ctx.fill();
  }

  function drawBike() {
    var lean = (input.leanForward ? 1 : 0) - (input.leanBack ? 1 : 0);

    ctx.save();
    ctx.translate(bike.x, bike.y);
    ctx.rotate(bike.angle);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Swingarm.
    ctx.strokeStyle = '#3a414d';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-48, 0);
    ctx.lineTo(-10, -14);
    ctx.stroke();

    // Wheels.
    ctx.save();
    ctx.translate(-48, 0);
    drawWheel(bike.wheelSpin);
    ctx.restore();
    ctx.save();
    ctx.translate(48, 0);
    drawWheel(bike.wheelSpin);
    ctx.restore();

    // Exhaust.
    ctx.strokeStyle = '#c4ccd7';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(2, -17);
    ctx.lineTo(-14, -22);
    ctx.lineTo(-36, -19);
    ctx.stroke();

    // Engine block.
    ctx.fillStyle = '#262b34';
    ctx.beginPath();
    ctx.moveTo(-14, -12);
    ctx.lineTo(12, -12);
    ctx.lineTo(18, -26);
    ctx.lineTo(-2, -34);
    ctx.lineTo(-18, -26);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3d4553';
    ctx.beginPath();
    ctx.moveTo(-8, -16);
    ctx.lineTo(8, -16);
    ctx.lineTo(11, -24);
    ctx.lineTo(-4, -29);
    ctx.lineTo(-12, -24);
    ctx.closePath();
    ctx.fill();

    // Frame (orange).
    ctx.strokeStyle = '#ff6a1a';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(-26, -31);
    ctx.lineTo(0, -16);
    ctx.lineTo(22, -28);
    ctx.lineTo(34, -44);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-26, -31);
    ctx.lineTo(2, -36);
    ctx.stroke();

    // Tank / fairing.
    ctx.fillStyle = '#ff6a1a';
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.lineTo(20, -42);
    ctx.lineTo(29, -30);
    ctx.lineTo(6, -24);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd23f';
    ctx.beginPath();
    ctx.moveTo(6, -33);
    ctx.lineTo(18, -36);
    ctx.lineTo(20, -31);
    ctx.lineTo(8, -28);
    ctx.closePath();
    ctx.fill();

    // Seat.
    ctx.fillStyle = '#1a1d23';
    ctx.beginPath();
    ctx.moveTo(-38, -34);
    ctx.lineTo(-8, -41);
    ctx.lineTo(1, -36);
    ctx.lineTo(-30, -30);
    ctx.closePath();
    ctx.fill();

    // Fork and handlebar.
    ctx.strokeStyle = '#aeb7c4';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(34, -44);
    ctx.lineTo(48, 0);
    ctx.stroke();
    ctx.strokeStyle = '#2a2f39';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(29, -48);
    ctx.lineTo(40, -43);
    ctx.stroke();

    // Front fender.
    ctx.strokeStyle = '#ff6a1a';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(48, 0, 30, -2.5, -0.72);
    ctx.stroke();

    // Rider (rotates a little with lean input).
    ctx.save();
    ctx.translate(-16, -38);
    ctx.rotate(lean * 0.11);
    ctx.translate(16, 38);

    // Leg.
    ctx.strokeStyle = '#2c3545';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(-14, -36);
    ctx.lineTo(2, -25);
    ctx.lineTo(-5, -12);
    ctx.stroke();

    // Torso.
    ctx.strokeStyle = '#15a796';
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(-14, -38);
    ctx.lineTo(2, -56);
    ctx.stroke();

    // Arm.
    ctx.strokeStyle = '#12927f';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(2, -55);
    ctx.lineTo(16, -46);
    ctx.lineTo(30, -43);
    ctx.stroke();
    ctx.fillStyle = '#1f2530';
    ctx.beginPath();
    ctx.arc(31, -43, 3.4, 0, TAU);
    ctx.fill();

    // Helmet.
    ctx.fillStyle = '#ff5a36';
    ctx.beginPath();
    ctx.arc(8, -62, 11, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(8, -62, 7.4, -2.6, -0.75);
    ctx.stroke();
    ctx.fillStyle = '#1a2430';
    ctx.beginPath();
    ctx.ellipse(15, -62.5, 5.2, 3.4, 0, 0, TAU);
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  function render() {
    var dpr = view.dpr;
    var s = view.scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawBackground();

    var shx = 0;
    var shy = 0;
    if (cam.shake > 0.2) {
      shx = (Math.random() - 0.5) * cam.shake / s;
      shy = (Math.random() - 0.5) * cam.shake / s;
    }

    ctx.save();
    ctx.scale(s, s);
    ctx.translate(-cam.x + shx, -cam.y + shy);
    drawTerrain();
    drawFinish();
    drawParticles();
    drawBikeShadow();
    drawBike();
    ctx.restore();
  }

  /* ---------- Main loop ---------- */

  var lastFrame = 0;

  function frame(now) {
    window.requestAnimationFrame(frame);
    if (!lastFrame) lastFrame = now;
    var dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;
    update(dt);
    render();
  }

  /* ---------- Input wiring ---------- */

  var keyMap = {
    ArrowRight: 'gas', KeyD: 'gas', Space: 'gas',
    ArrowLeft: 'brake', KeyA: 'brake',
    ArrowUp: 'leanBack', KeyW: 'leanBack',
    ArrowDown: 'leanForward', KeyS: 'leanForward'
  };

  function onKeyDown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var action = keyMap[e.code];
    if (action) {
      e.preventDefault();
      if (state.phase === 'menu' && state.overlayVisible) primaryAction();
      input[action] = true;
      return;
    }
    if (e.code === 'Enter') {
      if (state.phase !== 'playing') {
        e.preventDefault();
        primaryAction();
      }
    } else if (e.code === 'KeyR') {
      if (state.phase === 'playing' || state.phase === 'crashed' || state.phase === 'finished') {
        retry();
      }
    } else if (e.code === 'KeyM') {
      toggleMute();
    }
  }

  function onKeyUp(e) {
    var action = keyMap[e.code];
    if (action) input[action] = false;
  }

  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearInput();
  });

  Array.prototype.forEach.call(touchBtns, function (btn) {
    var action = btn.getAttribute('data-action');
    function press(e) {
      e.preventDefault();
      if (state.phase === 'menu' && state.overlayVisible) primaryAction();
      input[action] = true;
      btn.classList.add('active');
      if (btn.setPointerCapture && e.pointerId != null) {
        try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
    }
    function release() {
      input[action] = false;
      btn.classList.remove('active');
    }
    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  });

  btnEl.addEventListener('click', primaryAction);

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);

  /* ---------- Boot ---------- */

  resize();
  loadLevel(0);
  state.phase = 'menu';
  lastHudTime = '';
  lastHudBest = '';
  updateHud(true);
  showMenu();
  window.requestAnimationFrame(frame);

  // Small debug surface for tests and tuning.
  window.VaultGame = {
    state: state,
    getBike: function () { return bike; },
    getTerrain: function () { return terrain; },
    getInput: function () { return input; },
    getCamera: function () { return cam; },
    getView: function () { return view; },
    primaryAction: primaryAction
  };
})();
