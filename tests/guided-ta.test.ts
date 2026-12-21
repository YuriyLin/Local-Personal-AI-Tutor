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
  inspectGuidedOutput,
  sanitizeViolatingAnswer,
} from '../src/outputCheck.js';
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

// Answers each /api/chat request with the next response; the last one repeats. Returns the request bodies.
function mockChat(t: TestContext, ...responses: object[]) {
  const calls: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
    if (!String(url).includes('/api/chat')) return Response.json({});
    calls.push(JSON.parse(String(init?.body || '{}')));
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
    tutorReply('先確認 `hotspot` 在 IR 驗證集的分佈，並檢查是否依 `train_groups.csv` 分組切分 [S1]。', { prompt_eval_count: 90, eval_count: 28 }));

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
    tutorReply('建議先檢查 IR 影像中 `hotspot` 的樣本比例與跨場域分佈差異 [S1]。'));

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

test('concept and ask modes bypass tiered hints and output check completely', async (t) => {
  const hit = makeEvidence('Gradient descent updates parameters iteratively.');
  const longCode = `說明 [S1]：\n${FENCE}python\n${Array.from({ length: 12 }, (_, i) => `step_${i} = w - lr * g`).join('\n')}\n${FENCE}`;
  mockChat(t, tutorReply(longCode));

  for (const mode of ['concept', 'ask'] as const) {
    const reply = await generateAnswer({
      question: 'Explain gradient descent.',
      history: [],
      hits: [hit],
      mode,
      provider: 'ollama',
      model: 'qwen3.5:9b-q4_K_M',
      language: 'zh-Hant',
    });
    assert.equal(reply.status, 'answered');
    assert.equal(reply.hint_tier, undefined);
    assert.equal(reply.output_check, undefined);
    assert.match(reply.answer, /step_11/);
  }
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

test('server POST /api/ask persists Tier 1 -> 2 -> 3 escalation chain and restores on GET /api/conversations/:key', async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'biibo-guided-server-'));
  const chatPrompts: Array<{ system: string; user: string }> = [];
  let queue: string[] = [];

  const mockOllama = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf-8');
    res.setHeader('content-type', 'application/json');

    if (req.url === '/api/show') {
      res.end(JSON.stringify({ model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40960 }, capabilities: ['completion'] }));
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
      if (sys.startsWith('Summarize only')) {
        res.end(JSON.stringify({ message: { content: 'Summary.' }, done_reason: 'stop' }));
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

    // Escalate Tier 1 -> Tier 2 (generic button text should still retrieve anchored to root_question)
    const t2 = await ask({
      question: '請給我更多提示',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
      escalate_from_turn_id: t1.turn_id,
    });
    assert.equal(t2.status, 'answered');
    assert.equal(t2.hint_tier, 2);
    assert.equal(t2.root_turn_id, t1.turn_id);
    assert.equal(t2.root_question, t1.root_question);
    assert.match(chatPrompts[1].system, /先前已給過提示/);
    assert.match(chatPrompts[1].user, /hotspot/);

    // Escalate Tier 2 -> Tier 3
    const t3 = await ask({
      question: '再給程式片段提示',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
      escalate_from_turn_id: t2.turn_id,
    });
    assert.equal(t3.status, 'answered');
    assert.equal(t3.hint_tier, 3);
    assert.equal(t3.root_turn_id, t1.turn_id);
    assert.equal((t3.output_check as { passed: boolean }).passed, true);

    // Escalating beyond Tier 3 clamps to Tier 3
    const t4 = await ask({
      question: '再多一點',
      conversation_id: t1.conversation_id,
      mode: 'hint',
      course_id: 'course-aicup',
      escalate_from_turn_id: t3.turn_id,
    });
    assert.equal(t4.hint_tier, 3);

    // Reload conversation via GET /api/conversations/:key
    const convRes = await fetch(`${baseUrl}/api/conversations/${t1.conversation_id}`);
    assert.equal(convRes.status, 200);
    const turns = (await convRes.json()) as Array<Record<string, unknown>>;
    assert.equal(turns.length, 4);
    assert.deepEqual(turns.map((x) => x.hint_tier), [1, 2, 3, 3]);
    assert.ok(turns.every((x) => x.root_turn_id === t1.turn_id && x.output_check != null));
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
    assert.equal(logged.length, 5);
    assert.deepEqual(logged.map((e) => e.hint_tier), [1, 2, 3, 3, null]);
    assert.deepEqual(logged.map((e) => e.turn_id), [t1.turn_id, t2.turn_id, t3.turn_id, t4.turn_id, concept.turn_id]);
    assert.equal(logged[4].stage, undefined);
    assert.equal(logged[4].mode, 'concept');
    assert.equal(logged[0].question, 'hotspot 驗證分數與測試落差很大怎麼排查？');
    assert.equal(logged[0].blocked, false);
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

    assert.equal(readLog().length, 5);
    const verified = (await (await fetch(`${baseUrl}/api/turn-log/verify`)).json()) as Record<string, unknown>;
    assert.deepEqual(verified, { entries: 5, valid: true, first_invalid_line: null, reason: null });
    const download = await fetch(`${baseUrl}/api/turn-log`);
    assert.match(download.headers.get('content-disposition') || '', /turn-log\.jsonl/);
    assert.equal((await download.text()).trimEnd().split('\n').length, 5);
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
