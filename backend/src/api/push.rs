//! v3.1 web push routes: `GET /api/push/config`, `POST /api/push/subscribe`, `POST /api/push/test` (contracts B.8).
//!
//! The browser's subscription is validated here (key id, endpoint allow-list, the two keys) and stored by
//! [`crate::database::store::PushSubscribe`]; the notification texts, the quiet hours and the encryption are applied later,
//! when the courier leases a message (`api/internal.rs`).

use super::auth::Authed;
use super::json::PyVal;
use super::response::{
    json_resp, MSG_BAD_REQUEST, MSG_PUSH_BAD_ENDPOINT, MSG_PUSH_BAD_KEYS, MSG_PUSH_DISABLED,
    MSG_PUSH_NO_DEVICE, MSG_PUSH_OFF, MSG_PUSH_REQUIRES_FEATURE, MSG_PUSH_STALE_KEY,
    MSG_PUSH_TEST_BUSY,
};
use super::{blocking, AppState};
use crate::activity::{Actor, Entry};
use crate::database::store::{
    KindChange, KindSetting, PushSettingsChange, PushSubscribe, PushSubscribed, PushTestOutcome,
};
use crate::error::AppError;
use crate::push::{allow, b64_lenient, ece};
use crate::security::base64url_nopad;
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::json;

/// The largest `expirationTime` accepted (milliseconds): the largest JavaScript date.
const MAX_EXPIRATION_MS: i128 = 8_640_000_000_000_000;

fn bad_request() -> AppError {
    AppError::BadRequest(MSG_BAD_REQUEST.to_string())
}

fn coded(status: u16, msg: &'static str, code: &'static str) -> AppError {
    AppError::Coded { status, msg, code }
}

/// `GET /api/push/config` → `{"publicKey", "keyId", "courier"}`; the first two are `null` while push is off (no usable key).
pub(super) async fn config(st: &AppState, _a: &Authed) -> Result<Response, AppError> {
    let courier = st.0.push.courier_connected(st.0.store.unix_now());
    let body = match st.0.push.key() {
        Some(key) => {
            json!({"publicKey": key.public_b64(), "keyId": key.key_id(), "courier": courier})
        }
        None => json!({"publicKey": null, "keyId": null, "courier": courier}),
    };
    Ok(json_resp(StatusCode::OK, &body, false))
}

/// `POST /api/push/subscribe` `{"endpoint", "keys": {"p256dh", "auth"}, "expirationTime", "keyId"}` → `{"device": DeviceJson}`.
pub(super) async fn subscribe(
    st: &AppState,
    a: &Authed,
    data: &PyVal,
) -> Result<Response, AppError> {
    // The app always says hello first, which gives the session its device
    let Some(device) = a.device_id else {
        return Err(bad_request());
    };
    if !data.is_dict() {
        return Err(bad_request());
    }
    // 1. shapes
    let Some(PyVal::Str(endpoint)) = data.get("endpoint") else {
        return Err(bad_request());
    };
    let Some(PyVal::Str(key_id)) = data.get("keyId") else {
        return Err(bad_request());
    };
    let Some(keys @ PyVal::Dict(_)) = data.get("keys") else {
        return Err(bad_request());
    };
    let (Some(PyVal::Str(p256dh)), Some(PyVal::Str(auth))) = (keys.get("p256dh"), keys.get("auth"))
    else {
        return Err(bad_request());
    };
    let expires_at: Option<i64> = match data.get("expirationTime") {
        None | Some(PyVal::Null) => None,
        Some(PyVal::Int(ms)) if (0..=MAX_EXPIRATION_MS).contains(ms) => Some((*ms / 1000) as i64),
        Some(PyVal::Float(ms))
            if ms.is_finite() && *ms >= 0.0 && *ms <= MAX_EXPIRATION_MS as f64 =>
        {
            Some((*ms / 1000.0).floor() as i64)
        }
        _ => return Err(bad_request()),
    };
    // 2. the server's key may have changed since the app read /api/push/config
    match st.0.push.key() {
        Some(k) if k.key_id() == *key_id => {}
        _ => return Err(coded(409, MSG_PUSH_STALE_KEY, "push.staleKey")),
    }
    // 3. the endpoint
    if !allow::endpoint_allowed(endpoint) {
        return Err(coded(400, MSG_PUSH_BAD_ENDPOINT, "push.badEndpoint"));
    }
    // 4. the keys (padding and the standard alphabet are tolerated; the stored form is canonical)
    let bad_keys = || coded(400, MSG_PUSH_BAD_KEYS, "push.badKeys");
    let p = b64_lenient(p256dh).ok_or_else(bad_keys)?;
    let au = b64_lenient(auth).ok_or_else(bad_keys)?;
    if p.len() != 65 || p[0] != 0x04 || au.len() != 16 || !ece::check_public_key(&p) {
        return Err(bad_keys());
    }
    let req = PushSubscribe {
        endpoint: endpoint.clone(),
        p256dh: base64url_nopad(&p),
        auth: base64url_nopad(&au),
        key_id: key_id.clone(),
        expires_at,
    };
    let store = st.0.store.clone();
    let user = a.user.id;
    let now = store.unix_now();
    let outcome = blocking(move || store.push_subscribe(user, device, &req, now)).await?;
    match outcome {
        PushSubscribed::Off => return Err(coded(409, MSG_PUSH_OFF, "push.off")),
        PushSubscribed::NoDevice => return Err(bad_request()),
        PushSubscribed::New => {
            // A brand-new subscription for this device (not a re-confirm of the same endpoint)
            st.0.activity
                .record(Entry::new(Actor::of(&a.user), "settings.pushOn").client(&a.client));
        }
        PushSubscribed::Unchanged | PushSubscribed::Confirmed => {}
    }
    let store = st.0.store.clone();
    let device_json = blocking(move || store.device_json(user, device, Some(device))).await?;
    Ok(json_resp(
        StatusCode::OK,
        &json!({ "device": device_json }),
        false,
    ))
}

/// `POST /api/push/test` → `{"ok": true, "courier": bool}`: one test notification for this device (no quiet hours).
pub(super) async fn test(st: &AppState, a: &Authed) -> Result<Response, AppError> {
    let Some(device) = a.device_id else {
        return Err(bad_request());
    };
    let store = st.0.store.clone();
    let push = st.0.push.clone();
    let user = a.user.id;
    let now = store.unix_now();
    let outcome =
        blocking(move || store.push_test(user, device, now, || push.test_allowed(device, now)))
            .await?;
    match outcome {
        PushTestOutcome::Disabled => Err(coded(409, MSG_PUSH_DISABLED, "push.disabled")),
        PushTestOutcome::Off => Err(coded(409, MSG_PUSH_OFF, "push.off")),
        PushTestOutcome::NoDevice => Err(coded(409, MSG_PUSH_NO_DEVICE, "push.noDevice")),
        PushTestOutcome::Busy => Err(coded(429, MSG_PUSH_TEST_BUSY, "push.testBusy")),
        PushTestOutcome::Queued => {
            st.0.push.wake();
            Ok(json_resp(
                StatusCode::OK,
                &json!({"ok": true, "courier": st.0.push.courier_connected(now)}),
                false,
            ))
        }
    }
}

/// The `kinds` object of the push settings: `{"remind": {"enabled", "from", "to"}, "bank", "grant", "version"}` (the test
/// notification is not listed: always on, always all day).
fn kinds_json(kinds: &[(&'static str, KindSetting)]) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    for (k, v) in kinds {
        m.insert(
            (*k).to_string(),
            json!({ "enabled": v.enabled, "from": v.from, "to": v.to }),
        );
    }
    serde_json::Value::Object(m)
}

/// An hour of a sending window: an integer 0..=24 (the pair is checked by the store: `from` 0..=23, `to` 1..=24, not equal).
fn hour_field(v: &PyVal) -> Result<i64, AppError> {
    match v {
        PyVal::Int(n) if (0..=24).contains(n) => Ok(*n as i64),
        _ => Err(bad_request()),
    }
}

/// The optional `kinds` of a settings body: `{"<kind>": {"enabled"?: bool, "from"?: 0..24, "to"?: 0..24}}` (unknown kinds,
/// `test` included, and anything else are 400).
fn parse_kinds(v: &PyVal) -> Result<Vec<(String, KindChange)>, AppError> {
    let PyVal::Dict(items) = v else {
        return Err(bad_request());
    };
    let mut out = Vec::new();
    for (kind, body) in items {
        if !crate::database::store::PUSH_KINDS.contains(&kind.as_str()) || !body.is_dict() {
            return Err(bad_request());
        }
        let PyVal::Dict(fields) = body else {
            return Err(bad_request());
        };
        let mut ch = KindChange::default();
        for (key, val) in fields {
            match (key.as_str(), val) {
                ("enabled", PyVal::Bool(b)) => ch.enabled = Some(*b),
                ("from", v) => ch.from = Some(hour_field(v)?),
                ("to", v) => ch.to = Some(hour_field(v)?),
                _ => return Err(bad_request()),
            }
        }
        out.push((kind.clone(), ch));
    }
    Ok(out)
}

/// `POST /api/users/push-settings` `{"enabled"?: bool, "required"?: bool, "kinds"?: {...}}` (at least one) →
/// `{"enabled", "required", "kinds"}`. `required` can only be on while the feature is on (409 `push.requiresFeature`);
/// turning the feature off turns `required` off too. Entry `users.pushSettings` with the new values.
pub(super) async fn settings(
    st: &AppState,
    a: &Authed,
    data: &PyVal,
) -> Result<Response, AppError> {
    if !data.is_dict() {
        return Err(bad_request());
    }
    let field = |key: &str| -> Result<Option<bool>, AppError> {
        match data.get(key) {
            None => Ok(None),
            Some(PyVal::Bool(b)) => Ok(Some(*b)),
            Some(_) => Err(bad_request()),
        }
    };
    let (enabled, required) = (field("enabled")?, field("required")?);
    let kinds = data.get("kinds").map(parse_kinds).transpose()?;
    if enabled.is_none() && required.is_none() && kinds.is_none() {
        return Err(bad_request());
    }
    let store = st.0.store.clone();
    let admin = a.user.id;
    let note = blocking(move || {
        // A window that is not valid (equal hours, `from` 24, `to` 0, ...) is refused before anything is written
        if let Some(ch) = &kinds {
            if !store.push_kinds_valid(ch)? {
                return Ok(Err(true));
            }
        }
        let (mut en, mut req) = store.push_settings()?;
        if enabled.is_some() || required.is_some() {
            match store.set_push_settings(enabled, required, Some(admin))? {
                PushSettingsChange::Done(e, r) => (en, req) = (e, r),
                PushSettingsChange::RequiresFeature => return Ok(Err(false)),
            }
        }
        let list = match kinds {
            Some(ch) => store.set_push_kinds(&ch, Some(admin))?,
            None => Some(store.push_kinds()?),
        };
        Ok(list
            .map(|l| json!({ "enabled": en, "required": req, "kinds": kinds_json(&l) }))
            .ok_or(true))
    })
    .await?;
    let note = match note {
        Ok(n) => n,
        Err(true) => return Err(bad_request()),
        Err(false) => {
            return Err(coded(
                409,
                MSG_PUSH_REQUIRES_FEATURE,
                "push.requiresFeature",
            ))
        }
    };
    st.0.activity.reload_settings(&st.0.store);
    Ok(crate::activity::with_note(
        json_resp(StatusCode::OK, &note, false),
        None,
        Some(note.clone()),
    ))
}

/// `GET /api/users/push` → `{"enabled", "required", "kinds", "users": [{"id", "username", "displayName", "role", "accountPush",
/// "devices", "pushDevices"}]}` ordered by id.
pub(super) async fn users_list(st: &AppState) -> Result<Response, AppError> {
    let store = st.0.store.clone();
    let body = blocking(move || {
        let (enabled, required) = store.push_settings()?;
        let kinds = kinds_json(&store.push_kinds()?);
        let counts = store.push_device_counts()?;
        let users: Vec<_> = store
            .push_user_rows()?
            .into_iter()
            .map(|(id, username, display_name, role, account_push)| {
                let (devices, push_devices) = counts.get(&id).copied().unwrap_or((0, 0));
                json!({
                    "id": id,
                    "username": username,
                    "displayName": display_name,
                    "role": role,
                    "accountPush": account_push,
                    "devices": devices,
                    "pushDevices": push_devices,
                })
            })
            .collect();
        Ok(json!({ "enabled": enabled, "required": required, "kinds": kinds, "users": users }))
    })
    .await?;
    Ok(json_resp(StatusCode::OK, &body, false))
}
