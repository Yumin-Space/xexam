//! `Store`: same semantics as `Store` in `app/db.py`.
//!
//! - One connection lives inside a `std::sync::Mutex` (the old `RLock`); a poisoned lock is recovered with `into_inner`,
//!   and acquiring the lock also rolls back "the uncommitted transaction left behind after the previous call panicked".
//!   v3.8: in WAL mode the large pure reads use two more connections that only read (see `readers`).
//! - Every write is `BEGIN IMMEDIATE … COMMIT`; any failure (including a COMMIT failure) triggers `ROLLBACK`.
//! - The preview plan of `apply_import` is recomputed **inside the same write transaction** (fixes T4 of the old version: another write could slip in between the plan and the actual write).
//! - Schema v2 (v0.5): question banks, per-question exam detail and settings. Every import is scoped to one bank (see `banks`);
//!   the legacy `plan_import` / `apply_import` mean "the legacy bank" (uploads without `X-Bank-Target`).
//!
//! - Schema v3 (v0.6): users and sessions; exam records, per-question stats (`user_stats`) and settings (`user_settings`) belong
//!   to one user, so every method that reads or writes them takes the signed-in user's id. Banks, questions and the import
//!   history stay shared.
//!
//! - Schema v4 (v0.6.5): question banks per user and bank owners. Every read of shared bank data has a `*_as` variant that takes
//!   the request's [`Viewer`] (or its [`BankScope`]): a plain user sees only the banks they may see, in `/api/bank`,
//!   `/api/banks`, the statistics of `/api/progress`, the questions an exam may count and the record detail; a bank manager
//!   imports, updates and deletes only the banks they own (checked inside the write transaction). The methods without `_as`
//!   keep their v0.6 meaning: everything, as an administrator sees it (the `import` command, the golden tests).
//!   Study records also have a kind (`attempts.kind`: `"exam"` or `"practice"`).
//!
//! - v0.7: only the six-column layout can be imported (the import entry points refuse 3- and 4-column workbooks before they
//!   reach the store), and [`Store::retire_old_layout_questions`] retires every active question of those layouts (run by the
//!   server and the command-line program on every start, after the migrations). The store methods themselves accept any
//!   question, so the golden suites can replay the reference implementation's 3-column imports.
//!
//! - Schema v5 (v0.8): two columns on `users`, the AI+ switch and the identity stamp the AI service keeps next to the user
//!   id (see `users`); AI chats, memories and settings live in the AI service's own database, never in this one.
//!
//! - Schema v11 (v2.0): the v1 `SCHEMA` text is kept as history for upgrades (it runs only for a new file or one older than 11);
//!   since schema 11 the nine tables are rebuilt with foreign keys (`ON DELETE NO ACTION`), the legacy `stats` / `settings` tables
//!   are dropped and every delete path stays child-first.
//!
//! - Schema v14 (v3.7): the pictures of a bank's questions (`bank_figures`). The question JSON names them by their hash; an import
//!   and a sheet deletion drop the ones no question of the bank names any more ([`drop_unused_figures`]).
//!
//! - Schema v15 (v3.8): an unfinished practice / exam belongs to the account: `saved_sessions` holds its state and how it ended
//!   (see `saved`).
//!
//! - Schema v16 (v3.9): what a user did on each day (`study_days`) is counted when a record is saved, so it outlives the records
//!   (see `days`).
//!
//! Submodules (they extend `impl Store`): `migrate` (v1 → … → v11, backups, fix-ups), `banks` (bank list, delete,
//! import targets, bank-scoped ids, viewers), `records` (exam records and their per-question detail), `settings`, `users`
//! (accounts, sessions, the users the AI service asks about).
use super::journal::{self, Checkpoint, JournalMode};
use super::legacy_progress::{self, AttemptRow, StatRow};
use super::pyjson;
use super::schema::SCHEMA;
use super::timefmt::{Clock, SystemClock};
use super::{HISTORY_LIMIT, MASTER_STREAK, RECORD_RETENTION};
use crate::config::SKIP_SHOWN;
use crate::error::DbError;
use crate::models::{
    figure_mime, is_empty_answer, Attempt, AttemptEnd, AttemptKind, AttemptResult, BankScope,
    FigureNote, ImportRecord, ImportTarget, ParsedSheet, Question, SessionTag, SkippedRow, Viewer,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::de::Error as _;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

mod activity;
mod ai_gen;
mod banks;
mod categories;
mod dashboard;
mod days;
mod devices;
mod migrate;
mod push;
mod readers;
mod records;
mod saved;
mod settings;
mod study;
mod system_settings;
mod users;

pub use activity::{
    ActivityEntry, ActivityFilter, ActivityPage, ActivityRow, ActivitySource, FacetUser, Merge,
    UserFilter,
};
pub use ai_gen::{
    ai_question_id, build_question, id_seed, AiBankInfo, AiBankOutcome, AiBankReq, AiFile, AiMode,
    AiQuestion, GenCorpus, GenCorpusReq, GenFound, GenItem, GenKind, GenSeeds, GenSource,
    GenSourceReq, GenStratum, Tri, AI_BANKS_AUTO_SHARE, AI_SHEET,
};
pub use banks::{scoped_id, STUDIED_ADMIN_SQL, STUDIED_USER_SQL};
pub use dashboard::WRONG_TOP_SQL;
pub use days::{DAYS_STAMP_USER_SQL, DAYS_USER_SQL};
// v3.1: the store halves of bank categories, devices and web push (functions are `pub(super)` or methods of `Store`)
#[allow(unused_imports)]
pub use categories::*;
#[allow(unused_imports)]
pub use devices::*;
pub use migrate::{backup_now, is_complete_copy, upgrade_copies, MigrationReport, BACKUP_DIR};
#[allow(unused_imports)]
pub use push::*;
#[allow(unused_imports)]
pub use saved::*;
pub use study::{QuestionAsk, StudyLang, MAX_SAMPLE, RECORD_WRONG_SQL, TEXT_BUDGET};
pub use system_settings::{
    ActivitySettings, KindChange, KindSetting, PushSettingsChange, ACTIVITY_RETENTION_DAYS,
    ACTIVITY_USER_VISITS, DEFAULT_RETENTION_DAYS, GEO_SOURCE, MAX_RETENTION_DAYS,
    MIN_RETENTION_DAYS, PUSH_ENABLED, PUSH_KINDS, PUSH_REQUIRED, SIGNIN_INFO,
};
pub use users::{
    ActiveFacts, AiUserRow, EndedSession, NewSession, PasswordChange, Place, SessionRow,
    SessionUser, SigninInfo, Touch, UpdatedUser, UserChange, UserRow, UserUpdate,
};

/// One bank whose old-layout questions [`Store::retire_old_layout_questions`] retired.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RetiredBank {
    /// The bank id (`None`: questions without a bank, which an open normally attaches to the legacy bank first)
    pub id: Option<i64>,
    /// The bank's name ("" for questions without a bank)
    pub name: String,
    /// How many questions were retired
    pub retired: i64,
}

/// SQL condition (over `questions`) that is true for a question that is NOT of the six-column layout: its JSON `data` has no
/// `"lang": "en"` (3- and 4-column questions never have `lang`; data that is not valid JSON is not six-column either).
const OLD_LAYOUT_SQL: &str =
    "(CASE WHEN json_valid(data) THEN json_extract(data, '$.lang') END) IS NOT 'en'";

/// Maximum number of placeholders in one `IN (?,…)` (SQLite's default limit is 32766; this leaves plenty of headroom).
const IN_CHUNK: usize = 500;

/// The statistics of user `?1` with the bank of each question, for a viewer who may not see every bank (the progress scan).
/// Only the user's own rows are looked up, in the covering index. Statistics of a deleted question have no row here.
pub const PROGRESS_VISIBLE_SQL: &str = "SELECT s.question_id, s.attempts, s.correct, s.wrong, s.streak, s.last, s.at, q.bank_id FROM user_stats s JOIN questions q INDEXED BY idx_questions_bank_of ON q.id = s.question_id WHERE s.user_id=?1 ORDER BY s.rowid";
/// The same for a viewer of every bank: also the statistics of deleted questions.
const PROGRESS_ALL_SQL: &str = "SELECT question_id, attempts, correct, wrong, streak, last, at, NULL FROM user_stats WHERE user_id=?1 ORDER BY rowid";
/// The bank of one question (`?1`), pinned to the covering index so the large `data` column is never read.
pub const BANK_OF_SQL: &str =
    "SELECT bank_id FROM questions INDEXED BY idx_questions_bank_of WHERE id=?1";

/// `PRAGMA cache_size` of the connection (negative = KiB).
pub(crate) const PAGE_CACHE_KIB: i64 = -32768;

/// See [`Store::compact`].
const COMPACT_FREE_BYTES: i64 = 64 * 1024 * 1024;

pub struct Store {
    /// Before `conn`: closed first, so the main connection can clean up the -wal file
    readers: readers::Readers,
    conn: Mutex<Connection>,
    clock: Arc<dyn Clock>,
    /// The copy written before migrating this database at open (None: no migration, or nothing to back up).
    migration_backup: Option<PathBuf>,
    /// This open created the default administrator `admin` / `admin`.
    created_default_admin: bool,
    /// This open converted a pre-release v4 database (`users.all_banks`) to the released shape (`users.new_banks`)
    converted_prerelease: bool,
    /// What the schema-11 step and the every-open checks found and removed (all empty for an up-to-date file)
    migration_report: MigrationReport,
    /// The journal mode SQLite reported after the open (lower case)
    journal_mode: String,
    /// Bumped by every writer of `user_stats`, `users.disabled` / `username` / `display_name` and user delete in this
    /// process; the Home ranking cache is valid only for the generation it was built at. Writes from other processes (the
    /// `reset-password` / `migrate-progress` commands) are seen through `PRAGMA data_version`, and every cache expires after
    /// [`dashboard::RANKING_TTL`] seconds.
    ranking_gen: AtomicU64,
    ranking_cache: Mutex<Option<dashboard::RankingCache>>,
}

/// Whether the stored JSON text of a cleaned answer says "nothing was chosen" ([`is_empty_answer`]); text that is not JSON is
/// treated as empty too (it can never be shown as an answer).
fn answer_text_is_empty(text: &str) -> bool {
    match serde_json::from_str::<Value>(text) {
        Ok(v) => is_empty_answer(Some(&v)),
        Err(_) => true,
    }
}

/// Runs `work` while SQLite puts its temporary files into the folder of the database. Their usual place is /tmp, which is
/// memory in the containers, and a compaction writes a whole copy there. The setting holds for the whole process, so this is
/// only for the start. A folder SQLite does not take leaves the usual place in use.
fn with_temp_files_beside<T>(
    c: &Connection,
    work: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> rusqlite::Result<T> {
    let set = |dir: &str| c.pragma_update(None, "temp_store_directory", dir);
    let dir = c.path().and_then(|p| Path::new(p).parent()?.to_str());
    if let Some(Err(e)) = dir.map(set) {
        tracing::debug!("temporary files stay in their usual place: {e}");
    }
    let done = work(c);
    let _ = set("");
    done
}

fn json_err(msg: &str) -> DbError {
    DbError::Json(serde_json::Error::custom(msg.to_string()))
}

fn invalid_input(msg: &str) -> DbError {
    DbError::Sqlite(rusqlite::Error::ToSqlConversionFailure(
        msg.to_string().into(),
    ))
}

/// `round(100 * good / total)` with Python's "banker's rounding" (round half to even), using integer arithmetic only.
/// Returns 0 when `total <= 0` or `good < 0` (the old version raised ZeroDivisionError when `total == 0`; the API layer rejected that case first).
pub fn percent_round_half_even(good: i64, total: i64) -> i64 {
    if total <= 0 || good < 0 {
        return 0;
    }
    let num = i128::from(good) * 100;
    let tot = i128::from(total);
    let q = num / tot;
    let r = num % tot;
    let twice = r * 2;
    let up = twice > tot || (twice == tot && q % 2 == 1);
    i64::try_from(if up { q + 1 } else { q }).unwrap_or(i64::MAX)
}

/// A transaction that is rolled back on failure. The caller holds the lock on `conn`.
fn run_tx<T>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T, DbError>,
) -> Result<T, DbError> {
    conn.execute_batch("BEGIN IMMEDIATE")?;
    match f(conn) {
        Ok(v) => match conn.execute_batch("COMMIT") {
            Ok(()) => Ok(v),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                Err(DbError::Sqlite(e))
            }
        },
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>, DbError> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key=?1", params![key], |r| {
            r.get::<_, String>(0)
        })
        .optional()?)
}

/// Any study record of any user (the old `stats` table is no longer read: its rows were claimed into `user_stats`).
fn has_progress(conn: &Connection) -> Result<bool, DbError> {
    let n: i64 = conn.query_row(
        "SELECT (SELECT COUNT(*) FROM user_stats) + (SELECT COUNT(*) FROM attempts) n",
        [],
        |r| r.get(0),
    )?;
    Ok(n != 0)
}

struct StoredQuestion {
    id: String,
    sheet: String,
    row_no: i64,
    data: String,
    active: bool,
    bank_id: Option<i64>,
}

/// Column list matching [`stored_question`].
const QUESTION_COLUMNS: &str = "id, sheet, row_no, data, active, bank_id";

fn stored_question(r: &rusqlite::Row<'_>) -> rusqlite::Result<StoredQuestion> {
    Ok(StoredQuestion {
        id: r.get(0)?,
        sheet: r.get(1)?,
        row_no: r.get(2)?,
        data: r.get(3)?,
        active: r.get::<_, i64>(4)? != 0,
        bank_id: r.get(5)?,
    })
}

/// (sheet, active, retired) per (bank, sheet) group, banks without an id first; `filter` is an optional `WHERE` clause. A bank's
/// sheets are in the order of their first ACTIVE question, the order of the workbook; sheets with only retired questions come
/// last (an old retired row keeps its old `seq`, which says nothing about today's workbook). `banks::banks_json` sorts by the
/// same rule. Covered by `idx_questions_layout`.
fn sheet_groups<P: rusqlite::Params>(
    conn: &Connection,
    filter: &str,
    p: P,
) -> Result<Vec<(String, i64, i64)>, DbError> {
    let mut st = conn.prepare(&format!(
        "SELECT sheet, COALESCE(SUM(active=1), 0), COALESCE(SUM(active=0), 0) FROM questions {filter} \
         GROUP BY bank_id, sheet ORDER BY bank_id, MIN(CASE WHEN active<>0 THEN seq END) IS NULL, \
         MIN(CASE WHEN active<>0 THEN seq END), MIN(seq), sheet"
    ))?;
    let rows = st.query_map(p, |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// `sql` must select [`QUESTION_COLUMNS`] in that order.
fn load_questions(
    conn: &Connection,
    sql: &str,
    p: impl rusqlite::Params,
) -> Result<Vec<StoredQuestion>, DbError> {
    let mut st = conn.prepare(sql)?;
    let rows = st.query_map(p, stored_question)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// A question as `/api/bank` shows it: the stored data, then `id`, `sheet`, `row`, `bank`.
fn question_object(r: &StoredQuestion) -> Result<Map<String, Value>, DbError> {
    let mut q = parse_data(&r.data)?;
    q.insert("id".to_string(), Value::String(r.id.clone()));
    q.insert("sheet".to_string(), Value::String(r.sheet.clone()));
    q.insert("row".to_string(), Value::from(r.row_no));
    q.insert("bank".to_string(), Value::from(r.bank_id));
    Ok(q)
}

/// Whether `text` (a stored question text with the four appended keys) is ONE JSON object in which `id`, `sheet`, `row` and
/// `bank` appear once. A stored text that already holds one of them must go through [`question_object`], which replaces it.
fn plain_question(text: &[u8]) -> bool {
    struct Keys;
    impl<'de> serde::de::Visitor<'de> for Keys {
        type Value = bool;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("an object")
        }
        fn visit_map<A: serde::de::MapAccess<'de>>(self, mut m: A) -> Result<bool, A::Error> {
            let mut appended = 0;
            while let Some(key) = m.next_key::<std::borrow::Cow<'de, str>>()? {
                m.next_value::<serde::de::IgnoredAny>()?;
                if matches!(key.as_ref(), "id" | "sheet" | "row" | "bank") {
                    appended += 1;
                }
            }
            Ok(appended == 4)
        }
    }
    let mut de = serde_json::Deserializer::from_slice(text);
    serde::Deserializer::deserialize_map(&mut de, Keys).unwrap_or(false) && de.end().is_ok()
}

/// `sheets` of `/api/bank`: the groups of [`sheet_groups`], a name that several banks use counted together at its first place.
fn sheets_json(groups: Vec<(String, i64, i64)>) -> Value {
    let mut order: Vec<(String, i64, i64)> = Vec::new();
    let mut pos: HashMap<String, usize> = HashMap::new();
    for (sheet, usable, inactive) in groups {
        match pos.get(&sheet).copied().and_then(|i| order.get_mut(i)) {
            Some(entry) => {
                entry.1 += usable;
                entry.2 += inactive;
            }
            None => {
                pos.insert(sheet.clone(), order.len());
                order.push((sheet, usable, inactive));
            }
        }
    }
    order
        .iter()
        .filter(|(_, usable, inactive)| *usable != 0 || *inactive != 0)
        .map(|(name, usable, inactive)| json!({"name": name, "usable": usable, "inactive": inactive, "total": usable, "skipped": []}))
        .collect()
}

fn parse_data(data: &str) -> Result<Map<String, Value>, DbError> {
    match serde_json::from_str::<Value>(data)? {
        Value::Object(m) => Ok(m),
        _ => Err(json_err("question data is not a JSON object")),
    }
}

fn drop_key(v: Value, key: &str) -> Value {
    match v {
        Value::Object(m) => Value::Object(m.into_iter().filter(|(k, _)| k != key).collect()),
        other => other,
    }
}

/// The old `_q_hash`: JSON text with `row` removed, keys sorted, and `ensure_ascii=False`.
fn question_hash(q: &Question) -> Result<String, DbError> {
    let v = serde_json::to_value(q)?;
    Ok(pyjson::canonical(&drop_key(v, "row"))?)
}

fn stored_hash(r: &StoredQuestion) -> Result<String, DbError> {
    let mut obj = parse_data(&r.data)?;
    obj.insert("id".to_string(), Value::String(r.id.clone()));
    obj.insert("sheet".to_string(), Value::String(r.sheet.clone()));
    obj.insert("row".to_string(), Value::from(r.row_no));
    Ok(pyjson::canonical(&drop_key(Value::Object(obj), "row"))?)
}

/// The JSON stored in `questions.data`: all fields except id / sheet / row, in the declaration order of `Question`.
fn question_data_json(q: &Question) -> Result<String, DbError> {
    let Value::Object(m) = serde_json::to_value(q)? else {
        return Err(json_err("question did not serialise to an object"));
    };
    let data: Map<String, Value> = m
        .into_iter()
        .filter(|(k, _)| k != "id" && k != "sheet" && k != "row")
        .collect();
    Ok(pyjson::to_string(&Value::Object(data))?)
}

struct SheetAgg {
    name: String,
    total: i64,
    usable: i64,
    skipped: Vec<SkippedRow>,
    /// Rows imported with a warning (six-column layout); shown in the preview only when there are some
    warnings: Vec<SkippedRow>,
    added: i64,
    updated: i64,
    removed: i64,
    restored: i64,
    /// v3.7: pictures used per column A-F, and the notes about pictures (see [`ParsedSheet`])
    figures: [i64; 6],
    figure_notes: Vec<FigureNote>,
}

impl SheetAgg {
    fn new(name: &str, total: i64, usable: i64, skipped: Vec<SkippedRow>) -> Self {
        SheetAgg {
            name: name.to_string(),
            total,
            usable,
            skipped,
            warnings: Vec::new(),
            added: 0,
            updated: 0,
            removed: 0,
            restored: 0,
            figures: [0; 6],
            figure_notes: Vec::new(),
        }
    }
    fn to_value(&self) -> Result<Value, DbError> {
        let mut v = json!({
            "name": self.name,
            "total": self.total,
            "usable": self.usable,
            "skipped": serde_json::to_value(&self.skipped)?,
            "added": self.added,
            "updated": self.updated,
            "removed": self.removed,
            "restored": self.restored,
        });
        // Only sheets with warnings get the key, so the plan of a 3 / 4-column file stays byte-identical
        if !self.warnings.is_empty() {
            if let Value::Object(m) = &mut v {
                m.insert(
                    "warnings".to_string(),
                    serde_json::to_value(&self.warnings)?,
                );
            }
        }
        // v3.7: likewise only for sheets with pictures. The list is cut here, so no answer carries thousands of notes
        if let Value::Object(m) = &mut v {
            if self.figures.iter().any(|n| *n > 0) {
                m.insert("figures".to_string(), json!(self.figures));
            }
            if !self.figure_notes.is_empty() {
                let shown = &self.figure_notes[..self.figure_notes.len().min(SKIP_SHOWN)];
                m.insert("figureNotes".to_string(), serde_json::to_value(shown)?);
                let more = self.figure_notes.len() - shown.len();
                if more > 0 {
                    m.insert("figureNotesMore".to_string(), Value::from(more));
                    // The list no longer tells how many pictures are left out, so the number is said
                    let refused = self.figure_notes.iter().filter(|n| !n.used()).count();
                    m.insert("figureNotesRefused".to_string(), Value::from(refused));
                }
            }
        }
        Ok(v)
    }
}

struct Aggregator {
    aggs: Vec<SheetAgg>,
    pos: HashMap<String, usize>,
}

impl Aggregator {
    fn new(sheets: &[ParsedSheet]) -> Self {
        let mut a = Aggregator {
            aggs: Vec::new(),
            pos: HashMap::new(),
        };
        for s in sheets {
            let mut agg = SheetAgg::new(&s.name, s.total, s.usable, s.skipped.clone());
            agg.warnings.clone_from(&s.warnings);
            agg.figures = s.figures;
            agg.figure_notes.clone_from(&s.figure_notes);
            match a.pos.get(&s.name).copied() {
                Some(i) => {
                    if let Some(slot) = a.aggs.get_mut(i) {
                        *slot = agg;
                    }
                }
                None => {
                    a.pos.insert(s.name.clone(), a.aggs.len());
                    a.aggs.push(agg);
                }
            }
        }
        a
    }
    /// Gets (creating it if needed) the stats of a sheet; for "a sheet that has only retired questions" the old version created one with `setdefault`.
    fn entry(&mut self, name: &str) -> Option<&mut SheetAgg> {
        let i = match self.pos.get(name).copied() {
            Some(i) => i,
            None => {
                let i = self.aggs.len();
                self.aggs.push(SheetAgg::new(name, 0, 0, Vec::new()));
                self.pos.insert(name.to_string(), i);
                i
            }
        };
        self.aggs.get_mut(i)
    }
}

struct PlanOut {
    json: Value,
    added: i64,
    updated: i64,
    restored: i64,
    removed: i64,
    skipped: i64,
}

fn len_i64(n: usize) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

/// How many of `ids` have study statistics (of any user: an import affects every user's notebook).
fn count_stats_for(conn: &Connection, ids: &[&str]) -> Result<i64, DbError> {
    let mut total = 0i64;
    for chunk in ids.chunks(IN_CHUNK) {
        let marks = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT COUNT(DISTINCT question_id) c FROM user_stats WHERE question_id IN ({marks})"
        );
        let n: i64 =
            conn.query_row(&sql, rusqlite::params_from_iter(chunk.iter()), |r| r.get(0))?;
        total += n;
    }
    Ok(total)
}

/// The old `plan_import`: read-only. Compares against the questions of bank `bank_id` only (`None`: a bank that does not exist yet,
/// so every question is `added`). `questions` must already carry the ids used in that bank (see `banks::scoped_questions`).
/// Rows are read in rowid order, the same order the old full-table scan produced.
fn compute_plan(
    conn: &Connection,
    bank_id: Option<i64>,
    sheets: &[ParsedSheet],
    questions: &[Question],
) -> Result<PlanOut, DbError> {
    let rows = match bank_id {
        Some(b) => load_questions(
            conn,
            &format!("SELECT {QUESTION_COLUMNS} FROM questions WHERE bank_id=?1 ORDER BY rowid"),
            params![b],
        )?,
        None => Vec::new(),
    };
    let index: HashMap<&str, usize> = rows
        .iter()
        .enumerate()
        .map(|(i, r)| (r.id.as_str(), i))
        .collect();
    let new_ids: HashSet<&str> = questions.iter().map(|q| q.id.as_str()).collect();

    let (mut added, mut updated, mut restored): (Vec<&Question>, Vec<&Question>, Vec<&Question>) =
        (Vec::new(), Vec::new(), Vec::new());
    let mut unchanged = 0i64;
    for q in questions {
        match index.get(q.id.as_str()).and_then(|&i| rows.get(i)) {
            None => added.push(q),
            Some(r) if !r.active => restored.push(q),
            Some(r) => {
                // Equal text is the normal case of a re-import; the hashes also match a stored text with another key order
                let same = r.sheet == q.sheet && r.data == question_data_json(q)?;
                if !same && stored_hash(r)? != question_hash(q)? {
                    updated.push(q);
                } else {
                    unchanged += 1;
                }
            }
        }
    }
    let removed: Vec<&StoredQuestion> = rows
        .iter()
        .filter(|r| r.active && !new_ids.contains(r.id.as_str()))
        .collect();

    let mut agg = Aggregator::new(sheets);
    for q in &added {
        if let Some(a) = agg.entry(&q.sheet) {
            a.added += 1;
        }
    }
    for q in &updated {
        if let Some(a) = agg.entry(&q.sheet) {
            a.updated += 1;
        }
    }
    for q in &restored {
        if let Some(a) = agg.entry(&q.sheet) {
            a.restored += 1;
        }
    }
    for r in &removed {
        if let Some(a) = agg.entry(&r.sheet) {
            a.removed += 1;
        }
    }

    let mut samples = Vec::new();
    for r in removed.iter().take(5) {
        let stem = parse_data(&r.data)?
            .get("stem")
            .and_then(Value::as_str)
            .map(|s| s.chars().take(40).collect::<String>())
            .unwrap_or_default();
        samples.push(Value::String(stem));
    }
    let removed_ids: Vec<&str> = removed.iter().map(|r| r.id.as_str()).collect();
    let removed_stats = count_stats_for(conn, &removed_ids)?;

    let sheet_values = agg
        .aggs
        .iter()
        .map(SheetAgg::to_value)
        .collect::<Result<Vec<_>, _>>()?;
    let skipped: i64 = sheets.iter().map(|s| len_i64(s.skipped.len())).sum();
    let warnings: i64 = sheets.iter().map(|s| len_i64(s.warnings.len())).sum();
    let out = PlanOut {
        json: Value::Null,
        added: len_i64(added.len()),
        updated: len_i64(updated.len()),
        restored: len_i64(restored.len()),
        removed: len_i64(removed.len()),
        skipped,
    };
    let json = json!({
        "sheets": sheet_values,
        "added": out.added,
        "updated": out.updated,
        "unchanged": unchanged,
        "restored": out.restored,
        "removed": out.removed,
        "skipped": out.skipped,
        "usable": len_i64(questions.len()),
        "removed_samples": samples,
        "removed_stats": removed_stats,
    });
    // Six-column files: how many imported rows have a warning (left out when there is none, as in older versions)
    let mut json = json;
    if warnings > 0 {
        if let Value::Object(m) = &mut json {
            m.insert("warnings".to_string(), Value::from(warnings));
        }
    }
    // v3.7, each only when not zero
    if let Value::Object(m) = &mut json {
        let figures = questions.iter().map(|q| len_i64(q.figures.len())).sum();
        let lost = figures_lost(questions, |id| {
            index
                .get(id)
                .and_then(|&i| rows.get(i))
                .filter(|r| r.active)
        })?;
        for (key, n) in [("figures", figures), ("figuresLost", lost)] {
            if n > 0 {
                m.insert(key.to_string(), Value::from(n));
            }
        }
    }
    Ok(PlanOut { json, ..out })
}

/// How many active questions of the bank lose all pictures of a side in a language (so a file with one language left of three is
/// noticed too). A question missing from the file is not counted: it is retired and keeps its pictures.
fn figures_lost<'a>(
    questions: &[Question],
    stored: impl Fn(&str) -> Option<&'a StoredQuestion>,
) -> Result<i64, DbError> {
    let mut lost = 0;
    for q in questions {
        let Some(r) = stored(&q.id).filter(|r| r.data.contains("\"figures\"")) else {
            continue;
        };
        let data = parse_data(&r.data)?;
        let had = data.get("figures").and_then(Value::as_array);
        let gone = had.into_iter().flatten().any(|f| {
            !q.figures
                .iter()
                .any(|new| f["at"] == new.at && f["lang"] == new.lang)
        });
        lost += i64::from(gone);
    }
    Ok(lost)
}

/// The write part of an import into bank `bank_id` (inside the caller's transaction). `questions` carry the bank's ids.
fn write_import(
    c: &Connection,
    bank_id: i64,
    filename: &str,
    sheets: &[ParsedSheet],
    questions: &[Question],
    t: &str,
) -> Result<Value, DbError> {
    let plan = compute_plan(c, Some(bank_id), sheets, questions)?;
    let mut new_ids: HashSet<&str> = HashSet::with_capacity(questions.len());
    {
        let mut up = c.prepare(
            "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) VALUES(?1,?2,?3,?4,?5,1,?6,?7,?8) \
             ON CONFLICT(id) DO UPDATE SET sheet=excluded.sheet, row_no=excluded.row_no, seq=excluded.seq, \
             data=excluded.data, active=1, updated_at=excluded.updated_at, bank_id=excluded.bank_id",
        )?;
        for (seq, q) in questions.iter().enumerate() {
            new_ids.insert(q.id.as_str());
            let data = question_data_json(q)?;
            up.execute(params![
                q.id,
                q.sheet,
                q.row,
                len_i64(seq),
                data,
                t,
                t,
                bank_id
            ])?;
        }
    }
    // Questions of this bank missing from the uploaded file -> retired (study records are kept); other banks are untouched.
    // Rowid order = the order of the old full-table scan, which decides the retired questions' `seq`.
    let base = questions.len();
    let active_ids: Vec<String> = {
        let mut st =
            c.prepare("SELECT id FROM questions WHERE active=1 AND bank_id=?1 ORDER BY rowid")?;
        let rows = st.query_map(params![bank_id], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let gone: Vec<&String> = active_ids
        .iter()
        .filter(|id| !new_ids.contains(id.as_str()))
        .collect();
    {
        let mut down =
            c.prepare("UPDATE questions SET active=0, seq=?1, updated_at=?2 WHERE id=?3")?;
        for (i, qid) in gone.iter().enumerate() {
            down.execute(params![len_i64(base + i), t, qid])?;
        }
    }
    write_figures(c, bank_id, questions, t)?;
    c.execute(
        "INSERT INTO imports(at, filename, added, updated, removed, restored, skipped, total, bank_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        params![t, filename, plan.added, plan.updated, plan.removed, plan.restored, plan.skipped, len_i64(questions.len()), bank_id],
    )?;
    Ok(plan.json)
}

/// v3.7: the pictures no question of the bank names any more go first (so their pages are used again), then the new ones come.
/// Retired questions count too. A row whose data is not valid JSON names nothing instead of failing the import.
/// Neither does an entry without a hash (`NOT IN` a list with NULL would keep every picture).
const DROP_FIGURES_SQL: &str = "DELETE FROM bank_figures WHERE bank_id=?1 AND hash NOT IN (\
    SELECT f.hash FROM (\
    SELECT CASE WHEN j.type='object' THEN json_extract(j.value, '$.hash') END hash FROM questions q, \
    json_each(CASE WHEN json_valid(q.data) THEN q.data ELSE '{}' END, '$.figures') j \
    WHERE q.bank_id=?1) f WHERE f.hash IS NOT NULL)";

pub(super) fn drop_unused_figures(c: &Connection, bank_id: i64) -> Result<(), DbError> {
    c.execute(DROP_FIGURES_SQL, params![bank_id])?;
    Ok(())
}

fn write_figures(
    c: &Connection,
    bank_id: i64,
    questions: &[Question],
    t: &str,
) -> Result<(), DbError> {
    drop_unused_figures(c, bank_id)?;
    let mut st = c.prepare(
        "INSERT OR IGNORE INTO bank_figures(bank_id, hash, mime, width, height, added_at, bytes) VALUES(?1,?2,?3,?4,?5,?6,?7)",
    )?;
    for f in questions.iter().flat_map(|q| &q.figures) {
        if let Some(d) = &f.data {
            st.execute(params![bank_id, f.hash, d.mime, f.w, f.h, t, d.bytes])?;
        }
    }
    Ok(())
}

fn last_import(conn: &Connection, scope: &BankScope) -> Result<Option<ImportRecord>, DbError> {
    Ok(import_rows(conn, 1, scope)?.into_iter().next())
}

/// The newest `limit` import rows of the banks in `scope`, newest first.
fn import_rows(
    conn: &Connection,
    limit: i64,
    scope: &BankScope,
) -> Result<Vec<ImportRecord>, DbError> {
    // A limited scope reads every row (the history is short: one row per upload) and keeps the visible ones
    let sql_limit = if scope.is_all() { limit } else { -1 };
    let mut st = conn.prepare(
        "SELECT id, at, filename, added, updated, removed, restored, skipped, total, bank_id FROM imports ORDER BY id DESC LIMIT ?1",
    )?;
    let mut rows = st.query(params![sql_limit])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        if i64::try_from(out.len()).unwrap_or(i64::MAX) >= limit {
            break;
        }
        if !scope.allows(r.get::<_, Option<i64>>(9)?) {
            continue;
        }
        out.push(ImportRecord {
            id: r.get(0)?,
            at: r.get(1)?,
            filename: r.get(2)?,
            added: r.get(3)?,
            updated: r.get(4)?,
            removed: r.get(5)?,
            restored: r.get(6)?,
            skipped: r.get(7)?,
            total: r.get(8)?,
        });
    }
    Ok(out)
}

/// `/api/progress` of `user`. Statistics are read in the order they were first written (rowid), like the old `stats` scan.
/// With a limited `scope`, `questions` holds only the statistics of questions of visible banks (the wrong-answer notebook and
/// the review follow it); `history` is unchanged, records stay visible as history. Every history entry ends with `kind`.
fn progress_from(conn: &Connection, user: i64, scope: &BankScope) -> Result<Value, DbError> {
    let mut questions = Map::new();
    {
        let mut st = conn.prepare(if scope.is_all() {
            PROGRESS_ALL_SQL
        } else {
            PROGRESS_VISIBLE_SQL
        })?;
        let mut rows = st.query(params![user])?;
        while let Some(r) = rows.next()? {
            if !scope.is_all() && !scope.allows(r.get(7)?) {
                continue;
            }
            let id: String = r.get(0)?;
            let mut rec = Map::new();
            rec.insert("attempts".to_string(), Value::from(r.get::<_, i64>(1)?));
            rec.insert("correct".to_string(), Value::from(r.get::<_, i64>(2)?));
            rec.insert("wrong".to_string(), Value::from(r.get::<_, i64>(3)?));
            rec.insert("streak".to_string(), Value::from(r.get::<_, i64>(4)?));
            if let Some(last) = r.get::<_, Option<i64>>(5)? {
                rec.insert("last".to_string(), Value::Bool(last != 0));
            }
            if let Some(at) = r.get::<_, Option<String>>(6)?.filter(|a| !a.is_empty()) {
                rec.insert("at".to_string(), Value::String(at));
            }
            questions.insert(id, Value::Object(rec));
        }
    }
    let mut history = Vec::new();
    {
        let mut st =
            conn.prepare("SELECT at, sheets, mode, total, correct, percent, seconds, kind FROM attempts WHERE user_id=?1 ORDER BY id DESC LIMIT ?2")?;
        let mut rows = st.query(params![user, HISTORY_LIMIT])?;
        while let Some(r) = rows.next()? {
            let sheets: Value = serde_json::from_str(&r.get::<_, String>(1)?)?;
            history.push(json!({
                "at": r.get::<_, String>(0)?,
                "sheets": sheets,
                "mode": r.get::<_, String>(2)?,
                "total": r.get::<_, i64>(3)?,
                "correct": r.get::<_, i64>(4)?,
                "percent": r.get::<_, i64>(5)?,
                "seconds": r.get::<_, i64>(6)?,
                "kind": r.get::<_, String>(7)?,
            }));
        }
    }
    Ok(json!({
        "version": 1,
        "questions": Value::Object(questions),
        "history": history,
        "masterStreak": MASTER_STREAK,
    }))
}

impl Store {
    /// v3.7: one picture of a bank: its type (one of the three of [`figure_mime`]) and bytes.
    pub fn figure(
        &self,
        bank: i64,
        hash: &str,
    ) -> Result<Option<(&'static str, Vec<u8>)>, DbError> {
        let found = self.read(|c| {
            Ok(c.query_row(
                "SELECT mime, bytes FROM bank_figures WHERE bank_id=?1 AND hash=?2",
                params![bank, hash],
                |r| Ok((r.get::<_, String>(0)?, r.get(1)?)),
            )
            .optional()?)
        })?;
        Ok(found.and_then(|(mime, bytes)| Some((figure_mime(&mime)?, bytes))))
    }

    /// Opens (creating it if needed) the database and creates the tables. Timestamps use the system local time (honoring `TZ`).
    ///
    /// A schema-v1 database (v0.4 and older) is migrated to schema v2 once: if it holds any data, a consistent copy is first written
    /// to `<dir of the database>/backups/xexam-schema1-<YYYYmmdd-HHMMSS>.db`; if that copy cannot be made, opening fails and nothing
    /// is migrated. Opening an up-to-date database whose rows need no fix-up **writes nothing** (no transaction is committed;
    /// the only change a first v0.7 open makes to an older file is the switch to WAL in its header).
    ///
    /// The journal mode is WAL (see [`super::journal`]); [`Store::open_with`] takes the mode from the caller.
    pub fn open(path: &Path) -> Result<Store, DbError> {
        Self::open_with(path, Arc::new(SystemClock), JournalMode::Wal)
    }

    /// The current time as Unix seconds from this store's clock (the request path uses it, so a pinned test clock pins it).
    pub fn unix_now(&self) -> i64 {
        self.clock.unix()
    }

    /// The local time the records are written with, `YYYY-MM-DD HH:MM` (v3.9: `"now"` of `GET /api/auth/state`).
    pub fn local_now(&self) -> String {
        self.clock.now()
    }

    /// Same as [`Store::open`], but the time is supplied by the caller (for tests).
    pub fn open_with_clock(path: &Path, clock: Arc<dyn Clock>) -> Result<Store, DbError> {
        Self::open_with(path, clock, JournalMode::Wal)
    }

    /// Same as [`Store::open`], with the clock and the journal mode supplied by the caller (`main.rs` passes the mode chosen
    /// by `XEXAM_SQLITE_JOURNAL`). A mode SQLite refuses is not an error: a warning is logged and the reported mode is kept
    /// ([`Store::journal_mode`]).
    pub fn open_with(
        path: &Path,
        clock: Arc<dyn Clock>,
        journal: JournalMode,
    ) -> Result<Store, DbError> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir).map_err(|e| {
                rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CANTOPEN),
                    Some(format!("cannot create data directory: {}", e.kind())),
                )
            })?;
        }
        // Do not parse the path as a URI; treat it literally
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(path, flags)?;
        conn.busy_timeout(Duration::from_millis(5000))?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        // 32 MiB page cache (the default 2 MiB is smaller than the hot set of a large question table)
        conn.pragma_update(None, "cache_size", PAGE_CACHE_KIB)?;
        conn.pragma_update(None, "journal_size_limit", journal::WAL_SIZE_LIMIT)?;
        // The v1 text only for a new file or one older than 11: running it on an up-to-date file would re-create `stats`
        if migrate::needs_v1_schema(&conn)? {
            conn.execute_batch(SCHEMA)?;
        }
        // Check first, then write: the content of an up-to-date database stays unchanged
        let upgrade = migrate::upgrade(&conn, path, clock.as_ref())?;
        // WAL by default (v0.7): one fsync per commit with synchronous=FULL, and the readers do not wait for the writer.
        // Switched only after a successful upgrade, so an open that fails (for example because the pre-migration backup
        // cannot be written) leaves an older database file exactly as it was. The default auto-checkpoint (1000 pages)
        // stays; `checkpoint` empties the -wal file at shutdown.
        let journal_mode = journal::apply(&conn, journal);
        Ok(Store {
            readers: readers::Readers::new(path, journal_mode == JournalMode::Wal.as_str()),
            conn: Mutex::new(conn),
            clock,
            migration_backup: upgrade.backup,
            created_default_admin: upgrade.created_admin,
            converted_prerelease: upgrade.converted_prerelease,
            migration_report: upgrade.report,
            journal_mode,
            ranking_gen: AtomicU64::new(0),
            ranking_cache: Mutex::new(None),
        })
    }

    /// The journal mode in effect, as SQLite reported it when the database was opened (lower case: `wal`, `delete`, …).
    pub fn journal_mode(&self) -> &str {
        &self.journal_mode
    }

    /// `PRAGMA wal_checkpoint(TRUNCATE)` (run at a graceful shutdown): copies the `-wal` file into the database file and
    /// empties it. `Ok(None)` when the database is not in WAL mode (nothing to do).
    pub fn checkpoint(&self) -> Result<Option<Checkpoint>, DbError> {
        if self.journal_mode != JournalMode::Wal.as_str() {
            return Ok(None);
        }
        let g = self.lock();
        self.readers.close();
        Ok(Some(journal::checkpoint_truncate(&g)?))
    }

    /// Gives the room of deleted data back to the disk: `VACUUM` when more than [`COMPACT_FREE_BYTES`] and more than half of
    /// the file are free (pictures of deleted banks). `Ok(Some((before, after)))` = the file size in bytes, `Ok(None)` =
    /// nothing worth it. It needs the file to itself for a while: only at the start, before the server listens. For that time it
    /// needs room for two more copies of what is left, next to the database.
    pub fn compact(&self) -> Result<Option<(i64, i64)>, DbError> {
        self.compact_above(COMPACT_FREE_BYTES)
    }

    fn compact_above(&self, min_free: i64) -> Result<Option<(i64, i64)>, DbError> {
        let g = self.lock();
        let number = |pragma: &str| -> Result<i64, DbError> {
            Ok(g.query_row(&format!("PRAGMA {pragma}"), [], |r| r.get(0))?)
        };
        let (size, pages) = (number("page_size")?, number("page_count")?);
        let free = number("freelist_count")?;
        if free * size <= min_free || free * 2 <= pages {
            return Ok(None);
        }
        with_temp_files_beside(&g, |c| c.execute_batch("VACUUM"))?;
        // In WAL mode the new content is still in the -wal file: the database file shrinks at the checkpoint
        if self.journal_mode == JournalMode::Wal.as_str() {
            journal::checkpoint_truncate(&g)?;
        }
        Ok(Some((pages * size, number("page_count")? * size)))
    }

    /// The backup written before this open migrated the database to the current schema, if any.
    pub fn migration_backup(&self) -> Option<&Path> {
        self.migration_backup.as_deref()
    }

    /// What the upgrade to schema 11 and the every-open checks of this open removed, detached or kept (see
    /// [`MigrationReport`]); empty when nothing happened.
    pub fn migration_report(&self) -> &MigrationReport {
        &self.migration_report
    }

    /// Whether this open converted a database of a v0.7 pre-release build (schema 4 with `users.all_banks`) to the released
    /// shape (`users.new_banks`, see `migrate.rs`); [`Store::migration_backup`] is then the copy written before.
    pub fn converted_prerelease(&self) -> bool {
        self.converted_prerelease
    }

    /// v0.7: retires every active question that is not of the six-column layout (imported from the 3- or 4-column layouts,
    /// by this version before v0.7 or by an older binary after a rollback), exactly as an import retires a question that left
    /// its workbook: `active = 0`, `updated_at = now` and a `seq` after the bank's other questions (their relative order
    /// kept). Study records, statistics, the wrong-answer notebook, banks and import history stay; exams, practice and the
    /// bank's question list no longer offer the question, and the bank page counts it as retired. A bank left without active
    /// questions stays, so it can be updated with a six-column file or deleted. Nothing is deleted.
    ///
    /// Idempotent and in ONE transaction; when there is nothing to retire nothing is written (the check is read-only).
    /// Returns what was retired, per bank in id order (empty when nothing was).
    pub fn retire_old_layout_questions(&self) -> Result<Vec<RetiredBank>, DbError> {
        let t = self.clock.now();
        let g = self.lock();
        let any: bool = g.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM questions WHERE active=1 AND {OLD_LAYOUT_SQL})"),
            [],
            |r| r.get(0),
        )?;
        if !any {
            return Ok(Vec::new());
        }
        run_tx(&g, |c| {
            let old: Vec<(String, Option<i64>)> = {
                let mut st = c.prepare(&format!(
                    "SELECT id, bank_id FROM questions WHERE active=1 AND {OLD_LAYOUT_SQL} ORDER BY bank_id, seq, rowid"
                ))?;
                let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect::<Result<_, _>>()?
            };
            let mut out: Vec<RetiredBank> = Vec::new();
            let mut next_seq: HashMap<Option<i64>, i64> = HashMap::new();
            let mut first_seq =
                c.prepare("SELECT COALESCE(MAX(seq), -1) + 1 FROM questions WHERE bank_id IS ?1")?;
            let mut down =
                c.prepare("UPDATE questions SET active=0, seq=?1, updated_at=?2 WHERE id=?3")?;
            for (id, bank) in &old {
                if !next_seq.contains_key(bank) {
                    let n: i64 = first_seq.query_row(params![bank], |r| r.get(0))?;
                    next_seq.insert(*bank, n);
                }
                let seq = next_seq.entry(*bank).or_insert(0);
                down.execute(params![*seq, t, id])?;
                *seq += 1;
                match out.last_mut() {
                    Some(last) if last.id == *bank => last.retired += 1,
                    _ => out.push(RetiredBank {
                        id: *bank,
                        name: String::new(),
                        retired: 1,
                    }),
                }
            }
            let mut name_of = c.prepare("SELECT name FROM banks WHERE id=?1")?;
            for b in &mut out {
                if let Some(id) = b.id {
                    b.name = name_of
                        .query_row(params![id], |r| r.get::<_, String>(0))
                        .optional()?
                        .unwrap_or_default();
                }
            }
            Ok(out)
        })
    }

    /// Invalidates the cached Home ranking; called (under the store lock) by every writer that can change it.
    fn bump_ranking(&self) {
        self.ranking_gen.fetch_add(1, Ordering::SeqCst);
    }

    /// `PRAGMA cache_size` as the connection reports it (negative = KiB); read back by tests.
    pub fn page_cache_size(&self) -> Result<i64, DbError> {
        Ok(self
            .lock()
            .query_row("PRAGMA cache_size", [], |r| r.get(0))?)
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        let g = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        if !g.is_autocommit() {
            // The previous lock holder panicked and left an unfinished transaction
            let _ = g.execute_batch("ROLLBACK");
        }
        g
    }

    fn tx<T>(&self, f: impl FnOnce(&Connection) -> Result<T, DbError>) -> Result<T, DbError> {
        let g = self.lock();
        run_tx(&g, f)
    }

    pub fn count_active(&self) -> Result<i64, DbError> {
        self.read(|c| {
            Ok(
                c.query_row("SELECT COUNT(*) c FROM questions WHERE active=1", [], |r| {
                    r.get(0)
                })?,
            )
        })
    }

    /// `/api/bank`: key order file, mtime, error, questions, sheets (see 123_after_import_bank.json). Questions carry a trailing
    /// `bank` (their bank id). All banks are listed: grouped by bank id (ascending), each bank in `seq` order.
    pub fn bank(&self) -> Result<Value, DbError> {
        self.bank_as(&BankScope::All)
    }

    /// `/api/bank` limited to the banks in `scope` (see [`Store::bank`]): their questions and sheets only, and `file` /
    /// `mtime` of the latest import of one of those banks.
    pub fn bank_as(&self, scope: &BankScope) -> Result<Value, DbError> {
        // v1.3 (B8): only the active rows are read and parsed; the retired ones are counted by one grouped query, which also
        // gives the sheets their order (see `sheet_groups`).
        let (mut rows, groups, last) = self.read(|g| {
            let (rows, groups) = match scope {
                BankScope::All => (
                    load_questions(
                        g,
                        &format!(
                            "SELECT {QUESTION_COLUMNS} FROM questions WHERE active=1 ORDER BY bank_id, seq"
                        ),
                        [],
                    )?,
                    sheet_groups(g, "", [])?,
                ),
                // v1.1: a limited viewer reads only their own banks (the ids as one JSON array), not the whole library
                // filtered in Rust. `seq` is unique inside a bank, so the order is the one the Rust filter produced.
                BankScope::Only(ids) => {
                    let ids_json = serde_json::to_string(&ids.iter().collect::<Vec<_>>())?;
                    (
                        load_questions(
                            g,
                            &format!(
                                "SELECT {QUESTION_COLUMNS} FROM questions WHERE active=1 AND bank_id IN (SELECT value FROM json_each(?1)) ORDER BY bank_id, seq"
                            ),
                            params![ids_json],
                        )?,
                        sheet_groups(
                            g,
                            "WHERE bank_id IN (SELECT value FROM json_each(?1))",
                            params![ids_json],
                        )?,
                    )
                }
            };
            Ok((rows, groups, last_import(g, scope)?))
        })?;
        // The queries order by bank already (`idx_questions_bank`); stable, so this only guards the order
        rows.sort_by_key(|r| r.bank_id);
        let mut questions = Vec::with_capacity(rows.len());
        for r in &rows {
            questions.push(Value::Object(question_object(r)?));
        }
        Ok(json!({
            "file": last.as_ref().map(|l| l.filename.as_str()).unwrap_or(""),
            "mtime": last.as_ref().map(|l| l.at.as_str()).unwrap_or(""),
            "error": "",
            "questions": questions,
            "sheets": sheets_json(groups),
        }))
    }

    /// The body of `GET /api/bank`: byte for byte the JSON text of [`Store::bank_as`], but the stored question texts are
    /// copied instead of parsed and written again (v3.5: a large library cost many times its size in memory). A row that
    /// cannot be copied as it is (see [`plain_question`]) sends the whole answer through [`Store::bank_as`].
    pub fn bank_json_as(&self, scope: &BankScope) -> Result<Vec<u8>, DbError> {
        if let Some(body) = self.bank_json_copied(scope)? {
            return Ok(body);
        }
        Ok(pyjson::to_string(&self.bank_as(scope)?)?.into_bytes())
    }

    /// `None`: a stored text cannot be copied.
    fn bank_json_copied(&self, scope: &BankScope) -> Result<Option<Vec<u8>>, DbError> {
        let read = self.read(|g| {
            let mut out: Vec<u8> = Vec::new();
            // Where each question is in `out`; checked after the read
            let mut spans: Vec<std::ops::Range<usize>> = Vec::new();
            let last = last_import(g, scope)?;
            let (file, at) = last.map_or_else(Default::default, |l| (l.filename, l.at));
            let head = json!({ "file": file, "mtime": at, "error": "" });
            out.extend_from_slice(pyjson::to_string(&head)?.as_bytes());
            out.pop(); // the closing brace
            out.extend_from_slice(b", \"questions\": [");
            let ids = match scope {
                BankScope::All => None,
                BankScope::Only(ids) => {
                    Some(serde_json::to_string(&ids.iter().collect::<Vec<_>>())?)
                }
            };
            let only = "bank_id IN (SELECT value FROM json_each(?1))";
            let (and, filter) = match ids {
                None => (String::new(), String::new()),
                Some(_) => (format!(" AND {only}"), format!("WHERE {only}")),
            };
            let mut st = g.prepare(&format!(
                "SELECT {QUESTION_COLUMNS} FROM questions WHERE active=1{and} ORDER BY bank_id, seq"
            ))?;
            let mut rows = st.query(rusqlite::params_from_iter(ids.iter()))?;
            while let Some(r) = rows.next()? {
                if !spans.is_empty() {
                    out.extend_from_slice(b", ");
                }
                let from = out.len();
                let data = r.get_ref(3)?.as_str().map_err(rusqlite::Error::from)?;
                let Some(fields) = data.strip_suffix('}').filter(|d| d.starts_with('{')) else {
                    return Ok(None);
                };
                out.extend_from_slice(fields.as_bytes());
                if fields.len() > 1 {
                    out.extend_from_slice(b", ");
                }
                let tail = json!({
                    "id": r.get::<_, String>(0)?,
                    "sheet": r.get::<_, String>(1)?,
                    "row": r.get::<_, i64>(2)?,
                    "bank": r.get::<_, Option<i64>>(5)?,
                });
                // Without its opening brace: the fields go on
                out.extend(pyjson::to_string(&tail)?.bytes().skip(1));
                spans.push(from..out.len());
            }
            let groups = sheet_groups(g, &filter, rusqlite::params_from_iter(ids.iter()))?;
            Ok(Some((out, spans, groups)))
        })?;
        let Some((mut out, spans, groups)) = read else {
            return Ok(None);
        };
        if !spans
            .into_iter()
            .all(|s| out.get(s).is_some_and(plain_question))
        {
            return Ok(None);
        }
        out.extend_from_slice(b"], \"sheets\": ");
        out.extend_from_slice(pyjson::to_string(&sheets_json(groups))?.as_bytes());
        out.push(b'}');
        Ok(Some(out))
    }

    /// Preview against the legacy bank (uploads without `X-Bank-Target`): read-only, does not write to the database.
    pub fn plan_import(
        &self,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Value, DbError> {
        self.plan_import_for(ImportTarget::Legacy, sheets, questions)?
            .ok_or_else(|| json_err("the legacy target always exists"))
    }

    /// Preview against `target`: read-only. `Ok(None)` = the target bank does not exist.
    pub fn plan_import_for(
        &self,
        target: ImportTarget,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<Value>, DbError> {
        let g = self.lock();
        let bank = match target {
            ImportTarget::Legacy => banks::legacy_bank(&g)?,
            ImportTarget::New => None,
            ImportTarget::Bank(id) => match banks::bank_by_id(&g, id)? {
                Some(b) => Some(b),
                None => return Ok(None),
            },
        };
        let qs = banks::scoped_questions(bank.as_ref(), questions);
        Ok(Some(
            compute_plan(&g, bank.map(|b| b.id), sheets, &qs)?.json,
        ))
    }

    /// The real write against the legacy bank (created if it does not exist). See [`Store::apply_import_for`].
    pub fn apply_import(
        &self,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Value, DbError> {
        self.apply_import_for(ImportTarget::Legacy, filename, sheets, questions)?
            .map(|(plan, _)| plan)
            .ok_or_else(|| json_err("the legacy target always exists"))
    }

    /// The real write: one transaction (BEGIN IMMEDIATE … COMMIT, ROLLBACK on failure). Creates the bank for `New` (and the legacy
    /// bank for `Legacy` when it does not exist yet), recomputes the plan inside the transaction, upserts the questions, retires the
    /// bank's questions missing from the file (only within that bank), records the import and updates the bank's `filename` /
    /// `updated_at`. Returns `(plan, bank id)`; `Ok(None)` = the target bank no longer exists (nothing written).
    pub fn apply_import_for(
        &self,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.apply_import_inner(None, target, None, filename, sheets, questions, None)
    }

    /// [`Store::apply_import_for`] for the signed-in `viewer`: a bank it creates is owned by them, and updating an existing
    /// bank (the target id, or the legacy bank) requires that they may manage it, checked inside the write transaction
    /// ([`DbError::NotBankOwner`] = nothing written).
    pub fn apply_import_as(
        &self,
        viewer: &Viewer,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.apply_import_inner(
            Some(viewer),
            target,
            None,
            filename,
            sheets,
            questions,
            None,
        )
    }

    /// [`Store::apply_import_as`] that also puts a **new** bank into `category` (v3.4, administrators only; ignored for an
    /// update, the legacy bank and anyone else). A category that no longer exists leaves the bank uncategorised.
    pub fn apply_import_placed(
        &self,
        viewer: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.apply_import_inner(
            Some(viewer),
            target,
            category,
            filename,
            sheets,
            questions,
            None,
        )
    }

    /// [`Store::apply_import_placed`] of an upload whose preview said that `previewed` questions would be retired (`None` = not
    /// known). When the bank changed since and it would be more now, nothing is written: [`DbError::PreviewStale`].
    #[allow(clippy::too_many_arguments)]
    pub fn apply_import_previewed(
        &self,
        viewer: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
        previewed: Option<i64>,
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.apply_import_inner(
            Some(viewer),
            target,
            category,
            filename,
            sheets,
            questions,
            previewed,
        )
    }

    /// `actor`: the signed-in user (owner of a created bank; must manage an updated one), or `None` for an import without a
    /// user (the `import` command, the legacy API): no check, created banks belong to the first administrator.
    /// `previewed`: see [`Store::apply_import_previewed`].
    #[allow(clippy::too_many_arguments)]
    fn apply_import_inner(
        &self,
        actor: Option<&Viewer>,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
        previewed: Option<i64>,
    ) -> Result<Option<(Value, i64)>, DbError> {
        let t = self.clock.now();
        let owner = actor.map(|v| v.user);
        self.tx(|c| {
            let bank = match target {
                ImportTarget::Legacy => match banks::legacy_bank(c)? {
                    Some(b) => b,
                    None => banks::create_bank(c, filename, true, &t, owner)?,
                },
                ImportTarget::New => {
                    let b = banks::create_bank(c, filename, false, &t, owner)?;
                    if let (Some(cat), true) = (category, actor.is_some_and(|v| v.admin)) {
                        // False = the category is gone: the bank stays uncategorised
                        categories::place_new_bank(c, b.id, cat)?;
                    }
                    b
                }
                ImportTarget::Bank(id) => match banks::bank_by_id(c, id)? {
                    Some(b) => b,
                    None => return Ok(None),
                },
            };
            if let Some(v) = actor {
                if !v.manages(banks::bank_owner(c, bank.id)?) {
                    return Err(DbError::NotBankOwner);
                }
            }
            // v1.1: an AI-generated bank is never updated from a workbook (checked inside the transaction: nothing written)
            if banks::is_ai_bank(c, bank.id)? {
                return Err(DbError::AiBank);
            }
            let qs = banks::scoped_questions(Some(&bank), questions);
            let plan = write_import(c, bank.id, filename, sheets, &qs, &t)?;
            if previewed.is_some_and(|n| plan["removed"].as_i64().is_some_and(|now| now > n)) {
                return Err(DbError::PreviewStale); // the transaction is rolled back
            }
            c.execute(
                "UPDATE banks SET filename=?1, updated_at=?2 WHERE id=?3",
                params![filename, t, bank.id],
            )?;
            Ok(Some((plan, bank.id)))
        })
    }

    pub fn import_history(&self, limit: i64) -> Result<Vec<ImportRecord>, DbError> {
        let g = self.lock();
        import_rows(&g, limit, &BankScope::All)
    }

    /// `/api/imports` as `viewer` sees it: everything for an administrator, the history of the banks they own for a bank
    /// manager (nothing for anyone else).
    pub fn import_history_as(
        &self,
        viewer: &Viewer,
        limit: i64,
    ) -> Result<Vec<ImportRecord>, DbError> {
        let g = self.lock();
        let scope = if viewer.admin {
            BankScope::All
        } else if viewer.can_manage {
            BankScope::Only(banks::owned_banks(&g, viewer.user)?)
        } else {
            BankScope::Only(Default::default())
        };
        import_rows(&g, limit, &scope)
    }

    /// `/api/progress` of `user`: `{"version":1,"questions":{…},"history":[…],"masterStreak":2}`
    pub fn progress(&self, user: i64) -> Result<Value, DbError> {
        self.progress_as(user, &BankScope::All)
    }

    /// `/api/progress` of `user`, with the statistics of the questions in `scope` only (see [`progress_from`]).
    pub fn progress_as(&self, user: i64, scope: &BankScope) -> Result<Value, DbError> {
        self.read(|c| progress_from(c, user, scope))
    }

    /// Records an exam without per-question answers (every detail row is stored as unanswered). See [`Store::record_attempt_with_answers`].
    pub fn record_attempt(&self, user: i64, attempt: &Attempt) -> Result<Value, DbError> {
        self.record_attempt_with_answers(user, attempt, &[])
    }

    /// Records an exam in one transaction: updates `stats`, inserts the `attempts` row (with the `banks` snapshot of the questions'
    /// banks, in order of first appearance) and one `attempt_items` row per result (`answers[i]` belongs to `results[i]`; missing
    /// entries are stored as NULL), then keeps only the newest `RECORD_RETENTION` exams of `user` (their detail rows go with
    /// them). Everything belongs to `user`. Returns their `/api/progress`.
    ///
    /// Only questions that still exist are counted (v0.6.5): an exam started before its question bank was deleted, or a result
    /// with a made-up id, must not write statistics or detail rows for a question that is gone, nor an exam record that no later
    /// bank deletion could ever find. Such results are left out of the totals and the record; their ids come back in
    /// `"notCounted"` (only when there are any) so the page can say so. Retired questions (`active = 0`, left over from a
    /// re-import) still exist and are counted. When no result is left, nothing is written: [`DbError::QuestionsGone`].
    pub fn record_attempt_with_answers(
        &self,
        user: i64,
        attempt: &Attempt,
        answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        self.record_attempt_as(user, &BankScope::All, attempt, answers)
    }

    /// [`Store::record_attempt_with_answers`] for a user who may see only the banks in `scope` (v0.6.5): a question of a bank
    /// outside it is treated exactly like a question that no longer exists (left out, listed in `"notCounted"`), so a made-up
    /// or stale request can never write statistics for a bank the user cannot see. The record keeps `attempt.kind`; a practice
    /// session updates the statistics (the wrong-answer notebook) exactly like an exam. Returns `/api/progress` limited to
    /// `scope`.
    pub fn record_attempt_as(
        &self,
        user: i64,
        scope: &BankScope,
        attempt: &Attempt,
        answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        self.record_attempt_tagged(user, scope, attempt, answers, &SessionTag::default())
    }

    /// [`Store::record_attempt_as`] that also stores the session key and start time of `tag` in the record (v0.9; NULL for
    /// what is `None`). The answer is `/api/progress` plus, when there are any, `"notCounted"`, plus `"duplicate": true` when
    /// the save was a repeat of an existing record (v1.3; nothing was written) and `"differs": true` when that record holds
    /// other answers than this request (v3.8: the session was finished twice, the first result counts), plus the record's
    /// `"recordId"` (the `attempts.id`), always last.
    ///
    /// v3.8: a session shared by several devices has one start time, the one the server got with its state, whatever `tag`
    /// says: two devices whose clocks differ save one record, not two.
    ///
    /// v1.1, the not-answered rule: for an exam with `attempt.end` set (every exam the v1.1 page saves, timed or not, handed
    /// in by hand or at time-up) a result that is not correct AND has an empty answer ([`is_empty_answer`]: missing, null,
    /// `[]`, `[null, ...]`) is *unanswered*: it is neither wrong nor in the wrong-answer notebook. Its detail row is stored
    /// with answer NULL and correct 0, it writes no `user_stats` row (no `INSERT`, no update), but it counts in `total`
    /// (the score is correct / all). The record stores `ended` (and `time_limit` for a timed exam). An exam with `end: None`
    /// (what a record written before v1.1 stands for) keeps the v1.0 rule: an empty answer is wrong and writes statistics.
    ///
    /// v3.8: a question of a practice that was never checked (not correct, empty answer) writes no `user_stats` row either.
    /// Its detail row and the score stay as they were: it counts as not answered.
    ///
    /// `tag.ago` (v3.8): the session was finished that many seconds before now (a result kept offline and sent later). The
    /// record gets that time, and so do the statistics, unless the question was answered again since: then its time, `last`
    /// and `streak` stay those of the newer answer.
    ///
    /// v3.9: the record also counts in the study day of its time (`study_days`), once, whatever happens to it later.
    pub fn record_attempt_tagged(
        &self,
        user: i64,
        scope: &BankScope,
        attempt: &Attempt,
        answers: &[Option<Value>],
        tag: &SessionTag,
    ) -> Result<Value, DbError> {
        if attempt.results.is_empty() {
            return Err(invalid_input("an attempt needs at least one result"));
        }
        let answer_texts = (0..attempt.results.len())
            .map(|i| {
                answers
                    .get(i)
                    .and_then(Option::as_ref)
                    .map(pyjson::to_string)
                    .transpose()
            })
            .collect::<Result<Vec<Option<String>>, _>>()?;
        // v1.1: only an exam saved with `end` set follows the not-answered rule and stores the two attempt columns. `TimeUp`
        // without a valid limit is a hand-in and a limit outside 60 ..= 36000 is not stored, so the column CHECKs never fire.
        let exam_end = match (attempt.kind, attempt.end) {
            (AttemptKind::Exam, Some(end)) => Some(end),
            _ => None,
        };
        let stored_limit = attempt
            .limit
            .filter(|l| exam_end.is_some() && (60..=36_000).contains(l));
        let stored_end = exam_end.map(|e| match (e, stored_limit) {
            (AttemptEnd::TimeUp, Some(_)) => AttemptEnd::TimeUp.as_str(),
            _ => AttemptEnd::Submit.as_str(),
        });
        let late = tag.ago > 0;
        let t = if late {
            self.clock.ago(tag.ago)
        } else {
            self.clock.now()
        };
        let g = self.lock();
        self.bump_ranking();
        let (not_counted, record_id, repeat) = run_tx(&g, |c| {
            users::ensure_active(c, user)?;
            let shared = match tag.key.as_deref() {
                Some(key) => saved::started_at_of(c, user, key)?,
                None => None,
            };
            let started_at = shared.or(tag.started_at);
            // v1.3, idempotent save: a record of this session (same key, start time and kind) already exists, so a retry
            // after a lost answer writes nothing and gets the same record id back
            if let (Some(key), Some(started)) = (tag.key.as_deref(), started_at) {
                if let Some(id) = records::find_attempt(
                    c,
                    user,
                    key,
                    &started.to_string(),
                    attempt.kind.as_str(),
                )? {
                    // Work out which sent questions the stored record left out, so a retry keeps the same `notCounted`
                    let stored: std::collections::HashSet<String> = c
                        .prepare("SELECT question_id FROM attempt_items WHERE attempt_id=?1")?
                        .query_map(params![id], |row| row.get::<_, String>(0))?
                        .collect::<Result<_, _>>()?;
                    // Only when more results were sent than the record's total did the first save leave some out (or a sheet
                    // or bank was deleted since with its records: those questions are not counted any more either)
                    let total: i64 = c.query_row(
                        "SELECT total FROM attempts WHERE id=?1",
                        params![id],
                        |row| row.get(0),
                    )?;
                    let missing = attempt
                        .results
                        .len()
                        .saturating_sub(usize::try_from(total).unwrap_or(0));
                    let gone: Vec<String> = attempt
                        .results
                        .iter()
                        .filter(|r| !stored.contains(&r.id))
                        .map(|r| r.id.clone())
                        .take(missing)
                        .collect();
                    let differs = differs_from_stored(
                        c,
                        id,
                        scope,
                        &attempt.results,
                        &answer_texts,
                        exam_end.is_some(),
                    )?;
                    return Ok((gone, id, Some(differs)));
                }
            }
            // Split the results into the questions that still exist and those that are gone (checked inside the transaction,
            // so a bank deleted at the same moment is either fully counted before or fully left out after)
            let mut kept = Vec::new();
            let mut gone = Vec::new();
            {
                // Some(bank) = the question exists (bank None: a row without a bank, from an older binary)
                let mut bank_of = c.prepare(BANK_OF_SQL)?;
                for (r, answer) in attempt.results.iter().zip(&answer_texts) {
                    let bank: Option<Option<i64>> = bank_of
                        .query_row(params![r.id], |row| row.get(0))
                        .optional()?;
                    if bank.is_some_and(|b| scope.allows(b)) {
                        kept.push((r, answer));
                    } else {
                        gone.push(r.id.clone());
                    }
                }
            }
            if kept.is_empty() {
                return Err(DbError::QuestionsGone);
            }
            // v1.1: the unanswered results of an exam saved under the not-answered rule (index-aligned with `kept`)
            let unanswered: Vec<bool> = kept
                .iter()
                .map(|(r, answer)| exam_end.is_some() && not_answered(r, answer))
                .collect();
            let total = len_i64(kept.len());
            let good = len_i64(kept.iter().filter(|(r, _)| r.correct).count());
            let percent = percent_round_half_even(good, total);
            {
                let mut ins = c.prepare(
                    "INSERT OR IGNORE INTO user_stats(user_id, question_id) VALUES(?1, ?2)",
                )?;
                let mut ok = c.prepare(
                    "UPDATE user_stats SET attempts=attempts+1, correct=correct+1, streak=streak+1, last=1, at=?1 WHERE user_id=?2 AND question_id=?3",
                )?;
                let mut bad = c.prepare(
                    "UPDATE user_stats SET attempts=attempts+1, wrong=wrong+1, streak=0, last=0, at=?1 WHERE user_id=?2 AND question_id=?3",
                )?;
                // Only for a late result: the question was answered again after it
                let mut newer = c.prepare(
                    "UPDATE user_stats SET attempts=attempts+1, correct=correct+?1, wrong=wrong+1-?1 WHERE user_id=?2 AND question_id=?3 AND at > ?4",
                )?;
                for ((r, answer), skip) in kept.iter().zip(&unanswered) {
                    // A practice question that was never checked, too
                    if *skip || (attempt.kind == AttemptKind::Practice && not_answered(r, answer)) {
                        continue;
                    }
                    if late && newer.execute(params![r.correct, user, r.id, t])? > 0 {
                        continue;
                    }
                    ins.execute(params![user, r.id])?;
                    if r.correct {
                        ok.execute(params![t, user, r.id])?;
                    } else {
                        bad.execute(params![t, user, r.id])?;
                    }
                }
            }
            let counted: Vec<_> = kept.iter().map(|(r, _)| (*r).clone()).collect();
            let banks_json = records::bank_snapshot(c, &counted)?;
            // The record names the sheets the client sent; when questions were left out, only those sheets that a counted
            // question belongs to (a deleted bank's sheets must not show on a record none of whose questions came from them)
            let sheets_json = if gone.is_empty() {
                pyjson::to_string(&attempt.sheets)?
            } else {
                pyjson::to_string(&counted_sheets(c, &attempt.sheets, &counted)?)?
            };
            c.execute(
                "INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, banks, user_id, kind, session_key, started_at, time_limit, ended) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![t, sheets_json, attempt.mode, total, good, percent, attempt.seconds, banks_json, user, attempt.kind.as_str(), tag.key, started_at, stored_limit, stored_end],
            )?;
            let attempt_id = c.last_insert_rowid();
            {
                let mut item = c.prepare(
                    "INSERT INTO attempt_items(attempt_id, seq, question_id, answer, correct) VALUES(?1,?2,?3,?4,?5)",
                )?;
                for (seq, ((r, answer), skip)) in kept.iter().zip(&unanswered).enumerate() {
                    // An unanswered result stores NULL (an empty list sent by the page is not kept), correct 0
                    let stored: Option<&String> = if *skip { None } else { answer.as_ref() };
                    item.execute(params![attempt_id, len_i64(seq), r.id, stored, r.correct])?;
                }
            }
            days::add(c, attempt_id)?;
            // Keep only the most recent RECORD_RETENTION sessions (and their detail); `/api/progress` still shows HISTORY_LIMIT
            records::prune(c, user, RECORD_RETENTION)?;
            Ok((gone, attempt_id, None))
        })?;
        drop(g);
        let mut progress = self.progress_as(user, scope)?;
        if !not_counted.is_empty() {
            if let Some(obj) = progress.as_object_mut() {
                obj.insert("notCounted".to_string(), json!(not_counted));
            }
        }
        if let Some(obj) = progress.as_object_mut() {
            if let Some(differs) = repeat {
                obj.insert("duplicate".to_string(), json!(true));
                if differs {
                    obj.insert("differs".to_string(), json!(true));
                }
            }
            obj.insert("recordId".to_string(), json!(record_id));
        }
        Ok(progress)
    }

    /// `/api/reset`: empties `user`'s per-question stats, their study days and every exam record of theirs (with its detail).
    pub fn reset_progress(&self, user: i64) -> Result<Value, DbError> {
        let g = self.lock();
        self.bump_ranking();
        run_tx(&g, |c| records::delete_user_records(c, user, true))?;
        progress_from(&g, user, &BankScope::All)
    }

    /// Migration of the old progress.json into the study records of the first administrator (the account that claimed the data
    /// of earlier versions). Returns (whether anything was migrated, message): the Chinese message of the reference
    /// implementation (see [`LegacyMigration::message`]). On a malformed file returns (false, message) without crashing.
    pub fn migrate_legacy_progress(&self, path: &Path) -> Result<(bool, String), DbError> {
        let outcome = self.migrate_legacy_progress_outcome(path)?;
        Ok((outcome.migrated(), outcome.message()))
    }

    /// [`Store::migrate_legacy_progress`], returning what happened (the command-line program prints it in English).
    pub fn migrate_legacy_progress_outcome(&self, path: &Path) -> Result<LegacyMigration, DbError> {
        let g = self.lock();
        self.bump_ranking();
        if get_meta(&g, "legacy_migrated")?.is_some_and(|v| !v.is_empty()) {
            return Ok(LegacyMigration::AlreadyMigrated);
        }
        if !path.is_file() {
            return Ok(LegacyMigration::NotFound);
        }
        let (qs, hist) = match legacy_progress::load(path) {
            Ok(x) => x,
            Err(e) => return Ok(LegacyMigration::Unreadable(e)),
        };
        if has_progress(&g)? {
            return Ok(LegacyMigration::HasRecords);
        }
        let (stats, attempts) = match legacy_progress::convert(&qs, &hist) {
            Ok(x) => x,
            Err(e) => return Ok(LegacyMigration::Malformed(e)),
        };
        let Some(owner) = users::owner_admin(&g)? else {
            return Ok(LegacyMigration::NoAdmin);
        };
        let t = self.clock.now();
        let res = run_tx(&g, |c| {
            if has_progress(c)? {
                return Ok(false);
            }
            write_legacy_rows(c, owner, &stats, &attempts, &t)?;
            Ok(true)
        });
        match res {
            Ok(true) => Ok(LegacyMigration::Migrated {
                sessions: hist.len(),
                questions: qs.len(),
            }),
            Ok(false) => Ok(LegacyMigration::HasRecords),
            Err(DbError::Sqlite(rusqlite::Error::SqliteFailure(e, _)))
                if e.code == rusqlite::ErrorCode::ConstraintViolation =>
            {
                Ok(LegacyMigration::Constraint)
            }
            Err(e) => Err(e),
        }
    }
}

/// What a migration of the old progress.json did (see [`Store::migrate_legacy_progress_outcome`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LegacyMigration {
    /// Migrated: this many exam sessions and the statistics of this many questions
    Migrated { sessions: usize, questions: usize },
    /// The database says it was migrated before (the normal case on every later start)
    AlreadyMigrated,
    /// There is no progress.json at that path
    NotFound,
    /// The file cannot be read or is not the expected JSON (the reason, in English)
    Unreadable(String),
    /// The database already has study records: nothing is overwritten
    HasRecords,
    /// The file has malformed content (the reason, in English); nothing was migrated
    Malformed(String),
    /// The rows do not satisfy the table constraints; nothing was migrated
    Constraint,
    /// The database has no administrator to give the records to
    NoAdmin,
}

impl LegacyMigration {
    /// Whether anything was migrated.
    pub fn migrated(&self) -> bool {
        matches!(self, LegacyMigration::Migrated { .. })
    }

    /// The Chinese message of the reference implementation (pinned by the golden tests).
    pub fn message(&self) -> String {
        match self {
            LegacyMigration::Migrated {
                sessions,
                questions,
            } => format!("迁移了 {} 场成绩、{} 道题的答题记录", *sessions, *questions),
            LegacyMigration::AlreadyMigrated => "之前已经迁移过".to_string(),
            LegacyMigration::NotFound => "没有找到旧的 progress.json".to_string(),
            LegacyMigration::Unreadable(e) => format!("旧的 progress.json 读不了：{e}"),
            LegacyMigration::HasRecords => "数据库里已经有学习记录，没有覆盖".to_string(),
            LegacyMigration::Malformed(e) => {
                format!("旧的 progress.json 里有格式不对的内容，没有迁移：{e}")
            }
            LegacyMigration::Constraint => {
                "旧的 progress.json 里有格式不对的内容，没有迁移：数据不满足表的约束".to_string()
            }
            LegacyMigration::NoAdmin => "数据库里没有管理员账户，没有迁移".to_string(),
        }
    }

    /// The same in English, for the console and the log.
    pub fn english(&self) -> String {
        match self {
            LegacyMigration::Migrated {
                sessions,
                questions,
            } => format!(
                "migrated {sessions} exam session(s) and the answer statistics of {questions} question(s)"
            ),
            LegacyMigration::AlreadyMigrated => "it was migrated before".to_string(),
            LegacyMigration::NotFound => "there is no old progress.json".to_string(),
            LegacyMigration::Unreadable(e) => format!("the old progress.json cannot be read: {e}"),
            LegacyMigration::HasRecords => {
                "the database already has study records; nothing was overwritten".to_string()
            }
            LegacyMigration::Malformed(e) => {
                format!("the old progress.json has malformed content, nothing was migrated: {e}")
            }
            LegacyMigration::Constraint => {
                "the old progress.json has malformed content, nothing was migrated: the data does not satisfy the table constraints".to_string()
            }
            LegacyMigration::NoAdmin => {
                "the database has no administrator account; nothing was migrated".to_string()
            }
        }
    }
}

/// Whether a result says "nothing was chosen": not correct, with an empty answer.
fn not_answered(r: &AttemptResult, answer: &Option<String>) -> bool {
    !r.correct && answer.as_deref().is_none_or(answer_text_is_empty)
}

/// Whether a repeated save carries other answers than the stored record `id` (`exam_rule`: the not-answered rule applied to
/// it). Per question, in order: what the insert would have stored against what is stored. A question without a stored row
/// says nothing when it is gone or not visible (left out at the first save, or deleted since with its records).
fn differs_from_stored(
    c: &Connection,
    id: i64,
    scope: &BankScope,
    results: &[AttemptResult],
    answers: &[Option<String>],
    exam_rule: bool,
) -> Result<bool, DbError> {
    type PerQuestion = HashMap<String, Vec<(Option<String>, bool)>>;
    let mut sent = PerQuestion::new();
    for (r, answer) in results.iter().zip(answers) {
        let kept = answer
            .clone()
            .filter(|_| !(exam_rule && not_answered(r, answer)));
        sent.entry(r.id.clone())
            .or_default()
            .push((kept, r.correct));
    }
    let mut stored = PerQuestion::new();
    let mut st = c.prepare(
        "SELECT question_id, answer, correct FROM attempt_items WHERE attempt_id=?1 ORDER BY seq",
    )?;
    let mut rows = st.query(params![id])?;
    while let Some(r) = rows.next()? {
        stored
            .entry(r.get(0)?)
            .or_default()
            .push((r.get(1)?, r.get::<_, i64>(2)? != 0));
    }
    let mut bank_of = c.prepare(BANK_OF_SQL)?;
    for (question, given) in &sent {
        match stored.remove(question) {
            Some(had) if had == *given => {}
            Some(_) => return Ok(true),
            None => {
                let bank: Option<Option<i64>> = bank_of
                    .query_row(params![question], |row| row.get(0))
                    .optional()?;
                if bank.is_some_and(|b| scope.allows(b)) {
                    return Ok(true);
                }
            }
        }
    }
    Ok(!stored.is_empty())
}

/// The sheets of `sent` (in the client's order) that at least one of the `counted` questions belongs to. When none of them
/// matches (a client that sent other labels), the sheets of the counted questions in order of first appearance instead.
fn counted_sheets(
    c: &Connection,
    sent: &[String],
    counted: &[AttemptResult],
) -> Result<Vec<String>, DbError> {
    let mut of_counted: Vec<String> = Vec::new();
    {
        let mut sheet = c.prepare("SELECT sheet FROM questions WHERE id=?1")?;
        for r in counted {
            let s: String = sheet.query_row(params![r.id], |row| row.get(0))?;
            if !of_counted.contains(&s) {
                of_counted.push(s);
            }
        }
    }
    let mut kept: Vec<String> = Vec::new();
    for s in sent {
        if of_counted.contains(s) && !kept.contains(s) {
            kept.push(s.clone());
        }
    }
    Ok(if kept.is_empty() { of_counted } else { kept })
}

fn write_legacy_rows(
    c: &Connection,
    user: i64,
    stats: &[StatRow],
    attempts: &[AttemptRow],
    t: &str,
) -> Result<(), DbError> {
    {
        let mut st = c.prepare(
            "INSERT OR REPLACE INTO user_stats(user_id, question_id, attempts, correct, wrong, streak, last, at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        )?;
        for s in stats {
            st.execute(params![
                user, s.id, s.attempts, s.correct, s.wrong, s.streak, s.last, s.at
            ])?;
        }
    }
    {
        let mut at = c.prepare("INSERT INTO attempts(at, sheets, mode, total, correct, percent, seconds, user_id) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)")?;
        for a in attempts {
            at.execute(params![
                a.at, a.sheets, a.mode, a.total, a.correct, a.percent, a.seconds, user
            ])?;
            days::add(c, c.last_insert_rowid())?;
        }
    }
    c.execute(
        "INSERT INTO meta(key,value) VALUES('legacy_migrated', ?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![t],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::timefmt::FixedClock;
    use crate::models::{Answer, AttemptResult, Kind};

    fn question(sheet: &str, id: &str, stem: &str, row: i64) -> Question {
        Question {
            kind: Kind::Single,
            tag: String::new(),
            stem: stem.to_string(),
            options: vec![],
            items: vec![],
            answer: Answer::Letters(vec!["A".to_string()]),
            translation: String::new(),
            zh: None,
            english: String::new(),
            en: None,
            lang: String::new(),
            ja: None,
            explanation: String::new(),
            mnemonic: String::new(),
            note: String::new(),
            explain: None,
            figures: Vec::new(),
            id: id.to_string(),
            sheet: sheet.to_string(),
            row,
        }
    }

    fn sheet(name: &str, usable: i64) -> ParsedSheet {
        ParsedSheet {
            name: name.to_string(),
            total: usable,
            usable,
            skipped: vec![],
            warnings: vec![],
            figures: [0; 6],
            figure_notes: Vec::new(),
        }
    }

    fn open_tmp() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = Store::open_with_clock(
            &dir.path().join("x.db"),
            Arc::new(FixedClock("2026-01-02 03:04".to_string())),
        )
        .expect("open");
        (dir, store)
    }

    #[test]
    fn store_is_send_and_sync() {
        fn assert_ss<T: Send + Sync>() {}
        assert_ss::<Store>();
    }

    #[test]
    fn percent_ties_go_to_even() {
        assert_eq!(percent_round_half_even(1, 8), 12);
        assert_eq!(percent_round_half_even(3, 8), 38);
        assert_eq!(percent_round_half_even(1, 40), 2);
        assert_eq!(percent_round_half_even(1, 200), 0);
        assert_eq!(percent_round_half_even(0, 5), 0);
        assert_eq!(percent_round_half_even(5, 5), 100);
        assert_eq!(percent_round_half_even(1, 3), 33);
        assert_eq!(percent_round_half_even(2, 3), 67);
        assert_eq!(percent_round_half_even(1, 0), 0);
    }

    #[test]
    fn percent_matches_float_reference() {
        for total in 1..=400i64 {
            for good in 0..=total {
                let want = (100.0 * good as f64 / total as f64).round_ties_even() as i64;
                assert_eq!(percent_round_half_even(good, total), want, "{good}/{total}");
            }
        }
    }

    #[test]
    fn import_flow_added_updated_restored_removed() {
        let (_d, s) = open_tmp();
        let sh = vec![sheet("S", 3)];
        let qs = vec![
            question("S", "a", "A?", 1),
            question("S", "b", "B?", 2),
            question("S", "c", "C?", 3),
        ];
        let plan = s.plan_import(&sh, &qs).expect("plan");
        assert_eq!(plan["added"], 3);
        assert_eq!(
            s.count_active().expect("count"),
            0,
            "preview must not write"
        );
        let r = s.apply_import("one.xlsx", &sh, &qs).expect("apply");
        assert_eq!(r, plan);
        assert_eq!(s.count_active().expect("count"), 3);

        // b changes its stem, c disappears, d is added
        let qs2 = vec![
            question("S", "a", "A?", 5),
            question("S", "b", "B2?", 2),
            question("S", "d", "D?", 3),
        ];
        let r2 = s
            .apply_import("two.xlsx", &[sheet("S", 3)], &qs2)
            .expect("apply2");
        assert_eq!(
            (
                r2["added"].as_i64(),
                r2["updated"].as_i64(),
                r2["unchanged"].as_i64(),
                r2["removed"].as_i64()
            ),
            (Some(1), Some(1), Some(1), Some(1))
        );
        assert_eq!(r2["removed_samples"], json!(["C?"]));
        let bank = s.bank().expect("bank");
        assert_eq!(bank["file"], "two.xlsx");
        assert_eq!(bank["mtime"], "2026-01-02 03:04");
        assert_eq!(bank["sheets"][0]["inactive"], 1);
        assert_eq!(bank["questions"].as_array().map(Vec::len), Some(3));

        // Back to the first version: c is restored
        let r3 = s.apply_import("three.xlsx", &sh, &qs).expect("apply3");
        assert_eq!(r3["restored"], 1);
        assert_eq!(s.import_history(10).expect("hist").len(), 3);
    }

    #[test]
    fn removed_sheet_only_in_database_is_appended() {
        let (_d, s) = open_tmp();
        s.apply_import(
            "a.xlsx",
            &[sheet("Old", 1)],
            &[question("Old", "o", "O?", 1)],
        )
        .expect("a");
        let plan = s
            .plan_import(&[sheet("New", 1)], &[question("New", "n", "N?", 1)])
            .expect("plan");
        let names: Vec<&str> = plan["sheets"]
            .as_array()
            .expect("arr")
            .iter()
            .filter_map(|x| x["name"].as_str())
            .collect();
        assert_eq!(names, vec!["New", "Old"]);
        assert_eq!(plan["sheets"][1]["removed"], 1);
        assert_eq!(plan["sheets"][1]["total"], 0);
    }

    #[test]
    fn attempt_updates_stats_and_prunes() {
        let (_d, s) = open_tmp();
        // Only questions that exist are counted
        s.apply_import(
            "a.xlsx",
            &[sheet("日本語", 2)],
            &[
                question("日本語", "q1", "Q1?", 1),
                question("日本語", "q2", "Q2?", 2),
            ],
        )
        .expect("import");
        let mk = |ok: bool| Attempt {
            results: vec![
                AttemptResult {
                    id: "q1".to_string(),
                    correct: ok,
                },
                AttemptResult {
                    id: "q2".to_string(),
                    correct: true,
                },
            ],
            sheets: vec!["日本語".to_string()],
            mode: "all".to_string(),
            seconds: 7,
            kind: Default::default(),
            limit: None,
            end: None,
        };
        let p = s.record_attempt(1, &mk(false)).expect("rec");
        assert_eq!(p["questions"]["q1"]["wrong"], 1);
        assert_eq!(p["questions"]["q1"]["last"], false);
        assert_eq!(p["history"][0]["percent"], 50);
        for _ in 0..70 {
            s.record_attempt(1, &mk(true)).expect("rec");
        }
        let p = s.progress(1).expect("progress");
        assert_eq!(p["history"].as_array().map(Vec::len), Some(60));
        assert_eq!(p["questions"]["q1"]["attempts"], 71);
        let p = s.reset_progress(1).expect("reset");
        assert_eq!(p["questions"], json!({}));
        assert_eq!(p["history"], json!([]));
        assert!(s
            .record_attempt(
                1,
                &Attempt {
                    results: vec![],
                    sheets: vec![],
                    mode: "all".into(),
                    seconds: 0,
                    kind: Default::default(),
                    limit: None,
                    end: None,
                }
            )
            .is_err());
    }

    #[test]
    fn unused_room_is_given_back_only_when_it_is_most_of_the_file() {
        let (d, s) = open_tmp();
        let file = || {
            std::fs::metadata(d.path().join("x.db"))
                .expect("file")
                .len()
        };
        let blob = |n: i64| {
            s.lock()
                .execute(
                    "INSERT INTO bank_figures VALUES(1, ?1, 'image/png', 1, 1, '', zeroblob(1000000))",
                    [n.to_string()],
                )
                .expect("picture");
        };
        s.apply_import("a.xlsx", &[sheet("A", 1)], &[question("A", "a", "A?", 1)])
            .expect("import");
        for n in 0..4 {
            blob(n);
        }
        s.lock()
            .execute("DELETE FROM bank_figures WHERE hash='0'", [])
            .expect("a little");
        let bank = s.bank().expect("bank");
        assert_eq!(s.compact_above(500_000).expect("compact"), None);
        s.lock()
            .execute("DELETE FROM bank_figures WHERE hash<>'1'", [])
            .expect("most");
        assert_eq!(
            s.compact().expect("compact"),
            None,
            "too little for a server"
        );
        let (before, after) = s.compact_above(500_000).expect("compact").expect("done");
        assert!(before > 4_000_000 && after < 1_500_000, "{before} {after}");
        assert_eq!(file(), after.unsigned_abs());
        assert_eq!(s.bank().expect("bank"), bank);
        assert!(s.figure(1, "1").expect("figure").is_some());
        assert_eq!(s.compact_above(500_000).expect("compact"), None);
        // The copy a compaction works on lies next to the database, not in /tmp
        let g = s.lock();
        let temp_dir = |c: &Connection| {
            c.query_row("PRAGMA temp_store_directory", [], |r| {
                r.get::<_, Option<String>>(0)
            })
            .optional()
            .map(|v| v.flatten().unwrap_or_default())
        };
        let during = with_temp_files_beside(&g, temp_dir).expect("during");
        let of = |p: &Path| p.canonicalize().expect("folder");
        assert_eq!(of(Path::new(&during)), of(d.path()));
        assert_eq!(temp_dir(&g).expect("after"), "");
    }

    #[test]
    fn leftover_transaction_is_rolled_back_when_lock_recovers() {
        let (_d, s) = open_tmp();
        {
            let g = s.lock();
            g.execute_batch("BEGIN IMMEDIATE").expect("begin");
            g.execute("INSERT INTO meta(key,value) VALUES('zzz','1')", [])
                .expect("insert");
        }
        // Simulate a previous call panicking mid-transaction: the next lock acquisition must recover
        assert_eq!(get_meta(&s.lock(), "zzz").expect("meta"), None);
        s.reset_progress(1).expect("reset after recovery");
    }
}
