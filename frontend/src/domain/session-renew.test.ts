import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Question } from '../types/api.ts';
import { cleanAnswer, renewQuiz, type QuizParts } from './session-renew.ts';

const make = (id: string, o: Partial<Question> = {}): Question => ({
  id, bank: 1, sheet: 'S1', kind: 'single', stem: `Sample ${id}`, options: ['A', 'B', 'C'].map((key) => ({ key, text: key })), items: [], answer: ['A'], ...o,
}) as unknown as Question;
const quiz = (qs: Question[], o: Partial<QuizParts> = {}): QuizParts => ({ qs, answers: {}, checked: new Set(), strikes: {}, ...o });

test('nothing changed: nothing to do, also when the questions are new objects', () => {
  assert.equal(renewQuiz(quiz([make('q1'), make('q2')]), [make('q1'), make('q2')]), null);
});

test('a corrected answer key: the answer and the check stay, the question is the new one', () => {
  const old = make('q2');
  const r = renewQuiz(quiz([make('q1'), old], { answers: { q1: ['B'], q2: ['A'] }, checked: new Set(['q1', 'q2']) }), [make('q1', { answer: ['B'] }), make('q2')])!;
  assert.deepEqual([r.qs[0]!.answer, r.answers, [...r.checked], [...r.changed]], [['B'], { q1: ['B'], q2: ['A'] }, ['q1', 'q2'], ['q1']]);
  assert.equal(r.qs[1], old);
});

test('an option that is gone takes its answer, its check and its cross with it', () => {
  const now = make('q1', { options: [{ key: 'A', text: 'A' }, { key: 'B', text: 'B' }] as Question['options'] });
  const r = renewQuiz(quiz([make('q1')], { answers: { q1: ['C'] }, checked: new Set(['q1']), strikes: { q1: ['B', 'C'] } }), [now])!;
  assert.deepEqual([r.answers, [...r.checked], r.strikes], [{}, [], { q1: ['B'] }]);
});

test('a deleted question stays in the quiz', () => {
  const gone = make('q1');
  const r = renewQuiz(quiz([gone, make('q2')], { answers: { q1: ['A'] } }), [make('q2', { stem: 'New' } as Partial<Question>)])!;
  assert.equal(r.qs[0], gone);
  assert.deepEqual(r.answers, { q1: ['A'] });
});

test('cleanAnswer: one letter for a single choice, only choices that exist for a hotspot', () => {
  assert.deepEqual(cleanAnswer(make('q'), ['B', 'C', 'B', 4]), ['B']);
  assert.equal(cleanAnswer(make('q'), ['Z']), undefined);
  const hs = make('h', { kind: 'hotspot', options: [], items: [{ text: 'x', choices: ['Yes', 'No'] }, { text: 'y', choices: ['Yes', 'No'] }] as Question['items'] });
  assert.deepEqual(cleanAnswer(hs, [1, 7]), [1, null]);
  assert.equal(cleanAnswer(hs, [null, 9]), undefined);
});
