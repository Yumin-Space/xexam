//! An answer key that stands apart from the questions (`Answer key: 1. B  2. C`, `1-5 ABCDA`, a table of numbers and
//! letters). The segmentation gives every question only its own lines, so without this the file's answers would be lost
//! and the model would decide them. The key is used only when the numbers leave no doubt about which question is meant.
use super::answer::{cells, digit_of, names_more, opens_answer, read_labels, read_tf};
use super::convert::{count_digits, label_of, Family};
use super::count::question_number;
use super::segment::Seg;
use crate::gen::MAX_OPTIONS_IMPORT;
use std::collections::HashMap;

/// One answer of the key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyAnswer {
    /// `B`, `AC`: 0-based positions
    Labels(Vec<u8>),
    /// `B. The lid keeps the heat.`: a letter and any text (which may name further letters)
    WithText(Vec<u8>),
    /// `2`, for choices that are numbered themselves
    Digits(Vec<u8>),
    /// `√`, `False`: 0 = true, 1 = false
    TrueFalse(u8),
}

/// Fewer entries need a title (`Answers`, `参考答案`) to be a key.
const MIN_ENTRIES: usize = 3;
/// The longest line taken for the title of a key.
const TITLE_CHARS: usize = 40;

/// The title of a key (`Answer key`, `参考答案及解析`, `【正解】`, `Practice test answers`), not a line that asks for an
/// answer (`Choose the correct answer`, `正しい答えを選びなさい`) or gives one (`正解：2`).
fn is_title(line: &str) -> bool {
    let t = line.trim().to_lowercase();
    // (`答案（第一章）`: what the brackets add does not count)
    let t = t.split(['(', '（']).next().unwrap_or("");
    let t = t.trim_matches(|c: char| !c.is_alphanumeric());
    if t.is_empty() || line.chars().count() > TITLE_CHARS {
        return false;
    }
    let asks = [
        "选", "選", "择", "擇", "哪", "どれ", "次の", "以下", "choose", "select", "which", "pick",
        "mark", "what", "find", "give", "write",
    ];
    if asks.iter().any(|w| t.contains(w)) {
        return false;
    }
    let ends = [
        "答案",
        "正解",
        "解答",
        "答え",
        "解析",
        "解説",
        "一覧",
        "answer key",
        "answer keys",
        "answers",
    ];
    let names = ["答案", "正解", "解答", "答え", "answer"];
    t.contains("answer key")
        || matches!(t, "answer" | "key" | "keys")
        || (ends.iter().any(|w| t.ends_with(w)) && names.iter().any(|w| t.contains(w)))
}

type Entry = (u64, KeyAnswer);

struct Reader<'a> {
    c: &'a [char],
    i: usize,
}

impl Reader<'_> {
    fn peek(&self) -> Option<char> {
        self.c.get(self.i).copied()
    }

    fn skip(&mut self, pred: impl Fn(char) -> bool) {
        while self.peek().is_some_and(&pred) {
            self.i += 1;
        }
    }

    fn number(&mut self) -> Option<u64> {
        let from = self.i;
        let mut n = 0u64;
        while let Some(d) = self.peek().and_then(digit_of) {
            n = n * 10 + u64::from(d);
            self.i += 1;
            if self.i - from > 4 {
                return None;
            }
        }
        (self.i > from).then_some(n)
    }

    /// The answers of a range written together or apart: `ABCDA`, `A B C D A`, `AB C D`, `√×√`.
    fn answers(&mut self, n: usize) -> Option<Vec<KeyAnswer>> {
        let mut groups: Vec<Vec<KeyAnswer>> = Vec::new();
        loop {
            let mut group = Vec::new();
            while let Some(c) = self.peek() {
                let a = match c {
                    '√' | '✓' | '✔' | '对' | 'T' => KeyAnswer::TrueFalse(0),
                    '×' | '✗' | '✘' | '错' => KeyAnswer::TrueFalse(1),
                    _ => match label_of(c) {
                        Some((f, k)) if f != Family::Lower => KeyAnswer::Labels(vec![k]),
                        _ => break,
                    },
                };
                group.push(a);
                self.i += 1;
            }
            if group.is_empty() {
                break;
            }
            groups.push(group);
            if self.peek().is_some_and(char::is_alphanumeric) {
                return None;
            }
            self.skip(|c| c.is_whitespace() || matches!(c, ',' | '，' | '、'));
        }
        // `TFT`: an F next to a T is no sixth choice
        if groups
            .iter()
            .flatten()
            .any(|a| matches!(a, KeyAnswer::TrueFalse(_)))
        {
            for a in groups.iter_mut().flatten() {
                if *a == KeyAnswer::Labels(vec![5]) {
                    *a = KeyAnswer::TrueFalse(1);
                }
            }
        }
        if groups.len() != n {
            let single = groups.concat();
            return (single.len() == n).then_some(single);
        }
        // one group per question, some with several letters
        let merge = |g: Vec<KeyAnswer>| match g.as_slice() {
            [one] => Some(one.clone()),
            _ => g
                .into_iter()
                .map(|a| match a {
                    KeyAnswer::Labels(v) => Some(v),
                    _ => None,
                })
                .collect::<Option<Vec<_>>>()
                .map(|v| KeyAnswer::Labels(v.concat())),
        };
        groups.into_iter().map(merge).collect()
    }

    /// One answer behind a number.
    fn answer(&mut self) -> Option<KeyAnswer> {
        if let Some((v, end)) = read_labels(self.c, self.i, false) {
            self.i = end;
            return Some(KeyAnswer::Labels(v));
        }
        if let Some((v, end)) = read_tf(self.c, self.i) {
            self.i = end;
            return Some(KeyAnswer::TrueFalse(v));
        }
        let d = self
            .peek()
            .and_then(digit_of)
            .filter(|d| (1..=8).contains(d))?;
        let alone = !self
            .c
            .get(self.i + 1)
            .is_some_and(|c| c.is_alphanumeric() || *c == '.');
        self.i += 1;
        alone.then(|| KeyAnswer::Digits(vec![d as u8 - 1]))
    }
}

/// Skips `Question`, `No.`, `第`, `問` in front of an entry's number.
fn skip_number_word(r: &mut Reader<'_>) {
    let rest: String = r.c[r.i..].iter().take(8).collect();
    let rest = rest.to_ascii_lowercase();
    for word in ["question", "no.", "no", "第", "問", "问", "q"] {
        if rest.starts_with(word) {
            r.i += word.chars().count();
            r.skip(|c| c.is_whitespace() || c == '.');
            return;
        }
    }
}

/// Skips `【答案】`, `答案：`, `Answer:` behind an entry's number.
fn skip_keyword(r: &mut Reader<'_>) {
    let rest: String = r.c[r.i..]
        .iter()
        .take(12)
        .collect::<String>()
        .to_lowercase();
    for (word, len) in [
        ("【答案】", 4),
        ("答案：", 3),
        ("答案:", 3),
        ("正解：", 3),
        ("answer:", 7),
    ] {
        if rest.starts_with(word) {
            r.i += len;
            r.skip(char::is_whitespace);
            return;
        }
    }
}

/// The entries of a line that holds nothing else (an explanation may follow its only entry, under a title any text
/// behind a sign: `1. B. The lid keeps heat.`); empty for any other line.
fn entries(line: &str, titled: bool) -> Vec<Entry> {
    let chars: Vec<char> = line.trim().chars().collect();
    let mut r = Reader { c: &chars, i: 0 };
    let mut out: Vec<Entry> = Vec::new();
    loop {
        r.skip(|c| {
            c.is_whitespace()
                || matches!(c, '|' | ',' | '，' | ';' | '；' | '。' | '、' | '(' | '（')
        });
        if r.peek().is_none() {
            return out;
        }
        skip_number_word(&mut r);
        let from = r.i;
        let Some(no) = r.number() else {
            return Vec::new();
        };
        r.skip(char::is_whitespace);
        // a range `1-5 ABCDA`
        if matches!(r.peek(), Some('-' | '~' | '–' | '—' | '～' | '至' | '到')) {
            let back = r.i;
            r.i += 1;
            r.skip(char::is_whitespace);
            if let Some(to) = r.number() {
                if to <= no || to - no >= 200 {
                    return Vec::new();
                }
                r.skip(|c| {
                    c.is_whitespace()
                        || matches!(c, ':' | '：' | '.' | '．' | '、' | '题' | '題' | '|')
                });
                let Some(list) = r.answers((to - no + 1) as usize) else {
                    return Vec::new();
                };
                out.extend((no..=to).zip(list));
                continue;
            }
            r.i = back;
        }
        let sep = r.i;
        r.skip(|c| {
            c.is_whitespace()
                || matches!(
                    c,
                    '.' | '．'
                        | '、'
                        | ':'
                        | '：'
                        | ')'
                        | '）'
                        | '-'
                        | '='
                        | '|'
                        | '题'
                        | '題'
                        | '问'
                        | '問'
                )
        });
        skip_keyword(&mut r);
        // `12B` without anything between is no entry
        if r.i == sep && !chars[from..sep].iter().any(|c| c.is_whitespace()) {
            return Vec::new();
        }
        let Some(a) = r.answer() else {
            return Vec::new();
        };
        out.push((no, a));
        match r.peek() {
            None => return out,
            // `1. B 解析：…`, `1. B（…）`
            Some(_) if out.len() == 1 && explains(&chars[r.i..], titled) => {
                if let Some((_, a)) = out.last_mut() {
                    if let KeyAnswer::Labels(v) = a {
                        // `1. A (Lid), C (Bag)`: more letters than the ones read
                        if names_more(&chars[r.i..], v, false) {
                            return Vec::new();
                        }
                        if v.len() == 1 {
                            *a = KeyAnswer::WithText(v.clone());
                        }
                    }
                }
                return out;
            }
            Some(c) if c.is_alphanumeric() => return Vec::new(),
            _ => {}
        }
    }
}

fn explains(rest: &[char], titled: bool) -> bool {
    let s: String = rest.iter().take(16).collect::<String>().to_lowercase();
    // (`1. B. 2. C` goes on with a number)
    let text = s.trim_start_matches(|c: char| !c.is_alphanumeric());
    if titled
        && s.trim_start()
            .starts_with(['.', '．', '-', '–', '—', ':', '：'])
        && text.chars().next().is_some_and(|c| digit_of(c).is_none())
    {
        return true;
    }
    let s = s.trim_start_matches([' ', '\u{3000}', '.', '。', '|']);
    // (`1) B (2) C`: a number in brackets is the next entry)
    if s.starts_with(['(', '（']) {
        return !s.chars().nth(1).is_some_and(|c| digit_of(c).is_some());
    }
    ["【", "解析", "解説", "说明", "explanation"]
        .iter()
        .any(|w| s.starts_with(w))
}

/// Two lines (or table rows) of numbers and the answers under them: `题号 | 1 | 2 | 3` / `答案 | B | C | A`.
fn paired(numbers: &str, answers: &str) -> Vec<Entry> {
    fn parts(line: &str) -> Vec<&str> {
        if line.contains(" | ") {
            cells(line).into_iter().filter(|c| !c.is_empty()).collect()
        } else {
            line.split_whitespace().collect()
        }
    }
    let (mut n, mut a) = (parts(numbers), parts(answers));
    if n.first().is_some_and(|c| c.parse::<u64>().is_err()) {
        n.remove(0);
        if a.len() > n.len() {
            a.remove(0);
        }
    }
    if n.len() < 2 || n.len() != a.len() {
        return Vec::new();
    }
    let answer = |s: &str| {
        let c: Vec<char> = s.chars().collect();
        let mut r = Reader { c: &c, i: 0 };
        r.answer().filter(|_| r.i == c.len())
    };
    n.iter()
        .zip(&a)
        .map(|(n, a)| Some((n.parse().ok()?, answer(a)?)))
        .collect::<Option<Vec<Entry>>>()
        .unwrap_or_default()
}

/// What a run of lines holds of a key.
#[derive(Default)]
struct Scan {
    entries: Vec<Entry>,
    /// a title stands in front of the entries
    titled: bool,
    /// the first line that belongs to the key
    start: Option<usize>,
}

fn scan(lines: &[&str]) -> Scan {
    let mut out = Scan::default();
    let mut title: Option<usize> = None;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let mut found = lines
            .get(i + 1)
            .map_or(Vec::new(), |next| paired(line, next));
        let used = if found.is_empty() { 1 } else { 2 };
        if found.is_empty() {
            found = entries(line, title.is_some());
        }
        if found.is_empty() {
            // `参考答案：1. B 2. C`, `一、单选题：1-5 ABCDA`
            if let Some((head, rest)) = line.split_once(['：', ':']) {
                found = entries(rest, false);
                if !found.is_empty() && is_title(head) {
                    title = Some(i);
                }
            }
        }
        if !found.is_empty() {
            if out.entries.is_empty() {
                out.titled = title.is_some();
                out.start = title.or(Some(i));
            }
            out.entries.extend(found);
        } else if is_title(line) {
            title = Some(i);
        }
        i += used;
    }
    out
}

/// The key among the lines the segmentation gave to the last question, with the number of lines in front of it. The
/// question's own choices may be numbered too (`1. a、b  2. a、c`), so a key starts only at a title or behind the
/// question's own answer, or it has more entries than a question has choices; without a title it has to go up to the last question.
fn swallowed(tail: &[&str], highest: u64) -> Option<(Scan, usize)> {
    let titled = |l: &str| {
        let list = |rest: &str| {
            let plain = |(_, a): &Entry| matches!(a, KeyAnswer::Digits(_));
            let list = entries(rest, false);
            list.len() >= 2 && !list.iter().any(plain)
        };
        is_title(l)
            || l.split_once(['：', ':'])
                .is_some_and(|(head, rest)| is_title(head) && list(rest))
    };
    let title = tail.iter().position(|l| titled(l));
    let answer = tail.iter().position(|l| opens_answer(l)).map(|k| k + 1);
    let marked = title.into_iter().chain(answer).min();
    let from = marked.unwrap_or(0);
    let s = scan(&tail[from..]);
    if marked.is_none() && s.entries.len() <= MAX_OPTIONS_IMPORT {
        return None;
    }
    let start = from + s.start?;
    let numbered = count_digits(&format!("-\n{}", tail[..start].join("\n"))) > 0;
    // `1. ×  2. ○  3. ×` behind numbered choices says which of them is right
    let verdicts = |s: &Scan| {
        let tf = |(_, a): &Entry| matches!(a, KeyAnswer::TrueFalse(_));
        s.entries.iter().all(tf)
    };
    // two statements and `Answer: 1. Yes 2. No`: the question's own answer
    let mut statements = 0;
    for l in &tail[..start] {
        if question_number(l) == Some(statements + 1) {
            statements += 1;
        }
    }
    let own = s.entries.iter().map(|(n, _)| *n).eq(1..=statements);
    if s.entries.len() < 2
        || (own && verdicts(&s))
        || (!s.titled && !s.entries.iter().any(|(n, _)| *n == highest))
        || (numbered && (!s.titled || verdicts(&s)))
    {
        return None;
    }
    Some((s, start))
}

/// The answers of the file's key by position in `segs`; empty without a key, or when it is not clear which question an
/// entry belongs to (numbers that start again, too many entries without a question). Key lines the segmentation gave to
/// the last question are taken off its range.
pub fn answer_key(lines: &[String], segs: &mut [Seg]) -> HashMap<usize, KeyAnswer> {
    let none = HashMap::new();
    let mut numbers: HashMap<u64, usize> = HashMap::new();
    for (k, s) in segs.iter().enumerate() {
        if let Some(n) = question_number(&lines[s.start - 1]) {
            if numbers.insert(n, k).is_some() {
                return none;
            }
        }
    }
    let (Some(&highest), Some(&last)) = (numbers.keys().max(), segs.last()) else {
        return none;
    };
    let mut free: Vec<&str> = Vec::new();
    let mut at = 1;
    for s in segs.iter() {
        free.extend(
            lines[at - 1..(s.start - 1).max(at - 1)]
                .iter()
                .map(String::as_str),
        );
        at = at.max(s.end + 1);
    }
    free.extend(
        lines[(at - 1).min(lines.len())..]
            .iter()
            .map(String::as_str),
    );
    let mut free = scan(&free);
    // without a title these may be the numbered choices of a question that was not reported
    if !free.titled && !free.entries.iter().any(|(n, _)| *n >= highest) {
        free = Scan::default();
    }
    let (mut list, mut titled) = (free.entries, free.titled);
    let tail: Vec<&str> = lines[last.start..last.end]
        .iter()
        .map(String::as_str)
        .collect();
    let cut = swallowed(&tail, highest).map(|(own, start)| {
        list.extend(own.entries);
        titled |= own.titled;
        start
    });
    if list.is_empty() || (list.len() < MIN_ENTRIES && !titled) {
        return none;
    }
    // plain numbers behind numbers (`1. 2`) are a key only under a title, and never mixed with letters
    let plain = list
        .iter()
        .filter(|(_, a)| matches!(a, KeyAnswer::Digits(_)))
        .count();
    if plain > 0 && (!titled || plain < list.len()) {
        return none;
    }
    // entries past the last question belong to questions that are not read (the limit of an import)
    list.retain(|(n, _)| *n <= highest);
    let total = list.len();
    let mut key: HashMap<u64, KeyAnswer> = HashMap::new();
    for (n, a) in list {
        if key.insert(n, a).is_some() {
            return none;
        }
    }
    let out: HashMap<usize, KeyAnswer> = key
        .into_iter()
        .filter_map(|(n, a)| numbers.get(&n).map(|k| (*k, a)))
        .collect();
    if out.is_empty() || out.len() * 5 < total * 4 {
        return none;
    }
    if let (Some(c), Some(s)) = (cut, segs.last_mut()) {
        s.end = s.start + c;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::segment::SegType;
    use super::*;

    fn labels(v: &[(usize, &[u8])]) -> HashMap<usize, KeyAnswer> {
        v.iter()
            .map(|(k, a)| (*k, KeyAnswer::Labels(a.to_vec())))
            .collect()
    }

    /// `n` questions of three lines, then `tail`; the ranges of the questions.
    fn file(n: usize, tail: &[&str]) -> (Vec<String>, Vec<Seg>) {
        let mut lines = Vec::new();
        let mut segs = Vec::new();
        for i in 1..=n {
            segs.push(Seg {
                start: lines.len() + 1,
                end: lines.len() + 3,
                kind: SegType::Single,
            });
            lines.extend([
                format!("{i}. Which pot is number {i}?"),
                "A. x".into(),
                "B. y".into(),
            ]);
        }
        lines.extend(tail.iter().map(|s| s.to_string()));
        (lines, segs)
    }

    fn read(n: usize, tail: &[&str]) -> HashMap<usize, KeyAnswer> {
        let (lines, mut segs) = file(n, tail);
        answer_key(&lines, &mut segs)
    }

    #[test]
    fn the_usual_layouts_of_a_key() {
        let want = labels(&[(0, &[1]), (1, &[0, 2]), (2, &[3])]);
        for tail in [
            &["Answer key", "1. B", "2. AC", "3. D"][..],
            &["1. B", "2. A, C", "3. D"],
            &["参考答案：1. B  2. AC  3. D"],
            &["1、B 2、AC 3、D"],
            &["1.B 2.AC 3.D"],
            &["(1) B (2) A、C (3) D"],
            &["1) B; 2) AC; 3) D"],
            &["答案", "1-3 B AC D"],
            &["第1题：B", "第2题：AC", "第3题：D"],
            &["問1 B", "問2 AC", "問3 D"],
            &["1 | B", "2 | AC", "3 | D"],
            &["题号 | 1 | 2 | 3", "答案 | B | AC | D"],
            &["1 2 3", "B AC D"],
            &["１．Ｂ　２．ＡＣ　３．Ｄ"],
            &["1. 答案：B", "2.【答案】AC", "3. D"],
            &[
                "Practice test answers",
                "Question 1: B",
                "Question 2: A and C",
                "Question 3: D",
            ],
            &["参考答案及解析", "No. 1 B", "No. 2 AC", "No. 3 D"],
        ] {
            assert_eq!(read(3, tail), want, "{tail:?}");
        }
        // a letter with a text behind it
        let text = |v: &[(usize, u8)]| -> HashMap<usize, KeyAnswer> {
            let of = |(k, a): &(usize, u8)| (*k, KeyAnswer::WithText(vec![*a]));
            v.iter().map(of).collect()
        };
        for tail in [
            &[
                "Answer key",
                "1. B. The lid keeps heat.",
                "2. A. The pot is hot.",
            ][..],
            &["Answers", "1. B - keeps heat", "2. A - hot"],
            &["Answers", "Question 1: B. The lid", "Question 2: A: hot"],
            &["Answers", "1. B (the lid)", "2. A (the pot)"],
            &["答案", "1. B：能保温", "2. A 解析：很热"],
        ] {
            assert_eq!(read(2, tail), text(&[(0, 1), (1, 0)]), "{tail:?}");
        }
        // `A (lid), C (bag)` names more than one letter: no entry
        let tail = [
            "Answers",
            "1. A (lid), C (bag)",
            "2. A. Lid, C. Bag",
            "3. B",
        ];
        assert_eq!(read(3, &tail), labels(&[(2, &[1])]));
        assert_eq!(
            read(5, &["一、单选题：1-5 ABCDA"]),
            labels(&[(0, &[0]), (1, &[1]), (2, &[2]), (3, &[3]), (4, &[0])])
        );
        assert_eq!(
            read(3, &["答案：1-3 √×√"]),
            HashMap::from([
                (0, KeyAnswer::TrueFalse(0)),
                (1, KeyAnswer::TrueFalse(1)),
                (2, KeyAnswer::TrueFalse(0))
            ])
        );
        assert_eq!(
            read(3, &["1-3 TFT"]),
            HashMap::from([
                (0, KeyAnswer::TrueFalse(0)),
                (1, KeyAnswer::TrueFalse(1)),
                (2, KeyAnswer::TrueFalse(0))
            ])
        );
        assert_eq!(
            read(2, &["正解", "1. 2", "2. 1"]),
            HashMap::from([
                (0, KeyAnswer::Digits(vec![1])),
                (1, KeyAnswer::Digits(vec![0]))
            ])
        );
    }

    #[test]
    fn what_is_no_key() {
        for tail in [
            &[
                "1. A thermostat keeps the pot warm",
                "2. A lid helps",
                "3. A spoon does not",
            ][..],
            &["1. Boil water", "2. Add salt", "3. Stir"],
            // two entries without a heading, plain numbers without one
            &["1. B", "2. C"],
            &["1. 2", "2. 1", "3. 4"],
            // numbering that starts again
            &["Answers", "1. B", "2. C", "1. A", "2. D"],
            // most entries have no question
            &["Answers", "1. B", "7. C", "8. A", "0. D"],
            &["1-3 AB"],
            &["3.5 kg of flour", "2.5 kg of rice", "1.5 l"],
        ] {
            // (question 9 exists, so the entries are not simply past the last one)
            let (mut lines, mut segs) = file(3, tail);
            lines[6] = "9. Which pot is last?".into();
            let mut same = segs.clone();
            assert!(answer_key(&lines, &mut segs).is_empty(), "{tail:?}");
            assert_eq!(segs, std::mem::take(&mut same));
        }
        // two questions with the same number: sections that start again
        let (mut lines, mut segs) = file(4, &["Answers", "1. B", "2. C", "3. A"]);
        lines[9] = "1. Which pot is it?".into();
        assert!(answer_key(&lines, &mut segs).is_empty());
    }

    #[test]
    fn a_key_the_last_question_swallowed_is_taken_off_its_range() {
        let (lines, mut segs) = file(3, &["Answer key", "1. B", "2. C", "3. A"]);
        segs[2].end = lines.len();
        let key = answer_key(&lines, &mut segs);
        assert_eq!(key, labels(&[(0, &[1]), (1, &[2]), (2, &[0])]));
        assert_eq!((segs[2].start, segs[2].end), (7, 9));
        // also behind an answer of its own, which stays
        let (lines, mut segs) = file(3, &["Answer: B", "Answer key", "1. B", "2. C", "3. B"]);
        segs[2].end = lines.len();
        assert_eq!(answer_key(&lines, &mut segs).len(), 3);
        assert_eq!(segs[2].end, 10);
        // without a title: more entries than choices
        for (n, key, end) in [(9, "1-9 ABABABABA", 27), (8, "1-8 ABABABAB", 25)] {
            let (lines, mut segs) = file(n, &[key]);
            segs[n - 1].end = lines.len();
            assert_eq!(
                answer_key(&lines, &mut segs).len(),
                if n == 9 { 9 } else { 0 }
            );
            assert_eq!(segs[n - 1].end, end);
        }
        // its own answer and explanation stay
        let (lines, mut segs) = file(3, &["Answer: B", "Explanation: it is warm."]);
        segs[2].end = lines.len();
        assert!(answer_key(&lines, &mut segs).is_empty());
        assert_eq!(segs[2].end, 11);
    }

    #[test]
    fn the_numbered_choices_of_a_question_are_no_key() {
        let pairs = [
            "正しい組み合わせはどれですか。",
            "1. a、b",
            "2. a、c",
            "3. b、c",
            "4. c、d",
        ];
        let select = [
            "正しい答えを選びなさい。",
            "1. a、b",
            "2. a、c",
            "3. b、c",
            "4. c、d",
        ];
        let answered = [
            "Which two?",
            "1. A and B",
            "2. A and C",
            "3. B and C",
            "4. C and D",
            "Answer: 3",
        ];
        let round = ["正しいですか。", "1. ○", "2. ×", "正解：2"];
        let words = ["Is it warm?", "1) True", "2) False", "Answer: 2"];
        let verdicts = [
            "どれですか。",
            "1. ふた",
            "2. 刀",
            "3. 袋",
            "4. 皿",
            "正解：1",
            "解説",
            "1. ○",
            "2. ×",
            "3. ×",
            "4. ×",
        ];
        let statements = [
            "Select Yes or No.",
            "1. The pot is hot.",
            "2. The lid is cold.",
            "Answer: 1. Yes 2. No",
        ];
        for last in [
            &pairs[..],
            &select,
            &answered,
            &round,
            &words,
            &verdicts,
            &statements,
        ] {
            // the last question is number 2 to 6
            for before in 1..=5 {
                let (mut lines, mut segs) = file(before, &[]);
                segs.push(Seg {
                    start: lines.len() + 1,
                    end: lines.len() + last.len(),
                    kind: SegType::Single,
                });
                lines.push(format!("{}. {}", before + 1, last[0]));
                lines.extend(last[1..].iter().map(|s| s.to_string()));
                let same = segs.clone();
                assert!(answer_key(&lines, &mut segs).is_empty(), "{last:?}");
                assert_eq!(segs, same, "{last:?}");
            }
        }
        // a key behind such a question is still read
        let (mut lines, mut segs) = file(2, &[]);
        lines.push("3. どれですか。".into());
        lines.extend(answered[1..].iter().map(|s| s.to_string()));
        lines.extend(["正解一覧", "1. 2", "2. 1", "3. 3"].map(String::from));
        segs.push(Seg {
            start: 7,
            end: lines.len(),
            kind: SegType::Single,
        });
        assert_eq!(answer_key(&lines, &mut segs).len(), 3);
        assert_eq!(segs[2].end, 12);
        // the choices of a question that was not reported
        let (lines, mut segs) = file(6, &pairs);
        assert!(answer_key(&lines, &mut segs).is_empty());
    }

    #[test]
    fn titles() {
        for t in [
            "Answer key",
            "ANSWERS:",
            "Answer Key – Chapter 3",
            "【参考答案】",
            "答案",
            "第一章 答案（单选）",
            "参考答案及解析",
            "正解一覧",
            "解答と解説",
            "## Answers",
            "Key",
        ] {
            assert!(is_title(t), "{t}");
        }
        for t in [
            "Choose the correct answer",
            "选择正确答案",
            "正しい答えを選びなさい。",
            "Answer: B",
            "正解：2",
            "Which of these are answers?",
            "The key point",
            "解析",
            "a lid",
        ] {
            assert!(!is_title(t), "{t}");
        }
    }

    #[test]
    fn entries_past_the_questions_that_are_read_do_not_count() {
        let (lines, mut segs) = file(6, &["1-6 ABABAB"]);
        segs.truncate(2);
        // the lines of the questions left out hold no entries
        assert_eq!(
            answer_key(&lines, &mut segs),
            labels(&[(0, &[0]), (1, &[1])])
        );
    }
}
