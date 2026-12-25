//! SQLite storage. **Interface contract (do not change signatures).** The SQL semantics follow `app/db.py`:
//! synchronous=FULL, foreign_keys=ON, busy_timeout=5000, `BEGIN IMMEDIATE`. The v1 table text is kept as history (the upgrade
//! chain starts from it); since schema 11 (v2.0) nine tables are rebuilt with foreign keys and the "identical to the Python
//! version" guarantee is given up. v0.5 added schema v2 on top
//! (additive: question banks, per-question exam detail, settings; see `schema` and `docs/en/database.md`). Since v0.7 the
//! journal mode is WAL instead of DELETE, with the opt-out `XEXAM_SQLITE_JOURNAL=delete` (see `journal`).
//!
//! `Store` wraps a `Mutex<rusqlite::Connection>` and all its methods are **synchronous**; the API layer calls them via `spawn_blocking`,
//! so the lock is never held across `.await`. Source: `docs/zh-CN/history/audit/database.md`.
//!
//! File layout:
//! - `journal`          journal mode (WAL by default, the DELETE opt-out) and the checkpoint run at shutdown
//! - `schema`           table schema text (the v1 text as history, the v2 .. v10 additions, the v11 rebuilds, the later additions)
//! - `store`            the `Store` itself: open (+ schema v2 migration), question banks, import, study records, settings
//! - `legacy_progress`  reading and item-by-item conversion of the old progress.json (Python `int()` / truthiness semantics)
//! - `timefmt`          local time `%Y-%m-%d %H:%M` and a replaceable `Clock`
//! - `saved_state`      the state of an unfinished practice / exam and its merge rules (v3.8)
//! - `pyjson`           output identical to Python `json.dumps(ensure_ascii=False)` (separators, key sorting)

pub mod journal;
pub mod legacy_progress;
pub mod pyjson;
pub mod saved_state;
pub mod schema;
pub mod store;
pub mod timefmt;

pub use journal::{Checkpoint, JournalMode};
pub use store::{
    backup_now, is_complete_copy, percent_round_half_even, scoped_id, upgrade_copies, ActiveFacts,
    ActivityEntry, ActivityFilter, ActivityPage, ActivityRow, ActivitySource, AiUserRow,
    EndedSession, FacetUser, LegacyMigration, Merge, MigrationReport, NewSession, PasswordChange,
    Place, RetiredBank, SessionRow, SessionUser, SigninInfo, Store, Touch, UpdatedUser, UserChange,
    UserFilter, UserRow, UserUpdate, ACTIVITY_RETENTION_DAYS, ACTIVITY_USER_VISITS, BACKUP_DIR,
    DEFAULT_RETENTION_DAYS, GEO_SOURCE, MAX_RETENTION_DAYS, MIN_RETENTION_DAYS, SIGNIN_INFO,
};
pub use timefmt::{Clock, FixedClock, FnClock, SystemClock};

pub const MASTER_STREAK: i64 = 2;
/// Number of exam sessions `/api/progress` returns in `history` (unchanged since v0.2).
pub const HISTORY_LIMIT: i64 = 60;
/// Number of exam sessions kept in the database (older ones are pruned with their per-question detail). Raised from 60 in v0.5.
pub const RECORD_RETENTION: i64 = 500;
