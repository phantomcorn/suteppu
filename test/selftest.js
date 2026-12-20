// Real-window self-test: drives the game through real key events and captures screenshots.
// Run with: npm run selftest   (screenshots + report land in test-output/)
const fs = require('fs');
const path = require('path');

module.exports = async function selftest(win, out) {
  fs.mkdirSync(out, { recursive: true });
  const wc = win.webContents;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const st = () => wc.executeJavaScript('window.__station.state()');
  const key = (k) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode: k });
    if (k.length === 1) wc.sendInputEvent({ type: 'char', keyCode: k });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k });
  };
  const shot = async (name) => fs.writeFileSync(path.join(out, name + '.png'), (await wc.capturePage()).toPNG());
  // Any green progress-bar fill in the first 24 px of the full-width bar along the top edge?
  const greenInProgressBar = async () => {
    const img = await wc.capturePage({ x: 0, y: 0, width: 24, height: 6 });
    const px = img.toBitmap();                                      // BGRA
    for (let i = 0; i < px.length; i += 4) if (px[i + 1] > 170 && px[i + 2] < 120 && px[i] < 150) return true;
    return false;
  };
  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + JSON.stringify(detail) : ''}`);
  };

  try {
    await new Promise(r => wc.once('did-finish-load', r));
    await sleep(800);
    let a = await st(); await sleep(300); let b = await st();
    check('game loop runs', a && b && b.clock > a.clock, { from: a && a.clock, to: b && b.clock });
    await shot('01-start');
    check('starts on level 1, row 0, timer not started', b.index === 0 && b.row === 0 && !b.timerStarted && b.state === 'play', b);
    check('progress bar is empty at 0%', !(await greenInProgressBar()));

    await sleep(4000);
    a = await st();
    check('idle 4 s before first key: no fail (timer waits)', a.state === 'play' && a.attempts === 1, a);

    key('Q'); await sleep(60);
    a = await st();
    check('wrong key fails', a.state === 'fail' && a.fail === 'wrong_key', a);
    await shot('02-wrong-key-flash');
    await sleep(450);
    a = await st();
    check('restarts after 0.4 s flash at row 0', a.state === 'play' && a.row === 0 && a.attempts === 2, a);

    key(await wc.executeJavaScript('window.__station.autoKey()')); await sleep(60);
    a = await st();
    check('first step lands and starts the timer', a.row === 1 && a.timerStarted, a);
    await sleep(3100);
    a = await st();
    check('timer expiry (3.0 s) fails', a.state === 'fail' && (a.fail === 'line' || a.fail === 'collision'), a);
    await shot('03-timer-fail');
    await sleep(500);

    key('Escape'); await sleep(100);
    a = await st(); await sleep(400); b = await st();
    check('Esc pauses and freezes the clock', a.paused && b.paused && a.clock === b.clock, { a: a.clock, b: b.clock });
    await shot('04-paused');
    key('R'); await sleep(100);
    a = await st();
    check('R while paused restarts and resumes', !a.paused && a.row === 0 && a.state === 'play', a);

    // Play all three levels.
    const shots = { l1mid: false, train: false, win: false, l2: false, l3: false };
    const t0 = Date.now();
    let s = await st();
    const failsBefore = s.totalFails;
    while (s.state !== 'end' && Date.now() - t0 < 240000) {
      const k = await wc.executeJavaScript('window.__station.autoKey()');
      if (k) key(k);
      await sleep(70);
      s = await st();
      if (!shots.l1mid && s.index === 0 && s.row === 4) { shots.l1mid = true; await shot('05-level1-midway'); }
      if (!shots.train && s.index === 0 && s.row === 8) { shots.train = true; await shot('05b-level1-train-ahead'); }
      if (!shots.win && s.state === 'win') {
        shots.win = true; await shot('06-boarded');
        key('Escape'); key('R'); await sleep(100);                  // QA bug 2: must not replay level 1
        const w = await st();
        check('Esc then R during the win cue is ignored', w.state === 'win' && !w.paused && w.index === 0, w);
        await sleep(1600);
        const n = await st();
        check('after the win cue the next level starts (attempt 1)', n.index === 1 && n.attempts === 1, n);
      }
      if (!shots.l2 && s.index === 1 && s.row === 6) { shots.l2 = true; await shot('07-level2'); }
      if (!shots.l3 && s.index === 2 && s.row === 12) { shots.l3 = true; await shot('08-level3'); }
    }
    check('autoplay finishes all 3 levels to the end screen', s.state === 'end',
      { seconds: Math.round((Date.now() - t0) / 1000), failsDuringPlaythrough: s.totalFails - failsBefore });
    await shot('09-end');
    key('Enter'); await sleep(150);
    a = await st();
    check('Enter on end screen restarts at level 1', a.state === 'play' && a.index === 0 && a.row === 0, a);

    // QA bug 4: tall, narrow window; the start banner must fit the width.
    win.setContentSize(1000, 1400); await sleep(500);
    a = await st();
    await shot('10-narrow-start');
    check('start banner fits a tall, narrow window', a.height > a.width && a.widestBanner > 0 && a.widestBanner <= a.width * 0.92 + 1,
      { width: a.width, height: a.height, widestBanner: Math.round(a.widestBanner) });
    check('progress bar is empty at 0% (narrow window)', !(await greenInProgressBar()));
    win.setContentSize(1280, 800);
  } catch (e) {
    check('selftest crashed', false, String(e && e.stack || e));
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(r => !r.ok).length;
  console.log(`${results.length - failed}/${results.length} checks passed; screenshots in ${out}`);
  return failed ? 1 : 0;
};
