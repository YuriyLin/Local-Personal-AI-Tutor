import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { enterSandbox } from './helpers.js';

enterSandbox('timeline');

const { createManualCourse, updateCalendarEvent, weekdaysInSource } = await import('../src/courses.js');
const { loadQuizHistory } = await import('../src/quizHistory.js');
const { applySmartScheduleTasks, generateSmartSchedulePlan } = await import('../src/scheduler.js');
const { store } = await import('../src/store.js');
const { extractMilestonesFromText, mergeMilestones, milestoneKind, resolveCourseTimeline, undescribedExamWeeks } = await import('../src/timeline.js');

beforeEach(() => {
  for (const map of [store.documents, store.chunks, store.folders, store.documentInfo, store.personalNotes, store.coursePlans, store.calendarEvents]) map.clear();
  store.calendarSettings = { semester_start_date: null };
  loadQuizHistory();
});

const milestone = (title: string, date = '', week: number | null = null, notes = '') => ({ title, date, week, notes });
const week = (n: number, title: string, week_type = 'lecture') => ({ week_number: n, label: `Week ${n}`, title, week_type });

async function course(input: Record<string, unknown>) {
  const { plan } = await createManualCourse({ workspace_type: 'course', course_title: 'Course', ...input } as never);
  return plan;
}

test('milestone kinds separate exams, deadlines, activities and announcements', () => {
  assert.equal(milestoneKind('Midterm'), 'exam');
  assert.equal(milestoneKind('期末報告繳交'), 'deadline');
  assert.equal(milestoneKind('Final Project Presentation'), 'activity');
  assert.equal(milestoneKind('Announce the final score', 'exam'), 'activity');
  assert.equal(milestoneKind('公布期末考成績', 'exam'), 'activity');
});

test('year-less dates follow the term and roll over into January', async () => {
  const plan = await course({
    schedule: { weekdays: [1], start_date_override: '2026-09-07' },
    weeks: [week(1, 'Intro'), week(9, 'Midterm', 'exam')],
    exams: [milestone('Midterm', 'Nov. 2'), milestone('Final Project Review', 'Jan. 8'), milestone('Report', '', 1)],
  });
  const timeline = resolveCourseTimeline(plan, null);
  assert.equal(timeline.anchor_source, 'course');
  assert.deepEqual(timeline.milestones.map((m) => m.resolved_date), ['2026-11-02', '2027-01-08', '2026-09-07']);
  assert.deepEqual(timeline.milestones.map((m) => m.resolved_from), ['date', 'date', 'week']);
  assert.equal(timeline.milestones[0].linked_week, 9);
  assert.deepEqual(undescribedExamWeeks(plan, timeline), []);
  assert.equal(timeline.suggested_start, null);
});

test('a dated milestone in a known week suggests the missing start date, and conflicting ones suggest nothing', async () => {
  const plan = await course({
    schedule: { weekdays: [3] },
    weeks: [week(1, 'Intro'), week(8, 'Midterm', 'exam'), week(14, 'Final exam', 'exam')],
    exams: [milestone('Midterm', '2026-10-28', 8)],
  });
  const timeline = resolveCourseTimeline(plan, null);
  assert.equal(timeline.anchor, null);
  assert.deepEqual(timeline.week_dates.get(1), []);
  assert.equal(timeline.suggested_start?.date, '2026-09-07');
  plan.exams.push(milestone('Final exam', '2026-12-23', 14));
  assert.equal(resolveCourseTimeline(plan, null).suggested_start, null);
});

test('re-importing a syllabus keeps user milestones and reports changed dates', () => {
  const merged = mergeMilestones(
    [milestone('Midterm', '2026-11-02', null, 'Bring a calculator'), milestone('Final', '2026-12-14'), milestone('My study group', '2026-10-01')],
    [milestone('Midterm', 'Nov. 2'), milestone('Final', '2026-12-21')]
  );
  assert.deepEqual(merged.exams.map((e) => [e.title, e.date]), [
    ['Midterm', '2026-11-02'], ['Final', '2026-12-21'], ['My study group', '2026-10-01'],
  ]);
  assert.equal(merged.exams[0].notes, 'Bring a calculator');
  assert.deepEqual(merged.kept, ['My study group']);
  assert.deepEqual(merged.date_changes, [{ title: 'Final', from: '2026-12-14', to: '2026-12-21' }]);
});

test('pasted timetables become milestones, using the end of a date range', () => {
  const found = extractMilestonesFromText(
    '1. 2026/11/1 ~ 11/20 初賽上傳\n決賽結果 12月22日 23:59 截止\n- Final demo: Jan. 8\n沒有日期的一行\n2026/11/1 ~ 11/20 初賽上傳',
    '2026-12-21'
  );
  assert.deepEqual(found.map(({ title, date }) => [title, date]), [
    ['初賽上傳', '2026-11-20'], ['決賽結果 截止', '2026-12-22'], ['Final demo', '2027-01-08'],
  ]);
});

test('weekdays are accepted only when the syllabus names them', () => {
  assert.deepEqual(weekdaysInSource('上課時間：週三、週五', [0, 1, 3, 5]), [3, 5]);
  assert.deepEqual(weekdaysInSource('Week 1 Introduction', [1, 2, 3]), []);
});

test('scheduler finishes before the deadline, avoids chosen weekdays and does not repeat finished work', async () => {
  const plan = await course({
    schedule: { weekdays: [1], start_date_override: '2026-09-07' },
    exams: [milestone('Final exam', '2026-12-18'), milestone('Announce the final score', '2026-12-20')],
  });
  const input = { start_date: '2026-12-07', horizon_days: 14, skip_weekdays: [0, 6], use_ai: false };
  const first = await generateSmartSchedulePlan(input);
  assert.ok(first.tasks.length > 0);
  for (const task of first.tasks) {
    assert.ok(task.date <= '2026-12-18', `${task.title} on ${task.date}`);
    assert.ok(![0, 6].includes(new Date(`${task.date}T00:00:00Z`).getUTCDay()));
    assert.doesNotMatch(task.title, /Announce/);
    assert.ok(task.task_key);
  }
  assert.deepEqual(first.warnings, []);

  // Renaming a suggestion and ticking it off must not bring the same work back.
  const { events } = applySmartScheduleTasks({ tasks: [first.tasks[0]] });
  updateCalendarEvent(events[0].id, { title: 'Renamed by me', completed: true });
  const second = await generateSmartSchedulePlan(input);
  assert.ok(!second.tasks.some((task) => task.task_key === first.tasks[0].task_key));

  await assert.rejects(generateSmartSchedulePlan({ ...input, skip_weekdays: [0, 1, 2, 3, 4, 5, 6] }), /至少保留|at least one/);
  assert.ok(store.coursePlans.has(plan.id));
});

test('scheduler reports what it cannot see and what does not fit', async () => {
  await course({
    course_title: 'No start date',
    schedule: { weekdays: [2] },
    weeks: [week(1, 'Intro')],
    exams: [milestone('Take-home essay')],
  });
  const hidden = await generateSmartSchedulePlan({ start_date: '2026-12-07', use_ai: false });
  assert.deepEqual(hidden.warnings.map((w) => w.code), ['missing_start_date', 'undated_milestones']);
  assert.deepEqual(hidden.warnings[1].items, ['Take-home essay']);

  for (const name of ['A', 'B', 'C']) await course({ course_title: name, exams: [milestone(`${name} exam`, '2026-12-09')] });
  const tight = await generateSmartSchedulePlan({ start_date: '2026-12-07', horizon_days: 3, daily_limit: 1, use_ai: false });
  assert.ok(tight.unscheduled.length > 0);
  const perDay = new Map<string, number>();
  for (const task of tight.tasks) perDay.set(task.date, (perDay.get(task.date) || 0) + 1);
  assert.ok([...perDay.values()].every((n) => n <= 1));
});

test('an explicit course type wins over a project-like title', async () => {
  const plan = await course({ course_title: '資料探勘專題', weeks: [week(1, '課程介紹')] });
  assert.equal(plan.workspace_type, 'course');
});
