//! `Engine`: the "parser + database" as seen by the API layer. Production uses `RealEngine` (calls `parser::` and `Store` directly),
//! tests swap in a fake implementation, so the API layer does not depend on whether those are finished.
//!
//! The methods added in v0.5 (bank targets, banks, records, settings, answers) have default implementations so that fake engines
//! written for v0.4 keep compiling: the import ones fall back to the legacy methods for the legacy target, the attempt one drops
//! the answers, everything else returns `DbError::Unsupported`.
//!
//! v0.6: study records, statistics and settings belong to a user, so those methods take `user`, the id of the signed-in user
//! (the API layer passes it from the session; it is never taken from the request body). Accounts and sessions are not part of
//! this trait: the API layer handles them with the real `Store` directly, so no test engine can stand in for them.
//!
//! v0.6.5: question banks per user and bank owners. The `*_as` methods take the request's [`Viewer`] (built by the API layer
//! from the session, never from the request body) and are the ones the API layer calls. Their defaults serve a viewer who
//! sees and manages everything (an administrator) through the older methods, so fake engines written for v0.6 keep working
//! for administrators; anything narrower returns `DbError::Unsupported` there (never silently "everything").
use crate::database::Store;
use crate::error::{DbError, ImportError};
use crate::models::{
    Attempt, DeletedBank, ImportRecord, ImportTarget, ParsedSheet, ParsedWorkbook, Question,
    SessionTag, Viewer,
};
use crate::parser;
use serde_json::Value;
use std::sync::Arc;

pub trait Engine: Send + Sync + 'static {
    /// Corresponds to the old `check_xlsx(data)` + `parse_workbook(data)`.
    fn check_and_parse(&self, data: &[u8]) -> Result<ParsedWorkbook, ImportError>;
    /// Same as above, but the parser stops on its own when it sees `deadline`. The default implementation ignores the deadline (the fake engine used in tests); the real engine overrides it.
    fn check_and_parse_until(
        &self,
        data: &[u8],
        _deadline: std::time::Instant,
    ) -> Result<ParsedWorkbook, ImportError> {
        self.check_and_parse(data)
    }
    fn count_active(&self) -> Result<i64, DbError>;
    /// v1.3 (A4): the stamp behind the ETag of `GET /api/bank` for `v` (see `Store::library_stamp_as`). `None` = no ETag (fake
    /// engines of older tests).
    fn bank_stamp_as(&self, _v: &Viewer) -> Result<Option<String>, DbError> {
        Ok(None)
    }
    /// v1.3 (A4): the stamp behind the ETag of `GET /api/banks` for `v` (see `Store::banks_stamp_as`). `None` = no ETag.
    fn banks_stamp_as(&self, _v: &Viewer) -> Result<Option<String>, DbError> {
        Ok(None)
    }
    fn bank(&self) -> Result<Value, DbError>;
    fn progress(&self, user: i64) -> Result<Value, DbError>;
    fn import_history(&self, limit: i64) -> Result<Vec<ImportRecord>, DbError>;
    /// Preview against the legacy bank (an upload without `X-Bank-Target`).
    fn plan_import(&self, sheets: &[ParsedSheet], questions: &[Question])
        -> Result<Value, DbError>;
    /// Import into the legacy bank (created if it does not exist).
    fn apply_import(
        &self,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Value, DbError>;
    fn record_attempt(&self, user: i64, attempt: &Attempt) -> Result<Value, DbError>;
    fn reset_progress(&self, user: i64) -> Result<Value, DbError>;

    // ---- v0.5 ----

    /// Preview against `target`. `Ok(None)` = the target bank does not exist.
    fn plan_import_for(
        &self,
        target: ImportTarget,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<Value>, DbError> {
        match target {
            ImportTarget::Legacy => self.plan_import(sheets, questions).map(Some),
            _ => Err(DbError::Unsupported),
        }
    }
    /// Import into `target`. Returns `(result, bank id)`; `Ok(None)` = the target bank no longer exists (nothing written).
    /// The default (legacy target only) reports bank id 0: an engine without banks has no id to give.
    fn apply_import_for(
        &self,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        match target {
            ImportTarget::Legacy => self
                .apply_import(filename, sheets, questions)
                .map(|v| Some((v, 0))),
            _ => Err(DbError::Unsupported),
        }
    }
    fn bank_exists(&self, _id: i64) -> Result<bool, DbError> {
        Err(DbError::Unsupported)
    }
    /// `GET /api/banks`
    fn banks(&self) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    /// `Ok(None)` = no such bank.
    fn delete_bank(&self, _id: i64, _with_records: bool) -> Result<Option<DeletedBank>, DbError> {
        Err(DbError::Unsupported)
    }
    /// `GET /api/records`
    fn records(&self, _user: i64) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    /// `GET /api/record?id=`; `Ok(None)` = no such record.
    fn record(&self, _user: i64, _id: i64) -> Result<Option<Value>, DbError> {
        Err(DbError::Unsupported)
    }
    /// `false` = no such record.
    fn delete_record(&self, _user: i64, _id: i64) -> Result<bool, DbError> {
        Err(DbError::Unsupported)
    }
    /// Every record of the user, or (v3.8) those with an id of at most `up_to`. Returns how many were deleted.
    fn delete_records_up_to(
        &self,
        _user: i64,
        _up_to: Option<i64>,
        _with_stats: bool,
    ) -> Result<usize, DbError> {
        Err(DbError::Unsupported)
    }
    /// `GET /api/settings`
    fn settings(&self, _user: i64) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    /// Every pair is a known key with a valid value (validated by the caller).
    fn update_settings(&self, _user: i64, _changes: &[(String, Value)]) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    fn reset_settings(&self, _user: i64) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    /// `record_attempt` plus the per-question answers (`answers[i]` belongs to `attempt.results[i]`). The default drops the answers.
    fn record_attempt_with_answers(
        &self,
        user: i64,
        attempt: &Attempt,
        _answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        self.record_attempt(user, attempt)
    }

    // ---- v0.6.5 ----

    /// `GET /api/bank` limited to the banks `v` may see.
    fn bank_as(&self, v: &Viewer) -> Result<Value, DbError> {
        if v.scope.is_all() {
            self.bank()
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// The JSON text of [`Engine::bank_as`], the body of `GET /api/bank`.
    fn bank_json_as(&self, v: &Viewer) -> Result<Vec<u8>, DbError> {
        Ok(crate::database::pyjson::to_string(&self.bank_as(v)?)?.into_bytes())
    }
    /// `GET /api/banks` as `v` sees it (visible banks only, with owners and `manageable`).
    fn banks_as(&self, v: &Viewer) -> Result<Value, DbError> {
        if v.admin {
            self.banks()
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// `GET /api/progress` of `v.user`, with the statistics of visible banks only.
    fn progress_as(&self, v: &Viewer) -> Result<Value, DbError> {
        if v.scope.is_all() {
            self.progress(v.user)
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// `GET /api/dashboard` as `v` sees it: the leaderboard and the most practised questions.
    fn dashboard_as(&self, _v: &Viewer) -> Result<Value, DbError> {
        Err(DbError::Unsupported)
    }
    /// `GET /api/record?id=` of `v.user` (questions of banks they cannot see show as deleted).
    fn record_as(&self, v: &Viewer, id: i64) -> Result<Option<Value>, DbError> {
        if v.scope.is_all() {
            self.record(v.user, id)
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// `POST /api/attempt` of `v.user` (questions of banks they cannot see are not counted; `attempt.kind` is stored).
    fn record_attempt_as(
        &self,
        v: &Viewer,
        attempt: &Attempt,
        answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        if v.scope.is_all() {
            self.record_attempt_with_answers(v.user, attempt, answers)
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// [`Engine::record_attempt_as`] that also stores the session key and start time of `tag` in the record (v0.9). The
    /// default ignores the tag.
    fn record_attempt_tagged(
        &self,
        v: &Viewer,
        attempt: &Attempt,
        answers: &[Option<Value>],
        tag: &SessionTag,
    ) -> Result<Value, DbError> {
        let _ = tag;
        self.record_attempt_as(v, attempt, answers)
    }
    /// `GET /api/imports` as `v` sees it (a bank manager: the history of their own banks).
    fn import_history_as(&self, v: &Viewer, limit: i64) -> Result<Vec<ImportRecord>, DbError> {
        if v.admin {
            self.import_history(limit)
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// Before parsing an upload: `Ok(true)` = `v` may import into `target`, `Ok(false)` = the bank does not exist,
    /// `Err(DbError::NotBankOwner)` = they may not update it.
    fn check_import_target(&self, v: &Viewer, target: ImportTarget) -> Result<bool, DbError> {
        if !v.admin {
            return Err(DbError::Unsupported);
        }
        match target {
            ImportTarget::Bank(id) => self.bank_exists(id),
            ImportTarget::Legacy | ImportTarget::New => Ok(true),
        }
    }
    /// The confirmed import, written as `v` (owner of a new bank; the owner check of an update runs inside the write).
    fn apply_import_as(
        &self,
        v: &Viewer,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        if v.admin {
            self.apply_import_for(target, filename, sheets, questions)
        } else {
            Err(DbError::Unsupported)
        }
    }
    /// v3.4: [`Engine::apply_import_as`] that also puts a new bank into `category`. The default keeps wrapping engines working:
    /// without a category it is `apply_import_as`, with one it is unsupported. Only the store engine overrides it.
    fn apply_import_placed(
        &self,
        v: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        match category {
            None => self.apply_import_as(v, target, filename, sheets, questions),
            Some(_) => Err(DbError::Unsupported),
        }
    }
    /// v3.8: [`Engine::apply_import_placed`] that refuses to retire more questions than the preview said (`previewed`; see
    /// `Store::apply_import_previewed`). The default ignores the number.
    #[allow(clippy::too_many_arguments)]
    fn apply_import_previewed(
        &self,
        v: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
        previewed: Option<i64>,
    ) -> Result<Option<(Value, i64)>, DbError> {
        let _ = previewed;
        self.apply_import_placed(v, target, category, filename, sheets, questions)
    }
    /// `POST /api/banks/delete` as `v` (a bank manager: only their own banks, and only their own records go with it).
    /// `POST /api/banks/sheets/delete` as `v` (C-B1).
    fn delete_sheets_as(
        &self,
        _v: &Viewer,
        _id: i64,
        _sheets: &[String],
        _with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        Err(DbError::Unsupported)
    }
    fn delete_bank_as(
        &self,
        v: &Viewer,
        id: i64,
        with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        if v.admin {
            self.delete_bank(id, with_records)
        } else {
            Err(DbError::Unsupported)
        }
    }
}

/// Production implementation: just forwards.
pub struct RealEngine {
    pub store: Arc<Store>,
}

impl RealEngine {
    pub fn new(store: Arc<Store>) -> Self {
        Self { store }
    }
}

impl Engine for RealEngine {
    fn check_and_parse(&self, data: &[u8]) -> Result<ParsedWorkbook, ImportError> {
        parser::check_xlsx(data)?;
        parser::parse_workbook(data)
    }
    fn check_and_parse_until(
        &self,
        data: &[u8],
        deadline: std::time::Instant,
    ) -> Result<ParsedWorkbook, ImportError> {
        parser::check_xlsx(data)?;
        parser::parse_workbook_until(data, Some(deadline))
    }
    fn count_active(&self) -> Result<i64, DbError> {
        self.store.count_active()
    }
    fn bank_stamp_as(&self, v: &Viewer) -> Result<Option<String>, DbError> {
        self.store.library_stamp_as(v).map(Some)
    }
    fn banks_stamp_as(&self, v: &Viewer) -> Result<Option<String>, DbError> {
        self.store.banks_stamp_as(v).map(Some)
    }
    fn bank(&self) -> Result<Value, DbError> {
        self.store.bank()
    }
    fn progress(&self, user: i64) -> Result<Value, DbError> {
        self.store.progress(user)
    }
    fn import_history(&self, limit: i64) -> Result<Vec<ImportRecord>, DbError> {
        self.store.import_history(limit)
    }
    fn plan_import(
        &self,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Value, DbError> {
        self.store.plan_import(sheets, questions)
    }
    fn apply_import(
        &self,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Value, DbError> {
        self.store.apply_import(filename, sheets, questions)
    }
    fn record_attempt(&self, user: i64, attempt: &Attempt) -> Result<Value, DbError> {
        self.store.record_attempt(user, attempt)
    }
    fn reset_progress(&self, user: i64) -> Result<Value, DbError> {
        self.store.reset_progress(user)
    }
    fn plan_import_for(
        &self,
        target: ImportTarget,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<Value>, DbError> {
        self.store.plan_import_for(target, sheets, questions)
    }
    fn apply_import_for(
        &self,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.store
            .apply_import_for(target, filename, sheets, questions)
    }
    fn bank_exists(&self, id: i64) -> Result<bool, DbError> {
        self.store.bank_exists(id)
    }
    fn banks(&self) -> Result<Value, DbError> {
        self.store.banks()
    }
    fn delete_bank(&self, id: i64, with_records: bool) -> Result<Option<DeletedBank>, DbError> {
        self.store.delete_bank(id, with_records)
    }
    fn records(&self, user: i64) -> Result<Value, DbError> {
        self.store.records(user)
    }
    fn record(&self, user: i64, id: i64) -> Result<Option<Value>, DbError> {
        self.store.record(user, id)
    }
    fn delete_record(&self, user: i64, id: i64) -> Result<bool, DbError> {
        self.store.delete_record(user, id)
    }
    fn delete_records_up_to(
        &self,
        user: i64,
        up_to: Option<i64>,
        with_stats: bool,
    ) -> Result<usize, DbError> {
        self.store.delete_records_up_to(user, up_to, with_stats)
    }
    fn settings(&self, user: i64) -> Result<Value, DbError> {
        self.store.settings(user)
    }
    fn update_settings(&self, user: i64, changes: &[(String, Value)]) -> Result<Value, DbError> {
        self.store.update_settings(user, changes)
    }
    fn reset_settings(&self, user: i64) -> Result<Value, DbError> {
        self.store.reset_settings(user)
    }
    fn record_attempt_with_answers(
        &self,
        user: i64,
        attempt: &Attempt,
        answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        self.store
            .record_attempt_with_answers(user, attempt, answers)
    }
    fn bank_as(&self, v: &Viewer) -> Result<Value, DbError> {
        self.store.bank_as(&v.scope)
    }
    fn bank_json_as(&self, v: &Viewer) -> Result<Vec<u8>, DbError> {
        self.store.bank_json_as(&v.scope)
    }
    fn banks_as(&self, v: &Viewer) -> Result<Value, DbError> {
        self.store.banks_as(v)
    }
    fn progress_as(&self, v: &Viewer) -> Result<Value, DbError> {
        self.store.progress_as(v.user, &v.scope)
    }
    fn dashboard_as(&self, v: &Viewer) -> Result<Value, DbError> {
        self.store.dashboard_as(v)
    }
    fn record_as(&self, v: &Viewer, id: i64) -> Result<Option<Value>, DbError> {
        self.store.record_as(v.user, &v.scope, id)
    }
    fn record_attempt_as(
        &self,
        v: &Viewer,
        attempt: &Attempt,
        answers: &[Option<Value>],
    ) -> Result<Value, DbError> {
        self.store
            .record_attempt_as(v.user, &v.scope, attempt, answers)
    }
    fn record_attempt_tagged(
        &self,
        v: &Viewer,
        attempt: &Attempt,
        answers: &[Option<Value>],
        tag: &SessionTag,
    ) -> Result<Value, DbError> {
        self.store
            .record_attempt_tagged(v.user, &v.scope, attempt, answers, tag)
    }
    fn import_history_as(&self, v: &Viewer, limit: i64) -> Result<Vec<ImportRecord>, DbError> {
        self.store.import_history_as(v, limit)
    }
    fn check_import_target(&self, v: &Viewer, target: ImportTarget) -> Result<bool, DbError> {
        self.store.check_import_target(v, target)
    }
    fn apply_import_as(
        &self,
        v: &Viewer,
        target: ImportTarget,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.store
            .apply_import_as(v, target, filename, sheets, questions)
    }
    fn apply_import_placed(
        &self,
        v: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.store
            .apply_import_placed(v, target, category, filename, sheets, questions)
    }
    fn apply_import_previewed(
        &self,
        v: &Viewer,
        target: ImportTarget,
        category: Option<i64>,
        filename: &str,
        sheets: &[ParsedSheet],
        questions: &[Question],
        previewed: Option<i64>,
    ) -> Result<Option<(Value, i64)>, DbError> {
        self.store
            .apply_import_previewed(v, target, category, filename, sheets, questions, previewed)
    }
    fn delete_bank_as(
        &self,
        v: &Viewer,
        id: i64,
        with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        self.store.delete_bank_as(v, id, with_records)
    }
    fn delete_sheets_as(
        &self,
        v: &Viewer,
        id: i64,
        sheets: &[String],
        with_records: bool,
    ) -> Result<Option<DeletedBank>, DbError> {
        self.store.delete_sheets_as(v, id, sheets, with_records)
    }
}
