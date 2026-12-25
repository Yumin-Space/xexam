//! v3.8: AI schema 12 (`messages.answer_key`), the answer key an explanation was written for in the study routes, and
//! the check of a stored shared hint against the current answer key. All questions and texts are made up.
mod common;

#[path = "study_api/util.rs"]
mod util;

use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use util::*;
use xexam_ai_service::config::JournalMode;
use xexam_ai_service::store::{schema, Store, DB_FILE};

// ---------------------------------------------------------------- schema

fn raw(dir: &Path) -> Connection {
    Connection::open(dir.join(DB_FILE)).expect("open file")
}

fn schema_of(c: &Connection) -> String {
    c.query_row("SELECT value FROM meta WHERE key = 'schema'", [], |r| {
        r.get(0)
    })
    .expect("schema")
}

fn has_key_column(c: &Connection) -> bool {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('messages') WHERE name = 'answer_key')",
        [],
        |r| r.get(0),
    )
    .expect("pragma")
}

fn backups(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir.join("backups"))
        .map(|d| d.filter_map(|e| e.ok().map(|e| e.path())).collect())
        .unwrap_or_default()
}

fn master(c: &Connection) -> Vec<(String, Option<String>)> {
    let mut st = c
        .prepare("SELECT name, sql FROM sqlite_master ORDER BY type, name")
        .expect("prepare");
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .expect("query");
    rows.collect::<Result<_, _>>().expect("rows")
}

/// A schema-11 file (v2.1 to v3.7) with one saved explanation.
fn write_v11(dir: &Path) {
    drop(Store::open(dir, JournalMode::Delete).expect("create"));
    raw(dir)
        .execute_batch(
            "INSERT INTO users (id, stamp, username, first_seen_at, last_seen_at) VALUES (1, 's', 'lee', 1, 1);
             INSERT INTO chats (id, user_id, title, created_at, updated_at, kind, ref)
               VALUES (1, 1, 'made-up', 1, 1, 'practice', '0123456789abcdef0123456789abcdef');
             INSERT INTO messages (id, chat_id, role, content, created_at, kind, question_id, source)
               VALUES (1, 1, 'assistant', 'An old analysis.', 1, 'explain', 'q1', 'practice');
             ALTER TABLE messages DROP COLUMN answer_key;
             UPDATE meta SET value = '11' WHERE key = 'schema';",
        )
        .expect("fixture");
}

#[test]
fn a_schema_11_file_gets_the_column_after_a_backup() {
    let dir = tempfile::tempdir().expect("dir");
    write_v11(dir.path());
    drop(Store::open(dir.path(), JournalMode::Delete).expect("upgrade"));
    let c = raw(dir.path());
    assert_eq!(schema::SCHEMA_VERSION, "12");
    assert_eq!(schema_of(&c), "12");
    let (content, key): (String, Option<String>) = c
        .query_row("SELECT content, answer_key FROM messages", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .expect("row");
    assert_eq!((content.as_str(), key), ("An old analysis.", None));
    // the copy is the file as it was: the way back to an older version
    let b = backups(dir.path());
    assert_eq!(b.len(), 1);
    assert!(b[0]
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with("xexam-ai-schema11-")));
    let old = Connection::open(&b[0]).expect("backup");
    assert_eq!(schema_of(&old), "11");
    assert!(!has_key_column(&old));
    // same objects as a new file; the next start changes nothing
    let fresh = tempfile::tempdir().expect("dir");
    drop(Store::open(fresh.path(), JournalMode::Delete).expect("create"));
    assert!(backups(fresh.path()).is_empty());
    assert_eq!(master(&c), master(&raw(fresh.path())));
    drop(Store::open(dir.path(), JournalMode::Delete).expect("reopen"));
    assert_eq!(backups(dir.path()).len(), 1);
}

#[test]
fn a_schema_12_file_without_the_column_gets_it_back() {
    let dir = tempfile::tempdir().expect("dir");
    drop(Store::open(dir.path(), JournalMode::Delete).expect("create"));
    raw(dir.path())
        .execute_batch("ALTER TABLE messages DROP COLUMN answer_key;")
        .expect("drop");
    drop(Store::open(dir.path(), JournalMode::Delete).expect("reopen"));
    assert!(has_key_column(&raw(dir.path())));
    assert!(backups(dir.path()).is_empty());
}

// ---------------------------------------------------------------- routes

fn share(t: &TestApp) {
    let mut l = t.app.0.limits();
    l.study_share = 1;
    t.app.0.set_limits(l);
}

async fn saved(t: &TestApp, who: &Who, key: &str, q: &str, kind: &str) -> Value {
    let (s, v) =
        t.get(
            &format!("/api/ai/study/saved?mode=practice&source=practice&question={q}&kind={kind}&key={key}"),
            who,
        )
        .await;
    assert_eq!(s, 200, "{v}");
    v
}

/// The same question `q1` with option A as the corrected key.
fn corrected() -> FakeQuestion {
    let mut q = single_question("q1", "Which tool fits the made-up job?");
    q.solution["answer"] = json!(["A"]);
    q.solution["keyTexts"] = json!(["Alpha tool"]);
    q
}

#[tokio::test]
async fn an_explanation_carries_the_key_it_was_written_for() {
    let e = env().await;
    share(&e.t);
    let kim = e.t.user("kim", false, true);
    let first = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    assert_eq!(start_of(&first)["answerKey"], json!(["B"]));
    let v = saved(&e.t, &e.user, K1, "q1", "explain").await;
    assert_eq!(v["latest"]["answerKey"], json!(["B"]));
    // the copy of a shared answer has it too
    eventually(|| q1::<i64>(&e.t, "SELECT COUNT(*) FROM study_shared") == 1).await;
    let copy = ask(&e.t, &kim, explain_body(K2, "q1", 4)).await;
    assert_eq!(start_of(&copy)["shared"], true);
    assert_eq!(start_of(&copy)["answerKey"], json!(["B"]));
    let v = saved(&e.t, &kim, K2, "q1", "explain").await;
    assert_eq!(v["latest"]["answerKey"], json!(["B"]));
    // statements: one choice index each
    let h = ask(&e.t, &e.user, explain_body(K1, "qh", 2)).await;
    assert_eq!(start_of(&h)["answerKey"], json!([0, 1, 0]));

    // the key is corrected: the saved analysis still names the old one, a new one names the new key
    e.t.add_question(corrected());
    let v = saved(&e.t, &e.user, K1, "q1", "explain").await;
    assert_eq!(v["latest"]["answerKey"], json!(["B"]));
    let again = ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    assert_eq!(start_of(&again)["shared"], false);
    let v = saved(&e.t, &e.user, K1, "q1", "explain").await;
    assert_eq!(v["latest"]["answerKey"], json!(["A"]));
}

#[tokio::test]
async fn a_hint_and_an_old_row_have_no_key() {
    let e = env().await;
    let ev = ask(&e.t, &e.user, hint_body(K1, "q1", 1)).await;
    assert!(start_of(&ev).get("answerKey").is_none());
    let v = saved(&e.t, &e.user, K1, "q1", "hint").await;
    assert_eq!(v["latest"]["status"], "done");
    assert!(v["latest"].get("answerKey").is_none(), "{v}");
    ask(&e.t, &e.user, explain_body(K1, "q1", 1)).await;
    // the key is stored on explanations only, and only on the answer
    assert_eq!(
        q1::<i64>(
            &e.t,
            "SELECT COUNT(*) FROM messages WHERE answer_key IS NOT NULL"
        ),
        1
    );
    for value in ["NULL", "'not json'", "'\"B\"'"] {
        e.t.db()
            .execute_batch(&format!("UPDATE messages SET answer_key = {value}"))
            .expect("update");
        let v = saved(&e.t, &e.user, K1, "q1", "explain").await;
        assert_eq!(v["latest"]["status"], "done");
        assert!(v["latest"].get("answerKey").is_none(), "{value}: {v}");
    }
}

#[tokio::test]
async fn a_stored_hint_that_names_the_corrected_key_is_written_again() {
    let e = env().await;
    share(&e.t);
    let kim = e.t.user("kim", false, true);
    ask(&e.t, &e.user, hint_body(K1, "q1", 1)).await;
    eventually(|| q1::<i64>(&e.t, "SELECT COUNT(*) FROM study_shared") == 1).await;
    // allowed while B is the answer: it names a wrong option
    let old = "Think about what an alpha tool is made for.";
    e.t.db()
        .execute("UPDATE study_shared SET content = ?1", [old])
        .expect("update");
    let ev = ask(&e.t, &kim, hint_body(K2, "q1", 1)).await;
    assert_eq!(start_of(&ev)["shared"], true);
    assert_eq!(text(&ev), old);

    // the key becomes A: the stored hint would give it away
    e.t.add_question(corrected());
    let ev = ask(&e.t, &kim, hint_body(K3, "q1", 1)).await;
    assert_eq!(start_of(&ev)["shared"], false);
    assert_eq!(text(&ev), CLEAN_HINT);
    eventually(|| q1::<String>(&e.t, "SELECT content FROM study_shared") == CLEAN_HINT).await;
    assert_eq!(q1::<i64>(&e.t, "SELECT COUNT(*) FROM study_shared"), 1);
    // the next user gets the new one for free
    let ev = ask(&e.t, &e.user, hint_body(K3, "q1", 1)).await;
    assert_eq!(start_of(&ev)["shared"], true);
    assert_eq!(text(&ev), CLEAN_HINT);
}
