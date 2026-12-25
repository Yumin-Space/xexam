# -*- coding: utf-8 -*-
"""The screenshot scenes: headless Chrome drives the real UI through DOM clicks, one browser per language.

shoot_language() writes, into one folder, the 45 images the READMEs and docs use (31 desktop images 1280 px wide and 14
iPhone images 390 x 844, both at device scale 2; the two answer-effect images iphone-11 / iphone-12 are README gallery images that
a light run skips, so a documentation run writes 43). Since v1.0 the UI is phone-first (icons with tap-and-hold labels, a
one-row practice bar, a collapsible AI+ panel under the card, a centered GitHub footer line); the scenes follow it:

  desktop-1-home        (v2.6) the Home dashboard (#/) in the hand-written look (the default; every image has it): greeting, the study days
                        (v3.9), the saved exam to continue, the Exam & practice hero, the six page tiles (one row on the desktop, the
                        leaderboard and most-missed boards side by side), the leaderboard as a hand-drawn line chart with the viewer's own
                        place under it, the most-missed parabola board (five places; the question of place 1 and its
                        correct answer stand under the board) and, last, the AI study assessment card (folded on every visit;
                        the scene opens it so the made-up sample text of the UI language and the Update button show)
  desktop-2-quiz        an exam in progress, on a hotspot question with its first item answered
  desktop-3-result      the result of a whole exam: the score and the first answer card (an orange wrong option, the verdict)
  desktop-4-records     Study records (v3.9: with the line of the latest results)
  desktop-5-banks       Question banks: the preview of an update ("Kitchen basics (v2)") and the guide opened at its
                        first section (the basics; the others stay folded), so the whole guide card ends inside the image
  desktop-6-settings    Settings, as the administrator: from Appearance, with the default question language, to Signed-in devices (the
                        AI chat mode section is below the image); since v2.6 without an account section (that moved to the Profile page)
  desktop-7-dark        the exam page in the dark theme
  desktop-8-about       About: the newest changelog entry shortened to the bullets that fit, so the whole What's new card
                        (with the folded earlier versions) ends inside the image
  desktop-9-signin      the sign-in page
  desktop-10-users      Users: the AI+ feature line of each user (shown while AI+ is available), the bright AI+ badge
                        of the administrators and sam, the dark one of alex (AI+ feature paused), none for kim
                        (the "Users" tab of #/users)
  desktop-10-users-signin  Users, tab "Sign-in IP and location" (#/users?tab=signin): the eye open, Clear records and the
                        location source setting
  desktop-30-user-push  (v3.1) Users, tab "User notifications" (#/users?tab=push): the two switches, feature on, required off
  desktop-11-practice   practice: one question checked right, the next one checked wrong (orange) with the right ones green;
                        the bar shows BOTH Check answer (greyed once checked) and Next, and the collapsed AI+ panel is
                        under the card
  desktop-12-user-banks the "Question banks" dialog of a user
  desktop-13-logs       System log, the whole card (lead, filters, lines, note) in view
  desktop-14-ai-chat    AI Chat as the administrator: a chat started through the API opened, a second question typed
                        into its composer and sent through the UI, its answer finished; the administrator notice, the
                        green "Free mode" tag right of the title (the scene turns the administrator's free mode on through
                        POST /api/ai/free first and off again afterwards; AI Chat itself has no mode switch, the choice
                        is in Settings), the who line (You / AI, model, time) above and
                        Copy (with Remember this / Retry) under every message are visible. The window is made just tall
                        enough for the whole conversation box and the image ends below it. The chat is deleted again
                        through the API, so every language starts without chats
  desktop-15-ai-settings AI settings, tab "AI+ users" (#/ai-settings?tab=users): the status chips and the ai-service line
                        above the category tabs, the users with the AI+ feature (badge, calls line, AI+ feature: alex Paused
                        with Resume, sam Active with Pause; administrators always). The scene first presses Refresh list and
                        Test on the "AI+ function" tab (the connection with the made-up address and the masked made-up key)
  desktop-16-ai-usage   AI settings, tab "AI usage": the usage statistics with the "Today" column and the cached-tokens
                        column (they grow by a few calls per language)
  desktop-17-ai-hint    a practice question of the made-up demo bank with the AI+ panel expanded on the AI hint (the
                        screenshot user has the AI+ feature); the stub's hint, in the UI language, and the muted "Saved in
                        AI Chat" text (no Open in AI Chat control: nothing in the panel navigates away)
  desktop-18-ai-result  the result of the exam: card 1 with the AI+ panel expanded on the AI analysis (AI 解説), card 2's
                        collapsed AI+ bar below it
  desktop-19-ai-summary Study records with the AI summary window open: the "based on" line, the stub's four headings and the
                        "Saved in AI Chat" text
  desktop-20-ai-safety  AI settings, tab "AI safety": chat retention and the safety limits (the per-user request caps, the
                        "Answer and memory length" group, the server protection)
  desktop-31-question-picture  (v3.7) an exam question with its picture, from a made-up bank that is deleted again afterwards
  iphone-15-explanation-picture  (v3.7) the same question in a practice after Check answer: the verdict, the picture of the explanation, its text
  desktop-21-ai-banks   AI settings, tab "AI banks" (v1.1): the generation rules, the questions per generation (single +
                        multiple, the live total), the length, the AI file import card (file size, questions per import)
                        and the recent AI bank jobs. The AI+ users image (desktop-15) shows the six feature boxes of every
                        user in two groups, and the usage image (desktop-16) the three charts
  desktop-22-timed-exam  (v1.1) an exam started from Home with the exam time limit ticked (45 minutes): the countdown in
                        the top row, a few questions answered
  desktop-23-exam-submit (v1.1) the submit confirm of that exam with questions not completed (they are not counted as wrong)
  desktop-24-not-completed (v1.1) its result, the review filter on "Not completed" (the questions listed separately)
  desktop-26-study      (v2.5) the Exam & practice page (#/study, the old Home) with the saved exam to continue (green Start
                        exam, orange Start practice), the whole page down to the compact footer (disclaimer, then the
                        centered "GitHub | Xexam <version>" line)
  desktop-25-ai-bank-home (v1.1) the Exam & practice page (#/study) after an AI generation from the checked sheets (made by the stub provider, a name typed
                        per language): the AI+ Set row in the bank list and the done card; the bank is deleted again after
                        this scene, desktop-21 and iphone-8 (so no other scene asks its made-up questions)
  iphone-1-home         (v2.6) the Home dashboard on a phone: six tiles (3 x 2), the leaderboard line chart, the most-missed
                        board (with the question of place 1) and the opened AI assessment card last
  desktop-27-profile    (v2.6) the Profile page as sam: the account (login e-mail, role, AI+ badge), the username and the Change
                        password row (an e-mail login, never the fresh-install "admin")
  iphone-10-profile     (v2.6) the Profile page on a phone
  desktop-28-categories (v3.1) the Banks page as the administrator with the category manager dialog open (the made-up categories
                        Science and Everyday life, each with its bank, the create field, rename / move / delete controls)
  desktop-29-devices    (v3.1) User management: the device dialog of sam with the sign-in info eye open: three devices (the
                        seed's, a desktop and an iPhone), made-up documentation addresses (203.0.113.x / 198.51.100.x), no
                        notification control; the eye is closed again afterwards
  iphone-13-guide       (v3.1) Home on an iPhone (Safari user agent) with the guide card at step 1 (the three iOS Safari
                        drawings); every other scene keeps the guide dismissed (JS_SETUP sets xexam.guide.v1)
  iphone-14-notifications (v3.1) Settings on an iPhone from the Notifications section down to the end of Install as an app
  iphone-9-study        (v2.5) the Exam & practice page with the latest card (one-row actions) and the start bar
  iphone-2-quiz         an exam: compact top row, one-row bar (previous, Next, flag), the "1 / n" button that opens the answer sheet drawer
  iphone-3-menu         the menu
  iphone-4-records      Study records: compact KPIs, the line of the latest results, folded filters, two-line cards under their days (v3.9)
  iphone-5-ai-hint      the practice page with the AI+ panel expanded on the AI hint, scrolled into view under the top row
  iphone-6-result       the exam result: compact score, collapsed strip, cards with their AI+ bar
  iphone-7-ai-chat      AI Chat full height with a short conversation
  iphone-8-banks        Bank management on a phone (v1.1): the compact bank list with its checkboxes; since v3.1 the screen
                        starts at the first blue category head (all groups and the AI bank row in view, none cut at the top)
  iphone-11-fx-right    (v3.0, README gallery) a practice question answered right and checked with the answer effects on,
                        taken while the confetti sprays up and spreads (0.75 s into the effect)
  iphone-12-fx-wrong    (v3.0, README gallery) a practice question answered wrong and checked, taken while both claw swipes
                        are on screen (1.15 s into the effect, after the card shake, before they fade at 1.4 s). These two are taken with --theme dark or when --only names
                        them (a full light run skips them); the answer effects are on only for them (JS_SETUP turns them off)

Layout checks (assertions, not images) run in the same pass, in every language: at 360, 390 and 412 px the practice bar is
ONE row with Check answer and Next as two separate buttons in fixed places (nothing moves between an unchecked and a
checked question, or between questions), 44 px touch targets, no sideways overflow; the paused user's greyed AI+ bar is
visible at 390 and 360 px; the exam bar is one row without a check button; the AI+ panel and the AI summary window show
the "Saved in AI Chat" text, are not links / buttons and have no Open in AI Chat control; no title focused by script draws
a focus frame; the footer line is centered with its two links (Home, phone Home, AI Chat list pane); AI settings has the
five category tabs (v1.1) and, in AI safety, the "Answer and memory length" group; Study records cards are at most 140 px tall at
360 px; at 800 px the Study records list (en and ja) is in the card layout with no horizontal scroll and its Delete buttons
on one line. The AI asks of the scenes are saved in AI Chat like any other; the run deletes the administrator's AI chats
before the AI Chat scenes and at the end.

The made-up AI provider (tests/integration/ai_stub.py) answers in the reply language the page sends (the Settings
language), so each language's AI Chat image shows questions and answers in that language. Every value on the AI images
is made up (the stub's address, the key hint ...9c21, the demo-* models); real addresses, keys or models never appear.

Every desktop image is cut where no text line, control or card is split (see FIT_JS) or measured to its card.
The page clock runs in UTC and the browser's language follows the UI language.
"""
import base64
import json
import os
import sys
import tempfile
import time
import urllib.request

import demo_banks
import seed
from browser import Chrome, strip_png

# seed_pictures writes a workbook with pictures (shared with the phone walk)
sys.path.append(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'phone-walk'))
import seed_pictures  # noqa: E402

SCENES = ['desktop-%d-%s.png' % kv for kv in enumerate(
    ['home', 'quiz', 'result', 'records', 'banks', 'settings', 'dark', 'about', 'signin', 'users', 'practice',
     'user-banks', 'logs', 'ai-chat', 'ai-settings', 'ai-usage', 'ai-hint', 'ai-result', 'ai-summary', 'ai-safety', 'ai-banks',
     'timed-exam', 'exam-submit', 'not-completed', 'ai-bank-home'],
    start=1)] + [
    'iphone-1-home.png', 'iphone-2-quiz.png', 'iphone-3-menu.png', 'iphone-4-records.png', 'iphone-5-ai-hint.png',
    'iphone-6-result.png', 'iphone-7-ai-chat.png', 'iphone-8-banks.png', 'iphone-9-study.png']

# v2.5: the old Home is the Exam & practice page at #/study (desktop-26-study); 'home' is the dashboard at #/
SETUP = '#/study'

# v2.5: the Exam & practice images show every bank ticked (the page starts with nothing ticked since v2.4)
JS_TICK_ALL = """(() => { const boxes = [...document.querySelectorAll('.home-picklist input[type=checkbox]')];
  if (!boxes.some((b) => b.checked)) { const all = document.querySelector('.home-pickacts .btn');
    if (all) all.click(); else boxes.forEach((b) => { if (!b.checked) b.click(); }); }
  return boxes.filter((b) => b.checked).length })()"""
SCENES.insert(SCENES.index('desktop-25-ai-bank-home.png') + 1, 'desktop-26-study.png')
SCENES.insert(SCENES.index('desktop-10-users.png') + 1, 'desktop-10-users-signin.png')
SCENES.insert(SCENES.index('desktop-10-users-signin.png') + 1, 'desktop-30-user-push.png')
# v2.6: the Profile page (the account section moved there from Settings)
SCENES.insert(SCENES.index('desktop-26-study.png') + 1, 'desktop-27-profile.png')
SCENES.append('iphone-10-profile.png')
# v3.0: the practice answer effects on a phone (taken mid-effect). They are README gallery images: a run takes them with
# --theme dark, or when --only names them; a full light run skips them (the docs do not show them)
FX_SCENES = ('iphone-11-fx-right.png', 'iphone-12-fx-wrong.png')
SCENES.extend(FX_SCENES)
# v3.1: bank categories, signed-in devices, the phone guide and the notification settings
V31_SCENES = ('desktop-28-categories.png', 'desktop-29-devices.png', 'iphone-13-guide.png', 'iphone-14-notifications.png')
SCENES.insert(SCENES.index('desktop-27-profile.png') + 1, V31_SCENES[0])
SCENES.insert(SCENES.index(V31_SCENES[0]) + 1, V31_SCENES[1])
SCENES.extend(V31_SCENES[2:])
# v3.7: a question with a picture (exam, desktop) and an explanation with a picture (practice, phone)
V37_SCENES = ('desktop-31-question-picture.png', 'iphone-15-explanation-picture.png')
SCENES.insert(SCENES.index('desktop-29-devices.png') + 1, V37_SCENES[0])
SCENES.append(V37_SCENES[1])

BROWSER_LANG = {'en': 'en-US', 'zh-CN': 'zh-CN', 'ja': 'ja'}
UI_LANG = {'en': 'en', 'zh-CN': 'zh', 'ja': 'ja'}          # the uiLang / questionLang setting
DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
IPHONE_UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
             'Version/17.5 Mobile/15E148 Safari/604.1')
WIDTH, PHONE_W, PHONE_H = 1280, 390, 844
# Self-made study questions of the AI Chat scene, per UI language: the earlier chat, then the one typed into the composer
AI_QUESTIONS = {
    'en': ('How can I remember new vocabulary for my exam?', 'Can you give me a short plan for one week?'),
    'zh': ('怎样才能更好地记住考试要用的新词汇？', '能给我一个一周的简短复习计划吗？'),
    'ja': ('試験のために新しい単語をうまく覚えるにはどうすればいいですか？', '一週間の短い復習プランを作ってもらえますか？'),
}

# Installed in every page before its own scripts
PRELUDE = r"""
(() => {
  const real = Date.now.bind(Date);
  window.__skew = 0;                                  // demo only: pretend that time has passed (a script answers in a second)
  Date.now = () => real() + window.__skew;
  const steady = performance.now.bind(performance);   // the quiz counts with the steady clock (domain/quiz-clock.ts)
  performance.now = () => steady() + window.__skew;
  // lets `ms` pass in an open quiz: a practice or an exam without a limit takes more than a minute at once for a sleeping computer, so
  // the time passes in short steps, and the page looks at its clock after each one (what it does on pageshow)
  window.__pass = ms => {
    for (let left = ms; left > 0; left -= 50000) { window.__skew += Math.min(left, 50000); window.dispatchEvent(new Event('pageshow')); }
  };
  window.__wait = ms => new Promise(r => setTimeout(r, ms));
  window.__qa = s => [...document.querySelectorAll(s)];
  // a box that is really on screen (not display: none, not visibility: hidden, not empty)
  window.__shown = s => {
    const e = typeof s === 'string' ? document.querySelector(s) : s;
    if (!e) return false;
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  };
  // the question on screen, found in /api/bank by its stem in any of the three languages (six-column questions: English in
  // stem, Chinese in zh, Japanese in ja); the key is the first line long enough to tell questions apart (not "HOTSPOT")
  window.__current = async () => {
    window.__bank = window.__bank || (await (await fetch('/api/bank')).json()).questions;
    const shown = document.querySelector('.stem').innerText.replace(/\s+/g, '');
    const key = s => {
      const ls = (s || '').split('\n').map(x => x.trim()).filter(Boolean);
      return (ls.find(l => l.length > 12) || ls[0] || '\u0000').replace(/\s+/g, '').slice(0, 40);
    };
    return window.__bank.find(q => [q.stem, q.en?.stem, q.zh?.stem, q.ja?.stem].some(s => s && shown.includes(key(s))));
  };
  window.__en = q => (q.lang === 'en' ? q.stem : q.en?.stem) || '';
  // answer the question on screen; bad = answer it wrongly
  window.__answer = async (bad) => {
    const q = await window.__current();
    if (q.kind === 'hotspot') {
      q.items.forEach((it, k) => window.__qa('.hs-item')[k].querySelectorAll('.chip')[bad && k === 0 ? (q.answer[k] + 1) % it.choices.length : q.answer[k]].click());
    } else {
      const keys = bad ? [q.options.find(o => !q.answer.includes(o.key)).key] : q.answer;
      keys.forEach(k => window.__qa('.opt').find(b => b.querySelector('.bubble').textContent === k).click());
    }
    return q.kind;
  };
  // wait until the text of `sel` (a hint, an explanation, a summary) has appeared and stopped growing; returns its length
  window.__settle = async (sel) => {
    let last = -1, still = 0;
    for (let i = 0; i < 120; i++) {
      await window.__wait(150);
      const n = (document.querySelector(sel)?.innerText || '').length;
      still = n > 30 && n === last ? still + 1 : 0;
      last = n;
      if (still >= 6) return n;
    }
    return -1;
  };
  // Start exam / Start practice from Home in bank order (shuffle off), so every language shows the same questions
  window.__start = async (kind) => {
    // a busy computer may not have drawn the page yet
    const go = '.page-home .home-go-btns .btn.big' + (kind === 'practice' ? ':not(.primary)' : '.primary');
    const until = async (ready) => { for (let i = 0; i < 100 && !ready(); i++) await window.__wait(100); };
    await until(() => document.querySelector(go) && document.querySelector('.home-picklist input[type=checkbox]'));
    // v2.4: Home ticks nothing by default: tick every bank first (Select all, or the only bank's box)
    // v3.1.1: an exam draws from ONE bank: tick only the biggest plain bank (sum of its sheet rows' first number); practice ticks all
    const boxes = [...document.querySelectorAll('.home-picklist input[type=checkbox]')];
    if (!boxes.some((b) => b.checked)) {
      if (kind === 'exam') {
        const size = (b) => [...b.querySelectorAll('.home-sheetrow:not(.off) .sub')].reduce((n, e) => { const m = (e.textContent || '').match(/[0-9]+/); return n + (m ? +m[0] : 0); }, 0);
        const banks = [...document.querySelectorAll('.home-bank')].filter((b) => !b.querySelector('.ai-badge')).sort((a, b) => size(b) - size(a));
        const one = banks.length ? banks[0].querySelector('.home-bankhead input[type=checkbox]') : null;
        if (one) one.click();
      } else {
        const all = document.querySelector('.home-pickacts .btn');
        if (all) all.click(); else boxes.forEach((b) => { if (!b.checked) b.click(); });
      }
      await window.__wait(250);
    }
    const sh = document.querySelector('.home-shuffle input');
    if (sh && sh.checked) sh.click();
    await until(() => !document.querySelector(go).matches(':disabled, [aria-disabled=true]'));
    document.querySelector(go).click();
    await window.__wait(450);
    // since v1.1 a session is saved again when the page goes away (TL-6 pagehide), so a cleared one may be back: replace it
    const over = document.querySelector('dialog[open] .btn.danger.solid');
    if (over && !document.querySelector('.stem')) { over.click(); await window.__wait(450); }
  };
})();
"""

# The theme of every image except desktop-7-dark (always dark): 'light' for the documentation, 'dark' for the README
# gallery (retake.py --theme dark --out ..., then readme_shots.py --from ...)
THEME = 'light'

# v3.9: the hand-written look belongs to the account, so every image sets it (it is the default). The answer effects stay off (fx unset) except in the two effect scenes, which pass fx = true and switch them off again after.
# v3.1: the phone guide card stays dismissed (localStorage xexam.guide.v1 = JSON {dismissed: true}, the shape the app reads;
# a plain string does not parse and leaves the card open) in every scene except iphone-13-guide, which passes
# guide = true: with an iPhone user agent on 127.0.0.1 (a secure context) the card would otherwise appear on every phone Home
# scene and silently change the existing images.
JS_SETUP = r"""(async (lang, theme, fx, guide) => {
  const post = (u, b) => fetch(u, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b || {})});
  const r = await post('/api/settings', {uiLang: lang, questionLang: lang, theme, handMode: true, autoAdvance: false, answerFx: !!fx});
  if (!r.ok) throw new Error('POST /api/settings: ' + r.status);
  localStorage.removeItem('xexam.settings.v1');       // only the first-paint cache; a saved exam stays
  try { if (guide) localStorage.removeItem('xexam.guide.v1'); else localStorage.setItem('xexam.guide.v1', JSON.stringify({dismissed: true})); } catch (e) {}
  return 'settings ' + lang + ' ' + theme;
})"""

# A whole exam through the UI: every question, two of them wrong (the fruit question and the first item of the sun hotspot)
JS_EXAM = r"""(async () => {
  const wait = window.__wait, qa = window.__qa, q1 = s => document.querySelector(s);
  await window.__start('exam');
  const n = qa('.tile').length;
  for (let i = 0; i < n; i++) {
    qa('.tile')[i].click(); await wait(60);
    const q = await window.__current();
    const bad = /fruits/i.test(window.__en(q)) || (q.kind === 'hotspot' && /sun rises/i.test(JSON.stringify(q.items || []) + window.__en(q)));
    await window.__answer(bad);
  }
  window.__pass(394000);                               // the result shows about 6:34
  (q1('[data-focus="q-submit"]') || q1('[data-focus="rail-submit"]')).click(); await wait(250);
  q1('dialog[open] .btn.primary').click(); await wait(1600);
  window.scrollTo(0, 0);
  return q1('.score .big')?.getAttribute('aria-label') + ' / ' + n + ' questions';
})()"""

# Start an exam, answer the first questions, open the first hotspot question and answer its first item
JS_QUIZ = r"""(async () => {
  const wait = window.__wait, qa = window.__qa;
  window.__skew = 0;
  await window.__start('exam');
  let hs = -1;
  for (let i = 0; i < qa('.tile').length; i++) {
    qa('.tile')[i].click(); await wait(60);
    if (document.querySelector('.hs-item') && hs < 0) { hs = i; continue; }
    if (i < 3 && !document.querySelector('.hs-item')) await window.__answer(false);
  }
  qa('.tile')[hs].click(); await wait(120);
  const q = await window.__current();
  qa('.hs-item')[0].querySelectorAll('.chip')[q.answer[0]].click();
  window.__pass(83000);
  await wait(1200);
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  return 'hotspot at ' + (hs + 1);
})()"""

# Practice: question 1 right (single choice, checked on pick), then the fruit question (multiple choice): A (right) and
# B (wrong) chosen, Check answer -> wrong: B orange, A and C green, the explanation and the memory aid
JS_PRACTICE = r"""(async () => {
  const wait = window.__wait, qa = window.__qa, q1 = s => document.querySelector(s);
  window.__skew = 0;
  await window.__start('practice');
  await window.__answer(false); await wait(300);
  let found = -1;
  for (let i = 0; i < qa('.tile').length; i++) {
    qa('.tile')[i].click(); await wait(80);
    const q = await window.__current();
    if (/fruits/i.test(window.__en(q))) { found = i; break; }
  }
  ['A', 'B'].forEach(k => qa('.opt').find(b => b.querySelector('.bubble').textContent === k).click());
  await wait(100);
  q1('[data-focus="q-check"]').click(); await wait(500);
  window.__pass(71000);
  await wait(1200);
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  return 'question ' + (found + 1) + ': ' + (q1('[data-focus="q-verdict"]')?.innerText.split('\n')[0] || 'no verdict');
})()"""

JS_SAVE_EXIT = r"""(async () => { document.querySelector('.qbar .qexit').click(); await window.__wait(400); window.scrollTo(0, 0); return location.hash; })()"""

JS_CLEAR_SAVED = r"""Object.keys(localStorage).filter(k => /session\.v1$/.test(k)).forEach(k => localStorage.removeItem(k)); 'cleared'"""

JS_RESUME = r"""(async () => { document.querySelector('.resume .btn.primary')?.click(); await window.__wait(600); window.scrollTo(0, 0); return location.hash })()"""

JS_UPDATE = r"""(async () => {
  const card = window.__qa('.bk-bank').find(c => /Kitchen basics/.test(c.innerText));
  card.querySelector('.bk-bankacts [id^="bk-update-"]').click(); await window.__wait(400);
  return document.querySelector('#bk-target') ? 'update target set' : 'no update target';
})()"""

# The height (from the current scroll position, at most `cap`) at which to cut a tall page so that no text line, control
# or card is split: the lowest point that no such box crosses, plus up to 24 px of the free space below the last one.
# Boxes clipped by a scrolling ancestor count only where they are visible; fixed elements, and cards that start too high
# to be kept whole (page-sized wrappers), are ignored.
FIT_JS = r"""((cap, minimum) => {
  const top = window.scrollY, docH = Math.ceil(document.documentElement.scrollHeight);
  if (docH - top <= cap) return Math.max(minimum, docH - top);
  const limit = top + cap, leaves = [], frames = [];
  const clipOf = el => {
    let lo = -Infinity, hi = Infinity;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowY !== 'visible') {
        const r = a.getBoundingClientRect();
        lo = Math.max(lo, r.top + scrollY); hi = Math.min(hi, r.bottom + scrollY);
      }
    }
    return [lo, hi];
  };
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed' || el.closest('dialog:not([open])')) continue;
    const text = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const atomic = el.matches('img, svg, button, input, select, textarea, canvas, video, hr');
    const framed = !text && !atomic && ((parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') ||
      !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(cs.backgroundColor) || cs.boxShadow !== 'none');
    if (!text && !atomic && !framed) continue;
    const [lo, hi] = clipOf(el);
    for (const r of el.getClientRects()) {
      const a = Math.max(r.top + scrollY, lo), b = Math.min(r.bottom + scrollY, hi);
      if (r.width < 1 || b - a < 1) continue;
      if (framed && a < top + minimum) continue;              // starts too high to be kept whole (a page-sized wrapper)
      (framed ? frames : leaves).push([a, b]);
    }
  }
  const cut = boxes => {
    let y = limit;
    for (;;) {
      const hit = boxes.filter(b => b[0] < y && b[1] > y);
      if (!hit.length) break;
      y = Math.min(...hit.map(b => b[0]));
    }
    if (y < top + minimum) return null;
    const above = boxes.filter(b => b[1] <= y).map(b => b[1]);
    return Math.min(y, (above.length ? Math.max(...above) : y) + 24) - top;
  };
  return Math.floor(cut(leaves.concat(frames)) ?? cut(leaves) ?? cap);
})"""

# The System log card: its bottom edge (page coordinates) and the number of lines
JS_LOG_CARD = r"""(() => {
  window.scrollTo(0, 0);
  const c = document.querySelector('.lg-panel');             // the card: filters, search, status, the lines (the note is a tip since v1.0)
  return [Math.ceil(c.getBoundingClientRect().bottom + window.scrollY), document.querySelectorAll('.lg-line').length];
})()"""

# Question banks: unfold the guide (a click on its summary, as a reader would) and hide everything of it after its first
# two sections (basics, the six columns; the whole guide is several thousand pixels tall), then the bottom of the two
# columns (page coordinates), whether the guide is open and how many of its parts were hidden
JS_BANKS_GUIDE = r"""(async () => {
  const d = document.querySelector('#bk-guide-d');
  if (d && !d.open) { document.querySelector('#bk-guide-s').click(); await window.__wait(500); }
  const third = document.querySelectorAll('#bk-guide-d .bk-guide-body > h3')[2];
  let hidden = 0;
  for (let el = third; el; el = el.nextElementSibling) { el.style.display = 'none'; hidden++; }
  window.scrollTo(0, 0);
  const grid = document.querySelector('.page-banks .bk-grid');
  return [Math.ceil(grid.getBoundingClientRect().bottom + window.scrollY), !!document.querySelector('#bk-guide-d[open]'),
          hidden];
})()"""

# About: hides the last top-level bullets of the newest changelog entry (and nothing else) until the bottom of the What's
# new card is at most `cap` px down the page, keeping at least one bullet; returns that bottom (page coordinates) and the
# number of bullets kept and hidden
JS_ABOUT = r"""((cap) => {
  window.scrollTo(0, 0);
  const card = document.querySelector('.ab-news');
  const items = [...document.querySelectorAll('.ab-first .ab-body > ul > li')];
  const bottom = () => Math.ceil(card.getBoundingClientRect().bottom + window.scrollY);
  let shown = items.length;
  while (shown > 1 && bottom() > cap) items[--shown].style.display = 'none';
  return [bottom(), shown, items.length - shown];
})"""


# Users: what the AI+ parts of the page show (for the log of the run)
JS_USERS_STATE = r"""(() => {
  const n = s => document.querySelectorAll(s).length;
  return n('.ai-badge:not(.off)') + ' bright badge(s), ' + n('.ai-badge.off') + ' dark, ' + n('.us-ailine') + ' AI+ line(s)';
})()"""

# User management tabs: three (v3.1), one selected, the selected one controls an element that exists
JS_USER_TABS = r"""((expected) => {
  const tabs = window.__qa('.us-tabs button').filter(b => window.__shown(b));
  const on = tabs.filter(b => b.getAttribute('aria-pressed') === 'true');
  const bad = [];
  if (tabs.length !== 3) bad.push(tabs.length + ' tabs (three expected)');
  if (on.length !== 1 || tabs.indexOf(on[0]) !== expected) bad.push('wrong tab selected');
  return bad.join('; ') || ('ok: ' + tabs.map(b => (b.innerText || '').replace(/\s+/g, ' ').trim()).join(' | '));
})"""

# AI settings: the AI+ feature cells of the users with the AI+ feature (for the log of the run)
JS_AI_FUNCTIONS = r"""(() => [...new Set([...document.querySelectorAll('[id^="ais-feat-"]')].map(b => b.closest('tr, li')?.innerText
  .replace(/\s+/g, ' ').trim().slice(0, 60)))].join(' | ') || 'no feature boxes')()"""

# AI Chat: open the chat whose title starts like `title` in the chat list (on a phone the list is the history drawer: it is
# opened with the menu button first when it is closed; picking a chat closes it again)
JS_AI_OPEN = r"""(async (title) => {
  const list = document.querySelector('.ai-list');
  if (!list) return 'no chat list';
  if (!window.__shown(list)) {
    const btn = document.querySelector('#ai-drawer-btn');
    if (btn && window.__shown(btn)) { btn.click(); await window.__wait(600); }
  }
  if (!window.__shown(list)) {
    return document.querySelectorAll('.ai-msg').length ? document.querySelectorAll('.ai-msg').length + ' messages shown (already open)' : 'no chat list';
  }
  const key = title.replace(/\s+/g, ' ').slice(0, 16);
  const item = [...list.querySelectorAll('button, a, [role="button"]')].find(el => (el.innerText || '').includes(key));
  if (!item) return 'chat not found';
  item.click(); await window.__wait(1500);
  return document.querySelectorAll('.ai-msg').length + ' messages shown';
})"""

# AI Chat: focus the composer (the text itself is typed through the DevTools protocol)
JS_AI_FOCUS = r"""(() => { const t = document.querySelector('#ai-input'); if (!t) return 'no composer'; t.focus(); return 'focused'; })()"""

# AI Chat: press Send and wait until the answer has finished (no streaming message left, two answers shown)
JS_AI_SEND = r"""(async () => {
  document.querySelector('#ai-send').click();
  let n = 0;
  for (let i = 0; i < 150; i++) {
    await window.__wait(200);
    n = document.querySelectorAll('.ai-msg.assistant').length;
    if (i > 3 && n >= 2 && !document.querySelector('.ai-msgs [aria-busy="true"]')) break;
  }
  await window.__wait(600);
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  return n + ' answers; notice ' + (document.querySelector('.ai-notice') ? 'shown' : 'MISSING') +
    '; free-mode tag ' + (document.querySelector('.ai-mode-tag') ? 'shown' : 'MISSING') +
    '; mode switch ' + (document.querySelector('#ai-free') ? 'STILL THERE' : 'none');
})()"""

# AI Chat: scroll the conversation box to its end; returns how many px of the conversation do not fit in the box
JS_AI_OVER = r"""(() => {
  const sc = document.getElementById('ai-scroll');
  if (!sc) return 0;
  sc.scrollTop = sc.scrollHeight;
  return Math.ceil(sc.scrollHeight - sc.clientHeight);
})()"""

# AI Chat: the bottom (page coordinates) of the chat list and the conversation
JS_AI_PANES_BOTTOM = r"""(() => {
  window.scrollTo(0, 0);
  const p = document.getElementById('ai-panes');
  if (!p) return null;
  // 24 px below the panes, but never into the page footer (a one-line disclaimer puts the footer closer)
  const bottom = Math.ceil(p.getBoundingClientRect().bottom + window.scrollY) + 24;
  const f = document.querySelector('footer.foot');
  return f ? Math.min(bottom, Math.floor(f.getBoundingClientRect().top + window.scrollY)) : bottom;
})()"""

# AI settings: press Refresh list (the line "N models found" appears under the model), then Test, and wait for each
# result (the page reads the usage again after both, so the Usage card counts these calls too)
JS_AI_TEST = r"""(async () => {
  // v1.3: the connections and the default model were saved and tested when the stack was set up (the save tests the
  // connection); the page only has to show them
  const wait = window.__wait, q = s => document.querySelector(s);
  for (let t = 0; t < 10000 && !q('li.ais-conn:not(.ais-conn-add)'); t += 100) await wait(100);
  await wait(800);
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  const n = document.querySelectorAll('li.ais-conn:not(.ais-conn-add)').length;
  const bad = document.querySelectorAll('.ais-chip.fail').length;
  return n + ' connection(s), ' + document.querySelectorAll('.ais-slot').length + ' model slots, ' + bad + ' failed chip(s)';
})"""

# AI settings: [top, bottom] (page coordinates) of the card whose heading has the id `first`, through the card whose
# heading has the id `last`
JS_AI_CARDS = r"""((first, last) => {
  window.scrollTo(0, 0);
  const card = id => document.getElementById(id)?.closest('section');
  const a = card(first), b = card(last);
  if (!a || !b) return null;
  const y = window.scrollY;
  return [Math.floor(a.getBoundingClientRect().top + y), Math.ceil(b.getBoundingClientRect().bottom + y)];
})"""


# AI scenes. Practice: start a practice from Home, open the AI+ panel on the AI hint with the button of the action bar,
# wait until the stub's hint is complete and the "Saved in AI Chat" text is there; with `phone`, the panel is scrolled just
# under the pinned top row. Returns what happened (for the log of the run)
JS_AI_HINT = r"""(async (phone) => {
  window.__skew = 0;
  await window.__start('practice');
  const b = document.querySelector('[data-focus="q-aihint"]');
  if (!b) return 'NO AI HINT BUTTON';
  if (b.getAttribute('aria-disabled') === 'true') return 'AI HINT BUTTON GREYED OUT';
  b.click();
  const n = await window.__settle('#aip-panel-body');
  for (let i = 0; i < 40 && !window.__shown('#aip-panel .aip-saved'); i++) await window.__wait(150);
  if (phone) {
    const p = document.querySelector('#aip-panel');
    const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0;
    if (p) window.scrollBy(0, p.getBoundingClientRect().top - top - 8);
    await window.__wait(300);
  }
  const open = document.querySelector('#aip-panel') && !document.querySelector('#aip-panel.collapsed');
  return n < 0 ? 'HINT DID NOT FINISH' : 'hint of ' + n + ' characters; panel ' + (open ? 'expanded' : 'NOT EXPANDED');
})"""

# What the owner's feedback asks of an AI+ window (the panel `#aip-panel` or the summary `dialog.aip-sum`): the muted "Saved
# in AI Chat" text is visible, is plain text (not a button or a link), nothing in the window navigates or names an Open in
# AI Chat control, and no element focused by script (a title, a card: tabindex -1) draws a focus frame. Returns
# [problems, the text of the tip that names the chat]
JS_STUDY_CHECK = r"""((scope, saved) => {
  const bad = [];
  const root = document.querySelector(scope);
  if (!root) return [['no ' + scope], ''];
  const s = root.querySelector(saved);
  let tip = '';
  if (!s) bad.push('no Saved text (' + saved + ')');
  else {
    if (!window.__shown(s)) bad.push('the Saved text is not visible');
    if (/^(BUTTON|A)$/.test(s.tagName) || s.closest('button, a')) bad.push('the Saved text is a button or a link');
    if (!s.textContent.trim()) bad.push('the Saved text is empty');
    tip = s.parentElement?.querySelector('.tip[role="tooltip"]')?.textContent.trim() || '';
  }
  if (root.querySelector('a[href]')) bad.push('a link inside ' + scope);
  if (root.querySelector('button[data-slot="chat"]')) bad.push('an Open in AI Chat button inside ' + scope);
  for (const el of root.querySelectorAll('button, a, [role="button"]')) {
    const name = (el.getAttribute('aria-label') || el.title || '').trim();
    if (/open.*AI Chat|AI 对话|AI チャット/i.test(name) && !/Saved|已保存|保存/.test(name)) bad.push('a control that names AI Chat: ' + name);
  }
  for (const el of [root, ...root.querySelectorAll('[tabindex="-1"]')]) {
    if (el.getAttribute('tabindex') !== '-1') continue;
    el.focus({preventScroll: true});
    const cs = getComputedStyle(el);
    if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) bad.push('a focus frame on ' + (el.id || el.className || el.tagName));
  }
  return [bad, tip];
})"""

# The footer of the page (FB-4): the disclaimer, then the centered "GitHub | Xexam <version>" line as the last line; no old
# left-aligned "Xexam v..." line; both links open in a new tab with rel noopener noreferrer. `root` limits the search (the AI
# Chat list pane); `touch` also asks for 44 px tall links. Returns [problems, notes]
JS_FOOTER = r"""((root, touch) => {
  const bad = [], notes = [];
  const scope = (root && document.querySelector(root)) || document;
  const line = scope.querySelector('.gh-line');
  if (!line) return [['no GitHub line (.gh-line) in ' + (root || 'the page')], notes];
  const links = [...line.querySelectorAll('a.gh-link')];
  if (links.length !== 2) bad.push('the GitHub line has ' + links.length + ' links (two expected)');
  const hrefs = links.map(a => a.getAttribute('href'));
  if (hrefs[0] !== 'https://github.com/Yumin-Space/xexam') bad.push('the GitHub link points to ' + hrefs[0]);
  if (hrefs[1] !== 'https://github.com/Yumin-Space/xexam/releases') bad.push('the version link points to ' + hrefs[1]);
  for (const a of links) {
    if (a.target !== '_blank' || !/noopener/.test(a.rel) || !/noreferrer/.test(a.rel)) bad.push('a footer link does not open safely in a new tab');
  }
  if (!/Xexam\s+\S*\d/.test(links[1]?.textContent || '')) bad.push('the version link has no version: ' + (links[1]?.textContent || ''));
  if (!window.__shown(line)) bad.push('the GitHub line is not visible');
  const lr = [...line.querySelectorAll('a, span')].map(e => e.getBoundingClientRect());
  const left = Math.min(...lr.map(r => r.left)), right = Math.max(...lr.map(r => r.right));
  const host = line.getBoundingClientRect();
  const off = Math.abs((left + right) / 2 - (host.left + host.right) / 2);
  if (off > 3) bad.push('the GitHub line is not centered (' + Math.round(off) + ' px off)');
  if (!root) {
    const note = document.querySelector('.foot-note');
    if (note && note.getBoundingClientRect().top > host.top) bad.push('the GitHub line is above the disclaimer');
    if (!note) notes.push('no .foot-note (disclaimer) on this page');
    for (const f of document.querySelectorAll('.foot')) {
      if (/Xexam\s+v?\d+\.\d+/.test(f.textContent.replace(line.textContent, ''))) bad.push('the old "Xexam v..." line is still in the footer');
    }
    const de = document.documentElement;
    if (host.bottom > de.scrollHeight + 1) bad.push('the line is outside the page');
  }
  if (touch) {
    // the tap area is the link box united with its invisible ::after (CSS, coarse pointers only)
    const tapH = a => Math.max(a.getBoundingClientRect().height, line.getBoundingClientRect().height, parseFloat(getComputedStyle(a, '::after').height) || 0);
    const small = links.filter(a => tapH(a) < 43.5);
    if (small.length) notes.push(matchMedia('(pointer: coarse)').matches
      ? 'WARNING: a footer link tap area is under 44 px tall (' + Math.round(tapH(small[0])) + ')'
      : "the browser has no coarse pointer: the 44 px tap area of the footer links (::after) cannot be measured here");
  }
  return [bad, notes];
})"""

# The practice action bar at one phone width, as a user with (`expectAi`) or without the AI+ feature: ONE row, Check answer
# and Next both there as separate buttons in fixed places (nothing moves before / after the check or on the next question),
# Check greyed when there is nothing to check or it is checked, 44 px targets, no sideways overflow, and the AI controls
# bright (AI+ user) or greyed with the greyed AI+ bar in view (paused user). Returns the list of problems (empty = fine)
JS_BAR_CHECK = r"""(async (expectAi) => {
  const q = s => document.querySelector(s), wait = window.__wait;
  const bad = [];
  window.__skew = 0;
  await window.__start('practice');
  await wait(400);
  const slots = ['prev', 'check', 'next', 'flag'];
  const rect = n => {
    const b = q('.pfoot [data-slot="' + n + '"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  };
  const snap = () => Object.fromEntries(slots.map(n => [n, rect(n)]));
  const compare = (a, b, when) => {
    for (const n of slots) {
      if (!a[n] || !b[n]) bad.push('the ' + n + ' button is missing ' + when);
      else if (a[n].some((v, i) => Math.abs(v - b[n][i]) > 1)) bad.push('the ' + n + ' button moved ' + when + ': ' + a[n] + ' -> ' + b[n]);
    }
  };
  const greyed = b => b.disabled || b.getAttribute('aria-disabled') === 'true';
  const check = () => q('.pfoot [data-slot="check"]'), next = () => q('.pfoot [data-slot="next"]');
  if (!check() || !next()) return ['Check answer and Next are not both on the bar'];
  const btns = window.__qa('.pfoot button').filter(b => window.__shown(b));
  const tops = [];
  for (const b of btns) {
    const t = Math.round(b.getBoundingClientRect().top);
    if (!tops.some(x => Math.abs(x - t) < 6)) tops.push(t);
  }
  if (tops.length !== 1) bad.push('the bar has ' + tops.length + ' rows (one expected)');
  // 44 px targets: the visual box may be 40 px when its hit area (a pseudo-element) reaches 44 px: probe 21.5 px above and
  // below the centre
  const hit = b => {
    const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return [cy - 21.5, cy + 21.5].every(y => y < 0 || y > innerHeight || (document.elementFromPoint(cx, y) && b.contains(document.elementFromPoint(cx, y))));
  };
  const small = btns.filter(b => { const r = b.getBoundingClientRect(); return r.width < 39.5 || (r.height < 43.5 && !hit(b)); });
  if (small.length) bad.push(small.length + ' bar button(s) smaller than 44 px (' + small.map(b => b.dataset.slot + ' ' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height)).join(', ') + ')');
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally by ' + (de.scrollWidth - de.clientWidth) + ' px');
  const hint = q('[data-focus="q-aihint"]'), explain = q('[data-focus="q-aiexplain"]');
  if (expectAi) {
    if (!hint || !explain) bad.push('the AI hint / AI analysis buttons are missing');
    else if (greyed(hint) || greyed(explain)) bad.push('the AI buttons are greyed for an AI+ user');
  } else {
    if (!hint) bad.push('no AI hint button (greyed expected)');
    else if (!greyed(hint)) bad.push('the AI hint button is not greyed out');
    if (!window.__shown('[data-aip-dock-na]')) bad.push('the greyed AI+ bar is not visible');
  }
  if (!greyed(check())) bad.push('Check answer is not greyed before anything is chosen');
  if (greyed(next())) bad.push('Next is greyed on the first question');
  const s0 = snap();
  await window.__answer(false);
  await wait(400);
  if (!greyed(check())) { check().click(); await wait(500); }
  compare(s0, snap(), 'after the check');
  if (!greyed(check())) bad.push('Check answer is not greyed after the check');
  if (greyed(next())) bad.push('Next is greyed after the check');
  next().click();
  await wait(500);
  compare(s0, snap(), 'on the next question');
  if (!greyed(check())) bad.push('Check answer is not greyed on the next (unanswered) question');
  return bad;
})"""

# The exam bar (a phone): one row, a Next / Submit button, no Check button, no AI buttons. Returns the problems
JS_EXAM_BAR = r"""(() => {
  const bad = [];
  const btns = window.__qa('.pfoot button').filter(b => window.__shown(b));
  const tops = [];
  for (const b of btns) {
    const t = Math.round(b.getBoundingClientRect().top);
    if (!tops.some(x => Math.abs(x - t) < 6)) tops.push(t);
  }
  if (tops.length !== 1) bad.push('the exam bar has ' + tops.length + ' rows (one expected)');
  if (document.querySelector('.pfoot [data-slot="check"], .pfoot [data-act="check"]')) bad.push('the exam bar has a Check answer button');
  if (document.querySelector('.pfoot [data-slot="hint"], .pfoot [data-slot="explain"]')) bad.push('the exam bar has AI buttons');
  if (!document.querySelector('.pfoot [data-slot="next"]')) bad.push('the exam bar has no Next / Submit button');
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  return bad;
})()"""

# AI settings: the category tabs under the status chips (FB-6). Returns [problems, the labels of the tabs, the label of the
# selected one]
JS_AI_TABS = r"""((expected) => {
  const bad = [];
  const tabs = window.__qa('button[id^="ais-tab-"][aria-pressed]').filter(b => window.__shown(b));   // not the AI safety sub-tabs (v1.9)
  if (tabs.length !== 5) bad.push(tabs.length + ' category tabs (five expected: the fifth, AI banks, is new in v1.1)');
  const on = tabs.filter(b => b.getAttribute('aria-pressed') === 'true');
  if (on.length !== 1) bad.push(on.length + ' tabs selected (one expected)');
  const label = b => (b.getAttribute('aria-label') || b.innerText || '').replace(/\s+/g, ' ').trim();
  if (on[0] && expected != null && tabs.indexOf(on[0]) !== expected) bad.push('tab ' + (tabs.indexOf(on[0]) + 1) + ' is selected, tab ' + (expected + 1) + ' expected');
  const target = on[0] && document.getElementById(on[0].getAttribute('aria-controls'));
  if (on[0] && !target) bad.push('the selected tab controls nothing that exists');
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  return [bad, tabs.map(label), on[0] ? label(on[0]) : ''];
})"""

# AI safety: the sub-groups of the limits card and the number of fields (FB-5: the answer / memory length is its own group
# between the request caps and the server protection). Returns [problems, the group titles]
JS_AI_SAFETY = r"""(() => {
  const bad = [];
  const groups = window.__qa('.ais-subgroup').map(g => (g.querySelector('.ais-h3')?.innerText || '').replace(/\s+/g, ' ').trim());
  // v1.9 split the limits into sub-tabs (ais-subtabs): the open sub-tab shows its own group(s) only
  if (groups.length < 1) bad.push('no limit group on the open AI safety sub-tab');
  if (!document.querySelector('.ais-subtabs')) bad.push('no AI safety sub-tabs');
  return [bad, groups];
})()"""

# Study records at 360 px: every card is at most 140 px tall, no sideways overflow; returns the problems
JS_RECORDS_PHONE = r"""(() => {
  const bad = [];
  const rows = window.__qa('.rec-table .rec-row').filter(r => window.__shown(r));
  if (!rows.length) return ['no record cards'];
  if (!window.__shown('.rec-table .rec-dayrow')) bad.push('no day heading over the cards');
  const tall = rows.filter(r => r.getBoundingClientRect().height > 140);
  if (tall.length) bad.push(tall.length + ' record card(s) taller than 140 px (the tallest ' + Math.round(Math.max(...tall.map(r => r.getBoundingClientRect().height))) + ' px)');
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  return bad;
})()"""

# The number of rows of buttons in the action bar of the practice page (buttons whose tops are within 6 px share a row)
JS_BAR_ROWS = r"""(() => {
  const tops = [];
  for (const el of document.querySelectorAll('.pfoot button')) {
    if (!el.offsetParent) continue;
    const t = Math.round(el.getBoundingClientRect().top);
    if (!tops.some(x => Math.abs(x - t) < 6)) tops.push(t);
  }
  return tops.length;
})()"""

# Result page of the exam: open the AI+ panel of the first answer card on its AI analysis (AI 解説), wait for the text and the
# Saved text; returns [text length or a message, the lowest bottom (page coordinates) of that card's panel and the collapsed
# bar of card 2 under it]
JS_AI_RESULT = r"""(async () => {
  const b = window.__qa('.rv .aip-ask').find(x => x.getAttribute('aria-disabled') !== 'true');
  if (!b) return ['NO AI ANALYSIS BUTTON (data-focus on the page: ' + window.__qa('[data-focus]').map(x => x.dataset.focus).slice(0, 25).join(' ') + ')', 0];
  b.click();
  const n = await window.__settle('#aip-panel-body');
  for (let i = 0; i < 40 && !window.__shown('#aip-panel .aip-saved'); i++) await window.__wait(150);
  const cards = window.__qa('.rv');
  const second = cards[1]?.querySelector('.aip-stub, .aip-dock, .aip-panel');
  const pop = document.querySelector('#aip-panel');
  const bottom = Math.max(cards[0].getBoundingClientRect().bottom, pop ? pop.getBoundingClientRect().bottom : 0,
    second ? second.getBoundingClientRect().bottom : 0) + window.scrollY;
  return [n, Math.ceil(bottom), second ? 'card 2 bar shown' : 'NO collapsed bar on card 2'];
})()"""

# Study records: open the AI summary window of the first record that has a usable summary button; returns the text length,
# the "based on" line and whether the Saved text is there
JS_AI_SUMMARY = r"""(async () => {
  const b = window.__qa('.rec-table .rec-ai button').find(x => x.getAttribute('aria-disabled') !== 'true');
  if (!b) return 'NO AI SUMMARY BUTTON';
  b.click();
  const n = await window.__settle('#aip-sum-body');
  for (let i = 0; i < 40 && !window.__shown('dialog.aip-sum .aip-sum-saved'); i++) await window.__wait(150);
  const meta = document.querySelector('#aip-sum-meta')?.innerText.replace(/\s+/g, ' ') || '';
  return (n < 0 ? 'SUMMARY DID NOT FINISH' : 'summary of ' + n + ' characters') + '; ' + (meta || 'NO "based on" LINE');
})()"""

# Study records at 800 px: the card layout (rows are grids, v3.9: each day under its heading), no horizontal scroll, every
# Delete button on one line; returns a list of the problems found (empty = fine)
JS_RECORDS_LAYOUT = r"""(() => {
  const bad = [];
  const table = document.querySelector('.rec-table');
  if (!table) return ['no records table'];
  if (!table.querySelector('.rec-ai-btn')) bad.push('no record has its AI summary button');
  const row = table.querySelector('.rec-row');
  if (!row || getComputedStyle(row).display !== 'grid') bad.push('the rows are not in the card layout');
  if (!window.__shown('.rec-table .rec-dayrow')) bad.push('no day heading over the cards');
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  const sc = document.querySelector('.rec-scroll');
  if (sc && sc.scrollWidth > sc.clientWidth + 1) bad.push('the list scrolls horizontally');
  for (const el of document.querySelectorAll('.rec-del')) {
    if (!el.offsetParent) continue;
    const r = document.createRange();
    r.selectNodeContents(el);
    const tops = new Set([...r.getClientRects()].map(x => Math.round(x.top / 4)));
    if (tops.size > 1) { bad.push('a Delete button wraps onto two lines'); break; }
  }
  return bad;
})()"""


# v1.1: an exam with the time limit ticked on Home (TL-1), a few questions answered, the clock moved on by 7:48 (45:00 ->
# about 37:12 left, no 30-minute notice yet)
JS_TIMED = r"""(async (minutes) => {
  const wait = window.__wait, qa = window.__qa, q1 = s => document.querySelector(s);
  window.__skew = 0;
  const box = q1('#home-limit-on'), field = q1('#home-limit-min');
  if (!box || !field) return 'NO TIME LIMIT CONTROLS';
  // v3.9: the tick brings suggested minutes; the ones typed after it stay
  if (!box.checked) box.click();
  await wait(200);
  field.value = String(minutes);
  field.dispatchEvent(new Event('input', {bubbles: true}));
  await window.__start('exam');
  for (let i = 0; i < 3; i++) { qa('.tile')[i].click(); await wait(60); if (!q1('.hs-item')) await window.__answer(i === 1); }
  qa('.tile')[3]?.click(); await wait(60);
  window.__pass(468000);
  await wait(1400);
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  return 'timer ' + (q1('.timer')?.innerText || 'NOT SHOWN') + ', ' + qa('.tile').length + ' questions';
})"""

JS_SUBMIT_OPEN = r"""(async () => {
  const q1 = s => document.querySelector(s);
  (q1('[data-focus="q-submit"]') || q1('[data-focus="rail-submit"]')).click();
  await window.__wait(400);
  document.activeElement?.blur?.();
  const d = q1('dialog[open]');
  return d ? d.innerText.replace(/\s+/g, ' ').slice(0, 160) : 'NO DIALOG';
})()"""

# Confirm the submit, then the last review filter of the result ("Not completed" when there are such questions)
JS_SUBMIT_CONFIRM = r"""(async () => {
  const q1 = s => document.querySelector(s), qa = window.__qa;
  q1('dialog[open] .btn.primary').click(); await window.__wait(1600);
  const seg = qa('.page-result button').filter(b => b.parentElement && b.parentElement.querySelectorAll(':scope > button').length >= 3
    && /\d/.test(b.innerText) && !b.closest('.rvstrip, .strip'));
  // the filters are Wrong only | Not completed | All questions: pick "Not completed" (the middle one)
  const pick = seg.length >= 3 ? seg[1] : null;
  if (pick) { pick.click(); await window.__wait(400); }
  window.scrollTo(0, 0);
  return (q1('.score .big')?.getAttribute('aria-label') || 'no score') + '; filters: ' + seg.map(b => b.innerText.trim()).join(' | ')
    + '; open keys: ' + qa('.page-result button.open').length;
})()"""

# An AI generation from the checked sheets of "General knowledge" (Home's "AI generation", GB-3), through the API as the
# administrator: the demo bank has only 7 questions, so the minimum source size is lowered to 5 for the start and set back
# at once; the job is followed to its end (the stub answers in seconds). Returns [state, bank id, job id, made].
JS_GEN = r"""(async (name) => {
  const post = async (u, b) => { const r = await fetch(u, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)}); return [r.status, await r.json().catch(() => null)]; };
  const banks = (await (await fetch('/api/banks')).json()).banks;
  const g = banks.find(b => /^General/.test(b.name));
  const before = (await (await fetch('/api/ai/admin/limits')).json()).limits.genMinSource;
  await post('/api/ai/admin/limits', {genMinSource: 5});
  let started;
  try {
    started = await post('/api/ai/gen/start', {source: 'scope', sheets: g.sheets.map(s => ({bank: g.id, sheet: s.name})), name});
  } finally {
    await post('/api/ai/admin/limits', {genMinSource: before});
  }
  if (started[0] !== 202) return ['start ' + started[0] + ' ' + JSON.stringify(started[1]).slice(0, 200), null, null, 0];
  const id = started[1].job.id;
  for (let i = 0; i < 240; i++) {
    await window.__wait(500);
    const j = (await (await fetch('/api/ai/gen/job?id=' + id)).json()).job;
    if (!['queued', 'running'].includes(j.state)) return [j.state + (j.error ? ' ' + j.error : ''), j.bankId, id, j.made];
  }
  return ['still running after 120 s', null, id, 0];
})"""

GEN_NAMES = {'en': 'Everyday mix', 'zh': '日常综合练习', 'ja': '日常ミックス'}


class Shooter:
    def __init__(self, cdp, base, out, only):
        self.cdp, self.base, self.out, self.only = cdp, base, out, only
        self.written = []

    def wanted(self, name):
        return not self.only or name in self.only

    def metrics(self, w, h, mobile):
        self.cdp.call('Emulation.setDeviceMetricsOverride', width=w, height=int(h), deviceScaleFactor=2, mobile=mobile,
                      screenWidth=w, screenHeight=int(h))

    def nav(self, route=SETUP, settle=1.6):
        # the default is the exam setup (#/study); the dashboard is s.nav('#/')
        # a URL that differs only in its hash would not reload the page (and not read the settings again)
        self.cdp.call('Page.navigate', url='about:blank')
        time.sleep(0.2)
        self.cdp.call('Page.navigate', url=self.base + '/' + route)
        time.sleep(settle)

    def js(self, code):
        return self.cdp.evaluate(code)

    def png(self, name, w, h, mobile, clip=None, scroll_y=None, now=False):
        """The w x h window as `name`; with `clip`, only its top `clip` px (for a page whose layout follows the window
        height, so the window cannot simply be made as tall as the image); with `scroll_y`, scrolled down that far. `now`:
        the window already has that size; capture at once, without the settle pause (an image taken mid-animation)."""
        if not now:
            self.metrics(w, h, mobile)
            time.sleep(0.5)
        if scroll_y is not None:
            self.js('window.scrollTo(0, %d); window.scrollY' % scroll_y)
            time.sleep(0.3)
        shot = {'format': 'png'}
        if clip:
            shot['clip'] = {'x': 0, 'y': 0, 'width': w, 'height': int(clip), 'scale': 1}
            h = int(clip)
        data = strip_png(base64.b64decode(self.cdp.call('Page.captureScreenshot', **shot)['data']))
        path = os.path.join(self.out, name)
        for attempt in range(8):                     # a viewer or a virus scanner may hold the file for a moment
            try:
                with open(path + '.tmp', 'wb') as fh:
                    fh.write(data)
                os.replace(path + '.tmp', path)
                break
            except OSError:
                time.sleep(0.5 * (attempt + 1))
        else:
            raise OSError('could not write ' + path)
        self.written.append(path)
        print('  %-26s %4d x %-4d %8d bytes' % (name, w * 2, int(h) * 2, len(data)))

    def desktop(self):
        self.cdp.call('Emulation.setTouchEmulationEnabled', enabled=False)
        self.cdp.call('Emulation.setUserAgentOverride', userAgent=DESKTOP_UA)
        self.metrics(WIDTH, 900, False)

    def iphone(self):
        self.cdp.call('Emulation.setTouchEmulationEnabled', enabled=True, maxTouchPoints=5)
        self.cdp.call('Emulation.setUserAgentOverride', userAgent=IPHONE_UA)
        self.metrics(PHONE_W, PHONE_H, True)

    def page(self, name, cap=1100, fixed=None, minimum=560, to_footer=False):
        """A desktop image: `fixed` px tall, or as tall as the page up to `cap`, cut where nothing is split. `to_footer`: the
        image ends just under the GitHub line (or an open dialog), so a page that fills the window has no empty area under it."""
        if not self.wanted(name):
            return
        if to_footer:
            self.metrics(WIDTH, 900, False)
            time.sleep(0.3)
            fixed = max(minimum, self.js(FOOT_FIT_JS))
        if fixed is None:
            self.metrics(WIDTH, 900, False)
            time.sleep(0.3)
            fixed = self.js('(%s)(%d, %d)' % (FIT_JS, cap, minimum))
        self.png(name, WIDTH, fixed, False)

    def phone(self, name, scroll_to=None):
        if not self.wanted(name):
            return
        if scroll_to:
            self.js("document.querySelector(%s)?.scrollIntoView({block: 'start'}); window.scrollBy(0, -64); 'ok'"
                    % json.dumps(scroll_to))
        self.png(name, PHONE_W, PHONE_H, True)


# The height that ends 28 px under the GitHub line (or 24 px under an open dialog, whichever is lower)
FOOT_FIT_JS = """(() => { const f = document.querySelector('.gh-line, footer.foot'); let b = f ? f.getBoundingClientRect().bottom + scrollY + 28 : 0;
  const d = document.querySelector('dialog[open]'); if (d) b = Math.max(b, d.getBoundingClientRect().bottom + scrollY + 24);
  return Math.ceil(b || 560) })()"""


def shoot_language(chrome_exe, base, cookie, lang, out, upload, only=(), with_log=True):
    """All scenes of one language into `out`. `upload`: the path of "Kitchen basics (v2).xlsx". Returns the files."""
    os.makedirs(out, exist_ok=True)
    code = UI_LANG[lang]
    before = seed.record_ids(base, cookie)
    with Chrome(chrome_exe, BROWSER_LANG[lang]) as chrome:
        cdp = chrome.page
        for domain in ('Page', 'Runtime', 'DOM', 'Network'):
            cdp.call(domain + '.enable')
        cdp.call('Page.addScriptToEvaluateOnNewDocument', source=PRELUDE)
        cdp.call('Emulation.setLocaleOverride', locale=BROWSER_LANG[lang])
        cdp.call('Emulation.setTimezoneOverride', timezoneId='UTC')
        # motion stays on (the answer effects do nothing when reduced motion is asked for)
        cdp.call('Emulation.setEmulatedMedia', features=[{'name': 'prefers-color-scheme', 'value': 'light'},
                                                         {'name': 'prefers-reduced-motion', 'value': 'no-preference'}])
        s = Shooter(cdp, base, out, set(only))
        _desktop_scenes(s, base, cookie, code, upload, with_log)
        _ai_scenes(s, base, cookie, code)
        _phone_scenes(s, base, cookie, code)
        _fx_scenes(s, code)
        _v31_scenes(s, base, cookie, code)
        _v37_scenes(s, base, cookie)
        _v11_scenes(s, base, cookie, code)
        _check_practice_bar(s, base, cookie, code)
        seed.delete_ai_chats(base, cookie)
        # leave nothing behind for the next language: the saved exam and the exam record of this run
        s.nav()
        s.js(JS_CLEAR_SAVED)
    added = seed.record_ids(base, cookie) - before
    if added:
        seed.delete_records(base, cookie, added)
    return s.written


# User management with the sign-in info eye open: the demo users sign in once more from made-up documentation addresses
# (the backend image believes X-Real-IP / X-Geo-* because it is told it sits behind Nginx), so the last sign-in and last
# active lines show an IP, a place and a device. Every value is made up; the eye is closed again after the image.
# v3.1: each entry also carries the user agent and a device tag, so the sign-in lands on a stable device row of that user (the
# xexam_did cookie is derived from the login and the tag: seed.device_cookie) and a second run reuses the row; sam has two devices
# here, a desktop and an iPhone, and the seed's own device (a third row) from seed.Session.
DEMO_SEEN = (('admin', '203.0.113.10', 'Example City', 'Example Region', 'US', DESKTOP_UA, 'shots'),
             ('alex', '198.51.100.7', 'Example City', 'Example Region', 'US', IPHONE_UA, 'shots'),
             ('sam', '203.0.113.44', 'Sample Town', 'Sample Region', 'US', DESKTOP_UA, 'shots-desktop'),
             ('sam', '198.51.100.23', 'Sample Town', 'Sample Region', 'US', IPHONE_UA, 'shots-phone'))


def _admin_session(base, cookie):
    sess = seed.Session(base)
    sess.cookie[seed.COOKIE] = cookie
    return sess


def _show_sign_in_places(base, cookie):
    _admin_session(base, cookie).call('/api/users/signin-info', {'enabled': True})
    for name, ip, city, region, country, ua, tag in DEMO_SEEN:
        password = seed.DEMO_PASSWORD
        login = seed.login_of(name)
        req = urllib.request.Request(
            base + '/api/auth/login', method='POST',
            data=json.dumps({'username': login, 'password': password}).encode(),
            headers={'Content-Type': 'application/json', 'Origin': base, 'X-Real-IP': ip, 'X-Geo-Country': country,
                     'X-Geo-Region': region, 'X-Geo-City': city, 'User-Agent': ua,
                     'Cookie': '%s=%s' % (seed.DID_COOKIE, seed.device_cookie(login, tag))})
        urllib.request.urlopen(req, timeout=60).read()


# v2.6: the Home AI card shows the saved AI study assessment. So that every image shows a fixed sample text without an AI call,
# the scenes answer GET /api/ai/assess/latest in the page itself with this made-up sample text of the UI language (nothing
# is written to any database); the opened card then shows the text, its date and the Update button.
ASSESS_SAMPLE = {
    'en': ('You answered a good number of questions in the last weeks and most of them were right, so your accuracy is steady. '
           'Short sessions on several days will help you more than one long session. Use the next days to practise the '
           'questions you missed most often and look at the wrong-answer notebook once. Try one timed exam at the end of the week.'),
    'zh': ('最近几周你做了不少题，大部分都答对了，正确率比较稳定。分几天做短时间练习，比一次学很久更有效。'
           '接下来几天先把错得最多的题再练一遍，并翻一翻错题本。周末再安排一次限时考试试试。'),
    'ja': ('ここ数週間でたくさんの問題に取り組み、ほとんど正解できていて、正答率は安定しています。'
           '長時間まとめて学ぶより、数日に分けて短く学ぶほうが効果的です。これからの数日は、よく間違える問題を中心に練習し、'
           '間違いノートも一度見直しましょう。週末に時間を決めた模擬試験を一度受けてみてください。'),
}


# v3.9: all records of the made-up data are from today, so the Home images would show one study day. These days before the last real one
# (oldest first) are added to the answer in the page itself, too
DAYS_BACK = [26, 24, 23, 21, 19, 18, 17, 15, 13, 12, 10, 8, 7, 5, 3, 2, 1]


def _assess_stub_js(code):
    payload = {'assess': {'text': ASSESS_SAMPLE[code], 'day': '2026-11-21', 'createdAt': None, 'latestAt': '2026-11-21 09:30',
                          'records': 12, 'answered': 180, 'model': None},
               'today': '2026-11-22', 'perDay': None, 'remaining': None, 'running': False}
    return ("(() => { const real = window.fetch.bind(window); const body = JSON.stringify(%s); "
            "window.fetch = (u, o) => { const url = typeof u === 'string' ? u : (u && u.url) || ''; "
            "if (url.indexOf('/api/ai/assess/latest') >= 0) return Promise.resolve(new Response(body, {status: 200, "
            "headers: {'Content-Type': 'application/json'}})); "
            "if (/\\/api\\/records$/.test(url)) return real(u, o).then(async (r) => { const j = await r.json(); const have = j.days || []; "
            "const last = have.length ? have[have.length - 1][0] : new Date().toISOString().slice(0, 10); "
            "const more = %s.map((n) => [new Date(Date.parse(last) - n * 864e5).toISOString().slice(0, 10), 2, 24, 19]); "
            "return new Response(JSON.stringify({...j, days: [...more, ...have]}), {status: 200, headers: {'Content-Type': 'application/json'}}); }); "
            "return real(u, o); }; })();" % (json.dumps(payload), json.dumps(DAYS_BACK)))


def _with_assess_stub(s, code, scene):
    """Runs scene() with the made-up assessment text installed in every page the browser loads meanwhile."""
    ident = s.cdp.call('Page.addScriptToEvaluateOnNewDocument', source=_assess_stub_js(code))['identifier']
    try:
        scene()
    finally:
        s.cdp.call('Page.removeScriptToEvaluateOnNewDocument', identifier=ident)


# The Home checks shared by the desktop and the phone image: the hand-written look with its calendar, no sideways scroll, hero tile, the
# order of the blocks (tiles, leaderboard, most missed, the AI card last), the leaderboard line chart with at least one point and the
# viewer's own place under it, the most-missed board with five points and the question of place 1 under it (v3.9: without a tap), no @
# in a leaderboard label, at least five small tiles, and the AI card folded on arrival. Then the AI card is opened (its text and Update
# button show).
JS_HOME_CHECK = """(() => { const bad = []; const de = document.documentElement;
  if (!de.hasAttribute('data-hand')) bad.push('the hand-written look is not on');
  if (!window.__shown('.days-box .a-cal')) bad.push('no calendar of the study days');
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  if (!document.querySelector('.dash-hero')) bad.push('no hero tile');
  const top = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top : null; };
  const ys = ['.dash-hero', '.dash-row', '.dash-rank', '.dash-wrong', '.dash-ai'].map(top);
  if (ys.some(y => y === null) || ys.some((y, i) => i && y < ys[i - 1])) bad.push('the blocks are not in the order hero, tiles, leaderboard, most missed, AI card');
  const pts = [...document.querySelectorAll('.dash-rank .dash-pt')];
  if (pts.length < 1) bad.push('the leaderboard chart has no points');
  if (pts.some(e => (e.getAttribute('aria-label') || '').includes('@'))) bad.push('an @ in a leaderboard label');
  const wrong = document.querySelectorAll('.dash-wrong .dash-pt').length; if (wrong !== 5) bad.push('the most-missed board has ' + wrong + ' places, want 5');
  const row = document.querySelector('.dash-row'); const n = row ? row.querySelectorAll('.dash-tile').length : 0;
  if (n < 5) bad.push('only ' + n + ' small tiles for the administrator');
  const tog = document.querySelector('.dash-ai-toggle');
  if (!tog) bad.push('the AI card has no toggle');
  else if (tog.getAttribute('aria-expanded') !== 'false') bad.push('the AI card is not folded on arrival');
  if (!window.__shown('.dash-rank .dash-own-1')) bad.push('the leaderboard does not say the own place');
  if (!window.__shown('.dash-wrong .dash-pick-layer.on .dash-pick-stem')) bad.push('no question under the most-missed board');
  if (tog) tog.click();
  const cap = document.querySelector('.dash-ai');
  if (!cap || !(cap.querySelector('.dash-ai-text') || {textContent: ''}).textContent.trim()) bad.push('no assessment card with a text');
  else if (cap.querySelector('.dash-ai-body').hidden) bad.push('the AI card did not open');
  if (cap && !cap.querySelector('.dash-ai-btn, .aip-sum-btn')) bad.push('the AI card has no button');
  return bad; })()"""

# The six tiles of the administrator with AI are two rows of three on a phone
JS_TILES_GRID = """(() => { const t = [...document.querySelectorAll('.dash-row .dash-tile')]; const n = t.length;
  const r = e => e.getBoundingClientRect();
  const tops = new Set(t.map(e => Math.round(r(e).top))).size, lefts = new Set(t.map(e => Math.round(r(e).left))).size;
  return n === 6 && tops === 2 && lefts === 3 ? [] : [n + ' tiles in ' + tops + ' rows x ' + lefts + ' columns, want 6 in 2 x 3']; })()"""

JS_PROFILE_CHECK = """(() => { const bad = []; const de = document.documentElement;
  if (!document.querySelector('.page-profile')) bad.push('no Profile page');
  if (!document.querySelector('#pf-name')) bad.push('no username field');
  if (!document.querySelector('#pf-pw-toggle')) bad.push('no Change password row');
  if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  const small = [...document.querySelectorAll('.page-profile button, .page-profile input:not(.sr-only)')]
    .filter(e => e.getClientRects().length && e.getBoundingClientRect().height < %d);
  if (small.length) bad.push(small.length + ' controls under %d px');
  if (!((document.querySelector('.pf-login') || {}).textContent || '').includes('@')) bad.push('the login is not an e-mail');
  return bad; })()"""


def _as_sam(s, base, cookie, code, scene):
    """Runs scene() signed in as sam (an e-mail login) and puts the administrator's cookie back afterwards: the fresh-install
    administrator logs in as "admin", which is not an e-mail, so the Profile images are taken as sam."""
    sam = seed.Session(base).sign_in('sam', seed.DEMO_PASSWORD).cookie[seed.COOKIE]
    s.cdp.call('Network.setCookie', name=seed.COOKIE, value=sam, url=base + '/', httpOnly=True, sameSite='Strict')
    try:
        s.nav()
        s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME)))      # sam's own language setting follows the run
        scene()
    finally:
        s.cdp.call('Network.setCookie', name=seed.COOKIE, value=cookie, url=base + '/', httpOnly=True, sameSite='Strict')


def _desktop_scenes(s, base, cookie, code, upload, with_log):
    cdp = s.cdp
    s.desktop()
    cdp.call('Network.clearBrowserCookies')
    s.nav(settle=2.4)
    s.page('desktop-9-signin.png', cap=900)
    cdp.call('Network.setCookie', name=seed.COOKIE, value=cookie, url=base + '/', httpOnly=True, sameSite='Strict')
    s.nav()
    print('  ' + s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME))))
    s.js(JS_CLEAR_SAVED)
    s.nav()
    if s.wanted('desktop-3-result.png') or s.wanted('desktop-18-ai-result.png'):
        print('  exam:', s.js(JS_EXAM))
        # the score and the first answer card, cut just below that card
        bottom = s.js("(() => { const c = document.querySelector('.page-result .stem').closest('article, li, section, .panel'); "
                      "return Math.ceil(c.getBoundingClientRect().bottom + window.scrollY) })()")
        s.page('desktop-3-result.png', fixed=bottom + 9)
        if s.wanted('desktop-18-ai-result.png'):
            # the AI analysis window of that first card (the exam is saved, so the button is bright)
            s.metrics(WIDTH, 900, False)
            time.sleep(0.4)
            text, low, card2 = (s.js(JS_AI_RESULT) + [''])[:3]
            print('  ai result:', text if isinstance(text, str) else ('analysis of %d characters' % text if text > 0 else 'ANALYSIS DID NOT FINISH'),
                  '; ' + card2 if card2 else '')
            _study_check(s, '#aip-panel', '.aip-saved', 'AI+ panel on the result page')
            s.page('desktop-18-ai-result.png', fixed=min(1500, max(560, low + 24)))
    if s.wanted('desktop-4-records.png') or s.wanted('desktop-19-ai-summary.png'):
        s.nav('#/records')
        s.page('desktop-4-records.png', cap=1320)
        if s.wanted('desktop-4-records.png') and code in ('en', 'ja'):
            _check_records_layout(s, code)
        if s.wanted('desktop-19-ai-summary.png'):
            s.desktop()
            s.nav('#/records')
            print('  ai summary:', s.js(JS_AI_SUMMARY))
            _study_check(s, 'dialog.aip-sum', '.aip-sum-saved', 'AI summary window')
            s.png('desktop-19-ai-summary.png', WIDTH, 900, False)
    if s.wanted('desktop-17-ai-hint.png'):
        s.desktop()
        s.js(JS_CLEAR_SAVED)
        s.nav()
        print('  ai hint:', s.js('(%s)(false)' % JS_AI_HINT))
        _study_check(s, '#aip-panel', '.aip-saved', 'AI+ panel on the practice page')
        low = s.js("Math.ceil(Math.max(document.querySelector('.pfoot').getBoundingClientRect().bottom, "
                   "document.querySelector('#aip-panel')?.getBoundingClientRect().bottom || 0) + window.scrollY)")
        s.page('desktop-17-ai-hint.png', fixed=min(1500, max(560, low + 40)))
        s.js(JS_CLEAR_SAVED)
    if s.wanted('desktop-11-practice.png'):
        s.nav()
        print('  practice:', s.js(JS_PRACTICE))
        s.page('desktop-11-practice.png', cap=1250)
        s.js(JS_CLEAR_SAVED)
    s.nav()
    print('  quiz:', s.js(JS_QUIZ))
    s.page('desktop-2-quiz.png', cap=900, to_footer=True)
    s.js(JS_SAVE_EXIT)
    if s.wanted('desktop-26-study.png'):
        _footer(s, 'Exam & practice')
    s.js(JS_TICK_ALL)
    s.page('desktop-26-study.png', cap=1500)
    if s.wanted('desktop-1-home.png'):
        # the dashboard, with the saved exam as its resume card, the line chart, the most-missed board and the opened AI card
        def home():
            s.nav('#/', settle=2.8)
            _expect(s.js(JS_HOME_CHECK), 'the Home dashboard')
            time.sleep(0.4)
            s.page('desktop-1-home.png', cap=2600)
        seed.open_board(base, cookie)
        _with_assess_stub(s, code, home)
    if s.wanted('desktop-5-banks.png'):
        s.nav('#/banks')
        print('  banks:', s.js(JS_UPDATE))
        root = cdp.call('DOM.getDocument', depth=-1)['root']['nodeId']
        node = cdp.call('DOM.querySelector', nodeId=root, selector='#bk-file')['nodeId']
        cdp.call('DOM.setFileInputFiles', files=[os.path.abspath(upload)], nodeId=node)
        time.sleep(1.5)
        print('  preview:', s.js("[...document.querySelectorAll('.bk-chip')].map(p => p.innerText.replace(/\\s+/g, ' ')).join(' | ')"))
        bottom, opened, hidden = s.js(JS_BANKS_GUIDE)
        print('  guide: %s, %d later part(s) hidden, columns end at %d px' % ('open' if opened else 'NOT OPEN', hidden,
                                                                           bottom))
        s.page('desktop-5-banks.png', fixed=bottom + 24)
        s.js("fetch('/api/import/cancel', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).then(r => r.status)")
    s.nav('#/settings')
    _expect(s.js("(() => { const bad = []; if (document.querySelector('.set-username, .set-pw')) bad.push('Settings still has an account section'); "
                 "if (!document.querySelector('.page-settings')) bad.push('no Settings page'); return bad; })()"),
            'Settings without the account section')
    s.page('desktop-6-settings.png', cap=1800)
    if s.wanted('desktop-27-profile.png'):
        def profile():
            s.nav('#/profile', settle=2.0)
            _expect(s.js(JS_PROFILE_CHECK % (1, 1)), 'the Profile page')
            s.page('desktop-27-profile.png', cap=1100)
        _as_sam(s, base, cookie, code, profile)
        s.nav()
    users_images = ('desktop-10-users.png', 'desktop-10-users-signin.png')
    if any(s.wanted(n) for n in users_images):
        _show_sign_in_places(base, cookie)       # the eye is open for these images: made-up addresses and places
    s.nav('#/users?tab=users', settle=2.6)
    print('  users:', s.js(JS_USERS_STATE))
    print('  users tabs:', s.js('(%s)(0)' % JS_USER_TABS))
    s.page('desktop-10-users.png', cap=1100)
    if s.wanted('desktop-10-users-signin.png'):
        s.nav('#/users?tab=signin', settle=2.6)
        print('  sign-in tab:', s.js('(%s)(1)' % JS_USER_TABS))
        s.page('desktop-10-users-signin.png', cap=1100)
    if any(s.wanted(n) for n in users_images):
        _admin_session(base, cookie).call('/api/users/signin-info', {'enabled': False})
    if s.wanted('desktop-30-user-push.png'):
        # v3.1: the notification feature is on and "require" is off (the defaults); set them so the image never depends on a leftover
        adm = _admin_session(base, cookie)
        adm.call('/api/users/push-settings', {'required': False})
        adm.call('/api/users/push-settings', {'enabled': True})
        s.nav('#/users?tab=push', settle=2.6)
        print('  push tab:', s.js('(%s)(2)' % JS_USER_TABS))
        s.page('desktop-30-user-push.png', cap=1500)
    if s.wanted('desktop-12-user-banks.png'):
        admin = seed.Session(base)
        admin.cookie[seed.COOKIE] = cookie
        alex = admin.user_id('alex')
        s.nav('#/users?tab=users', settle=2.6)   # the sign-in tab shot above leaves the page on the other tab
        print('  banks dialog:', s.js("(async () => { document.querySelector('#us-banks-%d').click(); await window.__wait(900); "
                                      "return document.querySelector('dialog[open]') ? 'open' : 'no dialog' })()" % alex))
        # tall enough for the whole dialog with some backdrop above and below it
        need = s.js("Math.ceil(document.querySelector('dialog[open]').getBoundingClientRect().height)")
        s.page('desktop-12-user-banks.png', fixed=max(820, need + 120))
        s.js("document.querySelector('dialog[open]')?.close(); 'closed'")
    if with_log and s.wanted('desktop-13-logs.png'):
        s.nav('#/logs', settle=2.5)
        # v1.3: the page opens on the Activity tab; this image is the Service log (the second tab)
        s.js("document.querySelectorAll('.lg-tabs button')[1].click(); 1")
        time.sleep(1.5)
        # the log box is min(64vh, 720px) tall: find the viewport height whose card ends 24 px above the bottom edge
        h = 1000
        for _ in range(30):
            s.metrics(WIDTH, h, False)
            time.sleep(0.3)
            bottom, lines = s.js(JS_LOG_CARD)
            if abs(bottom + 24 - h) <= 1:
                break
            h = bottom + 24
        print('  log: %d lines, card ends at %d px' % (lines, bottom))
        s.page('desktop-13-logs.png', fixed=h)
    # the dark theme: the exam page (the saved exam continued)
    s.js(JS_SETUP + "(%s, 'dark')" % json.dumps(code))
    s.nav()
    s.js(JS_RESUME)
    s.page('desktop-7-dark.png', cap=900, to_footer=True)
    s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME)))
    s.nav('#/about', settle=2.4)
    bottom, kept, hidden = s.js('(%s)(%d)' % (JS_ABOUT, 1500))
    print('  about: %d bullet(s) shown, %d hidden, card ends at %d px' % (kept, hidden, bottom))
    s.page('desktop-8-about.png', fixed=bottom + 24)


def _check_records_layout(s, code):
    """At 800 px the Study records list is in the card layout with no horizontal scroll and Delete on one line (en, ja)."""
    s.metrics(800, 900, False)
    time.sleep(0.6)
    bad = s.js(JS_RECORDS_LAYOUT)
    s.metrics(WIDTH, 900, False)
    if bad:
        raise AssertionError('Study records at 800 px (%s): %s' % (code, '; '.join(bad)))
    print('  records at 800 px: card layout, no horizontal scroll, Delete on one line')


def _expect(problems, what):
    """Stops the run with a message when a layout check found problems."""
    if problems:
        raise AssertionError('%s: %s' % (what, '; '.join(problems)))


def _study_check(s, scope, saved, what):
    """The Saved text, no navigation and no focus frame in the AI+ panel / summary window that is open; then drops the
    focus (so the image shows no focus ring of a control either)."""
    bad, tip = s.js('(%s)(%s, %s)' % (JS_STUDY_CHECK, json.dumps(scope), json.dumps(saved)))
    _expect(bad, what)
    print('  %s: Saved text, no Open in AI Chat, no focus frame; tip: %s' % (what, tip or 'WARNING: no tip text found'))
    s.js("document.activeElement?.blur?.(); 'blurred'")


def _footer(s, what, root=None, touch=False):
    """The footer line of the page: centered GitHub / version links, after the disclaimer (FB-4)."""
    bad, notes = s.js('(%s)(%s, %s)' % (JS_FOOTER, json.dumps(root), 'true' if touch else 'false'))
    _expect(bad, 'footer (%s)' % what)
    print('  footer (%s): centered GitHub | Xexam <version> line, both links' % what)
    for note in notes:
        print('  ' + note)


def _tabs(s, index, what):
    bad, labels, selected = s.js('(%s)(%d)' % (JS_AI_TABS, index))
    _expect(bad, 'AI settings tabs (%s)' % what)
    print('  AI settings tabs: %s; selected: %s' % (' | '.join(labels), selected))


def _tab_image(s, name, last_heading, cap):
    """An AI settings tab as an image from the top of the page (status chips, tabs) through the card of `last_heading`."""
    if not s.wanted(name):
        return
    span = s.js('(%s)(%s, %s)' % (JS_AI_CARDS, json.dumps(last_heading), json.dumps(last_heading)))
    if span:
        s.page(name, fixed=min(cap, span[1] + 12))
    else:
        print('  warning: the card of %s was not found; %s is cut by the usual rule' % (last_heading, name))
        s.page(name, cap=cap)


def _ai_scenes(s, base, cookie, code):
    """desktop-14-ai-chat, desktop-15-ai-settings and desktop-16-ai-usage (after the System log scene, so the AI calls of
    one language do not change the log image of the next one more than necessary)."""
    # the AI asks of the scenes before are saved as chats of the administrator: start the AI Chat scenes without them
    seed.delete_ai_chats(base, cookie)
    if s.wanted('desktop-14-ai-chat.png'):
        first, second = AI_QUESTIONS[code]
        # two AI calls follow (the first question through the API, the second typed): wait until the caps of the
        # administrator have room for both and one more (a cap that is reached shows its callout), so the image never shows it
        print('  waited for the AI caps: %d s' % seed.wait_for_ai_room(base, cookie, 3))
        seed.ai_chat(base, cookie, first, code)
        print('  free mode on:', seed.set_free(base, cookie, True))   # the green tag shows while it is on
        s.nav('#/ai', settle=2.4)
        print('  ai chat:', s.js('(%s)(%s)' % (JS_AI_OPEN, json.dumps(first))))
        print('  composer:', s.js(JS_AI_FOCUS))
        s.cdp.call('Input.insertText', text=second)
        print('  ai answer:', s.js(JS_AI_SEND))
        # The conversation is a box as tall as the window allows (like a chat app; at most 900 px), with the page footer
        # always just below the window's bottom edge: make the window just tall enough for the whole conversation, then
        # keep only the part down to 24 px below the panes (the footer stays out; nothing in the box is cut)
        h = 900
        for _ in range(8):
            s.metrics(WIDTH, h, False)
            time.sleep(0.4)
            over = s.js(JS_AI_OVER)
            if over <= 0 or h >= 1400:
                break
            h = min(1400, h + over)
        bottom = s.js(JS_AI_PANES_BOTTOM)
        if over > 0:
            print('  warning: the conversation is %d px taller than its box; it is shown scrolled to its end' % over)
        s.png('desktop-14-ai-chat.png', WIDTH, h, False, clip=min(h, bottom) if bottom else None)
        print('  free mode off:', seed.set_free(base, cookie, False))
        print('  ai chats deleted:', seed.delete_ai_chats(base, cookie))
    if any(s.wanted(n) for n in ('desktop-15-ai-settings.png', 'desktop-16-ai-usage.png', 'desktop-20-ai-safety.png')):
        s.desktop()
        # the connection, the model and the test are on the first tab: press Refresh list and Test there
        s.nav('#/ai-settings?tab=feature', settle=2.6)
        _tabs(s, 0, 'AI+ function')
        print('  ai settings:', s.js(JS_AI_TEST))
        # desktop-15: the AI+ users tab (the page is read again: the users list and the usage include the calls so far)
        s.nav('#/ai-settings?tab=users', settle=2.6)
        _tabs(s, 1, 'AI+ users')
        print('  AI+ feature:', s.js(JS_AI_FUNCTIONS))
        _tab_image(s, 'desktop-15-ai-settings.png', 'ais-users-h', 1700)
        # desktop-16: the usage tab (with the Today column)
        s.nav('#/ai-settings?tab=usage', settle=2.6)
        _tabs(s, 2, 'AI usage')
        _tab_image(s, 'desktop-16-ai-usage.png', 'ais-usage-h', 1700)
        # desktop-20: the safety tab: chat retention and the limits (the caps, the answer / memory length, the server)
        s.nav('#/ai-settings?tab=safety', settle=2.6)
        _tabs(s, 3, 'AI safety')
        bad, groups = s.js(JS_AI_SAFETY)
        _expect(bad, 'AI safety tab')
        print('  AI safety groups: ' + ' | '.join(groups))
        _tab_image(s, 'desktop-20-ai-safety.png', 'ais-lim-h', 4200)   # v1.3: the whole limits card (about twice as tall as in v1.2)


def _v11_scenes(s, base, cookie, code):
    """The v1.1 scenes: the timed exam (countdown, the submit confirm with questions not completed, the result filtered on
    them), then one AI generation (desktop-25 Home, desktop-21 AI banks tab, iphone-8 Bank management) whose bank is
    deleted again at the end."""
    if any(s.wanted(n) for n in ('desktop-22-timed-exam.png', 'desktop-23-exam-submit.png', 'desktop-24-not-completed.png')):
        s.desktop()
        s.js(JS_CLEAR_SAVED)
        s.nav()
        print('  timed exam:', s.js('(%s)(45)' % JS_TIMED))
        s.page('desktop-22-timed-exam.png', cap=900, to_footer=True)
        print('  submit confirm:', s.js(JS_SUBMIT_OPEN))
        s.page('desktop-23-exam-submit.png', to_footer=True)
        print('  result:', s.js(JS_SUBMIT_CONFIRM))
        s.page('desktop-24-not-completed.png', cap=1300)
        s.js(JS_CLEAR_SAVED)
    if not any(s.wanted(n) for n in ('desktop-25-ai-bank-home.png', 'desktop-21-ai-banks.png', 'iphone-8-banks.png')):
        return
    s.desktop()
    s.nav()
    state, bank, job, made = s.js('(%s)(%s)' % (JS_GEN, json.dumps(GEN_NAMES[code], ensure_ascii=False)))
    print('  AI generation: %s, %s question(s), bank %s' % (state, made, bank))
    try:
        if state != 'done' or not bank:
            raise AssertionError('the AI generation of the screenshots did not finish: %s' % state)
        s.nav(SETUP, settle=2.4)
        s.page('desktop-25-ai-bank-home.png', cap=1500)
        if s.wanted('desktop-21-ai-banks.png'):
            # desktop-21 (v1.1): the AI banks tab, from the status chips through the card of the AI generation jobs (the job list)
            s.nav('#/ai-settings?tab=gen', settle=2.6)
            _tabs(s, 4, 'AI banks')
            _tab_image(s, 'desktop-21-ai-banks.png', 'ais-gen-jobs-h', 3400)
        if s.wanted('iphone-8-banks.png'):
            s.iphone()
            s.nav('#/banks', settle=2.4)
            row = s.js("(() => { const r = document.querySelector('.bk-aicard'); return r ? Math.round(r.getBoundingClientRect().height) : 0 })()")
            problems = s.js("(() => { const bad = []; const de = document.documentElement; if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally'); "
                            "if (!document.querySelector('.bk-bank .bk-box')) bad.push('no checkbox on the bank rows'); return bad; })()")
            _expect(problems, 'Bank management on a phone')
            print('  Bank management at 390 px: the AI import card is %s' % ('%d px high' % row if row else 'not shown (no AI+ for this account)'))
            # the AI bank row with its AI+ badge must be above the fold. v3.1: start the screen 16 px above the first blue category
            # head, so no group is cut at the top edge; when the AI row would then end below the screen, fall back to putting it
            # about a third down the screen (as before the categories)
            print('  AI bank row:', s.js("(() => { const r = [...document.querySelectorAll('.bk-bank')].find(e => /AI\\+/.test(e.textContent)); "
                                          "if (!r) return 'not found'; window.scrollTo(0, 0); const c = document.querySelector('.bk-cat'); "
                                          "let how = 'first category at the top'; "
                                          "if (c) window.scrollTo(0, Math.max(0, c.getBoundingClientRect().top - 16)); "
                                          "if (!c || r.getBoundingClientRect().bottom > innerHeight - 8) { window.scrollTo(0, 0); "
                                          "window.scrollTo(0, Math.max(0, r.getBoundingClientRect().top - 260)); how = 'AI row a third down'; } "
                                          "const b = r.getBoundingClientRect(); return 'row at ' + Math.round(b.top) + '-' + Math.round(b.bottom) + ' (' + how + ')' })()"))
            s.phone('iphone-8-banks.png')
    finally:
        if job:
            s.js("fetch('/api/ai/gen/dismiss', {method: 'POST', headers: {'Content-Type': 'application/json'}, "
                 "body: JSON.stringify({id: %d})}).then(r => r.status)" % job)
        if bank:
            print('  AI bank deleted:', s.js("fetch('/api/banks/delete', {method: 'POST', headers: {'Content-Type': 'application/json'}, "
                                             "body: JSON.stringify({id: %d, withRecords: true})}).then(r => r.status)" % bank))
        s.desktop()


def _check_practice_bar(s, base, cookie, code):
    """The practice bar at 360, 390 and 412 px as the administrator (AI+ buttons bright), and at 390 and 360 px as alex
    (AI+ feature paused: greyed controls, the greyed AI+ bar in view): one row, Check answer and Next separate and in
    fixed places, 44 px targets, no sideways overflow. Signs the page back in as the administrator afterwards."""
    if not s.wanted('iphone-5-ai-hint.png'):
        return
    cdp = s.cdp
    s.iphone()

    def at(width, expect_ai, who):
        s.metrics(width, PHONE_H, True)
        s.nav()
        s.js(JS_CLEAR_SAVED)
        s.nav()
        _expect(s.js('(%s)(%s)' % (JS_BAR_CHECK, 'true' if expect_ai else 'false')),
                'practice bar at %d px, %s' % (width, who))
        print('  practice bar at %d px (%s): one row, Check answer and Next separate and fixed, 44 px targets, no overflow'
              % (width, who))
        s.js(JS_CLEAR_SAVED)

    for width in (360, 390, 412):
        at(width, True, 'AI+ user')
    alex = seed.Session(base).sign_in('alex', seed.DEMO_PASSWORD).cookie[seed.COOKIE]
    try:
        cdp.call('Network.setCookie', name=seed.COOKIE, value=alex, url=base + '/', httpOnly=True, sameSite='Strict')
        s.nav()
        s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME)))
        for width in (390, 360):
            at(width, False, 'AI+ feature paused')
    finally:
        cdp.call('Network.setCookie', name=seed.COOKIE, value=cookie, url=base + '/', httpOnly=True, sameSite='Strict')
        s.nav()


def _phone_scenes(s, base, cookie, code):
    s.iphone()
    s.nav()
    if s.wanted('iphone-9-study.png'):
        _footer(s, 'Exam & practice on a phone', touch=True)
    s.js(JS_TICK_ALL)
    s.phone('iphone-9-study.png')
    if s.wanted('iphone-1-home.png'):
        def phone_home():
            s.nav('#/', settle=2.8)
            _expect(s.js(JS_HOME_CHECK), 'the Home dashboard on a phone')
            _expect(s.js(JS_TILES_GRID), 'the small tiles on a phone')
            time.sleep(0.4)
            # the whole page down to the end of the opened AI card in one tall image (the viewport alone would stop above the board)
            low = s.js("Math.ceil(document.querySelector('.dash-ai').getBoundingClientRect().bottom + scrollY + 24)")
            s.png('iphone-1-home.png', PHONE_W, min(2400, max(PHONE_H, int(low or 0))), True)
        seed.open_board(base, cookie)
        _with_assess_stub(s, code, phone_home)
        s.nav()
    s.js(JS_RESUME)
    if s.wanted('iphone-2-quiz.png'):
        _expect(s.js(JS_EXAM_BAR), 'the exam bar on a phone')
        print('  exam bar at 390 px: one row, Next / Submit, no Check answer, no AI buttons')
    s.phone('iphone-2-quiz.png')
    s.nav('#/records')
    s.js("(async () => { document.querySelector('.menu-btn').click(); await window.__wait(450); return 'menu' })()")
    s.phone('iphone-3-menu.png')
    if s.wanted('iphone-10-profile.png'):
        def profile():
            s.nav('#/profile', settle=2.0)
            _expect(s.js(JS_PROFILE_CHECK % (44, 44)), 'the Profile page on a phone')
            s.phone('iphone-10-profile.png')
        _as_sam(s, base, cookie, code, profile)
        s.nav('#/records')
    s.nav('#/records')
    if s.wanted('iphone-4-records.png'):
        s.metrics(360, PHONE_H, True)
        time.sleep(0.6)
        _expect(s.js(JS_RECORDS_PHONE), 'Study records at 360 px')
        print('  Study records at 360 px: cards at most 140 px tall, no horizontal scroll')
        s.iphone()
        time.sleep(0.4)
    s.phone('iphone-4-records.png')
    if s.wanted('iphone-5-ai-hint.png'):
        s.js(JS_CLEAR_SAVED)
        s.nav()
        print('  ai hint (phone):', s.js('(%s)(true)' % JS_AI_HINT))
        _study_check(s, '#aip-panel', '.aip-saved', 'AI+ panel on a phone')
        rows = s.js(JS_BAR_ROWS)
        if rows != 1:
            raise AssertionError('the practice action bar at 390 px has %d rows of buttons (one expected)' % rows)
        print('  practice action bar at 390 px: %d row' % rows)
        s.png('iphone-5-ai-hint.png', PHONE_W, PHONE_H, True)
        s.js(JS_CLEAR_SAVED)
    if s.wanted('iphone-6-result.png'):
        s.nav()
        print('  exam (phone):', s.js(JS_EXAM))
        print('  ai+ bars on the result (phone):', s.js("window.__qa('.rv .aip-ask').length + ' card(s) with an AI+ bar'"))
        s.phone('iphone-6-result.png')
        s.js(JS_CLEAR_SAVED)
    if s.wanted('iphone-7-ai-chat.png'):
        first = AI_QUESTIONS[code][0]
        seed.delete_ai_chats(base, cookie)
        seed.ai_chat(base, cookie, first, code)
        s.nav('#/ai', settle=2.4)
        # v2.3: the list is the history drawer on a phone; open it, check its footer, then pick the seeded chat in it (the
        # drawer closes) so the shot shows the conversation
        s.js("(async () => { const b = document.querySelector('#ai-drawer-btn'); if (b && window.__shown(b)) { b.click(); await window.__wait(600); } return 'drawer'; })()")
        if s.js("window.__shown('.ai-list')"):
            _footer(s, 'AI Chat history drawer', root='.ai-list', touch=True)
        else:
            print('  footer (AI Chat history drawer): the drawer is not shown on this screen; not checked')
        opened = s.js('(%s)(%s)' % (JS_AI_OPEN, json.dumps(first)))
        print('  ai chat (phone):', opened)
        _expect([] if str(opened).split(' ')[0].isdigit() and int(str(opened).split(' ')[0]) > 0 else ['the seeded chat is not open (%s)' % opened], 'AI Chat on a phone')
        problems = s.js("(() => { const bad = []; if (document.querySelector('.ai-conv .gh-line')) bad.push('the GitHub line is inside the conversation'); "
                        "const de = document.documentElement; if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally'); return bad; })()")
        _expect(problems, 'AI Chat on a phone')
        s.js("document.activeElement?.blur?.(); window.scrollTo(0, 0); 'top'")
        s.phone('iphone-7-ai-chat.png')
        print('  ai chats deleted:', seed.delete_ai_chats(base, cookie))


# v3.1: the category manager of the Banks page opens with the bank list of each category unfolded; the dialog must list the
# two made-up categories and their banks
JS_CAT_OPEN = r"""(async () => { const bad = [];
  const b = document.querySelector('#bk-catmanage'); if (!b) return ['no #bk-catmanage button'];
  b.click(); await window.__wait(900);
  const d = document.querySelector('dialog[open]'); if (!d) return ['the category manager did not open'];
  // unfold the bank list of every category (each click redraws the dialog, so the next toggle is looked up again)
  for (let i = 0; i < 6; i++) {
    const tg = document.querySelector('dialog[open] .bkc-cats .bkc-toggle[aria-expanded="false"]'); if (!tg) break;
    tg.click(); await window.__wait(300);
  }
  const t = (document.querySelector('dialog[open]') || d).textContent;
  for (const n of ['Science', 'Everyday life', 'General knowledge', 'Kitchen basics']) if (!t.includes(n)) bad.push('the manager does not list ' + n);
  return bad; })()"""

# v3.1: the device dialog of one user (the sign-in info eye is open): at least two devices, a made-up documentation address,
# no notification control
JS_DEV_OPEN = r"""(async (id) => { const bad = [];
  const b = document.querySelector('#us-devices-' + id); if (!b) return ['no #us-devices-' + id + ' icon'];
  b.click(); await window.__wait(1200);
  const d = document.querySelector('dialog[open]'); if (!d) return ['the device dialog did not open'];
  const rows = d.querySelectorAll('.dv-row').length; if (rows < 2) bad.push('only ' + rows + ' device row(s)');
  if (!/203\.0\.113\.|198\.51\.100\./.test(d.textContent)) bad.push('no made-up documentation address shown (is the sign-in info eye open?)');
  if (d.querySelector('[role=switch], input[type=checkbox]')) bad.push('a notification control in the administrator view');
  return bad; })"""

# v3.1: the guide card at step 1 on an iPhone: three iOS Safari drawings and a close button of at least 44 px
JS_GUIDE_CHECK = r"""(() => { const bad = []; const c = document.querySelector('#gd-card');
  if (!c) return ['no #gd-card on Home (is xexam.guide.v1 cleared and the user agent an iPhone?)'];
  const art = c.querySelectorAll('svg[role="img"]').length; if (art !== 3) bad.push(art + ' drawings, expected 3');
  const x = c.querySelector('.gd-close'); if (!x) bad.push('no .gd-close button');
  else { const r = x.getBoundingClientRect(); if (Math.min(r.width, r.height) < 43.5) bad.push('.gd-close is ' + Math.round(r.width) + 'x' + Math.round(r.height)); }
  const de = document.documentElement; if (de.scrollWidth > de.clientWidth + 1) bad.push('the page scrolls horizontally');
  return bad; })()"""

# v3.1: the top and the bottom (page coordinates) of the Notifications and Install sections
JS_NOTIFY_BOUNDS = r"""(() => { const n = document.querySelector('#set-notify'), i = document.querySelector('#set-install');
  if (!n) return null;
  const top = n.getBoundingClientRect().top + scrollY, last = i || n;
  return [Math.max(0, Math.floor(top - 12)), Math.ceil(last.getBoundingClientRect().bottom + scrollY + 16)]; })()"""


def _v31_scenes(s, base, cookie, code):
    """The four v3.1 images: the category manager, the device dialog of sam, the phone guide card and the notification settings
    on an iPhone."""
    if s.wanted('desktop-28-categories.png'):
        s.desktop()
        s.nav('#/banks', settle=2.4)
        _expect(s.js(JS_CAT_OPEN), 'the category manager')
        need = s.js("Math.ceil(document.querySelector('dialog[open]').getBoundingClientRect().height)")
        s.page('desktop-28-categories.png', fixed=max(820, need + 120))
        s.js("document.querySelector('dialog[open]')?.close(); 'closed'")
    if s.wanted('desktop-29-devices.png'):
        admin = _admin_session(base, cookie)
        sam = admin.user_id('sam')
        _show_sign_in_places(base, cookie)       # the eye is open: sam signed in from a desktop and an iPhone (made-up places)
        try:
            s.desktop()
            s.nav('#/users?tab=users', settle=2.6)
            _expect(s.js('(%s)(%d)' % (JS_DEV_OPEN, sam)), 'the device dialog of sam')
            need = s.js("Math.ceil(document.querySelector('dialog[open]').getBoundingClientRect().height)")
            s.page('desktop-29-devices.png', fixed=max(820, need + 120))
            s.js("document.querySelector('dialog[open]')?.close(); 'closed'")
        finally:
            admin.call('/api/users/signin-info', {'enabled': False})
    if s.wanted('iphone-13-guide.png'):
        s.iphone()
        s.nav()
        s.js(JS_SETUP + "(%s, %s, false, true)" % (json.dumps(code), json.dumps(THEME)))     # the guide on for this image
        try:
            s.nav('#/', settle=2.8)
            _expect(s.js(JS_GUIDE_CHECK), 'the guide card on a phone')
            low = s.js("Math.ceil(document.querySelector('#gd-card').getBoundingClientRect().bottom + scrollY + 24)")
            s.png('iphone-13-guide.png', PHONE_W, min(1800, max(PHONE_H, int(low or 0))), True)
        finally:
            s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME)))              # dismissed again
    if s.wanted('iphone-14-notifications.png'):
        s.iphone()
        s.nav('#/settings', settle=2.4)
        bounds = s.js(JS_NOTIFY_BOUNDS)
        _expect([] if bounds else ['no #set-notify section on Settings'], 'the notification settings on a phone')
        top, bottom = bounds
        s.png('iphone-14-notifications.png', PHONE_W, min(1700, max(PHONE_H // 2, bottom - top)), True, scroll_y=top)


# v3.7: the made-up bank "Simple circuits": question 1 has a drawing of a circuit (one drawing without words for all languages,
# column A), and its explanation one drawing per language (columns D, E, F). The drawings are SVG text, turned into PNG by the
# page itself; the bank is deleted again after the two images.
CIRCUITS = 'Simple circuits'
CIRCUIT_TEXT = {'en': ('S2 is open: no current', 'S2 closed: the lamp is on'), 'zh': ('S2 断开：没有电流', 'S2 接通：灯亮了'),
                'ja': ('S2 が開いている：電流なし', 'S2 を閉じる：点灯')}
CIRCUIT_ALT = {'stem': 'A circuit with a battery, the lamp L and the switches S1 and S2. S1 is closed, S2 is open.',
               'en': 'Above: the circuit is broken at S2. Below: S2 is closed and the lamp is on.',
               'zh': '上图：电路在 S2 处断开。下图：S2 接通，灯亮了。', 'ja': '上：回路が S2 で切れている。下：S2 が閉じて、ランプがついている。'}
CIRCUIT_ROWS = [
    demo_banks.q(
        'The lamp L in the drawing is off. Which switch do you have to close so that it lights up?\n\nA. Only S1\nB. Only S2\nC. S1 and S2\nD. None, the battery is missing',
        '图中的灯 L 没有亮。要让它亮起来，需要合上哪个开关？\n\nA. 只合上 S1\nB. 只合上 S2\nC. 合上 S1 和 S2\nD. 都不用，缺少电池',
        '図のランプ L は消えています。点灯させるには、どのスイッチを閉じればよいですか？\n\nA. S1 だけ\nB. S2 だけ\nC. S1 と S2\nD. どれでもない。電池がない',
        demo_banks.ans('B', 'S1 is closed already. The circuit is broken only at S2; once S2 is closed, the current can flow all the way round.', 'No closed loop, no light.',
                       'B', 'S1 已经接通，电路只在 S2 处断开。合上 S2 后，电流就能流过整个回路。', '回路不通，灯不亮。',
                       'B', 'S1 はすでに閉じています。回路が切れているのは S2 だけなので、S2 を閉じると電流が一周できます。', '輪がつながらなければ、明かりはつかない。')),
    demo_banks.q(
        'What does a battery do in a circuit?\n\nA. It opens the switch\nB. It drives the current\nC. It cools the lamp',
        '电池在电路里起什么作用？\n\nA. 断开开关\nB. 提供电流\nC. 给灯降温',
        '回路の中で電池は何をしますか？\n\nA. スイッチを開く\nB. 電流を流す\nC. ランプを冷やす',
        demo_banks.ans('B', 'The battery drives the current through the closed circuit.', 'Battery: the pump of the circuit.',
                       'B', '电池推动电流流过接通的电路。', '电池就像电路里的水泵。',
                       'B', '電池は、つながった回路に電流を流します。', '電池は回路のポンプ。')),
]


def _circuit(y, closed, mark=''):
    """One circuit, 1080 wide and 560 high from `y`: battery below, lamp L above, S1 (closed) left, S2 right."""
    line = 'stroke="#1f2328" stroke-width="10" fill="none" stroke-linecap="round"'
    ring = {'': '', 'bad': '<circle cx="860" cy="290" r="105" stroke="#d1242f" stroke-width="12" fill="none"/>',
            'good': '<circle cx="860" cy="290" r="105" stroke="#1a7f37" stroke-width="12" fill="none"/>'}[mark]
    rays = ''.join('<path d="M%d %d L%d %d" stroke="#e3a008" stroke-width="12" stroke-linecap="round"/>' % r for r in (
        (540, 5, 540, 35), (430, 45, 455, 65), (650, 45, 625, 65))) if closed else ''
    return ('<g transform="translate(0 %d)"><path d="M480 110 H220 V500 H515 M565 500 H860 V350 M860 230 V110 H600" %s/>'
            '<circle cx="540" cy="110" r="60" fill="%s" stroke="#1f2328" stroke-width="10"/><path d="M498 68 L582 152 M582 68 L498 152" %s/>'
            '<path d="M515 440 V560 M565 465 V535" %s/><circle cx="220" cy="230" r="13"/><circle cx="220" cy="350" r="13"/>'
            '<path d="M860 350 L%s" %s/><circle cx="860" cy="230" r="13"/><circle cx="860" cy="350" r="13"/>%s%s'
            '<text x="690" y="80">L</text><text x="95" y="308">S1</text><text x="%d" y="308">S2</text></g>'
            % (y, line, '#ffe08a' if closed else '#ffffff', line, line, '860 230' if closed else '790 245', line, ring, rays, 985 if mark else 910))


def _svg(h, body):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="%d"><rect width="1080" height="%d" fill="#ffffff"/>'
            '<g font-family="Arial, \'Noto Sans CJK SC\', \'Noto Sans CJK JP\', \'Microsoft YaHei\', \'Yu Gothic\', sans-serif" font-size="56" font-weight="bold" '
            'fill="#1f2328">%s</g></svg>' % (h, h, body))


def _explained(lang):
    bad, good = CIRCUIT_TEXT[lang]
    return _svg(1500, ('<text x="60" y="80" fill="#d1242f">\u2717 %s</text>%s<path d="M40 750 H1040" stroke="#d0d7de" stroke-width="6"/>'
                       '<text x="60" y="835" fill="#1a7f37">\u2713 %s</text>%s') % (bad, _circuit(135, False, 'bad'), good, _circuit(890, True, 'good')))


JS_SVG_PNG = r"""(async (svg) => { const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0); return c.toDataURL('image/png').split(',')[1]; })"""

# Starts with only the picture bank ticked and waits for the first picture; returns the question number line
JS_START_CIRCUITS = r"""(async (kind, name) => {
  const row = window.__qa('.home-bank').find(b => b.textContent.includes(name));
  if (!row) return 'the bank ' + name + ' is not on the page';
  row.querySelector('.home-bankhead input[type=checkbox]').click(); await window.__wait(300);
  await window.__start(kind);
  for (let i = 0; i < 60 && !document.querySelector('.figs img')?.complete; i++) await window.__wait(100);
  window.scrollTo(0, 0);
  return document.querySelector('.figs img')?.naturalWidth || 'no picture'; })"""


def _v37_scenes(s, base, cookie):
    """The two v3.7 images: an exam question with its picture, and on a phone the picture of an explanation after Check answer."""
    if not any(s.wanted(n) for n in V37_SCENES):
        return
    admin = _admin_session(base, cookie)
    s.desktop()
    s.nav()

    def drawing(svg):
        return base64.b64decode(s.js('(%s)(%s)' % (JS_SVG_PNG, json.dumps(svg))))

    pictures = [('A1', drawing(_svg(600, _circuit(20, False))), CIRCUIT_ALT['stem'])] + [
        (cell, drawing(_explained(lang)), CIRCUIT_ALT[lang]) for cell, lang in (('D1', 'en'), ('E1', 'zh'), ('F1', 'ja'))]
    with tempfile.TemporaryDirectory(prefix='xexam-shots-') as folder:
        admin.import_new(seed_pictures.save(os.path.join(folder, CIRCUITS + '.xlsx'), 'Circuits', CIRCUIT_ROWS, pictures))
    bank = next(b['id'] for b in admin.call('/api/banks')['banks'] if b['name'] == CIRCUITS)
    try:
        def start(kind):
            s.js(JS_CLEAR_SAVED)
            s.nav()
            width = s.js('(%s)(%s, %s)' % (JS_START_CIRCUITS, json.dumps(kind), json.dumps(CIRCUITS)))
            if width != 1080:
                raise AssertionError('the picture of the question is not on the page: %s' % width)

        if s.wanted(V37_SCENES[0]):
            start('exam')
            s.page(V37_SCENES[0], cap=1400, to_footer=True)
        if s.wanted(V37_SCENES[1]):
            s.iphone()
            start('practice')
            s.js("(async () => { await window.__answer(false); await window.__wait(200); document.querySelector('[data-focus=\"q-check\"]').click(); "
                 "await window.__wait(1200); document.activeElement?.blur?.(); return 1 })()")
            top = s.js("Math.floor(document.querySelector('[data-focus=q-verdict]').getBoundingClientRect().top + scrollY - 76)")
            _expect(s.js("window.__qa('.figs img').length === 2 ? [] : ['the explanation has no picture']"), 'the explanation picture')
            s.png(V37_SCENES[1], PHONE_W, PHONE_H, True, scroll_y=top)
    finally:
        s.js(JS_CLEAR_SAVED)
        admin.call('/api/banks/delete', {'id': bank, 'withRecords': True})
        s.desktop()
        s.nav()


# v3.0: one practice question answered and checked with the answer effects on; resolves once the effect layer (.fx-layer)
# has been on screen for `delay` ms (a MutationObserver notes the moment it is added), so the image catches the same moment
# of the effect in every run. Returns 'no layer' when no effect started (the caller tries once more).
JS_FX = r"""(async (bad, delay) => {
  const wait = window.__wait, q1 = s => document.querySelector(s);
  window.__skew = 0;
  await window.__start('practice');
  await wait(1500);                                   // the claw bitmaps are drawn in idle time after the practice opens
  window.scrollTo(0, 0);
  await window.__answer(bad); await wait(150);
  let at = 0;
  const seen = new MutationObserver(() => { if (!at && q1('.fx-layer')) at = performance.now(); });
  seen.observe(document.body, {childList: true});
  const check = q1('[data-focus="q-check"]');
  if (check && !check.disabled) check.click();
  for (let i = 0; i < 100 && !at; i++) await wait(10);
  seen.disconnect();
  if (!at) return 'no layer';
  document.activeElement?.blur?.();
  window.scrollTo(0, 0);
  while (performance.now() - at < delay) await wait(4);
  return (q1('[data-focus="q-verdict"]')?.innerText.split('\n')[0] || 'no verdict') + ' (' + Math.round(performance.now() - at) + ' ms into the effect)';
})"""

# (scene, wrong answer, ms after the effect layer appeared): the confetti spraying up and spreading (~0.75 s), both claw
# swipes on screen (the second lands at 0.52 s, its red flash is over by 0.74 s, the card shake ends at 1.1 s: the card is
# back in place)
FX_SHOTS = (('iphone-11-fx-right.png', False, 750), ('iphone-12-fx-wrong.png', True, 1150))


def _fx_scenes(s, code):
    """The practice answer effects on a phone, mid-effect: the answer effects are switched on for these two images only and
    off again afterwards. Taken with --theme dark (the README gallery) or when --only names them."""
    wanted = [x for x in FX_SHOTS if (THEME == 'dark' and not s.only) or x[0] in s.only]
    if not wanted:
        return
    s.iphone()
    s.nav()
    s.js(JS_SETUP + "(%s, %s, true)" % (json.dumps(code), json.dumps(THEME)))
    try:
        for name, bad, delay in wanted:
            for attempt in (1, 2):
                s.js(JS_CLEAR_SAVED)
                s.nav()
                said = s.js('(%s)(%s, %d)' % (JS_FX, 'true' if bad else 'false', delay))
                if said != 'no layer':
                    break
                print('  %s: no effect layer appeared%s' % (name, '; trying once more' if attempt == 1 else ''))
            if said == 'no layer':
                raise AssertionError('%s: the answer effect did not start' % name)
            s.png(name, PHONE_W, PHONE_H, True, now=True)
            print('  answer effect:', said)
    finally:
        s.nav()
        s.js(JS_CLEAR_SAVED)
        s.js(JS_SETUP + "(%s, %s)" % (json.dumps(code), json.dumps(THEME)))
        s.nav()
