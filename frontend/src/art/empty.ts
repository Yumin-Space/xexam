// v3.9, the hand-written look: the pictures of empty lists. The page keeps its texts where they are (emptyArt in index.ts lays the frame, ink.css takes it out of
// the flow): the picture stands beside them where the block is wide enough, else in the empty page under it.
import type { EmptyKind } from './types.ts';
import { tileIcon } from './icons.ts';
import { pen } from './pen.ts';
import { fromMiddle, placeFree } from './room.ts';
import { emptyScene } from './scenes.ts';
import { saturn, spark } from './cosmos.ts';
import { pencil, star5 } from './tools.ts';

function small(kind: EmptyKind): SVGSVGElement {
  switch (kind) {
    case 'banks': return tileIcon('banks');
    case 'history': return tileIcon('records');
    case 'chats': return tileIcon('ai');
    case 'memory': {
      // a note pad, its first line just begun
      const p = pen(64, 60, 59, 0.7);
      p.cast(30, 55, 24);
      p.face('M8 8 L44 8 L44 54 L8 54 Z'); p.wash('M8 8 L44 8 L44 15 L8 15 Z', 0, 0); p.ink('M8 8 L44 8 L44 54 L8 54 Z'); p.ink('M8 15 L44 15');
      for (let x = 13; x < 44; x += 6.4) p.fine(`M${x} 4.6 L${x} 11`);
      p.fine('M14 24 L27 23.6'); p.fine('M14 32 L38 32 M14 40 L38 40', 'a-soft');
      p.at(29, 24, 0.72, () => pencil(p, 40), -38);
      return p.done();
    }
    case 'missed': {
      // nothing went wrong: all is quiet
      const p = pen(80, 34, 47, 0.6);
      p.at(42, 17, 1, () => saturn(p, 11)); spark(p, 12, 10, 3.6); spark(p, 73, 6, 2.6); p.dots([[17, 31], [70, 28], [4, 22]], 1.4, 'a-far');
      return p.done();
    }
    default: {
      const p = pen(44, 44, 53, 0.6);
      p.face(star5(21, 24, 15)); p.wash(star5(21, 24, 15), 1.6, 1.4); p.ink(star5(21, 24, 15)); spark(p, 39, 8, 4); spark(p, 5, 10, 2.8);
      return p.done('a-ico');
    }
  }
}

export function empty(kind: EmptyKind): SVGSVGElement {
  const big = kind === 'records' || kind === 'wrong';
  // (the picture of a page that is not open to the reader stands in the place of the lock)
  if (kind === 'forbidden') return emptyScene(kind);
  const pic = big ? emptyScene(kind) : small(kind);
  if (kind === 'chats' || kind === 'memory') return pic;
  // (under the block: 28 px of air, also under a note of two lines that stands there)
  placeFree(pic, big ? '.shell' : '.panel, .allgood', (w, h, box) => [
    ...(big ? [] : [[box.w - w - 14, box.h - h - 8] as const]),
    ...fromMiddle(8, box.h - 8, h).map((y) => [box.w - w - (big ? 28 : 14), y] as const),
    ...(big ? [28, 92, 124].map((y) => [(box.w - w) / 2, box.h + y] as const) : []),
  ]);
  return pic;
}
