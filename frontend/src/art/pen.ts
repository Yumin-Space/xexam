// v3.9, the hand-written look: the pen. Every picture is written as exact path data (M L Q C Z, plus E cx cy rx ry for an
// ellipse) and drawn by one hand: straight lines bow a little, corners are overshot now and then, circles run past their
// start. Under the ink lies one flat grey wash, laid a little out of register to the lower right, so the light always
// comes from the top left. Seeded: the same picture is drawn the same way every time. Colours: ink.css (.a-*).
import { svg } from '../utils/svg.ts';
import { hachure, rng, type Pt } from '../domain/sketch.ts';

type Seg = { c: 'M' | 'L' | 'C' | 'Z'; p: Pt[] };

const N = (v: number): string => String(Math.round(v * 10) / 10);
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** `p`, moved the way from `a` to `b` */
const along = (p: Pt, a: Pt, b: Pt): Pt => ({ x: p.x + b.x - a.x, y: p.y + b.y - a.y });

/** An ellipse as cubic segments from angle a0 over `sweep` (radians) */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, sweep: number): Seg[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / 1.05)), s = sweep / n, k = (4 / 3) * Math.tan(s / 4);
  const at = (a: number): Pt => ({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  const out: Seg[] = [{ c: 'M', p: [at(a0)] }];
  for (let i = 0; i < n; i++) {
    const a = a0 + s * i, b = a + s, p = at(a), q = at(b);
    out.push({ c: 'C', p: [{ x: p.x - Math.sin(a) * rx * k, y: p.y + Math.cos(a) * ry * k }, { x: q.x + Math.sin(b) * rx * k, y: q.y - Math.cos(b) * ry * k }, q] });
  }
  return out;
}

function parse(d: string): Seg[] {
  const out: Seg[] = [];
  let at: Pt = { x: 0, y: 0 }, start = at;
  for (const m of d.matchAll(/([MLQCEZ])([^MLQCEZ]*)/g)) {
    const v = (m[2]!.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
    const P = (i: number): Pt => ({ x: v[i]!, y: v[i + 1]! });
    switch (m[1]) {
      case 'M': case 'L':
        for (let i = 0; i < v.length; i += 2) {
          at = P(i);
          if (m[1] === 'M' && i === 0) start = at;
          out.push({ c: m[1] === 'M' && i === 0 ? 'M' : 'L', p: [at] });
        }
        break;
      case 'Q':
        for (let i = 0; i < v.length; i += 4) {
          const q = P(i), e = P(i + 2);
          out.push({ c: 'C', p: [lerp(at, q, 2 / 3), lerp(e, q, 2 / 3), e] });
          at = e;
        }
        break;
      case 'C':
        for (let i = 0; i < v.length; i += 6) { at = P(i + 4); out.push({ c: 'C', p: [P(i), P(i + 2), at] }); }
        break;
      case 'E': out.push(...arc(v[0]!, v[1]!, v[2]!, v[3]!, -2.2, Math.PI * 2 + 0.22)); break;
      default: out.push({ c: 'Z', p: [start] }); at = start;
    }
  }
  return out;
}

export interface Pen {
  /** The small pictures under the questions (still.ts) stay as the owner approved them, to the pixel: where the pen or a shape was made better
   *  afterwards, they keep the lines they had */
  readonly old: boolean;
  /** Draws `fn` moved to x, y, scaled and turned (degrees); the pen keeps its width */
  at(x: number, y: number, s: number, fn: () => void, turn?: number): void;
  /** Outline, detail (how wide: ink.css) */
  ink(d: string, cls?: string): void;
  fine(d: string, cls?: string): void;
  /** Paper: hides what lies behind an object */
  face(d: string): void;
  /** The flat grey, `dx`, `dy` px out of register; without them a little, less on a thing drawn small */
  wash(d: string, dx?: number, dy?: number): void;
  /** An exact flat fill in the colour of the class */
  fill(d: string, cls: string): void;
  /** Points of ink, `size` px wide: stars, sand */
  dots(at: readonly (readonly [number, number])[], size: number, cls?: string): void;
  /** Fine shade strokes on the far side */
  shade(d: string, gap?: number, angle?: number): void;
  /** The shadow an object throws on the desk: a flat patch of fine strokes, put down before the object */
  cast(x: number, y: number, rx: number, ry?: number): void;
  /** Paper + wash + outline of one object */
  body(d: string, wash?: boolean): void;
  /** `moving`: the lines will draw themselves one by one (.a-go in ink.css), so each stays an element of its own */
  done(cls?: string, moving?: boolean): SVGSVGElement;
}

/** What only strokes in the ink's own colour: in a row of them the order cannot be seen */
const INK = new Set(['a-ink', 'a-ink a-again', 'a-fine']);
/** The thin grey lines: one with those right before it, never moved under the ink that came in between */
const SOFT = 'a-fine a-soft';
/** One element for all lines of a kind that lie between two filled shapes: the same picture with half the elements, which is what a page
 *  with many pictures costs a phone */
function joined(all: readonly SVGElement[]): SVGElement[] {
  const out: SVGElement[] = [];
  let row = new Map<string, SVGElement>();
  for (const el of all) {
    const cls = el.getAttribute('class')!;
    if (cls === SOFT ? row.size > 1 || !row.has(SOFT) : !INK.has(cls)) row = new Map();
    const first = row.get(cls);
    if (first) { first.setAttribute('d', first.getAttribute('d')! + el.getAttribute('d')!); continue; }
    if (cls === SOFT || INK.has(cls)) row.set(cls, el);
    out.push(el);
  }
  return out;
}

/** `calm` < 1: a steadier hand (small pictures); `old`: see Pen.old */
export function pen(w: number, h: number, seed: number, calm = 1, old = false): Pen {
  const rnd = rng(seed), sym = (): number => rnd() * 2 - 1;
  const out: SVGElement[] = [];
  let m = { a: 1, b: 0, x: 0, y: 0 };
  const T = (p: Pt): Pt => ({ x: p.x * m.a - p.y * m.b + m.x, y: p.x * m.b + p.y * m.a + m.y });
  const place = (d: string): Seg[] => parse(d).map((s) => ({ c: s.c, p: s.p.map(T) }));
  const exact = (segs: Seg[], dx = 0, dy = 0): string =>
    segs.map((s) => (s.c === 'Z' ? 'Z' : s.c + s.p.map((p) => `${N(p.x + dx)} ${N(p.y + dy)}`).join(' '))).join('');

  /** The same path as a hand draws it; `j` = how far a point may move (px) */
  const hand = (segs: Seg[], move: number): string => {
    const amount = move * calm;
    // a small shape is drawn with a smaller movement
    const all = segs.flatMap((s) => s.p), xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const j = amount * Math.min(1, (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)) / 34);
    let d = '', at: Pt = { x: 0, y: 0 }, start = at;
    const w = (p: Pt, k = 1): Pt => ({ x: p.x + sym() * j * k, y: p.y + sym() * j * k });
    segs.forEach((s, i) => {
      if (s.c === 'M') { at = w(s.p[0]!); start = at; d += `M${N(at.x)} ${N(at.y)}`; return; }
      if (s.c === 'C') {
        let [p, q, e] = [w(s.p[0]!, 1.2), w(s.p[1]!, 1.2), w(s.p[2]!)] as [Pt, Pt, Pt];
        if (!old) {
          // the two control points go with the ends of their piece, so the next piece goes on without a corner; a closed curve ends where it began
          const from = segs[i - 1]!.p, to = s.p[2]!, next = segs[i + 1];
          if (next?.c === 'Z' && Math.hypot(next.p[0]!.x - to.x, next.p[0]!.y - to.y) < 0.05) e = start;
          p = along(s.p[0]!, from[from.length - 1]!, at);
          q = along(s.p[1]!, to, e);
        }
        d += `C${N(p.x)} ${N(p.y)} ${N(q.x)} ${N(q.y)} ${N(e.x)} ${N(e.y)}`;
        at = e;
        return;
      }
      const e = s.c === 'Z' ? start : w(s.p[0]!);
      const len = Math.hypot(e.x - at.x, e.y - at.y) || 1, nx = -(e.y - at.y) / len, ny = (e.x - at.x) / len;
      const bow = sym() * Math.min(len * 0.014, 1);
      const next = segs[i + 1]?.c;
      // now and then the line runs a little past its corner, then the next one starts from the corner itself
      const over = len > 9 && next !== 'C' && rnd() < 0.4 * calm ? j * (0.8 + rnd() * 2.2) : 0;
      const f = { x: e.x + ((e.x - at.x) / len) * over, y: e.y + ((e.y - at.y) / len) * over };
      const c1 = lerp(at, f, 0.32), c2 = lerp(at, f, 0.7);
      d += `C${N(c1.x + nx * bow)} ${N(c1.y + ny * bow)} ${N(c2.x + nx * bow * 1.3)} ${N(c2.y + ny * bow * 1.3)} ${N(f.x)} ${N(f.y)}`;
      if (over && next) d += `M${N(e.x)} ${N(e.y)}`;
      at = e;
    });
    return d;
  };
  const add = (d: string, cls: string, extra: Record<string, string> = {}): void => { out.push(svg('path', { d, class: cls.trim(), ...extra })); };

  const p: Pen = {
    old,
    at(x, y, s, fn, turn = 0) {
      const before = m, t = (turn * Math.PI) / 180, o = T({ x, y });
      const a = Math.cos(t) * s, b = Math.sin(t) * s;
      m = { a: before.a * a - before.b * b, b: before.a * b + before.b * a, x: o.x, y: o.y };
      fn();
      m = before;
    },
    // the outline is drawn, then retraced lightly: where the two part, the line swells like a pressed nib
    ink(d, cls = '') {
      const s = place(d);
      add(hand(s, 0.35), `a-ink ${cls}`);
      add(hand(s, 0.55), `a-ink a-again ${cls}`);
    },
    fine: (d, cls = '') => add(hand(place(d), 0.28), `a-fine ${cls}`),
    face: (d) => add(exact(place(d)), 'a-face'),
    wash(d, dx, dy) {
      const k = old ? 1 : Math.min(1, Math.hypot(m.a, m.b));
      add(exact(place(d), dx ?? 2.4 * k, dy ?? 2 * k), 'a-wash');
    },
    fill: (d, cls) => add(exact(place(d)), cls),
    dots(at, size, cls = '') {
      if (!at.length) return;
      const d = at.map(([x, y]) => { const q = T({ x, y }); return `M${N(q.x)} ${N(q.y)}h.01`; }).join('');
      add(d, `a-dots ${cls}`, { 'stroke-width': String(Math.round(size * Math.hypot(m.a, m.b) * 100) / 100) });
    },
    shade(d, gap = 2.6, angle = -52) {
      const poly: Pt[] = [];
      let at: Pt = { x: 0, y: 0 };
      for (const s of place(d)) {
        if (s.c === 'C') {
          const [c1, c2, e] = s.p as [Pt, Pt, Pt], a = at;
          for (let t = 0.2; t <= 1.001; t += 0.2) poly.push(lerp(lerp(lerp(a, c1, t), lerp(c1, c2, t), t), lerp(lerp(c1, c2, t), lerp(c2, e, t), t), t));
          at = e;
        } else if (s.c !== 'Z') { at = s.p[0]!; poly.push(at); }
      }
      add(hachure(poly, gap, angle, rnd, { w, h }), 'a-shade');
    },
    cast(x, y, rx, ry = 3) { p.shade(`E${x} ${y} ${rx} ${ry}`, 1.9, 3); },
    body(d, wash = false) { p.face(d); if (wash) p.wash(d); p.ink(d); },
    done(cls = '', moving = false) {
      // (a line that draws itself is measured in parts of its own length)
      if (moving) for (const el of out) el.setAttribute('pathLength', '1');
      return svg('svg', { class: `a-pic ${cls}`.trim(), viewBox: `0 0 ${w} ${h}`, width: w, height: h, 'aria-hidden': 'true', focusable: 'false' }, ...(moving || old ? out : joined(out)));
    },
  };
  return p;
}
