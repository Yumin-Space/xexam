//! Usage rows and statistics, the audit outbox, retention.
use rusqlite::{params, Connection, OptionalExtension};
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};

/// One model call (never content, keys or URLs).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsageRow {
    pub user_id: Option<i64>,
    pub at: i64,
    pub kind: &'static str,
    pub provider: &'static str,
    pub model: String,
    pub tokens_in: Option<i64>,
    pub tokens_out: Option<i64>,
    pub tokens_cached: Option<i64>,
    pub tokens_cache_write: Option<i64>,
    pub latency_ms: i64,
    pub first_byte_ms: Option<i64>,
    pub status: &'static str,
    /// `ai.up.*` code without the prefix
    pub error_code: Option<String>,
    /// The connection the call went through (no foreign key: history survives a removal); None for calls that use none
    pub connection_id: Option<i64>,
    /// Its name at call time
    pub connection: Option<String>,
}

/// Inserts a usage row. A user id that no longer exists (deleted meanwhile) is stored as NULL.
pub fn insert_usage(c: &Connection, u: &UsageRow) -> rusqlite::Result<()> {
    insert_usage_purpose(c, u, None)
}

/// `insert_usage` with the feature of a study generation (`hint` | `explain` | `summary`); None for AI Chat and every
/// non-chat call.
pub fn insert_usage_purpose(
    c: &Connection,
    u: &UsageRow,
    purpose: Option<&str>,
) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO usage (user_id, at, day, kind, provider, model, tokens_in, tokens_out, latency_ms, first_byte_ms,
                            status, error_code, tokens_cached, purpose, tokens_cache_write, connection_id, connection)
         VALUES ((SELECT id FROM users WHERE id = ?1), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
                 ?16, ?17)",
        params![
            u.user_id,
            u.at,
            crate::util::local_date(u.at),
            u.kind,
            u.provider,
            u.model,
            u.tokens_in,
            u.tokens_out,
            u.latency_ms,
            u.first_byte_ms,
            u.status,
            u.error_code,
            u.tokens_cached,
            purpose,
            u.tokens_cache_write,
            u.connection_id,
            u.connection,
        ],
    )?;
    Ok(())
}

/// Marks the usage row just inserted (same transaction) as an assessment call when the answer `message` belongs to an
/// assessment chat (a `summary` chat whose ref starts with `assess@`). The row keeps purpose `summary` (its CHECK cannot
/// change); `by_purpose` reports it as `assess`. A no-op for every other answer.
pub fn mark_assess_usage(c: &Connection, message: i64) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE usage SET assess = 1
         WHERE id = last_insert_rowid() AND purpose = 'summary'
           AND EXISTS(SELECT 1 FROM messages a JOIN chats ch ON ch.id = a.chat_id
                      WHERE a.id = ?1 AND ch.kind = 'summary' AND ch.ref LIKE 'assess@%')",
        [message],
    )?;
    Ok(())
}

/// Records a retried attempt (the 2nd or 3rd upstream call of one AI assessment request) as a `gen_calls` row with the
/// purpose `assess`. The per-user call caps read `usage` only, so a retry never uses up the user's 5 / min, 20 / h and
/// 100 / day; the statistics (`ALL_CALLS`, `by_purpose`) still see its tokens. The first attempt stays a `usage` row, so
/// one request counts once.
pub fn insert_assess_retry(c: &Connection, u: &UsageRow) -> rusqlite::Result<()> {
    insert_uncapped(c, u, "assess")
}

/// Records an AI Chat call made in free mode (v3.6) as a `gen_calls` row with the purpose `free`: outside the per-user
/// call caps like a retried assessment, and AI Chat in every statistic.
pub fn insert_free_chat(c: &Connection, u: &UsageRow) -> rusqlite::Result<()> {
    insert_uncapped(c, u, "free")
}

/// A call that must not use up the per-user call caps, as a `gen_calls` row without a job.
fn insert_uncapped(c: &Connection, u: &UsageRow, purpose: &'static str) -> rusqlite::Result<()> {
    insert_gen_call(
        c,
        &GenCallRow {
            task_id: 0,
            user_id: u.user_id.unwrap_or(0),
            purpose,
            at: u.at,
            provider: u.provider,
            model: u.model.clone(),
            tokens_in: u.tokens_in,
            tokens_out: u.tokens_out,
            tokens_cached: u.tokens_cached,
            tokens_cache_write: u.tokens_cache_write,
            latency_ms: u.latency_ms,
            first_byte_ms: u.first_byte_ms,
            status: u.status,
            error_code: u.error_code.clone(),
            asked: 0,
            accepted: 0,
            truncated: false,
            connection_id: u.connection_id,
            connection: u.connection.clone(),
        },
    )
}

/// Sums over a set of usage rows.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sums {
    pub calls: i64,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub errors: i64,
    pub tokens_cached: i64,
    pub tokens_cache_write: i64,
}

impl Sums {
    fn add(&mut self, x: &Sums) {
        self.calls += x.calls;
        self.tokens_in += x.tokens_in;
        self.tokens_out += x.tokens_out;
        self.errors += x.errors;
        self.tokens_cached += x.tokens_cached;
        self.tokens_cache_write += x.tokens_cache_write;
    }
}

/// The calls a statistics read covers: a range of local calendar days (`usage.day`, both ends included) or every call
/// since a moment (`at >= start` plus a day lower bound, for "last 12 hours" and "today").
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Window {
    Days { from: String, to: String },
    Since(i64),
}

impl Window {
    pub fn days(from: &str, to: &str) -> Self {
        Window::Days {
            from: from.to_string(),
            to: to.to_string(),
        }
    }

    /// The `WHERE` condition (placeholders `?1`, `?2`) and its values.
    fn filter(&self) -> (&'static str, Vec<rusqlite::types::Value>) {
        use rusqlite::types::Value;
        match self {
            Window::Days { from, to } => (
                "day BETWEEN ?1 AND ?2",
                vec![Value::Text(from.clone()), Value::Text(to.clone())],
            ),
            // The exact cut is the call time; the day bound (one calendar day of slack, the same as `count_bounds`, for rows
            // written under another time zone) lets the planner read an index range of `idx_usage_day` instead of the table
            Window::Since(at) => (
                "day >= ?2 AND at >= ?1",
                vec![
                    Value::Integer(*at),
                    Value::Text(crate::util::local_date(*at - 86400)),
                ],
            ),
        }
    }
}

/// Every model call of a statistics period: the `usage` rows and the `gen_calls` rows (generation and import jobs,
/// retried assessments, free-mode chats; `UNION ALL`). The per-user call caps use `usage` only: the `gen_calls` rows are
/// outside them (A-OWNER-56).
const ALL_CALLS: &str =
    "(SELECT user_id, at, day, model, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write FROM usage
     UNION ALL
     SELECT user_id, at, day, model, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write FROM gen_calls)";

const SUMS: &str = "COUNT(*), COALESCE(SUM(tokens_in), 0), COALESCE(SUM(tokens_out), 0),
     COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0), COALESCE(SUM(tokens_cached), 0),
     COALESCE(SUM(tokens_cache_write), 0)";

fn sums_at(r: &rusqlite::Row<'_>, i: usize) -> rusqlite::Result<Sums> {
    Ok(Sums {
        calls: r.get(i)?,
        tokens_in: r.get(i + 1)?,
        tokens_out: r.get(i + 2)?,
        errors: r.get(i + 3)?,
        tokens_cached: r.get(i + 4)?,
        tokens_cache_write: r.get(i + 5)?,
    })
}

pub fn totals(c: &Connection, w: &Window) -> rusqlite::Result<Sums> {
    let (f, vals) = w.filter();
    c.query_row(
        &format!("SELECT {SUMS} FROM {ALL_CALLS} WHERE {f}"),
        rusqlite::params_from_iter(vals),
        |r| sums_at(r, 0),
    )
}

/// One row of the per-user statistics: user id (None = deleted users), username, sums, time of the last call.
pub type UserUsage = (Option<i64>, Option<String>, Sums, i64);

/// Per user, sorted by calls, most first.
pub fn by_user(c: &Connection, w: &Window) -> rusqlite::Result<Vec<UserUsage>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT u.user_id, (SELECT username FROM users WHERE id = u.user_id), {SUMS}, MAX(u.at)
         FROM {ALL_CALLS} u WHERE {f} GROUP BY u.user_id
         ORDER BY COUNT(*) DESC, u.user_id IS NULL, u.user_id"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok((r.get(0)?, r.get(1)?, sums_at(r, 2)?, r.get(8)?))
    })?;
    rows.collect()
}

/// Calls of the period per model. The calls that use no chosen model for a feature, the administrators' model list and
/// connection tests (`usage` kinds `models` and `verify`), are one row with the empty model name (the "other" row), so
/// the rows add up to the total calls.
pub fn by_model(c: &Connection, w: &Window) -> rusqlite::Result<Vec<(String, Sums)>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT m, {SUMS} FROM (
           SELECT CASE WHEN kind IN ('verify', 'models') THEN '' ELSE model END AS m,
                  at, day, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write FROM usage
           UNION ALL
           SELECT model AS m, at, day, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write FROM gen_calls)
         WHERE {f} GROUP BY m ORDER BY COUNT(*) DESC, m"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok((r.get(0)?, sums_at(r, 1)?))
    })?;
    rows.collect()
}

/// One row of the per-model statistics with its connection (v1.3): the key is (connection, model).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelUsage {
    /// None for calls before v1.3 and for calls that used no connection
    pub connection_id: Option<i64>,
    /// The connection name at call time
    pub connection: Option<String>,
    /// Empty = the "other" row (model list and connection tests)
    pub model: String,
    pub sums: Sums,
}

/// One row of the per-connection statistics.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectionUsage {
    pub connection_id: Option<i64>,
    pub connection: Option<String>,
    pub sums: Sums,
}

/// `by_model` with the connection in the key: the same rows split by (connection id, connection name). The model list
/// and connection tests stay the one "other" row per connection.
pub fn by_model_connection(c: &Connection, w: &Window) -> rusqlite::Result<Vec<ModelUsage>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT cid, cname, m, {SUMS} FROM (
           SELECT connection_id AS cid, connection AS cname,
                  CASE WHEN kind IN ('verify', 'models') THEN '' ELSE model END AS m,
                  at, day, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write FROM usage
           UNION ALL
           SELECT connection_id, connection, model, at, day, tokens_in, tokens_out, tokens_cached, status,
                  tokens_cache_write FROM gen_calls)
         WHERE {f} GROUP BY cid, cname, m ORDER BY COUNT(*) DESC, cname, m"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok(ModelUsage {
            connection_id: r.get(0)?,
            connection: r.get(1)?,
            model: r.get(2)?,
            sums: sums_at(r, 3)?,
        })
    })?;
    rows.collect()
}

/// Calls of the period per connection (`byConnection`), most calls first; the row with no connection (calls before v1.3)
/// comes last.
pub fn by_connection(c: &Connection, w: &Window) -> rusqlite::Result<Vec<ConnectionUsage>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT connection_id, connection, {SUMS} FROM (
           SELECT connection_id, connection, at, day, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write
           FROM usage
           UNION ALL
           SELECT connection_id, connection, at, day, tokens_in, tokens_out, tokens_cached, status, tokens_cache_write
           FROM gen_calls)
         WHERE {f} GROUP BY connection_id, connection
         ORDER BY connection_id IS NULL, COUNT(*) DESC, connection"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok(ConnectionUsage {
            connection_id: r.get(0)?,
            connection: r.get(1)?,
            sums: sums_at(r, 2)?,
        })
    })?;
    rows.collect()
}

/// Input plus output tokens of every model call (`usage` and `gen_calls`) of one `day` (`YYYY-MM-DD`, the server's
/// local date like `usage.day`): the figure the site-wide daily token budget is checked against.
pub fn tokens_today(c: &Connection, day: &str) -> rusqlite::Result<i64> {
    c.query_row(
        "SELECT COALESCE(SUM(COALESCE(tokens_in, 0) + COALESCE(tokens_out, 0)), 0) FROM (
           SELECT day, tokens_in, tokens_out FROM usage
           UNION ALL
           SELECT day, tokens_in, tokens_out FROM gen_calls)
         WHERE day = ?1",
        [day],
        |r| r.get(0),
    )
}

/// The features, in the order `by_purpose` returns them. `generate` = AI bank generation calls; `import` = the AI file
/// import's calls (`gen_calls` purposes `import` and `recognise`); `other` = the calls that belong to no feature (the
/// administrators' model list and connection tests). Retried assessment attempts are `gen_calls` rows of purpose
/// `assess` and are added to the `assess` row; free-mode chats are `gen_calls` rows of purpose `free` and AI Chat's.
pub const PURPOSES: [&str; 8] = [
    "chat", "hint", "explain", "summary", "assess", "generate", "import", "other",
];

/// The [`PURPOSES`] name of a `usage` row and of a `gen_calls` row.
const USAGE_PURPOSE: &str = "CASE WHEN kind IN ('verify', 'models') THEN 'other'
     WHEN purpose = 'summary' AND assess = 1 THEN 'assess' ELSE COALESCE(purpose, 'chat') END";
const GEN_PURPOSE: &str =
    "CASE WHEN purpose IN ('generate', 'plan') THEN 'generate' WHEN purpose = 'assess' THEN 'assess'
     WHEN purpose = 'free' THEN 'chat' ELSE 'import' END";

/// Calls of the period per feature, always the eight rows in the order chat, hint, explain, summary, assess, generate, import,
/// other, zeros kept: the `usage` rows by `COALESCE(purpose, 'chat')` (memory suggestions are AI Chat's; the model list and
/// connection tests are `other`), then the `gen_calls` rows. The rows add up to the total calls.
pub fn by_purpose(c: &Connection, w: &Window) -> rusqlite::Result<Vec<(&'static str, Sums)>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT {USAGE_PURPOSE} AS p, {SUMS} FROM usage WHERE {f} GROUP BY p"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals.clone()), |r| {
        Ok((r.get::<_, String>(0)?, sums_at(r, 1)?))
    })?;
    let mut found: Vec<(String, Sums)> = rows.collect::<rusqlite::Result<_>>()?;
    let mut st = c.prepare(&format!(
        "SELECT {GEN_PURPOSE} AS p, {SUMS} FROM gen_calls WHERE {f} GROUP BY p"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok((r.get::<_, String>(0)?, sums_at(r, 1)?))
    })?;
    found.extend(rows.collect::<rusqlite::Result<Vec<_>>>()?);
    Ok(PURPOSES
        .iter()
        .map(|p| {
            let mut s = Sums::default();
            for (_, x) in found.iter().filter(|(k, _)| k == p) {
                s.add(x);
            }
            (*p, s)
        })
        .collect())
}

/// Per period key: the first `len` characters of `day` (10 = day, 7 = month). Only for a `Window::Days`.
pub fn by_period(c: &Connection, w: &Window, len: i64) -> rusqlite::Result<Vec<(String, Sums)>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT substr(day, 1, {len}) AS p, {SUMS} FROM {ALL_CALLS} WHERE {f} GROUP BY p ORDER BY p"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok((r.get(0)?, sums_at(r, 1)?))
    })?;
    rows.collect()
}

/// Per local hour (`HH:00`, the server's time zone), oldest first, for the short windows. Rows are grouped by minute in
/// SQL and folded into hours here, so a time zone with a half-hour offset still lines up with its wall clock.
pub fn by_hour(c: &Connection, w: &Window) -> rusqlite::Result<Vec<(String, Sums)>> {
    let (f, vals) = w.filter();
    let mut st = c.prepare(&format!(
        "SELECT MIN(at), {SUMS} FROM {ALL_CALLS} WHERE {f} GROUP BY at / 60 ORDER BY at / 60"
    ))?;
    let rows = st.query_map(rusqlite::params_from_iter(vals), |r| {
        Ok((r.get::<_, i64>(0)?, sums_at(r, 1)?))
    })?;
    let mut out: Vec<(String, Sums)> = Vec::new();
    for row in rows {
        let (at, s) = row?;
        let label = hour_label(at);
        match out.last_mut() {
            Some((l, acc)) if *l == label => acc.add(&s),
            _ => out.push((label, s)),
        }
    }
    Ok(out)
}

/// `HH:00` of the local hour a unix time falls in.
pub fn hour_label(ts: i64) -> String {
    match jiff::Timestamp::from_second(ts) {
        Ok(t) => t
            .to_zoned(jiff::tz::TimeZone::system())
            .strftime("%H:00")
            .to_string(),
        Err(_) => "00:00".to_string(),
    }
}

/// How the calls of a [`UsageReport`] are grouped in time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeriodKey {
    /// `HH:00` local (the short windows)
    Hour,
    /// `YYYY-MM-DD`
    Day,
    /// `YYYY-MM`
    Month,
}

/// Everything the usage page shows of a period.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UsageReport {
    /// [`totals`]
    pub totals: Sums,
    /// [`by_user`]
    pub users: Vec<UserUsage>,
    /// [`by_model_connection`]
    pub models: Vec<ModelUsage>,
    /// [`by_hour`] or [`by_period`]
    pub periods: Vec<(String, Sums)>,
    /// [`by_purpose`]
    pub purposes: Vec<(&'static str, Sums)>,
    /// [`by_connection`]
    pub connections: Vec<ConnectionUsage>,
}

/// The six statistics of the usage page in one pass over each of the two tables: the store is locked meanwhile, and a
/// year of calls read once per statistic would hold up every other AI request. SQL groups by all keys at once, the groups
/// are added up here. The functions named at [`UsageReport`] give the same answers one by one.
pub fn usage_report(c: &Connection, w: &Window, key: PeriodKey) -> rusqlite::Result<UsageReport> {
    let (f, vals) = w.filter();
    // a minute for the hours (time zones with a half-hour offset, see `by_hour`)
    let period = match key {
        PeriodKey::Hour => "at / 60",
        PeriodKey::Day => "day",
        PeriodKey::Month => "substr(day, 1, 7)",
    };
    let mut totals = Sums::default();
    let mut users: HashMap<Option<i64>, (Sums, i64)> = HashMap::new();
    let mut models: HashMap<(Option<i64>, Option<String>, String), Sums> = HashMap::new();
    let mut connections: HashMap<(Option<i64>, Option<String>), Sums> = HashMap::new();
    let mut purposes = PURPOSES.map(|p| (p, Sums::default()));
    let mut minutes: BTreeMap<i64, Sums> = BTreeMap::new();
    let mut days: BTreeMap<String, Sums> = BTreeMap::new();
    for (table, model, purpose) in [
        (
            "usage",
            "CASE WHEN kind IN ('verify', 'models') THEN '' ELSE model END",
            USAGE_PURPOSE,
        ),
        ("gen_calls", "model", GEN_PURPOSE),
    ] {
        let mut st = c.prepare(&format!(
            "SELECT user_id, connection_id, connection, {model}, {purpose}, {period}, MAX(at), {SUMS}
             FROM {table} WHERE {f} GROUP BY 1, 2, 3, 4, 5, 6"
        ))?;
        let mut rows = st.query(rusqlite::params_from_iter(vals.iter()))?;
        while let Some(r) = rows.next()? {
            let s = sums_at(r, 7)?;
            let last: i64 = r.get(6)?;
            totals.add(&s);
            let u = users.entry(r.get(0)?).or_insert((Sums::default(), last));
            u.0.add(&s);
            u.1 = u.1.max(last);
            let conn: (Option<i64>, Option<String>) = (r.get(1)?, r.get(2)?);
            models
                .entry((conn.0, conn.1.clone(), r.get(3)?))
                .or_default()
                .add(&s);
            connections.entry(conn).or_default().add(&s);
            let name: String = r.get(4)?;
            if let Some((_, sum)) = purposes.iter_mut().find(|(p, _)| *p == name) {
                sum.add(&s);
            }
            match key {
                PeriodKey::Hour => minutes.entry(r.get(5)?).or_default().add(&s),
                PeriodKey::Day | PeriodKey::Month => days.entry(r.get(5)?).or_default().add(&s),
            }
        }
    }

    let mut name_of = c.prepare("SELECT username FROM users WHERE id = ?1")?;
    let mut users = users
        .into_iter()
        .map(|(id, (sums, last))| {
            let name = match id {
                Some(id) => name_of.query_row([id], |r| r.get(0)).optional()?,
                None => None,
            };
            Ok((id, name, sums, last))
        })
        .collect::<rusqlite::Result<Vec<UserUsage>>>()?;
    users.sort_by_key(|(id, _, s, _)| (Reverse(s.calls), id.is_none(), *id));
    let mut models: Vec<ModelUsage> = models
        .into_iter()
        .map(|((connection_id, connection, model), sums)| ModelUsage {
            connection_id,
            connection,
            model,
            sums,
        })
        .collect();
    models.sort_by(|a, b| {
        let order = |m: &ModelUsage| Reverse(m.sums.calls);
        (order(a), &a.connection, &a.model, a.connection_id).cmp(&(
            order(b),
            &b.connection,
            &b.model,
            b.connection_id,
        ))
    });
    let mut connections: Vec<ConnectionUsage> = connections
        .into_iter()
        .map(|((connection_id, connection), sums)| ConnectionUsage {
            connection_id,
            connection,
            sums,
        })
        .collect();
    connections.sort_by(|a, b| {
        let order = |k: &ConnectionUsage| (k.connection_id.is_none(), Reverse(k.sums.calls));
        (order(a), &a.connection, a.connection_id).cmp(&(order(b), &b.connection, b.connection_id))
    });
    let mut periods: Vec<(String, Sums)> = days.into_iter().collect();
    for (minute, s) in minutes {
        let label = hour_label(minute * 60);
        match periods.last_mut() {
            Some((l, acc)) if *l == label => acc.add(&s),
            _ => periods.push((label, s)),
        }
    }
    Ok(UsageReport {
        totals,
        users,
        models,
        periods,
        purposes: purposes.into(),
        connections,
    })
}

/// Per-user counts for the administrators' list: chats, messages, memories, last usage time, all-time tokens. The time
/// and the tokens cover every call of the user, those in `gen_calls` (generation, import, free mode) included.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UserCounts {
    pub chats: i64,
    pub messages: i64,
    pub memories: i64,
    pub last_used_at: Option<i64>,
    pub tokens_in: i64,
    pub tokens_out: i64,
}

pub fn user_counts(c: &Connection, user: i64) -> rusqlite::Result<UserCounts> {
    c.query_row(
        "SELECT (SELECT COUNT(*) FROM chats WHERE user_id = ?1),
                (SELECT COUNT(*) FROM messages m JOIN chats c ON c.id = m.chat_id WHERE c.user_id = ?1),
                (SELECT COUNT(*) FROM memories WHERE user_id = ?1),
                u.last_at, u.tin, u.tout
         FROM (SELECT MAX(at) AS last_at, COALESCE(SUM(tokens_in), 0) AS tin, COALESCE(SUM(tokens_out), 0) AS tout
               FROM (SELECT at, tokens_in, tokens_out FROM usage WHERE user_id = ?1
                     UNION ALL
                     SELECT at, tokens_in, tokens_out FROM gen_calls WHERE user_id = ?1)) u",
        [user],
        |r| {
            Ok(UserCounts {
                chats: r.get(0)?,
                messages: r.get(1)?,
                memories: r.get(2)?,
                last_used_at: r.get(3)?,
                tokens_in: r.get(4)?,
                tokens_out: r.get(5)?,
            })
        },
    )
}

/// [`user_counts`] of every user that has any row, in one pass per table (the administrators' list).
pub fn user_counts_all(c: &Connection) -> rusqlite::Result<HashMap<i64, UserCounts>> {
    let mut out: HashMap<i64, UserCounts> = HashMap::new();
    for table in ["usage", "gen_calls"] {
        let mut st = c.prepare(&format!(
            "SELECT user_id, MAX(at), COALESCE(SUM(tokens_in), 0), COALESCE(SUM(tokens_out), 0)
             FROM {table} WHERE user_id IS NOT NULL GROUP BY user_id"
        ))?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            let u = out.entry(r.get(0)?).or_default();
            u.last_used_at = u.last_used_at.max(r.get(1)?);
            u.tokens_in += r.get::<_, i64>(2)?;
            u.tokens_out += r.get::<_, i64>(3)?;
        }
    }
    let mut count = |sql: &str, set: fn(&mut UserCounts, i64)| -> rusqlite::Result<()> {
        let mut st = c.prepare(sql)?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            set(out.entry(r.get(0)?).or_default(), r.get(1)?);
        }
        Ok(())
    };
    count(
        "SELECT user_id, COUNT(*) FROM chats GROUP BY user_id",
        |u, n| u.chats = n,
    )?;
    count(
        "SELECT k.user_id, COUNT(*) FROM messages m JOIN chats k ON k.id = m.chat_id GROUP BY k.user_id",
        |u, n| u.messages = n,
    )?;
    count(
        "SELECT user_id, COUNT(*) FROM memories GROUP BY user_id",
        |u, n| u.memories = n,
    )?;
    Ok(out)
}

/// The usage kinds that count as an AI model call for the per-user caps (as an SQL list); the administrator's connection
/// test (`verify`) and model detection (`models`) are not counted. One constant for every counting query.
pub const COUNTED_KINDS: &str = "('chat', 'memory')";

/// The bounds of a counting read: `(earliest start any window still needs, first calendar day to scan)`. The earliest
/// start is the hour window's edge (`now - 3599`) or today's 0:00, whichever is earlier; the day scan begins one calendar
/// day before it, so rows written under another time zone (a date up to one day off) are still found. The date only
/// narrows the index range; the exact filter is the start time.
fn count_bounds(now: i64, day_start: i64) -> (i64, String) {
    let earliest = (now - 3599).min(day_start);
    (earliest, crate::util::local_date(earliest - 86400))
}

/// Start times (unix s) of one user's counted calls (kinds in [`COUNTED_KINDS`], whatever their status) that any cap
/// window can still need: `at - latency_ms / 1000 >= min(now - 3599, day_start)`. Callers sort them into the windows with
/// `quota::check`. Reads an index range of `idx_usage_user` (about one to two days of that user's rows).
pub fn recent_starts(
    c: &Connection,
    user: i64,
    now: i64,
    day_start: i64,
) -> rusqlite::Result<Vec<i64>> {
    let (earliest, from_day) = count_bounds(now, day_start);
    let mut st = c.prepare(&format!(
        "SELECT at - latency_ms / 1000 FROM usage
         WHERE user_id = ?1 AND day >= ?2 AND kind IN {COUNTED_KINDS}
           AND at - latency_ms / 1000 >= ?3"
    ))?;
    let rows = st.query_map(params![user, from_day, earliest], |r| r.get(0))?;
    rows.collect()
}

/// [`recent_starts`] for every user at once: `(user id, start)` pairs, rows without a user excluded. The unary `+` on
/// `user_id` keeps the planner on `idx_usage_day`; never a `GROUP BY user_id` over `usage` (it walks the whole index).
pub fn recent_starts_all(
    c: &Connection,
    now: i64,
    day_start: i64,
) -> rusqlite::Result<Vec<(i64, i64)>> {
    let (earliest, from_day) = count_bounds(now, day_start);
    let mut st = c.prepare(&format!(
        "SELECT user_id, at - latency_ms / 1000 FROM usage
         WHERE day >= ?1 AND kind IN {COUNTED_KINDS} AND +user_id IS NOT NULL
           AND at - latency_ms / 1000 >= ?2"
    ))?;
    let rows = st.query_map(params![from_day, earliest], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

/// Inserts an audit line into the outbox; returns its id.
pub fn outbox_add(c: &Connection, at: i64, message: &str) -> rusqlite::Result<i64> {
    c.execute(
        "INSERT INTO audit_outbox (at, message) VALUES (?1, ?2)",
        params![at, message],
    )?;
    Ok(c.last_insert_rowid())
}

/// The oldest undelivered audit lines.
pub fn outbox_pending(c: &Connection, limit: i64) -> rusqlite::Result<Vec<(i64, String)>> {
    let mut st = c.prepare("SELECT id, message FROM audit_outbox ORDER BY id LIMIT ?1")?;
    let rows = st.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

pub fn outbox_remove(c: &Connection, ids: &[i64]) -> rusqlite::Result<()> {
    for id in ids {
        c.execute("DELETE FROM audit_outbox WHERE id = ?1", [id])?;
    }
    Ok(())
}

/// Retention: deletes up to `limit` chats last updated before `cutoff` (oldest first), except the running ones; returns
/// how many.
pub fn sweep_chats(
    c: &Connection,
    cutoff: i64,
    running: &[i64],
    limit: i64,
) -> rusqlite::Result<usize> {
    let keep: Vec<String> = running.iter().map(i64::to_string).collect();
    let sql = if keep.is_empty() {
        "DELETE FROM chats WHERE id IN
           (SELECT id FROM chats WHERE updated_at < ?1 ORDER BY updated_at LIMIT ?2)"
            .to_string()
    } else {
        format!(
            "DELETE FROM chats WHERE id IN
               (SELECT id FROM chats WHERE updated_at < ?1 AND id NOT IN ({}) ORDER BY updated_at LIMIT ?2)",
            keep.join(",")
        )
    };
    c.execute(&sql, params![cutoff, limit])
}

/// One model call outside the per-user call caps, mostly of a generation or import job (never content).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GenCallRow {
    pub task_id: i64,
    pub user_id: i64,
    /// `generate`, `plan`, `recognise` or `import`; without a job `assess` (a retry) or `free` (a free-mode chat)
    pub purpose: &'static str,
    pub at: i64,
    pub provider: &'static str,
    pub model: String,
    pub tokens_in: Option<i64>,
    pub tokens_out: Option<i64>,
    pub tokens_cached: Option<i64>,
    pub tokens_cache_write: Option<i64>,
    pub latency_ms: i64,
    pub first_byte_ms: Option<i64>,
    /// `ok`, `error` or `stopped`
    pub status: &'static str,
    pub error_code: Option<String>,
    pub asked: i64,
    pub accepted: i64,
    pub truncated: bool,
    /// The connection the call went through (None before v1.3 / when none)
    pub connection_id: Option<i64>,
    /// Its name at call time
    pub connection: Option<String>,
}

/// Inserts a `gen_calls` row (FK-safe: a task or user purged meanwhile is stored as NULL).
pub fn insert_gen_call(c: &Connection, g: &GenCallRow) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO gen_calls (task_id, user_id, purpose, at, day, provider, model, tokens_in, tokens_out,
                                tokens_cached, latency_ms, first_byte_ms, status, error_code, asked, accepted, truncated,
                                tokens_cache_write, connection_id, connection)
         VALUES ((SELECT id FROM tasks WHERE id = ?1), (SELECT id FROM users WHERE id = ?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9,
                 ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
        params![
            g.task_id,
            g.user_id,
            g.purpose,
            g.at,
            crate::util::local_date(g.at),
            g.provider,
            g.model,
            g.tokens_in,
            g.tokens_out,
            g.tokens_cached,
            g.latency_ms,
            g.first_byte_ms,
            g.status,
            g.error_code,
            g.asked,
            g.accepted,
            i64::from(g.truncated),
            g.tokens_cache_write,
            g.connection_id,
            g.connection,
        ],
    )?;
    Ok(())
}

/// Finished tasks older than `cutoff`.
pub fn sweep_tasks(c: &Connection, cutoff: i64) -> rusqlite::Result<usize> {
    c.execute(
        "DELETE FROM tasks WHERE state IN ('done', 'failed', 'cancelled') AND updated_at < ?1",
        [cutoff],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::JournalMode;
    use crate::store::Store;

    const NOW: i64 = 1_700_000_000;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().expect("dir");
        let store = Store::open(dir.path(), JournalMode::Delete).expect("store");
        (dir, store)
    }

    fn add_user(c: &Connection, id: i64) {
        c.execute(
            "INSERT INTO users (id, stamp, username, first_seen_at, last_seen_at) VALUES (?1, ?2, ?3, 1, 1)",
            params![id, format!("{id:032x}"), format!("user{id}")],
        )
        .expect("user");
    }

    /// Inserts a usage row that started at `start` and took `latency_s` seconds (so `at = start + latency_s`; the
    /// millisecond part is 999 to prove the integer division).
    fn add_call(c: &Connection, user: Option<i64>, kind: &'static str, start: i64, latency_s: i64) {
        add_call_day(c, user, kind, start, latency_s, None);
    }

    fn add_call_day(
        c: &Connection,
        user: Option<i64>,
        kind: &'static str,
        start: i64,
        latency_s: i64,
        day: Option<&str>,
    ) {
        insert_usage(
            c,
            &UsageRow {
                connection_id: None,
                connection: None,
                user_id: user,
                at: start + latency_s,
                kind,
                provider: "openai",
                model: "demo-model".into(),
                tokens_in: None,
                tokens_out: None,
                tokens_cached: None,
                tokens_cache_write: None,
                latency_ms: latency_s * 1000 + 999,
                first_byte_ms: None,
                status: "ok",
                error_code: None,
            },
        )
        .expect("usage");
        if let Some(d) = day {
            c.execute(
                "UPDATE usage SET day = ?1 WHERE id = last_insert_rowid()",
                [d],
            )
            .expect("day");
        }
    }

    fn sorted(mut v: Vec<i64>) -> Vec<i64> {
        v.sort_unstable();
        v
    }

    /// Many made-up calls of both tables over about 14 months, from a fixed pseudo-random sequence.
    fn many_calls(c: &Connection) {
        let mut seed: u64 = 42;
        let mut pick = |n: u64| -> u64 {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % n
        };
        for i in 0..900 {
            // a third in the last 14 hours, the rest spread over 420 days
            let back = if i % 3 == 0 {
                pick(14 * 3600)
            } else {
                pick(420 * 86_400)
            };
            // users 1 - 4 exist; 0 stands for a deleted one
            let user = [Some(1), Some(2), Some(3), Some(4), None][pick(5) as usize];
            let conn = [
                (None, None),
                (Some(1), Some("alpha")),
                (Some(1), Some("alpha renamed")),
                (Some(2), Some("beta")),
            ][pick(4) as usize];
            let status = ["ok", "ok", "error", "stopped"][pick(4) as usize];
            let model = ["demo-small", "demo-large"][pick(2) as usize].to_string();
            let known = pick(4) > 0;
            let mut tokens = |n: u64| known.then(|| pick(n) as i64);
            let row = UsageRow {
                connection_id: conn.0,
                connection: conn.1.map(str::to_string),
                user_id: user,
                at: NOW - back as i64,
                kind: "chat",
                provider: "openai",
                model,
                tokens_in: tokens(5000),
                tokens_out: tokens(900),
                tokens_cached: tokens(300),
                tokens_cache_write: tokens(100),
                latency_ms: 1200,
                first_byte_ms: None,
                status,
                error_code: None,
            };
            match pick(12) {
                0 => insert_usage(
                    c,
                    &UsageRow {
                        kind: "verify",
                        ..row
                    },
                ),
                1 => insert_usage(
                    c,
                    &UsageRow {
                        kind: "models",
                        ..row
                    },
                ),
                2 => insert_usage(
                    c,
                    &UsageRow {
                        kind: "memory",
                        ..row
                    },
                ),
                3 => insert_usage_purpose(c, &row, Some("hint")),
                4 => insert_usage_purpose(c, &row, Some("explain")),
                5 => insert_usage_purpose(c, &row, Some("summary")).and_then(|()| {
                    c.execute(
                        "UPDATE usage SET assess = 1 WHERE id = last_insert_rowid()",
                        [],
                    )
                    .map(|_| ())
                }),
                6 => insert_usage_purpose(c, &row, Some("summary")),
                n @ 7..=9 => {
                    let purpose = ["generate", "plan", "import"][n as usize - 7];
                    insert_uncapped(c, &row, purpose)
                }
                10 => insert_assess_retry(c, &row),
                _ => insert_free_chat(c, &row),
            }
            .expect("call");
        }
    }

    #[test]
    fn the_report_of_one_pass_equals_the_single_statistics() {
        let (_d, store) = store();
        store
            .write(|tx| {
                (1..=5).for_each(|id| add_user(tx, id));
                many_calls(tx);
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let day = |back: i64| crate::util::local_date(NOW - back * 86_400);
        store
            .read(|c| {
                for (w, key) in [
                    (Window::Since(NOW - 12 * 3600), PeriodKey::Hour),
                    (
                        Window::Since(crate::util::day_bounds(NOW).start),
                        PeriodKey::Hour,
                    ),
                    (Window::days(&day(6), &day(0)), PeriodKey::Day),
                    (Window::days(&day(364), &day(0)), PeriodKey::Month),
                    // nothing in the period
                    (Window::days("2001-01-01", "2001-01-31"), PeriodKey::Day),
                ] {
                    let got = usage_report(c, &w, key)?;
                    let periods = match key {
                        PeriodKey::Hour => by_hour(c, &w)?,
                        PeriodKey::Day => by_period(c, &w, 10)?,
                        PeriodKey::Month => by_period(c, &w, 7)?,
                    };
                    assert_eq!(got.totals, totals(c, &w)?, "{w:?}");
                    assert_eq!(got.users, by_user(c, &w)?, "{w:?}");
                    assert_eq!(got.models, by_model_connection(c, &w)?, "{w:?}");
                    assert_eq!(got.periods, periods, "{w:?}");
                    assert_eq!(got.purposes, by_purpose(c, &w)?, "{w:?}");
                    assert_eq!(got.connections, by_connection(c, &w)?, "{w:?}");
                    assert_eq!(
                        got.totals.calls == 0,
                        w == Window::days("2001-01-01", "2001-01-31")
                    );
                }
                Ok(())
            })
            .expect("compare");
    }

    #[test]
    fn the_counts_of_all_users_equal_the_counts_of_each() {
        let (_d, store) = store();
        store
            .write(|tx| {
                (1..=5).for_each(|id| add_user(tx, id));
                many_calls(tx);
                // user 1: two chats, three messages, one memory; user 2: an empty chat
                tx.execute_batch(
                    "INSERT INTO chats (id, user_id, title, created_at, updated_at) VALUES (1, 1, 'a', 1, 1), (2, 1, 'b', 1, 1), (3, 2, 'c', 1, 1);
                     INSERT INTO messages (chat_id, role, content, created_at) VALUES (1, 'user', 'q', 1), (1, 'assistant', 'a', 1), (2, 'user', 'q', 1);
                     INSERT INTO memories (user_id, content, created_at, updated_at) VALUES (1, 'note', 1, 1);",
                )
            })
            .expect("rows");
        store
            .read(|c| {
                let all = user_counts_all(c)?;
                for id in 1..=5 {
                    let one = all.get(&id).cloned().unwrap_or_default();
                    assert_eq!(one, user_counts(c, id)?, "user {id}");
                }
                assert_eq!(
                    (all[&1].chats, all[&1].messages, all[&1].memories),
                    (2, 3, 1)
                );
                assert!(!all.contains_key(&5), "a user without any row");
                Ok(())
            })
            .expect("compare");
    }

    #[test]
    fn by_purpose_adds_assess_retries_to_the_assess_row() {
        let (_d, store) = store();
        let w = Window::Since(NOW - 1000);
        let (rows, total) = store
            .write(|tx| {
                add_user(tx, 1);
                add_call(tx, Some(1), "chat", NOW, 1);
                tx.execute("UPDATE usage SET assess = 1, purpose = 'summary'", [])?;
                let u = UsageRow {
                    connection_id: None,
                    connection: None,
                    user_id: Some(1),
                    at: NOW + 2,
                    kind: "chat",
                    provider: "openai",
                    model: "demo-model".into(),
                    tokens_in: Some(10),
                    tokens_out: Some(5),
                    tokens_cached: None,
                    tokens_cache_write: None,
                    latency_ms: 1000,
                    first_byte_ms: None,
                    status: "ok",
                    error_code: None,
                };
                insert_assess_retry(tx, &u)?;
                Ok::<_, rusqlite::Error>((by_purpose(tx, &w)?, totals(tx, &w)?))
            })
            .expect("write");
        let assess = rows
            .iter()
            .find(|(p, _)| *p == "assess")
            .expect("row")
            .1
            .clone();
        assert_eq!(assess.calls, 2);
        assert_eq!(assess.tokens_in, 10);
        assert_eq!(rows.iter().map(|(_, s)| s.calls).sum::<i64>(), total.calls);
    }

    #[test]
    fn recent_starts_bound_is_the_earlier_of_the_hour_edge_and_today() {
        let (_d, store) = store();
        store
            .write(|tx| {
                add_user(tx, 1);
                add_call(tx, Some(1), "chat", NOW - 3599, 5);
                add_call(tx, Some(1), "chat", NOW - 3600, 5);
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        // just after 0:00 (day_start = now - 600): the hour edge is the earlier bound
        let got = store
            .read(|c| recent_starts(c, 1, NOW, NOW - 600))
            .expect("read");
        assert_eq!(got, vec![NOW - 3599]);

        // two hours later in the day: today's 0:00 is the earlier bound
        let day_start = NOW - 600;
        let later = day_start + 7200;
        store
            .write(|tx| {
                add_call(tx, Some(1), "memory", day_start, 2);
                add_call(tx, Some(1), "chat", day_start - 1, 2);
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let got = store
            .read(|c| recent_starts(c, 1, later, day_start))
            .expect("read");
        assert_eq!(got, vec![day_start]);
    }

    #[test]
    fn recent_starts_use_the_start_and_find_rows_dated_one_day_off() {
        let (_d, store) = store();
        let day_start = NOW - 20_000;
        let far_date = crate::util::local_date(NOW - 5 * 86400);
        store
            .write(|tx| {
                add_user(tx, 1);
                // ended after the bound but started before it: not returned
                add_call(tx, Some(1), "chat", day_start - 30, 100);
                // started at the bound, `day` written under another zone (one calendar day early): returned
                add_call_day(
                    tx,
                    Some(1),
                    "chat",
                    day_start,
                    1,
                    Some(&crate::util::local_date(day_start - 86400)),
                );
                // a `day` further back than the slack is outside the index range
                add_call_day(tx, Some(1), "chat", day_start + 10, 1, Some(&far_date));
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let got = store
            .read(|c| recent_starts(c, 1, NOW, day_start))
            .expect("read");
        assert_eq!(got, vec![day_start]);
    }

    #[test]
    fn only_counted_kinds_of_the_user_come_back() {
        let (_d, store) = store();
        store
            .write(|tx| {
                add_user(tx, 1);
                add_user(tx, 2);
                add_call(tx, Some(1), "chat", NOW - 10, 1);
                add_call(tx, Some(1), "memory", NOW - 20, 1);
                add_call(tx, Some(1), "verify", NOW - 30, 1);
                add_call(tx, Some(1), "models", NOW - 40, 1);
                add_call(tx, Some(2), "chat", NOW - 50, 1);
                add_call(tx, None, "chat", NOW - 60, 1);
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let one = store
            .read(|c| recent_starts(c, 1, NOW, NOW - 40_000))
            .expect("read");
        assert_eq!(sorted(one), vec![NOW - 20, NOW - 10]);
        assert_eq!(COUNTED_KINDS, "('chat', 'memory')");
    }

    #[test]
    fn recent_starts_all_matches_recent_starts_per_user() {
        let (_d, store) = store();
        let day_start = NOW - 5000;
        store
            .write(|tx| {
                add_user(tx, 1);
                add_user(tx, 2);
                for (u, start) in [
                    (1, NOW - 3599),
                    (1, NOW - 3600),
                    (1, day_start),
                    (1, day_start - 1),
                    (2, NOW - 100),
                    (2, NOW - 4000),
                    (2, NOW - 3000),
                ] {
                    add_call(tx, Some(u), "chat", start, 3);
                }
                add_call(tx, Some(2), "memory", NOW - 7, 3);
                add_call(tx, Some(1), "verify", NOW - 8, 3);
                add_call(tx, Some(2), "models", NOW - 9, 3);
                add_call(tx, None, "chat", NOW - 10, 3);
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        for (now, ds) in [(NOW, day_start), (NOW - 4400, NOW - 6000), (NOW, NOW - 600)] {
            let all = store.read(|c| recent_starts_all(c, now, ds)).expect("all");
            assert!(all.iter().all(|(u, _)| *u == 1 || *u == 2), "no NULL user");
            for u in [1_i64, 2] {
                let mine: Vec<i64> = all
                    .iter()
                    .filter(|(x, _)| *x == u)
                    .map(|(_, s)| *s)
                    .collect();
                let one = store.read(|c| recent_starts(c, u, now, ds)).expect("one");
                assert_eq!(sorted(mine), sorted(one), "user {u}, now {now}");
            }
        }
    }

    fn plan(store: &Store, sql: &str, args: &[&dyn rusqlite::ToSql]) -> String {
        store
            .read(|c| {
                let mut st = c.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))?;
                let rows: Vec<String> = st
                    .query_map(args, |r| r.get::<_, String>(3))?
                    .collect::<rusqlite::Result<_>>()?;
                Ok(rows.join(" | "))
            })
            .expect("plan")
    }

    #[test]
    fn query_plans_use_the_usage_indexes() {
        let (_d, store) = store();
        let one = plan(
            &store,
            &format!(
                "SELECT at - latency_ms / 1000 FROM usage
                 WHERE user_id = ?1 AND day >= ?2 AND kind IN {COUNTED_KINDS}
                   AND at - latency_ms / 1000 >= ?3"
            ),
            &[&1_i64, &"2026-01-01", &0_i64],
        );
        assert!(
            one.contains("USING INDEX idx_usage_user (user_id=? AND day>?)"),
            "{one}"
        );
        assert!(!one.contains("SCAN usage"), "{one}");
        let all = plan(
            &store,
            &format!(
                "SELECT user_id, at - latency_ms / 1000 FROM usage
                 WHERE day >= ?1 AND kind IN {COUNTED_KINDS} AND +user_id IS NOT NULL
                   AND at - latency_ms / 1000 >= ?2"
            ),
            &[&"2026-01-01", &0_i64],
        );
        assert!(all.contains("USING INDEX idx_usage_day (day>?)"), "{all}");
        assert!(!all.contains("SCAN usage"), "{all}");
    }

    #[test]
    fn since_windows_read_a_day_index_range() {
        let (_d, store) = store();
        // "Last 12 hours" and "Today" are both `Window::Since`: the day bound lets both tables use their day index
        for start in [NOW - 12 * 3600, NOW - NOW % 86400] {
            let (f, vals) = Window::Since(start).filter();
            assert!(f.contains("day >= ?2") && f.contains("at >= ?1"), "{f}");
            let args: Vec<&dyn rusqlite::ToSql> =
                vals.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
            for (table, index) in [
                ("usage", "idx_usage_day"),
                ("gen_calls", "idx_gen_calls_day"),
            ] {
                let p = plan(
                    &store,
                    &format!("SELECT {SUMS} FROM {table} WHERE {f}"),
                    &args,
                );
                assert!(p.contains(&format!("USING INDEX {index} (day>?)")), "{p}");
                assert!(!p.contains(&format!("SCAN {table}")), "{p}");
            }
        }
    }

    #[test]
    fn user_counts_read_the_usage_numbers_in_one_pass() {
        let (_d, store) = store();
        store
            .write(|tx| {
                add_user(tx, 1);
                tx.execute(
                    "INSERT INTO usage (user_id, at, day, kind, provider, latency_ms, status, tokens_in, tokens_out)
                     VALUES (1, 100, '2026-01-01', 'chat', 'openai', 5, 'ok', 10, 20),
                            (1, 300, '2026-01-02', 'chat', 'openai', 5, 'ok', 1, 2)",
                    [],
                )?;
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let n = store.read(|c| user_counts(c, 1)).expect("counts");
        assert_eq!(
            (n.last_used_at, n.tokens_in, n.tokens_out),
            (Some(300), 11, 22)
        );
        let none = store.read(|c| user_counts(c, 99)).expect("counts");
        assert_eq!(
            (none.last_used_at, none.tokens_in, none.tokens_out),
            (None, 0, 0)
        );
    }

    #[test]
    fn user_counts_include_generation_and_import_calls() {
        let (_d, store) = store();
        store
            .write(|tx| {
                add_user(tx, 1);
                add_user(tx, 2);
                tx.execute(
                    "INSERT INTO usage (user_id, at, day, kind, provider, latency_ms, status, tokens_in, tokens_out)
                     VALUES (1, 300, '2026-01-02', 'chat', 'openai', 5, 'ok', 10, 20)",
                    [],
                )?;
                // user 1 chats and generates, user 2 only imports (one call without token figures)
                tx.execute(
                    "INSERT INTO gen_calls (user_id, at, day, purpose, provider, latency_ms, status, tokens_in, tokens_out)
                     VALUES (1, 500, '2026-01-03', 'generate', 'openai', 5, 'ok', 100, 200),
                            (2, 400, '2026-01-03', 'import', 'openai', 5, 'ok', 7, 8),
                            (2, 410, '2026-01-03', 'import', 'openai', 5, 'error', NULL, NULL)",
                    [],
                )?;
                Ok::<_, rusqlite::Error>(())
            })
            .expect("rows");
        let of = |id: i64| {
            let n = store.read(|c| user_counts(c, id)).expect("counts");
            (n.last_used_at, n.tokens_in, n.tokens_out)
        };
        assert_eq!(of(1), (Some(500), 110, 220));
        assert_eq!(of(2), (Some(410), 7, 8));
        assert_eq!(of(99), (None, 0, 0));
        // both branches read their user index
        let p = plan(
            &store,
            "SELECT MAX(at) FROM (SELECT at, tokens_in, tokens_out FROM usage WHERE user_id = ?1
                 UNION ALL SELECT at, tokens_in, tokens_out FROM gen_calls WHERE user_id = ?1)",
            &[&1_i64],
        );
        assert!(p.contains("idx_usage_user (user_id=?"), "{p}");
        assert!(p.contains("idx_gen_calls_user (user_id=?"), "{p}");
    }

    #[test]
    fn since_windows_cut_on_the_call_time_for_every_statistic() {
        let (_d, st) = store();
        let edge = NOW - 12 * 3600;
        st.write(|tx| {
            add_user(tx, 1);
            // exactly at the edge and later: inside; one second before: outside (even on the same day)
            add_call(tx, Some(1), "chat", edge, 0);
            add_call(tx, Some(1), "chat", edge + 5, 0);
            add_call(tx, Some(1), "chat", edge - 1, 0);
            Ok::<_, rusqlite::Error>(())
        })
        .expect("fill");
        let w = Window::Since(edge);
        let (tot, users, models, purposes, conns, hours) = st
            .read(|c| {
                Ok((
                    totals(c, &w)?,
                    by_user(c, &w)?,
                    by_model_connection(c, &w)?,
                    by_purpose(c, &w)?,
                    by_connection(c, &w)?,
                    by_hour(c, &w)?,
                ))
            })
            .expect("read");
        assert_eq!(tot.calls, 2);
        assert_eq!(users[0].2.calls, 2);
        assert_eq!(models[0].sums.calls, 2);
        assert_eq!(purposes.iter().map(|p| p.1.calls).sum::<i64>(), 2);
        assert_eq!(conns[0].sums.calls, 2);
        assert_eq!(hours.iter().map(|h| h.1.calls).sum::<i64>(), 2);
        // a later start leaves only the newer call
        let late = st
            .read(|c| totals(c, &Window::Since(edge + 1)))
            .expect("late");
        assert_eq!(late.calls, 1);
    }

    #[test]
    fn today_window_splits_at_the_start_of_the_day() {
        let (_d, st) = store();
        let start = crate::util::day_bounds(NOW).start;
        st.write(|tx| {
            add_call(tx, Some(1), "chat", start - 1, 0);
            add_call(tx, Some(1), "chat", start, 0);
            add_call(tx, Some(1), "chat", start + 60, 0);
            Ok::<_, rusqlite::Error>(())
        })
        .expect("fill");
        let got = st
            .read(|c| totals(c, &Window::Since(start)))
            .expect("today");
        assert_eq!(got.calls, 2);
    }

    #[test]
    fn hourly_buckets_follow_the_local_hour() {
        let (_d, st) = store();
        let base = NOW - 5 * 3600;
        let times = [
            base,
            base + 1,
            base + 2 * 3600,
            base + 2 * 3600 + 1,
            base + 4 * 3600,
        ];
        st.write(|tx| {
            for t in times {
                add_call(tx, Some(1), "chat", t, 0);
            }
            Ok::<_, rusqlite::Error>(())
        })
        .expect("fill");
        let got = st
            .read(|c| by_hour(c, &Window::Since(base)))
            .expect("hours");
        let mut want: Vec<(String, i64)> = Vec::new();
        for t in times {
            let l = hour_label(t);
            match want.last_mut() {
                Some((k, n)) if *k == l => *n += 1,
                _ => want.push((l, 1)),
            }
        }
        assert_eq!(
            got.iter()
                .map(|(k, s)| (k.clone(), s.calls))
                .collect::<Vec<_>>(),
            want
        );
        assert!(got.len() >= 3);
        assert!(got.iter().all(|(k, _)| k.len() == 5 && k.ends_with(":00")));
    }
}
