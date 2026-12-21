import fs from 'node:fs';
import path from 'node:path';
import {
  folderSubtree,
  persistStoreNow,
  pruneInactiveDocuments,
  store,
  storeFiles,
  type CoursePlanRecord,
} from './store.js';
import { clearQuizSessions, deleteQuizSession, flushQuizHistory, listQuizSessions, quizHistoryFiles } from './quizHistory.js';
import { pruneOrphanVectors, scheduleVectorCacheSave } from './vectorStore.js';
import { StudyHttpError } from './study.js';

// Deleting a course "with its content" removes what belongs to it, so recreating the course
// does not leave duplicate folders and materials behind. The plain course delete in courses.ts
// (plan only, files kept) is unchanged. Before anything is removed, the store, the blobs of the
// removed materials and the quiz files are copied to data/backups/, because removed blobs are
// cleaned from data/blobs on the next save and a JSON backup alone could not be restored.
//
// Belongs to the course: its folder subtree, every material and note filed there, parsed
// companions of those materials, the overview note, turns labelled with the course, quiz
// sessions for its materials or course, and its smart-schedule and quiz-review events.
// Kept: personal notes filed outside the course (even if they cite its materials), manually
// created calendar events (only unlinked), turns of other courses or "All materials" in the
// same conversation, and the append-only turn log (data/turn-log.jsonl).

const SMART_EVENT_SOURCES = new Set(['smart_schedule', 'quiz_review']);

export interface CourseContentSummary {
  folders: number;
  documents: number;
  notes: number;
  conversations: number;
  turns: number;
  quiz_sessions: number;
  events_deleted: number;
  events_unlinked: number;
  kept_outside_notes: number;
}

interface CourseContent {
  folderIds: Set<string>;
  documentIds: Set<string>;
  noteKeys: Set<string>;
  turnIds: Set<number>;
  conversationIds: Set<string>;
  quizSessionIds: Set<string>;
  eventsDeleted: string[];
  eventsUnlinked: string[];
  keptOutsideNotes: number;
}

function isEn(): boolean {
  return store.settings.language === 'en';
}

function courseFolderSubtree(course: CoursePlanRecord): Set<string> {
  const ids = new Set<string>();
  if (course.root_folder_id && store.folders.has(course.root_folder_id)) ids.add(course.root_folder_id);
  for (const week of course.weeks) {
    if (week.folder_id && store.folders.has(week.folder_id)) ids.add(week.folder_id);
  }
  return folderSubtree(ids);
}

function turnCourseId(result: Record<string, unknown>): unknown {
  if (result.course_id != null) return result.course_id;
  const preview = result.week_preview;
  return preview && typeof preview === 'object' && !Array.isArray(preview)
    ? (preview as Record<string, unknown>).course_id
    : null;
}

function requiredCourse(courseId: string): CoursePlanRecord {
  const course = store.coursePlans.get(courseId);
  if (!course) throw new StudyHttpError(404, isEn() ? 'Course not found.' : '找不到這門課程。');
  return course;
}

function collectCourseContent(course: CoursePlanRecord): CourseContent {
  const folderIds = courseFolderSubtree(course);

  const documentIds = new Set<string>();
  for (const [docId, info] of store.documentInfo) {
    if (info.folder_id && folderIds.has(info.folder_id) && store.documents.has(docId)) documentIds.add(docId);
  }
  if (course.overview_document_id && store.documents.has(course.overview_document_id)) {
    documentIds.add(course.overview_document_id);
  }

  const noteKeys = new Set<string>();
  let keptOutsideNotes = 0;
  for (const [key, note] of store.personalNotes) {
    if (key === course.overview_note_id || documentIds.has(note.document_id)) {
      noteKeys.add(key);
      documentIds.add(note.document_id);
    }
  }
  // Parsed companions uploaded for a course material go with it; personal notes outside the course stay.
  const personalDocIds = new Set([...store.personalNotes.values()].map((note) => note.document_id));
  for (const doc of store.documents.values()) {
    if (doc.kind === 'note' && doc.original_id && documentIds.has(doc.original_id) && !personalDocIds.has(doc.id)) {
      documentIds.add(doc.id);
    }
  }
  for (const [key, note] of store.personalNotes) {
    if (noteKeys.has(key)) continue;
    const doc = store.documents.get(note.document_id);
    if (doc?.active && doc.original_id && documentIds.has(doc.original_id)) keptOutsideNotes++;
  }

  const turnIds = new Set<number>();
  const touched = new Set<string>();
  for (const turn of store.turns) {
    if (turnCourseId(turn.result || {}) === course.id) {
      turnIds.add(turn.id);
      touched.add(turn.conversation_id);
    }
  }
  const conversationIds = new Set<string>();
  for (const id of touched) {
    if (store.turns.every((t) => t.conversation_id !== id || turnIds.has(t.id))) conversationIds.add(id);
  }

  const quizSessionIds = new Set(
    listQuizSessions().filter((s) => s.course_id === course.id || documentIds.has(s.doc_id)).map((s) => s.id),
  );

  const eventsDeleted: string[] = [];
  const eventsUnlinked: string[] = [];
  for (const event of store.calendarEvents.values()) {
    if (event.course_id !== course.id) continue;
    if (event.source && SMART_EVENT_SOURCES.has(event.source)) eventsDeleted.push(event.id);
    else eventsUnlinked.push(event.id);
  }

  return { folderIds, documentIds, noteKeys, turnIds, conversationIds, quizSessionIds, eventsDeleted, eventsUnlinked, keptOutsideNotes };
}

function summarize(content: CourseContent): CourseContentSummary {
  let documents = 0;
  for (const id of content.documentIds) {
    const doc = store.documents.get(id);
    if (doc?.active && doc.kind !== 'personal') documents++;
  }
  return {
    folders: content.folderIds.size,
    documents,
    notes: content.noteKeys.size,
    conversations: content.conversationIds.size,
    turns: content.turnIds.size,
    quiz_sessions: content.quizSessionIds.size,
    events_deleted: content.eventsDeleted.length,
    events_unlinked: content.eventsUnlinked.length,
    kept_outside_notes: content.keptOutsideNotes,
  };
}

export function previewCourseContentDelete(courseId: string): CourseContentSummary {
  return summarize(collectCourseContent(requiredCourse(courseId)));
}

function backupTimestamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function backupBeforeDelete(course: CoursePlanRecord, documentIds: Set<string>): string {
  persistStoreNow();
  flushQuizHistory();
  const { dataDir, blobsDir, storeFile } = storeFiles();
  const safeId = course.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'course';
  const target = path.join(dataDir, 'backups', `course-delete-${backupTimestamp()}-${safeId}`);
  fs.mkdirSync(path.join(target, 'blobs'), { recursive: true });
  fs.copyFileSync(storeFile, path.join(target, path.basename(storeFile)));

  const saved = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as {
    documents?: Array<{ id?: string; raw_blob?: string | null; asset_files?: Array<{ blob_file?: string }> }>;
  };
  for (const doc of saved.documents || []) {
    if (!doc.id || !documentIds.has(doc.id)) continue;
    for (const name of [doc.raw_blob, ...(doc.asset_files || []).map((a) => a.blob_file)]) {
      if (typeof name !== 'string' || !/^[\w.-]+$/.test(name)) continue;
      const source = path.join(blobsDir, name);
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, 'blobs', name));
    }
  }
  for (const file of quizHistoryFiles()) {
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(target, path.basename(file)));
  }
  return target;
}

export function deleteCourseWithContent(courseId: string): {
  deleted: true;
  summary: CourseContentSummary;
  backup_dir: string;
} {
  const course = requiredCourse(courseId);
  const content = collectCourseContent(course);

  const busy = [...store.jobs.values()].some(
    (job) => (job.state === 'queued' || job.state === 'processing') && job.options.folder_id && content.folderIds.has(job.options.folder_id),
  );
  if (busy) {
    throw new StudyHttpError(409, isEn()
      ? 'Materials are still being imported into this course. Try again when the import finishes.'
      : '這門課程還有教材正在匯入，請等匯入完成後再刪除。');
  }

  const summary = summarize(content);
  const backupDir = backupBeforeDelete(course, content.documentIds);

  for (const id of content.documentIds) {
    const doc = store.documents.get(id);
    if (doc) doc.active = false;
  }
  for (const key of content.noteKeys) store.personalNotes.delete(key);
  for (const id of content.folderIds) store.folders.delete(id);
  // Materials outside the subtree stay where they are; anything still pointing at a removed folder moves to the top level.
  for (const info of store.documentInfo.values()) {
    if (info.folder_id && content.folderIds.has(info.folder_id)) info.folder_id = null;
  }
  for (const folder of store.folders.values()) {
    if (folder.parent_id && content.folderIds.has(folder.parent_id)) folder.parent_id = null;
  }

  store.turns = store.turns.filter((turn) => !content.turnIds.has(turn.id));
  for (const id of content.conversationIds) store.conversations.delete(id);

  for (const id of content.eventsDeleted) store.calendarEvents.delete(id);
  const now = new Date().toISOString();
  for (const id of content.eventsUnlinked) {
    const event = store.calendarEvents.get(id);
    if (event) {
      event.course_id = null;
      event.updated_at = now;
    }
  }

  for (const id of content.quizSessionIds) deleteQuizSession(id);
  for (const id of content.documentIds) clearQuizSessions(id);

  store.coursePlans.delete(course.id);
  for (const plan of store.coursePlans.values()) {
    if (plan.overview_document_id && content.documentIds.has(plan.overview_document_id)) plan.overview_document_id = null;
  }

  pruneInactiveDocuments();
  if (pruneOrphanVectors() > 0) scheduleVectorCacheSave();
  persistStoreNow();
  flushQuizHistory();
  return { deleted: true, summary, backup_dir: path.relative(process.cwd(), backupDir) };
}
