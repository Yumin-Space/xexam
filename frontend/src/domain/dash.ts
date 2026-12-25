// v2.5 / v2.6: pure helpers of the Home dashboard.
import type { Dashboard, WrongBank, WrongItem } from '../api/dashboard.ts';
import type { Question } from '../types/api.ts';
import { shown, type Lang } from './language.ts';
import { shownName, type NamedUser } from './user-name.ts';

/**
 * The name the greeting uses: the display name when the user has one; else (not set yet) the old rule, the part of the login
 * before the first "@" (a plain username is kept as it is)
 */
export function greetName(user: NamedUser): string {
  const chosen = (user.displayName ?? '').trim();
  if (chosen) return shownName(user);
  const name = String(user.username ?? '').trim();
  const at = name.indexOf('@');
  if (at < 0) return name;
  return name.slice(0, at).trim() || name;
}

/** How many places the most-missed board has (the server sends at most this many) */
export const PODIUM_PLACES = 5;

/** Left-to-right order of the places: place 1 in the middle (the vertex), the next two beside it, 4 and 5 at the edges */
export const PODIUM_ORDER: readonly number[] = [4, 2, 1, 3, 5];

export interface WrongRow {
  /** 1-based place after unknown ids were skipped */
  rank: number;
  id: string;
  bankId: number;
  sheet: string;
  wrong: number;
  attempts: number;
  /** The full stem in the wanted language, whitespace kept (the page shows it with line breaks) */
  stem: string;
  /** The language that stem and answer are actually in (the wanted one, or the question's own when it has no translation) */
  lang: Lang;
  /** The correct answer in the wanted language, one line each: "B. text" per correct option, "item → choice" per hotspot item */
  answer: string[];
}

/** What the board needs from the loaded bank */
export interface QuestionSource {
  questions: ReadonlyArray<Question>;
}

// One index per loaded question list: Home resolves every practised bank's board in one paint
const indexes = new WeakMap<ReadonlyArray<Question>, ReadonlyMap<string, Question>>();
function questionIndex(questions: ReadonlyArray<Question>): ReadonlyMap<string, Question> {
  let index = indexes.get(questions);
  if (!index) indexes.set(questions, index = new Map(questions.map((q) => [q.id, q])));
  return index;
}

/**
 * Resolves the server's ids against the loaded bank; an id the client does not know (not loaded, retired) is skipped and
 * the board shrinks (places are numbered again). The stem comes through `shown()`, so it is in `lang` when the question
 * has it and in its own base language otherwise.
 */
export function wrongRows(items: readonly WrongItem[], bank: QuestionSource | null | undefined, lang: Lang): WrongRow[] {
  if (!bank) return [];
  const byId = questionIndex(bank.questions);
  const rows: WrongRow[] = [];
  for (const it of items) {
    if (rows.length >= PODIUM_PLACES) break;
    const q = byId.get(it.questionId);
    if (!q) continue;
    const v = shown(q, lang);
    rows.push({
      rank: rows.length + 1, id: q.id, bankId: it.bankId, sheet: q.sheet, wrong: it.wrong, attempts: it.attempts,
      stem: v.stem.replace(/\r\n?/g, '\n').trim(),
      lang: v.lang,
      answer: answerLines(q, lang),
    });
  }
  return rows;
}

/** The boards the server sent; from a server that sends one mixed list, that list split by bank */
export function wrongBanks(top: Dashboard['wrongTop']): readonly WrongBank[] {
  if (top.banks) return top.banks;
  const ids = [...new Set(top.items.map((i) => i.bankId))];
  return ids.map((bankId) => ({ bankId, items: top.items.filter((i) => i.bankId === bankId) }));
}

/** The bank the viewer chose for the board, and the bank that was the latest practised one then */
export interface BoardChoice {
  bankId: number;
  latest: number;
}

/**
 * The bank on the board (`banks` = the latest practised first): the chosen one while it is still there and the latest
 * practised bank is the one it was chosen beside, else the latest; null when nothing was practised yet
 */
export function boardBank(banks: readonly WrongBank[], choice: BoardChoice | null): WrongBank | null {
  const latest = banks[0];
  if (!latest) return null;
  return (choice?.latest === latest.bankId && banks.find((b) => b.bankId === choice.bankId)) || latest;
}

/** The rows in left-to-right order (4, 2, 1, 3, 5), also the tab order of the points; missing places are left out */
export function podiumOrder<T extends { rank: number }>(rows: readonly T[]): T[] {
  const byRank = new Map(rows.map((r) => [r.rank, r]));
  const out: T[] = [];
  for (const rank of PODIUM_ORDER) {
    const r = byRank.get(rank);
    if (r) out.push(r);
  }
  return out;
}

// ---------------------------------------------------------------- the chalk curve (v2.6 parabola; v3.2 heights by count)

/** Height of the board: phones / wider boards (px) */
export const BOARD_H_PHONE = 200;
export const BOARD_H_WIDE = 220;
/** A board this wide or wider uses the taller height */
export const BOARD_WIDE_FROM = 400;
/** The tap target over each point (px): at least 44 wide, tall enough to cover the number above and the label below */
export const TARGET_W = 44;
export const TARGET_UP = 30;
export const TARGET_DOWN = 32;
/** Font sizes of the chalk texts (px): the place number (place 1 a little bigger) and the misses label */
export const NUM_PX = 14;
export const NUM1_PX = 16;
export const LABEL_PX = 12;
/** Font sizes a long misses label may step down to before it moves under its dot */
export const LABEL_SIZES: readonly number[] = [12, 11, 10];

export interface Box2 {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CurvePlace {
  rank: number;
  /** The point (its height follows the miss count) */
  x: number;
  y: number;
  /** Dot radius (place 1 a little bigger) */
  r: number;
  /** Baseline of the place number above the dot, centred on numX (centred, or leaning a few px off the line) */
  numY: number;
  numX: number;
  /** Anchor point, text-anchor and baseline of the misses label */
  labelX: number;
  labelY: number;
  anchor: 'start' | 'middle' | 'end';
  /** Font size of the label (a long label beside a dot may be a step smaller) */
  labelPx: number;
  /** The label's estimated box (for the layout rules and tests) */
  labelBox: Box2;
  /** The tap target, board coordinates */
  target: Box2;
}

export interface BoardLayout {
  w: number;
  h: number;
  /** The smooth chalk curve through the existing points (sampled), a little longer than the outer points */
  curve: { x: number; y: number }[];
  /** One entry per existing place, by rank */
  places: CurvePlace[];
}

/**
 * A rough width (px) of a chalk label in the system font: CJK glyphs are one em, digits and Latin letters a little more than
 * half, plus a safety margin. Used to keep labels on the board and apart; real text is never wider than this guess.
 */
export function labelWidth(text: string, px: number): number {
  let em = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0x2e80) em += 1;
    else if (ch === ' ') em += 0.3;
    else if (/[mwMW]/.test(ch)) em += 0.85;
    else em += 0.58;
  }
  return Math.ceil(em * px);
}

const PARA_TOP = 36;
const PARA_BOTTOM_GAP = 38;
/** The height fraction of the fewest misses (the most stand at 1): low, but with room under the dot for its label */
export const HEIGHT_FLOOR = 0.15;
/** The curve runs a little past the outer points so it reads as a function, not a polyline (fraction of the half width) */
const PARA_DX_MAX = 0.04;

/** The counts the loading skeleton (and a call without counts) uses: all five places, the old parabola shape */
const SKELETON_COUNTS: Readonly<Record<number, number>> = { 1: 4, 2: 3, 3: 3, 4: 0, 5: 0 };

/**
 * A smooth curve through the knots (x strictly rising): a monotone cubic Hermite spline (Fritsch-Carlson), so it never
 * overshoots between two points and is flat at a local extreme. It runs `ext` px past each outer knot along the end tangent,
 * sampled about every `step` px, and stays between yMin and yMax.
 */
function smoothCurve(kx: number[], ky: number[], ext: number, step: number, yMin: number, yMax: number): { x: number; y: number }[] {
  const n = kx.length;
  const clampY = (y: number): number => Math.min(yMax, Math.max(yMin, y));
  if (n === 0) return [];
  const d: number[] = [];
  for (let i = 0; i + 1 < n; i++) d.push((ky[i + 1]! - ky[i]!) / (kx[i + 1]! - kx[i]!));
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = n > 1 ? d[0]! : 0;
  m[n - 1] = n > 1 ? d[n - 2]! : 0;
  for (let i = 1; i + 1 < n; i++) m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i + 1 < n; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i]! / d[i]!, b = m[i + 1]! / d[i]!, s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]!; m[i + 1] = t * b * d[i]!; }
  }
  const at = (x: number): number => {
    if (x <= kx[0]!) return ky[0]! + m[0]! * (x - kx[0]!);
    if (x >= kx[n - 1]!) return ky[n - 1]! + m[n - 1]! * (x - kx[n - 1]!);
    let i = 0;
    while (x > kx[i + 1]!) i++;
    const hh = kx[i + 1]! - kx[i]!, t = (x - kx[i]!) / hh, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ky[i]! + (t3 - 2 * t2 + t) * hh * m[i]! + (-2 * t3 + 3 * t2) * ky[i + 1]! + (t3 - t2) * hh * m[i + 1]!;
  };
  const x0 = kx[0]! - ext, x1 = kx[n - 1]! + ext;
  const count = Math.max(8, Math.ceil((x1 - x0) / step));
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const x = x0 + ((x1 - x0) * i) / count;
    out.push({ x, y: clampY(at(x)) });
  }
  return out;
}

const boxHit = (a: Box2, b: Box2): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Geometry of the board for a width. The five slots stand left to right as 4, 2, 1, 3, 5 (place 1 in the middle); the HEIGHT of
 * each point follows its miss count on a log scale that fills the board: h = (ln(1+c) - ln(1+min)) / (ln(1+max) - ln(1+min)),
 * drawn at the fraction f = 0.15 + 0.85 * h of the depth (y = top + depth * (1 - f)), so the most misses stand at the top, the
 * fewest low with room left for their label, one large count does not squash the rest into a needle, equal counts stand
 * equally high and place 1 is never lower than another; with every count equal all stand in the middle. The chalk line is a
 * smooth curve through the points.
 * `counts[rank]` is the miss count of each existing place (omitted: the five-place skeleton shape; a rank missing from
 * `counts` has no place and is not returned). `labels[rank]` is the misses label of each place (for the width guess).
 */
export function boardLayout(
  width: number,
  labels: Readonly<Record<number, string>> = {},
  counts: Readonly<Record<number, number>> = SKELETON_COUNTS,
): BoardLayout {
  const w = Math.max(200, Math.round(width));
  const h = w >= BOARD_WIDE_FROM ? BOARD_H_WIDE : BOARD_H_PHONE;
  const pad = Math.max(32, Math.round(w * 0.11));
  const cx = w / 2;
  const half = cx - pad;
  const depth = h - PARA_BOTTOM_GAP - PARA_TOP;
  const slots = PODIUM_ORDER.map((rank, slot) => ({ rank, slot })).filter((s) => counts[s.rank] !== undefined);
  const logOf = (rank: number): number => Math.log1p(Math.max(0, counts[rank]!));
  const logs = slots.map((s) => logOf(s.rank));
  const lo = Math.min(...logs), span = Math.max(...logs) - lo;
  const pts = slots.map(({ rank, slot }) => {
    const u = (slot - 2) / 2;
    const f = span > 0 ? HEIGHT_FLOOR + (1 - HEIGHT_FLOOR) * ((logOf(rank) - lo) / span) : 0.5;
    return { rank, u, x: cx + u * half, y: PARA_TOP + depth * (1 - f) };
  });
  const ordered = [...pts].sort((a, b) => a.x - b.x);
  const curve = smoothCurve(
    ordered.map((p) => p.x), ordered.map((p) => p.y),
    ordered.length === 1 ? half / 2 : PARA_DX_MAX * half, 6, 4, h - 4,
  );
  // The curve sampled about every 1.5 px for the collision tests below
  const dense: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < curve.length; i++) {
    const a = curve[i]!, b = curve[i + 1]!;
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.5));
    for (let j = 0; j < k; j++) dense.push({ x: a.x + ((b.x - a.x) * j) / k, y: a.y + ((b.y - a.y) * j) / k });
  }
  if (curve.length) dense.push(curve[curve.length - 1]!);
  // (the samples are 1.5 px apart, so the clearance is checked 1 px wider than asked)
  const touchesCurve = (b: Box2, clear: number): boolean => {
    const gap = clear + 1;
    return dense.some((p) => p.x > b.x - gap && p.x < b.x + b.w + gap && p.y > b.y - gap && p.y < b.y + b.h + gap);
  };
  const offBoard = (b: Box2, margin: number): boolean => b.x < margin || b.y < 0 || b.x + b.w > w - margin || b.y + b.h > h;

  const radius = (rank: number): number => (rank === 1 ? 7 : 5);
  const rings: Box2[] = pts.map((p) => {
    const rr = radius(p.rank) + 8;
    return { x: p.x - rr, y: p.y - rr, w: 2 * rr, h: 2 * rr };
  });
  const numBoxAt = (rank: number, x: number, y: number): Box2 => {
    const px = rank === 1 ? NUM1_PX : NUM_PX;
    return { x: x - px * 0.35, y: y - px * 0.75, w: px * 0.7, h: px * 0.75 };
  };

  // The place numbers: above the dot, centred when the line allows, else leaning outward (then inward) a few px; as a last
  // resort under the dot
  const nums = new Map<number, { x: number; y: number; box: Box2 }>();
  for (const p of pts) {
    const r = radius(p.rank), side = Math.sign(p.u) || 1;
    const tries: [number, number][] = [0, 5, 9, 14, -5, -9, -14].map((dx) => [p.x + side * dx, p.y - r - 11]);
    tries.push([p.x, p.y + r + 20], [p.x + side * 8, p.y + r + 20], [p.x - side * 8, p.y + r + 20]);
    let best = tries[0]!, bestScore = Infinity;
    for (const [nx, ny] of tries) {
      const b = numBoxAt(p.rank, nx, ny);
      let score = offBoard(b, 0) ? 100 : 0;
      if (touchesCurve(b, 3)) score += 1;
      for (const ring of rings) if (boxHit(ring, b)) score += 1;
      if (score < bestScore) { bestScore = score; best = [nx, ny]; }
      if (score === 0) break;
    }
    nums.set(p.rank, { x: best[0], y: best[1], box: numBoxAt(p.rank, best[0], best[1]) });
  }

  // The misses labels, one place at a time (rank 1 first). Candidates in order of preference: centred under the dot, beside
  // it (outer side, then inner side), slid under it; then one and two lines lower, then above the dot's shoulders. Each tier
  // is tried at 12, then 11, then 10 px. A candidate is clean when it stays on the board, off the chalk line, the dots'
  // rings, every place number and every label already placed, and reads as its own dot's; if none is clean the one with
  // the fewest clashes wins.
  type Cand = { dx: number; dy: number; anchor: CurvePlace['anchor']; beside: boolean };
  const nearerOther = (p: { rank: number; x: number; y: number }, b: Box2): boolean => {
    const mx = b.x + b.w / 2, my = b.y + b.h / 2;
    const own = Math.hypot(mx - p.x, my - p.y);
    return pts.some((q) => q.rank !== p.rank && Math.hypot(mx - q.x, my - q.y) < own);
  };
  const placeLabels = (order: typeof pts): { places: CurvePlace[]; besideOf: Map<number, boolean>; score: number } => {
  const labelBoxes: Box2[] = [];
  const besideOf = new Map<number, boolean>();
  const places: CurvePlace[] = [];
  let total = 0;
  for (const p of order) {
    const r = radius(p.rank), side = Math.sign(p.u), gap = r + 12;
    const text = labels[p.rank] ?? '';
    const o = side || 1;                                     // the outward direction (place 1: right first)
    const beside: Cand[] = [
      { dx: o * gap, dy: 4, anchor: o < 0 ? 'end' : 'start', beside: true },
      { dx: -o * gap, dy: 4, anchor: o < 0 ? 'start' : 'end', beside: true },
    ];
    const under = (line: number): Cand[] => {
      const dy = r + line + (p.rank === 1 ? 3 : 0);
      // Centred under the dot, else slid a little (inward first) when a neighbour's label or the line is in the way
      const c: Cand[] = [0, -o * 8, o * 8, -o * 16, o * 16, -o * 24, o * 24].map((dx) => ({ dx, dy, anchor: 'middle' as const, beside: false }));
      c.push({ dx: -side * 2 || 2, dy, anchor: side < 0 ? 'start' : 'end', beside: false });
      c.push({ dx: side * 2 || -2, dy, anchor: side < 0 ? 'end' : 'start', beside: false });
      return c;
    };
    // Above the dot's shoulders (beside the number): where a narrow peak leaves no room under or beside the dot
    const above: Cand[] = [
      { dx: o * gap, dy: -r - 6, anchor: o < 0 ? 'end' : 'start', beside: false },
      { dx: -o * gap, dy: -r - 6, anchor: o < 0 ? 'start' : 'end', beside: false },
    ];
    // Tiers, nearest spots first; inside a tier every spot is tried at the full size before any spot at a smaller one (one
    // board should not mix sizes when a full-size spot nearby is clean)
    // Centred under the dot reads best (like a chart's value), then beside it, then slid under it
    const near = under(20);
    const tiers: Cand[][] = [[near[0]!, ...beside, ...near.slice(1)], under(34), above, under(48)];
    const num = nums.get(p.rank)!;
    let best: { cand: Cand; px: number; box: Box2; lx: number; ly: number } | null = null, bestScore = Infinity;
    search: for (const tier of tiers) {
      for (const px of LABEL_SIZES) {
        for (const cand of tier) {
          const lw = labelWidth(text, px);
          const lx = p.x + cand.dx, ly = p.y + cand.dy;
          const left = cand.anchor === 'start' ? lx : cand.anchor === 'end' ? lx - lw : lx - lw / 2;
          const box = { x: left, y: ly - px + 2, w: lw, h: px + 2 };
          let score = offBoard(box, 2) ? 100 : 0;
          if (touchesCurve(box, 2)) score += 1;
          for (const ring of rings) if (boxHit(ring, box)) score += 1;
          for (const q of nums.values()) if (boxHit({ x: q.box.x - 1, y: q.box.y - 1, w: q.box.w + 2, h: q.box.h + 2 }, box)) score += 1;
          for (const lb of labelBoxes) if (boxHit({ x: lb.x - 2, y: lb.y - 1, w: lb.w + 4, h: lb.h + 2 }, box)) score += 1;
          // A label must read as its own dot's: its middle nearer to that dot than to any other (two "1 miss" side by side
          // between two dots would be ambiguous); a light penalty, so it never wins over a real clash
          if (nearerOther(p, box)) score += 0.01;
          if (score < bestScore) { bestScore = score; best = { cand, px, box, lx, ly }; }
          if (score === 0) break search;
        }
      }
    }
    const b = best!;
    total += bestScore;
    labelBoxes.push(b.box);
    besideOf.set(p.rank, b.cand.beside);
    places.push({
      rank: p.rank, x: p.x, y: p.y, r, numY: num.y, numX: num.x,
      labelX: b.lx, labelY: b.ly, anchor: b.cand.anchor, labelPx: b.px, labelBox: b.box,
      target: { x: 0, y: 0, w: 0, h: 0 },
    });
  }
  return { places, besideOf, score: total };
  };
  // The greedy pass depends on the order, so a few orders are tried (the first clean one wins, else the fewest clashes)
  const orders = [[...pts].sort((a, b) => a.rank - b.rank), ordered, [...ordered].reverse(), [...pts].sort((a, b) => b.rank - a.rank)];
  let chosen = placeLabels(orders[0]!);
  for (const o of orders.slice(1)) {
    if (chosen.score === 0) break;
    const r = placeLabels(o);
    if (r.score < chosen.score) chosen = r;
  }
  const { places, besideOf } = chosen;

  // The tap targets: 44 px around the dot, widened over a label beside it so a tap on the words picks too, but never into
  // another place's target (clamped one place at a time)
  const targets = new Map<number, Box2>();
  for (const q of places) {
    const x0 = Math.max(0, q.x - TARGET_W / 2), x1 = Math.min(w, q.x + TARGET_W / 2);
    targets.set(q.rank, { x: x0, y: q.y - TARGET_UP, w: x1 - x0, h: TARGET_UP + TARGET_DOWN });
  }
  for (const q of places) {
    let t = targets.get(q.rank)!;
    if (besideOf.get(q.rank)) {
      let x0 = Math.max(0, Math.min(t.x, q.labelBox.x - 2)), x1 = Math.min(w, Math.max(t.x + t.w, q.labelBox.x + q.labelBox.w + 2));
      for (const [rk, o2] of targets) {
        if (rk === q.rank || o2.y >= t.y + t.h || t.y >= o2.y + o2.h) continue;
        if (o2.x >= t.x + t.w) x1 = Math.min(x1, o2.x);
        else if (o2.x + o2.w <= t.x) x0 = Math.max(x0, o2.x + o2.w);
      }
      t = { ...t, x: x0, w: x1 - x0 };
      targets.set(q.rank, t);
    }
    q.target = t;
  }
  places.sort((a, b) => a.rank - b.rank);
  return { w, h, curve, places };
}

/**
 * The width a Home board will most likely have in a window of this size (page, column and card paddings of dashboard.css), so that the
 * first draw is already the right one; a wrong guess only costs a second draw.
 */
export function boardWidthIn(vw: number, vh: number): number {
  const phone = vw <= 600 || (vw > vh && vh <= 500);
  const page = vw - (vw <= 480 ? 24 : 40);
  const card = vw >= 900 ? (Math.min(1080, page) - 24) / 2 : Math.min(560, page);
  return Math.max(200, Math.round(card - (phone ? 28 : 52)));
}

/** The pick after a click on a point: the same point again unpins it */
export const togglePin = (pinned: string | null, id: string): string | null => (pinned === id ? null : id);

/** The point whose question the detail region shows: the hovered / focused one while there is one, else the pinned one */
export const detailId = (hover: string | null, pinned: string | null): string | null => hover ?? pinned;

/**
 * The one line the leaderboard shows besides its rows: with nobody ranked only the invitation to answer (an empty install
 * would otherwise say "nobody has answered" and "you have not answered" one under the other); with others ranked the
 * invitation for a viewer who is not; else nothing. `empty` only for a board without rows that still ranks the viewer.
 */
export function rankNote(topCount: number, meRank: number | null): 'noneYou' | 'empty' | null {
  if (meRank === null) return 'noneYou';
  return topCount > 0 ? null : 'empty';
}

/** The correct answer of a question as text lines in the wanted language (see WrongRow.answer) */
export function answerLines(q: Question, lang: Lang): string[] {
  const v = shown(q, lang);
  if (q.kind === 'hotspot') {
    return (q.answer as number[]).map((j, i) => `${v.itemText(i).trim()} → ${v.choiceText(i, j).trim()}`);
  }
  const keys = new Set((q.answer as string[]).map(String));
  return q.options.flatMap((o, i) => (keys.has(o.key) ? [`${o.key}. ${v.optionText(i).trim()}`] : []));
}
