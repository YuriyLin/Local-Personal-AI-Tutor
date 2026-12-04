import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_OLLAMA_MODEL, denseSimilarityThreshold, embeddingModel, hasModelReliabilityCaution, mineruUrl, normalizeMineruUrl, ollamaUrl } from '../src/config.js';
import { mineruParse } from '../src/ingest.js';
import { getEngineDescriptor } from '../src/llm.js';
import { modelCapabilities } from '../src/runtime.js';
import { extractSyllabusSource, StudyHttpError } from '../src/study.js';
import { EMBED_MODEL, retrieve, type EvidenceRow } from '../src/tutor.js';
import { store } from '../src/store.js';

test('default Ollama model matches settings and engine descriptor', () => {
  assert.equal(DEFAULT_OLLAMA_MODEL, 'qwen3.5:0.8b');
  assert.equal(store.settings.model, DEFAULT_OLLAMA_MODEL);
  const engine = getEngineDescriptor('ollama');
  assert.equal(engine.default_model, DEFAULT_OLLAMA_MODEL);
  assert.ok(engine.recommended_models.includes(DEFAULT_OLLAMA_MODEL));
});

test('service URLs keep defaults and honor configured loopback endpoints', async t => {
  const oldOllama = process.env.OLLAMA_URL;
  const oldMineru = process.env.AITA_MINERU_URL;
  t.after(() => {
    if (oldOllama === undefined) delete process.env.OLLAMA_URL; else process.env.OLLAMA_URL = oldOllama;
    if (oldMineru === undefined) delete process.env.AITA_MINERU_URL; else process.env.AITA_MINERU_URL = oldMineru;
  });
  delete process.env.OLLAMA_URL;
  delete process.env.AITA_MINERU_URL;
  assert.equal(ollamaUrl(), 'http://127.0.0.1:11434');
  assert.equal(mineruUrl(), 'http://127.0.0.1:8000');
  process.env.OLLAMA_URL = 'http://localhost:11435///';
  process.env.AITA_MINERU_URL = 'http://127.0.0.1:8003/';
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async input => {
    requests.push(String(input));
    return Response.json({ paths: {} });
  });
  await modelCapabilities('ollama', 'example');
  await assert.rejects(mineruParse('sample.pdf', Buffer.from('sample')), /服務未提供/);
  assert.deepEqual(requests, ['http://localhost:11435/api/show', 'http://127.0.0.1:8003/openapi.json']);
  process.env.AITA_MINERU_URL = 'http://example.com:8000';
  await assert.rejects(mineruParse('sample.pdf', Buffer.from('sample')), /必須是本機/);
  assert.equal(requests.length, 2);
});

test('configured embedding model is used for passages and query with model-specific caching', async t => {
  const previous = process.env.AITA_EMBED_MODEL;
  t.after(() => {
    if (previous === undefined) delete process.env.AITA_EMBED_MODEL; else process.env.AITA_EMBED_MODEL = previous;
    for (const key of store.vectors.keys()) if (key.startsWith('configured-model-')) store.vectors.delete(key);
  });
  delete process.env.AITA_EMBED_MODEL;
  assert.equal(embeddingModel(), 'bge-m3');
  assert.equal(EMBED_MODEL, previous?.trim() || 'bge-m3');
  const row = { id: 'configured-chunk', document_id: 'doc', section: 'Topic', text: 'example passage', page: null, position: 0, blocks: [0], name: 'notes', source_name: 'notes', kind: 'text', original_id: null } as EvidenceRow;
  const requestedModels: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (String(input).endsWith('/api/tags')) return Response.json({ models: [
      { name: 'model-a:latest', digest: 'configured-model-a' },
      { name: 'model-b:v2', digest: 'configured-model-b' },
    ] });
    const payload = JSON.parse(String(options?.body)) as { model: string; input: string[] };
    requestedModels.push(payload.model);
    return Response.json({ embeddings: payload.input.map(() => [1, 0]) });
  });
  process.env.AITA_EMBED_MODEL = 'model-a';
  assert.equal((await retrieve([row], 'example', 'dense')).method, 'dense');
  assert.equal((await retrieve([row], 'example', 'dense')).method, 'dense');
  process.env.AITA_EMBED_MODEL = 'model-b:v2';
  assert.equal((await retrieve([row], 'example', 'dense')).method, 'dense');
  assert.deepEqual(requestedModels, ['model-a', 'model-a', 'model-a', 'model-b:v2', 'model-b:v2']);
  assert.ok([...store.vectors.keys()].some(key => key.startsWith('configured-model-a:')));
  assert.ok([...store.vectors.keys()].some(key => key.startsWith('configured-model-b:')));
  process.env.AITA_EMBED_MODEL = 'missing-model';
  const fallback = await retrieve([row], 'example', 'dense');
  assert.equal(fallback.method, 'tfidf');
  assert.ok(fallback.warning);
});

test('dense similarity threshold keeps the default and validates an optional override', async t => {
  const previous = process.env.AITA_DENSE_MIN_SIMILARITY;
  t.after(() => {
    if (previous === undefined) delete process.env.AITA_DENSE_MIN_SIMILARITY; else process.env.AITA_DENSE_MIN_SIMILARITY = previous;
    for (const key of store.vectors.keys()) if (key.startsWith('threshold-test-model:')) store.vectors.delete(key);
  });
  const row = { id: 'threshold-chunk', document_id: 'doc', section: 'Topic', text: 'example passage', page: null, position: 0, blocks: [0], name: 'notes', source_name: 'notes', kind: 'text', original_id: null } as EvidenceRow;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (String(input).endsWith('/api/tags')) return Response.json({ models: [{ name: 'bge-m3:latest', digest: 'threshold-test-model' }] });
    const payload = JSON.parse(String(options?.body)) as { input: string[] };
    return Response.json({ embeddings: payload.input.map(text => text === 'example' ? [0.3, Math.sqrt(0.91)] : [1, 0]) });
  });
  delete process.env.AITA_DENSE_MIN_SIMILARITY;
  assert.equal(denseSimilarityThreshold(), 0.48);
  assert.equal((await retrieve([row], 'example', 'dense')).hits.length, 0);
  process.env.AITA_DENSE_MIN_SIMILARITY = '0.2';
  assert.equal((await retrieve([row], 'example', 'dense')).hits[0]?.id, row.id);
  assert.equal((await retrieve([row], 'example', 'dense', 4, 0.09, 0.5)).hits.length, 0);
  for (const invalid of ['not-a-number', '1.01', '-1.01', 'Infinity']) {
    process.env.AITA_DENSE_MIN_SIMILARITY = invalid;
    const result = await retrieve([row], 'example', 'dense');
    assert.equal(result.method, 'tfidf');
    assert.match(result.warning || '', /AITA_DENSE_MIN_SIMILARITY/);
    assert.equal((await retrieve([row], 'example', 'tfidf')).method, 'tfidf');
  }
});

test('incompatible embedding dimensions fall back to TF-IDF with a warning', async t => {
  const previous = process.env.AITA_EMBED_MODEL;
  const previousThreshold = process.env.AITA_DENSE_MIN_SIMILARITY;
  process.env.AITA_EMBED_MODEL = 'dimension-test';
  delete process.env.AITA_DENSE_MIN_SIMILARITY;
  t.after(() => {
    if (previous === undefined) delete process.env.AITA_EMBED_MODEL; else process.env.AITA_EMBED_MODEL = previous;
    if (previousThreshold === undefined) delete process.env.AITA_DENSE_MIN_SIMILARITY; else process.env.AITA_DENSE_MIN_SIMILARITY = previousThreshold;
    for (const key of store.vectors.keys()) if (key.startsWith('dimension-test-digest:')) store.vectors.delete(key);
  });
  const row = { id: 'dimension-test-chunk', document_id: 'doc', section: 'Topic', text: 'example passage', page: null, position: 0, blocks: [0], name: 'notes', source_name: 'notes', kind: 'text', original_id: null } as EvidenceRow;
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (String(input).endsWith('/api/tags')) return Response.json({ models: [{ name: 'dimension-test:latest', digest: 'dimension-test-digest' }] });
    const request = JSON.parse(String(options?.body)) as { input: string[] };
    return Response.json({ embeddings: request.input.map(text => text === 'example' ? [1, 0, 0] : [1, 0]) });
  });
  const result = await retrieve([row], 'example', 'dense');
  assert.equal(result.method, 'tfidf');
  assert.ok(result.warning);
});

test('model reliability cautions remain specific to tested provider and model names', () => {
  for (const name of ['qwen3.5:0.8b', 'QWEN3.5:2B', 'qwen3.5:0.8b:latest', 'qwen3.5:2b:latest']) {
    assert.equal(hasModelReliabilityCaution('ollama', name), true);
  }
  for (const name of ['qwen3.5:4b', 'other:2b', 'qwen3.5:2b-q4']) {
    assert.equal(hasModelReliabilityCaution('ollama', name), false);
  }
  assert.equal(hasModelReliabilityCaution('lmstudio', 'qwen3.5:2b'), false);
});

test('normalizeMineruUrl validates loopback URLs and mineruUrl prioritizes explicit override', () => {
  const prevEnv = process.env.AITA_MINERU_URL;
  try {
    process.env.AITA_MINERU_URL = 'http://127.0.0.1:8005/';
    assert.equal(mineruUrl(), 'http://127.0.0.1:8005');
    assert.equal(mineruUrl('http://localhost:8010/'), 'http://localhost:8010');
    assert.equal(mineruUrl(''), 'http://127.0.0.1:8005');

    assert.equal(normalizeMineruUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
    assert.equal(normalizeMineruUrl('http://localhost:8002///'), 'http://localhost:8002');
    assert.equal(normalizeMineruUrl('   '), '');
    assert.equal(normalizeMineruUrl('https://127.0.0.1:8000'), null);
    assert.equal(normalizeMineruUrl('http://example.com:8000'), null);
    assert.equal(normalizeMineruUrl('http://user:pass@127.0.0.1:8000'), null);
    assert.equal(normalizeMineruUrl(123), null);
  } finally {
    if (prevEnv === undefined) delete process.env.AITA_MINERU_URL;
    else process.env.AITA_MINERU_URL = prevEnv;
  }
});

test('extractSyllabusSource falls back cleanly to plain text when MinerU OCR is unavailable', async t => {
  const prevMineru = store.settings.mineru_url;
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  let fetchCalls = 0;
  t.after(() => {
    if (prevMineru === undefined) delete store.settings.mineru_url;
    else store.settings.mineru_url = prevMineru;
  });
  store.settings.mineru_url = 'http://127.0.0.1:8009';
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls += 1;
    throw new Error('ECONNREFUSED');
  });

  // 1. Image without plain text raises structured MINERU_UNAVAILABLE error
  await assert.rejects(
    extractSyllabusSource({ sourceName: 'syllabus.png', buffer: pngHeader, text: '' }),
    (err: unknown) =>
      err instanceof StudyHttpError &&
      err.status === 503 &&
      err.extra?.code === 'MINERU_UNAVAILABLE' &&
      err.extra?.fallback === 'text' &&
      err.extra?.mineru_url === 'http://127.0.0.1:8009'
  );
  assert.equal(fetchCalls, 1);

  // 2. Image WITH plain text automatically falls back to plain-text parser when MinerU is offline
  const autoFallback = await extractSyllabusSource({
    sourceName: 'syllabus.png',
    buffer: pngHeader,
    text: 'Week 1 Course Intro\nWeek 2 Linear Models\nWeek 3 Midterm Exam',
  });
  assert.equal(fetchCalls, 2);
  assert.equal(autoFallback.parser_engine, 'text');
  assert.equal(autoFallback.fallback_used, 'text');
  assert.ok(autoFallback.fallback_notice);
  assert.ok(autoFallback.text.includes('Week 1: Course Intro'));
  assert.equal(autoFallback.weeks.length, 3);

  // 3. Explicit skipOcr bypasses MinerU network probe completely
  const skipResult = await extractSyllabusSource({
    sourceName: 'syllabus.png',
    buffer: pngHeader,
    text: 'Week 1 Python Basics\nWeek 2 Data Cleaning',
    skipOcr: true,
  });
  assert.equal(fetchCalls, 2);
  assert.equal(skipResult.parser_engine, 'text');
  assert.equal(skipResult.fallback_used, 'text');
});
