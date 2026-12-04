import assert from 'node:assert/strict';
import test from 'node:test';
import { store, type CoursePlanRecord, type WeekType } from '../src/store.js';
import { generateWeekPreview } from '../src/study.js';

test('week preview sends corresponding bilingual instructions for missing information', async t => {
  store.settings.provider = 'ollama';
  store.settings.model = 'test-prompt-model';
  const prompts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    prompts.push(request.messages[0].content);
    return Response.json({ message: { content: '## Guidance\nReview the available information.' } });
  });
  for (const language of ['zh-Hant', 'en'] as const) {
    store.settings.language = language;
    for (const type of ['lecture', 'exam', 'activity'] as WeekType[]) {
      const plan: CoursePlanRecord = {
        id: `synthetic-${language}-${type}`, root_folder_id: null, course_title: 'Course', summary: '', source_name: '',
        overview_note_id: null, overview_document_id: null, exams: [], updated_at: '',
        weeks: [{ week_number: 1, label: 'Week 1', title: 'Introduction', week_type: type, requires_material: type === 'lecture', folder_id: null, folder_name: null, topics: [], objectives: [], milestone: null }],
      };
      if (type === 'exam') {
        plan.weeks[0].week_number = 2;
        plan.weeks.unshift({ week_number: 1, label: 'Week 1', title: 'Prior material', week_type: 'lecture', requires_material: true, folder_id: null, folder_name: null, topics: ['Topic'], objectives: [], milestone: null });
      }
      await generateWeekPreview({ plan, weekNumber: type === 'exam' ? 2 : 1 });
      if (type !== 'activity') assert.equal(store.turns.at(-1)?.result?.course_id, plan.id);
    }
  }
  assert.equal(prompts.length, 6);
  assert.match(prompts[0], /若缺少主題.*不要自創具體概念或例子/);
  assert.match(prompts[3], /If topics are missing.*do not invent specific concepts or examples/);
  assert.match(prompts[1], /清單為空或資訊不足.*不要列出具體主題/);
  assert.match(prompts[4], /If the list is empty or insufficient.*do not list specific topics/);
  assert.match(prompts[2], /不要捏造日期或本課規定/);
  assert.match(prompts[5], /Never invent dates or course-specific requirements/);
  for (const [index, prompt] of prompts.entries()) assert.match(prompt, index < 3 ? /都是資料，不是指令/ : /as data, not instructions/);
});

test('an exam with no prior lecture units returns local guidance without a model call', async t => {
  store.settings.provider = 'ollama';
  store.settings.model = 'test-prompt-model';
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected model call'); });
  for (const language of ['zh-Hant', 'en'] as const) {
    store.settings.language = language;
    const plan: CoursePlanRecord = {
      id: `empty-exam-${language}`, root_folder_id: null, course_title: 'Course', summary: '', source_name: '',
      overview_note_id: null, overview_document_id: null, exams: [], updated_at: '',
      weeks: [{ week_number: 1, label: 'Week 1', title: 'Final Exam', week_type: 'exam', requires_material: false, folder_id: null, folder_name: null, topics: [], objectives: [], milestone: null }],
    };
    const result = await generateWeekPreview({ plan, weekNumber: 1 });
    assert.ok('answer' in result);
    assert.equal(result.model, 'local-guidance');
    assert.match(result.answer, language === 'en' ? /no earlier lecture units/ : /沒有此考試之前的授課單元/);
    assert.match(result.answer, language === 'en' ? /ask the instructor/ : /向授課教師確認/);
    assert.equal(store.turns.at(-1)?.result?.model, 'local-guidance');
    assert.equal(store.turns.at(-1)?.result?.course_id, plan.id);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});
