//! Which lines of a six-column question are its options. The question text may hold a list of its own ("a. cheap", "b. fast") or a
//! dialogue ("A: Is it hot?"), and an option may hold a small list. A list that is mistaken for the options makes a wrong answer
//! key, so a text that can be read in two ways is an error (the row is then listed as unreadable), never a guess.
//! `question::parse_options` stays as it was for the 3- and 4-column layouts.
use super::py_space::py_strip;
use super::question::{opt_line, options_from, stem_before};
use crate::models::Opt;

/// How a marker is written, by how much it looks like the one of an option: "a: …" 0, "A: …" (as in a dialogue) 1, "a. …" 2, "A. …" 3.
type Style = u8;

fn is_capital(s: Style) -> bool {
    s % 2 == 1
}

fn has_colon(s: Style) -> bool {
    s < 2
}

/// A line that may open an option.
pub(super) struct Mark {
    pub(super) letter: u8,
    style: Style,
    pub(super) has_text: bool,
}

impl Mark {
    pub(super) fn is_capital(&self) -> bool {
        is_capital(self.style)
    }
}

pub(super) fn mark(ln: &str) -> Option<Mark> {
    let (letter, rest) = opt_line(ln)?;
    let line = py_strip(ln);
    let colon = py_strip(line.get(1..).unwrap_or("")).starts_with([':', '：']);
    let capital = line.starts_with(|c: char| c.is_ascii_uppercase());
    Some(Mark {
        letter,
        style: 2 * u8::from(!colon) + u8::from(capital),
        has_text: !py_strip(&rest).is_empty(),
    })
}

/// A list A, B, ... in the question.
struct List {
    /// The style of its A
    style: Style,
    /// The line of every item
    items: Vec<usize>,
    /// An item is written in another style ("C: …" among "A. …")
    mixed: bool,
}

impl List {
    fn start(&self) -> usize {
        self.items.first().copied().unwrap_or(0)
    }
}

/// How many lists one question may hold (a real one has one or two, a dialogue some more)
const MAX_LISTS: usize = 64;

/// Every A opens a list. Any other letter goes to the last list that waits for it and is written in its style; a letter in another
/// style is a slip and goes to the only list that waits for it. `Err` = two lists wait for it.
fn lists_of(lines: &[&str]) -> Result<Vec<List>, ()> {
    let mut lists: Vec<List> = Vec::new();
    for (i, ln) in lines.iter().enumerate() {
        let Some(m) = mark(ln) else { continue };
        if m.letter == b'A' {
            if lists.len() == MAX_LISTS {
                return Err(());
            }
            lists.push(List {
                style: m.style,
                items: vec![i],
                mixed: false,
            });
            continue;
        }
        let waits = |l: &&mut List| l.items.len() == usize::from(m.letter - b'A');
        if let Some(l) = lists
            .iter_mut()
            .rev()
            .filter(waits)
            .find(|l| l.style == m.style)
        {
            l.items.push(i);
            continue;
        }
        let mut waiting = lists.iter_mut().filter(waits);
        if let Some(l) = waiting.next() {
            if waiting.next().is_some() {
                return Err(());
            }
            l.items.push(i);
            l.mixed = true;
        }
    }
    Ok(lists)
}

/// What stands between the last item of one list and the start of the next.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Gap {
    /// Nothing, and the item ends with a colon: "C. both of these:"
    Intro,
    /// Nothing
    Nothing,
    /// A question: "Which pan fits?"
    Question,
    /// Other text that ends with a colon
    Colon,
    /// Other text
    Text,
}

fn is_question(ln: &str) -> bool {
    ln.contains(['?', '？']) || py_strip(ln).trim_end_matches('。').ends_with('か')
}

fn gap(lines: &[&str], item: usize, next: usize) -> Gap {
    let mut between = lines
        .get(item..next)
        .unwrap_or_default()
        .iter()
        .map(|ln| py_strip(ln))
        .filter(|ln| !ln.is_empty());
    let mut own = between.next().unwrap_or("");
    if mark(own).is_some_and(|m| !m.has_text) {
        // A letter alone: its text is the line below
        own = between.next().unwrap_or("");
    }
    let rest: Vec<&str> = between.collect();
    let colon = |ln: &str| ln.ends_with([':', '：']);
    match rest.last() {
        None if colon(own) => Gap::Intro,
        None => Gap::Nothing,
        Some(_) if rest.iter().any(|ln| is_question(ln)) => Gap::Question,
        Some(last) if colon(last) => Gap::Colon,
        Some(_) => Gap::Text,
    }
}

enum Step {
    /// The next list belongs to an option of the current one. `sure`: nobody needs to look at it.
    Inside { sure: bool },
    /// The current list belongs to the question text, the next one may be the options
    Next,
    /// Two turns of a dialogue: neither is the options
    Dialogue,
}

/// `cur` could be the options so far, `next` starts below it. `stem`: there is text before `cur`.
fn relation(lines: &[&str], cur: &List, next: &List, stem: bool) -> Result<Step, ()> {
    use Gap::{Colon, Intro, Nothing, Question, Text};
    let before = cur.items.iter().filter(|i| **i < next.start()).count();
    let item = cur.items.get(before.saturating_sub(1)).copied();
    let gap = gap(lines, item.unwrap_or(0), next.start());
    let small_inside = !is_capital(next.style) && is_capital(cur.style);
    let inside = if gap == Intro {
        stem || !has_colon(cur.style)
    } else {
        small_inside || next.style < cur.style
    };
    if let Some(resumes) = cur.items.get(before) {
        // `cur` goes on after `next` has begun: `next` must end before that, and be no list after a dialogue
        let ends = next.items.last().is_some_and(|i| i < resumes);
        let talk = has_colon(cur.style) && !has_colon(next.style) && (!stem || gap == Text);
        return if inside && ends && !talk && gap != Question {
            Ok(Step::Inside { sure: true })
        } else {
            Err(())
        };
    }
    let (count, own) = (next.items.len(), before);
    if next.style == cur.style {
        return match gap {
            Question if count > own => Ok(Step::Next),
            Intro if inside && count <= own => Ok(Step::Inside { sure: true }),
            _ if has_colon(cur.style) => Ok(Step::Dialogue),
            _ => Err(()),
        };
    }
    if next.style < cur.style {
        return match gap {
            Intro if inside && (small_inside || count < own) => Ok(Step::Inside { sure: true }),
            Nothing | Colon if count < own => Ok(Step::Inside { sure: false }),
            // "a: 1", "b: 2" is more like code than like options
            Text if next.style == 0 && count < own => Ok(Step::Inside { sure: false }),
            _ => Err(()),
        };
    }
    let talk = has_colon(cur.style) && !stem;
    let options = is_capital(next.style) && count > own;
    match gap {
        Question if talk || options || !has_colon(cur.style) => Ok(Step::Next),
        Intro if inside && (small_inside || count < own) => Ok(Step::Inside { sure: true }),
        Nothing if small_inside && stem && count < own => Ok(Step::Inside { sure: false }),
        Text | Colon if talk || options => Ok(Step::Next),
        Text | Colon if !has_colon(cur.style) && count == own => Ok(Step::Next),
        _ => Err(()),
    }
}

/// Question text and options; no options when the text has none.
#[derive(Default)]
pub(super) struct Found {
    pub(super) stem: String,
    pub(super) options: Vec<Opt>,
    /// The last option holds a small list that nothing announces: the preview asks to look at it
    pub(super) unsure: bool,
}

/// The options of a six-column question. `Err` = two lists could be the options.
pub(super) fn find_options(body: &str) -> Result<Found, ()> {
    let nothing = || Found {
        stem: py_strip(body).to_string(),
        options: Vec::new(),
        unsure: false,
    };
    let lines: Vec<&str> = body.split('\n').collect();
    let blank = |from: usize, to: usize| {
        let mut part = lines.get(from..to).unwrap_or_default().iter();
        part.all(|ln| py_strip(ln).is_empty())
    };
    let has_own_text = |i: usize| {
        let m = lines.get(i).copied().and_then(mark);
        m.is_some_and(|m| m.has_text)
    };
    let (mut lists, mut others) = (Vec::new(), Vec::new());
    for l in lists_of(&lines)? {
        // Every option has some text, on its own line or below
        let ends = l.items.iter().skip(1).copied().chain([lines.len()]);
        let empty = l
            .items
            .iter()
            .zip(ends)
            .any(|(i, end)| !has_own_text(*i) && blank(i + 1, end));
        if l.items.len() < 2 || empty {
            others.push((l, empty));
        } else {
            lists.push(l);
        }
    }
    let mut rest = lists.iter();
    let Some(mut cur) = rest.next() else {
        return Ok(nothing());
    };
    let (mut dialogue, mut unsure) = (false, false);
    let mut inside: Option<&List> = None;
    for next in rest {
        let end = cur.items.last().copied().unwrap_or(0);
        let goes_on = end > next.start();
        if dialogue && !has_colon(next.style) {
            // The dialogue is over, unless its last turn is the options and `next` stands inside one of them
            let longer = is_capital(next.style) && next.items.len() > cur.items.len();
            if goes_on || !(longer || gap(&lines, end, next.start()) == Gap::Question) {
                return Err(());
            }
            (cur, dialogue) = (next, false);
            continue;
        }
        let step = relation(&lines, cur, next, !blank(0, cur.start()));
        // More of the same inside one option: the next turn of a dialogue
        let more = inside.is_some_and(|l| {
            l.style == next.style
                && l.style != cur.style
                && l.items
                    .last()
                    .is_some_and(|i| gap(&lines, *i, next.start()) != Gap::Question)
        });
        let step = match step {
            Err(()) | Ok(Step::Dialogue) if more => Step::Inside { sure: goes_on },
            step => step?,
        };
        match step {
            Step::Inside { .. } if next.mixed => return Err(()),
            Step::Inside { sure } => {
                unsure |= !sure;
                inside = Some(next);
            }
            Step::Next | Step::Dialogue => {
                dialogue = matches!(step, Step::Dialogue);
                (cur, unsure, inside) = (next, false, None);
            }
        }
    }
    if dialogue {
        return Err(());
    }
    for (l, empty) in others.iter().filter(|(l, _)| l.start() < cur.start()) {
        if !l.items.iter().any(|i| has_own_text(*i)) {
            continue;
        }
        if *empty {
            // A list with an option without text comes first: these are not the options
            return Ok(nothing());
        }
        let asked = lines.get(l.start()..cur.start()).unwrap_or_default();
        if l.style == cur.style && !asked.iter().any(|ln| is_question(ln)) {
            // "A. iron", "A. or tin", "B. steel"
            return Err(());
        }
    }
    let options = options_from(&lines, cur.start(), |i, ln| {
        opt_line(ln).filter(|_| cur.items.contains(&i))
    });
    Ok(Found {
        stem: stem_before(&lines, cur.start()),
        options,
        unsure,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// "stem | option | option", "none", or "two" when two lists could be the options; line breaks inside a part as "/".
    fn read(text: &str) -> String {
        match find_options(&text.replace('/', "\n")) {
            Err(()) => "two".to_string(),
            Ok(f) if f.options.is_empty() => "none".to_string(),
            Ok(f) => {
                let mut parts = vec![f.stem.replace('\n', "/")];
                parts.extend(f.options.iter().map(|o| o.text.replace('\n', "/")));
                let mark = if f.unsure { " (unsure)" } else { "" };
                format!("{}{mark}", parts.join(" | "))
            }
        }
    }

    /// Every way to mix options with another list that was thought of, with the reading it must give.
    #[test]
    fn options_and_other_lists() {
        for (text, want) in [
            // one list
            ("Q/A. i/B. s/C. g", "Q | i | s | g"),
            ("Q/a) i/b) s", "Q | i | s"),
            ("Q/A: i/B: s", "Q | i | s"),
            ("Q/A/i/B/s", "Q | i | s"),
            ("Q/A. i/b) s/C: g/D. c", "Q | i | s | g | c"),
            ("Q/A. i/s/C. g", "none"),
            ("Q/A. i/B./C. g", "none"),
            ("Q/A./B. s/C. one of:/a. x/b. y", "none"),
            // a list or a dialogue in the question text
            (
                "N:/a. x/b. y/Which?/A. i/B. s",
                "N:/a. x/b. y/Which? | i | s",
            ),
            (
                "N:/a. x/b. y/c. z/Which?/A. i/B. s",
                "N:/a. x/b. y/c. z/Which? | i | s",
            ),
            (
                "N:/a. x/b. y/Choose a pan./A. i/B. s",
                "N:/a. x/b. y/Choose a pan. | i | s",
            ),
            ("N:/a. x/b. y/A. i/B. s/C. g", "two"),
            ("N:/a. x/b. y/A. i/B. s", "two"),
            ("N:/a. x/b. y/Which?/A: i/B: s", "two"),
            ("A: hi/B: yo/Who?/a. i/b. s", "A: hi/B: yo/Who? | i | s"),
            (
                "A: hi/B: yo/A: ok/B: bye/Who?/A. i/B. s",
                "A: hi/B: yo/A: ok/B: bye/Who? | i | s",
            ),
            (
                "A: hi/B: yo/A: ok/Who?/A. i/B. s",
                "A: hi/B: yo/A: ok/Who? | i | s",
            ),
            ("A: hi/B: yo/A: ok/B: bye", "two"),
            ("R/A: hi/B: yo/C: no/Who?/A. i/B. s", "two"),
            (
                "N:/A. x/B. y/Which?/A. i/B. s/C. g",
                "N:/A. x/B. y/Which? | i | s | g",
            ),
            ("N:/A. x/B. y/Which?/A. i/B. s", "two"),
            ("N:/A. x/B. y/Which?/A: i/B: s", "two"),
            // answers that are combinations of the capital list
            (
                "P:/A. i/B. s/C. g/D. c/Which two?/a. A, B/b. B, C/c. C, D/d. A, D",
                "two",
            ),
            ("P:/A. i/B. s/C. g/Which two?/a. A, B/b. B, C", "two"),
            ("P:/A. i/B. s/a. A only/b. B only", "two"),
            // a list inside an option
            (
                "Q/A: x/B: any:/a. p/b. q/C: z/D: w",
                "Q | x | any:/a. p/b. q | z | w",
            ),
            (
                "Q/A: i/B: s/C: both of these:/a. x/b. y",
                "Q | i | s | both of these:/a. x/b. y",
            ),
            (
                "Q/A: i/B: one of:/a. x/b. y/c. z",
                "Q | i | one of:/a. x/b. y/c. z",
            ),
            (
                "Q/A: i/B: s/C: both/a. x/b. y",
                "Q | i | s | both/a. x/b. y (unsure)",
            ),
            ("Q/A: i/B: both/a. x/b. y", "two"),
            ("Q/A: i/B: s/C: both of/these/a. x/b. y", "two"),
            (
                "Q/A. i/B. s/C. both/a. x/b. y",
                "Q | i | s | both/a. x/b. y (unsure)",
            ),
            (
                "Q/A. i/B. s/C. both of/these:/a. x/b. y",
                "Q | i | s | both of/these:/a. x/b. y (unsure)",
            ),
            ("Q/A. i/B. s/C. both of/these/a. x/b. y", "two"),
            (
                "Q/A. i/B. any/a. p/b. q/c. r/C. g",
                "Q | i | any/a. p/b. q/c. r | g",
            ),
            (
                "Q/A. i/B. s/C. both of:/A. x/B. y",
                "Q | i | s | both of:/A. x/B. y",
            ),
            ("Q/A. i/B. s/C. both/A. x/B. y", "two"),
            (
                "Q/a. i/b. s/c. both of:/A. x/B. y",
                "Q | i | s | both of:/A. x/B. y",
            ),
            (
                "Q/a. i/b. any of:/A. x/B. y/c. g",
                "Q | i | any of:/A. x/B. y | g",
            ),
            (
                "Q/A. i/B. this talk:/A: hi/B: yo/A: ok/B: bye/C. g",
                "Q | i | this talk:/A: hi/B: yo/A: ok/B: bye | g",
            ),
            ("Q/A. i/B. s/C. both:/a. x/b. y/Which?/a. A/b. B", "two"),
            (
                "Q/A. i/B. s/C. file/v 2/a: 1/b: 2",
                "Q | i | s | file/v 2/a: 1/b: 2 (unsure)",
            ),
            // ... next to an option in another style
            (
                "Q/A. i/B. s/C: g/D. one of these:/a. x/b. y",
                "Q | i | s | g | one of these:/a. x/b. y",
            ),
            (
                "Q/A. i/b) s/C. g/D. one of these:/a. x/b. y",
                "Q | i | s | g | one of these:/a. x/b. y",
            ),
            ("Q/A. i/B. any of:/a. x/b. y/C: g/D. c", "two"),
            ("Q/A. i/B. any of:/a. x/b. y/c) g/D. c", "two"),
            ("A: hi/B: yo/Who?/A. i/B. s/C: g/D. c", "two"),
            // ... next to a dialogue, or with the letters of the options
            (
                "A: hi/B: yo/A: ok/B: bye/Pick./A: i/B: s/of/a. x/b. y",
                "two",
            ),
            ("A: hi/B: yo/Pick./a. i/b. s/C: g", "two"),
            ("R/A: hi/B: yo/Pick./a. i/b. s/C: g", "two"),
            ("Q/a. one of:/a. x/b. y/b. s/c. g", "two"),
            (
                "Q/A. i/B. s/C. one of:/A. x/B. y/D. c",
                "Q | i | s | one of:/A. x/B. y | c",
            ),
            // a line with an A alone
            ("Which?/A/is given/A. i/B. s", "Which?/A/is given | i | s"),
            ("Q/A. i/A. or tin/B. s", "two"),
            ("Q/A. i/B. s/A. or both/C. g", "Q | i | s/A. or both | g"),
        ] {
            assert_eq!(read(text), want, "{text}");
        }
    }

    /// A text full of lists is refused before it costs time.
    #[test]
    fn many_lists() {
        assert_eq!(read(&"A. x/B. y/".repeat(100_000)), "two");
        let one = format!("Q/A. {}/B. y", "a line/".repeat(100_000));
        assert!(read(&one).starts_with("Q | a line/"));
    }
}
