//! v3.1: the two notification switches of the "User notifications" tab: `push.enabled` (default on) and `push.required`
//! (default off), `POST /api/users/push-settings`, `GET /api/users/push`, the `push` block of `GET /api/auth/state`, the
//! forced account switch for plain users, and "feature off means nothing is queued". Real database, store and router; made-up
//! users only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use pc::Env;
use serde_json::{json, Value};
use xexam_backend::database::store::PushTestOutcome;

const MSG_REQUIRED: &str = "通知需要保持开启，不能关闭。";
const MSG_REQUIRES_FEATURE: &str = "需要先开启通知功能。";
const MSG_DISABLED: &str = "通知功能目前未开启。";

fn keys(v: &Value) -> Vec<String> {
    v.as_object()
        .expect("object")
        .keys()
        .cloned()
        .collect::<Vec<_>>()
}

/// The two switches of a settings answer (v3.2: it also carries `kinds`, keys enabled, required, kinds).
fn switches(j: &Value) -> Value {
    assert_eq!(keys(j), ["enabled", "required", "kinds"]);
    json!({"enabled": j["enabled"], "required": j["required"]})
}

async fn set(e: &Env, cookie: &str, body: Value) -> apic::Resp {
    e.post("/api/users/push-settings", cookie, body).await
}

async fn state(e: &Env, cookie: &str) -> Value {
    e.get("/api/auth/state", cookie).await.json()
}

fn coded(r: &apic::Resp, status: u16, msg: &str, code: &str) {
    assert_eq!(r.status.as_u16(), status, "{}", r.text());
    assert_eq!(r.json(), json!({"error": msg, "code": code}));
}

#[tokio::test]
async fn the_defaults_are_feature_on_required_off_and_only_administrators_read_them() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.login("kim").await;
    let r = e.get("/api/users/push", &admin).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let j = r.json();
    assert_eq!(keys(&j), ["enabled", "required", "kinds", "users"]);
    assert_eq!(j["enabled"], true);
    assert_eq!(j["required"], false);
    let users = j["users"].as_array().expect("users");
    let names: Vec<&str> = users
        .iter()
        .map(|u| u["username"].as_str().expect("name"))
        .collect();
    assert_eq!(names, ["admin", "kim", "lee"]);
    assert_eq!(
        keys(&users[1]),
        [
            "id",
            "username",
            "displayName",
            "role",
            "accountPush",
            "devices",
            "pushDevices"
        ]
    );
    assert_eq!(users[0]["role"], "admin");
    assert_eq!(users[1]["role"], "user");
    assert_eq!(users[1]["accountPush"], true);
    // kim signed in above, which made one device
    assert_eq!(users[1]["devices"], 1);
    assert_eq!(users[1]["pushDevices"], 0);
    // Plain users and visitors are refused
    assert_eq!(e.get("/api/users/push", &kim).await.status, 403);
    assert_eq!(
        e.call("GET", "/api/users/push", None, None).await.status,
        401
    );
    assert_eq!(set(&e, &kim, json!({"enabled": false})).await.status, 403);
    assert_eq!(
        e.call("POST", "/api/users/push-settings", None, Some("{}".into()))
            .await
            .status,
        401
    );
}

#[tokio::test]
async fn the_overview_counts_devices_and_push_devices() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.user("kim");
    let d1 = e.device(kim, Some("UTC"));
    let _d2 = e.device(kim, Some("UTC"));
    let d3 = e.device(kim, Some("UTC"));
    e.sub(d1);
    e.sub(d3);
    // Only devices with a live session count: every device gets one
    for (i, d) in [d1, _d2, d3].into_iter().enumerate() {
        e.exec(
            "INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, started_at, remember, device_id)              VALUES (?1, ?2, '2026-01-01T00:00:00Z', ?3, ?3 + 86400, ?3, 0, ?4)",
            rusqlite::params![format!("tok{i}"), kim, e.now(), d],
        );
    }
    // A signed-out device counts for nothing
    e.exec(
        "UPDATE devices SET signed_out_at = ?1 WHERE id = ?2",
        rusqlite::params![e.now(), d3],
    );
    e.set_setting(kim, "push", "false");
    let j = e.get("/api/users/push", &admin).await.json();
    let row = &j["users"][1];
    assert_eq!(row["username"], "kim");
    assert_eq!(row["accountPush"], false);
    assert_eq!(row["devices"], 2);
    assert_eq!(row["pushDevices"], 1);
}

#[tokio::test]
async fn required_needs_the_feature_and_turning_it_off_clears_required() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let r = set(&e, &admin, json!({"required": true})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(
        switches(&r.json()),
        json!({"enabled": true, "required": true})
    );
    // Feature off: required goes off with it
    let r = set(&e, &admin, json!({"enabled": false})).await;
    assert_eq!(
        switches(&r.json()),
        json!({"enabled": false, "required": false})
    );
    assert_eq!(
        e.get("/api/users/push", &admin).await.json()["required"],
        false
    );
    // Required cannot be turned on while the feature is off, alone or together
    coded(
        &set(&e, &admin, json!({"required": true})).await,
        409,
        MSG_REQUIRES_FEATURE,
        "push.requiresFeature",
    );
    coded(
        &set(&e, &admin, json!({"enabled": false, "required": true})).await,
        409,
        MSG_REQUIRES_FEATURE,
        "push.requiresFeature",
    );
    // Turning the feature on again leaves required off
    let r = set(&e, &admin, json!({"enabled": true})).await;
    assert_eq!(
        switches(&r.json()),
        json!({"enabled": true, "required": false})
    );
    // Both at once is fine when the feature ends up on
    let r = set(&e, &admin, json!({"enabled": true, "required": true})).await;
    assert_eq!(
        switches(&r.json()),
        json!({"enabled": true, "required": true})
    );
    let r = set(&e, &admin, json!({"required": false})).await;
    assert_eq!(
        switches(&r.json()),
        json!({"enabled": true, "required": false})
    );
    // Bad bodies
    for body in [
        json!({}),
        json!({"enabled": "yes"}),
        json!({"required": 1}),
        json!([true]),
    ] {
        assert_eq!(set(&e, &admin, body.clone()).await.status, 400, "{body}");
    }
    // The administrator's changes are in the activity log
    let rows = e.entries("users.pushSettings").await;
    assert!(rows.len() >= 5, "{rows:?}");
    assert_eq!(rows[0].0.as_deref(), Some("admin"));
}

#[tokio::test]
async fn the_auth_state_carries_the_push_block_after_log_visits() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.login("kim").await;
    let a = state(&e, &admin).await;
    let k = state(&e, &kim).await;
    assert_eq!(
        keys(&a),
        [
            "user",
            "library",
            "categories",
            "saved",
            "study",
            "prefs",
            "aiAvailable",
            "session",
            "logVisits",
            "push",
            "version",
            "now",
            "aiService"
        ]
    );
    assert_eq!(
        keys(&k),
        [
            "user",
            "library",
            "categories",
            "saved",
            "study",
            "prefs",
            "aiAvailable",
            "session",
            "logVisits",
            "push",
            "version",
            "now"
        ]
    );
    assert_eq!(a["push"], json!({"enabled": true, "required": false}));
    assert_eq!(k["push"], json!({"enabled": true, "required": false}));
    assert_eq!(keys(&k["push"]), ["enabled", "required"]);
    set(&e, &admin, json!({"required": true})).await;
    // `required` is always false for an administrator
    assert_eq!(
        state(&e, &admin).await["push"],
        json!({"enabled": true, "required": false})
    );
    assert_eq!(
        state(&e, &kim).await["push"],
        json!({"enabled": true, "required": true})
    );
    set(&e, &admin, json!({"enabled": false})).await;
    assert_eq!(
        state(&e, &kim).await["push"],
        json!({"enabled": false, "required": false})
    );
}

#[tokio::test]
async fn a_plain_user_cannot_turn_the_account_switch_off_while_required() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim_id = e.user("kim");
    let kim = e.login("kim").await;
    // Not required: turning it off works
    let r = e.post("/api/settings", &kim, json!({"push": false})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["push"], false);
    // Required: the stored false stays, reads say true
    set(&e, &admin, json!({"required": true})).await;
    assert_eq!(e.get("/api/settings", &kim).await.json()["push"], true);
    assert_eq!(
        e.text(&format!(
            "SELECT value FROM user_settings WHERE user_id = {kim_id} AND key = 'push'"
        )),
        "false"
    );
    coded(
        &e.post("/api/settings", &kim, json!({"push": false})).await,
        409,
        MSG_REQUIRED,
        "push.required",
    );
    // Other keys alongside `push: true` are fine and the answer says true
    let r = e
        .post(
            "/api/settings",
            &kim,
            json!({"theme": "dark", "push": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["push"], true);
    assert_eq!(r.json()["theme"], "dark");
    // `push: false` together with another key is refused whole
    coded(
        &e.post(
            "/api/settings",
            &kim,
            json!({"theme": "light", "push": false}),
        )
        .await,
        409,
        MSG_REQUIRED,
        "push.required",
    );
    assert_eq!(e.get("/api/settings", &kim).await.json()["theme"], "dark");
    // The overview shows the effective value
    let j = e.get("/api/users/push", &admin).await.json();
    assert_eq!(j["users"][1]["accountPush"], true);
    // Administrators are never forced
    let r = e
        .post("/api/settings", &admin, json!({"push": false}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["push"], false);
    assert_eq!(e.get("/api/settings", &admin).await.json()["push"], false);
    // Required off again: the stored choice applies again
    set(&e, &admin, json!({"required": false})).await;
    assert_eq!(e.get("/api/settings", &kim).await.json()["push"], true);
    let r = e.post("/api/settings", &kim, json!({"push": false})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["push"], false);
}

#[tokio::test]
async fn required_makes_a_device_with_a_false_switch_eligible_for_pushes() {
    if !pc::crypto_ready() {
        return pc::skipped("the push crypto and texts");
    }
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.user("kim");
    let dev = e.device(kim, Some("UTC"));
    let (sub, _ua) = e.sub(dev);
    e.set_setting(kim, "push", "false");
    // Switch off: the test notification is refused
    let now = e.now();
    assert_eq!(
        e.store.push_test(kim, dev, now, || true).expect("test"),
        PushTestOutcome::Off
    );
    set(&e, &admin, json!({"required": true})).await;
    assert_eq!(
        e.store.push_test(kim, dev, now, || true).expect("test"),
        PushTestOutcome::Queued
    );
    assert_eq!(e.outbox_of(sub).len(), 1);
}

#[tokio::test]
async fn with_the_feature_off_nothing_is_queued_and_the_test_is_disabled() {
    if !pc::crypto_ready() {
        return pc::skipped("the push crypto and texts");
    }
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.user("kim");
    let dev = e.device(kim, Some("UTC"));
    let (sub, _ua) = e.sub(dev);
    let now = e.now();
    e.mark_banks_seen();
    set(&e, &admin, json!({"enabled": false})).await;
    // The triggers queue nothing: a new bank, a grant, a version change
    let bank = e.import_new(None, "Herbs", 3);
    e.grant(kim, bank);
    e.store.push_bank_tick(now).expect("tick");
    e.store.push_version_check("99.0", now).expect("version");
    assert!(e.outbox().is_empty(), "{}", e.outbox().len());
    assert_eq!(
        e.store.push_test(kim, dev, now, || true).expect("test"),
        PushTestOutcome::Disabled
    );
    // Existing subscriptions are kept
    assert_eq!(e.int("SELECT COUNT(*) FROM push_subscriptions"), 1);
    assert_eq!(e.outbox_of(sub).len(), 0);
    // Back on: pushes flow again
    set(&e, &admin, json!({"enabled": true})).await;
    assert_eq!(
        e.store.push_test(kim, dev, now, || true).expect("test"),
        PushTestOutcome::Queued
    );
}

#[tokio::test]
async fn the_test_route_says_push_disabled_while_the_feature_is_off() {
    let e = Env::new();
    if !e.device_linking_works().await {
        return pc::skipped("the devices package (a session that carries its device)");
    }
    let admin = e.login("admin").await;
    let kim_id = e.user("kim");
    let kim = e.login("kim").await;
    let dev = e.device(kim_id, Some("UTC"));
    e.link_session(&kim, dev);
    e.sub(dev);
    set(&e, &admin, json!({"enabled": false})).await;
    coded(
        &e.post("/api/push/test", &kim, json!({})).await,
        409,
        MSG_DISABLED,
        "push.disabled",
    );
}
