import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('explicit env file reaches the isolated server configuration', { timeout: 15000 }, async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tempRoot = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tempRoot, 'aita-env-test-'));
  const socket = net.createServer();
  await new Promise<void>((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = (socket.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  fs.writeFileSync(path.join(dir, '.env'), `HOST=127.0.0.1\nPORT=${port}\nAITA_EMBED_MODEL=example-embedding:v2\n`);
  const env = { ...process.env };
  for (const name of ['HOST', 'PORT', 'AITA_EMBED_MODEL', 'BIIBO_ACCESS_TOKEN', 'BIIBO_PUBLIC_ORIGIN', 'K_SERVICE', 'AITA_DATA']) delete env[name];
  const child = spawn(process.execPath, ['--env-file=.env', '--import', pathToFileURL(path.join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, path.join(root, 'server.ts')], {
    cwd: dir, env, windowsHide: true, stdio: 'ignore',
  });
  try {
    let result: { embedding_model?: string; model_reliability_cautions?: Record<string, string[]> } | undefined;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Isolated server exited before becoming ready.');
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/settings`);
        if (response.ok) { result = await response.json() as typeof result; break; }
      } catch { /* Wait for the child server to listen. */ }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(result?.embedding_model, 'example-embedding:v2');
    assert.ok(result?.model_reliability_cautions?.ollama?.includes('qwen3.5:2b'));
    const ids = Array.from({ length: 101 }, (_, index) => `item-${index}`);
    for (const endpoint of ['export', 'delete']) {
      for (const field of ['conversations', 'records']) {
        const response = await fetch(`http://127.0.0.1:${port}/api/records/${endpoint}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: ids }),
        });
        assert.equal(response.status, 422);
        assert.match((await response.json() as { detail: string }).detail, /100/);
      }
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
      child.kill();
      await exited;
    }
    const resolved = fs.realpathSync(dir);
    if (path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith('aita-env-test-')) throw new Error('Unexpected temporary directory.');
    fs.rmSync(resolved, { recursive: true });
  }
});
