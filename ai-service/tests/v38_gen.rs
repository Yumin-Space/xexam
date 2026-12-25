//! v3.8 AI generation: a model that delivers nothing ends the job without a call ceiling, an early stop keeps half of the
//! questions, a refused question is written from another source, declining an import that was confirmed elsewhere, and
//! the rows that lost their runner. Every text is made up.
mod common;

use common::genkit::*;
use common::*;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use xexam_ai_service::extract::testgen::{self, DocxSpec};
use xexam_ai_service::gen::runner;

const DAILY: &str = r#"{"error":{"code":429,"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]},{"retryDelay":"20s"}]}}"#;

struct E {
    t: TestApp,
    user: Who,
}

async fn env() -> E {
    let t = start().await;
    let admin = t.user("root", true, true);
    t.configure_openai(&admin, "demo-chat-small").await;
    let user = t.user("alexandra_k", false, true);
    t.backend.st().gen = kitchen(2, 20);
    t.stub.st().script = Some(good_model());
    let k = &t.app.0.knobs;
    k.backoff_scale.store(0, SeqCst);
    k.pace_scale.store(1, SeqCst);
    k.place_poll_ms.store(20, SeqCst);
    k.save_wait_ms.store(20, SeqCst);
    *k.exe_override.lock().unwrap() = Some(env!("CARGO_BIN_EXE_xexam-ai-service").into());
    t.relax_caps();
    E { t, user }
}

async fn start_job(e: &E) -> (u16, Value) {
    e.t.post(
        "/api/ai/gen/start",
        &e.user,
        json!({"source": "bank", "bankId": 3}),
    )
    .await
}

async fn wait_state(e: &E, id: i64, states: &[&str]) -> Value {
    for _ in 0..800 {
        let (s, v) = e.t.get(&format!("/api/ai/gen/job?id={id}"), &e.user).await;
        assert_eq!(s, 200, "{v}");
        if states.contains(&v["job"]["state"].as_str().unwrap_or("")) {
            return v["job"].clone();
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("the job never reached {states:?}");
}

async fn run_gen(e: &E) -> Value {
    let (s, v) = start_job(e).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    wait_state(e, id, &["done", "failed", "cancelled"]).await
}

/// The slot objects of a writing call (`None` for any other call).
fn slots_of_write(user: &str) -> Option<Vec<Value>> {
    let task = user.rsplit_once("<<<END SOURCE")?.1;
    let list = task.split_once("TASK WRITE\nSLOTS\n")?.1.lines().next()?;
    serde_json::from_str(list).ok()
}

fn first_slot(slots: &[Value]) -> u64 {
    slots.first().and_then(|s| s["slot"].as_u64()).unwrap_or(0)
}

/// The good model, but `f` may answer a writing call (its slots) instead.
fn writing(f: impl Fn(&[Value], &str) -> Option<Reply> + Send + Sync + 'static) -> Script {
    let good = good_model();
    Arc::new(move |system: &str, user: &str| {
        slots_of_write(user)
            .and_then(|slots| f(&slots, user))
            .unwrap_or_else(|| good(system, user))
    })
}

fn count(t: &TestApp, sql: &str) -> i64 {
    t.db().query_row(sql, [], |r| r.get(0)).expect(sql)
}

// —— a model that delivers nothing ———————————————————————————————————————————————————————————————————————————————————

#[tokio::test]
async fn an_empty_question_list_ends_an_unlimited_job_soon() {
    let e = env().await;
    e.t.stub.st().script = Some(writing(|_, _| {
        Some(Reply::Text("{\"questions\":[]}".into()))
    }));
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["error"]),
        (&json!("failed"), &json!("ai.gen.quality")),
        "{end}"
    );
    assert!(end["calls"].as_i64().unwrap_or(0) <= 30, "{end}");
}

#[tokio::test]
async fn questions_numbered_from_one_in_every_answer_fill_the_bank() {
    let e = env().await;
    e.t.stub.st().script = Some(writing(|slots, user| {
        let mut v: Value = serde_json::from_str(&generation_answer(user)).ok()?;
        for (k, q) in v["questions"].as_array_mut()?.iter_mut().enumerate() {
            q["slot"] = json!(k + 1);
        }
        assert!(!slots.is_empty());
        Some(Reply::Text(v.to_string()))
    }));
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["made"], &end["stop"]),
        (&json!("done"), &json!(20), &Value::Null),
        "{end}"
    );
    assert_eq!(end["calls"], 5, "the plan and four writing calls");
}

// —— an early stop ———————————————————————————————————————————————————————————————————————————————————————————————————

/// The daily quota ends while the writing call that starts with one of `at` is asked.
fn quota_at(at: &'static [u64]) -> Script {
    writing(move |slots, _| {
        at.contains(&first_slot(slots))
            .then(|| Reply::Status(429, DAILY.into()))
    })
}

#[tokio::test]
async fn a_daily_quota_after_half_of_the_questions_saves_them_and_says_why() {
    let e = env().await;
    // one of the four calls that run together is refused; the others were sent before it and count
    e.t.stub.st().script = Some(quota_at(&[16]));
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["made"], &end["goal"], &end["stop"]),
        (
            &json!("done"),
            &json!(15),
            &json!(20),
            &json!("ai.gen.providerDaily")
        ),
        "{end}"
    );
    assert_eq!(
        (&end["error"], &end["charged"]),
        (&Value::Null, &json!(true))
    );
    let created = e.t.backend.st().gen.created.clone();
    assert_eq!(created.len(), 1);
    assert_eq!(created[0]["questions"].as_array().map(Vec::len), Some(15));
    // the plan and all four writing calls are in the usage figures
    assert_eq!(count(&e.t, "SELECT COUNT(*) FROM gen_calls"), 5);
    // the card of the finished job carries the code too
    let (_, v) = e.t.get("/api/ai/status", &e.user).await;
    assert_eq!(v["gen"]["unseen"][0]["stop"], "ai.gen.providerDaily", "{v}");
}

#[tokio::test]
async fn less_than_half_or_a_withdrawn_right_still_fails_uncharged() {
    let e = env().await;
    e.t.stub.st().script = Some(quota_at(&[1, 6, 11]));
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["error"], &end["charged"], &end["stop"]),
        (
            &json!("failed"),
            &json!("ai.gen.providerDaily"),
            &json!(false),
            &Value::Null
        ),
        "{end}"
    );
    assert!(e.t.backend.st().gen.created.is_empty());
    // 15 questions are ready, then the user loses the feature: nothing is saved
    let user = e.user.clone();
    let backend = e.t.backend.state.clone();
    e.t.stub.st().script = Some(writing(move |slots, _| {
        (first_slot(slots) == 16).then(|| {
            if let Some(u) = backend.lock().unwrap().users.get_mut(&user.id) {
                u.disabled = true;
            }
            Reply::Text("{\"questions\":[]}".into())
        })
    }));
    let (s, v) = start_job(&e).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    let t = &e.t;
    eventually(|| {
        count(
            t,
            &format!("SELECT COUNT(*) FROM tasks WHERE id = {id} AND state = 'failed'"),
        ) == 1
    })
    .await;
    assert_eq!(
        count(t, &format!("SELECT COUNT(*) FROM tasks WHERE id = {id} AND error_code = 'ai.gen.forbidden' AND charged = 0")),
        1
    );
    assert!(t.backend.st().gen.created.is_empty());
}

#[tokio::test]
async fn a_provider_that_goes_down_after_half_of_the_questions_leaves_a_partial_bank() {
    let e = env().await;
    e.t.stub.st().script = Some(writing(|slots, _| {
        (first_slot(slots) >= 16).then(|| Reply::Status(401, "{\"error\":\"key\"}".into()))
    }));
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["made"], &end["stop"]),
        (&json!("done"), &json!(15), &json!("ai.up.auth")),
        "{end}"
    );
}

#[tokio::test]
async fn a_plan_call_that_ends_the_job_leaves_a_row_for_every_other_plan_call() {
    let e = env().await;
    // the source is cut into chunks, whose plan calls run together; one of them ends the job
    e.t.db()
        .execute("UPDATE models SET context = 22000", [])
        .expect("context");
    // no pacing and slow answers: every chunk call is on its way before the first refusal arrives
    e.t.app.0.knobs.pace_scale.store(0, SeqCst);
    e.t.stub.st().head_delay_ms = 600;
    let good = good_model();
    e.t.stub.st().script = Some(Arc::new(move |system: &str, user: &str| {
        let plan = user.contains("TASK PLAN") && user.contains("\nQ1 {");
        if plan {
            return Reply::Status(429, DAILY.into());
        }
        good(system, user)
    }));
    let end = run_gen(&e).await;
    assert_eq!(end["error"], "ai.gen.providerDaily", "{end}");
    let id = end["id"].as_i64().expect("id");
    let (_, v) =
        e.t.get(&format!("/api/ai/gen/job?id={id}&after=0"), &e.user)
            .await;
    let chunks = v["job"]["chunks"].as_i64().expect("chunks");
    assert!(chunks >= 2, "{v}");
    assert_eq!(
        count(
            &e.t,
            "SELECT COUNT(*) FROM gen_calls WHERE purpose = 'plan'"
        ),
        chunks + 1,
        "the global plan and one row per chunk"
    );
}

#[tokio::test]
async fn a_call_ceiling_that_cannot_give_half_of_the_questions_is_refused_at_the_start() {
    let e = env().await;
    let limits = |calls: i64| json!({"genUnlimited": 0, "genMaxCalls": calls, "genBankSingle": 100, "genBankMulti": 0});
    let admin = e.t.user("root2", true, true);
    let (s, v) = e.t.post("/api/ai/admin/limits", &admin, limits(8)).await;
    assert_eq!(s, 200, "{v}");
    let (s, v) = start_job(&e).await;
    assert_eq!(
        (s, &v["code"], &v["need"], &v["limit"]),
        (409, &json!("ai.gen.callCap"), &json!(20), &json!(8)),
        "{v}"
    );
    assert_eq!(count(&e.t, "SELECT COUNT(*) FROM tasks"), 0, "no unit used");
    // fifteen calls are not enough for all, but for a useful bank
    let (s, v) = e.t.post("/api/ai/admin/limits", &admin, limits(15)).await;
    assert_eq!(s, 200, "{v}");
    let end = run_gen(&e).await;
    assert_eq!(
        (&end["state"], &end["made"], &end["goal"], &end["stop"]),
        (&json!("done"), &json!(75), &json!(100), &Value::Null),
        "{end}"
    );
}

// —— a refused question ——————————————————————————————————————————————————————————————————————————————————————————————

#[tokio::test]
async fn a_repeated_question_is_asked_again_without_its_old_assignment() {
    let e = env().await;
    // slot 3 repeats slot 2 the first time; `asked` keeps its slot object of every request
    let asked: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = asked.clone();
    e.t.stub.st().script = Some(writing(move |slots, user| {
        let mine = slots.iter().find(|s| s["slot"] == 3)?;
        let mut log = log.lock().unwrap();
        log.push(mine.clone());
        if log.len() > 1 {
            return None;
        }
        let mut v: Value = serde_json::from_str(&generation_answer(user)).ok()?;
        let stem = v["questions"][1]["stem"].clone();
        v["questions"][2]["stem"] = stem;
        Some(Reply::Text(v.to_string()))
    }));
    let end = run_gen(&e).await;
    assert_eq!((&end["state"], &end["made"]), (&json!("done"), &json!(20)));
    let asked = asked.lock().unwrap();
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert!(asked[0].get("angle").is_some() && asked[0].get("topic").is_some());
    assert!(asked[1].get("angle").is_none() && asked[1].get("topic").is_none());
    assert_eq!(asked[1]["refs"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn the_pictures_of_a_source_question_reach_the_model_as_a_note() {
    let e = env().await;
    {
        let mut st = e.t.backend.st();
        let id = st.gen.items[0]["id"].as_str().expect("id").to_string();
        let seed = st.gen.seeds.get_mut(&id).expect("seed");
        seed["pictures"] = json!({"n": 2, "alt": "a ladle"});
    }
    let end = run_gen(&e).await;
    assert_eq!(end["state"], "done", "{end}");
    let sent = e.t.stub.requests();
    let with: Vec<String> = sent.iter().map(|r| r.body.to_string()).collect();
    let note = r#"\"pictures\":{\"n\":2,\"alt\":\"a ladle\"}"#;
    assert!(
        with.iter()
            .filter(|b| b.contains("TASK WRITE\\nSLOTS"))
            .count()
            >= 4
    );
    for b in with.iter().filter(|b| b.contains("TASK WRITE\\nSLOTS")) {
        assert_eq!(b.matches(note).count(), 1);
    }
}

/// `(status, tokens_in, tokens_out)` of the last model call of a job.
fn last_call(t: &TestApp) -> (String, Option<i64>, Option<i64>) {
    t.db()
        .query_row(
            "SELECT status, tokens_in, tokens_out FROM gen_calls ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("call")
}

#[tokio::test]
async fn a_stopped_job_call_counts_its_input_and_a_refused_one_nothing() {
    let e = env().await;
    // refused before the model read anything
    e.t.stub.st().script = Some(Arc::new(|_: &str, _: &str| {
        Reply::Status(401, "{\"error\":\"key\"}".into())
    }));
    let end = run_gen(&e).await;
    assert_eq!(end["state"], "failed", "{end}");
    assert_eq!(last_call(&e.t), ("error".to_string(), None, None));
    // stopped while the provider works on it: the input was sent and is estimated
    let e = env().await;
    e.t.stub.st().head_delay_ms = 20_000;
    let (s, v) = start_job(&e).await;
    assert_eq!(s, 202, "{v}");
    eventually(|| {
        let sent = e.t.stub.requests();
        sent.iter().any(|r| r.body.to_string().contains("TASK "))
    })
    .await;
    let (s, v) = cancel(&e, json!({"id": v["job"]["id"]})).await;
    assert_eq!(s, 200, "{v}");
    eventually(|| count(&e.t, "SELECT COUNT(*) FROM gen_calls") == 1).await;
    let (status, sent, got) = last_call(&e.t);
    assert_eq!((status.as_str(), got), ("stopped", None));
    // the system prompt and the twenty source questions
    assert!(sent.is_some_and(|n| n > 2_000), "{sent:?}");
}

// —— declining an import —————————————————————————————————————————————————————————————————————————————————————————————

async fn waiting_import(e: &E) -> i64 {
    let lines = questions_lines(6);
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    let bytes = testgen::docx(&DocxSpec::paragraphs(&refs));
    let (s, v) = e.t.upload(&e.user, "workbook.docx", bytes).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    let t = &e.t;
    eventually(|| {
        count(
            t,
            &format!("SELECT COUNT(*) FROM tasks WHERE id = {id} AND phase = 'confirm'"),
        ) == 1
    })
    .await;
    id
}

async fn cancel(e: &E, body: Value) -> (u16, Value) {
    e.t.post("/api/ai/gen/cancel", &e.user, body).await
}

#[tokio::test]
async fn a_decline_ends_only_an_import_that_still_waits_for_its_confirm() {
    let e = env().await;
    let id = waiting_import(&e).await;
    let (s, _) = cancel(&e, json!({"id": id, "decline": "yes"})).await;
    assert_eq!(s, 400);
    // confirmed on another device: the late "do not import" changes nothing
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.user,
            json!({"id": id, "name": "Kitchen notes"}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    let (s, v) = cancel(&e, json!({"id": id, "decline": true})).await;
    assert_eq!(
        (s, &v["code"]),
        (409, &json!("ai.import.notWaiting")),
        "{v}"
    );
    assert_eq!(v["job"]["id"], json!(id));
    assert_eq!(
        wait_state(&e, id, &["done", "failed", "cancelled"]).await["state"],
        "done"
    );
    // over: still a 409, never a "too late to cancel"
    let (s, v) = cancel(&e, json!({"id": id, "decline": true})).await;
    assert_eq!(
        (s, &v["code"]),
        (409, &json!("ai.import.notWaiting")),
        "{v}"
    );
    // in time: cancelled, not charged
    let id = waiting_import(&e).await;
    let (s, v) = cancel(&e, json!({"id": id, "decline": true})).await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(
        (&v["job"]["state"], &v["job"]["charged"]),
        (&json!("cancelled"), &json!(false))
    );
    // a missing job is a 404 as before
    let (s, _) = cancel(&e, json!({"id": 999_999, "decline": true})).await;
    assert_eq!(s, 404);
}

// —— rows without a runner ———————————————————————————————————————————————————————————————————————————————————————————

/// An active job row nothing runs, as a failed last write or a panic leaves it.
fn lost_row(t: &TestApp, id: i64, user: (i64, &str), key: &str, phase: &str) {
    let c = t.db();
    c.execute(
        "INSERT OR IGNORE INTO users (id, stamp, username, first_seen_at, last_seen_at) VALUES (?1, ?2, 'u', 1, 1)",
        rusqlite::params![user.0, user.1],
    )
    .expect("user");
    c.execute(
        "INSERT INTO tasks (id, user_id, kind, state, payload, attempts, run_after, created_at, updated_at, job_key, goal, made, phase, charged, charged_at)
         VALUES (?1, ?2, 'bank_gen', 'running', '{\"source\":\"bank\"}', 2, 1, 1, 1, ?3, 20, 20, ?4, 1, 1)",
        rusqlite::params![id, user.0, key, phase],
    )
    .expect("task");
}

fn state_of(t: &TestApp, id: i64) -> (String, Option<String>, i64) {
    t.db()
        .query_row(
            "SELECT state, error_code, charged FROM tasks WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("row")
}

#[tokio::test]
async fn a_job_that_lost_its_runner_is_ended_and_its_user_can_start_again() {
    let e = env().await;
    lost_row(&e.t, 1, (e.user.id, &e.user.stamp), "aa", "writing");
    lost_row(&e.t, 2, (9001, "x"), "bb", "saving");
    lost_row(&e.t, 3, (9002, "x"), "cc", "saving");
    lost_row(&e.t, 4, (9003, "x"), "dd", "writing");
    let banks: HashMap<String, (i64, String)> =
        [("bb".to_string(), (77, "Saved bank".to_string()))].into();
    e.t.backend.st().gen.banks_by_job = banks;
    let app = &e.t.app;
    let (_cancel, reg) = app.0.jobs.register(app, 4, 9003);
    let (s, v) = start_job(&e).await;
    assert_eq!((s, &v["code"]), (409, &json!("ai.gen.busy")), "{v}");
    // first pass: the saving rows are looked up at once, another row may just not be registered yet
    let seen = runner::sweep_leftovers(app, &HashSet::new()).await;
    assert_eq!(seen, HashSet::from([1]));
    assert_eq!(state_of(&e.t, 1).0, "running");
    assert_eq!(state_of(&e.t, 2), ("done".into(), None, 1));
    let interrupted = (
        "failed".to_string(),
        Some("ai.gen.interrupted".to_string()),
        0,
    );
    assert_eq!(state_of(&e.t, 3), interrupted);
    let seen = runner::sweep_leftovers(app, &seen).await;
    assert!(seen.is_empty());
    assert_eq!(state_of(&e.t, 1), interrupted);
    // a job with a runner is never touched
    assert_eq!(state_of(&e.t, 4).0, "running");
    drop(reg);
    let end = run_gen(&e).await;
    assert_eq!(end["state"], "done", "{end}");
}

#[tokio::test]
async fn a_shutdown_leaves_the_rows_for_the_next_start() {
    let e = env().await;
    lost_row(&e.t, 1, (e.user.id, &e.user.stamp), "aa", "writing");
    lost_row(&e.t, 2, (9001, "x"), "bb", "saving");
    let seen = runner::sweep_leftovers(&e.t.app, &HashSet::new()).await;
    lost_row(&e.t, 3, (9002, "x"), "cc", "saving");
    e.t.app.0.begin_shutdown();
    runner::sweep_leftovers(&e.t.app, &seen).await;
    assert_eq!(state_of(&e.t, 1).0, "running");
    assert_eq!(state_of(&e.t, 3).0, "running");
}
