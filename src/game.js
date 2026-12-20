// First-person renderer and input. Placeholder shapes drawn in code; no art or sound yet.
(function () {
  'use strict';
  const { createSession, STEP_ANIM_MS, FAIL_FLASH_MS } = window.Engine;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const params = new URLSearchParams(location.search);

  let W = 0, H = 0, dpr = 1;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- Camera: first person, eye 1.60 m over the player's cell, pitched 55 deg down (view-spec.md) ----
  const CELL = 0.6, TILE = 0.15, EYE = 1.6, PITCH = 55 * Math.PI / 180, VFOV = 60 * Math.PI / 180;
  const MIN_HFOV = 70 * Math.PI / 180;   // tall windows: keep the three row +1 letters on screen
  const FAR = 5.5 * CELL;                // far edge of row +5; nothing beyond is drawn
  const FOG0 = 3.5 * CELL;               // fog starts at the near edge of row +4
  const COS = Math.cos(PITCH), SIN = Math.sin(PITCH);
  const BG = [13, 14, 18];
  let f = 0, camX = 0, camZ = 0, eyeY = EYE;
  function layout() { f = Math.min((H / 2) / Math.tan(VFOV / 2), (W / 2) / Math.tan(MIN_HFOV / 2)); }
  function P(x, y, z) {
    const dx = x - camX, dy = y - eyeY, dz = z - camZ;
    const zc = dz * COS - dy * SIN, yc = dz * SIN + dy * COS;
    return [W / 2 + f * dx / zc, H / 2 - f * yc / zc];
  }

  let S = null, clock = 0, last = 0;
  const colX = (c) => (c - (S.level.data.cols - 1) / 2) * CELL;
  const clamp01 = (t) => t < 0 ? 0 : t > 1 ? 1 : t;
  const ease = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
  const easeOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);

  const fog = (z) => 0.5 * clamp01((z - camZ - FOG0) / (FAR - FOG0));
  const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function tint(h, k, a) {
    const c = hex(h).map((v, i) => Math.round(v + (BG[i] - v) * k));
    return a === undefined ? `rgb(${c})` : `rgba(${c},${a})`;
  }

  function poly(pts, fill) {
    ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath(); ctx.fill();
  }
  const floorQuad = (x0, z0, x1, z1, fill) => poly([P(x0, 0, z0), P(x1, 0, z0), P(x1, 0, z1), P(x0, 0, z1)], fill);
  function line(a, b, stroke, w) {
    ctx.strokeStyle = stroke; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  function clipToFloor() { ctx.save(); ctx.beginPath(); const y = P(camX, 0, camZ + FAR)[1]; ctx.rect(0, y, W, H - y); ctx.clip(); }

  function updateCamera() {
    const L = S.level;
    let r = L.row, x = colX(L.col), bob = 0;
    if (L.lastStep) {
      const p = (clock - L.lastStep.at) / STEP_ANIM_MS, t = easeOut(p);
      r = L.lastStep.fromRow + (L.row - L.lastStep.fromRow) * t;
      x = colX(L.lastStep.fromCol) + (colX(L.col) - colX(L.lastStep.fromCol)) * t;
      if (p >= 0 && p < 1) bob = 0.015 * (1 - Math.cos(2 * Math.PI * p));
    }
    if (S.state === 'fail' && S.fail.cause === 'timer') r += 0.5 * ease((clock - S.fail.at) / 150); // lurch
    camZ = r * CELL; camX = x; eyeY = EYE + bob;
  }

  // ---- World ----
  const reachSet = (L) => new Set(S.state === 'play' ? L.reachable().map(t => t.row * 100 + t.col) : []);
  const rowRange = () => [Math.floor(camZ / CELL) - 1, Math.ceil((camZ + FAR) / CELL)];

  function drawStation() {
    const L = S.level, d = L.data, half = d.cols * CELL / 2, [rFrom, rTo] = rowRange();
    ctx.fillStyle = tint('#0d0e12', 0); ctx.fillRect(0, 0, W, H);
    clipToFloor();
    for (let r = rFrom; r <= rTo; r++) {
      const z0 = (r - 0.5) * CELL, z1 = (r + 0.5) * CELL, k = fog(r * CELL);
      for (let j = 0; j < 4; j++) floorQuad(-40, z0 + j * TILE, 40, z0 + (j + 1) * TILE, tint('#2b2f38', fog(z0 + (j + 0.5) * TILE))); // platform beside the grid: flat, never tiles
      if (r < 0 || r >= d.rows) continue;
      const goal = r === d.goalRow;
      for (let c = 0; c < d.cols; c++) {
        const x0 = colX(c) - CELL / 2;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
          const base = goal ? ((i + j) % 2 ? '#b8982a' : '#ae8f27') : ((i + j) % 2 ? '#62666e' : '#5a5e66');
          floorQuad(x0 + i * TILE, z0 + j * TILE, x0 + (i + 1) * TILE, z0 + (j + 1) * TILE, tint(base, fog(z0 + (j + 0.5) * TILE)));
        }
      }
      if (goal) floorQuad(-half, z1 - 0.12, half, z1, tint('#f2d23d', k));   // platform edge
      const seam = tint('#2a2c31', k), grout = tint('#15171c', k);
      for (let j = 1; j < 4; j++) line(P(-half, 0, z0 + j * TILE), P(half, 0, z0 + j * TILE), seam, 1);
      for (let c = 0; c < d.cols; c++) for (let i = 1; i < 4; i++) {
        const x = colX(c) - CELL / 2 + i * TILE;
        line(P(x, 0, z0), P(x, 0, z1), seam, 1);
      }
      for (let c = 0; c <= d.cols; c++) line(P(-half + c * CELL, 0, z0), P(-half + c * CELL, 0, z1), grout, 2); // "the line" between cells
      line(P(-half, 0, z0), P(half, 0, z0), grout, 2);
    }
    ctx.restore();
  }

  // Train doors as a flat band standing at the far edge of the goal row, once it is within 4 rows.
  function drawTrain() {
    const L = S.level, d = L.data;
    if (L.row < d.goalRow - 4) return;
    const z = (d.goalRow + 0.5) * CELL + 0.25, k = fog(z), half = 40;
    const top = Math.min(4, eyeY + 0.9 * (z - camZ) * COS / SIN);   // stays in front of the eye; still above the screen top
    const wall = (y0, y1, fill, x0 = -half, x1 = half) => poly([P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], fill);
    wall(0.05, top, tint('#1f5fa8', k));
    wall(0.05, 0.2, tint('#15171c', k));
    for (let c = 0; c < d.cols; c += 2) wall(0.2, top, tint('#cfd8e3', k), colX(c) - 0.4, colX(c) + 0.4);
    wall(0.85, 0.95, tint('#e44444', k));
  }

  function footprint(x, z, fill) {
    for (const dx of [-0.09, 0.09]) floorQuad(x + dx - 0.045, z - 0.13, x + dx + 0.045, z + 0.13, fill);
  }

  // Letters are painted flat on the floor, upright, with the projection taken at the cell centre.
  function drawLetters() {
    const L = S.level, d = L.data, reach = reachSet(L);
    for (let r = L.row + 1; r <= L.row + 3 && r < d.rows; r++) {
      for (let c = 0; c < d.cols; c++) {
        const ahead = r - L.row, isReach = reach.has(r * 100 + c);
        if (!isReach && !(ahead >= 2 && Math.abs(c - L.col) <= ahead)) continue;
        const x = colX(c), z = r * CELL;
        if (isReach) {
          const g = 0.03, pts = [P(x - CELL / 2 + g, 0, z - CELL / 2 + g), P(x + CELL / 2 - g, 0, z - CELL / 2 + g),
            P(x + CELL / 2 - g, 0, z + CELL / 2 - g), P(x - CELL / 2 + g, 0, z + CELL / 2 - g)];
          ctx.strokeStyle = '#ffd84a'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
          ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke();
        }
        const o = P(x, 0, z), u = P(x + 0.001, 0, z), v = P(x, 0, z + 0.001);   // 1 unit = 1 mm
        ctx.setTransform(dpr * (u[0] - o[0]), dpr * (u[1] - o[1]), dpr * (o[0] - v[0]), dpr * (o[1] - v[1]), dpr * o[0], dpr * o[1]);
        ctx.font = 'bold 400px Helvetica, Arial, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        if (isReach) {
          ctx.lineWidth = 28; ctx.strokeStyle = '#111'; ctx.strokeText(d.tiles[r][c], 0, 20);
          ctx.fillStyle = '#fff6d6';
        } else {
          ctx.globalAlpha = 0.4; ctx.fillStyle = '#f0f0f0';
        }
        ctx.fillText(d.tiles[r][c], 0, 20);
        ctx.globalAlpha = 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
  }

  const TROUSERS = ['#b5482f', '#3f7a4a', '#6d4c9c', '#2f6f8f', '#9c7a2e', '#8f3f6a', '#4d5a6b', '#a3622d', '#3d8a85', '#7a2f2f'];
  const SHOES = ['#1d1d1f', '#4a3326', '#e6e6e6', '#2c3440'];
  const passengerT = (L) => S.state === 'play' ? ease((clock - L.tickStart) / L.tickMs) : 0;

  function drawFootprints() {
    const L = S.level;
    clipToFloor();
    for (const p of L.passengers) {
      if ((p.nextRow === p.row && p.nextCol === p.col) || p.nextRow > L.row + 3 || p.nextRow < L.row) continue;
      footprint(colX(p.nextCol), p.nextRow * CELL, `rgba(220,40,40,${0.5 * (1 - fog(p.nextRow * CELL))})`);
    }
    ctx.restore();
  }

  // Hip down only: shoes and legs to 0.90 m, fading out over the next 0.15 m. Rows +1..+5 only.
  function drawPassengers() {
    const L = S.level, t = passengerT(L);
    const list = L.passengers.map((p, i) => {
      const moving = p.nextRow !== p.row || p.nextCol !== p.col;
      return { i, moving, x: colX(p.col + (p.nextCol - p.col) * t), z: (p.row + (p.nextRow - p.row) * t) * CELL };
    }).filter(q => q.z - camZ >= 0.5 * CELL && q.z - camZ <= FAR).sort((a, b) => b.z - a.z);
    for (const q of list) {
      const k = fog(q.z), stride = q.moving ? 0.1 * Math.sin(t * Math.PI) : 0;
      const legs = [[q.x - 0.09, q.z + stride], [q.x + 0.09, q.z - stride]].sort((a, b) => b[1] - a[1]);
      for (const [x, z] of legs) {
        floorQuad(x - 0.05, z - 0.18, x + 0.05, z + 0.1, tint(SHOES[q.i % SHOES.length], k));
        const w = 0.065, col = TROUSERS[q.i % TROUSERS.length];
        poly([P(x - w, 0.04, z), P(x + w, 0.04, z), P(x + w, 0.9, z), P(x - w, 0.9, z)], tint(col, k));
        const a = P(x, 0.9, z), b = P(x, 1.05, z), g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
        g.addColorStop(0, tint(col, k, 1)); g.addColorStop(1, tint(col, k, 0));
        poly([P(x - w, 0.9, z), P(x + w, 0.9, z), P(x + w, 1.05, z), P(x - w, 1.05, z)], g);
      }
    }
  }

  // ---- The player's shoes: fixed at the bottom centre, about 12% of the screen height ----
  function shoe(cx, cy, w, len, lift) {
    const s = 1 + lift * 0.18;                                          // a lifted foot is nearer the eye
    const sw = w * s, sl = len * s;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';                                 // shadow, falls away as the foot lifts
    ctx.beginPath(); ctx.ellipse(lift * len * 0.1, lift * len * 0.15, w * 0.6, len * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f4f4f4';                                          // sole
    roundRect(-sw / 2, -sl / 2, sw, sl, sw * 0.5); ctx.fill();
    ctx.fillStyle = '#c0392b';                                          // upper
    roundRect(-sw / 2 + sw * 0.1, -sl / 2 + sw * 0.1, sw * 0.8, sl - sw * 0.2, sw * 0.4); ctx.fill();
    ctx.fillStyle = '#ededed';                                          // toe cap
    ctx.beginPath(); ctx.ellipse(0, -sl / 2 + sw * 0.34, sw * 0.32, sw * 0.24, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, sw * 0.05); // laces
    for (let k = 0; k < 4; k++) {
      const ly = -sl * 0.1 + k * sl * 0.09;
      ctx.beginPath(); ctx.moveTo(-sw * 0.18, ly); ctx.lineTo(sw * 0.18, ly); ctx.stroke();
    }
    ctx.restore();
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  const SHOE_H = 0.12, SHOE_BOTTOM = 0.01;   // fractions of the screen height
  function drawShoes() {
    const L = S.level;
    let liftL = 0, liftR = 0;
    if (L.lastStep) {
      const p = (clock - L.lastStep.at) / STEP_ANIM_MS;
      if (p >= 0 && p < 1) {
        const lift = Math.sin(p * Math.PI);
        if (L.lastStep.foot === 'left') liftL = lift; else liftR = lift;
      }
    }
    if (S.state === 'fail' && S.fail.cause === 'timer') liftL = liftR = 0.3 * Math.sin(Math.min(1, (clock - S.fail.at) / 200) * Math.PI);
    const m = SHOE_H * H / 0.30, len = 0.30 * m, w = 0.10 * m, cy = H * (1 - SHOE_BOTTOM) - len / 2;
    shoe(W / 2 - 0.14 * m, cy, w, len, liftL);
    shoe(W / 2 + 0.14 * m, cy, w, len, liftR);
  }

  // ---- HUD ----
  function drawHUD() {
    const L = S.level, d = L.data;
    // Progress bar: thin, full width along the top edge; fill = current row / goal row.
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, 6);
    const pw = W * S.progress();                                    // empty at 0%
    if (pw > 0) { ctx.fillStyle = '#4cd964'; ctx.fillRect(0, 0, pw, 6); }

    // Step timer: thin bar just above the shoes, hidden until the first key, red in the last 0.5 s.
    if (L.deadline !== null) {
      const left = S.timeLeft(clock), frac = left / (d.stepTimerSec * 1000);
      const tw = Math.min(W * 0.3, 320), tx = (W - tw) / 2, ty = H * (1 - SHOE_BOTTOM - SHOE_H * 1.12) - 8; // clear of a lifted foot
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(tx, ty, tw, 5);
      ctx.fillStyle = left > 500 ? '#ffd23f' : '#ff4d4d';
      ctx.fillRect(tx + tw * (1 - frac) / 2, ty, tw * frac, 5);
    }

    if (S.state === 'play' && L.deadline === null && L.steps === 0) {
      banner('Press the letter on a lit tile to step', `${d.name} · The step timer starts on your first key.  Esc pause · R restart`, 0.27);
    }
    if (S.state === 'fail') {
      const a = 1 - (clock - S.fail.at) / FAIL_FLASH_MS;
      ctx.fillStyle = `rgba(220,30,30,${0.45 * Math.max(0, a)})`; ctx.fillRect(0, 0, W, H);
      banner({ wrong_key: 'WRONG KEY', collision: 'COLLISION', line: 'ON THE LINE' }[S.fail.reason], '', 0.42);
    }
    if (S.state === 'win') {
      ctx.fillStyle = 'rgba(40,160,80,0.35)'; ctx.fillRect(0, 0, W, H);
      banner('BOARDED!', S.index + 1 < S.levels.length ? 'Next platform...' : '', 0.42);
    }
    if (S.state === 'end') {
      ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(0, 0, W, H);
      banner('All platforms cleared', `Fails along the way: ${S.totalFails}.  Press Enter to play again`, 0.45);
    }
    if (S.paused) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, 0, W, H);
      banner('PAUSED', S.pausedByBlur ? 'Click back into the window to resume · R restart level' : 'Esc resume · R restart level', 0.45);
    }
  }
  // Text sized from the window height, shrunk to fit 92% of the width (tall, narrow windows).
  let widestBanner = 0;   // widest banner line drawn this frame, read by the self-test
  function fitFont(text, weight, size) {
    ctx.font = `${weight} ${Math.round(size)}px -apple-system, Helvetica, sans-serif`;
    const w = ctx.measureText(text).width;
    if (w > W * 0.92) {
      size *= (W * 0.92) / w;
      ctx.font = `${weight} ${Math.floor(size)}px -apple-system, Helvetica, sans-serif`;
    }
    widestBanner = Math.max(widestBanner, ctx.measureText(text).width);
    return size;
  }
  function banner(title, sub, yf) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const ts = fitFont(title, 800, H * 0.07);
    ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.strokeText(title, W / 2, H * yf); ctx.fillStyle = '#fff'; ctx.fillText(title, W / 2, H * yf);
    if (sub) {
      const y = H * yf + Math.max(ts * 0.6, H * 0.035) + H * 0.02;
      fitFont(sub, 500, H * 0.024);
      ctx.lineWidth = 4; ctx.strokeText(sub, W / 2, y); ctx.fillText(sub, W / 2, y);
    }
  }

  // ---- Input ----
  // Key mapping, pause and restart rules live in the engine (Engine.keyLetter, S.key).
  window.addEventListener('keydown', (e) => {
    if (!S || e.metaKey || e.ctrlKey) return;
    S.key({ key: e.key, code: e.code, repeat: e.repeat }, clock);
  });
  window.addEventListener('blur', () => { if (S) S.blur(); });
  window.addEventListener('focus', () => { if (S) S.focus(); });

  // ---- Loop ----
  function frame(now) {
    const dt = Math.min(100, now - last); last = now;
    if (!S.paused) clock += dt;
    S.update(clock);
    S.events.length = 0; // no sound yet; events are the hook for Beeper's sound.js
    layout();
    updateCamera();
    drawStation();
    drawTrain();
    drawFootprints();
    drawLetters();
    drawPassengers();
    drawShoes();
    widestBanner = 0;
    drawHUD();
    requestAnimationFrame(frame);
  }

  window.station.levels().then(({ levels }) => {
    const seed = params.get('seed');
    S = createSession(levels, { passengerSeed: seed !== null && seed !== '' ? Number(seed) : null });
    const start = Number(params.get('level') || 1) - 1;
    if (start > 0 && start < levels.length) { S.index = start; S.restart(0); S.attempts = 1; }
    last = performance.now();
    requestAnimationFrame(frame);
  });

  // Read-only hooks for the self-test and QA.
  window.__station = {
    state: () => S && {
      state: S.state, index: S.index, row: S.level.row, col: S.level.col, attempts: S.attempts,
      totalFails: S.totalFails, fail: S.fail && S.fail.reason, paused: S.paused, progress: S.progress(),
      timerStarted: S.level.deadline !== null, clock,
      width: W, height: H, widestBanner,
    },
    // Letter an autoplayer would press now (free reachable tile nearest the reference route), or null.
    autoKey: () => {
      if (!S || S.paused || S.state !== 'play') return null;
      const L = S.level;
      if (L.lastStep && clock - L.lastStep.at < 300) return null;
      const free = L.reachable().filter(t => !L.blocked(t.row, t.col));
      if (!free.length) return null;
      const ref = L.data.referenceRoute[L.row + 1];
      free.sort((a, b) => Math.abs(a.col - ref) - Math.abs(b.col - ref));
      return free[0].key;
    },
  };
})();
