// v3.2 leaderboard layout (owner rules): up to 5 points, x by rank (place 1 far right, the last place far left, evenly
// spaced), y linear in the value between the last and the first, a monotone line through every dot, labels never overlapping
// (each other, a dot, the line) and on the board, one >= 44 px tap target per point, never overlapping.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitName, monotoneCurve, rankLayout, rankShare, RANK_MAX, type Pt, type Rect } from './rank-layout.ts';

/** Owner rule: a block reads as its own dot's: the dot's x within 12 px of the block, the vertical gap to the dot's edge at most
 * 24 px, and the block's centre nearer to its own dot than to any other (by 4 px). Written out here on purpose, not imported. */
function attached(r: Rect, i: number, dots: readonly { x: number; y: number; r: number }[]): string | null {
  const p = dots[i]!;
  if (p.x < r.x0 - 12 || p.x > r.x1 + 12) return `dot x ${p.x.toFixed(0)} is not over or beside the block ${r.x0.toFixed(0)}..${r.x1.toFixed(0)}`;
  const gap = Math.max(r.y0 - p.y, p.y - r.y1, 0) - p.r;
  if (gap > 24) return `the block floats ${gap.toFixed(0)} px from its dot`;
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  const own = Math.hypot(cx - p.x, cy - p.y);
  const j = dots.findIndex((q, k) => k !== i && Math.hypot(cx - q.x, cy - q.y) < own + 4);
  return j >= 0 ? `the block's centre is about as near to dot ${j} as to its own` : null;
}

const NAMES = ['李雷', '韩梅梅', 'Casey', '王小明', 'Admin', 'Riley', '佐藤', 'Morgan', '陈静', 'Sam', 'Extra'];
/** The viewer's mark in the three languages ('dash.rank.nameYou'): the Japanese one is the longest */
const MARKS = ['（你）', ' (you)', '（あなた）'];
const mk = (values: number[], self = -1, mark = '（你）') => values.map((v, i) => ({
  value: v, tag: i === self ? `${i + 1}${mark}` : String(i + 1), name: `${i + 1}  ${NAMES[i]}${i === self ? mark : ''}`, sub: `答对 ${v}`, self: i === self,
}));
const hit = (a: Rect, b: Rect): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const WIDTHS = [288, 320, 360, 430, 640];
const heightOf = (w: number): number => (w >= 400 ? 220 : 200);

/** Distance from a point to a polyline */
function toPolyline(p: Pt, line: readonly Pt[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy));
  }
  return d;
}

/** Does the polyline (densified to 0.5 px steps) pass through the rectangle? */
function lineIn(r: Rect, line: readonly Pt[]): boolean {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2));
    for (let k = 0; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps, y = a.y + ((b.y - a.y) * k) / steps;
      if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1) return true;
    }
  }
  return false;
}

function checkBoard(values: number[], w: number, self = -1, mark = '（你）'): ReturnType<typeof rankLayout> {
  const h = heightOf(w);
  const lay = rankLayout(mk(values, self, mark), w, h);
  const at = `${values.join('/')} at ${w}${self >= 0 ? `, viewer ${self + 1}${mark}` : ''}`;
  const n = Math.min(values.length, RANK_MAX);
  assert.equal(lay.spots.length, n);
  const sp = lay.spots;
  // x by rank: place 1 at the right end, the last at the left end, even steps
  if (n > 1) {
    const step = (sp[0]!.x - sp[n - 1]!.x) / (n - 1);
    assert.ok(step > 0);
    sp.forEach((s, i) => assert.ok(Math.abs(s.x - (sp[0]!.x - i * step)) < 1e-6, `x of place ${i + 1} evenly spaced (${at})`));
    assert.ok(lay.curve.length > n, 'a line through the dots');
  }
  // y linear in the value: the first at the top, the last at the bottom (all equal: one height)
  const first = values[0]!, last = values[n - 1]!;
  const top = Math.min(...sp.map((s) => s.y)), bottom = Math.max(...sp.map((s) => s.y));
  sp.forEach((s, i) => {
    if (n > 1 && first > last) {
      const want = bottom - ((values[i]! - last) / (first - last)) * (bottom - top);
      assert.ok(Math.abs(s.y - want) < 1e-6, `y of place ${i + 1} linear in the value (${at})`);
    } else {
      assert.ok(Math.abs(s.y - sp[0]!.y) < 1e-9, `all equal: one height (${at})`);
    }
    if (i > 0) assert.ok(s.y >= sp[i - 1]!.y - 1e-9, `a lower place never stands higher (${at})`);
  });
  sp.forEach((s, i) => {
    if (n > 1) assert.ok(toPolyline(s, lay.curve) < 0.5, `dot ${i} on the line (${at})`);
    assert.ok(s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= h, `dot ${i} inside the board (${at})`);
    // Words: inside the board, off the axes, off the line and off every dot, never over other words
    const r = s.label.rect;
    assert.ok(s.label.clean, `label ${i} found a clean place (${at})`);
    const loose = attached(s.label.rect, i, sp);
    assert.equal(loose, null, `label ${i} attached to its own dot (${at}): ${loose}`);
    assert.ok(r.x0 >= lay.origin.x && r.y0 >= 0 && r.x1 <= w && r.y1 <= lay.origin.y, `label ${i} inside the board (${at})`);
    assert.ok(!lineIn({ x0: r.x0 - 1, y0: r.y0 - 1, x1: r.x1 + 1, y1: r.y1 + 1 }, lay.curve), `label ${i} off the line (${at})`);
    sp.forEach((o, j) => {
      assert.ok(!hit(r, { x0: o.x - o.r, y0: o.y - o.r, x1: o.x + o.r, y1: o.y + o.r }), `label ${i} off dot ${j} (${at})`);
      if (j > i) assert.ok(!hit(r, o.label.rect), `labels ${i} and ${j} overlap (${at})`);
    });
    // Never a name cut down to its rank number ("1…（あなた）")
    assert.doesNotMatch(s.label.nameShown, /^\d+\s*…/, `label ${i} keeps some of its name (${at})`);
    // Its own tap target, >= 44 px, inside the board, holding the dot, disjoint from every other target
    assert.equal(s.lead, i, `dot ${i} has its own target (${at})`);
    const g = s.target!;
    assert.ok(g, `dot ${i} has a target (${at})`);
    assert.ok(g.x0 >= 0 && g.y0 >= 0 && g.x1 <= w && g.y1 <= h, `target ${i} inside the board (${at})`);
    assert.ok(g.x1 - g.x0 >= 44 - 1e-6 && g.y1 - g.y0 >= 44 - 1e-6, `target ${i} is at least 44 px (${at})`);
    // The dot centre is inside its target (on its edge only for five dots at one height on a phone, see separateTargets)
    assert.ok(s.x >= g.x0 && s.x <= g.x1 && s.y >= g.y0 && s.y <= g.y1, `target ${i} holds its dot (${at})`);
    sp.forEach((o, j) => { if (j > i) assert.ok(!hit(g, o.target!), `targets ${i} and ${j} overlap (${at})`); });
  });
  // Place 1 always shows its name; only the viewer's own place 1 may be the marked number ("1（あなた）") on a tight board
  if (n && !(self === 0 && sp[0]!.label.nameShown === `1${mark}`)) assert.notEqual(sp[0]!.label.form, 'rank', `place 1 shows its name (${at})`);
  return lay;
}

test('rankShare: linear between the last and the first; all equal = mid; one alone = top', () => {
  assert.equal(rankShare(570, 570, 34, 3), 1);
  assert.equal(rankShare(34, 570, 34, 3), 0);
  assert.equal(rankShare(302, 570, 34, 3), 0.5);
  assert.equal(rankShare(5, 5, 5, 3), 0.5);
  assert.equal(rankShare(42, 42, 42, 1), 1);
});

test('monotoneCurve passes through every knot and never overshoots between two', () => {
  const kx = [0, 10, 20, 30, 40], ky = [100, 90, 89, 20, 0];
  const c = monotoneCurve(kx, ky);
  kx.forEach((x, i) => assert.ok(c.some((p) => p.x === x && p.y === ky[i])));
  for (let i = 1; i < c.length; i++) assert.ok(c[i]!.y <= c[i - 1]!.y + 1e-9, 'monotone');
  assert.equal(monotoneCurve([5], [5]).length, 0);
});

test('fitName keeps the viewer mark when it cuts', () => {
  const s = fitName('2  ' + '名'.repeat(30) + '（你）', 14, 120);
  assert.ok(s.endsWith('…（你）'));
});

test('570 / 37 / 34: place 1 far right and at the top, the last far left at the bottom, 37 just above 34', () => {
  for (const w of WIDTHS) {
    const lay = checkBoard([570, 37, 34], w);
    const [a, b, c] = lay.spots;
    assert.ok(a!.y < b!.y && b!.y < c!.y);
    assert.ok(c!.y - b!.y < (b!.y - a!.y) / 20, 'the small gap is small, the big lead is big');
  }
});

test('three-point patterns: 10/10/10, 5/5/5, 5/5/4, 100/99/1', () => {
  for (const vals of [[10, 10, 10], [5, 5, 5], [5, 5, 4], [100, 99, 1]]) for (const w of WIDTHS) checkBoard(vals, w);
});

test('10 / 9 / 8 / 7 / 6: a straight even rise; names wherever they fit at their dot, numbers otherwise', () => {
  for (const w of WIDTHS) checkBoard([10, 9, 8, 7, 6], w);
});

test('v3.5: with every language\'s mark no board overlaps or loses a name, wherever the viewer stands', () => {
  const boards = [[570, 37, 34, 27, 10], [900, 40, 38, 37, 30], [100, 99, 99, 98, 98], [60, 30, 27, 20, 10], [500, 300, 200, 60, 5], [10, 9, 8, 7, 6], [12, 11, 11, 3]];
  for (const mark of MARKS) for (const vals of boards) for (const w of [290, 320, 360]) {
    for (let self = 0; self < vals.length; self++) checkBoard(vals, w, self, mark);
  }
});

test('v3.5: a big lead with the viewer on place 1 or 5 and the Japanese mark (the two boards seen on a phone)', () => {
  for (const w of [290, 306, 339, 360]) {
    // place 1: a name, not "1…（あなた）"; checkBoard compares every pair of labels
    assert.match(checkBoard([570, 37, 34, 27, 10], w, 0, '（あなた）').spots[0]!.label.nameShown, /^1 {2}\S/);
    // place 5: the mark, or in the tightest boards the plain number (the mark is then only in the detail line)
    assert.match(checkBoard([570, 37, 34, 27, 10], w, 4, '（あなた）').spots[4]!.label.nameShown, /^5(（あなた）| {2}.*（あなた）)?$/);
  }
});

test('the viewer in the board keeps the you mark in its label', () => {
  for (const w of WIDTHS) {
    const lay = checkBoard([12, 11, 11, 3], w, 3);
    assert.ok(lay.spots[3]!.label.nameShown.endsWith('（你）'));
  }
});

test('five users spread out: 500 / 300 / 200 / 60 / 5', () => {
  for (const w of WIDTHS) checkBoard([500, 300, 200, 60, 5], w);
});

test('five users crowded: 100 / 99 / 99 / 98 / 98', () => {
  for (const w of WIDTHS) checkBoard([100, 99, 99, 98, 98], w);
});

test('five users all equal: one flat line, every dot apart', () => {
  for (const w of WIDTHS) checkBoard(new Array<number>(5).fill(7), w);
});

test('five users with a big lead and the viewer on place 4: the viewer is marked (name or number with the you mark)', () => {
  for (const w of WIDTHS) {
    const lay = checkBoard([900, 40, 38, 37, 30], w, 3);
    assert.ok(lay.spots[3]!.label.nameShown.endsWith('（你）'), `the viewer is marked at ${w}`);
  }
});

test('five users crowded with the viewer on place 3: the viewer is marked', () => {
  for (const w of WIDTHS) {
    const lay = checkBoard([100, 99, 99, 98, 98], w, 2);
    assert.ok(lay.spots[2]!.label.nameShown.endsWith('（你）'), `the viewer is marked at ${w}`);
  }
});

test('live case: 60 / 30 / 27 / 20 / 10 with a long name on place 3, at 360 / 500 / 535 px: every block at its own dot', () => {
  for (const w of [...WIDTHS, 500, 535]) {
    const lay = rankLayout([
      { value: 60, tag: '1', name: '1  Lee', sub: '答对 60' },
      { value: 30, tag: '2', name: '2  Admin', sub: '答对 30' },
      { value: 27, tag: '3', name: '3  Morgan Longname Test User', sub: '答对 27' },
      { value: 20, tag: '4', name: '4  Riley', sub: '答对 20' },
      { value: 10, tag: '5', name: '5  Sam', sub: '答对 10' },
    ], w, heightOf(w));
    lay.spots.forEach((s, i) => {
      assert.ok(s.label.clean, `label ${i} clean at ${w}`);
      assert.equal(attached(s.label.rect, i, lay.spots), null, `label ${i} attached at ${w}`);
      lay.spots.forEach((o, j) => { if (j > i) assert.ok(!hit(s.label.rect, o.label.rect), `labels ${i} / ${j} at ${w}`); });
    });
  }
});

test('more than five entries: only the top five are drawn', () => {
  const lay = rankLayout(mk([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]), 360, 200);
  assert.equal(lay.spots.length, 5);
});

test('one user stands at the top right', () => {
  for (const w of WIDTHS) {
    const lay = checkBoard([42], w);
    assert.equal(lay.spots[0]!.t, 1);
    assert.equal(lay.curve.length, 0);
  }
});

test('best value 0: everybody on one height, still apart', () => {
  for (const w of WIDTHS) {
    checkBoard([0], w);
    checkBoard([0, 0, 0], w);
  }
});

test('no users: an empty layout', () => {
  const lay = rankLayout([], 320, 200);
  assert.equal(lay.spots.length, 0);
});

test('long names and CJK names are cut so the words stay on the board and apart', () => {
  for (const w of WIDTHS) {
    const lay = rankLayout([
      { value: 9, tag: '1', name: '1  ' + 'W'.repeat(60), sub: '9 correct' },
      { value: 9, tag: '2', name: '2  ' + '名'.repeat(40), sub: '答对 9' },
      { value: 3, tag: '3', name: '3  ' + '学'.repeat(12) + '（你）', sub: '答对 3', self: true },
    ], w, heightOf(w));
    lay.spots.forEach((s, i) => {
      assert.ok(s.label.clean, `label ${i} clean at ${w}`);
      assert.ok(s.label.rect.x0 >= 0 && s.label.rect.x1 <= w);
      lay.spots.forEach((o, j) => { if (j > i) assert.ok(!hit(s.label.rect, o.label.rect)); });
    });
  }
});
