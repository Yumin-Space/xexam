//! The answer a file states next to a question (`答案：B`, `【答案】A、C`, `正解：ウ`, `The correct answer is B.`): where such a
//! statement stands and what it says. Ordinary sentences that only mention an answer or a choice ("Answer A is wrong
//! because …", "the key a table uses") are not statements, and statements that disagree give nothing: a wrong hint would
//! force a wrong answer on the converted question, a missing one only skips a check.
use super::convert::{label_of, Family};
use crate::gen::dedup::norm;
use std::collections::HashMap;

/// Longer words first (a keyword is the longest one that fits).
const KEYWORDS: [&str; 19] = [
    "正确答案",
    "参考答案",
    "标准答案",
    "正确选项",
    "答案",
    "正解",
    "正答",
    "解答",
    "答え",
    "Correct answers",
    "Correct answer",
    "Correct options",
    "Correct option",
    "Answers",
    "Answer",
    "Ans.",
    "Ans",
    "Keys",
    "Key",
];

/// Words in front of a keyword that make it something else than the file's answer (exports of a practice site, `不正解`).
const NOT_THE_ANSWER: [&str; 11] = [
    "你的",
    "您的",
    "我的",
    "学生",
    "考生",
    "错误",
    "不",
    "非",
    "あなたの",
    "誤った",
    "間違った",
];
const NOT_THE_ANSWER_EN: [&str; 5] = ["your", "my", "wrong", "incorrect", "selected"];

/// Words that open an explanation.
const EXPLANATION: [&str; 12] = [
    "解析",
    "答案解析",
    "说明",
    "解释",
    "解説",
    "解答解説",
    "理由",
    "详解",
    "Explanation",
    "Rationale",
    "Reason",
    "Reference",
];

/// Words that open a further field of an exported question (`答案 B 难度 易`).
const FIELDS: [&str; 10] = [
    "难度",
    "考点",
    "知识点",
    "分值",
    "章节",
    "難易度",
    "Difficulty",
    "Topic",
    "Section",
    "Points",
];

/// What may follow a label directly in Chinese and Japanese (`B项正确`, `B解析：…`).
const AFTER_LABEL: [&str; 13] = [
    "解析",
    "解説",
    "说明",
    "解释",
    "理由",
    "正确",
    "正しい",
    "が正",
    "です",
    "选项",
    "项",
    "項",
    "番",
];

/// English words that may follow a capital label (`Answer: B because …`); any other small word makes the letter a part
/// of a text (`Answer: A thermostat`, `Answer: A or B`).
const AFTER_LETTER: [&str; 6] = ["is", "are", "because", "since", "as", "and"];

fn is_open(c: char) -> bool {
    matches!(c, '【' | '[' | '(' | '（' | '〔' | '「')
}

fn is_close(c: char) -> bool {
    matches!(c, '】' | ']' | ')' | '）' | '〕' | '」')
}

fn is_colon(c: char) -> bool {
    matches!(c, ':' | '：')
}

/// A sign between the labels of a list.
pub(super) fn is_joint(c: char) -> bool {
    matches!(
        c,
        ',' | '，' | '、' | '/' | ';' | '；' | '&' | '+' | '＋' | '・'
    )
}

fn is_gap(c: char) -> bool {
    c.is_whitespace() || c == '*'
}

fn skip(chars: &[char], mut i: usize, pred: impl Fn(char) -> bool) -> usize {
    while chars.get(i).is_some_and(|c| pred(*c)) {
        i += 1;
    }
    i
}

fn word_at(chars: &[char], i: usize, word: &str) -> Option<usize> {
    let mut j = i;
    for w in word.chars() {
        if !chars.get(j)?.eq_ignore_ascii_case(&w) {
            return None;
        }
        j += 1;
    }
    Some(j)
}

fn one_of(chars: &[char], i: usize, words: &[&str]) -> Option<usize> {
    words.iter().find_map(|w| word_at(chars, i, w))
}

/// The end of the keyword at `i`, not inside an English word (`monkey: a tale`).
fn keyword_at(chars: &[char], i: usize) -> Option<usize> {
    if i > 0 && chars[i - 1].is_ascii_alphabetic() && chars[i].is_ascii_alphabetic() {
        return None;
    }
    let end = one_of(chars, i, &KEYWORDS)?;
    let before: String = chars[..i].iter().collect();
    let word = before
        .trim_end()
        .rsplit(|c: char| !c.is_ascii_alphabetic())
        .next()
        .unwrap_or("");
    let other = NOT_THE_ANSWER.iter().any(|w| before.ends_with(w))
        || NOT_THE_ANSWER_EN
            .iter()
            .any(|w| word.eq_ignore_ascii_case(w));
    (!other).then_some(end)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Form {
    /// `Answer: …`, `【答案】…`: valid anywhere in a line
    Colon,
    /// `答案是…`, `the answer is …`: nothing but punctuation may follow the value
    Verb,
    /// `答案 B` alone in a line or a table cell
    Bare,
    /// `答案：` with the value in the next cell or line
    Below,
}

/// The statement whose keyword stands at `i` of a line or cell: where its value starts.
fn statement_at(cell: &[char], i: usize) -> Option<(usize, Form)> {
    let end = keyword_at(cell, i)?;
    let mut j = skip(cell, end, is_gap);
    let bracketed = i > 0 && is_open(cell[i - 1]) && cell.get(j).is_some_and(|c| is_close(*c));
    if bracketed || cell.get(j).is_some_and(|c| is_colon(*c)) {
        j = skip(cell, j + 1, |c| is_gap(c) || is_colon(c) || is_open(c));
        return Some((j, Form::Colon));
    }
    let verb = if cell[i].is_ascii() {
        (j > end)
            .then(|| one_of(cell, j, &["is ", "are ", "is:", "are:", "is：", "are："]))
            .flatten()
            .map(|k| k - 1)
    } else {
        one_of(
            cell,
            j,
            &["应该是", "应为", "应选", "是", "为", "選", "选", "は"],
        )
    };
    if let Some(k) = verb {
        let k = skip(cell, k, |c| is_gap(c) || is_colon(c) || is_open(c));
        return Some((k, Form::Verb));
    }
    let opens = cell[..i]
        .iter()
        .all(|c| is_gap(*c) || is_open(*c) || *c == '#');
    opens.then_some((j, Form::Bare))
}

/// Only punctuation from `i` on.
fn only_punctuation(chars: &[char], i: usize) -> bool {
    chars[i.min(chars.len())..]
        .iter()
        .all(|c| is_gap(*c) || is_close(*c) || matches!(c, '.' | '。' | ';' | '；' | ',' | '，'))
}

/// Does nothing else follow the labels of a bare `答案 B` that end at `end`, up to an explanation or a further field?
fn stands_alone(chars: &[char], end: usize) -> bool {
    if only_punctuation(&chars[..end_of_value(chars, end)], end) {
        return true;
    }
    let from = skip(chars, end, |c| is_gap(c) || is_open(c) || is_close(c));
    let Some(k) = one_of(chars, from, &FIELDS).filter(|_| from > end) else {
        return false;
    };
    let value = skip(chars, k, is_gap);
    // (`答案 A 难度太低` is a sentence; an English field needs a sign or a number: `Answer A Points to …`)
    chars.get(value).is_none_or(|c| {
        is_colon(*c)
            || is_close(*c)
            || digit_of(*c).is_some()
            || (value > k && !chars[from].is_ascii())
    })
}

/// Does a value that ends at `end` end its sentence too?
fn ends_there(chars: &[char], end: usize) -> bool {
    let i = skip(chars, end, |c| is_gap(c) || is_close(c));
    chars
        .get(i)
        .is_none_or(|c| matches!(c, '.' | '。' | ';' | '；' | ',' | '，' | '!' | '！'))
        || one_of(chars, i, &AFTER_LABEL).is_some()
}

// —— values ——————————————————————————————————————————————————————————————————————————————————————————————————————————

/// The English word after the spaces at `i`, in lower case.
fn next_word(chars: &[char], i: usize) -> Option<(String, bool)> {
    let j = skip(chars, i, char::is_whitespace);
    if j == i {
        return None;
    }
    let word: String = chars[j..]
        .iter()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    let capital = word.starts_with(|c: char| c.is_ascii_uppercase());
    (!word.is_empty()).then(|| (word.to_ascii_lowercase(), capital))
}

/// The labels written together at `i` (`B`, `AC`, `ウ`; with `digits` a single `2`) and their end; `None` when the
/// letters are the start of a word or a text.
fn label_run(chars: &[char], i: usize, digits: bool) -> Option<(Vec<u8>, usize)> {
    if digits {
        if let Some(n) = chars.get(i).and_then(|c| digit_of(*c)) {
            let next = chars.get(i + 1).copied();
            let more = next.is_some_and(|c| c.is_ascii_alphanumeric() || digit_of(c).is_some());
            return ((1..=8).contains(&n) && !more).then(|| (vec![n as u8 - 1], i + 1));
        }
    }
    let (family, first) = label_of(*chars.get(i)?)?;
    let mut run = vec![first];
    let mut j = i + 1;
    while let Some((f, n)) = chars.get(j).and_then(|c| label_of(*c)) {
        if f != family {
            break;
        }
        run.push(n);
        j += 1;
    }
    let word = chars.get(j).is_some_and(|c| {
        c.is_ascii_alphanumeric()
            || matches!(c, 'Ａ'..='Ｚ' | 'ａ'..='ｚ')
            || (family == Family::Kana && matches!(c, '\u{30A1}'..='\u{30FC}'))
            || (*c == '\'' || *c == '’')
    });
    if word || run.windows(2).any(|p| p[1] <= p[0]) {
        return None;
    }
    // `a pot`, `A thermostat`, `B vitamins` are text, `B Explanation: …` and `C is right` are not
    if matches!(family, Family::Upper | Family::Lower) {
        if let Some((w, capital)) = next_word(chars, j) {
            let fine = AFTER_LETTER.contains(&w.as_str()) || (capital && family == Family::Upper);
            // a further label of a list (`A C D`)
            let label = w.len() == 1 && capital;
            if !fine && !label {
                return None;
            }
        }
    }
    Some((run, j))
}

/// The value of a half or full width digit.
pub(super) fn digit_of(c: char) -> Option<u32> {
    match c {
        '０'..='９' => Some(c as u32 - '０' as u32),
        _ => c.to_digit(10),
    }
}

/// The labels at `i` (`B`, `AC`, `A、C`, `A and C`, `(A)(C)`) and where they end.
pub(super) fn read_labels(chars: &[char], i: usize, digits: bool) -> Option<(Vec<u8>, usize)> {
    let (mut pos, mut end) = label_run(chars, i, digits)?;
    loop {
        // what joins two labels: a sign, a word, brackets around each, or only a space
        let mut j = skip(chars, end, |c| is_gap(c) || is_joint(c));
        if j == end && matches!(chars.get(j), Some('.' | '．')) {
            j += 1;
        }
        if let Some(k) = one_of(chars, j, &["and ", "和", "与", "及", "と"]) {
            j = skip(chars, k, is_gap);
        }
        if chars.get(end).is_some_and(|c| is_close(*c)) {
            let k = skip(chars, end + 1, |c| is_gap(c) || is_joint(c));
            if chars.get(k).is_some_and(|c| is_open(*c)) {
                j = k + 1;
            }
        }
        match label_run(chars, j, digits).filter(|_| j > end) {
            Some((more, k)) => {
                pos.extend(more);
                end = k;
            }
            None => break,
        }
    }
    // `A或B`, `C类火灾`: the letter belongs to a text
    if chars.get(end).is_some_and(|c| c.is_alphabetic())
        && one_of(chars, end, &AFTER_LABEL).is_none()
    {
        return None;
    }
    pos.sort_unstable();
    pos.dedup();
    Some((pos, end))
}

/// A true / false word at `i`: 0 = true, 1 = false, and its end.
pub(super) fn read_tf(chars: &[char], i: usize) -> Option<(u8, usize)> {
    const WORDS: [(&str, u8); 34] = [
        ("不正确", 1),
        ("不对", 1),
        ("正确", 0),
        ("正しくない", 1),
        ("正しい", 0),
        ("错误", 1),
        ("誤り", 1),
        ("对", 0),
        ("正", 0),
        ("错", 1),
        ("误", 1),
        ("誤", 1),
        ("是", 0),
        ("否", 1),
        ("はい", 0),
        ("いいえ", 1),
        ("√", 0),
        ("✓", 0),
        ("✔", 0),
        ("○", 0),
        ("〇", 0),
        ("×", 1),
        ("✗", 1),
        ("✘", 1),
        ("✕", 1),
        ("Incorrect", 1),
        ("Correct", 0),
        ("Right", 0),
        ("Wrong", 1),
        ("True", 0),
        ("False", 1),
        ("Yes", 0),
        ("No", 1),
        ("T", 0),
    ];
    let (word, value, end) = WORDS
        .iter()
        .chain([&("F", 1u8)])
        .find_map(|(w, v)| word_at(chars, i, w).map(|e| (*w, *v, e)))?;
    let next = chars.get(end);
    let fits = if word.is_ascii() {
        !next.is_some_and(|c| c.is_ascii_alphanumeric())
            && (word.len() > 1 || next_word(chars, end).is_none_or(|(_, capital)| capital))
    } else {
        // `正常`, `对流` are words of their own
        !next.is_some_and(|c| c.is_alphabetic() && *c != '的')
            || !word.chars().all(char::is_alphabetic)
            || one_of(chars, end, &AFTER_LABEL).is_some()
    };
    fits.then_some((value, end))
}

/// The cells of a table row (`a | b`, also with a sign at both ends as in Markdown); a plain line is one cell.
pub(super) fn cells(line: &str) -> Vec<&str> {
    let t = line.trim_end();
    let t = t.strip_suffix(" |").unwrap_or(t);
    let t = t.strip_prefix("| ").unwrap_or(t);
    t.split(" | ").map(str::trim).collect()
}

// —— the statements of a region ——————————————————————————————————————————————————————————————————————————————————————

/// Where a statement stands and what form it has.
struct Statement {
    cell: Vec<char>,
    /// where its value starts in the cell
    at: usize,
    form: Form,
    /// the line of the region its list may go on in (none behind a table row)
    next: Option<usize>,
    /// the line below, when the cell is the last of its line (a cell may hold line breaks of its own)
    below: Option<usize>,
}

/// The lines of a region with their cells.
fn table(region: &str) -> Vec<Vec<Vec<char>>> {
    region
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| cells(l).iter().map(|c| c.chars().collect()).collect())
        .collect()
}

/// Every statement of the region. A keyword with a colon and nothing behind it takes the next cell or line, a bare one
/// the last cell of its table row (the value is then the whole cell).
fn statements(lines: &[Vec<Vec<char>>]) -> Vec<Statement> {
    let mut out = Vec::new();
    for (n, cells) in lines.iter().enumerate() {
        for (k, cell) in cells.iter().enumerate() {
            for i in 0..cell.len() {
                let Some((at, form)) = statement_at(cell, i) else {
                    continue;
                };
                let after = |n: usize| (lines[n].len() == 1).then_some(n + 1);
                let below = |n: usize, k: usize| (k + 1 == lines[n].len()).then_some(n + 1);
                if at < cell.len() {
                    out.push(Statement {
                        cell: cell.clone(),
                        at,
                        form,
                        next: after(n),
                        below: below(n, k),
                    });
                    continue;
                }
                // the cell `k` of line `n`
                let whole_cell = |c: &Vec<char>, form: Form, n: usize, k: usize| Statement {
                    cell: c.clone(),
                    at: 0,
                    form,
                    next: after(n).filter(|_| k == 0),
                    below: below(n, k),
                };
                let beside = cells.get(k + 1);
                let found = match form {
                    Form::Colon => beside
                        .map(|c| (c, n, k + 1))
                        .or_else(|| Some((lines.get(n + 1)?.first()?, n + 1, 0)))
                        .filter(|(c, ..)| !opens_answer(&c.iter().collect::<String>()))
                        .map(|(c, n, k)| whole_cell(c, Form::Below, n, k)),
                    _ => beside
                        .filter(|_| k + 2 == cells.len())
                        .map(|c| whole_cell(c, Form::Bare, n, k + 1)),
                };
                out.extend(found);
            }
        }
    }
    out
}

/// The value all of them agree on.
pub(super) fn agreed<T: PartialEq>(values: impl Iterator<Item = T>) -> Option<T> {
    let mut found: Option<T> = None;
    for v in values {
        if found.as_ref().is_some_and(|f| *f != v) {
            return None;
        }
        found = Some(v);
    }
    found
}

// —— answers that repeat the text of their choices ———————————————————————————————————————————————————————————————————

/// The label at `i` with something else than a word behind it (`C. `, `C (`, `C袋子`), and its end.
fn label_at(chars: &[char], i: usize, digits: bool) -> Option<(u8, usize)> {
    let c = *chars.get(i)?;
    let next = chars.get(i + 1).copied();
    if next.is_some_and(|n| n.is_ascii_alphanumeric() || digit_of(n).is_some()) {
        return None;
    }
    let n = match digit_of(c).filter(|n| digits && (1..=8).contains(n)) {
        Some(n) => n as u8 - 1,
        None => {
            let (family, n) = label_of(c)?;
            let word = matches!(next, Some('\u{30A1}'..='\u{30FC}'));
            if family == Family::Kana && word {
                return None;
            }
            n
        }
    };
    Some((n, i + 1))
}

/// A sign that ends a label (`C.`, `C)`, `C:`).
fn ends_label(c: char) -> bool {
    matches!(c, '.' | '．' | '、') || is_close(c) || is_colon(c)
}

/// May a label stand behind this character?
fn before_label(c: char) -> bool {
    is_gap(c) || is_joint(c) || is_open(c) || is_close(c)
}

/// Letters and digits only, in lower case.
fn bare(chars: &[char]) -> String {
    norm(&chars.iter().collect::<String>())
}

/// The texts of the labelled choices of a question, by position.
fn choice_texts(question: &str, digits: bool) -> HashMap<u8, String> {
    let mut out: HashMap<u8, String> = HashMap::new();
    // (numbered choices start below the question's own number)
    let text = match digits {
        true => question.split_once('\n').map_or("", |(_, below)| below),
        false => question,
    };
    let c: Vec<char> = text.chars().collect();
    let mut open: Option<(u8, usize)> = None;
    let mut close = |open: Option<(u8, usize)>, end: usize| {
        if let Some((n, from)) = open {
            out.entry(n).or_insert_with(|| bare(&c[from..end]));
        }
    };
    for i in 0..c.len() {
        if c[i] == '|' {
            close(open.take(), i);
        }
        let starts = i == 0 || c[i - 1].is_whitespace() || is_open(c[i - 1]);
        let Some((n, end)) = label_at(&c, i, digits).filter(|_| starts) else {
            continue;
        };
        if matches!(c[i], '①'..='⑧') || c.get(end).is_some_and(|c| ends_label(*c)) {
            close(open.take(), i);
            open = Some((n, end));
        }
    }
    close(open, c.len());
    out
}

/// What an answer says: its labels, and whether nothing else follows them than the texts of these choices.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Stated {
    pub pos: Vec<u8>,
    pub whole: bool,
}

/// Does a further label with a sign behind it stand in the text after an answer (`, C. Bag`, `; C) Bag`, `, C (Bag)`)?
pub(super) fn names_more(rest: &[char], pos: &[u8], digits: bool) -> bool {
    (0..rest.len()).any(|i| {
        let from = skip(rest, i, is_joint);
        let from = one_of(rest, i, &["and ", "和", "与", "及", "と"]).unwrap_or(from);
        let at = skip(rest, from, |c| is_gap(c) || is_open(c));
        let Some((n, end)) = label_at(rest, at, digits).filter(|_| from > i) else {
            return false;
        };
        let sign = skip(rest, end, is_gap);
        !pos.contains(&n)
            && rest
                .get(sign)
                .is_some_and(|c| ends_label(*c) || is_open(*c) || matches!(c, '-' | '–' | '—'))
    })
}

/// Where an explanation or a further statement starts in a line, from `i` on.
fn end_of_value(chars: &[char], i: usize) -> usize {
    (i..chars.len())
        .find(|j| {
            let word = one_of(chars, *j, &EXPLANATION).or_else(|| one_of(chars, *j, &KEYWORDS));
            word.is_some_and(|end| {
                let k = skip(chars, end, is_gap);
                chars.get(k).is_some_and(|c| is_colon(*c) || is_close(*c))
            })
        })
        .unwrap_or(chars.len())
}

/// The labels at `at`, also with the texts of their choices between them (`A. Lid, C. Bag`, `A (Lid), C (Bag)`): a
/// further label counts only when the text in front of it is the choice named before. `None` also when more labels
/// seem to follow that cannot be told from text. The second value: the labels ended with a list of choice texts.
fn read_stated(
    chars: &[char],
    at: usize,
    digits: bool,
    choices: &HashMap<u8, String>,
) -> Option<(Stated, usize, bool)> {
    let read = read_labels(chars, at, digits);
    let (mut pos, end) = match &read {
        Some(r) => r.clone(),
        // `A glass lid, C wool bag`, `A锅盖、C袋子`
        None => label_at(chars, at, digits).map(|(n, end)| (vec![n], end))?,
    };
    let stop = end_of_value(chars, end);
    let mut rest = end;
    while let Some(k) = one_of(&chars[..stop], rest, &AFTER_LABEL) {
        rest = k;
    }
    if read.is_some() && only_punctuation(&chars[..stop], rest) {
        return Some((Stated { pos, whole: true }, end, false));
    }
    // is this the text of choice `n` (`more`: something may follow it)?
    let is_choice = |n: u8, text: &[char], more: bool| {
        let (want, t) = (choices.get(&n).map_or("", String::as_str), bare(text));
        let fits = |t: &str| !t.is_empty() && !want.is_empty() && want.starts_with(t);
        let joined = ["and", "和", "与", "及", "と"]
            .iter()
            .any(|w| t.strip_suffix(w).is_some_and(fits));
        fits(&t) || joined || (more && !want.is_empty() && t.starts_with(want))
    };
    let first = pos.len();
    let (mut last, mut from) = (*pos.last()?, end);
    for j in end + 1..stop {
        let Some((n, e)) = label_at(&chars[..stop], j, digits) else {
            continue;
        };
        if before_label(chars[j - 1])
            && !pos.contains(&n)
            && is_choice(last, &chars[from..j], false)
        {
            pos.push(n);
            (last, from) = (n, e);
        }
    }
    let listed = pos.len() > first;
    let whole = is_choice(last, &chars[from..stop], false);
    if listed && !whole && !is_choice(last, &chars[from..stop], true)
        || !listed && (read.is_none() || names_more(&chars[end..stop], &pos, digits))
    {
        return None;
    }
    pos.sort_unstable();
    Some((Stated { pos, whole }, end, listed || whole))
}

/// The answer a cell next to the choices holds: `B`, `B,D`, `B. Lid` or the text of one choice, and nothing else.
pub(super) fn cell_answer(cell: &str, question: &str, digits: bool) -> Option<Vec<u8>> {
    let choices = choice_texts(question, digits);
    let c: Vec<char> = cell.trim().chars().collect();
    if let Some((v, _, _)) = read_stated(&c, 0, digits, &choices).filter(|(v, _, _)| v.whole) {
        return Some(v.pos);
    }
    let text = bare(&c);
    // (a number is rather points or a level)
    if text.chars().all(|c| digit_of(c).is_some()) {
        return None;
    }
    let mut same = choices.iter().filter(|(_, t)| !t.is_empty() && **t == text);
    let (n, _) = same.next()?;
    same.next().is_none().then(|| vec![*n])
}

/// The answer of the region and whether every statement of it is read to its end.
pub(super) fn stated_answer(region: &str, digits: bool) -> Option<Stated> {
    let choices = choice_texts(question_part(region), digits);
    let lines = table(region);
    let read = |s: Statement| {
        let (mut v, end, listed) = read_stated(&s.cell, s.at, digits, &choices)?;
        let fits = match s.form {
            Form::Colon => true,
            Form::Verb => listed || ends_there(&s.cell, end),
            Form::Bare => v.whole || stands_alone(&s.cell, end),
            Form::Below => v.whole,
        };
        if !fits {
            return None;
        }
        // the list may go on, one choice per line, written like the first one
        let labels_only = only_punctuation(&s.cell, end);
        let below = s.next.map_or(&[][..], |n| lines.get(n..).unwrap_or(&[]));
        for line in below.iter().take_while(|l| l.len() == 1) {
            let line = &line[0];
            if !v.whole || opens_answer(&line.iter().collect::<String>()) {
                break;
            }
            let at = skip(line, 0, |c| is_gap(c) || is_open(c));
            let more = read_stated(line, at, digits, &choices).filter(|(m, end, _)| {
                m.whole
                    && m.pos[0] > v.pos[v.pos.len() - 1]
                    && only_punctuation(line, *end) == labels_only
            });
            let Some((m, end, _)) = more else {
                break;
            };
            // a number alone may be the page's
            if digit_of(line[at]).is_some() && only_punctuation(line, end) {
                v.whole = false;
                break;
            }
            v.pos.extend(m.pos);
        }
        Some(v)
    };
    let found: Vec<Stated> = statements(&lines).into_iter().filter_map(read).collect();
    let whole = found.iter().any(|s| s.whole);
    let pos = agreed(found.into_iter().map(|s| s.pos))?;
    Some(Stated { pos, whole })
}

// —— an answer for each numbered statement ———————————————————————————————————————————————————————————————————————————

/// Lines below a keyword that may belong to its answer.
const VALUE_LINES: usize = 16;

/// What a statement says, with the lines below it, up to the explanation.
fn value_of(s: &Statement, lines: &[Vec<Vec<char>>]) -> Vec<char> {
    let end = end_of_value(&s.cell, s.at);
    let mut out = s.cell[s.at..end].to_vec();
    if end < s.cell.len() {
        return out;
    }
    let below = s.below.map_or(&[][..], |n| lines.get(n..).unwrap_or(&[]));
    for line in below.iter().take(VALUE_LINES) {
        let Some(cell) = line.first() else {
            break;
        };
        if opens_answer(&cell.iter().collect::<String>()) {
            break;
        }
        out.push('\n');
        out.extend(cell);
        if line.len() > 1 {
            break;
        }
    }
    out
}

/// A label that may stand anywhere in a list of answers (`1是2否`, `1. Yes 2. No`, `A: Yes`), and where its text starts
/// on the same line.
fn item_at(chars: &[char], i: usize, digits: bool) -> Option<(u8, usize)> {
    let c = chars[i];
    let before = i.checked_sub(1).map(|p| chars[p]);
    let next = chars.get(i + 1).copied();
    if before.is_some_and(|b| b.is_ascii_alphanumeric() || digit_of(b).is_some()) {
        return None;
    }
    let n = if digits {
        let decimal = |a: Option<char>, b: Option<char>| {
            matches!(a, Some('.' | '．')) && b.is_some_and(|c| digit_of(c).is_some())
        };
        let part = next.is_some_and(|c| digit_of(c).is_some())
            || decimal(next, chars.get(i + 2).copied())
            || decimal(before, i.checked_sub(2).map(|p| chars[p]));
        let n = digit_of(c).filter(|n| (1..=8).contains(n) && !part)?;
        n as u8 - 1
    } else {
        label_at(chars, i, false)?.0
    };
    let sign = |c: char| {
        (is_gap(c) && c != '\n') || ends_label(c) || matches!(c, '-' | '–' | '—' | '=' | '→')
    };
    Some((n, skip(chars, i + 1, sign)))
}

/// A true / false word at `i` with nothing behind it that makes it a part of a text (`No salt`): its end.
fn verdict_at(chars: &[char], i: usize) -> Option<usize> {
    let (_, end) = read_tf(chars, i)?;
    let next = chars.get(skip(chars, end, |c| is_gap(c) && c != '\n'));
    let fits = next
        .is_none_or(|c| !c.is_alphanumeric() || digit_of(*c).is_some() || label_of(*c).is_some());
    fits.then_some(end)
}

/// `1. Yes 2. No 3. Yes`, `1对2错`: at least two labels with a true / false word each, from the start on. Not when these
/// words are the choices themselves.
fn verdict_per_label(value: &[char], digits: bool, choices: &HashMap<u8, String>) -> bool {
    let (mut last, mut found, mut own) = (None, 0, true);
    let first = skip(value, 0, |c| is_gap(c) || is_open(c));
    for i in first..value.len() {
        let item = item_at(value, i, digits)
            .filter(|(n, _)| last.is_none_or(|l| *n > l))
            .and_then(|(n, at)| Some((n, at, verdict_at(value, at)?)));
        match item {
            Some((n, at, end)) => {
                own &= choices.get(&n).is_some_and(|t| *t == bare(&value[at..end]));
                last = Some(n);
                found += 1;
            }
            None if i == first => return false,
            None => {}
        }
    }
    found >= 2 && !own
}

/// `Yes, No, Yes`, `√×√`: exactly `n` true / false words and nothing else in their line.
fn verdict_list(value: &[char], n: usize) -> bool {
    let line: String = value.iter().take_while(|c| **c != '\n').collect();
    let mut found = 0;
    for word in line.split(|c: char| is_gap(c) || is_joint(c) || matches!(c, '.' | '。')) {
        let word: Vec<char> = word.chars().collect();
        let whole = |w: &[char]| read_tf(w, 0).is_some_and(|(_, end)| end == w.len());
        if whole(&word) {
            found += 1;
        } else if word.iter().all(|c| whole(&[*c])) {
            found += word.len();
        } else {
            return false;
        }
    }
    found == n
}

/// `1 - Preparation, 2 - Cooking, 3 - Serving`: every number from 1 to `n` with a text that is not the one of its choice.
fn text_per_number(value: &[char], n: usize, choices: &HashMap<u8, String>) -> bool {
    let first = skip(value, 0, |c| is_gap(c) || is_open(c));
    let mut items: Vec<(usize, usize)> = Vec::new();
    for i in first..value.len() {
        let Some((k, at)) = item_at(value, i, true) else {
            continue;
        };
        let gap = skip(value, i + 1, |c| is_gap(c) && c != '\n');
        let signed = at > gap;
        // (`it takes 2 minutes` is no second item)
        let opens = i == first
            || value[..i]
                .iter()
                .rposition(|c| !is_gap(*c) || *c == '\n')
                .is_some_and(|p| is_joint(value[p]) || matches!(value[p], '.' | '。' | '\n'));
        if usize::from(k) == items.len() && at > i + 1 && (signed || opens) {
            items.push((i, at));
        } else if i == first {
            return false;
        }
    }
    items.len() == n
        && items.iter().enumerate().all(|(k, (_, at))| {
            let end = items.get(k + 1).map_or(value.len(), |next| next.0);
            let text = bare(&value[(*at).min(end)..end]);
            let own = choices.get(&(k as u8)).map_or("", String::as_str);
            !text.is_empty()
                && (own.is_empty() || !(own.starts_with(&text) || text.starts_with(own)))
        })
}

/// Does the file answer each of the `n` labelled lines of the question (`1. Yes 2. No`, `1 - Preparation, 2 - Cooking`)?
/// These lines are statements then, and `1` is not the right one of them. `column`: the answer may also stand in a table
/// cell without a keyword.
pub(super) fn answers_each(
    region: &str,
    question: &str,
    n: usize,
    digits: bool,
    column: bool,
) -> bool {
    let choices = choice_texts(question, digits);
    let verdicts = |value: &[char]| {
        let first: String = value.iter().take_while(|c| **c != '\n').collect();
        verdict_per_label(value, digits, &choices)
            // (a choice may be `√×√` itself)
            || (verdict_list(value, n) && !question.contains(first.trim()))
    };
    let lines = table(region);
    let stated = statements(&lines).iter().any(|s| {
        let value = value_of(s, &lines);
        verdicts(&value) || (digits && text_per_number(&value, n, &choices))
    });
    stated
        || (column
            && cells(region)
                .iter()
                .any(|c| verdicts(&c.chars().collect::<Vec<char>>())))
}

/// The 0-based answer positions stated in the region. `digits`: its choices are numbered 1, 2, 3 …, so `正解：2` counts.
pub fn answer_hint(region: &str, digits: bool) -> Option<Vec<u8>> {
    stated_answer(region, digits).map(|s| s.pos)
}

/// A stated true / false answer: 0 = true, 1 = false.
pub fn tf_hint(region: &str) -> Option<u8> {
    let read = |s: Statement| {
        let (v, end) = read_tf(&s.cell, s.at)?;
        let fits = match s.form {
            Form::Colon => true,
            Form::Verb => ends_there(&s.cell, end),
            Form::Bare | Form::Below => only_punctuation(&s.cell, end),
        };
        fits.then_some(v)
    };
    agreed(statements(&table(region)).into_iter().filter_map(read))
}

/// Does the region state an answer at all, also one that cannot be checked (`Answer: a thermostat`)?
pub fn states_answer(region: &str) -> bool {
    statements(&table(region)).into_iter().any(|s| {
        let Statement { cell, at, form, .. } = s;
        let value: String = cell[at..].iter().collect();
        let says = value.chars().any(char::is_alphanumeric) || read_tf(&cell, at).is_some();
        let nothing = ["略", "无", "無", "なし", "n/a", "none"]
            .iter()
            .any(|w| value.trim().eq_ignore_ascii_case(w));
        let known = |end: Option<usize>| end.is_some_and(|e| only_punctuation(&cell, e));
        let fits = matches!(form, Form::Colon | Form::Below)
            || read_labels(&cell, at, true).is_some_and(|r| stands_alone(&cell, r.1))
            || known(read_tf(&cell, at).map(|r| r.1));
        says && !nothing && fits
    })
}

/// Does this line open the answer or the explanation of a question?
pub(super) fn opens_answer(line: &str) -> bool {
    let chars: Vec<char> = line.trim().chars().collect();
    let i = skip(&chars, 0, |c| is_open(c) || is_gap(c) || c == '#');
    if statement_at(&chars, i).is_some_and(|(at, form)| match form {
        Form::Colon => true,
        _ => read_labels(&chars, at, true).is_some_and(|(_, e)| stands_alone(&chars, e)),
    }) {
        return true;
    }
    EXPLANATION.iter().any(|w| {
        word_at(&chars, i, w).is_some_and(|end| {
            let j = skip(&chars, end, is_gap);
            chars.get(j).is_none_or(|c| is_colon(*c) || is_close(*c))
        })
    })
}

/// The question itself: the region up to its answer or explanation line (the whole region when it starts with one). An
/// English question with a Chinese explanation is an English question.
pub fn question_part(region: &str) -> &str {
    let mut at = 0;
    for line in region.split_inclusive('\n') {
        if at > 0 && !region[..at].trim().is_empty() && opens_answer(line) {
            return region[..at].trim_end();
        }
        at += line.len();
    }
    region
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hint(s: &str) -> Option<Vec<u8>> {
        answer_hint(s, false)
    }

    #[test]
    fn the_usual_ways_to_state_an_answer() {
        for (text, want) in [
            ("Q\nA. x\nB. y\n答案：B", vec![1]),
            ("【答案】A、C", vec![0, 2]),
            ("[Answer] A, C", vec![0, 2]),
            ("(答案) D", vec![3]),
            ("正解：ウ", vec![2]),
            ("答え：イ", vec![1]),
            ("正解 エ", vec![3]),
            ("正解はイです。", vec![1]),
            ("Answer: b", vec![1]),
            ("Answer B", vec![1]),
            ("答案 B", vec![1]),
            ("Key: AC", vec![0, 2]),
            ("Ans: B", vec![1]),
            ("Ans. B", vec![1]),
            ("正确答案：D", vec![3]),
            ("答案是B", vec![1]),
            ("答案为 C。", vec![2]),
            ("本题选B，因为它更稳。正确答案选B", vec![1]),
            ("The correct answer is B.", vec![1]),
            ("The correct answers are: A and C", vec![0, 2]),
            ("Correct answer: B, D", vec![1, 3]),
            ("Answer: A and C", vec![0, 2]),
            ("答案：A和C", vec![0, 2]),
            ("答案：Ａ，Ｃ", vec![0, 2]),
            ("答案：（B）", vec![1]),
            ("Answer: (A)(C)", vec![0, 2]),
            ("答案：（A）、（C）", vec![0, 2]),
            ("答案：A.C.D", vec![0, 2, 3]),
            ("Answer: A C", vec![0, 2]),
            ("答案：②", vec![1]),
            ("**Answer:** B", vec![1]),
            ("Answer: B. Thermostat", vec![1]),
            ("Answer: B Thermostat", vec![1]),
            ("Answer: B Explanation: it keeps the heat even.", vec![1]),
            ("答案：B解析：它让火力保持稳定。", vec![1]),
            ("答案：B 解析：它让火力保持稳定。", vec![1]),
            ("答案：B项正确", vec![1]),
            ("答案：\nB", vec![1]),
            // a further field behind a bare keyword
            ("答案 B 考点：保温", vec![1]),
            ("参考答案 AB 难度 易", vec![0, 1]),
            ("答案 B 分值 2", vec![1]),
            ("【答案 C 章节：3】", vec![2]),
            ("正解 イ 難易度 低", vec![1]),
            ("Answer B Difficulty: easy", vec![1]),
            ("Answer B Section 3", vec![1]),
            ("答案B 解析：好", vec![1]),
            ("题目 | 甲 | 乙 | 答案：B", vec![1]),
            ("答案 | B", vec![1]),
            // said twice, in two languages
            ("Answer: B\n答案：B", vec![1]),
            // an export of a practice site
            ("你的答案：A 正确答案：B", vec![1]),
            ("Your answer: A\nCorrect answer: B", vec![1]),
            ("正确答案：B 学生答案：C", vec![1]),
        ] {
            assert_eq!(hint(text), Some(want), "{text:?}");
        }
    }

    #[test]
    fn sentences_that_mention_an_answer_are_not_statements() {
        for text in [
            "Answer: Because the pot is hot",
            "The key point is B",
            "no keyword A B",
            "答案：略",
            "What is the best way to answer a question from a guest?",
            "Which primary key a table uses does not matter",
            "The key: a long handle",
            "monkey: a tale",
            "Answer: a thermostat",
            "Answer: A thermostat probe",
            "Answer: A or B",
            "答案：A或B",
            "答案：A类火灾",
            "答案 A 类火灾",
            "答案 A 难度太低",
            "Answer A is wrong because it is cold.",
            "Answer A Points to the lid",
            "正解：イギリス",
            "Answer: Bad",
            "Explanation: Answer A is incorrect because it is cold.",
            "解析：答案 A 错误，答案 B 错误。",
            "以下哪个答案是A公司提出的？",
            "Which answer is a tool?",
            // two statements that disagree
            "Answer: A\nmore text\nAnswer: C",
        ] {
            assert_eq!(hint(text), None, "{text:?}");
        }
        // the explanation names the wrong choices: the statement still counts
        assert_eq!(
            hint("Answer: B\nExplanation: Answer A is incorrect because it is cold. Answer D is incorrect because it is sharp."),
            Some(vec![1])
        );
        assert_eq!(
            hint("Answer: C\nExplanation: the primary key a table uses."),
            Some(vec![2])
        );
        assert_eq!(
            hint("答案：C\n解析：答案 A 错误，答案 B 错误。"),
            Some(vec![2])
        );
    }

    #[test]
    fn an_answer_may_repeat_the_texts_of_its_choices() {
        let q = "Which two?\nA. Lid, large\nB. A knife\nC. Bag\nD. Mill";
        for (answer, pos, whole) in [
            ("Correct answers: A. Lid, large, C. Bag", vec![0, 2], true),
            ("Answer: A (Lid, large), C (Bag)", vec![0, 2], true),
            ("Answer: A. Lid; C. Bag", vec![0, 2], true),
            ("Answer: A - Lid, C - Bag", vec![0, 2], true),
            ("Answer: A Lid, C Bag", vec![0, 2], true),
            ("Answer: A. Lid C. Bag", vec![0, 2], true),
            ("Answer: (A) Lid (C) Bag", vec![0, 2], true),
            (
                "Answer: A. Lid and C. Bag. Both hold the heat.",
                vec![0, 2],
                false,
            ),
            (
                "The correct answers are A. Lid and C. Bag.",
                vec![0, 2],
                true,
            ),
            ("Answer:\nA\nC", vec![0, 2], true),
            ("Answer: A\nC", vec![0, 2], true),
            ("Answer:\nA. Lid\nC. Bag", vec![0, 2], true),
            ("Answer: A, C\nExplanation: D", vec![0, 2], true),
            // one answer
            ("Answer: B. A knife", vec![1], true),
            ("Answer: C Explanation: D. Mill grinds.", vec![2], true),
            ("Answer: C. Bags hold the heat, A does not", vec![2], false),
            ("Answer: C\nD. Mill: grinds", vec![2], true),
            ("Answer: B\nC. Bag\nIs wrong.", vec![1], true),
            ("Answer: C. We talked about vitamin D. Also", vec![2], false),
        ] {
            let want = Some(Stated { pos, whole });
            assert_eq!(
                stated_answer(&format!("{q}\n{answer}"), false),
                want,
                "{answer:?}"
            );
        }
        // further labels whose texts are not the ones of the choices: no telling
        for answer in [
            "Answer: A. The cover, C. The sack",
            "Answer: A (cover), C (sack)",
        ] {
            assert_eq!(
                stated_answer(&format!("{q}\n{answer}"), false),
                None,
                "{answer:?}"
            );
        }
        let zh = "哪两种工具可以保温？\nA．锅盖\nB．刀\nC．袋子";
        for answer in [
            "答案：A（锅盖）、C（袋子）",
            "答案：A锅盖、C袋子",
            "答案：A．锅盖  C．袋子",
        ] {
            assert_eq!(
                hint(&format!("{zh}\n{answer}")),
                Some(vec![0, 2]),
                "{answer:?}"
            );
        }
        let numbered = "問1 どれですか。\n1. ふた\n2. 包丁\n3. 袋";
        assert_eq!(
            answer_hint(&format!("{numbered}\n正解：1. ふた、3. 袋"), true),
            Some(vec![0, 2])
        );
        // the number of a page
        let page = stated_answer(&format!("{numbered}\n正解：1\n3"), true);
        assert_eq!(
            page,
            Some(Stated {
                pos: vec![0],
                whole: false
            })
        );
    }

    #[test]
    fn the_wrong_choices_are_not_the_answer() {
        let q = "ア. ふた\nイ. 包丁\nウ. 袋";
        assert_eq!(hint(&format!("{q}\n不正解：イ")), None);
        assert!(!states_answer(&format!("{q}\n不正解：イ")));
        assert_eq!(hint(&format!("{q}\n正解：ア\n不正解：イ")), Some(vec![0]));
    }

    #[test]
    fn numbers_count_only_when_the_choices_are_numbered() {
        assert_eq!(answer_hint("正解：2", true), Some(vec![1]));
        assert_eq!(answer_hint("正解：２", true), Some(vec![1]));
        assert_eq!(answer_hint("Answer: 1, 3", true), Some(vec![0, 2]));
        assert_eq!(answer_hint("正解：3番", true), Some(vec![2]));
        assert_eq!(answer_hint("答案：B", true), Some(vec![1]));
        assert_eq!(answer_hint("正解：2", false), None);
        assert_eq!(answer_hint("正解：12", true), None);
        assert_eq!(answer_hint("Answer: 2nd", true), None);
    }

    #[test]
    fn true_and_false() {
        for (text, want) in [
            ("The pot is hot.\n答案：对", Some(0)),
            ("答案：错误", Some(1)),
            ("答案：正确的", Some(0)),
            ("答案：不正确", Some(1)),
            ("答案：错。解析：锅是冷的。", Some(1)),
            ("Answer: True", Some(0)),
            ("Answer: False", Some(1)),
            ("Answer: T", Some(0)),
            ("Answer: f", Some(1)),
            ("Answer: No", Some(1)),
            ("答え：はい", Some(0)),
            ("正解：いいえ", Some(1)),
            ("答え：誤り", Some(1)),
            ("正解：○", Some(0)),
            ("答案：√", Some(0)),
            ("答案：×", Some(1)),
            ("答案 错", Some(1)),
            ("Answer: Tomorrow", None),
            ("no answer here", None),
            ("答案：正常", None),
            ("答案：对流", None),
            // the explanation repeats the words
            ("答案：错\n解析：答案正确的前提不成立。", Some(1)),
            (
                "Answer: False\nExplanation: the answer true would need a lid.",
                Some(1),
            ),
            ("Answer: True\nAnswer: False", None),
        ] {
            assert_eq!(tf_hint(text), want, "{text:?}");
        }
    }

    #[test]
    fn an_answer_in_words_is_an_answer_too() {
        for text in [
            "Q?\nAnswer: a thermostat",
            "答案：恒温器",
            "答案：\n恒温器",
            "答案：B",
            "答案 对",
        ] {
            assert!(states_answer(text), "{text:?}");
        }
        for text in [
            "Q?\nA. x\nB. y",
            "答案：略",
            "答案：",
            "答案：\n解析：略",
            "Answer: ____",
            "Which answer is a tool?",
            "解析：答案 A 错误",
        ] {
            assert!(!states_answer(text), "{text:?}");
        }
    }

    #[test]
    fn the_question_part_ends_before_the_answer_or_the_explanation() {
        let q = "1. Which tool?\nA. x\nB. y";
        for rest in [
            "答案：B\n解析：好",
            "解析：答案是B",
            "【解析】因为",
            "Explanation: x",
            "Answer B",
            "答案 B 难度 易",
            "解説\nテキスト",
        ] {
            assert_eq!(question_part(&format!("{q}\n{rest}")), q, "{rest:?}");
        }
        for whole in [
            q,
            "Answer: B\nmore",
            "说明以下哪种工具更好？\n说明书上写了什么？",
            "Answer the question.\nReasonable pots?",
        ] {
            assert_eq!(question_part(whole), whole);
        }
    }
}
