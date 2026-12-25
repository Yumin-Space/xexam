# -*- coding: utf-8 -*-
"""v3.7 checks: the pictures of questions and explanations, the full-screen viewer and the import preview.

  W-FG-1  quiz, records   every picture (portrait, wide, tiny, transparent, two in one cell, twice as high as wide) stands inside its card,
                          loaded, in proportion and not wider than the rules allow; its line "tap to enlarge" is one line; the
                          language is the wanted one or the only one there is; the question's picture is above the options, the
                          explanation's above the explanation text; no sideways scroll. Practice, a record, and the wrong-answer
                          notebook (v3.9: a row that is opened shows the question's picture, "Show the answer" the explanation's)
  W-FG-2  quiz            the pictures are held back: the room is there before they arrive (with the "loading" words after a
                          second) and nothing moves when they do, before and after Check answer; the scroll position stays
  W-FG-3  quiz            exam: no explanation picture on the page and none asked for, on no question; practice: none on the page
                          before Check answer, there after it
  W-FG-4  quiz            the viewer: opens at a tap, controls >= 44 px inside the safe area, plus / minus, a tap on the picture
                          enlarges and goes back, X, Esc, Back and a tap beside it close it on the same question with the focus
                          back on the picture; Forward does not open it again; a page change stays on the new page; the 30-minute
                          notice of an exam comes again after it; the time running out under it ends on the result page
  W-FG-5  quiz            a picture that cannot be loaded: a box of the same size with its description and "Load again", which
                          works; a damaged file never blocks the question
  W-FG-6  quiz            dark theme: a transparent picture stands on a light plate, equally light on the page and in the viewer
  W-FG-7  records         a record with 30 questions with pictures: only pictures near the screen are asked for, every one is there after
                          scrolling to it; the folded wrong-answer notebook asks for none, an opened row only for its own
  W-FG-8  banks           import preview: the chip, the count per column, both headings with their rows and the lost-pictures line,
                          nothing cut or sideways at 320 px; nothing is imported

The bank (seed_pictures.py) and the one user who sees only that bank are made for this group and deleted at its end, so no other
check meets a picture. Registered in checks.py (GROUPS_V37); run alone with --only 'W-FG-*'. Made-up data only.
"""
import json
import os
import tempfile
import time

import seed
import seed_pictures
from checks import SETUP, TICK_ALL_JS, cat, fill, goto, phone, set_count, start_quiz, until
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases
from checks_v34_categories import upload

TINY, SMALL, PHONE, LAND = (320, 640), (360, 740), (393, 852), (844, 390)
TABLET, DESKTOP = (768, 1024), (1280, 800)
USER = 'walk-pictures@example.invalid'
KEYS = seed_pictures.KEYS
ALL = len(seed_pictures.ROWS)         # an exam of fewer questions would be a random choice; all of them come in file order


# ------------------------------------------------------------------------------------------------ the bank and its user
def bank_of(rc):
    """{'id', 'qs': {key: question}, 'explain': hashes that only explanations use}; made at the first call."""
    if 'v37' not in rc.cache:
        admin = rc.session('admin')
        with tempfile.TemporaryDirectory() as folder:
            admin.import_new(seed_pictures.build_bank(folder))
        bank = max(b['id'] for b in admin.call('/api/banks')['banks'] if b['name'].startswith(seed_pictures.BANK_NAME))
        admin.create_user(USER, banks=[bank])
        s = seed.Session(rc.walk.base).sign_in(USER, seed.INITIAL)       # the first sign-in sets the demo password
        qs = s.call('/api/bank')['questions']
        figs = [f for q in qs for f in q.get('figures', [])]
        if len(qs) != ALL or len(figs) != 13 + seed_pictures.MANY:
            raise RuntimeError('the picture bank has %d questions and %d pictures' % (len(qs), len(figs)))
        rc.cache['v37'] = {'id': bank, 'qs': {k: next(q for q in qs if 'Sample %s:' % k in q['stem']) for k in KEYS}, 'all': qs,
                           'explain': {f['hash'] for f in figs if f['at'] == 'explain'}}
        # every question answered wrong once: the wrong-answer page and a record to look at
        rc.cache['v37']['record'] = s.call('/api/attempt', {'results': seed._results(qs, set(range(len(qs)))), 'sheets': ['Drawings'], 'mode': 'all',
                                                            'seconds': 300, 'kind': 'exam', 'end': 'submit'})['recordId']
    return rc.cache['v37']


def tidy(rc):
    """The bank and the user are gone again (also after a failed case)."""
    rc.drop_devices()
    admin = rc.session('admin')
    for u in admin.call('/api/users')['users']:
        if u['username'] == USER:
            admin.call('/api/users/delete', {'id': u['id']})
    for b in admin.call('/api/banks')['banks']:
        if b['name'].startswith(seed_pictures.BANK_NAME):
            admin.call('/api/banks/delete', {'id': b['id'], 'withRecords': True})


def expected(q, side, lang):
    """The hashes shown for a side in a language (all pictures of this bank stand in all three columns or in one)."""
    figs = [f for f in q.get('figures', []) if f['at'] == side]
    return [f['hash'] for f in figs if f['lang'] == lang] or [f['hash'] for f in figs]


# ------------------------------------------------------------------------------------------------ helpers
def quiz(rc, lang, theme, size, kind='practice', key=None):
    """A practice / an exam of the whole bank in file order (KEYS first), moved on to `key`."""
    bank_of(rc)
    d = rc.dev(USER, lang, theme, size)
    start_quiz(d, kind, ALL)
    if key:
        go_to(d, key)
    return d


def go_to(d, key):
    """Next until the question with `key` in its text is on the page."""
    for _ in range(ALL):
        if d.js("(document.querySelector('.stem') || {textContent: ''}).textContent.includes(' %s：') || document.querySelector('.stem').textContent.includes(' %s:')" % (key, key)):
            time.sleep(0.2)
            return
        d.js("document.querySelector('[data-act=\"next\"]').click(); 1")
        time.sleep(0.35)
    raise RuntimeError('question "%s" not found' % key)


def check_answer(d):
    d.js('window.__answer(false)')
    time.sleep(0.2)
    d.tap_sel('[data-act="check"]')
    until(d, "document.querySelector('.pfeed')", 5.0)


def loaded(d, seconds=8.0):
    """Every picture on the page has arrived (lazy ones far from the screen are not waited for)."""
    return until(d, "[...document.querySelectorAll('.fig:not(.failed) img')].every((i) => i.complete && i.naturalWidth > 0)", seconds)


FIGS_JS = """
return [...document.querySelectorAll('.figs .fig')].filter(vis).map((e) => {
  const c = e.closest('.paper, .nb-body'), cs = getComputedStyle(c), cb = box(c), b = box(e), img = e.querySelector('img'), i = img && box(img), mag = e.querySelector('.fig-mag');
  const stem = c.querySelector('.stem') || c.closest('.nb-item').querySelector('.nb-stem');
  const side = e.id.split('-').at(-2), next = side === 'stem' ? c.querySelector('.opts, .hs') : c.querySelector('.explain');
  return {id: e.id, side, w: b.w, h: b.h, iw: i ? i.w : 0, ih: i ? i.h : 0, fw: +e.style.getPropertyValue('--fw'), fh: +e.style.getPropertyValue('--fh'),
    hash: img ? new URL(img.src).searchParams.get('hash') : null, ok: !!img && img.complete && img.naturalWidth > 0, alt: img ? img.alt : null,
    room: cb.w - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), vh: innerHeight,
    inside: b.l >= cb.l + parseFloat(cs.paddingLeft) - 0.5 && b.r <= cb.r - parseFloat(cs.paddingRight) + 0.5 && b.t >= cb.t && b.b <= cb.b + 0.5 && b.l >= -0.5 && b.r <= innerWidth + 0.5,
    centred: Math.abs((b.l + b.r) / 2 - (cb.l + cb.r) / 2) <= 1.5, order: !!next && b.b <= box(next).t + 0.5,
    after: side !== 'stem' || b.t >= box(stem).b - 0.5, line: mag ? mag.getBoundingClientRect().height : 0,
    cut: mag ? mag.scrollWidth > mag.clientWidth + 1 : false, tap: mag ? mag.textContent.trim() : ''};
});"""


def sideways(d):
    return d.js('document.documentElement.scrollWidth - innerWidth') > 1


def look(d, lang, size, what, p, want=None):
    """The rules of every picture on the page; `want` = the hashes per side."""
    figs = js(d, FIGS_JS)
    for f in figs:
        bad = []
        if not f['ok']:
            bad.append('not loaded')
        for k, text in (('inside', 'leaves its card'), ('centred', 'is not centred'), ('order', 'does not stand above the options / the explanation text'),
                        ('after', 'does not stand under the question text')):
            if not f[k]:
                bad.append(text)
        if f['cut'] or f['line'] > 26 or f['tap'] not in (cat(lang, 'result.figure.tap'), cat(lang, 'result.figure.click')):
            bad.append('the line under it: "%s", %.0f px high, cut %s' % (f['tap'], f['line'], f['cut']))
        if abs(f['ih'] / max(f['iw'], 1) - f['fh'] / f['fw']) > 0.02 * f['fh'] / f['fw']:
            bad.append('%.0f x %.0f px is not the proportion of %d x %d' % (f['iw'], f['ih'], f['fw'], f['fh']))
        most = min(f['room'], 560)
        if f['w'] > most + 0.5 or f['iw'] > f['fw'] + 0.5:
            bad.append('%.0f px wide in a card of %.0f px' % (f['w'], f['room']))
        # as wide as the card, its own width and 560 px allow, or 70 % of the screen high, but then at least 320 px (or the card) wide
        if f['iw'] < min(most, f['fw']) - 17 and f['iw'] < min(320, most) - 17 or f['w'] < min(132, f['room']) - 0.5:
            bad.append('only %.0f px wide' % f['iw'])
        if f['ih'] > 0.7 * f['vh'] + 1 and f['w'] > min(320, most) + 0.5:
            bad.append('%.0f px high on a screen of %d px' % (f['ih'], f['vh']))
        if f['h'] < 43.5 or not f['alt']:
            bad.append('%.0f px high, described as "%s"' % (f['h'], f['alt']))
        if bad:
            p.append('%s, picture %s: %s' % (what, f['id'].split('-', 2)[-1], ', '.join(bad)))
    if sideways(d):
        p.append('%s: sideways scroll' % what)
    for side, hashes in (want or {}).items():
        got = [f['hash'] for f in figs if f['side'] == side]
        if got != hashes:
            p.append('%s: %d %s picture(s) %s, expected %s' % (what, len(got), side, [h and h[:6] for h in got], [h[:6] for h in hashes]))
    return figs


class Hold:
    """Holds the requests for pictures back; let_go() lets them through, fail() refuses them (also the later ones, until the end)."""

    def __init__(self, d):
        self.d = d
        d.net_clear()
        d.cdp.call('Network.setCacheDisabled', cacheDisabled=True)
        d.cdp.call('Fetch.enable', patterns=[{'urlPattern': '*/api/figure*'}])

    def fail(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            self.d.cdp.drain()
            for ev in [e for e in self.d.cdp.events if e.get('method') == 'Fetch.requestPaused']:
                self.d.cdp.events.remove(ev)
                self.d.cdp.call('Fetch.failRequest', requestId=ev['params']['requestId'], errorReason='Failed')
            time.sleep(0.1)

    def let_go(self):
        self.d.cdp.call('Fetch.disable')
        self.d.cdp.call('Network.setCacheDisabled', cacheDisabled=False)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.let_go()


# ------------------------------------------------------------------------------------------------ W-FG-1
def places_case(rc, lang, theme, size):
    b, p, n = bank_of(rc), [], 0
    d = quiz(rc, lang, theme, size)
    for key in ('tall', 'wide', 'tiny', 'clear', 'plain'):
        q = b['qs'][key]
        go_to(d, key)
        loaded(d)
        look(d, lang, size, key, p, {'stem': expected(q, 'stem', lang), 'explain': []})
        check_answer(d)
        loaded(d)
        n += len(look(d, lang, size, key + ', checked', p, {'stem': expected(q, 'stem', lang), 'explain': expected(q, 'explain', lang)}))
        if key == 'tiny' and js(d, "return [...document.querySelectorAll('.fig-no')].filter(vis).map((e) => e.textContent)") != \
                [fill(cat(lang, 'result.figure.no'), n=i) for i in (1, 2)]:
            p.append('two pictures of one cell are not numbered')
    verdict(rc, 'W-FG-1', 'quiz', 'practice', 'pictures', lang, theme, size, d, p, '%d pictures, each inside its card, in proportion, in the right language' % n)


def lists_case(rc, lang, theme, size):
    b, p = bank_of(rc), []
    d = rc.dev(USER, lang, theme, size)
    keys = [k for k in KEYS if k != 'broken']
    goto(d, '#/records/%d' % b['record'], 1.6)
    until(d, "document.querySelectorAll('.rv .figs').length > 5", 10.0)
    # every lazy picture of the first questions comes near the screen once
    for i in range(len(KEYS)):
        d.js("document.querySelectorAll('.rv')[%d].scrollIntoView({block: 'start'}); 1" % i)
        time.sleep(0.25)
        d.js("document.querySelectorAll('.rv')[%d].scrollIntoView({block: 'end'}); 1" % i)
        time.sleep(0.25)
    d.js("document.querySelectorAll('.rv').forEach((e, i) => { if (i >= %d || i === %d) e.remove() }); 1" % (len(KEYS), KEYS.index('broken')))
    if not loaded(d):
        p.append('a picture near the screen did not load')
    want = [h for k in keys for side in ('stem', 'explain') for h in expected(b['qs'][k], side, lang)]
    got = [f['hash'] for f in look(d, lang, size, 'record', p)]
    if got != want:
        p.append('the pictures of the first questions are %s, expected %s' % ([h and h[:6] for h in got], [h[:6] for h in want]))
    verdict(rc, 'W-FG-1', 'records', 'record', 'pictures', lang, theme, size, d, p, '%d pictures, each inside its card, in proportion, in the right language' % len(got))

    # v3.9: the notebook is folded; one row after the other is opened, and closed again
    p, n = [], 0
    goto(d, '#/records/wrong', 1.6)
    until(d, "document.querySelector('.nb-list > .nb-item')", 10.0)
    for k in keys:
        q = b['qs'][k]
        for part, sel, sides in (('opened', 'nb-q-%s', ('stem',)), ('with its answer', 'nb-a-%s', ('stem', 'explain'))):
            d.js("(() => { const e = document.getElementById(%s); e.scrollIntoView({block: 'start'}); e.click(); return 1 })()" % json.dumps(sel % q['id']))
            time.sleep(0.3)
            if not loaded(d):
                p.append('%s, %s: a picture did not load' % (k, part))
            n += len(look(d, lang, size, '%s, %s' % (k, part), p, {side: expected(q, side, lang) if side in sides else [] for side in ('stem', 'explain')}))
        d.js("document.getElementById(%s).click(); 1" % json.dumps('nb-q-%s' % q['id']))
        time.sleep(0.2)
    verdict(rc, 'W-FG-1', 'records', 'notebook', 'pictures', lang, theme, size, d, p, "%d pictures in the opened rows, the explanation's only with the answer" % n)


# ------------------------------------------------------------------------------------------------ W-FG-2
BOXES_JS = """
return {y: scrollY, h: document.documentElement.scrollHeight, here: [...document.querySelectorAll('.paper .stem, .paper .figs, .paper .fig, .paper .opt, [data-focus="q-verdict"], .explain, .mnemo')].map((e) => {
  const r = e.getBoundingClientRect(); return [nm(e).slice(0, 40), Math.round(r.top * 2) / 2, Math.round(r.height * 2) / 2]; }),
  ready: [...document.querySelectorAll('.fig img')].filter((i) => i.complete && i.naturalWidth).length, all: document.querySelectorAll('.fig img').length,
  words: [...document.querySelectorAll('.fig-wait')].filter(vis).map((e) => e.textContent)};"""


def still_case(rc, lang, theme, size):
    bank_of(rc)
    d, p = rc.dev(USER, lang, theme, size), []
    for part in ('question', 'checked'):
        with Hold(d) as held:
            start_quiz(d, 'practice', ALL)
            if part == 'checked':
                # like a reader who has just chosen the last option
                d.js("[...document.querySelectorAll('.opt')].at(-1).scrollIntoView({block: 'center'}); 1")
                time.sleep(0.3)
                y = d.js('scrollY')
                check_answer(d)
                # v3.8: the page stays, unless the verdict would stand behind the pinned bar: then it moves just above it
                time.sleep(0.6)
                at = js(d, "const v = document.querySelector('[data-focus=q-verdict]').getBoundingClientRect().bottom, b = document.querySelector('.pfoot').getBoundingClientRect().top; return [scrollY, v, b];")
                if not y or (at[0] != y and (at[0] < y or at[1] < at[2] - 100)) or at[1] > at[2]:
                    p.append('Check answer moved the page from %s to %s, the verdict ends at %s, the bar begins at %s' % (y, *at))
            time.sleep(1.6)
            a = js(d, BOXES_JS)
            n = 1 if part == 'question' else 2
            if a['ready'] or a['all'] != n:
                p.append('%s: %d of %d pictures were there although all were held back' % (part, a['ready'], a['all']))
            if a['words'] != [cat(lang, 'result.figure.loading')] * n:
                p.append('%s: after a second the empty room says %s' % (part, a['words']))
            d.js("document.querySelector('.fig').click(); 1")
            time.sleep(0.2)
            if d.js("!!document.querySelector('.fig-view')"):
                p.append('%s: a tap on a picture that is not there yet opens an empty full screen' % part)
                d.js("document.querySelector('.fig-view').close(); 1")
                time.sleep(0.3)
            held.let_go()
            if not loaded(d):
                p.append('%s: the pictures did not arrive' % part)
            time.sleep(0.4)
            z = js(d, BOXES_JS)
        if (a['y'], a['h'], a['here']) != (z['y'], z['h'], z['here']):
            moved = [(x, y) for x, y in zip(a['here'], z['here']) if x != y]
            p.append('%s: the page moved when the pictures arrived (scroll %s -> %s, height %s -> %s, %s)' % (part, a['y'], z['y'], a['h'], z['h'], moved[:3]))
        if z['words']:
            p.append('%s: "%s" stays on the picture' % (part, z['words'][0]))
    verdict(rc, 'W-FG-2', 'quiz', 'late-pictures', 'pictures', lang, theme, size, d, p, 'nothing moves when the pictures arrive, before and after Check answer')


# ------------------------------------------------------------------------------------------------ W-FG-3
def secret_case(rc, lang, theme, size):
    b, p = bank_of(rc), []
    d = rc.dev(USER, lang, theme, size)
    d.net_clear()
    start_quiz(d, 'exam', ALL)

    def asked():
        return {url.split('hash=')[1] for _, url in d.net_requests('/api/figure')}

    def shown():
        return d.js("document.querySelectorAll('[id^=fig-][id*=-explain-]').length")

    for key in KEYS:
        go_to(d, key)
        d.js('window.__answer(true)')
        time.sleep(0.3)
        if shown():
            p.append('exam, %s: an explanation picture is on the page' % key)
    if asked() & b['explain']:
        p.append('exam: %d explanation pictures were asked for' % len(asked() & b['explain']))
    if not asked():
        p.append('exam: no picture was asked for at all, so the check proves nothing')
    d.js("window.dispatchEvent(new Event('pagehide')); 1")
    start_quiz(d, 'practice', ALL)
    for key in ('tall', 'wide', 'tiny'):
        go_to(d, key)
        if shown():
            p.append('practice, %s: an explanation picture is on the page before Check answer' % key)
        check_answer(d)
        if not shown():
            p.append('practice, %s: no explanation picture after Check answer' % key)
    verdict(rc, 'W-FG-3', 'quiz', 'hidden-until-checked', 'pictures', lang, theme, size, d, p, 'exam: none on the page, none asked for; practice: only after Check answer')


# ------------------------------------------------------------------------------------------------ W-FG-4
VIEW_JS = """
const v = document.querySelector('dialog.fig-view[open]'), img = v && v.querySelector('.fig-stage img');
return {open: !!v, all: document.querySelectorAll('dialog.fig-view').length, hash: location.hash, mine: !!(history.state && history.state.figView), len: history.length,
  focus: document.activeElement ? document.activeElement.id : null, stem: (document.querySelector('.stem') || {textContent: ''}).textContent.slice(0, 24), y: scrollY,
  img: img ? box(img) : null, vw: innerWidth, vh: innerHeight, sideways: document.documentElement.scrollWidth - innerWidth,
  ctl: v ? [...v.querySelectorAll('.fig-ctl')].map((e) => ({...box(e), name: e.getAttribute('aria-label'), top: document.elementFromPoint(box(e).l + 22, box(e).t + 22) === e || e.contains(document.elementFromPoint(box(e).l + 22, box(e).t + 22))})) : []};"""


# The tap that closes the viewer belongs to the viewer: a click that reaches the page (an answer, a link) is noted and stopped
THROUGH_JS = """(() => { const got = [], stop = (e) => { if (!e.target.closest('.fig-view')) { got.push(e.target.className || e.target.tagName); e.preventDefault(); e.stopPropagation(); } };
  addEventListener('click', stop, true); window.__through = () => { removeEventListener('click', stop, true); return got.join(', '); }; return 1; })()"""


def viewer_case(rc, lang, theme, size):
    d, p = quiz(rc, lang, theme, size, key='tall'), []
    press = d.tap if phone(size) else d.click
    loaded(d)

    def see(wait=0.45):
        time.sleep(wait)
        return js(d, VIEW_JS)

    def open_(what):
        d.tap_sel('.figs .fig')
        v = see()
        if not v['open'] or not v['mine']:
            p.append('%s: a tap on the picture opened %s, history entry %s' % (what, v['open'], v['mine']))
        return v

    def closed(what, wait=0.7):
        v = see(wait)
        if v['all'] or v['mine'] or v['hash'] != start['hash'] or v['stem'] != start['stem'] or v['y'] != start['y']:
            p.append('%s: open %s, history entry %s, page %s, scroll %s -> %s' % (what, v['open'], v['mine'], v['hash'], start['y'], v['y']))
        if v['focus'] != fig:
            p.append('%s: the focus is on "%s", not on the picture' % (what, v['focus']))
        return v

    d.rect('.figs .fig')                     # scrolls it into view, so that a later tap does not move the page
    time.sleep(0.3)
    start, fig = see(), d.js("document.querySelector('.figs .fig').id")
    v = open_('first')
    if not v['open']:
        verdict(rc, 'W-FG-4', 'quiz', 'viewer', 'pictures', lang, theme, size, d, p, '')
        return
    names = [cat(lang, k) for k in ('common.close', 'result.figure.out', 'result.figure.in')]
    if [c['name'] for c in v['ctl']] != names or len(set(names)) != 3:
        p.append('the controls are %s' % [c['name'] for c in v['ctl']])
    side, low = (47, 21) if size[0] > size[1] else (0, 34)
    if not phone(size) or not d.safe_area_supported:
        side = low = 0
    for c in v['ctl']:
        if min(c['w'], c['h']) < 43.5 or c['r'] > v['vw'] - side + 0.5 or c['b'] > v['vh'] - low + 0.5 or c['t'] < (47 if low == 34 else 0) - 0.5 or not c['top']:
            p.append('the button "%s" is %.0f x %.0f px at %.0f, %.0f, on top %s' % (c['name'], c['w'], c['h'], c['l'], c['t'], c['top']))
    w0 = v['img']['w']
    if w0 < min(v['vw'], 480) - 1 and v['img']['h'] < v['vh'] - 1:
        p.append('opens only %.0f px wide' % w0)
    if v['sideways'] > 1:
        p.append('sideways scroll under the viewer')
    centre = v['vw'] / 2, v['vh'] / 2

    def at(i):
        return v['ctl'][i]['l'] + 22, v['ctl'][i]['t'] + 22

    press(*at(2))
    big = see()['img']['w']
    press(*at(1))
    back = see()['img']['w']
    if big < w0 * 1.4 or abs(back - w0) > 1.5:
        p.append('plus: %.0f -> %.0f px, minus: %.0f px' % (w0, big, back))
    press(*centre)
    near = see()
    press(*centre)
    again = see()
    if not again['open'] or near['img']['w'] < w0 * 2.4 or abs(again['img']['w'] - w0) > 1.5:
        p.append('a tap on the picture: %.0f -> %.0f -> %.0f px, still open %s' % (w0, near['img']['w'], again['img']['w'], again['open']))
    press(*at(0))
    before = closed('X')
    d.js('setTimeout(() => history.forward(), 0); 1')
    closed('Forward after X', 1.0)
    open_('for Esc')
    d.key('Escape', 'Escape', 27)
    closed('Esc')
    open_('for Back')
    d.js('setTimeout(() => history.back(), 0); 1')
    if closed('Back')['len'] > before['len']:
        p.append('the browser history grows with every picture')
    # beside: the wide picture leaves room above it on a phone held upright, the tall one beside it on wider screens
    key = 'wide' if size[0] < size[1] else 'tall'
    if key == 'wide':
        go_to(d, key)
        loaded(d)
        d.rect('.figs .fig')
        time.sleep(0.3)
        start, fig = see(), d.js("document.querySelector('.figs .fig').id")
    v = open_('for a tap beside it')
    if v['open']:
        i = v['img']
        d.js(THROUGH_JS)
        press(*((v['vw'] / 2, i['b'] + (v['vh'] - i['b']) / 2) if key == 'wide' else (side + (i['l'] - side) / 2, v['vh'] / 2)))
        closed('a tap beside it')
        through = d.js('window.__through()')
        if through:
            p.append('the tap that closes the viewer also reaches the page under it: %s' % through)
    open_('for a page change')
    d.js("location.hash = '#/about'; 1")
    time.sleep(1.6)
    v = see()
    if v['hash'] != '#/about' or v['all'] or v['mine']:
        p.append('a page change with the viewer open: page %s, viewer still there %s, history entry %s' % (v['hash'], v['all'], v['mine']))
    verdict(rc, 'W-FG-4', 'quiz', 'viewer', 'pictures', lang, theme, size, d, p,
            'opens %.0f px wide, zooms, closes in four ways on the same question; Forward and a page change behave' % w0)


def time_case(rc, lang, theme, size):
    """An exam of 40 minutes with the viewer open: the 30-minute notice, then the end of the time (the clock of the page is moved)."""
    bank_of(rc)
    d, p = rc.dev(USER, lang, theme, size), []
    goto(d, SETUP, 0.8)
    d.js("Object.keys(localStorage).filter((k) => /session\\.v1$/.test(k)).forEach((k) => localStorage.removeItem(k)); 1")
    d.reload(1.6)
    until(d, "document.querySelector('.home-limit-field') && document.querySelector('.home-picklist input[type=checkbox]')", 10.0)
    d.js(TICK_ALL_JS)
    time.sleep(0.4)
    set_count(d, ALL)
    d.js("(() => { const i = document.querySelector('.home-limit-field'); i.value = '40'; i.dispatchEvent(new Event('input', {bubbles: true})); return 1 })()")
    d.js("window.__start('exam')")
    until(d, "document.querySelector('.stem')", 10.0)
    loaded(d)
    toast = "(() => { const e = document.getElementById('toast'); return !!e && e.classList.contains('show') && e.textContent.includes(%s) })()" % json.dumps(cat(lang, 'quiz.notice30'))
    d.tap_sel('.figs .fig')
    d.js('window.__skew += 11 * 60 * 1000; 1')
    if not until(d, toast, 4.0):
        p.append('no 30-minute notice while the viewer was open')
    d.js("document.getElementById('toast').classList.remove('show'); 1")
    d.key('Escape', 'Escape', 27)
    if not until(d, toast, 3.0):
        p.append('the notice did not come again after the viewer was closed')
    time.sleep(0.6)
    d.tap_sel('.figs .fig')
    if not until(d, "document.querySelector('dialog.fig-view[open]')", 3.0):
        p.append('the viewer did not open again')
    d.js('window.__skew += 60 * 60 * 1000; 1')
    if not until(d, "location.hash.startsWith('#/result') && document.querySelector('.rv .figs')", 12.0):
        p.append('the time ran out under the viewer and the page is %s' % d.js('location.hash'))
    time.sleep(1.2)
    v = js(d, VIEW_JS)
    if v['all'] or v['mine'] or not v['hash'].startswith('#/result'):
        p.append('after the end: page %s, viewer there %s, history entry %s' % (v['hash'], v['all'], v['mine']))
    d.js('setTimeout(() => history.back(), 0); 1')
    time.sleep(1.2)
    if d.js("location.hash.includes('quiz') || !!document.querySelector('#app .qz')"):
        p.append('Back from the result opens the finished exam')
    d.js('window.__skew = 0; 1')
    verdict(rc, 'W-FG-4', 'quiz', 'time-up', 'pictures', lang, theme, size, d, p, 'the notice comes again after the viewer; the time running out under it ends on the result page')


# ------------------------------------------------------------------------------------------------ W-FG-5
FAIL_JS = """
return [...document.querySelectorAll('.fig')].map((e) => { const b = box(e), x = e.querySelector('.fig-again'), words = e.querySelector('.fig-err b');
  return {failed: e.classList.contains('failed'), w: Math.round(b.w), h: Math.round(b.h * 2) / 2, text: e.innerText, again: x ? {...box(x), text: x.textContent.trim()} : null,
    inside: !x || (box(x).l >= b.l && box(x).r <= b.r && box(x).t >= b.t && box(x).b <= b.b), lost: words ? words.textContent : null, ok: !!e.querySelector('img') && e.querySelector('img').naturalWidth > 0}; });"""


def failed_case(rc, lang, theme, size):
    bank_of(rc)
    d, p = rc.dev(USER, lang, theme, size), []
    with Hold(d) as held:
        start_quiz(d, 'practice', ALL)
        a = js(d, FAIL_JS)[0]
        held.fail(3.0)                       # the first try, the second one 1.5 s later
        b = js(d, FAIL_JS)[0]
        if not b['failed'] or b['lost'] != cat(lang, 'result.figure.failed'):
            p.append('two failed tries: the box says "%s"' % b['text'][:60])
        if (a['w'], a['h']) != (b['w'], b['h']):
            p.append('the box is %s x %s px, the picture has %s x %s px' % (b['w'], b['h'], a['w'], a['h']))
        if seed_pictures.ALT not in b['text']:
            p.append('the box does not say what the picture shows')
        if not b['again'] or b['again']['text'] != cat(lang, 'result.figure.again') or not b['inside']:
            p.append('"Load again" is %s, inside the box %s' % (b['again'], b['inside']))
        if sideways(d):
            p.append('sideways scroll with the failed picture')
        if p:
            verdict(rc, 'W-FG-5', 'quiz', 'failed-picture', 'pictures', lang, theme, size, d, p, '')
            return
    d.tap_sel('.fig-again')
    until(d, "document.querySelector('.fig img') && document.querySelector('.fig img').naturalWidth > 0", 6.0)
    c = js(d, FAIL_JS)[0]
    if c['failed'] or not c['ok'] or (c['w'], c['h']) != (a['w'], a['h']) or d.js("!!document.querySelector('dialog.fig-view')"):
        p.append('after "Load again": failed %s, loaded %s, %s x %s px' % (c['failed'], c['ok'], c['w'], c['h']))
    # a damaged file: the box stays, the question works
    go_to(d, 'broken')
    if not until(d, "document.querySelector('.fig.failed')", 6.0):
        p.append('a damaged picture shows no box')
    check_answer(d)
    loaded(d)
    until(d, "document.querySelector('.fig.failed')", 6.0)      # the card was built again
    got = js(d, FAIL_JS)
    if not d.js("!!document.querySelector('[data-focus=q-verdict].ok')") or [x['failed'] for x in got] != [True, False]:
        p.append('the question with the damaged picture cannot be answered (%s)' % [x['failed'] for x in got])
    verdict(rc, 'W-FG-5', 'quiz', 'failed-picture', 'pictures', lang, theme, size, d, p, 'a box of the same size with the description, "Load again" loads it; a damaged file blocks nothing')


# ------------------------------------------------------------------------------------------------ W-FG-6
PIXELS_JS = """(async (src, at) => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode();
  const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0);
  return at.map(([x, y]) => [...g.getImageData(Math.round(x * i.width / innerWidth), Math.round(y * i.height / innerHeight), 1, 1).data].slice(0, 3)); })"""


def pixels(d, points):
    """The colours really on the screen at `points` (CSS px)."""
    png = d.cdp.call('Page.captureScreenshot', format='png')['data']
    return d.js_call(PIXELS_JS, png, points)


def dark_case(rc, lang, theme, size):
    d, p = quiz(rc, lang, 'dark', size, key='clear'), []
    loaded(d)
    d.js("document.querySelector('.figs .fig').scrollIntoView({block: 'center'}); 1")
    time.sleep(0.4)
    r = js(d, "const f = box(document.querySelector('.fig img')), c = box(document.querySelector('.paper')); return {f, c, y: Math.max(f.t, 90) + 12}")
    # the drawing leaves its edge free: transparent there
    plate, card = pixels(d, [[r['f']['l'] + 6, r['y']], [r['c']['l'] + 5, r['y']]])
    if min(plate) < 215 or max(plate) > 245:
        p.append('the plate of a transparent picture is %s' % plate)
    if max(card) > 90:
        p.append('the card beside it is %s, so the page is not dark' % card)
    d.tap_sel('.figs .fig')
    time.sleep(0.6)
    v = js(d, VIEW_JS)
    if not v['open']:
        p.append('the viewer did not open')
    else:
        inside, beside = pixels(d, [[v['img']['l'] + 8, v['vh'] / 2], [v['img']['l'] / 2, v['vh'] / 2] if v['img']['l'] > 20 else [v['vw'] / 2, v['img']['t'] / 2]])
        if max(abs(x - y) for x, y in zip(inside, plate)) > 2:
            p.append('in the viewer the plate is %s, on the page %s' % (inside, plate))
        if max(beside) > 90:
            p.append('beside the picture the viewer is %s' % beside)
        d.key('Escape', 'Escape', 27)
        time.sleep(0.4)
    verdict(rc, 'W-FG-6', 'quiz', 'transparent', 'pictures', lang, 'dark', size, d, p, 'plate %s on the page and in the viewer, card %s' % (plate, card))


# ------------------------------------------------------------------------------------------------ W-FG-7
def many_case(rc, lang, theme, size):
    b, p = bank_of(rc), []
    d = rc.dev(USER, lang, theme, size)
    d.cdp.call('Network.clearBrowserCache')
    d.net_clear()
    goto(d, '#/records/%d' % b['record'], 1.6)
    until(d, "document.querySelectorAll('.rv').length === %d" % len(b['all']), 10.0)
    time.sleep(1.0)

    def asked():
        return {url.split('hash=')[1] for _, url in d.net_requests('/api/figure')}

    total = {h for q in b['all'] for side in ('stem', 'explain') for h in expected(q, side, lang)}
    first = asked()
    far = d.js("document.querySelector('.rvlist').getBoundingClientRect().height / innerHeight")
    if not first or len(first) > len(total) / 2:
        p.append('at the top %d of %d pictures were asked for at once' % (len(first), len(total)))
    for i in range(len(b['all'])):
        for block in ('start', 'end'):
            d.js("document.querySelectorAll('.rv')[%d].scrollIntoView({block: '%s'}); 1" % (i, block))
            time.sleep(0.12)
    loaded(d)
    if asked() != total:
        p.append('after scrolling through the page %d of %d pictures were asked for' % (len(asked()), len(total)))
    bad = d.js("[...document.querySelectorAll('.rv .fig')].filter((e) => !e.querySelector('img') || !e.querySelector('img').naturalWidth).length")
    if bad != 1:
        p.append('%d pictures are missing after scrolling, expected only the damaged one' % bad)
    d.cdp.drain()
    codes = [e['params']['response']['status'] for e in d.cdp.events if e.get('method') == 'Network.responseReceived' and '/api/figure' in e['params']['response']['url']]
    if set(codes) != {200}:
        p.append('the answers were %s' % sorted(set(codes)))
    verdict(rc, 'W-FG-7', 'records', 'many', 'pictures', lang, theme, size, d, p, '%d of %d pictures at the top of a page of %.0f screens, all of them after scrolling' % (len(first), len(total), far))

    # the folded notebook: no picture is asked for before a row is opened, then only the one of that question
    p, q = [], b['qs']['tall']
    d.cdp.call('Network.clearBrowserCache')
    goto(d, '#/about', 0.6)
    d.net_clear()
    goto(d, '#/records/wrong', 1.6)
    until(d, "document.querySelectorAll('.nb-list > .nb-item').length === %d" % len(b['all']), 10.0)
    time.sleep(0.8)
    if asked():
        p.append('%d pictures were asked for while every row is folded' % len(asked()))
    for sel, sides in (('nb-q-%s', ('stem',)), ('nb-a-%s', ('stem', 'explain'))):
        d.js("(() => { const e = document.getElementById(%s); e.scrollIntoView({block: 'start'}); e.click(); return 1 })()" % json.dumps(sel % q['id']))
        loaded(d)
        want = {h for side in sides for h in expected(q, side, lang)}
        if asked() != want:
            p.append('row opened%s: %d pictures were asked for, expected %d' % (', with its answer' if len(sides) > 1 else '', len(asked()), len(want)))
    verdict(rc, 'W-FG-7', 'records', 'folded', 'pictures', lang, theme, size, d, p, 'none while the notebook is folded, then only those of the opened row')


# ------------------------------------------------------------------------------------------------ W-FG-8
PREVIEW_JS = """
const im = document.getElementById('bk-import'), f = im.querySelector('.bk-figs'); if (!f) return null;
const wide = [...im.querySelectorAll('.bk-figs, .bk-figs *, .warnbox, .warnbox *, .bk-hint, .bk-chip')].filter(vis).filter((e) => { const r = box(e); return r.l < -0.5 || r.r > innerWidth + 0.5 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline'; }).map(nm);
return {heads: [...f.querySelectorAll('h3')].map((e) => e.textContent), rows: [...f.querySelectorAll('li')].map((e) => e.textContent), hidden: [...f.querySelectorAll('li')].filter((e) => !vis(e)).length,
  text: im.innerText.replace(/\\u00a0/g, ' '), wide, over: overlaps([...im.querySelectorAll('.bk-figs, .warnbox, .bk-acts, .bk-hint')].filter(vis)), sideways: document.documentElement.scrollWidth - innerWidth};"""


def preview_case(rc, lang, theme, size):
    b, s, p = bank_of(rc), rc.session('admin'), []
    before = s.call('/api/bank')['questions']
    d = rc.dev('admin', lang, theme, size)
    goto(d, '#/banks', 1.6)
    try:
        with tempfile.TemporaryDirectory() as folder:
            # "Update" of the bank's own card: the preview compares the file with that bank
            until(d, "document.querySelector('#bk-file')", 10.0)
            d.js("document.getElementById('bk-update-%d').click(); 1" % b['id'])
            time.sleep(0.4)
            if not upload(d, os.path.abspath(seed_pictures.build_update(folder))):
                p.append('the preview did not open: %s' % d.js("(document.getElementById('bk-import') || {innerText: ''}).innerText.slice(0, 200)"))
        time.sleep(0.6)
        r = js(d, PREVIEW_JS) if not p else None
        if not p and not r:
            p.append('no box about the pictures')
        if r:
            text = lambda key, **kw: fill(cat(lang, key), **kw).replace('\\u00a0', ' ')
            if r['heads'] != [text('banks.fig.refused', n=6), text('banks.fig.look' + ('_one' if lang == 'en' else ''), n=1)]:
                p.append('the headings are %s' % r['heads'])
            for cell, code, kw in (('A2', 'format', {}), ('E2', 'format', {}), ('D4', 'drawn', {}), ('G5', 'outside', {}), ('D6', 'pixels', {}), ('B7', 'tooLarge', {}), ('A3', 'small', {'w': 60})):
                want = text('banks.fig.at', sheet='Drawings', cell=cell) + text('banks.fig.' + code, **kw)
                if want not in r['rows']:
                    p.append('no row "%s" (rows: %s)' % (want, r['rows']))
                    break
            if len(r['rows']) != 7 or r['hidden']:
                p.append('%d rows, %d of them hidden' % (len(r['rows']), r['hidden']))
            for key, kw in (('banks.pill.figures', {}), ('banks.fig.columns', dict(a=2, b=0, c=0, d=1, e=0, f=0)), ('banks.fig.lost', {'n': sum(1 for q in b['all'] if q.get('figures'))})):
                if text(key, **kw) not in r['text']:
                    p.append('the preview does not say "%s"' % text(key, **kw))
            if r['wide'] or r['over'] or r['sideways'] > 1:
                p.append('too wide: %s; overlap: %s; sideways %d px' % (r['wide'][:4], r['over'], r['sideways']))
        d.js("document.getElementById('bk-import').scrollIntoView(); 1")
        verdict(rc, 'W-FG-8', 'banks', 'preview', 'admin', lang, theme, size, d, p, 'the chip, the columns, 6 + 1 notes and the lost pictures, nothing cut or sideways')
        if s.call('/api/bank')['questions'] != before:
            rc.rec('W-FG-8', 'banks', 'nothing-written', 'admin', size, lang, theme, False, 'the preview changed the bank')
    finally:
        s.call('/api/import/cancel', {})


def g_v37(rc):
    if not any(rc.want('W-FG-%d' % i) for i in range(1, 9)):
        return
    try:
        cases(rc, 'W-FG-1', 'quiz', places_case, [TINY, PHONE, LAND, TABLET, DESKTOP])
        cases(rc, 'W-FG-1', 'quiz', places_case, [TINY], themes=['dark'])
        cases(rc, 'W-FG-1', 'records', lists_case, [TINY, LAND, DESKTOP])
        cases(rc, 'W-FG-2', 'quiz', still_case, [PHONE, LAND, DESKTOP])
        cases(rc, 'W-FG-3', 'quiz', secret_case, [PHONE])
        cases(rc, 'W-FG-4', 'quiz', viewer_case, [SMALL, LAND, DESKTOP])
        cases(rc, 'W-FG-4', 'quiz', time_case, [PHONE])
        cases(rc, 'W-FG-5', 'quiz', failed_case, [TINY, LAND, DESKTOP])
        cases(rc, 'W-FG-6', 'quiz', dark_case, [PHONE, DESKTOP], themes=['dark'])
        cases(rc, 'W-FG-7', 'records', many_case, [PHONE])
        cases(rc, 'W-FG-8', 'banks', preview_case, [TINY, DESKTOP])
    finally:
        tidy(rc)


GROUPS_V37 = [g_v37]
