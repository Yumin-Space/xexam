//! v3.5: the index list of the AI database in `docs/{en,ja,zh-CN}/database.md` is complete. Every named index of a fresh
//! database appears in all three documents (the tables and columns have their own guard in `docs_diagrams.rs`).

use rusqlite::Connection;
use std::path::Path;
use xexam_ai_service::config::JournalMode;
use xexam_ai_service::store::{Store, DB_FILE};

#[test]
fn every_index_of_the_ai_database_is_documented() {
    let dir = tempfile::tempdir().expect("tempdir");
    drop(Store::open(dir.path(), JournalMode::Delete).expect("open a fresh store"));
    let c = Connection::open(dir.path().join(DB_FILE)).expect("open the file");
    let mut st = c
        .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name",
        )
        .expect("prepare");
    let names: Vec<String> = st
        .query_map([], |r| r.get(0))
        .expect("query")
        .collect::<Result<_, _>>()
        .expect("rows");
    assert!(names.len() >= 22, "too few indexes read: {names:?}");

    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("repo root");
    let mut missing = Vec::new();
    for lang in ["en", "ja", "zh-CN"] {
        let path = root.join("docs").join(lang).join("database.md");
        let text = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
        // Whole names only: `idx_tasks_user` must not be found inside a longer name
        let words: std::collections::BTreeSet<&str> = text
            .split(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_'))
            .collect();
        missing.extend(
            names
                .iter()
                .filter(|n| !words.contains(n.as_str()))
                .map(|n| format!("{lang}: {n}")),
        );
    }
    assert!(
        missing.is_empty(),
        "indexes that database.md does not name: {missing:?}"
    );
}
