//! The answer letters of the six-column layout. The documented form is the letters alone (`【Answer】B`, `【Answer】C, E`); people
//! and other programs also write `B. text of the option`, a sentence, or one letter per line. A wrong key marks right answers as
//! wrong, so a text that can be read in two ways is [`Letters::Unclear`] (the row is then listed as unreadable), never a guess.
//! `question::parse_letters` stays as it was for the 3- and 4-column layouts.
use super::py_space::is_py_space;
use regex::Regex;
use std::sync::LazyLock;

/// What the answer text says.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Letters {
    Found {
        /// Upper case, sorted, each once
        letters: Vec<String>,
        /// Where the lines that belong to the answer end (a byte offset into the text): what follows is no part of it
        end: usize,
    },
    /// No option letter at all
    None,
    /// Letters, but not clearly which ones are the answer
    Unclear,
}

struct Res {
    paren: Regex,
    number: Regex,
    leading_parens: Regex,
    lead_in: Regex,
    list: Regex,
    list_then_text: Regex,
    gap: Regex,
    range: Regex,
    dot_gap: Regex,
    word_or_comma: Regex,
    marker: Regex,
    marker_inside: Regex,
    next_answer: Regex,
    joiner: Regex,
    not_before: Regex,
    wrong_one: Regex,
    not_after: Regex,
    verb: Regex,
}

#[allow(clippy::expect_used)]
fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("static regex")
}

static RES: LazyLock<Res> = LazyLock::new(|| {
    // What may stand between two letters of one list
    let one_gap = re(r"(?:[ ,，、;；/／&＆+＋·・|]|(?i:and)|と|和|与|與|及び|及|以及|および)+");
    let gap = one_gap.as_str();
    Res {
        paren: re(r"[（(][^）)]*[）)]"),
        number: re(r"^[0-9]{1,2}(?:[.．)）] |、 ?)"),
        leading_parens: re(r"^(?:\s*[（(]\s*[A-Ha-hＡ-Ｈａ-ｈ]\s*[）)][\s,，、;；/／&＆+＋]*)+"),
        lead_in: re(
            r"^(?i:(?:the )?(?:correct |right |best )?(?:answers?|options?|choices?|ans)(?: is| are)?|correct|(?:正确|正確|参考|标准)?(?:答案|正解|答え|解答|选项|選項|選択肢|应选|選|选)(?:是|为|為|は|选)?) ?[:：=]? ?",
        ),
        // "B.D" and "A. C." are lists too, as long as nothing but letters is on the line
        list: re(&format!(
            "^[A-Ha-h](?:(?:{gap}|[.．)）。])+[A-Ha-h])*[ ,，、;；.．)）。]*$"
        )),
        list_then_text: re(&format!(
            r"^([A-Ha-h](?:{gap}[A-Ha-h])*)( ?[.．、)）:：。] ?| ?[-–—]+ | [-–—]+ ?)(.+)$"
        )),
        // also "Option B and Option D"
        gap: re(&format!(
            r"^{gap}(?:(?i:(?:the )?(?:options?|choices?|answers?))|选项|選項|選択肢)? ?$"
        )),
        range: re(r"(?:^|[^A-Za-z0-9])[A-H] ?[-–—~〜～] ?[A-H](?:$|[^A-Za-z0-9])"),
        dot_gap: re(r"[.．)）。]"),
        word_or_comma: re(r"[,，、;；/／&＆+＋·・|]|(?i:and)|と|和|与|與|及|および"),
        marker: re(r"^([a-h])(?: ?[.．、)）:：。] ?| ?[-–—]+ ?| )"),
        marker_inside: re(
            r"(?:^|[ ,，、;；/。．.])([A-Ha-h])(?:[.．)）:：](?: |[^\x00-\x7f])|[、：][^A-Ha-h ])",
        ),
        next_answer: re(r"^([A-Ha-h])(?: ?[.．)）:：](?: |[^\x00-\x7f])|、)"),
        joiner: re(r"^(?:and |と|和)"),
        not_before: re(r"(?i)\b(?:not|except|but|neither|nor)\b|不|非|除|以外|错|錯|誤"),
        // "错误的是 B" answers "which one is wrong?": here the word is no negation of the letter
        wrong_one: re(
            r"(?:(?:不正确|不正確|错误|錯誤|不对|不對|不恰当|不恰當|不适当|不適當)的?(?:选项|選項|说法|說法|描述|叙述|敘述|一项|一項)?(?:是|为|為)|(?:誤っている|誤った|間違っている|不適切な)(?:もの|の|選択肢|記述)?(?:は|のは)) ?[:：]? ?$",
        ),
        not_after: re(
            r"(?i)^ ?(?:(?:is|are) (?:not|wrong|incorrect|false)\b|以外|では|でな|不|错|錯|誤)",
        ),
        verb: re(r"^(?:is|was|are|because|since|as|for|due|only|if|and)\b"),
    }
});

/// Letters written in brackets at the very start ("(B)", "（A）（C）") are the answer, not a note: the opening bracket becomes
/// spaces of the same length, so "(B) Mars" reads like "B) Mars". Every other bracketed span stays a note.
pub(super) fn unwrap_leading(ans: &str) -> String {
    let end = RES.leading_parens.find(ans).map_or(0, |m| m.end());
    let (head, tail) = ans.split_at(end);
    format!("{}{tail}", head.replace('(', " ").replace('（', "   "))
}

/// `text` with every bracketed span (a note) replaced by spaces of the same length: offsets stay, a span over two lines too.
fn without_notes(text: &str) -> String {
    RES.paren
        .replace_all(text, |c: &regex::Captures<'_>| " ".repeat(c[0].len()))
        .into_owned()
}

/// One line made comparable: full-width letters as ASCII, quotes, list bullets and list numbers away, single spaces.
fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    for c in line.chars() {
        let c = match c {
            'Ａ'..='Ｚ' | 'ａ'..='ｚ' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '「' | '」' | '『' | '』' | '“' | '”' | '‘' | '’' | '"' | '\'' | '`' | '*' | '['
            | ']' | '【' | '】' => ' ',
            c if is_py_space(c) => ' ',
            c => c,
        };
        if c != ' ' || !out.ends_with(' ') {
            out.push(c);
        }
    }
    let line = out
        .trim_matches(' ')
        .trim_start_matches(['-', '–', '—', '•', '·', '・', '▪', '✓', '✔', '→', ' ']);
    let number = RES.number.find(line).map_or(0, |m| m.end());
    line.get(number..).unwrap_or(line).to_string()
}

fn no_full_stop(s: &str) -> &str {
    s.trim_end_matches(['.', '。', '．', ' '])
}

/// The option texts in every language that lines up, prepared for [`read`].
pub(super) struct OptionTexts {
    /// Per language, per option: the plain text and the same in lower case
    langs: Vec<Vec<(String, String)>>,
}

impl OptionTexts {
    pub(super) fn new<'a>(langs: impl IntoIterator<Item = Vec<&'a str>>) -> Self {
        let one = |t: &str| {
            let t = plain(&without_notes(t));
            let t = no_full_stop(&t).to_string();
            let low = t.to_lowercase();
            (t, low)
        };
        Self {
            langs: langs
                .into_iter()
                .map(|l| l.into_iter().map(one).collect())
                .collect(),
        }
    }

    fn all(&self) -> impl Iterator<Item = &(String, String)> {
        self.langs
            .iter()
            .flatten()
            // a text of one character is no more than a letter itself
            .filter(|(t, _)| t.chars().nth(1).is_some())
    }

    /// Is this (lower-case) line the text of an option?
    fn is_text(&self, low: &str) -> bool {
        let low = no_full_stop(low);
        self.all().any(|(_, t)| t == low)
    }

    /// Is this (lower-case) line a letter with the first part of its option's text?
    fn begins_an_option(&self, low: &str) -> bool {
        let Some((letter, after)) = RES.marker.captures(low).and_then(|m| {
            let letter = m.get(1)?.as_str().bytes().next()?;
            Some((letter, low.get(m.get(0)?.end()..)?))
        }) else {
            return false;
        };
        let mut own = self
            .langs
            .iter()
            .filter_map(|l| l.get(usize::from(letter - b'a')));
        own.any(|(_, t)| t.starts_with(after))
    }

    /// "B. text of B", also several after each other ("B. Mars; D. Saturn"), with nothing else on the (lower-case) line.
    fn letters_with_text(&self, low: &str) -> Option<Vec<u8>> {
        let mut out = Vec::new();
        let mut rest = low;
        loop {
            let m = RES.marker.captures(rest)?;
            let letter = m.get(1)?.as_str().bytes().next()?;
            let after = rest.get(m.get(0)?.end()..)?;
            let tail = self
                .langs
                .iter()
                .filter_map(|l| l.get(usize::from(letter - b'a')))
                .filter(|(_, t)| !t.is_empty())
                .filter_map(|(_, t)| after.strip_prefix(t.as_str()))
                .min_by_key(|tail| tail.len())?;
            out.push(letter.to_ascii_uppercase());
            let next = tail.trim_start_matches([
                ' ', '.', '。', '．', ',', '，', '、', ';', '；', '/', '&', '+',
            ]);
            if next.is_empty() {
                return Some(out);
            }
            if next.len() == tail.len() {
                return None;
            }
            let joiner = RES.joiner.find(next).map_or(0, |m| m.end());
            rest = next.get(joiner..)?;
        }
    }
}

/// How one line gave its letters.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Form {
    Letters,
    WithText,
    Sentence,
}

enum Line {
    /// Only "The answer is:" or the like: the letters follow on the next line
    LeadIn,
    Found(Vec<u8>, Form),
    None,
    Unclear,
}

fn upper_letters(s: &str) -> Vec<u8> {
    isolated(s, false).into_iter().map(|(_, l)| l).collect()
}

/// The option letters of `s` that stand alone, upper-cased, with their byte offset. In a sentence (`strict`) only capital
/// letters count (the article "a" does not), and none that is part of a name such as "C++", "B-complex" or "E.U.".
fn isolated(s: &str, strict: bool) -> Vec<(usize, u8)> {
    let glued = |c: Option<char>, next: Option<char>| match c {
        Some(c) if c.is_ascii_alphanumeric() => true,
        Some('-' | '_' | '+' | '#' | '.') if strict => {
            matches!(c, Some('+' | '#')) || next.is_some_and(|n| n.is_ascii_alphanumeric())
        }
        _ => false,
    };
    let mut out = Vec::new();
    for (i, c) in s.char_indices() {
        let is_letter = matches!(c, 'A'..='H') || (!strict && matches!(c, 'a'..='h'));
        let mut before = s.get(..i).unwrap_or("").chars().rev();
        let mut after = s.get(i + c.len_utf8()..).unwrap_or("").chars();
        if is_letter && !glued(before.next(), before.next()) && !glued(after.next(), after.next()) {
            out.push((i, c.to_ascii_uppercase() as u8));
        }
    }
    out
}

/// A line of nothing but letters: "B", "C, E", "B and D", "A. C", "AC". `Some(None)` = letters, but in an order of dots and commas
/// that can also be an option with its text ("D. A, B").
fn bare(p: &str) -> Option<Option<Vec<u8>>> {
    let core = no_full_stop(p);
    if (2..=6).contains(&core.len()) {
        let b = core.as_bytes();
        // Lower case only in alphabetical order, so that a word ("bad", "cage") is not taken for letters
        if b.iter().all(|c| matches!(c, b'A'..=b'H'))
            || (b.iter().all(|c| matches!(c, b'a'..=b'h'))
                && b.iter().zip(b.iter().skip(1)).all(|(x, y)| x < y))
        {
            return Some(Some(b.iter().map(u8::to_ascii_uppercase).collect()));
        }
    }
    if !RES.list.is_match(p) {
        return None;
    }
    let found = isolated(p, false);
    let gaps = found.iter().zip(found.iter().skip(1)).map(|(a, b)| {
        let gap = p.get(a.0 + 1..b.0).unwrap_or("");
        RES.dot_gap.is_match(gap) && !RES.word_or_comma.is_match(gap)
    });
    let (dots, others): (Vec<bool>, Vec<bool>) = gaps.partition(|dot| *dot);
    if !dots.is_empty() && !others.is_empty() {
        return Some(None);
    }
    Some(Some(found.into_iter().map(|(_, l)| l).collect()))
}

/// The line without "The answer is", "Option", "正解は", ... in front.
fn after_lead_in(p: &str) -> &str {
    let Some(m) = RES.lead_in.find(p) else {
        return p;
    };
    let rest = p.get(m.end()..).unwrap_or("");
    // "Optional" is no "Option"
    let cut_word = m.as_str().ends_with(|c: char| c.is_ascii_alphabetic())
        && rest.starts_with(|c: char| c.is_ascii_alphabetic());
    if cut_word {
        p
    } else {
        rest
    }
}

fn read_line(line: &str, texts: &OptionTexts) -> Line {
    let p = after_lead_in(line);
    if p.is_empty() {
        return Line::LeadIn;
    }
    let low = p.to_lowercase();
    if texts.is_text(&low) || texts.is_text(&line.to_lowercase()) {
        // The text of an option instead of its letter. When it holds letters of its own ("Plan B", "AC"), they are not the answer
        return if upper_letters(p).is_empty() && bare(p).is_none() {
            Line::None
        } else {
            Line::Unclear
        };
    }
    if let Some(l) = texts.letters_with_text(&low) {
        return Line::Found(l, Form::WithText);
    }
    match bare(p) {
        Some(Some(l)) => return Line::Found(l, Form::Letters),
        Some(None) => return Line::Unclear,
        None => {}
    }
    if let Some(m) = RES.list_then_text.captures(p) {
        let (list, mark, rest) = (&m[1], m[2].trim(), &m[3]);
        let letters = upper_letters(list);
        let own = |l: &str| letters.contains(&l.as_bytes()[0].to_ascii_uppercase());
        // "B.D are right", "C、D都对": the mark may only separate two answers
        let another = isolated(rest, true).first().is_some_and(|f| f.0 == 0) && !article(rest);
        if another && mark == "、" {
            return read_sentence(p, &low, texts);
        }
        if (another && !matches!(mark, ":" | "：" | "。"))
            || bare(rest).is_some()
            // the text of another option than the letter says
            || texts.is_text(&rest.to_lowercase())
            || RES
                .marker_inside
                .captures_iter(rest)
                .any(|m| !own(&m[1]))
        {
            return Line::Unclear;
        }
        return Line::Found(letters, Form::WithText);
    }
    read_sentence(p, &low, texts)
}

/// Is the "A" this text begins with the article ("A pot of water") and not option A ("A is right")?
fn article(s: &str) -> bool {
    s.strip_prefix("A ")
        .is_some_and(|w| w.starts_with(|c: char| c.is_ascii_lowercase()) && !RES.verb.is_match(w))
}

/// A sentence: capital letters only, and they must name one answer.
fn read_sentence(p: &str, low: &str, texts: &OptionTexts) -> Line {
    if RES.range.is_match(p) {
        return Line::Unclear;
    }
    let found = isolated(p, true);
    let any = isolated(p, false);
    let capital = |at: usize| p.as_bytes().get(at).is_some_and(u8::is_ascii_uppercase);
    // Letters that would be left out here but may belong to the answer: "B+D are right", "b and D are right"
    let left_out = any.iter().filter(|(at, _)| capital(*at)).count() != found.len()
        || any.iter().zip(any.iter().skip(1)).any(|(a, b)| {
            let gap = p.get(a.0 + 1..b.0).unwrap_or("");
            capital(a.0) != capital(b.0) && RES.gap.is_match(gap) && RES.word_or_comma.is_match(gap)
        });
    if left_out && !found.is_empty() {
        return Line::Unclear;
    }
    let (Some(first), Some(last)) = (found.first(), found.last()) else {
        return Line::None;
    };
    let mut groups: Vec<Vec<u8>> = Vec::new();
    let mut prev: Option<usize> = None;
    for (at, l) in &found {
        let joined = prev.is_some_and(|b| RES.gap.is_match(p.get(b + 1..*at).unwrap_or("")));
        match groups.last_mut().filter(|_| joined) {
            Some(g) => g.push(*l),
            None => groups.push(vec![*l]),
        }
        prev = Some(*at);
    }
    for g in &mut groups {
        g.sort_unstable();
        g.dedup();
    }
    let before = p.get(..first.0).unwrap_or("");
    let before = RES
        .wrong_one
        .find(before)
        .map_or(before, |m| before.get(..m.start()).unwrap_or(""));
    let after = p.get(last.0 + 1..).unwrap_or("");
    if article(p.get(last.0..).unwrap_or(""))
        || groups.iter().any(|g| Some(g) != groups.first())
        || RES.not_before.is_match(before)
        || RES.not_after.is_match(after)
        // the letter belongs to the text of an option ("The one named Plan B")
        || texts
            .all()
            .any(|(t, l)| !isolated(t, true).is_empty() && low.contains(l.as_str()))
    {
        return Line::Unclear;
    }
    Line::Found(groups.swap_remove(0), Form::Sentence)
}

/// The letters of a text whose first line holds nothing else.
pub(super) fn only_letters(text: &str) -> Option<Vec<String>> {
    let text = without_notes(&unwrap_leading(text));
    let line = text.split('\n').map(plain).find(|p| !p.is_empty())?;
    let mut l = bare(&line)??;
    l.sort_unstable();
    l.dedup();
    Some(l.into_iter().map(|b| char::from(b).to_string()).collect())
}

/// How many lines the text of one option may take in an answer
const MAX_WRAP: usize = 40;

/// "B. Heat a pot of water and" / "wait for five minutes" / "D" / "Wait": an answer whose option text goes on below it. Gives the
/// letters and the number of lines when the lines together are the exact text of their option.
fn wrapped(lines: &[&str], texts: &OptionTexts) -> Option<(Vec<u8>, usize)> {
    let mut joined = lines.first()?.to_string();
    let mut best = None;
    for (i, line) in lines.iter().enumerate().take(MAX_WRAP).skip(1) {
        let p = plain(line);
        if bare(&p).is_some() {
            break;
        }
        joined.push(' ');
        joined.push_str(line);
        if p.is_empty() {
            continue;
        }
        let all = plain(&joined);
        let low = after_lead_in(&all).to_lowercase();
        if let Some(l) = texts.letters_with_text(&low) {
            best = Some((l, i + 1));
        } else if !texts.begins_an_option(&low) {
            break;
        }
    }
    best
}

/// Do the lines below the answer name another one? A remark on every option ("A. too flat", ...) does not.
fn another_answer(lines: &[&str], letters: &[u8], form: Form, texts: &OptionTexts) -> bool {
    for (i, line) in lines.iter().enumerate() {
        let p = plain(line);
        if p.starts_with(|c: char| c.is_ascii_uppercase()) {
            if let Some(Some(l)) = bare(&p) {
                return l.iter().any(|x| !letters.contains(x));
            }
        }
        let Some(m) = RES.next_answer.captures(&p) else {
            continue;
        };
        let letter = m[1].as_bytes()[0].to_ascii_uppercase();
        if letters.contains(&letter) {
            continue;
        }
        // "B. text" and then "D. another text": right below it that is a second answer or a remark, further down only with the
        // exact text of D
        return form == Form::WithText
            && letters.iter().all(|x| *x < letter)
            && (i == 0
                || texts.letters_with_text(&p.to_lowercase()).is_some()
                || wrapped(lines.get(i..).unwrap_or_default(), texts).is_some());
    }
    false
}

/// Reads the answer of a choice question. The answer is the first line with text; the lines after it belong to it as long as they are
/// letters only, or a letter with the exact text of its option (a remark on every option, "A. too flat", adds nothing).
pub(super) fn read(text: &str, texts: &OptionTexts) -> Letters {
    let masked = without_notes(text);
    let lines: Vec<&str> = masked.split('\n').collect();
    let mut letters: Vec<u8> = Vec::new();
    let mut form = None;
    let (mut at, mut pos, mut end) = (0, 0, 0);
    while let Some(line) = lines.get(at) {
        let rest = lines.get(at..).unwrap_or_default();
        let p = plain(line);
        let (mut used, mut found) = (1, None);
        if !p.is_empty() {
            if let Some((l, n)) = wrapped(rest, texts) {
                (used, found) = (n, Some((l, Form::WithText)));
            }
        }
        let next = rest.iter().take(used).map(|l| l.len() + 1).sum::<usize>() + pos;
        let next = next.min(text.len());
        let own_text = text.get(pos..next).unwrap_or("");
        pos = next;
        at += used;
        if p.is_empty() {
            // A line with nothing but a note belongs to the answer
            if form.is_some() && !own_text.trim().is_empty() {
                end = next;
            }
            continue;
        }
        if found.is_none() && form.is_none() {
            match read_line(&p, texts) {
                Line::LeadIn => continue,
                Line::None => return Letters::None,
                Line::Unclear => return Letters::Unclear,
                Line::Found(l, f) => found = Some((l, f)),
            }
        } else if found.is_none() {
            let more = match bare(&p) {
                Some(l) => l,
                None => texts.letters_with_text(&p.to_lowercase()),
            };
            found = more.map(|l| (l, Form::Letters));
        }
        let Some((more, f)) = found else {
            if form.is_some_and(|f| another_answer(rest, &letters, f, texts)) {
                return Letters::Unclear;
            }
            break;
        };
        letters.extend(more);
        form = form.or(Some(f));
        end = next;
    }
    if letters.is_empty() {
        return Letters::None;
    }
    letters.sort_unstable();
    letters.dedup();
    Letters::Found {
        letters: letters
            .into_iter()
            .map(|b| char::from(b).to_string())
            .collect(),
        end,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const EN: [&str; 5] = [
        "Mercury",
        "Heat a pot of water",
        "Plan B",
        "Both A and B",
        "Saturn (ringed)",
    ];
    const ZH: [&str; 5] = ["水星", "烧一锅水", "乙计划", "A 和 B 都对", "土星"];

    fn read_with(options: &[&str], ans: &str) -> String {
        let texts = OptionTexts::new([options.to_vec(), ZH.to_vec()]);
        match read(&unwrap_leading(ans), &texts) {
            Letters::Found { letters, .. } => letters.join(""),
            Letters::None => "none".to_string(),
            Letters::Unclear => "unclear".to_string(),
        }
    }

    /// Every way to write an answer that was thought of, with the result it must give. Options A-E: see [`EN`] and [`ZH`].
    #[test]
    fn answer_notations() {
        let table: &[(&str, &str)] = &[
            // letters only
            ("B", "B"),
            ("b", "B"),
            ("B.", "B"),
            ("B。", "B"),
            ("  B  ", "B"),
            ("A、C", "AC"),
            ("C, E", "CE"),
            ("C,E", "CE"),
            ("E; C", "CE"),
            ("C / E", "CE"),
            ("C & E", "CE"),
            ("C+E", "CE"),
            ("C and E", "CE"),
            ("A, B, and E", "ABE"),
            ("a, c", "AC"),
            ("C和E", "CE"),
            ("CとE", "CE"),
            ("C・E", "CE"),
            (" A B C", "ABC"),
            ("A、A、B", "AB"),
            ("B.D", "BD"),
            ("A. C. E.", "ACE"),
            // glued
            ("AC", "AC"),
            ("BA", "AB"),
            ("ac", "AC"),
            ("ABCDEFGH", "none"),
            ("CAT", "none"),
            ("bad", "none"),
            ("Bad", "none"),
            // full-width letters
            ("Ｂ", "B"),
            ("Ｃ、Ｅ", "CE"),
            ("ＡＣ", "AC"),
            // brackets: at the start they hold the answer, later a note
            ("(B)", "B"),
            ("（Ｂ）", "B"),
            ("(A)(C)", "AC"),
            ("(A), (C)", "AC"),
            ("(B) Heat a pot", "B"),
            ("A（B）", "A"),
            ("B（理由略）", "B"),
            ("B (not A, which is\ntoo slow)", "B"),
            // quotes, bold, bullets
            ("「B」", "B"),
            ("「B」「E」", "BE"),
            ("**B**", "B"),
            ("- B", "B"),
            ("[B]", "B"),
            // a letter with text: the exact text, another wording, letters inside the text
            ("B. Heat a pot of water", "B"),
            ("B) heat a pot of water.", "B"),
            ("B: Heat a pot", "B"),
            ("B - Heat a pot", "B"),
            ("B、烧一锅水", "B"),
            ("C. Plan B", "C"),
            ("C Plan B", "C"),
            ("D. Both A and B", "D"),
            ("D: A and B are true", "D"),
            ("E. Saturn (ringed)", "E"),
            ("E。A、C、D 都不对", "E"),
            ("B, E: both are hot", "BE"),
            ("B. Heat a pot of water; E. Saturn", "BE"),
            ("B. Heat a pot of water and E. Saturn", "BE"),
            // ... that contradicts itself or holds a second one
            ("A. Plan B", "unclear"),
            ("B. foo D. bar", "unclear"),
            ("A: wrong, B: right", "unclear"),
            ("D. A, B", "unclear"),
            // the text of an option without its letter
            ("Mercury", "none"),
            ("Plan B", "unclear"),
            ("Both A and B", "unclear"),
            // ranges and alternatives
            ("A-C", "unclear"),
            ("A–C", "unclear"),
            ("A - C", "unclear"),
            ("A~C", "unclear"),
            ("A to C", "unclear"),
            ("B or C", "unclear"),
            ("B: D", "unclear"),
            // sentences
            ("Option B", "B"),
            ("Option C: Plan B", "C"),
            ("The answer is b", "B"),
            ("The correct answers are B and D.", "BD"),
            ("Answer: B", "B"),
            ("答えはB。", "B"),
            ("正解はBとDです", "BD"),
            ("正确答案是B、D", "BD"),
            ("应选 B", "B"),
            ("B is correct", "B"),
            ("A is correct", "A"),
            ("B is right because B boils", "B"),
            ("B, D because they boil", "BD"),
            ("B、D都对", "BD"),
            ("B.D are right", "unclear"),
            ("B. A big pot", "B"),
            ("B: A is too slow", "B"),
            ("B is correct, A is too slow", "unclear"),
            ("B，因为A太慢", "unclear"),
            ("A pot of water", "unclear"),
            ("a pot of water", "none"),
            ("B+D are right", "none"),
            ("b and D are right", "unclear"),
            ("Not a grade B+", "none"),
            ("All except B", "unclear"),
            ("not A", "unclear"),
            ("除了B都对", "unclear"),
            ("B以外", "unclear"),
            ("Optional", "none"),
            ("Use C++", "none"),
            ("わからない", "none"),
            ("A1", "none"),
            ("Z", "none"),
            // one per line
            ("\n\nB", "B"),
            ("B\nD", "BD"),
            ("B\n\nD\n", "BD"),
            ("- B\n- D", "BD"),
            ("(B)\n(D)", "BD"),
            ("1. B\n2. D", "BD"),
            ("B and\nD", "BD"),
            ("The answers are:\nB\nD", "BD"),
            ("B. Heat a pot of water\nE. Saturn", "BE"),
            ("B. 烧一锅水\nE. 土星", "BE"),
            ("B. Heat a pot of water\nE. Saturm", "unclear"),
            // text under the answer adds no letters
            ("B\nA. too flat\nB. right\nC. too thin", "B"),
            ("B. Heat a pot of water\nA. too flat\nC. too thin", "B"),
            ("B\nBecause A is flat", "B"),
            ("B\nA pot is enough.", "B"),
            ("B. Heat a pot of water\ne.g. for tea", "B"),
            // the text of an option over several lines
            ("B. Heat a pot\nof water", "B"),
            ("The answers are B. Heat a pot\nof water\nE. Saturn", "BE"),
            ("B. Heat a pot\nof water\nE. Saturn", "BE"),
            ("A. Mercury\nB. Heat a\npot of\nwater", "AB"),
            ("B\nHeat a pot of water\nE\nSaturn", "BE"),
            // ... that is not the exact text, with another answer below
            ("B. Heat a pot\nof wine\nE. Saturn", "unclear"),
            ("B. Heat a pot\nof wine\nIt boils.", "B"),
            ("B. Heat a pot\nof wine\nA. too flat\nE. Saturn", "B"),
            ("B\nHeat a pot of wine\nE\nSaturn", "unclear"),
            ("B\nIt boils.\nB", "B"),
            // several options, each with the word
            ("Option B and Option E", "BE"),
            ("Option B, Option E", "BE"),
            ("选项B和选项E", "BE"),
            ("選択肢Bと選択肢E", "BE"),
            ("Option B or Option E", "unclear"),
            // the wrong one is asked for
            ("The incorrect statement is B", "B"),
            ("错误的是B", "B"),
            ("不正确的是 B", "B"),
            ("不正确的选项是：B、E", "BE"),
            ("誤っているのはBです", "B"),
            ("除了B，错误的是E", "unclear"),
            ("正确的是B，错误的是E", "unclear"),
            ("错误的不是B", "unclear"),
        ];
        for (ans, want) in table {
            assert_eq!(read_with(&EN, ans), *want, "{ans:?}");
        }
        // An option whose text looks like letters
        let power = ["AC", "DC", "D", "E. coli"];
        for (ans, want) in [
            ("AC", "unclear"),
            ("A. AC", "A"),
            ("B: DC", "B"),
            ("C. D", "C"),
            ("E. coli", "unclear"),
            ("D. E. coli", "D"),
            ("A, B", "AB"),
        ] {
            assert_eq!(read_with(&power, ans), want, "{ans:?}");
        }
    }

    #[test]
    fn the_answer_ends_where_other_text_begins() {
        let texts = OptionTexts::new([EN.to_vec()]);
        for (text, answer) in [
            ("B (sure)\nBecause it boils.", "B (sure)\n"),
            ("B\n（把握度：高）\n因为会沸腾。", "B\n（把握度：高）\n"),
            ("B\nD\n\n(Why?) It boils.", "B\nD\n"),
            ("B", "B"),
        ] {
            let Letters::Found { end, .. } = read(text, &texts) else {
                panic!("{text:?}");
            };
            assert_eq!(&text[..end], answer, "{text:?}");
        }
    }
}
