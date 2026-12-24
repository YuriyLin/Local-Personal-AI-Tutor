import crypto from 'node:crypto';
import {
  addUtcDays,
  countDocsInFolderSubtree,
  createCalendarEvent,
  isValidIsoDate,
  isValidTime,
} from './courses.js';
import { parseJsonFromLlm, runChatCompletion } from './llm.js';
import { activeWeaknesses, cleanConceptTag } from './quizHistory.js';
import {
  CalendarEventCategory,
  CalendarEventRecord,
  CoursePlanRecord,
  folderSubtree,
  inferWorkspaceType,
  isCliProvider,
  persistStoreNow,
  store,
  termStartOf,
} from './store.js';
import { inTerm, isTermId, todayIsoDate } from './terms.js';
import { otherCourseFolders, StudyHttpError } from './study.js';
import { isAnnouncement, resolveCourseTimeline, undescribedExamWeeks } from './timeline.js';

const uuidHex = (): string => crypto.randomUUID().replace(/-/g, '');
const isEn = (): boolean => store.settings.language === 'en';

export interface SmartScheduleGoals {
  deadlines?: boolean;
  material_gaps?: boolean;
  project_progress?: boolean;
  quiz_weaknesses?: boolean;
}

export interface SmartSchedulePlanInput {
  scope?: unknown;
  /** Limits the scope "all" to one term, together with the projects that belong to every term. */
  term_id?: unknown;
  start_date?: unknown;
  horizon_days?: unknown;
  daily_limit?: unknown;
  preferred_time?: unknown;
  skip_weekdays?: unknown;
  replace_existing_smart?: unknown;
  goals?: SmartScheduleGoals;
  use_ai?: unknown;
}

export interface SmartScheduleTask {
  id: string;
  title: string;
  date: string;
  time: string;
  category: CalendarEventCategory;
  course_id: string | null;
  course_title: string;
  reason: string;
  notes: string;
  priority: number;
  task_key: string;
}

export interface SmartScheduleWarning {
  code: 'missing_start_date' | 'undated_milestones';
  course_id: string;
  course_title: string;
  items: string[];
}

export interface SmartSchedulePlanResult {
  batch_id: string;
  generated_at: string;
  planned_by: 'ai' | 'deterministic';
  ai_note: string | null;
  start_date: string;
  end_date: string;
  tasks: SmartScheduleTask[];
  // Suggestions that found no free day before their deadline, and gaps in the plan that hide work from the scheduler.
  unscheduled: Array<{ title: string; course_title: string; reason: string }>;
  warnings: SmartScheduleWarning[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

function clampIso(iso: string, minIso: string, maxIso: string): string {
  if (iso < minIso) return minIso;
  if (iso > maxIso) return maxIso;
  return iso;
}

function staggerTime(baseTime: string, slotIndex: number): string {
  if (!baseTime || !isValidTime(baseTime)) return '';
  const [hh, mm] = baseTime.split(':').map(Number);
  const nextHour = Math.min(22, hh + slotIndex);
  return `${pad2(nextHour)}:${pad2(mm)}`;
}

interface CandidateTask {
  title: string;
  category: CalendarEventCategory;
  course_id: string | null;
  course_title: string;
  reason: string;
  notes: string;
  priority: number;
  idealStart: string;
  idealEnd: string;
  // Last day on which the task is still useful; null when it has no deadline.
  latest?: string | null;
}

export async function generateSmartSchedulePlan(input: SmartSchedulePlanInput): Promise<SmartSchedulePlanResult> {
  const en = isEn();
  const startDate = isValidIsoDate(input.start_date) ? input.start_date : todayIsoDate();
  const rawHorizon = Number(input.horizon_days);
  const horizonDays = Number.isFinite(rawHorizon) ? Math.min(60, Math.max(1, Math.trunc(rawHorizon))) : 14;
  const endDate = addUtcDays(startDate, horizonDays - 1) || startDate;

  const rawDailyLimit = Number(input.daily_limit);
  const dailyLimit = Number.isFinite(rawDailyLimit) ? Math.min(5, Math.max(1, Math.trunc(rawDailyLimit))) : 2;

  const preferredTime =
    typeof input.preferred_time === 'string' && input.preferred_time.trim() && isValidTime(input.preferred_time.trim())
      ? input.preferred_time.trim()
      : '';

  const skipWeekdays = new Set(
    Array.isArray(input.skip_weekdays)
      ? input.skip_weekdays.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6)
      : []
  );
  if (skipWeekdays.size === 7) {
    throw new StudyHttpError(422, en ? 'Keep at least one weekday for studying.' : '請至少保留一個可以安排的星期。');
  }
  const keepSmart = input.replace_existing_smart === false;

  const goals: Required<SmartScheduleGoals> = {
    deadlines: input.goals?.deadlines !== false,
    material_gaps: input.goals?.material_gaps !== false,
    project_progress: input.goals?.project_progress !== false,
    quiz_weaknesses: input.goals?.quiz_weaknesses !== false,
  };

  const scope = typeof input.scope === 'string' && input.scope.trim() ? input.scope.trim() : 'all';
  let targetCourses: CoursePlanRecord[];
  if (scope === 'all') {
    const termId = input.term_id;
    targetCourses = [...store.coursePlans.values()].filter((plan) => !isTermId(termId) || inTerm(plan, termId));
  } else {
    const chosen = store.coursePlans.get(scope);
    if (!chosen) {
      throw new StudyHttpError(404, en ? 'Workspace not found.' : '找不到指定的課程或專案。');
    }
    targetCourses = [chosen];
  }

  const dayLoad = new Map<string, number>();
  const dayCourses = new Map<string, Set<string>>();
  const existingTitleKeys = new Set<string>();
  const scopeIds = new Set(targetCourses.map((course) => course.id));

  for (const evt of store.calendarEvents.values()) {
    // Untouched suggestions for these courses are replaced on apply, so they neither block nor occupy a day.
    const replaceable = evt.source === 'smart_schedule' && !evt.completed && evt.updated_at === evt.created_at
      && !keepSmart && Boolean(evt.course_id && scopeIds.has(evt.course_id));
    if (replaceable) continue;
    // Completed work stays known, so a finished task is not suggested again.
    existingTitleKeys.add(`${evt.course_id || 'none'}::${evt.title.toLowerCase()}`);
    if (evt.task_key) existingTitleKeys.add(evt.task_key);
    if (evt.completed) continue;
    if (evt.date >= startDate && evt.date <= endDate) {
      dayLoad.set(evt.date, (dayLoad.get(evt.date) || 0) + 1);
      if (evt.course_id) {
        const set = dayCourses.get(evt.date) || new Set<string>();
        set.add(evt.course_id);
        dayCourses.set(evt.date, set);
      }
    }
  }

  const candidates: CandidateTask[] = [];
  const addedKeys = new Set<string>();

  const pushCandidate = (c: CandidateTask) => {
    const key = `${c.course_id || 'none'}::${c.title.toLowerCase()}`;
    if (addedKeys.has(key) || existingTitleKeys.has(key)) return;
    addedKeys.add(key);
    candidates.push(c);
  };

  const maxDeadlineLookahead = addUtcDays(endDate, 14) || endDate;
  const warnings: SmartScheduleWarning[] = [];
  // Exam days of every course, including those outside the scope: study tasks avoid them when they can.
  const examDays = new Set<string>();
  for (const plan of store.coursePlans.values()) {
    const timeline = resolveCourseTimeline(plan, termStartOf(plan));
    for (const milestone of timeline.milestones) {
      if (milestone.kind === 'exam' && milestone.resolved_date) examDays.add(milestone.resolved_date);
    }
    for (const exam of undescribedExamWeeks(plan, timeline)) {
      if (exam.kind === 'exam') examDays.add(exam.date);
    }
  }
  for (const evt of store.calendarEvents.values()) {
    if (evt.category === 'exam' && !evt.completed) examDays.add(evt.date);
  }

  for (const plan of targetCourses) {
    const wsType = inferWorkspaceType(plan);
    const timeline = resolveCourseTimeline(plan, termStartOf(plan));
    const { anchor } = timeline;
    if (wsType === 'course' && plan.weeks.length && !anchor && (goals.deadlines || goals.material_gaps)) {
      warnings.push({ code: 'missing_start_date', course_id: plan.id, course_title: plan.course_title, items: [] });
    }
    const undated = timeline.milestones.filter((milestone) => !milestone.resolved_date).map((milestone) => milestone.title);
    if (goals.deadlines && undated.length) {
      warnings.push({ code: 'undated_milestones', course_id: plan.id, course_title: plan.course_title, items: undated });
    }

    // 1. Deadlines & Exam Backward Planning
    if (goals.deadlines) {
      const deadlines: Array<{ title: string; date: string; notes: string; isExam: boolean }> = [];
      const inReach = (d: string) => d >= startDate && d <= maxDeadlineLookahead;
      for (const milestone of timeline.milestones) {
        if (isAnnouncement(milestone.title)) continue;
        if (milestone.resolved_date && inReach(milestone.resolved_date)) {
          deadlines.push({
            title: milestone.title,
            date: milestone.resolved_date,
            notes: milestone.notes,
            isExam: milestone.kind === 'exam',
          });
        }
      }
      for (const exam of undescribedExamWeeks(plan, timeline)) {
        if (inReach(exam.date) && !isAnnouncement(exam.title)) {
          deadlines.push({ title: exam.title, date: exam.date, notes: '', isExam: exam.kind === 'exam' });
        }
      }
      for (const evt of store.calendarEvents.values()) {
        if (
          evt.course_id === plan.id &&
          !evt.completed &&
          evt.source !== 'smart_schedule' &&
          (evt.category === 'exam' || evt.category === 'deadline') &&
          evt.date >= startDate &&
          evt.date <= maxDeadlineLookahead
        ) {
          deadlines.push({
            title: evt.title,
            date: evt.date,
            notes: evt.notes || '',
            isExam: evt.category === 'exam',
          });
        }
      }

      for (const dl of deadlines) {
        const daysUntil = diffDaysIso(startDate, dl.date);
        const urgencyBoost = Math.max(0, 30 - daysUntil);
        // A phase that only starts after this window is left for a later run instead of being pulled weeks early.
        const inWindow = (daysBefore: number) => (addUtcDays(dl.date, -daysBefore) || startDate) <= endDate;
        if (daysUntil >= 5 && inWindow(6)) {
          pushCandidate({
            title: en ? `Scope & plan: ${dl.title}` : `盤點範圍與拆解重點：${dl.title}`,
            category: 'todo',
            course_id: plan.id,
            course_title: plan.course_title,
            reason: en ? `Backward prep for ${dl.date}` : `${dl.date} 截止／考試倒推第 1 階段`,
            notes: dl.notes || (en ? `Confirm scope and checklist before ${dl.date}.` : `對照規範與講義清單，確認 ${dl.date} 前需完成項目。`),
            priority: 85 + urgencyBoost,
            idealStart: clampIso(addUtcDays(dl.date, -6) || startDate, startDate, endDate),
            idealEnd: clampIso(addUtcDays(dl.date, -4) || startDate, startDate, endDate),
            latest: addUtcDays(dl.date, -2),
          });
        }
        if (daysUntil >= 2 && inWindow(3)) {
          pushCandidate({
            title: dl.isExam
              ? (en ? `Practice & weak-spot drill: ${dl.title}` : `重點練習與自我檢核：${dl.title}`)
              : (en ? `Draft & validate deliverable: ${dl.title}` : `實作驗證與初稿整理：${dl.title}`),
            category: 'todo',
            course_id: plan.id,
            course_title: plan.course_title,
            reason: en ? `Mid-prep for ${dl.date}` : `${dl.date} 截止／考試倒推第 2 階段`,
            notes: dl.notes || (en ? `Verify edge cases or work through practice problems.` : `針對核心章節或實作細節進行驗證與演練。`),
            priority: 92 + urgencyBoost,
            idealStart: clampIso(addUtcDays(dl.date, -3) || startDate, startDate, endDate),
            idealEnd: clampIso(addUtcDays(dl.date, -2) || startDate, startDate, endDate),
            latest: addUtcDays(dl.date, -1),
          });
        }
        if (inWindow(1)) pushCandidate({
          title: dl.isExam
            ? (en ? `Final review checklist: ${dl.title}` : `考前總複習檢核：${dl.title}`)
            : (en ? `Final check & submit: ${dl.title}` : `最終格式檢查與繳交確認：${dl.title}`),
          category: dl.isExam ? 'reminder' : 'deadline',
          course_id: plan.id,
          course_title: plan.course_title,
          reason: en ? `Final readiness before ${dl.date}` : `${dl.date} 前最終確認`,
          notes: dl.notes || (en ? `Ensure everything is ready for ${dl.date}.` : `確認最後細節與檔案格式，準備迎接 ${dl.date}。`),
          priority: 100 + urgencyBoost,
          idealStart: clampIso(addUtcDays(dl.date, -1) || startDate, startDate, endDate),
          // Review the day before an exam; a deliverable may still be checked on the due date.
          idealEnd: clampIso(dl.isExam && daysUntil > 0 ? addUtcDays(dl.date, -1) || dl.date : dl.date, startDate, endDate),
          latest: dl.isExam && daysUntil > 0 ? addUtcDays(dl.date, -1) : dl.date,
        });
      }
    }

    // 2. Course Lecture Material Gaps
    if (goals.material_gaps && wsType === 'course' && anchor) {
      const folderDocCounts = new Map<string, number>();
      for (const doc of store.documents.values()) {
        if (!doc.active || doc.kind === 'personal') continue;
        const fId = store.documentInfo.get(doc.id)?.folder_id;
        if (fId) folderDocCounts.set(fId, (folderDocCounts.get(fId) || 0) + 1);
      }

      const gappedWeeks = plan.weeks.filter((w) => {
        if (w.week_type !== 'lecture' && w.requires_material === false) return false;
        if (w.requires_material === false) return false;
        const cnt = w.folder_id ? (folderDocCounts.get(w.folder_id) || 0) : 0;
        return cnt === 0;
      });

      const dated = gappedWeeks
        .flatMap((week) => {
          const dates = timeline.week_dates.get(week.week_number) || [];
          return dates.length ? [{ week, classDate: dates[0], lastClass: dates[dates.length - 1] }] : [];
        })
        .sort((a, b) => a.classDate.localeCompare(b.classDate));

      // Weeks already taught need their slides collected once, not a preview each.
      const taught = dated.filter((x) => x.lastClass < startDate);
      if (taught.length) {
        const labels = taught.map((x) => x.week.label);
        const listed = labels.length > 4 ? `${labels.slice(0, 4).join(en ? ', ' : '、')}…` : labels.join(en ? ', ' : '、');
        pushCandidate({
          title: en ? `Collect missing slides: ${plan.course_title}` : `補齊已上課週次的講義：${plan.course_title}`,
          category: 'todo',
          course_id: plan.id,
          course_title: plan.course_title,
          reason: en ? `${taught.length} past week(s) have no slides` : `${taught.length} 個已上課週次還沒有講義`,
          notes: en ? `Missing: ${listed}` : `缺少：${listed}`,
          priority: 45,
          idealStart: startDate,
          idealEnd: endDate,
        });
      }

      const upcoming = dated.filter((x) => x.classDate >= startDate && x.classDate <= (addUtcDays(endDate, 1) || endDate));
      upcoming.slice(0, 3).forEach(({ week, classDate }, idx) => {
        const idealTarget = clampIso(classDate > startDate ? addUtcDays(classDate, -1) || startDate : classDate, startDate, endDate);
        pushCandidate({
          title: en ? `Preview ${week.label}: ${week.title}` : `課前預習 ${week.label}：${week.title}`,
          category: 'todo',
          course_id: plan.id,
          course_title: plan.course_title,
          reason: en ? `Class on ${classDate} · slides missing` : `${classDate} 上課 · 尚缺講義`,
          notes:
            week.topics?.length
              ? (en ? `Topics: ${week.topics.slice(0, 3).join(', ')}` : `涵蓋主題：${week.topics.slice(0, 3).join('、')}`)
              : (en ? 'Preview syllabus concepts and upload slides when released.' : '先請 BIIBO 預習核心觀念，待講義發布後匯入。'),
          priority: 68 - idx * 3,
          idealStart: clampIso(addUtcDays(classDate, -3) || startDate, startDate, endDate),
          idealEnd: idealTarget,
          latest: classDate,
        });
      });
    }

    // 3. Project Stages & Documentation Progress
    if (goals.project_progress && wsType === 'project') {
      const reserved = otherCourseFolders(plan.id);
      const stages = plan.root_folder_id
        ? [...store.folders.values()]
            .filter((f) => f.parent_id === plan.root_folder_id && !reserved.has(f.id))
            .sort((a, b) => Number(Boolean(b.official)) - Number(Boolean(a.official)) || a.name.localeCompare(b.name))
        : [];

      stages.slice(0, 4).forEach((stage, idx) => {
        const docCount = countDocsInFolderSubtree(stage.id);
        const isOfficial = Boolean(stage.official);
        const title = isOfficial
          ? (en ? `Review official spec: ${stage.name}` : `研讀官方規範：${stage.name}`)
          : (en ? `Advance project stage: ${stage.name}` : `推進專案階段：${stage.name}`);
        pushCandidate({
          title,
          category: 'todo',
          course_id: plan.id,
          course_title: plan.course_title,
          reason: isOfficial
            ? (en ? `Official guidelines (${docCount} files)` : `官方規範分類（${docCount} 份資料）`)
            : (en ? `Project reference (${docCount} files)` : `專案推進分類（${docCount} 份資料）`),
          notes:
            docCount > 0
              ? (en ? `Review ${docCount} material(s) in "${stage.name}" and log findings.` : `閱讀「${stage.name}」內 ${docCount} 份資料並整理關鍵筆記。`)
              : (en ? `Collect materials or record notes in "${stage.name}".` : `補充資料或撰寫「${stage.name}」階段實驗與設計紀錄。`),
          priority: (isOfficial ? 80 : 66) - idx * 4,
          idealStart: clampIso(addUtcDays(startDate, idx) || startDate, startDate, endDate),
          idealEnd: endDate,
        });
      });

      if (!stages.length) {
        pushCandidate({
          title: en ? `Organize project roadmap: ${plan.course_title}` : `規劃專案階段與里程碑：${plan.course_title}`,
          category: 'todo',
          course_id: plan.id,
          course_title: plan.course_title,
          reason: en ? 'Project structure setup' : '尚未建立專案階段分類',
          notes: en ? 'Add stage folders, official specs, and target deadlines.' : '補充階段資料夾、官方規範文件與截止日期。',
          priority: 64,
          idealStart: startDate,
          idealEnd: endDate,
        });
      }
    }

    // 4. Quiz Weakness Reinforcement
    if (goals.quiz_weaknesses) {
      const folderSet = folderSubtree(plan.root_folder_id ? [plan.root_folder_id] : []);
      const docIds = [...store.documents.values()]
        .filter((d) => {
          if (!d.active) return false;
          if (d.id === plan.overview_document_id) return true;
          const fId = store.documentInfo.get(d.id)?.folder_id;
          return Boolean(fId && folderSet.has(fId));
        })
        .map((d) => d.id);

      const seenConcepts = new Set<string>();
      let addedWeak = 0;
      for (const docId of docIds) {
        if (addedWeak >= 3) break;
        const weakList = activeWeaknesses(docId, 3);
        for (const w of weakList) {
          if (addedWeak >= 3) break;
          const displayConcept = cleanConceptTag(w.concept_tag) || w.concept_tag;
          const cKey = displayConcept.toLowerCase();
          if (seenConcepts.has(cKey)) continue;
          seenConcepts.add(cKey);
          pushCandidate({
            title: en ? `Weakness drill: ${displayConcept}` : `弱點觀念補強：${displayConcept}`,
            category: 'todo',
            course_id: plan.id,
            course_title: plan.course_title,
            reason: en ? `${w.error_count} past quiz mistake(s)` : `測驗累積錯 ${w.error_count} 次`,
            notes: w.trap_note || (en ? 'Run a 3-question focused drill from Quiz History.' : '從教材的「弱點與測驗紀錄」針對此觀念再測 3 題。'),
            priority: 76 + Math.min(10, w.error_count * 2),
            idealStart: startDate,
            idealEnd: endDate,
          });
          addedWeak++;
        }
      }
    }
  }

  // Sort candidates by priority DESC, idealStart ASC
  candidates.sort((a, b) => b.priority - a.priority || a.idealStart.localeCompare(b.idealStart));

  const tasks: SmartScheduleTask[] = [];
  const allDays: string[] = [];
  for (let i = 0; i < horizonDays; i++) {
    const d = addUtcDays(startDate, i);
    if (d && !skipWeekdays.has(new Date(`${d}T00:00:00Z`).getUTCDay())) allDays.push(d);
  }

  const pickBestDate = (c: CandidateTask): string | null => {
    // Never place work after the date it prepares for.
    const searchOrder = allDays.filter((d) => !c.latest || d <= c.latest);

    // Prefer days under dailyLimit inside (or closest to) the ideal window, not yet hosting the same course,
    // with the lowest current load, and not on an exam day.
    let bestDay: string | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < searchOrder.length; i++) {
      const d = searchOrder[i];
      const load = dayLoad.get(d) || 0;
      if (load >= dailyLimit) continue;
      const distance = d < c.idealStart ? diffDaysIso(d, c.idealStart) : d > c.idealEnd ? diffDaysIso(c.idealEnd, d) : 0;
      const outsideIdeal = distance ? 100 + distance * 5 : 0;
      const examDayPenalty = examDays.has(d) ? 40 : 0;
      const sameCoursePenalty = c.course_id && dayCourses.get(d)?.has(c.course_id) ? 10 : 0;
      const score = outsideIdeal + load * 20 + sameCoursePenalty + examDayPenalty + i * 0.1;
      if (score < bestScore) {
        bestScore = score;
        bestDay = d;
      }
    }
    return bestDay;
  };

  const unscheduled: SmartSchedulePlanResult['unscheduled'] = [];
  for (const c of candidates) {
    const assignedDate = pickBestDate(c);
    if (!assignedDate) {
      unscheduled.push({ title: c.title.slice(0, 120), course_title: c.course_title, reason: c.reason });
      continue;
    }
    const existingOnDay = dayLoad.get(assignedDate) || 0;
    dayLoad.set(assignedDate, existingOnDay + 1);
    if (c.course_id) {
      const set = dayCourses.get(assignedDate) || new Set<string>();
      set.add(c.course_id);
      dayCourses.set(assignedDate, set);
    }

    tasks.push({
      id: uuidHex().slice(0, 12),
      title: c.title.slice(0, 120),
      date: assignedDate,
      time: staggerTime(preferredTime, existingOnDay),
      category: c.category,
      course_id: c.course_id,
      course_title: c.course_title,
      reason: c.reason,
      notes: c.notes.slice(0, 400),
      priority: c.priority,
      task_key: `${c.course_id || 'none'}::${c.title.toLowerCase()}`.slice(0, 240),
    });
  }

  tasks.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || b.priority - a.priority);

  let plannedBy: 'ai' | 'deterministic' = 'deterministic';
  let aiNote: string | null = null;

  const shouldUseAi = input.use_ai !== false && tasks.length > 0;
  if (shouldUseAi) {
    try {
      const { provider, model, cli_options: cliOptions } = store.settings;
      const contextSummaries = targetCourses.map((c) => ({
        title: c.course_title,
        type: inferWorkspaceType(c),
        summary: c.summary.slice(0, 180),
      }));
      const draftList = tasks.slice(0, 18).map((t) => ({
        id: t.id,
        space: t.course_title,
        title: t.title,
        reason: t.reason,
        notes: t.notes,
      }));
      const completion = await runChatCompletion({
        provider,
        model,
        cliOptions: isCliProvider(provider) ? cliOptions?.[provider] ?? {} : undefined,
        expectJson: true,
        maxTokens: 1100,
        temperature: 0.2,
        timeoutMs: 12_000,
        jsonSchema: {
          type: 'object',
          properties: {
            refined_tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  notes: { type: 'string' },
                },
                required: ['id', 'title', 'notes'],
              },
            },
          },
          required: ['refined_tasks'],
        },
        messages: [
          {
            role: 'system',
            content: en
              ? 'Refine these study/project task titles and short notes to be concrete and actionable based ONLY on the supplied workspace summaries and reasons. Keep each task id unchanged. Do not invent dates, grades, or requirements. Return JSON only.'
              : '僅依提供的課程／專案簡介與排程原因，將每個任務的 title 與 notes 潤飾得更具體可執行（繁體中文）。務必保留原始 id，不可捏造日期、配分或未提及的規定。只輸出 JSON。',
          },
          {
            role: 'user',
            content: JSON.stringify({ workspaces: contextSummaries, tasks: draftList }),
          },
        ],
      });
      const parsed = parseJsonFromLlm<{ refined_tasks?: Array<{ id?: unknown; title?: unknown; notes?: unknown }> }>(
        completion.text
      );
      if (Array.isArray(parsed.refined_tasks)) {
        const byId = new Map(tasks.map((t) => [t.id, t]));
        let applied = 0;
        for (const item of parsed.refined_tasks) {
          if (!item || typeof item.id !== 'string') continue;
          const target = byId.get(item.id);
          if (!target) continue;
          const nextTitle = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
          const nextNotes = typeof item.notes === 'string' ? item.notes.replace(/\s+/g, ' ').trim().slice(0, 400) : '';
          if (nextTitle) target.title = nextTitle;
          if (nextNotes) target.notes = nextNotes;
          if (nextTitle || nextNotes) applied++;
        }
        if (applied > 0) {
          plannedBy = 'ai';
          aiNote = en
            ? `Refined ${applied} task descriptions with ${model}.`
            : `已由 ${model} 細化 ${applied} 項具體執行步驟。`;
        }
      }
    } catch {
      plannedBy = 'deterministic';
    }
  }

  return {
    batch_id: uuidHex().slice(0, 16),
    generated_at: new Date().toISOString(),
    planned_by: plannedBy,
    ai_note: aiNote,
    start_date: startDate,
    end_date: endDate,
    tasks,
    unscheduled,
    warnings,
  };
}

export function applySmartScheduleTasks(input: {
  batch_id?: unknown;
  replace_existing_smart?: unknown;
  tasks?: unknown;
}): {
  applied_count: number;
  cleared_count: number;
  batch_id: string;
  events: CalendarEventRecord[];
} {
  const en = isEn();
  const rawTasks = Array.isArray(input.tasks) ? input.tasks : [];
  if (!rawTasks.length) {
    throw new StudyHttpError(422, en ? 'Select at least one task to apply.' : '請至少勾選一項排程任務再套用。');
  }
  if (rawTasks.length > 100) {
    throw new StudyHttpError(422, en ? 'At most 100 tasks can be applied at once.' : '單次最多可套用 100 筆排程任務。');
  }

  const batchId =
    typeof input.batch_id === 'string' && input.batch_id.trim()
      ? input.batch_id.trim().slice(0, 80)
      : uuidHex().slice(0, 16);

  // Validate all tasks first before mutating store
  const prepared = rawTasks.map((raw) => {
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const title = typeof obj.title === 'string' ? obj.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    if (!title) {
      throw new StudyHttpError(422, en ? 'Every task must have a title.' : '每筆排程任務都須填寫標題。');
    }
    if (!isValidIsoDate(obj.date)) {
      throw new StudyHttpError(422, en ? 'Invalid task date (YYYY-MM-DD).' : '排程任務日期格式須為 YYYY-MM-DD。');
    }
    if (!isValidTime(obj.time)) {
      throw new StudyHttpError(422, en ? 'Invalid task time (HH:MM).' : '排程任務時間格式須為 HH:MM。');
    }
    return {
      title,
      date: obj.date,
      time: typeof obj.time === 'string' ? obj.time : '',
      category: obj.category || 'todo',
      course_id: typeof obj.course_id === 'string' ? obj.course_id : null,
      notes: typeof obj.notes === 'string' ? obj.notes : '',
      task_key: typeof obj.task_key === 'string' ? obj.task_key : '',
    };
  });

  let clearedCount = 0;
  if (input.replace_existing_smart === true) {
    // Only replace untouched suggestions for the courses in this batch; edited or completed ones are the user's.
    const courseIds = new Set(prepared.map((item) => (item.course_id && store.coursePlans.has(item.course_id) ? item.course_id : null)));
    for (const [id, evt] of store.calendarEvents.entries()) {
      if (evt.source === 'smart_schedule' && !evt.completed && evt.updated_at === evt.created_at && courseIds.has(evt.course_id ?? null)) {
        store.calendarEvents.delete(id);
        clearedCount++;
      }
    }
  }

  const created: CalendarEventRecord[] = [];
  for (const item of prepared) {
    created.push(
      createCalendarEvent(
        {
          ...item,
          source: 'smart_schedule',
          batch_id: batchId,
        },
        true
      )
    );
  }

  persistStoreNow();
  return {
    applied_count: created.length,
    cleared_count: clearedCount,
    batch_id: batchId,
    events: created,
  };
}

export function clearSmartScheduleEvents(filter?: {
  course_id?: unknown;
  batch_id?: unknown;
  term_id?: unknown;
}): { deleted_count: number; kept_count: number } {
  const courseId = typeof filter?.course_id === 'string' && filter.course_id.trim() ? filter.course_id.trim() : null;
  const batchId = typeof filter?.batch_id === 'string' && filter.batch_id.trim() ? filter.batch_id.trim() : null;
  const termId = filter?.term_id;
  let deletedCount = 0;
  let keptCount = 0;
  for (const [id, evt] of store.calendarEvents.entries()) {
    if (evt.source !== 'smart_schedule') continue;
    if (courseId && evt.course_id !== courseId) continue;
    if (batchId && evt.batch_id !== batchId) continue;
    const plan = evt.course_id ? store.coursePlans.get(evt.course_id) : undefined;
    if (isTermId(termId) && plan && !inTerm(plan, termId)) continue;
    // Completed or edited suggestions belong to the user now, as in applySmartScheduleTasks.
    if (evt.completed || evt.updated_at !== evt.created_at) {
      keptCount++;
      continue;
    }
    store.calendarEvents.delete(id);
    deletedCount++;
  }
  if (deletedCount > 0) persistStoreNow();
  return { deleted_count: deletedCount, kept_count: keptCount };
}
