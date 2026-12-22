//! v3.5 a study or summary answer that ends without any text is a failed one, so the last good answer stays in reach. All
//! questions, records and texts are made up. The tests run with `TZ=UTC`.
mod common;

#[path = "study_api/util.rs"]
mod util;

use serde_json::{json, Value};
use util::*;

/// Every following answer is reasoning only and then ends with `finish`.
fn only_reasoning(t: &TestApp, finish: &str) {
    let body = format!(
        "data: {}\n\ndata: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
        json!({"choices": [{"index": 0, "delta": {"reasoning_content": "a long made-up thought"}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": finish}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 21, "completion_tokens": 900}}),
    );
    t.stub.force(Some((200, &body)));
}

const SAVED: &str = "/api/ai/study/saved?mode=practice&key=0123456789abcdef0123456789abcdef&source=practice&question=q1&kind=explain";

#[tokio::test]
async fn an_empty_study_answer_fails_and_the_good_one_stays_the_last_good() {
    let e = env().await;
    let good = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    assert_eq!(terminal_name(&good), "done");
    for (finish, code) in [("length", "ai.up.tooLong"), ("stop", "ai.up.protocol")] {
        only_reasoning(&e.t, finish);
        let ev = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
        let (name, end) = terminal(&ev);
        assert_eq!(
            (name.as_str(), &end["code"]),
            ("error", &json!(code)),
            "{ev:?}"
        );
        let (s, v) = e.t.get(SAVED, &e.user).await;
        assert_eq!(s, 200, "{v}");
        assert_eq!(v["latest"]["status"], "error", "{v}");
        assert_eq!(v["latest"]["truncated"], false);
        assert_eq!(v["lastGood"]["content"], json!(text(&good)));
    }
    // the call is still paid for: the tokens are recorded with the failure
    let (status, out): (String, i64) =
        e.t.db()
            .query_row(
                "SELECT status, tokens_out FROM usage ORDER BY id DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .expect("usage");
    assert_eq!((status.as_str(), out), ("error", 900));
    // a later good answer is the latest again
    e.t.stub.force(None);
    let ev = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    assert_eq!(terminal_name(&ev), "done");
    let (_, v) = e.t.get(SAVED, &e.user).await;
    assert_eq!(v["latest"]["status"], "done");
    assert_eq!(v["lastGood"], Value::Null);
}

#[tokio::test]
async fn an_empty_summary_fails_too() {
    let e = env().await;
    let items = vec![
        item("q1", json!(["A"]), false),
        item("q2", json!(["A"]), false),
    ];
    e.t.add_record(record(
        &e.user,
        42,
        "exam",
        Some(K2),
        "2026-11-11 21:58",
        items,
    ));
    let body = || json!({"recordId": 42, "lang": "en"});
    let good = ask_to(&e.t, &e.user, SUMMARY_ASK, body()).await;
    assert_eq!(terminal_name(&good), "done");
    only_reasoning(&e.t, "length");
    let ev = ask_to(&e.t, &e.user, SUMMARY_ASK, body()).await;
    assert_eq!(terminal(&ev).1["code"], "ai.up.tooLong", "{ev:?}");
    let (s, v) =
        e.t.get("/api/ai/summary/saved?record=42&at=202611112158", &e.user)
            .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["latest"]["status"], "error");
    assert_eq!(v["lastGood"]["content"], json!(text(&good)));
}
