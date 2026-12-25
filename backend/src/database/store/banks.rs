//! Question banks (v0.5): one bank = one imported workbook.
//!
//! - The legacy bank (`legacy_ids=1`) holds the data from before v0.5 and is the target of uploads without `X-Bank-Target`; its
//!   question ids are the parser ids, unchanged, so old stats / wrong notebook / history stay linked.
//! - Every other bank uses bank-scoped ids ([`scoped_id`]), so the same workbook can be imported as two independent banks.
//! - `GET /api/banks` ([`Store::banks`]) and `POST /api/banks/delete` ([`Store::delete_bank`]).
//!
//! v0.6.5 (schema v4): who may see and manage a bank.
//! - Every bank has an owner (`banks.owner_id`): the user who imported it as a new bank (the first administrator for banks from
//!   before v0.6.5 and for banks created without a signed-in user, such as by the `import` command).
//! - [`viewer_of`] builds the [`Viewer`] of a request: administrators see and manage every bank; a plain user sees the banks
//!   listed in `user_banks`, plus, while they hold the "can manage question banks" permission, the banks they own; a bank
//!   manager may update and delete only the banks they own.
//! - v0.7: "include banks imported later" (`users.new_banks`): whenever a bank is created ([`insert_bank`], every path that
//!   inserts a `banks` row), the same transaction adds a `user_banks` row for every user with the flag on. Existing banks are
//!   never added by the flag, and unticking one bank removes only that bank's row.
//! - v1.1: AI-generated banks (`banks.ai_job` / `banks.ai_meta`, schema v7; see `ai_gen`). They are banks like any other for
//!   access (the same `user_banks` rows, shared to the "include banks imported later" users while `AI_BANKS_AUTO_SHARE`), but
//!   an Excel import into one is refused ([`DbError::AiBank`]) and the bank list names their source ([`ai_summary`]).
//! - The `*_as` methods take that viewer: the bank list is limited to the visible banks, and deleting a bank checks the owner
//!   inside the same transaction as the delete ([`DbError::NotBankOwner`] = nothing written).
use super::records::{recount_attempt, snapshot_ids};
use super::{days, run_tx, users, Store, IN_CHUNK};
use crate::error::DbError;
use crate::models::{figure_mime, BankScope, DeletedBank, FigureData, Question, Viewer};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::Arc;

/// Name of a legacy bank whose workbook name is unknown (no import row).
pub const FALLBACK_BANK_NAME: &str = "Question bank";

/// A row of `banks`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct BankRow {
    pub id: i64,
    pub name: String,
    pub filename: String,
    pub legacy: bool,
    pub created_at: String,
    pub updated_at: String,
}

const BANK_COLUMNS: &str = "id, name, filename, legacy_ids, created_at, updated_at";

// v3.1 (E.1): the per-user filters are two statements, not `?1 IS NULL OR user_id=?1`, so the one-user form can use its index.
// Public (re-exported by `categories`) so the query-plan test can run the very texts the code runs.
/// Every attempt's bank snapshot (administrators).
pub const ATTEMPT_BANKS_ALL_SQL: &str = "SELECT banks FROM attempts";
/// One user's attempt bank snapshots (`?1` = user id).
pub const ATTEMPT_BANKS_USER_SQL: &str = "SELECT banks FROM attempts WHERE user_id=?1";
/// Attempt count and last id (administrators).
pub const ATTEMPT_STAMP_ALL_SQL: &str = "SELECT COUNT(*), COALESCE(MAX(id), 0) FROM attempts";
/// Attempt count and last id of one user (`?1`).
pub const ATTEMPT_STAMP_USER_SQL: &str =
    "SELECT COUNT(*), COALESCE(MAX(id), 0) FROM attempts WHERE user_id=?1";
/// Statistics rows and attempts sum (administrators).
pub const STATS_STAMP_ALL_SQL: &str = "SELECT COUNT(*), COALESCE(SUM(attempts), 0) FROM user_stats";
/// Statistics rows and attempts sum of one user (`?1`).
pub const STATS_STAMP_USER_SQL: &str =
    "SELECT COUNT(*), COALESCE(SUM(attempts), 0) FROM user_stats WHERE user_id=?1";
/// Attempt ids with their bank snapshots (administrators), used by the bank delete.
pub const ATTEMPT_IDS_ALL_SQL: &str = "SELECT id, banks FROM attempts";
/// The same for one user (`?1`).
pub const ATTEMPT_IDS_USER_SQL: &str = "SELECT id, banks FROM attempts WHERE user_id=?1";

/// Studied questions per bank, any user (administrators): `CROSS JOIN` + `INDEXED BY` keep the planner on the covering index.
pub const STUDIED_ADMIN_SQL: &str = "SELECT q.bank_id, COUNT(*) FROM (SELECT DISTINCT question_id FROM user_stats) s CROSS JOIN questions q INDEXED BY idx_questions_bank_of ON q.id = s.question_id WHERE q.bank_id IS NOT NULL GROUP BY q.bank_id";
/// Studied questions per bank of one user (`?1`).
pub const STUDIED_USER_SQL: &str = "SELECT q.bank_id, COUNT(*) FROM user_stats s JOIN questions q ON q.id = s.question_id WHERE s.user_id=?1 AND q.bank_id IS NOT NULL GROUP BY q.bank_id";

fn bank_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<BankRow> {
    Ok(BankRow {
        id: r.get(0)?,
        name: r.get(1)?,
        filename: r.get(2)?,
        legacy: r.get::<_, i64>(3)? != 0,
        created_at: r.get(4)?,
        updated_at: r.get(5)?,
    })
}

/// Question id inside a non-legacy bank: the first 12 hex digits of `sha1("xexam-bank:{bank_id}\n{parser_id}")`.
pub fn scoped_id(bank_id: i64, parser_id: &str) -> String {
    let digest = Sha1::digest(format!("xexam-bank:{bank_id}\n{parser_id}").as_bytes());
    let mut out = String::with_capacity(12);
    for b in digest.iter().take(6) {
        let _ = write!(out, "{b:02x}");
    }
    out
}

/// The questions with the ids they have in `bank`: unchanged for the legacy bank and for a bank that does not exist yet
/// (nothing to compare against), bank-scoped otherwise.
pub(super) fn scoped_questions<'a>(
    bank: Option<&BankRow>,
    questions: &'a [Question],
) -> Cow<'a, [Question]> {
    match bank {
        Some(b) if !b.legacy => Cow::Owned(
            questions
                .iter()
                .map(|q| {
                    let mut q = q.clone();
                    q.id = scoped_id(b.id, &q.id);
                    q
                })
                .collect(),
        ),
        _ => Cow::Borrowed(questions),
    }
}

pub(super) fn legacy_bank(c: &Connection) -> Result<Option<BankRow>, DbError> {
    Ok(c.query_row(
        &format!("SELECT {BANK_COLUMNS} FROM banks WHERE legacy_ids=1 ORDER BY id LIMIT 1"),
        [],
        bank_row,
    )
    .optional()?)
}

pub(super) fn bank_by_id(c: &Connection, id: i64) -> Result<Option<BankRow>, DbError> {
    Ok(c.query_row(
        &format!("SELECT {BANK_COLUMNS} FROM banks WHERE id=?1"),
        params![id],
        bank_row,
    )
    .optional()?)
}

/// The upload file name without a trailing `.xlsx` (case-insensitive); the whole name if that leaves nothing.
pub(super) fn name_from_filename(filename: &str) -> String {
    let n = filename.len();
    let stem = match filename.get(n.saturating_sub(5)..) {
        Some(ext) if n >= 5 && ext.eq_ignore_ascii_case(".xlsx") => filename.get(..n - 5),
        _ => None,
    };
    match stem {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => filename.to_string(),
    }
}

/// `base`, or `base (2)`, `base (3)`, … — the first one no other bank uses.
pub(super) fn unique_name(c: &Connection, base: &str) -> Result<String, DbError> {
    let taken: HashSet<String> = {
        let mut st = c.prepare("SELECT name FROM banks")?;
        let rows = st.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut name = base.to_string();
    let mut n = 2u64;
    while taken.contains(&name) {
        name = format!("{base} ({n})");
        n += 1;
    }
    Ok(name)
}

/// Who gets a `user_banks` row for a bank that was just created ([`insert_bank`]). Every variant records the bank as known
/// to this version (`note_known_banks`), otherwise the next open's rollback fix-up would share it anyway.
#[derive(Debug, Clone, Copy)]
pub(super) enum NewBankShare<'a> {
    /// Every user with "include banks imported later" (an import: v0.7 behaviour)
    All,
    /// Only the "include later" users who can see every one of these (source) banks (an AI bank while
    /// `AI_BANKS_AUTO_SHARE`); an empty list shares with nobody
    Visible(&'a [i64]),
    /// Nobody (an AI bank while `AI_BANKS_AUTO_SHARE` is off)
    Nobody,
}

/// Inserts a bank row (inside the caller's transaction). Every bank this version creates goes through here: the users in
/// `share` get it at once ([`bank_created`]).
pub(super) fn insert_bank(
    c: &Connection,
    name: &str,
    filename: &str,
    legacy: bool,
    created_at: &str,
    updated_at: &str,
    share: NewBankShare<'_>,
) -> Result<i64, DbError> {
    c.execute(
        "INSERT INTO banks(name, filename, legacy_ids, created_at, updated_at) VALUES(?1,?2,?3,?4,?5)",
        params![name, filename, i64::from(legacy), created_at, updated_at],
    )?;
    let id = c.last_insert_rowid();
    bank_created(c, id, share)?;
    Ok(id)
}

/// The `meta` key holding the highest bank id that this version (v0.7 or later) knows about. A bank with a higher id was
/// created by an older binary after a rollback, which does not add it for the users with "include banks imported later":
/// the fix-up on open does (see `migrate.rs`).
pub(super) const KNOWN_BANKS_KEY: &str = "banks_known";

/// Records the highest bank id as known to this version (inside the caller's transaction). Bank ids are never reused
/// (`AUTOINCREMENT`), so every bank an older binary creates later has a higher id.
pub(super) fn note_known_banks(c: &Connection) -> Result<(), DbError> {
    c.execute(
        "INSERT INTO meta(key, value) SELECT ?1, CAST(COALESCE(MAX(id), 0) AS TEXT) FROM banks \
         WHERE 1 ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![KNOWN_BANKS_KEY],
    )?;
    Ok(())
}

/// A bank was just created (inside the same transaction): the users in `share` get a `user_banks` row for it (`All`: every
/// user with "include banks imported later", `new_banks = 1`; `Visible`: those of them who can see every source bank, the
/// rule of `viewer_of`; `Nobody`: none), and the bank is known to this version. Nothing happens while the users table does
/// not exist yet (the v1 → v2 step of a migration creates the legacy bank before the v3 step adds users; the v4 step then
/// gives every user every bank).
fn bank_created(c: &Connection, id: i64, share: NewBankShare<'_>) -> Result<(), DbError> {
    let has_flag: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='new_banks')",
        [],
        |r| r.get(0),
    )?;
    if !has_flag {
        return Ok(());
    }
    match share {
        NewBankShare::All => {
            c.execute(
                "INSERT OR IGNORE INTO user_banks(user_id, bank_id) SELECT id, ?1 FROM users WHERE new_banks <> 0",
                params![id],
            )?;
        }
        NewBankShare::Visible(from) if !from.is_empty() => {
            // A user is given the bank only when every source bank is visible to them (administrators, a `user_banks` row,
            // or a bank they own while they may manage banks): a bank manager assigned a restricted bank must not spread
            // questions derived from it to people who cannot see it
            c.execute(
                "INSERT OR IGNORE INTO user_banks(user_id, bank_id) \
                 SELECT u.id, ?1 FROM users u \
                 WHERE u.new_banks <> 0 \
                   AND NOT EXISTS (SELECT 1 FROM json_each(?2) f WHERE NOT ( \
                         u.role = 'admin' \
                      OR EXISTS (SELECT 1 FROM user_banks ub WHERE ub.user_id = u.id AND ub.bank_id = f.value) \
                      OR (u.can_manage_banks <> 0 AND EXISTS (SELECT 1 FROM banks b WHERE b.id = f.value AND b.owner_id = u.id))))",
                params![id, serde_json::to_string(from)?],
            )?;
        }
        NewBankShare::Visible(_) | NewBankShare::Nobody => {}
    }
    note_known_banks(c)
}

/// Creates a bank for an upload named `filename` (inside the caller's transaction), named after the file and owned by `owner`
/// (`None`: no signed-in user, e.g. the `import` command: the first administrator owns it).
pub(super) fn create_bank(
    c: &Connection,
    filename: &str,
    legacy: bool,
    now: &str,
    owner: Option<i64>,
) -> Result<BankRow, DbError> {
    let name = unique_name(c, &name_from_filename(filename))?;
    let id = insert_bank(c, &name, filename, legacy, now, now, NewBankShare::All)?;
    // `insert_bank` also serves the v2 migration, which runs before `owner_id` exists, so the owner is set here
    let owner = match owner {
        Some(o) => Some(o),
        None => users::owner_admin(c)?,
    };
    c.execute(
        "UPDATE banks SET owner_id=?1 WHERE id=?2",
        params![owner, id],
    )?;
    Ok(BankRow {
        id,
        name,
        filename: filename.to_string(),
        legacy,
        created_at: now.to_string(),
        updated_at: now.to_string(),
    })
}

/// Whether bank `id` is an AI-generated bank (`banks.ai_job` is set; schema v7). False for a bank that does not exist.
pub(super) fn is_ai_bank(c: &Connection, id: i64) -> Result<bool, DbError> {
    Ok(c.query_row(
        "SELECT ai_job IS NOT NULL FROM banks WHERE id=?1",
        params![id],
        |r| r.get::<_, bool>(0),
    )
    .optional()?
    .unwrap_or(false))
}

/// The `"ai"` object of an AI bank in `GET /api/banks`: `{"source", "from": [source bank names], "author", "made", "goal",
/// "at"}`, read leniently from `banks.ai_meta`. `from` lists only the source banks `viewer` can see (administrators: all) and
/// drops banks without a name, so the bank list never names a bank outside the viewer's scope. The author (a username) is
/// shown to everyone who sees the bank (owner-approved exception to "the bank list never names other accounts"); the author's
/// id never leaves the server.
pub(super) fn ai_summary(meta: &str, viewer: &Viewer) -> Value {
    let m: Value = serde_json::from_str(meta).unwrap_or(Value::Null);
    let source = m
        .get("source")
        .and_then(Value::as_str)
        .filter(|s| matches!(*s, "bank" | "scope" | "wrong" | "file"))
        .unwrap_or("bank");
    let from: Vec<Value> = m
        .get("from")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|b| {
                    let id = b.get("id")?.as_i64()?;
                    let name = b.get("name")?.as_str()?;
                    viewer.scope.allows(Some(id)).then(|| json!(name))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut out = serde_json::Map::new();
    out.insert("source".into(), json!(source));
    out.insert("from".into(), Value::Array(from));
    if source == "file" {
        // P-37: the file name (shown as text), the mode and, in questions mode, the numbers that could not be converted
        out.insert(
            "file".into(),
            json!(m.pointer("/file/name").and_then(Value::as_str)),
        );
        let mode = m
            .get("mode")
            .and_then(Value::as_str)
            .filter(|s| matches!(*s, "questions" | "material"));
        out.insert("mode".into(), json!(mode));
        if mode == Some("questions") {
            let skipped: Vec<i64> = m
                .get("skipped")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_i64).collect())
                .unwrap_or_default();
            out.insert("skipped".into(), json!(skipped));
        }
    }
    out.insert(
        "author".into(),
        json!(m.get("author").and_then(Value::as_str)),
    );
    out.insert(
        "made".into(),
        json!(m.get("made").and_then(Value::as_i64).unwrap_or(0)),
    );
    out.insert(
        "goal".into(),
        json!(m.get("goal").and_then(Value::as_i64).unwrap_or(0)),
    );
    out.insert(
        "at".into(),
        json!(m.get("at").and_then(Value::as_str).unwrap_or("")),
    );
    Value::Object(out)
}

/// The owner of bank `id` (`None`: no such bank, or a bank without a recorded owner).
pub(super) fn bank_owner(c: &Connection, id: i64) -> Result<Option<i64>, DbError> {
    Ok(
        c.query_row("SELECT owner_id FROM banks WHERE id=?1", params![id], |r| {
            r.get::<_, Option<i64>>(0)
        })
        .optional()?
        .flatten(),
    )
}

/// The ids of the banks `user` owns.
pub(super) fn owned_banks(c: &Connection, user: i64) -> Result<BTreeSet<i64>, DbError> {
    let mut st = c.prepare("SELECT id FROM banks WHERE owner_id=?1")?;
    let rows = st.query_map(params![user], |r| r.get::<_, i64>(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The [`Viewer`] of the signed-in user `user`, read from the database now (so a change made by an administrator applies to
/// the very next request). A user that no longer exists sees nothing and manages nothing.
pub(super) fn viewer_of(c: &Connection, user: i64) -> Result<Viewer, DbError> {
    let row: Option<(String, bool)> = c
        .query_row(
            "SELECT role, can_manage_banks FROM users WHERE id=?1",
            params![user],
            |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0)),
        )
        .optional()?;
    let Some((role, can_manage)) = row else {
        return Ok(Viewer {
            user,
            admin: false,
            can_manage: false,
            scope: BankScope::Only(BTreeSet::new()),
        });
    };
    if role == crate::auth::Role::Admin.as_str() {
        return Ok(Viewer::admin(user));
    }
    // A plain user sees exactly their `user_banks` rows ("include banks imported later" only ever adds rows)
    let mut ids: BTreeSet<i64> = {
        // Only banks that still exist (a row left behind by an older binary must not grant a later bank with that id)
        let mut st = c.prepare(
            "SELECT bank_id FROM user_banks WHERE user_id=?1 AND bank_id IN (SELECT id FROM banks)",
        )?;
        let rows = st.query_map(params![user], |r| r.get::<_, i64>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    // A bank manager always sees the banks they own (they imported them to study them)
    if can_manage {
        ids.extend(owned_banks(c, user)?);
    }
    let scope = BankScope::Only(ids);
    Ok(Viewer {
        user,
        admin: false,
        can_manage,
        scope,
    })
}

#[derive(Default)]
struct BankAgg {
    total: i64,
    inactive: i64,
    /// (sheet, usable, inactive) in order of first appearance
    sheets: Vec<(String, i64, i64)>,
}

/// `{"banks": [...]}` for `GET /api/banks` as `viewer` sees it, ordered by id: only the banks they may see, each with its owner
/// and whether the viewer may update / delete it. Administrators get the shared numbers (`studied` / `records` count every
/// user's data, which their deletion with records removes); everyone else gets their own numbers (a bank manager's deletion
/// with records removes only their own).
fn banks_json(c: &Connection, viewer: &Viewer) -> Result<Value, DbError> {
    let banks: Vec<BankRow> = {
        let mut st = c.prepare(&format!("SELECT {BANK_COLUMNS} FROM banks ORDER BY id"))?;
        let rows = st.query_map([], bank_row)?;
        rows.collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|b| viewer.scope.allows(Some(b.id)))
            .collect()
    };
    let owners: HashMap<i64, Option<i64>> = {
        let mut st = c.prepare("SELECT id, owner_id FROM banks")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    // v1.1: the facts of the AI-generated banks
    let ai_metas: HashMap<i64, String> = {
        let mut st = c.prepare("SELECT id, ai_meta FROM banks WHERE ai_job IS NOT NULL")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?)))?;
        rows.collect::<Result<Vec<(i64, Option<String>)>, _>>()?
            .into_iter()
            .map(|(id, meta)| (id, meta.unwrap_or_default()))
            .collect()
    };
    let usernames: HashMap<i64, String> = {
        let mut st = c.prepare("SELECT id, username FROM users")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    // v3.1 (E.2): one aggregate row per (bank, sheet) instead of every question row. A bank's sheets are ordered by their first
    // active question, sheets with only retired ones last: the rule of `/api/bank` (`sheet_groups`)
    let mut aggs: HashMap<i64, BankAgg> = HashMap::new();
    {
        let mut st = c.prepare(
            "SELECT bank_id, sheet, COALESCE(SUM(active <> 0), 0), COALESCE(SUM(active = 0), 0), \
             MIN(CASE WHEN active <> 0 THEN seq END), MIN(seq) \
             FROM questions WHERE bank_id IS NOT NULL GROUP BY bank_id, sheet",
        )?;
        // ((no active question, first active seq, first seq), sheet, usable, inactive)
        type SheetRow = ((bool, Option<i64>, i64), String, i64, i64);
        let mut firsts: HashMap<i64, Vec<SheetRow>> = HashMap::new();
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            let bank_id: i64 = r.get(0)?;
            let sheet: String = r.get(1)?;
            let usable: i64 = r.get(2)?;
            let inactive: i64 = r.get(3)?;
            let active: Option<i64> = r.get(4)?;
            let first = (active.is_none(), active, r.get(5)?);
            firsts
                .entry(bank_id)
                .or_default()
                .push((first, sheet, usable, inactive));
        }
        for (bank_id, mut sheets) in firsts {
            // Rows retired by different imports may share a `seq`; the name then decides, as in `sheet_groups`
            sheets.sort();
            let agg = aggs.entry(bank_id).or_default();
            for (_, sheet, usable, inactive) in sheets {
                agg.total += usable;
                agg.inactive += inactive;
                agg.sheets.push((sheet, usable, inactive));
            }
        }
    }
    let placements: HashMap<i64, (Option<i64>, i64)> = {
        let mut st = c.prepare("SELECT id, category_id, sort FROM banks")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        rows.collect::<Result<_, _>>()?
    };
    let studied: HashMap<i64, i64> = if viewer.admin {
        // Shared numbers: a question counts once if any user has statistics for it
        let mut st = c.prepare(STUDIED_ADMIN_SQL)?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    } else {
        let mut st = c.prepare(STUDIED_USER_SQL)?;
        let rows = st.query_map(params![viewer.user], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut records: HashMap<i64, i64> = HashMap::new();
    {
        // Administrators: every user's records; everyone else: their own (two statements, E.1)
        let mut st = c.prepare(if viewer.admin {
            ATTEMPT_BANKS_ALL_SQL
        } else {
            ATTEMPT_BANKS_USER_SQL
        })?;
        let user = (!viewer.admin).then_some(viewer.user);
        let mut rows = st.query(rusqlite::params_from_iter(user.iter()))?;
        while let Some(r) = rows.next()? {
            let ids: HashSet<i64> = snapshot_ids(&r.get::<_, String>(0)?).into_iter().collect();
            for id in ids {
                *records.entry(id).or_default() += 1;
            }
        }
    }
    let list: Vec<Value> = banks
        .iter()
        .map(|b| {
            let owner = owners.get(&b.id).copied().flatten();
            let place = placements.get(&b.id).copied();
            let agg = aggs.remove(&b.id).unwrap_or_default();
            let sheets: Vec<Value> = agg
                .sheets
                .iter()
                .map(|(name, usable, inactive)| json!({"name": name, "usable": usable, "inactive": inactive}))
                .collect();
            let mut bank = json!({
                "id": b.id,
                "name": b.name,
                "filename": b.filename,
                "legacy": b.legacy,
                "createdAt": b.created_at,
                "updatedAt": b.updated_at,
                "total": agg.total,
                "inactive": agg.inactive,
                "sheets": sheets,
                "studied": studied.get(&b.id).copied().unwrap_or(0),
                "records": records.get(&b.id).copied().unwrap_or(0),
                // Only administrators learn who owns a bank (the user list is theirs alone); anyone else is told only
                // whether it is their own bank, so the bank list never names other accounts
                "ownerId": if viewer.admin { owner } else { owner.filter(|o| *o == viewer.user) },
                "owner": if viewer.admin { owner.and_then(|o| usernames.get(&o)) } else { None },
                "manageable": viewer.manages(owner),
                // v3.1: where the bank sits (NULL = uncategorised; sort 0 = not placed yet)
                "categoryId": place.and_then(|p| p.0),
                "sort": place.map_or(0, |p| p.1),
            });
            // v1.1: an AI bank carries one more key at the end
            if let (Some(meta), Some(obj)) = (ai_metas.get(&b.id), bank.as_object_mut()) {
                obj.insert("ai".to_string(), ai_summary(meta, viewer));
            }
            bank
        })
        .collect();
    let categories = super::categories::visible_categories_json(c, viewer)?;
    Ok(json!({ "banks": list, "categories": categories }))
}

/// Runs `sql` (with one `{marks}` placeholder for `?,?,…`) for every chunk of `ids`.
fn exec_in_chunks(c: &Connection, sql: &str, ids: &[String]) -> Result<(), DbError> {
    for chunk in ids.chunks(IN_CHUNK) {
        let marks = vec!["?"; chunk.len()].join(",");
        c.execute(
            &sql.replace("{marks}", &marks),
            rusqlite::params_from_iter(chunk.iter()),
        )?;
    }
    Ok(())
}

/// How many pictures a download reads under one lock.
const EXPORT_PICTURES: usize = 16;

/// v3.7: one stored picture of bank `id` with its bytes, for a download.
fn figure_data(
    st: &mut rusqlite::Statement<'_>,
    id: i64,
    hash: &str,
) -> Result<Option<Arc<FigureData>>, DbError> {
    let found: Option<(String, Vec<u8>)> = st
        .query_row(params![id, hash], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(found.and_then(|(mime, bytes)| {
        let mime = figure_mime(&mime)?;
        Some(Arc::new(FigureData { mime, bytes }))
    }))
}

impl Store {
    /// The number of question banks (active questions or not).
    pub fn bank_count(&self) -> Result<i64, DbError> {
        let g = self.lock();
        Ok(g.query_row("SELECT COUNT(*) FROM banks", [], |r| r.get(0))?)
    }

    pub fn bank_exists(&self, id: i64) -> Result<bool, DbError> {
        let g = self.lock();
        Ok(bank_by_id(&g, id)?.is_some())
    }

    /// v1.6: the bank `id` as the download exports it, if `v` may see it (`v.scope.allows(Some(id))`); `None` when the bank
    /// does not exist or is not visible (answered alike). Only active questions; sheets in order of their first `seq`. v3.7:
    /// every entry of `figures` has its `data`; an entry whose picture is not stored is left out.
    pub fn export_bank_as(
        &self,
        v: &Viewer,
        id: i64,
    ) -> Result<Option<crate::export::ExportBank>, DbError> {
        if !v.scope.allows(Some(id)) {
            return Ok(None);
        }
        // The bank may be replaced while its pictures are read: with one missing, read everything once more
        for last_try in [false, true] {
            // The lock is held for the texts, then again for a few pictures at a time: a bank can have 80 MB of them
            let read = self.read(|c| {
                let Some(bank) = bank_by_id(c, id)? else {
                    return Ok(None);
                };
                let mut st = c.prepare(
                    "SELECT sheet, row_no, data FROM questions WHERE bank_id=?1 AND active=1 ORDER BY seq",
                )?;
                let rows = st.query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
                let rows: Vec<(String, i64, String)> = rows.collect::<Result<_, _>>()?;
                Ok(Some((bank, rows)))
            })?;
            let Some((bank, rows)) = read else {
                return Ok(None);
            };
            let mut questions = Vec::with_capacity(rows.len());
            for (sheet, row_no, data) in rows {
                let mut q: Question = serde_json::from_str(&data)?;
                q.sheet = sheet;
                q.row = row_no;
                q.id = String::new();
                questions.push(q);
            }
            // Only the pictures these questions name, each read once: retired questions keep theirs, and they can be many
            let hashes: BTreeSet<String> = questions
                .iter()
                .flat_map(|q| &q.figures)
                .map(|f| f.hash.clone())
                .collect();
            let hashes: Vec<String> = hashes.into_iter().collect();
            let mut pictures: HashMap<&str, Arc<FigureData>> = HashMap::new();
            for some in hashes.chunks(EXPORT_PICTURES) {
                self.read(|c| {
                    let mut st = c.prepare(
                        "SELECT mime, bytes FROM bank_figures WHERE bank_id=?1 AND hash=?2",
                    )?;
                    for hash in some {
                        if let Some(data) = figure_data(&mut st, id, hash)? {
                            pictures.insert(hash, data);
                        }
                    }
                    Ok(())
                })?;
            }
            if pictures.len() < hashes.len() && !last_try {
                continue;
            }
            let mut sheets: Vec<crate::export::ExportSheet> = Vec::new();
            // Sheet name -> index in `sheets`: the same sheet never appears twice, whatever the order of its rows
            let mut index: HashMap<String, usize> = HashMap::new();
            for mut q in questions {
                for f in &mut q.figures {
                    f.data = pictures.get(f.hash.as_str()).cloned();
                }
                q.figures.retain(|f| f.data.is_some());
                let at = *index.entry(q.sheet.clone()).or_insert_with(|| {
                    sheets.push(crate::export::ExportSheet {
                        name: q.sheet.clone(),
                        questions: Vec::new(),
                    });
                    sheets.len() - 1
                });
                sheets[at].questions.push(q);
            }
            return Ok(Some(crate::export::ExportBank {
                id: bank.id,
                name: bank.name,
                sheets,
            }));
        }
        Ok(None)
    }

    /// `GET /api/banks` as an administrator sees it: `{"banks": [{"id", "name", "filename", "legacy", "createdAt",
    /// "updatedAt", "total", "inactive", "sheets": [{"name", "usable", "inactive"}], "studied", "records", "ownerId", "owner",
    /// "manageable"}]}` (`ownerId` / `owner`: the owner's id and username, null when unknown).
    pub fn banks(&self) -> Result<Value, DbError> {
        self.banks_as(&Viewer::admin(0))
    }

    /// `GET /api/banks` as `viewer` sees it (see [`banks_json`]): only their visible banks; `manageable` says whether they may
    /// update and delete it.
    pub fn banks_as(&self, viewer: &Viewer) -> Result<Value, DbError> {
        self.read(|c| banks_json(c, viewer))
    }

    /// The [`Viewer`] of the signed-in user `user` (see [`viewer_of`]).
    pub fn viewer(&self, user: i64) -> Result<Viewer, DbError> {
        self.read_small(|c| viewer_of(c, user))
    }

    /// Whether `viewer` may write an import into `target`: `Ok(true)` yes, `Ok(false)` the bank does not exist,
    /// [`DbError::NotBankOwner`] it exists but they may not update it, [`DbError::AiBank`] it is an AI-generated bank (never
    /// updated from a workbook). A new bank is always allowed (the route already checked
    /// the permission); so is the legacy target while there is no legacy bank (it would be created, owned by them).
    pub fn check_import_target(
        &self,
        viewer: &Viewer,
        target: crate::models::ImportTarget,
    ) -> Result<bool, DbError> {
        use crate::models::ImportTarget;
        let g = self.lock();
        let bank = match target {
            ImportTarget::New => return Ok(true),
            ImportTarget::Legacy => match legacy_bank(&g)? {
                Some(b) => b,
                None => return Ok(true),
            },
            ImportTarget::Bank(id) => match bank_by_id(&g, id)? {
                Some(b) => b,
                None => return Ok(false),
            },
        };
        if !viewer.manages(bank_owner(&g, bank.id)?) {
            return Err(DbError::NotBankOwner);
        }
        // v1.1: an AI-generated bank is never updated from a workbook
        if is_ai_bank(&g, bank.id)? {
            return Err(DbError::AiBank);
        }
        Ok(true)
    }

    /// An opaque stamp of the whole question library as an administrator sees it (`"library"` of `GET /api/auth/state`): it
    /// changes whenever a bank is imported, replaced or deleted, also by another process (the `import` command). Cheap: a few
    /// aggregates, no question text. It is a digest, so it does not publish the counters it is made of.
    pub fn library_stamp(&self) -> Result<String, DbError> {
        let g = self.lock();
        Ok(stamp_digest(&library_stamp_of(&g)?))
    }

    /// v1.3 (A4): the stamp behind the ETag of `GET /api/banks`. `GET /api/banks` also carries what the library stamp
    /// leaves out on purpose (so `/api/bank` keeps its 304 after every study record): the bank names, files, owners (and
    /// their user names, which only administrators see), the facts of AI banks, and the viewer's own `studied` / `records`
    /// numbers (every user's for an administrator). Use this one, not [`Store::library_stamp_as`], for `/api/banks`.
    pub fn banks_stamp_as(&self, viewer: &Viewer) -> Result<String, DbError> {
        self.read_small(|c| banks_stamp_for(c, viewer))
    }

    /// [`Store::library_stamp`] for one viewer: it changes when one of the banks they may see changes, and when the banks they
    /// may see or manage change (an administrator assigned banks, gave or took the permission, a bank changed owner), so their
    /// open pages re-read the banks. A viewer limited to some banks gets a stamp made only of those banks: it neither reveals
    /// nor follows the size, the question count or the update times of the banks they cannot see.
    pub fn library_stamp_as(&self, viewer: &Viewer) -> Result<String, DbError> {
        self.read_small(|c| library_stamp_for(c, viewer))
    }
}

/// [`Store::banks_stamp_as`] on the given connection.
fn banks_stamp_for(g: &Connection, viewer: &Viewer) -> Result<String, DbError> {
    let base = library_stamp_for(g, viewer)?;
    let banks: String = g.query_row(
        "SELECT COALESCE(group_concat(id || ':' || name || ':' || filename || ':' || created_at || ':' || \
         COALESCE(owner_id, '') || ':' || COALESCE(ai_meta, ''), ';'), '') FROM (SELECT * FROM banks ORDER BY id)",
        [],
        |r| r.get(0),
    )?;
    let owners: String = g.query_row(
        "SELECT COALESCE(group_concat(id || ':' || username, ';'), '') FROM \
         (SELECT id, username FROM users WHERE id IN (SELECT owner_id FROM banks) ORDER BY id)",
        [],
        |r| r.get(0),
    )?;
    // Administrators: every user's numbers; everyone else: their own (two statements each, E.1)
    let user = (!viewer.admin).then_some(viewer.user);
    let (attempts_sql, stats_sql) = if viewer.admin {
        (ATTEMPT_STAMP_ALL_SQL, STATS_STAMP_ALL_SQL)
    } else {
        (ATTEMPT_STAMP_USER_SQL, STATS_STAMP_USER_SQL)
    };
    let (attempts, last_attempt): (i64, i64) =
        g.query_row(attempts_sql, rusqlite::params_from_iter(user.iter()), |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let (stats, stat_attempts): (i64, i64) =
        g.query_row(stats_sql, rusqlite::params_from_iter(user.iter()), |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    // v3.1: the categories and where every bank sits (the library stamp does not change for category edits)
    let placement = super::categories::placement_stamp(g)?;
    Ok(stamp_digest(&format!(
        "{base}|{banks}|{owners}|{attempts}.{last_attempt}.{stats}.{stat_attempts}|{placement}"
    )))
}

/// [`Store::library_stamp_as`] on the given connection.
fn library_stamp_for(g: &Connection, viewer: &Viewer) -> Result<String, DbError> {
    // Administrators see and manage every bank (and a viewer with the scope of everything who manages none sees exactly
    // what they do): their stamp is the shared one. Anyone else's also depends on what they may see and which banks they
    // own. Since v0.7 a plain user's scope is always their own list of banks.
    if viewer.admin || (viewer.scope.is_all() && !viewer.can_manage) {
        return Ok(stamp_digest(&library_stamp_of(g)?));
    }
    let seen = match &viewer.scope {
        BankScope::All => library_stamp_of(g)?,
        BankScope::Only(ids) => visible_banks_stamp(g, ids)?,
    };
    let owned = owned_banks(g, viewer.user)?;
    Ok(stamp_digest(&format!(
        "{seen}|{}|{:?}|{:?}",
        viewer.can_manage, viewer.scope, owned
    )))
}

/// The library stamp as sent: the first 16 bytes of the SHA-1 of `raw`, in hex.
pub(super) fn stamp_digest(raw: &str) -> String {
    let digest = Sha1::digest(raw.as_bytes());
    let mut out = String::with_capacity(32);
    for b in digest.iter().take(16) {
        let _ = write!(out, "{b:02x}");
    }
    out
}

/// What the stamp of the whole library is made of (see [`Store::library_stamp`]): the number of banks, the highest bank and
/// import ids, the number of active questions and the last update time.
fn library_stamp_of(g: &Connection) -> Result<String, DbError> {
    let (banks, last_bank, updated): (i64, i64, String) = g.query_row(
        "SELECT COUNT(*), COALESCE(MAX(id), 0), COALESCE(MAX(updated_at), '') FROM banks",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let last_import: i64 =
        g.query_row("SELECT COALESCE(MAX(id), 0) FROM imports", [], |r| r.get(0))?;
    // v1.3 (A4 audit): active AND total rows, so removing a sheet that only has retired questions (the `inactive` counts
    // of `/api/bank` change, the active count does not) changes the stamp too
    let (active, total): (i64, i64) = g.query_row(
        "SELECT COALESCE(SUM(active=1), 0), COUNT(*) FROM questions",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(format!(
        "{banks}.{last_bank}.{last_import}.{active}.{total}.{}",
        updated.replace(['-', ':', ' '], "")
    ))
}

/// What the stamp of a viewer limited to the banks `ids` is made of: for each of those banks (ascending ids) its update time,
/// its number of active questions and its latest import id (`-` for a bank that no longer exists). Nothing about other banks.
fn visible_banks_stamp(g: &Connection, ids: &BTreeSet<i64>) -> Result<String, DbError> {
    let mut st = g.prepare(
        "SELECT b.updated_at, \
         (SELECT COUNT(*) FROM questions q WHERE q.bank_id=b.id AND q.active=1), \
         (SELECT COALESCE(MAX(i.id), 0) FROM imports i WHERE i.bank_id=b.id), \
         (SELECT COUNT(*) FROM questions q WHERE q.bank_id=b.id) \
         FROM banks b WHERE b.id=?1",
    )?;
    let mut out = String::new();
    for id in ids {
        let row: Option<(String, i64, i64, i64)> = st
            .query_row(params![id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .optional()?;
        match row {
            Some((updated, active, import, total)) => {
                let _ = write!(out, "{id}:{updated}:{active}:{import}:{total};");
            }
            None => {
                let _ = write!(out, "{id}:-;");
            }
        }
    }
    Ok(out)
}

/// Deletes the statistics and the record items of `questions`: of every user, or of `only_user`. By question, not record by
/// record (the store lock is held until the commit). Returns the records that lost items; they are taken out of the study
/// days, and the caller adds those that stay again.
fn delete_study_data(
    c: &Connection,
    questions: &[String],
    only_user: Option<i64>,
) -> Result<BTreeSet<i64>, DbError> {
    let (stats, items) = match only_user {
        None => (String::new(), String::new()),
        Some(user) => (
            format!(" AND user_id={user}"),
            format!(" AND attempt_id IN (SELECT id FROM attempts WHERE user_id={user})"),
        ),
    };
    exec_in_chunks(
        c,
        &format!("DELETE FROM user_stats WHERE question_id IN ({{marks}}){stats}"),
        questions,
    )?;
    let mut touched = BTreeSet::new();
    for chunk in questions.chunks(IN_CHUNK) {
        let marks = vec!["?"; chunk.len()].join(",");
        let mut st = c.prepare(&format!(
            "SELECT DISTINCT attempt_id FROM attempt_items WHERE question_id IN ({marks}){items}"
        ))?;
        let rows = st.query_map(rusqlite::params_from_iter(chunk.iter()), |r| {
            r.get::<_, i64>(0)
        })?;
        for row in rows {
            touched.insert(row?);
        }
    }
    for attempt in &touched {
        days::take_out(c, *attempt)?;
    }
    exec_in_chunks(
        c,
        &format!("DELETE FROM attempt_items WHERE question_id IN ({{marks}}){items}"),
        questions,
    )?;
    Ok(touched)
}

impl Store {
    /// v1.1 (C-B1): deletes the named sheets of bank `id` (questions of those sheets, active or retired), in one transaction.
    /// `Ok(None)` = no such bank, not manageable by the viewer, or a name that is not a sheet of it (nothing written);
    /// [`DbError::SheetsAll`] = every sheet is named (delete the bank instead); [`DbError::AiBankSheets`] = an AI bank (one
    /// sheet; delete the bank instead). Without `with_records` the study data stays, as with [`Store::delete_bank_as`]: the
    /// records show the questions as deleted, and importing the sheet into the same bank again brings the statistics back to
    /// life (the ids are the same). With it the statistics and the exam items of those questions go (the viewer's own when a
    /// bank manager, everyone's for an administrator), the exams left without any item too, and the score of the others is
    /// worked out again from what is left. The study days lose what these records lose.
    pub fn delete_sheets_as(
        &self,
        viewer: &Viewer,
        id: i64,
        sheets: &[String],
        with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        let g = self.lock();
        self.bump_ranking();
        run_tx(&g, |c| {
            let Some(bank) = bank_by_id(c, id)? else {
                return Ok(None);
            };
            if !viewer.manages(bank_owner(c, id)?) {
                return Ok(None);
            }
            if is_ai_bank(c, id)? {
                return Err(DbError::AiBankSheets);
            }
            let existing: HashSet<String> = {
                let mut st = c.prepare("SELECT DISTINCT sheet FROM questions WHERE bank_id=?1")?;
                let rows = st.query_map(params![id], |r| r.get::<_, String>(0))?;
                rows.collect::<Result<_, _>>()?
            };
            let named: HashSet<&String> = sheets.iter().collect();
            if named.is_empty() || named.iter().any(|n| !existing.contains(*n)) {
                return Ok(None);
            }
            if existing.iter().all(|e| named.contains(e)) {
                return Err(DbError::SheetsAll);
            }
            let mut question_ids: Vec<String> = Vec::new();
            {
                let mut st = c.prepare("SELECT id FROM questions WHERE bank_id=?1 AND sheet=?2")?;
                for name in &named {
                    let rows = st.query_map(params![id, name], |r| r.get::<_, String>(0))?;
                    for row in rows {
                        question_ids.push(row?);
                    }
                }
            }
            {
                let mut del = c.prepare("DELETE FROM questions WHERE bank_id=?1 AND sheet=?2")?;
                for name in &named {
                    del.execute(params![id, name])?;
                }
            }
            if with_records {
                // Every user (administrator) or only the viewer
                let only_user = (!viewer.admin).then_some(viewer.user);
                let touched = delete_study_data(c, &question_ids, only_user)?;
                // Only the touched exams: one that was empty before stays
                let mut del = c.prepare(
                    "DELETE FROM attempts WHERE id=?1 \
                     AND NOT EXISTS (SELECT 1 FROM attempt_items WHERE attempt_id=?1)",
                )?;
                for attempt in touched {
                    if del.execute(params![attempt])? == 0 {
                        recount_attempt(c, attempt, &named)?;
                        days::add(c, attempt)?;
                    }
                }
            }
            // The pictures only the deleted questions named
            super::drop_unused_figures(c, id)?;
            Ok(Some(DeletedBank {
                id,
                legacy: bank.legacy,
                name: bank.name,
            }))
        })
    }
}

impl Store {
    /// Deletes bank `id` as an administrator (see [`Store::delete_bank_as`]): with `with_records`, the study data of every user.
    pub fn delete_bank(&self, id: i64, with_records: bool) -> Result<Option<DeletedBank>, DbError> {
        self.delete_bank_as(&Viewer::admin(0), id, with_records)
    }

    /// Deletes bank `id` in one transaction: its questions (active and retired), its import history, who may see it
    /// (`user_banks`), its pictures and the bank row. With `with_records` also its study data: the `user_stats` and `attempt_items` rows of
    /// those questions, and every exam record whose `banks` snapshot names only this bank or banks deleted earlier (with the
    /// rest of its detail; the score of a record that also has other questions is worked out again from them) — of every user when an administrator deletes it, of the viewer only otherwise (other users'
    /// records stay; their questions then show as deleted). The study days lose what these records lose; what older records,
    /// no longer kept, did on a day stays: nobody knows their banks any more. `Ok(None)` = no such bank;
    /// [`DbError::NotBankOwner`] = the viewer may not delete it (both: nothing written).
    pub fn delete_bank_as(
        &self,
        viewer: &Viewer,
        id: i64,
        with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        let g = self.lock();
        self.bump_ranking();
        run_tx(&g, |c| {
            let Some(bank) = bank_by_id(c, id)? else {
                return Ok(None);
            };
            // Checked inside the transaction: an owner change (a deleted user's banks move to an administrator) cannot slip in
            if !viewer.manages(bank_owner(c, id)?) {
                return Err(DbError::NotBankOwner);
            }
            // Every user (administrator) or only the viewer
            let only_user = (!viewer.admin).then_some(viewer.user);
            let question_ids: Vec<String> = {
                let mut st = c.prepare("SELECT id FROM questions WHERE bank_id=?1")?;
                let rows = st.query_map(params![id], |r| r.get::<_, String>(0))?;
                rows.collect::<Result<_, _>>()?
            };
            c.execute("DELETE FROM questions WHERE bank_id=?1", params![id])?;
            c.execute("DELETE FROM imports WHERE bank_id=?1", params![id])?;
            c.execute("DELETE FROM user_banks WHERE bank_id=?1", params![id])?;
            c.execute("DELETE FROM bank_figures WHERE bank_id=?1", params![id])?;
            c.execute("DELETE FROM banks WHERE id=?1", params![id])?;
            if with_records {
                let mut touched = delete_study_data(c, &question_ids, only_user)?;
                // Exams that drew from this bank and from no bank that still exists (an exam mixing this bank with one
                // deleted earlier would otherwise be left behind as an empty record)
                let remaining: HashSet<i64> = {
                    let mut st = c.prepare("SELECT id FROM banks")?;
                    let rows = st.query_map([], |r| r.get::<_, i64>(0))?;
                    rows.collect::<Result<_, _>>()?
                };
                let only_this: Vec<i64> = {
                    let mut st = c.prepare(if only_user.is_some() {
                        ATTEMPT_IDS_USER_SQL
                    } else {
                        ATTEMPT_IDS_ALL_SQL
                    })?;
                    let rows = st.query_map(rusqlite::params_from_iter(only_user.iter()), |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    let mut out = Vec::new();
                    for row in rows {
                        let (attempt_id, banks) = row?;
                        let ids = snapshot_ids(&banks);
                        if ids.contains(&id) && ids.iter().all(|b| !remaining.contains(b)) {
                            out.push(attempt_id);
                        }
                    }
                    out
                };
                for attempt_id in only_this {
                    if !touched.remove(&attempt_id) {
                        // A record without detail, or whose questions were deleted earlier
                        days::take_out(c, attempt_id)?;
                    }
                    c.execute(
                        "DELETE FROM attempt_items WHERE attempt_id=?1",
                        params![attempt_id],
                    )?;
                    c.execute("DELETE FROM attempts WHERE id=?1", params![attempt_id])?;
                }
                for attempt in touched {
                    recount_attempt(c, attempt, &HashSet::new())?;
                    days::add(c, attempt)?;
                }
            }
            Ok(Some(DeletedBank {
                id,
                legacy: bank.legacy,
                name: bank.name,
            }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scoped_ids_are_twelve_hex_and_depend_on_the_bank() {
        let a = scoped_id(2, "f3886e9f5948");
        assert_eq!(a.len(), 12);
        assert!(a
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(a, scoped_id(3, "f3886e9f5948"));
        assert_ne!(a, scoped_id(2, "f3886e9f5949"));
        assert_eq!(a, scoped_id(2, "f3886e9f5948"));
        // the documented formula, computed independently
        let digest = Sha1::digest(b"xexam-bank:2\nf3886e9f5948");
        let want: String = digest.iter().take(6).map(|b| format!("{b:02x}")).collect();
        assert_eq!(a, want);
    }

    #[test]
    fn names_from_file_names() {
        assert_eq!(name_from_filename("Kitchen basics.xlsx"), "Kitchen basics");
        assert_eq!(name_from_filename("Kitchen basics.XLSX"), "Kitchen basics");
        assert_eq!(name_from_filename("a.b.Xlsx"), "a.b");
        assert_eq!(name_from_filename(".xlsx"), ".xlsx");
        assert_eq!(name_from_filename("notes.xls"), "notes.xls");
        assert_eq!(name_from_filename("日本語.xlsx"), "日本語");
        assert_eq!(name_from_filename("日.xlsx"), "日");
        assert_eq!(name_from_filename("xlsx"), "xlsx");
        assert_eq!(name_from_filename(""), "");
    }
}
