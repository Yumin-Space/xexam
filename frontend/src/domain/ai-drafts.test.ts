// The half-written messages of AI Chat kept in the browser (v3.8): one per chat, dropped when blank, old or broken.
// Made-up texts only. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDrafts, DRAFT_MAX_AGE_MS, DRAFT_MAX_CHARS, DRAFTS_MAX, readDraft, withDraft } from './ai-drafts.ts';
import { aiDraftsKey, aiDraftsOutKey } from '../state/storage-keys.ts';

const NOW = 1_700_000_000_000;

test('every chat and the new chat keep their own draft; a blank text removes it', () => {
  let raw = withDraft(null, 'new', 'half a question', NOW);
  raw = withDraft(raw, 7, 'more about seven\nsecond line', NOW + 1);
  assert.equal(readDraft(raw, 'new', NOW + 2), 'half a question');
  assert.equal(readDraft(raw, 7, NOW + 2), 'more about seven\nsecond line');
  assert.equal(readDraft(raw, 8, NOW + 2), '');
  raw = withDraft(raw, 'new', '  \n', NOW + 3);
  assert.equal(readDraft(raw, 'new', NOW + 4), '');
  assert.equal(withDraft(raw, 7, '', NOW + 5), null, 'nothing left: the key can go');
});

test('old drafts and broken data count as none; the newest ones and a bounded length are kept', () => {
  const raw = withDraft(null, 7, 'x', NOW);
  assert.equal(readDraft(raw, 7, NOW + DRAFT_MAX_AGE_MS), '');
  for (const bad of ['', '{', '[]', '"a"', 'null', '{"7":null}', '{"7":{"text":5,"t":1}}', '{"7":{"text":"a"}}']) assert.equal(readDraft(bad, 7, NOW), '', bad);
  assert.equal(readDraft(withDraft('{', 7, 'ok', NOW), 7, NOW), 'ok');
  assert.equal(readDraft(withDraft(null, 7, 'a'.repeat(DRAFT_MAX_CHARS + 5), NOW), 7, NOW).length, DRAFT_MAX_CHARS);
  let many: string | null = null;
  for (let i = 1; i <= DRAFTS_MAX + 3; i++) many = withDraft(many, i, `d${i}`, NOW + i);
  assert.equal(readDraft(many, 3, NOW + 50), '');
  assert.equal(readDraft(many, 4, NOW + 50), 'd4');
});

test('the drafts belong to one user', () => {
  assert.notEqual(aiDraftsKey(1), aiDraftsKey(2));
  assert.notEqual(aiDraftsOutKey(1), aiDraftsKey(1));
});

/** One browser; every page() is a window of it, `full` makes its storage refuse to write */
function browser() {
  const kept = new Map<string, string>();
  const st = { full: false, now: NOW };
  const page = () => {
    const d = createDrafts({
      keys: () => ({ drafts: 'd', out: 'o' }),
      get: (name) => kept.get(name) ?? null,
      set: (name, value) => {
        if (value == null) kept.delete(name);
        else if (st.full) throw new Error('quota');
        else kept.set(name, value);
      },
      now: () => ++st.now,
    });
    d.signedIn();
    return d;
  };
  return { kept, st, page };
}

test('after a sign-out no window left open writes its draft back; the next sign-in stores drafts again', () => {
  const b = browser();
  const a = b.page();
  const other = b.page();
  a.write(7, 'private words');
  other.signedOut();
  assert.equal(b.kept.has('d'), false);
  a.write(7, 'private words');
  other.write(7, 'late');
  assert.equal(b.kept.has('d'), false, 'neither the other window nor this one');
  assert.equal(a.read(7), 'private words', 'the box of the open window keeps its text');
  a.signedIn();
  a.write(7, 'again');
  assert.equal(b.page().read(7), 'again');
});

test('deleting every chat clears the drafts, and new ones are stored in every window', () => {
  const b = browser();
  const a = b.page();
  const other = b.page();
  a.write(7, 'x');
  other.clear();
  assert.equal(a.read(7), '');
  a.write('new', 'next');
  assert.equal(other.read('new'), 'next');
});

test('a text the storage does not take whole stays while the page is open', () => {
  const b = browser();
  const a = b.page();
  a.write(7, 'old');
  b.st.full = true;
  a.write(7, 'long typed text');
  assert.equal(a.read(7), 'long typed text');
  a.write(7, ' ');
  assert.equal(a.read(7), '');
  b.st.full = false;
  const long = 'a'.repeat(DRAFT_MAX_CHARS + 5);
  a.write(7, long);
  assert.equal(a.read(7), long);
  a.write(7, 'short');
  assert.equal(b.page().read(7), 'short');
});
