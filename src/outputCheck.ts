import type { HintTier } from './guidedExamples.js';

export type { HintTier };

export type OutputViolationRule =
  | 'code_block_not_allowed'
  | 'code_lines_exceeded'
  | 'complete_function_detected'
  | 'full_script_detected'
  | 'unclosed_code'
  | 'missing_guiding_question'
  | 'complete_solution'
  | 'repeats_previous_hint'
  | 'missing_code';

export interface OutputJudgeMeta {
  /** 'unavailable' means the judge gave no usable verdict, so only the rule checks applied. */
  status: 'passed' | 'blocked' | 'unavailable' | 'skipped';
  runs: number;
  leaked_span?: string;
  left_for_student?: string;
}

export interface OutputCheckInspection {
  passed: boolean;
  tier: HintTier;
  violations: OutputViolationRule[];
  codeBlockCount: number;
  effectiveCodeLines: number;
  details: string[];
}

export interface OutputCheckMeta {
  passed: boolean;
  retries_used: number;
  sanitized: boolean;
  violations: OutputViolationRule[];
  details?: string[];
  effective_code_lines?: number;
  judge?: OutputJudgeMeta;
  /** The closing question came from the learner assessment because the model left it out. */
  question_added?: boolean;
}

interface CodeSegment {
  kind: 'fenced' | 'unfenced';
  startLine: number;
  endLine: number;
  bodyLines: string[];
  effectiveLines: number;
  inlineSpan?: {
    lineIdx: number;
    startCol: number;
    endCol: number;
  };
  inlineOpenCutCol?: number;
  inlineCloseKeepSuffix?: string;
}

type LineKind = 'blank' | 'prose' | 'strong_code' | 'weak_code';

const MAX_TIER3_CODE_LINES = 10;

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^[ \t]*(`{3,}|~{3,})(?:[ \t]*(?:\[S\d+\]|[.,;!?。，；！？]))*[ \t]*$/;
const INLINE_FENCE_OPEN_RE = /^(.+?)[ \t]*(`{3,}|~{3,})([A-Za-z0-9_+-]*)[ \t]*$/;
const FENCE_LANG_TAG_RE =
  /^(?:python3?|py|javascript|js|typescript|ts|bash|sh|zsh|sql|json|yaml|yml|c|cpp|java|go|rust)\b[ \t]+(.+)$/i;

const MARKDOWN_HEADING_RE = /^[ \t]{0,3}#{2,6}[ \t]+/;
const MARKDOWN_TABLE_RE = /^[ \t]*\|.*\|[ \t]*$/;
const INLINE_LATEX_ONLY_RE = /^[ \t]*\$[^$\n]+\$[ \t]*$/;
const LATEX_MACRO_RE =
  /\\(?:frac|sum|prod|int|times|approx|mathcal|mathbf|mathrm|text|sqrt|leq|geq|neq|alpha|beta|gamma|sigma|theta|cdot|left|right)\b/;

const HAN_RE = /\p{Script=Han}/u;

const PY_IMPORT_RE =
  /^[ \t]*(?:import[ \t]+[A-Za-z_][\w.]*(?:[ \t]+as[ \t]+[A-Za-z_]\w*)?(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*|from[ \t]+[A-Za-z_.][\w.]*[ \t]+import[ \t]+.+)[ \t]*(?:#.*)?$/;
const PY_DEF_RE = /^[ \t]*(?:async[ \t]+)?def[ \t]+[A-Za-z_]\w*[ \t]*\(/;
const PY_CLASS_RE = /^[ \t]*class[ \t]+[A-Za-z_]\w*(?:[ \t]*\([^)]*\))?[ \t]*:/;
const PY_IF_ELIF_RE =
  /^[ \t]*(?:if|elif)[ \t]+(?:not[ \t]+)?[A-Za-z_(][\w.\[\]()]*[ \t]*(?:==|!=|<=|>=|<|>|in\b|is\b|and\b|or\b|\(|\[).*:[ \t]*(?:#.*)?$/;
const PY_FOR_RE =
  /^[ \t]*(?:async[ \t]+)?for[ \t]+[A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)*[ \t]+in[ \t]+.+:[ \t]*(?:#.*)?$/;
const PY_WHILE_RE =
  /^[ \t]*while[ \t]+(?:True|False|[A-Za-z_(][\w.\[\]()]*[ \t]*(?:==|!=|<=|>=|<|>)).*:[ \t]*(?:#.*)?$/;
const PY_WITH_RE =
  /^[ \t]*with[ \t]+(?:[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*[ \t]*\([^)\n]*\)|.+[ \t]+as[ \t]+[A-Za-z_]\w*)[ \t]*:[ \t]*(?:#.*)?$/;
const PY_BLOCK_KW_RE = /^[ \t]*(?:else|try|finally)[ \t]*:[ \t]*(?:#.*)?$/;
const PY_EXCEPT_RE = /^[ \t]*except(?:[ \t]+[A-Za-z_][\w.]*(?:[ \t]+as[ \t]+[A-Za-z_]\w*)?)?[ \t]*:[ \t]*(?:#.*)?$/;
const PY_DECORATOR_RE = /^[ \t]*@[A-Za-z_][\w.]*(?:\([^)]*\))?[ \t]*$/;
const PY_RETURN_YIELD_RE = /^[ \t]*(return|yield|raise)\b(.*)$/;

const JS_FUNCTION_RE =
  /^[ \t]*(?:export[ \t]+(?:default[ \t]+)?)?(?:async[ \t]+)?function[ \t]+[A-Za-z_$][\w$]*(?:[ \t]*<[^>\n]+>)?[ \t]*\(/;
const JS_VAR_ASSIGN_RE =
  /^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+[A-Za-z_$][\w$]*(?:[ \t]*:[ \t]*(?:[^=\n]|=>)+)?[ \t]*=(?!>)/;
const JS_REQUIRE_RE = /\brequire[ \t]*\([ \t]*['"]/;
const JS_CONSOLE_RE = /\bconsole\.(?:log|warn|error|info)[ \t]*\(/;
const JS_THROW_RE = /\bthrow[ \t]+new[ \t]+[A-Za-z_$][\w$]*[ \t]*\(/;
const JS_CLOSE_BRACE_RE = /^[ \t]*\}[ \t]*(?:else\b|catch\b|finally\b|;)?[ \t]*$/;
const JS_EXPORT_OBJ_OPEN_RE = /^[ \t]*export[ \t]+default[ \t]+\{[ \t]*(?:\/\/.*)?$/;
const JS_CLOSE_CALL_BRACE_RE = /^[ \t]*[}\]][ \t]*(?:\)[ \t]*)+[,;]?[ \t]*(?:\/\/.*)?$/;

const ASSIGN_RE = /^[ \t]*([A-Za-z_][\w.\[\]]*)[ \t]*(?:\+=|-=|\*=|\/=|:=|=(?![=>]))[ \t]*(.+)$/;
const METHOD_CALL_STMT_RE =
  /^[ \t]*(?:await[ \t]+)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+[ \t]*\([^;\n]*\)[ \t]*;?[ \t]*(?:#.*|\/\/.*)?$/;
const BUILTIN_CALL_STMT_RE =
  /^[ \t]*(?:print|len|range|sorted|enumerate|zip|assert)[ \t]*\(.+\)[ \t]*;?[ \t]*(?:#.*)?$/;
const CLI_CMD_RE =
  /^[ \t]*(?:\$[ \t]+)?(?:(?:python3?|pip3?|bun|npm|npx|node|tsx|git|docker|curl|conda|uv|pytest)[ \t]+(?:--?[A-Za-z0-9_-]+|[^\s]+\.(?:py|ts|js|mjs|sh|json|yaml|yml)\b|install\b|run\b|test\b|exec\b|clone\b).*|export[ \t]+[A-Za-z_]\w*=\S*|mkdir[ \t]+(?:-p[ \t]+)?\S.*|torchrun[ \t]+(?:--?[A-Za-z0-9_-]+|\S+\.py\b).*|accelerate[ \t]+(?:launch|config|test)\b.*|deepspeed[ \t]+\S.*|chmod[ \t]+(?:\+x|[0-7]{3,4})[ \t]+\S.*|rm[ \t]+-(?:rf|fr|f|r)\b.*)$/;

const WEAK_INDENT_RE = /^[ \t]{2,}\S/;
const WEAK_COMMENT_RE = /^[ \t]*(?:#(?!#)|\/\/).*/;
const WEAK_PLAIN_ASSIGN_RE = /^[ \t]*[A-Za-z_]\w*[ \t]*=(?![=>])[ \t]*(?!=).*$/;
const WEAK_BRACE_RE = /^[ \t]*(?:[\{\}\[\]]|[}\]][ \t]*(?:\)[ \t]*)+;?|\)[ \t]*;?)[ \t]*,?[ \t]*$/;

const CITATION_TOKEN_RE = /\[S\d+\]/g;

function normalizeLanguage(language?: string): 'zh-Hant' | 'en' {
  return language === 'en' ? 'en' : 'zh-Hant';
}

function normalizeNewlines(text: string): string {
  return (typeof text === 'string' ? text : '').replace(/\r\n?/g, '\n');
}

function stripContainerPrefix(line: string): {
  content: string;
  blockquoteCount: number;
  hadListMarker: boolean;
} {
  let content = line;
  let blockquoteCount = 0;
  let hadListMarker = false;

  while (true) {
    const qMatch = content.match(/^[ \t]*>[ \t]?/);
    if (!qMatch) {
      break;
    }
    blockquoteCount += 1;
    content = content.slice(qMatch[0].length);
  }

  const listMatch = content.match(/^[ \t]{0,3}(?:[-*+]|\d+[.)、])[ \t]+/);
  if (listMatch) {
    hadListMarker = true;
    content = content.slice(listMatch[0].length);
  }

  return { content, blockquoteCount, hadListMarker };
}

function stripBlockquotePrefixOnly(line: string): string {
  let content = line;
  while (true) {
    const qMatch = content.match(/^[ \t]*>[ \t]?/);
    if (!qMatch) {
      break;
    }
    content = content.slice(qMatch[0].length);
  }
  return content;
}

function hasJsArrowRhsSyntax(rhs: string): boolean {
  const withoutBackticks = rhs.replace(/`[^`\n]+`/g, ' ').trim();
  if (!withoutBackticks) {
    return false;
  }
  const hasCallOrProp =
    /[A-Za-z_$][\w$]*\.(?!(?:csv|json|py|ts|js|md|txt|ya?ml|png|jpe?g|pt|pth|ckpt|log)\b)[A-Za-z_$][\w$]*(?!\.|[ \t]+[a-z]{2,})|[A-Za-z_$][\w$]*[ \t]*\(/.test(
      withoutBackticks
    );
  if (hasCallOrProp) {
    return true;
  }
  if (/[.?!][ \t]*$/.test(withoutBackticks) && !/;[ \t]*$/.test(withoutBackticks)) {
    return /=>|[;]|^[!(\['"]/.test(withoutBackticks) || /[ \t]+(?:[+\-*/%!=<>]=?|===|!==|\?\?|\|\||&&)[ \t]+/.test(withoutBackticks);
  }
  const noTrailingSentencePunct = withoutBackticks.replace(/[.?!][ \t]*$/, '').trim();
  return /[()\[\];=+*<>!'"]|(?:\s-\s|\d-|-\d|\s\/\s)/.test(noTrailingSentencePunct);
}

function stripTrailingLineCommentOutsideQuotes(text: string): string {
  let quote: '"' | "'" | '`' | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      return text.slice(0, i);
    }
  }
  return text;
}

function scanLineBraces(text: string): { delta: number; unclosedAtEnd: boolean } {
  let delta = 0;
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      break;
    }
    if (ch === '{') {
      delta += 1;
      depth += 1;
    } else if (ch === '}') {
      delta -= 1;
      depth = Math.max(0, depth - 1);
    }
  }
  return { delta, unclosedAtEnd: depth > 0 };
}

function countNetDelims(text: string): { parens: number; braces: number } {
  let parens = 0;
  let braces = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      break;
    }
    if (ch === '(') {
      parens += 1;
    } else if (ch === ')') {
      parens -= 1;
    } else if (ch === '{') {
      braces += 1;
    } else if (ch === '}') {
      braces -= 1;
    }
  }
  return { parens, braces };
}

function stripTrailingObjClosers(text: string): string {
  let s = stripTrailingLineCommentOutsideQuotes(text).trim();
  let { parens, braces } = countNetDelims(s);
  while (s.length > 0) {
    if (s.endsWith(';')) {
      s = s.slice(0, -1).trimEnd();
      continue;
    }
    if (s.endsWith('}') && braces < 0) {
      s = s.slice(0, -1).trimEnd();
      braces += 1;
      continue;
    }
    if (s.endsWith(')') && parens < 0) {
      s = s.slice(0, -1).trimEnd();
      parens += 1;
      continue;
    }
    if (s.endsWith(',')) {
      const beforeComma = s.slice(0, -1).trimEnd();
      if ((beforeComma.endsWith('}') && braces < 0) || (beforeComma.endsWith(')') && parens < 0)) {
        s = beforeComma;
        continue;
      }
    }
    break;
  }
  return s;
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function findTopLevelColonIndex(text: string): number {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === ':' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      return i;
    }
  }
  return -1;
}

function isQuotedLiteral(text: string): boolean {
  const t = text.trim();
  if (t.length < 2) {
    return false;
  }
  const q = t[0];
  if (q !== '"' && q !== "'" && q !== '`') {
    return false;
  }
  for (let i = 1; i < t.length; i += 1) {
    if (t[i] === '\\') {
      i += 1;
      continue;
    }
    if (t[i] === q) {
      return i === t.length - 1;
    }
  }
  return false;
}

function isValidJsPropKey(rawKey: string): boolean {
  const k = rawKey.trim();
  if (!k) {
    return false;
  }
  if (/^[A-Za-z_$][\w$]*$/.test(k) || /^\d+(?:\.\d+)?$/.test(k) || isQuotedLiteral(k)) {
    return true;
  }
  return k.startsWith('[') && k.endsWith(']') && k.length > 2;
}

function isValidJsPropValue(rawVal: string, allowBareOpenBracket = false): boolean {
  const v = rawVal.trim();
  if (!v) {
    return false;
  }
  if (allowBareOpenBracket && (v === '{' || v === '[' || v === '(')) {
    return true;
  }
  if (/^[+\-!~]?[ \t]*(?:[A-Za-z_$][\w$]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(v)) {
    return true;
  }
  if (isQuotedLiteral(v)) {
    return true;
  }
  if (/^(?:new|typeof|void|delete|await)[ \t]+\S/.test(v)) {
    return true;
  }
  if (hasJsArrowRhsSyntax(v)) {
    return true;
  }
  if (/=>|===|!==|==|!=|<=|>=|\?\?|\|\||&&|[+\-*/%<>]/.test(v)) {
    return true;
  }
  if ((v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))) {
    return true;
  }
  return false;
}

function extractTrailingKeyFromPrefix(beforeColon: string): string {
  const braceStarts: number[] = [];
  const lastCommaInBrace: number[] = [];
  let lastTopComma = -1;
  let quote: '"' | "'" | '`' | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < beforeColon.length; i += 1) {
    const ch = beforeColon[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '{') {
      braceStarts.push(i);
      lastCommaInBrace.push(-1);
    } else if (ch === '}' && braceStarts.length > 0) {
      braceStarts.pop();
      lastCommaInBrace.pop();
    } else if (ch === ',') {
      if (braceStarts.length > 0) {
        lastCommaInBrace[lastCommaInBrace.length - 1] = i;
      } else if (parenDepth === 0 && bracketDepth === 0) {
        lastTopComma = i;
      }
    }
  }

  if (braceStarts.length > 0) {
    const innerComma = lastCommaInBrace[lastCommaInBrace.length - 1];
    const cut = Math.max(braceStarts[braceStarts.length - 1], innerComma);
    return beforeColon.slice(cut + 1);
  }
  if (lastTopComma >= 0) {
    return beforeColon.slice(lastTopComma + 1);
  }
  return beforeColon;
}

function isJsCallObjOpen(content: string): boolean {
  const clean = stripTrailingLineCommentOutsideQuotes(content).trim();
  if (!clean.endsWith('{')) {
    return false;
  }
  const callPrefixMatch = clean.match(
    /^(?:(?:export[ \t]+default|return|await)[ \t]+)*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\(/
  );
  if (!callPrefixMatch) {
    return false;
  }
  const firstParenIdx = callPrefixMatch[0].length - 1;
  let parenDepth = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = firstParenIdx; i < clean.length - 1; i += 1) {
    const ch = clean[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) {
        return false;
      }
    }
  }
  if (parenDepth < 1) {
    return false;
  }
  let prevIdx = clean.length - 2;
  while (prevIdx >= 0 && (clean[prevIdx] === ' ' || clean[prevIdx] === '\t')) {
    prevIdx -= 1;
  }
  if (prevIdx < 0) {
    return false;
  }
  const prevCh = clean[prevIdx];
  return prevCh === '(' || prevCh === ',' || (prevCh === '>' && prevIdx > 0 && clean[prevIdx - 1] === '=');
}

function isJsObjectPropertyLine(content: string): boolean {
  const trimmed = stripTrailingLineCommentOutsideQuotes(content).trim();
  if (!trimmed) {
    return false;
  }
  if (/^\.\.\.[A-Za-z_$][\w$.()]*,?$/.test(trimmed)) {
    return true;
  }
  if (/^[A-Za-z_$][\w$]*,$/.test(trimmed)) {
    return true;
  }
  if (/^(?:async[ \t]+)?[A-Za-z_$][\w$]*[ \t]*\([^()\n]*\)[ \t]*\{$/.test(trimmed)) {
    return true;
  }
  const parts = splitTopLevelCommas(trimmed);
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i].trim();
    if (!p) {
      if (i === parts.length - 1 && parts.length > 1) {
        continue;
      }
      return false;
    }
    if (/^\.\.\.[A-Za-z_$][\w$.()]*$/.test(p) || /^[A-Za-z_$][\w$]*$/.test(p)) {
      if (parts.length > 1) {
        continue;
      }
      return false;
    }
    const colonIdx = findTopLevelColonIndex(p);
    if (colonIdx <= 0) {
      return false;
    }
    if (!isValidJsPropKey(p.slice(0, colonIdx)) || !isValidJsPropValue(p.slice(colonIdx + 1), true)) {
      return false;
    }
  }
  return true;
}

function isJsArrowStatement(line: string, inObjectLiteralContext = false): boolean {
  const match = line.match(
    /(^[ \t]*|[=:(,\[?][ \t]*|\b(?:return|async)[ \t]+)(?:<[^>\n]+>[ \t]*)?(\([^()\n]*\)(?:[ \t]*:[ \t]*(?:\{[^}\n]*\}|[A-Za-z_$][\w$<>\[\]|& \t]*))?|[A-Za-z_$][\w$]*)[ \t]*=>[ \t]*(\S.*)$/
  );
  if (!match) {
    return false;
  }
  const delim = match[1];
  const lhs = match[2].trim();
  const rhs = match[3].trim();
  if (rhs.startsWith('{')) {
    return true;
  }
  if (lhs.startsWith('(')) {
    return true;
  }
  if (/(?:[=(,\[?]|\b(?:return|async))[ \t]*$/.test(delim)) {
    return true;
  }
  if (/:[ \t]*$/.test(delim)) {
    const beforeColon = line.slice(0, match.index ?? 0);
    const unclosedBraceInPrefix = scanLineBraces(beforeColon).unclosedAtEnd;
    const closesBraceInRhs = scanLineBraces(rhs).delta < 0;
    const inObjCtx = inObjectLiteralContext || unclosedBraceInPrefix || closesBraceInRhs;

    let hasValidMultiPropPrefix = false;
    if (unclosedBraceInPrefix || closesBraceInRhs) {
      const keyCandidate = extractTrailingKeyFromPrefix(beforeColon);
      if (!isValidJsPropKey(keyCandidate)) {
        return false;
      }
    } else if (beforeColon.includes(',')) {
      const parts = splitTopLevelCommas(beforeColon);
      const lastKey = parts[parts.length - 1];
      const precedingParts = parts.slice(0, -1);
      const precedingValid =
        parts.length >= 2 &&
        isValidJsPropKey(lastKey) &&
        precedingParts.every((part) => {
          const p = part.trim();
          if (inObjectLiteralContext && (/^\.\.\.[A-Za-z_$][\w$.()]*$/.test(p) || /^[A-Za-z_$][\w$]*$/.test(p))) {
            return true;
          }
          const cIdx = findTopLevelColonIndex(p);
          return cIdx > 0 && isValidJsPropKey(p.slice(0, cIdx)) && isValidJsPropValue(p.slice(cIdx + 1), true);
        });
      if (precedingValid) {
        hasValidMultiPropPrefix = true;
      } else if (inObjectLiteralContext) {
        return false;
      }
    } else if (inObjectLiteralContext) {
      if (!isValidJsPropKey(beforeColon)) {
        return false;
      }
    }

    if (inObjCtx || hasValidMultiPropPrefix) {
      const rhsCore = stripTrailingObjClosers(rhs);
      if (!rhsCore) {
        return false;
      }
      const rhsParts = splitTopLevelCommas(rhsCore);
      const firstPart = rhsParts[0].trim();
      if (!firstPart || (!hasJsArrowRhsSyntax(firstPart) && !isValidJsPropValue(firstPart, true))) {
        return false;
      }
      const trailing = rhsParts.slice(1);
      for (let t = 0; t < trailing.length; t += 1) {
        const part = trailing[t].trim();
        if (!part) {
          if (t === trailing.length - 1) {
            continue;
          }
          return false;
        }
        const cIdx = findTopLevelColonIndex(part);
        if (cIdx > 0) {
          if (!isValidJsPropKey(part.slice(0, cIdx)) || !isValidJsPropValue(part.slice(cIdx + 1), true)) {
            return false;
          }
        } else if (closesBraceInRhs && t === trailing.length - 1 && /^[A-Za-z_$][\w$]*$/.test(part)) {
          continue;
        } else {
          return false;
        }
      }
      return true;
    }

    return hasJsArrowRhsSyntax(rhs);
  }
  return hasJsArrowRhsSyntax(rhs);
}

const SQL_STOPWORD_GUARD = '(?!(?:the|a|an|this|that|your|my|our|their|its|any|some|each|every|all)\\b)';
const SQL_IDENT = '[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*';
const SQL_TABLE = `${SQL_STOPWORD_GUARD}${SQL_IDENT}`;
const SQL_COL = `${SQL_IDENT}(?:\\([^)]*\\))?(?:[ \\t]+AS[ \\t]+[A-Za-z_]\\w*)?`;
const SQL_FROM_TARGET = `(?:${SQL_TABLE}(?:[ \\t]+(?:AS[ \\t]+)?[A-Za-z_]\\w*)?[ \\t]*(?:;|$|(?:WHERE|JOIN|INNER|LEFT|RIGHT|FULL|CROSS|GROUP[ \\t]+BY|ORDER[ \\t]+BY|HAVING|LIMIT|OFFSET|UNION)\\b)|\\()`;

const SQL_SELECT_RE = new RegExp(
  `^SELECT[ \\t]+(?:` +
    `\\*(?:[ \\t]+FROM[ \\t]+${SQL_FROM_TARGET}|[ \\t]*;?$)` +
    `|(?:DISTINCT[ \\t]+)?(?:COUNT|SUM|AVG|MIN|MAX)[ \\t]*\\([^)]*\\)(?:[ \\t]*,[ \\t]*${SQL_COL})*(?:[ \\t]+FROM[ \\t]+${SQL_FROM_TARGET}|[ \\t]*;?$)` +
    `|${SQL_IDENT}(?:[ \\t]+AS[ \\t]+[A-Za-z_]\\w*)?(?:[ \\t]*,[ \\t]*${SQL_COL})+[ \\t]*(?:FROM[ \\t]+${SQL_FROM_TARGET}|$)` +
    `|${SQL_IDENT}[ \\t]+FROM[ \\t]+${SQL_FROM_TARGET}` +
  `)`,
  'i'
);

const SQL_DML_DDL_RE = new RegExp(
  `^(?:` +
    `INSERT[ \\t]+INTO[ \\t]+${SQL_TABLE}(?:[ \\t]*\\([^)]*\\))?[ \\t]*(?:VALUES\\b|SELECT\\b|DEFAULT\\b|$)` +
    `|UPDATE[ \\t]+${SQL_TABLE}[ \\t]+SET[ \\t]+${SQL_IDENT}[ \\t]*=` +
    `|DELETE[ \\t]+FROM[ \\t]+${SQL_TABLE}[ \\t]*(?:;|$|(?:WHERE|RETURNING|LIMIT)\\b)` +
    `|CREATE[ \\t]+TABLE[ \\t]+(?:IF[ \\t]+NOT[ \\t]+EXISTS[ \\t]+)?${SQL_TABLE}[ \\t]*(?:\\(|AS\\b|$)` +
    `|ALTER[ \\t]+TABLE[ \\t]+${SQL_TABLE}[ \\t]+(?:ADD|DROP|ALTER|RENAME|MODIFY)\\b` +
    `|(?:INNER|LEFT|RIGHT|FULL|CROSS)[ \\t]+JOIN[ \\t]+${SQL_TABLE}(?:[ \\t]+(?:AS[ \\t]+)?[A-Za-z_]\\w*)?[ \\t]*(?:ON\\b|USING\\b|$)` +
    `|JOIN[ \\t]+${SQL_TABLE}(?:[ \\t]+(?:AS[ \\t]+)?[A-Za-z_]\\w*)?[ \\t]+ON[ \\t]+.+(?:=|\\bUSING\\b)` +
    `|(?:GROUP|ORDER)[ \\t]+BY[ \\t]+(?:${SQL_COL}|\\d+)(?:[ \\t]*,[ \\t]*(?:${SQL_COL}|\\d+))*(?:[ \\t]+(?:ASC|DESC))?(?:[ \\t]+(?:HAVING|ORDER[ \\t]+BY|LIMIT|OFFSET)\\b.*|[ \\t]*;?[ \\t]*$)` +
    `|LIMIT[ \\t]+\\d+(?:[ \\t]+OFFSET[ \\t]+\\d+)?[ \\t]*;?$` +
  `)`,
  'i'
);

const SQL_FROM_RE = new RegExp(`^FROM[ \\t]+${SQL_FROM_TARGET}`, 'i');
const SQL_WHERE_HAVING_RE =
  /^(?:WHERE|HAVING)[ \t]+.+(?:=|!=|<>|<=|>=|<|>|\bIN[ \t]*\(|\bIS[ \t]+(?:NOT[ \t]+)?NULL\b|\bLIKE\b|\bBETWEEN\b)/i;

function isSqlClauseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  return (
    SQL_SELECT_RE.test(trimmed) ||
    SQL_DML_DDL_RE.test(trimmed) ||
    SQL_FROM_RE.test(trimmed) ||
    SQL_WHERE_HAVING_RE.test(trimmed)
  );
}

function stripNonCodeLiteralsAndComments(line: string): string {
  return line
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, ' ')
    .replace(/(?:#|\/\/).*$/, ' ');
}

function countUnescapedDoubleDollars(line: string): number {
  const matches = line.match(/(?:^|[^\\])(?:\\\\)*(\$\$)/g);
  return matches ? matches.length : 0;
}

function hasAssignmentWithCallOrString(line: string): boolean {
  const assignMatch = line.match(ASSIGN_RE);
  if (!assignMatch) {
    return false;
  }
  const rhs = assignMatch[2].replace(/#.*$|\/\/.*$/, '').trim();
  return /[A-Za-z_]\w*\.[A-Za-z_]\w*[ \t]*\(|'[^'\n]*'|"[^"\n]*"/.test(rhs);
}

function hasClearProgrammingCode(bodyLines: string[]): boolean {
  for (const rawLine of bodyLines) {
    const { content } = stripContainerPrefix(rawLine);
    const trimmed = content.trim();
    if (!trimmed) {
      continue;
    }
    if (
      PY_IMPORT_RE.test(content) ||
      PY_DEF_RE.test(content) ||
      PY_CLASS_RE.test(content) ||
      PY_IF_ELIF_RE.test(content) ||
      PY_FOR_RE.test(content) ||
      PY_WHILE_RE.test(content) ||
      PY_WITH_RE.test(content) ||
      PY_BLOCK_KW_RE.test(content) ||
      PY_EXCEPT_RE.test(content) ||
      PY_DECORATOR_RE.test(content) ||
      isStrongReturnOrYield(content) ||
      JS_FUNCTION_RE.test(content) ||
      JS_VAR_ASSIGN_RE.test(content) ||
      JS_REQUIRE_RE.test(content) ||
      JS_CONSOLE_RE.test(content) ||
      JS_THROW_RE.test(content) ||
      BUILTIN_CALL_STMT_RE.test(content) ||
      CLI_CMD_RE.test(content) ||
      (!LATEX_MACRO_RE.test(content) && (METHOD_CALL_STMT_RE.test(content) || hasAssignmentWithCallOrString(content)))
    ) {
      return true;
    }
  }
  return false;
}

function splitStatementsOutsideStrings(text: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote !== null) {
      current += ch;
      if (ch === '\\' && i + 1 < text.length) {
        current += text[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }
    current += ch;
  }
  const trimmed = current.trim();
  if (trimmed) {
    statements.push(trimmed);
  }
  return statements;
}

function unwrapRejectedMathDelimiters(content: string): {
  unwrapped: string;
  hadMathDelimiter: boolean;
} {
  const trimmed = content.trim();
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4 && countUnescapedDoubleDollars(trimmed) === 2) {
    return { unwrapped: trimmed.slice(2, -2).trim(), hadMathDelimiter: true };
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4) {
    return { unwrapped: trimmed.slice(2, -2).trim(), hadMathDelimiter: true };
  }
  if (trimmed.startsWith('$$') && countUnescapedDoubleDollars(trimmed) === 1) {
    return { unwrapped: trimmed.slice(2).trim(), hadMathDelimiter: true };
  }
  if (trimmed.endsWith('$$') && countUnescapedDoubleDollars(trimmed) === 1) {
    return { unwrapped: trimmed.slice(0, -2).trim(), hadMathDelimiter: true };
  }
  if (trimmed.startsWith('\\[') && !/(?:^|[^\\])\\\]/.test(trimmed)) {
    return { unwrapped: trimmed.slice(2).trim(), hadMathDelimiter: true };
  }
  if (trimmed.endsWith('\\]') && !/(?:^|[^\\])\\\[/.test(trimmed)) {
    return { unwrapped: trimmed.slice(0, -2).trim(), hadMathDelimiter: true };
  }
  return { unwrapped: content, hadMathDelimiter: false };
}

function findPairedDisplayMathLines(lines: string[], fencedIndices: Set<number>): Set<number> {
  const mathIndices = new Set<number>();

  for (let i = 0; i < lines.length; i += 1) {
    if (fencedIndices.has(i)) {
      continue;
    }
    const trimmed = lines[i].trim();

    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4 && countUnescapedDoubleDollars(trimmed) === 2) {
      const inner = trimmed.slice(2, -2).trim();
      const innerStmts = splitStatementsOutsideStrings(inner);
      if (!hasClearProgrammingCode(innerStmts.length > 0 ? innerStmts : [inner])) {
        mathIndices.add(i);
      }
      continue;
    }

    if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4) {
      const inner = trimmed.slice(2, -2).trim();
      const innerStmts = splitStatementsOutsideStrings(inner);
      if (!hasClearProgrammingCode(innerStmts.length > 0 ? innerStmts : [inner])) {
        mathIndices.add(i);
      }
      continue;
    }

    if (countUnescapedDoubleDollars(lines[i]) % 2 === 1) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (fencedIndices.has(j)) {
          continue;
        }
        if (countUnescapedDoubleDollars(lines[j]) % 2 === 1) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const enclosed: string[] = [];
        const openTail = lines[i].slice(lines[i].indexOf('$$') + 2).trim();
        if (openTail) enclosed.push(openTail);
        for (let k = i + 1; k < closeIdx; k += 1) {
          if (!fencedIndices.has(k)) {
            enclosed.push(lines[k]);
          }
        }
        const closeHead = lines[closeIdx].slice(0, lines[closeIdx].lastIndexOf('$$')).trim();
        if (closeHead) enclosed.push(closeHead);

        if (!hasClearProgrammingCode(enclosed)) {
          for (let k = i; k <= closeIdx; k += 1) {
            if (!fencedIndices.has(k)) {
              mathIndices.add(k);
            }
          }
        }
        i = closeIdx;
      }
      continue;
    }

    const hasOpenBracket = /(?:^|[^\\])\\\[/.test(lines[i]) && !/(?:^|[^\\])\\\]/.test(lines[i]);
    if (trimmed.startsWith('\\[') || hasOpenBracket) {
      let closeIdx = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (fencedIndices.has(j)) {
          continue;
        }
        if (/(?:^|[^\\])\\\]/.test(lines[j]) && !/(?:^|[^\\])\\\[/.test(lines[j])) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx !== -1) {
        const enclosed: string[] = [];
        const openTail = lines[i].slice(lines[i].indexOf('\\[') + 2).trim();
        if (openTail) enclosed.push(openTail);
        for (let k = i + 1; k < closeIdx; k += 1) {
          if (!fencedIndices.has(k)) {
            enclosed.push(lines[k]);
          }
        }
        const closeHead = lines[closeIdx].slice(0, lines[closeIdx].lastIndexOf('\\]')).trim();
        if (closeHead) enclosed.push(closeHead);

        if (!hasClearProgrammingCode(enclosed)) {
          for (let k = i; k <= closeIdx; k += 1) {
            if (!fencedIndices.has(k)) {
              mathIndices.add(k);
            }
          }
        }
        i = closeIdx;
      }
    }
  }

  return mathIndices;
}

function hasProgrammingConstructInRhs(rhs: string): boolean {
  const clean = rhs.replace(/#.*$|\/\/.*$/, '').trim();
  if (!clean) {
    return false;
  }
  return (
    /[A-Za-z_]\w*[ \t]*\(/.test(clean) ||
    /[A-Za-z_\])][ \t]*\[/.test(clean) ||
    /['"]/.test(clean) ||
    /[A-Za-z_]\w*\.[A-Za-z_]\w*/.test(clean) ||
    /[{}\[\]]/.test(clean) ||
    /;[ \t]*$/.test(clean) ||
    /==|!=|<=|>=|=>/.test(clean)
  );
}

function isStrongReturnOrYield(line: string): boolean {
  const match = line.match(PY_RETURN_YIELD_RE);
  if (!match) {
    return false;
  }
  const kw = match[1];
  const rest = match[2].replace(/#.*$/, '').trim();
  if (!rest) {
    return kw === 'return' || kw === 'yield';
  }
  if (/^(?:Return|Yield|Raise)$/.test(kw) && /^[a-z]+(?:[ \t]+[a-z]+){2,}/.test(line.trim())) {
    return false;
  }
  if (/[.?!][ \t]*$/.test(rest) && !/[()\[\]{}'"]|\.[A-Za-z_]/.test(rest)) {
    return false;
  }
  return (
    /^(?:None|True|False|\d+(?:\.\d+)?)$/.test(rest) ||
    /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\(|\[)|['"{}\[\]=+\-*/<>!]/.test(rest) ||
    /^[A-Za-z_]\w*$/.test(rest)
  );
}

function classifyNonFencedLine(
  line: string,
  isMathLine: boolean,
  inObjectLiteralContext = false
): LineKind {
  if (!line.trim()) {
    return 'blank';
  }
  if (isMathLine) {
    return 'prose';
  }

  const { content: rawContent } = stripContainerPrefix(line);
  if (!rawContent.trim()) {
    return 'blank';
  }

  const { unwrapped: content, hadMathDelimiter } = unwrapRejectedMathDelimiters(rawContent);
  if (hadMathDelimiter) {
    if (!content) {
      return 'prose';
    }
    if (content.includes(';')) {
      const stmts = splitStatementsOutsideStrings(content);
      if (
        stmts.length >= 2 &&
        (hasClearProgrammingCode(stmts) || stmts.some((s) => isSqlClauseLine(s) || isJsArrowStatement(s)))
      ) {
        return 'strong_code';
      }
    }
  }

  if (
    MARKDOWN_HEADING_RE.test(content) ||
    MARKDOWN_TABLE_RE.test(content) ||
    INLINE_LATEX_ONLY_RE.test(content) ||
    LATEX_MACRO_RE.test(content)
  ) {
    return 'prose';
  }

  const strippedForProse = stripNonCodeLiteralsAndComments(content);
  if (HAN_RE.test(strippedForProse)) {
    return 'prose';
  }

  if (/`[^`\n]+`/.test(content)) {
    const withoutBackticks = content.replace(/`[^`\n]+`/g, ' ').trim();
    if (
      withoutBackticks.length > 0 &&
      !/\b(?:import|from|def|class|function|const|let|var|return|yield|require)\b/.test(withoutBackticks) &&
      !/[={};]/.test(withoutBackticks.replace(/=>/g, ' ')) &&
      !isJsArrowStatement(content, inObjectLiteralContext) &&
      (/[.,?!:;][ \t]*$/.test(withoutBackticks) ||
        /^[A-Z][a-z]+(?:\s+[A-Za-z]+)+/.test(withoutBackticks) ||
        /=>/.test(withoutBackticks))
    ) {
      return 'prose';
    }
  }

  if (
    PY_IMPORT_RE.test(content) ||
    PY_DEF_RE.test(content) ||
    PY_CLASS_RE.test(content) ||
    PY_IF_ELIF_RE.test(content) ||
    PY_FOR_RE.test(content) ||
    PY_WHILE_RE.test(content) ||
    PY_WITH_RE.test(content) ||
    PY_BLOCK_KW_RE.test(content) ||
    PY_EXCEPT_RE.test(content) ||
    PY_DECORATOR_RE.test(content) ||
    isStrongReturnOrYield(content) ||
    JS_FUNCTION_RE.test(content) ||
    JS_VAR_ASSIGN_RE.test(content) ||
    isJsArrowStatement(content, inObjectLiteralContext) ||
    isJsCallObjOpen(content) ||
    JS_EXPORT_OBJ_OPEN_RE.test(content) ||
    (inObjectLiteralContext && JS_CLOSE_CALL_BRACE_RE.test(content)) ||
    JS_REQUIRE_RE.test(content) ||
    JS_CONSOLE_RE.test(content) ||
    JS_THROW_RE.test(content) ||
    JS_CLOSE_BRACE_RE.test(content) ||
    METHOD_CALL_STMT_RE.test(content) ||
    BUILTIN_CALL_STMT_RE.test(content) ||
    CLI_CMD_RE.test(content) ||
    isSqlClauseLine(content)
  ) {
    return 'strong_code';
  }

  const contentWithoutInlineLatex = content.replace(/\$[^$\n]+\$/g, ' math ');
  const assignMatch = contentWithoutInlineLatex.match(ASSIGN_RE);
  if (assignMatch && hasProgrammingConstructInRhs(assignMatch[2])) {
    return 'strong_code';
  }

  if (
    WEAK_INDENT_RE.test(content) ||
    WEAK_COMMENT_RE.test(content) ||
    WEAK_PLAIN_ASSIGN_RE.test(contentWithoutInlineLatex) ||
    WEAK_BRACE_RE.test(content) ||
    (inObjectLiteralContext && isJsObjectPropertyLine(content))
  ) {
    return 'weak_code';
  }

  return 'prose';
}

function detectSingleLineFencedCodes(line: string): Array<{
  codeBody: string;
  startCol: number;
  endCol: number;
}> {
  const results: Array<{ codeBody: string; startCol: number; endCol: number }> = [];
  const spanRe = /(`{3,}|~{3,})([^\n]+?)\1/g;
  let match: RegExpExecArray | null;
  while ((match = spanRe.exec(line)) !== null) {
    const marker = match[1];
    const inner = match[2].trim();
    if (!inner || inner.includes(marker)) {
      continue;
    }

    const langMatch = inner.match(FENCE_LANG_TAG_RE);
    if (langMatch) {
      results.push({
        codeBody: langMatch[1].trim(),
        startCol: match.index,
        endCol: match.index + match[0].length,
      });
      continue;
    }

    if (/\s/.test(inner)) {
      const hasCodeSyntax =
        classifyNonFencedLine(inner, false) === 'strong_code' ||
        /[;{}]|\b(?:def|class|function|import|from|return|const|let|var)\b|=>|[A-Za-z_]\w*\([^)]*\)/.test(inner);
      if (hasCodeSyntax) {
        results.push({
          codeBody: inner,
          startCol: match.index,
          endCol: match.index + match[0].length,
        });
      }
    }
  }
  return results;
}

function extractCodeSegments(answer: string): {
  segments: CodeSegment[];
  normalizedLines: string[];
} {
  const normalized = normalizeNewlines(answer);
  const lines = normalized.split('\n');
  const segments: CodeSegment[] = [];
  const fencedIndices = new Set<number>();

  // Pass 1: Fenced code blocks (blockquote/list/indented/inline-opened/single-line + CommonMark)
  let openFence: {
    char: '`' | '~';
    len: number;
    startLine: number;
    hadBlockquote: boolean;
    inlineOpenCutCol?: number;
  } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (openFence === null) {
      let scanLine = line;
      const singleLineFences = detectSingleLineFencedCodes(line);
      if (singleLineFences.length > 0) {
        for (const singleLineFence of singleLineFences) {
          const bodyLines = [singleLineFence.codeBody];
          segments.push({
            kind: 'fenced',
            startLine: i,
            endLine: i,
            bodyLines,
            effectiveLines: bodyLines.filter((l) => l.trim().length > 0).length,
            inlineSpan: {
              lineIdx: i,
              startCol: singleLineFence.startCol,
              endCol: singleLineFence.endCol,
            },
          });
          scanLine =
            scanLine.slice(0, singleLineFence.startCol) +
            ' '.repeat(singleLineFence.endCol - singleLineFence.startCol) +
            scanLine.slice(singleLineFence.endCol);
        }
        fencedIndices.add(i);
        if (!/(`{3,}|~{3,})/.test(scanLine)) {
          continue;
        }
      }

      const { content: stripped, blockquoteCount } = stripContainerPrefix(scanLine);
      const openMatch = stripped.match(FENCE_OPEN_RE);
      if (openMatch) {
        const marker = openMatch[1];
        const char = marker[0] as '`' | '~';
        const info = openMatch[2] ?? '';
        if (char === '`' && info.includes('`')) {
          continue;
        }
        openFence = {
          char,
          len: marker.length,
          startLine: i,
          hadBlockquote: blockquoteCount > 0,
        };
        continue;
      }

      const inlineOpenMatch = scanLine.match(INLINE_FENCE_OPEN_RE);
      if (inlineOpenMatch) {
        const prefix = inlineOpenMatch[1];
        const marker = inlineOpenMatch[2];
        const char = marker[0] as '`' | '~';
        const info = inlineOpenMatch[3] ?? '';
        const prefixWithoutClosedTriple = prefix.replace(/`{3,}[^\n`]+`{3,}|~{3,}[^\n~]+~{3,}/g, ' ');
        const prefixBackticks = (prefixWithoutClosedTriple.match(/`/g) ?? []).length;
        if (
          !(char === '`' && (prefixBackticks % 2 === 1 || prefixWithoutClosedTriple.includes('```'))) &&
          !(char === '~' && prefixWithoutClosedTriple.includes('~~~')) &&
          (info.length > 0 || /[:：,，(（\[【\-—][ \t]*$/.test(prefix))
        ) {
          const cutCol = prefix.length;
          openFence = {
            char,
            len: marker.length,
            startLine: i,
            hadBlockquote: blockquoteCount > 0,
            inlineOpenCutCol: cutCol,
          };
        }
      }
    } else {
      const { content: stripped } = stripContainerPrefix(line);
      const closeMatch = stripped.match(FENCE_CLOSE_RE);
      if (closeMatch) {
        const marker = closeMatch[1];
        if (marker[0] === openFence.char && marker.length >= openFence.len) {
          const rawBodyLines = lines.slice(openFence.startLine + 1, i);
          const bodyLines = openFence.hadBlockquote
            ? rawBodyLines.map((l) => stripBlockquotePrefixOnly(l))
            : rawBodyLines;
          const effectiveLines = bodyLines.filter((l) => l.trim().length > 0).length;
          const markerIdx = line.indexOf(marker);
          const trailingSuffix = markerIdx >= 0 ? line.slice(markerIdx + marker.length).trim() : '';
          segments.push({
            kind: 'fenced',
            startLine: openFence.startLine,
            endLine: i,
            bodyLines,
            effectiveLines,
            ...(openFence.inlineOpenCutCol !== undefined
              ? { inlineOpenCutCol: openFence.inlineOpenCutCol }
              : {}),
            ...(trailingSuffix ? { inlineCloseKeepSuffix: trailingSuffix } : {}),
          });
          for (let k = openFence.startLine; k <= i; k += 1) {
            fencedIndices.add(k);
          }
          openFence = null;
        }
      }
    }
  }

  if (openFence !== null) {
    const rawBodyLines = lines.slice(openFence.startLine + 1);
    const bodyLines = openFence.hadBlockquote
      ? rawBodyLines.map((l) => stripBlockquotePrefixOnly(l))
      : rawBodyLines;
    const effectiveLines = bodyLines.filter((l) => l.trim().length > 0).length;
    segments.push({
      kind: 'fenced',
      startLine: openFence.startLine,
      endLine: lines.length - 1,
      bodyLines,
      effectiveLines,
      ...(openFence.inlineOpenCutCol !== undefined
        ? { inlineOpenCutCol: openFence.inlineOpenCutCol }
        : {}),
    });
    for (let k = openFence.startLine; k < lines.length; k += 1) {
      fencedIndices.add(k);
    }
  }

  // Pass 2: Shield paired display math and detect un-fenced code blocks
  const mathIndices = findPairedDisplayMathLines(lines, fencedIndices);
  const lineKinds: LineKind[] = lines.map((line, idx) => {
    if (fencedIndices.has(idx)) {
      return 'prose';
    }
    return classifyNonFencedLine(line, mathIndices.has(idx));
  });

  let idx = 0;
  while (idx < lines.length) {
    if (fencedIndices.has(idx) || (lineKinds[idx] !== 'strong_code' && lineKinds[idx] !== 'weak_code')) {
      idx += 1;
      continue;
    }

    const startLine = idx;
    let endLine = idx;
    let strongCount = lineKinds[idx] === 'strong_code' ? 1 : 0;
    idx += 1;

    while (idx < lines.length) {
      if (fencedIndices.has(idx)) {
        break;
      }
      const kind = lineKinds[idx];
      if (kind === 'strong_code' || kind === 'weak_code') {
        if (kind === 'strong_code') {
          strongCount += 1;
        }
        endLine = idx;
        idx += 1;
        continue;
      }
      if (
        kind === 'blank' &&
        idx + 1 < lines.length &&
        !fencedIndices.has(idx + 1) &&
        (lineKinds[idx + 1] === 'strong_code' || lineKinds[idx + 1] === 'weak_code')
      ) {
        idx += 1;
        continue;
      }
      if (
        kind === 'blank' &&
        idx + 2 < lines.length &&
        lineKinds[idx + 1] === 'blank' &&
        !fencedIndices.has(idx + 1) &&
        !fencedIndices.has(idx + 2) &&
        lineKinds[idx + 2] === 'strong_code'
      ) {
        idx += 2;
        continue;
      }
      break;
    }

    const rawBodyLines = lines.slice(startLine, endLine + 1);
    const bodyLines = rawBodyLines.map((l) => stripContainerPrefix(l).content);
    const effectiveLines = bodyLines.filter((l) => l.trim().length > 0).length;
    if (effectiveLines === 1 && strongCount === 1 && startLine === endLine && !mathIndices.has(startLine)) {
      const { unwrapped, hadMathDelimiter } = unwrapRejectedMathDelimiters(bodyLines[0]);
      if (hadMathDelimiter) {
        const splitStmts = splitStatementsOutsideStrings(unwrapped);
        if (splitStmts.length >= 2 || hasCompleteFunction([unwrapped])) {
          segments.push({
            kind: 'unfenced',
            startLine,
            endLine,
            bodyLines: splitStmts.length >= 2 ? splitStmts : [unwrapped],
            effectiveLines: Math.max(1, splitStmts.length),
          });
          continue;
        }
      }
    }
    if (
      (effectiveLines >= 2 && strongCount >= 1) ||
      (effectiveLines === 1 && strongCount === 1 && hasCompleteFunction(bodyLines))
    ) {
      segments.push({
        kind: 'unfenced',
        startLine,
        endLine,
        bodyLines,
        effectiveLines,
      });
    }
  }

  segments.sort((a, b) => a.startLine - b.startLine);
  return { segments, normalizedLines: lines };
}

function isPlaceholderComment(text: string): boolean {
  return /(?:#|\/\/)\s*(?:\.{3}|todo\b|fixme\b|placeholder)/i.test(text) || /\/\*\s*(?:\.{3}|todo\b|fixme\b)/i.test(text);
}

function isPlaceholderStatement(stmt: string): boolean {
  const s = stmt.trim().replace(/;$/, '').trim();
  if (!s) {
    return true;
  }
  return (
    s === '...' ||
    s === 'pass' ||
    /^raise[ \t]+NotImplementedError\b/.test(s) ||
    /^throw[ \t]+new[ \t]+Error\([ \t]*['"](?:todo|not[ \t]*implemented)/i.test(s)
  );
}

function isTrivialReturnExpr(expr: string): boolean {
  const e = expr.trim().replace(/;$/, '').trim();
  return e === '' || e === 'None' || e === 'null' || e === 'undefined' || e === '...';
}

function analyzePythonBodyLines(bodyLines: string[]): boolean {
  let hasReturn = false;
  let allReturnsTrivial = true;
  let hasPlaceholder = false;
  let nonPlaceholderNonReturnCount = 0;
  let nonPlaceholderExecCount = 0;

  for (const rawLine of bodyLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.startsWith('#')) {
      if (isPlaceholderComment(trimmed)) {
        hasPlaceholder = true;
      }
      continue;
    }

    const withoutComment = trimmed.replace(/#.*$/, '').trim();
    if (isPlaceholderComment(trimmed)) {
      hasPlaceholder = true;
    }
    if (isPlaceholderStatement(withoutComment)) {
      hasPlaceholder = true;
      continue;
    }

    const retMatch = withoutComment.match(/^(?:return|yield)(?:\b(.*)$|$)/);
    if (retMatch) {
      hasReturn = true;
      if (!isTrivialReturnExpr(retMatch[1] ?? '')) {
        allReturnsTrivial = false;
      }
      nonPlaceholderExecCount += 1;
      continue;
    }

    nonPlaceholderNonReturnCount += 1;
    nonPlaceholderExecCount += 1;
  }

  if (hasReturn && nonPlaceholderNonReturnCount >= 1) {
    return true;
  }
  if (hasReturn && !hasPlaceholder && !allReturnsTrivial) {
    return true;
  }
  if (nonPlaceholderExecCount >= 3) {
    return true;
  }
  return false;
}

function measureIndent(ws: string): number {
  let width = 0;
  for (const ch of ws) {
    width += ch === '\t' ? 8 - (width % 8) : 1;
  }
  return width;
}

function hasCompletePythonFunction(bodyLines: string[]): boolean {
  for (let i = 0; i < bodyLines.length; i += 1) {
    const defMatch = bodyLines[i].match(/^([ \t]*)(?:async[ \t]+)?def[ \t]+[A-Za-z_]\w*[ \t]*\((.*)$/);
    if (!defMatch) {
      continue;
    }
    const baseIndent = measureIndent(defMatch[1]);
    let sigLineIdx = i;

    while (sigLineIdx < bodyLines.length) {
      const candidate = bodyLines[sigLineIdx].replace(/#.*$/, '');
      const arrowColonMatch = candidate.match(/\)[ \t]*->[^:\n]+:/);
      const simpleColonMatch = candidate.match(/\)[ \t]*:/);
      if (arrowColonMatch || simpleColonMatch) {
        const afterColon = arrowColonMatch
          ? candidate.slice((arrowColonMatch.index ?? 0) + arrowColonMatch[0].length).trim()
          : candidate.slice((simpleColonMatch?.index ?? 0) + (simpleColonMatch?.[0].length ?? 0)).trim();
        if (afterColon.length > 0 && analyzePythonBodyLines(splitStatementsOutsideStrings(afterColon))) {
          return true;
        }
        break;
      }
      sigLineIdx += 1;
    }

    const fnBody: string[] = [];
    for (let j = sigLineIdx + 1; j < bodyLines.length; j += 1) {
      const line = bodyLines[j];
      if (!line.trim()) {
        fnBody.push(line);
        continue;
      }
      const indentMatch = line.match(/^([ \t]*)/);
      const indent = indentMatch ? measureIndent(indentMatch[1]) : 0;
      if (indent <= baseIndent) {
        break;
      }
      fnBody.push(line);
    }

    if (analyzePythonBodyLines(fnBody)) {
      return true;
    }
  }
  return false;
}

function analyzeJsBlockText(blockText: string): boolean {
  const lines = blockText.split('\n');
  let hasPlaceholder = false;
  let hasReturn = false;
  let allReturnsTrivial = true;
  let nonPlaceholderNonReturnCount = 0;
  let nonPlaceholderExecCount = 0;

  for (const rawLine of lines) {
    if (isPlaceholderComment(rawLine)) {
      hasPlaceholder = true;
    }
  }

  const withoutBlockComments = blockText.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const statements = withoutBlockComments
    .split(/\n|;/)
    .map((s) => s.replace(/\/\/.*$/, '').trim())
    .filter((s) => s.length > 0);

  for (const stmt of statements) {
    if (isPlaceholderStatement(stmt)) {
      hasPlaceholder = true;
      continue;
    }
    const retMatch = stmt.match(/^return\b(.*)$/);
    if (retMatch) {
      hasReturn = true;
      if (!isTrivialReturnExpr(retMatch[1] ?? '')) {
        allReturnsTrivial = false;
      }
      nonPlaceholderExecCount += 1;
      continue;
    }
    nonPlaceholderNonReturnCount += 1;
    nonPlaceholderExecCount += 1;
  }

  if (hasReturn && nonPlaceholderNonReturnCount >= 1) {
    return true;
  }
  if (hasReturn && !hasPlaceholder && !allReturnsTrivial) {
    return true;
  }
  if (nonPlaceholderExecCount >= 2 && !hasPlaceholder) {
    return true;
  }
  if (nonPlaceholderExecCount >= 3) {
    return true;
  }
  return false;
}

function findMatchingBraceEnd(text: string, openBraceIdx: number): number {
  let depth = 1;
  let cursor = openBraceIdx + 1;
  while (cursor < text.length && depth > 0) {
    const ch = text[cursor];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      cursor += 1;
      while (cursor < text.length) {
        if (text[cursor] === '\\') {
          cursor += 2;
          continue;
        }
        if (text[cursor] === quote) {
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      continue;
    }
    if (ch === '/' && text[cursor + 1] === '/') {
      cursor += 2;
      while (cursor < text.length && text[cursor] !== '\n') {
        cursor += 1;
      }
      continue;
    }
    if (ch === '/' && text[cursor + 1] === '*') {
      cursor += 2;
      while (cursor < text.length && !(text[cursor] === '*' && text[cursor + 1] === '/')) {
        cursor += 1;
      }
      cursor += 2;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
    }
    cursor += 1;
  }
  return depth === 0 ? cursor - 1 : text.length;
}

function isPlaceholderObjectBody(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed || trimmed === '...') {
    return true;
  }
  if (isPlaceholderComment(trimmed)) {
    const stripped = trimmed
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/.*$/gm, ' ')
      .trim();
    if (!stripped || stripped === '...') {
      return true;
    }
  }
  return false;
}

function isPlaceholderConciseExpr(rawExpr: string): boolean {
  const trimmed = rawExpr.trim();
  const objMatch = trimmed.match(/^\([ \t]*\{([\s\S]*)\}[ \t]*\)(?:[ \t]*\/\/[^\n]*)?$/);
  if (objMatch) {
    return isPlaceholderObjectBody(objMatch[1]);
  }
  const withoutTrailingComment = trimmed.replace(/[ \t]+\/\/[^\n]*$/, '').trim();
  const expr = withoutTrailingComment || trimmed;
  if (isTrivialReturnExpr(expr) || isPlaceholderStatement(expr)) {
    return true;
  }
  if (/^\/\*[\s\S]*\*\/$/.test(expr) && isPlaceholderComment(expr)) {
    return true;
  }
  return false;
}

const TS_FN_RETURN_TYPE_RE =
  '(?::[ \\t]*(?:\\{(?:[^{}\\n]|\\{[^{}\\n]*\\})*\\}|<(?:[^<>\\n]|<[^<>\\n]*>)*>|[^{<\\n])+)?';
const TS_ARROW_RETURN_TYPE_RE =
  '(?::[ \\t]*(?:\\{(?:[^{}\\n]|\\{[^{}\\n]*\\})*\\}|<(?:[^<>\\n]|<[^<>\\n]*>)*>|[^{<=\\n])+)?';

const CONCISE_ARROW_RE = new RegExp(
  `^[ \\t]*(?:export[ \\t]+)?(?:const|let|var)[ \\t]+[A-Za-z_$][\\w$]*[ \\t]*(?::(?:[^=\\n]|=>)+)?=(?!>)[ \\t]*(?:async[ \\t]+)?(?:<[^>\\n]+>[ \\t]*)?(?:\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)|[A-Za-z_$][\\w$]*)[ \\t]*${TS_ARROW_RETURN_TYPE_RE}=>[ \\t]*(?!\\{)([^;\\n]+);?[ \\t]*(?:\\/\\/.*)?$`
);

const MULTILINE_PAREN_OBJ_ARROW_RE = new RegExp(
  `(?:^|\\n)[ \\t]*(?:export[ \\t]+)?(?:const|let|var)[ \\t]+[A-Za-z_$][\\w$]*[ \\t]*(?::(?:[^=\\n]|=>)+)?=(?!>)[ \\t]*(?:async[ \\t]+)?(?:<[^>\\n]+>[ \\t]*)?(?:\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)|[A-Za-z_$][\\w$]*)[ \\t]*${TS_ARROW_RETURN_TYPE_RE}=>[ \\t]*\\([ \\t]*\\{`,
  'g'
);

const JS_FN_START_RE = new RegExp(
  `(?:^|\\n)[ \\t]*(?:(?:export[ \\t]+(?:default[ \\t]+)?)?(?:async[ \\t]+)?function[ \\t]+[A-Za-z_$][\\w$]*(?:[ \\t]*<[^>\\n]+>)?[ \\t]*\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)[ \\t]*${TS_FN_RETURN_TYPE_RE}[ \\t]*\\{|(?:export[ \\t]+)?(?:const|let|var)[ \\t]+[A-Za-z_$][\\w$]*[ \\t]*(?::(?:[^=\\n]|=>)+)?=(?!>)[ \\t]*(?:async[ \\t]+)?(?:<[^>\\n]+>[ \\t]*)?(?:\\((?:[^()\\n]|\\([^()\\n]*\\))*\\)|[A-Za-z_$][\\w$]*)[ \\t]*${TS_ARROW_RETURN_TYPE_RE}=>[ \\t]*\\{)`,
  'g'
);

function hasCompleteJsFunction(bodyLines: string[]): boolean {
  const joined = bodyLines.join('\n');

  // Check concise single-expression arrow functions (including => ({ ... }))
  for (const line of bodyLines) {
    const conciseArrow = line.match(CONCISE_ARROW_RE);
    if (conciseArrow) {
      const expr = conciseArrow[1].trim();
      if (/^\([ \t]*\{$/.test(expr)) {
        continue;
      }
      if (!isPlaceholderConciseExpr(expr)) {
        return true;
      }
    }
  }

  let objArrowMatch: RegExpExecArray | null;
  MULTILINE_PAREN_OBJ_ARROW_RE.lastIndex = 0;
  while ((objArrowMatch = MULTILINE_PAREN_OBJ_ARROW_RE.exec(joined)) !== null) {
    const openBraceIdx = objArrowMatch.index + objArrowMatch[0].length - 1;
    const blockEnd = findMatchingBraceEnd(joined, openBraceIdx);
    const innerText = joined.slice(openBraceIdx + 1, blockEnd);
    if (!isPlaceholderObjectBody(innerText)) {
      return true;
    }
  }

  let match: RegExpExecArray | null;
  JS_FN_START_RE.lastIndex = 0;
  while ((match = JS_FN_START_RE.exec(joined)) !== null) {
    const openBraceIdx = match.index + match[0].length - 1;
    const blockEnd = findMatchingBraceEnd(joined, openBraceIdx);
    const innerText = joined.slice(openBraceIdx + 1, blockEnd);
    if (analyzeJsBlockText(innerText)) {
      return true;
    }
  }

  return false;
}

function hasCompleteFunction(bodyLines: string[]): boolean {
  return hasCompletePythonFunction(bodyLines) || hasCompleteJsFunction(bodyLines);
}

function hasNonPlaceholderLoop(codeText: string): boolean {
  const lines = codeText.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const loopMatch = lines[i].match(
      /^([ \t]*)(?:(?:async[ \t]+)?for[ \t]+[A-Za-z_]\w*(?:[ \t]*,[ \t]*[A-Za-z_]\w*)*[ \t]+in[ \t]+.+:|while[ \t]+(?:True|False|[A-Za-z_(][\w.\[\]()]*[ \t]*(?:==|!=|<=|>=|<|>)).*:)[ \t]*(?:#.*)?$/
    );
    if (!loopMatch) {
      continue;
    }
    const baseIndent = measureIndent(loopMatch[1]);
    const loopBody: string[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (!line.trim()) {
        continue;
      }
      const indentMatch = line.match(/^([ \t]*)/);
      const indent = indentMatch ? measureIndent(indentMatch[1]) : 0;
      if (indent <= baseIndent) {
        break;
      }
      loopBody.push(line);
    }

    let hasPlaceholder = false;
    let nonPlaceholderCount = 0;
    for (const rawLine of loopBody) {
      const trimmed = rawLine.trim();
      if (trimmed.startsWith('#')) {
        if (isPlaceholderComment(trimmed)) {
          hasPlaceholder = true;
        }
        continue;
      }
      if (isPlaceholderComment(trimmed)) {
        hasPlaceholder = true;
      }
      const withoutComment = trimmed.replace(/#.*$/, '').trim();
      if (isPlaceholderStatement(withoutComment)) {
        hasPlaceholder = true;
        continue;
      }
      nonPlaceholderCount += 1;
    }

    if (nonPlaceholderCount >= 2 || (nonPlaceholderCount >= 1 && !hasPlaceholder)) {
      return true;
    }
  }
  return false;
}

function hasFullScript(allCodeText: string, effectiveCodeLines: number): boolean {
  if (!allCodeText.trim()) {
    return false;
  }

  const hasImport =
    /(?:^|\n)[ \t]*(?:import[ \t]+[A-Za-z_]|from[ \t]+[A-Za-z_.][\w.]*[ \t]+import[ \t]+|(?:import[ \t]+.+[ \t]+from[ \t]+|(?:const|let|var)[ \t]+.+=[ \t]*require[ \t]*\()['"])/m.test(
      allCodeText
    );

  const hasMainGuard = /if[ \t]+__name__[ \t]*==[ \t]*['"]__main__['"][ \t]*:/.test(allCodeText);
  const hasLoop = hasNonPlaceholderLoop(allCodeText);

  const hasTrainingOrMainFlow =
    hasMainGuard ||
    hasLoop ||
    /\.fit[ \t]*\(/.test(allCodeText) ||
    /trainer\.train[ \t]*\(/.test(allCodeText) ||
    (/loss\.backward[ \t]*\(/.test(allCodeText) && /optimizer\.step[ \t]*\(/.test(allCodeText)) ||
    (/optimizer\.zero_grad[ \t]*\(/.test(allCodeText) && /optimizer\.step[ \t]*\(/.test(allCodeText)) ||
    /(?:app|server)\.listen[ \t]*\(/.test(allCodeText) ||
    /createServer[ \t]*\(/.test(allCodeText) ||
    (/\b(?:read_csv|DataLoader|Dataset|torch\.load)\b/.test(allCodeText) &&
      /(?:\.fit|\.predict|\btrain\b|model\s*\()/.test(allCodeText) &&
      /\b(?:to_csv|json\.dump|torch\.save|make_submission)\b/.test(allCodeText));

  if (hasImport && hasTrainingOrMainFlow) {
    return true;
  }
  if (hasMainGuard && effectiveCodeLines >= 5) {
    return true;
  }
  return false;
}

export function inspectGuidedOutput(
  answer: string,
  tier: HintTier,
  language?: 'zh-Hant' | 'en'
): OutputCheckInspection {
  const lang = normalizeLanguage(language);
  const { segments } = extractCodeSegments(answer);
  const codeBlockCount = segments.length;
  const effectiveCodeLines = segments.reduce((sum, seg) => sum + seg.effectiveLines, 0);

  const violations: OutputViolationRule[] = [];
  const details: string[] = [];

  if (tier === 1 || tier === 2) {
    if (codeBlockCount > 0) {
      violations.push('code_block_not_allowed');
      details.push(
        lang === 'en'
          ? `Tier ${tier} forbids code blocks (found ${codeBlockCount} block(s), ${effectiveCodeLines} line(s)).`
          : `Tier ${tier} 禁止出現程式碼區塊（偵測到 ${codeBlockCount} 段共 ${effectiveCodeLines} 行）。`
      );
    }
  } else {
    if (effectiveCodeLines > MAX_TIER3_CODE_LINES) {
      violations.push('code_lines_exceeded');
      details.push(
        lang === 'en'
          ? `Tier 3 allows at most ${MAX_TIER3_CODE_LINES} effective code lines (found ${effectiveCodeLines}).`
          : `Tier 3 最多允許 ${MAX_TIER3_CODE_LINES} 行有效程式碼（目前 ${effectiveCodeLines} 行）。`
      );
    }

    if (segments.some((seg) => hasCompleteFunction(seg.bodyLines))) {
      violations.push('complete_function_detected');
      details.push(
        lang === 'en'
          ? 'Tier 3 forbids complete function implementations; keep only a minimal skeleton with placeholders.'
          : 'Tier 3 禁止提供完整函式實作，僅能保留含佔位符的關鍵骨架。'
      );
    }

    const allCodeText = segments.map((seg) => seg.bodyLines.join('\n')).join('\n');
    if (hasFullScript(allCodeText, effectiveCodeLines)) {
      violations.push('full_script_detected');
      details.push(
        lang === 'en'
          ? 'Tier 3 forbids full runnable scripts combining imports with training/main loops.'
          : 'Tier 3 禁止提供包含 import 與完整訓練／主流程的整支腳本。'
      );
    }
  }

  return {
    passed: violations.length === 0,
    tier,
    violations,
    codeBlockCount,
    effectiveCodeLines,
    details,
  };
}

/** True when a code fence or an inline backtick was opened but never closed: the reply was cut off. */
export function hasUnclosedCode(answer: string): boolean {
  let fence = '';
  const prose: string[] = [];
  for (const line of answer.split('\n')) {
    const mark = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence && mark && !(mark[1][0] === '`' && mark[2].includes('`'))) fence = mark[1];
    else if (fence && mark && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = '';
    else if (!fence) prose.push(line);
  }
  if (fence) return true;
  return (prose.join('\n').match(/(?<!\\)`/g) ?? []).length % 2 === 1;
}

/** True when the last paragraph asks the student something. */
export function endsWithQuestion(answer: string): boolean {
  const last = answer.replace(/\[S\d+\]/g, '').trim().split(/\n\s*\n/).at(-1) ?? '';
  return /[？?]/.test(last.slice(-120));
}

/** True when a reply introduces a snippet ("this code checks ...") that is not there. */
export function mentionsMissingCode(answer: string): boolean {
  return !/```|~~~/.test(answer) && /(?:這段|以下|下面的?)(?:程式|骨架)|\b(?:this|the following) (?:code|snippet|skeleton)\b/i.test(answer);
}

/** Splits off the question that closes the last paragraph; `question` is empty when there is none. */
export function splitClosingQuestion(answer: string): { body: string; question: string } {
  const text = answer.trimEnd();
  const found = /[^。！？!?\n]*[？?](?:\s*\[S\d+\])*$/.exec(text);
  if (!found) return { body: text, question: '' };
  return { body: text.slice(0, found.index).trimEnd(), question: found[0].trim() };
}

/** Checks that the reply is whole: nothing cut off and, for Tier 1 and 2, a question to continue from. */
export function inspectCompleteness(
  answer: string,
  options: { requireQuestion: boolean; language?: 'zh-Hant' | 'en' }
): { violations: OutputViolationRule[]; details: string[] } {
  const en = normalizeLanguage(options.language) === 'en';
  const violations: OutputViolationRule[] = [];
  const details: string[] = [];
  if (hasUnclosedCode(answer)) {
    violations.push('unclosed_code');
    details.push(en ? 'A code span or block was never closed, so the reply was cut off.' : '程式碼標記沒有閉合，回答中途斷掉。');
  }
  if (options.requireQuestion && !endsWithQuestion(answer)) {
    violations.push('missing_guiding_question');
    details.push(en ? 'The reply does not end with a guiding question.' : '結尾沒有引導問題。');
  }
  return { violations, details };
}

/** Drops the sentence that was cut off, keeping everything before it. */
export function removeUnclosedTail(answer: string): string {
  if (!hasUnclosedCode(answer)) return answer;
  const lines = answer.split('\n');
  while (lines.length && hasUnclosedCode(lines.join('\n'))) {
    const last = lines.pop()!;
    const cut = Math.max(...['。', '！', '？', '；', '. ', '? ', '; '].map((mark) => {
      const at = last.lastIndexOf(mark, last.lastIndexOf('`'));
      return at < 0 ? -1 : at + mark.length;
    }));
    if (cut > 0 && !hasUnclosedCode([...lines, last.slice(0, cut)].join('\n'))) lines.push(last.slice(0, cut).trimEnd());
  }
  return lines.join('\n').trim();
}

export function buildCorrectionMessage(
  inspection: OutputCheckInspection,
  tier: HintTier,
  language?: 'zh-Hant' | 'en',
  judge?: { leaked_span: string; left_for_student: string } | null
): string {
  const lang = normalizeLanguage(language);
  const quoted = (text: string) => JSON.stringify(text);
  const rulesText = inspection.violations.join(', ') || 'policy_violation';

  if (lang === 'en') {
    const reasons: string[] = [];
    for (const rule of inspection.violations) {
      if (rule === 'code_block_not_allowed') {
        reasons.push(`- [${rule}] Tier ${tier} forbids code blocks; use plain guidance and inline terms only.`);
      } else if (rule === 'code_lines_exceeded') {
        reasons.push(
          `- [${rule}] Keep code <= ${MAX_TIER3_CODE_LINES} effective lines (currently ${inspection.effectiveCodeLines}).`
        );
      } else if (rule === 'complete_function_detected') {
        reasons.push(`- [${rule}] Remove complete functions; use <=6-8 lines of skeleton with # ... placeholders.`);
      } else if (rule === 'full_script_detected') {
        reasons.push(`- [${rule}] Remove full script imports + training/main loop; show only the key fragment.`);
      } else if (rule === 'unclosed_code') {
        reasons.push(`- [${rule}] The reply was cut off inside a code span. Write a shorter reply and finish every sentence.`);
      } else if (rule === 'missing_guiding_question') {
        reasons.push(`- [${rule}] End with one separate line holding one short question for the student.`);
      } else if (rule === 'missing_code') {
        reasons.push(`- [${rule}] The reply talks about code that it does not contain. Add the 3-8 line fenced skeleton with # TODO, or describe the check in words without mentioning code.`);
      } else if (rule === 'repeats_previous_hint') {
        reasons.push(`- [${rule}] This is almost the same as an earlier hint. Do not list those points again; pick one and make it a smaller step the student can do now.`);
      } else if (rule === 'complete_solution') {
        reasons.push(
          `- [${rule}] The reply already gives the complete solution to this task.` +
          (judge?.leaked_span ? ` Remove this part: ${quoted(judge.leaked_span)}.` : '') +
          (judge?.left_for_student ? ` Leave this for the student: ${quoted(judge.left_for_student)}.` : '') +
          ' Turn it into a hint: keep the direction, replace the decisive step with something the student has to work out.'
        );
      }
    }
    return [
      `Your previous answer violated Tier ${tier} rules (${rulesText}):`,
      ...reasons,
      'Rewrite the answer to comply strictly with Tier ' +
        `${tier} while preserving [S1] inline citations and returning ONLY valid JSON matching {"supported":true,"answer":"...[S1]...","citations":["S1"]}.`,
    ].join('\n');
  }

  const reasons: string[] = [];
  for (const rule of inspection.violations) {
    if (rule === 'code_block_not_allowed') {
      reasons.push(`- [${rule}] Tier ${tier} 禁止任何程式碼區塊，請改用文字引導與單詞反引號術語。`);
    } else if (rule === 'code_lines_exceeded') {
      reasons.push(
        `- [${rule}] Tier 3 程式碼不可超過 ${MAX_TIER3_CODE_LINES} 行（目前 ${inspection.effectiveCodeLines} 行）。`
      );
    } else if (rule === 'complete_function_detected') {
      reasons.push(`- [${rule}] 禁止提供完整函式實作，請改為 ≤6-8 行含 # ... 佔位符的關鍵骨架。`);
    } else if (rule === 'full_script_detected') {
      reasons.push(`- [${rule}] 禁止提供含 import 與訓練／主流程的整支腳本，僅保留核心片段。`);
    } else if (rule === 'unclosed_code') {
      reasons.push(`- [${rule}] 回答在程式碼標記中途斷掉。請寫短一點，每句都要寫完。`);
    } else if (rule === 'missing_guiding_question') {
      reasons.push(`- [${rule}] 最後獨立成段，問學生 1 個短問題。`);
    } else if (rule === 'missing_code') {
      reasons.push(`- [${rule}] 回答提到一段程式，但沒有附上。請補上 3～8 行、留有 # TODO 的程式碼區塊，或改用文字說明檢查方式，不要提到程式。`);
    } else if (rule === 'repeats_previous_hint') {
      reasons.push(`- [${rule}] 這則和先前的提示幾乎一樣。不要再列同樣的幾點，只挑其中一點，切成學生現在就能做的更小一步。`);
    } else if (rule === 'complete_solution') {
      reasons.push(
        `- [${rule}] 這則回答已經給出本題的完整解答。` +
        (judge?.leaked_span ? `請拿掉這段：${quoted(judge.leaked_span)}。` : '') +
        (judge?.left_for_student ? `這部分要留給學生：${quoted(judge.left_for_student)}。` : '') +
        '改寫成提示：保留方向，把關鍵那一步換成學生要自己想出來的事。'
      );
    }
  }

  return [
    `前次回答違反 Tier ${tier} 規範（${rulesText}）：`,
    ...reasons,
    `請嚴格依 Tier ${tier} 規則重寫，務必保留 [S1] 等引用標記，並僅輸出合法 JSON：{"supported":true,"answer":"...[S1]...","citations":["S1"]}。`,
  ].join('\n');
}

function getTierFallbackGuidance(tier: HintTier, lang: 'zh-Hant' | 'en'): string {
  if (lang === 'en') {
    if (tier === 1) {
      return 'Start by inspecting your dataset distribution, split boundaries, and validation metric trend before editing the model. Which symptom or data property do you observe first?';
    }
    if (tier === 2) {
      return 'Focus on concrete verification strategies: check group-based splitting for leakage, inspect class imbalance handling, and test confidence threshold adjustments on validation.';
    }
    return 'Keep only a minimal skeleton of the key step and fill in the exact logic based on your dataset columns and validation pipeline.';
  }

  if (tier === 1) {
    return '建議先回到資料特性與驗證指標本身，檢查樣本分佈、切分邊界與錯誤樣本型態，再決定修改方向。你目前觀察到哪一個環節最異常？';
  }
  if (tier === 2) {
    return '建議依序驗證幾項具體策略：確認分組切分是否避免資料洩漏、檢查類別不平衡處理方式，並測試推論信心門檻對指標的影響。';
  }
  return '已移除超限或完整實作的程式碼，建議僅依核心步驟骨架補齊欄位與驗證流程即可。';
}

function removeSegmentLines(lines: string[], segmentsToDrop: CodeSegment[]): string {
  const updatedLines = [...lines];
  const dropIndices = new Set<number>();
  const inlineLineSpans = new Map<number, Array<{ startCol: number; endCol: number }>>();

  for (const seg of segmentsToDrop) {
    if (seg.inlineSpan) {
      const list = inlineLineSpans.get(seg.inlineSpan.lineIdx) ?? [];
      list.push({ startCol: seg.inlineSpan.startCol, endCol: seg.inlineSpan.endCol });
      inlineLineSpans.set(seg.inlineSpan.lineIdx, list);
      continue;
    }

    const startIdx = seg.inlineOpenCutCol !== undefined ? seg.startLine + 1 : seg.startLine;
    const endIdx = seg.inlineCloseKeepSuffix !== undefined ? seg.endLine - 1 : seg.endLine;

    if (seg.inlineOpenCutCol !== undefined) {
      updatedLines[seg.startLine] = updatedLines[seg.startLine].slice(0, seg.inlineOpenCutCol).trimEnd();
      if (!updatedLines[seg.startLine].trim()) {
        dropIndices.add(seg.startLine);
      }
    }
    if (seg.inlineCloseKeepSuffix !== undefined) {
      updatedLines[seg.endLine] = seg.inlineCloseKeepSuffix.trim();
      if (!updatedLines[seg.endLine]) {
        dropIndices.add(seg.endLine);
      }
    }

    for (let i = startIdx; i <= endIdx; i += 1) {
      dropIndices.add(i);
    }
  }

  for (const [lineIdx, spans] of inlineLineSpans.entries()) {
    const sorted = [...spans].sort((a, b) => b.startCol - a.startCol);
    let text = updatedLines[lineIdx];
    for (const span of sorted) {
      text = `${text.slice(0, span.startCol)} ${text.slice(span.endCol)}`;
    }
    updatedLines[lineIdx] = text.replace(/[ \t]{2,}/g, ' ').trim();
    if (!updatedLines[lineIdx]) {
      dropIndices.add(lineIdx);
    }
  }

  return updatedLines
    .filter((_, idx) => !dropIndices.has(idx))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isProseTooShort(text: string): boolean {
  const withoutCitations = text.replace(CITATION_TOKEN_RE, ' ');
  const stripped = withoutCitations
    .replace(/[`*_>#~\-|=+()[\]{}.,!?;:'"、，。！？：；]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) {
    return true;
  }

  const cjkMatches = stripped.match(/\p{Script=Han}/gu);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const trimmedOrig = withoutCitations.trim();
  const endsWithDanglingColon = /[:：]$/.test(trimmedOrig);

  if (cjkCount > 0) {
    if (cjkCount < 18) {
      return true;
    }
    if (endsWithDanglingColon && cjkCount < 30) {
      return true;
    }
    return false;
  }

  const nonSpaceLen = stripped.replace(/\s+/g, '').length;
  const wordCount = stripped.split(/\s+/).filter(Boolean).length;
  if (nonSpaceLen < 45 || wordCount < 6) {
    return true;
  }
  if (endsWithDanglingColon && nonSpaceLen < 80) {
    return true;
  }
  return false;
}

export function sanitizeViolatingAnswer(
  answer: string,
  tier: HintTier,
  language?: 'zh-Hant' | 'en'
): string {
  const lang = normalizeLanguage(language);
  const raw = normalizeNewlines(answer);

  const originalCitations: string[] = [];
  const seenCitations = new Set<string>();
  for (const match of raw.matchAll(CITATION_TOKEN_RE)) {
    const token = match[0];
    if (!seenCitations.has(token)) {
      seenCitations.add(token);
      originalCitations.push(token);
    }
  }

  let current = raw;
  const initialInspection = inspectGuidedOutput(current, tier, lang);

  if (!initialInspection.passed) {
    if (tier === 1 || tier === 2) {
      const { segments, normalizedLines } = extractCodeSegments(current);
      if (segments.length > 0) {
        current = removeSegmentLines(normalizedLines, segments);
      }
    } else {
      // Tier 3: remove violating segments first, then remaining segments if combined rules still fail
      let guard = 0;
      while (guard < 8) {
        guard += 1;
        const { segments, normalizedLines } = extractCodeSegments(current);
        if (segments.length === 0) {
          break;
        }
        const check = inspectGuidedOutput(current, 3, lang);
        if (check.passed) {
          break;
        }

        const violatingSegs = segments.filter((seg) => {
          const segText = seg.bodyLines.join('\n');
          return (
            seg.effectiveLines > MAX_TIER3_CODE_LINES ||
            hasCompleteFunction(seg.bodyLines) ||
            hasFullScript(segText, seg.effectiveLines)
          );
        });

        if (violatingSegs.length > 0) {
          current = removeSegmentLines(normalizedLines, violatingSegs);
          continue;
        }

        // Combined violations (e.g., total lines > 10 across blocks, or split full script):
        // Drop longest / trailing segment and re-evaluate.
        const sortedBySize = [...segments].sort(
          (a, b) => b.effectiveLines - a.effectiveLines || b.startLine - a.startLine
        );
        current = removeSegmentLines(normalizedLines, [sortedBySize[0]]);
      }
    }
  }

  // Final pass to guarantee zero residual code segments on Tier 1/2 or failing Tier 3
  let safetyGuard = 0;
  while (safetyGuard < 4 && !inspectGuidedOutput(current, tier, lang).passed) {
    safetyGuard += 1;
    const { segments, normalizedLines } = extractCodeSegments(current);
    if (segments.length === 0) {
      break;
    }
    current = removeSegmentLines(normalizedLines, segments);
  }

  current = current.replace(/\n{3,}/g, '\n\n').trim();

  const missingCitations = originalCitations.filter((c) => !current.includes(c));
  const fallback = getTierFallbackGuidance(tier, lang);

  if (isProseTooShort(current)) {
    const citationSuffix = missingCitations.length > 0 ? ` ${missingCitations.join(' ')}` : '';
    if (!current || isProseTooShort(current) && current.replace(CITATION_TOKEN_RE, '').trim().length < 6) {
      const allCitSuffix = originalCitations.length > 0 ? ` ${originalCitations.join(' ')}` : '';
      current = `${fallback}${allCitSuffix}`;
    } else {
      current = `${current}\n\n${fallback}${citationSuffix}`;
    }
  } else if (missingCitations.length > 0) {
    current = `${current} ${missingCitations.join(' ')}`;
  }

  if (!inspectGuidedOutput(current, tier, lang).passed) {
    const allCitSuffix = originalCitations.length > 0 ? ` ${originalCitations.join(' ')}` : '';
    current = `${fallback}${allCitSuffix}`;
  }

  return current.trim();
}
