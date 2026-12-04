import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { QuizQuestionItem } from './study.js';

export type QuizScopeType = 'page' | 'full' | 'weakness';

export interface QuizAnswer {
  q_id: string; concept_tag: string; trap_note: string; question: string; options: string[];
  user_answer: string; correct_answer: string; is_correct: boolean; source_page: number | null;
}
export interface QuizSession {
  id: string; created_at: string; course_id: string; doc_id: string; doc_title: string;
  scope_type?: QuizScopeType; scope_page?: number | null; attempt_number?: number;
  score: { correct: number; total: number }; questions: QuizAnswer[];
}
export interface Weakness {
  id: string; course_id: string; doc_id: string; concept_tag: string; trap_note: string;
  error_count: number; streak_correct: number; status: 'active' | 'mastered';
  source_pages: number[]; last_seen: string; manual_mastered_at?: string;
}

const dir = path.resolve(process.env.BIIBO_DATA_DIR || './data');
const historyPath = path.join(dir, 'quiz-history.json');
const weaknessPath = path.join(dir, 'learner-weakness.json');
let sessions: QuizSession[] = [];
let weaknesses: Weakness[] = [];
let updatedAt = '';
let lastIssuedTimestampMs = 0;
let timer: NodeJS.Timeout | undefined;
let dirty = false;
const saveWaiters: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
const pending = new Map<string, {
  created: number; courseId: string; docId: string; title: string; questions: QuizQuestionItem[];
  scopeType: QuizScopeType; scopePage: number | null;
}>();
const DRAFT_TTL = 24 * 60 * 60 * 1000;

function nextIsoTimestamp(): string {
  const now = Math.max(Date.now(), lastIssuedTimestampMs + 1);
  lastIssuedTimestampMs = now;
  return new Date(now).toISOString();
}

export function cleanConceptTag(raw: string): string {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  let cleaned = text.replace(/^[\[\u3010]\s*([^\[\]\u3010\u3011]+?)\s*[\]\u3011]$/, '$1').trim();
  for (let i = 0; i < 3; i++) {
    const next = cleaned
      .replace(/[\s、，,：:；;（(\-]+$/g, '')
      .replace(/\s+[a-z]$/g, '')
      .replace(/[\s]*(?:的|與|和|及|或|之|將|把|被|對|為|於|由|從|以|在)$/g, '')
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned || text;
}

function canonicalConceptKey(docId: string, rawTag: string): string {
  const normalized = cleanConceptTag(rawTag).normalize('NFKC').trim().toLowerCase();
  // Only wording variants are folded. Fuzzy similarity would merge opposites such as L1/L2 or low-pass/high-pass.
  const folded = normalized.replace(/(?<=.{2,})\s*(?:效應|現象|問題|概念|\s(?:effect|phenomenon|problem|concept))$/, '').replace(/[\s\-‐‑–_]+/g, '');
  return folded ? JSON.stringify([docId, folded]) : '';
}

function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`Unable to read ${path.basename(file)}; the file was preserved.`, { cause: error });
  }
}
function rebuild(): void {
  const manualById = new Map<string, string>();
  const manualByConcept = new Map<string, string>();
  for (const w of weaknesses) {
    if (!w.manual_mastered_at) continue;
    const prevById = manualById.get(w.id) || '';
    if (w.manual_mastered_at > prevById) manualById.set(w.id, w.manual_mastered_at);
    const conceptKey = canonicalConceptKey(w.doc_id, w.concept_tag);
    if (conceptKey) {
      const prev = manualByConcept.get(conceptKey) || '';
      if (w.manual_mastered_at > prev) manualByConcept.set(conceptKey, w.manual_mastered_at);
    }
  }
  const byConcept = new Map<string, Weakness>();
  const lastMistake = new Map<string, string>();
  const orderedSessions = sessions
    .map((s, idx) => ({ s, idx }))
    .sort((a, b) => (a.s.created_at < b.s.created_at ? -1 : a.s.created_at > b.s.created_at ? 1 : a.idx - b.idx))
    .map(({ s }) => s);
  for (const session of orderedSessions) {
    const outcomes = new Map<string, { weakness: Weakness; missed: boolean }>();
    for (const q of session.questions || []) {
      const cleanedTag = cleanConceptTag(q.concept_tag);
      const key = canonicalConceptKey(session.doc_id, cleanedTag);
      if (!key) continue;
      let w = byConcept.get(key);
      if (!w && !q.is_correct) {
        w = { id: `wk_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 20)}`, course_id: session.course_id,
          doc_id: session.doc_id, concept_tag: cleanedTag, trap_note: q.trap_note, error_count: 0,
          streak_correct: 0, status: 'active', source_pages: [], last_seen: session.created_at.slice(0, 10) };
        byConcept.set(key, w);
      }
      if (!w) continue;
      if (session.course_id) w.course_id = session.course_id;
      w.last_seen = session.created_at.slice(0, 10);
      if (!q.is_correct && cleanedTag) w.concept_tag = cleanedTag;
      if (!q.is_correct && q.trap_note) w.trap_note = q.trap_note;
      if (q.source_page && !w.source_pages.includes(q.source_page)) w.source_pages.push(q.source_page);
      if (!q.is_correct) w.error_count++;
      if (!q.is_correct) lastMistake.set(w.id, session.created_at);
      outcomes.set(key, { weakness: w, missed: !q.is_correct || outcomes.get(key)?.missed === true });
    }
    for (const { weakness, missed } of outcomes.values()) {
      weakness.streak_correct = missed ? 0 : weakness.streak_correct + 1;
      weakness.status = weakness.streak_correct >= 2 ? 'mastered' : 'active';
    }
  }
  weaknesses = [...byConcept.values()];
  for (const w of weaknesses) {
    const conceptKey = canonicalConceptKey(w.doc_id, w.concept_tag);
    const byIdAt = manualById.get(w.id) || '';
    const byConceptAt = (conceptKey && manualByConcept.get(conceptKey)) || '';
    const markedAt = byIdAt > byConceptAt ? byIdAt : byConceptAt;
    if (markedAt && (lastMistake.get(w.id) || '') <= markedAt) {
      w.manual_mastered_at = markedAt;
      w.status = 'mastered';
    }
  }
}
export function loadQuizHistory(): void {
  const history = readJson(historyPath) as { sessions?: unknown } | null;
  const profile = readJson(weaknessPath) as { weaknesses?: unknown; updated_at?: unknown } | null;
  if (history && !Array.isArray(history.sessions)) throw new Error('Invalid quiz-history.json; file preserved.');
  if (profile && !Array.isArray(profile.weaknesses)) throw new Error('Invalid learner-weakness.json; file preserved.');
  if (!history && profile && Array.isArray(profile.weaknesses) && profile.weaknesses.length)
    throw new Error('Quiz history is missing while a weakness profile exists; both files were preserved.');
  sessions = (history?.sessions || []) as QuizSession[];
  weaknesses = (profile?.weaknesses || []) as Weakness[];
  updatedAt = typeof profile?.updated_at === 'string' ? profile.updated_at : '';
  for (const s of sessions) {
    const ts = Date.parse(s.created_at);
    if (Number.isFinite(ts) && ts > lastIssuedTimestampMs) lastIssuedTimestampMs = ts;
  }
  for (const w of weaknesses) {
    if (w.manual_mastered_at) {
      const ts = Date.parse(w.manual_mastered_at);
      if (Number.isFinite(ts) && ts > lastIssuedTimestampMs) lastIssuedTimestampMs = ts;
    }
  }
  rebuild();
  if (JSON.stringify(profile?.weaknesses || []) !== JSON.stringify(weaknesses)) changed();
}
function atomicWrite(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw error;
  }
}
export function flushQuizHistory(): void {
  if (!dirty) return;
  clearTimeout(timer);
  timer = undefined;
  const waiters = saveWaiters.splice(0);
  try {
    fs.mkdirSync(dir, { recursive: true });
    atomicWrite(historyPath, { sessions });
    atomicWrite(weaknessPath, { updated_at: updatedAt, weaknesses });
    dirty = false;
    for (const waiter of waiters) waiter.resolve();
  } catch (error) {
    for (const waiter of waiters) waiter.reject(error);
    throw error;
  }
}
function scheduleSave(): void {
  clearTimeout(timer);
  timer = setTimeout(() => { try { flushQuizHistory(); } catch (error) { console.error('[quiz-history] Save failed:', error); } }, 300);
}
function changed(): void {
  rebuild();
  updatedAt = new Date().toISOString();
  dirty = true;
  scheduleSave();
}
export function waitForQuizSave(): Promise<void> {
  if (!dirty) return Promise.resolve();
  if (!timer) scheduleSave();
  return new Promise((resolve, reject) => saveWaiters.push({ resolve, reject }));
}
export function registerQuiz(
  courseId: string,
  docId: string,
  title: string,
  questions: QuizQuestionItem[],
  scopeMeta?: { scope_type?: QuizScopeType; scope_page?: number | null }
): string {
  const now = Date.now();
  for (const [id, q] of pending) if (now - q.created >= DRAFT_TTL) pending.delete(id);
  if (pending.size >= 100) pending.delete(pending.keys().next().value!);
  const id = `quiz_${crypto.randomUUID()}`;
  const scopeType: QuizScopeType =
    scopeMeta?.scope_type === 'page' || scopeMeta?.scope_type === 'weakness' ? scopeMeta.scope_type : 'full';
  const scopePage =
    typeof scopeMeta?.scope_page === 'number' && Number.isInteger(scopeMeta.scope_page) && scopeMeta.scope_page > 0
      ? scopeMeta.scope_page
      : null;
  pending.set(id, { created: now, courseId, docId, title, questions, scopeType, scopePage });
  return id;
}

function withAttemptNumbers(list: QuizSession[]): Map<string, number> {
  const byDoc = new Map<string, Array<{ id: string; created_at: string; idx: number }>>();
  list.forEach((s, idx) => {
    const arr = byDoc.get(s.doc_id) || [];
    arr.push({ id: s.id, created_at: s.created_at, idx });
    byDoc.set(s.doc_id, arr);
  });
  const numbers = new Map<string, number>();
  for (const arr of byDoc.values()) {
    arr.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.idx - b.idx));
    arr.forEach((item, i) => numbers.set(item.id, i + 1));
  }
  return numbers;
}

export function submitQuiz(id: string, answers: unknown): QuizSession {
  const existing = sessions.find(s => s.id === id);
  if (existing) {
    const attemptNumber = withAttemptNumbers(sessions).get(existing.id) ?? 1;
    return { ...existing, attempt_number: attemptNumber };
  }
  const quiz = pending.get(id);
  if (!quiz || Date.now() - quiz.created >= DRAFT_TTL) {
    pending.delete(id);
    throw Object.assign(new Error('這份測驗已失效，請重新出題。'), { status: 410 });
  }
  if (!Array.isArray(answers) || answers.length !== quiz.questions.length || answers.some(a => !Number.isInteger(a) || a < 0 || a > 3))
    throw Object.assign(new Error('請先完成所有題目。'), { status: 422 });
  const letters = ['A', 'B', 'C', 'D'];
  const questions = quiz.questions.map((q, i) => ({ q_id: q.id, concept_tag: q.concept, trap_note: q.trap_note || '', question: q.stem,
    options: [...q.options], user_answer: letters[answers[i]], correct_answer: letters[q.correct_index],
    is_correct: answers[i] === q.correct_index, source_page: q.page_ref }));
  const session: QuizSession = { id, created_at: nextIsoTimestamp(), course_id: quiz.courseId, doc_id: quiz.docId,
    doc_title: quiz.title, scope_type: quiz.scopeType, scope_page: quiz.scopePage,
    score: { correct: questions.filter(q => q.is_correct).length, total: questions.length }, questions };
  sessions.push(session); pending.delete(id); changed();
  const attemptNumber = withAttemptNumbers(sessions).get(session.id) ?? 1;
  return { ...session, attempt_number: attemptNumber };
}
export function listQuizSessions(docId?: string): QuizSession[] {
  const attemptNumbers = withAttemptNumbers(sessions);
  return sessions
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !docId || s.doc_id === docId)
    .sort((a, b) => (a.s.created_at > b.s.created_at ? -1 : a.s.created_at < b.s.created_at ? 1 : b.idx - a.idx))
    .map(({ s }) => ({ ...s, attempt_number: attemptNumbers.get(s.id) ?? 1 }));
}
export function deleteQuizSession(id: string): boolean {
  const index = sessions.findIndex(s => s.id === id);
  if (index < 0) return false;
  sessions.splice(index, 1); changed(); return true;
}
export function clearQuizSessions(docId: string): number {
  const before = sessions.length;
  sessions = sessions.filter(s => s.doc_id !== docId);
  for (const [id, draft] of pending) if (draft.docId === docId) pending.delete(id);
  if (sessions.length !== before) changed();
  return before - sessions.length;
}
export function markWeaknessMastered(id: string, docId: string): boolean {
  const weakness = weaknesses.find(w => w.id === id && w.doc_id === docId && w.status === 'active');
  if (!weakness) return false;
  weakness.manual_mastered_at = nextIsoTimestamp();
  changed();
  return true;
}
export function activeWeakness(id: string, docId: string): Weakness | undefined {
  return weaknesses.find(w => w.id === id && w.doc_id === docId && w.status === 'active');
}
export function activeWeaknesses(docId: string, limit: number): Weakness[] {
  return weaknesses
    .filter(w => w.doc_id === docId && w.status === 'active')
    .sort((a, b) => b.error_count - a.error_count || b.last_seen.localeCompare(a.last_seen))
    .slice(0, limit);
}
// UTF-8 byte limits are a conservative approximation; upgrade to model-specific tokenization if available.
export function compactText(value: string, maxBytes: number): string {
  let result = '';
  for (const char of value.replace(/\s+/g, ' ').trim()) {
    if (Buffer.byteLength(result + char, 'utf8') > maxBytes) break;
    result += char;
  }
  return result;
}
export function weaknessSummary(docId: string, limit: number, maxBytes: number): string {
  const entries = activeWeaknesses(docId, limit);
  if (!entries.length) return '';
  const perTag = Math.floor((maxBytes - 2 * (entries.length - 1)) / entries.length);
  if (perTag <= 0) return '';
  return entries.map(w => compactText(cleanConceptTag(w.concept_tag), perTag)).filter(Boolean).join('; ');
}

export function questionSummary(sessionId: string, questionId: string) {
  const session = sessions.find(s => s.id === sessionId);
  const q = session?.questions.find(item => item.q_id === questionId && !item.is_correct);
  if (!session || !q) return null;
  const wrong = q.options['ABCD'.indexOf(q.user_answer)] || '';
  const correct = q.options['ABCD'.indexOf(q.correct_answer)] || '';
  const page = `P.${q.source_page ?? '?'}`;
  const stem = compactText(q.question, 120 - Buffer.byteLength(`Q: \nWrong ${q.user_answer}: \nKey ${q.correct_answer}: \n${page}`) - 44);
  const text = `Q: ${stem}\nWrong ${q.user_answer}: ${compactText(wrong, 22)}\nKey ${q.correct_answer}: ${compactText(correct, 22)}\n${page}`;
  const searchText = [cleanConceptTag(q.concept_tag), q.question]
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 300);
  return { text, docId: session.doc_id, courseId: session.course_id, page: q.source_page, searchText };
}

export function courseWeekSummary(courseId: string, docWeeks: Map<string, number>): string {
  const stats = new Map<number, { count: number; tags: Set<string> }>();
  for (const session of sessions) {
    if (session.course_id !== courseId) continue;
    const week = docWeeks.get(session.doc_id);
    if (!week) continue;
    for (const q of session.questions) if (!q.is_correct) {
      const stat = stats.get(week) || { count: 0, tags: new Set<string>() };
      stat.count++; stat.tags.add(compactText(q.concept_tag, 18)); stats.set(week, stat);
    }
  }
  const summaries: string[] = [];
  let remaining = 30;
  for (const [week, stat] of [...stats].sort((a, b) => b[1].count - a[1].count)) {
    const sep = summaries.length ? 2 : 0;
    const prefix = `W${week}:${stat.count}`;
    const avail = remaining - sep;
    const tagBudget = Math.min(9, avail - prefix.length - 1);
    if (tagBudget <= 0) break;
    const tag = compactText([...stat.tags].join('/'), tagBudget);
    if (!tag) break;
    const entry = `${prefix} ${tag}`;
    const entryBytes = Buffer.byteLength(entry, 'utf8');
    if (sep + entryBytes > remaining) break;
    summaries.push(entry);
    remaining -= sep + entryBytes;
  }
  return summaries.join('; ');
}

/**
 * Formats active per-week (or per-stage/category) mistake counts and complete cleaned concept tags
 * for AI weakness review suggestions, excluding already-mastered weaknesses.
 */
export function courseWeekReviewSummary(
  courseId: string,
  docWeeks: Map<string, number>,
  maxBytes = 1200,
  options?: { docLabels?: Map<string, string>; trustDocMap?: boolean }
): string {
  const docLabels = options?.docLabels;
  const trustDocMap = options?.trustDocMap === true;
  const stats = new Map<string, { prefix: string; weekOrder: number; count: number; tags: Set<string> }>();

  for (const w of weaknesses) {
    if (w.status !== 'active' || w.error_count <= 0) continue;
    if (!trustDocMap && w.course_id && w.course_id !== courseId) continue;
    const week = docWeeks.get(w.doc_id);
    const label = week ? undefined : docLabels?.get(w.doc_id);
    if (!week && !label) continue;

    const key = week ? `W:${week}` : `L:${label}`;
    const prefix = week ? `W${week}` : label!;
    const stat = stats.get(key) || {
      prefix,
      weekOrder: week ?? Number.MAX_SAFE_INTEGER,
      count: 0,
      tags: new Set<string>(),
    };
    stat.count += w.error_count;
    const cleanedTag = cleanConceptTag(w.concept_tag);
    if (cleanedTag) stat.tags.add(cleanedTag);
    stats.set(key, stat);
  }

  const lines: string[] = [];
  let usedBytes = 0;
  for (const stat of [...stats.values()].sort((a, b) => b.count - a.count || a.weekOrder - b.weekOrder || a.prefix.localeCompare(b.prefix))) {
    const tagsList = [...stat.tags];
    const sep = lines.length ? 1 : 0;
    const remaining = maxBytes - usedBytes - sep;
    const header = `${stat.prefix}:${stat.count}`;
    if (lines.length && remaining < Buffer.byteLength(header, 'utf8') + 2) break;
    let line = header;
    let addedTag = false;
    for (const tag of tagsList) {
      const candidate = addedTag ? `${line} / ${tag}` : `${line} ${tag}`;
      if (Buffer.byteLength(candidate, 'utf8') > remaining) {
        if (addedTag || lines.length) break;
        line = compactText(candidate, maxBytes);
        addedTag = true;
        break;
      }
      line = candidate;
      addedTag = true;
    }
    if (!addedTag && tagsList.length) {
      if (lines.length) break;
      line = compactText(`${header} ${tagsList[0]}`, maxBytes);
    }
    line = line.trim();
    const bytes = Buffer.byteLength(line, 'utf8');
    if (lines.length && usedBytes + sep + bytes > maxBytes) break;
    lines.push(line);
    usedBytes += sep + bytes;
  }
  return lines.join('\n');
}
