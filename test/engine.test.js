// Rules tests against Pathwright's spec, run with: npm test
const assert = require('assert');
const { createSession, keyLetter, STEP_ANIM_MS, FAIL_FLASH_MS, WIN_CUE_MS } = require('../src/engine');
const { levels } = require('../levels/levels.json');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok   ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n     ' + e.message); process.exitCode = 1; }
}
const noPassengers = levels.map(l => Object.assign({}, l, { passengers: [] }));
const keyFor = (S, col) => S.level.reachable().find(t => t.col === col).key;

test('levels.json: sizes, legal reference routes, unique reachable letters', () => {
  for (const l of levels) {
    assert.strictEqual(l.tiles.length, l.rows);
    l.tiles.forEach(t => assert.strictEqual(t.length, l.cols));
    assert.strictEqual(l.referenceRoute[0], l.startCol);
    for (let r = 1; r < l.rows; r++) assert(Math.abs(l.referenceRoute[r] - l.referenceRoute[r - 1]) <= 1);
    for (let r = 0; r < l.rows - 1; r++) for (let c = 0; c < l.cols; c++) {
      const set = [c - 1, c, c + 1].filter(x => x >= 0 && x < l.cols).map(x => l.tiles[r + 1][x]);
      assert.strictEqual(new Set(set).size, set.length, `level ${l.id} row ${r} col ${c}: ${set}`);
    }
  }
});

test('scripted solve of all 3 levels by referenceRoute (no passengers) reaches the end screen', () => {
  const S = createSession(noPassengers);
  let now = 0;
  for (let i = 0; i < levels.length; i++) {
    assert.strictEqual(S.index, i);
    const l = levels[i];
    for (let r = 1; r <= l.goalRow; r++) {
      now += 300;
      S.update(now);
      S.press(keyFor(S, l.referenceRoute[r]).toLowerCase(), now); // case-insensitive
      assert.strictEqual(S.progress(), r / l.goalRow);
    }
    assert.strictEqual(S.state, 'win');
    now += WIN_CUE_MS; S.update(now);
  }
  assert.strictEqual(S.state, 'end');
  assert.strictEqual(S.totalFails, 0);
  S.press('Enter', now);
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.index, 0);
});

test('timer waits for the first key, then is fixed per step', () => {
  const S = createSession(noPassengers);
  S.update(100000);                          // idle for 100 s: no fail
  assert.strictEqual(S.state, 'play');
  S.press(keyFor(S, 2), 100000);
  S.update(100000 + 2999); assert.strictEqual(S.state, 'play');
  S.press(keyFor(S, 2), 100000 + 2999);       // resets to full 3.0 s
  S.update(100000 + 2999 + 2999); assert.strictEqual(S.state, 'play');
  S.update(100000 + 2999 + 3000);
  assert.strictEqual(S.state, 'fail');
  assert.strictEqual(S.fail.reason, 'line'); assert.strictEqual(S.fail.cause, 'timer');
});

test('any fail flashes 0.4 s then reloads the same level at row 0', () => {
  const S = createSession(noPassengers);
  S.press(keyFor(S, 2), 0);
  S.press('Q', 500);                          // Q is not reachable
  assert.strictEqual(S.state, 'fail'); assert.strictEqual(S.fail.reason, 'wrong_key');
  S.press(keyFor(S, 2), 600);                 // ignored during the flash
  S.update(500 + FAIL_FLASH_MS - 1); assert.strictEqual(S.state, 'fail');
  S.update(500 + FAIL_FLASH_MS);
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.level.row, 0);
  assert.strictEqual(S.progress(), 0); assert.strictEqual(S.attempts, 2);
  assert.strictEqual(S.level.deadline, null);
});

test('non-letters are ignored; R restarts', () => {
  const S = createSession(noPassengers);
  S.press(keyFor(S, 2), 0);
  ['1', 'Shift', ' ', 'ArrowUp'].forEach(k => S.press(k, 500));
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.level.row, 1);
  S.press('r', 600);
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.level.row, 0); assert.strictEqual(S.attempts, 2);
});

test('stepping onto an occupied or targeted tile is a collision', () => {
  const lv = [Object.assign({}, levels[0], { passengers: [{ row: 1, col: 2 }], passengerStayChance: 1 })];
  let S = createSession(lv);
  S.press(levels[0].tiles[1][2], 0);
  assert.strictEqual(S.fail.reason, 'collision');
  // Targeted: passenger on row 1 col 3 committed to move to col 2.
  S = createSession([Object.assign({}, levels[0], { passengers: [{ row: 1, col: 3 }] })]);
  const p = S.level.passengers[0]; p.nextRow = 1; p.nextCol = 2;
  S.press(levels[0].tiles[1][2], 0);
  assert.strictEqual(S.fail.reason, 'collision');
});

test('timer lurch into a passenger is a collision', () => {
  const S = createSession([Object.assign({}, levels[0], { passengers: [{ row: 2, col: 2 }], passengerStayChance: 1, passengerTickSec: 100 })]);
  S.press(levels[0].tiles[1][2], 0);
  S.update(3000);
  assert.strictEqual(S.fail.reason, 'collision'); assert.strictEqual(S.fail.cause, 'timer');
});

test('one key is buffered during the 0.18 s step animation', () => {
  const S = createSession(noPassengers);
  S.press(levels[0].tiles[1][2], 0);
  S.press(levels[0].tiles[2][2], 50);
  S.press('Q', 60);                           // second buffered key dropped
  assert.strictEqual(S.level.row, 1);
  S.update(STEP_ANIM_MS);
  assert.strictEqual(S.level.row, 2); assert.strictEqual(S.state, 'play');
});

test('passengers stay in rows 1..goalRow-1 and never move onto the player', () => {
  for (let seed = 1; seed <= 30; seed++) {
    for (const l of levels) {
      const S = createSession([l], { passengerSeed: seed });
      for (let t = 0; t < 200; t++) {
        S.update(t * l.passengerTickSec * 1000);
        for (const p of S.level.passengers) {
          assert(p.row >= 1 && p.row <= l.goalRow - 1 && p.col >= 0 && p.col < l.cols);
          assert(!(p.nextRow === S.level.row && p.nextCol === S.level.col));
          assert(Math.abs(p.row - p.nextRow) + Math.abs(p.col - p.nextCol) <= 1);
        }
      }
      assert.strictEqual(S.state, 'play');
    }
  }
});

// Avoids blocked tiles, prefers the reference route, waits for a tick if all 3 are blocked.
// Math.random is seeded per run so each attempt still gets a fresh passenger seed, reproducibly.
function autoplay(seed) {
  const realRandom = Math.random;
  let a = seed;
  Math.random = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
  try { return autoplayRun(); } finally { Math.random = realRandom; }
}
function autoplayRun() {
  const S = createSession(levels);
  let now = 0;
  while (S.state !== 'end' && now < 10 * 60 * 1000) {
    now += 50; S.update(now);
    if (S.state !== 'play') continue;
    const L = S.level;
    if (L.lastStep && now - L.lastStep.at < 400) continue;
    const free = L.reachable().filter(t => !L.blocked(t.row, t.col));
    if (!free.length) continue;
    const ref = L.data.referenceRoute[L.row + 1];
    free.sort((a, b) => Math.abs(a.col - ref) - Math.abs(b.col - ref));
    S.press(free[0].key, now);
  }
  return { S, now };
}

test('autoplayer with random passengers finishes all 3 levels (50 seeds)', () => {
  let fails = 0, maxTime = 0;
  for (let seed = 1; seed <= 50; seed++) {
    const { S, now } = autoplay(seed);
    assert.strictEqual(S.state, 'end', 'seed ' + seed);
    fails += S.totalFails; maxTime = Math.max(maxTime, now);
  }
  console.log(`     (${fails} timer fails over 50 runs; slowest run ${(maxTime / 1000).toFixed(1)} s)`);
});

// ---- QA round 1 (Breaker) regressions ----

test('bug 1: keys map by printed letter on Latin layouts, by position on non-Latin (Thai)', () => {
  assert.strictEqual(keyLetter({ key: 's', code: 'KeyQ' }), 'S');   // repro from QA
  assert.strictEqual(keyLetter({ key: 's', code: 'KeyO' }), 'S');   // Dvorak S key
  assert.strictEqual(keyLetter({ key: 'A', code: 'KeyQ' }), 'A');   // AZERTY A key (shifted)
  assert.strictEqual(keyLetter({ key: 'ฟ', code: 'KeyA' }), 'A');   // Thai Kedmanee
  assert.strictEqual(keyLetter({ key: '1', code: 'Digit1' }), null);
  assert.strictEqual(keyLetter({ key: 'Shift', code: 'ShiftLeft' }), null);
  // Level 1 row 1 shows S K A in cols 1..3.
  let S = createSession(noPassengers);
  S.key({ key: 's', code: 'KeyQ' }, 0);                             // Dvorak/AZERTY-style event
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.level.row, 1); assert.strictEqual(S.level.col, 1);
  S = createSession(noPassengers);
  S.key({ key: 'ห', code: 'KeyS' }, 0);                             // Thai layout, physical S key
  assert.strictEqual(S.state, 'play'); assert.strictEqual(S.level.row, 1); assert.strictEqual(S.level.col, 1);
  S = createSession(noPassengers);
  S.key({ key: 'q', code: 'KeyS' }, 0);                             // printed Q wins over position S
  assert.strictEqual(S.fail.reason, 'wrong_key');
});

test('bug 2: Esc then R during the win cue does not replay the level; it advances', () => {
  const S = createSession(noPassengers);
  let now = 0;
  for (let r = 1; r <= levels[0].goalRow; r++) { now += 300; S.update(now); S.key({ key: keyFor(S, levels[0].referenceRoute[r]) }, now); }
  assert.strictEqual(S.state, 'win');
  S.key({ key: 'Escape', code: 'Escape' }, now + 10);
  assert.strictEqual(S.paused, false);
  S.key({ key: 'r', code: 'KeyR' }, now + 20);
  assert.strictEqual(S.state, 'win'); assert.strictEqual(S.index, 0);
  S.update(now + WIN_CUE_MS);
  assert.strictEqual(S.index, 1); assert.strictEqual(S.attempts, 1); assert.strictEqual(S.level.row, 0);
});

test('Esc pauses in play, R while paused restarts and unpauses; Esc ignored on the end screen', () => {
  const S = createSession(noPassengers);
  S.key({ key: keyFor(S, 2) }, 0);
  S.key({ key: 'Escape' }, 100); assert.strictEqual(S.paused, true);
  S.key({ key: 'k' }, 200); assert.strictEqual(S.level.row, 1);    // letters ignored while paused
  S.key({ key: 'r' }, 300);
  assert.strictEqual(S.paused, false); assert.strictEqual(S.level.row, 0); assert.strictEqual(S.attempts, 2);
  S.state = 'end';
  S.key({ key: 'Escape' }, 400); assert.strictEqual(S.paused, false);
});

test('focus loss pauses mid-run and focus return resumes; a manual Esc pause stays paused', () => {
  let S = createSession(noPassengers);
  S.blur(); assert.strictEqual(S.paused, false);                    // before the first key: nothing to pause
  S.key({ key: keyFor(S, 2) }, 0);
  S.blur(); assert.strictEqual(S.paused, true);
  S.focus(); assert.strictEqual(S.paused, false);
  S.key({ key: 'Escape' }, 100); S.blur(); S.focus();
  assert.strictEqual(S.paused, true);
});

test('buffered key: the step timer runs from the key press, not the animation end', () => {
  const S = createSession(noPassengers);
  S.press(levels[0].tiles[1][2], 0);
  S.press(levels[0].tiles[2][2], 50);
  S.update(STEP_ANIM_MS);
  assert.strictEqual(S.level.row, 2);
  S.update(50 + 2999); assert.strictEqual(S.state, 'play');
  S.update(50 + 3000); assert.strictEqual(S.state, 'fail');
});

console.log(`${passed} passed`);
