//! v3.3 database items: the covering question index (D1), the cached Home ranking (D2) and the page cache size (D3).
//! Made-up users, banks and questions only.
#[path = "common/mod.rs"]
mod dbc;

use rusqlite::{params, Connection};
use std::path::Path;
use xexam_backend::auth::Role;
use xexam_backend::database::schema;
use xexam_backend::database::store::{
    BANK_OF_SQL, PROGRESS_VISIBLE_SQL, RECORD_WRONG_SQL, STUDIED_ADMIN_SQL, STUDIED_USER_SQL,
    WRONG_TOP_SQL,
};
use xexam_backend::database::{NewSession, PasswordChange, Store, UserChange, UserUpdate};
use xexam_backend::models::{Attempt, AttemptKind, AttemptResult, BankAccess, Viewer};

fn raw(p: &Path) -> Connection {
    Connection::open(p).expect("raw open")
}

/// The `detail` column of `EXPLAIN QUERY PLAN`, joined (the queries are given with `?1` bound to 1 where they take one).
fn plan(c: &Connection, sql: &str) -> String {
    let mut st = c
        .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
        .expect("explain");
    let n = st.parameter_count();
    let args: Vec<i64> = vec![1; n];
    let rows = st
        .query_map(rusqlite::params_from_iter(args.iter()), |r| {
            r.get::<_, String>(3)
        })
        .expect("plan rows");
    rows.map(|r| r.expect("detail"))
        .collect::<Vec<_>>()
        .join(" | ")
}

fn put_bank(c: &Connection) -> i64 {
    c.execute(
        "INSERT INTO banks(name, filename, legacy_ids, created_at, updated_at, owner_id) VALUES('Sample bank', 'sample.xlsx', 0, '2026-01-01 10:00', '2026-01-01 10:00', 1)",
        [],
    )
    .expect("bank");
    c.last_insert_rowid()
}

fn put_q(c: &Connection, id: &str, bank: i64) {
    put_q_in(c, id, bank, "S");
}

fn put_q_in(c: &Connection, id: &str, bank: i64, sheet: &str) {
    c.execute(
        "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
         VALUES(?1, ?3, 1, 1, '{}', 1, '2026-01-01 10:00', '2026-01-01 10:00', ?2)",
        params![id, bank, sheet],
    )
    .expect("question");
}

fn add_user(s: &Store, name: &str) -> i64 {
    match s
        .create_user_opts(
            name,
            "placeholder-hash",
            Role::User,
            &BankAccess::Only(Vec::new()),
            false,
            false,
            false,
        )
        .expect("create")
    {
        UserChange::Done(id) => id,
        _ => panic!("user not created"),
    }
}

fn answer(s: &Store, user: i64, qid: &str, correct: bool) {
    s.record_attempt(
        user,
        &Attempt {
            results: vec![AttemptResult {
                id: qid.into(),
                correct,
            }],
            sheets: vec!["S".into()],
            mode: "all".into(),
            seconds: 5,
            kind: AttemptKind::Practice,
            limit: None,
            end: None,
        },
    )
    .expect("record");
}

fn ranking(s: &Store, viewer: i64) -> serde_json::Value {
    s.dashboard_as(&Viewer::admin(viewer)).expect("dashboard")["ranking"].clone()
}

fn top_names(s: &Store) -> Vec<String> {
    ranking(s, 1)["top"]
        .as_array()
        .expect("top")
        .iter()
        .map(|e| e["name"].as_str().expect("name").to_string())
        .collect()
}

// ---------------------------------------------------------------- D1

#[test]
fn covering_index_serves_the_question_lookups() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    drop(dbc::open_fixed(&db));
    let c = raw(&db);
    let covering = "USING COVERING INDEX idx_questions_bank_of";
    for (name, sql) in [
        ("progress scan", PROGRESS_VISIBLE_SQL.to_string()),
        ("bank_of", BANK_OF_SQL.to_string()),
        ("studied user", STUDIED_USER_SQL.to_string()),
        ("studied admin", STUDIED_ADMIN_SQL.to_string()),
        ("record wrong items", RECORD_WRONG_SQL.to_string()),
        ("wrong top", WRONG_TOP_SQL.to_string()),
    ] {
        let p = plan(&c, &sql);
        assert!(p.contains(covering), "{name}: {p}");
    }
    // The boards are built in one pass: the viewer's rows by an index, no sort and no temporary table
    let p = plan(&c, WRONG_TOP_SQL);
    assert!(
        p.contains("SEARCH s USING INDEX") && p.contains("(user_id=?") && !p.contains("TEMP"),
        "{p}"
    );
}

#[test]
fn a_missing_index_is_healed_at_open_and_an_up_to_date_file_stays_identical() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    drop(dbc::open_fixed(&db));
    let names = |p: &Path| -> Vec<String> {
        let c = raw(p);
        let mut st = c
            .prepare("SELECT name FROM sqlite_master WHERE name LIKE 'idx_%' ORDER BY name")
            .expect("prepare");
        let rows = st.query_map([], |r| r.get(0)).expect("rows");
        rows.map(|r| r.expect("name")).collect()
    };
    let before = names(&db);
    assert!(before.contains(&"idx_questions_bank_of".to_string()));
    // up to date: a second open writes nothing
    let bytes = dbc::db_bytes(&db);
    drop(dbc::open_fixed(&db));
    assert_eq!(
        bytes,
        dbc::db_bytes(&db),
        "an open of an up-to-date file writes nothing"
    );
    // each extra index removed on its own is put back by the next open
    for name in schema::V13_EXTRA_INDEX_NAMES {
        raw(&db)
            .execute_batch(&format!("DROP INDEX {name}"))
            .expect("drop");
        assert!(!names(&db).contains(&name.to_string()));
        drop(dbc::open_fixed(&db));
        assert_eq!(names(&db), before, "{name} comes back");
    }
}

#[test]
fn the_name_list_matches_the_index_script() {
    let mut in_script: Vec<&str> = schema::V13_EXTRA_INDEXES
        .split("CREATE INDEX IF NOT EXISTS ")
        .skip(1)
        .map(|rest| rest.split_whitespace().next().expect("name"))
        .collect();
    let mut listed: Vec<&str> = schema::V13_EXTRA_INDEX_NAMES.to_vec();
    in_script.sort_unstable();
    listed.sort_unstable();
    assert_eq!(in_script, listed);
}

// ---------------------------------------------------------------- D3

#[test]
fn the_page_cache_is_32_mib() {
    let dir = dbc::tmp();
    let s = dbc::open_fixed(&dir.path().join("x.db"));
    assert_eq!(s.page_cache_size().expect("cache size"), -32768);
}

// ---------------------------------------------------------------- D2

/// A store with one bank of three questions and two users `ann`, `bob` (the admin is id 1).
fn ranked() -> (tempfile::TempDir, Store, i64, i64) {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    let s = dbc::open_fixed(&db);
    let c = raw(&db);
    let bank = put_bank(&c);
    for q in ["q1", "q2", "q3"] {
        put_q(&c, q, bank);
    }
    let a = add_user(&s, "ann");
    let b = add_user(&s, "bob");
    (dir, s, a, b)
}

#[test]
fn a_save_changes_the_next_ranking_at_once() {
    let (_d, s, a, b) = ranked();
    answer(&s, a, "q1", true);
    assert_eq!(top_names(&s), ["ann"]);
    // the ranking is cached now; bob's saves must show without waiting
    answer(&s, b, "q1", true);
    answer(&s, b, "q2", true);
    let r = ranking(&s, b);
    assert_eq!(r["users"], 2);
    assert_eq!(r["top"][0]["name"], "bob");
    assert_eq!(r["me"]["rank"], 1);
    assert_eq!(r["me"]["answered"], 2);
}

#[test]
fn a_display_name_change_shows_at_once() {
    let (_d, s, a, _b) = ranked();
    answer(&s, a, "q1", true);
    assert_eq!(top_names(&s), ["ann"]);
    s.set_display_name(a, "Annie").expect("name");
    assert_eq!(top_names(&s), ["Annie"]);
}

#[test]
fn disabling_and_deleting_change_the_ranking_at_once() {
    let (_d, s, a, b) = ranked();
    answer(&s, a, "q1", true);
    answer(&s, b, "q1", true);
    answer(&s, b, "q2", true);
    assert_eq!(ranking(&s, 1)["users"], 2);
    let off = UserUpdate {
        disabled: Some(true),
        ..Default::default()
    };
    assert!(matches!(
        s.update_user(1, b, &off).expect("disable"),
        UserChange::Done(_)
    ));
    let r = ranking(&s, 1);
    assert_eq!(r["users"], 1);
    assert_eq!(r["top"][0]["name"], "ann");
    assert!(matches!(
        s.delete_user(1, a).expect("delete"),
        UserChange::Done(_)
    ));
    assert_eq!(ranking(&s, 1)["users"], 0);
}

#[test]
fn a_reset_and_a_delete_of_records_change_the_ranking_at_once() {
    let (_d, s, a, b) = ranked();
    answer(&s, a, "q1", true);
    answer(&s, b, "q1", true);
    assert_eq!(ranking(&s, 1)["users"], 2);
    s.reset_progress(a).expect("reset");
    assert_eq!(ranking(&s, 1)["users"], 1);
    s.delete_all_records(b, true).expect("delete");
    assert_eq!(ranking(&s, 1)["users"], 0);
}

#[test]
fn deleting_a_bank_with_records_changes_the_ranking_at_once() {
    let (_d, s, a, _b) = ranked();
    answer(&s, a, "q1", true);
    assert_eq!(ranking(&s, 1)["users"], 1);
    let banks = s.banks_as(&Viewer::admin(1)).expect("banks");
    let id = banks["banks"]
        .as_array()
        .and_then(|b| b.iter().find(|x| x["name"] == "Sample bank"))
        .and_then(|b| b["id"].as_i64())
        .expect("bank id");
    s.delete_bank(id, true).expect("delete").expect("bank");
    assert_eq!(ranking(&s, 1)["users"], 0);
}

#[test]
fn a_password_change_with_a_display_name_shows_at_once() {
    let (_d, s, a, _b) = ranked();
    answer(&s, a, "q1", true);
    assert_eq!(top_names(&s), ["ann"]);
    let session = NewSession {
        token_hash: "token-hash",
        user_id: a,
        now: 1_000,
        expires_at: 2_000,
        remember: false,
        ip: None,
        ua: None,
        device_id: None,
    };
    let done = s
        .change_own_password_as(a, "placeholder-hash", "new-hash", &session, Some("Annie"))
        .expect("change");
    assert!(matches!(done, PasswordChange::Done { .. }));
    assert_eq!(top_names(&s), ["Annie"]);
}

#[test]
fn a_login_rename_shows_at_once() {
    let (_d, s, a, _b) = ranked();
    answer(&s, a, "q1", true);
    assert_eq!(top_names(&s), ["ann"]);
    let rename = UserUpdate {
        username: Some("anna".into()),
        ..Default::default()
    };
    assert!(matches!(
        s.update_user(1, a, &rename).expect("rename"),
        UserChange::Done(_)
    ));
    assert_eq!(top_names(&s), ["anna"]);
}

#[test]
fn deleting_sheets_with_records_changes_the_ranking_at_once() {
    let (d, s, a, _b) = ranked();
    let c = raw(&d.path().join("x.db"));
    let bank: i64 = c
        .query_row("SELECT id FROM banks WHERE name='Sample bank'", [], |r| {
            r.get(0)
        })
        .expect("bank");
    put_q_in(&c, "t1", bank, "T");
    answer(&s, a, "t1", true);
    assert_eq!(ranking(&s, 1)["users"], 1);
    s.delete_sheets_as(&Viewer::admin(1), bank, &["T".to_string()], true)
        .expect("delete")
        .expect("bank");
    assert_eq!(ranking(&s, 1)["users"], 0);
}

#[test]
fn the_cli_reset_password_re_enables_at_once() {
    let (_d, s, a, _b) = ranked();
    answer(&s, a, "q1", true);
    let off = UserUpdate {
        disabled: Some(true),
        ..Default::default()
    };
    assert!(matches!(
        s.update_user(1, a, &off).expect("disable"),
        UserChange::Done(_)
    ));
    assert_eq!(ranking(&s, 1)["users"], 0);
    s.cli_reset_password("ann", "new-hash")
        .expect("reset")
        .expect("user");
    assert_eq!(top_names(&s), ["ann"]);
}

#[test]
fn writes_from_another_process_or_connection_show_at_once() {
    let (d, s, a, _b) = ranked();
    let db = d.path().join("x.db");
    answer(&s, a, "q1", true);
    assert_eq!(top_names(&s), ["ann"]);
    // a raw connection (no generation bump): seen through PRAGMA data_version, not after the TTL (the clock is pinned)
    raw(&db)
        .execute(
            "UPDATE users SET display_name='Raw' WHERE id=?1",
            params![a],
        )
        .expect("raw");
    assert_eq!(top_names(&s), ["Raw"]);
    // a second store on the same file, like the `reset-password` command run beside the server
    let off = UserUpdate {
        disabled: Some(true),
        ..Default::default()
    };
    assert!(matches!(
        s.update_user(1, a, &off).expect("disable"),
        UserChange::Done(_)
    ));
    assert_eq!(ranking(&s, 1)["users"], 0);
    let cli = dbc::open_fixed(&db);
    cli.cli_reset_password("ann", "new-hash")
        .expect("reset")
        .expect("user");
    drop(cli);
    assert_eq!(top_names(&s), ["Raw"]);
}
