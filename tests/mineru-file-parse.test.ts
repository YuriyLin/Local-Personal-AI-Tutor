import assert from 'node:assert/strict';
import test from 'node:test';
import { mineruParse, pdfBlocks } from '../src/ingest.js';

test('MinerU caption fields preserve image, table and code descriptions', () => {
  const blocks = pdfBlocks([
    { type: 'image', page_idx: 0, img_path: 'images/a.png', image_caption: ['An image'] },
    { type: 'table', page_idx: 1, table_caption: ['A table'], table_body: '<table><tr><td>Cell</td></tr></table>' },
    { type: 'table', page_idx: 1, captions: [], table_caption: ['Fallback table'], table_body: '|a|b|' },
    { type: 'code', page_idx: 1, code_caption: 'A code sample', code_body: 'print(1)' },
    { type: 'chart', page_idx: 2, chart_caption: ['A chart'], content: 'A rising trend' },
  ]);
  assert.match(blocks[0].text, /An image/);
  assert.match(blocks[1].text, /A table/);
  assert.match(blocks[1].text, /Cell/);
  assert.match(blocks[2].text, /Fallback table/);
  assert.match(blocks[3].text, /A code sample/);
  assert.match(blocks[3].text, /```\nprint\(1\)\n```/);
  assert.match(blocks[4].text, /A chart/);
  assert.deepEqual(blocks.map(block => block.page), [1, 2, 2, 2, 3]);
});

test('structured MinerU code keeps its existing Markdown fence', () => {
  const blocks = pdfBlocks({ pages: [{ page_idx: 2, blocks: [
    { type: 'code', sub_type: 'code', content: '```python\nprint(1)\n```', captions: [{ content: 'Example' }] },
  ] }] });
  assert.equal(blocks[0].text, 'Example\n\n```python\nprint(1)\n```');
  assert.equal(blocks[0].page, 3);
});

test('legacy MinerU lists retain item order and original markers', () => {
  const blocks = pdfBlocks([
    { type: 'list', page_idx: 0, list_items: ['1. first', '    - nested', '2. second'] },
    { type: 'index', page_idx: 1, list_items: ['- [Section A](#section-a)'] },
  ]);
  assert.equal(blocks[0].text, '1. first\n    - nested\n2. second');
  assert.equal(blocks[1].text, '- [Section A](#section-a)');
  assert.deepEqual(blocks.map(block => block.page), [1, 2]);
});

test('MinerU v1 file-parse uses its single-file contract and checks result origins', async t => {
  const oldUrl = process.env.AITA_MINERU_URL;
  process.env.AITA_MINERU_URL = 'http://127.0.0.1:8003';
  t.after(() => { if (oldUrl === undefined) delete process.env.AITA_MINERU_URL; else process.env.AITA_MINERU_URL = oldUrl; });
  let statusUrl = 'http://127.0.0.1:8003/v1/file_parse/request';
  let resultUrl = 'http://127.0.0.1:8003/v1/file_parse/request/result';
  let statusValue = 'completed';
  let postCount = 0;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = String(input);
    if (url.endsWith('/openapi.json')) return Response.json({ paths: { '/v1/file_parse': {} } });
    if (url.endsWith('/v1/file_parse') && init?.method === 'POST') {
      const form = init.body as FormData;
      assert.ok(form.get('file') instanceof Blob);
      assert.equal(form.get('files'), null);
      assert.equal(form.get('ocr_mode'), 'ocr');
      assert.equal(form.get('output_formats'), 'default');
      assert.equal(form.get('wait_timeout'), '0');
      postCount++;
      if (postCount === 1) return new Response('zip-data');
      return Response.json({ status_url: statusUrl }, { status: 202 });
    }
    if (url.endsWith('/v1/file_parse/request')) return Response.json({ status: statusValue, result_url: resultUrl });
    if (url.endsWith('/v1/file_parse/request/result')) return new Response('zip-data');
    throw new Error(`Unexpected URL ${url}`);
  });
  assert.equal((await mineruParse('slide.png', Buffer.from('image'))).toString(), 'zip-data');
  assert.equal((await mineruParse('slide.png', Buffer.from('image'))).toString(), 'zip-data');
  resultUrl = 'http://example.com/exfiltrate';
  await assert.rejects(mineruParse('slide.png', Buffer.from('image')), /外部位址/);
  statusValue = 'submission_unknown';
  await assert.rejects(mineruParse('slide.png', Buffer.from('image')), /任務提交狀態未知/);
  statusUrl = '';
  await assert.rejects(mineruParse('slide.png', Buffer.from('image')), /任務狀態位址/);
});
