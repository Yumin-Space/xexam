# -*- coding: utf-8 -*-
"""v3.4 walk checks, feature B: crossing out answer options in a quiz (design: design-strike.md; owner-approved look: a small
link-like "ab" that follows the end of the option text). Page `quiz`; made-up seed only (the 51-question `Long sample bank` has
single, multi and hotspot questions and one question with long options). Exam cards are played by `riley`, practice cards by
`sam`. Sizes are pinned per case (case_sizes: --full does not widen a case, --widths replaces them); every text assertion uses
the catalog string of the run language (CI runs one language per process).

DOM contract: div.opt-row (a plain block) > button.opt (span.bubble, span.t > ... text ..., span.strike-mark[aria-hidden] "ab"
as the last child of span.t) + button.strike-btn (a sibling, absolutely placed by the page on the mark, hit box >= 40x40).

  W-V34-ST-LAY   360x740, 390x844, 440x956, 740x360, 768x1024, 1280x800, light + dark: one exam card and one practice card; on
                 every `.opts > .opt-row`: `span.strike-mark` "ab" is the last child of `.opt .t`, aria-hidden, nowrap, no pointer
                 events, one box (never split), inside the option border, after the last text character on the same line or
                 alone at the start of the next line when the line was full; `button.strike-btn` is a real sibling button, no
                 background / border, centre within 2 px of the mark centre, >= 40x40, inside its row, off the bubble, and
                 `elementFromPoint` at the mark hits it; `button.opt` spans the card content width (+-2 px, no `.has-strike-col`),
                 options do not overlap, text not clipped, no sideways scroll; the same with B struck; a made-up text grown
                 in the page until "ab" wraps (re-centred after the resize, and again after the text is restored); exam: the
                 long made-up question (wrapped options); 390x844 exam: also after turning the phone to 844x390 and back
  W-V34-ST-TOG   390x844, 360x740, 1280x800: tap "ab" of B -> `aria-pressed`, fixed label, `.is-struck`, text colour `--ink3`,
                 line-through, the border as on an open option (owner: no dashed border), slashed bubble, the mark `--print`
                 when open (v3.9: `--ink3` in the hand-written look, where nothing is blue; both looks are tried) and `--ink3` when struck
                 (owner: the whole option reads as crossed out), ~13 px, line-through ~1.5 px; again -> all restored; desktop:
                 hovering the struck option keeps its border and --ink3
  W-V34-ST-PICK  390x844: tapping the text picks, tapping "ab" strikes and never picks, tapping the option's blank area picks;
                 a key is never picked and struck at once (single: pick then strike, strike then pick; multi: strike a picked
                 key leaves the other keys picked)
  W-V34-ST-SAVE  390x844: strikes survive Save and exit + resume and a reload, are in the saved JSON, vanish with Submit; the
                 result page and a record have no "ab" / strike button
  W-V34-ST-CHK   390x844, 844x390: practice, strike B, pick A, check: no `.strike-mark` / `.strike-btn` / `.is-struck` in the
                 card, answer colours, the effect ran, the verdict in view, AI+ dock under the card, options keep the full
                 width (same width as before the check, card content width, no `.has-strike-col`)
  W-V34-ST-HS    390x844: a hotspot question has no `.strike-mark` / `.strike-btn`
  W-V34-ST-HAND  390x844, 360x740: the look switched with the top-bar switch (#hand-btn) on / off: the mark keeps the UI
                 font (same family in both modes, never the hand face), every row still lines up (the LAY row rules), the
                 struck text keeps its font and the line
  W-V34-ST-KEY   1280x800: Shift+B toggles the strike, B picks, Shift+B on the picked B un-picks it, a repeated key is ignored,
                 the tip of the "ab" (keyboard focus) names Shift+B (v3.9: the line of key hints under the answer sheet is gone)
  W-V34-ST-A11Y  390x844, 1280x800: label per key, aria-pressed false / true, the mark aria-hidden and no button inside
                 `.opt`, the struck option's text includes `quiz.struck`, Tab order option -> strike -> next option, the
                 keyboard focus ring is drawn around the "ab" only (not the 40 px box, none without focus), forced colours: the
                 mark is LinkText and the struck state still shows, (desktop) after ArrowRight the focus is on the text of the
                 next question and the next Tab is its first option (v3.8), a time-up session cannot be struck

Hooks (also in README.md): `.opt-row`, `.strike-btn`, `.strike-mark`, `.is-struck`. Registered in checks.py (GROUPS_V34_ST);
run alone with --only 'W-V34-ST-*'. Not run in the build step; the CI shard of "quiz and answer sheet" runs it.
"""
import json
import os
import re
import time

from checks import cat, goto, start_quiz, until
from checks_v13 import common
from checks_v22 import HELPERS, js
from checks_v33 import cases as v33_cases
from device import is_mobile_size

PHONE = (390, 844)
SMALL = (360, 740)
BIG = (440, 956)
LAND = (740, 360)
TABLET = (768, 1024)
DESKTOP = (1280, 800)
LAY_SIZES = [SMALL, PHONE, BIG, LAND, TABLET, DESKTOP]
INK3 = {'light': 'rgb(89, 99, 110)', 'dark': 'rgb(154, 154, 154)'}   # --ink3 on the page colour (design D5)
ROW = '.opts > .opt-row'


# ------------------------------------------------------------------------------------------------ helpers
def cases(rc, cid, fn, sizes, themes=None):
    """Every case runs on the quiz page; the pinned-size pattern is checks_v33.cases"""
    v33_cases(rc, cid, 'quiz', fn, sizes, themes)


def both_themes(rc):
    return rc.themes(['light', 'dark'])


def user_of(kind):
    return 'riley' if kind == 'exam' else 'sam'


def start(rc, kind, lang, theme, size):
    """A fresh exam / practice of 51 questions on the made-up bank; returns the device."""
    d = rc.dev(user_of(kind), lang, theme, size)
    start_quiz(d, kind, 51)
    return d


KIND_JS = "(document.querySelector('.hs') ? 'hotspot' : document.querySelector('.opts.multi') ? 'multi' : document.querySelector('.opts') ? 'single' : '')"
NEXT_JS = "(() => { const b = document.querySelector('[data-act=\"next\"]'); if (!b || b.disabled) return false; b.click(); return true })()"
# the made-up long question of the seed (seed_extra.LONG): its stem carries the same unbroken example address in every language
LONG_JS = "(document.querySelector('.stem') || {textContent: ''}).textContent.indexOf('example.com/very/long') >= 0"


def walk_to(d, want, skip=0, avoid_long=False):
    """Clicks Next until the question on screen is of kind `want` ('single' | 'multi' | 'hotspot' | 'long'); `skip` questions
    of that kind are passed. When Next runs out, it walks back with ArrowLeft. False when none is found."""
    def match():
        if want == 'long':
            return bool(d.js(LONG_JS))
        return d.js(KIND_JS) == want and not (avoid_long and d.js(LONG_JS))
    left = skip
    for back in (False, True):
        for _ in range(60):
            if match():
                if left <= 0:
                    time.sleep(0.2)
                    return True
                left -= 1
            if back:
                before = d.js("location.hash + '|' + ((document.querySelector('.stem') || {textContent: ''}).textContent.slice(0, 80))")
                d.key('ArrowLeft', 'ArrowLeft', 37)
                time.sleep(0.25)
                if d.js("location.hash + '|' + ((document.querySelector('.stem') || {textContent: ''}).textContent.slice(0, 80))") == before:
                    break
            elif not d.js(NEXT_JS):
                break
            time.sleep(0.2)
    return False


# In-page helpers of the strike checks (after checks_v22.HELPERS: vis, box, nm, ...). The text of an option is every text node of
# span.t outside the mark, a hidden / sr-only / aria-hidden element.
STRIKE_HELPERS = r"""
const MIN_HIT = 40;
const R = (x) => Math.round(x * 10) / 10;
const px = (v) => parseFloat(v) || 0;
const contentBox = (e) => { const b = box(e), c = getComputedStyle(e);
  return {l: b.l + px(c.borderLeftWidth) + px(c.paddingLeft), r: b.r - px(c.borderRightWidth) - px(c.paddingRight),
          t: b.t + px(c.borderTopWidth) + px(c.paddingTop), b: b.b - px(c.borderBottomWidth) - px(c.paddingBottom)}; };
const innerBox = (e) => { const b = box(e), c = getComputedStyle(e);
  return {l: b.l + px(c.borderLeftWidth), r: b.r - px(c.borderRightWidth), t: b.t + px(c.borderTopWidth), b: b.b - px(c.borderBottomWidth)}; };
const over = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
const keyOf = (r) => ((r.querySelector('.bubble') || {textContent: '?'}).textContent || '').trim();
const partsOf = (r) => { const o = r.querySelector(':scope > .opt'); const t = o ? o.querySelector('.t') : null;
  return {o, t, m: t ? t.querySelector('.strike-mark') : null, s: r.querySelector(':scope > .strike-btn'), b: o ? o.querySelector('.bubble') : null}; };
const skipNode = (n, t, m) => { for (let e = n.parentElement; e && e !== t; e = e.parentElement) {
  if (e === m || e.hidden || e.classList.contains('sr-only') || e.getAttribute('aria-hidden') === 'true') return true; } return false; };
const textNodes = (t, m) => { const out = []; const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) if (!skipNode(n, t, m) && /\S/.test(n.data)) out.push(n); return out; };
const charRect = (n, i) => { const rg = document.createRange(); let j = i + 1;
  if (j < n.data.length && /[\uDC00-\uDFFF]/.test(n.data[j])) j++;
  rg.setStart(n, i); rg.setEnd(n, j); const rs = [...rg.getClientRects()].filter((x) => x.width > 0 || x.height > 0);
  const x = rs[rs.length - 1]; return x ? {l: x.left, t: x.top, r: x.right, b: x.bottom, w: x.width, h: x.height} : null; };
const lastChar = (t, m) => { const ns = textNodes(t, m); const n = ns[ns.length - 1]; if (!n) return null;
  let i = n.data.length - 1; while (i > 0 && /\s/.test(n.data[i])) i--; if (i > 0 && /[\uDC00-\uDFFF]/.test(n.data[i])) i--; return charRect(n, i); };
const firstChar = (t, m) => { const n = textNodes(t, m)[0]; if (!n) return null; let i = 0;
  while (i < n.data.length - 1 && /\s/.test(n.data[i])) i++; return charRect(n, i); };
const nowrap = (c) => c.whiteSpace === 'nowrap' || c.textWrapMode === 'nowrap' || c.textWrap === 'nowrap';
const ringOf = (e) => { const c = getComputedStyle(e);
  return (c.outlineStyle !== 'none' && px(c.outlineWidth) > 0) || (!!c.boxShadow && c.boxShadow !== 'none')
    || ['Top', 'Right', 'Bottom', 'Left'].some((x) => c['border' + x + 'Style'] !== 'none' && px(c['border' + x + 'Width']) > 0); };
// Where the mark sits against the text: 'same' line after it, 'next' line start (the line was full), or a problem text
const markPlace = (t, m) => { const lc = lastChar(t, m), mb = box(m), cm = getComputedStyle(m);
  if (!lc) return {place: 'none', why: 'no option text before the mark'};
  const ml = px(cm.marginLeft) || px(cm.marginInlineStart), tb = contentBox(t);
  const lcy = (lc.t + lc.b) / 2, my = (mb.t + mb.b) / 2;
  if (Math.abs(lcy - my) < Math.max(lc.h, mb.h) * 0.6) {
    const gap = mb.l - lc.r;
    if (gap < 4) return {place: 'same', why: 'the mark touches the text (gap ' + R(gap) + ' px)'};
    if (gap > ml + 14) return {place: 'same', why: 'the mark is ' + R(gap) + ' px after the text (margin ' + R(ml) + '): it does not follow the text'};
    return {place: 'same'};
  }
  if (my > lc.b) {
    const lh = px(getComputedStyle(t).lineHeight) || lc.h * 1.75;
    if (mb.t - lc.b > lh) return {place: 'next', why: 'the mark is more than one line under the text'};
    if (mb.l > tb.l + ml + 2) return {place: 'next', why: 'the mark on a new line does not start it (left ' + R(mb.l - tb.l) + ' px in)'};
    if (lc.r + ml + mb.w <= tb.r - 2) return {place: 'next', why: 'the mark went to a new line although it fitted after the text'};
    return {place: 'next'};
  }
  return {place: 'above', why: 'the mark is above the last text line'}; };
// Every rule of one row; `pc` = the card's content box (the option spans it)
const rowProbs = (r, pc) => { const k = keyOf(r), p = [], {o, t, m, s, b} = partsOf(r);
  if (!o) return [k + ': no button.opt directly in .opt-row'];
  if (!t || !m) return [k + ': no span.strike-mark inside .opt .t'];
  if (m.parentElement !== t) p.push(k + ': .strike-mark is not a child of .t');
  let after = m.nextSibling; while (after && after.nodeType === 3 && !/\S/.test(after.data)) after = after.nextSibling;
  if (after) p.push(k + ': .strike-mark is not the last child of .t');
  if (m.getAttribute('aria-hidden') !== 'true') p.push(k + ': .strike-mark is not aria-hidden');
  if (m.textContent.trim() !== 'ab') p.push(k + ': .strike-mark reads "' + m.textContent.trim() + '", expected "ab"');
  const cm = getComputedStyle(m);
  if (cm.pointerEvents !== 'none') p.push(k + ': .strike-mark takes pointer events');
  if (!nowrap(cm)) p.push(k + ': .strike-mark may wrap (white-space ' + cm.whiteSpace + ')');
  if ((cm.userSelect || cm.webkitUserSelect) !== 'none') p.push(k + ': .strike-mark can be selected');
  const ms = m.getClientRects().length; if (ms !== 1) p.push(k + ': the mark is split over ' + ms + ' boxes');
  const mb = box(m), ob = box(o), oi = innerBox(o), tb = contentBox(t);
  if (mb.l < oi.l - 0.5 || mb.r > oi.r + 0.5 || mb.t < oi.t - 0.5 || mb.b > oi.b + 0.5) p.push(k + ': the mark is clipped by the option border');
  if (mb.r > tb.r + 1) p.push(k + ': the mark runs ' + R(mb.r - tb.r) + ' px past the text column');
  if (mb.h > px(cm.fontSize) * 1.9) p.push(k + ': the mark is ' + R(mb.h) + ' px tall (more than one line)');
  const pl = markPlace(t, m); if (pl.why) p.push(k + ': ' + pl.why);
  if (!s) { p.push(k + ': no button.strike-btn beside the option'); return p; }
  if (s.tagName !== 'BUTTON' || s.type !== 'button') p.push(k + ': .strike-btn is not a <button type=button>');
  if (o.contains(s) || s.parentElement !== r) p.push(k + ': .strike-btn is not a sibling of .opt in the row');
  const sb = box(s), mcx = (mb.l + mb.r) / 2, mcy = (mb.t + mb.b) / 2, dx = (sb.l + sb.r) / 2 - mcx, dy = (sb.t + sb.b) / 2 - mcy;
  const rb = box(r), bb = b ? box(b) : null;
  // the same box centred on the mark: when it would leave the row or cover the bubble the page may shift it (clamp); then the
  // mark centre must still sit well inside the hit box (4 px to spare)
  const ideal = {l: mcx - sb.w / 2, r: mcx + sb.w / 2, t: mcy - sb.h / 2, b: mcy + sb.h / 2};
  const clamp = ideal.l < rb.l - 0.5 || ideal.r > rb.r + 0.5 || ideal.t < rb.t - 0.5 || ideal.b > rb.b + 0.5 || (!!bb && over(ideal, bb));
  if (!clamp && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) p.push(k + ': the strike hit box centre is ' + R(dx) + ', ' + R(dy) + ' px off the mark centre');
  if (clamp && (mcx < sb.l + 4 || mcx > sb.r - 4 || mcy < sb.t + 4 || mcy > sb.b - 4)) p.push(k + ': the shifted strike hit box leaves the "ab" centre at its edge (' + R(dx) + ', ' + R(dy) + ' px off)');
  if (sb.w < MIN_HIT - 0.5 || sb.h < MIN_HIT - 0.5) p.push(k + ': the strike hit box is ' + R(sb.w) + 'x' + R(sb.h) + ' px (< 40x40)');
  if (sb.l < rb.l - 0.5 || sb.r > rb.r + 0.5 || sb.t < rb.t - 0.5 || sb.b > rb.b + 0.5) p.push(k + ': the strike hit box leaves its row');
  if (b && over(sb, box(b))) p.push(k + ': the strike hit box covers the letter bubble');
  const at = document.elementFromPoint(mcx, mcy);
  if (!(at && (at === s || s.contains(at)))) p.push(k + ': a tap on "ab" lands on ' + (at ? nm(at) : 'nothing'));
  const cs = getComputedStyle(s);
  if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor)) p.push(k + ': the strike button paints a background ' + cs.backgroundColor);
  if (['Top', 'Right', 'Bottom', 'Left'].some((x) => cs['border' + x + 'Style'] !== 'none' && px(cs['border' + x + 'Width']) > 0)) p.push(k + ': the strike button has a border');
  if (document.activeElement !== s && cs.boxShadow && cs.boxShadow !== 'none') p.push(k + ': the strike button has a shadow');
  if (pc && (Math.abs(ob.l - pc.l) > 2 || Math.abs(ob.r - pc.r) > 2)) p.push(k + ': the option spans ' + R(ob.l) + '..' + R(ob.r) + ', the card content ' + R(pc.l) + '..' + R(pc.r));
  return p; };
const cardOf = () => { const list = document.querySelector('.opts'); const paper = list ? (list.closest('.paper') || document.querySelector('.paper')) : null;
  return {list, paper, pc: paper ? contentBox(paper) : null, rows: [...document.querySelectorAll('.opts > .opt-row')]}; };
"""


def sjs(d, body):
    """js() with the strike helpers."""
    return js(d, STRIKE_HELPERS + body)


def ajs(d, body):
    """An async body (may await) with both helper sets; the promise is awaited by the evaluation."""
    return d.js('(async () => { %s %s %s })()' % (HELPERS, STRIKE_HELPERS, body))


ROWS_JS = """return [...document.querySelectorAll('.opts > .opt-row')].map((r) => { const s = r.querySelector('.strike-btn');
  return {key: r.querySelector('.bubble').textContent.trim(), struck: r.classList.contains('is-struck'),
    sp: s ? s.getAttribute('aria-pressed') : null, picked: r.querySelector('.opt').getAttribute('aria-pressed')} });"""


def rows(d):
    return js(d, ROWS_JS)


def row(d, key):
    return next((r for r in rows(d) if r['key'] == key), None)


def idx_of(d, key):
    ks = [r['key'] for r in rows(d)]
    return ks.index(key) if key in ks else -1


# A point on row __I__: 'mark' = the centre of "ab" (where the user taps to cross out), 'text' = the centre of the first text
# character, 'blank' = the option's own area away from the text and the mark. Says what elementFromPoint hits there.
POINT_JS = """const r = cardOf().rows[__I__]; if (!r) return null; const {o, t, m, s} = partsOf(r); if (!o) return null;
const hit = (x, y) => { const a = document.elementFromPoint(x, y);
  return {x, y, opt: !!a && o.contains(a), strike: !!a && !!s && (a === s || s.contains(a)), at: a ? nm(a) : ''}; };
const want = __WANT__;
if (want === 'mark') { if (!m) return null; const b = box(m); return hit((b.l + b.r) / 2, (b.t + b.b) / 2); }
if (want === 'text') { const c = t ? firstChar(t, m) : null; return c ? hit((c.l + c.r) / 2, (c.t + c.b) / 2) : null; }
const ob = box(o);
for (const [x, y] of [[ob.r - 8, ob.t + 8], [ob.r - 8, ob.b - 8], [ob.r - 8, (ob.t + ob.b) / 2], [ob.l + 6, ob.b - 6]]) {
  const h = hit(x, y); if (h.opt && !h.strike) return h; }
return null;"""


def point(d, key, want):
    """Scrolls the row of `key` into the free area and returns a point on it (see POINT_JS), or None."""
    i = idx_of(d, key)
    if i < 0:
        return None
    d.rect(ROW + ' .opt', i)
    time.sleep(0.15)
    return sjs(d, POINT_JS.replace('__I__', str(i)).replace('__WANT__', json.dumps(want)))


def tap_at(d, pt, wait):
    (d.tap if is_mobile_size(d.w, d.h) else d.click)(pt['x'], pt['y'], wait)


def strike(d, key, wait=0.4):
    """Taps the "ab" of `key` where the user sees it (the hit box is centred on it); returns the point."""
    pt = point(d, key, 'mark')
    if not pt:
        raise RuntimeError('no .strike-mark on option ' + key)
    tap_at(d, pt, wait)
    return pt


def pick(d, key, wait=0.4, where='text'):
    """Picks `key` by tapping its text (or its blank area); returns the point."""
    pt = point(d, key, where)
    if not pt:
        raise RuntimeError('no %s point on option %s' % (where, key))
    tap_at(d, pt, wait)
    return pt


def rec_shot(rc, cid, state, user, size, lang, theme, p, d, ok_text):
    """Records a result with a screenshot (passed or not)."""
    rc.rec(cid, 'quiz', state, user, size, lang, theme, not p, '; '.join(p) or ok_text, d)


def strike_label(lang, key):
    return cat(lang, 'quiz.strike').replace('{k}', key)


def saved_json(d):
    """The saved session record of the signed-in user (parsed), or None."""
    return d.js("""(() => { const k = Object.keys(localStorage).find((x) => /session\\.v1$/.test(x)); if (!k) return null;
      try { return JSON.parse(localStorage.getItem(k)) } catch (e) { return null } })()""")


# ------------------------------------------------------------------------------------------------ W-V34-ST-LAY
LAY_JS = """const {list, paper, pc, rows: rs} = cardOf(); const probs = [];
if (!paper || !rs.length) return {n: rs.length, probs: ['no .paper / .opts > .opt-row on the card'], sideways: 0};
if (list.classList.contains('has-strike-col')) probs.push('.opts still has .has-strike-col (no right column any more)');
rs.forEach((r) => { r.scrollIntoView({block: 'center'}); probs.push(...rowProbs(r, pc));
  const t = partsOf(r).t; if (t && t.scrollWidth > t.clientWidth + 1) probs.push(keyOf(r) + ': the option text is clipped'); });
const os = rs.map((r) => partsOf(r).o).filter(Boolean);
for (let i = 0; i + 1 < os.length; i++) if (over(box(os[i]), box(os[i + 1]))) probs.push('options ' + keyOf(rs[i]) + ' and ' + keyOf(rs[i + 1]) + ' overlap');
return {n: rs.length, probs: probs.slice(0, 6), sideways: document.documentElement.scrollWidth - innerWidth};"""

# Grows the text of option A with made-up words until "ab" leaves its line (alone on the next line, or carried with the last
# word), checks the row once the page has re-placed the hit box (the list grew, its ResizeObserver fires), then restores the
# text and checks again. Never more than 240 words.
WRAP_JS = """const raf = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const {pc, rows: rs} = cardOf(); const r = rs[0]; if (!r) return {probs: ['no option row to grow'], state: ''};
const {t, m} = partsOf(r); if (!t || !m) return {probs: ['option A has no .strike-mark'], state: ''};
const ns = textNodes(t, m); const n = ns[ns.length - 1]; if (!n) return {probs: ['option A has no text'], state: ''};
const orig = n.data, probs = []; let state = '', steps = 0;
r.scrollIntoView({block: 'center'});
const rel = () => box(m).t - box(t).t;   // relative to the text box: scroll anchoring may move the page while it grows
const y0 = rel();
try {
  for (; steps < 240; steps++) {
    n.data = n.data + ' wq';
    if (m.getClientRects().length !== 1) { probs.push('word ' + steps + ': the mark is split'); break; }
    if (box(m).r > contentBox(t).r + 1) { probs.push('word ' + steps + ': the mark runs past the text column'); break; }
    if (rel() > y0 + 2) { const pl = markPlace(t, m); state = pl.place === 'next' ? 'alone' : pl.place === 'same' ? 'carried' : pl.place; break; }
  }
  if (!state && !probs.length) probs.push('the mark never left its line after 240 words');
  await raf(); await wait(350); r.scrollIntoView({block: 'center'}); await raf();
  probs.push(...rowProbs(r, pc).map((x) => 'wrapped: ' + x));
} finally { n.data = orig; }
await raf(); await wait(350); r.scrollIntoView({block: 'center'}); await raf();
probs.push(...rowProbs(r, pc).map((x) => 'restored: ' + x));
return {probs: probs.slice(0, 6), state, steps};"""


def lay_measure(d, p, label):
    r = sjs(d, LAY_JS)
    p += ['%s: %s' % (label, x) for x in r['probs']]
    if r['sideways'] > 1:
        p.append('%s: the page is %d px wider than the viewport' % (label, r['sideways']))
    return r


def lay_case(rc, lang, theme, size):
    for kind in ('exam', 'practice'):
        d = start(rc, kind, lang, theme, size)
        p = []
        note = ''
        if kind == 'exam':
            # the made-up long question: its options wrap on phones; the whole exam is one bank, so it is always there
            if not walk_to(d, 'long'):
                p.append('the long made-up question is not in the exam')
            else:
                lay_measure(d, p, 'long question')
        if not walk_to(d, 'single', avoid_long=True):
            p.append('no short single-choice question')
        else:
            lay_measure(d, p, 'open')
            strike(d, 'B')
            if not (row(d, 'B') or {}).get('struck'):
                p.append('B did not become struck')
            lay_measure(d, p, 'B struck')
            w = ajs(d, WRAP_JS)
            p += ['grown text: ' + x for x in w['probs']]
            note = ' ("ab" %s after %d made-up words)' % (w.get('state') or '?', w.get('steps') or 0)
            if kind == 'exam' and size == PHONE:
                # turned sideways and back: the hit boxes follow the new line breaks
                try:
                    d.set_size(PHONE[1], PHONE[0])
                    time.sleep(0.8)
                    lay_measure(d, p, 'turned to %dx%d' % (PHONE[1], PHONE[0]))
                finally:
                    d.set_size(*PHONE)
                    time.sleep(0.8)
                lay_measure(d, p, 'turned back')
            p += ['common: ' + x for x in common(d, size)[:2]]
        rec_shot(rc, 'W-V34-ST-LAY', kind + '-card', user_of(kind), size, lang, theme, p, d,
                 '"ab" follows each option text, its >= 40 px hit box sits on it, options keep the full width; also struck, '
                 'wrapped and (exam) on the long question' + note)


# ------------------------------------------------------------------------------------------------ W-V34-ST-TOG
TOG_JS = """const r = cardOf().rows[__I__]; const {o, t, m, s, b} = partsOf(r);
const ct = getComputedStyle(t), co = getComputedStyle(o), ca = getComputedStyle(b, '::after'), cm = getComputedStyle(m);
const probe = document.createElement('span'); probe.style.color = 'var(--print)'; (o.closest('.paper') || document.body).append(probe);
const print = getComputedStyle(probe).color; probe.remove();
return {hand: document.documentElement.hasAttribute('data-ink'), pressed: s.getAttribute('aria-pressed'), label: s.getAttribute('aria-label'), struck: r.classList.contains('is-struck'), color: ct.color,
  deco: ct.textDecorationLine, border: co.borderTopStyle, slash: ca.content !== 'none' && ca.content !== 'normal',
  markColor: cm.color, print, markSize: px(cm.fontSize), markDeco: cm.textDecorationLine, markThick: cm.textDecorationThickness};"""


def tog_state(d, key):
    return sjs(d, TOG_JS.replace('__I__', str(idx_of(d, key))))


def mark_look(s, label, p, want=None):
    """The "ab": the link colour --print when open (`want` = --ink3: when struck, and always in the hand-written look), ~13 px, line-through ~1.5 px."""
    if want is None and s['markColor'] != s['print']:
        p.append('%s: "ab" colour %s, expected the link colour --print %s' % (label, s['markColor'], s['print']))
    if want is not None and s['markColor'] != want:
        p.append('%s: "ab" colour %s, expected --ink3 %s' % (label, s['markColor'], want))
    if not 11.5 <= s['markSize'] <= 14.5:
        p.append('%s: "ab" is %.1f px (about 13 expected)' % (label, s['markSize']))
    if 'line-through' not in (s['markDeco'] or ''):
        p.append('%s: "ab" has no line-through' % label)
    m = re.match(r'^([0-9.]+)px$', s['markThick'] or '')
    if not m or not 1.0 <= float(m.group(1)) <= 2.5:
        p.append('%s: the "ab" line is %s (about 1.5px expected)' % (label, s['markThick']))


def tog_case(rc, lang, theme, size):
    d = start(rc, 'exam', lang, theme, size)
    p = []
    if not walk_to(d, 'single', avoid_long=True):
        p.append('no short single-choice question')
    else:
        was = bool(d.js("document.documentElement.hasAttribute('data-hand')"))
        try:
            for hand in (True, False):
                set_hand(d, hand)
                q = []
                tog_look(d, lang, theme, size, q)
                p += ['Aa %s: %s' % ('on' if hand else 'off', x) for x in q]
        finally:
            set_hand(d, was)
    rec_shot(rc, 'W-V34-ST-TOG', 'toggle', 'riley', size, lang, theme, p, d,
             'both looks: tap "ab" of B: pressed, fixed label, ink3 text and "ab", line-through, border as open, slash; the second tap restores it')


def tog_look(d, lang, theme, size, p):
    """W-V34-ST-TOG in the look that is on"""
    label = strike_label(lang, 'B')
    base = tog_state(d, 'B')
    want = INK3[theme]
    mark_look(base, 'open', p, want if base['hand'] else None)
    strike(d, 'B')
    on = tog_state(d, 'B')
    if on['pressed'] != 'true' or not on['struck']:
        p.append('after the tap on "ab": aria-pressed %s, is-struck %s' % (on['pressed'], on['struck']))
    if on['label'] != label:
        p.append('the label is "%s", expected the fixed "%s"' % (on['label'], label))
    if on['color'] != want:
        p.append('struck text colour %s, expected --ink3 %s' % (on['color'], want))
    if 'line-through' not in on['deco']:
        p.append('struck text has no line-through (%s)' % on['deco'])
    if on['border'] != base['border']:
        p.append('struck border is %s, expected %s as on an open option (no dashed border)' % (on['border'], base['border']))
    if not on['slash']:
        p.append('the struck bubble has no slash (::after)')
    mark_look(on, 'struck', p, want)
    strike(d, 'B')
    off = tog_state(d, 'B')
    if off['pressed'] != 'false' or off['struck'] or off['label'] != label:
        p.append('second tap: aria-pressed %s, is-struck %s, label "%s"' % (off['pressed'], off['struck'], off['label']))
    if off['color'] != base['color'] or 'line-through' in off['deco'] or off['border'] != base['border'] or off['slash']:
        p.append('second tap did not restore the option (colour %s, %s, border %s, slash %s)' % (off['color'], off['deco'], off['border'], off['slash']))
    if size == DESKTOP:
        strike(d, 'B')
        pt = point(d, 'B', 'text')
        if pt:
            d.cdp.call('Input.dispatchMouseEvent', type='mouseMoved', x=pt['x'], y=pt['y'])
            time.sleep(0.3)
            hv = tog_state(d, 'B')
            if hv['border'] != base['border'] or hv['color'] != want:
                p.append('hovering the struck option: border %s, colour %s (%s / %s expected)' % (hv['border'], hv['color'], base['border'], want))
        strike(d, 'B')


# ------------------------------------------------------------------------------------------------ W-V34-ST-PICK
CUR_TILE_JS = "(() => { const c = document.querySelector('#qz-rail .tile.cur'); return c ? c.className : '' })()"


def pt_on_opt(pt, what, p):
    """A pick point must land on the option, never on the strike hit box."""
    if pt and (not pt['opt'] or pt['strike']):
        p.append('%s: the tap point lands on %s, not on the option' % (what, pt['at']))


def pick_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    if not walk_to(d, 'single', avoid_long=True):
        p.append('no short single-choice question')
    else:
        pt_on_opt(pick(d, 'B'), 'single: the text of B', p)
        if not (row(d, 'B') or {}).get('picked') == 'true':
            p.append('single: a tap on the text of B did not pick it')
        mk = strike(d, 'B')
        if not mk['strike']:
            p.append('single: the "ab" of B is not on the strike hit box (%s)' % mk['at'])
        b = row(d, 'B')
        if b['picked'] == 'true' or not b['struck']:
            p.append('single: striking the picked B left picked=%s struck=%s' % (b['picked'], b['struck']))
        if 'done' in d.js(CUR_TILE_JS).split():
            p.append('single: the exam tile still says answered after the only answer was struck')
        strike(d, 'C')
        pick(d, 'C')
        c = row(d, 'C')
        if c['picked'] != 'true' or c['struck']:
            p.append('single: picking the struck C by its text left picked=%s struck=%s' % (c['picked'], c['struck']))
        if idx_of(d, 'D') >= 0:
            strike(d, 'D')
            dd, c = row(d, 'D'), row(d, 'C')
            if dd['picked'] == 'true' or not dd['struck'] or c['picked'] != 'true':
                p.append('single: a tap on "ab" of D picked=%s struck=%s, C picked=%s (a strike must never pick)' % (dd['picked'], dd['struck'], c['picked']))
            strike(d, 'D')
        bl = pick(d, 'A', where='blank')
        pt_on_opt(bl, 'single: the blank area of A', p)
        a, c = row(d, 'A'), row(d, 'C')
        if a['picked'] != 'true' or a['struck'] or c['picked'] == 'true':
            p.append('single: a tap on the blank area of A left A picked=%s struck=%s, C picked=%s' % (a['picked'], a['struck'], c['picked']))
    d = start(rc, 'exam', lang, theme, size)
    if not walk_to(d, 'multi'):
        p.append('no multi-choice question in the first 60')
    elif idx_of(d, 'C') < 0:
        p.append('the multi-choice question has no option C')
    else:
        pick(d, 'A')
        pick(d, 'C')
        strike(d, 'C')
        a, c = row(d, 'A'), row(d, 'C')
        if a['picked'] != 'true' or c['picked'] == 'true' or not c['struck']:
            p.append('multi: after striking the picked C, A picked=%s, C picked=%s struck=%s' % (a['picked'], c['picked'], c['struck']))
    rec_shot(rc, 'W-V34-ST-PICK', 'invariant', 'riley', size, lang, theme, p, d,
             'text / blank area picks, "ab" only strikes; a key is never picked and struck at once (single and multi)')


# ------------------------------------------------------------------------------------------------ W-V34-ST-SAVE
SUBMIT_JS = """(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (s) => { const e = document.querySelector(s); if (e && !e.disabled) { e.click(); return true } return false };
  click('.qbar .qsubmit') || click('[data-act="submit"]') || click('[data-focus="rail-submit"]'); await w(500);
  click('dialog[open] .acts .btn.primary') || click('dialog[open] .btn.primary'); await w(1800); return location.hash })()"""
NO_STRIKE_JS = "!!document.querySelector('.strike-btn, .strike-mark, .is-struck')"


def save_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    if not walk_to(d, 'single'):
        p.append('no single-choice question in the first 60')
        rec_shot(rc, 'W-V34-ST-SAVE', 'persistence', 'riley', size, lang, theme, p, d, '')
        return
    strike(d, 'B')
    d.js(NEXT_JS)
    time.sleep(0.3)
    if not walk_to(d, 'single'):
        p.append('no second single-choice question')
        rec_shot(rc, 'W-V34-ST-SAVE', 'persistence', 'riley', size, lang, theme, p, d, '')
        return
    keys = [r['key'] for r in rows(d)]
    k2 = keys[-1]
    strike(d, k2)
    time.sleep(0.3)
    sj = saved_json(d)
    if not sj or not sj.get('strikes') or len(sj['strikes']) != 2:
        p.append('the saved JSON has strikes %s, expected two questions' % (sj or {}).get('strikes'))
    # Save and exit, then Continue from the dashboard
    d.tap_sel('.qexit', 0, 1.0)
    goto(d, '#/', 1.8)
    until(d, "document.querySelector('.home-resume .btn.primary')", 8.0)
    d.js("(() => { const b = document.querySelector('.home-resume .btn.primary'); if (b) b.click(); return 1 })()")
    if not until(d, "location.hash.indexOf('quiz') >= 0 && document.querySelector('.opts')", 8.0):
        p.append('Continue did not reopen the quiz')
    else:
        time.sleep(0.4)
        if not (row(d, k2) or {}).get('struck'):
            p.append('after Save and exit + Continue: %s is not struck' % k2)
        d.key('ArrowLeft', 'ArrowLeft', 37)
        time.sleep(0.5)
        if not (row(d, 'B') or {}).get('struck'):
            p.append('after Save and exit + Continue: B of the first question is not struck')
        # a reload on the quiz page
        d.reload(2.0)
        until(d, "document.querySelector('.opts .strike-btn') && document.querySelector('.opts .strike-mark')", 8.0)
        if not (row(d, 'B') or {}).get('struck'):
            p.append('after a reload: B of the first question is not struck')
        # Submit: the record goes, the result and a record have no "ab" / strike button
        d.js(SUBMIT_JS)
        if not until(d, "location.hash.indexOf('result') >= 0", 10.0):
            p.append('the exam did not reach the result page')
        else:
            time.sleep(0.5)
            if d.js(NO_STRIKE_JS):
                p.append('the result page has an "ab" / strike button / struck option')
        if d.js("Object.keys(localStorage).some((x) => /session\\.v1$/.test(x))"):
            p.append('the saved session is still there after Submit')
        try:
            recs = rc.session('riley').call('/api/records')['records']
            if recs:
                goto(d, '#/records/%d' % recs[0]['id'], 2.0)
                time.sleep(0.5)
                if d.js(NO_STRIKE_JS):
                    p.append('a record has an "ab" / strike button / struck option')
        except Exception as e:
            p.append('could not open a record: %s' % str(e)[:80])
    rec_shot(rc, 'W-V34-ST-SAVE', 'persistence', 'riley', size, lang, theme, p, d,
             'strikes in the saved JSON, kept by Save and exit + Continue and by a reload, gone after Submit; result and record clean')


# ------------------------------------------------------------------------------------------------ W-V34-ST-CHK
CHK_JS = """const list = document.querySelector('.paper .opts') || document.querySelector('.opts');
const paper = (list && list.closest('.paper')) || document.querySelector('.paper');
const first = list ? list.querySelector('.opt') : null; const fb = first ? box(first) : null; const pc = paper ? contentBox(paper) : null;
const dock = document.querySelector('[data-aip-dock]');
return {strike: document.querySelectorAll('.paper .strike-btn, .paper .strike-mark').length, struck: document.querySelectorAll('.paper .is-struck').length,
  ans: document.querySelectorAll('.opt.is-ans').length, bad: document.querySelectorAll('.opt.is-bad').length,
  w: fb ? fb.w : -1, full: !!(fb && pc) && Math.abs(fb.l - pc.l) <= 2 && Math.abs(fb.r - pc.r) <= 2,
  span: fb && pc ? [R(fb.l), R(fb.r), R(pc.l), R(pc.r)] : null, col: !!(list && list.classList.contains('has-strike-col')),
  dockOk: !dock || !paper || dock.getBoundingClientRect().top >= paper.getBoundingClientRect().bottom - 0.5};"""

# (the verdict: .pverdict in the system look, a drawn one in the hand-written look; both carry the same data-focus)
VERDICT_JS = """const v = document.querySelector('[data-focus="q-verdict"]'); if (!v) return null;
const before = box(v); const wasIn = before.t >= -0.5 && before.b <= innerHeight + 0.5;
v.scrollIntoView({block: 'center'}); const b = box(v); const bar = document.querySelector('.pfoot, .qbar-bottom');
const bb = bar && vis(bar) ? box(bar) : null;
return {wasIn, inView: b.t >= -0.5 && b.b <= innerHeight + 0.5, clear: !bb || b.b <= bb.t + 0.5 || b.t >= bb.b - 0.5};"""


def chk_case(rc, lang, theme, size):
    p = []
    d = rc.dev('sam', lang, theme, size)
    try:
        d.save_settings(answerFx=True)
        start_quiz(d, 'practice', 51)
        d.js("window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(String(e.message))); 1")
        if not walk_to(d, 'single'):
            p.append('no single-choice question in the first 60')
        else:
            strike(d, 'B')
            pick(d, 'A')
            w0 = d.js("document.querySelector('.opts .opt').getBoundingClientRect().width")
            d.tap_sel('[data-act="check"]', 0, 0.3)
            fx = until(d, "document.querySelector('.fx-layer')", 3.0)
            if not until(d, "document.querySelector('[data-focus=q-verdict]')", 5.0):
                p.append('no verdict after Check answer')
            else:
                time.sleep(0.6)
                r = sjs(d, CHK_JS)
                if r['strike'] or r['struck']:
                    p.append('the checked card still has %d "ab" / strike buttons and %d struck options' % (r['strike'], r['struck']))
                if not r['ans']:
                    p.append('the checked card shows no .opt.is-ans')
                if not fx:
                    p.append('the answer effect did not start')
                if not r['dockOk']:
                    p.append('the AI+ dock is not under the card')
                if r['col']:
                    p.append('the checked card still has .opts.has-strike-col')
                if abs(r['w'] - w0) > 2.0:
                    p.append('the option width changed from %.1f to %.1f px after the check' % (w0, r['w']))
                if not r['full']:
                    p.append('the checked option does not span the card content (option %s..%s, content %s..%s)' % tuple(r['span'] or ['?'] * 4))
                v = js(d, VERDICT_JS)
                if not v or not v['inView']:
                    p.append('the verdict cannot be scrolled into the viewport')
                elif not v['clear']:
                    p.append('the verdict is covered by the pinned bar')
            errs = d.js("window.__errs || []")
            if errs:
                p.append('console errors: %s' % errs[:2])
    finally:
        try:
            d.save_settings()
        except Exception:
            pass
    rec_shot(rc, 'W-V34-ST-CHK', 'checked', 'sam', size, lang, theme, p, d,
             'checked card: no "ab", answer colours, effect ran, verdict in view, full option width kept')


# ------------------------------------------------------------------------------------------------ W-V34-ST-HS
def hs_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    if not walk_to(d, 'hotspot'):
        p.append('no hotspot question in the first 60')
    else:
        n = d.js("document.querySelectorAll('.strike-btn, .strike-mark').length")
        if n:
            p.append('the hotspot question has %d "ab" marks / strike buttons' % n)
    rec_shot(rc, 'W-V34-ST-HS', 'hotspot', 'riley', size, lang, theme, p, d, 'no "ab" / strike button on a hotspot question')


# ------------------------------------------------------------------------------------------------ W-V34-ST-HAND
HAND_JS = """const rs = cardOf().rows; const r = rs[__I__], other = rs[__J__];
const m = partsOf(r).m, t = partsOf(r).t, ot = partsOf(other).t;
return {hand: document.documentElement.hasAttribute('data-hand'), markFam: m ? getComputedStyle(m).fontFamily : '',
  fam: getComputedStyle(t).fontFamily, otherFam: getComputedStyle(ot).fontFamily, deco: getComputedStyle(t).textDecorationLine};"""
HAND_BTN_JS = """(() => { const b = document.getElementById('hand-btn'); if (b) { b.click(); return 'button' }
  const h = document.documentElement; if (h.hasAttribute('data-hand')) h.removeAttribute('data-hand'); else h.dataset.hand = '1'; return 'attr' })()"""


def set_hand(d, on):
    """Switches hand mode with the top-bar switch (what a user does); returns how it was switched."""
    how = 'none'
    if bool(d.js("document.documentElement.hasAttribute('data-hand')")) != on:
        how = d.js(HAND_BTN_JS)
        time.sleep(0.3)
        d.js("document.fonts && document.fonts.ready.then(() => 1)")
        time.sleep(0.4)
    return how


def hand_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    was = bool(d.js("document.documentElement.hasAttribute('data-hand')"))
    if not walk_to(d, 'single', avoid_long=True):
        p.append('no short single-choice question')
    else:
        i, j = idx_of(d, 'B'), idx_of(d, 'A')
        hand_js = HAND_JS.replace('__I__', str(i)).replace('__J__', str(j))
        seen = {}
        try:
            for mode in ('on', 'off'):
                how = set_hand(d, mode == 'on')
                if how == 'attr':
                    p.append('hand %s: no #hand-btn, set html[data-hand] directly' % mode)
                s = seen[mode] = sjs(d, hand_js)
                if s['hand'] != (mode == 'on'):
                    p.append('hand mode %s could not be set' % mode)
                if 'Hand' in s['markFam']:
                    p.append('hand %s: "ab" uses the hand face (%s), expected the UI font' % (mode, s['markFam']))
                lay_measure(d, p, 'hand ' + mode)
                strike(d, 'B')
                st = sjs(d, hand_js)
                if 'line-through' not in st['deco']:
                    p.append('hand %s: the struck text has no line-through' % mode)
                if st['fam'] != st['otherFam']:
                    p.append('hand %s: the struck text font "%s" differs from the others "%s"' % (mode, st['fam'], st['otherFam']))
                lay_measure(d, p, 'hand %s, B struck' % mode)
                strike(d, 'B')
        finally:
            set_hand(d, was)
        if seen.get('on') and seen.get('off') and seen['on']['markFam'] != seen['off']['markFam']:
            p.append('"ab" font changes with hand mode: on "%s", off "%s"' % (seen['on']['markFam'], seen['off']['markFam']))
    rec_shot(rc, 'W-V34-ST-HAND', 'hand', 'riley', size, lang, theme, p, d,
             'hand mode on / off: "ab" keeps the UI font and lines up, the struck text keeps its font and the line')


# ------------------------------------------------------------------------------------------------ W-V34-ST-KEY
def key_event(d, key, shift=False, repeat=False):
    d.js("document.dispatchEvent(new KeyboardEvent('keydown', {key: %s, shiftKey: %s, repeat: %s, bubbles: true})); 1"
         % (json.dumps(key), 'true' if shift else 'false', 'true' if repeat else 'false'))
    time.sleep(0.3)


def key_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    if not walk_to(d, 'single'):
        p.append('no single-choice question in the first 60')
    else:
        key_event(d, 'B', shift=True)
        b = row(d, 'B')
        if not b['struck'] or b['picked'] == 'true' or b['sp'] != 'true':
            p.append('Shift+B: struck=%s picked=%s aria-pressed=%s' % (b['struck'], b['picked'], b['sp']))
        key_event(d, 'B', shift=True, repeat=True)
        if not row(d, 'B')['struck']:
            p.append('a repeated Shift+B changed the state')
        key_event(d, 'b')
        b = row(d, 'B')
        if b['picked'] != 'true' or b['struck'] or b['sp'] != 'false':
            p.append('B: picked=%s struck=%s aria-pressed=%s (a pick of a struck key clears the strike)' % (b['picked'], b['struck'], b['sp']))
        key_event(d, 'B', shift=True)
        b = row(d, 'B')
        if not b['struck'] or b['picked'] == 'true':
            p.append('Shift+B on the picked B: struck=%s picked=%s (expected struck and un-picked)' % (b['struck'], b['picked']))
        # the keys are named where they work: the tip of the "ab", here opened with the keyboard
        d.js("document.querySelectorAll('.opts > .opt-row .opt')[%d].focus(); 1" % idx_of(d, 'B'))
        d.key('Tab', 'Tab', 9)
        time.sleep(0.5)
        tip = d.js("(() => { const e = document.querySelector('.hold-tip.hold-tip-on'); return document.activeElement.matches('.strike-btn') && e ? e.textContent : '' })()")
        if tip != cat(lang, 'quiz.key.strike').replace('{k}', 'B') or 'Shift+B' not in tip:
            p.append('the tip of the "ab" of B reads "%s", expected its key Shift+B' % tip)
    rec_shot(rc, 'W-V34-ST-KEY', 'keyboard', 'riley', size, lang, theme, p, d,
             'Shift+B crosses out, B picks, Shift+B on a picked B un-picks it, repeats ignored, the tip names Shift+B')


# ------------------------------------------------------------------------------------------------ W-V34-ST-A11Y
# Holds the time-up submit (its POST /api/attempt never answers), so the quiz page stays open under the overlay
HOLD_ATTEMPT_JS = r"""(() => { const of = window.fetch; window.fetch = function (u, o) {
  const url = typeof u === 'string' ? u : ((u && u.url) || ''); const m = String((o && o.method) || (u && u.method) || 'GET').toUpperCase();
  if (m === 'POST' && /\/api\/attempt(\?|$)/.test(url)) return new Promise(() => {});
  return of.apply(this, arguments); }; })();"""

# The focus ring of strike __I__: drawn by ::before / ::after of the button (or on the mark itself), small (about the mark
# + 6 px, at most + 16), never on the 40 px box itself
RING_JS = """const r = cardOf().rows[__I__]; const {m, s} = partsOf(r); const mb = box(m); const out = {pseudo: [], fv: s.matches(':focus-visible'),
  focused: document.activeElement === s, own: ringOf(s), mark: ringOf(m), mw: R(mb.w), mh: R(mb.h)};
for (const pe of ['::before', '::after']) { const c = getComputedStyle(s, pe);
  if (c.content === 'none' || c.content === 'normal' || c.display === 'none' || c.visibility === 'hidden') continue;
  const shown = (c.outlineStyle !== 'none' && px(c.outlineWidth) > 0) || (!!c.boxShadow && c.boxShadow !== 'none')
    || ['Top', 'Right', 'Bottom', 'Left'].some((x) => c['border' + x + 'Style'] !== 'none' && px(c['border' + x + 'Width']) > 0);
  if (shown && px(c.opacity === '' ? '1' : c.opacity) > 0) out.pseudo.push({pe, w: /px$/.test(c.width) ? px(c.width) : null, h: /px$/.test(c.height) ? px(c.height) : null}); }
return out;"""

# Forced colours: the mark against LinkText, and what shows the struck state of row __I__
FORCED_JS = """const r = cardOf().rows[__I__]; const {o, t, m} = partsOf(r);
const probe = document.createElement('span'); probe.style.color = 'LinkText'; t.append(probe); const link = getComputedStyle(probe).color; probe.remove();
const co = getComputedStyle(o), ct = getComputedStyle(t), cm = getComputedStyle(m);
return {forced: matchMedia('(forced-colors: active)').matches, mark: cm.color, link,
  look: [co.outlineStyle, co.borderTopStyle, ct.textDecorationLine, cm.outlineStyle, cm.borderTopStyle, r.classList.contains('is-struck')].join('|')};"""


def ring_probs(r, focused, p, label):
    """`focused`: a keyboard focus is on the strike button (a ring must show around the mark only); else no ring at all."""
    if focused:
        if not r['focused'] or not r['fv']:
            p.append('%s: the strike button has no keyboard focus (focused %s, :focus-visible %s)' % (label, r['focused'], r['fv']))
            return
        if r['own']:
            p.append('%s: the focus ring is drawn around the whole 40 px box' % label)
        if not r['pseudo'] and not r['mark']:
            p.append('%s: no visible focus ring around "ab"' % label)
        for x in r['pseudo']:
            if x['w'] is not None and x['w'] > r['mw'] + 16 or x['h'] is not None and x['h'] > r['mh'] + 16:
                p.append('%s: the %s ring is %sx%s px for a %sx%s px mark (too big)' % (label, x['pe'], x['w'], x['h'], r['mw'], r['mh']))
    elif r['own'] or r['pseudo'] or r['mark']:
        p.append('%s: a ring shows without the keyboard focus' % label)


def a11y_case(rc, lang, theme, size):
    p = []
    d = start(rc, 'exam', lang, theme, size)
    d.js("window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(String(e.message))); 1")
    if not walk_to(d, 'single', avoid_long=True):
        p.append('no short single-choice question')
        rec_shot(rc, 'W-V34-ST-A11Y', 'a11y', 'riley', size, lang, theme, p, d, '')
        return
    info = d.js("""[...document.querySelectorAll('.opts > .opt-row')].map((r) => { const s = r.querySelector('.strike-btn'), m = r.querySelector('.strike-mark');
      return [r.querySelector('.bubble').textContent.trim(), s ? s.getAttribute('aria-label') : null, s ? s.getAttribute('aria-pressed') : null,
        m ? m.getAttribute('aria-hidden') : null, r.querySelector('.opt').querySelectorAll('button, [tabindex], a[href], input').length] })""")
    for k, lab, pressed, hidden, nested in info:
        if lab != strike_label(lang, k):
            p.append('strike button %s has the label "%s", expected "%s"' % (k, lab, strike_label(lang, k)))
        if pressed != 'false':
            p.append('strike button %s starts with aria-pressed %s' % (k, pressed))
        if hidden != 'true':
            p.append('the "ab" of %s is not aria-hidden' % k)
        if nested:
            p.append('option %s has %d focusable elements inside' % (k, nested))
    strike(d, 'B')
    if (row(d, 'B') or {}).get('sp') != 'true':
        p.append('after the tap on "ab" of B, aria-pressed is %s' % (row(d, 'B') or {}).get('sp'))
    text = d.js("[...document.querySelectorAll('.opts > .opt-row')][%d].querySelector('.opt').innerText" % idx_of(d, 'B'))
    struck = cat(lang, 'quiz.struck')
    if not re.search(r'\s' + re.escape(struck), text or ''):
        p.append('the struck option reads "%s", expected a space and "%s" in it' % ((text or '').replace('\n', ' ')[:60], struck))
    strike(d, 'B')
    # Tab order: option A -> its strike button -> option B
    d.js("document.querySelector('.opts > .opt-row .opt').focus(); 1")
    order = []
    for _ in range(2):
        d.key('Tab', 'Tab', 9)
        time.sleep(0.15)
        order.append(d.js("(() => { const a = document.activeElement; return a ? (a.classList.contains('strike-btn') ? 'strike' : a.classList.contains('opt') ? 'opt' : a.tagName) : '' })()"))
    if order != ['strike', 'opt']:
        p.append('Tab order after option A is %s, expected [strike, opt]' % order)
    # the keyboard focus ring: none on B's strike while the focus is on option B, a small one around "ab" after Tab
    ib = idx_of(d, 'B')
    ring_js = RING_JS.replace('__I__', str(ib))
    d.js("document.querySelectorAll('.opts > .opt-row .opt')[%d].focus(); 1" % ib)
    time.sleep(0.15)
    ring_probs(sjs(d, ring_js), False, p, 'option B focused')
    d.key('Tab', 'Tab', 9)
    time.sleep(0.25)
    ring_probs(sjs(d, ring_js), True, p, 'Tab to strike B')
    d.js("document.activeElement && document.activeElement.blur(); 1")
    # forced colours: "ab" is LinkText; the struck state still shows
    if hasattr(d, '_media'):
        try:
            d._media('forced-colors', 'active')
            time.sleep(0.4)
            fjs = FORCED_JS.replace('__I__', str(ib))
            f0 = sjs(d, fjs)
            if not f0['forced']:
                p.append('forced colours could not be emulated')
            else:
                if f0['mark'] != f0['link']:
                    p.append('forced colours: "ab" is %s, expected LinkText %s' % (f0['mark'], f0['link']))
                strike(d, 'B')
                f1 = sjs(d, fjs)
                if f1['look'].rsplit('|', 1)[0] == f0['look'].rsplit('|', 1)[0]:
                    p.append('forced colours: the struck B looks like an open option (%s)' % f1['look'])
                strike(d, 'B')
        finally:
            d._media('forced-colors', 'none')
            time.sleep(0.3)
    if size == DESKTOP:
        d.js("document.querySelectorAll('.opts > .opt-row .strike-btn')[%d].focus(); 1" % idx_of(d, 'B'))
        d.key('ArrowRight', 'ArrowRight', 39)
        time.sleep(0.6)
        # the question text, not the same button of another question; the first control after it is the first answer choice
        at = "(() => { const a = document.activeElement; return a.matches('.qz .stem') ? 'text' : a === document.querySelector('.qz :is(.opts, .hs) button') ? 'first' : a.className || a.tagName })()"
        r = d.js(at)
        if r != 'text':
            p.append('after ArrowRight the focus is on "%s", not on the text of the next question' % r)
        d.key('Tab', 'Tab', 9)
        time.sleep(0.15)
        r = d.js(at)
        if r != 'first':
            p.append('the Tab after ArrowRight goes to "%s", not to the first option' % r)
    errs = d.js("window.__errs || []")
    if errs:
        p.append('console errors: %s' % errs[:2])
    # time-up: a saved record with the flag, reloaded: the button changes nothing. The quiz page saves its in-memory session on
    # `pagehide`, which would overwrite a record written while it is open: leave it for a plain same-origin page first, write the
    # record there, then load the quiz again
    hash_ = d.js("location.hash")
    d.cdp.call('Page.navigate', url=rc.walk.base + '/api/info')
    time.sleep(1.0)
    sj = saved_json(d)
    if not sj:
        p.append('time-up: no saved session record to reload')
    else:
        # v3.8: under a key of its own, else the server's state of the session (sent as the page was left) would take its place
        for k in ('strikes', 'rev', 'dirty', 'replaces', 'win'):
            sj.pop(k, None)
        sj.update({'limit': 1800, 'warned': True, 'timeUp': True, 'key': os.urandom(16).hex()})
        d.js("(() => { const k = Object.keys(localStorage).find((x) => /session\\.v1$/.test(x)); localStorage.setItem(k, %s); return 1 })()" % json.dumps(json.dumps(sj)))
        # The reload starts the time-up submit at once, which would leave the quiz page (and its buttons): hold its POST so the
        # page stays on the time-up overlay with the options under it (start_quiz of the next case clears the held session)
        script = d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=HOLD_ATTEMPT_JS)
        try:
            d.cdp.call('Page.navigate', url=rc.walk.base + '/' + (hash_ or '#/quiz'))
            time.sleep(2.0)
            if not until(d, "document.querySelector('.timeup-card') && document.querySelector('.strike-btn')", 8.0):
                p.append('time-up: the reloaded quiz shows no time-up overlay over the strike buttons')
            else:
                state = d.js("""(() => { const b = document.querySelector('.strike-btn'); b.click(); const a = document.querySelector('.strike-btn');
                  return a ? a.getAttribute('aria-pressed') : 'gone' })()""")
                time.sleep(0.6)
                if state != 'false':
                    p.append('time-up: after the tap the strike button reads aria-pressed %s, expected false' % state)
                if d.js("document.querySelectorAll('.strike-btn[aria-pressed=true], .opt-row.is-struck').length"):
                    p.append('time-up: an option turned struck after the tap')
                after = saved_json(d)
                if after and after.get('strikes'):
                    p.append('time-up: the saved JSON got strikes %s' % after['strikes'])
        finally:
            try:
                d.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=(script or {}).get('identifier'))
            except Exception:
                pass
    rec_shot(rc, 'W-V34-ST-A11Y', 'a11y', 'riley', size, lang, theme, p, d,
             'labels and aria-pressed per key, struck text read, Tab order option -> strike -> option, small focus ring around "ab", '
             'forced colours, focus on the next question after the arrow key, time-up refuses a strike')


# ------------------------------------------------------------------------------------------------ registration
def g_v34_st(rc):
    cases(rc, 'W-V34-ST-LAY', lay_case, LAY_SIZES, both_themes(rc))
    cases(rc, 'W-V34-ST-TOG', tog_case, [PHONE, SMALL, DESKTOP], both_themes(rc))
    cases(rc, 'W-V34-ST-PICK', pick_case, [PHONE])
    cases(rc, 'W-V34-ST-SAVE', save_case, [PHONE])
    cases(rc, 'W-V34-ST-CHK', chk_case, [PHONE, (844, 390)])
    cases(rc, 'W-V34-ST-HS', hs_case, [PHONE])
    cases(rc, 'W-V34-ST-HAND', hand_case, [PHONE, SMALL])
    cases(rc, 'W-V34-ST-KEY', key_case, [DESKTOP])
    cases(rc, 'W-V34-ST-A11Y', a11y_case, [PHONE, DESKTOP])


GROUPS_V34_ST = [g_v34_st]
