//! v3.8 AI Chat and provider details: the figures of broken-off calls, a new version of a failed answer in the middle of
//! a chat, half answers in the history, the place of a memory suggestion, the length a refusal names, and answers that
//! are cut off without a marker. All names, texts and keys are made up.
mod common;

#[path = "study_api/util.rs"]
mod util;

use serde_json::{json, Value};
use util::*;

const SEND: &str = "/api/ai/send";
const REGENERATE: &str = "/api/ai/regenerate";
const SUGGEST: &str = "/api/ai/memories/suggest";

fn body(chat: Option<i64>, text: &str) -> Value {
    json!({"chatId": chat, "text": text, "lang": "en"})
}

async fn chat(e: &Env, chat: Option<i64>, text: &str) -> Vec<(String, Value)> {
    ask_to(&e.t, &e.user, SEND, body(chat, text)).await
}

fn chat_id(ev: &[(String, Value)]) -> i64 {
    start_of(ev)["chatId"].as_i64().expect("chat")
}

fn answer_id(ev: &[(String, Value)]) -> i64 {
    start_of(ev)["assistantMessageId"].as_i64().expect("answer")
}

/// (status, input, output) of the newest usage row.
fn figures(t: &TestApp) -> (String, Option<i64>, Option<i64>) {
    t.db()
        .query_row(
            "SELECT status, tokens_in, tokens_out FROM usage ORDER BY id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .expect("usage row")
}

/// Sends `text`, waits for the first piece of the held answer and presses Stop.
async fn stop_a_held_answer(e: &Env, text: &str) {
    let mut s =
        e.t.open_stream(SEND, &e.user, body(None, text))
            .await
            .expect("stream");
    s.until("delta").await;
    let (code, _) = e.t.post("/api/ai/stop", &e.user, json!({})).await;
    assert_eq!(code, 200);
    s.until("stopped").await;
    settle(&e.t).await;
}

#[tokio::test]
async fn stopped_answers_count_towards_the_daily_budget() {
    let e = env().await;
    set_limit(&e.t, &e.admin, "dailyTokenBudget", 1500).await;
    e.t.set_model(&e.admin, "demo-hold").await;
    let kim = e.t.user("kim", false, true);
    // 4000 characters are about 1000 tokens, and the figures of the service never come
    stop_a_held_answer(&e, &"x".repeat(4000)).await;
    let (status, tin, tout) = figures(&e.t);
    assert_eq!(status, "stopped");
    assert!(
        tin.is_some_and(|n| (1000..1500).contains(&n)),
        "the prompt and the message: {tin:?}"
    );
    assert_eq!(tout, Some(3), "\"Hold on. \"");
    stop_a_held_answer(&e, &"x".repeat(4000)).await;
    let (code, v) = refused(&e.t, &kim, SEND, body(None, "Hello")).await;
    assert_eq!((code, &v["code"]), (429, &json!("ai.budget")), "{v}");
}

#[tokio::test]
async fn a_refused_call_has_no_figures_and_known_ones_win() {
    let e = env().await;
    e.t.relax_caps();
    // refused before any answer: nothing was paid
    e.t.stub.force(Some((
        500,
        r#"{"error":{"message":"m","type":"server_error"}}"#,
    )));
    let ev = chat(&e, None, "One").await;
    assert_eq!(terminal_name(&ev), "error");
    assert_eq!(figures(&e.t), ("error".to_string(), None, None));
    // broken in the middle: an estimate
    e.t.stub.force(Some((
        200,
        "data: {\"choices\":[{\"delta\":{\"content\":\"Part of it\"}}]}\n\ndata: {\"error\":{\"message\":\"m\",\"type\":\"server_error\"}}\n\n",
    )));
    chat(&e, None, "Two").await;
    let (status, tin, tout) = figures(&e.t);
    assert_eq!((status.as_str(), tout), ("error", Some(3)));
    assert!(tin.is_some_and(|n| n > 0));
    // a finished answer without figures stays without them
    e.t.stub.force(Some((
        200,
        "data: {\"choices\":[{\"delta\":{\"content\":\"All of it\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n",
    )));
    chat(&e, None, "Three").await;
    assert_eq!(figures(&e.t), ("ok".to_string(), None, None));
    // the stream just ends, in the text or while the model is still thinking: an estimate
    for (data, out) in [
        (
            "data: {\"choices\":[{\"delta\":{\"content\":\"Part of it\"}}]}\n\n",
            3,
        ),
        (
            "data: {\"choices\":[{\"delta\":{\"reasoning\":\"made-up idea\"}}]}\n\n",
            3,
        ),
    ] {
        e.t.stub.force(Some((200, data)));
        let ev = chat(&e, None, "Cut").await;
        assert_eq!(terminal(&ev).1["tokensOut"], json!(out), "{data}");
        let (status, tin, tout) = figures(&e.t);
        assert_eq!((status.as_str(), tout), ("ok", Some(out)), "{data}");
        assert!(tin.is_some_and(|n| n > 0), "{data}");
    }
    e.t.stub.force(None);
    // the Anthropic format names the input at the start: kept as it is, the output is estimated
    e.t.configure_anthropic(&e.admin, "demo-hold").await;
    stop_a_held_answer(&e, "Four").await;
    assert_eq!(figures(&e.t), ("stopped".to_string(), Some(32), Some(3)));
}

#[tokio::test]
async fn a_new_answer_for_an_old_failure_is_a_version_of_its_own() {
    let e = env().await;
    e.t.relax_caps();
    e.t.stub.force(Some((
        529,
        r#"{"type":"error","error":{"type":"overloaded_error","message":"m"}}"#,
    )));
    let first = chat(&e, None, "Question one").await;
    assert_eq!(terminal_name(&first), "error");
    e.t.stub.force(None);
    let c = chat_id(&first);
    let second = chat(&e, Some(c), "Question two").await;
    assert_eq!(terminal_name(&second), "done");
    let (q1, a1) = (
        start_of(&first)["userMessageId"].as_i64().expect("q1"),
        answer_id(&first),
    );
    let ids = |v: &Value| -> Vec<i64> {
        v["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .map(|m| m["id"].as_i64().expect("id"))
            .collect()
    };
    let (_, before) = e.t.get(&format!("/api/ai/chat?id={c}"), &e.user).await;
    assert_eq!(ids(&before).len(), 4);

    let ev = ask_to(
        &e.t,
        &e.user,
        REGENERATE,
        json!({"chatId": c, "messageId": a1, "lang": "en"}),
    )
    .await;
    assert_eq!(terminal_name(&ev), "done");
    let new = answer_id(&ev);
    let s = start_of(&ev);
    assert_eq!(
        (&s["retry"], &s["versions"]),
        (&json!(false), &json!([a1, new]))
    );
    // what the page shows is what is stored: the later turns belong to the old version
    let (_, now) = e.t.get(&format!("/api/ai/chat?id={c}"), &e.user).await;
    assert_eq!(ids(&now), [q1, new]);
    let (code, old) =
        e.t.post(
            "/api/ai/branch",
            &e.user,
            json!({"chatId": c, "messageId": a1}),
        )
        .await;
    assert_eq!(code, 200, "{old}");
    assert_eq!(ids(&old), ids(&before));
}

#[tokio::test]
async fn continue_after_a_broken_answer_carries_the_part_the_user_sees() {
    let e = env().await;
    e.t.stub.force(Some((
        200,
        "data: {\"choices\":[{\"delta\":{\"content\":\"Half an answer\"}}]}\n\ndata: {\"error\":{\"message\":\"m\",\"type\":\"server_error\"}}\n\n",
    )));
    let ev = chat(&e, None, "Explain it").await;
    assert_eq!(terminal_name(&ev), "error");
    e.t.stub.force(None);
    chat(&e, Some(chat_id(&ev)), "continue").await;
    let sent = e.t.stub.last().body["messages"].clone();
    let turns: Vec<(&str, &str)> = sent
        .as_array()
        .expect("messages")
        .iter()
        .skip(1)
        .map(|m| {
            (
                m["role"].as_str().unwrap_or(""),
                m["content"].as_str().unwrap_or(""),
            )
        })
        .collect();
    assert_eq!(
        turns,
        [
            ("user", "Explain it"),
            ("assistant", "Half an answer"),
            ("user", "continue")
        ]
    );
}

#[tokio::test]
async fn a_running_memory_suggestion_does_not_refuse_the_next_message() {
    let e = env().await;
    let ev = chat(&e, None, "Remember that I like short answers").await;
    let msg = start_of(&ev)["userMessageId"].clone();
    let suggest = json!({"messageId": msg, "lang": "en"});
    e.t.set_model(&e.admin, "demo-hold").await;
    let first = e.t.post(SUGGEST, &e.user, suggest.clone());
    let meanwhile = async {
        let before = e.t.stub.count();
        eventually(|| e.t.stub.count() > before).await;
        // one suggestion at a time
        let (code, v) = e.t.post(SUGGEST, &e.user, suggest.clone()).await;
        assert_eq!((code, &v["code"]), (409, &json!("ai.busy")), "{v}");
        // the next question is answered while the suggestion still runs
        e.t.set_model(&e.admin, "demo-chat-small").await;
        let ev = chat(&e, Some(chat_id(&ev)), "The next question").await;
        assert_eq!(terminal_name(&ev), "done");
        e.t.stub.release();
    };
    let ((code, v), ()) = tokio::join!(first, meanwhile);
    assert_eq!(code, 200, "{v}");
}

#[tokio::test]
async fn the_chat_list_names_the_last_message_of_the_shown_branch() {
    let e = env().await;
    let ev = chat(&e, None, "One").await;
    let leaf = |v: &Value| v["chats"][0]["leafId"].clone();
    let (_, v) = e.t.get("/api/ai/chats", &e.user).await;
    assert_eq!(leaf(&v), json!(answer_id(&ev)));
    let ev = chat(&e, Some(chat_id(&ev)), "Two").await;
    let (_, v) = e.t.get("/api/ai/chats", &e.user).await;
    assert_eq!(leaf(&v), json!(answer_id(&ev)));
}

/// The answer-length limits of the requests after `from`: (field, value).
fn lengths(t: &TestApp, from: usize) -> Vec<(String, i64)> {
    t.stub.requests()[from..]
        .iter()
        .map(|r| {
            ["max_tokens", "max_completion_tokens"]
                .iter()
                .find_map(|k| Some((k.to_string(), r.body.get(*k)?.as_i64()?)))
                .unwrap_or_default()
        })
        .collect()
}

#[tokio::test]
async fn a_length_the_model_refuses_is_lowered_once_and_never_switched_off() {
    for refusal in [
        r#"{"error":{"message":"max_tokens is too large: 20000. This model supports at most 16384 completion tokens, whereas you provided 20000.","type":"invalid_request_error","param":"max_tokens","code":"invalid_value"}}"#,
        // names the context window without being about it
        r#"{"error":{"message":"`max_tokens` must be less than or equal to `16384`, the maximum value for `max_tokens` is less than the `context_window` for this model","type":"invalid_request_error","param":"max_tokens"}}"#,
    ] {
        let e = env().await;
        e.t.relax_caps();
        set_limit(&e.t, &e.admin, "replyMaxTokens", 20000).await;
        e.t.stub
            .refuse_if_body_has(Some(("\"max_tokens\":20000", 400, refusal)));
        let from = e.t.stub.count();
        assert_eq!(terminal_name(&chat(&e, None, "One").await), "done");
        assert_eq!(terminal_name(&chat(&e, None, "Two").await), "done");
        let mt = |n| ("max_tokens".to_string(), n);
        // the second message starts with the learned length
        assert_eq!(lengths(&e.t, from), [mt(20000), mt(16384), mt(16384)]);
        let rows: i64 = q1(&e.t, "SELECT COUNT(*) FROM usage WHERE kind = 'chat'");
        assert_eq!(rows, 2, "one call each");
    }
}

#[tokio::test]
async fn a_cut_off_explanation_is_marked_and_not_given_to_others() {
    let e = env().await;
    let mut l = e.t.app.0.limits();
    l.study_share = 1;
    e.t.app.0.set_limits(l);
    // the stream just ends: no finish reason, no [DONE]
    e.t.stub.force(Some((
        200,
        "data: {\"choices\":[{\"delta\":{\"content\":\"The made-up tool fits because\"}}]}\n\n",
    )));
    let ev = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    let (name, v) = terminal(&ev);
    assert_eq!((name.as_str(), &v["truncated"]), ("done", &json!(true)));
    assert_eq!(text(&ev), "The made-up tool fits because");
    e.t.stub.force(None);
    let kim = e.t.user("kim", false, true);
    let ev = ask(&e.t, &kim, explain_body(K2, "q1", 1)).await;
    assert_eq!(start_of(&ev)["shared"], json!(false), "a call of its own");
    assert_eq!(terminal(&ev).1["truncated"], json!(false));
}
