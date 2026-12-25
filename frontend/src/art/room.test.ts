import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeEl, installFakeDom, page } from '../utils/fake-dom.ts';

/** The observers of the page: a test says that a size changed */
const observers = new Set<() => void>();
installFakeDom();
Object.assign(globalThis, {
  ResizeObserver: class {
    private readonly run: () => void;
    constructor(run: () => void) { this.run = run; }
    observe(): void { observers.add(this.run); }
    disconnect(): void { observers.delete(this.run); }
  },
});
let listeners: Array<() => void> = [];
Object.assign(globalThis, { addEventListener: (_type: string, fn: () => void) => { if (!listeners.includes(fn)) listeners.push(fn); } });
const { freePlace, fromMiddle, onResize, placeFree } = await import('./room.ts');

const text = { left: 0, top: 0, right: 200, bottom: 40 };

test('the first place that keeps its distance from everything is taken', () => {
  assert.deepEqual(freePlace([[150, 0], [204, 0], [210, 0], [0, 60]], 50, 40, [text]), [210, 0]);
  assert.deepEqual(freePlace([[0, 44], [0, 48]], 50, 40, [text]), [0, 48]);
});

test('no room: no place', () => {
  assert.equal(freePlace([[10, 10], [150, 30]], 50, 40, [text]), null);
  assert.equal(freePlace([], 50, 40, []), null);
});

test('an empty page takes the first place', () => {
  assert.deepEqual(freePlace([[5, 5], [9, 9]], 50, 40, []), [5, 5]);
});

test('heights from the middle outwards, never past the edges', () => {
  assert.deepEqual(fromMiddle(10, 100, 50, 10), [30, 20, 40, 10, 50]);
  assert.deepEqual(fromMiddle(0, 40, 50), []);
});

test('a drawing without a place lies in the corner of its box: hidden far to the right it would still make the page wider', async () => {
  const box = new FakeEl('div'), pic = new FakeEl('span');
  const size = (w: number, h: number) => () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h });
  let places: Array<readonly [number, number]> = [[615, 20]];
  Object.assign(box, { getBoundingClientRect: size(800, 200) });
  Object.assign(pic, { getBoundingClientRect: size(100, 100), closest: () => box });
  Object.assign(document, { createRange: () => ({}), createTreeWalker: () => ({ nextNode: () => null }) });
  Object.assign(globalThis, { NodeFilter: { SHOW_TEXT: 4 } });
  box.append(pic);
  page.body.append(box);
  placeFree(pic as unknown as HTMLElement, '.score', () => places);
  await null;
  const look = (): unknown[] => { listeners.forEach((fn) => fn()); return [pic.classList.contains('a-out'), pic.style.left, pic.style.top]; };
  assert.deepEqual(look(), [false, '615px', '20px']);
  places = [];
  assert.deepEqual(look(), [true, '0px', '0px']);
  places = [[615, 20]];
  assert.deepEqual(look(), [false, '615px', '20px']);
  box.remove();
  observers.forEach((fn) => fn());
  observers.clear();
});

test('the room is measured again when only the window changes, and not for a drawing that is gone', async () => {
  let checks = 0;
  const pic = new FakeEl('div');
  page.body.append(pic);
  onResize(pic as unknown as Element, () => { checks += 1; });
  await null;
  assert.equal(observers.size, 1);
  listeners.forEach((fn) => fn());
  assert.equal(checks, 1, 'the window got lower: no element changed its size');
  observers.forEach((fn) => fn());
  assert.equal(checks, 2, 'the page around it changed');
  pic.remove();
  observers.forEach((fn) => fn());
  listeners.forEach((fn) => fn());
  assert.deepEqual([checks, observers.size, listeners.length], [2, 0, 1]);
});
