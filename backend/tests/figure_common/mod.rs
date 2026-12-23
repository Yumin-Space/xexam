//! Shared helpers of the v3.7 picture tests: six-column workbooks with pictures, built part by part (never a file saved by a
//! real Excel). Made-up questions; the "pictures" are a header and filler bytes, because the app never decodes one.
#![allow(dead_code)]
use std::fmt::Write as _;
use std::io::{Cursor, Write};

pub const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RNS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

// ---------------------------------------------------------------- pictures

/// A PNG as far as the app looks at it; `tag` makes two pictures of one size differ.
pub fn png(w: u32, h: u32, tag: &str) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    b.extend(w.to_be_bytes());
    b.extend(h.to_be_bytes());
    b.extend([8, 2, 0, 0, 0, 1, 2, 3, 4]);
    b.extend(tag.as_bytes());
    b
}

/// [`png`] filled up to `len` bytes.
pub fn png_of(len: usize, tag: &str) -> Vec<u8> {
    let mut b = png(1080, 1350, tag);
    b.resize(len, 0);
    b
}

pub fn gif(w: u16, h: u16) -> Vec<u8> {
    let mut b = b"GIF89a".to_vec();
    b.extend(w.to_le_bytes());
    b.extend(h.to_le_bytes());
    b.extend([0; 40]);
    b
}

pub fn jpeg(w: u16, h: u16) -> Vec<u8> {
    let mut b = vec![0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8];
    b.extend(h.to_be_bytes());
    b.extend(w.to_be_bytes());
    b.extend([0; 40]);
    b
}

// ---------------------------------------------------------------- anchors

pub fn px(n: f64) -> i64 {
    (n * 9525.0).round() as i64
}
pub fn pt(n: f64) -> i64 {
    (n * 12700.0).round() as i64
}

/// A cell and an offset inside it: `at("E3")` or `at("E3").off(10.0, 5.0)` (px to the right, pt down).
#[derive(Clone, Copy)]
pub struct At {
    col: u32,
    row: u32,
    x: i64,
    y: i64,
}

pub fn at(cell: &str) -> At {
    let split = cell.find(|c: char| c.is_ascii_digit()).expect("digits");
    let (letters, digits) = cell.split_at(split);
    let col = letters
        .bytes()
        .fold(0, |n, b| n * 26 + u32::from(b - b'A') + 1);
    At {
        col: col - 1,
        row: digits.parse::<u32>().expect("row") - 1,
        x: 0,
        y: 0,
    }
}

impl At {
    pub fn off(mut self, right_px: f64, down_pt: f64) -> At {
        self.x = px(right_px);
        self.y = pt(down_pt);
        self
    }
    fn xml(self, tag: &str) -> String {
        format!(
            "<xdr:{tag}><xdr:col>{}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:{tag}>",
            self.col, self.x, self.row, self.y
        )
    }
}

/// The inside of an anchor: an ordinary picture of the relationship `rid`.
pub fn pic(rid: &str) -> String {
    pic_with(rid, "", "", "")
}

/// [`pic`] with extra attributes of `cNvPr`, the `srcRect` element and attributes of `a:xfrm`.
pub fn pic_with(rid: &str, props: &str, src_rect: &str, xfrm: &str) -> String {
    pic_blip(
        &format!(r#"<a:blip r:embed="{rid}"/>"#),
        props,
        src_rect,
        xfrm,
    )
}

pub fn pic_blip(blip: &str, props: &str, src_rect: &str, xfrm: &str) -> String {
    format!(
        r#"<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Picture 1" {props}/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill>{blip}{src_rect}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm {xfrm}/><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic><xdr:clientData/>"#
    )
}

pub fn two(from: At, to: At, inner: &str) -> String {
    format!(
        "<xdr:twoCellAnchor>{}{}{inner}</xdr:twoCellAnchor>",
        from.xml("from"),
        to.xml("to")
    )
}

/// `w` x `h` in px, as the picture is shown in Excel.
pub fn one(from: At, w: f64, h: f64, inner: &str) -> String {
    format!(
        r#"<xdr:oneCellAnchor>{}<xdr:ext cx="{}" cy="{}"/>{inner}</xdr:oneCellAnchor>"#,
        from.xml("from"),
        px(w),
        px(h)
    )
}

/// A small picture inside `cell` (it never reaches past it).
pub fn small_in(cell: &str, rid: &str) -> String {
    two(at(cell).off(2.0, 2.0), at(cell).off(40.0, 10.0), &pic(rid))
}

// ---------------------------------------------------------------- the workbook

/// The six cells of a made-up single-choice question.
pub fn question(tag: &str) -> [String; 6] {
    [
        format!("Which spoon is used for tasting soup ({tag})?\nA. The ladle\nB. The teaspoon"),
        format!("尝汤的味道用哪把勺子（{tag}）？\nA. 汤勺\nB. 茶匙"),
        format!("スープの味見に使うのはどのスプーンですか（{tag}）。\nA. お玉\nB. ティースプーン"),
        "【Answer】B\n【Explanation】A small spoon is enough.".to_string(),
        "【答案】B\n【解析】用小勺就够了。".to_string(),
        "【正解】B\n【解説】小さなスプーンで十分です。".to_string(),
    ]
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn cell(name: &str, text: &str) -> String {
    format!(
        r#"<c r="{name}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
        esc(text)
    )
}

/// One row of a sheet: its number, extra attributes and the XML of its cells.
pub struct Row {
    pub number: u32,
    pub attrs: String,
    pub cells: String,
}

pub fn question_row(number: u32, tag: &str) -> Row {
    let cells = question(tag)
        .iter()
        .zip('A'..)
        .map(|(t, c)| cell(&format!("{c}{number}"), t))
        .collect();
    Row {
        number,
        attrs: r#"ht="120" customHeight="1""#.to_string(),
        cells,
    }
}

pub struct Sheet {
    pub name: String,
    pub hidden: bool,
    /// `<sheetFormatPr>` and `<cols>`
    pub head: String,
    pub rows: Vec<Row>,
    /// `<mergeCells>`
    pub tail: String,
    pub anchors: Vec<String>,
    /// (id, target, external) of the drawing
    pub rels: Vec<(String, String, bool)>,
    /// The target of the sheet's drawing relationship; "" = the sheet's own part
    pub drawing: String,
}

/// Every column 100 characters wide = 700 px.
pub const COLS: &str = r#"<cols><col min="1" max="8" width="100" customWidth="1"/></cols>"#;

/// A sheet with questions in the rows 2.. (row 1 is a heading) and no pictures yet.
pub fn sheet(name: &str, questions: usize) -> Sheet {
    let mut rows = vec![Row {
        number: 1,
        attrs: String::new(),
        cells: cell("A1", "Question") + &cell("D1", "Answer"),
    }];
    rows.extend((0..questions).map(|i| {
        let n = u32::try_from(i).expect("row") + 2;
        question_row(n, &format!("{name} {n}"))
    }));
    Sheet {
        name: name.to_string(),
        hidden: false,
        head: COLS.to_string(),
        rows,
        tail: String::new(),
        anchors: Vec::new(),
        rels: Vec::new(),
        drawing: String::new(),
    }
}

impl Sheet {
    /// Adds an anchor.
    pub fn with(mut self, anchor: String) -> Sheet {
        self.anchors.push(anchor);
        self
    }
    /// Adds the relationship `id` -> `../media/<file>`.
    pub fn media(self, id: &str, file: &str) -> Sheet {
        self.rel(id, &format!("../media/{file}"), false)
    }
    pub fn rel(mut self, id: &str, target: &str, external: bool) -> Sheet {
        self.rels
            .push((id.to_string(), target.to_string(), external));
        self
    }
}

/// The .xlsx of `sheets`; `parts` are the media files (a bare name goes under `xl/media/`) and any other part.
pub fn xlsx(sheets: &[Sheet], parts: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out: Vec<(String, Vec<u8>)> = Vec::new();
    let rels_of = |items: &str| format!(r#"<Relationships xmlns="{PKG}">{items}</Relationships>"#);
    let (mut list, mut book_rels) = (String::new(), String::new());
    for (i, s) in sheets.iter().enumerate() {
        let n = i + 1;
        let state = if s.hidden { r#" state="hidden""# } else { "" };
        let _ = write!(
            list,
            r#"<sheet name="{}" sheetId="{n}"{state} r:id="rId{n}"/>"#,
            esc(&s.name)
        );
        let _ = write!(
            book_rels,
            r#"<Relationship Id="rId{n}" Target="worksheets/sheet{n}.xml"/>"#
        );
        let rows: String = s
            .rows
            .iter()
            .map(|r| format!(r#"<row r="{}" {}>{}</row>"#, r.number, r.attrs, r.cells))
            .collect();
        let has_drawing = !s.anchors.is_empty() || !s.drawing.is_empty();
        let drawing = if has_drawing {
            r#"<drawing r:id="rIdD"/>"#
        } else {
            ""
        };
        out.push((
            format!("xl/worksheets/sheet{n}.xml"),
            format!(
                r#"<worksheet xmlns="{NS}" xmlns:r="{RNS}">{}<sheetData>{rows}</sheetData>{}{drawing}</worksheet>"#,
                s.head, s.tail
            )
            .into_bytes(),
        ));
        if !has_drawing {
            continue;
        }
        let target = if s.drawing.is_empty() {
            format!("../drawings/drawing{n}.xml")
        } else {
            s.drawing.clone()
        };
        out.push((
            format!("xl/worksheets/_rels/sheet{n}.xml.rels"),
            rels_of(&format!(r#"<Relationship Id="rIdD" Target="{target}"/>"#)).into_bytes(),
        ));
        out.push((
            format!("xl/drawings/drawing{n}.xml"),
            format!(
                r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{RNS}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">{}</xdr:wsDr>"#,
                s.anchors.concat()
            )
            .into_bytes(),
        ));
        let items: String = s
            .rels
            .iter()
            .map(|(id, target, external)| {
                let mode = if *external {
                    r#" TargetMode="External""#
                } else {
                    ""
                };
                format!(r#"<Relationship Id="{id}" Target="{target}"{mode}/>"#)
            })
            .collect();
        out.push((
            format!("xl/drawings/_rels/drawing{n}.xml.rels"),
            rels_of(&items).into_bytes(),
        ));
    }
    out.push((
        "xl/workbook.xml".into(),
        format!(r#"<workbook xmlns="{NS}" xmlns:r="{RNS}"><sheets>{list}</sheets></workbook>"#)
            .into_bytes(),
    ));
    out.push((
        "xl/_rels/workbook.xml.rels".into(),
        rels_of(&book_rels).into_bytes(),
    ));
    for (name, bytes) in parts {
        let name = if name.contains('/') {
            (*name).to_string()
        } else {
            format!("xl/media/{name}")
        };
        // A given part replaces the built one
        out.retain(|(n, _)| *n != name);
        out.push((name, bytes.clone()));
    }
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    for (name, bytes) in out {
        w.start_file(name, opts).expect("start");
        w.write_all(&bytes).expect("write");
    }
    w.finish().expect("finish").into_inner()
}
