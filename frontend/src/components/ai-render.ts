// Draws an AI answer (v0.8) from the block tree of domain/ai-markdown.ts with elements and text nodes only, never innerHTML:
// nothing in an answer is ever interpreted as HTML. Shared by AI Chat and the administrators' viewer in AI settings.
import '../styles/ai-md.css';
import { blockKey, parseMarkdown, sameBlocks, type Align, type Block, type Inline, type ListItem } from '../domain/ai-markdown.ts';
import { h } from '../utils/dom.ts';

function inlineNodes(c: readonly Inline[]): Node[] {
  return c.map((x) => {
    switch (x.t) {
      case 'text':
        return document.createTextNode(x.v);
      case 'code':
        return h('code', null, x.v);
      case 'b':
        return h('strong', null, inlineNodes(x.c));
      default:
        return h('em', null, inlineNodes(x.c));
    }
  });
}

const itemEl = (it: ListItem): HTMLElement => h('li', null, inlineNodes(it.c), it.sub?.map(blockEl));

function tableEl(b: Extract<Block, { t: 'table' }>): HTMLElement {
  const cls = (a: Align | undefined): string | null => (a === 'right' ? 'ai-r' : a === 'center' ? 'ai-c' : null);
  // A wide table scrolls sideways in its own box (focusable, so the arrow keys scroll it too)
  return h('div', { class: 'ai-tbl', tabindex: '0' }, h('table', null,
    h('thead', null, h('tr', null, b.head.map((c, i) => h('th', { scope: 'col', class: cls(b.align[i]) }, inlineNodes(c))))),
    h('tbody', null, b.rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: cls(b.align[i]) }, inlineNodes(c))))))));
}

function blockEl(b: Block): HTMLElement {
  switch (b.t) {
    case 'p':
      return h('p', null, inlineNodes(b.c));
    case 'h':
      return h('p', { class: 'ai-h' }, h('strong', null, inlineNodes(b.c)));
    case 'ul':
      return h('ul', null, b.items.map(itemEl));
    case 'ol':
      return h('ol', { start: b.start !== 1 ? String(b.start) : null }, b.items.map(itemEl));
    case 'pre':
      return h('pre', null, h('code', null, b.v));
    case 'quote':
      return h('blockquote', null, b.c.map(blockEl));
    case 'table':
      return tableEl(b);
    default:
      return h('hr');
  }
}

const sameTag = (a: Element, b: Element): boolean =>
  a.tagName === b.tagName && a.className === b.className && a.getAttribute('start') === b.getAttribute('start');

/** Makes `at` show what `to` shows and keeps every node that can stay: a selection in it, a scrolled code block */
function morph(at: Node, to: Node): void {
  const want = Array.from(to.childNodes);
  want.forEach((w, i) => {
    const a = at.childNodes[i];
    if (!a) at.appendChild(w);
    else if (a instanceof Text && w instanceof Text) {
      if (a.data === w.data) return;
      if (w.data.startsWith(a.data)) a.appendData(w.data.slice(a.data.length));
      else a.data = w.data;
    } else if (a instanceof Element && w instanceof Element && sameTag(a, w)) morph(a, w);
    else at.replaceChild(w, a);
  });
  while (at.childNodes.length > want.length) at.lastChild?.remove();
}

/** What fillMarkdown last drew into an element: the blocks' keys and their elements */
const drawn = new WeakMap<HTMLElement, { keys: string[]; els: HTMLElement[] }>();

/**
 * Puts the answer `src` into `el` (replacing what it held). An answer that grows (it is drawn about ten times a second while it
 * is written) keeps the elements of its finished blocks, and the changed block is brought up to date in place.
 */
export function fillMarkdown(el: HTMLElement, src: string): void {
  const blocks = parseMarkdown(src);
  const keys = blocks.map(blockKey);
  let was = drawn.get(el);
  // Something else was put into the element meanwhile: all of it is drawn again
  if (!was || was.els.length !== el.childNodes.length || was.els.some((x, i) => el.childNodes[i] !== x)) {
    el.replaceChildren();
    was = { keys: [], els: [] };
  }
  const els = was.els.slice(0, blocks.length);
  for (let i = sameBlocks(was.keys, keys); i < blocks.length; i++) {
    const fresh = blockEl(blocks[i] as Block);
    const old = els[i];
    if (old && sameTag(old, fresh)) {
      morph(old, fresh);
      continue;
    }
    if (old) old.replaceWith(fresh);
    else el.append(fresh);
    els[i] = fresh;
  }
  was.els.slice(blocks.length).forEach((x) => x.remove());
  drawn.set(el, { keys, els });
}

/** A new `div.ai-md` holding the answer `src` */
export function markdownEl(src: string, id?: string): HTMLDivElement {
  const el = h('div', { class: 'ai-md', id: id ?? null });
  fillMarkdown(el, src);
  return el;
}
