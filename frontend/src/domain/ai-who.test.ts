// v1.3 sprint 2: what the line above a message names. In free mode administrators see "connection · model" and
// normal users the model (v3.6); otherwise it is only the "AI" mark. Made-up names only. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEvent, chatNames, emptyChat, lacksNames, localFail, localRegenerate, mayChooseModel, startOf, whoParts, withNames } from './ai-chat.ts';

const MODEL = 'demo-chat-small';
const CONN = 'Demo link';
const NOW = 1_700_000_000;

test('a question is always "you"', () => {
  for (const names of ['none', 'model', 'api'] as const) {
    assert.deepEqual(whoParts({ role: 'user', model: MODEL, connection: CONN }, names), { mark: 'you', connection: null, model: null });
  }
});

test('outside free mode nobody sees the model or connection, even in stale data', () => {
  assert.deepEqual(whoParts({ role: 'assistant', model: MODEL, connection: CONN }, 'none'), { mark: 'ai', connection: null, model: null });
});

test('an answer without a model is the "AI" mark for everyone', () => {
  for (const names of ['none', 'model', 'api'] as const) {
    for (const model of [undefined, null, '']) {
      assert.equal(whoParts({ role: 'assistant', model }, names).mark, 'ai');
    }
  }
});

test('an administrator sees connection and model', () => {
  assert.deepEqual(whoParts({ role: 'assistant', model: MODEL, connection: CONN }, 'api'), { mark: null, connection: CONN, model: MODEL });
});

test('an administrator with a model and no connection keeps the model only', () => {
  for (const connection of [undefined, null, '']) {
    assert.deepEqual(whoParts({ role: 'assistant', model: MODEL, connection }, 'api'), { mark: null, connection: null, model: MODEL });
  }
});

test('a non-administrator start frame yields no model and no connection', () => {
  const data = {
    chatId: 11, chatTitle: 'T', userMessageId: 21, assistantMessageId: 22, newChat: true, retry: false, free: false,
    chatKind: 'chat', mode: 'send', parentId: null, userParentId: null,
  };
  const d = startOf(data)!;
  assert.equal(d.model, '');
  assert.equal(d.connection, undefined);
  const s = applyEvent(emptyChat(), { event: 'start', data }, NOW);
  const msg = s.messages[s.messages.length - 1]!;
  assert.ok(!msg.model);
  assert.equal(msg.connection, undefined);
  assert.equal(whoParts(msg, 'none').mark, 'ai');
});

test('an administrator start frame names both', () => {
  const data = {
    chatId: 11, chatTitle: 'T', userMessageId: 21, assistantMessageId: 22, newChat: true, retry: false, free: false,
    model: MODEL, connection: CONN,
  };
  const s = applyEvent(emptyChat(), { event: 'start', data }, NOW);
  const msg = s.messages[s.messages.length - 1]!;
  assert.deepEqual(whoParts(msg, 'api'), { mark: null, connection: CONN, model: MODEL });
});

test('v3.6: free mode names the API and model to an administrator, the model alone to a normal user; without it nobody', () => {
  const answer = { role: 'assistant' as const, model: MODEL, connection: CONN };
  assert.deepEqual(whoParts(answer, chatNames(true, true)), { mark: null, connection: CONN, model: MODEL });
  assert.deepEqual(whoParts(answer, chatNames(false, true)), { mark: null, connection: null, model: MODEL }, 'never the API, even in stale data');
  for (const admin of [true, false]) {
    assert.deepEqual(whoParts(answer, chatNames(admin, false)), { mark: 'ai', connection: null, model: null });
  }
});

test('v3.6: only an administrator in free mode may choose the API, model and strength', () => {
  assert.equal(mayChooseModel(true, true), true);
  assert.equal(mayChooseModel(true, false), false);
  assert.equal(mayChooseModel(false, true), false, 'a normal user in free mode only sees the name');
  assert.equal(mayChooseModel(false, false), false);
});

test('v3.6: names read after free mode was switched on go into the open chat and change nothing else', () => {
  const start = (assistantMessageId: number, model?: string) => ({
    event: 'start', data: { chatId: 11, chatTitle: 'T', userMessageId: assistantMessageId - 1, assistantMessageId, mode: 'send', parentId: null, userParentId: null, ...(model ? { model } : {}) },
  });
  let s = applyEvent(emptyChat(), start(22), NOW);
  s = applyEvent(s, { event: 'delta', data: { text: 'Hello' } }, NOW);
  assert.equal(lacksNames(emptyChat()), false);
  assert.equal(lacksNames(s), true);
  const named = withNames(s, [{ id: 21, model: MODEL }, { id: 22, model: MODEL }, { id: 99, model: MODEL }]);
  assert.equal(lacksNames(named), false);
  assert.deepEqual(named, { ...s, messages: s.messages.map((m) => (m.id === 22 ? { ...m, model: MODEL } : m)) }, 'the question, the text and the stream stay');
  assert.deepEqual(withNames(s, [{ id: 22, model: null }]), s, 'the server sent none');
  const refused = localFail(withNames(localRegenerate({ ...s, streamingId: null, running: false }, 22), [{ id: 22, model: MODEL }]));
  assert.equal(refused.messages[1]!.model, MODEL, 'a Regenerate the server refuses brings the answer back with its name');
  assert.equal(withNames(named, [{ id: 22, model: 'another' }]).messages[1]!.model, MODEL, 'a known name stays');
});
