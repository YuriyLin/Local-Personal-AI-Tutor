import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';

export const PAGE_MARKER = /^<!--\s*page:\s*(\d+)\s*-->$/gm;
const ASSET_PATH_RE = /^images\/[^/\\?#%]+\.(png|jpe?g|webp|gif)$/i;

const md = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});
md.inline.ruler.before('html_inline', 'safe_line_break', (state, silent) => {
  if (state.src[state.pos] !== '<' && state.src[state.pos] !== '&') return false;
  const tag = /^(?:<br[ \t]*\/?[ \t]*>|&lt;br[ \t]*\/?[ \t]*&gt;)/i.exec(state.src.slice(state.pos, state.posMax));
  if (!tag) return false;
  if (!silent) state.push('hardbreak', 'br', 0);
  state.pos += tag[0].length;
  return true;
});

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) {
    slashes++;
  }
  return slashes % 2 === 1;
}

/**
 * Ensures paired $ and $$ KaTeX delimiters while leaving fenced/inline code,
 * escaped \$, and plain currency values ($50, $12.99) intact so malformed
 * AI-generated formulas never break page layout.
 */
export function sanitizeLatexDelimiters(source: string): string {
  if (!source || !source.includes('$')) return source;

  const codePlaceholders: Array<{ token: string; raw: string }> = [];
  let cIdx = 0;
  let working = source.replace(/(^|\n)(```[\s\S]*?\n```|~~~[\s\S]*?\n~~~)/g, (match) => {
    const token = `BIIBOCODEBLK${cIdx++}END`;
    codePlaceholders.push({ token, raw: match });
    return token;
  });
  working = working.replace(/(`+)([^`\n]+?)\1/g, (match) => {
    const token = `BIIBOCODEINL${cIdx++}END`;
    codePlaceholders.push({ token, raw: match });
    return token;
  });

  // 1. Balance display math $$ delimiters.
  const doublePositions: number[] = [];
  for (let i = 0; i < working.length - 1; i++) {
    if (working[i] === '$' && working[i + 1] === '$' && !isEscapedAt(working, i)) {
      doublePositions.push(i);
      i++; // advance past second $
    }
  }
  if (doublePositions.length % 2 === 1) {
    const lastPos = doublePositions[doublePositions.length - 1];
    const trailing = working.slice(lastPos + 2).trim();
    if (!trailing) {
      // Dangling $$ with nothing after it: escape it so it never swallows text.
      working = `${working.slice(0, lastPos)}\\$\\$${working.slice(lastPos + 2)}`;
    } else {
      working = `${working.trimEnd()}\n$$`;
    }
  }

  // 2. Temporarily shield paired $$...$$ blocks before checking inline $.
  const blockPlaceholders: Array<{ token: string; raw: string }> = [];
  let bIdx = 0;
  working = working.replace(/(^|[^\\])\$\$([\s\S]+?)\$\$/g, (_match, lead: string, expr: string) => {
    const token = `BIIBODISPMATH${bIdx++}END`;
    blockPlaceholders.push({ token, raw: `${lead}$$${expr}$$` });
    return token;
  });

  // 3. Balance single-line inline $ delimiters and escape currency or lone $.
  const lines = working.split('\n');
  const sanitizedLines = lines.map((line) => {
    if (!line.includes('$')) return line;
    const rawPositions: number[] = [];
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '$' && !isEscapedAt(line, i)) {
        rawPositions.push(i);
      }
    }
    if (!rawPositions.length) return line;

    const escapeIndices = new Set<number>();
    const mathCandidates: number[] = [];

    // First pass: detect standalone currency like $50, $12.99, $1,000 before pairing math.
    for (let idx = 0; idx < rawPositions.length; idx++) {
      const pos = rawPositions[idx];
      const after = line.slice(pos + 1);
      const currencyMatch = /^\d[\d,]*(?:\.\d+)?(?=$|[\s,.;:!?。，、）)\]])/.exec(after);
      const nextPos = rawPositions[idx + 1];
      const closesImmediatelyAsMath =
        nextPos !== undefined && /^\d[\d,]*(?:\.\d+)?$/.test(line.slice(pos + 1, nextPos));
      if (currencyMatch && !closesImmediatelyAsMath) {
        escapeIndices.add(pos);
      } else {
        mathCandidates.push(pos);
      }
    }

    // Second pass: pair adjacent inline math $...$ spans; escape any invalid/unpaired $.
    let idx = 0;
    while (idx < mathCandidates.length) {
      const start = mathCandidates[idx];
      if (idx + 1 < mathCandidates.length) {
        const end = mathCandidates[idx + 1];
        const inner = line.slice(start + 1, end);
        const validInline = inner.length > 0 && !/^\s/.test(inner) && !/\s$/.test(inner);
        if (validInline) {
          idx += 2;
          continue;
        }
      }
      escapeIndices.add(start);
      idx++;
    }

    if (!escapeIndices.size) return line;
    let out = '';
    for (let i = 0; i < line.length; i++) {
      if (escapeIndices.has(i)) out += '\\$';
      else out += line[i];
    }
    return out;
  });
  working = sanitizedLines.join('\n');

  // Restore display math and code placeholders in reverse order.
  for (let i = blockPlaceholders.length - 1; i >= 0; i--) {
    working = working.replace(blockPlaceholders[i].token, () => blockPlaceholders[i].raw);
  }
  for (let i = codePlaceholders.length - 1; i >= 0; i--) {
    working = working.replace(codePlaceholders[i].token, () => codePlaceholders[i].raw);
  }
  return working;
}

function extractMathAndRender(source: string): string {
  const safeSource = sanitizeLatexDelimiters(source);
  const placeholders: Array<{ token: string; html: string }> = [];
  let idx = 0;
  const stash = (html: string): string => {
    const token = `AITAMATHPLACEHOLDER${idx++}END`;
    placeholders.push({ token, html });
    return token;
  };

  // Protect fenced code blocks and inline code spans before processing dollar math.
  const codePlaceholders: Array<{ token: string; raw: string }> = [];
  let cIdx = 0;
  let protectedText = safeSource.replace(/(^|\n)(```[\s\S]*?\n```|~~~[\s\S]*?\n~~~)/g, (match) => {
    const token = `AITACODEBLOCK${cIdx++}END`;
    codePlaceholders.push({ token, raw: match });
    return token;
  });
  protectedText = protectedText.replace(/(`+)([^`\n]+?)\1/g, (match) => {
    const token = `AITACODEINLINE${cIdx++}END`;
    codePlaceholders.push({ token, raw: match });
    return token;
  });

  // Shield escaped \$ so it can never be mistaken for an inline/block math delimiter.
  const ESCAPED_DOLLAR_TOKEN = 'BIIBOESCAPEDDOLLAREND';
  protectedText = protectedText.replace(/\\\$/g, ESCAPED_DOLLAR_TOKEN);

  // Block math: $$ ... $$
  protectedText = protectedText.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    return `\n\n${stash(`<div class="math block">${escapeHtml(expr.trim())}</div>`)}\n\n`;
  });

  // Inline math: $ ... $ (single line, non-empty, not starting/ending with space)
  protectedText = protectedText.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\$)/g, (_m, expr: string) => {
    return stash(`<span class="math inline">${escapeHtml(expr.trim())}</span>`);
  });

  // Restore escaped dollars and code blocks before MarkdownIt rendering
  protectedText = protectedText.replace(new RegExp(ESCAPED_DOLLAR_TOKEN, 'g'), '\\$');
  for (let i = codePlaceholders.length - 1; i >= 0; i--) {
    protectedText = protectedText.replace(codePlaceholders[i].token, () => codePlaceholders[i].raw);
  }

  let html = md.render(protectedText);
  for (const { token, html: mathHtml } of placeholders) {
    html = html.replace(new RegExp(`<p>${token}</p>`, 'g'), () => mathHtml);
    html = html.replace(new RegExp(token, 'g'), () => mathHtml);
  }
  return html;
}

const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
  'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'ol',
  'p', 'pre', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'summary', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
];

function splitTableCells(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === '|' && !isEscapedAt(stripped, i)) {
      cells.push(current.trim());
      current = '';
    } else {
      current += stripped[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function isLooseTableHeader(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  if (/^#{1,6}\s|^>\s?|^[-*_]{3,}\s*$/.test(trimmed)) return false;
  const cells = splitTableCells(trimmed);
  if (cells.length >= 2) return cells.some((c) => c.length > 0);
  return trimmed.startsWith('|') && trimmed.endsWith('|') && cells.length === 1 && cells[0].length > 0;
}

function isLooseTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return false;
  if (!/^[|\s:-]+$/.test(trimmed)) return false;
  return /[-:]/.test(trimmed);
}

function normalizeSeparatorCell(raw: string): string {
  const cell = raw.trim();
  if (cell.length >= 2 && cell.startsWith(':') && cell.endsWith(':')) return ':---:';
  if (cell.startsWith(':')) return ':---';
  if (cell.endsWith(':')) return '---:';
  return '---';
}

function isTableInterruptingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) return true;
  if (/^#{1,6}\s/.test(trimmed)) return true;
  if (/^(?:[-*_]\s*){3,}$/.test(trimmed) && !trimmed.includes('|')) return true;
  if (/^>/.test(trimmed)) return true;
  return false;
}

function isValidSeparatorCells(cells: string[]): boolean {
  if (!cells.length) return false;
  if (!cells.every((c) => /^:?-+:?$|^:$/.test(c))) return false;
  return cells.some((c) => /-{2,}/.test(c)) || (cells.length >= 2 && cells.some((c) => c.includes('-')));
}

function expandFlattenedHeaderLine(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;

  const sepRe = /\|\s*(\|(?:[ \t]*(?::?-+:?|:)[ \t]*\|)+(?:[ \t]*(?::?-+:?|:)[ \t]*$)?)/g;
  let match: RegExpExecArray | null;
  while ((match = sepRe.exec(trimmed)) !== null) {
    if (isEscapedAt(trimmed, match.index)) continue;
    const headerPart = trimmed.slice(0, match.index + 1).trim();
    const sepPart = match[1].trim();
    const restPart = trimmed.slice(match.index + match[0].length).trim();
    if (!isLooseTableHeader(headerPart)) continue;
    if (!isValidSeparatorCells(splitTableCells(sepPart))) continue;
    const rows = [headerPart, sepPart];
    if (restPart) rows.push(restPart);
    return rows;
  }
  return null;
}

function expandFlattenedSeparatorLine(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const match = /^(\|(?:[ \t]*(?::?-+:?|:)[ \t]*\|)+)\s*(\|.+)$/.exec(trimmed);
  if (!match) return null;
  const sepPart = match[1].trim();
  const restPart = match[2].trim();
  if (!isValidSeparatorCells(splitTableCells(sepPart))) return null;
  return [sepPart, restPart];
}

function splitConcatenatedTableRows(row: string, colCount: number): string[] {
  const trimmed = row.trim();
  if (!trimmed || colCount < 1 || !/\|\s*\|/.test(trimmed)) return [trimmed];

  const rows: string[] = [];
  let rowStart = 0;
  let i = 0;
  let cellsCompleted = 0;
  let inRow = false;

  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === '|' && !isEscapedAt(trimmed, i)) {
      if (!inRow) {
        inRow = true;
        rowStart = i;
        cellsCompleted = 0;
        i++;
        continue;
      }
      cellsCompleted++;
      if (cellsCompleted >= colCount) {
        let j = i + 1;
        while (j < trimmed.length && /\s/.test(trimmed[j])) j++;
        if (j < trimmed.length && trimmed[j] === '|' && !isEscapedAt(trimmed, j)) {
          const afterNextPipe = trimmed.slice(j + 1).trim();
          if (afterNextPipe.length > 0) {
            rows.push(trimmed.slice(rowStart, i + 1).trim());
            rowStart = j;
            cellsCompleted = 0;
            i = j + 1;
            continue;
          }
        }
      }
    } else if (!inRow && !/\s/.test(ch)) {
      inRow = true;
      rowStart = i;
      cellsCompleted = 0;
    }
    i++;
  }

  const tail = trimmed.slice(rowStart).trim();
  if (tail) rows.push(tail);
  return rows.length ? rows : [trimmed];
}

/**
 * Repairs common LLM-emitted GFM table defects outside fenced code blocks:
 * - malformed separator cells (e.g. `| :--- | : |` missing dashes, or column count mismatch)
 * - flattened single-line pipe tables joined by `||` or `| |`
 * - bare newlines inside a table cell (merged with `<br>`)
 */
export function normalizeMarkdownTables(source: string): string {
  if (!source || !source.includes('|')) return source;

  const rawLines = source.split('\n');
  const expanded: string[] = [];
  let fenceChar = '';
  let fenceLen = 0;

  // Pass 1: expand flattened single-line header/separator pipe tables outside code fences.
  for (const line of rawLines) {
    const fm = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fm) {
      if (!fenceChar) {
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !fm[2].trim()) {
        fenceChar = '';
        fenceLen = 0;
      }
      expanded.push(line);
      continue;
    }
    if (!fenceChar) {
      const flatHeaderRows = expandFlattenedHeaderLine(line);
      if (flatHeaderRows) {
        expanded.push(...flatHeaderRows);
        continue;
      }
      if (expanded.length > 0 && isLooseTableHeader(expanded[expanded.length - 1])) {
        const flatSepRows = expandFlattenedSeparatorLine(line);
        if (flatSepRows) {
          expanded.push(...flatSepRows);
          continue;
        }
      }
    }
    expanded.push(line);
  }

  // Pass 2: normalize separator rows and merge multiline body cells outside code fences.
  const out: string[] = [];
  fenceChar = '';
  fenceLen = 0;

  for (let i = 0; i < expanded.length; i++) {
    const line = expanded[i];
    const fm = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fm) {
      if (!fenceChar) {
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen && !fm[2].trim()) {
        fenceChar = '';
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }
    if (fenceChar) {
      out.push(line);
      continue;
    }

    if (i + 1 < expanded.length && isLooseTableHeader(line) && isLooseTableSeparator(expanded[i + 1])) {
      const headerCells = splitTableCells(line);
      const colCount = headerCells.length;
      const rawSepCells = splitTableCells(expanded[i + 1]);
      const normSepCells: string[] = [];
      for (let c = 0; c < colCount; c++) {
        normSepCells.push(normalizeSeparatorCell(rawSepCells[c] || ''));
      }
      if (out.length && out[out.length - 1].trim() !== '') {
        out.push('');
      }
      out.push(`| ${headerCells.join(' | ')} |`);
      out.push(`| ${normSepCells.join(' | ')} |`);
      i += 2;

      while (i < expanded.length && !isTableInterruptingLine(expanded[i])) {
        let row = expanded[i].trim();
        if (!row.includes('|')) break;

        // If a body row started with `|` but broke across lines before closing `|`, merge continuations with `<br>`.
        if (row.startsWith('|') && !row.endsWith('|')) {
          while (i + 1 < expanded.length && !isTableInterruptingLine(expanded[i + 1])) {
            const nextTrim = expanded[i + 1].trim();
            if (nextTrim.startsWith('|')) break;
            row = `${row}<br>${nextTrim}`;
            i++;
            const currentSegs = splitConcatenatedTableRows(row, colCount);
            const lastSeg = currentSegs[currentSegs.length - 1];
            if (lastSeg.endsWith('|') && splitTableCells(lastSeg).length >= colCount) break;
          }
        }
        // Split any rows concatenated on one line with `||` or `| |` strictly at column boundaries.
        const splitRows = splitConcatenatedTableRows(row, colCount);
        for (const seg of splitRows) {
          if (seg) out.push(seg);
        }
        i++;
      }
      i--; // outer loop increments i
      continue;
    }

    out.push(line);
  }

  return out.join('\n');
}

// A parenthesised marker such as "(1)" starts a step only at the line start or after list
// punctuation; after a plain space it is usually a reference ("式 (1) 與式 (2)") and is left alone.
const INLINE_STEP_RE = /(?:(^|[：:；;。？?])[ \t]*[(（]?|(\s)[ \t]*)([1-9])(?:[)）]|\.(?=\s))[ \t]*/g;

/**
 * Small models often write "…順序：1) …；2) …；3) …" as one paragraph. Puts each
 * step on its own line for display; the stored answer is left unchanged. Only a
 * run that counts up from 1 is split, and fenced code is never touched.
 */
export function breakInlineSteps(source: string): string {
  return source.split(/(```[\s\S]*?(?:```|$))/g).map((part, index) => {
    if (index % 2) return part;
    return part.split('\n').map((line) => {
      const steps: { start: number; end: number; lead: string }[] = [];
      for (const match of line.matchAll(INLINE_STEP_RE)) {
        if (Number(match[3]) !== steps.length + 1) continue;
        steps.push({ start: match.index, end: match.index + match[0].length, lead: (match[1] ?? match[2] ?? '').trim() });
      }
      if (steps.length < 2) return line;
      const intro = `${line.slice(0, steps[0].start)}${steps[0].lead}`.trim();
      const items = steps.map((step, i) => {
        const next = steps[i + 1];
        return `${line.slice(step.end, next?.start ?? line.length)}${next?.lead ?? ''}`.trim();
      });
      // A closing question belongs after the list, not inside the last step.
      const closing = /^(.*。)\s*([^。]+[？?])$/.exec(items[items.length - 1]);
      if (closing) items[items.length - 1] = closing[1];
      const list = items.map((item, i) => `${i + 1}. ${item}`).join('\n');
      return [intro, list, closing?.[2]].filter(Boolean).join('\n\n');
    }).join('\n');
  }).join('');
}

export function renderMarkdown(text: string, documentId = ''): string {
  const cleanedSource = normalizeMarkdownTables(text.replace(PAGE_MARKER, ''));
  let rawHtml = extractMathAndRender(cleanedSource);
  rawHtml = rawHtml
    .replace(/<li>\s*\[\s\]\s+/g, '<li class="task-item"><span class="md-check" aria-hidden="true"></span>')
    .replace(/<li>\s*\[[xX]\]\s+/g, '<li class="task-item is-checked"><span class="md-check is-checked" aria-hidden="true">✓</span>');

  return sanitizeHtml(rawHtml, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title'],
      div: ['class'],
      span: ['class'],
      li: ['class'],
      code: ['class'],
      th: ['align', 'colspan', 'rowspan'],
      td: ['align', 'colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https'],
    transformTags: {
      img: (tagName, attribs) => {
        const src = attribs.src || '';
        const next: Record<string, string> = {};
        if (attribs.alt !== undefined) next.alt = attribs.alt;
        if (attribs.title !== undefined) next.title = attribs.title;
        if (documentId && ASSET_PATH_RE.test(src)) {
          next.src = `/api/documents/${documentId}/assets/${src}`;
        }
        return { tagName, attribs: next };
      },
      a: (tagName, attribs) => {
        const href = (attribs.href || '').trim();
        const next: Record<string, string> = {};
        if (attribs.title !== undefined) next.title = attribs.title;
        if (href.startsWith('#')) {
          next.href = href;
        } else if (/^https?:\/\//i.test(href)) {
          next.href = href;
          next.target = '_blank';
          next.rel = 'noopener noreferrer';
        }
        return { tagName, attribs: next };
      },
    },
  });
}
