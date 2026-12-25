// v2.5: every dashboard visit reads the records again beside the dashboard data, and the newest-record time the client sends
// for the AI study assessment is the largest `at` (the server's MAX(at)), never the first row by id.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOME_STALE_MS, homeStale, loadVisit, noteRecordsRead, takeRecordsRead } from './dash-visit.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('loadVisit asks for the records on every call, beside the dashboard', async () => {
  let dash = 0;
  let recs = 0;
  const f = { dashboard: async () => ++dash, records: async () => ++recs };
  assert.deepEqual(await loadVisit(f), { data: 1, records: 1 });
  assert.deepEqual(await loadVisit(f), { data: 2, records: 2 });
});

test('loadVisit: a failed records request does not fail the dashboard, and the other way round', async () => {
  const boom = async (): Promise<never> => { throw new Error('x'); };
  assert.deepEqual(await loadVisit({ dashboard: async () => 'd', records: boom }), { data: 'd', records: null });
  assert.deepEqual(await loadVisit({ dashboard: boom, records: async () => 'r' }), { data: null, records: 'r' });
});

test('v3.8: Home that comes back into view asks again when it is a minute old, on no other page and not while hidden', () => {
  const at = (o: Partial<Parameters<typeof homeStale>[0]>): boolean => homeStale({ page: 'home', hidden: false, readAt: 100_000, now: 100_000, ...o });
  assert.equal(at({ now: 110_000 }), false, '10 s: quick app switching asks nothing');
  assert.equal(at({ now: 100_000 + HOME_STALE_MS + 1000 }), true, '61 s');
  assert.equal(at({ now: 99_000 }), true, 'the clock was set back');
  for (const o of [{ page: 'study' }, { page: null }, { hidden: true }, { readAt: null }]) assert.equal(at({ now: 900_000, ...o }), false, JSON.stringify(o));
});

test('the dashboard visit refreshes S.records through loadVisit, only when the server does not tell of changes', () => {
  const s = src('./dashboard.ts');
  assert.match(s, /const records = takeRecordsRead\(\) \|\| studyKnown\(\) \? async \(\) => null : fetchRecords;/);
  assert.match(s, /loadVisit\(\{\s*dashboard:\s*fetchDashboard,\s*records\s*\}\)/);
  assert.match(s, /if \(records\) setRecords\(records\);/);
});

test('v3.5: the records the start has just read count once and only for a few seconds', () => {
  assert.equal(takeRecordsRead(1000), false);
  noteRecordsRead(1000);
  assert.equal(takeRecordsRead(4000), true);
  assert.equal(takeRecordsRead(4001), false, 'only one visit');
  noteRecordsRead(1000);
  assert.equal(takeRecordsRead(6001), false, 'too old');
  noteRecordsRead(1000);
  assert.equal(takeRecordsRead(500), false, 'the clock went back');
});

test('the greeting takes the newest time from newestRecordAt, not records[0]', () => {
  const page = src('../pages/dashboard.ts');
  const hello = page.slice(page.indexOf('function hello'), page.indexOf('// ----', page.indexOf('function hello')));
  assert.match(hello, /newestRecordAt\(S\.records\)/);
  assert.doesNotMatch(hello, /rec\[0\]|records\[0\]/);
});
