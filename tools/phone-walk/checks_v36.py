"""v3.6 checks: the free mode an administrator gives to a normal user.

  W-V36-FREE-1  ai-settings (admin)  AI+ users: every row has the Free mode switch, off for sam; one visible hint line for the
                                     section; the switch overlaps no other box, is not cut and lies inside the card, its tap area
                                     is 44 px high on a phone; it stands before the AI banks group; tapping it saves (the server says so, no other row changes) and
                                     it is still on after a reload; tapped again it is off
  W-V36-FREE-2  ai (sam)             with the request caps used up. Free mode off: no tag, no model name, Send refused by the cap.
                                     Switched on: the tag, the model name on the older answer too, no cap note, a message is
                                     answered and its line names the model and the time, never the connection; no brain and no
                                     strength button and no room for them; a hint is still refused (429 ai.callLimit). Switched
                                     off: the tag and every name are gone, the cap note is back. Both changes arrive with the
                                     normal status check, without a reload and without reading the library again. Also on a phone
                                     held sideways, where the title row is hidden and the tag stands in the conversation head

Registered in checks.py (GROUPS_V36); run alone with --only 'W-V36-*'. Made-up data only; sam is a normal user again at the end.
"""
import json
import time
import urllib.error

import seed
from checks import CHECKS_JS, WALK_CAPS, ai_send, cat, goto, phone, until
from checks_v13 import verdict
from checks_v22 import js
from checks_v33 import cases

SMALL, LAND, DESKTOP = (360, 740), (844, 390), (1280, 800)

ROWS_JS = """
return [...document.querySelectorAll('.ais-feats')].map((row) => {
  const sw = row.querySelector('.ais-fg-free input[role=switch]'), lab = sw && sw.closest('label'); if (!lab) return {id: null};
  const card = (row.closest('tr') || row).getBoundingClientRect(), r = box(lab), hit = window.__walk.hitBox(lab), t = lab.querySelector('span');
  return {id: sw.id, on: sw.checked, off: sw.disabled, text: t.textContent, h: hit.b - hit.t, cut: t.scrollWidth > t.clientWidth + 1 || lab.scrollWidth > lab.clientWidth + 1,
    inside: r.l >= card.left - 0.5 && r.r <= Math.min(card.right, innerWidth) + 0.5 && r.t >= card.top - 0.5 && r.b <= card.bottom + 0.5,
    first: !!(lab.compareDocumentPosition(row.querySelector('.ais-fg-banks')) & Node.DOCUMENT_POSITION_FOLLOWING),
    overlap: overlaps([...row.querySelectorAll('.ais-fl, .ais-fg-l, .ais-feat-t')].filter(vis))};
});"""
NOTE_JS = """
return {notes: [...document.querySelectorAll('.ais-free-note')].filter(vis).map((e) => ({text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1})),
  sideways: document.documentElement.scrollWidth - innerWidth};"""

# the buttons are looked for in the whole page, so one drawn at another place would be found too
CHAT_JS = """
const page = document.querySelector('.page-ai'); if (!page) return null;
const pick = document.getElementById('ai-model-pick'), send = document.getElementById('ai-send'), input = document.getElementById('ai-input');
const lines = [...page.querySelectorAll('.ai-msg.assistant .ai-who')].map((e) => { const m = e.querySelector('.ai-model'), t = e.querySelector('.ai-time');
  return {model: m ? m.textContent : null, conn: !!e.querySelector('.ai-model-conn'), time: t ? t.textContent.trim() : '',
    fits: e.scrollWidth <= e.clientWidth + 1 && overlaps([...e.children].filter(vis)).length === 0 && [...e.children].filter(vis).every((x) => inView({...box(x), t: 0, b: 0}))}; });
return {tag: [...page.querySelectorAll('.ai-mode-tag')].filter(vis).length, lines, busy: !!page.querySelector('.ai-msg[aria-busy="true"]'),
  buttons: ['ai-model-btn', 'ai-effort-btn'].filter((i) => vis(document.getElementById(i))), room: pick ? pick.getBoundingClientRect().width : 0,
  cap: vis(document.getElementById('ai-cap-note')), refused: send.getAttribute('aria-disabled') === 'true', dead: !!input.disabled || input.readOnly,
  text: page.innerText, sideways: document.documentElement.scrollWidth - innerWidth, same: window.__v36 === 1};"""


def set_free(rc, on):
    s = rc.session('admin')
    s.call('/api/ai/admin/free', {'userId': s.user_id('sam'), 'free': on})


def switch_case(rc, lang, theme, size):
    s, p = rc.session('admin'), []
    sel = '#ais-free-%d' % s.user_id('sam')
    set_free(rc, False)
    d = rc.dev('admin', lang, theme, size)

    def rows():
        until(d, "document.querySelector('%s:not(:disabled)')" % sel, 10.0)
        time.sleep(0.4)
        d.js(CHECKS_JS)                      # a reload drops window.__walk
        return {r['id']: r for r in js(d, ROWS_JS)}

    def modes():
        return {'#ais-free-%d' % u['id']: u['freeMode'] for u in s.call('/api/ai/admin/users')['users']}

    def tap(want):
        d.tap_sel('.ais-fl:has(%s)' % sel)
        if not until(d, "document.querySelector('%s:not(:disabled)') && document.querySelector('%s').checked === %s" % (sel, sel, json.dumps(want)), 8.0):
            p.append('a tap did not switch it %s' % ('on' if want else 'off'))

    try:
        goto(d, '#/ai-settings?tab=users')
        got, before = rows(), modes()
        # ten users on a page: other checks of the same run may have added some
        if None in got or not {'#%s' % k for k in got} <= set(before) or len(got) != min(10, len(before)):
            p.append('%d rows with the switch, %d users' % (len([k for k in got if k]), len(before)))
        for r in got.values():
            for bad, what in ((r.get('overlap'), 'overlap: %s' % ', '.join(r.get('overlap') or [])), (r.get('cut'), 'the label is cut'),
                              (r['id'] and not r['inside'], 'the switch leaves its card'),
                              (r['id'] and not r['first'], 'the switch stands after the AI banks group, like one of its functions'), (r['id'] and r['text'] != cat(lang, 'ai.set.free'), 'it reads "%s"' % r.get('text')),
                              (phone(size) and r['id'] and r['h'] < 43.5, 'its tap area is %.0f px high' % (r.get('h') or 0))):
                if bad:
                    p.append('%s: %s' % (r['id'], what))
        if got.get(sel[1:], {}).get('on') is not False:
            p.append('the switch of a normal user is not off by default')
        n = js(d, NOTE_JS)
        if [x['text'] for x in n['notes']] != [cat(lang, 'ai.set.free.note')] or n['notes'][0]['cut']:
            p.append('the hint line of the section: %s' % n['notes'])
        if n['sideways'] > 1:
            p.append('sideways scroll: %d px' % n['sideways'])
        tap(True)
        if modes() != dict(before, **{sel: True}):
            p.append('after switching it on the server says %s' % modes())
        d.reload(2.0)
        if not rows().get(sel[1:], {}).get('on'):
            p.append('it is off again after a reload')
        tap(False)
        if modes() != before:
            p.append('after switching it off the server says %s' % modes())
        verdict(rc, 'W-V36-FREE-1', 'ai-settings', 'switch', 'admin', lang, theme, size, d, p, '%d rows with the switch; it saves and survives a reload' % len(got))
    finally:
        set_free(rc, False)


def hint_refused(rc):
    """A new hint of sam, asked through the API: the error code of the refusal (None = it was answered)."""
    s = rc.session('sam')
    q = s.call('/api/bank')['questions'][0]
    try:
        # fresh: a stored answer of someone else would cost no request
        s.call('/api/ai/study/ask', {'kind': 'hint', 'mode': 'practice', 'source': 'practice', 'questionId': q['id'], 'no': 1, 'qlang': 'en',
                                     'lang': 'en', 'key': '%032x' % int(time.time()), 'startedAt': int(time.time()), 'fresh': True})
    except urllib.error.HTTPError as e:
        return json.load(e).get('code')
    except ValueError:                       # an event stream: it was answered
        return None


def chat_case(rc, lang, theme, size):
    s, p = rc.session('sam'), []
    conns = [c['name'] for c in rc.session('admin').call('/api/ai/admin/models')['connections']]
    set_free(rc, False)
    rc.set_caps(WALK_CAPS)
    chat = ai_send(rc.walk.base, rc.walk.stack.cookie('sam'), 'One short tip about knives, please.', lang)
    d = rc.dev('sam', lang, theme, size)

    def follow(what, on):
        """The administrator switches it; the page follows with its normal status check (due every 60 s: its clock is moved on)."""
        set_free(rc, on)
        d.net_clear()
        d.js("(() => { const real = window.__now || (window.__now = Date.now); const at = Date.now() + 61000 - real.call(Date); Date.now = () => real.call(Date) + at; "
             "document.dispatchEvent(new Event('visibilitychange')); return 1 })()")
        until(d, "%s!!document.querySelector('.page-ai .ai-mode-tag') && %s!!document.querySelector('.page-ai .ai-model')" % (('', '') if on else ('!', '!')), 10.0)
        time.sleep(0.4)
        if d.net_requests('/api/bank') or d.net_requests('/api/records'):
            p.append('%s: the page read its data again' % what)
        return look(what, on)

    def look(what, on):
        c = js(d, CHAT_JS)
        if not c['same']:
            p.append('%s: the page was loaded again' % what)
        if c['tag'] != (1 if on else 0):
            p.append('%s: %d free-mode tags' % (what, c['tag']))
        for i, x in enumerate(c['lines']):
            if x['model'] != (seed.AI_MODEL if on else None) or x['conn'] or not x['time'] or not x['fits']:
                p.append('%s: the line above answer %d is %s' % (what, i + 1, x))
        if c['buttons'] or c['room'] > 0:
            p.append('%s: %s, %d px kept for the menus' % (what, ', '.join(c['buttons']) or 'no menu button', c['room']))
        if any(n in c['text'] for n in conns):
            p.append('%s: the page names the connection' % what)
        if c['dead'] or c['cap'] == on or c['refused'] == on:
            p.append('%s: cap note %s, Send refused %s, input off %s' % (what, c['cap'], c['refused'], c['dead']))
        if c['sideways'] > 1:
            p.append('%s: sideways scroll %d px' % (what, c['sideways']))
        return c

    try:
        rc.set_caps({'callsPerMinute': 1, 'callsPerHour': 1, 'callsPerDay': 1})
        goto(d, '#/ai/%d' % chat, 2.0)
        until(d, "document.querySelector('.ai-msg.assistant .ai-who') && document.getElementById('ai-cap-note')", 10.0)
        d.js('window.__v36 = 1')
        look('off', False)
        n = len(follow('switched on', True)['lines'])
        d.tap_sel('#ai-input')
        d.type('And one about pans?')
        time.sleep(0.3)
        d.tap_sel('#ai-send')
        if not until(d, "document.querySelectorAll('.ai-msg.assistant').length === %d && !document.querySelector('.ai-msg[aria-busy=\"true\"]')" % (n + 1), 25.0):
            p.append('the message was not answered')
        time.sleep(0.5)
        look('answered', True)
        st = s.call('/api/ai/status')['calls']
        code = hint_refused(rc)
        if not st['blocked'] or st.get('chatExempt') is not True or code != 'ai.callLimit':
            p.append('the other features: blocked %s, chatExempt %s, a hint gives %s' % (st['blocked'], st.get('chatExempt'), code))
        if p:
            verdict(rc, 'W-V36-FREE-2', 'ai', 'chat', 'sam', lang, theme, size, d, p, '')
            return
        follow('switched off', False)
        verdict(rc, 'W-V36-FREE-2', 'ai', 'chat', 'sam', lang, theme, size, d, p,
                'the tag and the model name come and go with the switch, no menus, sending works beyond the caps, a hint does not')
    finally:
        d.js('if (window.__now) Date.now = window.__now; 1')
        set_free(rc, False)
        rc.set_caps(WALK_CAPS)
        s.call('/api/ai/chats/delete', {'id': chat})


def g_v36(rc):
    cases(rc, 'W-V36-FREE-1', 'ai-settings', switch_case, [SMALL, DESKTOP])
    cases(rc, 'W-V36-FREE-2', 'ai', chat_case, [SMALL, LAND, DESKTOP])


GROUPS_V36 = [g_v36]
