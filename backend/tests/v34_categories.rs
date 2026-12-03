//! v3.4: a new bank can be put into a category when it is created: `POST /api/import/confirm` with an optional `categoryId`
//! (administrators only, checked before the token is taken), the store-level placement, and the optional `categoryId` of the
//! internal `POST /internal/ai/gen/create`. Made-up kitchen data only; an obviously fake internal token.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;

use apic::{build, send, Resp};
use axum::body::Body;
use axum::Router;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use xexam_backend::api::internal::InternalToken;
use xexam_backend::api::{build_router, AppState};
use xexam_backend::auth::Role;
use xexam_backend::database::store::{
    AiBankOutcome, AiBankReq, AiQuestion, GenKind, Tri, AI_BANKS_AUTO_SHARE,
};
use xexam_backend::database::{Store, UserChange};
use xexam_backend::logs::{BufferLayer, LogBuffer};
use xexam_backend::models::{BankAccess, ImportTarget};
use xexam_backend::services::RealEngine;

const HOST: &str = "127.0.0.1:8765";
const ORIGIN: &str = "http://127.0.0.1:8765";
const NGINX_HOST: &str = "backend:8765";
const TOKEN: &str = "fake-internal-token-for-tests-0123456789";
const ADMIN_PW: &str = "soup-admin-1";
const MSG_ADMIN_ONLY: &str = "只有管理员可以进行这个操作。";
const MSG_NOT_FOUND: &str = "这个分类不存在（可能已被删除），请刷新页面后再试。";

// ---------------------------------------------------------------- made-up workbooks

const WB: &str = r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Soup" sheetId="1" r:id="rId1"/></sheets></workbook>"#;
const RELS: &str = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/a.xml"/></Relationships>"#;

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// A six-column workbook of `n` made-up single-choice questions (`tag` makes two workbooks differ).
fn six_columns(n: usize, tag: &str) -> Vec<u8> {
    let mut sheet = String::new();
    for i in 1..=n {
        let cols = [
            format!("A cook makes soup every evening ({tag} {i}). Which spoon is used for tasting?\n\nA. The wooden spoon\n\nB. The ladle\n\nC. The teaspoon"),
            format!("【中文翻译】\n一位厨师每天晚上做汤（{tag} {i}）。尝味道用哪把勺子？\nA. 木勺\nB. 汤勺\nC. 茶匙"),
            format!("料理人が毎晩スープを作ります（{tag} {i}）。味見に使うのはどのスプーンですか。\n\nA. 木のスプーン\n\nB. お玉\n\nC. ティースプーン"),
            "【Answer】C\n\n【Explanation】\nA small spoon is enough for tasting.".to_string(),
            "【答案】C\n\n【解析·怎么选】\n尝味道用小勺就够了。".to_string(),
            "【正解】C\n\n【解説】\n味見には小さなスプーンで十分です。".to_string(),
        ];
        sheet.push_str(&format!(r#"<row r="{i}">"#));
        for (k, text) in cols.iter().enumerate() {
            let letter = (b'A' + u8::try_from(k).expect("column")) as char;
            sheet.push_str(&format!(
                r#"<c r="{letter}{i}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                esc(text)
            ));
        }
        sheet.push_str("</row>");
    }
    let xml = format!(
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{sheet}</sheetData></worksheet>"#
    );
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    for (name, bytes) in [
        ("xl/workbook.xml", WB.as_bytes()),
        ("xl/_rels/workbook.xml.rels", RELS.as_bytes()),
        ("xl/worksheets/a.xml", xml.as_bytes()),
    ] {
        w.start_file(name, opts).expect("start");
        w.write_all(bytes).expect("write");
    }
    w.finish().expect("finish").into_inner()
}

// ---------------------------------------------------------------- helpers

struct App {
    router: Router,
    store: Arc<Store>,
    db: PathBuf,
    _dir: tempfile::TempDir,
}

fn app() -> App {
    let dir = dbc::tmp();
    let db = dir.path().join("xexam.db");
    let store = Arc::new(Store::open(&db).expect("store"));
    let engine = Arc::new(RealEngine::new(store.clone()));
    let state = AppState::new_with_logs(
        apic::default_config(),
        store.clone(),
        engine,
        None,
        Arc::new(LogBuffer::default()),
    );
    assert!(state
        .0
        .ai_link
        .set_token(InternalToken::new(TOKEN).expect("token")));
    App {
        router: build_router(state),
        store,
        db,
        _dir: dir,
    }
}

fn raw(p: &Path) -> Connection {
    Connection::open(p).expect("raw open")
}

/// The log buffer of a process-wide subscriber (a per-thread one races with the callsite cache across tests).
fn global_logs() -> Arc<LogBuffer> {
    use tracing_subscriber::layer::SubscriberExt;
    static LOGS: std::sync::OnceLock<Arc<LogBuffer>> = std::sync::OnceLock::new();
    LOGS.get_or_init(|| {
        let lines = Arc::new(LogBuffer::new(10_000));
        let _ = tracing::subscriber::set_global_default(
            tracing_subscriber::registry().with(BufferLayer::new(lines.clone())),
        );
        lines
    })
    .clone()
}

async fn call(a: &App, method: &str, path: &str, cookie: &str, body: Option<&str>) -> Resp {
    let mut hs: Vec<(&str, Vec<u8>)> = vec![("cookie", cookie.as_bytes().to_vec())];
    let body = match body {
        Some(b) => {
            hs.push(("origin", ORIGIN.as_bytes().to_vec()));
            hs.push(("content-type", b"application/json".to_vec()));
            hs.push(("content-length", b.len().to_string().into_bytes()));
            Body::from(b.to_string())
        }
        None => Body::empty(),
    };
    let hrefs: Vec<(&str, &[u8])> = hs.iter().map(|(k, v)| (*k, v.as_slice())).collect();
    send(&a.router, build(method, path, Some(HOST), &hrefs, body)).await
}

async fn get(a: &App, path: &str, cookie: &str) -> Resp {
    call(a, "GET", path, cookie, None).await
}

async fn post(a: &App, path: &str, cookie: &str, body: Value) -> Resp {
    call(a, "POST", path, cookie, Some(&body.to_string())).await
}

/// `POST /api/upload`; `target`: the `X-Bank-Target` header (None = the legacy upload).
async fn upload(a: &App, cookie: &str, target: Option<&str>, name: &str, data: &[u8]) -> Resp {
    let len = data.len().to_string();
    let mut hs: Vec<(&str, &[u8])> = vec![
        ("cookie", cookie.as_bytes()),
        ("origin", ORIGIN.as_bytes()),
        ("content-type", b"application/octet-stream"),
        ("x-filename", name.as_bytes()),
        ("content-length", len.as_bytes()),
    ];
    if let Some(t) = target {
        hs.push(("x-bank-target", t.as_bytes()));
    }
    send(
        &a.router,
        build(
            "POST",
            "/api/upload",
            Some(HOST),
            &hs,
            Body::from(data.to_vec()),
        ),
    )
    .await
}

/// Uploads a made-up workbook and returns the token.
async fn stage(a: &App, cookie: &str, target: Option<&str>, name: &str, tag: &str) -> String {
    let r = upload(a, cookie, target, name, &six_columns(2, tag)).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()["token"].as_str().expect("token").to_string()
}

async fn confirm(a: &App, cookie: &str, body: Value) -> Resp {
    post(a, "/api/import/confirm", cookie, body).await
}

fn cookie_of(r: &Resp) -> String {
    let sc = r.header("set-cookie").expect("set-cookie");
    sc.split(';').next().expect("pair").to_string()
}

async fn login(a: &App, name: &str, password: &str) -> Resp {
    let body = json!({"username": name, "password": password}).to_string();
    let len = body.len().to_string();
    let hs: Vec<(&str, &[u8])> = vec![
        ("origin", ORIGIN.as_bytes()),
        ("content-type", b"application/json"),
        ("content-length", len.as_bytes()),
    ];
    send(
        &a.router,
        build("POST", "/api/auth/login", Some(HOST), &hs, Body::from(body)),
    )
    .await
}

async fn admin(a: &App) -> String {
    let c = cookie_of(&login(a, "admin", "admin").await);
    let r = post(
        a,
        "/api/auth/password",
        &c,
        json!({ "password": ADMIN_PW, "displayName": "Admin" }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    cookie_of(&r)
}

/// A bank manager (signed in, own password set).
async fn maker(a: &App, admin_cookie: &str) -> String {
    let r = post(
        a,
        "/api/users/create",
        admin_cookie,
        json!({"username": "maker", "password": "initial-pass", "role": "user", "canManageBanks": true}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let c = cookie_of(&login(a, "maker", "initial-pass").await);
    let r = post(
        a,
        "/api/auth/password",
        &c,
        json!({ "password": "maker-own-pass", "displayName": "Maker" }),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    cookie_of(&r)
}

async fn create_cat(a: &App, c: &str, name: &str) -> i64 {
    let r = post(
        a,
        "/api/banks/categories",
        c,
        json!({"op": "create", "name": name}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()["categories"]
        .as_array()
        .expect("categories")
        .iter()
        .find(|x| x["name"] == name)
        .expect("created")["id"]
        .as_i64()
        .expect("id")
}

/// The `(categoryId, sort)` of a bank in `GET /api/banks`.
async fn placement(a: &App, c: &str, id: i64) -> (Value, i64) {
    let banks = get(a, "/api/banks", c).await.json();
    let b = banks["banks"]
        .as_array()
        .expect("banks")
        .iter()
        .find(|b| b["id"] == id)
        .expect("bank in the list")
        .clone();
    (b["categoryId"].clone(), b["sort"].as_i64().expect("sort"))
}

fn db_category(a: &App, id: i64) -> Option<i64> {
    raw(&a.db)
        .query_row("SELECT category_id FROM banks WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .expect("bank row")
}

// ---------------------------------------------------------------- confirm

#[tokio::test]
async fn confirm_places_new_bank_in_chosen_category() {
    let a = app();
    let c = admin(&a).await;
    let sci = create_cat(&a, &c, "Science").await;
    // one bank already placed (sort 1) in the category
    let first = {
        let t = stage(&a, &c, Some("new"), "First.xlsx", "first").await;
        let r = confirm(&a, &c, json!({"token": t, "categoryId": sci})).await;
        assert_eq!(r.status, 200, "{}", r.text());
        r.json()["bankId"].as_i64().expect("bank id")
    };
    let moved = post(
        &a,
        "/api/banks/category",
        &c,
        json!({"ids": [first], "categoryId": sci}),
    )
    .await;
    assert_eq!(moved.status, 200, "{}", moved.text());
    assert_eq!(placement(&a, &c, first).await, (json!(sci), 1));
    let t = stage(&a, &c, Some("new"), "Second.xlsx", "second").await;
    let r = confirm(&a, &c, json!({"token": t, "categoryId": sci})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let second = r.json()["bankId"].as_i64().expect("bank id");
    // end of the group: not placed yet (sort 0), after the placed bank
    assert_eq!(placement(&a, &c, second).await, (json!(sci), 0));
    let banks = get(&a, "/api/banks", &c).await.json();
    let mut group: Vec<(bool, i64, i64)> = banks["banks"]
        .as_array()
        .expect("banks")
        .iter()
        .filter(|b| b["categoryId"] == sci)
        .map(|b| {
            let s = b["sort"].as_i64().expect("sort");
            (s == 0, s, b["id"].as_i64().expect("id"))
        })
        .collect();
    group.sort();
    assert_eq!(
        group.iter().map(|g| g.2).collect::<Vec<_>>(),
        vec![first, second]
    );
}

/// Replaces the value of every `"mtime"` (minute precision, may differ between two runs) with a placeholder.
fn mask_mtime(text: &str) -> String {
    let key = "\"mtime\":";
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find(key) {
        let (head, tail) = rest.split_at(i + key.len());
        out.push_str(head);
        out.push(' ');
        let body = tail
            .trim_start_matches(' ')
            .strip_prefix('"')
            .expect("a string mtime");
        let end = body.find('"').expect("closing quote");
        out.push_str("\"X\"");
        rest = &body[end + 1..];
    }
    out.push_str(rest);
    out
}

#[tokio::test]
async fn confirm_response_bytes_unchanged_with_category() {
    let mut texts = Vec::new();
    for with_category in [false, true] {
        let a = app();
        let c = admin(&a).await;
        let sci = create_cat(&a, &c, "Science").await;
        let t = stage(&a, &c, Some("new"), "Same.xlsx", "same").await;
        let body = if with_category {
            json!({"token": t, "categoryId": sci})
        } else {
            json!({"token": t})
        };
        let r = confirm(&a, &c, body).await;
        assert_eq!(r.status, 200, "{}", r.text());
        texts.push(mask_mtime(&r.text()));
    }
    assert_eq!(texts[0], texts[1]);
    assert!(texts[0].contains("\"bankId\""));
}

#[tokio::test]
async fn confirm_without_category_keeps_v04_shape() {
    let a = app();
    let c = admin(&a).await;
    let t = stage(&a, &c, None, "Legacy.xlsx", "legacy").await;
    let r = confirm(&a, &c, json!({"token": t})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let keys: Vec<String> = r.json().as_object().expect("o").keys().cloned().collect();
    assert_eq!(keys, ["result", "bank"]);
    // a null category is the same as none
    let t = stage(&a, &c, Some("new"), "Null.xlsx", "null").await;
    let r = confirm(&a, &c, json!({"token": t, "categoryId": null})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let id = r.json()["bankId"].as_i64().expect("bank id");
    assert_eq!(db_category(&a, id), None);
}

#[tokio::test]
async fn confirm_gone_category_refused_token_kept() {
    let a = app();
    let c = admin(&a).await;
    let sci = create_cat(&a, &c, "Science").await;
    let t = stage(&a, &c, Some("new"), "Gone.xlsx", "gone").await;
    let r = post(
        &a,
        "/api/banks/categories",
        &c,
        json!({"op": "delete", "id": sci}),
    )
    .await;
    assert_eq!(r.status, 200, "{}", r.text());
    let r = confirm(&a, &c, json!({"token": t, "categoryId": sci})).await;
    assert_eq!(r.status, 404, "{}", r.text());
    assert_eq!(
        r.json(),
        json!({"error": MSG_NOT_FOUND, "code": "banks.categoryNotFound"})
    );
    // the same token still works without the category
    let r = confirm(&a, &c, json!({"token": t})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let id = r.json()["bankId"].as_i64().expect("bank id");
    assert_eq!(db_category(&a, id), None);
}

#[tokio::test]
async fn confirm_gone_category_checked_before_token() {
    let a = app();
    let c = admin(&a).await;
    let r = confirm(&a, &c, json!({"token": "not-a-token", "categoryId": 4242})).await;
    assert_eq!(r.status, 404, "{}", r.text());
    assert_eq!(r.json()["code"], "banks.categoryNotFound");
    // 0, negative and out-of-range numbers are categories that do not exist
    for id in [json!(0), json!(-3), json!(u64::MAX)] {
        let r = confirm(&a, &c, json!({"token": "x", "categoryId": id})).await;
        assert_eq!(r.status, 404, "{id}: {}", r.text());
    }
}

#[tokio::test]
async fn confirm_category_by_bank_manager_forbidden_token_kept() {
    let a = app();
    let c = admin(&a).await;
    let sci = create_cat(&a, &c, "Science").await;
    let m = maker(&a, &c).await;
    let t = stage(&a, &m, Some("new"), "Maker.xlsx", "maker").await;
    let r = confirm(&a, &m, json!({"token": t, "categoryId": sci})).await;
    assert_eq!(r.status, 403, "{}", r.text());
    assert_eq!(r.error(), MSG_ADMIN_ONLY);
    let r = confirm(&a, &m, json!({"token": t})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let id = r.json()["bankId"].as_i64().expect("bank id");
    assert_eq!(db_category(&a, id), None);
}

#[tokio::test]
async fn confirm_category_bad_types_rejected() {
    let a = app();
    let c = admin(&a).await;
    let sci = create_cat(&a, &c, "Science").await;
    let t = stage(&a, &c, Some("new"), "Types.xlsx", "types").await;
    for bad in [
        json!(sci.to_string()),
        json!(3.0),
        json!(true),
        json!([sci]),
        json!({}),
    ] {
        let r = confirm(&a, &c, json!({"token": t, "categoryId": bad})).await;
        assert_eq!(r.status, 400, "{bad}: {}", r.text());
    }
    let r = confirm(&a, &c, json!({"token": t, "categoryId": sci})).await;
    assert_eq!(r.status, 200, "the token was kept: {}", r.text());
}

#[tokio::test]
async fn confirm_category_ignored_for_update_and_legacy() {
    let a = app();
    let c = admin(&a).await;
    let one = create_cat(&a, &c, "Science").await;
    let two = create_cat(&a, &c, "Everyday life").await;
    let t = stage(&a, &c, Some("new"), "Soup.xlsx", "soup").await;
    let r = confirm(&a, &c, json!({"token": t, "categoryId": one})).await;
    let bank = r.json()["bankId"].as_i64().expect("bank id");
    // an update of that bank names another category: the bank stays where it is
    let t = stage(&a, &c, Some(&bank.to_string()), "Soup.xlsx", "soup2").await;
    let r = confirm(&a, &c, json!({"token": t, "categoryId": two})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(db_category(&a, bank), Some(one));
    // the legacy bank is created uncategorised
    let t = stage(&a, &c, None, "Legacy.xlsx", "legacy").await;
    let r = confirm(&a, &c, json!({"token": t, "categoryId": two})).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let legacy: i64 = raw(&a.db)
        .query_row("SELECT id FROM banks WHERE legacy_ids=1", [], |r| r.get(0))
        .expect("legacy bank");
    assert_eq!(db_category(&a, legacy), None);
}

#[tokio::test]
async fn apply_import_placed_falls_back_when_category_gone() {
    let a = app();
    let v = a.store.viewer(1).expect("viewer");
    assert!(v.admin);
    let qs = vec![dbc::single("Soup", "soup-0", "Made-up soup question?", 1)];
    let (_, bank) = a
        .store
        .apply_import_placed(
            &v,
            ImportTarget::New,
            Some(987_654),
            "Gone.xlsx",
            &[dbc::sheet("Soup", 1)],
            &qs,
        )
        .expect("import")
        .expect("bank");
    assert_eq!(db_category(&a, bank), None);
    assert!(!a.store.category_exists(987_654).expect("exists"));
}

// ---------------------------------------------------------------- AI banks (internal create)

fn tri(s: &str) -> Value {
    json!({"en": s, "zh": format!("{s} 中文"), "ja": format!("{s} 日本語")})
}

fn gen_q(i: usize) -> Value {
    json!({
        "kind": "single",
        "stem": tri(&format!("Which pan is number {i} in the new set?")),
        "options": (0..4).map(|k| tri(&format!("Pan {i}{k}"))).collect::<Vec<_>>(),
        "answer": ["B"],
        "explanation": tri(&format!("Pan {i} fits because it is made for that.")),
    })
}

fn job_key(n: u32) -> String {
    format!("{n:032x}")
}

fn admin_stamp(a: &App) -> String {
    a.store.user_by_id(1).expect("lookup").expect("admin").uid
}

fn create_body(a: &App, job: &str) -> Value {
    json!({
        "job": job,
        "user": 1,
        "stamp": admin_stamp(a),
        "name": format!("Pans {job}"),
        "source": "bank",
        "from": [],
        "goal": 1,
        "at": "2026-11-12 09:30:00",
        "sheet": "AI",
        "questions": [gen_q(0)],
    })
}

async fn internal_create(a: &App, body: &Value) -> Resp {
    let text = body.to_string();
    let len = text.len().to_string();
    let hs: Vec<(&str, &[u8])> = vec![
        ("content-type", b"application/json"),
        ("content-length", len.as_bytes()),
        ("x-xexam-internal-token", TOKEN.as_bytes()),
    ];
    send(
        &a.router,
        build(
            "POST",
            "/internal/ai/gen/create",
            Some(NGINX_HOST),
            &hs,
            Body::from(text),
        ),
    )
    .await
}

fn ai_req(user: i64, stamp: &str, job: &str, category: Option<i64>) -> AiBankReq {
    let t = |s: &str| Tri {
        en: s.to_string(),
        zh: format!("{s} 中文"),
        ja: format!("{s} 日本語"),
    };
    AiBankReq {
        job: job.to_string(),
        user,
        stamp: stamp.to_string(),
        name: format!("Pans {job}"),
        kind: GenKind::Bank,
        from: vec![],
        goal: 1,
        at: "2026-11-12 09:30:00".into(),
        sheet: "AI".into(),
        questions: vec![AiQuestion {
            multi: false,
            stem: t("Which pan is number 0?"),
            options: (0..3).map(|k| t(&format!("Pan 0{k}"))).collect(),
            answer: vec!["B".into()],
            explanation: t("It fits."),
        }],
        file: None,
        skipped: Vec::new(),
        category,
    }
}

fn category_in_store(a: &App, name: &str) -> i64 {
    let c = raw(&a.db);
    c.execute(
        "INSERT INTO bank_categories(name, sort, created_at, updated_at) VALUES(?1, 0, '2026-12-01 10:00:00', '2026-12-01 10:00:00')",
        [name],
    )
    .expect("insert category");
    c.query_row(
        "SELECT id FROM bank_categories WHERE name=?1",
        [name],
        |r| r.get(0),
    )
    .expect("id")
}

#[tokio::test]
async fn ai_create_places_admin_bank_in_category() {
    let a = app();
    let cat = category_in_store(&a, "Science");
    let out = a
        .store
        .create_ai_bank_shared(
            &ai_req(1, &admin_stamp(&a), &job_key(1), Some(cat)),
            AI_BANKS_AUTO_SHARE,
        )
        .expect("create");
    let AiBankOutcome::Created {
        bank_id,
        category_gone,
        ..
    } = out
    else {
        panic!("{out:?}");
    };
    assert!(!category_gone);
    assert_eq!(db_category(&a, bank_id), Some(cat));
    // through the route
    let mut body = create_body(&a, &job_key(2));
    body["categoryId"] = json!(cat);
    let r = internal_create(&a, &body).await;
    assert_eq!(r.status, 200, "{}", r.text());
    let keys: Vec<String> = r.json().as_object().expect("o").keys().cloned().collect();
    assert_eq!(keys, ["ok", "bankId", "name", "created"]);
    let id = r.json()["bankId"].as_i64().expect("bank id");
    assert_eq!(db_category(&a, id), Some(cat));
}

#[tokio::test]
async fn ai_create_ignores_category_of_non_admin() {
    let a = app();
    let cat = category_in_store(&a, "Science");
    let id = match a
        .store
        .create_user_opts(
            "alexandra_kitchen",
            "placeholder-hash",
            Role::User,
            &BankAccess::Only(vec![]),
            false,
            true,
            true,
        )
        .expect("create")
    {
        UserChange::Done(id) => id,
        other => panic!("{other:?}"),
    };
    let stamp = a.store.user_by_id(id).expect("lookup").expect("user").uid;
    let out = a
        .store
        .create_ai_bank_shared(
            &ai_req(id, &stamp, &job_key(3), Some(cat)),
            AI_BANKS_AUTO_SHARE,
        )
        .expect("create");
    let AiBankOutcome::Created {
        bank_id,
        category_gone,
        ..
    } = out
    else {
        panic!("{out:?}");
    };
    assert!(!category_gone);
    assert_eq!(db_category(&a, bank_id), None);
}

#[tokio::test]
async fn ai_create_gone_category_falls_back_and_logs() {
    let lines = global_logs();
    let a = app();
    let mut body = create_body(&a, &job_key(4));
    body["categoryId"] = json!(987_654);
    let r = internal_create(&a, &body).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["created"], true);
    let id = r.json()["bankId"].as_i64().expect("bank id");
    assert_eq!(db_category(&a, id), None);
    let wanted = format!("AI bank #{id}: the chosen category no longer exists, left uncategorised");
    assert!(
        lines.since(None).lines.iter().any(|l| l.message == wanted),
        "log line missing"
    );
}

#[tokio::test]
async fn ai_create_request_category_strict() {
    let a = app();
    for (n, bad) in [json!(0), json!(-1), json!("3"), json!(3.5), json!(true)]
        .into_iter()
        .enumerate()
    {
        let mut body = create_body(&a, &job_key(10 + n as u32));
        body["categoryId"] = bad.clone();
        let r = internal_create(&a, &body).await;
        assert_eq!(r.status, 400, "{bad}: {}", r.text());
    }
    // null and missing are fine
    let mut body = create_body(&a, &job_key(20));
    body["categoryId"] = Value::Null;
    assert_eq!(internal_create(&a, &body).await.status, 200);
    let body = create_body(&a, &job_key(21));
    assert_eq!(internal_create(&a, &body).await.status, 200);
    assert_eq!(
        raw(&a.db)
            .query_row(
                "SELECT COUNT(*) FROM banks WHERE ai_job IS NOT NULL",
                [],
                |r| r.get::<_, i64>(0)
            )
            .expect("count"),
        2,
        "the refused requests wrote nothing"
    );
}

#[tokio::test]
async fn ai_create_existing_job_does_not_move_bank() {
    let a = app();
    let cat = category_in_store(&a, "Science");
    let first = internal_create(&a, &create_body(&a, &job_key(30))).await;
    assert_eq!(first.status, 200, "{}", first.text());
    let id = first.json()["bankId"].as_i64().expect("bank id");
    let mut again = create_body(&a, &job_key(30));
    again["categoryId"] = json!(cat);
    let r = internal_create(&a, &again).await;
    assert_eq!(r.status, 200, "{}", r.text());
    assert_eq!(r.json()["created"], false);
    assert_eq!(r.json()["bankId"], id);
    assert_eq!(db_category(&a, id), None);
}
