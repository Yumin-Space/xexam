//! v3.4: the v8 activity indexes are healed at open. A file a pre-release v1.3 build upgraded to schema 8 lacks
//! `idx_activity_prune`, which activity retention names in `INDEXED BY`; the every-open checks add it back (and the other
//! non-unique v8 activity indexes), and retention runs even while it is missing.
//!
//! Real store, made-up activity rows only.
#[path = "common/mod.rs"]
mod dbc;

use rusqlite::Connection;
use std::path::Path;
use xexam_backend::auth;
use xexam_backend::database::schema;
use xexam_backend::database::{ActivityRow, ActivitySource, Merge, Store};

fn raw(p: &Path) -> Connection {
    Connection::open(p).expect("raw open")
}

/// `(type, name, sql)` of every object, in `sqlite_master` order.
fn objects(p: &Path) -> Vec<(String, String, Option<String>)> {
    let c = raw(p);
    let mut st = c
        .prepare("SELECT type, name, sql FROM sqlite_master ORDER BY rowid")
        .expect("prepare");
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("rows");
    rows.map(|r| r.expect("row")).collect()
}

fn sorted(mut v: Vec<(String, String, Option<String>)>) -> Vec<(String, String, Option<String>)> {
    v.sort();
    v
}

fn has_index(p: &Path, name: &str) -> bool {
    raw(p)
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name=?1)",
            [name],
            |r| r.get(0),
        )
        .expect("exists")
}

fn row(action: &str, ts: i64) -> ActivityRow {
    ActivityRow {
        ts,
        actor: "system".into(),
        user_id: None,
        username: None,
        role: None,
        action: action.to_string(),
        object: None,
        detail: None,
        ok: true,
        reason: None,
        ip: None,
        country: None,
        region: None,
        city: None,
        ua: None,
        source: ActivitySource::Backend,
        src_id: None,
        merge: Merge::None,
    }
}

fn count(db: &Path, sql: &str) -> i64 {
    raw(db).query_row(sql, [], |r| r.get(0)).expect("count")
}

/// Five fresh non-sign-in rows and two accepted sign-ins; a cap of 2 leaves 2 + 2.
fn check_retention(store: &Store, db: &Path) {
    let now = auth::unix_now();
    let mut batch: Vec<ActivityRow> = (0..5).map(|i| row("bank.import", now - 60 - i)).collect();
    batch.push(row("auth.signin", now - 30));
    batch.push(row("auth.signin", now - 31));
    store.activity_insert(&batch).expect("insert");
    let deleted = store
        .activity_retention(now, 90, 2)
        .expect("retention runs");
    assert_eq!(deleted, 3, "the cap rule ran");
    assert_eq!(
        count(
            db,
            "SELECT COUNT(*) FROM activity_log WHERE action <> 'auth.signin'"
        ),
        2
    );
    assert_eq!(
        count(
            db,
            "SELECT COUNT(*) FROM activity_log WHERE action = 'auth.signin'"
        ),
        2
    );
}

#[test]
fn a_schema_13_file_without_the_prune_index_gets_it_back_and_retention_runs() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    drop(dbc::open_fixed(&db));
    let fresh = objects(&db);
    raw(&db)
        .execute_batch("DROP INDEX idx_activity_prune")
        .expect("drop");
    assert!(!has_index(&db, "idx_activity_prune"));
    let store = dbc::open_fixed(&db);
    assert!(
        has_index(&db, "idx_activity_prune"),
        "the open adds it back"
    );
    // same objects with the same SQL text; only the position of the healed index differs
    assert_eq!(sorted(objects(&db)), sorted(fresh.clone()));
    assert_eq!(
        objects(&db).last().map(|o| o.1.as_str()),
        Some("idx_activity_prune"),
        "a healed index is appended"
    );
    check_retention(&store, &db);
    drop(store);
    // healed: the next open writes nothing
    let bytes = dbc::db_bytes(&db);
    drop(dbc::open_fixed(&db));
    assert_eq!(bytes, dbc::db_bytes(&db), "a healed file is left alone");
}

#[test]
fn each_healed_activity_index_comes_back_on_its_own() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    drop(dbc::open_fixed(&db));
    let fresh = sorted(objects(&db));
    for name in schema::V8_HEAL_INDEX_NAMES {
        raw(&db)
            .execute_batch(&format!("DROP INDEX {name}"))
            .expect("drop");
        assert!(!has_index(&db, name));
        drop(dbc::open_fixed(&db));
        assert_eq!(sorted(objects(&db)), fresh, "{name} comes back");
    }
}

#[test]
fn retention_runs_while_the_prune_index_is_missing() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    let store = dbc::open_fixed(&db);
    raw(&db)
        .execute_batch("DROP INDEX idx_activity_prune")
        .expect("drop");
    check_retention(&store, &db);
}

#[test]
fn an_up_to_date_file_is_not_written_by_the_heal_check() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    drop(dbc::open_fixed(&db));
    let bytes = dbc::db_bytes(&db);
    drop(dbc::open_fixed(&db));
    assert_eq!(bytes, dbc::db_bytes(&db));
}

#[test]
fn the_heal_list_matches_its_script_and_the_v8_script() {
    let mut in_script: Vec<&str> = schema::V8_HEAL_INDEXES
        .split("CREATE INDEX IF NOT EXISTS ")
        .skip(1)
        .map(|rest| rest.split_whitespace().next().expect("name"))
        .collect();
    let mut listed: Vec<&str> = schema::V8_HEAL_INDEX_NAMES.to_vec();
    in_script.sort_unstable();
    listed.sort_unstable();
    assert_eq!(in_script, listed);
    // every heal line is a verbatim line of the v8 step, so a healed index has the SQL text of a fresh one
    for line in schema::V8_HEAL_INDEXES
        .lines()
        .filter(|l| !l.trim().is_empty())
    {
        assert!(
            schema::MIGRATE_V8_TABLES.lines().any(|l| l == line),
            "not in MIGRATE_V8_TABLES: {line}"
        );
    }
}
