# -*- coding: utf-8 -*-
"""v3.8 checks: the first screen of Home without the phone guide, and long review lists. Made-up data only: a user of its own
(AI+ paused, so its AI controls are greyed and explain themselves in a tip) and a bank of 300 sums; both are deleted at the end.

  W-V38-HOME  home     393x852: the phone guide (dismissed by device.py) is not on the page, and the start tile is on the first screen,
                       right under the greeting and (v3.9) the study days
  W-V38-LONG  records  393x852 and 1280x800, a record of 300 wrong answers ("record") and the wrong-question notebook ("notebook"):
                       the list is there within BUDGET_MS and all its cards are drawn a little later (v3.9: the notebook is a folding list, its
                       rows are all there at once); the browser skips the cards outside the screen (content-visibility);
                       a jump to card 150 from the question strip, right after opening, puts it right under the top bar, and a jump
                       to a card near it too; a redraw of the page (the theme button) leaves that card where it is: at once, while
                       cards are still being drawn, and later, with the strip folded and open (the notebook: with the row folded and open,
                       and an open row stays open); the tip of a greyed control in it, opened with the keyboard, stands right above or
                       below the control

Registered in checks.py (GROUPS_V38_LISTS); run alone with --only 'W-V38-HOME,W-V38-LONG'.
"""
import tempfile
import time

import demo_banks
import seed
from checks import goto, phone, until
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases
from seed_extra import arith

PHONE, DESKTOP = (393, 852), (1280, 800)
USER, BANK, COUNT = 'walk-list@example.com', 'Three hundred sums', 300
CARD = 150                  # the card the list is read at (counted from 1)
# From the tap to the drawn list. v3.7 took 0.4 to 0.8 s on a desktop computer, with cards that are skipped outside the screen it is 0.15
# to 0.4 s, and a CI runner with three walks at once needs a few times as long: this only finds a list that has become many times
# slower, the causes are checked one by one
BUDGET_MS = 6000
MOVE_OK = 10               # px a card may move in a redraw: the kept heights of the cards above it are whole pixels

# state -> the list, its cards, and what is in a card that is drawn
PARTS = {'record': ('.rvlist', '.rvlist > .rv', '.paper'), 'notebook': ('.nb-list', '.nb-list > .nb-item', '.nb-row')}
OPEN_JS = """(async () => { const t0 = performance.now(); location.hash = '%s';
  while (performance.now() - t0 < 60000) {
    await new Promise((r) => requestAnimationFrame(r));
    if (document.querySelectorAll('CARDS').length === %d) break;
  }
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  return {n: document.querySelectorAll('CARDS').length, ms: Math.round(performance.now() - t0)}; })()"""
CV_JS = """const c = document.querySelector('CARDS');
return !CSS.supports('content-visibility', 'auto') || getComputedStyle(c).contentVisibility === 'auto';"""
# where the card stands, and where a jump has to put it: 12 px under the pinned top bar
TOP_JS = """const c = document.querySelectorAll('CARDS')[%d];
return {top: c.getBoundingClientRect().top, want: (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0) + 12};"""
# a jump (or a scroll) and a redraw a moment later, both timed in the page
EARLY_JS = """window.__early = async (i) => { const top = () => document.querySelectorAll('CARDS')[i].getBoundingClientRect().top;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  %s; for (let k = 0; k < 200 && !document.querySelectorAll('CARDS')[i].querySelector('DRAWN'); k++) await wait(20);
  await wait(150);
  const before = top(), drawn = document.querySelectorAll('CARDS DRAWN').length, old = document.querySelector('LIST');
  document.querySelector('.theme-btn').click();
  for (let k = 0; k < 100 && (document.querySelector('LIST') || old) === old; k++) await wait(20);
  await wait(300); return {before, after: top(), drawn}; }; 1"""
# focuses the control before the first one with a tip in the card: one press of Tab then opens the tip
BEFORE_TIP_JS = """(() => { const c = document.querySelectorAll('.rvlist > .rv')[%d];
  const all = [c, ...c.querySelectorAll('button, a[href], select, [tabindex="0"]')].filter((e) => e.getClientRects().length);
  const i = all.findIndex((e) => e.closest('.has-tip') && e !== c); if (i < 1) return 0;
  all[i].scrollIntoView({block: 'center'}); all[i - 1].focus({preventScroll: true}); return 1 })()"""
TIP_JS = """const a = document.activeElement, w = a && a.closest('.has-tip'), t = w && w.querySelector(':scope > .tip');
if (!t || !a.closest('.rv')) return null;
const c = a.getBoundingClientRect(), b = t.getBoundingClientRect();
return {shown: getComputedStyle(t).display !== 'none' && b.width > 0, gap: Math.round(Math.max(c.top - b.bottom, b.top - c.bottom)),
  across: b.left < c.right && b.right > c.left, inside: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight,
  at: [Math.round(b.left), Math.round(b.top)], control: [Math.round(c.left), Math.round(c.top)]};"""


def settle(d, seconds=8.0):
    """Waits until the page has not scrolled for half a second (a jump may glide a long way)."""
    end, last, still = time.time() + seconds, None, 0
    while time.time() < end and still < 5:
        y = d.js('scrollY')
        still = still + 1 if y == last else 0
        last = y
        time.sleep(0.1)


def make_user(rc):
    """The user of these checks: every bank, AI+ on and paused."""
    if 'v38-user' not in rc.cache:
        admin = rc.session('admin')
        admin.create_user(USER, banks='all')
        uid = admin.user_id(USER)
        admin.call('/api/users/update', {'id': uid, 'ai': True})
        rc.walk.stack._cookies[USER] = seed.Session(rc.walk.base).sign_in(USER, seed.INITIAL).cookie[seed.COOKIE]
        # ai-service learns of the user with its first request
        rc.session(USER).call('/api/ai/status')
        admin.call('/api/ai/admin/suspend', {'userId': uid})
        rc.cache['v38-user'] = uid
    return rc.cache['v38-user']


def make_record(rc):
    """The bank of 300 sums and one exam with all of them wrong; returns the id of the record."""
    if 'v38-record' not in rc.cache:
        admin = rc.session('admin')
        with tempfile.TemporaryDirectory() as folder:
            admin.import_new(demo_banks._save(folder, BANK + '.xlsx', [('Sums', [arith(100 + i) for i in range(COUNT)])]))
        rc.cache['v38-bank'] = next(b['id'] for b in admin.call('/api/banks')['banks'] if b['name'] == BANK)
        s = rc.session(USER)
        qs = [q for q in s.call('/api/bank')['questions'] if q['bank'] == rc.cache['v38-bank']]
        rc.cache['v38-record'] = s.call('/api/attempt', {
            'results': seed._results(qs, set(range(len(qs)))), 'sheets': ['Sums'], 'mode': 'all', 'seconds': 900, 'kind': 'exam',
            'end': 'submit'})['recordId']
    return rc.cache['v38-record']


def home_case(rc, lang, theme, size):
    make_user(rc)
    d = rc.dev(USER, lang, theme, size)
    p = []
    goto(d, '#/')
    until(d, "document.querySelector('.dash-hero')", 10)
    time.sleep(1.5)                                      # the guide comes once the page knows the state of the notifications
    r = js(d, "const h = document.querySelector('.dash-hero'); return {guide: !!document.getElementById('gd-card'), top: h ? h.getBoundingClientRect().top : null};")
    if r['guide']:
        p.append('the phone guide is on the page although it was dismissed')
    # the bar, the greeting and the study days (150 px high) stand above it
    if r['top'] is None or r['top'] > 350:
        p.append('the start tile begins at %s px' % r['top'])
    rc.rec('W-V38-HOME', 'home', 'first-screen', USER.split('@')[0], size, lang, theme, not p,
           '; '.join(p) or 'no guide, the start tile begins at %d px' % r['top'], d)


def long_case(rc, lang, theme, size, state):
    make_user(rc)
    rid = make_record(rc)
    d = rc.dev(USER, lang, theme, size)
    p = []

    def of(code):
        for name, sel in zip(('LIST', 'CARDS', 'DRAWN'), PARTS[state]):
            code = code.replace(name, sel)
        return code

    goto(d, '#/records')
    until(d, "document.querySelector('.page-records .page-head')", 10)
    time.sleep(0.5)
    r = d.js(of(OPEN_JS) % ('#/records/%d' % rid if state == 'record' else '#/records/wrong', COUNT))
    ms = r['ms']
    if r['n'] != COUNT:
        p.append('%d of %d cards' % (r['n'], COUNT))
    elif ms > BUDGET_MS:
        p.append('the list needed %d ms (at most %d)' % (ms, BUDGET_MS))
    if p:
        verdict(rc, 'W-V38-LONG', 'records', state, USER.split('@')[0], lang, theme, size, d, p, '')
        return
    if not js(d, of(CV_JS)):
        p.append('every card is laid out, also those far outside the screen (no content-visibility: auto)')

    def top():
        return js(d, of(TOP_JS) % (CARD - 1))

    def redraw(what):
        a = top()['top']
        d.js(of("window.__oldList = document.querySelector('LIST'); document.querySelector('.theme-btn').click(); 1"))
        if not until(d, of("document.querySelector('LIST') && document.querySelector('LIST') !== window.__oldList"), 8):
            p.append('the theme button did not redraw the page')
        time.sleep(0.8)
        b = top()['top']
        if abs(a - b) > MOVE_OK:
            p.append('a redraw (%s) moved the card by %d px' % (what, round(b - a)))

    # while most cards are still empty boxes: a redraw right after the jump
    d.js(of(EARLY_JS) % ("document.querySelectorAll('#rv-strip button')[%d].click()" % (CARD - 1) if state == 'record'
                         else of("document.querySelectorAll('CARDS')[%d].scrollIntoView({block: 'start'})" % (CARD - 1))))
    r = d.js("window.__early(%d)" % (CARD - 1))
    if abs(r['after'] - r['before']) > MOVE_OK:
        p.append('a redraw right after opening moved the card by %d px (%d cards were drawn)' % (round(r['after'] - r['before']), r['drawn']))
    if state == 'record':
        d.js("document.querySelectorAll('#rv-strip button')[%d].click(); 1" % (CARD + 1))
        time.sleep(0.3)
        settle(d)
        t = js(d, of(TOP_JS) % (CARD + 1))
        if abs(t['top'] - t['want']) > 2:
            p.append('the jump to card %d, near by, ended at %d px, not at %d' % (CARD + 2, round(t['top']), round(t['want'])))

    if not until(d, of("document.querySelectorAll('CARDS DRAWN').length === %d" % COUNT), 40):
        p.append('only %d cards are drawn in the end' % d.js(of("document.querySelectorAll('CARDS DRAWN').length")))
    if state == 'record':
        before = top()['want']
        d.js("document.querySelectorAll('#rv-strip button')[%d].click(); 1" % (CARD - 1))
        time.sleep(0.3)
        settle(d)
        t = top()
        # the top bar may slide away on the way: the card then stands where the bar still was, or at the top
        if not t['want'] - 2 <= t['top'] <= max(before, t['want']) + 2:
            p.append('the jump to card %d ended at %d px, not at %d' % (CARD, round(t['top']), round(t['want'])))
    d.js(of("document.querySelectorAll('CARDS')[%d].scrollIntoView({block: 'start'}); 1" % (CARD - 1)))
    time.sleep(0.8)
    redraw('strip folded' if state == 'record' else 'row folded')
    if state == 'notebook':
        # the row opened with its answer: it stays open over a redraw, and in its place
        opened = of("[...document.querySelectorAll('CARDS')[%d].querySelectorAll('.nb-row[aria-expanded=true], .nb-body .verdict')].length" % (CARD - 1))
        for sel in ('.nb-row', '.nb-show'):
            d.js(of("document.querySelectorAll('CARDS')[%d].querySelector('%s').click(); 1" % (CARD - 1, sel)))
            time.sleep(0.4)
        redraw('row open')
        if d.js(opened) != 2:
            p.append('the open row is folded, or without its answer, after a redraw')
    if state == 'record':
        d.js("(() => { const b = document.querySelector('.strip-toggle'); if (b.getAttribute('aria-expanded') !== 'true') b.click(); return 1 })()")
        time.sleep(0.4)
        d.js(of("document.querySelectorAll('CARDS')[%d].scrollIntoView({block: 'center'}); 1" % (CARD - 1)))
        time.sleep(0.8)
        redraw('strip open')
        # the control goes to the middle of the screen first: a page that scrolls on the way to the focus closes the tip
        d.js(BEFORE_TIP_JS % (CARD - 1))
        time.sleep(0.6)
        d.key('Tab', 'Tab', 9)
        time.sleep(0.5)
        tip = js(d, TIP_JS)
        if not tip or not tip['shown']:
            p.append('no tip on a greyed control of the card (%s)' % tip)
        elif not 0 <= tip['gap'] <= 16 or not tip['across'] or not tip['inside']:
            p.append('the tip is not beside its control: %s' % tip)
    if p:
        p.append('(%d cards in %d ms)' % (COUNT, ms))
    verdict(rc, 'W-V38-LONG', 'records', state, USER.split('@')[0], lang, theme, size, d, p,
            '%d cards in %d ms; the browser skips those outside the screen, jump, redraw and tip right' % (COUNT, ms))


def g_v38_lists(rc):
    try:
        cases(rc, 'W-V38-HOME', 'home', home_case, [PHONE], ok=phone)
        cases(rc, 'W-V38-LONG', 'records', long_case, [PHONE, DESKTOP], extra=['record', 'notebook'])
    finally:
        admin = rc.session('admin')
        if 'v38-bank' in rc.cache:
            admin.call('/api/banks/delete', {'id': rc.cache['v38-bank'], 'withRecords': True})
        if 'v38-user' in rc.cache:
            rc.drop_devices()
            admin.call('/api/users/delete', {'id': rc.cache['v38-user']})


GROUPS_V38_LISTS = [g_v38_lists]
