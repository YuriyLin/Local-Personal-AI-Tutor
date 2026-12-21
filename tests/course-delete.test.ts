import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { enterSandbox } from './helpers.js';

const sandbox = enterSandbox('course-delete');
const priorDataDir = process.env.BIIBO_DATA_DIR;
process.env.BIIBO_DATA_DIR = path.join(sandbox, 'data');

const { createCalendarEvent, createManualCourse, deleteCoursePlan } = await import('../src/courses.js');
const { deleteCourseWithContent, previewCourseContentDelete } = await import('../src/courseDelete.js');
const { listQuizSessions, registerQuiz, submitQuiz } = await import('../src/quizHistory.js');
const { store } = await import('../src/store.js');
type QuizQuestionItem = import('../src/study.js').QuizQuestionItem;

after(() => {
  if (priorDataDir === undefined) delete process.env.BIIBO_DATA_DIR;
  else process.env.BIIBO_DATA_DIR = priorDataDir;
});

function addDoc(id: string, kind: 'pdf' | 'note' | 'personal', folderId: string | null, originalId: string | null = null) {
  store.documents.set(id, {
    id,
    name: `${id}.${kind === 'pdf' ? 'pdf' : 'md'}`,
    kind,
    original_id: originalId,
    note_id: null,
    raw_path: null,
    markdown: `# ${id}`,
    html: `<h1>${id}</h1>`,
    active: true,
    created_at: new Date().toISOString(),
  } as never);
  store.documentInfo.set(id, { folder_id: folderId, summary: '' } as never);
}

function addTurn(id: number, conversationId: string, courseId: string | null) {
  if (!store.conversations.has(conversationId)) {
    store.conversations.set(conversationId, { id: conversationId, title: conversationId, created: new Date().toISOString(), seq: id });
  }
  store.turns.push({ id, conversation_id: conversationId, question: `q${id}`, answer: `a${id}`, result: { course_id: courseId } });
}

const question: QuizQuestionItem = {
  id: 'q1', stem: 'Question', stem_html: '', options: ['a', 'b', 'c', 'd'], options_html: ['', '', '', ''],
  correct_index: 0, hint: '', hint_html: '', explanation: '', explanation_html: '', page_ref: 1, concept: 'Concept',
};

async function seedCourse(title: string) {
  const { plan } = await createManualCourse({
    course_title: title,
    weeks: [{ week_number: 1, label: 'Week 1', title: 'Intro', week_type: 'lecture' }],
  });
  return plan;
}

test('deleting a course with its content removes what belongs to it and keeps the rest', async () => {
  const plan = await seedCourse('Machine Learning');
  const other = await seedCourse('Other Course');
  const weekFolder = plan.weeks[0].folder_id!;
  const rootFolder = plan.root_folder_id!;
  const overviewNote = plan.overview_note_id!;
  assert.ok(weekFolder && rootFolder && overviewNote);

  addDoc('ml-slides', 'pdf', weekFolder);
  addDoc('ml-slides-parsed', 'note', weekFolder, 'ml-slides');
  addDoc('ml-note-doc', 'personal', rootFolder, 'ml-slides');
  store.personalNotes.set('ml-note', { id: 'ml-note', original_id: 'ml-slides', document_id: 'ml-note-doc' });
  addDoc('outside-note-doc', 'personal', null, 'ml-slides');
  store.personalNotes.set('outside-note', { id: 'outside-note', original_id: 'ml-slides', document_id: 'outside-note-doc' });
  addDoc('loose-pdf', 'pdf', null);
  addDoc('other-pdf', 'pdf', other.root_folder_id!);

  const firstTurn = (store.turns.at(-1)?.id || 0) + 1;
  addTurn(firstTurn, 'conv-ml', plan.id);
  addTurn(firstTurn + 1, 'conv-ml', plan.id);
  addTurn(firstTurn + 2, 'conv-mixed', plan.id);
  addTurn(firstTurn + 3, 'conv-mixed', other.id);
  addTurn(firstTurn + 4, 'conv-global', null);

  submitQuiz(registerQuiz(plan.id, 'ml-slides', 'ml-slides.pdf', [question]), [1]);
  submitQuiz(registerQuiz(other.id, 'other-pdf', 'other-pdf.pdf', [question]), [1]);

  const smart = createCalendarEvent({ title: 'Review', date: '2026-12-20', time: '', course_id: plan.id, source: 'smart_schedule' }, true);
  const manual = createCalendarEvent({ title: 'Office hours', date: '2026-12-21', time: '', course_id: plan.id }, true);

  const preview = previewCourseContentDelete(plan.id);
  assert.deepEqual(preview, {
    folders: 2,
    documents: 2,
    notes: 2, // the note filed in the course and the course overview note
    conversations: 1,
    turns: 3,
    quiz_sessions: 1,
    events_deleted: 1,
    events_unlinked: 1,
    kept_outside_notes: 1,
  });

  const outcome = deleteCourseWithContent(plan.id);
  assert.equal(outcome.deleted, true);
  assert.deepEqual(outcome.summary, preview);

  // Removed: plan, folders, materials, companion, the note filed in the course, course turns, smart event, quiz.
  assert.equal(store.coursePlans.has(plan.id), false);
  assert.equal(store.folders.has(rootFolder), false);
  assert.equal(store.folders.has(weekFolder), false);
  for (const id of ['ml-slides', 'ml-slides-parsed', 'ml-note-doc']) assert.notEqual(store.documents.get(id)?.active, true, id);
  assert.equal(store.personalNotes.has('ml-note'), false);
  assert.equal(store.personalNotes.has(overviewNote), false);
  assert.equal(store.conversations.has('conv-ml'), false);
  assert.deepEqual(store.turns.filter((t) => t.conversation_id === 'conv-mixed').map((t) => t.id), [firstTurn + 3]);
  assert.equal(store.calendarEvents.has(smart.id), false);
  assert.deepEqual(listQuizSessions().map((s) => s.doc_id), ['other-pdf']);

  // Kept: the other course, loose material, outside personal note, other conversations, the manual event (unlinked).
  assert.equal(store.coursePlans.has(other.id), true);
  assert.equal(store.documents.get('other-pdf')?.active, true);
  assert.equal(store.documents.get('loose-pdf')?.active, true);
  assert.equal(store.documents.get('outside-note-doc')?.active, true);
  assert.equal(store.personalNotes.has('outside-note'), true);
  assert.equal(store.conversations.has('conv-mixed'), true);
  assert.equal(store.conversations.has('conv-global'), true);
  assert.equal(store.calendarEvents.get(manual.id)?.course_id, null);

  // A backup with the store and quiz files was written before deleting.
  const backupDir = path.resolve(outcome.backup_dir);
  assert.ok(backupDir.startsWith(path.join(sandbox, 'data', 'backups')));
  const backedUp = JSON.parse(fs.readFileSync(path.join(backupDir, 'biibo-store.json'), 'utf8'));
  assert.ok(backedUp.course_plans?.some?.((p: { id: string }) => p.id === plan.id) || JSON.stringify(backedUp).includes(plan.id));
  assert.ok(fs.existsSync(path.join(backupDir, 'quiz-history.json')));

  assert.throws(() => deleteCourseWithContent(plan.id), /找不到|not found/i);
});

test('plan-only delete still keeps folders and materials', async () => {
  const plan = await seedCourse('Keep Files');
  const folder = plan.weeks[0].folder_id!;
  addDoc('keep-pdf', 'pdf', folder);
  deleteCoursePlan(plan.id);
  assert.equal(store.coursePlans.has(plan.id), false);
  assert.equal(store.folders.has(folder), true);
  assert.equal(store.documents.get('keep-pdf')?.active, true);
});

test('content delete waits for imports into the course to finish', async () => {
  const plan = await seedCourse('Busy Course');
  store.jobs.set('busy-job', {
    id: 'busy-job', name: 'x.pdf', state: 'processing', message: null, document_id: null, payload: null,
    options: { kind: 'pdf', original_id: null, official: false, folder_id: plan.root_folder_id }, created: new Date().toISOString(), seq: 1,
  });
  try {
    assert.throws(() => deleteCourseWithContent(plan.id), /匯入|import/i);
    assert.equal(store.coursePlans.has(plan.id), true);
  } finally {
    store.jobs.delete('busy-job');
  }
});
