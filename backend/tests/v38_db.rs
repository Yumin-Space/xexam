//! v3.8, main database schema 15: the four new columns of `saved_sessions` and their index. The upgrade from schema 14 (and
//! the two before), its single backup, idempotence, what a v3.7 binary writes into such a file, and that the digests every
//! open page polls are read from indexes. Self-made data only.
#[path = "common/mod.rs"]
mod dbc;

use dbc::{db_bytes, historic, open_fixed, tmp};
use rusqlite::{params, Connection};
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;
use xexam_backend::database::schema::V15_INDEX_NAMES;
use xexam_backend::database::store::{
    ATTEMPT_STAMP_USER_SQL, DAYS_STAMP_USER_SQL, SAVED_STAMP_SQL, STATS_STAMP_USER_SQL,
};
use xexam_backend::database::{backup_now, is_complete_copy, Store};
use xexam_backend::error::DbError;
use xexam_backend::logs::{BufferLayer, LogBuffer};
use xexam_backend::models::{Figure, FigureData};

const TS: &str = "2026-01-02 10:00";
const KEY: &str = "0123456789abcdef0123456789abcdef";
const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

fn text(c: &Connection, sql: &str) -> String {
    c.query_row(sql, [], |r| r.get(0)).expect(sql)
}

fn int(c: &Connection, sql: &str) -> i64 {
    c.query_row(sql, [], |r| r.get(0)).expect(sql)
}

fn master(db: &Path) -> Vec<String> {
    let c = Connection::open(db).expect("open");
    let mut st = c
        .prepare("SELECT type || '|' || name || '|' || COALESCE(sql, '') FROM sqlite_master ORDER BY rowid")
        .expect("prepare");
    let rows = st.query_map([], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

fn backups(home: &Path) -> Vec<String> {
    match std::fs::read_dir(home.join("backups")) {
        Ok(rd) => rd
            .map(|f| f.expect("file").file_name().to_string_lossy().to_string())
            .collect(),
        Err(_) => Vec::new(),
    }
}

/// A schema-`n` file (13 or 14) with a user, a browser and the marker of an unfinished practice, as v3.7 leaves it.
fn with_marker(db: &Path, n: u32) {
    historic(db, n);
    let c = Connection::open(db).expect("open");
    c.execute_batch(&format!(
        "PRAGMA foreign_keys=OFF; \
         INSERT INTO users(id, username, password_hash, role, created_at, password_changed_at) \
           VALUES (1, 'admin', 'x', 'admin', '{TS}', '{TS}'); \
         INSERT INTO devices(id, user_id, cookie_hash, created_at, active_at) VALUES (1, 1, '{HASH}', 1700000000, 1700000000); \
         INSERT INTO saved_sessions(user_id, session_key, device_id, kind, answered, total, started_at, saved_at, remind_at) \
           VALUES (1, '{KEY}', 1, 'practice', 3, 10, 1700000000, 1700000100, 1700010900);"
    ))
    .expect("seed");
}

#[test]
fn schema_14_13_and_12_files_become_what_a_fresh_file_is() {
    let dir = tmp();
    let fresh = dir.path().join("fresh/x.db");
    drop(open_fixed(&fresh));
    for n in [12, 13, 14] {
        let db = dir.path().join(format!("empty{n}/x.db"));
        historic(&db, n);
        drop(open_fixed(&db));
        assert_eq!(master(&db), master(&fresh), "from {n}, SQL text included");
        assert!(
            backups(db.parent().expect("dir")).is_empty(),
            "nothing to protect"
        );
    }
    let c = Connection::open(&fresh).expect("open");
    assert_eq!(text(&c, "SELECT value FROM meta WHERE key='schema'"), "16");
    let columns: Vec<(String, String, i64, Option<String>)> = c
        .prepare("SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('saved_sessions') WHERE cid >= 11 ORDER BY cid")
        .expect("prepare")
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .expect("query")
        .map(|r| r.expect("row"))
        .collect();
    let col = |n: &str, t: &str, nn: i64, d: Option<&str>| {
        (n.to_string(), t.to_string(), nn, d.map(str::to_string))
    };
    assert_eq!(
        columns,
        vec![
            col("rev", "INTEGER", 1, Some("0")),
            col("state", "TEXT", 0, None),
            col("ended", "TEXT", 0, None),
            col("ended_at", "INTEGER", 0, None),
        ]
    );
}

#[test]
fn a_file_with_data_gets_one_backup_and_keeps_its_markers() {
    let dir = tmp();
    for n in [13, 14] {
        let home = dir.path().join(format!("from{n}"));
        let db = home.join("x.db");
        with_marker(&db, n);
        drop(open_fixed(&db));
        let found = backups(&home);
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(
            found[0].starts_with(&format!("xexam-schema{n}-")) && found[0].ends_with(".db"),
            "{found:?}"
        );
        let old = Connection::open(home.join("backups").join(&found[0])).expect("backup");
        assert_eq!(
            text(&old, "SELECT value FROM meta WHERE key='schema'"),
            n.to_string()
        );
        let c = Connection::open(&db).expect("open");
        assert_eq!(
            text(
                &c,
                "SELECT group_concat(detail) FROM activity_log WHERE action='system.migrate'"
            ),
            format!(r#"{{"from":{n},"to":16}}"#)
        );
        // The marker is one of a v3.7 page: no state yet, not ended, the reminder still set
        assert_eq!(
            int(
                &c,
                "SELECT COUNT(*) FROM saved_sessions WHERE answered=3 AND remind_at=1700010900 AND rev=0 \
                 AND state IS NULL AND ended IS NULL AND ended_at IS NULL"
            ),
            1
        );
        assert_eq!(
            c.prepare("PRAGMA foreign_key_check")
                .expect("prepare")
                .query_map([], |r| r.get::<_, String>(0))
                .expect("query")
                .count(),
            0
        );
        drop(c);
        let before = db_bytes(&db);
        drop(open_fixed(&db));
        assert_eq!(db_bytes(&db), before, "a second open writes nothing");
        assert_eq!(backups(&home).len(), 1);
    }
}

#[test]
fn the_new_checks_reject_bad_values() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    drop(open_fixed(&db));
    let c = Connection::open(&db).expect("open");
    c.execute(
        "INSERT INTO saved_sessions(user_id, session_key, kind, answered, total, started_at, saved_at) VALUES (1, ?1, 'practice', 0, 1, 1, 1)",
        [KEY],
    )
    .expect("a v3.7 row");
    for bad in ["rev=-1", "rev=NULL", "ended='gone'", "ended=''"] {
        assert!(
            c.execute(&format!("UPDATE saved_sessions SET {bad}"), [])
                .is_err(),
            "{bad}"
        );
    }
    for good in ["rev=7", "ended='finished'", "ended='discarded'"] {
        c.execute(&format!("UPDATE saved_sessions SET {good}"), [])
            .expect(good);
    }
}

/// After a rollback v3.7 opens the file unchanged and runs its own statements on it; back on v3.8 nothing is lost.
#[test]
fn a_v37_binary_can_go_on_with_the_file() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    with_marker(&db, 14);
    drop(open_fixed(&db));
    let c = Connection::open(&db).expect("open");
    c.execute_batch("PRAGMA foreign_keys=ON").expect("fk on");
    let state = r#"{"v":1,"ids":["q1"],"answers":{"q1":["A"]}}"#;
    c.execute("UPDATE saved_sessions SET rev=4, state=?1", [state])
        .expect("state");
    // The full write of v3.7 for the same session, and one for a new session
    let write = "INSERT INTO saved_sessions(user_id, session_key, device_id, kind, answered, total, started_at, time_left, saved_at, remind_at, reminders) \
         VALUES (1, ?1, 1, 'practice', ?2, 10, 1700000000, NULL, ?3, ?3 + 10800, 0) \
         ON CONFLICT(user_id, session_key) DO UPDATE SET device_id=excluded.device_id, kind=excluded.kind, \
         answered=excluded.answered, total=excluded.total, started_at=excluded.started_at, \
         time_left=excluded.time_left, saved_at=excluded.saved_at, remind_at=excluded.remind_at, reminders=0";
    c.execute(write, params![KEY, 5, 1_700_005_000])
        .expect("same session");
    let other = "fedcba9876543210fedcba9876543210";
    c.execute(write, params![other, 1, 1_700_006_000])
        .expect("new session");
    drop(c);
    let before = db_bytes(&db);
    drop(open_fixed(&db));
    assert_eq!(db_bytes(&db), before, "back on v3.8: nothing to fix");
    let c = Connection::open(&db).expect("open");
    assert_eq!(
        text(
            &c,
            "SELECT rev || ' ' || answered || ' ' || state FROM saved_sessions WHERE rev > 0"
        ),
        format!("4 5 {state}")
    );
    assert_eq!(
        int(
            &c,
            "SELECT COUNT(*) FROM saved_sessions WHERE rev=0 AND state IS NULL AND ended IS NULL"
        ),
        1
    );
    // What v3.7 runs when the session is submitted and when a user is deleted
    c.execute_batch(
        "PRAGMA foreign_keys=ON; DELETE FROM saved_sessions WHERE user_id=1; DELETE FROM devices WHERE user_id=1;",
    )
    .expect("v3.7 deletes");
}

/// Every open page asks for the digests every 20 seconds: 500 records and 3000 questions with statistics must not matter.
/// The time is printed (`--nocapture`); the test itself pins the query plans, which do not depend on the computer.
#[test]
fn the_polled_digests_read_indexes_only() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    let s = open_fixed(&db);
    {
        let mut c = Connection::open(&db).expect("open");
        let tx = c.transaction().expect("tx");
        for i in 0..500 {
            tx.execute(
                "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, user_id, kind, session_key, started_at) \
                 VALUES(?1, '[\"Soup\"]', 'all', 60, 40, 67, 900, 1, 'practice', ?2, 1700000000)",
                params![TS, format!("{:032x}", i + 1_000)],
            )
            .expect("attempt");
        }
        for i in 0..3_000 {
            tx.execute(
                "INSERT INTO user_stats(user_id, question_id, attempts, correct, wrong, streak, last, at) VALUES(1, ?1, 3, 2, 1, 1, 1, ?2)",
                params![format!("{i:012x}"), TS],
            )
            .expect("stats");
        }
        // Five unfinished sessions of 60 KB and 200 ended ones
        let state = format!(
            r#"{{"v":1,"ids":["q1"],"answers":{{}},"sheets":["{}"]}}"#,
            "x".repeat(60_000)
        );
        for i in 0..205 {
            let open = i < 5;
            tx.execute(
                "INSERT INTO saved_sessions(user_id, session_key, kind, answered, total, started_at, saved_at, rev, state, ended, ended_at) \
                 VALUES(1, ?1, 'practice', 0, 1, 1700000000, 1700000000, 3, ?2, ?3, ?4)",
                params![
                    format!("{i:032x}"),
                    open.then_some(&state),
                    (!open).then_some("finished"),
                    (!open).then_some(1_700_000_000_i64)
                ],
            )
            .expect("session");
        }
        for (k, v) in [
            ("theme", "\"dark\""),
            ("uiLang", "\"en\""),
            ("push", "true"),
        ] {
            tx.execute(
                "INSERT INTO user_settings(user_id, key, value) VALUES(1, ?1, ?2)",
                [k, v],
            )
            .expect("setting");
        }
        tx.commit().expect("commit");
    }
    let stamps = s.account_stamps(1).expect("stamps");
    for digest in [&stamps.saved, &stamps.study, &stamps.prefs] {
        assert_eq!(digest.len(), 32, "{stamps:?}");
    }
    let started = Instant::now();
    for _ in 0..200 {
        assert_eq!(s.account_stamps(1).expect("stamps"), stamps);
    }
    println!("the three digests: {:?} per call", started.elapsed() / 200);

    let c = Connection::open(&db).expect("open");
    let plan = |sql: &str| -> String {
        c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .expect(sql)
            .query_map([1], |r| r.get::<_, String>(3))
            .expect("plan")
            .map(|r| r.expect("row"))
            .collect::<Vec<_>>()
            .join(" / ")
    };
    let p = plan(SAVED_STAMP_SQL);
    assert!(
        p.contains("idx_saved_sessions_open") && p.contains("idx_attempts_session"),
        "{p}"
    );
    assert!(!p.contains("SCAN") && !p.contains("TEMP B-TREE"), "{p}");
    // The row itself (with its large state) is never read: no column comes from the table's own cursor
    let mut st = c
        .prepare(&format!("EXPLAIN {SAVED_STAMP_SQL}"))
        .expect("explain");
    // (opcode, cursor, second operand)
    let ops: Vec<(String, i64, i64)> = st
        .query_map([1], |r| Ok((r.get(1)?, r.get(2)?, r.get(3)?)))
        .expect("ops")
        .map(|r| r.expect("op"))
        .collect();
    let table_root = int(
        &c,
        "SELECT rootpage FROM sqlite_master WHERE name='saved_sessions'",
    );
    let table_cursor = ops
        .iter()
        .find(|(op, _, root)| op == "OpenRead" && *root == table_root)
        .map(|(_, cursor, _)| *cursor);
    assert!(
        !ops.iter()
            .any(|(op, cursor, _)| op == "Column" && Some(*cursor) == table_cursor),
        "{ops:?}"
    );
    let p = plan(ATTEMPT_STAMP_USER_SQL);
    assert!(p.contains("COVERING INDEX idx_attempts_user"), "{p}");
    let p = plan(DAYS_STAMP_USER_SQL);
    assert!(p.contains("SEARCH study_days USING PRIMARY KEY"), "{p}");
    let p = plan(STATS_STAMP_USER_SQL);
    assert!(p.contains("COVERING INDEX idx_user_stats_totals"), "{p}");
}

// ---------------------------------------------------------------- the indexes

#[test]
fn the_questions_of_a_bank_come_in_order_without_a_sort() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    drop(open_fixed(&db));
    let c = Connection::open(&db).expect("open");
    let plan = |sql: &str| -> String {
        let mut st = c
            .prepare(&format!("EXPLAIN QUERY PLAN {sql}"))
            .expect("prepare");
        let rows = st.query_map([], |r| r.get::<_, String>(3)).expect("plan");
        rows.map(|r| r.expect("row"))
            .collect::<Vec<_>>()
            .join(" / ")
    };
    for sql in [
        // the download, and the library of a plain user
        "SELECT sheet, row_no, data FROM questions WHERE bank_id=1 AND active=1 ORDER BY seq",
        "SELECT id, sheet, row_no, data, active, bank_id FROM questions WHERE active=1 AND bank_id IN \
         (SELECT value FROM json_each('[1,2]')) ORDER BY bank_id, seq",
    ] {
        let p = plan(sql);
        assert!(
            p.contains("idx_questions_bank ") && !p.contains("ORDER BY"),
            "{p}"
        );
    }
    let p = plan("SELECT user_id, SUM(attempts), SUM(correct) FROM user_stats GROUP BY user_id");
    assert!(p.contains("COVERING INDEX idx_user_stats_totals"), "{p}");
}

#[test]
fn a_schema_15_file_without_the_new_indexes_gets_them() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    drop(open_fixed(&db));
    // (an index that is built again comes after the objects of later schemas)
    let sorted = |db: &Path| {
        let mut all = master(db);
        all.sort();
        all
    };
    let whole = sorted(&db);
    let mut damage: Vec<String> = V15_INDEX_NAMES
        .iter()
        .map(|name| format!("DROP INDEX {name}"))
        .collect();
    damage.push(
        "DROP INDEX idx_questions_bank; CREATE INDEX idx_questions_bank ON questions(bank_id, active)".into(),
    );
    for broken in &damage {
        Connection::open(&db)
            .expect("open")
            .execute_batch(broken)
            .expect(broken);
        assert_ne!(sorted(&db), whole, "{broken}");
        drop(open_fixed(&db));
        assert_eq!(sorted(&db), whole, "{broken}");
    }
}

// ---------------------------------------------------------------- room on the disk

#[test]
fn the_wal_file_shrinks_again_after_a_large_write() {
    let dir = tmp();
    let db = dir.path().join("x.db");
    let s = open_fixed(&db);
    let mut q = dbc::single("A", "a1", "Made up?", 2);
    q.figures = (0..25)
        .map(|i| Figure {
            at: "stem".into(),
            lang: "en".into(),
            hash: format!("{i:032x}"),
            w: 100,
            h: 100,
            alt: String::new(),
            data: Some(Arc::new(FigureData {
                mime: "image/png",
                bytes: vec![7; 1_000_000],
            })),
        })
        .collect();
    s.apply_import("a.xlsx", &[dbc::sheet("A", 1)], &[q])
        .expect("import");
    let wal = dir.path().join("x.db-wal");
    let size = || std::fs::metadata(&wal).expect("wal").len();
    assert!(size() > 25_000_000, "{}", size());
    for theme in ["dark", "light", "dark"] {
        s.update_settings(1, &[("theme".into(), theme.into())])
            .expect("a small write");
    }
    assert!(size() <= 16 * 1024 * 1024, "{}", size());
}

// ---------------------------------------------------------------- copies

#[test]
fn a_copy_that_was_cut_off_is_cleaned_up_and_foreign_files_stay() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    with_marker(&db, 14);
    let b = dir.path().join("backups");
    std::fs::create_dir_all(b.join("xexam-schema14-20260101-000009.db.unfinished")).expect("dir");
    for name in [
        "xexam-schema13-20260101-000000.db.unfinished",
        "xexam-schema14-20260101-000000-2.db.unfinished",
        "xexam-schema14-20260101-000000-2.db.unfinished-journal",
        "xexam-schema14-20260101-000000.db.part",
        "xexam-schema-mine.db.unfinished",
        "xexam-manual-20260101-000000.db.unfinished",
        "notes.unfinished",
    ] {
        std::fs::write(b.join(name), [0; 4096]).expect("write");
    }
    let s = open_fixed(&db);
    let copy = s.migration_backup().expect("copy").to_path_buf();
    drop(s);
    let mut left = backups(dir.path());
    left.retain(|n| *n != copy.file_name().expect("name").to_string_lossy());
    left.sort();
    assert_eq!(
        left,
        [
            "notes.unfinished",
            "xexam-manual-20260101-000000.db.unfinished",
            "xexam-schema-mine.db.unfinished",
            "xexam-schema14-20260101-000000.db.part",
            "xexam-schema14-20260101-000009.db.unfinished",
        ]
    );
    assert!(is_complete_copy(&copy));
}

/// The copy of a large file takes minutes: the log says what is going on before it starts. Not for a file without data.
#[test]
fn the_log_names_the_copy_before_it_starts() {
    use tracing_subscriber::layer::SubscriberExt;
    let lines_of = |db: &Path| -> Vec<String> {
        // While there is only one subscriber, tracing asks the thread that comes to a log line first whether anybody wants
        // it, and remembers the answer: another test's thread, which has none, would switch the line off for this one too.
        // With a second one alive it asks all of them
        let _second = tracing::Dispatch::new(tracing_subscriber::registry());
        let lines = Arc::new(LogBuffer::new(20));
        let subscriber = tracing_subscriber::registry().with(BufferLayer::new(lines.clone()));
        tracing::subscriber::with_default(subscriber, || {
            let _ = Store::open_with_clock(db, dbc::fixed(dbc::FIXED_NOW));
        });
        let all = lines.since(None).lines;
        all.iter()
            .map(|l| l.message.clone())
            .filter(|m| m.starts_with("Upgrading the database"))
            .collect()
    };
    let dir = tmp();
    let db = dir.path().join("a/xexam.db");
    with_marker(&db, 14);
    // The folder of the copies cannot be used: the copy never gets written, but the line is there only when it starts
    std::fs::write(dir.path().join("a/backups"), "in the way").expect("file");
    assert!(lines_of(&db).is_empty());
    std::fs::remove_file(dir.path().join("a/backups")).expect("remove");
    let said = lines_of(&db);
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(said[0].contains("from schema 14 to 16"), "{said:?}");
    assert!(lines_of(&db).is_empty(), "already upgraded");
    let empty = dir.path().join("b/xexam.db");
    historic(&empty, 14);
    assert!(lines_of(&empty).is_empty(), "no copy, no line");
}

#[test]
fn a_failure_in_the_newest_step_says_that_nothing_was_changed() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    with_marker(&db, 14);
    Connection::open(&db)
        .expect("open")
        .execute_batch("CREATE TABLE idx_user_stats_totals(x)")
        .expect("in the way");
    let before = db_bytes(&db);
    let Err(e) = Store::open_with_clock(&db, dbc::fixed(dbc::FIXED_NOW)) else {
        panic!("the upgrade must stop")
    };
    assert!(matches!(e, DbError::Migration(_)), "{e}");
    assert!(
        e.to_string().starts_with("the database upgrade stopped ("),
        "{e}"
    );
    assert_eq!(db_bytes(&db), before);
    assert_eq!(backups(dir.path()).len(), 1);
}

#[test]
fn a_manual_copy_holds_the_last_commit_and_is_never_upgraded() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    assert!(backup_now(&db).is_err());
    assert!(!db.exists(), "nothing is created");
    // in use, the last change still in the -wal file
    let s = open_fixed(&db);
    s.update_settings(1, &[("theme".into(), "dark".into())])
        .expect("write");
    let copy = backup_now(&db).expect("copy");
    let name = copy
        .file_name()
        .expect("name")
        .to_string_lossy()
        .to_string();
    assert!(
        name.starts_with("xexam-manual-") && name.ends_with(".db"),
        "{name}"
    );
    let c = Connection::open(&copy).expect("open the copy");
    assert_eq!(
        text(&c, "SELECT value FROM user_settings WHERE key='theme'"),
        "\"dark\""
    );
    assert_eq!(text(&c, "PRAGMA integrity_check"), "ok");
    let second = backup_now(&db).expect("another copy");
    assert_ne!(second, copy, "never overwritten");
    drop(s);
    // a database of an older version
    let old = dir.path().join("old/xexam.db");
    with_marker(&old, 14);
    let before = db_bytes(&old);
    let copy = backup_now(&old).expect("copy");
    assert_eq!(db_bytes(&old), before);
    let c = Connection::open(&copy).expect("open the copy");
    assert_eq!(text(&c, "SELECT value FROM meta WHERE key='schema'"), "14");
}
