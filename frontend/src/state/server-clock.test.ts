import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dayKey } from '../domain/week.ts';
import { noteServerNow, serverNow } from './server-clock.ts';

const at = (h: number, m: number, s = 0): Date => new Date(2026, 11, 25, h, m, s);

describe('server clock', () => {
  it('the same clock: the browser counts, also when the answer took a moment', () => {
    for (const text of ['2026-12-25 23:10', '2026-12-25 23:09', '2026-12-25 23:12']) {
      noteServerNow(text, at(23, 10, 40));
      assert.equal(serverNow(at(23, 11)).getTime(), at(23, 11).getTime(), text);
    }
  });
  it('a server in another time zone: today is its day', () => {
    noteServerNow('2026-12-26 08:10', at(23, 10, 59));
    assert.equal(dayKey(serverNow(at(23, 10))), '2026-12-26');
    assert.equal(serverNow(at(23, 10)).getHours(), 8);
    noteServerNow('2026-12-24 12:10', at(1, 10));
    assert.equal(dayKey(serverNow(at(1, 10))), '2026-12-24');
    // a zone with a half hour
    noteServerNow('2026-12-25 04:40', at(1, 10));
    assert.equal(serverNow(at(1, 10)).getMinutes(), 40);
  });
  it('no time, or no real one: the browser counts again', () => {
    for (const text of [undefined, '', 'soon', '2026-12-26T08:10:00Z']) {
      noteServerNow('2026-12-26 08:10', at(23, 10));
      noteServerNow(text, at(23, 10));
      assert.equal(serverNow(at(23, 10)).getTime(), at(23, 10).getTime(), String(text));
    }
  });
});
