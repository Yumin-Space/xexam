//! v3.5: `GET /api/bank` copies the stored question texts instead of parsing and writing them again (PF-3), and the library
//! is read in bank order from the index (DB-4). The new body must equal the old one byte for byte. Made-up data only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "push_common/mod.rs"]
mod pc;

use dbc::{hotspot, multi, open_fixed, sheet, single};
use pc::Env;
use rusqlite::{params, Connection};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::Path;
use xexam_backend::api::json::py_json;
use xexam_backend::database::Store;
use xexam_backend::models::{BankScope, ExplainText, ImportTarget, Question};

fn only(ids: &[i64]) -> BankScope {
    BankScope::Only(ids.iter().copied().collect::<BTreeSet<_>>())
}

/// The new builder against the old one (the value tree written by the API's writer).
fn assert_same(s: &Store, scope: &BankScope, what: &str) -> Vec<u8> {
    let old = py_json(&s.bank_as(scope).expect("old"));
    let new = s.bank_json_as(scope).expect("new");
    assert_eq!(
        String::from_utf8_lossy(&new),
        String::from_utf8_lossy(&old),
        "{what}"
    );
    new
}

fn import(s: &Store, file: &str, names: &[&str], qs: &[Question]) -> i64 {
    let sheets: Vec<_> = names
        .iter()
        .map(|n| {
            let usable = qs.iter().filter(|q| q.sheet == *n).count();
            sheet(n, i64::try_from(usable).expect("count"))
        })
        .collect();
    s.apply_import_for(ImportTarget::New, file, &sheets, qs)
        .expect("import")
        .expect("bank")
        .1
}

/// Every kind of question, with awkward characters in every text.
fn all_kinds(sheet: &str, prefix: &str) -> Vec<Question> {
    let odd = "Quote \" slash / back \\ tab\t line\nbreak \u{1} \u{8} \u{c} \u{1f} \u{7f} \u{2028} é 题 😀 {}[]: \", \"id\": 1}";
    let mut single = single(sheet, &format!("{prefix}-1"), odd, 1);
    let text = ExplainText {
        note: odd.to_string(),
        explanation: odd.to_string(),
        mnemonic: String::new(),
    };
    single.explain = Some(xexam_backend::models::Explain {
        en: Some(text.clone()),
        zh: None,
        ja: Some(text),
    });
    single.english = odd.to_string();
    single.en = single.zh.clone();
    single.ja = single.zh.clone();
    single.lang = "en".to_string();
    let mut bare = multi(sheet, &format!("{prefix}-4"), "", 4);
    bare.options.clear();
    bare.zh = None;
    vec![
        single,
        multi(sheet, &format!("{prefix}-2"), "Pick two \u{1F600}", 2),
        hotspot(sheet, &format!("{prefix}-3"), "Yes or no?", 3),
        bare,
    ]
}

#[test]
fn the_copied_body_equals_the_old_one_for_every_kind_and_scope() {
    let dir = dbc::tmp();
    let s = open_fixed(&dir.path().join("xexam.db"));
    assert_same(&s, &BankScope::All, "no questions");
    assert_same(&s, &only(&[]), "no banks");

    let odd_sheet = "Tab\t \"q\" \\ \u{1} 😀 题";
    let mut first = all_kinds("Colours", "c");
    first.extend(all_kinds(odd_sheet, "o"));
    let a = import(&s, "colours \"1\" 题.xlsx", &["Colours", odd_sheet], &first);
    assert_same(&s, &BankScope::All, "one bank");
    // the same sheet name in a second bank, and a third one
    let b = import(&s, "food.xlsx", &["Colours"], &all_kinds("Colours", "f"));
    let c = import(&s, "trees.xlsx", &["Trees"], &all_kinds("Trees", "t"));
    let body = assert_same(&s, &BankScope::All, "three banks");
    let v: Value = serde_json::from_slice(&body).expect("json");
    assert_eq!(v["questions"].as_array().map(Vec::len), Some(16));
    for ids in [&[a][..], &[b, c], &[a, c], &[a, b, c], &[c, 999], &[]] {
        assert_same(&s, &only(ids), &format!("{ids:?}"));
    }
    // retired rows: one sheet left out of a re-import
    s.apply_import_for(
        ImportTarget::Bank(a),
        "colours 2.xlsx",
        &[sheet("Colours", 4)],
        &all_kinds("Colours", "c"),
    )
    .expect("import")
    .expect("bank");
    let body = assert_same(&s, &BankScope::All, "retired rows");
    let v: Value = serde_json::from_slice(&body).expect("json");
    assert_eq!(v["questions"].as_array().map(Vec::len), Some(12));
    assert_same(&s, &only(&[a]), "retired rows, one bank");
}

fn put(c: &Connection, id: &str, seq: i64, bank: Option<i64>, active: bool, data: &str) {
    c.execute(
        "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
         VALUES(?1, 'Trees', ?2, ?2, ?3, ?4, '2026-01-01 10:00', '2026-01-01 10:00', ?5)",
        params![id, seq, data, active, bank],
    )
    .expect("question");
}

fn put_bank(c: &Connection, name: &str) -> i64 {
    c.execute(
        "INSERT INTO banks(name, filename, legacy_ids, created_at, updated_at, owner_id) \
         VALUES(?1, 's.xlsx', 0, '2026-01-01 10:00', '2026-01-01 10:00', 1)",
        [name],
    )
    .expect("bank");
    c.last_insert_rowid()
}

fn raw(p: &Path) -> Connection {
    Connection::open(p).expect("raw open")
}

/// Texts the backend never writes itself: copied when that is safe, through the old builder otherwise, never different.
#[test]
fn unusual_stored_texts_give_the_same_answer() {
    for data in [
        "{}",
        r#"{"stem": "x", "bank": 9}"#,
        r#"{"id": "other", "stem": "x"}"#,
        r#"{"sheet": "other", "row": 3}"#,
        r#"{"\u0062ank": 9, "stem": "x"}"#,
        r#"{"stem": {"id": 1, "bank": 2, "row": [3], "sheet": null}}"#,
        "{ }",
        " {\"stem\": \"x\"}",
        "{\"stem\": \"x\"}\n",
    ] {
        let dir = dbc::tmp();
        let db = dir.path().join("xexam.db");
        let s = open_fixed(&db);
        let c = raw(&db);
        let bank = put_bank(&c, "Trees");
        put(&c, "t1", 1, Some(bank), true, r#"{"stem": "first"}"#);
        put(&c, "t2", 2, Some(bank), true, data);
        put(&c, "t3", 3, None, true, r#"{"stem": "no bank"}"#);
        let body = assert_same(&s, &BankScope::All, data);
        let v: Value = serde_json::from_slice(&body).expect("json");
        // The question without a bank comes first
        assert_eq!(v["questions"][0]["bank"], Value::Null, "{data}");
        assert_eq!(v["questions"][2]["id"], "t2", "{data}");
        assert_eq!(v["questions"][2]["bank"], bank, "{data}");
        assert_same(&s, &only(&[bank]), data);
    }
    // Texts that are not one JSON object stay an error, not a broken body
    for data in ["[1]", "", "{", r#"{"a": 1}, {"b": 2}"#, r#"{"a": x}"#] {
        let dir = dbc::tmp();
        let db = dir.path().join("xexam.db");
        let s = open_fixed(&db);
        let c = raw(&db);
        let bank = put_bank(&c, "Trees");
        put(&c, "t1", 1, Some(bank), true, data);
        assert!(s.bank_as(&BankScope::All).is_err(), "{data}");
        assert!(s.bank_json_as(&BankScope::All).is_err(), "{data}");
    }
}

/// DB-4: banks by ascending id, each in `seq` order, whatever order the rows were written in; no full sort of the rows.
#[test]
fn the_library_is_listed_bank_by_bank_in_seq_order() {
    let dir = dbc::tmp();
    let db = dir.path().join("xexam.db");
    let s = open_fixed(&db);
    let c = raw(&db);
    let banks: Vec<i64> = ["A", "B", "C"].iter().map(|n| put_bank(&c, n)).collect();
    // interleaved, the highest seq first, every seq in every bank, every fifth row retired
    let mut want: Vec<(i64, i64)> = Vec::new();
    for seq in (0..30).rev() {
        for &b in banks.iter().rev() {
            let active = seq % 5 != 0;
            put(
                &c,
                &format!("q{b}-{seq}"),
                seq,
                Some(b),
                active,
                r#"{"stem": "x"}"#,
            );
            if active {
                want.push((b, seq));
            }
        }
    }
    want.sort_unstable();
    let ids = |v: &Value| -> Vec<String> {
        v["questions"]
            .as_array()
            .expect("questions")
            .iter()
            .map(|q| q["id"].as_str().expect("id").to_string())
            .collect()
    };
    let all = s.bank().expect("bank");
    let expected: Vec<String> = want.iter().map(|(b, q)| format!("q{b}-{q}")).collect();
    assert_eq!(ids(&all), expected);
    assert_eq!(all, s.bank_as(&only(&banks)).expect("only"));
    assert_same(&s, &BankScope::All, "interleaved");
}

/// Over HTTP: the body, its length, HEAD and the 304 answer.
#[tokio::test]
async fn the_route_sends_the_same_body_headers_and_304() {
    let e = Env::new();
    e.import_new(None, "Herbs", 5);
    let herbs = e.import_new(None, "Trees", 3);
    let kim = e.user("kim");
    e.grant(kim, herbs);
    for name in ["admin", "kim"] {
        let cookie = e.login(name).await;
        let r = e.get("/api/bank", &cookie).await;
        assert_eq!(r.status, 200);
        let scope = e.viewer(e.user(name)).scope;
        assert_eq!(r.body, py_json(&e.store.bank_as(&scope).expect("bank")));
        assert_eq!(
            r.header("content-type").as_deref(),
            Some("application/json; charset=utf-8")
        );
        let len = r.body.len().to_string();
        assert_eq!(r.header("content-length"), Some(len.clone()));
        let etag = r.header("etag").expect("etag");
        let head = e.call("HEAD", "/api/bank", Some(&cookie), None).await;
        assert_eq!((head.status.as_u16(), head.body.len()), (200, 0));
        assert_eq!(head.header("content-length"), Some(len));
        assert_eq!(head.header("etag"), Some(etag.clone()));
        let again = apic::send(
            &e.router,
            apic::build(
                "GET",
                "/api/bank",
                Some(pc::HOST),
                &[
                    ("cookie", cookie.as_bytes()),
                    ("if-none-match", etag.as_bytes()),
                ],
                axum::body::Body::empty(),
            ),
        )
        .await;
        assert_eq!((again.status.as_u16(), again.body.len()), (304, 0));
        // GET /api/banks is written the same way as before
        let r = e.get("/api/banks", &cookie).await;
        let v = e.store.banks_as(&e.viewer(e.user(name))).expect("banks");
        assert_eq!(r.body, py_json(&v));
    }
}
