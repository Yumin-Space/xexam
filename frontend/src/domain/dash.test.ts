import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../types/api.ts';
import {
  BOARD_H_PHONE, BOARD_H_WIDE, boardBank, boardLayout, boardWidthIn, detailId, greetName, labelWidth, LABEL_SIZES, NUM1_PX, NUM_PX, PODIUM_ORDER, podiumOrder,
  rankNote, togglePin, wrongBanks, wrongRows, type Box2,
} from './dash.ts';

test('greetName: the display name when set, else the local part of the login', () => {
  assert.equal(greetName({ username: 'bob@example.invalid', displayName: 'Bobby' }), 'Bobby');
  assert.equal(greetName({ username: 'bob@example.invalid', displayName: '  Bobby  ' }), 'Bobby');
  assert.equal(greetName({ username: 'bob@example.invalid', displayName: null }), 'bob');
  assert.equal(greetName({ username: 'alice' }), 'alice');
  assert.equal(greetName({ username: '  carol  ' }), 'carol');
  assert.equal(greetName({ username: '@example.invalid' }), '@example.invalid');
  assert.equal(greetName({ username: '小林@example.invalid' }), '小林');
  assert.equal(greetName({ username: '' }), '');
});

const q = (id: string, stem: string, sheet: string, bank: number, extra: Partial<Question> = {}): Question =>
  ({ kind: 'single', tag: '', stem, options: [], items: [], answer: [], translation: '', zh: null, explanation: '', mnemonic: '', note: '', id, sheet, row: 1, bank, ...extra }) as unknown as Question;

const bank = {
  questions: [
    q('q1', 'Which   port\nis HTTP?', 'Net', 1, { zh: { stem: '哪个端口是 HTTP？', options: [], items: [] } as never }),
    q('q2', 'Second sample', 'Misc', 2),
    q('q3', 'Third sample', 'Misc', 2),
  ],
};

test('wrongRows resolves bank, sheet and the full stem, skips unknown ids and numbers the places again', () => {
  const rows = wrongRows(
    [
      { questionId: 'q2', bankId: 2, wrong: 9, attempts: 12 },
      { questionId: 'gone', bankId: 1, wrong: 7, attempts: 7 },
      { questionId: 'q1', bankId: 1, wrong: 3, attempts: 5 },
    ],
    bank,
    'en',
  );
  assert.deepEqual(rows.map((r) => [r.rank, r.id, r.sheet, r.wrong, r.attempts]), [[1, 'q2', 'Misc', 9, 12], [2, 'q1', 'Net', 3, 5]]);
  // The stem keeps its line breaks and inner spaces (the page shows it as written), only the ends are trimmed
  assert.equal(rows[1]!.stem, 'Which   port\nis HTTP?');
});

test('wrongRows reads the stem in the wanted language and falls back to the base language', () => {
  const items = [{ questionId: 'q1', bankId: 1, wrong: 2, attempts: 3 }, { questionId: 'q2', bankId: 2, wrong: 1, attempts: 1 }];
  const zh = wrongRows(items, bank, 'zh');
  assert.equal(zh[0]!.stem, '哪个端口是 HTTP？');
  // q2 has no Chinese: its base language stands in
  assert.equal(zh[1]!.stem, 'Second sample');
});

test('wrongRows keeps at most five places and is empty without a loaded bank', () => {
  const many = Array.from({ length: 8 }, () => ({ questionId: 'q3', bankId: 2, wrong: 1, attempts: 1 }));
  assert.equal(wrongRows(many, bank, 'en').length, 5);
  assert.deepEqual(wrongRows([{ questionId: 'q1', bankId: 1, wrong: 1, attempts: 1 }], null, 'en'), []);
});

const item = (questionId: string, bankId: number) => ({ questionId, bankId, wrong: 1, attempts: 1 });

test('wrongBanks: the server\'s boards as sent; the one mixed list of an older server is split by bank', () => {
  const banks = [{ bankId: 2, items: [item('q2', 2)] }, { bankId: 1, items: [] }];
  assert.equal(wrongBanks({ items: banks[0]!.items, banks }), banks);
  assert.deepEqual(wrongBanks({ items: [item('q2', 2), item('q1', 1), item('q3', 2)] }), [
    { bankId: 2, items: [item('q2', 2), item('q3', 2)] }, { bankId: 1, items: [item('q1', 1)] },
  ]);
  assert.deepEqual(wrongBanks({ items: [] }), []);
});

test('boardBank: the latest practised bank unless another is chosen; the choice ends when the latest or the chosen bank changes', () => {
  const list = (...ids: number[]) => ids.map((bankId) => ({ bankId, items: [] }));
  assert.equal(boardBank([], null), null);
  assert.equal(boardBank([], { bankId: 1, latest: 1 }), null);
  assert.equal(boardBank(list(3, 1, 2), null)?.bankId, 3);
  assert.equal(boardBank(list(3, 1, 2), { bankId: 2, latest: 3 })?.bankId, 2);
  // practised another bank since
  assert.equal(boardBank(list(1, 3, 2), { bankId: 2, latest: 3 })?.bankId, 1);
  // the chosen bank is gone
  assert.equal(boardBank(list(3, 1), { bankId: 2, latest: 3 })?.bankId, 3);
});

test('podiumOrder stands the places 4, 2, 1, 3, 5 and leaves no gap for missing ones', () => {
  assert.deepEqual(PODIUM_ORDER, [4, 2, 1, 3, 5]);
  const r = (rank: number) => ({ rank });
  assert.deepEqual(podiumOrder([1, 2, 3, 4, 5].map(r)).map((x) => x.rank), [4, 2, 1, 3, 5]);
  assert.deepEqual(podiumOrder([1, 2, 3].map(r)).map((x) => x.rank), [2, 1, 3]);
  assert.deepEqual(podiumOrder([1, 2].map(r)).map((x) => x.rank), [2, 1]);
  assert.deepEqual(podiumOrder([r(1)]).map((x) => x.rank), [1]);
  assert.deepEqual(podiumOrder([]), []);
});

test('a tap pins a point, the same point again unpins it; hover wins while there is one', () => {
  assert.equal(togglePin(null, 'a'), 'a');
  assert.equal(togglePin('a', 'a'), null);
  assert.equal(togglePin('a', 'b'), 'b');
  assert.equal(detailId(null, null), null);
  assert.equal(detailId(null, 'p'), 'p');
  assert.equal(detailId('h', 'p'), 'h');
});

test('rankNote: an empty board shows one line only, the invitation', () => {
  // Empty install: nobody ranked, the viewer neither -> only the invitation, not "nobody has answered" as well
  assert.equal(rankNote(0, null), 'noneYou');
  // Others ranked, the viewer not -> the invitation under the rows
  assert.equal(rankNote(3, null), 'noneYou');
  // The viewer ranked -> nothing more
  assert.equal(rankNote(3, 2), null);
  assert.equal(rankNote(0, 1), 'empty');
});

// ---------------------------------------------------------------- the chalk parabola (v2.6)

const LONG: Record<string, Record<number, string>> = {
  en: { 1: '999 misses', 2: '999 misses', 3: '999 misses', 4: '999 misses', 5: '999 misses' },
  short: { 1: '1 miss', 2: '18 misses', 3: '12 misses', 4: '10 misses', 5: '1 miss' },
  zh: { 1: '错 999 次', 2: '错 999 次', 3: '错 99 次', 4: '错 99 次', 5: '错 1 次' },
  ja: { 1: '999 回', 2: '999 回', 3: '999 回', 4: '999 回', 5: '1 回' },
  // Far beyond real counts: places 2 and 3 run out of room beside their dots and hang under them
  huge: { 1: '99999 misses', 2: '99999 misses', 3: '99999 misses', 4: '99999 misses', 5: '99999 misses' },
};
// Board widths from a 320 px phone (about 270) up to the desktop card
const WIDTHS = Array.from({ length: 31 }, (_, i) => 260 + i * 10);

const hit = (a: Box2, b: Box2): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (a: Box2, w: number, hgt: number): boolean => a.x >= 0 && a.y >= 0 && a.x + a.w <= w && a.y + a.h <= hgt;
/** The place number's box: centred on the dot, its baseline numY */
const numBox = (p: { numX: number; numY: number; rank: number }): Box2 => {
  const px = p.rank === 1 ? NUM1_PX : NUM_PX;
  return { x: p.numX - px * 0.35, y: p.numY - px * 0.75, w: px * 0.7, h: px * 0.75 };
};

test('boardLayout: the skeleton shape (no counts): places left to right 4, 2, 1, 3, 5, place 1 highest', () => {
  for (const w of [270, 330, 510]) {
    const lay = boardLayout(w);
    const at = (rank: number) => lay.places.find((p) => p.rank === rank)!;
    assert.deepEqual([...lay.places].sort((a, b) => a.x - b.x).map((p) => p.rank), [4, 2, 1, 3, 5]);
    assert.ok(at(1).y < at(2).y && at(2).y < at(4).y, 'place 1 is the vertex, 4 / 5 lowest');
    assert.ok(Math.abs(at(2).y - at(3).y) < 1e-9);
    assert.ok(Math.abs(at(4).y - at(5).y) < 1e-9);
    assert.ok(at(1).r > at(2).r, 'place 1 has the bigger dot');
    // Symmetric about the middle
    assert.ok(Math.abs(at(2).x + at(3).x - w) < 1e-9 && Math.abs(at(4).x + at(5).x - w) < 1e-9);
    // The curve: highest in the middle, falling to both sides, inside the board
    const ys = lay.curve.map((c) => c.y);
    const mid = ys.indexOf(Math.min(...ys));
    assert.ok(Math.abs(lay.curve[mid]!.x - w / 2) < 6, 'the peak is in the middle');
    for (let i = 1; i <= mid; i++) assert.ok(ys[mid - i]! >= ys[mid - i + 1]! - 1e-6);
    for (let i = mid + 1; i < ys.length; i++) assert.ok(ys[i]! >= ys[i - 1]! - 1e-6);
    assert.ok(lay.curve.every((c) => c.x >= 0 && c.x <= lay.w && c.y >= 0 && c.y <= lay.h));
  }
});

test('boardLayout: the board is 200 px high on phones and 220 px on wider cards', () => {
  assert.equal(boardLayout(270).h, BOARD_H_PHONE);
  assert.equal(boardLayout(399).h, BOARD_H_PHONE);
  assert.equal(boardLayout(400).h, BOARD_H_WIDE);
  assert.equal(boardLayout(520).h, BOARD_H_WIDE);
  assert.ok(BOARD_H_PHONE >= 180 && BOARD_H_WIDE <= 220);
});

test('boardLayout: the points never move with the labels (places stay where they are with fewer rows)', () => {
  const a = boardLayout(300), b = boardLayout(300, LONG.en);
  assert.deepEqual(a.places.map((p) => [p.rank, p.x, p.y]), b.places.map((p) => [p.rank, p.x, p.y]));
  assert.deepEqual(a.curve, b.curve);
});

test('boardLayout: tap targets are >= 44 x 44, never overlap and stay on the board, at every width and label length', () => {
  for (const labels of Object.values(LONG)) {
    for (const w of WIDTHS) {
      const lay = boardLayout(w, labels);
      for (const p of lay.places) {
        assert.ok(p.target.w >= 44 && p.target.h >= 44, `${w}: place ${p.rank} ${p.target.w} x ${p.target.h}`);
        assert.ok(within(p.target, lay.w, lay.h), `${w}: target ${p.rank} on the board`);
        // The target covers the dot
        assert.ok(p.x - p.r >= p.target.x && p.x + p.r <= p.target.x + p.target.w && p.y > p.target.y && p.y < p.target.y + p.target.h);
      }
      for (const p of lay.places) {
        for (const q of lay.places) if (p.rank < q.rank) assert.ok(!hit(p.target, q.target), `${w}: targets ${p.rank} / ${q.rank}`);
      }
    }
  }
});

/** The label / number / line rules of one layout (`name` says which case failed) */
function checkRules(lay: ReturnType<typeof boardLayout>, labels: Record<number, string>, name: string): void {
  {
      const boxes: [string, Box2][] = [];
      for (const p of lay.places) {
        assert.equal(p.labelBox.w, labelWidth(labels[p.rank]!, p.labelPx));
        assert.ok(LABEL_SIZES.includes(p.labelPx));
        boxes.push([`label ${p.rank}`, p.labelBox], [`number ${p.rank}`, numBox(p)]);
      }
      for (const [n, b] of boxes) assert.ok(within(b, lay.w, lay.h), `${name}: ${n} on the board`);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          assert.ok(!hit(boxes[i]![1], boxes[j]![1]), `${name}: ${boxes[i]![0]} / ${boxes[j]![0]}`);
        }
      }
      // No text on any dot (the dot plus the ring drawn around a picked one, radius r + 8)
      for (const p of lay.places) {
        const ring = { x: p.x - p.r - 8, y: p.y - p.r - 8, w: 2 * (p.r + 8), h: 2 * (p.r + 8) };
        for (const [n, b] of boxes) assert.ok(!hit(ring, b), `${name}: ${n} on the ring of ${p.rank}`);
      }
      // The chalk line keeps 3 px clear of every place number
      for (let i = 0; i + 1 < lay.curve.length; i++) {
        const a = lay.curve[i]!, b = lay.curve[i + 1]!;
        for (let k = 0; k <= 10; k++) {
          const x = a.x + ((b.x - a.x) * k) / 10, y = a.y + ((b.y - a.y) * k) / 10;
          for (const p of lay.places) {
            const nb = numBox(p);
            assert.ok(!(x > nb.x - 3 && x < nb.x + nb.w + 3 && y > nb.y - 3 && y < nb.y + nb.h + 3), `${name}: curve near number ${p.rank}`);
          }
        }
      }
      // The chalk line never runs through a label (sampled densely along the curve)
      for (let i = 0; i + 1 < lay.curve.length; i++) {
        const a = lay.curve[i]!, b = lay.curve[i + 1]!;
        for (let k = 0; k <= 10; k++) {
          const x = a.x + ((b.x - a.x) * k) / 10, y = a.y + ((b.y - a.y) * k) / 10;
          for (const p of lay.places) {
            const lb = p.labelBox;
            assert.ok(!(x > lb.x && x < lb.x + lb.w && y > lb.y && y < lb.y + lb.h), `${name}: curve through label ${p.rank}`);
          }
        }
      }

  }
}

test('boardLayout: labels and numbers stay on the board, apart from each other, the dots and the chalk line', () => {
  for (const [name, labels] of Object.entries(LONG)) {
    for (const w of WIDTHS) checkRules(boardLayout(w, labels), labels, `${name} ${w}`);
  }
});

const missLabel = (n: number): string => `${n} misses`;
const PATTERNS: Record<string, number[]> = {
  '4,3,2,2,1': [4, 3, 2, 2, 1], '9,9,9,9,9': [9, 9, 9, 9, 9], '9,1,1,1,1': [9, 1, 1, 1, 1], '5,4': [5, 4], '1 place': [3],
  '9,8,7,6,5': [9, 8, 7, 6, 5], '99,10,3,2,1': [99, 10, 3, 2, 1], '2,2,1,1,1': [2, 2, 1, 1, 1], '8,8,2,2,2': [8, 8, 2, 2, 2],
  '100,100,100,1,1': [100, 100, 100, 1, 1], '7,5,5,5,1': [7, 5, 5, 5, 1], '3 places 3,3,1': [3, 3, 1], '4 places 6,5,5,2': [6, 5, 5, 2],
  '100,2,2,1,1': [100, 2, 2, 1, 1], '50,49,1,1,1': [50, 49, 1, 1, 1], '2 places 7,7': [7, 7], '5,0,0': [5, 0, 0],
};
const countsOf = (list: number[]): Record<number, number> => Object.fromEntries(list.map((n, i) => [i + 1, n]));

test('boardLayout: heights follow the counts (more misses = higher, equal counts = equal height, place 1 never lower)', () => {
  for (const [name, list] of Object.entries(PATTERNS)) {
    for (const w of [270, 330, 510]) {
      const labels = Object.fromEntries(list.map((n, i) => [i + 1, missLabel(n)]));
      const lay = boardLayout(w, labels, countsOf(list));
      assert.equal(lay.places.length, list.length, `${name}: one place per count`);
      const xs = [...lay.places].sort((a, b) => a.x - b.x).map((p) => p.rank);
      assert.deepEqual(xs, [4, 2, 1, 3, 5].filter((r) => r <= list.length), `${name}: slots`);
      // Log scale filling the board: the fewest misses at 0.15 of the depth, the most at the top (all equal: all in the middle)
      const lo = Math.log(1 + Math.min(...list)), hi = Math.log(1 + Math.max(...list));
      for (const p of lay.places) {
        const f = hi === lo ? 0.5 : 0.15 + 0.85 * ((Math.log(1 + list[p.rank - 1]!) - lo) / (hi - lo));
        const want = 36 + (lay.h - 38 - 36) * (1 - f);
        assert.ok(Math.abs(p.y - want) < 1e-9, `${name} ${w}: place ${p.rank} height`);
      }
      for (const p of lay.places) for (const q of lay.places) {
        if (list[p.rank - 1]! === list[q.rank - 1]!) assert.equal(p.y, q.y, `${name}: equal counts, equal height`);
        else if (list[p.rank - 1]! > list[q.rank - 1]!) assert.ok(p.y < q.y, `${name}: place ${p.rank} higher than ${q.rank}`);
      }
      assert.ok(lay.places.every((p) => lay.places[0]!.y <= p.y), `${name}: place 1 highest`);
      // The curve runs through every point, a little past the outer ones, and stays on the board
      for (const p of lay.places) {
        // The curve's height at the point's x (linear between samples) is the point's height
        const i = lay.curve.findIndex((c) => c.x >= p.x);
        const a = lay.curve[Math.max(0, i - 1)]!, b = lay.curve[i]!;
        const yAt = b.x === a.x ? b.y : a.y + ((b.y - a.y) * (p.x - a.x)) / (b.x - a.x);
        assert.ok(Math.abs(yAt - p.y) < 1.5, `${name} ${w}: curve passes place ${p.rank} (${yAt} vs ${p.y})`);
      }
      const xsAll = lay.places.map((p) => p.x);
      assert.ok(lay.curve[0]!.x < Math.min(...xsAll) && lay.curve[lay.curve.length - 1]!.x > Math.max(...xsAll));
      assert.ok(lay.curve.every((c) => c.x >= 0 && c.x <= lay.w && c.y >= 0 && c.y <= lay.h));
      // Between two neighbouring points the line never leaves the band they span (no overshoot)
      const sorted = [...lay.places].sort((a, b) => a.x - b.x);
      for (let i = 0; i + 1 < sorted.length; i++) {
        const a = sorted[i]!, b = sorted[i + 1]!;
        for (const c of lay.curve) if (c.x >= a.x && c.x <= b.x) {
          assert.ok(c.y >= Math.min(a.y, b.y) - 1e-6 && c.y <= Math.max(a.y, b.y) + 1e-6, `${name} ${w}: no overshoot`);
        }
      }
    }
  }
});

test('boardLayout: exact heights on the log scale (100,2,2,1,1 and 4,3,2,2,1 on a 200 px phone board)', () => {
  // depth = 200 - 38 - 36 = 126; y = 36 + 126 * (1 - (0.15 + 0.85 * h))
  const yOf = (h: number): number => 36 + 126 * (1 - (0.15 + 0.85 * h));
  const cases: [number[], number[]][] = [
    [[100, 2, 2, 1, 1], [1, Math.log(3 / 2) / Math.log(101 / 2), Math.log(3 / 2) / Math.log(101 / 2), 0, 0]],
    [[4, 3, 2, 2, 1], [1, Math.log(2) / Math.log(5 / 2), Math.log(3 / 2) / Math.log(5 / 2), Math.log(3 / 2) / Math.log(5 / 2), 0]],
  ];
  for (const [list, hs] of cases) {
    const lay = boardLayout(330, {}, countsOf(list));
    assert.equal(lay.h, 200);
    for (const p of lay.places) assert.ok(Math.abs(p.y - yOf(hs[p.rank - 1]!)) < 1e-9, `${list}: place ${p.rank} at ${p.y}`);
  }
  // The fewest misses stand at 0.15 of the depth (y = 143.1), the most at the top (y = 36)
  const lay = boardLayout(330, {}, countsOf([100, 2, 2, 1, 1]));
  assert.ok(Math.abs(lay.places.find((p) => p.rank === 1)!.y - 36) < 1e-9);
  assert.ok(Math.abs(lay.places.find((p) => p.rank === 5)!.y - 143.1) < 1e-9);
});

test('boardLayout: with every count equal the points stand in the middle of the board, whatever their number', () => {
  // depth = 200 - 38 - 36 = 126, so the middle is 36 + 63
  for (const list of [[9, 9, 9, 9, 9], [1, 1], [3]]) {
    const lay = boardLayout(300, {}, countsOf(list));
    assert.ok(lay.places.every((p) => p.y === 99), String(list));
    assert.ok(lay.curve.every((c) => Math.abs(c.y - 99) < 1e-9), String(list));
  }
});

test('boardLayout: label, number, target and line rules hold for every count pattern, width and label language', () => {
  for (const [name, list] of Object.entries(PATTERNS)) {
    for (const [lang, mk] of Object.entries({ en: missLabel, zh: (n: number) => `错 ${n} 次`, ja: (n: number) => `${n} 回`, huge: (n: number) => `${n}99 misses` })) {
      for (const w of WIDTHS) {
        const labels = Object.fromEntries(list.map((n, i) => [i + 1, mk(n)]));
        const lay = boardLayout(w, labels, countsOf(list));
        checkRules(lay, labels, `${name} ${lang} ${w}`);
        // Every label reads as its own dot's: its middle is nearer to that dot than to any other
        if (lang !== 'huge') for (const p of lay.places) {
          const mx = p.labelBox.x + p.labelBox.w / 2, my = p.labelBox.y + p.labelBox.h / 2, own = Math.hypot(mx - p.x, my - p.y);
          for (const q of lay.places) if (q.rank !== p.rank) assert.ok(Math.hypot(mx - q.x, my - q.y) >= own, `${name} ${lang} ${w}: label ${p.rank} nearer to ${q.rank}`);
        }
        for (const p of lay.places) {
          assert.ok(p.target.w >= 44 && p.target.h >= 44 && within(p.target, lay.w, lay.h), `${name} ${lang} ${w}: target ${p.rank}`);
          for (const q of lay.places) if (p.rank < q.rank) assert.ok(!hit(p.target, q.target), `${name} ${lang} ${w}: targets ${p.rank} / ${q.rank}`);
        }
      }
    }
  }
});

test('labelWidth: CJK glyphs count a full em, Latin letters and digits a little more than half', () => {
  assert.equal(labelWidth('', 12), 0);
  assert.ok(labelWidth('错 3 次', 12) > labelWidth('3 回', 12));
  assert.ok(labelWidth('12 misses', 12) > labelWidth('1 miss', 12));
  assert.equal(labelWidth('回', 12), 12);
});

test('v3.8: the guessed width of a board is its real one (measured in a browser), so the first draw is the last', () => {
  const real: [number, number, number][] = [[320, 640, 268], [360, 740, 308], [393, 852, 341], [480, 900, 428], [560, 900, 492], [601, 900, 508],
    [880, 1000, 508], [852, 393, 532], [900, 1000, 366], [1000, 900, 416], [1440, 900, 476]];
  for (const [vw, vh, w] of real) assert.equal(boardWidthIn(vw, vh), w, `${vw} x ${vh}`);
});
