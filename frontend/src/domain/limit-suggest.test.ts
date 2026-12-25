import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minutesEach, stepMinutes, suggestMinutes } from './limit-suggest.ts';

test('the proposal is a minute and a half for each question, rounded up to five minutes', () => {
  const pairs: Array<[number, number]> = [[0, 5], [1, 5], [3, 5], [4, 10], [5, 10], [20, 30], [51, 80], [100, 150], [400, 600], [5000, 600]];
  for (const [n, minutes] of pairs) assert.equal(suggestMinutes(n), minutes, `${n} questions`);
});

test('the buttons go to the next multiple of five and stay between 5 and 600', () => {
  assert.equal(stepMinutes('30', 1, 20), 35);
  assert.equal(stepMinutes('30', -1, 20), 25);
  assert.equal(stepMinutes('33', 1, 20), 35);
  assert.equal(stepMinutes('33', -1, 20), 30);
  assert.equal(stepMinutes('5', -1, 20), 5);
  assert.equal(stepMinutes('3', 1, 20), 5);
  assert.equal(stepMinutes('598', 1, 20), 600);
  assert.equal(stepMinutes('600', 1, 20), 600);
  // a short time that was typed: − never makes it longer
  for (const raw of ['1', '2', '3', '4']) assert.equal(stepMinutes(raw, -1, 20), Number(raw));
  assert.equal(stepMinutes('7', -1, 20), 5);
  for (const raw of ['', 'abc', '0', '9999']) assert.equal(stepMinutes(raw, 1, 20), 30, `"${raw}" starts again from the proposal`);
});

test('the time for one question: one decimal, nothing for an invalid time', () => {
  assert.equal(minutesEach('30', 20), '1.5');
  assert.equal(minutesEach('40', 20), '2');
  assert.equal(minutesEach('10', 3), '3.3');
  assert.equal(minutesEach('1', 300), '0.1');
  assert.equal(minutesEach('', 20), null);
  assert.equal(minutesEach('30', 0), null);
});
