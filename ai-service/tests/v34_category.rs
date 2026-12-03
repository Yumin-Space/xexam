//! v3.4 category choice of AI banks: the start / confirm validation, the job payload, the create call's `categoryId`
//! and the fallback for a backend of an older version. Every text is made up.
mod common;

use common::genkit::*;
use common::*;
use serde_json::{json, Value};
use std::sync::atomic::Ordering::SeqCst;
use std::time::{Duration, Instant};
use xexam_ai_service::extract::testgen::{self, DocxSpec};

struct E {
    t: TestApp,
    admin: Who,
    user: Who,
}

async fn env() -> E {
    let t = start().await;
    let admin = t.user("root", true, true);
    t.configure_openai(&admin, "demo-chat-small").await;
    t.post(
        "/api/ai/admin/limits",
        &admin,
        json!({"genUnlimited": 0, "importUnlimited": 0}),
    )
    .await;
    let user = t.user("alexandra_k", false, true);
    t.backend.st().gen = kitchen(2, 20);
    t.stub.st().script = Some(good_model());
    t.app.0.knobs.backoff_scale.store(0, SeqCst);
    t.app.0.knobs.place_poll_ms.store(20, SeqCst);
    t.app.0.knobs.import_context_tokens.store(1, SeqCst);
    *t.app.0.knobs.exe_override.lock().unwrap() =
        Some(env!("CARGO_BIN_EXE_xexam-ai-service").into());
    t.relax_caps();
    E { t, admin, user }
}

async fn wait_state(t: &TestApp, who: &Who, id: i64, states: &[&str]) -> Value {
    for _ in 0..800 {
        let (s, v) = t.get(&format!("/api/ai/gen/job?id={id}"), who).await;
        assert_eq!(s, 200, "{v}");
        let state = v["job"]["state"].as_str().unwrap_or("");
        if states.contains(&state) {
            return v["job"].clone();
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("the job never reached {states:?}");
}

async fn wait_phase(t: &TestApp, who: &Who, id: i64, phase: &str) {
    for _ in 0..800 {
        let (_, v) = t.get(&format!("/api/ai/gen/job?id={id}"), who).await;
        if v["job"]["phase"].as_str() == Some(phase) || v["job"]["state"] == "failed" {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("the job never reached the phase {phase}");
}

fn scope(extra: Value) -> Value {
    let mut b = json!({"source": "scope", "sheets": [{"bank": 3, "sheet": "Ovens"}], "name": "Sample scope bank"});
    if let (Some(o), Some(x)) = (b.as_object_mut(), extra.as_object()) {
        for (k, v) in x {
            o.insert(k.clone(), v.clone());
        }
    }
    b
}

fn payload_of(t: &TestApp, id: i64) -> Value {
    let s: String = t
        .db()
        .query_row("SELECT payload FROM tasks WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .expect("payload");
    serde_json::from_str(&s).expect("json")
}

fn q_tasks(t: &TestApp) -> i64 {
    t.db()
        .query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0))
        .expect("count")
}

async fn run(e: &E, who: &Who, body: Value) -> (i64, Value) {
    let (s, v) = e.t.post("/api/ai/gen/start", who, body).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    (
        id,
        wait_state(&e.t, who, id, &["done", "failed", "cancelled"]).await,
    )
}

#[tokio::test]
async fn start_scope_with_category_admin_payload_has_category() {
    let e = env().await;
    let (id, done) = run(&e, &e.admin, scope(json!({"categoryId": 7}))).await;
    assert_eq!(done["state"], "done", "{done}");
    assert_eq!(payload_of(&e.t, id)["categoryId"], 7);
    let body =
        e.t.backend
            .st()
            .gen
            .created
            .last()
            .cloned()
            .expect("create");
    assert_eq!(body["categoryId"], 7);
    // `null` means no choice: no key in the payload
    let (id, done) = run(
        &e,
        &e.admin,
        scope(json!({"categoryId": null, "name": "Second one"})),
    )
    .await;
    assert_eq!(done["state"], "done", "{done}");
    assert!(payload_of(&e.t, id).get("categoryId").is_none());
}

#[tokio::test]
async fn start_with_category_non_admin_400() {
    let e = env().await;
    let (s, v) =
        e.t.post(
            "/api/ai/gen/start",
            &e.user,
            scope(json!({"categoryId": 7})),
        )
        .await;
    assert_eq!((s, &v["code"]), (400, &json!("ai.badRequest")), "{v}");
    assert_eq!(q_tasks(&e.t), 0);
}

#[tokio::test]
async fn start_bank_source_refuses_category_key() {
    let e = env().await;
    let (s, v) =
        e.t.post(
            "/api/ai/gen/start",
            &e.admin,
            json!({"source": "bank", "bankId": 3, "categoryId": 7}),
        )
        .await;
    assert_eq!((s, &v["code"]), (400, &json!("ai.badRequest")), "{v}");
}

#[tokio::test]
async fn start_category_bad_types_400() {
    let e = env().await;
    for bad in [
        json!(0),
        json!(-1),
        json!("3"),
        json!(3.5),
        json!(true),
        json!([3]),
    ] {
        let (s, v) =
            e.t.post(
                "/api/ai/gen/start",
                &e.admin,
                scope(json!({"categoryId": bad})),
            )
            .await;
        assert_eq!((s, &v["code"]), (400, &json!("ai.badRequest")), "{bad}");
    }
    assert_eq!(q_tasks(&e.t), 0);
}

#[tokio::test]
async fn gen_create_call_carries_category_only_when_set() {
    let e = env().await;
    let (_, done) = run(&e, &e.admin, scope(json!({}))).await;
    assert_eq!(done["state"], "done", "{done}");
    let body =
        e.t.backend
            .st()
            .gen
            .created
            .last()
            .cloned()
            .expect("create");
    let keys: Vec<&str> = body
        .as_object()
        .unwrap()
        .keys()
        .map(|k| k.as_str())
        .collect();
    assert_eq!(
        keys,
        vec![
            "job",
            "user",
            "stamp",
            "name",
            "source",
            "from",
            "goal",
            "at",
            "sheet",
            "questions"
        ]
    );
    let (_, done) = run(
        &e,
        &e.admin,
        scope(json!({"categoryId": 4, "name": "With category"})),
    )
    .await;
    assert_eq!(done["state"], "done", "{done}");
    let body =
        e.t.backend
            .st()
            .gen
            .created
            .last()
            .cloned()
            .expect("create");
    let keys: Vec<&str> = body
        .as_object()
        .unwrap()
        .keys()
        .map(|k| k.as_str())
        .collect();
    assert_eq!(keys.last(), Some(&"categoryId"));
    assert_eq!(keys[keys.len() - 2], "questions");
}

#[tokio::test]
async fn gen_create_retries_without_category_on_old_backend() {
    let e = env().await;
    e.t.backend.st().gen.refuse_category = true;
    let t0 = Instant::now();
    let (_, done) = run(&e, &e.admin, scope(json!({"categoryId": 4}))).await;
    assert_eq!(done["state"], "done", "{done}");
    assert!(t0.elapsed() < Duration::from_secs(5), "no 5 s wait");
    let created = e.t.backend.st().gen.created.clone();
    assert_eq!(created.len(), 1);
    assert!(created[0].get("categoryId").is_none());
    assert!(captured_contains(
        "the backend refused the create call with categoryId; retrying once without it"
    ));
}

fn six() -> Vec<String> {
    let mut v = vec!["KIND:QUESTIONS zebrafishmarker notes".to_string()];
    for i in 1..=4 {
        v.push(format!(
            "Q{i}. Which kitchen device {} keeps a stock pot at a steady simmer?",
            en_text(300 + i, 3)
        ));
        for (k, l) in ["A", "B", "C", "D"].iter().enumerate() {
            v.push(format!(
                "{l}. {} {}",
                pw(500 + i * 10 + k),
                pw(600 + i * 10 + k)
            ));
        }
        v.push("Answer: B".to_string());
    }
    v
}

async fn waiting_import(e: &E, who: &Who) -> i64 {
    let lines = six();
    let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
    let bytes = testgen::docx(&DocxSpec::paragraphs(&refs));
    let (s, v) = e.t.upload(who, "course.docx", bytes).await;
    assert_eq!(s, 202, "{v}");
    let id = v["job"]["id"].as_i64().expect("id");
    wait_phase(&e.t, who, id, "confirm").await;
    id
}

#[tokio::test]
async fn import_confirm_stores_category_in_payload() {
    let e = env().await;
    let id = waiting_import(&e, &e.admin).await;
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.admin,
            json!({"id": id, "name": "Typed name", "categoryId": 5}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(payload_of(&e.t, id)["categoryId"], 5);
    let done = wait_state(&e.t, &e.admin, id, &["done", "failed"]).await;
    assert_eq!(done["state"], "done", "{done}");
}

#[tokio::test]
async fn import_confirm_clears_stale_category() {
    let e = env().await;
    let id = waiting_import(&e, &e.admin).await;
    // plant a stale value, as an earlier confirm would have left it
    let mut p = payload_of(&e.t, id);
    p["categoryId"] = json!(9);
    e.t.db()
        .execute(
            "UPDATE tasks SET payload = ?1 WHERE id = ?2",
            rusqlite::params![p.to_string(), id],
        )
        .expect("plant");
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.admin,
            json!({"id": id, "name": "Typed name", "categoryId": null}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert!(payload_of(&e.t, id).get("categoryId").is_none());
    let done = wait_state(&e.t, &e.admin, id, &["done", "failed"]).await;
    assert_eq!(done["state"], "done", "{done}");
    let body =
        e.t.backend
            .st()
            .gen
            .created
            .last()
            .cloned()
            .expect("create");
    assert!(body.get("categoryId").is_none());
}

#[tokio::test]
async fn import_confirm_category_non_admin_400_job_still_waiting() {
    let e = env().await;
    let id = waiting_import(&e, &e.user).await;
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.user,
            json!({"id": id, "name": "Typed name", "categoryId": 5}),
        )
        .await;
    assert_eq!((s, &v["code"]), (400, &json!("ai.badRequest")), "{v}");
    let (_, j) = e.t.get(&format!("/api/ai/gen/job?id={id}"), &e.user).await;
    assert_eq!(j["job"]["phase"], "confirm");
    // and the owner can still confirm without a category
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.user,
            json!({"id": id, "name": "Typed name"}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
}

#[tokio::test]
async fn import_create_call_carries_confirmed_category() {
    let e = env().await;
    let id = waiting_import(&e, &e.admin).await;
    let (s, v) =
        e.t.post(
            "/api/ai/import/confirm",
            &e.admin,
            json!({"id": id, "name": "Typed name", "categoryId": 5}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    let done = wait_state(&e.t, &e.admin, id, &["done", "failed"]).await;
    assert_eq!(done["state"], "done", "{done}");
    let body =
        e.t.backend
            .st()
            .gen
            .created
            .last()
            .cloned()
            .expect("create");
    assert_eq!(body["categoryId"], 5);
    assert_eq!(body["name"], "Typed name");
}
