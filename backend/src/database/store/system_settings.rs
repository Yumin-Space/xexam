//! `system_settings` (schema v8): a small key / value table for switches that belong to the whole installation, not to one
//! user. A missing row means the default.
//!
//! Keys: `activity.retention_days` (default 90, 7..=3650), `activity.user_visits` (`0` / `1`, default `0`) and
//! `users.signin_info` (`0` / `1`, default `0`: whether the stored sign-in IP and approximate location are SHOWN and
//! whether new ones are RECORDED: while it is `0` nothing new is recorded and the stored ones are hidden), and (v3.1)
//! `push.enabled` (default on) and `push.required` (default off).
use super::{run_tx, Store};
use crate::error::DbError;
use rusqlite::{params, Connection, OptionalExtension};

/// Days the activity log keeps its rows.
pub const ACTIVITY_RETENTION_DAYS: &str = "activity.retention_days";
/// `1` = visits of plain users are logged too (administrators' visits always are).
pub const ACTIVITY_USER_VISITS: &str = "activity.user_visits";
/// `1` = the eye is open: the recorded IP and approximate location are shown and new ones are recorded; `0` = hidden and
/// nothing new is recorded.
pub const SIGNIN_INFO: &str = "users.signin_info";
/// Where the place of a sign-in address comes from (v1.4): `cloudflare` (default; the request headers set by Nginx) or `api`
/// (the external lookup run by ai-service). A missing row or any other value means `cloudflare`.
pub const GEO_SOURCE: &str = "geo.source";
/// v3.1: `1` (the default for a missing row) = web push is available; `0` = nothing is queued and no push UI is shown.
pub const PUSH_ENABLED: &str = "push.enabled";
/// v3.1: `1` = every plain user's account notification setting counts as on (default `0`; only meaningful while
/// [`PUSH_ENABLED`] is on, turning that off stores `0` here).
pub const PUSH_REQUIRED: &str = "push.required";

/// v3.2: the notification kinds an administrator can switch and window, in the order the API lists them. `test` is never
/// stored (always on, always all day). Keys: `push.kind.<kind>.enabled` (`0` / `1`) and `push.kind.<kind>.window` (`H-H`, e.g. `8-24`).
pub const PUSH_KINDS: [&str; 4] = ["remind", "bank", "grant", "version"];

/// One notification kind's switch and sending window in whole local hours: `from` 0..=23, `to` 1..=24, never equal; `from < to`
/// is `[from, to)`, `from > to` wraps past midnight, 0-24 is the whole day.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KindSetting {
    pub enabled: bool,
    pub from: i64,
    pub to: i64,
}

impl KindSetting {
    /// The setting of a kind that is not stored: always on, always all day (the test notification).
    pub const ALWAYS: KindSetting = KindSetting {
        enabled: true,
        from: 0,
        to: 24,
    };

    /// The default of `kind`: on; reminders 08-24, everything else the whole day.
    pub fn default_of(kind: &str) -> KindSetting {
        match kind {
            "remind" => KindSetting {
                enabled: true,
                from: 8,
                to: 24,
            },
            _ => KindSetting::ALWAYS,
        }
    }

    /// Whether `from` / `to` are a valid window.
    pub fn valid_window(from: i64, to: i64) -> bool {
        (0..=23).contains(&from) && (1..=24).contains(&to) && from != to
    }
}

/// A change of one kind (`None` = leave); the window is changed as a pair with whichever half is missing kept.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct KindChange {
    pub enabled: Option<bool>,
    pub from: Option<i64>,
    pub to: Option<i64>,
}

fn kind_key(kind: &str, what: &str) -> String {
    format!("push.kind.{kind}.{what}")
}

/// The stored setting of `kind` (the default for a missing or unreadable row; `test` is always [`KindSetting::ALWAYS`]).
pub(super) fn kind_setting(c: &Connection, kind: &str) -> Result<KindSetting, DbError> {
    if !PUSH_KINDS.contains(&kind) {
        return Ok(KindSetting::ALWAYS);
    }
    let d = KindSetting::default_of(kind);
    let enabled = match get(c, &kind_key(kind, "enabled"))?.as_deref() {
        Some("0") => false,
        Some("1") => true,
        _ => d.enabled,
    };
    let (from, to) = get(c, &kind_key(kind, "window"))?
        .and_then(|w| {
            let (a, b) = w.split_once('-')?;
            let (a, b) = (a.parse::<i64>().ok()?, b.parse::<i64>().ok()?);
            KindSetting::valid_window(a, b).then_some((a, b))
        })
        .unwrap_or((d.from, d.to));
    Ok(KindSetting { enabled, from, to })
}

/// The rows `changes` would write (`None` = an unknown kind or a window that is not valid once merged with the stored half).
fn plan_kinds(
    c: &Connection,
    changes: &[(String, KindChange)],
) -> Result<Option<Vec<(String, String)>>, DbError> {
    let mut writes = Vec::new();
    for (kind, ch) in changes {
        if !PUSH_KINDS.contains(&kind.as_str()) {
            return Ok(None);
        }
        let cur = kind_setting(c, kind)?;
        if let Some(e) = ch.enabled {
            writes.push((
                kind_key(kind, "enabled"),
                (if e { "1" } else { "0" }).to_string(),
            ));
        }
        if ch.from.is_some() || ch.to.is_some() {
            let (f, t) = (ch.from.unwrap_or(cur.from), ch.to.unwrap_or(cur.to));
            if !KindSetting::valid_window(f, t) {
                return Ok(None);
            }
            writes.push((kind_key(kind, "window"), format!("{f}-{t}")));
        }
    }
    Ok(Some(writes))
}

pub const DEFAULT_RETENTION_DAYS: i64 = 90;
pub const MIN_RETENTION_DAYS: i64 = 7;
pub const MAX_RETENTION_DAYS: i64 = 3650;

/// How a change of the two push switches ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushSettingsChange {
    /// Stored; the new `(enabled, required)`.
    Done(bool, bool),
    /// `required` was asked on while the notification feature is (or becomes) off; nothing written.
    RequiresFeature,
}

/// A switch that is on unless the row says `0`.
pub(super) fn flag_default_on(c: &Connection, key: &str) -> Result<bool, DbError> {
    Ok(get(c, key)?.as_deref() != Some("0"))
}

/// `(enabled, required)` as they apply: `required` is false while the feature is off.
pub(super) fn push_switches(c: &Connection) -> Result<(bool, bool), DbError> {
    let enabled = flag_default_on(c, PUSH_ENABLED)?;
    let required = enabled && flag(c, PUSH_REQUIRED)?;
    Ok((enabled, required))
}

/// SQL condition (for the `users` table under `alias`) that is true when the user's notification setting is forced on: a plain
/// user while both push switches are on.
pub(super) fn push_forced_sql(alias: &str) -> String {
    format!(
        "({alias}.role = 'user' \
         AND COALESCE((SELECT value FROM system_settings WHERE key = 'push.enabled'), '1') <> '0' \
         AND COALESCE((SELECT value FROM system_settings WHERE key = 'push.required'), '0') = '1')"
    )
}

pub(super) fn get(c: &Connection, key: &str) -> Result<Option<String>, DbError> {
    Ok(c.query_row(
        "SELECT value FROM system_settings WHERE key=?1",
        params![key],
        |r| r.get(0),
    )
    .optional()?)
}

/// A `0` / `1` switch (anything but `1`, and a missing row, is off).
pub(super) fn flag(c: &Connection, key: &str) -> Result<bool, DbError> {
    Ok(get(c, key)?.as_deref() == Some("1"))
}

fn put(c: &Connection, key: &str, value: &str, at: &str, by: Option<i64>) -> Result<(), DbError> {
    c.execute(
        "INSERT INTO system_settings(key, value, updated_at, updated_by) VALUES(?1,?2,?3,?4) \
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by",
        params![key, value, at, by],
    )?;
    Ok(())
}

fn retention_days(c: &Connection) -> Result<i64, DbError> {
    Ok(get(c, ACTIVITY_RETENTION_DAYS)?
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(DEFAULT_RETENTION_DAYS)
        .clamp(MIN_RETENTION_DAYS, MAX_RETENTION_DAYS))
}

/// See [`Store::activity_settings`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ActivitySettings {
    pub retention_days: i64,
    pub user_visits: bool,
    pub signin_info: bool,
}

impl Store {
    /// The stored value of `key`, `None` = the default applies.
    pub fn system_setting(&self, key: &str) -> Result<Option<String>, DbError> {
        let g = self.lock();
        get(&g, key)
    }

    /// Stores `value` under `key` (`by` = the administrator who changed it).
    pub fn set_system_setting(
        &self,
        key: &str,
        value: &str,
        by: Option<i64>,
    ) -> Result<(), DbError> {
        let at = self.clock.now();
        let g = self.lock();
        run_tx(&g, |c| put(c, key, value, &at, by))
    }

    /// Days the activity log is kept: the stored value clamped to 7..=3650, default 90.
    pub fn activity_retention_days(&self) -> Result<i64, DbError> {
        retention_days(&self.lock())
    }

    /// The three switches the activity log page shows, in one short read that does not wait for a running import.
    pub fn activity_settings(&self) -> Result<ActivitySettings, DbError> {
        self.read_small(|c| {
            Ok(ActivitySettings {
                retention_days: retention_days(c)?,
                user_visits: flag(c, ACTIVITY_USER_VISITS)?,
                signin_info: flag(c, SIGNIN_INFO)?,
            })
        })
    }

    /// Whether visits of plain users are logged.
    pub fn activity_user_visits(&self) -> Result<bool, DbError> {
        let g = self.lock();
        flag(&g, ACTIVITY_USER_VISITS)
    }

    /// The stored place source: `true` = `api`, `false` = `cloudflare` (the default for a missing row or any other value).
    pub fn geo_source_is_api(&self) -> Result<bool, DbError> {
        let g = self.lock();
        Ok(get(&g, GEO_SOURCE)?.as_deref() == Some("api"))
    }

    /// Stores the place source (`by` = the administrator, `None` = ai-service over the link).
    pub fn set_geo_source(&self, api: bool, by: Option<i64>) -> Result<(), DbError> {
        let at = self.clock.now();
        let g = self.lock();
        run_tx(&g, |c| {
            put(
                c,
                GEO_SOURCE,
                if api { "api" } else { "cloudflare" },
                &at,
                by,
            )
        })
    }

    /// `(enabled, required)` of the push switches; `required` is false while `enabled` is false.
    pub fn push_settings(&self) -> Result<(bool, bool), DbError> {
        let g = self.lock();
        push_switches(&g)
    }

    /// Changes the push switches (`None` = leave). `required` can only be on while the feature is on; turning the feature off
    /// stores `required` off too; turning it on leaves `required` as it is (off).
    pub fn set_push_settings(
        &self,
        enabled: Option<bool>,
        required: Option<bool>,
        by: Option<i64>,
    ) -> Result<PushSettingsChange, DbError> {
        let at = self.clock.now();
        let g = self.lock();
        run_tx(&g, |c| {
            let (cur_enabled, cur_required) = push_switches(c)?;
            let new_enabled = enabled.unwrap_or(cur_enabled);
            let mut new_required = required.unwrap_or(cur_required);
            if required == Some(true) && !new_enabled {
                return Ok(PushSettingsChange::RequiresFeature);
            }
            if !new_enabled {
                new_required = false;
            }
            put(
                c,
                PUSH_ENABLED,
                if new_enabled { "1" } else { "0" },
                &at,
                by,
            )?;
            put(
                c,
                PUSH_REQUIRED,
                if new_required { "1" } else { "0" },
                &at,
                by,
            )?;
            Ok(PushSettingsChange::Done(new_enabled, new_required))
        })
    }

    /// The settings of every switchable kind, in [`PUSH_KINDS`] order.
    pub fn push_kinds(&self) -> Result<Vec<(&'static str, KindSetting)>, DbError> {
        let g = self.lock();
        PUSH_KINDS
            .iter()
            .map(|k| Ok((*k, kind_setting(&g, k)?)))
            .collect()
    }

    /// Whether `changes` are all valid (known kinds; windows valid after merging with the stored half); writes nothing.
    pub fn push_kinds_valid(&self, changes: &[(String, KindChange)]) -> Result<bool, DbError> {
        let g = self.lock();
        Ok(plan_kinds(&g, changes)?.is_some())
    }

    /// Applies changes to kinds (all or nothing). `None` when they are not valid (see [`Store::push_kinds_valid`]), with
    /// nothing written; otherwise the new full list.
    pub fn set_push_kinds(
        &self,
        changes: &[(String, KindChange)],
        by: Option<i64>,
    ) -> Result<Option<Vec<(&'static str, KindSetting)>>, DbError> {
        let at = self.clock.now();
        let g = self.lock();
        let ok = run_tx(&g, |c| {
            let Some(writes) = plan_kinds(c, changes)? else {
                return Ok(false);
            };
            for (key, value) in writes {
                put(c, &key, &value, &at, by)?;
            }
            Ok(true)
        })?;
        if !ok {
            return Ok(None);
        }
        PUSH_KINDS
            .iter()
            .map(|k| Ok((*k, kind_setting(&g, k)?)))
            .collect::<Result<Vec<_>, DbError>>()
            .map(Some)
    }

    /// Whether the recorded sign-in IP and location are shown.
    pub fn signin_info_enabled(&self) -> Result<bool, DbError> {
        let g = self.lock();
        flag(&g, SIGNIN_INFO)
    }

    /// Turns the sign-in info switch on or off. Nothing stored is changed: while off, nothing new is recorded and the stored values
    /// are hidden; turning it on shows them again and recording resumes. Clearing is a separate action ([`Store::clear_signin_info`]).
    pub fn set_signin_info(&self, enabled: bool, by: Option<i64>) -> Result<(), DbError> {
        let at = self.clock.now();
        let g = self.lock();
        run_tx(&g, |c| {
            put(c, SIGNIN_INFO, if enabled { "1" } else { "0" }, &at, by)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::FixedClock;
    use std::sync::Arc;

    fn open() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().expect("tempdir");
        let s = Store::open_with_clock(
            &dir.path().join("x.db"),
            Arc::new(FixedClock("2026-01-02 03:04".to_string())),
        )
        .expect("open");
        (dir, s)
    }

    #[test]
    fn defaults_set_and_clamp() {
        let (_d, s) = open();
        assert_eq!(s.system_setting("nope").expect("get"), None);
        assert_eq!(s.activity_retention_days().expect("days"), 90);
        assert!(!s.activity_user_visits().expect("v"));
        assert!(!s.signin_info_enabled().expect("i"));
        assert!(!s.geo_source_is_api().expect("g"));
        assert_eq!(s.push_settings().expect("p"), (true, false));
        s.set_geo_source(true, None).expect("set");
        assert!(s.geo_source_is_api().expect("g"));
        s.set_system_setting(GEO_SOURCE, "junk", None).expect("set");
        assert!(!s.geo_source_is_api().expect("g"));
        s.set_system_setting(ACTIVITY_RETENTION_DAYS, "2", Some(1))
            .expect("set");
        assert_eq!(s.activity_retention_days().expect("days"), 7);
        s.set_system_setting(ACTIVITY_RETENTION_DAYS, "99999", None)
            .expect("set");
        assert_eq!(s.activity_retention_days().expect("days"), 3650);
        s.set_system_setting(ACTIVITY_RETENTION_DAYS, "junk", None)
            .expect("set");
        assert_eq!(s.activity_retention_days().expect("days"), 90);
        s.set_system_setting(ACTIVITY_USER_VISITS, "1", None)
            .expect("set");
        assert!(s.activity_user_visits().expect("v"));
        assert_eq!(
            s.system_setting(ACTIVITY_USER_VISITS).expect("get"),
            Some("1".to_string())
        );
    }
}
