// Electron shell: one window around the canvas game.
// Flags: --seed=N fixes the passenger seed (QA), --level=N starts at level N, --selftest plays through and quits.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const arg = (name) => {
  const a = process.argv.find(x => x.startsWith(`--${name}=`));
  return a ? a.split('=')[1] : null;
};
const SELFTEST = process.argv.includes('--selftest');

ipcMain.handle('levels', () =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'levels', 'levels.json'), 'utf8')));

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 800, minHeight: 500,
    title: 'Station Steps',
    backgroundColor: '#111111',
    show: !SELFTEST,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  const query = {};
  if (arg('seed') !== null) query.seed = arg('seed');
  if (arg('level') !== null) query.level = arg('level');
  win.loadFile(path.join(__dirname, 'src', 'index.html'), { query });
  if (SELFTEST) {
    // Screenshots/report go to --out=DIR, else test-output/ (or the temp folder inside a packaged app).
    const out = arg('out') || (app.isPackaged ? path.join(app.getPath('temp'), 'station-steps-selftest')
      : path.join(__dirname, 'test-output'));
    setTimeout(() => { console.log('FAIL selftest timed out'); app.exit(2); }, 5 * 60 * 1000);
    require('./test/selftest')(win, out).then(code => app.exit(code), (e) => { console.log('FAIL', e); app.exit(1); });
  }
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
