import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biibo-turn-log-'));
process.env.BIIBO_DATA_DIR = dir;
const { appendTurnLog, turnLogPath, verifyTurnLog } = await import('../src/turnLog.js');

const fields = (turnId: number) => ({
  conversation_id: 'c1',
  turn_id: turnId,
  created_at: new Date().toISOString(),
  mode: 'hint',
  hint_tier: turnId,
  root_turn_id: 1,
  status: 'answered',
  provider: 'ollama',
  model: 'qwen3.5:4b',
  question: `q${turnId}`,
  answer: `a${turnId}`,
  retrieval_ids: ['chunk-1'],
  citations: [{ label: 'S1', document_id: 'doc-1', page: 2 }],
  output_check: { passed: true, retries_used: 0, sanitized: false, violations: [] },
  blocked: false,
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('turn log appends a hash chain that detects edits, removals and reordering', () => {
  const file = turnLogPath();
  assert.equal(path.dirname(file), path.resolve(dir));
  assert.deepEqual(verifyTurnLog(), { entries: 0, valid: true, first_invalid_line: null, reason: null });

  const first = appendTurnLog(fields(1));
  appendTurnLog(fields(2));
  appendTurnLog(fields(3));
  assert.equal(first.seq, 1);
  assert.equal(first.prev_hash, '0'.repeat(64));
  assert.deepEqual(verifyTurnLog(), { entries: 3, valid: true, first_invalid_line: null, reason: null });

  const original = fs.readFileSync(file, 'utf8');
  const lines = original.trimEnd().split('\n');

  fs.writeFileSync(file, original.replace('"answer":"a2"', '"answer":"edited"'));
  assert.equal(verifyTurnLog().first_invalid_line, 2);

  fs.writeFileSync(file, `${[lines[0], lines[2]].join('\n')}\n`);
  assert.equal(verifyTurnLog().first_invalid_line, 2);

  fs.writeFileSync(file, `${[lines[1], lines[0], lines[2]].join('\n')}\n`);
  assert.equal(verifyTurnLog().first_invalid_line, 1);

  fs.writeFileSync(file, original);
  assert.equal(verifyTurnLog().valid, true);
});

test('a partial line from an interrupted write is reported and the next entry starts on its own line', () => {
  const file = turnLogPath();
  fs.appendFileSync(file, '{"seq":4,"partial');
  const broken = verifyTurnLog();
  assert.equal(broken.valid, false);
  assert.equal(broken.first_invalid_line, 4);
  assert.equal(broken.entries, 3);

  const next = appendTurnLog(fields(4));
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 5);
  assert.equal(JSON.parse(lines[4]).hash, next.hash);
  assert.equal(next.prev_hash, JSON.parse(lines[2]).hash);
  assert.equal(verifyTurnLog().first_invalid_line, 4);
});
