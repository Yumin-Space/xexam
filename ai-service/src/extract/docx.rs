//! DOCX (IX-3): the main part (usually `word/document.xml`) with its numbering and styles. A paragraph is one block; tables
//! give one block per row; tracked deletions, moved-away text, readings above characters, field codes and everything in an
//! `mc:Fallback` are skipped; the option letters and numbers Word makes (list numbering) are written out in front of the
//! text, because they are not in the text itself. Raised and lowered text and equations are written in one line (`2^10`,
//! `1/2`), Wingdings ticks as ✓ and ✗. When the formatting alone sets some choices apart (highlighted, coloured, bold,
//! underlined), they get a ✓.
use super::script::{group, Script, Vert};
use super::xmlx::{walk, Ev, Tag, XmlBudget};
use super::zipx::{main_or, read_rels, ZipPkg};
use super::{join_cells, Collector, Doc, ExtractError, FileKind, Limits, FORMAT_TICK};
use std::collections::HashMap;

#[derive(Debug, Clone)]
struct Level {
    start: u32,
    fmt: String,
    text: String,
}

impl Default for Level {
    fn default() -> Level {
        Level {
            start: 1,
            fmt: "decimal".into(),
            text: String::new(),
        }
    }
}

/// What a list changes about a level of its abstract numbering (`w:lvlOverride`).
#[derive(Debug, Default)]
struct LevelOverride {
    start: Option<u32>,
    level: Option<Level>,
}

#[derive(Debug, Default)]
struct Numbering {
    /// numId → abstractNumId
    nums: HashMap<String, String>,
    /// abstractNumId → levels by `ilvl`
    abstracts: HashMap<String, Vec<Level>>,
    /// (numId, `ilvl`) → the list's own changes
    overrides: HashMap<(String, usize), LevelOverride>,
}

impl Numbering {
    /// Level `l` of the list `num`: its own one, else the abstract one, with its own start number.
    fn level(&self, num: &str, l: usize) -> Level {
        let own = self.overrides.get(&(num.to_string(), l));
        let mut level = own
            .and_then(|o| o.level.clone())
            .or_else(|| {
                let levels = self.nums.get(num).and_then(|a| self.abstracts.get(a));
                levels.and_then(|v| v.get(l)).cloned()
            })
            .unwrap_or_default();
        if let Some(start) = own.and_then(|o| o.start) {
            level.start = start;
        }
        level
    }
}

fn parse_numbering(
    bytes: &[u8],
    limits: &Limits,
    budget: &mut XmlBudget,
) -> Result<Numbering, ExtractError> {
    let mut n = Numbering::default();
    let mut cur_abs: Option<String> = None;
    let mut cur_lvl: Option<usize> = None;
    let mut cur_num: Option<String> = None;
    // (numId, ilvl) of the open w:lvlOverride
    let mut cur_over: Option<(String, usize)> = None;
    walk(bytes, limits, budget, |e| {
        match e {
            Ev::Start(t) => match t.name.as_str() {
                "abstractNum" => {
                    cur_abs = t.attr("abstractNumId").map(str::to_string);
                    if let Some(id) = &cur_abs {
                        n.abstracts.entry(id.clone()).or_default();
                    }
                }
                "lvl" => {
                    cur_lvl = t.attr("ilvl").and_then(|s| s.parse::<usize>().ok());
                    if let (Some(id), Some(l)) = (&cur_abs, cur_lvl) {
                        if l < 9 {
                            let v = n.abstracts.entry(id.clone()).or_default();
                            while v.len() <= l {
                                v.push(Level::default());
                            }
                        }
                    }
                    if let Some(key) = &cur_over {
                        n.overrides.entry(key.clone()).or_default().level = Some(Level::default());
                    }
                }
                "lvlOverride" => {
                    let l = t.attr("ilvl").and_then(|s| s.parse::<usize>().ok());
                    cur_over = cur_num.clone().zip(l.filter(|l| *l < 9));
                }
                "startOverride" => {
                    if let (Some(key), Some(v)) = (&cur_over, t.attr("val")) {
                        n.overrides.entry(key.clone()).or_default().start = v.parse().ok();
                    }
                }
                "start" | "numFmt" | "lvlText" => {
                    if let Some(val) = t.attr("val") {
                        let own = cur_over.as_ref().and_then(|k| n.overrides.get_mut(k));
                        let level = match (&cur_abs, cur_lvl) {
                            (Some(id), Some(l)) => {
                                n.abstracts.get_mut(id).and_then(|v| v.get_mut(l))
                            }
                            _ => own.and_then(|o| o.level.as_mut()),
                        };
                        if let Some(lv) = level {
                            match t.name.as_str() {
                                "start" => lv.start = val.parse().unwrap_or(1),
                                "numFmt" => lv.fmt = val.to_string(),
                                _ => lv.text = val.to_string(),
                            }
                        }
                    }
                }
                "num" => cur_num = t.attr("numId").map(str::to_string),
                "abstractNumId" if cur_num.is_some() && cur_abs.is_none() => {
                    if let (Some(num), Some(a)) = (&cur_num, t.attr("val")) {
                        n.nums.insert(num.clone(), a.to_string());
                    }
                }
                _ => {}
            },
            Ev::End(name) => match name {
                "abstractNum" => {
                    cur_abs = None;
                    cur_lvl = None;
                }
                "lvl" => cur_lvl = None,
                "lvlOverride" => cur_over = None,
                "num" => {
                    cur_num = None;
                    cur_over = None;
                }
                _ => {}
            },
            Ev::Text(_) => {}
        }
        Ok(())
    })?;
    Ok(n)
}

/// style id → (basedOn, numId, ilvl)
type StyleMap = HashMap<String, (Option<String>, Option<String>, Option<usize>)>;

fn parse_styles(
    bytes: &[u8],
    limits: &Limits,
    budget: &mut XmlBudget,
) -> Result<StyleMap, ExtractError> {
    let mut map: StyleMap = HashMap::new();
    let mut cur: Option<String> = None;
    walk(bytes, limits, budget, |e| {
        match e {
            Ev::Start(t) => match t.name.as_str() {
                "style" => {
                    cur = t.attr("styleId").map(str::to_string);
                    if let Some(id) = &cur {
                        map.entry(id.clone()).or_default();
                    }
                }
                "basedOn" => {
                    if let (Some(id), Some(v)) = (&cur, t.attr("val")) {
                        if let Some(s) = map.get_mut(id) {
                            s.0 = Some(v.to_string());
                        }
                    }
                }
                "numId" => {
                    if let (Some(id), Some(v)) = (&cur, t.attr("val")) {
                        if let Some(s) = map.get_mut(id) {
                            s.1 = Some(v.to_string());
                        }
                    }
                }
                "ilvl" => {
                    if let (Some(id), Some(v)) = (&cur, t.attr("val")) {
                        if let Some(s) = map.get_mut(id) {
                            s.2 = v.parse().ok();
                        }
                    }
                }
                _ => {}
            },
            Ev::End("style") => cur = None,
            _ => {}
        }
        Ok(())
    })?;
    Ok(map)
}

/// The numbering of a style, following `basedOn` at most 10 steps.
fn style_num(styles: &StyleMap, style: &str) -> Option<(String, usize)> {
    let mut id = style.to_string();
    for _ in 0..10 {
        let s = styles.get(&id)?;
        if let Some(num) = &s.1 {
            return Some((num.clone(), s.2.unwrap_or(0)));
        }
        id = s.0.clone()?;
    }
    None
}

// —— number formats ——————————————————————————————————————————————————————————————————————————————————————————————————

fn letters(mut n: u32, upper: bool) -> String {
    let mut out = Vec::new();
    while n > 0 {
        n -= 1;
        out.push((b'a' + (n % 26) as u8) as char);
        n /= 26;
    }
    out.reverse();
    let s: String = out.into_iter().collect();
    if upper {
        s.to_ascii_uppercase()
    } else {
        s
    }
}

fn roman(mut n: u32, upper: bool) -> String {
    const T: [(u32, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    if n == 0 || n >= 4000 {
        return n.to_string();
    }
    let mut s = String::new();
    for (v, r) in T {
        while n >= v {
            s.push_str(r);
            n -= v;
        }
    }
    if upper {
        s.to_ascii_uppercase()
    } else {
        s
    }
}

fn chinese(n: u32) -> String {
    const D: [&str; 10] = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
    match n {
        0 => "零".into(),
        1..=9 => D[n as usize].into(),
        10 => "十".into(),
        11..=19 => format!("十{}", D[(n % 10) as usize]),
        20..=99 => {
            let t = D[(n / 10) as usize];
            if n.is_multiple_of(10) {
                format!("{t}十")
            } else {
                format!("{t}十{}", D[(n % 10) as usize])
            }
        }
        _ => n.to_string(),
    }
}

const AIUEO: &str =
    "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
const IROHA: &str = "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス";

fn nth_char(s: &str, n: u32) -> Option<char> {
    s.chars().nth(n.checked_sub(1)? as usize)
}

fn format_counter(fmt: &str, n: u32) -> String {
    match fmt {
        "decimalZero" => format!("{n:02}"),
        "upperLetter" => letters(n, true),
        "lowerLetter" => letters(n, false),
        "upperRoman" => roman(n, true),
        "lowerRoman" => roman(n, false),
        "decimalEnclosedCircle" => match n {
            1..=20 => {
                char::from_u32(0x2460 + n - 1).map_or_else(|| n.to_string(), |c| c.to_string())
            }
            _ => n.to_string(),
        },
        "chineseCounting" | "chineseCountingThousand" | "ideographTraditional" => chinese(n),
        "aiueoFullWidth" => nth_char(AIUEO, n).map_or_else(|| n.to_string(), |c| c.to_string()),
        "iroha" => nth_char(IROHA, n).map_or_else(|| n.to_string(), |c| c.to_string()),
        _ => n.to_string(),
    }
}

/// Per-`numId` counters by level.
#[derive(Default)]
struct Counters {
    by_num: HashMap<String, [Option<u32>; 9]>,
}

impl Counters {
    /// Advances the counter of `ilvl` (deeper levels reset) and writes the prefix of the level.
    fn prefix(&mut self, num: &str, ilvl: usize, numbering: &Numbering) -> String {
        if num == "0" || ilvl > 8 {
            return String::new();
        }
        let level_of = |l: usize| numbering.level(num, l);
        let c = self.by_num.entry(num.to_string()).or_default();
        let lv = level_of(ilvl);
        c[ilvl] = Some(match c[ilvl] {
            Some(n) => n + 1,
            None => lv.start,
        });
        for d in c.iter_mut().skip(ilvl + 1) {
            *d = None;
        }
        if lv.fmt == "none" {
            return String::new();
        }
        if lv.fmt == "bullet" {
            return "•".to_string();
        }
        let template = if lv.text.is_empty() {
            format!("%{}.", ilvl + 1)
        } else {
            lv.text.clone()
        };
        let mut out = String::new();
        let mut chars = template.chars().peekable();
        while let Some(ch) = chars.next() {
            if ch == '%' {
                if let Some(d) = chars.peek().and_then(|c| c.to_digit(10)) {
                    chars.next();
                    let l = (d as usize).saturating_sub(1).min(8);
                    let n = c[l].unwrap_or_else(|| level_of(l).start);
                    out.push_str(&format_counter(&level_of(l).fmt, n));
                    continue;
                }
            }
            out.push(ch);
        }
        out
    }
}

// —— document ————————————————————————————————————————————————————————————————————————————————————————————————————————

#[derive(Default)]
struct Para {
    text: String,
    script: Script,
    style: Option<String>,
    num: Option<(String, usize)>,
    in_ppr: bool,
    /// The formatting every run with an option's text has in common (`None` before the first one)
    common: Option<Look>,
}

/// Formatting that may set the right choice apart: highlighted or shaded, coloured, bold, underlined.
type Look = [bool; 4];

/// The run being read.
#[derive(Default)]
struct Run {
    text: String,
    vert: Option<Vert>,
    look: Look,
}

/// An open element of an equation.
enum Math {
    /// numerator, denominator, raised, lowered or root degree: where its text starts
    Part(usize),
    /// a root: where it starts, its degree
    Root(usize, String),
    /// brackets: where they start, the opening, closing and separating sign, the parts read
    Brackets(usize, [String; 3], usize),
    /// `m:e`, an ordinary part
    Body,
}

/// The tick or cross a Wingdings character shows.
fn symbol(font: &str, code: &str) -> Option<char> {
    let code = u32::from_str_radix(code, 16).ok()? & 0xFF;
    Some(match (font, code) {
        ("Wingdings", 0xFC) | ("Wingdings 2", 0x50) => '✓',
        ("Wingdings", 0xFB) | ("Wingdings 2", 0x4F) => '✗',
        ("Wingdings", 0xFE) | ("Wingdings 2", 0x52) => '☑',
        ("Wingdings", 0xFD) | ("Wingdings 2", 0x51 | 0x53) => '☒',
        ("Wingdings", 0xA8 | 0x6F) | ("Wingdings 2", 0xA3) => '☐',
        _ => return None,
    })
}

const TICKS: [char; 6] = ['✓', '✔', '√', '☑', '✗', '☒'];

/// The 0-based letter an option line starts with (`B. …`, `(b) …`), and the byte where its text starts.
fn option_letter(line: &str) -> Option<(u8, usize)> {
    let open = line.starts_with(['(', '（']);
    let mut chars = line.char_indices().skip(usize::from(open));
    let c = chars.next()?.1;
    let (at, sep) = chars.next()?;
    let letter = match c {
        'A'..='H' => c as u8 - b'A',
        'a'..='h' => c as u8 - b'a',
        'Ａ'..='Ｈ' => (c as u32 - 'Ａ' as u32) as u8,
        _ => return None,
    };
    matches!(sep, '.' | '．' | '、' | ')' | '）' | ':' | '：')
        .then_some((letter, at + sep.len_utf8()))
}

/// The parts of an `RRGGBB` colour; `None` for `auto` and the like.
fn rgb(hex: &str) -> Option<[u8; 3]> {
    let part = |i: usize| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok();
    (hex.len() == 6).then_some([part(0)?, part(2)?, part(4)?])
}

/// A text colour that is meant to be seen: not black, nor the greys and near-black tones of text pasted from a page.
fn is_signal_color(hex: &str) -> bool {
    rgb(hex).is_some_and(|c| {
        let (min, max) = (c.iter().min().copied(), c.iter().max().copied());
        max >= Some(0x60) && max.zip(min).is_some_and(|(a, b)| a - b >= 0x40)
    })
}

/// A shading that is meant to be seen: not (nearly) white.
fn is_signal_fill(hex: &str) -> bool {
    rgb(hex).is_some_and(|c| c.iter().any(|v| *v < 0xF0))
}

/// Writes a tick behind the options of one question whose whole text looks different from the others. Every kind of
/// formatting that separates them must agree, options that all look alike get none, and the ones set apart are at most
/// half of them.
fn tick_options(options: Vec<(String, Look)>) -> Vec<String> {
    let mut marked: Option<Vec<bool>> = None;
    let mut agree = !options.iter().any(|(t, _)| t.contains(TICKS));
    for k in 0..4 {
        let has: Vec<bool> = options.iter().map(|(_, look)| look[k]).collect();
        if has.contains(&true) && has.contains(&false) {
            agree &= marked.as_ref().is_none_or(|m| *m == has);
            marked = Some(has);
        }
    }
    let few = |m: &Vec<bool>| m.iter().filter(|x| **x).count() * 2 <= m.len();
    let marked = marked.filter(|m| agree && few(m)).unwrap_or_default();
    let ticks = marked.into_iter().chain(std::iter::repeat(false));
    options
        .into_iter()
        .zip(ticks)
        .map(|((t, _), tick)| {
            if tick {
                format!("{t} {FORMAT_TICK}")
            } else {
                t
            }
        })
        .collect()
}

#[derive(Default)]
struct Table {
    rows: Vec<Vec<String>>,
    cell: Vec<String>,
    in_row: bool,
}

struct State<'a> {
    numbering: &'a Numbering,
    styles: &'a StyleMap,
    counters: Counters,
    paras: Vec<Para>,
    /// a text box inside a run holds paragraphs with runs of their own
    runs: Vec<Run>,
    /// > 0 while inside an equation
    in_math: usize,
    math: Vec<Math>,
    /// the sign of an n-ary operator whose properties are being read
    nary: Option<String>,
    /// the option paragraphs of the question being read, with their formatting
    options: Vec<(String, Look)>,
    tables: Vec<Table>,
    /// > 0 while inside a deleted run / field code / skipped alternative
    skip: usize,
    /// text goes only into `w:t` elements
    in_t: bool,
    /// per `mc:AlternateContent`: the first `mc:Choice` has been read
    choice_seen: Vec<bool>,
    /// per `mc:Choice` / `mc:Fallback` start: whether it is skipped (so End knows)
    alt_stack: Vec<bool>,
    out: Vec<String>,
}

impl State<'_> {
    fn start(&mut self, t: &Tag) {
        match t.name.as_str() {
            "AlternateContent" => self.choice_seen.push(false),
            "Choice" => {
                let skipped = match self.choice_seen.last_mut() {
                    Some(seen) if *seen => true,
                    Some(seen) => {
                        *seen = true;
                        false
                    }
                    None => false,
                };
                self.alt_stack.push(skipped);
                if skipped {
                    self.skip += 1;
                }
            }
            "Fallback" => {
                self.alt_stack.push(true);
                self.skip += 1;
            }
            "del" | "moveFrom" | "rt" | "delText" | "instrText" | "footnoteReference"
            | "commentReference" => {
                self.skip += 1;
            }
            "oMath" => {
                self.in_math += 1;
                self.close_script();
            }
            name if self.in_math > 0 && self.skip == 0 && self.math_start(name, t) => {}
            "r" => self.runs.push(Run::default()),
            "vertAlign" | "highlight" | "shd" | "color" | "b" | "u"
                if !self.paras.last().is_some_and(|p| p.in_ppr) =>
            {
                self.run_format(t);
            }
            "sym" if self.skip == 0 => {
                let sign = symbol(t.attr("font").unwrap_or(""), t.attr("char").unwrap_or(""));
                if let Some(c) = sign {
                    self.push_text(c.encode_utf8(&mut [0; 4]));
                }
            }
            "tbl" => self.tables.push(Table::default()),
            "tr" => {
                if self.tables.len() == 1 {
                    let tb = &mut self.tables[0];
                    tb.in_row = true;
                    tb.rows.push(Vec::new());
                }
            }
            "tc" => {
                if self.tables.len() == 1 {
                    self.tables[0].cell.clear();
                }
            }
            "p" => self.paras.push(Para::default()),
            "pPr" => {
                if let Some(p) = self.paras.last_mut() {
                    p.in_ppr = true;
                }
            }
            "pStyle" => {
                if let (Some(p), Some(v)) = (self.paras.last_mut(), t.attr("val")) {
                    if p.in_ppr {
                        p.style = Some(v.to_string());
                    }
                }
            }
            "numId" => {
                if let (Some(p), Some(v)) = (self.paras.last_mut(), t.attr("val")) {
                    if p.in_ppr && self.skip == 0 {
                        let lvl = p.num.as_ref().map_or(0, |(_, l)| *l);
                        p.num = Some((v.to_string(), lvl));
                    }
                }
            }
            "ilvl" => {
                if let (Some(p), Some(v)) = (self.paras.last_mut(), t.attr("val")) {
                    if p.in_ppr {
                        let id = p.num.as_ref().map_or(String::new(), |(i, _)| i.clone());
                        p.num = Some((id, v.parse().unwrap_or(0)));
                    }
                }
            }
            "t" => self.in_t = true,
            "tab" if self.skip == 0 => self.push_text("\t"),
            "br" | "cr" if self.skip == 0 => self.push_text("\n"),
            "noBreakHyphen" if self.skip == 0 => self.push_text("-"),
            _ => {}
        }
    }

    fn push_text(&mut self, s: &str) {
        match (self.runs.last_mut(), self.paras.last_mut()) {
            // the text of an equation goes straight in: its parts are written around it
            (Some(r), _) if self.in_math == 0 => r.text.push_str(s),
            (_, Some(p)) => p.text.push_str(s),
            _ => {}
        }
    }

    fn close_script(&mut self) {
        if let Some(p) = self.paras.last_mut() {
            p.script.close(&mut p.text, None);
        }
    }

    fn run_format(&mut self, t: &Tag) {
        let Some(r) = self.runs.last_mut() else {
            return;
        };
        let val = t.attr("val").unwrap_or("");
        match t.name.as_str() {
            "vertAlign" => r.vert = Vert::parse(Some(val)),
            "highlight" => r.look[0] |= !matches!(val, "none" | "white"),
            "shd" => r.look[0] |= is_signal_fill(t.attr("fill").unwrap_or("auto")),
            "color" => r.look[1] = is_signal_color(val),
            "b" => r.look[2] = !matches!(val, "0" | "false" | "off"),
            _ => r.look[3] = !matches!(val, "none" | ""),
        }
    }

    fn end_run(&mut self) {
        let (Some(r), Some(p)) = (self.runs.pop(), self.paras.last_mut()) else {
            return;
        };
        // spaces and an option letter typed on its own say nothing about the option's text
        let t = r.text.trim();
        let label = option_letter(t).is_some_and(|(_, at)| at == t.len())
            || (p.text.trim().is_empty() && t.chars().count() == 1);
        if t.chars().any(char::is_alphanumeric) && !label {
            p.common = Some(match p.common {
                None => r.look,
                Some(c) => std::array::from_fn(|k| c[k] && r.look[k]),
            });
        }
        p.script.push(&mut p.text, r.vert, &r.text);
    }

    /// The start of an element of an equation; `false` when it is none of interest.
    fn math_start(&mut self, name: &str, t: &Tag) -> bool {
        let at = self.paras.last().map_or(0, |p| p.text.len());
        let val = || t.attr("val").unwrap_or("").to_string();
        match name {
            "num" | "den" | "sup" | "sub" | "deg" => self.math.push(Math::Part(at)),
            "rad" => self.math.push(Math::Root(at, String::new())),
            "d" => {
                let signs = ["(", ")", "|"].map(String::from);
                self.math.push(Math::Brackets(at, signs, 0));
            }
            "begChr" | "endChr" | "sepChr" => {
                if let Some(Math::Brackets(_, signs, _)) = self.math.last_mut() {
                    let k = match name {
                        "begChr" => 0,
                        "endChr" => 1,
                        _ => 2,
                    };
                    signs[k] = val();
                }
            }
            "e" => {
                let mut sep = None;
                if let Some(Math::Brackets(_, signs, parts)) = self.math.last_mut() {
                    sep = (*parts > 0).then(|| signs[2].clone());
                    *parts += 1;
                }
                if let Some(s) = sep {
                    self.push_text(&s);
                }
                self.math.push(Math::Body);
            }
            "naryPr" => self.nary = Some("∫".to_string()),
            "chr" => {
                if self.nary.is_some() {
                    self.nary = Some(val());
                }
            }
            _ => return false,
        }
        true
    }

    /// The end of an element [`State::math_start`] opened; `false` for any other.
    fn math_end(&mut self, name: &str) -> bool {
        match name {
            "num" | "den" | "sup" | "sub" | "deg" | "rad" | "d" | "e" => {}
            "naryPr" => {
                let sign = self.nary.take().unwrap_or_default();
                self.push_text(&sign);
                return true;
            }
            "begChr" | "endChr" | "sepChr" | "chr" => return true,
            _ => return false,
        }
        let (Some(open), Some(p)) = (self.math.pop(), self.paras.last_mut()) else {
            return true;
        };
        let text = &mut p.text;
        match open {
            Math::Part(at) => {
                let s = text.split_off(at.min(text.len())).trim().to_string();
                match name {
                    // `2` + 1/2 must not become `21/2`
                    "num" if text.ends_with(char::is_alphanumeric) => {
                        text.push_str(&format!(" {}/", group(&s)));
                    }
                    "num" => text.push_str(&format!("{}/", group(&s))),
                    "den" => text.push_str(&group(&s)),
                    "deg" => {
                        if let Some(Math::Root(_, degree)) = self.math.last_mut() {
                            *degree = s;
                        }
                    }
                    _ if s.is_empty() => {}
                    "sup" => text.push_str(&format!("^{}", group(&s))),
                    _ => text.push_str(&format!("_{}", group(&s))),
                }
            }
            Math::Root(at, degree) => {
                let s = text.split_off(at.min(text.len()));
                text.push_str(&if degree.is_empty() {
                    format!("√({s})")
                } else {
                    format!("({s})^(1/{degree})")
                });
            }
            Math::Brackets(at, signs, _) => {
                let s = text.split_off(at.min(text.len()));
                text.push_str(&format!("{}{s}{}", signs[0], signs[1]));
            }
            Math::Body => {}
        }
        true
    }

    fn end(&mut self, name: &str) {
        match name {
            "AlternateContent" => {
                self.choice_seen.pop();
            }
            "Choice" | "Fallback" => {
                if self.alt_stack.pop() == Some(true) {
                    self.skip = self.skip.saturating_sub(1);
                }
            }
            "del" | "moveFrom" | "rt" | "delText" | "instrText" | "footnoteReference"
            | "commentReference" => {
                self.skip = self.skip.saturating_sub(1);
            }
            "oMath" => {
                self.in_math = self.in_math.saturating_sub(1);
                if self.in_math == 0 {
                    self.math.clear();
                }
            }
            name if self.in_math > 0 && self.skip == 0 && self.math_end(name) => {}
            "r" => self.end_run(),
            "t" => self.in_t = false,
            "pPr" => {
                if let Some(p) = self.paras.last_mut() {
                    p.in_ppr = false;
                }
            }
            "p" => self.end_paragraph(),
            "tc" => {
                if self.tables.len() == 1 {
                    let tb = &mut self.tables[0];
                    let cell = tb.cell.join(" / ");
                    if let Some(row) = tb.rows.last_mut() {
                        row.push(cell);
                    }
                    tb.cell.clear();
                }
            }
            "tr" => {
                if self.tables.len() == 1 {
                    let tb = &mut self.tables[0];
                    tb.in_row = false;
                    let line = tb.rows.pop().and_then(|row| join_cells(&row));
                    self.flush_options();
                    self.out.extend(line);
                }
            }
            "tbl" => {
                self.tables.pop();
            }
            _ => {}
        }
    }

    fn end_paragraph(&mut self) {
        let Some(mut p) = self.paras.pop() else {
            return;
        };
        p.script.close(&mut p.text, None);
        // the number of a list paragraph (own numPr, else its style's)
        let num = p
            .num
            .clone()
            .filter(|(id, _)| !id.is_empty())
            .or_else(|| p.style.as_deref().and_then(|s| style_num(self.styles, s)));
        let prefix = match &num {
            Some((id, lvl)) => self.counters.prefix(id, *lvl, self.numbering),
            None => String::new(),
        };
        let text = p.text.trim();
        if text.is_empty() {
            return;
        }
        let line = if prefix.is_empty() {
            text.to_string()
        } else {
            format!("{prefix} {text}")
        };
        // inside a table (any depth) the paragraph belongs to the outermost cell
        if let Some(tb) = self.tables.first_mut() {
            tb.cell.push(line);
            return;
        }
        // options wait for the last one of their question: only together do they show which one looks different
        match option_letter(&line) {
            Some((n, at)) if at < line.len() => {
                if usize::from(n) != self.options.len() {
                    self.flush_options();
                }
                self.options.push((line, p.common.unwrap_or_default()));
            }
            _ => {
                self.flush_options();
                self.out.push(line);
            }
        }
    }

    fn flush_options(&mut self) {
        self.out
            .extend(tick_options(std::mem::take(&mut self.options)));
    }
}

pub fn extract(bytes: &[u8], limits: &Limits) -> Result<Doc, ExtractError> {
    let mut pkg = ZipPkg::open(bytes, limits)?;
    let mut budget = XmlBudget::default();
    let main = main_or(&mut pkg, "word/document.xml", limits, &mut budget)?;
    // damaged relationships are no reason to refuse the file: the usual names are left
    let rels = read_rels(&mut pkg, &main, limits, &mut budget).unwrap_or_default();
    let part = |pkg: &ZipPkg<'_>, kind: &str, usual: &str| {
        rels.iter()
            .find(|r| r.kind.ends_with(kind))
            .and_then(|r| r.target.clone())
            .filter(|t| pkg.has(t))
            .unwrap_or_else(|| usual.to_string())
    };
    let numbering_part = part(&pkg, "/numbering", "word/numbering.xml");
    let styles_part = part(&pkg, "/styles", "word/styles.xml");
    let numbering = match pkg.read(&numbering_part)? {
        Some(b) => parse_numbering(&b, limits, &mut budget)?,
        None => Numbering::default(),
    };
    let styles = match pkg.read(&styles_part)? {
        Some(b) => parse_styles(&b, limits, &mut budget)?,
        None => StyleMap::new(),
    };
    let doc = pkg.read(&main)?.ok_or(ExtractError::Corrupt)?;
    let mut st = State {
        numbering: &numbering,
        styles: &styles,
        counters: Counters::default(),
        paras: Vec::new(),
        runs: Vec::new(),
        in_math: 0,
        math: Vec::new(),
        nary: None,
        options: Vec::new(),
        tables: Vec::new(),
        skip: 0,
        in_t: false,
        choice_seen: Vec::new(),
        alt_stack: Vec::new(),
        out: Vec::new(),
    };
    let mut col = Collector::new(limits.max_chars);
    col.begin("");
    walk(&doc, limits, &mut budget, |e| {
        match e {
            Ev::Start(t) => st.start(t),
            Ev::End(n) => st.end(n),
            Ev::Text(s) => {
                if st.in_t && st.skip == 0 {
                    st.push_text(s);
                }
            }
        }
        for block in st.out.drain(..) {
            col.add(&block)?;
        }
        Ok(())
    })?;
    st.flush_options();
    for block in st.out {
        col.add(&block)?;
    }
    Ok(col.finish(FileKind::Docx, 0, None))
}

#[cfg(test)]
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;
    use crate::extract::testgen::{DocxSpec, Para as P};

    fn read(spec: &DocxSpec) -> Vec<String> {
        let z = crate::extract::testgen::docx(spec);
        let l = Limits {
            min_meaningful: 0,
            ..Limits::default()
        };
        extract(&z, &l).unwrap().sections[0].blocks.clone()
    }

    #[test]
    fn text_tabs_and_breaks() {
        let mut s = DocxSpec::default();
        s.body.push(P::runs(
            "<w:r><w:t>Which tool</w:t><w:tab/><w:t>keeps</w:t><w:br/><w:t>a pot?</w:t></w:r>",
        ));
        let b = read(&s);
        assert_eq!(b, vec!["Which tool\tkeeps\na pot?"]);
    }

    #[test]
    fn tracked_deletions_and_field_codes_are_skipped_insertions_are_read() {
        let mut s = DocxSpec::default();
        s.body.push(P::runs(
            "<w:r><w:t>kept </w:t></w:r><w:del><w:r><w:delText>gone</w:delText><w:t>gone2</w:t></w:r></w:del>\
             <w:ins><w:r><w:t>added </w:t></w:r></w:ins>\
             <w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>end</w:t></w:r>",
        ));
        assert_eq!(read(&s), vec!["kept added end"]);
    }

    #[test]
    fn a_text_box_is_read_once() {
        let mut s = DocxSpec::default();
        s.body.push(P::runs(
            "<w:r><mc:AlternateContent><mc:Choice Requires=\"wps\"><w:drawing><wps:txbx><w:txbxContent>\
             <w:p><w:r><w:t>boxed text</w:t></w:r></w:p></w:txbxContent></wps:txbx></w:drawing></mc:Choice>\
             <mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>boxed text</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback>\
             </mc:AlternateContent></w:r>",
        ));
        s.body.push(P::text("after the box"));
        let b = read(&s);
        assert_eq!(b, vec!["boxed text", "after the box"]);
    }

    #[test]
    fn tables_give_one_block_per_row_with_slashes_between_paragraphs_of_a_cell() {
        let mut s = DocxSpec::default();
        s.body.push(P::raw(
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Q1</w:t></w:r></w:p></w:tc>\
             <w:tc><w:p><w:r><w:t>first</w:t></w:r></w:p><w:p><w:r><w:t>second</w:t></w:r></w:p></w:tc></w:tr>\
             <w:tr><w:tc><w:p><w:r><w:t>Q2</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>",
        ));
        assert_eq!(read(&s), vec!["Q1 | first / second", "Q2"]);
    }

    #[test]
    fn a_nested_table_is_flattened_into_its_cell() {
        let mut s = DocxSpec::default();
        s.body.push(P::raw(
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>outer</w:t></w:r></w:p>\
             <w:tbl><w:tr><w:tc><w:p><w:r><w:t>inner a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>inner b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>\
             </w:tc></w:tr></w:tbl>",
        ));
        assert_eq!(read(&s), vec!["outer / inner a / inner b"]);
    }

    #[test]
    fn decimal_and_letter_lists() {
        let mut s = DocxSpec::default();
        s.numbering = Some(DocxSpec::numbering_xml(&[
            ("1", "0", "decimal", "%1.", 1),
            ("1", "1", "upperLetter", "%2.", 1),
        ]));
        s.body.push(P::numbered("Question one", "1", 0));
        s.body.push(P::numbered("first option", "1", 1));
        s.body.push(P::numbered("second option", "1", 1));
        s.body.push(P::numbered("Question two", "1", 0));
        s.body.push(P::numbered("again first", "1", 1));
        assert_eq!(
            read(&s),
            vec![
                "1. Question one",
                "A. first option",
                "B. second option",
                "2. Question two",
                "A. again first"
            ]
        );
    }

    #[test]
    fn a_list_style_from_styles_xml_and_start_values() {
        let mut s = DocxSpec::default();
        s.numbering = Some(DocxSpec::numbering_xml(&[(
            "5",
            "0",
            "lowerRoman",
            "(%1)",
            3,
        )]));
        s.styles = Some(
            "<w:styles xmlns:w=\"u\"><w:style w:styleId=\"Base\"><w:pPr><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"5\"/></w:numPr></w:pPr></w:style>\
             <w:style w:styleId=\"Child\"><w:basedOn w:val=\"Base\"/></w:style></w:styles>"
                .to_string(),
        );
        s.body.push(P::styled("styled item", "Child"));
        s.body.push(P::styled("next item", "Child"));
        assert_eq!(read(&s), vec!["(iii) styled item", "(iv) next item"]);
    }

    #[test]
    fn east_asian_formats_and_bullets() {
        let mut s = DocxSpec::default();
        s.numbering = Some(DocxSpec::numbering_xml(&[
            ("1", "0", "aiueoFullWidth", "%1)", 1),
            ("2", "0", "chineseCounting", "%1、", 1),
            ("3", "0", "bullet", "o", 1),
            ("4", "0", "decimalEnclosedCircle", "%1", 1),
        ]));
        s.body.push(P::numbered("kana one", "1", 0));
        s.body.push(P::numbered("kana two", "1", 0));
        s.body.push(P::numbered("中文一", "2", 0));
        s.body.push(P::numbered("中文二", "2", 0));
        s.body.push(P::numbered("dot", "3", 0));
        s.body.push(P::numbered("circled", "4", 0));
        assert_eq!(
            read(&s),
            vec![
                "ア) kana one",
                "イ) kana two",
                "一、 中文一",
                "二、 中文二",
                "• dot",
                "① circled"
            ]
        );
    }

    fn one(runs: &str) -> Vec<String> {
        let mut s = DocxSpec::default();
        s.body.push(P::runs(runs));
        read(&s)
    }

    #[test]
    fn moved_text_is_read_once_and_readings_are_left_out() {
        let mut s = DocxSpec::default();
        s.body.push(P::runs(
            "<w:moveFromRangeStart w:id=\"1\"/><w:moveFrom w:id=\"2\"><w:r><w:t>Which tool keeps a pot warm?</w:t></w:r></w:moveFrom><w:moveFromRangeEnd w:id=\"1\"/>",
        ));
        s.body.push(P::text("another paragraph"));
        s.body.push(P::runs(
            "<w:moveTo w:id=\"3\"><w:r><w:t>Which tool keeps a pot warm?</w:t></w:r></w:moveTo>",
        ));
        assert_eq!(
            read(&s),
            vec!["another paragraph", "Which tool keeps a pot warm?"]
        );
        assert_eq!(
            one("<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>おんど</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>温度</w:t></w:r></w:rubyBase></w:ruby></w:r><w:r><w:t>を保つ</w:t></w:r>"),
            vec!["温度を保つ"]
        );
    }

    #[test]
    fn raised_and_lowered_text_is_marked() {
        let sup = |s: &str, v: &str| {
            format!("<w:r><w:rPr><w:vertAlign w:val=\"{v}\"/></w:rPr><w:t>{s}</w:t></w:r>")
        };
        let t = |s: &str| format!("<w:r><w:t>{s}</w:t></w:r>");
        let (up, down) = ("superscript", "subscript");
        assert_eq!(
            one(&[
                t("How many items fit in 2"),
                sup("1", up),
                sup("0", up),
                t(" boxes of 10"),
                sup("3", up),
                t(" pieces?")
            ]
            .concat()),
            vec!["How many items fit in 2^10 boxes of 10^3 pieces?"]
        );
        assert_eq!(
            one(&[t("H"), sup("2", down), t("O")].concat()),
            vec!["H_2O"]
        );
        assert_eq!(
            one(&[t("the 1"), sup("st", up), t(" pot")].concat()),
            vec!["the 1st pot"]
        );
        // a paragraph that ends with the exponent
        assert_eq!(one(&[t("x"), sup("n+1", up)].concat()), vec!["x^(n+1)"]);
    }

    #[test]
    fn equations_are_written_in_one_line() {
        let r = |s: &str| format!("<m:r><m:t>{s}</m:t></m:r>");
        let f =
            |a: &str, b: &str| format!("<m:f><m:fPr/><m:num>{a}</m:num><m:den>{b}</m:den></m:f>");
        let sup = |a: &str, b: &str| format!("<m:sSup><m:e>{a}</m:e><m:sup>{b}</m:sup></m:sSup>");
        let d = |a: &str| format!("<m:d><m:dPr/><m:e>{a}</m:e></m:d>");
        let math = |s: &str| {
            one(&format!("<w:r><w:t xml:space=\"preserve\">Solve </w:t></w:r><m:oMath>{s}</m:oMath><w:r><w:t xml:space=\"preserve\"> now</w:t></w:r>"))
        };
        for (xml, text) in [
            (r("x=") + &f(&r("1"), &r("2")) + &r("+") + &sup(&r("y"), &r("2")), "x=1/2+y^2"),
            (sup(&d(&r("x+1")), &r("2")), "(x+1)^2"),
            (r("x") + &d(&r("y+1")), "x(y+1)"),
            (f(&r("a+b"), &r("10")), "(a+b)/(10)"),
            (r("2") + &f(&r("1"), &r("2")), "2 1/2"),
            ("<m:rad><m:radPr/><m:deg/><m:e>".to_string() + &r("x+1") + "</m:e></m:rad>", "√(x+1)"),
            ("<m:rad><m:deg>".to_string() + &r("3") + "</m:deg><m:e>" + &r("8") + "</m:e></m:rad>", "(8)^(1/3)"),
            (
                "<m:nary><m:naryPr><m:chr m:val=\"∑\"/></m:naryPr><m:sub>".to_string()
                    + &r("i=1") + "</m:sub><m:sup>" + &r("n") + "</m:sup><m:e>" + &r("i") + "</m:e></m:nary>",
                "∑_(i=1)^ni",
            ),
            (
                "<m:d><m:dPr><m:begChr m:val=\"[\"/><m:sepChr m:val=\",\"/><m:endChr m:val=\"]\"/></m:dPr><m:e>".to_string()
                    + &r("0") + "</m:e><m:e>" + &r("1") + "</m:e></m:d>",
                "[0,1]",
            ),
        ] {
            assert_eq!(math(&xml), vec![format!("Solve {text} now")]);
        }
    }

    #[test]
    fn a_list_can_change_its_start_and_its_format() {
        let mut s = DocxSpec::default();
        let levels = "<w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"decimal\"/><w:lvlText w:val=\"%1.\"/></w:lvl>\
                      <w:lvl w:ilvl=\"1\"><w:start w:val=\"1\"/><w:numFmt w:val=\"decimal\"/><w:lvlText w:val=\"%2.\"/></w:lvl>";
        s.numbering = Some(format!(
            "<w:numbering><w:abstractNum w:abstractNumId=\"1\">{levels}</w:abstractNum>\
             <w:num w:numId=\"1\"><w:abstractNumId w:val=\"1\"/><w:lvlOverride w:ilvl=\"0\"><w:startOverride w:val=\"51\"/></w:lvlOverride>\
             <w:lvlOverride w:ilvl=\"1\"><w:lvl w:ilvl=\"1\"><w:start w:val=\"1\"/><w:numFmt w:val=\"upperLetter\"/><w:lvlText w:val=\"%2)\"/></w:lvl></w:lvlOverride></w:num>\
             <w:num w:numId=\"2\"><w:abstractNumId w:val=\"1\"/></w:num></w:numbering>"
        ));
        s.body.push(P::numbered("question fifty-one", "1", 0));
        s.body.push(P::numbered("first option", "1", 1));
        s.body.push(P::numbered("second option", "1", 1));
        s.body.push(P::numbered("question fifty-two", "1", 0));
        s.body.push(P::numbered("another list", "2", 0));
        s.body.push(P::numbered("its level", "2", 1));
        assert_eq!(
            read(&s),
            vec![
                "51. question fifty-one",
                "A) first option",
                "B) second option",
                "52. question fifty-two",
                "1. another list",
                "1. its level"
            ]
        );
    }

    /// Four options, the runs of each one given as (formatting, text).
    fn options(o: [&[(&str, &str)]; 4]) -> Vec<String> {
        let mut s = DocxSpec::default();
        s.body.push(P::text("1. Which tool keeps a pot warm?"));
        for runs in o {
            let xml: String = runs
                .iter()
                .map(|(f, t)| format!("<w:r><w:rPr>{f}</w:rPr><w:t>{t}</w:t></w:r>"))
                .collect();
            s.body.push(P::runs(&xml));
        }
        s.body.push(P::text("2. Next?"));
        let b = read(&s);
        assert_eq!((b.len(), b[5].as_str()), (6, "2. Next?"));
        b[1..5].to_vec()
    }

    const YELLOW: &str = "<w:highlight w:val=\"yellow\"/>";
    const RED: &str = "<w:color w:val=\"FF0000\"/>";
    const BOLD: &str = "<w:b/>";

    #[test]
    fn the_choice_that_looks_different_gets_a_tick() {
        for look in [
            YELLOW,
            RED,
            BOLD,
            "<w:u w:val=\"single\"/>",
            "<w:shd w:fill=\"FFFF00\"/>",
            "<w:b/><w:highlight w:val=\"green\"/>",
        ] {
            assert_eq!(
                options([
                    &[("", "A. Knife")],
                    &[("", "B. "), (look, "Thermo"), (look, "stat")],
                    &[("", "C. Zester")],
                    &[(
                        "<w:b w:val=\"0\"/><w:color w:val=\"auto\"/><w:u w:val=\"none\"/>",
                        "D. Mill"
                    )],
                ]),
                vec![
                    "A. Knife",
                    "B. Thermostat ✓\u{FE0E}",
                    "C. Zester",
                    "D. Mill"
                ],
                "{look}"
            );
        }
        // two right choices
        assert_eq!(
            options([
                &[(RED, "A. Knife")],
                &[("", "B. Thermostat")],
                &[(RED, "C. Zester")],
                &[("", "D. Mill")]
            ]),
            vec![
                "A. Knife ✓\u{FE0E}",
                "B. Thermostat",
                "C. Zester ✓\u{FE0E}",
                "D. Mill"
            ]
        );
    }

    #[test]
    fn plain_emphasis_is_no_tick() {
        let plain = vec!["A. Knife", "B. Not a probe", "C. Zester", "D. Mill"];
        // every option bold; one word in bold; two kinds of formatting that disagree
        for o in [
            [
                &[(BOLD, "A. Knife")][..],
                &[(BOLD, "B. Not a probe")],
                &[(BOLD, "C. Zester")],
                &[(BOLD, "D. Mill")],
            ],
            [
                &[("", "A. Knife")],
                &[("", "B. "), (BOLD, "Not"), ("", " a probe")],
                &[("", "C. Zester")],
                &[("", "D. Mill")],
            ],
            [
                &[(BOLD, "A. Knife")],
                &[(YELLOW, "B. Not a probe")],
                &[("", "C. Zester")],
                &[("", "D. Mill")],
            ],
        ] {
            assert_eq!(options(o), plain);
        }
        // near-black text and near-white shading (pasted from a page); three of four options
        for look in [
            "<w:color w:val=\"333333\"/>",
            "<w:color w:val=\"1F2937\"/>",
            "<w:color w:val=\"808080\"/>",
            "<w:shd w:fill=\"FAFAFA\"/>",
            "<w:highlight w:val=\"white\"/>",
        ] {
            assert_eq!(
                options([
                    &[("", "A. Knife")],
                    &[(look, "B. Not a probe")],
                    &[("", "C. Zester")],
                    &[("", "D. Mill")],
                ]),
                plain,
                "{look}"
            );
        }
        assert_eq!(
            options([
                &[(RED, "A. Knife")],
                &[("", "B. Not a probe")],
                &[(RED, "C. Zester")],
                &[(RED, "D. Mill")],
            ]),
            plain
        );
        // a tick the author wrote is the only mark
        assert_eq!(
            options([
                &[(BOLD, "A. Knife")],
                &[("", "B. Thermostat"), ("", " ✓")],
                &[("", "C. Zester")],
                &[("", "D. Mill")]
            ]),
            vec!["A. Knife", "B. Thermostat ✓", "C. Zester", "D. Mill"]
        );
    }

    #[test]
    fn wingdings_ticks_are_read() {
        assert_eq!(
            one("<w:r><w:t>B. Thermostat</w:t></w:r><w:r><w:sym w:font=\"Wingdings\" w:char=\"F0FC\"/></w:r>"),
            vec!["B. Thermostat✓"]
        );
        assert_eq!(symbol("Wingdings 2", "F052"), Some('☑'));
        assert_eq!(symbol("Wingdings", "F0A8"), Some('☐'));
        assert_eq!(symbol("Symbol", "F0FC"), None);
        assert_eq!(symbol("Wingdings", "zz"), None);
    }

    #[test]
    fn a_main_part_with_another_name_is_read_with_its_own_numbering() {
        use crate::extract::testgen::{docx, repack, root_rels};
        let mut s = DocxSpec::default();
        s.numbering = Some(DocxSpec::numbering_xml(&[(
            "1",
            "0",
            "upperLetter",
            "%1.",
            1,
        )]));
        s.body.push(P::numbered("first option", "1", 0));
        let rels = "<Relationships><Relationship Id=\"rId1\" Type=\"urn:t/numbering\" Target=\"numbering2.xml\"/></Relationships>";
        let z = repack(
            &docx(&s),
            &[
                ("word/document.xml", "word/document2.xml"),
                ("word/numbering.xml", "word/numbering2.xml"),
            ],
            &[
                ("_rels/.rels", root_rels("word/document2.xml").as_bytes()),
                ("word/_rels/document2.xml.rels", rels.as_bytes()),
            ],
        );
        let l = Limits {
            min_meaningful: 0,
            ..Limits::default()
        };
        let d = crate::extract::extract(&z, "docx", crate::extract::LangHint::En, &l).unwrap();
        assert_eq!(d.sections[0].blocks, vec!["A. first option"]);
    }

    #[test]
    fn a_missing_main_part_is_corrupt_and_a_doctype_is_refused() {
        let z = crate::extract::testgen::zip_of(&[("word/other.xml", b"<a/>")]);
        assert_eq!(extract(&z, &Limits::default()), Err(ExtractError::Corrupt));
        let bad = crate::extract::testgen::zip_of(&[(
            "word/document.xml",
            &crate::extract::testgen::xml_doctype_entities()[..],
        )]);
        assert_eq!(
            extract(&bad, &Limits::default()),
            Err(ExtractError::TooComplex)
        );
    }

    #[test]
    fn the_character_cap_stops_the_extraction() {
        let mut s = DocxSpec::default();
        for i in 0..400 {
            s.body.push(P::text(&format!(
                "paragraph number {i} with some filler words to add length"
            )));
        }
        let z = crate::extract::testgen::docx(&s);
        assert_eq!(
            extract(&z, &Limits::small()),
            Err(ExtractError::TooMuchText)
        );
    }
}
