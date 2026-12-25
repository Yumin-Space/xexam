//! v3.8: one unfinished practice / exam per account, on every device (`GET` / `POST /api/study/saved`, `/discard`, the end by
//! `POST /api/attempt`, and the digests of `GET /api/auth/state`): every answer of the write route, the merge of two devices,
//! tombstones, the caps, the v3.7 body, sign-out and deletion, reminders and housekeeping.
//!
//! Real router, engine and database; every sign-in is a browser of its own. Made-up questions and users only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use pc::{crypto_ready, skipped, ts, Env, DAY, HOUR};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use xexam_backend::api::auth::find_route;
use xexam_backend::auth::token_hash;

const K1: &str = "11111111111111111111111111111111";
const K2: &str = "22222222222222222222222222222222";
const K3: &str = "33333333333333333333333333333333";
const START: i64 = 1_780_000_000;
const PATH: &str = "/api/study/saved";

/// One signed-in browser.
struct Browser {
    cookie: String,
    device: i64,
}

async fn browser(e: &Env, name: &str) -> Browser {
    let cookie = e.login(name).await;
    let device: i64 = e
        .raw()
        .query_row(
            "SELECT device_id FROM sessions WHERE token_hash=?1",
            [token_hash(cookie.trim_start_matches("xexam_session="))],
            |r| r.get(0),
        )
        .expect("the sign-in made a device");
    Browser { cookie, device }
}

/// A practice of three questions with these answers.
fn practice(key: &str, answers: Value) -> Value {
    json!({
        "v": 1, "ids": ["q1", "q2", "q3"], "answers": answers, "flags": [], "idx": 0, "elapsed": 60, "mode": "all",
        "sheets": ["Soup"], "kind": "practice", "checked": [], "key": key, "startedAt": START, "lang": "en"
    })
}

/// A timed exam of three questions (10 minutes, `elapsed` used).
fn exam(key: &str, answers: Value, elapsed: i64) -> Value {
    let mut s = practice(key, answers);
    s["kind"] = json!("exam");
    s["elapsed"] = json!(elapsed);
    s["limit"] = json!(600);
    s["warned"] = json!(false);
    s["timeUp"] = json!(false);
    s
}

/// A request body; `change` is `{"state": ...}` or `{"patch": ...}` plus anything else of the request.
fn body(key: &str, base: i64, answered: i64, change: Value) -> Value {
    let mut b = json!({
        "key": key, "kind": "practice", "answered": answered, "total": 3, "startedAt": START, "timeLeft": null, "base": base
    });
    for (k, v) in change.as_object().expect("object") {
        b[k] = v.clone();
    }
    b
}

async fn save(e: &Env, b: &Browser, req: Value) -> Value {
    let r = e.post(PATH, &b.cookie, req).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

async fn list(e: &Env, b: &Browser, have: Option<&str>) -> Value {
    let path = have.map_or(PATH.to_string(), |k| format!("{PATH}?have={k}"));
    let r = e.get(&path, &b.cookie).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

async fn digests(e: &Env, b: &Browser) -> (Value, Value, Value) {
    let v = e.get("/api/auth/state", &b.cookie).await.json();
    (v["saved"].clone(), v["study"].clone(), v["prefs"].clone())
}

/// `(rev, state kept, ended, remind_at, reminders, device)` of a row.
type Row = (i64, bool, Option<String>, Option<i64>, i64, Option<i64>);

fn row(e: &Env, user: i64, key: &str) -> Option<Row> {
    e.raw()
        .query_row(
            "SELECT rev, state IS NOT NULL, ended, remind_at, reminders, device_id FROM saved_sessions \
             WHERE user_id=?1 AND session_key=?2",
            params![user, key],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()
        .expect("row")
}

fn ended(e: &Env, user: i64, key: &str) -> Option<String> {
    row(e, user, key).and_then(|r| r.2)
}

fn stored(e: &Env, user: i64, key: &str) -> Value {
    let text: String = e
        .raw()
        .query_row(
            "SELECT state FROM saved_sessions WHERE user_id=?1 AND session_key=?2",
            params![user, key],
            |r| r.get(0),
        )
        .expect("state");
    serde_json::from_str(&text).expect("json")
}

/// Kim's bank and the submit of a practice of one of its questions.
fn bank_of_kim(e: &Env) -> String {
    let bank = e.import_new(None, "Herbs", 1);
    e.grant(e.user("kim"), bank);
    xexam_backend::database::scoped_id(bank, "Herbs-0")
}

fn attempt(qid: &str, key: &str) -> Value {
    json!({
        "results": [{"id": qid, "correct": true, "answer": ["A"]}], "sheets": ["Herbs"], "mode": "all", "seconds": 30,
        "kind": "practice", "key": key, "startedAt": START
    })
}

// ---------------------------------------------------------------- one session on two devices

#[tokio::test]
async fn a_session_started_on_one_device_can_be_seen_on_the_other() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    assert_ne!(phone.device, laptop.device);
    assert_eq!(
        list(&e, &laptop, None).await,
        json!({"stamp": "", "sessions": []})
    );
    e.exec(
        "UPDATE devices SET ua='Made-up phone', app=1 WHERE id=?1",
        params![phone.device],
    );
    let state = practice(K1, json!({"q1": ["A"]}));
    let r = save(&e, &phone, body(K1, 0, 1, json!({"state": state}))).await;
    let stamp = r["stamp"].as_str().expect("stamp").to_string();
    assert_eq!(r, json!({"ok": true, "rev": 1, "stamp": stamp}));
    assert_eq!(stamp.len(), 32);

    let now = e.now();
    let seen = list(&e, &laptop, Some(K1)).await;
    assert_eq!(
        seen,
        json!({"stamp": stamp, "sessions": [{
            "key": K1, "kind": "practice", "rev": 1, "savedAt": now, "answered": 1, "total": 3, "timeLeft": null,
            "here": false, "ua": "Made-up phone", "app": true, "state": state
        }]}),
        "not ended, so no \"ended\""
    );
    assert_eq!(
        list(&e, &phone, None).await["sessions"][0]["here"],
        json!(true)
    );
    // The digest every page polls says the same on both
    assert_eq!(digests(&e, &phone).await.0, json!(stamp));
    assert_eq!(digests(&e, &laptop).await.0, json!(stamp));
    assert_eq!(
        row(&e, kim, K1),
        Some((1, true, None, Some(now + 3 * HOUR), 0, Some(phone.device)))
    );
    // Nobody else sees it
    let lee = browser(&e, "lee").await;
    assert_eq!(
        list(&e, &lee, Some(K1)).await,
        json!({"stamp": "", "sessions": []})
    );
    assert_eq!(digests(&e, &lee).await.0, json!(""));
}

#[tokio::test]
async fn a_patch_based_on_the_current_revision_goes_on() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let mut state = practice(K1, json!({"q1": ["A"], "q2": ["B"]}));
    state["flags"] = json!(["q2"]);
    state["strikes"] = json!({"q3": ["D"]});
    let r1 = save(&e, &phone, body(K1, 0, 2, json!({"state": state}))).await;
    e.exec("UPDATE saved_sessions SET reminders=2", []);
    e.advance(5);
    let patch = json!({"idx": 2, "elapsed": 45, "lang": "zh", "warned": false, "timeUp": false,
        "q": {"q1": {"a": null}, "q2": {"f": false}, "q3": {"a": ["C"], "c": true}, "gone": {"a": ["A"]}}});
    let r2 = save(&e, &laptop, body(K1, 1, 2, json!({"patch": patch}))).await;
    assert_eq!(
        (&r2["ok"], &r2["rev"], r2.get("state")),
        (&json!(true), &json!(2), None)
    );
    assert_ne!(r1["stamp"], r2["stamp"]);
    let mut want = practice(K1, json!({"q2": ["B"], "q3": ["C"]}));
    want["idx"] = json!(2);
    want["elapsed"] = json!(45);
    want["lang"] = json!("zh");
    want["checked"] = json!(["q3"]);
    assert_eq!(stored(&e, kim, K1), want);
    // Every accepted write moves the session to the writer and starts the reminders again
    assert_eq!(
        row(&e, kim, K1),
        Some((
            2,
            true,
            None,
            Some(e.now() + 3 * HOUR),
            0,
            Some(laptop.device)
        ))
    );
    // A whole state on the current revision replaces: what it lacks is gone, what the session is stays
    let mut whole = practice(K1, json!({"q2": ["C"]}));
    whole["checked"] = json!(["q3"]);
    whole["mode"] = json!("weak");
    whole["sheets"] = json!(["Other"]);
    let r = save(&e, &laptop, body(K1, 2, 1, json!({"state": whole}))).await;
    assert_eq!((&r["rev"], r.get("state")), (&json!(3), None));
    let now = stored(&e, kim, K1);
    assert_eq!(now["answers"], json!({"q2": ["C"]}));
    assert_eq!(
        (&now["mode"], &now["sheets"]),
        (&json!("all"), &json!(["Soup"]))
    );
}

#[tokio::test]
async fn what_two_devices_did_at_the_same_time_is_merged() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &phone,
        body(
            K1,
            0,
            0,
            json!({"kind": "exam", "timeLeft": 540, "state": exam(K1, json!({}), 60)}),
        ),
    )
    .await;
    // Both go on from revision 1: the phone answers q1, the laptop (which was offline) q2, and both q3
    let answer = |q: Value, elapsed: i64| json!({"kind": "exam", "timeLeft": 600 - elapsed, "patch": {"idx": 1, "elapsed": elapsed, "q": q}});
    let r = save(
        &e,
        &phone,
        body(
            K1,
            1,
            2,
            answer(json!({"q1": {"a": ["A"]}, "q3": {"a": ["A"]}}), 200),
        ),
    )
    .await;
    assert_eq!(r["rev"], json!(2));
    let r = save(
        &e,
        &laptop,
        body(
            K1,
            1,
            2,
            answer(
                json!({"q2": {"a": ["B"], "f": true}, "q3": {"a": ["C"]}}),
                90,
            ),
        ),
    )
    .await;
    assert_eq!((&r["ok"], &r["rev"]), (&json!(true), &json!(3)));
    // The answer brings the merged state: nothing is lost, the last answer to one question counts, and so does the longer time
    let mut want = exam(K1, json!({"q1": ["A"], "q2": ["B"], "q3": ["C"]}), 200);
    want["idx"] = json!(1);
    want["flags"] = json!(["q2"]);
    assert_eq!(r["state"], want);
    assert_eq!(stored(&e, kim, K1), want);
    let s = &list(&e, &phone, None).await["sessions"][0];
    assert_eq!(
        (&s["answered"], &s["timeLeft"], &s["here"], &s["kind"]),
        (&json!(3), &json!(400), &json!(false), &json!("exam")),
        "the counts are those of the merged session"
    );
    // The time is up on the laptop: that stays true, and there is no reminder any more
    let r = save(
        &e,
        &laptop,
        body(
            K1,
            3,
            3,
            json!({"kind": "exam", "timeLeft": 0, "patch": {"elapsed": 600, "timeUp": true}}),
        ),
    )
    .await;
    assert_eq!(r["rev"], json!(4));
    save(
        &e,
        &laptop,
        body(
            K1,
            4,
            3,
            json!({"kind": "exam", "timeLeft": 0, "patch": {"timeUp": false, "warned": true}}),
        ),
    )
    .await;
    let s = stored(&e, kim, K1);
    assert_eq!((&s["timeUp"], &s["warned"]), (&json!(true), &json!(true)));
    assert_eq!(row(&e, kim, K1).expect("row").3, None);
}

#[tokio::test]
async fn a_checked_question_keeps_its_answer() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &phone,
        body(K1, 0, 0, json!({"state": practice(K1, json!({}))})),
    )
    .await;
    save(
        &e,
        &phone,
        body(
            K1,
            1,
            1,
            json!({"patch": {"q": {"q1": {"a": ["A"], "c": true}}}}),
        ),
    )
    .await;
    // The laptop, one revision behind, answered and checked the same question: the first check counts
    let r = save(
        &e,
        &laptop,
        body(K1, 1, 2, json!({"patch": {"q": {"q1": {"a": ["B"], "c": true, "s": ["C"]}, "q2": {"a": ["D"], "s": ["A"]}}}})),
    )
    .await;
    let s = &r["state"];
    assert_eq!(s["answers"], json!({"q1": ["A"], "q2": ["D"]}));
    assert_eq!(
        (&s["checked"], &s["strikes"]),
        (&json!(["q1"]), &json!({"q2": ["A"]}))
    );
    // On the current revision without a new check: still settled, and a check is never undone
    let r = save(
        &e,
        &laptop,
        body(
            K1,
            3,
            1,
            json!({"patch": {"q": {"q1": {"a": null, "c": false}}}}),
        ),
    )
    .await;
    assert_eq!(r["rev"], json!(4));
    let s = stored(&e, kim, K1);
    assert_eq!(
        (&s["answers"]["q1"], &s["checked"]),
        (&json!(["A"]), &json!(["q1"]))
    );
}

#[tokio::test]
async fn a_whole_state_based_on_another_revision_only_adds() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let mut first = practice(K1, json!({"q1": ["A"]}));
    first["flags"] = json!(["q1"]);
    save(&e, &phone, body(K1, 0, 1, json!({"state": first}))).await;
    let mut other = practice(K1, json!({"q2": ["B"]}));
    other["elapsed"] = json!(10);
    other["idx"] = json!(1);
    let r = save(&e, &laptop, body(K1, 0, 1, json!({"state": other}))).await;
    assert_eq!(r["rev"], json!(2));
    let mut want = practice(K1, json!({"q1": ["A"], "q2": ["B"]}));
    want["flags"] = json!(["q1"]);
    want["idx"] = json!(1);
    assert_eq!(r["state"], want);
    assert_eq!(stored(&e, kim, K1), want);
}

#[tokio::test]
async fn an_idle_window_does_not_take_the_session_over() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &phone,
        body(
            K1,
            0,
            1,
            json!({"state": practice(K1, json!({"q1": ["A"]}))}),
        ),
    )
    .await;
    // Continue on the laptop: an empty patch on the current revision moves the session there
    let r = save(&e, &laptop, body(K1, 1, 1, json!({"patch": {}}))).await;
    assert_eq!(r["rev"], json!(2));
    assert_eq!(row(&e, kim, K1).expect("row").5, Some(laptop.device));
    // The phone is put away: its window only says how long it was open, and changes nothing
    e.advance(100);
    let before = row(&e, kim, K1);
    for idle in [
        json!({"patch": {"idx": 2, "elapsed": 9000}}),
        json!({"patch": {"q": {"q1": {"c": false}, "gone": {"a": ["A"]}}}}),
        json!({"state": practice(K1, json!({}))}),
    ] {
        let r = save(&e, &phone, body(K1, 1, 1, idle)).await;
        assert_eq!((&r["ok"], &r["rev"]), (&json!(true), &json!(2)));
        assert_eq!(r["state"], practice(K1, json!({"q1": ["A"]})));
        assert_eq!(r["stamp"], digests(&e, &laptop).await.0);
    }
    assert_eq!(row(&e, kim, K1), before);
}

/// A laptop wakes long after its timed exam went on on the phone: it counted the time in between, and says the time is up.
#[tokio::test]
async fn a_device_that_is_behind_does_not_end_the_exam() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let part = |left: i64, change: Value| {
        let mut b = change;
        b["kind"] = json!("exam");
        b["timeLeft"] = json!(left);
        b
    };
    let start = json!({"state": exam(K1, json!({}), 30)});
    save(&e, &laptop, body(K1, 0, 0, part(570, start))).await;
    let on = json!({"patch": {"idx": 0, "elapsed": 100, "q": {"q1": {"a": ["A"]}}}});
    save(&e, &phone, body(K1, 1, 1, part(500, on))).await;
    // Its waiting answer is taken, its clock is not: as a patch and as a whole state
    let waiting = json!({"patch": {"idx": 1, "elapsed": 5000, "warned": false, "timeUp": true, "q": {"q2": {"a": ["B"]}}}});
    let r = save(&e, &laptop, body(K1, 1, 1, part(0, waiting))).await;
    let mut want = exam(K1, json!({"q1": ["A"], "q2": ["B"]}), 100);
    want["idx"] = json!(1);
    assert_eq!((&r["rev"], &r["state"]), (&json!(3), &want));
    let mut whole = exam(K1, json!({"q3": ["C"]}), 5000);
    whole["idx"] = json!(2);
    whole["timeUp"] = json!(true);
    let r = save(
        &e,
        &laptop,
        body(K1, 1, 1, part(0, json!({"state": whole}))),
    )
    .await;
    want["answers"]["q3"] = json!(["C"]);
    want["idx"] = json!(2);
    assert_eq!((&r["rev"], &r["state"]), (&json!(4), &want));
    let s = &list(&e, &phone, None).await["sessions"][0];
    assert_eq!((&s["timeLeft"], &s["answered"]), (&json!(500), &json!(3)));
    assert!(
        row(&e, kim, K1).expect("row").3.is_some(),
        "the exam goes on: there is a reminder"
    );
    // A longer time inside the limit still counts
    let longer = json!({"patch": {"elapsed": 599, "q": {"q3": {"a": ["D"]}}}});
    let r = save(&e, &laptop, body(K1, 1, 1, part(1, longer))).await;
    assert_eq!(
        (&r["state"]["elapsed"], &r["state"]["timeUp"]),
        (&json!(599), &json!(false))
    );
    // The device that is up to date may say that the time is up, and so may one that is ahead of a restored database
    e.exec("UPDATE saved_sessions SET rev=1", []);
    let mut over = exam(K1, json!({"q1": ["A"]}), 600);
    over["timeUp"] = json!(true);
    let r = save(&e, &phone, body(K1, 5, 1, part(0, json!({"state": over})))).await;
    assert_eq!(
        (&r["rev"], &r["state"]["timeUp"], &r["state"]["elapsed"]),
        (&json!(6), &json!(true), &json!(600))
    );
    assert_eq!(row(&e, kim, K1).expect("row").3, None);
}

/// The person only reads: the page in use says from time to time how long it has been open, and the next device starts there.
#[tokio::test]
async fn the_clock_alone_is_kept_from_the_device_in_use() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let state = exam(K1, json!({"q1": ["A"]}), 5);
    let first = save(
        &e,
        &laptop,
        body(
            K1,
            0,
            1,
            json!({"kind": "exam", "timeLeft": 595, "state": state}),
        ),
    )
    .await;
    let clock = |elapsed: i64| {
        json!({"kind": "exam", "timeLeft": 600 - elapsed,
            "patch": {"idx": 0, "elapsed": elapsed, "lang": "en", "warned": false, "timeUp": false, "q": {}}})
    };
    let mut stamp = first["stamp"].clone();
    for (base, elapsed) in [(1, 25), (2, 45)] {
        let r = save(&e, &laptop, body(K1, base, 1, clock(elapsed))).await;
        assert_eq!(r["rev"], json!(base + 1));
        assert_eq!(r.get("state"), None);
        assert_ne!(r["stamp"], stamp, "the other devices see it");
        stamp = r["stamp"].clone();
    }
    let seen = list(&e, &phone, None).await["sessions"][0].clone();
    assert_eq!(
        (&seen["state"], &seen["timeLeft"]),
        (&exam(K1, json!({"q1": ["A"]}), 45), &json!(555))
    );
    // The phone goes on: the clock of the laptop, still open there, says nothing any more
    save(&e, &phone, body(K1, 3, 1, clock(45))).await;
    let before = (row(&e, kim, K1), stored(&e, kim, K1));
    let r = save(&e, &laptop, body(K1, 3, 1, clock(65))).await;
    assert_eq!((&r["rev"], &r["state"]["elapsed"]), (&json!(4), &json!(45)));
    assert_eq!((row(&e, kim, K1), stored(&e, kim, K1)), before);
}

#[tokio::test]
async fn a_patch_needs_a_state_on_the_server() {
    let e = Env::new();
    let kim = e.user("kim");
    let phone = browser(&e, "kim").await;
    let patch = json!({"patch": {"q": {"q1": {"a": ["A"]}}}});
    let need = json!({"ok": false, "need": "state", "stamp": ""});
    assert_eq!(save(&e, &phone, body(K1, 4, 1, patch.clone())).await, need);
    assert_eq!(row(&e, kim, K1), None);
    // The marker of a v3.7 page is not a state either, and gets one with the first whole state
    let mut old = body(K1, 0, 2, json!({}));
    old.as_object_mut().expect("object").remove("base");
    assert_eq!(save(&e, &phone, old).await, json!({"ok": true}));
    assert_eq!(save(&e, &phone, body(K1, 0, 1, patch)).await, need);
    assert_eq!(
        list(&e, &phone, None).await["sessions"],
        json!([]),
        "a marker is not shown"
    );
    let r = save(
        &e,
        &phone,
        body(
            K1,
            0,
            1,
            json!({"state": practice(K1, json!({"q1": ["A"]}))}),
        ),
    )
    .await;
    assert_eq!((&r["rev"], r.get("state")), (&json!(1), None));
}

/// A database restored from an older copy: a page knows a later revision than the server. It is asked for everything it has,
/// so nothing the copy lacks is lost, and the new revision is above both, so every other device sees that it is newer.
#[tokio::test]
async fn a_page_brings_a_restored_database_up_to_date() {
    let e = Env::new();
    let phone = browser(&e, "kim").await;
    let state = practice(K1, json!({"q1": ["A"]}));
    let r = save(&e, &phone, body(K1, 7, 1, json!({"state": state}))).await;
    assert_eq!((&r["rev"], &r["state"]), (&json!(8), &state));
    let stamp = r["stamp"].clone();
    for patch in [
        json!({"patch": {"q": {"q2": {"a": ["B"]}}}}),
        json!({"patch": {}}),
    ] {
        assert_eq!(
            save(&e, &phone, body(K1, 20, 2, patch)).await,
            json!({"ok": false, "need": "state", "stamp": stamp})
        );
    }
    let all = practice(K1, json!({"q2": ["B"], "q3": ["C"]}));
    let r = save(&e, &phone, body(K1, 20, 2, json!({"state": all}))).await;
    assert_eq!(r["rev"], json!(21));
    assert_eq!(
        r["state"]["answers"],
        json!({"q1": ["A"], "q2": ["B"], "q3": ["C"]})
    );
}

// ---------------------------------------------------------------- the end of a session

#[tokio::test]
async fn a_session_finished_on_one_device_is_finished_on_the_other() {
    let e = Env::new();
    let kim = e.user("kim");
    let qid = bank_of_kim(&e);
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &laptop,
        body(K1, 0, 0, json!({"state": practice(K1, json!({}))})),
    )
    .await;
    let r = e
        .post("/api/attempt", &phone.cookie, attempt(&qid, K1))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let record = r.json()["recordId"].clone();
    assert_eq!(digests(&e, &laptop).await.0, json!(""));
    assert_eq!(
        list(&e, &laptop, Some(K1)).await,
        json!({"stamp": "", "sessions": [], "ended": {"key": K1, "how": "finished", "recordId": record}})
    );
    let tombstone = row(&e, kim, K1).expect("row");
    assert_eq!(
        (tombstone.1, tombstone.2.as_deref(), tombstone.3),
        (false, Some("finished"), None)
    );
    // Whatever the laptop still sends: told, nothing written
    for change in [
        json!({"patch": {"q": {"q1": {"a": ["A"]}}}}),
        json!({"state": practice(K1, json!({"q1": ["A"]}))}),
    ] {
        assert_eq!(
            save(&e, &laptop, body(K1, 1, 1, change)).await,
            json!({"ok": false, "ended": "finished", "recordId": record, "stamp": ""})
        );
    }
    // Giving it up afterwards does not undo that
    let r = e
        .post(
            "/api/study/saved/discard",
            &laptop.cookie,
            json!({"key": K1}),
        )
        .await;
    assert_eq!(r.json(), json!({"ok": true, "stamp": ""}));
    assert_eq!(ended(&e, kim, K1).as_deref(), Some("finished"));
    assert_eq!(row(&e, kim, K1), Some(tombstone));
    // The record is deleted: still finished, without a record to show
    let r = e
        .post("/api/records/delete", &phone.cookie, json!({"id": record}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(
        list(&e, &laptop, Some(K1)).await["ended"],
        json!({"key": K1, "how": "finished"})
    );
    assert_eq!(
        save(&e, &laptop, body(K1, 1, 1, json!({"patch": {}}))).await,
        json!({"ok": false, "ended": "finished", "stamp": ""})
    );
    // A session the server never saw is ended as well: a copy on a device that was offline is told
    let r = e
        .post("/api/attempt", &phone.cookie, attempt(&qid, K2))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(ended(&e, kim, K2).as_deref(), Some("finished"));
    // Finished also wins over given up
    e.store.saved_discard(kim, K3, e.now()).expect("discard");
    let r = e
        .post("/api/attempt", &phone.cookie, attempt(&qid, K3))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(ended(&e, kim, K3).as_deref(), Some("finished"));
}

/// The clock of the phone is ahead, so the laptop holds another start time of the same session. Both finish it: one record.
#[tokio::test]
async fn devices_whose_clocks_differ_save_one_record() {
    let e = Env::new();
    let kim = e.user("kim");
    let qid = bank_of_kim(&e);
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &phone,
        body(K1, 0, 0, json!({"state": practice(K1, json!({}))})),
    )
    .await;
    let mut early = attempt(&qid, K1);
    early["startedAt"] = json!(START - 190);
    let first = e
        .post("/api/attempt", &laptop.cookie, early.clone())
        .await
        .json();
    let record = first["recordId"].as_i64().expect("recordId");
    assert_eq!(first.get("duplicate"), None);
    // The phone was offline; its result comes last. A repeat of the laptop's is no second record either
    for again in [attempt(&qid, K1), early] {
        let r = e
            .post("/api/attempt", &phone.cookie, again.clone())
            .await
            .json();
        assert_eq!(
            (&r["recordId"], &r["duplicate"]),
            (&json!(record), &json!(true)),
            "{again}"
        );
    }
    let counts: (i64, i64, i64) = e
        .raw()
        .query_row(
            "SELECT (SELECT COUNT(*) FROM attempts WHERE user_id=?1), (SELECT attempts FROM user_stats WHERE user_id=?1), \
             (SELECT started_at FROM attempts WHERE id=?2)",
            params![kim, record],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("counts");
    assert_eq!(
        counts,
        (1, 1, START),
        "one record, the answer counted once, the start of the shared session"
    );
    // A session no device ever shared keeps the time of its request, also when a row for it was made before (given up, v3.7)
    e.store.saved_discard(kim, K2, e.now()).expect("discard");
    let mut marker = body(K3, 0, 1, json!({"startedAt": START + 7}));
    marker.as_object_mut().expect("object").remove("base");
    save(&e, &laptop, marker).await;
    for key in [K2, K3] {
        let r = e
            .post("/api/attempt", &laptop.cookie, attempt(&qid, key))
            .await;
        assert_eq!(r.status, 200, "{}", r.text());
        let started: i64 = e
            .raw()
            .query_row(
                "SELECT started_at FROM attempts WHERE session_key=?1",
                [key],
                |r| r.get(0),
            )
            .expect("record");
        assert_eq!(started, START, "{key}");
    }
}

/// The record is what counts: a row that was not closed (the write after the submit failed) is never shown.
#[tokio::test]
async fn a_row_left_open_beside_a_record_is_no_ghost() {
    let e = Env::new();
    let kim = e.user("kim");
    let qid = bank_of_kim(&e);
    let phone = browser(&e, "kim").await;
    let r = e
        .post("/api/attempt", &phone.cookie, attempt(&qid, K1))
        .await;
    let record = r.json()["recordId"].clone();
    e.exec(
        "UPDATE saved_sessions SET ended=NULL, ended_at=NULL, rev=2, device_id=?1, remind_at=?2, state=?3",
        params![
            phone.device,
            e.now(),
            practice(K1, json!({})).to_string()
        ],
    );
    let seen = list(&e, &phone, Some(K1)).await;
    assert_eq!(
        (&seen["stamp"], &seen["sessions"], &seen["ended"]["how"]),
        (&json!(""), &json!([]), &json!("finished"))
    );
    assert_eq!(digests(&e, &phone).await.0, json!(""));
    let r = save(&e, &phone, body(K1, 2, 0, json!({"patch": {}}))).await;
    assert_eq!((&r["ended"], &r["recordId"]), (&json!("finished"), &record));
    assert_eq!(
        ended(&e, kim, K1).as_deref(),
        Some("finished"),
        "closed now"
    );
}

#[tokio::test]
async fn a_discarded_session_is_gone_everywhere() {
    let e = Env::new();
    let (kim, lee) = (e.user("kim"), e.user("lee"));
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let other = browser(&e, "lee").await;
    for b in [&phone, &other] {
        save(
            &e,
            b,
            body(K1, 0, 0, json!({"state": practice(K1, json!({}))})),
        )
        .await;
    }
    let r = e
        .post(
            "/api/study/saved/discard",
            &laptop.cookie,
            json!({"key": K1}),
        )
        .await;
    assert_eq!(r.json(), json!({"ok": true, "stamp": ""}));
    assert_eq!(
        list(&e, &phone, Some(K1)).await,
        json!({"stamp": "", "sessions": [], "ended": {"key": K1, "how": "discarded"}})
    );
    assert_eq!(
        save(
            &e,
            &phone,
            body(K1, 1, 1, json!({"patch": {"q": {"q1": {"a": ["A"]}}}}))
        )
        .await,
        json!({"ok": false, "ended": "discarded", "stamp": ""})
    );
    // The same key of another user is another session
    assert!(row(&e, lee, K1).expect("row").1);
    assert_eq!(
        list(&e, &other, Some(K1)).await["sessions"][0]["rev"],
        json!(1)
    );
    // Without a row: one is made, so a copy that was offline is told
    e.post(
        "/api/study/saved/discard",
        &laptop.cookie,
        json!({"key": K2}),
    )
    .await;
    assert_eq!(ended(&e, kim, K2).as_deref(), Some("discarded"));
    assert_eq!(
        save(
            &e,
            &phone,
            body(K2, 0, 0, json!({"state": practice(K2, json!({}))}))
        )
        .await["ended"],
        json!("discarded")
    );
}

#[tokio::test]
async fn a_new_session_names_the_ones_it_replaces() {
    let e = Env::new();
    let (kim, lee) = (e.user("kim"), e.user("lee"));
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let other = browser(&e, "lee").await;
    for (b, key) in [(&phone, K1), (&laptop, K2), (&other, K1)] {
        save(
            &e,
            b,
            body(key, 0, 0, json!({"state": practice(key, json!({}))})),
        )
        .await;
    }
    assert_eq!(
        list(&e, &phone, None).await["sessions"]
            .as_array()
            .map(Vec::len),
        Some(2),
        "two browsers with different old copies: both are kept"
    );
    let r = save(
        &e,
        &phone,
        body(
            K3,
            0,
            0,
            json!({"state": practice(K3, json!({})), "replaces": [K1, K2, K3, "44444444444444444444444444444444"]}),
        ),
    )
    .await;
    assert_eq!(r["ok"], json!(true));
    let seen = list(&e, &laptop, Some(K2)).await;
    assert_eq!(
        (&seen["stamp"], &seen["ended"]["how"]),
        (&r["stamp"], &json!("discarded"))
    );
    assert_eq!(seen["sessions"].as_array().map(Vec::len), Some(1));
    assert_eq!(
        seen["sessions"][0]["key"],
        json!(K3),
        "never the key itself"
    );
    assert_eq!(ended(&e, kim, K1).as_deref(), Some("discarded"));
    assert_eq!(
        ended(&e, kim, "44444444444444444444444444444444").as_deref(),
        Some("discarded")
    );
    assert_eq!(ended(&e, lee, K1), None, "only the user's own");
    // The new one was finished before its first report arrived: what it replaced is given up all the same
    save(
        &e,
        &laptop,
        body(
            "55555555555555555555555555555555",
            0,
            0,
            json!({"state": practice("55555555555555555555555555555555", json!({}))}),
        ),
    )
    .await;
    e.store.saved_done(kim, K3, e.now()).expect("done");
    let r = save(
        &e,
        &phone,
        body(
            K3,
            0,
            0,
            json!({"state": practice(K3, json!({})), "replaces": ["55555555555555555555555555555555"]}),
        ),
    )
    .await;
    assert_eq!(r, json!({"ok": false, "ended": "finished", "stamp": ""}));
}

#[tokio::test]
async fn a_sixth_session_gives_up_the_oldest() {
    let e = Env::new();
    let kim = e.user("kim");
    let phone = browser(&e, "kim").await;
    let key = |i: usize| format!("{i:032x}");
    for i in 1..=6 {
        e.advance(10);
        save(
            &e,
            &phone,
            body(
                &key(i),
                0,
                0,
                json!({"state": practice(&key(i), json!({}))}),
            ),
        )
        .await;
        // The first one is used again, so the second is the oldest
        if i == 5 {
            e.advance(10);
            save(&e, &phone, body(&key(1), 1, 0, json!({"patch": {}}))).await;
        }
    }
    let seen = list(&e, &phone, Some(&key(2))).await;
    let keys: Vec<&str> = seen["sessions"]
        .as_array()
        .expect("list")
        .iter()
        .map(|s| s["key"].as_str().expect("key"))
        .collect();
    assert_eq!(
        keys,
        [key(6), key(1), key(5), key(4), key(3)],
        "newest first"
    );
    assert_eq!(seen["ended"], json!({"key": key(2), "how": "discarded"}));
    assert_eq!(ended(&e, kim, &key(2)).as_deref(), Some("discarded"));
}

// ---------------------------------------------------------------- v3.7 pages and bad requests

#[tokio::test]
async fn a_v37_page_changes_only_the_counts_of_a_session_with_a_state() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    let state = practice(K1, json!({"q1": ["A"]}));
    save(&e, &phone, body(K1, 0, 1, json!({"state": state}))).await;
    let before = row(&e, kim, K1);
    let stamp = digests(&e, &phone).await.0;
    e.advance(300);
    let old = |key: &str, answered: i64, total: i64| json!({"key": key, "kind": "practice", "answered": answered, "total": total, "startedAt": START, "timeLeft": null});
    assert_eq!(save(&e, &laptop, old(K1, 9, 10)).await, json!({"ok": true}));
    assert_eq!(row(&e, kim, K1), before);
    assert_eq!(stored(&e, kim, K1), state);
    assert_eq!(digests(&e, &phone).await.0, stamp);
    assert_eq!(
        list(&e, &phone, None).await["sessions"][0]["answered"],
        json!(3),
        "never above the total"
    );
    // A kind that is not the one of the session does not break the row
    let mut odd = old(K1, 2, 3);
    odd["kind"] = json!("exam");
    odd["timeLeft"] = json!(100);
    assert_eq!(save(&e, &laptop, odd).await, json!({"ok": true}));
    assert_eq!(
        list(&e, &phone, None).await["sessions"][0]["timeLeft"],
        Value::Null
    );
    // Its own new session is a marker as before and replaces only its older marker, never a session with a state
    assert_eq!(save(&e, &phone, old(K2, 1, 5)).await, json!({"ok": true}));
    assert_eq!(save(&e, &phone, old(K3, 1, 5)).await, json!({"ok": true}));
    assert_eq!(row(&e, kim, K2), None);
    assert!(row(&e, kim, K3).is_some_and(|r| !r.1 && r.3.is_some()));
    assert!(row(&e, kim, K1).is_some_and(|r| r.1));
    // A late report of a session that has ended does not bring it back
    e.store.saved_discard(kim, K1, e.now()).expect("discard");
    assert_eq!(save(&e, &phone, old(K1, 1, 3)).await, json!({"ok": true}));
    assert_eq!(ended(&e, kim, K1).as_deref(), Some("discarded"));
    assert_eq!(row(&e, kim, K1).expect("row").3, None);
}

#[tokio::test]
async fn bad_requests_are_refused_and_store_nothing() {
    let e = Env::new();
    let kim = e.user("kim");
    let phone = browser(&e, "kim").await;
    let good = || body(K1, 0, 1, json!({"state": practice(K1, json!({}))}));
    let mut cases: Vec<(&str, Value)> = Vec::new();
    let mut with = |label: &'static str, f: &dyn Fn(&mut Value)| {
        let mut b = good();
        f(&mut b);
        cases.push((label, b));
    };
    with("base null", &|b| b["base"] = json!(null));
    with("base negative", &|b| b["base"] = json!(-1));
    with("base a float", &|b| b["base"] = json!(1.5));
    with("base too big", &|b| b["base"] = json!(1_i64 << 51));
    with("both", &|b| b["patch"] = json!({}));
    with("neither", &|b| {
        b.as_object_mut().expect("object").remove("state");
    });
    with("state null", &|b| b["state"] = json!(null));
    with("state a list", &|b| b["state"] = json!([]));
    with("no ids", &|b| b["state"]["ids"] = json!([]));
    with("a number as id", &|b| b["state"]["ids"] = json!([1]));
    with("a long id", &|b| {
        b["state"]["ids"] = json!(["x".repeat(65)])
    });
    with("too many ids", &|b| {
        b["state"]["ids"] = json!(vec!["q"; 20_001])
    });
    with("answers a list", &|b| b["state"]["answers"] = json!([]));
    with("strikes a string", &|b| b["state"]["strikes"] = json!("x"));
    with("another key", &|b| b["state"]["key"] = json!(K2));
    with("another kind", &|b| b["state"]["kind"] = json!("exam"));
    with("replaces a string", &|b| b["replaces"] = json!(K2));
    with("replaces a bad key", &|b| b["replaces"] = json!(["K2"]));
    with("replaces too many", &|b| {
        b["replaces"] = json!(vec![K2; 21])
    });
    with("a bad patch", &|b| {
        b.as_object_mut().expect("object").remove("state");
        b["patch"] = json!({"q": {"q1": {"a": "A"}}});
    });
    with("the checks of v3.7", &|b| b["answered"] = json!(4));
    for (label, req) in cases {
        let r = e.post(PATH, &phone.cookie, req).await;
        assert_eq!(r.status, 400, "{label}: {}", r.text());
    }
    assert_eq!(e.int("SELECT COUNT(*) FROM saved_sessions"), 0);
    for query in ["have=", "have=abc", &format!("have={K1}&have={K1}")] {
        let r = e.get(&format!("{PATH}?{query}"), &phone.cookie).await;
        assert_eq!(r.status, 400, "{query}");
    }
    assert_eq!(save(&e, &phone, good()).await["rev"], json!(1));
    assert!(row(&e, kim, K1).is_some());

    // Without a session
    for (method, b) in [("GET", None), ("POST", Some(good().to_string()))] {
        let r = e.call(method, PATH, None, b).await;
        assert_eq!(r.status, 401, "{method}: {}", r.text());
    }
    // Only a poll: it keeps no session alive
    assert!(!find_route("GET", PATH).expect("route").activity);
    assert!(find_route("POST", PATH).expect("route").activity);
}

#[tokio::test]
async fn a_state_has_a_largest_size() {
    let e = Env::new();
    let kim = e.user("kim");
    let phone = browser(&e, "kim").await;
    // 67 bytes per question id
    let of = |n: usize| {
        let mut s = practice(K1, json!({}));
        s["ids"] = json!((0..n).map(|i| format!("{i:064}")).collect::<Vec<_>>());
        s
    };
    let r = e
        .post(
            PATH,
            &phone.cookie,
            body(K1, 0, 0, json!({"state": of(13_500)})),
        )
        .await;
    assert_eq!(r.status, 400, "more than 900 KB");
    assert_eq!(row(&e, kim, K1), None);
    let big = of(13_300);
    assert_eq!(
        save(&e, &phone, body(K1, 0, 0, json!({"state": big}))).await["rev"],
        json!(1)
    );
    // Answers that would make it larger than that are refused as well, and nothing changes
    let q: serde_json::Map<String, Value> = (0..1_000)
        .map(|i| (format!("{i:064}"), json!({"a": ["A"]})))
        .collect();
    let r = e
        .post(
            PATH,
            &phone.cookie,
            body(K1, 1, 3, json!({"patch": {"q": q}})),
        )
        .await;
    assert_eq!(r.status, 400, "{}", r.text());
    assert_eq!(stored(&e, kim, K1), big);
    assert_eq!(list(&e, &phone, None).await["sessions"][0]["state"], big);
}

// ---------------------------------------------------------------- devices, accounts, digests

#[tokio::test]
async fn the_session_outlives_the_sign_out_and_the_device() {
    let e = Env::new();
    let kim = e.user("kim");
    let (phone, laptop) = (browser(&e, "kim").await, browser(&e, "kim").await);
    save(
        &e,
        &phone,
        body(
            K1,
            0,
            1,
            json!({"state": practice(K1, json!({"q1": ["A"]}))}),
        ),
    )
    .await;
    let r = e.post("/api/auth/logout", &phone.cookie, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(
        list(&e, &laptop, None).await["sessions"][0]["answered"],
        json!(1)
    );
    // The browser is forgotten after a while: the session stays, its reminder does not
    e.exec(
        "UPDATE devices SET active_at=?1 WHERE id=?2",
        params![e.now() - 40 * DAY, phone.device],
    );
    assert_eq!(e.store.devices_housekeeping(e.now()).expect("clean up"), 1);
    assert_eq!(row(&e, kim, K1), Some((1, true, None, None, 0, None)));
    let s = list(&e, &laptop, None).await["sessions"][0].clone();
    assert_eq!(
        (&s["ua"], &s["app"], &s["here"], &s["rev"]),
        (&Value::Null, &json!(false), &json!(false), &json!(1))
    );
    // And the laptop goes on with it
    assert_eq!(
        save(&e, &laptop, body(K1, 1, 1, json!({"patch": {}}))).await["rev"],
        json!(2)
    );
}

#[tokio::test]
async fn deleting_the_user_deletes_the_sessions() {
    let e = Env::new();
    let (kim, lee) = (e.user("kim"), e.user("lee"));
    let (phone, other) = (browser(&e, "kim").await, browser(&e, "lee").await);
    for b in [&phone, &other] {
        save(
            &e,
            b,
            body(
                K1,
                0,
                0,
                json!({"state": practice(K1, json!({})), "replaces": [K2]}),
            ),
        )
        .await;
    }
    let admin = e.login("admin").await;
    let r = e
        .post("/api/users/delete", &admin, json!({"id": kim}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(e.int("SELECT COUNT(*) FROM saved_sessions"), 2);
    assert!(row(&e, lee, K1).is_some());
}

#[tokio::test]
async fn the_digests_change_with_what_they_stand_for() {
    let e = Env::new();
    let qid = bank_of_kim(&e);
    let (phone, laptop, other) = (
        browser(&e, "kim").await,
        browser(&e, "kim").await,
        browser(&e, "lee").await,
    );
    let first = digests(&e, &phone).await;
    assert_eq!(digests(&e, &laptop).await, first);
    for digest in [&first.1, &first.2] {
        assert_eq!(digest.as_str().map(str::len), Some(32), "{first:?}");
    }
    // A record: only "study"
    let r = e
        .post("/api/attempt", &laptop.cookie, attempt(&qid, K1))
        .await;
    let record = r.json()["recordId"].clone();
    let second = digests(&e, &phone).await;
    assert_ne!(second.1, first.1);
    assert_eq!((&second.0, &second.2), (&first.0, &first.2));
    // The same submit again writes nothing
    e.post("/api/attempt", &laptop.cookie, attempt(&qid, K1))
        .await;
    assert_eq!(digests(&e, &phone).await, second);
    // A setting: only "prefs", and back to the old value is the old digest or another one, never the changed one
    let r = e
        .post("/api/settings", &laptop.cookie, json!({"theme": "dark"}))
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let third = digests(&e, &phone).await;
    assert_ne!(third.2, second.2);
    assert_eq!(third.1, second.1);
    e.post("/api/settings", &laptop.cookie, json!({"theme": "light"}))
        .await;
    assert_ne!(digests(&e, &phone).await.2, third.2);
    // The records are deleted, then the statistics
    e.post("/api/records/delete", &laptop.cookie, json!({"id": record}))
        .await;
    let fourth = digests(&e, &phone).await;
    assert_ne!(fourth.1, third.1);
    assert_ne!(fourth.1, first.1, "the statistics are still there");
    e.post("/api/reset", &laptop.cookie, json!({})).await;
    assert_eq!(digests(&e, &phone).await.1, first.1);
    // Nothing of that concerns the other user, and nobody signed in has no digests
    assert_eq!(digests(&e, &other).await.1, first.1);
    let out = e.call("GET", "/api/auth/state", None, None).await.json();
    assert!(
        ["saved", "study", "prefs"]
            .iter()
            .all(|k| out.get(k).is_none()),
        "{out}"
    );
}

// ---------------------------------------------------------------- reminders and housekeeping

#[tokio::test]
async fn an_ended_session_is_never_reminded_of() {
    let t0 = ts(2026, 6, 10, 12, 0);
    let e = Env::at(t0);
    let kim = e.user("kim");
    let (d1, d2) = (e.device(kim, Some("UTC")), e.device(kim, Some("UTC")));
    let (s1, _) = e.sub(d1);
    let (s2, _) = e.sub(d2);
    let report = |key: &str| xexam_backend::database::store::SavedReport {
        key: key.to_string(),
        kind: "practice".to_string(),
        answered: 1,
        total: 3,
        started_at: START,
        time_left: None,
    };
    for key in [K1, K2] {
        e.exec(
            "INSERT INTO saved_sessions(user_id, session_key, device_id, kind, answered, total, started_at, saved_at, remind_at, rev, state) \
             VALUES(?1, ?2, ?3, 'practice', 1, 3, 1, ?4, ?5, 1, ?6)",
            params![
                kim,
                key,
                d1,
                t0,
                t0 + 3 * HOUR,
                practice(key, json!({})).to_string()
            ],
        );
    }
    e.store.saved_discard(kim, K1, t0).expect("discard");
    // An older version could set the reminder of an ended session again
    e.exec("UPDATE saved_sessions SET remind_at=?1", [t0 + 3 * HOUR]);
    let due = t0 + 3 * HOUR;
    e.set_now(due);
    assert_eq!(e.store.push_remind_tick(due).expect("tick"), 1);
    let queued = e.outbox_of(s1);
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].payload["key"], json!(K2));
    if !crypto_ready() {
        return skipped("the push package (the lease)");
    }
    // Finished elsewhere before the message went out: it is not sent any more
    e.store.saved_done(kim, K2, due).expect("done");
    assert!(e.lease_at(due).is_empty());
    assert_eq!(e.outbox_of(s1)[0].state, "expired");
    // Continued on another device: the reminder goes with it
    assert!(e
        .store
        .saved_report(kim, d1, &report(K3), due)
        .expect("report"));
    e.exec(
        "UPDATE saved_sessions SET state=?1, rev=1 WHERE session_key=?2",
        params![practice(K3, json!({})).to_string(), K3],
    );
    let late = due + 3 * HOUR;
    e.store.push_remind_tick(late).expect("tick");
    e.exec(
        "UPDATE saved_sessions SET device_id=?1 WHERE session_key=?2",
        params![d2, K3],
    );
    assert!(e.lease_at(late).is_empty(), "not on the old device");
    assert!(e.outbox_of(s2).is_empty());
}

#[test]
fn housekeeping_closes_and_forgets() {
    let now = ts(2026, 6, 10, 12, 0);
    let e = Env::at(now);
    let kim = e.user("kim");
    let key = |i: usize| format!("{i:032x}");
    let state = practice(K1, json!({})).to_string();
    // (key, saved_at, ended_at): unfinished 91 and 89 days old, ended 61 and 59 days ago (the first two saved long before)
    for (i, saved, end) in [
        (1, now - 91 * DAY, None),
        (2, now - 89 * DAY, None),
        (3, now - 200 * DAY, Some(now - 61 * DAY)),
        (4, now - 200 * DAY, Some(now - 59 * DAY)),
        (5, now - DAY, None),
    ] {
        e.exec(
            "INSERT INTO saved_sessions(user_id, session_key, kind, answered, total, started_at, saved_at, remind_at, rev, state, ended, ended_at) \
             VALUES(?1, ?2, 'practice', 0, 3, 1, ?3, ?4, 2, ?5, ?6, ?7)",
            params![
                kim,
                key(i),
                saved,
                end.is_none().then_some(now + DAY),
                end.is_none().then_some(&state),
                end.map(|_| "discarded"),
                end
            ],
        );
    }
    // The last one was submitted, but its row stayed open
    e.exec(
        "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, user_id, kind, session_key) \
         VALUES('2026-06-10 12:30', '[]', 'all', 3, 3, 100, 60, ?1, 'practice', ?2)",
        params![kim, key(5)],
    );
    let h = e.store.push_housekeeping(now).expect("housekeeping");
    assert_eq!((h.saved, h.closed), (2, 1));
    assert!(row(&e, kim, &key(1)).is_none() && row(&e, kim, &key(3)).is_none());
    assert!(row(&e, kim, &key(2)).is_some_and(|r| r.1));
    assert_eq!(ended(&e, kim, &key(4)).as_deref(), Some("discarded"));
    assert_eq!(
        row(&e, kim, &key(5)),
        Some((2, false, Some("finished".to_string()), None, 0, None))
    );
    assert_eq!(
        e.store
            .push_housekeeping(now)
            .map(|h| (h.saved, h.closed))
            .expect("again"),
        (0, 0)
    );
    // Tombstones cannot pile up without a limit
    {
        let mut c = e.raw();
        let tx = c.transaction().expect("tx");
        for i in 0..1_200 {
            tx.execute(
                "INSERT INTO saved_sessions(user_id, session_key, kind, answered, total, started_at, saved_at, ended, ended_at) \
                 VALUES(?1, ?2, 'practice', 0, 1, 1, 1, 'discarded', ?3)",
                params![kim, key(1_000 + i), now - 5_000 + i64::try_from(i).expect("i")],
            )
            .expect("row");
        }
        tx.commit().expect("commit");
    }
    e.store.saved_discard(kim, K1, now).expect("discard");
    assert_eq!(
        e.int("SELECT COUNT(*) FROM saved_sessions WHERE ended IS NOT NULL"),
        1_000
    );
    assert_eq!(ended(&e, kim, K1).as_deref(), Some("discarded"));
    assert!(row(&e, kim, &key(2)).is_some(), "unfinished ones stay");
}
