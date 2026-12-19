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

  // ---- Camera: pinhole looking along the route, eye above the floor ----
  const CAM_H = 1.6;     // eye height in tiles
  const Z0 = 0.9;        // eye sits this far behind the centre of the player's tile
  const NEAR = 0.35;
  let camX = 0, camZ = 0;
  const SEE_AHEAD = 3;                       // rows of floor visible beyond the player's own tile
  const CUT_D = SEE_AHEAD + 0.5 + Z0;        // camera distance of the sharp far edge
  const F = () => Math.min(H * 0.8, W * 0.45);   // width-limited so the three lit tiles stay inside narrow windows
  const CUT_Y = () => H * 0.14;              // screen row of the far edge
  const HY = () => CUT_Y() - CAM_H * F() / CUT_D;   // horizon, pitched above the top of the screen
  function project(x, z, h) {
    const d = Math.max(NEAR, z - camZ + Z0);
    return { x: W / 2 + (x - camX) * F() / d, y: HY() + (CAM_H - (h || 0)) * F() / d, s: F() / d };
  }

  let S = null, clock = 0, last = 0;
  const colX = (c) => c - (S.level.data.cols - 1) / 2;
  const ease = (t) => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);

  function quad(x0, z0, x1, z1, fill) {
    const a = project(x0, z0), b = project(x1, z0), c = project(x1, z1), d = project(x0, z1);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }

  function updateCamera() {
    const L = S.level;
    let z = L.row, x = colX(L.col);
    if (L.lastStep) {
      const t = ease((clock - L.lastStep.at) / STEP_ANIM_MS);
      z = L.lastStep.fromRow + (L.row - L.lastStep.fromRow) * t;
      x = colX(L.lastStep.fromCol) + (colX(L.col) - colX(L.lastStep.fromCol)) * t;
    }
    if (S.state === 'fail' && S.fail.cause === 'timer') z += 0.5 * ease((clock - S.fail.at) / 150); // lurch
    camZ = z; camX = x;
  }

  // ---- World ----
  function drawStation() {
    const L = S.level, d = L.data;
    ctx.fillStyle = '#0d0e12'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, CUT_Y(), W, H); ctx.clip();   // sharp cutoff: nothing drawn beyond the last visible row
    ctx.fillStyle = '#15171c'; ctx.fillRect(0, 0, W, H); // grout: "the line" between tiles

    const half = d.cols / 2, zFar = camZ + SEE_AHEAD + 1;
    // Side walls/platform edges beyond the grid.
    quad(-half - 6, camZ - 1, -half, zFar, '#2b2f38');
    quad(half, camZ - 1, half + 6, zFar, '#2b2f38');

    const reach = new Map(L.reachable().map(t => [t.row * 100 + t.col, t]));
    const rFrom = Math.max(0, Math.floor(camZ) - 1), rTo = Math.min(d.rows - 1, Math.ceil(camZ) + SEE_AHEAD + 1);
    for (let r = rTo; r >= rFrom; r--) {
      for (let c = 0; c < d.cols; c++) {
        const x = colX(c), g = 0.05;
        const isReach = S.state === 'play' && reach.has(r * 100 + c);
        const ahead = r - L.row;
        const inCone = ahead >= 2 && ahead <= 3 && Math.abs(c - L.col) <= ahead;
        let fill = (r + c) % 2 ? '#8b8f97' : '#81858d';
        if (r === d.goalRow) fill = '#c9a72c';            // platform edge / train doors
        if (isReach) fill = '#f1ead2';
        quad(x - 0.5 + g, r - 0.5 + g, x + 0.5 - g, r + 0.5 - g, fill);
        if (r === d.goalRow) quad(x - 0.5 + g, r + 0.3, x + 0.5 - g, r + 0.5 - g, '#f2d23d');
        if (isReach || inCone) drawLetter(d.tiles[r][c], x, r, isReach ? 1 : 0.35);
      }
    }
    ctx.restore();
    if (d.goalRow - camZ <= SEE_AHEAD) drawTrain(d);
  }

  // Letter printed flat on the floor: squash vertically by the tile's projected aspect.
  function drawLetter(letter, x, z, alpha) {
    const front = project(x, z - 0.5), back = project(x, z + 0.5), mid = project(x, z);
    const h = front.y - back.y, w = mid.s;
    if (h < 3) return;
    ctx.save();
    ctx.translate(mid.x, mid.y);
    ctx.scale(1, h / w);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = alpha === 1 ? '#111' : '#e8e8e8';
    ctx.font = `bold ${Math.round(w * 0.72)}px -apple-system, Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(letter, 0, w * 0.04);
    ctx.restore();
  }

  function drawTrain(d) {
    const z = d.goalRow + 0.9, half = d.cols / 2 + 3;
    const top = project(-half, z, 3.2), bot = project(half, z, 0);
    ctx.fillStyle = '#1f5fa8'; ctx.fillRect(top.x, top.y, bot.x - top.x, bot.y - top.y);
    ctx.fillStyle = '#e44'; const stripe = project(-half, z, 1.1);
    ctx.fillRect(top.x, stripe.y, bot.x - top.x, Math.max(2, top.s * 0.12));
    for (let c = 0; c < d.cols; c += 2) {                 // doors
      const a = project(colX(c) - 0.4, z, 2.2), b = project(colX(c) + 0.4, z, 0);
      ctx.fillStyle = '#cfd8e3'; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.fillStyle = '#7fa6cf'; ctx.fillRect(a.x + (b.x - a.x) * 0.15, a.y + (b.y - a.y) * 0.1, (b.x - a.x) * 0.7, (b.y - a.y) * 0.35);
    }
    const label = project(0, z, 2.8);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(label.s * 0.35)}px -apple-system, Helvetica, sans-serif`;
    ctx.fillText('TRAIN', label.x, label.y);
  }

  const COATS = ['#b5482f', '#3f7a4a', '#6d4c9c', '#2f6f8f', '#9c7a2e', '#8f3f6a', '#4d5a6b', '#a3622d', '#3d8a85', '#7a2f2f'];
  function drawPassengers() {
    const L = S.level;
    const t = S.state === 'play' ? ease((clock - L.tickStart) / L.tickMs) : 0;
    const list = L.passengers.map((p, i) => ({
      i, p, r: p.row + (p.nextRow - p.row) * t, c: p.col + (p.nextCol - p.col) * t,
    })).sort((a, b) => b.r - a.r);
    // Telegraph: footprint on each committed next tile.
    for (const { p } of list) {
      if (p.nextRow === p.row && p.nextCol === p.col) continue;
      if (p.nextRow - camZ > SEE_AHEAD + 0.5) continue;              // beyond the cut
      const x = colX(p.nextCol), z = p.nextRow;
      for (const dx of [-0.12, 0.12]) {
        const a = project(x + dx, z), w = a.s * 0.09;
        ctx.fillStyle = 'rgba(200,40,40,0.45)';
        ctx.beginPath(); ctx.ellipse(a.x, a.y, w, w * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    for (const { i, r, c } of list) {
      if (r - camZ + Z0 < NEAR + 0.2 || r - camZ > SEE_AHEAD + 0.5) continue;
      const x = colX(c);
      const feet = project(x, r, 0), hip = project(x, r, 0.85), shoulder = project(x, r, 1.45), head = project(x, r, 1.62);
      const w = feet.s;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(feet.x, feet.y, w * 0.3, w * 0.1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2a2a33';                                       // legs
      ctx.fillRect(feet.x - w * 0.16, hip.y, w * 0.12, feet.y - hip.y);
      ctx.fillRect(feet.x + w * 0.04, hip.y, w * 0.12, feet.y - hip.y);
      ctx.fillStyle = COATS[i % COATS.length];                          // body
      ctx.fillRect(feet.x - w * 0.24, shoulder.y, w * 0.48, hip.y - shoulder.y + w * 0.05);
      ctx.fillStyle = '#e0b48f';                                       // head
      ctx.beginPath(); ctx.arc(head.x, head.y, w * 0.13, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ---- The player's shoes ----
  function shoe(cx, baseY, w, len, lift) {
    const y = baseY - lift * H * 0.07, s = 1 - lift * 0.18;
    const sw = w * s, sl = len * s;
    ctx.save();
    ctx.translate(cx, y);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';                                 // shadow
    ctx.beginPath(); ctx.ellipse(0, lift * H * 0.07 - sl * 0.45, sw * 0.55, sl * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f4f4f4';                                          // sole
    roundRect(-sw / 2, -sl, sw, sl, sw * 0.5); ctx.fill();
    ctx.fillStyle = '#c0392b';                                          // upper
    roundRect(-sw / 2 + sw * 0.07, -sl + sw * 0.06, sw * 0.86, sl * 0.95, sw * 0.45); ctx.fill();
    ctx.fillStyle = '#ededed';                                          // toe cap
    ctx.beginPath(); ctx.ellipse(0, -sl + sw * 0.32, sw * 0.36, sw * 0.26, 0, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, sw * 0.04);   // laces
    for (let k = 0; k < 4; k++) {
      const ly = -sl * 0.62 + k * sl * 0.09;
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
    const w = Math.min(W * 0.11, H * 0.17), len = H * 0.26, baseY = H * 1.02;
    shoe(W / 2 - w * 0.75, baseY, w, len, liftL);
    shoe(W / 2 + w * 0.75, baseY, w, len, liftR);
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
    updateCamera();
    drawStation();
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
