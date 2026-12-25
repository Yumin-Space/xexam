// The study days come with the records and go with the user. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installFakeDom } from '../utils/fake-dom.ts';

installFakeDom();
const { clearUserData, S, setRecords } = await import('./store.ts');

test('the days of the answer are kept with its records; an answer without them (an older server) leaves none behind', () => {
  setRecords({ records: [], retention: 500, days: [['2026-12-25', 2, 20, 15]] });
  assert.deepEqual([S.records, S.days], [[], [['2026-12-25', 2, 20, 15]]]);
  setRecords({ records: [], retention: 60 });
  assert.deepEqual([S.days, S.recordsRetention], [null, 60]);
  setRecords({ records: [], retention: 500, days: [['2026-12-25', 2, 20, 15]] });
  clearUserData();
  assert.deepEqual([S.records, S.days], [null, null]);
});
