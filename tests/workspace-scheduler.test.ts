import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { enterSandbox } from './helpers.js';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
enterSandbox('ws-sched');

const {
  addCourseMilestone,
  createCalendarEvent,
  parseExplicitDate,
  createManualCourse,
  updateFullCourse,
} = await import('../src/courses.js');
const { registerQuiz, submitQuiz, loadQuizHistory } = await import('../src/quizHistory.js');
const {
  applySmartScheduleTasks,
  clearSmartScheduleEvents,
  generateSmartSchedulePlan,
} = await import('../src/scheduler.js');
const {
  inferWorkspaceType,
  isFolderOfficial,
  loadStore,
  persistStoreNow,
  store,
} = await import('../src/store.js');
const { archiveCourseMaterials, recommendFolderForMaterial } = await import('../src/study.js');
const { evidenceRows, retrieve } = await import('../src/tutor.js');

function clearAllStore() {
  store.documents.clear();
  store.chunks.clear();
  store.assets.clear();
  store.folders.clear();
  store.documentInfo.clear();
  store.personalNotes.clear();
  store.coursePlans.clear();
  store.calendarEvents.clear();
  store.calendarSettings = { semester_start_date: null };
  store.turns = [];
  store.conversations.clear();
}

test('workspace_type inference, project creation, stage evacuation, and persistence', async () => {
  clearAllStore();
  assert.equal(inferWorkspaceType({ course_title: 'Machine Learning', weeks: [{ week_number: 1 } as never] }), 'course');
  assert.equal(inferWorkspaceType({ course_title: 'AI CUP 2026', weeks: [] }), 'project');
  assert.equal(inferWorkspaceType({ course_title: 'Final Project', weeks: [{ week_number: 1 } as never] }), 'project');
  assert.equal(inferWorkspaceType({ course_title: 'Ordinary', kind: 'project', weeks: [{ week_number: 1 } as never] }), 'project');

  const created = await createManualCourse({
    kind: 'project',
    course_title: 'Solar Defect Capstone',
    summary: 'Detect hotspots and root causes',
    schedule: { color: 'lavender', weekdays: [] },
    stages: [
      { name: '00-官方規範', official: true },
      { name: '01-論文與Baseline', official: false },
    ],
    exams: [{ title: 'Final Submission', date: '2026-12-28', notes: 'Submit CSV' }],
  });

  assert.equal(created.plan.workspace_type, 'project');
  assert.equal(created.plan.weeks.length, 0);
  assert.deepEqual(created.plan.schedule?.weekdays, []);
  assert.equal(created.created_stages.length, 2);
  assert.equal(created.created_stages[0].official, true);
  assert.equal(created.created_stages[1].official, false);

  const overviewDoc = store.documents.get(created.plan.overview_document_id!);
  assert.ok(overviewDoc);
  assert.match(overviewDoc.markdown, /專案分類與階段結構|Project Stages & Categories/);
  assert.match(overviewDoc.markdown, /00-官方規範/);
  assert.match(overviewDoc.markdown, /Final Submission/);

  // Place a document in stage 1, then remove stage 1 -> safely evacuated to root_folder_id
  const stage1Id = created.created_stages[1].id;
  store.documents.set('proj-doc-1', {
    id: 'proj-doc-1',
    name: 'baseline.md',
    digest: 'd1',
    revision: 'r1',
    kind: 'text',
    active: true,
    raw: Buffer.from('baseline'),
    markdown: 'baseline',
    blocks: [{ text: 'baseline', page: null, section: 'Baseline', type: 'text' }],
    original_id: null,
    official: false,
    created: new Date().toISOString(),
  });
  store.documentInfo.set('proj-doc-1', { document_id: 'proj-doc-1', summary: null, folder_id: stage1Id });

  const updated = await updateFullCourse(created.plan.id, {
    workspace_type: 'project',
    course_title: 'Solar Defect Capstone v2',
    stages: [{ id: created.created_stages[0].id, name: '00-競賽規範', official: true }],
    sync_stages: true,
  });
  assert.equal(updated.evacuated_files, 1);
  assert.equal(store.documentInfo.get('proj-doc-1')?.folder_id, created.plan.root_folder_id);
  assert.equal(store.folders.get(created.created_stages[0].id)?.name, '00-競賽規範');
  assert.equal(store.folders.has(stage1Id), false);

  // Add milestone
  const msRes = await addCourseMilestone(created.plan.id, { title: 'Midway Check', date: '2026-12-15', notes: 'Report' });
  assert.equal(msRes.plan.exams.length, 2);

  // Reload from disk preserves project workspace_type, empty weekdays, and folder official flag
  persistStoreNow();
  clearAllStore();
  assert.equal(loadStore(), true);
  const restored = store.coursePlans.get(created.plan.id);
  assert.ok(restored);
  assert.equal(restored.workspace_type, 'project');
  assert.deepEqual(restored.schedule?.weekdays, []);
  assert.equal(store.folders.get(created.created_stages[0].id)?.official, true);

  // Legacy untyped store with weeks: [] and auto-forced weekdays: [1] migrates cleanly to project with weekdays: []
  const storePath = path.join(process.cwd(), 'data', 'biibo-store.json');
  const persisted = JSON.parse(fs.readFileSync(storePath, 'utf-8')) as { coursePlans: Array<Record<string, unknown>> };
  const targetPlan = persisted.coursePlans.find((p) => p.id === created.plan.id)!;
  delete targetPlan.workspace_type;
  targetPlan.weeks = [];
  targetPlan.schedule = { color: 'mint', weekdays: [1], start_date_override: null, location: '', manual_override: false };
  fs.writeFileSync(storePath, JSON.stringify(persisted));
  clearAllStore();
  assert.equal(loadStore(), true);
  const migrated = store.coursePlans.get(created.plan.id);
  assert.equal(migrated?.workspace_type, 'project');
  assert.deepEqual(migrated?.schedule?.weekdays, []);
});

test('folder official inheritance, weighted policy retrieval, and project auto-archive', async () => {
  clearAllStore();
  const { plan, created_stages } = await createManualCourse({
    workspace_type: 'project',
    course_title: 'AI CUP 2026',
    stages: [
      { name: '01-競賽說明', official: true },
      { name: '02-理解Baseline', official: false },
    ],
  });
  const officialFolderId = created_stages[0].id;
  const refFolderId = created_stages[1].id;
  store.folders.set('sub-official', { id: 'sub-official', name: '子規範', parent_id: officialFolderId });

  assert.equal(isFolderOfficial(officialFolderId), true);
  assert.equal(isFolderOfficial('sub-official'), true);
  assert.equal(isFolderOfficial(refFolderId), false);

  store.documents.set('doc-off', {
    id: 'doc-off',
    name: '上傳格式說明.md',
    digest: 'o1',
    revision: 'r1',
    kind: 'text',
    active: true,
    raw: Buffer.from('上傳格式規定必須包含 id 與 label 欄位'),
    markdown: '上傳格式規定必須包含 id 與 label 欄位',
    blocks: [{ text: '上傳格式規定必須包含 id 與 label 欄位', page: null, section: '規則', type: 'text' }],
    original_id: null,
    official: false, // inherited from folder!
    created: new Date().toISOString(),
  });
  store.chunks.set('c-off', {
    id: 'c-off',
    document_id: 'doc-off',
    position: 0,
    section: '規則',
    page: null,
    text: '上傳格式規定必須包含 id 與 label 欄位',
    blocks: [0],
  });
  store.documentInfo.set('doc-off', { document_id: 'doc-off', summary: null, folder_id: 'sub-official' });

  store.documents.set('doc-ref', {
    id: 'doc-ref',
    name: 'baseline.md',
    digest: 'r1',
    revision: 'r1',
    kind: 'text',
    active: true,
    raw: Buffer.from('baseline 程式預設輸出上傳格式欄位 id 與 label 與額外筆記'),
    markdown: 'baseline 程式預設輸出上傳格式欄位 id 與 label 與額外筆記',
    blocks: [{ text: 'baseline 程式預設輸出上傳格式欄位 id 與 label 與額外筆記', page: null, section: 'Baseline', type: 'text' }],
    original_id: null,
    official: false,
    created: new Date().toISOString(),
  });
  store.chunks.set('c-ref', {
    id: 'c-ref',
    document_id: 'doc-ref',
    position: 0,
    section: 'Baseline',
    page: null,
    text: 'baseline 程式預設輸出上傳格式欄位 id 與 label 與額外筆記',
    blocks: [0],
  });
  store.documentInfo.set('doc-ref', { document_id: 'doc-ref', summary: null, folder_id: refFolderId });

  store.documents.set('doc-personal-in-official', {
    id: 'doc-personal-in-official',
    name: 'my-personal-note.md',
    digest: 'p1',
    revision: 'r1',
    kind: 'personal',
    active: true,
    raw: Buffer.from('personal note in official folder'),
    markdown: 'personal note in official folder',
    blocks: [{ text: 'personal note in official folder', page: null, section: 'My Note', type: 'text' }],
    original_id: null,
    official: true, // even if corrupted, personal/note must never surface as official
    created: new Date().toISOString(),
  });
  store.chunks.set('c-personal', {
    id: 'c-personal',
    document_id: 'doc-personal-in-official',
    position: 0,
    section: 'My Note',
    page: null,
    text: 'personal note in official folder',
    blocks: [0],
  });
  store.documentInfo.set('doc-personal-in-official', { document_id: 'doc-personal-in-official', summary: null, folder_id: officialFolderId });

  const rows = evidenceRows();
  assert.equal(rows.find((r) => r.id === 'c-off')?.official, true);
  assert.equal(rows.find((r) => r.id === 'c-ref')?.official, false);
  assert.equal(rows.find((r) => r.id === 'c-personal')?.official, false);

  // Weighted boost ranks official chunk [S1] first while keeping non-official available
  const weighted = await retrieve(rows, '上傳格式規定 id label', 'tfidf', 4, 0.09, undefined, { preferOfficial: true });
  assert.equal(weighted.hits.length, 2);
  assert.equal(weighted.hits[0].id, 'c-off');

  // When only non-official documents exist, policy mode still retrieves them (no hard filter drop)
  const nonOfficialOnly = rows.filter((r) => !r.official);
  const fallbackHits = await retrieve(nonOfficialOnly, '上傳格式欄位 id label', 'tfidf', 4, 0.09, undefined, { preferOfficial: true });
  assert.equal(fallbackHits.hits.length, 1);
  assert.equal(fallbackHits.hits[0].id, 'c-ref');

  // Project folder recommendation and auto-archive
  const rec = recommendFolderForMaterial(plan, 'Baseline_YOLOv7.md', 'YOLOv7 baseline architecture');
  assert.equal(rec?.folder_id, refFolderId);

  store.documents.set('doc-unfiled', {
    id: 'doc-unfiled',
    name: '競賽說明與規則.md',
    digest: 'u1',
    revision: 'r1',
    kind: 'text',
    active: true,
    raw: Buffer.from('競賽說明與評分標準'),
    markdown: '競賽說明與評分標準',
    blocks: [{ text: '競賽說明與評分標準', page: null, section: '說明', type: 'text' }],
    original_id: null,
    official: false,
    created: new Date().toISOString(),
  });
  store.documentInfo.set('doc-unfiled', { document_id: 'doc-unfiled', summary: null, folder_id: plan.root_folder_id });
  const archived = archiveCourseMaterials(plan);
  assert.equal(archived.assignments.length, 1);
  assert.equal(store.documentInfo.get('doc-unfiled')?.folder_id, officialFolderId);
});

test('smart scheduler plans deterministically, refines with AI when available, applies and clears safely', async (t) => {
  clearAllStore();
  loadQuizHistory();

  const { plan: course } = await createManualCourse({
    workspace_type: 'course',
    course_title: 'Deep Learning',
    schedule: { color: 'mint', weekdays: [1], start_date_override: '2026-12-01' },
    weeks: [{ week_number: 1, label: 'Week 1', title: 'Backpropagation', week_type: 'lecture' }],
    exams: [{ title: 'Midterm Exam', date: '2026-12-08', notes: 'Ch 1-3' }],
  });
  const { plan: project } = await createManualCourse({
    workspace_type: 'project',
    course_title: 'AI CUP 2026',
    stages: [
      { name: '01-競賽說明', official: true },
      { name: '02-理解Baseline', official: false },
    ],
    exams: [{ title: 'AI CUP Submission', date: '2026-12-10', notes: 'Upload JSON' }],
  });

  // Add a manual event that must never be deleted by smart schedule clear/replace
  const manualEvt = createCalendarEvent({
    title: 'Manual Dentist',
    date: '2026-12-03',
    time: '15:00',
    category: 'reminder',
    course_id: null,
    notes: 'Keep me',
  });

  // Add a quiz weakness tied to course folder
  store.documents.set('dl-w1', {
    id: 'dl-w1',
    name: 'w1.md',
    digest: 'dl1',
    revision: 'r1',
    kind: 'text',
    active: true,
    raw: Buffer.from('Chain rule'),
    markdown: 'Chain rule',
    blocks: [{ text: 'Chain rule', page: null, section: 'Intro', type: 'text' }],
    original_id: null,
    official: false,
    created: new Date().toISOString(),
  });
  store.documentInfo.set('dl-w1', { document_id: 'dl-w1', summary: null, folder_id: course.weeks[0].folder_id });
  const qId = registerQuiz(course.id, 'dl-w1', 'w1.md', [
    {
      id: 'q1',
      stem: 'What is chain rule?',
      stem_html: '',
      options: ['A', 'B', 'C', 'D'],
      options_html: ['', '', '', ''],
      correct_index: 0,
      hint: '',
      hint_html: '',
      explanation: '',
      explanation_html: '',
      page_ref: null,
      concept: 'Jacobian Chain Rule',
    },
  ]);
  submitQuiz(qId, [1]);

  // Deterministic plan (use_ai: false)
  const detPlan = await generateSmartSchedulePlan({
    scope: 'all',
    start_date: '2026-12-01',
    horizon_days: 10,
    daily_limit: 2,
    preferred_time: '19:00',
    use_ai: false,
  });
  assert.equal(detPlan.planned_by, 'deterministic');
  assert.ok(detPlan.tasks.length >= 4);
  assert.ok(detPlan.tasks.some((task) => task.course_id === project.id));
  assert.ok(detPlan.tasks.some((task) => task.course_id === course.id));
  assert.ok(detPlan.tasks.some((task) => /Jacobian Chain Rule/.test(task.title)));
  assert.ok(detPlan.tasks.every((task) => task.date >= '2026-12-01' && task.date <= '2026-12-10'));

  // Apply to calendar
  const applied1 = applySmartScheduleTasks({
    batch_id: detPlan.batch_id,
    replace_existing_smart: true,
    tasks: detPlan.tasks.slice(0, 3),
  });
  assert.equal(applied1.applied_count, 3);
  assert.ok(store.calendarEvents.has(manualEvt.id));

  // Mock AI refinement path
  store.settings.provider = 'ollama';
  store.settings.model = 'qwen-test';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).endsWith('/api/show')) return Response.json({});
    const reqBody = JSON.parse(String(options?.body || '{}')) as { messages?: Array<{ content: string }> };
    const sentPayload = JSON.parse(reqBody.messages?.[1]?.content || '{}') as { tasks?: Array<{ id: string }> };
    const firstId = sentPayload.tasks?.[0]?.id || 'missing';
    return Response.json({
      message: {
        content: JSON.stringify({
          refined_tasks: [{ id: firstId, title: 'AI Refined Task Title', notes: 'AI concrete checklist' }],
        }),
      },
    });
  });

  const aiPlan = await generateSmartSchedulePlan({
    scope: 'all',
    start_date: '2026-12-01',
    horizon_days: 7,
    daily_limit: 2,
    use_ai: true,
  });
  assert.equal(aiPlan.planned_by, 'ai');
  assert.ok(aiPlan.tasks.some((task) => task.title === 'AI Refined Task Title'));

  const applied2 = applySmartScheduleTasks({
    batch_id: aiPlan.batch_id,
    replace_existing_smart: true,
    tasks: aiPlan.tasks.slice(0, 2),
  });
  assert.equal(applied2.cleared_count, 3);
  assert.equal(applied2.applied_count, 2);
  assert.ok(store.calendarEvents.has(manualEvt.id));

  // A completed suggestion is the user's record and survives a clear.
  const done = applied2.events[0];
  done.completed = true;
  done.updated_at = new Date(Date.parse(done.created_at) + 1000).toISOString();

  const cleared = clearSmartScheduleEvents();
  assert.equal(cleared.deleted_count, 1);
  assert.equal(cleared.kept_count, 1);
  assert.ok(store.calendarEvents.has(manualEvt.id));
  assert.ok(store.calendarEvents.has(done.id));
  assert.equal(store.calendarEvents.size, 2);
});

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') return reject(new Error('No port'));
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

test('server API end-to-end: project workspace, folder official auto-inherit, smart scheduler, and frontend contracts', async () => {
  const srvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'biibo-e2e-ws-'));
  const port = await getFreePort();
  const proc = spawn(process.execPath, [path.join(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs'), path.join(REPO_ROOT, 'server.ts')], {
    cwd: srvDir,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${baseUrl}/api/settings`);
        if (res.ok) break;
      } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 150));
    }

    // 1. Create project via POST /api/courses
    const createRes = await fetch(`${baseUrl}/api/courses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace_type: 'project',
        course_title: 'AI CUP 2026',
        summary: 'PV defect localization & RCA',
        stages: [
          { name: '01-競賽說明', official: true },
          { name: '02-論文筆記', official: false },
        ],
        exams: [{ title: 'Final Deadline', date: '2026-12-21', notes: 'Submit' }],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      plan: { id: string; workspace_type: string; stages: Array<{ id: string; name: string; official: boolean }> };
      created_stages: Array<{ id: string; name: string; official: boolean }>;
    };
    assert.equal(created.plan.workspace_type, 'project');
    assert.equal(created.created_stages.length, 2);

    // 1a. The API resolves milestone dates, so the browser never parses them, and reads pasted timetables.
    const listed = (await (await fetch(`${baseUrl}/api/courses`)).json()) as {
      courses: Array<{ exams: Array<{ resolved_date: string; kind: string }>; schedule_info: { anchor: string | null } }>;
    };
    assert.equal(listed.courses[0].exams[0].resolved_date, '2026-12-21');
    assert.equal(listed.courses[0].exams[0].kind, 'deadline');
    assert.equal(listed.courses[0].schedule_info.anchor, null);
    const extract = (text: string) => fetch(`${baseUrl}/api/schedule/extract-milestones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    const extracted = (await (await extract('2026/11/20 初賽上傳截止\n沒有日期')).json()) as { milestones: Array<{ title: string; date: string }> };
    assert.deepEqual(extracted.milestones.map(({ title, date }) => ({ title, date })), [{ title: '初賽上傳截止', date: '2026-11-20' }]);
    assert.equal((await extract('  ')).status, 422);
    assert.equal((await extract('x'.repeat(20_001))).status, 422);

    // 2. Upload a text file into the official folder WITHOUT passing official=true -> must auto-inherit official=true
    const form = new FormData();
    form.append('file', new File(['競賽評分標準為 F1 score 與 TIoU'], 'rules.md', { type: 'text/markdown' }));
    form.append('folder_id', created.created_stages[0].id);
    const importRes = await fetch(`${baseUrl}/api/import`, { method: 'POST', body: form });
    assert.equal(importRes.status, 202);

    for (let i = 0; i < 30; i++) {
      const jobs = (await (await fetch(`${baseUrl}/api/jobs`)).json()) as Array<{ state: string }>;
      if (jobs.length && jobs.every((j) => j.state === 'ready')) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const docs = (await (await fetch(`${baseUrl}/api/documents`)).json()) as Array<{ id: string; name: string; official: boolean }>;
    const rulesDoc = docs.find((d) => d.name === 'rules.md');
    assert.ok(rulesDoc);
    assert.equal(rulesDoc.official, true);

    // 2a. Inheritance is read live: unmarking the folder unmarks the document, re-marking restores it.
    const setFolderOfficial = (official: boolean) => fetch(`${baseUrl}/api/folders/${created.created_stages[0].id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ official }),
    });
    assert.equal((await setFolderOfficial(false)).status, 200);
    const docsAfterUnmark = (await (await fetch(`${baseUrl}/api/documents`)).json()) as Array<{ id: string; official: boolean }>;
    assert.equal(docsAfterUnmark.find((d) => d.id === rulesDoc.id)?.official, false);
    assert.equal((await setFolderOfficial(true)).status, 200);

    // 2b. Document rename & official_override toggle (overrides parent official folder)
    const patchDocRes = await fetch(`${baseUrl}/api/documents/${rulesDoc.id}/info`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'rules-renamed.md', official: false }),
    });
    assert.equal(patchDocRes.status, 200);
    const patchedDoc = (await patchDocRes.json()) as { id: string; name: string; official: boolean };
    assert.equal(patchedDoc.name, 'rules-renamed.md');
    assert.equal(patchedDoc.official, false);

    // Toggle back to official and restore original name before subsequent checks
    await fetch(`${baseUrl}/api/documents/${rulesDoc.id}/info`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'rules.md', official: true }),
    });

    // 3. Toggle folder official flag via PATCH /api/folders/:key
    const patchFolderRes = await fetch(`${baseUrl}/api/folders/${created.created_stages[1].id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ official: true }),
    });
    assert.equal(patchFolderRes.status, 200);
    const patchedFolder = (await patchFolderRes.json()) as { official?: boolean };
    assert.equal(patchedFolder.official, true);

    // 4. Add milestone via POST /api/courses/:id/milestones & ensure overview via POST /api/courses/:id/overview
    const msRes = await fetch(`${baseUrl}/api/courses/${created.plan.id}/milestones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Demo Day', date: '2026-12-28', notes: 'Slides' }),
    });
    assert.equal(msRes.status, 201);

    const msPatchRes = await fetch(`${baseUrl}/api/courses/${created.plan.id}/milestones/0`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'Submit final CSV + README' }),
    });
    assert.equal(msPatchRes.status, 200);
    const msPatched = (await msPatchRes.json()) as { milestone: { notes: string } };
    assert.equal(msPatched.milestone.notes, 'Submit final CSV + README');

    const ovRes = await fetch(`${baseUrl}/api/courses/${created.plan.id}/overview`, { method: 'POST' });
    assert.equal(ovRes.status, 200);
    const ovData = (await ovRes.json()) as { document_id: string; created: boolean };
    assert.ok(ovData.document_id);
    assert.equal(ovData.created, false);

    // 5. GET /api/syllabus/plan returns enriched project plan
    const sylRes = await fetch(`${baseUrl}/api/syllabus/plan?course_id=${created.plan.id}`);
    const sylData = (await sylRes.json()) as {
      courses: Array<{ id: string; workspace_type: string }>;
      plan: { workspace_type: string; total_materials_count: number; stages: Array<{ material_count: number }> };
    };
    assert.equal(sylData.courses[0].workspace_type, 'project');
    assert.equal(sylData.plan.workspace_type, 'project');
    assert.equal(sylData.plan.total_materials_count, 1);

    // 6. Smart Scheduler endpoints
    const planRes = await fetch(`${baseUrl}/api/schedule/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'all', start_date: '2026-12-10', horizon_days: 14, daily_limit: 2, use_ai: false }),
    });
    assert.equal(planRes.status, 200);
    const smartPlan = (await planRes.json()) as { batch_id: string; tasks: Array<Record<string, unknown>> };
    assert.ok(smartPlan.tasks.length > 0);

    const applyRes = await fetch(`${baseUrl}/api/schedule/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch_id: smartPlan.batch_id, replace_existing_smart: true, tasks: smartPlan.tasks }),
    });
    assert.equal(applyRes.status, 201);

    const clearRes = await fetch(`${baseUrl}/api/schedule/smart`, { method: 'DELETE' });
    assert.equal(clearRes.status, 200);
    const cleared = (await clearRes.json()) as { deleted_count: number };
    assert.equal(cleared.deleted_count, smartPlan.tasks.length);

    // 7. MinerU settings persistence, test endpoint, and syllabus plain-text OCR fallback
    const getSetRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(getSetRes.status, 200);
    const initialSet = (await getSetRes.json()) as { mineru_url: string; default_mineru_url: string; effective_mineru_url: string };
    assert.equal(initialSet.mineru_url, '');
    assert.equal(initialSet.default_mineru_url, 'http://127.0.0.1:8000');

    const badSetRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'hint',
        provider: 'ollama',
        model: 'qwen3.5:0.8b',
        retriever: 'tfidf',
        language: 'zh-Hant',
        mineru_url: 'http://example.com:8000',
      }),
    });
    assert.equal(badSetRes.status, 422);

    const saveMineruRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'hint',
        provider: 'ollama',
        model: 'qwen3.5:0.8b',
        retriever: 'tfidf',
        language: 'zh-Hant',
        mineru_url: 'http://127.0.0.1:8012/',
      }),
    });
    assert.equal(saveMineruRes.status, 200);
    const savedMineru = (await saveMineruRes.json()) as { mineru_url: string; effective_mineru_url: string };
    assert.equal(savedMineru.mineru_url, 'http://127.0.0.1:8012');
    assert.equal(savedMineru.effective_mineru_url, 'http://127.0.0.1:8012');

    const probeBadRes = await fetch(`${baseUrl}/api/mineru/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mineru_url: 'https://127.0.0.1:8012' }),
    });
    assert.equal(probeBadRes.status, 422);

    const probeUnreachRes = await fetch(`${baseUrl}/api/mineru/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mineru_url: 'http://127.0.0.1:59999' }),
    });
    assert.equal(probeUnreachRes.status, 503);

    // 8. Delete document cleanly via DELETE /api/documents/:key
    const delDocRes = await fetch(`${baseUrl}/api/documents/${rulesDoc.id}`, { method: 'DELETE' });
    assert.equal(delDocRes.status, 200);
    const afterDocs = (await (await fetch(`${baseUrl}/api/documents`)).json()) as Array<{ id: string }>;
    assert.equal(afterDocs.some((d) => d.id === rulesDoc.id), false);
  } finally {
    proc.kill();
    await new Promise((r) => proc.once('exit', r));
    fs.rmSync(srvDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('replacing smart events keeps edited, completed and other-course events; January dates roll over', () => {
  store.calendarEvents.clear();
  const make = (title: string) => createCalendarEvent({ title, date: '2026-12-02', time: '', source: 'smart_schedule' }, true);
  const untouched = make('untouched');
  const edited = make('edited');
  edited.updated_at = new Date(Date.parse(edited.created_at) + 1000).toISOString();
  const done = make('done');
  done.completed = true;
  const result = applySmartScheduleTasks({ replace_existing_smart: true, tasks: [{ title: 'new', date: '2026-12-03', time: '' }] });
  assert.equal(result.cleared_count, 1);
  assert.equal(store.calendarEvents.has(untouched.id), false);
  assert.ok(store.calendarEvents.has(edited.id) && store.calendarEvents.has(done.id));
  assert.equal(parseExplicitDate('1月12日', 2026, 9), '2027-01-12');
  assert.equal(parseExplicitDate('1/12 (Tue)', 2026, 9), '2027-01-12');
  assert.equal(parseExplicitDate('11/12', 2026, 9), '2026-11-12');
  assert.equal(parseExplicitDate('HW 1/3', 2026, 9), null);
});
