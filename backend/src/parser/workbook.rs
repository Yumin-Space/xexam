//! Workbook layer: zip -> shared strings / worksheets -> rows and cells -> questions. Maps step by step to the legacy `read_workbook` / `_read_sheet` / `parse_workbook`.
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Instant;

use crate::error::ImportError;
use crate::models::{ParsedSheet, ParsedWorkbook, Question, SkippedRow};

use super::figures::{grid_of, FigureReader, Grid, SheetFigures, MAX_IN_CELL};
use super::py_space::{char_len, py_int, py_strip};
use super::question::{
    classify_heading, has_answer_heading, has_english_answer_heading, is_english_question,
    parse_question_with_english, parse_six_columns, QuestionOutcome, SixCells, SKIP6_NO_ENGLISH,
};
use super::xml::{self, Element, XmlError};
use super::zip_guard::{OpenError, Package, ReadError};

pub(super) const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
pub(super) const RNS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(super) const PKG: &str = "http://schemas.openxmlformats.org/package/2006/relationships";

/// Upper limits on shared-string entries and total cell count (not in the legacy version; required by the spec).
const MAX_SHARED_STRINGS: usize = 1_000_000;
const MAX_CELLS: usize = 2_000_000;
const MAX_SHEETS: usize = 1_000;
/// Upper limit on the byte count of all A/B/C/D cell text in one workbook (not in the legacy version). A shared string referenced by many cells is stored only once (`Rc<str>`),
/// so this budget counts "bytes referenced by each cell" even when only one copy is stored: it bounds the total amount the parse stage has to process.
const MAX_CELL_BYTES: usize = 64 * 1024 * 1024;
/// The same limit for the cells of columns E and F (read since v0.7 for the six-column layout). It is a separate budget,
/// so files of the 3 / 4-column layouts hit the A-D limit exactly as before.
const MAX_EXTRA_CELL_BYTES: usize = 64 * 1024 * 1024;
/// Number of columns kept per row: A-F (the six-column layout; the older layouts use the first three or four).
pub(super) const COLUMNS: usize = 6;

const HEADER_WORDS: [&str; 5] = ["题目", "題目", "问题", "問題", "Question"];

const MSG_NOT_XLSX: &str = "这个文件不是有效的 .xlsx（可能是 .xls、.csv，或者文件已损坏）。请在 Excel 里另存为「Excel 工作簿(.xlsx)」再上传。";
const MSG_TOO_COMPLEX: &str = "这个文件的内容太多或层级太深，已拒绝。";

/// One row in a worksheet that had a non-blank cell (in any column): row number and the six columns A-F
/// (the three-column format uses only the first three, the four-column format the first four).
struct SheetRow {
    number: i64,
    cols: [Option<Rc<str>>; COLUMNS],
}

impl SheetRow {
    /// Text of column `i` (0 = A); empty when the cell is missing.
    fn text(&self, i: usize) -> &str {
        self.cols.get(i).and_then(|c| c.as_deref()).unwrap_or("")
    }
}

fn xml_err(e: XmlError) -> ImportError {
    match e {
        XmlError::Malformed => ImportError::Message("文件里的 XML 读不了：格式不正确".to_string()),
        XmlError::Doctype => ImportError::EntityDeclaration,
        XmlError::TooComplex => ImportError::Message(MSG_TOO_COMPLEX.to_string()),
        XmlError::Timeout => ImportError::Timeout,
    }
}

/// Cooperative deadline: checked once per batch inside loops; returns `ImportError::Timeout` when it is reached.
fn check_deadline(deadline: Option<Instant>) -> Result<(), ImportError> {
    if deadline.is_some_and(|d| Instant::now() >= d) {
        Err(ImportError::Timeout)
    } else {
        Ok(())
    }
}

fn read_err(name: &str, e: ReadError) -> ImportError {
    match e {
        ReadError::Missing => ImportError::Message(format!(
            "这个文件缺少 .xlsx 必需的内容（\"There is no item named '{name}' in the archive\"），可能已损坏。"
        )),
        ReadError::TooBig => ImportError::TooBigUncompressed,
        ReadError::Corrupt => ImportError::Corrupt,
    }
}

fn parse_part(
    pkg: &mut Package<'_>,
    name: &str,
    deadline: Option<Instant>,
) -> Result<Element, ImportError> {
    check_deadline(deadline)?;
    let bytes = pkg.read(name).map_err(|e| read_err(name, e))?;
    xml::parse_until(&bytes, deadline).map_err(xml_err)
}

/// `_si_text`: collects only `<t>` and the `<t>` inside `<r>`; ignores `<rPh>`.
fn si_text(si: &Element) -> String {
    let mut out = CellText::default();
    for child in &si.children {
        if child.is(NS, "t") {
            out.push(child.text.as_deref().unwrap_or(""));
        } else if child.is(NS, "r") {
            for t in &child.children {
                if t.is(NS, "t") {
                    out.push(t.text.as_deref().unwrap_or(""));
                }
            }
        }
    }
    out.text
}

/// Cell text with the `_xHHHH_` escapes of the .xlsx string type decoded (v3.5; not in the legacy version): Excel writes a
/// carriage return in a cell as `_x000D_`, and a literal `_x000D_` as `_x005F_x000D_`.
#[derive(Default)]
struct CellText {
    text: String,
    /// The last thing written was a decoded CR (as LF): an LF right after it, also in the next run, is the same line break
    after_cr: bool,
}

impl CellText {
    /// Appends the text of one `<t>` / `<v>`, decoding it in a single pass (a decoded `_` starts no other escape). CR LF and
    /// a lone CR become LF; a character XML does not allow is dropped; a surrogate value is no character and stays as it is.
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
                Some(c) if xml::is_xml_char(c) => self.plain(c.encode_utf8(&mut [0; 4])),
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

/// `_col_index`: the leading letter string of a reference -> 0-based column index. Returns None if there is no letter prefix. Values saturate (only columns 0-5 are meaningful).
fn col_index(reference: &str) -> Option<u64> {
    let mut n: u64 = 0;
    let mut any = false;
    for ch in reference.chars() {
        if !ch.is_ascii_alphabetic() {
            break;
        }
        any = true;
        n = n
            .saturating_mul(26)
            .saturating_add(u64::from(ch.to_ascii_uppercase() as u8 - b'A' + 1));
    }
    any.then(|| n.saturating_sub(1))
}

/// `_part_path`: if the target starts with `/`, strip all leading slashes; otherwise `posixpath.normpath(folder + '/' + target)`.
/// `folder` is the one of the part that names the target ("xl" for the workbook).
pub(super) fn part_path(folder: &str, target: &str) -> String {
    if target.starts_with('/') {
        return target.trim_start_matches('/').to_string();
    }
    let mut stack: Vec<&str> = folder.split('/').filter(|c| !c.is_empty()).collect();
    for comp in target.split('/') {
        match comp {
            "" | "." => {}
            ".." => {
                if stack.last().is_some_and(|l| *l != "..") {
                    stack.pop();
                } else {
                    stack.push("..");
                }
            }
            other => stack.push(other),
        }
    }
    if stack.is_empty() {
        ".".to_string()
    } else {
        stack.join("/")
    }
}

/// "Place in cell" of Excel and the cell pictures of WPS replace the text of the cell with an error value or this formula.
fn is_cell_picture(value: &str) -> bool {
    value.starts_with("=DISPIMG(") || value.starts_with("_xlfn.DISPIMG(")
}

/// The number of a `<row>`. The attribute is optional in the file format: a row without it follows the one before (`last`).
/// `None`: it is there but no number.
pub(super) fn row_number(row: &Element, last: &mut i64) -> Option<i64> {
    let number = match row.attr(None, "r") {
        Some(r) => py_int(r).and_then(|p| p.to_i64())?,
        None => last.saturating_add(1),
    };
    *last = number;
    Some(number)
}

/// What [`read_sheet`] reads of one worksheet.
struct SheetCells {
    rows: Vec<SheetRow>,
    nonempty_rows: usize,
    /// v3.7: (row, column) of the cells of A-F that hold a picture instead of text; they count as empty
    in_cell: Vec<(i64, i64)>,
    grid: Grid,
}

fn read_sheet(
    pkg: &mut Package<'_>,
    member: &str,
    shared: &[Rc<str>],
    cell_budget: &mut usize,
    byte_budget: &mut [usize; 2],
    deadline: Option<Instant>,
) -> Result<SheetCells, ImportError> {
    let root = parse_part(pkg, member, deadline)?;
    let mut in_cell: Vec<(i64, i64)> = Vec::new();
    let mut rows: Vec<SheetRow> = Vec::new();
    let mut nonempty_rows = 0usize;
    let mut last_row = 0i64;
    for (row_no, row) in root.iter_tag(NS, "row").into_iter().enumerate() {
        if row_no.is_multiple_of(256) {
            check_deadline(deadline)?;
        }
        let Some(number) = row_number(row, &mut last_row) else {
            continue;
        };
        let mut next_col = 0u64;
        let mut cols: [Option<Rc<str>>; COLUMNS] = Default::default();
        let mut any = false;
        for c in row.find_all(NS, "c") {
            *cell_budget = cell_budget
                .checked_sub(1)
                .ok_or_else(|| ImportError::Message(MSG_TOO_COMPLEX.to_string()))?;
            // A cell without a reference follows the one before, like a row without a number
            let Some(col) = c.attr(None, "r").map_or(Some(next_col), col_index) else {
                continue;
            };
            next_col = col.saturating_add(1);
            let t = c.attr(None, "t");
            let formula = c.find(NS, "f").and_then(|f| f.text.as_deref());
            if (t == Some("e") && c.attr(None, "vm").is_some())
                || formula.is_some_and(|f| is_cell_picture(f) || f.starts_with("DISPIMG("))
            {
                note_in_cell(&mut in_cell, number, col);
                continue;
            }
            let val: Rc<str> = if t == Some("inlineStr") {
                Rc::from(c.find(NS, "is").map(si_text).unwrap_or_default())
            } else {
                let Some(text) = c.find(NS, "v").and_then(|v| v.text.as_deref()) else {
                    continue;
                };
                match t {
                    Some("s") => {
                        // In the legacy version a negative index wrapped around like a Python subscript; here it is treated as malformed and the cell is dropped (a registered difference)
                        let idx = py_int(text)
                            .filter(|p| !p.negative)
                            .and_then(|p| p.digits.parse::<usize>().ok());
                        match idx.and_then(|i| shared.get(i)) {
                            Some(s) => Rc::clone(s),
                            None => continue,
                        }
                    }
                    Some("b") => Rc::from(if text == "1" { "TRUE" } else { "FALSE" }),
                    _ => {
                        let mut out = CellText::default();
                        out.push(text);
                        Rc::from(out.text)
                    }
                }
            };
            if is_cell_picture(&val) {
                note_in_cell(&mut in_cell, number, col);
                continue;
            }
            if !py_strip(&val).is_empty() {
                any = true;
                let index = usize::try_from(col).ok();
                if let Some((i, slot)) = index.and_then(|i| Some((i, cols.get_mut(i)?))) {
                    // Columns A-D draw on the first budget, E-F on the second (see MAX_EXTRA_CELL_BYTES)
                    let left = byte_budget
                        .get_mut(usize::from(i >= 4))
                        .ok_or_else(|| ImportError::Message(MSG_TOO_COMPLEX.to_string()))?;
                    *left = left
                        .checked_sub(val.len())
                        .ok_or_else(|| ImportError::Message(MSG_TOO_COMPLEX.to_string()))?;
                    *slot = Some(val);
                }
            }
        }
        if any {
            nonempty_rows += 1;
            rows.push(SheetRow { number, cols });
        }
    }
    Ok(SheetCells {
        rows,
        nonempty_rows,
        in_cell,
        grid: grid_of(&root),
    })
}

fn note_in_cell(list: &mut Vec<(i64, i64)>, row: i64, col: u64) {
    let col = i64::try_from(col).unwrap_or(i64::MAX);
    if col < COLUMNS as i64 && list.len() < MAX_IN_CELL {
        list.push((row, col));
    }
}

struct RawSheet {
    name: String,
    rows: Vec<SheetRow>,
    nonempty_rows: usize,
    in_cell: Vec<(i64, i64)>,
    figures: SheetFigures,
}

fn read_shared_strings(
    pkg: &mut Package<'_>,
    member: &str,
    deadline: Option<Instant>,
) -> Result<Vec<Rc<str>>, ImportError> {
    let mut shared: Vec<Rc<str>> = Vec::new();
    let sst = parse_part(pkg, member, deadline)?;
    for si in sst.find_all(NS, "si") {
        if shared.len() >= MAX_SHARED_STRINGS {
            return Err(ImportError::Message(MSG_TOO_COMPLEX.to_string()));
        }
        if shared.len().is_multiple_of(1024) {
            check_deadline(deadline)?;
        }
        shared.push(Rc::from(si_text(si)));
    }
    Ok(shared)
}

fn read_workbook(
    pkg: &mut Package<'_>,
    deadline: Option<Instant>,
) -> Result<Vec<RawSheet>, ImportError> {
    const SHARED: &str = "xl/sharedStrings.xml";
    let mut shared: Vec<Rc<str>> = Vec::new();
    if pkg.contains(SHARED) {
        shared = read_shared_strings(pkg, SHARED, deadline)?;
    }
    let wb = parse_part(pkg, "xl/workbook.xml", deadline)?;
    let rels = parse_part(pkg, "xl/_rels/workbook.xml.rels", deadline)?;
    let mut target: HashMap<Option<String>, Option<String>> = HashMap::new();
    for r in rels.find_all(PKG, "Relationship") {
        target.insert(
            r.attr(None, "Id").map(str::to_string),
            r.attr(None, "Target").map(str::to_string),
        );
    }
    // The part may have another name: the relationship says which one it is
    let strings = rels
        .find_all(PKG, "Relationship")
        .find(|r| {
            r.attr(None, "Type")
                .is_some_and(|t| t.ends_with("/sharedStrings"))
        })
        .and_then(|r| r.attr(None, "Target"))
        .map(|tgt| part_path("xl", tgt))
        .filter(|member| member != SHARED && pkg.contains(member));
    if let Some(member) = strings {
        shared = read_shared_strings(pkg, &member, deadline)?;
    }
    let mut out = Vec::new();
    let mut reader = FigureReader::default();
    let mut cell_budget = MAX_CELLS;
    let mut byte_budget = [MAX_CELL_BYTES, MAX_EXTRA_CELL_BYTES];
    let Some(sheets) = wb.find(NS, "sheets") else {
        return Ok(out);
    };
    for (n, s) in sheets.find_all(NS, "sheet").enumerate() {
        if n >= MAX_SHEETS {
            return Err(ImportError::Message(MSG_TOO_COMPLEX.to_string()));
        }
        if matches!(s.attr(None, "state"), Some("hidden" | "veryHidden")) {
            continue;
        }
        let rid = s.attr(Some(RNS), "id").map(str::to_string);
        let Some(Some(tgt)) = target.get(&rid) else {
            continue;
        };
        if tgt.is_empty() {
            continue;
        }
        let member = part_path("xl", tgt);
        if !pkg.contains(&member) {
            continue;
        }
        let cells = read_sheet(
            pkg,
            &member,
            &shared,
            &mut cell_budget,
            &mut byte_budget,
            deadline,
        )?;
        out.push(RawSheet {
            name: s.attr(None, "name").unwrap_or("").to_string(),
            figures: reader.read(pkg, &member, &cells.grid, deadline)?,
            rows: cells.rows,
            nonempty_rows: cells.nonempty_rows,
            in_cell: cells.in_cell,
        });
    }
    Ok(out)
}

/// Is the worksheet in the four-column format (A English, B Chinese, C Japanese, D answer...)? Looks at content only, not the header.
///
/// All of the following must hold (to avoid misdetecting other layouts as four-column -- files the legacy version could not read must not suddenly become readable):
/// 1. More rows have an answer title (such as "【答案】") in column D than in column C;
/// 2. At least one row has Japanese kana in column C (C is the Japanese question) and none in column B (B is Chinese), and column A (English), if non-empty, has no kana.
///    Column A may be empty (this question has no English). Conversely, a file "shifted one column right" has A empty, B Japanese, C Chinese, D answer:
///    C has no kana, so condition 2 fails and the old rules still apply (the legacy version could not read it, and neither can the new one; behavior unchanged).
fn detect_four_columns(rows: &[SheetRow]) -> bool {
    fn text(row: &SheetRow, i: usize) -> &str {
        row.cols.get(i).and_then(|c| c.as_deref()).unwrap_or("")
    }
    let has_answer =
        |t: &str| t.contains("【答案】") || t.contains("【正解】") || t.contains("【答え】");
    let is_kana = |c: char| ('\u{3040}'..='\u{30ff}').contains(&c);
    let (mut in_c, mut in_d, mut shaped) = (0usize, 0usize, 0usize);
    for row in rows {
        if has_answer(text(row, 2)) {
            in_c += 1;
        }
        if has_answer(text(row, 3)) {
            in_d += 1;
            let (a, b, c) = (text(row, 0), text(row, 1), text(row, 2));
            if c.chars().any(is_kana) && !b.chars().any(is_kana) && !a.chars().any(is_kana) {
                shaped += 1;
            }
        }
    }
    in_d > 0 && in_d > in_c && shaped > 0
}

/// Does column C hold Japanese while A (English) and B (Chinese) hold none? The column shape shared by the four- and
/// six-column layouts; kana are the Japanese tell (Chinese and English text has none).
fn japanese_in_c_only(row: &SheetRow) -> bool {
    let is_kana = |c: char| ('\u{3040}'..='\u{30ff}').contains(&c);
    row.text(2).chars().any(is_kana)
        && !row.text(1).chars().any(is_kana)
        && !row.text(0).chars().any(is_kana)
}

/// Is the worksheet in the six-column layout (A English, B Chinese, C Japanese questions; D English, E Chinese,
/// F Japanese answers and explanations)? Looks at content only, like [`detect_four_columns`]:
/// 1. more rows carry an answer heading in any language (【Answer】, 【答案】, 【正解】, ...) in column E or F than rows
///    carry the legacy answer heading in column C (which would make it the three-column layout);
/// 2. at least one of those rows has the A/B/C shape of the four-column rules (kana in C only).
///
/// Files of the 3 / 4-column layouts never have answer headings in E / F, so their detection is unchanged.
fn detect_six_columns(rows: &[SheetRow]) -> bool {
    let legacy_answer =
        |t: &str| t.contains("【答案】") || t.contains("【正解】") || t.contains("【答え】");
    let (mut in_c, mut in_ef, mut shaped) = (0usize, 0usize, 0usize);
    for row in rows {
        if legacy_answer(row.text(2)) {
            in_c += 1;
        }
        if has_answer_heading(row.text(4)) || has_answer_heading(row.text(5)) {
            in_ef += 1;
            if japanese_in_c_only(row) {
                shaped += 1;
            }
        }
    }
    in_ef > 0 && in_ef > in_c && shaped > 0
}

/// Is the worksheet in the six-column layout without any Japanese (columns C and F may stay empty)? Asked only for a sheet that
/// [`detect_six_columns`] and [`detect_four_columns`] do not know:
/// 1. no row has the legacy answer heading in column C (that is the three-column layout);
/// 2. at least one row has an English question with options or items in A (several lines, no kana), nothing in C, and an answer
///    heading in D that is either English (【Answer】) or not the only one of its row (E or F has one too). A row of the
///    four-column layout without its Japanese text has a 【答案】 in D only and does not count.
fn detect_six_without_japanese(rows: &[SheetRow]) -> bool {
    let legacy_answer =
        |t: &str| t.contains("【答案】") || t.contains("【正解】") || t.contains("【答え】");
    let is_kana = |c: char| ('\u{3040}'..='\u{30ff}').contains(&c);
    !rows.iter().any(|row| legacy_answer(row.text(2)))
        && rows.iter().any(|row| {
            let (a, d) = (py_strip(row.text(0)), row.text(3));
            row.text(2).is_empty()
                && a.contains('\n')
                && !a.chars().any(is_kana)
                && (has_english_answer_heading(d)
                    || (has_answer_heading(d)
                        && (has_answer_heading(row.text(4)) || has_answer_heading(row.text(5)))))
                && is_english_question(a)
        })
}

/// What to do with one row of a six-column sheet before parsing it as a question.
enum SixRow {
    /// A question row: parse it
    Question,
    /// A header or note row: ignore it silently (not counted)
    Ignore,
    /// A question without its English text: counted and listed as unreadable
    NoEnglish,
}

/// Sorts the rows of a six-column sheet. A question always spans several lines (the options or the hotspot items are
/// on their own lines), so a row whose column A is a single line and whose column D has no answer heading is a header
/// or a note. A row without English in column A is a question only when it looks like one (a multi-line Chinese or
/// Japanese question, or an answer heading in D-F): such a row is unreadable, because English is authoritative.
fn classify_six_row(row: &SheetRow) -> SixRow {
    let a = py_strip(row.text(0));
    let answers = (3..COLUMNS).any(|i| has_answer_heading(row.text(i)));
    if a.is_empty() {
        let multi_line = |i: usize| py_strip(row.text(i)).contains('\n');
        if answers || multi_line(1) || multi_line(2) {
            return SixRow::NoEnglish;
        }
        return SixRow::Ignore;
    }
    if !a.contains('\n') && !has_answer_heading(row.text(3)) {
        return SixRow::Ignore;
    }
    SixRow::Question
}

pub(super) fn parse_workbook(data: &[u8]) -> Result<ParsedWorkbook, ImportError> {
    parse_workbook_until(data, None)
}

/// Same as `parse_workbook`, but aborts and returns `ImportError::Timeout` once `deadline` is reached.
pub(super) fn parse_workbook_until(
    data: &[u8],
    deadline: Option<Instant>,
) -> Result<ParsedWorkbook, ImportError> {
    let mut pkg = Package::open(data).map_err(|e| match e {
        OpenError::NotZip => ImportError::Message(MSG_NOT_XLSX.to_string()),
        OpenError::Duplicate => ImportError::Corrupt,
        OpenError::TooManyEntries => ImportError::TooBigUncompressed,
    })?;
    let raw = read_workbook(&mut pkg, deadline)?;

    let mut sheets: Vec<ParsedSheet> = Vec::new();
    let mut questions: Vec<Question> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    // Next suffix to try for each base id: when an id repeats many times, do not re-probe from -2 each time (otherwise it is quadratic). Generated ids are the same as in the legacy version.
    let mut next_suffix: HashMap<String, u64> = HashMap::new();
    for mut sheet in raw {
        let mut info = ParsedSheet {
            name: sheet.name.clone(),
            total: 0,
            usable: 0,
            skipped: Vec::new(),
            warnings: Vec::new(),
            figures: [0; 6],
            figure_notes: Vec::new(),
        };
        // Which layout is this worksheet? Six-column (A-C questions in English / Chinese / Japanese, D-F answers in the
        // same languages), four-column (A English, B Chinese, C Japanese, D answer...) or the old three-column
        // (A Japanese, B Chinese, C answer...)? Six-column is checked first: its answer headings sit in E / F, where
        // the older layouts never have them.
        let with_japanese = detect_six_columns(&sheet.rows);
        let four_columns = !with_japanese && detect_four_columns(&sheet.rows);
        let six_columns =
            with_japanese || (!four_columns && detect_six_without_japanese(&sheet.rows));
        for (row_no, row) in sheet.rows.iter().enumerate() {
            if row_no.is_multiple_of(256) {
                check_deadline(deadline)?;
            }
            let (outcome, warnings) = if six_columns {
                match classify_six_row(row) {
                    SixRow::Ignore => continue,
                    SixRow::NoEnglish => (
                        QuestionOutcome::Skip(SKIP6_NO_ENGLISH.to_string()),
                        Vec::new(),
                    ),
                    SixRow::Question => {
                        let cells = SixCells {
                            en_question: row.text(0),
                            zh_question: row.text(1),
                            ja_question: row.text(2),
                            en_answer: row.text(3),
                            zh_answer: row.text(4),
                            ja_answer: row.text(5),
                        };
                        parse_six_columns(&sheet.name, row.number, &cells)
                    }
                }
            } else {
                let col = |i: usize| row.text(i);
                // Column holding the question (Japanese): C in the four-column format, A in the three-column format
                let (english, a, b, c) = if four_columns {
                    (col(0), col(2), col(1), col(3))
                } else {
                    ("", col(0), col(1), col(2))
                };
                let a_stripped = py_strip(a);
                if a_stripped.is_empty() {
                    continue;
                }
                let a_len = char_len(a_stripped);
                if a_len < 15 && py_strip(b).is_empty() && py_strip(c).is_empty() {
                    continue; // short text such as notes
                }
                if a_len <= 8
                    && (classify_heading(a).is_some() || HEADER_WORDS.contains(&a_stripped))
                {
                    continue; // header row
                }
                (
                    parse_question_with_english(&sheet.name, row.number, a, b, c, english),
                    Vec::new(),
                )
            };
            info.total += 1;
            match outcome {
                QuestionOutcome::Fatal(e) => return Err(e),
                QuestionOutcome::Skip(reason) => info.skipped.push(SkippedRow {
                    row: row.number,
                    reason,
                }),
                QuestionOutcome::Ok(mut q) => {
                    if seen.contains(&q.id) {
                        let base = q.id.clone();
                        let n = next_suffix.entry(base.clone()).or_insert(2);
                        loop {
                            q.id = format!("{base}-{n}");
                            *n += 1;
                            if !seen.contains(&q.id) {
                                break;
                            }
                        }
                    }
                    seen.insert(q.id.clone());
                    if six_columns {
                        q.figures = sheet.figures.take(row.number, &mut info.figures);
                    }
                    questions.push(*q);
                    info.usable += 1;
                    info.warnings
                        .extend(warnings.into_iter().map(|reason| SkippedRow {
                            row: row.number,
                            reason,
                        }));
                }
            }
        }
        // A sheet without any question (a cover sheet) keeps its pictures to itself
        if six_columns && info.total > 0 {
            let unreadable: HashSet<i64> = info.skipped.iter().map(|s| s.row).collect();
            info.figure_notes = sheet.figures.finish(&unreadable, &sheet.in_cell);
        }
        if info.total > 0 || sheet.nonempty_rows == 0 {
            sheets.push(info);
        }
    }
    Ok(ParsedWorkbook { sheets, questions })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn part_paths_match_posixpath() {
        assert_eq!(
            part_path("xl", "worksheets/sheet1.xml"),
            "xl/worksheets/sheet1.xml"
        );
        assert_eq!(
            part_path("xl", "/xl/worksheets/a.xml"),
            "xl/worksheets/a.xml"
        );
        assert_eq!(part_path("xl", "///a.xml"), "a.xml");
        assert_eq!(
            part_path("xl", "../xl/worksheets/x.xml"),
            "xl/worksheets/x.xml"
        );
        assert_eq!(part_path("xl", "../../x"), "../x");
        assert_eq!(part_path("xl", "./a//b/./c.xml"), "xl/a/b/c.xml");
        assert_eq!(part_path("xl", ""), "xl");
        assert_eq!(part_path("xl", ".."), ".");
        assert_eq!(
            part_path("xl/worksheets", "../drawings/drawing1.xml"),
            "xl/drawings/drawing1.xml"
        );
        assert_eq!(
            part_path("xl/drawings", "/xl/media/image1.png"),
            "xl/media/image1.png"
        );
        assert_eq!(part_path("", "_rels/a.rels"), "_rels/a.rels");
    }

    #[test]
    fn column_letters() {
        assert_eq!(col_index("A1"), Some(0));
        assert_eq!(col_index("c3"), Some(2));
        assert_eq!(col_index("AA7"), Some(26));
        assert_eq!(col_index("1A"), None);
        assert_eq!(col_index(""), None);
        assert_eq!(col_index(&"Z".repeat(200)), Some(u64::MAX - 1));
    }
}
