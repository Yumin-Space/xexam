//! Validation of one parsed question against its slot (GP-4). The first failing rule is the reason.
//!
//! C1 (the slot belongs to the batch and is not filled twice in one answer) is the caller's job (`run.rs`); `Copy`
//! and `Duplicate` come from `dedup.rs`.

use std::collections::HashSet;

use crate::gen::dedup::{norm, option_norm};
use crate::gen::parse::RawQuestion;
use crate::gen::plan::Slot;
use crate::gen::text::{
    chars, has_letter_ref_in, has_positional, labelled_options, looks_chinese, looks_english,
    looks_japanese, names_letters,
};
use crate::gen::Tri;

/// Why a question was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Reject {
    UnknownSlot,
    DuplicateSlot,
    OptionCount,
    CorrectCount,
    Empty,
    TooShort,
    TooLong,
    Language,
    Untranslated,
    DupOption,
    PositionalOption,
    LetterRef,
    Copy,
    Duplicate,
    // The four below are used only by the import's conversion checks (IA-4)
    NotVerbatim,
    OptionOrder,
    AnswerMismatch,
    TrueFalse,
}

impl Reject {
    /// The wire word of a rejection reason (logs and tests).
    pub fn code(self) -> &'static str {
        match self {
            Reject::UnknownSlot => "unknownSlot",
            Reject::DuplicateSlot => "duplicateSlot",
            Reject::OptionCount => "optionCount",
            Reject::CorrectCount => "correctCount",
            Reject::Empty => "empty",
            Reject::TooShort => "tooShort",
            Reject::TooLong => "tooLong",
            Reject::Language => "language",
            Reject::Untranslated => "untranslated",
            Reject::DupOption => "dupOption",
            Reject::PositionalOption => "positionalOption",
            Reject::LetterRef => "letterRef",
            Reject::Copy => "copy",
            Reject::Duplicate => "duplicate",
            Reject::NotVerbatim => "notVerbatim",
            Reject::OptionOrder => "optionOrder",
            Reject::AnswerMismatch => "answerMismatch",
            Reject::TrueFalse => "trueFalse",
        }
    }
}

pub const STEM_MIN: usize = 8;
pub const STEM_MIN_EN: usize = 20;
pub const STEM_MAX: usize = 800;
pub const OPTION_MIN: usize = 1;
pub const OPTION_MAX: usize = 300;
pub const EXPL_MIN: usize = 8;
pub const EXPL_MIN_EN: usize = 20;
pub const EXPL_MAX: usize = 1200;

fn length_rule(t: &Tri, min: usize, min_en: usize, max: usize) -> Result<(), Reject> {
    for (k, s) in t.all().iter().enumerate() {
        let n = chars(s.trim());
        let lo = if k == 0 { min_en } else { min };
        if n < lo {
            return Err(Reject::TooShort);
        }
        if n > max {
            return Err(Reject::TooLong);
        }
    }
    Ok(())
}

pub(crate) fn language_rule(t: &Tri) -> Result<(), Reject> {
    if looks_english(&t.en) && looks_chinese(&t.zh) && looks_japanese(&t.ja) {
        Ok(())
    } else {
        Err(Reject::Language)
    }
}

/// The stem calls things by letters in one of its languages, so "A is right" is about them (see [`names_letters`]).
fn stem_names_letters(q: &RawQuestion) -> bool {
    q.stem.all().iter().any(|s| names_letters(s))
}

/// Repairs what C8 would refuse: option labels ("A. ...") are dropped, and every letter reference in the options and
/// the explanation becomes the quoted text of that option in the same language. `explanation_only`: the options stay
/// as they are (the import keeps the source's option texts verbatim).
pub fn repair_letter_refs(q: &mut crate::gen::parse::RawQuestion, explanation_only: bool) {
    use crate::gen::text::{fix_letter_refs, strip_own_label};
    if !explanation_only {
        // labels go only when EVERY option of a language starts with its own letter ("A. …", "B. …", …)
        for lang in 0..3 {
            let stripped: Option<Vec<String>> = q
                .options
                .iter()
                .enumerate()
                .map(|(i, o)| strip_own_label(o.text.all()[lang], i))
                .collect();
            if let Some(all) = stripped {
                for (o, t) in q.options.iter_mut().zip(all) {
                    match lang {
                        0 => o.text.en = t,
                        1 => o.text.zh = t,
                        _ => o.text.ja = t,
                    }
                }
            }
        }
    }
    let named = stem_names_letters(q);
    for lang in 0..3 {
        let texts: Vec<String> = q
            .options
            .iter()
            .map(|o| o.text.all()[lang].to_string())
            .collect();
        let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
        let fix = |s: &mut String| *s = fix_letter_refs(s, &refs, lang, named);
        match lang {
            0 => fix(&mut q.explanation.en),
            1 => fix(&mut q.explanation.zh),
            _ => fix(&mut q.explanation.ja),
        }
        if !explanation_only {
            for o in &mut q.options {
                let t = match lang {
                    0 => &mut o.text.en,
                    1 => &mut o.text.zh,
                    _ => &mut o.text.ja,
                };
                *t = fix_letter_refs(t, &refs, lang, named);
            }
        }
    }
}

/// C2 .. C8 for one question.
pub fn check(q: &RawQuestion, slot: &Slot) -> Result<(), Reject> {
    // C2, C3
    if q.options.len() != slot.opts as usize {
        return Err(Reject::OptionCount);
    }
    if q.options.iter().filter(|o| o.correct).count() != slot.correct.len() {
        return Err(Reject::CorrectCount);
    }
    // C4: non-empty first, then the lengths.
    let empty = |t: &Tri| t.all().iter().any(|s| s.trim().is_empty());
    if empty(&q.stem) || empty(&q.explanation) || q.options.iter().any(|o| empty(&o.text)) {
        return Err(Reject::Empty);
    }
    length_rule(&q.stem, STEM_MIN, STEM_MIN_EN, STEM_MAX)?;
    for o in &q.options {
        length_rule(&o.text, OPTION_MIN, OPTION_MIN, OPTION_MAX)?;
    }
    length_rule(&q.explanation, EXPL_MIN, EXPL_MIN_EN, EXPL_MAX)?;
    // C5: a stem copied into another language is `Untranslated` (checked first: such a copy also fails the language
    // ratios, and the copy is the more useful reason); then the language ratios of stem and explanation.
    if norm(&q.stem.zh) == norm(&q.stem.ja) || norm(&q.stem.en) == norm(&q.stem.zh) {
        return Err(Reject::Untranslated);
    }
    language_rule(&q.stem)?;
    language_rule(&q.explanation)?;
    // C6: options distinct within each language.
    for lang in 0..3 {
        let mut seen = HashSet::new();
        for o in &q.options {
            if !seen.insert(option_norm(o.text.all()[lang])) {
                return Err(Reject::DupOption);
            }
        }
    }
    // C7
    if q.options
        .iter()
        .any(|o| o.text.all().iter().any(|s| has_positional(s)))
    {
        return Err(Reject::PositionalOption);
    }
    // C8: letter references in explanations and options, labelled options.
    option_letters(q)
}

/// C8: no text may refer to an option by its letter, and no option set may carry labels (the options are shuffled).
pub(crate) fn option_letters(q: &RawQuestion) -> Result<(), Reject> {
    let labelled = |lang: usize| {
        let texts: Vec<&str> = q.options.iter().map(|o| o.text.all()[lang]).collect();
        labelled_options(&texts)
    };
    let named = stem_names_letters(q);
    let refers = |t: &Tri| t.all().iter().any(|s| has_letter_ref_in(s, named));
    if refers(&q.explanation) || q.options.iter().any(|o| refers(&o.text)) || (0..3).any(labelled) {
        return Err(Reject::LetterRef);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gen::parse::RawOption;
    use crate::gen::testkit::*;
    use crate::gen::Kind;

    fn slot(opts: u8, correct: Vec<u8>) -> Slot {
        Slot {
            no: 1,
            stratum: 0,
            kind: if correct.len() > 1 {
                Kind::Multi
            } else {
                Kind::Single
            },
            opts,
            correct,
            seed: "x".into(),
            diff: None,
        }
    }

    fn good(s: &Slot) -> RawQuestion {
        raw_for(s, 7)
    }

    #[test]
    fn a_valid_question_passes() {
        let s = slot(4, vec![2]);
        assert_eq!(check(&good(&s), &s), Ok(()));
        let m = slot(5, vec![0, 3]);
        assert_eq!(check(&good(&m), &m), Ok(()));
    }

    #[test]
    fn option_and_correct_counts() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.options.pop();
        assert_eq!(check(&q, &s), Err(Reject::OptionCount));
        let mut q = good(&s);
        q.options[1].correct = true;
        assert_eq!(check(&q, &s), Err(Reject::CorrectCount));
        let mut q = good(&s);
        q.options[0].correct = false;
        assert_eq!(check(&q, &s), Err(Reject::CorrectCount));
    }

    #[test]
    fn empty_and_length_rules() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.zh = "   ".into();
        assert_eq!(check(&q, &s), Err(Reject::Empty));
        let mut q = good(&s);
        q.options[2].text.ja.clear();
        assert_eq!(check(&q, &s), Err(Reject::Empty));
        let mut q = good(&s);
        q.stem.en = "Too short".into();
        assert_eq!(check(&q, &s), Err(Reject::TooShort));
        let mut q = good(&s);
        q.stem.zh = "短".repeat(7);
        assert_eq!(check(&q, &s), Err(Reject::TooShort));
        let mut q = good(&s);
        q.stem.zh = "长".repeat(801);
        assert_eq!(check(&q, &s), Err(Reject::TooLong));
        let mut q = good(&s);
        q.options[0].text.en = "x".repeat(301);
        assert_eq!(check(&q, &s), Err(Reject::TooLong));
        let mut q = good(&s);
        q.explanation.ja = "あ".repeat(1201);
        assert_eq!(check(&q, &s), Err(Reject::TooLong));
        let mut q = good(&s);
        q.explanation.en = "short expl".into();
        assert_eq!(check(&q, &s), Err(Reject::TooShort));
    }

    #[test]
    fn boundaries_are_accepted() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.zh = "中".repeat(8);
        q.stem.en = "a".repeat(20);
        q.options[0].text.en = "x".repeat(300);
        q.options[1].text.zh = "项".to_string();
        q.explanation.zh = "说".repeat(1200);
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn language_rules() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.en = han(1, 30); // Chinese text in the English field
        assert_eq!(check(&q, &s), Err(Reject::Language));
        let mut q = good(&s);
        q.stem.zh = tri(2, 10).ja; // kana in the Chinese field
        assert_eq!(check(&q, &s), Err(Reject::Language));
        let mut q = good(&s);
        q.stem.ja = tri(3, 10).zh; // no kana in the Japanese field
        assert_eq!(check(&q, &s), Err(Reject::Language));
        let mut q = good(&s);
        q.explanation.en = kana(4, 30);
        assert_eq!(check(&q, &s), Err(Reject::Language));
    }

    #[test]
    fn mixed_technical_terms_are_fine() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.en = format!("{} and the SKU-12 plus 蒸气 label", en_text(40, 6));
        q.stem.zh = format!("{} 以及 SKU-12 和 steam", han(40, 8));
        q.stem.ja = format!("{} と SKU-12", kana(40, 8));
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn untranslated_stems() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.zh = q.stem.en.clone();
        assert_eq!(check(&q, &s), Err(Reject::Untranslated));
        let mut q = good(&s);
        q.stem.zh = format!("{}。", q.stem.ja);
        assert_eq!(check(&q, &s), Err(Reject::Untranslated));
        assert_eq!(norm("Ab, c!"), norm("a B C"));
    }

    #[test]
    fn duplicate_options_per_language() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.options[2].text.zh = format!("{}！", q.options[0].text.zh);
        assert_eq!(check(&q, &s), Err(Reject::DupOption));
        let mut q = good(&s);
        let first = q.options[0].text.en.to_uppercase();
        q.options[3].text.en = first;
        assert_eq!(check(&q, &s), Err(Reject::DupOption));
    }

    #[test]
    fn positional_options_are_refused() {
        let s = slot(4, vec![1]);
        for text in ["All of the above", "以上都对", "上記のすべて"] {
            let mut q = good(&s);
            q.options[3].text.en = text.into();
            assert_eq!(check(&q, &s), Err(Reject::PositionalOption), "{text}");
        }
    }

    #[test]
    fn letter_references_are_refused() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.explanation.en = format!("{} so Option B is wrong", en_text(50, 5));
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
        let mut q = good(&s);
        q.explanation.zh = format!("{}选项 C", han(50, 8));
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
        let mut q = good(&s);
        q.explanation.ja = format!("{}Ａが正しい", kana(50, 8));
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
        let mut q = good(&s);
        q.options[1].text.en = "A. Steam oven".into();
        q.options[2].text.en = "B. Gas oven".into();
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
        let mut q = good(&s);
        q.options[1].text.zh = "（C）蒸气".into();
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
    }

    #[test]
    fn letters_that_are_content_pass_the_repair_and_the_check() {
        let s = slot(4, vec![1]);
        for (k, text) in [
            (0usize, "C: drive of the server"),
            (1, "E. coli in the raw milk"),
            (3, "C:\\Windows"),
        ] {
            let mut q = good(&s);
            q.options[k].text.en = text.into();
            repair_letter_refs(&mut q, false);
            assert_eq!(q.options[k].text.en, text);
            assert_eq!(check(&q, &s), Ok(()), "{text}");
        }
        let mut q = good(&s);
        q.explanation.zh = "A项目的回收期比B项目短，所以先做它。".into();
        q.explanation.ja = "ビタミンCが正常に働くためには水が要る。".into();
        repair_letter_refs(&mut q, false);
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn an_explanation_that_judges_options_by_letter_is_rewritten() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.explanation = Tri::new(
            "B is correct because it is sharp. A and C are wrong.",
            "正确答案是B。A错误，C也不对。",
            "正解はBです。ほかは違います。",
        );
        assert_eq!(check(&q, &s), Err(Reject::LetterRef));
        let b = q.options[1].text.clone();
        repair_letter_refs(&mut q, false);
        assert_eq!(check(&q, &s), Ok(()));
        assert!(q.explanation.en.starts_with(&format!("\"{}\" is", b.en)));
        assert!(q.explanation.zh.contains(&format!("“{}”", b.zh)));
        assert!(q.explanation.ja.contains(&format!("「{}」", b.ja)));
    }

    #[test]
    fn a_verdict_on_a_thing_that_the_stem_calls_by_a_letter_stays_as_written() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem.en =
            "Technician A blames the fuse and technician B blames the relay. Who is right?".into();
        q.options[2].text.en = "Neither A nor B is correct".into();
        q.explanation.en = "A is right, because the fuse is open. B is wrong.".into();
        let before = q.clone();
        repair_letter_refs(&mut q, false);
        assert_eq!(q.explanation.en, before.explanation.en);
        assert_eq!(q.options[2].text.en, before.options[2].text.en);
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn options_that_differ_only_in_symbols_are_different() {
        let s = slot(4, vec![1]);
        for set in [
            ["a == b", "a != b", "a <= b", "a >= b"],
            ["C", "C++", "C#", "Java"],
            ["-5", "5", "10", "-10"],
            ["n", "n!", "n?", "2n"],
        ] {
            let mut q = good(&s);
            for (o, t) in q.options.iter_mut().zip(set) {
                o.text = Tri::new(t, t, t);
            }
            assert_eq!(check(&q, &s), Ok(()), "{set:?}");
        }
        let mut q = good(&s);
        q.options[0].text.en = "Probe.".into();
        q.options[1].text.en = " probe".into();
        assert_eq!(check(&q, &s), Err(Reject::DupOption));
    }

    #[test]
    fn a_question_about_japanese_may_quote_it() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.stem = Tri::new(
            "Which particle fits the blank in the sentence 「私_学生です」?",
            "下列哪个助词最适合填入「私_学生です」的空格？",
            "「私_学生です」の空欄に最も合う助詞はどれですか。",
        );
        for (o, t) in q.options.iter_mut().zip(["は", "を", "に", "で"]) {
            o.text = Tri::new(t, t, t);
        }
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn letter_like_words_pass() {
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.explanation.en = format!(
            "{} Plan A is cheaper and the IPv6 address works; the answer a user gives is stored",
            en_text(60, 4)
        );
        q.options[0].text.en = "A/B testing".into();
        q.options[2].text.en = "B2B order".into();
        assert_eq!(check(&q, &s), Ok(()));
    }

    #[test]
    fn order_of_rules() {
        // Several faults at once: the first rule in the order wins.
        let s = slot(4, vec![1]);
        let mut q = good(&s);
        q.options.push(RawOption {
            text: tri(99, 2),
            correct: false,
        });
        q.stem.en = String::new();
        assert_eq!(check(&q, &s), Err(Reject::OptionCount));
        let mut q = good(&s);
        q.stem.en = String::new();
        q.options[3].text.en = "All of the above".into();
        assert_eq!(check(&q, &s), Err(Reject::Empty));
    }
}
