// For unit tests only (nothing in the app imports it): a small page without a browser, enough to draw a component or a page with
// h() and to press its controls. No layout (every size and position is 0) and no default actions besides focus.
// Selectors: tag, #id, .class, [attr], [attr="v"], lists, and the descendant and child combinators (also after `:scope`).

type Handler = (e: FakeEvent) => void;
export interface FakeEvent {
  type: string;
  target: FakeEl | null;
  detail: number;
  [k: string]: unknown;
}
type FakeNode = FakeEl | FakeText;

class Listeners {
  private readonly on = new Map<string, Set<Handler>>();
  addEventListener(type: string, fn: Handler): void {
    this.on.set(type, (this.on.get(type) ?? new Set<Handler>()).add(fn));
  }
  removeEventListener(type: string, fn: Handler): void {
    this.on.get(type)?.delete(fn);
  }
  run(e: FakeEvent): void {
    for (const fn of [...(this.on.get(e.type) ?? [])]) fn(e);
  }
}

class FakeBase extends Listeners {
  parentNode: FakeEl | null = null;
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  get isConnected(): boolean {
    let n: FakeBase | null = this;
    while (n && n !== page.documentElement) n = n.parentNode;
    return n != null;
  }
  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    p.childNodes = p.childNodes.filter((x) => (x as FakeBase) !== this);
    this.parentNode = null;
    // a focused element that leaves the page loses the focus
    if (!page.activeElement.isConnected) page.activeElement = page.body;
  }
  private put(at: number, nodes: (FakeNode | string)[]): void {
    this.parentNode?.insert(this.parentNode.childNodes.indexOf(this as unknown as FakeNode) + at, nodes);
  }
  before(...nodes: (FakeNode | string)[]): void {
    this.put(0, nodes);
  }
  after(...nodes: (FakeNode | string)[]): void {
    this.put(1, nodes);
  }
}

class FakeText extends FakeBase {
  textContent: string;
  constructor(text: string) {
    super();
    this.textContent = text;
  }
}

const dashed = (k: string): string => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

export class FakeEl extends FakeBase {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  childNodes: FakeNode[] = [];
  readonly style: Record<string, unknown> = { setProperty: () => {}, getPropertyValue: () => '', removeProperty: () => {} };
  disabled = false;
  checked = false;
  hidden = false;
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  clientWidth = 0;
  tabIndex = 0;
  readonly dataset: Record<string, string | undefined>;
  private typed: string | null = null;

  constructor(tag = 'div') {
    super();
    this.tagName = tag.toUpperCase();
    this.dataset = new Proxy({}, {
      get: (_t, k) => this.attrs.get(dashed(String(k))),
      set: (_t, k, v) => {
        this.attrs.set(dashed(String(k)), String(v));
        return true;
      },
    });
  }

  get children(): FakeEl[] {
    return this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl);
  }
  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null;
  }
  insert(at: number, nodes: (FakeNode | string)[]): void {
    const list = nodes.map((n): FakeNode => (typeof n === 'string' ? new FakeText(n) : n));
    for (const n of list) n.remove();
    this.childNodes.splice(at, 0, ...list);
    for (const n of list) n.parentNode = this;
  }
  append(...nodes: (FakeNode | string)[]): void {
    this.insert(this.childNodes.length, nodes);
  }
  replaceChildren(...nodes: (FakeNode | string)[]): void {
    for (const n of [...this.childNodes]) n.remove();
    this.append(...nodes);
  }
  get textContent(): string {
    return this.childNodes.map((n) => n.textContent).join('');
  }
  set textContent(v: string) {
    this.replaceChildren(...(v ? [v] : []));
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === 'hidden') this.hidden = true;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  toggleAttribute(k: string, on = !this.attrs.has(k)): boolean {
    if (on) this.setAttribute(k, '');
    else this.removeAttribute(k);
    return on;
  }
  get id(): string {
    return this.attrs.get('id') ?? '';
  }
  set id(v: string) {
    this.attrs.set('id', v);
  }
  get className(): string {
    return this.attrs.get('class') ?? '';
  }
  set className(v: string) {
    this.attrs.set('class', v);
  }
  get classList(): { add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean; toggle(c: string, on?: boolean): boolean } {
    const list = (): string[] => this.className.split(/\s+/).filter(Boolean);
    const contains = (c: string): boolean => list().includes(c);
    const remove = (...cs: string[]): void => { this.className = list().filter((x) => !cs.includes(x)).join(' '); };
    const add = (...cs: string[]): void => { this.className = [...new Set([...list(), ...cs])].join(' '); };
    return {
      add, remove, contains,
      toggle: (c, on = !contains(c)) => {
        if (on) add(c);
        else remove(c);
        return on;
      },
    };
  }

  /** A select without a choice made has the value of its `selected` option, or of the first one */
  get value(): string {
    if (this.typed != null || this.tagName !== 'SELECT') return this.typed ?? '';
    const options = this.querySelectorAll('option');
    return (options.find((o) => o.hasAttribute('selected')) ?? options[0])?.value ?? '';
  }
  set value(v: string) {
    this.typed = String(v);
  }

  matches(sel: string): boolean {
    return fits(this, sel, null);
  }
  closest(sel: string): FakeEl | null {
    let el: FakeEl | null = this;
    while (el && !el.matches(sel)) el = el.parentNode;
    return el;
  }
  contains(n: FakeBase | null): boolean {
    while (n && n !== (this as FakeBase)) n = n.parentNode;
    return n != null;
  }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (el: FakeEl): void => {
      for (const c of el.children) {
        if (fits(c, sel, this)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  getBoundingClientRect(): Record<string, number> {
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }
  cloneNode(deep = false): FakeEl {
    const c = new FakeEl(this.tagName);
    for (const [k, v] of this.attrs) c.attrs.set(k, v);
    if (deep) c.append(...this.childNodes.map((n) => (n instanceof FakeEl ? n.cloneNode(true) : new FakeText(n.textContent))));
    return c;
  }
  scrollIntoView(): void {}
  setSelectionRange(): void {}
  focus(): void {
    const was = page.activeElement;
    if (was === this || this.disabled || !this.isConnected) return;
    page.activeElement = this;
    if (was !== page.body) fire(was, 'focusout');
    fire(this, 'focusin');
  }
}

class FakeInput extends FakeEl {
  selectionStart = 0;
  selectionEnd = 0;
  selectionDirection = 'none';
}

function fitsOne(el: FakeEl, simple: string): boolean {
  for (const part of simple.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|[a-z][\w-]*/gi) ?? []) {
    if (part[0] === '#') {
      if (el.id !== part.slice(1)) return false;
    } else if (part[0] === '.') {
      if (!el.classList.contains(part.slice(1))) return false;
    } else if (part[0] === '[') {
      const m = /^\[([\w-]+)(?:="?([^"]*)"?)?\]$/.exec(part);
      if (!m) throw new Error(`fake-dom: selector ${part}`);
      if (m[2] === undefined ? !el.hasAttribute(m[1] as string) : el.getAttribute(m[1] as string) !== m[2]) return false;
    } else if (el.tagName !== part.toUpperCase()) return false;
  }
  return true;
}

function fits(el: FakeEl, sel: string, scope: FakeEl | null): boolean {
  return sel.split(',').some((one) => {
    const parts = one.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
    const step = (node: FakeEl | null, i: number): boolean => {
      if (!node) return false;
      const part = parts[i] as string;
      if (part === ':scope' ? node !== scope : !fitsOne(node, part)) return false;
      if (i === 0) return true;
      if (parts[i - 1] === '>') return step(node.parentNode, i - 2);
      for (let p = node.parentNode; p; p = p.parentNode) if (step(p, i - 1)) return true;
      return false;
    };
    return step(el, parts.length - 1);
  });
}

class FakeDocument extends Listeners {
  readonly documentElement = new FakeEl('html');
  readonly body = new FakeEl('body');
  activeElement: FakeEl = this.body;
  visibilityState = 'visible';
  createElement(tag: string): FakeEl {
    return ['input', 'textarea'].includes(tag) ? new FakeInput(tag) : new FakeEl(tag);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag);
  }
  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }
  getElementById(id: string): FakeEl | null {
    return this.documentElement.querySelectorAll('[id]').find((e) => e.id === id) ?? null;
  }
  querySelector(sel: string): FakeEl | null {
    return this.documentElement.querySelector(sel);
  }
  querySelectorAll(sel: string): FakeEl[] {
    return this.documentElement.querySelectorAll(sel);
  }
}

export const page = new FakeDocument();
page.documentElement.append(page.body);

/** Sends an event to `el`: the document first (its listeners are the capturing ones), then from the element up */
export function fire(el: FakeEl, type: string, props: Record<string, unknown> = {}): void {
  const e: FakeEvent = { type, target: el, detail: 1, isPrimary: true, button: 0, preventDefault: () => {}, stopPropagation: () => {}, ...props };
  page.run(e);
  for (let n: FakeEl | null = el; n; n = n.parentNode) n.run(e);
}

/** The first half of a mouse press: the button goes down and the control takes the focus */
export function press(el: FakeEl): void {
  fire(el, 'pointerdown');
  el.focus();
}
/** The second half; true when the browser sends a click (the pressed element is still on the page) */
export function release(el: FakeEl): boolean {
  if (!el.isConnected) {
    fire(page.body, 'pointerup');
    return false;
  }
  fire(el, 'pointerup');
  if (el.disabled) return false;
  fire(el, 'click');
  return true;
}

/** An element type whose instances are the fake elements with these tags (`instanceof HTMLSelectElement`) */
const typeOf = (...tags: string[]): unknown =>
  class { static [Symbol.hasInstance](x: unknown): boolean { return x instanceof FakeEl && tags.includes(x.tagName); } };

/** Puts the page into the global scope, where the app expects it; call it before the app modules are imported */
export function installFakeDom(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const win = new Listeners();
  Object.assign(g, {
    window: g, document: page, Node: FakeBase, Element: FakeEl, HTMLElement: FakeEl,
    HTMLInputElement: typeOf('INPUT'), HTMLTextAreaElement: typeOf('TEXTAREA'), HTMLSelectElement: typeOf('SELECT'), HTMLButtonElement: typeOf('BUTTON'),
    addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win),
    location: { hash: '#/', href: 'http://localhost/' }, history: { state: null, replaceState: () => {}, pushState: () => {}, back: () => {} },
    scrollY: 0, innerHeight: 800, innerWidth: 1200, scrollTo: () => {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
}
