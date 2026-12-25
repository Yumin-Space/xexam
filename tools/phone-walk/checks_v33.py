"""v3.3 checks: app-like back / swipe in the installed app (design: nav-design.md section 10).

The walk cannot see a real installed app, so the page is told which platform it runs on: d.set_nav_mode(mode) sets the
walk-only global __XEXAM_NAV_FORCE__ before the page script runs (device.py) and the user agent follows. Back is Esc (Android
close request), Alt+Left / Meta+[ / the mouse's back button (desktop) or a touch drag from the left edge (iPhone).

  W-V33-MODE  records   data-nav-mode / html.installed: app-ios | app-android | app-desktop when forced, tab when not
  W-V33-H1    records   per app mode a tour (records, user's records, viewer, ...): browser history entry count, current index
                        and history.state never change; on-screen Back controls return to the parent
  W-V33-SW    records   iOS: edge drag to 70 % on each of the seven drill-downs lands on the parent (same page, same scroll, no
                        transform left), a 20 % drag springs back; during a page drag the parent's copy is underneath and the
                        top bar stays where it is
  W-V33-NS    records   iOS: the same drag on every other screen (and with the menu or a delete dialog open, and from the right
                        edge) moves nothing, not even while the finger is down
  W-V33-TAP   records   iOS: a tap into a record / Wrong answers and the on-screen Back slide like the swipe (layers come and go,
                        nothing left behind); the memory view too; with reduced motion nothing slides
  W-V33-AB    records   Android: Esc order record -> list -> Home, menu closes first, quiz leaves to Exam & practice with the
                        toast, cold start on a user's record steps userRecord -> userRecords -> users -> Home
  W-V33-DT    records   desktop (Windows and Mac agent): Alt+Left / Meta+[ / mouse back = one level, Alt+Left in a text field
                        does not navigate, key repeat ignored, forward input and Esc on a bare page do nothing
  W-V33-FT    records   iOS and Android: a foreign history entry (pushState) does not change route or DOM after history.back()
  W-V33-CSS   records   installed: overscroll-behavior none, buttons without callout / selection, question text selectable;
                        browser tab: today's values
  W-V33-BK    records   iOS, every language: the on-screen Back controls of the drill-downs are visible, at least 44 px high,
                        inside the screen
  W-V33-DLG   records   iOS and Android: a notification tap (the worker's xexam.open message) with a dialog open closes it and
                        opens the page
  W-V33-ESC   ai-settings  browser tab and desktop app, 390 px: Esc at the viewer's chat level goes back to the chat list, the
                        sheet stays open
  W-V33-SCR   users     browser tab and iOS: back from a user's records restores the users list's scroll (users fetch delayed)
                        and focuses that user's records icon; the viewer's list scroll survives a chat and back
  W-V33-FOC   records   browser tab and iOS: drill-in focuses the page heading; Back (and the iOS swipe) focuses the record's row
                        link, back from Wrong answers its button
  W-V33-TB    quiz      browser tab (owner decision 3): back after Save and exit and back from a failed-save result never open
                        the quiz again, and the first Back after Save and exit (quiz from Exam & practice) or after a retake
                        started on the result page leaves that page (no dead press); an open dialog does not survive a page change
  W-V33-MEM   ai        iOS phone: the memory view swipes back to the chat with the AI page's touch guard active

Registered in checks.py (GROUPS_V33); run alone with --only 'W-V33-*' (the CI shard nav-installed). Each case keeps its own sizes
under --full too (case_sizes); --widths replaces them. Made-up seed data only.
"""
import time

from checks import CHECKS_JS, CLEAR_SESSION, FINISH_JS, LANGS, SETUP, TICK_ALL_JS, TICK_ONE_JS, goto, set_count, start_quiz, until
from checks_v13 import verdict
from checks_v22 import js

PHONE = (390, 844)
SMALL = (320, 568)
TABLET = (768, 1024)
LAND = (1024, 768)
DESKTOP = (1280, 800)
IOS_SIZES = [PHONE, SMALL, TABLET, LAND]
DRAG = 0.7          # share of the width an edge drag reaches before the finger lifts (commits)
SHORT = 0.2         # a drag that must spring back
EDGE_X = 4          # the finger starts this close to the screen edge

STATE_JS = """
const on = document.querySelector('.ptb-pager .ptb-pg.on');
const m = document.querySelector('.main');
return {hash: location.hash, page: on ? on.textContent.trim() : '', y: Math.round(scrollY), dlg: document.querySelectorAll('dialog[open]').length,
  menu: !!document.getElementById('nav-menu'), tr: m ? (m.style.transform || '') : '', n: document.body.getElementsByTagName('*').length};"""


def st(d):
    return js(d, STATE_JS)


def forced(d, mode, route, settle=1.8, wait=None):
    d.set_nav_mode(mode)
    goto(d, route, settle)
    if wait:
        until(d, wait, 8.0)
    time.sleep(0.3)


def reset(d):
    try:
        d.set_nav_mode(None, 0.5)
    except Exception:
        pass


def hash_is(d, tail, seconds=6.0):
    """True once the route (query dropped, trailing slash dropped) ends with `tail`."""
    return until(d, "location.hash.split('?')[0].replace(/\\/$/, '').endsWith(%r)" % tail, seconds)


def users_records(rc, d, uid, load=True):
    """Opens User management (load=False: already open) and taps the book icon of lee (stepping pages); True when the icon was
    tapped."""
    sel = '#us-records-%d' % uid
    if load:
        rc.paging_users()
        goto(d, '#/users', 1.8)
        until(d, "document.getElementById('us-next')", 8.0)
    for _ in range(12):
        if d.js("!!document.querySelector('%s')" % sel):
            d.rect(sel)
            d.tap_sel(sel)
            return until(d, "location.hash.indexOf('/users/%d/records') >= 0 && document.querySelector('.rec-table')" % uid, 8.0)
        if d.js("document.getElementById('us-next').getAttribute('aria-disabled') === 'true'"):
            break
        d.tap_sel('#us-next')
        time.sleep(0.4)
    return False


# ------------------------------------------------------------------------------------------------ drill-down openers
# Each opener leaves the page on the child screen and returns the parent's state taken just before the tap (None = failed).

def open_rec(rc, d):
    goto(d, '#/records', 1.8)
    if not until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0):
        return None
    if d.js("!!document.getElementById('rec-next') && document.getElementById('rec-next').getAttribute('aria-disabled') !== 'true'"):
        d.tap_sel('#rec-next')
        time.sleep(0.5)
    d.scroll(60)
    d.rect('.rec-table a[data-rec]', 0)
    before = st(d)
    d.tap_sel('.rec-table a[data-rec]', 0)
    return before if until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0) else None


def open_wrong(rc, d):
    goto(d, '#/records', 1.8)
    if not until(d, "document.querySelector('.rec-table a[data-rec]') && document.querySelector('[data-wrong-open]')", 8.0):
        return None
    d.rect('[data-wrong-open]', 0)
    before = st(d)
    d.tap_sel('[data-wrong-open]', 0)
    return before if until(d, "location.hash.split('?')[0] === '#/records/wrong'", 8.0) else None


def open_urecs(rc, d):
    uid = rc.session('admin').user_id('lee')
    if not users_records(rc, d, uid):
        return None
    return {'hash': '#/users', 'page': '', 'y': 0}


def open_urec(rc, d):
    uid = rc.session('admin').user_id('lee')
    if not users_records(rc, d, uid):
        return None
    time.sleep(0.5)
    d.scroll(60)
    d.rect('.rec-table a[data-rec]', 0)
    before = st(d)
    d.tap_sel('.rec-table a[data-rec]', 0)
    return before if until(d, "location.hash.indexOf('/users/%d/records/') >= 0" % uid, 8.0) else None


def open_viewer(rc, d):
    uid = rc.session('admin').user_id('sam')
    goto(d, '#/ai-settings?tab=users', 2.5)
    sel = '#ais-view-%d' % uid
    if not until(d, "document.querySelector('%s')" % sel, 8.0):
        return None
    before = st(d)
    d.tap_sel(sel)
    return before if until(d, "document.querySelector('dialog[open] .vw-panes')", 8.0) else None


def open_vchat(rc, d):
    before = open_viewer(rc, d)
    if not before or not until(d, "document.querySelector('.ai-chat-open')", 6.0):
        return None
    d.tap_sel('.ai-chat-open')
    return before if until(d, "document.querySelector('.vw-panes.on-chat')", 6.0) else None


def open_memory(rc, d, before_tap=None):
    goto(d, '#/ai', 2.5)
    # one pane (phones): the Memory row is in the closed drawer (it has a box there, off screen): open the drawer first
    if d.js("(() => { const b = document.getElementById('ai-drawer-btn'); return !!b && b.getClientRects().length > 0 && b.getAttribute('aria-expanded') !== 'true' })()"):
        d.tap_sel('#ai-drawer-btn')
        time.sleep(0.5)
    if not until(d, "document.getElementById('ai-mem-open')", 6.0):
        return None
    before = st(d)
    if before_tap:
        before_tap()
    d.tap_sel('#ai-mem-open')
    return before if until(d, "document.getElementById('ai-mem-input') || document.getElementById('ai-mdelall') || document.querySelector('.ai-mem')", 6.0) else None


# (name, user, opener, "on the child" JS, "on the parent" JS); the viewer chat level exists on phones only
PAGE_DRILLS = ('record', 'wrong', 'user-records', 'user-record')
# the left edge of the moving part of each drill-down (0 for pages and phone sheets)
START_JS = """(() => { const n = '%s';
  const el = n.indexOf('viewer') === 0 ? document.querySelector('dialog[open]')
    : n === 'memory' && innerWidth >= 720 ? document.querySelector('.ai-memwrap') : null;
  return el ? Math.max(0, Math.round(el.getBoundingClientRect().left)) : 0 })()"""
# while a page drill-down is held mid-drag: the parent's copy is underneath and the top bar has not moved
HELD_JS = """
const head = document.querySelector('#main > .main-body > header'); const m = document.getElementById('main');
return {under: !!document.querySelector('.swipe-under'), head: head ? Math.round(head.getBoundingClientRect().left) : 0,
  moved: m ? Math.round(m.getBoundingClientRect().left - (parseFloat(getComputedStyle(m).marginLeft) || 0)) : 0};"""
DRILLS = [
    ('record', 'lee', open_rec, "/^#\\/records\\/\\d+/.test(location.hash)", "location.hash.split('?')[0] === '#/records' && !!document.querySelector('.rec-table')"),
    ('wrong', 'lee', open_wrong, "location.hash.split('?')[0] === '#/records/wrong'", "location.hash.split('?')[0] === '#/records' && !!document.querySelector('.rec-table')"),
    ('user-records', 'admin', open_urecs, "/\\/users\\/\\d+\\/records\\/?$/.test(location.hash)", "location.hash.split('?')[0] === '#/users' && !!document.getElementById('us-next')"),
    ('user-record', 'admin', open_urec, "/\\/users\\/\\d+\\/records\\/\\d+/.test(location.hash)", "/\\/users\\/\\d+\\/records\\/?$/.test(location.hash) && !!document.querySelector('.rec-table')"),
    ('viewer', 'admin', open_viewer, "!!document.querySelector('dialog[open] .vw-panes')", "!document.querySelector('dialog[open]') && location.hash.indexOf('#/ai-settings') === 0"),
    ('viewer-chat', 'admin', open_vchat, "!!document.querySelector('.vw-panes.on-chat')", "!!document.querySelector('.vw-panes.on-list')"),
    ('memory', 'sam', open_memory, "!!(document.getElementById('ai-mem-input') || document.getElementById('ai-mdelall') || document.querySelector('.ai-mem'))",
     "!document.getElementById('ai-mem-input') && !document.getElementById('ai-mdelall') && !document.querySelector('.ai-mem')"),
]


# ------------------------------------------------------------------------------------------------ W-V33-MODE
def mode_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        for mode, want, inst in (('ios', 'app-ios', True), ('android', 'app-android', True), ('desktop', 'app-desktop', True),
                                 ('tab', 'tab', False), (None, 'tab', False)):
            forced(d, mode, '#/records', 1.6)
            s = d.nav_probe()
            if s['mode'] != want:
                p.append('%s: data-nav-mode %r, expected %r' % (mode, s['mode'], want))
            if bool(s['installed']) != inst:
                p.append('%s: html.installed is %s, expected %s' % (mode, s['installed'], inst))
        # a garbage force value is ignored (the mode stays tab)
        d.set_nav_mode(None)
        d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source="globalThis.__XEXAM_NAV_FORCE__ = 'nonsense';")
        goto(d, '#/records', 1.6)
        if d.nav_probe()['mode'] != 'tab':
            p.append('a garbage force value changed the mode to %r' % d.nav_probe()['mode'])
    finally:
        reset(d)
        d.reload(1.0)
    verdict(rc, 'W-V33-MODE', 'records', 'modes', 'lee', lang, theme, size, d, p,
            'ios / android / desktop force the app mode, tab and no force stay in tab mode, garbage is ignored')


# ------------------------------------------------------------------------------------------------ W-V33-H1
def tour_steps(rc, d, mode, p):
    """The on-screen tour; every step compares the history to the baseline taken after the last page load (a walk `goto` loads
    a new document, which adds entries of its own: the baseline is taken again after each one)."""
    base = None

    def mark():
        nonlocal base
        base = d.nav_probe()

    def check(label):
        nonlocal base
        s = d.nav_probe()
        if base is None:
            base = s
            return
        if s['entries'] != base['entries'] or s['index'] != base['index'] or s['length'] != base['length']:
            p.append('%s: history %d entries / index %s / length %d, was %d / %s / %d' %
                     (label, s['entries'], s['index'], s['length'], base['entries'], base['index'], base['length']))
        if s['state'] is not None:
            p.append('%s: history.state is %r' % (label, s['state']))

    goto(d, '#/records', 1.8)
    until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
    check('records list')
    d.tap_sel('.rec-table a[data-rec]', 0)
    if until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0):
        check('record')
        d.tap_sel('a.rec-back')
        if not hash_is(d, '#/records'):
            p.append('record Back did not return to the list (%s)' % d.js('location.hash'))
        check('record Back')
    else:
        p.append('no record opened')
    uid = rc.session('admin').user_id('lee')
    rc.paging_users()
    goto(d, '#/users', 1.8)
    until(d, "document.getElementById('us-next')", 8.0)
    mark()
    if users_records(rc, d, uid, load=False):
        check("user's records")
        d.tap_sel('.rec-table a[data-rec]', 0)
        if until(d, "location.hash.indexOf('/users/%d/records/') >= 0" % uid, 8.0):
            check("user's record")
            d.tap_sel('a.rec-back')
            hash_is(d, '/records')
            check('user record Back')
        d.tap_sel('a.rec-back')
        if not hash_is(d, '#/users'):
            p.append("user's records Back did not return to User management (%s)" % d.js('location.hash'))
        check("user's records Back")
    else:
        p.append("no user's records list")
    # menu pages by taps: the menu button, then each link
    for route in ('#/settings', '#/about', '#/profile'):
        if not d.js("!!document.getElementById('menu-btn')"):
            break
        d.tap_sel('#menu-btn')
        time.sleep(0.4)
        d.js("(() => { const a = document.querySelector('#nav-menu a[href=\"%s\"]'); if (a) a.click(); return 1 })()" % route)
        until(d, "location.hash.indexOf('%s') === 0" % route, 4.0)
        check('menu -> ' + route)
    # Exam & practice -> quiz -> Save and exit -> result is covered by the quiz checks; the entry count is read once more
    start_quiz(d, 'practice')
    mark()
    d.js("(() => { const b = [...document.querySelectorAll('button')].find((x) => /save|保存|保存して/i.test(x.textContent)); if (b) b.click(); return 1 })()")
    time.sleep(1.2)
    check('after Save and exit')


def h1_case(rc, lang, theme, size, mode):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        tour_steps(rc, d, mode, p)
    finally:
        reset(d)
    verdict(rc, 'W-V33-H1', 'records', 'tour-' + mode, 'lee', lang, theme, size, d, p,
            'records, user records, menu pages and the quiz leave the browser history untouched (entries, index, state)')


# ------------------------------------------------------------------------------------------------ W-V33-SW
def swipe_case(rc, lang, theme, size):
    p = []
    d = rc.dev('lee', lang, theme, size)
    one_pane = size[0] < 720       # the viewer's one-pane layout (viewer.ts): only there is the chat its own level
    used = [d]
    try:
        for name, user, opener, child, parent in DRILLS:
            if name == 'viewer-chat' and not one_pane:
                continue
            dd = rc.dev(user, lang, theme, size)
            dd.set_nav_mode('ios')
            if dd not in used:
                used.append(dd)
            try:
                before = opener(rc, dd)
                if before is None:
                    p.append('%s: could not open the screen' % name)
                    continue
                time.sleep(0.5)       # the tap's own slide is over
                # a short drag springs back; the drag starts at the edge of the moving part (a centred dialog, the memory card
                # beside the chat list on wide screens), as the start zone says
                h = size[1]
                x0 = EDGE_X + (dd.js(START_JS % name) or 0)
                dd.drag_from(x0, h / 2, SHORT * size[0], 0, steps=40)     # slowly: 0.5 px per ms and more is a flick, which goes back
                time.sleep(0.4)
                if not dd.js(child):
                    p.append('%s: a %d %% drag did not spring back' % (name, SHORT * 100))
                    continue
                held = name in PAGE_DRILLS
                rest = js(dd, HELD_JS) if held else None
                dd.drag_from(x0, h / 2, DRAG * size[0], 0, steps=12, hold=held)
                if held:
                    time.sleep(0.15)
                    m = js(dd, HELD_JS)
                    dd.release(0.3)
                    if not m['under']:
                        p.append("%s: no copy of the parent under the page during the drag" % name)
                    if abs(m['head'] - rest['head']) > 1:
                        p.append('%s: the top bar moved with the page (left %d px, was %d)' % (name, m['head'], rest['head']))
                    if m['moved'] - rest['moved'] < 20:
                        p.append('%s: the page did not follow the finger (%d px)' % (name, m['moved'] - rest['moved']))
                if not until(dd, parent, 4.0):
                    p.append('%s: a %d %% edge drag did not reach the parent (hash %s)' % (name, DRAG * 100, dd.js('location.hash')))
                    continue
                time.sleep(0.5)
                after = st(dd)
                if after['tr'] not in ('', 'none'):
                    p.append('%s: transform %r left on .main' % (name, after['tr']))
                if before.get('page') and after['page'] != before['page']:
                    p.append('%s: parent came back on page %s, was %s' % (name, after['page'], before['page']))
                if before.get('y') and abs(after['y'] - before['y']) > 4:
                    p.append('%s: parent scroll %d, was %d' % (name, after['y'], before['y']))
                nav = dd.nav_probe()
                if nav['state'] is not None:
                    p.append('%s: history.state is %r after the swipe' % (name, nav['state']))
            finally:
                d = dd            # the cache may have closed the first device: the report uses the latest one
    finally:
        for x in used:
            reset(x)
    verdict(rc, 'W-V33-SW', 'records', 'edge-swipe', 'lee', lang, theme, size, d, p,
            'an edge drag on each drill-down returns to the parent (page, scroll, no transform); a short drag springs back')


# ------------------------------------------------------------------------------------------------ W-V33-NS
def ns_pages(rc):
    return [('home', 'lee', '#/'), ('study', 'lee', SETUP), ('records', 'lee', '#/records'), ('ai', 'admin', '#/ai'), ('banks', 'lee', '#/banks'), ('users', 'lee', '#/users'), ('logs', 'lee', '#/logs'),
            ('ai-settings', 'admin', '#/ai-settings'), ('settings', 'lee', '#/settings'), ('profile', 'lee', '#/profile'),
            ('about', 'lee', '#/about')]


def still(d, label, p, x, y, dx, dy, ref):
    d.drag_from(x, y, dx, dy, steps=12, hold=True)
    time.sleep(0.1)
    mid = js(d, "const m = document.getElementById('main'); return {tr: m ? m.style.transform : '', under: !!document.querySelector('.swipe-under')};")
    d.release(0.6)
    if mid['tr'] or mid['under']:
        p.append('%s: the page moved under the finger (%s)' % (label, mid['tr'] or 'under-layer shown'))
    s = st(d)
    if s['hash'] != ref['hash']:
        p.append('%s: route moved %s -> %s' % (label, ref['hash'], s['hash']))
    if s['dlg'] != ref['dlg'] or s['menu'] != ref['menu']:
        p.append('%s: a dialog / the menu changed' % label)
    if dy == 0 and abs(s['y'] - ref['y']) > 2:
        p.append('%s: scroll moved %d px' % (label, s['y'] - ref['y']))


def ns_case(rc, lang, theme, size):
    p = []
    w, h = size
    d = rc.dev('lee', lang, theme, size)
    try:
        for name, user, route in ns_pages(rc):
            dd = rc.dev(user, lang, theme, size)
            dd.set_nav_mode('ios')
            goto(dd, route, 1.8)
            time.sleep(0.4)
            ref = st(dd)
            still(dd, name + ' left edge', p, EDGE_X, h / 2, DRAG * w, 0, ref)
            if st(dd)['hash'] != ref['hash']:
                goto(dd, route, 1.5)
            still(dd, name + ' right edge', p, w - EDGE_X, h / 2, -DRAG * w, 0, ref)
            reset(dd)
        # the quiz (with and without the answer sheet) and the result
        dq = rc.dev('sam', lang, theme, size)
        dq.set_nav_mode('ios')
        start_quiz(dq, 'practice')
        ref = st(dq)
        still(dq, 'quiz left edge', p, EDGE_X, h / 2, DRAG * w, 0, ref)
        still(dq, 'quiz right edge', p, w - EDGE_X, h / 2, -DRAG * w, 0, ref)
        reset(dq)
        # the menu open on a record: the swipe leaves it open and the route unchanged
        dm = rc.dev('lee', lang, theme, size)
        dm.set_nav_mode('ios')
        goto(dm, '#/records/%d' % rc.record_id('lee'), 2.0)
        dm.tap_sel('#menu-btn')
        time.sleep(0.5)
        ref = st(dm)
        still(dm, 'record with the menu open', p, EDGE_X, h / 2, DRAG * w, 0, ref)
        # a vertical drag that starts at the edge scrolls: the route stays
        dm.js('document.body.dispatchEvent(new Event("click"))')
        reset(dm)
        # the delete dialog open on a record: the swipe does nothing (the dialog stays, the page does not move)
        dk = rc.dev('lee', lang, theme, size)
        dk.set_nav_mode('ios')
        goto(dk, '#/records/%d' % rc.record_id('lee'), 2.0)
        if until(dk, "document.querySelector('.rec-del')", 6.0):
            dk.tap_sel('.rec-del')
            if until(dk, "document.querySelector('dialog[open]')", 4.0):
                ref = st(dk)
                still(dk, 'record with the delete dialog open', p, EDGE_X, h / 2, DRAG * w, 0, ref)
                dk.key('Escape', 'Escape', 27)
                time.sleep(0.3)
            else:
                p.append('record: the delete dialog did not open')
        else:
            p.append('record: no delete button')
        reset(dk)
        dv = rc.dev('lee', lang, theme, size)
        dv.set_nav_mode('ios')
        goto(dv, '#/records/%d' % rc.record_id('lee'), 2.0)
        ref = st(dv)
        dv.drag_from(EDGE_X, h * 0.75, 0, -300, steps=12)
        time.sleep(0.5)
        if st(dv)['hash'] != ref['hash']:
            p.append('record: a vertical drag from the edge changed the route')
        # leftward and right-edge drags on a drill-down
        d2 = rc.dev('lee', lang, theme, size)
        d2.set_nav_mode('ios')
        goto(d2, '#/records/%d' % rc.record_id('lee'), 2.0)
        ref = st(d2)
        still(d2, 'record leftward', p, w - 30, h / 2, -DRAG * w, 0, ref)
        still(d2, 'record right edge', p, w - EDGE_X, h / 2, -DRAG * w, 0, ref)
        reset(dv)
        reset(d2)
        d = d2
    finally:
        reset(d)
    verdict(rc, 'W-V33-NS', 'records', 'no-swipe', 'lee', lang, theme, size, d, p,
            'edge drags on every other screen, on the quiz, with the menu open, from the right edge, leftward or vertical move nothing')


# ------------------------------------------------------------------------------------------------ W-V33-AB
def back_esc(d, wait=0.7):
    d.key('Escape', 'Escape', 27)
    time.sleep(wait)


def depth(d):
    return d.nav_probe()['depth']


def ab_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode('android')
        goto(d, '#/records', 1.8)
        until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
        d.tap_sel('.rec-table a[data-rec]', 0)
        until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
        back_esc(d)
        if d.js("location.hash.split('?')[0]") != '#/records':
            p.append('back from a record went to %s, not the list' % d.js('location.hash'))
        back_esc(d)
        if d.js("location.hash") not in ('#/', ''):
            p.append('back from the list went to %s, not Home' % d.js('location.hash'))
        if depth(d) not in ('0', None):
            p.append('on Home the back depth is %s, expected 0' % depth(d))
        # Wrong answers is a drill-down of Study records: back goes there, not Home
        goto(d, '#/records', 1.6)
        if until(d, "document.querySelector('[data-wrong-open]')", 6.0):
            d.tap_sel('[data-wrong-open]')
            until(d, "location.hash.split('?')[0] === '#/records/wrong'", 6.0)
            back_esc(d)
            if d.js("location.hash.split('?')[0]") != '#/records':
                p.append('back from Wrong answers went to %s, not Study records' % d.js('location.hash'))
        else:
            p.append('no Wrong answers button on Study records')
        # the menu closes before the page moves
        goto(d, '#/records', 1.6)
        d.tap_sel('#menu-btn')
        time.sleep(0.5)
        back_esc(d)
        s = st(d)
        if s['menu']:
            p.append('back did not close the open menu')
        if s['hash'].split('?')[0] != '#/records':
            p.append('back with the menu open also moved the route to %s' % s['hash'])
        # a quiz started from Home: one back leaves it for Exam & practice, the toast is still there at 4 s
        start_quiz(d, 'practice')
        t0 = time.time()
        back_esc(d, 0.8)
        if not hash_is(d, SETUP.replace('#', '')) and d.js('location.hash') != SETUP:
            p.append('back on the quiz went to %s, not Exam & practice' % d.js('location.hash'))
        time.sleep(max(0.0, 4.0 - (time.time() - t0)))
        if not d.js("!!document.getElementById('toast') && document.getElementById('toast').textContent.trim().length > 0"):
            p.append('no toast 4 s after leaving the quiz by back')
        # cold start on a user's record: userRecord -> userRecords -> users -> Home, one level per press
        uid = rc.session('admin').user_id('lee')
        rid = rc.record_id('lee')
        goto(d, '#/users/%d/records/%d' % (uid, rid), 2.2)
        steps = []
        for _ in range(4):
            back_esc(d, 0.8)
            steps.append(d.js("location.hash.split('?')[0].replace(/^#/, '') || '/'"))
        want = ['/users/%d/records' % uid, '/users', '/', '/']
        if steps[:3] != want[:3]:
            p.append('cold-start back steps %s, expected %s' % (steps[:3], want[:3]))
    finally:
        reset(d)
    verdict(rc, 'W-V33-AB', 'records', 'android-back', 'lee', lang, theme, size, d, p,
            'Esc steps record -> list -> Home, the menu closes first, the quiz leaves with a toast, a deep link climbs one level per press')


# ------------------------------------------------------------------------------------------------ W-V33-DT
def dt_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        for mode, back in (('desktop', dict(alt=True)), ('desktop-mac', dict(meta=True))):
            d.set_nav_mode(mode)
            key = ('ArrowLeft', 'ArrowLeft', 37) if mode == 'desktop' else ('[', 'BracketLeft', 219)
            goto(d, '#/records', 1.8)
            until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
            d.tap_sel('.rec-table a[data-rec]', 0)
            until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
            d.key_mod(*key, **back)
            if d.js("location.hash.split('?')[0]") != '#/records':
                p.append('%s: the back key left %s, not the list' % (mode, d.js('location.hash')))
            # a mouse back button does the same one level
            d.tap_sel('.rec-table a[data-rec]', 0)
            until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
            d.mouse_nav('back')
            if d.js("location.hash.split('?')[0]") != '#/records':
                p.append('%s: the mouse back button left %s, not the list' % (mode, d.js('location.hash')))
            # forward input and Esc on a bare page do nothing
            before = d.js('location.hash')
            d.mouse_nav('forward')
            d.key_mod('Escape', 'Escape', 27)
            d.key_mod('ArrowRight', 'ArrowRight', 39, alt=True)
            if d.js('location.hash') != before:
                p.append('%s: forward input or Esc moved the route to %s' % (mode, d.js('location.hash')))
            # key repeat is ignored
            d.tap_sel('.rec-table a[data-rec]', 0)
            until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
            d.key_mod(*key, repeat=True, **back)
            if d.js("/^#\\/records\\/\\d+/.test(location.hash)") is not True:
                p.append('%s: an auto-repeated back key navigated' % mode)
        # Alt+Left inside a text field moves the caret, the route stays (desktop agent)
        d.set_nav_mode('desktop')
        goto(d, '#/users', 1.8)
        until(d, "document.querySelector('.us-search, #main h1')", 8.0)
        # the search box shows only above SEARCH_FROM users (shard data varies): any text field in the page tests the rule
        d.js("(() => { let i = document.querySelector('input[type=search], input[type=text]');"
             " if (!i) { i = document.createElement('input'); i.type = 'text'; i.id = 'v33-dt-field';"
             " document.querySelector('#main').append(i); }"
             " i.focus(); return document.activeElement === i })()")
        before = d.js('location.hash')
        d.key_mod('ArrowLeft', 'ArrowLeft', 37, alt=True)
        if d.js('location.hash') != before:
            p.append('Alt+Left in a text field changed the route to %s' % d.js('location.hash'))
    finally:
        reset(d)
    verdict(rc, 'W-V33-DT', 'records', 'desktop-keys', 'lee', lang, theme, size, d, p,
            'Alt+Left / Cmd+[ / the mouse button climb one level; repeat, forward, Esc and a text field do nothing')


# ------------------------------------------------------------------------------------------------ W-V33-FT
def ft_case(rc, lang, theme, size, mode):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        goto(d, '#/records', 1.8)
        until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
        before = st(d)
        own = d.js('location.href')
        d.js("(() => { history.pushState({foreign: 1}, '', '#/about'); return 1 })()")
        time.sleep(0.3)
        d.js('history.back()')
        time.sleep(0.8)
        after = st(d)
        if after['hash'] != before['hash'] or d.js('location.href') != own:
            p.append('after a foreign entry and back the URL is %s, expected %s' % (d.js('location.href'), own))
        if after['n'] != before['n']:
            p.append('the DOM changed after a foreign entry and back (%d -> %d nodes)' % (before['n'], after['n']))
        if mode == 'ios':
            if d.nav_probe()['guard'] is None:
                p.append('ios: no data-edge-guard after a foreign entry')
            # a touch at x 5 on plain content is prevented, on a button it is not
            r = d.js("""(() => { const mk = (el) => { const t = new Touch({identifier: 1, target: el, clientX: 5, clientY: 300});
                const e = new TouchEvent('touchstart', {touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true});
                el.dispatchEvent(e); return e.defaultPrevented };
              const plain = document.querySelector('.main h1') || document.querySelector('.main');
              const btn = document.querySelector('.main button, .main .btn');
              return {plain: mk(plain), btn: btn ? mk(btn) : null} })()""")
            if not r['plain']:
                p.append('ios: a touchstart at x 5 on plain content was not prevented')
            if r['btn']:
                p.append('ios: a touchstart at x 5 on a button was prevented')
    finally:
        reset(d)
    verdict(rc, 'W-V33-FT', 'records', 'foreign-' + mode, 'lee', lang, theme, size, d, p,
            'a foreign history entry never changes the route or the DOM (iOS: edge guard on)')


# ------------------------------------------------------------------------------------------------ W-V33-CSS
CSS_JS = """
const cs = (e) => e ? getComputedStyle(e) : null;
const btn = cs(document.querySelector('.btn, button'));
const stem = document.querySelector('.stem, .md, .rec-table');
return {overscroll: cs(document.documentElement).overscrollBehaviorY, overscrollBody: cs(document.body).overscrollBehaviorY,
  btnCallout: btn ? (btn.webkitTouchCallout || btn.getPropertyValue('-webkit-touch-callout')) : null,
  btnSelect: btn ? (btn.userSelect || btn.getPropertyValue('-webkit-user-select')) : null,
  textSelect: stem ? (cs(stem).userSelect || cs(stem).getPropertyValue('-webkit-user-select')) : null};"""


def css_case(rc, lang, theme, size):
    d = rc.dev('sam', lang, theme, size)
    p = []
    try:
        d.set_nav_mode('ios')
        start_quiz(d, 'practice')
        a = js(d, CSS_JS)
        d.set_nav_mode('tab')
        start_quiz(d, 'practice')
        b = js(d, CSS_JS)
    finally:
        reset(d)
    if 'none' not in (a['overscroll'], a['overscrollBody']):
        p.append('installed: overscroll-behavior is %s / %s, expected none' % (a['overscroll'], a['overscrollBody']))
    if a['btnSelect'] != 'none':
        p.append('installed: a button has user-select %s, expected none' % a['btnSelect'])
    if a['textSelect'] == 'none':
        p.append('installed: question text is not selectable')
    if b['btnSelect'] == 'none' and a['btnSelect'] == 'none' and b['overscroll'] == 'none':
        p.append('tab mode shows the installed CSS values too')
    verdict(rc, 'W-V33-CSS', 'quiz', 'app-feel-css', 'sam', lang, theme, size, d, p,
            'installed: no overscroll navigation, buttons not selectable, question text selectable; tab mode keeps today\'s values')


# ------------------------------------------------------------------------------------------------ W-V33-BK
BACK_JS = """
const e = document.querySelector('a.rec-back'); if (!e) return null;
const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
return {x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom, covered: !(top === e || e.contains(top)),
  clipped: e.scrollWidth > e.clientWidth + 1};"""


def bk_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    p = []
    used = [d]
    try:
        for name, opener, user in (('record', open_rec, 'lee'), ('wrong', open_wrong, 'lee'), ('user-records', open_urecs, 'admin'),
                                   ('user-record', open_urec, 'admin')):
            dd = rc.dev(user, lang, theme, size)
            dd.set_nav_mode('ios')
            if dd not in used:
                used.append(dd)
            if opener(rc, dd) is None:
                p.append('%s: could not open the screen' % name)
                continue
            time.sleep(0.5)
            dd.js('window.scrollTo(0, 0)')
            r = js(dd, BACK_JS)
            if not r:
                p.append('%s: no Back control' % name)
            else:
                if r['h'] < 43.5:
                    p.append('%s: Back is %d px tall (< 44)' % (name, round(r['h'])))
                if r['x'] < -0.5 or r['right'] > size[0] + 0.5 or r['y'] < -0.5 or r['bottom'] > size[1] + 0.5:
                    p.append('%s: Back leaves the screen' % name)
                if r['covered']:
                    p.append('%s: Back is overlapped' % name)
                if r['clipped']:
                    p.append('%s: the Back text is cut off' % name)
            d = dd
    finally:
        for x in used:
            reset(x)
    verdict(rc, 'W-V33-BK', 'records', 'back-controls', 'lee', lang, theme, size, d, p,
            'the on-screen Back of record, user records and user record is visible, 44 px tall, not overlapped or cut off')


# ------------------------------------------------------------------------------------------------ W-V33-TAP
SEEN_JS = """(() => { window.__seen = {under: 0, over: 0, mem: 0};
  new MutationObserver((ms) => ms.forEach((m) => { m.addedNodes.forEach((n) => { if (!n.classList) return;
    if (n.classList.contains('swipe-under')) window.__seen.under++; if (n.classList.contains('swipe-over')) window.__seen.over++; });
    if (m.type === 'attributes' && m.target.classList && m.target.classList.contains('ai-memwrap') && m.target.classList.contains('is-swiping')) window.__seen.mem++; }))
    .observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']}); return 1 })()"""
LEFT_JS = """(() => { const m = document.getElementById('main');
  return {layers: document.querySelectorAll('.swipe-under, .swipe-over').length, tr: m ? m.style.transform : '',
    swiping: document.querySelectorAll('.is-swiping').length} })()"""


def left_clean(d, label, p):
    r = d.js(LEFT_JS)
    if r['layers'] or r['tr'] or r['swiping']:
        p.append('%s: the slide left %d layer(s), transform %r, %d moving element(s)' % (label, r['layers'], r['tr'], r['swiping']))


def tap_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode('ios')
        goto(d, '#/records', 1.8)
        until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
        d.js(SEEN_JS)
        d.tap_sel('.rec-table a[data-rec]', 0)
        until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
        time.sleep(0.7)
        if not d.js('window.__seen.under'):
            p.append('tap into a record: no slide (no copy of the list underneath)')
        left_clean(d, 'tap into a record', p)
        d.tap_sel('a.rec-back')
        hash_is(d, '#/records')
        time.sleep(0.7)
        if not d.js('window.__seen.over'):
            p.append('Back from a record: no slide (no leaving page)')
        left_clean(d, 'Back from a record', p)
        if d.js("location.hash.split('?')[0]") != '#/records':
            p.append('Back from a record ended on %s' % d.js('location.hash'))
        # Wrong answers, in and out
        d.js(SEEN_JS)
        if until(d, "document.querySelector('[data-wrong-open]')", 6.0):
            d.tap_sel('[data-wrong-open]')
            until(d, "location.hash.split('?')[0] === '#/records/wrong'", 6.0)
            time.sleep(0.7)
            d.tap_sel('a.rec-back')
            hash_is(d, '#/records')
            time.sleep(0.7)
            seen = d.js('window.__seen')
            if not seen['under'] or not seen['over']:
                p.append('Wrong answers: tap in / Back did not slide (%s)' % seen)
            left_clean(d, 'Wrong answers', p)
        # reduced motion: the same taps swap at once
        d.set_reduced_motion(True)
        try:
            d.js(SEEN_JS)
            d.tap_sel('.rec-table a[data-rec]', 0)
            until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
            time.sleep(0.5)
            d.tap_sel('a.rec-back')
            hash_is(d, '#/records')
            time.sleep(0.5)
            seen = d.js('window.__seen')
            if seen['under'] or seen['over']:
                p.append('reduced motion: the taps still slid (%s)' % seen)
        finally:
            d.set_reduced_motion(False)
        # a browser tab never slides
        d.set_nav_mode('tab')
        goto(d, '#/records', 1.8)
        until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
        d.js(SEEN_JS)
        d.tap_sel('.rec-table a[data-rec]', 0)
        until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
        time.sleep(0.5)
        if d.js('window.__seen.under'):
            p.append('browser tab: a tap into a record slid')
    finally:
        reset(d)
    # the memory view (AI Chat)
    dm = rc.dev('sam', lang, theme, size)
    try:
        dm.set_nav_mode('ios')
        if open_memory(rc, dm, lambda: dm.js(SEEN_JS)) is None:
            p.append('memory: could not open the memory view')
        else:
            time.sleep(0.7)
            if not dm.js('window.__seen.mem'):
                p.append('memory: opening it did not slide')
            if until(dm, "document.getElementById('ai-mem-back')", 4.0):
                dm.tap_sel('#ai-mem-back')
                time.sleep(0.7)
                if not dm.js('window.__seen.over'):
                    p.append('memory: Back to chat did not slide')
                if dm.js("!!document.querySelector('.ai-memwrap')"):
                    p.append('memory: still on the memory view after Back to chat')
            left_clean(dm, 'memory', p)
    finally:
        reset(dm)
    verdict(rc, 'W-V33-TAP', 'records', 'tap-slide', 'lee', lang, theme, size, d, p,
            'iOS app: taps into / out of a record, Wrong answers and the memory view slide like the swipe; reduced motion and a tab do not')


# ------------------------------------------------------------------------------------------------ W-V33-DLG
def dlg_case(rc, lang, theme, size, mode):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        goto(d, '#/records/%d' % rc.record_id('lee'), 2.0)
        if not d.js("'serviceWorker' in navigator && window.isSecureContext"):
            p.append('no service worker container here: the notification message cannot be sent')
        elif not until(d, "document.querySelector('.rec-del')", 6.0):
            p.append('no delete button on the record')
        else:
            d.tap_sel('.rec-del')
            if not until(d, "document.querySelector('dialog[open]')", 4.0):
                p.append('the delete dialog did not open')
            else:
                d.js("navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {data: {type: 'xexam.open', url: '/#/about'}})); 1")
                if not hash_is(d, '#/about', 4.0):
                    p.append('the notification message did not open About (%s)' % d.js('location.hash'))
                if d.js("document.querySelectorAll('dialog[open]').length"):
                    p.append('the dialog survived the notification tap')
    finally:
        reset(d)
    verdict(rc, 'W-V33-DLG', 'records', 'notify-dialog-' + mode, 'lee', lang, theme, size, d, p,
            'a notification tap closes an open dialog and opens its page')


# ------------------------------------------------------------------------------------------------ W-V33-ESC
def esc_case(rc, lang, theme, size, mode):
    d = rc.dev('admin', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        if open_vchat(rc, d) is None:
            p.append('could not open a chat in the viewer')
        else:
            d.key('Escape', 'Escape', 27)
            time.sleep(0.5)
            if not d.js("!!document.querySelector('dialog[open] .vw-panes.on-list')"):
                p.append('Esc at the chat level did not go back to the chat list (dialog open: %s)' % d.js("!!document.querySelector('dialog[open]')"))
            d.key('Escape', 'Escape', 27)
            time.sleep(0.5)
            if d.js("!!document.querySelector('dialog[open]')"):
                p.append('a second Esc did not close the viewer')
    finally:
        reset(d)
    verdict(rc, 'W-V33-ESC', 'ai-settings', 'viewer-esc-' + mode, 'admin', lang, theme, size, d, p,
            'Esc at the chat level of the viewer returns to the chat list; the next Esc closes the sheet')


# ------------------------------------------------------------------------------------------------ W-V33-SCR
DELAY_USERS_JS = r"""(() => { if (window.__delayed) return 1; window.__delayed = 1; const of = window.fetch;
  window.fetch = (u, o) => { const s = String((u && u.url) || u); const get = !o || !o.method || o.method === 'GET';
    return get && /\/users(\?|$)/.test(s) ? new Promise((r) => setTimeout(r, 900)).then(() => of(u, o)) : of(u, o) }; return 1 })()"""


def scr_case(rc, lang, theme, size, mode):
    d = rc.dev('admin', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        uid = rc.session('admin').user_id('lee')
        rc.paging_users()
        sel = '#us-records-%d' % uid
        goto(d, '#/users', 1.8)
        until(d, "document.getElementById('us-next')", 8.0)
        found = False
        for _ in range(12):
            if d.js("!!document.querySelector('%s')" % sel):
                found = True
                break
            if d.js("document.getElementById('us-next').getAttribute('aria-disabled') === 'true'"):
                break
            d.tap_sel('#us-next')
            time.sleep(0.4)
        if not found:
            p.append("lee's records icon not found")
        else:
            d.rect(sel)
            time.sleep(0.3)
            y0 = d.js('Math.round(scrollY)')
            d.js(DELAY_USERS_JS)
            d.tap_sel(sel)
            if not until(d, "location.hash.indexOf('/users/%d/records') >= 0 && document.querySelector('.rec-table, .rec-empty')" % uid, 8.0):
                p.append("the user's records did not open")
            else:
                time.sleep(0.6)
                d.tap_sel('a.rec-back')
                until(d, "location.hash.split('?')[0] === '#/users' && document.querySelector('.us-row')", 8.0)
                time.sleep(1.4)
                y1 = d.js('Math.round(scrollY)')
                if y0 > 8 and abs(y1 - y0) > 8:
                    p.append('users list came back at scroll %d, was %d' % (y1, y0))
                if not d.js("document.activeElement && document.activeElement.getAttribute('data-user-rec') === '%d'" % uid):
                    p.append("focus after Back is not on the user's records icon (%s)" %
                             d.js("document.activeElement ? document.activeElement.outerHTML.slice(0, 80) : null"))
        # the viewer: the list's scroll survives a chat and back (only when the list is long enough to scroll)
        if size[0] < 720 and open_viewer(rc, d) is not None and until(d, "document.querySelector('.ai-chat-open')", 6.0):
            can = d.js("(() => { const b = document.querySelector('dialog[open] .vw-body'); if (!b || b.scrollHeight - b.clientHeight < 60) return false;"
                       " b.scrollTop = 50; return true })()")
            if can:
                t0 = d.js("document.querySelector('dialog[open] .vw-body').scrollTop")
                d.js("document.querySelector('.ai-chat-open').click(); 1")
                until(d, "document.querySelector('.vw-panes.on-chat')", 6.0)
                time.sleep(0.4)
                d.js("(() => { const b = document.querySelector('#vw-back, button.vw-back'); if (b) b.click(); return 1 })()")
                until(d, "document.querySelector('.vw-panes.on-list')", 6.0)
                t1 = d.js("document.querySelector('dialog[open] .vw-body').scrollTop")
                if abs(t1 - t0) > 4:
                    p.append('viewer list scroll %d after a chat, was %d' % (t1, t0))
            d.key('Escape', 'Escape', 27)
    finally:
        reset(d)
    verdict(rc, 'W-V33-SCR', 'users', 'scroll-' + mode, 'admin', lang, theme, size, d, p,
            "back from a user's records restores the list scroll after the rows and focuses the records icon; the viewer list keeps its scroll")


# ------------------------------------------------------------------------------------------------ W-V33-FOC
ACTIVE_JS = "document.activeElement ? (document.activeElement.matches(%s) ? 'ok' : document.activeElement.outerHTML.slice(0, 80)) : null"


def foc_case(rc, lang, theme, size, mode):
    d = rc.dev('lee', lang, theme, size)
    p = []
    try:
        d.set_nav_mode(mode)
        goto(d, '#/records', 1.8)
        until(d, "document.querySelector('.rec-table a[data-rec]')", 8.0)
        rid = d.js("document.querySelector('.rec-table a[data-rec]').getAttribute('data-rec')")
        d.tap_sel('.rec-table a[data-rec]', 0)
        until(d, "/^#\\/records\\/\\d+/.test(location.hash) && document.querySelector('.page-head h1')", 8.0)
        time.sleep(0.8)
        r = d.js(ACTIVE_JS % "'.page-head h1'")
        if r != 'ok':
            p.append('drill-in: focus is not on the heading (%s)' % r)
        d.tap_sel('a.rec-back')
        hash_is(d, '#/records')
        time.sleep(0.8)
        r = d.js(ACTIVE_JS % ("'a[data-rec=\"%s\"]'" % rid))
        if r != 'ok':
            p.append("Back: focus is not on the record's row link (%s)" % r)
        if mode == 'ios':
            d.tap_sel('a[data-rec="%s"]' % rid)
            until(d, "/^#\\/records\\/\\d+/.test(location.hash)", 8.0)
            time.sleep(0.8)
            d.drag_from(EDGE_X, size[1] / 2, DRAG * size[0], 0, steps=12)
            hash_is(d, '#/records')
            time.sleep(1.0)
            r = d.js(ACTIVE_JS % ("'a[data-rec=\"%s\"]'" % rid))
            if r != 'ok':
                p.append("swipe back: focus is not on the record's row link (%s)" % r)
        if until(d, "document.querySelector('[data-wrong-open]')", 6.0):
            d.tap_sel('[data-wrong-open]')
            until(d, "location.hash.split('?')[0] === '#/records/wrong'", 6.0)
            time.sleep(0.8)
            r = d.js(ACTIVE_JS % "'.page-head h1'")
            if r != 'ok':
                p.append('Wrong answers: focus is not on the heading (%s)' % r)
            d.tap_sel('a.rec-back')
            hash_is(d, '#/records')
            time.sleep(0.8)
            r = d.js(ACTIVE_JS % "'[data-wrong-open]'")
            if r != 'ok':
                p.append('back from Wrong answers: focus is not on its button (%s)' % r)
    finally:
        reset(d)
    verdict(rc, 'W-V33-FOC', 'records', 'focus-' + mode, 'lee', lang, theme, size, d, p,
            'drill-in focuses the heading; Back / swipe focus the row link, back from Wrong answers its button')


# ------------------------------------------------------------------------------------------------ W-V33-TB
FAIL_SAVE_JS = r"""(() => { if (window.__failSave) return 1; window.__failSave = 1; const of = window.fetch;
  window.fetch = (u, o) => { const s = String((u && u.url) || u);
    if (/\/api\/attempt(\?|$)/.test(s) && o && o.method === 'POST')
      return Promise.resolve(new Response(JSON.stringify({error: 'walk: save refused'}), {status: 500, headers: {'content-type': 'application/json'}}));
    return of(u, o) }; return 1 })()"""


def start_quiz_in_app(d, kind, count=None):
    """start_quiz, but Exam & practice is reached by an in-app move from About: the entries below the quiz are
    [About, Exam & practice] of this document, so a Back from Exam & practice has a known page to reach."""
    goto(d, '#/about', 0.8)
    d.js(CLEAR_SESSION)
    d.reload(1.4)
    # the reloaded app is up on About and the document completely loaded before the in-app move: before that, a script's
    # `location.hash =` replaces the entry instead of pushing one (HTML spec, Location-object navigate)
    until(d, "document.readyState === 'complete' && location.hash === '#/about' && document.querySelector('#app .page-about')", 10)
    # a long walk fills the tab's history to the browser's cap (50), where Chrome may drop script-made entries (no user activation)
    # as new ones come: the history starts over at About
    d.cdp.call('Page.resetNavigationHistory')
    d.js("location.hash = '#/study'; 1")
    until(d, "document.querySelector('.page-home .home-go-btns .btn.big') && document.querySelector('.home-picklist input[type=checkbox]')", 10)
    d.js(CHECKS_JS)
    d.js(TICK_ONE_JS if kind == 'exam' else TICK_ALL_JS)
    until(d, "document.querySelector('.page-home .home-go-btns .btn.big%s:not([disabled]):not([aria-disabled=true])')" % ('.primary' if kind == 'exam' else ''), 5)
    time.sleep(0.3)
    if count:
        set_count(d, count)
    d.js("window.__start('%s')" % kind)
    return until(d, "location.hash.indexOf('quiz') >= 0 && document.querySelector('.stem')", 10)


def entries_tail(d, n=4):
    """The last entries up to the current one (hash or URL), for a failure message."""
    h = d.cdp.call('Page.getNavigationHistory')
    es = h.get('entries', [])
    i = h.get('currentIndex', len(es) - 1)
    return [(e.get('url') or '').split('/')[-1] or e.get('url') for e in es[max(0, i - n + 1):i + 1]]


def back_once(d):
    """One Back press: run after the evaluation returns, so a Back that leaves the document fails the check, not the walk."""
    d.js('setTimeout(() => history.back(), 0); 1')
    time.sleep(1.2)


def tb_case(rc, lang, theme, size):
    d = rc.dev('sam', lang, theme, size)
    p = []
    try:
        d.set_nav_mode('tab')
        # back after Save and exit stays out of the quiz, and the first Back leaves Exam & practice for the page before it
        if not start_quiz_in_app(d, 'practice'):
            p.append('the practice did not start from Exam & practice (%s)' % d.js('location.hash'))
        elif not d.js("!!document.querySelector('.qexit')"):
            p.append('no Save and exit button on the quiz')
        else:
            time.sleep(0.6)
            d.js("document.querySelector('.qexit').click(); 1")
            if not until(d, "location.hash.split('?')[0] === '#/study' && !document.querySelector('.stem')", 6.0):
                p.append('Save and exit did not reach Exam & practice (%s)' % d.js('location.hash'))
            time.sleep(0.6)
            before = entries_tail(d)
            back_once(d)
            h = d.js('location.hash')
            if d.js("location.hash.indexOf('quiz') >= 0 || !!document.querySelector('.stem')"):
                p.append('back after Save and exit opened the quiz again (%s)' % h)
            elif not hash_is(d, '#/about', 2.0):
                p.append('the first Back after Save and exit did not leave Exam & practice for About (%s; entries before %s)' % (h, before))
        # a retake started on the result page: after its submit one Back leaves the result (the old result entry is reused)
        if not start_quiz_in_app(d, 'exam', 3):
            p.append('the exam did not start from Exam & practice (%s)' % d.js('location.hash'))
        else:
            time.sleep(0.6)
            d.js('(%s)(3)' % FINISH_JS)
            if not until(d, "location.hash.indexOf('result') >= 0 && document.querySelector('.res-act')", 8.0):
                p.append('the exam did not reach the result page (%s)' % d.js('location.hash'))
            else:
                time.sleep(0.6)
                d.js("document.querySelector('.res-act').click(); 1")
                if not until(d, "location.hash.indexOf('quiz') >= 0 && document.querySelector('.stem')", 8.0):
                    p.append('Again on the result page did not start the exam (%s)' % d.js('location.hash'))
                else:
                    time.sleep(0.6)
                    d.js('(%s)(3)' % FINISH_JS)
                    if not until(d, "location.hash.indexOf('result') >= 0 && !document.querySelector('#app .qz') && document.querySelector('.res-act')", 8.0):
                        p.append('the retake did not reach the result page (%s)' % d.js('location.hash'))
                    else:
                        time.sleep(0.6)
                        before = entries_tail(d)
                        back_once(d)
                        h = d.js('location.hash')
                        if d.js("location.hash.indexOf('quiz') >= 0 || !!document.querySelector('#app .qz')"):
                            p.append('back from the retake result opened the finished quiz again (%s)' % h)
                        elif not hash_is(d, '#/study', 2.0):
                            p.append('the first Back from the retake result did not reach Exam & practice (%s; entries before %s)' % (h, before))
        # back from a result whose save failed does not reopen the finished quiz
        start_quiz(d, 'exam', 3)
        d.js(FAIL_SAVE_JS)
        d.js('(%s)(3)' % FINISH_JS)
        if not until(d, "location.hash.indexOf('result') >= 0", 8.0):
            p.append('the exam did not reach the result page (%s)' % d.js('location.hash'))
        else:
            time.sleep(0.6)
            d.js('history.back(); 1')
            time.sleep(1.2)
            if d.js("location.hash.indexOf('quiz') >= 0 || !!document.querySelector('.stem')"):
                p.append('back from the failed-save result opened the finished quiz again (%s)' % d.js('location.hash'))
        d.reload(1.4)
        # a dialog does not survive a page change
        dd = rc.dev('lee', lang, theme, size)
        dd.set_nav_mode('tab')
        goto(dd, '#/records/%d' % rc.record_id('lee'), 2.0)
        if until(dd, "document.querySelector('.rec-del')", 6.0):
            dd.tap_sel('.rec-del')
            if until(dd, "document.querySelector('dialog[open]')", 4.0):
                dd.js("location.hash = '#/about'; 1")
                hash_is(dd, '#/about', 4.0)
                time.sleep(0.5)
                if dd.js("document.querySelectorAll('dialog[open]').length"):
                    p.append('a dialog survived the page change')
            else:
                p.append('the delete dialog did not open')
        reset(dd)
    finally:
        reset(d)
    verdict(rc, 'W-V33-TB', 'quiz', 'tab-history', 'sam', lang, theme, size, d, p,
            'browser tab: back never reopens a left or finished quiz and its first press leaves the page; dialogs close on a page change')


# ------------------------------------------------------------------------------------------------ W-V33-MEM
def mem_case(rc, lang, theme, size):
    d = rc.dev('sam', lang, theme, size)
    p = []
    try:
        d.set_nav_mode('ios')
        before = open_memory(rc, d)
        if before is None:
            p.append('could not open the memory view')
        else:
            time.sleep(0.6)
            guard = d.js("document.documentElement.classList.contains('no-doc-scroll')")
            # the drag starts in the real start zone: the screen edge in one pane (< 720 px), the memory card's edge beside the
            # chat list on wider screens (edge-swipe.ts zoneFor('memory')); it stays on screen
            x0 = EDGE_X + (d.js(START_JS % 'memory') or 0)
            d.drag_from(x0, size[1] / 2, min(DRAG * size[0], size[0] - x0 - 8), 0, steps=12)
            if not until(d, "!document.querySelector('.ai-memwrap') && !!document.querySelector('.ai-conv')", 4.0):
                p.append('the memory view did not swipe back to the chat (page guard %s)' % guard)
            time.sleep(0.4)
            left_clean(d, 'memory swipe', p)
            # on the chat page itself the left edge moves nothing
            ref = st(d)
            still(d, 'AI chat left edge', p, EDGE_X, size[1] / 2, DRAG * size[0], 0, ref)
    finally:
        reset(d)
    verdict(rc, 'W-V33-MEM', 'ai', 'memory-swipe', 'sam', lang, theme, size, d, p,
            'the memory view swipes back to the chat under the AI page touch guard; the chat page itself does not move')


# ------------------------------------------------------------------------------------------------ registration
def case_sizes(rc, sizes, ok=None):
    """The sizes of one case. Pinned: --full does not widen a case to the whole matrix (each case is written for its own
    sizes, and 320x568 / 1024x768 are not in the matrix at all); --widths replaces them, minus the sizes the case cannot run at."""
    if rc.args.widths:
        return [s for s in rc.args.widths if ok is None or ok(tuple(s))]
    return list(sizes)


def cases(rc, cid, page, fn, sizes, themes=None, extra=None, ok=None):
    if not rc.want(cid) or not rc.walk.wants_page(page):
        return
    for lang in rc.langs(LANGS):
        for theme in (themes or rc.themes(['light'])[:1]):
            for size in case_sizes(rc, sizes, ok):
                for x in (extra or [None]):
                    if x is None:
                        rc.guard(cid, page, fn, rc, lang, theme, size)
                    else:
                        rc.guard(cid, page, fn, rc, lang, theme, size, x)


def g_v33(rc):
    cases(rc, 'W-V33-MODE', 'records', mode_case, [PHONE])
    cases(rc, 'W-V33-H1', 'records', h1_case, [PHONE], extra=['ios', 'android', 'desktop'])
    cases(rc, 'W-V33-SW', 'records', swipe_case, IOS_SIZES)
    cases(rc, 'W-V33-NS', 'records', ns_case, [PHONE])
    cases(rc, 'W-V33-AB', 'records', ab_case, [PHONE])
    cases(rc, 'W-V33-DT', 'records', dt_case, [DESKTOP])
    cases(rc, 'W-V33-FT', 'records', ft_case, [PHONE], extra=['ios', 'android'])
    cases(rc, 'W-V33-CSS', 'quiz', css_case, [PHONE])
    cases(rc, 'W-V33-BK', 'records', bk_case, [SMALL, PHONE, (844, 390)])
    cases(rc, 'W-V33-TAP', 'records', tap_case, [PHONE])
    cases(rc, 'W-V33-DLG', 'records', dlg_case, [PHONE], extra=['ios', 'android'])
    # the viewer's chat is its own level in one pane only (below 720 px); from 720 px the first Esc closes the sheet
    cases(rc, 'W-V33-ESC', 'ai-settings', esc_case, [PHONE], extra=['tab', 'desktop'], ok=lambda s: s[0] < 720)
    cases(rc, 'W-V33-SCR', 'users', scr_case, [PHONE], extra=['tab', 'ios'])
    cases(rc, 'W-V33-FOC', 'records', foc_case, [PHONE], extra=['tab', 'ios'])
    cases(rc, 'W-V33-TB', 'quiz', tb_case, [PHONE])
    cases(rc, 'W-V33-MEM', 'ai', mem_case, [PHONE])


GROUPS_V33 = [g_v33]
