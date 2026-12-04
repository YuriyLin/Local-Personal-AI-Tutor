import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('quiz routes grade locally, apply scoped summaries, and recover history after restart', { timeout: 25_000 }, async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tempRoot = realpathSync(tmpdir());
  const dir = mkdtempSync(path.join(tempRoot, 'biibo-quiz-flow-'));
  const cliTrace = path.join(dir, 'cli-trace.json');
  const questions = ['What is feature selection?', 'What does it remove?', 'Why select features?'].map(stem => ({
    stem, options: ['Keep relevant inputs', 'Delete all inputs', 'Duplicate rows', 'Change targets'], correct_index: 0,
    hint: 'Consider relevance.', explanation: 'Selection keeps relevant inputs.', page_ref: 1, concept: 'Feature selection',
  }));
  const tutorReply = { supported: true, answer: 'Feature selection keeps relevant inputs.', citations: ['S1'] };
  const cliScript = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require('node:fs');
const prompt = readFileSync(0, 'utf8');
writeFileSync(${JSON.stringify(cliTrace)}, JSON.stringify({ args: process.argv.slice(2), prompt }));
const reply = prompt.includes('multiple-choice self-test questions')
  ? JSON.stringify(${JSON.stringify({ questions })})
  : prompt.includes('weekly mistake counts and tags')
    ? 'Review Week 1: Feature selection.'
    : JSON.stringify(${JSON.stringify(tutorReply)});
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: reply } }));
`;
  if (process.platform === 'win32') {
    const cliPackage = path.join(dir, 'node_modules', '@openai', 'codex', 'bin');
    mkdirSync(cliPackage, { recursive: true });
    writeFileSync(path.join(dir, 'codex.cmd'), '');
    writeFileSync(path.join(cliPackage, 'codex.js'), cliScript);
  } else {
    writeFileSync(path.join(dir, 'codex'), cliScript, { mode: 0o755 });
  }
  const requests: Array<{ messages: Array<{ content: string }> }> = [];
  const ollama = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/show') {
      res.end(JSON.stringify({ capabilities: ['completion', 'thinking'] }));
      return;
    }
    if (req.url !== '/api/chat') { res.writeHead(404).end(); return; }
    const request = JSON.parse(body);
    requests.push(request);
    const system = request.messages[0].content;
    const content = system.includes('multiple-choice')
      ? JSON.stringify({ questions })
      : system.includes('course tutor')
        ? JSON.stringify(tutorReply)
        : 'Review feature selection.';
    res.end(JSON.stringify({ message: { content } }));
  });
  const listen = (server: ReturnType<typeof createServer>) => new Promise<number>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', () => {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      resolve(address.port);
    });
  });
  const close = (server: ReturnType<typeof createServer>) => new Promise<void>(resolve => server.close(() => resolve()));
  let child: ChildProcess | undefined;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child!.once('exit', resolve));
    child.kill();
    await exited;
  }
  try {
    const ollamaPort = await listen(ollama);
    const socket = createServer();
    const port = await listen(socket);
    await close(socket);
    const base = `http://127.0.0.1:${port}`;
    const request = (route: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') =>
      fetch(base + route, { method, ...(data === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }) });
    const start = async () => {
      const env = { ...process.env, PATH: [dir, process.env.PATH].join(path.delimiter), PORT: String(port), HOST: '127.0.0.1',
        OLLAMA_URL: `http://127.0.0.1:${ollamaPort}`, BIIBO_DATA_DIR: path.join(dir, 'quiz') };
      for (const key of ['BIIBO_ACCESS_TOKEN', 'BIIBO_PUBLIC_ORIGIN', 'K_SERVICE', 'AITA_DATA'] as const) delete (env as NodeJS.ProcessEnv)[key];
      child = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'node_modules/tsx/dist/loader.mjs')).href, path.join(root, 'server.ts')],
        { cwd: dir, env, windowsHide: true, stdio: 'ignore' });
      for (let i = 0; i < 85; i++) {
        if (child.exitCode !== null || child.signalCode !== null) break;
        if (await request('/api/quiz-history').then(r => r.ok).catch(() => false)) return;
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      assert.fail('Quiz API did not become ready');
    };
    const json = async (response: Response) => {
      const body = await response.json();
      assert.ok(response.ok, `${response.status} ${JSON.stringify(body)}`);
      return body;
    };
    await start();
    await json(await request('/api/settings', { provider: 'ollama', model: 'qwen3.5:4b', language: 'en', mode: 'concept', retriever: 'tfidf' }, 'PUT'));
    const { plan } = await json(await request('/api/courses', { course_title: 'ML', weeks: [{ title: 'Feature selection' }] }));
    const form = new FormData();
    form.set('folder_id', plan.weeks[0].folder_id);
    form.set('file', new Blob(['# Feature selection\n\nFeature selection removes irrelevant or redundant features and keeps relevant inputs. It can reduce training cost and help avoid overfitting.']), 'feature.md');
    const upload = await json(await fetch(base + '/api/import', { method: 'POST', body: form }));
    let docId = '';
    for (let i = 0; i < 60 && !docId; i++) {
      const job = (await json(await request('/api/jobs'))).find((job: { id: string }) => job.id === upload.id);
      assert.notEqual(job?.state, 'failed', job?.message);
      docId = job?.document_id || '';
      if (!docId) await new Promise(resolve => setTimeout(resolve, 80));
    }
    assert.ok(docId);
    const quiz = await json(await request(`/api/documents/${docId}/quiz`, { scope: 'full', count: 3 }));
    assert.equal(quiz.questions.length, 3);
    const calls = requests.length;
    const submit = `/api/quiz-history/${quiz.session_id}/submit`;
    assert.equal((await request(submit, { answers: [] })).status, 422);
    const session = await json(await request(submit, { answers: quiz.questions.map((q: { correct_index: number }, i: number) => i ? q.correct_index : (q.correct_index + 1) % 4) }));
    assert.deepEqual(session.score, { correct: 2, total: 3 });
    assert.equal(session.course_id, plan.id);
    assert.deepEqual(await json(await request(submit, { answers: [0, 0, 0] })), session);
    assert.equal(requests.length, calls);
    const profile = () => JSON.parse(readFileSync(path.join(dir, 'quiz/learner-weakness.json'), 'utf8')).weaknesses;
    assert.equal(profile()[0].error_count, 1);
    const historyBefore = await json(await request(`/api/quiz-history?document_id=${docId}`));
    assert.equal(historyBefore.weaknesses.length, 1);
    const weaknessId = historyBefore.weaknesses[0].id;
    const focused = await json(await request(`/api/documents/${docId}/quiz`, { weakness_id: weaknessId, count: 5 }));
    assert.equal(focused.questions.length, 3);
    assert.ok(focused.questions.every((q: { concept: string }) => q.concept === 'Feature selection'));
    assert.match(requests.at(-1)!.messages[1].content, /Focus all questions on this previously missed concept: Feature selection/);
    assert.doesNotMatch(requests.at(-1)!.messages[1].content, /Review these weak concepts when supported/);
    assert.equal((await request('/api/weaknesses/' + weaknessId + '/mastered', { document_id: 'other' })).status, 404);
    const quizQuestion = { session_id: session.id, q_id: session.questions[0].q_id };
    const review = await json(await request('/api/ask', { question: 'Explain feature selection.', quiz_question: quizQuestion, scope: { document_id: 'stale-selection' } }));
    assert.equal(review.quiz_review, true);
    assert.match(JSON.stringify(requests.at(-1)), /Wrong [A-D]/);
    await json(await request('/api/ask', { question: 'What is feature selection?', conversation_id: review.conversation_id, course_id: plan.id }));
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Wrong [A-D]|Quiz attempt/);
    await json(await request('/api/notes/draft', { document_id: docId, scope: 'full', style: 'structured' }));
    assert.match(JSON.stringify(requests.at(-1)), /Personal pitfalls/);
    await json(await request(`/api/documents/${docId}/quiz`, { scope: 'full', count: 3 }));
    assert.match(requests.at(-1)!.messages[1].content, /^Review these weak concepts when supported: Feature selection/);
    await json(await request(`/api/courses/${plan.id}/quiz-schedule`, {}));
    assert.match(requests.at(-1)!.messages[1].content, /^W1:1 /);
    assert.ok(Buffer.byteLength(requests.at(-1)!.messages[1].content) <= 30);
    assert.deepEqual(await json(await request(`/api/weaknesses/${weaknessId}/mastered`, { document_id: docId })), { status: 'mastered' });
    assert.equal((await json(await request(`/api/quiz-history?document_id=${docId}`))).weaknesses.length, 0);
    assert.equal(profile()[0].status, 'mastered');
    assert.equal((await json(await request(`/api/courses/${plan.id}/quiz-schedule`, {}))).no_data, true);
    await stop();
    await start();
    assert.deepEqual((await json(await request(`/api/quiz-history?document_id=${docId}`))).sessions, [session]);
    assert.equal((await json(await request(`/api/quiz-history?document_id=${docId}`))).weaknesses.length, 0);
    assert.equal((await request('/api/quiz-history/expired/submit', { answers: [0] })).status, 410);
    await json(await request('/api/settings', {
      provider: 'codex-cli', model: 'gpt-5.6-luna', language: 'en', mode: 'concept', retriever: 'tfidf',
      cli_options: { reasoning_effort: 'low' },
    }, 'PUT'));
    const ollamaCalls = requests.length;
    const cliQuiz = await json(await request(`/api/documents/${docId}/quiz`, { scope: 'full', count: 3 }));
    assert.equal(cliQuiz.model, 'gpt-5.6-luna');
    assert.equal(cliQuiz.questions.length, 3);
    const trace = readFileSync(cliTrace, 'utf8');
    const { args, prompt } = JSON.parse(trace);
    assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2), ['--model', 'gpt-5.6-luna']);
    assert.ok(args.includes('model_reasoning_effort="low"'));
    assert.match(prompt, /Feature selection removes irrelevant or redundant features/);
    assert.doesNotMatch(prompt, /Review these weak concepts when supported/);
    const cliSession = await json(await request(`/api/quiz-history/${cliQuiz.session_id}/submit`, { answers: cliQuiz.questions.map((q: { correct_index: number }, i: number) => i === 1 ? (q.correct_index + 1) % 4 : q.correct_index) }));
    assert.deepEqual(cliSession.score, { correct: 2, total: 3 });
    assert.equal(readFileSync(cliTrace, 'utf8'), trace);
    const cliReview = await json(await request('/api/ask', {
      question: 'Explain feature selection.',
      quiz_question: { session_id: cliSession.id, q_id: cliSession.questions[1].q_id },
      scope: { document_id: 'stale-selection' },
    }));
    assert.equal(cliReview.quiz_review, true);
    assert.equal(cliReview.model, 'gpt-5.6-luna');
    assert.equal(cliReview.status, 'answered');
    const reviewTrace = JSON.parse(readFileSync(cliTrace, 'utf8'));
    assert.deepEqual(reviewTrace.args, args);
    assert.match(reviewTrace.prompt, /Quiz attempt.*\nQ: What does it remove\?/);
    assert.match(reviewTrace.prompt, /Wrong [A-D]: (Keep relevant inputs|Delete all inputs|Duplicate rows|Change targets)/);
    assert.match(reviewTrace.prompt, /Feature selection removes irrelevant or redundant features/);
    assert.doesNotMatch(reviewTrace.prompt, /Q: What is feature selection\?/);
    assert.equal(requests.length, ollamaCalls);
    const cliSchedule = await json(await request(`/api/courses/${plan.id}/quiz-schedule`, {}));
    assert.equal(cliSchedule.no_data, false);
    assert.match(cliSchedule.suggestion, /Feature selection/);
    assert.equal(requests.length, ollamaCalls);
    assert.equal((await json(await request(`/api/quiz-history?document_id=${docId}`))).weaknesses.length, 1);
    assert.equal((await request(`/api/quiz-history/${session.id}`, undefined, 'DELETE')).status, 204);
    assert.deepEqual(await json(await request(`/api/quiz-history?document_id=${docId}`, undefined, 'DELETE')), { deleted: 1 });
    assert.equal((await request(`/api/quiz-history/${focused.session_id}/submit`, { answers: [0, 0, 0] })).status, 410);
    assert.deepEqual(profile(), []);
  } finally {
    await stop();
    await close(ollama);
    const resolved = realpathSync(dir);
    assert.equal(path.dirname(resolved), tempRoot);
    assert.match(path.basename(resolved), /^biibo-quiz-flow-/);
    rmSync(resolved, { recursive: true, force: true });
  }
});
