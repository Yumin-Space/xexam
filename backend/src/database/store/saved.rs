//! v3.8: the unfinished practices / exams of an account (`saved_sessions`), one row per session key, shared by every device
//! the user is signed in on (v3.1 kept only a marker per browser here, for the reminders).
//!
//! - An **unfinished** row has a `state` (what the browser needs to go on, see [`SavedState`]) and a revision `rev` that every
//!   accepted write raises. A write says which revision it is based on; when another device wrote in between, the two are
//!   merged and the writer gets the result back.
//! - A row **without a state** is the marker of a v3.7 page: it drives the reminders and nothing else.
//! - A row with `ended` is a **tombstone**: no state, no reminder. It tells a device that still holds a copy whether the
//!   session was finished or given up elsewhere. `finished` always wins.
//!
//! A session that has a record (`attempts.session_key`) is finished whatever its row says, so a row that slipped through is
//! never shown as unfinished. The state is never logged.

use super::banks::{stamp_digest, ATTEMPT_STAMP_USER_SQL, STATS_STAMP_USER_SQL};
use super::days::DAYS_STAMP_USER_SQL;
use super::push::REMIND_AFTER_SECS;
use super::users::ensure_active;
use super::Store;
use crate::database::saved_state::{SavedState, StatePatch, MAX_STATE_BYTES};
use crate::error::DbError;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::fmt::Write as _;

/// A report of a v3.7 page within this many seconds of the last full write only refreshes the counts.
pub const SAVED_THROTTLE_SECS: i64 = 60;
/// An unfinished session nobody went on with is forgotten after this long (seconds).
pub const SAVED_KEEP_SECS: i64 = 90 * 86_400;
/// How long a tombstone stays (seconds).
pub const SAVED_ENDED_KEEP_SECS: i64 = 60 * 86_400;
/// At most this many unfinished sessions (with a state) per user; one more gives up the oldest.
pub const SAVED_PER_USER: usize = 5;
/// At most this many tombstones per user; the oldest go first.
pub const SAVED_ENDED_PER_USER: usize = 1_000;

/// The unfinished sessions of user `?1` with a state, as `s` (the condition of `idx_saved_sessions_open`), without those that
/// already have a record.
macro_rules! open_sessions {
    () => {
        "s.user_id=?1 AND s.state IS NOT NULL AND s.ended IS NULL AND NOT EXISTS(SELECT 1 FROM attempts a \
         WHERE a.user_id=s.user_id AND a.session_key=s.session_key)"
    };
}

/// What the `saved` digest is made of; read from two indexes, never from a row (a test pins that).
pub const SAVED_STAMP_SQL: &str = concat!(
    "SELECT s.session_key, s.rev FROM saved_sessions s WHERE ",
    open_sessions!(),
    " ORDER BY s.session_key"
);
/// The list of `GET /api/study/saved` (`?2` = at most this many).
const SAVED_LIST_SQL: &str = concat!(
    "SELECT s.session_key, s.kind, s.rev, s.saved_at, s.answered, s.total, s.time_left, s.device_id, d.ua, \
     COALESCE(d.app, 0), s.state FROM saved_sessions s LEFT JOIN devices d ON d.id=s.device_id WHERE ",
    open_sessions!(),
    " ORDER BY s.saved_at DESC, s.rowid DESC LIMIT ?2"
);

/// A saved-session report of `POST /api/study/saved`, already shape-checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavedReport {
    pub key: String,
    /// `exam` or `practice`
    pub kind: String,
    pub answered: i64,
    pub total: i64,
    pub started_at: i64,
    pub time_left: Option<i64>,
}

/// What a v3.8 page sends with its report.
#[derive(Debug, Clone, PartialEq)]
pub enum SavedChange {
    /// Everything it has
    State(Box<SavedState>),
    /// What changed since its last confirmed write
    Patch(StatePatch),
}

/// One write of a v3.8 page.
#[derive(Debug, Clone, PartialEq)]
pub struct SavedWrite {
    pub report: SavedReport,
    /// The revision the change is based on; 0 = the server has never seen the session
    pub base: i64,
    pub change: SavedChange,
    /// The sessions the person gave up for this one
    pub replaces: Vec<String>,
}

/// How a session ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SavedEnd {
    /// It has a record (`recordId` while that record exists)
    Finished(Option<i64>),
    Discarded,
}

impl SavedEnd {
    pub fn as_str(self) -> &'static str {
        match self {
            SavedEnd::Finished(_) => "finished",
            SavedEnd::Discarded => "discarded",
        }
    }
}

/// What [`Store::saved_write`] did.
#[derive(Debug, Clone, PartialEq)]
pub enum SavedOutcome {
    /// The device is not one of the user's: nothing was stored
    NoDevice,
    /// The merged state would be too large: it was not stored
    TooLarge,
    /// This session has ended: nothing of it was stored
    Ended(SavedEnd),
    /// A patch came, but there is no state to apply it to (or an older one than the page knows): send the whole state
    NeedState,
    /// The revision the session has now, and its state when the writer's was based on another one
    Saved { rev: i64, state: Option<Value> },
}

/// The row of one session, as a write needs it.
struct Row {
    kind: String,
    started_at: i64,
    total: i64,
    rev: i64,
    state: Option<String>,
    ended: Option<String>,
}

/// The newest record of `user` saved from the session `key` (served by `idx_attempts_session`).
fn record_of(c: &Connection, user: i64, key: &str) -> Result<Option<i64>, DbError> {
    Ok(c.query_row(
        "SELECT MAX(id) FROM attempts WHERE user_id=?1 AND session_key=?2",
        params![user, key],
        |r| r.get(0),
    )?)
}

/// The start time of the session `key` of `user` as the first device sent it with its state. It never changes, not even when
/// the session ends, while a page can hold another one (its own clock when that of the first device is ahead). `None` = no
/// device ever sent a state: the time in such a row is only that of a marker or of the end.
pub(super) fn started_at_of(c: &Connection, user: i64, key: &str) -> Result<Option<i64>, DbError> {
    Ok(c.query_row(
        "SELECT started_at FROM saved_sessions WHERE user_id=?1 AND session_key=?2 AND rev>0",
        params![user, key],
        |r| r.get(0),
    )
    .optional()?)
}

/// How the session `key` of `user` ended, if it did: by its record, else by its tombstone.
fn end_of(c: &Connection, user: i64, key: &str) -> Result<Option<SavedEnd>, DbError> {
    if let Some(id) = record_of(c, user, key)? {
        return Ok(Some(SavedEnd::Finished(Some(id))));
    }
    let ended: Option<String> = c
        .query_row(
            "SELECT ended FROM saved_sessions WHERE user_id=?1 AND session_key=?2",
            params![user, key],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    Ok(ended.map(|how| match how.as_str() {
        "finished" => SavedEnd::Finished(None),
        _ => SavedEnd::Discarded,
    }))
}

/// Turns the session `key` of `user` into a tombstone, making one when there is no row (a copy on a device that was offline
/// is told as well). A session with a record is `finished`, and `finished` is never overwritten.
pub(super) fn end_session(
    c: &Connection,
    user: i64,
    key: &str,
    finished: bool,
    now: i64,
) -> Result<(), DbError> {
    let how = if finished || record_of(c, user, key)?.is_some() {
        "finished"
    } else {
        "discarded"
    };
    c.execute(
        "INSERT INTO saved_sessions(user_id, session_key, kind, answered, total, started_at, saved_at, ended, ended_at) \
         VALUES (?1, ?2, 'practice', 0, 1, ?3, ?3, ?4, ?3) \
         ON CONFLICT(user_id, session_key) DO UPDATE SET state=NULL, remind_at=NULL, ended=excluded.ended, \
         ended_at=excluded.ended_at \
         WHERE saved_sessions.ended IS NULL OR (saved_sessions.ended='discarded' AND excluded.ended='finished')",
        params![user, key, now, how],
    )?;
    c.execute(
        "DELETE FROM saved_sessions WHERE rowid IN (SELECT rowid FROM saved_sessions \
         WHERE user_id=?1 AND ended IS NOT NULL ORDER BY ended_at DESC, rowid DESC LIMIT -1 OFFSET ?2)",
        params![user, count(SAVED_ENDED_PER_USER)],
    )?;
    Ok(())
}

fn count(n: usize) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

fn owns_device(c: &Connection, user: i64, device: i64) -> Result<bool, DbError> {
    Ok(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM devices WHERE id=?1 AND user_id=?2)",
        params![device, user],
        |r| r.get(0),
    )?)
}

/// A browser holds one saved session per user, so a newer one replaced the marker it left. Only a row without a state goes:
/// it holds no answers.
fn drop_old_markers(c: &Connection, user: i64, device: i64, key: &str) -> Result<(), DbError> {
    c.execute(
        "DELETE FROM saved_sessions WHERE user_id=?1 AND device_id=?2 AND session_key<>?3 AND state IS NULL AND ended IS NULL",
        params![user, device, key],
    )?;
    Ok(())
}

/// The `saved` digest: every change of the list of unfinished sessions changes it; "" = none.
fn saved_stamp_of(c: &Connection, user: i64) -> Result<String, DbError> {
    let mut st = c.prepare(SAVED_STAMP_SQL)?;
    let mut rows = st.query(params![user])?;
    let mut raw = String::new();
    while let Some(r) = rows.next()? {
        let _ = write!(raw, "{}:{};", r.get::<_, String>(0)?, r.get::<_, i64>(1)?);
    }
    Ok(if raw.is_empty() {
        raw
    } else {
        stamp_digest(&raw)
    })
}

/// The three digests of `GET /api/auth/state` that tell a page when to read its own data again ([`Store::account_stamps`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountStamps {
    /// The unfinished sessions; "" = none
    pub saved: String,
    /// The records, the wrong-question statistics and the study days
    pub study: String,
    /// The stored settings
    pub prefs: String,
}

/// Merges `change`, based on revision `base`, into `cur`, the stored state at revision `rev`. `false` = it changes nothing: a
/// page that only says where it is must not take the session over from the device that went on with it.
fn merge(cur: &mut SavedState, change: SavedChange, base: i64, rev: i64) -> bool {
    let same_base = base == rev;
    let mut patch = match change {
        SavedChange::State(new) if same_base => {
            cur.replace(*new);
            return true;
        }
        SavedChange::State(new) => new.into_patch(cur),
        SavedChange::Patch(p) => p,
    };
    if !same_base && !cur.is_touched_by(&patch) {
        return false;
    }
    if base < rev {
        cur.ignore_time_up(&mut patch);
    }
    cur.apply(patch, same_base);
    true
}

impl Store {
    /// `POST /api/study/saved` of a v3.8 page, in one transaction. Returns what happened and the new `saved` digest.
    pub fn saved_write(
        &self,
        user: i64,
        device: i64,
        w: SavedWrite,
        now: i64,
    ) -> Result<(SavedOutcome, String), DbError> {
        self.tx(|c| {
            ensure_active(c, user)?;
            let out = if owns_device(c, user, device)? {
                // Given up is given up, also when this session itself turns out to have ended
                for key in w.replaces.iter().filter(|k| **k != w.report.key) {
                    end_session(c, user, key, false, now)?;
                }
                write_in(c, user, device, w, now)?
            } else {
                SavedOutcome::NoDevice
            };
            Ok((out, saved_stamp_of(c, user)?))
        })
    }

    /// `POST /api/study/saved` of a v3.7 page (B.9): it knows no states, so it only keeps a marker. `Ok(false)`: `device` is
    /// not one of the user's. A report within a minute of the last full write only refreshes `answered` and `time_left`; every
    /// other one restarts the reminder schedule. A session that has a state keeps it (only its counts change), and one that
    /// has ended stays ended.
    pub fn saved_report(
        &self,
        user: i64,
        device: i64,
        r: &SavedReport,
        now: i64,
    ) -> Result<bool, DbError> {
        self.tx(|c| {
            ensure_active(c, user)?;
            if !owns_device(c, user, device)? {
                return Ok(false);
            }
            if end_of(c, user, &r.key)?.is_some() {
                return Ok(true);
            }
            let existing: Option<(Option<i64>, i64, bool)> = c
                .query_row(
                    "SELECT device_id, saved_at, state IS NOT NULL FROM saved_sessions WHERE user_id=?1 AND session_key=?2",
                    params![user, r.key],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?;
            let times_up = r.time_left == Some(0);
            let counts_only = existing.is_some_and(|(dev, saved_at, has_state)| {
                has_state || (dev == Some(device) && saved_at > now - SAVED_THROTTLE_SECS)
            });
            if counts_only {
                c.execute(
                    "UPDATE saved_sessions SET answered=MIN(?1, total), \
                     time_left=CASE WHEN kind='exam' THEN ?2 END, \
                     remind_at=CASE WHEN ?3 THEN NULL ELSE remind_at END WHERE user_id=?4 AND session_key=?5",
                    params![r.answered, r.time_left, times_up, user, r.key],
                )?;
            } else {
                upsert(c, user, device, r, 0, None, now)?;
            }
            drop_old_markers(c, user, device, &r.key)?;
            Ok(true)
        })
    }

    /// `POST /api/study/saved/discard`: the user gave this session up (on every device). Returns the new `saved` digest.
    pub fn saved_discard(&self, user: i64, key: &str, now: i64) -> Result<String, DbError> {
        self.tx(|c| {
            ensure_active(c, user)?;
            end_session(c, user, key, false, now)?;
            saved_stamp_of(c, user)
        })
    }

    /// `POST /api/attempt`: this session is finished (its record was saved).
    pub fn saved_done(&self, user: i64, key: &str, now: i64) -> Result<(), DbError> {
        self.tx(|c| {
            ensure_active(c, user)?;
            end_session(c, user, key, true, now)
        })
    }

    /// `GET /api/study/saved`: the digest, the unfinished sessions (newest first) and, for the key `have` the page holds, how
    /// it ended. `device` is the one that asks.
    pub fn saved_list(
        &self,
        user: i64,
        device: Option<i64>,
        have: Option<&str>,
    ) -> Result<Value, DbError> {
        let g = self.lock();
        let mut st = g.prepare(SAVED_LIST_SQL)?;
        let mut rows = st.query(params![user, count(SAVED_PER_USER)])?;
        let mut sessions = Vec::new();
        while let Some(r) = rows.next()? {
            // Written by this version only; a state that cannot be read would be of no use to the page
            let Ok(state) = serde_json::from_str::<Value>(&r.get::<_, String>(10)?) else {
                continue;
            };
            let written_by: Option<i64> = r.get(7)?;
            sessions.push(json!({
                "key": r.get::<_, String>(0)?,
                "kind": r.get::<_, String>(1)?,
                "rev": r.get::<_, i64>(2)?,
                "savedAt": r.get::<_, i64>(3)?,
                "answered": r.get::<_, i64>(4)?,
                "total": r.get::<_, i64>(5)?,
                "timeLeft": r.get::<_, Option<i64>>(6)?,
                "here": device.is_some() && written_by == device,
                "ua": r.get::<_, Option<String>>(8)?,
                "app": r.get::<_, i64>(9)? != 0,
                "state": state,
            }));
        }
        let mut out = json!({ "stamp": saved_stamp_of(&g, user)?, "sessions": sessions });
        if let (Some(key), Some(o)) = (have, out.as_object_mut()) {
            if let Some(end) = end_of(&g, user, key)? {
                let mut ended = json!({ "key": key, "how": end.as_str() });
                if let (SavedEnd::Finished(Some(id)), Some(e)) = (end, ended.as_object_mut()) {
                    e.insert("recordId".to_string(), json!(id));
                }
                o.insert("ended".to_string(), ended);
            }
        }
        Ok(out)
    }

    /// The digests of `GET /api/auth/state` for `user`. Every open page asks every few seconds, so all of them come from
    /// indexes (and the few settings rows of the user).
    pub fn account_stamps(&self, user: i64) -> Result<AccountStamps, DbError> {
        self.read_small(|g| {
            let (records, last): (i64, i64) =
                g.query_row(ATTEMPT_STAMP_USER_SQL, params![user], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            // Not only whether there are any: a deleted sheet or bank takes its statistics along while the records stay
            let (stats, answers): (i64, i64) =
                g.query_row(STATS_STAMP_USER_SQL, params![user], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            let days: String = g.query_row(DAYS_STAMP_USER_SQL, params![user], |r| r.get(0))?;
            let mut st =
                g.prepare("SELECT key, value FROM user_settings WHERE user_id=?1 ORDER BY key")?;
            let mut rows = st.query(params![user])?;
            let mut prefs = String::new();
            while let Some(r) = rows.next()? {
                let _ = writeln!(
                    prefs,
                    "{}={}",
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?
                );
            }
            Ok(AccountStamps {
                saved: saved_stamp_of(g, user)?,
                study: stamp_digest(&format!("{records}.{last}.{stats}.{answers}.{days}")),
                prefs: stamp_digest(&prefs),
            })
        })
    }
}

/// Writes the row of a session that was saved just now by `device`: the reminder schedule starts again.
fn upsert(
    c: &Connection,
    user: i64,
    device: i64,
    r: &SavedReport,
    rev: i64,
    state: Option<&str>,
    now: i64,
) -> Result<(), DbError> {
    // No reminder for an exam whose time is up
    let remind_at = (r.time_left != Some(0)).then_some(now + REMIND_AFTER_SECS);
    c.execute(
        "INSERT INTO saved_sessions(user_id, session_key, device_id, kind, answered, total, started_at, time_left, saved_at, \
         remind_at, reminders, rev, state) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12) \
         ON CONFLICT(user_id, session_key) DO UPDATE SET device_id=excluded.device_id, kind=excluded.kind, \
         answered=excluded.answered, total=excluded.total, started_at=excluded.started_at, time_left=excluded.time_left, \
         saved_at=excluded.saved_at, remind_at=excluded.remind_at, reminders=0, rev=excluded.rev, state=excluded.state",
        params![
            user,
            r.key,
            device,
            r.kind,
            r.answered,
            r.total,
            r.started_at,
            r.time_left,
            now,
            remind_at,
            rev,
            state
        ],
    )?;
    Ok(())
}

/// [`Store::saved_write`] after the checks, inside its transaction.
fn write_in(
    c: &Connection,
    user: i64,
    device: i64,
    w: SavedWrite,
    now: i64,
) -> Result<SavedOutcome, DbError> {
    let SavedWrite {
        mut report,
        base,
        change,
        ..
    } = w;
    let key = report.key.clone();
    let row: Option<Row> = c
        .query_row(
            "SELECT kind, started_at, total, rev, state, ended FROM saved_sessions WHERE user_id=?1 AND session_key=?2",
            params![user, key],
            |r| {
                Ok(Row {
                    kind: r.get(0)?,
                    started_at: r.get(1)?,
                    total: r.get(2)?,
                    rev: r.get(3)?,
                    state: r.get(4)?,
                    ended: r.get(5)?,
                })
            },
        )
        .optional()?;
    if let Some(end) = end_of(c, user, &key)? {
        // It has a record but its row was never closed
        if row.as_ref().is_some_and(|row| row.ended.is_none()) {
            end_session(c, user, &key, true, now)?;
        }
        return Ok(SavedOutcome::Ended(end));
    }
    let rev = row.as_ref().map_or(0, |row| row.rev);
    let same_base = base == rev;
    // Text that is no state (an edited database) counts as none
    let stored = row.as_ref().and_then(|row| {
        SavedState::from_text(row.state.as_deref()?, &key, &row.kind, row.started_at)
    });
    let state = match (stored, change) {
        (None, SavedChange::Patch(_)) => return Ok(SavedOutcome::NeedState),
        // This database is older than the page (restored from a copy): a patch would leave out what was lost here
        (Some(_), SavedChange::Patch(_)) if base > rev => return Ok(SavedOutcome::NeedState),
        (None, SavedChange::State(new)) => *new,
        (Some(mut cur), change) => {
            if !merge(&mut cur, change, base, rev) {
                return Ok(SavedOutcome::Saved {
                    rev,
                    state: Some(cur.to_json()),
                });
            }
            report.kind = cur.kind().to_string();
            report.started_at = cur.started_at();
            if !same_base {
                // The writer has not seen the merged state, so its counts are not the ones of the session
                report.total = report.total.max(row.as_ref().map_or(0, |row| row.total));
                report.answered = cur.answered().min(report.total);
                report.time_left = cur.time_left();
            }
            cur
        }
    };
    if report.kind != "exam" {
        report.time_left = None;
    }
    let value = state.to_json();
    let text = value.to_string();
    if text.len() > MAX_STATE_BYTES {
        return Ok(SavedOutcome::TooLarge);
    }
    // Above both, so the other devices see that this one is newer also when they know a later one than this database did
    let next = rev.max(base) + 1;
    upsert(c, user, device, &report, next, Some(&text), now)?;
    drop_old_markers(c, user, device, &key)?;
    let extra: Vec<String> = {
        let mut st = c.prepare(
            "SELECT session_key FROM saved_sessions WHERE user_id=?1 AND state IS NOT NULL AND ended IS NULL \
             AND session_key<>?2 ORDER BY saved_at DESC, rowid DESC LIMIT -1 OFFSET ?3",
        )?;
        let rows = st.query_map(params![user, key, count(SAVED_PER_USER - 1)], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    for key in &extra {
        end_session(c, user, key, false, now)?;
    }
    Ok(SavedOutcome::Saved {
        rev: next,
        state: (!same_base).then_some(value),
    })
}
