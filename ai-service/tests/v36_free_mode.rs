//! v3.6: free mode for normal users. An administrator grants it (`users.free_mode` = 2) and takes it back, the user has
//! no way to it; AI Chat in free mode is outside the per-user call caps and the daily token budget, uses up nothing of
//! the user's other features and stays in every statistic. The user sees the model name of an answer while the mode is
//! on, but chooses nothing and learns no connection. All names, questions and texts are made up.
mod common;

#[path = "study_api/util.rs"]
mod util;

use serde_json::{json, Value};
use util::*;

const SEND: &str = "/api/ai/send";
const SUGGEST: &str = "/api/ai/memories/suggest";
const MODEL: &str = "demo-chat-small";

fn body(chat: Option<i64>, text: &str) -> Value {
    json!({"chatId": chat, "text": text, "lang": "en"})
}

/// An administrator switches the free mode of `who`; returns the answered row.
async fn set_free(e: &Env, who: &Who, on: bool) -> Value {
    let (s, v) =
        e.t.post(
            "/api/ai/admin/free",
            &e.admin,
            json!({"userId": who.id, "free": on}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["user"]["freeMode"], json!(on), "{v}");
    v["user"].clone()
}

fn stored(t: &TestApp, who: &Who) -> i64 {
    q1(
        t,
        &format!("SELECT free_mode FROM users WHERE id = {}", who.id),
    )
}

async fn status(e: &Env, who: &Who) -> Value {
    let (s, v) = e.t.get("/api/ai/status", who).await;
    assert_eq!(s, 200, "{v}");
    v
}

async fn chat(e: &Env, who: &Who, chat: Option<i64>, text: &str) -> Vec<(String, Value)> {
    ask_to(&e.t, who, SEND, body(chat, text)).await
}

fn id_of(ev: &[(String, Value)], key: &str) -> i64 {
    ev[0].1[key].as_i64().expect(key)
}

fn system(t: &TestApp) -> String {
    t.stub.last().body["messages"][0]["content"]
        .as_str()
        .unwrap_or("")
        .to_string()
}

fn is_normal(system: &str) -> bool {
    system.starts_with("You are the study assistant inside Xexam")
}

/// The same person after a role change in the main service.
fn with_role(t: &TestApp, who: &Who, admin: bool) -> Who {
    if let Some(u) = t.backend.st().users.get_mut(&who.id) {
        u.role = if admin { "admin" } else { "user" }.into();
    }
    Who {
        id: who.id,
        stamp: who.stamp.clone(),
        username: who.username.clone(),
        admin,
        ai: who.ai,
        sid: who.sid.clone(),
    }
}

/// Per-user caps of one call a minute (the hour and the day as given), administrators included.
async fn tight_caps(e: &Env, minute: i64, hour: i64, day: i64) {
    let (s, v) =
        e.t.post(
            "/api/ai/admin/limits",
            &e.admin,
            json!({"callsPerMinute": minute, "callsPerHour": hour, "callsPerDay": day, "callsAdminsExempt": 0}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
}

async fn remember(e: &Env, who: &Who) {
    let (s, v) =
        e.t.post(
            "/api/ai/memories/add",
            who,
            json!({"content": "Prefers metric units."}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
}

#[tokio::test]
async fn an_administrator_grants_and_revokes_the_free_mode_of_a_user() {
    let e = env().await;
    remember(&e, &e.user).await;
    // off by default, and the row says so
    let (_, list) = e.t.get("/api/ai/admin/users", &e.admin).await;
    for r in list["users"].as_array().expect("users") {
        assert_eq!(r["freeMode"], json!(false), "{r}");
    }
    let st = status(&e, &e.user).await;
    assert_eq!(st["freeMode"], json!(false));
    assert!(st["calls"].get("chatExempt").is_none(), "{st}");
    let ev = chat(&e, &e.user, None, "One").await;
    assert_eq!(ev[0].1["free"], json!(false));
    assert!(system(&e.t).contains("Prefers metric units."));
    let old = id_of(&ev, "chatId");

    set_free(&e, &e.user, true).await;
    assert_eq!(stored(&e.t, &e.user), 2);
    set_free(&e, &e.user, true).await;
    let st = status(&e, &e.user).await;
    assert_eq!(st["freeMode"], json!(true));
    assert_eq!(st["calls"]["chatExempt"], json!(true), "{st}");
    let (_, one) =
        e.t.get(&format!("/api/ai/admin/user?id={}", e.user.id), &e.admin)
            .await;
    assert_eq!(one["user"]["freeMode"], json!(true));
    let (_, list) = e.t.get("/api/ai/admin/users", &e.admin).await;
    let on: Vec<&Value> = list["users"]
        .as_array()
        .expect("users")
        .iter()
        .filter(|r| r["freeMode"] == json!(true))
        .collect();
    assert_eq!(on.len(), 1, "{list}");
    assert_eq!(on[0]["id"], json!(e.user.id));

    // the old chat and a new one: the language line only, no memories, both messages marked
    for (c, text) in [(Some(old), "Two"), (None, "Three")] {
        let ev = chat(&e, &e.user, c, text).await;
        assert_eq!(terminal_name(&ev), "done");
        assert_eq!(ev[0].1["free"], json!(true));
        let sent = e.t.stub.last().body.to_string();
        assert!(system(&e.t).starts_with("Always reply in English"));
        assert!(!sent.contains("study assistant inside Xexam"), "{sent}");
        assert!(!sent.contains("metric"), "{sent}");
        for k in ["userMessageId", "assistantMessageId"] {
            let sql = format!("SELECT free FROM messages WHERE id = {}", id_of(&ev, k));
            assert_eq!(q1::<i64>(&e.t, &sql), 1);
        }
    }

    set_free(&e, &e.user, false).await;
    assert_eq!(stored(&e.t, &e.user), 0);
    assert_eq!(status(&e, &e.user).await["freeMode"], json!(false));
    let ev = chat(&e, &e.user, Some(old), "Four").await;
    assert_eq!(ev[0].1["free"], json!(false));
    assert!(is_normal(&system(&e.t)));

    // one audit line per change (the repeated grant wrote none)
    let line = |state: &str| {
        let want = format!("admin \"root\" switched the AI Chat free mode of \"lee\" {state}");
        e.t.backend
            .logs()
            .iter()
            .filter(|l| l.contains(&want))
            .count()
    };
    assert_eq!((line("on"), line("off")), (1, 1));
}

#[tokio::test]
async fn the_stored_value_follows_the_role_of_the_account() {
    let e = env().await;
    // an administrator switches it on for himself and loses the role: no free mode
    let kai = e.t.user("kai", true, true);
    let (s, _) = e.t.post("/api/ai/free", &kai, json!({"free": true})).await;
    assert_eq!(s, 200);
    assert_eq!(stored(&e.t, &kai), 1);
    let kai = with_role(&e.t, &kai, false);
    assert_eq!(status(&e, &kai).await["freeMode"], json!(false));
    let (_, one) =
        e.t.get(&format!("/api/ai/admin/user?id={}", kai.id), &e.admin)
            .await;
    assert_eq!(one["user"]["freeMode"], json!(false), "{one}");
    let ev = chat(&e, &kai, None, "Hello").await;
    assert_eq!(ev[0].1["free"], json!(false));
    assert!(is_normal(&system(&e.t)));
    // the same through the administrators' route on an administrator account
    let mia = e.t.user("mia", true, true);
    set_free(&e, &mia, true).await;
    assert_eq!(stored(&e.t, &mia), 1);
    let mia = with_role(&e.t, &mia, false);
    assert_eq!(status(&e, &mia).await["freeMode"], json!(false));
    // a grant after that counts as a change and works
    set_free(&e, &kai, true).await;
    assert_eq!(stored(&e.t, &kai), 2);
    assert_eq!(status(&e, &kai).await["freeMode"], json!(true));
    let line = "switched the AI Chat free mode of \"kai\" on";
    let n = e.t.backend.logs();
    assert_eq!(n.iter().filter(|l| l.contains(line)).count(), 1, "{n:?}");
    // a user with a grant who becomes an administrator keeps it and may switch it off himself
    let kai = with_role(&e.t, &kai, true);
    assert_eq!(status(&e, &kai).await["freeMode"], json!(true));
    let (s, _) = e.t.post("/api/ai/free", &kai, json!({"free": false})).await;
    assert_eq!(s, 200);
    let kai = with_role(&e.t, &kai, false);
    assert_eq!(status(&e, &kai).await["freeMode"], json!(false));
}

#[tokio::test]
async fn a_user_cannot_switch_free_mode_through_any_route() {
    let e = env().await;
    let ev = chat(&e, &e.user, None, "Hello").await;
    let c = id_of(&ev, "chatId");
    let me = e.user.id;
    // every path of the route table
    let paths: std::collections::BTreeSet<&str> = include_str!("../src/api/mod.rs")
        .split('"')
        .filter(|s| s.starts_with("/api/ai/"))
        .collect();
    assert!(paths.len() > 50 && paths.contains("/api/ai/admin/free"));
    for on in [true, false] {
        // the opposite of what the user tries is stored
        set_free(&e, &e.user, !on).await;
        let before = stored(&e.t, &e.user);
        let (s, v) = e.t.post("/api/ai/free", &e.user, json!({"free": on})).await;
        assert_eq!((s, &v["code"]), (403, &json!("ai.adminOnly")), "{v}");
        let (s, v) =
            e.t.post(
                "/api/ai/admin/free",
                &e.user,
                json!({"userId": me, "free": on}),
            )
            .await;
        assert_eq!((s, &v["code"]), (403, &json!("ai.adminOnly")), "{v}");
        for path in &paths {
            for extra in [
                json!({"free": on, "freeMode": on}),
                json!({"userId": me, "id": me, "free": on, "features": {"free": on}}),
                json!({"chatId": c, "text": "Hi", "lang": "en", "free": on}),
            ] {
                e.t.raw(
                    axum::http::Method::POST,
                    path,
                    Some(e.t.ident(&e.user)),
                    Some(extra.to_string().into_bytes()),
                    Some("application/json"),
                )
                .await;
            }
            assert_eq!(stored(&e.t, &e.user), before, "{path}");
        }
        settle(&e.t).await;
        assert_eq!(status(&e, &e.user).await["freeMode"], json!(!on));
    }
    // a `free` in a send changes nothing for that message either
    set_free(&e, &e.user, false).await;
    e.t.relax_caps();
    let mut b = body(None, "Please");
    b["free"] = json!(true);
    let ev = ask_to(&e.t, &e.user, SEND, b).await;
    assert_eq!(ev[0].1["free"], json!(false));
}

#[tokio::test]
async fn reached_caps_refuse_the_other_features_but_not_a_free_chat() {
    let e = env().await;
    tight_caps(&e, 1, 1, 1).await;
    let ev = ask(&e.t, &e.user, hint_body(K1, "q1", 1)).await;
    assert_eq!(terminal_name(&ev), "done");
    settle(&e.t).await;
    // every cap is reached: a normal chat is refused
    let (s, v) = refused(&e.t, &e.user, SEND, body(None, "Hello")).await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.callLimit")), "{v}");

    set_free(&e, &e.user, true).await;
    let ev = chat(&e, &e.user, None, "One").await;
    assert_eq!(terminal_name(&ev), "done");
    let (c, question, answer) = (
        id_of(&ev, "chatId"),
        id_of(&ev, "userMessageId"),
        id_of(&ev, "assistantMessageId"),
    );
    for (path, b) in [
        ("/api/ai/retry", json!({"chatId": c, "lang": "en"})),
        (
            "/api/ai/regenerate",
            json!({"chatId": c, "messageId": answer, "lang": "en"}),
        ),
        (
            "/api/ai/edit",
            json!({"chatId": c, "messageId": question, "text": "Reworded", "lang": "en"}),
        ),
    ] {
        // the version the target belongs to is the viewed one
        let (s, v) =
            e.t.post(
                "/api/ai/branch",
                &e.user,
                json!({"chatId": c, "messageId": answer}),
            )
            .await;
        assert_eq!(s, 200, "{v}");
        let ev = ask_to(&e.t, &e.user, path, b).await;
        assert_eq!(terminal_name(&ev), "done", "{path}");
        assert_eq!(ev[0].1["free"], json!(true), "{path}");
    }
    // the block of the other features stays, and the status still tells it
    let (s, v) = refused(&e.t, &e.user, STUDY_ASK, hint_body(K1, "q2", 2)).await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.callLimit")), "{v}");
    // a memory suggestion is not a chat call
    let (s, v) =
        e.t.post(
            SUGGEST,
            &e.user,
            json!({"messageId": question, "lang": "en"}),
        )
        .await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.callLimit")), "{v}");
    let st = status(&e, &e.user).await;
    assert_eq!(
        st["calls"]["used"],
        json!({"minute": 1, "hour": 1, "day": 1})
    );
    assert!(st["calls"]["blocked"].is_object(), "{st}");
    assert_eq!(st["calls"]["chatExempt"], json!(true));
    // back to normal: the chat is refused again
    set_free(&e, &e.user, false).await;
    let (s, _) = refused(&e.t, &e.user, SEND, body(Some(c), "More")).await;
    assert_eq!(s, 429);

    // the same for an administrator who is not exempt from the caps
    let ev = chat(&e, &e.admin, None, "One").await;
    assert_eq!(terminal_name(&ev), "done");
    let (s, _) = refused(&e.t, &e.admin, SEND, body(None, "Two")).await;
    assert_eq!(s, 429);
    set_free(&e, &e.admin, true).await;
    for text in ["Three", "Four"] {
        let ev = chat(&e, &e.admin, None, text).await;
        assert_eq!(terminal_name(&ev), "done");
    }
    let st = status(&e, &e.admin).await;
    assert_eq!(st["calls"]["used"]["day"], json!(1), "{st}");
    assert_eq!(st["calls"]["chatExempt"], json!(true), "{st}");
}

#[tokio::test]
async fn free_chats_use_up_nothing_running_or_finished() {
    let e = env().await;
    tight_caps(&e, 1, 1, 1).await;
    set_limit(&e.t, &e.admin, "perUserRunning", 2).await;
    set_free(&e, &e.user, true).await;
    for text in ["One", "Two", "Three"] {
        let ev = chat(&e, &e.user, None, text).await;
        assert_eq!(terminal_name(&ev), "done");
    }
    let none = json!({"minute": 0, "hour": 0, "day": 0});
    assert_eq!(status(&e, &e.user).await["calls"]["used"], none);
    // a running one does not count either
    e.t.set_model(&e.admin, "demo-hold").await;
    let mut held =
        e.t.open_stream(SEND, &e.user, body(None, "Held"))
            .await
            .expect("held");
    held.until("delta").await;
    let st = status(&e, &e.user).await;
    assert!(st["running"].is_object(), "{st}");
    assert_eq!(st["calls"]["used"], none);
    assert_eq!(st["calls"]["blocked"], Value::Null);
    let (_, one) =
        e.t.get(&format!("/api/ai/admin/user?id={}", e.user.id), &e.admin)
            .await;
    assert_eq!(one["user"]["calls"]["used"], none, "{one}");
    // so the one hint of the minute goes through beside it, and the second is refused
    e.t.set_model(&e.admin, MODEL).await;
    let mut hint =
        e.t.open_stream(STUDY_ASK, &e.user, hint_body(K1, "q1", 1))
            .await
            .expect("hint");
    assert_eq!(terminal_name(&hint.all().await), "done");
    eventually(|| e.t.app.0.registry.chat_count() == 1).await;
    let (s, v) = refused(&e.t, &e.user, STUDY_ASK, hint_body(K1, "q2", 2)).await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.callLimit")), "{v}");
    e.t.stub.release();
    assert_eq!(terminal(&held.all().await).0, "done");
    settle(&e.t).await;
    assert_eq!(
        status(&e, &e.user).await["calls"]["used"],
        json!({"minute": 1, "hour": 1, "day": 1}),
        "the hint alone"
    );
}

#[tokio::test]
async fn the_daily_budget_does_not_stop_a_free_chat_whose_tokens_count() {
    let e = env().await;
    let kim = e.t.user("kim", false, true);
    set_limit(&e.t, &e.admin, "dailyTokenBudget", 40).await;
    set_free(&e, &e.user, true).await;
    // 34 tokens a call: the second one passes the budget
    for text in ["One", "Two"] {
        let ev = chat(&e, &e.user, None, text).await;
        assert_eq!(terminal_name(&ev), "done");
    }
    let (_, u) = e.t.get("/api/ai/admin/usage?days=7", &e.admin).await;
    assert_eq!(u["budget"], json!({"limit": 40, "usedToday": 68}), "{u}");
    // the tokens of the free chats close the budget for everyone else, and for the user's hints
    let (s, v) = refused(&e.t, &kim, SEND, body(None, "Hello")).await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.budget")), "{v}");
    let (s, v) = refused(&e.t, &e.user, STUDY_ASK, hint_body(K1, "q1", 1)).await;
    assert_eq!((s, &v["code"]), (429, &json!("ai.budget")), "{v}");
    let ev = chat(&e, &e.user, None, "Three").await;
    assert_eq!(terminal_name(&ev), "done");
    set_free(&e, &e.user, false).await;
    let (s, _) = refused(&e.t, &e.user, SEND, body(None, "Four")).await;
    assert_eq!(s, 429);
}

#[tokio::test]
async fn free_chats_are_in_every_statistic_as_ai_chat() {
    let e = env().await;
    set_free(&e, &e.user, true).await;
    let ev = chat(&e, &e.user, None, "Fine").await;
    assert_eq!(terminal_name(&ev), "done");
    e.t.stub.force(Some((
        500,
        r#"{"error":{"message":"made-up failure","type":"server_error"}}"#,
    )));
    let ev = chat(&e, &e.user, None, "Fails").await;
    assert_eq!(terminal_name(&ev), "error");
    e.t.stub.force(None);
    // the row keeps what a normal chat's row has
    let (day, model, conn, conn_id, first): (String, String, String, i64, Option<i64>) =
        e.t.db()
            .query_row(
                "SELECT day, model, connection, connection_id, first_byte_ms FROM gen_calls
                 WHERE purpose = 'free' AND status = 'ok' AND task_id IS NULL AND user_id = ?1",
                [e.user.id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .expect("row");
    assert_eq!(day, xexam_ai_service::util::local_today().to_string());
    assert_eq!((model.as_str(), conn.as_str(), conn_id), (MODEL, "main", 1));
    assert!(first.is_some());
    let code: String = q1(
        &e.t,
        "SELECT error_code FROM gen_calls WHERE purpose = 'free' AND status = 'error'",
    );
    assert!(!code.is_empty());

    for period in ["days=7", "days=365", "period=12h", "period=today"] {
        let (s, u) =
            e.t.get(&format!("/api/ai/admin/usage?{period}"), &e.admin)
                .await;
        assert_eq!(s, 200, "{u}");
        let find = |list: &str, key: &str, value: Value| -> Value {
            u[list]
                .as_array()
                .and_then(|a| a.iter().find(|r| r[key] == value))
                .cloned()
                .unwrap_or_else(|| panic!("{list} {key} {value}: {u}"))
        };
        let row = |v: &Value| {
            (
                v["calls"].clone(),
                v["tokensIn"].clone(),
                v["tokensOut"].clone(),
                v["errors"].clone(),
            )
        };
        let want = (json!(2), json!(21), json!(13), json!(1));
        let user = find("byUser", "username", json!("lee"));
        assert_eq!(row(&user), want, "{period}");
        assert!(user["lastAt"].as_i64().unwrap_or(0) > 0);
        assert_eq!(row(&find("byPurpose", "purpose", json!("chat"))), want);
        assert_eq!(
            find("byPurpose", "purpose", json!("import"))["calls"],
            json!(0)
        );
        assert_eq!(row(&find("byModel", "model", json!(MODEL))), want);
        assert_eq!(row(&u["totals"]), want, "{period}");
        assert_eq!(
            row(&find("byConnection", "connection", json!("main"))),
            want
        );
        let in_periods: i64 = u["byPeriod"]
            .as_array()
            .expect("byPeriod")
            .iter()
            .map(|p| p["calls"].as_i64().unwrap_or(0))
            .sum();
        assert_eq!(in_periods, 2, "{period}");
    }
    let (_, one) =
        e.t.get(&format!("/api/ai/admin/user?id={}", e.user.id), &e.admin)
            .await;
    let r = &one["user"];
    assert_eq!((&r["tokensIn"], &r["tokensOut"]), (&json!(21), &json!(13)));
    assert!(r["lastUsedAt"].as_i64().unwrap_or(0) > 0, "{r}");
    // removing the user's data keeps the numbers without the person
    assert!(e.t.app.0.purge_user(e.user.id).await);
    let (_, u) = e.t.get("/api/ai/admin/usage?days=7", &e.admin).await;
    assert_eq!(u["totals"]["calls"], json!(2));
    assert_eq!(u["byUser"][0]["userId"], Value::Null, "{u}");
}

#[tokio::test]
async fn a_switch_while_an_answer_runs_leaves_that_answer_as_it_began() {
    let e = env().await;
    e.t.set_model(&e.admin, "demo-hold").await;
    for (began, table) in [(true, "gen_calls"), (false, "usage")] {
        set_free(&e, &e.user, began).await;
        let count = |t: &str| -> i64 {
            q1(
                &e.t,
                &format!("SELECT COUNT(*) FROM {t} WHERE user_id = {}", e.user.id),
            )
        };
        let before = (count("gen_calls"), count("usage"));
        let mut s =
            e.t.open_stream(SEND, &e.user, body(None, "Held"))
                .await
                .expect("held");
        let (_, start) = s.until("start").await;
        s.until("delta").await;
        set_free(&e, &e.user, !began).await;
        let used = status(&e, &e.user).await["calls"]["used"]["day"].clone();
        assert_eq!(used, json!(i64::from(!began)), "{table} while it runs");
        e.t.stub.release();
        assert_eq!(terminal(&s.all().await).0, "done");
        settle(&e.t).await;
        assert_eq!(start["free"], json!(began));
        let after = (count("gen_calls"), count("usage"));
        let want = if began {
            (before.0 + 1, before.1)
        } else {
            (before.0, before.1 + 1)
        };
        assert_eq!(after, want, "one row in {table}");
        let used = status(&e, &e.user).await["calls"]["used"]["day"].clone();
        assert_eq!(used, json!(i64::from(!began)), "{table} afterwards");
    }
}

/// The mode is read once per request. A trigger switches it at the start of the transaction that writes the messages,
/// so after the caps let the request pass: the prompt, the `start` frame, both messages and the usage row still agree.
#[tokio::test]
async fn one_request_never_mixes_the_two_modes() {
    let e = env().await;
    e.t.relax_caps();
    for (began, to) in [(true, 0), (false, 2)] {
        set_free(&e, &e.user, began).await;
        e.t.db()
            .execute_batch(&format!(
                "CREATE TRIGGER flip AFTER UPDATE OF last_seen_at ON users
                 BEGIN UPDATE users SET free_mode = {to} WHERE id = NEW.id; END;"
            ))
            .expect("trigger");
        let rows = || -> (i64, i64) {
            (
                q1(
                    &e.t,
                    "SELECT COUNT(*) FROM gen_calls WHERE purpose = 'free'",
                ),
                q1(&e.t, "SELECT COUNT(*) FROM usage WHERE kind = 'chat'"),
            )
        };
        let before = rows();
        let ev = chat(&e, &e.user, None, "Hello").await;
        assert_eq!(stored(&e.t, &e.user), to, "switched in between");
        e.t.db().execute_batch("DROP TRIGGER flip").expect("drop");
        assert_eq!(ev[0].1["free"], json!(began));
        assert_eq!(is_normal(&system(&e.t)), !began);
        for k in ["userMessageId", "assistantMessageId"] {
            let sql = format!("SELECT free FROM messages WHERE id = {}", id_of(&ev, k));
            assert_eq!(q1::<i64>(&e.t, &sql), i64::from(began), "{k}");
        }
        let want = if began {
            (before.0 + 1, before.1)
        } else {
            (before.0, before.1 + 1)
        };
        assert_eq!(rows(), want);
    }
}

/// Nothing that names the AI may be in `raw`, except (`model`) the model names of free mode.
fn assert_hidden(raw: &str, model: bool) {
    for k in xexam_ai_service::api::hide::HIDDEN_KEYS {
        if model && k == "model" {
            continue;
        }
        assert!(!raw.contains(&format!("\"{k}\"")), "{k} in {raw}");
    }
    for v in [
        "\"main\"",
        "127.0.0.1",
        "http",
        "sk-",
        "pickEffort",
        "does not exist",
    ] {
        assert!(!raw.contains(v), "{v} in {raw}");
    }
    if !model {
        assert!(!raw.contains("demo-"), "{raw}");
    }
}

/// The raw frames and the events of one stream.
async fn raw_stream(e: &Env, who: &Who, path: &str, b: Value) -> (String, Vec<(String, Value)>) {
    let mut s = e.t.open_stream(path, who, b).await.expect("stream");
    let ev = s.all().await;
    settle(&e.t).await;
    (s.raw.clone(), ev)
}

/// The chat as `who` reads it: the raw JSON and the `model` of every message.
async fn read_chat(e: &Env, who: &Who, id: i64) -> (String, Vec<Option<Value>>) {
    let (s, v) = e.t.get(&format!("/api/ai/chat?id={id}"), who).await;
    assert_eq!(s, 200, "{v}");
    let models = v["messages"]
        .as_array()
        .expect("messages")
        .iter()
        .map(|m| m.get("model").cloned())
        .collect();
    (v.to_string(), models)
}

#[tokio::test]
async fn a_user_sees_the_model_name_exactly_while_in_free_mode() {
    let e = env().await;
    e.t.relax_caps();
    // before the grant: no name
    let (raw, ev) = raw_stream(&e, &e.user, SEND, body(None, "One")).await;
    assert_eq!(terminal_name(&ev), "done");
    assert_hidden(&raw, false);
    let c = id_of(&ev, "chatId");
    let (raw, models) = read_chat(&e, &e.user, c).await;
    assert_hidden(&raw, false);
    assert_eq!(models, [None, None]);

    // granted: the names of the older answer and of new ones, in every frame and JSON that shows an answer
    set_free(&e, &e.user, true).await;
    e.t.stub.st().reasoning = Some("Made-up reasoning.".to_string());
    let shown = [Some(Value::Null), Some(json!(MODEL))];
    let (raw, models) = read_chat(&e, &e.user, c).await;
    assert_hidden(&raw, true);
    assert_eq!(models, shown);
    let (raw, ev) = raw_stream(&e, &e.user, SEND, body(Some(c), "Two")).await;
    assert_hidden(&raw, true);
    assert_eq!(terminal_name(&ev), "done");
    assert_eq!(ev[0].1["model"], json!(MODEL), "{raw}");
    let (question, answer) = (
        id_of(&ev, "userMessageId"),
        id_of(&ev, "assistantMessageId"),
    );
    for (path, b) in [
        (
            "/api/ai/regenerate",
            json!({"chatId": c, "messageId": answer, "lang": "en"}),
        ),
        (
            "/api/ai/edit",
            json!({"chatId": c, "messageId": question, "text": "Reworded", "lang": "en"}),
        ),
        ("/api/ai/retry", json!({"chatId": c, "lang": "en"})),
    ] {
        let (raw, ev) = raw_stream(&e, &e.user, path, b).await;
        assert_hidden(&raw, true);
        assert_eq!(terminal_name(&ev), "done", "{path}");
        assert_eq!(ev[0].1["model"], json!(MODEL), "{path}");
    }
    let (s, v) =
        e.t.post(
            "/api/ai/branch",
            &e.user,
            json!({"chatId": c, "messageId": answer}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert_hidden(&v.to_string(), true);
    assert_eq!(v["messages"][3]["model"], json!(MODEL), "{v}");
    // the pages without an answer, and the other features, name nothing
    for path in ["/api/ai/status", "/api/ai/chats"] {
        let (s, v) = e.t.get(path, &e.user).await;
        assert_eq!(s, 200, "{v}");
        assert_hidden(&v.to_string(), false);
    }
    let (raw, ev) = raw_stream(&e, &e.user, STUDY_ASK, hint_body(K1, "q1", 1)).await;
    assert_eq!(terminal_name(&ev), "done");
    assert_hidden(&raw, false);

    // switched off: gone at once, also from the answers written in free mode
    set_free(&e, &e.user, false).await;
    let (raw, models) = read_chat(&e, &e.user, c).await;
    assert_hidden(&raw, false);
    assert!(models.iter().all(Option::is_none), "{models:?}");
    let (s, v) =
        e.t.post(
            "/api/ai/branch",
            &e.user,
            json!({"chatId": c, "messageId": answer}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert_hidden(&v.to_string(), false);
    let (raw, ev) = raw_stream(&e, &e.user, SEND, body(Some(c), "Three")).await;
    assert_eq!(terminal_name(&ev), "done");
    assert_hidden(&raw, false);

    // the 1 of a former administrator shows nothing either; an administrator sees both names, free or not
    e.t.db()
        .execute("UPDATE users SET free_mode = 1", [])
        .expect("old value");
    assert_hidden(&read_chat(&e, &e.user, c).await.0, false);
    for on in [true, false] {
        set_free(&e, &e.admin, on).await;
        let (_, ev) = raw_stream(&e, &e.admin, SEND, body(None, "Mine")).await;
        assert_eq!(ev[0].1["model"], json!(MODEL));
        assert_eq!(ev[0].1["connection"], json!("main"));
        let id = id_of(&ev, "chatId");
        let (_, v) = e.t.get(&format!("/api/ai/chat?id={id}"), &e.admin).await;
        assert_eq!(v["messages"][1]["model"], json!(MODEL));
        assert_eq!(v["messages"][1]["connection"], json!("main"));
        assert!(v["chat"].get("pick").is_some(), "{v}");
    }
}

#[tokio::test]
async fn a_user_in_free_mode_gets_nothing_of_the_administration() {
    let e = env().await;
    e.t.relax_caps();
    set_free(&e, &e.user, true).await;
    let (_, ev) = raw_stream(&e, &e.user, SEND, body(None, "One")).await;
    let c = id_of(&ev, "chatId");
    // a provider error: the code alone, without what the provider said, also in the stored answer
    e.t.stub.force(Some((
        404,
        r#"{"error":{"message":"the model demo-chat-small does not exist","type":"invalid_request_error","code":"model_not_found"}}"#,
    )));
    let (raw, ev) = raw_stream(&e, &e.user, SEND, body(Some(c), "Two")).await;
    assert_eq!(terminal_name(&ev), "error");
    assert_hidden(&raw, true);
    let last = &ev.last().expect("frame").1;
    let keys: Vec<&String> = last.as_object().expect("object").keys().collect();
    assert_eq!(keys, ["status", "code", "error"], "{last}");
    assert!(!last.to_string().contains("demo-"), "{last}");
    assert_hidden(&read_chat(&e, &e.user, c).await.0, true);
    e.t.stub.force(None);
    // every administrators' route stays closed
    let mut n = 0;
    for path in include_str!("../src/api/mod.rs").split('"') {
        if !path.starts_with("/api/ai/admin/") {
            continue;
        }
        n += 1;
        for method in [axum::http::Method::GET, axum::http::Method::POST] {
            let body = (method == axum::http::Method::POST).then(|| b"{}".to_vec());
            let r =
                e.t.raw(
                    method.clone(),
                    path,
                    Some(e.t.ident(&e.user)),
                    body,
                    Some("application/json"),
                )
                .await;
            let (s, v) = read_json(r).await;
            assert!([403, 404, 405].contains(&s), "{method} {path}: {s} {v}");
            assert_hidden(&v.to_string(), false);
        }
    }
    assert!(n > 20, "{n} routes");
    // the connection is switched off: a refusal without its name
    e.t.db()
        .execute("UPDATE connections SET enabled = 0", [])
        .expect("off");
    let (code, v) = refused(&e.t, &e.user, SEND, body(Some(c), "Three")).await;
    assert!(code >= 400, "{v}");
    assert_hidden(&v.to_string(), false);
}

#[tokio::test]
async fn the_model_and_strength_menus_stay_with_administrators() {
    let e = env().await;
    e.t.relax_caps();
    set_free(&e, &e.user, true).await;
    let ev = chat(&e, &e.user, None, "One").await;
    let (c, question, answer) = (
        id_of(&ev, "chatId"),
        id_of(&ev, "userMessageId"),
        id_of(&ev, "assistantMessageId"),
    );
    let pick = json!({"connectionId": 1, "model": "demo-chat-large"});
    let calls = e.t.stub.count();
    for (path, b) in [
        (SEND, body(Some(c), "Two")),
        (
            "/api/ai/regenerate",
            json!({"chatId": c, "messageId": answer}),
        ),
        (
            "/api/ai/edit",
            json!({"chatId": c, "messageId": question, "text": "Reworded"}),
        ),
    ] {
        for (key, value) in [("model", pick.clone()), ("effort", json!("high"))] {
            let mut b = b.clone();
            b[key] = value;
            let (s, v) = refused(&e.t, &e.user, path, b).await;
            assert_eq!(
                (s, &v["code"]),
                (403, &json!("ai.notAllowed")),
                "{path} {key}"
            );
        }
    }
    for b in [
        json!({"chatId": c, "model": pick}),
        json!({"chatId": c, "model": Value::Null}),
        json!({"chatId": c, "model": Value::Null, "effort": "high"}),
    ] {
        let (s, v) = e.t.post("/api/ai/chat/model", &e.user, b).await;
        assert_eq!((s, &v["code"]), (403, &json!("ai.notAllowed")), "{v}");
    }
    let (s, _) = e.t.get("/api/ai/admin/models", &e.user).await;
    assert_eq!(s, 403);
    assert_eq!(e.t.stub.count(), calls, "nothing was sent");
    // picks stored while the user was an administrator are not used and not touched
    e.t.db()
        .execute(
            "UPDATE chats SET pick_conn = 1, pick_model = 'demo-chat-large', pick_effort = 'high' WHERE id = ?1",
            [c],
        )
        .expect("old picks");
    let ev = chat(&e, &e.user, Some(c), "Three").await;
    assert_eq!(ev[0].1["free"], json!(true));
    let sent = e.t.stub.last().body;
    assert_eq!(sent["model"], json!(MODEL));
    assert!(sent.get("reasoning_effort").is_none(), "{sent}");
    let kept: String = q1(&e.t, "SELECT pick_model FROM chats");
    assert_eq!(kept, "demo-chat-large");
    // the same chat of an administrator in free mode does use them (the two rules are separate)
    let boss = with_role(&e.t, &e.user, true);
    let ev = chat(&e, &boss, Some(c), "Four").await;
    assert_eq!(ev[0].1["free"], json!(true));
    assert_eq!(e.t.stub.last().body["model"], json!("demo-chat-large"));
}

#[tokio::test]
async fn free_mode_keeps_the_other_limits() {
    let e = env().await;
    set_free(&e, &e.user, true).await;
    // one running answer per user
    e.t.set_model(&e.admin, "demo-hold").await;
    let (a, b) = tokio::join!(
        e.t.open_stream(SEND, &e.user, body(None, "Left")),
        e.t.open_stream(SEND, &e.user, body(None, "Right")),
    );
    let (passed, no): (Vec<_>, Vec<_>) = [a, b].into_iter().partition(Result::is_ok);
    assert_eq!((passed.len(), no.len()), (1, 1));
    let Some(Err((s, v))) = no.into_iter().next() else {
        panic!("one refusal");
    };
    assert_eq!((s, &v["code"]), (409, &json!("ai.busy")), "{v}");
    let mut held = passed.into_iter().flatten().next().expect("stream");
    held.until("delta").await;
    let (s, v) = refused(&e.t, &e.user, STUDY_ASK, hint_body(K1, "q1", 1)).await;
    assert_eq!((s, &v["code"]), (409, &json!("ai.busy")), "{v}");
    e.t.stub.release();
    held.all().await;
    settle(&e.t).await;
    e.t.set_model(&e.admin, MODEL).await;
    // message length, chats per user, messages per chat
    let c: i64 = q1(&e.t, "SELECT id FROM chats");
    let long = "x".repeat(xexam_ai_service::limits::MESSAGE_CHARS + 1);
    let (s, _) = refused(&e.t, &e.user, SEND, body(Some(c), &long)).await;
    assert_eq!(s, 400);
    let mut l = e.t.app.0.limits();
    l.chats_per_user = 1;
    l.messages_per_chat = 2;
    e.t.app.0.set_limits(l);
    let (s, v) = refused(&e.t, &e.user, SEND, body(None, "New")).await;
    assert_eq!((s, &v["code"]), (409, &json!("ai.chatLimit")), "{v}");
    let (s, v) = refused(&e.t, &e.user, SEND, body(Some(c), "More")).await;
    assert_eq!((s, &v["code"]), (409, &json!("ai.messageLimit")), "{v}");
    l.chats_per_user = 100;
    l.messages_per_chat = 100;
    e.t.app.0.set_limits(l);
    // the global places
    let places: Vec<_> = std::iter::from_fn(|| e.t.app.0.gate.try_acquire()).collect();
    let (s, v) = refused(&e.t, &e.user, SEND, body(Some(c), "Full")).await;
    assert_eq!((s, &v["code"]), (503, &json!("ai.serverBusy")), "{v}");
    drop(places);
    // the feature switch and a suspension
    let (s, v) =
        e.t.post(
            "/api/ai/admin/features",
            &e.admin,
            json!({"userId": e.user.id, "features": {"chat": false, "hint": true, "explain": true, "summary": true, "assess": true, "generate": true, "import": true}}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["user"]["freeMode"], json!(true), "the switch stays");
    let (s, v) = refused(&e.t, &e.user, SEND, body(Some(c), "Off")).await;
    assert_eq!((s, &v["code"]), (403, &json!("ai.featureOff")), "{v}");
    let (s, v) =
        e.t.post(
            "/api/ai/admin/suspend",
            &e.admin,
            json!({"userId": e.user.id}),
        )
        .await;
    assert_eq!(s, 200, "{v}");
    let (s, v) = refused(&e.t, &e.user, SEND, body(Some(c), "Paused")).await;
    assert_eq!((s, &v["code"]), (403, &json!("ai.suspended")), "{v}");
}
