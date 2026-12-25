// v3.9, the drawings of the hand-written look: a fine pen, black on white (light on black), one soft grey. They never move the page: each
// one stands in the place of something of the same size, or in room that is free in both looks (room.ts).
// What they show (owner): the world from the atom to the galaxy, and at hand the books and the tools one measures it with; no household things, no mountains, forest or sea.
//   pen.ts     the hand (paths, ellipses, wash, shade)      shapes.ts  arcs, points of light, the continents
//   cosmos.ts  sun, planets, stars, atom, molecule          tools.ts  books, globe, compasses ...
//   scenes.ts  the pictures      icons.ts  the tiles        days.ts (calendar.ts)  Home's calendar      signin.ts  the sign-in pages
//   score.ts   the result        empty.ts  empty lists      still.ts   under a short question
import { h } from '../utils/dom.ts';
import { svg } from '../utils/svg.ts';
import type { ArtPack, TileKind } from './types.ts';
import { days } from './days.ts';
import { empty } from './empty.ts';
import { tileIcon } from './icons.ts';
import { pen } from './pen.ts';
import { endScene, heroScene, waitingScene } from './scenes.ts';
import { score } from './score.ts';
import { signinArt } from './signin.ts';
import { still } from './still.ts';

/** The page's own tile drawing beside its title */
const HEADS: Partial<Record<string, TileKind>> = {
  study: 'study', records: 'records', wrong: 'wrong', banks: 'banks', settings: 'settings', profile: 'profile',
};

export const pack: ArtPack = {
  signin: signinArt,
  days,
  tileIcon,
  heroArt: heroScene,
  score,
  verdict(ok, text, fresh) {
    const p = pen(40, 40, 91);
    p.wash('E20 20 13 13', 2.4, 2);
    p.ink('E20 20 15.4 15.2');
    p.ink(ok ? 'M12.6 20.6 L18 26.4 L28.6 13.4' : 'M14 14 L26 26 M26 14 L14 26', 'a-mark');
    // the key of the system look stays as the measure of the line (not seen), so the page is the same with Aa on and off
    return h('p', { class: `a-verdict ${ok ? 'ok' : 'ng'}${fresh ? ' a-go' : ''}` },
      h('span', { class: 'pverdict a-keep', 'aria-hidden': 'true' }, svg('svg'), text), p.done('a-vd', true), h('span', { class: 'a-vd-w' }, text));
  },
  empty,
  still,
  head: (name) => { const kind = HEADS[name]; return kind ? tileIcon(kind) : null; },
  end: endScene,
  waiting: waitingScene,
};
