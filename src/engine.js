// Game rules (Pathwright rules spec v1), no drawing.
// Runs in the browser (window.Engine) and in Node (require) for tests.
// Every call takes an explicit game-clock `now` in ms; the clock stops while paused.
(function (root) {
  'use strict';

  const STEP_ANIM_MS = 180;   // step animation; one key is buffered during it
  const FAIL_FLASH_MS = 400;  // flash before the level reloads
  const WIN_CUE_MS = 1500;    // win cue before the next level

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Letter for a key event: the printed key (event.key) when it is a Latin letter, so Dvorak,
  // Colemak and AZERTY press what their keycaps say; otherwise the physical position
  // (event.code KeyA..KeyZ), so non-Latin layouts such as Thai still work.
  function keyLetter(e) {
    if (/^[a-z]$/i.test(e.key || '')) return e.key.toUpperCase();
    if (/^Key[A-Z]$/.test(e.code || '')) return e.code[3];
    return null;
  }

  // One attempt at one level.
  function createLevel(data, passengerSeed, now) {
    const rand = mulberry32(passengerSeed);
    const L = {
      data,
      row: data.startRow, col: data.startCol,
      deadline: null,                 // null until the first valid key
      lastStep: null,                 // { at, fromRow, fromCol, foot }
      buffered: null,                 // { key, at }: one key pressed during the step animation
      steps: 0,
      tickMs: data.passengerTickSec * 1000,
      nextTick: now + data.passengerTickSec * 1000,
      tickStart: now,
      passengers: data.passengers.map(p => ({ row: p.row, col: p.col, nextRow: p.row, nextCol: p.col })),
    };

    L.letter = (r, c) => data.tiles[r][c];

    L.reachable = function () {
      if (L.row >= data.goalRow) return [];
      const r = L.row + 1, out = [];
      for (let c = L.col - 1; c <= L.col + 1; c++) {
        if (c >= 0 && c < data.cols) out.push({ row: r, col: c, key: data.tiles[r][c] });
      }
      return out;
    };

    // On a tile, or committed to move onto it this tick.
    L.blocked = (r, c) => L.passengers.some(p =>
      (p.row === r && p.col === c) || (p.nextRow === r && p.nextCol === c));

    function pickNext(p) {
      p.nextRow = p.row; p.nextCol = p.col;
      if (rand() < data.passengerStayChance) return;
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .map(([dr, dc]) => [p.row + dr, p.col + dc])
        .filter(([r, c]) => r >= 1 && r <= data.goalRow - 1 && c >= 0 && c < data.cols &&
          !(r === L.row && c === L.col));
      if (!opts.length) return;
      const [r, c] = opts[Math.floor(rand() * opts.length)];
      p.nextRow = r; p.nextCol = c;
    }

    // Returns true if a passenger lands on the player (spec: only possible via the lurch).
    L.tick = function () {
      for (const p of L.passengers) { p.row = p.nextRow; p.col = p.nextCol; }
      L.tickStart = L.nextTick;
      L.nextTick += L.tickMs;
      const hit = L.passengers.some(p => p.row === L.row && p.col === L.col);
      for (const p of L.passengers) pickNext(p);
      return hit;
    };

    L.passengers.forEach(pickNext);
    return L;
  }

  // A run through all levels: fails, restarts, wins, end screen.
  function createSession(levels, opts) {
    opts = opts || {};
    const S = {
      levels,
      index: 0,
      state: 'play',        // play | fail | win | end
      stateUntil: 0,
      fail: null,           // { reason: wrong_key|collision|line, cause: key|occupied|timer, at }
      attempts: 1,          // attempts on the current level
      totalFails: 0,
      level: null,
      paused: false,
      pausedByBlur: false,  // focus loss paused it; focus return resumes
      events: [],           // step, fail, win, level, end: for sound/visuals later
    };
    // Fresh random passenger seed per attempt; opts.passengerSeed fixes it (debug/QA).
    const nextSeed = () => opts.passengerSeed != null ? opts.passengerSeed
      : Math.floor(Math.random() * 2 ** 31);

    function load(now) {
      S.level = createLevel(levels[S.index], nextSeed(), now);
      S.state = 'play';
      S.fail = null;
      S.events.push({ type: 'level', index: S.index });
    }

    function doFail(reason, cause, now) {
      S.state = 'fail';
      S.stateUntil = now + FAIL_FLASH_MS;
      S.fail = { reason, cause, at: now };
      S.totalFails++;
      S.events.push({ type: 'fail', reason });
    }

    // pressedAt: when the key was pressed; the step timer runs from then (spec), even for a buffered key.
    function step(key, now, pressedAt) {
      const L = S.level;
      const target = L.reachable().find(t => t.key === key);
      if (!target) return doFail('wrong_key', 'key', now);
      if (L.blocked(target.row, target.col)) return doFail('collision', 'occupied', now);
      const foot = L.steps % 2 === 0 ? 'left' : 'right';
      L.lastStep = { at: now, fromRow: L.row, fromCol: L.col, foot };
      L.row = target.row; L.col = target.col; L.steps++;
      L.deadline = (pressedAt != null ? pressedAt : now) + L.data.stepTimerSec * 1000; // fixed, resets every valid step
      S.events.push({ type: 'step', foot });
      if (L.row >= L.data.goalRow) {
        L.deadline = null;
        S.state = 'win';
        S.stateUntil = now + WIN_CUE_MS;
        S.events.push({ type: 'win', index: S.index });
      }
    }

    S.press = function (rawKey, now) {
      if (S.state === 'end') {
        if (rawKey === 'Enter') { S.index = 0; S.attempts = 1; load(now); }
        return;
      }
      if (S.state !== 'play') return;
      const key = String(rawKey).toUpperCase();
      if (key.length !== 1 || key < 'A' || key > 'Z') return; // non-letters ignored
      const L = S.level;
      // R restarts, unless R is printed on a reachable tile (level 3 uses R).
      if (key === 'R' && !L.reachable().some(t => t.key === 'R')) return S.restart(now);
      if (L.lastStep && now < L.lastStep.at + STEP_ANIM_MS) {
        if (L.buffered === null) L.buffered = { key, at: now };
        return;
      }
      step(key, now);
    };

    S.restart = function (now) {
      if (S.state === 'end' || S.state === 'win') return; // never replay a level already won
      S.paused = false; S.pausedByBlur = false;
      S.attempts++;
      load(now);
    };

    S.update = function (now) {
      if (S.state === 'fail' && now >= S.stateUntil) { S.attempts++; load(now); return; }
      if (S.state === 'win' && now >= S.stateUntil) {
        if (S.index + 1 < levels.length) { S.index++; S.attempts = 1; load(now); }
        else { S.state = 'end'; S.events.push({ type: 'end' }); }
        return;
      }
      if (S.state !== 'play') return;
      const L = S.level;
      // Process events in time order: passenger ticks, the buffered key, the step timer.
      for (;;) {
        const tAnim = L.buffered !== null ? L.lastStep.at + STEP_ANIM_MS : Infinity;
        const tDead = L.deadline !== null ? L.deadline : Infinity;
        const t = Math.min(L.nextTick, tAnim, tDead);
        if (t > now) break;
        if (t === tAnim) {
          const b = L.buffered; L.buffered = null; step(b.key, t, b.at);
        } else if (t === tDead) {
          // Too slow: lurch half a tile straight ahead.
          const aheadBlocked = L.row + 1 <= L.data.goalRow && L.blocked(L.row + 1, L.col);
          return doFail(aheadBlocked ? 'collision' : 'line', 'timer', t);
        } else if (L.tick()) {
          return doFail('collision', 'occupied', t);
        }
        if (S.state !== 'play') return;
      }
    };

    // Pause only while a level is being played or its fail flash shows.
    S.canPause = () => S.state === 'play' || S.state === 'fail';
    S.togglePause = function () {
      if (S.paused) { S.paused = false; S.pausedByBlur = false; }
      else if (S.canPause()) S.paused = true;
    };
    // Window focus: losing it mid-run (timer running) pauses; getting it back resumes that pause only.
    S.blur = function () {
      if (!S.paused && S.state === 'play' && S.level.deadline !== null) { S.paused = true; S.pausedByBlur = true; }
    };
    S.focus = function () {
      if (S.pausedByBlur) { S.paused = false; S.pausedByBlur = false; }
    };

    // One keydown ({ key, code, repeat }). Callers stop the game clock while S.paused.
    S.key = function (e, now) {
      if (e.repeat) return;
      if (e.key === 'Escape') return S.togglePause();
      const letter = keyLetter(e);
      if (S.paused) {
        if (letter === 'R') S.restart(now);
        return;
      }
      if (e.key === 'Enter') return S.press('Enter', now);
      if (letter) S.press(letter, now);
    };

    S.progress = () => S.level.row / S.level.data.goalRow;
    S.timeLeft = function (now) {
      const L = S.level;
      return L.deadline === null ? L.data.stepTimerSec * 1000 : Math.max(0, L.deadline - now);
    };

    load(0);
    return S;
  }

  const api = { createSession, createLevel, keyLetter, STEP_ANIM_MS, FAIL_FLASH_MS, WIN_CUE_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
