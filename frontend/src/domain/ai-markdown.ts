// The small Markdown subset AI Chat shows in answers (v0.8), parsed into a tree of blocks the page builds with text nodes
// only (never innerHTML, so nothing in an answer is ever interpreted as HTML: "<script>" stays text). Pure.
//   blocks: paragraphs (single line breaks kept), "- " / "* " / "+ " lists, "1. " lists, fenced ``` code blocks (no
//           highlighting; an unclosed fence, as while an answer is still being written, runs to the end), headings
//           "#" to "######" (shown as a bold paragraph), "---" rules, tables (a header row and a "|---|" row) and "> " quotes;
//           a list item keeps what is indented under it: nested lists, code blocks, paragraphs, tables;
//   inline: **bold**, *emphasis*, ***both***, `code`; a link [text](address) becomes the plain text "text (address)".

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string };

/** A list item: its own text, and the blocks indented under it (when there are any) */
export interface ListItem { c: Inline[]; sub?: Block[] }

/** How a table column is aligned (null: as the page does) */
export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; c: Inline[] }
  | { t: 'ul'; items: ListItem[] }
  | { t: 'ol'; start: number; items: ListItem[] }
  | { t: 'pre'; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

/** Lists and quotes inside each other are read this deep; deeper text is shown as a paragraph */
const MAX_DEPTH = 5;
/** A row with more cells than this is no table */
const MAX_COLS = 30;

const ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)])(\s+)(.*)$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
/** "> text"; ">= 3" and ">5" at the start of a line are comparisons, not quotes */
const QUOTE = /^ {0,3}>(?![=\d])\s?/;
/** For a trimmed line: with free spaces at its start too, a very long run of spaces would take quadratic time */
const TABLE_RULE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
/** Sticky, and with bounded lengths: a text full of "[" is still read in one pass */
const LINK = /\[([^[\]\n]{1,300})\]\(([^)\s]{1,2000})\)/y;

/** Inline markup of one piece of text */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = (): void => {
    if (text) out.push({ t: 'text', v: text });
    text = '';
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '`') {
      // A code span: the same number of backticks closes it; without a closing run the backticks are text
      let n = 1;
      while (src[i + n] === '`') n++;
      const fence = '`'.repeat(n);
      const end = src.indexOf(fence, i + n);
      if (end > i) {
        flush();
        let v = src.slice(i + n, end);
        if (v.length > 2 && v.startsWith(' ') && v.endsWith(' ')) v = v.slice(1, -1);
        out.push({ t: 'code', v });
        i = end + n;
        continue;
      }
      text += fence;
      i += n;
      continue;
    }
    if (c === '*' && src[i + 1] === '*' && src[i + 2] === '*' && src[i + 3] !== ' ') {
      const end = src.indexOf('***', i + 3);
      if (end > i + 3) {
        flush();
        out.push({ t: 'b', c: [{ t: 'em', c: parseInline(src.slice(i + 3, end)) }] });
        i = end + 3;
        continue;
      }
    }
    if (c === '*' && src[i + 1] === '*') {
      let end = src.indexOf('**', i + 2);
      if (end > i + 2 && src[i + 2] !== ' ') {
        // "**a *b***": the first star of the three closes the emphasis inside
        if (src[end + 2] === '*' && src.slice(i + 2, end).includes('*')) end += 1;
        flush();
        out.push({ t: 'b', c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    } else if (c === '*' || c === '_') {
      // *emphasis*: not "a * b" (a lone star between spaces), not snake_case words
      const prev = i > 0 ? src[i - 1] ?? '' : '';
      const next = src[i + 1] ?? '';
      const end = src.indexOf(c, i + 1);
      const closing = end > i + 1 ? src[end - 1] ?? '' : '';
      const after = end > 0 ? src[end + 1] ?? '' : '';
      const wordy = (ch: string): boolean => /[A-Za-z0-9]/.test(ch);
      if (end > i + 1 && next !== ' ' && closing !== ' ' && !(c === '_' && (wordy(prev) || wordy(after))) && src[end + 1] !== c) {
        flush();
        out.push({ t: 'em', c: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    } else if (c === '[') {
      LINK.lastIndex = i;
      const m = LINK.exec(src);
      if (m) {
        text += `${m[1] ?? ''} (${m[2] ?? ''})`;
        i += m[0].length;
        continue;
      }
    }
    text += c;
    i++;
  }
  flush();
  return out;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;
/** The line without its first `n` columns of indentation (less when it has less) */
const dedent = (line: string, n: number): string => line.slice(Math.min(n, indentOf(line)));

interface Fence { mark: string; indent: number }

/** The opening line of a code block. "```x```" on one line is a code span, not a fence */
function fenceAt(line: string): Fence | null {
  const m = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m || (m[2]?.startsWith('`') && m[3]?.includes('`'))) return null;
  return { mark: m[2] ?? '', indent: (m[1] ?? '').length };
}

/** The line that closes `f`: only the same characters, at least as many as opened it, not further in than its code */
function closesFence(line: string, f: Fence): boolean {
  const s = line.trim();
  return s.length >= f.mark.length && indentOf(line) <= f.indent + 3 && s === (f.mark[0] ?? '').repeat(s.length);
}

/** The index of the closing line of the fence opened at `i`, or the end of the lines */
function fenceEnd(lines: readonly string[], i: number, f: Fence): number {
  let j = i + 1;
  while (j < lines.length && !closesFence(lines[j] ?? '', f)) j++;
  return j;
}

interface Marker { indent: number; ordered: boolean; start: number; text: string }

function markerAt(line: string): Marker | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  return { indent: (m[1] ?? '').length, ordered: m[3] !== undefined, start: Number(m[3] ?? 1), text: m[5] ?? '' };
}

/** The cells of a table row: split at "|", but not at "\|" and not inside a code span; "<br>" is a line break */
function cellsOf(line: string): string[] {
  const s = line.trim();
  const cells: string[] = [];
  let cur = '';
  let i = s.startsWith('|') ? 1 : 0;
  while (i < s.length) {
    const c = s[i] ?? '';
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 2;
    } else if (c === '`') {
      const run = /^`+/.exec(s.slice(i, i + 20))?.[0] ?? '`';
      const end = s.indexOf(run, i + run.length);
      const to = end < 0 ? i + run.length : end + run.length;
      cur += s.slice(i, to).replace(/\\\|/g, '|');
      i = to;
    } else if (c === '|') {
      cells.push(cur);
      cur = '';
      i += 1;
    } else if (c === '<' && /^<br\s?\/?>/i.test(s.slice(i, i + 6))) {
      cur += '\n';
      i = s.indexOf('>', i) + 1;
    } else {
      cur += c;
      i += 1;
    }
  }
  if (cur.trim() !== '') cells.push(cur);
  return cells.map((x) => x.trim());
}

/** The header and the alignments of a table that starts at line `i`, or null */
function tableAt(lines: readonly string[], i: number): { head: string[]; align: Align[] } | null {
  const line = lines[i] ?? '';
  const rule = lines[i + 1] ?? '';
  if (!line.includes('|') || !rule.includes('|') || !TABLE_RULE.test(rule.trim())) return null;
  const head = cellsOf(line);
  const align = cellsOf(rule).map((c): Align => (c.startsWith(':') ? (c.endsWith(':') ? 'center' : 'left') : c.endsWith(':') ? 'right' : null));
  return head.length > 0 && head.length === align.length && head.length <= MAX_COLS ? { head, align } : null;
}

/** Whether a line under a table's header is a row of it */
const isRow = (line: string): boolean => line.includes('|') && !fenceAt(line) && !markerAt(line) && !HEADING.test(line) && !QUOTE.test(line);

/** Whether line `i` starts a block of its own (it does not continue the text above it) */
const startsBlock = (lines: readonly string[], i: number): boolean => {
  const line = lines[i] ?? '';
  return fenceAt(line) != null || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || markerAt(line) != null || tableAt(lines, i) != null;
};

/** One item: the text of its first line and the lines that continue it, then the blocks indented under it */
function itemOf(first: string, rest: readonly string[], depth: number): ListItem {
  const text = [first];
  let i = 0;
  while (i < rest.length && (rest[i] ?? '').trim() && !startsBlock(rest, i)) text.push((rest[i++] ?? '').trim());
  while (i < rest.length && !(rest[i] ?? '').trim()) i++;
  const c = parseInline(text.join('\n'));
  if (i >= rest.length) return { c };
  const by = indentOf(rest[i] ?? '');
  return { c, sub: blocksOf(rest.slice(i).map((l) => dedent(l, by)), depth + 1) };
}

/** The list that starts at line `i`, and the line after it */
function listAt(lines: readonly string[], i: number, first: Marker, depth: number): { block: Block; next: number } {
  const items: ListItem[] = [];
  let text = first.text;
  let rest: string[] = [];
  let j = i + 1;
  while (j < lines.length) {
    const line = lines[j] ?? '';
    if (!line.trim()) {
      // A blank line ends the list unless its next text belongs to it: another item, or something indented under this one
      let k = j;
      while (k < lines.length && !(lines[k] ?? '').trim()) k++;
      const next = lines[k] ?? '';
      const more = markerAt(next);
      const same = more != null && more.indent < first.indent + 2 && more.ordered === first.ordered && !RULE.test(next);
      if (k >= lines.length || (!same && indentOf(next) < first.indent + 2)) break;
      rest.push(...lines.slice(j, k));
      j = k;
      continue;
    }
    const m = RULE.test(line) ? null : markerAt(line);
    if (m && m.indent < first.indent + 2) {
      if (m.ordered !== first.ordered) break;
      items.push(itemOf(text, rest, depth));
      text = m.text;
      rest = [];
      j++;
      continue;
    }
    // Text at the left edge is not part of the item any more
    if (indentOf(line) <= first.indent) break;
    const fence = fenceAt(line);
    const to = fence ? Math.min(lines.length, fenceEnd(lines, j, fence) + 1) : j + 1;
    rest.push(...lines.slice(j, to));
    j = to;
  }
  items.push(itemOf(text, rest, depth));
  return { block: first.ordered ? { t: 'ol', start: first.start || 1, items } : { t: 'ul', items }, next: j };
}

function blocksOf(lines: readonly string[], depth: number): Block[] {
  if (depth > MAX_DEPTH) {
    const text = lines.join('\n').trim();
    return text ? [{ t: 'p', c: parseInline(text) }] : [];
  }
  const blocks: Block[] = [];
  let para: string[] = [];
  const endPara = (): void => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join('\n')) });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      endPara();
      i++;
      continue;
    }
    const fence = fenceAt(line);
    if (fence && (fence.indent <= 3 || depth > 0)) {
      endPara();
      const end = fenceEnd(lines, i, fence);
      blocks.push({ t: 'pre', v: lines.slice(i + 1, end).map((l) => dedent(l, fence.indent)).join('\n') });
      i = end + 1; // past the closing fence (or the end)
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endPara();
      blocks.push({ t: 'h', c: parseInline(heading[2] ?? '') });
      i++;
      continue;
    }
    if (RULE.test(line) && !para.length) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      endPara();
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) inner.push((lines[i++] ?? '').replace(QUOTE, ''));
      blocks.push({ t: 'quote', c: blocksOf(inner, depth + 1) });
      continue;
    }
    const marker = markerAt(line);
    if (marker && marker.indent <= 8) {
      endPara();
      const list = listAt(lines, i, marker, depth);
      blocks.push(list.block);
      i = list.next;
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      endPara();
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && isRow(lines[i] ?? '')) {
        const cells = cellsOf(lines[i++] ?? '');
        rows.push(table.head.map((_, k) => parseInline(cells[k] ?? '')));
      }
      blocks.push({ t: 'table', align: table.align, head: table.head.map(parseInline), rows });
      continue;
    }
    para.push(line);
    i++;
  }
  endPara();
  return blocks;
}

/** The blocks of an answer (complete or still being written) */
export const parseMarkdown = (src: string): Block[] => blocksOf(src.replace(/\r\n?/g, '\n').split('\n'), 0);

/**
 * How many blocks at the start are the same in both lists: an answer that grows keeps its finished blocks, so the page keeps
 * their elements (and the selection and scroll position inside them) and draws only from the first changed one.
 */
export function sameBlocks(prev: readonly string[], next: readonly string[]): number {
  const n = Math.min(prev.length, next.length);
  let i = 0;
  while (i < n && prev[i] === next[i]) i++;
  return i;
}

/** What a block shows, as text: equal keys draw equal elements */
export const blockKey = (b: Block): string => JSON.stringify(b);

/** The plain text of inline content (for an accessible name or a test) */
export function inlineText(c: readonly Inline[]): string {
  return c.map((x) => (x.t === 'text' || x.t === 'code' ? x.v : inlineText(x.c))).join('');
}
