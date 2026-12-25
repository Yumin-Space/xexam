// Tests only (never part of the app): the saved-session routes of the server in memory, written from the contract and not from
// the code under test: revisions, the merge rules, tombstones, "need state", the cap of five.
import type { SavedAnswer, SavedBody, SavedList } from '../types/api.ts';
import type { SavedState } from '../domain/saved-merge.ts';

interface Row {
  rev: number;
  state: SavedState | null;
  ended: 'finished' | 'discarded' | null;
  savedAt: number;
  device: string;
}

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export class FakeSaved {
  rows = new Map<string, Row>();
  records = new Map<string, number>();
  now = 1_780_000_000;
  /** Every write as it came in */
  log: Array<{ device: string; body: SavedBody }> = [];
  gets = 0;

  stamp(): string {
    return this.open().map(([k, r]) => `${k.slice(0, 4)}:${r.rev}`).sort().join(',');
  }

  private open(): Array<[string, Row]> {
    return [...this.rows].filter(([, r]) => r.state && !r.ended).sort((a, b) => b[1].savedAt - a[1].savedAt);
  }

  private end(key: string, how: 'finished' | 'discarded', device: string): void {
    const r = this.rows.get(key);
    if (r?.ended === 'finished') return;
    this.rows.set(key, { rev: r?.rev ?? 0, state: null, ended: how, savedAt: r?.savedAt ?? this.now, device });
  }

  list(device: string, have: string | null): SavedList {
    this.gets += 1;
    const gone = have ? this.rows.get(have) : undefined;
    const record = have ? this.records.get(have) : undefined;
    const how = record != null ? 'finished' : gone?.ended ?? null;
    return copy({
      stamp: this.stamp(),
      sessions: this.open().slice(0, 5).map(([key, r]) => ({
        key, kind: r.state!.kind, rev: r.rev, savedAt: r.savedAt, answered: 0, total: r.state!.ids.length, timeLeft: null,
        here: r.device === device, ua: `Mozilla/5.0 (${r.device})`, app: false, state: r.state!,
      })),
      ...(have && how ? { ended: { key: have, how, ...(record != null ? { recordId: record } : {}) } } : {}),
    });
  }

  post(device: string, raw: SavedBody): SavedAnswer {
    const b = copy(raw);
    this.log.push({ device, body: b });
    this.now += 1;
    const row = this.rows.get(b.key);
    if (this.records.has(b.key)) return { ok: false, ended: 'finished', recordId: this.records.get(b.key)!, stamp: this.stamp() };
    if (row?.ended) return { ok: false, ended: row.ended, stamp: this.stamp() };
    if (!row?.state && !b.state) return { ok: false, need: 'state', stamp: this.stamp() };
    for (const k of b.replaces ?? []) if (k !== b.key) this.end(k, 'discarded', device);
    if (!row?.state) {
      this.rows.set(b.key, { rev: (row?.rev ?? 0) + 1, state: b.state!, ended: null, savedAt: this.now, device });
      for (const [k] of this.open().slice(5)) this.end(k, 'discarded', device);
      return { ok: true, rev: (row?.rev ?? 0) + 1, stamp: this.stamp() };
    }
    const same = b.base === row.rev;
    const was = row.state;
    if (b.state && same) row.state = { ...b.state, ids: was.ids };
    else {
      const q = b.patch?.q ?? Object.fromEntries(was.ids.map((id) => [id, {
        ...(b.state!.answers[id] ? { a: b.state!.answers[id] } : {}), ...(b.state!.flags.includes(id) ? { f: true } : {}),
        ...(b.state!.checked.includes(id) ? { c: true as const } : {}), ...(b.state!.strikes?.[id] ? { s: b.state!.strikes[id] } : {}),
      }]));
      if (b.patch && !Object.keys(q).length && !same) return { ok: true, rev: row.rev, state: copy(was), stamp: this.stamp() };
      const s = copy(was);
      const p = b.patch ?? b.state!;
      const strikes = { ...(s.strikes ?? {}) };
      for (const [id, e] of Object.entries(q)) {
        if (!s.ids.includes(id)) continue;
        const locked = s.checked.includes(id) && !(e.c && same);
        if (!locked && 'a' in e) {
          if (e.a) s.answers[id] = e.a;
          else delete s.answers[id];
        }
        if (!locked && 's' in e) {
          if (e.s) strikes[id] = e.s;
          else delete strikes[id];
        }
        if (e.f === true && !s.flags.includes(id)) s.flags.push(id);
        if (e.f === false) s.flags = s.flags.filter((x) => x !== id);
        if (e.c && !s.checked.includes(id)) {
          s.checked.push(id);
          delete strikes[id];
        }
      }
      if (Object.keys(strikes).length) s.strikes = strikes;
      else delete s.strikes;
      const used = p.elapsed ?? s.elapsed;
      s.elapsed = same ? used : Math.max(s.elapsed, used);
      s.idx = p.idx;
      if (p.lang) s.lang = p.lang;
      if (p.warned) s.warned = true;
      if (p.timeUp) s.timeUp = true;
      row.state = s;
    }
    row.rev += 1;
    row.savedAt = this.now;
    row.device = device;
    return copy({ ok: true, rev: row.rev, stamp: this.stamp(), ...(same ? {} : { state: row.state }) });
  }

  discard(device: string, key: string): { ok: boolean; stamp: string } {
    this.end(key, 'discarded', device);
    return { ok: true, stamp: this.stamp() };
  }

  attempt(device: string, key: string, recordId: number): void {
    this.records.set(key, recordId);
    this.end(key, 'finished', device);
  }

  /** Another device goes on with a session: `change` edits a copy of its state, sent as one patch */
  other(key: string, q: NonNullable<SavedBody['patch']>['q'], part: Partial<NonNullable<SavedBody['patch']>> = {}, device = 'phone'): SavedAnswer {
    const row = this.rows.get(key)!;
    const s = row.state!;
    return this.post(device, {
      key, kind: s.kind, answered: 0, total: s.ids.length, startedAt: s.startedAt, timeLeft: null, base: row.rev,
      patch: { idx: s.idx, elapsed: s.elapsed + 1, q, ...part },
    });
  }
}
