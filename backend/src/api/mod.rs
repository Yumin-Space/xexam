//! HTTP routes. **Interface contract (do not change signatures).**
//!
//! `build_router(state)` returns the complete `axum::Router`, shared by `main.rs` and the integration tests (`tower::ServiceExt::oneshot`).
//! Behavior follows `docs/zh-CN/history/audit/api-contract.md` and `tests/baseline/golden/`.
//!
//! Guard order (identical to the old version, item by item): Host → (POST only) Origin → path / Content-Type → size → JSON parsing → routing.
//! That is why this does not use axum's `route()` but a single dispatch function: it gives us full control over the order of 404 / 405 / 415.
//!
//! v0.5 routes (same guards): `GET /api/banks`, `GET /api/records`, `GET /api/record?id=`, `GET /api/settings`,
//! `POST /api/banks/delete`, `POST /api/records/delete`, `POST /api/settings`, `POST /api/settings/reset`; `POST /api/upload`
//! takes the optional header `X-Bank-Target`. Contract: `docs/en/api.md`.
//!
//! v0.6: sign-in. The guard order becomes Host → (POST only) Origin → **session** → path / Content-Type → size → JSON → routing.
//! The session check is [`auth::authorize`], called right here in the dispatch function for every GET / HEAD / POST before any
//! body is read, against the route table [`auth::ROUTES`]; a path that is not in the table needs a session too. Study records,
//! statistics and settings are read and written for the signed-in user only (their id comes from the session, never from the
//! request).
//!
//! v0.6.5: every route that reads shared bank data or writes into a bank builds the request's [`Viewer`] ([`auth::viewer`])
//! and calls the engine's `*_as` methods: a plain user reads only the banks they may see (`/api/bank`, `/api/banks`, the
//! statistics of `/api/progress`, the questions `/api/attempt` may count, the question text of `/api/record`), and a bank
//! manager imports, updates and deletes only the banks they own. Each uploader has their own pending import.
//!
//! v0.7: `GET /api/logs?after=<seq>&boot=<id>` (administrators only) returns the recent log lines kept in memory (see `crate::logs`).
//! Only the six-column layout may be imported: `POST /api/upload` (a new bank or an update) and `POST /api/import/confirm`
//! refuse a 3- or 4-column workbook with 400 `MSG_OLD_LAYOUT` before anything is staged or written
//! ([`services::check_layout`]; [`Inner::old_layouts`] is the test-only way around it).
//!
//! v0.8: every path that starts with `/internal/` goes to [`internal::dispatch`] first, before the Host guard and without the
//! session layer: the auth step of the AI routes and the token routes the AI service calls (see `api::internal`). The
//! `/api/*` routing above is unchanged.
use crate::activity::{Actor, Entry};
use crate::config::{Config, MAX_JSON, MAX_UPLOAD};
use crate::error::{AppError, DbError};
use crate::export;
use crate::models::{setting_valid, ImportTarget, ParsedWorkbook, Viewer, SETTING_KEYS};
use crate::security::body::{self, BodyError};
use crate::security::{clean_filename, latin1, py_int_str, py_strip, strip_ctrl, truncate_chars};
use crate::services::{self, Engine, PendingStore};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderName, Method, StatusCode};
use axum::response::Response;
use axum::Router;
use percent_encoding::percent_decode_str;
use serde_json::{json, Value};
use std::any::Any;
use std::sync::Arc;
use std::time::Duration;

pub mod activity;
pub mod attempt;
pub mod auth;
mod categories;
mod devices;
pub mod guard;
pub mod internal;
mod internal_gen;
mod internal_study;
pub mod json;
mod push;
pub mod response;
mod saved;

use auth::Authed;
use json::{parse_py_json, PyVal};
use response::{
    error_json, error_response, json_resp, method_not_allowed, text_resp, MSG_BAD_REQUEST,
    MSG_BAD_SETTINGS, MSG_BAD_TARGET, MSG_BANK_NOT_FOUND, MSG_RECORD_NOT_FOUND,
};

#[derive(Clone)]
pub struct AppState(pub Arc<Inner>);

pub struct Inner {
    pub cfg: Config,
    /// The real database handle. Handlers access the database only through `engine`; it is kept here for `main.rs` (shutdown, subcommands).
    pub store: Arc<crate::database::Store>,
    pub pending: PendingStore,
    /// Maximum number of uploads parsed at the same time (see `services::PARSE_CONCURRENCY`)
    pub parse_gate: Arc<tokio::sync::Semaphore>,
    /// Present only with `--allow-shutdown`
    pub shutdown: Option<tokio::sync::mpsc::Sender<()>>,
    /// Single entry point for the parser and the database. Production uses `RealEngine`; tests use a fake implementation.
    /// (Accounts and sessions always use `store` directly.)
    pub engine: Arc<dyn Engine>,
    /// At most `auth::HASH_CONCURRENCY` Argon2 operations at a time
    pub hash_gate: Arc<tokio::sync::Semaphore>,
    /// Failed sign-ins (in memory)
    pub throttle: crate::auth::LoginThrottle,
    /// Unix time of the last purge of expired sessions (0 = not yet in this process)
    pub last_session_purge: std::sync::atomic::AtomicI64,
    /// Password hashes that still verify against the default password `admin`, found once at startup
    /// ([`auth::find_default_admin_hashes`]); unset = none known (tests that do not set it)
    pub default_admin_hashes: std::sync::OnceLock<Vec<String>>,
    /// The recent log lines served by `GET /api/logs` (the process-wide buffer fed by the tracing layer, or a test's own)
    pub logs: Arc<crate::logs::LogBuffer>,
    /// Requests rejected by the Host / Origin guard, logged at most about one line a minute (see [`crate::logs::BurstLog`])
    pub rejections: crate::logs::BurstLog,
    /// Failed sign-ins (wrong password, unknown or disabled user), logged in the same way
    pub failed_sign_ins: crate::logs::BurstLog,
    /// Locks of usernames without an account (anyone can start one per made-up name), logged in the same way; locks of
    /// accounts are logged one by one (their number is bounded by the accounts)
    pub name_locks: crate::logs::BurstLog,
    /// v0.7: whether uploads of the old 3- / 4-column layouts are refused. Always [`services::OldLayouts::Refuse`] in
    /// production ([`AppState::new`]); only test code builds a state with `AllowForTests` (the golden suites replay the
    /// reference implementation's 3-column imports).
    pub old_layouts: services::OldLayouts,
    /// v0.8: the link with the AI service: the internal token once `serve` loaded it (none by default: the link is off) and
    /// the rate limit of the log line about refused internal requests (see [`internal::AiLink`])
    pub ai_link: internal::AiLink,
    /// v1.3: the write side of the activity log (one queue, one writer task)
    pub activity: crate::activity::Sink,
    /// v1.3: in-memory gates that keep requests read-only (session touch, last-active minute, cookie re-send)
    pub gates: crate::auth::SessionGates,
    /// v3.1: web push state in memory (the VAPID key, courier presence, the wake-up of the courier's long poll)
    pub push: crate::push::Push,
}

impl AppState {
    pub fn new(
        cfg: Config,
        store: Arc<crate::database::Store>,
        engine: Arc<dyn Engine>,
        shutdown: Option<tokio::sync::mpsc::Sender<()>>,
    ) -> AppState {
        Self::new_with_logs(cfg, store, engine, shutdown, crate::logs::global())
    }

    /// Same as [`AppState::new`], with the log buffer that `GET /api/logs` reads (tests pass their own).
    pub fn new_with_logs(
        cfg: Config,
        store: Arc<crate::database::Store>,
        engine: Arc<dyn Engine>,
        shutdown: Option<tokio::sync::mpsc::Sender<()>>,
        logs: Arc<crate::logs::LogBuffer>,
    ) -> AppState {
        let activity = crate::activity::Sink::new();
        // The writer needs a runtime; a state built outside one (a few unit tests) simply has no writer
        if tokio::runtime::Handle::try_current().is_ok() {
            activity.start(store.clone());
        }
        AppState(Arc::new(Inner {
            cfg,
            store,
            pending: PendingStore::new(),
            parse_gate: Arc::new(tokio::sync::Semaphore::new(services::PARSE_CONCURRENCY)),
            shutdown,
            engine,
            hash_gate: Arc::new(tokio::sync::Semaphore::new(crate::auth::HASH_CONCURRENCY)),
            throttle: crate::auth::LoginThrottle::default(),
            last_session_purge: std::sync::atomic::AtomicI64::new(0),
            default_admin_hashes: std::sync::OnceLock::new(),
            logs,
            rejections: Default::default(),
            failed_sign_ins: Default::default(),
            name_locks: Default::default(),
            old_layouts: services::OldLayouts::Refuse,
            ai_link: Default::default(),
            activity,
            gates: Default::default(),
            push: crate::push::Push::new(),
        }))
    }
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .fallback(dispatch)
        .layer(tower_http::catch_panic::CatchPanicLayer::custom(
            panic_response as fn(Box<dyn Any + Send>) -> Response,
        ))
        .with_state(state)
}

/// v3.8: drops expired upload previews once a minute (a closed tab cancels nothing, and one can hold 190 MB). Runs until the
/// caller aborts it.
pub fn spawn_preview_purge(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(60));
        every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            every.tick().await;
            let n = state.0.pending.purge_expired();
            if n > 0 {
                tracing::info!("dropped {n} expired upload preview(s)");
            }
        }
    })
}

fn panic_response(_err: Box<dyn Any + Send>) -> Response {
    tracing::error!("a request handler panicked");
    error_json(
        StatusCode::INTERNAL_SERVER_ERROR,
        response::MSG_INTERNAL,
        false,
    )
}

/// Upper limit on the request body that is read and discarded on the client's behalf when rejecting early (403 / 415).
const DRAIN_CAP: usize = MAX_UPLOAD + 65536;

fn hdr(headers: &HeaderMap, name: &HeaderName) -> Option<String> {
    headers.get(name).map(|v| latin1(v.as_bytes()))
}

/// Content-Length from the request headers: missing / empty / not a number → None (count the bytes actually received).
fn declared_length(headers: &HeaderMap) -> Option<i128> {
    let v = headers.get(header::CONTENT_LENGTH)?;
    py_int_str(&latin1(v.as_bytes()))
}

fn safe_path(p: &str) -> String {
    truncate_chars(&strip_ctrl(p), 80)
}

/// A bank / record id written as text (header `X-Bank-Target`, query `id=`): 1 to 18 ASCII digits.
fn id_from_text(s: &str) -> Option<i64> {
    if (1..=18).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) {
        s.parse().ok()
    } else {
        None
    }
}

/// `X-Bank-Target`: absent → the legacy bank; `new` (trimmed, case-insensitive) → a new bank; an id → that bank;
/// anything else → `None` (400).
fn bank_target(headers: &HeaderMap) -> Option<ImportTarget> {
    let Some(raw) = hdr(headers, &HeaderName::from_static("x-bank-target")) else {
        return Some(ImportTarget::Legacy);
    };
    let v = raw.trim_ascii();
    if v.eq_ignore_ascii_case("new") {
        return Some(ImportTarget::New);
    }
    id_from_text(v).map(ImportTarget::Bank)
}

/// The `id` of `/api/record?id=<int>`: exactly one `id` parameter (names and values percent-decoded), whose value is an id.
fn query_id(query: Option<&str>) -> Option<i64> {
    let mut found: Option<String> = None;
    for pair in query?.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if percent_decode_str(k).decode_utf8_lossy() == "id" {
            if found.is_some() {
                return None;
            }
            found = Some(percent_decode_str(v).decode_utf8_lossy().into_owned());
        }
    }
    id_from_text(&found?)
}

/// The `after` of `/api/logs?after=<seq>`: absent → `None`; present exactly once with 1 to 19 ASCII digits (a `u64`) →
/// that number; anything else (empty, not a number, repeated) → 400.
fn query_after(query: Option<&str>) -> Result<Option<u64>, AppError> {
    match query_once(query, "after")? {
        None => Ok(None),
        Some(s) if (1..=19).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) => {
            s.parse().map(Some).map_err(|_| bad_request())
        }
        Some(_) => Err(bad_request()),
    }
}

/// The value of `key` in `query` (percent-decoded): `Ok(None)` when absent, 400 when it appears more than once.
fn query_once(query: Option<&str>, key: &str) -> Result<Option<String>, AppError> {
    let mut found: Option<String> = None;
    for pair in query.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if percent_decode_str(k).decode_utf8_lossy() == key {
            if found.is_some() {
                return Err(bad_request());
            }
            found = Some(percent_decode_str(v).decode_utf8_lossy().into_owned());
        }
    }
    Ok(found)
}

/// The `boot` of `/api/logs?after=<seq>&boot=<id>` (the log buffer id the client last saw): absent → `None`; present once
/// with 1 to 64 characters of `A-Z a-z 0-9 _ -` → that id; anything else → 400.
fn query_boot(query: Option<&str>) -> Result<Option<String>, AppError> {
    match query_once(query, "boot")? {
        None => Ok(None),
        Some(s)
            if (1..=64).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') =>
        {
            Ok(Some(s))
        }
        Some(_) => Err(bad_request()),
    }
}

fn bad_request() -> AppError {
    AppError::BadRequest(MSG_BAD_REQUEST.to_string())
}

/// An id in a JSON body: must be an integer (a bool is not). `Ok(None)`: an integer outside the id range, which cannot exist.
fn body_id(v: Option<&PyVal>) -> Result<Option<i64>, AppError> {
    match v {
        Some(PyVal::Int(i)) => Ok(i64::try_from(*i).ok()),
        _ => Err(bad_request()),
    }
}

/// An optional bool flag in a JSON body: absent → false; present but not a bool → 400.
fn body_flag(v: Option<&PyVal>) -> Result<bool, AppError> {
    match v {
        None => Ok(false),
        Some(PyVal::Bool(b)) => Ok(*b),
        Some(_) => Err(bad_request()),
    }
}

/// Moves `value[key]` out (`null` when missing).
fn take_key(value: &mut Value, key: &str) -> Value {
    value.get_mut(key).map(Value::take).unwrap_or(Value::Null)
}

async fn blocking<T, F>(f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, DbError> + Send + 'static,
{
    match tokio::task::spawn_blocking(f).await {
        Ok(Ok(v)) => Ok(v),
        Ok(Err(DbError::NoUser)) => {
            // Deleted or disabled while this request was running: answered like a missing session
            tracing::info!("write refused: the user no longer exists or is disabled");
            Err(AppError::Status(401, response::MSG_SIGN_IN_REQUIRED))
        }
        Ok(Err(DbError::QuestionsGone)) => {
            // An exam started before its question bank was deleted: nothing was saved
            tracing::info!("exam not saved: none of its questions exist any more");
            Err(AppError::Status(409, response::MSG_EXAM_QUESTIONS_GONE))
        }
        Ok(Err(DbError::NotBankOwner)) => {
            // A bank manager aimed at a bank they do not own: nothing was written
            tracing::info!("refused: the user may not manage that question bank");
            Err(AppError::Status(403, response::MSG_NOT_BANK_OWNER))
        }
        Ok(Err(DbError::AiBank)) => {
            // An Excel upload aimed at an AI-generated bank: nothing was written
            tracing::info!("refused: an AI-generated question bank is not updated from Excel");
            Err(AppError::BadRequest(
                response::MSG_AI_BANK_IMPORT.to_string(),
            ))
        }
        Ok(Err(DbError::SheetsAll)) => {
            Err(AppError::BadRequest(response::MSG_SHEETS_ALL.to_string()))
        }
        Ok(Err(DbError::AiBankSheets)) => Err(AppError::BadRequest(
            response::MSG_AI_BANK_SHEETS.to_string(),
        )),
        Ok(Err(e)) => {
            tracing::error!("database error: {e}");
            Err(AppError::Db(e))
        }
        Err(e) => {
            tracing::error!("database task failed: {e}");
            Err(AppError::Internal)
        }
    }
}

/// Logs a request rejected by the Host / Origin guard: the first one after a quiet minute at once, the rest summed up (see
/// [`crate::logs::BurstLog`]), so a flood of rejected requests cannot push the other lines out of the System log. `what` is
/// English (method, path and [`guard::Denial::log`]), never the Chinese text of the response.
fn note_rejection(st: &AppState, what: String) {
    if let Some(report) = st.0.rejections.note(std::time::Instant::now(), what) {
        guard::log_rejections(&report);
        st.0.activity.record(crate::activity::guard_entry(&report));
    }
}

/// The requests refused by the peer allow-list. Process-wide (one backend per process), so the shared `Inner` literal in the
/// test helpers stays unchanged.
static PEER_REFUSALS: std::sync::LazyLock<crate::logs::BurstLog> =
    std::sync::LazyLock::new(Default::default);

/// Logs a request refused by the peer allow-list (`XEXAM_FRONTEND_PEERS`), about one line a minute. Only the path is
/// logged, never the query.
fn note_peer_refusal(peer: Option<std::net::SocketAddr>, path: &str) {
    let ip = peer.map_or_else(
        || "unknown".to_string(),
        |p| crate::activity::normalize_ip(p.ip()).to_string(),
    );
    let what = format!(
        "a request from {ip}: the address is not in XEXAM_FRONTEND_PEERS ({})",
        safe_path(path)
    );
    if let Some(report) = PEER_REFUSALS.note(std::time::Instant::now(), what) {
        log_peer_refusals(&report);
    }
}

/// Reports the refusals after the last report line ([`auth::spawn_refusal_reports`] calls it once a minute).
fn flush_peer_refusals(now: std::time::Instant) {
    if let Some(report) = PEER_REFUSALS.flush(now) {
        log_peer_refusals(&report);
    }
}

fn log_peer_refusals(report: &crate::logs::BurstReport) {
    match report {
        crate::logs::BurstReport::One(w) => tracing::warn!("refused {w}"),
        crate::logs::BurstReport::Many { count, last } => tracing::warn!(
            "refused {count} request(s) from addresses that are not in XEXAM_FRONTEND_PEERS since the last report; the last one: {last}"
        ),
    }
}

async fn dispatch(State(st): State<AppState>, req: Request) -> Response {
    let (mut parts, body) = req.into_parts();
    // v1.3: decide once whether X-Real-IP / X-Geo-* may be believed (see `activity::apply_peer_rule`)
    let peer = parts
        .extensions
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|c| c.0);
    // v1.9: with XEXAM_FRONTEND_PEERS set, an unlisted non-loopback peer sees only the unknown-route answer. The token
    // routes (`/internal/*` except `/internal/ai/auth`) stay reachable: the AI service calls them on its own and proves
    // itself with the internal token. Forwarded headers are believed only from listed peers.
    let listed = st.0.cfg.frontend_peers.allows(peer);
    let token_route =
        parts.uri.path().starts_with("/internal/") && parts.uri.path() != "/internal/ai/auth";
    if !listed && !token_route {
        note_peer_refusal(peer, parts.uri.path());
        return text_resp(StatusCode::NOT_FOUND, "not found", false);
    }
    crate::activity::apply_peer_rule(&mut parts.headers, peer, st.0.cfg.behind_proxy && listed);
    // v0.8: the internal routes of the AI link, before the Host guard (see `internal`)
    if parts.uri.path().starts_with("/internal/") {
        return internal::dispatch(&st, &parts.method, parts.uri.path(), &parts.headers, body)
            .await;
    }
    let host = hdr(&parts.headers, &header::HOST);
    let cfg = &st.0.cfg;
    let path = parts.uri.path().to_string();
    let query = parts.uri.query().map(str::to_string);

    match parts.method {
        Method::GET | Method::HEAD => {
            let head_only = parts.method == Method::HEAD;
            // 1. Host
            if !guard::host_ok(cfg, host.as_deref()) {
                let seen = guard::seen_host(host.as_deref());
                note_rejection(
                    &st,
                    format!(
                        "{} {}: Host {:?} is not in the allowed list",
                        parts.method,
                        safe_path(&path),
                        seen
                    ),
                );
                return error_response(AppError::ForbiddenHost { seen }, head_only);
            }
            // 2. Session (the origin is passed for the cookie refresh rule; GETs from a browser normally have none)
            let origin = hdr(&parts.headers, &header::ORIGIN);
            let authed =
                match auth::authorize(&st, "GET", &path, &parts.headers, origin.as_deref()).await {
                    Ok(a) => a,
                    Err(e) => return error_response(e, head_only),
                };
            let if_none_match = hdr(&parts.headers, &header::IF_NONE_MATCH);
            let mut resp = match get_route(
                &st,
                &path,
                query.as_deref(),
                head_only,
                authed.as_ref(),
                if_none_match.as_deref(),
            )
            .await
            {
                Ok(r) => r,
                Err(e) => error_response(e, head_only),
            };
            auth::finish(&mut resp, authed.as_ref());
            resp
        }
        Method::POST => {
            let upload = path == "/api/upload";
            let work = post(st, parts.headers, host, path, body);
            // An upload nobody waits for is given up: nobody could confirm it
            if upload {
                return work.await;
            }
            // Everything else runs to its end, also when the client is gone: a deletion that is written must reach the
            // activity log
            match tokio::spawn(work).await {
                Ok(resp) => resp,
                Err(e) if e.is_panic() => std::panic::resume_unwind(e.into_panic()),
                Err(_) => error_response(AppError::Internal, false),
            }
        }
        _ => {
            // Other methods: the Host guard still runs first (stricter than the old 501), then 405 + Allow
            if let Some(denial) = guard::deny(cfg, host.as_deref(), None) {
                note_rejection(
                    &st,
                    format!("{} {}: {}", parts.method, safe_path(&path), denial.log),
                );
                return error_json(StatusCode::FORBIDDEN, &denial.message, false);
            }
            method_not_allowed("GET, HEAD, POST")
        }
    }
}

// ---------------------------------------------------------------- GET / HEAD

/// The signed-in user's id. `authorize` guarantees a session for every non-public route, so `None` here is a bug: refuse.
fn user_of(authed: Option<&Authed>) -> Result<i64, AppError> {
    authed
        .map(|a| a.user.id)
        .ok_or(AppError::Status(401, response::MSG_SIGN_IN_REQUIRED))
}

/// The signed-in request's [`Viewer`] (same rule as [`user_of`] for a missing session).
async fn viewer_of(st: &AppState, authed: Option<&Authed>) -> Result<Viewer, AppError> {
    match authed {
        Some(a) => auth::viewer(st, a).await,
        None => Err(AppError::Status(401, response::MSG_SIGN_IN_REQUIRED)),
    }
}

/// `GET /api/banks/download?id=<bank id>&format=xlsx|docx[&langs=en,zh,ja]` (v1.6, `langs` v1.9): one bank as a file. `authorize` has checked the session
/// and the download permission. 400 for a missing or bad `id` / `format` (any key twice too), 404 `MSG_BANK_NOT_FOUND` for a
/// missing bank and an invisible one alike, 500 when building the file fails. One `parse_gate` permit covers reading the bank
/// and building the file; the latter happens outside the database lock. A successful download (not HEAD) is recorded in the activity log.
async fn download_bank(
    st: &AppState,
    query: Option<&str>,
    head_only: bool,
    authed: Option<&Authed>,
) -> Result<Response, AppError> {
    let id = query_id(query).ok_or_else(bad_request)?;
    let format = query_once(query, "format")?
        .as_deref()
        .and_then(export::ExportFormat::parse)
        .ok_or_else(bad_request)?;
    // v1.9: `langs` is optional (missing = all three) and checked before the bank lookup
    let langs = match query_once(query, "langs")? {
        None => export::Langs::ALL,
        Some(s) => export::Langs::parse(&s).ok_or_else(bad_request)?,
    };
    let v = viewer_of(st, authed).await?;
    // v3.7: the permit comes before the reading, because a bank with pictures can hold 78 MB
    let permit =
        st.0.parse_gate
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| AppError::Internal)?;
    let store = st.0.store.clone();
    let bank = blocking(move || store.export_bank_as(&v, id))
        .await?
        .ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    let built = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let bytes = export::export_with(&bank, format, langs, jiff::Timestamp::now());
        (bank, bytes)
    })
    .await;
    let (bank, bytes) = match built {
        Ok((bank, Ok(bytes))) => (bank, bytes),
        Ok((_, Err(e))) => {
            tracing::error!("bank download failed: {e}");
            return Err(AppError::Internal);
        }
        Err(e) => {
            tracing::error!("bank download failed: {e}");
            return Err(AppError::Internal);
        }
    };
    let resp = response::attachment(
        format.mime(),
        bytes,
        &export::content_disposition(&bank, format, langs),
        head_only,
    );
    if !head_only {
        if let Some(a) = authed {
            st.0.activity.record(
                Entry::new(Actor::of(&a.user), "bank.download")
                    .client(&a.client)
                    .object(bank.name.clone())
                    .detail(json!({
                        "format": format.as_str(),
                        "langs": langs.codes(),
                        "sheets": bank.sheets.len(),
                        "questions": bank.question_count()
                    })),
            );
            tracing::info!(
                "user {:?} downloaded bank {:?} as {} ({})",
                a.user.username,
                bank.name,
                format.as_str(),
                langs.codes().join(",")
            );
        }
    }
    Ok(resp)
}

/// `GET /api/users/records?user=<id>` and `GET /api/users/record?user=<id>&id=<rid>` (v2.7, administrators only, read only): another
/// user's study records, answered like `/api/records` and `/api/record` plus a `user` header. Bank scope is ALL (administrators
/// see every bank). The detail leaves out `sessionKey` / `startedAt` (AI keys). 400 for a missing or malformed `user` / `id`,
/// 404 `MSG_USER_NOT_FOUND` for an unknown user, 404 `MSG_RECORD_NOT_FOUND` for a record of another user or a missing one.
/// A detail read (not HEAD) is recorded in the activity log as `users.viewRecords` (the first page of the list too, without a record id).
async fn user_records(
    st: &AppState,
    path: &str,
    query: Option<&str>,
    head_only: bool,
    authed: Option<&Authed>,
) -> Result<Response, AppError> {
    let detail = path == "/api/users/record";
    let uid = query_once(query, "user")?
        .as_deref()
        .and_then(id_from_text)
        .ok_or_else(bad_request)?;
    let rid = if detail {
        Some(query_id(query).ok_or_else(bad_request)?)
    } else {
        None
    };
    let store = st.0.store.clone();
    let target = blocking(move || store.user_by_id(uid))
        .await?
        .ok_or(AppError::NotFoundMsg(response::MSG_USER_NOT_FOUND))?;
    let eng = st.0.engine.clone();
    let mut value = match rid {
        None => blocking(move || eng.records(uid)).await?,
        Some(id) => blocking(move || eng.record(uid, id))
            .await?
            .ok_or(AppError::NotFoundMsg(MSG_RECORD_NOT_FOUND))?,
    };
    if let Some(obj) = value.as_object_mut() {
        if detail {
            // The AI keys sit inside the summary under "record" (`Store::record_as`)
            if let Some(rec) = obj.get_mut("record").and_then(Value::as_object_mut) {
                rec.remove("sessionKey");
                rec.remove("startedAt");
            }
        }
        obj.insert(
            "user".into(),
            json!({
                "id": target.id,
                "username": target.username,
                "displayName": target.display_name,
            }),
        );
    }
    // The list is logged for its first page only: a later page (`offset` > 0 or `page` > 1) is the same visit
    let later_page = !detail
        && (query_once(query, "offset")?
            .and_then(|s| s.parse::<u64>().ok())
            .is_some_and(|n| n > 0)
            || query_once(query, "page")?
                .and_then(|s| s.parse::<u64>().ok())
                .is_some_and(|n| n > 1));
    if !head_only && !later_page {
        if let Some(a) = authed {
            let mut e = Entry::new(Actor::of(&a.user), "users.viewRecords")
                .client(&a.client)
                .object(target.username.clone());
            if let Some(id) = rid {
                e = e.detail(json!({ "record": id }));
            }
            st.0.activity.record(e);
        }
    }
    Ok(json_resp(StatusCode::OK, &value, head_only))
}

/// Pictures read from the database at the same time (a review page asks for many at once).
const FIGURE_CONCURRENCY: usize = 8;

/// `GET /api/figure?bank=<id>&hash=<32 hex>` (v3.7): one picture, under exactly the access rule of its bank, checked against the
/// database at every request. 400 for a missing, repeated or malformed parameter. An unknown bank, a bank the viewer may
/// not see and an unknown picture get the same 404, so nobody can test what another bank contains. Only a 200 may be
/// cached. The route is no activity and sets no cookie (see `auth::ROUTES`).
async fn figure(
    st: &AppState,
    query: Option<&str>,
    head_only: bool,
    authed: Option<&Authed>,
) -> Result<Response, AppError> {
    // Process-wide (one backend per process), so the `Inner` literals in the test helpers stay unchanged
    static GATE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(FIGURE_CONCURRENCY);
    let bank = query_once(query, "bank")?
        .as_deref()
        .and_then(id_from_text)
        .ok_or_else(bad_request)?;
    let hash = query_once(query, "hash")?
        .filter(|h| h.len() == 32 && h.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .ok_or_else(bad_request)?;
    let gone = || AppError::NotFoundMsg(response::MSG_FIGURE_NOT_FOUND);
    if !viewer_of(st, authed).await?.scope.allows(Some(bank)) {
        return Err(gone());
    }
    let permit = GATE.acquire().await.map_err(|_| AppError::Internal)?;
    let store = st.0.store.clone();
    let (mime, bytes) = blocking(move || {
        // Held by the task itself: a client that disconnects does not free it early
        let _permit = permit;
        store.figure(bank, &hash)
    })
    .await?
    .ok_or_else(gone)?;
    Ok(response::picture(mime, bytes, head_only))
}

async fn get_route(
    st: &AppState,
    path: &str,
    query: Option<&str>,
    head_only: bool,
    authed: Option<&Authed>,
    if_none_match: Option<&str>,
) -> Result<Response, AppError> {
    if auth::find_route("GET", path).is_none() {
        // Static files are served by Nginx; keep the old plain-text 404 here
        return Ok(text_resp(StatusCode::NOT_FOUND, "not found", head_only));
    }
    if path == "/api/auth/state" {
        return Ok(json_resp(
            StatusCode::OK,
            &auth::state(st, authed).await?,
            head_only,
        ));
    }
    if path == "/api/users" {
        let users = auth::list(st).await?;
        return Ok(json_resp(StatusCode::OK, &users, head_only));
    }
    if path == "/api/users/records" || path == "/api/users/record" {
        return user_records(st, path, query, head_only, authed).await;
    }
    if path == "/api/logs" {
        // Administrators only (`auth::ROUTES`); the buffer is in memory, so no blocking task is needed
        let after = query_after(query)?;
        let boot = query_boot(query)?;
        let page = st.0.logs.since_boot(after, boot.as_deref());
        let value = serde_json::to_value(&page).map_err(|_| AppError::Internal)?;
        return Ok(json_resp(StatusCode::OK, &value, head_only));
    }
    if path == "/api/activity" {
        let value = activity::list(st, query).await?;
        return Ok(json_resp(StatusCode::OK, &value, head_only));
    }
    if path == "/api/activity/settings" {
        let value = activity::settings(st).await?;
        return Ok(json_resp(StatusCode::OK, &value, head_only));
    }
    if path == "/api/info" {
        // Public (before sign-in, and the container health check): only what the sign-in page needs. Since v0.7.5 it no longer
        // says how many questions exist (signed-in pages count them from GET /api/bank and GET /api/banks). The database is
        // still read, and the count dropped, so a broken database still answers 500 and the health check reports it.
        let eng = st.0.engine.clone();
        blocking(move || eng.count_active()).await?;
        let value = json!({
            "version": st.0.cfg.version,
            "arch": machine_arch(),
            "canShutdown": st.0.cfg.allow_shutdown,
        });
        return Ok(json_resp(StatusCode::OK, &value, head_only));
    }
    if path == "/api/banks/download" {
        return download_bank(st, query, head_only, authed).await;
    }
    if path == "/api/figure" {
        return figure(st, query, head_only, authed).await;
    }
    if path == "/api/devices"
        || path == "/api/users/devices"
        || path == "/api/users/push"
        || path == "/api/push/config"
        || path == "/api/study/saved"
    {
        // v3.1: signed-in routes (the admin route is checked by `auth::ROUTES`); the handlers need the whole session
        let a = authed.ok_or(AppError::Status(401, response::MSG_SIGN_IN_REQUIRED))?;
        let resp = match path {
            "/api/devices" => devices::list(st, a).await?,
            "/api/users/devices" => devices::admin_list(st, a, query).await?,
            "/api/users/push" => push::users_list(st).await?,
            "/api/study/saved" => saved::list(st, a, query, head_only).await?,
            _ => push::config(st, a).await?,
        };
        return Ok(resp);
    }
    let user = user_of(authed)?;
    let eng = st.0.engine.clone();
    let value: Value = match path {
        "/api/bank" | "/api/banks" => {
            let v = viewer_of(st, authed).await?;
            // v1.3 (A4): the stamp is read first, so a body that is newer than its ETag only costs one more download
            let banks = path == "/api/banks";
            let (e1, v1) = (eng.clone(), v.clone());
            let stamp = blocking(move || {
                if banks {
                    e1.banks_stamp_as(&v1)
                } else {
                    e1.bank_stamp_as(&v1)
                }
            })
            .await?;
            let etag = stamp.map(|s| format!("\"{}-{}-{s}\"", st.0.cfg.version, v.user));
            if let Some(tag) = &etag {
                if response::etag_matches(if_none_match, tag) {
                    return Ok(response::not_modified(tag));
                }
            }
            // The body is written in the blocking task too: a library can be tens of megabytes
            let body = blocking(move || {
                if banks {
                    Ok(json::py_json(&eng.banks_as(&v)?))
                } else {
                    eng.bank_json_as(&v)
                }
            })
            .await?;
            let resp = response::make(StatusCode::OK, response::JSON_CT, body, head_only);
            return Ok(match &etag {
                Some(tag) => response::with_etag(resp, tag),
                None => resp,
            });
        }
        "/api/progress" => {
            let v = viewer_of(st, authed).await?;
            blocking(move || eng.progress_as(&v)).await?
        }
        "/api/dashboard" => {
            let v = viewer_of(st, authed).await?;
            blocking(move || eng.dashboard_as(&v)).await?
        }
        "/api/records" => blocking(move || eng.records(user)).await?,
        "/api/record" => {
            let id = query_id(query).ok_or_else(bad_request)?;
            let v = viewer_of(st, authed).await?;
            // Another user's record answers exactly like a record that does not exist
            blocking(move || eng.record_as(&v, id))
                .await?
                .ok_or(AppError::NotFoundMsg(MSG_RECORD_NOT_FOUND))?
        }
        "/api/settings" => {
            let mut settings = blocking(move || eng.settings(user)).await?;
            force_push_on(st, authed.is_some_and(|a| a.user.is_admin()), &mut settings);
            settings
        }
        "/api/imports" => {
            let v = viewer_of(st, authed).await?;
            let list = blocking(move || eng.import_history_as(&v, 12)).await?;
            let items = serde_json::to_value(&list).map_err(|_| AppError::Internal)?;
            json!({ "imports": items })
        }
        _ => {
            // A GET route in auth::ROUTES without a handler here: a bug, never fall through to another route's data
            debug_assert!(false, "GET route without a handler: {path}");
            tracing::error!("GET route without a handler: {}", safe_path(path));
            return Err(AppError::Internal);
        }
    };
    Ok(json_resp(StatusCode::OK, &value, head_only))
}

/// Approximates Python's `platform.machine()` (display only, a volatile field).
fn machine_arch() -> &'static str {
    match (cfg!(windows), std::env::consts::ARCH) {
        (true, "x86_64") => "AMD64",
        (true, "aarch64") => "ARM64",
        (_, "") => "unknown",
        (_, a) => a,
    }
}

// ---------------------------------------------------------------- POST

/// A POST with everything that follows it: the activity entry and the cookie refresh.
async fn post(
    st: AppState,
    headers: HeaderMap,
    host: Option<String>,
    path: String,
    body: Body,
) -> Response {
    let client = crate::activity::ClientInfo::from_headers(&headers);
    let (mut resp, authed) = post_route(&st, &headers, host.as_deref(), &path, body).await;
    if let Some(a) = authed.as_ref() {
        // v1.3: the activity entry of the route (an administrator's POST always, a user's only the important ones)
        crate::activity::after_post(&st.0.activity, &client, &path, &a.user, &mut resp);
    }
    auth::finish(&mut resp, authed.as_ref());
    resp
}

/// A POST: the response, and the session it was made with (for the cookie refresh).
async fn post_route(
    st: &AppState,
    headers: &HeaderMap,
    host: Option<&str>,
    path: &str,
    mut body: Body,
) -> (Response, Option<Authed>) {
    let cfg = &st.0.cfg;
    let origin = hdr(headers, &header::ORIGIN);
    // 1. Host, Origin
    if let Some(denial) = guard::deny(cfg, host, origin.as_deref()) {
        body::drain(&mut body, 0, DRAIN_CAP).await;
        note_rejection(st, format!("POST {}: {}", safe_path(path), denial.log));
        return (
            error_response(AppError::Denied(denial.message), false),
            None,
        );
    }
    // 2. Session, before anything of the body is read
    let authed = match auth::authorize(st, "POST", path, headers, origin.as_deref()).await {
        Ok(a) => a,
        Err(e) => {
            body::drain(&mut body, 0, DRAIN_CAP).await;
            return (error_response(e, false), None);
        }
    };
    let resp = match post_body(st, headers, path, origin.as_deref(), authed.as_ref(), body).await {
        Ok(r) => r,
        Err(e) => error_response(e, false),
    };
    (resp, authed)
}

/// The rest of a POST after the guards and the session check: Content-Type → size → JSON → routing.
async fn post_body(
    st: &AppState,
    headers: &HeaderMap,
    path: &str,
    origin: Option<&str>,
    authed: Option<&Authed>,
    mut body: Body,
) -> Result<Response, AppError> {
    let cfg = &st.0.cfg;
    // 3. Path / Content-Type
    let ctype = hdr(headers, &header::CONTENT_TYPE).unwrap_or_default();
    let declared = declared_length(headers);

    if path == "/api/upload" {
        if !ctype.contains("application/octet-stream") {
            body::drain(&mut body, 0, DRAIN_CAP).await;
            return Err(AppError::UnsupportedMediaType);
        }
        let data: Vec<u8> = match body::read_limited(body, declared, MAX_UPLOAD).await {
            Ok(d) => d.into(),
            Err(BodyError::TooLarge) => {
                tracing::warn!("upload rejected: larger than {} bytes", MAX_UPLOAD);
                return Err(AppError::UploadTooLarge {
                    max_mb: (MAX_UPLOAD / 1024 / 1024) as u64,
                });
            }
            Err(BodyError::Broken) => {
                return Err(AppError::BadRequest(
                    response::MSG_UPLOAD_INCOMPLETE.to_string(),
                ))
            }
        };
        let target =
            bank_target(headers).ok_or_else(|| AppError::BadRequest(MSG_BAD_TARGET.to_string()))?;
        let filename =
            clean_filename(hdr(headers, &HeaderName::from_static("x-filename")).as_deref());
        let v = viewer_of(st, authed).await?;
        let username = authed.map(|a| a.user.username.as_str()).unwrap_or("");
        return upload(st, &v, username, target, filename, data).await;
    }

    if py_strip(ctype.split(';').next().unwrap_or("")).to_lowercase() != "application/json" {
        body::drain(&mut body, 0, DRAIN_CAP).await;
        return Err(AppError::UnsupportedMediaType);
    }
    // 4. Size
    let raw = match body::read_limited(body, declared, MAX_JSON).await {
        Ok(r) => r,
        Err(BodyError::TooLarge) => return Err(AppError::JsonTooLarge),
        Err(BodyError::Broken) => return Err(AppError::BadJson),
    };
    // 5. JSON parsing (an empty body is treated as {})
    let data: PyVal = if raw.is_empty() {
        PyVal::Dict(Vec::new())
    } else {
        parse_py_json(&raw).map_err(|_| AppError::BadJson)?
    };
    if !data.is_dict() {
        return Err(AppError::BadJson);
    }
    // 6. Routing
    if path == "/api/auth/login" {
        return auth::login(st, &data, headers, origin).await;
    }
    let Some(a) = authed else {
        // `authorize` lets only the public routes through without a session, and login was handled above
        return Err(AppError::Status(401, response::MSG_SIGN_IN_REQUIRED));
    };
    let user = a.user.id;
    match path {
        "/api/auth/logout" => auth::logout(st, a, origin).await,
        "/api/auth/password" => auth::change_password(st, a, &data, headers, origin).await,
        "/api/auth/name" => auth::set_name(st, a, &data).await,
        "/api/users/create" => auth::create(st, a, &data).await,
        "/api/users/update" => auth::update(st, a, &data).await,
        "/api/users/password" => auth::reset_password(st, a, &data).await,
        "/api/users/delete" => auth::delete(st, a, &data).await,
        "/api/users/unlock" => auth::unlock(st, a, &data).await,
        "/api/users/signin-info" => activity::signin_info(st, a, &data).await,
        "/api/users/signin-info/clear" => activity::signin_info_clear(st, a).await,
        "/api/users/geo-source" => activity::geo_source(st, a, &data).await,
        "/api/users/push-settings" => push::settings(st, a, &data).await,
        "/api/activity/settings" => activity::update_settings(st, a, &data).await,
        "/api/activity/visit" => activity::visit(st, a, &data).await,
        "/api/devices/hello" => devices::hello(st, a, &data).await,
        "/api/devices/signout" => devices::signout(st, a, &data).await,
        "/api/devices/signout-others" => devices::signout_others(st, a).await,
        "/api/users/devices/signout" => devices::admin_signout(st, a, &data).await,
        "/api/push/subscribe" => push::subscribe(st, a, &data).await,
        "/api/push/test" => push::test(st, a).await,
        "/api/study/saved" => saved::report(st, a, &data).await,
        "/api/study/saved/discard" => saved::discard(st, a, &data).await,
        "/api/banks/categories" => categories::edit(st, a, &data).await,
        "/api/banks/category" => categories::move_banks(st, a, &data).await,
        "/api/import/confirm" => confirm(st, a, &data).await,
        "/api/import/cancel" => {
            // Only the caller's own staged upload: another user's preview is never touched. v3.8: with a `token` only that
            // preview, not a newer one from another device
            let token = match data.get("token") {
                Some(PyVal::Str(s)) => Some(s.as_str()),
                _ => None,
            };
            services::cancel_pending_import_as(&st.0.pending, user, token);
            Ok(json_resp(StatusCode::OK, &json!({ "ok": true }), false))
        }
        "/api/attempt" => {
            let (attempt, answers) =
                attempt::clean_attempt_with_answers(&data).map_err(AppError::BadRequest)?;
            let tag = attempt::clean_session_tag(&data);
            let v = auth::viewer(st, a).await?;
            let eng = st.0.engine.clone();
            let note = json!({
                "kind": attempt.kind.as_str(),
                "total": attempt.results.len(),
                "correct": attempt.results.iter().filter(|r| r.correct).count(),
                "end": attempt.end.map(|e| e.as_str()),
            });
            let saved_key = tag.key.clone();
            let progress =
                blocking(move || eng.record_attempt_tagged(&v, &attempt, &answers, &tag)).await?;
            // v3.8: this session is finished on every device (never fails the answer: a session with a record counts as
            // finished anyway)
            if let Some(key) = saved_key {
                let store = st.0.store.clone();
                let now = store.unix_now();
                if let Err(e) = blocking(move || store.saved_done(user, &key, now)).await {
                    tracing::warn!("marking the saved session as finished failed: {e:?}");
                }
            }
            Ok(crate::activity::with_note(
                json_resp(StatusCode::OK, &progress, false),
                None,
                Some(note),
            ))
        }
        "/api/banks/delete" => delete_bank(st, a, &data).await,
        "/api/banks/sheets/delete" => delete_sheets(st, a, &data).await,
        "/api/records/delete" => delete_records(st, a, &data).await,
        "/api/settings" => update_settings(st, a, &data).await,
        "/api/settings/reset" => {
            let eng = st.0.engine.clone();
            let mut settings = blocking(move || eng.reset_settings(user)).await?;
            force_push_on(st, a.user.is_admin(), &mut settings);
            Ok(json_resp(StatusCode::OK, &settings, false))
        }
        "/api/reset" => {
            let eng = st.0.engine.clone();
            let progress = blocking(move || eng.reset_progress(user)).await?;
            Ok(json_resp(StatusCode::OK, &progress, false))
        }
        "/api/shutdown" => {
            if !cfg.allow_shutdown {
                return Err(AppError::ShutdownDisabled);
            }
            let resp = json_resp(StatusCode::OK, &json!({ "ok": true }), false);
            if let Some(tx) = &st.0.shutdown {
                let _ = tx.try_send(());
            }
            Ok(resp)
        }
        _ => Err(AppError::NotFound),
    }
}

async fn upload(
    st: &AppState,
    v: &Viewer,
    username: &str,
    target: ImportTarget,
    filename: String,
    data: Vec<u8>,
) -> Result<Response, AppError> {
    // An unknown bank id, or a bank this user may not update, is rejected before spending a parse on it (the write checks
    // again, inside its transaction)
    let eng = st.0.engine.clone();
    let check = v.clone();
    if !blocking(move || eng.check_import_target(&check, target)).await? {
        return Err(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND));
    }
    let timeout = Duration::from_secs(st.0.cfg.parse_timeout_secs.max(1));
    let mut wb: ParsedWorkbook =
        services::parse_upload(st.0.engine.clone(), st.0.parse_gate.clone(), data, timeout).await?;
    // v0.7: a 3- or 4-column workbook is refused here, before anything is planned or staged (a new bank or an update alike)
    services::check_workbook(&mut wb, st.0.old_layouts, &filename)?;
    let (plan, wb) = services::plan_import_for(st.0.engine.clone(), target, wb).await?;
    let plan = plan.ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    let note = json!({ "sheets": wb.sheets.len(), "questions": wb.questions.len() });
    let name = filename.clone();
    let payload = services::create_pending_import_named(
        &st.0.pending,
        v.user,
        username,
        target,
        filename,
        wb,
        plan,
    );
    Ok(crate::activity::with_note(
        json_resp(StatusCode::OK, &payload, false),
        Some(name),
        Some(note),
    ))
}

async fn confirm(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    // A non-string token (integer, null, missing, ...) never matches: 409
    let token = match data.get("token") {
        Some(PyVal::Str(s)) => s.as_str(),
        _ => "",
    };
    // v3.4: the optional category; all three refusals below leave the staged upload in place (the check comes before the token)
    let category = categories::optional_category(data)?;
    // v3.8: `"slim": true` leaves the library out of the answer (the page reads it again anyway)
    let slim = body_flag(data.get("slim"))?;
    // Read before the token is taken: a failure here leaves the staged upload in place
    let viewer = auth::viewer(st, a).await?;
    if let Some(id) = category {
        if !viewer.admin {
            return Err(AppError::Status(403, response::MSG_ADMIN_ONLY));
        }
        let store = st.0.store.clone();
        if !blocking(move || store.category_exists(id)).await? {
            return Err(AppError::Coded {
                status: 404,
                msg: response::MSG_CATEGORY_NOT_FOUND,
                code: "banks.categoryNotFound",
            });
        }
    }
    let item = services::confirm_pending_import_as(&st.0.pending, a.user.id, token)?;
    let note = (
        item.filename.clone(),
        json!({ "sheets": item.sheets.len(), "questions": item.questions.len() }),
    );
    // The upload route already refused an old layout; checked again so nothing of that layout can ever be written (the
    // token is consumed, nothing is written)
    services::check_layout(&item.questions, st.0.old_layouts, &item.filename)?;
    // Only an upload that named its target gets `bankId` (the v0.4 response stays byte-identical)
    let explicit = item.target.is_explicit();
    // A client that disconnects does not stop the write: every POST but the upload runs in its own task (see `dispatch`)
    let eng = st.0.engine.clone();
    let applied = services::apply_import_placed(eng, viewer, item, category, slim).await;
    match applied {
        Ok(Some(done)) => {
            let mut body = json!({ "result": done.result });
            if let Some(bank) = done.bank {
                body["bank"] = bank;
            }
            if explicit {
                body["bankId"] = json!(done.bank_id);
            }
            Ok(crate::activity::with_note(
                json_resp(StatusCode::OK, &body, false),
                Some(note.0),
                Some(note.1),
            ))
        }
        // The target bank was deleted after the preview: nothing was written (the token is consumed)
        Ok(None) => Err(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND)),
        // The bank changed owner after the preview (or the permission is gone): nothing was written
        Err(DbError::NotBankOwner) => Err(AppError::Status(403, response::MSG_NOT_BANK_OWNER)),
        // The bank changed after the preview and more questions would be retired than it said: nothing was written
        Err(DbError::PreviewStale) => Err(AppError::Coded {
            status: 409,
            msg: services::MSG_PREVIEW_STALE,
            code: "banks.previewStale",
        }),
        // The target is an AI-generated bank: nothing was written
        Err(DbError::AiBank) => Err(AppError::BadRequest(
            response::MSG_AI_BANK_IMPORT.to_string(),
        )),
        Err(e) => {
            tracing::error!("apply_import failed: {e}");
            Ok(error_json(
                StatusCode::INTERNAL_SERVER_ERROR,
                services::MSG_APPLY_FAILED,
                false,
            ))
        }
    }
}

/// The answer of a bank or sheet deletion: `{"banks": [...], "bank": <GET /api/bank>, "progress": <GET /api/progress>}`, all
/// three as `v` sees them. With `slim` (v3.5) `bank`, the whole library, is left out (the caller reads it once itself).
async fn after_delete(st: &AppState, v: Viewer, slim: bool) -> Result<Response, AppError> {
    let eng = st.0.engine.clone();
    let body = blocking(move || {
        let mut out = json!({ "banks": take_key(&mut eng.banks_as(&v)?, "banks") });
        if !slim {
            out["bank"] = eng.bank_as(&v)?;
        }
        out["progress"] = eng.progress_as(&v)?;
        Ok(json::py_json(&out))
    })
    .await?;
    Ok(response::make(
        StatusCode::OK,
        response::JSON_CT,
        body,
        false,
    ))
}

/// `POST /api/banks/delete` `{"id": <int>, "withRecords": <bool, default false>, "slim": <bool, default false>}` →
/// see [`after_delete`].
/// An administrator deletes any bank, and `withRecords` removes the study data of every user; a bank manager deletes only the
/// banks they own (403 `MSG_NOT_BANK_OWNER` otherwise), and `withRecords` removes only their own study data.
async fn delete_bank(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    let id = body_id(data.get("id"))?;
    let with_records = body_flag(data.get("withRecords"))?;
    let slim = body_flag(data.get("slim"))?;
    let id = id.ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    let v = auth::viewer(st, a).await?;
    let eng = st.0.engine.clone();
    let actor = v.clone();
    let deleted = blocking(move || eng.delete_bank_as(&actor, id, with_records))
        .await?
        .ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    // The staged upload for that bank was previewed against data that no longer exists
    if st.0.pending.drop_for_deleted_bank(&deleted) {
        tracing::info!(
            "dropped the pending import of deleted bank {:?}",
            deleted.name
        );
    }
    let bank_name = deleted.name.clone();
    Ok(crate::activity::with_note(
        after_delete(st, v, slim).await?,
        Some(bank_name),
        None,
    ))
}

/// `POST /api/banks/sheets/delete` (v1.1, C-B1) `{"id": <int>, "sheets": ["name", ...], "withRecords": <bool>, "slim": <bool>}` (only
/// these keys; the two flags may be left out = false; 1 ... 200 distinct names) → the answer of `/api/banks/delete`. 404
/// `MSG_BANK_NOT_FOUND` for a missing or not manageable bank or an unknown sheet; 400 `MSG_SHEETS_ALL` when every sheet is
/// named, 400 `MSG_AI_BANK_SHEETS` for an AI bank.
async fn delete_sheets(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    let PyVal::Dict(entries) = data else {
        return Err(bad_request());
    };
    if entries
        .iter()
        .any(|(k, _)| !matches!(k.as_str(), "id" | "sheets" | "withRecords" | "slim"))
    {
        return Err(bad_request());
    }
    let id = body_id(data.get("id"))?;
    let with_records = body_flag(data.get("withRecords"))?;
    let slim = body_flag(data.get("slim"))?;
    let Some(PyVal::List(items)) = data.get("sheets") else {
        return Err(bad_request());
    };
    if items.is_empty() || items.len() > 200 {
        return Err(bad_request());
    }
    let mut names: Vec<String> = Vec::with_capacity(items.len());
    for it in items {
        match it {
            PyVal::Str(s) if !names.contains(s) => names.push(s.clone()),
            _ => return Err(bad_request()),
        }
    }
    let id = id.ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    let sheet_count = names.len();
    let v = auth::viewer(st, a).await?;
    let eng = st.0.engine.clone();
    let actor = v.clone();
    let touched = blocking(move || eng.delete_sheets_as(&actor, id, &names, with_records))
        .await?
        .ok_or(AppError::NotFoundMsg(MSG_BANK_NOT_FOUND))?;
    // A staged upload for that bank was previewed against sheets that no longer exist
    if st.0.pending.drop_for_deleted_bank(&touched) {
        tracing::info!(
            "dropped the pending import of bank #{} (sheets deleted)",
            touched.id
        );
    }
    let bank_name = touched.name.clone();
    Ok(crate::activity::with_note(
        after_delete(st, v, slim).await?,
        Some(bank_name),
        Some(json!({ "sheets": sheet_count })),
    ))
}

/// `POST /api/records/delete`: `{"id": <int>}` (that record and its detail; stats unchanged) or
/// `{"all": true, "withStats": <bool, default false>, "upTo": <record id, optional>}` (v3.8 `upTo`: only the records up to that
/// one, so one that another device saved in the meantime stays) → `{"records": [...], "retention": 500, "days": [...], "progress": {...}}`.
/// Only the signed-in user's own records are ever deleted; `progress` is as they see it.
async fn delete_records(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    let user = a.user.id;
    let eng = st.0.engine.clone();
    let mut deleted = 1_usize;
    match (data.get("id"), data.get("all")) {
        (Some(id), None) => {
            if data.get("withStats").is_some() || data.get("upTo").is_some() {
                return Err(bad_request());
            }
            let id = body_id(Some(id))?.ok_or(AppError::NotFoundMsg(MSG_RECORD_NOT_FOUND))?;
            if !blocking(move || eng.delete_record(user, id)).await? {
                return Err(AppError::NotFoundMsg(MSG_RECORD_NOT_FOUND));
            }
        }
        (None, Some(PyVal::Bool(true))) => {
            let with_stats = body_flag(data.get("withStats"))?;
            let up_to = match data.get("upTo") {
                None => None,
                // An integer no id can reach is no limit
                Some(PyVal::Int(i)) if *i >= 1 => Some(i64::try_from(*i).unwrap_or(i64::MAX)),
                Some(_) => return Err(bad_request()),
            };
            deleted = blocking(move || eng.delete_records_up_to(user, up_to, with_stats)).await?;
        }
        _ => return Err(bad_request()),
    }
    let v = auth::viewer(st, a).await?;
    let eng = st.0.engine.clone();
    let body = blocking(move || {
        let mut records = eng.records(user)?;
        Ok(json!({
            "records": take_key(&mut records, "records"),
            "retention": take_key(&mut records, "retention"),
            "days": take_key(&mut records, "days"),
            "progress": eng.progress_as(&v)?,
        }))
    })
    .await?;
    Ok(crate::activity::with_note(
        json_resp(StatusCode::OK, &body, false),
        None,
        Some(json!({ "count": deleted })),
    ))
}

/// v3.1: while notifications are required, a plain user's `push` setting reads as true (the stored value is not rewritten).
fn force_push_on(st: &AppState, admin: bool, settings: &mut Value) {
    if admin || !st.0.activity.push_required() {
        return;
    }
    if let Some(o) = settings.as_object_mut() {
        if o.contains_key("push") {
            o.insert("push".to_string(), Value::Bool(true));
        }
    }
}

/// `POST /api/settings`: any subset of the known keys; unknown keys are ignored. One invalid value → 400, nothing written.
async fn update_settings(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    let user = a.user.id;
    let mut changes: Vec<(String, Value)> = Vec::new();
    for key in SETTING_KEYS {
        let Some(v) = data.get(key) else { continue };
        let value = match v {
            PyVal::Str(s) => Value::from(s.as_str()),
            PyVal::Bool(b) => Value::Bool(*b),
            _ => Value::Null,
        };
        if !setting_valid(key, &value) {
            return Err(AppError::BadRequest(MSG_BAD_SETTINGS.to_string()));
        }
        changes.push((key.to_string(), value));
    }
    // v3.1: while notifications are required, a plain user cannot turn their account switch off
    if !a.user.is_admin()
        && st.0.activity.push_required()
        && changes
            .iter()
            .any(|(k, v)| k == "push" && *v == Value::Bool(false))
    {
        return Err(AppError::Coded {
            status: 409,
            msg: response::MSG_PUSH_REQUIRED,
            code: "push.required",
        });
    }
    let keys: Vec<&str> = changes.iter().map(|(k, _)| k.as_str()).collect();
    let note = json!({ "keys": keys });
    let eng = st.0.engine.clone();
    let mut settings = blocking(move || eng.update_settings(user, &changes)).await?;
    force_push_on(st, a.user.is_admin(), &mut settings);
    Ok(crate::activity::with_note(
        json_resp(StatusCode::OK, &settings, false),
        None,
        Some(note),
    ))
}
