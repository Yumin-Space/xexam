# Phone walk

Drives the real Xexam UI on a phone-like Chrome (touch taps, rotation, safe-area insets, a simulated keyboard) against a
throw-away stack that holds only made-up data and a made-up AI provider. It is a release gate run by the coordinator and by
the UX reviewers, and since v2.9 also by CI on every push to `dev` (see "CI" below). Run it from the repository root:

```sh
python tools/phone-walk/walk.py                      # default run: report + screenshots into a new temporary folder
python tools/phone-walk/walk.py --full               # every check on the whole matrix (final gate)
python tools/phone-walk/walk.py --pages home,quiz,result,ai,menu
python tools/phone-walk/walk.py --only W-QZ-*,W-CH-1
python tools/phone-walk/walk.py --full --skip 'W-QZ-*,W-CH-*'   # everything except these
python tools/phone-walk/walk.py --langs zh --widths 393x852,360x740 --themes light
python tools/phone-walk/walk.py --keep               # leave the stack running: prints the URL and the made-up accounts
python tools/phone-walk/walk.py --keep --lan         # the same, reachable from a phone on the home network
python tools/phone-walk/walk.py --out DIR --chrome PATH
```

## Options

| Option | Meaning |
|---|---|
| `--full` | every check on the whole width matrix x 3 languages x 2 themes (final gate) |
| `--pages a,b` | only these pages (`home, study, quiz, result, records, ai, ai-settings, users, logs, settings, profile, banks, about, signin, forbidden, menu`) |
| `--only P,...` | only the checks whose ID matches one of these comma-separated `fnmatch` patterns (`W-QZ-*,W-CH-1`) |
| `--skip P,...` | v2.9: the checks whose ID matches one of these patterns are not run (same pattern syntax as `--only`, applied after it). A CI shard that skips every pattern the other shards list runs the check IDs nobody else lists, so a new check family is never silently left out; when nothing is left to run the walk still starts the stack, writes a `report.json` with 0 entries and exits 0 |
| `--langs`, `--widths`, `--themes` | narrow the language, size and theme matrix |
| `--wide-text` | emulate the wider Linux / Android font metrics on Windows (also `XEXAM_WALK_WIDE_TEXT=1`); default off, see "Wide text" below |
| `--slow` | also the checks that wait for a time window |
| `--keep`, `--lan` | leave the stack running (see below) |
| `--out DIR`, `--chrome PATH`, `--backend docker\|cargo`, `--frontend DIR`, `--verbose` | output folder, browser, how the backend runs, another frontend folder, build output |

Environment: `XEXAM_CHROME` / `CHROME_PATH` (browser), and, for the Docker backend, `XEXAM_WALK_BACKEND_IMAGE` plus
`XEXAM_WALK_AI_IMAGE`: when **both** are set the walk does not run `docker build`; it gives those two existing images its
own unique tags (`docker tag`) and prints which ones it uses; its cleanup removes only the tags it added, never the given
images. Unset, it builds the images as before.

## CI

`.github/workflows/ci.yml` runs the full walk on every push to `dev` (and on a manual run on any other branch), never on `main` or pull
requests, and only after every build and test of the run passed. `main` only releases a commit whose dev run, walk included, passed
(the first step of the `check` job asks for it): push to `dev` first and wait for it. Three kinds of job:

- `phone walk · plan` runs `ci_plan.py`, which reads `ci-timings.json` (seconds per check ID and language, per page for the
  `W-SH-*` / `W-MN-*` checks, setup seconds) and plans the runners: check IDs grouped by FUNCTION (`FUNCTIONS` in `ci_plan.py`:
  "AI chat", "quiz and answer sheet", "home dashboard", "banks and AI import", "common checks · <pages>", ...), a group longer than
  the target cut by check ID, one check or page still longer cut by theme (`--themes light` / `dark`, two runners), everything packed
  longest-first onto the least loaded runner (same function preferred, then a hill-climbing pass), and the runner count N in 8..19
  with the shortest predicted wall time (GitHub's free plan runs 20 jobs at once). Its JSON matrix is the matrix of the next job, the
  table goes to the job summary, the plan to the artifact `walkplan`. Every known check ID is in exactly one runner (`validate()`
  proves it before the plan is accepted); an ID that no group lists is planned as "other checks" with a default estimate and runs on
  the catch-all runner, which uses `--skip` of every other runner's IDs, so a new check is never left out.
  `python tools/phone-walk/ci_plan.py` prints the plan (`--n 12` forces the count) and, under it, the check IDs without a measured time.
  Before the plan the job runs `test_ci_plan.py`, the self-test of the plan, the merge and the accepted skips (standard library only).
- `phone walk · <runner>`: one job per runner of the plan, named by function. It loads the backend and ai-service x86 images from the
  build cache of the `image-build-x86` job (`XEXAM_WALK_BACKEND_IMAGE` / `XEXAM_WALK_AI_IMAGE`) and runs THREE `walk.py --full`
  processes at once, `--langs zh`, `en` and `ja`, each with its own stack (random container names, free ports), its own Vite build
  folder, Chrome profiles and `--out` folder, started 10 s apart; their lines are prefixed `[zh]` / `[en]` / `[ja]`. A runner's time is
  its longest language, not the sum. `ci_plan.py --merge DIR_ZH DIR_EN DIR_JA --out DIR` writes the one `report.json` (a process
  without a report is a failed entry). Artifacts: `walk-<slug>` (report + screenshots, 7 days) and `walkreport-<slug>--attempt-<n>` (report only; after a re-run of failed jobs the summary reads the newest attempt of each shard); the slug is an ASCII form of the runner name that the plan makes (artifact names may not contain `/ \ : < > | * ? "`). Checks that hard-code the language zh (`HARD_ZH` in `ci_plan.py`) run in the zh process only; the en and ja processes skip them, and the merge drops any repeat.
- `phone walk · summary` merges the reports into a table in the job summary and is the one status to look at; it expects as many
  reports as the plan has runners. It fails when a check ID of `checks*.py` left no entry in any report (a check that is no longer
  called must not pass unnoticed), and lists every skip with its reason. It also writes the artifact `walk-timings`: `ci_plan.py --update-from <folder with the walkreport-*
  folders> --plan plan.json --write ci-timings.json` turns the `ms` field of every entry into the new `ci-timings.json`.

Refreshing the timings: when the runners finish more than a few minutes apart (see the table in the job summary of the plan job
and the seconds of the summary job), download `walk-timings` from the latest dev run and copy it over `tools/phone-walk/ci-timings.json`
(it also sets `parallelFactor` to 1.0, because those numbers were measured with the three languages running at once). A new check
needs no entry: it is planned with `defaultCheckSeconds`. To give it a function, add its ID pattern to `FUNCTIONS` in `ci_plan.py`.
Splitting by theme assumes the check honours `--themes` (a check that ignores it would run in both halves, only costing time).

## Wide text

CI runs on Linux (Chrome, `fonts-noto-cjk`), where text is wider than with the Windows fonts (Segoe UI, Yu Gothic UI, Microsoft
YaHei UI), as on many Android phones; a row that fits on a Windows PC can then overflow. `--wide-text` (or
`XEXAM_WALK_WIDE_TEXT=1`) reproduces that on Windows: every new page gets a constructed stylesheet (`device.WIDE_TEXT_CSS`) that
replaces the three font stacks of `main.css` (`--en`, `--jp`, `--zh`) by the widest installed Windows faces: Verdana for Latin,
Yu Gothic (fixed-width kana) for Japanese, Microsoft YaHei for Chinese. It is an emulation only: it never changes the app, it
needs those fonts, and it is off by default.

How it was chosen: the first CI run measured the AI settings tab row (`div.seg.ais-tabs`, content width) on Linux at 400 px (390
en), 430 px (412 en) and 414 px (412 ja); with the default Windows stacks the same row is 358.4 / 388.4 / 377.1 px. Arial gives
373.9 px (too narrow), Verdana 398.4 / 428.4 px and Yu Gothic 414.6 px, each within 2 px of Linux. The Chinese stack has no
Linux measurement of its own (YaHei is chosen on the same reasoning); check any Chinese-only difference against the CI log.
Not every Linux difference is font width (hover behaviour of headless Chrome, rendering of emoji), so `--wide-text` reproduces the
width failures, not all of them.

## Timing

Every entry of `report.json` has `ms`, the wall time since the previous entry was recorded (the stack start is not in it; the
first entry includes its fixture setup), and `summary.seconds` is the wall time of the whole walk. The console lines are unchanged.

## What it needs

The same as `tools/screenshots` (see its README): Python 3.8+ with `openpyxl`, Node.js with `frontend/node_modules`,
Docker (or `--backend cargo`), Chrome / Chromium / Edge (`--chrome PATH`, or `XEXAM_CHROME` / `CHROME_PATH`).

## The stack

`walk.py` reuses `tools/screenshots`: `retake.DockerBackend` / `CargoBackend`, `seed.prepare`, `demo_banks`,
`browser.Chrome` / `CDP`. It builds the backend and ai-service images under unique tags (`xexam-walk-backend:<hex>`,
`xexam-walk-ai-service:<hex>`), starts them on a new network with new volumes, with `TZ=UTC`, ports published on
127.0.0.1, next to `tests/integration/ai_stub.py` (the made-up AI provider). The frontend is built with Vite and served by
`vite preview`, which does what Nginx's `auth_request` does for `/api/ai/`. The ports are free ports that are never one of
the owner's preview ports (5285, 5295, 8885, 8886, 8895, 8896, 9085, 8899). It removes only what it created (by name, no
prune), also on Ctrl+C; `stack.json` in the output folder lists every Docker name it created. It never connects to any other
instance.

Made-up users (one password for all of them, printed by `--keep`; a random password per `--lan` run):

| User | What it is |
|---|---|
| admin | administrator, AI+ always |
| lee | administrator with 60 study records |
| sam | user, may manage banks, AI+ |
| riley | user, no AI+ |
| alex | user, AI+ paused (greyed AI controls) |
| kim | user, disabled |
| jordan | user, locked by failed sign-ins |

Banks: General knowledge, Kitchen basics (from `tools/screenshots`) and "Long sample bank" (`seed_extra.py`: 51 invented
questions, one very long with an unbroken `https://www.example.com/...` address, a 5-item hotspot, "choose 2" questions).
The stub answers with self-made text.

## `--keep` and `--lan`

`--keep` starts and seeds the stack, prints its URL and the made-up accounts, runs no checks and waits. Stop it with Ctrl+C
or by creating a file named `STOP` in the output folder; both remove everything the stack created.

`--lan` (only with `--keep`) is for trying a build on a real phone over the home network:

- it prints a warning first: the stack is then reachable from every device on this network; only made-up data and the AI
  stub are in it; stop with Ctrl+C;
- only the web port (Vite preview) is published, on this computer's home-network address (10.x, 172.16-31.x or 192.168.x)
  instead of 127.0.0.1; the backend and ai-service ports stay on 127.0.0.1;
- the backend's Host / Origin guards (`XEXAM_ALLOWED_HOSTS`, `XEXAM_ALLOWED_ORIGINS`) list that one address and port, never
  `XEXAM_ALLOW_ANY_HOST`; without `--lan` they keep the localhost-only default;
- it prints the phone URL `http://<address>:<port>/`; Windows may show a firewall prompt the first time (allow it for the
  private network only);
- nothing real is ever loaded into it.

## The checks (`checks.py`, `checks.js`)

`checks.py` runs the checks of the spec (section 5.4) and writes `report.json` and one screenshot per entry into the output
folder (`<id>-<page>-<user>-<lang>-<theme>-<w>x<h>[-<state>].png`, metadata stripped). The in-page measurement code is
`checks.js` (`window.__walk.*`, loaded after every page load). Checks find elements only through the test hooks of spec 2.12 f.
The exit code is 1 when a P1 check failed; P2 parts (the bank-access row of W-US-1, the usage cards of W-AS-1, W-US-2, the short-page entry of W-SH-10) are reported
but never fail the run; a check that finds nothing to look at has
failed too: only the skips listed in `skips.py` (with the sizes and the reason) are reported as `skipped`.

| Group | Checks |
|---|---|
| Shared | W-SH-1 sideways scroll, W-SH-2 toast vs pinned bars and the screen, W-SH-3 hit areas, W-SH-4 insets, W-SH-5 nothing covers a control, W-SH-6 contrast (also the footer lines and the Saved text), W-SH-7 dialog action rows, W-SH-8 nothing in the AI+ panel or the AI summary window navigates (the Saved text and its tip), W-SH-9 no focus frame on titles focused by script, W-SH-10 the footer's GitHub line on every page (a short page's blank space under it is reported as P2), W-MN-1 menu |
| Practice / exam | W-QZ-1 first stem line, W-QZ-2 one-row bar, one-line button labels and fixed slots (Check answer and Next too), W-QZ-3 Next not covered, W-QZ-4 panel head position, W-QZ-5 question changes keep the panel and send no ask, W-QZ-6 greyed bar, W-QZ-7 landscape space, W-QZ-8 answer sheet (phones: a left drawer opened by the "1 / n" button), W-QZ-9 Check answer and Next are two buttons on every practice question (no Check answer in an exam) |
| Other pages | W-RS-1 / 2 result, W-RC-1 records, W-HM-1 Home, W-CH-1 / 2 / 3 AI Chat (W-CH-3 = the keyboard, CH-13), W-US-1 users, W-LG-1 log swipe, W-ST-1 Settings, W-AS-1 AI settings, W-AS-2 answer and memory length in characters, W-AS-3 the four category tabs, W-CH-4 memory length (n / 200), W-CH-5 touch swipes on the history list / conversation head move no frame (A-OWNER-76), W-US-2 #/users without permission (P2) |
| Caps | W-CAP-1 second ask (with `--slow`: the callout goes away after `retryAt`), W-CAP-2 AI Chat capped, W-CAP-3 stale block |

Run dimensions (spec 5.4): the default run is zh / light at the sizes a check names (default 393x852, 440x956, 852x393); the
text-fit checks (W-QZ-2, W-HM-1, W-CH-2, W-US-1, W-AS-1) run zh, en and ja; contrast runs light and dark; `--full` runs every
check on the whole matrix (360x740, 390x844, 412x915, 740x360, 844x390, 768x1024, 1280x800) x 3 languages x 2 themes;
`--widths` takes WxH or the names iphone16 (393x852), iphone16pro (402x874), iphone16plus (430x932), iphone16promax (440x956), each with an optional `-land` suffix that swaps width and height; `--langs`, `--widths`, `--themes`, `--pages` and `--only` narrow or override. The walk raises the administrator's AI request
caps while it runs (so the AI checks do not trip them by accident) and puts the defaults back at the end; W-CAP-* lower them
on purpose. W-CH-3 (CH-13) uses Chrome's emulation only (the simulated keyboard and the iOS layout maths); it never replaces
the check on a real iPhone.

How some checks measure (so a finding means what a thumb would meet):

- W-SH-1 counts a block as too wide only when one of its element boxes sticks out (the invisible `::after` tap margins of
  buttons at an edge do not count), and also flags a vertical scroller (a message list, a panel body, a menu) that can be
  scrolled sideways; tables inside a scroller scroll sideways on purpose.
- W-SH-3 / W-SH-5 first bring a control into the free area (below the top row, above the pinned bar or composer, and inside
  its own scroller such as the menu), as a user would by scrolling; `tap_sel` does the same before it taps.
- W-SH-2 shows the toast the way `toast()` does (the lift is measured again for its text) at the top, the middle and the
  end of the page (practice, Home for lee and alex, AI Chat): it must not touch the bar and must lie fully between the
  top row (`--top-h`) and the bottom safe area.
- W-QZ-1 measures from the top of the safe area (the emulated 47 px notch inset is screen the page cannot use).
- v2.9: `rc.guard` runs a case once more after a browser socket timeout (a busy CI machine); W-SH-8 checks the Saved tip by keyboard focus when the browser reports `(hover: hover)` false (headless Chrome on Linux without a pointing device), by a real mouse move otherwise.
- W-QZ-2 compares the slots' left edge, width and top inside the bar; the bar itself may sit higher up on a short page.
- W-QZ-4 also passes when the page cannot scroll the panel head that far up (a short page): the whole panel is then between
  the top row and the pinned bar.
- Since v2.7 the phone answer sheet is a left drawer (`#qz-rail`, opened by `#qz-pos`, closed by `.rail-close`, the backdrop, Escape or a tile tap); W-QZ-5, W-QZ-8 and W-AS-1v open and close it that way.

## Contract with `checks.py` (T1b)

`walk.py` calls `checks.run(walk)` when `checks.py` is next to it; the return value is the exit code (1 when a P1 check
failed). `walk` has: `args` (the parsed options: `full`, `pages`, `only`, `langs`, `widths`, `themes`, `slow`; `None` means
"use the run dimensions of the spec"), `stack` (`base`, `cookie(user)`, `session(user)` for API calls with `seed.Session`),
`out` (the output folder for `report.json` and the screenshots), `chrome`, `started`, `device(user, lang, theme, width,
height)` (a `device.Device`), `wants_page(page)` and `wants_check(id)`. Checks find elements only through the test hooks of
spec 2.12 f.

`device.Device` (`device.py`): `set_size`, `set_theme`, `set_reduced_motion`, `keyboard(True / False)`, `nav`, `js`,
`js_call`, `rect`, `tap`, `tap_sel`, `swipe`, `type`, `key`, `scroll`, `shot`, `net_clear` / `net_requests`, `close`.
`safe_area_supported` is False when this Chrome has no `Emulation.setSafeAreaInsetsOverride`; the checks that need the
insets are then reported as skipped.

## v1.1 checks

`checks.py` group `g_v11` (run them alone with `--only W-IM-1,W-IM-2,W-GB-1,W-BT-1,W-FP-1,W-UC-1,W-AS-1v,W-FT-1,W-SI-1,W-AB-1`):

| Check | What |
|---|---|
| W-IM-1 | Bank management (sam) at 360 / 390 / 412 / 768 / 1280: the AI import is its own card (not inside the Excel card) with a heading, a note naming the size and question limit, a drop zone; its button is the Excel button's twin (same size and left edge), 44 px high on phones, no sideways scroll; a user without AI+ (riley) sees no card |
| W-IM-2 | Bank management (sam) at 360 / 390 / 412: a made-up file with 130 numbered lines fails locally (no AI call); the failed import card has a close button in its top-right corner, 44 px on a phone, and tapping it removes the card |
| W-GB-1 | Home (sam): the AI generation button sits in the start panel header inside the screen, no sideways scroll |
| W-BT-1 | every AI+ badge (header, menu, Profile, User management, AI settings rows, Home) has a non-empty tip; the account button has no native `title` |
| W-FP-1 | AI settings > AI+ users: five checkboxes in two groups per row (AI hint and AI analysis are one box), each group on one row in zh / ja, or (v2.9, a font wider than the room) a tidy two-column grid, never a ragged wrap; administrators' boxes disabled; the free-mode switch on every row (v3.6) |
| W-UC-1 | AI settings > AI usage at 360 / 390 / 412: three charts with an `aria-label`, every bar labelled, the calls / tokens switch on both bar charts (the title follows, tokens are stacked), a tip on a tapped bar and 10 px beside the line (none 90 px away), the line 3 px, labels never overlap, they fit the card |
| W-AB-1 | one AI bank is generated (admin), practised and deleted again: the AI+题集 badge with its tip and caution line is on the question card and on the result |
| W-AS-1v | practice and exam at 360 / 390 / 768: no finish button in the answer sheet (closed or open drawer), the top row has "已答 x/n" and a 完成考试 (green) / 完成练习 (orange) button, left of the clock (44 px on touch, no overlap, inside the screen); at 1280 the rail keeps its button and the top row has neither; v3.9: while questions are open that button is an outline in its colour on the page's own ground, with everything answered it is full with white text |
| W-FT-1 | the footer has one blank text line between its divider and its text, and one between the text and the GitHub line |
| W-SI-1 | sign-in page: the language switch is about 16 px under the card; the GitHub line is at the screen bottom |

`panel_case` (W-QZ-3 / 4 / 5) now taps an option and then 核对答案 (v1.1: no question type is checked on pick). End-to-end AI
import / generation runs against the made-up provider in `tests/integration/stack_check.py` (section A6); the walk does not
upload files.

## v1.2 checks

Each group lives in its own file (`checks_v12_*.py`) and is registered at the end of `checks.py` (`GROUPS_V12_*`). The old
one-line token check W-TK-1 is gone; W-TK-2 replaces it.

| Check | What |
|---|---|
| W-QZ-81 | `checks_v12_quiz.py`: the finish pill in the top row of an exam / practice always shows its text (since v2.2 the short label on phones in every language: 完成 / Finish / 終了; the full one from 601 px; the v2.7 same-width ghost never shows), one line, "1 / n" of the answer-sheet button on one line, zh / en / ja at nine sizes |
| W-CH-82 | `checks_v12_ai.py`: AI Chat history and memory screens are fixed frames: every drag (up, down, sideways, diagonal) on the empty area under a short list, the rows, the GitHub line, the list head and the top bar is cancelled; a long list still scrolls |
| W-CH-83 | the AI Chat title row and the top bar never overlap or spill at text zoom 1 / 1.25 / 1.5 |
| W-CH-88 | with the keyboard open the messages do not move (open, typing, close; list at its end, middle and top), a send still ends at the bottom |
| W-TK-2 | `checks_v12_tokens.py`: the live token text of a running generation / import card is a grid of two aligned lines (calls + Input/output, Cache write/read), no wrap, no sideways scroll; the import card says Cancel import |
| W-UC-3 | `checks_v12_charts.py`: AI usage charts have no slanted label; By feature / By model are horizontal bars on a phone, By time has short horizontal dates, nothing outside the card |

## v1.3 checks

`checks_v13.py` (group `g_v13`, registered at the end of `checks.py`; run alone with `--only 'W-V13-*'`), zh / en / ja at
393x852, 360x740, 320x640 and 1280x800. Every case runs the shared measures (no sideways overflow, touch hit areas, nothing
covers a control) next to what the screen must show:

| Check | What |
|---|---|
| W-V13-CV | AI Chat: a message with 2 versions shows `‹ 2/2 ›`, the left arrow goes to 1/2 and back, a regenerate button is there |
| W-V13-ED | AI Chat: Edit on the last question opens the edit banner inside the screen, Cancel closes it |
| W-V13-MM | AI Chat, administrator in free mode: the model menu is one select inside the screen with groups, laid over the round brain button; the composer is one box (input above one bar: brain button left, Send right; empty box at most 120 px high at 393 px wide) |
| W-V13-AC | AI settings, Connections and models: status cards, connection cards, slot rows, switches card, the Add form |
| W-V13-AT | AI settings, the other four tabs open and nothing sticks out (the sort buttons of the long tables are not judged) |
| W-V13-US | User management: the sign-in info eye closed and open (the server value is shown), the last-active line on every row |
| W-V13-LG | Logs: the Activity tab (rows, an open row, the settings popover) and the Service tab |
| W-V13-SI | Sign-in page: "keep me signed in" checkbox and its hint under it |
| W-V13-RS | Result page: when saving the attempt fails, the retry-save banner and its button, >= 8 px above the score |

The stack's AI is set up the v1.3 way by `tools/screenshots/seed.py`: a connection with the made-up provider and key, a second
connection that reuses its key, the default model picked and AI+ switched on.

## v2.2 checks

`checks_v22.py` (group `g_v22`, registered at the end of `checks.py`; run alone with `--only 'W-V22-*'`), zh / en / ja at
393x852, 360x740, 320x640 and 1280x800. Every case saves screenshots (`<id>-<page>-<user>-<lang>-<theme>-<w>x<h>-<state>.png`)
into the output folder, passed or not. W-V22-GJ makes two AI jobs first when the stack has none.

| Check | What |
|---|---|
| W-V22-AB | Phone top bar (admin, sam, alex, riley): the account button shows the person icon, the compact AI+ badge and the short admin tag with no overlap (inside the button, clear of the menu / theme buttons), the user name hidden, 44 px high; a tap shows the name tip (inside the screen, names the user, opens no menu), a tap elsewhere and Esc close it, the menu button opens the menu; at 1280 the name is shown and the button opens the menu |
| W-V22-QT | Quiz top row, practice and exam: the theme toggle is in the right group, 44 px on phones, nothing in the row overlaps or leaves the screen (position, count, finish, timer, toggle, exit), a tap switches dark / light (page colour and label change), a second tap restores it |
| W-V22-CS | AI Chat (administrator, free mode): the strength button is on the same row right of the brain button, no overlap with the brain button or Send, nothing overflows the composer bar / box; its menu opens with Default first, one item checked, items inside the menu and the screen, Esc closes it |
| W-V22-MS | AI settings, model rows: every strength dropdown has Default (empty value) first, its text says in brackets that no parameter is sent, fits the row and the screen |
| W-V22-GJ | AI settings > AI bank tab: the jobs list is a paged table (search, sort, pager when more than 10 jobs), cards on phones, no sideways overflow; the details toggle opens the details (several fields, inside the screen) and closes them again |
| W-V22-FT | Footer disclaimer on Home and Settings: centered (equal gaps) when it fits on one line; when it wraps it is not wider than the page and reads left to right; the shutdown button, when shown, is centered |

## v2.3 checks

`checks_v23.py` (group `g_v23`, registered at the end of `checks.py`; run alone with `--only 'W-V23-*'`), zh / en / ja. AI Chat is
laid out like a chat app: `#/ai` always opens a new chat, the history is a drawer behind the menu button (`#ai-drawer-btn`) on
phones (< 720 px) and an always-visible sidebar (`aside.ai-list`) on tablets / desktops. Screenshots are saved as in v2.2.

| Check | What |
|---|---|
| W-V23-EN | `#/ai` opens a new chat at 393 / 360 / 320 px, 768 and 1280: address `#/ai/new`, greeting and composer on screen, no history list on a phone (menu button shown), the sidebar on a tablet / desktop (no menu button) |
| W-V23-DR | Phone drawer: the menu button opens it, width about min(320, 82 %), inside the screen, nearly full height, dialog semantics (`role`, `aria-modal`, label), focus on the drawer itself (not the search box), a backdrop and a free strip beside it; a backdrop tap, Esc and the back button each close it (back stays on AI Chat), the focus returns to the menu button |
| W-V23-SE | The search box (`#ai-search`) filters the rows live and case-insensitively, a made-up word leaves no row, clearing restores every row (393 and 1280) |
| W-V23-MEM | The memory row (`#ai-mem-open`) opens the memories view (the phone drawer closes), the back-to-chat control is 44 px high and inside the screen and returns to the conversation |
| W-V23-HD | Phone chat header row (new chat and an open chat; the administrator in free mode too): menu button, title, free-mode tag, new-chat and more buttons (`#ai-chat-more`, only for an existing chat) without overlap or overflow at 320 px, 44 px targets, row at most 44 px high |
| W-V23-SB | Tablet 768 / desktop 1280: the sidebar is visible and inside the screen (240 / 272 px), no menu button, search box, new chat button, memory row, rows with group headings and a row menu button (`#ai-cmenu-<id>`) each |
| W-V23-DL | Delete from the phone drawer: the confirm dialog keeps Tab and Esc (the drawer does not take them); deleting the open chat or all chats ends on a clean new chat whose address stays `#/ai/new` after the drawer closes and after a reload, never an error; the red items have no shadow |
| W-V23-GONE | A chat id that no longer exists opens a real new-chat draft (`#/ai/new`) without an error, also after opening and closing the drawer |
| W-V23-RO | A paused (read-only) user: the latest chat opens, no new-chat button in the header, the paused line is shown, no greeting |
| W-V23-FW | Closing the drawer leaves no dead forward entry (Forward twice, then Back, leaves AI Chat) |
| W-V23-KB | The drawer's bottom follows the keyboard height (`--kb`) |
| W-V23-LS | Phones turned sideways (568x320, 667x375, also run by `--full`): the whole drawer scrolls as one, Delete all and the GitHub line are reachable; taller phones (`--full`): the list body is the one scroller of the fixed drawer and reaches the same foot |
| W-V23-LT | "Jump to latest" scrolls to the end and the focus goes to the message list, never to the input |
| W-V23-CTR | An empty new chat: greeting, composer and reply-language hint are one group centred in the visible area under the chat head (composer centre in the middle third, greeting above, hint below, no line above the composer, same background as the conversation), above an emulated keyboard (`--vvh` / `--kb`); an open chat with messages has the composer at the bottom |
| W-V23-CMP | Composer growth: empty = one compact pill row (input and send on one line, fully rounded); a long line = expanded layout (input at the full width above the controls row, radius 16-32 px, focus kept); many lines grow it up to 8 lines / 40 % of the visible height, then it scrolls inside; clearing returns to the compact row; v3.8: a new chat opens with the cursor in the box where there is a mouse, never on a touch screen (393, 320, 1280) |
| W-V23-NT | The administrator notice is under the composer on one line at 375 / 393 / 430 px (v2.9: the text shrinks, measured, down to 11 px before it would wrap), and not in the drawer; over 900 px (`--full`) it is the one line under the page title instead, never shown twice |

W-V22-AB also checks the top bar's brand: the word Xexam without the logo icon on phones, with it on wider screens.

Older checks that assumed the list-first phone flow or the Chats / Memory tabs now open the drawer first (`open_sidebar`) and use
the memory row (`open_memories`), both in `checks.py`: W-CH-2 (phone header row instead of the title row), W-CH-4, W-CH-5,
W-CH-82 and W-CH-83.

## v2.6 checks (`checks_v26.py`)

`checks_v26.py` (group `g_v26`, registered at the end of `checks.py`; run alone with `--only 'W-V26-*'`), zh / en / ja, light and
dark, 320 / 375 / 430 px plus 1280. Since v2.6 every made-up user signs in with an e-mail (`seed.LOGINS`, e.g. `sam@example.com`)
and has a display name (`seed.NAMES`); the checks keep the short handles (`sam`, `lee`, ...) and `seed.Session.sign_in` passes
the first-sign-in gate (new password + name, or name only). The hand-written look is the default (`html[data-hand]`); since v3.9 it is
a setting of the account (see "Hand-written look" under v3.9). Home has this order: greeting with the study days (v3.9), resume card, the
Exam & practice hero, the page tiles, the leaderboard as a line chart (`.dash-rank`), the most-missed parabola board (`.dash-wrong`) and
the AI assessment card (`.dash-ai`), folded on every visit and last. `lee` has wrong answers on at least five questions, so the
most-missed board has five points; the
card check makes one assessment of `lee` through the made-up provider on first use.

| Check | What |
|---|---|
| W-V26-RANK | Leaderboard line chart (lee): every point (`.dash-rank .dash-pt`) a button >= 44 x 44 px, inside the width, no overlap, an aria-label each, place 1 highest, every SVG text inside the board; before a tap the box says the viewer's own place and how far the next one is (v3.9, compared with `GET /api/dashboard`), a tap shows the line of a point (`.dash-rank-pick`, no `@`) and presses one point, a second tap brings the own lines back |
| W-V26-POD | Most-missed parabola board (lee): five points >= 44 x 44 px, no overlap, nothing cut or outside the width, SVG texts inside the board; v3.9: the question of place 1 and its correct answer stand under the board from the start (`aria-live` polite) with nothing pressed; a tap on place 2 shows that one, a second tap goes back to place 1; on a desktop Escape does |
| W-V26-CAP | AI assessment card (lee): last block of the page (the small drawing under it takes no room), folded on arrival (`aria-expanded` false, body hidden), toggle >= 44 px high and inside the card, title and AI+ badge apart; opened by a tap: whole text, no model name, action button >= 44 px high and inside the card (disabled with a reason line when today's is used); folded again after leaving Home and coming back; a user without AI+ and without a saved text (riley) has no card |
| W-V26-TL | Tiles (lee, sam, riley and a made-up user with five): from 700 px wide one row; under that 6 tiles are two rows of three, 5 tiles three and under them two low wide keys (settings, profile), 4 tiles 2 x 2 up to 480 px and one row wider; every row reaches from edge to edge; order records, wrong answers, AI Chat, banks, settings, profile; each >= 88 px high (the low keys >= 56), `data-n` matches the count; the hand-written look is on and the Aa switch visible |
| W-V26-PRF | Profile page (sam): account / username / password sections, every control >= 44 px on a phone, nothing outside the width, the login line is an e-mail, the password row opens three fields in place; Settings has no account section; the menu user row is a >= 44 px link to `#/profile` and opens it |
| W-V26-CTR | 1280 / 1440 px: Settings, Profile, Users, AI settings and About are centred (left and right space equal within 2 px) |
| W-V26-LOG | System log (admin): a pager shows on one of the two tabs, inside the width, controls >= 44 px on a phone, no overlap, no sideways scroll |
| W-V26-NAME | First sign-in (page `signin`): a new user sees the new-password page with the username field above the password fields; a user who only lacks a username sees the name-only page (one field, Save, Sign out); targets >= 44 px on a phone, nothing sticks out, a 21-character name and a name with `@` show an inline error. The name-only part clears the user's name in `xexam.db` with `--backend cargo`; with Docker a script in the page changes the answer of `GET /api/auth/state` instead |

`W-V25-AI` (the amber AI button and its dialog) was retired in v2.6; the AI card is checked by `W-V26-CAP`. The page list of `walk.py`
(`--pages`) has a new entry `profile`.


## v2.7 checks (`checks_v27.py`)

`checks_v27.py` (group `g_v27`, registered at the end of `checks.py`; run alone with `--only 'W-V27-*'`), zh / en / ja, light and
dark. It uses the users the walk already seeds: `rc.paging_users()` (12 made-up AI+ users) gives User management a second page and
`lee` (60 records) gives Study records one. No extra seed data was needed (`seed_extra.py` is unchanged).

| Check | What |
|---|---|
| W-V27-QD | Phone answer sheet drawer (sam, practice, 51 questions) at 320 / 360 / 375 / 393 / 430 px: closed = `#qz-pos` button with `aria-expanded` false, drawer hidden and off screen, top row without overlap or sideways scroll; open = flush left and fully on screen, dialog role, backdrop over the whole page, page locked, close button >= 44 px, tiles <= 44 px, the tile list scrolls inside the drawer; closes by backdrop, close button and Escape; a tile tap closes it and goes to that question. At 1280 px the sheet stays a static side rail (no dialog role, no backdrop, no `#qz-pos`). On 320 / 393 px (light) the drawer's history entry is tested too: Back closes it and stays on the quiz, one more Back leaves the quiz in one step (also after a close by button, backdrop or tile), Forward over the entry a close left behind does not reopen it |
| W-V27-QT | Quiz top row, exam (riley) and practice (sam), 320 / 360 / 393 / 430 px, light and dark: a screenshot is kept for every case; phones (360 px and up, also sideways): the answer-sheet button and the two-line count are visible inside the width and sit at the same x (+-1 px) in the exam and the practice; en / ja at 360 px may drop the count, but in both modes alike; tablet (601-880 px): no sheet button, the one-line count sentence shows; desktop: no sheet button |
| W-V27-PG | Shared pager in User management (`#us-*`, admin) and Study records (`#rec-*`, lee) at 320 / 390 / 1280 px: drawn with "Page 1 / n", inside the width, no overlap, no sideways scroll, buttons >= 44 px on phones, page size 5 / 10 (users) and 10 / 20 (records), page 2 marks itself and changes the rows |
| W-V27-UR | The administrator's read-only view (admin, 375 and 1280 px): the book icon `#us-records-<id>` of lee (found on any list page) opens `#/users/<id>/records`: note + back link, no delete / delete-all / AI summary; a record opens read-only (no retry / retake / delete / AI buttons); Back returns to the same list page, and the list's back link returns to User management on the same page |

The walk itself was not run for these checks in the build step; the stack run belongs to the release gate.


## v3.0 checks (`checks_v30_fx.py`)

`checks_v30_fx.py` (group `g_v30_fx`, registered at the end of `checks.py` as `GROUPS_V30`; run alone with `--only 'W-FX-*'`), zh / en / ja,
light and dark. The practice answer effects (confetti for a right answer, two claw marks for a wrong one) are an overlay with the
class `fx-layer` appended to `body`. The walk's devices save `answerFx = false` (`device.save_settings`) so that the effects never
disturb the other checks; only the W-FX checks turn them on and each puts the walk default back when it is done.

| Check | What |
|---|---|
| W-FX-1 | Settings (sam): the "Answer effects" switch sits next to the auto-advance switch, is ON after a settings reset (server `answerFx` true, the `/api/settings` keys end with `questionLang`, `answerFx`), shows its hint, is >= 44 px high on phones, fits the width, and a tap turns it off and on again (the server value follows) |
| W-FX-2 | Practice (sam), switch on: checking a right answer creates a fixed, `pointer-events: none` layer with a canvas that does not block the next tap and is gone within about 8 s; a wrong answer creates the claw overlay (a wiped canvas); a tap on Next during the effect still advances and ends it; v3.9: claw marks that are left alone are gone within 2.6 s (they lie on the explanation) |
| W-FX-3 | Practice, switch off: neither a right nor a wrong answer creates an overlay |
| W-FX-4 | Practice with `prefers-reduced-motion` emulated: no overlay for either verdict |

## v3.1 checks (`checks_v31_categories.py`, `checks_v31_push.py`)

Two groups, registered at the end of `checks.py` (`GROUPS_V31_CAT`, `GROUPS_V31_PUSH`); run alone with `--only 'W-V31-*'`. Made-up data
only. `seed.prepare` (`tools/screenshots/seed.py`, also used by the walk) creates the categories `Science` (holding `General
knowledge`) and `Everyday life` (holding `Kitchen basics`) through `POST /api/banks/categories` and `POST /api/banks/category`;
`seed_extra.extra` asks `seed.categorize` again (idempotent) and leaves the 51-question `Long sample bank` uncategorised. alex (granted
`General knowledge` only) sees only `Science`; riley sees every category.

Every `seed.Session` sends a stable device cookie (`xexam_did`, derived from the login) and a plain desktop User-Agent, so the many
sign-ins of one made-up user land on one device row; `sign_in(..., device='tag')` gives a user a second device (a second browser).
`device.py` sets `localStorage['xexam.guide.v1'] = '{"dismissed":true}'` (the form the app reads; W-V38-HOME checks that it works) once per browser before its first page (a script that runs on a new
document, guarded by a `sessionStorage` marker), so the phone guide card never covers another check; only the W-V31-GD / IN checks
clear the key and each puts it back. Headless Chromium cannot grant notifications, so the step 2 -> 3 move of the guide and the
insecure / unsupported branches are covered by `frontend/src/domain/push-env.test.ts`, not by the walk (the walk runs on 127.0.0.1, a
secure context). The user agent of a device follows its size (`device.py`): under 400 px wide an iPhone, from 400 px an Android phone,
a large screen a desktop browser, so the three platforms of the guide are all reachable.

| Check | What |
|---|---|
| W-V31-CAT-1 | Banks (admin): `.bk-cat` sections in category order with `.bk-cathead` names, the "Uncategorised" group last; every `.bk-bank` keeps `.bk-bankhead` / `.bk-bankname` / `.bk-box` / `.bk-bankacts`; folding hides the group's cards and unfolding shows them; no sideways scroll; fold buttons >= 44 px on phones |
| W-V31-CAT-2 | Banks (admin): `#bk-catmanage` opens the manager; create the made-up category `Walk test`, rename it, move it up, delete it (the manager's buttons are found by their mini icon, the server confirms every step); controls >= 44 px on phones; the dialog fits the width. The seed is restored even when a step fails |
| W-V31-CAT-3 | Banks (admin): select two banks, `#bk-movecat`, pick `Science`: both cards appear under Science; moved back through the API at the end |
| W-V31-CAT-4 | Banks (sam, bank manager): no `#bk-catmanage`, no `#bk-movecat`; the categories are still shown |
| W-V31-CAT-5 | Exam & practice (lee, alex): `.home-cat` groups; `.home-catbox` ticks and clears every sheet of its banks, shows the indeterminate state for a partial selection; folding; alex sees only `Science` and no "Uncategorised" group |
| W-V31-CAT-6 | Users (admin): the bank dialog shows `.us-cat-row` rows after `.us-later-row`; a category tick ticks its banks; Cancel leaves the user (riley) unchanged |
| W-V31-CAT-7 | Study records (lee): the bank filter has `<optgroup>`s named after the categories |
| W-V31-NT-1 | Settings (sam): `#set-notify` comes after the answering section; the account switch `#set-push` is ON, >= 44 px high on phones, toggles off and on (the server follows); `.set-dev-state` shows a state text |
| W-V31-NT-2 | Settings (sam), permission "default": desktop and Android: Enable visible and enabled, Test hidden; iPhone (browser): Enable disabled with `aria-describedby="set-dev-state"`, Test hidden; with the account switch off Enable is disabled (not hidden) and, on desktop and Android, the state text changes (on an iPhone the install state keeps the first place) |
| W-V31-IN-1 | Settings (sam): `#set-install` on phone sizes (the iOS text names Share and Apple's own "Add to Home Screen" label in each language; the Android text is the manual one) and absent on a desktop; "Show the setup guide" opens Home with `#gd-card` |
| W-V31-GD-1 | Home (sam), key cleared: `#gd-card` on phone sizes only; iPhone: 3 steps with 3 drawings; Android: the manual step with Skip; desktop: never |
| W-V31-GD-2 | Home (sam): `.gd-close` is >= 44 x 44, clear of the title, closes the card for good (also after a reload); no sideways scroll at 320 px |
| W-V31-DV-1 | Settings (sam): `#set-devices` lists the current device first with the "This device" tag and without a sign-out button; IP lines only while the sign-in info eye is open; "Sign out all other devices" appears while a second device (a second sign-in with another device cookie) exists and signs it out |
| W-V31-DV-2 | Users (admin): `#us-devices-<id>` inside the row's `.us-icons`, >= 44 px on phones, opens the device dialog with no notification control; one device of riley's second session is signed out; the per-user facts lines are still there |
| W-V31-TZ-1 | Profile (sam): `#pf-tz` starts with Automatic and contains `UTC`; choosing `UTC` saves `UTC`, choosing Automatic saves `auto` |
| W-V31-SW-1 | Home (sam, desktop): `link[rel=manifest]` with `crossorigin="use-credentials"`; the service worker registers with scope `/`; `/manifest.webmanifest` parses and lists the four icons |

The CI plan puts `W-V31-CAT-*` into "banks and AI import", `W-V31-GD-*` into "home dashboard", `W-V31-DV-2` into "users, logs and
records" and `W-V31-NT-*`, `W-V31-IN-*`, `W-V31-DV-1`, `W-V31-TZ-*`, `W-V31-SW-*` into "sign-in, profile and settings"; hand estimates of 45 s per id
and language stood in `ci-timings.json` until a CI run had measured them (`ci_plan.py --update-from`).

## v3.3 checks (`checks_v33.py`)

One group, registered at the end of `checks.py` (`GROUPS_V33`); run alone with `--only 'W-V33-*'`. The CI plan gives it its own
runner, **nav-installed** (`FUNCTIONS` in `ci_plan.py`; setup estimate in `ci-timings.json`). Made-up data only.

The walk cannot see a real installed app, so `Device.set_nav_mode(mode)` (`device.py`) tells the page which platform it runs on:
`ios`, `android`, `desktop`, `desktop-mac` or `tab` (`None` clears it). It adds a script that sets the walk-only global
`__XEXAM_NAV_FORCE__` before the page script runs (`desktop-mac` sets `desktop`), switches the user agent and `navigator.platform`
to the platform (the Mac agent needs `MacIntel` for Cmd+[) and reloads; touch and the viewport stay as the size gives them.
`frontend/src/utils/app-mode.ts` reads the global once at boot and sets `html[data-nav-mode]` (`app-ios`, `app-android`,
`app-desktop` or `tab`) and `html.installed`; a forced `android` still needs `CloseWatcher`. The app also exposes `html[data-back-depth]`
(Android back depth), `html[data-edge-guard]` (iOS edge guard on) and `html[data-hist]` (history length at boot), which
`Device.nav_probe()` reads together with the DevTools navigation history. Back is Esc (an Android close request), Alt+Left /
Meta+[ / the mouse's back button (`Device.key_mod`, `Device.mouse_nav`; desktop) or a one-finger drag from the left edge
(`Device.drag_from`, `hold=True` keeps the finger down until `Device.release()`; iPhone).

| Check | What |
|---|---|
| W-V33-MODE | Records: `data-nav-mode` / `html.installed` are `app-ios`, `app-android` or `app-desktop` when forced, `tab` when not |
| W-V33-H1 | Records, per app mode (ios, android, desktop): a tour (records, a user's records, the viewer, ...) never changes the browser's history entry count, current index or `history.state`; the on-screen Back controls return to the parent |
| W-V33-SW | Records, iOS at 390, 320, 768 and 1024 px: an edge drag to 70 % on each of the seven drill-downs lands on the parent (same page, same scroll, no transform left), a 20 % drag springs back; during a page drag the parent's copy is underneath and the top bar stays where it is |
| W-V33-NS | Records, iOS: the same drag on every other screen (and with the menu or a delete dialog open, and from the right edge) moves nothing, not even while the finger is down |
| W-V33-TAP | Records, iOS: a tap into a record / Wrong answers and the on-screen Back slide like the swipe (layers come and go, nothing left behind); the memory view too; with reduced motion nothing slides |
| W-V33-AB | Records, Android: Esc order record -> list -> Home, the menu closes first, the quiz leaves to Exam & practice with the toast, a cold start on a user's record steps userRecord -> userRecords -> users -> Home |
| W-V33-DT | Records, desktop (Windows and Mac agent): Alt+Left / Meta+[ / mouse back = one level; Alt+Left in a text field does not navigate, key repeat is ignored, forward input and Esc on a bare page do nothing |
| W-V33-FT | Records, iOS and Android: a foreign history entry (`pushState`) does not change the route or the DOM after `history.back()` |
| W-V33-CSS | Quiz: installed = `overscroll-behavior: none`, buttons without callout / selection, question text selectable; browser tab = today's values |
| W-V33-BK | Records, iOS, every language, at 320, 390 and 844x390: the on-screen Back controls of the drill-downs are visible, at least 44 px high, inside the screen |
| W-V33-DLG | Records, iOS and Android: a notification tap (the worker's `xexam.open` message) with a dialog open closes it and opens the page |
| W-V33-ESC | AI settings, browser tab and desktop app, 390 px: Esc at the viewer's chat level goes back to the chat list, the sheet stays open |
| W-V33-SCR | Users, browser tab and iOS: back from a user's records restores the users list's scroll (users fetch delayed) and focuses that user's records icon; the viewer's list scroll survives a chat and back |
| W-V33-FOC | Records, browser tab and iOS: a drill-in focuses the page heading; Back (and the iOS swipe) focuses the record's row link, back from Wrong answers its button |
| W-V33-TB | Quiz, browser tab: back after Save and exit and back from a failed-save result never open the quiz again; the first Back after Save and exit and after a retake's result already leaves the page (no dead press); an open dialog does not survive a page change |
| W-V33-MEM | AI Chat, iOS phone: the memory view swipes back to the chat with the AI page's touch guard active |

The walk drives Chrome, not WebKit: how the swipe feels on a real iPhone, Reduce Motion, VoiceOver and the real Android back button
are device checks, not walk checks.

## v3.4 checks (`checks_v34_categories.py`, `checks_v34_strike.py`)

Two groups, registered at the end of `checks.py` (`GROUPS_V34_CAT`, `GROUPS_V34_ST`); run alone with `--only 'W-V34-*'`. Each case keeps its own
sizes under `--full` (`case_sizes`); `--widths` replaces them. Made-up data only. The CI plan puts `W-V34-CAT-*` into "banks and AI import" and
`W-V34-ST-*` into "quiz and answer sheet"; their timings are the default estimate until `ci_plan.py --update-from` writes real ones.

Category choice for new banks (`checks_v34_categories.py`). The browser-side upload sets the hidden `#bk-file` input through the DevTools
protocol (`DOM.setFileInputFiles`) with a made-up workbook copied to `Walk category sample.xlsx`; the category the walk creates is `Walk v34`;
`cleanup_v34` (in `finally`) restores the seed, deletes that category and the sample banks and cancels the staged import.

| Check | What |
|---|---|
| W-V34-CAT-1a | Banks (admin), 320 / 360 / 393 / 440 / 844x390 / desktop, light + dark, nothing written: after an upload `#bk-catpick` is above `.bk-acts`; options = categories in (sort, id) order + Uncategorised (default); `.catpick-new` is >= 44 px on phones, clear of the select, label not cut |
| W-V34-CAT-1b | Banks (admin): upload, pick `Science`, confirm: `#bk-done` names the category, the card ends the Science group, `GET /api/banks` agrees |
| W-V34-CAT-2 | Banks (admin): `.catpick-new` opens `dialog.catpick-dlg` (focus on the title on touch screens, `#catpick-name` on a desktop); empty name -> `banks.cat.nameBad`, `science` -> "already exists" (dialog stays), `Walk v34` -> created, chosen and `#bk-catpick` focused |
| W-V34-CAT-3 | Banks (sam, bank manager): no picker, no `categoryId` in the confirm body, the bank is uncategorised |
| W-V34-CAT-4 | Banks: AI import confirm dialog (made-up job via `FAKE_JS`): admin has `.gen-cfm .catpick-sel` between name box and buttons and the confirm body carries `categoryId` (844x390: `.acts` scrolls into view); sam has no picker and no `categoryId` |
| W-V34-CAT-5 | Exam & practice (admin): AI generation start dialog `#gen-cat`: one source category -> preselected + same-category hint; sources in two categories -> Uncategorised + mixed hint; only uncategorised -> no hint |
| W-V34-CAT-6 | Banks (admin): category manager `#bkc-bmove-<id>` moves `Long sample bank` to Science and back (list, page behind and focus follow); row without overlap, controls >= 44 px; 320x640 checks the row layout only |

Crossing out options (`checks_v34_strike.py`; exam cards are played by riley, practice cards by sam; every text assertion uses the run language's catalog string):

| Check | What |
|---|---|
| W-V34-ST-LAY | Quiz, 360x740 / 390x844 / 440x956 / 740x360 / 768x1024 / 1280x800, light + dark, exam and practice card: on every `.opts > .opt-row` the `span.strike-mark` "ab" is the last child of `.opt .t` (aria-hidden, nowrap, no pointer events, one box, inside the option border) and follows the last text character on its line, or starts the next line when the line was full (on the phone layout, where the text wraps under the floated letter bubble, such an "ab" is indented to the first line's text start: `.opt-row.ab-indent`); `button.strike-btn` is a sibling button with no background / border, >= 40x40, centred on the mark (+-2 px; when the page has to shift it off the bubble / inside the row, the mark centre stays 4 px inside), inside its row, off the bubble, and `elementFromPoint` at "ab" hits it; `.opt` spans the card content (+-2 px, no `.has-strike-col`), options do not overlap, text not clipped, no sideways scroll. Also with B struck, with option A grown in the page by made-up words until "ab" wraps (and restored), on the long made-up question (exam), and turned to 844x390 and back (390x844 exam) |
| W-V34-ST-TOG | Tap "ab" of B, in both looks: `aria-pressed`, fixed `quiz.strike` label, `.is-struck`, `--ink3` text colour, line-through, the border as on an open option (no dashed border), slashed bubble; "ab" `--print` when open (v3.9: `--ink3` in the hand-written look) and `--ink3` when struck, about 13 px, line-through about 1.5 px; second tap restores; desktop: hover keeps the border and `--ink3` |
| W-V34-ST-PICK | A tap on the option text or its blank area picks, a tap on "ab" only strikes; a key is never picked and struck at once (single and multi) |
| W-V34-ST-SAVE | Strikes are in the saved JSON, survive Save and exit + Continue and a reload, vanish with Submit; result page and a record have no "ab" / strike button |
| W-V34-ST-CHK | Practice (390x844, 844x390): strike B, pick A, check: no `.strike-mark` / `.strike-btn` / `.is-struck` left, answer colours, effect ran, the verdict in view, AI+ dock under the card, options keep the full card width (no `.has-strike-col`) |
| W-V34-ST-HS | A hotspot question has no `.strike-mark` / `.strike-btn` |
| W-V34-ST-HAND | Hand mode on / off with the top-bar `#hand-btn`: "ab" keeps the UI font (never the hand face, same family in both modes) and every row still lines up (the LAY row rules), the struck text keeps its font and the line |
| W-V34-ST-KEY | Desktop: Shift+B toggles the strike (`aria-pressed` follows), B picks, Shift+B on the picked B un-picks it, a repeated key is ignored, the tip of "ab" (keyboard focus) names Shift+B |
| W-V34-ST-A11Y | Label and `aria-pressed` per key, "ab" aria-hidden, nothing focusable inside `.opt`, struck option text includes `quiz.struck`, Tab order option -> strike -> option, keyboard focus ring drawn around "ab" only (none without focus, not on the 40 px box), forced colours: "ab" is LinkText and the struck state still shows, (desktop) after ArrowRight the focus is on the text of the next question and the next Tab is its first option (v3.8), a time-up session refuses a strike |

Test hooks of the v3.4 checks: `#bk-catpick` (the select), `#bk-catpick-new`, `.catpick`, `.catpick-sel`, `.catpick-new`, `.catpick-hint`,
`#bk-catpick-err`, `#gen-cat`, `dialog.catpick-dlg`, `#catpick-name`, `#bkc-bmove-<id>`, `.bkc-move`, `#bkc-toggle-<id|0>`, `.opt-row`,
`.strike-btn`, `.strike-mark`, `.is-struck`. Both groups run in CI (shards "banks and AI import" and "quiz and answer sheet").

## v3.5 checks (`checks_v35.py`)

One group, registered at the end of `checks.py` (`GROUPS_V35`); run alone with `--only 'W-V35-*'`. Each case keeps its own sizes under
`--full` (`cases`); `--widths` replaces them (not for ACT-1). Made-up data only. Their timings are the default estimate until `ci_plan.py --update-from` writes
real ones.

| Check | What |
|---|---|
| W-V35-REC-1 | Records (riley), 360x740 / 844x390 / 1280x800: the record of a submitted exam with 51 open questions (made through the API, deleted again; nothing answered, so no statistic changes): no sideways scroll, the summary beside the score and >= 150 px wide, `.rec-opennote` there |
| W-V35-GAP-1 | Admin, 360x740 / 393x852 / 844x390: >= 8 px under the head of Study records and under `.ais-svc-ok` in AI settings; >= 6 px left padding in `.pf-tz`, `.act-sel` and `#bkc-name`; `.dash-doodle` (the drawing on Home's big tile) not drawn or >= 50 px wide |
| W-V35-QZ-1 | Quiz (riley), a practice of 51 questions opened at question 45. 393x852: the closed drawer's `.rail-body` has `content-visibility: hidden`, on opening it shows at once and `.tile.cur` is inside it. 768x1024 / 1280x800: `.meter` and `#qz-rail` have the same right edge |
| W-V35-LAND-1 | Exam & practice, 844x390, why a start button is grey. Nothing ticked (both buttons): v3.9, somebody with a record (lee) sees "Same as last time" there, whole, beside the buttons, and `.home-scope` is for screen readers only; a made-up user without a record reads the reason beside the buttons. Two banks ticked (Start exam): `.home-scope` shows the whole reason, on its own line above the buttons, inside the bar and the screen |
| W-V35-ACT-1 | Banks (admin), 360x740, in English also 393x852 (fixed; `--widths` does not change them): the `.bk-act` buttons of every bank are on one row, inside the card, no label cut, no overlapping tap areas |
| W-V35-MISS-1 | Home (riley), 393x852 / 1440x900, Most missed. The boards are made once through the API (records deleted again, the statistics stay): five open questions in the biggest bank, a very long one first; two in the bank answered last, a minute later (up to a minute of waiting); none in the third. That last bank is on the board first. Choosing another one, with nothing pressed and with the very long question pressed: `scrollHeight`, `scrollY`, the card's box and every other block of the page stay the same, the focus is on `#dash-bank-btn` (v3.9: without a mouse a longer question makes the card longer; then its upper edge, `scrollY` and all above it stay, what lies under it moves down by exactly that, and it never gets shorter); `#dash-bank-menu` is inside the screen and lists the three banks (phones: rows >= 44 px, and with the menu scrolled off the screen the next tap is not lost). With a mouse the detail region is at most 320 px high. A question leaves after two right answers in a row, not after one |
| W-V35-SAVE-1 | Quiz (riley), 393x852 / 844x390 / 1280x800, exam and practice of 2 open questions, `POST /api/attempt` held back in the page: every visible finish button (`q-submit`, `q-next`, `rail-submit`) keeps its box to 0.5 px, is grey and `aria-busy`, and `.saving-l` reads `quiz.saving` / `quiz.savingShort` inside it; a tapped answer changes nothing and the toast says `common.saving`; the result page follows; the record is deleted again (the practice's two open questions stay in riley's statistics as wrong) |

## v3.6 checks (`checks_v36.py`)

One group, registered at the end of `checks.py` (`GROUPS_V36`); run alone with `--only 'W-V36-*'`. Both run at 360x740 and 1280x800, the second also at 844x390
(`cases`; `--widths` replaces them). sam is given free mode through the administrator's API or page and is a normal user again at the end.

| Check | What |
|---|---|
| W-V36-FREE-1 | AI settings, AI+ users (admin): every row has the switch `#ais-free-<id>`, off for sam; one visible `.ais-free-note` with its full text; no box or label of a row overlaps another, the switch is not cut and lies inside its card, its tap area is >= 44 px high on a phone, it stands before the AI banks group, no sideways scroll. A tap saves (`freeMode` of `GET /api/ai/admin/users`, no other row changes), it is still on after a reload, a second tap switches it off |
| W-V36-FREE-2 | AI Chat (sam) with caps of one request, used up. Off: no `.ai-mode-tag`, no `.ai-model`, the cap note is there and Send is `aria-disabled`. On: one visible tag (at 844x390 the one in the conversation head), the model name over every answer (the one written before too) with the time, on one line, never the connection; no `#ai-model-btn`, no `#ai-effort-btn`, `#ai-model-pick` takes no room; no cap note, a message is answered; `calls.chatExempt` is there, `calls.blocked` too, and a hint is refused (429 `ai.callLimit`). Off again: tag and names gone, the cap note back. The page follows both changes with its normal status check (the check moves the page's clock on by a minute instead of waiting), without a reload and without `GET /api/bank` or `/api/records` |

## v3.7 checks (`checks_v37.py`)

The pictures of questions and explanations. One group, registered at the end of `checks.py` (`GROUPS_V37`), its own function "pictures" in
`ci_plan.py`; run alone with `--only 'W-FG-*'`. Each case keeps its own sizes under `--full` (`cases`; `--widths` replaces them).

`seed_pictures.py` draws the pictures (boxes joined by a line, no words; standard library only) and writes the workbooks: "Picture sample bank" with
30 questions (portrait, wide, 60 px small, transparent, a damaged file, twice as high as wide, two pictures in one cell, and 24 questions with one
picture each) and the file of the import preview. `python tools/phone-walk/seed_pictures.py <folder>` writes both to look at them. The group imports
the bank through the API, adds one user who sees only that bank, and deletes both at its end, so no other check meets a picture.

| Check | What |
|---|---|
| W-FG-1 | Practice (320x640 also dark, 393x852, 844x390, 768x1024, 1280x800), a record and the wrong-answer notebook (v3.9: an opened row shows the question's picture, "Show the answer" the explanation's): every picture is loaded, inside its card, centred, in proportion, as wide as the rules allow (card, 560 px, its own width, 70 % of the screen height but not below 320 px or the card), in the wanted language or the only one there is; "tap to enlarge" is one line; the question's picture stands under the text and above the options, the explanation's above the explanation text; two pictures of one cell are numbered; no sideways scroll |
| W-FG-2 | Practice, 393x852 / 844x390 / 1280x800, all picture requests held back: after a second the empty room says "loading" and a tap on it opens nothing; when the pictures arrive nothing moves (text, options, explanation, page height, scroll position), before and after Check answer; Check answer itself leaves the scroll position alone |
| W-FG-3 | 393x852. Exam: on no question an explanation picture on the page, and none asked for. Practice: none on the page before Check answer, there after it (asking early is allowed: it is the preload) |
| W-FG-4 | The full-screen viewer, 360x740 / 844x390 / 1280x800: three controls >= 44 px inside the safe area, plus / minus, a tap on the picture enlarges and goes back; X, Esc, Back and a tap beside it close it on the same question, scroll position and focus kept, no history entry left, and that tap does nothing on the page under it; Forward does not open it again; a page change with the viewer open stays on the new page. 393x852, an exam of 40 minutes with the page's clock moved on: the 30-minute notice comes again after the viewer is closed, and the time running out under the viewer ends on the result page |
| W-FG-5 | 320x640 / 844x390 / 1280x800, requests refused: after the second try a box of the same size with the description and "Load again", which loads it; a damaged file shows the box and the question can still be answered |
| W-FG-6 | Dark, 393x852 / 1280x800, colours read from a screenshot: a transparent picture stands on the light plate, equally light in the viewer, the card and the viewer around it are dark |
| W-FG-7 | A record with 30 questions with pictures, 393x852: at the top at most half of the pictures are asked for, after scrolling through the page all of them, every answer is 200. v3.9: the folded wrong-answer notebook asks for none, an opened row only for those of its question |
| W-FG-8 | Banks (admin), "Update" of the bank with a file that lost most pictures, 320x640 / 1280x800: the chip, the count per column, both headings with their rows ("not imported" and "please look"), the lost-pictures line; nothing cut, overlapping or sideways; nothing is written |

Not covered, to be tried on real phones: pinch on the small picture and in the viewer, the long press (save / copy), the back swipe of an iPhone in a tab.
The local stack has no Nginx, so the 429 limit of the picture route is checked by `tests/integration/nginx_check.py`.

## v3.8 checks (`checks_v38_lists.py`)

The first screen of Home, and review lists as long as those of people with real question banks. One group, registered at the end of
`checks.py` (`GROUPS_V38_LISTS`); run alone with `--only 'W-V38-HOME,W-V38-LONG'`. The group adds a user of its own (AI+ paused) and a bank of
300 sums through the API and deletes both at its end.

| Check | What |
|---|---|
| W-V38-HOME | Home, 393x852 (an iPhone in the browser): no phone guide (`#gd-card`), the start tile begins above 350 px, right under the greeting and the study days |
| W-V38-LONG | 393x852 and 1280x800, a record of 300 wrong answers and the wrong-question notebook (v3.9: a folding list): the list is drawn within `BUDGET_MS` (generous: it finds a list that has become many times slower); cards outside the screen are skipped by the browser (`content-visibility: auto`); a jump to card 150 from the question strip ends 12 px under the top bar; the theme button redraws the page and the card stays where it is (within 10 px), with the strip folded and open (the notebook: with its row folded and open, and an open row stays open); the tip of a greyed control in that card, opened with Tab, is beside its control and inside the window |

## v3.8 checks (`checks_v38_look.py`)

What a person sees first of v3.8. One group, registered at the end of `checks.py` (`GROUPS_V38_LOOK`); each check belongs to the function of its page
in `ci_plan.py`. Every case keeps its own sizes under `--full` (`cases`; `--widths` replaces them, minus the sizes a check is not made for).

| Check | What |
|---|---|
| W-V38-RES | Result (riley), 320x640 / 360x740 / 393x852: the main steps (`.res-main`; v3.9: the wrong ones again, another set) fill the lines above, the three `.res-act` below them are one row of equal keys, each with its name inside; the review filter is one line of whole names; `.rec-fab` comes after scrolling down and its question 9 is on the screen after a tap on 9 |
| W-V38-NEXT | Quiz (riley), a practice, 360x740 / 375x667 / 393x852 / 1366x768, four questions: before the check Check answer is the only main button, after it Next is, and Next is in the window. An option whose tags fit beside the last line of its text keeps its height to 1 px (without that room the tags go below), and no text moves; the verdict (`[data-focus="q-verdict"]`) stands above `.pfoot` |
| W-V38-RAIL | Quiz (riley), 1366x700, 51 questions: the answer sheet is not higher than the window; the tile of question 1, 47 and 48 is inside `.rail-body`; the filter "open" stays chosen after the arrow key |
| W-V38-GO | Exam & practice (lee), 360x740 / 393x852, v3.9: with nothing ticked the bar holds "Same as last time" and two grey buttons, no options. With a bank ticked Count, Shuffle and Time limit are one line, the bar at most 180 px plus the safe area; a tap on Time limit shows suggested minutes in `#home-limit-min` between a - and a + key, without the focus (no keyboard); the keys change them, typed minutes stay; no explanation opens; nothing cut, overlapping or outside the bar in any of these states |
| W-V38-CK | Exam & practice (lee), 393x852, light and dark: the drawn tick boxes: a dash on a bank (and category) with only some sheets ticked, a tick on a ticked sheet, an outline and no mark on an empty one |
| W-V38-UPD | Home and AI Chat (sam), 360x740 / 393x852 / 844x390 / 1280x800: the page is told that index.html names another script: one `.upd-bar` between the top bar and the page, nothing cut, the message box of AI Chat stays on the screen, both buttons >= 44 px on phones; closed it is gone |
| W-V38-BAR | Banks (admin), 320x640 / 360x740 / 393x852 / 844x390: no `.bk-selbar` with nothing ticked; with the last bank ticked it is whole at the bottom of the screen (one row at 844x390), every button >= 44 px and not covered, the ticked box above it; it stays at the top of the list too; Clear takes it away |
| W-V38-TOAST | Users (admin), 360x740 / 1280x800, one device of riley signed out in the device dialog: the message is drawn above the dialog, inside the screen, on a phone clear of the buttons; after its time the toast is back in the page |
| W-V38-TABS | AI settings (admin), 320x640 / 360x740 / 393x852 / 768x1024 / 1280x800: five tabs in one row, icon and label inside their button, nothing scrolled out of sight; up to 520 px a row that follows the default shows no greyed model field |
| W-V38-LOG | System log (admin), 393x852 / 1280x800, more than 20 entries: page 2 stays while the menu opens and closes; Enter on a filter, Refresh, Pause and the eye leaves the focus there; a number typed into `#act-days` and its focus survive a refresh of the list (12 s) |

## v3.8 checks (`checks_v38_sync.py`)

One unfinished exam / practice per account. Two browsers of one user, a phone (393x852) and a computer (1280x800), each signed in by itself with a
device cookie of its own. One group, registered at the end of `checks.py` (`GROUPS_V38`), its own function "one account, two devices" in
`ci_plan.py`; run alone with `--only 'W-V38-SY-*'`. The user is made for the group and deleted at its end; every case starts with nothing unfinished.
Nothing sleeps for a fixed time to let news arrive: the page is told that the network is back (`online`) until the expected thing is there; only W-V38-SY-2 waits
for the regular check (20 s). No case takes longer than about 30 s. The layout sizes are fixed (`--widths` replaces the phone's own size).

| Check | What |
|---|---|
| W-V38-SY-1 | What the phone started: the card on the computer's Home and on Exam & practice, its last line names the iPhone; Continue opens the same question with the same answers, the phone's open quiz is covered ("goes on on another device"); the computer never loads the page again |
| W-V38-SY-2 | The phone finishes an exam: within 26 s the card on the computer's Home is gone by itself, one record, listed on the computer |
| W-V38-SY-3 | The cover of the open quiz, "goes on elsewhere" (320x640, 393x852, 1280x800) and "finished" (844x390, 393x852): its words and buttons, all inside the card and the screen, buttons >= 44 px, nothing cut, the title has the focus, the quiz behind it is `inert`, its clock stands still. "Continue here" shows the newest answer and covers the other device; "See the result" opens the record |
| W-V38-SY-4 | Discard on the computer: the phone's open quiz says so (one button), no card and no copy left on either device or the server |
| W-V38-SY-5 | An answer given without a network arrives later: three answers of two devices together on the server and on both devices |
| W-V38-SY-6 | Finished without a network: the result page says it is not saved, no card, the result goes out by itself, the computer says "finished", one record |
| W-V38-SY-7 | A timed exam goes on on the phone, the time runs out on the computer (its clock is moved on, an answer waits, its question to the server is refused): the computer submits nothing and is covered, the phone keeps its time and finishes, one record |
| W-V38-SY-8 | Two windows of one browser: covered with the words for a window, "Continue here" works in both directions, the finish in one is told in the other |
| W-V38-SY-9 | Continue on the phone right after an answer on the computer: that answer arrives, the computer is covered, never the phone (up to 20 s) |
| W-V38-SY-10 | Two unfinished sessions: two cards on Exam & practice (360 px, 393 px, landscape) and Home (320 px, 393 px, landscape), nothing cut or sideways; a new practice names both and ends both |
| W-V38-SY-11 | Like 7, but nothing gets out of the computer until it has tried to save once: that save is not repeated, "Save again" leads back to Exam & practice, the phone finishes, one record |

`W-V38-SY-cover-*.png` in the output folder are the covers at every size, passed or not. Not covered, to be tried on real devices: a phone that is locked or
sleeps for long, a laptop with its lid closed, the installed app.

## v3.9 checks (`checks_v39.py`)

The two looks and the "Aa" key, the keys of the sign-in page, the study days, the folding notebook, the records by day. One group, registered at
the end of `checks.py` (`GROUPS_V39`); run alone with `--only 'W-V39-*'`; each check belongs to a function in `ci_plan.py`. Every case keeps its own
sizes under `--full` (`cases`; `--widths` replaces them, minus the sizes a check is not made for). Accounts that must have stored nothing, or that
nobody else uses, are made with `rc.made_user(name)` (login `walk-<name>@example.invalid`) and deleted at the end of the walk.

| Check | What |
|---|---|
| W-V39-AA | Sign-in page, Home, Exam & practice, a practice question (also checked), a result, Study records and the notebook, 360x740 / 390x844 / 844x390 / 1440x900, scrolled to the middle: Aa is pressed twice. The scroll position stays, the bar with the key stays, no block comes or goes, and no main block moves or changes its size by more than 2 px; a word or a key that is as wide as its text stays in its line and may give way by 30 px to the words beside it |
| W-V39-PLAIN | With Aa off, on eleven pages (riley, sam for AI Chat, nobody for the sign-in page), 390x844 / 1280x800: no `html[data-hand]` / `[data-ink]`, no drawing, no text in the hand-written face, no icon with the pencil filter; a browser that starts in this look fetches neither the file with the drawings nor a hand-written font |
| W-V39-BAR | Study records (sam), 1000x800 / 1100x800 / 1280x800 / 1440x900: the page links stand in one row, whole, over nothing else (under 1200 px Home may be left out: the logo leads there); one is marked as the current page; after a click on another that one is, and no link has moved; the bar stays at the top while the page scrolls, and `--top-h` is its height |
| W-V39-SI | Sign-in page, 320x640 / 360x740 / 390x844 / 1440x900, both looks: the card stands in the middle, with as much room above it as under the row of keys; Aa, light / dark and the three languages are one row, whole and named, 44 px to tap on a phone (a page longer than the screen is looked at from its end) |
| W-V39-KEYS | Sign-in page, 390x844, three new accounts, each signed in through the form of a new browser: Aa, light / dark and another language are pressed first. An account with settings of its own has those afterwards, on the page and on the server; one without any takes the three along; with every key pressed twice (nothing chosen) only the language of the page is stored |
| W-V39-DEV | Home, a phone (390x844) and a computer (1280x800) of one made-up account: Aa pressed on the phone is on the computer within 26 s (the regular check comes every 20 s), and pressed again too; the computer does not load the page again |
| W-V39-DAYS | Home (lee), 360x740 / 390x844 / 844x390 / 1440x900: the calendar of the hand-written look and the graph of the plain one stand in the same box above the big tile and have a name for screen readers; a tap on today says what `GET /api/records` says about today, a second tap takes it back (a mouse: the day under it); in the graph the arrow keys go through the days and say them (`aria-live`) |
| W-V39-MID | Home and Study records (lee), 390x844, left open while the day ends (the check moves the clock of the browser and `now` of `GET /api/auth/state` on by a day, then the page gets the focus): the calendar stands on the new day and says that nothing was done on it; the records of before stand under Yesterday; the page is not loaded again |
| W-V39-NB | Notebook (lee), 390x844 / 1280x800, keyboard only: Enter opens a row (the question and its choices, no answer), Tab goes to "Show the answer", Enter there brings the answer and keeps the focus in the row, Enter on the row folds it, Tab goes on to the next row |
| W-V39-DAY | Study records (lee), 320x640 / 390x844 / 1280x800, the dates in the answer of `GET /api/records` changed by the check: one group per day, the newest first, headed today, yesterday, a date, and a date with its year; the headings are seen over the cards and hidden in the wide table, where the date stands in the row; the accuracy is the largest figure of a record |

**Hand-written look.** Aa is a setting of the account (`handMode`), the same on every device. `Device.save_settings` stores `true` for every device it
starts, so a check begins in the default look whatever ran before it. A check about the plain look stores `{"handMode": false}` through
`POST /api/settings`, or presses `#hand-btn`, and puts it back at its end. Hooks that both looks have: `[data-focus="q-verdict"]` (`.pverdict`
or `.a-verdict`, plus `ok` / `ng`), `.days-box`, `#hand-btn`, `#theme-btn`.

**One face for W-V39-AA.** The hand-written face is made about as wide as the system faces that `main.css` names, so on a machine that has them the lines
wrap alike. Linux (CI) and `--wide-text` have a wider one, and an explanation or a question may wrap elsewhere on any machine. There the check
writes both looks in one face and leaves out the rules that only make some words of a language smaller (`html[data-ink]:lang(...)` with
nothing but font-size, line-height and spacing), so it compares the layout alone; its entries then say "(one face)". Run it once on
Windows or macOS without `--wide-text` after a change to the fonts or to those rules.
