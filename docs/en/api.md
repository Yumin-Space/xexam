**English** | [日本語](../ja/api.md) | [简体中文](../zh-CN/api.md)

# API reference

> The machine-readable version is [openapi.yaml](openapi.yaml). This document is for humans: what each endpoint does, who may call it, how the guards block requests, and where the behavior differs from the old Python version. Since v0.8 it also covers the AI routes `/api/ai/*`, answered by the separate xexam-ai-service container (section 5), and the internal routes between the backend and ai-service (section 6). Since v0.9 it also covers the study routes of the AI+ feature (`/api/ai/study/*` and `/api/ai/summary/*`: hints, analyses and summaries in practice, on the result pages and in Study records, section 5.5), the two attempt fields that tie a record to its session, and three more internal routes that let ai-service read one question or one record.
> It describes the **actual behavior**: every case of the old version was captured as golden responses (`tests/baseline/golden/`, 172 of them), and the new Rust backend is compared against them one by one.

## 1. Overview

The browser talks to the backend only through this set of REST endpoints. The frontend has no database access and no logic for deciding whether an import is allowed or what a user may see: the backend decides both, from the signed-in user.

Every route has one access level (the route table `ROUTES` in `backend/src/api/auth.rs`):

| Access | Who may call it |
|---|---|
| **Public** | Anyone, without signing in |
| **Signed in** | Any signed-in user |
| **Bank manager** | Administrators, and plain users with the **Bank manager** permission *(v0.7)* |
| **Bank downloader** | Administrators, and plain users with the **Download banks** permission *(v1.6)* |
| **Admin** | Administrators only |

| Method | Path | Access | Purpose | Writes to the database? |
|---|---|---|---|---|
| GET | `/api/info` | Public | Version, CPU architecture, whether the program can be shut down | No |
| GET | `/api/auth/state` | Public | Who is signed in, and the stamps that tell an open page what changed *(v0.6; v3.8; v3.9)* | No |
| POST | `/api/auth/login` | Public | Sign in *(v0.6)* | Yes (a new session) |
| POST | `/api/auth/logout` | Signed in | Sign out *(v0.6)* | Yes (the session is deleted) |
| POST | `/api/auth/password` | Signed in | Change your own password *(v0.6)*, *(v2.6)* with the username while it is not set | Yes |
| POST | `/api/auth/name` | Signed in | Set or change your own username (display name) *(v2.6)* | Yes |
| GET | `/api/bank` | Signed in | The questions of every bank the user may see (active questions only) | No |
| GET | `/api/banks` | Signed in | The question banks the user may see, with their sheets and counts *(v0.5)* | No |
| GET | `/api/banks/download?id=<int>&format=xlsx\|docx` | Bank downloader | One question bank as an Excel or Word file *(v1.6)* | No (one activity row) |
| GET | `/api/figure?bank=<int>&hash=<32 hex>` | Signed in | One picture of a question or explanation *(v3.7)* | No |
| GET | `/api/progress` | Signed in | The user's study records | No |
| GET | `/api/dashboard` | Signed in | The Home dashboard: leaderboard *(v2.5)* and the caller's most missed questions *(v2.6)* | No |
| GET | `/api/records` | Signed in | Every kept study record of the user, newest first *(v0.5)* | No |
| GET | `/api/record?id=<int>` | Signed in | One study record with its per-question detail *(v0.5)* | No |
| GET | `/api/settings` | Signed in | The user's interface settings *(v0.5)* | No |
| POST | `/api/attempt` | Signed in | Record the result of one exam or practice | Yes |
| POST | `/api/records/delete` | Signed in | Delete one of your study records, or all of them *(v0.5)* | Yes |
| POST | `/api/reset` | Signed in | Clear your study records | Yes |
| POST | `/api/settings` | Signed in | Change your interface settings *(v0.5)* | Yes |
| POST | `/api/settings/reset` | Signed in | Restore your default interface settings *(v0.5)* | Yes |
| GET | `/api/devices` | Signed in | The caller's signed-in devices *(v3.1)* | No |
| POST | `/api/devices/hello` | Signed in | The app's start report (time zone, installed or not, notification permission); links an older session to its device *(v3.1)* | Yes (the device row) |
| POST | `/api/devices/signout` | Signed in | Sign one of your other devices out *(v3.1)* | Yes |
| POST | `/api/devices/signout-others` | Signed in | Sign out all your other devices *(v3.1)* | Yes |
| GET | `/api/push/config` | Signed in | The server's public push key and whether a courier is connected *(v3.1)* | No |
| POST | `/api/push/subscribe` | Signed in | Store this device's push subscription *(v3.1)* | Yes |
| POST | `/api/push/test` | Signed in | Queue a test notification for this device *(v3.1)* | Yes (one outbox row) |
| GET | `/api/study/saved` | Signed in | The unfinished practices and exams of the account *(v3.8)* | No |
| POST | `/api/study/saved` | Signed in | Save an unfinished practice or exam for every device of the account *(v3.1; v3.8)* | Yes |
| POST | `/api/study/saved/discard` | Signed in | Give an unfinished session up, on every device *(v3.1; v3.8)* | Yes |
| POST | `/api/activity/visit` | Signed in | Report a page change for the activity log *(v1.3)* | Yes (one activity row, when visits are recorded) |
| GET | `/api/imports` | Bank manager | The last 12 import records (a bank manager: of their own banks) | No |
| POST | `/api/upload` | Bank manager | Upload an .xlsx file and get a **preview** and a one-time confirmation code; optional header `X-Bank-Target` *(v0.5)* | **No** (staged in memory only) |
| POST | `/api/import/confirm` | Bank manager | Confirm the import | **Yes** (one transaction) |
| POST | `/api/import/cancel` | Bank manager | Cancel your pending import | No |
| POST | `/api/banks/delete` | Bank manager | Delete a question bank (optionally with its study data) *(v0.5)* | Yes |
| POST | `/api/banks/sheets/delete` | Bank manager | Delete some sheets of a question bank *(v1.1)* | Yes |
| POST | `/api/banks/categories` | Admin | Create, rename, delete and reorder bank categories and the banks inside them *(v3.1)* | Yes |
| POST | `/api/banks/category` | Admin | Move banks to a category or out of one *(v3.1)* | Yes |
| GET | `/api/users` | Admin | Every account, with its permissions and sign-in lock *(v0.6)* | No |
| GET | `/api/users/records?user=<int>` | Admin | Another user's study records, read only *(v2.7)* | No (one activity row) |
| GET | `/api/users/record?user=<int>&id=<int>` | Admin | One study record of another user with its detail, read only *(v2.7)* | No (one activity row) |
| POST | `/api/users/create` | Admin | Add a user *(v0.6)* | Yes |
| POST | `/api/users/update` | Admin | Rename, change the role, disable or enable a user, set their banks and permission *(v0.6)* | Yes |
| POST | `/api/users/password` | Admin | Give another user a new initial password *(v0.6)* | Yes |
| POST | `/api/users/delete` | Admin | Delete a user and their study data *(v0.6)* | Yes |
| POST | `/api/users/unlock` | Admin | Clear a user's sign-in lock *(v0.6)* | No (memory only) |
| GET | `/api/users/devices?user=<int>` | Admin | The devices of a user, read only *(v3.1)* | No |
| POST | `/api/users/devices/signout` | Admin | Sign one or all devices of a user out *(v3.1)* | Yes |
| POST | `/api/users/signin-info` | Admin | Show and record sign-in addresses and places, or stop doing so *(v1.3)* | Yes |
| POST | `/api/users/signin-info/clear` | Admin | Clear every stored address and place *(v1.3)* | Yes |
| POST | `/api/users/geo-source` | Admin | Set the location source back to the Cloudflare headers *(v1.4)* | Yes |
| GET | `/api/users/push` | Admin | The notification settings and each user's push state *(v3.1)* | No |
| POST | `/api/users/push-settings` | Admin | Change the notification settings *(v3.1)* | Yes |
| GET | `/api/activity` | Admin | The activity log *(v1.3)* | No |
| GET | `/api/activity/settings` | Admin | The settings of the activity log *(v1.3)* | No |
| POST | `/api/activity/settings` | Admin | Change them *(v1.3)* | Yes |
| GET | `/api/logs` | Admin | The recent lines of the system log *(v0.7)* | No |
| POST | `/api/shutdown` | Admin | Shut down the program (available only when running on the local machine; always 403 in Docker) | No |

`HEAD` behaves like the corresponding `GET`, just without a body. Every endpoint goes through exactly the same guards (section 3).

*(v0.8)* Everything under `/api/ai/` (AI Chat, Memory, AI settings) is answered by ai-service, after Nginx had the backend check the request: section 5. Its answers are JSON with a stable `code` and, for the routes that write an answer (`send`, `retry`, `regenerate`, `edit` and the three `ask` routes), a stream of server-sent events. `/internal/*` is not reachable through Nginx (section 6).

*(v0.9)* Four more routes under `/api/ai/` serve the AI+ feature in practice, on result pages and in Study records (section 5.5). `POST /api/attempt` takes two optional keys that say which session a record belongs to, and answers with the new record's id; `GET /api/record` returns them again. The main database is **schema 16** *(v3.9)* and the AI database **schema 12** *(v3.8)*; the upgrade of each writes a backup first (see [database.md](database.md)).

## 2. What every response has in common

- `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and no `Server` header. The one exception *(v3.7)* is a picture (`GET /api/figure`, 200 only), which the browser may keep.
- JSON is UTF-8, and Japanese and Chinese characters are not escaped as `\uXXXX`. The separators are `", "` and `": "` (a space after the colon), and the key order is fixed (the order shown in this document and in [openapi.yaml](openapi.yaml)). **This is part of the contract**: the golden tests (`backend/tests/api_golden.rs`) compare the JSON byte for byte with the responses of the old version.
- Errors look like `{"error": "<reason>"}`. The reason is a Chinese sentence that can be shown to the user as is (the frontend translates it into the interface language); section 4 lists every one of them with its English meaning. Only the low-level answers of the request layer keep the short English text of the old version: `bad content type` (415), `too large` (413; also from Nginx, see "Request sizes" in section 3), `bad json` (400), `not found` (404) and `method not allowed` (405). The 429 answer of a sign-in lock adds one key, `retryAfter`.
- *(v3.1)* New error answers carry a second key: `{"error": "<Chinese message>", "code": "<code>"}` (for example `banks.categoryTaken`, `devices.current`, `push.staleKey`, *(v3.8)* `banks.previewStale`). The `code` is stable and meant for programs; the message is the sentence for people. The codes are listed with the messages in section 4.
- The backend never puts exception names, file paths or SQLite error messages in a response; the details go to the log only.

## 3. Guards (every request goes through them first)

The order is fixed, so the same bad request always gets the same answer:

```mermaid
flowchart LR
    A["Is Host on the allow-list?"] -->|No| X1["GET: 403 text/plain<br/>POST: 403 JSON, says how to allow it"]
    A -->|Yes| B["POST?"]
    B -->|No| S["Session and access level"]
    B -->|Yes| C["Does the hostname of Origin<br/>match Host, or is it on the allow-list?<br/>(requests without Origin pass)"]
    C -->|No| X2["403 JSON"]
    C -->|Yes| S
    S -->|No session| X6["401"]
    S -->|Not allowed| X7["403"]
    S -->|"OK (GET)"| R["Route"]
    S -->|"OK (POST)"| D["Is Content-Type correct?<br/>JSON endpoints: application/json<br/>Upload: application/octet-stream"]
    D -->|No| X3["415"]
    D -->|Yes| E["Is the body within the limit?<br/>JSON 1,000,000 bytes<br/>Excel upload 80 MiB"]
    E -->|No| X4["413"]
    E -->|Yes| F["Does the JSON parse, and is it an object?"]
    F -->|No| X5["400"]
    F -->|Yes| R
```

- **Host**: by default only `localhost`, `127.0.0.1` and `::1` are accepted. To access the app through another address or domain name, put it in the environment variable `XEXAM_ALLOWED_HOSTS` (separated by commas, spaces or semicolons). `XEXAM_ALLOW_ANY_HOST=1` turns off the Host check (use it only when authentication is already in front of the app, for example Cloudflare Access).
- **Origin** (checked only on write requests): only the **hostname** is compared (not the scheme or the port), so access through an HTTPS domain is not blocked by mistake. Requests without an `Origin` header pass (command-line tools are not cross-site requests from a browser). When a proxy rewrites Host to the origin server's address, put the public domain in `XEXAM_ALLOWED_ORIGINS`.
- The backend **reads only the real `Host` header** and never reads `X-Forwarded-*`. Nginx does not forward them either.
- Other methods (PUT, DELETE, OPTIONS, …) go through the Host check too (403 JSON), then get **405** with `Allow: GET, HEAD, POST`.
- **Request sizes** *(v3.8)*: Nginx receives a whole body before the backend can check the session, so each route has a small limit of its own. A larger body gets **413** without reaching the service:

  | Route | Largest body |
  |---|---|
  | `POST /api/attempt`, `/api/study/saved` | 1 MiB (the backend itself refuses JSON over 1,000,000 bytes) |
  | `POST /api/upload` | 80 MiB |
  | `POST /api/ai/import/upload` | 20 MiB (less when AI settings say so) |
  | every other route under `/api/ai/` | 256 KiB (ai-service itself: 128 KiB) |
  | every other route under `/api/` | 64 KiB (20 MiB before v3.8) |

  The answer is `{"error": "too large"}` on the ordinary routes, the message of the upload on `/api/upload` and an `ai.*` code on the AI routes.
- *(v3.8)* The backend runs a POST to its end even when the client is gone in the meantime, so what was written also reaches the activity log. Only an upload (`POST /api/upload`) is given up then: nobody could confirm it.
- The response to a rejected request states which Host or Origin you sent and which value to add to which option. **The log** *(v0.7)*: the first rejection after a quiet minute gets its own line (`rejected GET /api/bank: Host "…" is not in the allowed list`); the ones that follow are summed up at most once a minute (`rejected N request(s) by the Host / Origin check since the last report; the last one: …`), also when no further request comes. The log text is always English; the 403 body keeps its Chinese text. Anyone who can reach the server can cause these rejections without signing in, so one line each could push every other line out of the system log (`GET /api/logs`).

### Session and access level *(v0.6)*

The session check runs right after the Host (and, for a POST, the Origin) check, **before any of the request body is read**:

| Situation | Answer |
|---|---|
| A **Public** route | Passes. `GET /api/auth/state` reads the session if there is one; the others never look at it |
| No valid session (no `xexam_session` cookie, an unknown one, or the account was disabled) | **401** `请先登录。` ("Please sign in first.") |
| The session has run out *(v1.3)* | **401** `登录已过期，请重新登录。` ("Your sign-in has expired. Please sign in again.") with `"code": "auth.expired"`, also from `GET /api/auth/state`. Each browser is told once; afterwards it has no valid session. *(v3.8)* It is told as well when the hourly clean-up or a start of the server had already deleted the session (remembered in memory for 7 days, at most 1000 sessions, not over a restart) |
| The account must choose a new password | **403** `请先设置新密码。` ("Please choose a new password first.") on every route except the public ones (`GET /api/info`, `GET /api/auth/state`, `POST /api/auth/login`) and `POST /api/auth/password`, `POST /api/auth/name` (which itself answers this 403 then) and `POST /api/auth/logout` |
| *(v2.6)* The account has no username yet (`needsName`) and no password change is due | **403** `请先设置用户名。` ("Please set a username first.") on the same routes; `POST /api/auth/name`, `POST /api/auth/password` and `POST /api/auth/logout` stay open |
| An **Admin** route, called by a plain user | **403** `只有管理员可以进行这个操作。` ("Only an administrator can do this.") |
| A **Bank manager** route, called by a plain user without the permission *(v0.7)* | **403** `你没有管理题库的权限，请联系管理员。` ("You do not have permission to manage question banks. Ask an administrator.") |

- A path that is not in the route table needs a session too: without one it gets 401, with one 404 (GET: `text/plain` `not found`; POST: `{"error": "not found"}` after the Content-Type, size and JSON checks).
- The session is read from the `xexam_session` cookie only. The role and the **Bank manager** permission are read from the database with the session on every request, so a change by an administrator applies to the user's very next request.
- How long a session lasts depends on its rule *(v1.3)*: administrators 24 hours without activity and 7 days in all; users who chose to stay signed in 30 days without activity; other users 12 hours without activity or until the browser closes. Activity is written at most once a minute; polls and state reads (`GET /api/auth/state`, `/api/info`, `/api/study/saved`, `/api/push/config`, `/api/logs`, `/api/activity`, `/api/activity/settings`, `/api/figure`) do not count. The cookie of a 30-day session is sent again at most once an hour, and only on requests whose scheme is known: with `XEXAM_COOKIE_SECURE=1`, or when the request carries an `Origin` header (every browser POST does). That way it never loses the `Secure` of a cookie issued over HTTPS.
- Records, the wrong-answer notebook, progress and settings always belong to the signed-in user: their id comes from the session, never from the request. Another user's record answers exactly like a record that does not exist.

### What each user sees and manages *(v0.7)*

- **Administrators** see and manage every question bank.
- A **plain user** sees exactly the banks an administrator chose for them (`banks` in `GET /api/users`, a list of ids, possibly empty). With `newBanks` (**Include banks imported later**) every bank created later is added to that list when it is created; existing banks are never added by it. A plain user with the **Bank manager** permission also sees the banks they imported themselves (only while they hold the permission: without it they see their own banks only when those are among the chosen ones).
- A **bank manager** imports new banks (they become the owner) and updates or deletes only the banks they own. Updating or deleting a bank of an administrator or of another user answers **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。` ("You did not upload this question bank. You can only update or delete question banks you uploaded yourself."); the check runs inside the write transaction, so nothing is written.

For a user who does not see every bank, every route follows the same rule:

| Route | What they get |
|---|---|
| `GET /api/bank` | Only the questions and sheets of their banks; `file` / `mtime` are those of the latest import into one of their banks |
| `GET /api/banks` | Only their banks; `studied` and `records` count their own study data |
| `GET /api/progress` | `questions` holds the statistics of questions of their banks only (the wrong-answer notebook and its review follow it); `history` is unchanged |
| `POST /api/attempt` | A question of a bank they cannot see is treated exactly like a deleted one: it is not counted and comes back in `notCounted` |
| `GET /api/records` | Every one of their records stays as history, with the bank names saved in it |
| `GET /api/record` | A question of a bank they cannot see has `"question": null`, like a deleted question (no question text) |
| `GET /api/auth/state` | `library` follows only their banks and their access |
| `GET /api/info` | The same for everyone: only the version, the architecture and `canShutdown` (the route is public and serves the container health check) |

## 4. Endpoint details

### `GET /api/info`
```json
{"version": "2.0", "arch": "x86_64", "canShutdown": false}
```
Public. The version number is `CODE_VERSION` from the `VERSION` file (or `XEXAM_VERSION`); `arch` is the CPU architecture of the server; `canShutdown` is `true` only when the program was started with `--allow-shutdown`. *(v0.7.5)* The key `bankCount` (the number of active questions in the whole library) is gone: the route is public, and signed-in pages count the questions they may see from `GET /api/bank` and `GET /api/banks`. The route still reads the database, so it answers 500 when the database cannot be read, and the container health check (which asks this route) reports the backend as unhealthy.

### `GET /api/auth/state` *(v0.6)*
Public. Signed out (no cookie, or a session that is not valid any more):

```json
{"user": null, "defaultAdmin": "admin"}
```

`defaultAdmin` is the username of an enabled administrator that still has the default password `admin` (the lowest id first), or `null`. The sign-in page uses it to tell the owner how to sign in the first time, with the account's real name (it may have been renamed). Changing or resetting that password, or disabling, demoting or deleting the account ends it.

Signed in (also while the account must choose a new password):

```json
{"user": {"id": 1, "username": "admin", "displayName": "Ann", "needsName": false, "role": "admin", "mustChangePassword": false, "canManageBanks": true, "canDownloadBanks": true, "aiAllowed": true}, "library": "3f0c9a7d5e21b4c88a9d0e6f17b2c453", "categories": "9b1e7c3a4d5f60821c7e0a4b3d9f5e12", "saved": "", "study": "5a0f3b1c9d7e42688b6c1d0e9f3a7b24", "prefs": "c17d2e8f40b95a3661d8e2f7a90b4c35", "aiAvailable": true, "session": {"rule": "admin", "idleSecs": 86400, "hardEndsAt": "2026-11-21 07:20:00", "hardEndsIn": 604800}, "logVisits": true, "push": {"enabled": true, "required": false}, "version": "3.9", "now": "2026-11-14 07:20", "aiService": {"connected": true, "stopped": false, "lastSeen": 1789900000, "version": "3.9", "enabled": true, "link": true}}
```

- *(v2.6)* `username` is the **login** (since v2.6 an e-mail address for every account the screens create; older logins such as `admin` stay valid). `displayName` is the user's own **username**, the name the screens show to everyone (the leaderboard, the greeting, the top bar, the menu), or `null` while it is not set; `needsName` is `true` exactly then. A session with `needsName` (or `mustChangePassword`) is held at the setup pages: see "Session and access level" in section 3.
- `role` is `admin` or `user`. `canManageBanks` *(v0.7)* is `true` for every administrator, and for a plain user with the **Bank manager** permission. `canDownloadBanks` *(v1.6)* is `true` for every administrator, and for a plain user with the **Download banks** permission. `aiAllowed` *(v0.8)* is `true` for every administrator, and for a plain user with **AI+**; whether the user can use AI right now is in `GET /api/ai/status`. The same `user` object is in the answers of sign-in and of the password change.
- `library` is an opaque stamp of the question banks the user may see: 32 hexadecimal digits, a digest that publishes none of the numbers it is made of. It changes whenever one of those banks is imported, replaced or deleted (also by the `import` command, from another process), and *(v0.7)* whenever the banks the user may see or manage change (an administrator assigned banks or changed the permission, a bank changed owner). Open pages compare it and re-read the banks when it changes. For a user limited to some banks, the stamp is made only of those banks: it neither reveals nor follows the size, the question count or the update times of the banks they cannot see.
- `categories` *(v3.1)*, right after `library`, signed in only: an opaque stamp (32 hexadecimal digits) of the categories and the places of the banks the user can see in them. It changes when an administrator creates, renames, deletes or reorders categories or moves banks, and also when the set of visible banks changes. Open pages compare it and re-read `GET /api/banks` when it changes; `library` is not affected by category edits.
- `saved`, `study` and `prefs` *(v3.8)*, signed in only: three more opaque stamps, so that an open page notices what another device of the same account changed. `saved` stands for the unfinished sessions (`GET /api/study/saved`, where it is called `stamp`) and is `""` when there is none; `study` for the records and the wrong-question statistics (`GET /api/records`, `GET /api/progress`; it follows the number of records, the newest id, how many questions have statistics with how many answers and, since v3.9, the study days); `prefs` for the stored settings (`GET /api/settings`). A page reads a stamp before the data it stands for and keeps it only once the data has arrived. All three are cheap to make, because open pages ask for them regularly.
- `session` and `logVisits` *(v1.3)* and `push` *(v3.1)* are described under "v1.3 additions to the public routes" below.
- `version` *(v3.8)*: the running version, the same as in `GET /api/info`, so that an open page notices an upgrade.
- `now` *(v3.9)*, signed in only: the local time of the server as `YYYY-MM-DD HH:MM`, the clock that writes `at` of the records. The page takes "today" from it, so that Home counts the right day also in a browser of another time zone.
- `aiAvailable` *(v0.8, round 2)* is `true` while AI+ is available: ai-service has reported to the backend less than 60 seconds ago (and did not say it was stopping) **and** its **AI+ feature** switch in AI settings is on. It is the same for every signed-in user. The User management page uses it to decide whether to show the AI+ switches, and the backend uses it to refuse them (`POST /api/users/update` and `create`, below).
- `aiService` *(v0.8, round 2)* is in the answer for **administrators only** (a plain user's answer has no such key). It is what the backend knows about ai-service, from its last report (the backend never calls ai-service; ai-service reports every 25 seconds, at once after a change, and once when it stops: section 6, `POST /internal/ai/heartbeat`). The report is kept in memory, so after a backend restart `lastSeen` is `null` until the next report arrives (usually within 5 seconds since v3.8, 25 at the latest).

| Key | Meaning |
|---|---|
| `connected` | `true`: a report is less than 60 seconds old and it is not a stopping report |
| `stopped` | `true`: the last report said ai-service is shutting down (whatever its age) |
| `lastSeen` | Unix seconds of the last accepted report since the backend started; `null` when there is none |
| `version` | The version in the last report, or `null` |
| `enabled` | The AI+ feature switch as the last report says, while `connected`; `false` when not connected |
| `link` | `true` when the backend has an internal token loaded (the AI link is on) |

### `POST /api/auth/login` *(v0.6)*
Public. Body: `{"username": "…", "password": "…"}` (both strings, otherwise **400** `请求的格式不对。`). The username is trimmed and compared ignoring case. `username` is the login (*v2.6*: the e-mail address); a display name is never accepted here, because no login can equal another account's display name. The sign-in page itself refuses anything that does not look like an e-mail address, except `admin`; the server accepts every login as before.

- **200** `{"user": {…}, "session": {…}}` (the same objects as in `GET /api/auth/state`) with these cookies (a third one, `xexam_did`, since v3.1: see below):
  - `xexam_session=<43 characters>; HttpOnly; SameSite=Strict; Path=/`, with a `Max-Age` that depends on the session rule (see "v1.3 additions to the public routes"). Every sign-in gets a new random token; the database stores only its SHA-256. A user has at most 20 sessions; a new sign-in beyond that ends the other sessions that would expire first; the new one always stays *(v3.5)*.
  - `xexam_device=<43 characters>; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=34560000` (400 days): marks a browser where this account signed in before. It is a keyed hash of the account's current password hash, so a new password retires it; nothing is stored for it.
  - Both get `Secure` only when the request's `Origin` is `https://…` or `XEXAM_COOKIE_SECURE=1`, so sign-in works over plain HTTP on a LAN.
- **401** `邮箱或密码不对。` ("The e-mail or password is not correct."; before v2.6 `用户名或密码不对。`) for a wrong password, an unknown username and a disabled account alike, after the same amount of work, so the answer never says whether a username exists.
- **429** `{"error": "登录失败次数太多，请稍后再试。", "retryAfter": <seconds>}` ("Too many failed attempts. Please try again later.") with a `Retry-After` header, while the sign-in is locked. During a lock every attempt gets 429, even with the right password, and 429 answers do not count as failures.

The lock escalates in rounds: 5 failures within 15 minutes lock the sign-in for 1 minute; after that every round allows 3 failures and locks for 5 minutes, 15 minutes, 30 minutes, 1 hour, then 1 day. The state belongs to the account (its user id, so a rename keeps it); a name without an account gets the same rounds. Attempts from a browser that carries the account's `xexam_device` cookie are counted apart from all other browsers, so somebody guessing a username cannot lock its owner out of the browsers they used before. A successful sign-in, an administrator's password reset or **Unlock**, *(v3.8)* your own password change, a restart of the backend, or 24 quiet hours start the account over. Details and the reasons: [security.md](security.md).

### `POST /api/auth/logout` *(v0.6)*
Signed in (also while a new password is required). Body `{}` or empty. Deletes this session and answers `{"ok": true}` with an expired cookie (`xexam_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`).

### `POST /api/auth/password` *(v0.6)*
Signed in (also while a new password is required). Body: `{"current": "…", "password": "…", "displayName"?: "…"}`. `current` is required unless the account must choose a new password (then the session proves who it is). *(v2.6)* `displayName` is the username, cleaned and checked like in `POST /api/auth/name`; it is **required while the account has none** (`needsName`; missing or blank: **400** `请输入用户名。`), optional otherwise (`null` = absent). The password and the name are written in one transaction: a name that breaks the rule or is taken refuses the whole request and nothing is written.

- **200** `{"user": {…}}` with `mustChangePassword: false` (and, with a name, `needsName: false`). Every session of the account ends, this one included: this browser gets a **new** `xexam_session` cookie (and the `xexam_device` cookie of the new password), so the account's other browsers are signed out and a copied cookie stops working. *(v3.8)* The sign-in lock of the account is lifted, for every browser, so your other devices can sign in with the new password at once.
- **400** `请求的格式不对。` when `password` (or a required `current`) is missing or not a string; `密码需要 8–128 个字符。` ("The password needs 8 to 128 characters."); `新密码不能和原来的一样。` ("The new password must be different from the old one.").
- **403** `当前密码不对。` ("The current password is not correct."). Wrong current passwords are counted in the same sign-in buckets as failed sign-ins, so the lock (**429**, as above) applies here too.
- **401** `请先登录。` when the account was disabled or deleted, or its password was changed or reset elsewhere while the request ran (nothing is written).
- *(v2.6)* **400** `请输入用户名。` / `用户名最多 20 个字，不能包含 @ 或控制字符。` and **409** `这个用户名已经有人用了。` for the `displayName`, as below; a `displayName` that is not a string or `null` is **400** `请求的格式不对。`. A name sent with the password adds the activity note `{"oldName", "newName"}` to the `auth.password` row.

### `POST /api/auth/name` *(v2.6)*
Signed in, also while the name is the only thing missing; while the account must still choose a new password it answers **403** `请先设置新密码。` (the password comes first, and `POST /api/auth/password` takes the name with it). Body: `{"displayName": "…"}`. Sets or changes the caller's own username (display name); the session stays as it is. Administrators never set another user's name: there is no such field in the user routes.

- **The rule** (`auth::clean_display_name`, mirrored in `frontend/src/domain/user-name.ts`): the text is trimmed and every run of whitespace (tabs and line breaks too) becomes one space; then it must have 1 to 20 characters (Unicode scalar values, any script) and no `@` (so a name never looks like an e-mail login), no control character and no invisible format character (zero-width characters, bidirectional controls, the soft hyphen, the byte order mark and similar, which could make two names look alike or turn the text around). The cleaned text is what is stored and returned.
- **Exclusive**: the name must not be another account's display name **or login**, compared ignoring the case of ASCII letters (SQLite `NOCASE`; other scripts compare exactly). Your own name in another letter case is allowed (it changes the capitals). Checked inside the write transaction, backed by the unique index `idx_users_display_name`.
- **200** `{"user": {…}}` (the object of `GET /api/auth/state`, now with the name and `needsName: false`).
- **400** `请输入用户名。` ("Enter a username.") when `displayName` is missing, `null` or blank; `用户名最多 20 个字，不能包含 @ 或控制字符。` ("The username can have up to 20 characters and no @ or control characters.") when it breaks the rule; `请求的格式不对。` when it is not a string.
- **409** `这个用户名已经有人用了。` ("This username is already taken.") when another account has it as its name or its login.
- **401** `请先登录。` when the account was disabled or deleted while the request ran.
- Activity: `auth.name` with the note `{"oldName": <previous name or null>, "newName": "…"}`; the service log gets one line with the login and the previous name.

### `GET /api/users` *(v0.6)*
Admin. Every account, ordered by id:

```json
{"users": [{"id": 2, "username": "cook@example.com", "displayName": "Cook", "role": "user", "disabled": false, "createdAt": "2026-11-10 14:00", "lastLoginAt": "2026-11-10 15:02", "mustChangePassword": false, "records": 12, "banks": [1, 3], "newBanks": true, "canManageBanks": true, "canDownloadBanks": false, "ai": true, "ownedBanks": [3], "lastActiveAt": "2026-11-10 15:20:41", "online": true, "lastLoginIp": null, "lastLoginLocation": null, "lastActiveIp": null, "lastActiveLocation": null, "lastActiveUa": "Mozilla/5.0 …", "lock": null, "aiSuspended": false, "devices": 2}], "signinInfo": false, "aiAvailable": true, "geoSource": "cloudflare", "aiServiceUp": true}
```

- `displayName` *(v2.6)*, after `username` (the login): the username the user chose, or `null` while it is not set. It is read only here; only the user sets it (`POST /api/auth/name`).
- `createdAt` / `lastLoginAt` are local times `YYYY-MM-DD HH:MM`; `lastLoginAt` is `null` before the first sign-in.
- `records` is the number of the user's study records (exams and practice).
- `online` *(v3.8)*, after `lastActiveAt`: `true` while one of the user's sessions was active in the last 300 seconds. It is worked out on the server, because `lastActiveAt` is a text in the server's time zone; it is `false` at once when the user has signed out everywhere. `lastActiveAt`, the four address and place keys, `lastActiveUa`, `signinInfo`, `geoSource` and `aiServiceUp` *(v1.3, v1.4)* are described under "v1.3 additions to the public routes" below.
- `banks` *(v0.7)*: the ids of the banks the user sees, ascending (only banks that still exist; `[]` = none). It is always a list: `"all"` is only a shorthand for writing (below).
- `newBanks` *(v0.7)*: **Include banks imported later**. `true`: every bank created from now on (an import as a new bank by anyone, or the command-line `import`) is added to `banks` in the same transaction. It never adds an existing bank.
- `canManageBanks` *(v0.7)* is the stored **Bank manager** permission. `banks`, `newBanks` and `canManageBanks` are kept across role changes but matter only while the account is a plain user: administrators see and manage every bank.
- `canDownloadBanks` *(v1.6)*, after `canManageBanks`: the stored **Download banks** permission (default `false`). It is kept across role changes like `canManageBanks`, matters only while the account is a plain user, and administrators may always download.
- `ai` *(v0.8)*: the stored **AI+ feature** switch of the user. It matters only for plain users (administrators may always use AI while it is on) and only while the AI+ feature is on in AI settings. It is kept when AI+ is not available.
- `aiSuspended` *(v0.8, round 2)*, after `lock`: `true` when an administrator paused the user's **AI+ feature** in AI settings (section 5, `suspend`; the screens say Pause / Paused, the JSON keeps the name `suspended`). It comes from ai-service's last report, so it is `false` for everybody while the backend has no report (for example right after a restart) and always `false` for administrators, who cannot be suspended. It is separate from `ai`: a pause does not change the stored switch.
- `devices` *(v3.1)*, the last key (after `aiSuspended`): the number of device rows of the user (section 4.10 of [database.md](database.md)). The user's devices themselves are in `GET /api/users/devices`.
- `aiAvailable` *(v0.8, round 2)*, a top-level key next to `users`: the same value as in `GET /api/auth/state`. **Every answer that returns the user list** has it (`create`, `update`, `password`, `delete`, `unlock` too).
- `ownedBanks` *(v0.7)*: the ids of the banks the user imported as new banks (they own them), ascending.
- `lock`: the in-memory sign-in state of the account. `null` while it is in the first round and not locked; otherwise:

```json
{"until": "2026-11-10 15:20:07", "retryAfter": 298, "round": 2, "triesLeft": 0, "knownBrowser": false, "otherUntil": null, "otherRetryAfter": 0}
```

| Key | Meaning |
|---|---|
| `until` | Local time `YYYY-MM-DD HH:MM:SS` when the running lock ends; `null` when not locked |
| `retryAfter` | Seconds until then; `0` when not locked |
| `round` | While locked: the round that ended in this lock (1 = the first, one-minute lock). Otherwise: the round in progress (2 or more) |
| `triesLeft` | Failures left in the round in progress before the next lock (`0` while locked) |
| `knownBrowser` | `true`: the state shown counts sign-ins from browsers where the user signed in before; `false`: from every other browser. When both are tracked, the one that holds the user back more is shown |
| `otherUntil` / `otherRetryAfter` | Set only when the other browsers are locked at the same time, so the account is locked in every browser: the end of that second lock and its seconds (`null` / `0` otherwise) |

### `GET /api/users/records?user=<int>` *(v2.7)*
Admin, read only. The study records of the user `user`, for the **Study records** page that User management opens. The answer is the one of `GET /api/records` for that user (`{"records": [RecordSummary, …], "retention": 500, "days": [...]}`, the last finished first, every kept record; `days` since v3.9) with one more key, `user`: `{"id": <int>, "username": "<login>", "displayName": "<username>" | null}`. It works for every account, other administrators and the caller included. `user` must be exactly one query parameter of 1–18 ASCII digits (percent-encoding is decoded) → otherwise **400** `请求的格式不对。`; an unknown user → **404** `这个用户不存在（可能已被删除），请刷新页面后再试。`. A plain user gets **403** `只有管理员可以进行这个操作。`.

A read of the list writes the activity entry `users.viewRecords` (object: the user's login, no detail); a `HEAD` does not, and neither does a later page asked with `offset` above 0 or `page` above 1 (the page itself sends neither). There is no route to delete, retake or review another user's records, and `GET /api/records`, `GET /api/record` and `POST /api/records/delete` stay the caller's own.

### `GET /api/users/record?user=<int>&id=<int>` *(v2.7)*
Admin, read only. One record of the user `user`, as `GET /api/record?id=` answers it (`{"record": RecordSummary, "items": [...]}`) for a viewer who sees every bank, so a question is `null` only when it no longer exists, plus the same `user` key as above. `record` has **no** `sessionKey` and **no** `startedAt` (the keys of the user's AI chats are not handed out). `user` and `id` must each be exactly one query parameter of 1–18 ASCII digits → otherwise **400** `请求的格式不对。`; an unknown user → **404** `这个用户不存在（可能已被删除），请刷新页面后再试。`; an unknown id, or a record that belongs to another user, → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。`. A successful read (not a `HEAD`) writes `users.viewRecords` with the detail `{"record": <id>}`.

### `POST /api/users/create` *(v0.6)*
Admin. Body: `{"username": "…", "password": "…", "role": "admin" | "user", "banks": "all" | [<bank id>, …], "newBanks": <bool>, "canManageBanks": <bool>, "canDownloadBanks": <bool>, "ai": <bool>}`. *(v0.7)* `banks` defaults to `[]` (the new user sees no bank until an administrator chooses some), `newBanks` to `false` and `canManageBanks` to `false`; *(v1.6)* `canDownloadBanks` to `false`; *(v0.8)* `ai` (**AI+**) to `false`. Creating a user with `ai: true` also logs `user "<admin>" turned AI+ on for user "<name>"`; *(v0.8, round 2)* while AI+ is not available (see `aiAvailable` above) it is refused with **409** `ai.serviceOff` and the user is not created. `ai: false` or no `ai` works as always. `"banks": "all"` is a shorthand: every bank that exists now and, unless `newBanks` is given, `newBanks: true`. Duplicate ids are ignored. The new account is enabled and must choose a new password at its first sign-in. Answer: `{"users": [...]}` as in `GET /api/users`.

Usernames (the logins) have 1–40 characters (ASCII letters, digits and `. _ - @`, surrounding spaces removed) and are unique ignoring case; passwords have 8–128 characters. *(v2.6)* The rule of the server is unchanged; the **User management** page asks for an e-mail address (`x@y.z`, no spaces) for a new login and for a changed one. A login must also not be another account's display name (ignoring case). The new account has no display name: it chooses one at its first sign-in.

| Answer | When |
|---|---|
| **400** `邮箱不对：1–40 个字符，只能用字母、数字和 . _ - @。` ("The e-mail is not valid …"; before v2.6 `用户名不对：…`) | `username` missing, not a string, or breaking the rule |
| **400** `密码需要 8–128 个字符。` | `password` too short or too long |
| **400** `请求的格式不对。` | `password` missing or not a string; `role` missing or not `admin` / `user`; `banks` neither `"all"` nor a list of integers; `newBanks`, `canManageBanks`, `canDownloadBanks` or `ai` not a boolean |
| **400** `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。` ("One of the chosen question banks does not exist …") *(v0.7)* | An id in `banks` is not an existing bank (or not a positive integer); nothing is created |
| **409** `这个邮箱已经有人用了。` ("This e-mail is already in use."; before v2.6 `这个用户名已经有人用了。`, which now means a taken display name) | Another account has that login, or *(v2.6)* that display name (ignoring case) |
| **409** `{"error": "请先在 AI 设置里开启 AI+ 功能。", "code": "ai.serviceOff"}` ("Turn on the AI+ feature in AI settings first.") *(v0.8, round 2)* | `ai: true` while AI+ is not available. It is checked after the body was validated (a malformed `ai` is still 400) and before anything is written or the password is hashed |

### `POST /api/users/update` *(v0.6)*
Admin. Body: `{"id": <int>, "username"?, "role"?, "disabled"?, "banks"?, "addBanks"?, "removeBanks"?, "newBanks"?, "canManageBanks"?, "canDownloadBanks"?, "ai"?}`; a key that is left out stays unchanged. Answer: `{"users": [...]}`.

- Disabling an account or changing its role ends its sessions. A rename, a change of `banks`, `newBanks`, `canManageBanks`, `canDownloadBanks` or `ai` keeps them; the change applies at the user's next request.
- `ai` *(v0.8)* switches the **AI+ feature** of the user on or off. It applies to the next AI request at once (the backend checks every AI request), and an answer being written for the user stops within about 2 seconds when it is switched off; the user's AI chats and memories are kept. A change is logged as `user "<admin>" turned AI+ on for user "<name>"` (or `off`).
- *(v0.8, round 2)* While AI+ is not available (ai-service not connected, or the AI+ feature off in AI settings), **any request with an `ai` key is refused as a whole** with **409** `{"error": "请先在 AI 设置里开启 AI+ 功能。", "code": "ai.serviceOff"}`: `true` or `false`, equal to the stored value or not, alone or together with other fields. Nothing is written and nothing is logged. A request without `ai` is not affected. The stored switches of all users are kept while AI+ is unavailable and are in force again once it is.
- `banks` replaces the chosen banks (a list of ids, `[]` = no bank; or `"all"`, every bank that exists now, which also sets `newBanks: true` unless `newBanks` is given). `newBanks` alone changes only the flag: unticking it keeps the banks the user has.
- *(v3.5)* `addBanks` and `removeBanks` (lists of bank ids; missing or `[]` = nothing) change single banks instead of the whole list: the result is the banks the user has at the moment of the save, plus `addBanks`, minus `removeBanks`. A bank granted meanwhile therefore stays. They leave `newBanks` alone and may be sent with every other field except `banks`. Duplicates, an `addBanks` id the user already has, and a `removeBanks` id that is gone or not assigned are no error. **400** `请求的格式不对。` together with `banks` (even as an empty list), for the same id in both lists, or for anything but a list of integers; **400** `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。` for an `addBanks` id that is not an existing bank, or an id below 1 in either list. After a refusal nothing is written, the other fields included. `POST /api/users/create` does not have the two fields. The User management page uses them.
- **400**: as for create (`username`, `role`, `banks`, `newBanks`, `canManageBanks`, `canDownloadBanks`, `ai`; `disabled` not a boolean → `请求的格式不对。`; `id` missing or not an integer (a boolean is not) → `请求的格式不对。`).
- **404** `这个用户不存在（可能已被删除），请刷新页面后再试。` ("This user does not exist …").
- **409** `不能对自己的账户做这个操作。` ("You cannot do this to your own account.") when you disable yourself or change your own role; `至少要保留一个启用的管理员。` ("At least one enabled administrator must remain.") when the change would leave no enabled administrator; `这个邮箱已经有人用了。` *(v2.6; before, `这个用户名已经有人用了。`)* when another account has the new login as its login or display name.

Every check runs in the same transaction as the write, so two requests can never both pass it.

### `POST /api/users/password` *(v0.6)*
Admin. Body: `{"id": <int>, "password": "…"}`. Gives another user a new initial password: they must choose a new one at their next sign-in, their sessions end, their `xexam_device` cookies stop matching, and their sign-in lock is cleared. Your own password goes through `POST /api/auth/password` (here: **409** `不能对自己的账户做这个操作。`). Other errors: 400 (password rule, malformed body), 404 (unknown user).

### `POST /api/users/delete` *(v0.6)*
Admin. Body: `{"id": <int>}`. Deletes the account with its sessions, study records (with their detail), wrong-answer statistics, settings and chosen banks. *(v0.7)* The question banks the user owned are not deleted: they now belong to the administrator who deleted the user. *(v0.8)* The user can no longer reach the AI routes at once; ai-service removes their AI chats and memories at its next reconcile (within 10 minutes, or when an administrator opens the AI users list). **409** for yourself and for the last enabled administrator; **404** for an unknown id.

### `POST /api/users/unlock` *(v0.6)*
Admin. Body: `{"id": <int>}`. Clears the account's sign-in state completely, for every browser (back to round 1, 5 tries), whether a lock is running or the account is only past round 1. It works by user id, so it works after a rename, and also for your own account. **404** for an unknown id. Answer: `{"users": [...]}`.

### `GET /api/bank`
Signed in. `file` / `mtime` are the file name and time of the most recent import (of a bank the user may see); `questions` contains only active questions, of every bank the user may see, grouped by bank id (ascending) and in each bank's order; in `sheets`, each sheet name has a count of usable questions and a count of deactivated ones (sheets with the same name in different banks are counted together; `GET /api/banks` has the per-bank numbers). *(v3.8)* The sheets of a bank are in the order of their first active question, as in the workbook; sheets whose questions are all deactivated come last. For the fields of a question, see `Question` in [openapi.yaml](openapi.yaml).
Since v0.5 every question ends with one more key, `"bank": <bank id>` (after `row`).

The key order of a question is `kind, tag, stem, options, items, answer, translation, zh, [english, en,] [lang, ja,] explanation, mnemonic, note, [explain,] [figures,] id, sheet, row, bank`. The keys in brackets appear only for the questions that have them, so the output for older files is byte-for-byte the same as before. Since v0.7 only the six-column layout can be imported and the questions of the older layouts are retired at every start, so `GET /api/bank` normally holds six-column questions only; the older forms still appear in `GET /api/record`, for the retired questions of earlier records:

- **Three-column layout** (A question, B Chinese, C answer): none of them.
- **Four-column layout** (A English, B Chinese, C Japanese, D answer): `english` (the original text of column A) and `en` (the English split up following the Japanese structure). `stem`, `options`, `items` and `answer` come from the Japanese in column C.
- **Six-column layout** *(v0.7)* (A English, B Chinese, C Japanese question; D English, E Chinese, F Japanese answer and explanation): English is authoritative, so `stem`, `options`, `items` and `answer` are the English ones and `"lang": "en"` says so; `zh` (column B) and `ja` (column C) are the other two languages split up along the English structure (`null` / missing when they do not line up); `explain` holds the explanation, memory aid and answer note of each language: `{"en": {"explanation", "mnemonic", "note"}, "zh": {…}, "ja": {…}}`, a language without any of the three left out. `explanation` / `mnemonic` / `note` stay for older clients (the Chinese text when there is one, else the Japanese, else the English). A hotspot question's `tag` is `HOTSPOT` (`ホットスポット` in the older layouts).

A hotspot question in `zh` / `en` / `ja` has one more key, `choices`: the options for each sub-item, written in that language.

**Pictures** *(v3.7)*: a question that has pictures, for itself or for its explanation, has `figures`, a list of `{"at", "lang", "hash", "w", "h"[, "alt"]}`: `at` is `stem` (question) or `explain` (explanation), `lang` is `en`, `zh` or `ja`, `w` and `h` are the size in pixels, `alt` is the alt text from Excel (left out when there is none). The picture itself comes from `GET /api/figure` with the question's `bank` and this `hash`; it is never inside this answer. A question without pictures does not have the key. The same list is in the questions of `GET /api/record` and `GET /api/users/record`.

### `GET /api/banks` *(v0.5)*
Signed in. A question bank is one imported workbook. The banks the user may see, ordered by `id`:

```json
{"banks": [{"id": 1, "name": "Kitchen basics", "filename": "Kitchen basics.xlsx", "legacy": true, "createdAt": "2026-11-10 14:00", "updatedAt": "2026-11-10 15:00", "total": 5, "inactive": 0, "sheets": [{"name": "Cooking", "usable": 3, "inactive": 0}, {"name": "Safety", "usable": 2, "inactive": 0}], "studied": 4, "records": 3, "ownerId": 1, "owner": "admin", "manageable": true, "categoryId": 1, "sort": 1}], "categories": [{"id": 1, "name": "Everyday life", "sort": 0}]}
```

- `name` is the file name without `.xlsx` when the bank was created (` (2)`, ` (3)`, … are appended when another bank already has that name); updating the bank changes `filename` and `updatedAt`, never `name`.
- `legacy`: the bank that holds the data from before v0.5, and the target of uploads without `X-Bank-Target`. Its question ids are the plain question ids of section 4.1 of [database.md](database.md); every other bank uses bank-scoped ids, so the same workbook can be imported as two independent banks.
- `total` = active questions, `inactive` = deactivated ones; `sheets` is in the order of the first active question of each sheet and also lists sheets whose questions are all deactivated (`usable` 0; *(v3.8)* always at the end).
- `studied` = how many of the bank's questions (active or not) have statistics; `records` = how many study records name this bank. For an administrator they count every user's data (what a deletion with study data removes); for everyone else *(v0.7)* only their own.
- `ownerId` / `owner` *(v0.7)*: the id and username of the user who imported the bank as a new bank (banks from before v0.7 belong to the first administrator). Only administrators get both; any other user gets `ownerId` only for their own banks (`null` otherwise) and `owner` always `null`, so the bank list never names other accounts.
- `manageable` *(v0.7)*: whether this user may update and delete the bank (administrators: always; bank managers: their own banks; others: never).
- `categoryId` and `sort` *(v3.1)*, after `manageable`: the category of the bank (`null` = uncategorised) and its position in its group (1 to n once placed; `0` = not placed yet). The banks of a group are ordered by `((sort = 0), sort, id)`, so a bank that was never placed comes after the placed ones. Moving a bank never changes `updatedAt`.
- `ai` *(v1.1)*, always last and only on an AI-generated bank: `{"source": "bank" | "scope" | "wrong" | "file", "from": [<names of the source banks this user can see>], "author": "<login>", "made": <int>, "goal": <int>, "at": "…"}`; a bank made from a file also has `file` (the file name) and `mode` (`questions` or `material`) after `from`, and with `questions` the list `skipped` (the numbers of the questions that were left out).
- `categories` *(v3.1)*, a top-level key after `banks`: `[{"id": 1, "name": "Everyday life", "sort": 0}]`, ordered by `(sort, id)`. An administrator gets every category; everyone else only the categories that hold at least one bank they can see (empty when no category exists, and then every page looks as before). Section 4.11 of [database.md](database.md).
- The `ETag` of this answer (section 4, `GET /api/bank`) changes with the categories and with every bank's place too, so a page that is open refreshes when only the order changed; the `library` stamp does not (it follows the questions only).

### `GET /api/figure?bank=<int>&hash=<32 hex>` *(v3.7)*
Signed in. One picture of a question or explanation, exactly as it was in the workbook; `HEAD` answers the same headers without a body. `bank` and `hash` are the ones of the question (`figures` in `GET /api/bank`), each given exactly once; `hash` is 32 lower-case hex digits.

- **200**: the bytes, with `Content-Type: image/png`, `image/jpeg` or `image/gif`, `Cache-Control: private, max-age=2592000, immutable` (30 days) and `Cross-Origin-Resource-Policy: same-origin`. The address contains the hash of the content, so a changed picture has a new address.
- **400** `请求的格式不对。`: a parameter is missing, malformed or given twice.
- **404** `这张图不存在。` ("This picture does not exist."): the same answer for a bank that does not exist, a bank the user may not see and a picture the bank does not have. The user's access is read from the database on every request.
- The route does not count as activity (it keeps no session alive) and sets no cookie. At most 8 pictures are read from the database at a time.

### `GET /api/dashboard`
*(v2.5; v2.6)* Signed in; read only (it writes nothing and takes no body). The two blocks of the Home dashboard, from two queries:

```json
{"ranking": {"users": 12, "top": [{"rank": 1, "name": "Ann", "answered": 320, "correct": 290, "self": false}], "me": {"rank": 2, "answered": 300, "correct": 251}}, "wrongTop": {"items": [{"questionId": "1a2b3c4d5e6f", "bankId": 3, "wrong": 4, "attempts": 6}], "banks": [{"bankId": 3, "items": [{"questionId": "1a2b3c4d5e6f", "bankId": 3, "wrong": 4, "attempts": 6}]}, {"bankId": 1, "items": []}]}}
```

- **`ranking`**: all-time figures from the per-question statistics (they survive the pruning of old study records), over enabled users with at least one answer, administrators included, every bank. Order: `correct` descending, then `answered` ascending, then the user id. `users` is the number of ranked users, `top` holds 0 to 5 entries *(v3.2; 0 to 3 before)*. `me` is always present: `rank` is `null` and both counts are 0 for a user without answers.
- **Names** are decided on the server for every viewer, administrators too. *(v2.6)* A user who has set a display name is sent by that name, unchanged, to everyone. A user without one (`users.display_name` NULL) is sent, on the viewer's own row (`self: true`), with the full login, and to others with the v2.5 rule: a plain login in full, an e-mail login only as its masked local part (first character, `***`, last character; one or two characters give the first plus `***`, none gives `***`). The domain, the user id and an e-mail address are never sent.
- **`wrongTop`** *(v2.6, replaces `popular`)*: the **caller's own** most missed questions, *(v3.5)* one list per question bank, from the caller's own per-question statistics only (other users' statistics never count, and an unanswered exam item never counts there), of **active** questions in the banks the caller may see. `banks` *(v3.5)* has one entry `{"bankId", "items"}` for every such bank in which the caller has answered at least one active question, the bank answered last first (the time is kept to the minute; then the bank with more open wrong questions, then the lower id). A question is in `items` of its bank while it is in the wrong-answer notebook: at least one wrong answer and fewer than two correct answers in a row since (`masterStreak` of `GET /api/progress`), so two correct answers in a row take it out and a new wrong answer brings it back. At most 5 per bank, ordered by `wrong` descending, then fewer correct answers, then `attempts` descending, then position; `wrong` and `attempts` are all-time counts. A practised bank with nothing open has an empty `items`. `wrongTop.items` repeats the list of the first bank (`[]` without one); up to v3.4 it was one list over all banks, of every question with a wrong answer. Only `questionId`, `bankId`, `wrong` and `attempts` are sent: the page reads the stem and the answer from `GET /api/bank`. Retired and orphaned questions are left out.
- A user who has to change their password or set a username first gets 403 like on every other route; the call is an ordinary activity row.

### `GET /api/progress`
Signed in. `questions` holds the user's cumulative statistics for each question (how many times it was answered, how many correct, how many wrong, and the current streak of correct answers), limited to the banks they may see; `history` holds their last 60 study records (the database keeps 500, see `GET /api/records`), each ending with `kind` *(v0.7)*; `masterStreak` is how many consecutive correct answers move a question out of the wrong-answer notebook (2).

```json
{"version": 1, "questions": {"1a2b3c4d5e6f": {"attempts": 3, "correct": 2, "wrong": 1, "streak": 2, "last": true, "at": "2026-11-10 15:10"}}, "history": [{"at": "2026-11-10 15:10", "sheets": ["Cooking"], "mode": "all", "total": 5, "correct": 4, "percent": 80, "seconds": 130, "kind": "exam"}], "masterStreak": 2}
```

### `GET /api/imports`
Bank manager. `{"imports": [{"id", "at", "filename", "added", "updated", "removed", "restored", "skipped", "total"}, …]}`, the newest 12 first. An administrator gets every import; a bank manager *(v0.7)* only the imports into the banks they own.

### `POST /api/upload`
Bank manager. The request body is the raw bytes of the .xlsx file; the optional header `X-Filename` carries the percent-encoded file name. The server:

1. Decides whether it is an .xlsx by **content** alone (magic number + ZIP structure + a workbook is present + no DOCTYPE / entity declarations + the uncompressed size has an upper limit). An empty file, an old `.xls`, a corrupted file and a file with a changed extension each get their own explanation in Chinese.
2. Parses it. *(v0.7)* When the parser reads any question of the old three- or four-column layout, the upload is refused with **400** `只能导入六列格式（A–C 列：英文、中文、日文题目；D–F 列：英文、中文、日文答案）。这个文件是旧的三列或四列格式，请改成六列格式后再导入。` ("Only the six-column layout can be imported (columns A–C: the question in English, Chinese and Japanese; columns D–F: the answer in English, Chinese and Japanese). This file uses the old three- or four-column layout. Rewrite it in the six-column layout and import it again."), for a new bank and for an update alike; nothing is staged and the pending slot is untouched. The log gets an English line with the file name.
3. Builds the preview and puts the parse result into **the uploader's own pending slot** in memory (uploading again replaces it; other users' slots are never touched), valid for 30 minutes.
4. **Does not write to the database.**

It returns the preview (`added / updated / unchanged / restored / removed / skipped / usable`, the details for each sheet, and the rows that could not be read, with the reasons) and a one-time confirmation code, `token`:

```json
{"sheets": [{"name": "Cooking", "total": 3, "usable": 3, "skipped": [], "added": 3, "updated": 0, "removed": 0, "restored": 0, "skippedMore": 0, "skippedCount": 0}], "added": 3, "updated": 0, "unchanged": 0, "restored": 0, "removed": 0, "skipped": 0, "usable": 3, "removed_samples": [], "removed_stats": 0, "filename": "Kitchen basics.xlsx", "token": "…"}
```

Each sheet lists at most 30 unreadable rows (`skipped`, each `{"row", "reason"}`); `skippedMore` says how many more there are and `skippedCount` how many in all. *(v3.8)* A row that can be read in two ways (two lists that could be the options, an answer that names no clear options) is unreadable, never guessed; section 12 of [usage.md](usage.md) says how to write such a cell.

**Warnings** *(v0.7)*: a row whose Chinese (E) or Japanese (F) answer differs from the English answer (D) is still imported, with the English answer, and is listed as a warning. Only then do the keys appear, so a preview without warnings has exactly the keys of earlier versions: a sheet with warnings gets `warnings` (at most 30 `{"row", "reason"}`, right after `restored`) and, at its end, `warningsMore` and `warningsCount`; the preview gets a total `warnings` count after `removed_stats`. The reasons are `E 列的中文答案和 D 列的英文答案不一致（已按英文答案导入）` ("The Chinese answer in column E differs from the English answer in column D (imported with the English answer)") and the same for the Japanese answer in column F. *(v3.8)* Three more reasons use the same keys; the row is imported too: `B 列的中文题目和 A 列对不上（选项或小项不同），这道题不会显示中文` ("The Chinese question in column B does not match column A (different options or items); this question will not be shown in Chinese"), the same for the Japanese question in column C, and `A 列有一个选项里夹着以「A.」开头的一行，请检查选项有没有读错` ("An option in column A holds a line that starts with "A."; please check that the options were read correctly").

**Pictures** *(v3.7)*: the preview also says which pictures of the workbook will be used. Like the warnings, the keys appear only when there is something to say.

- A sheet with pictures gets `figures`, six counts for the columns A to F, for example `[2, 0, 0, 15, 15, 15]`. A sheet with notes gets `figureNotes`, at most 30 `{"cell", "code"[, "w"]}`, and `figureNotesMore` when there are more; then `figureNotesRefused` says how many pictures of the sheet are not imported in all. `cell` is for example `E12`, or empty when the note is about no single cell.
- **Not imported** (these notes come first): `format`, `tooLarge`, `pixels`, `tooMany`, `total`, `outside`, `noCell`, `inCell`, `hidden`, `linked`, `broken`, `drawn`. **Imported, but worth a look**: `cropped`, `small` (with the width `w`), `several`. Section 12.6 of [usage.md](usage.md) says what each one means. The question itself is always imported.
- The preview gets `figures` (pictures used) and `figuresLost` (questions of the bank that lose all pictures of the question or of the explanation in at least one language), after `removed_stats` and `warnings`. The answer of the confirm has the same keys.

**Target bank** *(v0.5)*: the optional header `X-Bank-Target` says which bank the file goes to. The preview has the same keys in every case; it is computed against the target bank only.

| `X-Bank-Target` | Meaning |
|---|---|
| absent | Exactly the v0.4 behavior, against the legacy bank (created at confirm if it does not exist yet) |
| `new` (surrounding spaces ignored, any case) | A new bank is created at confirm, owned by the uploader; the preview shows every usable question as `added` |
| a bank id, `^[0-9]{1,18}$` (surrounding spaces ignored) | Update (replace) that bank; an unknown id → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。` |
| anything else | **400** `上传目标不对，请刷新页面后再试。` ("The upload target is not valid …") |

The header is read after the guards and the size limit, and before the file is parsed. A bank manager may update only a bank they own *(v0.7)*: an existing bank of somebody else (also the legacy bank, for an upload without the header) → **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`, before the file is parsed. A rejected upload does not touch the pending slot.

**Memory budget** *(v0.7)*: every administrator and bank manager has a slot, and one parsed workbook near the parser's limits holds more than 100 MB, so all staged previews together share a budget of 192 MiB (estimated from their content, pictures included; 128 MiB before v3.7). Staging a new upload first drops expired previews, then the oldest previews of other users while the total is above the budget. The newest upload is always kept. A user whose preview was dropped gets **409** at confirm, exactly as after the 30 minutes. *(v3.8)* Expired previews leave the memory within a minute, also without a new upload.

Other answers: **413** `文件太大了（最大 80 MB）。…` ("The file is too large (80 MB at most) …"; 20 MB before v3.7); **400** with the reason the file was rejected (not an .xlsx, damaged, too large once decompressed, parsing took too long, an old layout, …).

### `POST /api/import/confirm`
Bank manager. The request body is `{"token": "…"}`, with two optional keys: *(v3.4)* `"categoryId": <int>|null` and *(v3.8)* `"slim": <bool, default false>`.

- *(v3.4)* `categoryId` (administrators) puts a **new** bank into that category; missing or `null` = uncategorised, as before. It is used only when the staged upload creates a new bank (an update keeps the bank's category, but the value is still checked). A value that is not an integer → **400** `请求的格式不对。`; a category from somebody who is not an administrator → **403** `只有管理员可以进行这个操作。`; an unknown category (0, negative and out-of-range numbers included) → **404** `{"error": "这个分类不存在（可能已被删除），请刷新页面后再试。", "code": "banks.categoryNotFound"}`. These three checks come **before** the confirmation code is looked at, so they never use it up: the preview stays and the administrator chooses again. A consequence: with an expired code and a deleted category the first answer is the 404, and only the next confirm gets the 409 below. A category deleted between the check and the write leaves the new bank uncategorised; the import still succeeds. The response is the same with or without `categoryId`.
- *(v3.8)* `"slim": true` leaves `bank`, the whole question library, out of the answer; the app sends it and reads `GET /api/bank` itself. A value that is not a boolean → **400** `请求的格式不对。`, also before the confirmation code is looked at.

- The confirmation code is a 128-bit random number (22 characters) and **can be used only once**. It confirms only the caller's own pending upload: a wrong code, another user's code or a non-ASCII code is treated as "invalid" and does not consume the pending content; an expired (or dropped) preview cannot be retrieved. All of them → **409** `这次上传的预览已经过期或已被处理，请重新上传。` ("The preview of this upload has expired or has already been handled. Please upload the file again.").
- The import completes in **one transaction**: either everything succeeds, or the question bank is left unchanged (**500** `写入数据库失败，题库没有任何改动。`, "Writing to the database failed. The question bank was not changed.").
- If this file contains no usable question at all → **400** `这份文件里没有读到任何可用的题，没有导入。` ("No usable questions were found in this file, so nothing was imported.").
- *(v0.7)* A staged workbook with a question of the old three- or four-column layout is refused here too (**400**, the same message as at the upload), before anything is written.
- *(v3.8)* When the target bank was changed after the preview so that the import would deactivate **more** questions than the preview said, nothing is written → **409** `{"error": "这个题库在预览之后被改过，请重新上传并再看一次预览。", "code": "banks.previewStale"}` ("This question bank was changed after the preview. Please upload the file again and look at the preview once more."). The confirmation code is used up.

Import rules (the file is treated as the **complete content of its target bank**): questions that appear for the first time are added; questions that were changed are updated; questions of that bank that cannot be found in the file are **deactivated** (their study records are kept); a deactivated question that appears again is restored automatically. Other banks are never touched.

Response: `{"result": <same shape as the preview, without filename / token>, "bank": <GET /api/bank, as the user sees it>}` (without `bank` when `slim` is `true`). Only when the upload carried `X-Bank-Target`, one more key follows: `"bankId": <id of the created / updated bank>` (so the v0.4 response stays byte-for-byte the same). If the target bank was deleted after the preview → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`; if it now belongs to somebody else (a deleted user's banks moved to an administrator) → **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`. In both cases nothing is written and the confirmation code is used up.

### `POST /api/import/cancel`
Bank manager. Discards the caller's own pending upload (other users' uploads stay). No confirmation code is needed. *(v3.8)* The optional `{"token": "…"}` discards the upload only when it is the one of that code, so leaving the page on one device keeps a newer upload of another. Without it (or when it is not a string) the pending upload is discarded whatever it is. Answer: always `{"ok": true}`.

### `GET /api/banks/download?id=<int>&format=xlsx|docx` *(v1.6)*
Bank downloader (administrators, and plain users with the **Download banks** permission). One question bank as a file; `HEAD` answers the same headers without a body. Query: `id` is the bank id, `format` is `xlsx` or `docx`; a missing or malformed `id` or `format`, an unknown format, or a key given twice is **400** `请求的格式不对。`.

- **`xlsx`** (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`): the six-column import layout, one worksheet per sheet of the bank in the order of the questions, one question per row. Importing the file again (as a new bank or as an update) gives the same questions; the round trip is tested.
- **`docx`** (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`): the bank name as the title, then the English text of every sheet, then the Chinese, then the Japanese, each language on a new page, with Word's built-in heading styles, the correct options marked, the answer, the explanation, the mnemonic and the note.
- **Pictures** *(v3.7)*: both files contain the pictures of the questions and explanations, unchanged. In the Excel file each one lies small (at most 80 × 40 pixels) over the cell it came from, with the original inside, so importing the file again reports everything as unchanged. In the Word file they stand after the question text and before the explanation, at most 12 × 14 cm. With `langs`, pictures of the other languages are left out; when none of the chosen languages has a picture, the file gets the one the app would show. A bank without pictures gives the same file as before.
- Only active questions are exported (retired ones are left out); a sheet with none is left out. The file name is the bank name plus `.xlsx` or `.docx`, sent in `Content-Disposition: attachment` with both `filename` and `filename*` (the plain `filename` is `xexam-bank-<id>.<ext>` when the name is not printable ASCII).
- A bank that does not exist and a bank the user may not see both answer **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`. A plain user without the permission gets **403** `你没有下载题库的权限，请联系管理员。` ("You do not have permission to download question banks. Please contact an administrator.") before anything is read; the permission is read from the database on every request.
- The file is built outside the database lock, in a blocking task that shares the concurrency gate of the import parser; a failure to build it is **500** `服务器内部出错，请稍后再试。`.
- A successful download (not a `HEAD`) writes the activity entry `bank.download` (object: the bank name; detail `{"format", "sheets", "questions"}`) and one service log line.

### `POST /api/banks/delete` *(v0.5)*
Bank manager. Request body: `{"id": <int>, "withRecords": <bool, default false>, "slim": <bool, default false>}`. In one transaction it deletes the bank's questions (active and deactivated), its import history, the users' access to it and the bank itself. With `withRecords: true` it also deletes the bank's study data: the statistics (wrong-answer notebook) of those questions, their per-question detail, and every study record that drew from this bank and from no bank that still exists (usually: only from this bank; a record that also used a bank deleted earlier goes too, instead of staying behind as an empty record). *(v3.8)* A record that keeps questions of another bank gets its `total`, `correct` and `percent` worked out again from them; it still names the deleted bank. Without `withRecords`, study records and statistics stay; their detail shows the questions as deleted.

- An administrator deletes any bank, and `withRecords` removes the study data of **every** user.
- A bank manager *(v0.7)* deletes only the banks they own (**403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。` otherwise, nothing written), and `withRecords` removes only **their own** study data; other users' records stay, and their questions show as deleted.

Every pending upload that targets this bank (an upload for that id, or an upload without `X-Bank-Target` when this is the legacy bank), of any user, is discarded.

Response: `{"banks": [...], "bank": <GET /api/bank>, "progress": <GET /api/progress>}`, all three as the caller sees them. *(v3.5)* With `"slim": true` the answer leaves out `bank`, the whole question library: `{"banks": [...], "progress": {...}}`; a caller that deletes several banks reads `GET /api/bank` once at the end, as the app does. `id` missing or not an integer (a boolean is not an integer), or `withRecords` or `slim` present but not a boolean (nothing is deleted) → **400** `请求的格式不对。`; unknown id → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`.

### `POST /api/attempt`
Signed in. The request body is `{"results": [{"id": "…", "correct": true, "answer": ["B"]}], "sheets": ["…"], "mode": "all", "seconds": 123, "kind": "exam"}`.

Sanitizing rules: `results` must be a list (otherwise **400** `成绩的格式不对`, "The exam result is not in the expected format.") of at most 10,000 items (*v3.8*; more → **400** `一次最多保存 10000 道题的成绩`, "At most 10,000 questions can be saved at a time."; up to v3.7 only the first 2000 were read); each item needs a string `id` (cut to 64 characters) and a boolean `correct`, other items are dropped; when none is left → **400** `没有成绩可保存` ("There is no result to save."). `sheets` keeps at most 1000 strings (*v3.8*; 50 before; each cut to 80 characters); if `mode` is not `all / weak / retry` it is treated as `all`; `seconds` is clamped to the range 0 to 604800, and an abnormal value is treated as 0. **The server trusts `correct`**; grading happens in the browser (see [security.md](security.md)).

*(v0.7)* `kind` is `"exam"` (the default, also when it is missing or `null`) or `"practice"`; any other value → **400** `成绩的格式不对`. Both kinds count toward the same 500 kept records and update the statistics (the wrong-answer notebook) with every question that was answered. A question that was **not answered** (not correct, no answer) still counts in `total` and `percent`, but not in the statistics: no wrong answer, no notebook entry, no lost streak. This holds for exams since v1.1 and *(v3.8)* for the questions of a practice that were never checked.

*(v1.1)* An exam may carry `"limit"` (its time limit, an integer of 60 to 36000 seconds) and `"end"` (`"submit"`, or `"timeUp"` for an exam with a valid `limit` whose time ran out). Any other value counts as no limit and as `submit`; a practice has neither.

*(v0.5)* Each result may carry an optional `answer`, stored only so the record can be reviewed later: a JSON array of at most 64 elements, each a string of at most 8 characters, an integer 0–999, or `null` (`["C"]`, `["A", "D"]`, `[0, 1, null]`). Anything else is stored as "no answer"; the result itself is still accepted. The server stores one detail row per counted result, plus a snapshot of the banks the questions came from, and keeps the user's newest **500** records (older ones are deleted together with their detail).

*(v0.9)* The body may also carry `"key"` and `"startedAt"`, which say which practice or exam session the record was saved from, so that the AI+ feature can keep that session's answers in one chat (section 5.5). `key` is a string of exactly 32 lower-case hexadecimal digits (the browser makes a new one for every session); `startedAt` is an integer from 1 to 4102444800 (unix seconds, when the session started). **Each is judged on its own**: a missing or invalid one (wrong length, upper-case or non-hex characters, a number sent as a string, a fraction, `null`, a value out of range) is stored as `NULL`, and the request is never refused because of it, so older clients keep working. Records saved before v0.9, or without a valid `key`, have none.

**The same session twice.** *(v1.3)* A repeat of a save (same `key`, start time and kind) writes nothing and answers like the first one, plus `"duplicate": true`. *(v3.8)* When the repeat holds other answers than the stored record (the session was finished on two devices), `"differs": true` follows: the first result counts. *(v3.8)* When the server holds the unfinished session of this `key` (`POST /api/study/saved`), its start time is used instead of the one sent, so two devices whose clocks differ still save one record. A successful save ends that session on every device.

*(v3.8)* The optional `"ago"` says how many whole seconds ago the session was finished (0 to 2592000, 30 days), for a result that was kept offline and is sent later. The record and the statistics get that time. A question that was answered again since then only gets its counters raised; its time, last answer and streak stay those of the newer answer. Anything else than such an integer counts as 0 and never refuses the request.

**Only questions that exist are counted** *(v0.7)*. A result whose question is gone (its bank was deleted during the exam, or the id is made up), or belongs to a bank the user may not see, is left out of the statistics, the detail, `total` / `correct` / `percent` and the bank snapshot. Deactivated questions (left out of a later import) still exist and are counted. Then:

- Some results were left out: the record is saved with the rest, its `sheets` lists only the sheets (in the order sent) that a counted question belongs to, and the answer ends with `"notCounted": [<the ids left out>]`.
- None is left: nothing is saved, **409** `这场考试的题目已经被删除，成绩没有保存。` ("The questions of this exam have been deleted, so the result was not saved.").

The answer is the user's `GET /api/progress`, plus, in this order and only when they apply, `notCounted` (some results were left out), `duplicate` and `differs`; `GET /api/progress` itself never has them. In the answer to a repeat, `notCounted` can also name questions that were deleted together with their records since the first save. *(v0.9)* The answer ends with `"recordId"`, always last: the id of the record that was just saved (the `id` that `GET /api/records` lists), so the browser no longer has to guess it.

`percent` uses **round-half-to-even** (Python's `round`): 1 correct out of 8 is 12, not 13.

### `GET /api/records` *(v0.5)*
Signed in. `{"records": [RecordSummary, …], "retention": 500, "days": [["2025-12-31", 2, 3, 2], ["2026-01-01", 1, 0, 0]]}`, the user's records, the last finished first (*v3.8*: by `at`, then by `id`; by `id` alone before, so a result sent late looked like the newest), where a RecordSummary is

```json
{"id": 7, "at": "2026-11-10 15:10", "banks": [{"id": 1, "name": "Kitchen basics", "deleted": false}], "sheets": ["Cooking"], "mode": "all", "total": 5, "correct": 4, "percent": 80, "seconds": 130, "answered": 5, "detail": true, "kind": "exam"}
```

`banks` is the snapshot taken when the record was saved, with the bank's current name while it exists (`deleted: true` once it is gone). `detail` says whether per-question detail exists (exams saved before v0.5 have none); `answered` is the number of detail rows with an answer, or `null` without detail. `kind` *(v0.7)* is `exam` or `practice` (records from before v0.7 are exams). *(v1.1)* An exam also has `ended` (`submit` or `timeUp`) and `unanswered` (the number of questions left without an answer) after `kind`, and before them `limit` (seconds) when it was timed; exams saved before v1.1 and practices have none of the three. The limit of 500 goes by the order of saving (`id`).

`days` *(v3.9)*: the study days `[[day, rounds, answered, correct], ...]`, the oldest first, `[]` when there are none: the last 53 weeks (371 days, server time) and, when the present run of days in a row began earlier, every day back to its beginning. It also counts records that are no longer kept.

### `GET /api/record?id=<int>` *(v0.5)*
Signed in. `{"record": RecordSummary, "items": [{"seq": 0, "questionId": "…", "answer": ["C"], "correct": true, "question": {…}}]}`. `answer` is the stored array or `null`; `question` is the question exactly as in `GET /api/bank` plus a trailing `"active": <bool>` (deactivated questions are included), or `null` when the question no longer exists or *(v0.7)* belongs to a bank the user may not see (its text is not sent). *(v1.1)* A question that was left unanswered in an exam has `"unanswered": true` before `question`.
*(v0.9)* The `record` of this route, and only of this route (`GET /api/records` and the other answers that list records are unchanged), ends with `"sessionKey"` (the stored session key, or `null`) and `"startedAt"` (unix seconds, or `null`): the Study records page uses them to find the AI chat of the record.
`id` must be exactly one query parameter of 1–18 ASCII digits (percent-encoding is decoded) → otherwise **400** `请求的格式不对。`; unknown id, or another user's record → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。` ("This exam record does not exist …").

### `POST /api/records/delete` *(v0.5)*
Signed in. Request body: either `{"id": <int>}` (delete that record and its detail; the per-question statistics, i.e. the wrong-answer notebook, and the study days are **not** changed) or `{"all": true, "withStats": <bool, default false>, "upTo"?: <record id>}` (delete every record of the user and its detail; `withStats: true` also empties their statistics and study days, which equals `POST /api/reset`). *(v3.8)* With `upTo` (an integer, at least 1) only the records with an `id` up to that one are deleted, so a record that another device saved in the meantime stays; `withStats` still empties the statistics as a whole, and the study days start again from the records that stay. Only the caller's own records are ever deleted.
Response: `{"records": [...], "retention": 500, "days": [...], "progress": <GET /api/progress>}` (`days` since v3.9, as in `GET /api/records`). Any other body (no `id` and no `all`, both, `all` not `true`, `withStats` or `upTo` with `id`, wrong types) → **400** `请求的格式不对。`; unknown id → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。`.

### `POST /api/reset`
Signed in. Clears the caller's study records (with their per-question detail), their per-question statistics and their study days *(v3.9)*; the question banks and other users are untouched. Answer: their (now empty) `GET /api/progress`.

### `GET /api/settings` / `POST /api/settings` / `POST /api/settings/reset` *(v0.5)*
Signed in. Settings are stored in the database per user (they survive container restarts and updates, clearing the browser cache and switching browsers):

```json
{"theme": "system", "uiLang": "en", "autoAdvance": false, "questionLang": "en", "answerFx": true, "push": true, "tz": "auto", "handMode": true, "uiLangSet": false, "stored": []}
```

| Key | Values | Default |
|---|---|---|
| `theme` | `system` · `light` · `dark` | `system` |
| `uiLang` | `en` · `zh` · `ja` | `en` |
| `autoAdvance` | `true` · `false` | `false` |
| `questionLang` | `ja` · `zh` · `en` | `en` (*v2.6*; `ja` before) |
| `answerFx` | `true` · `false` | `true` (*v3.0*) |
| `push` | `true` · `false` | `true` (*v3.1*): notifications for this account, on every device |
| `tz` | `auto` or an IANA zone name (1–64 characters of `A–Z a–z 0–9 _ + - /`, known to the server) | `auto` (*v3.1*): the time zone of the notification sending hours; `auto` = the zone the device reported |
| `handMode` | `true` · `false` | `true` (*v3.9*): the hand-written look, `false` = normal text (the **Aa** button; Settings → **Text**) |

*(v2.6)* `questionLang` is the **default question language**: every exam or practice starts in it, and the language switch of the exam page changes only that session (kept with the saved session in the browser, never posted here). A user who never stored a `questionLang` gets the new default `en`; a stored value is kept.

*(v3.1)* `push` is the account's notification switch (a missing row means on; Settings → **Notifications**), `tz` the time zone in which the sending hours of the notification kinds are counted (Profile → **Time zone**). Both are kept by `POST /api/settings/reset`. The answer lists the keys in the order of the table.

*(v3.9)* `handMode` belongs to the account; until v3.8 every browser kept the look for itself.

The three answers end with two keys that are not settings and cannot be written:

- *(v3.8)* `uiLangSet` says whether this user has a stored interface language. While it is `false`, the page may keep the language the visitor chose before signing in.
- *(v3.9)* `stored` lists the keys this user has a stored value of, in the order of the table, `[]` for an account that never changed anything. A value that is the default counts too once it was chosen. The page takes the theme and the look the visitor chose on the sign-in page only for keys that are not in this list, once.

`GET` returns the defaults merged with the stored values (a stored value that is not valid is ignored). `POST /api/settings` takes any subset of these keys and returns the full settings; unknown keys are ignored; a known key with an invalid value → **400** `设置的值不对。` ("A setting has an invalid value.") and nothing is written. `POST /api/settings/reset` (body `{}` or empty) restores `theme`, `uiLang`, `autoAdvance`, `answerFx` and `handMode` *(v3.9)* to their defaults, keeps `questionLang`, `push` and `tz`, and returns the full settings. It stores the defaults of `uiLang` *(v3.8)*, `theme` and `handMode` *(v3.9)* as the user's choice, so `uiLangSet` is `true` and all three are in `stored` afterwards; `autoAdvance` and `answerFx` are no longer stored.

### `GET /api/logs` *(v0.7)*
Admin. The system log the **System log** page shows: the most recent 2000 lines the backend logged since it started, kept in memory only (empty again after a restart; nothing is written to the database). They are the lines `docker compose logs backend` shows (behind the same `XEXAM_LOG` filter), plus the startup and shutdown status lines, *(v0.8)* plus the lines ai-service sends (`target` `xexam_ai_service`, the message starting with `AI: `; they are not in `docker compose logs backend`). Log lines name users by their username (`user "admin" updated user "alex"`), never by id and never a typed name that has no account, and they never contain a password, a token, a cookie value or question text.

Query parameters, both optional:

- `after=<seq>`: return only the lines after this sequence number (1–19 ASCII digits).
- `boot=<id>`: the `boot` of the answer the client last read (1–64 characters of `A-Z a-z 0-9 _ -`).

```json
{"lines": [{"seq": 41, "time": "2026-11-10 15:10:02", "level": "info", "target": "xexam_backend::api::auth", "message": "user \"admin\" signed in"}], "last": 41, "dropped": false, "boot": "Xq3v9T0bLm2k"}
```

- `lines`: oldest first. `seq` grows by one per line, starting at 1 in each backend process; `time` is local time with seconds; `level` is `error`, `warn`, `info`, `debug` or `trace`; `target` is the module that logged it; `message` is the text followed by its fields (cut after 4000 characters).
- `last`: the sequence number of the newest line (0 before anything was logged), the `after` of the next poll.
- `dropped`: `true` when lines newer than `after` (without `after`: line 1 onward) were already pushed out of the buffer before they could be returned.
- `boot`: a random id of this backend process, the `boot` of the next poll.
- Without `after`, every kept line is returned. The sequence numbers start again at 1 after a restart, so an `after` larger than `last`, or a `boot` that is not this process's id, is answered like no `after`: every kept line.
- `after` or `boot` malformed, empty or given twice → **400** `请求的格式不对。`. Other parameters are ignored.

Lines that anyone can cause without signing in (rejected requests, failed sign-ins, locks of usernames without an account) are summed up at most once a minute (section 3), so they cannot push the other lines out.

### `POST /api/shutdown`
Admin. Available only when started with `--allow-shutdown` (on Windows, by double-clicking `start.bat`); otherwise **403** `在 Docker 里请用 docker compose stop 停止容器。` ("When Xexam runs in Docker, stop the containers with docker compose stop."). Always 403 in Docker; use `docker compose stop` there.

### Devices *(v3.1)*

A device is one browser of one user, recognised by the random cookie `xexam_did` (section 4.10 of [database.md](database.md)). Every answer that lists devices uses this object (`DeviceJson`, keys in this order):

```json
{"id": 12, "current": true, "state": "active", "ua": "Mozilla/5.0 (iPhone; …)", "app": true, "createdAt": "2026-11-28 09:00:00", "signinAt": "2026-11-28 09:00:00", "signinIp": "203.0.113.7", "signinLocation": {"country": "XX", "region": null, "city": null}, "activeAt": "2026-11-28 10:15:42", "activeIp": "203.0.113.7", "activeLocation": null, "push": true}
```

- `state`: `active` (the device has a session that has not run out), `signedOut` (no such session and the device was signed out explicitly) or `expired` (otherwise: the sign-in ran out; the device stays in the list and keeps its notifications until it was unused for 30 days). `current` is `true` only for the device of the requesting session (read from the session row, never from the cookie).
- `signinIp` / `activeIp` and the two locations are `null` while the sign-in info eye is closed (for the user's own list and for administrators alike). `ua` is the cleaned User-Agent; the page turns it into a name. `push`: the device has a subscription **and** the account switch is on **and** the subscription is eligible (user enabled, device not signed out and used within 30 days, current server key).
- The list is ordered: the current device first, then by last activity, newest first.

**`GET /api/devices`** (signed in) → `{"devices": [DeviceJson], "signinInfo": true|false}`: the caller's own devices in every state.

**`POST /api/devices/hello`** (signed in) `{"tz": string|null, "app": bool, "permission": "granted"|"denied"|"default"|"unsupported"}` → `{"device": DeviceJson}`. The app sends it at every start after sign-in and when it returns to the foreground after an hour or more. `tz` is stored when it is a valid IANA zone name (else `null`), `app` says whether it runs as the installed app. A `permission` other than `granted` deletes this device's push subscription (activity `settings.pushOff`). A session made before v3.1 (or by an older binary) is linked to its device here, and the answer carries the new `xexam_did` cookie when the browser had none. If another user signed in last with this browser, that user's push subscription on it and the pushes queued for it are deleted here (and at sign-in): a browser belongs to the account that signed in last. A missing or wrongly typed key → **400** `请求的格式不对。`.

**`POST /api/devices/signout`** (signed in) `{"id": <int>}` → `{"devices": [...], "signinInfo": bool}`. Signs one of the caller's other devices out: its sessions, its push subscription and its queued pushes are deleted and the row is kept as `signedOut`. **404** `这台设备不存在（可能已退出登录），请刷新页面后再试。` (`devices.notFound`) when it is not the caller's; **409** `不能在这里退出当前这台设备，请用菜单里的「退出登录」。` (`devices.current`) for the current device. Activity `auth.signoutDevice`.

**`POST /api/devices/signout-others`** (signed in; body `{}`) → `{"devices": [...], "signinInfo": bool, "count": <int>}`: signs out every other device (`count` = those that had a session or a subscription). Activity `auth.signoutOthers`.

**`GET /api/users/devices?user=<int>`** (admin; `user` = 1 to 18 digits) → `{"user": {"id", "username", "displayName"}, "devices": [...], "signinInfo": bool}`; **404** `这个用户不存在…` for an unknown user. It records nothing. Administrators see the push state of the devices, but there is no route to turn a user's notifications on or off.

**`POST /api/users/devices/signout`** (admin) `{"user": <int>, "id": <int>|null}` → the same answer as the `GET` above. With `id`, signs that device of that user out (**404** `devices.notFound` if it is not theirs; for the caller's own current device **409** `devices.current`); with `id` `null`, signs out every device of the user (every device except the current one when the user is the caller). Activity `users.signoutDevice` (`{"all": bool, "count": <int>}`, object: the user's login).

### Push *(v3.1)*

How it works is in section 4.12 of [database.md](database.md) and section 5 of [architecture.md](architecture.md). The browser keys never leave the backend, and a request may not carry anything but the keys below.

**`GET /api/push/config`** (signed in; does not count as activity) → `{"publicKey": "<87 characters, base64url of the 65-byte uncompressed P-256 point>"|null, "keyId": "<16 hex>"|null, "courier": true|false}`. `publicKey` is `null` while push is off (the key file could not be read); Settings then says the server cannot send notifications, and the guide replaces its notifications step with the same sentence. `courier` is `true` when ai-service polled for push jobs within the last 60 seconds.

**`POST /api/push/subscribe`** (signed in) `{"endpoint": "https://…", "keys": {"p256dh": "…", "auth": "…"}, "expirationTime": <number>|null, "keyId": "<16 hex>"}` → `{"device": DeviceJson}`. Checks, in this order: the shape (**400** `请求的格式不对。`); `keyId` equals the server's current key id (**409** `推送密钥已更换，请重新开启通知。`, `push.staleKey`); the endpoint is one of the allowed push services (**400** `这个浏览器的推送地址不受支持。`, `push.badEndpoint`: `https`, port 443 only, no user info, no IP address, and a host of `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com` or `*.notify.windows.com`); the keys decode (**400** `推送订阅的密钥不对。`, `push.badKeys`: `p256dh` is a valid 65-byte point, `auth` is 16 bytes; base64url with or without padding); the account switch is on (**409** `你的账号已关闭通知，请先在设置里打开。`, `push.off`). A device has one subscription: a new one replaces the old; an endpoint that was on another device (or user) moves to this one; a user keeps at most 10. A re-confirmation of the same endpoint within a day writes nothing. A new subscription records `settings.pushOn`. The session must have a device (call `hello` first), else **400**.

**`POST /api/push/test`** (signed in; body `{}`) → `{"ok": true, "courier": true|false}`: queues one test notification for this device at once (sending hours do not apply: the test is always on and always all day). **409** `你的账号已关闭通知，请先在设置里打开。` (`push.off`); **409** `这台设备还没有开启通知。` (`push.noDevice`); **429** `测试通知发得太频繁了，请稍后再试。` (`push.testBusy`: one per device every 10 seconds). Activity `settings.pushTest`. While the feature is off: **409** `通知功能目前未开启。` (`push.disabled`).

**`POST /api/users/push-settings`** (administrator, Origin-checked) `{"enabled"?: bool, "required"?: bool, "kinds"?: {…}}` (at least one key; `enabled` and `required` booleans, `kinds` as below, else **400** `请求的格式不对。`) → `{"enabled": bool, "required": bool, "kinds": {…}}` (*v3.2*: the full settings after the change). The system settings `push.enabled` (default on) and `push.required` (default off). `required` can only be turned on while the feature is on (**409** `需要先开启通知功能。`, `push.requiresFeature`); turning `enabled` off stores `required` as false, and turning it on again leaves `required` false. Activity `users.pushSettings` `{"enabled", "required"}`. While `enabled` is false no notification of any kind is queued (reminders, bank news, grants, versions, tests); queued ones are skipped; stored subscriptions and users' own switches are kept. While `required` is true, `GET /api/settings` and `POST /api/settings` read `push` as `true` for plain users (the stored value is not rewritten) and a write of `"push": false` is refused with **409** `通知需要保持开启，不能关闭。` (`push.required`); administrators are never affected. *(v3.2)* `kinds` is `{"<kind>": {"enabled"?: bool, "from"?: int, "to"?: int}, …}` for the kinds `remind`, `bank`, `grant` and `version`, stored as the system settings `push.kind.<kind>.enabled` and `push.kind.<kind>.window`. The window is whole hours of the user's time zone: `from` 0–23 and `to` 1–24, never equal; `from` > `to` runs over midnight; `0`–`24` is the whole day. Send one bound alone and the other is kept; the pair is checked together. **400** `请求的格式不对。` for an unknown kind (the `test` notification included: it is always on and always all day and cannot be changed), a non-boolean `enabled`, an hour that is not an integer, a window with equal hours, `from` 24 or `to` 0; nothing is written then. Defaults: all on; `remind` `8-24`, the other three `0-24`. A kind that is off queues nothing and a queued message of it expires; a message due outside its window is held until the window starts (checked again when it is handed out; its time to live counts from the release). Activity `users.pushSettings` `{"enabled", "required", "kinds"}`.

**`GET /api/users/push`** (administrator) → `{"enabled": bool, "required": bool, "kinds": {"remind": {"enabled": bool, "from": n, "to": n}, "bank": {…}, "grant": {…}, "version": {…}}, "users": [{"id", "username", "displayName", "role", "accountPush": bool, "devices": <int>, "pushDevices": <int>}]}` ordered by id: `accountPush` is the account switch as it applies (a missing row means on), `devices` the number of signed-in devices and `pushDevices` the number with an active push subscription. The Users tab draws the plane icon from it. It records nothing. *(v3.2)* `kinds` lists the four switchable kinds in this order (`test` is not listed), each with `enabled` and the sending window `from` (0–23) and `to` (1–24).

### Unfinished sessions *(v3.1; v3.8)*

*(v3.8)* An unfinished practice or exam belongs to the **account**: the server keeps its whole state, every device the user is signed in on can go on with it, and it disappears everywhere once it is finished or given up anywhere. (v3.1 to v3.7 kept only a marker per browser, for the reminders.) A session is named by its `key` (32 lower-case hexadecimal digits, made up by the browser; the same key as in `POST /api/attempt`). `rev` is the revision of a session on the server; every accepted write raises it. The state is never logged.

**`GET /api/study/saved`** (signed in; does not count as activity) `?have=<key>` (optional, at most once; not a key → **400** `请求的格式不对。`) →

```json
{"stamp": "8d2b61f0c35e4a7790bd1f6e2c84a305", "sessions": [{"key": "0123456789abcdef0123456789abcdef", "kind": "practice", "rev": 7, "savedAt": 1789900000, "answered": 1, "total": 5, "timeLeft": null, "here": false, "ua": "Mozilla/5.0 …", "app": false, "state": {"v": 1, "ids": ["a1b2c3d4e5f6", "…"], "answers": {"a1b2c3d4e5f6": ["B"]}, "flags": [], "idx": 1, "elapsed": 95, "mode": "all", "sheets": ["Cooking"], "kind": "practice", "checked": ["a1b2c3d4e5f6"], "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789899900}}], "ended": {"key": "fedcba9876543210fedcba9876543210", "how": "finished", "recordId": 123}}
```

- `stamp`: the value of `saved` in `GET /api/auth/state`; `""` when there is no unfinished session.
- `sessions`: the unfinished sessions, the last saved first, at most 5. `here`: this device wrote last; `ua` and `app` are the User-Agent of the device that did and whether it runs the installed app (`null` / `false` when that device is not known any more). `savedAt` is unix seconds, `timeLeft` the seconds left of a timed exam.
- `ended`: only with `have`, and only when that session has ended: `how` is `finished` or `discarded`, `recordId` the record of a finished one while it exists.
- `state`: `ids` (the questions in order), `answers` (question id → list of option letters, or of choice numbers and `null`), `flags`, `idx` (the question shown), `elapsed` (seconds), `mode`, `sheets` (the sheet names; since v3.9 the page sends each ticked sheet as bank id, the character U+0001 and name; the server keeps the strings as they are), `kind`, `checked` (practice: the questions already checked), `key`, `startedAt`; when they apply also `lang`, `strikes` (question id → crossed-out letters) and, for a timed exam, `limit`, `warned`, `timeUp`.

**`POST /api/study/saved`** (signed in):

```json
{"key": "0123456789abcdef0123456789abcdef", "kind": "practice", "answered": 2, "total": 5, "startedAt": 1789899900, "timeLeft": null, "base": 7, "patch": {"idx": 2, "elapsed": 120, "q": {"b2c3d4e5f6a1": {"a": ["C"], "c": true}}}, "replaces": []}
```

- The report: `kind` `exam` or `practice`, `total` 1 to 100000, `answered` 0 to `total`, `startedAt` the browser's start time in unix seconds, `timeLeft` 0 to 36000 seconds for a timed exam (the clock runs only while the exam is open) and `null` otherwise.
- `base`: the `rev` this copy is based on (0 = the server has never seen the session).
- Exactly one of `state` (the whole state, as above) and `patch` (what changed since the last confirmed write). Every member of a patch is optional: `idx`, `elapsed`, `lang`, `warned`, `timeUp` and `q`, which has one entry per changed question: `a` the answer (`null` removes it), `f` the flag, `c: true` checked (`false` is ignored: a check is never undone), `s` the crossed-out options (`null` or `[]` = none).
- `replaces`: optional, at most 20 keys of sessions the user gave up for this one. They end as `discarded`.

| Answer (200) | Meaning |
|---|---|
| `{"ok": true, "rev": 8, "stamp": "…"}` | Stored. When another device wrote since `base`, `state` (the merged state) comes after `rev` |
| `{"ok": false, "ended": "finished" \| "discarded", "recordId"?: <int>, "stamp": "…"}` | This session has ended; nothing of it was stored |
| `{"ok": false, "need": "state", "stamp": "…"}` | A patch came, but the server has no state for the session, or an older one than `base` (a restored database): send the whole `state` |

How two devices are merged:

- A write whose `base` is the current `rev` applies as sent. With another `base` it only adds what it mentions; nothing that it leaves out is removed.
- A practice question that is already checked keeps its answer, unless the write is based on the current `rev` and checks it itself.
- With another `base`, the longer `elapsed` counts, and a write without any question entry changes nothing: it is answered with the current `rev` and `state`, so a window that is only being hidden does not take the session over. A device that is behind never ends a timed exam by its own clock.
- `ids`, `kind`, `mode`, `sheets`, `key`, `startedAt` and `limit` do not change after the first write.

Limits: 1 to 20,000 questions, ids of 1 to 64 characters, a stored state of at most 900,000 bytes; unknown members, and answers to questions that are not in `ids`, are left out. At most 5 unfinished sessions per account: a sixth one ends the oldest as `discarded`. Any other shape, and a session without a device (call `POST /api/devices/hello` first) → **400** `请求的格式不对。`. Every accepted write makes this device the one that wrote last and starts its reminders again. Nothing is written for a disabled account.

A body **without `base`** comes from a page of v3.7 or older: the server keeps only a marker for the reminders (or, for a session that has a state, updates its counts) and answers `{"ok": true}`.

**`POST /api/study/saved/discard`** (signed in) `{"key": "<32 lower-case hex>"}` → `{"ok": true, "stamp": "…"}`: the session ends as `discarded` on every device. A key the server has never seen is not an error; a finished session stays finished.

An ended session is remembered for 60 days (at most 1000 per account), so that a device that was offline is told; an unfinished one is forgotten 90 days after its last save. Signing a device out keeps the sessions of the account and stops only the reminders of that device; deleting the user deletes them.

### Question bank categories *(v3.1)*

Categories group the banks on one level; only administrators change them. `GET /api/banks` returns them (below). Both POST routes answer with the same body as `GET /api/banks` for the caller, fresh, without an `ETag`.

**`POST /api/banks/categories`** (admin) — one operation per call:

| Body | Effect | Errors |
|---|---|---|
| `{"op": "create", "name": "…"}` | A new category at the end. The name is cleaned (runs of whitespace become one space, trimmed) and must have 1 to 60 characters | **400** `分类名称需要 1–60 个字，不能包含控制字符。` (`banks.categoryName`); **409** `已经有同名的分类了。` (`banks.categoryTaken`, compared ignoring case) |
| `{"op": "rename", "id": <int>, "name": "…"}` | Renames it | the same, and **404** `这个分类不存在（可能已被删除），请刷新页面后再试。` (`banks.categoryNotFound`) |
| `{"op": "delete", "id": <int>}` | Deletes the category; its banks become uncategorised, appended to the end of that group, which is renumbered; the other categories are renumbered | **404** `banks.categoryNotFound` |
| `{"op": "order", "ids": [<int>]}` | Sets the order: `ids` must be exactly the ids of all categories | **409** `分类或题库的顺序已经变了，请刷新页面后再试。` (`banks.categoryOrder`) |
| `{"op": "bankOrder", "categoryId": <int>\|null, "ids": [<int>]}` | Sets the order of the banks in that category (`null` = uncategorised): `ids` must be exactly the banks now in it | **404** `banks.categoryNotFound`; **409** `banks.categoryOrder` |

Activity `bank.categories` (`{"op", "name"}`).

**`POST /api/banks/category`** (admin) `{"ids": [<int>, …1000], "categoryId": <int>|null}`: moves the banks (distinct ids) to the category, appended to its end in the given order (`null` = uncategorised); the groups they left are renumbered. **404** `这个题库不存在…` (`MSG_BANK_NOT_FOUND`) for an unknown bank, **404** `banks.categoryNotFound` for an unknown category. Moving a bank never changes its `updatedAt`. Activity `bank.categoryMove` (`{"count", "categoryId"}`).

### Error messages
Like every backend message they are Chinese and stable (the frontend translates them). The ones every route can give are in section 3; the upload and parser messages (why a file was rejected, why a row is unreadable) are in `frontend/src/i18n/server-messages.ts` with their translations.

| Status | Message | Meaning | When |
|---|---|---|---|
| 400 | `请求的格式不对。` | The request is not in the expected format. | A malformed body or query of a v0.5+ endpoint |
| 400 | `上传目标不对，请刷新页面后再试。` | The upload target is not valid. Reload the page and try again. | A malformed `X-Bank-Target` |
| 400 | `设置的值不对。` | A setting has an invalid value. | `POST /api/settings` |
| 400 | `成绩的格式不对` | The exam result is not in the expected format. | `POST /api/attempt`: `results` not a list, or a bad `kind` |
| 400 | `没有成绩可保存` | There is no result to save. | `POST /api/attempt`: no valid result |
| 400 | `一次最多保存 10000 道题的成绩` | At most 10,000 questions can be saved at a time. | `POST /api/attempt` *(v3.8)* |
| 400 | `邮箱不对：1–40 个字符，只能用字母、数字和 . _ - @。` | The e-mail is not valid: it needs 1–40 characters, using only letters, digits and . _ - @. (before v2.6 the text began with `用户名不对`) | Users: create, update |
| 400 | `请输入用户名。` | Enter a username. | `POST /api/auth/name`, `POST /api/auth/password` while the account has no name *(v2.6)* |
| 400 | `用户名最多 20 个字，不能包含 @ 或控制字符。` | The username can have up to 20 characters and no @ or control characters. | The same two routes *(v2.6)* |
| 400 | `密码需要 8–128 个字符。` | The password needs 8 to 128 characters. | Password routes, create |
| 400 | `新密码不能和原来的一样。` | The new password must be different from the old one. | `POST /api/auth/password` |
| 400 | `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。` | One of the chosen question banks does not exist (it may have been deleted). Refresh the page and try again. | Users: create, update *(v0.7)* |
| 400 | `这份文件里没有读到任何可用的题，没有导入。` | No usable questions were found in this file, so nothing was imported. | Confirm |
| 400 | `只能导入六列格式（A–C 列：英文、中文、日文题目；D–F 列：英文、中文、日文答案）。这个文件是旧的三列或四列格式，请改成六列格式后再导入。` | Only the six-column layout can be imported (columns A–C: the question in English, Chinese and Japanese; columns D–F: the answer in English, Chinese and Japanese). This file uses the old three- or four-column layout. Rewrite it in the six-column layout and import it again. | Upload, confirm *(v0.7)* |
| 400 | `AI 生成的题库不能用 Excel 更新。` | An AI-generated question bank cannot be updated from Excel. | Upload, confirm *(v1.1)* |
| 400 | `要删除全部工作表，请删除整个题库。` | To delete every sheet, delete the whole question bank. | `POST /api/banks/sheets/delete` *(v1.1)* |
| 400 | `AI 题集只有一个工作表，请删除整个题库。` | An AI bank has only one sheet. Delete the whole question bank. | `POST /api/banks/sheets/delete` *(v1.1)* |
| 400 | `文件是空的，或者没有上传完整。` | The file is empty or was not uploaded completely. | Upload |
| 400 | `这个文件不是有效的 .xlsx（可能是 .xls、.csv，或者文件已损坏）。请在 Excel 里另存为「Excel 工作簿(.xlsx)」再上传。` | This is not a valid .xlsx file (it may be .xls or .csv, or damaged). Save it in Excel as an "Excel Workbook (.xlsx)" and upload it again. | Upload |
| 400 | `这个文件的内容太多或层级太深，已拒绝。` | The file has too much content or is nested too deeply; it was refused. | Upload |
| 400 | `解析这个文件用的时间太长，已经停止。请确认选对了文件，或者换一份小一点的再试。` | Reading the file took too long and was stopped. Check that it is the right file, or try a smaller one. | Upload |
| 401 | `请先登录。` | Please sign in first. | No valid session |
| 401 | `登录已过期，请重新登录。` (`auth.expired`) | Your sign-in has expired. Please sign in again. | The session has run out *(v1.3)* |
| 401 | `邮箱或密码不对。` | The e-mail or password is not correct. (before v2.6 `用户名或密码不对。`) | Sign-in |
| 403 | `请先设置新密码。` | Please choose a new password first. | The account must choose a new password |
| 403 | `请先设置用户名。` | Please set a username first. | The account has no username yet *(v2.6)* |
| 403 | `只有管理员可以进行这个操作。` | Only an administrator can do this. | Admin routes |
| 403 | `你没有管理题库的权限，请联系管理员。` | You do not have permission to manage question banks. Ask an administrator. | Bank manager routes *(v0.7)* |
| 403 | `你没有下载题库的权限，请联系管理员。` | You do not have permission to download question banks. Please contact an administrator. | `GET /api/banks/download` *(v1.6)* |
| 403 | `这个题库不是你上传的，只能更新或删除你自己上传的题库。` | You did not upload this question bank. You can only update or delete question banks you uploaded yourself. | Upload, confirm, bank delete *(v0.7)* |
| 403 | `当前密码不对。` | The current password is not correct. | `POST /api/auth/password` |
| 404 | `这个题库不存在（可能已被删除），请刷新页面后再试。` | This question bank does not exist (it may have been deleted). Reload the page and try again. | `X-Bank-Target`, confirm, bank delete |
| 404 | `这条考试记录不存在（可能已被删除），请刷新页面后再试。` | This exam record does not exist (it may have been deleted). Reload the page and try again. | `/api/record`, `/api/records/delete` |
| 404 | `这个用户不存在（可能已被删除），请刷新页面后再试。` | This user does not exist (it may have been deleted). Reload the page and try again. | Users routes |
| 404 | `这张图不存在。` | This picture does not exist. | `GET /api/figure` *(v3.7)* |
| 409 | `这次上传的预览已经过期或已被处理，请重新上传。` | The preview of this upload has expired or has already been handled. Please upload the file again. | Confirm |
| 409 | `这个题库在预览之后被改过，请重新上传并再看一次预览。` (`banks.previewStale`) | This question bank was changed after the preview. Please upload the file again and look at the preview once more. | Confirm *(v3.8)* |
| 409 | `这场考试的题目已经被删除，成绩没有保存。` | The questions of this exam have been deleted, so the result was not saved. | `POST /api/attempt` *(v0.7)* |
| 409 | `这个邮箱已经有人用了。` | This e-mail is already in use. | Users: create, update (the login is another account's login or display name) *(v2.6)* |
| 409 | `这个用户名已经有人用了。` | This username is already taken. | *(v2.6)* `POST /api/auth/name`, `POST /api/auth/password` (the display name is another account's display name or login). Before v2.6 this text was the answer of the user routes for a taken login |
| 409 | `不能对自己的账户做这个操作。` | You cannot do this to your own account. | Users: update, password, delete |
| 409 | `至少要保留一个启用的管理员。` | At least one enabled administrator must remain. | Users: update, delete |
| 409 | `请先在 AI 设置里开启 AI+ 功能。` (with `"code": "ai.serviceOff"`) | Turn on the AI+ feature in AI settings first. | Users: update with `ai`, create with `ai: true`, while AI+ is not available *(v0.8)* |
| 400 | `分类名称需要 1–60 个字，不能包含控制字符。` (with `"code": "banks.categoryName"`) | A category name needs 1–60 characters and no control characters. | Categories: create, rename *(v3.1)* |
| 400 | `这个浏览器的推送地址不受支持。` (`push.badEndpoint`) | This browser's push address is not supported. | `POST /api/push/subscribe` *(v3.1)* |
| 400 | `推送订阅的密钥不对。` (`push.badKeys`) | The keys of the push subscription are not valid. | `POST /api/push/subscribe` *(v3.1)* |
| 404 | `这个分类不存在（可能已被删除），请刷新页面后再试。` (`banks.categoryNotFound`) | This category does not exist (it may have been deleted). Reload the page and try again. | Categories *(v3.1)* |
| 404 | `这台设备不存在（可能已退出登录），请刷新页面后再试。` (`devices.notFound`) | This device does not exist (it may have been signed out). Reload the page and try again. | Devices: sign out *(v3.1)* |
| 409 | `已经有同名的分类了。` (`banks.categoryTaken`) | A category with this name already exists. | Categories: create, rename *(v3.1)* |
| 409 | `分类或题库的顺序已经变了，请刷新页面后再试。` (`banks.categoryOrder`) | The order of the categories or banks has changed. Reload the page and try again. | Categories: order, bankOrder *(v3.1)* |
| 409 | `不能在这里退出当前这台设备，请用菜单里的「退出登录」。` (`devices.current`) | You cannot sign out the device you are using here. Use Sign out in the menu. | Devices: sign out *(v3.1)* |
| 409 | `推送密钥已更换，请重新开启通知。` (`push.staleKey`) | The server's push key has changed. Enable notifications again. | `POST /api/push/subscribe` *(v3.1)* |
| 409 | `你的账号已关闭通知，请先在设置里打开。` (`push.off`) | Notifications are off for your account. Turn them on in Settings first. | `POST /api/push/subscribe`, `POST /api/push/test` *(v3.1)* |
| 409 | `通知需要保持开启，不能关闭。` (`push.required`) | Notifications stay on and cannot be turned off. | `POST /api/settings` *(v3.1)* |
| 409 | `需要先开启通知功能。` (`push.requiresFeature`) | Turn on the notification feature first. | `POST /api/users/push-settings` *(v3.1)* |
| 409 | `通知功能目前未开启。` (`push.disabled`) | Notifications are not turned on right now. | `POST /api/push/test` *(v3.1)* |
| 409 | `这台设备还没有开启通知。` (`push.noDevice`) | Notifications are not enabled on this device yet. | `POST /api/push/test` *(v3.1)* |
| 413 | `文件太大了（最大 80 MB）。请把图片存小一点，或者分成两个题库文件。` | The file is too large (80 MB at most). Save the pictures smaller, or split it into two workbooks. | Upload |
| 429 | `登录失败次数太多，请稍后再试。` | Too many failed attempts. Please try again later. | Sign-in, password change (with `retryAfter`) |
| 429 | `测试通知发得太频繁了，请稍后再试。` (`push.testBusy`) | Test notifications were sent too often. Try again in a moment. | `POST /api/push/test` *(v3.1)* |
| 500 | `写入数据库失败，题库没有任何改动。` | Writing to the database failed. The question bank was not changed. | Confirm |
| 500 | `服务器内部出错，请稍后再试。` | An internal server error occurred. Please try again later. | Any route |

### v1.3 additions to the public routes *(v1.3)*

- **`POST /api/auth/login`** takes an optional `remember` (boolean, default `true`) and answers also `"session": {"rule": "admin" | "remember" | "browser", "idleSecs": 86400, "hardEndsAt": "2026-11-21 07:20:00" | null, "hardEndsIn": 604800 | null}`: `idleSecs` the seconds without activity after which it ends, `hardEndsAt` the end that activity does not move (administrators only; a text in the server's time zone) and *(v3.8)* `hardEndsIn` the whole seconds until then, never below 0, so a page can count without knowing that zone. The cookie: administrators `Max-Age=604800` once; users with `remember` `Max-Age=2592000` (re-sent at most hourly); otherwise a browser-session cookie.
- **`GET /api/auth/state`** (signed in) answers also `session` as above and `"logVisits": true | false` (whether the browser reports page visits). *(v3.1)* It also answers `"push": {"enabled": bool, "required": bool}` right after `logVisits`; for an administrator `required` is always `false`.
- **Ended session**: every signed-in route and `GET /api/auth/state` answer `401` `{"error": "登录已过期，请重新登录。", "code": "auth.expired"}`, once per browser (section 3).
- **`GET /api/users`** and the answers of the `POST /api/users/*` routes: every user has `lastActiveAt` (`null` or `YYYY-MM-DD HH:MM:SS`), `lastLoginIp` and `lastLoginLocation` (`{"country", "region", "city"}`, `region` and `city` may be `null`); both are `null` while `"signinInfo"` (new top-level key) is `false` (hidden, not deleted: nothing new is recorded while the eye is closed, and the saved values are shown again when it opens).
- **`POST /api/users/signin-info`** (administrator) `{"enabled": true | false}` returns the users answer. Closed (the default): nothing new is recorded (no IP or location in sign-ins, sessions or activity entries, the service log line included; `last_login_ip` and the other three are not updated) and every answer hides what was stored. Open: the stored history shows again and recording resumes. Nothing stored is changed or deleted by switching.
- **`POST /api/users/signin-info/clear`** (administrator; body `{}`) clears every stored sign-in address and location (`users.last_login_ip` / `_country` / `_region` / `_city`, `sessions.ip`, and `ip` / `country` / `region` / `city` of the activity log, the log in batches of 5000), whether the eye is open or closed, and returns the users answer. It cannot be undone; what is recorded afterwards stays. Activity entry `users.signinInfoClear` with `{"rows": <rows changed>}`.
- *(v1.4)* **Last activity and the location source.** The users answer has two more top-level keys, `geoSource` (`"cloudflare"` or `"api"`) and `aiServiceUp` (`true` while ai-service is connected, whether or not AI+ is on), and every user has `lastActiveIp` (a string or `null`) and `lastActiveLocation` (`{"country", "region", "city"}`, each `null` when unknown; the whole value is `null` only when all three are unknown), both `null` while the eye is closed, and `lastActiveUa` (the cleaned User-Agent of the last activity, at most 256 characters; present also while the eye is closed). They are written together with `lastActiveAt`, at most once a minute, and only while the eye is open (the User-Agent always); never for anonymous requests. `lastLoginLocation` and `lastActiveLocation` hold a two-letter country code or a country name in `country`, and `country` itself may be `null`. The source decides the place: Cloudflare mode stores the request's `X-Geo-*` values, `api` mode the remembered lookup result of that IP (section 5.9). **`POST /api/users/signin-info/clear`** also clears `users.last_active_ip` / `_country` / `_region` / `_city` (not `last_active_ua`) and the lookup memory and queue; closing the eye (`POST /api/users/signin-info`) drops the waiting lookups.
- **`POST /api/users/geo-source`** *(v1.4, administrator)* `{"source": "cloudflare"}` and nothing else (400 for `"api"` or any other key: switching to the external source goes through ai-service, `/api/ai/admin/geo/enable`, so that only a tested configuration can be enabled). Sets `system_settings` `geo.source`, clears the queue and returns the users answer. Activity entry `users.geoSource` with `{"source": "cloudflare"}`.
- *(v1.6)* **Places for old records.** When the source becomes `api` (`POST /internal/ai/geo/source`, which ai-service also posts again after `admin/geo/save` while the source already is `api`), the backend collects every stored public address that has a record without a place (the activity log rows, `users.last_login_*` and `users.last_active_*`), most recently seen first, and looks each one up once (the backfill lane of the lookup queue: after the live jobs, inside the same cap of 30 a minute; a `rateLimited` answer pauses it for 15 minutes; at most 3 hand-outs per address). The answer fills every record of that address that has no place and never overwrites one; *(v3.8)* so does every other looked-up place, so a sign-in whose own lookup failed gets the place of a later one. The lane lives in memory and is emptied when the eye closes, when the source goes back to `cloudflare` and on `signin-info/clear`.
- **`GET /api/activity`** (administrator) `?before=<id>&after=<id>&limit=<1..200>&user=<id|system|anon>&group=<auth|users|banks|study|settings|visit|ai|system>&action=<code>&result=<ok|fail>&facets=<0|1>` returns `{"entries": [...], "next", "newest", "facets"?, "settings"}` (`facets` only with `facets=1`); newest first, keyset paging. `GET /api/activity/settings` and `POST /api/activity/settings` (`{"retentionDays": 7..3650, "userVisits": bool}`, either key optional). `ip` and `location` are `null` while sign-in info is off; the `country` of a location is a two-letter code, or the name of the country when the location lookup gives no code *(v3.5: kept in full, up to 64 characters)*. These reads do not keep a session alive and are not logged.
- **`POST /api/activity/visit`** `{"page": "home"}` (signed in; `page` is one of `home`, `study`, `banks`, `users`, `logs`, `records`, `record`, `wrong`, `settings`, `profile`, `about`, `quiz`, `result`, `ai`, `aiSettings`, else 400): administrators are logged, users only when the setting is on; at most 30 writes per user per minute.
  - *(v2.5)* `study` is the **Exam & practice** page; `home` now means the dashboard. Log rows written earlier with `home` keep their name **Home**.
  - *(v2.6)* `profile` is the **Profile** page. The activity log also has the action `auth.name` (**Set username**, `POST /api/auth/name`; detail `{"oldName", "newName"}`).
  - *(v2.7)* The activity log also has the action `users.viewRecords` (**Viewed a user's study records**): an administrator read the list or one record of another user (object: that user's login; detail `{"record": <id>}` for one record).
- **`POST /api/attempt`**: a repeat of the same save writes nothing and answers `"duplicate": true` (see the route above).
- **`GET /api/bank`**, **`GET /api/banks`**: the answers carry `ETag` and `Cache-Control: private, no-cache`; a matching `If-None-Match` gets `304` without a body.

### v1.9 additions to the public routes *(v1.9)*

**`GET` / `HEAD /api/banks/download?id=<int>&format=xlsx|docx[&langs=en,zh,ja]`** has an optional `langs`:

- **Format**: comma-separated, each token exactly `en`, `zh` or `ja` (lower case), one to three tokens, no empty token and no duplicate, and the parameter given once. Anything else (`langs=`, `fr`, `zh,zh`, `ZH`, `zh,,en`, or `langs` twice) is a **400** `请求的格式不对。`, checked before the bank lookup, with no activity row.
- **Missing = all three**: the file name and the bytes are exactly those of v1.8.
- **`xlsx`** keeps all six columns in place and leaves the cells of unticked languages empty (the header row is always full; without `en` the file cannot be imported again). **`docx`** holds only the chosen languages, always English, then Chinese, then Japanese.
- **File name**: all three languages give `<stem>.<ext>`; a subset gives `<stem>_<codes>.<ext>` with the codes in en, zh, ja order joined by `-` (for example `Garden_en-zh.docx`); the ASCII fallback is `xexam-bank-<id>_<codes>.<ext>`.
- **Activity**: `bank.download` has the detail `{"format", "langs": ["en", "zh", "ja"] (the chosen subset, in that order), "sheets", "questions"}`.

### v3.1 additions to the public routes *(v3.1)*

- **`POST /api/auth/login`**: besides `xexam_session` (still the first `Set-Cookie`) and `xexam_device`, the answer sets a third cookie, `xexam_did=<43 characters>; HttpOnly; SameSite=Strict; Path=/; Max-Age=34560000` (400 days), with the same `Secure` rule. It is the random identifier of this browser: a sign-in finds or creates the user's device row for it, records the sign-in on the row and links the new session to it. The database stores only its SHA-256, and it is not a credential. A browser keeps it across sign-outs, so the same device row is reused. The `xexam_did` cookie is only ever created where the `Secure` decision is reliable: at sign-in, and on a `POST` that carries an `Origin` (the app's `POST /api/devices/hello` at every start).
- **`POST /api/auth/logout`**: deletes the session and signs the device out too (its other sessions, its push subscription and its queued pushes go; the device row stays, `signedOut`). The `xexam_did` cookie is kept.
- **`POST /api/auth/password`**: the account's other devices are signed out (sessions, push subscriptions, queued pushes); the current device keeps its subscription and gets the new session. An administrator's password reset (`POST /api/users/password`), disabling a user or changing their role (`POST /api/users/update`), the command-line `reset-password` and deleting a user (`POST /api/users/delete`) sign out or delete every device of the user.
- **Sessions of older versions**: a session made before v3.1 has no device; the first `POST /api/devices/hello` (the app sends it at every start) or any `POST` with an `Origin` links it. A `GET` never creates a cookie.
- **`POST /api/attempt`**: a successful save ends the unfinished session of that `key` on every device (a failure to do so never fails the save; a session with a record counts as finished anyway).
- **`POST /api/users/update`**: when an update grants a plain user existing banks, the user's devices get a notification, *(v3.5)* also for `addBanks` (one per bank; one "N more banks" when several are granted at once); nothing for an administrator. *(v3.8)* Several banks that are new or were updated within the same minute give each user one summary instead of one message per bank. See section 4.12 of [database.md](database.md).
- **`GET /api/banks`, `GET /api/auth/state`, `GET /api/users`, `GET` / `POST /api/settings`**: the keys above.
- **Activity log**: the new actions `auth.signoutDevice`, `auth.signoutOthers`, `users.signoutDevice`, `settings.pushOn`, `settings.pushOff`, `settings.pushTest`, `bank.categories`, `bank.categoryMove` and the system rows `system.pushVersion` (`{"from", "to", "devices"}`) and `system.pushAuth` (`{"host"}`). Refused sign-in rows are deleted 90 days after their latest attempt, and *(v3.8)* only the newest 100,000 of them are kept (accepted sign-ins are kept as before). *(v3.8)* The clean-up (`system.logPurge`) writes at most one row a day, with the sum of the deleted rows; `system.pushAuth` is also written when a push service refuses the same device twice in a row.
- **Nginx**: `/sw.js` and `/manifest.webmanifest` are static files with their own headers (section 4 of [deployment.md](deployment.md)); `/api/` still allows only `GET`, `HEAD` and `POST`.

## 5. AI routes (`/api/ai/*`, v0.8)

The routes under `/api/ai/` are answered by ai-service (the `xexam-ai-service` container, image `xexam-ai-service`), not by the backend. Nginx sends every such request first to the backend's auth step (section 6) and passes it on only when the backend allows it, without the browser's cookies and with the backend's signed identity statement (`X-Xexam-Identity`) instead. A client therefore calls them exactly like the other routes: same origin, with the session cookie; it cannot set the identity itself (Nginx always overwrites the header).

### 5.1 Common rules

- **Methods**: GET and POST only. Nginx answers any other method with 403; ai-service itself with 405 and `Allow: GET, POST`. An unknown path under `/api/ai/` is 404 `ai.notFound`. `HEAD` is not supported.
- **Refused by the auth step** (answered by Nginx, ai-service never sees the request):

  | Status | `code` | When |
  |---|---|---|
  | 401 | `auth.signin` | No valid session. The `error` text is the backend's `请先登录。`. The auth step takes exactly one `xexam_session` cookie, written plainly: a second one (in any letter case), an empty, quoted or padded one is refused like no session |
  | 403 | `auth.password` | The account must choose a new password first (`请先设置新密码。`) |
  | 403 | `auth.name` | *(v2.6)* The account must set a username first (`请先设置用户名。`) |
  | 403 | `auth.guard` | The Host, or for a method other than GET, the Origin is not allowed (the same guard as section 3) |
  | 503 | `ai.backendDown` | The backend could not answer, or the AI link is off (no internal token) |
  | 502 | `ai.unavailable` | ai-service is absent, stopped or does not answer |
  | 413 | `ai.badRequest` | The body is over 256 KiB (a file for `import/upload` over 20 MiB: `ai.import.tooLarge`) |
  | 429 | (not JSON) | Nginx's rate limit: 30 requests a second per address (burst 120); `send`, `retry`, `regenerate`, `edit`, `study/ask`, `summary/ask` and `assess/ask` also 20 starts a minute per session (burst 10); `import/upload` 1 a second per address (burst 5) |

  The frontend treats any 5xx without JSON on `/api/ai/*` as `ai.unavailable`.
- **POST** needs `Content-Type: application/json` (optionally `; charset=utf-8`; otherwise 415 `ai.badRequest`; the one exception is `import/upload`, section 5.7); the body must be a JSON object (an empty body counts as `{}`), at most 128 KiB (413 `ai.badRequest`). **Keys that a route does not list are refused** (400 `ai.badRequest`), and so is a value of the wrong type. Ids, in bodies and query strings, are positive integers.
- **Answers**: JSON (`Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`), **compact** (no spaces after `:` and `,`, unlike the backend's answers) with the keys in the order shown here. Parse it; do not compare bytes.
- **Errors**: `{"error": "<Chinese text>", "code": "<code>"}`, plus `"field": "apiKey" | "gatewayKey"` for the key errors and `"limit": <n>` for the errors that name a number (`ai.tooLong`, `ai.messageLimit`, `ai.chatLimit`, `ai.memoryLimit`, `ai.memoryTooLong`), `"field": "<key>"` for `ai.limitRange` and `ai.limitOrder`, and `cap`, `limit`, `retryAt`, `retryAfter` for `ai.callLimit` (5.6, *v1.0*). Some codes carry more keys; the table in 5.4 names them. *(v0.9)* A 409 `ai.busy` of the study routes (5.5) ends with `"running"`. The codes are stable; the frontend translates by code, never by the text. A provider's own error text is never passed on.
- **Access levels**, from the identity statement:

  | Level | Who | Otherwise |
  |---|---|---|
  | **Signed** | Any signed-in user | (refused by the auth step) |
  | **AI user** | The **AI+ feature** is on (enabled, tested with the current settings, keys readable) **and** ai-service is connected to the backend **and** the user may use AI (an administrator, or AI+ on) **and** the user is not paused (never the case for an administrator) | Checked in this order: 403 `ai.disabled` when the AI+ feature is off; 503 `ai.backendDown` while the backend has not accepted a report of ai-service for 60 seconds (below); 403 `ai.notAllowed` without AI+; 403 `ai.suspended` when an administrator paused the user |
  | **Admin** | `role = admin`, also while AI is off | 403 `ai.adminOnly` |

  Reading and deleting your own chats and memories needs only **Signed**, so it keeps working when AI+ is switched off, paused or not available. Writing needs **AI user**.
- **Two states** *(v0.8, round 2)*: the **AI+ feature** of a user is the stored switch in User management (`ai`); **Pause / Resume** in AI settings (`suspend`, `resume`, below; the JSON and the codes keep the word *suspended*) is a second, separate state. A user can use AI only while the switch is on, the user is not paused and AI+ is available. A pause is kept in ai-service's own database; it survives switching the user's AI+ feature off and on, and only **Resume** clears it.
- **ai-service applies the 60-second rule to itself**: it must report to the backend (section 6, `heartbeat`), and while its last report was not accepted within the last 60 seconds, `GET /api/ai/status` says `enabled: false` and the **AI user** routes answer 503 `ai.backendDown`. The **Signed** and **Admin** routes keep working.
- **Scope**: every user route takes the user id from the identity statement, never from the request, and every query of chats, messages and memories filters by it. A chat or memory of another user answers exactly like one that does not exist (404 `ai.notFound`). Only `/api/ai/admin/*` reads or deletes other users' data, and every such view and clear is written to the System log.

### 5.2 Routes

| Method | Path | Access | Body / query | 200 answer |
|---|---|---|---|---|
| GET | `/api/ai/status` | Signed | | `Status` |
| GET | `/api/ai/chats` | Signed | | `{"chats": [ChatSummary]}`, newest `updatedAt` first |
| GET | `/api/ai/chat` | Signed | `?id=<chat id>` | `{"chat": ChatSummary, "messages": [Message]}` |
| POST | `/api/ai/send` | AI user | `{"chatId"?: <id> \| null, "text": "…", "lang"?: "en" \| "zh" \| "ja", "model"?: ModelRef, "effort"?: "…" \| null, "free"?: <ignored>}` | **event stream** (5.3) |
| POST | `/api/ai/retry` | AI user | `{"chatId": <id>, "lang"?: "en" \| "zh" \| "ja"}` | **event stream** (5.3) |
| POST | `/api/ai/regenerate` · `/edit` | AI user | section 5.8 | **event stream** (5.3) *(v1.3)* |
| POST | `/api/ai/branch` · `/chat/model` | Signed · Admin | section 5.8 | the chat as in `GET /api/ai/chat`; `{"chat": ChatSummary}` *(v1.3)* |
| POST, GET | `/api/ai/gen/*`, `/api/ai/import/*` | AI user (`gen/job`, `gen/cancel`, `gen/dismiss`: Signed) | section 5.7 | section 5.7 *(v1.1)* |
| POST | `/api/ai/free` | Admin | `{"free": <bool>}` | `{"free": <bool>}` (an administrator's own free mode, below) |
| POST | `/api/ai/stop` | Signed | `{}` or `{"chatId": <id>}` | `{"ok": true, "stopped": <bool>}` |
| POST | `/api/ai/chats/delete` | Signed | `{"id": <id>}` or `{"all": true}` | `{"deleted": <n>}` |
| POST | `/api/ai/study/ask` | AI user | `StudyAsk` (5.5): `kind` `hint` or `explain`, the session and the question | **event stream** (5.3, 5.5) *(v0.9)* |
| GET | `/api/ai/study/saved` | Signed | `?mode=&key=` or `&record=&source=&question=&kind=` (5.5) | `Saved` of `StudyAnswer` *(v0.9)* |
| POST | `/api/ai/summary/ask` | AI user | `{"recordId": <id>, "lang"?: "en" \| "zh" \| "ja"}` | **event stream** (5.3, 5.5) *(v0.9)* |
| GET | `/api/ai/summary/saved` | Signed | `?record=<id>&at=<12 digits>` (5.5) | `Saved` of `SummaryAnswer` *(v0.9)* |
| POST | `/api/ai/assess/ask` | AI user | `{"lang"?: "en" \| "zh" \| "ja"}` | **event stream** (5.3, 5.5) *(v2.5)* |
| GET | `/api/ai/assess/latest` | Signed | | `{"assess", "today", "running", "perDay", "remaining"}` (5.5) *(v2.6; replaces `/api/ai/assess/saved` of v2.5)* |
| GET | `/api/ai/memories` | Signed | | `{"memories": [Memory], "limit": 30, "maxTokens": 200}` (the current limits; `maxTokens` is `memoryTokens`, 200 by default since v1.3, in tokens) |
| POST | `/api/ai/memories/add` | AI user | `{"content": "…", "source"?: "manual" \| "chat"}` | `{"memory": Memory}` |
| POST | `/api/ai/memories/update` | AI user | `{"id": <id>, "content": "…"}` | `{"memory": Memory}` |
| POST | `/api/ai/memories/delete` | Signed | `{"id": <id>}` or `{"all": true}` | `{"deleted": <n>}` |
| POST | `/api/ai/memories/suggest` | AI user | `{"messageId": <id of one of your user messages>, "lang"?: "en" \| "zh" \| "ja"}` | `{"suggestion": "…"}` (nothing is saved) |
| GET | `/api/ai/admin/settings` | Admin | | `Settings` |
| POST | `/api/ai/admin/settings` | Admin | `{"retentionDays"?: <1–3650>}` (nothing else) | `Settings` |
| GET | `/api/ai/admin/models` | Admin | `?refresh=0\|1` | `{"connections": [{"id", "name", "provider", "status", "listed", "error", "models": [{"id", "context", "poolId", "status"}]}]}` (v1.3; cached 10 minutes) |
| POST | `/api/ai/admin/connections/save` | Admin | `{"id"?, "rev"?, "name", "provider", "baseUrl", "format"?, "gatewayAuth"?, "effortFamily"?, "apiKey"?, "gatewayKey"?, "reuseKeysFrom"?, "confirmHost"?}` | `{"ok": true, "saved": true, "connectionId", "latencyMs", "listed", "modelCount", "tests", "settings": Settings}`, or `{"ok": false, "saved": false, "connectionId"?, "code", "httpStatus", "failedModel", "tests", "settings"}` when the test fails |
| POST | `/api/ai/admin/connections/test` | Admin | `{"id": <id>}` | the same two shapes, `saved` always `false` |
| POST | `/api/ai/admin/connections/delete` | Admin | `{"id": <id>, "force"?, "newDefault"?}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/connections/order` | Admin | `{"ids": [<id>, …]}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/connections/enabled` | Admin | `{"id": <id>, "enabled": <bool>}` | `{"settings": Settings}` *(v1.9, section 5.11)* |
| POST | `/api/ai/admin/models/effort` | Admin | `{"slot", "level": "…" \| null}` | `{"settings": Settings}` *(v1.6, body since v2.1, section 5.10)* |
| POST | `/api/ai/admin/models/pick` | Admin | `{"slot", "connectionId", "model", "manual"?}` or `{"slot", "clear": true}` | `{"ok", "code", "httpStatus", "latencyMs", "settings": Settings}` (`ok` `false` when the test fails) |
| POST | `/api/ai/admin/models/test` | Admin | `{"connectionId": <id>, "model": "…"}` | `{"ok", "saved": false, "connectionId", "latencyMs", "tests", "code", "httpStatus", "failedModel", "settings": Settings}` |
| POST | `/api/ai/admin/models/remove` | Admin | `{"poolId": <id>}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/feature-switches` | Admin | any of `chat`, `hint`, `explain`, `summary`, `assess`, `generate`, `import` (booleans) | `Settings` |
| POST | `/api/ai/admin/enable` | Admin | `{"enabled": <bool>, "default"?: ModelRef}` | `{"ok", "code", "httpStatus", "latencyMs", "enabled", "settings": Settings}` |
| POST | `/api/ai/admin/suspend` | Admin | `{"userId": <id>}` | `{"user": AdminUserRow}`, **audited** |
| POST | `/api/ai/admin/resume` | Admin | `{"userId": <id>}` | `{"user": AdminUserRow}`, **audited** |
| POST | `/api/ai/admin/features` · `/free` | Admin | section 5.7 | `{"user": AdminUserRow}`, **audited** *(v1.1)* |
| GET | `/api/ai/admin/gen` | Admin | `?limit=<1–200>` | `{"jobs": [Job + userId, username, tokensIn, tokensOut]}` (5.7) *(v1.1)* |
| GET | `/api/ai/admin/usage` | Admin | `?days=7` (default), `30`, `90` or `365`; or `?period=12h` (last 12 hours) or `?period=today` (since 0:00, server time zone); `days` and `period` together, or any other value: 400 | `Usage` |
| GET | `/api/ai/admin/users` | Admin | | `{"users": [AdminUserRow]}` |
| GET | `/api/ai/admin/user` | Admin | `?id=<user id>` | `{"user": AdminUserRow, "chats": [ChatSummary], "memories": [Memory]}`, **audited** |
| GET | `/api/ai/admin/chat` | Admin | `?user=<user id>&id=<chat id>[&at=<message id>]` | `{"chat": ChatSummary, "messages": [Message]}`, **audited**; the chat must belong to that user (else 404 and no audit line) |
| POST | `/api/ai/admin/clear` | Admin | `{"userId": <id>, "what": "chat", "chatId": <id>}`, or `{"userId": <id>, "what": "chats" \| "memories"}`, or `{"what": "shared"}` alone (v1.3: the shared hints / analyses) | `{"deleted": <n>}`, **audited** |
| GET | `/api/ai/admin/limits` | Admin | | `{"limits": {…}, "defaults": {…}, "ranges": {"<key>": [min, max], …}}` |
| POST | `/api/ai/admin/limits` | Admin | any of the 38 limit keys (36 before v2.6) (see `admin/limits` and **Feature keys and limits** below), integers | the same as GET |
| GET | `/api/ai/admin/geo` | Admin | | the external location lookup settings (*v1.4*, section 5.9) |
| POST | `/api/ai/admin/geo/test` · `/save` · `/enable` · `/delete` | Admin | a draft, or `{}` | section 5.9 |

`GET /healthz` of ai-service (`{"ok":true,"version":"3.9","arch":"x86_64"}`, no identity needed) is used by its container health check; Nginx has no location for it, so it is not reachable from outside.

**Shapes** (keys in this order):

```text
Status        {"enabled": bool,          // AI+ is available: the AI+ feature is on (enabled, tested with the current settings,
                                         // keys readable) AND ai-service's report was accepted by the backend < 60 s ago
               "allowed": bool,          // you may chat now: enabled and (administrator or AI+) and not paused
               "suspended": bool,        // an administrator paused you (always false for administrators)
               "hasData": bool,          // you have at least one chat or memory
               "running": {"chatId": n, "messageId": n} | null,   // your answer being written (the latest one)
               "retentionDays": n, "memoryLimit": n, "memoryMaxTokens": n, "maxMessageChars": n,
               "messageChars": 16000, "memoryTokens": n,               // safety limits (v1.0): messageChars is the fixed cap of one message, always 16000; memoryTokens is the limit per memory in estimated tokens, 200 by default since v1.3
               "keyProblem": bool,       // administrators only: the saved keys cannot be used (false for others)
               "configured": bool,       // administrators only: a model and the needed keys are saved (false for others)
               "freeMode": bool,         // your free mode is on (v3.6: also for a normal user an administrator gave it to), see Free mode below
               "calls"?: {"used": {"minute": n, "hour": n, "day": n}, "caps": {"minute": n, "hour": n, "day": n}, "blocked": null | {"cap", "limit", "retryAt"},
                         "exempt"?: true, "chatExempt"?: true},   // v1.0: only when AI+ is available to you (paused or not); see 5.6. v1.3: "exempt" for an administrator without caps. v3.6: "chatExempt" while your free mode is on (the numbers are then about the other features)
               "why": null|"off"|"link",  // v1.1: why "enabled" is false: AI+ is off or has no usable model / the main service is not reachable
               "features"?: {"chat": bool, "hint": bool, "explain": bool, "summary": bool, "assess": bool, "generate": bool, "import": bool},   // v1.1: what you may use now; only for a user with AI+ (5.8)
               "chatDefault"?: {"connectionId": n, "connectionName": str, "model": str} | null,   // v1.3: administrators only
               "gen"?: GenStatus}        // v1.1: only for a user with AI+ (5.7)
ChatSummary   {"id": n, "title": str, "createdAt": n, "updatedAt": n, "messageCount": n, "running": bool,   // a chat has no mode
               "kind": "chat"|"practice"|"exam"|"summary"|"assess",   // v0.9: AI Chat, or the study chat of a practice, an exam, a record summary; v2.6: a study assessment
               "recordId": n|null,                          // v0.9: the main-app record of a study chat (display only), else null
               "leafId": n|null,                            // the last message of the shown branch, null for an empty chat; v3.8: also in GET /api/ai/chats, so a page notices that another device went on with the chat (not in admin/user)
               "pick"?: ModelRef, "pickEffort"?: str|null}  // v1.3, v2.1: administrators only, in GET /api/ai/chat, branch and chat/model
Message       {"id": n, "role": "user"|"assistant", "content": str, "status": "streaming"|"done"|"stopped"|"error",
               "error": code|null, "truncated": bool, "model": str|null, "createdAt": n,   // "model" (and "connection") administrators only (v1.3): the keys are absent for everyone else; v3.6: a normal user in free mode gets "model"
               "reasoning": str|null, "reasoningMs": n|null, "reasoningTruncated": bool,   // v1.3: AI Chat answers; null / null / false otherwise (user messages, older answers, study answers)
               "free": bool,            // the mode this message was written (or answered) in: true = free mode
               // v0.9 (an AI Chat message has kind "chat" and null in the other six)
               "kind": "chat"|"hint"|"explain"|"summary"|"assess", "questionId": str|null, "questionNo": n|null,
               "source": "practice"|"result"|null, "lang": "en"|"zh-CN"|"ja"|null,
               "recordId": n|null,     // the chat's record, only for source "result" and kind "summary"
               "sample": StudySample|null,   // summaries only
               "parentId": n|null,     // v1.3: the message this one follows; null = the first
               "versions"?: [n],       // v1.3: the ids of all versions, only when there are 2 or more
               "connection"?: str|null}   // v1.3: administrators only, the connection that wrote the answer
Memory        {"id": n, "content": str, "source": "manual"|"chat", "createdAt": n, "updatedAt": n}
Settings      {"enabled": bool,          // the AI+ feature switch
               "effective": bool,        // it is on, the keys are readable and a slot has a usable model
               "state": "setup"|"off"|"on"|"paused", "pauseReason": null|"keyProblem"|"noRoute",
               "keyProblem": null|"mismatch"|"invalidEnv"|"invalidFile", "retentionDays": n, "updatedAt": n, "updatedBy": str,   // updatedBy: "" until the first save
               "defaults": {"openai": "https://api.openai.com/v1", "anthropic": "https://api.anthropic.com"}, "maxConnections": 8,
               "connections": [{"id": n, "rev": n, "name": str, "provider": "openai"|"anthropic"|"gateway", "baseUrl": str, "host": str, "format": "openai"|"anthropic"|"responses",
                                "gatewayAuth": "bearer"|"x-api-key"|"cf-aig-authorization", "keys": {"apiKey": KeyInfo, "gatewayKey": KeyInfo}, "enabled": bool,
                                "effortFamily": "anthropic"|"openai"|"google"|"responses", "status": str, "errorCode": str|null, "testedAt": n|null, "listsModels": bool,
                                "insecureHttp": bool, "usedBy": [slot]}],
               "pool": [{"id": n, "connectionId": n, "connectionName": str, "model": str, "manual": bool, "status": str, "errorCode": str|null, "testedAt": n|null,
                         "latencyMs": n|null, "context": n|null, "usedBy": [slot]}],
               "slots": {"<slot>": {"modelId": n|null, "using": {"modelId": n, "fallback": str}|null, "effort": {"family", "level"}|null,
                                    "effortEffective": {"family", "level"}|null, "effortFamily": str|null}},   // slot: default, chat, hint, explain, summary, assess, generate, import
               "effortLevels": {"anthropic": [str], "openai": [str], "google": [str], "responses": [str]},
               "featureSwitches": {"chat": bool, "hint": bool, "explain": bool, "summary": bool, "assess": bool, "generate": bool, "import": bool}}   // since v1.3
KeyInfo       {"set": bool, "hint": str, "unreadable": bool}        // hint = "…" + the last 4 characters, "" for keys under 12
ModelRef      {"connectionId": n, "model": str} | null
Usage         {"days": n|null, "period": "7d"|"30d"|"90d"|"365d"|"12h"|"today", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "unit": "day"|"month"|"hour",
               // every row and "totals" also end with "tokensCacheWrite" (v1.1): tokens written to the provider's prompt cache
               "totals": {"calls", "tokensIn", "tokensOut", "errors", "tokensCached"},
               "byUser": [{"userId": n|null, "username": str|null, "calls", "tokensIn", "tokensOut", "errors", "lastAt", "today"?: n, "tokensCached"}],   // v1.0: "today" only in rows with a user id (counted calls since 0:00 today, server time zone)
               "byModel": [{"model": str, "connectionId": n|null, "connection": str|null, "other": bool, "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],
               "byPeriod": [{"period": "YYYY-MM-DD"|"YYYY-MM"|"HH:00", "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],
               "byPurpose": [{"purpose": "chat"|"hint"|"explain"|"summary"|"assess"|"generate"|"import"|"other", "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],   // v0.9
               "byConnection": [{"connectionId": n|null, "connection": str|null, "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],   // v1.3
               "shared": {"rows": n, "hits": n, "hitsToday": n},   // v1.3: stored shared answers and how often they were served
               "budget": {"limit": n, "usedToday": n}}   // v1.3: dailyTokenBudget (0 = off) and the tokens of today
AdminUserRow  {"id": n, "username": str, "role": "admin"|"user", "ai": bool, "aiAllowed": bool, "disabled": bool,
               "exists": bool, "suspended": bool,   // suspended: the user is paused (never true for administrators)
               "chats": n, "messages": n, "memories": n, "lastUsedAt": n|null, "tokensIn": n, "tokensOut": n,   // all time; since v3.5 lastUsedAt and the tokens cover every AI call of the user, bank generation and file import included (these still do not count towards the request caps)
               "features": {the seven features of Status},   // v1.1: the per-user permissions (all true for administrators)
               "freeMode": bool,          // v3.6: in every row (before, only in the rows of administrators)
               "calls"?: {"used": {"minute": n, "hour": n, "day": n}, "blocked": null | {"cap", "limit", "retryAt"}}}   // v1.0: the counted calls now (5.6), same shape as in Status without caps; only in admin/users and admin/user
StudySample   {"used": n, "usable": n, "wrong": n}   // v0.9, a summary: wrong answers sent / wrong answers whose question is still there / wrong answers in the record
StudyAnswer   {"messageId": n, "kind": "hint"|"explain", "questionId": str, "questionNo": n, "source": "practice"|"result",
               "status": "streaming"|"done"|"stopped"|"error", "error": code|null, "truncated": bool, "content": str,
               "lang": "en"|"zh-CN"|"ja", "model": str|null, "createdAt": n, "finishedAt": n|null,   // v0.9; "model" administrators only (v1.3)
               "answerKey"?: [str]|[n]}   // v3.8: analyses only: the answer key the text was written for, letters or one choice index per item; missing for a text from before v3.8
SummaryAnswer {"messageId": n, "recordId": n|null, "status", "error", "truncated", "content", "lang", "model", "createdAt", "finishedAt",
               "sample": StudySample|null}   // v0.9; after recordId the same keys as StudyAnswer, without kind, question and source; "model" administrators only (v1.3)
Saved         {"chatId": n|null, "chatTitle": str|null, "latest": StudyAnswer|SummaryAnswer|null, "lastGood": StudyAnswer|SummaryAnswer|null}   // v0.9
GenStatus     {"perDay": n|null, "used": n, "left": n|null, "unlimited": bool, "resetAt": n, "minSource": n, "minWrong": n, "bank": {"single": n, "multi": n}, "wrong": {"single": n, "multi": n},
               "job": Job|null, "unseen": [Job], "import": {"maxMb": n, "maxQuestions": n, "types": [str]}}   // v1.1; Job: 5.7
RunningInfo   {"chatId": n, "messageId": n, "chatKind": str, "kind": str, "questionId": str|null, "questionNo": n|null,
               "source": str|null, "recordId": n|null}   // v0.9: the answer being written, in a 409 ai.busy of the study routes
```

Times are unix seconds. Notes per route:

- **`lang`** *(v0.8, round 2)* on `send`, `retry` and `memories/suggest` is the language of the Settings page: `"en"`, `"zh"` or `"ja"` (`"zh-CN"` is accepted as `zh`). The study assistant is told to always answer in that language, unless the user asks for another one in that message; a memory suggestion is written in it. A missing `lang` means English (ai-service does not know the user's settings, so the frontend always sends it). A value that is present but anything else (another string, a number, `null`, `""`) is 400 `ai.badRequest` and nothing is saved or sent to the provider. Every request uses its own `lang`, so one chat can change language between messages; a retry uses the `lang` of the retry request.
- **`send`**: `text` is trimmed and needs 1 to 16 000 characters (the fixed cap of one message, not a setting since v1.0; 400 `ai.badRequest` when empty, 400 `ai.tooLong` with `limit` 16000 when longer). `chatId: null` (or no key) starts a new chat, titled with the start of the text (at most 60 characters); a new chat beyond `chatsPerUser` is 409 `ai.chatLimit`, a chat that would pass `messagesPerChat` 409 `ai.messageLimit`. The **mode** of the answer is not part of the request: it is the free mode of the user at that moment (next note). A `free` key in the body is still accepted, but **ignored** whatever its value (no error, no effect); a chat has no mode, and `ChatSummary` has no `free`. The history sent to the provider is the earlier messages of the shown branch that have visible text (*v3.8*: also the part of an answer that ended with an error, so "continue" works; messages with only blank text are left out), up to 32 000 characters, in chronological order, whatever mode each message was written in (see **Prompt and history**).
- **Free mode** is a state of the **user**, not of a chat. Only administrators switch it: their own with `POST /api/ai/free`, and that of any account with `POST /api/ai/admin/free` (section 5.7; *(v3.6)* also of a normal user). `POST /api/ai/free` with `{"free": true}` or `{"free": false}` turns it on or off and answers `{"free": <bool>}`. The body must hold exactly the key `free` as a boolean (anything else is 400 `ai.badRequest`); the route is Admin-only (403 `ai.adminOnly` for others) and works while AI is off; repeating it is harmless. The state is stored per user in ai-service's own database (`users.free_mode`), so it survives reloads, other browsers and restarts, and `GET /api/ai/status` reports the effective value as `freeMode`. *(v3.6)* `users.free_mode` is 0 = off, 1 = on for an administrator account, 2 = given to a normal user by an administrator. An administrator is in free mode with any value but 0, a normal user only with 2, so the value of a former administrator does nothing (it applies again if the user becomes an administrator again). While it is **on**, every `send` and `retry` of that user, in any chat, old or new, is answered in free mode: the system prompt is only the reply-language line (no study-assistant instructions, no date, no memories; the memories are not even read). While it is **off**, every message is answered normally. A change applies from the **next** message; an answer that is already being written keeps the mode it started in. **Every message records its mode** (`Message.free`, and `start.free` in the event stream): a question and its answer have the mode that was in force when the question was sent, and a retry uses the mode at the time of the retry (and records it on the question too). Free mode lifts only Xexam's own study-assistant role, never the provider's own safety rules. AI Chat has no switch and no divider for it: the switch is **Free mode** on the user's row in **AI settings** → **AI+ users**, and AI Chat shows a green 「自由模式」 tag beside its title while the mode is on.
- **A normal user in free mode** *(v3.6)* cannot choose anything: a `model` or `effort` other than `null` and `POST /api/ai/chat/model` are refused as for every normal user, picks stored on a chat are ignored, and the answer comes from the AI Chat model and strength of AI settings. What the user does get is the **model name**: `model` in the `start` frame and in the messages of `GET /api/ai/chat` and `POST /api/ai/branch`, of older answers too, while the mode is on (section 5.8). For everyone in free mode, AI Chat is outside the request caps and the daily token budget (section 5.6).
- **Prompt and history.** A normal answer's system prompt is the study-assistant text with today's date, then the user's memories (newest-updated first, whole notes only, at most 4000 characters; *(v3.8)* a note that does not fit is skipped and shorter ones behind it still go in), then the reply-language line last. The static part comes first and the per-request parts last, so the start of every request is identical between requests. When the history sent contains messages written in the **other** mode than the current one (right after a switch), **one short mode line** follows the language line: `Current mode: normal (Xexam study assistant); earlier turns may be free mode.` or `Current mode: free (general assistant, not the study-assistant role); earlier turns may be normal mode.` Without such messages there is no mode line, and a free-mode prompt is the language line alone. **Old messages are shortened** before they are sent: the newest messages of the history (4 to 11: the line moves in steps of 8 messages, so that the provider's prompt cache keeps hitting) are sent in full, older answers are cut to their first 800 characters followed by `…(shortened)`, older questions to their first 2000 characters followed by `…`. The same message is always cut to the same text; the history budget counts the shortened length. Stored messages are never changed.
- **Prompt caching.** In the **Anthropic** format the system prompt is sent as one text block with a `cache_control` (`ephemeral`) breakpoint, and the last message of the history (the one before the new question) gets a second one, so a conversation re-uses its cached start. In the **OpenAI** format chat requests get nothing added (providers that cache automatically do so by themselves); a call with a cached prefix (AI import and generation) sends the system message and the first user message as content-part arrays whose prefix part carries a `cache_control` breakpoint, which Anthropic-backed gateways such as LiteLLM pass on. If the server refuses that request with 400 or 422, it is sent once more with plain strings, and the connection is remembered as marker-free until the service restarts. What the provider reports as served from its cache (`cache_read_input_tokens`, or `prompt_tokens_details.cached_tokens`) is stored with the call and shown as `tokensCached` in `admin/usage`; it is a part of `tokensIn`, not an addition to it, and a provider that reports nothing counts 0. Caching changes what the provider charges, never an answer.
- **`retry`** *(v1.3)* is `regenerate` (5.8) of the chat's last answer, kept for older pages: an answer that ended with an error and has no text is written again in place (the same message id, `start.retry` `true`), any other finished answer gets a new version. Without such an answer: 409 `ai.notRetryable`. *(v0.9)* A study answer (a hint, an analysis or a summary: a message whose `kind` is not `chat`) is never retried this way, even when it failed or was stopped: 409 `ai.notRetryable`. It is asked again through its own route (5.5), which keeps its own prompt and its answer check. *(v0.9.1)* The provider request of a retry or regenerate ends with a numbered note, `(Regenerate request #N: …)`, appended to the last user turn: N is the number of the attempt, counted from the stored versions of that answer. The note is never stored or shown. When the provider is Cloudflare AI Gateway, the request also carries the header `cf-aig-skip-cache: true`, so the gateway does not answer it from its cache. A study answer that is asked again gets the same note and header (5.5).
- **Study chats in AI Chat** *(v0.9)*: the chats of 5.5 are ordinary chats for `chats`, `chat`, `chats/delete` and the administrator's views. A user who may use AI can also `send` into one (a follow-up question): that message is a plain `chat` message, so it is answered like any AI Chat message (with the history of the chat, the memories and the free mode), and its `start` event has `chatKind` `practice`, `exam` or `summary`. `memories/suggest` takes only messages of kind `chat`: a message of a study chat gives 404.
- **One running answer per user** by default (`perUserRunning`, up to 4, never two in one chat): another `send`, `retry`, `regenerate`, `edit` or study ask gives 409 `ai.busy`. *(v3.8)* Memory suggestions are counted apart, by the same number: a running one no longer refuses the next question, and only another suggestion does so for a suggestion. Beyond `globalRunning` model calls at once on the whole server: 503 `ai.serverBusy`. Both are refused before anything is saved.
- **`stop`**: with `{}` it stops every answer of yours being written, with `{"chatId": …}` only the one of that chat; it waits up to 5 seconds until they are saved. `stopped: false` when nothing was running. The answer ends with the event `stopped` and keeps its text. *(v0.9)* Hints, analyses and summaries are stopped the same way (`{"chatId"}` of their study chat, or `{}`).
- **`chats/delete`** stops an answer being written in the chat(s) first, then deletes them at once with their messages. `{"id": …}` of a chat that is not yours: 404.
- **`memories/add`, `memories/update`**: the text's whitespace is collapsed to single spaces; 1 to `memoryTokens` estimated tokens (200 by default since v1.3, 200 characters in v1.0; 400 `ai.memoryTooLong` with `limit`); more than `memoriesPerUser` notes: 409 `ai.memoryLimit` with `limit`. `source` defaults to `manual`.
- **`memories/suggest`** asks the model to turn one of your messages (its first 2000 characters) into a short note and returns it; it saves nothing (save it with `memories/add`, `source: "chat"`). *(v3.8)* 409 `ai.busy` only while another suggestion of yours is being written; it still needs one of the `globalRunning` places and counts towards the request caps. An answer message, or a message of someone else: 404. An empty suggestion: 502 `ai.up.protocol`.
- **`admin/settings` POST** *(v1.3)* takes only `retentionDays` (an integer 1–3650; 400 `ai.badRetention`, any other key 400 `ai.badRequest`) and changes nothing else; it never switches AI off. Providers, addresses, keys and models are managed with the `connections/*` and `models/*` routes (see the last block of section 5, **Administrators**); `POST /api/ai/admin/verify` and `POST /api/ai/admin/models` were removed in v1.3. `updatedBy` is `""` on a fresh install until the first save, whatever that save changed.
- **`admin/models`** *(GET, v1.3)* lists the models of every usable connection, with `refresh=0|1` (OpenAI and OpenAI Responses format: `data[].id` sorted; Anthropic format: in the provider's order). A provider that does not list models gives `listed: false` for its connection: enter the model by hand (`models/pick` with `manual: true`). The result is kept for 10 minutes per connection and revision; `refresh=1` lists again. A connection or provider problem is reported on its row with its `ai.up.*` code. Every test route (`connections/save`, `connections/test`, `models/pick`, `models/test`) answers within 90 seconds. `models/pick` skips the test when the model passed one less than 10 minutes ago and *(v3.8)* not before the last test of its connection.
- **Connection status.** A connection is `broken` after a failed test for a settings reason or after three calls in a row that the provider answered with HTTP 401. *(v3.8)* A 403 (flagged input, a model the key may not use) fails only that answer and neither counts nor resets the count; the user sees `ai.up.auth` in both cases.
- **Connection formats (v1.8).** `format` is `openai`, `anthropic` or `responses` (**OpenAI Responses**, gateway connections only, picked by hand and never inferred from the address; the provider types `openai` and `anthropic` keep their own formats). A Responses connection chats with `POST {address}/responses` and lists models with `GET {address}/models` (read like the OpenAI format); the provider key goes in `Authorization: Bearer`, so the same header clash as in the OpenAI format applies (`ai.headerClash`). The body carries `instructions` (the system prompt), `input` (the turns), `stream: true`, `store: false` and `max_output_tokens` (left out when the answer limit is unlimited and as a last retry step; `max_tokens` and `max_completion_tokens` are never sent). Structured output is `text.format` (`json_schema`, `strict: true`); the thinking-strength family **Responses API** sends `reasoning.effort` natively (no translation between families, as always). **Caching**: no cache markers are sent, OpenAI caches automatically; the cached tokens come from `usage.input_tokens_details.cached_tokens` and, like the other formats, are a part of `tokensIn`. A stored connection keeps `format: "openai"` in the database plus `responses = 1` (section 8.2e of [database.md](database.md)); the API always shows `"responses"`.
- **`admin/enable`** `{"enabled": true}` needs readable keys (409 `ai.keyProblem`) and a default model: `default` (a ModelRef) is required while the default slot is empty (422 `ai.modelMissing`) and is tested like `models/pick` (a failed test answers 200 with `ok` and `enabled` `false` and the `code`, and AI+ stays off); 409 `ai.notVerified` when no slot resolves to a usable model; `false` stops every answer being written (`ai.disabled`). This is the **AI+ feature** switch of the whole installation (AI settings shows it with the chips *AI+ feature on* / *off*). Before it answers, ai-service reports the new state to the backend, so `aiAvailable` follows at once. `suspend` and `resume` do the same.
- **`admin/suspend`** and **`admin/resume`** *(v0.8, round 2)* **pause** and **resume** the AI+ feature of one plain user (AI settings shows them as the buttons **Pause** / **Resume** and the status **Paused**; the route names, the `suspended` key and the code `ai.suspended` keep the older word). Body: `{"userId": <id>}` and nothing else (400 `ai.badRequest`). The answer is `{"user": AdminUserRow}` with the new `suspended`. The user is looked up through the backend (503 `ai.backendDown` when it cannot answer; 404 `ai.notFound` when the user does not exist); an administrator cannot be paused: 409 `ai.adminAlways`. A user whose AI+ feature is off can also be paused through the API (the AI settings page lists only users who have the feature). A **pause** stops a running answer or memory suggestion of the user at once (the text so far is kept; the stream ends with the `error` event `ai.suspended`), and from then on the user's AI user routes answer 403 `ai.suspended`; reading and deleting their chats and memories stay possible, and the user stays listed with their data. The page asks for no confirmation. Both routes are safe to repeat: the flag and its audit line are written in one transaction, and a repeat that changes nothing answers 200 without a new line. **Audited**: the System log lines are `AI function turned off for user "<name>" by admin "<admin>"` (pause) and `AI function turned on for user "<name>" by admin "<admin>"` (resume), with the prefix `AI: `; these English log lines kept their wording. The flag is kept in ai-service's own database (schema 2, [database.md](database.md)); columns that a schema 2 file lacks (from an earlier build of this version) are added automatically at the next start.
- **`admin/usage`**: *(v1.4)* `period=12h` and `period=today` cover the calls with `at` in the last 12 hours / since today's 0:00 (server time zone); every statistic uses the same window, `days` is `null`, `unit` is `hour` and `byPeriod` has one row per local hour (`HH:00`, oldest first, zeros included); `shared` and `budget` stay as they are. Per day for 7 and 30 days, per month for 90 and 365; `byPeriod` lists every period of the range, zeros included, oldest first; tokens that are not known count 0. `tokensCached` is the part of `tokensIn` that the provider served from its prompt cache (see **Prompt caching**); the Usage tab of AI settings shows it as the **Cached** column (缓存命中 / キャッシュ). Calls recorded before it existed count 0. `byUser` is sorted by calls; deleted users are one row with `userId: null`. In `byModel`, the calls that use no chosen model for a feature (the model list and the connection tests) are one row with `model: ""` and `other: true`; every other row has `other: false`, so the rows add up to the total calls. `byPurpose` has exactly **eight** rows (seven from v1.1 to v2.5), always in the order `chat`, `hint`, `explain`, `summary`, `assess`, `generate`, `import`, `other`, zeros kept and adding up to the total calls: `generate` = AI bank generation calls, `import` = the calls of an AI file import (recognition and writing), `other` = the model list and the connection tests. The chart switch (Calls | Tokens) of the Usage tab only changes what is drawn; the answer is the same. *(v1.0)* A `byUser` row with a user id has `today`: that user's counted calls since 0:00 today in the server's time zone, the number the day cap compares (section 5.6). Calls recorded before v0.9 count as `chat`. *(v3.8)* A call that was stopped, timed out or broke off after the model had started, or whose answer is incomplete, also has token figures: those of the provider, and an estimate for the missing ones (about 1/4 token per ASCII character, 1.5 per other character). They count in this page and in the daily token budget. Calls refused before any answer, and complete answers for which the provider reports no figures, have none.
- **`admin/users`** first reconciles with the backend (the AI data of deleted users is removed), then lists **the users who have the AI+ feature**: every administrator and every user with AI+ on (paused ones included, with `suspended: true`), sorted by username; tokens are all-time sums. *(Round 2)* A user whose AI+ feature was switched off is no longer listed, even when they still have AI data; that data is kept (they can read and delete it, retention applies, and `admin/user` still shows it, audited). `exists` is therefore always `true` here (the key is kept so the shape stays the same).
- **`admin/user`** reconciles too, and answers 404 only when the user no longer exists in the main app (a user without AI data gets empty lists). **The view is audited**: the line `user "<admin>" viewed the AI chats and memories of user "<name>"` (and for `admin/chat` `… viewed an AI chat of user "<name>" (<n> messages)`) is delivered to the System log before the data is returned; if the backend cannot take it, the answer is 503 `ai.backendDown` and no data.
- **`admin/clear`**: `what: "chat"` needs `chatId`; `chats` and `memories` must not have one (400). A running answer in the cleared chat(s) is stopped first. The audit line (`cleared one AI chat of user …`, `cleared all <n> AI chats of user …`, `cleared all <n> AI memories of user …`) is written in the same transaction as the delete and delivered until the backend takes it.
- **`admin/limits`** has 38 keys; section 5.7 lists the others. The first ten: `perUserRunning` (1–4, default 1), `globalRunning` (1–64, 16), `chatsPerUser` (10–100000, 1000), `messagesPerChat` (20–5000, 400), `memoriesPerUser` (1–1000, 30), `memoryTokens` (50–250000 tokens, 200), `callsPerMinute` (1–100, 5), `callsPerHour` (1–2000, 20), `callsPerDay` (1–20000, 100) and `replyMaxTokens` (1–250000 tokens, 3000; the longest answer, sent to the model as `max_tokens`, see 5.6). *(v1.0)* `messageChars` is no longer a key: a POST that names it is 400 `ai.badRequest`, and the fixed cap of 16 000 characters is reported in the status. The call caps must stay in order (`callsPerMinute` ≤ `callsPerHour` ≤ `callsPerDay`): otherwise 400 `ai.limitOrder` with `field` (the larger window whose value is too small) and nothing is saved. POST takes any subset; a value out of range or not an integer is 400 `ai.limitRange` with `field`, an unknown key 400 `ai.badRequest`, and then nothing is saved. A change applies at once (running calls are never cancelled), never switches AI off, and never deletes or shortens existing data. It is logged: `AI limits changed by admin "<name>": chatsPerUser 1000 -> 2000`. *(v0.9)* Study chats count like every other chat: each one is one of the `chatsPerUser`, and every hint, analysis or summary adds two messages to its chat, so the default `messagesPerChat` of 400 allows 200 asks per practice session or exam.

### 5.3 The event stream of `send`, `retry`, `regenerate` and `edit`

A failure **before** the answer starts is an ordinary JSON error (403 `ai.disabled` / `ai.notAllowed` / `ai.suspended` / `ai.adminOnly`, 400 `ai.tooLong` / `ai.badRequest`, 404 `ai.notFound`, 409 `ai.busy` / `ai.messageLimit` / `ai.chatLimit` / `ai.keyProblem` / `ai.notRetryable` / `ai.branchMoved` / `ai.connectionOff`, 429 `ai.callLimit` / `ai.budget`, 503 `ai.backendDown` / `ai.serverBusy`). Otherwise the answer is `200` with `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store`, `X-Accel-Buffering: no` and no `Content-Length`. The stream starts as soon as your message (or, for a retry, the reset answer) is saved, so a provider failure arrives as an `error` event, not as an HTTP error.

Each event is `event: <name>`, `data: <one line of JSON>` and a blank line:

| Event | `data` | When |
|---|---|---|
| `start` | `{"chatId": n, "chatTitle": str, "userMessageId": n, "assistantMessageId": n, "model": str, "newChat": bool, "retry": bool, "free": bool, "chatKind": str}` | first, always; `free` is the mode this answer is written in (the user's free mode at that moment); *(v0.9)* `chatKind` is the kind of the chat (`chat` for a new one). The study routes send more keys (5.5), AI Chat those of 5.8. *(v1.3)* `model` is sent to administrators only: a non-administrator's frame has no `model`, `connection` or `modelFallback` (5.8); *(v3.6)* a normal user in free mode gets `model` in the frames of AI Chat |
| `thinking` | `{}` | *(round 2)* at most once, and only before the first `delta`: the model started to send its reasoning (OpenAI `reasoning_content` / `reasoning`, Anthropic thinking blocks; *(v0.9)* also a `<think>…</think>`, `<thinking>…</thinking>` or `<thought>…</thought>` block at the very start of an OpenAI-format answer, which some servers send as text). *(v1.3)* Its text, when there is any, follows in `reasoning` frames (AI Chat only); it is never logged. Providers that send no text give this frame only |
| `reasoning` | `{"text": str}` | *(v1.3)* the next piece of the model's reasoning, never empty; AI Chat answers only (never hint, analysis or summary), and only before the first `delta`. All pieces together are at most 32 768 bytes |
| `reasoningDone` | `{"ms": n, "truncated": bool}` | *(v1.3)* exactly once, and only when at least one `reasoning` frame was sent; always before the first `delta` and before the terminal frame. `ms` runs from the first reasoning to the first answer text (or to the end of the stream); `truncated`: the text was cut at the cap |
| `delta` | `{"text": str}` | the next piece of the answer, in order |
| `done` | `{"status": "done", "tokensIn": n\|null, "tokensOut": n\|null, "truncated": bool}` | the answer has ended. `truncated`: it is incomplete, because the model stopped at its length limit or *(v3.8)* its context window was full, or because an OpenAI-format stream ended with neither a finish reason nor `[DONE]`. *(v3.8)* The token figures of an incomplete answer can be estimates (5.2, `admin/usage`) |
| `stopped` | `{"status": "stopped"}` | **Stop** |
| `error` | `{"status": "error", "code": str, "error": "<Chinese text>"}`; *(v0.9)* with `"withdraw": true` added when a hint is withheld (`ai.hintLeak`, 5.5) | a provider failure, access lost (`ai.notAllowed`, `ai.backendDown`), the user paused (`ai.suspended`, text `管理员已暂停你的 AI+ 功能。`), the AI+ feature switched off (`ai.disabled`, text `AI+ 功能暂时不可用。`), the chat deleted (`ai.notFound`), *(v3.8)* ai-service shutting down (`ai.interrupted`; `stopped` before); the text so far is kept |

```text
event: start
data: {"chatId":12,"chatTitle":"How do I plan a week of revision?","userMessageId":41,"assistantMessageId":42,"model":"demo-chat-small","newChat":true,"retry":false,"free":false,"chatKind":"chat"}

event: thinking
data: {}

event: reasoning
data: {"text":"The user wants a plan for a week. "}

event: reasoningDone
data: {"ms":2300,"truncated":false}

event: delta
data: {"text":"Start with "}

: keep-alive

event: done
data: {"status":"done","tokensIn":38,"tokensOut":112,"truncated":false}
```

The `start` frame above is an administrator's. A non-administrator's has no `model` (except in AI Chat in free mode, v3.6) and no `connection` or `modelFallback`, see 5.8.

- A comment line `: keep-alive` comes every 15 seconds while nothing else was sent. Exactly one of `done`, `stopped` or `error` ends the stream; then the server closes it.
- **The answer does not depend on the connection.** If the client goes away, ai-service keeps writing the answer and saves its text at most every 2 seconds and at the end. `GET /api/ai/status` (`running`) and `GET /api/ai/chat` (the message with `status: "streaming"` and the text so far, `running: true` in the chat) show it; read the chat every 2 seconds until it has finished. A message left `streaming` by a crash is marked `error` with `ai.interrupted` at the next start; *(v3.8)* an answer that a shutdown cuts off ends the same way at once, with the text so far.
- While it writes, ai-service checks your session every 2 seconds; when it ended, or AI+ was switched off, the stream ends with `error` `ai.notAllowed`; when an administrator paused you, with `error` `ai.suspended` (at once, not only at the next check).
- Reasoning does not count towards the 1 000 000-character limit below, but it resets the 120-second idle timer. `thinking` is only a signal that the model is working; a client that never saw it loses nothing. A re-attached answer (read through `GET /api/ai/chat`) has no thinking state, but it has the `reasoning` text flushed so far and, once the reasoning has ended, `reasoningMs`.
- **Reasoning (v1.3).** Order of an AI Chat answer: `start`, `thinking` (0 or 1), `reasoning` (0 or more), `reasoningDone` (0 or 1), `delta`, then the terminal frame. Every source is normalised into the one stream: the OpenAI-format delta fields `reasoning_content` and `reasoning` (`reasoning_content` wins when both are set), a span at the very start of the content wrapped in `<think>`, `<thinking>` or `<thought>` (an unterminated one becomes reasoning, not answer; the same tag later in the text stays text) and Anthropic `thinking_delta` text (`redacted_thinking` has none); Cloudflare AI Gateway uses the same formats. Reasoning that arrives after the first answer text is dropped. The text is saved on the answer message (`reasoning`, `reasoningMs`, `reasoningTruncated`; trimmed, head kept at 32 KiB, flushed with the answer text), shown to the owner and to an administrator reading the chat alike, never sent back to the model, never used for titles, memories, usage or the answer cap, and deleted with the message. The hint, analysis and summary routes (and generation and import) never send, keep or check it: the study streams contain no `reasoning` or `reasoningDone` frame. A client that does not know the two frames ignores them.
- Time limits towards the provider: connect 10 s, the first byte 120 s, 120 s without data, 10 minutes in all (`ai.up.timeout`); an answer over 1 000 000 characters is cut (`ai.up.tooLong`).

### 5.4 Error codes

The `error` texts are ai-service's (Chinese; `ai.serviceOff` is the backend's); the English meanings are those of the page.

| Code | HTTP | Meaning |
|---|---|---|
| `ai.unavailable` | 502 (Nginx) | ai-service is not reachable right now (not running). The screens show plain users "AI is not available right now…" and name `ai-service` only to administrators. |
| `ai.backendDown` | 503 | AI is not available right now (the main service cannot be reached; also: an invalid identity, the AI link off; text `AI 暂时无法使用，请稍后再试或联系管理员。`, the same as for `ai.unavailable` in the screens, so a user never learns of the container). *(Round 2)* Also from the AI user routes of ai-service while the backend has not accepted its report for 60 seconds. |
| `ai.serverBusy` | 503 | AI is busy right now (all `globalRunning` places taken; text `AI 现在太忙，请稍后再试。`). |
| `ai.internal` | 500 | AI had an internal error (text `AI 内部出错了，请稍后再试。`). |
| `ai.disabled` | 403 | The AI+ feature is not available right now (switched off; text `AI+ 功能暂时不可用。`). |
| `ai.notAllowed` | 403 | Your account does not have the AI+ feature (text `你的账号没有开通 AI+ 功能。`). |
| `ai.suspended` | 403 | *(Round 2)* An administrator paused your AI+ feature (text `管理员已暂停你的 AI+ 功能。`). Also the code of a running answer that the pause stopped. |
| `ai.adminAlways` | 409 | *(Round 2)* Administrators always have AI and cannot be paused (text `管理员始终可以使用 AI，不能暂停。`). |
| `ai.serviceOff` | 409 | *(Round 2)* Produced by the **backend**, not ai-service: turn on the AI+ feature in AI settings first (text `请先在 AI 设置里开启 AI+ 功能。`). See `POST /api/users/update`. |
| `ai.adminOnly` | 403 | Only administrators can do this (also: `POST /api/ai/free` from a non-administrator). |
| `ai.featureOff` | 403 | *(v1.1)* This feature is switched off, for everyone or for you (`feature`: its key). |
| `ai.notFound` | 404 | It no longer exists (or it is not yours). |
| `ai.busy` | 409 | An answer is still being written. *(v0.9)* On the study routes the answer also ends with `"running"`: a `RunningInfo` of the answer being written (`null` when it cannot be found), so the page can say which one it is. |
| `ai.tooLong` | 400 | The message is longer than 16 000 characters (`limit`: 16000, a fixed cap since v1.0). |
| `ai.messageLimit` | 409 | The chat has reached `messagesPerChat` (`limit`): start a new chat. |
| `ai.chatLimit` | 409 | You have `chatsPerUser` chats (`limit`): delete some. |
| `ai.notRetryable` | 409 | This answer cannot be retried, or this message cannot be edited (5.8). *(v0.9)* Also every hint, analysis and summary; the text is unchanged. |
| `ai.branchMoved` | 409 | *(v1.3)* The message is not on the shown branch any more: read the chat again. |
| `ai.badModel` | 400 | *(v1.3)* This model cannot be used (unknown, its connection is broken, or you may not choose one). |
| `ai.budget` | 429 | *(v1.3)* Today's token budget for all normal users is used up. |
| `ai.hintLeak` | (stream) | *(v0.9)* The hint would have given the answer away and was withheld (text `这个提示透露了答案，已被隐藏。请重新生成。`; with `withdraw: true`). |
| `ai.noWrong` | 409 | *(v0.9)* The record has no wrong answer to summarise (text `这次没有答错的题（未作答的题不计入 AI 总结）。`). |
| `ai.assessFew` | 409 | *(v2.5)* The user has fewer than 3 saved study records, so there is nothing to assess (text `学习记录太少，至少需要 3 条。`). |
| `ai.assess.unusable` | (stream) | *(v2.7)* The AI did not give a usable assessment in 3 calls (text `AI 这次没有给出合适的评估，请稍后再试。`). Nothing is saved and the day's run is not used up. |
| `ai.assessDaily` | 409 | *(v2.6)* The user has used up today's AI study assessments (`assessPerDay`; text `今天的 AI 学习评估次数已用完，明天再来吧。`). |
| `ai.noUsable` | 409 | *(v0.9)* Every wrong answer of the record belongs to a question that is deleted or no longer visible to the user (text `这些答错的题已经不可用（题库已删除或没有访问权限），无法总结。`). |
| `ai.noDetail` | 409 | *(v0.9)* The record has no per-question detail (saved before v0.5; text `这条记录没有逐题记录，无法总结。`). |
| `ai.badRequest` | 400 / 405 / 411 / 413 / 415 | The request was not valid. |
| `ai.memoryLimit` | 409 | The memory is full (`limit`). |
| `ai.memoryTooLong` | 400 | A memory is too long (`limit`, `memoryTokens`, 200 by default; the length is estimated in tokens). |
| `ai.callLimit` | 429 | *(v1.0)* A per-user request cap is reached (per minute, per hour or per day): `cap`, `limit`, `retryAt` and `retryAfter`, and the header `Retry-After`. Nothing is saved; see 5.6. |
| `ai.limitOrder` | 400 | *(v1.0)* The call caps are out of order (`field`): a longer window may not be smaller than a shorter one. Nothing is saved. |
| `ai.notVerified` | 409 | Save the settings and pass a test before enabling AI. |
| `ai.keyProblem` | 409 | The saved keys cannot be decrypted; enter them again. |
| `ai.badUrl` | 400 | Not a full `http://` or `https://` address (or with a user, query or `#`). |
| `ai.badKey` | 400 | A key must be 1–400 visible characters without spaces (`field`). |
| `ai.headerClash` | 400 | The gateway key and the provider key would use the same header (`field: apiKey`). |
| `ai.keyMissing` | 422 | Enter this key first (`field`). |
| `ai.keyReuseConfirm` | 409 | *(v1.3)* A saved key would go to another address: name it in `confirmHost` (`host`, `oldHost`, `slots`). |
| `ai.modelMissing` | 422 | Choose a default model first. |
| `ai.badName` / `ai.nameTaken` | 400 / 409 | *(v1.3)* A connection name needs 1 to 40 characters / another connection has it (`field: name`). |
| `ai.conflict` | 409 | *(v1.3)* Somebody else changed this connection meanwhile (an old `rev`): reload. |
| `ai.connectionLimit` | 409 | *(v1.3)* There are 8 connections already (`limit`). |
| `ai.connectionInUse` / `ai.modelInUse` | 409 | *(v1.3)* Features still use this connection / model (`usedBy`: the slots). |
| `ai.defaultNeeded` | 409 | *(v1.3)* Choose a new default model first (`newDefault`). |
| `ai.badRetention` | 400 | Retention must be 1 to 3650 days. |
| `ai.limitRange` | 400 | A limit is not an integer in its range (`field`). |
| `ai.genCount` | 400 | *(v1.1)* The questions per generation (single plus multiple choice) must be 1 to 100 together (`field`). |
| `ai.connectionOff` | 409 | The AI connection the feature, the default or the chat pick uses is switched off (v1.9). |
| `ai.gen.*`, `ai.import.*`, `ai.geo.*` | | The codes of generation and import are in 5.7, those of the location lookup in 5.9. |
| `ai.interrupted` | (stream, stored) | The service restarted while the answer was being written. |
| `ai.up.auth` | 502 | The AI provider rejected the key (HTTP 401) or refused this request (403). |
| `ai.up.quota` | 502 | The AI account has no credit or quota left. |
| `ai.up.notFound` | 502 | The AI provider does not know this model or address. |
| `ai.up.rateLimit` | 502 | The AI provider is busy (rate limit). |
| `ai.up.overloaded` | 502 | The AI provider is overloaded. |
| `ai.up.server` | 502 | The AI provider had an internal error. |
| `ai.up.badRequest` | 502 | The AI provider refused the request. |
| `ai.up.timeout` | 504 | The AI provider did not answer in time. |
| `ai.up.connect` | 502 | Could not connect to the AI provider, or *(v3.8)* the connection broke in the middle of an answer. |
| `ai.up.protocol` | 502 | The provider's answer could not be read (also a redirect, or an Anthropic stream that ends without `message_stop`). *(v3.5)* Also a hint, analysis or summary that ended without any text, *(v3.8)* and an AI Chat answer that ended with neither text nor reasoning (with reasoning it is stored as `done`). |
| `ai.up.refused` | 502 | The AI declined to answer. |
| `ai.up.tooLong` | (stream) | The answer became too long and was cut off. *(v3.5)* Also a hint, analysis or summary, *(v3.8)* and an AI Chat answer without reasoning, whose length limit was used up before any text. |

How a provider's answer maps to the `ai.up.*` codes: the error type or code in its body first (also an error that arrives inside a stream after a 200, as some gateways send it; a numeric code there is read like an HTTP status; *(v3.8)* a generic `invalid_request_error` does not hide a clear HTTP status such as 401, 402, 404, 429 or 5xx), else the HTTP status: 401 / 403 `auth`; 402 `quota`; 404 `notFound`; 429 `rateLimit`; 503 / 529 `overloaded`; other 5xx `server`; other 4xx `badRequest`; 3xx and unreadable answers `protocol`; a refusal or content filter without any text `refused`. In the usage statistics the code is stored without `ai.up.`.

### 5.5 Study routes (v0.9)

These four routes serve the AI+ feature in practice, on the result pages and in Study records. `study/ask` and `summary/ask` are **AI user** routes and answer like `send` (5.3: the same event stream, the same Nginx start limit, stopped with `POST /api/ai/stop`). `study/saved` and `summary/saved` need only **Signed**, so a user whose AI+ feature is off, paused or not available can still read what was saved earlier. The question and the record never come from the browser: ai-service reads them from the backend with the caller's own session (section 6), so a user can only ask about questions of banks they may see and about their own records. An invalid body is refused (400 `ai.badRequest`) before the access check.

**Study chats.** Every answer is saved in a chat of its own kind. These chats are listed with the others (`ChatSummary.kind`, `ChatSummary.recordId`):

| `kind` | One chat for | Stored `title` | `recordId` |
|---|---|---|---|
| `chat` | AI Chat (`send`) | the start of the first message | `null` |
| `practice` | each practice session (its `key`) | `YYYY-MM-DD HH:MM`, the start of the session | the record, once an answer was asked from its result page |
| `exam` | each exam session (its `key`) | `YYYY-MM-DD HH:MM`, the start of the session | the record |
| `summary` | each record | the record's `at` | the record |

The stored title is only the time; the screens add a localised suffix by kind (`-练习` / `-考试` / `-AI总结` in Chinese, `-Practice` / `-Exam` / `-AI summary` in English, `-練習` / `-試験` / `-AIまとめ` in Japanese). The time is the start of the session in the time zone of the xexam-ai-service container, taken from the record's `startedAt`, else the request's `startedAt`, else the record's `at` as it is; a start time more than 5 minutes in the future or more than 400 days in the past counts as now. `recordId` is for display only (ids can be reused after a restore): it is set once, when an answer is asked for a saved record, and never used to look a chat up. Chats are found by their kind and session key; an ask that names a record **and** a `key` must match the key the record was saved with, else 404 `ai.notFound`. A record saved without a session key (every record from before v0.9) gets one chat of its own, of the record's kind, titled with the record's time, the first time AI is used on it.

Study chats follow the normal rules of every chat: the user can read and delete them while AI+ is off, they count toward `chatsPerUser` and `messagesPerChat` (and `chats/delete`, retention, `admin/user`, `admin/chat` and `admin/clear` treat them like any chat), and the administrator's views are audited in the same way. A study answer uses no memories, no earlier messages of the chat and never the free mode: the prompt is the instructions of that feature plus exactly one user turn, and `Message.free` is `false`.

#### `POST /api/ai/study/ask`

Body (keys other than these are 400 `ai.badRequest`; `null` counts as absent for the optional ones except `fresh`):

| Key | Value | |
|---|---|---|
| `kind` | `"hint"` or `"explain"` | required |
| `mode` | `"practice"` or `"exam"` | required: the kind of the session |
| `source` | `"practice"` or `"result"` | required: where it is asked (the practice page, or a result page / record detail) |
| `questionId` | string, `^[0-9A-Za-z_-]{1,64}$` | required |
| `no` | integer 1 to 100000 | required: the question number the user sees |
| `qlang` | `"en"`, `"zh"` or `"ja"` | required: the language the question is shown in |
| `key` | 32 lower-case hexadecimal digits | the session key (the `key` of `POST /api/attempt`) |
| `startedAt` | integer, at least 1 | unix seconds, when the session started |
| `recordId` | positive integer | the saved record, for a result page |
| `lang` | `"en"`, `"zh"` (`"zh-CN"` too) or `"ja"` | the reply language; missing = the user's Settings language as the backend knows it |
| `fresh` | boolean | *(v1.3)* `true` = **Regenerate**: never a shared answer, always a new model call; missing = `false` |

Allowed combinations: a hint is only for `mode` `practice` with `source` `practice`; `source` `practice` needs `mode` `practice` and no `recordId`; `mode` `exam` needs `source` `result` and a `recordId`; without a `recordId` both `key` and `startedAt` are needed.

In this order: validation, then the access checks of `send` (403 `ai.disabled` / `ai.notAllowed` / `ai.suspended`, 503 `ai.backendDown`, 409 `ai.keyProblem`); then the question from the backend (503 `ai.backendDown` when the backend cannot be reached or its answer cannot be read; 403 `ai.notAllowed` when the backend says the session is gone or the user has no AI+ feature; 404 `ai.notFound` for a question that does not exist, belongs to a bank the user may not see, or is not in the named record); then the chat; then the places: 409 `ai.busy` with `running`, 409 `ai.chatLimit` / `ai.messageLimit` (`limit`) before anything is saved. After that the answer streams.

What the model gets: a **hint** gets the question without its answer key (never the right answer, its explanation or its notes); an **analysis** gets the question, the answer key and the stored explanation, and on a result page (`source` `result`), while `studyShare` is 0, also what the user answered, or that the question was left unanswered (with shared answers, the default, one text serves everybody, so it never speaks about the user's own answer). The question is shown in `qlang` where it has that translation. The stored user message is the question text without any answer part, cut to 4000 characters. *(v3.7)* Pictures are never sent; for a question with pictures the text says so. *(v3.8)* The question number is not sent either.

*(v1.3)* **Shared answers.** While `studyShare` is on, a finished answer is stored once per question content, kind and reply language, and the next user who asks for it gets that text at once: the `start` event has `"shared": true`, the text comes as one `delta`, no model call is made and no request is counted. *(v3.8)* A stored hint is checked against the present answer key before it is served; if it would give the answer away (the key was corrected since), a new hint is written, counted as usual, and replaces it.

*(v0.9.1)* **Asking again.** When the chat already holds an answer to the same question with the same `kind` and `source`, whatever its status (done, failed, stopped or withheld), the ask is a regenerate: its provider request ends with the numbered note of `retry` (5.2), with N = 1 + the answers already held, and on Cloudflare AI Gateway it carries `cf-aig-skip-cache: true`. `summary/ask` does the same with the summaries its chat already holds. A first ask carries neither, so a caching gateway may answer it from its cache. The note is never stored or shown.

The stream is that of 5.3. The `start` event carries more keys:

```text
event: start
data: {"chatId":12,"chatTitle":"2026-11-12 09:30","userMessageId":41,"assistantMessageId":42,"model":"demo-chat-small","newChat":true,"retry":false,"free":false,"chatKind":"practice","kind":"hint","questionId":"a1b2c3d4e5f6","questionNo":3,"source":"practice","recordId":null,"sample":null,"lang":"en","shared":false}
```

*(v3.8)* The `start` event of an **analysis** also has `answerKey`, the answer key the text is written for: an array of letters (`["B"]`) or, for a hotspot question, of one choice index per item (`[0,1,0]`). It is stored with the answer, so that a page can tell when the key was corrected later. A hint never has it.

`recordId` is the record only when `source` is `result` (otherwise `null`); `sample` is always `null`; `lang` is the language of the reply (`en`, `zh-CN` or `ja`). A hint that reaches 6000 characters is cut there and ends with `done` and `truncated: true`. As in 5.3, `model` is in the frame for administrators only (v1.3).

**A hint never gives the answer away.** ai-service checks the text of a hint while it is written against the answer key and releases text only when it is known not to name it. If the check finds that the hint does, the answer ends with the event `error` `ai.hintLeak` and `"withdraw": true`: a client must remove the hint text it has already shown. Nothing of that hint is saved (the message has status `error`, error `ai.hintLeak` and empty `content`), the call is counted as an error in the usage, and ai-service writes at most one line a minute to the System log (`AI hint withheld because it gave the answer away (user "<name>")`, then `<n> more AI hints were withheld since the last report`) that never contains any text. Asking again (a new request, not `retry`) gives a new hint. The check is a safety net of word lists and rules, not a guarantee. *(v3.8)* It reads sentences more closely: ordinary uses of words such as *correct* and numbered lists of steps or terms pass, and a list that repeats the statements and puts a verdict behind each is stopped. A hint that contains `<think>`, `</think>`, `<thinking>` or `</thinking>` (in any letter case; only a `<think>…</think>` span at the very start of an answer in the OpenAI format is treated as reasoning and dropped before the check) is withheld the same way. Analyses and summaries are not checked: they are meant to name the answer.

#### `GET /api/ai/study/saved`

Query, raw values (no percent-encoding is needed for any of them), each name at most once, unknown names ignored: `mode` (`practice` or `exam`), exactly one of `key` (32 lower-case hexadecimal digits) or `record` (a positive id), `source` (`practice` or `result`), `question` (a question id as above) and `kind` (`hint` or `explain`). The same combinations as for `ask` apply (a hint only with `practice` and `practice`; `source` `practice` needs `mode` `practice` and a `key`; `mode` `exam` needs `source` `result`; `record` needs `source` `result`); anything else is 400 `ai.badRequest`.

Answer: `Saved` of `StudyAnswer`. `latest` is the newest answer of that question in that place, whatever its status (`streaming` while it is being written, with the text so far; read again every 2 seconds until it ends); `lastGood` is the newest answer with `status` `done` and some text, and is filled **only when `latest` is not `done`** (otherwise `null`), so a failed or withheld retry still shows the last good answer. *(v3.8)* Both have `answerKey` for an analysis written since v3.8 (see `ask`). A practice answer and a result-page answer to the same question are kept apart (`source`). Nothing found: `{"chatId": null or the chat's id, "chatTitle": the chat's title or null, "latest": null, "lastGood": null}`.

With `record`, ai-service finds the chat through the record's identity, which it asks the backend for (`record-info`, section 6) and keeps in memory for at most 10 minutes (up to 1000 records); a record that is not the user's, or whose kind is not `mode`, gives the empty answer above, and 503 `ai.backendDown` when the backend cannot answer. Reading needs no AI+ feature, so the answer comes also while AI is off.

#### `POST /api/ai/summary/ask`

Body `{"recordId": <positive id>, "lang"?: "en" | "zh" | "ja"}` and nothing else. The summary looks at the questions the user answered wrong in that record: ai-service asks the backend for **at most `summaryMaxItems`** of them (default 40, 10 to 70, see `admin/limits`), chosen at random (without repeats) and kept in record order, with their question and answer side; together at most 120 000 characters of question and answer text (longer texts are cut to a fair share). *(v3.8)* The prompt then takes at most 1000 characters for each item allowed by `summaryMaxItems` (40 000 by default; 750 each before): above that, short items stay whole, long ones are shortened, and the text of the user's answer and of the correct answer is always kept. Questions left unanswered are not counted. Refusals: 403 `ai.notAllowed` (session gone, or no AI+), 404 `ai.notFound` (not the user's record), 409 `ai.noDetail` (the record has no per-question detail), 409 `ai.noWrong` (no answered-wrong question), 409 `ai.noUsable` (every wrong answer's question is deleted or no longer visible), plus the errors of `send`. The chat is the record's `summary` chat (one per record, titled with the record's `at`); asking again adds a new summary to it. The `start` event has `chatKind` `summary`, `kind` `summary`, `questionId`, `questionNo` and `source` `null`, `recordId` the record, `sample` a `StudySample`, and `lang`. The stored user message is the machine line `[AI summary] <at> <kind> <used>/<usable>/<wrong>`; the screens show a label instead of it.

`sample`: `used` is the number of wrong answers sent to the model (at most `summaryMaxItems`, default 40), `usable` the wrong answers whose question still exists and is visible, `wrong` the wrong answers in the record. The screens tell the user "based on `used` of `wrong` wrong answers" when not all were used.

#### `GET /api/ai/summary/saved`

Query `record=<positive id>&at=<12 digits>`: `at` is the record's `at` without punctuation (`2026-11-10 15:10` is `202611101510`); anything else is 400 `ai.badRequest`. Answer: `Saved` of `SummaryAnswer`, with the same `latest` / `lastGood` rule. It does not call the backend and needs no AI+ feature. The chat is found by the record id **and** its time, so a record deleted and replaced by one with the same id is not mistaken for it.

#### `POST /api/ai/assess/ask` *(v2.5; v2.6)*

The study assessment of the Home dashboard. Body `{"lang"?: "en" | "zh" | "ja"}` and nothing else (anything else is 400 `ai.badRequest`). ai-service asks the backend for the caller's own numbers (`/internal/ai/assess`, section 6) and writes a short, encouraging paragraph of plain text (one or two sentences of prose poem around an image from nature or the universe, then two or three sentences of advice from the numbers) from them (*v2.6*; before, about 300 words with headings and a 7-day plan); the model gets only those numbers, never a question, bank, sheet, user name or memory.

*(v2.6)* It is its **own feature**, `assess`: the AI+ gate and the per-user and global feature switches use the key `assess` (403 `ai.featureOff` when it is off), the model and thinking strength come from the model slot `assess`, and its calls show as `assess` in the usage by feature. It still counts toward the per-user request caps like every AI call, and it has the same start limit of Nginx. **Per-day limit**: at most `assessPerDay` (default 3) **successful** assessments per user per local day of ai-service (`TZ`); administrators are not limited while `assessAdminsExempt` is 1 (the default). The count is kept in `assess_latest` and goes up only when an answer ends `done` with text, so a failed or stopped run does not use one up. `assessPerDay` 0 switches the assessment off for everyone it limits (403 `ai.featureOff`).

Order of the checks: validation, the AI user checks of `send`, the numbers from the backend (409 `ai.assessFew` with fewer than 3 saved records), then the per-day limit (409 `ai.assessDaily`, before any place is taken or anything is saved), then the chat and the places as for `send`. The chat is stored as a `summary` chat with the reference `assess@<local date>` (the day the request was accepted) and titled with that date, one per day (asking again the same day adds a pair to it); every listing shows its kind as `assess`, and the stored user message is the machine line `[AI assessment] latest=<YYYY-MM-DD HH:MM> 30d <records>r <answered>q`, which the screens replace by a label. The `start` event has `chatKind` and `kind` `assess`, `questionId`, `questionNo`, `source`, `recordId` and `sample` `null`, `lang`, and `basis` (`{"days", "records", "answered", "latestAt"}`). When the answer ends `done` with text, it also becomes the user's **latest assessment** (`GET /api/ai/assess/latest`), kept apart from the chat: deleting the chat, **Delete all chats**, an administrator's clear and the retention do not remove it; deleting the user does.

*(v2.7)* **The answer arrives whole and checked.** The prompt is rewritten: the model gets plain labelled facts computed in ai-service from the numbers (for example the share of correct answers as a percent, the most active weekday, the trend of the weekly counts, the longest break), never raw arrays, and is asked for one paragraph of three or four short sentences with no exact length, no counting, no drafts, lists, Markdown or emoji. ai-service asks the provider for the **whole** answer (OpenAI-compatible routes; the other formats are streamed upstream and collected), cleans it (reasoning spans, code fences, Markdown markers, wrapping quotes, line breaks, *(v3.8)* closing emoji) and checks it: not empty, 30 to 260 characters (zh / ja) or 15 to 170 words (en), in the asked language (*v3.8*: Chinese and Japanese are told apart by the share of kana), ending with a sentence mark, and without counting such as `字(12)`, process text such as `Total length:` or `Verify Constraints`, or a list. Only then the stream carries one `delta` event with the finished text, then `done` (`truncated` is `false`); the `start` event is as before. A reply that fails the check, a reply that was cut off at the token limit (the next call sends no thinking strength) and a transient upstream error (the next call follows after 2 seconds) are asked again, **at most 3 calls in all**. An upstream error that is not transient ends the request at once with its own code (as for other AI answers); `ai.assess.unusable` is used only when the 3 calls ran out. When none gives a usable text the stream ends with an `error` event with the code `ai.assess.unusable`, the assistant message is stored as an error, nothing becomes the latest assessment and the day's run is **not** used up. Stop ends the attempt at once and saves nothing. The retries do not count against the per-user request caps (section 5.6): the request counts once, as its first call. Every call's tokens are recorded, and the retries too appear in the usage under the feature `assess`.

*(v2.7)* **Thinking room.** When a call sends a thinking strength, the token limit sent upstream is the **reply max tokens** limit plus room for thinking, because many models count thinking inside `max_tokens`: +2048 for the lowest two levels of the strength family (and `low`, `minimal`, `none`), +4096 for `medium`, +8192 for the higher levels, at most 32 768. On an Anthropic-format route the route's own token ceiling (4096 or 8192, from the token ladder) caps it, never below the reply limit itself. Without a strength the limit is the reply limit unchanged. This applies to every call that goes through the chat plan: AI Chat, hint, analysis, summary, the assessment and memory suggestions; AI generation and import keep their own budgets.

#### `GET /api/ai/assess/latest` *(v2.6)*

Replaces `GET /api/ai/assess/saved` of v2.5 (removed; it answers 404 `ai.notFound` now). No query. **Signed** only: no AI+ feature is needed to read the saved text, and it does not call the backend.

```json
{"assess":{"text":"You answered 120 questions in 9 days …","lang":"en","day":"2026-11-22","createdAt":1795339200,"latestAt":"2026-11-22 09:10","records":12,"answered":120,"model":"demo-chat-small"},"today":"2026-11-22","running":false,"perDay":3,"remaining":2}
```

- `assess`: the user's latest finished assessment, or `null`. `text` is the answer, `lang` *(v3.8)* its language (`en`, `zh-CN` or `ja`), `day` the local day of ai-service it was asked on, `createdAt` unix seconds when it finished, `latestAt`, `records` and `answered` the basis it was written from. `model` is sent to administrators only.
- `today`: the local day of ai-service (`YYYY-MM-DD`).
- `running`: `true` while an assessment of today is still being written (for example in another tab).
- `perDay` and `remaining`: the caller's limit and the successful runs left today; both `null` when the caller is not limited (an administrator while `assessAdminsExempt` is 1).
- *(v2.7)* A saved text that fails today's checks (counting, drafts, cut off, *(v3.8)* the wrong language) is hidden: `assess` is `null`, as if nothing had been saved, and a run of today that made it does not count toward `perDay` (the next good run starts the day's count again). Nothing is deleted or migrated.

#### Busy answers

An answer is being written for the user (one at a time by default, `perUserRunning`; memory suggestions do not count), or the chat already has one: 409 `ai.busy` as for `send`, now with `"running"` last: a `RunningInfo` (which chat, which message, which kind of answer and for which question or record), or `null` when it cannot be found. The page uses it to name the running answer and to offer to stop it (`POST /api/ai/stop` with its `chatId`) and ask again. ai-service never stops it by itself.

#### Logs and privacy

Question text, hints, analyses, summaries, answers, chat titles, session keys and record times are never written to the backend's or ai-service's log, and Nginx's access log records the path without the query string, so the `key` and `at` of the saved routes do not reach it. If an answer of the backend cannot be read, ai-service logs at most one line a minute (`AI link: an answer of <path> could not be read`) and fails only that request with 503 `ai.backendDown`; a 404 from a data route does not change the AI link's state.

### 5.6 Per-user request limits and answer length *(v1.0)*

- **What counts.** Every call that ai-service makes to the AI provider for a signed-in user, once it has been admitted: AI Chat send and retry (not in free mode since v3.6, see below), the study asks (hint, analysis, summary, with Regenerate and "stop it, generate this one") and each memory suggestion. The outcome does not matter: a call that ends stopped or with an error counts too. Not counted: the administrator's connection and model tests (`connections/save`, `connections/test`, `models/pick`, `models/test`, `enable` with `default`) and the model list (`admin/models`); reading saved answers, chats or memories; and any request refused before it is admitted (`ai.busy`, `ai.serverBusy`, `ai.disabled`, `ai.suspended`, `ai.tooLong`, `ai.chatLimit`, `ai.messageLimit`, `ai.memoryTooLong`). Administrators have the same caps while `callsAdminsExempt` is 0.
- **Free mode** *(v3.6)*. An AI Chat call (`send`, `retry`, `regenerate`, `edit`) made in free mode, by a normal user or an administrator, is refused neither by these caps nor by the daily token budget, and does not count towards the caps, neither while it runs nor afterwards (its tokens do count towards the daily budget, which can then refuse the other requests of normal users); `calls.chatExempt` in the status says so. Hints, analyses, summaries, assessments and memory suggestions of the same user keep their caps. The call is still recorded: it is AI Chat in `GET /api/ai/admin/usage` and adds to the tokens of the day. The mode is read once, when the request comes in. `ai.busy`, `ai.serverBusy`, `ai.tooLong`, `ai.chatLimit` and `ai.messageLimit` apply as always.
- **Caps.** Per user: `callsPerMinute` (default 5), `callsPerHour` (20) and `callsPerDay` (100), set in `admin/limits`. The minute and hour caps are rolling windows (the last 60 seconds and the last 3 600 seconds). The day cap counts the calls started since 0:00 today in the server's time zone (the `TZ` of ai-service, see deployment.md) and starts again at the next 0:00. Running calls count too. Lowering a cap never stops a running call; it blocks the user until enough calls have left the window, or until the next 0:00 for the day cap.
- **Refusal.** HTTP 429, JSON, with the header `Retry-After` (the same number of seconds as `retryAfter`):

  ```json
  {"error": "你的 AI 请求额度已用完（每小时 20 次），请联系管理员设置 AI 请求额度上限。", "code": "ai.callLimit", "cap": "hour", "limit": 20, "retryAt": 1762950300, "retryAfter": 712}
  ```

  `cap` is `minute`, `hour` or `day`: the cap that frees last. `limit` is its value. `retryAt` is the unix second when it frees (for `day`, the next 0:00 in the server's time zone). `retryAfter` is the whole number of seconds from now, at least 1. The text names the cap; the day cap ends with 「明天 0 点后可以再次使用。」. Clients translate by `code`, never by the text. Nothing is saved, and the caller keeps the text it sent. Before a stream starts the refusal is plain JSON, like `ai.busy`. Nginx's own 429 (section 5.1) is not JSON and is a different limit.
- **Counts.** `GET /api/ai/status` has `calls` (see Shapes above) when AI+ is available to you. The admin rows of `GET /api/ai/admin/users` and `GET /api/ai/admin/user` have `calls` (`used`, `blocked`). Each `byUser` row of `GET /api/ai/admin/usage` with a user id has `today`.
- **Log.** When a user reaches a cap, the System log gets one line until that cap frees again: `user "<name>" reached the AI request cap (20 per hour)`. There is no line per refused request.
- **Answer length.** A counted call sends `max_tokens` = `replyMaxTokens` unchanged, whatever the language of the request (3000 by default, 1 to 250000 tokens). *(v2.7)* When the call sends a thinking strength, the limit sent is this value plus room for thinking (2048 for the lowest two levels, 4096 for medium, 8192 above, at most 32 768; an Anthropic-format route stays within its own ceiling), so this stays the budget of the visible answer. The connection test and the model list keep their own request bodies. An OpenAI-compatible provider that refuses the field (400 or 422 naming `max_tokens`, before any stream event) is asked again within the same call with `max_completion_tokens`, then without a limit. A Responses connection sends `max_output_tokens` (at least 16) and, when the provider refuses it, is asked once more without a limit; with an unlimited setting no field is sent. An Anthropic provider that refuses `max_tokens` is asked again with the stored test value when that is smaller. The retries belong to the same call: it counts once against the caps and writes one usage row. The step that worked is remembered per settings until the next restart. *(v3.8)* When a refusal names the largest length the model allows (for example "at most 16384"), the same request is sent once more with that number, and later calls of that connection and model never ask for more, until a restart or a change of the answer length. A refusal that names no number, or that is about the context window, makes only that one call fall back. An answer that reaches the limit ends `done` with `truncated: true` (the note is shown in AI Chat); raise `replyMaxTokens` for long answers, or for models that think before they answer (their thinking counts too).
- **Other limits.** A message is at most 16 000 characters (fixed, not a setting). A memory is counted in estimated tokens (`memoryTokens`, 200 by default): ASCII letters 1/4 token each, other characters 3/2 each, since the service has no tokenizer. Existing messages and memories are never cut when a limit is lowered.

### 5.7 AI-generated banks, file import and feature permissions (v1.1)

All routes below follow the rules of section 5.1. The exact bodies and answers are in `openapi.yaml`.

| Route | Who | What |
|---|---|---|
| `POST /api/ai/gen/start` | AI+ user with the generate feature and bank management | Starts a generation. Body: `{"source": "bank", "bankId": <int>}` from a whole bank, or `{"source": "scope" \| "wrong", "sheets": [{"bank": <int>, "sheet": "…"}, …], "name": "…"}` from checked sheets (1 to 200) or from the wrong answers in them, with the name of the new bank. One job per user. *(v3.4)* `scope` and `wrong` take an optional `categoryId` (`<int>` or `null`, administrators only) for the new bank; a value that is not a positive integer, a category from a non-administrator, or `categoryId` with `source` `bank` is 400 `ai.badRequest`. Answer: 202 `{"job": Job, "gen": GenStatus}`. |
| `GET /api/ai/gen/job?id=<int>` | the job's owner | `{"job": Job}`. With `after=<number>` (and `lang` `en`, `zh` or `ja`) also the questions written so far (5.8). |
| `POST /api/ai/gen/cancel` | the job's owner | Body `{"id": <int>, "keep"?: <bool>, "decline"?: <bool>}`; answer `{"job": Job}`. Cancels a queued or running job. `keep: true` saves the finished questions of a file import that is writing as a partial bank instead (otherwise it is an ordinary cancel). *(v3.8)* `decline: true` means "do not import": it cancels the job only while it waits for its confirmation. When it waits no longer (confirmed on another device, or over), it goes on as it is: 409 `ai.import.notWaiting` with `job`. Too late to cancel: 409 `ai.gen.tooLate` with `job`. |
| `POST /api/ai/gen/dismiss` | the job's owner | Body `{"id": <int>}`; hides a finished job's card (`{"ok": true}`). |
| `GET /api/ai/admin/gen?limit=50` | administrators | `{"jobs": […]}`: the recent jobs of every user (`limit` 1 to 200), each a Job plus `userId`, `username`, `tokensIn` and `tokensOut`. |
| `POST /api/ai/import/upload` | AI+ user with the import feature and bank management | Raw body, `Content-Type: application/octet-stream` (anything else: 415 `ai.badRequest`), name in `X-Filename` (URL-encoded), `Content-Length` required (411), optional `X-Ui-Lang` (`en`, `zh`, `ja`; helps with old text encodings). Up to the file limit of the AI settings. Answer: 202 `{"job": Job, "gen": GenStatus}`; the file is then read and recognised in the background. While it is being recognised the job's `read` is `{"done": n, "total": m}` (parts read of all parts; `{0, 0}` until the parts are counted), shown on the card as **Recognising segment n/m…**. A failure `ai.import.tooMuchText` carries `errorArg`: the most characters a questions file may have, the smaller of 300 000 and 10 000 times (`recognizeMaxCalls` minus 2), shown in the message. A file with at least 3 question-like lines is not classified by a separate call: the first 2 parts decide whether it holds questions. *(v3.8)* A question whose source text is longer than 3000 characters is left out and named in the job (`tooLong`); only a file in which every question is too long fails (`ai.import.tooLongQuestion`). |
| `POST /api/ai/import/confirm` | the job's owner | Confirms the preview. Body `{"id", "name"}`: `name` is the bank name typed at the confirm step (required; trimmed; 400 `ai.import.nameEmpty` when empty, 400 `ai.gen.badName` when too long or with control characters, 409 `ai.import.nameTaken` when a bank has that name; the job keeps waiting and nothing is created). *(v3.4)* Optional `categoryId` (`<int>` or `null`, administrators only): the new bank goes into that category; a value that is not a positive integer, or a category from a non-administrator, is 400 `ai.badRequest` and the job keeps waiting. Permission is checked again; the bank is created by the backend; the daily quota is charged here. Answer: `{"job": Job, …}`. A job that waits no longer: 409 `ai.import.notWaiting` with `job`; *(v3.8)* its name and category then stay as they are. |
| `POST /api/ai/admin/free` | administrators | Switches the free mode of an account: body `{"userId": n, "free": bool}`, answer `{"user": AdminUserRow}`. *(v3.6)* Any account, normal users included (before: administrators only, else 409 `ai.freeAdminOnly`, which is gone). 404 `ai.notFound` for an unknown user. |
| `POST /api/ai/admin/features` | administrators | Sets the feature permissions of a user: six keys until v2.5 (`chat`, `hint`, `explain`, `summary`, `generate`, `import`), **seven** since v2.6 (`assess` after `summary`; the object must hold exactly the seven booleans, else 400 `ai.badRequest`). An administrator is never refused by a per-user feature. |
| `POST /api/banks/sheets/delete` | bank management (main app) | Body `{"id": <bank id>, "sheets": ["…"], "withRecords": true or false}`. Deletes some sheets (1 to 200 different names, any other key → 400) of a manageable bank and answers like `POST /api/banks/delete`; *(v3.5)* the optional `"slim": true` leaves `bank` out of the answer there too. *(v3.8)* Without `withRecords` the study data stays, the statistics too (up to v3.7 they were deleted for everyone): records show the questions as deleted, and importing the sheet into the same bank again brings the notebook entries back. With it, the statistics and the record details of those questions go, of every user for an administrator, only your own for a bank manager; a record without any question left is deleted, the others get `total`, `correct` and `percent` worked out again and lose the names of the deleted sheets. 404 `MSG_BANK_NOT_FOUND`; 400 `MSG_SHEETS_ALL` when every sheet is named (delete the bank instead); 400 `MSG_AI_BANK_SHEETS` for an AI bank (one sheet). |

**The job.** `Job` has these keys, in this order: `id`, `state` (`queued`, `running`, `done`, `failed`, `cancelled`), `phase` (while it is active: `planning`, `writing`, `saving`; a file import starts with `reading` and `confirm`; else `null`), `source` (`bank`, `scope`, `wrong`, `file`), `name`, `from` (at most 10 source banks `{"id", "name"}`), `fromCount`, `file` (`{"name", "type", "size"}`), `mode` (`questions` or `material`), `read`, `confirmBy` (unix seconds, while it waits for the confirmation), `errorArg`, `skipped`, `total`, `taken`, `approx`, `found` (the same number as `total`), `tooLong`, `aiAnswers`, `unreadable`, `pages`, `waiting`, `made`, `goal`, `calls`, `createdAt`, `startedAt`, `finishedAt`, `bankId`, `error` and `stop`. A key that does not apply is `null`. *(v3.8)* New:

| Key | Meaning |
|---|---|
| `tooLong` | File import: the numbers (from 1) of the questions that are left out because their source text is too long; `null` when there is none |
| `aiAnswers` | File import, `questions`: how many of the questions have no answer in the file, so the AI decides it. At the confirm step it counts the questions that will be imported, afterwards the saved ones |
| `unreadable`, `pages` | PDF import: the pages that could not be read, and all pages; `null` when every page was read |
| `stop` | A generated bank with fewer questions than asked for (`state` `done`): the code of what ended the writing early (`ai.gen.providerDaily`, `ai.gen.timeout` or an `ai.up.*` code); else `null`. The bank is made when at least half of the questions are ready, and counts as one generation; with fewer the job fails with that code in `error` and is not charged |

**Codes of generation and import.** The first table are answers of the routes, the second codes in `error` of a job.

| Code | HTTP | Meaning |
|---|---|---|
| `ai.gen.quota` | 429 | The daily number of AI banks is used up (`used`, `limit`, `resetAt`, `retryAfter`; header `Retry-After`) |
| `ai.gen.busy` | 409 | Another job of this user runs (`job`, may be `null`) |
| `ai.gen.aiSource` | 422 | An AI-generated bank is never a source |
| `ai.gen.tooFew` | 422 | The source has too few questions (`have`, `need`, `what`: `source` or `wrong`) |
| `ai.gen.tooBig` | 409 | The source needs more parts than `genMaxChunks` (`tokens`, `chunks`, `limit`) |
| `ai.gen.callCap` | 409 | *(v3.8)* The allowed calls per job cannot give even half of the questions (`need`: calls for all of them, `limit`: allowed calls). Only while `genUnlimited` is 0; nothing is started or charged |
| `ai.gen.badName` | 400 | The name is empty, too long (`max`) or has control characters |
| `ai.gen.forbidden` | 403 | No permission to manage banks (any more) |
| `ai.gen.notFound` | 404 | No such job, bank or sheet |
| `ai.gen.tooLate` | 409 | The job is over or already saving (`job`) |
| `ai.import.type` / `legacy` / `image` | 415 | This kind of file is not supported / an old Office format or an encrypted file / a picture (`ext`) |
| `ai.import.empty` | 400 | The file is empty |
| `ai.import.tooLarge` | 413 | The file is over the limit (`maxMb`) |
| `ai.import.nameEmpty` / `nameTaken` | 400 / 409 | The confirm needs a bank name / a bank has this name |
| `ai.import.notWaiting` | 409 | The import does not wait for a confirmation (`job`) |

Also `ai.featureOff`, `ai.suspended`, `ai.budget` and the general codes of 5.4.

| Job code | Meaning |
|---|---|
| `ai.gen.providerDaily` | The provider's daily quota is used up *(v1.9)* |
| `ai.gen.quality` | The AI did not write enough usable questions |
| `ai.gen.timeout` | The job took too long |
| `ai.gen.stopped` / `ai.gen.forbidden` | AI+ was switched off or paused / the permission was taken away while it ran |
| `ai.gen.save` | The bank could not be saved |
| `ai.gen.interrupted` | The service restarted; *(v3.8)* also a job that lost its runner, found within about two minutes |
| `ai.import.noText`, `encoding`, `protected`, `corrupt`, `tooComplex`, `readTimeout` | The file could not be read: no text (a scan), unknown text encoding, password, damaged, too complex, too slow |
| `ai.import.tooMuchText`, `tooMany`, `tooLongQuestion` | Too much text or too many questions (`errorArg`: the limit); *(v3.8)* every question is too long (`errorArg`: the number of the first) |
| `ai.import.noContent`, `unclear` | Nothing to learn from in the file / the AI did not understand it |
| `ai.import.callLimit` | The allowed AI calls of the job are used up |
| `ai.import.expired` | Not confirmed within 30 minutes (`state` `cancelled`) |
| `ai.up.*` | The provider failed (5.4) |

**Feature keys and limits.** `GET /api/ai/status` and `POST /api/ai/admin/features` carry seven `features` keys: `chat`, `hint`, `explain`, `summary`, `assess` (since v2.6), `generate`, `import`. From v1.3 to v1.8 `hint` and `explain` were one switch; **since v1.9 the global switches are independent** (a request that changes only one moves only that one; the per-user bits in User management still pair them). `GET` and `POST /api/ai/admin/limits` carry 38 keys: the ten of v1.0 (5.2), the generation keys `genPerDay` (0 to 100, default 3), `genAdminsExempt` (0 or 1, 1), `genMinSource` (5 to 2000, 30), `genMinWrong` (1 to 500, 10), `genBankSingle` and `genWrongSingle` (0 to 100, 14), `genBankMulti` and `genWrongMulti` (0 to 100, 6; single plus multiple choice together 1 to 100, else 400 `ai.genCount`), `genCallTokens` (1000 to 250000 tokens, 20000), `genMaxCalls` (15), `importMaxCalls` (25), `recognizeMaxCalls` (20, the most AI calls the recognition step of one file may make), `genUnlimited` and `importUnlimited` (0 or 1, 1: no ceiling on the calls of a job), `genRunning` (1 to 8, 2), `importMaxMb` (1 to 20, 20) and `importMaxQuestions` (1 to 300, 100). Each of the three call ceilings is 8 to 40, for everyone including administrators. The six keys of v1.3: `callsAdminsExempt` (0 or 1, default 1: administrators are exempt from the per-user call caps; their calls are still recorded), `studyShare` (0 or 1, default 1), `studyShareDays` (7 to 3650, default 180), `genMaxChunks` (1 to 50, default 8), `summaryMaxItems` (10 to 70, default 40) and `dailyTokenBudget` (0 to 100000000, default 0 = off). *(v1.9)* `paceOn`, `paceRpm` and `paceTpm` (5.11). *(v2.6)* `assessPerDay` (0 to 50, default 3) and `assessAdminsExempt` (0 or 1, default 1).

**Internal routes** (`/internal/*`, backend to ai-service and back, token required): `/internal/ai/gen/source`, `/internal/ai/gen/seeds`, `/internal/ai/gen/corpus`, `/internal/ai/gen/create` (body up to 10 MiB), `/internal/ai/gen/lookup`, `/internal/ai/import/check`. Section 6 has all internal routes and their body limits.

*(v3.4)* `/internal/ai/gen/create` accepts one optional key, `categoryId` (a positive integer or `null`; anything else is 400), sent by the AI service only when a category was chosen, after `questions`. It is used only for a new bank of an administrator (ignored for other users, and an existing bank of the same job is not moved); a category that no longer exists leaves the bank uncategorised and writes one INFO line with the bank id. The reply is unchanged. A backend older than v3.4 refuses the key with 400: the AI service then drops it, logs one INFO line and sends the call again at once, so the bank is saved uncategorised.

**Logs.** A failed generation or import is written to the System log at ERROR with its reason code, the rejection counts, the model calls used and the user name. It never carries question text, prompts, answers, keys, gateway addresses or file names.


### 5.8 Branches, connections, shared answers and generation (v1.3)

All routes follow the rules of section 5.1. `ModelRef` is `{"connectionId": 1, "model": "demo-chat-small"}` or `null`. Exact bodies are in `openapi.yaml`.

**Chat.** `GET /api/ai/chat?id=` returns the path of the shown branch: the chat has `leafId` (and, for administrators, `pick`; `null` = the default, also when the picked connection no longer exists; and `pickEffort`, the stored thinking strength), a message has `parentId`, `versions` (only when 2 or more) and, for administrators, `connection`.

| Route | Body | What |
|---|---|---|
| `POST /api/ai/send` | `{chatId?, text, lang?, model?, effort?}` | A question and answer at the end of the shown branch |
| `POST /api/ai/regenerate` | `{chatId, messageId, lang?, model?, effort?}` | A new version of an answer on the shown branch. A failed answer with no text is written again in place (`retry: true`), *(v3.8)* but only when it is the last message of the branch: with later messages behind it a new version is made, which needs one more message row (`ai.messageLimit`), and the old branch stays |
| `POST /api/ai/edit` | `{chatId, messageId, text, lang?, model?, effort?}` | A new version of a question, with its answer |
| `POST /api/ai/retry` | `{chatId, lang?}` | Same as `regenerate` of the last answer (kept for open tabs) |
| `POST /api/ai/branch` | `{chatId, messageId}` | Shows the branch of that version. No AI call, no request count; `409 ai.busy` while an answer is being written |
| `POST /api/ai/chat/model` | `{chatId, model, effort?}` | Administrators in free mode: stores or clears (`null`) the model of the chat and *(v2.1)* its thinking strength (5.11); 403 `ai.notAllowed` for a normal user, also in free mode |

The `start` frame of the stream also has `mode` (`send`, `regenerate`, `edit`), `parentId` (the question), `userParentId` (the message before the question, or `null`), `versions` and `userVersions` (when there are 2 or more), `connection` (administrators), `modelFallback`. A `model` or `effort` other than `null` from a non-administrator or outside free mode is refused (`403 ai.notAllowed`, `400 ai.badModel`). Errors: `409 ai.branchMoved` (the target is not on the shown branch; reload), `409 ai.notRetryable`, `409 ai.messageLimit` (every version counts), `409 ai.busy`.

**Hints, analyses and the summary.** `POST /api/ai/study/ask` takes an optional boolean `fresh` (only **Regenerate** sends it) and the `start` frame has `shared: true | false`. The answer of a shared hit arrives as one `delta`. `GET /api/ai/status` has `features` per user (the global switch, the user's box and a usable model; for administrators the global switch and a usable model), `calls.exempt`, `calls.chatExempt` *(v3.6)* and, for administrators, `chatDefault`.

**Generation.** `GET /api/ai/gen/job?id=&after=&lang=` with `after` also returns `items` (at most 20, the written questions in `lang`), `last` and `gone`; the job has `phase` (`planning`, `writing`, `saving`), `chunks` and `prefixTokens`. `429 ai.budget` while the daily token budget is reached (normal users). *(v3.5)* In the phase `saving` an unanswered save is tried again for up to 2 minutes before the job fails with `ai.gen.save`; a job that was saving when ai-service stopped is looked up at the next start for up to 10 minutes and ends as `done`, with the real number of questions in `made`, or as `ai.gen.interrupted` (not charged). An AI import saves its bank the same way.

**Administrators** (`/api/ai/admin/*`; every POST writes one activity entry). `POST /api/ai/admin/verify` and `POST /api/ai/admin/models` are gone; `POST /api/ai/admin/settings` takes only `retentionDays`.

| Route | What |
|---|---|
| `GET settings` | The whole picture: state (`setup`, `off`, `on`, `paused`), connections with key state (never the key), the pool, the eight slots with what each is really `using`, the global switches (shape in 5.2) |
| `POST connections/save` | Create or change a connection with `id`, `rev`, `name`, `provider`, `baseUrl`, `format`, `gatewayAuth`, `effortFamily`, `apiKey`, `gatewayKey`, `reuseKeysFrom`, `confirmHost`. Tested first; a failed test answers `{"ok": false, "saved": false, "code": …}`. Errors: `ai.badUrl`, `ai.badKey`, `ai.headerClash`, `ai.badName`, `ai.nameTaken`, `ai.conflict`, `ai.connectionLimit`, `ai.busy`, `ai.keyMissing`, `ai.keyReuseConfirm` (`host`, `oldHost`, `slots`) |
| `POST connections/test`, `delete`, `order` | Test, delete (`ai.connectionInUse`, `ai.defaultNeeded`, `newDefault`) and reorder |
| `GET models?refresh=` | The models of every usable connection (cached 10 minutes) |
| `POST models/pick`, `models/test`, `models/remove` | Assign a model to a slot (tested first), test one, remove from the pool (`ai.modelInUse`) |
| `POST models/effort` | *(v1.6)* Set the thinking strength of a slot (section 5.10) |
| `POST enable` | `{"enabled", "default"}`; the default model is required while the slot is empty and tested |
| `POST feature-switches` | Any of `chat`, `hint`, `explain`, `summary`, `assess`, `generate`, `import`; everyone, administrators included (v1.9). Each key changes alone |
| `GET/POST limits` | The 38 limits (5.2, 5.7) |
| `GET usage` | Also `byConnection`, `shared` (rows, hits) and `budget` |
| `POST clear` | Also the scope `shared` |
| `GET chat?user=&id=&at=` | A user's chat, read-only; `at` views another version without changing the branch |

Every test route answers within 90 seconds; models still running are reported as `ai.up.timeout` and nothing is saved.

### 5.9 External location lookup *(v1.4)*

An optional replacement for Cloudflare's location headers (section 3.5 of [deployment.md](deployment.md), section 14.2 of [usage.md](usage.md)). The provider settings and the sealed key live in ai-service (AI database, `geo_settings`); the source (`cloudflare`, the default, or `api`) lives in the backend (`system_settings` `geo.source`, see `POST /api/users/geo-source`). All routes are Admin-only, JSON in camelCase; a body with an unknown key is 400 `ai.badRequest`. The calls never count towards `admin/limits`, the AI usage or the quotas, and work with AI+ off and no AI connection.

**Draft** (the body of `test` and `save`; all eight `mapping` keys are required strings, `""` = not used):

```
{
  "preset": "ipinfo",                      // ipinfo | ipapi | ipapico | ipwhois | ipsb | custom (display only)
  "urlTemplate": "https://ipinfo.io/{ip}/json?token={key}",
  "keyHeaderName": "",                     // "" = the key is not sent in a header
  "keyHeaderValue": "",                    // must contain {key} when the name is set
  "key": "…",                              // absent = keep the saved key, null = no key, string = this key
  "mapping": {"country": "", "countryCode": "country", "region": "region", "city": "city",
              "okPath": "", "okValue": "", "errorPath": "error", "messagePath": "error.message"}
}
```

**`GET /api/ai/admin/geo`**:

```
{"settings": {
   "preset": "ipinfo", "urlTemplate": "…", "keyHeaderName": "", "keyHeaderValue": "",
   "key": {"set": true, "hint": "…cdef", "unreadable": false},   // never the key itself
   "mapping": { /* the 8 strings */ },
   "host": "ipinfo.io", "insecureHttp": false, "testedAt": 1763200000, "updatedAt": 1763200000
 } | null,
 "testIp": "8.8.8.8", "perMinute": 30, "timeoutMs": 3000}
```

The key is never returned: `hint` is `…` and the last four characters, only for a key of 12 or more characters, else `""`; `unreadable` is true when the saved key cannot be decrypted. A row exists only after a passing save, so saved means tested.

- **`POST /api/ai/admin/geo/test`** (draft) looks up the fixed public example address `8.8.8.8` through the draft and saves nothing. 200 `{"ok": true, "testIp", "place": {"country", "countryCode", "region", "city"}, "ms"}` or `{"ok": false, "testIp", "failure": {"code", "status", "message"}, "ms"}`: `status` for `httpStatus` and *(v3.8)* for a `rateLimited` that the provider itself answered (429; `null` when Xexam's own cap was reached), `message` only for `providerFail` (provider text without control characters, at most 120 characters, the key text replaced by `***`). One test at a time (409 `ai.geo.busy`). *(v3.8)* `test` and `save` have a cap of their own, 5 a minute together, and no longer count towards the 30 lookups (`perMinute`). Event `ai.geo.test`.
- **`POST /api/ai/admin/geo/save`** (draft) runs the same test first and stores the settings only when it passes (`tested_at` = now; key `absent` = kept, `null` = removed, string = sealed): `{"ok": true, "settings", "place", "ms"}`; on failure nothing is stored: `{"ok": false, "failure", "ms"}`. Event `ai.geo.save`.
- **`POST /api/ai/admin/geo/enable`** `{}` sets the source to `api` over the internal link: `{"source": "api"}`. 409 `ai.geo.testFirst` (nothing saved), 409 `ai.geo.keyProblem` (saved key unreadable), 503 `ai.geo.linkDown`. Event `ai.geo.enable`.
- **`POST /api/ai/admin/geo/delete`** `{}` first sets the source back to `cloudflare` (503 `ai.geo.linkDown`: nothing is deleted), then deletes the settings and the key: `{"settings": null, "source": "cloudflare"}`. Event `ai.geo.delete`.

Failure `code`s (also in the internal result route): `timeout`, `unreachable`, `redirect`, `httpStatus`, `notJson`, `tooLarge`, `providerFail`, `noFields`, `keyProblem`, `rateLimited`, `notConfigured`, `refused`. Errors of a draft (400, with `field`): `ai.geo.badUrl` (`urlTemplate`), `ai.geo.badHeader` (`keyHeaderName` / `keyHeaderValue`), `ai.geo.badKey` (`key`), `ai.geo.keyRequired` (`key`, when `{key}` is in the URL path or the header value and no key exists), `ai.geo.badMapping` (`mapping.<name>`).

**Rules of a draft.** `urlTemplate`: 1 to 500 characters, no whitespace, starts with `http://` or `https://`, contains `{ip}`, no other placeholder than `{ip}` and `{key}`, none in the scheme or host, no `@` in the host, no `#`. `keyHeaderName`: `""` or 1 to 64 of `A-Z a-z 0-9 -`, not a reserved header (`host`, `cookie`, `content-length`, …); `keyHeaderValue` must contain `{key}` when the name is set. `key`: 1 to 400 visible ASCII characters without a space. `mapping.*`: `""` or a dot path of up to 8 segments of `A-Z a-z 0-9 _ -`; at least one of `country`, `countryCode`, `region`, `city`; `okValue` is required when `okPath` is set.

**The request.** `{ip}` becomes the address (an IPv6 address without brackets), `{key}` the percent-encoded key; without a key a query parameter whose value is exactly `{key}` is left out. With a header name and a key the header `<name>: <value with {key}>` is added (and no header without a key). The call is a GET with `Accept: application/json`, a 3-second total timeout, no redirect (a 3xx is `redirect`), a body of at most 64 KiB (`tooLarge`) that must be a JSON object (`notJson`). An `errorPath` with a true value, or an `okPath` whose value differs from `okValue`, is `providerFail`; no country, region or city found is `noFields`. A non-2xx answer is `httpStatus`, *(v3.8)* except HTTP 429, which is `rateLimited`: the provider is then not asked for 5 minutes, and lookups in that time answer `rateLimited` without a request or a log line. Saving the settings ends the pause; **Test** and **Save** ask the provider all the same.

**Never sent**: `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, multicast and `240/4` for IPv4 (and `::ffff:` forms of them), and for IPv6 everything outside `2000::/3` plus `2001::/23`, `2001:db8::/32`, `2002::/16` and `3fff::/20` (code `refused`).


### 5.10 Thinking strength, structured answers and places in log rows *(v1.6)*

**`POST /api/ai/admin/models/effort`** (Admin) `{"slot": "default" | "chat" | "hint" | "explain" | "summary" | "assess" | "generate" | "import", "level": "…" | null}`; nothing else is accepted (400 `ai.badRequest`; the body of v1.6 to v2.0 with `effort: {"family", "level"}` is refused too). `null` is **Default**: no parameter is sent. The family is a property of the connection *(v2.1)*: `effortFamily`, one of `anthropic`, `openai`, `google`, `responses`, set with `connections/save`. `level` must be one of the levels of the family of the connection the slot uses (case-sensitive, as sent):

| `family` | Request parameter | `level` |
|---|---|---|
| `anthropic` | `output_config.effort` | `low`, `medium`, `high`, `xhigh`, `max` |
| `openai` | `reasoning_effort` | `low`, `medium`, `high`, `xhigh`, `max` |
| `google` | `extra_body.google.thinking_config.thinking_level` | `MINIMAL`, `LOW`, `MEDIUM`, `HIGH`, `XHIGH` |
| `responses` | `reasoning.effort` (nested: `"reasoning": {"effort": …}`) | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |

The family only decides the parameter put into the request body; it is not checked against the connection's format. A slot that follows the default model uses the default model with its own strength. A slot without any connection, or a level of another family: 400 `ai.badRequest`. Answer: `{"settings": Settings}`. Activity event `ai.settings.effort` (object: the slot; detail `{"family": "<family>" | "default", "level": "<level>" | null}`).

`GET /api/ai/admin/settings` carries `slots.<slot>.effort` (`null` or `{"family", "level"}`), `effortEffective` and `effortFamily` (5.11) next to `modelId` and `using`, and a top-level `effortLevels` (`{"anthropic": [...], "openai": [...], "google": [...], "responses": [...]}`, the lists of the table above, for the page to draw).

**When a provider refuses it.** A request that carries the parameter and is answered with HTTP 400 or 422 is sent once more without it; the connection is remembered as not supporting it (in memory, until ai-service restarts or an effort is changed), and the answer is used as if **Default** were chosen. No error reaches the user.

**Structured answers.** Questions-shaped answers (generation and import) ask for structured output: Anthropic connections send `output_config.format` with a JSON schema, OpenAI-compatible ones `response_format` of type `json_schema` with `strict: true`, Responses ones `text.format` (`{"type":"json_schema","name":"answer","strict":true,"schema":...}`). A provider that refuses it gets the plain request instead, remembered per connection in memory. The schema asks for one `answer` field per question, the letters of the correct options; ai-service sets the option flags from it. The older form (a boolean `correct` on every option) is still read, and an option without `correct` counts as false when another option is true. The token budget of a plan call is `min(22 000, 6 200 + 90 × questions)` (20 questions: 8 000) and that of the global plan 8 000. *(v2.4)* On OpenAI-compatible connections these calls send `"stream": false` and read the whole answer at once. When such a call times out or gets HTTP 504 / 524, the background jobs of that connection and model stream again for 6 hours (*v3.8*; until ai-service restarted before; memory only), then the whole answer is tried again. AI Chat and the study asks always stream. A letter reference to an option ("Option B", "选项B", "C项", "AとB") is rewritten to the quoted option text of the same language instead of rejecting the question; ordinary words such as "A项目" stay, *(v3.8)* and so do names that begin with a letter (C++, B-tree) and the letters a question itself uses for people or things ("Technician A"). Option labels such as `A.` or `(B)` are dropped only when every option starts with its own letter in order. In an import of questions only the explanation of a question whose four options the AI makes is repaired; a question that keeps the file's options is not touched.

**Place in log rows.** In Cloudflare mode the events of `POST /internal/ai/activity` may carry optional `country`, `region` and `city` (the place from the request's `X-Geo-*` headers, which Nginx now passes to ai-service from trusted proxies only). The backend cleans them like the headers (a country is two letters, not `XX` or `T1`; region and city lose control characters and are cut at 64 characters; a non-string value is 400) and stores them with the address only while the sign-in info eye is open. In API mode they are ignored and the cached lookup of the address is used.

### 5.11 Connection switch, per-feature switches, safety groups and pacing *(v1.9)*

- **`POST /api/ai/admin/connections/enabled`** (Admin). Body exactly `{"id": <positive integer>, "enabled": <boolean>}`; a missing or wrong-typed key or any extra key is 400 `ai.badRequest`, an unknown id is 404 `ai.notFound`. Answer 200 `{"settings": Settings}`, also when nothing changed. Off keeps every setting, key and pool model of the connection but leaves it out of every picker and of routing. It does not bump the connection's `rev`, does not cancel running calls and wakes the heartbeat. Activity event `ai.settings.connectionOn` or `ai.settings.connectionOff` (object: the connection name; detail `{"provider", "host"}`). `connections/test` still works on an off connection.
- **`enabled`** is a boolean on every entry of `connections[]` in the Settings object and on every connection of `GET /api/ai/admin/models`. An off connection is listed there as `{"id", "name", "provider", "status", "enabled": false, "listed": false, "error": null, "models": []}` with no call to the provider and no cache read.
- **`ai.connectionOff` (409)** replaces any fallback: a pick on an off connection (`models/pick`, `admin/enable` with a default pick, `chat/model`) is refused with it; a send, regenerate, edit or retry whose stored or given pick sits on an off connection, and a study, summary, generation or import call whose slot (or the default it follows) sits on one, fail with it. The stored choice is kept (`chats.pick_conn` is unchanged).
- **Slots**: `slots` in the Settings object has seven keys, in this order: `default`, `chat`, `hint`, `explain`, `summary`, `generate`, `import` (`study` is gone and is a 400 in `models/pick` and `models/effort`). *(v2.6)* Eight: `assess` after `summary` (the AI study assessment; on the upgrade it copies the model and the strength of `summary`); `models/pick` and `models/effort` accept it. `explain` also serves result and record analysis. `effortLevels` has four keys: `anthropic`, `openai`, `google`, `responses`.
- **Thinking strength (v2.2)**: `POST /api/ai/admin/models/effort` takes `{slot, level}`; `level: null` is **Default** and sends no strength parameter (before v2.2 it meant the model's default level). In the settings answer `slots.<slot>.effortEffective` is `null` when nothing is sent, and the new `slots.<slot>.effortFamily` is the family of the connection the slot targets (also when that connection is switched off). The chat `effort` field accepts a level, the literal `"default"` (send nothing, for every family) or `null` (clear: follow the Chat row of AI settings); `pickEffort` may be `"default"`.
- **Feature switches**: `POST feature-switches` keeps its body (any subset of the six keys; seven with `assess` since v2.6) but each key now moves alone, and a switched-off feature is off for **everyone, administrators included**: running calls of it are cancelled for everyone and a new request answers 403 `ai.featureOff`. `GET /api/ai/status` `features` for an administrator reflects the global switches (the per-user bits still never apply to administrators; the per-user bits still pair `hint` and `explain`).
- **Limits**: `admin/limits` got `paceOn` (0 or 1, default 1), `paceRpm` (1 to 10 000, default 13) and `paceTpm` (1 000 to 100 000 000, default 230 000); out of range is 400 `ai.limitRange` with `field`. Changing `genUnlimited` or `importUnlimited` never touches them. Values are used exactly as entered (no margin; before v2.1 about 90 % was used): calls are spread evenly (60 / rpm seconds, 4.6 s for 13) over a sliding 60 seconds, the tokens of each call are estimated before it is sent, and the parallel width shrinks to fit. It paces AI generation and AI import only; they wait and never fail. Chat, hint, analysis, summary and (v2.6) the study assessment are not paced. *(v3.8)* An answered call for which the provider reports no token figures keeps its estimate in the window.
- **Usage by feature** *(v2.6)*: `byPurpose` of `admin/usage` has eight rows, `chat`, `hint`, `explain`, `summary`, `assess`, `generate`, `import`, `other`. An assessment call is stored with the purpose `summary` and the mark `usage.assess = 1` and reported as `assess`; the assessment calls of v2.5 have no mark and stay under `summary`.
- **429 from the provider**: a rate-limit answer waits the delay the provider names and retries (up to 10 times per call, not counted as an error, always on, also with `paceOn` 0). A daily quota ends the job: *(v3.8)* a generation with at least half of its questions is saved and has `stop` `ai.gen.providerDaily` (5.7); otherwise the job fails with the error `ai.gen.providerDaily` (not charged), shown as **The AI provider's daily quota is used up, so the job stopped. Try again tomorrow or ask an administrator to change the model.**
- **Job `waiting`**: every job object (`/api/ai/gen/job`, `/api/ai/admin/gen`, the import answers) has `"waiting": bool`, true only while the job is queued or running and waiting for provider quota. The page shows **Waiting for the provider's quota…** after 8 seconds.
- **New texts** (`error`, Chinese; the page shows its own wording per language): `ai.connectionOff` 这个功能使用的 AI 连接未启用，请联系管理员。 `ai.gen.providerDaily` AI 服务商今天的额度已用完，任务已停止。请明天再试，或请管理员更换模型。

## 6. Internal routes (`/internal/*`, v0.8)

These routes are the link between the backend and ai-service. They are **not reachable through Nginx** (there is no location for `/internal/`, so a request from outside gets 404) and are documented here only to explain the design. The backend answers them before the Host guard and without the session layer.

| Method | Path | Caller | Authentication |
|---|---|---|---|
| GET | `/internal/ai/auth` | Nginx `auth_request` (and the vite dev / preview server) | the browser's session cookie |
| POST | `/internal/ai/introspect` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/users` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/log` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/heartbeat` | ai-service *(round 2)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/question` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/record` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/record-info` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/assess` | ai-service *(v2.5)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/activity` | ai-service *(v1.3)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/corpus` | ai-service *(v1.3)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/source` | nobody any more *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/seeds` | nobody any more *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/create` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/lookup` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/import/check` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/next` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/result` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/source` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/push/next` | ai-service *(v3.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/push/result` | ai-service *(v3.1)* | `X-Xexam-Internal-Token` |

Anything else under `/internal/`, a wrong method, or a token route with a missing or wrong token (or while no token is loaded) answers 404 `text/plain` `not found`, exactly like an unknown path, so the routes are not revealed; refused tokens are logged at most about once a minute. The token routes need `Content-Type: application/json` and a JSON object; their answers are the backend's usual JSON. Largest body: `gen/create` 10 MiB, `activity` about 745 KiB, `log` about 590 KiB, every other route 64 KiB.

- **`GET /internal/ai/auth`** reads Host, Origin and method only from `X-Original-Host`, `X-Original-Origin` and `X-Original-Method` (set by Nginx), and the session from exactly one plain `xexam_session` cookie. It never refreshes the session. Answers: 204 with `X-Xexam-Identity` and `Cache-Control: no-store` (allowed); 401 `{"error": "请先登录。", "code": "auth.signin"}` with `X-Xexam-Deny: signin`; 403 with `X-Xexam-Deny: password` (`auth.password`), *(v2.6)* `name` (`auth.name`, `请先设置用户名。`, for a session that only lacks a username) or `guard` (`auth.guard`, the guard's own message); Nginx answers each with its own JSON body (`map $ai_deny $ai_forbidden_body`); 503 without a body when the AI link is off; 500 when the database fails.
- **The identity statement** in `X-Xexam-Identity`: `base64url(payload) + "." + base64url(HMAC-SHA-256(internal token, "xexam-identity-v1." + base64url(payload)))`, without padding. The payload is compact JSON in this order: `{"v":1,"id":<users.id>,"stamp":"<users.uid>","username":"…","role":"admin"|"user","aiAllowed":<bool>,"sid":"<the session's token hash, 64 hex>","exp":<now + 60>}`. ai-service checks the signature, `now ≤ exp ≤ now + 120` and every field (unknown fields refused); it never logs the statement. *(v3.8)* `POST /api/ai/import/upload` accepts a statement up to 900 seconds after its `exp`, because Nginx asks for it when the upload starts and passes the request on after the last byte; the route therefore asks the backend for the live session (`import/check`) before it reads the file. A correctly signed statement that is refused for its time means that the clocks of the two machines disagree: 503 `ai.backendDown`, and at most once a minute the log line `refused an identity statement because of its time (off by <n> s): the clocks of the backend and ai-service machines must agree`.
- **`POST /internal/ai/introspect`** `{"sid": "<64 hex>", "id": <user id>}` → `{"ok": true, "user": {"id", "stamp", "username", "role", "aiAllowed"}}`, or `{"ok": false}` when the session is gone, belongs to another user, must change its password or *(v2.6)* has no username yet. Used every 2 seconds while an answer is written. A `sid` that is not 64 lower-case hex digits: 400.
- **`POST /internal/ai/users`** `{"ids": [<id>, …], "holders": <bool>}` (both optional; at most 10 000 ids; ai-service sends at most 3000 per call) → `{"users": [{"id", "stamp", "username", "role", "disabled", "ai", "aiAllowed"}]}`: every requested user that exists, plus, with `holders: true`, every administrator and every user with AI+; unique, ordered by id. A missing id means the user was deleted.
- **`POST /internal/ai/log`** `{"lines": [{"level": "INFO" | "WARN" | "ERROR", "message": "…"}]}` → `{"ok": true}`: at most 50 lines; a message over 2000 characters is cut (ending with `…`), control characters are removed; each line goes into the System log with the target `xexam_ai_service` and the prefix `AI: `. One invalid line (another level, a missing message, more than 50 lines) refuses the whole batch with 400. The body may be up to about 590 KiB (a full batch even with escaped characters).
- **`POST /internal/ai/heartbeat`** *(v0.8, round 2)* `{"version": "0.9", "enabled": <bool>, "suspended": [<id>, …], "stopping": <bool>}` → `{"ok": true}`. ai-service's report of its own state; it is how the backend knows whether AI+ is available, and the only way it learns of ai-service at all (the backend never calls ai-service). All four keys are required and no other key is allowed. `version` is a version string (`0-9 A-Z a-z . + -`, at most 20 characters), `enabled` is the AI+ feature switch as ai-service uses it (on, tested with the current settings, keys readable), `suspended` lists at most 3000 ids of users who are paused (positive integers, duplicates ignored), `stopping` is `true` only in the last report ai-service sends while it shuts down. Anything else is 400 and the stored report stays as it was. A good report replaces the last one. It follows the rules of the other token routes (token, `Content-Type: application/json`, at most 64 KiB, 404 for a wrong token, method or path), and neither accepted nor invalid reports write a log line.
  - **When ai-service reports**: when it starts (once the token is readable), at once after an administrator enables or disables the AI+ feature, changes settings that switch it off, runs a test that switches it off, pauses or resumes a user (the answer of that request waits for the report), every 25 seconds, 5 seconds after a failed report, *(v3.8)* at once when the connection to the backend breaks (so it is known again within about 5 seconds of a restart), and once with `stopping: true` when it shuts down (limited to 2 seconds). Reports are sent one at a time, so an old state can never overtake a new one. ai-service's own log shows the link: `AI link: connected to the main service` is written **once** per connection (at the first accepted report, and again only after a loss), and `AI link: lost the main service` once when a connection that was up fails; further failures and successes in between write nothing. Both lines are in the System log with the prefix `AI: `.
  - **What the backend does with it**: it keeps only the last report, in memory. ai-service counts as **connected** while that report is younger than 60 seconds and is not a stopping report; **AI+ is available** while it is connected and `enabled`. The backend shows this in `aiAvailable` and `aiService` (`GET /api/auth/state`), uses `suspended` for `aiSuspended` (`GET /api/users`) and refuses the AI+ switches of users while AI+ is not available (`ai.serviceOff`). After a backend restart there is no report until the next one arrives (usually within 5 seconds, at most 25). Seen from outside, `/internal/ai/heartbeat` is 404 (and `/api/internal/ai/heartbeat` is 404 for a signed-in user, 401 before signing in).
- **The three data routes** *(v0.9)* `question`, `record` and `record-info` let ai-service read one question or one record for the study routes (5.5). It never opens the main database and never sees a question the user could not see. They follow the rules of the other token routes (token, `Content-Type: application/json`, a JSON object of at most 64 KiB, 404 `not found` for a wrong token, method or path) and read only: nothing is written and nothing is logged. A body is checked key by key: an unknown or missing key, a wrong type or an out-of-range value is 400 `请求的格式不对。`. Every other answer is **HTTP 200**, also a refusal, because ai-service reads a 404 from `/internal/` as "the token was refused". Keys are camelCase.
  - **Session binding**: `sid` (64 lower-case hex digits) must be a live session of the user `id` that is not waiting for a password change (*v2.6*: nor for a username), else `{"ok": false, "reason": "session"}`. The session is not refreshed. A user without the AI+ feature (administrators always have it) gets `{"ok": false, "reason": "notAllowed"}` from `question` and `record`; `record-info` only names the caller's own record and never answers `notAllowed`, so the saved answers stay readable when AI is off. A question that does not exist, a question of a bank the user may not see, a record that is not the user's, a record of another kind or without that question: one answer for all of them, `{"ok": false, "reason": "notFound"}`.
  - **`POST /internal/ai/question`** `{"sid", "id", "questionId": "<^[0-9A-Za-z_-]{1,64}$>", "qlang": "en"|"zh"|"ja", "elang": "en"|"zh"|"ja", "record"?: {"id": <n>, "kind": "practice"|"exam"} | null}` → `{"ok": true, "uiLang": "en"|"zh"|"ja", "question": StudyQuestion, "solution": Solution, "item": {"seq": n, "answer": [str|n|null] | null, "correct": bool} | null, "record": {"id", "at", "kind", "key": str|null, "startedAt": n|null} | null}`. `item` and `record` are filled only when `record` was sent (the lowest `seq` when the question is in the record twice; `answer` is `null` when it was left unanswered; an entry that does not fit the question as it is now is `null`). `uiLang` is the user's Settings language. A deactivated question is found too (`active: false`).
  - **`POST /internal/ai/record`** `{"sid", "id", "recordId", "max": 1..70, "elang"}` → `{"ok": true, "uiLang", "record": {"id", "at", "kind", "mode", "total", "correct", "answered": n|null, "detail": bool, "key": str|null, "startedAt": n|null}, "wrong": n, "usable": n, "items": [{"seq": n, "answer": [str|n|null], "question": StudyQuestion, "solution": Solution}], "budgetCut": bool}`. `wrong` counts the items answered wrong; `usable` those of them whose question still exists and is visible; `items` holds at most `max` of the usable ones, chosen at random without repeats and returned in `seq` order, with shorter caps than the single-question route and together at most 120 000 characters of text (`budgetCut` says whether that cut anything). A record without detail gives `detail: false`, `wrong: 0`, `usable: 0` and no items.
  - **`POST /internal/ai/record-info`** `{"sid", "id", "recordId"}` → `{"ok": true, "uiLang", "record": {"id", "at", "kind", "key": str|null, "startedAt": n|null}}`, or `reason` `session` / `notFound`.
  - **`POST /internal/ai/assess`** *(v2.5)* `{"sid", "id"}` and nothing else → {"ok": true, "uiLang", "today": "YYYY-MM-DD", "latestAt": "YYYY-MM-DD HH:MM", "basis": {"days": 30, "records", "practice", "exams", "answered", "correct", "unanswered", "activeDays", "daysSinceLast", "longestGapDays", "avgSecPerItem", "medianMinutes", "examAvgPercent": n|null, "timedExams", "timeUps", "weekdays": [7 counts, Mon..Sun], "dayparts": [4 counts: 0-5, 6-11, 12-17, 18-23 h], "weeks": [4 x {"answered", "correct"}, oldest first], "modes": {"<mode>": n}, "allTime": {"records", "seen", "answers", "correct", "notebookOpen", "mastered"}}}. A projection of the caller's own study records of the last 30 days (`attempts.at` from midnight 29 days ago); `unanswered` follows the not-answered rule (`answer` null and wrong); `allTime` counts saved records (at most 500) and, from the per-question statistics, the questions seen, answers, correct answers, notebook questions (`wrong > 0` with a streak below 2; *(v3.8)* only active questions of banks the user can see, like the notebook itself) and mastered ones (streak 2 or more). With fewer than 3 saved records the answer is `{"ok": false, "reason": "few"}`; the session refusals are as above. **Sent**: counts and averages only. **Never read or sent**: the per-record sheet lists, banks, question ids or texts, user names.
  - `StudyQuestion` is `{"id": str, "kind": "single"|"multi"|"hotspot", "lang": "en"|"zh"|"ja", "stem": str, "options": [{"key": "A".."H", "text": str}], "items": [{"text": str, "choices": [str]}], "active": bool, "cut": bool}` (`options` for single and multiple choice, `items` for hotspot questions; `lang` is the language the text is really in, which is the base language when the question has no translation into `qlang`; `cut` says a text or a count was cut to the caps). It never holds the answer key or the explanation. *(v3.7)* A question with pictures ends its `stem` with one line that says how many it has, that they are not attached, and what their alt texts say; a picture of the explanation is never mentioned. `Solution` is `{"answer": [str] | [n], "explanation": str, "mnemonic": str, "note": str, "explainLang": "en"|"zh"|"ja"|"", "keyTexts": [str]}`: the answer key (letters, or one chosen index per hotspot item), the explanation in the preferred language when it has text, else in another language it has (`explainLang` names it, `""` for a question without per-language explanations), and `keyTexts` the text of the correct option(s) in every language the question has. On the record route `mnemonic` and `note` are `""` and `keyTexts` is `[]`. Every text is cut to a cap that includes the final `…`.

### v1.3 internal routes *(v1.3)*

- `POST /internal/ai/activity`: the AI service sends up to 50 events of its administrator actions (`action` starts with `ai.`, a 32-hex `id` that makes delivery idempotent, `userId`, `object`, a small `detail`, `result`). The backend validates and cleans them, stores the address only while the sign-in info eye is open (dropped while it is closed), and never sets a location for them.
- `POST /internal/ai/gen/corpus`: the read-only source of a generation, paged (`after`, `limit` up to 200, about 4 MB per page, at most 20 000 questions): every active question of the checked scope (or all wrong ones) in source order with stem, options, `answer` (zero-based positions) and explanation in `en`, `zh` and `ja` (an absent language is an absent key). *(v3.8)* A question that itself has pictures (not only its explanation) also has `pictures`: `{"n": <int>, "alt"?: "<their alt texts, at most 200 characters>"}`; the pictures of one language are counted, English first.
- `/internal/ai/introspect` applies the same session rule as the public routes. `/internal/ai/gen/source` and `/gen/seeds` are unused since v1.3.

### v1.4 internal routes *(v1.4)*

The external location lookup uses three more token routes, so that the backend never calls ai-service and the backend container keeps no internet access: ai-service **pulls** the work.

- `POST /internal/ai/geo/next` `{"waitMs": 0..20000}` → `{"lookups": [{"id": "<16 lower-case hex>", "ip": "<address>"}]}` (0 to 10 items). A long poll: it answers at once when a job can be handed out, otherwise after `waitMs` or when a job arrives. It hands out nothing while the source is `cloudflare` or the eye is closed, at most 30 jobs per minute, never a reserved address. A handed-out job is forgotten after 60 seconds without a result, a waiting one after 120.
- `POST /internal/ai/geo/result` `{"results": [R, …]}` (1 to 10) → `{"ok": true}`, with `R` = `{"id", "ok": true, "place": {"country", "countryCode", "region", "city"}}` or `{"id", "ok": false, "code": "<failure code>"}`. An unknown or expired id is ignored; a bad shape or an unknown code is 400 for the whole batch. The backend cleans the place (control characters removed, 64 characters), caches it for 24 hours (a failure 15 minutes; `rateLimited` and `notConfigured` are not cached) and, only while the source is `api` and the eye is open, writes it to every record of that address that still has no place: the last sign-in and last activity of users, the devices and *(v3.8)* the activity rows of any age. A place is never overwritten. A result that arrives after **Clear records** or after the eye closed changes nothing.
- `POST /internal/ai/geo/source` `{"source": "api" | "cloudflare"}` sets the source, `{}` reads it → `{"source": …}`. Used by `enable` and `delete` of section 5.9.

Like every token route they answer 404 without the token, and the 24-hour memory, the queue and the per-minute cap of hand-outs are the backend's; ai-service applies the reserved-address filter again and keeps no memory; its own cap (*v3.8*: 40 a minute, 30 before) is only a safety net.

### v3.1 internal routes *(v3.1)*

Web push is delivered by ai-service, which **pulls** the work like the location lookup, so the backend still never calls ai-service and keeps no internet access. The backend queues the messages, renders their text, encrypts them (RFC 8291, `aes128gcm`) and signs the authorization header (RFC 8292, VAPID); ai-service only forwards ready bytes and never sees the subscription keys, the VAPID private key or the plain text. Both routes follow the rules of the other token routes (token, `Content-Type: application/json`, a JSON object of at most 64 KiB, 404 `not found` for a wrong token, unknown keys → 400).

- **`POST /internal/ai/push/next`** `{"waitMs": 0..20000}` → `{"jobs": [Job]}` (0 to 20 jobs). A long poll: it answers at once when jobs are due, otherwise when one becomes due, the wait ends, or the server stops. Every call records that a courier is present (`courier` in `GET /api/push/config`, for 60 seconds). A `Job` is `{"id": 4711, "tries": 1, "endpoint": "https://fcm.googleapis.com/fcm/send/…", "ttl": 21600, "urgency": "normal", "topic": "remind", "authorization": "vapid t=<jwt>, k=<public key>", "body": "<base64url, no padding>"}`: `ttl` in seconds, `topic` is `null` when none, `body` is the encrypted record (at most 4096 bytes). A handed-out job is leased for 120 seconds; one that is not answered is handed out again.
- **`POST /internal/ai/push/result`** `{"results": [{"id": 4711, "tries": 1, "outcome": "sent", "status": 201, "retryAfter": null}]}` (1 to 20) → `{"ok": true}`. `outcome` is `sent`, `gone` (the push service says the subscription no longer exists: 404 or 410; the subscription is deleted), `auth` (401 or 403: the subscription is deleted when its key id is not the current one, else it counts as a failure), `retry` (5xx, 429, or no complete answer after connecting, `status` 0: tried again with a back-off or the given `retryAfter`, up to 5 tries), `deferred` (not sent: the same push service was rate limiting or did not answer in this batch, `status` `null`, or *(v3.8)* no connection to it came about, `status` 0; tried again later without counting a try, until the message runs out) or `rejected` (the message itself was refused: failed). `status` is the push service's HTTP status (0 = network error) or `null`, `retryAfter` 1 to 3600 seconds or `null`. A result is accepted only for a job that is still leased with the same `tries`; late and duplicate results are ignored, so *(v3.8)* ai-service posts results that were not taken again after 2, 5 and 10 seconds.
- **Unchanged**: `POST /internal/ai/heartbeat` keeps its four keys. A v3.1 ai-service does not add a fifth, because a v3.0 backend refuses any other body and AI+ would stop working; so the backend learns that the courier is there from its polls, not from the heartbeat.
- **Old and new together**: an ai-service of v3.0 never polls, so nothing is delivered and the queued messages expire; a v3.1 ai-service talking to a v3.0 backend gets 404 from `push/next` and pauses for 60 seconds before it tries again.
- **Allow-list**: ai-service posts only to the push services named in `POST /api/push/subscribe` (the same rules, checked again), refuses addresses that resolve to private networks, and never logs an endpoint, a header or a body (section 11 of [security.md](security.md)).

## 7. Differences from the old version

The table below lists where the new Rust backend **intentionally differs** from the old Python v0.2. Every item is registered in `tests/baseline/golden/allowed_differences_rust.json` and `allowed_probe_differences_rust.json`; a difference that is not registered makes the tests fail.

| Difference | Old version | New version | Reason |
|---|---|---|---|
| Unsupported methods (PUT / DELETE / OPTIONS…) | 501 + the standard library's HTML page | 405 + `Allow: GET, HEAD, POST` | Standard behavior |
| Static files | Served by the backend itself | Not served by the backend (404); served by Nginx | Frontend and backend are separated |
| Malformed `Content-Length` (non-numeric, negative, duplicated) | Treated as 0, or 413 | 400, connection closed | The HTTP layer rejects it before it reaches the handler; browsers and Nginx never send such a request |
| `Content-Type: Application/JSON` (different case) | 415 | Accepted | MIME types are case-insensitive |
| `Content-Type: text/plain;application/json` | Accepted | 415 | It must really be `application/json` (the Python v0.2 was changed too) |
| Chunked upload | Treated as an empty file (400) | Counted as a stream; over the limit (80 MiB since v3.7) returns 413 | `Content-Length` is not trusted |
| DOCTYPE / entity declarations | Scanned only the ASCII bytes of lowercase `.xml` / `.rels`; UTF-16, `.dat` and `.XML` could get around it and be expanded | Rejected for any extension and any encoding, and the XML parsing layer also rejects any DOCTYPE | Security hardening |
| Duplicate ZIP entry names | The last one is used | Rejected (corrupted) | So that the check and the read cannot see different content |
| Number of ZIP entries | Unlimited | At most 10,000 | Resource limit |
| Number of XML nodes / depth | Unlimited | 1 million (100 × 10,000) / 64 levels | Resource limit |
| Library exception text in error messages | Contained the original Python / expat text | Fixed Chinese text, the prefix unchanged | Does not leak internal details |
| `Server` response header | `Xexam/<version> Python/<version>` | None | Does not leak the version |
| `//api/info` (double slash) | Collapsed by the standard library into a 200 | 404 | The frontend never sends such a path |
| Oversized request headers (70,000 bytes) | 431 | Rejected by Nginx first | Nginx's header buffer limit |
| `seconds` is a string | `int()` accepts any Unicode digits (full-width `７７`, Arabic-Indic digits), and an overlong digit string hits a separate 4300-digit limit | Only ASCII digits are recognized; anything else is treated as 0 | The page only ever sends numbers; neither affects the meaning of the study records |
| Run directly without `--data` / `XEXAM_DATA` | The data directory is `data` under the program directory | The data directory is `data` under the **current working directory** | Affects only local runs without Docker; please specify `--data` explicitly |
| Subcommand placed after the options (`--data /d import x.xlsx`) | Not applicable (the old version used `--import`) | The subcommand must be the first argument, otherwise it is treated as `serve` (the old form `--import x.xlsx` still works) | Simpler argument parsing |

Since v0.6 the golden tests run signed in as the default administrator (the test helpers start the session), so they still compare the same requests and responses as before sign-in existed. Since v0.7 they also run with a test-only setting that lets the API stage the old version's three-column imports (`OldLayouts::AllowForTests`, a field of the API state that only test code sets; no environment variable, flag or setting can turn it on, and production always refuses those layouts). Since v0.7.5 the captures of `GET /api/info` are compared without `bankCount`, the one key the new answer leaves out.

### Changes in v0.5 (relative to v0.4)

Everything an older client sends keeps working, with the same answers, except:

| Change | v0.4 | v0.5 |
|---|---|---|
| Questions in `GET /api/bank` (and in `bank` of the confirm / delete responses) | … `"row": 3}` | … `"row": 3, "bank": 1}` |
| Exam records kept in the database | 60 | 500 (`/api/progress` still returns 60) |
| Database schema | v1 | v2, migrated automatically at the first start (see [database.md](database.md)) |

### Changes in v0.6 (relative to v0.5)

| Change | v0.5 | v0.6 |
|---|---|---|
| Every route except `GET /api/info`, `GET /api/auth/state` and `POST /api/auth/login` | Open to anyone past the Host / Origin guard | Needs a signed-in session (401 otherwise); see section 3 |
| Study records, statistics, settings | One shared set | One set per user |
| Bank management, `POST /api/shutdown` | Anyone | Administrators only |
| New routes | | `/api/auth/*` and `/api/users*` |
| Database schema | v2 | v3 (users and sessions) |

### Changes in v0.7 (relative to v0.6)

| Change | v0.6 | v0.7 |
|---|---|---|
| Upload, confirm, cancel, import history, bank delete | Administrators only | **Bank manager** routes: administrators, and users with the permission (who manage only their own banks) |
| What a plain user sees | Every bank | Every bank, or the banks an administrator chose (plus their own as a bank manager); applied on every route (section 3) |
| Pending uploads | One for the whole server | One per uploader, sharing a memory budget of 128 MiB |
| `GET /api/auth/state` | `user` without `canManageBanks`; `defaultAdmin` a boolean; `library` readable counters | `user.canManageBanks`; `defaultAdmin` a username or `null`; `library` an opaque 32-hex digest |
| `GET /api/users` | | `banks`, `newBanks`, `canManageBanks`, `ownedBanks`; `lock` gains `knownBrowser`, `otherUntil`, `otherRetryAfter` |
| `POST /api/users/create`, `POST /api/users/update` | | `banks` (`"all"` or a list of ids), `newBanks`, `canManageBanks` |
| `GET /api/banks` | | `ownerId`, `owner`, `manageable` |
| `POST /api/attempt` | Every result counted | `kind`; only existing, visible questions counted (`notCounted`, 409 when none is left) |
| `GET /api/records`, `GET /api/record`, `GET /api/progress` history | | `kind` as the last key |
| Upload, confirm | The three- and four-column layouts | Only the six-column layout; the older layouts → 400 |
| Upload preview | | `warnings` |
| New route | | `GET /api/logs` |
| Database schema | v3 | v4 (bank access, bank owners, record kind), see [database.md](database.md) |

### Changes in v0.7.5 (relative to v0.7)

| Change | v0.7 | v0.7.5 |
|---|---|---|
| `GET /api/info` | `{"version", "arch", "canShutdown", "bankCount"}` | `{"version", "arch", "canShutdown"}`: `bankCount` is gone |
| Nginx rate limit of `/api/` | 10 requests per second, burst 30 | 30 requests per second, burst 120 (per client address; uploads unchanged) |

### Changes in v0.8 (relative to v0.7.5)

Everything else answers as in v0.7.5.

| Change | v0.7.5 | v0.8 |
|---|---|---|
| `GET /api/auth/state`, `POST /api/auth/login`, `POST /api/auth/password` | `user` ends with `canManageBanks` | `user.aiAllowed` after `canManageBanks` |
| `GET /api/users` (and the answers of the users routes) | | `ai` (the AI+ switch) after `canManageBanks`, before `ownedBanks` |
| `POST /api/users/create`, `POST /api/users/update` | | optional `ai` (boolean) |
| New routes | | `/api/ai/*` (section 5), answered by ai-service; `send` and `retry` answer with an event stream. Round 2 adds `suspend` and `resume` (Pause / Resume on the screens), `lang` on `send` / `retry` / `suggest`, `POST /api/ai/free` and `freeMode` in `Status` (the administrator's free mode; `free` in `start` and in every `Message`; no `free` on `ChatSummary` or `send`, which ignores it), the `thinking` event, `suspended` in `Status` and `AdminUserRow`, and `tokensCached` in `Usage` (prompt caching) |
| `GET /api/auth/state` (signed in) | | `aiAvailable` after `library`; administrators also `aiService` (`connected`, `stopped`, `lastSeen`, `version`, `enabled`, `link`) |
| `GET /api/users` (and every answer that returns the list) | | top-level `aiAvailable` after `users`; every row `aiSuspended` after `lock` |
| `POST /api/users/update`, `POST /api/users/create` | | 409 `ai.serviceOff` for an `ai` key (`ai: true` for create) while AI+ is not available |
| New internal route | | `POST /internal/ai/heartbeat` (section 6) |
| `GET /api/logs` | | also ai-service's lines (`target` `xexam_ai_service`, prefix `AI: `) |
| Database schema | v4 | v5 (`users.ai_enabled`, `users.uid`), see [database.md](database.md) |
| Nginx | `/api/` only | also `/api/ai/` (the auth step first; 256 KiB bodies; streaming without buffering for `send` / `retry`); `/internal/` is 404 from outside |

### Changes in v0.9 (relative to v0.8)

Everything else answers as in v0.8. Older clients keep working: every new key is added at the end of an object or is optional.

| Change | v0.8 | v0.9 |
|---|---|---|
| `POST /api/attempt` | no session fields; the answer ends with the progress keys (and `notCounted`) | optional `key` and `startedAt` (each judged on its own, invalid = stored as `NULL`); the answer ends with `recordId` |
| `GET /api/record?id=` | `record` has the list keys | `record` also ends with `sessionKey` and `startedAt` (`GET /api/records` is unchanged) |
| New routes | | `POST /api/ai/study/ask`, `GET /api/ai/study/saved`, `POST /api/ai/summary/ask`, `GET /api/ai/summary/saved` (5.5) |
| `ChatSummary` | `running` is the last key | `kind` and `recordId` after `running` |
| `Message` | `free` is the last key | seven more keys after `free`: `kind`, `questionId`, `questionNo`, `source`, `lang`, `recordId`, `sample` |
| `start` event of `send` and `retry` | ends with `free` | `chatKind` after `free`; the study routes add `kind`, `questionId`, `questionNo`, `source`, `recordId`, `sample`, `lang` |
| `error` event | `status`, `code`, `error` | a withheld hint adds `withdraw: true` |
| `POST /api/ai/retry` | refuses a chat whose last answer is not a failed or stopped one | also refuses every study answer (409 `ai.notRetryable`, text unchanged) |
| 409 `ai.busy` | no extra key | on the study routes `running` is added last |
| `GET /api/ai/admin/usage` | ends with `byPeriod` | `byPurpose` after `byPeriod` (four rows: `chat`, `hint`, `explain`, `summary`; since v1.1 seven, see the usage paragraph) |
| New codes | | `ai.hintLeak`, `ai.noWrong`, `ai.noUsable`, `ai.noDetail` |
| New internal routes | | `POST /internal/ai/question`, `POST /internal/ai/record`, `POST /internal/ai/record-info` (section 6) |
| Nginx | `send` and `retry` stream without buffering, 20 starts a minute per session | `study/ask` and `summary/ask` do the same; the access log records the path without the query string |
| ai-service `heartbeat` and `/healthz` | version `0.8` | version `0.9` |
| Retention of AI chats | the old chats were deleted in one transaction | in batches of 20 chats with a short pause between them, so that one sweep cannot hold up other writes for long |
| Main database schema | v5 | **v6**: `attempts.session_key` (text) and `attempts.started_at` (integer), both `NULL` for every older record, no index, no constraint. The upgrade (from v5, or from an older schema in one go) first writes a backup `backups/xexam-schema<N>-<YYYYmmdd-HHMMSS>.db` (`<N>` is the schema the file had, so `xexam-schema5-…` for a v0.8 database) next to the database file and logs `Upgraded the database to schema 6. A copy of the previous version was saved first: …`. If the backup fails nothing is changed. A schema 6 file is not changed again when it is opened. See [database.md](database.md) |
| AI database schema | v2 | **v3**: `chats.kind`, `chats.ref`, `chats.record_id`; `messages.kind`, `question_id`, `question_no`, `source`, `lang`, `sample_used`, `sample_usable`, `sample_wrong`; `usage.purpose` (12 columns) and the indexes `idx_chats_ref` (unique per user, kind and ref), `idx_messages_study` and `idx_messages_streaming`. Existing chats and messages become kind `chat`, existing usage rows have no purpose (they count as `chat`). The upgrade (from schema 1 or 2) first writes a backup `backups/xexam-ai-schema<N>-<YYYYMMDD-HHMMSS>.db` next to the AI database and logs `Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`; if the backup fails the file is left as it was and ai-service does not start. A v0.8 ai-service refuses a schema 3 file and asks for a backup to be restored; see [migration.md](migration.md) |

### Changes in v1.0 (relative to v0.9.1)

Only the AI routes change, and every change is additive or a default; the other routes and the backend are unchanged. The phone-first layout, the AI+ panel, the footer and the AI settings tabs are frontend only and need no API change.

| Change | v0.9.1 | v1.0 |
|---|---|---|
| `GET /api/ai/status` | `messageChars` is the adjustable limit; ends with `freeMode` | `messageChars` is always 16000 (fixed); `memoryChars` 200 by default; `calls` after `freeMode` when AI+ is available to you |
| `Saved` (study and summary) | `chatId`, `latest`, `lastGood` | `chatTitle` after `chatId` (the chat's stored title, `null` without a chat) |
| `GET /api/ai/admin/users`, `GET /api/ai/admin/user` | rows end with `tokensOut` | rows end with `calls` |
| `GET /api/ai/admin/usage` | `byUser` rows without `today` | `byUser` rows with a user id have `today` after `lastAt` |
| `GET` / `POST /api/ai/admin/limits` | seven keys; `messageChars` adjustable | ten keys: `callsPerMinute`, `callsPerHour`, `callsPerDay` and `replyMaxChars` added; `messageChars` removed (a POST naming it: 400 `ai.badRequest`); `memoryChars` 200 by default |
| `POST /api/ai/admin/limits` | no order rule | the call caps must stay in order (400 `ai.limitOrder`) |
| `GET /api/ai/memories` | `maxChars` 300 by default | `maxChars` 200 by default |
| `ai.tooLong` | `limit` is the adjustable `messageChars` | `limit` is always 16000 |
| `max_tokens` sent for AI Chat, study and summary calls | Anthropic: 8192 (4096 when the test needed it); OpenAI-compatible: no token limit | from `replyMaxChars` (5.6, v1.0); the connection test and the model list are unchanged |
| New codes | | `ai.callLimit` (429), `ai.limitOrder` (400) |
| AI database | schema 3 | schema 4: four new `limits` columns, `message_chars` unused, `memory_chars` default 200 once (see [database.md](database.md)) |

### Changes in v1.1 (relative to v1.0)

- **Exam time limit**: `POST /api/attempt` takes `limit` (seconds, 60 to 36000) for a timed exam only, and `end` (`submit` or `timeUp`) on every exam. An exam saved by v1.1 returns `ended` and `unanswered` in its record; `limit` appears only on timed exams. Practice and records saved before v1.1 are unchanged.
- **Banks**: `GET /api/banks` answers an `ai` object on an AI-generated bank (its author, source, counts and time), and `POST /api/banks/sheets/delete` is new.
- **AI**: the generation and import routes, the six feature permissions and the 25 limits of section 5.7. The status answer gains `gen` and the `import` purpose in `usage.byPurpose`.
- **Lengths in tokens**: `replyMaxTokens` (3000), `memoryTokens` (1000) and `genCallTokens` (20000) replace `replyMaxChars`, `memoryChars` and `genCallChars`, which are removed. `GET /api/ai/memories` answers `maxTokens`; `GET /api/ai/status` answers `memoryTokens` and `memoryMaxTokens`; an import job's `callChars` field is now `callTokens`. The AI database moves to schema 6 once (section 5.7 and database.md).
- **Recognition**: `recognizeMaxCalls` (default 20) caps the AI calls of one file; a file with more than 125 % of `importMaxQuestions` numbered questions is refused before any AI call (`ai.import.tooMany`).
- **Version**: `GET /api/info` reports `"version": "1.1"`, and the AI service's `/healthz` as well.


**What a non-administrator never receives (v1.3).** The AI behind an answer is hidden from everyone who is not an administrator, on the server: ai-service removes the keys `model`, `modelFallback`, `connection`, `connectionId`, `connectionName`, `pick`, `chatDefault`, `provider`, `baseUrl` and `host` (at any depth; the values of other keys, such as the answer text, are never touched) from every JSON body and every `start` frame it sends to them. That covers the `start` frame of `send`, `regenerate`, `edit`, `retry`, `study/ask` (also a shared hit) and `summary/ask`, `GET /api/ai/chat`, `POST /api/ai/branch`, `GET /api/ai/study/saved`, `GET /api/ai/summary/saved` and `GET /api/ai/status`. The frames after `start` and the error texts never name the provider or the model. Administrators receive every key as before, in their own chats and in the admin chat viewer. Stored data does not change: `messages.model`, `messages.connection`, the usage rows and the shared answers still record the model. *(v3.6)* **One exception**: while a normal user is in free mode, `model` stays in the `start` frames of AI Chat and in `GET /api/ai/chat` and `POST /api/ai/branch`; the other keys of the list are removed as always, and the names are gone again when the mode is switched off.

### Changes in v1.3 (relative to v1.2)

- **Sign-in**: `remember`, the `session` object, `auth.expired`, `lastActiveAt` and the sign-in info of users, `POST /api/users/signin-info`, `POST /api/users/signin-info/clear`.
- **Activity**: `GET /api/activity`, `GET` and `POST /api/activity/settings`, `POST /api/activity/visit`, `POST /internal/ai/activity`.
- **Chat**: `regenerate`, `edit`, `branch` and `chat/model`; `retry` is an alias; messages with `parentId` and `versions`; messages with `reasoning`, `reasoningMs` and `reasoningTruncated` and the SSE frames `reasoning` and `reasoningDone` (AI Chat only).
- **Hidden AI**: `model`, `connection` and the other keys named in 5.8 are sent to administrators only (v3.6: `model` also to a normal user in free mode, in AI Chat).
- **AI settings**: connections, the model pool, slots, `enable`, `feature-switches`; `verify` and the old `models` are removed.
- **Shared answers and generation**: `fresh` and `shared`, the job items, `ai.gen.tooBig`, `ai.budget`, `/internal/ai/gen/corpus`, `MAX_GOAL` 300.
- **Smaller**: `ETag` and `304` on the bank routes, the idempotent `POST /api/attempt` (`duplicate`).
- **Version**: `GET /api/info` reports `"version": "1.3"`, and the AI service's `/healthz` as well.

### Changes in v1.6 (relative to v1.5)

- **Bank download**: `GET /api/banks/download?id=&format=xlsx|docx`, the new access level **Bank downloader**, 403 `你没有下载题库的权限，请联系管理员。`, activity event `bank.download`.
- **Download permission**: `canDownloadBanks` in `user` of `GET /api/auth/state`, `POST /api/auth/login` and `POST /api/auth/password` (after `canManageBanks`), in every user row, and as an optional boolean of `POST /api/users/create` and `POST /api/users/update`.
- **Thinking strength**: `POST /api/ai/admin/models/effort`, `slots.<slot>.effort` and `effortLevels` in the settings answer, activity event `ai.settings.effort`.
- **Places**: the backfill after the source becomes `api`; optional `country`, `region`, `city` in the events of `POST /internal/ai/activity`.
- **Version**: `GET /api/info` reports `"version": "1.6"`, and the AI service's `/healthz` as well. The main database is schema 10.

### Changes in v1.9 (relative to v1.8)

- **New**: `POST /api/ai/admin/connections/enabled`; `enabled` on connections; `ai.connectionOff` (409) and `ai.gen.providerDaily`; `waiting` on job objects; `langs` on `GET /api/banks/download`.
- **Changed**: seven slots (`study` split into `hint` and `explain`); four thinking-strength families (`gemma` removed, 400); global feature switches independent and effective for administrators; `admin/limits` 36 keys; the `bank.download` activity detail has `langs`.
- **Database**: the AI database moves to schema 9 on start, after a backup copy (section 8.2f of [database.md](database.md)). The main database and every public route not listed above are unchanged.

### Changes in v2.0 (relative to v1.9)

- **No route changes.** No new route, field, code or message; every answer is the same.
- **Version**: `GET /api/info` reports `"version": "2.0"`, and the AI service's `/healthz` as well. The main database is schema 11.
- **Database**: the AI database is schema 10 (it moves on start, after a backup copy: section 8.2g of [database.md](database.md); the main database does the same, section 6.17).

### Changes in v2.6 (relative to v2.5)

- **New**: `POST /api/auth/name`; `GET /api/ai/assess/latest`; `displayName` and `needsName` in the `user` object (sign-in, `GET /api/auth/state`, password change, name change); `displayName` in every row of `GET /api/users`; the optional `displayName` of `POST /api/auth/password`; `wrongTop` in `GET /api/dashboard`; the feature key `assess`, the model slot `assess`, the limits `assessPerDay` and `assessAdminsExempt`, the usage row `assess`; the AI code `ai.assessDaily` (409) and the auth-step code `auth.name` (403, `X-Xexam-Deny: name`); the visit page `profile` and the activity action `auth.name`; the messages `请先设置用户名。`, `请输入用户名。`, `用户名最多 20 个字，不能包含 @ 或控制字符。`.
- **Changed**: a session without a username is held like one that must change its password (403 `请先设置用户名。`, refused by the AI auth step and by the internal data routes). The login messages say 邮箱: `邮箱或密码不对。`, `邮箱不对：…`, and a taken login is `这个邮箱已经有人用了。`; `这个用户名已经有人用了。` now means a taken display name. Logins and display names are exclusive across accounts. The default of `questionLang` is `en` (was `ja`). `POST /api/ai/assess/ask` is limited per day and uses its own feature and slot; `POST /api/ai/admin/features` needs seven keys.
- **Removed**: `popular` of `GET /api/dashboard`; `GET /api/ai/assess/saved`.
- **Version**: `GET /api/info` reports `"version": "2.6"`, and the AI service's `/healthz` as well. The main database is schema 12 (section 6.19 of [database.md](database.md)); the AI database stays at schema 11 with additive changes (section 8.2k).

### Changes in v2.7 (relative to v2.6)

- **New**: `GET /api/users/records?user=` and `GET /api/users/record?user=&id=` (administrators, read only; activity action `users.viewRecords`); the AI code `ai.assess.unusable`.
- **Changed**: the assessment (`POST /api/ai/assess/ask`) is asked as a whole answer, cleaned, checked and retried up to 3 calls, and arrives as one `delta` event; `GET /api/ai/assess/latest` hides a saved text that fails today's checks; a call with a thinking strength gets extra token room (section 5.5).
- **Unchanged**: every other route, field and message; the databases (main schema 12, AI schema 11); the wire between the backend and ai-service.
- **Version**: `GET /api/info` reports `"version": "2.7"`, and the AI service's `/healthz` as well.

### Changes in v3.1 (relative to v3.0)

- **New**: thirteen public routes: `GET /api/devices`, `POST /api/devices/hello`, `POST /api/devices/signout`, `POST /api/devices/signout-others`, `GET /api/users/devices`, `POST /api/users/devices/signout`, `GET /api/push/config`, `POST /api/push/subscribe`, `POST /api/push/test`, `POST /api/study/saved`, `POST /api/study/saved/discard`, `POST /api/banks/categories`, `POST /api/banks/category`; and two internal routes, `POST /internal/ai/push/next` and `/internal/ai/push/result`.
- **Changed**: `GET /api/banks` (`categories`, and `categoryId` and `sort` per bank), `GET /api/auth/state` (`categories`), `GET /api/users` (`devices` per user), `GET` / `POST /api/settings` (the keys `push` and `tz`; `POST /api/settings/reset` keeps both), sign-in, sign-out and password change (the device cookie `xexam_did` and device sign-out), `POST /api/attempt` (clears the saved-session marker), `POST /api/users/update` (bank-grant notifications).
- **Errors**: new answers with a `code` (section 2 and the error table).
- **Version**: `GET /api/info` reports `"version": "3.1"`, and the AI service's `/healthz` as well. The main database is schema 13 (section 6.21 of [database.md](database.md)); the AI database stays at schema 11.
- **Unchanged**: every other route, field and message; the heartbeat between the services; the AI routes.

### Changes in v3.2 (relative to v3.1)

- **Changed**: `GET /api/users/push` (`kinds`) and `POST /api/users/push-settings` (the optional `kinds`; the answer is `{enabled, required, kinds}`; **400** for an unknown kind, `test` included, or an invalid window).
- **Unchanged**: every other route, field and message. No schema change: the new system settings `push.kind.<kind>.enabled` and `.window` are rows of `system_settings`.

### Changes in v3.4 (relative to v3.3)

- **Changed**: `POST /api/import/confirm`, `POST /api/ai/import/confirm` and `POST /api/ai/gen/start` (sources `scope` and `wrong`) take an optional `categoryId` for a new bank (administrators only); `POST /api/import/confirm` answers **404** `banks.categoryNotFound` for a category that does not exist, before the confirmation code is used. The internal `POST /internal/ai/gen/create` takes the same optional key.
- **Unchanged**: every other route, field and message; the answers of the three routes. No schema change.

### Changes in v3.5 (relative to v3.4)

- **Changed**: `POST /api/users/update` takes the optional `addBanks` and `removeBanks` (not together with `banks`); `POST /api/banks/delete` and `POST /api/banks/sheets/delete` take the optional `slim`, which leaves `bank` out of the answer. Without the new keys all three behave as before.
- **Changed**: `wrongTop` of `GET /api/dashboard` has the new field `banks`, one list per practised bank, and a question leaves the lists after two correct answers in a row. `wrongTop.items` keeps its shape but now holds the list of the bank answered last, no longer one list over all banks.
- **Changed**: a sign-in beyond the limit of 20 sessions always keeps the new session; a hint, analysis or summary without any text ends with `ai.up.protocol` or `ai.up.tooLong` instead of `done`; `lastUsedAt`, `tokensIn` and `tokensOut` of `AdminUserRow` include bank generation and file import; the activity log keeps a country name in full.
- **Unchanged**: every other route, field and message. No schema change.

### Changes in v3.7 (relative to v3.6)

- **New**: `GET /api/figure`; `figures` in the questions that have pictures; `figures`, `figureNotes`, `figureNotesMore`, `figureNotesRefused` and `figuresLost` in the import preview and in the answer of the confirm; 404 `这张图不存在。`.
- **Changed**: an upload may have 80 MiB (20 before), and Nginx receives at most 4 uploads at a time from one address and 6 from all addresses together (429). The Excel and Word downloads contain the pictures. In an uploaded workbook, a cell of columns A to F that holds a picture instead of text (Excel's "Place in Cell", or a cell picture of WPS) counts as empty.
- **Unchanged**: every other route, field and message; the answers for questions and workbooks without pictures; the AI import (20 MB by default). The main database is schema 14 (section 6.23 of [database.md](database.md)); the AI database stays at schema 11.

### Changes in v3.8 (relative to v3.7)

- **New**: `GET /api/study/saved`; `POST /api/study/saved` takes the whole session (`base`, `state` or `patch`, `replaces`) and answers with `rev` and `stamp`; an unfinished session belongs to the account, not to one browser. `POST /api/study/saved/discard` answers with `stamp`. A body of v3.7 is still accepted.
- **New in answers**: `saved`, `study`, `prefs` and `version` in `GET /api/auth/state`; `hardEndsIn` in the `session` object; `online` per user in `GET /api/users`; `uiLangSet` in the settings; `differs` in the answer of `POST /api/attempt`; `leafId` in `GET /api/ai/chats`; `answerKey` of an analysis; `lang` in `GET /api/ai/assess/latest`; `stop`, `tooLong`, `aiAnswers`, `unreadable` and `pages` in a job; three more warnings and three more reasons in the import preview.
- **New in requests, all optional**: `slim` for `POST /api/import/confirm`, `token` for `/api/import/cancel`, `upTo` for `/api/records/delete`, `ago` for `/api/attempt`, `decline` for `/api/ai/gen/cancel`.
- **New errors**: 409 `banks.previewStale`, 409 `ai.gen.callCap`, 400 `一次最多保存 10000 道题的成绩`.
- **Changed limits**: Nginx takes request bodies of at most 64 KiB on ordinary routes (20 MiB before; section 3); `POST /api/attempt` takes 10,000 results (2000 before, the rest was cut) and 1000 sheet names (50 before); the location test has its own 5 lookups a minute.
- **Changed**: questions of a practice that were never checked no longer touch the statistics. `GET /api/records` is sorted by the time a session was finished. Deleting sheets without `withRecords` keeps the statistics, and with it the remaining records are worked out again (also after deleting a bank). `POST /api/settings/reset` stores the default language. Your own password change lifts the sign-in lock. The sheets of a bank are in the order of the workbook.
- **Changed, AI**: a memory suggestion has a place of its own; a failed empty answer is written again in place only at the end of the branch; an answer cut off by a restart ends with `ai.interrupted`; three HTTP 401 in a row (no longer 403) mark a connection as broken; stopped and incomplete calls have estimated token figures; a generation that is ended early keeps its bank when at least half of the questions are ready.
- **Unchanged**: every other route, field and message. The main database is schema 15, the AI database schema 12 ([database.md](database.md)). v3.7 opens the main database as it is; an older ai-service refuses the AI database.
- **Version**: `GET /api/info` reports `"version": "3.8"`, and the AI service's `/healthz` as well.

### Changes in v3.9 (relative to v3.8)

- **New**: the setting `handMode` in `GET` and `POST /api/settings` and in the answer of `POST /api/settings/reset`, which sets it back; the key `stored` at the end of these three answers; `now` in `GET /api/auth/state` (signed in); `days`, the study days, in `GET /api/records`, `GET /api/users/records` and the answer of `POST /api/records/delete`.
- **Changed**: `POST /api/settings/reset` stores the default theme and look too, as it does with the language since v3.8. `POST /api/reset`, and `POST /api/records/delete` with `withStats`, also clear the study days.
- **Unchanged**: every other route, field and message; the AI routes and the wire between the backend and ai-service. The main database is schema 16 (section 6.27 of [database.md](database.md)); the AI database stays at schema 12.
- **Version**: `GET /api/info` reports `"version": "3.9"`, and the AI service's `/healthz` as well.

## 8. Examples

```bash
# Check the version and the architecture (public)
curl -s http://localhost:8765/api/info

# Sign in and keep the session cookie in a file (use your own login, the e-mail, and password)
curl -s -c cookies.txt -X POST http://localhost:8765/api/auth/login \
  -H 'Content-Type: application/json' -d '{"username": "ann@example.com", "password": "…"}'

# Who am I? (v2.6: "needsName": true means the username must be set first)
curl -s -b cookies.txt http://localhost:8765/api/auth/state

# Set or change your username (v2.6)
curl -s -b cookies.txt -X POST http://localhost:8765/api/auth/name \
  -H 'Content-Type: application/json' -d '{"displayName": "Ann"}'

# As an administrator: the study records of user 2, and one of them (v2.7, read only)
curl -s -b cookies.txt 'http://localhost:8765/api/users/records?user=2'
curl -s -b cookies.txt 'http://localhost:8765/api/users/record?user=2&id=7'

# Upload a six-column workbook as a new bank (you only get a preview; nothing is written to the database)
curl -s -b cookies.txt -X POST http://localhost:8765/api/upload \
  -H 'Content-Type: application/octet-stream' -H 'X-Filename: my-bank.xlsx' -H 'X-Bank-Target: new' \
  --data-binary @my-bank.xlsx

# Confirm the import (fill in the token returned by the previous step; the response ends with "bankId")
curl -s -b cookies.txt -X POST http://localhost:8765/api/import/confirm \
  -H 'Content-Type: application/json' -d '{"token": "…"}'

# Update bank 1 with a newer version of its workbook (then confirm as above)
curl -s -b cookies.txt -X POST http://localhost:8765/api/upload \
  -H 'Content-Type: application/octet-stream' -H 'X-Filename: my-bank.xlsx' -H 'X-Bank-Target: 1' \
  --data-binary @my-bank.xlsx

# List the banks, then delete bank 2 together with its study data
curl -s -b cookies.txt http://localhost:8765/api/banks
curl -s -b cookies.txt -X POST http://localhost:8765/api/banks/delete \
  -H 'Content-Type: application/json' -d '{"id": 2, "withRecords": true}'

# Add a bank manager who sees bank 1 and every bank imported later (they choose a new password and their username at the first sign-in)
curl -s -b cookies.txt -X POST http://localhost:8765/api/users/create \
  -H 'Content-Type: application/json' \
  -d '{"username": "cook@example.com", "password": "initial-pass-1", "role": "user", "banks": [1], "newBanks": true, "canManageBanks": true}'

# Switch the interface to dark mode and Japanese
curl -s -b cookies.txt -X POST http://localhost:8765/api/settings \
  -H 'Content-Type: application/json' -d '{"theme": "dark", "uiLang": "ja"}'

# The unfinished practices and exams of the account, and how the one with this key ended, if it did (v3.8)
curl -s -b cookies.txt 'http://localhost:8765/api/study/saved?have=0123456789abcdef0123456789abcdef'

# Read the system log, then only the lines after the last one you saw
curl -s -b cookies.txt http://localhost:8765/api/logs
curl -s -b cookies.txt 'http://localhost:8765/api/logs?after=41&boot=Xq3v9T0bLm2k'

# AI (v0.8): is it on, and may I use it? (administrators: is ai-service connected?)
curl -s -b cookies.txt http://localhost:8765/api/ai/status
curl -s -b cookies.txt http://localhost:8765/api/auth/state

# Ask in a new chat and watch the answer arrive (-N: print each event as it comes)
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/send -H 'Content-Type: application/json' -d '{"chatId": null, "text": "How do I plan a week of revision?", "lang": "en"}'

# As an administrator: add an OpenAI-compatible connection (made-up address and key), list its models, pick one for the default slot (tested first), enable
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/connections/save -H 'Content-Type: application/json' -d '{"name": "Demo gateway", "provider": "openai", "baseUrl": "https://gateway.example/v1", "apiKey": "sk-demo-0000"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/admin/models?refresh=1'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/models/pick -H 'Content-Type: application/json' -d '{"slot": "default", "connectionId": 1, "model": "demo-chat-small", "manual": false}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/enable -H 'Content-Type: application/json' -d '{"enabled": true}'

# Turn the AI+ feature on for user 2 (409 ai.serviceOff while AI+ is not available)
curl -s -b cookies.txt -X POST http://localhost:8765/api/users/update -H 'Content-Type: application/json' -d '{"id": 2, "ai": true}'

# Pause and resume user 2 (the Pause / Resume buttons in AI settings do the same)
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/suspend -H 'Content-Type: application/json' -d '{"userId": 2}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/resume -H 'Content-Type: application/json' -d '{"userId": 2}'

# Save a practice result tied to its session (v0.9; key = 32 lower-case hex digits made up by the client, startedAt = unix seconds; the answer ends with "recordId")
curl -s -b cookies.txt -X POST http://localhost:8765/api/attempt -H 'Content-Type: application/json' -d '{"kind": "practice", "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789900000, "results": [{"id": "a1b2c3d4e5f6", "correct": false, "answer": ["B"]}]}'

# AI hint for a question of that practice (v0.9), then read what was saved
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/study/ask -H 'Content-Type: application/json' -d '{"kind": "hint", "mode": "practice", "source": "practice", "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789900000, "questionId": "a1b2c3d4e5f6", "no": 3, "qlang": "en", "lang": "en"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/study/saved?mode=practice&key=0123456789abcdef0123456789abcdef&source=practice&question=a1b2c3d4e5f6&kind=hint'

# AI analysis of a question on the result page of record 7, and the AI summary of that record (v0.9)
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/study/ask -H 'Content-Type: application/json' -d '{"kind": "explain", "mode": "practice", "source": "result", "recordId": 7, "questionId": "a1b2c3d4e5f6", "no": 3, "qlang": "en"}'
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/summary/ask -H 'Content-Type: application/json' -d '{"recordId": 7, "lang": "en"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/summary/saved?record=7&at=202611101510'

# Turn your own free mode on, then off again (administrators only; applies from the next message in any chat)
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/free -H 'Content-Type: application/json' -d '{"free": true}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/free -H 'Content-Type: application/json' -d '{"free": false}'
```

> When you go through Nginx, the `Host: localhost:8765` that `curl` sends by default is on the allow-list. Before accessing the app through another domain, set `XEXAM_ALLOWED_HOSTS` first. `curl` sends no `Origin`, so the Origin check lets it through (also in the auth step of the AI routes); `cookies.txt` holds a valid session, so keep it private and delete it when you are done.
