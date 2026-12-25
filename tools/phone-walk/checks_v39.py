# -*- coding: utf-8 -*-
"""v3.9 checks: the two looks and the "Aa" key, the keys of the sign-in page, the study days, the notebook and the days of the records.
Made-up accounts and data only.

  W-V39-AA    signin, home, study, quiz, result, records, wrong
                       pressing Aa (off, then on again) moves no main block of the page by more than 2 px and changes none of their
                       sizes by more, keeps the scroll position, and the bar with the key stays; practice: also a checked question
  W-V39-PLAIN signin, home, study, quiz, result, records, wrong, ai, settings, forbidden
                       with Aa off: no html[data-ink] / [data-hand], no text in the hand-written face, no drawing and no pencil filter, and a
                       browser that starts in this look fetches neither the drawings nor a hand-written font
  W-V39-BAR   records  computers: the page links stand in one row between the name and the keys, whole, none over another (under 1200 px Home may
                       step back); one of them opens its page and is marked there, no link moves; the bar stays at the top while the page scrolls,
                       and --top-h is its height
  W-V39-SI    signin   320, 360, 390 and 1440 px, both looks: the card stands in the middle, with the same room above it as under the row of
                       keys; Aa, light / dark and the languages are one row, whole, and 44 px to tap on a phone
  W-V39-KEYS  signin   what is pressed on the sign-in page changes that page only: an account with settings of its own has them after the
                       sign-in, on the page and on the server; an account without any takes the look, the theme and the language along;
                       pressed twice (nothing chosen) it takes no look and no theme
  W-V39-DEV   home     Aa pressed on the phone is on the computer after the regular check, without loading the page again; and back
  W-V39-DAYS  home     the study days: the calendar and the graph stand in the same box; both have a name for screen readers; a tap on
                       today says what was done today (compared with the days of /api/records), a second tap takes it back; the graph with the arrow keys too
  W-V39-MID   home, records  a page that is left open over midnight: when somebody comes back to it the calendar stands on the new day and says
                       that nothing was done on it, and the records of before stand under Yesterday; the page was not loaded again
  W-V39-NB    records  the wrong-answer notebook with the keyboard: Enter opens a row (the question without its answer), "Show the answer"
                       brings the answer and keeps the focus in the row, Enter on the row folds it again
  W-V39-DAY   records  the records stand under their days: today, yesterday, another day, another year; the accuracy is the largest figure of
                       a card; the wide table has the date in the row instead

Aa is a setting of the account (handMode): every case that switches it puts it back. Registered in checks.py (GROUPS_V39); run alone with
--only 'W-V39-*'.
"""
import datetime
import json
import sys
import time

import seed
from device import wide_text_enabled
from checks import SETUP, FINISH_JS, cat, fill, goto, open_sidebar, phone, press_enter, start_quiz, until, W
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases

TINY, SMALL, PHONE, LAND = (320, 640), (360, 740), (390, 844), (844, 390)
DESKTOP, WIDE = (1280, 800), (1440, 900)
POLL = 26.0              # the regular check comes every 20 s
MOVE_OK = 2.0            # px a block may move or change its size when Aa is pressed
# The hand-written face is about as wide as the system faces the stylesheet names (size-adjust in hand-font.css), and a few words of the wider
# languages are written a little smaller (ink.css), so the lines of a page wrap alike; a word or a key may still give way sideways to the
# words beside it. Lines wrap elsewhere, whatever the page does, on a machine without those system faces (Linux in CI, --wide-text: the plain
# look is wider there) and in a text of any length (an explanation, the questions of the notebook): there both looks are measured with one
# face and without those smaller words, so the layout alone is compared.
KEY_OK = 30.0
OTHER_FACES = wide_text_enabled() or sys.platform.startswith('linux')
LONG_TEXTS = ('checked', 'wrong')
ONE_FACE_JS = """try { const s = new CSSStyleSheet(); s.replaceSync("*, ::before, ::after { font-family: 'Xexam Hand Latin', sans-serif !important; }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
  const only = ['font-size', 'line-height', 'letter-spacing', 'word-spacing'];
  const clean = (list) => { for (let i = list.cssRules.length - 1; i >= 0; i--) { const r = list.cssRules[i];
    if (!r.selectorText) { if (r.cssRules) clean(r); } else if (/\\[data-(ink|hand)\\]/.test(r.selectorText) && r.selectorText.includes(':lang(') && [...r.style].every((x) => only.includes(x))) list.deleteRule(i); } };
  document.addEventListener('DOMContentLoaded', () => { for (const x of document.styleSheets) clean(x); });
} catch (e) { /* about:blank */ }"""
HAND = "document.documentElement.hasAttribute('data-hand')"


def press_aa(d, wait=0.9):
    """A press of the Aa key where the user sees it; waits for the other look, its font and the answer of the server"""
    was = d.js(HAND)
    d.tap_sel('#hand-btn', wait=0.1)
    until(d, '%s !== %s' % (HAND, 'true' if was else 'false'), 5.0, 0.05)
    d.js('document.fonts.ready.then(() => 1)')
    time.sleep(wait)


def set_look(d, hand):
    """The look of the signed-in account, without the page (the next page load shows it)"""
    d.js("fetch('/api/settings', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({handMode: %s})}).then((r) => r.status)"
         % ('true' if hand else 'false'))


# ------------------------------------------------------------------------------------------------ the pages
def at(route, ready, settle=1.2):
    def go(rc, d):
        goto(d, route, settle)
        until(d, ready, 12.0)
        time.sleep(0.5)
    return go


def signin(rc, d):
    """(the window of a new browser gets the focus with the first tap, and Chrome then scrolls to the field that has it: that tap comes here, on
    a free corner of the page)"""
    at('#/', "document.querySelector('.auth-card')")(rc, d)
    d.tap(6, 6)


def practice(rc, d):
    start_quiz(d, 'practice')


def checked(rc, d):
    """A practice question with its answer"""
    start_quiz(d, 'practice')
    d.js('window.__answer(false)')
    time.sleep(0.3)
    d.tap_sel('.pfoot [data-act="check"]', wait=0.8)


def result(rc, d):
    start_quiz(d, 'exam', 6)
    d.js('(%s)(6)' % FINISH_JS)
    until(d, "document.querySelector('.page-result .rv .paper')", 10.0)
    time.sleep(0.8)


# page -> (user, how to open it, what counts as a main block; ~ = as large as its text: it stays in its line, but its size and its place in the
# line follow the words)
PAGES = {
    'signin': (None, signin,
               '.auth-card, .auth-head, .auth-card .fld, .auth-remember-l, ~.auth-times, .auth-submit, .auth-lang, .auth-lang > *, .auth-bottom'),
    'home': ('lee', at('#/', "document.querySelector('.dash-wrong .dash-pt') && document.querySelector('.dash-rank .dash-pt')"),
             '~.dash-hello h1, .dash-sub, .days-box, .home-resume, .dash-hero, .quick, .dash-tile, .dash-rank, .dash-rank .dash-board, .dash-wrong, .dash-wrong .dash-board, .dash-ai, .foot'),
    'study': ('lee', at(SETUP, "document.querySelector('.home-go') && document.querySelector('.home-picklist input[type=checkbox]')"),
              '~.page-head h1, .home-setup, .home-setup-head, ~.mseg, .home-cat, .home-bank, .home-go, ~.home-go .btn, .home-latest, .home-latest-acts, .foot'),
    'quiz': ('sam', practice, '.qbar, ~.qbar .r > *, .paper, .phead, .stem, .opt-row, ~.strike-btn, [data-aip-dock], .pfoot, .pfoot .btn, .rail'),
    'checked': ('sam', checked, '.paper, .stem, .opt, .pfeed, ~[data-focus=q-verdict], .pfeed > :not([data-focus=q-verdict]), [data-aip-dock], .pfoot, .pfoot .btn, .rail'),
    'result': ('riley', result, '~.page-head h1, .score, .score .big, ~.res-say, ~.res-facts, ~.res-main, ~.res-main .btn, ~.res-act, .rvhead, .rv:nth-of-type(-n + 2), .rv:nth-of-type(-n + 2) .opt'),
    'records': ('lee', at('#/records', "document.querySelector('.rec-table .rec-row')"),
                '~.page-head h1, ~.page-head .btn, .rec-kpi, .tr-board, .tr-foot, .rec-listpanel, .rec-listhead, .rec-dayrow, .rec-row, .ptb-pager, .rec-foot, .foot'),
    'wrong': ('lee', at('#/records/wrong', "document.querySelector('.nb-list > .nb-item')"),
              '~.page-head h1, ~.nb-acts .btn, .nb-meter, .nb-tools, .nb-item, .nb-stem, .foot'),
}
BLOCKS_JS = """return {y: scrollY, h: document.documentElement.scrollHeight, bar: (() => { const b = document.querySelector('.topbar, .qbar'); return b ? box(b).b : null; })(),
  blocks: '%s'.split(', ').flatMap((s) => { const text = s[0] === '~', sel = text ? s.slice(1) : s;
    return [...document.querySelectorAll(sel)].filter(vis).map((e, i) => { const r = box(e); return [sel + (i ? ' ' + (i + 1) : ''), r.l, r.t, text ? 0 : r.w, text ? 0 : r.h, text]; }); })};"""


# ------------------------------------------------------------------------------------------------ W-V39-AA
def aa_case(rc, lang, theme, size, page):
    user, open_, blocks = PAGES[page]
    d, p, one = rc.dev(user, lang, theme, size), [], OTHER_FACES or page in LONG_TEXTS
    face = d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=ONE_FACE_JS)['identifier'] if one else None
    try:
        open_(rc, d)
    finally:
        if face:
            d.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=face)
    if not d.js(HAND):
        p.append('the page did not start in the hand-written look')
    # in the middle of the page, with the bar on the screen: down, and a little up again
    end = d.js('document.documentElement.scrollHeight - innerHeight')
    if end > 160 and page not in ('quiz', 'checked'):
        d.scroll(min(end, 900) // 2 + 80)
        d.scroll(min(end, 900) // 2)
        d.rect('#hand-btn')                               # (the sign-in page has its keys at the end)
        time.sleep(0.5)

    def look():
        return js(d, BLOCKS_JS % blocks)

    try:
        was = aa_pressed(d, look, p, MOVE_OK if one else KEY_OK)
    finally:
        if user and not d.js(HAND):
            set_look(d, True)
    verdict(rc, 'W-V39-AA', 'quiz' if page == 'checked' else 'records' if page == 'wrong' else page, page, user, lang, theme, size, d, p, '%d blocks stay in their places at %d px%s' % (len(was['blocks']), was['y'], ' (one face)' if one else ''))


def aa_pressed(d, look, p, key_ok):
    """Presses Aa twice and compares the page with the one before"""
    was = look()
    if len(was['blocks']) < 5:
        p.append('only %d blocks to compare' % len(was['blocks']))
    for what in ('off', 'on'):
        press_aa(d)
        if bool(d.js(HAND)) != (what == 'on'):
            p.append('Aa was pressed, but the look is not %s' % what)
            break
        now = look()
        if (now['bar'] or 0) < 20 <= (was['bar'] or 0):
            p.append('Aa %s: the bar with the key went away' % what)
        if abs(now['y'] - was['y']) > 0.5:
            p.append('Aa %s: the page scrolled from %d to %d px' % (what, was['y'], now['y']))
            d.scroll(was['y'])                            # the blocks are compared at the same place of the page
            time.sleep(0.3)
            now = look()
        if [b[0] for b in now['blocks']] != [b[0] for b in was['blocks']]:
            p.append('Aa %s: a block comes or goes: %s' % (what, sorted(set(b[0] for b in now['blocks']) ^ set(b[0] for b in was['blocks']))[:4]))
            continue
        bad = []
        for a, b in zip(was['blocks'], now['blocks']):
            by = [y - x for x, y in zip(a[1:5], b[1:5])]
            if abs(by[0]) > (key_ok if a[5] else MOVE_OK) or max(abs(v) for v in by[1:]) > MOVE_OK:
                bad.append('%s %s' % (a[0], ' / '.join('%s %+.1f' % (n, v) for n, v in zip(('x', 'y', 'width', 'height'), by) if abs(v) > MOVE_OK)))
        if bad:
            p.append('Aa %s moves %d of %d blocks: %s' % (what, len(bad), len(was['blocks']), '; '.join(bad[:4])))
    return was


# ------------------------------------------------------------------------------------------------ W-V39-PLAIN
# What belongs to the hand-written look: the drawings of src/art (their classes begin with a-), the pencils and rulers on the buttons, the
# hand-written face on any text, the wobble filter
PLAIN_JS = """const root = document.documentElement, out = [];
if (root.hasAttribute('data-ink') || root.hasAttribute('data-hand')) out.push('html has ' + [...root.attributes].map((a) => a.name).join(' '));
const all = [...document.querySelectorAll('body *')].filter(vis);
const drawn = all.filter((e) => /(^| )(a-[a-z]|hand-ico|head-art|empty-art|solo-art)/.test(e.getAttribute('class') || ''));
if (drawn.length) out.push(drawn.length + ' parts of drawings: ' + [...new Set(drawn.map((e) => e.getAttribute('class')))].slice(0, 4).join(', '));
const hand = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && /^["']?Xexam Hand/.test(getComputedStyle(e).fontFamily));
if (hand.length) out.push(hand.length + ' texts in the hand-written face: ' + hand.slice(0, 3).map((e) => nm(e).slice(0, 40)).join(', '));
const bent = all.filter((e) => getComputedStyle(e).filter.includes('xexam-hand'));
if (bent.length) out.push(bent.length + ' icons drawn by hand: ' + bent.slice(0, 3).map((e) => (e.getAttribute('class') || e.tagName)).join(', '));
return {out, n: all.length};"""
# what a browser fetches for the hand-written look only (vite.config.ts: the drawings are the file `pack`)
HAND_FILES = ('/pack-', 'xiaolai')


def ai_page(rc, d):
    goto(d, '#/ai', 1.8)
    until(d, "document.querySelector('.page-ai .ai-conv-head')", 10.0)
    if d.js("(() => { const b = document.getElementById('ai-drawer-btn'); return !!b && b.getClientRects().length > 0 })()"):
        open_sidebar(d)


# riley has no AI+ and may not open the banks: the page that says so has a picture too; sam has AI+
PLAIN_PAGES = {'riley': [('home', 'home'), ('study', 'study'), ('quiz', 'quiz'), ('checked', 'quiz'), ('result', 'result'), ('records', 'records'), ('wrong', 'records'),
                         ('settings', 'settings'), ('forbidden', 'forbidden')],
               'sam': [('ai', 'ai')]}


def plain_case(rc, lang, theme, size, user):
    """One user for all pages, so that the look is switched once"""
    d = rc.dev(user, lang, theme, size)
    try:
        set_look(d, False)
        goto(d, '#/about', 1.0)                           # this browser now keeps the plain look for its next start
        for page, where in PLAIN_PAGES[user]:
            if not rc.walk.wants_page(where):
                continue
            p = []
            d.net_clear()
            if page == 'ai':
                ai_page(rc, d)
            elif page in ('settings', 'forbidden'):
                at({'settings': '#/settings', 'forbidden': '#/banks'}[page], "document.querySelector('.page h1, .page h2, .forbidden')")(rc, d)
            else:
                PAGES[page][1](rc, d)
            r = js(d, PLAIN_JS)
            p += r['out']
            files = sorted({u.rsplit('/', 1)[1] for f in HAND_FILES for _, u in d.net_requests(f)})
            if files:
                p.append('fetched %s' % ', '.join(files))
            if r['n'] < 30:
                p.append('only %d elements on the page' % r['n'])
            verdict(rc, 'W-V39-PLAIN', where, page, user, lang, theme, size, d, p, 'no drawing, no hand-written text in %d elements, nothing of it fetched' % r['n'])
    finally:
        set_look(d, True)


def plain_signin(rc, lang, theme, size):
    """The sign-in page after a press of Aa, also when it is loaded again; there nothing of the look is fetched any more"""
    d, p = fresh(rc, lang, theme, size), []
    try:
        press_aa(d)
        p += js(d, PLAIN_JS)['out']
        d.net_clear()
        d.reload(1.2)
        until(d, "document.querySelector('.auth-card')", 10.0)
        p += ['loaded again: ' + x for x in js(d, PLAIN_JS)['out']]
        files = sorted({u.rsplit('/', 1)[1] for f in HAND_FILES for _, u in d.net_requests(f)})
        if files:
            p.append('loaded again: fetched %s' % ', '.join(files))
        verdict(rc, 'W-V39-PLAIN', 'signin', 'signin', None, lang, theme, size, d, p, 'plain after a press of Aa, and still when the page is loaded again')
    finally:
        d.close()


# ------------------------------------------------------------------------------------------------ W-V39-BAR
BAR_JS = """const bar = document.querySelector('.topbar'), links = [...document.querySelectorAll('.top-nav .top-link')].filter(vis), r = links.map(box), parts = [bar.querySelector('.top-brand'), ...links, document.getElementById('hand-btn'), document.getElementById('theme-btn'), bar.querySelector('.acct-btn'), document.getElementById('menu-btn')].filter((e) => e && vis(e));
return {names: links.map((e) => e.querySelector('.top-link-l').textContent.trim()), hrefs: links.map((e) => e.getAttribute('href')), x: r.map((x) => Math.round(x.l * 10) / 10), row: new Set(r.map((x) => Math.round(x.t))).size, cut: links.filter((e) => { const l = e.querySelector('.top-link-l'); return l.scrollWidth > l.clientWidth + 1; }).length,
  over: overlaps(parts), out: parts.map(box).filter((x) => x.l < -0.5 || x.r > innerWidth + 0.5).length, on: links.filter((e) => e.getAttribute('aria-current') === 'page').map((e) => e.getAttribute('href')), top: box(bar).t, h: box(bar).h, topH: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')),
  free: (() => { const e = document.elementFromPoint(r[0].l + 4, (r[0].t + r[0].b) / 2); return !!e && links[0].contains(e); })(), y: scrollY, end: document.documentElement.scrollHeight - innerHeight, side: document.documentElement.scrollWidth - innerWidth};"""
LINKS = [('nav.home', '#/'), ('nav.study', '#/study'), ('nav.records', '#/records'), ('nav.wrong', '#/records/wrong'), ('nav.aiChat', '#/ai')]


def bar_case(rc, lang, theme, size):
    d, p = rc.dev('sam', lang, theme, size), []
    PAGES['records'][1](rc, d)
    want = [cat(lang, k) for k, _ in LINKS]

    def look(what, on):
        r = js(d, BAR_JS)
        names = want[1:] if size[0] < 1200 and len(r['names']) == 4 else want       # the logo leads Home too: that link steps back first
        for bad, why in ((r['names'] != names, 'the links are %s' % r['names']), (r['row'] != 1 or r['cut'] or r['out'], 'not one whole row (%d rows, %d cut, %d outside)' % (r['row'], r['cut'], r['out'])),
                         (r['over'], 'over each other: %s' % r['over']), (r['on'] != [on], 'marked as the current page: %s' % r['on']), (abs(r['top']) > 0.5 or not r['free'], 'the bar is at %d px, its links in reach %s' % (r['top'], r['free'])),
                         (abs(r['h'] - r['topH']) > 1, 'the bar is %.1f px high, --top-h says %.1f' % (r['h'], r['topH'])), (r['side'] > 1, 'the page is %d px too wide' % r['side'])):
            if bad:
                p.append('%s: %s' % (what, why))
        return r

    a = look('records', '#/records')
    if a['end'] < 100:      # few records and no trend chart yet: the bar must stay above any long page, so this one is made long
        js(d, "document.querySelector('.page').style.minHeight = innerHeight * 2 + 'px'; return 1;")
        a = js(d, BAR_JS)
    if a['end'] < 100:
        p.append('the page cannot be scrolled')
    d.scroll(min(a['end'], 700))
    look('records, scrolled', '#/records')
    d.tap_sel('#top-study', wait=0.6)
    until(d, "location.hash === '#/study' && document.querySelector('.home-go')", 8.0)
    b = look('after a click on "%s"' % want[1], '#/study')
    if len(b['x']) != len(a['x']) or any(abs(x - y) > 1 for x, y in zip(a['x'], b['x'])):
        p.append('the links moved from %s to %s' % (a['x'], b['x']))
    verdict(rc, 'W-V39-BAR', 'records', 'links', 'sam', lang, theme, size, d, p, '%d links in one row, marked and in place, bar of %d px stays at the top' % (len(a['names']), a['h']))


# ------------------------------------------------------------------------------------------------ W-V39-SI
# (a page that is longer than the smallest screen is looked at from its end: there the keys are)
SI_JS = """const long = document.documentElement.scrollHeight > innerHeight + 1; if (long) scrollTo(0, document.documentElement.scrollHeight);
const card = box(document.querySelector('.auth-card')), row = document.querySelector('.auth-lang'), rooms = [...document.querySelectorAll('.auth-room')].map(box);
const keys = [document.getElementById('hand-btn'), document.getElementById('theme-btn'), ...document.querySelectorAll('.auth-langs button')], r = keys.map(box);
return {l: card.l, r: innerWidth - card.r, t: card.t, b: card.b, rooms: rooms.map((x) => x.h), long, side: document.documentElement.scrollWidth - innerWidth,
  n: keys.length, mids: r.map((x) => (x.t + x.b) / 2), order: r.every((x, i) => !i || x.l >= r[i - 1].r - 0.5), over: overlaps(keys), out: r.filter((x) => x.l < -0.5 || x.r > innerWidth + 0.5 || x.b > innerHeight + 0.5).length,
  cut: keys.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent), names: keys.map((e) => (e.getAttribute('aria-label') || e.textContent).trim()), gap: box(row).t - card.b, mid: Math.abs((r[0].l + r[r.length - 1].r) / 2 - innerWidth / 2)};"""


def si_case(rc, lang, theme, size):
    d, p = fresh(rc, lang, theme, size), []
    try:
        for look in ('hand-written', 'plain'):
            if look == 'plain':
                press_aa(d)
            r, q = js(d, SI_JS), []
            for bad, why in ((abs(r['l'] - r['r']) > 1, 'the card stands %d px from the left and %d px from the right edge' % (r['l'], r['r'])),
                             (not r['long'] and abs(r['rooms'][0] - r['rooms'][1]) > 1.5, 'the room above the card is %d px high, the one under the keys %d px' % tuple(r['rooms'][:2])),
                             (r['side'] > 1, 'the page is %d px too wide' % r['side']), (r['n'] != 5, '%d keys' % r['n']),
                             (max(r['mids']) - min(r['mids']) > 1 or not r['order'], 'the keys are not one row (%s)' % [round(x) for x in r['mids']]),
                             (r['over'] or r['out'], 'keys overlap (%s) or leave the screen (%d)' % (r['over'], r['out'])), (r['cut'], 'cut: %s' % r['cut']),
                             (not all(r['names']), 'a key has no name'), (not 10 <= r['gap'] <= 24, 'the row is %d px under the card' % r['gap']), (r['mid'] > 4, 'the row is %d px off the middle' % r['mid'])):
                if bad:
                    q.append(why)
            if phone(size):
                q += ['small: ' + x for x in W(d, 'audit', {'touch': True, 'within': '.auth-lang'})['small']]
            p += ['%s: %s' % (look, x) for x in q]
        verdict(rc, 'W-V39-SI', 'signin', 'card-and-keys', None, lang, theme, size, d, p, 'the card in the middle, %d px above and under it, five keys in one row' % r['rooms'][0])
    finally:
        d.close()


# ------------------------------------------------------------------------------------------------ W-V39-KEYS
STATE_JS = """(() => { const h = document.documentElement; return {hand: h.hasAttribute('data-hand') && h.hasAttribute('data-ink'), theme: h.dataset.theme || 'system', lang: h.lang}; })()"""
TAG = {'zh': 'zh-CN', 'en': 'en', 'ja': 'ja'}


def fresh(rc, lang, theme, size):
    """A browser of its own that nobody has signed in on, at the sign-in page"""
    d = rc.walk.device(None, lang=lang, theme=theme, width=size[0], height=size[1])
    goto(d, '#/', 1.2)
    until(d, "document.querySelector('.auth-card')", 10.0)
    d.js('document.fonts.ready.then(() => 1)')
    time.sleep(0.6)
    return d


def sign_in(d, login):
    """Signs in with the form, as a person does"""
    d.js("""((v) => { for (const [id, x] of Object.entries(v)) { const e = document.getElementById(id); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, x);
      e.dispatchEvent(new Event('input', {bubbles: true})); } document.querySelector('.auth-form').requestSubmit(); return 1 })(%s)""" % json.dumps({'auth-user': login, 'auth-pass': seed.DEMO_PASSWORD}))
    if not until(d, "document.querySelector('.page-dash .dash-hero')", 15.0):
        raise RuntimeError('the sign-in did not lead to Home')
    time.sleep(1.2)


def pick(d, other):
    """The three keys of the page: the plain look, the dark theme, another language"""
    press_aa(d, 0.3)
    d.tap_sel('#theme-btn', wait=0.4)
    d.js("document.querySelector('[data-focus=\"auth-lang-%s\"]').click(); 1" % other)
    until(d, "document.documentElement.lang === '%s'" % TAG[other], 5.0)
    time.sleep(0.4)
    return d.js(STATE_JS)


def keys_case(rc, lang, theme, size):
    other = {'zh': 'en', 'en': 'ja', 'ja': 'zh'}[lang]
    picked = {'hand': False, 'theme': 'dark', 'lang': TAG[other]}
    p = []

    def run(name, own, press, page, stored, server):
        """One account: `own` = what it has stored before, `press` = what is done on the sign-in page; then what the page shows and the server has"""
        login = rc.made_user('%s-%s%s-%d' % (name, lang, theme[0], size[0]))    # a new one each time: nothing stored yet (a name has 20 characters at most)
        s = seed.Session(rc.walk.base).sign_in(login, seed.DEMO_PASSWORD, device='walk')
        if own:
            s.call('/api/settings', own)
        before = s.call('/api/settings')
        d = fresh(rc, lang, 'light', size)
        try:
            if name == 'twice':                               # the language of the page is the browser's own (Chrome on Linux does not take it from the start option)
                mine = d.js('document.documentElement.lang')
                page, server = dict(page, lang=mine), dict(server, uiLang=mine[:2])
            shown = press(d)
            if shown is not None and shown != picked:
                p.append('%s: the keys made the sign-in page %s, expected %s' % (name, shown, picked))
            if s.call('/api/settings') != before:
                p.append('%s: the account changed before anybody signed in' % name)
            sign_in(d, login)
            now, got = s.call('/api/settings'), d.js(STATE_JS)
            if got != page:
                p.append('%s: after the sign-in the page is %s, expected %s' % (name, got, page))
            if {k: now[k] for k in server} != server or [k for k in ('handMode', 'theme', 'uiLang') if k in now.get('stored', [])] != stored:
                p.append('%s: the server has %s, stored %s, expected %s, stored %s' % (name, {k: now[k] for k in server}, now.get('stored'), server, stored))
            if p:
                verdict(rc, 'W-V39-KEYS', 'signin', name, None, lang, theme, size, d, p, '')
            return not p
        finally:
            d.close()

    own = {'handMode': True, 'theme': 'light', 'uiLang': lang}
    # nothing chosen: every key is pressed twice, the language is the one of the browser
    def twice(d):
        for _ in range(2):
            press_aa(d, 0.2)
            d.tap_sel('#theme-btn', wait=0.4)
        return None

    ok = run('own', own, lambda d: pick(d, other), {'hand': True, 'theme': 'light', 'lang': TAG[lang]}, ['handMode', 'theme', 'uiLang'], own) \
        and run('none', None, lambda d: pick(d, other), picked, ['handMode', 'theme', 'uiLang'], {'handMode': False, 'theme': 'dark', 'uiLang': other}) \
        and run('twice', None, twice, {'hand': True, 'theme': 'system', 'lang': TAG[lang]}, ['uiLang'], {'handMode': True, 'theme': 'system', 'uiLang': lang})
    if ok:
        rc.rec('W-V39-KEYS', 'signin', 'accounts', None, size, lang, theme, True, 'own settings win, an account without any takes the choice along, pressed twice nothing is taken')


# ------------------------------------------------------------------------------------------------ W-V39-DEV
def dev_case(rc, lang, theme, size):
    login, p, took = rc.made_user('two-devices'), [], []
    ds = []
    try:
        for name, sz_ in (('phone', size), ('computer', DESKTOP)):
            cookie = seed.Session(rc.walk.base).sign_in(login, seed.DEMO_PASSWORD, device=name).cookie[seed.COOKIE]
            ds.append(rc.walk.device(None, lang=lang, theme=theme, width=sz_[0], height=sz_[1]))
            ds[-1].sign_in(cookie, {'handMode': True})
            goto(ds[-1], '#/', 1.2)
            until(ds[-1], "document.querySelector('.dash-hero')", 10.0)
        a, b = ds
        b.js('window.__same = 1')
        for want in ('false', 'true'):
            press_aa(a)
            t0 = time.time()
            if not until(b, '%s === %s' % (HAND, want), POLL):
                p.append('Aa %s on the phone: the computer has the other look after %d s' % ('on' if want == 'true' else 'off', POLL))
                break
            took.append(time.time() - t0)
        if b.js('window.__same') != 1:
            p.append('the computer loaded the page again')
        verdict(rc, 'W-V39-DEV', 'home', 'two-devices', 'two-devices', lang, theme, size, b, p, 'the computer follows after %s s, without loading the page again' % ' and '.join('%.0f' % x for x in took))
    finally:
        for d in ds:
            d.close()


# ------------------------------------------------------------------------------------------------ W-V39-DAYS
DAYS_JS = """const e = document.querySelector('.days-box'); if (!e) return null; const r = box(e), pic = e.querySelector('[role="img"]'), sees = (x) => vis(x) && !x.closest('[aria-hidden="true"], .sr-only');
const say = e.querySelector('.a-days-say, .cg-say'), hero = document.querySelector('.dash-hero');
return {box: [r.l, r.t + scrollY, r.w, r.h], name: (e.getAttribute('aria-label') || (pic && pic.getAttribute('aria-label')) || '').trim(), say: say.textContent.trim(), cut: say.scrollWidth > say.clientWidth + 1, live: ([...e.querySelectorAll('[aria-live]')].map((x) => x.textContent).join(' ')).trim(),
  days: e.querySelectorAll('.cg-d').length, under: box(hero).t >= r.b - 0.5, side: document.documentElement.scrollWidth - innerWidth};"""
# the middle of today: the last square of the graph, or the number of today in the calendar
TODAY_JS = """const g = [...document.querySelectorAll('.cg-d')].pop() || document.querySelector('.a-cal .a-now'); const r = g.getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2];"""


def days_case(rc, lang, theme, size):
    s = rc.session('lee')
    today = s.call('/api/auth/state')['now'][:10]         # the page's "today" is the day of the server
    # `days`: [day, rounds, answered, correct]; a day keeps its numbers when a record of it is deleted
    n, right = next(((a, c) for day, _, a, c in s.call('/api/records')['days'] if day == today), (0, 0))
    # (lee's records are made when the stack starts: no question today only when that was before midnight)
    want = fill(cat(lang, 'dash.week.day' if n else 'dash.week.dayNone').split('{date}')[1], n=n, pct=round(100 * right / max(n, 1)))
    d, p, boxes = rc.dev('lee', lang, theme, size), [], {}

    def press(x, y, wait):
        if phone(size):
            return d.tap(x, y, wait)
        d.cdp.call('Input.dispatchMouseEvent', type='mouseMoved', x=x, y=y)
        d.click(x, y, wait)

    try:
        for look, name in (('hand-written', cat(lang, 'dash.cal.title')), ('plain', cat(lang, 'dash.days.aria').split('{')[0])):
            set_look(d, look == 'hand-written')
            goto(d, '#/', 1.6)
            until(d, "document.querySelector('.days-box .a-cal, .days-box .cg-d')", 10.0)
            time.sleep(0.6)
            a = js(d, DAYS_JS)
            boxes[look] = a['box']
            if not a['name'].startswith(name) or not a['say'] or a['cut'] or not a['under'] or a['side'] > 1:
                p.append('%s: named "%s", says "%s" (cut %s), over the big tile %s, page %d px too wide' % (look, a['name'], a['say'], a['cut'], a['under'], a['side']))
            press(*js(d, TODAY_JS), 0.4)
            b = js(d, DAYS_JS)
            # (a mouse shows the day of the graph it is over, a click changes nothing there)
            if not b['say'].endswith(want) or b['cut']:
                p.append('%s: a tap on today says "%s" (cut %s), expected "... %s"' % (look, b['say'], b['cut'], want))
            if phone(size):
                press(*js(d, TODAY_JS), 0.4)
                if js(d, DAYS_JS)['say'] != a['say']:
                    p.append('%s: after a second tap it says "%s"' % (look, js(d, DAYS_JS)['say']))
        if any(abs(x - y) > 1 for x, y in zip(boxes['hand-written'], boxes['plain'])):
            p.append('the box is %s in the hand-written look and %s in the plain one' % tuple([round(x, 1) for x in boxes[k]] for k in ('hand-written', 'plain')))
        # the graph with the keyboard: the focus names today, the arrow keys go through the days
        d.js("document.activeElement.blur(); document.getElementById('dash-days').focus(); 1")
        d.key('ArrowRight', 'ArrowRight', 39)             # the first key only shows the newest day
        d.key('ArrowUp', 'ArrowUp', 38)
        time.sleep(0.2)
        up = js(d, DAYS_JS)
        d.key('ArrowDown', 'ArrowDown', 40)
        time.sleep(0.2)
        down = js(d, DAYS_JS)
        if up['live'] == down['live'] or not down['live'].endswith(want) or down['say'] != down['live']:
            p.append('the arrow keys say "%s" for yesterday and "%s" for today' % (up['live'], down['live']))
    finally:
        set_look(d, True)
    verdict(rc, 'W-V39-DAYS', 'home', 'study-days', 'lee', lang, theme, size, d, p, 'both looks in one box of %d x %d px, named, today: %s' % (boxes['plain'][2], boxes['plain'][3], want.strip(' :：，,')))


# ------------------------------------------------------------------------------------------------ W-V39-MID
# `__later(ms)`: the clock of this browser and the one of the server (`now` of GET /api/auth/state) go on by that much
LATER_JS = """(() => { const D = Date, real = window.fetch.bind(window), two = (n) => String(n).padStart(2, '0'); let by = 0; window.__later = (ms) => { by = ms; };
  window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + by); } static now() { return D.now() + by; } };
  window.fetch = async (u, init) => { const r = await real(u, init); if (!by || !/\\/api\\/auth\\/state/.test(String((u && u.url) || u))) return r;
    const j = await r.json(); if (j.now) { const [y, m, d, h, min] = j.now.split(/[- :]/).map(Number), x = new D(new D(y, m - 1, d, h, min).getTime() + by);
      j.now = x.getFullYear() + '-' + two(x.getMonth() + 1) + '-' + two(x.getDate()) + ' ' + two(x.getHours()) + ':' + two(x.getMinutes()); }
    return new Response(JSON.stringify(j), {status: r.status, headers: {'Content-Type': 'application/json'}}); }; })()"""
DAY_NOW = "(document.querySelector('.a-cal .a-now') || {textContent: ''}).textContent.trim()"
DAY_HEADS = "[...document.querySelectorAll('.rec-table .rec-dayrow th')].map((e) => e.textContent.trim())"


def mid_case(rc, lang, theme, size, page):
    d, p = rc.dev('lee', lang, theme, size), []
    today = datetime.date.fromisoformat(rc.session('lee').call('/api/auth/state')['now'][:10])
    script = d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=LATER_JS)['identifier']
    try:
        PAGES[page][1](rc, d)
        was = d.js(DAY_NOW if page == 'home' else DAY_HEADS)
        d.js("window.__same = 1; window.__later(864e5); window.dispatchEvent(new Event('focus')); 1")
        if page == 'home':
            want, seen = [str((today + datetime.timedelta(days=n)).day) for n in (0, 1)], '%s !== %s' % (DAY_NOW, json.dumps(was))
        else:
            want, seen = [cat(lang, 'records.day.today'), cat(lang, 'records.day.yesterday')], '%s[0] !== %s' % (DAY_HEADS, json.dumps(was[0]))
        until(d, seen, 5.0)
        time.sleep(0.4)
        now = d.js(DAY_NOW if page == 'home' else DAY_HEADS)
        got = [was, now] if page == 'home' else [was[0], now[0]]
        if got != want:
            p.append('the day before midnight is "%s" and "%s" after it, expected "%s" and "%s"' % (*got, *want))
        if page == 'home':
            d.tap(*js(d, TODAY_JS), 0.4)
            say, none = js(d, DAYS_JS)['say'], cat(lang, 'dash.week.dayNone').split('{date}')[1]
            if not say.endswith(none):
                p.append('the new day says "%s", expected "... %s"' % (say, none))
        if d.js('window.__same') != 1:
            p.append('the page was loaded again')
    finally:
        d.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=script)
    verdict(rc, 'W-V39-MID', page, 'midnight', 'lee', lang, theme, size, d, p, '"%s" is "%s" when somebody comes back the next day' % tuple(got))


# ------------------------------------------------------------------------------------------------ W-V39-NB
NB_JS = """const it = document.querySelectorAll('.nb-item')[1], b = it.querySelector('.nb-row'), body = document.getElementById(b.getAttribute('aria-controls')), f = document.activeElement;
return {open: b.getAttribute('aria-expanded'), body: !!body && vis(body), named: !!body && !!body.getAttribute('aria-label'), choices: it.querySelectorAll('.nb-body .opt, .nb-body .hs-item').length, marked: it.querySelectorAll('.is-ans, .verdict, .explain').length,
  focus: f === b ? 'row' : f === body ? 'body' : f && f.matches('.nb-show') && it.contains(f) ? 'show' : f && it.contains(f) ? 'inside' : f ? f.id || f.tagName : '', others: document.querySelectorAll('.nb-row[aria-expanded="true"]').length};"""


def nb_case(rc, lang, theme, size):
    d, p = rc.dev('lee', lang, theme, size), []
    PAGES['wrong'][1](rc, d)

    def look(what, **want):
        time.sleep(0.4)
        r = js(d, NB_JS)
        bad = {k: r[k] for k, v in want.items() if r[k] != v}
        if bad:
            p.append('%s: %s, expected %s' % (what, bad, {k: want[k] for k in bad}))
        return r

    d.js("document.querySelectorAll('.nb-item')[1].querySelector('.nb-row').focus(); 1")
    look('folded', open='false', body=False, focus='row', marked=0, others=0)
    press_enter(d)
    r = look('Enter on the row', open='true', body=True, named=True, focus='row', marked=0, others=1)
    if not r['choices']:
        p.append('the opened row does not show what can be answered')
    d.key('Tab', 'Tab', 9)
    look('Tab', focus='show')
    press_enter(d)
    r = look('Enter on "Show the answer"', open='true', focus='body')
    if r['marked'] < 2:
        p.append('no answer after "Show the answer"')
    d.js("document.querySelectorAll('.nb-item')[1].querySelector('.nb-row').focus(); 1")
    press_enter(d)
    look('Enter on the open row', open='false', body=False, focus='row', others=0)
    d.key('Tab', 'Tab', 9)
    time.sleep(0.2)
    if d.js("document.activeElement !== document.querySelectorAll('.nb-item')[2].querySelector('.nb-row')"):
        p.append('from a folded row Tab does not go to the next one')
    verdict(rc, 'W-V39-NB', 'records', 'notebook-keys', 'lee', lang, theme, size, d, p, 'Enter opens the question, then its answer, and folds the row again')


# ------------------------------------------------------------------------------------------------ W-V39-DAY
# The answer of GET /api/records with other days: three records of today (the day of the server), two of yesterday, two of ten days ago and the
# rest of last year
OLD_DAYS_JS = """(() => { const real = window.fetch.bind(window), two = (n) => String(n).padStart(2, '0'); window.fetch = async (u, init) => { const r = await real(u, init);
  if (!/\\/api\\/records(\\?|$)/.test(String((u && u.url) || u)) || (init && init.method === 'POST')) return r;
  const j = await r.json(), now = (await (await real('/api/auth/state')).json()).now, day = (back, year) => { const [y, m, d] = now.slice(0, 10).split('-').map(Number), x = new Date(y - (year || 0), m - 1, d - back); return x.getFullYear() + '-' + two(x.getMonth() + 1) + '-' + two(x.getDate()); };
  j.records.forEach((x, i) => { x.at = (i < 3 ? day(0) : i < 5 ? day(1) : i < 7 ? day(10) : day(0, 1)) + x.at.slice(10); });
  window.__at = Object.fromEntries(j.records.map((x) => [x.id, x.at])); return new Response(JSON.stringify(j), {status: r.status, headers: {'Content-Type': 'application/json'}}); }; })()"""
DAY_JS = """const t = document.querySelector('.rec-table'), out = [];
for (const b of t.querySelectorAll('tbody')) { const h = b.querySelector('.rec-dayrow'), th = h && h.querySelector('th'), rows = [...b.querySelectorAll('.rec-row')];
  out.push({head: th ? th.textContent.trim() : '', scope: th ? th.getAttribute('scope') : '', seen: !!h && vis(h), above: !!h && (!vis(h) || box(h).b <= box(rows[0]).t + 0.5), at: rows.map((r) => window.__at[r.querySelector('a[data-rec]').dataset.rec]),
    shown: rows.map((r) => vis(r.querySelector('.rec-d')) && box(r.querySelector('.rec-d')).w > 2), pct: rows.every((r) => { const s = (e) => parseFloat(getComputedStyle(e).fontSize), q = r.querySelector('.rec-pct'); return vis(q) && /%$/.test(q.textContent.trim()) && [...r.querySelectorAll('td, span, a')].filter((e) => e !== q && vis(e)).every((e) => s(e) < s(q)); })}); }
return {days: out, side: document.documentElement.scrollWidth - innerWidth};"""


def day_case(rc, lang, theme, size):
    d, p = rc.dev('lee', lang, theme, size), []
    script = d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=OLD_DAYS_JS)['identifier']
    try:
        PAGES['records'][1](rc, d)
        r = js(d, DAY_JS)
    finally:
        d.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=script)
    cards = size[0] <= 900
    days = [sorted({a[:10] for a in g['at']}) for g in r['days']]
    if any(len(x) != 1 for x in days) or sorted(sum(days, []), reverse=True) != sum(days, []) or len(days) != 4:
        p.append('the groups hold the days %s, expected four of one day each, the newest first' % days)
    else:
        heads = [g['head'] for g in r['days']]
        if heads[:2] != [cat(lang, 'records.day.today'), cat(lang, 'records.day.yesterday')]:
            p.append('the first two headings are %s' % heads[:2])
        for g, (day,) in list(zip(r['days'], days))[2:]:
            y, _, dd = day.split('-')
            if str(int(dd)) not in g['head'] or (y in g['head']) != (y != days[0][0][:4]):
                p.append('%s is headed "%s"' % (day, g['head']))
        for g in r['days']:
            if g['scope'] != 'rowgroup' or g['seen'] != cards or not g['above'] or any(x == cards for x in g['shown']):
                p.append('"%s": heading seen %s and above its rows %s, the date in the rows %s, scope %s' % (g['head'], g['seen'], g['above'], g['shown'], g['scope']))
            if not g['pct']:
                p.append('"%s": the accuracy is not the largest figure' % g['head'])
    if r['side'] > 1:
        p.append('the page is %d px too wide' % r['side'])
    verdict(rc, 'W-V39-DAY', 'records', 'cards' if cards else 'table', 'lee', lang, theme, size, d, p, 'four days, %s' % (' / '.join(g['head'] for g in r['days']) if cards else 'the date in every row'))


# ------------------------------------------------------------------------------------------------
def g_v39(rc):
    for page in PAGES:
        where = 'quiz' if page == 'checked' else 'records' if page == 'wrong' else page
        cases(rc, 'W-V39-AA', where, aa_case, [SMALL, PHONE, LAND, WIDE], extra=[page])
    for user, pages in PLAIN_PAGES.items():
        where = [w for _, w in pages if rc.walk.wants_page(w)]
        if where:
            cases(rc, 'W-V39-PLAIN', where[0], plain_case, [PHONE, DESKTOP], extra=[user])
    cases(rc, 'W-V39-PLAIN', 'signin', plain_signin, [PHONE])
    cases(rc, 'W-V39-BAR', 'records', bar_case, [(1000, 800), (1100, 800), DESKTOP, WIDE], ok=lambda s: s[0] >= 1000 and s[1] > 500)
    cases(rc, 'W-V39-SI', 'signin', si_case, [TINY, SMALL, PHONE, WIDE])
    cases(rc, 'W-V39-KEYS', 'signin', keys_case, [PHONE])
    cases(rc, 'W-V39-DEV', 'home', dev_case, [PHONE])
    cases(rc, 'W-V39-DAYS', 'home', days_case, [SMALL, PHONE, LAND, WIDE])
    for page in ('home', 'records'):
        cases(rc, 'W-V39-MID', page, mid_case, [PHONE], extra=[page], ok=lambda s: s[0] <= 900)
    cases(rc, 'W-V39-NB', 'records', nb_case, [PHONE, DESKTOP])
    cases(rc, 'W-V39-DAY', 'records', day_case, [TINY, PHONE, DESKTOP])


GROUPS_V39 = [g_v39]
