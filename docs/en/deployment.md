**English** | [日本語](../ja/deployment.md) | [简体中文](../zh-CN/deployment.md)

# Deployment

> New architecture: `nginx` (the only service exposed to the outside) + `backend` (Rust, private network, no internet) + SQLite (named volume `xexam_backend_data`), and since v0.8 `ai-service` (Rust, private network plus outbound internet, its own SQLite in the volume `xexam_ai_data`). For the structure diagrams see [architecture.md](architecture.md); for the security boundaries see [security.md](security.md).

## 1. Prerequisites

- A machine with Docker installed (including Compose v2); either x86 (amd64) or ARM (arm64) works.
  - The arm64 images were verified in CI on GitHub's native ARM runner: **built and started** (`/api/info` reports `aarch64` and the right version, and Nginx `/healthz` is healthy). **They have not yet been run as a full deployment on an ARM server outside CI.**
  - The backend and ai-service are cross-compiled for aarch64 with zig on the build machine (no emulation is involved).
    zig's linker does not accept `--fix-cortex-a53-843419`, which rustc adds for aarch64 by default, so the aarch64 binary **does not include** this workaround for the Cortex-A53 erratum.
    Oracle Cloud's Ampere A1 uses Ampere Altra (according to Wikipedia, Arm Neoverse N1 cores), not Cortex-A53, so it is not affected.
    If you want to run on a board with Cortex-A53 cores (some older development boards), please do not use this image, and let me know first.
- A host with `/etc/localtime` (every common Linux distribution has it). Without it, see section 3.1.
- At least 1 GB of RAM, better 2 GB, when you import large workbooks with pictures (the v3.7 notes in section 6).

## 2. Starting

### Pull the prebuilt images (recommended)

You only need one file from the repository, [`docker-compose.yml`](../../docker/docker-compose.yml) in the `docker/` folder (download it into a folder of its own, for example with `curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml`, and run the commands in that folder). It pulls the three images from Docker Hub (`docker.io/yuminspace/xexam-backend`, `docker.io/yuminspace/xexam-ai-service` and `docker.io/yuminspace/xexam-frontend`), where they are public, so no `docker login` is needed. The same tags are also on `ghcr.io/yumin-space/` as a public mirror (no login needed there either).

```bash
# no docker login needed: the images are public on Docker Hub
docker compose up -d
```

`docker compose up -d` pulls and starts **three containers**: `xexam-frontend` (Nginx, the only one exposed to the outside), `xexam-backend` (Rust, private network, no internet access) and `xexam-ai-service` (Rust, the AI service, image `xexam-ai-service`: private network plus `egress`, outbound internet to reach the AI provider). The frontend starts as soon as the backend is healthy; it does not wait for ai-service, and Xexam works without it. Then open <http://localhost:8765> in a browser and sign in with `admin` / `admin`; Xexam asks you to choose your own password right away (section 10). Open the menu (the three-line button at the top right), choose **Question banks** and import your Excel file (in the six-column layout, see section 12 of [usage.md](usage.md)). The interface starts in English; you can switch it to Chinese or Japanese under **Settings**, or on the sign-in page.

### Build from source (when you change the code)

```bash
git clone git@github.com:Yumin-Space/xexam.git
cd xexam
docker compose -f docker/docker-compose.build.yml up -d --build
```

The first build takes a few minutes (it compiles Rust and the frontend); later builds use the cache. In a clone, the compose files and `.env` are in `docker/`; `docker/docker-compose.build.yml` builds with the repository root as its context. Run the commands below from the repository root with `-f docker/docker-compose.build.yml` added (for example `docker compose -f docker/docker-compose.build.yml logs -f`).

The frontend image needs the three changelogs (`docs/en/changelog.md`, `docs/ja/changelog.md` and `docs/zh-CN/changelog.md`): the **About Xexam** page shows them, and they are built into the frontend. `nginx/Dockerfile` therefore copies them into its build stage, and `.dockerignore`, which keeps `docs/` out of the build context, lets exactly these three files back in. Only the built static files go into the final image.

The commands below name the Compose **services**, `backend`, `ai-service` and `frontend`. The containers are called `xexam-backend`, `xexam-ai-service` and `xexam-frontend`; plain `docker` commands (`docker logs`, `docker exec`) take those names instead. `docker/docker-compose.build.yml` builds `ai-service/Dockerfile` as the image `xexam-ai-service:local`.

| Action | Command |
|---|---|
| Check status | `docker compose ps` (all three containers should be `healthy`) |
| View logs | `docker compose logs -f` (only the backend: `docker compose logs -f backend`; only ai-service: `docker compose logs -f ai-service`; see section 9) |
| Stop / start again | `docker compose stop` / `docker compose start` |
| Update to the latest version | `docker compose pull && docker compose up -d` (for a source build: `git pull && docker compose -f docker/docker-compose.build.yml up -d --build`). Read section 6 first when you come from an older version |
| Version and architecture | <http://localhost:8765/api/info>, or in the app: the version entry of the menu, for example **Xexam v0.9.1** (the About page) |

> ⚠️ Do not run `docker compose down -v`: `-v` deletes the two data volumes, `xexam_backend_data` (the question banks, the accounts and all study records) and `xexam_ai_data` (the AI settings and keys, the chats and memories).

**`docker/docker-compose.yml` and `docker/docker-compose.build.yml` use the same project name (`xexam`), the same volumes (`xexam_backend_data`, `xexam_ai_data`, `xexam_ai_auth`) and the same container names**, so the two cannot run at the same time; run `docker compose stop` before switching. The data is shared between them; see [migration.md](migration.md).

## 3. Configuration (`.env`)

Create a `.env` file next to `docker-compose.yml`; in a clone that is `docker/.env`, which Compose also reads when you run it from the repository root with `-f docker/...` (an older clone with `.env` at the repository root: move it to `docker/`). It is not committed and does not go into the images; the template is [`.env.example`](../../docker/.env.example):

| Variable | Default | Purpose |
|---|---|---|
| `XEXAM_BIND` | `127.0.0.1:8765` | The "address:port" published on the host, for Nginx. It must be written as `IP:port`. `0.0.0.0:8765` = reachable from the LAN. ⚠️ A bare port number = all network interfaces |
| `XEXAM_BACKEND_PORT`, `XEXAM_AI_PORT` | `8765`, `8766` | *(v2.2)* The internal ports of the backend and ai-service on the private Docker network (not published to the host). One value per port: the service listens on it, and Nginx (and ai-service, for the backend) connect to it, so a changed value works everywhere. Only the one-host compose files use them (the per-machine files set the ports in their own variables) |
| `XEXAM_ALLOWED_HOSTS` | empty | Which domain names / IPs may be used to access it, separated by commas, spaces or semicolons. An IPv6 address works with or without brackets (v3.8; without brackets it cannot have a port) |
| `XEXAM_ALLOWED_ORIGINS` | empty | When a proxy rewrites Host to the origin server's address: enter the public domain (including `https://`) |
| `XEXAM_ALLOW_ANY_HOST` | `0` | `1` = do not check Host (only when authentication is already in front) |
| `XEXAM_PARSE_TIMEOUT_SECS` | `30` | Maximum time to parse one Excel file, in seconds: 1 to 80. A higher value counts as 80 and gives one warning at start (v3.8), because Nginx ends an upload after 90 seconds |
| `XEXAM_SQLITE_JOURNAL` | (unset: WAL) | `delete` keeps SQLite's old rollback journal instead of WAL. Set it only when the data volume is on a network filesystem or on a Windows folder bind-mounted into Docker Desktop; any other value means WAL. See section 2.1 of [database.md](database.md) |
| `XEXAM_COOKIE_SECURE` | (unset) | `1` = the session cookies always get `Secure`. Set it only when the browser always reaches Xexam over HTTPS (for example through Cloudflare Tunnel); unset, `Secure` follows each request (section 10) |
| `XEXAM_LOG` | (unset: `info`) | The backend's log filter, for both `docker compose logs backend` and the System log page, for example `debug` or `warn`. Empty or only spaces means `info`; a value that is not a valid filter also falls back to `info`, and the log then starts with one warning that names the problem |
| `TZ` | (unset: the host's time zone) | Time zone of the timestamps in the database, of "today" on Home (v3.9) and of the days of the AI usage statistics; since v1.0 also the 0:00 reset of the daily AI request cap of each user (ai-service); the compose file mounts the host's `/etc/localtime` into the backend and ai-service, so set `TZ` only to use another zone (for example `UTC`) |
| `XEXAM_AI_SECRET_KEY` | (unset: a key file in the AI volume) | The key that encrypts the AI provider keys: 32 bytes as 64 hex digits or base64 (`openssl rand -base64 32`). Section 3.2 |
| `XEXAM_INTERNAL_TOKEN` | (unset: a random token in the ai_auth volume) | The token the backend and ai-service share, the same value for both: at least 32 printable ASCII characters without spaces (`openssl rand -hex 32`). Section 3.3 |
| `XEXAM_AI_LOG` | (unset: `info`) | ai-service's log filter, for `docker compose logs ai-service` and the lines it sends to the System log; same rules as `XEXAM_LOG` (empty means `info`, an invalid value falls back to `info` with one warning) |
| `XEXAM_AI_SQLITE_JOURNAL` | (unset: WAL) | `delete` = the rollback journal for the AI database, for the same unusual storage as `XEXAM_SQLITE_JOURNAL` |
| `XEXAM_AI_USER_AGENT_NAME` | (unset: `xexam-ai-service/<version>`) | *(v1.8, default changed in v1.9)* The `User-Agent` that ai-service sends to AI providers and gateways. Unset, empty or blank sends `xexam-ai-service/<version>`; `none` (any case) sends no `User-Agent` header at all (the v1.8 behaviour, so the upstream does not learn the app name or version); any other printable ASCII value, at most 256 characters, is sent as is, for example a name your own gateway recognises. An invalid value is ignored with one warning at start (the value is never printed) and the default is sent. Requests to the backend inside the stack and the external IP-location lookup are not affected (they always say `xexam-ai-service/<version>`) |
| `XEXAM_TRUSTED_PROXIES` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16` | *(v1.3, default changed in v1.4; frontend container)* Addresses or networks of the proxies whose `CF-Connecting-IP` and location headers Nginx believes (forms in section 3.5). Empty or blank = the default; `none` = trust nobody |
| `XEXAM_REAL_IP_HEADER` | `CF-Connecting-IP` | *(v1.3)* The header with the visitor's address: `CF-Connecting-IP`, `X-Forwarded-For` or `X-Real-IP` |
| `XEXAM_BEHIND_PROXY` | `1` in the backend image | *(v1.3)* Tells the backend it sits behind the bundled Nginx, so it believes `X-Real-IP` and `X-Geo-*`. Set in the image: do not change it. A standalone run (no Docker, no Nginx) leaves it unset and records the connecting address instead (section 3.5) |
| `TUNNEL_TOKEN` | unset | *(v1.3)* The token of the optional `cloudflared` service (`docker compose --profile tunnel up -d`) |
| `XEXAM_AI_BACKEND_URL` | `http://backend:8765` (in the image) | *(ai-service; the address of the main backend)* `http://` or `https://` plus host and optional port, one trailing `/` allowed; no path, query, fragment or user name. Only needed on a separate machine (section 12) |
| `XEXAM_FRONTEND_PEERS` | (unset: any peer) | *(v1.9; backend and ai-service)* The addresses (IPv4, IPv6 or CIDR) of the frontend machine that may use this service, separated by commas, `，`, `、`, semicolons or spaces. Unset = any peer, as before. Set: everything else that is not loopback gets `404 not found`, and `X-Real-IP` / `X-Geo-*` are believed only from listed peers. `/0`, `0.0.0.0` and `::` are refused; an invalid entry is skipped with a warning; no valid entry at all = loopback only, with a warning. Section 12 |
| `XEXAM_INTERNAL_TOKEN_REQUIRED` | (unset: off) | *(v1.9; backend and ai-service)* `1` or `true` = the service does not start (exit 1) unless `XEXAM_INTERNAL_TOKEN` is set and valid, instead of falling back to a random token in a shared volume. Always on in the per-machine compose files |
| `XEXAM_BACKEND_UPSTREAM` | `http://backend:8765` | *(v1.9; frontend container)* Where Nginx finds the backend: `http://` or `https://` plus host (name, IPv4 or `[IPv6]`) and optional port 1 to 65535, no path. A bad value stops the container with a message that names the variable |
| `XEXAM_AI_UPSTREAM` | `http://ai-service:8766` | *(v1.9; frontend container)* Where Nginx finds ai-service; same format |
| `XEXAM_NGINX_RESOLVER` | `127.0.0.11` | *(v1.9; frontend container)* The DNS server(s) Nginx uses to look up the two names above: IPv4 or IPv6 (plain or in brackets), optional `:port`, separated by spaces or commas. Docker's own resolver is the default |
| `XEXAM_BACKEND_BIND`, `XEXAM_AI_BIND` | required in the per-machine files | *(v1.9)* The private `address:port` the backend (`10.0.0.2:8765`) or ai-service (`10.0.0.3:8766`) publishes on its machine. Never `0.0.0.0` (section 12) |
| `XEXAM_PUSH_SUBJECT` | (unset: derived) | *(v3.1; backend)* The contact that the push services see in the signed header (the VAPID `sub`): `mailto:…` or `https://…`, printable ASCII without spaces, at most 200 bytes, for example `https://xexam.example.com`. Unset: derived from the configured `https` host, else `mailto:admin@localhost` with a warning at start (some push services refuse that). Section 3.6 |
| `XEXAM_PUSH_VAPID_KEY` | (unset: the file `push-vapid.key`) | *(v3.1; backend)* The push server's private key: base64url of a PKCS#8 key, one line. Unset: the backend creates `push-vapid.key` in its data directory at the first start. Set it to use one key on several hosts. A value that is not valid turns push off with a warning; it never falls back to the file. Section 3.6 |

v0.9 adds no variable and no compose change. After changing `.env`, run `docker compose up -d` (it recreates the containers as needed). The compose files pass `XEXAM_ALLOWED_HOSTS`, `XEXAM_ALLOWED_ORIGINS`, `XEXAM_ALLOW_ANY_HOST` and `XEXAM_PARSE_TIMEOUT_SECS` always (with the defaults above when `.env` does not set them); `TZ`, `XEXAM_SQLITE_JOURNAL`, `XEXAM_COOKIE_SECURE`, `XEXAM_LOG`, `XEXAM_PUSH_SUBJECT`, `XEXAM_PUSH_VAPID_KEY` and `XEXAM_INTERNAL_TOKEN` to the backend, and `TZ`, `XEXAM_AI_SECRET_KEY`, `XEXAM_INTERNAL_TOKEN`, `XEXAM_AI_LOG`, `XEXAM_AI_SQLITE_JOURNAL` and `XEXAM_AI_USER_AGENT_NAME` to the AI service, only when `.env` sets them (a line such as `XEXAM_LOG=` with nothing after it is passed as an empty value). The Host / Origin settings apply to the AI routes too: the backend checks every AI request before Nginx passes it on. `XEXAM_BIND` is used by Compose itself, for the published port. `xexam-backend --help` and `xexam-ai-service --help` list every variable each program reads.

The images set the rest themselves, and the compose file does not change them:

| Image | Variables |
|---|---|
| `xexam-backend` | `XEXAM_DATA=/data`, `XEXAM_HOST=0.0.0.0`, `XEXAM_PORT=8765`, `XEXAM_VERSION_FILE=/VERSION`, `XEXAM_BEHIND_PROXY=1`, `XEXAM_LINK_DIR=/link` (where `internal.token` is written; without Docker the default is `link` inside the data directory) |
| `ai-service` | `XEXAM_AI_DATA=/data`, `XEXAM_AI_HOST=0.0.0.0`, `XEXAM_AI_PORT=8766`, `XEXAM_AI_BACKEND_URL=http://backend:8765` (http or https), `XEXAM_LINK_DIR=/link`, `XEXAM_VERSION_FILE=/VERSION` |

### 3.1 Time zone

The backend writes local times without a zone marker (section 4.6 of [database.md](database.md)), and ai-service counts its usage statistics per local day. The compose files mount the host's `/etc/localtime` into the backend container and into the xexam-ai-service container, read only, with the long volume syntax:

```yaml
      - type: bind
        source: /etc/localtime
        target: /etc/localtime
        read_only: true
        bind:
          create_host_path: false
```

So the timestamps follow the host's time zone; a `TZ` in `.env` overrides it. `create_host_path: false` makes Compose stop with an error ("bind source path does not exist") on a host without `/etc/localtime`, instead of creating an empty folder there that cannot be mounted over the image's file. **On such a host, remove those six lines from `docker-compose.yml` (in the backend and in the AI service) and set `TZ` in `.env`** (for example `TZ=UTC`), otherwise the containers do not start. Without the mount and without `TZ` the image uses UTC.

On Docker Desktop (Windows, macOS) the host's `/etc/localtime` is the file of Docker's own virtual machine, not of your computer, and that machine usually runs on UTC. The mount works, but the times, and with them "today" on Home (v3.9), are then UTC whatever zone your computer uses: set `TZ` in `.env` to the zone you want.

The titles of the AI+ study chats in AI Chat (the start time of a practice or exam, the time of a record) are written by ai-service in the time zone of its own container, so they follow the same setting.

Changing the time zone later does not rewrite stored times; they keep the zone they were written in.

### 3.2 The AI encryption key (`XEXAM_AI_SECRET_KEY`)

ai-service stores the provider keys entered in **AI settings** encrypted (section 11 of [security.md](security.md)). The key that encrypts them comes from one of two places:

- **Unset (the default)**: at its first start ai-service creates the key file `/data/secret.key` in its own volume `xexam_ai_data` (32 random bytes, mode 0600) and logs `Created a new AI key file /data/secret.key`; later starts log `AI encryption key: /data/secret.key`. A backup of that volume then holds both the encrypted keys and the key that opens them.
- **`XEXAM_AI_SECRET_KEY` in `.env`**: 32 bytes written as 64 hex digits or as base64, for example the output of `openssl rand -base64 32`. The key file is then not used, and a copy of the AI volume alone cannot decrypt the keys. The log says `AI encryption key: from XEXAM_AI_SECRET_KEY`. Keep the value somewhere safe, outside the server.

What goes wrong, and what it looks like (AI stays off in each case; the rest of Xexam works):

| Situation | Log line | Way out |
|---|---|---|
| `XEXAM_AI_SECRET_KEY` is set but not 32 bytes in hex or base64 | `XEXAM_AI_SECRET_KEY is not a valid key (expected 32 bytes as 64 hex digits or base64); AI is off` | Fix the value and run `docker compose up -d` (the file is never used as a fallback) |
| The key file is empty (an earlier start could not write it) | `The AI key file /data/secret.key is empty (an earlier start could not write it); creating a new one` | Nothing to do: a new key is made by itself (v3.8). Keys saved before with another key must be entered again |
| The key file is damaged | `The AI key file /data/secret.key is not valid; AI is off. Move it out of the AI data volume and restart the ai-service container to create a new one, then enter the AI keys again` | As the line says |
| The key changed or was lost (another `XEXAM_AI_SECRET_KEY`, a new key file, a restored database without its key) | `The saved AI keys cannot be decrypted: the AI encryption key was changed or lost. AI is off until an administrator enters the keys again` | Enter the keys again in **AI settings**, test, enable |

Switching from the key file to `XEXAM_AI_SECRET_KEY` (or back) counts as a changed key: enter the AI keys again afterwards. Nothing else is lost; the chats and memories are not encrypted with it.

### 3.3 The internal token (`XEXAM_INTERNAL_TOKEN`)

The backend and ai-service share one secret, the **internal token**: the backend signs with it the short statement of who is asking that Nginx passes to ai-service, and ai-service authenticates with it when it calls the backend (including its state report, the heartbeat) (section 5 of [architecture.md](architecture.md)).

- **Unset (the default)**: `xexam-backend serve` creates `/link/internal.token` in the volume `xexam_ai_auth` when it is missing (32 random bytes, 43 characters, mode 0600) and logs `AI link: /link/internal.token`. ai-service reads it from the same volume, mounted read only, and logs `AI link: connected to the main service`. Nothing to do.
- **`XEXAM_INTERNAL_TOKEN` in `.env`**: at least 32 printable ASCII characters without spaces, for example the output of `openssl rand -hex 32`. The compose file passes this one line to both services, so they always get the same value; the backend then writes no file and logs `AI link: using XEXAM_INTERNAL_TOKEN`. Whitespace around the value is ignored.
- A value that breaks the rule turns the link off in **both** services with one of these lines: `XEXAM_INTERNAL_TOKEN is too short (at least 32 characters); AI link off` or `XEXAM_INTERNAL_TOKEN may contain only printable ASCII characters without spaces; AI link off`. AI Chat is then unavailable (`ai.backendDown`) until it is fixed.
- When the two services disagree (for example a token set for only one of them when they are run without this compose file), ai-service logs `AI link: the main service refused the internal token (XEXAM_INTERNAL_TOKEN must be the same for both services)`, and requests that reach it without a valid statement are refused with `refused a request without a valid identity (requests must come through Nginx; XEXAM_INTERNAL_TOKEN must be the same for both services)`, at most once a minute.
- **Separate machines (v1.9)**: there is no shared `ai_auth` volume, so the token must be set in the environment of both machines (the same value), and `XEXAM_INTERNAL_TOKEN_REQUIRED=1` makes each service refuse to start without it instead of using a random one. The per-machine compose files do both. A missing token stops the start with `XEXAM_INTERNAL_TOKEN_REQUIRED=1 but XEXAM_INTERNAL_TOKEN is not set: set the same value (at least 32 printable ASCII characters, e.g. openssl rand -hex 32) on the backend and ai-service machines`; the message never contains the value.
- To change the token: stop both services, empty the ai_auth volume (`docker run --rm -v xexam_ai_auth:/link alpine rm -f /link/internal.token`) or change `XEXAM_INTERNAL_TOKEN`, and start again. ai-service also picks up a new token by itself within seconds.

### 3.4 AI providers (set in the app, not in `.env`)

The provider, its address, the keys and the model are chosen by an administrator in **AI settings** (section 17 of [usage.md](usage.md)) and stored in the AI database. Only the `xexam-ai-service` container connects to them, through the network `egress`, with HTTPS (rustls with the Mozilla root certificates built in; the proxy variables `HTTP_PROXY` / `HTTPS_PROXY` are ignored, and redirects are not followed).

| Provider in AI settings | Address | Requests | Authentication |
|---|---|---|---|
| **OpenAI-compatible API** (default) | `https://api.openai.com/v1` to start with; any server with the OpenAI chat completions API, local ones included (usually ending in `/v1`) | `GET {address}/models` (the model list), `POST {address}/chat/completions` with `"stream": true` | `Authorization: Bearer <API key>`; no header when no key is saved (local servers) |
| **Anthropic** | `https://api.anthropic.com` (a `/v1` at the end is removed when saving) | `GET {address}/v1/models?limit=1000`, `POST {address}/v1/messages` with `"stream": true` | `x-api-key: <API key>` and `anthropic-version: 2023-06-01` |
| **Cloudflare AI Gateway** | your gateway's address, for example `https://ai-gateway.example.com/<route>` (`…/openai` or `…/anthropic`); **API format** OpenAI, OpenAI Responses or Anthropic, filled in from the last part of the address (OpenAI Responses only by hand) | as for the chosen format, below that address (OpenAI Responses: `GET {address}/models`, `POST {address}/responses` with `"stream": true`) | the **Gateway API key** by the **Gateway auth scheme**: `bearer` → `Authorization: Bearer <key>`, `x-api-key` → `x-api-key: <key>`, `cf-aig-authorization` → `cf-aig-authorization: Bearer <key>`; plus, only if the gateway needs it, the **Provider key** by the format (OpenAI and OpenAI Responses `Authorization: Bearer`, Anthropic `x-api-key`) |

- **Bring your own key (BYOK)**: when the gateway holds the provider's key itself, leave **Provider key** empty. When you need both keys, pick the scheme `cf-aig-authorization`: with `bearer` (OpenAI or OpenAI Responses format) or `x-api-key` (Anthropic format) the two keys would need the same header, and AI settings refuses that combination.
- **What is sent**: the model, the system prompt (English: answer clearly, reply in the language the user writes in, plus the date and the user's memory notes), the earlier messages of the chat (newest first, up to 32 000 characters) and the new message. No temperature or other sampling setting. In the OpenAI format `stream_options.include_usage` asks for the token counts; in the Anthropic format `max_tokens` is 8192. If the provider refuses either during the **Test**, the test tries once more without it (or with 4096) and keeps what worked. The OpenAI Responses format has no `stream_options` (the token counts come with the final event) and limits the answer with `max_output_tokens` in normal chats, but the **Test** of a Responses connection sends no token limit and no usage option.
- **Background jobs get the whole answer** *(v2.4)*: AI generation and AI import ask an OpenAI-compatible connection (also through Cloudflare AI Gateway in the OpenAI format) for the whole answer at once: `"stream": false`, no `stream_options`, `Accept: application/json`. Some services cut a streamed answer short without a finish reason; a whole answer avoids that. The wait for such an answer is the whole-answer limit below (not the first-byte limit), and a server that answers with a stream anyway is read as a stream. If such a request times out, or a proxy answers HTTP 504 or 524 (for example one that cuts a response that stays quiet too long), the background jobs of that connection and model stream for 6 hours, then the whole answer is tried again (v3.8; before, until the AI service restarted). AI Chat and the study help always stream; when a service cuts their answer short without saying so, the answer is marked as cut off (v3.8), and the Anthropic and OpenAI Responses formats stream for every feature.
- **Time limits**: connect 10 seconds, the first answer byte 120 seconds, at most 120 seconds without any data, 10 minutes for a whole answer (the text so far is kept); the model list 30 seconds; a test at most 90 seconds in all.
- **Errors** of the provider are never shown as its own text: they become fixed codes (`ai.up.auth`, `ai.up.quota`, `ai.up.rateLimit`, …, section 5 of [api.md](api.md)), which the page translates. A test that fails because of the settings (key, quota, model, refused request, unreadable answer) switches AI off; a temporary failure does not. While AI is in use, three calls in a row that the provider answers with HTTP 401 mark the connection as broken; a 403 fails only that one answer (v3.8).
- **A provider on your own network** (for example a local model server) works with `http://`; the xexam-ai-service container must be able to reach its address. AI settings warns that the key travels unencrypted unless the host is `localhost`, `127.0.0.1`, `[::1]` or a name without a dot.

### 3.5 The real client address and the location (v1.3)

Behind a proxy every connection comes from the proxy, so the rate limits, the sign-in log and the **IP column** would all show one address. Nginx therefore reads the visitor's address from a header, but **only when the connection comes from a proxy you trust**; from anybody else the header is ignored and the connecting address is used. The backend and the AI service read only the `X-Real-IP` and `X-Geo-*` headers that Nginx sets, and Nginx overwrites those on every request, so a client cannot forge them. A backend started on its own (`xexam-backend serve`, without Docker or Nginx, for example on a LAN) has no Nginx in front: it ignores those headers unless the connection comes from the same machine (a loopback address), records the **connecting address** (a LAN visitor shows its LAN address) and shows no location, because only Cloudflare through Nginx provides one. The images set `XEXAM_BEHIND_PROXY=1`, which keeps the behaviour above.

- **With the bundled tunnel** (`docker compose --profile tunnel up -d`): `cloudflared` sits on its own Docker network `tunnel` with the frontend, at the fixed address `172.31.254.2` (inside `172.16.0.0/12`, so the default covers it). Nothing to configure besides `TUNNEL_TOKEN` and the tunnel's public hostname `http://frontend:8080`.
- **`cloudflared` on the host or on another machine of a closed private network** (for example `10.x`): nothing to set any more; the default trusts the private ranges, and connections from the host appear as the `public` network's gateway `172.31.255.1`, which is inside `172.16.0.0/12`.
- **Direct or LAN access**: the address is the connecting one, or, when the connection itself comes from a private range, whatever address a header claims (see the warning below).
- **When to narrow it**: if other machines of those ranges can reach the published port and you do not trust them, write `XEXAM_TRUSTED_PROXIES=10.0.0.0/8` (or only the proxy's own address, for example `172.31.254.2` for the v1.3 behaviour: only the bundled tunnel) in `.env`.
- ⚠️ **The trade-off**: any machine of a trusted range that can reach the published port can forge its address and location in the records and in the per-address rate limits (the per-account sign-in lockout still applies, and nothing else changes). Keep `XEXAM_BIND` on `127.0.0.1` unless you need the port on the network, or narrow the value.
- **Blank is fine**: when the deployment asks for `XEXAM_TRUSTED_PROXIES` you may fill it in or leave it blank. Unset, empty, only spaces and only quote characters (`""`, `“”`, `''`) all mean the default; quote characters around a value or an entry are ignored (one info line in the frontend log).
- **`none`** (any case, quotes allowed) trusts nobody on purpose: the address is always the connecting one and no location is shown. Mixed with addresses, `none` is just an invalid entry that is skipped.

Accepted forms (lenient separators, standard entries only):

| What | Accepted |
|---|---|
| Separators | comma (English `,` or Chinese `，`), `、`, semicolon (`;` or `；`), spaces, tabs, new lines |
| One machine | an exact address: `10.1.1.1` or an IPv6 address (a bare `10.0.0.0` is just that one address) |
| A network | standard CIDR: `10.0.0.0/8`, `fd00::/8` |
| Not accepted | wildcards (`10.1.1.*`), shorthands (`10.1`, `10.1.0.0` as a network), full-width digits, text |
| Bad entries | skipped, with one warning line naming each in the frontend container log (`docker compose logs frontend`); the valid entries stay. With no valid entry left, nobody is trusted |
| Refused | anything that trusts everything: `/0`, `0.0.0.0`, `::` |

Example: `10.0.0.0/8，10.1.1.1` trusts the network `10.0.0.0/8` and the machine `10.1.1.1`.

**Location.** The location comes from the headers Cloudflare adds. The country (`CF-IPCountry`) is on by default; the region and city need the Cloudflare **Managed Transform > Add visitor location headers**. Without Cloudflare there is no location from headers: use the external lookup below, or Xexam shows the address only. Latitude, longitude and postcode headers are never forwarded. The location is approximate (the place of the visitor's network, often the provider, not the person).

**Without Cloudflare: the external location lookup (v1.4).** In **User management**, in the **Sign-in IP and location** block, **Location source** can be switched from **Cloudflare request headers** (the default; nothing is sent anywhere) to an **external lookup API** (section 14.2 of [usage.md](usage.md)). After a successful sign-in, and when a user's last-activity address changes, Xexam then asks a provider (ipinfo, ip-api, ipapi.co, ipwho.is, ip.sb or your own URL template) about the visitor IP, while the eye is open. **The visitor IP is sent to that provider.** The call is made by the **`xexam-ai-service` container**, because only that container is on the network with internet access (`egress`); the backend sits on the internal network and has none, by design. So ai-service must be running (and able to reach the provider), but nothing else is needed: the AI+ feature may be off and no AI provider has to be set up, and the lookups do not count towards AI limits or usage. The backend never calls ai-service: ai-service asks the backend for pending addresses over the internal token link and posts the places back. The settings are made in the app (the key is stored encrypted with `XEXAM_AI_SECRET_KEY`, section 3.2), not in `.env`; there is no new environment variable and nothing to change in `docker-compose.yml` or Nginx. The visitor IP itself still comes from the trusted-proxy rule above. In this mode Cloudflare's location headers are ignored; in Cloudflare mode the external provider is never contacted.

**Places in the ai-service log rows (v1.6).** Nginx also passes the Cloudflare place headers (`X-Geo-Country`, `X-Geo-Region`, `X-Geo-City`) to ai-service, from trusted proxies only (the same rule and the same maps as for the backend; a client-sent value never gets through), so the **System log** rows that ai-service writes (AI settings actions) carry the place in Cloudflare mode too. In external-API mode the cached lookup of the address is used instead. When the source is switched to the external API, or its provider settings are saved while it is on, the backend looks up the places of old records that have none (one lookup per distinct address, 30 a minute, a rate-limit answer pauses it for 15 minutes); it needs ai-service to be running and stops when the eye is turned off or the source goes back to Cloudflare (section 14.2 of [usage.md](usage.md)).

**Eye button.** The address and the location are recorded only while the eye button under **Users** is open (hidden by default). While hidden nothing new is recorded and no route returns the saved ones (they stay in the database), and opening the eye shows them again. The red **Clear records** button next to it clears what was stored. See section 5.1 of [security.md](security.md).

### 3.6 Notifications: the push key and the subject (v3.1)

Notifications need no setting to work: the backend creates its push key at the first start and the users switch notifications on in Settings. Two optional variables exist for special cases, and a few things to know:

- **The push key** is a P-256 key pair. The backend writes the private half as one line (base64url of a PKCS#8 key) to `push-vapid.key` in its data directory (`/data` in Docker), mode 0600, and the public half is what browsers subscribe to. **It is not in the database**, so the backups under `backups/` never contain it, but a copy of the whole data volume does: guard that copy like the database. If you restore only `xexam.db`, the backend creates a new key and every phone subscribes again at its next app open.
- **Several hosts or an explicit key**: start the backend once, copy the line of `push-vapid.key` into `XEXAM_PUSH_VAPID_KEY` of every host that should share it (generate one by starting a throw-away backend, or with any tool that makes a P-256 PKCS#8 key). While the variable is set, the file is not read or written. A value that does not parse switches push off with a warning at start instead of falling back to the file, because two hosts must not end up with different keys.
- **Rotating the key**: delete `push-vapid.key` (or change the variable) and restart the backend. At that start every subscription made for the old key is deleted; the phones notice at their next app open and subscribe again (users do not have to do anything, unless they blocked notifications in the meantime).
- **The subject** (`XEXAM_PUSH_SUBJECT`) is the contact address that goes into every signed request, so a push service can reach the operator about a misbehaving sender. Use a `mailto:` address or an `https:` address of your own, for example `https://xexam.example.com`. Unset, Xexam derives it from `XEXAM_ALLOWED_ORIGINS` and `XEXAM_ALLOWED_HOSTS` (the first name with a dot that is not an IP address); if there is none it uses `mailto:admin@localhost` and logs a warning, because some push services refuse that.
- **Delivery needs the xexam-ai-service container** running, with the network `egress` (its internet access), because ai-service is the only container that talks to the push services: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.push.apple.com` and `*.notify.windows.com`. If you restrict outbound traffic, allow these on port 443. Nothing else is needed: no variable, no port, and the backend still has no internet access. Without ai-service the queued notifications expire after their lifetime, and Settings tells administrators that none are being delivered.
- **https is required** by browsers for installing and for notifications (section 4).

## 4. Opening Xexam from a phone, another computer or the internet

By default Xexam binds only to the local machine (`127.0.0.1`): only the machine that runs Docker can open <http://localhost:8765>. Xexam has its own sign-in, but anyone who reaches the port reaches the sign-in page, so open it up only as far as you need.

### From another computer through SSH (no configuration)

If Xexam runs on a server, NAS or virtual machine that you can log in to with SSH, run this on your own computer:

```bash
ssh -L 8765:127.0.0.1:8765 user@server
```

While this SSH connection is open, open <http://localhost:8765> in the browser on your own computer. Nothing changes on the server, and no port is opened.

### A phone or a computer on the same network

Do this only on a **trusted network** (such as your home Wi-Fi), not on a public or shared one:

1. Find the LAN IP address of the machine that runs Docker (usually `192.168.x.x` or `10.x.x.x`): on Windows run `ipconfig` and look at the "IPv4 Address" line; on macOS run `ipconfig getifaddr en0`; on Linux run `hostname -I` (usually the first address).
2. Put two lines into `.env`, with that address:

   ```ini
   XEXAM_BIND=0.0.0.0:8765
   XEXAM_ALLOWED_HOSTS=192.168.1.20      # the LAN IP of the machine that runs Docker
   ```

3. Run `docker compose up -d`, then open that address with port 8765 (here `http://192.168.1.20:8765`) in the browser of the phone (Safari on an iPhone, iOS 15.4 or later) or of the other computer.

Away from that network, use Cloudflare Tunnel (below); never forward the port on your router.

### From the internet through Cloudflare Tunnel

Use case: Xexam runs on your LAN, `cloudflared` (Cloudflare's tunnel client) runs on a machine of the same LAN (not necessarily the same one), and you reach Xexam from outside through your own domain, protected by **Cloudflare Access**. The backend is not exposed in the first place, so the tunnel only needs to point at **Nginx** (the port published by `XEXAM_BIND`).

```mermaid
sequenceDiagram
    autonumber
    actor U as You (outside)
    participant CF as Cloudflare<br/>(domain + Access)
    participant T as cloudflared<br/>(LAN)
    participant X as Xexam<br/>(LAN, host IP:8765)

    U->>CF: Open https://xexam.your-domain.com
    CF-->>U: Require login (Cloudflare Access)
    U->>CF: Pass authentication
    CF->>T: Forward the request through the tunnel
    T->>X: HTTP request (Host is your domain, or rewritten to host IP:8765)
    X->>X: Check that Host is in the allow-list, and Origin as well for write requests
    X-->>U: Page / data (back along the same path)
    Note over U,X: POST requests (an upload, a submitted exam) carry the Origin https://xexam.your-domain.com<br/>The backend compares hostnames only, so they are not blocked
```

Three things to do:

1. **Let cloudflared reach Nginx.** On the same machine, keep the default binding and point the tunnel at `http://localhost:8765`. On another machine of the LAN, set `XEXAM_BIND=0.0.0.0:8765` (or a specific LAN IP such as `192.168.1.20:8765`) in `.env`, together with `XEXAM_ALLOWED_HOSTS=xexam.your-domain.com`, and run `docker compose up -d`.
2. **Public Hostname** in the Zero Trust dashboard (Networks → Tunnels → your tunnel → Public Hostname): Subdomain / Domain `xexam` / `your-domain.com`, Service Type `HTTP` (not HTTPS), URL `host-IP:8765` (for example `192.168.1.20:8765`).
3. **A policy in Cloudflare Access** that allows **only you** and the people you invite. A domain with no policy is open to the whole world.

The Host the backend sees depends on the tunnel (`.env`):

| What the tunnel does | Setting |
|---|---|
| Host is passed through unchanged as your domain | `XEXAM_ALLOWED_HOSTS=xexam.your-domain.com` |
| `httpHostHeader` is set, so Host is rewritten to `192.168.1.20:8765` | `XEXAM_ALLOWED_HOSTS=192.168.1.20` + `XEXAM_ALLOWED_ORIGINS=https://xexam.your-domain.com` (the browser's `Origin` is still the public domain, so it must be allowed separately) |
| Not sure | Start with the first row. When a request is rejected (403), the page states the `Host` / `Origin` it saw and which option it belongs in; add it and run `docker compose up -d` again. The same reason is in `docker compose logs backend` and in the **System log** |
| You do not want to list domains, and Access is in front | `XEXAM_ALLOW_ANY_HOST=1` (`Host` is no longer checked; the `Origin` check on write requests and the sign-in still apply) |

Nginx passes the `Host` sent by the browser (or the tunnel) to the backend **unchanged** and clears `X-Forwarded-*`; the backend reads only the real `Host`.

**The rate limits count per visitor.** Nginx limits the requests per client address: `/api/` 30 requests per second with a burst of 120, `/api/upload` 1 per second with a burst of 5 (since v3.7 at most 4 at a time, 6 from all addresses together), `/api/figure` (pictures, v3.7) 60 per second with a burst of 120, `/api/ai/` 30 per second with a burst of 120 (section 9 of [security.md](security.md)). Behind the bundled tunnel, or a proxy on a private network, that is the visitor's own address (section 3.5), so visitors do not use up each other's limits. They share them only when `XEXAM_TRUSTED_PROXIES` is `none`, when the proxy is outside the trusted ranges, or when `XEXAM_REAL_IP_HEADER` names a header that the proxy does not send; and people behind one home or office connection share one address. A page load sends about ten requests and the open System log page asks every 2 seconds, which stays well below the limits; if they are reached anyway, the page retries its reads and then says **Too many requests** (section 19 of [usage.md](usage.md)). Starting AI answers is limited per session instead (20 a minute with a burst of 10, counting everything that starts an answer together: AI Chat, hints, analyses, summaries, the study assessment). Clicking **AI analysis** through many questions in quick succession can reach it; the page then says to wait a few seconds.

**Request sizes and idle connections (v3.8).** Nginx accepts 64 KB for an ordinary request, 1 MB for a finished or unfinished exam, 256 KB for AI requests, 20 MB for the AI file import and 80 MB for an Excel upload (section 9 of [security.md](security.md)). A proxy in front of Xexam needs no change for this. Idle connections stay open for 120 seconds, longer than the 90 seconds of cloudflared.

**AI Chat and the study help through the tunnel.** The answers of AI Chat and of the AI+ study help (hints, analyses, summaries) arrive as a stream of server-sent events (`text/event-stream`). Nginx passes them on unbuffered, cloudflared does not buffer that content type either, and ai-service sends a keep-alive comment every 15 seconds while the provider is silent, well below Cloudflare's idle limit of about 100 seconds; so the text appears piece by piece outside your network too. If the connection drops anyway (a phone that sleeps, a tunnel reconnect), the answer is still written and saved, and the page picks it up when it can reach Xexam again. One request of AI settings can take long: the **Test** waits for one answer of the model (the AI service answers within 90 seconds; Nginx waits up to 100); Cloudflare may end such a request after about 100 seconds with an error page of its own. The test still finishes in the AI service; reload AI settings to see its result.

Things not to forget:

- ⚠️ **Xexam's own sign-in is the only lock on the port.** With `XEXAM_BIND=0.0.0.0:…` or `XEXAM_ALLOW_ANY_HOST=1`, anyone who can reach the port reaches the sign-in page and can try passwords (the escalating locks slow that down, but a weak password stays weak). Let only cloudflared reach the port: no port forwarding on the router. On Linux, the host firewall (ufw, firewalld) cannot block ports published by Docker; use the `DOCKER-USER` chain or a specific LAN IP in `XEXAM_BIND`. The safest setup is cloudflared and Xexam on the same machine with the default `127.0.0.1`.
- Change the default `admin` password at the first sign-in, and give every user a password of their own.
- Behind Cloudflare Access you sign in twice (Access, then Xexam). When the Access login expires, an upload or a submit fails with a message saying that your sign-in may have expired: reload the page and sign in again. An exam or practice in progress is kept in the browser and is not lost; since v3.8 it is also on the server as soon as the connection works again.

How far this has been verified (stated honestly):

- During the migration, the complete browser flow for both Host situations (Host preserved / Host rewritten) was run against the **old Python version**, using a real Chrome and an HTTPS reverse proxy. That script depended on the old Python code and was removed along with it.
- For the **new stack**: `tests/integration/stack_check.py` uses header-level checks to verify that "after passing through Nginx, the Host / Origin guard still works and `X-Forwarded-*` is not trusted"; `nginx_check.py` verifies that Host is passed through unchanged and checks the rate limits.
- It has **not** been tested with real Cloudflare. For the first go-live, follow the "Not sure" row in the table above and read the 403 message the page gives.

### Installing and notifications on a phone (v3.1)

- **Installing the app and notifications need https.** Browsers offer both only in a secure context: an `https://` address (for example through Cloudflare Tunnel, section 4) or `localhost`. Opened as `http://192.168.x.x`, Xexam works as before, but **Install as an app** and **Enable on this device** in Settings are disabled and say why, and the phone guide on Home stays away.
- **iPhone and iPad**: iOS 16.4 or later, and notifications only work in the app added to the Home Screen from Safari or Chrome (the guide shows the steps with drawings). The Home Screen app has its **own cookies and storage**, separate from Safari: signing in there once more creates a second device in the list of signed-in devices (since v3.8 an unfinished practice from Safari can be continued in the app, because it belongs to the account). Behind Cloudflare Access it means **one more Access login** in the app, then one more Xexam sign-in.
- **Behind Cloudflare Access** test two things after the upgrade: that the **Install** icon (or **Add to Home Screen**) is offered, and that a test notification arrives. The browser fetches `/manifest.webmanifest` and the icons without the Access cookie in some situations; if the install icon is missing, add an Access policy with the action **Bypass** for exactly the static paths `/manifest.webmanifest`, `/icon-*.png`, `/apple-touch-icon.png` and `/badge-96.png`. **Never bypass `/api/`** (nor `/sw.js` and the rest of the site); these paths hold no data.
- **Android** (Chrome and others): the browser offers the install itself; **Install Xexam** in Settings and **Install** in the guide use it. On Samsung Internet and Firefox, choose "Install" or "Add to Home screen" in the browser menu.
- **Check**: Settings → **Notifications** → **Enable on this device**, then **Send a test**. If nothing arrives within a minute, the xexam-ai-service container is not running or cannot reach the push service (`docker compose logs ai-service`); Settings tells administrators when no courier is connected.
- **Nginx**: the frontend image serves `/sw.js` (`Cache-Control: no-cache`, with its own security headers and the same Content-Security-Policy as the pages) and `/manifest.webmanifest` (`application/manifest+json`, `no-cache`) with their own `location` blocks. If you replaced the image's Nginx configuration with your own, add two equivalent `location = /sw.js` and `location = /manifest.webmanifest` blocks, each repeating its headers (a `location` with its own `add_header` inherits none).

## 5. Data

- Location: named volume `xexam_backend_data` → `/data/xexam.db` inside the container. Updating, rebuilding or deleting containers does not lose it. The database holds the question banks, the accounts, the study records, since v3.8 the unfinished exams and practices, and the settings.
- While the backend runs, SQLite's `xexam.db-wal` and `xexam.db-shm` sit next to the database (WAL mode, since v0.7). On a normal stop the backend copies everything into `xexam.db` and empties `xexam.db-wal`; the two files may stay next to it, empty and harmless.
- The volume can also hold a folder `/data/backups/` with the copies written before schema migrations (section 6) and those of the backup command (below). The program removes only an unfinished copy, or the repeated copy of an upgrade that failed again (v3.5); all others stay until you delete them. To see them: `docker run --rm -v xexam_backend_data:/data alpine ls -l /data /data/backups`.
- **`push-vapid.key`** (v3.1) lives next to `xexam.db` in the backend volume: the private key of the push server (section 3.6). It is **not** in `xexam.db` and not in `backups/`; a copy of the whole volume contains it, so guard such a copy like the database.
- **The AI service's data** (v0.8) is in its own named volume `xexam_ai_data` → `/data` in the `xexam-ai-service` container: `xexam-ai.db` (AI settings, encrypted provider keys, safety limits, chats, memories, usage statistics; WAL mode with its `-wal` / `-shm` files) and the key file `secret.key` (section 3.2); since v0.9 its chats also include the practice, exam and record-summary chats of the AI+ study features, with the question texts and the AI answers, and the volume gets a folder `/data/backups/` with the copy written before an AI schema upgrade (section 6). The backend never mounts it, and ai-service never mounts `xexam_backend_data`.
- **The ai_auth volume** `xexam_ai_auth` → `/link` holds only `internal.token` (section 3.3); the backend mounts it read-write, ai-service read only.
- **Backup while Xexam is running** (v3.8, the main database): `docker compose exec backend xexam-backend backup`. It writes `/data/backups/xexam-manual-<date-time>.db`, a complete copy, also while people use Xexam. Fetch it with `docker cp xexam-backend:/data/backups/<file> .`. It needs free space of about the size of the database, and old copies are not removed by themselves. With `XEXAM_SQLITE_JOURNAL=delete`, saving waits while the copy is made. The copy holds neither `push-vapid.key` nor the AI data. How to check and restore it: section 5 of [database.md](database.md).
- **Backup of everything**: stop Xexam (`docker compose stop`), pack **both data volumes**, start again: the commands are in section 5 and 8.4 of [database.md](database.md). For the AI database this is the only way; it has no backup command. A volume backup includes `backups/`.
- ⚠️ **Do not copy `xexam.db`, `xexam.db-wal` and `xexam.db-shm` one after the other while Xexam is running** (the same for `xexam-ai.db`): the copy can be damaged, and you notice it only when you need it. Copying the files is safe only while the containers are stopped. Up to v3.7 this page recommended that copy; if your backup script works that way, change it to the command above.
- The backup of `xexam_ai_data` contains the key file, which decrypts the saved AI keys: keep it as private as the keys, or set `XEXAM_AI_SECRET_KEY` so that the key is not in the volume. Deleted chats stay in the backups you made before. `xexam_ai_auth` needs no backup: the backend writes a new token when it is empty.
- Running the backend directly without Docker (development): see [development.md](development.md).

## 6. Upgrading

Every upgrade is `docker compose pull && docker compose up -d` (with the new `docker-compose.yml` where noted; the exception is the upgrade to v1.4, where the volumes are renamed and the old data has to be copied first, see the first item below). On its first start the new backend migrates the database to its schema after writing a copy to `/data/backups/`; if that copy cannot be written (disk full, no permission), it exits with an error and the database is not changed. Docker keeps restarting it, and each start tries again; Nginx does not start, because it waits for a healthy backend. `docker compose logs backend` says why. **The first start after such an update can take minutes** with a big database on a slow disk, because the copy and the migration run before the backend answers; `docker compose logs -f backend` shows when it is done. The health check allows 10 minutes for it since v3.8 (about 105 seconds before). If the frontend was not started in the end, run `docker compose up -d` again. A start without a migration is not slower. Back up the volume yourself first as well (section 5): a copy outside the volume is safer.

ai-service does the same for its own database: the first start of a v0.9 ai-service upgrades `xexam-ai.db` (schema 3) after writing a copy to `/data/backups/` **in the AI volume** (`xexam-ai-schema<N>-<date-time>.db`), and does not start if the copy cannot be written (the rest of Xexam keeps working; `docker compose logs ai-service` says why). **Keep free disk space of about the size of each database** (the copy is a complete file), and know that these copies are not cleaned up with time (only the repeated copy of an upgrade that failed again is removed) and keep what you delete later (records, banks, chats): remove old ones yourself when that matters.

**Coming from v0.6 or older, prepare six-column workbooks first.** Since v0.7 only the six-column layout can be imported, and on every start the backend retires every question that was imported from the three- or four-column layouts of earlier versions (the banks, the study records and the statistics stay). Every bank of v0.6 and older is in those layouts, so after the upgrade nothing can be practised until each bank is updated with a six-column file (section 13.5 of [usage.md](usage.md)).

The step-by-step checklists, the checks afterwards and the rollbacks are in [migration.md](migration.md):

- **From v3.8 to v3.9** (section v3.8 → v3.9 of migration.md): `docker compose pull && docker compose up -d` for all three images, with no new variable and no `docker-compose.yml` change. The main database moves from schema 15 to 16 (backup `xexam-schema15-<date-time>.db` in `xexam_backend_data`); the AI database stays at schema 12. Rolling back to v3.8 needs no restore.
- **From v3.7 to v3.8** (section v3.7 → v3.8 of migration.md): `docker compose pull && docker compose up -d` for all three images, with no new variable and no `docker-compose.yml` change. The main database moves from schema 14 to 15 (backup `xexam-schema14-<date-time>.db` in `xexam_backend_data`) and the AI database from schema 11 to 12 (backup `xexam-ai-schema11-<date-time>.db` in `xexam_ai_data`). Rolling back to v3.7: the main database needs no restore, the AI database needs its copy or two lines of SQL.
- **From v3.6 to v3.7** (section v3.6 → v3.7 of migration.md): `docker compose pull && docker compose up -d`, with no new variable and no `docker-compose.yml` change. The main database moves from schema 13 to 14 (backup `xexam-schema13-<date-time>.db` in `xexam_backend_data`); the AI database stays at schema 11. A reverse proxy of your own should allow uploads of 80 MB. Rolling back to v3.6 needs no restore.
- **From v3.5 to v3.6** (section v3.5 → v3.6 of migration.md): `docker compose pull && docker compose up -d`, with no schema change, no new variable and no `docker-compose.yml` change.
- **From v3.1 (or v3.1.1 to v3.4) to v3.5** (section v3.1 → v3.5 of migration.md): `docker compose pull && docker compose up -d`, with no schema change and no new variable. Get the new `docker-compose.yml` as well if you set `XEXAM_PUSH_SUBJECT` or `XEXAM_PUSH_VAPID_KEY` in `.env` (older files do not pass them to the backend) or use the bundled `cloudflared` (a newer version).
- **From v1.9 to v2.0** (section v1.9 → v2.0 of migration.md): `docker compose pull && docker compose up -d`, with no compose change and no new variable. A database clean-up with nothing visible: the main database moves from schema 10 to 11 (backup `xexam-schema10-<date-time>.db` in `xexam_backend_data`) and the AI database from schema 9 to 10 (backup `xexam-ai-schema9-<date-time>.db` in `xexam_ai_data`). Keep about twice the size of the main database free; the first start can take longer with many study records. Rolling back to v1.9 needs the AI copy restored, the main database does not.
- **From v1.5 to v1.6** (section v1.5 → v1.6 of migration.md): `docker compose pull && docker compose up -d`, with no compose change and no new variable. The main database moves from schema 9 to 10 (backup `xexam-schema9-<date-time>.db` in `xexam_backend_data`); the AI database stays at schema 8 (one column is added, no backup). Plain users cannot download banks until an administrator ticks **Download banks** for them. Rolling back to v1.5 needs no restore.
- **From v1.3 (or any older version) to v1.4** (section v1.3 → v1.4 of migration.md): **the Docker volumes are renamed** (`xexam_data` → `xexam_backend_data`, `xexam_link` → `xexam_ai_auth`; the mount paths and variables stay), so after a plain `docker compose pull && docker compose up -d` Xexam would start with an **empty database**. Take the new `docker-compose.yml`, then: `docker compose pull`, `docker compose down`, `docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'` (in Portainer: copy the contents of `xexam_data` into `xexam_backend_data` the same way), `docker compose up -d`. The old volumes stay untouched until you remove them by hand; `xexam_link` is not needed (a new token is created). This applies to every older version as well, in addition to the steps of its own item below.
- **From v1.2 to v1.3** (section v1.2 → v1.3 of migration.md): a new `docker-compose.yml` is recommended (real client address, optional `cloudflared` service). The main database moves from schema 7 to 8 (backup `xexam-schema7-<date-time>.db`) and the AI database from schema 6 to 7 (backup `xexam-ai-schema6-<date-time>.db`). Administrators who were idle for more than 24 hours sign in again.
- **From v1.0 to v1.1** (section v1.0 → v1.1 of migration.md): `docker compose pull && docker compose up -d`, with no compose change and no new variable. The main database moves from schema 6 to 7 (backup `xexam-schema6-<date-time>.db` in `xexam_data`) and the AI database from schema 4 to 6 (backup `xexam-ai-schema4-<date-time>.db` in `xexam_ai_data`). The answer, memory and call lengths are tokens now (3000, 1000 and 20000 by default), and the new call ceilings apply at once. Going back: restore both copies and run the v1.0 images.
- **From v0.9.1 to v1.0** (see the 0.9.1 → 1.0 part of migration.md): `docker compose pull && docker compose up -d`, with no compose change and no new variable. The main database is unchanged (schema 6). The AI database moves from schema 3 to 4 (backup `xexam-ai-schema3-<date-time>.db` in `xexam_ai_data`, written before the change; the copy must fit in the free disk space). The new per-user AI request caps (5 a minute, 20 an hour, 100 a day) and the answer length (1000 characters) apply at once, administrators included. Going back: restore the AI copy and run the v0.9.1 images; the main database needs no restore.
- **From v0.8** (section v0.8 → v0.9 of migration.md): `docker compose pull && docker compose up -d`, with no compose change and no new variable. The main database moves from schema 5 to 6 (backup `xexam-schema5-<date-time>.db` in `xexam_data`) and the AI database from schema 2 to 3 (backup `xexam-ai-schema2-<date-time>.db` in `xexam_ai_data`). Everything else stays as it was; the AI+ study features appear for accounts with the AI+ feature at once, with nothing to set up. Going back: the main database needs no restore, the AI database does (below).
- **From v0.7.5 or v0.7** (section 1 of migration.md): **get the new `docker-compose.yml`** (the service `ai-service` with the third image `xexam-ai-service`, the volumes `xexam_ai_data` and `xexam_ai_auth`, the network `egress`); schema v4 → v6, backup `xexam-schema4-<date-time>.db`; the AI database is created new (schema 3). AI stays off until an administrator sets it up. With the old compose file everything but AI works: **AI settings** then opens and says that ai-service is not running (with the hint to use the new compose file), and the AI+ feature switches in User management are hidden.
- **From v0.6** (section 2 of migration.md): schema v3 → v6, backup `xexam-schema3-<date-time>.db`, WAL mode, then the retirement of the old-layout questions. Get the new `docker-compose.yml` as well: it adds ai-service, no longer sets a fixed default time zone (it follows the host, section 3.1), limits the container logs (section 8) and passes `XEXAM_SQLITE_JOURNAL`, `XEXAM_COOKIE_SECURE`, `XEXAM_LOG` and the AI variables when `.env` sets them. If your earlier timestamps were written in a zone other than the host's, set that zone as `TZ` in `.env` so new records continue in it. No variable has to be added.
- **From v0.5 or v0.5.1** (section 3 of migration.md): schema v2 → v6 in one step, backup `xexam-schema2-<date-time>.db`. Sign-in is new: sign in with `admin` / `admin`, which now owns all earlier data.
- **From v0.4** (section 4 of migration.md): schema v1 → v6 in one step, backup `xexam-schema1-<date-time>.db`. Since v0.5.1 the images come from Docker Hub (`docker.io/yuminspace/…`, public, no login) instead of `ghcr.io`: replace your `docker-compose.yml` with the new one (or change its two `image:` lines to `docker.io/yuminspace/xexam-backend:latest` and `docker.io/yuminspace/xexam-frontend:latest`). For a source build, the compose files are now in `docker/`: move a `.env` at the repository root to `docker/.env`.

After the upgrade, `/api/info` shows the version you pulled (`"version": "…"`). Later starts do not migrate again; the retirement of old-layout questions writes nothing when there is nothing left to retire. **Rolling back** means restoring the copy from `backups/` and running the older images (from v0.9 to v0.8 only the AI database needs its copy: a v0.8 backend opens the schema-6 main database as it is, while a v0.8 ai-service refuses the schema-3 AI database and everything AI wrote after the upgrade is lost with the restore); never run an older version on the migrated database for longer than an emergency. The exact commands are in [migration.md](migration.md); the background is in section 6 of [database.md](database.md).

### v3.8 notes: backups, disk and clocks

- **Change your backup script** if it copies the database files of a running server (section 5).
- **Unused room goes back to the disk**: when more than 64 MB and more than half of `xexam.db` are unused (after deleting banks with pictures), the backend compacts the file once at its start, before it answers. That needs free room of about twice the data that is left; if there is not enough, the log has a warning and everything works as before (section 2 of [database.md](database.md)).
- **Old copies**: after an upgrade the backend log says how much room the copies in `/data/backups/` take when there is more than one. Nothing is deleted by itself.
- **Clocks** (only with the services on different machines, section 12): the backend and ai-service machines must agree on the time to within 60 seconds. Otherwise every AI request ends with 503 `ai.backendDown`; since v3.8 the ai-service log names the cause: `refused an identity statement because of its time (off by <n> s): the clocks of the backend and ai-service machines must agree`.
- **Your own Nginx configuration** in the frontend image, if you replaced it: take over the new body limits, above all the 1 MB location for `/api/attempt` and `/api/study/saved`, and `client_max_body_size 0` in `/_ai_auth` if your general limit is smaller than 20 MB.

### v3.7 notes: large uploads, memory and disk

- **A reverse proxy in front of Xexam** must allow a body of 80 MB on `/api/upload`, or it refuses large workbooks with 413 before they reach Xexam (Nginx: `client_max_body_size 80m;`). The Nginx inside Xexam already does. Cloudflare allows 100 MB on its Free and Pro plans.
- **Memory.** Nginx holds a running upload in `/tmp`, which is in memory (tmpfs). The backend then reads the file and keeps the pictures until the import is confirmed, cancelled or 30 minutes old; all open previews together may hold about 192 MB. One workbook of about 80 MB needs about 250 MB in all three containers together, two at the same time about 560 MB. These are estimates from a test on one machine; yours can differ. Small workbooks need far less.
- **`/tmp` of the frontend container** has no size limit of its own in the compose files, so it may use up to half of the machine's memory. If you give it a size, allow 80 MB for every upload that may run at the same time. Nginx accepts at most 4 at a time from one address and 6 from all addresses together, so 480 MB is enough for them; add 20 MB for every file import with AI.
- **Disk.** The pictures are in `xexam.db`, so the database and every copy in `backups/` grow by their size (section 4.18 of [database.md](database.md)).

### v3.4 notes: upgrade the three images together

- **Same version for all three images**: pull and start `xexam-frontend`, `xexam-backend` and `xexam-ai-service` of the same release (`docker compose pull && docker compose up -d` does that). v3.4 has no schema change and no new variable.
- **A new ai-service with an older backend**: the category an administrator chose for an AI import or AI generation is sent to the backend with the new bank. A backend older than v3.4 refuses that key; ai-service then logs one INFO line and saves the bank again without it, so the bank is created uncategorised. Upgrade the backend to keep the chosen category.
- **The activity log of a database from an early release**: if the backend log of v3.1.1 to v3.3 showed `activity log retention failed` with `no such index: idx_activity_prune`, the database lacks that index. At its first start v3.4 adds every missing activity log index (no schema change, no backup copy), and the hourly clean-up runs again: its first run can remove many rows at once, the rows over the 500 000-row cap and refused sign-ins older than 90 days (the log says `activity log: removed <n> old rows`). Section 6.6 of [database.md](database.md).

### v1.1 notes: the import upload, memory and settings

- **The upload route**: Nginx accepts a body of up to 20 MB on `/api/ai/import/upload` only, and the rest of `/api/ai/` keeps its small limit. A reverse proxy in front of the stack must allow the same size on that path, or the upload is refused with 413 before it reaches Xexam.
- **Memory**: ai-service may hold up to four 20 MB uploads at once (one per user at a time), plus one extraction child. The child is stopped by a watchdog at 768 MiB. The child is the same binary, so the image does not change.
- **Temporary files**: Nginx keeps an upload body in its temporary directory on tmpfs (RAM) while the request runs. The extraction child works in `/tmp`, which is tmpfs in the compose file.
- **Settings**: there is no new environment variable. The import size, the questions per import and the call limits are set in **AI settings › AI banks**.
- **Time zone**: the daily generation quota resets at 0:00 in the time zone of ai-service (its `TZ` setting; example `TZ=UTC`).


## 7. Health checks and stopping

- `xexam-frontend`: `GET /healthz` (it does not go through the Host allow-list). `xexam-backend`: `xexam-backend healthcheck` (inside the container it requests itself with `Host: 127.0.0.1`). `ai-service`: `xexam-ai-service healthcheck` (it asks its own `GET /healthz` on 127.0.0.1, which needs neither the backend nor the provider; every 30 seconds). The backend's check has a start period of 10 minutes (v3.8): failures in that time do not count, because an upgrade of a big database runs before the port opens; the first success ends it. Nginx and ai-service start only after the backend is healthy (`depends_on`); Nginx does not wait for ai-service.
- When the backend is down or restarting, Nginx does not exit; `/api/` just returns a JSON 502 for a while (`后端暂时连不上`, "the backend is temporarily unreachable") and recovers automatically once the backend is back. AI requests then get 503 `ai.backendDown`.
- When ai-service is absent, stopped or unhealthy, `/api/ai/*` returns a JSON 502 `ai.unavailable`, AI Chat leaves the menu (opened by its address it says only that AI is not available right now; only administrators see that ai-service is not connected), the AI+ feature switches in User management disappear (turning one on or off is refused with 409 `ai.serviceOff` and nothing changes; stored switches are kept) and **AI settings** opens with a status panel that names the cause. How the backend knows: ai-service reports to it every 25 seconds (the heartbeat, section 5 of [architecture.md](architecture.md)); after 60 seconds without a report ai-service counts as not connected, at once when it was stopped normally. The panel checks again every 10 seconds, and the page returns to normal by itself shortly after ai-service is back (it reports as soon as it starts); everything else works all the time.
- `docker compose stop`: the backend exits gracefully within 8 seconds (Docker waits up to 15); an import transaction either finishes committing or is rolled back. Then it runs the WAL checkpoint, so everything is in `xexam.db` and `xexam.db-wal` is empty (the log says `WAL checkpoint at shutdown: everything is in xexam.db, the -wal file is empty`). After a crash or a `docker kill` the `-wal` file stays; SQLite applies it at the next start, nothing committed is lost.
- `docker compose stop` for ai-service: every answer being written ends and is saved with its text so far within 8 seconds (since v3.8 the chat says that the service was restarted, before it said **Stopped**), then it sends its last "stopping" report (so the backend shows it as stopped at once) and its last log lines (each at most 2 seconds) and checkpoints its database. An answer cut off by a crash is marked as interrupted at the next start.

## 8. Resources and images

| | |
|---|---|
| `xexam-frontend` | nginx-unprivileged + static files (the changelog for the About page is part of them); listens on 8080; read-only root filesystem |
| `xexam-backend` | a single statically linked executable + tzdata (UTC `/etc/localtime` as a fallback) + `/VERSION`; uid 10001; read-only root filesystem, only `/data`, `/link` and `/tmp` are writable |
| `ai-service` | a single statically linked executable + tzdata + `/VERSION`; uid 10001; read-only root filesystem, only its `/data` and `/tmp` are writable (`/link` read only); listens on 8766 inside the network, no published port |
| Networks | `internal` (backend, ai-service and Nginx, no access to the outside network), `public` (Nginx only), `tunnel` (Nginx and the optional `cloudflared`) and `egress` (ai-service and `cloudflared`: outbound internet) |
| Container logs | logging driver `json-file` with `max-size: 10m` and `max-file: 3` for each container, so Docker keeps at most about 30 MB of log per container (without a limit Docker keeps container logs forever) |

## 9. Logs: the System log page and `docker compose logs`

There are two places to read what the backend logged. Both show the same lines, filtered by the same `XEXAM_LOG` (default `info`). ai-service logs to its own container log (`docker compose logs ai-service`, filtered by `XEXAM_AI_LOG`) and also sends its lines to the backend, where the System log shows them with the prefix `AI: ` (not the backend's `docker compose logs backend`).

| | **System log** (menu, administrators only) | `docker compose logs backend` |
|---|---|---|
| Where | In the app, page `#/logs`, read every 2 seconds while it is open (longer after failed reads, at most every 10 seconds) | On the server |
| How much | The last **2000** lines since the backend last started | Everything Docker still keeps: up to 3 files of 10 MB, across restarts |
| After a restart | Empty again (kept in memory only, never in the database) | Kept |
| Also | Level filter, search, **Pause** / **Resume**, **Jump to latest** | The Nginx access and error log: `docker compose logs frontend` (since v0.9 the access log shows each request's path without its query string) |

The Compose service is called `backend` (its container `xexam-backend`), so the page's note says: run `docker compose logs backend` on the server, in the folder of the compose file, or without Compose `docker logs xexam-backend`. In a clone, add `-f docker/docker-compose.yml` (or `-f docker/docker-compose.build.yml`) when you run it from the repository root.

What the log contains: the start-up lines (version, data directory, journal mode, allowed hosts, the AI link, the reminder about the default password, the upgrade lines and the questions retired because of an old Excel layout), sign-ins and account changes by username (`user "admin" signed in`, `user "admin" updated user "alex"`; a name typed at sign-in that has no account is never logged), refused uploads and writes, warnings and errors. It never contains passwords, session tokens, cookie values, confirmation codes or question text. Requests rejected by the Host / Origin check, failed sign-ins and locks of usernames without an account are logged once and then summed up at most once a minute, so nobody can push the other lines out of the 2000 without signing in. Details: section 8 of [security.md](security.md).

ai-service's lines: its start (`Xexam AI service 0.9.1 listening on 0.0.0.0:8766`, `AI database: /data/xexam-ai.db (journal: wal)`, the encryption key source), the link (`AI link: connected to the main service`, written once per connection, and `AI link: lost the main service` when it breaks, so a long outage is one pair of lines and not one line per retry), every change of the AI settings and the safety limits by an administrator, tests, the **AI+ feature** switch, an administrator's Pause and Resume (the lines still read `AI function turned off for user "sam" by admin "admin"`, and `… turned on …`), a schema upgrade of the AI database with the name of its backup copy (`Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`, for every schema-1 or schema-2 database; reopening writes nothing), the retention's total (`AI retention: deleted N chats older than D days`), a hint withheld because it gave the answer away (`AI hint withheld because it gave the answer away (user "sam")`, at most one line a minute, then `N more AI hints were withheld since the last report`, never any text) and an answer of the backend's study routes that could not be read (`AI link: an answer of /internal/ai/question could not be read`, at most one line a minute), failed AI calls (`AI call failed for user "sam": ai.up.rateLimit (HTTP 429)`, at most one line per reason a minute), the retention, the removal of deleted users' data, and the audit lines of administrators viewing or clearing users' AI data. They never contain keys, the internal token, prompts, answers, chat titles, memory notes, question texts, session keys or record times. The heartbeat writes no lines. While the backend cannot be reached, ai-service keeps up to 500 lines and sends them later, starting with `<n> AI log lines were dropped while the main service was unreachable` when it had to drop some; audit lines are never dropped.

## 10. First start, accounts and recovery

- After installing or upgrading, open Xexam and sign in with `admin` / `admin`, then choose your own password right away; until then anyone who can open the page can use the default password. While an administrator still has it, the sign-in page names that account, and each start of the backend prints a reminder (`docker compose logs backend`).
- Add the other people under **User management** (menu, administrators only), and choose which question banks each of them sees. A user with the **Bank manager** permission can import banks and update or delete their own.
- **AI** is off after installing: set it up in **AI settings** (section 3.4 and section 17 of [usage.md](usage.md)), then turn on the **AI+ feature** in **User management** for the users who may use AI Chat (those switches appear only while ai-service is connected and the AI+ feature is on in AI settings). On a fresh install the status line of AI settings starts with **Connection not set**. Free mode, which only administrators can switch on for a user, is in **AI settings** under **AI+ users**; it needs no setup here.
- **Locked out of the password**: `docker compose exec backend xexam-backend reset-password admin` (without Compose: `docker exec xexam-backend xexam-backend reset-password admin`) prints a new temporary password, enables the account, signs it out everywhere and asks for a new password at the next sign-in. It works while the server runs.
- **Locked out by wrong passwords**: a sign-in lock lives in the backend's memory, so `reset-password` (another process) cannot lift it. Another administrator can press **Unlock** in User management, or restart the backend: `docker compose restart backend`.
- Behind Cloudflare Access you sign in twice (Access, then Xexam). Plain HTTP on your own network works: the session cookie gets `Secure` only when the page is opened over `https://`. `XEXAM_COOKIE_SECURE=1` (section 3) forces `Secure` always; set it only if the browser always reaches Xexam over HTTPS.

## 11. Releasing

On a push to `main`, [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) first runs the version, changelog and docs check, then five check groups (frontend, backend, ai-service, Nginx and full stack, arm64). Only if all of them pass does it publish the three images `xexam-frontend`, `xexam-backend` and `xexam-ai-service` (amd64 + arm64) to Docker Hub (`docker.io/yuminspace/`, public) and, as a public mirror, to `ghcr.io/yumin-space/`, both tagged `latest`, `v<CODE_VERSION>` and `sha-<commit>`, and create the matching GitHub Release (its notes list the Docker Hub pull commands first). Last, it records the release: `RELEASE_VERSION` in `VERSION` and the release badge of the READMEs, committed by the bot on `main` (and on `dev` when it can be fast-forwarded). Pushes to `dev` and pull requests into `main` run the same checks and never publish. Details: section 8 of [development.md](development.md).

Docker Hub needs two repository secrets, `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (an access token with **Read & Write**), and optionally the repository variable `DOCKERHUB_NAMESPACE`; without the secrets, or if `docker/docker-compose.yml` does not name the Docker Hub images of that namespace, the publish job stops before it pushes anything. On ghcr.io, the first time a new image name is published (for example `xexam-ai-service` with v0.8), add this repository under **Manage Actions access** in the GitHub package settings with the role **Admin**, otherwise the push is rejected (`permission_denied: write_package`). The Docker Hub token must be able to write to every one of the three repositories.

## 12. Running the services on different machines (v1.9)

By default the three services run on one host. When you want the frontend, the backend and ai-service on different machines (for example the frontend on a small edge machine, the databases on a machine you trust more), use the per-machine compose files. Nothing changes for a single host: [`docker-compose.yml`](../../docker/docker-compose.yml) is the same as before.

```
browser ──> frontend machine (Nginx, public side)
              ├─ /api/    ──> backend machine    (XEXAM_BACKEND_UPSTREAM, for example http://10.0.0.2:8765)
              └─ /api/ai/ ──> asks the backend first (/internal/ai/auth), then ai-service machine (XEXAM_AI_UPSTREAM, for example http://10.0.0.3:8766)
ai-service machine ──> backend machine   (XEXAM_AI_BACKEND_URL: the state report and the checks it needs)
```

The backend never calls ai-service: the frontend asks the backend to check every AI request, and ai-service reports to the backend, so ai-service needs to reach the backend machine and the backend machine needs no address of ai-service. The two databases stay apart: `xexam_backend_data` is mounted only on the backend machine, `xexam_ai_data` only on the ai-service machine.

### 12.1 Steps

1. **Choose private addresses**, for example frontend `10.0.0.1`, backend `10.0.0.2`, ai-service `10.0.0.3`, on a private network (a VPN, a VLAN or a closed LAN), or put a TLS terminator that keeps the `Host` header unchanged in front of the backend and ai-service and use `https://` upstreams.
2. **Pick the token once**: `openssl rand -hex 32`. The same value goes into `XEXAM_INTERNAL_TOKEN` on the backend and ai-service machines.
3. **Backend machine**: copy [`docker-compose.backend.yml`](../../docker/docker-compose.backend.yml) and a `.env` with `XEXAM_BACKEND_BIND=10.0.0.2:8765`, `XEXAM_FRONTEND_PEERS=10.0.0.1`, `XEXAM_INTERNAL_TOKEN=...` and `XEXAM_ALLOWED_HOSTS=<the host name browsers use>` (Nginx forwards the Host unchanged, and the check happens here); `docker compose -f docker-compose.backend.yml up -d`.
4. **ai-service machine**: [`docker-compose.ai-service.yml`](../../docker/docker-compose.ai-service.yml) with `XEXAM_AI_BIND=10.0.0.3:8766`, `XEXAM_AI_BACKEND_URL=http://10.0.0.2:8765`, `XEXAM_FRONTEND_PEERS=10.0.0.1` and the same `XEXAM_INTERNAL_TOKEN`.
5. **Frontend machine**: [`docker-compose.frontend.yml`](../../docker/docker-compose.frontend.yml) with `XEXAM_BACKEND_UPSTREAM=http://10.0.0.2:8765` and `XEXAM_AI_UPSTREAM=http://10.0.0.3:8766` (both required), the usual `XEXAM_BIND`, and, when a proxy or tunnel sits in front, `XEXAM_TRUSTED_PROXIES` (section 3.5). Set `XEXAM_NGINX_RESOLVER` only when the upstreams are host names that Docker's resolver cannot answer.
6. Each machine needs only its own lines of `.env`; [`.env.example`](../../docker/.env.example) has a commented block for all of them. A missing required value stops `docker compose` with a message that names the variable.

### 12.2 Security notes

- **Bind to a private address, never `0.0.0.0`.** `XEXAM_BACKEND_BIND` and `XEXAM_AI_BIND` are required and should be the machine's private address. Docker publishes ports around `ufw` and `firewalld`, so the host firewall does not protect a published port: the peer list is the check that counts.
- **`XEXAM_FRONTEND_PEERS` on both services.** Without it any machine that can reach the port could forge `X-Real-IP` / `X-Geo-*` and reach `/internal/ai/auth`. With it, other peers get `404`, and the forwarded headers are believed only from the listed addresses. The refusal is logged about once a minute, with the path and never the query: `refused a request from <ip>: the address is not in XEXAM_FRONTEND_PEERS`. Docker Desktop and the userland proxy may show the Docker gateway address instead of the real peer; list that address as well when you see it in the refusal line.
- **Traffic between the machines is plain `http://` unless you add TLS.** Keep it on a private network, or terminate TLS in front of the backend and ai-service (a reverse proxy that keeps the `Host` header) and use `https://` for `XEXAM_BACKEND_UPSTREAM`, `XEXAM_AI_UPSTREAM` and `XEXAM_AI_BACKEND_URL`.
- **Allowed hosts on the backend machine.** The Host / Origin guard runs in the backend, on the backend machine: set `XEXAM_ALLOWED_HOSTS` (and `XEXAM_ALLOWED_ORIGINS` when needed) there, as in section 4.
- **The token** is required on both machines (`XEXAM_INTERNAL_TOKEN_REQUIRED=1` in the files); treat it like a password. ai-service can read study data with it (section 11 of [security.md](security.md)), so run it only on a machine you trust.
- **Clocks**: keep both machines synchronised (NTP); more than 60 seconds apart, every AI request is refused (the v3.8 notes in section 6).
- **Limitation**: in this layout the backend machine has outbound access to the internet like any other (for the optional IP-location lookup); only ai-service talks to AI providers.
- **Notifications (v3.1)** use the existing link: ai-service pulls the finished push jobs from the backend through `XEXAM_AI_BACKEND_URL` (`/internal/ai/push/next` and `/push/result`, with the internal token), so there is nothing new to configure. The jobs hold encrypted bodies and signed headers, never a key. The push key (`push-vapid.key`, or `XEXAM_PUSH_VAPID_KEY`) stays on the backend machine; the machine that runs ai-service needs internet access to the push services (section 3.6) and nothing else changes.

### 12.3 Moving the data volumes

To move an existing single-host installation: stop it, back up as in section 5, create the volumes on the new machines **empty** (an unwanted file already in the target volume would be mixed in), copy `xexam_backend_data` to the backend machine and `xexam_ai_data` (which holds `xexam-ai.db`, `secret.key` and `backups/`) to the ai-service machine, then start the three machines. `xexam_ai_auth` is not needed any more (the token comes from the environment). If you had set `XEXAM_AI_SECRET_KEY`, set it on the ai-service machine too.

### 12.4 Checking it

- `docker compose -f <file> config -q` on each machine checks the file and its required values.
- Open the app and sign in; open **AI settings** as an administrator: the AI service shows as connected once its state report reaches the backend (`AI link: connected to the main service` in the ai-service log).
- The backend log has no `refused a request from` line while only the frontend machine talks to it.
