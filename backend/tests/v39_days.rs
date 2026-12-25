//! v3.9, main database schema 16: the study days (`study_days`). The upgrade fills them from the records that exist, a saved
//! record counts once and stays counted when it is no longer kept, "delete all" with the statistics clears them, and the answer
//! of `GET /api/records` shows the last 53 weeks and the whole present run. Real router, store and database; made-up data only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use dbc::{db_bytes, historic, open_fixed, tmp};
use pc::{ts, Env, DAY};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::path::Path;
use xexam_backend::database::store::DAYS_USER_SQL;
use xexam_backend::database::Store;
use xexam_backend::models::{Attempt, AttemptKind, AttemptResult, Viewer};

const KEY: &str = "0123456789abcdef0123456789abcdef";

// ---------------------------------------------------------------- helpers

/// Every row as `user day rounds answered correct`.
fn rows(c: &Connection) -> Vec<String> {
    let mut st = c
        .prepare("SELECT user_id || ' ' || day || ' ' || rounds || ' ' || answered || ' ' || correct FROM study_days ORDER BY user_id, day")
        .expect("prepare");
    let rows = st.query_map([], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

fn text(c: &Connection, sql: &str) -> String {
    c.query_row(sql, [], |r| r.get(0)).expect(sql)
}

fn master(db: &Path) -> Vec<String> {
    let c = Connection::open(db).expect("open");
    let mut st = c
        .prepare("SELECT type || '|' || name || '|' || COALESCE(sql, '') FROM sqlite_master ORDER BY rowid")
        .expect("prepare");
    let rows = st.query_map([], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

/// A record as an older version leaves it. `items`: (has an answer, correct); none = a record without detail.
fn old_record(c: &Connection, user: Option<i64>, at: &str, total: i64, items: &[(bool, bool)]) {
    let good = items.iter().filter(|i| i.1).count();
    c.execute(
        "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, user_id) VALUES(?1, '[]', 'all', ?2, ?3, 0, 60, ?4)",
        params![at, total, i64::try_from(good).expect("count"), user],
    )
    .expect("attempt");
    let id = c.last_insert_rowid();
    for (seq, (answered, correct)) in items.iter().enumerate() {
        c.execute(
            "INSERT INTO attempt_items(attempt_id, seq, question_id, answer, correct) VALUES(?1, ?2, 'q', ?3, ?4)",
            params![id, i64::try_from(seq).expect("seq"), answered.then_some("[\"A\"]"), correct],
        )
        .expect("item");
    }
}

/// A schema-15 file with two users who studied.
fn file_15(db: &Path) {
    historic(db, 15);
    let c = Connection::open(db).expect("open");
    c.execute_batch(
        "INSERT INTO users(id, username, password_hash, role, created_at, password_changed_at) VALUES \
           (1, 'admin', 'x', 'admin', '2025-01-01 10:00', '2025-01-01 10:00'), \
           (2, 'ann', 'x', 'user', '2025-01-01 10:00', '2025-01-01 10:00');",
    )
    .expect("users");
    // Two rounds on one day; one question of the first was never checked
    old_record(
        &c,
        Some(1),
        "2025-12-31 23:59",
        3,
        &[(true, true), (true, false), (false, false)],
    );
    old_record(&c, Some(1), "2025-12-31 08:00", 1, &[(true, true)]);
    old_record(&c, Some(1), "2026-01-01 00:00", 1, &[(false, false)]);
    old_record(
        &c,
        Some(2),
        "2025-12-31 12:00",
        2,
        &[(true, true), (true, true)],
    );
    // Before v0.5 there was no detail: all of them count as answered, as on the page
    old_record(&c, Some(2), "2025-12-30 12:00", 40, &[]);
    // Moved over from an old progress.json: no time that names a day
    old_record(&c, Some(2), "long ago", 5, &[]);
}

const FILLED: [&str; 4] = [
    "1 2025-12-31 2 3 2",
    "1 2026-01-01 1 0 0",
    "2 2025-12-30 1 40 0",
    "2 2025-12-31 1 2 2",
];

fn attempt(ids: &[&str]) -> Attempt {
    Attempt {
        results: ids
            .iter()
            .map(|id| AttemptResult {
                id: (*id).to_string(),
                correct: true,
            })
            .collect(),
        sheets: vec!["Cooking".into()],
        mode: "all".into(),
        seconds: 60,
        kind: AttemptKind::Practice,
        limit: None,
        end: None,
    }
}

fn question_ids(e: &Env, bank: i64) -> Vec<String> {
    let c = e.raw();
    let mut st = c
        .prepare("SELECT id FROM questions WHERE bank_id=?1 ORDER BY seq")
        .expect("prepare");
    let rows = st.query_map([bank], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("id")).collect()
}

/// `POST /api/attempt`; every result is (question, has an answer, correct). The record id.
async fn save(e: &Env, cookie: &str, results: &[(&str, bool, bool)], more: Value) -> i64 {
    let results: Vec<Value> = results
        .iter()
        .map(|(id, answered, correct)| {
            json!({"id": id, "correct": correct, "answer": answered.then(|| json!(["A"]))})
        })
        .collect();
    let mut body = json!({"results": results, "sheets": ["Herbs"], "mode": "all", "seconds": 60});
    let extra = more.as_object().expect("object").clone();
    body.as_object_mut().expect("object").extend(extra);
    let r = e.post("/api/attempt", cookie, body).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()["recordId"].as_i64().expect("record id")
}

async fn study(e: &Env, cookie: &str) -> String {
    let state = e.get("/api/auth/state", cookie).await.json();
    state["study"].as_str().expect("study").to_string()
}

async fn days(e: &Env, cookie: &str) -> Value {
    e.get("/api/records", cookie).await.json()["days"].clone()
}

/// The day `n` days before the clock of `e`.
fn day(e: &Env, n: i64) -> String {
    e.text(&format!(
        "SELECT strftime('%Y-%m-%d', {}, 'unixepoch')",
        e.now() - n * DAY
    ))
}

fn put_day(e: &Env, user: i64, day: &str, answered: i64) {
    e.exec(
        "INSERT INTO study_days(user_id, day, rounds, answered, correct) VALUES(?1, ?2, 1, ?3, 0)",
        params![user, day, answered],
    );
}

// ---------------------------------------------------------------- the upgrade

#[test]
fn an_upgraded_file_has_the_days_of_every_user() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    file_15(&db);
    let s = open_fixed(&db);
    let copy = s.migration_backup().expect("a copy").to_path_buf();
    drop(s);
    let name = copy
        .file_name()
        .expect("name")
        .to_string_lossy()
        .to_string();
    assert!(name.starts_with("xexam-schema15-"), "{name}");
    let old = Connection::open(&copy).expect("open the copy");
    assert_eq!(
        text(&old, "SELECT value FROM meta WHERE key='schema'"),
        "15"
    );
    let c = Connection::open(&db).expect("open");
    assert_eq!(text(&c, "SELECT value FROM meta WHERE key='schema'"), "16");
    assert_eq!(
        text(
            &c,
            "SELECT detail FROM activity_log WHERE action='system.migrate'"
        ),
        r#"{"from":15,"to":16}"#
    );
    assert_eq!(rows(&c), FILLED);
    drop(c);
    let before = db_bytes(&db);
    let s = open_fixed(&db);
    assert!(s.migration_backup().is_none());
    // The numbers are those of the record list
    let list = s.records(1).expect("records");
    let sum = |key: &str| -> i64 {
        let records = list["records"].as_array().expect("records").iter();
        records
            .filter(|r| r["at"].as_str().expect("at").starts_with("2025-12-31"))
            .map(|r| r[key].as_i64().expect(key))
            .sum()
    };
    assert_eq!((sum("answered"), sum("correct")), (3, 2));
    assert_eq!(
        list["days"],
        json!([["2025-12-31", 2, 3, 2], ["2026-01-01", 1, 0, 0]])
    );
    drop(s);
    assert_eq!(db_bytes(&db), before, "a second open writes nothing");
}

#[test]
fn an_upgraded_file_is_what_a_fresh_file_is() {
    let dir = tmp();
    let fresh = dir.path().join("fresh.db");
    drop(open_fixed(&fresh));
    for n in [14, 15] {
        let db = dir.path().join(format!("empty{n}.db"));
        historic(&db, n);
        drop(open_fixed(&db));
        assert_eq!(master(&db), master(&fresh), "from {n}, SQL text included");
    }
    let c = Connection::open(&fresh).expect("open");
    assert!(rows(&c).is_empty());
    let put = |values: &str| c.execute(&format!("INSERT INTO study_days VALUES({values})"), []);
    put("1, '2026-01-02', 1, 0, 0").expect("a good row");
    for bad in [
        "1, '2026-01-02', 1, 0, 0",
        "9, '2026-01-02', 1, 0, 0",
        "1, '2026-1-2', 1, 0, 0",
        "1, '2026-01-02 10:00', 1, 0, 0",
        "1, NULL, 1, 0, 0",
        "1, '2026-01-03', 0, 0, 0",
        "1, '2026-01-03', 1, -1, 0",
        "1, '2026-01-03', 1, 0, -1",
    ] {
        assert!(put(bad).is_err(), "{bad}");
    }
}

/// After a rollback v3.8 opens the file unchanged, saves records without counting their days and deletes users; back on v3.9
/// the days are complete again.
#[test]
fn a_v38_binary_can_go_on_with_the_file() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    file_15(&db);
    drop(open_fixed(&db));
    let c = Connection::open(&db).expect("open");
    c.execute_batch("PRAGMA foreign_keys=ON").expect("fk on");
    // One more on a day that has some, one on a new day, and one of a still older version without a user
    old_record(&c, Some(1), "2025-12-31 23:59", 1, &[(true, false)]);
    old_record(&c, Some(1), "2026-01-03 10:00", 1, &[(true, true)]);
    old_record(&c, None, "2026-01-04 10:00", 1, &[(true, true)]);
    // A record that is gone stays counted
    c.execute_batch(
        "DELETE FROM attempt_items WHERE attempt_id=3; DELETE FROM attempts WHERE id=3;",
    )
    .expect("delete one");
    // What v3.8 runs for a user, in its order
    for table in ["sessions", "devices", "saved_sessions", "user_banks"] {
        c.execute(&format!("DELETE FROM {table} WHERE user_id=2"), [])
            .expect(table);
    }
    c.execute_batch(
        "DELETE FROM attempt_items WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id=2); \
         DELETE FROM attempts WHERE user_id=2; DELETE FROM user_stats WHERE user_id=2; \
         DELETE FROM user_settings WHERE user_id=2; DELETE FROM users WHERE id=2;",
    )
    .expect("v3.8 deletes the user");
    drop(c);
    drop(open_fixed(&db));
    let c = Connection::open(&db).expect("open");
    assert_eq!(
        rows(&c),
        [
            "1 2025-12-31 3 4 2",
            "1 2026-01-01 1 0 0",
            "1 2026-01-03 1 1 1",
            "1 2026-01-04 1 1 1",
        ]
    );
    drop(c);
    let before = db_bytes(&db);
    drop(open_fixed(&db));
    assert_eq!(db_bytes(&db), before, "nothing left to fill");
}

#[test]
fn an_old_progress_file_brings_its_days() {
    let dir = tmp();
    let s = open_fixed(&dir.path().join("x.db"));
    let old = dir.path().join("progress.json");
    let file = json!({
        "questions": {"q1": {"attempts": 2, "correct": 1, "wrong": 1}},
        "history": [
            {"at": "2026-03-03 10:00", "sheets": ["S"], "total": 4, "correct": 3, "percent": 75, "seconds": 9},
            {"at": "no day", "sheets": ["S"], "total": 4, "correct": 3, "percent": 75, "seconds": 9},
        ],
    });
    std::fs::write(&old, file.to_string()).expect("write");
    let (done, said) = s.migrate_legacy_progress(&old).expect("migrate");
    assert!(done, "{said}");
    assert_eq!(
        s.records(1).expect("records")["days"],
        json!([["2026-03-03", 1, 4, 3]])
    );
}

// ---------------------------------------------------------------- saving and deleting

#[tokio::test]
async fn a_record_counts_once_and_stays_when_it_is_deleted() {
    let e = Env::new();
    let (kim, lee) = (e.login("kim").await, e.login("lee").await);
    let bank = e.import_new(None, "Herbs", 3);
    for user in ["kim", "lee"] {
        e.grant(e.user(user), bank);
    }
    let q = question_ids(&e, bank);
    let (today, monday) = (day(&e, 0), day(&e, 2));
    let empty = e.get("/api/records", &kim).await.json();
    let keys: Vec<&String> = empty.as_object().expect("object").keys().collect();
    assert_eq!(keys, ["records", "retention", "days"]);
    assert_eq!(empty["days"], json!([]));

    // One of three questions was never checked; the same result again counts once
    let mut seen = vec![study(&e, &kim).await];
    let tag = json!({"key": KEY, "startedAt": 1_780_000_000, "kind": "practice"});
    let results = [
        (q[0].as_str(), true, true),
        (q[1].as_str(), true, false),
        (q[2].as_str(), false, false),
    ];
    let id = save(&e, &kim, &results, tag.clone()).await;
    assert_eq!(save(&e, &kim, &results, tag).await, id);
    assert_eq!(days(&e, &kim).await, json!([[today, 1, 2, 1]]));
    seen.push(study(&e, &kim).await);
    // A second round, and one that was finished two days ago and is sent only now
    save(&e, &kim, &results[..1], json!({})).await;
    seen.push(study(&e, &kim).await);
    let late = save(&e, &kim, &results[1..], json!({"ago": 2 * DAY})).await;
    seen.push(study(&e, &kim).await);
    let all = json!([[monday, 1, 1, 0], [today, 2, 3, 2]]);
    assert_eq!(days(&e, &kim).await, all);

    // Deleting one leaves the days alone
    let r = e
        .post("/api/records/delete", &kim, json!({"id": late}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let j = r.json();
    let keys: Vec<&String> = j.as_object().expect("object").keys().collect();
    assert_eq!(keys, ["records", "retention", "days", "progress"]);
    assert_eq!(
        (j["records"].as_array().map(Vec::len), &j["days"]),
        (Some(2), &all)
    );
    // So does deleting all of them without the statistics; the administrator sees the same list
    let r = e
        .post("/api/records/delete", &kim, json!({"all": true}))
        .await
        .json();
    assert_eq!((&r["records"], &r["days"]), (&json!([]), &all));
    let admin = e.login("admin").await;
    let path = format!("/api/users/records?user={}", e.user("kim"));
    assert_eq!(e.get(&path, &admin).await.json()["days"], all);

    // With the statistics they go, for this user only
    save(&e, &lee, &results[..1], json!({})).await;
    seen.push(study(&e, &kim).await);
    let r = e
        .post(
            "/api/records/delete",
            &kim,
            json!({"all": true, "withStats": true}),
        )
        .await
        .json();
    assert_eq!(r["days"], json!([]));
    assert_eq!(days(&e, &lee).await, json!([[today, 1, 1, 1]]));
    seen.push(study(&e, &kim).await);
    let changes = seen.windows(2).filter(|w| w[0] != w[1]).count();
    assert_eq!(changes, seen.len() - 1, "the digest follows: {seen:?}");
}

/// The days alone can change (nothing else of the user does): other devices must notice.
#[tokio::test]
async fn the_digest_knows_the_days() {
    let e = Env::new();
    let kim = e.login("kim").await;
    let mut before = study(&e, &kim).await;
    for change in [
        "INSERT INTO study_days VALUES(2, '2026-01-02', 1, 1, 0)",
        "UPDATE study_days SET answered=2",
        "UPDATE study_days SET correct=1",
        "UPDATE study_days SET rounds=2",
        "DELETE FROM study_days",
    ] {
        e.exec(change, []);
        let now = study(&e, &kim).await;
        assert_ne!(now, before, "{change}");
        before = now;
    }
}

/// A record another device saved after the list was read stays, so its day stays, too.
#[tokio::test]
async fn deleting_up_to_a_record_keeps_the_days_of_the_later_ones() {
    let e = Env::new();
    let kim = e.login("kim").await;
    let bank = e.import_new(None, "Herbs", 1);
    e.grant(e.user("kim"), bank);
    let q = question_ids(&e, bank);
    let one = [(q[0].as_str(), true, true)];
    save(&e, &kim, &one, json!({"ago": DAY})).await;
    let seen = save(&e, &kim, &one, json!({})).await;
    save(&e, &kim, &one, json!({})).await;
    let r = e
        .post(
            "/api/records/delete",
            &kim,
            json!({"all": true, "withStats": true, "upTo": seen}),
        )
        .await
        .json();
    assert_eq!(r["records"].as_array().map(Vec::len), Some(1));
    assert_eq!(r["days"], json!([[day(&e, 0), 1, 1, 1]]));
}

#[tokio::test]
async fn a_reset_and_a_deleted_user_take_their_days_along() {
    let e = Env::new();
    let (admin, kim) = (e.login("admin").await, e.login("kim").await);
    for user in 1..=3 {
        put_day(&e, user, &day(&e, 0), 1);
    }
    let r = e.post("/api/reset", &kim, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(days(&e, &kim).await, json!([]));
    let r = e
        .post("/api/users/delete", &admin, json!({"id": e.user("lee")}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(e.int("SELECT COUNT(*) FROM study_days"), 1);
    assert_eq!(e.int("SELECT user_id FROM study_days"), 1);
}

#[test]
fn the_days_outlive_the_newest_500_records() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    drop(open_fixed(&db));
    dbc::seed_questions(&db, &["q1", "q2"]);
    // Five records on each of 101 days; the first day is no longer among the newest 500
    let start = ts(2025, 11, 1, 10, 0);
    for d in 0..101 {
        let now = format!(
            "{} 10:00",
            text(
                &Connection::open(&db).expect("open"),
                &format!(
                    "SELECT strftime('%Y-%m-%d', {}, 'unixepoch')",
                    start + d * DAY
                )
            )
        );
        let s = Store::open_with_clock(&db, dbc::fixed(&now)).expect("open");
        for _ in 0..5 {
            s.record_attempt(1, &attempt(&["q1", "q2"])).expect("save");
        }
        if d == 100 {
            let list = s.records(1).expect("records");
            assert_eq!(list["records"].as_array().map(Vec::len), Some(500));
            let shown = list["days"].as_array().expect("days");
            assert_eq!(shown.len(), 101);
            // saved without answers: as in the list, nothing was answered
            assert_eq!(shown[0], json!(["2025-11-01", 5, 0, 10]));
            assert_eq!(shown[100], json!(["2026-02-09", 5, 0, 10]));
        }
    }
}

// ---------------------------------------------------------------- a deleted bank or sheet

/// Without the study data nothing changes. With it the share of the bank's questions goes, as in the statistics; a day of
/// which nothing is left goes, and what a record that is no longer kept did stays.
#[tokio::test]
async fn a_bank_deleted_with_its_study_data_takes_its_share_along() {
    let e = Env::new();
    let (admin, kim) = (e.login("admin").await, e.login("kim").await);
    let banks: Vec<i64> = ["Herbs", "Trees", "Birds"]
        .iter()
        .map(|name| e.import_new(None, name, 2))
        .collect();
    let mut q = Vec::new();
    for bank in &banks {
        e.grant(e.user("kim"), *bank);
        q.extend(question_ids(&e, *bank));
    }
    let of = |i: usize, answered: bool, correct: bool| (q[i].as_str(), answered, correct);
    // Three days ago: Herbs only, and that record is deleted. Two days ago: Herbs only. Yesterday: Herbs and Trees in one
    // record, and Trees alone
    let gone = save(&e, &kim, &[of(0, true, true)], json!({"ago": 3 * DAY})).await;
    e.post("/api/records/delete", &kim, json!({"id": gone}))
        .await;
    save(
        &e,
        &kim,
        &[of(0, true, true), of(1, true, false)],
        json!({"ago": 2 * DAY}),
    )
    .await;
    let mixed = [
        of(0, true, true),
        of(1, false, false),
        of(2, true, true),
        of(3, true, false),
    ];
    save(&e, &kim, &mixed, json!({"ago": DAY})).await;
    save(&e, &kim, &[of(2, true, true)], json!({"ago": DAY})).await;
    save(&e, &admin, &[of(0, true, true)], json!({"ago": DAY})).await;
    let (d3, d2, d1) = (day(&e, 3), day(&e, 2), day(&e, 1));
    let before = json!([[d3, 1, 1, 1], [d2, 1, 2, 1], [d1, 2, 4, 3]]);
    assert_eq!(days(&e, &kim).await, before);

    let delete = |bank: i64, with: bool| json!({"id": bank, "withRecords": with, "slim": true});
    let r = e
        .post("/api/banks/delete", &admin, delete(banks[2], false))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(days(&e, &kim).await, before);
    let digest = study(&e, &kim).await;
    let r = e
        .post("/api/banks/delete", &admin, delete(banks[0], true))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let after = json!([[d3, 1, 1, 1], [d1, 2, 3, 2]]);
    assert_eq!(days(&e, &kim).await, after);
    assert_eq!(days(&e, &admin).await, json!([]));
    assert_ne!(study(&e, &kim).await, digest);
    // The days say what the list says of the records that are left
    let list = e.get("/api/records", &kim).await.json();
    let sum = |key: &str| -> i64 {
        let records = list["records"].as_array().expect("records").iter();
        records.map(|r| r[key].as_i64().expect(key)).sum()
    };
    assert_eq!((sum("answered"), sum("correct")), (3, 2));
    // Nothing is counted again at the next start
    let before = rows(&e.raw());
    drop(open_fixed(&e.db));
    assert_eq!(rows(&e.raw()), before);
}

#[test]
fn a_sheet_deleted_with_its_study_data_takes_its_share_along() {
    let dir = tmp();
    let s = open_fixed(&dir.path().join("x.db"));
    let sheets = [dbc::sheet("Soup", 1), dbc::sheet("Bread", 1)];
    let questions = [
        dbc::single("Soup", "s1", "Made up?", 2),
        dbc::single("Bread", "b1", "Made up, too?", 2),
    ];
    s.apply_import("a.xlsx", &sheets, &questions)
        .expect("import");
    let answered = |ids: &[&str]| {
        let answers = vec![Some(json!(["B"])); ids.len()];
        s.record_attempt_with_answers(1, &attempt(ids), &answers)
            .expect("save");
    };
    answered(&["s1", "b1"]);
    answered(&["s1"]);
    let days = || s.records(1).expect("records")["days"].clone();
    assert_eq!(days(), json!([["2026-03-04", 2, 3, 3]]));
    let bank = s.banks().expect("banks")["banks"][0]["id"]
        .as_i64()
        .expect("id");
    s.delete_sheets_as(&Viewer::admin(1), bank, &["Soup".to_string()], true)
        .expect("delete")
        .expect("bank");
    assert_eq!(days(), json!([["2026-03-04", 1, 1, 1]]));
}

// ---------------------------------------------------------------- which days are shown

#[tokio::test]
async fn the_last_53_weeks_are_shown_and_the_whole_present_run() {
    // The run goes over two turns of the year
    let e = Env::at(ts(2026, 1, 2, 9, 0));
    let c = e.raw();
    let shown = || -> Vec<String> {
        let list = e.store.records(1).expect("records");
        let days = list["days"].as_array().expect("days").iter();
        days.map(|d| d[0].as_str().expect("day").to_string())
            .collect()
    };
    let put = |from: i64, to: i64| {
        for n in from..=to {
            put_day(&e, 1, &day(&e, n), 1);
        }
    };
    // Yesterday back to 400 days ago, a gap, and older days that belong to no present run
    put(1, 400);
    put(402, 410);
    let days = shown();
    assert_eq!(days.len(), 400);
    assert_eq!(
        (days[0].as_str(), days[399].as_str()),
        ("2024-11-28", "2026-01-01")
    );
    assert!(days.windows(2).all(|w| w[0] < w[1]), "the oldest first");
    assert!(days.contains(&"2024-12-31".to_string()) && days.contains(&"2025-01-01".to_string()));
    // Today counts, too
    put(0, 0);
    assert_eq!(shown().len(), 401);
    // A day without an answered question ends the run, and is shown
    e.exec(
        "UPDATE study_days SET answered=0 WHERE day=?1",
        [day(&e, 100)],
    );
    let days = shown();
    assert_eq!(days.len(), 371, "today and the 370 days before");
    assert_eq!(days[0], day(&e, 370));
    e.exec("UPDATE study_days SET answered=1", []);
    assert_eq!(shown().len(), 401);
    // Two days without anything: the run is over
    e.set_now(e.now() + 2 * DAY);
    assert_eq!(shown().len(), 369);
    // Read by the primary key, in its order
    let mut st = c
        .prepare(&format!("EXPLAIN QUERY PLAN {DAYS_USER_SQL}"))
        .expect("plan");
    let plan: Vec<String> = st
        .query_map([1], |r| r.get(3))
        .expect("plan")
        .map(|r| r.expect("row"))
        .collect();
    assert_eq!(plan, ["SEARCH study_days USING PRIMARY KEY (user_id=?)"]);
}
