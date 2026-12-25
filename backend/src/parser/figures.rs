//! v3.7: the pictures of a worksheet. A picture lying over a cell of columns A-F belongs to that row's question: the column
//! gives the side and the language (A/B/C = question en/zh/ja, D/E/F = explanation en/zh/ja). A picture that cannot be used
//! never fails the import: it becomes a note of the preview ([`FigureNote`]).
//!
//! `grid_of` keeps what the worksheet says about its cells, [`FigureReader`] follows worksheet -> drawing -> media and decides
//! about every picture, and [`SheetFigures`] hands them to the questions. Pixels are never decoded.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::Arc;
use std::time::Instant;

use sha2::{Digest, Sha256};

use crate::config::MAX_UPLOAD;
use crate::error::ImportError;
use crate::models::{Figure, FigureData, FigureNote};

use super::workbook::{part_path, row_number, COLUMNS, NS, PKG, RNS};
use super::xml::{self, Element, XmlError};
use super::zip_guard::{Package, ReadError};

pub(super) const XDR: &str = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
pub(super) const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

/// One picture
const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// All different pictures of a workbook together: below the upload limit, so a downloaded bank can always be imported again
const MAX_TOTAL: usize = MAX_UPLOAD - 2 * 1024 * 1024;
const MAX_PER_CELL: usize = 4;
const MAX_ANCHORS: usize = 5_000;
/// Merged ranges looked at per worksheet (bounds the work of a crafted file)
const MAX_MERGES: usize = 100_000;
/// Cells with a picture in them that are listed per worksheet
pub(super) const MAX_IN_CELL: usize = 5_000;
const SIDE: std::ops::RangeInclusive<u32> = 16..=5_000;
const MAX_PIXELS: u32 = 10_000_000;
/// A picture narrower than this is imported with the note `small`: its text is probably not readable
const SMALL_WIDTH: u32 = 480;
const MAX_ALT: usize = 300;

const EMU_PX: f64 = 9525.0;
const EMU_PT: f64 = 12700.0;
const PX_PER_PT: f64 = 96.0 / 72.0;
/// A picture reaching past its corner cell with this much or less inside it was meant for the next column / row
const SNAP_PX: f64 = 12.0;
const SNAP_PT: f64 = 9.0;
/// Pictures whose tops are at most this far apart stand on one line (reading order)
const LINE_PX: f64 = 24.0;
/// Column C: the last one of the question side
const LAST_QUESTION: i64 = 2;
/// How much of a column's assumed width may be missing in truth: `grid_of` counts 7 px per character, a workbook with a small
/// default font has 5
const NARROWER: f64 = 2.0 / 7.0;
const LANGS: [&str; 3] = ["en", "zh", "ja"];

// ---------------------------------------------------------------- the grid

/// What a worksheet says about its cells (read together with them).
#[derive(Default)]
pub(super) struct Grid {
    drawing: Option<String>,
    /// Columns A-F: width in px, hidden; `None` = not written
    cols: [Option<(f64, bool)>; COLUMNS],
    default_col: f64,
    /// 1-based row -> (written height in pt, hidden)
    rows: HashMap<i64, (Option<f64>, bool)>,
    default_row: f64,
    /// First row, first column, last row, last column
    merges: Vec<(i64, i64, i64, i64)>,
}

fn num(e: &Element, name: &str) -> Option<f64> {
    e.attr(None, name)
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|v| v.is_finite())
}

fn yes(e: &Element, name: &str) -> bool {
    matches!(e.attr(None, name), Some("1" | "true"))
}

/// `$B$12` -> (12, 1): the 1-based row and the 0-based column
fn cell_ref(s: &str) -> Option<(i64, i64)> {
    let s = s.replace('$', "");
    let (letters, digits) = s.split_at_checked(s.find(|c: char| c.is_ascii_digit())?)?;
    let mut col = 0i64;
    for c in letters.bytes() {
        if !c.is_ascii_alphabetic() {
            return None;
        }
        col = col
            .checked_mul(26)?
            .checked_add(i64::from(c.to_ascii_uppercase() - b'A') + 1)?;
    }
    Some((digits.parse().ok()?, col - 1))
}

/// (12, 4) -> `E12`
pub(super) fn cell_name(row: i64, col: i64) -> String {
    let mut letters = Vec::new();
    let mut n = col + 1;
    while n > 0 {
        letters.push(char::from(
            b'A' + u8::try_from((n - 1) % 26).unwrap_or_default(),
        ));
        n = (n - 1) / 26;
    }
    let letters: String = letters.iter().rev().collect();
    format!("{letters}{row}")
}

pub(super) fn grid_of(root: &Element) -> Grid {
    let mut g = Grid {
        drawing: root
            .find(NS, "drawing")
            .and_then(|d| d.attr(Some(RNS), "id"))
            .map(str::to_string),
        ..Grid::default()
    };
    if g.drawing.is_none() {
        return g;
    }
    let format = root.find(NS, "sheetFormatPr");
    // 7 px per character: the default font of Excel
    let width = |chars: f64| (chars * 7.0).round();
    g.default_col = format
        .and_then(|f| num(f, "defaultColWidth"))
        .map_or(64.0, width);
    g.default_row = format
        .and_then(|f| num(f, "defaultRowHeight"))
        .unwrap_or(15.0);
    for c in root
        .find(NS, "cols")
        .iter()
        .flat_map(|c| c.find_all(NS, "col"))
    {
        if let (Some(min), Some(max)) = (num(c, "min"), num(c, "max")) {
            let w = num(c, "width").map_or(g.default_col, width);
            for (number, slot) in (1u32..).zip(g.cols.iter_mut()) {
                if (min..=max).contains(&f64::from(number)) {
                    *slot = Some((w, yes(c, "hidden") || w <= 0.0));
                }
            }
        }
    }
    let mut last_row = 0;
    for r in root.iter_tag(NS, "row") {
        if let Some(n) = row_number(r, &mut last_row) {
            let height = num(r, "ht");
            let hidden = yes(r, "hidden") || height.is_some_and(|h| h <= 0.0);
            g.rows.insert(n, (height, hidden));
        }
    }
    for m in root
        .find(NS, "mergeCells")
        .iter()
        .flat_map(|m| m.find_all(NS, "mergeCell"))
        .take(MAX_MERGES)
    {
        if let Some((a, b)) = m.attr(None, "ref").and_then(|r| r.split_once(':')) {
            if let (Some((r1, c1)), Some((r2, c2))) = (cell_ref(a), cell_ref(b)) {
                g.merges.push((r1, c1, r2, c2));
            }
        }
    }
    g
}

impl Grid {
    /// Width in px, hidden
    fn col(&self, c: i64) -> (f64, bool) {
        usize::try_from(c)
            .ok()
            .and_then(|c| self.cols.get(c).copied().flatten())
            .unwrap_or((self.default_col, false))
    }
    /// Height in pt, hidden
    fn row(&self, r: i64) -> (f64, bool) {
        let (height, hidden) = self.rows.get(&r).copied().unwrap_or((None, false));
        (height.unwrap_or(self.default_row), hidden)
    }
    fn row_is_written(&self, r: i64) -> bool {
        self.rows.get(&r).is_some_and(|(h, _)| h.is_some())
    }
}

/// The next index after `from` that is not hidden.
fn next_shown(from: i64, hidden: impl Fn(i64) -> bool) -> i64 {
    (from + 1..)
        .take(1_000)
        .find(|i| !hidden(*i))
        .unwrap_or(from + 1)
}

// ---------------------------------------------------------------- the position

/// The cell a picture belongs to and the part of it that lies there, in px from the cell's corner.
struct Place {
    row: i64,
    col: i64,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    /// The corner is named in a hidden row or column with offset 0: Excel does that for the start of the next one too
    hidden: bool,
}

fn marker(m: &Element, name: &str) -> f64 {
    m.find(XDR, name)
        .and_then(|e| e.text.as_deref())
        .and_then(|t| t.trim().parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .unwrap_or(0.0)
}

/// 0-based index of a marker, as Excel's largest sheet has it
#[allow(clippy::cast_possible_truncation)]
fn index(m: &Element, name: &str, limit: f64) -> Option<i64> {
    Some(marker(m, name))
        .filter(|v| (0.0..limit).contains(v))
        .map(|v| v as i64)
}

/// The cell under the top-left corner. How far the picture reaches over other cells does not matter, except that a corner
/// just before the next column / row counts as there (a picture dragged by hand).
fn place(anchor: &Element, grid: &Grid) -> Option<Place> {
    let from = anchor.find(XDR, "from")?;
    let mut col = index(from, "col", 16_384.0)?;
    let mut row = index(from, "row", 1_048_576.0)? + 1;
    let mut left = marker(from, "colOff") / EMU_PX;
    let mut top = marker(from, "rowOff") / EMU_PT;
    let to = anchor.find(XDR, "to").map(|to| {
        let last = |v: Option<i64>| v.unwrap_or(i64::MAX - 1);
        (
            last(index(to, "col", 16_384.0)),
            last(index(to, "row", 1_048_576.0)) + 1,
            marker(to, "colOff") / EMU_PX,
            marker(to, "rowOff") / EMU_PT,
        )
    });
    let ext = anchor.find(XDR, "ext");
    let size = |name: &str| ext.and_then(|e| num(e, name)).unwrap_or(0.0);
    let (width, height) = (size("cx") / EMU_PX, size("cy") / EMU_PT);
    let ((cell_width, col_hidden), (cell_height, row_hidden)) = (grid.col(col), grid.row(row));
    let hidden = (col_hidden && left <= 0.0) || (row_hidden && top <= 0.0);

    // Between C and D the question ends: a solution must never be shown in an exam. So there the doubt is wider: the real
    // column may be narrower than `grid_of` assumes, and D then begins earlier
    let doubt = if col == LAST_QUESTION {
        cell_width * NARROWER
    } else {
        0.0
    };
    let (past_col, past_row) = match &to {
        Some((c, r, ..)) => (*c > col, *r > row),
        None => (
            left + width > cell_width - doubt,
            top + height > cell_height,
        ),
    };
    let near = SNAP_PX + doubt;
    if past_col && !col_hidden && cell_width - left <= near {
        col = next_shown(col, |c| grid.col(c).1);
        left = 0.0;
    }
    // In a low row the limit is a quarter of it. A row without a written height may be higher than the default (Excel fits
    // it when it opens the file): an offset beyond the default says so, and the named row stays
    let rest = cell_height - top;
    let unknown = !grid.row_is_written(row) && rest < -1.0;
    if past_row && !row_hidden && !unknown && rest <= SNAP_PT.min(cell_height / 4.0) {
        row = next_shown(row, |r| grid.row(r).1);
        top = 0.0;
    }
    let (right, bottom) = match &to {
        Some((c, r, x, y)) => (
            if *c > col { grid.col(col).0 } else { *x },
            if *r > row { grid.row(row).0 } else { *y },
        ),
        None => (left + width, top + height),
    };
    if let Some((r, c, ..)) = grid
        .merges
        .iter()
        .find(|(r1, c1, r2, c2)| (*r1..=*r2).contains(&row) && (*c1..=*c2).contains(&col))
    {
        (row, col) = (*r, *c);
    }
    let top = top * PX_PER_PT;
    Some(Place {
        row,
        col,
        left,
        top,
        right: right.max(left + LINE_PX),
        bottom: (bottom * PX_PER_PT).max(top + LINE_PX),
        hidden,
    })
}

impl Place {
    /// Lies on `o` (not merely beside it).
    fn covers(&self, o: &Place) -> bool {
        const EDGE: f64 = 4.0;
        self.left + EDGE < o.right
            && o.left + EDGE < self.right
            && self.top + EDGE < o.bottom
            && o.top + EDGE < self.bottom
    }
}

// ---------------------------------------------------------------- the pictures

/// Why a drawing part was not read.
enum Stop {
    Timeout,
    Broken,
}

/// Relationship id -> target part; `None` = it points outside the file
type Rels = HashMap<String, Option<String>>;

/// A usable picture, or the code of why it is not.
type Media = Result<Picture, &'static str>;

#[derive(Clone)]
struct Picture {
    hash: String,
    w: u32,
    h: u32,
    data: Arc<FigureData>,
}

fn folder(part: &str) -> &str {
    part.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn rels_name(part: &str) -> String {
    let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
    part_path(dir, &format!("_rels/{name}.rels"))
}

fn part(pkg: &mut Package<'_>, name: &str, deadline: Option<Instant>) -> Result<Element, Stop> {
    let bytes = pkg.read(name).map_err(|_| Stop::Broken)?;
    xml::parse_until(&bytes, deadline).map_err(|e| match e {
        XmlError::Timeout => Stop::Timeout,
        _ => Stop::Broken,
    })
}

fn rels(pkg: &mut Package<'_>, of: &str, deadline: Option<Instant>) -> Result<Rels, Stop> {
    let root = part(pkg, &rels_name(of), deadline)?;
    Ok(root
        .find_all(PKG, "Relationship")
        .filter_map(|r| {
            let inside = r.attr(None, "TargetMode") != Some("External");
            let target = r.attr(None, "Target")?;
            Some((
                r.attr(None, "Id")?.to_string(),
                inside.then(|| part_path(folder(of), target)),
            ))
        })
        .collect())
}

struct Item {
    place: Place,
    alt: String,
    /// Cropped, turned or mirrored in Excel
    changed: bool,
    media: Media,
}

/// Shared by all sheets of a workbook: every drawing and media part is read once, and all different pictures together are
/// bounded.
#[derive(Default)]
pub(super) struct FigureReader {
    /// Media part -> what came of it, refusals included
    media: HashMap<String, Media>,
    /// The same picture under several part names is kept once
    by_hash: HashMap<String, Arc<FigureData>>,
    drawings: HashSet<String>,
    total: usize,
    anchors: usize,
}

impl FigureReader {
    /// The pictures of the worksheet `sheet_part`. Only the deadline is an error.
    pub(super) fn read(
        &mut self,
        pkg: &mut Package<'_>,
        sheet_part: &str,
        grid: &Grid,
        deadline: Option<Instant>,
    ) -> Result<SheetFigures, ImportError> {
        let mut out = SheetFigures::default();
        let Some(rid) = &grid.drawing else {
            return Ok(out);
        };
        match self.drawing(pkg, sheet_part, rid, grid, deadline, &mut out) {
            Ok(()) => Ok(out),
            Err(Stop::Timeout) => Err(ImportError::Timeout),
            Err(Stop::Broken) => {
                out.note_sheet("broken");
                Ok(out)
            }
        }
    }

    fn drawing(
        &mut self,
        pkg: &mut Package<'_>,
        sheet_part: &str,
        rid: &str,
        grid: &Grid,
        deadline: Option<Instant>,
        out: &mut SheetFigures,
    ) -> Result<(), Stop> {
        let drawing = rels(pkg, sheet_part, deadline)?
            .remove(rid)
            .flatten()
            .ok_or(Stop::Broken)?;
        if !self.drawings.insert(drawing.clone()) {
            return Err(Stop::Broken);
        }
        let root = part(pkg, &drawing, deadline)?;
        let targets = if pkg.contains(&rels_name(&drawing)) {
            rels(pkg, &drawing, deadline)?
        } else {
            Rels::new()
        };
        for anchor in &root.children {
            if deadline.is_some_and(|d| Instant::now() >= d) {
                return Err(Stop::Timeout);
            }
            self.anchors += 1;
            if self.anchors > MAX_ANCHORS {
                out.note_sheet("tooMany");
                break;
            }
            self.anchor(pkg, anchor, grid, &targets, out);
        }
        Ok(())
    }

    fn anchor(
        &mut self,
        pkg: &mut Package<'_>,
        anchor: &Element,
        grid: &Grid,
        targets: &Rels,
        out: &mut SheetFigures,
    ) {
        let at_cell = anchor.is(XDR, "oneCellAnchor") || anchor.is(XDR, "twoCellAnchor");
        if !at_cell && !anchor.is(XDR, "absoluteAnchor") {
            return;
        }
        let pic = anchor.find(XDR, "pic");
        let props = pic
            .and_then(|p| p.find(XDR, "nvPicPr"))
            .and_then(|p| p.find(XDR, "cNvPr"));
        if props.is_some_and(|p| yes(p, "hidden")) {
            return;
        }
        let place = at_cell.then(|| place(anchor, grid)).flatten();
        let Some(place) = place else {
            if pic.is_some() {
                out.note_sheet("noCell");
            }
            return;
        };
        let Some(pic) = pic else {
            // Shapes, text boxes, charts, groups and ink; an anchor that holds nothing visible is not listed
            let drawn = anchor.children.iter().any(|c| {
                matches!(
                    c.local.as_str(),
                    "sp" | "grpSp" | "graphicFrame" | "cxnSp" | "AlternateContent"
                )
            });
            if drawn {
                out.add(place, "", false, Err("drawn"));
            }
            return;
        };
        let fill = pic.find(XDR, "blipFill");
        let blip = fill.and_then(|f| f.find(A, "blip"));
        let rel = |name: &str| blip.and_then(|b| b.attr(Some(RNS), name));
        let media = if place.hidden {
            Err("hidden")
        } else {
            match rel("embed").map(|id| targets.get(id)) {
                Some(Some(Some(part))) => self.media(pkg, part),
                Some(Some(None)) => Err("linked"),
                None if rel("link").is_some() => Err("linked"),
                _ => Err("broken"),
            }
        };
        let cropped = fill
            .and_then(|f| f.find(A, "srcRect"))
            .is_some_and(|r| r.attrs.iter().any(|a| a.value.trim() != "0"));
        let turned = pic
            .find(XDR, "spPr")
            .and_then(|p| p.find(A, "xfrm"))
            .is_some_and(|x| {
                num(x, "rot").unwrap_or(0.0) != 0.0 || yes(x, "flipH") || yes(x, "flipV")
            });
        let alt = props.and_then(|p| p.attr(None, "descr")).unwrap_or("");
        out.add(place, alt, cropped || turned, media);
    }

    fn media(&mut self, pkg: &mut Package<'_>, name: &str) -> Media {
        if let Some(known) = self.media.get(name) {
            return known.clone();
        }
        let m = self.read_media(pkg, name);
        self.media.insert(name.to_string(), m.clone());
        m
    }

    fn read_media(&mut self, pkg: &mut Package<'_>, name: &str) -> Media {
        let bytes = pkg.read_capped(name, MAX_BYTES).map_err(|e| match e {
            ReadError::TooBig => "tooLarge",
            ReadError::Missing | ReadError::Corrupt => "broken",
        })?;
        let (mime, w, h) = image_size(&bytes)?;
        let mut hash = String::with_capacity(32);
        for b in Sha256::digest(&bytes).iter().take(16) {
            let _ = write!(hash, "{b:02x}");
        }
        let data = match self.by_hash.get(&hash) {
            Some(d) => d.clone(),
            None => {
                self.total = self.total.saturating_add(bytes.len());
                if self.total > MAX_TOTAL {
                    return Err("total");
                }
                let d = Arc::new(FigureData { mime, bytes });
                self.by_hash.insert(hash.clone(), d.clone());
                d
            }
        };
        Ok(Picture { hash, w, h, data })
    }
}

/// The pictures of one worksheet, waiting for their questions.
#[derive(Default)]
pub(super) struct SheetFigures {
    /// (row, column) -> its pictures, in the order of the drawing part
    cells: BTreeMap<(i64, i64), Vec<Item>>,
    /// With the row and column they are about (0, 0 = the whole sheet)
    notes: Vec<((i64, i64), FigureNote)>,
}

impl SheetFigures {
    fn add(&mut self, place: Place, alt: &str, changed: bool, media: Media) {
        self.cells
            .entry((place.row, place.col))
            .or_default()
            .push(Item {
                place,
                alt: clean_alt(alt),
                changed,
                media,
            });
    }

    fn note(&mut self, at: (i64, i64), code: &str, w: Option<u32>) {
        let cell = cell_name(at.0, at.1);
        self.notes.push((at, FigureNote::new(cell, code, w)));
    }

    /// About a picture without a cell, or the whole drawing.
    fn note_sheet(&mut self, code: &str) {
        let note = FigureNote::new(String::new(), code, None);
        self.notes.push(((0, 0), note));
    }

    /// The pictures of the question in `row`: question en, zh, ja, then explanation en, zh, ja. `counts` grows by the used
    /// ones of each column.
    pub(super) fn take(&mut self, row: i64, counts: &mut [i64; COLUMNS]) -> Vec<Figure> {
        let mut out = Vec::new();
        for (col, count) in (0i64..).zip(counts.iter_mut()) {
            let at = (row, col);
            let Some(items) = self.cells.remove(&at) else {
                continue;
            };
            let items = reading_order(items);
            let mut used: Vec<Place> = Vec::new();
            let mut piled = false;
            for it in items {
                let picture = match it.media {
                    Ok(_) if used.len() >= MAX_PER_CELL => Err("tooMany"),
                    other => other,
                };
                let picture = match picture {
                    Ok(p) => p,
                    Err(code) => {
                        self.note(at, code, None);
                        continue;
                    }
                };
                *count += 1;
                if it.changed {
                    self.note(at, "cropped", None);
                }
                if picture.w < SMALL_WIDTH {
                    self.note(at, "small", Some(picture.w));
                }
                piled |= used.iter().any(|p| p.covers(&it.place));
                used.push(it.place);
                let (side, lang) = if col <= LAST_QUESTION {
                    ("stem", col)
                } else {
                    ("explain", col - LAST_QUESTION - 1)
                };
                let lang = usize::try_from(lang)
                    .ok()
                    .and_then(|i| LANGS.get(i).copied())
                    .unwrap_or("en");
                out.push(Figure {
                    at: side.to_string(),
                    lang: lang.to_string(),
                    hash: picture.hash,
                    w: picture.w,
                    h: picture.h,
                    alt: it.alt,
                    data: Some(picture.data),
                });
            }
            // Pictures put side by side are normal; one lying on another is often left from a deleted row
            if piled {
                self.note(at, "several", None);
            }
        }
        out
    }

    /// Every note of the sheet once all questions took their pictures, the pictures that were not imported first. What is
    /// left over is `outside`, except in a row that could not be read (it is listed with its own reason). `in_cell`: the
    /// cells that hold a picture instead of text.
    pub(super) fn finish(
        mut self,
        unreadable: &HashSet<i64>,
        in_cell: &[(i64, i64)],
    ) -> Vec<FigureNote> {
        for ((row, col), items) in std::mem::take(&mut self.cells) {
            if unreadable.contains(&row) {
                continue;
            }
            for it in items {
                match it.media {
                    // A shape beside the questions is nobody's picture
                    Err("drawn") => {}
                    Err("hidden") => self.note((row, col), "hidden", None),
                    _ => self.note((row, col), "outside", None),
                }
            }
        }
        for at in in_cell {
            self.note(*at, "inCell", None);
        }
        self.notes.sort_by_key(|(at, n)| (n.used(), *at));
        self.notes.into_iter().map(|(_, n)| n).collect()
    }
}

/// From top to bottom in lines, inside a line from left to right; ties keep the order of the file.
fn reading_order(mut items: Vec<Item>) -> Vec<Item> {
    items.sort_by(|a, b| a.place.top.total_cmp(&b.place.top));
    let mut line = 0u32;
    let mut line_top = f64::NEG_INFINITY;
    let mut keyed: Vec<(u32, Item)> = Vec::with_capacity(items.len());
    for it in items {
        if it.place.top - line_top > LINE_PX {
            line += 1;
            line_top = it.place.top;
        }
        keyed.push((line, it));
    }
    keyed.sort_by(|(a, x), (b, y)| a.cmp(b).then(x.place.left.total_cmp(&y.place.left)));
    keyed.into_iter().map(|(_, it)| it).collect()
}

// ---------------------------------------------------------------- alt text

/// What Excel itself writes into the alt text, in the languages of the app (lower case)
const MADE_BY_EXCEL: [&str; 8] = [
    "description automatically generated",
    "ai-generated content",
    "描述已自动生成",
    "已自动生成说明",
    "自动生成的说明",
    "ai 生成的内容",
    "自動的に生成された説明",
    "によって生成されたコンテンツ",
];
const PICTURE_ENDINGS: [&str; 12] = [
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".tif", ".tiff", ".emf", ".wmf",
    ".heic",
];

/// The alt text of a picture: one line, at most [`MAX_ALT`] characters; dropped when it is only what a tool writes by
/// itself, and when it is a file name or a path (private folder names).
fn clean_alt(s: &str) -> String {
    let one = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let low = one.to_lowercase();
    let name = low.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ');
    let by_tool = matches!(name, "picture" | "image" | "图片" | "図")
        || low.ends_with("automatically generated")
        || MADE_BY_EXCEL.iter().any(|m| low.contains(m));
    let path = low.contains(":\\")
        || low.contains(":/")
        || low.starts_with("\\\\")
        || low.starts_with('/')
        || low.starts_with("~/")
        || low.starts_with("file:")
        || PICTURE_ENDINGS.iter().any(|e| low.ends_with(e));
    if by_tool || path {
        return String::new();
    }
    if one.chars().count() > MAX_ALT {
        // Looked at again, so that the text of a downloaded bank comes out the same when it is imported
        return clean_alt(&one.chars().take(MAX_ALT).collect::<String>());
    }
    one
}

// ---------------------------------------------------------------- format and size

fn be16(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(*b.get(at)?) << 8 | u32::from(*b.get(at + 1)?))
}

fn le16(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from(*b.get(at)?) | u32::from(*b.get(at + 1)?) << 8)
}

/// Type by the first bytes (never the file name), width and height from the header; nothing is decoded.
fn image_size(b: &[u8]) -> Result<(&'static str, u32, u32), &'static str> {
    let (mime, size) = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        let be32 = |at: usize| Some(be16(b, at)? << 16 | be16(b, at + 2)?);
        let header = b.get(12..16) == Some(b"IHDR");
        ("image/png", be32(16).zip(be32(20)).filter(|_| header))
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        ("image/gif", le16(b, 6).zip(le16(b, 8)))
    } else if b.starts_with(&[0xff, 0xd8, 0xff]) {
        ("image/jpeg", jpeg_size(b))
    } else {
        return Err("format");
    };
    let (w, h) = size.ok_or("broken")?;
    if !SIDE.contains(&w) || !SIDE.contains(&h) || w * h > MAX_PIXELS {
        return Err("pixels");
    }
    Ok((mime, w, h))
}

/// Walks the JPEG segments to the frame header (SOF).
fn jpeg_size(b: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2usize;
    let mut turned = false;
    loop {
        // Fill bytes before a marker
        while *b.get(at)? == 0xff && *b.get(at + 1)? == 0xff {
            at += 1;
        }
        if *b.get(at)? != 0xff {
            return None;
        }
        let marker = *b.get(at + 1)?;
        if marker == 0x01 || (0xd0..=0xd8).contains(&marker) {
            at += 2;
            continue;
        }
        let len = usize::try_from(be16(b, at + 2)?).ok()?;
        if len < 2 || marker == 0xda || marker == 0xd9 {
            return None;
        }
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) {
            let (h, w) = (be16(b, at + 5)?, be16(b, at + 7)?);
            return Some(if turned { (h, w) } else { (w, h) });
        }
        if marker == 0xe1 {
            turned = turned || exif_turned(b.get(at + 4..at + 2 + len)?).unwrap_or(false);
        }
        at += 2 + len;
    }
}

/// EXIF orientation 5-8: browsers show the picture turned by 90 degrees, so width and height change places.
fn exif_turned(segment: &[u8]) -> Option<bool> {
    let t = segment.strip_prefix(b"Exif\0\0")?;
    let little = t.starts_with(b"II");
    let word = |at: usize| if little { le16(t, at) } else { be16(t, at) };
    // The low half of the 32-bit offset is enough: a segment has at most 64 KB
    let ifd = usize::try_from(word(if little { 4 } else { 6 })?).ok()?;
    for i in 0..usize::try_from(word(ifd)?).ok()? {
        let entry = ifd + 2 + i * 12;
        if word(entry)? == 0x0112 {
            return Some((5..=8).contains(&word(entry + 8)?));
        }
    }
    Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_references() {
        assert_eq!(
            rels_name("xl/worksheets/sheet1.xml"),
            "xl/worksheets/_rels/sheet1.xml.rels"
        );
        assert_eq!(rels_name("a.xml"), "_rels/a.xml.rels");
        assert_eq!(cell_ref("$F$12"), Some((12, 5)));
        assert_eq!(cell_ref("AA3"), Some((3, 26)));
        assert_eq!(cell_ref("12"), Some((12, -1)));
        assert_eq!(cell_ref("F"), None);
        assert_eq!(cell_name(12, 4), "E12");
        assert_eq!(cell_name(3, 25), "Z3");
        assert_eq!(cell_name(3, 26), "AA3");
        assert_eq!(cell_name(1, 16_383), "XFD1");
    }

    #[test]
    fn alt_texts_made_by_tools_are_dropped() {
        for made in [
            "Picture",
            "Picture 12",
            "图片 3",
            "C:\\a\\b.PNG",
            "\\\\server\\share\\drawing",
            "Copy of C:\\Users\\someone\\drawing",
            "C:/Users/someone/drawing",
            "/Users/someone/Desktop/drawing",
            "~/drawing",
            "https://example.com/drawing",
            "diagram.jpeg",
            "A diagram of a network Description automatically generated",
            "A close-up of a sign\n\nDescription automatically generated with medium confidence",
            "A diagram.\n\nAI-generated content may be incorrect.",
            "图示 描述已自动生成",
            "ダイアグラム 自動的に生成された説明",
        ] {
            assert_eq!(clean_alt(made), "", "{made}");
        }
        assert_eq!(clean_alt("  two\n lines "), "two lines");
        assert_eq!(
            clean_alt("Keys are automatically generated by the oven"),
            "Keys are automatically generated by the oven"
        );
        assert_eq!(clean_alt("密钥自动生成的流程"), "密钥自动生成的流程");
        assert_eq!(clean_alt(&"图".repeat(301)).chars().count(), 300);
        let cut = clean_alt(&format!("{} b", "a".repeat(299)));
        assert_eq!((cut.len(), clean_alt(&cut)), (299, cut.clone()));
    }

    #[test]
    fn sizes_come_from_the_header() {
        let gif = |w: u16, h: u16| {
            let mut b = b"GIF89a".to_vec();
            b.extend(w.to_le_bytes());
            b.extend(h.to_le_bytes());
            b
        };
        assert_eq!(image_size(&gif(640, 200)), Ok(("image/gif", 640, 200)));
        assert_eq!(image_size(&gif(16, 5000)), Ok(("image/gif", 16, 5000)));
        assert_eq!(image_size(&gif(15, 200)), Err("pixels"));
        assert_eq!(image_size(&gif(5001, 200)), Err("pixels"));
        assert_eq!(image_size(&gif(4000, 2500)), Ok(("image/gif", 4000, 2500)));
        assert_eq!(image_size(&gif(4001, 2500)), Err("pixels"));
        assert_eq!(image_size(b"GIF89a"), Err("broken"));
        assert_eq!(
            image_size(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0"),
            Err("broken")
        );
        assert_eq!(image_size(b"RIFF\0\0\0\0WEBPVP8 "), Err("format"));
        assert_eq!(image_size(b"<svg/>"), Err("format"));
        assert_eq!(image_size(b""), Err("format"));
    }

    #[test]
    fn a_jpeg_turned_by_exif_changes_places() {
        let jpeg = |orientation: Option<(u16, bool)>| {
            let mut b = vec![0xff, 0xd8];
            if let Some((o, little)) = orientation {
                let w = |v: u16| {
                    if little {
                        v.to_le_bytes()
                    } else {
                        v.to_be_bytes()
                    }
                };
                let mut t = if little {
                    b"II".to_vec()
                } else {
                    b"MM".to_vec()
                };
                t.extend(w(42));
                t.extend(if little { [8, 0, 0, 0] } else { [0, 0, 0, 8] });
                t.extend(w(1));
                t.extend(w(0x0112));
                t.extend(w(3));
                t.extend(if little { [1, 0, 0, 0] } else { [0, 0, 0, 1] });
                t.extend(w(o));
                t.extend([0, 0]);
                b.extend([0xff, 0xe1]);
                b.extend(u16::try_from(t.len() + 8).expect("short").to_be_bytes());
                b.extend(b"Exif\0\0");
                b.extend(t);
            }
            // A fill byte, then the frame header: 300 high, 700 wide
            b.extend([0xff, 0xff, 0xc2, 0, 17, 8, 0x01, 0x2c, 0x02, 0xbc]);
            b
        };
        assert_eq!(image_size(&jpeg(None)), Ok(("image/jpeg", 700, 300)));
        for little in [true, false] {
            assert_eq!(
                image_size(&jpeg(Some((1, little)))),
                Ok(("image/jpeg", 700, 300))
            );
            assert_eq!(
                image_size(&jpeg(Some((6, little)))),
                Ok(("image/jpeg", 300, 700))
            );
        }
        assert_eq!(image_size(&[0xff, 0xd8, 0xff, 0xda, 0, 2]), Err("broken"));
        assert_eq!(image_size(&[0xff, 0xd8, 0xff]), Err("broken"));
    }
}
