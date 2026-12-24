import { ensureCourseSchedule, isValidIsoDate, parseExplicitDate, projectWeekDates } from './courses.js';
import { DATE_TOKEN, syllabusEventType, type SyllabusTableRow } from './syllabus.js';
import type { CourseExamMilestone, CoursePlanRecord, CourseWeekPlan } from './store.js';
import { termMiddle } from './terms.js';

// Single place that turns a course plan into calendar dates. The API sends the result to the browser and
// the scheduler reads it directly, so the calendar and the suggested study plan never disagree.

export type MilestoneKind = 'exam' | 'deadline' | 'activity';
export type MilestoneDateSource = 'date' | 'title' | 'week' | 'week_title';

export interface ResolvedMilestone {
  index: number;
  title: string;
  notes: string;
  kind: MilestoneKind;
  resolved_date: string | null;
  resolved_from: MilestoneDateSource | null;
  linked_week: number | null;
}

export interface SuggestedStart {
  date: string;
  votes: number;
  basis: Array<{ title: string; date: string; week: number }>;
}

export interface CourseTimeline {
  anchor: string | null;
  anchor_source: 'course' | 'semester' | null;
  milestones: ResolvedMilestone[];
  week_dates: Map<number, string[]>;
  suggested_start: SuggestedStart | null;
}

/** Dates on which something is only published (grades, results) need no preparation. */
export function isAnnouncement(title: string): boolean {
  return /\bannounce(?:d|ment)?s?\b|公布|公告|放榜/i.test(String(title || '').normalize('NFKC'));
}

export function milestoneKind(title: string, fallback: MilestoneKind = 'activity'): MilestoneKind {
  const text = String(title || '').normalize('NFKC');
  if (/\b(?:deadline|due|submit|submission|turn\s+in|hand\s+in)\b|截止|繳交|提交/i.test(text)) return 'deadline';
  if (isAnnouncement(text)) return 'activity';
  if (/\b(?:presentations?|reports?|demos?|reviews?|discussions?)\b|發表|展示|報告|檢討/i.test(text)) return 'activity';
  return /\b(?:mid[\s-]?terms?|final\s+exams?|exams?|quiz(?:zes)?|tests?)\b|期中考|期末考|考試|小考|測驗/i.test(text)
    ? 'exam'
    : fallback;
}

function utcMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

function mondayOf(iso: string, weeksBack = 0): string {
  const day = new Date(utcMs(iso)).getUTCDay();
  const offset = (day === 0 ? 6 : day - 1) + weeksBack * 7;
  return new Date(utcMs(iso) - offset * 86_400_000).toISOString().slice(0, 10);
}

/** Reads "12/10" inside a title, but not counters such as "HW 1/3" or "Part 1/2". */
function shortDateInTitle(title: string): string {
  const text = title.normalize('NFKC');
  const match = /(?:^|[\s(])(\d{1,2}\/\d{1,2})(?=$|[\s)])/.exec(text);
  if (!match) return '';
  const before = text.slice(0, match.index);
  return /(?:\b(?:hw|homework|lab|ch|chapters?|part|quiz|unit|section|p)\.?|作業|單元|章|第)\s*$/i.test(before) ? '' : match[1];
}

/**
 * Year-less dates ("Nov. 2", "1/8") take the year from the term start when there is one. Without a start date
 * they take the year closest to when the plan was last saved, so a January final stays next to a December plan.
 */
function readDate(text: string, anchor: string | null, reference: string): string | null {
  if (!text.trim()) return null;
  if (anchor) return parseExplicitDate(text, Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)));
  const year = Number(reference.slice(0, 4));
  let best: string | null = null;
  for (const candidateYear of [year, year + 1, year - 1]) {
    const candidate = parseExplicitDate(text, candidateYear);
    if (candidate && (!best || Math.abs(utcMs(candidate) - utcMs(reference)) < Math.abs(utcMs(best) - utcMs(reference)))) {
      best = candidate;
    }
  }
  return best;
}

function matchKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Finds the one week whose title names this milestone. Repeated titles are ambiguous and return null. */
function weekNamedLike(title: string, weeks: CourseWeekPlan[]): number | null {
  const key = matchKey(title);
  if (key.length < 3) return null;
  const candidates = weeks.map((week) => ({ week: week.week_number, key: matchKey(week.title) })).filter((item) => item.key.length >= 3);
  const exact = candidates.filter((item) => item.key === key);
  const pool = exact.length ? exact : candidates.filter((item) => item.key.includes(key) || key.includes(item.key));
  return pool.length === 1 ? pool[0].week : null;
}

export function resolveCourseTimeline(plan: CoursePlanRecord, semesterStart: string | null): CourseTimeline {
  const schedule = ensureCourseSchedule(plan);
  const weeks = Array.isArray(plan.weeks) ? plan.weeks : [];
  const exams: CourseExamMilestone[] = Array.isArray(plan.exams) ? plan.exams : [];
  const anchor = schedule.start_date_override || (isValidIsoDate(semesterStart) ? semesterStart : null);
  const saved = String(plan.updated_at || '').slice(0, 10);
  const reference = plan.term_id ? termMiddle(plan.term_id)
    : isValidIsoDate(saved) ? saved : new Date().toISOString().slice(0, 10);

  const weekDates = new Map<number, string[]>();
  for (const week of weeks) weekDates.set(week.week_number, anchor ? projectWeekDates(anchor, week.week_number, schedule.weekdays) : []);

  const votes = new Map<string, SuggestedStart>();
  const milestones = exams.map((exam, index): ResolvedMilestone => {
    const namedWeek = exam.week ? null : weekNamedLike(exam.title, weeks);
    const linkedWeek = exam.week || namedWeek;
    const fromDate = readDate(exam.date || '', anchor, reference);
    const fromTitle = fromDate ? null
      : readDate(exam.title, anchor, reference) || readDate(shortDateInTitle(exam.title), anchor, reference);
    const written = fromDate || fromTitle;
    const projected = !written && linkedWeek && anchor ? projectWeekDates(anchor, linkedWeek, schedule.weekdays)[0] : null;

    if (written && linkedWeek) {
      const start = mondayOf(written, linkedWeek - 1);
      const vote = votes.get(start) || { date: start, votes: 0, basis: [] };
      vote.votes++;
      vote.basis.push({ title: exam.title, date: written, week: linkedWeek });
      votes.set(start, vote);
    }
    return {
      index,
      title: exam.title,
      notes: exam.notes || '',
      kind: milestoneKind(exam.title),
      resolved_date: written || projected || null,
      resolved_from: fromDate ? 'date' : fromTitle ? 'title' : projected ? (exam.week ? 'week' : 'week_title') : null,
      linked_week: linkedWeek,
    };
  });

  const ranked = [...votes.values()].sort((a, b) => b.votes - a.votes);
  // Two equally supported start dates mean the syllabus is inconsistent, so nothing is suggested.
  const clear = ranked.length && (ranked.length === 1 || ranked[0].votes > ranked[1].votes) ? ranked[0] : null;
  const suggested = clear && (!anchor || mondayOf(anchor) !== clear.date) ? clear : null;

  return {
    anchor,
    anchor_source: schedule.start_date_override ? 'course' : anchor ? 'semester' : null,
    milestones,
    week_dates: weekDates,
    suggested_start: suggested,
  };
}

/** Exam weeks that no milestone describes, dated by their first class meeting. */
export function undescribedExamWeeks(plan: CoursePlanRecord, timeline: CourseTimeline): Array<{ title: string; date: string; week: number; kind: MilestoneKind }> {
  const described = new Set(timeline.milestones.map((milestone) => milestone.linked_week));
  return plan.weeks.flatMap((week) => {
    const date = timeline.week_dates.get(week.week_number)?.[0];
    return week.week_type === 'exam' && date && !described.has(week.week_number)
      ? [{ title: week.title, date, week: week.week_number, kind: milestoneKind(week.title, 'exam') }]
      : [];
  });
}

/** Compares two written dates; when one of them has no year, only the month and day count. */
function sameDay(a: string, b: string): boolean {
  const [fullA, fullB] = [parseExplicitDate(a), parseExplicitDate(b)];
  if (fullA && fullB) return fullA === fullB;
  const [dayA, dayB] = [parseExplicitDate(a, 2000)?.slice(5), parseExplicitDate(b, 2000)?.slice(5)];
  return Boolean(dayA) && dayA === dayB;
}

/** Milestones a dated timetable states by itself: every unnumbered row, and exams or due work inside a week. */
function tableMilestones(table: SyllabusTableRow[]): CourseExamMilestone[] {
  return table.flatMap((row) => {
    if (!row.date) return [];
    const range = row.date === row.date_text.normalize('NFKC').trim() ? '' : row.date_text;
    if (row.week === null) {
      return [{ title: row.items[0].slice(0, 80), date: row.date, week: null, notes: [range, ...row.items.slice(1)].filter(Boolean).join(' ').slice(0, 180) }];
    }
    return row.items
      .filter((item) => ['exam', 'activity'].includes(syllabusEventType(item) || '') || milestoneKind(item) === 'deadline'
        || /\bpeer\s+review\b|互評/i.test(item))
      .map((item) => ({ title: item.slice(0, 80), date: row.date, week: row.week, notes: range }));
  });
}

/**
 * A timetable with a date column is more reliable than the model's reading of it: its dates replace the model's,
 * milestones the model missed are added, and ones it made up without any date or week are left out.
 */
export function alignMilestonesWithTable(proposed: CourseExamMilestone[], table: SyllabusTableRow[]): CourseExamMilestone[] {
  const rest = proposed.map((exam) => ({ ...exam }));
  const take = (test: (exam: CourseExamMilestone) => boolean): CourseExamMilestone | null => {
    const found = rest.filter(test);
    return found.length === 1 ? rest.splice(rest.indexOf(found[0]), 1)[0] : null;
  };
  const stated = tableMilestones(table);
  const perSlot = (item: CourseExamMilestone) =>
    stated.filter((other) => other.week === item.week && milestoneKind(other.title) === milestoneKind(item.title)).length;
  const aligned = stated.map((item) => {
    const key = matchKey(item.title);
    const same = take((exam) => matchKey(exam.title) === key)
      || (item.week && perSlot(item) === 1 ? take((exam) => exam.week === item.week && milestoneKind(exam.title) === milestoneKind(item.title)) : null);
    return { ...item, notes: [item.notes, same?.notes].filter(Boolean).join(' ').slice(0, 180) };
  });
  const byWeek = new Map(table.flatMap((row) => (row.week === null ? [] : [[row.week, row] as const])));
  for (const exam of rest) {
    const row = exam.week ? byWeek.get(exam.week) : undefined;
    if (!row && !exam.date) continue;
    // The model often rewords an entry ("Midterm Examination") and leaves out its week.
    const reworded = exam.date && stated.some((item) => sameDay(item.date, exam.date) && milestoneKind(item.title) === milestoneKind(exam.title)
      && (!exam.week || exam.week === item.week));
    if (reworded) continue;
    aligned.push({ ...exam, week: row ? exam.week : null, date: exam.date || row?.date || '' });
  }
  return aligned;
}

export interface MilestoneMerge {
  exams: CourseExamMilestone[];
  // Milestones already in the plan that the new syllabus does not mention; they are kept for the user to review.
  kept: string[];
  date_changes: Array<{ title: string; from: string; to: string }>;
}

/**
 * Combines milestones from a re-imported syllabus with the ones already in the plan. Dates and notes the user
 * added are never dropped silently: a missing date or note is filled from the old entry, and entries the new
 * syllabus lacks are kept.
 */
export function mergeMilestones(previous: CourseExamMilestone[], incoming: CourseExamMilestone[]): MilestoneMerge {
  const exams = incoming.map((exam) => ({ ...exam }));
  const used = new Set<number>();
  const kept: string[] = [];
  const dateChanges: MilestoneMerge['date_changes'] = [];
  const findMatch = (old: CourseExamMilestone): number => {
    const key = matchKey(old.title);
    const kind = milestoneKind(old.title);
    const free = (index: number) => !used.has(index);
    const sameTitle = exams.findIndex((exam, i) => free(i) && matchKey(exam.title) === key && (!old.week || !exam.week || exam.week === old.week));
    if (sameTitle >= 0) return sameTitle;
    const sameSlot = exams.flatMap((exam, i) =>
      free(i) && milestoneKind(exam.title) === kind && ((old.week && exam.week === old.week) || (old.date && exam.date === old.date)) ? [i] : []);
    return sameSlot.length === 1 ? sameSlot[0] : -1;
  };
  for (const old of previous) {
    const index = findMatch(old);
    if (index < 0) {
      exams.push({ ...old });
      used.add(exams.length - 1);
      kept.push(old.title);
      continue;
    }
    used.add(index);
    const exam = exams[index];
    if (!exam.date) {
      exam.date = old.date;
      if (old.notes) exam.notes = old.notes;
    } else if (old.date && sameDay(old.date, exam.date)) {
      // "2026-11-02" confirmed by the user says more than the syllabus's "Nov. 2".
      if (isValidIsoDate(old.date)) exam.date = old.date;
    } else if (old.date && old.date !== exam.date) {
      dateChanges.push({ title: exam.title, from: old.date, to: exam.date });
    }
    if (!exam.notes) exam.notes = old.notes;
    if (!exam.week) exam.week = old.week;
  }
  return { exams, kept, date_changes: dateChanges };
}

/**
 * Reads milestones out of a pasted timetable, one per line that contains a date. For a range such as
 * "11/1 - 11/20 Preliminary round" the end date is used, because that is when the work is due.
 */
export function extractMilestonesFromText(text: string, today: string): Array<{ title: string; date: string; source: string }> {
  const out: Array<{ title: string; date: string; source: string }> = [];
  const seen = new Set<string>();
  const re = new RegExp(DATE_TOKEN, 'gi');
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.normalize('NFKC').replace(/^\s*(?:[-*•▪]|\d+[.)、](?!\d))\s*/, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const tokens = [...line.matchAll(re)].map((match) => match[0]);
    // "2026/11/1 ~ 11/20": the short end date inherits the year of the start date.
    let previous: string | null = null;
    let date: string | null = null;
    for (const token of tokens) {
      const parsed: string | null = previous
        ? parseExplicitDate(token, Number(previous.slice(0, 4)), Number(previous.slice(5, 7)))
        : readDate(token, null, today);
      if (parsed) {
        previous = parsed;
        date = parsed;
      }
    }
    if (!date) continue;
    const title = line.replace(re, ' ')
      .replace(/\(\s*(?:[一二三四五六日]|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|)\s*\)/gi, ' ')
      .replace(/(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:,;、~–—-]+|[\s:,;、~–—-]+$/g, '')
      .trim()
      .slice(0, 80);
    if (!title) continue;
    const key = `${title.toLowerCase()}::${date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, date, source: raw.trim().slice(0, 160) });
    if (out.length >= 40) break;
  }
  return out;
}
