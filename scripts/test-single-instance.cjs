const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');

process.env.ELEARNING_DEMO = '1';
process.env.ELEARNING_DEMO_DIR = mkdtempSync(join(tmpdir(), 'dashboard-instance-'));
require('../out/main/index.js');

let activations = 0;
app.on('second-instance', () => activations++);
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await sleep(50);
  }
  throw Error('Timed out waiting for window state');
}
async function launchAgain(main) {
  const previous = activations;
  const code = await new Promise((resolve,reject) => {
    const child = spawn(process.execPath, ['.'], { windowsHide: true, stdio: 'ignore' });
    const timeout = setTimeout(() => { child.kill(); reject(Error('Duplicate instance still running')); }, 10000);
    child.once('error',reject);
    child.once('exit',value => { clearTimeout(timeout); resolve(value); });
  });
  assert.equal(code,0);
  await until(()=>activations===previous+1 && main.isVisible() && !main.isMinimized());
  assert.deepEqual(BrowserWindow.getAllWindows().map(w=>w.id),[main.id]);
}

app.whenReady().then(async()=>{
  const main = BrowserWindow.getAllWindows()[0];
  await until(()=>main.isVisible());
  await launchAgain(main);
  main.minimize();
  await until(()=>main.isMinimized());
  await launchAgain(main);
  main.hide();
  await launchAgain(main);
  main.maximize();
  await until(()=>main.isMaximized());
  await launchAgain(main);
  assert(main.isMaximized());
  console.log('PASS: four launches reused one window (visible, minimized, hidden, maximized)');
}).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>app.exit(process.exitCode||0));
