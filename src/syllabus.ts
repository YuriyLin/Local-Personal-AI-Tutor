const weekMarker = /^(?:#{1,6}\s+)?(?:week\s*|wk\.?\s*)(\d{1,2})\b\s*[:：–-]?\s*(.*)$|^(?:#{1,6}\s+)?第\s*(\d{1,2})\s*[週周]\s*[:：–-]?\s*(.*)$/i;

function marker(line: string, bare = true) {
  const normalized = line.normalize('NFKC');
  const explicit = weekMarker.exec(normalized);
  const numeric = bare ? /^(\d{1,2})(?:[.)]\s+(.+))?$/.exec(normalized) : null;
  const number = Number(explicit?.[1] || explicit?.[3] || numeric?.[1]);
  if (!Number.isInteger(number) || number < 1) return null;
  // Keep original punctuation in the source content.
  const original = explicit && /^(?:#{1,6}\s+)?(?:(?:week\s*|wk\.?\s*)[0-9０-９]{1,2}|第\s*[0-9０-９]{1,2}\s*[週周])\s*[:：–-]?\s*/i.exec(line);
  const numberedPrefix = numeric?.[2] ? /^[0-9０-９]{1,2}[.．)）]\s+/.exec(line) : null;
  const prefix = original || numberedPrefix;
  return { number, text: prefix ? line.slice(prefix[0].length) : (explicit?.[2] || explicit?.[4] || numeric?.[2] || ''), explicit: Boolean(explicit) };
}

export const DATE_TOKEN = String.raw`(?:20\d{2}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?|\d{1,2}\s*月\s*\d{1,2}\s*日?|\d{1,2}\/\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+20\d{2})?)`;

const WEEK_HEADER = /^(?:weeks?|wk\.?|週次|周次|教學週次)$/i;
const DATE_HEADER = /^(?:dates?|日期|上課日期)$/i;

export interface SyllabusTableRow {
  // Null for a dated row that belongs to no numbered week, such as "Jan. 5 | Announce the final score".
  week: number | null;
  date: string;
  date_text: string;
  items: string[];
}

/** Reads a timetable with a week column and a date column. Returns null when the numbering is not plain and increasing. */
function datedTable(rows: string[][]): { rows: SyllabusTableRow[]; eventCells: Set<string[]> } | null {
  const headers = rows[0].map(cell => cell.normalize('NFKC'));
  const weekColumn = headers.findIndex(cell => WEEK_HEADER.test(cell));
  const dateColumn = headers.findIndex(cell => DATE_HEADER.test(cell));
  if (weekColumn < 0 || dateColumn < 0) return null;

  const out: Array<SyllabusTableRow & { cells: string[][] }> = [];
  let last = 0;
  let sessionRows = false;
  for (const row of rows.slice(1)) {
    const cell = (row[weekColumn] || '').normalize('NFKC').trim();
    const dateText = (row[dateColumn] || '').trim();
    const items = row.filter((value, i) => i !== weekColumn && i !== dateColumn && value);
    if (!cell || /^[-–—]$/.test(cell)) {
      if (dateText && items.length) out.push({ week: null, date: '', date_text: dateText, items, cells: [row] });
      else {
        out.at(-1)?.items.push(...items);
        out.at(-1)?.cells.push(row);
      }
      continue;
    }
    const parsed = marker(cell);
    // "1-2" or "Final" cannot be mapped to one week.
    if (!parsed || parsed.text || parsed.number < last) return null;
    if (out.at(-1)?.week === null) sessionRows = true;
    if (parsed.number === last) out.at(-1)?.items.push(...items);
    else out.push({ week: parsed.number, date: '', date_text: dateText, items, cells: [row] });
    last = parsed.number;
  }
  // Unnumbered rows between numbered ones are further sessions of the week above, not separate events.
  const merged: typeof out = [];
  for (const row of out) {
    if (row.week === null && (sessionRows || !merged.length)) merged.at(-1)?.items.push(...row.items);
    else merged.push(row);
  }
  if (merged.filter(row => row.week !== null).length < 2) return null;
  for (const row of merged) {
    // Work for a range such as "Dec. 29~Jan. 1" is due on its last day.
    row.date = [...row.date_text.normalize('NFKC').matchAll(new RegExp(DATE_TOKEN, 'gi'))].at(-1)?.[0].trim() || '';
  }
  return {
    rows: merged.map(({ cells: _cells, ...row }) => row),
    eventCells: new Set(merged.filter(row => row.week === null).flatMap(row => row.cells)),
  };
}

function tableLines(rows: string[][]): string[] {
  const first = rows[0].findIndex(cell => WEEK_HEADER.test(cell.normalize('NFKC')));
  if (first >= 0 && rows.slice(1).some(row => marker(row[first] || ''))) {
    return rows.slice(1).flatMap(row => [row[first], ...row.filter((_, i) => i !== first)].filter(Boolean));
  }
  const columns = Array.from({ length: Math.max(...rows.map(row => row.length)) }, (_, i) =>
    rows.map(row => row[i] || '').filter(Boolean));
  const weekColumns = columns.filter(column => column.filter(line => marker(line)).length >= 2);
  if (weekColumns.length >= 2) {
    // A two-column screenshot puts independent, vertically numbered lists side by side.
    const boundary = new Set(weekColumns.map(column => columns.indexOf(column)));
    const sections: string[][] = [];
    for (let start = 0; start < columns.length;) {
      let end = start + 1;
      while (end < columns.length && !boundary.has(end)) end++;
      sections.push(rows.flatMap(row => row.slice(start, end).filter(Boolean)));
      start = end;
    }
    return sections.flat();
  }
  return rows.flat();
}

export function outlineSyllabus(input: string) {
  const lines: string[] = [];
  let rows: string[][] = [];
  const table: SyllabusTableRow[] = [];
  const flush = () => {
    const dated = rows.length ? datedTable(rows) : null;
    if (dated) table.push(...dated.rows);
    // Rows after the last week are listed separately, so they do not become topics of that week.
    if (rows.length) lines.push(...tableLines(rows.filter(row => !dated?.eventCells.has(row))));
    rows = [];
  };
  for (const line of input.split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    if (line.startsWith('|') && line.endsWith('|')) {
      const cells = line.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
      if (!cells.every(cell => /^:?-+:?$/.test(cell))) rows.push(cells);
    } else {
      flush();
      lines.push(line);
    }
  }
  flush();

  const explicit = lines.some(line => marker(line, false));
  const bareNumbers = lines.map(line => marker(line)).filter(m => m && !m.explicit);
  const inferred = !explicit && bareNumbers.length >= 2;
  const preface: string[] = [];
  const weeks: { number: number; items: string[] }[] = [];
  for (const line of lines) {
    const m = marker(line, inferred);
    if (m) weeks.push({ number: m.number, items: m.text ? [m.text] : [] });
    else if (weeks.length) weeks[weeks.length - 1].items.push(line.replace(/^[-*]\s+/, ''));
    else preface.push(line);
  }

  const duplicate = new Set(weeks.map(week => week.number)).size !== weeks.length;
  const ordered = weeks.every((week, i) => !i || week.number > weeks[i - 1].number);
  const gaps = weeks.flatMap((week, i) => i && week.number > weeks[i - 1].number + 1
    ? Array.from({ length: week.number - weeks[i - 1].number - 1 }, (_, j) => weeks[i - 1].number + 1 + j) : []);
  const ready = Boolean(weeks.length && ordered && !duplicate && weeks.every(week => week.items.length));
  const events = table.filter(row => row.week === null);
  const text = weeks.length ? [...preface, ...weeks.flatMap(week => [`Week ${week.number}: ${week.items[0] || ''}`,
    ...week.items.slice(1).map(item => `- ${item}`)]),
    ...(events.length ? ['Dates outside the numbered weeks:', ...events.map(row => `- ${row.date_text}: ${row.items.join(', ')}`)] : [])].join('\n') : input.trim();
  // Two timetables that number their weeks independently cannot be read as one.
  const numbered = table.flatMap(row => row.week ?? []);
  const usable = ready && numbered.length === weeks.length && new Set(numbered).size === numbered.length;
  return { weeks, preface, text, ready, inferred, gaps, table: usable ? table : null };
}

export function syllabusEventType(line: string): 'holiday' | 'exam' | 'activity' | null {
  const text = line.normalize('NFKC').trim().replace(/^[-*]+\s*/, '');
  if (/^(?:no\s+class|holiday|vacation|(?:[^:：]{0,20})?(?:放假|停課|假日|休假))\s*(?:$|[:：.（(])/i.test(text)) return 'holiday';
  if (/^(?:discussions?\s+(?:on|of)\s+(?:the\s+)?(?:midterm|final\s+exam|exam)\b|exam\s+(?:review|discussion)\b|(?:期中考|期末考|考試).{0,12}檢討)/i.test(text)) return 'activity';
  if (/^(?:midterm(?:\s+exam)?|final\s+exam|quiz(?:\s+\d+)?|(?:期中|期末)(?:考試?|測驗)?|小考)\s*(?:$|[:：.(（]|\d)/i.test(text)) return 'exam';
  if (/^(?:submit\b|submission\b|(?:project\s+|group\s+|student\s+)?presentations?\s*(?:$|[:.(])|peer\s+review\b|demo\s+day\b|showcase\b|同儕互評|專題發表|成果發表|期末發表|期末專題|期末報告|口頭報告|專題報告|繳交|提交)/i.test(text)) return 'activity';
  return null;
}

export function syllabusMilestones(outline: ReturnType<typeof outlineSyllabus>) {
  return outline.weeks.flatMap(week => week.items.filter(line => {
    const type = syllabusEventType(line);
    return type === 'exam' || type === 'activity' || /\b(?:deadline|due)\b|繳交|截止/i.test(line);
  }).map(line => {
    const date = line.match(/\b\d{4}[./-]\d{1,2}[./-]\d{1,2}\b|\d{4}年\s*\d{1,2}月\s*\d{1,2}日/)?.[0] || '';
    const time = line.match(/\bbefore\s+\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am\b|pm\b)|(?:上午|下午)\s*\d{1,2}(?:[:：]\d{2}|[點時])?/i)?.[0];
    return { title: line.slice(0, 80), date: [date, time].filter(Boolean).join(' '), week: week.number, notes: line };
  }));
}
