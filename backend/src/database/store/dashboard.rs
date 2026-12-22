//! The Home dashboard, `GET /api/dashboard` (read only, writes and logs nothing).
//!
//! - **Ranking**: all time, from `user_stats` (it survives the pruning of old study records), enabled users with at least one
//!   answer, administrators included, every bank. Order: correct answers descending, then fewer answers (better accuracy),
//!   then user id. The first [`TOP`] are listed; the viewer's own position is always reported in `me`.
//! - **Names** (v2.6): a user's public display name (`users.display_name`) is sent as it is, for every viewer. A user who has
//!   not chosen one yet (NULL) shows as [`mask_name`] of the login for others (an e-mail address only as a masked local part,
//!   never a domain) and as the full login for the viewer's own row. No user id leaves.
//! - **Most missed** (`wrongTop`): one board per question bank, from the viewer's own `user_stats` only (unanswered exam items
//!   never count there; other users' statistics never leak). `banks` lists every bank of the viewer's
//!   [`BankScope`](crate::models::BankScope) with at least one active question the viewer has answered, the latest answer
//!   first (then more open wrong questions, then the bank id). A question is on its bank's board while it is in the
//!   wrong-answer notebook: at least one wrong answer and a streak below [`MASTER_STREAK`], so answering it right that many
//!   times in a row takes it off. Order: wrong descending, correct ascending, attempts descending, position. At most
//!   [`WRONG_TOP`] items a bank; a practised bank with nothing open has an empty list. `items` repeats the first bank's list
//!   (the shape before v3.5). Only ids and counts leave, the page resolves the text itself.
use super::Store;
use crate::database::MASTER_STREAK;
use crate::error::DbError;
use crate::models::Viewer;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::sync::atomic::Ordering;

/// How many entries the leaderboard shows.
pub const TOP: usize = 5;
/// How many questions the "most missed" board of one bank shows.
pub const WRONG_TOP: usize = 5;

/// The name shown for another user: a plain user name unchanged; an e-mail address as its masked local part only
/// (`alice@x.y` -> `a***e`, a local part of one or two characters -> first character + `***`, an empty one -> `***`).
pub(crate) fn mask_name(username: &str) -> String {
    let Some((local, _domain)) = username.split_once('@') else {
        return username.to_string();
    };
    let chars: Vec<char> = local.chars().collect();
    match chars.as_slice() {
        [] => "***".to_string(),
        [a] | [a, _] => format!("{a}***"),
        [first, .., last] => format!("{first}***{last}"),
    }
}

/// How long a cached ranking may be served without a write bumping the generation or changing `PRAGMA data_version`
/// (safety net for a missed invalidation).
pub(crate) const RANKING_TTL: i64 = 60;

/// One ranked user: `(id, login, display name, answered, correct)`.
type RankRow = (i64, String, Option<String>, i64, i64);

/// The full ordered ranking, valid for one generation of [`Store::bump_ranking`], one `PRAGMA data_version` (commits made by
/// other connections, e.g. the `reset-password` command run beside the server) and until `built_at + RANKING_TTL`.
pub(crate) struct RankingCache {
    generation: u64,
    data_version: i64,
    built_at: i64,
    rows: Vec<RankRow>,
}

fn ranking_rows(c: &Connection) -> Result<Vec<RankRow>, DbError> {
    let mut st = c.prepare(
        "SELECT u.id, u.username, u.display_name, SUM(s.attempts) AS answered, SUM(s.correct) AS good          FROM user_stats s JOIN users u ON u.id = s.user_id          WHERE u.disabled = 0          GROUP BY u.id HAVING SUM(s.attempts) > 0          ORDER BY good DESC, answered ASC, u.id ASC",
    )?;
    let rows = st.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, i64>(4)?,
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn ranking_value(rows: &[RankRow], user: i64) -> Value {
    let mut top = Vec::new();
    let mut me = json!({"rank": null, "answered": 0, "correct": 0});
    let mut users = 0_i64;
    for (id, login, display, answered, good) in rows {
        users += 1;
        let rank = users;
        let own = *id == user;
        let name = match display {
            Some(d) => d.clone(),
            None if own => login.clone(),
            None => mask_name(login),
        };
        if usize::try_from(rank).is_ok_and(|n| n <= TOP) {
            top.push(json!({
                "rank": rank,
                "name": name,
                "answered": answered,
                "correct": good,
                "self": own,
            }));
        }
        if own {
            me = json!({"rank": rank, "answered": answered, "correct": good});
        }
    }
    json!({"users": users, "top": top, "me": me})
}

/// The "most missed" query (`?1` = the viewer): every answered active question with its bank, read once without a sort. The
/// boards are built from it in one pass (see [`wrong_top`]); no question text is read (`idx_questions_bank_of` covers it).
pub const WRONG_TOP_SQL: &str = "SELECT q.bank_id, s.at, s.question_id, s.wrong, s.streak, s.correct, s.attempts, q.seq FROM user_stats s JOIN questions q ON q.id = s.question_id WHERE s.user_id = ?1 AND s.attempts > 0 AND q.active = 1 AND q.bank_id IS NOT NULL";

/// The order of a board: most wrong, fewest correct, most attempts, position, id.
type WrongKey = (Reverse<i64>, i64, Reverse<i64>, i64, String);

/// One bank's board while the statistics are read.
#[derive(Default)]
struct BankBoard {
    /// The latest answer in this bank (`YYYY-MM-DD HH:MM`; empty when no row has a time)
    last: String,
    /// How many questions are open in the wrong-answer notebook
    open: i64,
    /// The first [`WRONG_TOP`] of them, in order
    top: Vec<WrongKey>,
}

impl BankBoard {
    fn add_open(&mut self, key: WrongKey) {
        self.open += 1;
        let at = self.top.partition_point(|k| *k < key);
        if at < WRONG_TOP {
            self.top.insert(at, key);
            self.top.truncate(WRONG_TOP);
        }
    }
}

fn wrong_top(c: &Connection, v: &Viewer) -> Result<Value, DbError> {
    let mut boards: HashMap<i64, BankBoard> = HashMap::new();
    let mut st = c.prepare(WRONG_TOP_SQL)?;
    let mut rows = st.query(params![v.user])?;
    while let Some(r) = rows.next()? {
        let bank: i64 = r.get(0)?;
        if !v.scope.allows(Some(bank)) {
            continue;
        }
        let board = boards.entry(bank).or_default();
        // Borrowed: most rows change neither the time nor the board
        let at = r.get_ref(1)?.as_str().unwrap_or_default();
        if at > board.last.as_str() {
            board.last = at.to_string();
        }
        let (wrong, streak): (i64, i64) = (r.get(3)?, r.get(4)?);
        if wrong > 0 && streak < MASTER_STREAK {
            board.add_open((
                Reverse(wrong),
                r.get(5)?,
                Reverse(r.get(6)?),
                r.get(7)?,
                r.get(2)?,
            ));
        }
    }
    let mut boards: Vec<(i64, BankBoard)> = boards.into_iter().collect();
    boards.sort_by(|(a, x), (b, y)| y.last.cmp(&x.last).then(y.open.cmp(&x.open)).then(a.cmp(b)));
    let banks: Vec<Value> = boards
        .into_iter()
        .map(|(bank, board)| {
            let items: Vec<Value> = board
                .top
                .into_iter()
                .map(|(Reverse(wrong), _, Reverse(attempts), _, qid)| {
                    json!({"questionId": qid, "bankId": bank, "wrong": wrong, "attempts": attempts})
                })
                .collect();
            json!({"bankId": bank, "items": items})
        })
        .collect();
    let first = banks
        .first()
        .map_or_else(|| json!([]), |b| b["items"].clone());
    Ok(json!({"items": first, "banks": banks}))
}

impl Store {
    /// `GET /api/dashboard` as `v` sees it: `{"ranking": {...}, "wrongTop": {"items": [...], "banks": [...]}}` (see
    /// the module docs).
    pub fn dashboard_as(&self, v: &Viewer) -> Result<Value, DbError> {
        let g = self.lock();
        let ranking = self.ranking_cached(&g, v.user)?;
        Ok(json!({
            "ranking": ranking,
            "wrongTop": wrong_top(&g, v)?,
        }))
    }

    /// The ranking for `user`, from the cached full ordering while its generation and the file's data version are current
    /// and it is younger than [`RANKING_TTL`]. Called with the store lock held (`c` is the locked connection), so no writer
    /// of this store can interleave.
    fn ranking_cached(&self, c: &Connection, user: i64) -> Result<Value, DbError> {
        let generation = self.ranking_gen.load(Ordering::SeqCst);
        // Changes only when another connection commits (this connection's own commits bump the generation instead)
        let data_version: i64 = c.query_row("PRAGMA data_version", [], |r| r.get(0))?;
        let now = self.clock.unix();
        let mut cache = self.ranking_cache.lock().unwrap_or_else(|e| e.into_inner());
        let fresh = cache.as_ref().is_some_and(|k| {
            k.generation == generation
                && k.data_version == data_version
                && (0..RANKING_TTL).contains(&(now - k.built_at))
        });
        if !fresh {
            *cache = Some(RankingCache {
                generation,
                data_version,
                built_at: now,
                rows: ranking_rows(c)?,
            });
        }
        Ok(ranking_value(
            cache.as_ref().map_or(&[][..], |k| &k.rows[..]),
            user,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::mask_name;

    #[test]
    fn masks_only_email_shaped_names() {
        assert_eq!(mask_name("alice"), "alice");
        assert_eq!(mask_name("alice@x.y"), "a***e");
        assert_eq!(mask_name("ab@x.y"), "a***");
        assert_eq!(mask_name("a@x.y"), "a***");
        assert_eq!(mask_name("@x.y"), "***");
        assert_eq!(mask_name(""), "");
        assert_eq!(mask_name("小明同学@example.invalid"), "小***学");
        assert_eq!(mask_name("小明@example.invalid"), "小***");
        assert_eq!(mask_name("a@b@c"), "a***");
        assert!(!mask_name("longname@example.invalid").contains("example"));
    }

    #[test]
    fn the_ttl_refreshes_a_cache_that_missed_an_invalidation() {
        use crate::database::{FnClock, Store};
        use crate::models::Viewer;
        use std::sync::atomic::{AtomicU32, Ordering};
        use std::sync::Arc;
        let dir = tempfile::tempdir().expect("tempdir");
        let minute = Arc::new(AtomicU32::new(5));
        let clock = {
            let minute = minute.clone();
            Arc::new(FnClock(move || {
                format!("2026-03-04 05:{:02}", minute.load(Ordering::SeqCst))
            }))
        };
        let s = Store::open_with_clock(&dir.path().join("x.db"), clock).expect("open");
        let users = |s: &Store| {
            s.dashboard_as(&Viewer::admin(1)).expect("dashboard")["ranking"]["users"].clone()
        };
        assert_eq!(users(&s), 0);
        // a write on the store's own connection without a generation bump (a missed invalidation; the data version only
        // moves for other connections) is not seen inside the TTL ...
        s.lock()
            .execute(
                "INSERT INTO user_stats(user_id, question_id, attempts, correct) VALUES(1, 'q1', 1, 1)",
                [],
            )
            .expect("insert");
        assert_eq!(users(&s), 0);
        // ... but is once the pinned clock is 60 s later
        minute.fetch_add(1, Ordering::SeqCst);
        assert_eq!(users(&s), 1);
    }
}
