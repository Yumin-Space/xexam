//! Text helpers of the checks (GP-4): language ratios, letter references, option labels, positional options.
//! Char scanners only, no regex crate.

/// Hiragana and Katakana letters (not the middle dot U+30FB and not the long-vowel mark U+30FC).
pub fn is_kana(c: char) -> bool {
    matches!(c as u32, 0x3041..=0x3096 | 0x30A1..=0x30FA)
}

/// Han ideographs (CJK extension A, the unified block and the compatibility block).
pub fn is_han(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF)
}

/// Length in characters (Unicode scalar values).
pub fn chars(s: &str) -> usize {
    s.chars().count()
}

struct Counts {
    letters: usize,
    ascii: usize,
    han: usize,
    kana: usize,
}

fn counts(s: &str) -> Counts {
    let mut c = Counts {
        letters: 0,
        ascii: 0,
        han: 0,
        kana: 0,
    };
    for ch in s.chars() {
        if ch.is_alphabetic() {
            c.letters += 1;
            if ch.is_ascii_alphabetic() {
                c.ascii += 1;
            }
            if is_han(ch) {
                c.han += 1;
            }
            if is_kana(ch) {
                c.kana += 1;
            }
        }
    }
    c
}

/// The text without what stands in quotation marks or brackets: a question about a language quotes that language. An
/// opening mark that never closes is an ordinary character.
fn outside_quotes(s: &str) -> String {
    let v: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < v.len() {
        let close: &[char] = match v[i] {
            '「' => &['」'],
            '『' => &['』'],
            '“' => &['”'],
            '"' => &['"'],
            '（' | '(' => &['）', ')'],
            _ => &[],
        };
        match v[i + 1..].iter().position(|c| close.contains(c)) {
            Some(n) => {
                out.push(' ');
                i += n + 2;
            }
            None => {
                out.push(v[i]);
                i += 1;
            }
        }
    }
    out
}

/// English: Han and kana together at most 10 % of the letters, ASCII letters at least 60 %, in the whole text or in the
/// text around its quotations.
pub fn looks_english(s: &str) -> bool {
    let ok = |c: Counts| {
        c.letters > 0 && (c.han + c.kana) * 10 <= c.letters && c.ascii * 10 >= c.letters * 6
    };
    ok(counts(s)) || ok(counts(&outside_quotes(s)))
}

/// Simplified Chinese: at least one Han character and no kana; a text that quotes Japanese may keep a little kana
/// (at most 20 % of the letters) around the quotations.
pub fn looks_chinese(s: &str) -> bool {
    let c = counts(s);
    if c.han == 0 || c.kana == 0 {
        return c.han >= 1;
    }
    let o = counts(&outside_quotes(s));
    o.han >= 1 && o.kana * 5 <= o.letters
}

/// Japanese: at least one kana.
pub fn looks_japanese(s: &str) -> bool {
    counts(s).kana >= 1
}

/// An upper-case A-F or a full-width Ａ-Ｆ.
fn is_option_letter(c: char) -> bool {
    matches!(c, 'A'..='F' | 'Ａ'..='Ｆ')
}

fn is_space(c: char) -> bool {
    matches!(c, ' ' | '\u{3000}' | '\u{00A0}' | '\t')
}

fn skip(v: &[char], mut i: usize, pred: impl Fn(char) -> bool) -> usize {
    while i < v.len() && pred(v[i]) {
        i += 1;
    }
    i
}

fn starts_with_at(v: &[char], i: usize, pat: &str) -> bool {
    let p: Vec<char> = pat.chars().collect();
    v.len() >= i + p.len() && v[i..i + p.len()] == p[..]
}

fn starts_with_ci(v: &[char], i: usize, pat: &str) -> Option<usize> {
    let p: Vec<char> = pat.chars().collect();
    if v.len() < i + p.len() {
        return None;
    }
    let ok = v[i..i + p.len()]
        .iter()
        .zip(&p)
        .all(|(a, b)| a.to_ascii_lowercase() == *b);
    ok.then_some(p.len())
}

/// A letter reference in an explanation or an option, e.g. "Option B", "answer: C", "选项 C", "C项", "Ａが正しい", "B is
/// correct because …", "A错误", "答案是B". The letter is always upper case (a lower-case "a" is an English word). The same
/// scanner finds what [`fix_letter_refs`] rewrites, so nothing is refused that the repair passed over.
pub fn has_letter_ref(s: &str) -> bool {
    has_letter_ref_in(s, false)
}

/// [`has_letter_ref`] for a text of a question whose stem uses letters as names (`named`, see [`names_letters`]).
pub fn has_letter_ref_in(s: &str, named: bool) -> bool {
    let v: Vec<char> = s.chars().collect();
    !letter_ref_positions(&v, named).is_empty()
}

/// `true` when a stem calls two or more things by letters ("Technician A says … Technician B says …", "主机A和主机B"):
/// "A is right" in such a question is about that thing, not about an option.
pub fn names_letters(stem: &str) -> bool {
    let v: Vec<char> = stem.chars().collect();
    let mut seen = [false; 6];
    for j in 0..v.len() {
        let slash = |i: usize| v.get(i).is_some_and(|c| matches!(c, '/' | '／'));
        if !bare_letter(&v, j) || dotted_name(&v, j + 1) || slash(j + 1) || (j > 0 && slash(j - 1))
        {
            continue;
        }
        // "A user signs in": the article
        let article = v[j] == 'A'
            && next_in_list(&v, j).is_none()
            && v.get(j + 1) == Some(&' ')
            && v.get(j + 2).is_some_and(|c| c.is_ascii_alphabetic());
        if !after_option_word(&v, j) && (after_noun(&v, j) || !article) {
            if let Some(k) = letter_index(v[j]) {
                seen[k] = true;
            }
        }
    }
    seen.iter().filter(|x| **x).count() >= 2
}

/// The option index of an option letter (A..F, full width too).
fn letter_index(c: char) -> Option<usize> {
    match c {
        'A'..='F' => Some(c as usize - 'A' as usize),
        'Ａ'..='Ｆ' => Some(c as usize - 'Ａ' as usize),
        _ => None,
    }
}

/// A separator inside a list of option letters at `i` ("、", ",", "/", "和", "と", " and ", " nor " …): its length.
fn list_separator(v: &[char], i: usize) -> Option<usize> {
    if i < v.len()
        && matches!(
            v[i],
            '、' | ',' | '，' | '/' | '／' | '和' | '与' | '及' | 'と' | 'や' | '&' | '＆'
        )
    {
        return Some(1);
    }
    for w in ["and", "or", "nor"] {
        if let Some(len) = starts_with_ci(v, i, w) {
            let before = i == 0 || !v[i - 1].is_alphabetic();
            let after = i + len >= v.len() || !v[i + len].is_alphabetic();
            if before && after {
                return Some(len);
            }
        }
    }
    None
}

/// A bare option letter at `j`: not glued to another ASCII letter or digit on either side, and not a part of a name such
/// as "C++", "B-tree" or "USB-C".
fn bare_letter(v: &[char], j: usize) -> bool {
    j < v.len()
        && is_option_letter(v[j])
        && (j == 0 || !v[j - 1].is_ascii_alphanumeric())
        && !(j + 1 < v.len() && v[j + 1].is_ascii_alphanumeric())
        && !(j > 1 && v[j - 1] == '-' && v[j - 2].is_ascii_alphanumeric())
        && !name_goes_on(v, j)
}

/// The letter at `j` starts a name: "C++", "C#", "B-tree", "D-Bus" (a range such as "A-C" is none).
fn name_goes_on(v: &[char], j: usize) -> bool {
    let at = |i: usize| v.get(i).copied().unwrap_or(' ');
    match at(j + 1) {
        '+' | '#' | '＋' | '＃' => true,
        '-' => {
            at(j + 2).is_ascii_alphanumeric()
                && !(is_option_letter(at(j + 2)) && !at(j + 3).is_ascii_alphanumeric())
        }
        _ => false,
    }
}

/// The character at `end`, right after a letter, belongs to a name or a path: "E. coli", "A.I.", "C:\\".
fn dotted_name(v: &[char], end: usize) -> bool {
    let at = |i: usize| v.get(i).copied().unwrap_or(' ');
    match at(end) {
        '.' => {
            at(end + 1).is_ascii_alphanumeric()
                || (at(end + 1) == ' ' && at(end + 2).is_ascii_lowercase())
        }
        ':' => matches!(at(end + 1), '\\' | '/'),
        _ => false,
    }
}

/// The bracket around a letter at `j`, "(B)" / "（B）": the letter with it starts one character earlier and ends one later.
fn bracketed(v: &[char], j: usize) -> bool {
    j > 0 && j + 1 < v.len() && matches!(v[j - 1], '(' | '（') && matches!(v[j + 1], ')' | '）')
}

/// First index of the letter token at `j` (its bracket included) and the index after it.
fn token(v: &[char], j: usize) -> (usize, usize) {
    if bracketed(v, j) {
        (j - 1, j + 2)
    } else {
        (j, j + 1)
    }
}

/// The letter of a token that starts at `i`: a bare letter or one in brackets.
fn letter_from(v: &[char], i: usize) -> Option<usize> {
    if bare_letter(v, i) {
        return Some(i);
    }
    (bare_letter(v, i + 1) && bracketed(v, i + 1)).then_some(i + 1)
}

/// The letter of a token that ends just before `end`.
fn letter_until(v: &[char], end: usize) -> Option<usize> {
    if end >= 1 && bare_letter(v, end - 1) {
        return Some(end - 1);
    }
    (end >= 2 && bare_letter(v, end - 2) && bracketed(v, end - 2)).then(|| end - 2)
}

fn skip_back(v: &[char], mut i: usize) -> usize {
    while i > 0 && is_space(v[i - 1]) {
        i -= 1;
    }
    i
}

/// The next letter of a list ("A and B", "A、B", "A, B, and C") after the letter at `j`.
fn next_in_list(v: &[char], j: usize) -> Option<usize> {
    let mut i = skip(v, token(v, j).1, is_space);
    i = skip(v, i + list_separator(v, i)?, is_space);
    if let Some(len) = list_separator(v, i) {
        i = skip(v, i + len, is_space);
    }
    letter_from(v, i).filter(|&n| !dotted_name(v, token(v, n).1))
}

/// The letter before the one at `j` in a list.
fn prev_in_list(v: &[char], j: usize) -> Option<usize> {
    let sep_before =
        |end: usize| (1..=3).find(|&len| end >= len && list_separator(v, end - len) == Some(len));
    let mut i = skip_back(v, token(v, j).0);
    i = skip_back(v, i - sep_before(i)?);
    if let Some(len) = sep_before(i) {
        i = skip_back(v, i - len);
    }
    letter_until(v, i)
}

/// The first letter of the list around the one at `j`.
fn list_start(v: &[char], mut j: usize) -> usize {
    while let Some(p) = prev_in_list(v, j) {
        j = p;
    }
    j
}

/// `true` when the letter at `j` stands on its own: at the start of the text or of a sentence, after a comma or a bracket,
/// or after a joining word, but not after a noun ("Plan A", "方案A"). In a list the first letter decides. `sentence`: only
/// the start of a sentence counts.
fn stands_alone(v: &[char], j: usize, sentence: bool) -> bool {
    let i = skip_back(v, token(v, list_start(v, j)).0);
    if i == 0
        || (is_mark(v[i - 1]) && !(sentence && matches!(v[i - 1], ',' | '，' | '、' | ':' | '：')))
        || matches!(v[i - 1], '(' | '（' | '[' | '【' | '-' | '*' | '•')
    {
        return true;
    }
    if sentence {
        return false;
    }
    if v[i - 1].is_ascii_alphabetic() {
        return [
            "although",
            "and",
            "because",
            "both",
            "but",
            "choosing",
            "either",
            "hence",
            "however",
            "neither",
            "only",
            "selecting",
            "since",
            "so",
            "that",
            "therefore",
            "thus",
            "unlike",
            "whereas",
            "while",
            "why",
        ]
        .contains(&word_before(v, i).as_str());
    }
    let before: String = v[i.saturating_sub(2)..i].iter().collect();
    [
        "所以", "因此", "因为", "只有", "其中", "但是", "可见", "其余", "其他", "唯一", "而", "但",
        "故", "选",
    ]
    .iter()
    .any(|w| before.ends_with(w))
}

/// The word that ends just before `i`, in lower case.
fn word_before(v: &[char], i: usize) -> String {
    let mut w = i;
    while w > 0 && v[w - 1].is_alphabetic() {
        w -= 1;
    }
    v[w..i].iter().collect::<String>().to_lowercase()
}

/// The letter at `j` (or its list) follows a word for an option or an answer: "Option A", "选项A", "正解A".
fn after_option_word(v: &[char], j: usize) -> bool {
    let word = word_before(v, skip_back(v, token(v, list_start(v, j)).0));
    [
        "answer", "answers", "option", "options", "choice", "choices",
    ]
    .contains(&word.as_str())
        || ["选项", "答案", "選択肢", "正解", "正答", "解答", "答え"]
            .iter()
            .any(|w| word.ends_with(w))
}

/// The letter at `j` (or its list) is the name of something, right after its noun: "Statement A", "主机A", "説明A". A
/// joining word, an option word or a Japanese particle is no such noun.
fn after_noun(v: &[char], j: usize) -> bool {
    let i = skip_back(v, token(v, list_start(v, j)).0);
    i > 0
        && v[i - 1].is_alphabetic()
        && !matches!(v[i - 1] as u32, 0x3041..=0x3096)
        && !stands_alone(v, j, false)
        && !after_option_word(v, j)
}

/// Punctuation that ends or divides a sentence, or a line break.
fn is_mark(c: char) -> bool {
    matches!(
        c,
        '.' | ','
            | ';'
            | ':'
            | '!'
            | '?'
            | '。'
            | '．'
            | '，'
            | '、'
            | '；'
            | '：'
            | '！'
            | '？'
            | '\n'
    )
}

/// The end of the text, a mark, a closing bracket or quotation mark, or a dash at `i`.
fn ends_at(v: &[char], i: usize) -> bool {
    let i = skip(v, i, is_space);
    i >= v.len()
        || is_mark(v[i])
        || matches!(
            v[i],
            ')' | '）' | ']' | '】' | '—' | '"' | '”' | '」' | '』'
        )
        || (matches!(v[i], '-' | '–') && v.get(i + 1).is_some_and(|c| is_space(*c)))
}

/// Words after which a clause about an option goes on.
const GOES_ON: [&str; 6] = ["because", "since", "as", "and", "but", "while"];

/// The index after one of `words` at `i` (whole words for letters), if any; put longer words first.
fn word_at(v: &[char], i: usize, words: &[&str]) -> Option<usize> {
    words.iter().find_map(|w| {
        let end = i + starts_with_ci(v, i, w)?;
        let whole = !w.is_ascii() || end >= v.len() || !v[end].is_alphanumeric();
        whole.then_some(end)
    })
}

/// A verdict on an option after its letter: "is correct because", "are both wrong.", "is the right answer", "正确，",
/// "也不对。", "是错误的", "是正确答案". Only when the clause ends there, so "A正确处理…" and "C is right-handed" are ordinary text.
/// `Some(true)` = "is true." / "is false.": A and B may as well be the conditions of a logic question ("When A is true, B
/// is false"), so this counts only as a whole sentence.
fn verdict_at(v: &[char], i: usize) -> Option<bool> {
    let i = skip(v, i, is_space);
    if let Some(mut j) = word_at(v, i, &["is", "are"]) {
        j = skip(v, j, is_space);
        for more in [&["not", "also", "both", "all"][..], &["the"], &["only"]] {
            if let Some(k) = word_at(v, j, more) {
                j = skip(v, k, is_space);
            }
        }
        if let Some(k) = word_at(v, j, &["true", "false"]) {
            return ends_at(v, k).then_some(true);
        }
        let mut k = word_at(v, j, &["correct", "incorrect", "right", "wrong"])?;
        if let Some(n) = word_at(
            v,
            skip(v, k, is_space),
            &[
                "answer", "answers", "option", "options", "choice", "choices",
            ],
        ) {
            k = n;
        }
        return (ends_at(v, k) || word_at(v, skip(v, k, is_space), &GOES_ON).is_some())
            .then_some(false);
    }
    let links = [
        "也是", "都是", "才是", "就是", "均为", "均", "是", "为", "也", "都",
    ];
    let j = word_at(v, i, &links).unwrap_or(i);
    let j = word_at(v, j, &["唯一"]).unwrap_or(j);
    let k = word_at(v, j, &["不正确", "正确", "错误", "不对", "对", "错"])?;
    let k = word_at(v, k, &["的"]).unwrap_or(k);
    let k = word_at(v, k, &["答案", "选项", "选择"]).unwrap_or(k);
    (ends_at(v, k) || word_at(v, k, &["因为"]).is_some()).then_some(false)
}

/// The clause ends after the letter at `j` or after the list it opens, or goes on with one of `tails`; so "The answer is
/// C++", "… is E. coli" and "答案为A/B测试" name no option.
fn answer_ends(v: &[char], j: usize, tails: &[&str]) -> bool {
    let end = token(v, j).1;
    let done = !dotted_name(v, end)
        && (ends_at(v, end)
            || matches!(v.get(skip(v, end, is_space)), Some('(' | '（'))
            || word_at(v, skip(v, end, is_space), tails).is_some()
            || verdict_at(v, end).is_some());
    done || next_in_list(v, j).is_some_and(|n| answer_ends(v, n, tails))
}

/// The letter after a phrase that names the answer: "The answer is B", "答案是B", "故选B", "正解はBです", "正しいのはBです".
fn named_answer(v: &[char], i: usize) -> Option<usize> {
    let gap = |j: usize| skip(v, j, |c| is_space(c) || matches!(c, ':' | '：' | '】'));
    let word_ok = i == 0 || !v[i - 1].is_alphabetic();
    if word_ok {
        let nouns = [
            "answers", "answer", "options", "option", "choices", "choice",
        ];
        if let Some(j) = word_at(v, i, &nouns) {
            let j = word_at(v, skip(v, j, is_space), &["is", "are"])?;
            return letter_from(v, gap(j)).filter(|&l| answer_ends(v, l, &GOES_ON));
        }
    }
    if let Some(j) = word_at(
        v,
        i,
        &[
            "答案",
            "正确的是",
            "故选",
            "应选择",
            "应选",
            "所以选",
            "因此选",
            "本题选",
        ],
    ) {
        let j = gap(j);
        let j = word_at(v, j, &["应该是", "应为", "应选", "是", "为", "选"]).unwrap_or(j);
        let tails = ["因为", "而", "不是", "两项", "项", "选项"];
        return letter_from(v, gap(j)).filter(|&l| answer_ends(v, l, &tails));
    }
    let phrases = [
        "正解",
        "正答",
        "答え",
        "正しいの",
        "誤っているの",
        "適切なの",
    ];
    if let Some(j) = word_at(v, i, &phrases) {
        let j = gap(j);
        let j = word_at(v, j, &["は、", "は"]).unwrap_or(j);
        let tails = [
            "です",
            "でした",
            "で、",
            "であ",
            "だ",
            "となる",
            "になる",
            "のみ",
        ];
        return letter_from(v, gap(j)).filter(|&l| answer_ends(v, l, &tails));
    }
    None
}

/// Letters that open a sentence as a label, "A: too short. B: sharp." ("C:\\" is a path).
fn labels_in_text(v: &[char]) -> Vec<usize> {
    let mut out = Vec::new();
    for j in 0..v.len() {
        if !bare_letter(v, j) {
            continue;
        }
        let (start, end) = token(v, j);
        let colon = skip(v, end, is_space);
        if colon >= v.len() || !matches!(v[colon], ':' | '：') {
            continue;
        }
        if v.get(colon + 1).is_some_and(|c| matches!(c, '\\' | '/')) {
            continue;
        }
        let b = skip_back(v, start);
        if b == 0
            || matches!(
                v[b - 1],
                '.' | '。' | ';' | '；' | '!' | '！' | '?' | '？' | '\n' | '-' | '*' | '•'
            )
        {
            out.push(j);
        }
    }
    let two = out.first().is_some_and(|&a| {
        out.iter()
            .any(|&b| letter_index(v[a]) != letter_index(v[b]))
    });
    if two {
        out
    } else {
        Vec::new()
    }
}

/// Positions of the letters that name an option. Where a pattern is also the start of an ordinary word it does not count
/// ("A项目" is project A, "Cが正常" is "C works normally"); the other letters of a list around a matched one count too
/// ("Options A and B", "A、B项", "AとBが正しい"). `named`: the letters are names of things in the question, so a verdict or a
/// label is about those; the same holds when the text itself judges a named thing ("Statement A is correct, but B is
/// wrong").
fn letter_ref_positions(v: &[char], named: bool) -> Vec<usize> {
    let mut out = Vec::new();
    let mut named = named;
    let mut judged = Vec::new();
    // the letter after a word, in brackets or not
    let letter_at = |j: usize, ascii_only: bool| {
        if j < v.len()
            && is_option_letter(v[j])
            && !name_goes_on(v, j)
            && !(j + 1 < v.len()
                && if ascii_only {
                    v[j + 1].is_ascii_alphabetic()
                } else {
                    v[j + 1].is_alphabetic()
                })
        {
            return Some(j);
        }
        letter_from(v, j)
    };
    for i in 0..v.len() {
        let word_ok = i == 0 || !v[i - 1].is_alphabetic();
        if word_ok {
            for w in ["options", "option", "choice", "answer"] {
                if let Some(len) = starts_with_ci(v, i, w) {
                    let j = skip(v, i + len, |c| is_space(c) || c == ':' || c == '：');
                    out.extend(letter_at(j, false));
                    break;
                }
            }
        }
        for w in ["选项", "選択肢"] {
            if starts_with_at(v, i, w) {
                let j = skip(v, i + w.chars().count(), is_space);
                out.extend(letter_at(j, true));
            }
        }
        out.extend(named_answer(v, i));
        if is_option_letter(v[i]) && (i == 0 || !v[i - 1].is_ascii_alphanumeric()) {
            let j = skip(v, token(v, i).1, is_space);
            let at = |s: &str, not_next: &[char]| {
                let n = s.chars().count();
                starts_with_at(v, j, s) && !(j + n < v.len() && not_next.contains(&v[j + n]))
            };
            if at("选项", &[]) || at("项", &['目']) {
                out.push(i);
            }
            let ja = at("が正", &['常'])
                || at("は正", &['常'])
                || at("が誤", &[])
                || at("は誤", &[])
                || at("が不正", &[])
                || at("は不正", &[]);
            let verdict = if bare_letter(v, i) {
                verdict_at(v, token(v, i).1)
            } else {
                None
            };
            if (ja || verdict.is_some()) && after_noun(v, i) {
                named = true;
            } else if ja || verdict.is_some_and(|s| stands_alone(v, i, s)) {
                judged.push(i);
            }
        }
    }
    if !named {
        out.extend(judged);
        out.extend(labels_in_text(v));
    }
    // the other letters of a list around each matched one
    let mut more = Vec::new();
    for &p in &out {
        let mut k = p;
        while let Some(n) = next_in_list(v, k) {
            more.push(n);
            k = n;
        }
        let mut k = p;
        while let Some(n) = prev_in_list(v, k) {
            more.push(n);
            k = n;
        }
    }
    out.extend(more);
    out.sort_unstable();
    out.dedup();
    out
}

/// Replaces each option letter a text refers to (see [`has_letter_ref`]), with the brackets around it, by the quoted text
/// of that option in the same language (`lang`: 0 en, 1 zh, 2 ja), so the reference survives the shuffled option order. A
/// letter without such an option stays (the check still refuses it). `named`: see [`names_letters`].
pub fn fix_letter_refs(s: &str, options: &[&str], lang: usize, named: bool) -> String {
    let v: Vec<char> = s.chars().collect();
    let pos = letter_ref_positions(&v, named);
    if pos.is_empty() {
        return s.to_string();
    }
    let (open, close) = match lang {
        0 => ("\"", "\""),
        1 => ("“", "”"),
        _ => ("「", "」"),
    };
    let text_of = |i: usize| {
        pos.binary_search(&i)
            .ok()
            .and_then(|_| letter_index(v[i]))
            .and_then(|k| options.get(k))
            .map(|t| t.trim().trim_end_matches(['.', '。', '．']))
            .filter(|t| !t.is_empty())
    };
    let mut out = String::with_capacity(s.len() + 64);
    for (i, c) in v.iter().enumerate() {
        // the brackets of "(B)" go with the letter
        if (bracketed(&v, i + 1) && text_of(i + 1).is_some())
            || (i > 0 && bracketed(&v, i - 1) && text_of(i - 1).is_some())
        {
            continue;
        }
        match text_of(i) {
            Some(t) => {
                out.push_str(open);
                out.push_str(t);
                out.push_str(close);
            }
            None => out.push(*c),
        }
    }
    out
}

/// The option text without its label when the label is exactly the option's own: the letter of position `index`
/// (A, B, …; full width too) as "A. text" / "A) text" / "A、text" (punctuation then a space, or a CJK mark) or "(A) text";
/// `None` otherwise ("E. coli" at position 1, "C:/Windows", "A.I. ethics" stay as they are).
pub fn strip_own_label(s: &str, index: usize) -> Option<String> {
    let v: Vec<char> = s.trim().chars().collect();
    let own = |c: char| letter_index(c) == Some(index);
    if v.len() >= 3 && matches!(v[0], '(' | '（') && own(v[1]) && matches!(v[2], ')' | '）') {
        let rest: String = v[3..].iter().collect();
        return Some(rest.trim().to_string());
    }
    if v.len() >= 3 && own(v[0]) {
        let j = skip(&v, 1, is_space);
        if j < v.len() {
            let cjk = matches!(v[j], '．' | '、' | '：' | '）');
            let ascii = matches!(v[j], '.' | ')' | ':') && j + 1 < v.len() && is_space(v[j + 1]);
            if cjk || ascii {
                let rest: String = v[j + 1..].iter().collect();
                let rest = rest.trim().to_string();
                return (!rest.is_empty()).then_some(rest);
            }
        }
    }
    None
}

/// An option text that starts with its own label ("A. ...", "B) ...", "（C）...").
pub fn has_option_label(s: &str) -> bool {
    let v: Vec<char> = s.trim().chars().collect();
    if v.is_empty() {
        return false;
    }
    if is_option_letter(v[0]) {
        let j = skip(&v, 1, is_space);
        return j < v.len() && matches!(v[j], '.' | ')' | '．' | '、' | ':' | '：' | '）');
    }
    if matches!(v[0], '(' | '（')
        && v.len() >= 3
        && is_option_letter(v[1])
        && matches!(v[2], ')' | '）')
    {
        return true;
    }
    false
}

/// `true` when the options of one language carry labels of their own: one in brackets ("（C）…"), one with the letter of its
/// own position ("B) …" as the second), or labels on two or more. A single "E. coli …" or "C: drive …" is content.
pub fn labelled_options(texts: &[&str]) -> bool {
    let in_brackets = |s: &str| {
        let v: Vec<char> = s.trim().chars().take(3).collect();
        v.len() == 3 && bare_letter(&v, 1) && bracketed(&v, 1)
    };
    texts
        .iter()
        .enumerate()
        .any(|(i, s)| in_brackets(s) || strip_own_label(s, i).is_some())
        || texts.iter().filter(|s| has_option_label(s)).count() >= 2
}

/// Options like "all of the above" / "以上都对" (C7).
pub fn has_positional(s: &str) -> bool {
    const PATTERNS: [&str; 12] = [
        "all of the above",
        "none of the above",
        "both of the above",
        "以上都",
        "以上皆",
        "以上均",
        "以上全",
        "都不对",
        "上記のすべて",
        "上記のいずれ",
        "上記の全て",
        "いずれも",
    ];
    let low = s.to_lowercase();
    PATTERNS.iter().any(|p| low.contains(p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letter_references_become_option_texts() {
        let en = ["Water", "Light", "Sand", "Salt"];
        let fixed = fix_letter_refs("Option B is right; option A is not.", &en, 0, false);
        assert_eq!(fixed, "Option \"Light\" is right; option \"Water\" is not.");
        assert!(!has_letter_ref(&fixed));
        let zh = ["水", "光", "沙", "盐"];
        let fixed = fix_letter_refs("选项B正确，C项错误。", &zh, 1, false);
        assert_eq!(fixed, "选项“光”正确，“沙”项错误。");
        assert!(!has_letter_ref(&fixed));
        let ja = ["水", "光", "砂", "塩"];
        let fixed = fix_letter_refs("Ｄが正しい。選択肢Aは誤り。", &ja, 2, false);
        assert_eq!(fixed, "「塩」が正しい。選択肢「水」は誤り。");
        assert!(!has_letter_ref(&fixed));
        // no such option: unchanged; plain words untouched
        assert_eq!(
            fix_letter_refs("Option F is odd.", &en, 0, false),
            "Option F is odd."
        );
        assert_eq!(
            fix_letter_refs("A plant needs light.", &en, 0, false),
            "A plant needs light."
        );
    }

    #[test]
    fn only_a_label_of_the_options_own_position_is_stripped() {
        assert_eq!(strip_own_label("A. Water", 0).as_deref(), Some("Water"));
        assert_eq!(strip_own_label("（C）沙子", 2).as_deref(), Some("沙子"));
        assert_eq!(strip_own_label("B) Light", 1).as_deref(), Some("Light"));
        assert_eq!(strip_own_label("Ｄ、塩", 3).as_deref(), Some("塩"));
        assert_eq!(strip_own_label("Water", 0), None);
        assert_eq!(strip_own_label("E. coli", 1), None);
        assert_eq!(strip_own_label("C:/Windows", 2), None);
        assert_eq!(strip_own_label("A.I. ethics", 0), None);
    }

    #[test]
    fn lists_of_letters_are_rewritten_whole_and_ordinary_words_stay() {
        let en = ["Water", "Light", "Sand", "Salt"];
        let zh = ["水", "光", "沙", "盐"];
        let ja = ["水", "光", "砂", "塩"];
        assert_eq!(
            fix_letter_refs("Options A and B are both correct.", &en, 0, false),
            "Options \"Water\" and \"Light\" are both correct."
        );
        assert_eq!(
            fix_letter_refs("选项A和B都正确。", &zh, 1, false),
            "选项“水”和“光”都正确。"
        );
        assert_eq!(
            fix_letter_refs("A、B项正确。", &zh, 1, false),
            "“水”、“光”项正确。"
        );
        assert_eq!(
            fix_letter_refs("AとBが正しい。", &ja, 2, false),
            "「水」と「光」が正しい。"
        );
        // project A / vitamin C are not option references
        assert_eq!(
            fix_letter_refs("A项目的净现值高于B项目。", &zh, 1, false),
            "A项目的净现值高于B项目。"
        );
        assert_eq!(
            fix_letter_refs("ビタミンCが正常に働く。", &ja, 2, false),
            "ビタミンCが正常に働く。"
        );
    }

    #[test]
    fn kana_and_han_ranges() {
        assert!(is_kana('あ') && is_kana('ア') && is_kana('ヺ'));
        assert!(!is_kana('・') && !is_kana('ー') && !is_kana('中'));
        assert!(is_han('中') && is_han('㐀') && is_han('豈'));
        assert!(!is_han('あ') && !is_han('a'));
    }

    #[test]
    fn english_ratios_with_technical_terms() {
        assert!(looks_english(
            "Which setting keeps the steam oven from drying the bread?"
        ));
        // A few Han characters (a product name) stay within 10 % of the letters.
        assert!(looks_english(
            "Why does the 蒸气 steam oven door lock after the pre-heat cycle ends early today?"
        ));
        assert!(!looks_english("蒸气烤箱的门为什么会锁住"));
        assert!(!looks_english("オーブンのドアが開かない"));
        assert!(!looks_english("12345 !!!"));
        assert!(!looks_english("Ovenのdoorがopenしない why"));
    }

    #[test]
    fn chinese_and_japanese_detection() {
        assert!(looks_chinese("蒸气烤箱的门为什么会锁住 (SKU-12)"));
        assert!(!looks_chinese("Steam oven"));
        assert!(!looks_chinese("蒸気オーブンのドア"));
        assert!(looks_japanese("蒸気オーブンのドアが開かない"));
        assert!(!looks_japanese("蒸气烤箱的门"));
        assert!(!looks_japanese("ー・"));
    }

    #[test]
    fn letter_reference_positives() {
        for s in [
            "Option B is wrong because the oven stays cold.",
            "The answer: C fits the case.",
            "Choice D is too slow",
            "options E and F are unrelated",
            "选项 C 不对",
            "选项C不对",
            "C项错误",
            "C 选项错误",
            "選択肢 B が誤り",
            "Ａが正しい",
            "Bは誤りです",
            "Dが不正解です",
            "OPTION A",
        ] {
            assert!(has_letter_ref(s), "{s}");
        }
    }

    #[test]
    fn letter_reference_negatives() {
        for s in [
            "Plan A is cheaper",
            "The IPv6 address is fixed",
            "the answer a user gives is stored",
            "option a is not a reference",
            "Optional extras cost more",
            "The suboption B lists nothing",
            "Use model B2 for steam",
            "选择蒸箱，不选烤箱",
            "项目A很便宜",
            "Answers vary by region",
        ] {
            assert!(!has_letter_ref(s), "{s}");
        }
    }

    #[test]
    fn verdicts_and_named_answers_are_found_and_rewritten() {
        let en = ["Water", "Light", "Sand", "Salt"];
        let zh = ["水", "光", "沙", "盐"];
        let ja = ["水", "光", "砂", "塩"];
        for (lang, text, want) in [
            (
                0,
                "B is correct because it is sharp.",
                "\"Light\" is correct because it is sharp.",
            ),
            (0, "A and C are wrong.", "\"Water\" and \"Sand\" are wrong."),
            (
                0,
                "A, B, and C are both wrong.",
                "\"Water\", \"Light\", and \"Sand\" are both wrong.",
            ),
            (0, "(B) is right.", "\"Light\" is right."),
            (
                0,
                "(A) and (C) are incorrect, too.",
                "\"Water\" and \"Sand\" are incorrect, too.",
            ),
            (
                0,
                "It is dry, so only D is correct.",
                "It is dry, so only \"Salt\" is correct.",
            ),
            (
                0,
                "B is true. The others are not.",
                "\"Light\" is true. The others are not.",
            ),
            (
                0,
                "B is the correct answer.",
                "\"Light\" is the correct answer.",
            ),
            (
                0,
                "The correct answer is B.",
                "The correct answer is \"Light\".",
            ),
            (
                0,
                "The answers are A and D.",
                "The answers are \"Water\" and \"Salt\".",
            ),
            (
                0,
                "Look at option (C) again.",
                "Look at option \"Sand\" again.",
            ),
            (
                0,
                "B: it is sharp. A: too short.",
                "\"Light\": it is sharp. \"Water\": too short.",
            ),
            (
                0,
                "Both A and B are correct.",
                "Both \"Water\" and \"Light\" are correct.",
            ),
            (
                0,
                "Neither A nor B is correct.",
                "Neither \"Water\" nor \"Light\" is correct.",
            ),
            (
                0,
                "Option A is correct, but B is wrong.",
                "Option \"Water\" is correct, but \"Light\" is wrong.",
            ),
            (
                0,
                "The answer is C because it is dry.",
                "The answer is \"Sand\" because it is dry.",
            ),
            (
                0,
                "Unlike A, B is correct.",
                "Unlike \"Water\", \"Light\" is correct.",
            ),
            (
                0,
                "The answer is B (the second one).",
                "The answer is \"Light\" (the second one).",
            ),
            (
                1,
                "正确的是B，其余A、C均错误。",
                "正确的是“光”，其余“水”、“沙”均错误。",
            ),
            (1, "本题选B。", "本题选“光”。"),
            (1, "B是正确答案。", "“光”是正确答案。"),
            (1, "A是正确选项。", "“水”是正确选项。"),
            (1, "B为正确答案。", "“光”为正确答案。"),
            (1, "B是唯一正确的选项。", "“光”是唯一正确的选项。"),
            (1, "答案B正确。", "答案“光”正确。"),
            (1, "选项A正确，B错误。", "选项“水”正确，“光”错误。"),
            (1, "答案为A/B。", "答案为“水”/“光”。"),
            (2, "正しいのはBです。", "正しいのは「光」です。"),
            (
                2,
                "正しいのは、AとBです。",
                "正しいのは、「水」と「光」です。",
            ),
            (1, "B 正确，因为它锋利。", "“光” 正确，因为它锋利。"),
            (1, "A错误，C也不对。", "“水”错误，“沙”也不对。"),
            (
                1,
                "A、C均错误，只有B正确。",
                "“水”、“沙”均错误，只有“光”正确。",
            ),
            (1, "D是错误的。", "“盐”是错误的。"),
            (1, "正确答案是B。", "正确答案是“光”。"),
            (1, "【答案】A、D", "【答案】“水”、“盐”"),
            (1, "它最亮，故选B。", "它最亮，故选“光”。"),
            (1, "选项（C）太粗。", "选项“沙”太粗。"),
            (1, "A：太冷；B：合适。", "“水”：太冷；“光”：合适。"),
            (2, "正解はBです。", "正解は「光」です。"),
            (2, "答えはAとDである。", "答えは「水」と「塩」である。"),
        ] {
            assert!(has_letter_ref(text), "{text}");
            let options = [&en, &zh, &ja][lang];
            let fixed = fix_letter_refs(text, options, lang, false);
            assert_eq!(fixed, want);
            assert!(!has_letter_ref(&fixed), "{fixed}");
        }
    }

    #[test]
    fn letters_that_belong_to_a_name_or_start_a_word_are_no_references() {
        for s in [
            "Plan A is correct",
            "Plans A and B are wrong.",
            "Vitamin C is wrong for this",
            "Vitamin C is wrong.",
            "A对B的影响",
            "A正确处理了请求",
            "A错误地认为",
            "A项目的回收期",
            "ビタミンCが正常に働く",
            "方案A正确。",
            "维生素C错误。",
            "C is faster",
            "C is right-handed.",
            "A plant needs light",
            "When A is true, B is false.",
            "A is true and B is false, so the block is skipped.",
            "The function f(A) is correct.",
            "答案是A公司的产品",
            "正解はAプランの方です",
            "The C: drive is full.",
            "C:\\Windows is on it. D:\\Data is not.",
            "Grade: A",
            // the text of the right option may start with a letter
            "The correct answer is C++ because it has templates.",
            "The answer is C#.",
            "The correct answer is B-tree, not a hash index.",
            "The answer is E. coli because it grows in the gut.",
            "The answer is A. thaliana.",
            "The answer is A/B testing.",
            "The answer is A record, not a CNAME.",
            "The best option is C-level sponsorship.",
            "The answer is D-Bus.",
            "The answer is C:\\Windows.",
            "The answer: C++ has templates.",
            "答案为A/B测试。",
            "正解はA/Bテストです。",
            "正しいのはAプランです。",
            "USB-C is correct.",
            // letters that name things of the question
            "Statement A is correct, but B is wrong.",
            "Technician A is right and B is wrong.",
            "Host A is right, B is wrong.",
            "B is wrong, but statement A is correct.",
            "说法A正确，B错误。",
            "主机A正确，B错误。",
            "説明Aが正しく、Bは誤りです。",
        ] {
            assert!(!has_letter_ref(s), "{s}");
            assert_eq!(fix_letter_refs(s, &["w", "x", "y", "z"], 0, false), s);
        }
    }

    #[test]
    fn letters_that_the_stem_gives_to_things_are_no_options() {
        for s in [
            "Technician A blames the fuse. Technician B blames the relay. Who is right?",
            "Hosts A and B share a switch. Which statement is true?",
            "主机A和主机B在同一网段，哪种说法正确？",
            "説明Aと説明Bのうち、正しいものはどれですか。",
        ] {
            assert!(names_letters(s), "{s}");
        }
        for s in [
            "A user signs in twice. What happens?",
            "A patient lacks vitamin C. What helps?",
            "What is A/B testing used for?",
            "How do C and C++ differ?",
            "Which of these is option A or option B?",
            "哪种材料最适合做烤盘？",
        ] {
            assert!(!names_letters(s), "{s}");
        }
        let en = ["Only the first", "Only the second", "Both", "Neither"];
        for s in [
            "A is right, B is wrong.",
            "Both A and B are correct.",
            "A: too early. B: well timed.",
        ] {
            assert_eq!(fix_letter_refs(s, &en, 0, true), s);
            assert!(!has_letter_ref_in(s, true) && has_letter_ref(s), "{s}");
        }
        // a word for an option or an answer still counts
        assert!(has_letter_ref_in("Option B is wrong.", true));
        assert!(has_letter_ref_in("正确答案是B。", true));
    }

    #[test]
    fn a_set_of_labels_is_refused_and_a_single_letter_that_is_content_is_not() {
        assert!(labelled_options(&["Water", "A. Steam", "B. Sand", "Salt"]));
        assert!(labelled_options(&["Water", "B) Steam", "Sand", "Salt"]));
        assert!(labelled_options(&["水", "（C）蒸气", "沙", "盐"]));
        for t in [
            ["Water", "E. coli in the raw milk", "Sand", "Salt"],
            ["Water", "C: drive of the server", "Sand", "Salt"],
            ["Water", "Light", "C:\\Windows", "Salt"],
            ["A/B testing", "B2B order", "Sand", "Salt"],
        ] {
            assert!(!labelled_options(&t), "{t:?}");
        }
    }

    #[test]
    fn a_text_that_quotes_japanese_is_still_chinese_or_english() {
        assert!(looks_chinese(
            "下列哪个助词最适合填入「私は学生です」中的「は」？"
        ));
        assert!(looks_chinese("“ありがとうございます”是什么意思？"));
        assert!(looks_chinese(
            "は和が的区别是什么，在主题句中应当怎样选择？"
        ));
        assert!(looks_english(
            "Which particle fits the blank in the sentence 「私_学生です」?"
        ));
        assert!(looks_english("What does \"ありがとうございます\" mean?"));
        // a Japanese sentence is neither, quoted or not
        for s in [
            "蒸気オーブンのドアはなぜ開かないのですか",
            "「蒸気オーブンのドアはなぜ開かないのですか」",
            "空欄に入る助詞として「は」が正しいのはなぜですか",
        ] {
            assert!(!looks_chinese(s) && !looks_english(s), "{s}");
        }
        // a mark that never closes hides nothing
        assert!(!looks_english("Oven (オーブンのドアがなぜ開かないのか"));
        assert!(!looks_chinese("烤箱「オーブンのドアがなぜ開かないのか"));
    }

    #[test]
    fn option_label_positives_and_negatives() {
        for s in [
            "A. Steam oven",
            "B) Induction hob",
            "（C）蒸气",
            "(D) 火",
            "Ｅ．冷蔵庫",
            "F: Freezer",
            "A、オーブン",
        ] {
            assert!(has_option_label(s), "{s}");
        }
        for s in [
            "A/B testing",
            "B2B order",
            "Apple press",
            "A",
            "Steam oven",
            "(G) x",
            "",
        ] {
            assert!(!has_option_label(s), "{s}");
        }
    }

    #[test]
    fn positional_options() {
        for s in [
            "All of the above",
            "NONE OF THE ABOVE",
            "Both of the above",
            "以上都对",
            "以上皆非",
            "以上均不正确",
            "以上全部",
            "都不对",
            "上記のすべて",
            "上記のいずれでもない",
            "上記の全て",
            "いずれも誤り",
        ] {
            assert!(has_positional(s), "{s}");
        }
        assert!(!has_positional("A steam oven"));
        assert!(!has_positional("蒸气烤箱"));
    }
}
