//! The backend's generation routes (`/internal/ai/gen/*`, `/internal/ai/import/check`): strict parsing of their answers
//! (API-I1 .. I5). `{"ok": false, "reason": r}` is a refusal; anything that does not match its schema is `Unreadable`
//! (the caller fails only its own request).
use crate::gen::{Diff, Kind, Pictures, SeedFull, SourceItem, Stratum, Tri};
use serde_json::Value;

/// A refusal reason of the generation routes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reason {
    Session,
    NotAllowed,
    NotFound,
    AiSource,
    /// `tooFew` with the number of source questions found
    TooFew(i64),
    /// `create` only: no such user (or stamp), or disabled
    User,
    /// `corpus` only: more questions than the hard total of 20 000
    TooMany,
}

/// A good answer is parsed; a refusal is a `Reason`; the rest is unreadable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WireError {
    Refused(Reason),
    Unreadable,
}

fn refusal(v: &Value) -> Option<Reason> {
    let o = v.as_object()?;
    if o.get("ok") != Some(&Value::Bool(false)) {
        return None;
    }
    match o.get("reason")?.as_str()? {
        "session" => Some(Reason::Session),
        "notAllowed" => Some(Reason::NotAllowed),
        "notFound" => Some(Reason::NotFound),
        "aiSource" => Some(Reason::AiSource),
        "user" => Some(Reason::User),
        "tooMany" => Some(Reason::TooMany),
        "tooFew" => Some(Reason::TooFew(o.get("have")?.as_i64()?)),
        _ => None,
    }
}

fn parse_json(bytes: &[u8]) -> Result<Value, WireError> {
    serde_json::from_slice(bytes).map_err(|_| WireError::Unreadable)
}

fn ok_object(bytes: &[u8]) -> Result<serde_json::Map<String, Value>, WireError> {
    let v = parse_json(bytes)?;
    if let Some(r) = refusal(&v) {
        return Err(WireError::Refused(r));
    }
    match v {
        Value::Object(m) if m.get("ok") == Some(&Value::Bool(true)) => Ok(m),
        _ => Err(WireError::Unreadable),
    }
}

fn tri(v: &Value) -> Tri {
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    Tri {
        en: s("en"),
        zh: s("zh"),
        ja: s("ja"),
    }
}

fn kind_of(s: &str) -> Option<Kind> {
    match s {
        "single" => Some(Kind::Single),
        "multi" => Some(Kind::Multi),
        _ => None,
    }
}

fn diff_of(v: Option<&Value>) -> Option<Diff> {
    match v.and_then(Value::as_str) {
        Some("easy") => Some(Diff::Easy),
        Some("mid") => Some(Diff::Mid),
        Some("hard") => Some(Diff::Hard),
        _ => None,
    }
}

/// The pictures of a corpus item's stem, `{"n", "alt"?}`; missing (an older backend) or malformed = none.
fn pictures_of(v: Option<&Value>) -> Option<Pictures> {
    let v = v?;
    let n = usize::try_from(v.get("n")?.as_u64()?).ok()?;
    (n > 0).then(|| Pictures {
        n,
        alt: v
            .get("alt")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
    })
}

/// The user a session belongs to (API-I1 / I5).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionUser {
    pub id: i64,
    pub username: String,
    pub role: String,
}

fn user_of(m: &serde_json::Map<String, Value>) -> Result<SessionUser, WireError> {
    let u = m.get("user").ok_or(WireError::Unreadable)?;
    let id = u.get("id").and_then(Value::as_i64).filter(|n| *n > 0);
    let name = u.get("username").and_then(Value::as_str);
    let role = u.get("role").and_then(Value::as_str);
    match (id, name, role) {
        (Some(id), Some(n), Some(r)) if r == "admin" || r == "user" => Ok(SessionUser {
            id,
            username: n.to_string(),
            role: r.to_string(),
        }),
        _ => Err(WireError::Unreadable),
    }
}

/// `/internal/ai/import/check` (API-I5).
pub fn parse_import_check(bytes: &[u8]) -> Result<SessionUser, WireError> {
    user_of(&ok_object(bytes)?)
}

/// [`parse_import_check`] for a request that carried a bank name: the user and whether that name is already taken
/// (`nameTaken`; an answer without it counts as free).
pub fn parse_import_check_named(bytes: &[u8]) -> Result<(SessionUser, bool), WireError> {
    let m = ok_object(bytes)?;
    let taken = m.get("nameTaken").and_then(Value::as_bool).unwrap_or(false);
    Ok((user_of(&m)?, taken))
}

/// A good `/internal/ai/gen/source` answer (API-I1).
#[derive(Debug, Clone)]
pub struct SourceReply {
    pub user: SessionUser,
    pub total: i64,
    pub banks: Vec<(i64, String)>,
    pub strata: Vec<Stratum>,
    pub items: Vec<SourceItem>,
    /// Stems of earlier AI banks (en, zh) against repeats
    pub previous: Vec<Tri>,
}

pub fn parse_source(bytes: &[u8]) -> Result<SourceReply, WireError> {
    let m = ok_object(bytes)?;
    let user = user_of(&m)?;
    let total = m
        .get("total")
        .and_then(Value::as_i64)
        .ok_or(WireError::Unreadable)?;
    let arr = |k: &str| -> Result<&Vec<Value>, WireError> {
        m.get(k)
            .and_then(Value::as_array)
            .ok_or(WireError::Unreadable)
    };
    let mut banks = Vec::new();
    for b in arr("banks")? {
        let id = b.get("id").and_then(Value::as_i64);
        let name = b.get("name").and_then(Value::as_str);
        match (id, name) {
            (Some(id), Some(n)) => banks.push((id, n.to_string())),
            _ => return Err(WireError::Unreadable),
        }
    }
    let mut strata = Vec::new();
    for s in arr("strata")? {
        let bank = s.get("bank").and_then(Value::as_i64);
        let sheet = s.get("sheet").and_then(Value::as_str);
        let n = s.get("n").and_then(Value::as_u64);
        let multi = s.get("multi").and_then(Value::as_u64);
        match (bank, sheet, n, multi) {
            (Some(bank), Some(sheet), Some(n), Some(multi)) => strata.push(Stratum {
                bank,
                sheet: sheet.to_string(),
                n: n as usize,
                multi: multi as usize,
            }),
            _ => return Err(WireError::Unreadable),
        }
    }
    let mut items = Vec::new();
    for i in arr("items")? {
        let id = i.get("id").and_then(Value::as_str);
        let s = i.get("s").and_then(Value::as_u64);
        let kind = i.get("kind").and_then(Value::as_str).and_then(kind_of);
        let opts = i.get("opts").and_then(Value::as_u64);
        let right = i.get("right").and_then(Value::as_u64);
        match (id, s, kind, opts, right) {
            (Some(id), Some(s), Some(kind), Some(opts), Some(right))
                if (s as usize) < strata.len() && opts <= 255 && right <= 255 =>
            {
                items.push(SourceItem {
                    id: id.to_string(),
                    stratum: s as usize,
                    kind,
                    opts: opts as u8,
                    right: right as u8,
                    diff: diff_of(i.get("diff")),
                    stem: tri(i.get("stem").unwrap_or(&Value::Null)),
                });
            }
            _ => return Err(WireError::Unreadable),
        }
    }
    let previous = m
        .get("previous")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(tri).collect())
        .unwrap_or_default();
    Ok(SourceReply {
        user,
        total,
        banks,
        strata,
        items,
        previous,
    })
}

/// One page of `/internal/ai/gen/corpus` (v1.3): every active single / multiple-choice question of the source, in source
/// order, in all the languages each has. `banks`, `strata` and `previous` are only on the first page.
#[derive(Debug, Clone)]
pub struct CorpusPage {
    pub user_id: i64,
    pub total: i64,
    /// The offset of the next page, `None` on the last
    pub next: Option<i64>,
    pub banks: Vec<(i64, String)>,
    pub strata: Vec<Stratum>,
    pub previous: Vec<Tri>,
    pub items: Vec<SeedFull>,
}

/// The correct options of a corpus item: letters (`"A"`) as in the seeds answer, or 0-based positions.
fn corpus_answer(v: &Value, n_options: usize) -> Option<Vec<u8>> {
    let mut pos: Vec<u8> = Vec::new();
    for a in v.as_array()? {
        let p = match a {
            Value::String(s) if s.len() == 1 && s.as_bytes()[0].is_ascii_uppercase() => {
                s.as_bytes()[0] - b'A'
            }
            Value::Number(n) => u8::try_from(n.as_u64()?).ok()?,
            _ => return None,
        };
        if usize::from(p) >= n_options || pos.contains(&p) {
            return None;
        }
        pos.push(p);
    }
    pos.sort_unstable();
    Some(pos)
}

pub fn parse_corpus(bytes: &[u8]) -> Result<CorpusPage, WireError> {
    let m = ok_object(bytes)?;
    let user_id = m
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(Value::as_i64)
        .filter(|n| *n > 0)
        .ok_or(WireError::Unreadable)?;
    let total = m
        .get("total")
        .and_then(Value::as_i64)
        .filter(|n| *n >= 0)
        .ok_or(WireError::Unreadable)?;
    let next = match m.get("next") {
        Some(Value::Null) | None => None,
        Some(v) => Some(v.as_i64().filter(|n| *n > 0).ok_or(WireError::Unreadable)?),
    };
    let mut banks = Vec::new();
    for b in m
        .get("banks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        match (
            b.get("id").and_then(Value::as_i64),
            b.get("name").and_then(Value::as_str),
        ) {
            (Some(id), Some(n)) => banks.push((id, n.to_string())),
            _ => return Err(WireError::Unreadable),
        }
    }
    let mut strata = Vec::new();
    for s in m
        .get("strata")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        match (
            s.get("bank").and_then(Value::as_i64),
            s.get("sheet").and_then(Value::as_str),
            s.get("n").and_then(Value::as_u64),
            s.get("multi").and_then(Value::as_u64),
        ) {
            (Some(bank), Some(sheet), Some(n), Some(multi)) => strata.push(Stratum {
                bank,
                sheet: sheet.to_string(),
                n: n as usize,
                multi: multi as usize,
            }),
            _ => return Err(WireError::Unreadable),
        }
    }
    let previous = m
        .get("previous")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(tri).collect())
        .unwrap_or_default();
    let mut items = Vec::new();
    for i in m
        .get("items")
        .and_then(Value::as_array)
        .ok_or(WireError::Unreadable)?
    {
        let id = i.get("id").and_then(Value::as_str);
        let sheet = i.get("sheet").and_then(Value::as_str);
        let kind = i.get("kind").and_then(Value::as_str).and_then(kind_of);
        let opts = i.get("options").and_then(Value::as_array);
        let (Some(id), Some(sheet), Some(kind), Some(opts)) = (id, sheet, kind, opts) else {
            return Err(WireError::Unreadable);
        };
        let options: Vec<Tri> = opts.iter().map(tri).collect();
        let answer = i
            .get("answer")
            .and_then(|a| corpus_answer(a, options.len()))
            .ok_or(WireError::Unreadable)?;
        items.push(SeedFull {
            id: id.to_string(),
            sheet: sheet.to_string(),
            kind,
            stem: tri(i.get("stem").unwrap_or(&Value::Null)),
            options,
            answer,
            explanation: tri(i.get("explanation").unwrap_or(&Value::Null)),
            diff: diff_of(i.get("diff")),
            pictures: pictures_of(i.get("pictures")),
        });
    }
    Ok(CorpusPage {
        user_id,
        total,
        next,
        banks,
        strata,
        previous,
        items,
    })
}

/// A good `/internal/ai/gen/seeds` answer (API-I2): the seeds by id.
pub fn parse_seeds(bytes: &[u8]) -> Result<Vec<SeedFull>, WireError> {
    let m = ok_object(bytes)?;
    let items = m
        .get("items")
        .and_then(Value::as_array)
        .ok_or(WireError::Unreadable)?;
    let mut out = Vec::new();
    for i in items {
        let id = i.get("id").and_then(Value::as_str);
        let kind = i.get("kind").and_then(Value::as_str).and_then(kind_of);
        let sheet = i.get("sheet").and_then(Value::as_str);
        let opts = i.get("options").and_then(Value::as_array);
        let answer = i.get("answer").and_then(Value::as_array);
        let (Some(id), Some(kind), Some(sheet), Some(opts), Some(answer)) =
            (id, kind, sheet, opts, answer)
        else {
            return Err(WireError::Unreadable);
        };
        let options: Vec<Tri> = opts.iter().map(tri).collect();
        let mut pos: Vec<u8> = Vec::new();
        for a in answer {
            let letter = a.as_str().unwrap_or("");
            let b = letter.as_bytes();
            if b.len() != 1 || !b[0].is_ascii_uppercase() {
                return Err(WireError::Unreadable);
            }
            pos.push(b[0] - b'A');
        }
        out.push(SeedFull {
            id: id.to_string(),
            sheet: sheet.to_string(),
            kind,
            stem: tri(i.get("stem").unwrap_or(&Value::Null)),
            options,
            answer: pos,
            explanation: tri(i.get("explanation").unwrap_or(&Value::Null)),
            diff: diff_of(i.get("diff")),
            pictures: None,
        });
    }
    Ok(out)
}

/// A good `/internal/ai/gen/create` answer (API-I3).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreateReply {
    pub bank_id: i64,
    pub name: String,
    pub created: bool,
}

pub fn parse_create(bytes: &[u8]) -> Result<CreateReply, WireError> {
    let m = ok_object(bytes)?;
    match (
        m.get("bankId").and_then(Value::as_i64),
        m.get("name").and_then(Value::as_str),
        m.get("created").and_then(Value::as_bool),
    ) {
        (Some(bank_id), Some(name), Some(created)) => Ok(CreateReply {
            bank_id,
            name: name.to_string(),
            created,
        }),
        _ => Err(WireError::Unreadable),
    }
}

/// The bank `/internal/ai/gen/lookup` found for a job key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundBank {
    pub bank_id: i64,
    pub name: String,
    /// The number of questions really saved; `None` when the backend does not know it (it then answers 0)
    pub made: Option<i64>,
}

/// A good `/internal/ai/gen/lookup` answer (API-I4): the bank of a job key, if any.
pub fn parse_lookup(bytes: &[u8]) -> Result<Option<FoundBank>, WireError> {
    let m = ok_object(bytes)?;
    match m.get("bank") {
        Some(Value::Null) => Ok(None),
        Some(b) => match (
            b.get("id").and_then(Value::as_i64),
            b.get("name").and_then(Value::as_str),
        ) {
            (Some(bank_id), Some(name)) => Ok(Some(FoundBank {
                bank_id,
                name: name.to_string(),
                made: b.get("made").and_then(Value::as_i64).filter(|n| *n > 0),
            })),
            _ => Err(WireError::Unreadable),
        },
        None => Err(WireError::Unreadable),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn b(v: Value) -> Vec<u8> {
        v.to_string().into_bytes()
    }

    #[test]
    fn refusals() {
        for (reason, want) in [
            ("session", Reason::Session),
            ("notAllowed", Reason::NotAllowed),
            ("notFound", Reason::NotFound),
            ("aiSource", Reason::AiSource),
            ("user", Reason::User),
        ] {
            assert_eq!(
                parse_import_check(&b(json!({"ok": false, "reason": reason}))),
                Err(WireError::Refused(want))
            );
        }
        assert_eq!(
            parse_source(&b(json!({"ok": false, "reason": "tooFew", "have": 18}))).map(|_| ()),
            Err(WireError::Refused(Reason::TooFew(18)))
        );
        assert_eq!(
            parse_import_check(&b(json!({"ok": false, "reason": "weird"}))),
            Err(WireError::Unreadable)
        );
        assert_eq!(parse_import_check(b"not json"), Err(WireError::Unreadable));
    }

    #[test]
    fn a_corpus_page_keeps_absent_languages_empty_and_reads_both_answer_forms() {
        let page = parse_corpus(&b(json!({
            "ok": true, "user": {"id": 7}, "total": 3, "next": 2,
            "banks": [{"id": 3, "name": "Kitchen basics"}],
            "strata": [{"bank": 3, "sheet": "Ovens", "n": 3, "multi": 1}],
            "previous": [{"en": "an old stem"}],
            "items": [
                {"id": "ab12", "sheet": "Ovens", "kind": "single",
                 "stem": {"en": "Which tool?", "zh": "哪个工具？"},
                 "options": [{"en": "a"}, {"en": "b"}], "answer": [1],
                 "explanation": {"en": "because"}, "diff": null},
                {"id": "cd34", "sheet": "Ovens", "kind": "multi",
                 "stem": {"ja": "どれ？"},
                 "options": [{"ja": "a"}, {"ja": "b"}, {"ja": "c"}], "answer": ["C", "A"],
                 "explanation": {}, "diff": "hard"}
            ]
        })))
        .expect("page");
        assert_eq!((page.user_id, page.total, page.next), (7, 3, Some(2)));
        assert_eq!(page.strata[0].n, 3);
        assert_eq!(page.previous[0].en, "an old stem");
        assert_eq!(page.items[0].answer, vec![1]);
        assert_eq!(
            page.items[0].stem.ja, "",
            "an absent language is an empty text"
        );
        assert_eq!(page.items[1].answer, vec![0, 2]);
        assert_eq!(page.items[1].diff, Some(Diff::Hard));
        // a later page has no banks / strata
        let last = parse_corpus(&b(json!({
            "ok": true, "user": {"id": 7}, "total": 3, "next": null, "items": []
        })))
        .expect("last");
        assert!(last.next.is_none() && last.banks.is_empty() && last.items.is_empty());
    }

    #[test]
    fn the_pictures_of_a_corpus_item_are_read_leniently() {
        for (sent, want) in [
            (json!({"n": 2, "alt": "a ladle"}), Some((2, "a ladle"))),
            (json!({"n": 1}), Some((1, ""))),
            (json!({"n": 0}), None),
            (json!({"alt": "no number"}), None),
            (json!("two"), None),
            (Value::Null, None),
        ] {
            let page = parse_corpus(&b(json!({
                "ok": true, "user": {"id": 1}, "total": 1, "next": null,
                "items": [{"id": "a", "sheet": "S", "kind": "single", "stem": {"en": "x"},
                           "options": [{"en": "p"}, {"en": "q"}], "answer": [0], "pictures": sent}]
            })))
            .expect("page");
            let got = page.items[0].pictures.as_ref();
            assert_eq!(got.map(|p| (p.n, p.alt.as_str())), want);
        }
    }

    #[test]
    fn a_corpus_page_with_a_bad_answer_or_the_too_many_refusal() {
        for bad in [
            json!([5]),
            json!(["a"]),
            json!([0, 0]),
            json!("A"),
            json!([1.5]),
        ] {
            let v = json!({"ok": true, "user": {"id": 7}, "total": 1, "next": null, "items": [
                {"id": "x", "sheet": "S", "kind": "single", "stem": {}, "options": [{}, {}],
                 "answer": bad, "explanation": {}}]});
            assert_eq!(parse_corpus(&b(v)).map(|_| ()), Err(WireError::Unreadable));
        }
        assert_eq!(
            parse_corpus(&b(json!({"ok": false, "reason": "tooMany"}))).map(|_| ()),
            Err(WireError::Refused(Reason::TooMany))
        );
    }

    #[test]
    fn import_check() {
        let u = parse_import_check(&b(
            json!({"ok": true, "user": {"id": 12, "username": "alexandra_k", "role": "user"}}),
        ))
        .expect("ok");
        assert_eq!(
            (u.id, u.username.as_str(), u.role.as_str()),
            (12, "alexandra_k", "user")
        );
        assert_eq!(
            parse_import_check(&b(
                json!({"ok": true, "user": {"id": 0, "username": "x", "role": "user"}})
            )),
            Err(WireError::Unreadable)
        );
    }

    #[test]
    fn a_source_answer() {
        let ans = json!({
            "ok": true,
            "user": {"id": 12, "username": "alexandra_k", "role": "user"},
            "total": 57,
            "banks": [{"id": 3, "name": "Kitchen basics"}],
            "strata": [{"bank": 3, "sheet": "Ovens", "n": 30, "multi": 4}],
            "items": [{"id": "1f2e3d4c5b6a", "s": 0, "kind": "single", "opts": 4, "right": 1, "diff": "mid",
                       "stem": {"en": "Which tool?", "zh": "哪种工具？", "ja": "どの道具？"}},
                      {"id": "aa", "s": 0, "kind": "multi", "opts": 5, "right": 2, "diff": null,
                       "stem": {"en": "x", "zh": "", "ja": ""}}],
            "previous": [{"en": "old", "zh": "旧"}]
        });
        let r = parse_source(&b(ans.clone())).expect("ok");
        assert_eq!(r.total, 57);
        assert_eq!(r.banks, vec![(3, "Kitchen basics".to_string())]);
        assert_eq!(r.strata[0].n, 30);
        assert_eq!(r.items[0].diff, Some(Diff::Mid));
        assert_eq!(r.items[1].diff, None);
        assert_eq!(r.items[1].kind, Kind::Multi);
        assert_eq!(r.previous[0].en, "old");
        assert_eq!(r.previous[0].ja, "");
        // a stratum index out of range, an unknown kind
        let mut bad = ans.clone();
        bad["items"][0]["s"] = json!(7);
        assert_eq!(
            parse_source(&b(bad)).map(|_| ()),
            Err(WireError::Unreadable)
        );
        let mut bad = ans;
        bad["items"][0]["kind"] = json!("hotspot");
        assert_eq!(
            parse_source(&b(bad)).map(|_| ()),
            Err(WireError::Unreadable)
        );
    }

    #[test]
    fn seeds_answer_letters_become_positions() {
        let ans = json!({"ok": true, "items": [{
            "id": "abc", "kind": "single", "sheet": "Ovens", "diff": "hard",
            "stem": {"en": "Q", "zh": "题", "ja": "問"},
            "options": [{"key": "A", "en": "a", "zh": "甲", "ja": "あ"}, {"key": "B", "en": "b", "zh": "乙", "ja": "い"}],
            "answer": ["B"],
            "explanation": {"en": "e", "zh": "解", "ja": "説"}}]});
        let s = parse_seeds(&b(ans.clone())).expect("ok");
        assert_eq!(s[0].answer, vec![1]);
        assert_eq!(s[0].options.len(), 2);
        assert_eq!(s[0].diff, Some(Diff::Hard));
        let mut bad = ans;
        bad["items"][0]["answer"] = json!(["b"]);
        assert_eq!(parse_seeds(&b(bad)), Err(WireError::Unreadable));
    }

    #[test]
    fn create_and_lookup() {
        let c = parse_create(&b(
            json!({"ok": true, "bankId": 41, "name": "N", "created": false}),
        ))
        .expect("ok");
        assert_eq!((c.bank_id, c.created), (41, false));
        assert_eq!(
            parse_create(&b(json!({"ok": false, "reason": "notAllowed"}))),
            Err(WireError::Refused(Reason::NotAllowed))
        );
        assert_eq!(
            parse_lookup(&b(json!({"ok": true, "bank": null}))),
            Ok(None)
        );
        let l = parse_lookup(&b(
            json!({"ok": true, "bank": {"id": 4, "name": "x", "made": 20, "goal": 20}}),
        ))
        .expect("ok")
        .expect("bank");
        assert_eq!((l.bank_id, l.made), (4, Some(20)));
        for bank in [
            json!({"id": 4, "name": "x"}),
            json!({"id": 4, "name": "x", "made": 0, "goal": 0}),
        ] {
            let l = parse_lookup(&b(json!({"ok": true, "bank": bank})))
                .expect("ok")
                .expect("bank");
            assert_eq!(l.made, None);
        }
        assert_eq!(
            parse_lookup(&b(json!({"ok": true}))),
            Err(WireError::Unreadable)
        );
    }
}
