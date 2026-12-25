//! The study days (v3.9, schema 16): one row per user and day in `study_days`, for the year, the calendar and the days in a row
//! on Home.
//!
//! A record counts in the day of its time (`attempts.at`) once, when it is saved. The rows stay when the record goes: when only
//! the newest 500 are kept ([`super::records::prune`]) and when one is deleted. They go where the statistics (`user_stats`) go:
//! "delete all records" with the statistics, the reset, a deleted user. A bank or sheet deleted with its study data takes its
//! share of the records that are still there out of their days ([`take_out`], then [`add`] for what is left of them).
//!
//! So a day never counts fewer records than the user has of it, unless an older version wrote them: [`incomplete`] looks for
//! that at every open, and [`fill`] adds them.
use super::super::timefmt::minus_days;
use crate::error::DbError;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// How many days the answers carry, today included: 53 weeks.
const DAYS_SHOWN: i64 = 371;

/// A time that starts with a day; a record moved over from an old progress.json can have anything there.
const HAS_DAY: &str =
    "a.user_id IS NOT NULL AND a.at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'";

/// What each record adds to its day. `answered` is the `answered` of the record list, or the `total` of a record without detail.
fn shares() -> String {
    format!(
        "SELECT a.user_id AS user_id, substr(a.at, 1, 10) AS day, 1 AS rounds, \
         MAX((SELECT CASE WHEN COUNT(*) > 0 THEN COUNT(i.answer) ELSE a.total END \
              FROM attempt_items i WHERE i.attempt_id = a.id), 0) AS answered, \
         MAX(a.correct, 0) AS correct FROM attempts a WHERE {HAS_DAY}"
    )
}

/// What the digest `study` of `GET /api/auth/state` knows about the days of one user (`?1`); reads the primary key only.
pub const DAYS_STAMP_USER_SQL: &str = "SELECT COUNT(*) || '.' || COALESCE(SUM(rounds), 0) || '.' || COALESCE(SUM(answered), 0) || '.' || COALESCE(SUM(correct), 0) FROM study_days WHERE user_id=?1";
/// The days of one user (`?1`), the newest first.
pub const DAYS_USER_SQL: &str =
    "SELECT day, rounds, answered, correct FROM study_days WHERE user_id=?1 ORDER BY day DESC";

/// Counts the record `attempt` in its day.
pub(super) fn add(c: &Connection, attempt: i64) -> Result<(), DbError> {
    c.execute(
        &format!(
            "INSERT INTO study_days(user_id, day, rounds, answered, correct) {} AND a.id=?1 \
             ON CONFLICT(user_id, day) DO UPDATE SET rounds=rounds+excluded.rounds, \
             answered=answered+excluded.answered, correct=correct+excluded.correct",
            shares()
        ),
        params![attempt],
    )?;
    Ok(())
}

/// Takes the record `attempt`, as it is now, out of its day again; a day without a record left has no row.
pub(super) fn take_out(c: &Connection, attempt: i64) -> Result<(), DbError> {
    let share: Option<(i64, String, i64, i64)> = c
        .query_row(
            &format!("{} AND a.id=?1", shares()),
            params![attempt],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((user, day, answered, correct)) = share else {
        return Ok(());
    };
    let last = c.execute(
        "DELETE FROM study_days WHERE user_id=?1 AND day=?2 AND rounds<=1",
        params![user, day],
    )?;
    if last == 0 {
        c.execute(
            "UPDATE study_days SET rounds=rounds-1, answered=MAX(answered-?3, 0), correct=MAX(correct-?4, 0) \
             WHERE user_id=?1 AND day=?2",
            params![user, day, answered, correct],
        )?;
    }
    Ok(())
}

/// Forgets every day of `user`.
pub(super) fn clear(c: &Connection, user: i64) -> Result<(), DbError> {
    c.execute("DELETE FROM study_days WHERE user_id=?1", params![user])?;
    Ok(())
}

/// Whether a day counts fewer records than there are of it: saved by a version that does not know the table. Read-only.
pub(super) fn incomplete(c: &Connection) -> Result<bool, DbError> {
    Ok(c.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM (SELECT a.user_id AS user_id, substr(a.at, 1, 10) AS day, COUNT(*) AS n \
             FROM attempts a WHERE {HAS_DAY} GROUP BY 1, 2) r \
             LEFT JOIN study_days d ON d.user_id=r.user_id AND d.day=r.day WHERE r.n > COALESCE(d.rounds, 0))"
        ),
        [],
        |r| r.get(0),
    )?)
}

/// Fills the days from the records of every user. A day that already counts as many records stays as it is; in any other one no
/// number gets smaller.
pub(super) fn fill(c: &Connection) -> Result<(), DbError> {
    c.execute(
        &format!(
            "INSERT INTO study_days(user_id, day, rounds, answered, correct) \
             SELECT user_id, day, SUM(rounds), SUM(answered), SUM(correct) FROM ({}) WHERE true GROUP BY user_id, day \
             ON CONFLICT(user_id, day) DO UPDATE SET rounds=excluded.rounds, \
             answered=MAX(answered, excluded.answered), correct=MAX(correct, excluded.correct) \
             WHERE excluded.rounds > rounds",
            shares()
        ),
        [],
    )?;
    Ok(())
}

/// `[[day, rounds, answered, correct], ...]` of `user`, the oldest first: the last [`DAYS_SHOWN`] days up to `now` (the store's
/// clock) and, when the present run of days with an answered question (up to today, or up to yesterday while today is still
/// open) began earlier, every day back to its beginning.
pub(super) fn days_json(c: &Connection, user: i64, now: &str) -> Result<Value, DbError> {
    let before = |n: i64| minus_days(now, n).and_then(|t| t.get(..10).map(str::to_string));
    // A clock that says no time (never the real one): every day
    let first = before(DAYS_SHOWN - 1).unwrap_or_default();
    let mut st = c.prepare(DAYS_USER_SQL)?;
    let mut rows = st.query(params![user])?;
    let mut out = Vec::new();
    // Days in a row so far, counted back from today; an open today counts as one of them once yesterday is reached
    let mut run = 0;
    while let Some(r) = rows.next()? {
        let day: String = r.get(0)?;
        let answered: i64 = r.get(2)?;
        let mut in_run = false;
        if answered > 0 {
            let is = |n: i64| before(n).is_some_and(|d| d == day);
            if run == 0 && is(1) {
                run = 1;
            }
            in_run = is(run);
            run += i64::from(in_run);
        }
        if day < first && !in_run {
            break;
        }
        out.push(json!([
            day,
            r.get::<_, i64>(1)?,
            answered,
            r.get::<_, i64>(3)?
        ]));
    }
    out.reverse();
    Ok(Value::Array(out))
}
