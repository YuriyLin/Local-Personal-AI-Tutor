/**
 * School terms. A term id is the calendar year the academic year starts in plus the semester: "2026-1" is
 * August 2026 to January 2027 (115 學年度上學期) and "2026-2" is February to July 2027 (下學期).
 * Everything here is pure, so the store, the course code and the tests share the same rules.
 */

const TERM_PATTERN = /^(20\d{2})-([12])$/;
/** Courses from before this feature may belong to an earlier term than any that is listed. */
const PAST_CHOICES = 4;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export function todayIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function isTermId(value: unknown): value is string {
  return typeof value === 'string' && TERM_PATTERN.test(value);
}

/** The term a YYYY-MM-DD date falls in. August to January is the first semester, February to July the second. */
export function termOfDate(date: string): string {
  const [year, month] = date.split('-').map(Number);
  if (month >= 8) return `${year}-1`;
  return month === 1 ? `${year - 1}-1` : `${year - 1}-2`;
}

export const currentTermId = (): string => termOfDate(todayIsoDate());

export function shiftTerm(id: string, steps: number): string {
  const [year, semester] = id.split('-').map(Number);
  const index = year * 2 + (semester - 1) + steps;
  return `${Math.floor(index / 2)}-${(index % 2) + 1}`;
}

/** Whether a first day of class is plausible for a term: from one month before the term opens until it ends. */
export function startDateFitsTerm(id: string, date: string): boolean {
  const [year, semester] = id.split('-').map(Number);
  return semester === 1
    ? date >= `${year}-07-01` && date <= `${year + 1}-01-31`
    : date >= `${year + 1}-01-01` && date <= `${year + 1}-07-31`;
}

/** The term a syllabus names: "115學年度第1學期", "Fall 2026", "2027 春季". Null when it does not name one. */
export function syllabusTerm(text: string): string | null {
  const normalized = text.normalize('NFKC');
  const roc = /(1\d{2})\s*學年度?\s*第?\s*([12一二上下])\s*學?期/.exec(normalized);
  if (roc) return `${Number(roc[1]) + 1911}-${/[2二下]/.test(roc[2]) ? 2 : 1}`;
  const season = /(?<!\d)(20[2-4]\d)\s*(?:年\s*)?(fall|autumn|spring|秋|春)|\b(fall|autumn|spring)(?:\s+(?:semester|term))?,?\s+(20[2-4]\d)(?!\d)/i
    .exec(normalized.slice(0, 1500));
  if (!season) return null;
  const year = Number(season[1] || season[4]);
  return /spring|春/i.test(season[2] || season[3]) ? `${year - 1}-2` : `${year}-1`;
}

/** The middle of a term, used to find the year of a date that is written without one. */
export function termMiddle(id: string): string {
  const [year, semester] = id.split('-').map(Number);
  return semester === 1 ? `${year}-11-01` : `${year + 1}-05-01`;
}

/**
 * The term of a month and day without a year, such as "Sep. 7". The month gives the semester. The preferred term
 * is used when it has the same semester; otherwise the date closest to today decides the year.
 */
export function termOfMonth(date: string, preferred: string, today = todayIsoDate()): string {
  const year = Number(today.slice(0, 4));
  const distance = (iso: string) => Math.abs(Date.parse(iso) - Date.parse(today));
  const nearest = [year - 1, year, year + 1].map((value) => `${value}-${date.slice(5)}`)
    .reduce((best, item) => (distance(item) < distance(best) ? item : best));
  const term = termOfDate(nearest);
  return term.slice(-1) === preferred.slice(-1) ? preferred : term;
}

/** Work without a term (a project that runs across semesters) belongs to every term. */
export const inTerm = (item: { term_id?: string | null }, id: string): boolean => !item.term_id || item.term_id === id;

export interface TermSummary {
  current: string;
  /** Terms to show, newest first: the next one, the current one, and every one that has a course or project. */
  list: Array<{ id: string; count: number }>;
  /** Terms a course can be assigned to, newest first. */
  choices: string[];
  starts: Record<string, string>;
}

export function summarizeTerms(
  plans: Iterable<{ term_id?: string | null }>,
  starts: Record<string, string>,
  current = currentTermId(),
): TermSummary {
  const counts = new Map<string, number>([[shiftTerm(current, 1), 0], [current, 0]]);
  for (const { term_id: id } of plans) {
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const newestFirst = (a: string, b: string) => b.localeCompare(a);
  const past = Array.from({ length: PAST_CHOICES }, (_, index) => shiftTerm(current, -index - 1));
  return {
    current,
    list: [...counts.keys()].sort(newestFirst).map((id) => ({ id, count: counts.get(id)! })),
    choices: [...new Set([...counts.keys(), ...past])].sort(newestFirst),
    starts,
  };
}
