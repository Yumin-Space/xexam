//! v3.7: pictures from the upload to the browser: the import (preview, diff, storage, clean-up), `GET /api/figure`, schema 14,
//! the `import` command, the staging budget, the bank read for a download, and what the AI service is told about pictures.
//! Real router and database, workbooks built here. Made-up questions and users only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "figure_common/mod.rs"]
mod fc;
#[path = "push_common/mod.rs"]
mod pc;

use apic::{build, send, Resp};
use axum::body::Body;
use fc::{at, pic, pic_with, png, png_of, sheet, small_in, two, xlsx};
use pc::{Env, HOST, ORIGIN, TOKEN};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::path::Path;
use xexam_backend::auth;
use xexam_backend::models::{BankScope, ImportTarget, ParsedWorkbook, Viewer};
use xexam_backend::parser::parse_workbook;
use xexam_backend::services::estimated_bytes;

const GONE: &str = "这张图不存在。";

// ---------------------------------------------------------------- helpers

/// A workbook of three questions (rows 2-4). `pictures`: (cell, picture); each is one media file.
fn book(pictures: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let names: Vec<String> = (0..pictures.len())
        .map(|i| format!("image{i}.png"))
        .collect();
    let mut s = sheet("Soup", 3);
    for ((cell, _), name) in pictures.iter().zip(&names) {
        s = s.media(name, name).with(small_in(cell, name));
    }
    let parts: Vec<(&str, Vec<u8>)> = names
        .iter()
        .zip(pictures)
        .map(|(n, (_, bytes))| (n.as_str(), bytes.clone()))
        .collect();
    xlsx(&[s], &parts)
}

fn a_picture(tag: &str) -> Vec<u8> {
    png(1080, 1350, tag)
}

async fn upload(e: &Env, cookie: &str, target: &str, data: Vec<u8>) -> Value {
    let len = data.len().to_string();
    let r = send(
        &e.router,
        build(
            "POST",
            "/api/upload",
            Some(HOST),
            &[
                ("cookie", cookie.as_bytes()),
                ("origin", ORIGIN.as_bytes()),
                ("content-type", b"application/octet-stream"),
                ("content-length", len.as_bytes()),
                ("x-bank-target", target.as_bytes()),
                ("x-filename", b"soup.xlsx"),
            ],
            Body::from(data),
        ),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

async fn confirm(e: &Env, cookie: &str, preview: &Value) -> Value {
    let r = e
        .post(
            "/api/import/confirm",
            cookie,
            json!({ "token": preview["token"] }),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

/// Uploads and confirms; the bank id and the result.
async fn import(e: &Env, cookie: &str, target: &str, data: Vec<u8>) -> (i64, Value) {
    let preview = upload(e, cookie, target, data).await;
    let done = confirm(e, cookie, &preview).await;
    (
        done["bankId"].as_i64().expect("bankId"),
        done["result"].clone(),
    )
}

fn hashes(e: &Env, bank: i64) -> Vec<String> {
    let c = e.raw();
    let mut st = c
        .prepare("SELECT hash FROM bank_figures WHERE bank_id=?1 ORDER BY hash")
        .expect("prepare");
    let rows = st.query_map([bank], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

/// What the library answer of `cookie` says about the pictures of the question in `row`.
async fn figures(e: &Env, cookie: &str, bank: i64, row: i64) -> Vec<Value> {
    let lib = e.get("/api/bank", cookie).await.json();
    let qs = lib["questions"].as_array().expect("questions").clone();
    qs.iter()
        .find(|q| q["bank"] == bank && q["row"] == row)
        .expect("question")["figures"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

fn url(bank: i64, hash: &str) -> String {
    format!("/api/figure?bank={bank}&hash={hash}")
}

fn counts(plan: &Value) -> (i64, i64, i64, i64, i64) {
    let n = |k: &str| plan[k].as_i64().expect("count");
    (
        n("added"),
        n("updated"),
        n("unchanged"),
        n("removed"),
        n("restored"),
    )
}

// ---------------------------------------------------------------- import

#[tokio::test]
async fn preview_import_and_re_import() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let small = png(200, 200, "s");
    let data = book(&[
        ("A2", a_picture("a")),
        ("D2", a_picture("d")),
        ("E3", small),
        ("F4", b"no picture".to_vec()),
    ]);
    let p = upload(&e, &admin, "new", data.clone()).await;
    assert_eq!(
        (p["figures"].clone(), p.get("figuresLost")),
        (json!(3), None)
    );
    assert_eq!(p["sheets"][0]["figures"], json!([1, 0, 0, 1, 1, 0]));
    assert_eq!(
        p["sheets"][0]["figureNotes"],
        json!([{"cell": "F4", "code": "format"}, {"cell": "E3", "code": "small", "w": 200}])
    );
    assert!(p["sheets"][0].get("figureNotesMore").is_none());
    assert!(p["sheets"][0].get("figureNotesRefused").is_none());
    assert_eq!(
        e.int("SELECT COUNT(*) FROM bank_figures"),
        0,
        "a preview writes nothing"
    );

    let done = confirm(&e, &admin, &p).await;
    let bank = done["bankId"].as_i64().expect("bank");
    assert_eq!(done["result"]["figures"], 3);
    assert_eq!(hashes(&e, bank).len(), 3);
    let row = e
        .raw()
        .query_row(
            "SELECT mime, width, height, bytes FROM bank_figures WHERE bank_id=?1 AND width=1080 LIMIT 1",
            [bank],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, Vec<u8>>(3)?)),
        )
        .expect("row");
    assert_eq!((row.0.as_str(), row.1, row.2), ("image/png", 1080, 1350));
    assert!(row.3.starts_with(b"\x89PNG"));

    // The same file: nothing changes
    let ids: Vec<String> = question_ids(&e, bank);
    let (_, again) = import(&e, &admin, &bank.to_string(), data).await;
    assert_eq!(counts(&again), (0, 0, 3, 0, 0));
    assert_eq!(question_ids(&e, bank), ids);

    // Other bytes in one cell: exactly that question is updated, its id stays, the old picture goes
    let before = hashes(&e, bank);
    let data = book(&[
        ("A2", a_picture("a")),
        ("D2", a_picture("d")),
        ("E3", a_picture("new")),
    ]);
    let (_, changed) = import(&e, &admin, &bank.to_string(), data).await;
    assert_eq!(counts(&changed), (0, 1, 2, 0, 0));
    assert_eq!(question_ids(&e, bank), ids);
    let after = hashes(&e, bank);
    assert_eq!(
        (
            after.len(),
            before.iter().filter(|h| after.contains(h)).count()
        ),
        (3, 2)
    );
}

fn question_ids(e: &Env, bank: i64) -> Vec<String> {
    let c = e.raw();
    let mut st = c
        .prepare("SELECT id FROM questions WHERE bank_id=?1 ORDER BY seq")
        .expect("prepare");
    let rows = st.query_map([bank], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

#[tokio::test]
async fn only_the_picture_its_order_and_its_alt_text_count_as_a_change() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let build = |name: &str, first: (&str, f64), second: (&str, f64), alt: &str| {
        let s = sheet("Soup", 3)
            .media("a", &format!("{name}a.png"))
            .media("b", &format!("{name}b.png"));
        let put = |(rid, x): (&str, f64)| {
            let props = if rid == "a" {
                format!(r#"descr="{alt}""#)
            } else {
                String::new()
            };
            two(
                at("D2").off(x, 5.0),
                at("D2").off(x + 40.0, 50.0),
                &pic_with(rid, &props, "", ""),
            )
        };
        xlsx(
            &[s.with(put(first)).with(put(second))],
            &[
                (&format!("{name}a.png"), a_picture("a")),
                (&format!("{name}b.png"), a_picture("b")),
            ],
        )
    };
    let (bank, _) = import(
        &e,
        &admin,
        "new",
        build("x", ("a", 5.0), ("b", 60.0), "Two pots"),
    )
    .await;
    let target = bank.to_string();
    // Other file names, offsets and order inside the file: what a save by a spreadsheet program changes
    let (_, r) = import(
        &e,
        &admin,
        &target,
        build("image", ("b", 99.0), ("a", 9.0), "Two pots"),
    )
    .await;
    assert_eq!(counts(&r), (0, 0, 3, 0, 0));
    let (_, r) = import(
        &e,
        &admin,
        &target,
        build("x", ("a", 60.0), ("b", 5.0), "Two pots"),
    )
    .await;
    assert_eq!(counts(&r), (0, 1, 2, 0, 0), "another order");
    let (_, r) = import(
        &e,
        &admin,
        &target,
        build("x", ("a", 60.0), ("b", 5.0), "Three pots"),
    )
    .await;
    assert_eq!(counts(&r), (0, 1, 2, 0, 0), "another alt text");
    assert_eq!(figures(&e, &admin, bank, 2).await[1]["alt"], "Three pots");
}

#[tokio::test]
async fn questions_that_lose_pictures_are_counted_before_the_import() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let full = book(&[
        ("D2", a_picture("en")),
        ("E2", a_picture("zh")),
        ("F2", a_picture("ja")),
        ("A3", a_picture("q")),
        ("D4", a_picture("four")),
    ]);
    let (bank, _) = import(&e, &admin, "new", full.clone()).await;
    let target = bank.to_string();
    // Row 2: three languages down to one; row 3: none left; row 4: another picture in the same place
    let less = book(&[("D2", a_picture("en")), ("D4", a_picture("other"))]);
    let p = upload(&e, &admin, &target, less).await;
    assert_eq!(
        (p["figures"].clone(), p["figuresLost"].clone()),
        (json!(2), json!(2))
    );
    let p = upload(&e, &admin, &target, book(&[])).await;
    assert_eq!(
        (p.get("figures"), p["figuresLost"].clone()),
        (None, json!(3))
    );
    assert!(p["sheets"][0].get("figures").is_none());
    let p = upload(&e, &admin, &target, full).await;
    assert!(p.get("figuresLost").is_none());
}

#[tokio::test]
async fn at_most_thirty_notes_of_a_sheet_are_sent() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let small = png(200, 200, "s");
    let mut s = sheet("Soup", 3)
        .media("small", "s.png")
        .media("bad", "b.png");
    s.anchors = vec![small_in("D2", "small"), small_in("D3", "small")];
    s.anchors.extend((0..40).map(|_| small_in("E4", "bad")));
    let data = xlsx(&[s], &[("s.png", small), ("b.png", b"no picture".to_vec())]);
    let p = upload(&e, &admin, "new", data).await;
    let notes = p["sheets"][0]["figureNotes"]
        .as_array()
        .expect("notes")
        .clone();
    assert_eq!(notes.len(), 30);
    assert!(
        notes.iter().all(|n| n["code"] == "format"),
        "not imported first"
    );
    assert_eq!(p["sheets"][0]["figureNotesMore"], 12);
    // The list is cut, so the number of pictures left out is said
    assert_eq!(p["sheets"][0]["figureNotesRefused"], 40);
}

#[tokio::test]
async fn pictures_follow_their_questions() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let two_sheets = |bread: bool| {
        let soup = sheet("Soup", 2)
            .media("r1", "a.png")
            .media("r2", "b.png")
            .with(small_in("D2", "r1"))
            .with(small_in("D3", "r2"));
        let mut sheets = vec![soup];
        if bread {
            sheets.push(
                sheet("Bread", 1)
                    .media("r1", "c.png")
                    .media("r2", "a.png")
                    .with(small_in("D2", "r1"))
                    .with(small_in("E2", "r2")),
            );
        }
        xlsx(
            &sheets,
            &[
                ("a.png", a_picture("a")),
                ("b.png", a_picture("b")),
                ("c.png", a_picture("c")),
            ],
        )
    };
    let (bank, _) = import(&e, &admin, "new", two_sheets(true)).await;
    let (other, _) = import(&e, &admin, "new", two_sheets(true)).await;
    assert_eq!(
        (hashes(&e, bank).len(), hashes(&e, other).len()),
        (3, 3),
        "once per bank"
    );

    // Retired questions keep their pictures
    let (_, r) = import(&e, &admin, &bank.to_string(), two_sheets(false)).await;
    assert_eq!(counts(&r), (0, 0, 2, 1, 0));
    assert_eq!(hashes(&e, bank).len(), 3);
    // Deleting the sheet drops the one only its question had
    let r = e
        .post(
            "/api/banks/sheets/delete",
            &admin,
            json!({"id": bank, "sheets": ["Bread"], "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(hashes(&e, bank).len(), 2);
    assert_eq!(hashes(&e, other).len(), 3, "the other bank keeps its own");
    // Deleting the bank drops all of them
    let r = e
        .post(
            "/api/banks/delete",
            &admin,
            json!({"id": bank, "slim": true}),
        )
        .await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!((hashes(&e, bank).len(), hashes(&e, other).len()), (0, 3));
}

#[tokio::test]
async fn damaged_question_data_never_stops_an_import_or_its_clean_up() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let (bank, _) = import(&e, &admin, "new", book(&[("D2", a_picture("a"))])).await;
    let kept = hashes(&e, bank);
    // Retired rows as nobody should ever write them
    for (id, data) in [
        ("bad1", "not json"),
        (
            "bad2",
            r#"{"kind":"single","lang":"en","figures":[{"at":"stem"},"x",7,null]}"#,
        ),
        ("bad3", r#"{"kind":"single","lang":"en","figures":"none"}"#),
        ("bad4", r#"["figures"]"#),
    ] {
        e.exec(
            "INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
             VALUES(?1, 'Soup', 90, 90, ?2, 0, 'x', 'x', ?3)",
            params![id, data, bank],
        );
    }
    e.exec(
        "INSERT INTO bank_figures(bank_id, hash, mime, width, height, added_at, bytes) VALUES(?1, 'orphan', 'image/png', 1, 1, 'x', x'00')",
        params![bank],
    );
    let data = book(&[("D2", a_picture("a")), ("D3", a_picture("b"))]);
    let (_, r) = import(&e, &admin, &bank.to_string(), data).await;
    assert_eq!(counts(&r), (0, 1, 2, 0, 0));
    let now = hashes(&e, bank);
    assert_eq!(now.len(), 2, "the orphan is gone: {now:?}");
    assert!(now.contains(&kept[0]));
}

#[tokio::test]
async fn learning_data_stays_when_a_picture_changes() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let (bank, _) = import(&e, &admin, "new", book(&[("D2", a_picture("old"))])).await;
    let id = question_ids(&e, bank)[0].clone();
    let body = json!({"kind": "practice", "mode": "random", "scope": "all", "total": 1,
        "results": [{"id": id, "correct": false, "answer": ["A"]}]});
    let r = e.post("/api/attempt", &admin, body).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let stats = "SELECT group_concat(question_id || attempts || wrong) FROM user_stats";
    let items = "SELECT group_concat(question_id || correct || answer) FROM attempt_items";
    let before = (e.text(stats), e.text(items));
    let (_, r) = import(
        &e,
        &admin,
        &bank.to_string(),
        book(&[("D2", a_picture("new"))]),
    )
    .await;
    assert_eq!(counts(&r), (0, 1, 2, 0, 0));
    assert_eq!((e.text(stats), e.text(items)), before);
    // The record shows the question, with its pictures of today
    let record = e.int("SELECT MAX(id) FROM attempts");
    let r = e.get(&format!("/api/record?id={record}"), &admin).await;
    let hash = hashes(&e, bank)[0].clone();
    assert!(r.text().contains(&hash), "{}", r.text());
    let r = e
        .get(&format!("/api/users/record?user=1&id={record}"), &admin)
        .await;
    assert!(r.text().contains(&hash));
}

// ---------------------------------------------------------------- GET /api/figure

fn not_found(r: &Resp) {
    assert_eq!((r.status.as_u16(), r.error().as_str()), (404, GONE));
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
}

#[tokio::test]
async fn the_picture_route_answers_with_the_bytes_and_its_headers() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let bytes = a_picture("a");
    let (bank, _) = import(
        &e,
        &admin,
        "new",
        book(&[
            ("D2", bytes.clone()),
            ("E2", fc::gif(640, 480)),
            ("F2", fc::jpeg(700, 500)),
        ]),
    )
    .await;
    let figs = figures(&e, &admin, bank, 2).await;
    let types: Vec<String> = {
        let mut out = Vec::new();
        for f in &figs {
            let r = e
                .get(&url(bank, f["hash"].as_str().expect("hash")), &admin)
                .await;
            assert_eq!(r.status, 200);
            out.push(r.header("content-type").expect("type"));
        }
        out
    };
    assert_eq!(types, ["image/png", "image/gif", "image/jpeg"]);
    let address = url(bank, figs[0]["hash"].as_str().expect("hash"));
    let get = e.get(&address, &admin).await;
    assert_eq!(get.body, bytes);
    let head = e.call("HEAD", &address, Some(&admin), None).await;
    assert_eq!((head.status.as_u16(), head.body.len()), (200, 0));
    for r in [&get, &head] {
        for (name, value) in [
            ("content-type", "image/png"),
            ("content-length", &bytes.len().to_string()),
            ("x-content-type-options", "nosniff"),
            ("cache-control", "private, max-age=2592000, immutable"),
            ("cross-origin-resource-policy", "same-origin"),
        ] {
            assert_eq!(r.header(name).as_deref(), Some(value), "{name}");
        }
        assert!(r.header("set-cookie").is_none());
    }
    assert_eq!(
        e.call("POST", &address, Some(&admin), Some("{}".into()))
            .await
            .status,
        404
    );
}

#[tokio::test]
async fn the_picture_route_checks_its_parameters() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let h = "0123456789abcdef0123456789abcdef";
    for query in [
        String::new(),
        "?bank=1".into(),
        format!("?hash={h}"),
        format!("?bank=&hash={h}"),
        format!("?bank=x&hash={h}"),
        format!("?bank=-1&hash={h}"),
        format!("?bank=1&bank=1&hash={h}"),
        format!("?bank=1&hash={h}&hash={h}"),
        "?bank=1&hash=".into(),
        format!("?bank=1&hash={}", &h[1..]),
        format!("?bank=1&hash={h}0"),
        format!("?bank=1&hash={}", h.to_uppercase()),
        format!("?bank=1&hash={}g", &h[1..]),
    ] {
        let r = e.get(&format!("/api/figure{query}"), &admin).await;
        assert_eq!(r.status, 400, "{query}");
        assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
    }
    not_found(&e.get(&url(1, h), &admin).await);
    let r = e.call("GET", &url(1, h), None, None).await;
    assert_eq!(r.status, 401);
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));
}

#[tokio::test]
async fn a_picture_is_seen_exactly_by_those_who_see_its_bank() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let (bank, _) = import(&e, &admin, "new", book(&[("D2", a_picture("a"))])).await;
    let (other, _) = import(&e, &admin, "new", book(&[("D2", a_picture("b"))])).await;
    let hash = hashes(&e, bank)[0].clone();
    let kim = e.login("kim").await;
    let id = e.user("kim");
    e.exec("DELETE FROM user_banks", []);
    e.grant(id, other);
    // A bank of somebody else, one that does not exist, a picture that does not exist, a picture of another bank
    let foreign = e.get(&url(bank, &hash), &kim).await;
    not_found(&foreign);
    for address in [
        url(9999, &hash),
        url(other, &"0".repeat(32)),
        url(other, &hash),
    ] {
        let r = e.get(&address, &kim).await;
        not_found(&r);
        assert_eq!(r.body, foreign.body, "the same answer: {address}");
    }
    not_found(&e.get(&url(9999, &hash), &admin).await);
    // Access given and taken away counts at once
    e.grant(id, bank);
    assert_eq!(e.get(&url(bank, &hash), &kim).await.status, 200);
    e.exec("DELETE FROM user_banks WHERE bank_id=?1", params![bank]);
    not_found(&e.get(&url(bank, &hash), &kim).await);
    // A bank manager sees the pictures of a bank they own
    e.exec(
        "UPDATE users SET can_manage_banks=1 WHERE id=?1",
        params![id],
    );
    e.exec(
        "UPDATE banks SET owner_id=?1 WHERE id=?2",
        params![id, bank],
    );
    assert_eq!(e.get(&url(bank, &hash), &kim).await.status, 200);
    // A picture stored with an unknown type is not served
    e.exec(
        "UPDATE bank_figures SET mime='image/svg+xml' WHERE bank_id=?1",
        params![bank],
    );
    not_found(&e.get(&url(bank, &hash), &admin).await);
}

#[tokio::test]
async fn loading_a_picture_is_no_activity_and_sets_no_cookie() {
    // With the cookie forced `Secure`, any other GET links the session to a device and sends its cookie
    let e = Env::at_with(auth::unix_now(), &[("XEXAM_COOKIE_SECURE", "1")]);
    let admin = e.login("admin").await;
    let (bank, _) = import(&e, &admin, "new", book(&[("D2", a_picture("a"))])).await;
    let address = url(bank, &hashes(&e, bank)[0]);
    e.exec("UPDATE sessions SET device_id=NULL", []);
    e.exec("DELETE FROM devices", []);
    e.advance(7200);
    let state = "SELECT last_seen_at || '/' || expires_at || '/' || COALESCE(device_id, 'none') FROM sessions";
    let active = "SELECT COALESCE(last_active_at, '') FROM users WHERE id=1";
    let before = (e.text(state), e.text(active));
    let r = e.get(&address, &admin).await;
    assert_eq!(r.status, 200);
    assert!(r.header("set-cookie").is_none());
    assert_eq!((e.text(state), e.text(active)), before);
    assert_eq!(e.int("SELECT COUNT(*) FROM devices"), 0);
    // The control: an ordinary GET does all of it
    let r = e.get("/api/settings", &admin).await;
    assert!(r.header("set-cookie").is_some());
    assert_ne!(e.text(state), before.0);
    // An ended session gets no picture
    e.advance(400 * 86_400);
    assert_eq!(e.get(&address, &admin).await.status, 401);
}

#[tokio::test(flavor = "multi_thread")]
async fn many_pictures_at_once() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let (bank, _) = import(&e, &admin, "new", book(&[("D2", a_picture("a"))])).await;
    let address = url(bank, &hashes(&e, bank)[0]);
    let all: Vec<_> = (0..60)
        .map(|_| {
            let (router, address, cookie) = (e.router.clone(), address.clone(), admin.clone());
            tokio::spawn(async move {
                let req = build(
                    "GET",
                    &address,
                    Some(HOST),
                    &[("cookie", cookie.as_bytes())],
                    Body::empty(),
                );
                send(&router, req).await.status.as_u16()
            })
        })
        .collect();
    for one in all {
        assert_eq!(one.await.expect("task"), 200);
    }
}

// ---------------------------------------------------------------- memory, download

#[test]
fn staged_pictures_count_against_the_memory_budget() {
    let parsed = |pictures: &[(&str, Vec<u8>)]| parse_workbook(&book(pictures)).expect("parse");
    let size = |wb: &ParsedWorkbook| estimated_bytes(&wb.sheets, &wb.questions);
    let big = |tag: &str| png_of(1 << 20, tag);
    let text = size(&parsed(&[]));
    let one = size(&parsed(&[("D2", big("a"))]));
    assert!(
        (1 << 20..(1 << 20) + 1000).contains(&(one - text)),
        "{one} {text}"
    );
    let same_twice = size(&parsed(&[("D2", big("a")), ("D3", big("a"))]));
    assert!(same_twice - one < 1000, "an equal picture is kept once");
    let two = size(&parsed(&[("D2", big("a")), ("D3", big("b"))]));
    assert!(two - one >= 1 << 20);
}

#[test]
fn a_bank_read_for_a_download_has_the_bytes() {
    let dir = dbc::tmp();
    let s = dbc::open_fixed(&dir.path().join("x.db"));
    let wb =
        parse_workbook(&book(&[("A2", a_picture("a")), ("F4", a_picture("f"))])).expect("parse");
    let (_, bank) = s
        .apply_import_for(ImportTarget::New, "soup.xlsx", &wb.sheets, &wb.questions)
        .expect("import")
        .expect("bank");
    let out = s
        .export_bank_as(&Viewer::admin(1), bank)
        .expect("read")
        .expect("bank");
    let got: Vec<_> = out.sheets[0]
        .questions
        .iter()
        .flat_map(|q| q.figures.clone())
        .collect();
    let want: Vec<_> = wb
        .questions
        .iter()
        .flat_map(|q| q.figures.clone())
        .collect();
    assert_eq!(got, want, "references and bytes");
    assert_eq!(got.len(), 2);
}

/// The old pictures go before the new ones come, so replacing all of them does not double the file.
#[test]
fn replaced_pictures_leave_their_room_to_the_new_ones() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    let s = dbc::open_fixed(&db);
    let import = |target, tag: &str| {
        let wb = parse_workbook(&book(&[
            ("A2", png_of(900_000, &format!("{tag} a"))),
            ("F4", png_of(900_000, &format!("{tag} f"))),
        ]))
        .expect("parse");
        let (_, bank) = s
            .apply_import_for(target, "soup.xlsx", &wb.sheets, &wb.questions)
            .expect("import")
            .expect("bank");
        let pages: i64 = Connection::open(&db)
            .expect("open")
            .query_row("PRAGMA page_count", [], |r| r.get(0))
            .expect("pages");
        (bank, pages)
    };
    let (bank, before) = import(ImportTarget::New, "one");
    let (_, after) = import(ImportTarget::Bank(bank), "two");
    assert!(after - before < before / 10, "{before} -> {after} pages");
}

/// Without pictures the stored text and the library are what v3.6 wrote.
#[test]
fn a_bank_without_pictures_stores_the_same_text() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    let s = dbc::open_fixed(&db);
    let wb = parse_workbook(&book(&[])).expect("parse");
    let plan = s
        .apply_import("soup.xlsx", &wb.sheets, &wb.questions)
        .expect("import");
    assert!(!plan.to_string().contains("igure"), "{plan}");
    let c = Connection::open(&db).expect("open");
    let data: String = c
        .query_row("SELECT group_concat(data) FROM questions", [], |r| r.get(0))
        .expect("data");
    assert!(!data.contains("igure"));
    let lib = s.bank_json_as(&BankScope::All).expect("library");
    assert!(!String::from_utf8_lossy(&lib).contains("igure"));
}

// ---------------------------------------------------------------- schema 14

fn text(c: &Connection, sql: &str) -> String {
    c.query_row(sql, [], |r| r.get(0)).expect(sql)
}

fn master(db: &Path) -> Vec<String> {
    let c = Connection::open(db).expect("open");
    let mut st = c
        .prepare("SELECT type || '|' || name || '|' || COALESCE(sql, '') FROM sqlite_master ORDER BY rowid")
        .expect("prepare");
    let rows = st.query_map([], |r| r.get(0)).expect("query");
    rows.map(|r| r.expect("row")).collect()
}

/// A schema-`n` file with one bank and one question.
fn historic_with_data(db: &Path, n: u32) {
    dbc::historic(db, n);
    let c = Connection::open(db).expect("open");
    c.execute_batch(
        "PRAGMA foreign_keys=OFF; \
         INSERT INTO users(id, username, password_hash, role, created_at, password_changed_at) \
           VALUES (1, 'admin', 'x', 'admin', '2026-01-02 10:00', '2026-01-02 10:00'); \
         INSERT INTO banks(id, name, filename, legacy_ids, created_at, updated_at, owner_id) \
           VALUES (5, 'Soup', 'soup.xlsx', 0, '2026-01-02 10:00', '2026-01-02 10:00', 1); \
         INSERT INTO questions(id, sheet, row_no, seq, data, active, added_at, updated_at, bank_id) \
           VALUES ('q1', 'Soup', 1, 0, '{\"kind\":\"single\",\"lang\":\"en\",\"stem\":\"Made up?\"}', 1, 'x', 'x', 5);",
    )
    .expect("seed");
}

#[test]
fn schema_13_and_12_files_upgrade_with_one_backup() {
    let dir = dbc::tmp();
    let fresh = dir.path().join("fresh/x.db");
    std::fs::create_dir_all(fresh.parent().expect("dir")).expect("dir");
    drop(dbc::open_fixed(&fresh));
    for n in [12, 13] {
        let home = dir.path().join(format!("from{n}"));
        let db = home.join("x.db");
        historic_with_data(&db, n);
        drop(dbc::open_fixed(&db));
        assert_eq!(
            master(&db),
            master(&fresh),
            "from {n}: the schema of a fresh file"
        );
        let c = Connection::open(&db).expect("open");
        assert_eq!(text(&c, "SELECT value FROM meta WHERE key='schema'"), "15");
        assert_eq!(
            text(
                &c,
                "SELECT group_concat(detail) FROM activity_log WHERE action='system.migrate'"
            ),
            format!(r#"{{"from":{n},"to":15}}"#)
        );
        assert_eq!(
            text(&c, "SELECT data FROM questions"),
            r#"{"kind":"single","lang":"en","stem":"Made up?"}"#
        );
        drop(c);
        let backups: Vec<_> = std::fs::read_dir(home.join("backups"))
            .expect("backups")
            .map(|f| f.expect("file").path())
            .collect();
        assert_eq!(backups.len(), 1);
        let name = backups[0]
            .file_name()
            .expect("name")
            .to_string_lossy()
            .to_string();
        assert!(name.starts_with(&format!("xexam-schema{n}-")), "{name}");
        let b = Connection::open(&backups[0]).expect("backup");
        assert_eq!(
            text(&b, "SELECT value FROM meta WHERE key='schema'"),
            n.to_string()
        );
        drop(b);
        let before = dbc::db_bytes(&db);
        drop(dbc::open_fixed(&db));
        assert_eq!(dbc::db_bytes(&db), before, "a second open writes nothing");
    }
}

#[test]
fn pictures_survive_a_second_open_and_go_with_a_bank_deleted_by_v36() {
    let dir = dbc::tmp();
    let db = dir.path().join("x.db");
    let s = dbc::open_fixed(&db);
    let wb = parse_workbook(&book(&[("D2", a_picture("a"))])).expect("parse");
    let (_, bank) = s
        .apply_import_for(ImportTarget::New, "soup.xlsx", &wb.sheets, &wb.questions)
        .expect("import")
        .expect("bank");
    drop(s);
    let before = dbc::db_bytes(&db);
    drop(dbc::open_fixed(&db));
    assert_eq!(dbc::db_bytes(&db), before);
    let c = Connection::open(&db).expect("open");
    let pictures = |c: &Connection| -> i64 {
        c.query_row("SELECT COUNT(*) FROM bank_figures", [], |r| r.get(0))
            .expect("count")
    };
    assert_eq!(pictures(&c), 1);
    // The statements of v3.6, which does not know the table
    c.execute_batch(&format!(
        "PRAGMA foreign_keys=ON; BEGIN IMMEDIATE; \
         DELETE FROM questions WHERE bank_id={bank}; DELETE FROM imports WHERE bank_id={bank}; \
         DELETE FROM user_banks WHERE bank_id={bank}; DELETE FROM banks WHERE id={bank}; COMMIT;"
    ))
    .expect("v3.6 deletes a bank with pictures");
    assert_eq!(pictures(&c), 0);
}

// ---------------------------------------------------------------- the `import` command

fn cli(dir: &Path, file: &Path) -> String {
    let mut cmd = std::process::Command::new(env!("CARGO_BIN_EXE_xexam-backend"));
    for (k, _) in std::env::vars() {
        if k.starts_with("XEXAM_") {
            cmd.env_remove(k);
        }
    }
    let out = cmd
        .arg("import")
        .arg(file)
        .arg("--data")
        .arg(dir)
        .output()
        .expect("run xexam-backend");
    let text =
        String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "{text}");
    text
}

#[test]
fn the_import_command_says_the_same() {
    let dir = dbc::tmp();
    let file = dir.path().join("soup.xlsx");
    let s = sheet("Soup", 3)
        .media("a", "a.png")
        .media("s", "s.png")
        .media("bad", "b.png")
        .with(small_in("A2", "a"))
        .with(small_in("D2", "s"))
        .with(small_in("D3", "bad"))
        .with(format!(
            "<xdr:absoluteAnchor>{}</xdr:absoluteAnchor>",
            pic("a")
        ));
    let parts = [
        ("a.png", a_picture("a")),
        ("s.png", png(200, 300, "s")),
        ("b.png", b"no picture".to_vec()),
    ];
    std::fs::write(&file, xlsx(&[s], &parts)).expect("write");
    let data = dir.path().join("data");
    let said = cli(&data, &file);
    for line in [
        "Pictures: 2 imported (by column: A 1, B 0, C 0, D 1, E 0, F 0).",
        "  Picture not imported: Soup: not fixed to a cell",
        "  Picture not imported: Soup D3: not a PNG, JPEG or GIF; save it as PNG",
        "  Picture imported, please check: Soup D2: only 200 pixels wide; probably hard to read on a phone",
    ] {
        assert!(said.contains(line), "{line}\n---\n{said}");
    }
    assert!(!said.contains("Pictures removed"));
    std::fs::write(&file, book(&[])).expect("write");
    let said = cli(&data, &file);
    assert!(
        said.contains("Pictures removed from 1 question(s)"),
        "{said}"
    );
    assert!(!said.contains("Pictures: "));
}

// ---------------------------------------------------------------- 7.3: what the AI service is told

#[tokio::test]
async fn the_ai_hears_of_question_pictures_and_never_of_explanation_pictures() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let picture = |cell: &str, rid: &str, x: f64, alt: &str| {
        two(
            at(cell).off(x, 5.0),
            at(cell).off(x + 40.0, 50.0),
            &pic_with(rid, &format!(r#"descr="{alt}""#), "", ""),
        )
    };
    let s = sheet("Soup", 3)
        .media("a", "a.png")
        .media("b", "b.png")
        .with(picture("A2", "a", 5.0, "Two pots on a stove"))
        .with(picture("A2", "b", 60.0, "Three spoons"))
        .with(picture("B2", "a", 5.0, "炉子上有一口锅"))
        .with(picture("D2", "b", 5.0, "SECRET: the teaspoon is right"))
        .with(picture("D3", "b", 5.0, "SECRET too"))
        .with(small_in("C4", "a"));
    let parts = [("a.png", a_picture("a")), ("b.png", a_picture("b"))];
    let (bank, _) = import(&e, &admin, "new", xlsx(&[s], &parts)).await;
    let ids = question_ids(&e, bank);
    let sid = auth::token_hash(admin.trim_start_matches("xexam_session="));
    let ask = |i: usize, lang: &str| {
        json!({"sid": sid, "id": 1, "questionId": ids[i], "qlang": lang, "elang": lang}).to_string()
    };
    let mut stems = Vec::new();
    for (i, lang) in [
        (0, "en"),
        (0, "zh"),
        (0, "ja"),
        (1, "en"),
        (2, "en"),
        (2, "ja"),
        (2, "zh"),
    ] {
        let r = e
            .internal("/internal/ai/question", Some(TOKEN), &ask(i, lang))
            .await;
        assert_eq!(r.status, 200, "{}", r.text());
        assert!(!r.text().contains("SECRET"), "{}", r.text());
        let stem = r.json()["question"]["stem"]
            .as_str()
            .expect("stem")
            .to_string();
        stems.push(stem.lines().last().unwrap_or("").to_string());
    }
    assert_eq!(
        stems,
        [
            "(This question has 2 pictures, not attached here. Picture description: Two pots on a stove; Three spoons)",
            "（本题有 1 张图，这里没有附上。图的说明：炉子上有一口锅）",
            // No Japanese picture: the page shows the English ones
            "（この問題には図が 2 枚ありますが、ここには添付されていません。図の説明：Two pots on a stove；Three spoons）",
            // Only an explanation picture: not a word
            "Which spoon is used for tasting soup (Soup 3)?",
            "(This question has 1 picture, not attached here.)",
            "（この問題には図が 1 枚ありますが、ここには添付されていません。）",
            "（本题有 1 张图，这里没有附上。）",
        ]
    );
}
