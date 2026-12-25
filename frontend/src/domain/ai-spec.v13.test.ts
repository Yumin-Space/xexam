// v1.3: only a forced new answer sends fresh: true, and when Regenerate forces one.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStudyAsk } from './ai-plus.ts';
import { askSpecFor, freshSpec, studySpec, summarySpec, type StudyTransport } from './ai-spec.ts';
import { type Answer, createKeyBook, emptyEntry, entryView } from './ai-study.ts';
import { createRunner } from './ai-run.ts';

const bodies: Array<Record<string, unknown>> = [];
const tr: StudyTransport = {
  savedStudy: async () => ({ chatId: null, latest: null, lastGood: null }),
  askStudy: async (b) => { bodies.push(b as unknown as Record<string, unknown>); },
  savedSummary: async () => ({ chatId: null, latest: null, lastGood: null }),
  askSummary: async () => {},
  stopChat: async () => {},
};
const ac = new AbortController();
const body = () => buildStudyAsk({
  kind: 'hint', mode: 'practice', key: 'a'.repeat(32), startedAt: 5, questionId: 'q1', no: 1, qlang: 'en', ui: 'en', source: 'practice',
});

describe('v1.3: fresh regenerate', () => {
  it('only the fresh variant sends fresh: true; open / the first ask never does', async () => {
    bodies.length = 0;
    const spec = studySpec(tr, null, body);
    await spec.ask(ac.signal, () => {});
    await freshSpec(spec).ask(ac.signal, () => {});
    assert.equal(bodies[0]!['fresh'], undefined);
    assert.equal(bodies[1]!['fresh'], true);
  });

  it('freshSpec leaves any other spec as it is', () => {
    const s = summarySpec(tr, { id: 3, at: '2026-11-11 10:30' }, () => 'en');
    assert.equal(freshSpec(s), s);
  });

  it('Regenerate forces a new answer only over a finished one that fits; else the plain request may be served for free', () => {
    const spec = studySpec(tr, null, body);
    const shown = (o: Partial<Answer> = {}): { shown: Answer } => ({
      shown: { messageId: 1, status: 'done', error: null, truncated: false, content: 'x', lang: 'en', createdAt: 1, finishedAt: 2, sample: null, ...o },
    });
    assert.equal(askSpecFor(shown(), spec, 'en'), spec.fresh);
    assert.equal(askSpecFor(shown({ lang: null }), spec, 'en'), spec.fresh);
    assert.equal(askSpecFor(undefined, spec, 'en'), spec, 'no answer yet');
    assert.equal(askSpecFor({ shown: null }, spec, 'en'), spec);
    assert.equal(askSpecFor(shown({ lang: 'ja' }), spec, 'en'), spec, 'another language');
    assert.equal(askSpecFor(shown({ answerKey: ['B'] }), spec, 'en', ['C']), spec, 'written for another answer key');
    assert.equal(askSpecFor(shown({ answerKey: ['B'] }), spec, 'en', ['B']), spec.fresh);
  });

  it('a key corrected during a practice: the new analysis has no note, the old one has, and Regenerate forces a new one', async () => {
    const sent: unknown[] = [];
    let server = ['C'];
    const serving: StudyTransport = {
      ...tr,
      askStudy: async (b, _signal, on) => {
        sent.push((b as unknown as Record<string, unknown>)['fresh']);
        on({ event: 'start', data: { chatId: 1, assistantMessageId: sent.length, lang: 'en', answerKey: server } });
        on({ event: 'delta', data: { text: `explains ${server[0]}` } });
        on({ event: 'done', data: {} });
      },
    };
    const book = createKeyBook();
    let page = ['B'];
    const now = (): ReturnType<typeof book.now> => book.now('q1', page);
    const spec = studySpec(serving, null, body, (key) => book.heard('q1', key, page));
    const r = createRunner({ setTimer: () => 0, clearTimer: () => {}, onChange: () => {}, onRefuse: () => {} });
    const note = (): unknown => entryView(r.entry('k') ?? emptyEntry(), 'en', 0, now()).note;
    await r.open('k', spec);
    assert.equal(note(), null, 'the page is old, not the analysis');
    await r.regenerate('k', askSpecFor(r.entry('k'), spec, 'en', now()));
    assert.deepEqual(sent, [undefined, true]);
    assert.equal(note(), null);
    assert.deepEqual(now(), ['C'], 'an analysis written for B gets the note now');
    // the banks were read again, then the key changed once more: the page knows best
    page = ['C'];
    assert.equal(note(), null);
    page = ['D'];
    assert.deepEqual(note(), { kind: 'keyChanged' });
    // the correction was taken back before the page saw it
    page = ['B'];
    server = ['B'];
    await r.regenerate('k', askSpecFor(r.entry('k'), spec, 'en', now()));
    assert.deepEqual(now(), ['B']);
    assert.equal(note(), null);
  });

  it('only the plain study request may be free: the fresh one and a summary always need a request', () => {
    const spec = studySpec(tr, null, body);
    assert.equal(spec.mayBeFree, true);
    assert.ok(!spec.fresh.mayBeFree);
    assert.ok(!summarySpec(tr, { id: 3, at: '2026-11-11 10:30' }, () => 'en').mayBeFree);
  });
});
