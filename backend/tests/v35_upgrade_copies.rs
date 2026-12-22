//! v3.5 (DB-2): a database upgrade that keeps failing (a container that restarts after every failure) keeps ONE copy of the
//! database, not one per start, and a copy that could not be finished leaves no file behind. Self-made data only.
#[path = "common/mod.rs"]
mod dbc;

use dbc::{db_bytes, historic, open_fixed, tmp};
use rusqlite::{params, Connection};
use std::path::{Path, PathBuf};
use xexam_backend::database::Store;
use xexam_backend::error::DbError;

const TS: &str = "2026-01-02 10:00";

fn raw(p: &Path) -> Connection {
    let c = Connection::open(p).expect("raw open");
    c.execute_batch("PRAGMA foreign_keys=OFF").expect("fk off");
    c
}

fn backups(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = match std::fs::read_dir(dir.join("backups")) {
        Ok(rd) => rd.map(|e| e.expect("entry").path()).collect(),
        Err(_) => Vec::new(),
    };
    v.sort();
    v
}

fn open_error(db: &Path) -> DbError {
    match Store::open_with_clock(db, dbc::fixed(dbc::FIXED_NOW)) {
        Err(e) => e,
        Ok(_) => panic!("the upgrade must stop"),
    }
}

/// A schema-10 file with one user, one bank and `n` questions.
fn v10(db: &Path, n: i64) {
    historic(db, 10);
    let c = raw(db);
    c.execute_batch(&format!(
        "INSERT INTO users(id, username, password_hash, role, created_at, password_changed_at, new_banks) \
           VALUES (1, 'admin', 'h', 'admin', '{TS}', '{TS}', 1); \
         INSERT INTO banks(id, name, filename, legacy_ids, created_at, updated_at, owner_id) \
           VALUES (1, 'A', 'a.xlsx', 1, '{TS}', '{TS}', 1); \
         INSERT INTO meta(key, value) VALUES ('banks_known', '1'), ('users_known', '1');"
    ))
    .expect("seed");
    let data = format!(
        r#"{{"kind": "single", "stem": "{}"}}"#,
        "Made up? ".repeat(40)
    );
    c.execute_batch("BEGIN").expect("begin");
    for i in 0..n {
        c.execute(
            "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
             VALUES (?1, 'Cooking', ?2, ?2, ?3, 1, ?4, ?4, 1)",
            params![format!("q{i}"), i, data, TS],
        )
        .expect("question");
    }
    c.execute_batch("COMMIT").expect("commit");
}

#[test]
fn a_restart_loop_keeps_the_first_copy_only() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    v10(&db, 3);
    raw(&db)
        .execute_batch("ALTER TABLE questions ADD COLUMN extra TEXT")
        .expect("break it");
    let before = db_bytes(&db);
    let mut first: Option<(PathBuf, Vec<u8>)> = None;
    for start in 1..=4 {
        let e = open_error(&db);
        assert!(matches!(e, DbError::Migration(_)), "{e}");
        assert_eq!(db_bytes(&db), before, "start {start}");
        let found = backups(dir.path());
        assert_eq!(found.len(), 1, "start {start}: {found:?}");
        let copy = (
            found[0].clone(),
            std::fs::read(&found[0]).expect("read the copy"),
        );
        match &first {
            None => first = Some(copy),
            Some(f) => assert!(*f == copy, "start {start}: the first copy stays as it was"),
        }
    }
    // repaired: the upgrade works, and its own copy stays next to the first one
    raw(&db)
        .execute_batch("ALTER TABLE questions DROP COLUMN extra")
        .expect("repair");
    let s = open_fixed(&db);
    let copy = s.migration_backup().expect("a copy").to_path_buf();
    drop(s);
    let found = backups(dir.path());
    assert_eq!(found.len(), 2, "{found:?}");
    assert!(found.contains(&copy));
}

/// Files that are no copy of this state do not count: another schema, an empty or an unfinished file, another name.
#[test]
fn only_a_complete_copy_of_the_same_schema_replaces_the_new_one() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    v10(&db, 3);
    raw(&db)
        .execute_batch("ALTER TABLE questions ADD COLUMN extra TEXT")
        .expect("break it");
    let whole = std::fs::read(&db).expect("read");
    let b = dir.path().join("backups");
    std::fs::create_dir_all(&b).expect("dir");
    let others = [
        ("xexam-schema1-20260101-000000.db", whole.as_slice()),
        ("xexam-schema9-20260101-000000.db", whole.as_slice()),
        ("xexam-schema10-20260101-000000.db", &[][..]),
        (
            "xexam-schema10-20260101-000001.db",
            whole.get(..whole.len() / 2).expect("half"),
        ),
        ("xexam-schema10-20260101-000002.db.part", whole.as_slice()),
        ("my-xexam-schema10-20260101-000003.db", whole.as_slice()),
    ];
    for (name, body) in others {
        std::fs::write(b.join(name), body).expect("write");
    }
    open_error(&db);
    assert_eq!(backups(dir.path()).len(), others.len() + 1);
    // the next start finds the copy of the first one
    open_error(&db);
    assert_eq!(backups(dir.path()).len(), others.len() + 1);
    for (name, body) in others {
        assert_eq!(std::fs::read(b.join(name)).expect("read"), body, "{name}");
    }
}

/// `VACUUM INTO` that stops half-way (here at a damaged page) leaves no file.
#[test]
fn an_unfinished_copy_is_removed() {
    let dir = tmp();
    let db = dir.path().join("xexam.db");
    v10(&db, 2_000);
    let page: usize = raw(&db)
        .query_row("PRAGMA page_size", [], |r| r.get::<_, i64>(0))
        .map(|n| usize::try_from(n).expect("size"))
        .expect("page size");
    let mut bytes = std::fs::read(&db).expect("read");
    let last = bytes.len() / page * 3 / 4;
    bytes[last * page..(last + 1) * page].fill(0xFF);
    std::fs::write(&db, &bytes).expect("damage");
    for _ in 0..2 {
        let e = open_error(&db);
        assert!(matches!(e, DbError::Backup(_)), "{e}");
        assert!(e.to_string().contains("VACUUM INTO"), "{e}");
        assert_eq!(backups(dir.path()), Vec::<PathBuf>::new());
    }
}
