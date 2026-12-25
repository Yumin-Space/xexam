"""v3.5 checks: the layout fixes that no unit test can measure.

  W-V35-REC-1  records (riley)  the record of a submitted exam whose questions were all left open: no sideways scroll, the
                                summary stands beside the score and is at least 150 px wide, the note on open questions is there
  W-V35-GAP-1  records, ai-settings, profile, logs, banks, home (admin)
                                the space under the page head with a button (Study records) and under the connection line of AI
                                settings is at least 8 px; the time zone list, the log filters and the category name field
                                have at least 6 px inner padding; the drawing on Home's big tile is not drawn or at least 50 px wide
  W-V35-QZ-1   quiz (riley)     a practice of 51 questions, jumped to a late one. Phones: the closed answer-sheet drawer is not
                                laid out; on opening, its body shows at once and the current tile is inside it. From 768 px on:
                                the progress line ends with the answer-sheet card
  W-V35-LAND-1 study            844x390: why a start button is grey. Nothing ticked, v3.9: somebody with a record (lee) has "Same as last
                                time" there, whole and beside the two grey buttons, the reason stays for screen readers; somebody without
                                one reads the reason beside the buttons, not cut. Two banks ticked (Start exam is grey): the reason has its
                                own line above the buttons, is not cut and lies inside the bar
  W-V35-ACT-1  banks (admin)    360x740, in English also 393x852 (fixed sizes): Download, Update and Delete of
                                every bank share one row, inside the card; the tap areas do not overlap
  W-V35-SAVE-1 quiz (riley)     exam and practice, the last question, the save held back by the check: every visible finish button
                                keeps its place and size to 0.5 px, is grey and busy and says "Saving" inside its edges; an answer
                                tapped meanwhile changes nothing and shows the toast; then the result page follows
  W-V35-MISS-1 home (riley)     Most missed, 393x852 and 1440x900: the bank practised last is on the board (made with fewer open
                                questions than another, a minute later); choosing another bank changes only the card, with and
                                without a very long question opened: page height, scroll position, the card's box and every other
                                block stay, the focus is on the box (v3.9: the question missed most often stands under the board from the
                                start; on a touch screen, where no room is kept for the longest one, a longer question makes the card longer:
                                then its upper edge, the scroll position and all above it stay, and what lies under it moves down by just
                                that; it never gets shorter); the menu is inside the screen and lists every practised bank
                                (phones: 44 px rows; once it is scrolled off the screen the next tap is not lost); a question is
                                gone after two right answers in a row, not after one

Registered in checks.py (GROUPS_V35); run alone with --only 'W-V35-*'. Each case keeps its own sizes under --full. Made-up data
only: the records are made with every question open and deleted again; an open question counts nowhere in an exam, but the two of
a W-V35-SAVE-1 practice stay in riley's statistics as wrong, and so do the answers of W-V35-MISS-1 (its records are deleted).
"""
import json
import time

import seed
from checks import LANGS, SETUP, TICK_ALL_JS, cat, goto, phone, start_quiz, until
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases

PHONE, SMALL, LAND = (393, 852), (360, 740), (844, 390)
TABLET, DESKTOP = (768, 1024), (1280, 800)

# the first line of .says: on phones .says itself has no box (display: contents)
REC_JS = """
const s = document.querySelector('.score.rec-score'); if (!s) return null;
const b = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return {l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width}; };
return {big: b(s.querySelector('.big')), says: b(s.querySelector('.says > p')), note: b(s.querySelector('.rec-opennote')),
  sideways: document.documentElement.scrollWidth - innerWidth, vw: innerWidth};"""

# the space between an element and what follows it: the next element with a height, in the page or in its parent
GAP_JS = """
const e = document.querySelector('%s'); if (!e) return null;
let n = e; const next = () => { while (n && !n.nextElementSibling) n = n.parentElement; n = n && n.nextElementSibling; };
next(); while (n && !n.getBoundingClientRect().height) next();
if (!n) return null;
const kids = [...e.querySelectorAll('.btn')].filter((x) => x.getBoundingClientRect().height);
const low = Math.max(e.getBoundingClientRect().bottom, ...kids.map((x) => x.getBoundingClientRect().bottom));
return Math.round((n.getBoundingClientRect().top - low) * 10) / 10;"""
PAD_JS = "const e = document.querySelector('%s'); return e ? parseFloat(getComputedStyle(e).paddingLeft) : null;"
PLANE_JS = """
const e = document.querySelector('.dash-doodle'); if (!e) return null;
return {hand: document.documentElement.hasAttribute('data-hand'), w: Math.round(e.getBoundingClientRect().width)};"""

DRAWER_JS = """
const rail = document.getElementById('qz-rail'), body = rail && rail.querySelector('.rail-body'), cur = rail && rail.querySelector('.tile.cur');
if (!body || !cur) return null;
const b = body.getBoundingClientRect(), c = cur.getBoundingClientRect();
return {open: rail.classList.contains('open'), cv: getComputedStyle(body).contentVisibility, n: cur.textContent,
  inside: c.height > 0 && c.top >= b.top - 1 && c.bottom <= b.bottom + 1,
  seen: cur.checkVisibility ? cur.checkVisibility({contentVisibilityAuto: true}) : true};"""
LINE_JS = """
const m = document.querySelector('.meter'), r = document.getElementById('qz-rail');
return m && r ? {m: m.getBoundingClientRect().right, r: r.getBoundingClientRect().right} : null;"""


def open_record(rc):
    """A submitted exam of riley with 51 open questions; returns its id. Nothing was answered, so no statistic changes."""
    s = rc.session('riley')
    qs = s.call('/api/bank')['questions']
    bank = max({q['bank'] for q in qs}, key=lambda b: sum(q['bank'] == b for q in qs))
    qs = [q for q in qs if q['bank'] == bank][:51]
    got = s.call('/api/attempt', {'results': [{'id': q['id'], 'correct': False, 'answer': None} for q in qs],
                                  'sheets': sorted({q['sheet'] for q in qs}), 'mode': 'all', 'seconds': 95, 'kind': 'exam',
                                  'end': 'submit'})
    return got['recordId']


def rec_case(rc, lang, theme, size):
    rid = open_record(rc)
    p = []
    try:
        d = rc.dev('riley', lang, theme, size)
        goto(d, '#/records/%d' % rid)
        until(d, "document.querySelector('.score.rec-score')", 10.0)
        time.sleep(0.4)
        r = js(d, REC_JS)
        if not r:
            p.append('the record did not open')
        else:
            if r['sideways'] > 1:
                p.append('the page is %d px wider than the viewport' % r['sideways'])
            if not r['note']:
                p.append('no note on the open questions (.rec-opennote)')
            if r['says']['w'] < 150:
                p.append('the summary is only %d px wide' % r['says']['w'])
            if r['says']['l'] < r['big']['r'] - 0.5 or r['says']['t'] > r['big']['b']:
                p.append('the summary does not stand beside the score')
        verdict(rc, 'W-V35-REC-1', 'records', 'open-questions', 'riley', lang, theme, size, d, p,
                'the summary stands beside the score, no sideways scroll')
    finally:
        rc.session('riley').call('/api/records/delete', {'id': rid})


def gap_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []

    def least(what, value, limit):
        if value is None:
            p.append('%s: not found' % what)
        elif value < limit:
            p.append('%s: %s px, expected at least %d' % (what, value, limit))

    goto(d, '#/records')
    until(d, "document.querySelector('.page-head .btn')", 8.0)
    least('space under the head of Study records', js(d, GAP_JS % '.page-head'), 8)
    goto(d, '#/ai-settings')
    until(d, "document.querySelector('.ais-svc-ok')", 10.0)
    least('space under the connection line of AI settings', js(d, GAP_JS % '.ais-svc-ok'), 8)
    goto(d, '#/profile')
    until(d, "document.querySelector('.pf-tz')", 8.0)
    least('padding of the time zone list', js(d, PAD_JS % '.pf-tz'), 6)
    goto(d, '#/logs')
    until(d, "document.querySelector('.act-sel')", 8.0)
    least('padding of the log filters', js(d, PAD_JS % '.act-sel'), 6)
    goto(d, '#/banks')
    until(d, "document.querySelector('#bk-catmanage')", 8.0)
    d.js("document.querySelector('#bk-catmanage').click(); 1")
    until(d, "document.querySelector('#bkc-name')", 5.0)
    least('padding of the category name field', js(d, PAD_JS % '#bkc-name'), 6)
    d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
    goto(d, '#/')
    until(d, "document.querySelector('.dash-hero')", 8.0)
    plane = js(d, PLANE_JS)
    if not plane:
        p.append('no .dash-doodle on Home')
    elif 0 < plane['w'] < 50:
        p.append('the drawing on the big tile is only %d px wide' % plane['w'])
    verdict(rc, 'W-V35-GAP-1', 'records', 'spaces', 'admin', lang, theme, size, d, p, 'spaces, field padding and the drawing on the big tile are as set')


def quiz_case(rc, lang, theme, size):
    d = rc.dev('riley', lang, theme, size)
    p = []
    start_quiz(d, 'practice', 51)
    d.js("document.querySelectorAll('#qz-rail .tile')[44].click(); 1")
    if not until(d, "document.querySelectorAll('#qz-rail .tile')[44].classList.contains('cur')", 5.0):
        p.append('the tile of question 45 did not open it')
    time.sleep(0.5)
    if phone(size):
        s = js(d, DRAWER_JS)
        if not s or s['open'] or s['cv'] != 'hidden':
            p.append('closed drawer: %s, expected content-visibility hidden' % s)
        d.tap_sel('#qz-pos', 0, 0.0)
        until(d, "document.getElementById('qz-rail').classList.contains('open')", 3.0, 0.05)
        s = js(d, DRAWER_JS)
        if not s or s['cv'] != 'visible' or not s['seen']:
            p.append('drawer just opened: its body is not shown (%s)' % s)
        time.sleep(0.6)
        s = js(d, DRAWER_JS)
        if not s or s['n'] != '45' or not s['inside']:
            p.append('open drawer: the current tile is not in view (%s)' % s)
    else:
        s = js(d, LINE_JS)
        if not s or abs(s['m'] - s['r']) > 1:
            p.append('the progress line and the answer-sheet card do not end together (%s)' % s)
    verdict(rc, 'W-V35-QZ-1', 'quiz', 'drawer-and-line', 'riley', lang, theme, size, d, p,
            'the drawer is laid out only when open and shows the current tile; the progress line ends with the cards')
    goto(d, SETUP, 0.4)      # leave the quiz


# ------------------------------------------------------------------------------------------------ W-V35-LAND-1
SCOPE_JS = """
const e = document.querySelector('.home-scope'), g = document.querySelector('.home-go'), b = document.querySelector('.home-go-btns'), again = document.getElementById('home-again');
if (!e || !g || !b) return null;
const r = e.getBoundingClientRect(), bar = g.getBoundingClientRect(), btns = b.getBoundingClientRect();
const range = document.createRange(); range.selectNodeContents(e); const t = range.getBoundingClientRect();
const off = (x) => x.disabled || x.getAttribute('aria-disabled') === 'true';
const inBar = (t) => t.width > 0 && t.left >= bar.left - 0.5 && t.right <= Math.min(bar.right, innerWidth) + 0.5 && t.top >= bar.top - 0.5 && t.bottom <= innerHeight + 0.5;
const beside = (x) => x.right <= btns.left + 0.5 && x.top < btns.bottom && x.bottom > btns.top;
const key = again && again.getClientRects().length ? again.getBoundingClientRect() : null;
return {text: e.textContent, onlyRead: e.classList.contains('sr-only'), cut: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1 || t.right > r.right + 1,
  above: r.bottom <= btns.top + 0.5, beside: beside(r), inBar: inBar(t),
  // the key itself: its title and its number are whole (the names of the banks may end in dots), it stands beside the buttons
  key: key && {beside: beside(key), inBar: inBar(key), h: key.height, cut: ['.home-again-t b', '.home-again-n'].some((s) => { const x = again.querySelector(s); return x.scrollWidth > x.clientWidth + 1; })},
  exam: off(document.querySelector('.home-go-exam')), practice: off(document.querySelector('.home-go-practice'))};"""


def land_case(rc, lang, theme, size):
    p = []

    def look(d, what, key, practice_off):
        s = js(d, SCOPE_JS)
        if not s:
            p.append('%s: no start bar' % what)
            return None
        want = cat(lang, key).split('{')[0]
        if not want or not s['text'].startswith(want):
            p.append('%s: the line reads "%s", expected "%s"' % (what, s['text'], cat(lang, key)))
        if not s['exam'] or s['practice'] != practice_off:
            p.append('%s: Start exam grey %s, Start practice grey %s' % (what, s['exam'], s['practice']))
        if not s['onlyRead'] and (s['cut'] or not s['inBar']):
            p.append('%s: the text is cut %s, inside the bar and the screen %s' % (what, s['cut'], s['inBar']))
        return s

    def study(user):
        d = rc.dev(user, lang, theme, size)
        goto(d, SETUP)
        until(d, "document.querySelector('.home-scope') && document.querySelector('.home-picklist input[type=checkbox]')", 10.0)
        return d

    s = look(study(rc.made_user('no-record')), 'no record, nothing ticked', 'home.scopeNoSheet', True)
    if s and (s['onlyRead'] or s['key'] or not s['beside']):
        p.append('no record, nothing ticked: the reason is shown %s and beside the buttons %s, "Same as last time" is there %s' % (not s['onlyRead'], s['beside'], bool(s['key'])))
    d = study('lee')
    s = look(d, 'nothing ticked', 'home.scopeNoSheet', True)
    if s and (not s['onlyRead'] or not s['key'] or s['key']['cut'] or not s['key']['beside'] or not s['key']['inBar'] or s['key']['h'] < 43.5):
        p.append('nothing ticked: "Same as last time" is %s, the reason only for screen readers %s' % (s['key'], s['onlyRead']))
    d.js(TICK_ALL_JS)
    until(d, "document.querySelector('.home-scope.home-scope-warn')", 5.0)
    time.sleep(0.5)                          # with the first tick the options come in softly
    s = look(d, 'two banks ticked', 'home.examOneBank', False)
    if s and (s['onlyRead'] or not s['above']):
        p.append('two banks ticked: no line of its own above the buttons')
    verdict(rc, 'W-V35-LAND-1', 'study', 'grey-reason', 'lee', lang, theme, size, d, p,
            'nothing ticked: "Same as last time", or the reason, beside the buttons; two banks: the reason in full on its own line')


# ------------------------------------------------------------------------------------------------ W-V35-ACT-1
ACT_JS = """
return [...document.querySelectorAll('.bk-bank')].map((card) => {
  const c = card.getBoundingClientRect(), bs = [...card.querySelectorAll('.bk-bankacts .bk-act')];
  const r = bs.map((b) => b.getBoundingClientRect()), hit = bs.map((b) => window.__walk.hitBox(b));
  return {name: card.querySelector('.bk-bankname').textContent, n: bs.length, tops: [...new Set(r.map((x) => Math.round(x.top)))].length,
    over: r.some((x) => x.right > c.right + 0.5 || x.left < c.left - 0.5), cut: bs.some((b) => b.scrollWidth > b.clientWidth + 1),
    hits: hit.some((x, i) => i > 0 && x.l < hit[i - 1].r - 0.5)};
});"""


def act_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    goto(d, '#/banks')
    until(d, "document.querySelector('.bk-bank .bk-act')", 10.0)
    p, cards = [], js(d, ACT_JS)
    if max([c['n'] for c in cards] or [0]) < 3:
        p.append('no bank with Download, Update and Delete')
    for c in cards:
        for bad, what in ((c['tops'] > 1, 'its actions take %d rows' % c['tops']), (c['over'], 'an action sticks out of the card'),
                          (c['cut'], 'a label is cut'), (c['hits'], 'tap areas overlap')):
            if bad:
                p.append('%s: %s' % (c['name'], what))
    verdict(rc, 'W-V35-ACT-1', 'banks', 'one-row', 'admin', lang, theme, size, d, p, 'the actions of %d banks are on one row each' % len(cards))


# ------------------------------------------------------------------------------------------------ W-V35-SAVE-1
# The next POST /api/attempt waits for window.__letSave(); its answer's record id is kept for the clean-up
HOLD_JS = """
const of = window.fetch; window.__saved = null; window.__held = false;
window.fetch = async (u, o) => {
  if (!String((u && u.url) || u).endsWith('/api/attempt')) return of(u, o);
  window.__held = true; await new Promise((r) => { window.__letSave = r; });
  const res = await of(u, o); try { window.__saved = (await res.clone().json()).recordId; } catch (e) { /* the page reports it */ }
  return res;
};
return 1;"""
FINISH_BTNS_JS = """
const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
const out = {};
for (const f of ['q-submit', 'q-next', 'rail-submit']) {
  const e = document.querySelector('[data-focus="' + f + '"]'); if (!e || !shown(e)) continue;
  const r = e.getBoundingClientRect(), n = e.querySelector('.saving-l');
  const parts = n ? [...n.querySelectorAll('.l-full, .l-short')].filter(shown) : [], t = parts.map((x) => x.getBoundingClientRect());
  out[f] = {box: [r.left, r.top, r.width, r.height], text: parts.map((x) => x.textContent).join('|'), bg: getComputedStyle(e).backgroundColor,
    busy: e.classList.contains('is-saving') && e.getAttribute('aria-busy') === 'true' && e.getAttribute('aria-disabled') === 'true',
    inside: t.every((x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5)};
}
return out;"""
ANSWER_JS = """
const pick = document.querySelector('.hs-item .chip') || document.querySelector('.opt'); if (!pick) return null;
const state = () => document.querySelector('#qz-rail .tile.cur').className + [...document.querySelectorAll('.opt, .hs-item .chip')].map((e) => e.className + e.getAttribute('aria-pressed') + e.getAttribute('aria-checked')).join();
const before = state(); pick.click(); const toast = document.getElementById('toast');
return {same: state() === before, toast: toast.classList.contains('show') ? toast.textContent : ''};"""


def save_case(rc, lang, theme, size, kind):
    d = rc.dev('riley', lang, theme, size)
    p, rid = [], None
    start_quiz(d, kind, 2)
    d.js("document.querySelectorAll('#qz-rail .tile')[1].click(); 1")
    until(d, "document.querySelectorAll('#qz-rail .tile')[1].classList.contains('cur')", 5.0)
    time.sleep(0.8)          # a press on Submit within 0.6 s of a question change is taken for a second tap on Next (v3.8)
    js(d, HOLD_JS)
    before = js(d, FINISH_BTNS_JS)
    try:
        # the dialog's OK button is found by its text: which button is the coloured one depends on the open questions
        ok = json.dumps(cat(lang, 'act.submit.ok' if kind == 'exam' else 'quiz.practice.finish'))
        d.js("document.querySelector('[data-focus=\"q-next\"]').click(); 1")
        until(d, "document.querySelector('dialog[open] .btn')", 5.0)
        d.js("(() => { const b = [...document.querySelectorAll('dialog[open] .btn')].find((x) => x.textContent.trim() === %s); if (b) b.click(); return !!b })()" % ok)
        if not until(d, 'window.__held', 5.0):
            p.append('the save did not start')
        else:
            time.sleep(0.4)
            held = js(d, FINISH_BTNS_JS)
            texts = (cat(lang, 'quiz.saving'), cat(lang, 'quiz.savingShort'))
            if len(before) < 2 or set(held) != set(before):
                p.append('finish buttons before %s, while saving %s (at least 2 expected)' % (sorted(before), sorted(held)))
            for f in sorted(set(held) & set(before)):
                a, b = before[f], held[f]
                if any(abs(x - y) > 0.5 for x, y in zip(a['box'], b['box'])):
                    p.append('%s moved or changed its size: %s -> %s' % (f, [round(x, 1) for x in a['box']], [round(x, 1) for x in b['box']]))
                if not b['busy'] or b['bg'] == a['bg']:
                    p.append('%s does not look busy (%s)' % (f, b))
                if b['text'] not in texts or not b['inside']:
                    p.append('%s: "%s" %s' % (f, b['text'], 'sticks out' if not b['inside'] else 'is not the saving text'))
            r = js(d, ANSWER_JS)
            if not r or not r['same'] or r['toast'] != cat(lang, 'common.saving'):
                p.append('an answer tapped while saving: %s' % r)
            if p:
                verdict(rc, 'W-V35-SAVE-1', 'quiz', kind, 'riley', lang, theme, size, d, p, '')
            d.js('window.__letSave(); 1')
            if not until(d, "location.hash.indexOf('result') >= 0 && window.__saved", 10.0) and not p:
                p.append('no result page after the save')
                verdict(rc, 'W-V35-SAVE-1', 'quiz', kind, 'riley', lang, theme, size, d, p, '')
            if p:
                return
        verdict(rc, 'W-V35-SAVE-1', 'quiz', kind, 'riley', lang, theme, size, d, p,
                '%s keep their size and say Saving; the result follows' % ', '.join(sorted(before)))
    finally:
        d.js('window.__letSave && window.__letSave(); 1')
        until(d, 'window.__saved', 3.0)
        rid = d.js('window.__saved || null')
        goto(d, SETUP, 0.4)      # leave the quiz (this also drops the held fetch)
        if rid:
            rc.session('riley').call('/api/records/delete', {'id': rid})


# ------------------------------------------------------------------------------------------------ W-V35-MISS-1
BIG = (1440, 900)
MISS_JS = """
const card = document.querySelector('.dash-wrong'), btn = document.getElementById('dash-bank-btn'); if (!card || !btn) return null;
const y = scrollY, b = (e) => { const r = e.getBoundingClientRect(); return [Math.round((r.top + y) * 10) / 10, Math.round(r.height * 10) / 10]; };
return {name: btn.querySelector('.dash-bank-t').textContent, points: card.querySelectorAll('.dash-pt').length,
  none: !!card.querySelector('.dash-board-none'), open: !!card.querySelector('.dash-pick-layer.on .dash-pick-stem'),
  y, h: document.documentElement.scrollHeight, card: b(card), focus: document.activeElement === btn, pick: b(card.querySelector('.dash-pick'))[1],
  rest: [...document.querySelectorAll('.page-dash > *, .foot')].filter((e) => e !== card).map(b),
  sideways: document.documentElement.scrollWidth - innerWidth};"""
MENU_JS = """
const m = document.getElementById('dash-bank-menu'); if (!m) return null;
const r = m.getBoundingClientRect(), it = [...m.querySelectorAll('.dash-bank-item')], bar = document.querySelector('.topbar-pin:not(.topbar-hide)');
return {inside: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && r.top >= Math.max(0, bar ? bar.getBoundingClientRect().bottom : 0) - 0.5,
  box: [r.left, r.top, r.right, r.bottom].map(Math.round), names: it.map((e) => e.querySelector('.dash-bank-lbl').textContent),
  on: it.filter((e) => e.getAttribute('aria-checked') === 'true').map((e) => e.querySelector('.dash-bank-lbl').textContent),
  low: Math.min(...it.map((e) => e.getBoundingClientRect().height)), cut: it.some((e) => e.scrollWidth > e.clientWidth + 1)};"""


def answer(s, questions, wrong):
    """One saved practice of `questions` with the ids of `wrong` answered wrong; the record is deleted, the statistics stay."""
    got = s.call('/api/attempt', {'results': seed._results(questions, {i for i, q in enumerate(questions) if q['id'] in wrong}),
                                  'sheets': sorted({q['sheet'] for q in questions}), 'mode': 'all', 'seconds': 60, 'kind': 'practice'})
    s.call('/api/records/delete', {'id': got['recordId']})


def miss_banks(rc):
    """riley's boards, made once per run: the biggest bank has five open questions (a very long one first), another bank none,
    and the third two; that one is answered last, in a later minute (the server keeps the time to the minute)."""
    if 'v35-miss' not in rc.cache:
        s = rc.session('riley')
        by_bank = {}
        for q in s.call('/api/bank')['questions']:
            by_bank.setdefault(q['bank'], []).append(q)
        name = {b['id']: b['name'] for b in s.call('/api/banks')['banks']}
        big, last, clean = sorted(by_bank, key=lambda b: (-len(by_bank[b]), b))[:3]
        longest = [q['id'] for q in sorted(by_bank[big], key=lambda q: -len(q['stem']))[:5]]
        for bank, rounds in ((clean, []), (big, [longest, longest[:1]]), (last, [[q['id'] for q in by_bank[last][:2]]])):
            if bank == last:
                time.sleep(61 - time.time() % 60)
            answer(s, by_bank[bank], ())
            answer(s, by_bank[bank], ())
            for wrong in rounds:
                answer(s, [q for q in by_bank[bank] if q['id'] in wrong], wrong)
        rc.cache['v35-miss'] = {k: {'id': b, 'name': name[b], 'qs': by_bank[b]} for k, b in (('big', big), ('last', last), ('clean', clean))}
    return rc.cache['v35-miss']


def miss_case(rc, lang, theme, size):
    banks = miss_banks(rc)
    s, d, p = rc.session('riley'), rc.dev('riley', lang, theme, size), []
    press = d.tap if phone(size) else d.click

    def home():
        goto(d, '#/', 1.2)
        until(d, "document.querySelector('.dash-wrong .dash-pt') && document.getElementById('dash-bank-btn')", 10.0)
        time.sleep(0.5)
        return js(d, MISS_JS)

    def centre(sel):
        r = d.rect(sel, 0, scroll=False)
        return r['cx'], r['cy']

    def near(x, y):
        return len(x) == len(y) and all(near(u, v) for u, v in zip(x, y)) if isinstance(x, list) else abs(x - y) <= 1

    def choose(key, what):
        """Opens the menu where the page is now and chooses a bank; only the card may change."""
        a = js(d, MISS_JS)
        press(*centre('.dash-bank-face'))
        m = js(d, MENU_JS)
        if not m:
            p.append('%s: the menu did not open' % what)
            return a
        if not m['inside'] or m['cut']:
            p.append('%s: the menu leaves the screen or cuts a name (%s)' % (what, m['box']))
        if sorted(m['names']) != sorted(b['name'] for b in banks.values()) or m['on'] != [a['name']]:
            p.append('%s: the menu lists %s, marked %s' % (what, m['names'], m['on']))
        if phone(size) and m['low'] < 43.5:
            p.append('%s: a bank in the menu is only %.0f px high' % (what, m['low']))
        press(*centre('#dash-bank-%d' % banks[key]['id']))
        time.sleep(0.2)
        b = js(d, MISS_JS)
        if b['name'] != banks[key]['name'] or js(d, MENU_JS) or not b['focus']:
            p.append('%s: shows "%s", menu closed %s, focus on the box %s' % (what, b['name'], not js(d, MENU_JS), b['focus']))
        # with a mouse the room of the longest question is kept, so nothing moves; else a longer one makes the card longer
        more = b['card'][1] - a['card'][1] if not mouse and b['card'][1] > a['card'][1] else 0
        # (the leaderboard beside it is as high as the card on a wide page)
        rest = [[t + (more if t > a['card'][0] else 0), h + (more if abs(t - a['card'][0]) <= 1 else 0)] for t, h in a['rest']]
        for x, y, label in ((a['y'], b['y'], 'the scroll position'), (a['h'] + more, b['h'], 'the page height'), (a['card'][0], b['card'][0], 'the upper edge of the card'),
                            (a['card'][1] + more, b['card'][1], 'the height of the card'), (rest, b['rest'], 'the rest of the page')):
            if not near(x, y):
                p.append('%s: %s is %s, expected %s' % (what, label, y, x))
        return b

    first = home()
    # headless Chrome on Linux reports no mouse; the 320 px limit of the question is a rule for a mouse too
    mouse = d.js("matchMedia('(hover: hover) and (pointer: fine)').matches")
    if not first or first['name'] != banks['last']['name'] or first['points'] != 2:
        p.append('Home shows %s, expected the bank practised last with 2 questions' % (first and (first['name'], first['points'])))
    d.js("window.scrollTo(0, document.querySelector('.dash-wrong').getBoundingClientRect().top + scrollY - 90); 1")
    time.sleep(0.4)
    five = choose('big', 'nothing opened')
    if five['points'] != 5:
        p.append('the biggest bank shows %d places' % five['points'])
    # its first question is the very long one: opened, and the page scrolled as far down as the box stays in view
    d.tap_sel('.dash-wrong .dash-pt-1')
    d.js("window.scrollTo(0, document.querySelector('.dash-wrong').getBoundingClientRect().top + scrollY - 90); 1")
    time.sleep(0.4)
    long_ = js(d, MISS_JS)
    if not long_['open'] or long_['sideways'] > 1 or (mouse and long_['pick'] > 320.5):
        p.append('the very long question: opened %s, region %s px high, %d px too wide' % (long_['open'], long_['pick'], long_['sideways']))
    none = choose('clean', 'a long question opened')
    if none['points'] or not none['none']:
        p.append('the bank without open questions shows %d places' % none['points'])
    choose('last', 'from the empty bank')
    if phone(size):
        # the menu scrolled off the screen: the next tap does what it says
        press(*centre('.dash-bank-face'))
        d.js('window.scrollTo(0, 0); 1')
        time.sleep(0.4)
        gone = d.js("document.getElementById('dash-bank-menu').getBoundingClientRect().top >= innerHeight")
        press(*centre('.dash-hero'), 0.6)
        if not gone or not d.js("location.hash.startsWith('#/study')"):
            p.append('scrolled to the top: menu off the screen %s, then a tap on Exam & practice opened %s' % (gone, d.js('location.hash')))

    # two right answers in a row take a question off its board, one does not
    q = [x for x in banks['last']['qs'] if x['id'] == s.call('/api/dashboard')['wrongTop']['items'][0]['questionId']]
    try:
        for n, want in ((1, 2), (2, 1)):
            answer(s, q, ())
            got = home()
            if not got or got['points'] != want or got['name'] != banks['last']['name']:
                p.append('after %d right answer(s) in a row: %s, expected %d places' % (n, got and (got['name'], got['points']), want))
    finally:
        answer(s, q, {q[0]['id']})      # open again for the next case
    verdict(rc, 'W-V35-MISS-1', 'home', 'banks', 'riley', lang, theme, size, d, p,
            'the bank practised last first; choosing a bank changes only the card (page %d px); two right answers take a question off' % first['h'])


def g_v35(rc):
    cases(rc, 'W-V35-REC-1', 'records', rec_case, [SMALL, LAND, DESKTOP])
    cases(rc, 'W-V35-GAP-1', 'records', gap_case, [SMALL, PHONE, LAND])
    cases(rc, 'W-V35-QZ-1', 'quiz', quiz_case, [PHONE, TABLET, DESKTOP])
    cases(rc, 'W-V35-LAND-1', 'study', land_case, [LAND], ok=lambda s: s[0] > s[1] and phone(s))
    if rc.want('W-V35-ACT-1') and rc.walk.wants_page('banks'):
        for lang in rc.langs(LANGS):
            for size in [SMALL] + [PHONE] * (lang == 'en'):
                rc.guard('W-V35-ACT-1', 'banks', act_case, rc, lang, rc.themes(['light'])[0], size)
    cases(rc, 'W-V35-MISS-1', 'home', miss_case, [PHONE, BIG])
    cases(rc, 'W-V35-SAVE-1', 'quiz', save_case, [PHONE, LAND, DESKTOP], extra=['exam', 'practice'])


GROUPS_V35 = [g_v35]
