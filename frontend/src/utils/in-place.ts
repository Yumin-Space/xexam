// v3.9: a page that is drawn again stays where it is. Every redraw builds new elements: the page can move by some pixels until they have found
// their heights, and a box that scrolls by itself begins at its start again.

/** The boxes inside the pages that scroll by themselves: an open AI chat, the list beside it and the memories; rows of tabs, wide tables */
const BOXES = '#ai-scroll, #ai-list-body, .ai-chats, .ai-mem, .ais-tabs, .us-tabs, .ais-tablewrap, .rec-scroll';

interface Place {
  y: number;
  /** How far each box is scrolled, from the left and from the top */
  boxes: ReadonlyArray<readonly [number, number]>;
  /** The first row of the list below that is seen, one of `n`, and where it begins on the screen */
  row: { n: number; i: number; top: number } | null;
}

/** The messages of the open chat, or the rows of the notebook: what is above the one that is being read can be higher or lower after a redraw */
const rows = (): Element[] => Array.from(document.querySelectorAll('#ai-scroll .ai-msg, .nb-item'));

function read(): Place {
  const all = rows(), from = all[0]?.closest('#ai-scroll')?.getBoundingClientRect().top ?? 0;
  const at = all.map((m) => m.getBoundingClientRect()), i = at.findIndex((r) => r.bottom > from);
  return {
    y: window.scrollY, boxes: Array.from(document.querySelectorAll(BOXES), (b) => [b.scrollLeft, b.scrollTop] as const),
    row: i < 0 ? null : { n: at.length, i, top: at[i]!.top },
  };
}

let noted: Place | null = null;
/**
 * The look is about to change, and the page is drawn again for it right afterwards (components/hand-mode.ts): its place has to be read now.
 * Between the two the old page has the rules of the new look and other heights, and the browser moves it.
 */
export function notePlace(): void {
  noted ??= read();
  window.setTimeout(() => { noted = null; });
  // The letters of the new look may still have to come: the lines keep their places then, but not the box of a single word, and the browser
  // must not hold on to one (styles/main.css, [data-anew])
  const root = document.documentElement.dataset;
  root.anew = '';
  window.setTimeout(() => void document.fonts?.ready.then(() => { delete root.anew; }), 100);
}

/** Runs a redraw and puts the page, and the boxes in it, back to where they were */
export function inPlace(draw: () => void): void {
  const { y, boxes, row } = noted ?? read();
  noted = null;
  draw();
  window.scrollTo(0, y);
  const now = document.querySelectorAll(BOXES);
  // (another number of them: it is another page)
  if (now.length !== boxes.length) return;
  if (boxes.some(([left, top]) => left || top)) boxes.forEach(([scrollLeft, scrollTop], i) => { Object.assign(now[i]!, { scrollLeft, scrollTop }); });
  // The messages of a chat and the rows of the notebook above the one that is being read can need more or fewer lines in the other face (the
  // cards of a record see to that themselves: components/review-list.ts)
  const all = row ? rows() : [], box = all[0]?.closest('#ai-scroll');
  if (!row || all.length !== row.n || !(box ? box.scrollTop : y)) return;
  const by = all[row.i]!.getBoundingClientRect().top - row.top;
  if (box) box.scrollTop += by;
  else window.scrollBy(0, by);
}
