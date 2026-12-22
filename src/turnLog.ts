import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ImageNote } from './imageNote.js';
import type { LearnerState, TierDecision } from './learnerState.js';
import type { OutputJudgeMeta } from './outputCheck.js';

// Append-only record of every tutor turn (auto-saves time; no editing).
// The app only ever appends to this file: deleting or importing conversations in the
// workspace does not touch it. Each line stores the SHA-256 of the previous line, so an
// edited, removed or reordered entry breaks the chain and verifyTurnLog() reports where.

export const TURN_LOG_FILE = 'turn-log.jsonl';
const GENESIS_HASH = '0'.repeat(64);

export interface TurnLogFields {
  conversation_id: string;
  turn_id: number;
  created_at: string;
  mode: string;
  hint_tier: number | null;
  root_turn_id: number | null;
  status: string;
  provider: string;
  model: string;
  question: string;
  answer: string;
  retrieval_ids: string[];
  citations: Array<{ label: string; document_id: string; page: number | null }>;
  output_check: {
    passed: boolean; retries_used: number; sanitized: boolean; violations: string[];
    judge?: OutputJudgeMeta; question_added?: boolean;
  } | null;
  blocked: boolean;
  // Absent from entries written before tiers became automatic.
  learner_state?: LearnerState | null;
  tier_decision?: TierDecision | null;
  idea_correction?: string | null;
  grounded?: boolean;
  timings?: Record<string, number>;
  /** Attached picture: its content hash and what the model read from it. */
  image?: { id: string; note: ImageNote };
}

export interface TurnLogEntry extends TurnLogFields {
  seq: number;
  logged_at: string;
  prev_hash: string;
  hash: string;
}

export interface TurnLogVerification {
  entries: number;
  valid: boolean;
  first_invalid_line: number | null;
  reason: string | null;
}

let chainState: { path: string; lastHash: string; nextSeq: number } | null = null;

export function turnLogPath(): string {
  return path.join(path.resolve(process.env.BIIBO_DATA_DIR || './data'), TURN_LOG_FILE);
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function readLines(file: string): string[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '');
}

export function verifyTurnLog(file = turnLogPath()): TurnLogVerification {
  const lines = readLines(file);
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < lines.length; i++) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(lines[i]) as Record<string, unknown>;
    } catch {
      return { entries: i, valid: false, first_invalid_line: i + 1, reason: 'not valid JSON' };
    }
    const { hash, ...body } = parsed;
    if (body.prev_hash !== prevHash) {
      return { entries: i, valid: false, first_invalid_line: i + 1, reason: 'prev_hash does not match the previous line' };
    }
    if (body.seq !== i + 1) {
      return { entries: i, valid: false, first_invalid_line: i + 1, reason: 'sequence number is out of order' };
    }
    if (typeof hash !== 'string' || sha256(JSON.stringify(body)) !== hash) {
      return { entries: i, valid: false, first_invalid_line: i + 1, reason: 'content does not match its hash' };
    }
    prevHash = hash;
  }
  return { entries: lines.length, valid: true, first_invalid_line: null, reason: null };
}

function endsWithoutNewline(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  const size = fs.statSync(file).size;
  if (size === 0) return false;
  const fd = fs.openSync(file, 'r');
  try {
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally {
    fs.closeSync(fd);
  }
}

function loadChainState(file: string): { path: string; lastHash: string; nextSeq: number } {
  // Continue from the last well-formed line; a damaged earlier line still fails verification.
  const lines = readLines(file);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]) as { hash?: unknown; seq?: unknown };
      if (typeof parsed.hash === 'string' && typeof parsed.seq === 'number') {
        return { path: file, lastHash: parsed.hash, nextSeq: parsed.seq + 1 };
      }
    } catch {
      // skip a partial line left by an interrupted write
    }
  }
  return { path: file, lastHash: GENESIS_HASH, nextSeq: lines.length + 1 };
}

export function appendTurnLog(fields: TurnLogFields): TurnLogEntry {
  const file = turnLogPath();
  if (!chainState || chainState.path !== file) chainState = loadChainState(file);
  const body = { seq: chainState.nextSeq, logged_at: new Date().toISOString(), ...fields, prev_hash: chainState.lastHash };
  const hash = sha256(JSON.stringify(body));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Start on a fresh line if an interrupted write left the file without a trailing newline.
  const lead = endsWithoutNewline(file) ? '\n' : '';
  fs.appendFileSync(file, `${lead}${JSON.stringify({ ...body, hash })}\n`, 'utf8');
  chainState = { path: file, lastHash: hash, nextSeq: body.seq + 1 };
  return { ...body, hash };
}
