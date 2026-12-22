// Updates an overview note the user has edited: only the parts BIIBO wrote are replaced.
// `baseline` is the text BIIBO last generated for the note. A part that still reads exactly as
// generated is replaced in place. A table the user changed is left alone and reported as pending.

export interface OverviewSection {
  heading: string;
  body: string;
}

interface OverviewParts {
  title: string;
  summary: string;
  sections: OverviewSection[];
}

const normalize = (markdown: string) => markdown.replace(/\r\n?/g, '\n').trim();

function overviewParts(markdown: string): OverviewParts {
  const blocks = normalize(markdown).split(/\n{2,}/);
  const sections: OverviewSection[] = [];
  blocks.forEach((block, i) => {
    if (block.startsWith('## ')) sections.push({ heading: block, body: blocks[i + 1] ?? '' });
  });
  return { title: blocks[0] ?? '', summary: blocks[1]?.startsWith('> ') ? blocks[1] : '', sections };
}

/** Replaces the last copy of a block that fills whole lines. Returns null when there is none. */
function replaceBlock(markdown: string, from: string, to: string): string | null {
  if (!from) return null;
  const padded = `\n${markdown}\n`;
  const at = padded.lastIndexOf(`\n${from}\n`);
  if (at < 0) return null;
  return (padded.slice(0, at + 1) + to + padded.slice(at + 1 + from.length)).slice(1, -1);
}

export function mergeOverview(current: string, baseline: string, generated: string) {
  const was = overviewParts(baseline);
  const now = overviewParts(generated);
  let markdown = normalize(current);
  const swap = (from: string, to: string): boolean => {
    const next = replaceBlock(markdown, from, to);
    if (next === null) return false;
    markdown = next;
    return true;
  };

  if (was.summary && now.summary) swap(was.summary, now.summary);
  else if (was.summary) swap(`${was.summary}\n`, '');
  const newSummary = !was.summary && now.summary ? `\n\n${now.summary}` : '';
  if (was.title !== now.title || newSummary) swap(was.title, now.title + newSummary);

  // `index` is the place of the section in the generated note: 0 is the week or category table, 1 the milestones.
  const pending: Array<OverviewSection & { index: number }> = [];
  now.sections.forEach((section, index) => {
    const old = was.sections[index];
    if (old && old.body === section.body) return;
    if (old && swap(old.body, section.body)) {
      if (old.heading !== section.heading) swap(old.heading, section.heading);
      return;
    }
    if (replaceBlock(markdown, section.body, section.body) === null) pending.push({ ...section, index });
  });
  return { markdown, pending };
}

/** Adds the new version of tables the user had changed at the end. Later updates replace these copies in place. */
export function appendSections(markdown: string, sections: OverviewSection[], en: boolean): string {
  return [markdown, ...sections.map((s) => `${s.heading}${en ? ' (updated)' : '（更新版）'}\n\n${s.body}`)].join('\n\n');
}

/** Changes the type and topic of one week in a table the user has edited. Returns null unless exactly one row matches. */
export function patchWeekRow(markdown: string, week: number, type: { zh: string; en: string }, title: string): string | null {
  const weekCell = new RegExp(`^(?:week\\s*${week}|第\\s*${week}\\s*[週周])$`, 'i');
  let matches = 0;
  const patched = markdown.replace(/^(\|[^\n]+\|)[^\S\n]*$/gm, (line) => {
    const cells = line.slice(1, line.lastIndexOf('|')).split('|');
    if (cells.length < 5 || !weekCell.test(cells[0].trim())) return line;
    matches++;
    cells[1] = ` ${/^[A-Za-z]/.test(cells[1].trim()) ? type.en : type.zh} `;
    cells[2] = ` ${title.replace(/\|/g, '／')} `;
    return `|${cells.join('|')}|`;
  });
  return matches === 1 ? patched : null;
}
