//! v3.5 (BE-3): the `_xHHHH_` escapes of the .xlsx string type. Excel writes a carriage return in a cell as `_x000D_`; the
//! import decodes it, and the Excel download escapes a literal `_xHHHH_`, so the round trip keeps text and ids.
//! Made-up sample questions only.
use std::io::{Cursor, Read, Write};

use xexam_backend::export::xlsx::{write_xlsx, HEADER};
use xexam_backend::export::{ExportBank, ExportSheet};
use xexam_backend::models::ParsedWorkbook;
use xexam_backend::parser::{check_xlsx, parse_workbook};

#[derive(Clone, Copy, Debug)]
enum Cells {
    Inline,
    Shared,
    /// Shared strings cut into two rich-text runs at every line break
    Runs,
    /// The stored result of a formula
    Formula,
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// A workbook with one sheet; `cells` says how the text is stored. The text goes in as it is (escapes included).
fn workbook(rows: &[Vec<String>], cells: Cells) -> Vec<u8> {
    let mut sheet = String::new();
    let mut shared = String::new();
    let mut n = 0;
    for (i, cols) in rows.iter().enumerate() {
        let r = i + 1;
        sheet.push_str(&format!(r#"<row r="{r}">"#));
        for (k, t) in cols.iter().enumerate() {
            let at = format!("{}{r}", char::from(b'A' + u8::try_from(k).expect("col")));
            let t = esc(t);
            match cells {
                Cells::Inline => sheet.push_str(&format!(
                    r#"<c r="{at}" t="inlineStr"><is><t xml:space="preserve">{t}</t></is></c>"#
                )),
                Cells::Formula => {
                    sheet.push_str(&format!(r#"<c r="{at}" t="str"><f>X1</f><v>{t}</v></c>"#))
                }
                Cells::Shared | Cells::Runs => {
                    let body = match cells {
                        Cells::Runs => t
                            .split_inclusive("_x000D_")
                            .map(|run| format!(r#"<r><t xml:space="preserve">{run}</t></r>"#))
                            .collect(),
                        _ => format!(r#"<t xml:space="preserve">{t}</t>"#),
                    };
                    shared.push_str(&format!("<si>{body}</si>"));
                    sheet.push_str(&format!(r#"<c r="{at}" t="s"><v>{n}</v></c>"#));
                    n += 1;
                }
            }
        }
        sheet.push_str("</row>");
    }
    const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    let mut put = |name: &str, body: String| {
        w.start_file(name, opts).expect("start");
        w.write_all(body.as_bytes()).expect("write");
    };
    put(
        "xl/workbook.xml",
        format!(
            r#"<workbook xmlns="{NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Colours" sheetId="1" r:id="rId1"/></sheets></workbook>"#
        ),
    );
    put(
        "xl/_rels/workbook.xml.rels",
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/s1.xml"/></Relationships>"#.to_string(),
    );
    put(
        "xl/sharedStrings.xml",
        format!(r#"<sst xmlns="{NS}">{shared}</sst>"#),
    );
    put(
        "xl/worksheets/s1.xml",
        format!(r#"<worksheet xmlns="{NS}"><sheetData>{sheet}</sheetData></worksheet>"#),
    );
    let out = w.finish().expect("finish").into_inner();
    check_xlsx(&out).expect("valid xlsx");
    out
}

fn row<const N: usize>(cells: [&str; N]) -> Vec<String> {
    cells.iter().map(|c| c.to_string()).collect()
}

fn six_columns() -> Vec<Vec<String>> {
    vec![
        row(HEADER),
        row([
            "Which colour is the sky on a clear day?\nA. Blue\nB. Green",
            "【中文翻译】\n晴天时天空是什么颜色？\nA. 蓝色\nB. 绿色",
            "晴れた日の空は何色ですか。\nA. 青\nB. 緑",
            "【Answer】A\n【Explanation】Sunlight scatters.\nMostly the blue part.",
            "【答案】A\n【解析】阳光散射。\n主要是蓝光。",
            "【正解】A\n【解説】日光が散乱します。\n主に青い光です。",
        ]),
    ]
}

fn four_columns() -> Vec<Vec<String>> {
    vec![row([
        "Which colour is grass?\nA. Blue\nB. Green",
        "草是什么颜色？\nA. 蓝色\nB. 绿色",
        "草は何色ですか。\nA. 青\nB. 緑",
        "【答案】B\n【解析】草是绿色的。",
    ])]
}

fn map(rows: &[Vec<String>], f: impl Fn(&str) -> String) -> Vec<Vec<String>> {
    rows.iter()
        .map(|r| r.iter().map(|t| f(t)).collect())
        .collect()
}

fn json(pw: &ParsedWorkbook) -> String {
    serde_json::to_string(&pw.questions).expect("json")
}

/// CR LF as Excel stores it (`_x000D_` + LF, or both escaped) and a lone CR give the same questions, with the same ids, as
/// plain line breaks: in every column, however the text is stored, and in an older layout too.
#[test]
fn carriage_returns_are_line_breaks_in_every_column() {
    for (layout, rows) in [("six", six_columns()), ("four", four_columns())] {
        let clean = parse_workbook(&workbook(&rows, Cells::Inline)).expect("clean");
        assert_eq!(clean.questions.len(), 1, "{layout}");
        for cells in [Cells::Inline, Cells::Shared, Cells::Runs, Cells::Formula] {
            for with in ["_x000D_\n", "_x000D__x000A_", "_x000d_"] {
                let escaped = map(&rows, |t| t.replace('\n', with));
                let pw = parse_workbook(&workbook(&escaped, cells)).expect("parse");
                assert_eq!(json(&pw), json(&clean), "{layout} {cells:?} {with:?}");
            }
        }
    }
}

/// The stem of a six-column question whose English stem is `stem`.
fn stem_of(stem: &str, cells: Cells) -> String {
    let mut rows = six_columns();
    rows[1][0] = format!("{stem}\nA. Blue\nB. Green");
    let pw = parse_workbook(&workbook(&rows, cells)).expect("parse");
    assert_eq!(pw.questions.len(), 1, "{stem}");
    pw.questions[0].stem.clone()
}

#[test]
fn escapes_are_decoded_once_and_other_text_stays() {
    for (stored, shown) in [
        // an escaped underscore is not read again
        ("Is _x005F_x000D_ a code?", "Is _x000D_ a code?"),
        (
            "Is _x005F_x005F_x005F_x000D_ a code?",
            "Is _x005F_x000D_ a code?",
        ),
        ("Is _x0041_ a letter?", "Is A a letter?"),
        // two breaks stay two breaks
        ("One_x000D__x000D_two?", "One\n\ntwo?"),
        ("One_x000D_\n\ntwo?", "One\n\ntwo?"),
        // not an escape: no hex digits, a missing underscore, a capital X, three digits, a surrogate
        ("Is _x000G_ a code?", "Is _x000G_ a code?"),
        ("Is _x000D a code?", "Is _x000D a code?"),
        ("Is _X000D_ a code?", "Is _X000D_ a code?"),
        ("Is _x00D_ a code?", "Is _x00D_ a code?"),
        ("Is _xD83D_ a code?", "Is _xD83D_ a code?"),
        ("Is my_xylophone_x1 loud?", "Is my_xylophone_x1 loud?"),
        ("Is 颜色_x颜色色色_ a word?", "Is 颜色_x颜色色色_ a word?"),
        // a character XML does not allow is dropped
        ("Is _x0001_this_xFFFF_ clean?", "Is this clean?"),
    ] {
        for cells in [Cells::Inline, Cells::Shared, Cells::Formula] {
            assert_eq!(stem_of(stored, cells), shown, "{stored:?} {cells:?}");
        }
    }
}

/// Text that looks like an escape survives the Excel download and a new import, with the same id.
#[test]
fn a_literal_escape_survives_the_round_trip() {
    for stem in [
        "Is _x000D_ a code?",
        "Is _x005F_ a code?",
        "Is _xD83D_x000D_ a code?",
        "Is __x000A__x0041_x0042_ a code?",
        "Is _x000G_ a code?",
    ] {
        let mut rows = six_columns();
        rows[1][0] = format!("{stem}\nA. Blue\nB. Green");
        let stored = map(&rows, |t| t.replace("_x", "_x005F_x"));
        let first = parse_workbook(&workbook(&stored, Cells::Inline)).expect("parse");
        assert_eq!(first.questions[0].stem, stem);
        let file = write_xlsx(&ExportBank {
            id: 7,
            name: "Colours".to_string(),
            sheets: vec![ExportSheet {
                name: "Colours".to_string(),
                questions: first.questions.clone(),
            }],
        })
        .expect("export");
        let again = parse_workbook(&file).expect("parse the export");
        assert_eq!(json(&again), json(&first), "{stem}");
    }
}

/// A text without such a pattern is written as it always was.
#[test]
fn the_download_escapes_nothing_else() {
    let mut rows = six_columns();
    rows[1][0] = "Is snake_case or _x or x_y_z a name?\nA. Blue\nB. Green".to_string();
    let first = parse_workbook(&workbook(&rows, Cells::Inline)).expect("parse");
    let file = write_xlsx(&ExportBank {
        id: 7,
        name: "Names".to_string(),
        sheets: vec![ExportSheet {
            name: "Names".to_string(),
            questions: first.questions,
        }],
    })
    .expect("export");
    let mut zip = zip::ZipArchive::new(Cursor::new(file)).expect("zip");
    let mut xml = String::new();
    zip.by_name("xl/worksheets/sheet1.xml")
        .expect("sheet")
        .read_to_string(&mut xml)
        .expect("read");
    assert!(xml.contains("Is snake_case or _x or x_y_z a name?"));
    assert!(!xml.contains("_x005F_"));
}
