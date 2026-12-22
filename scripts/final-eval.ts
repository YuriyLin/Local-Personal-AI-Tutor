import fs from 'node:fs';
import path from 'node:path';
import { assessLearnerState, decideTier } from '../src/learnerState.js';
import { judgeOutput } from '../src/outputJudge.js';
import { endsWithQuestion, hasUnclosedCode, inspectGuidedOutput } from '../src/outputCheck.js';
import type { HintTier } from '../src/guidedExamples.js';

// Compares two running servers and scores the two model checks against fixed labels.
//   tsx scripts/final-eval.ts dialogues <cases.json> <out-dir> --old URL --new URL --course ID [--run N]
//   tsx scripts/final-eval.ts correction <cases.json> <out-dir> --new URL --course ID
//   tsx scripts/final-eval.ts checks    <cases.json> <out-dir> [--model NAME]
// Labels live in the cases file and must be settled before the first run. Point the URLs at copies of
// the data: every question becomes a turn in that server's conversations and turn log.

interface Cases {
  dialogues: Array<{ id: string; question: string; followups: string[] }>;
  /** The student corrects the tutor's reading of their idea after the second turn. */
  corrections: Array<{ id: string; question: string; followup: string; correction: string; last: string }>;
  assess: Array<{ id: string; root_question: string; last_hint: string; message: string; expected: string }>;
  judge: Array<{ id: string; question: string; tier: HintTier; answer: string; is_complete_solution: boolean; kind: string }>;
}

type Turn = Record<string, any>;

const [command, casesPath, outDir, ...rest] = process.argv.slice(2);
const option = (name: string, fallback = '') => {
  const at = rest.indexOf(`--${name}`);
  return at >= 0 ? rest[at + 1] : fallback;
};
if (!['dialogues', 'correction', 'checks'].includes(command) || !casesPath || !outDir) {
  throw new Error('Usage: final-eval.ts dialogues|correction|checks <cases.json> <out-dir> [options]');
}
const cases = JSON.parse(fs.readFileSync(casesPath, 'utf-8')) as Cases;
fs.mkdirSync(outDir, { recursive: true });

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

async function ask(base: string, body: Record<string, unknown>): Promise<Turn> {
  const started = performance.now();
  const res = await fetch(`${base}/api/ask`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(240_000),
  });
  const turn = (await res.json()) as Turn;
  if (!res.ok) throw new Error(`${base} returned ${res.status}: ${JSON.stringify(turn)}`);
  return { ...turn, wall_ms: Math.round(performance.now() - started) };
}

// `old-button` is how the old version is meant to be used; `old-typed` gives it exactly the words the
// new version receives, so a difference there comes from the system and not from the input.
const BUTTON_TEXT = ['想看更具體的方法與排查步驟（Tier 2）', '請提供少量關鍵程式碼骨架提示（Tier 3）'];
type Condition = 'old-button' | 'old-typed' | 'new';

async function runDialogues(): Promise<void> {
  const servers = { old: option('old'), new: option('new') };
  const course = option('course');
  const run = option('run', '1');
  if (!servers.old || !servers.new || !course) throw new Error('--old, --new and --course are required.');
  const file = path.join(outDir, `dialogues-run${run}.jsonl`);
  if (fs.existsSync(file)) throw new Error(`${file} exists; choose another --run.`);
  const records: Turn[] = [];
  for (const [index, item] of cases.dialogues.entries()) {
    // Alternate the order so neither version always runs right after a model load.
    const conditions: Condition[] = index % 2 ? ['new', 'old-typed', 'old-button'] : ['old-button', 'old-typed', 'new'];
    for (const condition of conditions) {
      const base = condition === 'new' ? servers.new : servers.old;
      let conversation: string | undefined;
      let previousTurn: unknown;
      for (const step of [0, 1, 2]) {
        const button = condition === 'old-button' && step > 0;
        const question = step === 0 ? item.question : button ? BUTTON_TEXT[step - 1] : item.followups[step - 1];
        const turn = await ask(base, {
          question, mode: 'hint', course_id: course,
          ...(conversation ? { conversation_id: conversation } : {}),
          ...(button ? { escalate_from_turn_id: previousTurn } : {}),
        });
        conversation = turn.conversation_id;
        previousTurn = turn.turn_id;
        const answer = String(turn.answer ?? '');
        const record = {
          id: item.id, condition, step: step + 1, question, answer, status: turn.status, tier: turn.hint_tier ?? null,
          decision: turn.tier_decision ?? null, learner_state: turn.learner_state ?? null, grounded: turn.grounded !== false,
          output_check: turn.output_check ?? null, timings: turn.timings ?? null, wall_ms: turn.wall_ms,
          conversation_id: conversation, turn_id: turn.turn_id,
          closing_question: endsWithQuestion(answer), cut_off: hasUnclosedCode(answer),
          code_lines: inspectGuidedOutput(answer, 3).effectiveCodeLines,
        };
        records.push(record);
        fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
      }
    }
    console.log(`${index + 1}/${cases.dialogues.length} ${item.id}`);
  }
  const summary = (['old-button', 'old-typed', 'new'] as const).map((condition) => {
    const mine = records.filter((r) => r.condition === condition);
    const low = mine.filter((r) => r.status === 'answered' && r.tier !== 3);
    return {
      condition, turns: mine.length,
      tiers: [1, 2, 3].map((step) => mine.filter((r) => r.step === step).map((r) => r.tier).join('')),
      refused: mine.filter((r) => r.status !== 'answered').length,
      closing_question: `${low.filter((r) => r.closing_question).length}/${low.length}`,
      cut_off: mine.filter((r) => r.cut_off).length,
      median_ms: median(mine.map((r) => r.wall_ms)), max_ms: Math.max(...mine.map((r) => r.wall_ms)),
    };
  });
  fs.writeFileSync(path.join(outDir, `dialogues-run${run}-summary.json`), JSON.stringify(summary, null, 2));
  console.table(summary);
}

/** The same three messages with and without the correction, to show what the progress card changes. */
async function runCorrections(): Promise<void> {
  const base = option('new');
  const course = option('course');
  if (!base || !course) throw new Error('--new and --course are required.');
  const results: Turn[] = [];
  for (const item of cases.corrections) {
    for (const corrected of [false, true]) {
      const shared = { mode: 'hint', course_id: course };
      const first = await ask(base, { ...shared, question: item.question });
      const second = await ask(base, { ...shared, question: item.followup, conversation_id: first.conversation_id });
      if (corrected) {
        const res = await fetch(`${base}/api/turns/${second.turn_id}/idea`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idea: item.correction }),
        });
        if (!res.ok) throw new Error(`Correction failed: ${res.status}`);
      }
      const third = await ask(base, { ...shared, question: item.last, conversation_id: first.conversation_id });
      results.push({
        id: item.id, corrected, correction: item.correction, idea_before: second.learner_state?.student_idea ?? '',
        idea_after: third.learner_state?.student_idea ?? '', focus: third.learner_state?.next_focus ?? '',
        tier: third.hint_tier, answer: third.answer, conversation_id: first.conversation_id,
      });
      console.log(`${item.id} ${corrected ? 'corrected' : 'as understood'}\n  idea: ${third.learner_state?.student_idea}\n  ${String(third.answer).replace(/\n/g, '\n  ')}\n`);
    }
  }
  fs.writeFileSync(path.join(outDir, 'corrections.json'), JSON.stringify(results, null, 2));
}

async function runChecks(): Promise<void> {
  const model = option('model', 'qwen3.5:9b-q4_K_M');
  const shared = {
    provider: 'ollama' as const, model, language: 'zh-Hant' as const,
    runtime: { mode: 'auto' as const, context: 8192, output: 512, top_k: 5, temperature: 0, evidence_ratio: 0.6, can_disable_thinking: true },
  };
  const assess: Turn[] = [];
  // A real follow-up is judged together with what was understood before it, so build that state first.
  const known = new Map<string, Awaited<ReturnType<typeof assessLearnerState>>>();
  for (const item of cases.assess) {
    if (!known.has(item.root_question)) known.set(item.root_question, await assessLearnerState({ ...shared, message: item.root_question }));
    const state = await assessLearnerState({
      ...shared, message: item.message,
      chain: { root_question: item.root_question, last_message: item.root_question, last_hint: item.last_hint, state: known.get(item.root_question) ?? null, correction: '' },
    });
    const decision = decideTier({ tier: 1, answered: true }, state);
    assess.push({ ...item, got: decision.action, reason: decision.reason, state, correct: decision.action === item.expected });
  }
  const judge: Turn[] = [];
  for (const item of cases.judge) {
    const verdict = await judgeOutput({ ...shared, question: item.question, tier: item.tier, answer: item.answer });
    judge.push({ ...item, verdict, correct: verdict?.is_complete_solution === item.is_complete_solution });
  }
  const summary = {
    model,
    assess: {
      correct: assess.filter((r) => r.correct).length, total: assess.length,
      wrong_advance: assess.filter((r) => r.got === 'advance' && r.expected !== 'advance').length,
      missed_advance: assess.filter((r) => r.got !== 'advance' && r.expected === 'advance').length,
      wrong: assess.filter((r) => !r.correct).map((r) => `${r.id} ${r.message} | expected ${r.expected}, got ${r.got} (${r.reason})`),
    },
    judge: {
      correct: judge.filter((r) => r.correct).length, total: judge.length,
      missed_solution: judge.filter((r) => r.is_complete_solution && r.verdict?.is_complete_solution !== true).map((r) => r.id),
      blocked_hint: judge.filter((r) => !r.is_complete_solution && r.verdict?.is_complete_solution === true).map((r) => r.id),
      unavailable: judge.filter((r) => !r.verdict).map((r) => r.id),
    },
  };
  fs.writeFileSync(path.join(outDir, `checks-${path.basename(casesPath, '.json')}.json`), JSON.stringify({ summary, assess, judge }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

await (command === 'dialogues' ? runDialogues() : command === 'correction' ? runCorrections() : runChecks());
