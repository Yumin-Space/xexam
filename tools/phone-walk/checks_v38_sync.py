# -*- coding: utf-8 -*-
"""v3.8 checks: one unfinished exam / practice per account. Two browsers (a phone and a computer) of one made-up user.

  W-V38-SY-1  study, quiz  what the phone started is on the computer's Home and on Exam & practice, with the device it was last used on;
                           Continue there opens the same question with the same answers, and the phone's open quiz is covered
  W-V38-SY-2  home         the phone finishes: the card on the computer's Home goes away by itself (the regular check, nothing is touched and
                           nothing is loaded again) and the result counts there
  W-V38-SY-3  quiz         the cover of the open quiz, "goes on on another device" and "finished": its words, buttons and layout at three
                           sizes, nothing behind it can be reached; "Continue here" brings the newest answers and covers the other device;
                           "See the result" opens the record
  W-V38-SY-4  quiz, study  Discard on one device: the other one's open quiz says so, and no card is left on either
  W-V38-SY-5  quiz, study  answers given without a network arrive later, next to those given on the other device meanwhile
  W-V38-SY-6  result       finished without a network: no card is left, the result is sent by itself, the other device says "finished", one record
  W-V38-SY-7  quiz         a timed exam goes on on the phone while the time runs out on the computer: the computer submits nothing, also when
                           its question to the server fails; the phone finishes, one record
  W-V38-SY-8  quiz         two windows of one browser: the first is covered with the words for a window, "Continue here" works both ways, and
                           a finish in one is told by the other
  W-V38-SY-9  quiz         Continue is pressed right after an answer on the other device: that last answer arrives, and the device in use is
                           never the one that is covered
  W-V38-SY-10 home, study  two unfinished sessions: two cards, nothing cut or sideways, and a new practice asks about both and ends both
  W-V38-SY-11 quiz, result the computer wakes up after the limit and the network is back only seconds later: its save is not repeated into the
                           exam that goes on on the phone, and "Save again" there ends nothing either

Every case starts with no unfinished session. News is waited for, never slept for: `learn` asks as the page does when the network is back,
only SY-2 waits for the regular check (20 s). The one user of this group is made for it and deleted at its end. Registered in
checks.py (GROUPS_V38); run alone with --only 'W-V38-SY-*'. Made-up data only; nothing prints a saved state.
"""
import json
import time
import urllib.request

import seed
from browser import find_chrome
from checks import SETUP, TICK_ALL_JS, TICK_ONE_JS, cat, fill, until
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases
from device import GUIDE_DISMISS_SCRIPT, IPHONE_UA, PRELUDE, WIDE_TEXT_CSS, WIDE_TEXT_SCRIPT, Device, EventCDP, wide_text_enabled

TINY, SMALL, PHONE, LAND, DESKTOP = (320, 640), (360, 740), (393, 852), (844, 390), (1280, 800)
USER = 'walk-sync@example.invalid'
N = 4                    # questions of a session
WAIT = 12.0              # seconds until something that needs a few requests must have happened (a busy CI machine)
POLL = 26.0              # the regular check comes every 20 s

HASH = 'location.hash'
COVER = "document.querySelector('.timeup-card')"
CARDS = "document.querySelectorAll('.home-resume:not(.home-unsent)').length"
PICKED = "[...document.querySelectorAll('.opt[aria-pressed=\"true\"] .bubble, .hs-item .chip[aria-pressed=\"true\"]')].map((e) => e.textContent).join('')"
FLAG = '[data-focus="q-flag"]'
# what this browser holds of the session: its key, the question, the number of answers and whether all of it was sent
LOCAL = """(() => { const k = Object.keys(localStorage).find((x) => /session\\.v1$/.test(x)); if (!k) return null; const s = JSON.parse(localStorage.getItem(k));
  return {key: s.key, idx: s.idx, answers: Object.keys(s.answers).length, sent: s.rev > 0 && !(s.dirty || []).length}; })()"""


# ------------------------------------------------------------------------------------------------ the user and the two browsers
class Window(Device):
    """A second window of the browser of `d`: the same storage and cookies, its own page."""

    def __init__(self, d, route):
        self.__dict__.update({k: v for k, v in d.__dict__.items() if k not in ('cdp', 'media', '_finger')})
        port = int(d.chrome.browser_url.split(':')[2].split('/')[0])
        t = d.cdp.call('Target.createTarget', url='about:blank', newWindow=True)['targetId']
        tab = next(x for x in json.load(urllib.request.urlopen('http://127.0.0.1:%d/json/list' % port, timeout=5)) if x['id'] == t)
        self.cdp = EventCDP(tab['webSocketDebuggerUrl'])
        for name in ('Page', 'Runtime', 'DOM', 'Network'):
            self.cdp.call(name + '.enable')
        for script in (PRELUDE, GUIDE_DISMISS_SCRIPT) + ((WIDE_TEXT_SCRIPT % json.dumps(WIDE_TEXT_CSS),) if wide_text_enabled() else ()):
            self.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=script)
        self.set_theme(d.theme)
        self.set_size(d.w, d.h)
        self.nav(route)

    def close(self):
        """Only this window."""
        if self.cdp:
            try:
                self.cdp.call('Page.close')
            except Exception:
                pass
            self.cdp.close()
            self.cdp = None


def account(rc):
    """The user of this group (made at the first call) as an API session that writes nothing about sessions."""
    if 'v38' not in rc.cache:
        admin = rc.session('admin')
        banks = [b['id'] for b in admin.call('/api/banks')['banks'] if b['name'].startswith('General knowledge')]
        admin.create_user(USER, banks=banks[:1])
        seed.Session(rc.walk.base).sign_in(USER, seed.INITIAL)            # the first sign-in sets the demo password
        rc.cache['v38'] = {'found': [], 'api': seed.Session(rc.walk.base).sign_in(USER, seed.DEMO_PASSWORD, device='walk'), 'devs': {}}
    return rc.cache['v38']


def browser(rc, name, lang, theme, size):
    """The browser called `name` ('phone' / 'computer'): signed in by itself, with a device cookie of its own."""
    devs = account(rc)['devs']
    d = devs.get(name)
    if d is None:
        ua, seed.SEED_UA = seed.SEED_UA, IPHONE_UA if name == 'phone' else seed.SEED_UA
        try:
            s = seed.Session(rc.walk.base).sign_in(USER, seed.DEMO_PASSWORD, device=name)
        finally:
            seed.SEED_UA = ua
        d = Device(rc.walk.chrome or find_chrome(), rc.walk.base, None, lang=lang, theme=theme, width=size[0], height=size[1])
        devs[name] = d
        for k, v in s.cookie.items():
            d.cdp.call('Network.setCookie', name=k, value=v, url=rc.walk.base + '/', httpOnly=True, sameSite='Strict')
        d.nav(SETUP)
        d.save_settings()
    if d.lang != lang:
        d.lang = lang
        d.save_settings()
    if (d.w, d.h) != tuple(size):
        d.set_size(*size)
    if d.theme != theme:
        d.set_theme(theme)
        d.save_settings()
    offline(d, False)
    return d


def pair(rc, lang, theme, size):
    """The phone (`size`), the computer and the list of what is wrong; both on Exam & practice with nothing unfinished anywhere."""
    a, b = browser(rc, 'phone', lang, theme, size), browser(rc, 'computer', lang, theme, DESKTOP)
    api = account(rc)['api']
    for d in (a, b):
        d.cdp.call('Page.navigate', url=rc.walk.base + '/api/info')       # an open quiz stores itself as it is left
    for d in (a, b):
        until(d, "location.pathname === '/api/info' && document.readyState === 'complete'", WAIT)
        d.js("Object.keys(localStorage).filter((k) => /(session|sync|unsent)\\.v1$/.test(k)).forEach((k) => localStorage.removeItem(k)); 1")
    for s in saved(rc):
        api.call('/api/study/saved/discard', {'key': s['key']})
    for d in (a, b):
        page(d, SETUP, "document.querySelector('.home-picklist input[type=checkbox]')")
        know(d)
        if d.js(CARDS):
            raise RuntimeError('an unfinished session is left from before')
    # the list of what is wrong; `case` reports it also when the case cannot go on
    p = account(rc)['found'] = []
    return a, b, p


def case(fn):
    def run(rc, *a):
        account(rc)['found'] = []
        try:
            return fn(rc, *a)
        except TimeoutError:
            raise
        except Exception as e:
            raise RuntimeError('; '.join(account(rc)['found'] + [str(e)])) from e
    return run


def tidy(rc):
    """The browsers are closed and the user is gone (also after a failed case)."""
    for d in rc.cache.pop('v38', {'devs': {}})['devs'].values():
        try:
            d.close()
        except Exception:
            pass
    admin = rc.session('admin')
    for u in admin.call('/api/users')['users']:
        if u['username'] == USER:
            admin.call('/api/users/delete', {'id': u['id']})


# ------------------------------------------------------------------------------------------------ what a person does
def page(d, route, ready):
    """Loads a page of the app and waits until it is there."""
    d.nav(route, 0.3)
    if not until(d, ready, 20.0):
        raise RuntimeError('%s did not open' % route)


def know(d):
    """Reads the questions once, so that `answer` needs no network from here on (until the page is loaded again)."""
    d.js("(async () => { window.__bank = window.__bank || (await (await fetch('/api/bank')).json()).questions; return 1 })()")


def press(d, sel, idx=0, then=None, seconds=WAIT):
    """Presses a control once it can be pressed; `then`: waits until this is true."""
    if not until(d, "(() => { const e = document.querySelectorAll(%s)[%d]; return e && !e.disabled && e.getClientRects().length })()" % (json.dumps(sel), idx), seconds):
        raise RuntimeError('no control %s' % sel)
    d.js("(() => { document.querySelectorAll(%s)[%d].click(); return 1 })()" % (json.dumps(sel), idx))
    if then and not until(d, then, seconds, 0.1):
        raise RuntimeError('%s: %s did not happen' % (sel, then[:90]))


def begin(d, kind='practice', minutes=None):
    """Starts a session of N questions in file order from Exam & practice."""
    d.js(TICK_ONE_JS if kind == 'exam' else TICK_ALL_JS)
    if not until(d, "document.querySelector('.home-go-btns .btn.big:not([disabled]):not([aria-disabled=true])')", WAIT):
        raise RuntimeError('nothing can be started')
    d.js("""(() => { const put = (i, v) => { i.value = v; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})) };
      put(document.getElementById('home-count'), '%d'); %s return 1 })()""" % (N, "put(document.querySelector('.home-limit-field'), '%d');" % minutes if minutes else ''))
    d.js("window.__start('%s')" % kind)
    if not until(d, HASH + " === '#/quiz' && document.querySelector('.stem')", WAIT):
        raise RuntimeError('the %s did not start' % kind)


def answer(d, bad=False):
    """Answers the question on the screen; returns the letters picked."""
    d.js('window.__answer(%s)' % ('true' if bad else 'false'))
    until(d, PICKED, 5.0, 0.1)
    return d.js(PICKED)


def given(d, bad=False):
    """Answers the question on the screen; returns the answer as this browser stores it."""
    answer(d, bad)
    return d.js("(() => { const k = Object.keys(localStorage).find((x) => /session\\.v1$/.test(x)), s = JSON.parse(localStorage.getItem(k)); return s.answers[s.ids[s.idx]] })()")


def forward(d):
    """The next question."""
    at = d.js(LOCAL)['idx']
    press(d, '[data-act="next"]', then='(%s || {}).idx === %d' % (LOCAL, at + 1))


def finish(d, then="location.hash.startsWith('#/result')"):
    press(d, '.qsubmit' if d.rect('.qsubmit', scroll=False) else '[data-focus="rail-submit"]', then="document.querySelector('dialog[open] .btn.primary')")
    press(d, 'dialog[open] .btn.primary', then=then, seconds=20.0)


def leave(d):
    press(d, '.qexit', then="location.hash !== '#/quiz' && !document.querySelector('.qexit')")


def resume(d):
    press(d, '.home-resume .btn.primary', then=HASH + " === '#/quiz' && document.querySelector('.stem')")


def discard(d):
    press(d, '.home-resume .btn.quiet', then="document.querySelector('dialog[open] .btn.danger')")
    press(d, 'dialog[open] .btn.danger', then='!' + CARDS)


def offline(d, on):
    d.cdp.call('Network.emulateNetworkConditions', offline=on, latency=0, downloadThroughput=-1, uploadThroughput=-1)


# ------------------------------------------------------------------------------------------------ what is waited for
def saved(rc):
    """The unfinished sessions of the account, as the server has them."""
    return account(rc)['api'].call('/api/study/saved')['sessions']


def records(rc):
    return account(rc)['api'].call('/api/records')['records']


def wait_for(fn, seconds=WAIT):
    """The first true value of `fn` (asked again and again), else its last one."""
    end = time.time() + seconds
    while True:
        got = fn()
        if got or time.time() > end:
            return got
        time.sleep(0.25)


def on_server(rc, answers, seconds=WAIT):
    """The one unfinished session has reached the server with so many answers."""
    return wait_for(lambda: [len(s['state']['answers']) for s in saved(rc)] == [answers], seconds)


def learn(d, expr, seconds=WAIT):
    """The page asks for news as it does when the network is back, until `expr` is true. Nothing is loaded again."""
    end = time.time() + seconds
    while time.time() < end:
        d.js("window.dispatchEvent(new Event('online')); 1")
        if until(d, expr, 2.0, 0.1):
            return True
    return False


def words(d):
    """Title and text of the cover ('' = the quiz is not covered)."""
    return d.js("(() => { const c = %s; return c ? [...c.querySelectorAll('h2, p')].map((e) => e.textContent).join(' / ') : '' })()" % COVER)


def says(lang, kind, title=None):
    return '%s / %s' % (cat(lang, 'quiz.away.%s.title' % (title or kind)), cat(lang, 'quiz.away.%s.body' % kind))


def covered(d, lang, kind, p, what, title=None, seconds=WAIT):
    want = says(lang, kind, title)
    if not learn(d, "%s && (%s).textContent === %s" % (COVER, "document.getElementById('timeup-title')", json.dumps(cat(lang, 'quiz.away.%s.title' % (title or kind)))), seconds) \
            or words(d) != want:
        p.append('%s: the cover says "%s", expected "%s"' % (what, words(d), want))
        return False
    return True


COVER_JS = """
const c = document.querySelector('.timeup-card'); if (!c) return null; const cb = box(c), btns = [...c.querySelectorAll('button')].filter(vis), bad = [];
if (!inView(cb)) bad.push('the card leaves the screen');
for (const e of c.querySelectorAll('h2, p, button')) { const b = box(e);
  if (b.l < cb.l - 0.5 || b.r > cb.r + 0.5 || b.t < cb.t - 0.5 || b.b > cb.b + 0.5) bad.push(nm(e) + ' leaves the card');
  if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) bad.push('"' + e.textContent + '" is cut'); }
bad.push(...overlaps([...c.querySelectorAll('h2, p, button')].filter(vis)));
for (const e of btns) if (box(e).h < 43.5) bad.push('"' + e.textContent + '" is ' + box(e).h.toFixed(0) + ' px high');
const cover = c.closest('.timeup'), root = cover.parentElement;
if ([...root.children].some((e) => e !== cover && !e.inert)) bad.push('the quiz behind it can be reached');
if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('sideways scroll');
if (document.activeElement.id !== 'timeup-title') bad.push('its title has no focus');
return {bad, buttons: btns.map((e) => e.textContent), timer: document.getElementById('timer').textContent};"""


def cover_looks(rc, d, lang, sizes, p, what, buttons):
    """The layout of the cover on the screen at every size; the clock behind it stands still."""
    back = (d.w, d.h)
    clock = js(d, COVER_JS)['timer']
    for size in sizes:
        d.set_size(*size)
        d.shot('%s/W-V38-SY-cover-%s-%s-%dx%d.png' % (rc.out, what.replace(',', '').replace(' ', '-'), lang, size[0], size[1]))
        r = js(d, COVER_JS)
        if r['bad'] or r['buttons'] != [cat(lang, 'quiz.away.' + b) for b in buttons] or r['timer'] != clock:
            p.append('%s at %dx%d: %s, buttons %s, clock %s then %s' % (what, size[0], size[1], ', '.join(r['bad']) or 'layout fine', r['buttons'], clock, r['timer']))
    if (d.w, d.h) != back:
        d.set_size(*back)


def done(rc, cid, where, state, lang, theme, size, d, p, text, *others):
    """One entry; when it failed also a picture of the other browser."""
    if p:
        for i, o in enumerate(others):
            try:
                o.shot('%s/%s-%s-other%d.png' % (rc.out, cid, lang, i + 1))
            except Exception:
                pass
    verdict(rc, cid, where, state, 'sync', lang, theme, size, d, p, text)


# ------------------------------------------------------------------------------------------------ W-V38-SY-1
def go_on_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    page(b, '#/', "document.querySelector('.dash-board')")
    b.js('window.__same = 1')
    begin(a)
    answer(a)
    forward(a)
    second = answer(a, True)
    if not on_server(rc, 2):
        p.append('two answers did not reach the server')
    if not learn(b, CARDS + ' === 1'):
        p.append('no card on the Home of the computer')
    else:
        text = b.js("document.querySelector('.home-resume').innerText")
        line = b.js("(document.querySelector('.home-resume .rs-last') || {textContent: ''}).textContent")
        if cat(lang, 'home.resume.titlePractice') not in text or 'iPhone' not in line:
            p.append('the card says "%s"' % text.replace('\n', ' | ')[:160])
    b.js("location.hash = '%s'; 1" % SETUP)
    if not until(b, "document.querySelector('.home-picklist') && %s === 1" % CARDS, WAIT):
        p.append('no card on Exam & practice of the computer')
    else:
        resume(b)
        got = [(b.js(LOCAL) or {}).get(k) for k in ('key', 'idx', 'answers')], b.js(PICKED)
        want = [(a.js(LOCAL) or {}).get(k) for k in ('key', 'idx', 'answers')], second
        if got[0][1:] != [1, 2] or got != want:
            p.append('continued at question %s with %s answers and "%s" picked, the phone had %s, %s, "%s"' % (got[0][1], got[0][2], got[1], want[0][1], want[0][2], second))
        if covered(a, lang, 'moved', p, 'the phone'):
            time.sleep(0.2)
    if b.js('window.__same') != 1:
        p.append('the computer loaded the page again')
    done(rc, 'W-V38-SY-1', 'quiz', 'continue', lang, theme, size, b, p, 'the card with the phone in its last line, the same question and answers after Continue, the phone covered', a)


# ------------------------------------------------------------------------------------------------ W-V38-SY-2
def gone_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    n = len(records(rc))
    begin(a, 'exam')
    answer(a)
    page(b, '#/', "document.querySelector('.dash-board') && %s === 1" % CARDS)
    b.js('window.__same = 1')
    finish(a)
    t0 = time.time()
    if not until(b, '!' + CARDS, POLL):
        p.append('%d s after the finish the card is still on the computer' % POLL)
    took = time.time() - t0
    if len(records(rc)) != n + 1 or saved(rc):
        p.append('%d new records, %d unfinished sessions' % (len(records(rc)) - n, len(saved(rc))))
    if b.js('window.__same') != 1:
        p.append('the computer loaded the page again')
    b.js("location.hash = '#/records'; 1")
    if not until(b, "document.querySelectorAll('a[href^=\"#/records/\"], [data-record]').length >= %d" % (n + 1), WAIT):
        p.append('the new record is not on the study records of the computer')
    done(rc, 'W-V38-SY-2', 'home', 'finished-elsewhere', lang, theme, size, b, p, 'the card went away by itself after %.0f s, the record is there' % took, a)


# ------------------------------------------------------------------------------------------------ W-V38-SY-3
def cover_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    begin(b, 'exam')
    answer(b)
    on_server(rc, 1)
    if not learn(a, CARDS + ' === 1'):
        raise RuntimeError('no card on the phone')
    resume(a)
    covered(b, lang, 'moved', p, 'the computer')
    cover_looks(rc, b, lang, [DESKTOP], p, 'the computer', ['here', 'back'])
    forward(a)
    second = answer(a, True)
    on_server(rc, 2)
    press(b, '.timeup-acts .btn', 0, then='!' + COVER)
    # the page may show the older answer for a moment, until the newest state is here
    if not until(b, "%s === %s && (%s || {}).answers === 2" % (PICKED, json.dumps(second), LOCAL), WAIT):
        p.append('Continue here: "%s" picked at %s, expected "%s" at question 2' % (b.js(PICKED), {k: v for k, v in (b.js(LOCAL) or {}).items() if k != 'key'}, second))
    if covered(a, lang, 'moved', p, 'the phone'):
        cover_looks(rc, a, lang, [TINY, size], p, 'the phone', ['here', 'back'])
    if b.js(COVER + ' !== null'):
        p.append('the computer is covered again: "%s"' % words(b))
    finish(b)
    if covered(a, lang, 'finished', p, 'the phone, finished'):
        cover_looks(rc, a, lang, [LAND, size], p, 'the phone, finished', ['result', 'back'])
        press(a, '.timeup-acts .btn', 0, then="document.querySelector('.page-rec, .rv')")
        if a.js(HASH) != '#/records/%d' % records(rc)[0]['id']:
            p.append('See the result opened %s' % a.js(HASH))
    done(rc, 'W-V38-SY-3', 'quiz', 'cover', lang, theme, size, a, p, 'moved and finished say so at four sizes, Continue here has the newest answer and covers the other device', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-4
def discard_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    begin(a)
    answer(a)
    on_server(rc, 1)
    if not learn(b, CARDS + ' === 1'):
        raise RuntimeError('no card on the computer')
    discard(b)
    if covered(a, lang, 'discarded', p, 'the phone'):
        cover_looks(rc, a, lang, [TINY, size], p, 'the phone, discarded', ['back'])
        press(a, '.timeup-acts .btn', 0, then=HASH + " === '#/study' && document.querySelector('.home-picklist')")
    for d, name in ((a, 'phone'), (b, 'computer')):
        d.js("window.dispatchEvent(new Event('online')); 1")
    if not wait_for(lambda: not saved(rc)):
        p.append('the server still lists it')
    # a session that is given up must not come back: another change of pages on both
    for d, name in ((a, 'phone'), (b, 'computer')):
        page(d, '#/', "document.querySelector('.dash-board')")
        if d.js(CARDS):
            p.append('a card on the Home of the %s' % name)
    if saved(rc) or a.js(LOCAL) or b.js(LOCAL):
        p.append('a copy is left')
    done(rc, 'W-V38-SY-4', 'quiz', 'discarded', lang, theme, size, a, p, 'the open quiz says so, no card and no copy is left', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-5
def offline_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    begin(a)
    first = given(a)
    on_server(rc, 1)
    offline(a, True)
    forward(a)
    second = given(a, True)
    leave(a)
    if not until(a, CARDS + ' === 1', WAIT):
        p.append('without a network the phone has no card')
    # meanwhile the computer goes on at the first question and answers the third
    if not learn(b, CARDS + ' === 1'):
        raise RuntimeError('no card on the computer')
    resume(b)
    forward(b)
    forward(b)
    third = given(b, True)
    on_server(rc, 2)
    offline(a, False)
    a.js("window.dispatchEvent(new Event('online')); 1")
    if not on_server(rc, 3):
        p.append('the server has %s answers, expected 3' % [len(s['state']['answers']) for s in saved(rc)])
    else:
        st = saved(rc)[0]['state']
        wrong = [i + 1 for i, (q, given) in enumerate(zip(st['ids'], (first, second, third))) if st['answers'].get(q) != given]
        if wrong:
            p.append('the server has another answer than the one given to question(s) %s' % wrong)
    # both devices have all three as well
    page(b, SETUP, "document.querySelector('.home-resume')")
    for d, name in ((a, 'phone'), (b, 'computer')):
        if not learn(d, "(%s || {}).answers === 3" % LOCAL):
            p.append('the %s has %s answers' % (name, (d.js(LOCAL) or {}).get('answers')))
    done(rc, 'W-V38-SY-5', 'study', 'offline-answers', lang, theme, size, a, p, 'three answers of two devices together on the server and on both', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-6
def offline_finish_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    n = len(records(rc))
    begin(b)
    answer(b)
    on_server(rc, 1)
    if not learn(a, CARDS + ' === 1'):
        raise RuntimeError('no card on the phone')
    resume(a)
    covered(b, lang, 'moved', p, 'the computer')
    offline(a, True)
    forward(a)
    answer(a)
    finish(a)
    if not until(a, "document.querySelector('.res-unsaved .btn')", WAIT):
        p.append('the result page does not say that the result is not saved yet')
    a.js("location.hash = '%s'; 1" % SETUP)
    until(a, "document.querySelector('.home-picklist')", WAIT)
    time.sleep(0.5)
    if a.js(CARDS):
        p.append('finished, and the phone still shows an unfinished practice')
    if len(records(rc)) != n:
        p.append('a record without a network')
    offline(a, False)
    a.js("window.dispatchEvent(new Event('online')); 1")
    if not wait_for(lambda: len(records(rc)) == n + 1):
        p.append('the result was not sent by itself')
    covered(b, lang, 'finished', p, 'the computer')
    if len(records(rc)) != n + 1 or saved(rc) or a.js(CARDS):
        p.append('%d new records, %d unfinished sessions, %d cards on the phone' % (len(records(rc)) - n, len(saved(rc)), a.js(CARDS)))
    done(rc, 'W-V38-SY-6', 'result', 'offline-finish', lang, theme, size, a, p, 'no card on the phone, the result sent by itself, the computer says finished', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-7
NO_LIST_JS = """(() => { const of = window.fetch; window.__calls = [];
  window.fetch = (u, o) => { const s = String((u && u.url) || u), post = !!o && o.method === 'POST';
    if (post && /\\/api\\/attempt/.test(s)) { window.__calls.push('attempt'); if (window.__noNet) { setTimeout(() => { window.__noNet = 0 }, 100); return Promise.reject(new TypeError('walk: no network')); } }
    if (window.__noNet) return Promise.reject(new TypeError('walk: no network'));
    if (!post && /\\/api\\/study\\/saved/.test(s) && window.__noList) { window.__calls.push('refused'); return Promise.reject(new TypeError('walk: no network')); }
    return of(u, o); }; return 1 })()"""


def time_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    n = len(records(rc))
    b.js(NO_LIST_JS)
    begin(b, 'exam', 30)
    answer(b)
    on_server(rc, 1)
    if not learn(a, CARDS + ' === 1'):
        raise RuntimeError('no card on the phone')
    # from here on the computer cannot ask how the exam stands, only write: it must not have learned that it moved
    b.js('window.__noList = 1')
    resume(a)
    forward(a)
    answer(a)
    on_server(rc, 2)
    if b.js('%s !== null' % COVER):
        p.append('the computer was covered before its time ran out')
    forward(b)
    answer(b, True)                                  # an answer that waits while the time runs out
    b.js('window.__skew = 31 * 60 * 1000; 1')
    if not until(b, "%s || location.hash !== '#/quiz'" % COVER, WAIT):
        p.append('the time ran out on the computer and nothing happened')
    until(b, "(document.getElementById('timeup-title') || {}).textContent === %s" % json.dumps(cat(lang, 'quiz.away.moved.title')), WAIT)
    if words(b) != says(lang, 'moved'):
        p.append('the computer shows "%s" at %s' % (words(b), b.js(HASH)))
    b.js('window.__noList = 0; window.__skew = 0; 1')
    calls = b.js('window.__calls')
    if 'attempt' in calls or 'refused' not in calls or len(records(rc)) != n:
        p.append('requests of the computer %s, %d new records' % (calls, len(records(rc)) - n))
    # the phone takes in the late answer and goes on with its own clock
    a.js("window.dispatchEvent(new Event('online')); 1")
    time.sleep(0.5)
    left = [int(x) for x in a.js("document.getElementById('timer').textContent").split(':')]
    if a.js(COVER + ' !== null') and words(a) != says(lang, 'moved') or len(left) != 2 or left[0] < 28:
        p.append('the phone: %s left, cover "%s"' % (a.js("document.getElementById('timer').textContent"), words(a)))
    if a.js(COVER + ' !== null'):
        press(a, '.timeup-acts .btn', 0, then='!' + COVER)
    finish(a)
    if len(records(rc)) != n + 1:
        p.append('%d new records after the phone finished' % (len(records(rc)) - n))
    covered(b, lang, 'finished', p, 'the computer')
    done(rc, 'W-V38-SY-7', 'quiz', 'timed', lang, theme, size, a, p, 'the idle computer submitted nothing, %d:%02d were left on the phone, one record' % tuple(left[-2:]), b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-8
def windows_case(rc, lang, theme, size):
    _, b, p = pair(rc, lang, theme, size)
    w = None
    try:
        begin(b)
        answer(b)
        w = Window(b, SETUP)
        if not until(w, CARDS + ' === 1', WAIT):
            raise RuntimeError('no card in the second window')
        resume(w)
        covered(b, lang, 'window', p, 'the first window')
        cover_looks(rc, b, lang, [DESKTOP], p, 'the first window', ['here', 'back'])
        forward(w)
        second = answer(w, True)
        press(b, '.timeup-acts .btn', 0, then='!' + COVER)
        if b.js(PICKED) != second or b.js(LOCAL)['answers'] != 2:
            p.append('Continue here: "%s" picked, expected "%s"' % (b.js(PICKED), second))
        # (the second window was opened a moment ago: as long as that counts as coming back to it, it just follows)
        for _ in range(8):
            press(b, FLAG)
            if until(w, COVER, 1.5):
                break
        covered(w, lang, 'window', p, 'the second window')
        press(w, '.timeup-acts .btn', 0, then='!' + COVER)
        finish(w)
        covered(b, lang, 'finished', p, 'the first window', 'finishedWindow')
        if b.js(LOCAL) or not wait_for(lambda: not saved(rc)):
            p.append('a copy is left')
        done(rc, 'W-V38-SY-8', 'quiz', 'two-windows', lang, theme, DESKTOP, b, p, 'covered with the words for a window, both ways; the finish is told', *([w] if p else []))
    finally:
        if w is not None:
            w.close()


# ------------------------------------------------------------------------------------------------ W-V38-SY-9
def late_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    begin(b)
    answer(b)
    on_server(rc, 1)
    if not learn(a, CARDS + ' === 1'):
        raise RuntimeError('no card on the phone')
    forward(b)
    second = answer(b, True)
    if b.js(LOCAL)['sent']:
        p.append('the last answer was sent at once, so the check proves nothing')
    resume(a)
    end = time.time() + 20
    while time.time() < end and not p:
        if a.js(COVER + ' !== null'):
            p.append('the phone, which is in use, is covered: "%s"' % words(a))
        elif b.js(COVER + ' !== null') and (a.js(LOCAL) or {}).get('answers') == 2:
            break
        time.sleep(0.25)
    if not p and (words(b) != says(lang, 'moved') or (a.js(LOCAL) or {}).get('answers') != 2):
        p.append('the computer says "%s", the phone has %s answers' % (words(b), (a.js(LOCAL) or {}).get('answers')))
    if not p and not until(a, "%s === %s" % (PICKED, json.dumps(second)), 3.0):
        p.append('the phone shows "%s", the last answer was "%s"' % (a.js(PICKED), second))
    done(rc, 'W-V38-SY-9', 'quiz', 'late-answer', lang, theme, size, a, p, 'the late answer arrived on the phone, the computer is covered', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-10
CARDS_JS = """
const cards = [...document.querySelectorAll('.home-resume')].filter(vis), bad = overlaps(cards);
for (const c of cards) { const cb = box(c), kids = [...c.querySelectorAll('h2, p, button')].filter(vis);
  if (cb.l < -0.5 || cb.r > innerWidth + 0.5) bad.push('a card leaves the screen');
  bad.push(...overlaps(kids));
  for (const e of kids) { const b = box(e);
    if (b.l < cb.l || b.r > cb.r + 0.5 || b.b > cb.b + 0.5 || e.scrollWidth > e.clientWidth + 1) bad.push('"' + e.textContent + '" is cut or leaves its card');
    if (e.tagName === 'BUTTON' && innerWidth < 700 && b.h < 43.5) bad.push('"' + e.textContent + '" is ' + b.h.toFixed(0) + ' px high'); } }
if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('sideways scroll');
return {n: cards.length, last: cards.map((c) => (c.querySelector('.rs-last') || {textContent: ''}).textContent), bad};"""


def two_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    offline(a, True)
    begin(a)
    answer(a)
    leave(a)
    begin(b, 'exam')
    answer(b)
    leave(b)
    wait_for(lambda: len(saved(rc)) == 1)
    offline(a, False)
    if not learn(a, CARDS + ' === 2') or not learn(b, CARDS + ' === 2'):
        p.append('%d cards on the phone, %d on the computer' % (a.js(CARDS), b.js(CARDS)))
    for route, ready, sizes in ((SETUP, "document.querySelector('.home-picklist')", [SMALL, size, LAND]), ('#/', "document.querySelector('.dash-board')", [TINY, size, LAND])):
        page(a, route, ready + ' && ' + CARDS)
        for s in sizes:
            a.set_size(*s)
            r = js(a, CARDS_JS)
            if r['bad'] or r['n'] != 2 or sum(1 for x in r['last'] if x) != 1:
                p.append('%s at %dx%d: %d cards, last lines %s, %s' % (route, s[0], s[1], r['n'], r['last'], ', '.join(r['bad'])))
        a.set_size(*size)
    page(b, SETUP, "document.querySelector('.home-picklist') && " + CARDS)
    b.js(TICK_ALL_JS)
    until(b, "document.querySelector('.home-go-btns .btn.big:not(.primary):not([disabled])')", WAIT)
    press(b, '.home-go-practice', then="document.querySelector('dialog[open] .btn.danger')")
    text = b.js("document.querySelector('dialog[open]').innerText")
    if fill(cat(lang, 'quiz.overwrite.manyTitle'), n=2) not in text:
        p.append('the question before a new practice says "%s"' % text.replace('\n', ' | ')[:120])
    press(b, 'dialog[open] .btn.danger', then=HASH + " === '#/quiz' && document.querySelector('.stem')")
    key = b.js(LOCAL)['key']
    if not wait_for(lambda: [s['key'] for s in saved(rc)] == [key]):
        p.append('%d unfinished sessions on the server after the new start' % len(saved(rc)))
    if not learn(a, CARDS + ' === 1'):
        p.append('%d cards on the phone after the new start' % a.js(CARDS))
    done(rc, 'W-V38-SY-10', 'study', 'two-sessions', lang, theme, size, a, p, 'two cards on both pages at three sizes; the new practice named both and ended both', b)


# ------------------------------------------------------------------------------------------------ W-V38-SY-11
def wake_case(rc, lang, theme, size):
    a, b, p = pair(rc, lang, theme, size)
    n = len(records(rc))
    b.js(NO_LIST_JS)
    begin(b, 'exam', 30)
    answer(b)
    on_server(rc, 1)
    if not learn(a, CARDS + ' === 1'):
        raise RuntimeError('no card on the phone')
    b.js('window.__noNet = 1')                       # until the computer has tried to save once
    resume(a)
    forward(a)
    answer(a)
    on_server(rc, 2)
    b.js('window.__skew = 31 * 60 * 1000; 1')
    if not until(b, "document.querySelector('.res-unsaved .btn')", 20.0):
        raise RuntimeError('the time ran out without a network and the computer is at %s' % b.js(HASH))
    if a.js(COVER + ' !== null') or len(records(rc)) != n or len(saved(rc)) != 1:
        p.append('%d new records, %d unfinished sessions, the phone says "%s"' % (len(records(rc)) - n, len(saved(rc)), words(a)))
    b.js('window.__calls = []; window.__skew = 0; 1')
    press(b, '.res-unsaved .btn', then=HASH + " === '#/study' && %s === 1" % CARDS)
    time.sleep(0.5)
    if b.js('window.__calls').count('attempt') or len(records(rc)) != n or len(saved(rc)) != 1:
        p.append('after Save again: %d new records, %d unfinished sessions' % (len(records(rc)) - n, len(saved(rc))))
    finish(a)
    if len(records(rc)) != n + 1:
        p.append('%d new records after the phone finished' % (len(records(rc)) - n))
    if not learn(b, '!' + CARDS):
        p.append('the card stays on the computer')
    done(rc, 'W-V38-SY-11', 'quiz', 'late-network', lang, theme, size, a, p, 'nothing the computer did ended the exam of the phone, one record', b)


# ------------------------------------------------------------------------------------------------ registration
def g_v38_sync(rc):
    if not any(rc.want('W-V38-SY-%d' % i) for i in range(1, 12)):
        return
    rc.drop_devices()
    try:
        cases(rc, 'W-V38-SY-1', 'quiz', case(go_on_case), [PHONE])
        cases(rc, 'W-V38-SY-2', 'home', case(gone_case), [PHONE])
        cases(rc, 'W-V38-SY-3', 'quiz', case(cover_case), [PHONE])
        cases(rc, 'W-V38-SY-4', 'quiz', case(discard_case), [PHONE])
        cases(rc, 'W-V38-SY-5', 'study', case(offline_case), [PHONE])
        cases(rc, 'W-V38-SY-6', 'result', case(offline_finish_case), [PHONE])
        cases(rc, 'W-V38-SY-7', 'quiz', case(time_case), [PHONE])
        cases(rc, 'W-V38-SY-8', 'quiz', case(windows_case), [PHONE])
        cases(rc, 'W-V38-SY-9', 'quiz', case(late_case), [PHONE])
        cases(rc, 'W-V38-SY-10', 'study', case(two_case), [PHONE])
        cases(rc, 'W-V38-SY-11', 'quiz', case(wake_case), [PHONE])
    finally:
        tidy(rc)


GROUPS_V38 = [g_v38_sync]
