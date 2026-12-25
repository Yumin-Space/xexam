//! XLSX (IX-3): sheet names in workbook order, shared strings (phonetic runs skipped, raised and lowered text marked), one
//! block per row with the cells joined by " | " (an empty cell between filled ones keeps its place, found by the cell's
//! reference), one section per sheet (hidden sheets included). A sheet part is read once even when several sheets point
//! at it. The `_xHHHH_` escapes of the .xlsx string type are decoded (v3.5).
use super::script::{Script, Vert};
use super::xmlx::{walk, Ev, XmlBudget};
use super::zipx::{main_or, read_rels, ZipPkg};
use super::{join_cells, Collector, Doc, ExtractError, FileKind, Limits};

/// Cell text with the `_xHHHH_` escapes of the .xlsx string type decoded, by the same rule as the backend's Excel import
/// (`backend/src/parser/workbook.rs`): Excel writes a carriage return in a cell as `_x000D_`, and a literal `_x000D_` as
/// `_x005F_x000D_`.
#[derive(Default)]
struct CellText {
    text: String,
    /// The last thing written was a decoded CR (as LF): an LF right after it, also in the next run, is the same line break
    after_cr: bool,
    script: Script,
}

impl CellText {
    /// Appends one rich-text run: a raised or lowered one is marked.
    fn run(&mut self, vert: Option<Vert>, text: &str) {
        if text.is_empty() {
            return;
        }
        match vert {
            None => {
                self.script.close(&mut self.text, text.chars().next());
                self.push(text);
            }
            Some(_) => {
                let mut t = CellText::default();
                t.push(text);
                self.script.push(&mut self.text, vert, &t.text);
            }
        }
    }

    fn finish(&mut self) -> String {
        self.script.close(&mut self.text, None);
        std::mem::take(&mut self.text)
    }

    /// Appends the whole text of one `<t>` / `<v>`, decoding it in a single pass (a decoded `_` starts no other escape).
    /// CR LF and a lone CR become LF; a character XML does not allow is dropped; a surrogate value stays as it is.
    fn push(&mut self, text: &str) {
        let mut rest = text;
        while let Some((before, after)) = rest.split_once("_x") {
            self.plain(before);
            let Some((code, tail)) = escape_code(after) else {
                self.plain("_x");
                rest = after;
                continue;
            };
            match char::from_u32(code) {
                Some('\r') => {
                    self.text.push('\n');
                    self.after_cr = true;
                }
                Some(c) if is_xml_char(c) => self.plain(c.encode_utf8(&mut [0; 4])),
                Some(_) => {}
                None => {
                    self.plain("_x");
                    self.plain(after.strip_suffix(tail).unwrap_or(""));
                }
            }
            rest = tail;
        }
        self.plain(rest);
    }

    fn plain(&mut self, s: &str) {
        if s.is_empty() {
            return;
        }
        let s = if self.after_cr {
            s.strip_prefix('\n').unwrap_or(s)
        } else {
            s
        };
        self.after_cr = false;
        self.text.push_str(s);
    }
}

/// What follows `_x` when it is an escape: exactly four hex digits and `_`. The value, and the text after it.
fn escape_code(after: &str) -> Option<(u32, &str)> {
    let digits = after
        .get(..4)
        .filter(|d| d.bytes().all(|b| b.is_ascii_hexdigit()))?;
    let tail = after.get(4..)?.strip_prefix('_')?;
    Some((u32::from_str_radix(digits, 16).ok()?, tail))
}

/// XML 1.0 `Char`.
fn is_xml_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | '\u{20}'..='\u{d7ff}' | '\u{e000}'..='\u{fffd}' | '\u{10000}'..='\u{10ffff}')
}

fn shared_strings(
    pkg: &mut ZipPkg<'_>,
    part: &str,
    limits: &Limits,
    budget: &mut XmlBudget,
) -> Result<Vec<String>, ExtractError> {
    let Some(bytes) = pkg.read(part)? else {
        return Ok(Vec::new());
    };
    let mut out: Vec<String> = Vec::new();
    let mut cur = CellText::default();
    // One <t>: its text can arrive in several events (character references), and an escape must be read whole
    let mut run = String::new();
    let mut vert = None;
    let mut in_si = false;
    let mut in_t = false;
    let mut rph = 0usize;
    walk(&bytes, limits, budget, |e| {
        match e {
            Ev::Start(t) => match t.name.as_str() {
                "si" => {
                    in_si = true;
                    cur = CellText::default();
                    run.clear();
                    if out.len() >= limits.xlsx_shared {
                        return Err(ExtractError::TooComplex);
                    }
                }
                "r" => vert = None,
                "vertAlign" => vert = Vert::parse(t.attr("val")),
                "rPh" => rph += 1,
                "t" if in_si && rph == 0 => in_t = true,
                _ => {}
            },
            Ev::End(n) => match n {
                "si" => {
                    in_si = false;
                    out.push(cur.finish());
                }
                "rPh" => rph = rph.saturating_sub(1),
                "t" => {
                    in_t = false;
                    cur.run(vert, &std::mem::take(&mut run));
                }
                "r" => vert = None,
                _ => {}
            },
            Ev::Text(s) => {
                if in_t {
                    run.push_str(s);
                }
            }
        }
        Ok(())
    })?;
    Ok(out)
}

struct Cell {
    kind: String,
    v: String,
    inline: CellText,
    /// The text of the inline `<t>` being read, and its position
    run: String,
    vert: Option<Vert>,
}

/// The 0-based column of a cell reference (`H2` is 7).
fn column(reference: &str) -> Option<usize> {
    let letters = reference
        .bytes()
        .take_while(u8::is_ascii_alphabetic)
        .take(4);
    let n = letters.fold(0usize, |n, b| {
        n * 26 + usize::from(b.to_ascii_uppercase() - b'A') + 1
    });
    // the last column of the format is XFD
    n.checked_sub(1).filter(|c| *c < 16_384)
}

/// Empty cells written into a row in front of one far to the right (`join_cells` writes such a run as one).
const PAD_MAX: usize = 32;

fn cell_text(c: &mut Cell, shared: &[String]) -> Option<String> {
    let text = match c.kind.as_str() {
        "s" => {
            c.v.trim()
                .parse::<usize>()
                .ok()
                .and_then(|i| shared.get(i))
                .cloned()
                .unwrap_or_default()
        }
        "inlineStr" => c.inline.finish(),
        "b" => if c.v.trim() == "1" { "TRUE" } else { "FALSE" }.to_string(),
        "e" => return None,
        _ => {
            let mut out = CellText::default();
            out.push(&c.v);
            out.text
        }
    };
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

fn read_sheet(
    bytes: &[u8],
    shared: &[String],
    limits: &Limits,
    budget: &mut XmlBudget,
    cells_seen: &mut usize,
    col: &mut Collector,
) -> Result<(), ExtractError> {
    let mut row: Vec<String> = Vec::new();
    // the column after the last cell read (cells without a reference follow each other)
    let mut next_col = 0usize;
    let mut cell: Option<Cell> = None;
    let mut in_v = false;
    let mut in_is = false;
    let mut in_is_t = false;
    let mut rows = 0usize;
    walk(bytes, limits, budget, |e| {
        match e {
            Ev::Start(t) => match t.name.as_str() {
                "row" => {
                    row.clear();
                    next_col = 0;
                }
                "c" => {
                    let at = t.attr("r").and_then(column).unwrap_or(next_col);
                    let gap = at.saturating_sub(next_col).min(PAD_MAX);
                    row.resize(row.len() + gap, String::new());
                    next_col = at + 1;
                    cell = Some(Cell {
                        kind: t.attr("t").unwrap_or("n").to_string(),
                        v: String::new(),
                        inline: CellText::default(),
                        run: String::new(),
                        vert: None,
                    })
                }
                "v" if cell.is_some() => in_v = true,
                "is" if cell.is_some() => in_is = true,
                "r" if in_is => {
                    if let Some(c) = cell.as_mut() {
                        c.vert = None;
                    }
                }
                "vertAlign" if in_is => {
                    if let Some(c) = cell.as_mut() {
                        c.vert = Vert::parse(t.attr("val"));
                    }
                }
                "t" if in_is => in_is_t = true,
                _ => {}
            },
            Ev::End(n) => match n {
                "v" => in_v = false,
                "is" => in_is = false,
                "t" => {
                    in_is_t = false;
                    if let Some(c) = cell.as_mut() {
                        c.inline.run(c.vert, &std::mem::take(&mut c.run));
                    }
                }
                "c" => {
                    if let Some(mut c) = cell.take() {
                        let text = cell_text(&mut c, shared);
                        if text.is_some() {
                            *cells_seen += 1;
                            if *cells_seen > limits.xlsx_cells {
                                return Err(ExtractError::TooComplex);
                            }
                        }
                        row.push(text.unwrap_or_default());
                    }
                }
                "row" => {
                    rows += 1;
                    if rows.is_multiple_of(1000) {
                        limits.check_deadline()?;
                    }
                    if let Some(line) = join_cells(&row) {
                        col.add(&line)?;
                    }
                    row.clear();
                }
                _ => {}
            },
            Ev::Text(s) => {
                if let Some(c) = cell.as_mut() {
                    if in_v {
                        c.v.push_str(s);
                    } else if in_is_t {
                        c.run.push_str(s);
                    }
                }
            }
        }
        Ok(())
    })
}

pub fn extract(bytes: &[u8], limits: &Limits) -> Result<Doc, ExtractError> {
    let mut pkg = ZipPkg::open(bytes, limits)?;
    let mut budget = XmlBudget::default();
    let main = main_or(&mut pkg, "xl/workbook.xml", limits, &mut budget)?;
    let wb = pkg.read(&main)?.ok_or(ExtractError::Corrupt)?;
    // (name, r:id) in workbook order
    let mut sheets: Vec<(String, String)> = Vec::new();
    walk(&wb, limits, &mut budget, |e| {
        if let Ev::Start(t) = e {
            if t.name == "sheet" {
                if sheets.len() >= limits.xlsx_sheets {
                    return Err(ExtractError::TooComplex);
                }
                sheets.push((
                    t.attr("name").unwrap_or("").to_string(),
                    t.attr("id").unwrap_or("").to_string(),
                ));
            }
        }
        Ok(())
    })?;
    let rels = read_rels(&mut pkg, &main, limits, &mut budget)?;
    let shared_part = rels
        .iter()
        .find(|r| r.kind.ends_with("/sharedStrings"))
        .and_then(|r| r.target.clone())
        .unwrap_or_else(|| "xl/sharedStrings.xml".to_string());
    let shared = shared_strings(&mut pkg, &shared_part, limits, &mut budget)?;
    let mut col = Collector::new(limits.max_chars);
    let mut cells_seen = 0usize;
    let mut pages = 0usize;
    for (name, rid) in &sheets {
        let Some(target) = rels
            .iter()
            .find(|r| &r.id == rid)
            .and_then(|r| r.target.clone())
        else {
            continue;
        };
        let Some(part) = pkg.read_once(&target)? else {
            continue;
        };
        pages += 1;
        col.begin(name);
        read_sheet(
            &part,
            &shared,
            limits,
            &mut budget,
            &mut cells_seen,
            &mut col,
        )?;
    }
    Ok(col.finish(FileKind::Xlsx, pages, None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extract::testgen::{xlsx, SheetSpec, XlsxSpec};

    fn lim() -> Limits {
        Limits {
            min_meaningful: 0,
            ..Limits::default()
        }
    }

    #[test]
    fn two_sheets_in_workbook_order_with_every_cell_kind() {
        let doc = extract(&xlsx(&XlsxSpec::simple()), &lim()).unwrap();
        assert_eq!(doc.pages, 3);
        assert_eq!(doc.sections[0].label, "Ovens");
        assert_eq!(
            doc.sections[0].blocks,
            vec![
                "Which tool keeps a pot at a steady simmer? | Thermostat | 42 | TRUE | inline note"
            ]
        );
        assert_eq!(doc.sections[1].label, "Knives");
        assert_eq!(doc.sections[1].blocks, vec!["Second sheet row | FALSE"]);
        // the hidden sheet is read too, and an error cell is skipped
        assert_eq!(doc.sections[2].label, "Hidden");
        assert_eq!(doc.sections[2].blocks, vec!["secret row"]);
    }

    #[test]
    fn phonetic_runs_are_skipped_in_shared_strings() {
        let mut spec = XlsxSpec::simple();
        spec.shared = vec![
            "<si><r><t>漢字</t></r><rPh sb=\"0\" eb=\"2\"><t>かんじ</t></rPh></si>".to_string(),
            "<si><t>plain</t></si>".to_string(),
        ];
        spec.sheets = vec![SheetSpec::new(
            "S",
            "<row><c t=\"s\"><v>0</v></c><c t=\"s\"><v>1</v></c></row>",
            false,
        )];
        let doc = extract(&xlsx(&spec), &lim()).unwrap();
        assert_eq!(doc.sections[0].blocks, vec!["漢字 | plain"]);
    }

    #[test]
    fn empty_cells_keep_their_column() {
        let read = |rows: &str| {
            let mut spec = XlsxSpec::simple();
            spec.sheets = vec![SheetSpec::new("S", rows, false)];
            extract(&xlsx(&spec), &lim()).unwrap().sections[0]
                .blocks
                .clone()
        };
        // columns Question, A to F, Answer, Note: only A to D are used
        let row = "<row r=\"2\"><c r=\"A2\" t=\"str\"><v>How many minutes?</v></c><c r=\"B2\"><v>2</v></c><c r=\"C2\"><v>6</v></c>\
                   <c r=\"D2\"><v>12</v></c><c r=\"E2\"><v>20</v></c><c r=\"F2\"/><c r=\"H2\"><v>3</v></c><c r=\"I2\"/></row>";
        assert_eq!(
            read(row),
            vec!["How many minutes? | 2 | 6 | 12 | 20 |  |  | 3"]
        );
        // the first column belongs to a merged cell above; an error cell keeps its place
        assert_eq!(
            read("<row><c r=\"B3\"><v>7</v></c><c r=\"C3\" t=\"e\"><v>#N/A</v></c><c r=\"D3\"><v>8</v></c></row>"),
            vec![" | 7 |  | 8"]
        );
        // a cell far to the right
        assert_eq!(
            read("<row><c r=\"A1\"><v>1</v></c><c r=\"XFD1\"><v>2</v></c></row>"),
            vec!["1 |  | 2"]
        );
        // no references: the cells follow each other
        assert_eq!(
            read("<row><c><v>1</v></c><c/><c><v>2</v></c></row><row><c/></row>"),
            vec!["1 |  | 2"]
        );
        assert_eq!(
            (column("A1"), column("H2"), column("AA7")),
            (Some(0), Some(7), Some(26))
        );
        assert_eq!((column("12"), column("ZZZZ1")), (None, None));
    }

    #[test]
    fn raised_and_lowered_text_is_marked() {
        let mut spec = XlsxSpec::simple();
        spec.shared = vec![
            "<si><r><t>How many fit in 2</t></r><r><rPr><vertAlign val=\"superscript\"/></rPr><t>10</t></r><r><t xml:space=\"preserve\"> boxes?</t></r></si>".to_string(),
        ];
        spec.sheets = vec![SheetSpec::new(
            "S",
            "<row><c t=\"s\"><v>0</v></c><c t=\"inlineStr\"><is><r><t>H</t></r><r><rPr><vertAlign val=\"subscript\"/></rPr><t>2</t></r><r><t>O</t></r></is></c>\
             <c t=\"inlineStr\"><is><r><t>10</t></r><r><rPr><vertAlign val=\"superscript\"/></rPr><t>3</t></r></is></c></row>",
            false,
        )];
        let doc = extract(&xlsx(&spec), &lim()).unwrap();
        assert_eq!(
            doc.sections[0].blocks,
            vec!["How many fit in 2^10 boxes? | H_2O | 10^3"]
        );
    }

    #[test]
    fn a_workbook_with_another_name_is_read() {
        let z = crate::extract::testgen::repack(
            &xlsx(&XlsxSpec::simple()),
            &[
                ("xl/workbook.xml", "xl/workbook2.xml"),
                ("xl/_rels/workbook.xml.rels", "xl/_rels/workbook2.xml.rels"),
            ],
            &[(
                "_rels/.rels",
                crate::extract::testgen::root_rels("xl/workbook2.xml").as_bytes(),
            )],
        );
        assert_eq!(extract(&z, &lim()).unwrap().pages, 3);
    }

    /// v3.5: the text the model sees has no `_x000D_`, however the cell is stored; the rule is the one of the backend's import.
    #[test]
    fn excel_escapes_are_decoded_in_every_kind_of_text_cell() {
        for (stored, shown) in [
            // CR LF as Excel stores it, both escaped, and a lone CR: one line break
            ("one_x000D_\ntwo", "one\ntwo"),
            ("one_x000D__x000A_two", "one\ntwo"),
            ("one_x000d_two", "one\ntwo"),
            // cut by a character reference in the middle of the escape
            ("one_x&#48;00D_two", "one\ntwo"),
            // an escaped underscore is not read again
            ("a _x005F_x000D_ b", "a _x000D_ b"),
            ("a _x0041_ b", "a A b"),
            // not an escape, and a surrogate value: unchanged; a character XML does not allow is dropped
            ("my_xylophone _x00D_ _x000G_", "my_xylophone _x00D_ _x000G_"),
            ("a _xD83D_ b", "a _xD83D_ b"),
            ("a _x0001_b", "a b"),
        ] {
            let mut spec = XlsxSpec::simple();
            spec.shared = vec![
                format!("<si><t>{stored}</t></si>"),
                format!("<si><r><t>{stored}</t></r><r><t> end</t></r></si>"),
            ];
            let rows = [
                "<c t=\"s\"><v>0</v></c>".to_string(),
                "<c t=\"s\"><v>1</v></c>".to_string(),
                format!("<c t=\"inlineStr\"><is><t>{stored}</t></is></c>"),
                format!("<c t=\"str\"><v>{stored}</v></c>"),
            ]
            .map(|c| format!("<row>{c}</row>"))
            .concat();
            spec.sheets = vec![SheetSpec::new("S", &rows, false)];
            let doc = extract(&xlsx(&spec), &lim()).unwrap();
            let end = format!("{shown} end");
            assert_eq!(
                doc.sections[0].blocks,
                vec![shown, end.as_str(), shown, shown],
                "{stored:?}"
            );
        }
        // a line break cut between two rich-text runs is still one
        let mut spec = XlsxSpec::simple();
        spec.shared = vec!["<si><r><t>one_x000D_</t></r><r><t>\ntwo</t></r></si>".to_string()];
        spec.sheets = vec![SheetSpec::new(
            "S",
            "<row><c t=\"s\"><v>0</v></c></row>",
            false,
        )];
        let doc = extract(&xlsx(&spec), &lim()).unwrap();
        assert_eq!(doc.sections[0].blocks, vec!["one\ntwo"]);
    }

    #[test]
    fn sheet_cell_and_shared_string_caps() {
        let l = Limits::small();
        let mut spec = XlsxSpec::simple();
        spec.sheets = (0..5)
            .map(|i| {
                SheetSpec::new(
                    &format!("S{i}"),
                    "<row><c t=\"n\"><v>1</v></c></row>",
                    false,
                )
            })
            .collect();
        assert_eq!(extract(&xlsx(&spec), &l), Err(ExtractError::TooComplex));
        let mut spec = XlsxSpec::simple();
        let rows: String = (0..60)
            .map(|i| format!("<row><c t=\"n\"><v>{i}</v></c></row>"))
            .collect();
        spec.sheets = vec![SheetSpec::new("Big", &rows, false)];
        assert_eq!(extract(&xlsx(&spec), &l), Err(ExtractError::TooComplex));
        let mut spec = XlsxSpec::simple();
        spec.shared = (0..60).map(|i| format!("<si><t>s{i}</t></si>")).collect();
        spec.sheets = vec![SheetSpec::new(
            "S",
            "<row><c t=\"n\"><v>1</v></c></row>",
            false,
        )];
        assert_eq!(extract(&xlsx(&spec), &l), Err(ExtractError::TooComplex));
    }

    #[test]
    fn sheets_pointing_at_one_part_read_it_once() {
        let mut spec = XlsxSpec::simple();
        spec.sheets = vec![SheetSpec::new(
            "One",
            "<row><c t=\"n\"><v>7</v></c></row>",
            false,
        )];
        spec.alias_sheets = vec!["Two".into(), "Three".into()];
        let doc = extract(&xlsx(&spec), &lim()).unwrap();
        assert_eq!(doc.pages, 1);
        assert_eq!(doc.sections.len(), 1);
    }

    #[test]
    fn an_external_or_escaping_target_is_skipped() {
        let mut spec = XlsxSpec::simple();
        spec.sheets = vec![SheetSpec::new(
            "Good",
            "<row><c t=\"n\"><v>1</v></c></row>",
            false,
        )];
        spec.extra_rels = vec![
            "<Relationship Id=\"rIdX\" Type=\"t/worksheet\" Target=\"https://example.com/s.xml\" TargetMode=\"External\"/>".into(),
            "<Relationship Id=\"rIdY\" Type=\"t/worksheet\" Target=\"../../../etc/passwd\"/>".into(),
        ];
        spec.extra_sheet_refs = vec![
            ("Evil1".into(), "rIdX".into()),
            ("Evil2".into(), "rIdY".into()),
            ("Gone".into(), "rIdNone".into()),
        ];
        let doc = extract(&xlsx(&spec), &lim()).unwrap();
        assert_eq!(doc.pages, 1);
        assert_eq!(doc.sections[0].label, "Good");
    }

    #[test]
    fn a_missing_workbook_is_corrupt() {
        let z = crate::extract::testgen::zip_of(&[("xl/other.xml", b"<a/>")]);
        assert_eq!(extract(&z, &Limits::default()), Err(ExtractError::Corrupt));
    }
}
