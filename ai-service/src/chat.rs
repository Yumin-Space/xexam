//! Running model calls: the instance-wide gate, the per-user registry, and the generation task (spec 4.7, 5.6, 14.1).
//!
//! A generation runs in its own task, independent of the HTTP response: a closed browser does not stop it (the page
//! re-attaches by polling). It ends on the upstream's end, Stop, server shutdown, the 2-s access re-check, a global
//! switch-off, a suspension of the user's AI+ function or a deletion; the text so far is always kept. Exactly one usage
//! row is written per generation, in the same final transaction as the answer; the slots are released after that
//! transaction. Reasoning of the model is kept only for AI Chat (frames `reasoning` / `reasoningDone`, columns `messages.reasoning*`); study answers only get the `thinking` frame.
use crate::app::AppState;
use crate::codes::text_of;
use crate::identity::Identity;
use crate::limits::{broken_off_tokens, TokenCount};
use crate::link::{LinkError, SessionUser};
use crate::provider::{self, ms, Up, UpCode, UpError};
use crate::store::{data, stats};
use crate::study::guard::{HintGuard, Verdict};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::{watch, OwnedSemaphorePermit, Semaphore};

// —— instance-wide gate ——————————————————————————————————————————————————————————————————————————————————————————————

#[derive(Default)]
struct GateState {
    size: usize,
    /// Permits to forget as running calls finish (after the size was lowered below the number in use)
    debt: usize,
}

/// At most `globalRunning` upstream calls at once; resizable at runtime without cancelling running calls.
pub struct Gate {
    sem: Arc<Semaphore>,
    state: Mutex<GateState>,
}

/// One upstream call's place in the gate.
pub struct GatePermit {
    permit: Option<OwnedSemaphorePermit>,
    gate: Arc<Gate>,
}

impl Drop for GatePermit {
    fn drop(&mut self) {
        let mut st = self.gate.lock();
        if let Some(p) = self.permit.take() {
            if st.debt > 0 {
                st.debt -= 1;
                p.forget();
            } else {
                drop(p);
            }
        }
    }
}

impl Gate {
    pub fn new(size: usize) -> Arc<Gate> {
        Arc::new(Gate {
            sem: Arc::new(Semaphore::new(size)),
            state: Mutex::new(GateState { size, debt: 0 }),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, GateState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A place, or `None` when every place is taken (503 `ai.serverBusy`).
    pub fn try_acquire(self: &Arc<Self>) -> Option<GatePermit> {
        let _st = self.lock();
        let p = self.sem.clone().try_acquire_owned().ok()?;
        Some(GatePermit {
            permit: Some(p),
            gate: self.clone(),
        })
    }

    /// Waits for a place (FIFO: the semaphore queues its waiters in order). Used by the generation job places.
    pub async fn acquire(self: &Arc<Self>) -> GatePermit {
        // The semaphore is never closed, so this only fails if the gate is dropped, which cannot happen while `self`
        // is alive
        let permit = self.sem.clone().acquire_owned().await.ok();
        GatePermit {
            permit,
            gate: self.clone(),
        }
    }

    /// A place only when MORE than `keep` places are free right now (taken under the state lock, so two callers cannot
    /// both take the last spare place). A generation call uses `keep = 1` so one place always stays free for an
    /// interactive call.
    pub fn try_acquire_spare(self: &Arc<Self>, keep: usize) -> Option<GatePermit> {
        let _st = self.lock();
        if self.sem.available_permits() <= keep {
            return None;
        }
        let p = self.sem.clone().try_acquire_owned().ok()?;
        Some(GatePermit {
            permit: Some(p),
            gate: self.clone(),
        })
    }

    /// Changes the number of places. Raising adds places at once; lowering removes free places at once and the rest
    /// as running calls finish.
    pub fn resize(&self, size: usize) {
        let mut st = self.lock();
        if size > st.size {
            let mut add = size - st.size;
            let paid = add.min(st.debt);
            st.debt -= paid;
            add -= paid;
            if add > 0 {
                self.sem.add_permits(add);
            }
        } else if size < st.size {
            let remove = st.size - size;
            let forgotten = self.sem.forget_permits(remove);
            st.debt += remove - forgotten;
        }
        st.size = size;
    }

    /// Free places right now.
    pub fn available(&self) -> usize {
        self.sem.available_permits()
    }

    pub fn size(&self) -> usize {
        self.lock().size
    }
}

// —— per-user registry ———————————————————————————————————————————————————————————————————————————————————————————————

/// Why a running call is being stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopReason {
    /// The user pressed Stop
    Stop,
    /// The server is shutting down
    Shutdown,
    /// The access re-check said no (AI+ off, user disabled, signed out, password change)
    NotAllowed,
    /// The access re-check failed three times in a row
    BackendDown,
    /// AI was switched off globally
    Disabled,
    /// The chat was deleted (by the user or an administrator)
    ChatDeleted,
    /// The user's AI data is being removed (deleted user, reused id)
    UserRemoved,
    /// An administrator suspended the user's AI+ function (AI settings)
    Suspended,
    /// An administrator switched the feature off for everyone (administrators' calls included)
    FeatureOff,
}

impl StopReason {
    /// The stored error code, or `None` for a plain stop (status `stopped`).
    pub fn code(self) -> Option<&'static str> {
        match self {
            StopReason::Stop => None,
            StopReason::Shutdown => Some("ai.interrupted"),
            StopReason::NotAllowed | StopReason::UserRemoved => Some("ai.notAllowed"),
            StopReason::BackendDown => Some("ai.backendDown"),
            StopReason::Disabled => Some("ai.disabled"),
            StopReason::ChatDeleted => Some("ai.notFound"),
            StopReason::Suspended => Some("ai.suspended"),
            StopReason::FeatureOff => Some("ai.featureOff"),
        }
    }
}

/// What a slot is used for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Chat,
    Suggest,
}

struct Entry {
    user: i64,
    kind: Kind,
    chat: Option<i64>,
    message: i64,
    /// The feature bit of the call (0 until named): a global feature switch-off stops the matching calls of everyone
    feature_bit: i64,
    seq: u64,
    /// When the call was reserved (unix seconds): its start for the per-user call caps
    started: i64,
    /// An AI Chat call in free mode: outside the per-user call caps
    uncapped: bool,
    cancel: watch::Sender<Option<StopReason>>,
    done: watch::Receiver<bool>,
}

#[derive(Default)]
struct RegInner {
    next: u64,
    entries: HashMap<u64, Entry>,
}

/// Running model calls per user (chat answers and memory suggestions).
#[derive(Default)]
pub struct Registry {
    inner: Mutex<RegInner>,
}

/// A reserved place of a user. Dropping it removes the entry and signals the end to anyone waiting for it.
pub struct Slot {
    reg: Arc<Registry>,
    id: u64,
    pub cancel: watch::Receiver<Option<StopReason>>,
    /// The call is outside the per-user call caps (AI Chat in free mode), while it runs and in its usage row
    uncapped: bool,
    done: watch::Sender<bool>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.reg.lock().entries.remove(&self.id);
        let _ = self.done.send(true);
    }
}

impl Slot {
    /// Names the chat and the answer once they exist.
    pub fn set_target(&self, chat: i64, message: i64) {
        if let Some(e) = self.reg.lock().entries.get_mut(&self.id) {
            e.chat = Some(chat);
            e.message = message;
        }
    }

    /// Names the feature of the call.
    pub fn set_feature(&self, feature_bit: i64) {
        if let Some(e) = self.reg.lock().entries.get_mut(&self.id) {
            e.feature_bit = feature_bit;
        }
    }

    /// The stop reason, if one was given.
    pub fn stopped(&self) -> Option<StopReason> {
        *self.cancel.borrow()
    }
}

impl Registry {
    fn lock(&self) -> std::sync::MutexGuard<'_, RegInner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Reserves a place for `user` (at most `per_user` of a kind at once; never two in the same chat). `None` → 409
    /// `ai.busy`. A memory suggestion starts by itself after an answer, so it never takes the place of the next question.
    pub fn reserve(
        self: &Arc<Self>,
        user: i64,
        kind: Kind,
        chat: Option<i64>,
        per_user: usize,
    ) -> Option<Slot> {
        self.reserve_as(user, kind, chat, per_user, false)
    }

    /// `reserve` that says whether the call is outside the per-user call caps (it still takes the user's place).
    pub fn reserve_as(
        self: &Arc<Self>,
        user: i64,
        kind: Kind,
        chat: Option<i64>,
        per_user: usize,
        uncapped: bool,
    ) -> Option<Slot> {
        let mut inner = self.lock();
        let mine = inner
            .entries
            .values()
            .filter(|e| e.user == user && e.kind == kind)
            .count();
        let same_chat = chat.is_some()
            && inner
                .entries
                .values()
                .any(|e| e.user == user && e.chat == chat);
        if mine >= per_user.max(1) || same_chat {
            return None;
        }
        inner.next += 1;
        let id = inner.next;
        let (cancel_tx, cancel_rx) = watch::channel(None);
        let (done_tx, done_rx) = watch::channel(false);
        inner.entries.insert(
            id,
            Entry {
                user,
                kind,
                chat,
                message: 0,
                feature_bit: 0,
                seq: id,
                started: crate::util::unix_now(),
                uncapped,
                cancel: cancel_tx,
                done: done_rx,
            },
        );
        Some(Slot {
            reg: self.clone(),
            id,
            cancel: cancel_rx,
            uncapped,
            done: done_tx,
        })
    }

    /// Start times (unix s) of the user's running calls, for the per-user call caps. With `before`, only the entries
    /// reserved before that place (a total order on reservations: the call being admitted never counts itself and the
    /// earlier of two simultaneous asks passes); with `None`, every running entry of the user. Uncapped calls (AI Chat
    /// in free mode) are left out.
    pub fn starts_of(&self, user: i64, before: Option<&Slot>) -> Vec<i64> {
        self.lock()
            .entries
            .values()
            .filter(|e| e.user == user && !e.uncapped && before.is_none_or(|s| e.seq < s.id))
            .map(|e| e.started)
            .collect()
    }

    /// Names the chat of a reserved place before anything is written (the study asks bind it inside their write
    /// transaction): under the registry lock, `false` when another entry of the same user already has that chat, else
    /// the place's entry gets the chat and `true` is returned. A first ask of a session and a second one of the same
    /// session therefore never run in one chat.
    pub fn bind(&self, slot: &Slot, chat: i64) -> bool {
        let mut inner = self.lock();
        let Some(user) = inner.entries.get(&slot.id).map(|e| e.user) else {
            return false;
        };
        if inner
            .entries
            .iter()
            .any(|(id, e)| *id != slot.id && e.user == user && e.chat == Some(chat))
        {
            return false;
        }
        if let Some(e) = inner.entries.get_mut(&slot.id) {
            e.chat = Some(chat);
        }
        true
    }

    /// The user's running answer in `chat` (when given and it has one), else the user's most recent running chat
    /// answer: (chat id, message id).
    pub fn running_in(&self, user: i64, chat: Option<i64>) -> Option<(i64, i64)> {
        if let Some(c) = chat {
            let found = self
                .lock()
                .entries
                .values()
                .find(|e| e.user == user && e.chat == Some(c) && e.message > 0)
                .map(|e| (c, e.message));
            if found.is_some() {
                return found;
            }
        }
        self.running_of(user)
    }

    /// The user's most recent running chat answer: (chat id, message id).
    pub fn running_of(&self, user: i64) -> Option<(i64, i64)> {
        self.lock()
            .entries
            .values()
            .filter(|e| e.user == user && e.kind == Kind::Chat && e.message > 0)
            .max_by_key(|e| e.seq)
            .and_then(|e| e.chat.map(|c| (c, e.message)))
    }

    /// Chats with a running answer.
    pub fn running_chats(&self) -> Vec<i64> {
        self.lock()
            .entries
            .values()
            .filter_map(|e| e.chat)
            .collect()
    }

    pub fn chat_running(&self, chat: i64) -> bool {
        self.lock().entries.values().any(|e| e.chat == Some(chat))
    }

    /// Number of running chat answers.
    pub fn chat_count(&self) -> usize {
        self.lock()
            .entries
            .values()
            .filter(|e| e.kind == Kind::Chat)
            .count()
    }

    /// Asks every matching call to stop; returns how many were asked and the signals of their ends.
    pub fn cancel_where(
        &self,
        reason: StopReason,
        pred: impl Fn(i64, Kind, Option<i64>) -> bool,
    ) -> Vec<watch::Receiver<bool>> {
        let inner = self.lock();
        let mut waits = Vec::new();
        for e in inner.entries.values() {
            if pred(e.user, e.kind, e.chat) {
                e.cancel.send_if_modified(|v| {
                    if v.is_none() {
                        *v = Some(reason);
                        true
                    } else {
                        false
                    }
                });
                waits.push(e.done.clone());
            }
        }
        waits
    }

    /// Asks the running calls whose feature is in `bits` to stop (a global feature switch-off); administrators'
    /// calls included. Returns how many were asked.
    pub fn cancel_features(&self, bits: i64) -> usize {
        let inner = self.lock();
        let mut n = 0;
        for e in inner.entries.values() {
            if e.feature_bit & bits != 0 {
                e.cancel.send_if_modified(|v| {
                    if v.is_none() {
                        *v = Some(StopReason::FeatureOff);
                        true
                    } else {
                        false
                    }
                });
                n += 1;
            }
        }
        n
    }

    /// Stops the matching calls and waits until each has written its final state and released its place.
    pub async fn cancel_and_wait(
        &self,
        reason: StopReason,
        pred: impl Fn(i64, Kind, Option<i64>) -> bool,
    ) -> usize {
        let waits = self.cancel_where(reason, pred);
        let n = waits.len();
        for mut w in waits {
            let _ = w.wait_for(|d| *d).await;
        }
        n
    }
}

// —— generation ——————————————————————————————————————————————————————————————————————————————————————————————————————

/// One frame of the SSE body.
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub event: &'static str,
    pub data: Value,
}

/// Everything a generation needs. No `Debug` (the request carries keys).
pub struct Generation {
    pub app: AppState,
    pub slot: Slot,
    pub permit: GatePermit,
    pub who: Identity,
    pub chat: i64,
    pub message: i64,
    /// Where the call goes (connection and model); the usage row and the connection's health come from it
    pub route: crate::route::Route,
    /// The requests of this one call (the first and the token-limit fallbacks)
    pub plan: provider::Plan,
    /// Estimated tokens of the system prompt and the turns: the input figure of a call that is broken off
    pub est_in: i64,
    pub frames: UnboundedSender<Frame>,
    /// Hints only: the guard that decides what part of the text may be shown and stored
    pub guard: Option<HintGuard>,
    /// `Some("hint" | "explain" | "summary")` for the study answers, `None` for AI Chat
    pub purpose: Option<&'static str>,
}

enum Outcome {
    /// A hint gave the answer away: nothing of it is kept
    Leaked,
    Done,
    Failed(UpError),
    Cancelled(StopReason),
}

async fn join_opt<T>(h: &mut Option<tokio::task::JoinHandle<T>>) -> Option<T> {
    match h {
        Some(handle) => handle.await.ok(),
        None => std::future::pending().await,
    }
}

fn access_ok(who: &Identity, u: &SessionUser) -> bool {
    u.id == who.id && u.stamp == who.stamp && u.ai_allowed
}

/// `true` when the user's AI+ function is suspended now (a database error counts as not suspended: the other checks
/// still run).
fn suspended_now(app: &AppState, user: i64) -> bool {
    matches!(
        app.0.store.read(|c| data::function_enabled(c, user)),
        Ok(false)
    )
}

/// Ends the reasoning phase: fixes its duration (first call only) and, when `reasoning` frames were sent, sends the one
/// `reasoningDone` frame. Called before the first `delta` and again after the loop; the second call is a no-op once the
/// first one has set `ms`.
fn close_reasoning(
    frames: &UnboundedSender<Frame>,
    from: Option<Instant>,
    reasoning_ms: &mut Option<i64>,
    sent: bool,
    cut: bool,
) {
    if reasoning_ms.is_some() {
        return;
    }
    if let Some(f) = from {
        *reasoning_ms = Some(ms(f.elapsed()));
    }
    if sent {
        let _ = frames.send(Frame {
            event: "reasoningDone",
            data: json!({ "ms": reasoning_ms, "truncated": cut }),
        });
    }
}

/// Runs a generation to its end and persists it.
pub async fn run(g: Generation) {
    let Generation {
        app,
        slot,
        permit,
        who,
        chat,
        message,
        route,
        plan,
        est_in,
        frames,
        mut guard,
        purpose,
    } = g;
    let t = app.0.timeouts;
    let started = Instant::now();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let client = app.0.client.clone();
    let reader = tokio::spawn(async move {
        provider::stream_plan(&client, plan, t, tx).await;
    });
    let mut text = String::new();
    let mut flushed = 0usize;
    let mut tokens_in = None;
    let mut tokens_out = None;
    let mut tokens_cached = None;
    let mut tokens_cache_write = None;
    let mut truncated = false;
    let mut first_byte_ms = None;
    let mut thinking = false;
    // What came from the model, whatever is shown or kept of it: the figures of a call that is broken off
    let mut heard = false;
    let mut received = TokenCount::default();
    let mut guard_cut = false;
    // AI Chat only: the model's reasoning text, its duration and the SSE bookkeeping (spec 3)
    let keep_reasoning = purpose.is_none();
    let mut reasoning = String::new();
    let mut reasoning_cut = false;
    let mut reasoning_from: Option<Instant> = None;
    let mut reasoning_ms: Option<i64> = None;
    let mut reasoning_frames = false;
    let mut answered = false;
    let mut flushed_reasoning = (0usize, None::<i64>);
    let mut cancel = slot.cancel.clone();
    let mut shutdown = app.0.shutdown.clone();
    let deadline = tokio::time::sleep(t.total);
    tokio::pin!(deadline);
    let start = tokio::time::Instant::now();
    let mut access = tokio::time::interval_at(start + t.access_interval, t.access_interval);
    access.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut flush = tokio::time::interval_at(start + t.flush_interval, t.flush_interval);
    flush.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut check: Option<tokio::task::JoinHandle<Result<Option<SessionUser>, LinkError>>> = None;
    let mut failures = 0u32;

    let outcome = loop {
        if let Some(r) = *cancel.borrow_and_update() {
            break Outcome::Cancelled(r);
        }
        if *shutdown.borrow_and_update() {
            break Outcome::Cancelled(StopReason::Shutdown);
        }
        tokio::select! {
            biased;
            r = cancel.changed() => {
                if r.is_err() {
                    break Outcome::Cancelled(StopReason::Shutdown);
                }
            }
            r = shutdown.changed() => {
                if r.is_err() {
                    break Outcome::Cancelled(StopReason::Shutdown);
                }
            }
            _ = &mut deadline => break Outcome::Failed(UpError::new(UpCode::Timeout, None)),
            item = rx.recv() => match item {
                Some(Up::Text(s)) => {
                    heard = true;
                    received.add(&s);
                    if !answered {
                        answered = true;
                        close_reasoning(
                            &frames,
                            reasoning_from,
                            &mut reasoning_ms,
                            reasoning_frames,
                            reasoning_cut,
                        );
                    }
                    if first_byte_ms.is_none() {
                        first_byte_ms = Some(ms(started.elapsed()));
                    }
                    match guard.as_mut() {
                        None => {
                            text.push_str(&s);
                            let _ = frames.send(Frame { event: "delta", data: json!({ "text": s }) });
                        }
                        // A guarded hint: `text` (the flush, the stored answer) only ever holds released text
                        Some(gd) => match gd.push(&s) {
                            Verdict::Leak => break Outcome::Leaked,
                            Verdict::Release(r) => {
                                if !r.is_empty() {
                                    text.push_str(&r);
                                    let _ = frames.send(Frame { event: "delta", data: json!({ "text": r }) });
                                }
                                if gd.is_truncated() {
                                    truncated = true;
                                    guard_cut = true;
                                    break Outcome::Done;
                                }
                            }
                        },
                    }
                }
                // Reasoning before the first text: one `thinking` frame, so the page can say "Thinking…"; AI Chat also
                // keeps and streams the text
                Some(up @ (Up::Thinking | Up::Reasoning(_))) => {
                    heard = true;
                    if !thinking && text.is_empty() {
                        thinking = true;
                        let _ = frames.send(Frame { event: "thinking", data: json!({}) });
                    }
                    if !answered && reasoning_from.is_none() {
                        reasoning_from = Some(Instant::now());
                    }
                    if let Up::Reasoning(s) = up {
                        received.add(&s);
                        if keep_reasoning && !answered && !reasoning_cut {
                            let room = data::MAX_REASONING_BYTES.saturating_sub(reasoning.len());
                            let (head, cut) = data::cap_head(&s, room);
                            reasoning.push_str(head);
                            if cut {
                                reasoning_cut = true;
                            }
                            if !head.is_empty() {
                                let _ = frames.send(Frame { event: "reasoning", data: json!({ "text": head }) });
                                reasoning_frames = true;
                            }
                        }
                    }
                }
                Some(Up::Usage { input, output }) => {
                    if input.is_some() { tokens_in = input; }
                    if output.is_some() { tokens_out = output; }
                }
                Some(Up::Cached(n)) => tokens_cached = Some(n),
                Some(Up::CacheWrite(n)) => tokens_cache_write = Some(n),
                Some(Up::Truncated) => truncated = true,
                Some(Up::Done) => break Outcome::Done,
                Some(Up::Fail(e)) => break Outcome::Failed(e),
                None => break Outcome::Failed(UpError::new(UpCode::Protocol, None)),
            },
            res = join_opt(&mut check), if check.is_some() => {
                check = None;
                match res {
                    Some(Ok(Some(u))) if access_ok(&who, &u) => {
                        failures = 0;
                        // A suspension stops the answer at once (the suspend route cancels it); this catches a
                        // suspension written in a gap of that
                        if !who.is_admin() && suspended_now(&app, who.id) {
                            break Outcome::Cancelled(StopReason::Suspended);
                        }
                    }
                    Some(Ok(_)) => break Outcome::Cancelled(StopReason::NotAllowed),
                    _ => {
                        failures += 1;
                        if failures >= 3 {
                            break Outcome::Cancelled(StopReason::BackendDown);
                        }
                    }
                }
            }
            _ = access.tick() => {
                if check.is_none() {
                    let link = app.0.link.clone();
                    let sid = who.sid.clone();
                    let id = who.id;
                    check = Some(tokio::spawn(async move { link.introspect(&sid, id).await }));
                }
            }
            _ = flush.tick() => {
                if text.len() != flushed || (reasoning.len(), reasoning_ms) != flushed_reasoning {
                    let r = app.0.store.write(|tx| {
                        data::flush_answer(tx, message, &text)?;
                        if keep_reasoning && !reasoning.is_empty() {
                            data::set_reasoning(tx, message, &reasoning, reasoning_ms, reasoning_cut)?;
                        }
                        Ok::<(), rusqlite::Error>(())
                    });
                    if let Err(e) = r {
                        tracing::warn!("could not save a running AI answer: {e}");
                    } else {
                        flushed = text.len();
                        flushed_reasoning = (reasoning.len(), reasoning_ms);
                    }
                }
            }
        }
    };
    reader.abort();
    if let Some(h) = check.take() {
        h.abort();
    }
    let mut outcome = outcome;
    // A call that was broken off after it reached the model is paid for, but its figures come only at the end: estimate
    // what is missing. The same goes for an answer whose stream ended before its end (cut off, or only reasoning came).
    // A refused request costs nothing and stays without figures.
    let broken_off = match &outcome {
        Outcome::Done => guard_cut || (tokens_out.is_none() && (truncated || (heard && !answered))),
        Outcome::Leaked | Outcome::Cancelled(_) => true,
        Outcome::Failed(e) => heard || e.code == UpCode::Timeout,
    };
    if broken_off {
        (tokens_in, tokens_out) = broken_off_tokens(tokens_in, tokens_out, est_in, received);
    }
    // The reasoning ends with the stream when no answer text ever closed it
    close_reasoning(
        &frames,
        reasoning_from,
        &mut reasoning_ms,
        reasoning_frames,
        reasoning_cut,
    );
    // The final check of a guarded hint runs on every outcome, before anything is stored
    if let Some(gd) = guard.as_mut() {
        if !matches!(outcome, Outcome::Leaked) {
            match gd.finish() {
                Verdict::Release(tail) => {
                    if !tail.is_empty() {
                        text.push_str(&tail);
                        let _ = frames.send(Frame {
                            event: "delta",
                            data: json!({ "text": tail }),
                        });
                    }
                }
                Verdict::Leak => outcome = Outcome::Leaked,
            }
        }
    }
    if matches!(outcome, Outcome::Leaked) {
        text.clear();
        truncated = false;
    }
    // An answer that ended without any text failed: a `done` study answer would hide the last good one, and in AI Chat
    // nothing at all would be shown. AI Chat keeps a reply that has reasoning, which is shown.
    if matches!(outcome, Outcome::Done)
        && text.trim().is_empty()
        && (!keep_reasoning || reasoning.trim().is_empty())
    {
        let code = if truncated {
            UpCode::TooLong
        } else {
            UpCode::Protocol
        };
        outcome = Outcome::Failed(UpError::new(code, Some(200)));
        truncated = false;
    }

    let (status, code, usage_status, usage_code): (&str, Option<&str>, &str, Option<String>) =
        match &outcome {
            Outcome::Leaked => (
                "error",
                Some("ai.hintLeak"),
                "error",
                Some("hintLeak".to_string()),
            ),
            Outcome::Done => ("done", None, "ok", None),
            Outcome::Failed(e) => (
                "error",
                Some(e.code.code()),
                "error",
                Some(e.code.short().to_string()),
            ),
            Outcome::Cancelled(r) => match r.code() {
                None => ("stopped", None, "stopped", None),
                Some(c) => ("error", Some(c), "stopped", None),
            },
        };
    let now = crate::util::unix_now();
    let usage = stats::UsageRow {
        connection_id: Some(route.connection_id),
        connection: Some(route.connection_name.clone()),
        user_id: Some(who.id),
        at: now,
        kind: "chat",
        provider: route.provider.as_str(),
        model: route.model.clone(),
        tokens_in,
        tokens_out,
        tokens_cached,
        tokens_cache_write,
        latency_ms: ms(started.elapsed()),
        first_byte_ms,
        status: usage_status,
        error_code: usage_code,
    };
    let saved = app.0.store.write(|tx| {
        data::finish_answer(tx, message, &text, status, code, truncated, now)?;
        if keep_reasoning {
            data::set_reasoning(tx, message, &reasoning, reasoning_ms, reasoning_cut)?;
        }
        data::touch_chat(tx, chat, now)?;
        // the study assessment keeps its latest done answer apart from the chat (a no-op for every other answer)
        data::save_assess_latest(tx, message, status, &text, &route.model, now)?;
        // a free-mode chat stays outside the caps after its end too: its row is not one the caps read
        if slot.uncapped {
            return stats::insert_free_chat(tx, &usage);
        }
        stats::insert_usage_purpose(tx, &usage, purpose)?;
        stats::mark_assess_usage(tx, message)
    });
    if let Err(e) = saved {
        tracing::error!("could not save the end of an AI answer: {e}");
    }
    // What the call says about its connection: three answers of HTTP 401 in a row mark it broken
    match &outcome {
        Outcome::Done | Outcome::Leaked => app.0.note_outcome(&route, None),
        Outcome::Failed(e) => app.0.note_outcome(&route, Some(e)),
        Outcome::Cancelled(_) => {}
    }
    match &outcome {
        Outcome::Failed(e) => app.0.failures.note(&who.username, e.code.code(), e.http),
        Outcome::Leaked => app.0.failures.note_leak(&who.username),
        _ => {}
    }
    let frame = match (&outcome, code) {
        (Outcome::Leaked, _) => Frame {
            event: "error",
            data: json!({"status": "error", "code": "ai.hintLeak", "error": text_of("ai.hintLeak"), "withdraw": true}),
        },
        (Outcome::Done, _) => Frame {
            event: "done",
            data: json!({"status": "done", "tokensIn": tokens_in, "tokensOut": tokens_out, "truncated": truncated}),
        },
        (_, None) => Frame {
            event: "stopped",
            data: json!({"status": "stopped"}),
        },
        (_, Some(c)) => Frame {
            event: "error",
            data: json!({"status": "error", "code": c, "error": text_of(c)}),
        },
    };
    let _ = frames.send(frame);
    drop(frames);
    // Release the places only after the final transaction (deletions wait for this)
    drop(permit);
    drop(slot);
}

// —— the study assessment: whole answer, check, retry ————————————————————————————————————————————————————————————————

/// Upstream calls one assessment request may make (the first and at most two retries).
pub const ASSESS_ATTEMPTS: usize = 3;
/// The wait before the retry that follows a transient upstream error.
const ASSESS_TRANSIENT_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

/// What the assessment needs: the places, the prompt and the language the answer is checked in.
pub struct AssessRun {
    pub app: AppState,
    pub slot: Slot,
    pub permit: GatePermit,
    pub who: Identity,
    pub chat: i64,
    pub message: i64,
    pub route: crate::route::Route,
    pub system: String,
    pub turns: Vec<provider::Turn>,
    pub lang: crate::prompt::Lang,
    /// 1 for the first request of the day; above 1 the gateway cache is bypassed
    pub day_attempt: u32,
    pub frames: UnboundedSender<Frame>,
}

/// Watches Stop, shutdown and the access re-check around one awaited call (the same rules as [`run`]).
struct Watch {
    cancel: watch::Receiver<Option<StopReason>>,
    shutdown: watch::Receiver<bool>,
    access: tokio::time::Interval,
    check: Option<tokio::task::JoinHandle<Result<Option<SessionUser>, LinkError>>>,
    failures: u32,
}

impl Watch {
    fn new(app: &AppState, slot: &Slot) -> Watch {
        let t = app.0.timeouts;
        let start = tokio::time::Instant::now();
        let mut access = tokio::time::interval_at(start + t.access_interval, t.access_interval);
        access.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        Watch {
            cancel: slot.cancel.clone(),
            shutdown: app.0.shutdown.clone(),
            access,
            check: None,
            failures: 0,
        }
    }

    /// Runs `fut`; `Err` when the request has to stop first.
    async fn run<T>(
        &mut self,
        app: &AppState,
        who: &Identity,
        fut: impl std::future::Future<Output = T>,
    ) -> Result<T, StopReason> {
        tokio::pin!(fut);
        loop {
            if let Some(r) = *self.cancel.borrow_and_update() {
                return Err(r);
            }
            if *self.shutdown.borrow_and_update() {
                return Err(StopReason::Shutdown);
            }
            tokio::select! {
                biased;
                r = self.cancel.changed() => {
                    if r.is_err() {
                        return Err(StopReason::Shutdown);
                    }
                }
                r = self.shutdown.changed() => {
                    if r.is_err() {
                        return Err(StopReason::Shutdown);
                    }
                }
                out = &mut fut => return Ok(out),
                res = join_opt(&mut self.check), if self.check.is_some() => {
                    self.check = None;
                    match res {
                        Some(Ok(Some(u))) if access_ok(who, &u) => {
                            self.failures = 0;
                            if !who.is_admin() && suspended_now(app, who.id) {
                                return Err(StopReason::Suspended);
                            }
                        }
                        Some(Ok(_)) => return Err(StopReason::NotAllowed),
                        _ => {
                            self.failures += 1;
                            if self.failures >= 3 {
                                return Err(StopReason::BackendDown);
                            }
                        }
                    }
                }
                _ = self.access.tick() => {
                    if self.check.is_none() {
                        let link = app.0.link.clone();
                        let sid = who.sid.clone();
                        let id = who.id;
                        self.check = Some(tokio::spawn(async move { link.introspect(&sid, id).await }));
                    }
                }
            }
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        if let Some(h) = self.check.take() {
            h.abort();
        }
    }
}

/// How one upstream attempt of the assessment ended.
enum AttemptEnd {
    /// A cleaned answer that passed the checks
    Good,
    /// A reply that was refused (checks, cut off, empty) or a transient error: ask again
    Retry,
    /// An upstream error that asking again will not fix
    Fail(UpError),
    Stopped(StopReason),
}

/// The assessment: asks for the WHOLE answer, collects it, cleans and checks it and only then sends it (one `delta`
/// frame, then `done`). A refused or cut-off reply and a transient upstream error are asked again, at most
/// [`ASSESS_ATTEMPTS`] calls in all; then `ai.assess.unusable` and nothing is saved. Every call writes its own usage
/// row; the user's call caps count the request once (they are taken before this runs).
pub async fn run_assess(a: AssessRun) {
    let AssessRun {
        app,
        slot,
        permit,
        who,
        chat,
        message,
        route,
        system,
        turns,
        lang,
        day_attempt,
        frames,
    } = a;
    let t = app.0.timeouts;
    let mut watch = Watch::new(&app, &slot);
    let mut no_effort = false;
    let mut good: Option<(String, Option<i64>, Option<i64>)> = None;
    let mut ended: Option<AttemptEnd> = None;

    for n in 1..=ASSESS_ATTEMPTS {
        let started = Instant::now();
        let sys = if n > 1 {
            format!("{system}\n\n{}", crate::study::assess::ASSESS_RETRY_NOTE)
        } else {
            system.clone()
        };
        let whole = !app.0.no_whole_of(&route.key);
        let planned = app.0.target(&route).map_err(|_| ()).and_then(|target| {
            let spec = provider::ChatSpec {
                model: &route.model,
                system: &sys,
                turns: &turns,
                usage_option: route.usage_option != 0,
                skip_cache: day_attempt > 1 || n > 1,
                prefix: None,
                cache: true,
                schema: None,
                effort: if no_effort { None } else { route.effort },
                whole,
            };
            app.chat_plan(&route, &target, &spec).map_err(|_| ())
        });
        let Ok(plan) = planned else {
            // the request could not even be built: nothing was sent
            tracing::warn!("an AI assessment could not build its request");
            ended = Some(AttemptEnd::Fail(UpError::new(UpCode::Protocol, None)));
            break;
        };
        let was_whole = whole && route.format == crate::settings::Format::OpenAi;
        let est_in = provider::estimate_input(&sys, &turns);
        // filled while the call runs: what is known of a call that fails or is stopped is recorded too
        let mut c = provider::Collected::default();
        let call = provider::collect_chat_into(&app.0.client, plan, t, t.total, &mut c);
        let res = watch.run(&app, &who, call).await;
        let (tokens_in, tokens_out) = match &res {
            Ok(Ok(())) => c.finished(est_in),
            Ok(Err(e)) => c.broken_off(Some(e), est_in),
            Err(_) => c.broken_off(None, est_in),
        };
        let mut row = stats::UsageRow {
            connection_id: Some(route.connection_id),
            connection: Some(route.connection_name.clone()),
            user_id: Some(who.id),
            at: crate::util::unix_now(),
            kind: "chat",
            provider: route.provider.as_str(),
            model: route.model.clone(),
            tokens_in,
            tokens_out,
            tokens_cached: c.tokens_cached,
            tokens_cache_write: c.tokens_cache_write,
            latency_ms: ms(started.elapsed()),
            first_byte_ms: c.first_byte_ms,
            status: "ok",
            error_code: None,
        };
        let end = match res {
            Err(reason) => {
                row.status = "stopped";
                AttemptEnd::Stopped(reason)
            }
            Ok(Err(e)) => {
                row.status = "error";
                row.error_code = Some(e.code.short().to_string());
                app.0.failures.note(&who.username, e.code.code(), e.http);
                app.0.note_outcome(&route, Some(&e));
                let slow_whole =
                    was_whole && (e.code == UpCode::Timeout || matches!(e.http, Some(504 | 524)));
                if slow_whole {
                    // a proxy that cuts a quiet response: the next try streams and collects
                    app.0.remember_no_whole(&route.key);
                }
                if slow_whole || (crate::gen::run::transient(e.code.code()) && !e.daily) {
                    AttemptEnd::Retry
                } else {
                    AttemptEnd::Fail(e)
                }
            }
            Ok(Ok(())) => {
                app.0.note_outcome(&route, None);
                let cleaned = crate::study::assess_check::clean_assess(&c.text);
                let verdict = crate::study::assess_check::check_assess(&cleaned, lang);
                if !c.truncated && verdict.is_ok() {
                    good = Some((cleaned, c.tokens_in, c.tokens_out));
                    AttemptEnd::Good
                } else {
                    // the reason only, never the text
                    tracing::info!(
                        "an AI assessment reply was refused (attempt {n}): truncated={}, check={:?}",
                        c.truncated,
                        verdict.err()
                    );
                    if c.truncated {
                        // thinking probably ate the output budget: the next try sends no strength
                        no_effort = true;
                    }
                    AttemptEnd::Retry
                }
            }
        };
        // Only the first attempt is a counted `usage` row: a retry is a `gen_calls` row (visible in the statistics, outside
        // the per-user call caps), so one request counts once.
        let saved = app.0.store.write(|tx| {
            if n == 1 {
                stats::insert_usage_purpose(tx, &row, Some("summary"))?;
                stats::mark_assess_usage(tx, message)
            } else {
                stats::insert_assess_retry(tx, &row)
            }
        });
        if let Err(e) = saved {
            tracing::error!("could not save the usage of an AI assessment call: {e}");
        }
        let retry = matches!(end, AttemptEnd::Retry);
        let was_error = row.status == "error";
        ended = Some(end);
        if !retry {
            break;
        }
        // a transient upstream error waits a little before the next call (Stop still ends the wait)
        if was_error && n < ASSESS_ATTEMPTS {
            if let Err(reason) = watch
                .run(&app, &who, tokio::time::sleep(ASSESS_TRANSIENT_WAIT))
                .await
            {
                ended = Some(AttemptEnd::Stopped(reason));
                break;
            }
        }
    }

    let now = crate::util::unix_now();
    let (status, code, text, tin, tout): (&str, Option<String>, String, Option<i64>, Option<i64>) =
        match (ended, good) {
            (Some(AttemptEnd::Good), Some((text, tin, tout))) => ("done", None, text, tin, tout),
            (Some(AttemptEnd::Stopped(r)), _) => match r.code() {
                None => ("stopped", None, String::new(), None, None),
                Some(c) => ("error", Some(c.to_string()), String::new(), None, None),
            },
            (Some(AttemptEnd::Fail(e)), _) => (
                "error",
                Some(e.code.code().to_string()),
                String::new(),
                None,
                None,
            ),
            _ => (
                "error",
                Some("ai.assess.unusable".to_string()),
                String::new(),
                None,
                None,
            ),
        };
    let saved = app.0.store.write(|tx| {
        data::finish_answer(tx, message, &text, status, code.as_deref(), false, now)?;
        data::touch_chat(tx, chat, now)?;
        // only a checked text ever reaches the capsule (a no-op unless the status is `done`)
        data::save_assess_latest(tx, message, status, &text, &route.model, now)?;
        Ok::<(), rusqlite::Error>(())
    });
    if let Err(e) = saved {
        tracing::error!("could not save the end of an AI assessment: {e}");
    }
    if status == "done" {
        let _ = frames.send(Frame {
            event: "delta",
            data: json!({ "text": text }),
        });
        let _ = frames.send(Frame {
            event: "done",
            data: json!({"status": "done", "tokensIn": tin, "tokensOut": tout, "truncated": false}),
        });
    } else if let Some(c) = &code {
        let _ = frames.send(Frame {
            event: "error",
            data: json!({"status": "error", "code": c, "error": text_of(c)}),
        });
    } else {
        let _ = frames.send(Frame {
            event: "stopped",
            data: json!({"status": "stopped"}),
        });
    }
    drop(frames);
    drop(permit);
    drop(slot);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gate_resizes_without_cancelling() {
        let g = Gate::new(3);
        let a = g.try_acquire().expect("a");
        let b = g.try_acquire().expect("b");
        let c = g.try_acquire().expect("c");
        assert!(g.try_acquire().is_none());
        // lower to 1 while three run: nothing is cancelled, no new place until two have finished
        g.resize(1);
        assert_eq!(g.size(), 1);
        drop(a);
        assert!(g.try_acquire().is_none());
        drop(b);
        assert!(g.try_acquire().is_none());
        drop(c);
        let d = g.try_acquire().expect("one place");
        assert!(g.try_acquire().is_none());
        // raise to 4: three more places at once
        g.resize(4);
        let more: Vec<_> = (0..3).map(|_| g.try_acquire().expect("place")).collect();
        assert!(g.try_acquire().is_none());
        drop(more);
        drop(d);
        assert_eq!(g.available(), 4);
    }

    #[test]
    fn gate_lowered_then_raised_before_calls_finish() {
        let g = Gate::new(2);
        let a = g.try_acquire().expect("a");
        let b = g.try_acquire().expect("b");
        g.resize(1);
        g.resize(3);
        // the debt was cancelled by the raise: one place is free at once
        let c = g.try_acquire().expect("c");
        assert!(g.try_acquire().is_none());
        drop((a, b, c));
        assert_eq!(g.available(), 3);
    }

    #[tokio::test]
    async fn cancel_features_stops_every_entry_of_the_feature() {
        let reg = Arc::new(Registry::default());
        let a = reg.reserve(1, Kind::Chat, None, 4).expect("a");
        let b = reg.reserve(2, Kind::Chat, None, 4).expect("b");
        a.set_feature(2);
        b.set_feature(4);
        assert_eq!(reg.cancel_features(2), 1);
        assert_eq!(a.stopped(), Some(StopReason::FeatureOff));
        assert_eq!(b.stopped(), None);
    }

    #[tokio::test]
    async fn starts_of_counts_only_earlier_reservations_of_that_user() {
        let reg = Arc::new(Registry::default());
        let a = reg.reserve(1, Kind::Chat, None, 4).expect("a");
        let b = reg.reserve(1, Kind::Suggest, None, 4).expect("b");
        let other = reg.reserve(2, Kind::Chat, None, 4).expect("other");
        let c = reg.reserve(1, Kind::Chat, None, 4).expect("c");
        assert!(
            reg.starts_of(1, Some(&a)).is_empty(),
            "nothing before the first"
        );
        assert_eq!(reg.starts_of(1, Some(&b)).len(), 1);
        assert_eq!(
            reg.starts_of(1, Some(&c)).len(),
            2,
            "a and b, never c itself"
        );
        assert_eq!(reg.starts_of(1, None).len(), 3, "every entry of the user");
        assert_eq!(reg.starts_of(2, None).len(), 1, "other users never mix in");
        assert_eq!(reg.starts_of(3, None).len(), 0);
        drop(a);
        assert_eq!(reg.starts_of(1, Some(&c)).len(), 1);
        drop((b, c, other));
        assert!(reg.starts_of(1, None).is_empty());
    }

    #[tokio::test]
    async fn registry_reserve_cancel_and_wait() {
        let reg = Arc::new(Registry::default());
        let s1 = reg.reserve(1, Kind::Chat, Some(10), 1).expect("first");
        assert!(
            reg.reserve(1, Kind::Chat, None, 1).is_none(),
            "one per user"
        );
        let hint = reg.reserve(1, Kind::Suggest, None, 1);
        assert!(hint.is_some(), "a suggestion has a place of its own");
        assert!(
            reg.reserve(1, Kind::Suggest, None, 1).is_none(),
            "one suggestion per user"
        );
        drop(s1);
        let s1 = reg
            .reserve(1, Kind::Chat, Some(10), 1)
            .expect("a running suggestion does not hold up a question");
        drop(hint);
        assert!(
            reg.reserve(1, Kind::Chat, Some(10), 4).is_none(),
            "never two in one chat"
        );
        s1.set_target(10, 99);
        assert_eq!(reg.running_of(1), Some((10, 99)));
        assert!(reg.chat_running(10));
        let mut cancel = s1.cancel.clone();
        let waiter = {
            let reg = reg.clone();
            tokio::spawn(async move {
                reg.cancel_and_wait(StopReason::ChatDeleted, |u, _, c| u == 1 && c == Some(10))
                    .await
            })
        };
        cancel.wait_for(|v| v.is_some()).await.expect("cancelled");
        assert_eq!(s1.stopped(), Some(StopReason::ChatDeleted));
        assert!(!waiter.is_finished());
        drop(s1);
        assert_eq!(waiter.await.expect("join"), 1);
        assert!(!reg.chat_running(10));
        assert_eq!(StopReason::Stop.code(), None);
        assert_eq!(StopReason::Shutdown.code(), Some("ai.interrupted"));
        assert_eq!(StopReason::Disabled.code(), Some("ai.disabled"));
        assert_eq!(StopReason::FeatureOff.code(), Some("ai.featureOff"));
    }
}
