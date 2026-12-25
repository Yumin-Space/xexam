# -*- coding: utf-8 -*-
"""v3.8 checks: what a person sees first of the new version. Made-up data only.

  W-V38-RES  result       portrait phones: the main steps (v3.9: the wrong ones again, another set) fill the lines above, the three other steps
                          stand below them as equal keys with their name, the review filter on one line; the round question-number button comes with the scroll and jumps to a question
  W-V38-NEXT quiz         a practice question checked: Next takes the main look from the greyed Check answer; an option whose tags fit beside
                          its text keeps its height, and the text its place; the verdict stands above the bar; on a computer the bar with
                          Next is in the window
  W-V38-RAIL quiz         1366x700, 51 questions: the answer sheet fits the window and shows the current tile, its filter stays
  W-V38-GO   study        phones, v3.9: with nothing ticked the bar holds "Same as last time" and two grey buttons, no options; with a bank ticked
                          Count, Shuffle and Time limit are one line; a tap on Time limit brings suggested minutes between - and + keys and no
                          keyboard; the keys change them, typed minutes stay, no explanation covers the bar; nothing is cut
  W-V38-CK   study        a partly ticked bank has a visible mark, a ticked one too, an empty one an outline (light and dark)
  W-V38-UPD  home, ai     the line about a new version: one line block above the page, its reload and close buttons in reach, closed it stays away
  W-V38-BAR  banks        phones: no toolbar while nothing is ticked; with the last bank ticked it stands at the bottom of the screen, whole,
                          with every button in reach, and the ticked row above it; Clear takes it away
  W-V38-TOAST users       a message while a dialog is open lies above the dialog and not on its buttons, and is back on the page afterwards
  W-V38-TABS ai-settings  the tab row: icon and label inside their tab, one row, nothing past the screen; a model row that follows the default
                          shows no greyed field on a phone
  W-V38-LOG  logs         more than 20 entries: page 2 stays over the menu, a half-typed number of days stays over a refresh, and
                          the buttons keep the focus after Enter

Registered in checks.py (GROUPS_V38_LOOK); run alone with --only 'W-V38-RES,W-V38-NEXT,...'.
"""
import json
import time

import seed
from checks import SETUP, TICK_ONE_JS, goto, make_result, phone, portrait_phone, start_quiz, until, W
from checks_v13 import verdict
from checks_v22 import js
from checks_v31_push import CONFIRM, reveal_user
from checks_v33 import cases

TINY, SMALL, PHONE, SHORT, LAND = (320, 640), (360, 740), (393, 852), (375, 667), (844, 390)
WINDOW, DESKTOP = (1366, 768), (1280, 800)

# text of a control that does not fit into it, or a control outside the screen; `cut` and `out` of a list of elements
FIT = """
const shown = (e) => vis(e) && e.getBoundingClientRect().width > 1.5;
const cut = (e) => [e, ...e.querySelectorAll('span')].some((x) => shown(x) && getComputedStyle(x).display !== 'inline' && !x.closest('.sr-only, .tip') && x.scrollWidth > x.clientWidth + 1);
const out = (e) => { const r = e.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; };
const side = () => document.documentElement.scrollWidth - innerWidth;
"""


SAFE = "(() => { const e = document.createElement('i'); e.style.cssText = 'position:fixed;padding-bottom:env(safe-area-inset-bottom)'; document.body.append(e); const v = parseFloat(getComputedStyle(e).paddingBottom) || 0; e.remove(); return v })()"


def enter(d):
    """A press of Enter that also works the focused button"""
    for kind, extra in (('keyDown', {'text': '\r', 'unmodifiedText': '\r'}), ('keyUp', {})):
        d.cdp.call('Input.dispatchKeyEvent', type=kind, key='Enter', code='Enter', windowsVirtualKeyCode=13, **extra)


def small(d, within):
    """The controls inside `within` whose tap area is under 44 px (touch sizes)"""
    return W(d, 'audit', {'touch': True, 'within': within})['small']


# ------------------------------------------------------------------------------------------------ W-V38-RES
RES_JS = FIT + """
const main = [...document.querySelectorAll('.score .res-main > .btn')], keys = [...document.querySelectorAll('.score .acts .res-act')];
const score = document.querySelector('.score').getBoundingClientRect(), k = keys.map(box), lb = keys.map((e) => e.querySelector('.lbl'));
const seg = [...document.querySelectorAll('.rvhead .seg button')];
return {main: main.map(box), solid: main.filter((e) => e.matches('.primary')).length, first: main.length > 0 && main[0].matches('.primary'), mainCut: main.filter((e) => cut(e) || out(e)).map((e) => e.innerText), inner: score.width, keys: k, names: lb.map((e) => shown(e) ? e.textContent.trim() : ''),
  out: keys.filter((e, i) => { const r = lb[i].getBoundingClientRect(); return r.left < k[i].l - 0.5 || r.right > k[i].r + 0.5 || r.bottom > k[i].b + 0.5; }).length,
  over: overlaps([...main, ...keys]), seg: seg.map(box), segCut: seg.filter((e) => cut(e) || out(e)).map((e) => e.innerText), side: side()};"""


def res_case(rc, lang, theme, size):
    d = rc.dev('riley', lang, theme, size)
    make_result(d, 12)
    p = []
    if not until(d, "document.querySelector('.page-result .score .acts .res-act')", 8):
        p.append('no result page')
        return verdict(rc, 'W-V38-RES', 'result', 'steps', 'riley', lang, theme, size, d, p, '')
    r = js(d, RES_JS)
    k = r['keys']
    if len(k) != 3 or not all(r['names']):
        p.append('%d keys with the names %s, expected three with a name' % (len(k), r['names']))
    if max(x['t'] for x in k) - min(x['t'] for x in k) > 1 or max(x['w'] for x in k) - min(x['w'] for x in k) > 2:
        p.append('the keys are not one row of equal keys: %s' % [(round(x['t']), round(x['w'])) for x in k])
    if min(x['h'] for x in k) < 55.5:
        p.append('a key is %d px high' % min(x['h'] for x in k))
    # one coloured button, the first; with another one beside it (or under it, where the labels need the room) the lines are full
    lines = {}
    for x in r['main']:
        lines.setdefault(round(x['t']), []).append(x)
    full = [abs(min(x['l'] for x in ln) - k[0]['l']) <= 1 and abs(max(x['r'] for x in ln) - k[-1]['r']) <= 1 for ln in lines.values()]
    if not r['main'] or max(x['b'] for x in r['main']) > k[0]['t'] + 0.5 or not all(full):
        p.append('the main steps are not full lines above the keys (%s)' % [[round(x[c]) for c in 'ltrb'] for x in r['main']])
    if r['solid'] != 1 or not r['first'] or r['mainCut'] or min(x['h'] for x in r['main']) < 47.5:
        p.append('the main steps: %d coloured, the first one is %s, cut %s, %d px high' % (r['solid'], r['first'], r['mainCut'], min(x['h'] for x in r['main'])))
    if r['out'] or r['over']:
        p.append('a name leaves its key (%d), overlap %s' % (r['out'], r['over']))
    if max(x['t'] for x in r['seg']) - min(x['t'] for x in r['seg']) > 1 or max(x['h'] for x in r['seg']) > 46 or r['segCut']:
        p.append('the review filter is not one line of whole names (cut: %s)' % r['segCut'])
    if r['side'] > 1:
        p.append('the page is %d px too wide' % r['side'])
    p += ['small: ' + x for x in small(d, '.score') + small(d, '.rvhead')]
    # the round button
    d.js("[...document.querySelectorAll('.rvhead .seg button')].pop().click(); 1")
    time.sleep(0.4)
    d.js("document.querySelectorAll('.rvlist > .rv')[5].scrollIntoView({block: 'center'}); 1")
    if not until(d, "document.querySelector('.rec-fab.show')", 5):
        p.append('no question-number button after scrolling down')
    else:
        time.sleep(0.4)
        p += ['the round button: ' + x for x in small(d, '.rec-fab')]
        d.tap_sel('.rec-fab', wait=0.6)
        n = d.js("document.querySelectorAll('dialog[open] .strip button').length")
        if n != 12:
            p.append('the round button opened %d question numbers' % n)
        else:
            d.js("document.querySelectorAll('dialog[open] .strip button')[8].click(); 1")
            time.sleep(1.2)
            t = d.js("document.getElementById('rv-8').getBoundingClientRect().top")
            if d.js("!!document.querySelector('dialog[open]')") or not 0 <= t < size[1] * 0.5:
                p.append('question 9 stands at %d px after a tap on its number' % t)
    verdict(rc, 'W-V38-RES', 'result', 'steps', 'riley', lang, theme, size, d, p,
            '%d main step(s) on %d full line(s), three equal keys %s, filter on one line, the round button jumps' % (len(r['main']), len(lines), ' / '.join(r['names'])))


# ------------------------------------------------------------------------------------------------ W-V38-NEXT
# Every option: its box, where its text starts, and the room right of the last line of the text (without the "ab" mark)
OPTS_JS = """const opts = [...document.querySelectorAll('.opts > *')].map((li) => li.matches('.opt') ? li : li.querySelector('.opt')).filter(Boolean);
return opts.map((o) => { const t = o.querySelector('.t'), w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT), rs = [];
  while (w.nextNode()) { if (w.currentNode.parentElement.closest('.strike-mark, .sr-only') || !w.currentNode.data.trim()) continue; const r = document.createRange(); r.selectNodeContents(w.currentNode); rs.push(...r.getClientRects()); }
  const b = o.getBoundingClientRect(), last = rs[rs.length - 1], tags = o.querySelector('.tags'), pad = parseFloat(getComputedStyle(o).paddingRight);
  return {top: b.top + scrollY, h: b.height, x: rs[0].left, y: rs[0].top - b.top, room: b.right - pad - last.right, tags: tags && tags.children.length ? tags.getBoundingClientRect().width : 0}; });"""
BAR_JS = """const q = (a) => document.querySelector('.pfoot [data-act="' + a + '"]'), n = q('next'), c = q('check'), bar = document.querySelector('.pfoot').getBoundingClientRect();
const v = document.querySelector('[data-focus="q-verdict"]'); const vr = v && v.getBoundingClientRect();
return {next: n ? n.classList.contains('primary') : null, nextOff: n ? n.disabled : null, nextIn: n ? n.getBoundingClientRect().bottom <= innerHeight && n.getBoundingClientRect().top >= 0 : null,
  check: c ? c.classList.contains('primary') && !c.disabled : null, prim: document.querySelectorAll('.pfoot .btn.primary:not(:disabled)').length,
  bg: n ? getComputedStyle(n).backgroundColor : '', verdict: vr ? [vr.top, vr.bottom] : null, bar: [bar.top, bar.bottom], h: innerHeight};"""


def next_case(rc, lang, theme, size):
    d = rc.dev('riley', lang, theme, size)
    start_quiz(d, 'practice')
    p, tagged, grown = [], 0, 0
    for i in range(4):
        # questions with options only (a yes / no question has a table of its own)
        if not until(d, "document.querySelector('.opts .opt')", 0.5):
            d.js("document.querySelector('.pfoot [data-act=next]').click(); 1")
            time.sleep(0.4)
            continue
        d.js('window.scrollTo(0, 0); window.__answer(%s)' % ('true' if i % 2 else 'false'))
        time.sleep(0.3)
        a, bar0 = js(d, OPTS_JS), js(d, BAR_JS)
        if bar0['next'] or not bar0['check']:
            p.append('question %d before the check: Next has the main look %s, Check answer has it %s' % (i + 1, bar0['next'], bar0['check']))
        d.tap_sel('.pfoot [data-act="check"]', wait=1.0)
        b, bar1 = js(d, OPTS_JS), js(d, BAR_JS)
        if bar1['next'] is not True or bar1['nextOff'] or bar1['prim'] != 1:
            p.append('question %d after the check: Next has the main look %s (greyed %s), %d main buttons' % (i + 1, bar1['next'], bar1['nextOff'], bar1['prim']))
        if not bar1['nextIn']:
            p.append('question %d: Next is outside the window' % (i + 1))
        v = bar1['verdict']
        if not v or v[1] > bar1['bar'][0] + 0.5 or v[0] < 0:
            p.append('question %d: the verdict %s is not above the bar at %d' % (i + 1, v and [round(x) for x in v], bar1['bar'][0]))
        for k, (x, y) in enumerate(zip(a, b)):
            tagged += y['tags'] > 0
            if y['tags'] and x['room'] < y['tags'] + 13:
                grown += 1                  # no room beside the text: the tags go under it
            elif abs(x['h'] - y['h']) > 1:
                p.append('question %d, option %s: %d px high before the check, %d after' % (i + 1, 'ABCDEFGH'[k], x['h'], y['h']))
            if abs(x['x'] - y['x']) > 1.5 or abs(x['y'] - y['y']) > 1.5:
                p.append('question %d, option %s: the text moved by %.1f / %.1f px' % (i + 1, 'ABCDEFGH'[k], y['x'] - x['x'], y['y'] - x['y']))
        d.js("document.querySelector('.pfoot [data-act=next]').click(); 1")
        time.sleep(0.4)
    if not tagged:
        p.append('no option with a tag was seen')
    verdict(rc, 'W-V38-NEXT', 'quiz', 'checked', 'riley', lang, theme, size, d, p,
            'Next is the main button after a check, verdict above the bar, %d tagged options (%d without room beside the text)' % (tagged, grown))


# ------------------------------------------------------------------------------------------------ W-V38-RAIL
RAIL_JS = """const b = document.querySelector('.rail-body').getBoundingClientRect(), t = document.querySelector('.rail .tile.cur').getBoundingClientRect(), r = document.querySelector('.rail').getBoundingClientRect();
return {cur: document.querySelector('.rail .tile.cur').textContent.trim(), tile: [t.top, t.bottom], body: [b.top, b.bottom], rail: [r.top, r.bottom], h: innerHeight,
  chip: (document.querySelector('.rail .sheet-chip[aria-pressed="true"]') || {dataset: {}}).dataset.focus, y: scrollY};"""


def rail_case(rc, lang, theme, size):
    d = rc.dev('riley', lang, theme, size)
    start_quiz(d, 'exam', 51)
    p = []

    def look(what):
        r = js(d, RAIL_JS)
        if r['rail'][1] > r['h'] + 0.5 or r['rail'][0] < -0.5:
            p.append('%s: the answer sheet %s is higher than the window (%d)' % (what, [round(x) for x in r['rail']], r['h']))
        if r['tile'][0] < r['body'][0] - 0.5 or r['tile'][1] > r['body'][1] + 0.5:
            p.append('%s: tile %s is outside the sheet %s' % (what, [round(x) for x in r['tile']], [round(x) for x in r['body']]))
        return r

    look('question 1')
    n = d.js("document.querySelectorAll('.rail .tile').length")
    k = min(46, n - 2)
    d.js("document.querySelectorAll('.rail .tile')[%d].click(); 1" % k)
    time.sleep(0.6)
    if look('question %d' % (k + 1))['cur'] != str(k + 1):
        p.append('tile %d did not open its question' % (k + 1))
    d.js("document.querySelector('.rail [data-focus=\"chip-open\"]').click(); document.activeElement.blur(); 1")
    time.sleep(0.3)
    d.key('ArrowRight', 'ArrowRight', 39)
    time.sleep(0.6)
    r = look('the next question')
    if r['cur'] != str(k + 2) or r['chip'] != 'chip-open':
        p.append('after the arrow key: question %s, the filter is %s' % (r['cur'], r['chip']))
    verdict(rc, 'W-V38-RAIL', 'quiz', 'answer-sheet', 'riley', lang, theme, size, d, p, 'the sheet fits the window, shows tiles %d and %d, and keeps its filter' % (k + 1, k + 2))


# ------------------------------------------------------------------------------------------------ W-V38-GO
GO_JS = FIT + """const q = (s) => document.querySelector(s), bar = box(q('.home-go')), f = q('#home-limit-min');
const parts = ['.home-again', '.home-scope:not(.sr-only)', '.home-count', '.home-shuffle', '.home-limit', '.home-go-exam', '.home-go-practice'].filter((s) => q(s) && shown(q(s)));
const mid = (s) => { const r = box(q(s)); return (r.t + r.b) / 2; }, inBar = (r) => r.l >= bar.l - 0.5 && r.r <= bar.r + 0.5 && r.t >= bar.t - 0.5 && r.b <= bar.b + 0.5;
return {parts, mids: ['.home-count', '.home-shuffle', '.home-limit'].filter((s) => parts.includes(s)).map(mid), bar, inBar: parts.every((s) => inBar(box(q(s)))),
  // (the bank names in "Same as last time" may end in dots; its title and its number may not)
  over: overlaps(parts.map(q)), cut: ['.home-again-t b', '.home-again-n', ...parts.filter((s) => s !== '.home-again')].filter((s) => q(s) && cut(q(s))), off: ['.home-go-exam', '.home-go-practice'].every((s) => q(s).disabled),
  again: shown(q('.home-again') || bar) ? box(q('.home-again')).h : 0,
  field: shown(f) && f.getBoundingClientRect().right <= innerWidth, minutes: f.value, on: q('#home-limit-on').checked, focus: document.activeElement && document.activeElement.id,
  tip: [...document.querySelectorAll('.hold-tip-on, .tip-open')].length, h: innerHeight, side: side()};"""


def go_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    goto(d, SETUP)
    until(d, "document.querySelector('.home-go') && document.querySelector('.home-picklist input[type=checkbox]')", 10)
    p = []

    def look(what):
        r = js(d, GO_JS)
        for bad, why in ((r['bar']['b'] > r['h'] + 0.5, 'the bar ends %d px under the screen' % (r['bar']['b'] - r['h'])), (not r['inBar'], 'something sticks out of the bar'),
                         (r['over'], 'overlap %s' % r['over']), (r['cut'], 'cut: %s' % r['cut']), (r['side'] > 1, 'the page is %d px too wide' % r['side'])):
            if bad:
                p.append('%s: %s' % (what, why))
        return r

    def high(r):
        return r['bar']['h'] - safe

    safe = d.js(SAFE)
    z = look('nothing ticked')
    if z['parts'] != ['.home-again', '.home-go-exam', '.home-go-practice'] or not z['off'] or z['again'] < 47.5:
        p.append('nothing ticked: the bar shows %s, both buttons grey %s, "Same as last time" is %d px high' % (z['parts'], z['off'], z['again']))
    p += ['small: ' + x for x in small(d, '.home-go')]
    d.js(TICK_ONE_JS)
    time.sleep(0.5)
    a = look('a bank ticked')
    if len(a['mids']) != 3 or max(a['mids']) - min(a['mids']) > 2 or a['field'] or '.home-again' in a['parts'] or a['off']:
        p.append('a bank ticked: Count, Shuffle and Time limit are not one line (%s), minutes field shown %s, buttons grey %s, the bar shows %s' % (
            [round(x) for x in a['mids']], a['field'], a['off'], a['parts']))
    # the scope line, one line of options and the buttons: a second line of options would add 44 px more
    if high(a) > 180:
        p.append('the start bar is %d px high' % high(a))
    p += ['small: ' + x for x in small(d, '.home-go')]
    d.tap_sel('.home-limit-on', wait=0.6)
    b = look('time limit ticked')
    if not b['on'] or not b['field'] or not b['minutes'].isdigit() or b['focus'] == 'home-limit-min' or b['tip']:
        p.append('a tap on Time limit: ticked %s, minutes field shown %s with "%s", the cursor is in %s, %d explanations are open' % (b['on'], b['field'], b['minutes'], b['focus'], b['tip']))
    p += ['small: ' + x for x in small(d, '.home-go')]
    d.tap_sel('#home-limit-more', wait=0.3)
    more = look('after +')['minutes']
    d.tap_sel('#home-limit-less', wait=0.3)
    less = look('after -')['minutes']
    if not int(more) > int(b['minutes']) or less != b['minutes']:
        p.append('the keys make %s of %s minutes, then %s' % (more, b['minutes'], less))
    d.tap_sel('#home-limit-min', wait=0.4)
    d.js("document.getElementById('home-limit-min').select(); 1")
    d.type('45')
    time.sleep(0.9)
    c = look('typed')
    if c['minutes'] != '45' or c['tip'] or c['focus'] != 'home-limit-min':
        p.append('typed 45: the field says %r, the cursor is in %s, %d explanations are open' % (c['minutes'], c['focus'], c['tip']))
    d.tap_sel('.home-limit-on', wait=0.4)
    if look('unticked')['field']:
        p.append('the minutes field stays after the tick is taken away')
    verdict(rc, 'W-V38-GO', 'study', 'start-bar', 'lee', lang, theme, size, d, p, 'bar %d px with nothing ticked, %d px with one line of options, %d px with %s suggested minutes' % (high(z), high(a), high(b), b['minutes']))


# ------------------------------------------------------------------------------------------------ W-V38-CK
CK_JS = """const look = (e) => { const c = getComputedStyle(e), m = getComputedStyle(e, '::before'); return {own: c.appearance, bg: c.backgroundColor, line: c.borderTopColor, wide: parseFloat(c.borderTopWidth),
  mark: m.backgroundColor, shown: m.transform === 'none' && parseFloat(m.width) >= 10, mask: m.maskImage || m.webkitMaskImage}; };
const b = document.querySelectorAll('.home-bank')[%d], c = b.querySelector('.home-bankhead input'), s = b.querySelectorAll('.home-sheetrow input');
const cat = b.closest('.home-cat') && document.querySelector('.home-catbox:indeterminate');
return {bank: look(c), part: c.indeterminate, sheet: look(s[0]), empty: look(s[1]), card: getComputedStyle(document.querySelector('.home-setup')).backgroundColor, cat: cat ? look(cat) : null};"""


def ck_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    goto(d, SETUP)
    until(d, "document.querySelector('.home-picklist input[type=checkbox]')", 10)
    i = d.js("[...document.querySelectorAll('.home-bank')].findIndex((b) => b.querySelectorAll('.home-sheetrow input').length > 1)")
    p = []
    if i < 0:
        p.append('no bank with two sheets')
    else:
        # its sheets are shown: a box that is folded away has no look
        d.js("(() => { const b = document.querySelectorAll('.home-bank')[%d], x = b.querySelector('.home-expand'); if (x.getAttribute('aria-expanded') !== 'true') x.click(); b.querySelector('.home-sheetrow input').click(); return 1 })()" % i)
        time.sleep(0.5)
        r = js(d, CK_JS % i)
        if not r['part']:
            p.append('one of two sheets ticked, but the bank is not partly ticked')
        for what, x, dash in (('partly ticked bank', r['bank'], True), ('ticked sheet', r['sheet'], False)) + ((('partly ticked category', r['cat'], True),) if r['cat'] else ()):
            if x['own'] != 'none' or not x['shown'] or x['mark'] == x['bg'] or ('6h6.8' in x['mask']) != dash:
                p.append('%s: no visible mark (%s)' % (what, {k: v if k != 'mask' else v[-40:] for k, v in x.items()}))
        if r['empty']['shown'] or r['empty']['wide'] < 1 or r['empty']['line'] == r['card']:
            p.append('an empty box has no outline: %s on %s' % (r['empty'], r['card']))
    verdict(rc, 'W-V38-CK', 'study', 'tick-boxes', 'lee', lang, theme, size, d, p, 'dash on a partly ticked box, tick on a ticked one, outline on an empty one')


# ------------------------------------------------------------------------------------------------ W-V38-UPD
# The page asks for index.html and gets one with another entry script, which this browser tab was "reloaded for" already: so the page
# offers the reload in its line instead of doing it
NEW_VERSION_JS = """(async () => { const s = '/assets/index-WalkNew1.js', of = window.fetch; sessionStorage.setItem('xexam.reloadedFor.v1', s);
  window.fetch = async (u, o) => String((u && u.url) || u).endsWith('/index.html') ? new Response('<script type="module" crossorigin src="' + s + '"></' + 'script>', {status: 200}) : of(u, o);
  window.dispatchEvent(new Event('vite:preloadError', {cancelable: true})); await new Promise((r) => setTimeout(r, 900)); window.fetch = of; return !!document.querySelector('.upd-bar'); })()"""
UPD_JS = FIT + """const bars = [...document.querySelectorAll('.upd-bar')].filter(vis); if (bars.length !== 1) return {n: bars.length};
const b = bars[0], r = box(b), top = document.querySelector('.topbar'), t = top && vis(top) ? box(top) : null, next = b.nextElementSibling ? box(b.nextElementSibling) : null, comp = document.querySelector('.ai-composer');
return {n: 1, box: r, under: !t || r.t >= t.b - 0.5, above: !next || next.t >= r.b - 0.5, cut: [...b.children].filter((e) => cut(e) || out(e)).map(nm), over: overlaps([...b.children]),
  inside: r.t >= 0 && r.b <= innerHeight, side: side(), comp: comp && vis(comp) ? box(comp).b - innerHeight : 0, doc: document.documentElement.scrollHeight - innerHeight, lock: document.documentElement.classList.contains('no-doc-scroll')};"""


def upd_case(rc, lang, theme, size, page):
    d = rc.dev('sam', lang, theme, size)
    goto(d, {'home': '#/', 'ai': '#/ai'}[page], 2.0)
    p = []
    if not d.js(NEW_VERSION_JS):
        p.append('no line although index.html names another script')
    else:
        time.sleep(0.4)
        r = js(d, UPD_JS)
        if r['n'] != 1:
            p.append('%d lines' % r['n'])
        else:
            for bad, why in ((not r['inside'] or not r['under'] or not r['above'], 'the line is not between the top bar and the page (%s)' % r['box']), (r['cut'], 'cut or off the screen: %s' % r['cut']),
                             (r['over'], 'overlap %s' % r['over']), (r['side'] > 1, 'the page is %d px too wide' % r['side']), (r['comp'] > 0.5, 'the message box ends %d px under the screen' % r['comp']),
                             (r['lock'] and r['doc'] > 1, 'the locked page became %d px too high' % r['doc']), (r['box']['h'] > 110, 'the line is %d px high' % r['box']['h'])):
                if bad:
                    p.append(why)
            if phone(size):
                p += ['small: ' + x for x in small(d, '.upd-bar')]
        d.tap_sel('#upd-close', wait=0.5)
        if d.js("!!document.querySelector('.upd-bar')"):
            p.append('the close button leaves the line')
    verdict(rc, 'W-V38-UPD', page, 'update-line', 'sam', lang, theme, size, d, p, 'one line above the page, reload and close in reach, closed it is gone')
    d.js("sessionStorage.removeItem('xexam.reloadedFor.v1'); 1")
    d.reload(1.0)


# ------------------------------------------------------------------------------------------------ W-V38-BAR
SEL_JS = FIT + """const b = document.querySelector('.bk-selbar'); if (!b || !b.getClientRects().length) return null; const r = box(b), bs = [...b.querySelectorAll('button')].filter(vis);
return {box: r, h: innerHeight, on: b.classList.contains('on'), out: [b, ...bs].filter(out).map(nm), cut: bs.filter(cut).map((e) => e.textContent), rows: [...new Set(bs.map((e) => Math.round(box(e).t + box(e).h / 2)))].length,
  low: bs.filter((e) => box(e).h < 43.5).map((e) => e.textContent), over: overlaps([b.querySelector('.bk-selcount'), ...bs]), n: bs.length, side: side(),
  hit: bs.filter((e) => { const c = box(e), x = document.elementFromPoint((c.l + c.r) / 2, (c.t + c.b) / 2); return !x || !(e.contains(x) || (x.closest('.has-tip') && x.closest('.has-tip').contains(e))); }).map((e) => e.textContent)};"""


def bar_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    goto(d, '#/banks')
    until(d, "document.querySelector('.bk-bank .bk-box')", 15)
    time.sleep(0.6)
    p = []
    if js(d, SEL_JS):
        p.append('the toolbar is there with nothing ticked')
    if not d.js("(document.querySelector('.bk-selhint') || {textContent: ''}).textContent.trim()"):
        p.append('no line that says what the tick boxes are for')
    n = d.js("document.querySelectorAll('.bk-bank .bk-bankhead .bk-box').length")
    d.tap_sel('.bk-bank .bk-bankhead .bk-box', n - 1, 0.6)
    r, safe = js(d, SEL_JS), d.js(SAFE)
    if not r or not r['on']:
        p.append('no toolbar after the last bank was ticked')
    else:
        row = d.js("(() => { const b = [...document.querySelectorAll('.bk-bank .bk-bankhead .bk-box')].pop().getBoundingClientRect(); return b.bottom })()")
        for bad, why in ((r['box']['b'] > r['h'] + 0.5 or r['box']['t'] < 0, 'the toolbar %s..%s is not whole on the screen (%d)' % (round(r['box']['t']), round(r['box']['b']), r['h'])),
                         (row > r['box']['t'] + 0.5, 'the ticked box lies behind the toolbar'), (r['out'], 'off the screen: %s' % r['out']), (r['cut'], 'cut: %s' % r['cut']), (r['low'], 'under 44 px: %s' % r['low']),
                         (r['over'], 'overlap %s' % r['over']), (r['hit'], 'covered: %s' % r['hit']), (r['n'] < 4, 'only %d buttons' % r['n']), (r['side'] > 1, 'the page is %d px too wide' % r['side']),
                         (size[1] < 500 and r['rows'] > 1, 'on its side the toolbar has %d rows' % r['rows']), (r['box']['h'] - safe > 112, 'the toolbar is %d px high' % (r['box']['h'] - safe))):
            if bad:
                p.append(why)
        # it stays while the list is in view, also from the top of the list (a list shorter than the screen ends with it)
        d.js("document.querySelector('.bk-banks').scrollIntoView({block: 'start'}); 1")
        time.sleep(0.4)
        top = js(d, SEL_JS)
        end = d.js("document.querySelector('.bk-list').getBoundingClientRect().bottom")
        if not top or abs(top['box']['b'] - min(top['h'], end)) > 2:
            p.append('at the top of the list the toolbar is not at the bottom of the screen (%s, the list ends at %d)' % (top and top['box'], end))
        d.tap_sel('.bk-selclear', wait=0.5)
        if js(d, SEL_JS):
            p.append('Clear leaves the toolbar')
    verdict(rc, 'W-V38-BAR', 'banks', 'selection-bar', 'admin', lang, theme, size, d, p, 'only with a tick, whole at the bottom of the screen (%d px), every button in reach' % (r['box']['h'] if r else 0))


# ------------------------------------------------------------------------------------------------ W-V38-TOAST
TOAST_JS = """const t = document.getElementById('toast'), g = [...document.querySelectorAll('dialog[open]')].pop(); if (!t.classList.contains('show')) return null;
const r = box(t), a = g && g.querySelector('.acts'), ar = a ? box(a) : null, l = t.style.pointerEvents; t.style.pointerEvents = 'auto'; const x = document.elementFromPoint((r.l + r.r) / 2, (r.t + r.b) / 2); t.style.pointerEvents = l;
return {text: t.textContent, inDialog: !!g && g.contains(t), seen: x === t, box: r, inside: inView(r), onActs: !!ar && r.b > ar.t + 0.5 && r.t < ar.b - 0.5 && r.l < ar.r && r.r > ar.l, h: innerHeight};"""


def toast_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    riley = rc.session('admin').user_id('riley')
    other = seed.Session(rc.walk.base)
    other.sign_in('riley', seed.DEMO_PASSWORD, device='walk-toast')
    mine = next(x['id'] for x in other.call('/api/devices')['devices'] if x.get('current'))
    goto(d, '#/users?tab=users')
    until(d, "document.querySelector('.us-row')", 15)
    reveal_user(d, 'riley', riley)
    d.tap_sel('#us-devices-%d' % riley, wait=0.6)
    p, row = [], 'dialog[open] .dv-row[data-device=\\"%d\\"] .dv-out' % mine
    if not until(d, 'document.querySelector("%s")' % row, 8):
        p.append('no sign-out button for the second device')
    else:
        d.js('document.querySelector("%s").click(); 1' % row)
        until(d, "document.querySelectorAll('dialog[open]').length > 1", 4)
        d.js(CONFIRM)
        until(d, "document.querySelector('#toast.show')", 6, 0.05)
        time.sleep(0.25)
        t = js(d, TOAST_JS)
        if not t:
            p.append('no message after the sign-out')
        elif not t['inDialog'] or not t['seen'] or not t['inside'] or not t['text'].strip() or (phone(size) and t['onActs']):
            p.append('the message %r: in the dialog %s, on top %s, inside the screen %s, on the buttons %s' % (t['text'], t['inDialog'], t['seen'], t['inside'], t['onActs']))
        time.sleep(3)
        if d.js("document.getElementById('toast').classList.contains('show') || document.getElementById('toast').parentElement !== document.body"):
            p.append('the message is not back on the page after its time')
    d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
    verdict(rc, 'W-V38-TOAST', 'users', 'dialog-message', 'admin', lang, theme, size, d, p, 'the message lies above the dialog and clear of its buttons')


# ------------------------------------------------------------------------------------------------ W-V38-TABS
TABS_JS = FIT + """const row = document.querySelector('.ais-tabs'), rr = box(row), bs = [...row.querySelectorAll('button')], bad = [];
for (const b of bs) { const o = box(b); if (o.r > Math.min(rr.r, innerWidth) + 1) bad.push(b.id + ' ends past the row');
  for (const e of b.querySelectorAll('svg, span')) { if (!shown(e) || e.closest('.sr-only')) continue; const r = box(e); if (r.l < o.l - 0.5 || r.r > o.r + 0.5 || r.t < o.t - 0.5 || r.b > o.b + 0.5) bad.push(b.id + ': ' + e.tagName + ' sticks out'); } }
const f = [...document.querySelectorAll('.ais-slot.follows .ais-combo')];
return {n: bs.length, bad, rows: [...new Set(bs.map((b) => Math.round(box(b).t)))].length, over: overlaps(bs), hidden: row.scrollWidth - row.clientWidth, low: bs.filter((b) => box(b).h < 43.5).length,
  follows: f.length, greyed: f.filter(vis).length, side: side()};"""


def tabs_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    goto(d, '#/ai-settings')
    until(d, "document.querySelector('.ais-tabs button') && document.querySelector('.ais-slot')", 12)
    time.sleep(1.0)
    r, p = js(d, TABS_JS), []
    for bad, why in ((r['n'] != 5, '%d tabs' % r['n']), (r['bad'], '; '.join(r['bad'])), (r['rows'] != 1, '%d rows' % r['rows']), (r['over'], 'overlap %s' % r['over']), (r['hidden'] > 1, '%d px of the row are out of sight' % r['hidden']),
                     (phone(size) and r['low'], '%d tabs under 44 px' % r['low']), (r['side'] > 1, 'the page is %d px too wide' % r['side']),
                     (size[0] <= 520 and r['greyed'], '%d rows that follow the default show a greyed model field' % r['greyed'])):
        if bad:
            p.append(why)
    verdict(rc, 'W-V38-TABS', 'ai-settings', 'tab-row', 'admin', lang, theme, size, d, p, 'five whole tabs in one row; %d rows follow the default' % r['follows'])


# ------------------------------------------------------------------------------------------------ W-V38-LOG
def log_case(rc, lang, theme, size):
    admin = rc.session('admin')
    for _ in range(12):                      # more than one page of 20 entries
        if len(admin.call('/api/activity')['entries']) > 24:
            break
        for _ in range(3):
            seed.Session(rc.walk.base).sign_in('riley', seed.DEMO_PASSWORD, device='walk-log')
    d = rc.dev('admin', lang, theme, size)
    goto(d, '#/logs')
    p = []
    if not until(d, "document.getElementById('act-next')", 12):
        p.append('no second page of entries')
    else:
        d.js("document.getElementById('act-next').scrollIntoView({block: 'center'}); 1")
        d.tap_sel('#act-next', wait=0.5)
        cur = "(document.querySelector('.act-pager [aria-current=\"page\"]') || {}).id"
        if d.js(cur) != 'act-p2':
            p.append('Next page shows %s' % d.js(cur))
        d.js("document.getElementById('menu-btn').click(); 1")
        time.sleep(0.5)
        d.js("document.getElementById('menu-btn').click(); 1")
        time.sleep(0.5)
        if d.js(cur) != 'act-p2':
            p.append('after the menu was opened and closed the list is on %s' % d.js(cur))
    # the buttons keep the focus (Enter, twice where they switch something, so everything is as it was)
    for b, times in (('act-res-fail', 1), ('act-res-all', 1), ('act-refresh', 1), ('act-pause', 2), ('act-alleye', 2)):
        if not d.js("(() => { const e = document.getElementById('%s'); if (!e) return false; e.focus(); return document.activeElement === e })()" % b):
            continue
        for _ in range(times):
            enter(d)
            time.sleep(0.7)
            if d.js('document.activeElement.id') != b:
                p.append('Enter on #%s: the focus went to %s' % (b, d.js("document.activeElement.id || document.activeElement.tagName")))
    d.js("document.getElementById('act-settings').focus(); 1")
    enter(d)
    if not until(d, "document.getElementById('act-days')", 5):
        p.append('the settings button opened no panel')
    else:
        if d.js('document.activeElement.id') not in ('act-settings', 'act-days'):
            p.append('the settings button lost the focus')
        d.js("(() => { const e = document.getElementById('act-days'); e.focus(); e.select(); return 1 })()")
        d.type('30')
        # new entries come in and the list reads itself again (every 10 s)
        seed.Session(rc.walk.base).sign_in('riley', seed.DEMO_PASSWORD, device='walk-log')
        time.sleep(11.5)
        got = d.js("[document.getElementById('act-days').value, document.activeElement.id]")
        if got != ['30', 'act-days']:
            p.append('after a refresh the number being typed is %r and the focus in %r' % tuple(got))
    verdict(rc, 'W-V38-LOG', 'logs', 'activity', 'admin', lang, theme, size, d, p, 'page 2, the focus and a half-typed number stay')


def g_v38_look(rc):
    cases(rc, 'W-V38-RES', 'result', res_case, [TINY, SMALL, PHONE], ok=lambda s: portrait_phone(s) and s[0] <= 600)
    cases(rc, 'W-V38-NEXT', 'quiz', next_case, [SMALL, SHORT, PHONE, WINDOW])
    cases(rc, 'W-V38-RAIL', 'quiz', rail_case, [(1366, 700)], ok=lambda s: s[0] > 880 and s[1] > 500)
    cases(rc, 'W-V38-GO', 'study', go_case, [SMALL, PHONE], ok=lambda s: portrait_phone(s) and 340 < s[0] <= 480)
    cases(rc, 'W-V38-CK', 'study', ck_case, [PHONE], themes=rc.args.themes or ['light', 'dark'])
    for page in ('home', 'ai'):
        if rc.want('W-V38-UPD') and rc.walk.wants_page(page):
            cases(rc, 'W-V38-UPD', page, upd_case, [SMALL, PHONE, LAND, DESKTOP], extra=[page])
    cases(rc, 'W-V38-BAR', 'banks', bar_case, [TINY, SMALL, PHONE, LAND], ok=phone)
    cases(rc, 'W-V38-TOAST', 'users', toast_case, [SMALL, DESKTOP])
    cases(rc, 'W-V38-TABS', 'ai-settings', tabs_case, [TINY, SMALL, PHONE, (768, 1024), DESKTOP])
    cases(rc, 'W-V38-LOG', 'logs', log_case, [PHONE, DESKTOP])


GROUPS_V38_LOOK = [g_v38_look]
