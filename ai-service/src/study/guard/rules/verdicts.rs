//! Verdict words as option texts (`Yes` / `No`, `是` / `否`, `正确` / `错误`, `正しい` / `誤り`) and the numbers of a list.
//! Both are everyday text in a hint ("read the correct part first", "1. No single rule covers this"), so they only
//! count as a claim when they stand as a whole answer. An undecided end of an incomplete text is no claim yet: the
//! span is scanned again with more text.

use super::super::lists::*;
use super::super::norm::{is_cjk, is_sentence_end};
use super::{connectors_ok, Cx, Pat, Rules, Word};

fn closing_mark(c: char) -> bool {
    matches!(c, '*' | '_' | '`' | '"' | '”' | '\'' | '」' | '』')
}

fn opening_mark(c: char) -> bool {
    matches!(
        c,
        '*' | '_' | '`' | '"' | '“' | '\'' | '「' | '『' | '[' | '《' | '【'
    )
}

/// The end of the closing marks at `p` (`**`, quotes).
fn skip_marks(cx: &Cx, mut p: usize) -> usize {
    while cx.ch(p).is_some_and(closing_mark) {
        p += 1;
    }
    p
}

/// The start of the marks and spaces before `p`.
fn back_over(cx: &Cx, mut p: usize, mark: fn(char) -> bool) -> usize {
    while p > 0 && (cx.s[p - 1].ch == ' ' || mark(cx.s[p - 1].ch)) {
        p -= 1;
    }
    p
}

/// Does `text` end right before `p`? A Latin word needs a free left side.
fn ends_with(cx: &Cx, p: usize, text: &str) -> bool {
    let n = text.chars().count();
    if p < n || cx.lit_at(p - n, text) != Some(p) {
        return false;
    }
    !text.starts_with(|c: char| c.is_ascii_alphanumeric()) || cx.left_free(p - n)
}

fn text_of(cx: &Cx, (s, e): (usize, usize)) -> String {
    (s..e).filter_map(|k| cx.lc(k)).collect()
}

/// A word (or a one-character word) that passes a verdict.
pub(super) fn is_truth(text: &str) -> bool {
    let mut cs = text.chars();
    TRUTH_WORDS.contains(&text)
        || matches!((cs.next(), cs.next()), (Some(c), None) if SINGLE_TRUTH.contains(&c))
}

fn is_yes(text: &str) -> bool {
    TRUTH_YES.contains(&text)
}

/// The claim that ends at `e` ends its clause: only closing marks and a tail (`です`, `的`) follow, then a line end, a
/// punctuation mark or a reason. After a `verdict` word any other symbol counts too; after a name, `:`, a dash or a
/// bracket opens its description ("1. Mower: a machine").
fn ends_clause(cx: &Cx, e: usize, verdict: bool) -> bool {
    let mut p = skip_marks(cx, e);
    if let Some(q) = CLAIM_TAILS.iter().filter_map(|t| cx.lit_at(p, t)).max() {
        p = skip_marks(cx, q);
    }
    let sp = cx.skip_spaces(p);
    let Some(n) = cx.s.get(sp) else {
        return cx.fin;
    };
    if n.ls || n.ch == '\n' || (sp > p && list_number_at(cx, sp)) {
        return true;
    }
    // A space after a Chinese or Japanese word separates clauses
    if verdict && sp > p && e > 0 && is_cjk(cx.s[e - 1].ch) {
        return true;
    }
    match n.ch {
        '.' | ',' | ';' | '!' | '?' | '。' | '、' | ')' => return true,
        // "Right-click" is one word
        '-' if sp == p => return verdict && cx.ch(sp + 1).is_some_and(|c| !c.is_alphanumeric()),
        ':' | '-' | '–' | '—' | '(' => {
            return verdict || {
                let r = cx.skip_spaces(sp + 1);
                reason_at(cx, r)
            }
        }
        '/' | '&' | '%' => return false,
        c if opening_mark(c) => return false,
        // "1. Mower = a machine" is a description
        '=' | '→' if !verdict => return false,
        c if !c.is_alphanumeric() => return true,
        _ => {}
    }
    reason_at(cx, sp)
}

/// The number of a list item at `p` ("2.", "2)", "(2)"). A number with decimals is none.
pub(super) fn list_number_at(cx: &Cx, p: usize) -> bool {
    let open = matches!(cx.ch(p), Some('('));
    let Some((_, e)) = cx.digits_at(p + usize::from(open)) else {
        return false;
    };
    match cx.ch(e) {
        Some(')') => true,
        Some('.' | '、' | ':') if !open => cx.ch(e + 1).is_some_and(|c| !c.is_ascii_digit()),
        _ => false,
    }
}

/// The claim that ends at `e` is the last word of its list item: only marks and symbols follow up to the line end, the
/// end of the text or the number of the next item.
fn ends_item(cx: &Cx, e: usize) -> bool {
    let mut p = skip_marks(cx, e);
    p = CLAIM_TAILS
        .iter()
        .filter_map(|t| cx.lit_at(p, t))
        .max()
        .unwrap_or(p);
    for p in p..=p + CONNECTOR_MAX {
        let Some(n) = cx.s.get(p) else {
            return cx.fin;
        };
        if n.ls || n.ch == '\n' || (p > e && list_number_at(cx, p)) {
            return true;
        }
        if n.ch.is_alphanumeric() || n.ch == '?' {
            return false;
        }
    }
    false
}

/// A one-character answer in marks ("**是**", "“对”") that ends its clause.
pub(super) fn marked_answer(cx: &Cx, claim: (usize, usize)) -> bool {
    is_marked(cx, claim) && ends_clause(cx, claim.1, true)
}

/// The start of the words between a statement and its verdict ("so it is", "，所以这是") before `p`.
fn back_over_subject(cx: &Cx, claim: usize) -> usize {
    let mut p = back_over(cx, claim, opening_mark);
    while claim - p <= CONNECTOR_TOTAL_MAX {
        let word = CONNECTOR_WORDS
            .iter()
            .chain(VERDICT_SUBJECTS)
            .filter(|w| ends_with(cx, p, w))
            .map(|w| w.chars().count())
            .max();
        let Some(n) = word else { break };
        p = back_over(cx, p - n, opening_mark);
    }
    p
}

/// A word that gives the reason of the claim before it.
fn reason_at(cx: &Cx, p: usize) -> bool {
    CLAIM_REASONS.iter().any(|w| {
        if w.is_ascii() {
            cx.word_at(p, w).is_some()
        } else {
            cx.lit_at(p, w).is_some()
        }
    })
}

/// The Latin word at `p`; `None` while it may still grow.
fn next_word(cx: &Cx, p: usize) -> Option<String> {
    let mut e = p;
    while cx.lc(e).is_some_and(|c| c.is_ascii_lowercase()) {
        e += 1;
    }
    (e < cx.s.len() || cx.fin).then(|| text_of(cx, (p, e)))
}

/// "for every claim", "for statements that ...": the words after `for` at `p` tell when to give an answer.
fn general_for(cx: &Cx, p: usize) -> bool {
    let Some(q) = cx.word_at(p, "for") else {
        return false;
    };
    next_word(cx, cx.skip_spaces(q)).is_none_or(|w| GENERAL_FOR.contains(&w.as_str()))
}

/// A verdict word that is a whole answer. `broad` also takes "yes in this case", "no it does not".
fn whole_answer(cx: &Cx, claim: (usize, usize), broad: bool) -> bool {
    if ends_clause(cx, claim.1, true) {
        return true;
    }
    let p = cx.skip_spaces(skip_marks(cx, claim.1));
    if !broad || !cx.ch(p).is_some_and(|c| c.is_ascii_alphabetic()) {
        return false;
    }
    let Some(next) = next_word(cx, p) else {
        return false;
    };
    let next = next.as_str();
    if general_for(cx, p) {
        return false;
    }
    match text_of(cx, claim).as_str() {
        // `yes` is never an adjective, but it can be a part of a rule ("yes if ...")
        "yes" => !YES_CONDITIONS.contains(&next),
        "no" => CLAIM_FOLLOWERS.contains(&next) || NO_FOLLOWERS.contains(&next),
        _ => CLAIM_FOLLOWERS.contains(&next),
    }
}

/// The claim is one of several answers named side by side ("yes, no", "是、否"), so it says nothing.
fn one_of_several(cx: &Cx, claim: (usize, usize), words: &[Word]) -> bool {
    let own = text_of(cx, claim);
    let differs = |t: &str| {
        if is_truth(&own) && is_truth(t) {
            is_yes(&own) != is_yes(t)
        } else {
            own != t
        }
    };
    let comma = |p: usize| matches!(cx.ch(p), Some(',' | '、'));
    // `and` / `or` at `q`: the start of what follows
    let paired = |q: usize| {
        let ends = PAIR_WORDS.iter().filter_map(|w| {
            if w.is_ascii() {
                cx.word_at(q, w)
            } else {
                cx.lit_at(q, w)
            }
        });
        ends.max().map(|r| cx.skip_spaces(r))
    };
    // the one after it
    let p = cx.skip_spaces(skip_marks(cx, claim.1));
    let next = if comma(p) {
        let q = cx.skip_spaces(p + 1);
        Some(paired(q).unwrap_or(q))
    } else {
        paired(p)
    };
    if let Some(mut q) = next {
        while cx.ch(q).is_some_and(opening_mark) {
            q += 1;
        }
        let rest = cx.s.len().saturating_sub(q);
        for w in words {
            // still arriving
            if !cx.fin
                && rest < w.pat.len() + 1
                && (0..rest).all(|k| cx.lc(q + k) == Some(w.pat.chars[k]))
            {
                return true;
            }
            if !w.pat.at(cx, q) {
                continue;
            }
            let e = q + w.pat.len();
            let r = cx.skip_spaces(skip_marks(cx, e));
            let goes_on = cx.word_at(r, "and").or(cx.word_at(r, "or")).is_some()
                || matches!(cx.ch(r), Some('和' | '与' | '或' | 'と'));
            if differs(&text_of(cx, (q, e))) && (goes_on || ends_clause(cx, e, true)) {
                return true;
            }
        }
    }
    // the one before it
    let p = back_over(cx, claim.0, opening_mark);
    let pair = PAIR_WORDS.iter().filter(|w| ends_with(cx, p, w));
    let pair = pair.map(|w| w.chars().count()).max();
    if p > 0 && (comma(p - 1) || pair.is_some()) {
        let mut e = back_over(cx, p - pair.unwrap_or(1), closing_mark);
        if pair.is_some() && e > 0 && comma(e - 1) {
            e = back_over(cx, e - 1, closing_mark);
        }
        return words.iter().any(|w| {
            let n = w.pat.len();
            e >= n && w.pat.at(cx, e - n) && differs(&text_of(cx, (e - n, e)))
        });
    }
    false
}

/// The claim ends a question ("What is a mower?").
fn asked_about(cx: &Cx, claim: (usize, usize)) -> bool {
    cx.ch(cx.skip_spaces(skip_marks(cx, claim.1))) == Some('?')
}

/// `i` starts a clause: a line or text start, after a punctuation mark or after a word such as `so` / `所以`.
fn starts_clause(cx: &Cx, i: usize) -> bool {
    if cx.line_start_at(i) {
        return true;
    }
    let p = back_over(cx, i, opening_mark);
    p == 0
        || is_sentence_end(cx.s[p - 1].ch)
        || matches!(cx.s[p - 1].ch, ',' | '、' | ';' | ':')
        || CONCLUSION_WORDS.iter().any(|w| ends_with(cx, p, w))
}

/// `word` with a mark on both sides.
fn is_marked(cx: &Cx, (s, e): (usize, usize)) -> bool {
    s > 0 && opening_mark(cx.s[s - 1].ch) && cx.ch(e).is_some_and(closing_mark)
}

/// An option noun or a choosing verb right after the word ("the Yes option", "「はい」を選ぶ", "“是”这一项").
fn named_as_option(cx: &Cx, e: usize) -> bool {
    let p = skip_marks(cx, e);
    if AFTER_OPTION_CJK.iter().any(|w| cx.lit_at(p, w).is_some()) {
        return true;
    }
    let p = cx.skip_spaces(p);
    LETTER_NOUNS_EN.iter().any(|w| cx.word_at(p, w).is_some())
}

/// Is there one of `words` in `s[lo..hi]`? Latin words are bounded.
fn any_word(cx: &Cx, lo: usize, hi: usize, words: &[&str]) -> bool {
    (lo..hi).any(|k| {
        words.iter().any(|w| {
            let e = if w.is_ascii() {
                cx.word_at(k, w)
            } else {
                cx.lit_at(k, w)
            };
            e.is_some_and(|e| e <= hi)
        })
    })
}

/// The gap between a lead and a verdict word links them: only connector words, or free text that ends with a linking
/// verb ("the answer, as you might expect, is no"). An adjective lead (`correct`, `正确`) takes the first form only.
/// `plain` words need no connector words after the verb ("the answer is a clear no").
fn lead_links(cx: &Cx, lead: &str, e: usize, j: usize, plain: bool) -> bool {
    let mut from = e;
    if ADJECTIVE_LEADS.contains(&lead) {
        if let Some(p) = ADJECTIVE_HEADS.iter().find_map(|h| cx.lit_at(e, h)) {
            from = p.min(j);
        }
        return connectors_ok(&cx.s[from..j]);
    }
    if connectors_ok(&cx.s[from..j]) {
        return true;
    }
    !any_word(cx, e, j, GAP_CONDITIONS)
        && (e..j).any(|k| {
            LINKING.iter().any(|w| {
                let end = if w.starts_with(|c: char| c.is_ascii_alphabetic()) {
                    cx.word_at(k, w)
                } else {
                    cx.lit_at(k, w)
                };
                end.is_some_and(|p| p <= j && (plain || connectors_ok(&cx.s[p..j])))
            })
        })
}

/// The clause that ends at `hi` asks to check something else than the statement ("请确保单位" 正确).
fn checks_something(cx: &Cx, lo: usize, hi: usize) -> bool {
    let lo = (lo..hi)
        .rev()
        .find(|k| matches!(cx.s[*k].ch, ',' | ';' | ':' | '、'))
        .map_or(lo, |k| k + 1);
    let object = CHECK_WORDS
        .iter()
        .filter_map(|w| (lo..hi).filter_map(|k| cx.lit_at(k, w)).max())
        .max();
    object.is_some_and(|p| p < hi && !any_word(cx, p, hi, CHECKED_STATEMENTS))
}

impl Rules {
    /// Rule 1a for a verdict word at `j` after the lead `s[i..e]`.
    pub(super) fn verdict_after_lead(&self, cx: &Cx, (i, e): (usize, usize), j: usize) -> bool {
        for w in &self.x_verdicts {
            let claim = (j, j + w.pat.len());
            if !w.pat.at(cx, j) {
                continue;
            }
            let lead = text_of(cx, (i, e));
            // "很容易选错", "想答对": to choose rightly / wrongly, unless it is a conclusion ("所以选错")
            let rightly = j == e
                && w.single_cjk
                && matches!(lead.as_str(), "选" | "答")
                && matches!(cx.lc(j), Some('对' | '错'));
            let alone = starts_clause(cx, i)
                && cx
                    .s
                    .get(claim.1)
                    .map_or(cx.fin, |n| n.ls || matches!(n.ch, '。' | '\n'));
            if rightly && !alone && !CONCLUSION_WORDS.iter().any(|w| ends_with(cx, i, w)) {
                continue;
            }
            let plain = PLAIN_ANSWERS.contains(&text_of(cx, claim).as_str());
            let broad = VERB_LEADS.contains(&lead.as_str()) || any_word(cx, e, j, LINKING);
            if lead_links(cx, &lead, e, j, plain)
                && !self.is_question(cx, i, (j, skip_marks(cx, claim.1)))
                && !self.plain_no(cx, claim)
                && !one_of_several(cx, claim, &self.x_verdicts)
                && (whole_answer(cx, claim, broad) || named_as_option(cx, claim.1))
            {
                return true;
            }
        }
        false
    }

    /// Rule 1b for a verdict word at `i`: it is the subject of a trailing verdict only when it is marked, starts a clause
    /// or cannot be anything else (`yes`, `はい`). "哪个陈述是正确的" names no option.
    pub(super) fn verdict_before_trail(&self, cx: &Cx, i: usize) -> bool {
        self.x_verdicts.iter().any(|w| {
            if !w.pat.at(cx, i) {
                return false;
            }
            let claim = (i, i + w.pat.len());
            let marked = is_marked(cx, claim);
            let plain = PLAIN_ANSWERS.contains(&text_of(cx, claim).as_str());
            if !(marked || plain || starts_clause(cx, i)) {
                return false;
            }
            let after = skip_marks(cx, claim.1);
            // “正确”“错误”: a list of the options
            if marked && cx.ch(after).is_some_and(opening_mark)
                || self.is_question(cx, i, (i, after))
            {
                return false;
            }
            (0..=TRAIL_PUNCT)
                .take_while(|k| {
                    *k == 0 || cx.ch(claim.1 + k - 1).is_some_and(|c| PUNCT.contains(&c))
                })
                .any(|k| {
                    let pos = claim.1 + k;
                    // one bare character needs a linking word: "对错误的说法" is no verdict on 对
                    let linked = marked
                        || !w.single_cjk
                        || (k == 0 && cx.ch(pos).is_some_and(|c| "是才就がはを".contains(c)));
                    linked && self.trails.iter().any(|t| t.at(cx, pos))
                })
        })
    }

    /// Rule 2b for a key text that is a verdict word (`正确`, `誤り`, `Correct`): a mention passes a verdict on the statement
    /// unless it describes something else ("the correct reading") or the sentence is a question or a condition.
    pub(super) fn verdict_mention(&self, cx: &Cx, i: usize, key: &Pat) -> bool {
        if !key.at(cx, i) {
            return false;
        }
        let claim = (i, i + key.len());
        if !ends_clause(cx, claim.1, true)
            || asked_about(cx, claim)
            || self.is_question(cx, i, (i, skip_marks(cx, claim.1)))
            || one_of_several(cx, claim, &self.x_verdicts)
        {
            return false;
        }
        let before = back_over(cx, i, opening_mark);
        if NEGATIONS.iter().any(|w| ends_with(cx, before, w)) {
            return false;
        }
        let mut lo = i.saturating_sub(CONDITION_LOOKBACK);
        if let Some(k) = (lo..i).rev().find(|k| is_sentence_end(cx.s[*k].ch)) {
            lo = k + 1;
        }
        if any_word(cx, lo, i, CONDITION_WORDS)
            || METHOD_NOUNS.iter().any(|w| ends_with(cx, before, w))
            || checks_something(cx, lo, before)
        {
            return false;
        }
        // A noun ("a common mistake") is a verdict only as a predicate
        let word = text_of(cx, claim);
        !NOUN_VERDICTS.contains(&word.as_str())
            || starts_clause(cx, i)
            || CLAIM_TAILS
                .iter()
                .any(|t| cx.lit_at(skip_marks(cx, claim.1), t).is_some())
            || PREDICATE_LEADS.iter().any(|w| ends_with(cx, before, w))
    }

    /// Rule 3 for the number of a list ("1. ..."): the claim follows the number and is a whole answer, or it is the
    /// heading of the list ("True:" and then the numbers).
    pub(super) fn listed_claim(
        &self,
        cx: &Cx,
        (rs, re): (usize, usize),
        claim: (usize, usize),
    ) -> bool {
        let truth = is_truth(&text_of(cx, claim));
        if claim.1 <= rs {
            return truth
                && cx.line_start_at(claim.0)
                && cx.ch(skip_marks(cx, claim.1)) == Some(':');
        }
        if claim.0 < re
            || one_of_several(cx, claim, &self.words)
            || (!truth && asked_about(cx, claim))
        {
            return false;
        }
        if named_as_option(cx, claim.1) {
            return true;
        }
        if truth || self.two_choices {
            // "true for every plant" is a verdict on this statement
            let p = cx.skip_spaces(skip_marks(cx, claim.1));
            if whole_answer(cx, claim, true) || general_for(cx, p) {
                return true;
            }
        }
        if truth {
            return false;
        }
        let p = cx.skip_spaces(skip_marks(cx, claim.1));
        // With two choices for every statement "1. Allowed: ..." is an answer (above); with more it may be a list of terms
        ends_clause(cx, claim.1, false)
            || self.trails.iter().any(|t| t.at(cx, p))
            || CHOICE_FITS.iter().any(|w| {
                if w.is_ascii() {
                    cx.word_at(p, w).is_some()
                } else {
                    cx.lit_at(p, w).is_some()
                }
            })
    }

    /// Rule 3b for the number of a list: the choice text ends its clause ("1. This is a job for the mower.").
    pub(super) fn listed_choice(
        &self,
        cx: &Cx,
        (_, re): (usize, usize),
        choice: (usize, usize),
    ) -> bool {
        choice.0 >= re
            && ends_clause(cx, choice.1, false)
            && !asked_about(cx, choice)
            && !one_of_several(cx, choice, &self.words)
    }

    /// Rule 3c: a claim behind the text of a statement, either the statement of the question itself or the text of a
    /// numbered line ("1. Plants need water: Yes").
    pub(super) fn stated_claim(&self, cx: &Cx, claim: (usize, usize)) -> bool {
        if asked_about(cx, claim)
            || self.plain_no(cx, claim)
            || one_of_several(cx, claim, &self.words)
        {
            return false;
        }
        let truth = is_truth(&text_of(cx, claim));
        let subject = back_over_subject(cx, claim.0);
        self.behind_statement(cx, subject, claim, truth)
            || (ends_item(cx, claim.1) && self.ends_numbered_line(cx, subject, claim, truth))
    }

    /// The words before the claim follow a statement text of the question ("“Plants need water” is true").
    fn behind_statement(
        &self,
        cx: &Cx,
        subject: usize,
        claim: (usize, usize),
        truth: bool,
    ) -> bool {
        let whole = if truth || self.two_choices {
            whole_answer(cx, claim, truth)
        } else {
            ends_clause(cx, claim.1, false)
        };
        if !whole {
            return false;
        }
        let end = back_over(cx, subject, |c| {
            PUNCT.contains(&c) || CONNECTOR_CHARS.contains(&c) || is_sentence_end(c) || c == '|'
        });
        [end, end.saturating_sub(1)].into_iter().any(|e| {
            // "植物需要水的说法正确"
            if e < end && cx.ch(e) != Some('的') {
                return false;
            }
            self.stated.iter().any(|(tail, len)| {
                let n = tail.len();
                e >= n
                    && tail.at(cx, e - n)
                    && !self.is_question(cx, e.saturating_sub((*len).min(ITEM_LOOKBACK)), claim)
            })
        })
    }

    /// Two lines of a list in a row end with a verdict ("1. Pebbles drink is false" / "2. Roots drink is true"). `line`
    /// is the start of the second one; nothing before `lo` is read.
    fn verdict_pair(&self, cx: &Cx, (lo, line): (usize, usize), claim: (usize, usize)) -> bool {
        // The verdict word before `p`: not a noun ("找出错误") and not in a question, a rule or a check
        let verdict = |from: usize, p: usize, word: &str| {
            let s = p - word.chars().count();
            let before = back_over(cx, s, opening_mark);
            let noun = NOUN_VERDICTS.contains(&word)
                && !word.is_ascii()
                && before == s
                && !PREDICATE_LEADS.iter().any(|w| ends_with(cx, before, w));
            !noun && !any_word(cx, from, s, CONDITION_WORDS) && !checks_something(cx, from, before)
        };
        let own = text_of(cx, claim);
        if !TRUTH_WORDS.contains(&own.as_str()) || !verdict(line, claim.1, &own) {
            return false;
        }
        let Some(first) = (lo..line).rev().find(|k| cx.s[*k].ls) else {
            return false;
        };
        let mut end = back_over(cx, line, |c| {
            closing_mark(c) || c == ')' || is_sentence_end(c)
        });
        let tails = CLAIM_TAILS.iter().filter(|t| ends_with(cx, end, t));
        if let Some(n) = tails.map(|t| t.chars().count()).max() {
            end = back_over(cx, end - n, closing_mark);
        }
        let numbered = self
            .refs(
                &Cx {
                    s: &cx.s[..end],
                    fin: false,
                },
                first,
            )
            .first()
            .is_some_and(|r| r.2);
        numbered
            && TRUTH_WORDS
                .iter()
                .any(|w| ends_with(cx, end, w) && verdict(first, end, w))
    }

    /// The claim is the verdict at the end of a line that starts with the number of a statement.
    fn ends_numbered_line(
        &self,
        cx: &Cx,
        subject: usize,
        claim: (usize, usize),
        truth: bool,
    ) -> bool {
        let lo = claim.0.saturating_sub(ITEM_LOOKBACK);
        let Some(line) = (lo..claim.0).rev().find(|k| cx.s[*k].ls) else {
            return false;
        };
        let before = Cx {
            s: &cx.s[..claim.0],
            fin: false,
        };
        // A weak reference is always at the line start
        let Some(&(_, re, true)) = self.refs(&before, line).first() else {
            return false;
        };
        let set_apart = subject.checked_sub(1).and_then(|p| cx.ch(p));
        let has_subject = (subject..claim.0).any(|k| cx.s[k].ch.is_alphanumeric());
        let rule = || {
            any_word(cx, re, claim.0, EXCEPTION_WORDS)
                || (any_word(cx, re, claim.0, RULE_WORDS)
                    && !any_word(cx, subject, claim.0, SO_WORDS))
        };
        let bracket = (subject..claim.0).any(|k| matches!(cx.s[k].ch, '[' | '【'));
        if subject <= re {
            return truth && has_subject;
        }
        let hyphen =
            set_apart == Some('-') && subject >= 2 && cx.s[subject - 2].ch.is_alphanumeric();
        match set_apart {
            _ if bracket => return true,
            // the end of a sentence, or a comma: "Stones do not drink, so it is false"
            Some(c) if is_sentence_end(c) => {
                if !(has_subject && rule()) {
                    return true;
                }
            }
            Some(',') => {
                if (has_subject || is_cjk(cx.s[claim.0].ch)) && !rule() {
                    return true;
                }
            }
            Some(c) if VERDICT_MARKS.contains(&c) && !hyphen => return true,
            _ => {}
        }
        if truth {
            // "Plants need water **Yes**"
            let plain = PLAIN_ANSWERS.contains(&text_of(cx, claim).as_str());
            return (plain && is_marked(cx, claim)) || self.verdict_pair(cx, (lo, line), claim);
        }
        // "1. For cutting grass use the mower": a line that names one choice only and asks nothing
        let own = text_of(cx, claim);
        self.loose.iter().any(|p| p.at(cx, claim.0))
            && !any_word(cx, re, claim.0, LINE_QUESTIONS)
            && !(re..claim.0).any(|k| {
                self.loose
                    .iter()
                    .any(|p| p.at(cx, k) && text_of(cx, (k, k + p.len())) != own)
            })
    }
}
