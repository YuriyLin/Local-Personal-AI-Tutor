// Starts the server inside a packaged app the way the window does, opens its pages, and checks that it saves and stops.
//   node check.js <app executable> <packaged program folder>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
} finally {
  clearTimeout(timer);
  child.kill();
  await exited;
  fs.rmSync(library, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
