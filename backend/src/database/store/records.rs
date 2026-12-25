//! Exam records (v0.5): `attempts` rows plus their per-question detail in `attempt_items`.
//!
//! `GET /api/records` ([`Store::records`]), `GET /api/record` ([`Store::record`]), `POST /api/records/delete`
//! ([`Store::delete_record`], [`Store::delete_all_records`]); the `banks` snapshot and the retention prune used by `record_attempt`.
//! Since v0.6 every exam record belongs to one user (`attempts.user_id`); every function here works on one user's records only,
//! and a record of another user behaves exactly like a record that does not exist.
//!
//! v0.6.5 (schema v4): every record has a `kind` (`"exam"` or `"practice"`, `attempts.kind`), the trailing key of a summary.
//! Records stay visible as history when the user can no longer see a bank: in the detail, the questions of a bank outside
//! their [`BankScope`] are left out exactly like deleted questions (`"question": null`, no text).
//!
//! v1.1 (schema v7): a record whose `ended` is set (every exam saved under the not-answered rule, timed or not) gets the
//! keys `"limit"` (only a timed exam), `"ended"` (`"submit"` | `"timeUp"`) and `"unanswered"` (the count, also 0) right
//! after `"kind"`; its items whose answer is NULL and `correct` 0 are the unanswered ones and carry `"unanswered": true`
//! after `"correct"`. Nothing is stored for them: they are derived. A record with `ended` NULL (a practice, or anything
//! written before v1.1) is byte-identical to v1.0 and is never re-derived.
use super::super::{pyjson, RECORD_RETENTION};
use super::{days, load_questions, question_object, run_tx, Store, QUESTION_COLUMNS};
use crate::error::DbError;
use crate::models::{AttemptResult, BankScope};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// The `(id, name)` pairs of an `attempts.banks` snapshot. Lenient: anything that is not an object with an integer `id` is skipped,
/// and text that is not a JSON array gives no banks.
fn parse_snapshot(text: &str) -> Vec<(i64, String)> {
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|b| {
            let id = b.get("id")?.as_i64()?;
            let name = b.get("name").and_then(Value::as_str).unwrap_or("");
            Some((id, name.to_string()))
        })
        .collect()
}

/// The bank ids of an `attempts.banks` snapshot (see [`parse_snapshot`]).
pub(super) fn snapshot_ids(text: &str) -> Vec<i64> {
    parse_snapshot(text).into_iter().map(|(id, _)| id).collect()
}

/// The `banks` snapshot of a new exam: the banks of its questions, in order of first appearance, with their current names.
/// Questions that do not exist (or have no bank) are ignored.
pub(super) fn bank_snapshot(c: &Connection, results: &[AttemptResult]) -> Result<String, DbError> {
    let mut seen: HashSet<i64> = HashSet::new();
    let mut out = Vec::new();
    let mut bank_of = c.prepare(super::BANK_OF_SQL)?;
    let mut name_of = c.prepare("SELECT name FROM banks WHERE id=?1")?;
    for r in results {
        let bank_id: Option<i64> = bank_of
            .query_row(params![r.id], |row| row.get(0))
            .optional()?
            .flatten();
        let Some(bank_id) = bank_id else { continue };
        if !seen.insert(bank_id) {
            continue;
        }
        if let Some(name) = name_of
            .query_row(params![bank_id], |row| row.get::<_, String>(0))
            .optional()?
        {
            out.push(json!({ "id": bank_id, "name": name }));
        }
    }
    Ok(pyjson::to_string(&Value::Array(out))?)
}

/// v1.3: the id of the record of `user` saved from the session `key` that started at `started_at` (unix seconds as text) with
/// the given kind, if one exists. The idempotent save of `POST /api/attempt` looks here inside its transaction, so a retry
/// after a lost answer writes nothing. Served by `idx_attempts_session`.
pub(super) fn find_attempt(
    c: &Connection,
    user: i64,
    key: &str,
    started_at: &str,
    kind: &str,
) -> Result<Option<i64>, DbError> {
    Ok(c.query_row(
        "SELECT id FROM attempts WHERE user_id=?1 AND session_key=?2 AND started_at=?3 AND kind=?4 ORDER BY id LIMIT 1",
        params![user, key, started_at, kind],
        |r| r.get(0),
    )
    .optional()?)
}

/// Keeps only the newest `keep` exams of `user`; the detail rows of the pruned ones go with them. Other users are not touched.
pub(super) fn prune(c: &Connection, user: i64, keep: i64) -> Result<(), DbError> {
    let cutoff: Option<i64> = c
        .query_row(
            "SELECT id FROM attempts WHERE user_id=?1 ORDER BY id DESC LIMIT 1 OFFSET ?2",
            params![user, keep - 1],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(cutoff) = cutoff {
        c.execute(
            "DELETE FROM attempt_items WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id=?1 AND id < ?2)",
            params![user, cutoff],
        )?;
        c.execute(
            "DELETE FROM attempts WHERE user_id=?1 AND id < ?2",
            params![user, cutoff],
        )?;
    }
    Ok(())
}

/// v3.8: works the score of the record `id` out again from the detail rows it still has, after some were deleted with their
/// questions; with none left (or none ever stored) nothing changes. `gone_sheets` are taken out of the record's sheet list,
/// unless a question that is left has a sheet of that name (in another bank) or no name would stay.
pub(super) fn recount_attempt(
    c: &Connection,
    id: i64,
    gone_sheets: &HashSet<&String>,
) -> Result<(), DbError> {
    let (total, correct): (i64, i64) = c.query_row(
        "SELECT COUNT(*), COALESCE(SUM(correct <> 0), 0) FROM attempt_items WHERE attempt_id=?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if total == 0 {
        return Ok(());
    }
    c.execute(
        "UPDATE attempts SET total=?1, correct=?2, percent=?3 WHERE id=?4",
        params![
            total,
            correct,
            super::percent_round_half_even(correct, total),
            id
        ],
    )?;
    if gone_sheets.is_empty() {
        return Ok(());
    }
    let sheets: String = c.query_row(
        "SELECT sheets FROM attempts WHERE id=?1",
        params![id],
        |r| r.get(0),
    )?;
    let sheets: Vec<String> = serde_json::from_str(&sheets).unwrap_or_default();
    let mut st = c.prepare(
        "SELECT DISTINCT q.sheet FROM attempt_items i JOIN questions q ON q.id = i.question_id WHERE i.attempt_id=?1",
    )?;
    let used = st
        .query_map(params![id], |r| r.get::<_, String>(0))?
        .collect::<Result<HashSet<_>, _>>()?;
    let left: Vec<&String> = sheets
        .iter()
        .filter(|s| !gone_sheets.contains(s) || used.contains(*s))
        .collect();
    if !left.is_empty() && left.len() < sheets.len() {
        c.execute(
            "UPDATE attempts SET sheets=?1 WHERE id=?2",
            params![pyjson::to_string(&left)?, id],
        )?;
    }
    Ok(())
}

/// Deletes every exam record of `user` with its detail; `with_stats` also empties their per-question stats and study days.
pub(super) fn delete_user_records(
    c: &Connection,
    user: i64,
    with_stats: bool,
) -> Result<(), DbError> {
    c.execute(
        "DELETE FROM attempt_items WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id=?1)",
        params![user],
    )?;
    c.execute("DELETE FROM attempts WHERE user_id=?1", params![user])?;
    if with_stats {
        c.execute("DELETE FROM user_stats WHERE user_id=?1", params![user])?;
        days::clear(c, user)?;
    }
    Ok(())
}

/// Record summaries of `user`, the last finished first (`only`: just that record, if it is theirs). A result that was sent
/// late has a higher id than its time suggests, so the order is that of `at`, the id only decides between equal times.
fn summaries(c: &Connection, user: i64, only: Option<i64>) -> Result<Vec<Value>, DbError> {
    let names: HashMap<i64, String> = {
        let mut st = c.prepare("SELECT id, name FROM banks")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    // attempt id -> (detail rows, answered rows, unanswered rows)
    let mut counts: HashMap<i64, (i64, i64, i64)> = HashMap::new();
    {
        let sql = match only {
            Some(_) => "SELECT attempt_id, COUNT(*), COUNT(answer), COALESCE(SUM(answer IS NULL AND correct = 0), 0) FROM attempt_items WHERE attempt_id=?1 GROUP BY attempt_id",
            None => "SELECT i.attempt_id, COUNT(*), COUNT(i.answer), COALESCE(SUM(i.answer IS NULL AND i.correct = 0), 0) FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id \
                     WHERE a.user_id=?1 GROUP BY i.attempt_id",
        };
        let mut st = c.prepare(sql)?;
        let mut rows = match only {
            Some(id) => st.query(params![id])?,
            None => st.query(params![user])?,
        };
        while let Some(r) = rows.next()? {
            counts.insert(r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?));
        }
    }
    let base = "SELECT id, at, sheets, mode, total, correct, percent, seconds, banks, kind, session_key, started_at, time_limit, ended FROM attempts";
    let mut st = match only {
        Some(_) => c.prepare(&format!("{base} WHERE id=?1 AND user_id=?2"))?,
        None => c.prepare(&format!(
            "{base} WHERE user_id=?1 ORDER BY at DESC, id DESC"
        ))?,
    };
    let mut rows = match only {
        Some(id) => st.query(params![id, user])?,
        None => st.query(params![user])?,
    };
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        let sheets: Value = serde_json::from_str(&r.get::<_, String>(2)?)?;
        let banks: Vec<Value> = parse_snapshot(&r.get::<_, String>(8)?)
            .into_iter()
            .map(|(bank_id, snapshot_name)| {
                let current = names.get(&bank_id);
                json!({
                    "id": bank_id,
                    "name": current.cloned().unwrap_or(snapshot_name),
                    "deleted": current.is_none(),
                })
            })
            .collect();
        let (items, answered, unanswered) = match counts.get(&id) {
            Some(&(n, a, u)) if n > 0 => (n, Value::from(a), u),
            _ => (0, Value::Null, 0),
        };
        let mut summary = json!({
            "id": id,
            "at": r.get::<_, String>(1)?,
            "banks": banks,
            "sheets": sheets,
            "mode": r.get::<_, String>(3)?,
            "total": r.get::<_, i64>(4)?,
            "correct": r.get::<_, i64>(5)?,
            "percent": r.get::<_, i64>(6)?,
            "seconds": r.get::<_, i64>(7)?,
            "answered": answered,
            "detail": items > 0,
            "kind": r.get::<_, String>(9)?,
        });
        // v1.1: an exam saved under the not-answered rule (`ended` set) says how it ended and how many questions were left
        // unanswered; the time limit only when it was timed. Records with `ended` NULL keep exactly the v1.0 keys.
        let time_limit: Option<i64> = r.get(12)?;
        if let Some(ended) = r.get::<_, Option<String>>(13)? {
            if let Some(obj) = summary.as_object_mut() {
                if let Some(limit) = time_limit {
                    obj.insert("limit".to_string(), json!(limit));
                }
                obj.insert("ended".to_string(), json!(ended));
                obj.insert("unanswered".to_string(), json!(unanswered));
            }
        }
        // v0.9: the detail of one record also says which session it was saved from (null for older records)
        if only.is_some() {
            if let Some(obj) = summary.as_object_mut() {
                obj.insert(
                    "sessionKey".to_string(),
                    json!(r.get::<_, Option<String>>(10)?),
                );
                obj.insert("startedAt".to_string(), json!(r.get::<_, Option<i64>>(11)?));
            }
        }
        out.push(summary);
    }
    Ok(out)
}

/// `{"records": [...], "retention": 500, "days": [...]}` of `user`; `now`: the store's clock (which days: [`days::days_json`])
fn records_json(c: &Connection, user: i64, now: &str) -> Result<Value, DbError> {
    Ok(json!({
        "records": summaries(c, user, None)?,
        "retention": RECORD_RETENTION,
        "days": days::days_json(c, user, now)?,
    }))
}

/// See [`Store::record_as`].
fn record_json(
    c: &Connection,
    user: i64,
    scope: &BankScope,
    id: i64,
) -> Result<Option<Value>, DbError> {
    let Some(record) = summaries(c, user, Some(id))?.into_iter().next() else {
        return Ok(None);
    };
    let rows: Vec<(i64, String, Option<String>, bool)> = {
        let mut st = c.prepare(
                "SELECT seq, question_id, answer, correct FROM attempt_items WHERE attempt_id=?1 ORDER BY seq",
            )?;
        let rows = st.query_map(params![id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    let question_sql = format!("SELECT {QUESTION_COLUMNS} FROM questions WHERE id=?1");
    // v1.1: the items of a record saved under the not-answered rule (`ended` set) that were left unanswered are flagged
    let derives_unanswered = record.get("ended").is_some();
    let mut items = Vec::with_capacity(rows.len());
    for (seq, question_id, answer, correct) in rows {
        let unanswered = derives_unanswered && answer.is_none() && !correct;
        let answer: Value = match answer {
            Some(text) => serde_json::from_str(&text)?,
            None => Value::Null,
        };
        let question = match load_questions(c, &question_sql, params![question_id])?
            .first()
            .filter(|q| scope.allows(q.bank_id))
        {
            Some(q) => {
                let mut obj = question_object(q)?;
                obj.insert("active".to_string(), Value::Bool(q.active));
                Value::Object(obj)
            }
            None => Value::Null,
        };
        let mut item = json!({
            "seq": seq,
            "questionId": question_id,
            "answer": answer,
            "correct": correct,
        });
        if let Some(obj) = item.as_object_mut() {
            if unanswered {
                obj.insert("unanswered".to_string(), Value::Bool(true));
            }
            obj.insert("question".to_string(), question);
        }
        items.push(item);
    }
    Ok(Some(json!({ "record": record, "items": items })))
}

fn record_exists(c: &Connection, user: i64, id: i64) -> Result<bool, DbError> {
    Ok(c.query_row(
        "SELECT 1 FROM attempts WHERE id=?1 AND user_id=?2",
        params![id, user],
        |_| Ok(()),
    )
    .optional()?
    .is_some())
}

impl Store {
    /// `GET /api/records`: every kept exam record of `user`, the last finished first, the retention limit (per user)
    /// and (v3.9) the study days, which also count records that are no longer kept.
    pub fn records(&self, user: i64) -> Result<Value, DbError> {
        let now = self.clock.now();
        self.read(|c| records_json(c, user, &now))
    }

    /// `GET /api/record?id=` of a user who sees every bank (see [`Store::record_as`]).
    pub fn record(&self, user: i64, id: i64) -> Result<Option<Value>, DbError> {
        self.record_as(user, &BankScope::All, id)
    }

    /// `GET /api/record?id=`: `{"record": summary, "items": [{"seq", "questionId", "answer", "correct", "question"}]}`, where
    /// `question` is the question as `/api/bank` shows it plus a trailing `active` (retired questions included), or null when the
    /// question no longer exists or belongs to a bank outside `scope`. `Ok(None)` = no such record of `user`.
    pub fn record_as(
        &self,
        user: i64,
        scope: &BankScope,
        id: i64,
    ) -> Result<Option<Value>, DbError> {
        self.read(|c| record_json(c, user, scope, id))
    }

    /// Deletes one exam record of `user` and its detail (the per-question stats and the study days are not changed). `false` =
    /// no such record of theirs (nothing written).
    pub fn delete_record(&self, user: i64, id: i64) -> Result<bool, DbError> {
        let g = self.lock();
        run_tx(&g, |c| {
            if !record_exists(c, user, id)? {
                return Ok(false);
            }
            c.execute("DELETE FROM attempt_items WHERE attempt_id=?1", params![id])?;
            c.execute("DELETE FROM attempts WHERE id=?1", params![id])?;
            Ok(true)
        })
    }

    /// Deletes every exam record of `user` and its detail; `with_stats` also empties their per-question stats (the wrong
    /// notebook) and their study days.
    pub fn delete_all_records(&self, user: i64, with_stats: bool) -> Result<(), DbError> {
        self.delete_records_up_to(user, None, with_stats)
            .map(|_| ())
    }

    /// [`Store::delete_all_records`], but only the records with an id of at most `up_to` (v3.8: the newest one the user saw, so
    /// a record another device saved since stays). `with_stats` empties the statistics as a whole: they are not kept per
    /// record. The study days start again from the records that stay. Returns how many records were deleted.
    pub fn delete_records_up_to(
        &self,
        user: i64,
        up_to: Option<i64>,
        with_stats: bool,
    ) -> Result<usize, DbError> {
        let up_to = up_to.unwrap_or(i64::MAX);
        let g = self.lock();
        self.bump_ranking();
        run_tx(&g, |c| {
            c.execute(
                "DELETE FROM attempt_items WHERE attempt_id IN (SELECT id FROM attempts WHERE user_id=?1 AND id<=?2)",
                params![user, up_to],
            )?;
            let n = c.execute(
                "DELETE FROM attempts WHERE user_id=?1 AND id<=?2",
                params![user, up_to],
            )?;
            if with_stats {
                c.execute("DELETE FROM user_stats WHERE user_id=?1", params![user])?;
                days::clear(c, user)?;
                let mut st = c.prepare("SELECT id FROM attempts WHERE user_id=?1")?;
                let left = st.query_map(params![user], |r| r.get(0))?;
                for id in left.collect::<Result<Vec<i64>, _>>()? {
                    days::add(c, id)?;
                }
            }
            Ok(n)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshots_are_parsed_leniently() {
        assert_eq!(
            parse_snapshot(r#"[{"id": 1, "name": "A"}, {"id": 2}]"#),
            vec![(1, "A".to_string()), (2, String::new())]
        );
        assert_eq!(
            parse_snapshot(r#"[{"id": "1"}, 5, null, {"name": "x"}, {"id": 1.5}]"#),
            vec![]
        );
        assert!(parse_snapshot("").is_empty());
        assert!(parse_snapshot("{}").is_empty());
        assert!(parse_snapshot("[").is_empty());
        assert_eq!(
            snapshot_ids(r#"[{"id": 3, "name": "c"}, {"id": 1, "name": "a"}]"#),
            vec![3, 1]
        );
    }
}
