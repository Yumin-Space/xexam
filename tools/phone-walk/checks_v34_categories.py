# -*- coding: utf-8 -*-
"""v3.4 walk checks, feature A: choose the category of a new bank (Excel preview, AI import confirm, AI generation start) and
move one bank at a time in the category manager. Made-up accounts and data only: the seed bank `Science` / `Everyday life`
categories (see checks_v31_categories.py), the 51-question `Long sample bank`, and a made-up workbook copied to
`Walk category sample.xlsx`. The category the walk creates is `Walk v34`. Every check that changes data restores the seed in
`finally` (`cleanup_v34`).

  W-V34-CAT-1a banks (admin)    layout only, nothing written: after an upload the preview has `#bk-catpick` (the select) above
                                `.bk-acts`; options = the categories in (sort, id) order, then Uncategorised (default);
                                `.catpick-new` is there, >= 44 px on phones, clear of the select (it may wrap); no sideways scroll
  W-V34-CAT-1b banks (admin)    upload, pick `Science`, confirm: `#bk-done` names Science, the card is the last one of the Science
                                group, `GET /api/banks` agrees
  W-V34-CAT-2  banks (admin)    `.catpick-new` opens `dialog.catpick-dlg` (focus: the title on touch screens, `#catpick-name` on a
                                desktop); an empty name shows `banks.cat.nameBad`, `science` shows "already exists" and keeps the
                                dialog, `Walk v34` closes it, selects the new category and focuses `#bk-catpick`
  W-V34-CAT-3  banks (sam)      a bank manager has no `#bk-catpick`; the confirm body has no `categoryId`; the bank is uncategorised
  W-V34-CAT-4  banks (admin,sam) AI import confirm dialog (made-up job): admin has `.gen-cfm .catpick-sel` between the name box and
                                the buttons, the confirm body carries `categoryId`; at 844x390 the buttons scroll into view; sam has
                                no picker and no `categoryId` (None when the stack has no AI+ for sam)
  W-V34-CAT-5  study (admin)    AI generation start dialog `#gen-cat`: one source category -> preselected + the "same" hint; sources
                                in two categories -> Uncategorised + the "mixed" hint; only uncategorised -> no hint
  W-V34-CAT-6  banks (admin)    category manager: `#bkc-bmove-<id>` moves `Long sample bank` to Science and back (list follows,
                                page behind follows, focus returns to the button); row without overlap, controls >= 44 px

Registered in checks.py (GROUPS_V34_CAT); run alone with --only 'W-V34-CAT-*'. DOM hooks: `#bk-catpick`, `#bk-catpick-new`,
`.catpick`, `.catpick-sel`, `.catpick-new`, `.catpick-hint`, `#bk-catpick-err`, `#gen-cat`, `dialog.catpick-dlg`, `#catpick-name`,
`#bkc-bmove-<id>`, `.bkc-move`, `#bkc-toggle-<id|0>`. Each case keeps its own sizes under --full too; --widths replaces them.
"""
import json
import os
import re
import shutil
import tempfile
import time

from checks import CHECKS_JS, cat, goto, phone, until
from checks_v13 import common, verdict
from checks_v22 import js
from checks_v31_categories import HIT, UNCAT_RE, bank_id, cat_state, open_banks, restore_seed
from checks_v33 import cases

DESKTOP = (1280, 800)
ALL = [(320, 640), (360, 740), (393, 852), (440, 956), (844, 390), DESKTOP]
DATA = [(393, 852), DESKTOP]
NEW_CAT = 'Walk v34'
SAMPLE_BASE = 'Walk category sample'
SAMPLE_FILE = SAMPLE_BASE + '.xlsx'
LONG_BANK = 'Long sample bank'
TOP_DLG = "[...document.querySelectorAll('dialog[open]')].pop()"


# ------------------------------------------------------------------------------------------------ helpers
def sample_file(rc):
    """The made-up workbook as `Walk category sample.xlsx` (built once into a sub-folder of the walk's temporary folder, which
    the walk removes when it ends)."""
    if 'v34-sample' not in rc.cache:
        import demo_banks
        work = tempfile.mkdtemp(prefix='v34-', dir=rc.walk.stack.work)
        made = demo_banks.build(os.path.join(work, 'src'))
        src = sorted(made.values())[0]
        dst = os.path.join(work, SAMPLE_FILE)
        shutil.copyfile(src, dst)
        rc.cache['v34-sample'] = dst
    return rc.cache['v34-sample']


def upload(d, path):
    """The browser-side upload: sets the hidden #bk-file input through the DevTools protocol (fires `change`); True once the preview shows."""
    root = d.cdp.call('DOM.getDocument', depth=0)['root']['nodeId']
    node = d.cdp.call('DOM.querySelector', nodeId=root, selector='#bk-file')['nodeId']
    if not node:
        return False
    d.cdp.call('DOM.setFileInputFiles', nodeId=node, files=[path])
    return until(d, "document.querySelector('#bk-import .bk-acts')", 10.0)


def cleanup_v34(rc):
    """Seed restored (checks_v31_categories.restore_seed), the `Walk v34` category and every `Walk category sample*` bank deleted, the
    staged import cancelled. Used in `finally`, so a failed step never leaks into the next check."""
    try:
        restore_seed(rc)
    except Exception:
        pass
    s = rc.session('admin')
    try:
        s.call('/api/import/cancel', {})
    except Exception:
        pass
    try:
        banks, cats = cat_state(rc)
        for c in cats:
            if c['name'] == NEW_CAT:
                s.call('/api/banks/categories', {'op': 'delete', 'id': c['id']})
        for b in banks:
            if b['name'].startswith(SAMPLE_BASE):
                s.call('/api/banks/delete', {'id': b['id'], 'withRecords': True})
    except Exception:
        pass


def cat_id(rc, name):
    return next((c['id'] for c in cat_state(rc)[1] if c['name'] == name), None)


def pick_category(d, sel, name):
    """Chooses the option called `name` in the <select> `sel` (a CSS selector) and fires `change`; False when there is none."""
    return d.js("""(() => { const s = document.querySelector(%s); if (!s) return false;
      const o = [...s.options].find((x) => x.textContent.trim() === %s); if (!o) return false;
      s.value = o.value; s.dispatchEvent(new Event('input', {bubbles: true})); s.dispatchEvent(new Event('change', {bubbles: true})); return true })()"""
                % (json.dumps(sel), json.dumps(name)))


def set_input(d, sel, value):
    d.js("""(() => { const i = document.querySelector(%s); if (!i) return 0;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, %s);
      i.dispatchEvent(new Event('input', {bubbles: true})); return 1 })()""" % (json.dumps(sel), json.dumps(value)))


def wait_bank(rc, name_prefix, seconds=12.0):
    end = time.time() + seconds
    while time.time() < end:
        banks, _ = cat_state(rc)
        b = next((x for x in banks if x['name'].startswith(name_prefix)), None)
        if b:
            return b
        time.sleep(0.5)
    return None


# What the picker looks like: the select, the New button, the label, the hint, and where they sit
PICKER_JS = HIT + """
const sel = document.querySelector(%s); if (!sel) return {found: false};
const wrap = sel.closest('.catpick'), nb = wrap && wrap.querySelector('.catpick-new'), lab = wrap && wrap.querySelector('label.catpick-l');
const host = %s;  // a JS expression (not a JSON string)
const out = {found: true, wrap: !!wrap, newBtn: !!nb, options: [...sel.options].map((o) => ({v: o.value, t: o.textContent.trim()})), value: sel.value,
  hasNew: [...sel.options].some((o) => /__new|^new$/i.test(o.value))};
if (!wrap || !nb) return out;
const bs = box(sel), bn = box(nb), bw = box(wrap), bh = host ? box(host) : null;
out.sel = hit(sel); out.nb = hit(nb);
out.overlap = Math.min(bs.r, bn.r) - Math.max(bs.l, bn.l) > 0.5 && Math.min(bs.b, bn.b) - Math.max(bs.t, bn.t) > 0.5;
out.wrapped = bn.t >= bs.b - 0.5;
out.inside = bw.l >= -0.5 && bw.r <= innerWidth + 0.5 && bn.r <= innerWidth + 0.5 && bs.r <= innerWidth + 0.5 && (!bh || (bn.r <= bh.r + 0.5 && bs.r <= bh.r + 0.5 && bs.l >= bh.l - 0.5));
out.labelFits = !lab || lab.scrollWidth <= lab.clientWidth + 1;
out.font = parseFloat(getComputedStyle(sel).fontSize);
out.sideways = document.documentElement.scrollWidth - innerWidth;
out.top = bw.t; out.bottom = bw.b;
return out;"""


def picker_problems(r, size, p, label):
    """Shared geometry judgement of one picker measure."""
    if not r.get('found'):
        p.append('%s: no picker select' % label)
        return False
    if not r['wrap'] or not r['newBtn']:
        p.append('%s: no .catpick wrapper / .catpick-new button' % label)
        return False
    if r['hasNew']:
        p.append('%s: the select has a "new category" option (it must be a separate button)' % label)
    if r['overlap']:
        p.append('%s: the select and the New button overlap' % label)
    if not r['inside']:
        p.append('%s: the picker leaves the screen or its card' % label)
    if not r['labelFits']:
        p.append('%s: the label is cut off' % label)
    if r['sideways'] > 1:
        p.append('%s: the page is %d px wider than the viewport' % (label, r['sideways']))
    if phone(size):
        if min(r['nb']['w'], r['nb']['h']) < 43.5:
            p.append('%s: the New button is %dx%d px (< 44)' % (label, round(r['nb']['w']), round(r['nb']['h'])))
        if r['sel']['h'] < 43.5:
            p.append('%s: the select is %d px high (< 44)' % (label, round(r['sel']['h'])))
        if r['font'] < 15.9:
            p.append('%s: the select font is %.1f px (< 16, iOS zooms the page on focus)' % (label, r['font']))
    return True


def server_order(rc):
    """The category names the way pickerOptions orders them: (sort, id), then Uncategorised."""
    cats = cat_state(rc)[1]
    return [c['name'] for c in sorted(cats, key=lambda c: (c.get('sort', 0), c['id']))]


# ------------------------------------------------------------------------------------------------ W-V34-CAT-1a
def cat1a_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []
    try:
        cleanup_v34(rc)
        want = server_order(rc)
        open_banks(d)
        if not upload(d, sample_file(rc)):
            p.append('no preview after the upload')
        else:
            time.sleep(0.5)
            r = js(d, PICKER_JS % (json.dumps('#bk-catpick'), "document.querySelector('#bk-import')"))
            if picker_problems(r, size, p, 'preview'):
                above = d.js("(() => { const a = document.querySelector('#bk-import .bk-acts'), s = document.getElementById('bk-catpick').closest('.catpick');"
                             " return !!a && s.getBoundingClientRect().bottom <= a.getBoundingClientRect().top + 0.5 })()")
                if not above:
                    p.append('the picker is not above .bk-acts')
                names = [o['t'] for o in r['options']]
                if len(names) != len(want) + 1 or names[:len(want)] != want or not UNCAT_RE.search(names[-1]):
                    p.append('options %s, expected %s + Uncategorised' % (names, want))
                if r['value'] != '':
                    p.append('the default is "%s", expected Uncategorised' % r['value'])
            p += ['common: ' + x for x in common(d, size)[:3]]
    finally:
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-1a', 'banks', 'picker-layout', 'admin', lang, theme, size, d, p,
            'picker above the buttons, %d categories + Uncategorised by default, New button clear and >= 44 px on phones' % len(want))


# ------------------------------------------------------------------------------------------------ W-V34-CAT-1b
def cat1b_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []
    try:
        cleanup_v34(rc)
        sci = cat_id(rc, 'Science')
        open_banks(d)
        if sci is None:
            p.append('the seed has no Science category')
        elif not upload(d, sample_file(rc)):
            p.append('no preview after the upload')
        elif not pick_category(d, '#bk-catpick', 'Science'):
            p.append('no Science option in #bk-catpick')
        else:
            d.tap_sel('#bk-import .bk-acts .btn.primary', 0, 0.5)
            if not until(d, "document.getElementById('bk-done')", 25.0):
                p.append('no #bk-done after the confirm')
            else:
                time.sleep(0.6)
                said = d.js("document.getElementById('bk-done').textContent")
                want = cat(lang, 'banks.done.category').replace('{name}', 'Science')
                if want not in said:
                    p.append('#bk-done does not say "%s": %s' % (want, said[:120]))
                b = wait_bank(rc, SAMPLE_BASE)
                if not b:
                    p.append('the server has no new bank')
                elif b.get('categoryId') != sci:
                    p.append('the server put the bank in category %s, expected Science (%s)' % (b.get('categoryId'), sci))
                placed = js(d, """const cats = [...document.querySelectorAll('.bk-cat')];
                  const sec = cats.find((c) => { const n = c.querySelector('.bk-catname'); return n && n.textContent.trim() === 'Science'; });
                  if (!sec) return {sec: false};
                  const cards = [...sec.querySelectorAll('.bk-bank')];
                  const last = cards[cards.length - 1];
                  return {sec: true, n: cards.length, last: last ? (last.querySelector('.bk-bankname') || last).textContent.trim() : ''};""")
                if not placed.get('sec'):
                    p.append('no Science group on the page')
                elif not placed['last'].startswith(SAMPLE_BASE):
                    p.append('the last card of Science is "%s", expected the new bank' % placed['last'])
    finally:
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-1b', 'banks', 'import-science', 'admin', lang, theme, size, d, p,
            'imported into Science: the done box says so, the card ends the group, the server agrees')


# ------------------------------------------------------------------------------------------------ W-V34-CAT-2
def cat2_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []
    try:
        cleanup_v34(rc)
        open_banks(d)
        if not upload(d, sample_file(rc)):
            p.append('no preview after the upload')
        else:
            d.tap_sel('#bk-catpick-new', 0, 0.7)
            if not until(d, "(() => { const t = %s; return !!t && t.classList.contains('catpick-dlg') })()" % TOP_DLG, 5.0):
                p.append('.catpick-new did not open dialog.catpick-dlg')
            else:
                time.sleep(0.5)
                coarse = d.js("matchMedia('(pointer: coarse)').matches")
                f = d.js("""(() => { const t = %s, a = document.activeElement;
                  return {inDlg: !!a && t.contains(a), id: a ? a.id : '', input: !!document.getElementById('catpick-name'),
                    label: !!document.querySelector('label[for="catpick-name"]')} })()""" % TOP_DLG)
                if not f['input'] or not f['label']:
                    p.append('the dialog has no #catpick-name input with its label')
                if coarse and (f['id'] == 'catpick-name' or not f['inDlg']):
                    p.append('touch screen: the focus is %r, expected the dialog title (not the input)' % f['id'])
                if not coarse and f['id'] != 'catpick-name':
                    p.append('desktop: the focus is %r, expected #catpick-name' % f['id'])
                submit = "(() => { const t = %s; const b = t && t.querySelector('.acts .btn.primary'); if (b) b.click(); return !!b })()" % TOP_DLG
                text = "(() => { const t = %s; return t ? t.textContent.replace(/\\s+/g, ' ') : '' })()" % TOP_DLG
                # an empty name
                set_input(d, '#catpick-name', '')
                d.js(submit)
                time.sleep(0.5)
                bad = cat(lang, 'banks.cat.nameBad')
                if bad not in d.js(text):
                    p.append('an empty name shows no "%s"' % bad)
                # a name that exists (ASCII case folds)
                set_input(d, '#catpick-name', 'science')
                d.js(submit)
                time.sleep(0.6)
                taken = cat(lang, 'banks.catpick.taken')
                if taken not in d.js(text):
                    p.append('"science" shows no "%s"' % taken)
                if not d.js("(() => { const t = %s; return !!t && t.classList.contains('catpick-dlg') })()" % TOP_DLG):
                    p.append('the dialog closed on a name that already exists')
                # a new name: the dialog closes, the new category is chosen and focused
                set_input(d, '#catpick-name', NEW_CAT)
                d.js(submit)
                if not until(d, "!document.querySelector('dialog.catpick-dlg[open]')", 8.0):
                    p.append('the dialog did not close after a new name')
                time.sleep(0.6)
                if NEW_CAT not in [c['name'] for c in cat_state(rc)[1]]:
                    p.append('the server has no category "%s"' % NEW_CAT)
                r = d.js("""(() => { const s = document.getElementById('bk-catpick'); if (!s) return null;
                  return {sel: s.options[s.selectedIndex] ? s.options[s.selectedIndex].textContent.trim() : '', focus: document.activeElement === s} })()""")
                if not r:
                    p.append('#bk-catpick is gone after the new category')
                else:
                    if r['sel'] != NEW_CAT:
                        p.append('the picker shows "%s", expected "%s"' % (r['sel'], NEW_CAT))
                    if not r['focus']:
                        p.append('the focus is not on #bk-catpick')
    finally:
        try:
            d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
        except Exception:
            pass
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-2', 'banks', 'new-category', 'admin', lang, theme, size, d, p,
            'New category dialog: focus right, empty / existing names refused, "%s" created, chosen and focused' % NEW_CAT)


# ------------------------------------------------------------------------------------------------ W-V34-CAT-3
SPY_JS = """(() => { if (window.__cfmBodies) { window.__cfmBodies.length = 0; return 1 } window.__cfmBodies = []; const real = window.fetch.bind(window);
  window.fetch = (u, init) => { if (String(u).includes('/api/import/confirm')) window.__cfmBodies.push(init && init.body ? String(init.body) : ''); return real(u, init); }; return 1 })()"""


def cat3_case(rc, lang, theme, size):
    d = rc.dev('sam', lang, theme, size)
    p = []
    try:
        cleanup_v34(rc)
        open_banks(d)
        d.js(SPY_JS)
        if not upload(d, sample_file(rc)):
            p.append('no preview after the upload')
        else:
            time.sleep(0.4)
            if d.js("!!document.getElementById('bk-catpick') || !!document.querySelector('#bk-import .catpick')"):
                p.append('a bank manager sees the category picker')
            d.tap_sel('#bk-import .bk-acts .btn.primary', 0, 0.5)
            if not until(d, "document.getElementById('bk-done')", 25.0):
                p.append('no #bk-done after the confirm')
            bodies = d.js("window.__cfmBodies || []")
            if not bodies:
                p.append('the confirm request was not seen')
            elif any('categoryId' in b for b in bodies):
                p.append('the confirm body carries categoryId: %s' % bodies[0])
            b = wait_bank(rc, SAMPLE_BASE)
            if not b:
                p.append('the server has no new bank')
            elif b.get('categoryId') is not None:
                p.append('the new bank is in category %s, expected Uncategorised' % b.get('categoryId'))
    finally:
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-3', 'banks', 'manager-no-picker', 'sam', lang, theme, size, d, p,
            'no picker for a bank manager, no categoryId in the confirm body, the bank is uncategorised')


# ------------------------------------------------------------------------------------------------ W-V34-CAT-4
def cat4_case(rc, lang, theme, size, user):
    from checks import FAKE_JS
    d = rc.dev(user, lang, theme, size)
    now = 'Math.floor(Date.now() / 1000)'
    job_js = """window.__fakeJob = {id: 987034, state: 'running', phase: 'confirm', source: 'file', name: 'Made-up notes_%s_20261203120000', from: [], fromCount: 0,
      file: {name: 'Made-up notes.docx', type: 'docx', size: 2048}, mode: 'questions', found: 8, read: {done: 3, total: 3}, confirmBy: %s + 3000,
      made: 0, goal: 8, calls: 3, createdAt: %s - 60, startedAt: %s - 50, bankId: null, error: null, charged: false}; 1""" % (user, now, now, now)
    script = d.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=FAKE_JS + ';' + job_js)
    p = []
    state = 'import-confirm'
    try:
        cleanup_v34(rc)
        sci = cat_id(rc, 'Science')
        goto(d, '#/banks', 1.0)
        d.reload(3.0)
        if not until(d, "!!document.querySelector('dialog.gen-cfm[open]')", 14):
            rc.rec('W-V34-CAT-4', 'banks', state, user, size, lang, theme, None, 'the AI import confirm dialog did not open (no AI+ for %s on this stack)' % user)
            return
        time.sleep(0.4)
        d.js(CHECKS_JS)                                  # the reload dropped the in-page helpers (window.__walk) of goto()
        r = d.js("""(() => { const dlg = document.querySelector('dialog.gen-cfm'); const sel = dlg.querySelector('.catpick-sel'); const n = dlg.querySelector('input.gen-cfm-name');
          const acts = dlg.querySelector('.acts'); const b = (e) => e.getBoundingClientRect();
          if (!sel) return {sel: false};
          const w = sel.closest('.catpick');
          // a short landscape sheet scrolls under its sticky button row: measure with the picker scrolled into view
          w.scrollIntoView({block: 'center'});
          return {sel: true, afterName: b(n).bottom <= b(w).top + 0.5, beforeActs: b(w).bottom <= b(acts).top + 0.5, id: sel.id} })()""")
        if user == 'admin':
            if not r['sel']:
                p.append('the administrator has no .gen-cfm .catpick-sel')
            else:
                if not r['afterName'] or not r['beforeActs']:
                    p.append('the picker is not between the name box (%s) and the buttons (%s)' % (r['afterName'], r['beforeActs']))
                geo = js(d, PICKER_JS % (json.dumps('dialog.gen-cfm .catpick-sel'), "document.querySelector('dialog.gen-cfm')"))
                picker_problems(geo, size, p, 'confirm dialog')
                # the buttons can be reached (a short landscape screen scrolls)
                seen = d.js("""(() => { const a = document.querySelector('dialog.gen-cfm .acts'); a.scrollIntoView({block: 'end'});
                  const r = a.getBoundingClientRect(); return r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5 })()""")
                if not seen:
                    p.append('.acts cannot be scrolled fully into the screen')
                if size[0] > size[1] and size[1] < 500:
                    state = 'import-confirm-land'
                elif sci is not None:
                    if not pick_category(d, 'dialog.gen-cfm .catpick-sel', 'Science'):
                        p.append('no Science option in the confirm dialog')
                    d.js("document.querySelector('dialog.gen-cfm .acts .btn.primary').click(); 1")
                    time.sleep(1.0)
                    sent = d.js("window.__cfm || []")
                    if not sent or sent[0].get('categoryId') != sci:
                        p.append('the confirm request carries %s, expected categoryId %s' % (sent, sci))
        else:
            if r['sel']:
                p.append('a bank manager sees the picker in the AI import confirm dialog')
            d.js("document.querySelector('dialog.gen-cfm .acts .btn.primary').click(); 1")
            time.sleep(1.0)
            sent = d.js("window.__cfm || []")
            if not sent:
                p.append('the confirm request was not seen')
            elif 'categoryId' in sent[0]:
                p.append('the confirm request carries categoryId: %s' % sent[0])
        d.js("(() => { const x = document.querySelector('dialog.gen-cfm[open]'); if (x) x.close('cancel'); window.__fakeJob = null; return 1 })()")
    finally:
        try:
            d.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=(script or {}).get('identifier'))
        except Exception:
            pass
        d.reload(1.5)
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-4', 'banks', state, user, lang, theme, size, d, p,
            'AI import confirm: %s' % ('picker between name and buttons, categoryId sent' if user == 'admin' else 'no picker, no categoryId'))


# ------------------------------------------------------------------------------------------------ W-V34-CAT-5
UNTICK_ALL_JS = """(() => { for (const b of document.querySelectorAll('.home-setup input[type=checkbox]')) if (b.checked) b.click(); return 1 })()"""
TICK_BANKS_JS = """((names) => { for (const bank of document.querySelectorAll('.home-bank')) {
  const n = bank.querySelector('.home-bankhead .name'); const box = bank.querySelector('.home-bankhead input[type=checkbox]');
  if (n && box && names.some((x) => n.textContent.trim().startsWith(x)) && !box.checked) box.click(); } return 1 })"""


def cat5_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []
    adm = rc.session('admin')
    # The seed banks hold 7 and 5 questions, under the default minimum source size (30): lower it for the case (as W-L26 /
    # scenes.py do), restored in finally
    before = adm.call('/api/ai/admin/limits').get('limits', {}).get('genMinSource')
    adm.call('/api/ai/admin/limits', {'genMinSource': 5})
    try:
        cleanup_v34(rc)
        goto(d, '#/study', 2.0)
        until(d, "document.querySelector('.home-bank')", 10.0)
        scen = [('same', ['General knowledge'], 'Science', 'aigen.dlg.catSame'),
                ('mixed', ['General knowledge', 'Kitchen basics'], None, 'aigen.dlg.catMixed'),
                ('none', [LONG_BANK], None, None)]
        ran = 0
        off = []   # scenes whose AI generation button is not usable (no AI on this stack, or the limit reached)
        for tag, names, want_cat, hint_key in scen:
            d.js(UNTICK_ALL_JS)
            time.sleep(0.3)
            d.js('(%s)(%s)' % (TICK_BANKS_JS, json.dumps(names)))
            time.sleep(0.5)
            if not d.js("!!document.querySelector('.home-setup-head .gen-btn:not([aria-disabled=true])')"):
                off.append(tag)
                continue
            d.tap_sel('.home-setup-head .gen-btn', 0, 0.6)
            if not until(d, "document.querySelector('dialog[open] #gen-cat')", 6.0):
                p.append('%s: the start dialog has no #gen-cat' % tag)
                d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
                continue
            ran += 1
            time.sleep(0.3)
            r = d.js("""(() => { const s = document.getElementById('gen-cat'); const h = document.getElementById('gen-cat-hint');
              const dlg = s.closest('dialog'); const b = (e) => e.getBoundingClientRect(); const q = dlg.querySelector('.gen-quota');
              const w = s.closest('.catpick');
              return {sel: s.options[s.selectedIndex] ? s.options[s.selectedIndex].textContent.trim() : '', hint: h ? h.textContent.trim() : '',
                inside: b(dlg).left >= -0.5 && b(dlg).right <= innerWidth + 0.5, before: !q || b(w).bottom <= b(q).top + 0.5} })()""")
            if want_cat:
                if r['sel'] != want_cat:
                    p.append('%s: the picker shows "%s", expected "%s"' % (tag, r['sel'], want_cat))
            elif not UNCAT_RE.search(r['sel']):
                p.append('%s: the picker shows "%s", expected Uncategorised' % (tag, r['sel']))
            if hint_key:
                want = cat(lang, hint_key).replace('{name}', want_cat or '').replace('{none}', cat(lang, 'banks.cat.none'))
                if r['hint'] != want:
                    p.append('%s: hint "%s", expected "%s"' % (tag, r['hint'], want))
            elif r['hint']:
                p.append('%s: unexpected hint "%s"' % (tag, r['hint']))
            if not r['inside'] or not r['before']:
                p.append('%s: the picker leaves the dialog or sits below the quota line' % tag)
            geo = js(d, PICKER_JS % (json.dumps('#gen-cat'), "document.querySelector('dialog[open]')"))
            picker_problems(geo, size, p, tag)
            d.js("(() => { const x = document.querySelector('dialog[open]'); const c = x && [...x.querySelectorAll('.acts .btn')].find((b) => !b.classList.contains('primary')); if (c) c.click(); else if (x) x.close('cancel'); return 1 })()")
            time.sleep(0.4)
        if ran == 0 and len(off) == len(scen):
            rc.rec('W-V34-CAT-5', 'study', 'gen-start', 'admin', size, lang, theme, None, 'no usable AI generation button on this stack')
            return
        # The button works for some selections but not for others: that is a failure
        p.extend('%s: no usable AI generation button on Home' % tag for tag in off)
    finally:
        try:
            d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
        except Exception:
            pass
        if before is not None:
            adm.call('/api/ai/admin/limits', {'genMinSource': before})
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-5', 'study', 'gen-start', 'admin', lang, theme, size, d, p,
            'start dialog: shared category preselected with its hint, mixed / uncategorised sources preselect Uncategorised')


# ------------------------------------------------------------------------------------------------ W-V34-CAT-6
def cat6_case(rc, lang, theme, size):
    d = rc.dev('admin', lang, theme, size)
    p = []
    layout_only = tuple(size) == (320, 640)
    try:
        cleanup_v34(rc)
        banks, cats = cat_state(rc)
        bid = bank_id(banks, LONG_BANK)
        sci = cat_id(rc, 'Science')
        btn = '#bkc-bmove-%d' % bid
        open_banks(d)
        d.tap_sel('#bk-catmanage', 0, 0.8)
        if not until(d, "document.querySelector('dialog.bkc-dlg[open]')", 6.0):
            p.append('#bk-catmanage did not open the manager')
        else:
            if d.js("(document.getElementById('bkc-toggle-0') || {getAttribute: () => 'true'}).getAttribute('aria-expanded')") != 'true':
                d.tap_sel('#bkc-toggle-0', 0, 0.5)
            if not until(d, "document.querySelector(%s)" % json.dumps(btn), 4.0):
                p.append('no %s in the Uncategorised list' % btn)
            else:
                geo = js(d, HIT + """const b = document.querySelector(%s), row = b.closest('.bkc-bank'), dlg = b.closest('dialog');
                  const nameEl = row.querySelector(".bkc-bankname"), bt = row.querySelector(".bkc-btns");
                  const bb = [...row.querySelectorAll('button')].filter(vis);
                  const small = bb.map((x) => [x, hit(x)]).filter(([x, h]) => Math.min(h.w, h.h) < 43.5).map(([x, h]) => (x.id || x.className) + ' ' + Math.round(h.w) + 'x' + Math.round(h.h));
                  const lab = b.querySelector('.ibtn-lbl');
                  const r = box(row), d = box(dlg), btb = box(bt), nmb = box(nameEl);
                  return {overlap: overlaps([nameEl, bt]).length, overlapBtns: overlaps(bb).length, small, labelOne: !lab || lab.getBoundingClientRect().height < 1.9 * parseFloat(getComputedStyle(lab).lineHeight || 20),
                    inside: r.l >= d.l - 0.5 && r.r <= d.r + 0.5 && btb.r <= d.r + 0.5, wrapped: btb.t >= nmb.b - 0.5, sideways: document.documentElement.scrollWidth - innerWidth,
                    cls: b.classList.contains('bkc-move')};""" % json.dumps(btn))
                if not geo['cls']:
                    p.append('%s lacks the .bkc-move class' % btn)
                if geo['overlap'] or geo['overlapBtns']:
                    p.append('the name and the buttons of the row overlap')
                if not geo['inside']:
                    p.append('the row leaves the dialog')
                if phone(size) and geo['small']:
                    p.append('controls under 44 px: %s' % '; '.join(geo['small'][:3]))
                if not geo['labelOne']:
                    p.append('the "Move..." label wraps to two lines')
                if geo['sideways'] > 1:
                    p.append('the page is %d px wider than the viewport' % geo['sideways'])
                if not layout_only:
                    if sci is None:
                        p.append('the seed has no Science category')
                    else:
                        step_move(rc, d, p, bid, btn, sci, 'Science', 'to Science')
                        if not p:
                            step_move(rc, d, p, bid, btn, None, None, 'back to Uncategorised')
    finally:
        try:
            d.js("document.querySelectorAll('dialog[open]').forEach((x) => x.close()); 1")
        except Exception:
            pass
        cleanup_v34(rc)
    verdict(rc, 'W-V34-CAT-6', 'banks', 'move-one-layout' if layout_only else 'move-one', 'admin', lang, theme, size, d, p,
            'row layout intact' if layout_only else 'the bank moved to Science and back; list, page behind and focus follow')


def step_move(rc, d, p, bid, btn, to_id, to_name, what):
    """Taps the row's Move button, chooses the target in the top dialog, confirms and checks list, server, page and focus."""
    d.tap_sel(btn, 0, 0.7)
    if not until(d, "(() => { const t = %s; return !!t && !!t.querySelector('.bkc-picks') })()" % TOP_DLG, 5.0):
        p.append('%s: the move dialog did not open' % what)
        return
    chosen = d.js("""(() => { const t = %s; const labs = [...t.querySelectorAll('.bkc-pick')];
      const want = %s; const l = labs.find((x) => { const n = x.querySelector('.bkc-pickname').textContent.trim(); return want ? n === want : /未分类|未分類|Uncategori[sz]ed/i.test(n); });
      if (!l) return false; const r = l.querySelector('input[type=radio]'); if (r) r.click(); else l.click(); return true })()""" % (TOP_DLG, json.dumps(to_name)))
    if not chosen:
        p.append('%s: no matching target in the move dialog' % what)
        d.js("(() => { const t = %s; if (t) t.close('cancel'); return 1 })()" % TOP_DLG)
        return
    d.js("(() => { const t = %s; const b = t.querySelector('.acts .btn.primary'); if (b) b.click(); return 1 })()" % TOP_DLG)
    end = time.time() + 8.0
    moved = False
    while time.time() < end:
        b = next((x for x in cat_state(rc)[0] if x['id'] == bid), None)
        if b and b.get('categoryId') == to_id:
            moved = True
            break
        time.sleep(0.4)
    if not moved:
        p.append('%s: the server did not move the bank' % what)
        return
    until(d, "!(() => { const t = %s; return !!t && !!t.querySelector('.bkc-picks') })()" % TOP_DLG, 5.0)
    time.sleep(0.7)
    if to_id is not None:
        listed = d.js("(() => { const l = document.getElementById('bkc-banks-%d'); return !!l && !!l.querySelector(%s) })()" % (to_id, json.dumps(btn)))
        if not listed:
            p.append('%s: the manager does not show the bank in the opened Science list' % what)
    behind = d.js("""(() => { const secs = [...document.querySelectorAll('.bk-cat')];
      const sec = secs.find((c) => [...c.querySelectorAll('.bk-bank .bk-bankname')].some((n) => n.textContent.trim().startsWith(%s)));
      const n = sec && sec.querySelector('.bk-catname'); return n ? n.textContent.trim() : '' })()""" % json.dumps(LONG_BANK))
    if to_name and behind != to_name:
        p.append('%s: the page behind shows the bank in "%s"' % (what, behind))
    if not to_name and not UNCAT_RE.search(behind or ''):
        p.append('%s: the page behind shows the bank in "%s"' % (what, behind))
    if d.js("(document.activeElement || {}).id") != btn[1:]:
        p.append('%s: the focus is %r, expected %s' % (what, d.js("(document.activeElement || {}).id"), btn))


# ------------------------------------------------------------------------------------------------ registration
def g_v34_cat(rc):
    cases(rc, 'W-V34-CAT-1a', 'banks', cat1a_case, ALL, rc.themes(['light', 'dark']))
    cases(rc, 'W-V34-CAT-1b', 'banks', cat1b_case, DATA)
    cases(rc, 'W-V34-CAT-2', 'banks', cat2_case, DATA)
    cases(rc, 'W-V34-CAT-3', 'banks', cat3_case, DATA)
    cases(rc, 'W-V34-CAT-4', 'banks', cat4_case, DATA + [(844, 390)], extra=['admin'])
    cases(rc, 'W-V34-CAT-4', 'banks', cat4_case, DATA, extra=['sam'])
    cases(rc, 'W-V34-CAT-5', 'study', cat5_case, [(393, 852), (844, 390), DESKTOP], rc.themes(['light', 'dark']))
    cases(rc, 'W-V34-CAT-6', 'banks', cat6_case, DATA + [(320, 640)])


GROUPS_V34_CAT = [g_v34_cat]
