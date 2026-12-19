// First-person renderer and input. Placeholder shapes drawn in code; no art or sound yet.
(function () {
  'use strict';
  const { createSession, STEP_ANIM_MS, FAIL_FLASH_MS } = window.Engine;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const params = new URLSearchParams(location.search);

  let W = 0, H = 0;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ---- Camera: straight down onto the floor (no perspective), following the player ----
  const SEE_AHEAD = 3;          // rows visible beyond the player's own tile
  const HUD_H = 72;             // top band kept clear for the progress bar and Row / Attempt text
  const BELOW = 0.8;            // the player's tile centre sits this many tiles above the bottom edge
  let T = 0, PY = 0, CUT_Y = 0; // tile size in px, player tile centre y, sharp far edge y
  function layout() {
    T = Math.min((H - HUD_H) / (SEE_AHEAD + 0.5 + BELOW), W * 0.28);
    PY = H - BELOW * T;
    CUT_Y = PY - (SEE_AHEAD + 0.5) * T;
  }
  let camX = 0, camZ = 0;
  const sx = (x) => W / 2 + (x - camX) * T;   // x across the floor
  const sy = (z) => PY - (z - camZ) * T;      // z along the route, ahead is up the screen

  let S = null, clock = 0, last = 0;
  const colX = (c) => c - (S.level.data.cols - 1) / 2;
  const ease = (t) => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);

  // World-space rectangle on the floor.
  function rect(x0, z0, x1, z1, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(sx(x0), sy(z1), (x1 - x0) * T, (z1 - z0) * T);
  }
  // Sharp cutoff: nothing in the world is drawn beyond the last visible row.
  function clipToView() { ctx.save(); ctx.beginPath(); ctx.rect(0, CUT_Y, W, H - CUT_Y); ctx.clip(); }

  function updateCamera() {
    const L = S.level;
    let z = L.row, x = colX(L.col);
    if (L.lastStep) {
      const t = ease((clock - L.lastStep.at) / STEP_ANIM_MS);
      z = L.lastStep.fromRow + (L.row - L.lastStep.fromRow) * t;
      x = colX(L.lastStep.fromCol) + (colX(L.col) - colX(L.lastStep.fromCol)) * t;
    }
    if (S.state === 'fail' && S.fail.cause === 'timer') z += 0.5 * ease((clock - S.fail.at) / 150); // lurch
    // Centre the grid when it fits the window; otherwise follow the player, stopping 0.2 tile past the grid edge.
    const lim = Math.max(0, L.data.cols / 2 + 0.2 - W / (2 * T));
    camZ = z; camX = Math.max(-lim, Math.min(lim, x));
  }

  // ---- World ----
  const visibleRows = (d) => [Math.max(0, Math.floor(camZ) - 2), Math.min(d.rows - 1, Math.ceil(camZ) + SEE_AHEAD + 1)];
  const reachSet = (L) => new Set(S.state === 'play' ? L.reachable().map(t => t.row * 100 + t.col) : []);

  function drawStation() {
    const L = S.level, d = L.data, half = d.cols / 2;
    ctx.fillStyle = '#0d0e12'; ctx.fillRect(0, 0, W, H);              // flat dark beyond the cut
    clipToView();
    ctx.fillStyle = '#2b2f38'; ctx.fillRect(0, CUT_Y, W, H - CUT_Y);    // platform beside the grid
    rect(-half, -0.5, half, d.rows - 0.5, '#15171c');                  // grout: "the line" between tiles
    const reach = reachSet(L), [rFrom, rTo] = visibleRows(d), g = 0.05;
    for (let r = rFrom; r <= rTo; r++) {
      for (let c = 0; c < d.cols; c++) {
        const x = colX(c);
        let fill = (r + c) % 2 ? '#8b8f97' : '#81858d';
        if (r === d.goalRow) fill = '#c9a72c';            // platform edge / train doors
        if (reach.has(r * 100 + c)) fill = '#f1ead2';
        rect(x - 0.5 + g, r - 0.5 + g, x + 0.5 - g, r + 0.5 - g, fill);
        if (r === d.goalRow) rect(x - 0.5 + g, r + 0.3, x + 0.5 - g, r + 0.5 - g, '#f2d23d');
      }
    }
    drawTrain(d);
    ctx.restore();
  }

  // Letters lie flat and upright on the tiles; drawn after passengers so nobody hides one.
  function drawLetters() {
    const L = S.level, d = L.data, reach = reachSet(L), [rFrom, rTo] = visibleRows(d);
    clipToView();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.font = `bold ${Math.round(T * 0.62)}px -apple-system, Helvetica, Arial, sans-serif`;
    for (let r = rFrom; r <= rTo; r++) {
      for (let c = 0; c < d.cols; c++) {
        const ahead = r - L.row, isReach = reach.has(r * 100 + c);
        const inCone = ahead >= 2 && ahead <= 3 && Math.abs(c - L.col) <= ahead;
        if (!isReach && !inCone) continue;
        const x = sx(colX(c)), y = sy(r) + T * 0.03;
        if (isReach) {
          ctx.lineWidth = T * 0.06; ctx.strokeStyle = '#f1ead2';     // keeps it readable over a passenger
          ctx.strokeText(d.tiles[r][c], x, y);
          ctx.fillStyle = '#111';
        } else {
          ctx.globalAlpha = 0.35; ctx.fillStyle = '#e8e8e8';
        }
        ctx.fillText(d.tiles[r][c], x, y);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  // Seen from above: the roof of the train waiting past the goal row.
  function drawTrain(d) {
    const z0 = d.goalRow + 0.6, half = d.cols / 2 + 3;
    rect(-half, z0, half, z0 + 2.6, '#1f5fa8');
    rect(-half, z0 + 1.2, half, z0 + 1.38, '#e44');
    for (let c = 0; c < d.cols; c += 2) rect(colX(c) - 0.4, z0, colX(c) + 0.4, z0 + 0.14, '#cfd8e3'); // doors
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(T * 0.32)}px -apple-system, Helvetica, sans-serif`;
    ctx.fillText('TRAIN', sx(0), sy(z0 + 0.7));
  }

  const COATS = ['#b5482f', '#3f7a4a', '#6d4c9c', '#2f6f8f', '#9c7a2e', '#8f3f6a', '#4d5a6b', '#a3622d', '#3d8a85', '#7a2f2f'];
  function drawPassengers() {
    const L = S.level;
    const t = S.state === 'play' ? ease((clock - L.tickStart) / L.tickMs) : 0;
    clipToView();
    // Telegraph: footprints on each committed next tile.
    ctx.fillStyle = 'rgba(200,40,40,0.45)';
    for (const p of L.passengers) {
      if (p.nextRow === p.row && p.nextCol === p.col) continue;
      for (const dx of [-0.12, 0.12]) {
        ctx.beginPath(); ctx.ellipse(sx(colX(p.nextCol) + dx), sy(p.nextRow), T * 0.07, T * 0.11, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Head and shoulders from above.
    L.passengers.forEach((p, i) => {
      const x = sx(colX(p.col + (p.nextCol - p.col) * t)), y = sy(p.row + (p.nextRow - p.row) * t);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(x + T * 0.04, y + T * 0.05, T * 0.3, T * 0.18, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COATS[i % COATS.length];
      ctx.beginPath(); ctx.ellipse(x, y, T * 0.27, T * 0.14, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3b2b22';
      ctx.beginPath(); ctx.arc(x, y, T * 0.11, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  }

  // ---- The player's shoes, seen from above on the player's own tile ----
  function shoe(cx, cy, w, len, lift) {
    const s = 1 + lift * 0.18;                                          // a lifted foot is nearer the eye
    const sw = w * s, sl = len * s;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';                                 // shadow, falls away as the foot lifts
    ctx.beginPath(); ctx.ellipse(lift * T * 0.05, lift * T * 0.07, w * 0.6, len * 0.55, 0, 0, Math.PI * 2); ctx.fill();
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
    const w = T * 0.2, len = T * 0.46;
    shoe(W / 2 - w * 0.8, PY, w, len, liftL);
    shoe(W / 2 + w * 0.8, PY, w, len, liftR);
  }

  // ---- HUD ----
  function drawHUD() {
    const L = S.level, d = L.data;
    // Progress bar: current row / goal row.
    const bw = Math.min(W * 0.6, 640), bx = (W - bw) / 2, by = 18;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; roundRect(bx - 4, by - 4, bw + 8, 20, 10); ctx.fill();
    const pw = bw * S.progress();                                   // empty at 0%
    if (pw > 0) { ctx.fillStyle = '#4cd964'; roundRect(bx, by, pw, 12, Math.min(6, pw / 2)); ctx.fill(); }
    ctx.fillStyle = '#fff'; ctx.font = '600 14px -apple-system, Helvetica, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`Level ${S.index + 1}/${S.levels.length}: ${d.name}`, 16, by + 30);
    ctx.textAlign = 'right';
    ctx.fillText(`Row ${L.row} / ${d.goalRow}   Attempt ${S.attempts}`, W - 16, by + 30);

    // Step timer: thin bar under the shoes.
    const frac = S.timeLeft(clock) / (d.stepTimerSec * 1000);
    const tw = Math.min(W * 0.3, 320), tx = (W - tw) / 2, ty = H - 10;
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(tx, ty, tw, 5);
    ctx.fillStyle = L.deadline === null ? 'rgba(255,255,255,0.5)' : frac > 0.35 ? '#ffd23f' : '#ff4d4d';
    ctx.fillRect(tx + tw * (1 - frac) / 2, ty, tw * frac, 5);

    if (S.state === 'play' && L.deadline === null && L.steps === 0) {
      banner('Press the letter on a lit tile to step', 'The step timer starts on your first key.  Esc pause · R restart', 0.27);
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
    drawPassengers();
    drawLetters();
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
