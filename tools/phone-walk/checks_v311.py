"""v3.1.1 checks: an exam draws from ONE question bank, and the tap rule on Exam & practice (study page).

  W-V311-EX-1   study (lee)  ticking sheets of two banks disables Start exam (`disabled` attribute) and shows the warning
                             `.home-scope.home-scope-warn` with the text of home.examOneBank; Start practice stays enabled;
                             several sheets of one bank keep Start exam enabled; ticking only one bank re-enables it
  W-V311-TAP-1  study (lee)  tapping a bank name folds / unfolds its sheets without ticking; tapping its checkbox ticks without
                             folding; tapping a sheet name ticks the sheet

Registered in checks.py (GROUPS_V311); run alone with --only 'W-V311-*'. Made-up seed data only.
"""
import time

from checks import LANGS, SETUP, goto, until
from checks_v13 import verdict
from checks_v22 import js

PHONES = [(393, 852)]
DESKTOP = (1280, 800)
WARN = {'en': 'An exam uses one question bank (2 selected); practice can mix them',
        'zh': '考试只能选一个题库（已选 2 个），练习可以混选',
        'ja': '試験は 1 つの問題集だけです（2 個選択中）。練習なら混ぜられます'}

STATE_JS = """
const gx = document.querySelector('.home-go-exam'), gp = document.querySelector('.home-go-practice');
const sc = document.querySelector('.home-scope');
return {exam: gx ? gx.disabled : null, practice: gp ? gp.disabled : null, warn: !!(sc && sc.classList.contains('home-scope-warn')),
  text: sc ? sc.textContent.trim() : null, ticked: [...document.querySelectorAll('.home-sheetrow input:checked')].length};"""

# clears the selection (the "none" button, or every ticked box)
CLEAR_JS = """(() => { const n = document.querySelectorAll('.home-pickacts .btn')[1]; if (n) n.click();
  else document.querySelectorAll('.home-picklist input:checked').forEach((b) => b.click()); return 1 })()"""
# the plain (non-AI) banks that have a usable sheet, by index among every .home-bank
BANKS_JS = """(() => [...document.querySelectorAll('.home-bank')].map((b, i) => ({i, ai: !!b.querySelector('.ai-badge'),
  sheets: b.querySelectorAll('.home-sheetrow:not(.off) input').length})))()"""
# first sheet name of bank i: its index among every usable sheet row
SHEET_IDX_JS = """(() => { const rows = [...document.querySelectorAll('.home-sheetrow:not(.off)')];
  const b = document.querySelectorAll('.home-bank')[%d]; return rows.indexOf(b.querySelector('.home-sheetrow:not(.off)')) })()"""
TAP_STATE_JS = """
const bk = document.querySelectorAll('.home-bank')[%d];
const bx = bk.querySelector('.home-bankhead input[type=checkbox]'), ex = bk.querySelector('.home-expand');
const shs = [...bk.querySelectorAll('.home-sheetrow:not(.off) input')];
return {open: ex.getAttribute('aria-expanded') === 'true', hidden: bk.querySelector('.home-sheets').hidden, checked: bx.checked,
  sheets: shs.map((c) => c.checked)};"""


def study_ready(d):
    goto(d, SETUP, 1.8)
    until(d, "document.querySelector('.home-bank')", 12.0)
    time.sleep(0.4)


def pickable(d):
    return [b for b in d.js(BANKS_JS) if not b['ai'] and b['sheets'] > 0]


def click_bank_box(d, i):
    d.js("(() => { document.querySelectorAll('.home-bank')[%d].querySelector('.home-bankhead input[type=checkbox]').click(); return 1 })()" % i)
    time.sleep(0.35)


def ex1_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    study_ready(d)
    p = []
    banks = pickable(d)
    d.js(CLEAR_JS)
    time.sleep(0.3)
    if len(banks) < 2:
        p.append('fewer than two pickable banks in the seed (%d)' % len(banks))
    else:
        a, b = banks[0]['i'], banks[1]['i']
        click_bank_box(d, a)
        s1 = js(d, STATE_JS)
        if s1['exam'] or s1['warn']:
            p.append('one bank ticked: Start exam disabled=%s, warning=%s' % (s1['exam'], s1['warn']))
        click_bank_box(d, b)
        s2 = js(d, STATE_JS)
        if s2['exam'] is not True:
            p.append('two banks ticked: Start exam is not disabled')
        if not s2['warn']:
            p.append('two banks ticked: no .home-scope-warn')
        if s2['text'] != WARN[lang]:
            p.append('warning text %r, expected %r' % (s2['text'], WARN[lang]))
        if s2['practice']:
            p.append('two banks ticked: Start practice is disabled')
        click_bank_box(d, b)
        s3 = js(d, STATE_JS)
        if s3['exam'] or s3['warn']:
            p.append('back to one bank: Start exam disabled=%s, warning=%s' % (s3['exam'], s3['warn']))
        # several sheets of ONE bank stay allowed
        many = next((x for x in banks if x['sheets'] >= 2), None)
        if many:
            d.js(CLEAR_JS)
            time.sleep(0.3)
            d.js("(() => { document.querySelectorAll('.home-bank')[%d].querySelectorAll('.home-sheetrow:not(.off) input').forEach((c) => c.click()); return 1 })()" % many['i'])
            time.sleep(0.35)
            s4 = js(d, STATE_JS)
            if s4['exam'] or s4['warn'] or s4['ticked'] < 2:
                p.append('%d sheets of one bank: Start exam disabled=%s, warning=%s' % (s4['ticked'], s4['exam'], s4['warn']))
    verdict(rc, 'W-V311-EX-1', 'study', 'one-bank-exam', 'lee', lang, theme, size, d, p,
            'two banks disable Start exam with the warning, practice stays enabled, one bank (or several sheets of it) enables it again')


def tap_case(rc, lang, theme, size):
    d = rc.dev('lee', lang, theme, size)
    study_ready(d)
    p = []
    banks = pickable(d)
    d.js(CLEAR_JS)
    time.sleep(0.3)
    if not banks:
        p.append('no pickable bank')
    else:
        i = banks[0]['i']

        def st():
            return js(d, TAP_STATE_JS % i)

        s0 = st()
        d.tap_sel('.home-bankrow .name', i, 0.5)
        s1 = st()
        if s1['open'] == s0['open'] or s1['hidden'] == s0['hidden']:
            p.append('tapping the bank name did not fold / unfold the sheets')
        if s1['checked'] or any(s1['sheets']):
            p.append('tapping the bank name ticked it')
        d.tap_sel('.home-bankhead input[type=checkbox]', i, 0.5)
        s2 = st()
        if not s2['checked'] or not all(s2['sheets']):
            p.append('tapping the bank checkbox did not tick every sheet')
        if s2['open'] != s1['open']:
            p.append('tapping the bank checkbox folded / unfolded the sheets')
        # the sheets visible and nothing ticked, then a tap on a sheet name
        if not s2['open']:
            d.tap_sel('.home-bankrow .name', i, 0.5)
        d.js(CLEAR_JS)
        time.sleep(0.3)
        until(d, "!document.querySelectorAll('.home-sheets')[%d].hidden" % i, 3.0)
        idx = d.js(SHEET_IDX_JS % i)
        d.tap_sel('.home-sheetrow:not(.off) .name', idx, 0.5)
        s3 = st()
        if not s3['sheets'] or not s3['sheets'][0]:
            p.append('tapping a sheet name did not tick the sheet')
    verdict(rc, 'W-V311-TAP-1', 'study', 'tap-rule', 'lee', lang, theme, size, d, p,
            'the bank name folds without ticking, its checkbox ticks without folding, a sheet name ticks')


def go(rc, cid, page, fn, sizes):
    if not rc.want(cid) or not rc.walk.wants_page(page):
        return
    for lang in rc.langs(LANGS):
        for size in rc.sizes(sizes, lambda s: True):
            rc.guard(cid, page, fn, rc, lang, rc.themes(['light'])[0], size)


def g_v311(rc):
    go(rc, 'W-V311-EX-1', 'study', ex1_case, PHONES + [DESKTOP])
    go(rc, 'W-V311-TAP-1', 'study', tap_case, PHONES + [DESKTOP])


GROUPS_V311 = [g_v311]
