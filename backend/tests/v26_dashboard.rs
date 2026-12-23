//! `GET /api/dashboard` (leaderboard + most missed, v2.6 shapes). Made-up users, banks and questions only; e-mail-shaped sample
//! names use the reserved `example.invalid` domain.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;

use apic::{build, send, Resp};
use axum::body::Body;
use axum::Router;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use xexam_backend::api::{build_router, AppState};
use xexam_backend::auth::{self, Role};
use xexam_backend::database::{FixedClock, FnClock, Store, UserChange};
use xexam_backend::logs::LogBuffer;
use xexam_backend::models::{
    Answer, Attempt, AttemptKind, AttemptResult, BankAccess, Kind, Question, Viewer,
};
use xexam_backend::services::RealEngine;

const HOST: &str = "127.0.0.1:8765";
const NOW: &str = "2026-11-22 14:05";

struct App {
    router: Router,
    store: Arc<Store>,
    db: PathBuf,
    _dir: tempfile::TempDir,
}

fn app_with(clock: Arc<dyn xexam_backend::database::Clock>) -> App {
    let dir = dbc::tmp();
    let db = dir.path().join("xexam.db");
    let store = Arc::new(Store::open_with_clock(&db, clock).expect("store"));
    let engine = Arc::new(RealEngine::new(store.clone()));
    let state = AppState::new_with_logs(
        apic::default_config(),
        store.clone(),
        engine,
        None,
        Arc::new(LogBuffer::default()),
    );
    App {
        router: build_router(state),
        store,
        db,
        _dir: dir,
    }
}

fn app() -> App {
    app_with(Arc::new(FixedClock(NOW.to_string())))
}

fn raw(p: &Path) -> Connection {
    Connection::open(p).expect("raw open")
}

struct Who {
    id: i64,
    cookie: String,
}

fn add_user(a: &App, name: &str, role: Role) -> i64 {
    match a
        .store
        .create_user_opts(
            name,
            "placeholder-hash",
            role,
            &BankAccess::Only(Vec::new()),
            false,
            false,
            false,
        )
        .expect("create")
    {
        UserChange::Done(id) => id,
        other => panic!("{other:?}"),
    }
}

fn start(a: &App, id: i64, clear_flag: bool) -> String {
    let u = a.store.user_by_id(id).expect("lookup").expect("user");
    if clear_flag {
        a.store
            .change_own_password(
                id,
                &u.password_hash,
                &u.password_hash,
                &auth::token_hash(&auth::new_session_token()),
                auth::unix_now(),
            )
            .expect("clear")
            .expect("user");
    }
    let token = auth::new_session_token();
    a.store
        .start_session(
            id,
            &auth::token_hash(&token),
            &u.password_hash,
            auth::unix_now(),
        )
        .expect("start")
        .expect("enabled");
    format!("{}={token}", auth::SESSION_COOKIE)
}

fn user(a: &App, name: &str) -> Who {
    let id = add_user(a, name, Role::User);
    Who {
        id,
        cookie: start(a, id, true),
    }
}

fn admin(a: &App) -> Who {
    raw(&a.db)
        .execute("UPDATE users SET display_name='Admin' WHERE id=1", [])
        .expect("name the admin");
    Who {
        id: 1,
        cookie: start(a, 1, true),
    }
}

async fn dash(a: &App, cookie: &str) -> Resp {
    send(
        &a.router,
        build(
            "GET",
            "/api/dashboard",
            Some(HOST),
            &[("cookie", cookie.as_bytes())],
            Body::empty(),
        ),
    )
    .await
}

/// Signed-in users without a display name are gated (v2.6), so a viewer gets a name `V<id>` first if it has none.
async fn dash_json(a: &App, w: &Who) -> Value {
    raw(&a.db)
        .execute(
            "UPDATE users SET display_name='V'||id WHERE id=?1 AND display_name IS NULL",
            params![w.id],
        )
        .expect("name the viewer");
    let r = dash(a, &w.cookie).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

fn keys(v: &Value) -> Vec<String> {
    let mut k: Vec<String> = v.as_object().expect("object").keys().cloned().collect();
    k.sort();
    k
}

fn put_bank(c: &Connection, name: &str) -> i64 {
    c.execute(
        "INSERT INTO banks(name, filename, legacy_ids, created_at, updated_at, owner_id) \
         VALUES(?1, 'f.xlsx', 0, '2026-01-01 10:00', '2026-01-01 10:00', 1)",
        params![name],
    )
    .expect("bank");
    c.last_insert_rowid()
}

fn grant(c: &Connection, user: i64, bank: i64) {
    c.execute(
        "INSERT INTO user_banks(user_id, bank_id) VALUES(?1, ?2)",
        params![user, bank],
    )
    .expect("grant");
}

fn sample_question(stem: &str) -> Question {
    Question {
        kind: Kind::Single,
        tag: String::new(),
        stem: stem.into(),
        options: vec![],
        items: vec![],
        answer: Answer::Letters(vec!["A".into()]),
        translation: String::new(),
        zh: None,
        english: String::new(),
        en: None,
        lang: "en".into(),
        ja: None,
        explanation: String::new(),
        mnemonic: String::new(),
        note: String::new(),
        explain: None,
        figures: Vec::new(),
        id: String::new(),
        sheet: String::new(),
        row: 0,
    }
}

fn put_q(c: &Connection, id: &str, bank: Option<i64>, active: bool, seq: i64) {
    let mut v = serde_json::to_value(sample_question("Sample stem")).expect("json");
    for k in ["id", "sheet", "row"] {
        v.as_object_mut().expect("object").remove(k);
    }
    c.execute(
        "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
         VALUES(?1, 'S', ?2, ?2, ?3, ?4, '2026-01-01 10:00', '2026-01-01 10:00', ?5)",
        params![id, seq, v.to_string(), i64::from(active), bank],
    )
    .expect("question");
}

/// Statistics of one user: `answered` attempts, `good` of them correct (one row, made-up question id).
fn put_stats(c: &Connection, user: i64, answered: i64, good: i64) {
    c.execute(
        "INSERT INTO user_stats(user_id, question_id, attempts, correct, wrong, streak) VALUES(?1, ?2, ?3, ?4, ?5, 0)",
        params![user, format!("stat-{user}"), answered, good, answered - good],
    )
    .expect("stats");
}

/// A record at `at` with items `(question id, answered, correct)`.
fn put_record(c: &Connection, user: i64, at: &str, items: &[(&str, bool, bool)]) {
    c.execute(
        "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, banks, user_id, kind) \
         VALUES(?1, '[\"S\"]', 'all', ?2, 0, 0, 60, '[]', ?3, 'practice')",
        params![at, items.len() as i64, user],
    )
    .expect("attempt");
    let id = c.last_insert_rowid();
    for (seq, (qid, answered, correct)) in items.iter().enumerate() {
        let answer = answered.then_some("[\"A\"]");
        c.execute(
            "INSERT INTO attempt_items(attempt_id, seq, question_id, answer, correct) VALUES(?1, ?2, ?3, ?4, ?5)",
            params![id, seq as i64, qid, answer, i64::from(*correct)],
        )
        .expect("item");
    }
}

/// One `user_stats` row of a real question: `attempts` answers, `correct` right ones, the rest wrong.
fn put_qstat(c: &Connection, user: i64, qid: &str, attempts: i64, correct: i64) {
    c.execute(
        "INSERT INTO user_stats(user_id, question_id, attempts, correct, wrong, streak) VALUES(?1, ?2, ?3, ?4, ?5, 0)",
        params![user, qid, attempts, correct, attempts - correct],
    )
    .expect("stats");
}

/// [`put_qstat`] with a streak and the time of the last answer.
fn put_qstat_at(c: &Connection, user: i64, qid: &str, n: (i64, i64, i64), at: Option<&str>) {
    let (attempts, correct, streak) = n;
    c.execute(
        "INSERT INTO user_stats(user_id, question_id, attempts, correct, wrong, streak, at) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![user, qid, attempts, correct, attempts - correct, streak, at],
    )
    .expect("stats");
}

fn set_display(c: &Connection, user: i64, name: &str) {
    c.execute(
        "UPDATE users SET display_name=?1 WHERE id=?2",
        params![name, user],
    )
    .expect("display name");
}

fn names(j: &Value) -> Vec<String> {
    j["ranking"]["top"]
        .as_array()
        .expect("top")
        .iter()
        .map(|e| e["name"].as_str().expect("name").to_string())
        .collect()
}

fn wrong_ids(j: &Value) -> Vec<String> {
    j["wrongTop"]["items"]
        .as_array()
        .expect("items")
        .iter()
        .map(|i| i["questionId"].as_str().expect("id").to_string())
        .collect()
}

/// `wrongTop.banks` as `(bank id, question ids)`; `items` always repeats the first bank's list.
fn boards(j: &Value) -> Vec<(i64, Vec<String>)> {
    let banks = j["wrongTop"]["banks"].as_array().expect("banks");
    let first = banks
        .first()
        .map_or_else(|| json!([]), |b| b["items"].clone());
    assert_eq!(j["wrongTop"]["items"], first);
    banks
        .iter()
        .map(|b| {
            let id = b["bankId"].as_i64().expect("bankId");
            let items = b["items"].as_array().expect("items");
            assert!(items.iter().all(|i| i["bankId"] == json!(id)));
            let ids = items
                .iter()
                .map(|i| i["questionId"].as_str().expect("id").to_string())
                .collect();
            (id, ids)
        })
        .collect()
}

// ---------------------------------------------------------------- tests

#[tokio::test]
async fn empty_install_has_the_exact_shape() {
    let a = app();
    let adm = admin(&a);
    let j = dash_json(&a, &adm).await;
    assert_eq!(keys(&j), ["ranking", "wrongTop"]);
    assert_eq!(keys(&j["ranking"]), ["me", "top", "users"]);
    assert_eq!(keys(&j["ranking"]["me"]), ["answered", "correct", "rank"]);
    assert_eq!(keys(&j["wrongTop"]), ["banks", "items"]);
    assert_eq!(j["wrongTop"]["banks"], json!([]));
    assert_eq!(j["ranking"]["top"], json!([]));
    assert_eq!(j["ranking"]["users"], json!(0));
    assert_eq!(j["ranking"]["me"]["rank"], Value::Null);
    assert_eq!(j["ranking"]["me"]["answered"], json!(0));
    assert_eq!(j["ranking"]["me"]["correct"], json!(0));
    assert_eq!(j["wrongTop"]["items"], json!([]));
}

#[tokio::test]
async fn entries_have_the_exact_keys_and_need_a_session() {
    let a = app();
    let adm = admin(&a);
    let c = raw(&a.db);
    let bank = put_bank(&c, "Sample bank");
    put_q(&c, "q1", Some(bank), true, 1);
    put_qstat(&c, adm.id, "q1", 4, 1);
    let j = dash_json(&a, &adm).await;
    assert_eq!(
        keys(&j["ranking"]["top"][0]),
        ["answered", "correct", "name", "rank", "self"]
    );
    assert_eq!(
        keys(&j["wrongTop"]["items"][0]),
        ["attempts", "bankId", "questionId", "wrong"]
    );
    assert_eq!(keys(&j["wrongTop"]["banks"][0]), ["bankId", "items"]);
    let r = send(
        &a.router,
        build("GET", "/api/dashboard", Some(HOST), &[], Body::empty()),
    )
    .await;
    assert_eq!(r.status, 401);
}

#[tokio::test]
async fn ranking_orders_by_correct_then_fewer_answers_then_id() {
    let a = app();
    let adm = admin(&a);
    let p = user(&a, "pat");
    let q = user(&a, "quinn");
    let r = user(&a, "rene");
    let s = user(&a, "sam");
    let t = user(&a, "tess");
    let c = raw(&a.db);
    put_stats(&c, p.id, 50, 40);
    put_stats(&c, q.id, 40, 40); // all correct: first
    put_stats(&c, r.id, 60, 40); // same correct as pat, more answers
    put_stats(&c, s.id, 50, 40); // identical to pat: the lower id first
    put_stats(&c, t.id, 90, 10);
    let j = dash_json(&a, &adm).await;
    // v3.2: the top 5 are listed (all five here)
    assert_eq!(names(&j), ["quinn", "pat", "sam", "rene", "tess"]);
    assert_eq!(j["ranking"]["users"], json!(5));
    // the viewer (an administrator without answers) is not ranked
    assert_eq!(j["ranking"]["me"]["rank"], Value::Null);
}

#[tokio::test]
async fn disabled_and_unanswered_users_are_not_ranked() {
    let a = app();
    let adm = admin(&a);
    let on = user(&a, "olga");
    let off = user(&a, "omar");
    let none = user(&a, "nina");
    let c = raw(&a.db);
    put_stats(&c, on.id, 5, 3);
    put_stats(&c, off.id, 99, 99);
    put_stats(&c, none.id, 0, 0);
    c.execute("UPDATE users SET disabled=1 WHERE id=?1", params![off.id])
        .expect("disable");
    let j = dash_json(&a, &adm).await;
    assert_eq!(names(&j), ["olga"]);
    assert_eq!(j["ranking"]["users"], json!(1));
}

#[tokio::test]
async fn names_prefer_the_display_name_and_mask_only_the_fallback() {
    let a = app();
    let adm = admin(&a);
    let e1 = user(&a, "alice@example.invalid");
    let e2 = user(&a, "bo@example.invalid");
    let e3 = user(&a, "dana@example.invalid");
    let plain = user(&a, "carol");
    let c = raw(&a.db);
    put_stats(&c, e1.id, 30, 30);
    put_stats(&c, e2.id, 20, 20);
    put_stats(&c, e3.id, 15, 15);
    put_stats(&c, plain.id, 10, 10);
    // e3 chose a public name; the rest have none yet (NULL)
    set_display(&c, e3.id, "Dana the Brave");
    for viewer in [&adm, &plain] {
        let j = dash_json(&a, viewer).await;
        let text = j.to_string();
        assert!(
            !text.contains("example") && !text.contains("invalid"),
            "{text}"
        );
        let top = &j["ranking"]["top"];
        assert_eq!(top[0]["name"], json!("a***e"));
        assert_eq!(top[1]["name"], json!("b***"));
        assert_eq!(top[2]["name"], json!("Dana the Brave"));
    }
    // a viewer without a display name (only reachable through the store, the gate stops the session) sees their own
    // full login, others masked
    let own = a.store.dashboard_as(&Viewer::admin(e1.id)).expect("own");
    assert_eq!(
        own["ranking"]["top"][0]["name"],
        json!("alice@example.invalid")
    );
    assert_eq!(own["ranking"]["top"][0]["self"], json!(true));
    assert_eq!(own["ranking"]["top"][1]["self"], json!(false));
    assert_eq!(own["ranking"]["top"][1]["name"], json!("b***"));
    // with a display name the own row shows it, never the login; others see it unmasked too
    // through the store (a raw write would not invalidate the cached ranking)
    a.store.set_display_name(e1.id, "Ali").expect("name");
    let own = a.store.dashboard_as(&Viewer::admin(e1.id)).expect("own");
    assert_eq!(own["ranking"]["top"][0]["name"], json!("Ali"));
    assert!(!own.to_string().contains("example"), "{own}");
    let r = dash_json(&a, &plain).await;
    assert_eq!(r["ranking"]["top"][0]["name"], json!("Ali"));
}

#[tokio::test]
async fn me_is_reported_when_outside_the_top_five() {
    // v3.2: the leaderboard lists the top 5; a viewer on place 6 is reported in `me` only
    let a = app();
    let ids: Vec<Who> = (1..=7).map(|i| user(&a, &format!("u{i}"))).collect();
    let c = raw(&a.db);
    for (i, w) in ids.iter().enumerate() {
        put_stats(&c, w.id, 200, 150 - 10 * i as i64);
    }
    let j = dash_json(&a, &ids[5]).await;
    assert_eq!(j["ranking"]["users"], json!(7));
    assert_eq!(names(&j), ["u1", "u2", "u3", "u4", "u5"]);
    assert_eq!(
        j["ranking"]["me"],
        json!({"rank": 6, "answered": 200, "correct": 100})
    );
}

#[tokio::test]
async fn unanswered_items_never_count() {
    let a = app();
    let w = user(&a, "una");
    let c = raw(&a.db);
    let bank = put_bank(&c, "Sample bank");
    grant(&c, w.id, bank);
    put_q(&c, "q1", Some(bank), true, 1);
    put_q(&c, "q2", Some(bank), true, 2);
    // q1 answered wrong, q2 unanswered in an exam (answer NULL, correct 0): user_stats has no q2 row
    put_record(
        &c,
        w.id,
        "2026-11-21 09:00",
        &[("q1", true, false), ("q2", false, false)],
    );
    put_qstat(&c, w.id, "q1", 1, 0);
    let j = dash_json(&a, &w).await;
    assert_eq!(wrong_ids(&j), ["q1"]);
    assert_eq!(j["wrongTop"]["items"][0]["wrong"], json!(1));
    assert_eq!(j["wrongTop"]["items"][0]["attempts"], json!(1));
}

#[tokio::test]
async fn pruning_keeps_the_ranking_and_reset_clears_both_lists() {
    // a ticking clock, one new minute per call
    let n = Arc::new(AtomicUsize::new(0));
    let a = app_with(Arc::new(FnClock(move || {
        let i = n.fetch_add(1, Ordering::SeqCst);
        format!("2026-11-22 {:02}:{:02}", (i / 60) % 24, i % 60)
    })));
    let w = user(&a, "rita");
    let other = user(&a, "otto");
    {
        let c = raw(&a.db);
        let bank = put_bank(&c, "Sample bank");
        grant(&c, w.id, bank);
        put_q(&c, "q1", Some(bank), true, 1);
    }
    for i in 0..501 {
        a.store
            .record_attempt(
                w.id,
                &Attempt {
                    results: vec![AttemptResult {
                        id: "q1".into(),
                        correct: i % 3 != 2, // the last answer is wrong, so the question is still open
                    }],
                    sheets: vec!["S".into()],
                    mode: "all".into(),
                    seconds: 5,
                    kind: AttemptKind::Practice,
                    limit: None,
                    end: None,
                },
            )
            .expect("record");
    }
    let c = raw(&a.db);
    let records: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM attempts WHERE user_id=?1",
            params![w.id],
            |r| r.get(0),
        )
        .expect("count");
    assert_eq!(records, 500, "the oldest record was pruned");
    let j = dash_json(&a, &other).await;
    assert_eq!(names(&j), ["rita"]);
    assert_eq!(j["ranking"]["top"][0]["answered"], json!(501));
    // the wrong counts come from user_stats, so pruning does not lose them
    let j = dash_json(&a, &w).await;
    assert_eq!(wrong_ids(&j), ["q1"]);
    assert_eq!(j["wrongTop"]["items"][0]["wrong"], json!(167));
    assert_eq!(j["wrongTop"]["items"][0]["attempts"], json!(501));
    // reset
    let text = json!({}).to_string();
    let len = text.len().to_string();
    let r = send(
        &a.router,
        build(
            "POST",
            "/api/reset",
            Some(HOST),
            &[
                ("cookie", w.cookie.as_bytes()),
                ("origin", b"http://127.0.0.1:8765"),
                ("content-type", b"application/json"),
                ("content-length", len.as_bytes()),
            ],
            Body::from(text),
        ),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let j = dash_json(&a, &other).await;
    assert_eq!(j["ranking"]["top"], json!([]));
    let j = dash_json(&a, &w).await;
    assert_eq!(j["wrongTop"]["items"], json!([]));
}

#[tokio::test]
async fn most_missed_follows_the_bank_scope() {
    let a = app();
    let adm = admin(&a);
    let b = user(&a, "bruno");
    let c = raw(&a.db);
    let bank1 = put_bank(&c, "Sample one");
    let bank2 = put_bank(&c, "Sample two");
    put_q(&c, "one", Some(bank1), true, 1);
    put_q(&c, "two", Some(bank2), true, 2);
    grant(&c, b.id, bank1);
    for w in [&adm, &b] {
        put_qstat(&c, w.id, "two", 6, 1); // missed most, but bank 2 is not bruno's
        put_qstat(&c, w.id, "one", 3, 2);
    }
    let jb = dash_json(&a, &b).await;
    assert_eq!(boards(&jb), [(bank1, vec!["one".to_string()])]);
    assert!(!jb.to_string().contains("two"));
    let ja = dash_json(&a, &adm).await;
    assert_eq!(
        boards(&ja),
        [
            (bank1, vec!["one".to_string()]),
            (bank2, vec!["two".to_string()])
        ]
    );
    let ja = json!({"wrongTop": ja["wrongTop"]["banks"][1]});
    assert_eq!(ja["wrongTop"]["items"][0]["wrong"], json!(5));
    assert_eq!(ja["wrongTop"]["items"][0]["attempts"], json!(6));
    assert_eq!(ja["wrongTop"]["items"][0]["bankId"], json!(bank2));
}

#[tokio::test]
async fn other_users_statistics_never_leak() {
    let a = app();
    let me = user(&a, "mia");
    let other = user(&a, "olli");
    let c = raw(&a.db);
    let bank = put_bank(&c, "Sample bank");
    grant(&c, me.id, bank);
    grant(&c, other.id, bank);
    put_q(&c, "mine", Some(bank), true, 1);
    put_q(&c, "theirs", Some(bank), true, 2);
    put_qstat(&c, me.id, "mine", 2, 1);
    put_qstat(&c, other.id, "theirs", 9, 0);
    put_qstat(&c, other.id, "mine", 9, 0);
    let j = dash_json(&a, &me).await;
    assert_eq!(wrong_ids(&j), ["mine"]);
    assert_eq!(j["wrongTop"]["items"][0]["wrong"], json!(1));
    assert!(!j["wrongTop"].to_string().contains("theirs"));
    // no text, no names: only ids and counts
    assert_eq!(keys(&j["wrongTop"]["items"][0]).len(), 4);
}

#[tokio::test]
async fn correct_only_retired_and_orphan_questions_are_excluded() {
    let a = app();
    let w = user(&a, "wren");
    let c = raw(&a.db);
    let bank = put_bank(&c, "Sample bank");
    grant(&c, w.id, bank);
    put_q(&c, "live", Some(bank), true, 1);
    put_q(&c, "retired", Some(bank), false, 2);
    put_q(&c, "orphan", None, true, 3);
    put_q(&c, "perfect", Some(bank), true, 4);
    put_qstat(&c, w.id, "live", 2, 1);
    put_qstat(&c, w.id, "retired", 2, 0);
    put_qstat(&c, w.id, "orphan", 2, 0);
    put_qstat(&c, w.id, "gone", 2, 0);
    put_qstat(&c, w.id, "perfect", 5, 5);
    let j = dash_json(&a, &w).await;
    assert_eq!(wrong_ids(&j), ["live"]);
}

#[tokio::test]
async fn ordering_ties_are_stable_and_capped_at_five() {
    let a = app();
    let adm = admin(&a);
    let c = raw(&a.db);
    let bank = put_bank(&c, "Sample bank");
    let bank2 = put_bank(&c, "Sample two");
    for i in 1..=7 {
        put_q(&c, &format!("t{i}"), Some(bank), true, i);
    }
    put_q(&c, "b2", Some(bank2), true, 1);
    put_q(&c, "t0", Some(bank), true, 0);
    put_qstat(&c, adm.id, "t1", 4, 1); // wrong 3, correct 1
    put_qstat(&c, adm.id, "t2", 3, 0); // wrong 3, correct 0: before t1
    put_qstat(&c, adm.id, "t3", 5, 3); // wrong 2
    put_qstat(&c, adm.id, "t4", 5, 3); // identical to t3: position order
    put_qstat(&c, adm.id, "t0", 6, 4); // same wrong, more correct: after t3 and t4
    put_qstat(&c, adm.id, "b2", 9, 0); // another bank: its own board
    put_qstat(&c, adm.id, "t5", 2, 1); // wrong 1: cut by the cap of five
    put_qstat(&c, adm.id, "t6", 3, 2); // wrong 1
    put_qstat(&c, adm.id, "t7", 3, 3); // no wrong
    for _ in 0..2 {
        let j = dash_json(&a, &adm).await;
        assert_eq!(wrong_ids(&j), ["t2", "t1", "t3", "t4", "t0"]);
        // no answer times: the bank with more open questions first
        assert_eq!(boards(&j)[1], (bank2, vec!["b2".to_string()]));
        assert_eq!(j["wrongTop"]["items"].as_array().expect("items").len(), 5);
    }
}

#[tokio::test]
async fn banks_come_latest_answer_first_and_a_finished_bank_stays_listed() {
    let a = app();
    let w = user(&a, "wanda");
    let c = raw(&a.db);
    let ids: Vec<i64> = (1..=6)
        .map(|i| put_bank(&c, &format!("Sample {i}")))
        .collect();
    for (i, bank) in ids.iter().enumerate() {
        grant(&c, w.id, *bank);
        for k in 0..3 {
            put_q(&c, &format!("b{}q{k}", i + 1), Some(*bank), true, k);
        }
    }
    // bank 1: long ago, by far the most misses; bank 2: the latest answer; bank 3: nothing open any more
    put_qstat_at(&c, w.id, "b1q0", (40, 3, 0), Some("2026-01-05 09:00"));
    put_qstat_at(&c, w.id, "b1q1", (30, 3, 1), Some("2026-01-05 09:10"));
    put_qstat_at(&c, w.id, "b2q0", (3, 1, 0), Some("2026-11-20 08:00"));
    put_qstat_at(&c, w.id, "b2q1", (1, 1, 1), Some("2026-11-22 13:00")); // a right answer counts as practice
    put_qstat_at(&c, w.id, "b3q0", (5, 3, 2), Some("2026-06-01 10:00"));
    // banks 4 and 5: the same minute, bank 5 has more open questions; bank 6: never answered
    put_qstat_at(&c, w.id, "b4q0", (2, 1, 0), Some("2026-03-01 10:00"));
    put_qstat_at(&c, w.id, "b5q0", (2, 1, 0), Some("2026-03-01 10:00"));
    put_qstat_at(&c, w.id, "b5q1", (2, 1, 0), Some("2026-03-01 09:00"));
    let s = |v: &[&str]| v.iter().map(ToString::to_string).collect::<Vec<_>>();
    let j = dash_json(&a, &w).await;
    assert_eq!(
        boards(&j),
        [
            (ids[1], s(&["b2q0"])),
            (ids[2], s(&[])),
            (ids[4], s(&["b5q0", "b5q1"])),
            (ids[3], s(&["b4q0"])),
            (ids[0], s(&["b1q0", "b1q1"])),
        ]
    );
    // a bank taken away disappears, and so do banks with only retired questions
    c.execute(
        "DELETE FROM user_banks WHERE user_id=?1 AND bank_id=?2",
        params![w.id, ids[1]],
    )
    .expect("revoke");
    c.execute(
        "UPDATE questions SET active=0 WHERE bank_id=?1",
        params![ids[0]],
    )
    .expect("retire");
    let left: Vec<i64> = boards(&dash_json(&a, &w).await)
        .iter()
        .map(|(b, _)| *b)
        .collect();
    assert_eq!(left, [ids[2], ids[4], ids[3]]);
}

#[tokio::test]
async fn two_right_answers_in_a_row_take_a_question_off_the_board() {
    let n = Arc::new(AtomicUsize::new(0));
    let a = app_with(Arc::new(FnClock(move || {
        format!("2026-11-22 14:{:02}", n.fetch_add(1, Ordering::SeqCst) % 60)
    })));
    let w = user(&a, "tara");
    let bank = {
        let c = raw(&a.db);
        let bank = put_bank(&c, "Sample bank");
        grant(&c, w.id, bank);
        put_q(&c, "q1", Some(bank), true, 1);
        bank
    };
    let answer = |correct: bool| {
        a.store
            .record_attempt(
                w.id,
                &Attempt {
                    results: vec![AttemptResult {
                        id: "q1".into(),
                        correct,
                    }],
                    sheets: vec!["S".into()],
                    mode: "all".into(),
                    seconds: 5,
                    kind: AttemptKind::Practice,
                    limit: None,
                    end: None,
                },
            )
            .expect("record");
    };
    // wrong, right, wrong, right: the streak starts again after a miss; the second right answer in a row clears it
    for (correct, on_board) in [
        (false, true),
        (true, true),
        (false, true),
        (true, true),
        (true, false),
        (true, false),
        (false, true),
    ] {
        answer(correct);
        let j = dash_json(&a, &w).await;
        assert_eq!(wrong_ids(&j).len(), usize::from(on_board));
        assert_eq!(boards(&j)[0].0, bank, "the bank stays listed");
    }
}

/// `cargo test --release --test v26_dashboard -- --ignored --nocapture`: the time of one request with 20 banks and 20,000
/// answered questions.
#[test]
#[ignore = "a measurement, not a check"]
fn measure_twenty_banks_with_twenty_thousand_answers() {
    let a = app();
    let mut c = raw(&a.db);
    let banks: Vec<i64> = (0..20)
        .map(|i| put_bank(&c, &format!("Sample {i}")))
        .collect();
    let tx = c.transaction().expect("tx");
    for i in 0..20_000_i64 {
        let id = format!("{:016x}", i.wrapping_mul(0x9E37_79B9_7F4A_7C15_u64 as i64));
        put_q(&tx, &id, Some(banks[(i % 20) as usize]), true, i / 20);
        let at = format!("2026-{:02}-{:02} 10:00", i % 12 + 1, i % 28 + 1);
        put_qstat_at(
            &tx,
            1,
            &id,
            (i % 9 + 1, i % 4 % (i % 9 + 1), i % 3),
            Some(&at),
        );
    }
    tx.commit().expect("commit");
    let v = Viewer::admin(1);
    a.store.dashboard_as(&v).expect("warm");
    let t = std::time::Instant::now();
    for _ in 0..50 {
        a.store.dashboard_as(&v).expect("dashboard");
    }
    println!("one dashboard: {:?}", t.elapsed() / 50);
}

#[tokio::test]
async fn a_password_change_session_is_refused() {
    let a = app();
    let id = add_user(&a, "newbie", Role::User);
    let cookie = start(&a, id, false);
    let r = dash(&a, &cookie).await;
    assert_eq!(r.status, 403, "{}", r.text());
}
