// v3.2 Home leaderboard layout (pure, no DOM). Owner rules (binding, see the v3.2 boards notes):
// - Up to the top 5 users. The HORIZONTAL place is the rank: place 1 at the far right, the last shown place at the far left,
//   the places in between evenly spaced, so dots never crowd sideways.
// - The HEIGHT shows the gap, linear in the value: y = bottom - (v - vLast) / (vFirst - vLast) * height; when every value is
//   the same, all dots stand at mid height (one user alone stands at the top).
// - The chalk line is a monotone cubic spline drawn THROUGH every dot (it never overshoots between two dots), so every dot is
//   on the line by construction (each dot is a sample of the drawn polyline).
// - Labels never overlap each other, a dot or the line and never leave the board. A board with few points gets full labels
//   (rank + name, value line; the viewer's "you" mark is part of the name); a crowded one shows the rank number at every dot
//   and name lines only where they fit cleanly (place 1 and the viewer first); the full line is in the detail on a tap.
// - Every dot gets its own tap target >= 44 x 44 px; no two targets overlap.
import { labelWidth } from './dash.ts';

export interface Pt { x: number; y: number }
export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** One ranked entry in board order (best first): `tag` the rank number, `name` the line "1  Lee", `sub` the value line */
export interface RankLayoutInput {
  value: number;
  tag: string;
  name: string;
  sub: string;
  /** The viewer's own row: its name is placed right after place 1 */
  self?: boolean;
}

/** The most points the board shows */
export const RANK_MAX = 5;

/** Where the words stand relative to their dot: up-left, up-right, down-left, down-right */
export type LabelSide = 'ul' | 'ur' | 'll' | 'lr';

/** 'full' = name + value line, 'name' = the name line only, 'rank' = only the rank number */
export type LabelForm = 'full' | 'name' | 'rank';

export interface RankLabel {
  side: LabelSide;
  form: LabelForm;
  /** True when the value line is not drawn (it is in the detail under the board) */
  compact: boolean;
  /** The text of the first line: the (maybe cut) name, or the rank number for the 'rank' form */
  nameShown: string;
  /** Text anchor x, the first line's baseline y and the value line's baseline y; anchor 'end' when left of the dot */
  x: number;
  nameY: number;
  subY: number;
  anchor: 'start' | 'end';
  px: number;
  rect: Rect;
  /** False when no free place was found (the best of the bad ones is used) */
  clean: boolean;
}

export interface RankSpot {
  /** The value's height share, 0..1 ((v - vLast) / (vFirst - vLast)) */
  t: number;
  x: number;
  y: number;
  r: number;
  label: RankLabel;
  /** The point whose tap target stands for this one (itself unless the targets could not be separated) */
  lead: number;
  /** Tap target; null for a point that shares its lead's target */
  target: Rect | null;
}

export interface RankLayout {
  w: number;
  h: number;
  /** Axes origin and the arrow ends */
  origin: Pt;
  xEnd: Pt;
  yEnd: Pt;
  /** The chalk line, left to right, through every dot (empty for fewer than two points) */
  curve: Pt[];
  spots: RankSpot[];
}

export const RANK_PAD = 26;
const MIN_TARGET = 44;
/** How far the dot centre stays inside its own tap target */
const TARGET_MARGIN = 6;
const BLOCK_H = 32;
const NAME_H = 17;
const TAG_H = 15;
/** Clear space (px) between words and the line or a dot, and between two blocks of words */
const LINE_PAD = 3;
/** Space between two rank numbers (so "8" and "7" never read as "87"); the tightest boards fall back to TAG_GAP_MIN */
const LABEL_GAP = 6;
const TAG_GAP_MIN = 3;

/** A block of words must read as its own dot's: the dot's x within ATTACH_X of the block, the vertical gap between the block
 * and the dot's edge at most ATTACH_GAP, and the block's centre nearer to its own dot than to any other by NEAR_MARGIN */
export const ATTACH_X = 12;
export const ATTACH_GAP = 24;
export const NEAR_MARGIN = 4;

/** Is the block `r` clearly attached to dot `i` (see ATTACH_X / ATTACH_GAP / NEAR_MARGIN)? */
export function attachedTo(r: Rect, i: number, dots: readonly { x: number; y: number; r: number }[]): boolean {
  const p = dots[i]!;
  if (p.x < r.x0 - ATTACH_X || p.x > r.x1 + ATTACH_X) return false;
  if (Math.max(r.y0 - p.y, p.y - r.y1, 0) - p.r > ATTACH_GAP) return false;
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  const own = Math.hypot(cx - p.x, cy - p.y);
  return dots.every((q, j) => j === i || Math.hypot(cx - q.x, cy - q.y) >= own + NEAR_MARGIN);
}

/** The trailing mark in brackets of a name or a rank number (the viewer's "(You)"), with the space before it; '' without one */
const markOf = (text: string): string => /\s*[（(][^（()）]{1,8}[)）]$/.exec(text)?.[0] ?? '';

/** Cuts a name so it fits `room` px at `px` (an ellipsis marks the cut). A trailing mark in brackets (the viewer's "(You)") is
 * never cut: the cut happens before it. The full name is in the detail line. */
export function fitName(text: string, px: number, room: number): string {
  if (labelWidth(text, px) <= room) return text;
  const mark = markOf(text);
  const chars = [...text.slice(0, text.length - mark.length)];
  while (chars.length > 1 && labelWidth(chars.join('') + '…' + mark, px) > room) chars.pop();
  return chars.join('') + '…' + mark;
}

const hit = (a: Rect, b: Rect, gap = 0): boolean =>
  a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

/** Distance from a point to a rectangle (0 inside) */
const toRect = (r: Rect, p: Pt): number => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.y0 - p.y, 0, p.y - r.y1));

/**
 * The plot frame: the last place at (left, *), place 1 at (right, *); values between bottom (last) and top (first). Top and
 * bottom stay one tap target (44 px) inside the board, so a dot always has room for a target above and below it (v3.9: 4 px more at the
 * bottom: a name line then fits between the last dot and the axis, under a line that rises steeply).
 */
function frame(w: number, h: number): { left: number; right: number; top: number; bottom: number } {
  return { left: RANK_PAD + 16, right: w - 30, top: MIN_TARGET, bottom: h - MIN_TARGET - 4 };
}

/** The height share of a value: (v - last) / (first - last); every value the same gives 0.5 (one value alone gives 1) */
export function rankShare(value: number, first: number, last: number, count: number): number {
  if (count <= 1) return 1;
  if (!(first > last)) return 0.5;
  return Math.min(1, Math.max(0, (value - last) / (first - last)));
}

/**
 * A monotone cubic Hermite spline (Fritsch-Carlson) through the knots (x strictly rising), sampled `per` steps per segment.
 * Every knot is one of the samples, so the polyline passes exactly through each dot, and it never overshoots between two.
 */
export function monotoneCurve(kx: readonly number[], ky: readonly number[], per = 12): Pt[] {
  const n = kx.length;
  if (n < 2) return [];
  const d: number[] = [];
  for (let i = 0; i + 1 < n; i++) d.push((ky[i + 1]! - ky[i]!) / (kx[i + 1]! - kx[i]!));
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i + 1 < n; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i + 1 < n; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i]! / d[i]!, b = m[i + 1]! / d[i]!;
    const s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]!; m[i + 1] = k * b * d[i]!; }
  }
  const out: Pt[] = [{ x: kx[0]!, y: ky[0]! }];
  for (let i = 0; i + 1 < n; i++) {
    const hx = kx[i + 1]! - kx[i]!;
    for (let j = 1; j < per; j++) {
      const t = j / per, t2 = t * t, t3 = t2 * t;
      const y = (2 * t3 - 3 * t2 + 1) * ky[i]! + (t3 - 2 * t2 + t) * hx * m[i]! + (-2 * t3 + 3 * t2) * ky[i + 1]! + (t3 - t2) * hx * m[i + 1]!;
      out.push({ x: kx[i]! + t * hx, y });
    }
    out.push({ x: kx[i + 1]!, y: ky[i + 1]! });
  }
  return out;
}

/**
 * Separate 44 px tap targets, one per dot: each target holds its dot (preferably at least TARGET_MARGIN inside) and may stand
 * centred on it, above or below it, left or right of it. A depth-first search (dots left to right) picks the placement closest
 * to centred with no two targets overlapping. Ten dots at one height on a phone cannot each sit inside their own 44 px target
 * (ten disjoint 44 px squares do not fit along one line), so as a last resort a target may hold its dot on its edge (the
 * targets then alternate above and below the line). Null when none is found within the budget.
 */
function separateTargets(pts: readonly Pt[], w: number, h: number): Rect[] | null {
  const n = pts.length;
  if (n === 0) return [];
  const S = MIN_TARGET, m = TARGET_MARGIN;
  // Board order is best first (rightmost); search left to right so each target only meets its left neighbours
  const order = pts.map((_, i) => i).sort((a, b) => pts[a]!.x - pts[b]!.x);
  const opts: { r: Rect; cost: number }[][] = order.map((i) => {
    const p = pts[i]!;
    const xs = [p.x - S / 2, p.x - S + m, p.x - m, p.x - S * 0.75, p.x - S * 0.25, p.x - S, p.x];
    const ys = [p.y - S / 2, p.y - S + m, p.y - m, p.y - S * 0.75, p.y - S * 0.25, p.y - S, p.y];
    // Rows shared with the near neighbours (above / below a common line), so a nearly flat run can alternate cleanly
    for (const q of pts) if (q !== p && Math.abs(q.x - p.x) < S * 1.5) ys.push(q.y - S, q.y);
    const out: { r: Rect; cost: number }[] = [];
    const within = (v: number, lo: number, hi: number): boolean => v >= lo - 1e-9 && v <= hi + 1e-9;
    for (const x of xs) {
      for (const y of ys) {
        const x0 = Math.min(Math.max(0, x), w - S), y0 = Math.min(Math.max(0, y), h - S);
        if (!within(p.x, x0, x0 + S) || !within(p.y, y0, y0 + S)) continue;
        if (out.some((o) => Math.abs(o.r.x0 - x0) < 0.5 && Math.abs(o.r.y0 - y0) < 0.5)) continue;
        // A dot nearer than the margin to the edge is the last resort
        const edge = within(p.x, x0 + m, x0 + S - m) && within(p.y, y0 + m, y0 + S - m) ? 0 : 60;
        out.push({ r: { x0, y0, x1: x0 + S, y1: y0 + S }, cost: edge + Math.abs(x0 - (p.x - S / 2)) + Math.abs(y0 - (p.y - S / 2)) });
      }
    }
    return out.sort((a, b) => a.cost - b.cost);
  });
  let best: Rect[] | null = null;
  let bestCost = Infinity;
  let budget = 150000;
  const pick: Rect[] = [];
  const go = (k: number, cost: number): void => {
    if (budget-- <= 0 || cost >= bestCost) return;
    if (k === n) { bestCost = cost; best = pick.slice(); return; }
    for (const o of opts[k]!) {
      if (cost + o.cost >= bestCost) break;
      if (pick.some((q) => hit(o.r, q))) continue;
      pick.push(o.r);
      go(k + 1, cost + o.cost);
      pick.pop();
    }
  };
  go(0, 0);
  if (!best) return null;
  const found: Rect[] = best;
  const res: Rect[] = new Array<Rect>(n);
  order.forEach((i, k) => { res[i] = found[k]!; });
  return res;
}

interface LabelCand { rect: Rect; form: LabelForm; text: string; px: number; score: number }

export function rankLayout(input: readonly RankLayoutInput[], w: number, h: number): RankLayout {
  // Two blocks of which one is a name line keep more space, so a number never reads as part of a name ("3 2 Lee")
  let tagGap = LABEL_GAP;
  const gapOf = (a: { form: LabelForm }, b: { form: LabelForm }): number => (a.form === 'rank' && b.form === 'rank' ? tagGap : 8);
  const items = input.slice(0, RANK_MAX);
  const f = frame(w, h);
  const origin = { x: RANK_PAD, y: h - RANK_PAD };
  const xEnd = { x: w - 10, y: origin.y };
  const yEnd = { x: origin.x, y: 12 };
  const n = items.length;

  // Places: x by rank (evenly spaced, place 1 at the right), y linear in the value between the last and the first
  const first = n ? items[0]!.value : 0;
  const last = n ? items[n - 1]!.value : 0;
  const step = n > 1 ? (f.right - f.left) / (n - 1) : 0;
  const pts = items.map((it, i) => {
    const t = rankShare(it.value, first, last, n);
    return { t, x: n > 1 ? f.right - i * step : f.right, y: f.bottom - t * (f.bottom - f.top), r: i === 0 ? 7 : 5 };
  });
  const rev = pts.slice().reverse();
  const curve = monotoneCurve(rev.map((p) => p.x), rev.map((p) => p.y));

  // Tap targets: separate ones when the search finds them; otherwise points whose centred squares overlap share the target of
  // the first of them (the board cycles through the points of a shared target on taps)
  const lead: number[] = [];
  let targets: (Rect | null)[];
  const sep = separateTargets(pts, w, h);
  if (sep) {
    targets = sep;
    pts.forEach((_, i) => lead.push(i));
  } else {
    const squares: Rect[] = pts.map((p) => {
      const x0 = Math.min(Math.max(0, p.x - MIN_TARGET / 2), w - MIN_TARGET);
      const y0 = Math.min(Math.max(0, p.y - MIN_TARGET / 2), h - MIN_TARGET);
      return { x0, y0, x1: x0 + MIN_TARGET, y1: y0 + MIN_TARGET };
    });
    const leads: number[] = [];
    pts.forEach((_, i) => {
      const l = leads.find((j) => hit(squares[i]!, squares[j]!));
      if (l === undefined) { leads.push(i); lead.push(i); } else lead.push(l);
    });
    targets = squares.map((q, i) => (lead[i] === i ? q : null));
  }

  // ---- Labels. The free area: inside the board and off the axes
  const bounds: Rect = { x0: origin.x + 4, y0: 2, x1: w - 3, y1: origin.y - 4 };
  const dotBoxes = pts.map((p): Rect =>
    ({ x0: p.x - p.r - LINE_PAD, y0: p.y - p.r - LINE_PAD, x1: p.x + p.r + LINE_PAD, y1: p.y + p.r + LINE_PAD }));
  // The line as dense samples (x rising), for the "words over the line" test
  const dense: Pt[] = curve.length > 1 ? monotoneCurve(rev.map((p) => p.x), rev.map((p) => p.y), 48) : [];
  const onLine = (r: Rect): boolean => {
    if (dense.length < 2) return false;
    const x0 = r.x0 - LINE_PAD, x1 = r.x1 + LINE_PAD, y0 = r.y0 - LINE_PAD, y1 = r.y1 + LINE_PAD;
    let lo = 0, hi = dense.length;
    while (lo < hi) { const c = (lo + hi) >> 1; if (dense[c]!.x < x0) lo = c + 1; else hi = c; }
    // Each segment's box against the grown rectangle (the segments are short, so their box is tight)
    for (let k = Math.max(1, lo); k < dense.length; k++) {
      const a = dense[k - 1]!, b = dense[k]!;
      if (a.x > x1) break;
      if (b.x >= x0 && Math.max(a.y, b.y) >= y0 && Math.min(a.y, b.y) <= y1) return true;
    }
    return false;
  };
  const inside = (r: Rect): boolean => r.x0 >= bounds.x0 && r.x1 <= bounds.x1 && r.y0 >= bounds.y0 && r.y1 <= bounds.y1;
  const cleanAt = (r: Rect): boolean => inside(r) && !dotBoxes.some((q) => hit(r, q)) && !onLine(r);

  // Names are cut early so a block fits right next to its dot (the full name is in the detail on a tap)
  const fullRoom = Math.max(84, Math.min(150, (w - 40) * 0.42));
  // A name cut down to (almost) nothing ("1…", "1  L…") says less than the rank number: such blocks are dropped
  const cutAway = (c: LabelCand): boolean => /^\S+(\s+\S?)?…/.test(c.text);
  // The tightest boards: the viewer's number stands without its mark (the mark is in the detail line)
  let plainTags = false;
  // Candidates for one point in one form: blocks on a grid around the dot; clean ones only (on the board, off every dot and
  // off the line), scored by the distance from their dot (words nearer to another dot read as that dot's words); near
  // duplicates are dropped so a search sees real alternatives. `attached` (crowded boards): the words stand straight above or
  // below their dot (their width covers the dot's x); `strict` also keeps them clearly nearer to it than to any other dot
  // (a name line needs no strictness: it starts with its rank number)
  const candidates = (i: number, form: LabelForm, room: number, keepN: number, reach: number, attached = false, strict = attached): LabelCand[] => {
    const p = pts[i]!;
    const it = items[i]!;
    const px = form === 'rank' ? 14 : i === 0 ? 16 : 14;
    // The viewer's name gets some room for its mark on top (a long mark would otherwise eat the name)
    const text = form === 'rank' ? (plainTags ? it.tag.slice(0, it.tag.length - markOf(it.tag).length) : it.tag)
      : fitName(it.name, px, room / 1.05 + 0.6 * labelWidth(markOf(it.name), px));
    const bh = form === 'full' ? BLOCK_H : form === 'name' ? NAME_H : TAG_H;
    const lw = Math.ceil(Math.max(labelWidth(text, px) * 1.05, form === 'full' ? labelWidth(it.sub, 12) : 0));
    // (a name line on the fine grid too, v3.9: beside a steep line its place is only a few px wide)
    const grid = form === 'full' ? 4 : 2;
    const out: LabelCand[] = [];
    // Only where a block can stand at all: on the board, and as near to its dot as attachedTo wants it (half of the places are not)
    const from = (start: number, least: number): number => start + Math.max(0, Math.ceil((least - start) / grid)) * grid;
    const yMin = from(Math.floor(p.y - bh - reach), Math.max(bounds.y0, p.y - p.r - ATTACH_GAP - bh));
    const yMax = Math.min(p.y + reach, bounds.y1 - bh, p.y + p.r + ATTACH_GAP);
    const xMin = from(Math.floor(p.x - lw - reach), Math.max(bounds.x0, p.x - (attached ? -2 : ATTACH_X) - lw));
    const xMax = Math.min(p.x + reach, bounds.x1 - lw, p.x + (attached ? -2 : ATTACH_X));
    for (let y0 = yMin; y0 <= yMax; y0 += grid) {
      for (let x0 = xMin; x0 <= xMax; x0 += grid) {
        const rect: Rect = { x0, y0, x1: x0 + lw, y1: y0 + bh };
        if (dotBoxes.some((q) => hit(rect, q)) || !attachedTo(rect, i, pts) || onLine(rect)) continue;
        const own = toRect(rect, p) - p.r;
        let near = Infinity;
        pts.forEach((q, j) => { if (j !== i) near = Math.min(near, toRect(rect, q) - q.r); });
        if (strict && near < own + 5) continue;
        const misread = near < own + 2;
        const score = own * own / 25 + own + (misread ? (form === 'rank' ? 200 : 60) : 0)
          + (form === 'name' ? (i === 0 ? 250 : 120) : 0);
        out.push({ rect, form, text, px, score });
      }
    }
    out.sort((a, b) => a.score - b.score);
    const kept: LabelCand[] = [];
    const apart = form === 'rank' ? 5 : 10;
    for (const c of out) {
      if (kept.some((k) => Math.abs(k.rect.x0 - c.rect.x0) < apart && Math.abs(k.rect.y0 - c.rect.y0) < apart)) continue;
      kept.push(c);
      if (kept.length >= keepN) break;
    }
    return kept;
  };

  // A depth-first search over the candidates of each point (best rank first) with branch and bound: no two blocks may touch,
  // and words of a lower rank standing higher than those of a better rank cost extra (the board reads top down)
  const search = (cands: LabelCand[][], budget0: number): LabelCand[] | null => {
    let best: LabelCand[] | null = null;
    let bestCost = Infinity;
    let budget = budget0;
    const pick: LabelCand[] = [];
    const go = (k: number, cost: number): void => {
      if (budget-- <= 0 || cost >= bestCost) return;
      if (k === cands.length) { bestCost = cost; best = pick.slice(); return; }
      for (const c of cands[k]!) {
        if (cost + c.score >= bestCost) break;
        if (pick.some((q) => hit(c.rect, q.rect, gapOf(c, q)))) continue;
        const above = c.form === 'rank' ? 0
          : pick.filter((q) => q.form !== 'rank' && c.rect.y0 + c.rect.y1 < q.rect.y0 + q.rect.y1 - 4).length;
        pick.push(c);
        go(k + 1, cost + c.score + above * 45);
        pick.pop();
      }
    };
    go(0, 0);
    return best;
  };

  let chosen: LabelCand[] | null = null;
  // Few points: each point gets the best form that fits at its dot (full block, name line, the same with an earlier cut, or
  // only its rank number), all chosen together
  if (n <= 5) {
    const keepN = n <= 3 ? 24 : n <= 4 ? 14 : 9;
    chosen = search(pts.map((_, i) => {
      // (a name that fits the shorter room too gives the same places again)
      const it = items[i]!, px = i === 0 ? 16 : 14, short = fullRoom * 0.7;
      const cut = (room: number): string => fitName(it.name, px, room / 1.05 + 0.6 * labelWidth(markOf(it.name), px));
      const words = (cut(short) === cut(fullRoom) ? [fullRoom] : [fullRoom, short]).flatMap((room, k) =>
        [...candidates(i, 'full', room, keepN, 40), ...candidates(i, 'name', room, keepN, 40)]
          .map((c) => ({ ...c, score: c.score + k * 40 })));
      const named = words.filter((c) => !cutAway(c));
      const tags = candidates(i, 'rank', 0, keepN, 24).map((c) => ({ ...c, score: c.score + (i === 0 ? 900 : 400) }));
      return [...named, ...tags].sort((a, b) => a.score - b.score);
    }), 300000);
  }
  if (!chosen && n > 0) {
    // Crowded: first the rank number at every dot, then names where they fit cleanly (place 1, the viewer, then by rank);
    // a point that gets its name line drops its number (the name line starts with it). When the viewer's marked number finds
    // no free place either, the search runs again with the plain number
    let tagCands: LabelCand[][] = [];
    let tags: LabelCand[] | null = null;
    for (const [g, plain] of [[LABEL_GAP, false], [TAG_GAP_MIN, false], [LABEL_GAP, true], [TAG_GAP_MIN, true]] as const) {
      tagGap = g;
      plainTags = plain;
      tagCands = pts.map((_, i) => candidates(i, 'rank', 0, 12, 24, true));
      tags = search(tagCands, 150000);
      if (!tags) {
        tagCands = pts.map((_, i) => candidates(i, 'rank', 0, 12, 28, true, false));
        tags = search(tagCands, 150000);
      }
      if (!tags) {
        tagCands = pts.map((_, i) => candidates(i, 'rank', 0, 12, 30));
        tags = search(tagCands, 150000);
      }
      if (tags) break;
    }
    const placed: LabelCand[] = tags ?? pts.map((_, i) => candidates(i, 'rank', 0, 1, 30)[0] ?? {
      rect: { x0: pts[i]!.x + 8, y0: pts[i]!.y - 22, x1: pts[i]!.x + 8 + labelWidth(items[i]!.tag, 14), y1: pts[i]!.y - 7 },
      form: 'rank' as const, text: items[i]!.tag, px: 14, score: 1e6,
    });
    const selfAt = items.findIndex((it) => it.self);
    const prio = [0, ...(selfAt > 0 ? [selfAt] : []), ...pts.map((_, i) => i).filter((i) => i !== 0 && i !== selfAt)];
    const room = Math.min(fullRoom, 110);
    // Words of point i at `c`, moving other points' numbers out of the way when another free place of theirs exists; null when
    // something else (another name, or a number that cannot move) is in the way
    const fit = (i: number, c: LabelCand): Map<number, LabelCand> | null => {
      const moves = new Map<number, LabelCand>([[i, c]]);
      const at = (j: number): LabelCand => moves.get(j) ?? placed[j]!;
      for (let j = 0; j < placed.length; j++) {
        if (j === i || !hit(c.rect, at(j).rect, gapOf(c, at(j)))) continue;
        if (at(j).form !== 'rank') return null;
        const alt = tagCands[j]!.find((q) => pts.every((_, k) => k === j || !hit(q.rect, at(k).rect, gapOf(q, at(k)))));
        if (!alt) return null;
        moves.set(j, alt);
      }
      return moves;
    };
    for (const i of prio) {
      // Close to its own dot only (reach 30) and never nearer to another dot: words further away would not read as this dot's
      const options = [...candidates(i, 'full', room, 80, 30, true, false), ...candidates(i, 'name', room, 80, 30, true, false)]
        .filter((c) => !cutAway(c) && (c.score < 100 || (c.form === 'name' && c.score < 260)))
        .sort((a, b) => a.score - b.score);
      for (const c of options) {
        const moves = fit(i, c);
        if (!moves) continue;
        for (const [j, q] of moves) placed[j] = q;
        break;
      }
    }
    chosen = placed;
  }
  const picked: LabelCand[] = chosen ?? [];

  const labels: RankLabel[] = picked.map((c, i) => {
    const p = pts[i]!;
    const left = (c.rect.x0 + c.rect.x1) / 2 < p.x;
    const up = (c.rect.y0 + c.rect.y1) / 2 < p.y;
    const side: LabelSide = up ? (left ? 'ul' : 'ur') : (left ? 'll' : 'lr');
    const firstY = c.form === 'rank' ? c.rect.y0 + 12 : c.rect.y0 + 13;
    return {
      side, form: c.form, compact: c.form !== 'full', nameShown: c.text, x: left ? c.rect.x1 : c.rect.x0, nameY: firstY,
      subY: c.rect.y0 + 28, anchor: left ? 'end' : 'start', px: c.px, rect: c.rect, clean: cleanAt(c.rect),
    };
  });

  // Grow a target to cover its own words when that touches no other target, no other point's words and no other dot
  const finals: (Rect | null)[] = targets.slice();
  targets.forEach((tg, i) => {
    if (!tg) return;
    const lr = labels[i]!.rect;
    const grown: Rect = {
      x0: Math.max(0, Math.min(tg.x0, lr.x0 - 4)),
      y0: Math.max(0, Math.min(tg.y0, lr.y0 - 4)),
      x1: Math.min(w, Math.max(tg.x1, lr.x1 + 4)),
      y1: Math.min(h, Math.max(tg.y1, lr.y1 + 4)),
    };
    const free = finals.every((o, j) => j === i || !o || !hit(grown, o))
      && labels.every((o, j) => lead[j] === i || !hit(grown, o.rect))
      && dotBoxes.every((o, j) => lead[j] === i || !hit(grown, o));
    if (free) finals[i] = grown;
  });

  const spots: RankSpot[] = pts.map((p, i) => ({
    t: p.t, x: p.x, y: p.y, r: p.r, label: labels[i]!, lead: lead[i]!, target: finals[i] ?? null,
  }));
  return { w, h, origin, xEnd, yEnd, curve, spots };
}
