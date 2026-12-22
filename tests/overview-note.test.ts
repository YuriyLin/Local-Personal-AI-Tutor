import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enterSandbox } from './helpers.js';

enterSandbox('overview-note');

const { addCourseMilestone, createManualCourse, generateOverviewMarkdown, updateFullCourse } = await import('../src/courses.js');
const { appendSections, mergeOverview, patchWeekRow } = await import('../src/overviewNote.js');
const { generateSyllabusPlan } = await import('../src/study.js');
const { store } = await import('../src/store.js');
type CoursePlanRecord = import('../src/store.js').CoursePlanRecord;

const text = (plan: CoursePlanRecord) => store.documents.get(store.personalNotes.get(plan.overview_note_id!)!.document_id)!.markdown;
const count = (source: string, part: string) => source.split(part).length - 1;

// Saves the note the way POST /api/notes does.
function editNote(plan: CoursePlanRecord, change: (markdown: string) => string) {
  const note = store.personalNotes.get(plan.overview_note_id!)!;
  const doc = store.documents.get(note.document_id)!;
  note.generated_markdown = note.manually_edited ? note.generated_markdown : doc.markdown;
  note.manually_edited = true;
  doc.markdown = change(doc.markdown);
}

const course = async (titles: string[]) => (await createManualCourse({
  course_title: 'Biology',
  weeks: titles.map((title, i) => ({ week_number: i + 1, label: `Week ${i + 1}`, title, week_type: 'lecture' })),
})).plan;

const OLD = '# T\n\n> S\n\n## Weeks\n\n| Week 1 | Lecture | A | a | — |\n\n## Exams\n\n- none';
const NEW = OLD.replace('| A |', '| B |').replace('- none', '| Final | 2026-12-20 |');

test('text around and between generated tables stays in place', () => {
  const mine = OLD.replace('## Exams', 'My own $1 remark\n\n## Exams') + '\n\nAt the end';
  const merged = mergeOverview(mine, OLD, NEW);
  assert.deepEqual(merged.pending, []);
  assert.equal(merged.markdown, NEW.replace('## Exams', 'My own $1 remark\n\n## Exams') + '\n\nAt the end');
});

test('a table the user changed is kept, and its new version is replaced in place next time', () => {
  const mine = OLD.replace('| A |', '| A (bring laptop) |');
  assert.equal(mergeOverview(mine, OLD, OLD).markdown, mine);
  const first = mergeOverview(mine, OLD, NEW);
  assert.deepEqual(first.pending.map(section => section.index), [0]);
  const once = appendSections(first.markdown, first.pending, true);
  assert.match(once, /bring laptop[\s\S]*## Weeks \(updated\)\n\n\| Week 1 \| Lecture \| B \|/);
  const again = mergeOverview(once, NEW, NEW.replace('| B |', '| C |'));
  assert.deepEqual(again.pending, []);
  assert.equal(count(again.markdown, '| Week 1 |'), 2);
  assert.match(again.markdown, /bring laptop[\s\S]*\| C \|/);
});

test('a summary can appear, change and go away', () => {
  const bare = OLD.replace('> S\n\n', '');
  assert.equal(mergeOverview(bare, bare, OLD).markdown, OLD);
  assert.doesNotMatch(mergeOverview(OLD, OLD, bare).markdown, /> S/);
  assert.match(mergeOverview(`${OLD}\n\nmine`, OLD, OLD.replace('> S', '> New')).markdown, /> New[\s\S]*mine$/);
});

test('one week row is patched only when it is unique', () => {
  const type = { zh: '考試', en: 'Exam' };
  assert.match(patchWeekRow(OLD, 1, type, 'X|Y')!, /\| Week 1 \| Exam \| X／Y \|/);
  assert.equal(patchWeekRow(`${OLD}\n\n${OLD}`, 1, type, 'X'), null);
  assert.equal(patchWeekRow(OLD, 2, type, 'X'), null);
});

test('milestones and course edits do not pile up tables in an edited note', async () => {
  const plan = await course(['Cells', 'Genes']);
  editNote(plan, markdown => `${markdown}\n\nMy remark`);
  assert.equal((await addCourseMilestone(plan.id, { title: 'Quiz', date: '2026-11-11' })).overview_update_mode, 'merged');
  await addCourseMilestone(plan.id, { title: 'Final', date: '2026-12-20' });
  const outcome = await updateFullCourse(plan.id, { weeks: plan.weeks.map(week => ({ ...week, title: `${week.title} 2` })) });
  assert.equal(outcome.overview_update_mode, 'merged');
  const markdown = text(outcome.plan);
  assert.equal(count(markdown, '| Week 1 |'), 1);
  assert.match(markdown, /Cells 2[\s\S]*Quiz[\s\S]*Final[\s\S]*My remark/);
  assert.equal(store.personalNotes.get(outcome.plan.overview_note_id!)?.generated_markdown, generateOverviewMarkdown(outcome.plan));
});

test('a note edited before the generated text was recorded is updated from the current plan', async () => {
  const plan = await course(['Cells']);
  editNote(plan, markdown => `${markdown}\n\nMy remark`);
  delete store.personalNotes.get(plan.overview_note_id!)!.generated_markdown;
  assert.equal((await addCourseMilestone(plan.id, { title: 'Quiz', date: '2026-11-11' })).overview_update_mode, 'merged');
  assert.match(text(plan), /Quiz[\s\S]*My remark/);
});

test('week folders follow a new syllabus, except names the user chose', async t => {
  Object.assign(store.settings, { provider: 'ollama', model: 'test-syllabus-model' });
  let planned: string[] = [];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content: JSON.stringify({
    course_title: 'Folders', summary: '', detected_weekdays: [], detected_start_date: null, exams: [],
    weeks: planned.map((title, i) => ({ week_number: i + 1, label: `Week ${i + 1}`, title, week_type: 'lecture', requires_material: true, topics: [title], objectives: [] })),
  }) } }));
  const outline = (titles: string[]) => {
    planned = titles;
    return titles.map((title, i) => `Week ${i + 1}: ${title}`).join('\n');
  };
  const first = await generateSyllabusPlan({ sourceName: 'a.txt', title: 'Folders', text: outline(['Intro', 'Trees', 'Forests', 'Boosting']) });
  const ids = first.plan.weeks.map(week => week.folder_id!);
  assert.ok(ids.every(Boolean));
  Object.assign(store.folders.get(ids[3])!, { name: 'My boosting files', custom_name: true });

  // Trees moves to week 3, Forests is dropped, and weeks 2 and 4 get new topics.
  const second = await generateSyllabusPlan({
    sourceName: 'b.txt', existingPlan: first.plan, text: outline(['Intro', 'Kernels', 'Trees', 'Networks']),
  });
  const weeks = second.plan.weeks;
  assert.equal(weeks[0].folder_id, ids[0]);
  assert.equal(weeks[2].folder_id, ids[1]);
  assert.equal(store.folders.get(ids[1])?.name, `${weeks[2].label} Trees`);
  assert.equal(weeks[3].folder_id, ids[3]);
  assert.equal(store.folders.get(ids[3])?.name, 'My boosting files');
  assert.ok(!ids.includes(weeks[1].folder_id!));
  assert.equal(store.folders.has(ids[2]), true);
  for (const week of weeks) assert.equal(week.folder_name, store.folders.get(week.folder_id!)?.name);

  const third = await generateSyllabusPlan({
    sourceName: 'c.txt', existingPlan: second.plan, text: outline(['Intro', 'Margins', 'Trees', 'Networks']),
  });
  assert.equal(third.plan.weeks[1].folder_id, weeks[1].folder_id);
  assert.deepEqual(third.renamed_folders.map(item => item.to), [`${weeks[1].label} Margins`]);
});
