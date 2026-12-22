import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { askImagePath, imageNoteText, imageReader, parseAskImage, parseImageNote, readAskImage, saveAskImage } from '../src/imageNote.js';
import { runChatCompletion } from '../src/llm.js';
import { DEFAULT_RUNTIME } from '../src/runtime.js';
import { storeFiles } from '../src/store.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('an attached picture is recognised by its bytes, not by the stated type', () => {
  assert.equal(parseAskImage(`data:image/png;base64,${PNG}`)?.mime, 'image/png');
  assert.match(parseAskImage(`data:image/webp;base64,${PNG}`)!.id, /^[a-f0-9]{64}\.png$/);
  assert.equal(parseAskImage(`data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`), null);
  assert.equal(parseAskImage('https://example.com/a.png'), null);
  assert.equal(parseAskImage({}), null);
});

test('stored pictures are served only by their own hash name', () => {
  // The suite runs in a temporary folder; never write into a real library.
  assert.ok(!fs.existsSync(storeFiles().storeFile), 'run this test through tests/run.mjs');
  const image = parseAskImage(`data:image/png;base64,${PNG}`)!;
  saveAskImage(image);
  assert.deepEqual(fs.readFileSync(askImagePath(image.id)!), image.bytes);
  for (const id of ['../biibo-store.json', '..%2Fbiibo-store.json', `${'a'.repeat(64)}.png`, `${image.id}/..`]) assert.equal(askImagePath(id), null);
});

test('a reading without any content is rejected and long fields are cut', () => {
  assert.equal(parseImageNote('{"kind":"photo","text":"","observations":[],"unclear":""}', 'm'), null);
  const note = parseImageNote(JSON.stringify({ kind: 'chart', text: 'x'.repeat(900), observations: ['a', '', 3, 'b', 'c', 'd', 'e'], unclear: '' }), 'm')!;
  assert.equal(note.text.length, 500);
  assert.deepEqual(note.observations, ['a', 'b', 'c', 'd']);
  assert.match(imageNoteText(note, 'en'), /Visible：a; b; c; d/);
});

test('engines that cannot read pictures use the largest local vision model that fits', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/api/tags')) {
      return Response.json({ models: [
        { name: 'small', size: 1e9, details: { format: 'gguf' } },
        { name: 'text-only', size: 7e9, details: { format: 'gguf' } },
        { name: 'medium', size: 6e9, details: { format: 'gguf' } },
        { name: 'mlx', size: 8e9, details: { format: 'safetensors' } },
        { name: 'huge', size: 40e9, details: { format: 'gguf' } },
      ] });
    }
    const { model } = JSON.parse(init!.body!) as { model: string };
    return Response.json({ capabilities: model === 'text-only' ? ['completion'] : ['completion', 'vision'] });
  });
  assert.deepEqual(await imageReader('claude-code', 'sonnet'), { provider: 'ollama', model: 'medium' });
  assert.deepEqual(await imageReader('ollama', 'text-only'), { provider: 'ollama', model: 'medium' });
  assert.deepEqual(await imageReader('ollama', 'small'), { provider: 'ollama', model: 'small' });
  assert.deepEqual(await imageReader('gemini', 'any'), { provider: 'gemini', model: 'any' });
});

test('no local model means no reader', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  assert.equal(await imageReader('codex', 'default'), null);
});

test('pictures reach Ollama as base64 and text-only requests stay as they were', async t => {
  const sent: Array<{ messages: unknown[] }> = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init!.body!) as { messages?: unknown[] };
    if (!body.messages) return Response.json({ capabilities: ['completion', 'vision'] });
    sent.push(body as { messages: unknown[] });
    return Response.json({ message: { content: '{"kind":"histogram","text":"","observations":["peak at about 0.1"],"unclear":""}' } });
  });
  const image = parseAskImage(`data:image/png;base64,${PNG}`)!;
  const note = await readAskImage({ image, question: 'Is the threshold too high?', language: 'en', reader: { provider: 'ollama', model: 'small' }, runtime: DEFAULT_RUNTIME });
  assert.equal(note.observations[0], 'peak at about 0.1');
  assert.deepEqual((sent[0].messages[1] as { images: string[] }).images, [PNG]);
  await runChatCompletion({ provider: 'ollama', model: 'small', messages: [{ role: 'user', content: 'hi' }] });
  assert.deepEqual(sent[1].messages, [{ role: 'user', content: 'hi' }]);
});

test('OpenAI and Claude receive the picture in their own formats', async t => {
  const sent: Array<{ messages: Array<{ content: unknown }> }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { body?: string }) => {
    sent.push(JSON.parse(init!.body!));
    return Response.json(String(url).includes('/chat/completions')
      ? { choices: [{ message: { content: 'ok' } }] } : { content: [{ type: 'text', text: 'ok' }] });
  });
  const messages = [{ role: 'user' as const, content: 'look', images: [{ mime: 'image/png', data: PNG }] }];
  await runChatCompletion({ provider: 'openai', model: 'gpt-4o', cloudKey: 'test-key-000000000000', messages });
  await runChatCompletion({ provider: 'claude', model: 'claude-test', cloudKey: 'test-key-000000000000', messages });
  assert.deepEqual(sent[0].messages[0].content, [
    { type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
  ]);
  assert.deepEqual(sent[1].messages[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }, { type: 'text', text: 'look' },
  ]);
});
