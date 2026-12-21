import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

// Moves the test file into its own temporary working directory, so store writes to ./data never reach real data.
// Call it before importing anything from src/, which reads the working directory while loading.
export function enterSandbox(name: string): string {
  const originalCwd = process.cwd();
  const suiteRoot = process.env.BIIBO_SUITE_ROOT;
  const sandbox = fs.mkdtempSync(path.join(suiteRoot || os.tmpdir(), `biibo-${name}-`));
  process.chdir(sandbox);
  after(() => {
    process.chdir(originalCwd);
    if (!suiteRoot) fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return sandbox;
}
