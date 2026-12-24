import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { enterSandbox } from './helpers.js';

enterSandbox('terms');

const { createCalendarEvent, createManualCourse, updateCalendarSettings, updateFullCourse } = await import('../src/courses.js');
const { clearSmartScheduleEvents, generateSmartSchedulePlan } = await import('../src/scheduler.js');
const { loadStore, persistStoreNow, store, storeFiles, termStartOf } = await import('../src/store.js');
const { generateSyllabusPlan } = await import('../src/study.js');
const { currentTermId, inTerm, shiftTerm, startDateFitsTerm, summarizeTerms, syllabusTerm, termOfDate, termOfMonth } = await import('../src/terms.js');
const { firstSyllabusDate } = await import('../src/courses.js');
const { resolveCourseTimeline } = await import('../src/timeline.js');

const datesOf = (id: string) => {
  const plan = store.coursePlans.get(id)!;
  return resolveCourseTimeline(plan, termStartOf(plan)).week_dates;
};
const course = async (title: string, extra: Record<string, unknown> = {}) => (await createManualCourse({
  course_title: title,
  weeks: [{ week_number: 1, title: 'Introduction' }, { week_number: 2, title: 'Regression' }] as never,
  ...extra,
})).plan;

beforeEach(() => {
  store.coursePlans.clear();
  store.calendarEvents.clear();
  store.folders.clear();
  store.calendarSettings = { terms: {} };
});

test('August to January is the first semester and February to July the second', () => {
  const cases: Array<[string, string]> = [
    ['2026-07-31', '2025-2'], ['2026-08-01', '2026-1'], ['2026-12-31', '2026-1'],
    ['2027-01-31', '2026-1'], ['2027-02-01', '2026-2'], ['2027-07-31', '2026-2'], ['2027-08-01', '2027-1'],
  ];
  for (const [date, id] of cases) assert.equal(termOfDate(date), id, date);
  assert.equal(shiftTerm('2026-1', 1), '2026-2');
  assert.equal(shiftTerm('2026-1', -1), '2025-2');
  assert.equal(shiftTerm('2026-2', -4), '2024-2');
  assert.equal(startDateFitsTerm('2026-2', '2027-01-20'), true);
  assert.equal(startDateFitsTerm('2026-2', '2026-12-31'), false);
  assert.equal(startDateFitsTerm('2026-1', '2027-02-01'), false);
});

test('the term is read from the usual ways a syllabus names it', () => {
  assert.equal(syllabusTerm('115學年度第1學期 機器學習'), '2026-1');
  assert.equal(syllabusTerm('115 學年度第二學期'), '2026-2');
  assert.equal(syllabusTerm('115學年度下學期'), '2026-2');
  assert.equal(syllabusTerm('CS229, Fall 2026'), '2026-1');
  assert.equal(syllabusTerm('2027 Spring Semester'), '2026-2');
  assert.equal(syllabusTerm('115學年度課程大綱'), null);
  assert.equal(syllabusTerm('Machine Learning'), null);
});

test('every term with content is listed, however old, next to the current and next term', () => {
  const summary = summarizeTerms([{ term_id: '2019-2' }, { term_id: '2026-1' }, { term_id: '2026-1' }, { term_id: null }], {}, '2026-1');
  assert.deepEqual(summary.list, [{ id: '2026-2', count: 0 }, { id: '2026-1', count: 2 }, { id: '2019-2', count: 1 }]);
  assert.deepEqual(summary.choices, ['2026-2', '2026-1', '2025-2', '2025-1', '2024-2', '2024-1', '2019-2']);
});

test('changing the start date of one term leaves the courses of another where they are', async () => {
  const fall = await course('Machine Learning', { term_id: '2026-1' });
  const spring = await course('Deep Learning', { term_id: '2026-2' });
  updateCalendarSettings({ term_id: '2026-1', start_date: '2026-09-07' });
  const before = datesOf(fall.id);
  assert.ok(before);
  updateCalendarSettings({ term_id: '2026-2', start_date: '2027-02-22' });
  assert.deepEqual(datesOf(fall.id), before);
  assert.notDeepEqual(datesOf(spring.id), before);
  assert.throws(() => updateCalendarSettings({ term_id: '2026-1', start_date: '2027-03-01' }), /學期/);
  assert.throws(() => updateCalendarSettings({ start_date: '2026-09-07' }), /學期/);
  updateCalendarSettings({ term_id: '2026-2', start_date: null });
  assert.deepEqual(store.calendarSettings.terms, { '2026-1': '2026-09-07' });
});

test('only a project can be without a term, and it then belongs to every term', async () => {
  const { plan } = await createManualCourse({ workspace_type: 'project', course_title: 'Thesis', term_id: null });
  assert.equal(plan.term_id, null);
  assert.ok(inTerm(plan, '2026-1') && inTerm(plan, '2030-2'));
  await assert.rejects(course('Algebra', { term_id: null }), /學期/);
  await assert.rejects(course('Algebra', { term_id: '2026-3' }), /學期/);
  assert.equal(store.coursePlans.size, 1);

  const algebra = await course('Algebra', { term_id: '2025-2' });
  const kept = await updateFullCourse(algebra.id, { summary: 'New summary' });
  assert.equal(kept.plan.term_id, '2025-2');
  const moved = await updateFullCourse(algebra.id, { term_id: '2026-1' });
  assert.equal(moved.plan.term_id, '2026-1');
  await assert.rejects(updateFullCourse(algebra.id, { term_id: null }), /學期/);
});

test('an import takes the term from the syllabus, and an update keeps the term of the course', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError('offline'); }) as typeof fetch;
  try {
    const weeks = 'Week 1 Introduction\nWeek 2 Regression\nWeek 3 Trees';
    const named = await generateSyllabusPlan({ sourceName: 'a.txt', text: `115學年度第2學期 機器學習\n${weeks}`, defaultTermId: '2026-1' });
    assert.equal(named.plan.term_id, '2026-2');
    assert.equal(named.detected_schedule.term_id, '2026-2');
    const chosen = await generateSyllabusPlan({ sourceName: 'b.txt', text: `統計學\n${weeks}`, defaultTermId: '2025-2' });
    assert.equal(chosen.plan.term_id, '2025-2');
    assert.equal(chosen.detected_schedule.term_id, null);
    const picked = await generateSyllabusPlan({ sourceName: 'd.txt', text: `115學年度第2學期 線性代數\n${weeks}`, termId: '2025-1', defaultTermId: '2026-1' });
    assert.equal(picked.plan.term_id, '2025-1');
    assert.deepEqual([picked.detected_schedule.term_id, picked.detected_schedule.term_chosen], ['2026-2', true]);
    const updated = await generateSyllabusPlan({ sourceName: 'c.txt', text: `116學年度第1學期 統計學\n${weeks}`, existingPlan: chosen.plan });
    assert.equal(updated.plan.id, chosen.plan.id);
    assert.equal(updated.plan.term_id, '2025-2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a syllabus with only months and days gets its term from the first dated week', async () => {
  const table = (first: string, second: string) =>
    `| Week | Date | Topic | Homework |\n|---|---|---|---|\n| 1 | ${first} | Introduction | |\n| 2 | ${second} | Regression | HW 1/3 |\n| | Jan. 5 | Announce the final score | |`;
  assert.deepEqual(firstSyllabusDate(table('Sep. 7', 'Sep. 14')), { date: '2000-09-07', has_year: false });
  assert.deepEqual(firstSyllabusDate('Week 1 2027/2/22 Intro\nWeek 2 3/1 Trees'), { date: '2027-02-22', has_year: true });
  assert.equal(firstSyllabusDate('Week 1 Intro\nWeek 2 HW 1/3'), null);

  assert.equal(termOfMonth('2000-09-07', '2026-1', '2026-12-23'), '2026-1');
  assert.equal(termOfMonth('2000-09-07', '2025-1', '2026-12-23'), '2025-1');
  assert.equal(termOfMonth('2000-02-22', '2026-1', '2026-12-23'), '2026-2');
  assert.equal(termOfMonth('2000-09-07', '2026-2', '2026-12-23'), '2026-1');
  assert.equal(termOfMonth('2000-09-13', '2026-2', '2027-07-20'), '2027-1');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError('offline'); }) as typeof fetch;
  try {
    // The spring term is on screen, but the dates start in September.
    const fall = await generateSyllabusPlan({ sourceName: 'fall.txt', text: table('Sep. 7', 'Sep. 14'), title: 'ML', defaultTermId: shiftTerm(currentTermId(), currentTermId().endsWith('1') ? 1 : 0) });
    assert.match(fall.plan.term_id!, /-1$/);
    assert.equal(fall.detected_schedule.term_year_guessed, true);
    assert.equal(fall.detected_schedule.start_date, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a smart schedule can be limited to one term', async () => {
  const fall = await course('Machine Learning', { term_id: '2026-1', exams: [{ title: 'Midterm', date: '2026-10-20' }] as never });
  const spring = await course('Deep Learning', { term_id: '2026-2', exams: [{ title: 'Final', date: '2026-10-21' }] as never });
  const run = async (termId?: string) => new Set((await generateSmartSchedulePlan({
    start_date: '2026-10-12', horizon_days: 14, daily_limit: 5, use_ai: false, term_id: termId,
  })).tasks.map((task) => task.course_id));
  const [all, limited] = [await run(), await run('2026-1')];
  assert.ok(all.has(fall.id) && all.has(spring.id));
  assert.ok(limited.has(fall.id) && !limited.has(spring.id));

  for (const id of [fall.id, spring.id]) {
    createCalendarEvent({ title: 'Review', date: '2026-10-13', category: 'todo', course_id: id, source: 'smart_schedule' });
  }
  assert.equal(clearSmartScheduleEvents({ term_id: '2026-1' }).deleted_count, 1);
  assert.deepEqual([...store.calendarEvents.values()].map((event) => event.course_id), [spring.id]);
});

test('a store from before terms is backed up once and keeps every date', async () => {
  const shared = await course('No own date');
  const own = await course('Own date', { schedule: { start_date_override: '2025-02-17' } });
  const { plan: project } = await createManualCourse({ workspace_type: 'project', course_title: 'Contest' });
  persistStoreNow();
  const { dataDir, storeFile } = storeFiles();
  const old = JSON.parse(fs.readFileSync(storeFile, 'utf-8'));
  old.calendarSettings = { semester_start_date: '2026-09-07' };
  for (const plan of old.coursePlans) delete plan.term_id;
  const oldText = JSON.stringify(old);
  fs.writeFileSync(storeFile, oldText);
  const backups = () => fs.readdirSync(dataDir).filter((name) => name.startsWith('biibo-store.before-terms.'));

  assert.equal(backups().length, 0);
  loadStore();
  assert.deepEqual(store.calendarSettings.terms, { '2026-1': '2026-09-07' });
  assert.equal(store.coursePlans.get(shared.id)!.term_id, '2026-1');
  assert.equal(store.coursePlans.get(own.id)!.term_id, '2024-2');
  assert.equal(store.coursePlans.get(project.id)!.term_id, '2026-1');
  for (const plan of store.coursePlans.values()) {
    assert.deepEqual(resolveCourseTimeline(plan, termStartOf(plan)), resolveCourseTimeline(plan, '2026-09-07'), plan.course_title);
  }
  assert.equal(backups().length, 1);
  assert.equal(fs.readFileSync(path.join(dataDir, backups()[0]), 'utf-8'), oldText);

  store.coursePlans.get(project.id)!.term_id = null;
  persistStoreNow();
  loadStore();
  assert.equal(store.coursePlans.get(project.id)!.term_id, null);
  assert.equal(store.coursePlans.get(own.id)!.term_id, '2024-2');
  assert.equal(backups().length, 1);
});
