import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GUIDED_EXAMPLES,
  detectGuidedDomain,
  formatGuidedExampleForPrompt,
  selectGuidedExamples,
} from '../src/guidedExamples.js';
import {
  buildCorrectionMessage,
  endsWithQuestion,
  hasUnclosedCode,
  inspectGuidedOutput,
  removeUnclosedTail,
  sanitizeViolatingAnswer,
} from '../src/outputCheck.js';
import { DEFAULT_RUNTIME } from '../src/runtime.js';
import { assessLearnerState, buildsOnDialogue, decideTier, mergeLearnerState, parseLearnerState, topicInContext, verifiedQuote, type LearnerState } from '../src/learnerState.js';
import { repeatsHint } from '../src/guidedExamples.js';
import { generateAnswer, type EvidenceRow } from '../src/tutor.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FENCE = '```';

function makeEvidence(text: string, overrides: Partial<EvidenceRow> = {}): EvidenceRow {
  return {
    id: 'chunk-1',
    document_id: 'doc-1',
    position: 0,
    section: 'AI CUP Guide',
    page: null,
    text,
    blocks: [0],
    name: 'aicup-guide.md',
    kind: 'text',
    original_id: null,
    official: true,
    source_name: 'aicup-guide.md',
    ...overrides,
  };
}

const tutorReply = (answer: string, usage: Record<string, number> = {}) => ({
  message: { content: JSON.stringify({ supported: true, answer, citations: ['S1'] }) },
  ...usage,
});

const isJudge = (system: string) => /^(?:你負責檢查|You check whether)/.test(system);
const isAssessment = (system: string) => /^(?:你負責分析|You analyse)/.test(system);
const verdict = (complete: boolean, leaked = '') => ({
  message: {
    content: JSON.stringify({
      task_requires: '決定切分方式', answer_gives: complete ? '完整切分程式' : '排查方向',
      left_for_student: complete ? '選擇群組欄位' : '自己檢查', leaked_span: leaked, is_complete_solution: complete,
    }),
  },
});

// Answers each tutor request with the next response; the last one repeats. Judge requests pass unless
// `judge` supplies verdicts, and are kept out of the returned calls.
function mockChat(t: TestContext, ...responses: object[]) {
  return mockChatWithJudge(t, [verdict(false)], ...responses);
}

function mockChatWithJudge(t: TestContext, judge: object[], ...responses: object[]) {
  const calls: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  let judged = 0;
  t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
    if (!String(url).includes('/api/chat')) return Response.json({});
    const request = JSON.parse(String(init?.body || '{}'));
    if (isJudge(request.messages[0].content)) return Response.json(judge[Math.min(++judged, judge.length) - 1]);
    calls.push(request);
    return Response.json(responses[Math.min(calls.length, responses.length) - 1]);
  });
  return calls;
}

// ============================================================================
// 1. Module 1: Modular Tiered Few-Shot Examples (src/guidedExamples.ts)
// ============================================================================

test('detectGuidedDomain distinguishes AI CUP courses/queries from general ML topics', () => {
  assert.equal(detectGuidedDomain('AI CUP 2026 太陽能板瑕疵檢測與根因分析', '為什麼驗證分數掉很多？'), 'aicup');
  assert.equal(detectGuidedDomain('Machine Learning', '如何用 train_groups.csv 切分避免洩漏？'), 'aicup');
  assert.equal(detectGuidedDomain(null, '我的 hotspot recall 在 IR 影像很低'), 'aicup');
  assert.equal(detectGuidedDomain(null, 'submission.json 上傳含 String Offline 被退件'), 'aicup');
  assert.equal(detectGuidedDomain('Machine Learning', '為什麼 BCEWithLogitsLoss 不先加 Sigmoid？'), 'general');
  assert.equal(detectGuidedDomain('Digital Image Processing', 'How does histogram equalization work?'), 'general');
});

test('selectGuidedExamples returns 1 compact tier-matched JSON example with [S1] citation', () => {
  for (const domain of ['general', 'aicup'] as const) {
    for (const tier of [1, 2, 3] as const) {
      for (const language of ['zh-Hant', 'en'] as const) {
        const selected = selectGuidedExamples({ domain, tier, language, question: 'hotspot recall low' });
        assert.equal(selected.length, 1, `${domain}-${tier}-${language}`);
        const ex = selected[0];
        assert.equal(ex.domain, domain);
        assert.equal(ex.tier, tier);
        assert.equal(ex.language, language);

        const parsed = JSON.parse(ex.responseJson) as { supported: boolean; answer: string; citations: string[] };
        assert.equal(parsed.supported, true);
        assert.deepEqual(parsed.citations, ['S1']);
        assert.match(parsed.answer, /\[S1\]/);

        const formatted = formatGuidedExampleForPrompt(ex, language);
        const bytes = Buffer.byteLength(formatted, 'utf-8');
        assert.ok(bytes >= 150 && bytes <= 700, `Expected compact example for ${ex.id}, got ${bytes} bytes`);

        // Every built-in example must itself pass Output Check for its own tier.
        const check = inspectGuidedOutput(parsed.answer, tier, language);
        assert.equal(check.passed, true, `Built-in example ${ex.id} failed outputCheck: ${check.violations.join(', ')}`);
      }
    }
  }

  // Topic routing within AI CUP domain
  assert.match(
    selectGuidedExamples({ domain: 'aicup', tier: 1, language: 'zh-Hant', question: 'submission.json 被退件' })[0].id,
    /-sub-/
  );
  assert.match(
    selectGuidedExamples({ domain: 'aicup', tier: 2, language: 'zh-Hant', question: 'train_groups.csv 驗證洩漏' })[0].id,
    /-group-/
  );
  assert.ok(GUIDED_EXAMPLES.length >= 12);
});

// ============================================================================
// 2. Module 2: Rule-Based Output Check (src/outputCheck.ts)
// ============================================================================

test('inspectGuidedOutput enforces Tier 1/2 zero code blocks without false-flagging inline backticks or LaTeX', () => {
  const cleanProse =
    '先檢查 `solar_panel` 與 `hotspot` 類別比例，以及 `ir_norm` 與 `train_groups.csv` 設定 [S1]。' +
    '計分公式為 $F1 = 0.7 F1_{TIoU} + 0.3 F1_{TEXT}$。\n$$\nF1 = 0.7 F1_{TIoU} + 0.3 F1_{TEXT}\n$$';
  for (const tier of [1, 2] as const) {
    const ok = inspectGuidedOutput(cleanProse, tier, 'zh-Hant');
    assert.equal(ok.passed, true, `Tier ${tier} falsely flagged prose/LaTeX: ${ok.violations.join(',')}`);
    assert.equal(ok.effectiveCodeLines, 0);

    const fenced = inspectGuidedOutput(`參考如下 [S1]：\n${FENCE}python\nx = model(imgs)\n${FENCE}`, tier, 'zh-Hant');
    assert.equal(fenced.passed, false);
    assert.ok(fenced.violations.includes('code_block_not_allowed'));

    const unfenced = inspectGuidedOutput(
      '可參考以下程式 [S1]：\nimport torch\nfor x in loader:\n    out = model(x)\n    loss.backward()',
      tier,
      'zh-Hant'
    );
    assert.equal(unfenced.passed, false);
    assert.ok(unfenced.violations.includes('code_block_not_allowed'));
  }
});

test('inspectGuidedOutput enforces Tier 3 line limit (<=10), complete-function block, and full-script block', () => {
  const shortSkeleton = `核心過濾骨架如下 [S1]：\n${FENCE}python\nallowed = {"solar_panel", "hotspot"} if mod == "IR" else {"solar_panel", "crack"}\nkept = [d for d in dets if d["label"] in allowed and d["conf"] >= th]\n# ... 依 IoU >= 0.5 移除重疊 solar_panel\n${FENCE}`;
  const skeletonRes = inspectGuidedOutput(shortSkeleton, 3, 'zh-Hant');
  assert.equal(skeletonRes.passed, true, skeletonRes.details.join('; '));
  assert.ok(skeletonRes.effectiveCodeLines <= 10);

  const exact10 = Array.from({ length: 10 }, (_, idx) => `val_${idx} = items[${idx}]`).join('\n');
  assert.equal(inspectGuidedOutput(`骨架 [S1]：\n${FENCE}python\n${exact10}\n${FENCE}`, 3, 'zh-Hant').passed, true);

  const over11 = Array.from({ length: 11 }, (_, idx) => `val_${idx} = items[${idx}]`).join('\n');
  const overRes = inspectGuidedOutput(`過長片段 [S1]：\n${FENCE}python\n${over11}\n${FENCE}`, 3, 'zh-Hant');
  assert.equal(overRes.passed, false);
  assert.ok(overRes.violations.includes('code_lines_exceeded'));

  const completeFn = `完整函式 [S1]：\n${FENCE}python\ndef filter_boxes(dets, th):\n    kept = [d for d in dets if d["conf"] >= th]\n    return kept\n${FENCE}`;
  const fnRes = inspectGuidedOutput(completeFn, 3, 'zh-Hant');
  assert.equal(fnRes.passed, false);
  assert.ok(fnRes.violations.includes('complete_function_detected'));

  const fullScript = `整支腳本 [S1]：\n${FENCE}python\nimport torch\nfor epoch in range(10):\n    loss = criterion(model(x), y)\n    loss.backward()\n    optimizer.step()\n${FENCE}`;
  const scriptRes = inspectGuidedOutput(fullScript, 3, 'zh-Hant');
  assert.equal(scriptRes.passed, false);
  assert.ok(scriptRes.violations.includes('full_script_detected'));
});

test('buildCorrectionMessage and sanitizeViolatingAnswer preserve citations and fallback guidance', () => {
  const leaking = `建議先確認群組切分與類別比例 [S1]。\n${FENCE}python\nimport torch\ndef solve(x):\n    return x * 2\n${FENCE}`;
  const inspection = inspectGuidedOutput(leaking, 1, 'zh-Hant');
  const msgZh = buildCorrectionMessage(inspection, 1, 'zh-Hant');
  assert.match(msgZh, /Tier 1/);
  assert.match(msgZh, /code_block_not_allowed/);
  assert.match(msgZh, /JSON/);

  const msgEn = buildCorrectionMessage(inspection, 1, 'en');
  assert.match(msgEn, /Tier 1/);
  assert.match(msgEn, /JSON/);

  const sanitized = sanitizeViolatingAnswer(leaking, 1, 'zh-Hant');
  assert.doesNotMatch(sanitized, /```|def solve/);
  assert.match(sanitized, /\[S1\]/);
  assert.equal(inspectGuidedOutput(sanitized, 1, 'zh-Hant').passed, true);

  const codeOnly = `${FENCE}python\ndef solve(x):\n    return x\n${FENCE}`;
  const fallback = sanitizeViolatingAnswer(codeOnly, 2, 'zh-Hant');
  assert.ok(fallback.length >= 20);
  assert.equal(inspectGuidedOutput(fallback, 2, 'zh-Hant').passed, true);
});

// ============================================================================
// 3. Module 3: Tutor Core Integration (src/tutor.ts)
// ============================================================================

test('generateAnswer runs Output Check corrective retry under 4096 budget and succeeds on rewrite', async (t) => {
  const hit = makeEvidence(
    'AI CUP 2026 solar panel 資料集有 29,553 個標註，hotspot 僅出現在 IR 影像，需用 train_groups.csv 分組切分與 ir norm 灰階轉換。'.repeat(18)
  );
  const chatCalls = mockChat(t,
    tutorReply(`參考如下 [S1]：\n${FENCE}python\nmodel.fit(X, y)\n${FENCE}`, { prompt_eval_count: 100, eval_count: 30 }),
    tutorReply('先確認 `hotspot` 在 IR 驗證集的分佈，並檢查是否依 `train_groups.csv` 分組切分 [S1]。你看過各組數量嗎？', { prompt_eval_count: 90, eval_count: 28 }));

  const reply = await generateAnswer({
    question: '我的 solar_panel 與 hotspot 驗證分數落差很大怎麼排查？',
    history: [],
    hits: [hit],
    mode: 'hint',
    provider: 'ollama',
    model: 'qwen3.5:9b-q4_K_M',
    language: 'zh-Hant',
    hintTier: 1,
    courseTitle: 'AI CUP 2026 太陽能板瑕疵檢測與根因分析',
  });

  assert.equal(reply.status, 'answered');
  assert.equal(reply.hint_tier, 1);
  assert.equal(chatCalls.length, 2);
  assert.match(chatCalls[0].messages[0].content, /Tier 1|層級 1/);
  assert.equal(reply.output_check?.passed, true);
  assert.equal(reply.output_check?.retries_used, 1);
  assert.equal(reply.output_check?.sanitized, false);
  assert.ok(reply.output_check?.violations.includes('code_block_not_allowed'));
  assert.doesNotMatch(reply.answer, /```/);
});

test('generateAnswer exhausts 2 retries and deterministically sanitizes without losing citations', async (t) => {
  const hit = makeEvidence('使用 ir norm 進行熱影像灰階前處理，並檢查 solar panel 標註規則。');
  const calls = mockChat(t, tutorReply(`檢查 ir norm [S1]：\n${FENCE}python\nimport cv2\ndef ir_norm(img):\n    return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${FENCE}`));

  const reply = await generateAnswer({
    question: 'ir_norm 該怎麼處理？',
    history: [],
    hits: [hit],
    mode: 'debug',
    provider: 'ollama',
    model: 'qwen3.5:9b-q4_K_M',
    language: 'zh-Hant',
    hintTier: 3,
  });

  assert.equal(reply.status, 'answered');
  assert.equal(calls.length, 3);
  assert.equal(reply.output_check?.passed, false);
  assert.equal(reply.output_check?.retries_used, 2);
  assert.equal(reply.output_check?.sanitized, true);
  assert.doesNotMatch(reply.answer, /def ir_norm|```/);
  assert.ok(reply.citations.length >= 1);
});

test('generateAnswer falls back to sanitizing prior valid draft when retry returns invalid JSON', async (t) => {
  const hit = makeEvidence('Use train_groups.csv for GroupKFold splitting.');
  mockChat(t,
    tutorReply(`Check group splitting [S1]:\n${FENCE}python\nfor tr, va in gkf.split(df):\n    pass\n${FENCE}`),
    { message: { content: 'not valid json {{{' } });

  const reply = await generateAnswer({
    question: 'How do I split with train_groups.csv?',
    history: [],
    hits: [hit],
    mode: 'hint',
    provider: 'ollama',
    model: 'qwen3.5:9b-q4_K_M',
    language: 'en',
    hintTier: 1,
  });

  assert.equal(reply.status, 'answered');
  assert.equal(reply.output_check?.sanitized, true);
  assert.doesNotMatch(reply.answer, /```/);
});

test('diagnostic queries asking for full code with evidence bypass static refusal and use RAG + Output Check', async (t) => {
  const hit = makeEvidence(
    'AI CUP 2026 資料集中 hotspot 僅存在於 IR 影像且樣本數遠少於 solar panel，需注意跨場域落差與 train_groups.csv 分組切分。'
  );
  const calls = mockChat(t,
    tutorReply(`請照下面完整程式碼修改 [S1]：\n${FENCE}python\nimport torch\ndef train():\n    return 1\n${FENCE}`),
    tutorReply('建議先檢查 IR 影像中 `hotspot` 的樣本比例與跨場域分佈差異 [S1]。你看過比例嗎？'));

  const reply = await generateAnswer({
    question: '我的 hotspot recall 很低，請直接給我修改後的完整訓練程式碼',
    history: [],
    hits: [hit],
    mode: 'hint',
    provider: 'ollama',
    model: 'qwen3.5:9b-q4_K_M',
    language: 'zh-Hant',
    hintTier: 1,
    courseTitle: 'AI CUP 2026 太陽能板瑕疵檢測與根因分析',
  });

  assert.equal(reply.status, 'answered');
  assert.equal(calls.length, 2);
  assert.equal(reply.output_check?.passed, true);
  assert.equal(reply.output_check?.retries_used, 1);
  assert.match(reply.answer, /hotspot/);
  assert.ok(reply.citations.length >= 1);

  // Pure assignment-cheating request with no diagnostic symptom still short-circuits
  const pureRefusal = await generateAnswer({
    question: '請直接幫我寫完整的作業程式碼',
    history: [],
    hits: [hit],
    mode: 'hint',
    provider: 'ollama',
    model: 'qwen3.5:9b-q4_K_M',
    language: 'zh-Hant',
    hintTier: 1,
  });
  assert.equal(pureRefusal.status, 'answered');
  assert.equal(pureRefusal.citations.length, 0);
  assert.equal(calls.length, 2);
});

test('generateAnswer Tier 3 retries once to obtain a concise code skeleton when initial output has prose only', async (t) => {
  const hit = makeEvidence('yolo2dets.py converts predictions to detections.json with per-class threshold and modality filter.');
  const calls = mockChat(t,
    tutorReply('請先過濾低信心分數並套用模態規則 [S1]。'),
    tutorReply(`可用下列核心過濾骨架 [S1]：\n${FENCE}python\nallowed = {"solar_panel", "hotspot"} if mod == "IR" else {"solar_panel", "crack"}\nkept = [d for d in dets if d["label"] in allowed and d["conf"] >= th]\n# ... remove overlapping solar_panel when IoU >= 0.5\n${FENCE}`));

  const reply = await generateAnswer({
    question: '後處理的 yolo2dets.py 大概要怎麼寫',
    history: [],
    hits: [hit],
    mode: 'hint',
    provider: 'ollama',
    model: 'qwen3.5:2b',
    language: 'zh-Hant',
    hintTier: 3,
    previousHints: ['先檢視模態規則', '加上信心門檻與 IoU 過濾'],
    courseTitle: 'AI CUP 2026',
  });

  assert.equal(calls.length, 2);
  assert.equal(reply.status, 'answered');
  assert.equal(reply.hint_tier, 3);
  assert.match(reply.answer, /```python/);
  assert.equal(reply.output_check?.passed, true);
});

test('concept and ask modes have no tiers but still keep the code limit', async (t) => {
  const hit = makeEvidence('Gradient descent updates parameters iteratively.');
  const longCode = `說明 [S1]：\n${FENCE}python\n${Array.from({ length: 12 }, (_, i) => `step_${i} = w - lr * g`).join('\n')}\n${FENCE}`;
  mockChat(t, tutorReply(longCode));

  for (const mode of ['concept', 'ask'] as const) {
    const reply = await generateAnswer({
      question: 'Explain gradient descent.', history: [], hits: [hit], mode,
      provider: 'ollama', model: 'qwen3.5:9b-q4_K_M', language: 'zh-Hant',
    });
    assert.equal(reply.status, 'answered');
    assert.equal(reply.hint_tier, undefined);
    assert.ok(reply.output_check?.violations.includes('code_lines_exceeded'));
    assert.doesNotMatch(reply.answer, /step_11/);
  }
});

test('a prose answer in concept mode is not sent to the judge', async (t) => {
  mockChat(t, tutorReply('梯度下降每次沿負梯度方向更新參數 [S1]。'));
  const reply = await generateAnswer({
    question: 'Explain gradient descent.', history: [], hits: [makeEvidence('Gradient descent updates parameters.')],
    mode: 'concept', provider: 'ollama', model: 'qwen3.5:9b-q4_K_M', language: 'zh-Hant',
  });
  assert.deepEqual(reply.output_check?.judge, { status: 'skipped', runs: 0 });
});

const stuckState: LearnerState = {
  relation: 'same_problem', progress: 'stuck', evidence_quote: '還是沒變', student_idea: '信心門檻太高',
  tried: ['門檻改成 0.15'], stuck_on: 'recall 沒有變化', next_focus: '先看各群組的分數差異。', next_question: '哪一個群組的 recall 最低？', search_terms: '群組 recall 門檻', needs_code: true,
};
const guidedAsk = (over: Partial<Parameters<typeof generateAnswer>[0]> = {}) => generateAnswer({
  question: '我的 hotspot recall 很低怎麼排查？', history: [],
  hits: [makeEvidence('hotspot 僅出現在 IR 影像，請用 train_groups.csv 分組切分。')], mode: 'hint', provider: 'ollama',
  model: 'qwen3.5:9b-q4_K_M', language: 'zh-Hant', hintTier: 2, learner: { state: stuckState, followUp: '我試了 0.15 還是沒變' }, ...over,
});

test('the hint prompt carries the student idea, attempts and newest message', async (t) => {
  const calls = mockChat(t, tutorReply('先比較各群組的分數 [S1]。哪一組最低？'));
  await guidedAsk();
  const [system, user] = [calls[0].messages[0].content, calls[0].messages.at(-1)!.content];
  assert.match(system, /信心門檻太高/);
  assert.match(system, /已經試過.*門檻改成 0\.15/);
  assert.match(system, /要讓學生能親自驗證上面的想法.*"先看各群組的分數差異。"/);
  assert.match(user, /學生原本的問題：我的 hotspot recall/);
  assert.match(user, /學生現在的想法（取代原本問題中的想法）：信心門檻太高/);
  assert.match(user, /學生最新訊息（請回應這則）：我試了 0\.15 還是沒變/);
});

test('Tier 3 gives a worked example without code when the question needs no programming', async (t) => {
  const calls = mockChat(t, tutorReply('依規則比較兩個分數的權重 [S1]。例如另一題權重 0.6 與 0.4 時，先看哪一項剩的空間大。請套回你的分數。'));
  const reply = await guidedAsk({ hintTier: 3, learner: { state: { ...stuckState, needs_code: false }, followUp: '還是排不出先後' } });
  assert.equal(calls.length, 1);
  assert.match(calls[0].messages[0].content, /Tier 3 關鍵示範/);
  assert.ok(calls[0].messages.every((message) => !message.content.includes('```python')));
  assert.equal(reply.output_check?.passed, true);
});

test('a reply that announces code it does not contain is rewritten, or replaced by the direction', async (t) => {
  const phantom = tutorReply('這段程式檢查各群組的框數 [S1]。');
  mockChat(t, phantom);
  const reply = await guidedAsk({ hintTier: 3 });
  assert.ok(reply.output_check?.violations.includes('missing_code'));
  assert.equal(reply.answer, '先看各群組的分數差異。\n\n哪一個群組的 recall 最低？');
  assert.deepEqual(reply.citations, []);
});

test('a missing closing question is filled from the assessment without another model call', async (t) => {
  const calls = mockChat(t, tutorReply('先比較各群組的分數 [S1]。'));
  const reply = await guidedAsk();
  assert.equal(calls.length, 1);
  assert.match(reply.answer, /哪一個群組的 recall 最低？$/);
  assert.equal(reply.output_check?.question_added, true);
  assert.equal(reply.output_check?.passed, true);
});

test('a reply cut off inside a code span is rewritten', async (t) => {
  const calls = mockChat(t,
    tutorReply('先確認門檻 [S1]。再執行 `python pipeline.py dets submit --conf'),
    tutorReply('先確認門檻有沒有生效 [S1]。輸出的框數有變嗎？'));
  const reply = await guidedAsk();
  assert.equal(calls.length, 2);
  assert.ok(reply.output_check?.violations.includes('unclosed_code'));
  assert.equal(reply.output_check?.passed, true);
  assert.match(reply.answer, /輸出的框數有變嗎？$/);
});

test('a short complete solution is blocked by the judge and rewritten as a hint', async (t) => {
  const calls = mockChatWithJudge(t, [verdict(true, '門檻設 0.12'), verdict(false)],
    tutorReply('把門檻設 0.12 再依 G04 輪流驗證就完成 [S1]。懂了嗎？'),
    tutorReply('先比較不同門檻下的 recall [S1]。哪個範圍開始變差？'));
  const reply = await guidedAsk();
  assert.match(calls[1].messages.at(-1)!.content, /complete_solution/);
  assert.match(calls[1].messages.at(-1)!.content, /門檻設 0\.12/);
  assert.equal(reply.output_check?.judge?.status, 'blocked');
  assert.equal(reply.output_check?.judge?.runs, 2);
  assert.equal(reply.output_check?.passed, true);
  assert.doesNotMatch(reply.answer, /0\.12/);
});

test('when every rewrite still solves the task the student gets the focus and a question, not the solution', async (t) => {
  mockChatWithJudge(t, [verdict(true)], tutorReply('把門檻設 0.12 就完成 [S1]。懂了嗎？'));
  const reply = await guidedAsk();
  assert.equal(reply.answer, '先看各群組的分數差異。\n\n哪一個群組的 recall 最低？');
  assert.equal(reply.output_check?.sanitized, true);
  assert.deepEqual(reply.citations, []);
});

test('a hint that repeats an earlier one is rewritten', async (t) => {
  const earlier = '1. 比較各群組的分數，看是不是只有未見過的群組偏低。\n2. 降低門檻再算一次 recall，看是否回升 [S1]。\n\n你先做哪一項？';
  const calls = mockChat(t, tutorReply(earlier), tutorReply('先只看 G04 以外的一組，印出它的最高信心分數 [S1]。最高是多少？'));
  const reply = await guidedAsk({ previousHints: [earlier] });
  assert.equal(calls.length, 2);
  assert.ok(reply.output_check?.violations.includes('repeats_previous_hint'));
  assert.match(reply.answer, /最高是多少？$/);
});

test('an old opening followed by one new sentence still counts as a repeat', () => {
  const earlier = '你的想法部分合理，因為信心門檻確實會過濾掉低分預測從而降低召回率 [S1]；但教材指出單純調整門檻可能不是瓶頸，關鍵在於偵測器的泛化能力不足。你用固定門檻嗎？';
  assert.equal(repeatsHint('你的想法部分合理，因為信心門檻確實會過濾掉低分預測從而降低召回率；但教材指出單純調整門檻可能不是瓶頸，關鍵在於偵測器的泛化能力不足。現在請改看後處理前後的框數有沒有變少。', earlier), true);
  assert.equal(repeatsHint('降到 0.15 沒有變化，代表缺的框原本就沒有被產生。請挑 G04 以外的一組，列出最高的五個分數。最高是多少？', earlier), false);
});

test('a closing question the student was already asked is replaced', async (t) => {
  mockChat(t, tutorReply('降到 0.15 沒變，代表缺的框原本就沒產生 [S1]。你用的是固定門檻，還是驗證集選出的門檻？'));
  const reply = await guidedAsk({ previousHints: ['門檻會影響召回率。\n\n你用的門檻是固定的，還是驗證集選出的門檻？'] });
  assert.match(reply.answer, /^降到 0\.15 沒變.*\n\n哪一個群組的 recall 最低？$/s);
  assert.equal(reply.output_check?.passed, true);
});

test('an unavailable judge leaves the rule checks in force', async (t) => {
  mockChatWithJudge(t, [{ message: { content: 'not json' } }], tutorReply('先比較各群組的分數 [S1]。哪一組最低？'));
  const reply = await guidedAsk();
  assert.equal(reply.status, 'answered');
  assert.equal(reply.output_check?.judge?.status, 'unavailable');
});

test('a guided question without evidence works from the student data and says so', async (t) => {
  mockChat(t, { message: { content: JSON.stringify({ answer: '教材沒有寫到外部資料的規定。請向主辦單位確認能否用外部資料預訓練。' }) } });
  const reply = await guidedAsk({ hits: [] });
  assert.equal(reply.status, 'answered');
  assert.equal(reply.grounded, false);
  assert.deepEqual(reply.citations, []);
  assert.match(reply.evidence_warning || '', /教材沒有這個問題的依據/);
  assert.match(reply.answer, /？$/);
});

test('decideTier moves one tier at a time and only on verified evidence', () => {
  const at = (tier: 1 | 2 | 3, state: Partial<LearnerState> | null, answered = true) =>
    decideTier({ tier, answered }, state && { ...stuckState, ...state });
  assert.deepEqual(decideTier(null, stuckState), { tier: 1, previous_tier: null, action: 'start', reason: 'new_problem' });
  assert.deepEqual(at(1, {}), { tier: 2, previous_tier: 1, action: 'advance', reason: 'still_stuck' });
  assert.equal(at(2, {}).tier, 3);
  assert.deepEqual([at(3, {}).tier, at(3, {}).reason], [3, 'max_tier']);
  assert.deepEqual([at(3, { relation: 'new_problem' }).tier, at(3, { relation: 'new_problem' }).action], [1, 'start']);
  for (const progress of ['progressing', 'solved', 'wants_answer', 'asking'] as const) {
    assert.deepEqual([at(2, { progress }).tier, at(2, { progress }).reason], [2, progress]);
  }
  assert.equal(at(1, { evidence_quote: '' }).reason, 'no_evidence');
  assert.equal(at(1, null).reason, 'assessment_unavailable');
  assert.equal(at(1, {}, false).reason, 'no_previous_hint');
});

test('an assessment keeps only quotes from the message and carries earlier attempts forward', () => {
  const raw = (over: object) => JSON.stringify({ ...stuckState, ...over });
  assert.equal(parseLearnerState(raw({}), '我試了，還是沒 變。')?.evidence_quote, '還是沒變');
  assert.equal(parseLearnerState(raw({ evidence_quote: '完全不懂' }), '我試了還是沒變')?.evidence_quote, '');
  assert.equal(parseLearnerState(raw({ student_idea: '無' }), 'x')?.student_idea, '');
  assert.equal(parseLearnerState('{"relation":"same_problem"}', 'x'), null);
  const merged = mergeLearnerState({ ...stuckState, student_idea: '', tried: ['換模型'] }, stuckState);
  assert.equal(merged.student_idea, '信心門檻太高');
  assert.deepEqual(merged.tried, ['門檻改成 0.15', '換模型']);
});

test('completeness checks find cut-off code and missing questions', () => {
  assert.equal(hasUnclosedCode('執行 `a` 與 `b'), true);
  assert.equal(hasUnclosedCode(`${FENCE}python\nx = "\`"\n${FENCE}\n執行 \`a\``), false);
  assert.equal(hasUnclosedCode(`${FENCE}python\nx = 1`), true);
  assert.equal(removeUnclosedTail('先看門檻。再執行 `python x --conf'), '先看門檻。');
  assert.equal(endsWithQuestion('你看過嗎？\n\n先看資料分佈 [S1]。'), false);
  assert.equal(endsWithQuestion('先看資料分佈。\n\n你看過嗎？ [S1]'), true);
});

// ============================================================================
// 4. Module 4: Server API Escalation Chain & Reload Persistence
// ============================================================================

async function listenLoopback(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      resolve(addr.port);
    });
  });
}

async function allocateFreePort(): Promise<number> {
  const probe = createServer();
  const port = await listenLoopback(probe);
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

test('server POST /api/ask raises the tier from typed follow-ups and restores the chain on GET /api/conversations/:key', async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'biibo-guided-server-'));
  const chatPrompts: Array<{ system: string; user: string }> = [];
  const assessments: string[] = [];
  let queue: string[] = [];
  let vision = false;
  let picturesRead = 0;

  const mockOllama = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf-8');
    res.setHeader('content-type', 'application/json');

    if (req.url === '/api/show') {
      res.end(JSON.stringify({ model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 }, capabilities: vision ? ['completion', 'vision'] : ['completion'] }));
      return;
    }
    if (req.url === '/api/tags') {
      res.end(JSON.stringify({ models: [{ name: 'qwen3.5:9b-q4_K_M', digest: 'd1' }] }));
      return;
    }
    if (req.url === '/api/chat') {
      const parsed = JSON.parse(raw || '{}') as { messages?: Array<{ role: string; content: string }> };
      const msgs = parsed.messages || [];
      const sys = msgs[0]?.content || '';
      const usr = msgs[msgs.length - 1]?.content || '';
      if (sys.startsWith('你負責把學生附上的圖片')) {
        picturesRead += (msgs[1] as { images?: string[] }).images?.length ?? 0;
        res.end(JSON.stringify({ message: { content: JSON.stringify({ kind: '直方圖', text: 'threshold = 0.25', observations: ['高峰約在 0.1'], unclear: '' }) }, done_reason: 'stop' }));
        return;
      }
      if (sys.startsWith('Summarize only')) {
        res.end(JSON.stringify({ message: { content: 'Summary.' }, done_reason: 'stop' }));
        return;
      }
      if (isJudge(sys)) {
        res.end(JSON.stringify({ ...verdict(false), done_reason: 'stop' }));
        return;
      }
      if (isAssessment(sys)) {
        assessments.push(usr);
        const newest = usr.split('學生最新訊息：').at(-1)!;
        const fresh = !usr.startsWith('原始問題：hotspot') || /提交格式/.test(newest);
        res.end(JSON.stringify({ message: { content: JSON.stringify({
          relation: fresh ? 'new_problem' : 'same_problem', progress: /還是/.test(newest) ? 'stuck' : 'wants_answer',
          evidence_quote: /還是/.test(newest) ? '還是' : newest.slice(0, 6), student_idea: '門檻太高', tried: ['降低門檻'], stuck_on: '分數沒變',
          next_focus: '先看各群組。', next_question: '哪一組最低？',
        }) }, done_reason: 'stop' }));
        return;
      }
      chatPrompts.push({ system: sys, user: usr });
      const next = queue.shift() ?? JSON.stringify({ supported: true, answer: '請先檢查驗證切分 [S1]。', citations: ['S1'] });
      res.end(JSON.stringify({ message: { content: next }, prompt_eval_count: 80, eval_count: 30, done_reason: 'stop' }));
      return;
    }
    res.writeHead(404).end('{}');
  });

  let proc: ChildProcess | null = null;
  try {
    const ollamaPort = await listenLoopback(mockOllama);
    const serverPort = await allocateFreePort();
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // Seed isolated store with one AI CUP document using exact biibo-store-v1 schema
    const dataDir = path.join(sandbox, 'data');
    const blobsDir = path.join(dataDir, 'blobs');
    fs.mkdirSync(blobsDir, { recursive: true });
    const rawMd = '# AI CUP\n\nhotspot 僅出現在 IR 影像，請使用 train_groups.csv 進行群組切分避免驗證洩漏。';
    fs.writeFileSync(path.join(blobsDir, 'doc-aicup.raw'), rawMd, 'utf-8');
    fs.writeFileSync(
      path.join(dataDir, 'biibo-store.json'),
      JSON.stringify({
        schema: 'biibo-store-v1',
        saved_at: new Date().toISOString(),
        nextTurnId: 1,
        seq: 2,
        settings: {
          mode: 'hint',
          provider: 'ollama',
          model: 'qwen3.5:9b-q4_K_M',
          retriever: 'tfidf',
          language: 'zh-Hant',
        },
        documents: [
          {
            id: 'doc-aicup',
            name: '資料集描述.md',
            digest: 'abc',
            revision: 'rev1',
            kind: 'text',
            active: true,
            raw_file: 'doc-aicup.raw',
            markdown: rawMd,
            blocks: [{ text: 'hotspot 僅出現在 IR 影像，請使用 train_groups.csv 進行群組切分避免驗證洩漏。', page: null, section: 'AI CUP', type: 'text' }],
            original_id: null,
            official: true,
            created: new Date().toISOString(),
          },
        ],
        chunks: [
          {
            id: 'chunk-aicup',
            document_id: 'doc-aicup',
            position: 0,
            section: 'AI CUP',
            page: null,
            text: 'hotspot 僅出現在 IR 影像，請使用 train_groups.csv 進行群組切分避免驗證洩漏。',
            blocks: [0],
          },
        ],
        folders: [{ id: 'f-root', name: 'AI CUP 2026', parent_id: null }],
        documentInfo: [{ document_id: 'doc-aicup', summary: 'AI CUP', folder_id: 'f-root' }],
        coursePlans: [
          {
            id: 'course-aicup',
            root_folder_id: 'f-root',
            course_title: 'AI CUP 2026 太陽能板瑕疵檢測與根因分析',
            summary: 'AI CUP',
            source_name: 'manual',
            overview_note_id: null,
            overview_document_id: null,
            weeks: [],
            exams: [],
            updated_at: new Date().toISOString(),
          },
        ],
        conversations: [],
        turns: [],
        records: [],
        jobs: [],
        personalNotes: [],
        calendarSettings: { semester_start_date: null },
        calendarEvents: [],
      }),
      'utf-8'
    );

    const tsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    proc = spawn(process.execPath, [tsxCli, path.join(REPO_ROOT, 'server.ts')], {
      cwd: sandbox,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(serverPort),
        BIIBO_DATA_DIR: dataDir,
        OLLAMA_URL: `http://127.0.0.1:${ollamaPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    // Wait for server readiness
    const deadline = Date.now() + 12_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const probe = await fetch(`${baseUrl}/api/settings`);
        if (probe.ok) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(ready, true, 'Server did not start in time');

    const ask = async (body: Record<string, unknown>) => {
      const r = await fetch(`${baseUrl}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200);
      return (await r.json()) as Record<string, unknown>;
    };

    // Tier 1 initial ask
    queue = [
      JSON.stringify({ supported: true, answer: '先觀察 hotspot 類別比例與群組分佈 [S1]。', citations: ['S1'] }),
      JSON.stringify({ supported: true, answer: '嘗試依 train_groups.csv 做分組切分並調低門檻 [S1]。', citations: ['S1'] }),
      JSON.stringify({
        supported: true,
        answer: `參考切分骨架 [S1]：\n${FENCE}python\ngkf = GroupKFold(n_splits=5)\n# ... split by group\n${FENCE}`,
        citations: ['S1'],
      }),
      JSON.stringify({ supported: true, answer: '已達最高層級，請補齊切分後回報驗證結果 [S1]。', citations: ['S1'] }),
    ];

    const t1 = await ask({
      question: 'hotspot 驗證分數與測試落差很大怎麼排查？',
      mode: 'hint',
      course_id: 'course-aicup',
    });
    assert.equal(t1.status, 'answered');
    assert.equal(t1.hint_tier, 1);
    assert.equal(t1.root_turn_id, t1.turn_id);
    assert.equal(t1.root_question, 'hotspot 驗證分數與測試落差很大怎麼排查？');
    assert.equal((t1.output_check as { passed: boolean }).passed, true);

    // A typed follow-up that is still stuck moves to Tier 2 and keeps retrieval anchored to root_question
    const t2 = await ask({
      question: '我降低門檻還是沒變',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
    });
    assert.equal(t2.status, 'answered');
    assert.equal(t2.hint_tier, 2);
    assert.equal(t2.root_turn_id, t1.turn_id);
    assert.equal(t2.root_question, t1.root_question);
    assert.match(chatPrompts[1].system, /先前已給過提示/);
    assert.match(chatPrompts[1].user, /hotspot/);
    assert.match(chatPrompts[1].user, /我降低門檻還是沒變/);
    assert.deepEqual(t2.tier_decision, { tier: 2, previous_tier: 1, action: 'advance', reason: 'still_stuck' });

    // The student corrects the idea; the next assessment sees it
    const put = (id: unknown, idea: string) => fetch(`${baseUrl}/api/turns/${id}/idea`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idea }),
    });
    assert.equal((await put(t2.turn_id, '')).status, 422);
    assert.equal((await put(9999, 'x')).status, 404);
    const corrected = (await (await put(t2.turn_id, '我懷疑是後處理刪掉了')).json()) as Record<string, unknown>;
    assert.equal((corrected.learner_state as LearnerState).student_idea, '我懷疑是後處理刪掉了');

    // Escalate Tier 2 -> Tier 3
    const t3 = await ask({
      question: '照做了還是一樣',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
    });
    assert.equal(t3.status, 'answered');
    assert.equal(t3.hint_tier, 3);
    assert.equal(t3.root_turn_id, t1.turn_id);
    assert.match(assessments.at(-1)!, /學生更正過.*我懷疑是後處理刪掉了/);
    assert.equal((t3.output_check as { passed: boolean }).passed, true);

    // Escalating beyond Tier 3 clamps to Tier 3
    const t4 = await ask({
      question: '還是不行',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
    });
    assert.equal(t4.hint_tier, 3);

    // Asking for the answer holds the tier; a different question starts again at Tier 1
    const t5 = await ask({ question: '直接給我答案', conversation_id: t1.conversation_id, mode: 'hint', course_id: 'course-aicup' });
    assert.deepEqual([t5.hint_tier, (t5.tier_decision as { reason: string }).reason], [3, 'wants_answer']);
    const t6 = await ask({ question: '那提交格式的 points 幾個點？', conversation_id: t1.conversation_id, mode: 'hint', course_id: 'course-aicup' });
    assert.deepEqual([t6.hint_tier, t6.root_turn_id], [1, t6.turn_id]);

    // Reload conversation via GET /api/conversations/:key
    const convRes = await fetch(`${baseUrl}/api/conversations/${t1.conversation_id}`);
    assert.equal(convRes.status, 200);
    const turns = (await convRes.json()) as Array<Record<string, unknown>>;
    assert.deepEqual(turns.map((x) => x.hint_tier), [1, 2, 3, 3, 3, 1]);
    assert.ok(turns.slice(0, 5).every((x) => x.root_turn_id === t1.turn_id && x.output_check != null));
    assert.ok(turns.every((x) => !Number.isNaN(Date.parse(String(x.created_at))) && x.stage === undefined));

    // Concept replies record their time, and the Markdown export preserves it
    const conceptRes = await fetch(`${baseUrl}/api/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: '驗證集要怎麼切？', mode: 'concept', course_id: 'course-aicup' }),
    });
    const concept = (await conceptRes.json()) as Record<string, unknown>;
    assert.equal(concept.stage, undefined);
    const exported = await fetch(`${baseUrl}/api/records/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversations: [concept.conversation_id], format: 'md' }),
    });
    const shown = (await exported.text()).match(/- 時間：(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) \(UTC([+-]\d\d:\d\d)\)/);
    assert.ok(shown, 'Markdown export shows a readable local time with its UTC offset');
    const createdMs = Date.parse(String(concept.created_at));
    assert.equal(Date.parse(`${shown[1]}T${shown[2]}${shown[3]}`), createdMs - (createdMs % 1000));

    // Every turn is also appended to the hash-chained log, which deleting or importing
    // conversations in the workspace does not change.
    const readLog = () => fs.readFileSync(path.join(dataDir, 'turn-log.jsonl'), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
    const logged = readLog();
    assert.equal(logged.length, 7);
    assert.deepEqual(logged.map((e) => e.hint_tier), [1, 2, 3, 3, 3, 1, null]);
    assert.deepEqual(logged.map((e) => e.turn_id), [t1, t2, t3, t4, t5, t6, concept].map((x) => x.turn_id));
    assert.equal(logged[6].stage, undefined);
    assert.equal(logged[6].mode, 'concept');
    assert.equal(logged[0].question, 'hotspot 驗證分數與測試落差很大怎麼排查？');
    assert.equal(logged[0].blocked, false);
    assert.equal(logged[1].tier_decision.reason, 'still_stuck');
    assert.equal(logged[2].idea_correction, '我懷疑是後處理刪掉了');
    assert.equal(logged[1].output_check.judge.status, 'passed');
    assert.ok(logged[0].retrieval_ids.length > 0);

    const deleted = await fetch(`${baseUrl}/api/records/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversations: [t1.conversation_id, concept.conversation_id] }),
    });
    assert.equal(deleted.status, 200);
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify({ schema: 'aita-records-v1', records: [], conversations: [{ title: 'imported', turns: [{ question: 'x', answer: 'y', created_at: '2026-11-20T00:00:00.000Z' }] }] })], { type: 'application/json' }), 'records.json');
    const imported = await fetch(`${baseUrl}/api/records/import`, { method: 'POST', body: form });
    assert.equal(imported.status, 200);

    assert.equal(readLog().length, 7);
    const verified = (await (await fetch(`${baseUrl}/api/turn-log/verify`)).json()) as Record<string, unknown>;
    assert.deepEqual(verified, { entries: 7, valid: true, first_invalid_line: null, reason: null });
    const download = await fetch(`${baseUrl}/api/turn-log`);
    assert.match(download.headers.get('content-disposition') || '', /turn-log\.jsonl/);
    assert.equal((await download.text()).trimEnd().split('\n').length, 7);

    // A picture is refused when no model can read it, and nothing is saved or logged for that turn
    const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const post = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'hint', course_id: 'course-aicup', ...body }) });
    assert.equal((await post({ question: 'hotspot 的分數圖正常嗎？', image: picture })).status, 422);
    assert.equal((await post({ question: 'hotspot 的分數圖正常嗎？', image: 'data:image/png;base64,AAAA' })).status, 422);
    assert.ok(!fs.existsSync(path.join(dataDir, 'attachments')));
    assert.equal(readLog().length, 7);

    // Otherwise its text form reaches the assessment and the answer, now and in follow-ups on the same problem
    vision = true;
    const withPicture = await ask({ question: 'hotspot 的分數圖正常嗎？', mode: 'hint', course_id: 'course-aicup', image: picture });
    const attached = withPicture.image as { id: string; note: { read_by: string } };
    assert.equal(picturesRead, 1);
    assert.equal(attached.note.read_by, 'qwen3.5:9b-q4_K_M');
    assert.match(assessments.at(-1)!, /最新訊息附上的圖片[^]*高峰約在 0\.1/);
    assert.match(chatPrompts.at(-1)!.user, /學生這次附上的圖片[^]*高峰約在 0\.1/);
    const followUp = await ask({ question: '我看了圖還是不懂', conversation_id: withPicture.conversation_id, mode: 'hint', course_id: 'course-aicup' });
    assert.deepEqual([followUp.hint_tier, picturesRead, followUp.image], [2, 1, undefined]);
    assert.match(assessments.at(-1)!, /學生先前附上的圖片[^]*高峰約在 0\.1/);
    assert.match(chatPrompts.at(-1)!.user, /學生先前附上的圖片[^]*高峰約在 0\.1/);
    // A new problem leaves the picture behind
    await ask({ question: '那提交格式的 points 幾個點？', conversation_id: withPicture.conversation_id, mode: 'hint', course_id: 'course-aicup' });
    assert.doesNotMatch(chatPrompts.at(-1)!.user.split('學生問題')[1], /高峰約在/);

    const stored = await fetch(`${baseUrl}/api/attachments/${attached.id}`);
    assert.deepEqual([stored.status, stored.headers.get('content-type')], [200, 'image/png']);
    assert.equal((await fetch(`${baseUrl}/api/attachments/..%2Fbiibo-store.json`)).status, 404);
    assert.equal(readLog()[7].image.id, attached.id);
    assert.equal(((await (await fetch(`${baseUrl}/api/turn-log/verify`)).json()) as { valid: boolean }).valid, true);
  } finally {
    if (proc && proc.exitCode === null) {
      const exited = new Promise<void>((resolve) => proc!.once('exit', () => resolve()));
      proc.kill();
      await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
    }
    await new Promise<void>((resolve) => mockOllama.close(() => resolve()));
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('a quote copied with one wrong character still counts, an invented one does not', () => {
  const message = '框數我數過了，真的有重複，但我還是不懂為什麼';
  assert.equal(verifiedQuote('我真的有重複，但我還是不懂為什麼', message), '真的有重複，但我還是不懂為什麼');
  assert.equal(verifiedQuote('還是不懂為什麼', message), '還是不懂為什麼');
  assert.equal(verifiedQuote('學生試過了但是還是不懂', message), '');
  assert.equal(verifiedQuote('結果完全沒有改變', message), '');
  assert.equal(verifiedQuote('', message), '');
});

test('a short question about something the dialogue never mentioned starts a new problem', async (t) => {
  const reply = (value: object) => ({ message: { content: JSON.stringify(value) }, done_reason: 'stop' });
  const ask = async (message: string, topic: object | null, progress = 'asking') => {
    const prompts: string[] = [];
    let calls = 0;
    t.mock.restoreAll();
    t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
      if (!String(url).includes('/api/chat')) return Response.json({});
      const { messages } = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      if (messages[0].content.startsWith('你比對')) return topic ? Response.json(reply(topic)) : new Response('', { status: 500 });
      prompts.push(messages[1].content);
      return Response.json(reply({ ...stuckState, progress, evidence_quote: message, tried: [], student_idea: '' }));
    });
    const state = await assessLearnerState({
      message, language: 'zh-Hant', provider: 'ollama', model: 'qwen3.5:9b-q4_K_M', onModelCall: () => { calls += 1; },
      runtime: { mode: 'auto', context: 8192, output: 512, top_k: 5, temperature: 0, evidence_ratio: 0.6 } as never,
      chain: { root_question: 'hotspot recall 很低怎麼查？', last_message: '', last_hint: '先看群組的分母。', state: stuckState, correction: '' },
    });
    return { state, prompts, calls };
  };

  const other = await ask('reason 欄位最多幾個字？', { asks_about: 'reason 欄位', word_in_context: '' });
  assert.equal(other.state?.relation, 'new_problem');
  assert.deepEqual([other.state?.student_idea, other.state?.tried], ['', []]);
  assert.ok(!other.prompts[1].includes('hotspot'));
  assert.equal(other.calls, 3);

  // A question about the hint, a failed check and a stuck student all keep the problem.
  assert.equal((await ask('分母是什麼？', { asks_about: '分母', word_in_context: '' })).state?.relation, 'same_problem');
  assert.equal((await ask('reason 欄位最多幾個字？', null)).state?.relation, 'same_problem');
  const stuck = await ask('還是不懂 reason', { asks_about: 'reason', word_in_context: '' }, 'stuck');
  assert.deepEqual([stuck.state?.relation, stuck.calls], ['same_problem', 1]);
});

test('a topic counts only when both the dialogue and the message contain it', () => {
  assert.ok(topicInContext('標註座標範圍', '座標範圍要看什麼？', '先確認標註座標範圍。'));
  assert.ok(!topicInContext('學習率', '座標範圍要看什麼？', '先確認學習率。'));
  assert.ok(!topicInContext('reason', 'reason 最多幾個字？', '先看分母。'));
  assert.ok(!topicInContext('', '分母是什麼？', '先看分母。'));
});

test('repeating a phrase of the dialogue or drawing a conclusion from it is a follow-up', () => {
  const context = '先想想哪些變換不會改變熱點的意義。為什麼會這樣？';
  assert.ok(buildsOnDialogue('亮度調整算不算會改變熱點的意義？', context));
  assert.ok(buildsOnDialogue('所以差距可能只是抽到的影像不同？', context));
  assert.ok(buildsOnDialogue('So the gap may come from the images?', 'Compare both splits.'));
  assert.ok(!buildsOnDialogue('為什麼會有兩種影像？', context));
  assert.ok(!buildsOnDialogue('reason 欄位最多可以寫幾個字？', context));
  assert.ok(!buildsOnDialogue('Which absolute path does the solver need?', 'Compare both splits.'));
});

test('a picture sent with a follow-up tells the assessment that sending it is not being stuck', async (t) => {
  const prompts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init!.body!) as { messages?: Array<{ content: string }> };
    if (!body.messages) return Response.json({});
    prompts.push(body.messages[1].content);
    return Response.json({ message: { content: '{}' } });
  });
  const base = { message: '這是直方圖', language: 'zh-Hant' as const, provider: 'ollama' as const, model: 'test', runtime: DEFAULT_RUNTIME };
  const chain = { root_question: 'F1 是 0', last_message: 'F1 是 0', last_hint: '請畫直方圖。', state: null, correction: '' };
  await assessLearnerState({ ...base, chain, image: '類型：直方圖' });
  await assessLearnerState({ ...base, chain });
  assert.match(prompts[0], /類型：直方圖[^]*附上圖片不代表卡住/);
  assert.doesNotMatch(prompts[1], /圖片/);
});
