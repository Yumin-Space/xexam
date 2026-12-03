// v3.4 revision: the hit box of the inline "ab" cross-out link (domain/strike-hit.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { BUBBLE_GAP, HIT_MIN, HIT_TOUCH, markInHit, strikeHitBox, wrapIndent, type Box } from './strike-hit.ts';

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const centre = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];

// a one-line desktop option: 600 x 54 row, bubble 30 px at (13, 13), the mark at the end of the text
const ROW = { w: 600, h: 54 };
const BUBBLE: Box = { x: 13, y: 13, w: 30, h: 30 };

test('the box is centred on the mark and at least 40 px', () => {
  const mark: Box = { x: 300, y: 19, w: 15, h: 14 };
  const hit = strikeHitBox(ROW, mark, BUBBLE);
  assert.equal(hit.w, HIT_MIN);
  assert.equal(hit.h, HIT_MIN);
  assert.deepEqual(centre(hit), centre(mark));
});

test('touch size 44 when the row is tall enough, never under 40', () => {
  const mark: Box = { x: 300, y: 19, w: 15, h: 14 };
  assert.equal(strikeHitBox(ROW, mark, BUBBLE, HIT_TOUCH).w, HIT_TOUCH);
  assert.equal(strikeHitBox({ w: 600, h: 42 }, mark, BUBBLE, HIT_TOUCH).w, 42);
  assert.equal(strikeHitBox({ w: 600, h: 30 }, mark, BUBBLE, HIT_TOUCH).w, HIT_MIN);
});

test('the box stays inside the row (right and bottom edges)', () => {
  const mark: Box = { x: 590, y: 40, w: 15, h: 14 };
  const hit = strikeHitBox(ROW, mark, BUBBLE);
  assert.ok(hit.x >= 0 && hit.x + hit.w <= ROW.w);
  assert.ok(hit.y >= 0 && hit.y + hit.h <= ROW.h);
});

test('the box never covers the bubble: a short option moves right of it', () => {
  // "ab" right after a one-letter option: the centred box would reach over the bubble
  const mark: Box = { x: 50, y: 19, w: 15, h: 14 };
  const hit = strikeHitBox(ROW, mark, BUBBLE);
  const keep: Box = { x: BUBBLE.x - BUBBLE_GAP, y: BUBBLE.y - BUBBLE_GAP, w: BUBBLE.w + 2 * BUBBLE_GAP, h: BUBBLE.h + 2 * BUBBLE_GAP };
  assert.ok(!overlaps(hit, keep));
  assert.equal(hit.x, BUBBLE.x + BUBBLE.w + BUBBLE_GAP);
  // the mark is still inside the box
  assert.ok(mark.x >= hit.x && mark.x + mark.w <= hit.x + hit.w);
});

test('phone layout: a mark wrapped under the bubble moves down when that is the smaller move that fits', () => {
  // a three-line phone option, 320 x 106 row, bubble 26 px at (13, 11); the mark wrapped to the start of line 2
  const bubble: Box = { x: 13, y: 11, w: 26, h: 26 };
  const keep: Box = { x: 11, y: 9, w: 30, h: 30 };
  const mark: Box = { x: 34, y: 45, w: 15, h: 14 };
  const hit = strikeHitBox({ w: 320, h: 106 }, mark, bubble, HIT_TOUCH);
  assert.ok(!overlaps(hit, keep));
  assert.equal(hit.y, 39);
  assert.ok(hit.y + hit.h <= 106);
  // a two-line option (78 px) has no room below: the box goes right of the bubble instead, still inside the row
  const two = strikeHitBox({ w: 320, h: 78 }, mark, bubble, HIT_TOUCH);
  assert.ok(!overlaps(two, keep));
  assert.equal(two.x, 41);
  assert.ok(two.y + two.h <= 78);
});

test('markInHit gives the mark in the box coordinates', () => {
  const mark: Box = { x: 300, y: 19, w: 15, h: 14 };
  const hit = strikeHitBox(ROW, mark, BUBBLE);
  assert.deepEqual(markInHit(hit, mark), { x: 12.5, y: 13, w: 15, h: 14 });
});

// the phone layout: the text (left 13.5, right 334) wraps under a floated 26 px bubble with a 10 px right margin
const WRAP = { textLeft: 13.5, textRight: 334, markW: 16, gap: 20.8, bubbleEnd: 13.5 + 26 + 10 };

test('a mark that wrapped under the floated bubble is indented to the first line text start', () => {
  assert.equal(wrapIndent({ ...WRAP, indented: false, wrapped: true, lastRight: 320 }), 36);
  // still on its own line while indented: kept
  assert.equal(wrapIndent({ ...WRAP, indented: true, wrapped: false, lastRight: 320 }), 36);
});

test('no indent when the mark follows the text or the line start is clear of the bubble', () => {
  assert.equal(wrapIndent({ ...WRAP, indented: false, wrapped: false, lastRight: 120 }), null);
  // indented, but it clearly fits after the text again: dropped
  assert.equal(wrapIndent({ ...WRAP, indented: true, wrapped: false, lastRight: 120 }), null);
  // the desktop layout: the bubble has its own column left of the text
  assert.equal(wrapIndent({ ...WRAP, indented: false, wrapped: true, lastRight: 320, textLeft: 60 }), null);
  assert.equal(wrapIndent({ ...WRAP, indented: false, wrapped: true, lastRight: 320, bubbleEnd: null }), null);
});

test('a mark that only just fits keeps its indent (no flip-flop)', () => {
  const lastRight = WRAP.textRight - WRAP.gap - WRAP.markW - 0.2; // fits by 0.2 px
  assert.equal(wrapIndent({ ...WRAP, indented: true, wrapped: false, lastRight }), 36);
});

test('the indented mark gets a hit box off the bubble with its centre well inside', () => {
  // row 340 x 70: bubble at (13.5, 12), the mark on the second line at the indent
  const bubble: Box = { x: 13.5, y: 12, w: 26, h: 26 };
  const mark: Box = { x: 13.5 + 36, y: 47, w: 16, h: 13 };
  const hit = strikeHitBox({ w: 340, h: 70 }, mark, bubble, HIT_TOUCH);
  const [cx, cy] = centre(mark);
  assert.ok(!overlaps(hit, { x: bubble.x - BUBBLE_GAP, y: bubble.y - BUBBLE_GAP, w: bubble.w + 4, h: bubble.h + 4 }));
  assert.ok(cx >= hit.x + 4 && cx <= hit.x + hit.w - 4 && cy >= hit.y + 4 && cy <= hit.y + hit.h - 4);
});
