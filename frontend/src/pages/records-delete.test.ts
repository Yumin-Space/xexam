// Deleting study records when the answer is slow or another device was faster: the page the person went on to is left alone, a record
// that is already gone goes here too, and "Delete all" names and deletes only what the list shows. Made-up records only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { AuthUser, RecordDetail, RecordSummary } from '../types/api.ts';

const fake = {
  calls: [] as unknown[][],
  /** The answers of the server and of the dialog, set by each test */
  one: async (_id: number): Promise<unknown> => ({}),
  all: async (_stats: boolean, _upTo: number): Promise<unknown> => ({}),
  refresh: async (): Promise<void> => {},
  /** The list the server sends: as `refresh` left it */
  records: (): unknown => S.records,
  answer: async (_o: { body: string }): Promise<boolean> => true,
};
(globalThis as Record<string, unknown>).__fake = fake;
(globalThis as Record<string, unknown>).document = { getElementById: () => null };
const STUBS: Record<string, string> = {
  '/state/actions.ts': `export const render = () => { __fake.calls.push(['render']); };
    export const navigate = (r, o) => { __fake.calls.push(['navigate', r, o]); };
    export const applyRecordsDeleted = (d) => { __fake.calls.push(['applied', d]); };`,
  '/api/progress.ts': `export const deleteRecord = (id) => { __fake.calls.push(['one', id]); return __fake.one(id); };
    export const deleteAllRecords = (s, u) => { __fake.calls.push(['all', s, u]); return __fake.all(s, u); };
    export const fetchRecords = async () => { await __fake.refresh(); return { records: __fake.records(), retention: 500 }; };
    export const fetchProgress = async () => ({ stats: {}, history: [] });`,
  '/utils/dialog.ts': `export const ask = (o) => __fake.answer(o);
    export const askCheck = async (o) => ({ ok: await __fake.answer(o), checked: false });`,
  '/utils/toast.ts': "export const toast = (m) => { __fake.calls.push(['toast', m]); };",
};
registerHooks({
  load: (url, ctx, next) => {
    const hit = Object.keys(STUBS).find((k) => url.endsWith(k));
    return hit ? { format: 'module', source: STUBS[hit], shortCircuit: true } : next(url, ctx);
  },
});

const { ApiError } = await import('../api/client.ts');
const { t } = await import('../i18n/index.ts');
const { S } = await import('../state/store.ts');
const { learnStudy } = await import('../state/digests.ts');
const { deleteBusy, leaveRecord, removeAll, removeOne } = await import('./records-delete.ts');

const rec = (id: number): RecordSummary => ({ id, at: '2026-01-02 10:00:00', percent: 50, kind: 'exam' } as unknown as RecordSummary);
const named = (k: string): unknown[][] => fake.calls.filter((c) => c[0] === k);
const gate = (): { p: Promise<void>; open: () => void } => {
  let open = (): void => {};
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
};

beforeEach(() => {
  fake.calls = [];
  fake.one = async () => ({});
  fake.all = async () => ({});
  fake.refresh = async () => {};
  fake.answer = async () => true;
  S.user = { id: 1 } as AuthUser;
  S.records = [rec(3), rec(2), rec(1)];
  S.recordCache.clear();
  S.route = { name: 'record', id: 2 };
});

test('a deleted record: its page makes way for the list, without an entry to go back to', async () => {
  await removeOne(rec(2), () => leaveRecord(2));
  assert.deepEqual(named('navigate'), [['navigate', { name: 'records' }, { replace: true }]]);
  assert.equal(named('applied').length, 1);
  assert.equal(deleteBusy(), false);
});

test('a slow delete leaves the quiz (or another page) opened meanwhile alone', async () => {
  const g = gate();
  fake.one = () => g.p;
  const done = removeOne(rec(2), () => leaveRecord(2));
  await new Promise((r) => setTimeout(r, 0));
  S.route = { name: 'quiz' };
  const before = named('render').length;
  g.open();
  await done;
  assert.equal(named('applied').length, 1, 'the record is gone from the lists');
  assert.deepEqual(named('navigate'), []);
  assert.equal(named('render').length, before, 'the quiz is not drawn again');
  S.route = { name: 'record', id: 3 };
  leaveRecord(2);
  assert.deepEqual(named('navigate'), [], 'another record stays open');
});

test('an answer that comes after somebody else signed in changes nothing', async () => {
  const g = gate();
  fake.one = () => g.p;
  const done = removeOne(rec(2), () => leaveRecord(2));
  await new Promise((r) => setTimeout(r, 0));
  S.user = { id: 9 } as AuthUser;
  g.open();
  await done;
  assert.deepEqual([named('applied').length, named('navigate').length, named('toast').length], [0, 0, 0]);
});

test('a record already deleted on another device goes here too, also when the list cannot be read again', async () => {
  S.recordCache.set(2, {} as RecordDetail);
  fake.one = async () => { throw new ApiError('http', 404, 'gone'); };
  fake.refresh = async () => { throw new Error('offline'); };
  await removeOne(rec(2), () => leaveRecord(2));
  assert.equal(S.recordCache.has(2), false);
  assert.deepEqual(S.records?.map((r) => r.id), [3, 1]);
  assert.equal(named('navigate').length, 1);
  assert.deepEqual(named('toast'), [['toast', t('records.deleteOne.already')]]);
});

test('any other failure keeps the record and its page', async () => {
  fake.one = async () => { throw new ApiError('http', 500, 'no'); };
  await removeOne(rec(2), () => leaveRecord(2));
  assert.equal(S.records?.length, 3);
  assert.deepEqual(named('navigate'), []);
});

test('"Delete all" reads the list first: the number is the fresh one, and nothing newer than the list is deleted', async () => {
  S.route = { name: 'records' };
  let body = '';
  fake.refresh = async () => { S.records = [rec(12), rec(7), rec(3), rec(2)]; };
  fake.answer = async (o) => { body = o.body; return true; };
  await removeAll();
  assert.match(body, /\b4\b/);
  assert.deepEqual(named('all'), [['all', false, 12]]);
});

test('"Delete all" does not ask when the list cannot be read, is empty by now, or the page was left', async () => {
  let asked = 0;
  fake.answer = async () => { asked += 1; return true; };
  S.route = { name: 'records' };
  fake.refresh = async () => { throw new ApiError('status', 502); };
  await removeAll();
  assert.equal(named('toast').length, 1);
  fake.refresh = async () => { S.records = []; };
  await removeAll();
  S.records = [rec(1)];
  fake.refresh = async () => { S.route = { name: 'home' }; };
  await removeAll();
  assert.deepEqual([asked, named('all').length, deleteBusy()], [0, 0, false]);
});

test('a record deleted on another device does not open from the memory any more', async () => {
  const keep = (): void => { for (const id of [3, 2]) S.recordCache.set(id, {} as RecordDetail); };
  const cached = (): number[] => [...S.recordCache.keys()];
  fake.refresh = async () => { S.records = [rec(3), rec(1)]; };
  // The sign-in state tells of the change: the open page is drawn only once the memory is clean
  keep();
  const drawn = await new Promise<number[]>((done) => learnStudy('changed elsewhere', () => done(cached())));
  assert.deepEqual(drawn, [3]);
  // The list is read again before "Delete all"
  keep();
  S.route = { name: 'records' };
  fake.answer = async () => false;
  await removeAll();
  assert.deepEqual(cached(), [3]);
});
