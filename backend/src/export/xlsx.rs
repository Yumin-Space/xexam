//! The Excel download of a bank: the six-column IMPORT layout (A English question, B Chinese question, C Japanese
//! question, D English answer + explanation, E Chinese, F Japanese), one worksheet per sheet of the bank, a header row on
//! top of each. The file imports again as it is: the cells are the inverse of the six-column parser
//! (`parser::question::parse_six_columns`), and a sheet name Excel accepts is kept exactly, so the question ids stay.
//!
//! What cannot round-trip is accepted: option or item text that itself looks like an option or number line, a question text
//! with a list A, B, ... that is longer than the options (the import lists that row as unreadable), a hotspot choice that
//! contains `/ ( ) ; ,`, a note that contains parentheses, a question or memory aid that holds a recognised `【…】` heading (an
//! explanation may, since v3.8), and a sheet name that had to be changed for Excel (its questions then get new ids).
//!
//! v3.7: the pictures of a question lie small over the cell of their side and language, at the right end of its upper edge,
//! where they cover the least text; the file inside is the original in full size.
use super::{figures_of, xml_text, ExportBank, ExportError, Langs, Media};
use crate::models::{Answer, Figure, Kind, Question, Zh};
use std::borrow::Cow;
use std::collections::HashSet;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// The header row written at the top of every sheet. It makes the six-column detection work on every sheet, also on a
/// sheet whose questions have no Japanese text (C1 contains kana, E1/F1 contain an answer heading), and the parser
/// ignores it as a question (A1 is one line, D1 has no 【】 heading).
pub const HEADER: [&str; 6] = [
    "Question (English)",
    "中文题目",
    "日本語の問題",
    "Answer (English)",
    "【答案】和解析",
    "【正解】と解説",
];

/// Excel's limit of one cell, in UTF-16 code units.
const MAX_CELL_UNITS: usize = 32_767;
/// Excel's limit of a worksheet name, in UTF-16 code units.
const MAX_NAME_UNITS: usize = 31;

/// UTF-16 length of `s`.
fn units(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `s` cut at a character boundary to at most `max` UTF-16 code units.
fn cut_units(s: &str, max: usize) -> &str {
    let mut used = 0;
    for (i, c) in s.char_indices() {
        used += c.len_utf16();
        if used > max {
            return s.get(..i).unwrap_or("");
        }
    }
    s
}

// ------------------------------------------------------------------ Cells

/// The English answer text shared by columns D, E and F: the letters joined `", "` for a choice question, and
/// `1. {choice}; 2. {choice}` (the English choice at the stored index of each item) for a hotspot. A bad index gives `?`.
fn answer_text(q: &Question) -> String {
    match &q.answer {
        Answer::Letters(letters) => letters.join(", "),
        Answer::Indexes(idx) => q
            .items
            .iter()
            .enumerate()
            .map(|(i, it)| {
                let choice = idx
                    .get(i)
                    .and_then(|&j| usize::try_from(j).ok())
                    .and_then(|j| it.choices.get(j))
                    .map_or("?", String::as_str);
                format!("{}. {choice}", i + 1)
            })
            .collect::<Vec<_>>()
            .join("; "),
    }
}

fn is_hotspot(q: &Question) -> bool {
    q.kind == Kind::Hotspot || (q.options.is_empty() && !q.items.is_empty())
}

/// Column A.
fn english_cell(q: &Question) -> String {
    if is_hotspot(q) {
        let mut a = format!("HOTSPOT\n{}", q.stem);
        for (i, it) in q.items.iter().enumerate() {
            let lines: Vec<&str> = it.text.split('\n').collect();
            let (last, extra) = lines.split_last().map_or(("", &[][..]), |(l, e)| (*l, e));
            for line in extra {
                a.push('\n');
                a.push_str(line);
            }
            a.push_str(&format!("\n{}. {last}", i + 1));
            if !it.choices.is_empty() {
                a.push('\t');
                a.push_str(&it.choices.join(" / "));
            }
        }
        a
    } else {
        let mut a = q.stem.clone();
        for o in &q.options {
            a.push_str(&format!("\n{}. {}", o.key, o.text));
        }
        a
    }
}

/// Column C: the Japanese question (empty without one).
fn japanese_cell(q: &Question) -> String {
    let Some(ja) = q.ja.as_ref() else {
        return String::new();
    };
    let mut c = ja.stem.clone();
    localized_lines(q, ja, &mut c);
    c
}

/// Appends the option / item lines of `t` (a language of the question) to `out`.
fn localized_lines(q: &Question, t: &Zh, out: &mut String) {
    if is_hotspot(q) {
        let Some(items) = t.items.as_ref() else {
            return;
        };
        for (i, text) in items.iter().enumerate() {
            out.push_str(&format!("\n{}. {text}", i + 1));
            if let Some(ch) = t.choices.as_ref().and_then(|c| c.get(i)) {
                if !ch.is_empty() {
                    out.push('\u{3000}');
                    out.push_str(&ch.join(" / "));
                }
            }
        }
    } else if let Some(options) = t.options.as_ref() {
        for (o, text) in q.options.iter().zip(options) {
            out.push_str(&format!("\n{}. {text}", o.key));
        }
    }
}

/// One answer column: `{answer heading}{ans}{note}` then the explanation and memory aid sections, each only when
/// non-empty. `parens` is the pair of brackets around the note.
fn answer_cell(
    headings: [&str; 3],
    parens: (&str, &str),
    ans: &str,
    note: &str,
    explanation: &str,
    mnemonic: &str,
) -> String {
    let mut s = format!("{}{ans}", headings[0]);
    if !note.is_empty() {
        s.push_str(&format!("{}{note}{}", parens.0, parens.1));
    }
    if !explanation.is_empty() {
        s.push_str(&format!("\n{}{explanation}", headings[1]));
    }
    if !mnemonic.is_empty() {
        s.push_str(&format!("\n{}{mnemonic}", headings[2]));
    }
    s
}

/// The six cells A-F of one question (the inverse of the six-column parser).
pub fn question_cells(q: &Question) -> [String; 6] {
    let ans = answer_text(q);
    let explain = q.explain.as_ref();
    let empty = String::new();
    let pick = |t: Option<&crate::models::ExplainText>| match t {
        Some(t) => (t.note.clone(), t.explanation.clone(), t.mnemonic.clone()),
        None => (empty.clone(), empty.clone(), empty.clone()),
    };
    let (en_note, mut en_expl, mut en_mn) = pick(explain.and_then(|e| e.en.as_ref()));
    if explain.is_none() {
        // Defensive: a question without per-language text keeps its compatibility copies in the English column
        en_expl = q.explanation.clone();
        en_mn = q.mnemonic.clone();
    }
    let (zh_note, zh_expl, zh_mn) = pick(explain.and_then(|e| e.zh.as_ref()));
    let (ja_note, ja_expl, ja_mn) = pick(explain.and_then(|e| e.ja.as_ref()));
    [
        english_cell(q),
        q.translation.clone(),
        japanese_cell(q),
        answer_cell(
            ["【Answer】", "【Explanation】", "【Memory aid】"],
            (" (", ")"),
            &ans,
            &en_note,
            &en_expl,
            &en_mn,
        ),
        answer_cell(
            ["【答案】", "【解析】", "【记忆口诀】"],
            ("（", "）"),
            &ans,
            &zh_note,
            &zh_expl,
            &zh_mn,
        ),
        answer_cell(
            ["【正解】", "【解説】", "【覚え方】"],
            ("（", "）"),
            &ans,
            &ja_note,
            &ja_expl,
            &ja_mn,
        ),
    ]
}

// ------------------------------------------------------------------ Sheet names

/// Whether Excel accepts `name` as a worksheet name as it is.
fn name_ok(name: &str) -> bool {
    !name.is_empty()
        && units(name) <= MAX_NAME_UNITS
        && !name.starts_with('\'')
        && !name.ends_with('\'')
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
}

/// `name` made acceptable to Excel (see [`sheet_names`]).
fn clean_name(name: &str) -> String {
    let replaced: String = name
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let t = replaced.trim_matches('\'');
    let t = cut_units(t, MAX_NAME_UNITS).trim_matches('\'');
    if t.is_empty() {
        "Sheet".to_string()
    } else {
        t.to_string()
    }
}

/// Excel-safe, unique worksheet names for `names` (same length, same order). A name Excel accepts is kept EXACTLY (so a
/// re-import keeps the question ids). Otherwise:
/// - `: \ / ? * [ ]` and control characters become `_`;
/// - a leading or trailing `'` is removed;
/// - the name is cut to 31 UTF-16 code units;
/// - an empty result becomes `Sheet`.
///
/// A name that equals an earlier one case-insensitively gets ` (2)`, ` (3)`, … (cut first so the result stays at most
/// 31 units).
pub fn sheet_names(names: &[String]) -> Vec<String> {
    let mut taken: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(names.len());
    for name in names {
        let base = if name_ok(name) {
            name.clone()
        } else {
            clean_name(name)
        };
        let mut chosen = base.clone();
        let mut n = 2;
        while taken.contains(&chosen.to_lowercase()) {
            let suffix = format!(" ({n})");
            let room = MAX_NAME_UNITS.saturating_sub(units(&suffix));
            chosen = format!("{}{suffix}", cut_units(&base, room));
            n += 1;
        }
        taken.insert(chosen.to_lowercase());
        out.push(chosen);
    }
    out
}

// ------------------------------------------------------------------ Workbook parts

const XML_DECL: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const NS_MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

/// The column letter of a zero-based index below 26.
fn col_letter(i: usize) -> char {
    char::from(b'A' + u8::try_from(i.min(25)).unwrap_or(25))
}

/// `text` with the `_` of every literal `_xHHHH_` (four hex digits) written as `_x005F_`: Excel and the importer would
/// decode it otherwise. Every `_` is looked at on its own, because one can end a pattern and start the next.
fn escape_literal(text: &str) -> Cow<'_, str> {
    let is_pattern = |s: &str| {
        let b = s.as_bytes();
        b.len() >= 7
            && b.starts_with(b"_x")
            && b.get(2..6)
                .is_some_and(|d| d.iter().all(u8::is_ascii_hexdigit))
            && b.get(6) == Some(&b'_')
    };
    if !text.contains("_x") {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len() + 16);
    for (i, c) in text.char_indices() {
        if c == '_' && text.get(i..).is_some_and(is_pattern) {
            out.push_str("_x005F_");
        } else {
            out.push(c);
        }
    }
    Cow::Owned(out)
}

/// One cell, cut to Excel's limit (`cut` is set when a cell had to be shortened; the limit counts the text before it is
/// escaped). Empty cells are left out.
fn cell_xml(col: usize, row: usize, text: &str, cut: &mut bool) -> String {
    if text.is_empty() {
        return String::new();
    }
    let text = if units(text) > MAX_CELL_UNITS {
        *cut = true;
        cut_units(text, MAX_CELL_UNITS)
    } else {
        text
    };
    format!(
        r#"<c r="{}{row}" t="inlineStr" s="1"><is><t xml:space="preserve">{}</t></is></c>"#,
        col_letter(col),
        xml_text(&escape_literal(text))
    )
}

fn row_xml(row: usize, cells: &[String; 6], cut: &mut bool) -> String {
    let mut s = format!(r#"<row r="{row}">"#);
    for (i, text) in cells.iter().enumerate() {
        s.push_str(&cell_xml(i, row, text, cut));
    }
    s.push_str("</row>");
    s
}

/// The six cells of `q` with the columns of unticked languages emptied (A and D English, B and E Chinese, C and F Japanese).
pub fn question_cells_for(q: &Question, langs: Langs) -> [String; 6] {
    let mut cells = question_cells(q);
    for (on, cols) in [(langs.en, [0, 3]), (langs.zh, [1, 4]), (langs.ja, [2, 5])] {
        if !on {
            for c in cols {
                cells[c].clear();
            }
        }
    }
    cells
}

// ------------------------------------------------------------------ Pictures

/// Column width in characters (A-C, D-F), written into `<cols>`; one character of the default font is 7 px wide.
const COL_CHARS: [i64; 2] = [60, 50];
/// The box a picture is fitted into, in px. Four of them (the most a cell can have) fit beside each other in column D-F.
const PIC_W: f64 = 80.0;
const PIC_H: f64 = 40.0;
/// Distance to the upper edge of the row, between two pictures, and to the right edge of the column. The last one leaves
/// room for programs that draw columns a little narrower: a picture must never reach into the next cell.
const PIC_TOP: i64 = 4;
const PIC_GAP: i64 = 4;
const PIC_RIGHT: i64 = 12;
/// The least room of one picture: the importer counts narrower ones as this wide
const PIC_SLOT: i64 = 24;
const EMU_PER_PX: i64 = 9525;

const NS_DRAWING: &str = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

/// The language whose explanation text the app shows to a reader of `want`.
fn shown_explanation(q: &Question, want: &'static str) -> &'static str {
    let has_text = |lang: &str| {
        let e = q.explain.as_ref().and_then(|e| match lang {
            "en" => e.en.as_ref(),
            "zh" => e.zh.as_ref(),
            _ => e.ja.as_ref(),
        });
        e.is_some_and(|t| !t.explanation.is_empty())
    };
    [want, "zh", "ja", "en"]
        .into_iter()
        .find(|l| has_text(l))
        .unwrap_or(want)
}

/// The pictures of the six cells of `q`. Pictures of unticked languages are left out like their text; when that would leave
/// a side without any, its first ticked column gets the pictures the app shows to a reader of that language, so a drawing
/// without words is not lost.
fn cell_figures(q: &Question, langs: Langs) -> [Vec<&Figure>; 6] {
    let mut cells: [Vec<&Figure>; 6] = Default::default();
    if q.figures.is_empty() {
        return cells;
    }
    let ticked = langs.codes();
    let column = |lang: &str| Langs::ALL.codes().iter().position(|l| *l == lang);
    for (at, side) in [("stem", 0), ("explain", 3)] {
        for lang in &ticked {
            if let Some(i) = column(lang) {
                cells[side + i] = figures_of(q, at, &[lang]);
            }
        }
        let Some(want) = ticked.first() else { continue };
        if cells[side..side + 3].iter().all(Vec::is_empty) {
            let order = if at == "stem" {
                ["en", "zh", "ja", ""]
            } else {
                [shown_explanation(q, want), "zh", "ja", "en"]
            };
            cells[side + column(want).unwrap_or(0)] = figures_of(q, at, &order);
        }
    }
    cells
}

/// Width and height in px of `f` fitted into the box, in proportion and never enlarged.
#[allow(clippy::cast_possible_truncation)]
fn stamp_size(f: &Figure) -> (i64, i64) {
    let (w, h) = (f64::from(f.w.max(1)), f64::from(f.h.max(1)));
    let k = (PIC_W / w).min(PIC_H / h).min(1.0);
    let px = |v: f64| ((v * k).round() as i64).max(1);
    (px(w), px(h))
}

/// The drawing part of one worksheet and the pictures it names.
#[derive(Default)]
struct Drawing<'a> {
    anchors: String,
    count: usize,
    media: Media<'a>,
}

impl<'a> Drawing<'a> {
    fn of(questions: &'a [Question], langs: Langs) -> Drawing<'a> {
        let mut d = Drawing::default();
        for (i, q) in questions.iter().enumerate() {
            for (col, figures) in cell_figures(q, langs).into_iter().enumerate() {
                d.add_cell(i + 1, col, &figures);
            }
        }
        d
    }

    /// The pictures of one cell (zero-based row and column), side by side in their order. Both corners of an anchor lie in
    /// the same cell, so Excel moves, sorts and deletes the picture with its row.
    fn add_cell(&mut self, row: usize, col: usize, figures: &[&'a Figure]) {
        let sizes: Vec<(i64, i64)> = figures.iter().map(|f| stamp_size(f)).collect();
        let slot = |w: i64| w.max(PIC_SLOT) + PIC_GAP;
        let all: i64 = sizes.iter().map(|(w, _)| slot(*w)).sum();
        let mut x = COL_CHARS[col / 3] * 7 - PIC_RIGHT + PIC_GAP - all;
        for (f, (w, h)) in figures.iter().zip(sizes) {
            self.count += 1;
            let corner = |tag: &str, x: i64, y: i64| {
                format!(
                    "<xdr:{tag}><xdr:col>{col}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{row}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:{tag}>",
                    x * EMU_PER_PX,
                    y * EMU_PER_PX
                )
            };
            let descr = if f.alt.is_empty() {
                String::new()
            } else {
                format!(r#" descr="{}""#, xml_text(&f.alt))
            };
            self.anchors.push_str(&format!(
                r#"<xdr:twoCellAnchor editAs="twoCell">{}{}<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{}" name="Figure {}"{descr}/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="{}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>"#,
                corner("from", x, PIC_TOP),
                corner("to", x + w, PIC_TOP + h),
                self.count + 1,
                self.count,
                Media::rid(&f.hash)
            ));
            self.media.add(f);
            x += slot(w);
        }
    }

    fn xml(&self) -> String {
        format!(
            r#"{XML_DECL}<xdr:wsDr xmlns:xdr="{NS_DRAWING}" xmlns:a="{NS_A}" xmlns:r="{NS_REL}">{}</xdr:wsDr>"#,
            self.anchors
        )
    }
}

// ------------------------------------------------------------------ Worksheets and package

fn sheet_xml(
    questions: &[Question],
    langs: Langs,
    first: bool,
    has_drawing: bool,
    cut: &mut bool,
) -> String {
    let mut s = String::new();
    s.push_str(XML_DECL);
    s.push_str(&format!(r#"<worksheet xmlns="{NS_MAIN}">"#));
    s.push_str(&format!(
        r#"<sheetViews><sheetView{} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>"#,
        if first { r#" tabSelected="1""# } else { "" }
    ));
    s.push_str(&format!(
        r#"<cols><col min="1" max="3" width="{}" customWidth="1"/><col min="4" max="6" width="{}" customWidth="1"/></cols>"#,
        COL_CHARS[0], COL_CHARS[1]
    ));
    s.push_str("<sheetData>");
    let header: [String; 6] = HEADER.map(str::to_string);
    s.push_str(&row_xml(1, &header, cut));
    for (i, q) in questions.iter().enumerate() {
        s.push_str(&row_xml(i + 2, &question_cells_for(q, langs), cut));
    }
    s.push_str("</sheetData>");
    if has_drawing {
        s.push_str(&format!(r#"<drawing xmlns:r="{NS_REL}" r:id="rId1"/>"#));
    }
    s.push_str("</worksheet>");
    s
}

const STYLES_XML: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
    r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
    r#"<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>"#,
    r#"<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>"#,
    r#"<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"#,
    r#"<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>"#,
    r#"<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>"#,
    r#"<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>"#,
    r#"<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>"#,
    r#"</styleSheet>"#
);

/// `drawings`: per worksheet; `media`: the pictures of all of them.
fn content_types(drawings: &[Drawing], media: &Media) -> String {
    let mut s = String::new();
    s.push_str(XML_DECL);
    s.push_str(r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">"#);
    s.push_str(r#"<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>"#);
    s.push_str(r#"<Default Extension="xml" ContentType="application/xml"/>"#);
    s.push_str(&media.content_types());
    s.push_str(r#"<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>"#);
    for (n, d) in (1..).zip(drawings) {
        s.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        ));
        if d.count > 0 {
            s.push_str(&format!(
                r#"<Override PartName="/xl/drawings/drawing{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>"#
            ));
        }
    }
    s.push_str(r#"<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#);
    s.push_str(r#"<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>"#);
    s.push_str(r#"<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>"#);
    s.push_str("</Types>");
    s
}

fn root_rels() -> String {
    format!(
        r#"{XML_DECL}<Relationships xmlns="{NS_PKG_REL}"><Relationship Id="rId1" Type="{NS_REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="{NS_REL}/extended-properties" Target="docProps/app.xml"/></Relationships>"#
    )
}

fn core_xml(title: &str) -> String {
    format!(
        r#"{XML_DECL}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:creator>Xexam</dc:creator></cp:coreProperties>"#,
        xml_text(title)
    )
}

const APP_XML: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
    r#"<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Xexam</Application></Properties>"#
);

/// "Do not compress images in file" for this workbook: without it Excel shrinks a picture that someone puts in by hand and
/// makes small to that small size when it saves.
const KEEP_PICTURES: &str = concat!(
    r#"<extLst><ext uri="{79F54976-1DA5-4618-B147-4CDE4B953A38}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">"#,
    r#"<x14:workbookPr defaultImageDpi="32767"/></ext></extLst>"#
);

fn workbook_xml(names: &[String], has_pictures: bool) -> String {
    let mut s = format!(
        r#"{XML_DECL}<workbook xmlns="{NS_MAIN}" xmlns:r="{NS_REL}"><bookViews><workbookView/></bookViews><sheets>"#
    );
    for (i, name) in names.iter().enumerate() {
        let n = i + 1;
        s.push_str(&format!(
            r#"<sheet name="{}" sheetId="{n}" r:id="rId{n}"/>"#,
            xml_text(name)
        ));
    }
    s.push_str("</sheets>");
    if has_pictures {
        s.push_str(KEEP_PICTURES);
    }
    s.push_str("</workbook>");
    s
}

fn workbook_rels(sheet_count: usize) -> String {
    let mut s = format!(r#"{XML_DECL}<Relationships xmlns="{NS_PKG_REL}">"#);
    for n in 1..=sheet_count {
        s.push_str(&format!(
            r#"<Relationship Id="rId{n}" Type="{NS_REL}/worksheet" Target="worksheets/sheet{n}.xml"/>"#
        ));
    }
    s.push_str(&format!(
        r#"<Relationship Id="rId{}" Type="{NS_REL}/styles" Target="styles.xml"/></Relationships>"#,
        sheet_count + 1
    ));
    s
}

/// The whole workbook with all three languages.
pub fn write_xlsx(bank: &ExportBank) -> Result<Vec<u8>, ExportError> {
    write_xlsx_langs(bank, Langs::ALL)
}

/// The whole workbook; the header row is always complete, the cells of unticked languages are empty (their pictures: see
/// [`cell_figures`]). The parts for pictures are written only for a worksheet that has some.
pub fn write_xlsx_langs(bank: &ExportBank, langs: Langs) -> Result<Vec<u8>, ExportError> {
    let mut cut = false;
    // A bank without sheets still gets one worksheet (the header row only)
    let (names, sheets): (Vec<String>, Vec<&[Question]>) = if bank.sheets.is_empty() {
        (vec!["Sheet1".to_string()], vec![&[][..]])
    } else {
        (
            sheet_names(
                &bank
                    .sheets
                    .iter()
                    .map(|s| s.name.clone())
                    .collect::<Vec<_>>(),
            ),
            bank.sheets.iter().map(|s| s.questions.as_slice()).collect(),
        )
    };
    let drawings: Vec<Drawing> = sheets.iter().map(|qs| Drawing::of(qs, langs)).collect();
    let mut media = Media::default();
    for d in &drawings {
        media.0.extend(&d.media.0);
    }
    let mut zip = ZipWriter::new(Cursor::new(media.buffer()));
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut put = |name: &str, body: &str| -> Result<(), ExportError> {
        zip.start_file(name, opts)?;
        zip.write_all(body.as_bytes())?;
        Ok(())
    };
    put("[Content_Types].xml", &content_types(&drawings, &media))?;
    put("_rels/.rels", &root_rels())?;
    put("docProps/core.xml", &core_xml(&bank.name))?;
    put("docProps/app.xml", APP_XML)?;
    put("xl/workbook.xml", &workbook_xml(&names, !media.is_empty()))?;
    put("xl/_rels/workbook.xml.rels", &workbook_rels(names.len()))?;
    put("xl/styles.xml", STYLES_XML)?;
    for (i, (questions, d)) in sheets.iter().zip(&drawings).enumerate() {
        let n = i + 1;
        put(
            &format!("xl/worksheets/sheet{n}.xml"),
            &sheet_xml(questions, langs, i == 0, d.count > 0, &mut cut),
        )?;
        if d.count > 0 {
            put(
                &format!("xl/worksheets/_rels/sheet{n}.xml.rels"),
                &format!(
                    r#"{XML_DECL}<Relationships xmlns="{NS_PKG_REL}"><Relationship Id="rId1" Type="{NS_REL}/drawing" Target="../drawings/drawing{n}.xml"/></Relationships>"#
                ),
            )?;
            put(&format!("xl/drawings/drawing{n}.xml"), &d.xml())?;
            put(
                &format!("xl/drawings/_rels/drawing{n}.xml.rels"),
                &format!(
                    r#"{XML_DECL}<Relationships xmlns="{NS_PKG_REL}">{}</Relationships>"#,
                    d.media.relationships("../media")
                ),
            )?;
        }
    }
    media.write(&mut zip, "xl/media")?;
    if cut {
        tracing::warn!(
            "bank {:?}: a cell is longer than {MAX_CELL_UNITS} characters and was cut in the Excel download",
            bank.name
        );
    }
    Ok(zip.finish()?.into_inner())
}
