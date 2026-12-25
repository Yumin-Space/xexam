//! v3.8: the state of one unfinished practice / exam, and how two devices' changes to it are merged. Pure: no database, no
//! clock. The JSON is the one the browser writes to its own storage (format v1); only the known members are kept.
//!
//! Nothing here may lose an answer: a write that is based on an older revision only adds what it carries, and what it does not
//! mention stays. A checked practice question is settled: its answer can no longer be changed by another device. And a device
//! that is behind never ends a timed exam by its clock: the exam goes on where it is being done.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// Most questions of one session.
pub const MAX_IDS: usize = 20_000;
/// Longest question id (characters).
pub const MAX_ID_CHARS: usize = 64;
/// Largest stored state (bytes of JSON); a request body is at most 1 MB.
pub const MAX_STATE_BYTES: usize = 900_000;
/// Limits of one answer or strike list.
const MAX_ITEMS: usize = 64;
const MAX_ITEM_CHARS: usize = 64;
const MAX_MODE_CHARS: usize = 32;
/// The time limit of a timed exam (seconds).
const LIMIT: std::ops::RangeInclusive<i64> = 60..=36_000;
/// `elapsed` is kept below this (seconds, about 30 years).
const MAX_ELAPSED: i64 = 1_000_000_000;
const LANGS: [&str; 3] = ["ja", "zh", "en"];

/// One unfinished practice / exam.
#[derive(Debug, Clone, PartialEq)]
pub struct SavedState {
    ids: Vec<String>,
    /// Question id -> the answer as the browser wrote it
    answers: Map<String, Value>,
    flags: Vec<String>,
    idx: i64,
    elapsed: i64,
    mode: String,
    sheets: Vec<String>,
    kind: String,
    /// Practice only
    checked: Vec<String>,
    key: String,
    started_at: i64,
    lang: Option<String>,
    /// Question id -> the crossed-out options, never empty
    strikes: Map<String, Value>,
    /// Timed exam only, like the two flags after it
    limit: Option<i64>,
    warned: bool,
    time_up: bool,
}

/// What a page changed since its last confirmed write. `None` = not mentioned.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct StatePatch {
    idx: Option<i64>,
    elapsed: Option<i64>,
    lang: Option<String>,
    warned: bool,
    time_up: bool,
    questions: Vec<(String, QuestionPatch)>,
}

#[derive(Debug, Clone, Default, PartialEq)]
struct QuestionPatch {
    /// `Some(None)` = the answer was removed
    answer: Option<Option<Value>>,
    flag: Option<bool>,
    checked: bool,
    /// `Some(None)` = no option is crossed out any more
    strikes: Option<Option<Value>>,
}

/// An answer: a list of option keys, or of choice numbers and nulls.
fn is_answer(v: &Value) -> bool {
    v.as_array().is_some_and(|items| {
        items.len() <= MAX_ITEMS
            && items.iter().all(|x| match x {
                Value::Null => true,
                Value::String(s) => s.chars().count() <= MAX_ITEM_CHARS,
                _ => x.as_i64().is_some_and(|n| n >= 0),
            })
    })
}

/// Crossed-out options: a list of option keys, at least one.
fn is_strikes(v: &Value) -> bool {
    v.as_array().is_some_and(|a| !a.is_empty())
        && is_answer(v)
        && v.as_array().is_some_and(|a| a.iter().all(Value::is_string))
}

/// Answered as the browser counts it: something is picked and no item is still open.
fn is_complete(v: &Value) -> bool {
    v.as_array()
        .is_some_and(|a| !a.is_empty() && a.iter().all(|x| !x.is_null()))
}

/// A whole number, never negative (a fraction is cut off).
fn whole(v: &Value) -> Option<i64> {
    let n = match v.as_i64() {
        Some(n) => n,
        None => v.as_f64()?.trunc() as i64,
    };
    Some(n.max(0))
}

fn known_lang(v: &Value) -> Option<String> {
    v.as_str().filter(|s| LANGS.contains(s)).map(str::to_string)
}

/// A member that may be missing: `None` when it is absent or null.
fn take(m: &mut Map<String, Value>, name: &str) -> Option<Value> {
    m.remove(name).filter(|v| !v.is_null())
}

/// The entries of an object member whose key is in `known` and whose value passes `keep`; `None` = not an object.
fn entries(
    v: Option<Value>,
    known: &HashSet<&str>,
    keep: fn(&Value) -> bool,
) -> Option<Map<String, Value>> {
    match v {
        None => Some(Map::new()),
        Some(Value::Object(m)) => Some(
            m.into_iter()
                .filter(|(id, v)| known.contains(id.as_str()) && keep(v))
                .collect(),
        ),
        Some(_) => None,
    }
}

/// The different ids of a list member that are in `known`; `None` = not a list.
fn id_list(v: Option<Value>, known: &HashSet<&str>) -> Option<Vec<String>> {
    match v {
        None => Some(Vec::new()),
        Some(Value::Array(items)) => {
            let mut seen = HashSet::new();
            Some(
                items
                    .into_iter()
                    .filter_map(|x| match x {
                        Value::String(s) if known.contains(s.as_str()) => Some(s),
                        _ => None,
                    })
                    .filter(|s| seen.insert(s.clone()))
                    .collect(),
            )
        }
        Some(_) => None,
    }
}

impl SavedState {
    /// Reads a state (from a request or from the database). `key`, `kind` and `started_at` are the ones of its row; a state
    /// that names another session or another kind is refused. `None` = not a state. Parts that make no sense (an unknown
    /// question, a damaged answer) are left out, so one bad entry cannot keep the rest from being stored.
    pub fn read(v: Value, key: &str, kind: &str, started_at: i64) -> Option<SavedState> {
        let Value::Object(mut m) = v else {
            return None;
        };
        if take(&mut m, "v").is_some_and(|v| v.as_i64() != Some(1))
            || take(&mut m, "key").is_some_and(|v| v.as_str() != Some(key))
            || take(&mut m, "kind").is_some_and(|v| v.as_str() != Some(kind))
        {
            return None;
        }
        let Some(Value::Array(raw)) = take(&mut m, "ids") else {
            return None;
        };
        if raw.is_empty() || raw.len() > MAX_IDS {
            return None;
        }
        let ids: Vec<String> = raw
            .into_iter()
            .map(|v| match v {
                Value::String(s) if (1..=MAX_ID_CHARS).contains(&s.chars().count()) => Some(s),
                _ => None,
            })
            .collect::<Option<_>>()?;
        let known: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let answers = entries(take(&mut m, "answers"), &known, is_answer)?;
        let flags = id_list(take(&mut m, "flags"), &known)?;
        let mut checked = id_list(take(&mut m, "checked"), &known)?;
        if kind != "practice" {
            checked.clear();
        }
        let mut strikes = entries(take(&mut m, "strikes"), &known, is_strikes)?;
        for id in &checked {
            strikes.remove(id);
        }
        let last = i64::try_from(ids.len() - 1).unwrap_or(i64::MAX);
        let limit = take(&mut m, "limit")
            .and_then(|v| v.as_i64())
            .filter(|l| kind == "exam" && LIMIT.contains(l));
        let on = |v: Option<Value>| limit.is_some() && v == Some(Value::Bool(true));
        let warned = on(take(&mut m, "warned"));
        let time_up = on(take(&mut m, "timeUp"));
        let sheets = match take(&mut m, "sheets") {
            Some(Value::Array(items)) => items
                .into_iter()
                .filter_map(|x| match x {
                    Value::String(s) => Some(s),
                    _ => None,
                })
                .collect(),
            _ => Vec::new(),
        };
        let mode = match take(&mut m, "mode") {
            Some(Value::String(s)) if (1..=MAX_MODE_CHARS).contains(&s.chars().count()) => s,
            _ => "all".to_string(),
        };
        Some(SavedState {
            answers,
            flags,
            idx: take(&mut m, "idx")
                .and_then(|v| whole(&v))
                .unwrap_or(0)
                .min(last),
            elapsed: take(&mut m, "elapsed")
                .and_then(|v| whole(&v))
                .unwrap_or(0)
                .min(MAX_ELAPSED),
            mode,
            sheets,
            kind: kind.to_string(),
            checked,
            key: key.to_string(),
            started_at,
            lang: take(&mut m, "lang").and_then(|v| known_lang(&v)),
            strikes,
            limit,
            warned,
            time_up,
            ids,
        })
    }

    /// [`SavedState::read`] of the stored text.
    pub fn from_text(text: &str, key: &str, kind: &str, started_at: i64) -> Option<SavedState> {
        SavedState::read(serde_json::from_str(text).ok()?, key, kind, started_at)
    }

    /// The state as the browser writes it (members that say nothing are left out, as there).
    pub fn to_json(&self) -> Value {
        let mut out = json!({
            "v": 1,
            "ids": self.ids,
            "answers": self.answers,
            "flags": self.flags,
            "idx": self.idx,
            "elapsed": self.elapsed,
            "mode": self.mode,
            "sheets": self.sheets,
            "kind": self.kind,
            "checked": self.checked,
            "key": self.key,
            "startedAt": self.started_at,
        });
        if let Some(o) = out.as_object_mut() {
            if let Some(lang) = &self.lang {
                o.insert("lang".to_string(), json!(lang));
            }
            if !self.strikes.is_empty() {
                o.insert("strikes".to_string(), json!(self.strikes));
            }
            if let Some(limit) = self.limit {
                o.insert("limit".to_string(), json!(limit));
                o.insert("warned".to_string(), json!(self.warned));
                o.insert("timeUp".to_string(), json!(self.time_up));
            }
        }
        out
    }

    pub fn kind(&self) -> &str {
        &self.kind
    }

    pub fn started_at(&self) -> i64 {
        self.started_at
    }

    /// How many questions are answered.
    pub fn answered(&self) -> i64 {
        let n = self.answers.values().filter(|a| is_complete(a)).count();
        i64::try_from(n).unwrap_or(i64::MAX)
    }

    /// Seconds left of a timed exam.
    pub fn time_left(&self) -> Option<i64> {
        self.limit.map(|l| (l - self.elapsed).max(0))
    }

    /// The position in this session of the question another copy of it was at (the other copy can lack questions).
    fn position_of(&self, other: &SavedState) -> i64 {
        usize::try_from(other.idx)
            .ok()
            .and_then(|i| other.ids.get(i))
            .and_then(|id| self.ids.iter().position(|x| x == id))
            .and_then(|i| i64::try_from(i).ok())
            .unwrap_or(self.idx)
    }

    /// Takes over a newer copy that is based on this very state. What the session is (its questions, limit, sheets) never
    /// changes; questions the copy does not have (its page can lack a deleted one) keep what they have here.
    pub fn replace(&mut self, new: SavedState) {
        self.idx = self.position_of(&new);
        self.elapsed = new.elapsed;
        self.lang = new.lang.or(self.lang.take());
        self.warned = self.limit.is_some() && (self.warned || new.warned);
        self.time_up = self.limit.is_some() && (self.time_up || new.time_up);
        let known: HashSet<&str> = self.ids.iter().map(String::as_str).collect();
        let sent: HashSet<&str> = new.ids.iter().map(String::as_str).collect();
        self.answers.retain(|id, _| !sent.contains(id.as_str()));
        self.strikes.retain(|id, _| !sent.contains(id.as_str()));
        self.flags.retain(|id| !sent.contains(id.as_str()));
        self.checked.retain(|id| !sent.contains(id.as_str()));
        let here = |id: &String| known.contains(id.as_str());
        self.answers
            .extend(new.answers.into_iter().filter(|(id, _)| here(id)));
        self.strikes
            .extend(new.strikes.into_iter().filter(|(id, _)| here(id)));
        self.flags.extend(new.flags.into_iter().filter(here));
        self.checked.extend(new.checked.into_iter().filter(here));
    }

    /// Everything a copy has, as a patch for `target` (the copy is based on another revision of it).
    pub fn into_patch(self, target: &SavedState) -> StatePatch {
        let mut by_id: HashMap<String, QuestionPatch> = HashMap::new();
        let idx = target.position_of(&self);
        for (id, a) in self.answers {
            by_id.entry(id).or_default().answer = Some(Some(a));
        }
        for (id, s) in self.strikes {
            by_id.entry(id).or_default().strikes = Some(Some(s));
        }
        for id in self.flags {
            by_id.entry(id).or_default().flag = Some(true);
        }
        for id in self.checked {
            by_id.entry(id).or_default().checked = true;
        }
        // In the order of the session, so the same request always stores the same text
        let questions = self
            .ids
            .into_iter()
            .filter_map(|id| by_id.remove(&id).map(|q| (id, q)))
            .collect();
        StatePatch {
            idx: Some(idx),
            elapsed: Some(self.elapsed),
            lang: self.lang,
            warned: self.warned,
            time_up: self.time_up,
            questions,
        }
    }

    /// Drops what the clock of a device that is behind says when its time is up: a laptop that wakes long after the exam went
    /// on elsewhere counted the hours in between, and must not take the time away from the device in use. Its answers stay.
    pub fn ignore_time_up(&self, patch: &mut StatePatch) {
        let ran_out = self
            .limit
            .is_some_and(|l| patch.time_up || patch.elapsed.is_some_and(|e| e >= l));
        if ran_out {
            patch.time_up = false;
            patch.elapsed = None;
        }
    }

    /// Whether `patch` says something about a question of this session.
    pub fn is_touched_by(&self, patch: &StatePatch) -> bool {
        let known: HashSet<&str> = self.ids.iter().map(String::as_str).collect();
        patch
            .questions
            .iter()
            .any(|(id, _)| known.contains(id.as_str()))
    }

    /// Merges `patch` into this state. `same_base`: the patch is based on this very state; otherwise another device wrote in
    /// between, and then a question that is already checked keeps its answer and the longer time counts.
    pub fn apply(&mut self, patch: StatePatch, same_base: bool) {
        let last = i64::try_from(self.ids.len().saturating_sub(1)).unwrap_or(i64::MAX);
        if let Some(idx) = patch.idx {
            self.idx = idx.min(last);
        }
        if let Some(elapsed) = patch.elapsed {
            self.elapsed = if same_base {
                elapsed
            } else {
                elapsed.max(self.elapsed)
            };
        }
        if patch.lang.is_some() {
            self.lang = patch.lang;
        }
        self.warned |= self.limit.is_some() && patch.warned;
        self.time_up |= self.limit.is_some() && patch.time_up;

        let practice = self.kind == "practice";
        let known: HashSet<&str> = self.ids.iter().map(String::as_str).collect();
        let mut checked: HashSet<String> = self.checked.iter().cloned().collect();
        let mut flags: HashMap<String, bool> = HashMap::new();
        for (id, q) in patch.questions {
            if !known.contains(id.as_str()) {
                continue;
            }
            let check = practice && q.checked;
            if !checked.contains(&id) || (check && same_base) {
                match q.answer {
                    Some(Some(a)) => {
                        self.answers.insert(id.clone(), a);
                    }
                    Some(None) => {
                        self.answers.swap_remove(&id);
                    }
                    None => {}
                }
                match q.strikes {
                    Some(Some(s)) => {
                        self.strikes.insert(id.clone(), s);
                    }
                    Some(None) => {
                        self.strikes.swap_remove(&id);
                    }
                    None => {}
                }
            }
            if let Some(on) = q.flag {
                flags.insert(id.clone(), on);
            }
            if check && checked.insert(id.clone()) {
                self.checked.push(id.clone());
            }
            if checked.contains(&id) {
                self.strikes.swap_remove(&id);
            }
        }
        if !flags.is_empty() {
            self.flags.retain(|id| flags.get(id) != Some(&false));
            let have: HashSet<&str> = self.flags.iter().map(String::as_str).collect();
            let added: Vec<String> = self
                .ids
                .iter()
                .filter(|id| flags.get(*id) == Some(&true) && !have.contains(id.as_str()))
                .cloned()
                .collect();
            self.flags.extend(added);
        }
    }
}

impl StatePatch {
    /// Reads the `patch` of a request; `None` = not a patch. Entries that say nothing are dropped.
    pub fn read(v: Value) -> Option<StatePatch> {
        let Value::Object(mut m) = v else {
            return None;
        };
        let number = |v: Option<Value>, max: i64| match v {
            None => Some(None),
            Some(v) if v.is_number() => whole(&v).map(|n| Some(n.min(max))),
            Some(_) => None,
        };
        let flag = |v: Option<Value>| match v {
            None => Some(None),
            Some(Value::Bool(b)) => Some(Some(b)),
            Some(_) => None,
        };
        // A list, or null = "there is none any more"; absent = not mentioned
        let list =
            |m: &mut Map<String, Value>, name: &str, ok: fn(&Value) -> bool| match m.remove(name) {
                None => Some(None),
                Some(Value::Null) => Some(Some(None)),
                Some(v) if ok(&v) => Some(Some(Some(v))),
                Some(_) => None,
            };
        let lang = match take(&mut m, "lang") {
            None => None,
            Some(Value::String(s)) => known_lang(&Value::String(s)),
            Some(_) => return None,
        };
        let raw = match take(&mut m, "q") {
            None => Map::new(),
            Some(Value::Object(q)) if q.len() <= MAX_IDS => q,
            Some(_) => return None,
        };
        let mut questions = Vec::with_capacity(raw.len());
        for (id, entry) in raw {
            let Value::Object(mut e) = entry else {
                return None;
            };
            let q = QuestionPatch {
                answer: list(&mut e, "a", is_answer)?,
                flag: flag(take(&mut e, "f"))?,
                checked: flag(take(&mut e, "c"))? == Some(true),
                // An empty list means the same as null
                strikes: list(&mut e, "s", |v| is_strikes(v) || v == &json!([]))?
                    .map(|s| s.filter(is_strikes)),
            };
            if q != QuestionPatch::default() {
                questions.push((id, q));
            }
        }
        Some(StatePatch {
            idx: number(take(&mut m, "idx"), i64::MAX)?,
            elapsed: number(take(&mut m, "elapsed"), MAX_ELAPSED)?,
            lang,
            warned: flag(take(&mut m, "warned"))? == Some(true),
            time_up: flag(take(&mut m, "timeUp"))? == Some(true),
            questions,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "0123456789abcdef0123456789abcdef";

    fn practice(v: Value) -> SavedState {
        SavedState::read(v, KEY, "practice", 1_780_000_000).expect("state")
    }

    fn patch(v: Value) -> StatePatch {
        StatePatch::read(v).expect("patch")
    }

    fn base() -> Value {
        json!({
            "v": 1, "ids": ["q1", "q2", "q3"], "answers": {"q1": ["A"], "q2": [0, null]}, "flags": ["q2"],
            "idx": 1, "elapsed": 100, "mode": "all", "sheets": ["Soup"], "kind": "practice", "checked": ["q1"],
            "key": KEY, "startedAt": 1_780_000_000, "lang": "en", "strikes": {"q3": ["B"]}
        })
    }

    #[test]
    fn a_state_comes_back_as_the_browser_wrote_it() {
        assert_eq!(practice(base()).to_json(), base());
        let mut exam = base();
        exam["kind"] = json!("exam");
        exam["checked"] = json!([]);
        exam["limit"] = json!(600);
        exam["warned"] = json!(true);
        exam["timeUp"] = json!(false);
        let s = SavedState::read(exam.clone(), KEY, "exam", 1_780_000_000).expect("state");
        assert_eq!(s.to_json(), exam);
        assert_eq!((s.answered(), s.time_left()), (1, Some(500)));
    }

    #[test]
    fn what_is_not_a_state_is_refused_and_bad_parts_are_left_out() {
        let bad = |f: &dyn Fn(&mut Value)| {
            let mut v = base();
            f(&mut v);
            SavedState::read(v, KEY, "practice", 1).is_none()
        };
        assert!(SavedState::read(json!([]), KEY, "practice", 1).is_none());
        assert!(bad(&|v| v["ids"] = json!([])));
        assert!(bad(&|v| v["ids"] = json!(["q1", 2])));
        assert!(bad(&|v| v["ids"] = json!(["q1", ""])));
        assert!(bad(&|v| v["ids"] = json!(["x".repeat(65)])));
        assert!(bad(&|v| v["ids"] = json!("q1")));
        assert!(bad(&|v| v["ids"] = json!(vec!["q"; MAX_IDS + 1])));
        assert!(bad(&|v| v["answers"] = json!([])));
        assert!(bad(&|v| v["strikes"] = json!("x")));
        assert!(bad(&|v| v["flags"] = json!({})));
        assert!(bad(&|v| v["checked"] = json!(1)));
        assert!(bad(
            &|v| v["key"] = json!("fedcba9876543210fedcba9876543210")
        ));
        assert!(bad(&|v| v["kind"] = json!("exam")));
        assert!(bad(&|v| v["v"] = json!(2)));

        let mut v = base();
        v["answers"] =
            json!({"q1": ["A"], "q2": "A", "q3": [{"x": 1}], "gone": ["B"], "q9": [1.5]});
        v["flags"] = json!(["q2", "q2", "gone", 5]);
        v["strikes"] = json!({"q1": ["B"], "q2": [], "q3": ["C"], "gone": ["A"]});
        v["idx"] = json!(99);
        v["elapsed"] = json!(-4);
        v["lang"] = json!("xx");
        v["mode"] = json!(7);
        v["limit"] = json!(600);
        v["timeUp"] = json!(true);
        v["secret"] = json!("dropped");
        assert_eq!(
            practice(v).to_json(),
            json!({
                "v": 1, "ids": ["q1", "q2", "q3"], "answers": {"q1": ["A"]}, "flags": ["q2"], "idx": 2, "elapsed": 0,
                "mode": "all", "sheets": ["Soup"], "kind": "practice", "checked": ["q1"], "key": KEY,
                "startedAt": 1_780_000_000, "strikes": {"q3": ["C"]}
            })
        );
    }

    #[test]
    fn a_patch_changes_only_what_it_mentions() {
        let mut s = practice(base());
        s.apply(
            patch(json!({"idx": 2, "elapsed": 90, "lang": "zh", "q": {
                "q2": {"a": null, "f": false}, "q3": {"a": ["C"], "c": true, "s": ["A"]}, "gone": {"a": ["A"]}
            }})),
            true,
        );
        let v = s.to_json();
        assert_eq!(v["answers"], json!({"q1": ["A"], "q3": ["C"]}));
        assert_eq!(
            (
                &v["flags"],
                &v["checked"],
                &v["idx"],
                &v["elapsed"],
                &v["lang"]
            ),
            (
                &json!([]),
                &json!(["q1", "q3"]),
                &json!(2),
                &json!(90),
                &json!("zh")
            )
        );
        assert_eq!(
            v.get("strikes"),
            None,
            "a checked question loses its strikes"
        );
    }

    #[test]
    fn a_checked_question_is_settled_for_other_devices() {
        let mut s = practice(base());
        let p = json!({"elapsed": 20, "q": {"q1": {"a": ["B"], "c": true, "s": ["C"], "f": true}}});
        s.apply(patch(p.clone()), false);
        let v = s.to_json();
        assert_eq!(v["answers"]["q1"], json!(["A"]));
        assert_eq!(v["elapsed"], json!(100), "the longer time");
        assert_eq!(
            v["flags"],
            json!(["q2", "q1"]),
            "the flag is not part of the lock"
        );
        // The same without a new check, and based on this very state: still locked
        s.apply(patch(json!({"q": {"q1": {"a": null, "c": false}}})), true);
        assert_eq!(s.to_json()["answers"]["q1"], json!(["A"]));
        assert_eq!(s.to_json()["checked"], json!(["q1"]));
        // The page that checked it may correct it
        s.apply(patch(p), true);
        assert_eq!(s.to_json()["answers"]["q1"], json!(["B"]));
    }

    #[test]
    fn an_exam_has_no_checked_questions() {
        let mut v = base();
        v["kind"] = json!("exam");
        let mut s = SavedState::read(v, KEY, "exam", 1).expect("state");
        s.apply(patch(json!({"q": {"q1": {"a": ["B"], "c": true}}})), false);
        assert_eq!(s.to_json()["checked"], json!([]));
        assert_eq!(s.to_json()["answers"]["q1"], json!(["B"]));
        s.apply(patch(json!({"warned": true, "timeUp": true})), true);
        assert_eq!(s.time_left(), None, "untimed: the two flags mean nothing");
        assert_eq!(s.to_json().get("timeUp"), None);
    }

    #[test]
    fn a_clock_that_ran_out_is_dropped_with_nothing_else() {
        let mut v = base();
        v["kind"] = json!("exam");
        v["checked"] = json!([]);
        let untimed = SavedState::read(v.clone(), KEY, "exam", 1).expect("state");
        v["limit"] = json!(600);
        let timed = SavedState::read(v, KEY, "exam", 1).expect("state");
        let after = |s: &SavedState, p: Value| {
            let mut p = patch(p);
            s.ignore_time_up(&mut p);
            p
        };
        let kept = patch(json!({"idx": 2, "warned": true, "q": {"q3": {"a": ["C"]}}}));
        for over in [
            json!({"idx": 2, "elapsed": 5000, "warned": true, "timeUp": true, "q": {"q3": {"a": ["C"]}}}),
            json!({"idx": 2, "elapsed": 600, "warned": true, "q": {"q3": {"a": ["C"]}}}),
            json!({"idx": 2, "elapsed": 599, "warned": true, "timeUp": true, "q": {"q3": {"a": ["C"]}}}),
        ] {
            assert_eq!(after(&timed, over.clone()), kept, "{over}");
        }
        let running = json!({"idx": 2, "elapsed": 599, "q": {"q3": {"a": ["C"]}}});
        assert_eq!(after(&timed, running.clone()), patch(running));
        let long = json!({"elapsed": 5000, "q": {"q3": {"a": ["C"]}}});
        assert_eq!(after(&untimed, long.clone()), patch(long));
    }

    #[test]
    fn a_copy_that_lacks_a_question_does_not_remove_its_answer() {
        let mut s = practice(base());
        // The page no longer has q1 (deleted from the bank): it is at q3, position 1 of its own list
        let mut v = base();
        v["ids"] = json!(["q2", "q3"]);
        v["answers"] = json!({"q3": ["C"]});
        v["checked"] = json!([]);
        v["flags"] = json!(["q3"]);
        v["strikes"] = json!({});
        v["idx"] = json!(1);
        v["mode"] = json!("weak");
        let copy = practice(v);
        let mut other = s.clone();
        s.replace(copy.clone());
        let got = s.to_json();
        assert_eq!(got["ids"], json!(["q1", "q2", "q3"]));
        assert_eq!(got["answers"], json!({"q1": ["A"], "q3": ["C"]}));
        assert_eq!(
            (&got["flags"], &got["checked"], &got["idx"], &got["mode"]),
            (&json!(["q3"]), &json!(["q1"]), &json!(2), &json!("all"))
        );
        // Based on another revision, what the copy lacks stays as well
        let p = copy.into_patch(&other);
        assert!(other.is_touched_by(&p));
        other.apply(p, false);
        let got = other.to_json();
        assert_eq!(
            got["answers"],
            json!({"q1": ["A"], "q2": [0, null], "q3": ["C"]})
        );
        assert_eq!(
            (&got["flags"], &got["idx"]),
            (&json!(["q2", "q3"]), &json!(2))
        );
    }

    #[test]
    fn patches_with_a_wrong_shape_are_refused() {
        for bad in [
            json!([]),
            json!({"idx": "3"}),
            json!({"elapsed": true}),
            json!({"lang": 1}),
            json!({"warned": "yes"}),
            json!({"q": []}),
            json!({"q": {"q1": 1}}),
            json!({"q": {"q1": {"a": "A"}}}),
            json!({"q": {"q1": {"a": [true]}}}),
            json!({"q": {"q1": {"f": 1}}}),
            json!({"q": {"q1": {"c": "x"}}}),
            json!({"q": {"q1": {"s": [1]}}}),
        ] {
            assert_eq!(StatePatch::read(bad.clone()), None, "{bad}");
        }
        // Entries that say nothing are no entries
        let s = practice(base());
        for idle in [
            json!({}),
            json!({"idx": 1, "elapsed": 340}),
            json!({"idx": null, "lang": null, "q": null}),
            json!({"q": {"q1": {}, "q2": {"c": false}, "gone": {"a": ["A"]}}}),
        ] {
            assert!(!s.is_touched_by(&patch(idle.clone())), "{idle}");
        }
        assert!(s.is_touched_by(&patch(json!({"q": {"q3": {"s": []}}}))));
    }
}
