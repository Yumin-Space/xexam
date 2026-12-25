//! v3.7: the pictures in the Excel and Word downloads: the round trip through the app, the parts of both packages, where the
//! pictures stand, the language choice, and that a bank without pictures gives the file of v3.6. Made-up questions only.
#[path = "api_common/mod.rs"]
mod apic;
#[path = "common/mod.rs"]
mod dbc;
#[path = "figure_common/mod.rs"]
mod fc;
#[path = "push_common/mod.rs"]
mod pc;

use apic::{build, send};
use axum::body::Body;
use fc::{at, gif, jpeg, pic_with, png, sheet, small_in, two, xlsx, Sheet};
use pc::{Env, HOST, ORIGIN};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read};
use std::sync::Arc;
use xexam_backend::export::{export, export_with, ExportBank, ExportFormat, ExportSheet, Langs};
use xexam_backend::models::{Figure, FigureData, ParsedWorkbook, Question};
use xexam_backend::parser::{check_xlsx, parse_workbook};

// ---------------------------------------------------------------- helpers

fn now() -> jiff::Timestamp {
    "2026-01-02T03:04:05Z".parse().expect("time")
}

/// The bank as the store hands it to the download.
fn bank_of(wb: &ParsedWorkbook) -> ExportBank {
    let mut sheets: Vec<ExportSheet> = Vec::new();
    for q in &wb.questions {
        if sheets.last().is_none_or(|s| s.name != q.sheet) {
            sheets.push(ExportSheet {
                name: q.sheet.clone(),
                questions: Vec::new(),
            });
        }
        let last = sheets.last_mut().expect("sheet");
        last.questions.push(q.clone());
    }
    ExportBank {
        id: 1,
        name: "Soup".to_string(),
        sheets,
    }
}

/// Name, whether it is compressed, and content of every part, in the order of the file.
fn parts(file: &[u8]) -> Vec<(String, bool, Vec<u8>)> {
    let mut zip = zip::ZipArchive::new(Cursor::new(file)).expect("zip");
    (0..zip.len())
        .map(|i| {
            let mut f = zip.by_index(i).expect("entry");
            let mut b = Vec::new();
            f.read_to_end(&mut b).expect("read");
            let packed = f.compression() == zip::CompressionMethod::Deflated;
            (f.name().expect("name").into_owned(), packed, b)
        })
        .collect()
}

fn text(file: &[u8], name: &str) -> String {
    let all = parts(file);
    let (.., bytes) = all.iter().find(|(n, ..)| n == name).expect(name);
    String::from_utf8(bytes.clone()).expect("utf-8")
}

/// Every match of `pattern`, its groups as text.
fn found(pattern: &str, text: &str) -> Vec<Vec<String>> {
    Regex::new(pattern)
        .expect("pattern")
        .captures_iter(text)
        .map(|c| {
            c.iter()
                .skip(1)
                .map(|g| g.map_or(String::new(), |m| m.as_str().to_string()))
                .collect()
        })
        .collect()
}

/// One question with pictures given as (side, language, name); the name is also the alt text.
fn with_figures(figures: &[(&str, &str, &str)]) -> Question {
    let wb = parse_workbook(&xlsx(&[sheet("Soup", 1)], &[])).expect("parse");
    let mut q = wb.questions[0].clone();
    for (side, lang, name) in figures {
        q.figures.push(figure(side, lang, name, 1080, 1350));
    }
    q
}

fn figure(side: &str, lang: &str, name: &str, w: u32, h: u32) -> Figure {
    let bytes = png(w, h, name);
    let hash: String = Sha256::digest(&bytes)[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Figure {
        at: side.to_string(),
        lang: lang.to_string(),
        hash,
        w,
        h,
        alt: name.to_string(),
        data: Some(Arc::new(FigureData {
            mime: "image/png",
            bytes,
        })),
    }
}

fn one_question(q: Question) -> ExportBank {
    ExportBank {
        id: 1,
        name: "Soup".to_string(),
        sheets: vec![ExportSheet {
            name: "Soup".to_string(),
            questions: vec![q],
        }],
    }
}

/// Three worksheets: every column, every picture type, odd shapes, four pictures in one cell, one picture used three times,
/// an alt text with special characters, a sheet without pictures.
fn rich_workbook() -> Vec<u8> {
    let four = |s: Sheet, cell: &str| {
        (0..4).fold(s, |s, i| {
            let x = 10.0 + 60.0 * f64::from(i);
            s.with(two(
                at(cell).off(x, 2.0),
                at(cell).off(x + 50.0, 40.0),
                &pic_with(
                    &format!("odd{i}"),
                    r#"descr="Pot &amp; &lt;lid&gt; &quot;1&quot;""#,
                    "",
                    "",
                ),
            ))
        })
    };
    let first = sheet("Soup", 3)
        .media("a", "a.png")
        .media("b", "b.gif")
        .media("c", "c.jpeg")
        .media("odd0", "wide.png")
        .media("odd1", "tall.png")
        .media("odd2", "tiny.png")
        .media("odd3", "a.png")
        .with(small_in("A2", "a"))
        .with(small_in("B2", "b"))
        .with(small_in("C2", "c"))
        .with(small_in("F2", "a"));
    let first = four(four(first, "C3"), "D3");
    let last = sheet("Bread", 2)
        .media("a", "a.png")
        .with(small_in("E3", "a"));
    xlsx(
        &[first, sheet("Plain", 1), last],
        &[
            ("a.png", png(1080, 1350, "a")),
            ("b.gif", gif(640, 200)),
            ("c.jpeg", jpeg(700, 300)),
            ("wide.png", png(5000, 16, "wide")),
            ("tall.png", png(16, 5000, "tall")),
            ("tiny.png", png(16, 16, "tiny")),
        ],
    )
}

// ---------------------------------------------------------------- the round trip through the app

async fn upload(e: &Env, cookie: &str, target: &str, data: Vec<u8>) -> Value {
    let len = data.len().to_string();
    let headers = [
        ("cookie", cookie.as_bytes()),
        ("origin", ORIGIN.as_bytes()),
        ("content-type", b"application/octet-stream".as_slice()),
        ("content-length", len.as_bytes()),
        ("x-bank-target", target.as_bytes()),
        ("x-filename", b"soup.xlsx"),
    ];
    let req = build(
        "POST",
        "/api/upload",
        Some(HOST),
        &headers,
        Body::from(data),
    );
    let r = send(&e.router, req).await;
    assert_eq!(r.status, 200, "{}", r.text());
    r.json()
}

#[tokio::test]
async fn a_downloaded_bank_with_pictures_imports_again_unchanged() {
    let e = Env::new();
    let admin = e.login("admin").await;
    let preview = upload(&e, &admin, "new", rich_workbook()).await;
    let body = json!({ "token": preview["token"] });
    let done = e.post("/api/import/confirm", &admin, body).await.json();
    let bank = done["bankId"].as_i64().expect("bankId");

    let url = format!("/api/banks/download?id={bank}&format=xlsx");
    let file = e.get(&url, &admin).await;
    assert_eq!(file.status, 200);
    let plan = upload(&e, &admin, &bank.to_string(), file.body.to_vec()).await;
    for (key, want) in [
        ("unchanged", 6),
        ("added", 0),
        ("updated", 0),
        ("removed", 0),
        ("restored", 0),
        ("figures", 13),
    ] {
        assert_eq!(plan[key], want, "{key}: {plan}");
    }
    assert!(plan.get("figuresLost").is_none(), "{plan}");
    // The only notes are the ones the first file had too: narrow pictures
    let notes = plan.to_string();
    for code in [
        "several", "cropped", "outside", "tooMany", "broken", "hidden",
    ] {
        assert!(!notes.contains(code), "{code}: {plan}");
    }
    // A second download is the same file
    let body = json!({ "token": plan["token"] });
    assert_eq!(
        e.post("/api/import/confirm", &admin, body).await.status,
        200
    );
    assert_eq!(e.get(&url, &admin).await.body, file.body);

    let word = e.get(&url.replace("xlsx", "docx"), &admin).await;
    assert_eq!(word.status, 200);
    let pictures = parts(&word.body)
        .iter()
        .filter(|(n, ..)| n.starts_with("word/media/"))
        .count();
    assert_eq!(pictures, 6);
}

// ---------------------------------------------------------------- the Excel package

#[test]
fn the_excel_file_holds_each_picture_once_and_unchanged() {
    let wb = parse_workbook(&rich_workbook()).expect("parse");
    let file = export(&bank_of(&wb), ExportFormat::Xlsx, now()).expect("export");
    check_xlsx(&file).expect("accepted by the upload check");
    let mut media: BTreeMap<String, (bool, Vec<u8>)> = parts(&file)
        .into_iter()
        .filter(|(n, ..)| n.starts_with("xl/media/"))
        .map(|(n, packed, b)| (n, (packed, b)))
        .collect();
    assert_eq!(media.len(), 6);
    for f in wb.questions.iter().flat_map(|q| &q.figures) {
        let data = f.data.as_ref().expect("data");
        let ext = data.mime.trim_start_matches("image/");
        let name = format!("xl/media/{}.{ext}", f.hash);
        let (packed, bytes) = media.get_mut(&name).unwrap_or_else(|| panic!("{name}"));
        assert!(!*packed, "stored as it is");
        assert_eq!(*bytes, data.bytes);
    }
    let types = text(&file, "[Content_Types].xml");
    for ext in ["png", "jpeg", "gif"] {
        let one = format!(r#"<Default Extension="{ext}" ContentType="image/{ext}"/>"#);
        assert_eq!(types.matches(&one).count(), 1, "{types}");
    }
    // The second worksheet has no picture and no part for one
    let names: Vec<String> = parts(&file).into_iter().map(|(n, ..)| n).collect();
    for n in [1, 3] {
        assert!(types.contains(&format!(r#"PartName="/xl/drawings/drawing{n}.xml""#)));
        let rels = text(&file, &format!("xl/drawings/_rels/drawing{n}.xml.rels"));
        let targets: HashSet<String> =
            found(r#"Id="(\w+)"[^>]*Target="\.\./(media/[^"]+)""#, &rels)
                .into_iter()
                .map(|m| {
                    assert!(names.contains(&format!("xl/{}", m[1])), "{}", m[1]);
                    m[0].clone()
                })
                .collect();
        let drawing = text(&file, &format!("xl/drawings/drawing{n}.xml"));
        for used in found(r#"r:embed="(\w+)""#, &drawing) {
            assert!(targets.contains(&used[0]));
        }
    }
    assert!(!names
        .iter()
        .any(|n| n.contains("drawing2") || n.contains("sheet2.xml.rels")));
    assert!(!text(&file, "xl/worksheets/sheet2.xml").contains("<drawing"));
    // Excel must not shrink a picture somebody adds by hand
    assert!(text(&file, "xl/workbook.xml").contains(r#"defaultImageDpi="32767""#));
}

#[test]
fn a_picture_lies_small_inside_its_cell_and_beside_the_others() {
    let wb = parse_workbook(&rich_workbook()).expect("parse");
    let file = export(&bank_of(&wb), ExportFormat::Xlsx, now()).expect("export");
    let drawing = text(&file, "xl/drawings/drawing1.xml");
    let corner = r"<xdr:col>(\d+)</xdr:col><xdr:colOff>(\d+)</xdr:colOff><xdr:row>(\d+)</xdr:row><xdr:rowOff>(\d+)</xdr:rowOff>";
    let anchors = found(
        &format!(
            r#"<xdr:twoCellAnchor editAs="twoCell"><xdr:from>{corner}</xdr:from><xdr:to>{corner}</xdr:to>"#
        ),
        &drawing,
    );
    assert_eq!(anchors.len(), 12);
    let mut before: Option<(i64, i64, i64)> = None;
    for a in &anchors {
        let n: Vec<i64> = a.iter().map(|v| v.parse().expect("number")).collect();
        let (col, row) = (n[0], n[2]);
        assert_eq!((n[4], n[6]), (col, row), "both corners in one cell");
        let px = |emu: i64| emu / 9525;
        let width = if col < 3 { 60 * 7 } else { 50 * 7 };
        assert!(px(n[1]) > 0 && px(n[5]) <= width - 8, "{n:?}");
        assert_eq!(px(n[3]), 4);
        assert!((1..=40).contains(&px(n[7] - n[3])) && n[5] > n[1], "{n:?}");
        if let Some((c, r, end)) = before {
            assert!((c, r) != (col, row) || n[1] > end, "side by side");
        }
        before = Some((col, row, n[5]));
    }
    // 1080 x 1350 is 32 x 40, 16 x 16 is never enlarged
    let sizes: HashSet<(i64, i64)> = anchors
        .iter()
        .map(|a| {
            let n: Vec<i64> = a.iter().map(|v| v.parse().expect("number")).collect();
            ((n[5] - n[1]) / 9525, (n[7] - n[3]) / 9525)
        })
        .collect();
    assert!(
        sizes.contains(&(32, 40)) && sizes.contains(&(16, 16)),
        "{sizes:?}"
    );
    // Alt texts only where there is one
    assert_eq!(drawing.matches("descr=").count(), 8);
    assert!(drawing.contains(r#"descr="Pot &amp; &lt;lid&gt; &quot;1&quot;""#));
}

/// (side, language, alt text) of the only question of an Excel download with `langs`.
fn excel_figures(q: &Question, langs: &str) -> Vec<(String, String, String)> {
    let langs = Langs::parse(langs).expect("langs");
    let file = export_with(&one_question(q.clone()), ExportFormat::Xlsx, langs, now());
    let file = file.expect("export");
    // Read from the drawing: a file without the English columns does not import
    let Some((.., xml)) = parts(&file)
        .into_iter()
        .find(|(n, ..)| n == "xl/drawings/drawing1.xml")
    else {
        return Vec::new();
    };
    let xml = String::from_utf8(xml).expect("utf-8");
    found(
        r#"<xdr:from><xdr:col>(\d)</xdr:col>.*?descr="([^"]*)""#,
        &xml,
    )
    .into_iter()
    .map(|m| {
        let col: usize = m[0].parse().expect("column");
        let side = if col < 3 { "stem" } else { "explain" };
        let lang = ["en", "zh", "ja"][col % 3];
        (side.to_string(), lang.to_string(), m[1].clone())
    })
    .collect()
}

#[test]
fn unticked_languages_leave_their_pictures_out_of_the_excel_file() {
    let got = |q: &Question, langs: &str| -> Vec<String> {
        excel_figures(q, langs)
            .into_iter()
            .map(|(side, lang, name)| format!("{side} {lang} {name}"))
            .collect()
    };
    let q = with_figures(&[
        ("stem", "en", "s-en"),
        ("stem", "zh", "s-zh"),
        ("stem", "ja", "s-ja"),
        ("explain", "zh", "x-zh"),
        ("explain", "ja", "x-ja"),
    ]);
    assert_eq!(got(&q, "en,zh,ja").len(), 5);
    assert_eq!(got(&q, "zh"), ["stem zh s-zh", "explain zh x-zh"]);
    // A ticked language has pictures on each side, so nothing is moved for the other one
    assert_eq!(
        got(&q, "en,ja"),
        ["stem en s-en", "stem ja s-ja", "explain ja x-ja"]
    );
    // No ticked language has one: the first ticked column gets what the app shows there
    assert_eq!(got(&q, "en"), ["stem en s-en", "explain en x-zh"]);
    let wordless = with_figures(&[("stem", "ja", "s"), ("explain", "en", "x")]);
    assert_eq!(got(&wordless, "zh"), ["stem zh s", "explain zh x"]);
    assert_eq!(got(&wordless, "en,zh"), ["stem en s", "explain en x"]);
    assert_eq!(got(&wordless, "zh,ja"), ["stem ja s", "explain zh x"]);
}

#[test]
fn a_moved_explanation_picture_follows_the_text_the_app_shows() {
    let mut q = with_figures(&[("explain", "en", "x-en"), ("explain", "zh", "x-zh")]);
    let name = |q: &Question| excel_figures(q, "ja")[0].2.clone();
    assert_eq!(name(&q), "x-zh");
    // Only an English explanation: a Japanese reader sees that one, so its picture goes along
    let e = q.explain.as_mut().expect("explain");
    e.zh = None;
    e.ja = None;
    assert_eq!(name(&q), "x-en");
}

// ---------------------------------------------------------------- the Word package

/// The document as lines: the text of each paragraph, a picture as `[alt]`.
fn word_lines(file: &[u8]) -> Vec<String> {
    let xml = text(file, "word/document.xml");
    found(r"<w:p>(.*?)</w:p>", &xml)
        .into_iter()
        .map(|p| {
            found(
                r#"<w:t [^>]*>([^<]*)</w:t>|<wp:docPr [^>]*descr="([^"]*)""#,
                &p[0],
            )
            .into_iter()
            .map(|m| {
                if m[1].is_empty() {
                    m[0].clone()
                } else {
                    format!("[{}]", m[1])
                }
            })
            .collect::<String>()
        })
        .collect()
}

fn word(q: &Question, langs: &str) -> Vec<u8> {
    let langs = Langs::parse(langs).expect("langs");
    export_with(&one_question(q.clone()), ExportFormat::Docx, langs, now()).expect("export")
}

#[test]
fn word_pictures_follow_the_question_and_precede_the_explanation() {
    let q = with_figures(&[
        ("stem", "en", "s-en"),
        ("explain", "en", "x1"),
        ("explain", "en", "x2"),
        ("explain", "zh", "x-zh"),
    ]);
    let lines = word_lines(&word(&q, "en"));
    let place = |s: &str| {
        lines
            .iter()
            .position(|l| l.starts_with(s))
            .unwrap_or_else(|| panic!("{s}: {lines:?}"))
    };
    assert_eq!(place("[s-en]"), place("Which spoon") + 1);
    assert_eq!(place("A. "), place("[s-en]") + 1);
    // Two pictures are numbered, one is not
    let answer = place("Answer: ");
    assert_eq!(
        lines[answer + 1..answer + 5],
        ["Figure 1", "[x1]", "Figure 2", "[x2]"]
    );
    assert!(lines[answer + 5].starts_with("Explanation: "), "{lines:?}");
    assert_eq!(lines.iter().filter(|l| l.starts_with("Figure")).count(), 2);

    // Without pictures of its own a language shows those the app would show: for the question English, Chinese, Japanese, for the
    // explanation the ones of the text it shows, then Chinese, Japanese, English (v3.8; before, the English ones first)
    let zh: Vec<String> = word_lines(&word(&q, "zh"));
    assert!(zh.contains(&"[s-en]".to_string()) && zh.contains(&"[x-zh]".to_string()));
    assert!(!zh.contains(&"[x1]".to_string()));
    let ja = word_lines(&word(&q, "ja"));
    assert!(ja.contains(&"[x-zh]".to_string()) && !ja.contains(&"[x1]".to_string()));
    let mut english = q.clone();
    let e = english.explain.as_mut().expect("explain");
    (e.zh, e.ja) = (None, None);
    let ja = word_lines(&word(&english, "ja"));
    assert!(ja.contains(&"図 2".to_string()) && ja.contains(&"[x2]".to_string()));
    let only = with_figures(&[("stem", "ja", "j"), ("stem", "zh", "z")]);
    assert!(word_lines(&word(&only, "en")).contains(&"[z]".to_string()));
}

#[test]
fn the_word_package_holds_each_picture_once() {
    let mut q = with_figures(&[("stem", "en", "s"), ("explain", "zh", "x")]);
    q.figures[0].alt = "Pot & \"lid\"".to_string();
    // Smaller than the box, and an entry whose picture is missing
    q.figures.push(figure("explain", "zh", "low", 200, 100));
    let mut gone = figure("explain", "zh", "gone", 200, 200);
    gone.data = None;
    q.figures.push(gone);
    let file = word(&q, "en,zh,ja");
    let media: Vec<(String, bool, Vec<u8>)> = parts(&file)
        .into_iter()
        .filter(|(n, ..)| n.starts_with("word/media/"))
        .collect();
    assert_eq!(media.len(), 3);
    assert!(media.iter().all(|(_, packed, _)| !packed));
    let types = text(&file, "[Content_Types].xml");
    assert_eq!(types.matches(r#"Extension="png""#).count(), 1);
    let rels = text(&file, "word/_rels/document.xml.rels");
    let targets: BTreeMap<String, String> = found(r#"Id="(f\w+)"[^>]*Target="([^"]+)""#, &rels)
        .into_iter()
        .map(|m| (m[0].clone(), m[1].clone()))
        .collect();
    assert_eq!(targets.len(), 3);
    let xml = text(&file, "word/document.xml");
    let used = found(r#"r:embed="(\w+)""#, &xml);
    assert_eq!(used.len(), 9, "three languages, each with the same three");
    for u in &used {
        let name = format!("word/{}", targets[&u[0]]);
        assert!(media.iter().any(|(n, ..)| *n == name), "{name}");
    }
    let ids: HashSet<String> = found(r#"<wp:docPr id="(\d+)""#, &xml)
        .into_iter()
        .map(|m| m[0].clone())
        .collect();
    assert_eq!(ids.len(), 9, "ids are unique");
    assert!(xml.contains(r#"descr="Pot &amp; &quot;lid&quot;""#));
    // 1080 x 1350 fills the height of 14 cm; 200 x 100 keeps its size
    let sizes: HashSet<(String, String)> = found(r#"<wp:extent cx="(\d+)" cy="(\d+)"/>"#, &xml)
        .into_iter()
        .map(|m| (m[0].clone(), m[1].clone()))
        .collect();
    let want = [("4032000", "5040000"), ("1905000", "952500")];
    assert_eq!(
        sizes,
        want.map(|(w, h)| (w.to_string(), h.to_string())).into()
    );
}

// ---------------------------------------------------------------- without pictures

/// The digests were made with the code of v3.6. They cover the parts, not the packed file, which may change with the
/// compression library.
#[test]
fn a_bank_without_pictures_gives_the_file_of_v36() {
    let wb = parse_workbook(&xlsx(&[sheet("Soup", 3), sheet("Bread", 1)], &[])).expect("parse");
    for (format, want) in [
        (ExportFormat::Xlsx, "cb6263d4a9aabb7c"),
        (ExportFormat::Docx, "44cb98c1557efe4f"),
    ] {
        let file = export(&bank_of(&wb), format, now()).expect("export");
        let mut h = Sha256::new();
        for (name, packed, bytes) in parts(&file) {
            h.update(format!("{name}|{packed}|{}|", bytes.len()));
            h.update(bytes);
        }
        let got: String = h.finalize()[..8]
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(got, want, "{format:?}");
    }
}

// ---------------------------------------------------------------- by hand

/// Writes both downloads of a workbook, to open them in Excel and Word. Never run in CI; the output must stay outside the
/// repository.
#[test]
#[ignore]
fn write_the_downloads_of_a_workbook() {
    let var = |name: &str| std::env::var(name).ok();
    let (Some(input), Some(out)) = (var("XEXAM_EXPORT_XLSX"), var("XEXAM_EXPORT_OUT")) else {
        println!(
            "usage: XEXAM_EXPORT_XLSX=<workbook> XEXAM_EXPORT_OUT=<out dir> [XEXAM_EXPORT_LANGS=en,zh,ja] \
             cargo test --test v37_export -- --ignored --nocapture"
        );
        return;
    };
    let langs = var("XEXAM_EXPORT_LANGS").map_or(Langs::ALL, |l| Langs::parse(&l).expect("langs"));
    let wb = parse_workbook(&std::fs::read(input).expect("read")).expect("parse");
    for format in [ExportFormat::Xlsx, ExportFormat::Docx] {
        let file = export_with(&bank_of(&wb), format, langs, now()).expect("export");
        let path = std::path::Path::new(&out).join(format!("download.{}", format.as_str()));
        std::fs::write(&path, &file).expect("write");
        println!("{}: {} bytes", path.display(), file.len());
    }
    let again = export_with(&bank_of(&wb), ExportFormat::Xlsx, Langs::ALL, now()).expect("export");
    let again = parse_workbook(&again).expect("parse");
    let same = |a: &Question, b: &Question| (&a.id, &a.figures) == (&b.id, &b.figures);
    let all = wb.questions.iter().zip(&again.questions);
    assert!(all.clone().count() == wb.questions.len() && all.clone().all(|(a, b)| same(a, b)));
}
