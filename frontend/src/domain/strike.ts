// v3.4: crossed-out answer options. The user's own marks: never graded, never sent, only kept in the saved session.
import type { Question } from '../types/api.ts';
import type { Answer } from './grading.ts';

/** Per question id: the struck option keys, sorted, never empty */
export type Strikes = Record<string, string[]>;

/** Hotspot questions have no strike buttons (D1) */
export const canStrike = (q: Pick<Question, 'kind'>): boolean => q.kind !== 'hotspot';

export function isStruck(s: Strikes, qid: string, key: string): boolean {
  return s[qid]?.includes(key) ?? false;
}

/** A copy with `key` struck (on) or not; keys sorted; a question with no key left is removed */
export function withStrike(s: Strikes, qid: string, key: string, on: boolean): Strikes {
  const cur = s[qid] ?? [];
  const keys = on ? [...new Set([...cur, key])].sort() : cur.filter((k) => k !== key);
  const out: Strikes = { ...s };
  if (keys.length) out[qid] = keys;
  else delete out[qid];
  return out;
}

/** A copy without the question (used by checkAnswer) */
export function withoutQuestion(s: Strikes, qid: string): Strikes {
  const out: Strikes = { ...s };
  delete out[qid];
  return out;
}

/** What a tap on the strike button does: the new strike state and whether the key must leave the answer first */
export function strikeToggle(s: Strikes, qid: string, ans: Answer | undefined, key: string): { on: boolean; unpick: boolean } {
  const on = !isStruck(s, qid, key);
  return { on, unpick: on && Array.isArray(ans) && ans.includes(key) };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** loadSaved: never throws; keeps only questions in `qs`, not hotspot, not checked, keys that exist, not picked; dedupe + sort */
export function readStrikes(raw: unknown, qs: readonly Question[], answers: Record<string, Answer>, checked: ReadonlySet<string>): Strikes {
  const out: Strikes = {};
  if (!isObj(raw)) return out;
  for (const q of qs) {
    if (!canStrike(q) || checked.has(q.id) || !Object.prototype.hasOwnProperty.call(raw, q.id)) continue;
    const a = raw[q.id];
    if (!Array.isArray(a)) continue;
    const have = new Set(q.options.map((o) => o.key));
    const picked = answers[q.id];
    const keys = [...new Set(a.filter((k): k is string => typeof k === 'string' && have.has(k) && !(Array.isArray(picked) && picked.includes(k))))].sort();
    if (keys.length) out[q.id] = keys;
  }
  return out;
}

/** stateFrom (state/session-storage.ts): drops checked questions; undefined when nothing is struck (the key is then left out of the JSON) */
export function writeStrikes(s: Strikes, checked: ReadonlySet<string>): Strikes | undefined {
  const out: Strikes = {};
  for (const [qid, keys] of Object.entries(s)) if (!checked.has(qid) && keys.length) out[qid] = [...keys];
  return Object.keys(out).length ? out : undefined;
}
