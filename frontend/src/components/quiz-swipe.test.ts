// v3.9: when a sideways move on the question card means another question (pure rule; the touch part needs a browser).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { swipeResult } from './quiz-swipe.ts';

const both = { prev: true, next: true };

test('far enough: to the left the next question, to the right the one before', () => {
  assert.equal(swipeResult(-120, 0, 366, both), 1);
  assert.equal(swipeResult(120, 0, 366, both), -1);
  assert.equal(swipeResult(-90, 0, 366, both), 0);
  // a narrow card needs less
  assert.equal(swipeResult(-90, 0, 296, both), 1);
});

test('a quick flick counts too, but not one that goes back at the end', () => {
  assert.equal(swipeResult(-50, -0.8, 366, both), 1);
  assert.equal(swipeResult(-50, 0.8, 366, both), 0);
  assert.equal(swipeResult(-20, -2, 366, both), 0);
});

test('at both ends nothing happens: a swipe never finishes a quiz', () => {
  assert.equal(swipeResult(-300, -2, 366, { prev: true, next: false }), 0);
  assert.equal(swipeResult(300, 2, 366, { prev: false, next: true }), 0);
});
