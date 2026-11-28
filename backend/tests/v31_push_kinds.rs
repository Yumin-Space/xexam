//! v3.2: per-kind notification settings (switch + sending window in whole local hours, system-wide, administrators only):
//! `GET /api/users/push` and `POST /api/users/push-settings` `kinds`, what a disabled kind queues, the lease re-check, the
//! windows, and the reminders that are not used up while that kind is off. Real database, store and router; made-up users only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use pc::{crypto_ready, skipped, ts, Env, DAY};
use serde_json::{json, Value};
use xexam_backend::database::store::{KindChange, PushTestOutcome, SavedReport};

const KEY1: &str = "0123456789abcdef0123456789abcdef";

fn keys(v: &Value) -> Vec<String> {
    v.as_object().expect("object").keys().cloned().collect()
}

async fn set(e: &Env, cookie: &str, body: Value) -> apic::Resp {
    e.post("/api/users/push-settings", cookie, body).await
}

fn report() -> SavedReport {
    SavedReport {
        key: KEY1.to_string(),
        kind: "practice".to_string(),
        answered: 4,
        total: 30,
        started_at: 1_780_000_000,
        time_left: None,
    }
}

fn kim_sub(e: &Env) -> (i64, i64, i64) {
    let kim = e.user("kim");
    let dev = e.device(kim, Some("UTC"));
    let (sub, _) = e.sub(dev);
    (kim, dev, sub)
}

fn change(e: &Env, kind: &str, ch: KindChange) {
    e.store
        .set_push_kinds(&[(kind.to_string(), ch)], None)
        .expect("set")
        .expect("valid");
}

fn off(e: &Env, kind: &str) {
    change(
        e,
        kind,
        KindChange {
            enabled: Some(false),
            ..Default::default()
        },
    );
}

fn window(e: &Env, kind: &str, from: i64, to: i64) {
    change(
        e,
        kind,
        KindChange {
            enabled: None,
            from: Some(from),
            to: Some(to),
        },
    );
}

/// A bank news push for one new bank, through the scheduler's tick.
fn announce_bank(e: &Env, kim: i64) -> i64 {
    e.mark_banks_seen();
    let bank = e.import_new(None, "Herbs", 2);
    e.grant(kim, bank);
    e.store.push_bank_tick(e.now()).expect("tick");
    bank
}

fn kinds_default() -> Value {
    json!({
        "remind": {"enabled": true, "from": 8, "to": 24},
        "bank": {"enabled": true, "from": 0, "to": 24},
        "grant": {"enabled": true, "from": 0, "to": 24},
        "version": {"enabled": true, "from": 0, "to": 24}
    })
}

#[tokio::test]
async fn the_defaults_the_shape_and_who_may_change_them() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.login("kim").await;
    let j = e.get("/api/users/push", &admin).await.json();
    assert_eq!(keys(&j), ["enabled", "required", "kinds", "users"]);
    assert_eq!(j["kinds"], kinds_default());
    assert_eq!(keys(&j["kinds"]), ["remind", "bank", "grant", "version"]);
    assert_eq!(keys(&j["kinds"]["remind"]), ["enabled", "from", "to"]);
    assert!(j["kinds"].get("test").is_none());
    // Plain users and visitors are refused
    let body = json!({"kinds": {"bank": {"enabled": false}}});
    assert_eq!(set(&e, &kim, body.clone()).await.status, 403);
    assert_eq!(
        e.call(
            "POST",
            "/api/users/push-settings",
            None,
            Some(body.to_string())
        )
        .await
        .status,
        401
    );
    // The change answers the full {enabled, required, kinds}
    let r = set(
        &e,
        &admin,
        json!({"kinds": {"bank": {"enabled": false, "from": 9, "to": 17}, "version": {"from": 22, "to": 6}}}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let j = r.json();
    assert_eq!(keys(&j), ["enabled", "required", "kinds"]);
    assert_eq!(
        j["kinds"]["bank"],
        json!({"enabled": false, "from": 9, "to": 17})
    );
    assert_eq!(
        j["kinds"]["version"],
        json!({"enabled": true, "from": 22, "to": 6})
    );
    assert_eq!(j["kinds"]["remind"], kinds_default()["remind"]);
    // It is stored and read back by the GET
    let g = e.get("/api/users/push", &admin).await.json();
    assert_eq!(g["kinds"], j["kinds"]);
    // One half of a window keeps the other; the result must stay valid
    let r = set(&e, &admin, json!({"kinds": {"bank": {"from": 12}}}))
        .await
        .json();
    assert_eq!(
        r["kinds"]["bank"],
        json!({"enabled": false, "from": 12, "to": 17})
    );
    let r = set(&e, &admin, json!({"kinds": {"bank": {"from": 17}}})).await;
    assert_eq!(r.status, 400, "equal hours are refused: {}", r.text());
    let r = set(
        &e,
        &admin,
        json!({"kinds": {"bank": {"from": 0, "to": 24}}}),
    )
    .await
    .json();
    assert_eq!(
        r["kinds"]["bank"],
        json!({"enabled": false, "from": 0, "to": 24})
    );
    assert_eq!(
        e.text("SELECT value FROM system_settings WHERE key = 'push.kind.bank.window'"),
        "0-24"
    );
    assert_eq!(
        e.text("SELECT value FROM system_settings WHERE key = 'push.kind.bank.enabled'"),
        "0"
    );
    // Switches and kinds together; the kinds do not disturb the two switches
    let r = set(
        &e,
        &admin,
        json!({"enabled": true, "kinds": {"grant": {"enabled": false}}}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["kinds"]["grant"]["enabled"], false);
    assert_eq!(r.json()["enabled"], true);
}

#[tokio::test]
async fn bad_kinds_are_refused_and_nothing_is_written() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bad = [
        json!({"kinds": {"test": {"enabled": false}}}),
        json!({"kinds": {"nope": {"enabled": false}}}),
        json!({"kinds": {"bank": {"from": 25}}}),
        json!({"kinds": {"bank": {"from": 24}}}),
        json!({"kinds": {"bank": {"to": 0}}}),
        json!({"kinds": {"bank": {"from": 5, "to": 5}}}),
        json!({"kinds": {"remind": {"from": 24}}}),
        json!({"kinds": {"remind": {"to": 8}}}),
        json!({"kinds": {"remind": {"enabled": false}, "bank": {"from": 3, "to": 3}}}),
        json!({"kinds": {"bank": {"to": -1}}}),
        json!({"kinds": {"bank": {"from": 1.5}}}),
        json!({"kinds": {"bank": {"from": "8"}}}),
        json!({"kinds": {"bank": {"from": true}}}),
        json!({"kinds": {"bank": {"enabled": 1}}}),
        json!({"kinds": {"bank": {"night": true}}}),
        json!({"kinds": {"bank": 3}}),
        json!({"kinds": []}),
        json!({"kinds": 1}),
        json!({"kinds": {"remind": {"enabled": false}, "test": {}}}),
        json!({}),
    ];
    for b in bad {
        let r = set(&e, &admin, b.clone()).await;
        assert_eq!(r.status, 400, "{b} -> {}", r.text());
    }
    assert_eq!(
        e.int("SELECT COUNT(*) FROM system_settings WHERE key LIKE 'push.kind.%'"),
        0
    );
    let j = e.get("/api/users/push", &admin).await.json();
    assert_eq!(j["kinds"], kinds_default());
}

#[tokio::test]
async fn a_disabled_kind_queues_nothing_and_the_others_still_do() {
    let noon = ts(2026, 6, 10, 12, 0);
    let e = Env::at(noon);
    let (kim, dev, sub) = kim_sub(&e);
    let admin = e.login("admin").await;
    off(&e, "bank");
    announce_bank(&e, kim);
    assert!(e.outbox().is_empty(), "bank news is off");
    // The grant is its own kind: still on, stored as a bank row marked for the lease
    let b2 = e.import_new(None, "Spices", 2);
    let grant = |banks: Vec<i64>| {
        e.post(
            "/api/users/update",
            &admin,
            json!({"id": kim, "banks": banks}),
        )
    };
    let r = grant(vec![b2]).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let rows = e.outbox_of(sub);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0].kind, "bank");
    assert_eq!(rows[0].payload["g"], 1);
    e.exec("DELETE FROM push_outbox", []);
    off(&e, "grant");
    assert_eq!(grant(vec![]).await.status, 200);
    assert_eq!(grant(vec![b2]).await.status, 200);
    assert!(e.outbox().is_empty(), "grants are off");
    // The version update
    off(&e, "version");
    assert_eq!(
        e.store.push_version_check("3.1", noon).expect("check"),
        None
    );
    let v = e.store.push_version_check("3.2", noon).expect("check");
    assert_eq!(v.map(|x| x.2), Some(0), "no device was queued");
    assert!(e.outbox().is_empty());
    // The test is never switched off
    let r = e.store.push_test(kim, dev, noon, || true).expect("test");
    assert_eq!(r, PushTestOutcome::Queued);
    assert_eq!(e.outbox_of(sub).len(), 1);
    assert_eq!(e.outbox_of(sub)[0].kind, "test");
}

#[test]
fn reminders_are_not_used_up_while_the_remind_kind_is_off() {
    let saved = ts(2026, 6, 10, 12, 0);
    let e = Env::at(saved);
    let (kim, dev, sub) = kim_sub(&e);
    e.store
        .saved_report(kim, dev, &report(), saved)
        .expect("report");
    let marker = |e: &Env| {
        e.raw()
            .query_row(
                "SELECT reminders, remind_at FROM saved_sessions WHERE user_id = ?1",
                [kim],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)),
            )
            .expect("marker")
    };
    let before = marker(&e);
    off(&e, "remind");
    let late = saved + 10 * DAY;
    assert_eq!(e.store.push_remind_tick(late).expect("tick"), 0);
    assert_eq!(marker(&e), before, "nothing used up");
    assert!(e.outbox_of(sub).is_empty());
    change(
        &e,
        "remind",
        KindChange {
            enabled: Some(true),
            ..Default::default()
        },
    );
    e.store.push_remind_tick(late).expect("tick");
    assert_eq!(marker(&e).0, 1, "resumes when on");
}

#[test]
fn a_queued_row_of_a_now_disabled_kind_expires_at_the_lease() {
    if !crypto_ready() {
        return skipped("the push crypto and texts");
    }
    let noon = ts(2026, 6, 10, 12, 0);
    let e = Env::at(noon);
    let (kim, _dev, sub) = kim_sub(&e);
    announce_bank(&e, kim);
    let rows = e.outbox_of(sub);
    assert_eq!(rows.len(), 1, "{rows:?}");
    let bank_row = rows[0].id;
    let version = e.raw_out(
        sub,
        "version",
        Some("version"),
        &json!({"k": "version", "from": "3.1", "to": "3.2"}),
        noon,
        DAY,
    );
    let test = e.raw_out(sub, "test", Some("test"), &json!({"k": "test"}), noon, 600);
    off(&e, "bank");
    off(&e, "version");
    let jobs = e.lease();
    assert_eq!(jobs.iter().map(|j| j.id).collect::<Vec<_>>(), [test]);
    assert_eq!(e.out(bank_row).state, "expired");
    assert_eq!(e.out(version).state, "expired");
}

#[test]
fn windows_hold_at_enqueue_and_the_default_version_goes_out_at_night() {
    let night = ts(2026, 6, 11, 3, 0);
    let e = Env::at(night);
    let (kim, dev, sub) = kim_sub(&e);
    let eight = ts(2026, 6, 11, 8, 0);
    // bank news: the default is the whole day (no hold) ...
    announce_bank(&e, kim);
    assert_eq!(e.outbox_of(sub)[0].next_at, night);
    e.exec("DELETE FROM push_outbox", []);
    // ... a window 08-24 holds a night push to 08:00
    window(&e, "bank", 8, 24);
    announce_bank(&e, kim);
    let rows = e.outbox_of(sub);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].next_at, eight);
    e.exec("DELETE FROM push_outbox", []);
    // a custom window 22-6 lets the same hour through at once
    window(&e, "bank", 22, 6);
    announce_bank(&e, kim);
    assert_eq!(e.outbox_of(sub)[0].next_at, night);
    e.exec("DELETE FROM push_outbox", []);
    // and holds noon to 22:00
    e.set_now(ts(2026, 6, 11, 12, 0));
    announce_bank(&e, kim);
    assert_eq!(e.outbox_of(sub)[0].next_at, ts(2026, 6, 11, 22, 0));
    e.exec("DELETE FROM push_outbox", []);
    // the version update is the whole day by default: queued at night, due at once
    e.set_now(night);
    assert_eq!(
        e.store.push_version_check("3.1", night).expect("check"),
        None
    );
    e.store.push_version_check("3.2", night).expect("check");
    let version = |e: &Env| {
        e.outbox_of(sub)
            .into_iter()
            .filter(|r| r.kind == "version")
            .collect::<Vec<_>>()
    };
    assert_eq!(version(&e).len(), 1);
    assert_eq!(version(&e)[0].next_at, night);
    e.exec("DELETE FROM push_outbox", []);
    // ... unless the administrator gives it a window
    window(&e, "version", 9, 18);
    e.store.push_version_check("3.3", night).expect("check");
    assert_eq!(version(&e)[0].next_at, ts(2026, 6, 11, 9, 0));
    // the test is always at once, in any hour
    e.exec("DELETE FROM push_outbox", []);
    e.store.push_test(kim, dev, night, || true).expect("test");
    assert_eq!(e.outbox_of(sub)[0].next_at, night);
}

#[test]
fn the_lease_applies_the_window_again_and_the_test_ignores_it() {
    if !crypto_ready() {
        return skipped("the push crypto and texts");
    }
    let night = ts(2026, 6, 11, 3, 0);
    let e = Env::at(night);
    let (kim, _dev, sub) = kim_sub(&e);
    let bank = e.import_new(None, "Herbs", 2);
    e.grant(kim, bank);
    window(&e, "bank", 8, 24);
    window(&e, "grant", 8, 24);
    let mk = |kind: &str, topic: &str, p: Value| {
        e.raw_out(sub, kind, Some(topic), &p, night - 1000, 3 * DAY)
    };
    let news = mk(
        "bank",
        &format!("bank-{bank}"),
        json!({"k": "bank.new", "bank": bank, "name": "Herbs", "total": 2}),
    );
    let grant = mk(
        "bank",
        "bank-access",
        json!({"k": "bank.grantMany", "n": 2, "g": 1}),
    );
    let version = mk(
        "version",
        "version",
        json!({"k": "version", "from": "3.1", "to": "3.2"}),
    );
    let test = mk("test", "test", json!({"k": "test"}));
    let mut got: Vec<i64> = e.lease().iter().map(|j| j.id).collect();
    got.sort_unstable();
    let mut want = vec![version, test];
    want.sort_unstable();
    assert_eq!(
        got, want,
        "version and the test go; news and the grant wait"
    );
    let eight = ts(2026, 6, 11, 8, 0);
    for id in [news, grant] {
        let r = e.out(id);
        assert_eq!((r.state.as_str(), r.next_at, r.tries), ("queued", eight, 0));
    }
    // a window of its own lets the grant through at night while the news keeps waiting
    window(&e, "grant", 0, 24);
    e.exec(
        "UPDATE push_outbox SET next_at = ?1 WHERE id = ?2",
        rusqlite::params![night - 1, grant],
    );
    let got: Vec<i64> = e.lease().iter().map(|j| j.id).collect();
    assert!(got.contains(&grant), "{got:?}");
    assert!(!got.contains(&news), "{got:?}");
    // at 08:00 the news is released
    e.set_now(eight);
    let at8: Vec<i64> = e.lease().iter().map(|j| j.id).collect();
    assert!(at8.contains(&news), "{at8:?}");
}
