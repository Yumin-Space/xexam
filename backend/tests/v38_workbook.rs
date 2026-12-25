//! v3.8: the six-column importer never guesses an answer key, finds the real options behind a list or a dialogue, keeps every
//! explanation, says which rows deserve a look, and reads sheets without Japanese and files of other writers. Made-up sample
//! questions only. (Every way to write the letters of an answer: the table in `src/parser/letters.rs`.)
use std::io::{Cursor, Write};

use xexam_backend::export::xlsx::{question_cells, HEADER};
use xexam_backend::models::{Answer, Kind, ParsedWorkbook, Question};
use xexam_backend::parser::{check_xlsx, parse_workbook};

const NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RNS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS: &str = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/a.xml"/></Relationships>"#;

const UNCLEAR: &str =
    "D 列的答案看不出是哪几个选项（请只写选项字母，例如「【Answer】B」或「【Answer】C, E」）";
const TWO_LISTS: &str =
    "A 列里有两组以 A、B… 开头的内容，看不出哪一组是选项（题干里的列表请改用 1、2、3…）";
const LIST_IN_OPTION: &str = "A 列有一个选项里夹着以「A.」开头的一行，请检查选项有没有读错";
const ZH_UNALIGNED: &str = "B 列的中文题目和 A 列对不上（选项或小项不同），这道题不会显示中文";
const JA_UNALIGNED: &str = "C 列的日文题目和 A 列对不上（选项或小项不同），这道题不会显示日文";
const ZH_DIFFERS: &str = "E 列的中文答案和 D 列的英文答案不一致（已按英文答案导入）";

fn zip_of(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    for (n, b) in parts {
        w.start_file(*n, opts).expect("start");
        w.write_all(b.as_bytes()).expect("write");
    }
    let out = w.finish().expect("finish").into_inner();
    check_xlsx(&out).expect("valid xlsx");
    out
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn book(ns: &str, rns: &str) -> String {
    format!(
        r#"<workbook xmlns="{ns}" xmlns:r="{rns}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>"#
    )
}

fn sheet_xml(ns: &str, rows: &[Vec<String>], refs: bool) -> String {
    let mut s = String::new();
    for (i, cells) in rows.iter().enumerate() {
        let r = i + 1;
        s.push_str(&if refs {
            format!(r#"<row r="{r}">"#)
        } else {
            "<row>".to_string()
        });
        for (k, t) in cells.iter().enumerate() {
            let at = format!(
                r#" r="{}{r}""#,
                char::from(b'A' + u8::try_from(k).expect("col"))
            );
            s.push_str(&format!(
                r#"<c{} t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                if refs { &at } else { "" },
                esc(t)
            ));
        }
        s.push_str("</row>");
    }
    format!(r#"<worksheet xmlns="{ns}"><sheetData>{s}</sheetData></worksheet>"#)
}

fn parse(rows: &[Vec<String>]) -> ParsedWorkbook {
    let data = zip_of(&[
        ("xl/workbook.xml", &book(NS, RNS)),
        ("xl/_rels/workbook.xml.rels", RELS),
        ("xl/worksheets/a.xml", &sheet_xml(NS, rows, true)),
    ]);
    parse_workbook(&data).expect("parse")
}

fn row<const N: usize>(cells: [&str; N]) -> Vec<String> {
    cells.iter().map(|c| c.to_string()).collect()
}

/// The questions of rows A-F below the usual header row, with the warnings and the reasons of unreadable rows.
fn read(rows: &[[&str; 6]]) -> (Vec<Question>, Vec<String>, Vec<String>) {
    let mut all = vec![row(HEADER)];
    all.extend(rows.iter().map(|r| row(*r)));
    let pw = parse(&all);
    let reasons = |l: &[xexam_backend::models::SkippedRow]| -> Vec<String> {
        l.iter().map(|w| w.reason.clone()).collect()
    };
    let s = &pw.sheets[0];
    let lists = (reasons(&s.warnings), reasons(&s.skipped));
    (pw.questions, lists.0, lists.1)
}

fn one(cells: [&str; 6]) -> (Question, Vec<String>) {
    let (mut qs, warnings, skipped) = read(&[cells]);
    assert_eq!((qs.len(), skipped.len()), (1, 0), "{skipped:?}");
    (qs.remove(0), warnings)
}

fn reason(cells: [&str; 6]) -> String {
    let (qs, _, mut skipped) = read(&[cells]);
    assert_eq!((qs.len(), skipped.len()), (0, 1), "{:?}", qs.first());
    skipped.remove(0)
}

/// `q` exported and imported again is the same question.
fn round_trip(q: &Question) {
    let cells = question_cells(q);
    let cells: Vec<&str> = cells.iter().map(String::as_str).collect();
    let (again, _) = one(cells.try_into().expect("six cells"));
    assert_eq!(&again, q);
}

fn letters(l: &[&str]) -> Answer {
    Answer::Letters(l.iter().map(|s| s.to_string()).collect())
}

fn options(q: &Question) -> Vec<&str> {
    q.options.iter().map(|o| o.text.as_str()).collect()
}

const EN: &str = "How is tea made?\nA. Freeze it\nB. Heat a pot of water\nC. Plan B\nD. Wait";
const ZH: &str = "怎样泡茶？\nA. 冷冻\nB. 烧一锅水\nC. 乙计划\nD. 等待";
const JA: &str = "お茶はどういれますか。\nA. 凍らせる\nB. お湯をわかす\nC. 別の計画\nD. 待つ";

// ------------------------------------------------------------------ the answer key

#[test]
fn an_answer_with_text_does_not_get_extra_letters() {
    for (d, want) in [
        ("【Answer】B. Heat a pot of water", &["B"][..]),
        ("【Answer】C. Plan B", &["C"]),
        ("【Answer】\nB\nD\n【Explanation】x", &["B", "D"]),
        (
            "【Answer】\nB. Heat a pot of water\nD. Wait\n【Explanation】x",
            &["B", "D"],
        ),
        ("Answer: B\nD", &["B", "D"]),
        ("【Answer】Ｂ", &["B"]),
        ("B. Heat a pot of water", &["B"]),
    ] {
        let (q, warnings) = one([EN, ZH, JA, d, "【答案】", "【正解】"]);
        assert_eq!(q.answer, letters(want), "{d}");
        assert_eq!(
            q.kind,
            if want.len() > 1 {
                Kind::Multi
            } else {
                Kind::Single
            }
        );
        assert!(warnings.is_empty(), "{d}: {warnings:?}");
    }
}

/// The text of an option may go on in the next line, in the question and in the answer.
#[test]
fn an_answer_with_the_text_of_a_long_option_keeps_the_answer_below_it() {
    let a = "How is tea made?\nA. Freeze it\nB. Heat a pot of water and then\nwait for five minutes\nC. Plan\nD. Wait";
    let b = "B. Heat a pot of water and then\nwait for five minutes";
    for (d, want) in [
        (
            format!("【Answer】{b}\n【Explanation】It boils."),
            &["B"][..],
        ),
        (
            format!("【Answer】{b}\nD. Wait\n【Explanation】It boils."),
            &["B", "D"],
        ),
    ] {
        let (q, warnings) = one([a, "", "", &d, "", ""]);
        assert_eq!(q.answer, letters(want), "{d}");
        assert_eq!(q.explanation, "It boils.");
        assert!(warnings.is_empty(), "{warnings:?}");
    }
    let d = "【Answer】B. Heat a pot of water and then\nwait for ten minutes\nD. Wait";
    assert_eq!(reason([a, "", "", d, "", ""]), UNCLEAR);
}

#[test]
fn an_answer_that_can_be_read_in_two_ways_is_listed_as_unreadable() {
    for d in [
        "【Answer】B is correct, A is too slow",
        "【Answer】B or C",
        "【Answer】A–C",
        "【Answer】B\n【Explanation】x\n【Answer】D",
        "【Answer】A. Heat a pot of water",
    ] {
        assert_eq!(reason([EN, ZH, JA, d, "", ""]), UNCLEAR, "{d}");
    }
    assert_eq!(
        reason([EN, ZH, JA, "【Answer】Wait", "", ""]),
        "答案「Wait」里没有找到选项字母"
    );
}

#[test]
fn the_other_answer_columns_are_read_like_the_english_one() {
    let (q, warnings) = one([
        EN,
        ZH,
        JA,
        "【Answer】B",
        "【答案】B. 烧一锅水",
        "【正解】B. お湯をわかす",
    ]);
    assert_eq!(q.answer, letters(&["B"]));
    assert!(warnings.is_empty(), "{warnings:?}");
    // One that names two answers cannot be compared
    let (_, warnings) = one([
        EN,
        ZH,
        JA,
        "【Answer】B",
        "【答案】B 对，A 太慢",
        "【正解】B",
    ]);
    assert_eq!(warnings, [ZH_DIFFERS]);
}

#[test]
fn a_heading_over_the_wrong_answers_is_no_answer_key() {
    let d = "【Wrong answers】A is cold.\n【Answer】B\n【Explanation】It must boil.";
    let (q, _) = one([EN, "", "", d, "【错误答案】A 太冷\n【正确答案】B", ""]);
    assert_eq!(q.answer, letters(&["B"]));
    let e = q.explain.as_ref().expect("explain");
    assert_eq!(
        e.en.as_ref().expect("en").explanation,
        "【Wrong answers】A is cold.\n【Explanation】It must boil."
    );
    assert_eq!(e.zh.as_ref().expect("zh").explanation, "【错误答案】A 太冷");
    round_trip(&q);
}

// ------------------------------------------------------------------ the options

#[test]
fn the_options_come_after_a_list_or_a_dialogue_in_the_question() {
    let four = ["iron", "steel", "glass", "clay"];
    for (stem, tail, want) in [
        (
            "Needs:\na. cheap\nb. fast\nc. quiet\nWhich pan?",
            "A. iron\nB. steel\nC. glass\nD. clay",
            &four[..],
        ),
        (
            "Five steps:\na. one\nb. two\nc. three\nd. four\ne. five\nWhich pan?",
            "A. iron\nB. steel",
            &four[..2],
        ),
        (
            "A: Is it hot?\nB: Yes.\nWhat does B mean?",
            "A. iron\nB. steel\nC. glass\nD. clay",
            &four,
        ),
        (
            "A: Is it hot?\nB: Yes.\nC: No.\nWho is right?",
            "A. iron\nB. steel",
            &four[..2],
        ),
        (
            "A: Is it hot?\nB: Yes.\nWho is right?",
            "a. iron\nb. steel\nc. glass\nd. clay",
            &four,
        ),
        (
            "A. Smith and\nB. Jones cook.\nWhich pan?",
            "A. iron\nB. steel\nC. glass\nD. clay",
            &four,
        ),
        // a list inside an option, also next to an option in another style
        (
            "Which pan?",
            "A. iron\nB. steel\nC. both:\na. x\nb. y",
            &["iron", "steel", "both:\na. x\nb. y"],
        ),
        (
            "Which pan?",
            "A: iron\nB: steel\nC: both of these:\na. gold\nb. silver",
            &["iron", "steel", "both of these:\na. gold\nb. silver"],
        ),
        (
            "Which pan?",
            "A: iron\nB: any:\na. gold\nb. silver\nC: glass\nD: clay",
            &["iron", "any:\na. gold\nb. silver", "glass", "clay"],
        ),
        (
            "Which pan?",
            "A. iron\nB. steel\nC: glass\nD. one of these:\na. clay\nb. tin",
            &["iron", "steel", "glass", "one of these:\na. clay\nb. tin"],
        ),
        (
            "Which pan?",
            "A. iron\nb) steel\nC. glass\nD. one of these:\na. clay\nb. tin",
            &["iron", "steel", "glass", "one of these:\na. clay\nb. tin"],
        ),
        // an option in another style, letters on their own lines
        ("Which pan?", "A. iron\nB. steel\nC: glass\nD. clay", &four),
        ("Which pan?", "A. iron\nb) steel\nC. glass\nD. clay", &four),
        ("Which pan?", "A\niron\nB\nsteel\nC\nglass\nD\nclay", &four),
        ("Which pan?", "A: iron\nB: steel\nC: glass\nD: clay", &four),
    ] {
        let a = format!("{stem}\n{tail}");
        // Columns B and C are read by the same rules
        let (q, warnings) = one([&a, &a, &a, "【Answer】B", "", ""]);
        assert_eq!((q.stem.as_str(), &options(&q)[..]), (stem, want), "{a}");
        assert_eq!(q.answer, letters(&["B"]));
        for t in [&q.zh, &q.ja] {
            let t = t.as_ref().expect("lines up");
            assert_eq!(t.stem, stem);
            assert_eq!(t.options.as_deref().expect("options"), want);
        }
        assert!(warnings.is_empty(), "{a}: {warnings:?}");
        round_trip(&q);
    }
}

#[test]
fn two_lists_that_could_be_the_options_are_not_guessed_between() {
    let a = "Order these:\nA. one\nB. two\nC. three\nWhich comes first?\nA. iron\nB. steel";
    assert_eq!(reason([a, "", "", "【Answer】B", "", ""]), TWO_LISTS);
    // Options that are combinations of a list in the question
    let a = "Pans:\nA. iron\nB. steel\nC. glass\nWhich two?\na. A and B\nb. B and C";
    assert_eq!(reason([a, "", "", "【Answer】b", "", ""]), TWO_LISTS);
    // A list in the last option that nothing announces
    let a = "Which pan?\nA. iron\nB. steel\nC. both\na. x\nb. y";
    let (q, warnings) = one([a, "", "", "【Answer】B", "", ""]);
    assert_eq!(options(&q), ["iron", "steel", "both\na. x\nb. y"]);
    assert_eq!(warnings, [LIST_IN_OPTION]);
    // A single line that looks like an option A inside another option is imported with a warning
    let a = "Which pan?\nA. iron\nB. steel\nA. or both\nC. glass";
    let (q, warnings) = one([a, "", "", "【Answer】B", "", ""]);
    assert_eq!(options(&q), ["iron", "steel\nA. or both", "glass"]);
    assert_eq!(warnings, [LIST_IN_OPTION]);
}

/// The same question in three styles: every language keeps its options.
#[test]
fn languages_may_write_their_options_in_different_styles() {
    let en = "Which set?\nA. iron\nB. steel\nC. both of these:\na. gold\nb. silver";
    let zh = "哪一组？\nA：铁\nB：钢\nC：以下两种：\na. 金\nb. 银";
    let (q, warnings) = one([en, zh, "", "【Answer】B", "", ""]);
    assert!(warnings.is_empty(), "{warnings:?}");
    let zh = q.zh.as_ref().and_then(|z| z.options.as_ref()).expect("zh");
    assert_eq!(zh, &["铁", "钢", "以下两种：\na. 金\nb. 银"]);
}

/// The search for the options must not take time that grows with the square of the text.
#[test]
fn a_cell_full_of_option_lines_is_read_quickly() {
    let a = format!("Which?\n{}", "A. x\nB. y\n".repeat(100_000));
    let t = std::time::Instant::now();
    assert_eq!(reason([&a, "", "", "【Answer】B", "", ""]), TWO_LISTS);
    assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
}

// ------------------------------------------------------------------ explanations

#[test]
fn every_explanation_is_kept() {
    let d = "【Answer】B\n【Explanation】Water boils.\n【Why not A】flat.\n【Memory aid】Hot pot.\n【Correct answer again】B it is\n【Explanation of C】\ntoo thin";
    let e = "【答案】B\n【解析】水会沸腾。\n【错误选项解析】A 太冷。\n【译文】泡茶要热水。";
    let (q, warnings) = one([
        EN,
        ZH,
        JA,
        d,
        e,
        "【正解】B\n【解説】\n【詳しい解説】沸騰します。",
    ]);
    assert_eq!(q.answer, letters(&["B"]));
    assert!(warnings.is_empty(), "{warnings:?}");
    let ex = q.explain.as_ref().expect("explain");
    let en = ex.en.as_ref().expect("en");
    assert_eq!(
        en.explanation,
        "Water boils.\n【Why not A】flat.\n【Correct answer again】B it is\n【Explanation of C】\ntoo thin"
    );
    assert_eq!(en.mnemonic, "Hot pot.");
    assert_eq!(
        ex.zh.as_ref().expect("zh").explanation,
        "水会沸腾。\n【错误选项解析】A 太冷。\n【译文】泡茶要热水。"
    );
    // An empty first section does not hide the next one
    assert_eq!(ex.ja.as_ref().expect("ja").explanation, "沸騰します。");
    round_trip(&q);
}

#[test]
fn text_under_the_answer_belongs_to_the_explanation() {
    for (d, want) in [
        (
            "【Answer】B (sure)\nBecause it boils (100 °C).",
            "Because it boils (100 °C).",
        ),
        (
            "【Answer】B\nA. too cold\nB. right\nC. too slow",
            "A. too cold\nB. right\nC. too slow",
        ),
        (
            "【Answer】B\nIt boils.\n【Explanation】Steam rises.",
            "It boils.\nSteam rises.",
        ),
        ("Answer: B\nIt boils.", "It boils."),
        // an answer line inside the explanation: its text is there already
        (
            "【Explanation】Water boils.\nAnswer: B\nRemember that.",
            "Water boils.\nAnswer: B\nRemember that.",
        ),
    ] {
        let (q, _) = one([EN, "", "", d, "", ""]);
        assert_eq!(q.answer, letters(&["B"]), "{d}");
        let en = q.explain.as_ref().and_then(|e| e.en.as_ref()).expect("en");
        assert_eq!(en.explanation, want);
        assert_eq!(en.note, if d.contains("sure") { "sure" } else { "" });
        round_trip(&q);
    }
}

// ------------------------------------------------------------------ warnings

#[test]
fn a_language_that_does_not_line_up_is_reported() {
    let short = |t: &str| t.rsplit_once('\n').expect("lines").0.to_string();
    let (q, warnings) = one([
        EN,
        &short(ZH),
        &short(JA),
        "【Answer】B",
        "【答案】A",
        "【正解】B",
    ]);
    assert!(q.zh.is_none() && q.ja.is_none());
    assert_eq!(warnings, [ZH_UNALIGNED, JA_UNALIGNED, ZH_DIFFERS]);
    // An empty cell, or the hotspot marker alone, is no mistake
    let hot = "HOTSPOT\nPick.\n1. Ice is cold.\tYes / No\n2. Fire is cold.\tYes / No";
    let (_, warnings) = one([hot, "热点题", "", "【Answer】1 Yes; 2 No", "", ""]);
    assert!(warnings.is_empty(), "{warnings:?}");
}

// ------------------------------------------------------------------ hotspots

fn hotspot(choices: &str, n: usize) -> String {
    (1..=n).fold("HOTSPOT\nPick one.".to_string(), |s, i| {
        format!("{s}\n{i}. Item {i}\t{choices}")
    })
}

#[test]
fn choices_that_differ_only_in_punctuation_are_told_apart() {
    for (choices, n, d, want) in [
        ("1.5 / 15", 2, "1 15; 2 1.5", &[1, 0][..]),
        ("v1.1 / v11", 2, "1. v11; 2. V1.1", &[1, 0]),
        ("5 / -5", 2, "1 -5; 2 - 5", &[1, 0]),
        ("Model-Stage / Final", 2, "1 model stage; 2 final", &[0, 1]),
        ("Yes / No", 2, "1 是；2 いいえ", &[0, 1]),
        ("Yes / No", 2, "1 Yes 2 No", &[0, 1]),
        // one item with a choice of several words
        ("Before cooking / After cooking", 1, "1 After cooking", &[1]),
        ("Step 1 / Step 2", 1, "1 Step 2", &[1]),
    ] {
        let a = hotspot(choices, n);
        let (q, _) = one([&a, "", "", &format!("【Answer】{d}"), "", ""]);
        assert_eq!(q.answer, Answer::Indexes(want.to_vec()), "{choices}: {d}");
        round_trip(&q);
    }
    // Neither of the two is written like the answer
    let a = hotspot("1.5 / 1-5", 1);
    assert_eq!(
        reason([&a, "", "", "【Answer】1. 1.5; 1. 1-5", "", ""]),
        "第 1 小项的答案「1.5 / 1-5」不在选项「1.5 / 1-5」里"
    );
    assert_eq!(
        reason([&a, "", "", "【Answer】1. 1/5", "", ""]),
        "第 1 小项的答案「1/5」不在选项「1.5 / 1-5」里"
    );
}

// ------------------------------------------------------------------ which layout is it

#[test]
fn a_sheet_without_japanese_is_a_six_column_sheet() {
    let head = row([
        "Question",
        "题目",
        "Japanese",
        "Answer",
        "Answer (zh)",
        "Answer (ja)",
    ]);
    // English only; English and Chinese; Chinese headings in both answer columns; a hotspot
    let hot = hotspot("Yes / No", 2);
    for cells in [
        row([EN, "", "", "【Answer】B\n【Explanation】It boils."]),
        row([EN, ZH, "", "【Answer】B", "【答案】B"]),
        row([EN, ZH, "", "【答案】B", "【答案】B"]),
        row([hot.as_str(), "", "", "【Answer】1 Yes; 2 No"]),
    ] {
        for rows in [vec![cells.clone()], vec![head.clone(), cells.clone()]] {
            let pw = parse(&rows);
            assert_eq!(pw.questions.len(), 1, "{rows:?}: {:?}", pw.sheets);
            assert!(!pw.has_old_layout());
            assert!(pw.sheets[0].skipped.is_empty() && pw.sheets[0].warnings.is_empty());
        }
    }
}

#[test]
fn the_old_layouts_are_still_told_apart() {
    let old = |rows: &[Vec<String>]| {
        let pw = parse(rows);
        assert!(pw.questions.iter().all(|q| !q.is_six_column()), "{rows:?}");
        let skipped = pw.sheets.first().map_or(0, |s| s.skipped.len());
        (pw.questions.len(), skipped)
    };
    let answer = "【答案】B\n\n【解析】烧水。";
    // three columns; three columns moved one to the right; four columns; four columns whose Japanese is missing
    assert_eq!(old(&[row([JA, ZH, answer])]), (1, 0));
    assert_eq!(old(&[row(["", JA, ZH, answer])]).0, 0);
    assert_eq!(old(&[row([EN, ZH, JA, answer])]), (1, 0));
    assert_eq!(old(&[row([EN, ZH, "", answer])]).0, 0);
    assert_eq!(
        old(&[row([EN, ZH, JA, answer]), row([EN, ZH, "", answer])]).0,
        1
    );
}

// ------------------------------------------------------------------ files of other writers

#[test]
fn files_of_other_writers_are_read() {
    let rows = vec![
        row(HEADER),
        row([EN, ZH, JA, "【Answer】B", "【答案】B", "【正解】B"]),
    ];
    let plain = parse(&rows);
    assert_eq!(plain.questions.len(), 1);
    // rows and cells without references
    let no_refs = zip_of(&[
        ("xl/workbook.xml", &book(NS, RNS)),
        ("xl/_rels/workbook.xml.rels", RELS),
        ("xl/worksheets/a.xml", &sheet_xml(NS, &rows, false)),
    ]);
    // "Strict Open XML Spreadsheet"
    let ns = "http://purl.oclc.org/ooxml/spreadsheetml/main";
    let rns = "http://purl.oclc.org/ooxml/officeDocument/relationships";
    let strict = zip_of(&[
        ("xl/workbook.xml", &book(ns, rns)),
        ("xl/_rels/workbook.xml.rels", RELS),
        ("xl/worksheets/a.xml", &sheet_xml(ns, &rows, true)),
    ]);
    // the shared strings under another name
    let mut cells = String::new();
    let mut shared = String::new();
    for (i, t) in rows.iter().flatten().enumerate() {
        let (r, c) = (
            i / 6 + 1,
            char::from(b'A' + u8::try_from(i % 6).expect("col")),
        );
        if c == 'A' {
            cells.push_str(&format!(
                "{}<row r=\"{r}\">",
                if r > 1 { "</row>" } else { "" }
            ));
        }
        cells.push_str(&format!(r#"<c r="{c}{r}" t="s"><v>{i}</v></c>"#));
        shared.push_str(&format!("<si><t>{}</t></si>", esc(t)));
    }
    let named = zip_of(&[
        ("xl/workbook.xml", &book(NS, RNS)),
        (
            "xl/_rels/workbook.xml.rels",
            &RELS.replace(
                "</Relationships>",
                &format!(r#"<Relationship Id="rId2" Type="{RNS}/sharedStrings" Target="strings1.xml"/></Relationships>"#),
            ),
        ),
        (
            "xl/worksheets/a.xml",
            &format!(r#"<worksheet xmlns="{NS}"><sheetData>{cells}</row></sheetData></worksheet>"#),
        ),
        (
            "xl/strings1.xml",
            &format!(r#"<sst xmlns="{NS}">{shared}</sst>"#),
        ),
    ]);
    for (what, data) in [
        ("no references", no_refs),
        ("strict", strict),
        ("strings", named),
    ] {
        let pw = parse_workbook(&data).expect("parse");
        assert_eq!(pw.questions, plain.questions, "{what}");
        assert_eq!(pw.sheets, plain.sheets, "{what}");
    }
    // A cell with a reference sets the column for the ones after it, a row its number
    let xml = format!(
        r#"<worksheet xmlns="{NS}"><sheetData><row r="5"/><row>{}{}{}</row></sheetData></worksheet>"#,
        [EN, ZH]
            .map(|t| format!(r#"<c t="inlineStr"><is><t>{t}</t></is></c>"#))
            .concat(),
        r#"<c r="D6" t="inlineStr"><is><t>【Answer】B</t></is></c>"#,
        r#"<c t="inlineStr"><is><t>【答案】B</t></is></c>"#,
    );
    let pw = parse_workbook(&zip_of(&[
        ("xl/workbook.xml", &book(NS, RNS)),
        ("xl/_rels/workbook.xml.rels", RELS),
        ("xl/worksheets/a.xml", &xml),
    ]))
    .expect("parse");
    assert_eq!(pw.questions.len(), 1, "{:?}", pw.sheets);
    assert_eq!(pw.questions[0].row, 6);
}
