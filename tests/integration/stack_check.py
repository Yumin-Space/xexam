# -*- coding: utf-8 -*-
"""End-to-end check of the whole stack (nginx + Rust backend + AI service + their SQLite volumes). Starts the stack with Docker
Compose, using only a temporary project name and temporary volumes throughout, and never touches the real xexam_* volumes.

Usage: python -I tests/integration/stack_check.py [port, default 18090]
Prerequisite: this machine can run docker compose build (builds the backend, AI service and nginx images).
XEXAM_STACK_COMPOSE may name another compose file of the same shape (for example a copy of docker/docker-compose.build.yml
with other image tags and container names, to run next to an installation that uses the usual ones). Containers are
always found through their compose service, never by name.

What is checked:
  1. The stack comes up and the three containers are healthy; the backend and ai-service (the AI service) publish no
     ports, so the host cannot reach them; ai-service runs as uid 10001 with a read-only root filesystem on the internal
     and egress networks, the backend on the internal network only
  2. Sign-in over plain HTTP (v0.6: default administrator, forced password change, no Secure cookie), then
     /api/info /api/bank /api/progress /api/imports through Nginx
  3. Upload a made-up six-column workbook (written by this script) → preview (bank unchanged) → confirm → question bank has 5
     questions; cancel / repeated confirm / wrong confirmation token; a workbook of the old 3-column layout is refused (v0.7)
  4. Submit results → study history; reset. An unfinished practice (v3.8): sent by one browser, continued by a second one of the
     same account, merged when both changed it, gone from both once it is submitted; a state of several hundred KB passes
  5. Over 20 MB: 413 at the Nginx layer (JSON); the Host / Origin guards still take effect after passing through Nginx;
     ai-service's heartbeat route of the backend is 404 from outside
  AI (v0.8), with tests/integration/ai_stub.py as a made-up provider on the internal network (alias ai-stub):
  A0. Before AI is set up: ai-service has reported to the backend (connected, AI+ service off), so AI+ is not available:
      /api/users says aiAvailable false, creating a user with the AI+ service and any change of a user's AI+ service
      are refused with 409 ai.serviceOff and change nothing
  A1. AI settings (v1.3): save a connection with a made-up key (the save lists the models first; only the key's hint comes
      back), enabling without a default model is refused, models listed, a model test, enable with the default model (at
      once AI+ is available: /api/auth/state of the administrator shows the connected ai-service with its version; a
      plain user's state has no aiService); a changed address that keeps the saved key asks for the host confirm
      (409 ai.keyReuseConfirm, also for a plain-http address) and changes nothing
  A2. Users: sam with the AI+ service chats (start, delta, done with tokens), kim without it is refused; a global
      feature switch (v1.3) stops sam (403 ai.featureOff) and leaves the administrator's features untouched; the reply
      language follows "lang" (ja: kana, zh-CN: Chinese, missing: English, fr: 400), also for a memory suggestion; free
      mode only for the administrator; user routes are scoped to the caller, the administrator's views are audited in
      the System log; a foreign Origin is refused by the auth step
  A3. Suspend / Resume of sam's AI+ function (403 ai.suspended, read access kept, aiSuspended in /api/users, still listed
      in AI settings, the System log names admin and user; administrators cannot be suspended); suspending during a
      slow answer ends it with ai.suspended within 3 s; switching the AI+ service off for sam during a slow answer ends
      it with ai.notAllowed within 5 s (keep-alive comments arrive while the provider is silent) and removes sam from
      AI settings while sam can still list and delete the chats; a suspension survives switching the service off and
      on; a deleted user's usage stays anonymised
  A6. AI banks (v1.1): per-user feature switches (six), generation from a bank (exactly 20, shared quota of 3), an AI bank is never a
      source, file import (a made-up .docx with questions, a .txt of study material, confirm counts, 20 MiB + 1 -> 413), the
      22 limits, usage and the job list. The made-up provider answers these by the first words of the system text
  A4. No response, no System log line and no container log contains the made-up key, the question or the answer
  6. Recreate from the same volumes after deleting the containers: data and AI settings are still there, AI+ becomes
     available again; docker stop duration of each service; when ai-service stops, the backend knows at once (its last
     report says stopping: aiAvailable false, aiService.stopped true, AI+ switches refused) and the app keeps working
     (AI routes answer JSON 502); after docker start AI+ is available again within 15 s
  7. Non-root, read-only root filesystem
  8. SQLite in WAL mode (v0.7): the startup log says so, GET /api/logs shows it through Nginx, reset-password works while the
     server runs, and after docker stop the -wal file in the volume is empty (checkpoint at shutdown)
  A5. Study answers (v0.9), with made-up banks that sam imports (written by this script): a hint and an explanation in a
      practice land in one chat of kind practice (title = the start minute); a hint that gives the answer away (a question
      with [leak]: single choice and hotspot) is withheld (ai.hintLeak, empty saved content); a hint with mode exam is
      refused; a running answer makes the next ask 409 ai.busy with running, Stop frees it; a saved practice record (key and
      start time) and its summary (sample counts, the cap of 70 of 75 wrong answers, noWrong, the chat staying after the
      record is deleted); result-page and record-detail asks land in the chat of their session (practice, exam, a record
      without a key gets its own chat titled with the record time); a foreign key, a record of the other kind, a user
      without the bank (lee) and a user without the AI+ feature (kim) are refused; the System log holds no question,
      hint or summary text and no session key
  9. Volumes (v0.8): the AI volume holds secret.key (mode 600, uid 10001) and xexam-ai.db; the main volume holds no AI
     secret and no AI table, and users has ai_enabled and uid; the ai_auth volume holds internal.token (mode 600)
  D. Database shape (v2.0, the last step): backend and ai-service are stopped and both volumes are read through a throw-away
     python container (immutable=1, read-only): main meta.schema 16, foreign_key_check empty, the foreign keys of the nine
     rebuilt tables, the v13 tables (all ON DELETE NO ACTION) and bank_figures and study_days (CASCADE) and of no other table, no stats / settings table, idx_users_uid /
     idx_users_display_name / idx_user_stats_question / idx_imports_bank and the indexes of schema 15 present; AI meta.schema 12, no secrets table, settings and limits hold none
     of the retired columns (settings columns exactly id, enabled, retention_days, updated_at, updated_by, features_off)
"""
import codecs
import http.client
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 18090
PROJECT = 'xexamcheck' + uuid.uuid4().hex[:6]
STUB = PROJECT + '-stubai'
WORK = tempfile.mkdtemp(prefix='xexam_stack_')
DEMO = os.path.join(WORK, 'garden.xlsx')
NL = '\n'
LEAKS_XLSX = os.path.join(WORK, 'leaks.xlsx')
CAP_XLSX = os.path.join(WORK, 'cap.xlsx')
THREE = os.path.join(WORK, 'three.xlsx')
MSG_OLD_LAYOUT = '只能导入六列格式（A–C 列：英文、中文、日文题目；D–F 列：英文、中文、日文答案）。这个文件是旧的三列或四列格式，请改成六列格式后再导入。'
COMPOSE = os.environ.get('XEXAM_STACK_COMPOSE') or os.path.join(ROOT, 'docker', 'docker-compose.build.yml')
# Made-up values of this check only: the provider key the stub accepts, the question and words of the stub's answer
DEMO_KEY = 'sk-demo-0000-1234'
QUESTION = 'How can I remember the names of garden herbs better?'
ANSWER_WORDS = 'spaced repetition'
# The backend's refusal of an AI+ feature switch while AI+ is not available (backend/src/api/response.rs)
MSG_AI_SERVICE_OFF = '请先在 AI 设置里开启 AI+ 功能。'
# The SSE error text of an answer stopped because an administrator paused the user's AI+ feature
MSG_AI_SUSPENDED = '管理员已暂停你的 AI+ 功能。'
# Key orders of the JSON answers checked here (contracts of v0.8)
USER_ROW_KEYS = ['id', 'username',
                 # v2.6: the display name (null until the user chose one), right after the login
                 'displayName', 'role', 'disabled', 'createdAt', 'lastLoginAt', 'mustChangePassword', 'records',
                 'banks', 'newBanks', 'canManageBanks',
                 # v1.6: the per-user bank download right, right after canManageBanks
                 'canDownloadBanks', 'ai', 'ownedBanks', 'lastActiveAt',
                 # v3.8: seen in the last five minutes
                 'online', 'lastLoginIp', 'lastLoginLocation',
                 # v1.4: the last activity's IP, place and user agent
                 'lastActiveIp', 'lastActiveLocation', 'lastActiveUa',
                 'lock', 'aiSuspended',
                 # v3.1: the number of signed-in devices (the device icon of User management)
                 'devices']
AI_SERVICE_KEYS = ['connected', 'stopped', 'lastSeen', 'version', 'enabled', 'link']
STATUS_KEYS = ['enabled', 'allowed', 'suspended', 'hasData', 'running', 'retentionDays', 'memoryLimit', 'memoryMaxTokens',
               'maxMessageChars', 'messageChars', 'memoryTokens', 'keyProblem', 'configured', 'freeMode']
START_KEYS = ['chatId', 'chatTitle', 'userMessageId', 'assistantMessageId', 'newChat', 'retry', 'free', 'chatKind']
# v1.3: the start frame of an AI Chat answer goes on with the branch fields
CHAT_START_KEYS = START_KEYS + ['mode', 'parentId', 'userParentId']
# v3.8: ends with the last message of the shown branch (a page sees that the chat went on elsewhere)
CHAT_KEYS = ['id', 'title', 'createdAt', 'updatedAt', 'messageCount', 'running', 'kind', 'recordId', 'leafId']
ADMIN_ROW_KEYS = ['id', 'username', 'role', 'ai', 'aiAllowed', 'disabled', 'exists', 'suspended', 'chats', 'messages',
                  'memories', 'lastUsedAt', 'tokensIn', 'tokensOut']
# v1.0: the rows of GET /api/ai/admin/users and /api/ai/admin/user end with the user's AI call counts (the Suspend /
# Resume answer's row does not carry them)
ADMIN_LIST_ROW_KEYS = ADMIN_ROW_KEYS + ['calls']
# v1.1: a status answer goes on with 'calls' (when the caps apply), 'why', and 'features' / 'gen' for AI+ users (v1.3:
# 'chatDefault' between them for administrators); an
# AdminUserRow with 'features' (FP-4) and 'freeMode' (v3.6: on every row), before 'calls'
def status_keys_ok(keys, calls):
    want = STATUS_KEYS + (['calls'] if calls else []) + ['why']
    return keys[:len(want)] == want and keys[len(want):] in ([], ['features', 'gen'], ['features', 'chatDefault', 'gen'])
def admin_row_keys_ok(u, calls):
    want = ADMIN_ROW_KEYS + ['features', 'freeMode'] + (['calls'] if calls else [])
    return list(u.keys()) == want
# v1.0: per-user caps on AI model calls (defaults 5 / 20 / 100). This check sends more calls per user than that, so the
# administrator raises them to the maximum right after enabling AI; the caps themselves are covered by ai-service's tests
CAPS_RELAXED = {'callsPerMinute': 100, 'callsPerHour': 2000, 'callsPerDay': 20000}
# v1.0 (FB-5 revised): the safety limits answer starts with these 10 keys in this order; the per-message number is no longer a
# setting (messageChars is fixed at 16000 characters and only shows in the status answer)
LIMIT_KEYS = ['perUserRunning', 'globalRunning', 'chatsPerUser', 'messagesPerChat', 'memoriesPerUser', 'memoryTokens',
              'callsPerMinute', 'callsPerHour', 'callsPerDay', 'replyMaxTokens',
              # v1.1: the seventeen AI bank limits (27 keys); lengths are in tokens (A-OWNER-43)
              'genPerDay', 'genAdminsExempt', 'genMinSource', 'genMinWrong', 'genBankSingle', 'genBankMulti', 'genWrongSingle',
              'genWrongMulti', 'genCallTokens', 'genMaxCalls', 'importMaxCalls', 'recognizeMaxCalls', 'genUnlimited',
              'importUnlimited', 'genRunning', 'importMaxMb', 'importMaxQuestions',
              # v1.3: six more (33 keys); memoriesPerUser 30, memoryTokens 200 and importMaxQuestions 100 are the new defaults
              'callsAdminsExempt', 'studyShare', 'studyShareDays', 'genMaxChunks', 'summaryMaxItems', 'dailyTokenBudget',
              # v1.9: three more (36 keys), appended at the end: the provider pacing of AI generation and import
              'paceOn', 'paceRpm', 'paceTpm',
              # v2.6: two more (38 keys): the study assessment per-day limit and the administrators' exemption
              'assessPerDay', 'assessAdminsExempt']
LIMIT_DEFAULTS = {'perUserRunning': 1, 'globalRunning': 16, 'chatsPerUser': 1000, 'messagesPerChat': 400, 'memoriesPerUser': 30,
                  'memoryTokens': 200, 'callsPerMinute': 5, 'callsPerHour': 20, 'callsPerDay': 100, 'replyMaxTokens': 3000,
                  'genPerDay': 3, 'genAdminsExempt': 1, 'genMinSource': 30, 'genMinWrong': 10, 'genBankSingle': 14, 'genBankMulti': 6,
                  'genWrongSingle': 14, 'genWrongMulti': 6, 'genCallTokens': 20000, 'genMaxCalls': 15, 'importMaxCalls': 25,
                  'recognizeMaxCalls': 20, 'genUnlimited': 1, 'importUnlimited': 1, 'genRunning': 2, 'importMaxMb': 20,
                  'importMaxQuestions': 100, 'callsAdminsExempt': 1, 'studyShare': 1, 'studyShareDays': 180, 'genMaxChunks': 8,
                  'summaryMaxItems': 40, 'dailyTokenBudget': 0, 'paceOn': 1, 'paceRpm': 13, 'paceTpm': 230000,
                  'assessPerDay': 3, 'assessAdminsExempt': 1}
# v1.9: right after the defaults are checked the pacing is switched off, so the end-to-end AI jobs below are not spread over
# minutes; from then on the stored limits equal the defaults except paceOn
LIMIT_NOW = dict(LIMIT_DEFAULTS, paceOn=0)

env = dict(os.environ, XEXAM_BIND='127.0.0.1:%d' % PORT, COMPOSE_PROJECT_NAME=PROJECT, MSYS_NO_PATHCONV='1')
for k in ('XEXAM_ALLOWED_HOSTS', 'XEXAM_ALLOWED_ORIGINS', 'XEXAM_ALLOW_ANY_HOST', 'XEXAM_INTERNAL_TOKEN', 'XEXAM_AI_SECRET_KEY'):
    env.pop(k, None)
results = []
failed = []
# The session cookie (v0.6), sent with every request once signed in
COOKIE = None
NEW_PASSWORD = 'stack-check-pass'
# Every response body of the run (A4: none may contain the made-up key)
BODIES = []


def dc(*a, check=True):
    r = subprocess.run(['docker', 'compose', '-f', COMPOSE, '-p', PROJECT, *a], capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=env)
    if check and r.returncode != 0:
        raise SystemExit('docker compose %s failed:\n%s' % (' '.join(a), (r.stdout + r.stderr)[-1500:]))
    return r


def docker(*a):
    return subprocess.run(['docker', *a], capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)


def cid(service):
    """The container of a compose service (also when it is stopped)."""
    out = dc('ps', '-a', '-q', service, check=False).stdout.split()
    return out[0] if out else ''


def cleanup():
    # The stub first: a container still attached to <project>_internal would keep compose down from removing the network
    docker('rm', '-f', STUB)
    dc('down', '-v', '--remove-orphans', check=False)
    shutil.rmtree(WORK, ignore_errors=True)


def xlsx(path, rows):
    """Writes a minimal one-sheet .xlsx: `rows` are lists of cell texts from column A on (inline strings)."""
    def esc(t):
        return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    cells = []
    for r, row in enumerate(rows, 1):
        cs = ''.join('<c r="%s%d" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (chr(65 + k), r, esc(t))
                     for k, t in enumerate(row))
        cells.append('<row r="%d">%s</row>' % (r, cs))
    ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    pkg = 'http://schemas.openxmlformats.org/package/2006/relationships'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml',
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                   '</Types>')
        z.writestr('_rels/.rels', '<Relationships xmlns="%s"><Relationship Id="rId1" Type="%s/officeDocument" Target="xl/workbook.xml"/></Relationships>' % (pkg, rel))
        z.writestr('xl/workbook.xml', '<workbook xmlns="%s" xmlns:r="%s"><sheets><sheet name="Garden" sheetId="1" r:id="rId1"/></sheets></workbook>' % (ns, rel))
        z.writestr('xl/_rels/workbook.xml.rels', '<Relationships xmlns="%s"><Relationship Id="rId1" Type="%s/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' % (pkg, rel))
        z.writestr('xl/worksheets/sheet1.xml', '<worksheet xmlns="%s"><sheetData>%s</sheetData></worksheet>' % (ns, ''.join(cells)))


def study_workbooks():
    """The made-up banks of the study checks (v0.9): three questions for the hint guard and the busy check, and 80 questions
    that all have the answer A (the cap of the summary)."""
    sp = '\u3000'   # ideographic space between a hotspot statement and its choices

    def single(tag, en, zh, ja, key, why):
        return [en, '【中文翻译】' + NL + zh, ja, '【Answer】' + key + NL + NL + '【Explanation】' + NL + why,
                '【答案】' + key + NL + NL + '【解析·怎么选】' + NL + '因为这样。', '【正解】' + key + NL + NL + '【解説】' + NL + 'そうだからです。']

    hot_en = ('HOTSPOT' + NL + 'LEAKCHECK two [leak] For each statement, select Yes if it is correct and No if it is not.' + NL + NL +
              '1. Bread is cut with a spoon.' + sp + 'Yes / No' + NL + NL + '2. Bread is cut with a bread knife.' + sp + 'Yes / No')
    hot_zh = ('热点题' + NL + '对下面每句话，正确选“是”，错误选“否”。' + NL + NL + '1. 用勺子切面包。' + sp + '是 / 否' + NL + NL +
              '2. 用面包刀切面包。' + sp + '是 / 否')
    hot_ja = ('ホットスポット' + NL + '次の文について、正しければ「はい」、間違っていれば「いいえ」を選択してください。' + NL + NL +
              '1. パンをスプーンで切る。' + sp + 'はい / いいえ' + NL + NL + '2. パンをパン切りナイフで切る。' + sp + 'はい / いいえ')
    xlsx(LEAKS_XLSX, [
        single('one', 'LEAKCHECK one [leak] Which tool is best for cutting bread?' + NL + NL + 'A. A spoon' + NL + NL + 'B. A bread knife' + NL + NL + 'C. A whisk',
               '哪种工具最适合切面包？' + NL + 'A. 勺子' + NL + 'B. 面包刀' + NL + 'C. 打蛋器',
               'パンを切るのに最も適した道具はどれですか。' + NL + NL + 'A. スプーン' + NL + NL + 'B. パン切りナイフ' + NL + NL + 'C. 泡立て器',
               'B', 'A bread knife has a serrated edge.'),
        [hot_en, '【中文翻译】' + NL + hot_zh, hot_ja, '【Answer】1 No; 2 Yes' + NL + NL + '【Explanation】' + NL + 'A spoon does not cut bread.',
         '【答案】1 否；2 是' + NL + NL + '【解析·怎么选】' + NL + '勺子切不了面包。', '【正解】1 いいえ；2 はい' + NL + NL + '【解説】' + NL + 'スプーンではパンは切れません。'],
        single('slow', 'LEAKCHECK slow [slow] Which season comes after spring?' + NL + NL + 'A. Winter' + NL + NL + 'B. Summer' + NL + NL + 'C. Spring',
               '春天之后是哪个季节？' + NL + 'A. 冬' + NL + 'B. 夏' + NL + 'C. 春',
               '春の次に来る季節はどれですか。' + NL + NL + 'A. 冬' + NL + NL + 'B. 夏' + NL + NL + 'C. 春',
               'B', 'Summer follows spring.'),
    ])
    xlsx(CAP_XLSX, [single(str(i), 'Capcheck question %d. Which letter comes first in the alphabet?' % i + NL + NL + 'A. A' + NL + NL + 'B. B' + NL + NL + 'C. C',
                           '第 %d 题。哪个字母在字母表里排第一？' % i + NL + 'A. A' + NL + 'B. B' + NL + 'C. C',
                           '問題 %d。アルファベットで最初に来る文字はどれですか。' % i + NL + NL + 'A. A' + NL + NL + 'B. B' + NL + NL + 'C. C',
                           'A', 'A comes first.') for i in range(1, 81)])



def docx_bytes(paragraphs):
    """A minimal made-up .docx (a zip with the three parts a reader needs) whose body holds `paragraphs`, one w:p each."""
    import io
    import zipfile
    from xml.sax.saxutils import escape
    body = ''.join('<w:p><w:r><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % escape(t) for t in paragraphs)
    doc = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/'
           'wordprocessingml/2006/main"><w:body>%s</w:body></w:document>' % body)
    types = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
             '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/'
             'vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="word/document.xml"/></Relationships>')
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', types)
        z.writestr('_rels/.rels', rels)
        z.writestr('word/document.xml', doc)
    return out.getvalue()


def write_workbooks():
    """The two made-up workbooks of this check, in WORK (removed again by cleanup())."""
    os.makedirs(WORK, exist_ok=True)
    study_workbooks()
    # Five made-up questions of the six-column layout (A-C the question in English, Chinese, Japanese; D-F the answer)
    xlsx(DEMO, [[
        'A gardener waters the herbs every morning (question %d). Which can is used?\n\nA. The small can\n\nB. The big can\n\nC. The hose' % i,
        '【中文翻译】\n园丁每天早上给香草浇水（第 %d 题）。用哪个水壶？\nA. 小水壶\nB. 大水壶\nC. 水管' % i,
        '庭師が毎朝ハーブに水をやります（問題 %d）。どのじょうろを使いますか。\n\nA. 小さいじょうろ\n\nB. 大きいじょうろ\n\nC. ホース' % i,
        '【Answer】A\n\n【Explanation】\nA small can is enough for herbs.',
        '【答案】A\n\n【解析·怎么选】\n浇香草用小水壶就够了。',
        '【正解】A\n\n【解説】\nハーブには小さいじょうろで十分です。',
    ] for i in range(1, 6)])
    # The old three-column layout (A the Japanese question, B the Chinese translation, C the answer): refused since v0.7
    xlsx(THREE, [[
        'これは庭についての十分に長い日本語の問題文です。どれが正しいですか。\n\nA. 甲です\n\nB. 乙です\n\nC. 丙です',
        '【中文翻译】\n这是一个关于花园的足够长的中文题目。哪个正确？\nA. 甲\nB. 乙\nC. 丙',
        '【答案】B\n\n【解析·怎么选】因为乙。',
    ]])


def ok(cond, msg):
    """One check. A failed one is printed at once and the run goes on, so one run shows every failure (the exit code is still 1);
    what no later step can do without ends the run by itself (an exception), and so do very many failures."""
    results.append(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        failed.append(msg)
        print(results[-1], flush=True)
        if len(failed) >= 30:
            print('Too many failures, stopping')
            cleanup()
            sys.exit(1)


def req(method, path, headers=None, body=None, host=None, timeout=20):
    c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=timeout)
    c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
    c.putheader('Host', host or 'localhost:%d' % PORT)
    if COOKIE and not any(k.lower() == 'cookie' for k in (headers or {})):
        c.putheader('Cookie', COOKIE)
    for k, v in (headers or {}).items():
        c.putheader(k, v)
    if body is not None:
        c.putheader('Content-Length', str(len(body)))
    c.endheaders(body)
    r = c.getresponse()
    data = r.read()
    hdrs = {k.lower(): v for k, v in r.getheaders()}
    # Several Set-Cookie headers may come back (v0.6 sign-in sends xexam_session and xexam_device): keep them all
    hdrs['set-cookie'] = [v for k, v in r.getheaders() if k.lower() == 'set-cookie']
    out = (r.status, hdrs, data)
    c.close()
    if path.startswith('/api/'):
        BODIES.append(data)
    return out


def jreq(method, path, obj=None, headers=None, host=None):
    h = {'Content-Type': 'application/json'}
    h.update(headers or {})
    st, hd, b = req(method, path, h, json.dumps(obj).encode() if obj is not None else None, host)
    return st, hd, (json.loads(b) if b[:1] in (b'{', b'[') else b)


def wait_healthy(services, secs=180):
    t0 = time.time()
    while time.time() - t0 < secs:
        good = 0
        for s in services:
            r = docker('inspect', '-f', '{{.State.Health.Status}}', cid(s))
            good += r.stdout.strip() == 'healthy'
        if good == len(services):
            return True
        time.sleep(2)
    return False


def bank_size():
    """The number of active questions, from GET /api/bank as the signed-in administrator (the public /api/info no longer has it)"""
    st, _, bank = jreq('GET', '/api/bank')
    return len(bank['questions']) if st == 200 else -1


def upload(path, name='garden.xlsx'):
    data = open(path, 'rb').read()
    return req('POST', '/api/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': name}, data)


def logs_of(service):
    r = docker('logs', cid(service))
    return r.stdout + r.stderr


def session_cookie(h):
    return next((c for c in h.get('set-cookie', []) if c.startswith('xexam_session=')), '').split(';')[0]


def EM(handle):
    """v2.6: the e-mail login of a handle (sam -> sam@example.com); 'admin' stays the default login of a fresh install."""
    return handle if handle == 'admin' or '@' in handle else handle + '@example.com'


def handle_of(username):
    """The short handle of a login (the part before the @), the key of the user tables below."""
    return username.split('@', 1)[0]


def sign_in_new_user(username, initial, password):
    """First sign-in of a user the administrator created: chooses a new password and (v2.6) a display name, both in one
    request; returns the rotated session cookie. `username` is a handle or a login."""
    name = handle_of(username).capitalize()
    username = EM(username)
    st, h, j = jreq('POST', '/api/auth/login', {'username': username, 'password': initial},
                    headers={'Origin': 'http://localhost:%d' % PORT, 'Cookie': ''})
    ok(st == 200 and j['user']['mustChangePassword'] is True and j['user']['needsName'] is True and j['user']['displayName'] is None,
       '%s signs in and must choose a password and a display name. Actual %d %r' % (username, st, j))
    first = session_cookie(h)
    st, h, j = jreq('POST', '/api/auth/password', {'password': password, 'displayName': name}, headers={'Origin': 'http://localhost:%d' % PORT, 'Cookie': first})
    ok(st == 200 and session_cookie(h) and j['user']['displayName'] == name and j['user']['needsName'] is False,
       '%s chose a new password and the display name %s and got a new session cookie. Actual %d %r' % (username, name, st, j))
    return session_cookie(h)


def parse_block(block):
    """One SSE block -> (event name, data JSON) or ('comment', None) for a comment-only block."""
    name, data, comment = 'message', [], False
    for line in block.splitlines():
        if line.startswith(':'):
            comment = True
        elif line.startswith('event:'):
            name = line[6:].strip()
        elif line.startswith('data:'):
            data.append(line[5:][1:] if line[5:6] == ' ' else line[5:])
    if data:
        return name, json.loads('\n'.join(data))
    return ('comment', None) if comment else None


class Stream(threading.Thread):
    """POST of an SSE answer route; records every event (and keep-alive comment) with the time it arrived."""

    def __init__(self, path, obj, cookie, headers=None):
        super().__init__(daemon=True)
        self.path, self.body, self.cookie, self.extra = path, json.dumps(obj).encode(), cookie, headers or {}
        self.status, self.ctype, self.events, self.comments, self.raw = None, '', [], [], b''
        self.started = threading.Event()
        self.error = None

    def run(self):
        try:
            c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=120)
            c.putrequest('POST', self.path, skip_host=True, skip_accept_encoding=True)
            for k, v in dict({'Host': 'localhost:%d' % PORT, 'Cookie': self.cookie, 'Content-Type': 'application/json',
                              'Content-Length': str(len(self.body))}, **self.extra).items():
                c.putheader(k, v)
            c.endheaders(self.body)
            r = c.getresponse()
            self.status, self.ctype = r.status, r.getheader('Content-Type') or ''
            if r.status != 200 or 'text/event-stream' not in self.ctype:
                self.raw = r.read()
                return
            dec, buf = codecs.getincrementaldecoder('utf-8')(), ''
            while True:
                part = r.read1(65536)
                if not part:
                    break
                self.raw += part
                buf += dec.decode(part).replace('\r\n', '\n')
                while '\n\n' in buf:
                    block, buf = buf.split('\n\n', 1)
                    ev = parse_block(block)
                    if ev is None:
                        continue
                    if ev[0] == 'comment':
                        self.comments.append(time.time())
                    else:
                        self.events.append((time.time(), ev[0], ev[1]))
                        if ev[0] == 'start':
                            self.started.set()
            c.close()
        except Exception as e:      # reported by the checks that read the stream
            self.error = repr(e)
        finally:
            BODIES.append(self.raw)
            self.started.set()

    def names(self):
        return [n for _, n, _ in self.events]

    def terminal(self):
        return next(((t, n, d) for t, n, d in reversed(self.events) if n in ('done', 'stopped', 'error')), None)


def kana(text):
    return any(0x3040 <= ord(c) <= 0x30ff for c in text)


def han(text):
    return any(0x4e00 <= ord(c) <= 0x9fff for c in text)


def answer_of(stream):
    return ''.join(d.get('text', '') for _, n, d in stream.events if n == 'delta')


def until(fn, secs, step=0.25):
    """Calls fn() until it returns something true or `secs` have passed; returns the last result."""
    t0 = time.time()
    while True:
        v = fn()
        if v or time.time() - t0 >= secs:
            return v
        time.sleep(step)


def stub_requests():
    r = docker('logs', STUB)
    return [l for l in (r.stdout + r.stderr).splitlines() if re.match(r'^(GET|POST) /', l)]


def volume_report(volume, script):
    """Runs `script` (Python, prints JSON) in a throw-away container with `volume` mounted read-only on /v."""
    r = docker('run', '--rm', '--network', 'none', '-v', volume + ':/v:ro', 'python:3.12-slim', 'python', '-I', '-c', script)
    try:
        return json.loads(r.stdout)
    except ValueError:
        return {'error': (r.stdout + r.stderr)[-400:]}


cleanup()
write_workbooks()
try:
    dc('up', '-d', '--build')
    services = ['frontend', 'backend', 'ai-service']
    ok(wait_healthy(services), 'The three containers become healthy')
    BACKEND, AI, FRONTEND = cid('backend'), cid('ai-service'), cid('frontend')

    # -- 1 Exposed surface --
    r = docker('port', BACKEND)
    ok(r.stdout.strip() == '', 'Backend publishes no ports (docker port is empty)')
    r = docker('port', AI)
    ok(r.stdout.strip() == '', 'ai-service publishes no ports (docker port is empty)')
    r = docker('port', FRONTEND)
    ok('127.0.0.1:%d' % PORT in r.stdout, 'Nginx binds only 127.0.0.1:%d. Actual %r' % (PORT, r.stdout.strip()))
    for n, c in (('frontend', FRONTEND), ('backend', BACKEND), ('ai-service', AI)):
        r = docker('exec', c, 'id', '-u')
        ok(r.stdout.strip() not in ('', '0'), '%s does not run as root (uid %s)' % (n, r.stdout.strip()))
    ok(docker('exec', AI, 'id', '-u').stdout.strip() == '10001', 'ai-service runs as uid 10001')
    for n, c in (('Backend', BACKEND), ('ai-service', AI)):
        r = docker('inspect', '-f', '{{.HostConfig.ReadonlyRootfs}}', c)
        ok(r.stdout.strip() == 'true', '%s root filesystem is read-only' % n)
    nets = lambda c: sorted(json.loads(docker('inspect', '-f', '{{json .NetworkSettings.Networks}}', c).stdout or '{}'))
    ok(nets(AI) == sorted([PROJECT + '_internal', PROJECT + '_egress']), 'ai-service is on the internal and egress networks. Actual %r' % nets(AI))
    ok(nets(BACKEND) == [PROJECT + '_internal'], 'The backend is on the internal network only (no internet). Actual %r' % nets(BACKEND))

    # -- 2 Sign-in (plain HTTP) --
    st, _, e = jreq('GET', '/api/bank')
    ok(st == 401, 'Without a session /api/bank is 401. Actual %d' % st)
    st, _, e = jreq('GET', '/api/ai/status')
    ok(st == 401 and isinstance(e, dict) and e.get('code') == 'auth.signin', 'Without a session /api/ai/status is 401 auth.signin (the auth step). Actual %d %r' % (st, e))
    st, h, j = jreq('POST', '/api/auth/login', {'username': 'admin', 'password': 'admin'}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 200 and j['user']['mustChangePassword'] is True and j['user']['needsName'] is True, 'The default administrator admin / admin signs in and must change the password and choose a display name. Actual %d %r' % (st, j))
    cookies = h.get('set-cookie', [])
    sc = next((c for c in cookies if c.startswith('xexam_session=')), '')
    ok(sc and 'HttpOnly' in sc and 'SameSite=Strict' in sc and 'Secure' not in sc, 'Session cookie over plain HTTP: HttpOnly, SameSite=Strict, no Secure. Actual %r' % cookies)
    dev = next((c for c in cookies if c.startswith('xexam_device=')), '')
    ok(dev and 'HttpOnly' in dev and 'Secure' not in dev, 'Known-browser cookie over plain HTTP: HttpOnly, no Secure. Actual %r' % cookies)
    COOKIE = sc.split(';')[0]
    st, _, e = jreq('GET', '/api/bank')
    ok(st == 403, 'Before the new password every other route is 403. Actual %d' % st)
    st, _, e = jreq('GET', '/api/ai/status')
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'auth.password', 'Before the new password /api/ai/status is 403 auth.password. Actual %d %r' % (st, e))
    # v2.6: a user without a display name must send one with the new password (the same 403 gate as the password change)
    st, _, e = jreq('POST', '/api/auth/password', {'password': NEW_PASSWORD}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 400, 'v2.6: the new password without a display name is refused while the user has none. Actual %d %r' % (st, e))
    st, h, j = jreq('POST', '/api/auth/password', {'password': NEW_PASSWORD, 'displayName': 'Admin'}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 200 and j['user']['mustChangePassword'] is False and j['user']['displayName'] == 'Admin' and j['user']['needsName'] is False,
       'New password and display name saved. Actual %d %r' % (st, j))
    # v0.6.5: the password change rotates the session; this client continues with the new cookie, the old one has ended
    old_cookie = COOKIE
    sc = next((c for c in h.get('set-cookie', []) if c.startswith('xexam_session=')), '')
    ok(sc and 'HttpOnly' in sc and 'Secure' not in sc, 'The password change sends a new session cookie. Actual %r' % h.get('set-cookie'))
    COOKIE = sc.split(';')[0]
    ok(COOKIE != old_cookie, 'The new session cookie differs from the old one')
    st, _, _ = jreq('GET', '/api/progress', headers={'Cookie': old_cookie})
    ok(st == 401, 'The session from before the password change has ended. Actual %d' % st)

    # -- 2 Read endpoints --
    st, h, info = jreq('GET', '/api/info')
    ok(st == 200 and info['canShutdown'] is False, '/api/info: shutdown not allowed. Actual %r' % info)
    ok(list(info.keys()) == ['version', 'arch', 'canShutdown'], '/api/info (public) does not say how many questions exist (v0.7.5). Actual %r' % info)
    ok(bank_size() == 0, 'Empty question bank (GET /api/bank, signed in)')
    # VERSION has KEY=VALUE lines; the backend reports CODE_VERSION (the version of the code in the image)
    code_version = re.search(r'(?m)^CODE_VERSION=\s*(\S+)', open(os.path.join(ROOT, 'VERSION'), encoding='utf-8').read())
    ok(code_version is not None and info['version'] == code_version.group(1), 'Version comes from CODE_VERSION in VERSION: %s' % info['version'])
    r = docker('exec', AI, 'wget', '-qO-', 'http://127.0.0.1:8766/healthz')
    health = json.loads(r.stdout or '{}')
    ok(health.get('ok') is True and health.get('version') == code_version.group(1),
       'ai-service reports the same version on its own /healthz (inside its container). Actual %r' % health)
    st, h, bank = jreq('GET', '/api/bank')
    ok(st == 200 and bank['questions'] == [] and list(bank.keys()) == ['file', 'mtime', 'error', 'questions', 'sheets'], '/api/bank with an empty question bank; key order matches the old version')
    st, h, prog = jreq('GET', '/api/progress')
    ok(st == 200 and list(prog.keys()) == ['version', 'questions', 'history', 'masterStreak'], '/api/progress key order matches the old version')

    # -- 3 Import flow --
    st, h, b = upload(DEMO)
    pv = json.loads(b)
    ok(st == 200 and pv['added'] == 5 and pv['usable'] == 5 and pv['token'], 'Upload garden.xlsx (six columns): preview adds 5 questions. Actual %d' % st)
    ok(bank_size() == 0, 'Question bank still has 0 questions during preview (preview does not write to the bank)')
    st, _, e = jreq('POST', '/api/import/confirm', {'token': 'wrong-token'})
    ok(st == 409, 'Wrong confirmation token → 409. Actual %d' % st)
    st, _, e = jreq('POST', '/api/import/confirm', {'token': '题库é'})
    ok(st == 409, 'Non-ASCII confirmation token → 409 (does not drop the connection). Actual %d' % st)
    st, _, c = jreq('POST', '/api/import/confirm', {'token': pv['token']})
    ok(st == 200 and len(c['bank']['questions']) == 5, 'Correct confirmation token → imports 5 questions')
    st, _, e = jreq('POST', '/api/import/confirm', {'token': pv['token']})
    ok(st == 409, 'Confirmation token is single-use: repeated confirm → 409. Actual %d' % st)
    ok(bank_size() == 5, 'Question bank now has 5 questions')
    st, h, b = upload(DEMO)
    pv2 = json.loads(b)
    ok(pv2['added'] == 0 and pv2['unchanged'] == 5, 'Uploading the same file again: no changes, 5 questions')
    st, _, _ = jreq('POST', '/api/import/cancel', {})
    st, _, e = jreq('POST', '/api/import/confirm', {'token': pv2['token']})
    ok(st == 409, 'Cannot confirm after cancel')
    st, _, imps = jreq('GET', '/api/imports')
    ok(len(imps['imports']) == 1 and imps['imports'][0]['filename'] == 'garden.xlsx', 'Import history has only 1 entry (preview and cancel leave no record)')
    st, _, b = upload(THREE, 'three.xlsx')
    ok(st == 400 and json.loads(b).get('error') == MSG_OLD_LAYOUT, 'A workbook of the old 3-column layout is refused (400, six-column message). Actual %d' % st)
    ok(bank_size() == 5, 'The refused workbook changed nothing (still 5 questions)')

    # -- 3b Bank download (v1.6): an administrator always may; both formats are zip files; a bad format or id is 400 / 404 --
    st, _, bl = jreq('GET', '/api/banks')
    GARDEN_ID = bl['banks'][0]['id'] if st == 200 and bl.get('banks') else None
    ok(GARDEN_ID is not None, 'GET /api/banks lists the imported bank. Actual %d' % st)
    for fmt, mime in (('xlsx', 'spreadsheetml'), ('docx', 'wordprocessingml')):
        st, h, b = req('GET', '/api/banks/download?id=%s&format=%s' % (GARDEN_ID, fmt))
        ok(st == 200 and b[:2] == b'PK' and mime in h.get('content-type', '') and 'attachment' in h.get('content-disposition', ''),
           'v1.6: the administrator downloads the bank as %s (a zip attachment). Actual %d %r' % (fmt, st, h.get('content-type')))
    st, _, _ = req('GET', '/api/banks/download?id=%s&format=pdf' % GARDEN_ID)
    ok(st == 400, 'v1.6: an unknown download format is 400. Actual %d' % st)
    st, _, _ = req('GET', '/api/banks/download?format=xlsx')
    ok(st == 400, 'v1.6: a download without an id is 400. Actual %d' % st)

    # v1.9: the languages of a download. Excel keeps all six columns (the header row stays full, an unticked language leaves its
    # cells empty); Word holds only the chosen languages, English first, then Chinese, then Japanese; the file name carries the codes.
    def xlsx_cells(b, row):
        import io
        with zipfile.ZipFile(io.BytesIO(b)) as z:
            sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
        m = re.search(r'<row r="%d"[^>]*>(.*?)</row>' % row, sheet, re.S)
        found = {}
        for ref, inner in re.findall(r'<c r="([A-Z]+)%d"[^>]*>(.*?)</c>' % row, m.group(1) if m else '', re.S):
            found[ref] = ''.join(re.findall(r'<t[^>]*>(.*?)</t>', inner, re.S))
        return sorted(k for k, v in found.items() if v.strip())

    def docx_headings(b):
        import io
        with zipfile.ZipFile(io.BytesIO(b)) as z:
            doc = z.read('word/document.xml').decode('utf-8')
        out = []
        for para in re.findall(r'<w:p>.*?</w:p>|<w:p [^>]*>.*?</w:p>', doc, re.S):
            if 'w:val="Heading1"' in para:
                out.append(''.join(re.findall(r'<w:t[^>]*>(.*?)</w:t>', para, re.S)))
        return out

    st, h, b = req('GET', '/api/banks/download?id=%s&format=xlsx' % GARDEN_ID)
    ok(st == 200 and xlsx_cells(b, 1) == list('ABCDEF') and xlsx_cells(b, 2) == list('ABCDEF') and not re.search(r'_(en|zh|ja)[-.]', h.get('content-disposition', '')),
       'v1.9: no langs = all three languages, all six cells filled, the file name unchanged. Actual %d %r %r' % (st, xlsx_cells(b, 2), h.get('content-disposition')))
    st, h, b = req('GET', '/api/banks/download?id=%s&format=xlsx&langs=zh' % GARDEN_ID)
    ok(st == 200 and xlsx_cells(b, 1) == list('ABCDEF') and xlsx_cells(b, 2) == ['B', 'E'] and '_zh.xlsx' in h.get('content-disposition', ''),
       'v1.9: langs=zh in Excel: the header row is full, row 2 holds only B2 and E2, the file name ends _zh. Actual %d %r %r %r' % (
           st, xlsx_cells(b, 1), xlsx_cells(b, 2), h.get('content-disposition')))
    st, h, b = req('GET', '/api/banks/download?id=%s&format=docx&langs=en,ja' % GARDEN_ID)
    ok(st == 200 and docx_headings(b) == ['English', '\u65e5\u672c\u8a9e'] and '_en-ja.docx' in h.get('content-disposition', ''),
       'v1.9: langs=en,ja in Word: the Heading 1 sections are English then Japanese, the file name ends _en-ja. Actual %d %r %r' % (
           st, docx_headings(b), h.get('content-disposition')))
    st, h, b = req('GET', '/api/banks/download?id=%s&format=docx&langs=en,zh,ja' % GARDEN_ID)
    ok(st == 200 and docx_headings(b) == ['English', '\u4e2d\u6587', '\u65e5\u672c\u8a9e'] and '_en-zh-ja' not in h.get('content-disposition', ''),
       'v1.9: all three listed = the same as none (three sections, the plain file name). Actual %d %r %r' % (st, docx_headings(b), h.get('content-disposition')))
    for bad in ('langs=', 'langs=fr', 'langs=zh,zh', 'langs=ZH', 'langs=zh,,en', 'langs=zh&langs=en', 'langs=en,zh,ja,en', 'langs=%20zh'):
        st, _, _ = req('GET', '/api/banks/download?id=%s&format=xlsx&%s' % (GARDEN_ID, bad))
        ok(st == 400, 'v1.9: a download with %s is 400. Actual %d' % (bad, st))
    st, _, _ = req('GET', '/api/banks/download?id=999999&format=xlsx&langs=fr')
    ok(st == 400, 'v1.9: a bad langs is refused before the bank lookup (400, not 404). Actual %d' % st)

    # v1.9: the frontend container rendered its upstream file with the one-host defaults, and the backend (no
    # XEXAM_FRONTEND_PEERS here) refused nobody
    r = docker('exec', cid('frontend'), 'cat', '/tmp/xexam-upstreams.conf')
    ok(r.returncode == 0 and 'resolver 127.0.0.11 valid=10s ipv6=off;' in r.stdout and 'default "http://backend:8765";' in r.stdout
       and 'default "http://ai-service:8766";' in r.stdout and 'proxy_ssl' not in r.stdout,
       'v1.9: /tmp/xexam-upstreams.conf in the frontend holds the one-host defaults. Actual %r' % r.stdout)
    r = docker('logs', cid('backend'))
    ok('XEXAM_FRONTEND_PEERS' not in (r.stdout + r.stderr), 'v1.9: the backend log has no peer refusal line (the peer list is not set here)')

    # -- 4 Results --
    ids = [q['id'] for q in bank_q] if (bank_q := jreq('GET', '/api/bank')[2]['questions']) else []
    st, _, p = jreq('POST', '/api/attempt', {'results': [{'id': ids[0], 'correct': True}, {'id': ids[1], 'correct': False}], 'sheets': ['demo'], 'mode': 'all', 'seconds': 12})
    ok(st == 200 and p['history'][0]['percent'] == 50 and p['history'][0]['total'] == 2, 'Submit 1/2 → 50%')
    ok(isinstance(p.get('recordId'), int) and list(p.keys())[-1] == 'recordId', 'POST /api/attempt answers with the new recordId as its last key (v0.9). Actual %r' % list(p.keys()))
    st, _, p = jreq('POST', '/api/attempt', {'results': [{'id': ids[0], 'correct': True}] + [{'id': i, 'correct': False} for i in ids[1:8]], 'sheets': [], 'mode': 'all', 'seconds': 1})
    ok(st == 200, 'Submit another round')
    st, _, e = jreq('POST', '/api/attempt', {'results': {'a': 1}})
    ok(st == 400, 'results is not a list → 400 (does not drop the connection). Actual %d' % st)

    # v3.8: the unfinished practice of the account, on two browsers. Raw requests: no cookie of the other one gets in
    st, h2, _ = jreq('POST', '/api/auth/login', {'username': 'admin', 'password': NEW_PASSWORD}, headers={'Origin': 'http://localhost:%d' % PORT, 'Cookie': ''})
    other = {'Cookie': session_cookie(h2)}
    skey, begun = 'abcdef0123456789' * 2, int(time.time()) - 60
    practice = {'v': 1, 'ids': ids[:3], 'answers': {ids[0]: ['A']}, 'flags': [], 'idx': 0, 'elapsed': 10, 'mode': 'all', 'sheets': ['demo'],
                'kind': 'practice', 'checked': [], 'key': skey, 'startedAt': begun}
    note = {'key': skey, 'kind': 'practice', 'answered': 1, 'total': 3, 'startedAt': begun, 'timeLeft': None}
    st, _, a = jreq('POST', '/api/study/saved', dict(note, base=0, state=practice))
    ok(st == 200 and list(a.keys()) == ['ok', 'rev', 'stamp'] and a['ok'] is True and a['rev'] == 1, 'v3.8: an unfinished practice is stored. Actual %d %r' % (st, a))
    st, _, j = jreq('GET', '/api/study/saved?have=' + skey, headers=other)
    ok(st == 200 and j['stamp'] == a['stamp'] and 'ended' not in j and len(j['sessions']) == 1 and j['sessions'][0]['state'] == practice
       and j['sessions'][0]['here'] is False, 'v3.8: the second browser gets it through Nginx, state and all. Actual %d %r' % (st, j))
    st, _, j = jreq('POST', '/api/study/saved', dict(note, base=1, answered=2, patch={'idx': 1, 'elapsed': 20, 'q': {ids[1]: {'a': ['B']}}}), headers=other)
    ok(st == 200 and j['rev'] == 2 and 'state' not in j, 'v3.8: the second browser goes on with it. Actual %d %r' % (st, j))
    st, _, j = jreq('POST', '/api/study/saved', dict(note, base=1, answered=2, patch={'idx': 2, 'elapsed': 15, 'q': {ids[2]: {'a': ['C'], 'f': True}}}))
    ok(st == 200 and j['rev'] == 3 and j['state']['answers'] == {ids[0]: ['A'], ids[1]: ['B'], ids[2]: ['C']} and j['state']['elapsed'] == 20,
       'v3.8: what both changed is merged. Actual %d %r' % (st, j))
    ok(jreq('GET', '/api/auth/state', headers=other)[2]['saved'] == j['stamp'], 'v3.8: the polled digest of the second browser is the new one')
    round1 = {'results': [{'id': i, 'correct': i == ids[0], 'answer': ['A']} for i in ids[:3]], 'sheets': ['demo'], 'mode': 'all',
              'seconds': 20, 'kind': 'practice', 'key': skey, 'startedAt': begun}
    st, _, p = jreq('POST', '/api/attempt', round1)
    ok(st == 200, 'v3.8: the first browser submits it. Actual %d' % st)
    st, _, j = jreq('POST', '/api/attempt', dict(round1, startedAt=begun - 30), headers=other)
    ok(st == 200 and j.get('duplicate') is True and j['recordId'] == p['recordId'],
       'v3.8: the second browser submits it too, its clock says another start: still one record. Actual %d %r' % (st, j.get('recordId')))
    st, _, j = jreq('GET', '/api/study/saved?have=' + skey, headers=other)
    ok(st == 200 and j == {'stamp': '', 'sessions': [], 'ended': {'key': skey, 'how': 'finished', 'recordId': p['recordId']}},
       'v3.8: finished for the second browser as well. Actual %d %r' % (st, j))
    st, _, j = jreq('POST', '/api/study/saved', dict(note, base=3, patch={}), headers=other)
    ok(st == 200 and j == {'ok': False, 'ended': 'finished', 'recordId': p['recordId'], 'stamp': ''}, 'v3.8: it cannot be brought back. Actual %d %r' % (st, j))
    # The later steps count two rounds: this one goes again, and the session stays finished without it
    st, _, _ = jreq('POST', '/api/records/delete', {'id': p['recordId']})
    _, _, j = jreq('GET', '/api/study/saved?have=' + skey, headers=other)
    ok(st == 200 and j['ended'] == {'key': skey, 'how': 'finished'}, 'v3.8: finished also without the record. Actual %d %r' % (st, j))
    big = 'fedcba9876543210' * 2
    st, _, j = jreq('POST', '/api/study/saved', dict(note, key=big, base=0, answered=0, state=dict(practice, key=big, answers={}, ids=['%064d' % i for i in range(13000)])))
    ok(st == 200 and j.get('ok') is True, 'v3.8: a state of 870 KB passes Nginx and the backend. Actual %d' % st)
    st, _, j = jreq('POST', '/api/study/saved/discard', {'key': big}, headers=other)
    ok(st == 200 and j == {'ok': True, 'stamp': ''}, 'v3.8: discarding it ends it for the account. Actual %d %r' % (st, j))

    # -- 5 Guards and size --
    st, _, e = jreq('GET', '/api/info', host='evil.example.com')
    ok(st == 403, 'Unknown Host is still rejected by the backend through Nginx (403)')
    st, _, e = jreq('POST', '/api/import/cancel', {}, headers={'Origin': 'https://evil.example.com'})
    ok(st == 403, 'POST with a foreign Origin → 403')
    st, _, e = jreq('POST', '/api/import/cancel', {}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 200, 'Same-origin POST → 200')
    st, h, b = req('POST', '/api/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'big.xlsx'}, b'x' * (80 * 1024 * 1024 + 1))
    ok(st == 413 and 'json' in h.get('content-type', ''), 'Over 80 MB → 413 JSON')
    st, _, e = jreq('POST', '/api/shutdown', {})
    ok(st == 403, '/api/shutdown is always 403 inside the container')
    st, h, b = req('GET', '/')
    ok(st == 200 and b'<div id="app">' in b and 'nosniff' == h.get('x-content-type-options'), 'Home page is served by Nginx')
    st, _, e = jreq('GET', '/api/ai/status', host='evil.example.com')
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'auth.guard', 'Unknown Host on an AI route → 403 auth.guard (the auth step runs the same guard). Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/internal/ai/heartbeat', {'version': '0.8', 'enabled': True, 'suspended': [], 'stopping': False})
    ok(st == 404, "POST /internal/ai/heartbeat (ai-service's report to the backend) from outside → 404. Actual %d" % st)

    # -- A0 Before AI is set up: ai-service is connected, but the AI+ service is off, so AI+ is not available --
    def admin_state():
        st, _, j = jreq('GET', '/api/auth/state')
        return j if st == 200 and isinstance(j, dict) else {}

    def users_list():
        st, _, j = jreq('GET', '/api/users')
        return j if st == 200 and isinstance(j, dict) else {}

    def user_rows():
        return {handle_of(u['username']): u for u in users_list().get('users', [])}

    def svc_when(cond):
        """The administrator's /api/auth/state when cond(aiService) holds, else None."""
        j = admin_state()
        return j if cond(j.get('aiService') or {}) else None

    state = until(lambda: svc_when(lambda a: a.get('connected')), 30) or admin_state()
    svc = state.get('aiService') or {}
    ok(list(state.keys()) == ['user', 'library', 'categories', 'saved', 'study', 'prefs', 'aiAvailable', 'session', 'logVisits', 'push', 'version', 'now', 'aiService'] and list(svc.keys()) == AI_SERVICE_KEYS,
       'GET /api/auth/state (administrator): keys user, library, categories, saved, study, prefs, aiAvailable, session, logVisits, push, version, now, aiService; aiService keys in order. Actual %r' % state)
    ok(state['session'].get('rule') == 'admin' and state['session'].get('idleSecs') == 86400 and state['session'].get('hardEndsAt'),
       'v1.3: the administrator session follows the admin rule (24 h idle, a hard end). Actual %r' % state.get('session'))
    ok(svc.get('connected') is True and svc.get('stopped') is False and svc.get('enabled') is False and svc.get('link') is True
       and svc.get('version') == code_version.group(1) and isinstance(svc.get('lastSeen'), int) and state['aiAvailable'] is False,
       'ai-service has reported to the backend (connected, link on, version %s, AI+ service off): aiAvailable false. Actual %r'
       % (code_version.group(1), svc))
    ul = users_list()
    ok(list(ul.keys()) == ['users', 'signinInfo', 'aiAvailable', 'geoSource', 'aiServiceUp'] and ul['aiAvailable'] is False
       and ul['signinInfo'] is False and ul['geoSource'] == 'cloudflare' and ul['aiServiceUp'] is True,
       'GET /api/users: top-level keys users, signinInfo (v1.3, off by default), aiAvailable, geoSource (v1.4, cloudflare by default), '
       'aiServiceUp; aiAvailable false before AI is set up. Actual %r' % ul)
    ok(all(list(u.keys()) == USER_ROW_KEYS for u in ul['users']) and all(u['aiSuspended'] is False for u in ul['users']),
       'GET /api/users: row keys in order, aiSuspended appended after lock. Actual %r' % [list(u.keys()) for u in ul['users']][:1])
    ok(all(u['lastLoginIp'] is None and u['lastLoginLocation'] is None for u in ul['users']),
       'v1.3: with the sign-in info switch off no address and no location is returned. Actual %r' % ul['users'][:1])
    src = open(os.path.join(ROOT, 'backend', 'src', 'api', 'response.rs'), encoding='utf-8').read()
    m_off = re.search(r'pub const MSG_AI_SERVICE_OFF: &str = "([^"]*)";', src)
    ok(m_off is not None and m_off.group(1) == MSG_AI_SERVICE_OFF, 'backend/src/api/response.rs has MSG_AI_SERVICE_OFF = %r' % MSG_AI_SERVICE_OFF)
    REFUSED = {'error': MSG_AI_SERVICE_OFF, 'code': 'ai.serviceOff'}
    st, _, e = jreq('POST', '/api/users/create', {'username': EM('sam'), 'password': 'sam-initial-2026', 'role': 'user', 'banks': 'all', 'ai': True})
    ok(st == 409 and e == REFUSED, 'Creating sam with the AI+ service before AI is set up → 409 ai.serviceOff (exact body). Actual %d %r' % (st, e))
    ok('sam' not in user_rows(), 'The refused create added no user')
    st, _, us = jreq('POST', '/api/users/create', {'username': EM('kim'), 'password': 'kim-initial-2026', 'role': 'user', 'banks': 'all'})
    ok(st == 200, 'The administrator creates kim without the AI+ service (allowed while AI+ is not available). Actual %d' % st)
    KIM_ID, ADMIN_ID = user_rows()['kim']['id'], user_rows()['admin']['id']
    for body, what in (({'id': KIM_ID, 'ai': True}, 'on'), ({'id': KIM_ID, 'ai': False}, 'off (the stored value)'),
                       ({'id': KIM_ID, 'ai': True, 'disabled': True}, 'on together with disabled')):
        st, _, e = jreq('POST', '/api/users/update', body)
        ok(st == 409 and e == REFUSED, "Switching kim's AI+ service %s before AI is set up → 409 ai.serviceOff. Actual %d %r" % (what, st, e))
    kim = user_rows()['kim']
    ok(kim['ai'] is False and kim['disabled'] is False, 'The refused updates changed nothing (kim: AI+ service off, not disabled). Actual %r' % kim)

    # -- A1 AI settings, with the made-up provider on the internal network --
    vol = os.path.join(ROOT, 'tests', 'integration', 'ai_stub.py') + ':/stub.py:ro'
    r = docker('run', '-d', '--name', STUB, '--network', PROJECT + '_internal', '--network-alias', 'ai-stub', '-v', vol,
               'python:3.12-slim', 'python', '-I', '/stub.py', '--host', '0.0.0.0', '--port', '9000')
    ok(r.returncode == 0, 'The made-up AI provider (ai_stub.py) starts on the internal network as ai-stub. %s' % r.stderr.strip()[-200:])
    for _ in range(60):
        if 'listening on' in (docker('logs', STUB).stdout or ''):
            break
        time.sleep(0.5)
    st, _, s0 = jreq('GET', '/api/ai/status')
    ok(st == 200 and s0['enabled'] is False and s0['allowed'] is False and s0['suspended'] is False and s0['hasData'] is False
       and s0['configured'] is False,
       'GET /api/ai/status (administrator, nothing set up): enabled, allowed, suspended, hasData, configured all false. Actual %d %r' % (st, s0))
    ok(status_keys_ok(list(s0.keys()), False) and s0['freeMode'] is False,
       'GET /api/ai/status: keys in order (suspended after allowed, freeMode last and false). Actual %r' % s0)
    st, _, cfg = jreq('POST', '/api/ai/admin/connections/save',
                      {'name': 'Demo provider', 'provider': 'openai', 'baseUrl': 'http://ai-stub:9000/v1', 'apiKey': DEMO_KEY})
    conns = ((cfg.get('settings') or {}).get('connections') or [{}]) if isinstance(cfg, dict) else [{}]
    ok(st == 200 and cfg.get('ok') is True and cfg.get('saved') is True and cfg.get('listed') is True
       and conns[0].get('keys', {}).get('apiKey') == {'set': True, 'hint': '\u2026' + DEMO_KEY[-4:], 'unreadable': False},
       'v1.3: saving a connection with a key lists the models first; only {set, hint, unreadable} comes back. Actual %d %r' % (st, cfg))
    CONN = cfg['connectionId']
    ok(conns[0]['id'] == CONN and conns[0]['provider'] == 'openai' and conns[0]['baseUrl'] == 'http://ai-stub:9000/v1'
       and conns[0]['insecureHttp'] is False and cfg['settings']['enabled'] is False and cfg['settings']['state'] == 'setup',
       'The connection is saved (an internal http address is not flagged); AI is still off. Actual %r' % cfg['settings'])
    st, _, e = jreq('POST', '/api/ai/admin/enable', {'enabled': True})
    ok(st == 422 and e.get('code') == 'ai.modelMissing', 'Enabling AI without a default model -> 422 ai.modelMissing. Actual %d %r' % (st, e))
    st, _, m = jreq('GET', '/api/ai/admin/models?refresh=1')
    ok(st == 200 and any(c['id'] == CONN and c['listed'] is True and 'demo-chat-small' in [x['id'] for x in c['models']]
                         for c in m.get('connections', [])),
       'The models are listed from the provider. Actual %d %r' % (st, m))
    st, _, v = jreq('POST', '/api/ai/admin/models/test', {'connectionId': CONN, 'model': 'demo-chat-small'})
    ok(st == 200 and v['ok'] is True, 'The test call of a model succeeds. Actual %d %r' % (st, v))
    st, _, cfg = jreq('POST', '/api/ai/admin/enable', {'enabled': True, 'default': {'connectionId': CONN, 'model': 'demo-chat-small'}})
    cfg = cfg.get('settings', cfg) if isinstance(cfg, dict) else cfg
    ok(st == 200 and cfg['enabled'] is True and cfg['state'] == 'on' and cfg['slots']['default']['using'] is not None
       and [p['model'] for p in cfg['pool']] == ['demo-chat-small'],
       'AI is enabled with demo-chat-small as the default model. Actual %d %r' % (st, cfg))
    # -- A1a v1.6: thinking strength per feature --
    ok(isinstance(cfg.get('effortLevels'), dict) and list(cfg['effortLevels'].keys()) == ['anthropic', 'openai', 'google', 'responses']
       and cfg['effortLevels']['google'] == ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'XHIGH'] and 'gemma' not in cfg['effortLevels']
       and cfg['slots']['default'].get('effort') is None,
       'v1.9: the settings answer carries effortLevels (four families, no gemma; google has five levels) and slots.default.effort null. Actual %r' % cfg.get('effortLevels'))
    ok(all(c.get('effortFamily') == 'openai' for c in cfg['connections'])
       and cfg['slots']['default'].get('effortEffective') is None and cfg['slots']['default'].get('effortFamily') == 'openai',
       'v2.2: the connection has its family (openai); an untouched slot is Default and sends no strength parameter (effortEffective null, effortFamily openai). Actual %r' % cfg['slots']['default'])
    ok(list(cfg['slots'].keys()) == ['default', 'chat', 'hint', 'explain', 'summary', 'assess', 'generate', 'import'] and 'study' not in cfg['slots'],
       'v2.6: eight model slots (study is split into hint and explain; assess is its own slot). Actual %r' % list(cfg['slots'].keys()))
    ok(all(c.get('enabled') is True for c in cfg['connections']), 'v1.9: every connection starts on (enabled true). Actual %r' % [c.get('enabled') for c in cfg['connections']])
    st, _, r = jreq('POST', '/api/ai/admin/models/effort', {'slot': 'study', 'level': None})
    ok(st == 400, 'v1.9: the old slot name study is refused by the effort route (400). Actual %d' % st)
    st, _, r = jreq('POST', '/api/ai/admin/models/pick', {'slot': 'study', 'connectionId': CONN, 'model': 'demo-chat-small'})
    ok(st == 400, 'v1.9: the old slot name study is refused by the pick route (400). Actual %d' % st)
    st, _, r = jreq('POST', '/api/ai/admin/models/effort', {'slot': 'default', 'level': 'high'})
    ok(st == 200 and r['settings']['slots']['default']['effort'] == {'family': 'openai', 'level': 'high'}
       and r['settings']['slots']['default']['effortEffective'] == {'family': 'openai', 'level': 'high'},
       'v2.1: a level is saved with the family of the connection the slot uses. Actual %d %r' % (st, r))
    st, _, r = jreq('POST', '/api/ai/admin/models/effort', {'slot': 'default', 'level': 'none'})
    ok(st == 400, 'v2.1: a level that the family of the connection does not have is 400. Actual %d' % st)
    st, _, r = jreq('POST', '/api/ai/admin/models/effort', {'slot': 'default', 'effort': {'family': 'anthropic', 'level': 'high'}})
    ok(st == 400, 'v2.1: the old {family, level} body is refused (400). Actual %d' % st)
    ok(jreq('GET', '/api/ai/admin/settings')[2]['slots']['default']['effort'] == {'family': 'openai', 'level': 'high'},
       'v2.1: the refused efforts changed nothing')
    st, _, r = jreq('POST', '/api/ai/admin/models/effort', {'slot': 'default', 'level': None})
    ok(st == 200 and r['settings']['slots']['default']['effort'] is None
       and r['settings']['slots']['default']['effortEffective'] is None,
       'v2.2: null = Default, no strength parameter sent (effortEffective null). Actual %d %r' % (st, r))
    # -- A1b v1.0: the safety limits answer, the per-user call caps through Nginx --
    st, _, lim = jreq('GET', '/api/ai/admin/limits')
    ok(st == 200 and isinstance(lim, dict) and list(lim.get('limits', {}).keys()) == LIMIT_KEYS and lim['limits'] == LIMIT_DEFAULTS
       and lim.get('defaults') == LIMIT_DEFAULTS,
       'GET /api/ai/admin/limits: the 38 keys in order, replyMaxTokens 3000, memoryTokens 200, calls 5 / 20 / 100, pacing on 13 / 230000, no messageChars. Actual %d %r' % (st, lim))
    ok(lim['ranges']['paceOn'] == [0, 1] and lim['ranges']['paceRpm'] == [1, 10000] and lim['ranges']['paceTpm'] == [1000, 100000000],
       'v1.9: the limits answer carries the ranges of the pacing keys. Actual %r' % {k: lim['ranges'].get(k) for k in ('paceOn', 'paceRpm', 'paceTpm')})
    for bad_key, bad in (('paceRpm', 0), ('paceRpm', 10001), ('paceTpm', 999), ('paceOn', 2)):
        st, _, e = jreq('POST', '/api/ai/admin/limits', {bad_key: bad})
        ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.limitRange' and e.get('field') == bad_key,
           'v1.9: %s %d -> 400 ai.limitRange, field %s. Actual %d %r' % (bad_key, bad, bad_key, st, e))
    st, _, e = jreq('POST', '/api/ai/admin/limits', {'paceOn': 0})
    ok(st == 200 and e['limits'] == LIMIT_NOW and e.get('defaults') == LIMIT_DEFAULTS,
       'v1.9: the pacing is switched off for the rest of this run (only paceOn changes). Actual %d %r' % (st, e))
    ok(lim['ranges']['replyMaxTokens'] == [1, 250000] and lim['ranges']['memoryTokens'] == [50, 250000]
       and lim['ranges']['callsPerMinute'] == [1, 100] and lim['ranges']['callsPerHour'] == [1, 2000]
       and lim['ranges']['callsPerDay'] == [1, 20000] and 'messageChars' not in lim['ranges'],
       'The limits answer carries the ranges of the new keys. Actual %r' % lim['ranges'])
    st, _, e = jreq('POST', '/api/ai/admin/limits', {'messageChars': 16000})
    ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.badRequest',
       'POST /api/ai/admin/limits naming messageChars (no longer a setting) -> 400 ai.badRequest. Actual %d %r' % (st, e))
    for bad in (0, 250001):
        st, _, e = jreq('POST', '/api/ai/admin/limits', {'replyMaxTokens': bad})
        ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.limitRange' and e.get('field') == 'replyMaxTokens',
           'replyMaxTokens %d -> 400 ai.limitRange, field replyMaxTokens. Actual %d %r' % (bad, st, e))
    ok(jreq('GET', '/api/ai/admin/limits')[2]['limits'] == LIMIT_NOW, 'The refused updates changed no limit')
    st, _, e = jreq('POST', '/api/ai/admin/limits', {'callsPerMinute': 30})
    ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.limitOrder' and e.get('field') == 'callsPerHour',
       'callsPerMinute 30 above the hourly 20 -> 400 ai.limitOrder, field callsPerHour. Actual %d %r' % (st, e))
    st, _, sa = jreq('GET', '/api/ai/status')
    ok(st == 200 and status_keys_ok(list(sa.keys()), True) and sa['messageChars'] == 16000 and sa['maxMessageChars'] == 16000
       and sa['memoryTokens'] == 200 and sa['memoryMaxTokens'] == 200,
       'GET /api/ai/status (AI on): calls follows freeMode; messageChars 16000 (fixed), memoryTokens 200. Actual %d %r' % (st, sa))
    ok(sa['calls'] == {'used': {'minute': 0, 'hour': 0, 'day': 0}, 'caps': {'minute': 5, 'hour': 20, 'day': 100}, 'blocked': None,
                       'exempt': True},
       'status.calls: used (the Test is not counted), caps 5 / 20 / 100, blocked null, exempt true for an administrator (v1.3). Actual %r' % sa['calls'])
    ok(sa['chatDefault'] == {'connectionId': CONN, 'connectionName': 'Demo provider', 'model': 'demo-chat-small'},
       'v1.3: status.chatDefault names the connection and the model AI Chat uses. Actual %r' % sa.get('chatDefault'))

    def settled():
        return until(lambda: jreq('GET', '/api/ai/status')[2].get('running') is None, 10)

    st, _, e = jreq('POST', '/api/ai/admin/limits', {'callsPerMinute': 2, 'callsAdminsExempt': 0})
    ok(st == 200 and e['limits']['callsPerMinute'] == 2 and e['limits']['callsAdminsExempt'] == 0,
       "The administrator sets the per-minute cap to 2 and switches the administrators' exemption off (v1.3). Actual %d" % st)
    for i in (1, 2):
        sc = Stream('/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'}, COOKIE)
        sc.run()
        term = sc.terminal()
        ok(sc.status == 200 and term is not None and term[1] == 'done', 'Cap check: AI call %d of 2 through Nginx succeeds. Actual %r %r' % (i, sc.status, sc.raw[:120]))
        ok(settled(), 'Cap check: the finished call gave its place back')
    st, hd, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'})
    ok(st == 429 and 'application/json' in hd.get('content-type', '') and isinstance(e, dict) and e.get('code') == 'ai.callLimit'
       and e.get('cap') == 'minute' and e.get('limit') == 2 and isinstance(e.get('retryAt'), int) and isinstance(e.get('retryAfter'), int)
       and '每分钟 2 次' in e.get('error', ''),
       'The third call is refused with 429 ai.callLimit (cap minute, limit 2, retryAt, retryAfter) as JSON through Nginx. Actual %d %r' % (st, e))
    ok(hd.get('retry-after', '').isdigit() and int(hd['retry-after']) == e['retryAfter'] and 1 <= e['retryAfter'] <= 60,
       'The Retry-After header of the 429 survives Nginx and equals retryAfter. Actual %r %r' % (hd.get('retry-after'), e.get('retryAfter')))
    st, _, sb = jreq('GET', '/api/ai/status')
    ok(st == 200 and sb['calls']['used']['minute'] == 2 and sb['calls']['caps']['minute'] == 2
       and sb['calls']['blocked'] == {'cap': 'minute', 'limit': 2, 'retryAt': e['retryAt']},
       'GET /api/ai/status shows blocked {cap minute, limit 2, retryAt} and 2 calls in the minute. Actual %r' % sb.get('calls'))
    st, _, v = jreq('POST', '/api/ai/admin/models/test', {'connectionId': CONN, 'model': 'demo-chat-small'})
    ok(st == 200 and v['ok'] is True, 'The admin Test is not counted and still works while the cap is reached. Actual %d %r' % (st, v))
    st, _, e = jreq('POST', '/api/ai/admin/limits', {'callsPerMinute': 5, 'callsPerHour': 20, 'callsPerDay': 100, 'callsAdminsExempt': 1})
    ok(st == 200 and e['limits'] == LIMIT_NOW, 'The limits are reset to the defaults (pacing stays off). Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/chats/delete', {'all': True})
    ok(st == 200, "The administrator's cap-check chats are deleted again. Actual %d %r" % (st, e))
    st, _, lim = jreq('POST', '/api/ai/admin/limits', CAPS_RELAXED)
    ok(st == 200 and all(lim.get('limits', {}).get(k) == v for k, v in CAPS_RELAXED.items()),
       'The administrator raises the per-user AI call caps for the rest of this check (v1.0). Actual %d %r' % (st, lim))
    # -- v1.9: a connection can be switched off and on again; off keeps everything but the features on it cannot run --
    for bad in ({'id': CONN}, {'enabled': False}, {'id': CONN, 'enabled': 'no'}, {'id': 0, 'enabled': False}, {'id': CONN, 'enabled': False, 'x': 1}):
        st, _, e = jreq('POST', '/api/ai/admin/connections/enabled', bad)
        ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.badRequest', 'v1.9: connections/enabled with the body %r -> 400 ai.badRequest. Actual %d %r' % (bad, st, e))
    st, _, e = jreq('POST', '/api/ai/admin/connections/enabled', {'id': 987654, 'enabled': False})
    ok(st == 404 and isinstance(e, dict) and e.get('code') == 'ai.notFound', 'v1.9: an unknown connection id -> 404 ai.notFound. Actual %d %r' % (st, e))
    st, _, cfg = jreq('GET', '/api/ai/admin/settings')
    rev_before = [c['rev'] for c in cfg['connections']]
    st, _, e = jreq('POST', '/api/ai/admin/connections/enabled', {'id': CONN, 'enabled': False})
    off = e.get('settings', {}) if isinstance(e, dict) else {}
    ok(st == 200 and [c['enabled'] for c in off.get('connections', [])] == [False] and [c['rev'] for c in off.get('connections', [])] == rev_before
       and [p['model'] for p in off.get('pool', [])] == ['demo-chat-small'],
       'v1.9: switching the connection off answers the settings; the revision and the pool model are kept. Actual %d %r' % (st, e))
    st, _, m = jreq('GET', '/api/ai/admin/models?refresh=1')
    mc = [c for c in m.get('connections', []) if c['id'] == CONN] if isinstance(m, dict) else []
    ok(st == 200 and len(mc) == 1 and mc[0].get('enabled') is False and mc[0].get('listed') is False and mc[0].get('models') == [] and mc[0].get('error') is None,
       'v1.9: an off connection is listed without models and without a call to the provider. Actual %d %r' % (st, mc))
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'})
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'ai.disabled',
       'v1.9: AI Chat while the only connection is off -> 403 ai.disabled (no slot resolves, so AI is effectively off; ai.connectionOff needs a second working connection). Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/admin/enable', {'enabled': True, 'default': {'connectionId': CONN, 'model': 'demo-chat-small'}})
    ok(st == 409 and isinstance(e, dict) and e.get('code') == 'ai.connectionOff', 'v1.9: picking a default model on an off connection -> 409 ai.connectionOff. Actual %d %r' % (st, e))
    st, _, v = jreq('POST', '/api/ai/admin/connections/test', {'id': CONN})
    ok(st == 200, 'v1.9: the connection test still works on an off connection. Actual %d %r' % (st, v))
    st, _, e = jreq('POST', '/api/ai/admin/connections/enabled', {'id': CONN, 'enabled': False})
    ok(st == 200 and [c['enabled'] for c in e['settings']['connections']] == [False], 'v1.9: switching an off connection off again is a no-op (200). Actual %d' % st)
    st, _, e = jreq('POST', '/api/ai/admin/connections/enabled', {'id': CONN, 'enabled': True})
    on = e.get('settings', {}) if isinstance(e, dict) else {}
    ok(st == 200 and [c['enabled'] for c in on.get('connections', [])] == [True] and on.get('enabled') is True and on.get('state') == 'on',
       'v1.9: switching the connection on again restores everything. Actual %d %r' % (st, e))
    st, _, m = jreq('GET', '/api/ai/admin/models?refresh=1')
    ok(st == 200 and any(c['id'] == CONN and c.get('enabled') is True and c['listed'] is True and 'demo-chat-small' in [x['id'] for x in c['models']]
                         for c in m.get('connections', [])),
       'v1.9: the models of the connection are listed again. Actual %d' % st)
    state = admin_state()
    svc = state.get('aiService') or {}
    ok(state.get('aiAvailable') is True and svc.get('connected') is True and svc.get('enabled') is True
       and svc.get('version') == code_version.group(1) and svc.get('stopped') is False,
       'Right after enabling (ai-service reports at once): /api/auth/state says aiAvailable true, aiService connected and enabled, '
       'version %s. Actual %r' % (code_version.group(1), state))
    ok(users_list().get('aiAvailable') is True, 'GET /api/users: aiAvailable true once the AI+ service is on')
    st, _, s1 = jreq('GET', '/api/ai/status')
    ok(st == 200 and s1['enabled'] is True and s1['allowed'] is True and s1['suspended'] is False and s1['configured'] is True,
       'GET /api/ai/status: enabled and allowed for the administrator. Actual %r' % s1)
    seen_by_stub = len(stub_requests())
    st, _, cfg = jreq('GET', '/api/ai/admin/settings')
    c0 = cfg['connections'][0]
    st, _, e = jreq('POST', '/api/ai/admin/connections/save',
                    {'id': c0['id'], 'rev': c0['rev'], 'name': c0['name'], 'provider': 'openai', 'baseUrl': 'http://ai-stub:9001/v1'})
    ok(st == 409 and e.get('code') == 'ai.keyReuseConfirm' and e.get('host') == 'ai-stub:9001',
       'v1.3: a new address with the saved key kept -> 409 ai.keyReuseConfirm naming the new host (plain http is not refused). Actual %d %r' % (st, e))
    st, _, cfg = jreq('GET', '/api/ai/admin/settings')
    ok(st == 200 and cfg['connections'][0]['baseUrl'] == 'http://ai-stub:9000/v1' and cfg['connections'][0]['rev'] == c0['rev']
       and cfg['enabled'] is True and cfg['connections'][0]['keys']['apiKey']['set'] is True,
       'The refused update changed nothing (same address, still enabled, key kept)')
    time.sleep(1)
    ok(len(stub_requests()) == seen_by_stub, 'The provider received no request because of the refused update')

    # -- A2 Users with and without the AI+ service --
    st, _, us = jreq('POST', '/api/users/create', {'username': EM('sam'), 'password': 'sam-initial-2026', 'role': 'user', 'banks': 'all', 'ai': True})
    ok(st == 200, 'With AI+ available the administrator creates sam with the AI+ service. Actual %d %r' % (st, us))
    rows = user_rows()
    ok(rows['sam']['ai'] is True and rows['kim']['ai'] is False and rows['sam']['aiSuspended'] is False,
       'GET /api/users shows the AI+ service of each user (sam on, kim off; nobody suspended)')
    SAM_ID = rows['sam']['id']
    SAM = sign_in_new_user('sam', 'sam-initial-2026', 'sam-stack-2026')
    KIM = sign_in_new_user('kim', 'kim-initial-2026', 'kim-stack-2026')
    # v2.6: display names. The admin list carries them; POST /api/auth/name changes one, refuses an @ and a taken name (any case)
    ok(user_rows()['sam']['displayName'] == 'Sam' and user_rows()['kim']['displayName'] == 'Kim',
       'v2.6: GET /api/users shows the display names chosen at the first sign-in. Actual %r' % [user_rows()[h]['displayName'] for h in ('sam', 'kim')])
    st, _, e = jreq('POST', '/api/auth/name', {'displayName': 'Sam Two'}, headers={'Cookie': SAM})
    ok(st == 200 and e['user']['displayName'] == 'Sam Two', 'v2.6: POST /api/auth/name changes the display name. Actual %d %r' % (st, e))
    for body, want, what in (({'displayName': 'a@b'}, 400, 'an @'), ({'displayName': '   '}, 400, 'only spaces'),
                             ({'displayName': 'x' * 21}, 400, '21 characters'), ({'displayName': 'KIM'}, 409, 'a name taken by kim (other case)')):
        st, _, e = jreq('POST', '/api/auth/name', body, headers={'Cookie': SAM})
        ok(st == want, 'v2.6: POST /api/auth/name with %s -> %d. Actual %d %r' % (what, want, st, e))
    st, _, e = jreq('POST', '/api/auth/name', {'displayName': 'Sam'}, headers={'Cookie': SAM})
    ok(st == 200 and e['user']['displayName'] == 'Sam', 'v2.6: sam takes the name Sam back. Actual %d %r' % (st, e))
    st, _, j = jreq('GET', '/api/auth/state', headers={'Cookie': SAM})
    ok(st == 200 and j['user']['aiAllowed'] is True and j.get('aiAvailable') is True
       and list(j.keys()) == ['user', 'library', 'categories', 'saved', 'study', 'prefs', 'aiAvailable', 'session', 'logVisits', 'push', 'version', 'now']
       and j['session'] == {'rule': 'remember', 'idleSecs': 2592000, 'hardEndsAt': None, 'hardEndsIn': None} and j['logVisits'] is False,
       'sam: aiAllowed and aiAvailable in the sign-in state, the remember session rule (30 days, no hard end), no aiService '
       '(administrators only). Actual %d %r' % (st, j))

    s = Stream('/api/ai/send', {'chatId': None, 'text': QUESTION}, SAM)
    s.run()
    names = s.names()
    term = s.terminal()
    ok(s.status == 200 and 'text/event-stream' in s.ctype, 'sam: POST /api/ai/send streams. Actual %r %r %r' % (s.status, s.ctype, s.raw[:200]))
    ok(names[:1] == ['start'] and names.count('delta') >= 1 and term is not None and term[1] == 'done',
       'sam: events start, delta…, done. Actual %r %r' % (names, s.error))
    ok(isinstance(term[2].get('tokensIn'), int) and isinstance(term[2].get('tokensOut'), int), 'done carries the token counts. Actual %r' % term[2])
    start = s.events[0][2]
    ok(list(start.keys()) == CHAT_START_KEYS and start['free'] is False and start['newChat'] is True and start['mode'] == 'send'
       and start['parentId'] == start['userMessageId'] and start['userParentId'] is None,
       'start carries free (false for a normal chat), chatKind (v0.9) and the branch fields mode / parentId / userParentId (v1.3). Actual %r' % start)
    ok(b'demo-chat-small' not in s.raw and b'Demo provider' not in s.raw,
       'sam: the start frame and the stream name no model and no connection (v1.3)')
    ok(ANSWER_WORDS in answer_of(s), "Without lang the answer is in English (the stub's made-up English answer)")
    chat_id = start['chatId']
    # v1.3: a global feature switch applies to normal users only; administrators are not affected
    st, _, cfg = jreq('POST', '/api/ai/admin/feature-switches', {'chat': False})
    cfg = cfg.get('settings', cfg) if isinstance(cfg, dict) else {}
    ok(st == 200 and cfg.get('featureSwitches', {}).get('chat') is False and cfg['featureSwitches']['hint'] is True,
       'The administrator switches AI Chat off for everyone. Actual %d %r' % (st, cfg.get('featureSwitches')))
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'ai.featureOff' and e.get('feature') == 'chat',
       'sam is refused with 403 ai.featureOff (feature chat) while the switch is off. Actual %d %r' % (st, e))
    sam_f = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})[2].get('features', {})
    adm_f = jreq('GET', '/api/ai/status')[2].get('features', {})
    ok(sam_f.get('chat') is False and sam_f.get('hint') is True and adm_f.get('chat') is False and adm_f.get('hint') is True,
       "v1.9: the status says chat off for sam and for the administrator too (the global switches apply to administrators). Actual %r %r" % (sam_f, adm_f))
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'})
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'ai.featureOff' and e.get('feature') == 'chat',
       'v1.9: the administrator is refused with 403 ai.featureOff (feature chat) while the switch is off. Actual %d %r' % (st, e))
    st, _, cfg = jreq('POST', '/api/ai/admin/feature-switches', {'chat': True})
    ok(st == 200 and jreq('GET', '/api/ai/status', headers={'Cookie': SAM})[2].get('features', {}).get('chat') is True
       and jreq('GET', '/api/ai/status')[2].get('features', {}).get('chat') is True,
       'Switched on again, sam and the administrator have AI Chat back. Actual %d' % st)
    # v1.9: hint and explain are separate global switches (they were paired before)
    st, _, cfg = jreq('POST', '/api/ai/admin/feature-switches', {'hint': False})
    fs = (cfg.get('settings', cfg) if isinstance(cfg, dict) else {}).get('featureSwitches', {})
    sam_f = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})[2].get('features', {})
    adm_f = jreq('GET', '/api/ai/status')[2].get('features', {})
    ok(st == 200 and fs.get('hint') is False and fs.get('explain') is True and sam_f.get('hint') is False and sam_f.get('explain') is True
       and adm_f.get('hint') is False and adm_f.get('explain') is True,
       'v1.9: switching hint off leaves explain on (no pairing), for sam and for the administrator. Actual %d %r %r %r' % (st, fs, sam_f, adm_f))
    st, _, cfg = jreq('POST', '/api/ai/admin/feature-switches', {'explain': False})
    fs = (cfg.get('settings', cfg) if isinstance(cfg, dict) else {}).get('featureSwitches', {})
    ok(st == 200 and fs.get('hint') is False and fs.get('explain') is False, 'v1.9: explain moves alone as well. Actual %d %r' % (st, fs))
    st, _, cfg = jreq('POST', '/api/ai/admin/feature-switches', {'hint': True, 'explain': True})
    fs = (cfg.get('settings', cfg) if isinstance(cfg, dict) else {}).get('featureSwitches', {})
    ok(st == 200 and all(fs.get(k) is True for k in ('chat', 'hint', 'explain', 'summary', 'assess', 'generate', 'import')),
       'v1.9: all seven feature switches are on again. Actual %d %r' % (st, fs))
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and [c['id'] for c in chats['chats']] == [chat_id], 'sam: GET /api/ai/chats lists the one chat. Actual %r' % chats)
    ok(list(chats['chats'][0].keys()) == CHAT_KEYS,
       'The chat summary carries no mode (free mode is a state of the administrator, not of a chat). Actual %r' % chats['chats'][0])
    st, _, ch = jreq('GET', '/api/ai/chat?id=%d' % chat_id, headers={'Cookie': SAM})
    ok(st == 200 and [m['role'] for m in ch['messages']] == ['user', 'assistant'] and ch['messages'][1]['status'] == 'done',
       'sam: the chat holds the question and the finished answer')

    # The reply language is the one of "lang" (the Settings language), not the language of the question
    asked = {}
    for lang, check, what in (('ja', kana, 'Japanese (kana)'), ('zh-CN', lambda t: han(t) and not kana(t), 'Chinese'),
                              ('en', lambda t: ANSWER_WORDS in t, 'English')):
        sl = Stream('/api/ai/send', {'chatId': chat_id, 'text': QUESTION, 'lang': lang}, SAM)
        sl.run()
        term = sl.terminal()
        ok(sl.status == 200 and term is not None and term[1] == 'done' and check(answer_of(sl)),
           'sam: the English question with lang %r is answered in %s. Actual %r %r' % (lang, what, sl.names(), answer_of(sl)[:40]))
        asked[lang] = sl.events[0][2]['userMessageId']
    count = len(jreq('GET', '/api/ai/chat?id=%d' % chat_id, headers={'Cookie': SAM})[2]['messages'])
    for bad in ('fr', 5):
        st, _, e = jreq('POST', '/api/ai/send', {'chatId': chat_id, 'text': QUESTION, 'lang': bad}, headers={'Cookie': SAM})
        ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.badRequest', 'sam: lang %r → 400 ai.badRequest. Actual %d %r' % (bad, st, e))
    ok(len(jreq('GET', '/api/ai/chat?id=%d' % chat_id, headers={'Cookie': SAM})[2]['messages']) == count,
       'The refused sends saved no message (still %d messages)' % count)
    st, _, sg = jreq('POST', '/api/ai/memories/suggest', {'messageId': asked['ja'], 'lang': 'ja'}, headers={'Cookie': SAM})
    ok(st == 200 and isinstance(sg, dict) and kana(sg.get('suggestion', '')),
       'sam: a memory suggestion with lang ja is written in Japanese. Actual %d %r' % (st, sg))
    st, _, e = jreq('POST', '/api/ai/memories/suggest', {'messageId': asked['ja'], 'lang': 'fr'}, headers={'Cookie': SAM})
    ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.badRequest', 'sam: a memory suggestion with lang fr → 400 ai.badRequest. Actual %d %r' % (st, e))

    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION}, headers={'Cookie': KIM})
    ok(st == 403 and e.get('code') == 'ai.notAllowed', 'kim (no AI+ service): POST /api/ai/send → 403 ai.notAllowed. Actual %d %r' % (st, e))
    st, _, e = jreq('GET', '/api/ai/chats', headers={'Cookie': KIM})
    ok(st == 200 and e == {'chats': []}, 'kim: GET /api/ai/chats → 200 with no chats. Actual %d %r' % (st, e))
    st, _, e = jreq('GET', '/api/ai/admin/users', headers={'Cookie': KIM})
    ok(st == 403 and e.get('code') == 'ai.adminOnly', 'kim: an administrator route → 403 ai.adminOnly. Actual %d %r' % (st, e))

    def log_messages():
        st, _, lg = jreq('GET', '/api/logs')
        return [l['message'] for l in lg['lines']] if st == 200 else []

    st, _, e = jreq('GET', '/api/ai/chat?id=%d' % chat_id)
    ok(st == 404 and e.get('code') == 'ai.notFound', "admin: sam's chat through the user route → 404 (user routes are scoped). Actual %d" % st)
    st, _, au = jreq('GET', '/api/ai/admin/users')
    listed = {handle_of(u['username']): u for u in au['users']} if st == 200 else {}
    ok('sam' in listed and listed['sam']['ai'] is True and listed['sam']['chats'] == 1 and 'kim' not in listed,
       'admin: the AI users list has sam (AI+ service, 1 chat) and not kim. Actual %r' % sorted(listed))
    ok(all(admin_row_keys_ok(u, True) for u in au['users']) and listed['sam']['suspended'] is False,
       'admin: the AI users rows carry suspended (false for sam). Actual %r' % listed.get('sam'))
    # v1.0: the per-user call counts of the three views agree (sam made 5 counted calls above: the first chat, three
    # language chats and one memory suggestion; refused sends are not counted)
    calls = listed['sam'].get('calls', {})
    ok(list(calls.keys()) == ['used', 'blocked'] and list(calls['used'].keys()) == ['minute', 'hour', 'day']
       and calls['blocked'] is None and calls['used']['day'] == 5 and calls['used']['hour'] == 5,
       "admin: sam's row carries calls {used {minute, hour, day}, blocked} (5 today, nothing blocked; no caps in the row). Actual %r" % calls)
    st, _, one = jreq('GET', '/api/ai/admin/user?id=%d' % SAM_ID)
    ok(st == 200 and one.get('user', {}).get('calls', {}).get('used', {}).get('day') == 5, "admin: the one-user view (user.calls) carries the same calls. Actual %r" % one.get('user'))
    st, _, ss = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(st == 200 and status_keys_ok(list(ss.keys()), True) and list(ss['calls'].keys()) == ['used', 'caps', 'blocked']
       and ss['calls']['used']['day'] == 5 and ss['calls']['caps'] == {'minute': 100, 'hour': 2000, 'day': 20000}
       and ss['calls']['blocked'] is None,
       "sam: GET /api/ai/status carries calls {used, caps, blocked} (5 today; the caps of the limits). Actual %d %r" % (st, ss.get('calls')))
    st, _, usage0 = jreq('GET', '/api/ai/admin/usage?days=30')
    sam_row = next((u for u in usage0.get('byUser', []) if u.get('userId') == SAM_ID), {}) if st == 200 else {}
    ok(sam_row.get('today') == 5 and all(isinstance(u.get('today'), int) for u in usage0['byUser'] if u.get('userId') is not None)
       and all('today' not in u for u in usage0['byUser'] if u.get('userId') is None),
       "admin: GET /api/ai/admin/usage byUser rows carry today (sam 5; none on the anonymised row). Actual %r" % sam_row)
    st, _, au = jreq('GET', '/api/ai/admin/user?id=%d' % SAM_ID)
    ok(st == 200 and [c['id'] for c in au['chats']] == [chat_id], "admin: sam's chats in the read-only view. Actual %d" % st)
    views = sum('viewed an AI chat of user' in l for l in log_messages())
    st, _, e = jreq('GET', '/api/ai/admin/chat?user=%d&id=%d' % (KIM_ID, chat_id))
    ok(st == 404, "admin: sam's chat named as kim's → 404. Actual %d" % st)
    st, _, e = jreq('GET', '/api/ai/admin/chat?user=%d&id=%d' % (SAM_ID, chat_id))
    ok(st == 200 and len(e['messages']) == count, "admin: sam's chat with sam's id → 200 (%d messages). Actual %d" % (count, st))
    lines = log_messages()
    ok(any('viewed the AI chats and memories of user "sam@example.com"' in l for l in lines), 'The System log has the audit line of the view of sam')
    ok(sum('viewed an AI chat of user' in l for l in lines) == views + 1, 'The refused pair wrote no audit line; the allowed view wrote one')

    st, _, e = jreq('POST', '/api/ai/send', {'chatId': chat_id, 'text': 'One more question'}, headers={'Cookie': SAM, 'Origin': 'https://evil.example.com'})
    ok(st == 403 and e.get('code') == 'auth.guard', 'sam: POST /api/ai/send with a foreign Origin → 403 auth.guard. Actual %d %r' % (st, e))

    # Free mode (switched by administrators only, A12 / A13): a state of the user (freeMode in the status), not of a chat;
    # POST /api/ai/free is the administrator's own switch. While it is on every send of that user, in any chat, is free; a
    # `free` in a send body is ignored.
    def free(on, cookie=None):
        return jreq('POST', '/api/ai/free', {'free': on}, headers={'Cookie': cookie} if cookie else None)

    st, _, e = free(True)
    ok(st == 200 and e == {'free': True}, 'admin: POST /api/ai/free {"free": true} → 200 {"free": true}. Actual %d %r' % (st, e))
    st, _, ss = jreq('GET', '/api/ai/status')
    ok(st == 200 and ss.get('freeMode') is True, 'admin: GET /api/ai/status says freeMode true. Actual %r' % ss)
    fs = Stream('/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'}, COOKIE)
    fs.run()
    term = fs.terminal()
    ok(fs.status == 200 and fs.names()[:1] == ['start'] and fs.events[0][2].get('free') is True and term is not None and term[1] == 'done',
       'admin (free mode on): a new chat is answered in free mode (start.free true) and finishes. Actual %r %r' % (fs.names(), fs.raw[:200]))
    free_id = fs.events[0][2]['chatId']
    st, _, ac = jreq('GET', '/api/ai/chats')
    ok(st == 200 and [list(c.keys()) for c in ac['chats'] if c['id'] == free_id] == [CHAT_KEYS],
       'admin: GET /api/ai/chats lists that chat without a mode. Actual %r' % ac)
    st, _, e = free(False)
    ok(st == 200 and e == {'free': False}, 'admin: POST /api/ai/free {"free": false} → 200. Actual %d %r' % (st, e))
    # v3.6: the admin route sets the free mode of any account by id, sam's too (on, seen in his status, off again)
    for on in (True, False):
        st, _, e = jreq('POST', '/api/ai/admin/free', {'userId': SAM_ID, 'free': on})
        ok(st == 200 and e['user'].get('freeMode') is on, 'admin: POST /api/ai/admin/free %s for sam → 200. Actual %d %r' % (on, st, e))
        st, _, ss = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
        ok(st == 200 and ss.get('freeMode') is on and ss['calls'].get('chatExempt', False) is on,
           'sam: GET /api/ai/status says freeMode %s and calls.chatExempt with it. Actual %r' % (on, ss))
    st, _, e = jreq('POST', '/api/ai/admin/free', {'userId': SAM_ID, 'free': True}, headers={'Cookie': SAM})
    ok(st == 403, 'sam: POST /api/ai/admin/free → 403. Actual %d %r' % (st, e))
    fs = Stream('/api/ai/send', {'chatId': free_id, 'text': 'And one more?', 'lang': 'en', 'free': True}, COOKIE)
    fs.run()
    term = fs.terminal()
    ok(fs.status == 200 and fs.events and fs.events[0][2].get('free') is False and term is not None and term[1] == 'done',
       'admin (free mode off): the same chat is answered normally; a free in the body is ignored (start.free false). Actual %r' % fs.names())
    for bad in ({}, {'free': 'true'}, {'free': True, 'id': free_id}):
        st, _, e = jreq('POST', '/api/ai/free', bad)
        ok(st == 400 and isinstance(e, dict) and e.get('code') == 'ai.badRequest', 'admin: POST /api/ai/free %r → 400 ai.badRequest. Actual %d %r' % (bad, st, e))
    st, _, e = jreq('POST', '/api/ai/chats/free', {'id': free_id, 'free': True})
    ok(st == 404, 'The per-chat route POST /api/ai/chats/free is gone (404). Actual %d %r' % (st, e))
    st, _, e = free(True, SAM)
    ok(st == 403 and isinstance(e, dict) and e.get('code') == 'ai.adminOnly', 'sam (not an administrator): POST /api/ai/free → 403 ai.adminOnly. Actual %d %r' % (st, e))
    fs = Stream('/api/ai/send', {'chatId': chat_id, 'text': QUESTION, 'lang': 'en', 'free': True}, SAM)
    fs.run()
    term = fs.terminal()
    ok(fs.status == 200 and fs.events and fs.events[0][2].get('free') is False and term is not None and term[1] == 'done',
       'sam: a free in the send body is ignored (start.free false, a normal answer). Actual %r %r' % (fs.names(), fs.raw[:200]))
    st, _, ss = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(st == 200 and ss.get('freeMode') is False, 'sam: GET /api/ai/status says freeMode false. Actual %r' % ss)
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and [c['id'] for c in chats['chats']] == [chat_id], 'sam still has the one chat. Actual %r' % chats)

    # -- A5 Study answers (v0.9): hints, explanations and summaries of sam's own made-up banks --
    # sam may import banks (canManageBanks); lee has the AI+ feature but sees no bank at all
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'canManageBanks': True})
    ok(st == 200, 'admin lets sam manage banks (needed to import the made-up study banks). Actual %d' % st)
    # v1.6: sam sees every bank but has no download right yet -> 403; with the right -> 200; the user row carries the flag
    st, _, _ = req('GET', '/api/banks/download?id=%s&format=xlsx' % GARDEN_ID, {'Cookie': SAM})
    ok(st == 403, 'v1.6: sam without the download right gets 403. Actual %d' % st)
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'canDownloadBanks': 'yes'})
    ok(st == 400, 'v1.6: canDownloadBanks must be a boolean (400). Actual %d' % st)
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'canDownloadBanks': True})
    ok(st == 200 and user_rows()['sam']['canDownloadBanks'] is True, 'v1.6: admin gives sam the download right. Actual %d' % st)
    st, _, b = req('GET', '/api/banks/download?id=%s&format=xlsx' % GARDEN_ID, {'Cookie': SAM})
    ok(st == 200 and b[:2] == b'PK', 'v1.6: sam with the right downloads the bank. Actual %d' % st)
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'canDownloadBanks': False})
    ok(st == 200 and user_rows()['sam']['canDownloadBanks'] is False, 'v1.6: the right is withdrawn again. Actual %d' % st)
    st, _, _ = jreq('POST', '/api/users/create', {'username': EM('lee'), 'password': 'lee-initial-2026', 'role': 'user', 'banks': [], 'ai': True})
    ok(st == 200, 'admin creates lee with the AI+ feature and no bank. Actual %d' % st)
    LEE = sign_in_new_user('lee', 'lee-initial-2026', 'lee-stack-2026')

    def sam_import(path, name):
        data = open(path, 'rb').read()
        st, _, b = req('POST', '/api/upload', {'Cookie': SAM, 'Content-Type': 'application/octet-stream', 'X-Filename': name,
                                               'X-Bank-Target': 'new'}, data)
        pv = json.loads(b) if st == 200 else {}
        ok(st == 200 and pv.get('token'), 'sam uploads %s. Actual %d %r' % (name, st, b[:120]))
        st, _, c = jreq('POST', '/api/import/confirm', {'token': pv['token']}, headers={'Cookie': SAM})
        ok(st == 200, 'sam confirms the import of %s. Actual %d' % (name, st))

    sam_import(LEAKS_XLSX, 'leaks.xlsx')
    sam_import(CAP_XLSX, 'cap.xlsx')
    ADMIN_Q = bank_size()          # the administrator sees every bank: the 5 garden questions and sam's 83
    st, _, bank = jreq('GET', '/api/bank', headers={'Cookie': SAM})
    sam_q = bank['questions'] if st == 200 else []
    by_stem = lambda mark: [q for q in sam_q if mark in q['stem']]
    caps = sorted(by_stem('Capcheck question'), key=lambda q: int(re.search(r'question (\d+)', q['stem']).group(1)))
    leak_single, leak_hot, slow_q = by_stem('LEAKCHECK one')[0], by_stem('LEAKCHECK two')[0], by_stem('LEAKCHECK slow')[0]
    ok(len(caps) == 80 and leak_single['kind'] == 'single' and leak_hot['kind'] == 'hotspot',
       'sam sees the 80 + 3 made-up study questions (a single choice and a hotspot among them). Actual %d, %r' % (len(caps), leak_hot['kind']))
    ok(all(q['answer'] == ['A'] for q in caps), 'The made-up cap questions all have the answer A')

    # Nginx allows one start per 3 s and session cookie (burst 10, zone aisend): every ask of this section keeps that pace
    paced = {}

    def pace(cookie):
        wait = paced.get(cookie, 0) + 3.2 - time.time()
        if wait > 0:
            time.sleep(wait)
        paced[cookie] = time.time()

    T = lambda s: json.loads(s.raw) if s.status != 200 else None          # the JSON body of a refused ask
    DONE_TAIL = ['kind', 'questionId', 'questionNo', 'source', 'recordId', 'sample', 'lang']
    SESSION_K, STARTED = uuid.uuid4().hex, int(time.time())

    def study(body, cookie=None):
        pace(cookie or SAM)
        s = Stream('/api/ai/study/ask', body, cookie or SAM)
        s.run()
        return s

    def hint_body(q, no, **extra):
        return dict({'kind': 'hint', 'mode': 'practice', 'key': SESSION_K, 'startedAt': STARTED, 'questionId': q['id'], 'no': no,
                     'qlang': 'en', 'lang': 'en', 'source': 'practice'}, **extra)

    def saved(query, cookie=None):
        return jreq('GET', '/api/ai/study/saved?' + query, headers={'Cookie': cookie or SAM})

    chats_before = len(jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})[2]['chats'])
    # 1. A hint and an explanation in the practice of session K
    h1 = study(hint_body(caps[0], 1))
    ok(h1.status == 200 and h1.names()[:1] == ['start'] and h1.names().count('delta') >= 1 and h1.terminal() is not None and h1.terminal()[1] == 'done',
       'sam: a hint streams start, delta…, done. Actual %r %r %r' % (h1.status, h1.names(), h1.raw[:200]))
    st1 = h1.events[0][2]
    ok(list(st1.keys()) == START_KEYS + DONE_TAIL + ['shared'] and st1['shared'] is False and st1['chatKind'] == 'practice' and st1['kind'] == 'hint' and st1['newChat'] is True
       and st1['source'] == 'practice' and st1['questionId'] == caps[0]['id'] and st1['questionNo'] == 1 and st1['recordId'] is None
       and st1['sample'] is None and st1['lang'] == 'en' and st1['free'] is False and st1['retry'] is False,
       'The hint start frame: the v0.8 keys, chatKind practice, then kind, questionId, questionNo, source, recordId, sample, lang, shared (v1.3). Actual %r' % st1)
    ok(re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d', st1['chatTitle']) is not None,
       'The practice chat is titled with the start minute (no suffix stored). Actual %r' % st1['chatTitle'])
    hint_text = answer_of(h1)
    ok('Knowledge points' in hint_text and not re.search(r'\b[A-D]\.', hint_text), 'The hint is the stub hint (a knowledge-points list, no option letter)')
    STUDY_CHAT = st1['chatId']
    st, _, sv = saved('mode=practice&key=%s&source=practice&question=%s&kind=hint' % (SESSION_K, caps[0]['id']))
    ok(st == 200 and sv['chatId'] == STUDY_CHAT and sv['latest']['status'] == 'done' and sv['latest']['content'] == hint_text
       and sv['latest']['kind'] == 'hint' and sv['latest']['questionNo'] == 1 and sv['lastGood'] is None,
       'GET /api/ai/study/saved finds the hint (done, lastGood null). Actual %d %r' % (st, sv))
    ok(list(sv['latest'].keys()) == ['messageId', 'kind', 'questionId', 'questionNo', 'source', 'status', 'error', 'truncated', 'content',
                                     'lang', 'createdAt', 'finishedAt'], 'The saved answer has the StudyAnswer keys in order. Actual %r' % list(sv['latest'].keys()))
    e1 = study(dict(hint_body(caps[0], 1), kind='explain'))
    ok(e1.status == 200 and e1.terminal()[1] == 'done' and e1.events[0][2]['chatId'] == STUDY_CHAT and e1.events[0][2]['newChat'] is False
       and e1.events[0][2]['kind'] == 'explain' and answer_of(e1).startswith('**Answer: A**'),
       'sam: the explanation lands in the same chat and starts with the answer key. Actual %r %r' % (e1.names(), answer_of(e1)[:40]))
    st, _, sv = saved('mode=practice&key=%s&source=practice&question=%s&kind=explain' % (SESSION_K, caps[0]['id']))
    ok(st == 200 and sv['latest']['content'] == answer_of(e1) and sv['latest']['kind'] == 'explain', 'The saved lookup finds the explanation. Actual %d' % st)
    h1b = study(hint_body(caps[0], 1))
    st, _, sv = saved('mode=practice&key=%s&source=practice&question=%s&kind=hint' % (SESSION_K, caps[0]['id']))
    ok(h1b.terminal()[1] == 'done' and sv['latest']['messageId'] == h1b.events[0][2]['assistantMessageId'] and sv['lastGood'] is None,
       'Regenerating a hint: the newest answer is the latest, lastGood stays null while it is done')
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    study_chats = [c for c in chats['chats'] if c['kind'] != 'chat']
    ok(st == 200 and len(chats['chats']) == chats_before + 1 and [c['id'] for c in study_chats] == [STUDY_CHAT]
       and list(chats['chats'][0].keys()) == CHAT_KEYS and study_chats[0]['kind'] == 'practice' and study_chats[0]['messageCount'] == 6
       and study_chats[0]['recordId'] is None,
       'GET /api/ai/chats: one chat of kind practice for the whole session (3 pairs), recordId null. Actual %r' % study_chats)

    # 2. A hint that gives the answer away is withheld (the stub leaks for [leak]); the hint of a hotspot too
    for q, what in ((leak_single, 'single choice'), (leak_hot, 'hotspot')):
        lk = study(hint_body(q, 3))
        term = lk.terminal()
        ok(lk.status == 200 and term is not None and term[1] == 'error' and term[2].get('code') == 'ai.hintLeak' and term[2].get('withdraw') is True,
           'A leaking %s hint ends with error ai.hintLeak, withdraw true. Actual %r %r' % (what, lk.names(), term))
        st, _, sv = saved('mode=practice&key=%s&source=practice&question=%s&kind=hint' % (SESSION_K, q['id']))
        ok(st == 200 and sv['latest']['status'] == 'error' and sv['latest']['content'] == '' and sv['latest']['error'] == 'ai.hintLeak' and sv['lastGood'] is None,
           'The saved latest of the withheld %s hint has an empty content and the error. Actual %r' % (what, sv))
        ok(not any(b'answer is B' in b or b'Statement 2' in b for b in (lk.raw,)), 'No byte of the withheld %s hint reached sam' % what)

    # 3. Hints are for the practice only
    pace(SAM)
    st, _, e = jreq('POST', '/api/ai/study/ask', dict(hint_body(caps[0], 1), mode='exam', source='result', recordId=1), headers={'Cookie': SAM})
    ok(st == 400 and e.get('code') == 'ai.badRequest', 'A hint with mode exam → 400 ai.badRequest. Actual %d %r' % (st, e))

    # 4. One answer at a time: a running hint, then an explanation of another question of the session
    pace(SAM)
    slow_h = Stream('/api/ai/study/ask', hint_body(slow_q, 4), SAM)
    slow_h.start()
    ok(slow_h.started.wait(30) and slow_h.names()[:1] == ['start'], 'sam: a slow hint has started. Actual %r %r' % (slow_h.names(), slow_h.raw[:200]))
    pace(SAM)
    st, _, e = jreq('POST', '/api/ai/study/ask', dict(hint_body(caps[1], 2), kind='explain'), headers={'Cookie': SAM})
    run = e.get('running') if isinstance(e, dict) else None
    ok(st == 409 and e.get('code') == 'ai.busy' and isinstance(run, dict) and run.get('kind') == 'hint' and run.get('chatId') == STUDY_CHAT
       and run.get('questionId') == slow_q['id'] and run.get('chatKind') == 'practice',
       'While a hint runs, an explanation → 409 ai.busy with running (kind hint, this chat). Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/stop', {'chatId': run['chatId']}, headers={'Cookie': SAM})
    ok(st == 200 and e.get('stopped') is True, 'sam stops the running answer (POST /api/ai/stop {chatId}). Actual %d %r' % (st, e))
    slow_h.join(30)
    ok(slow_h.terminal() is not None and slow_h.terminal()[1] == 'stopped', 'The stopped hint ends with a stopped event. Actual %r' % slow_h.names())
    e2 = study(dict(hint_body(caps[1], 2), kind='explain'))
    ok(e2.status == 200 and e2.terminal()[1] == 'done', 'After Stop the explanation starts and finishes. Actual %r %r' % (e2.status, e2.names()))

    # 5. A practice record saved from the same session (key and start time), 12 questions: 4 wrong, 2 unanswered, 6 right
    def mk_results(qs, wrong, blank=()):
        out = []
        for i, q in enumerate(qs):
            if i in blank:
                out.append({'id': q['id'], 'correct': False})
            elif i in wrong:
                out.append({'id': q['id'], 'correct': False, 'answer': ['B']})
            else:
                out.append({'id': q['id'], 'correct': True, 'answer': list(q['answer'])})
        return out

    def save(kind, qs, wrong, blank=(), **tag):
        body = dict({'results': mk_results(qs, wrong, blank), 'sheets': ['Garden'], 'mode': 'all', 'seconds': 30, 'kind': kind}, **tag)
        st, _, a = jreq('POST', '/api/attempt', body, headers={'Cookie': SAM})
        ok(st == 200 and isinstance(a.get('recordId'), int) and list(a.keys())[-1] == 'recordId',
           'sam saves a %s record: the answer ends with recordId. Actual %d %r' % (kind, st, list(a.keys()) if isinstance(a, dict) else a))
        return a['recordId']

    R_PRACTICE = save('practice', caps[:12], {0, 1, 2, 3}, {4, 5}, key=SESSION_K, startedAt=STARTED)
    st, _, recs = jreq('GET', '/api/records', headers={'Cookie': SAM})
    rec = next((r for r in recs['records'] if r['id'] == R_PRACTICE), {})
    ok(st == 200 and rec.get('answered') == 10 and rec.get('detail') is True and re.fullmatch(r'\d{4}-\d\d-\d\d \d\d:\d\d', rec.get('at', '')),
       'The record has its detail and 10 answered questions. Actual %r' % rec)
    st, _, one = jreq('GET', '/api/record?id=%d' % R_PRACTICE, headers={'Cookie': SAM})
    ok(st == 200 and one['record']['sessionKey'] == SESSION_K and one['record']['startedAt'] == STARTED,
       'GET /api/record carries sessionKey and startedAt. Actual %r' % (one.get('record') if isinstance(one, dict) else one))
    pace(SAM)
    summ = Stream('/api/ai/summary/ask', {'recordId': R_PRACTICE, 'lang': 'en'}, SAM)
    summ.run()
    term = summ.terminal()
    ok(summ.status == 200 and summ.names()[:1] == ['start'] and term is not None and term[1] == 'done',
       'sam: the summary of the record streams and finishes. Actual %r %r %r' % (summ.status, summ.names(), summ.raw[:200]))
    ss = summ.events[0][2]
    ok(list(ss.keys()) == START_KEYS + DONE_TAIL and ss['kind'] == 'summary' and ss['chatKind'] == 'summary' and ss['recordId'] == R_PRACTICE
       and ss['sample'] == {'used': 4, 'usable': 4, 'wrong': 4} and ss['questionId'] is None and ss['source'] is None and ss['questionNo'] is None,
       'The summary start frame: sample {used 4, usable 4, wrong 4} (unanswered questions are not counted). Actual %r' % ss)
    ok(ss['chatTitle'] == rec['at'], 'The summary chat is titled with the record time. Actual %r' % ss['chatTitle'])
    summary_text = answer_of(summ)
    ok('Items: 4' in summary_text and summary_text.count('## ') == 4, 'The stub summary has four headings and echoes 4 items. Actual %r' % summary_text[-60:])
    at_digits = re.sub(r'\D', '', rec['at'])
    st, _, sv = jreq('GET', '/api/ai/summary/saved?record=%d&at=%s' % (R_PRACTICE, at_digits), headers={'Cookie': SAM})
    ok(st == 200 and sv['chatId'] == ss['chatId'] and sv['latest']['status'] == 'done' and sv['latest']['content'] == summary_text
       and sv['latest']['recordId'] == R_PRACTICE and sv['latest']['sample'] == {'used': 4, 'usable': 4, 'wrong': 4} and sv['lastGood'] is None
       and list(sv['latest'].keys()) == ['messageId', 'recordId', 'status', 'error', 'truncated', 'content', 'lang', 'createdAt',
                                         'finishedAt', 'sample'],
       'GET /api/ai/summary/saved?record=&at= finds the summary. Actual %d %r' % (st, sv))

    # 6. A record without a wrong answer has nothing to summarise
    R_PERFECT = save('practice', caps[:3], set(), key=uuid.uuid4().hex, startedAt=STARTED)
    pace(SAM)
    st, _, e = jreq('POST', '/api/ai/summary/ask', {'recordId': R_PERFECT, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 409 and e.get('code') == 'ai.noWrong', 'A perfect record → 409 ai.noWrong. Actual %d %r' % (st, e))

    # 7. The 70-question cap end to end: 80 questions, 75 answered wrong
    R_CAP = save('practice', caps, set(range(75)), key=uuid.uuid4().hex, startedAt=STARTED)
    pace(SAM)
    cs = Stream('/api/ai/summary/ask', {'recordId': R_CAP, 'lang': 'en'}, SAM)
    cs.run()
    ok(cs.status == 200 and cs.terminal() is not None and cs.terminal()[1] == 'done'
       and cs.events[0][2]['sample'] == {'used': 40, 'usable': 75, 'wrong': 75} and 'Items: 40' in answer_of(cs),
       'The summary of 75 wrong answers uses 40 (summaryMaxItems, v1.3): sample {40, 75, 75}, the stub saw 40 items. Actual %r %r' % (cs.events[0][2].get('sample') if cs.events else None, answer_of(cs)[-20:]))

    # 8. The record is deleted: its summary chat stays in AI Chat
    st, _, _ = jreq('POST', '/api/records/delete', {'id': R_CAP}, headers={'Cookie': SAM})
    ok(st == 200, 'sam deletes the 80-question record. Actual %d' % st)
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and cs.events[0][2]['chatId'] in [c['id'] for c in chats['chats']], 'The summary chat of the deleted record is still listed')
    pace(SAM)
    st, _, e = jreq('POST', '/api/ai/summary/ask', {'recordId': R_CAP, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 404 and e.get('code') == 'ai.notFound', 'The summary of a deleted record → 404 ai.notFound. Actual %d %r' % (st, e))

    # 9. Results and the record detail: asks with a record id land in the chat of their session
    def ask_record(q, no, rid, mode, key=None, cookie=None, kind='explain'):
        body = {'kind': kind, 'mode': mode, 'questionId': q['id'], 'no': no, 'qlang': 'en', 'lang': 'en', 'source': 'result', 'recordId': rid}
        if key:
            body.update(key=key, startedAt=STARTED)
        return study(body, cookie)

    r1 = ask_record(caps[1], 2, R_PRACTICE, 'practice', key=SESSION_K)
    ok(r1.status == 200 and r1.terminal()[1] == 'done' and r1.events[0][2]['chatId'] == STUDY_CHAT and r1.events[0][2]['source'] == 'result'
       and r1.events[0][2]['recordId'] == R_PRACTICE and r1.events[0][2]['chatKind'] == 'practice',
       'A result-page explanation (key and record id) lands in the practice chat of the session. Actual %r' % (r1.events[0][2] if r1.events else r1.raw[:200]))
    st, _, sv = saved('mode=practice&record=%d&source=result&question=%s&kind=explain' % (R_PRACTICE, caps[1]['id']))
    ok(st == 200 and sv['chatId'] == STUDY_CHAT and sv['latest']['content'] == answer_of(r1),
       'GET /api/ai/study/saved?record= finds the result-page answer. Actual %d %r' % (st, sv))
    r2 = ask_record(caps[0], 1, R_PRACTICE, 'practice')
    ok(r2.status == 200 and r2.terminal()[1] == 'done' and r2.events[0][2]['chatId'] == STUDY_CHAT and r2.events[0][2]['newChat'] is False,
       'The record detail page (record id only) asks into the same practice chat. Actual %r' % (r2.events[0][2] if r2.events else r2.raw[:200]))
    ok('Answer: A' in answer_of(r2), 'The detail explanation starts with the answer key. Actual %r' % answer_of(r2)[:30])
    # An exam record with a key: its asks go to the exam chat
    EXAM_KEY = uuid.uuid4().hex
    R_EXAM = save('exam', caps[:6], {0, 1}, key=EXAM_KEY, startedAt=STARTED)
    x1 = ask_record(caps[0], 1, R_EXAM, 'exam', key=EXAM_KEY)
    ok(x1.status == 200 and x1.terminal()[1] == 'done' and x1.events[0][2]['chatKind'] == 'exam' and x1.events[0][2]['chatId'] != STUDY_CHAT
       and x1.events[0][2]['newChat'] is True and x1.events[0][2]['recordId'] == R_EXAM,
       'An exam result explanation lands in the exam chat (kind exam). Actual %r' % (x1.events[0][2] if x1.events else x1.raw[:200]))
    x2 = ask_record(caps[1], 2, R_EXAM, 'exam')
    ok(x2.status == 200 and x2.events[0][2]['chatId'] == x1.events[0][2]['chatId'] and x2.events[0][2]['newChat'] is False,
       'The detail page of the exam record uses the same exam chat. Actual %r' % x2.names())
    # Refusals
    x3 = ask_record(caps[0], 1, R_EXAM, 'exam', key=SESSION_K)
    ok(x3.status == 404 and T(x3).get('code') == 'ai.notFound', 'A key that is not the record\'s key → 404 ai.notFound. Actual %r %r' % (x3.status, x3.raw[:120]))
    x4 = ask_record(caps[0], 1, R_PRACTICE, 'exam')
    ok(x4.status == 404 and T(x4).get('code') == 'ai.notFound', 'An exam explanation with sam\'s practice record id → 404 ai.notFound. Actual %r %r' % (x4.status, x4.raw[:120]))
    # A record saved without a session key (before v0.9): its own chat, titled with the record time
    R_OLD = save('practice', caps[:4], {0, 1})
    st, _, recs = jreq('GET', '/api/records', headers={'Cookie': SAM})
    old_at = next(r['at'] for r in recs['records'] if r['id'] == R_OLD)
    o1 = ask_record(caps[0], 1, R_OLD, 'practice')
    ok(o1.status == 200 and o1.terminal()[1] == 'done' and o1.events[0][2]['chatKind'] == 'practice' and o1.events[0][2]['chatId'] not in (STUDY_CHAT, x1.events[0][2]['chatId'])
       and o1.events[0][2]['chatTitle'] == old_at and o1.events[0][2]['newChat'] is True,
       'A record without a key gets its own practice chat titled with the record time. Actual %r' % (o1.events[0][2] if o1.events else o1.raw[:200]))
    st, _, sv = saved('mode=practice&record=%d&source=result&question=%s&kind=explain' % (R_OLD, caps[0]['id']))
    ok(st == 200 and sv['chatId'] == o1.events[0][2]['chatId'] and sv['latest']['content'] == answer_of(o1), 'The saved lookup finds the legacy chat answer. Actual %d %r' % (st, sv))

    # 10. Other users
    la = study(hint_body(caps[0], 1), LEE)
    ok(la.status == 404 and T(la).get('code') == 'ai.notFound', 'lee (no bank): a hint about sam\'s question → 404 ai.notFound. Actual %r %r' % (la.status, la.raw[:120]))
    pace(LEE)
    st, _, e = jreq('POST', '/api/ai/summary/ask', {'recordId': R_PRACTICE, 'lang': 'en'}, headers={'Cookie': LEE})
    ok(st == 404 and e.get('code') == 'ai.notFound', 'lee: the summary of sam\'s record id → 404 ai.notFound. Actual %d %r' % (st, e))
    # v2.5: the study assessment of a user with no saved records → 409 ai.assessFew (the stub provider is never called)
    pace(LEE)
    st, _, e = jreq('POST', '/api/ai/assess/ask', {'lang': 'en'}, headers={'Cookie': LEE})
    ok(st == 409 and e.get('code') == 'ai.assessFew', 'lee (AI+, no records): POST /api/ai/assess/ask → 409 ai.assessFew. Actual %d %r' % (st, e))
    # v2.6: GET /api/dashboard: the exact key sets (ranking + wrongTop; the v2.5 "popular" block is gone), and 401 without a cookie
    st, _, d = jreq('GET', '/api/dashboard', headers={'Cookie': LEE})
    ok(st == 200 and sorted(d) == ['ranking', 'wrongTop'] and sorted(d['ranking']) == ['me', 'top', 'users']
       and sorted(d['ranking']['me']) == ['answered', 'correct', 'rank'] and sorted(d['wrongTop']) == ['banks', 'items']
       and d['wrongTop'] == {'items': [], 'banks': []} and d['ranking']['me']['rank'] is None and d['ranking']['me']['answered'] == 0,
       'lee: GET /api/dashboard has the exact key sets (ranking, wrongTop), an unranked me and no wrong answers yet. Actual %d %r' % (st, d))
    ok(all(sorted(r) == ['answered', 'correct', 'name', 'rank', 'self'] for r in d['ranking']['top'])
       and all(sorted(i) == ['attempts', 'bankId', 'questionId', 'wrong'] for i in d['wrongTop']['items'])
       and len(d['ranking']['top']) <= 3 and len(d['wrongTop']['items']) <= 5 and '@' not in json.dumps(d),
       'The dashboard rows have the exact keys, at most 3 ranking rows and 5 wrongTop items, and no "@". Actual %r' % d)
    # sam has wrong answers (the records saved above): wrongTop lists them, most missed first, sam's own questions only
    st, _, ds = jreq('GET', '/api/dashboard', headers={'Cookie': SAM})
    items = ds['wrongTop']['items'] if st == 200 else []
    ok(st == 200 and all(sorted(i) == ['attempts', 'bankId', 'questionId', 'wrong'] for i in items) and len(items) <= 5
       and all(i['wrong'] >= 1 and i['attempts'] >= i['wrong'] for i in items)
       and [i['wrong'] for i in items] == sorted((i['wrong'] for i in items), reverse=True),
       'sam: wrongTop items have the exact keys, wrong >= 1 and are ordered most missed first. Actual %d %r' % (st, ds.get('wrongTop') if st == 200 else ds))
    # v3.5: one board per practised bank (the latest first), each with its own bank's questions; items repeats the first board
    boards = ds['wrongTop']['banks'] if st == 200 else []
    ok(len(boards) >= 1 and all(sorted(b) == ['bankId', 'items'] and len(b['items']) <= 5 for b in boards)
       and all(i['bankId'] == b['bankId'] for b in boards for i in b['items'])
       and len({b['bankId'] for b in boards}) == len(boards) and boards[0]['items'] == items,
       'sam: wrongTop.banks lists each practised bank once with its own questions, and items is the first board. Actual %r' % boards)
    # v2.6: the saved-assessment route of v2.5 is gone; GET /api/ai/assess/latest answers {assess, today, running, perDay, remaining}
    st, _, e = jreq('GET', '/api/ai/assess/saved', headers={'Cookie': SAM})
    ok(st == 404, 'v2.6: GET /api/ai/assess/saved is gone → 404. Actual %d %r' % (st, e))
    st, _, e = jreq('GET', '/api/ai/assess/latest', headers={'Cookie': LEE})
    ok(st == 200 and sorted(e) == ['assess', 'perDay', 'remaining', 'running', 'today'] and e['assess'] is None
       and e['running'] is False and e['perDay'] == 3 and e['remaining'] == 3
       and re.fullmatch(r'\d{4}-\d{2}-\d{2}', e['today']),
       'lee: GET /api/ai/assess/latest → {assess: null, today, running: false, perDay: 3, remaining: 3}. Actual %d %r' % (st, e))
    st, _, e = jreq('GET', '/api/ai/assess/latest', headers={'Cookie': ''})
    ok(st == 401, 'GET /api/ai/assess/latest without a session cookie → 401. Actual %d %r' % (st, e))
    st, _, e = jreq('GET', '/api/dashboard', headers={'Cookie': ''})
    ok(st == 401, 'GET /api/dashboard without a session cookie → 401. Actual %d %r' % (st, e))
    ka = study(hint_body(caps[0], 1), KIM)
    ok(ka.status == 403 and T(ka).get('code') == 'ai.notAllowed', 'kim (no AI+ feature): a study ask → 403 ai.notAllowed. Actual %r %r' % (ka.status, ka.raw[:120]))
    pace(KIM)
    st, _, e = jreq('POST', '/api/ai/summary/ask', {'recordId': R_PRACTICE, 'lang': 'en'}, headers={'Cookie': KIM})
    ok(st == 403 and e.get('code') == 'ai.notAllowed', 'kim: a summary ask → 403 ai.notAllowed. Actual %d %r' % (st, e))

    # 11. The System log holds no question text, no hint text, no session key
    lines = log_messages()
    for what, text in (('a question text', 'Capcheck question'), ('a leak question', 'LEAKCHECK'), ('a hint text', 'Knowledge points'),
                       ('a summary text', 'Weak knowledge points'), ('the session key', SESSION_K), ('the exam session key', EXAM_KEY)):
        ok(not any(text in l for l in lines), 'The System log does not contain %s' % what)
        for svc_name in ('ai-service', 'backend', 'frontend'):
            ok(text not in logs_of(svc_name), 'The %s container log does not contain %s' % (svc_name, what))
    # The record time (the 12 digits of "at") must not reach any container log either (the Nginx access log holds paths only)
    for svc_name in ('ai-service', 'backend', 'frontend'):
        ok(at_digits not in logs_of(svc_name), 'The %s container log does not contain the record time' % svc_name)

    # The study chats go again, so the checks of the next sections see the chats they know
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    for c in [c for c in chats['chats'] if c['kind'] != 'chat']:
        st, _, e = jreq('POST', '/api/ai/chats/delete', {'id': c['id']}, headers={'Cookie': SAM})
        ok(st == 200 and e.get('deleted') == 1, 'sam deletes the %s chat %d. Actual %d %r' % (c['kind'], c['id'], st, e))
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and [c['id'] for c in chats['chats']] == [chat_id], 'sam is back to the one AI Chat chat. Actual %r' % chats)

    # -- A6 AI banks (v1.1): features, generation, file import (questions and material), quota, limits --
    # The made-up provider answers by the first words of the system text (ai_stub.py); every question here is self-made.
    st, _, status = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(st == 200 and list(status.get('features', {})) == ['chat', 'hint', 'explain', 'summary', 'assess', 'generate', 'import']
       and status.get('why') is None and status['gen']['import']['maxMb'] == 20 and status['gen']['job'] is None and status['gen']['unseen'] == [],
       "sam's status has the seven feature switches, why null, gen with the import limits. Actual %d %r" % (st, {k: status.get(k) for k in ('features', 'why')}))
    st, _, banks = jreq('GET', '/api/banks', headers={'Cookie': SAM})
    source = next((b for b in banks['banks'] if b['total'] >= 30 and not b.get('ai')), None)
    ok(st == 200 and source is not None, 'sam sees a bank with at least 30 questions to generate from. Actual %d' % st)

    def set_features(user_id, **off):
        feats = {k: True for k in ('chat', 'hint', 'explain', 'summary', 'assess', 'generate', 'import')}
        feats.update({k: not v for k, v in off.items()})
        return jreq('POST', '/api/ai/admin/features', {'userId': user_id, 'features': feats})

    st, _, j = set_features(SAM_ID, generate=True)
    ok(st == 200 and j['user']['features']['generate'] is False and j['user']['features']['import'] is True,
       'The administrator unticks AI bank generation for sam only. Actual %d' % st)
    st, _, j = jreq('POST', '/api/ai/gen/start', {'source': 'bank', 'bankId': source['id']}, headers={'Cookie': SAM})
    ok(st == 403 and j.get('code') == 'ai.featureOff' and j.get('feature') == 'generate', 'A generation with the feature off is refused (403 ai.featureOff). Actual %d %r' % (st, j))
    st, _, j = set_features(SAM_ID, **{'import': True})
    ok(st == 200, 'The administrator unticks AI bank import for sam instead. Actual %d' % st)
    data = docx_bytes(['STUBQ', 'Q1. What keeps milk cold?', 'A. A fridge', 'B. An oven'])
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'Kitchen%20notes.docx', 'Cookie': SAM}, data)
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st == 403 and j.get('code') == 'ai.featureOff' and j.get('feature') == 'import', 'An import with that feature off is refused (403 ai.featureOff). Actual %d' % st)
    st, _, j = set_features(SAM_ID)
    ok(st == 200 and all(j['user']['features'].values()), 'Every feature of sam is ticked again. Actual %d' % st)

    def wait_job(job_id, want, secs=150):
        """Polls GET /api/ai/gen/job until its state is in `want` (or the phase is `confirm` when want has 'confirm')."""
        t0 = time.time()
        job = None
        while time.time() - t0 < secs:
            st, _, jj = jreq('GET', '/api/ai/gen/job?id=%d' % job_id, headers={'Cookie': SAM})
            job = jj['job'] if st == 200 else None
            if job and (job['state'] in want or ('confirm' in want and job['phase'] == 'confirm')):
                return job
            time.sleep(1)
        return job

    st, _, j = jreq('POST', '/api/ai/gen/start', {'source': 'bank', 'bankId': source['id']}, headers={'Cookie': SAM})
    ok(st == 202 and j['job']['source'] == 'bank' and j['job']['goal'] == 20 and j['gen']['job']['id'] == j['job']['id'],
       'Generation from a bank starts (202, goal 20). Actual %d %r' % (st, j if st != 202 else ''))
    gen_id = j['job']['id']
    st, _, j2 = jreq('POST', '/api/ai/gen/start', {'source': 'bank', 'bankId': source['id']}, headers={'Cookie': SAM})
    ok(st == 409 and j2.get('code') == 'ai.gen.busy' and j2['job']['id'] == gen_id, 'A second job of the same user is refused (409 ai.gen.busy with the job). Actual %d' % st)
    job = wait_job(gen_id, ('done', 'failed', 'cancelled'))
    ok(job and job['state'] == 'done' and job['made'] == 20 and job['bankId'] and job['charged'] is True,
       'The generation ends done with exactly 20 questions and counts. Actual %r' % (job and {k: job[k] for k in ('state', 'made', 'error')}))
    st, _, banks = jreq('GET', '/api/banks', headers={'Cookie': SAM})
    ai_bank = next((b for b in banks['banks'] if b['id'] == job['bankId']), None)
    ok(ai_bank and ai_bank['total'] == 20 and ai_bank['ai']['source'] == 'bank' and ai_bank['ai']['author'] in ('sam', EM('sam')) and ai_bank['ai']['made'] == 20,
       'The new bank is listed with its ai object (source bank, author sam, 20 questions). Actual %r' % (ai_bank and ai_bank.get('ai')))
    st, _, j = jreq('POST', '/api/ai/gen/dismiss', {'id': gen_id}, headers={'Cookie': SAM})
    ok(st == 200 and j.get('ok') is True, 'Dismissing the finished card works. Actual %d' % st)
    st, _, j = jreq('POST', '/api/ai/gen/start', {'source': 'bank', 'bankId': job['bankId']}, headers={'Cookie': SAM})
    ok(st == 422 and j.get('code') == 'ai.gen.aiSource', 'An AI bank is never a source (422 ai.gen.aiSource). Actual %d' % st)
    st, _, raw = req('POST', '/api/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'garden.xlsx',
                                             'X-Bank-Target': str(job['bankId']), 'Cookie': SAM}, open(DEMO, 'rb').read())
    if st == 200:  # a staged preview: the refusal comes with the confirm
        st, _, raw = req('POST', '/api/import/confirm', {'Content-Type': 'application/json', 'Cookie': SAM},
                         json.dumps({'token': json.loads(raw)['token']}).encode())
    ok(st == 400 and json.loads(raw or b'{}').get('error') == 'AI 生成的题库不能用 Excel 更新。',
       'An Excel upload may not update an AI bank (400 with the AI-bank message). Actual %d %r' % (st, raw[:200]))

    # Import, questions mode: a made-up .docx with a marker the stub reads as "these are questions"
    paras = ['STUBQ'] + [x for i in range(1, 7) for x in ('Q%d. Which tool number %d cuts bread?' % (i, i), 'A. A bread knife', 'B. A whisk', 'C. A ladle')]
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'Kitchen%20notes.docx', 'Cookie': SAM}, docx_bytes(paras))
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st == 202 and j['job']['source'] == 'file' and j['job']['file']['name'] == 'Kitchen notes.docx' and j['job']['charged'] is False,
       'The .docx upload starts a file job that is not counted yet (202). Actual %d %r' % (st, b[:200]))
    imp_id = j['job']['id']
    job = wait_job(imp_id, ('confirm', 'failed', 'cancelled'))
    ok(job and job['phase'] == 'confirm' and job['mode'] == 'questions' and job['goal'] == 6 and job['confirmBy'],
       'AI recognised 6 questions and waits for the confirmation. Actual %r' % (job and {k: job[k] for k in ('state', 'phase', 'mode', 'goal', 'error')}))
    st, _, j = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(j['gen']['used'] == 1 and j['gen']['job']['charged'] is False, 'Before the confirm the import is not counted (1 of 3 used). Actual %r' % j['gen']['used'])
    st, _, j = jreq('POST', '/api/ai/import/confirm', {'id': imp_id}, headers={'Cookie': SAM})
    ok(st == 400, 'A confirm without a bank name is refused (400). Actual %d' % st)
    st, _, j = jreq('POST', '/api/ai/import/confirm', {'id': imp_id, 'name': 'Kitchen sample bank'}, headers={'Cookie': SAM})
    ok(st == 200 and j['job']['charged'] is True and j['gen']['used'] == 2, 'The confirm counts it (200, 2 of 3 used). Actual %d' % st)
    job = wait_job(imp_id, ('done', 'failed', 'cancelled'))
    ok(job and job['state'] == 'done' and job['made'] == 6, 'The import ends done with 6 questions. Actual %r' % (job and {k: job[k] for k in ('state', 'made', 'error')}))
    st, _, banks = jreq('GET', '/api/banks', headers={'Cookie': SAM})
    fb = next((b for b in banks['banks'] if b['id'] == job['bankId']), None)
    ok(fb and fb['ai']['source'] == 'file' and fb['ai']['file'] == 'Kitchen notes.docx' and fb['ai']['mode'] == 'questions' and fb['total'] == 6,
       'The imported bank has ai.file and ai.mode. Actual %r' % (fb and fb.get('ai')))
    jreq('POST', '/api/ai/gen/dismiss', {'id': imp_id}, headers={'Cookie': SAM})

    # Import, material mode: a made-up .txt the stub reads as study material -> exactly 20 questions
    text = 'STUBM\n' + '\n'.join('The %s rule says part %d of the care routine must be repeated.' % ('kaloba', i) for i in range(1, 40))
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'Care%20notes.txt', 'Cookie': SAM}, text.encode())
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st == 202, 'The .txt upload starts a file job (202). Actual %d %r' % (st, b[:200]))
    mat_id = j['job']['id']
    job = wait_job(mat_id, ('confirm', 'failed', 'cancelled'))
    ok(job and job['phase'] == 'confirm' and job['mode'] == 'material' and job['goal'] == 20, 'The material is recognised: 20 questions will be written. Actual %r' % (job and {k: job[k] for k in ('phase', 'mode', 'goal', 'error')}))
    st, _, j = jreq('POST', '/api/ai/import/confirm', {'id': mat_id, 'name': 'Care sample bank'}, headers={'Cookie': SAM})
    ok(st == 200 and j['gen']['used'] == 3 and j['gen']['left'] == 0, 'The confirm uses the third job of the day. Actual %d' % st)
    job = wait_job(mat_id, ('done', 'failed', 'cancelled'))
    ok(job and job['state'] == 'done' and job['made'] == 20, 'The material import ends done with exactly 20 questions. Actual %r' % (job and {k: job[k] for k in ('state', 'made', 'error')}))
    jreq('POST', '/api/ai/gen/dismiss', {'id': mat_id}, headers={'Cookie': SAM})

    # The quota is shared: 3 used, the next upload and the next generation are refused (429 ai.gen.quota)
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'More.txt', 'Cookie': SAM}, b'STUBM\nmore text')
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st == 429 and j.get('code') == 'ai.gen.quota', 'The fourth AI bank job of the day is refused (429 ai.gen.quota). Actual %d' % st)

    # Upload limits through Nginx: 20 MiB + 1 is refused with the import code; a wrong type, an empty file
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'Big.txt', 'Cookie': SAM}, b'x' * (20 * 1024 * 1024 + 1), timeout=60)
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st == 413 and j.get('code') == 'ai.import.tooLarge', '20 MiB + 1 is refused with 413 ai.import.tooLarge. Actual %d %r' % (st, b[:120]))
    st, _, b = req('POST', '/api/ai/import/upload', {'Content-Type': 'application/octet-stream', 'X-Filename': 'old.doc', 'Cookie': SAM}, b'x')
    j = json.loads(b) if b[:1] == b'{' else {}
    ok(st in (415, 429) and j.get('code') in ('ai.import.legacy', 'ai.gen.quota'), 'An old .doc is refused. Actual %d %r' % (st, j.get('code')))
    st, _, _ = req('GET', '/api/ai/import/upload', {'Cookie': SAM})
    ok(st in (403, 404, 405), 'GET on the upload route is not served. Actual %d' % st)
    # Limits: 38 keys answer (v1.9), the AI banks tab keys are validated (composition rule)
    st, _, lim = jreq('GET', '/api/ai/admin/limits')
    ok(st == 200 and len(lim['limits']) == 38 and lim['limits']['genPerDay'] == 3 and lim['limits']['importMaxMb'] == 20
       and lim['limits']['paceOn'] == 0 and lim['limits']['paceRpm'] == 13 and lim['limits']['paceTpm'] == 230000,
       'The limits answer has the 38 keys (pacing off, 13 / 230000 kept). Actual %d %d' % (st, len(lim.get('limits', {}))))
    st, _, j = jreq('POST', '/api/ai/admin/limits', {'genBankSingle': 0, 'genBankMulti': 0})
    ok(st == 400 and j.get('code') == 'ai.genCount' and j.get('field') == 'genBankMulti', 'Single + multiple of 0 is refused (400 ai.genCount, field genBankMulti). Actual %d %r' % (st, j))
    st, _, u = jreq('GET', '/api/ai/admin/usage?days=7')
    purposes = [r['purpose'] for r in u.get('byPurpose', [])]
    ok(st == 200 and purposes[-3:] == ['generate', 'import', 'other'], 'Usage by feature ends with generate, import and other (model lists and tests, L-40). Actual %r' % purposes)
    st, _, gl = jreq('GET', '/api/ai/admin/gen?limit=50')
    ok(st == 200 and len(gl['jobs']) >= 3 and gl['jobs'][0]['username'] == EM('sam'), 'The administrators see the recent AI bank jobs. Actual %d' % st)

    # -- A3 Suspend / Resume of sam's AI+ function (AI settings), and the AI+ service switched off --
    OFF_LINE = 'AI function turned off for user "sam@example.com" by admin "admin"'
    ON_LINE = 'AI function turned on for user "sam@example.com" by admin "admin"'

    def log_count(text):
        return sum(text in l for l in log_messages())

    st, _, e = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID}, headers={'Cookie': SAM})
    ok(st == 403 and e.get('code') == 'ai.adminOnly', 'sam: POST /api/ai/admin/suspend → 403 ai.adminOnly. Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/admin/suspend', {'userId': ADMIN_ID})
    ok(st == 409 and e.get('code') == 'ai.adminAlways', 'Suspending an administrator → 409 ai.adminAlways. Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID, 'reason': 'x'})
    ok(st == 400 and e.get('code') == 'ai.badRequest', 'A suspend body with another key → 400 ai.badRequest. Actual %d %r' % (st, e))
    st, _, r = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID})
    ok(st == 200 and isinstance(r, dict) and admin_row_keys_ok(r.get('user', {}), False) and r['user']['suspended'] is True
       and r['user']['username'] == EM('sam'), 'admin suspends sam: 200 {"user": AdminUserRow} with suspended true. Actual %d %r' % (st, r))
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': chat_id, 'text': QUESTION, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 403 and e.get('code') == 'ai.suspended', 'sam (suspended): POST /api/ai/send → 403 ai.suspended. Actual %d %r' % (st, e))
    st, _, e = jreq('POST', '/api/ai/memories/suggest', {'messageId': asked['ja'], 'lang': 'ja'}, headers={'Cookie': SAM})
    ok(st == 403 and e.get('code') == 'ai.suspended', 'sam (suspended): a memory suggestion → 403 ai.suspended. Actual %d %r' % (st, e))
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and [c['id'] for c in chats['chats']] == [chat_id], 'sam (suspended) still lists the chat. Actual %d %r' % (st, chats))
    st, _, ss = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(st == 200 and ss['suspended'] is True and ss['allowed'] is False and ss['enabled'] is True,
       'sam (suspended): /api/ai/status says suspended true, allowed false, enabled true. Actual %r' % ss)
    ok(user_rows()['sam']['aiSuspended'] is True, 'GET /api/users: sam aiSuspended true (the report after the suspend reached the backend at once)')
    st, _, au = jreq('GET', '/api/ai/admin/users')
    listed = {handle_of(u['username']): u for u in au['users']} if st == 200 else {}
    ok(listed.get('sam', {}).get('suspended') is True and listed['sam']['ai'] is True,
       'AI settings still lists sam, with suspended true. Actual %r' % listed.get('sam'))
    ok(until(lambda: log_count(OFF_LINE) == 1, 5), 'The System log has the line %s' % OFF_LINE)
    st, _, r = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID})
    ok(st == 200 and r['user']['suspended'] is True, 'Suspending sam again → 200, unchanged. Actual %d' % st)
    time.sleep(1)
    ok(log_count(OFF_LINE) == 1, 'The unchanged suspend wrote no second line')
    st, _, r = jreq('POST', '/api/ai/admin/resume', {'userId': SAM_ID})
    ok(st == 200 and r['user']['suspended'] is False, 'admin resumes sam: 200 with suspended false. Actual %d %r' % (st, r))
    ok(until(lambda: log_count(ON_LINE) == 1, 5), 'The System log has the line %s' % ON_LINE)
    ok(user_rows()['sam']['aiSuspended'] is False, 'GET /api/users: sam aiSuspended false again')
    st, _, ss = jreq('GET', '/api/ai/status', headers={'Cookie': SAM})
    ok(st == 200 and ss['suspended'] is False and ss['allowed'] is True, 'sam (resumed): allowed again. Actual %r' % ss)

    # Suspending during a slow answer stops it at once
    slow = Stream('/api/ai/send', {'chatId': None, 'text': 'Please answer slowly [slow]', 'lang': 'en'}, SAM)
    slow.start()
    ok(slow.started.wait(30) and slow.names()[:1] == ['start'], 'sam: a slow answer has started. Actual %r %r' % (slow.names(), slow.raw[:200]))
    time.sleep(1)
    t_off = time.time()
    st, _, _ = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID})
    ok(st == 200, 'admin suspends sam during the answer. Actual %d' % st)
    slow.join(30)
    term = slow.terminal()
    ok(term is not None and term[1] == 'error' and term[2].get('code') == 'ai.suspended' and term[2].get('error') == MSG_AI_SUSPENDED
       and term[0] - t_off < 3,
       "sam's answer ends with error ai.suspended (%s) within 3 s. Actual %r after %.1f s"
       % (MSG_AI_SUSPENDED, term and term[1:], (term[0] - t_off) if term else -1))
    st, _, _ = jreq('POST', '/api/ai/admin/resume', {'userId': SAM_ID})
    ok(st == 200, 'admin resumes sam. Actual %d' % st)

    # The AI+ service switched off during a slow answer
    slow = Stream('/api/ai/send', {'chatId': None, 'text': 'Please answer slowly [slow]', 'lang': 'en'}, SAM)
    slow.start()
    ok(slow.started.wait(30) and slow.names()[:1] == ['start'], 'sam: a slow answer has started. Actual %r %r' % (slow.names(), slow.raw[:200]))
    t0 = time.time()
    while not slow.comments and time.time() - t0 < 19:
        time.sleep(0.2)
    ok(slow.comments, 'While the provider is silent, a keep-alive comment arrives through Nginx (after %.1f s)' % (time.time() - t0))
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'ai': False})
    t_off = time.time()
    ok(st == 200, 'admin switches the AI+ service off for sam during the answer. Actual %d' % st)
    slow.join(30)
    term = slow.terminal()
    ok(term is not None and term[1] == 'error' and term[2].get('code') == 'ai.notAllowed' and term[0] - t_off < 5,
       "sam's answer ends with error ai.notAllowed within 5 s. Actual %r after %.1f s" % (term and term[1:], (term[0] - t_off) if term else -1))
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 403 and e.get('code') == 'ai.notAllowed', 'sam (AI+ service off): POST /api/ai/send → 403 ai.notAllowed. Actual %d %r' % (st, e))
    st, _, au = jreq('GET', '/api/ai/admin/users')
    ok(st == 200 and EM('sam') not in [u['username'] for u in au['users']],
       'AI settings no longer lists sam once the AI+ service is off (the data stays). Actual %r' % [u['username'] for u in au.get('users', [])])
    st, _, chats = jreq('GET', '/api/ai/chats', headers={'Cookie': SAM})
    ok(st == 200 and len(chats['chats']) == 3, 'sam (AI+ service off) still lists all three chats. Actual %r' % chats)

    # A suspension survives switching the AI+ service off and on; only Resume ends it
    st, _, r = jreq('POST', '/api/ai/admin/suspend', {'userId': SAM_ID})
    ok(st == 200 and r['user']['suspended'] is True, 'admin suspends sam while the AI+ service is off (any plain user). Actual %d %r' % (st, r))
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'ai': True})
    ok(st == 200, 'admin switches the AI+ service on again for sam. Actual %d' % st)
    row = user_rows()['sam']
    ok(row['ai'] is True and row['aiSuspended'] is True, 'sam is still suspended after the AI+ service is on again. Actual %r' % row)
    st, _, au = jreq('GET', '/api/ai/admin/users')
    ok(st == 200 and [u['suspended'] for u in au['users'] if u['username'] == EM('sam')] == [True],
       'AI settings lists sam again, still suspended. Actual %r' % au)
    st, _, e = jreq('POST', '/api/ai/send', {'chatId': None, 'text': QUESTION, 'lang': 'en'}, headers={'Cookie': SAM})
    ok(st == 403 and e.get('code') == 'ai.suspended', 'sam (service on, still suspended): POST /api/ai/send → 403 ai.suspended. Actual %d %r' % (st, e))
    st, _, _ = jreq('POST', '/api/ai/admin/resume', {'userId': SAM_ID})
    ok(st == 200, 'admin resumes sam. Actual %d' % st)
    st, _, _ = jreq('POST', '/api/users/update', {'id': SAM_ID, 'ai': False})
    ok(st == 200, 'admin switches the AI+ service off for sam again. Actual %d' % st)

    st, _, e = jreq('POST', '/api/ai/chats/delete', {'all': True}, headers={'Cookie': SAM})
    ok(st == 200 and e.get('deleted') == 3, 'sam (AI+ service off) deletes all own chats → deleted 3. Actual %d %r' % (st, e))
    st, _, _ = jreq('POST', '/api/users/delete', {'id': SAM_ID})
    ok(st == 200, 'admin deletes sam. Actual %d' % st)
    st, _, au = jreq('GET', '/api/ai/admin/users')
    ok(st == 200 and EM('sam') not in [u['username'] for u in au['users']], 'The AI users list does not have sam')
    st, _, usage = jreq('GET', '/api/ai/admin/usage?days=30')
    ok(st == 200 and any(u['userId'] is None for u in usage['byUser']),
       "The usage keeps sam's calls anonymised (a byUser row with userId null). Actual %r" % (usage.get('byUser') if isinstance(usage, dict) else usage))

    # -- A4 Nothing leaks the key, the question or the answer --
    lines = log_messages()
    ok(any(l.startswith('AI: ') for l in lines), 'AI service lines appear in the System log with the "AI: " prefix')
    for what, text in (('the made-up key', DEMO_KEY), ('the key prefix', 'sk-demo'), ('the question', QUESTION), ('the answer', ANSWER_WORDS)):
        ok(not any(text in l for l in lines), 'The System log does not contain %s' % what)
        for svc_name in ('ai-service', 'backend', 'frontend'):
            ok(text not in logs_of(svc_name), 'The %s container log does not contain %s' % (svc_name, what))
    ok(not any(b'sk-demo' in b for b in BODIES), 'No response of the run contained the made-up key (%d responses)' % len(BODIES))

    # -- 6 Persistence --
    ADMIN_Q = bank_size()          # v1.1: A6 added AI banks since the count above
    dc('rm', '-sf', 'frontend', 'backend', 'ai-service')
    ok(docker('volume', 'inspect', PROJECT + '_backend_data').returncode == 0 and docker('volume', 'inspect', PROJECT + '_ai_data').returncode == 0,
       'The volumes still exist after deleting the containers')
    dc('up', '-d')
    ok(wait_healthy(services), 'The three containers are healthy again after recreating with the same volumes')
    BACKEND, AI, FRONTEND = cid('backend'), cid('ai-service'), cid('frontend')
    ok(bank_size() == ADMIN_Q, 'Question bank still has its %d questions after recreation (data is in the volume)' % ADMIN_Q)
    st, _, p = jreq('GET', '/api/progress')
    ok(len(p['history']) == 2, 'Result history still has 2 rounds after recreation (the session is in the volume too)')
    st, _, cfg = jreq('GET', '/api/ai/admin/settings')
    ok(st == 200 and cfg['enabled'] is True and cfg['state'] == 'on' and cfg['keyProblem'] is None
       and cfg['connections'][0]['keys']['apiKey']['unreadable'] is False,
       'The AI settings survive too: still enabled, the saved key still readable (key file in the AI volume). Actual %d' % st)
    ok(until(lambda: users_list().get('aiAvailable') is True, 40),
       'After the recreation ai-service reports to the new backend: AI+ is available again (GET /api/users aiAvailable true)')

    # The app without ai-service
    t0 = time.time()
    docker('stop', AI)
    dt = time.time() - t0
    ok(dt < 9, 'docker stop ai-service took %.1f s (<9)' % dt)
    t_stop = time.time()
    state = until(lambda: svc_when(lambda a: a.get('stopped')), 3) or admin_state()
    svc = state.get('aiService') or {}
    ok(state.get('aiAvailable') is False and svc.get('stopped') is True and svc.get('connected') is False and svc.get('enabled') is False,
       'Within 3 s of docker stop the backend knows (the stopping report): aiAvailable false, aiService stopped, not connected. '
       'Actual %r after %.1f s' % (svc, time.time() - t_stop))
    ok(users_list().get('aiAvailable') is False, 'GET /api/users: aiAvailable false while ai-service is stopped')
    st, _, e = jreq('POST', '/api/users/update', {'id': KIM_ID, 'ai': False})
    ok(st == 409 and e == REFUSED, "ai-service stopped: switching kim's AI+ service → 409 ai.serviceOff. Actual %d %r" % (st, e))
    st, _, info = jreq('GET', '/api/info')
    ok(st == 200 and list(info.keys()) == ['version', 'arch', 'canShutdown'], 'ai-service stopped: /api/info still 200 with the same keys')
    st, _, e = jreq('GET', '/api/ai/status')
    ok(st == 502 and isinstance(e, dict) and e.get('code') == 'ai.unavailable', 'ai-service stopped: /api/ai/status → 502 ai.unavailable. Actual %d %r' % (st, e))
    docker('start', AI)
    t_start = time.time()
    ok(until(lambda: users_list().get('aiAvailable') is True, 15),
       'After docker start AI+ is available again within 15 s (%.1f s)' % (time.time() - t_start))
    ok(wait_healthy(['ai-service']), 'ai-service is healthy again after docker start')
    st, _, s2 = jreq('GET', '/api/ai/status')
    ok(st == 200 and s2['enabled'] is True, 'After the restart AI is still enabled. Actual %d' % st)
    # -- 8 SQLite WAL and the system log (v0.7) --
    def backend_log():
        return logs_of('backend')
    ok('SQLite journal mode: wal' in backend_log(), 'The backend runs SQLite in WAL mode (startup log)')
    st, _, lg = jreq('GET', '/api/logs')
    ok(st == 200 and list(lg.keys()) == ['lines', 'last', 'dropped', 'boot'] and any('SQLite journal mode: wal' in l['message'] for l in lg['lines']),
       'GET /api/logs through Nginx: the administrator sees the startup lines. Actual %d' % st)
    st, _, lg2 = jreq('GET', '/api/logs?after=%d' % lg['last'])
    ok(st == 200 and all(l['seq'] > lg['last'] for l in lg2['lines']), 'GET /api/logs?after=<last> returns only newer lines')
    r = docker('exec', BACKEND, 'xexam-backend', 'reset-password', 'admin')
    m = re.search(r"New password for 'admin': (\S+)", r.stdout)
    ok(r.returncode == 0 and m is not None, 'reset-password runs in the container while the server is up (exit %d)' % r.returncode)
    st, _, _ = jreq('GET', '/api/progress')
    ok(st == 401, 'reset-password signed the administrator out everywhere. Actual %d' % st)
    COOKIE = None
    st, h, j = jreq('POST', '/api/auth/login', {'username': 'admin', 'password': m.group(1)}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 200 and j['user']['mustChangePassword'] is True, 'The new password from reset-password signs in and must be changed. Actual %d' % st)
    COOKIE = session_cookie(h)
    st, h, j = jreq('POST', '/api/auth/password', {'password': NEW_PASSWORD + '-2'}, headers={'Origin': 'http://localhost:%d' % PORT})
    ok(st == 200, 'New password saved after the reset. Actual %d' % st)
    COOKIE = session_cookie(h)
    st, _, p = jreq('GET', '/api/progress')
    ok(st == 200 and len(p['history']) == 2, 'The study records are unchanged after reset-password')

    t0 = time.time()
    docker('stop', BACKEND)
    dt = time.time() - t0
    ok(dt < 9, 'docker stop backend took %.1f s (<9)' % dt)
    ok('WAL checkpoint at shutdown' in backend_log(), 'docker stop runs the WAL checkpoint (shutdown log)')
    image = docker('inspect', '-f', '{{.Image}}', BACKEND).stdout.strip()
    r = docker('run', '--rm', '--network', 'none', '-v', PROJECT + '_backend_data:/data', '--entrypoint', 'sh', image, '-c',
               'test -s /data/xexam.db && { test -s /data/xexam.db-wal && echo WAL_HAS_CONTENT || echo WAL_EMPTY; }')
    ok(r.stdout.strip() == 'WAL_EMPTY', 'After docker stop the volume holds xexam.db and no -wal content. Actual %r' % (r.stdout.strip() or r.stderr.strip()[-200:]))

    # -- 9 Volumes: each database stays in its own volume; the ai_auth volume holds only the token --
    ai_vol = volume_report(PROJECT + '_ai_data', (
        "import json, os, stat\n"
        "k = os.stat('/v/secret.key') if os.path.exists('/v/secret.key') else None\n"
        "print(json.dumps({'files': sorted(os.listdir('/v')), 'key_mode': k and oct(stat.S_IMODE(k.st_mode)), 'key_uid': k and k.st_uid}))"))
    ok('xexam-ai.db' in ai_vol.get('files', []) and ai_vol.get('key_mode') == '0o600' and ai_vol.get('key_uid') == 10001,
       'The AI volume holds xexam-ai.db and secret.key (mode 600, uid 10001). Actual %r' % ai_vol)
    main_vol = volume_report(PROJECT + '_backend_data', (
        "import json, os, sqlite3\n"
        "c = sqlite3.connect('file:/v/xexam.db?immutable=1', uri=True)\n"
        "tables = [r[0] for r in c.execute(\"SELECT name FROM sqlite_master WHERE type = 'table'\")]\n"
        "cols = [r[1] for r in c.execute('PRAGMA table_info(users)')]\n"
        "print(json.dumps({'files': sorted(os.listdir('/v')), 'tables': tables, 'user_columns': cols}))"))
    ok('secret.key' not in main_vol.get('files', ['secret.key']) and not any(n.startswith('xexam-ai.db') for n in main_vol.get('files', [])),
       'The main volume holds no AI key file and no AI database. Actual %r' % main_vol.get('files', main_vol))
    ok('chats' not in main_vol.get('tables', ['chats']) and 'ai_enabled' in main_vol.get('user_columns', []) and 'uid' in main_vol.get('user_columns', []),
       'The main database has no AI table; users has ai_enabled and uid. Actual %r' % main_vol)
    ai_auth_vol = volume_report(PROJECT + '_ai_auth', (
        "import json, os, stat\n"
        "t = os.stat('/v/internal.token') if os.path.exists('/v/internal.token') else None\n"
        "print(json.dumps({'files': sorted(os.listdir('/v')), 'mode': t and oct(stat.S_IMODE(t.st_mode))}))"))
    ok(ai_auth_vol.get('files') == ['internal.token'] and ai_auth_vol.get('mode') == '0o600',
       'The ai_auth volume holds only internal.token (mode 600). Actual %r' % ai_auth_vol)

    # -- D Database shape (v2.0): stop both services, then read both volumes (immutable, read-only) --
    dc('stop', 'backend', 'ai-service', check=False)
    main_db = volume_report(PROJECT + '_backend_data', (
        "import json, sqlite3\n"
        "c = sqlite3.connect('file:/v/xexam.db?immutable=1', uri=True)\n"
        "names = lambda kind: sorted(r[0] for r in c.execute(\"SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'\", (kind,)))\n"
        "tables = names('table')\n"
        "fks = {}\n"
        "for t in tables:\n"
        "    rows = c.execute('SELECT \"from\", \"table\", \"to\", on_delete FROM pragma_foreign_key_list(?) ORDER BY \"from\"', (t,)).fetchall()\n"
        "    if rows:\n"
        "        fks[t] = [list(r) for r in rows]\n"
        "print(json.dumps({'schema': c.execute(\"SELECT value FROM meta WHERE key = 'schema'\").fetchone()[0], 'tables': tables,\n"
        "                  'indexes': names('index'), 'fks': fks, 'fk_check': [list(r) for r in c.execute('PRAGMA foreign_key_check')]}))"))
    NA = 'NO ACTION'
    want_fks = {'banks': [['category_id', 'bank_categories', 'id', NA], ['owner_id', 'users', 'id', NA]],
                'questions': [['bank_id', 'banks', 'id', NA]],
                'imports': [['bank_id', 'banks', 'id', NA]], 'attempts': [['user_id', 'users', 'id', NA]],
                'attempt_items': [['attempt_id', 'attempts', 'id', NA]],
                'sessions': [['device_id', 'devices', 'id', NA], ['user_id', 'users', 'id', NA]],
                'user_stats': [['user_id', 'users', 'id', NA]], 'user_settings': [['user_id', 'users', 'id', NA]],
                'user_banks': [['bank_id', 'banks', 'id', NA], ['user_id', 'users', 'id', NA]],
                # v3.1 (schema 13)
                'devices': [['user_id', 'users', 'id', NA]],
                'push_subscriptions': [['device_id', 'devices', 'id', NA]],
                'saved_sessions': [['device_id', 'devices', 'id', NA], ['user_id', 'users', 'id', NA]],
                'push_outbox': [['subscription_id', 'push_subscriptions', 'id', NA]],
                # v3.7 (schema 14) and v3.9 (schema 16): CASCADE, so an older version can still delete a bank with pictures and a user
                'bank_figures': [['bank_id', 'banks', 'id', 'CASCADE']],
                'study_days': [['user_id', 'users', 'id', 'CASCADE']]}
    ok(main_db.get('schema') == '16', 'D. The main database is schema 16 (v3.9). Actual %r' % main_db)
    ok(main_db.get('fk_check') == [], 'D. PRAGMA foreign_key_check on the main database is empty. Actual %r' % main_db.get('fk_check'))
    ok(main_db.get('fks') == want_fks,
       'D. The nine rebuilt tables, the v13 tables, bank_figures and study_days have exactly the expected foreign keys (all ON DELETE NO ACTION, the last two CASCADE) and no other table has one. Actual %r' % main_db.get('fks'))
    ok('stats' not in main_db.get('tables', ['stats']) and 'settings' not in main_db.get('tables', ['settings']),
       'D. The legacy tables stats and settings are gone from the main database. Actual %r' % main_db.get('tables'))
    want_indexes = ('idx_users_uid', 'idx_users_display_name', 'idx_user_stats_question', 'idx_imports_bank',
                    # v3.8 (schema 15)
                    'idx_saved_sessions_open', 'idx_questions_bank', 'idx_user_stats_totals', 'idx_activity_placeless', 'idx_activity_anon',
                    'idx_activity_fail')
    missing = [i for i in want_indexes if i not in main_db.get('indexes', [])]
    ok(not missing, 'D. The indexes %s exist. Missing %r' % (', '.join(want_indexes), missing))
    ai_db = volume_report(PROJECT + '_ai_data', (
        "import json, sqlite3\n"
        "c = sqlite3.connect('file:/v/xexam-ai.db?immutable=1', uri=True)\n"
        "cols = lambda t: [r[1] for r in c.execute('PRAGMA table_info(%s)' % t)]\n"
        "print(json.dumps({'schema': c.execute(\"SELECT value FROM meta WHERE key = 'schema'\").fetchone()[0],\n"
        "                  'tables': sorted(r[0] for r in c.execute(\"SELECT name FROM sqlite_master WHERE type = 'table'\")),\n"
        "                  'settings': cols('settings'), 'limits': cols('limits'), 'chats': cols('chats')}))"))
    retired = {'settings': ['provider', 'base_url', 'format', 'gateway_auth', 'model', 'manual_model', 'usage_option', 'max_tokens',
                            'verified_at', 'verified_fp'],
               'limits': ['message_chars', 'memory_chars', 'reply_max_chars', 'gen_call_chars', 'import_max_questions'],
               'chats': ['free']}
    ok(ai_db.get('schema') == '12', 'D. The AI database is schema 12. Actual %r' % ai_db)
    ok('secrets' not in ai_db.get('tables', ['secrets']), 'D. The AI database has no secrets table. Actual %r' % ai_db.get('tables'))
    ok(ai_db.get('settings') == ['id', 'enabled', 'retention_days', 'updated_at', 'updated_by', 'features_off'],
       'D. The AI settings table has exactly the columns id, enabled, retention_days, updated_at, updated_by, features_off. Actual %r' % ai_db.get('settings'))
    ok(all(c not in ai_db.get(t, [c]) for t, cs in retired.items() for c in cs),
       'D. None of the retired columns is left in settings, limits or chats. Actual %r' % {t: ai_db.get(t) for t in retired})

finally:
    cleanup()

print('\n'.join(results))
if failed:
    print('\n%d of %d checks FAILED:\n%s' % (len(failed), len(results), '\n'.join(failed)))
    sys.exit(1)
print('\nAll %d checks passed' % len(results))
