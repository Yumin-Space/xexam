//! The unfinished practices / exams of the account: `GET` / `POST /api/study/saved` and `POST /api/study/saved/discard`
//! (v3.8: the whole state, shared by every device of the user; v3.1 had only a marker per browser for the reminders).
//!
//! A page sends the state of its session or only what changed since its last confirmed write, with the revision that is based
//! on; the store merges and answers with the new revision (see `store::saved` and `database::saved_state`). A body without
//! `base` comes from a v3.7 page and gets the v3.7 behaviour. A finished session (`POST /api/attempt`) ends its row.
//!
//! What a state holds is never logged.

use super::auth::Authed;
use super::json::PyVal;
use super::response::{json_resp, MSG_BAD_REQUEST};
use super::{blocking, query_once, AppState};
use crate::database::saved_state::{SavedState, StatePatch, MAX_STATE_BYTES};
use crate::database::store::{SavedChange, SavedEnd, SavedOutcome, SavedReport, SavedWrite};
use crate::error::AppError;
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Map, Value};

/// Largest number of questions in one session.
const MAX_TOTAL: i128 = 100_000;
/// `startedAt` (the browser clock, unix seconds) is below this.
const MAX_STARTED_AT: i128 = 1 << 41;
/// Largest `timeLeft` (seconds): the longest exam limit.
const MAX_TIME_LEFT: i128 = 36_000;
/// Largest `base`: far above any real revision, and exact in a browser.
const MAX_BASE: i128 = 1 << 50;
/// Most sessions one request may give up.
const MAX_REPLACES: usize = 20;

fn bad_request() -> AppError {
    AppError::BadRequest(MSG_BAD_REQUEST.to_string())
}

/// A session key: 32 lower-case hex digits.
fn is_key(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn key_of(data: &PyVal) -> Result<String, AppError> {
    match data.get("key") {
        Some(PyVal::Str(s)) if is_key(s) => Ok(s.clone()),
        _ => Err(bad_request()),
    }
}

fn int_in(v: Option<&PyVal>, lo: i128, hi: i128) -> Result<i64, AppError> {
    match v {
        Some(PyVal::Int(i)) if (lo..=hi).contains(i) => Ok(*i as i64),
        _ => Err(bad_request()),
    }
}

/// A request value as plain JSON; a number JSON cannot hold becomes null (and is refused or left out where it is read).
fn plain(v: &PyVal) -> Value {
    match v {
        PyVal::Null => Value::Null,
        PyVal::Bool(b) => Value::Bool(*b),
        PyVal::Int(i) => i64::try_from(*i).map_or(Value::Null, Value::from),
        PyVal::Float(f) => serde_json::Number::from_f64(*f).map_or(Value::Null, Value::Number),
        PyVal::Str(s) => Value::String(s.clone()),
        PyVal::List(items) => Value::Array(items.iter().map(plain).collect()),
        PyVal::Dict(entries) => Value::Object(
            entries
                .iter()
                .map(|(k, v)| (k.clone(), plain(v)))
                .collect::<Map<_, _>>(),
        ),
    }
}

/// The part every report has: `{"key", "kind", "answered", "total", "startedAt", "timeLeft"}`.
fn report_of(data: &PyVal) -> Result<SavedReport, AppError> {
    let key = key_of(data)?;
    let kind = match data.get("kind") {
        Some(PyVal::Str(s)) if s == "exam" || s == "practice" => s.clone(),
        _ => return Err(bad_request()),
    };
    let total = int_in(data.get("total"), 1, MAX_TOTAL)?;
    let answered = int_in(data.get("answered"), 0, i128::from(total))?;
    let started_at = int_in(data.get("startedAt"), 1, MAX_STARTED_AT - 1)?;
    let time_left = match data.get("timeLeft") {
        None | Some(PyVal::Null) => None,
        // Only a timed exam has a time left
        v @ Some(_) if kind == "exam" => Some(int_in(v, 0, MAX_TIME_LEFT)?),
        Some(_) => return Err(bad_request()),
    };
    Ok(SavedReport {
        key,
        kind,
        answered,
        total,
        started_at,
        time_left,
    })
}

/// Exactly one of `state` and `patch`.
fn change_of(data: &PyVal, r: &SavedReport) -> Result<SavedChange, AppError> {
    match (data.get("state"), data.get("patch")) {
        (Some(state), None) => {
            let state = SavedState::read(plain(state), &r.key, &r.kind, r.started_at)
                .ok_or_else(bad_request)?;
            if state.to_json().to_string().len() > MAX_STATE_BYTES {
                return Err(bad_request());
            }
            Ok(SavedChange::State(Box::new(state)))
        }
        (None, Some(patch)) => StatePatch::read(plain(patch))
            .map(SavedChange::Patch)
            .ok_or_else(bad_request),
        _ => Err(bad_request()),
    }
}

/// The sessions given up for this one (optional).
fn replaces_of(data: &PyVal) -> Result<Vec<String>, AppError> {
    match data.get("replaces") {
        None | Some(PyVal::Null) => Ok(Vec::new()),
        Some(PyVal::List(items)) if items.len() <= MAX_REPLACES => items
            .iter()
            .map(|x| match x {
                PyVal::Str(s) if is_key(s) => Ok(s.clone()),
                _ => Err(bad_request()),
            })
            .collect(),
        Some(_) => Err(bad_request()),
    }
}

/// `POST /api/study/saved`: see the module text and `docs/en/api.md`.
pub(super) async fn report(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    let Some(device) = a.device_id else {
        return Err(bad_request());
    };
    if !data.is_dict() {
        return Err(bad_request());
    }
    let report = report_of(data)?;
    let store = st.0.store.clone();
    let user = a.user.id;
    let now = store.unix_now();
    let Some(base) = data.get("base") else {
        // A v3.7 page. A disabled account answers 401 through `blocking`; a device that is not the user's cannot happen for a
        // session row
        if !blocking(move || store.saved_report(user, device, &report, now)).await? {
            return Err(bad_request());
        }
        return Ok(json_resp(StatusCode::OK, &json!({ "ok": true }), false));
    };
    let write = SavedWrite {
        base: int_in(Some(base), 0, MAX_BASE)?,
        change: change_of(data, &report)?,
        replaces: replaces_of(data)?,
        report,
    };
    let (outcome, stamp) = blocking(move || store.saved_write(user, device, write, now)).await?;
    let mut body = match outcome {
        SavedOutcome::NoDevice | SavedOutcome::TooLarge => return Err(bad_request()),
        SavedOutcome::Saved { rev, state } => {
            let mut b = json!({ "ok": true, "rev": rev });
            if let Some(state) = state {
                b["state"] = state;
            }
            b
        }
        SavedOutcome::Ended(end) => {
            let mut b = json!({ "ok": false, "ended": end.as_str() });
            if let SavedEnd::Finished(Some(id)) = end {
                b["recordId"] = json!(id);
            }
            b
        }
        SavedOutcome::NeedState => json!({ "ok": false, "need": "state" }),
    };
    body["stamp"] = json!(stamp);
    Ok(json_resp(StatusCode::OK, &body, false))
}

/// `POST /api/study/saved/discard` `{"key"}` → `{"ok": true, "stamp"}` (a session the server never saw is not an error).
pub(super) async fn discard(st: &AppState, a: &Authed, data: &PyVal) -> Result<Response, AppError> {
    if !data.is_dict() {
        return Err(bad_request());
    }
    let key = key_of(data)?;
    let store = st.0.store.clone();
    let user = a.user.id;
    let now = store.unix_now();
    let stamp = blocking(move || store.saved_discard(user, &key, now)).await?;
    Ok(json_resp(
        StatusCode::OK,
        &json!({ "ok": true, "stamp": stamp }),
        false,
    ))
}

/// `GET /api/study/saved?have=<key>`: the unfinished sessions of the account; `have` (optional) is the key the page holds.
pub(super) async fn list(
    st: &AppState,
    a: &Authed,
    query: Option<&str>,
    head_only: bool,
) -> Result<Response, AppError> {
    let have = query_once(query, "have")?;
    if have.as_deref().is_some_and(|k| !is_key(k)) {
        return Err(bad_request());
    }
    let store = st.0.store.clone();
    let (user, device) = (a.user.id, a.device_id);
    let body = blocking(move || store.saved_list(user, device, have.as_deref())).await?;
    Ok(json_resp(StatusCode::OK, &body, head_only))
}
