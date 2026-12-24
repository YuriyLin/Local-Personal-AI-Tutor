// Checks a packaged app: its server starts, serves its pages, saves and stops; then its window opens and closes.
//   node check.js <app executable> <packaged program folder>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function checkWindow() {
  const debugPort = 39191;
  const profile = path.join(library, 'profile');
  const app = spawn(executable, [`--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`], { stdio: 'inherit' });
  const closed = new Promise((resolve) => app.once('exit', resolve));
  const limit = setTimeout(() => app.kill(), 60_000);
  try {
    const target = async (pathname) => (await fetch(`http://127.0.0.1:${debugPort}${pathname}`)).json();
    const call = async (url, method, params = {}) => {
      const socket = new WebSocket(url);
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
      const reply = new Promise((resolve) => { socket.onmessage = (event) => resolve(JSON.parse(event.data)); socket.onclose = () => resolve(null); });
      socket.send(JSON.stringify({ id: 1, method, params }));
      return reply;
    };
    let ready = false;
    for (const end = Date.now() + 45_000; !ready && Date.now() < end;) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const page = (await target('/json').catch(() => [])).find((item) => item.url.startsWith('http://127.0.0.1:'));
      if (!page) continue;
      // The model badge gets its text once the page's scripts run and the server answers.
      const expression = "document.getElementById('model-status-badge')?.dataset.state";
      const state = (await call(page.webSocketDebuggerUrl, 'Runtime.evaluate', { expression }))?.result?.result?.value;
      ready = Boolean(state) && state !== 'checking';
    }
    assert.ok(ready, 'the window did not show the page');
    await call((await target('/json/version')).webSocketDebuggerUrl, 'Browser.close');
    assert.equal(await closed, 0, 'the window did not close properly');
    assert.ok(fs.existsSync(path.join(profile, 'library', 'data', 'biibo-store.json')), 'the window did not save');
  } finally {
    clearTimeout(limit);
    app.kill();
    await closed;
  }
}

const [executable, program] = process.argv.slice(2).map((item) => path.resolve(item));
const library = fs.mkdtempSync(path.join(os.tmpdir(), 'biibo-desktop-check-'));
const port = 39190;
const child = spawn(executable, [path.join(program, 'server.mjs')], {
  cwd: library,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(port), HOST: '127.0.0.1', BIIBO_APP_ROOT: program, BIIBO_DESKTOP: '1' },
  stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
});
const exited = new Promise((resolve) => child.once('exit', resolve));
const timer = setTimeout(() => child.kill(), 60_000);
try {
  const started = await Promise.race([new Promise((resolve) => child.once('message', resolve)), exited]);
  assert.equal(started, 'ready', 'the server did not start');
  for (const page of ['/', '/courses', '/library', '/static/app.js', '/math/katex.min.js', '/pdfjs/build/pdf.min.mjs', '/api/courses']) {
    assert.equal((await fetch(`http://127.0.0.1:${port}${page}`)).status, 200, page);
  }
  child.send('shutdown');
  assert.equal(await exited, 0, 'the server did not save and stop');
  assert.ok(fs.existsSync(path.join(library, 'data', 'biibo-store.json')), 'nothing was saved');
  console.log('The packaged server works.');
  await checkWindow();
  console.log('The window opens and closes.');
} finally {
  clearTimeout(timer);
  child.kill();
  await exited;
  fs.rmSync(library, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
