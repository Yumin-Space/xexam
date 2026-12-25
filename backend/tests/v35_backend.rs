//! v3.5 fixes on the backend: the session limit keeps the session it was called for (BE-1), single banks are added to and
//! taken from a user's access (BE-4), a push message without results is given up (BE-5), sheets are deleted with their
//! records by question (DB-1), and the slim deletion answers (PF-4).
//!
//! Real database, store and router. Only made-up data is used.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use pc::{crypto_ready, skipped, ts, Env, DAY, HOUR, PW};
use rusqlite::params;
use serde_json::{json, Value};
use xexam_backend::auth;
use xexam_backend::database::store::{DeviceSignin, PushJobResult, PushOutcome};
use xexam_backend::database::NewSession;
use xexam_backend::models::{ImportTarget, Viewer};

const MSG_BAD_REQUEST: &str = "请求的格式不对。";
const MSG_UNKNOWN_BANKS: &str = "选择的题库中有不存在的（可能已被删除），请刷新页面后再试。";

// ---------------------------------------------------------------- BE-1: the session limit

fn session(user: i64, hash: &str, now: i64, days: i64, remember: bool) -> NewSession<'_> {
    NewSession {
        token_hash: hash,
        user_id: user,
        now,
        expires_at: if remember {
            now + days * DAY
        } else {
            now + 12 * HOUR
        },
        remember,
        ip: None,
        ua: None,
        device_id: None,
    }
}

#[test]
fn the_session_limit_never_ends_the_new_session() {
    let e = Env::new();
    let kim = e.user("kim");
    let lee = e.user("lee");
    let now = e.now();
    let device = |n: usize| auth::token_hash(&format!("browser-{n}"));
    let has = |hash: &str| {
        e.int(&format!(
            "SELECT COUNT(*) FROM sessions WHERE token_hash = '{hash}'"
        )) == 1
    };
    let cap = usize::try_from(auth::MAX_SESSIONS_PER_USER).expect("cap");
    e.store
        .create_session(&session(lee, "other-user", now, 1, true))
        .expect("lee");
    // the limit is full of remembered sessions; r0 ends first
    for i in 0..cap {
        e.store
            .create_session_on_device(
                &session(
                    kim,
                    &format!("r{i}"),
                    now,
                    10 + i64::try_from(i).expect("i"),
                    true,
                ),
                &DeviceSignin {
                    cookie_hash: &device(i),
                    ua: None,
                    info: None,
                },
            )
            .expect("session");
    }
    // both writers of a session keep the new one, which ends in 12 hours, and end the one that expires first
    e.store
        .create_session_on_device(
            &session(kim, "plain-1", now, 0, false),
            &DeviceSignin {
                cookie_hash: &device(0),
                ua: None,
                info: None,
            },
        )
        .expect("session");
    assert!(has("plain-1") && !has("r0") && has("r1"));
    e.store
        .create_session(&session(kim, "plain-2", now, 0, false))
        .expect("session");
    // plain-1 is an older session now and ends before every remembered one
    assert!(has("plain-2") && !has("plain-1") && has("r1"));
    assert_eq!(
        e.int(&format!(
            "SELECT COUNT(*) FROM sessions WHERE user_id = {kim}"
        )),
        auth::MAX_SESSIONS_PER_USER
    );
    assert!(has("other-user"), "only the user's own sessions count");
}

#[tokio::test]
async fn a_sign_in_without_keep_me_signed_in_works_at_the_limit() {
    let e = Env::new();
    let kim = e.user("kim");
    for i in 0..auth::MAX_SESSIONS_PER_USER {
        e.store
            .create_session(&session(kim, &format!("r{i}"), e.now(), 30, true))
            .expect("session");
    }
    let r = e
        .call(
            "POST",
            "/api/auth/login",
            None,
            Some(json!({"username": "kim", "password": PW, "remember": false}).to_string()),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let cookie = r.header("set-cookie").expect("cookie");
    let cookie = cookie.split(';').next().expect("pair");
    assert_eq!(e.get("/api/settings", cookie).await.status, 200);
}

// ---------------------------------------------------------------- BE-4: single banks of a user

fn banks_of(e: &Env, user: i64) -> Vec<i64> {
    let c = e.raw();
    let mut st = c
        .prepare("SELECT bank_id FROM user_banks WHERE user_id = ?1 ORDER BY bank_id")
        .expect("prepare");
    let rows = st.query_map([user], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

#[tokio::test]
async fn adding_and_removing_banks_keeps_what_was_granted_meanwhile() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.user("kim");
    let one = e.import_new(None, "One", 1);
    let two = e.import_new(None, "Two", 1);
    let r = e
        .post(
            "/api/users/update",
            &admin,
            json!({"id": kim, "banks": [one], "newBanks": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    // imported while an administrator has the dialog open: the user gets it automatically
    let three = e.import_new(None, "Three", 1);
    assert_eq!(banks_of(&e, kim), [one, three]);

    let update = |body: Value| e.post("/api/users/update", &admin, body);
    let r = update(json!({"id": kim, "addBanks": [two]})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(banks_of(&e, kim), [one, two, three]);
    let v = r.json();
    let row = v["users"]
        .as_array()
        .expect("users")
        .iter()
        .find(|u| u["id"] == kim)
        .expect("kim")
        .clone();
    assert_eq!(row["banks"], json!([one, two, three]));
    assert_eq!(row["newBanks"], true, "not changed");

    let r = update(json!({"id": kim, "addBanks": [], "removeBanks": [one, one]})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(banks_of(&e, kim), [two, three]);

    // both at once, with other fields; a bank the user has already, and one that no longer exists
    e.store.delete_bank(three, false).expect("delete");
    let r = update(
        json!({"id": kim, "addBanks": [one, two], "removeBanks": [three, 999], "newBanks": false, "canManageBanks": true}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(banks_of(&e, kim), [one, two]);
    assert_eq!(
        e.int(&format!(
            "SELECT new_banks * 10 + can_manage_banks FROM users WHERE id = {kim}"
        )),
        1
    );

    // the full list replaces, as before
    let r = update(json!({"id": kim, "banks": [two]})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(banks_of(&e, kim), [two]);

    // the activity log names the change like the full list
    let log = e.entries("users.update").await;
    let details: Vec<Value> = log
        .iter()
        .filter_map(|(_, d)| d.as_deref())
        .map(|d| serde_json::from_str(d).expect("detail"))
        .collect();
    assert_eq!(details.len(), 5, "{log:?}");
    assert_eq!(details[1]["changed"], json!(["banks"]));
    assert_eq!(details[2]["changed"], json!(["banks"]));
}

#[tokio::test]
async fn a_bad_bank_change_writes_nothing() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let kim = e.user("kim");
    let one = e.import_new(None, "One", 1);
    let two = e.import_new(None, "Two", 1);
    e.grant(kim, one);
    for (body, msg) in [
        (json!({"banks": [two], "addBanks": [two]}), MSG_BAD_REQUEST),
        (json!({"banks": "all", "removeBanks": []}), MSG_BAD_REQUEST),
        (
            json!({"addBanks": [two], "removeBanks": [one, two]}),
            MSG_BAD_REQUEST,
        ),
        (json!({"addBanks": "all"}), MSG_BAD_REQUEST),
        (json!({"addBanks": null}), MSG_BAD_REQUEST),
        (json!({"addBanks": [two.to_string()]}), MSG_BAD_REQUEST),
        (json!({"removeBanks": [true]}), MSG_BAD_REQUEST),
        (json!({"removeBanks": [0]}), MSG_UNKNOWN_BANKS),
        (json!({"addBanks": [-1]}), MSG_UNKNOWN_BANKS),
        (
            json!({"addBanks": [two, 999], "removeBanks": [one], "newBanks": true}),
            MSG_UNKNOWN_BANKS,
        ),
    ] {
        let mut body = body;
        body["id"] = json!(kim);
        let r = e.post("/api/users/update", &admin, body.clone()).await;
        assert_eq!(
            (r.status.as_u16(), r.error().as_str()),
            (400, msg),
            "{body}"
        );
        assert_eq!(banks_of(&e, kim), [one], "{body}");
        assert_eq!(
            e.int(&format!("SELECT new_banks FROM users WHERE id = {kim}")),
            0,
            "{body}"
        );
    }
}

// ---------------------------------------------------------------- BE-5: a lease nobody answers

#[test]
fn a_message_without_any_result_is_given_up_after_five_tries() {
    if !crypto_ready() {
        return skipped("the push crypto and texts");
    }
    let e = Env::at(ts(2026, 6, 1, 12, 0));
    let kim = e.user("kim");
    let device = e.device(kim, Some("UTC"));
    let (sub, _) = e.sub(device);
    let test = json!({"k": "test"});
    let silent = e.raw_out(sub, "test", None, &test, e.now(), DAY);
    for tries in 1..=5 {
        let jobs = e.lease();
        assert_eq!(jobs.len(), 1, "try {tries}");
        assert_eq!((jobs[0].id, jobs[0].tries), (silent, tries));
        assert!(e.lease().is_empty(), "still leased");
        e.advance(121);
    }
    // a second message in its fourth try (queued again after a failure) is not affected
    let other = e.raw_out(sub, "test", None, &test, e.now(), DAY);
    e.exec(
        "UPDATE push_outbox SET tries = 4 WHERE id = ?1",
        params![other],
    );
    let jobs = e.lease();
    assert_eq!(
        jobs.iter().map(|j| (j.id, j.tries)).collect::<Vec<_>>(),
        [(other, 5)]
    );
    let row = e.out(silent);
    assert_eq!(
        (row.state.as_str(), row.tries, row.done_at),
        ("failed", 5, Some(e.now()))
    );
    assert_eq!(
        e.int("SELECT failures FROM push_subscriptions"),
        0,
        "nothing was refused"
    );
    // a late answer to the fifth try still counts while nobody has given the message up
    e.advance(300);
    let done = e
        .store
        .push_result(
            e.now(),
            &PushJobResult {
                id: other,
                tries: 5,
                outcome: PushOutcome::Sent,
                status: Some(201),
                retry_after: None,
            },
            None,
        )
        .expect("result");
    assert!(done.applied);
    assert_eq!(e.out(other).state, "sent");
    assert!(e.lease().is_empty());
}

// ---------------------------------------------------------------- DB-1: sheets deleted with their records

/// An exam of `user` over `questions`; returns its id.
fn exam(e: &Env, user: i64, questions: &[String]) -> i64 {
    let c = e.raw();
    c.execute(
        "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, user_id) \
         VALUES('2026-01-02 10:00', '[]', 'all', ?1, 0, 0, 1, ?2)",
        params![i64::try_from(questions.len()).expect("len"), user],
    )
    .expect("attempt");
    let id = c.last_insert_rowid();
    for (i, q) in questions.iter().enumerate() {
        c.execute(
            "INSERT INTO attempt_items(attempt_id, seq, question_id, correct) VALUES(?1, ?2, ?3, 0)",
            params![id, i64::try_from(i).expect("seq"), q],
        )
        .expect("item");
    }
    id
}

struct Exams {
    e: Env,
    bank: i64,
    kim: i64,
    /// Per user (kim, lee): an exam on sheet A only, one on A and B, one on B only
    of: [[i64; 3]; 2],
    /// An older exam without any items
    empty: i64,
}

/// A bank of kim with the sheets A (more questions than one statement takes) and B.
fn exams() -> Exams {
    let e = Env::new();
    let (kim, lee) = (e.user("kim"), e.user("lee"));
    e.exec(
        "UPDATE users SET can_manage_banks = 1 WHERE id = ?1",
        params![kim],
    );
    let sheets = [dbc::sheet("A", 620), dbc::sheet("B", 5)];
    let mut qs: Vec<_> = (0..620)
        .map(|i| dbc::single("A", &format!("a{i}"), &format!("Made up {i}?"), i + 1))
        .collect();
    qs.extend((0..5).map(|i| dbc::single("B", &format!("b{i}"), &format!("Invented {i}?"), i + 1)));
    let (_, bank) = e
        .store
        .apply_import_as(&e.viewer(kim), ImportTarget::New, "s.xlsx", &sheets, &qs)
        .expect("import")
        .expect("bank");
    let ids = |sheet: &str| -> Vec<String> {
        let c = e.raw();
        let mut st = c
            .prepare("SELECT id FROM questions WHERE sheet = ?1 ORDER BY seq")
            .expect("prepare");
        let rows = st.query_map([sheet], |r| r.get(0)).expect("query");
        rows.map(|r| r.expect("id")).collect()
    };
    let (a, b) = (ids("A"), ids("B"));
    // questions of both chunks, and of both sheets
    let on_a: Vec<String> = [0, 1, 499, 500, 619].map(|i| a[i].clone()).to_vec();
    let mixed: Vec<String> = [&on_a[..], &b[..2]].concat();
    let empty = exam(&e, kim, &[]);
    let of = [kim, lee].map(|u| {
        for q in [&a[0], &a[619], &b[0]] {
            e.exec(
                "INSERT INTO user_stats(user_id, question_id, attempts, wrong) VALUES(?1, ?2, 1, 1)",
                params![u, q],
            );
        }
        [exam(&e, u, &on_a), exam(&e, u, &mixed), exam(&e, u, &b)]
    });
    Exams {
        e,
        bank,
        kim,
        of,
        empty,
    }
}

/// Every exam with its number of items, oldest first.
fn left(e: &Env) -> Vec<(i64, i64)> {
    let c = e.raw();
    let mut st = c
        .prepare(
            "SELECT id, (SELECT COUNT(*) FROM attempt_items WHERE attempt_id = attempts.id) FROM attempts ORDER BY id",
        )
        .expect("prepare");
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("query");
    rows.map(|r| r.expect("row")).collect()
}

fn delete_a(x: &Exams, viewer: &Viewer, with_records: bool) {
    x.e.store
        .delete_sheets_as(viewer, x.bank, &["A".to_string()], with_records)
        .expect("delete")
        .expect("deleted");
    assert_eq!(x.e.int("SELECT COUNT(*) FROM questions"), 5);
    // v3.8: the statistics follow the records: everyone's for an administrator, the own ones for a bank manager, or nobody's
    let stats = match (with_records, viewer.admin) {
        (false, _) => 6,
        (true, false) => 4,
        (true, true) => 2,
    };
    assert_eq!(x.e.int("SELECT COUNT(*) FROM user_stats"), stats);
}

#[test]
fn a_bank_manager_removes_only_their_own_answers_with_the_sheet() {
    let x = exams();
    let [[_, k_mixed, k_b], [l_a, l_mixed, l_b]] = x.of;
    delete_a(&x, &x.e.viewer(x.kim), true);
    assert_eq!(
        left(&x.e),
        [
            (x.empty, 0),
            (k_mixed, 2),
            (k_b, 5),
            (l_a, 5),
            (l_mixed, 7),
            (l_b, 5)
        ]
    );
}

#[test]
fn an_administrator_removes_everyones_answers_with_the_sheet() {
    let x = exams();
    let [[_, k_mixed, k_b], [_, l_mixed, l_b]] = x.of;
    delete_a(&x, &x.e.viewer(1), true);
    assert_eq!(
        left(&x.e),
        [(x.empty, 0), (k_mixed, 2), (k_b, 5), (l_mixed, 2), (l_b, 5)]
    );
}

#[test]
fn without_the_records_option_every_exam_stays() {
    let x = exams();
    let before = left(&x.e);
    delete_a(&x, &x.e.viewer(1), false);
    assert_eq!(left(&x.e), before);
}

// ---------------------------------------------------------------- PF-4: the slim deletion answers

fn keys(v: &Value) -> Vec<&str> {
    v.as_object()
        .expect("object")
        .keys()
        .map(String::as_str)
        .collect()
}

#[tokio::test]
async fn slim_leaves_the_library_out_of_the_deletion_answers() {
    let x = exams();
    let e = &x.e;
    let admin = e.login("admin").await;
    let herbs = e.import_new(None, "Herbs", 3);
    let trees = e.import_new(None, "Trees", 3);
    let banks = e.int("SELECT COUNT(*) FROM banks");

    // not a boolean: refused, nothing deleted
    for slim in [json!(1), json!("true"), json!(null)] {
        for (path, body) in [
            ("/api/banks/delete", json!({"id": herbs, "slim": slim})),
            (
                "/api/banks/sheets/delete",
                json!({"id": x.bank, "sheets": ["A"], "slim": slim}),
            ),
        ] {
            let r = e.post(path, &admin, body).await;
            assert_eq!(
                (r.status.as_u16(), r.error().as_str()),
                (400, MSG_BAD_REQUEST),
                "{path} {slim}"
            );
        }
    }
    assert_eq!(e.int("SELECT COUNT(*) FROM banks"), banks);
    assert_eq!(
        e.int("SELECT COUNT(*) FROM questions WHERE sheet = 'A'"),
        620
    );

    let r = e
        .post(
            "/api/banks/sheets/delete",
            &admin,
            json!({"id": x.bank, "sheets": ["A"], "withRecords": true, "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let v = r.json();
    assert_eq!(keys(&v), ["banks", "progress"]);
    assert_eq!(
        v["banks"],
        e.get("/api/banks", &admin).await.json()["banks"]
    );
    assert_eq!(v["progress"], e.get("/api/progress", &admin).await.json());
    assert_eq!(e.int("SELECT COUNT(*) FROM questions WHERE sheet = 'A'"), 0);

    let r = e
        .post(
            "/api/banks/delete",
            &admin,
            json!({"id": herbs, "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(keys(&r.json()), ["banks", "progress"]);

    // absent or false: the full answer, as before
    let r = e
        .post(
            "/api/banks/delete",
            &admin,
            json!({"id": trees, "slim": false}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(keys(&r.json()), ["banks", "bank", "progress"]);
    assert_eq!(r.json()["bank"], e.get("/api/bank", &admin).await.json());
    let r = e
        .post("/api/banks/delete", &admin, json!({"id": x.bank}))
        .await;
    assert_eq!(keys(&r.json()), ["banks", "bank", "progress"]);
    assert_eq!(r.json()["bank"]["questions"], json!([]));
}
