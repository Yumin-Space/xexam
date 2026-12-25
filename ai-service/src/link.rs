//! The link to the main backend (spec 3.6, 5.4): the internal token and the calls to `/internal/ai/*`.
//!
//! The token is `XEXAM_INTERNAL_TOKEN` (at least 32 printable characters) or the file `<XEXAM_LINK_DIR>/internal.token`
//! written by the backend (read only here). It authenticates the calls to the backend (`X-Xexam-Internal-Token`, a
//! sensitive header) and is the HMAC key of the identity statements. Every answer must match its schema exactly
//! (5.4.6); anything else is a failure, and a 404 means the token was refused.
use crate::config::Config;
use serde::Deserialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use zeroize::Zeroizing;

/// File name of the token in the link directory.
pub const TOKEN_FILE: &str = "internal.token";
/// Largest answer body read from the backend.
pub const MAX_ANSWER: usize = 8 << 20;
/// Most ids per `/internal/ai/users` call. The backend accepts up to 10,000 ids but at most 64 KiB of body: 3,000 ids
/// of any size (up to 19 digits and a comma each) always fit.
pub const MAX_IDS: usize = 3_000;
/// A report to the main backend older than this means "not connected" (the backend applies the same rule).
pub const REPORT_STALE: Duration = Duration::from_secs(60);

/// One line for the main System log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogLine {
    pub level: &'static str,
    pub message: String,
}

/// A user as the backend describes it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackendUser {
    pub id: i64,
    pub stamp: String,
    pub username: String,
    pub role: String,
    pub disabled: bool,
    pub ai: bool,
    #[serde(rename = "aiAllowed")]
    pub ai_allowed: bool,
}

/// The user of a still valid session (`/internal/ai/introspect`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionUser {
    pub id: i64,
    pub stamp: String,
    pub username: String,
    pub role: String,
    #[serde(rename = "aiAllowed")]
    pub ai_allowed: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IntrospectAnswer {
    ok: bool,
    user: Option<SessionUser>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UsersAnswer {
    users: Vec<BackendUser>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OkAnswer {
    ok: bool,
}

/// The longest wait of a `geo/next` long poll, in milliseconds (the backend bound).
pub const GEO_POLL_MAX_MS: u64 = 20_000;
/// Most jobs in one `geo/next` answer and results in one `geo/result` call.
pub const GEO_BATCH_MAX: usize = 10;

/// Where a place comes from (the main backend `geo.source`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GeoSource {
    /// Cloudflare request headers (the default)
    Cloudflare,
    /// The external lookup of this service
    Api,
}

impl GeoSource {
    pub fn as_str(self) -> &'static str {
        match self {
            GeoSource::Cloudflare => "cloudflare",
            GeoSource::Api => "api",
        }
    }

    pub fn parse(s: &str) -> Option<GeoSource> {
        match s {
            "cloudflare" => Some(GeoSource::Cloudflare),
            "api" => Some(GeoSource::Api),
            _ => None,
        }
    }
}

/// One address the backend wants a place for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeoJob {
    /// 16 lower-case hex digits
    pub id: String,
    pub ip: std::net::IpAddr,
}

/// The outcome of one job: the place, or the failure code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeoOutcome {
    pub id: String,
    pub result: Result<crate::geo::GeoPlace, crate::geo::FailureCode>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GeoJobWire {
    id: String,
    ip: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GeoNextAnswer {
    lookups: Vec<GeoJobWire>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GeoSourceAnswer {
    source: String,
}

/// The longest wait of a `push/next` long poll, in milliseconds (the backend bound).
pub const PUSH_POLL_MAX_MS: u64 = 20_000;
/// Most jobs in one `push/next` answer and results in one `push/result` call.
pub const PUSH_BATCH_MAX: usize = 20;

/// One web push message the backend wants delivered (`/internal/ai/push/next`). The fields hold secrets (the endpoint
/// path, the VAPID authorization, the encrypted body): `Debug` prints only the id and the host.
#[derive(Clone, PartialEq, Eq)]
pub struct PushJob {
    pub id: i64,
    pub tries: i64,
    pub endpoint: String,
    pub ttl: i64,
    pub urgency: String,
    pub topic: Option<String>,
    pub authorization: String,
    /// base64url without padding of the RFC 8291 record
    pub body: String,
}

impl std::fmt::Debug for PushJob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PushJob")
            .field("id", &self.id)
            .field("host", &crate::push::allow::log_host(&self.endpoint))
            .finish()
    }
}

/// What happened to a push job (the `outcome` of `push/result`; the backend decides what follows).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushOutcome {
    Sent,
    Gone,
    Auth,
    Retry,
    Deferred,
    Rejected,
}

impl PushOutcome {
    pub fn as_str(self) -> &'static str {
        match self {
            PushOutcome::Sent => "sent",
            PushOutcome::Gone => "gone",
            PushOutcome::Auth => "auth",
            PushOutcome::Retry => "retry",
            PushOutcome::Deferred => "deferred",
            PushOutcome::Rejected => "rejected",
        }
    }
}

/// The result of one push job.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PushResult {
    pub id: i64,
    pub tries: i64,
    pub outcome: PushOutcome,
    /// The push service's HTTP status (0 = no answer), when there was one
    pub status: Option<u16>,
    /// Seconds, 1..=3600
    pub retry_after: Option<u32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushJobWire {
    id: i64,
    tries: i64,
    endpoint: String,
    ttl: i64,
    urgency: String,
    topic: Option<String>,
    authorization: String,
    body: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushNextAnswer {
    jobs: Vec<PushJobWire>,
}

/// Why a call to the backend failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkError {
    /// No token loaded yet
    NoToken,
    /// The backend answered 404: the token was refused
    Rejected,
    /// The backend answered 400 to a soft route (`Link::activity`): it refused the content, the link is fine
    Refused,
    /// Unreachable, timeout, other status, or an answer that does not match its schema
    Failed,
}

/// How a status other than 200 counts for the link.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    /// 404 means the token was refused (re-read it, mark the link lost); anything else not 200 is a failed link
    Control,
    /// 404 only fails this call (a data route the backend does not have yet)
    Data,
    /// Like `Data`, and a 400 only fails this call too (the activity batch)
    Soft,
}

#[derive(Default)]
struct LinkState {
    last_reread: Option<Instant>,
    refused: bool,
    connected: bool,
    waiting_logged: bool,
    /// When the backend last accepted a heartbeat
    last_report: Option<Instant>,
}

/// The link. No `Debug` (it holds the token).
pub struct Link {
    base: String,
    client: reqwest::Client,
    env_token: Option<Zeroizing<String>>,
    /// `XEXAM_INTERNAL_TOKEN` was set but is not a valid token: the link stays off (the file is not used either),
    /// the same rule as the main backend's
    off: bool,
    file: PathBuf,
    token: RwLock<Option<Zeroizing<String>>>,
    state: Mutex<LinkState>,
    /// A whole ordinary call (the long poll of the location worker adds its wait to it)
    backend_total: Duration,
    /// Given once when the main service stops answering (see [`Link::lost_signal`])
    lost: Arc<Notify>,
}

/// The shortest internal token accepted (the same as the main backend's).
pub const MIN_TOKEN_CHARS: usize = 32;

fn valid_token(t: &str) -> bool {
    token_problem(t).is_none()
}

/// Why a (trimmed) value is not a valid token, as the log line about `XEXAM_INTERNAL_TOKEN`: the same checks, in the
/// same order, and the same texts as the main backend's `InternalToken::new` (other characters before the length).
fn token_problem(t: &str) -> Option<&'static str> {
    if !t.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        Some("XEXAM_INTERNAL_TOKEN may contain only printable ASCII characters without spaces; AI link off")
    } else if t.len() < MIN_TOKEN_CHARS {
        Some("XEXAM_INTERNAL_TOKEN is too short (at least 32 characters); AI link off")
    } else {
        None
    }
}

/// The start error when `XEXAM_INTERNAL_TOKEN_REQUIRED=1` and no token is set.
pub const TOKEN_REQUIRED_MISSING: &str = "XEXAM_INTERNAL_TOKEN_REQUIRED=1 but XEXAM_INTERNAL_TOKEN is not set: set the same value (at least 32 printable ASCII characters, e.g. openssl rand -hex 32) on the backend and ai-service machines";

/// `XEXAM_AI_BACKEND_URL`: http or https, a host, an optional port, and nothing else (a single trailing `/` is allowed).
fn check_backend_url(url: &str) -> Result<(), String> {
    const BAD: &str = "XEXAM_AI_BACKEND_URL must be http:// or https:// plus the main backend's host and port, with no path (for example http://10.0.0.2:8765)";
    let u = reqwest::Url::parse(url).map_err(|_| BAD.to_string())?;
    let ok = matches!(u.scheme(), "http" | "https")
        && u.host_str().is_some()
        && matches!(u.path(), "" | "/")
        && u.query().is_none()
        && u.fragment().is_none()
        && u.username().is_empty()
        && u.password().is_none();
    if ok {
        Ok(())
    } else {
        Err(BAD.to_string())
    }
}

impl Link {
    /// Builds the link from the configuration (takes the token out of it).
    pub fn new(cfg: &mut Config) -> Result<Link, String> {
        check_backend_url(&cfg.backend_url)?;
        // A set but invalid XEXAM_INTERNAL_TOKEN turns the link off, like in the main backend: falling back to the file
        // would make the two services disagree about the token (and the line below would not be true). Both services
        // read it the same way: a blank value is unset (the configuration drops it), whitespace around the value is
        // removed (`str::trim`), and the rest is checked with the backend's rules and log texts. With
        // XEXAM_INTERNAL_TOKEN_REQUIRED=1 a missing or invalid token stops the start instead.
        let required = cfg.internal_token_required;
        let (env_token, off) = match cfg.internal_token.take() {
            Some(t) => match token_problem(t.trim()) {
                None => (Some(Zeroizing::new(t.trim().to_string())), false),
                Some(line) if required => {
                    return Err(format!("{line} (XEXAM_INTERNAL_TOKEN_REQUIRED=1)"));
                }
                Some(line) => {
                    tracing::warn!("{line}");
                    (None, true)
                }
            },
            None if required => return Err(TOKEN_REQUIRED_MISSING.to_string()),
            None => (None, false),
        };
        let link = Link {
            base: cfg.backend_url.clone(),
            client: crate::provider::backend_client(&cfg.version, &cfg.timeouts)?,
            env_token,
            off,
            file: cfg.link_dir.join(TOKEN_FILE),
            token: RwLock::new(None),
            state: Mutex::new(LinkState::default()),
            backend_total: cfg.timeouts.backend_total,
            lost: Arc::new(Notify::new()),
        };
        link.load();
        Ok(link)
    }

    /// Path of the token file.
    pub fn token_path(&self) -> &std::path::Path {
        &self.file
    }

    /// Whether the token comes from `XEXAM_INTERNAL_TOKEN`.
    pub fn from_env(&self) -> bool {
        self.env_token.is_some()
    }

    fn state(&self) -> std::sync::MutexGuard<'_, LinkState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn read_source(&self) -> Option<Zeroizing<String>> {
        if self.off {
            return None;
        }
        if let Some(t) = &self.env_token {
            return Some(t.clone());
        }
        let raw = Zeroizing::new(std::fs::read(&self.file).ok()?);
        // Whitespace around the content is ignored, as the main backend does (`str::trim`)
        let text = std::str::from_utf8(&raw).ok()?.trim();
        valid_token(text).then(|| Zeroizing::new(text.to_string()))
    }

    /// (Re)reads the token source; `true` when a token is loaded.
    pub fn load(&self) -> bool {
        let t = self.read_source();
        let present = t.is_some();
        if let Some(t) = t {
            *self.token.write().unwrap_or_else(|e| e.into_inner()) = Some(t);
        }
        present || self.has_token()
    }

    pub fn has_token(&self) -> bool {
        self.token
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }

    /// A copy of the current token.
    pub fn token(&self) -> Option<Zeroizing<String>> {
        self.token.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Writes the "waiting" line once (when the token is still missing).
    pub fn note_waiting(&self) {
        if self.off {
            return;
        }
        let mut st = self.state();
        if !st.waiting_logged {
            st.waiting_logged = true;
            tracing::info!(
                "AI link: waiting for the internal token at {}",
                self.file.display()
            );
        }
    }

    /// The token was refused (a 404 from `/internal/*`, or a statement whose HMAC does not verify): re-reads the source
    /// at most once per 5 s (30 s once the refusal was reported). Returns `true` when that produced a different token.
    pub fn note_rejected(&self) -> bool {
        let mut st = self.state();
        let now = Instant::now();
        let every = if st.refused {
            Duration::from_secs(30)
        } else {
            Duration::from_secs(5)
        };
        if st
            .last_reread
            .is_some_and(|t| now.saturating_duration_since(t) < every)
        {
            return false;
        }
        st.last_reread = Some(now);
        st.connected = false;
        let fresh = self.read_source();
        let mut cur = self.token.write().unwrap_or_else(|e| e.into_inner());
        let changed = match (&fresh, cur.as_ref()) {
            (Some(f), Some(c)) => f.as_str() != c.as_str(),
            (Some(_), None) => true,
            _ => false,
        };
        if changed {
            *cur = fresh;
            return true;
        }
        if !st.refused {
            st.refused = true;
            tracing::warn!(
                "AI link: the main service refused the internal token (XEXAM_INTERNAL_TOKEN must be the same for both services)"
            );
        }
        false
    }

    /// A call or a statement succeeded with the current token.
    pub fn note_ok(&self) {
        let mut st = self.state();
        st.refused = false;
        if !st.connected {
            st.connected = true;
            tracing::info!("AI link: connected to the main service");
        }
    }

    /// A statement verified with the current token. A purely local check: it says nothing about whether the main
    /// service can be reached, so it never sets "connected" (only real calls do).
    pub fn note_verified(&self) {
        self.state().refused = false;
    }

    /// `true` after a call to the main service succeeded and none failed since.
    pub fn is_connected(&self) -> bool {
        self.state().connected
    }

    /// The signal given when a call finds the main service gone after it was connected. The heartbeat task waits for it:
    /// the main service keeps the last state report in memory only, so after its restart AI+ would count as unavailable
    /// until the next regular report.
    pub fn lost_signal(&self) -> Arc<Notify> {
        self.lost.clone()
    }

    /// A call failed; `true` when the link was connected until now.
    fn note_failed(&self) -> bool {
        let mut st = self.state();
        let was = std::mem::replace(&mut st.connected, false);
        if was {
            tracing::info!("AI link: lost the main service");
        }
        was
    }

    /// The main service could not be reached, or the connection broke: a restart, most likely. An error status or an
    /// unreadable answer is not that (one failing route would ask for a report again and again).
    fn note_unreachable(&self) {
        if self.note_failed() {
            self.lost.notify_one();
        }
    }

    async fn call(&self, path: &str, body: serde_json::Value) -> Result<Vec<u8>, LinkError> {
        self.send(path, body, Mode::Control).await
    }

    /// A call of the study data routes (`/internal/ai/question`, `record`, `record-info`). The same request as
    /// [`Link::call`], but a 404 only fails this call (`LinkError::Rejected`): it does not re-read the token and does not
    /// mark the link as lost, because an ai-service newer than the backend (a data route the backend does not have yet)
    /// must not switch AI off for everyone. Transport errors, other statuses and oversize answers still count as a
    /// failed link; a good answer calls neither `note_ok` nor anything else (no "connected" line). The caller parses the
    /// answer and never touches the link state for a parse failure.
    pub async fn data_call(
        &self,
        path: &str,
        body: serde_json::Value,
    ) -> Result<Vec<u8>, LinkError> {
        self.send(path, body, Mode::Data).await
    }

    /// [`Link::data_call`], except that a 400 only fails this call (`LinkError::Refused`) and does not count as a failed
    /// link: a backend of an older version refuses a key it does not know (the bank create route's `categoryId`).
    pub async fn data_call_soft(
        &self,
        path: &str,
        body: serde_json::Value,
    ) -> Result<Vec<u8>, LinkError> {
        self.send(path, body, Mode::Soft).await
    }

    async fn send(
        &self,
        path: &str,
        body: serde_json::Value,
        mode: Mode,
    ) -> Result<Vec<u8>, LinkError> {
        self.send_with(path, body, mode, None).await
    }

    /// [`Link::send`] with a time limit of its own instead of the client one (a long poll).
    async fn send_with(
        &self,
        path: &str,
        body: serde_json::Value,
        mode: Mode,
        limit: Option<Duration>,
    ) -> Result<Vec<u8>, LinkError> {
        let Some(token) = self.token() else {
            return Err(LinkError::NoToken);
        };
        let mut value =
            reqwest::header::HeaderValue::from_str(&token).map_err(|_| LinkError::NoToken)?;
        value.set_sensitive(true);
        drop(token);
        let bytes = serde_json::to_vec(&body).map_err(|_| LinkError::Failed)?;
        let mut req = self
            .client
            .post(format!("{}{path}", self.base))
            .header("X-Xexam-Internal-Token", value)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(bytes);
        if let Some(limit) = limit {
            req = req.timeout(limit);
        }
        let sent = req.send().await;
        let mut resp = match sent {
            Ok(r) => r,
            Err(_) => {
                self.note_unreachable();
                return Err(LinkError::Failed);
            }
        };
        match resp.status().as_u16() {
            200 => {}
            404 => {
                if mode == Mode::Control {
                    self.note_rejected();
                }
                return Err(LinkError::Rejected);
            }
            // A refused activity batch says something about its content, not about the link
            400 if mode == Mode::Soft => return Err(LinkError::Refused),
            _ => {
                self.note_failed();
                return Err(LinkError::Failed);
            }
        }
        let mut buf = Vec::new();
        loop {
            match resp.chunk().await {
                Ok(Some(b)) => {
                    if buf.len() + b.len() > MAX_ANSWER {
                        self.note_failed();
                        return Err(LinkError::Failed);
                    }
                    buf.extend_from_slice(&b);
                }
                Ok(None) => break,
                Err(_) => {
                    self.note_unreachable();
                    return Err(LinkError::Failed);
                }
            }
        }
        Ok(buf)
    }

    fn parsed<T: for<'de> Deserialize<'de>>(&self, body: &[u8]) -> Result<T, LinkError> {
        match serde_json::from_slice::<T>(body) {
            Ok(v) => Ok(v),
            Err(_) => {
                self.note_failed();
                Err(LinkError::Failed)
            }
        }
    }

    /// Re-check of a session while an answer runs: `Some(user)` when it is still valid, `None` for `ok:false`.
    pub async fn introspect(&self, sid: &str, id: i64) -> Result<Option<SessionUser>, LinkError> {
        let body = self
            .call(
                "/internal/ai/introspect",
                serde_json::json!({"sid": sid, "id": id}),
            )
            .await?;
        let a: IntrospectAnswer = self.parsed(&body)?;
        let out = match (a.ok, a.user) {
            (true, Some(u)) if valid_role(&u.role) && u.id > 0 => Some(u),
            (false, None) => None,
            _ => {
                self.note_failed();
                return Err(LinkError::Failed);
            }
        };
        self.note_ok();
        Ok(out)
    }

    /// The users with the given ids that still exist, plus (with `holders`) every administrator and every user with AI+.
    pub async fn users(&self, ids: &[i64], holders: bool) -> Result<Vec<BackendUser>, LinkError> {
        let mut out: Vec<BackendUser> = Vec::new();
        let mut chunks: Vec<&[i64]> = ids.chunks(MAX_IDS).collect();
        if chunks.is_empty() {
            chunks.push(&[]);
        }
        for (i, chunk) in chunks.iter().enumerate() {
            let body = self
                .call(
                    "/internal/ai/users",
                    serde_json::json!({"ids": chunk, "holders": holders && i == 0}),
                )
                .await?;
            let a: UsersAnswer = self.parsed(&body)?;
            if a.users.iter().any(|u| !valid_role(&u.role) || u.id <= 0) {
                self.note_failed();
                return Err(LinkError::Failed);
            }
            for u in a.users {
                if !out.iter().any(|x| x.id == u.id) {
                    out.push(u);
                }
            }
        }
        out.sort_by_key(|u| u.id);
        self.note_ok();
        Ok(out)
    }

    /// Appends lines to the main System log.
    pub async fn log(&self, lines: &[LogLine]) -> Result<(), LinkError> {
        let items: Vec<serde_json::Value> = lines
            .iter()
            .map(|l| serde_json::json!({"level": l.level, "message": l.message}))
            .collect();
        let body = self
            .call("/internal/ai/log", serde_json::json!({ "lines": items }))
            .await?;
        let a: OkAnswer = self.parsed(&body)?;
        if !a.ok {
            self.note_failed();
            return Err(LinkError::Failed);
        }
        self.note_ok();
        Ok(())
    }

    /// Delivers a batch of activity events (`POST /internal/ai/activity`, at most 50). `Rejected` = the backend does not
    /// have the route (yet), `Refused` = it refused the batch; neither touches the link state.
    pub async fn activity(&self, events: &[serde_json::Value]) -> Result<(), LinkError> {
        let body = self
            .send(
                "/internal/ai/activity",
                serde_json::json!({ "events": events }),
                Mode::Soft,
            )
            .await?;
        let a: OkAnswer = self.parsed(&body)?;
        if !a.ok {
            self.note_failed();
            return Err(LinkError::Failed);
        }
        self.note_ok();
        Ok(())
    }

    /// Sends one state report (`POST /internal/ai/heartbeat`, contracts 2.2). The answer must be exactly
    /// `{"ok": true}`; an accepted report is remembered for [`Link::report_fresh`]. Never logged.
    pub async fn heartbeat(&self, report: serde_json::Value) -> Result<(), LinkError> {
        let body = self.call("/internal/ai/heartbeat", report).await?;
        let a: OkAnswer = self.parsed(&body)?;
        if !a.ok {
            self.note_failed();
            return Err(LinkError::Failed);
        }
        self.state().last_report = Some(Instant::now());
        self.note_ok();
        Ok(())
    }

    // v1.4: the external IP-location lookup (`/internal/ai/geo/*`).
    //
    // Data-call semantics: a 404 only fails the call (an older backend without the routes must not switch AI off), and a
    // good answer sets no "connected" state. An answer that does not match its schema is a failed call that leaves the
    // link state alone.

    /// Long poll: asks the backend which addresses need a place (`POST /internal/ai/geo/next`). The call may last up
    /// to `wait_ms` (at most 20 000) plus the usual backend time limit. An answer holds 0 to 10 jobs.
    pub async fn geo_next(&self, wait_ms: u64) -> Result<Vec<GeoJob>, LinkError> {
        let wait = wait_ms.min(GEO_POLL_MAX_MS);
        let body = self
            .send_with(
                "/internal/ai/geo/next",
                serde_json::json!({ "waitMs": wait }),
                Mode::Data,
                Some(Duration::from_millis(wait) + self.backend_total),
            )
            .await?;
        let a: GeoNextAnswer = serde_json::from_slice(&body).map_err(|_| LinkError::Failed)?;
        if a.lookups.len() > GEO_BATCH_MAX {
            return Err(LinkError::Failed);
        }
        let mut out = Vec::with_capacity(a.lookups.len());
        for j in a.lookups {
            let ip: std::net::IpAddr = j.ip.parse().map_err(|_| LinkError::Failed)?;
            if !crate::util::is_lower_hex(&j.id, 16) {
                return Err(LinkError::Failed);
            }
            out.push(GeoJob { id: j.id, ip });
        }
        Ok(out)
    }

    /// Posts the places and failures of a batch (`POST /internal/ai/geo/result`, 1 to 10 results).
    pub async fn geo_result(&self, items: &[GeoOutcome]) -> Result<(), LinkError> {
        let results: Vec<serde_json::Value> = items
            .iter()
            .map(|o| match &o.result {
                Ok(place) => serde_json::json!({"id": o.id, "ok": true, "place": place.to_json()}),
                Err(code) => serde_json::json!({"id": o.id, "ok": false, "code": code.as_str()}),
            })
            .collect();
        let body = self
            .send(
                "/internal/ai/geo/result",
                serde_json::json!({ "results": results }),
                Mode::Data,
            )
            .await?;
        let a: OkAnswer = serde_json::from_slice(&body).map_err(|_| LinkError::Failed)?;
        if a.ok {
            Ok(())
        } else {
            Err(LinkError::Failed)
        }
    }

    /// Sets the location source in the main backend (`POST /internal/ai/geo/source`) and returns the source now in
    /// effect.
    pub async fn geo_source_set(&self, source: GeoSource) -> Result<GeoSource, LinkError> {
        self.geo_source_call(serde_json::json!({ "source": source.as_str() }))
            .await
    }

    /// Reads the location source of the main backend.
    pub async fn geo_source_get(&self) -> Result<GeoSource, LinkError> {
        self.geo_source_call(serde_json::json!({})).await
    }

    async fn geo_source_call(&self, body: serde_json::Value) -> Result<GeoSource, LinkError> {
        let raw = self
            .send("/internal/ai/geo/source", body, Mode::Data)
            .await?;
        let a: GeoSourceAnswer = serde_json::from_slice(&raw).map_err(|_| LinkError::Failed)?;
        GeoSource::parse(&a.source).ok_or(LinkError::Failed)
    }

    // v3.1: the web push courier (`/internal/ai/push/*`). Data-call semantics like the geo routes: a 404 (an older
    // backend without the routes) only fails the call.

    /// Long poll: asks the backend for due push messages (`POST /internal/ai/push/next`). The call may last up to
    /// `wait_ms` (at most 20 000) plus the usual backend time limit. The answer is returned as it came (the worker
    /// refuses a batch of more than [`PUSH_BATCH_MAX`] jobs whole); each job is validated by the worker.
    pub async fn push_next(&self, wait_ms: u64) -> Result<Vec<PushJob>, LinkError> {
        let wait = wait_ms.min(PUSH_POLL_MAX_MS);
        let body = self
            .send_with(
                "/internal/ai/push/next",
                serde_json::json!({ "waitMs": wait }),
                Mode::Data,
                Some(Duration::from_millis(wait) + self.backend_total),
            )
            .await?;
        let a: PushNextAnswer = serde_json::from_slice(&body).map_err(|_| LinkError::Failed)?;
        Ok(a.jobs
            .into_iter()
            .map(|j| PushJob {
                id: j.id,
                tries: j.tries,
                endpoint: j.endpoint,
                ttl: j.ttl,
                urgency: j.urgency,
                topic: j.topic,
                authorization: j.authorization,
                body: j.body,
            })
            .collect())
    }

    /// Posts the outcomes of a batch (`POST /internal/ai/push/result`, 1 to 20 results).
    pub async fn push_result(&self, items: &[PushResult]) -> Result<(), LinkError> {
        if items.is_empty() || items.len() > PUSH_BATCH_MAX {
            return Err(LinkError::Failed);
        }
        let results: Vec<serde_json::Value> = items
            .iter()
            .map(|r| {
                serde_json::json!({
                    "id": r.id,
                    "tries": r.tries,
                    "outcome": r.outcome.as_str(),
                    "status": r.status,
                    "retryAfter": r.retry_after,
                })
            })
            .collect();
        let body = self
            .send(
                "/internal/ai/push/result",
                serde_json::json!({ "results": results }),
                Mode::Data,
            )
            .await?;
        let a: OkAnswer = serde_json::from_slice(&body).map_err(|_| LinkError::Failed)?;
        if a.ok {
            Ok(())
        } else {
            Err(LinkError::Failed)
        }
    }

    /// `true` while the backend accepted a report less than [`REPORT_STALE`] ago.
    pub fn report_fresh(&self) -> bool {
        self.state()
            .last_report
            .is_some_and(|t| t.elapsed() < REPORT_STALE)
    }

    /// Tests: makes the last accepted report look `by` older (never used by the service itself).
    #[doc(hidden)]
    pub fn age_report_for_tests(&self, by: Duration) {
        let mut st = self.state();
        st.last_report = st.last_report.and_then(|t| t.checked_sub(by));
    }

    /// Keeps trying to load a missing token every 5 s (logging the waiting line once).
    pub async fn wait_for_token(&self, mut stop: tokio::sync::watch::Receiver<bool>) {
        if self.off {
            return;
        }
        loop {
            if self.load() {
                return;
            }
            self.note_waiting();
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
                _ = stop.changed() => return,
            }
        }
    }
}

fn valid_role(r: &str) -> bool {
    r == "admin" || r == "user"
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    const NOT_PRINTABLE: &str =
        "XEXAM_INTERNAL_TOKEN may contain only printable ASCII characters without spaces; AI link off";
    const TOO_SHORT: &str =
        "XEXAM_INTERNAL_TOKEN is too short (at least 32 characters); AI link off";

    /// A link whose `XEXAM_INTERNAL_TOKEN` is `value` (the link directory does not exist: no file fallback).
    fn link_with_env_token(value: &str) -> Link {
        let dir = std::env::temp_dir().join("xexam-ai-service-link-unit-test-no-such-dir");
        let map: HashMap<&str, String> = [
            ("XEXAM_INTERNAL_TOKEN", value.to_string()),
            ("XEXAM_LINK_DIR", dir.display().to_string()),
        ]
        .into_iter()
        .collect();
        let mut cfg = Config::from_env_with(&|k| map.get(k).cloned());
        Link::new(&mut cfg).expect("link")
    }

    #[test]
    fn env_token_rules_and_texts_match_the_backend() {
        let ok = "a".repeat(43);
        assert_eq!(token_problem(&ok), None);
        assert_eq!(token_problem(&"a".repeat(32)), None);
        // 40 characters with a space inside: the reason is the space, not the length
        let inner = format!("{} {}", "a".repeat(20), "b".repeat(19));
        assert_eq!(inner.len(), 40);
        assert_eq!(token_problem(&inner), Some(NOT_PRINTABLE));
        // a short value with another character: the character is named first, as in the backend
        assert_eq!(token_problem("short\u{e9}"), Some(NOT_PRINTABLE));
        assert_eq!(token_problem("too-short"), Some(TOO_SHORT));
        assert_eq!(token_problem(&"a".repeat(31)), Some(TOO_SHORT));

        // invalid (also once trimmed): the link is off, no file fallback
        for bad in [
            inner,
            "too-short".to_string(),
            format!(" {} ", "a".repeat(31)),
        ] {
            let link = link_with_env_token(&bad);
            assert!(!link.has_token(), "{bad:?}");
            assert!(!link.from_env(), "{bad:?}");
            assert!(!link.load(), "{bad:?}");
        }
        // whitespace around the value is removed, as the backend does: both services use the same token
        for padded in [
            ok.clone(),
            format!("{ok} "),
            format!("{ok}\r"),
            format!("{ok}\r\n"),
            format!("\t {ok}"),
        ] {
            let link = link_with_env_token(&padded);
            assert!(link.has_token(), "{padded:?}");
            assert!(link.from_env(), "{padded:?}");
            assert_eq!(
                link.token().as_deref().map(String::as_str),
                Some(ok.as_str()),
                "{padded:?}"
            );
        }
    }

    #[test]
    fn a_verified_statement_does_not_mean_connected() {
        let link = link_with_env_token(&"a".repeat(43));
        link.note_verified();
        link.note_verified();
        assert!(!link.is_connected());
        link.note_ok();
        assert!(link.is_connected());
        link.note_verified();
        assert!(link.is_connected());
        link.note_failed();
        assert!(!link.is_connected());
        link.note_verified();
        assert!(!link.is_connected());
    }

    fn link_err(pairs: &[(&str, &str)]) -> String {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let mut cfg = Config::from_env_with(&|k| map.get(k).cloned());
        Link::new(&mut cfg)
            .err()
            .expect("the link must refuse this configuration")
    }

    #[test]
    fn a_required_token_that_is_missing_or_invalid_stops_the_start_without_the_value() {
        let msg = link_err(&[("XEXAM_INTERNAL_TOKEN_REQUIRED", "1")]);
        assert_eq!(msg, TOKEN_REQUIRED_MISSING);
        let secret = "fake-secret-with a space-0123456789abcdef";
        let msg = link_err(&[
            ("XEXAM_INTERNAL_TOKEN_REQUIRED", "1"),
            ("XEXAM_INTERNAL_TOKEN", secret),
        ]);
        assert_eq!(
            msg,
            format!("{NOT_PRINTABLE} (XEXAM_INTERNAL_TOKEN_REQUIRED=1)")
        );
        assert!(!msg.contains("fake-secret"));
        let msg = link_err(&[
            ("XEXAM_INTERNAL_TOKEN_REQUIRED", "true"),
            ("XEXAM_INTERNAL_TOKEN", "short-fake"),
        ]);
        assert_eq!(
            msg,
            format!("{TOO_SHORT} (XEXAM_INTERNAL_TOKEN_REQUIRED=1)")
        );
        assert!(!msg.contains("short-fake"));
        // a valid token starts normally
        let map: HashMap<&str, String> = [
            ("XEXAM_INTERNAL_TOKEN_REQUIRED", "1".to_string()),
            ("XEXAM_INTERNAL_TOKEN", "a".repeat(40)),
        ]
        .into_iter()
        .collect();
        let mut cfg = Config::from_env_with(&|k| map.get(k).cloned());
        assert!(Link::new(&mut cfg).is_ok());
    }

    #[test]
    fn the_backend_url_may_be_http_or_https_without_a_path() {
        for ok in [
            "http://10.0.0.2:8765",
            "https://backend.example.test",
            "https://backend.example.test:8443/",
            "http://[fd00::2]:8765",
        ] {
            assert!(check_backend_url(ok).is_ok(), "{ok}");
        }
        for bad in [
            "ftp://10.0.0.2",
            "10.0.0.2:8765",
            "http://",
            "http://10.0.0.2/api",
            "http://10.0.0.2:8765?x=1",
            "http://10.0.0.2:8765#frag",
            "http://user:pw@10.0.0.2:8765",
            "http://user@10.0.0.2:8765",
        ] {
            let msg = link_err(&[("XEXAM_AI_BACKEND_URL", bad)]);
            assert!(
                msg.starts_with("XEXAM_AI_BACKEND_URL must be http:// or https://"),
                "{bad}"
            );
            assert!(!msg.contains("pw"), "{bad}");
        }
    }
}
