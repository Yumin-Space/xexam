//! v3.5 the end of a generation / import job: saving while the backend is away, the lookup after a restart (no answer is
//! not "no bank", the real question count) and a confirm at the last moment of its wait. Every text is made up.
mod common;

use common::genkit::*;
use common::*;
use serde_json::{json, Value};
use std::sync::atomic::Ordering::SeqCst;
use std::time::Duration;
use xexam_ai_service::extract::testgen::{self, DocxSpec};
use xexam_ai_service::gen::runner;

const CREATE: &str = "/internal/ai/gen/create";
const LOOKUP: &str = "/internal/ai/gen/lookup";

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
    k.place_poll_ms.store(20, SeqCst);
    k.save_wait_ms.store(20, SeqCst);
    k.import_context_tokens.store(1, SeqCst);
    *k.exe_override.lock().unwrap() = Some(env!("CARGO_BIN_EXE_xexam-ai-service").into());
    t.relax_caps();
    E { t, user }
}

async fn start_job(e: &E) -> i64 {
    let (s, v) =
        e.t.post(
            "/api/ai/gen/start",
            &e.user,
            json!({"source": "bank", "bankId": 3}),
        )
        .await;
    assert_eq!(s, 202, "{v}");
    v["job"]["id"].as_i64().expect("id")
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

/// A six-line file import that waits for its confirm.
async fn waiting_import(e: &E) -> i64 {
    let mut lines = vec!["KIND:QUESTIONS notes".to_string()];
    for i in 1..=4 {
        lines.push(format!(
            "Q{i}. Which kitchen device {} keeps a stock pot at a steady simmer?",
            en_text(300 + i, 3)
        ));
        for (k, l) in ["A", "B", "C", "D"].iter().enumerate() {
            lines.push(format!(
                "{l}. {} {}",
                pw(500 + i * 10 + k),
                pw(600 + i * 10 + k)
            ));
        }
        lines.push("Answer: B".to_string());
    }
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    let bytes = testgen::docx(&DocxSpec::paragraphs(&refs));
    let (s, v) = e.t.upload(&e.user, "course.docx", bytes).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    let t = &e.t;
    eventually(|| row(t, id).phase.as_deref() == Some("confirm")).await;
    id
}

async fn confirm(e: &E, id: i64) -> (u16, Value) {
    e.t.post(
        "/api/ai/import/confirm",
        &e.user,
        json!({"id": id, "name": "Typed name"}),
    )
    .await
}

#[derive(Debug)]
struct Row {
    state: String,
    phase: Option<String>,
    error: Option<String>,
    charged: i64,
    made: i64,
    result: Value,
}

fn row(t: &TestApp, id: i64) -> Row {
    t.db()
        .query_row(
            "SELECT state, phase, error_code, charged, made, result FROM tasks WHERE id = ?1",
            [id],
            |r| {
                Ok(Row {
                    state: r.get(0)?,
                    phase: r.get(1)?,
                    error: r.get(2)?,
                    charged: r.get(3)?,
                    made: r.get(4)?,
                    result: r
                        .get::<_, Option<String>>(5)?
                        .and_then(|s| serde_json::from_str(&s).ok())
                        .unwrap_or(Value::Null),
                })
            },
        )
        .expect("row")
}

fn is_saving(r: &Row) -> bool {
    r.state == "running" && r.phase.as_deref() == Some("saving")
}

/// A job row left in `saving` by an earlier process: goal 20, `made` valid questions.
fn saving_row(t: &TestApp, id: i64, user: i64, key: &str, made: i64) {
    let c = t.db();
    c.execute(
        "INSERT OR IGNORE INTO users (id, stamp, username, first_seen_at, last_seen_at) VALUES (?1, 'x', 'u', 1, 1)",
        [user],
    )
    .expect("user");
    let now = xexam_ai_service::util::unix_now();
    c.execute(
        "INSERT INTO tasks (id, user_id, kind, state, payload, attempts, run_after, created_at, updated_at, job_key, goal, made, phase, charged, charged_at)
         VALUES (?1, ?2, 'bank_gen', 'running', '{\"source\":\"bank\"}', 2, ?3, ?3, ?3, ?4, 20, ?5, 'saving', 1, ?3)",
        rusqlite::params![id, user, now, key, made],
    )
    .expect("task");
}

fn bank_of(e: &E, key: &str, id: i64) {
    e.t.backend
        .st()
        .gen
        .banks_by_job
        .insert(key.into(), (id, "Saved bank".into()));
}

// —— saving ——————————————————————————————————————————————————————————————————————————————————————————————————————————

#[tokio::test]
async fn a_save_goes_on_while_the_backend_is_away_and_makes_one_bank() {
    let e = env().await;
    // more failures than the three tries of before
    e.t.backend.st().gen.create_fails = 5;
    let id = start_job(&e).await;
    let end = wait_state(&e, id, &["done", "failed"]).await;
    assert_eq!(end["state"], "done", "{end}");
    assert_eq!(e.t.backend.st().gen.created.len(), 1);
    assert_eq!(e.t.backend_calls(CREATE), 6);
}

#[tokio::test]
async fn a_save_gives_up_when_its_time_is_over_and_a_refusal_ends_it_at_once() {
    let e = env().await;
    e.t.app.0.knobs.save_secs.store(1, SeqCst);
    e.t.backend.st().gen.create_down = true;
    let id = start_job(&e).await;
    let end = wait_state(&e, id, &["done", "failed"]).await;
    assert_eq!(end["error"], "ai.gen.save", "{end}");
    assert_eq!(end["charged"], false);
    assert!(e.t.backend_calls(CREATE) > 3);
    // a refusal is an answer: no second call
    let calls = e.t.backend_calls(CREATE);
    {
        let mut st = e.t.backend.st();
        st.gen.create_down = false;
        st.gen.create_refusal = Some("notAllowed".into());
    }
    let id = start_job(&e).await;
    let end = wait_state(&e, id, &["done", "failed"]).await;
    assert_eq!(end["error"], "ai.gen.forbidden", "{end}");
    assert_eq!(e.t.backend_calls(CREATE), calls + 1);
}

#[tokio::test]
async fn a_shutdown_during_the_save_leaves_the_row_and_the_next_start_finds_the_bank() {
    let mut e = env().await;
    // a long wait between two tries: the shutdown has to end it
    e.t.app.0.knobs.save_wait_ms.store(30_000, SeqCst);
    e.t.backend.st().gen.create_down = true;
    let id = start_job(&e).await;
    let t = &e.t;
    eventually(|| t.backend_calls(CREATE) == 1).await;
    assert!(is_saving(&row(t, id)));
    t.app.0.begin_shutdown();
    eventually(|| t.app.0.jobs.is_empty()).await;
    assert!(is_saving(&row(t, id)), "{:?}", row(t, id));
    // the first create call did reach the backend, only its answer was lost
    let key: String =
        e.t.db()
            .query_row("SELECT job_key FROM tasks WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .expect("key");
    bank_of(&e, &key, 77);
    e.t.restart(Opts::default()).await;
    runner::settle_saving(&e.t.app).await;
    let r = row(&e.t, id);
    assert_eq!((r.state.as_str(), r.charged), ("done", 1), "{r:?}");
    assert_eq!(r.result["bankId"], 77);
}

#[tokio::test]
async fn a_shutdown_during_the_save_of_an_import_leaves_the_row_too() {
    let e = env().await;
    e.t.app.0.knobs.save_wait_ms.store(30_000, SeqCst);
    e.t.backend.st().gen.create_down = true;
    let id = waiting_import(&e).await;
    let (s, v) = confirm(&e, id).await;
    assert_eq!(s, 200, "{v}");
    let t = &e.t;
    eventually(|| t.backend_calls(CREATE) == 1).await;
    t.app.0.begin_shutdown();
    eventually(|| t.app.0.jobs.is_empty()).await;
    assert!(is_saving(&row(t, id)), "{:?}", row(t, id));
}

// —— the lookup after a restart ——————————————————————————————————————————————————————————————————————————————————————

#[tokio::test]
async fn an_unanswered_lookup_leaves_the_rows_until_the_backend_answers() {
    let e = env().await;
    saving_row(&e.t, 1, e.user.id, "aa", 20);
    saving_row(&e.t, 2, 9001, "bb", 20); // one active job per user
    bank_of(&e, "aa", 77);
    e.t.backend.st().gen.lookup_down = true;
    let app = e.t.app.clone();
    let settle = tokio::spawn(async move { runner::settle_saving(&app).await });
    // both rows are asked for in every pass, and nothing is decided while the backend does not answer
    let t = &e.t;
    eventually(|| t.backend_calls(LOOKUP) >= 8).await;
    for id in [1, 2] {
        let r = row(t, id);
        assert!(is_saving(&r) && r.charged == 1, "{r:?}");
    }
    e.t.backend.st().gen.lookup_down = false;
    settle.await.expect("settled");
    let (a, b) = (row(t, 1), row(t, 2));
    assert_eq!((a.state.as_str(), a.charged), ("done", 1), "{a:?}");
    assert_eq!(a.result["bankId"], 77);
    // a real "no such bank"
    assert_eq!(
        (b.state.as_str(), b.error.as_deref(), b.charged),
        ("failed", Some("ai.gen.interrupted"), 0),
        "{b:?}"
    );
}

#[tokio::test]
async fn the_lookup_ends_after_its_time_and_stops_at_a_shutdown() {
    let e = env().await;
    saving_row(&e.t, 1, e.user.id, "aa", 20);
    e.t.backend.st().gen.lookup_down = true;
    // a shutdown leaves the row for the next start, also in the middle of a long wait
    e.t.app.0.knobs.save_wait_ms.store(30_000, SeqCst);
    let app = e.t.app.clone();
    let settle = tokio::spawn(async move { runner::settle_saving(&app).await });
    let t = &e.t;
    eventually(|| t.backend_calls(LOOKUP) == 1).await;
    t.app.0.begin_shutdown();
    tokio::time::timeout(Duration::from_secs(10), settle)
        .await
        .expect("ends at once")
        .expect("no panic");
    assert!(is_saving(&row(t, 1)));
    // over the limit the job no longer blocks its user
    let mut e = e;
    e.t.restart(Opts::default()).await;
    e.t.app.0.knobs.save_wait_ms.store(20, SeqCst);
    e.t.app.0.knobs.settle_secs.store(1, SeqCst);
    runner::settle_saving(&e.t.app).await;
    let r = row(&e.t, 1);
    assert_eq!(
        (r.state.as_str(), r.error.as_deref(), r.charged),
        ("failed", Some("ai.gen.interrupted"), 0),
        "{r:?}"
    );
}

#[tokio::test]
async fn a_recovered_partial_bank_reports_the_number_of_questions_it_has() {
    let e = env().await;
    // the backend knows the count; the row's own count is only the fallback for a bank without one
    for (id, key, reported, own, want) in [(1, "aa", 17, 16, 17), (2, "bb", 0, 15, 15)] {
        saving_row(&e.t, id, e.user.id, key, own);
        bank_of(&e, key, 70 + id);
        e.t.backend.st().gen.lookup_made = Some(reported);
        runner::settle_saving(&e.t.app).await;
        let r = row(&e.t, id);
        assert_eq!((r.state.as_str(), r.made), ("done", want), "{r:?}");
        assert_eq!(
            r.result,
            json!({"bankId": 70 + id, "name": "Saved bank", "made": want})
        );
    }
}

// —— the confirm wait ————————————————————————————————————————————————————————————————————————————————————————————————

/// The confirm holds the store while it waits for the database, the timer of the wait fires behind it, then the confirm
/// is written. Several workers: the timer has to run while the confirm blocks its thread.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_confirm_written_while_the_wait_ends_is_not_lost() {
    let e = env().await;
    e.t.app.0.knobs.confirm_secs.store(3, SeqCst);
    let id = waiting_import(&e).await;
    let waited_from = std::time::Instant::now();
    let lock = e.t.db();
    lock.execute_batch("BEGIN IMMEDIATE").expect("lock");
    let release = tokio::spawn(async move {
        // well past the end of the wait, well inside the 5 s busy timeout
        tokio::time::sleep(Duration::from_millis(4000)).await;
        lock.execute_batch("COMMIT").expect("unlock");
    });
    let (s, v) = confirm(&e, id).await;
    assert_eq!(s, 200, "{v}");
    assert!(waited_from.elapsed() >= Duration::from_millis(3500));
    release.await.expect("release");
    let end = wait_state(&e, id, &["done", "failed", "cancelled"]).await;
    assert_eq!(end["state"], "done", "{end}");
    // nothing blocks the next job
    let next = start_job(&e).await;
    let end = wait_state(&e, next, &["done", "failed", "cancelled"]).await;
    assert_eq!(end["state"], "done", "{end}");
}
