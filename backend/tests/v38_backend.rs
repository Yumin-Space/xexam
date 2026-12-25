//! v3.8 fixes on the backend: the save of a session (repeat with other answers, late results, long sessions), deleting records
//! up to one the user saw, the slim import answer, a request whose client is gone, the order of the sheets, what a sheet
//! deletion keeps and how it changes mixed records, and the statistics a limited viewer gets.
//!
//! Real database, store and router. Only made-up data is used.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "figure_common/mod.rs"]
mod fc;
#[path = "push_common/mod.rs"]
mod pc;

use apic::Resp;
use pc::{Env, DAY, HOST, ORIGIN};
use rusqlite::params;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use xexam_backend::database::scoped_id;
use xexam_backend::models::{BankScope, Figure, FigureData, ImportTarget, Question};

const KEY: &str = "0123456789abcdef0123456789abcdef";

fn keys(v: &Value) -> Vec<&str> {
    let o = v.as_object().expect("object");
    o.keys().map(String::as_str).collect()
}

/// The ids of a bank's questions in order.
fn ids(e: &Env, bank: i64) -> Vec<String> {
    let c = e.raw();
    let mut st = c
        .prepare("SELECT id FROM questions WHERE bank_id = ?1 ORDER BY seq")
        .expect("prepare");
    let rows = st.query_map([bank], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("id")).collect()
}

/// `POST /api/attempt`; every result is (question, answer letters or none, correct).
async fn save(e: &Env, cookie: &str, results: &[(&str, Option<&str>, bool)], more: Value) -> Resp {
    let results: Vec<Value> = results
        .iter()
        .map(|(id, answer, correct)| {
            json!({"id": id, "correct": correct, "answer": answer.map(|a| json!([a]))})
        })
        .collect();
    let mut body = json!({"results": results, "sheets": ["Herbs"], "mode": "all", "seconds": 60});
    let extra = more.as_object().expect("object").clone();
    body.as_object_mut().expect("object").extend(extra);
    e.post("/api/attempt", cookie, body).await
}

// ---------------------------------------------------------------- saving a session

#[tokio::test]
async fn a_repeated_save_says_when_the_answers_differ() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bank = e.import_new(None, "Herbs", 4);
    let q = ids(&e, bank);
    let q: Vec<&str> = q.iter().map(String::as_str).collect();
    let tag = |kind: &str| json!({"key": KEY, "startedAt": 1_780_000_000, "kind": kind});
    for kind in ["exam", "practice"] {
        let first = [
            (q[0], Some("B"), true),
            (q[1], Some("A"), false),
            (q[2], None, false),
            // a question asked twice
            (q[0], Some("A"), false),
        ];
        let r = save(&e, &admin, &first, tag(kind)).await;
        assert_eq!(r.status, 200, "{}", r.text());
        let id = r.json()["recordId"].clone();
        assert!(r.json().get("duplicate").is_none());
        // the answer was lost: the same again
        let r = save(&e, &admin, &first, tag(kind)).await.json();
        assert_eq!((&r["duplicate"], &r["recordId"]), (&json!(true), &id));
        assert!(r.get("differs").is_none(), "{kind}: {r}");
        // the copy in another tab went on
        let mut more = first;
        more[2] = (q[2], Some("B"), true);
        let mut longer = first.to_vec();
        longer.push((q[3], Some("B"), true));
        for other in [&more[..], &first[..2], &longer[..]] {
            let r = save(&e, &admin, other, tag(kind)).await.json();
            assert_eq!(
                (&r["duplicate"], &r["differs"], &r["recordId"]),
                (&json!(true), &json!(true), &id),
                "{kind}: {r}"
            );
        }
        // the first one counts
        let record = e.get(&format!("/api/record?id={id}"), &admin).await.json();
        assert_eq!(record["record"]["total"], 4);
        assert_eq!(record["record"]["correct"], 1);
    }
    assert_eq!(e.int("SELECT COUNT(*) FROM attempts"), 2);
}

#[tokio::test]
async fn a_repeat_after_the_bank_is_gone_is_no_difference() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let (herbs, trees) = (
        e.import_new(None, "Herbs", 1),
        e.import_new(None, "Trees", 1),
    );
    let (h, t) = (ids(&e, herbs)[0].clone(), ids(&e, trees)[0].clone());
    let both = [
        (h.as_str(), Some("B"), true),
        (t.as_str(), Some("A"), false),
    ];
    let tag = json!({"key": KEY, "startedAt": 1_780_000_000});
    save(&e, &admin, &both, tag.clone()).await;
    for with_records in [true, false] {
        let gone = if with_records { trees } else { herbs };
        let r = e
            .post(
                "/api/banks/delete",
                &admin,
                json!({"id": gone, "withRecords": with_records, "slim": true}),
            )
            .await;
        assert_eq!(r.status, 200, "{}", r.text());
        let r = save(&e, &admin, &both, tag.clone()).await;
        // every question is gone in the end, but the record is there
        assert_eq!(r.status, 200, "{}", r.text());
        assert_eq!(r.json()["duplicate"], true);
        assert!(r.json().get("differs").is_none(), "{}", r.text());
    }
}

#[tokio::test]
async fn a_late_result_keeps_the_time_it_was_finished() {
    let e = Env::at(1_790_000_000);
    let admin = e.login("admin").await;
    let bank = e.import_new(None, "Herbs", 2);
    let q = ids(&e, bank);
    let stat = |id: &str| {
        e.text(&format!(
        "SELECT attempts || ' ' || correct || ' ' || wrong || ' ' || streak || ' ' || last || ' ' || substr(at, 1, 16) FROM user_stats WHERE question_id = '{id}'"
    ))
    };
    let minute = |unix: i64| {
        let c = e.raw();
        c.query_row(
            "SELECT strftime('%Y-%m-%d %H:%M', ?1, 'unixepoch')",
            [unix],
            |r| r.get::<_, String>(0),
        )
        .expect("time")
    };
    let now = e.now();
    let (today, monday) = (minute(now), minute(now - 2 * DAY));
    // answered right just now ...
    save(&e, &admin, &[(&q[0], Some("B"), true)], json!({})).await;
    assert_eq!(stat(&q[0]), format!("1 1 0 1 1 {today}"));
    // ... then the result of two days ago arrives: it counts, but the last answer stays the last one
    let r = save(
        &e,
        &admin,
        &[(&q[0], Some("A"), false), (&q[1], Some("A"), false)],
        json!({"ago": 2 * DAY}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(stat(&q[0]), format!("2 1 1 1 1 {today}"));
    assert_eq!(stat(&q[1]), format!("1 0 1 0 0 {monday}"));
    let id = r.json()["recordId"].clone();
    let at = |id: &Value| {
        e.text(&format!(
            "SELECT substr(at, 1, 16) FROM attempts WHERE id = {id}"
        ))
    };
    assert_eq!(at(&id), monday);
    // the list goes by that time: the result of today stays the latest one
    let list = e.get("/api/records", &admin).await.json();
    let times = list["records"].as_array().expect("records").iter();
    let times: Vec<_> = times
        .map(|r| r["at"].as_str().expect("at")[..16].to_string())
        .collect();
    assert_eq!(times, [today.clone(), monday.clone()]);
    assert_eq!(list["records"][1]["id"], id);
    // anything that is no number of seconds up to 30 days counts as now
    for bad in [json!(-1), json!(31 * DAY), json!("60"), json!(null)] {
        let r = save(&e, &admin, &[(&q[1], Some("B"), true)], json!({"ago": bad})).await;
        assert_eq!(r.status, 200, "{}", r.text());
        assert_eq!(at(&r.json()["recordId"]), today, "{bad}");
    }
    assert_eq!(stat(&q[1]), format!("5 4 1 4 1 {today}"));
}

#[tokio::test]
async fn a_long_session_is_saved_whole_or_refused() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bank = e.import_new(None, "Herbs", 2_500);
    let q = ids(&e, bank);
    let all: Vec<_> = q.iter().map(|id| (id.as_str(), Some("B"), true)).collect();
    let r = save(&e, &admin, &all, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let id = r.json()["recordId"].clone();
    assert_eq!(
        e.int(&format!("SELECT total FROM attempts WHERE id = {id}")),
        2_500
    );
    assert_eq!(e.int("SELECT COUNT(*) FROM user_stats"), 2_500);
    let too_many = vec![(q[0].as_str(), Some("B"), true); 10_001];
    let r = save(&e, &admin, &too_many, json!({})).await;
    assert_eq!(
        (r.status.as_u16(), r.error().as_str()),
        (400, "一次最多保存 10000 道题的成绩")
    );
    assert_eq!(e.int("SELECT COUNT(*) FROM attempts"), 1);
}

#[tokio::test]
async fn deleting_all_records_can_stop_at_the_newest_one_seen() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.login("kim").await;
    let bank = e.import_new(None, "Herbs", 1);
    e.grant(e.user("kim"), bank);
    let q = ids(&e, bank)[0].clone();
    let one = [(q.as_str(), Some("A"), false)];
    let mut seen = Value::Null;
    for _ in 0..2 {
        seen = save(&e, &admin, &one, json!({})).await.json()["recordId"].clone();
    }
    save(&e, &kim, &one, json!({})).await;
    // saved on another device after the page was opened
    let later = save(&e, &admin, &one, json!({})).await.json()["recordId"].clone();
    let r = e
        .post(
            "/api/records/delete",
            &admin,
            json!({"all": true, "upTo": seen}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let v = r.json();
    let left: Vec<&Value> = v["records"]
        .as_array()
        .expect("records")
        .iter()
        .map(|r| &r["id"])
        .collect();
    assert_eq!(left, [&later]);
    assert_eq!(v["progress"]["questions"][&q]["wrong"], 3);
    assert_eq!(
        e.int(
            "SELECT COUNT(*) FROM attempt_items WHERE attempt_id NOT IN (SELECT id FROM attempts)"
        ),
        0
    );
    let log = e.entries("records.delete").await;
    assert_eq!(
        log.last().expect("entry").1.as_deref(),
        Some(r#"{"count":2}"#)
    );
    // the statistics go as a whole; other people's data stays
    e.post(
        "/api/records/delete",
        &admin,
        json!({"all": true, "upTo": later, "withStats": true}),
    )
    .await;
    assert_eq!(e.int("SELECT COUNT(*) FROM attempts"), 1);
    assert_eq!(e.int("SELECT COUNT(*) FROM user_stats"), 1);
}

// ---------------------------------------------------------------- the import answer

/// Stages an upload of `n` questions for a new bank as the administrator; returns its token.
fn stage(e: &Env, n: usize) -> String {
    let qs: Vec<Question> = (0..n)
        .map(|i| {
            let mut q = dbc::single("Soups", &format!("s{i}"), &format!("Made up {i}?"), 2);
            q.lang = "en".into();
            q
        })
        .collect();
    let sheets = vec![dbc::sheet("Soups", i64::try_from(n).expect("n"))];
    e.state
        .0
        .pending
        .put_as(1, ImportTarget::New, "Soups.xlsx".into(), sheets, qs)
}

#[tokio::test]
async fn a_slim_import_answer_leaves_the_library_out() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let token = stage(&e, 3);
    // a bad value is refused before the token is used up
    for slim in [json!(1), json!("true"), json!(null)] {
        let r = e
            .post(
                "/api/import/confirm",
                &admin,
                json!({"token": token, "slim": slim}),
            )
            .await;
        assert_eq!(r.status, 400, "{slim}");
    }
    let r = e
        .post(
            "/api/import/confirm",
            &admin,
            json!({"token": token, "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let v = r.json();
    assert_eq!(keys(&v), ["result", "bankId"]);
    assert_eq!(v["result"]["added"], 3);
    assert_eq!(ids(&e, v["bankId"].as_i64().expect("id")).len(), 3);
    for body in [json!({}), json!({"slim": false})] {
        let mut body = body;
        body["token"] = json!(stage(&e, 1));
        let v = e.post("/api/import/confirm", &admin, body).await.json();
        assert_eq!(keys(&v), ["result", "bank", "bankId"]);
        assert_eq!(v["bank"], e.get("/api/bank", &admin).await.json());
    }
}

// ---------------------------------------------------------------- the client is gone

#[tokio::test]
async fn a_deletion_is_logged_when_the_client_is_gone() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bank = e.import_new(None, "Herbs", 3);
    {
        let request = e.post("/api/banks/delete", &admin, json!({"id": bank}));
        tokio::pin!(request);
        // Started, then dropped, as when the connection breaks
        let first = tokio::time::timeout(Duration::ZERO, &mut request).await;
        assert!(first.is_err(), "not finished yet");
    }
    for _ in 0..500 {
        if !e.entries("bank.delete").await.is_empty() {
            assert_eq!(e.int("SELECT COUNT(*) FROM banks"), 0);
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!(
        "no activity entry; banks left: {}",
        e.int("SELECT COUNT(*) FROM banks")
    );
}

#[tokio::test]
async fn an_upload_nobody_waits_for_is_given_up() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let file = fc::xlsx(&[fc::sheet("Herbs", 3)], &[]);
    let upload = || {
        let request = apic::build(
            "POST",
            "/api/upload",
            Some(HOST),
            &[
                ("cookie", admin.as_bytes()),
                ("origin", ORIGIN.as_bytes()),
                ("content-type", b"application/octet-stream"),
                ("content-length", file.len().to_string().as_bytes()),
                ("x-filename", b"herbs.xlsx"),
                ("x-bank-target", b"new"),
            ],
            axum::body::Body::from(file.clone()),
        );
        apic::send(&e.router, request)
    };
    let start = Instant::now();
    let kept = upload().await;
    let took = start.elapsed();
    assert_eq!(kept.status, 200, "{}", kept.text());
    {
        let second = upload();
        tokio::pin!(second);
        let first = tokio::time::timeout(Duration::ZERO, &mut second).await;
        assert!(first.is_err(), "not finished yet");
    }
    // A user has one preview: a second upload that went on would have replaced the first by now
    tokio::time::sleep((took * 5).max(Duration::from_millis(500))).await;
    let token = kept.json()["token"].as_str().expect("token").to_string();
    assert!(e.state.0.pending.take(&token).is_some());
}

// ---------------------------------------------------------------- the order of the sheets

/// Imports sheets of made-up questions given as (sheet, question names).
fn import(e: &Env, target: ImportTarget, sheets: &[(&str, &[&str])]) -> i64 {
    let mut qs = Vec::new();
    for (sheet, names) in sheets {
        for (i, name) in names.iter().enumerate() {
            let row = i64::try_from(i).expect("row") + 2;
            qs.push(dbc::single(sheet, name, &format!("Made up {name}?"), row));
        }
    }
    let parsed: Vec<_> = sheets
        .iter()
        .map(|(name, q)| dbc::sheet(name, i64::try_from(q.len()).expect("n")))
        .collect();
    e.store
        .apply_import_for(target, "w.xlsx", &parsed, &qs)
        .expect("import")
        .expect("bank")
        .1
}

#[tokio::test]
async fn sheets_are_in_the_order_of_the_workbook_after_it_has_grown() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bank = import(
        &e,
        ImportTarget::New,
        &[("A", &["a1", "a2"]), ("B", &["b1", "b2"])],
    );
    let again = |sheets: &[(&str, &[&str])]| import(&e, ImportTarget::Bank(bank), sheets);
    // one question of B is reworded: the old one is retired
    again(&[("A", &["a1", "a2"]), ("B", &["b1", "b3"])]);
    // later the workbook gets two more sheets in front of B, and another one was renamed on the way
    again(&[("Old", &["o1"]), ("A", &["a1", "a2"]), ("B", &["b1", "b3"])]);
    again(&[
        ("A", &["a1", "a2", "a3", "a4"]),
        ("C", &["c1", "c2"]),
        ("D", &["d1"]),
        ("B", &["b1", "b3"]),
    ]);
    let names = |v: &Value| -> Vec<String> {
        let list = v.as_array().expect("sheets").iter();
        list.map(|s| s["name"].as_str().expect("name").to_string())
            .collect()
    };
    // the sheet with only retired questions comes last
    let want = ["A", "C", "D", "B", "Old"];
    let library = e.get("/api/bank", &admin).await.json();
    assert_eq!(names(&library["sheets"]), want);
    let banks = e.get("/api/banks", &admin).await.json();
    assert_eq!(names(&banks["banks"][0]["sheets"]), want);
}

// ---------------------------------------------------------------- deleting sheets and banks

#[tokio::test]
async fn a_sheet_deleted_without_its_records_comes_back_with_its_notebook() {
    let e = Env::new();
    let kim = e.user("kim");
    let file: &[(&str, &[&str])] = &[("A", &["a1", "a2"]), ("B", &["b1"])];
    let bank = import(&e, ImportTarget::New, file);
    e.grant(kim, bank);
    let cookie = e.login("kim").await;
    let a1 = scoped_id(bank, "a1");
    save(&e, &cookie, &[(&a1, Some("A"), false)], json!({})).await;
    let before = e.get("/api/progress", &cookie).await.json();
    assert_eq!(before["questions"][&a1]["wrong"], 1);
    let ranking = e.get("/api/dashboard", &cookie).await.json()["ranking"].clone();
    assert_eq!(ranking["me"]["answered"], 1);
    let admin = e.login("admin").await;
    let r = e
        .post(
            "/api/banks/sheets/delete",
            &admin,
            json!({"id": bank, "sheets": ["A"], "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    // not in the notebook while the question is gone, but the answers still count
    let now = e.get("/api/progress", &cookie).await.json();
    assert_eq!(now["questions"], json!({}));
    let dashboard = e.get("/api/dashboard", &cookie).await.json();
    assert_eq!(dashboard["ranking"], ranking);
    import(&e, ImportTarget::Bank(bank), file);
    assert_eq!(e.get("/api/progress", &cookie).await.json(), before);
}

/// total, correct, percent, sheets of a record.
fn score(e: &Env, id: &Value) -> String {
    e.text(&format!(
        "SELECT total || ' ' || correct || ' ' || percent || ' ' || sheets FROM attempts WHERE id = {id}"
    ))
}

#[tokio::test]
async fn a_mixed_record_is_worked_out_again_when_part_of_it_is_deleted() {
    let e = Env::new();
    let (admin, kim) = (e.login("admin").await, e.login("kim").await);
    e.exec("UPDATE users SET can_manage_banks = 1 WHERE id = 2", []);
    let bank = import(
        &e,
        ImportTarget::New,
        &[("A", &["a1", "a2"]), ("B", &["b1"]), ("C", &["c1"])],
    );
    let other = import(&e, ImportTarget::New, &[("X", &["x1"])]);
    for b in [bank, other] {
        e.grant(2, b);
        e.exec("UPDATE banks SET owner_id = 2 WHERE id = ?1", params![b]);
    }
    let id = |name: &str| scoped_id(bank, name);
    let (a1, a2, b1, c1) = (id("a1"), id("a2"), id("b1"), id("c1"));
    let x1 = scoped_id(other, "x1");
    let results = [
        (a1.as_str(), Some("B"), true),
        (a2.as_str(), Some("B"), true),
        (b1.as_str(), Some("A"), false),
        (c1.as_str(), Some("B"), true),
        (x1.as_str(), Some("A"), false),
    ];
    let sheets = json!({"sheets": ["A", "B", "C", "X"]});
    let mut records = Vec::new();
    for cookie in [&admin, &kim] {
        let r = save(&e, cookie, &results, sheets.clone()).await;
        assert_eq!(r.status, 200, "{}", r.text());
        records.push(r.json()["recordId"].clone());
    }
    let whole = r#"5 3 60 ["A", "B", "C", "X"]"#;
    assert_eq!(score(&e, &records[0]), whole);
    let delete = |path: &'static str, who: &str, mut body: Value| {
        body["withRecords"] = json!(true);
        let who = who.to_string();
        let e = &e;
        async move {
            let r = e.post(path, &who, body).await;
            assert_eq!(r.status, 200, "{}", r.text());
        }
    };
    // the bank manager: only the own record
    let sheet = json!({"id": bank, "sheets": ["A"]});
    delete("/api/banks/sheets/delete", &kim, sheet).await;
    assert_eq!(score(&e, &records[1]), r#"3 1 33 ["B", "C", "X"]"#);
    assert_eq!(score(&e, &records[0]), whole, "somebody else's record");
    let list = e.get("/api/records", &kim).await.json();
    assert_eq!(list["records"][0]["answered"], 3);
    // an administrator: everyone's; a whole bank works the same way
    delete("/api/banks/delete", &admin, json!({"id": other})).await;
    assert_eq!(score(&e, &records[1]), r#"2 1 50 ["B", "C", "X"]"#);
    assert_eq!(score(&e, &records[0]), r#"4 3 75 ["A", "B", "C", "X"]"#);
}

#[tokio::test]
async fn other_pages_notice_that_a_deletion_changed_the_records_and_statistics() {
    let e = Env::new();
    let (admin, kim) = (e.login("admin").await, e.login("kim").await);
    let bank = import(
        &e,
        ImportTarget::New,
        &[
            ("A", &["a1"]),
            ("B", &["b1"]),
            ("C", &["c1"]),
            ("D", &["d1"]),
        ],
    );
    e.grant(2, bank);
    let (a1, b1) = (scoped_id(bank, "a1"), scoped_id(bank, "b1"));
    let results = [
        (a1.as_str(), Some("B"), true),
        (b1.as_str(), Some("A"), false),
    ];
    for cookie in [&admin, &kim] {
        let r = save(&e, cookie, &results, json!({"sheets": ["A", "B"]})).await;
        assert_eq!(r.status, 200, "{}", r.text());
    }
    let study = |cookie: &str| {
        let (e, cookie) = (&e, cookie.to_string());
        async move { e.get("/api/auth/state", &cookie).await.json()["study"].clone() }
    };
    let before = [study(&admin).await, study(&kim).await];
    // (sheet, with the records): one nobody answered, then one that only goes itself, then its statistics too
    for (sheet, with_records, changed) in
        [("C", true, false), ("B", false, false), ("A", true, true)]
    {
        let body =
            json!({"id": bank, "sheets": [sheet], "withRecords": with_records, "slim": true});
        let r = e.post("/api/banks/sheets/delete", &admin, body).await;
        assert_eq!(r.status, 200, "{}", r.text());
        for (cookie, old) in [(&admin, &before[0]), (&kim, &before[1])] {
            assert_eq!(study(cookie).await != *old, changed, "{sheet}");
        }
    }
    // the record itself is still there, with a new score
    assert_eq!(e.int("SELECT COUNT(*) FROM attempts WHERE total = 1"), 2);
}

// ---------------------------------------------------------------- reads

#[tokio::test(flavor = "multi_thread")]
async fn lists_do_not_wait_for_a_running_write() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bank = e.import_new(None, "Herbs", 2);
    let q = ids(&e, bank);
    let record = save(&e, &admin, &[(q[0].as_str(), Some("B"), true)], json!({})).await;
    let record = record.json()["recordId"].clone();
    let paths = [
        "/api/banks".to_string(),
        "/api/activity?facets=1".to_string(),
        "/api/activity/settings".to_string(),
        "/api/users/records?user=1".to_string(),
        format!("/api/users/record?user=1&id={record}"),
    ];
    // Once before: the first request of a minute notes that the user is active
    for path in &paths {
        assert_eq!(e.get(path, &admin).await.status, 200, "{path}");
    }
    // Another process holds the write lock, so a write of the app waits for it and keeps the main connection busy
    let other = e.raw();
    other.execute_batch("BEGIN IMMEDIATE").expect("begin");
    let store = e.store.clone();
    let write = std::thread::spawn(move || store.set_system_setting("test.key", "1", None));
    let busy = || {
        let (tx, rx) = std::sync::mpsc::channel();
        let store = e.store.clone();
        std::thread::spawn(move || tx.send(store.system_setting("test.key").is_ok()));
        rx.recv_timeout(Duration::from_millis(100)).is_err()
    };
    let started = Instant::now();
    while !busy() {
        assert!(started.elapsed() < Duration::from_secs(4), "never busy");
    }
    for path in &paths {
        let answer = tokio::time::timeout(Duration::from_secs(2), e.get(path, &admin)).await;
        assert_eq!(answer.expect(path).status, 200, "{path}");
    }
    assert!(!write.is_finished(), "the write was still waiting");
    other.execute_batch("COMMIT").expect("commit");
    write.join().expect("thread").expect("write");
    // A finished write is seen at once
    let body = json!({"retentionDays": 30, "userVisits": true});
    let r = e.post("/api/activity/settings", &admin, body).await;
    assert_eq!(r.json()["retentionDays"], 30, "{}", r.text());
    let page = e.get("/api/activity", &admin).await.json();
    assert_eq!(page["settings"], r.json());
}

#[test]
fn a_limited_viewer_gets_the_statistics_of_visible_questions_in_order() {
    let e = Env::new();
    let (seen, hidden) = (
        import(&e, ImportTarget::New, &[("A", &["a1", "a2", "a3"])]),
        import(&e, ImportTarget::New, &[("H", &["h1"])]),
    );
    // a2 is retired
    import(&e, ImportTarget::Bank(seen), &[("A", &["a1", "a3"])]);
    let (a1, a2, a3) = (
        scoped_id(seen, "a1"),
        scoped_id(seen, "a2"),
        scoped_id(seen, "a3"),
    );
    let h1 = scoped_id(hidden, "h1");
    let order = [a3.as_str(), &h1, &a2, "deleted", &a1];
    for (i, q) in order.iter().enumerate() {
        e.exec(
            "INSERT INTO user_stats(user_id, question_id, attempts, wrong, last, at) VALUES(2, ?1, ?2, ?2, 0, '2026-01-02 10:00')",
            params![q, i64::try_from(i).expect("i") + 1],
        );
    }
    let of = |scope: &BankScope| {
        let v = e.store.progress_as(2, scope).expect("progress");
        let q = v["questions"].as_object().expect("questions").clone();
        q.into_iter()
            .map(|(id, s)| (id, s["attempts"].as_i64().expect("n")))
            .collect::<Vec<_>>()
    };
    let only = BankScope::Only([seen].into_iter().collect());
    let want = |list: &[(&str, i64)]| -> Vec<(String, i64)> {
        list.iter().map(|(q, n)| (q.to_string(), *n)).collect()
    };
    assert_eq!(of(&only), want(&[(&a3, 1), (&a2, 3), (&a1, 5)]));
    assert_eq!(of(&BankScope::Only(Default::default())), []);
    // an administrator also gets the statistics of deleted questions
    assert_eq!(of(&BankScope::All).len(), 5);
}

#[test]
fn an_unchanged_question_with_another_key_order_stays_unchanged() {
    let e = Env::new();
    let bank = import(&e, ImportTarget::New, &[("A", &["a1", "a2"])]);
    // as an older version might have written it
    let data = e.text("SELECT data FROM questions WHERE seq = 0");
    let v: Value = serde_json::from_str(&data).expect("json");
    let mut pairs: Vec<_> = v.as_object().expect("object").clone().into_iter().collect();
    pairs.reverse();
    let turned = Value::Object(pairs.into_iter().collect()).to_string();
    assert_ne!(turned, data);
    e.exec("UPDATE questions SET data = ?1 WHERE seq = 0", [turned]);
    let mut qs: Vec<Question> = ["a1", "a2"]
        .iter()
        .zip(2..)
        .map(|(q, row)| dbc::single("A", q, &format!("Made up {q}?"), row))
        .collect();
    let plan = |qs: &[Question]| {
        let sheets = [dbc::sheet("A", 2)];
        e.store
            .plan_import_for(ImportTarget::Bank(bank), &sheets, qs)
            .expect("plan")
            .expect("bank")
    };
    let p = plan(&qs);
    assert_eq!((&p["unchanged"], &p["updated"]), (&json!(2), &json!(0)));
    qs[1].explanation = "Another one".into();
    let p = plan(&qs);
    assert_eq!((&p["unchanged"], &p["updated"]), (&json!(1), &json!(1)));
}

#[test]
fn a_download_leaves_out_a_picture_that_is_not_stored() {
    let e = Env::new();
    let picture = |hash: &str| Figure {
        at: "stem".into(),
        lang: "en".into(),
        hash: hash.into(),
        w: 100,
        h: 100,
        alt: String::new(),
        data: Some(std::sync::Arc::new(FigureData {
            mime: "image/png",
            bytes: hash.as_bytes().to_vec(),
        })),
    };
    let mut q = dbc::single("A", "a1", "Made up?", 2);
    // more than one read's worth of pictures
    q.figures = (0..40).map(|i| picture(&format!("{i:032x}"))).collect();
    let bank = e
        .store
        .apply_import_for(ImportTarget::New, "a.xlsx", &[dbc::sheet("A", 1)], &[q])
        .expect("import")
        .expect("bank")
        .1;
    let export = || {
        let b = e.store.export_bank_as(&e.viewer(1), bank).expect("export");
        let b = b.expect("bank");
        b.sheets[0].questions[0].figures.clone()
    };
    let all = export();
    assert_eq!(all.len(), 40);
    let of = |f: &Figure| f.data.as_ref().expect("bytes").bytes.clone();
    assert!(all.iter().all(|f| of(f) == f.hash.as_bytes()));
    e.exec(
        "DELETE FROM bank_figures WHERE hash = ?1",
        [format!("{:032x}", 7)],
    );
    let left = export();
    assert_eq!(left.len(), 39);
    assert!(left.iter().all(|f| f.data.is_some()));
}
