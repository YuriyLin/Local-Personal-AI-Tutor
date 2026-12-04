import assert from 'node:assert/strict';
import test from 'node:test';
import { store } from '../src/store.js';
import { generateSyllabusPlan } from '../src/study.js';

test('syllabus AI dates absent from source are not saved as structured dates', async t => {
  store.settings.provider = 'ollama';
  store.settings.model = 'test-syllabus-model';
  store.settings.language = 'zh-Hant';
  let proposedDate = '2026-09-15';
  let proposedStart = '2026-09-15';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content: JSON.stringify({
    course_title: 'Synthetic Course', summary: '', detected_weekdays: [], detected_start_date: proposedStart,
    weeks: [
      { week_number: 1, label: 'Week 1', title: 'Introduction', week_type: 'lecture', requires_material: true, topics: ['Introduction'], objectives: [] },
      { week_number: 4, label: 'Week 4', title: 'Final Exam', week_type: 'exam', requires_material: false, topics: [], objectives: [] },
    ],
    exams: [{ title: 'Final Exam', date: proposedDate, notes: 'Final Exam' }],
  }) } }));
  const missing = await generateSyllabusPlan({ sourceName: 'missing.txt', text: 'Course: Synthetic\nWeek 1: Introduction\nWeek 4: Final Exam' });
  assert.equal(missing.enriched, true);
  assert.equal(missing.plan.exams[0].date, '');
  assert.match(missing.plan.exams[0].notes, /日期未在原文找到/);
  assert.equal(missing.plan.schedule?.start_date_override, null);
  assert.equal(store.calendarSettings.semester_start_date, null);

  proposedDate = '2026-12-14';
  proposedStart = '2026-09-08';
  const present = await generateSyllabusPlan({ sourceName: 'present.txt', text: 'Course: Synthetic\nWeek 1: 2026/9/8 Introduction\nWeek 4: Final Exam 2026.12.14' });
  assert.equal(present.plan.exams[0].date, '2026-12-14');
  assert.doesNotMatch(present.plan.exams[0].notes, /日期未在原文找到/);
  assert.equal(present.plan.schedule?.start_date_override, '2026-09-08');

  store.settings.language = 'en';
  proposedStart = '';
  const chineseDate = await generateSyllabusPlan({ sourceName: 'chinese-date.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam 2026年12月14日' });
  assert.equal(chineseDate.plan.exams[0].date, '2026-12-14');
  proposedStart = '2026-09-08';
  const namedDates = await generateSyllabusPlan({ sourceName: 'named-dates.txt', text: 'Week 1: September 8, 2026 Introduction\nWeek 4: Final Exam 14 Dec 2026' });
  assert.equal(namedDates.plan.exams[0].date, '2026-12-14');
  assert.equal(namedDates.plan.schedule?.start_date_override, '2026-09-08');
  proposedDate = '2026-12-14 08:00';
  const missingTime = await generateSyllabusPlan({ sourceName: 'missing-time.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam 14 Dec 2026' });
  assert.equal(missingTime.plan.exams[0].date, '');
  assert.match(missingTime.plan.exams[0].notes, /AI date not found in the source/);
  proposedDate = '2026-12-15';
  proposedStart = '';
  const absentEnglish = await generateSyllabusPlan({ sourceName: 'missing-en.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam' });
  assert.equal(absentEnglish.plan.exams[0].date, '');
  assert.match(absentEnglish.plan.exams[0].notes, /AI date not found in the source/);
  proposedDate = '2026-12-14';
  const partialNumber = await generateSyllabusPlan({ sourceName: 'partial-number.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam\nReference 12026-12-140' });
  assert.equal(partialNumber.plan.exams[0].date, '');

  const noDayChar = await generateSyllabusPlan({ sourceName: 'zh-no-day.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam 2026年12月14' });
  assert.equal(noDayChar.plan.exams[0].date, '2026-12-14');

  proposedDate = 'Dec 14, 2026';
  const namedProposed = await generateSyllabusPlan({ sourceName: 'iso-source.txt', text: 'Week 1: Introduction\nWeek 4: Final Exam 2026-12-14' });
  assert.equal(namedProposed.plan.exams[0].date, 'Dec 14, 2026');
});

test('a long syllabus is sent in complete batches and weeks the model drops are restored', async t => {
  store.settings.provider = 'ollama';
  store.settings.model = 'test-syllabus-model';
  store.settings.language = 'zh-Hant';
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: { body?: unknown }) => {
    sent.push(JSON.parse(String(options?.body)).messages[1].content);
    return Response.json({ message: { content: JSON.stringify({
      course_title: 'Long Course', summary: '', exams: [],
      weeks: [{ week_number: 1, label: 'Week 1', title: 'Topic 1', week_type: 'lecture', requires_material: true, topics: [], objectives: [] }],
    }) } });
  });
  const text = Array.from({ length: 18 }, (_, i) => `Week ${i + 1}: Topic ${i + 1}\n- ${'detail '.repeat(80)}marker-${i + 1}-end`).join('\n');
  const result = await generateSyllabusPlan({ sourceName: 'long.txt', text });
  assert.ok(sent.length > 1);
  for (let week = 1; week <= 18; week++) assert.ok(sent.join('\n').includes(`marker-${week}-end`));
  assert.deepEqual(result.plan.weeks.map(week => week.week_number), Array.from({ length: 18 }, (_, i) => i + 1));
});
