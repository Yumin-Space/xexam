//! v3.7: which picture of a workbook belongs to which question, what is refused and what the preview says about it.
//! Workbooks are built here, never saved by a real Excel. Made-up questions only.
#[path = "figure_common/mod.rs"]
mod fc;

use fc::{
    at, gif, jpeg, one, pic, pic_blip, pic_with, png, png_of, question_row, sheet, small_in, two,
    xlsx, Row, Sheet, COLS,
};
use std::sync::Arc;
use std::time::{Duration, Instant};
use xexam_backend::error::ImportError;
use xexam_backend::models::{Figure, FigureNote, ParsedWorkbook};
use xexam_backend::parser::{check_xlsx, parse_workbook, parse_workbook_until};

fn parse(sheets: &[Sheet], parts: &[(&str, Vec<u8>)]) -> ParsedWorkbook {
    let data = xlsx(sheets, parts);
    check_xlsx(&data).expect("accepted");
    parse_workbook(&data).expect("parsed")
}

/// `side/language` of every picture of the question in `row`, or "" when the row has none.
fn sides(wb: &ParsedWorkbook, row: i64) -> String {
    let list: Vec<String> = figures(wb, row)
        .iter()
        .map(|f| format!("{}/{}", f.at, f.lang))
        .collect();
    list.join(" ")
}

fn figures(wb: &ParsedWorkbook, row: i64) -> &[Figure] {
    let q = wb.questions.iter().find(|q| q.row == row).expect("row");
    &q.figures
}

/// The notes of the first sheet as `cell code` (with the width of `small`).
fn notes(wb: &ParsedWorkbook) -> Vec<String> {
    let text = |n: &FigureNote| match n.w {
        Some(w) => format!("{} {} {w}", n.cell, n.code),
        None => format!("{} {}", n.cell, n.code),
    };
    wb.sheets[0].figure_notes.iter().map(text).collect()
}

/// One anchor over a sheet with the questions 2, 3 and 4.
fn with_anchor(head: &str, anchor: String) -> ParsedWorkbook {
    let mut s = sheet("Soup", 3).media("r1", "a.png").with(anchor);
    s.head = head.to_string();
    parse(&[s], &[("a.png", png(1080, 1350, "a"))])
}

const ALL: [&str; 6] = [
    "stem/en",
    "stem/zh",
    "stem/ja",
    "explain/en",
    "explain/zh",
    "explain/ja",
];

// ---------------------------------------------------------------- 1.1, 1.2: the cell

#[test]
fn every_column_gives_its_side_and_language() {
    for (i, want) in ALL.iter().enumerate() {
        let cell = format!("{}3", char::from(b'A' + u8::try_from(i).expect("col")));
        for anchor in [
            small_in(&cell, "r1"),
            one(at(&cell).off(3.0, 3.0), 200.0, 100.0, &pic("r1")),
        ] {
            let wb = with_anchor(COLS, anchor);
            assert_eq!(sides(&wb, 3), *want, "{cell}");
            assert_eq!(
                (sides(&wb, 2), sides(&wb, 4)),
                (String::new(), String::new())
            );
            let mut counts = [0; 6];
            counts[i] = 1;
            assert_eq!(wb.sheets[0].figures, counts);
            assert!(notes(&wb).is_empty(), "{:?}", notes(&wb));
        }
    }
}

#[test]
fn the_reference_has_the_fixed_shape() {
    let mut s = sheet("Soup", 1).media("r1", "a.png").media("r2", "b.gif");
    s.anchors = vec![
        small_in("D2", "r2"),
        two(
            at("B2").off(1.0, 1.0),
            at("B2").off(50.0, 50.0),
            &pic_with("r1", r#"descr="Two pots&#10; on a stove""#, "", ""),
        ),
    ];
    let bytes = png(1080, 1350, "x");
    let wb = parse(&[s], &[("a.png", bytes.clone()), ("b.gif", gif(640, 480))]);
    let q = serde_json::to_value(&wb.questions[0]).expect("json");
    let keys: Vec<&String> = q.as_object().expect("object").keys().collect();
    let place = keys.iter().position(|k| *k == "figures").expect("figures");
    assert_eq!(
        (keys[place - 1].as_str(), keys[place + 1].as_str()),
        ("explain", "id")
    );
    use sha2::{Digest, Sha256};
    let hash = |b: &[u8]| -> String {
        Sha256::digest(b)
            .iter()
            .take(16)
            .map(|x| format!("{x:02x}"))
            .collect()
    };
    assert_eq!(
        q["figures"].to_string(),
        format!(
            r#"[{{"at":"stem","lang":"zh","hash":"{}","w":1080,"h":1350,"alt":"Two pots on a stove"}},{{"at":"explain","lang":"en","hash":"{}","w":640,"h":480}}]"#,
            hash(&bytes),
            hash(&gif(640, 480))
        )
    );
    // The bytes are kept as they are, next to the reference and never in the JSON
    let data = wb.questions[0].figures[0].data.as_ref().expect("data");
    assert_eq!((data.mime, &data.bytes), ("image/png", &bytes));
}

#[test]
fn relative_and_absolute_targets() {
    for target in ["../media/a.png", "/xl/media/a.png", "./../media/a.png"] {
        let s = sheet("Soup", 1)
            .rel("r1", target, false)
            .with(small_in("E2", "r1"));
        let wb = parse(&[s], &[("a.png", png(900, 900, "a"))]);
        assert_eq!(sides(&wb, 2), "explain/zh", "{target}");
    }
    let mut s = sheet("Soup", 1)
        .media("r1", "a.png")
        .with(small_in("E2", "r1"));
    s.drawing = "/xl/drawings/drawing1.xml".to_string();
    let wb = parse(&[s], &[("a.png", png(900, 900, "a"))]);
    assert_eq!(sides(&wb, 2), "explain/zh");
}

#[test]
fn a_corner_just_before_the_next_column_counts_as_there() {
    // Column width 700 px, 64 px when nothing is written, 140 px from the default width
    for (head, width) in [
        (COLS, 700.0),
        ("", 64.0),
        (
            r#"<sheetFormatPr defaultColWidth="20" defaultRowHeight="15"/>"#,
            140.0,
        ),
    ] {
        for (left, want) in [
            (width - 12.0, "explain/zh"),
            (width - 1.0, "explain/zh"),
            (width, "explain/zh"),
            (width + 30.0, "explain/zh"),
            (width - 13.0, "explain/en"),
            (5.0, "explain/en"),
        ] {
            let from = at("D3").off(left, 5.0);
            let to = at("E3").off(60.0, 60.0);
            let wb = with_anchor(head, two(from, to, &pic("r1")));
            assert_eq!(sides(&wb, 3), want, "two cells, {left} of {width}");
            let wb = with_anchor(head, one(from, 700.0, 50.0, &pic("r1")));
            assert_eq!(sides(&wb, 3), want, "one cell, {left} of {width}");
        }
        // It ends in the same cell: never moved
        let from = at("D3").off(width - 5.0, 5.0);
        let wb = with_anchor(head, two(from, at("D3").off(width - 1.0, 60.0), &pic("r1")));
        assert_eq!(sides(&wb, 3), "explain/en");
        let wb = with_anchor(head, one(from, 4.0, 50.0, &pic("r1")));
        assert_eq!(sides(&wb, 3), "explain/en");
    }
}

#[test]
fn a_picture_at_the_edge_of_c_and_d_is_never_a_question_picture() {
    let head = |chars: &str| {
        format!(r#"<cols><col min="1" max="6" width="{chars}" customWidth="1"/></cols>"#)
    };
    let written = head("63.7109375");
    // The last one: a workbook font with 6 px per character, so 63.7 characters are 382 px and not 446
    for (head, edge) in [
        (written.as_str(), 445.7),
        (written.as_str(), 446.0),
        (written.as_str(), 440.0),
        ("", 64.0),
        ("", 60.0),
        ("", 445.7),
        (written.as_str(), 382.0),
    ] {
        for (n, anchor) in [
            two(
                at("C2").off(edge, 4.0),
                at("D2").off(200.0, 90.0),
                &pic("r1"),
            ),
            two(at("C2").off(edge, 4.0), at("E3").off(1.0, 1.0), &pic("r1")),
            one(at("C2").off(edge, 4.0), 300.0, 100.0, &pic("r1")),
        ]
        .into_iter()
        .enumerate()
        {
            let wb = with_anchor(head, anchor);
            assert_eq!(sides(&wb, 2), "explain/en", "{edge} {n}");
        }
    }
    // Workbooks whose default font has 5 or 6 px per character: D really begins at 60 times that. Dragged a little to the left
    // of it, the picture is still one of the explanation; also when no width is written (48 px instead of 64)
    let narrow = head("60");
    for (head, start) in [
        (narrow.as_str(), 300.0),
        (narrow.as_str(), 360.0),
        ("", 48.0),
    ] {
        for dragged in [0.0, 3.0, 12.0] {
            let from = at("C2").off(start - dragged, 4.0);
            for anchor in [
                two(from, at("D2").off(200.0, 90.0), &pic("r1")),
                one(from, 100.0, 100.0, &pic("r1")),
            ] {
                let wb = with_anchor(head, anchor);
                assert_eq!(sides(&wb, 2), "explain/en", "{start} {dragged}");
            }
        }
    }
    // Clearly inside C it stays a question picture, however far it reaches
    let wb = with_anchor(
        &written,
        two(
            at("C2").off(200.0, 4.0),
            at("D2").off(200.0, 90.0),
            &pic("r1"),
        ),
    );
    assert_eq!(sides(&wb, 2), "stem/ja");
}

#[test]
fn a_corner_just_before_the_next_row_counts_as_there() {
    // The rows are 120 pt high
    for (top, want) in [(111.0, 3), (119.0, 3), (125.0, 3), (110.0, 2), (0.0, 2)] {
        for anchor in [
            two(at("D2").off(5.0, top), at("D3").off(90.0, 90.0), &pic("r1")),
            one(at("D2").off(5.0, top), 90.0, 300.0, &pic("r1")),
        ] {
            let wb = with_anchor(COLS, anchor);
            assert_eq!(sides(&wb, want), "explain/en", "{top}");
        }
    }
    let wb = with_anchor(
        COLS,
        two(
            at("D2").off(5.0, 115.0),
            at("D2").off(90.0, 119.0),
            &pic("r1"),
        ),
    );
    assert_eq!(sides(&wb, 2), "explain/en", "it ends in the same row");
}

#[test]
fn a_row_without_a_written_height() {
    let build = |head: &str, top: f64| {
        let mut s = sheet("Soup", 3).media("r1", "a.png").with(one(
            at("D2").off(5.0, top),
            90.0,
            300.0,
            &pic("r1"),
        ));
        for r in &mut s.rows {
            r.attrs.clear();
        }
        s.head = head.to_string();
        parse(&[s], &[("a.png", png(800, 800, "a"))])
    };
    let tall = r#"<sheetFormatPr defaultRowHeight="100"/>"#;
    for (head, top, want) in [
        ("", 14.0, 3),
        ("", 15.0, 3),
        // A quarter of a low row at most: a script that leaves a small gap means this row
        ("", 8.0, 2),
        // Excel fits such a row to its text when it opens the file, so the picture stands below the text of row 2
        ("", 60.0, 2),
        (tall, 92.0, 3),
        (tall, 80.0, 2),
    ] {
        assert_eq!(sides(&build(head, top), want), "explain/en", "{head} {top}");
    }
}

#[test]
fn a_portrait_picture_over_three_rows_stays_in_the_first() {
    let wb = with_anchor(
        COLS,
        two(
            at("E2").off(10.0, 60.0),
            at("F4").off(100.0, 100.0),
            &pic("r1"),
        ),
    );
    assert_eq!(sides(&wb, 2), "explain/zh");
    assert_eq!(sides(&wb, 3) + &sides(&wb, 4), "");
}

#[test]
fn merged_and_hidden_cells() {
    let build = |edit: &dyn Fn(&mut Sheet), anchor: String| {
        let mut s = sheet("Soup", 3).media("r1", "a.png").with(anchor);
        edit(&mut s);
        parse(&[s], &[("a.png", png(800, 800, "a"))])
    };
    // A corner inside a merged range counts as its first cell
    let wb = build(
        &|s| s.tail = r#"<mergeCells><mergeCell ref="$D$2:E3"/></mergeCells>"#.to_string(),
        small_in("E3", "r1"),
    );
    assert_eq!(sides(&wb, 2), "explain/en");

    let cols = |hidden: u32| {
        format!(
            r#"<cols><col min="1" max="{0}" width="100"/><col min="{hidden}" max="{hidden}" width="100" hidden="1"/><col min="{1}" max="8" width="100"/></cols>"#,
            hidden - 1,
            hidden + 1
        )
    };
    // Offset 0 in a hidden column or row: Excel writes the same for the start of the next one, so nobody can tell
    let wb = build(
        &|s| s.head = cols(4),
        two(at("D2").off(0.0, 5.0), at("E2").off(80.0, 80.0), &pic("r1")),
    );
    assert_eq!(
        (sides(&wb, 2).as_str(), notes(&wb)),
        ("", vec!["D2 hidden".into()])
    );
    let hide_row = |s: &mut Sheet| s.rows[1].attrs = r#"ht="120" hidden="1""#.to_string();
    let wb = build(
        &hide_row,
        two(at("D2").off(5.0, 0.0), at("D3").off(80.0, 80.0), &pic("r1")),
    );
    assert_eq!(notes(&wb), ["D2 hidden"]);
    // An offset above 0 names the hidden row itself
    let wb = build(
        &hide_row,
        two(
            at("D2").off(5.0, 20.0),
            at("D3").off(80.0, 80.0),
            &pic("r1"),
        ),
    );
    assert_eq!(
        (sides(&wb, 2).as_str(), sides(&wb, 3).as_str()),
        ("explain/en", "")
    );
    // A picture dragged to the edge before a hidden column lies over the one after it
    let wb = build(
        &|s| s.head = cols(5),
        two(
            at("D2").off(698.0, 5.0),
            at("F2").off(80.0, 80.0),
            &pic("r1"),
        ),
    );
    assert_eq!(sides(&wb, 2), "explain/ja");
}

// ---------------------------------------------------------------- 1.4: several pictures

#[test]
fn several_pictures_of_a_cell_are_read_line_by_line() {
    let names = ["a", "b", "c", "d"];
    let media: Vec<(String, Vec<u8>)> = names
        .iter()
        .map(|n| (format!("{n}.png"), png(800, 800, n)))
        .collect();
    let parts: Vec<(&str, Vec<u8>)> = media.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
    let mut s = sheet("Soup", 1);
    for n in names {
        s = s.media(n, &format!("{n}.png"));
    }
    let put = |x: f64, y: f64, n: &str| {
        two(
            at("D2").off(x, y),
            at("D2").off(x + 90.0, y + 20.0),
            &pic(n),
        )
    };
    // Two lines: b (left, a little lower) before a; then d before c. In px the tops are 4, 24, 80, 93
    s.anchors = vec![
        put(200.0, 3.0, "a"),
        put(5.0, 18.0, "b"),
        put(200.0, 60.0, "c"),
        put(5.0, 70.0, "d"),
    ];
    let wb = parse(&[s], &parts);
    let order: Vec<String> = figures(&wb, 2)
        .iter()
        .map(|f| {
            let bytes = &f.data.as_ref().expect("data").bytes;
            char::from(*bytes.last().expect("tag")).to_string()
        })
        .collect();
    assert_eq!(order, ["b", "a", "d", "c"]);
    assert!(
        notes(&wb).is_empty(),
        "side by side is normal: {:?}",
        notes(&wb)
    );

    // On each other: used, with a note. The same place keeps the order of the file
    let mut s = sheet("Soup", 1).media("a", "a.png").media("b", "b.png");
    s.anchors = vec![put(5.0, 5.0, "b"), put(5.0, 5.0, "a")];
    let wb = parse(&[s], &parts);
    assert_eq!(figures(&wb, 2).len(), 2);
    assert!(figures(&wb, 2)[0]
        .data
        .as_ref()
        .expect("data")
        .bytes
        .ends_with(b"b"));
    assert_eq!(notes(&wb), ["D2 several"]);
}

#[test]
fn the_same_picture_twice_is_kept_once() {
    let mut s = sheet("Soup", 2)
        .media("r1", "a.png")
        .media("r2", "copy.png");
    s.anchors = vec![
        small_in("D2", "r1"),
        small_in("E2", "r1"),
        small_in("D3", "r2"),
    ];
    let same = png(800, 800, "a");
    let wb = parse(&[s], &[("a.png", same.clone()), ("copy.png", same)]);
    let data = |row: i64, i: usize| figures(&wb, row)[i].data.clone().expect("data");
    assert!(Arc::ptr_eq(&data(2, 0), &data(2, 1)));
    assert!(
        Arc::ptr_eq(&data(2, 0), &data(3, 0)),
        "also under another name"
    );
}

// ---------------------------------------------------------------- 2: what is accepted

#[test]
fn png_jpeg_and_gif_by_their_bytes_everything_else_is_refused() {
    let webp = b"RIFF\x10\0\0\0WEBPVP8 ................".to_vec();
    let emf = [&[1u8, 0, 0, 0][..], &[0; 60]].concat();
    for (name, bytes, want) in [
        // The name says nothing
        ("a.bin", png(800, 600, "a"), Ok(("image/png", 800, 600))),
        ("a.png", jpeg(801, 602), Ok(("image/jpeg", 801, 602))),
        ("a.jpeg", gif(803, 604), Ok(("image/gif", 803, 604))),
        ("a.png", webp, Err("format")),
        ("a.emf", emf, Err("format")),
        (
            "a.svg",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec(),
            Err("format"),
        ),
        ("a.png", png(5001, 100, "a"), Err("pixels")),
        ("a.png", png(100, 15, "a"), Err("pixels")),
        ("a.png", png(4000, 2501, "a"), Err("pixels")),
        ("a.png", png_of(2 << 20, "a"), Ok(("image/png", 1080, 1350))),
        ("a.png", png_of((2 << 20) + 1, "a"), Err("tooLarge")),
        ("a.png", b"\x89PNG\r\n\x1a\nxx".to_vec(), Err("broken")),
    ] {
        let s = sheet("Soup", 1)
            .media("r1", name)
            .with(small_in("F2", "r1"));
        let wb = parse(&[s], &[(name, bytes)]);
        assert_eq!(wb.questions.len(), 1, "the question is always imported");
        match want {
            Ok((mime, w, h)) => {
                let f = &figures(&wb, 2)[0];
                let data = f.data.as_ref().expect("data");
                assert_eq!((data.mime, f.w, f.h), (mime, w, h));
                assert!(notes(&wb).is_empty());
            }
            Err(code) => {
                assert!(figures(&wb, 2).is_empty(), "{code}");
                assert_eq!(notes(&wb), [format!("F2 {code}")]);
                assert_eq!(wb.sheets[0].figures, [0; 6]);
            }
        }
    }
}

#[test]
fn codes_of_the_anchor() {
    let picture = [("a.png", png(1080, 1350, "a"))];
    let shape = "<xdr:sp><xdr:spPr/></xdr:sp><xdr:clientData/>";
    let group = format!("<xdr:grpSp>{}</xdr:grpSp><xdr:clientData/>", pic("r1"));
    let ink = format!("<mc:AlternateContent>{}</mc:AlternateContent>", pic("r1"));
    let chart = "<xdr:graphicFrame/><xdr:clientData/>".to_string();
    let link = pic_blip(r#"<a:blip r:link="r9"/>"#, "", "", "");
    let nothing = pic_blip("<a:blip/>", "", "", "");
    let hidden = pic_with("r1", r#"hidden="1""#, "", "");
    let over = |inner: &str| two(at("E2").off(5.0, 5.0), at("E2").off(90.0, 90.0), inner);
    let absolute = |inner: &str| {
        format!(
            r#"<xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="9" cy="9"/>{inner}</xdr:absoluteAnchor>"#
        )
    };
    for (anchor, used, want) in [
        (over(shape), 0, vec!["E2 drawn"]),
        (over(&group), 0, vec!["E2 drawn"]),
        (over(&ink), 0, vec!["E2 drawn"]),
        (over(&chart), 0, vec!["E2 drawn"]),
        // An anchor without anything visible, and a picture hidden in Excel
        (over("<xdr:clientData/>"), 0, vec![]),
        (over(&hidden), 0, vec![]),
        (over(&link), 0, vec!["E2 linked"]),
        (over(&pic("r9")), 0, vec!["E2 linked"]),
        (over(&pic("r8")), 0, vec!["E2 broken"]),
        (over(&pic("missing")), 0, vec!["E2 broken"]),
        (over(&nothing), 0, vec!["E2 broken"]),
        (absolute(&pic("r1")), 0, vec![" noCell"]),
        (absolute(shape), 0, vec![]),
        // Beside the questions: a picture is listed, a shape is nobody's
        (small_in("G2", "r1"), 0, vec!["G2 outside"]),
        (small_in("AB2", "r1"), 0, vec!["AB2 outside"]),
        (small_in("E1", "r1"), 0, vec!["E1 outside"]),
        (small_in("E9", "r1"), 0, vec!["E9 outside"]),
        (two(at("G2"), at("G2").off(9.0, 9.0), shape), 0, vec![]),
        // Cropped, turned or mirrored: the original is used
        (
            over(&pic_with("r1", "", r#"<a:srcRect l="5000"/>"#, "")),
            1,
            vec!["E2 cropped"],
        ),
        (over(&pic_with("r1", "", "<a:srcRect/>", "")), 1, vec![]),
        (
            over(&pic_with("r1", "", r#"<a:srcRect l="0" b="0"/>"#, "")),
            1,
            vec![],
        ),
        (
            over(&pic_with("r1", "", "", r#"rot="5400000""#)),
            1,
            vec!["E2 cropped"],
        ),
        (
            over(&pic_with("r1", "", "", r#"flipH="1""#)),
            1,
            vec!["E2 cropped"],
        ),
    ] {
        let s = sheet("Soup", 1)
            .media("r1", "a.png")
            .media("r8", "not-there.png")
            .rel("r9", "file:///C:/Users/someone/secret.png", true)
            .with(anchor.clone());
        let wb = parse(&[s], &picture);
        assert_eq!(figures(&wb, 2).len(), used, "{anchor}");
        assert_eq!(notes(&wb), want, "{anchor}");
        let all = serde_json::to_string(&wb.sheets).expect("json");
        assert!(
            !all.contains("secret"),
            "the target of a link is never told"
        );
    }
}

#[test]
fn small_pictures_are_used_with_a_note() {
    for (w, want) in [(479, vec!["D2 small 479"]), (480, vec![])] {
        let s = sheet("Soup", 1)
            .media("r1", "a.png")
            .with(small_in("D2", "r1"));
        let wb = parse(&[s], &[("a.png", png(w, 900, "a"))]);
        assert_eq!(figures(&wb, 2).len(), 1);
        assert_eq!(notes(&wb), want);
    }
}

#[test]
fn at_most_four_pictures_in_a_cell() {
    let mut s = sheet("Soup", 1).media("r1", "a.png").media("bad", "b.png");
    let put = |i: u32, rid: &str| {
        let x = f64::from(i) * 50.0;
        two(
            at("D2").off(x, 5.0),
            at("D2").off(x + 40.0, 40.0),
            &pic(rid),
        )
    };
    // A refused one does not take a place
    s.anchors = vec![put(0, "bad")];
    s.anchors.extend((1..=6).map(|i| put(i, "r1")));
    let wb = parse(
        &[s],
        &[
            ("a.png", png(800, 800, "a")),
            ("b.png", b"no picture".to_vec()),
        ],
    );
    assert_eq!(figures(&wb, 2).len(), 4);
    assert_eq!(wb.sheets[0].figures, [0, 0, 0, 4, 0, 0]);
    assert_eq!(notes(&wb), ["D2 format", "D2 tooMany", "D2 tooMany"]);
}

#[test]
fn all_pictures_together_stay_below_the_upload_limit() {
    // 39 x 2 MiB = 78 MiB fit; the same picture again costs nothing; the next different one does not fit
    let mut s = sheet("Soup", 41);
    let mut parts: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..40 {
        let name = format!("p{i}.png");
        s = s.media(&name, &name);
        s.anchors.push(small_in(&format!("D{}", i + 2), &name));
        parts.push((name, png_of(2 << 20, &format!("p{i}"))));
        if i == 38 {
            parts.push(("again.png".to_string(), parts[0].1.clone()));
            s = s.media("again", "again.png");
            s.anchors.push(small_in("E2", "again"));
        }
    }
    let parts: Vec<(&str, Vec<u8>)> = parts.iter().map(|(n, b)| (n.as_str(), b.clone())).collect();
    let wb = parse(&[s], &parts);
    assert_eq!(wb.sheets[0].figures, [0, 0, 0, 39, 1, 0]);
    assert_eq!(notes(&wb), ["D41 total"]);
}

#[test]
fn at_most_five_thousand_anchors_in_a_workbook() {
    let mut first = sheet("Soup", 1).media("r1", "a.png");
    first.anchors = vec!["<xdr:oneCellAnchor/>".to_string(); 4_999];
    let mut second = sheet("Bread", 1).media("r1", "a.png");
    second.anchors = vec![
        small_in("D2", "r1"),
        small_in("E2", "r1"),
        small_in("F2", "r1"),
    ];
    let wb = parse(&[first, second], &[("a.png", png(800, 800, "a"))]);
    assert_eq!(wb.sheets[1].figures, [0, 0, 0, 1, 0, 0]);
    let codes: Vec<&str> = wb.sheets[1]
        .figure_notes
        .iter()
        .map(|n| n.code.as_str())
        .collect();
    assert_eq!(codes, ["tooMany"]);
}

#[test]
fn the_deadline_is_checked() {
    let s = sheet("Soup", 1)
        .media("r1", "a.png")
        .with(small_in("D2", "r1"));
    let data = xlsx(&[s], &[("a.png", png(800, 800, "a"))]);
    let past = Instant::now() - Duration::from_secs(1);
    assert_eq!(
        parse_workbook_until(&data, Some(past)),
        Err(ImportError::Timeout)
    );
}

// ---------------------------------------------------------------- 1.3, 2.3: other places, order of the notes

#[test]
fn not_imported_notes_come_first_then_by_cell() {
    let mut s = sheet("Soup", 3)
        .media("r1", "a.png")
        .media("small", "s.png")
        .media("bad", "b.png");
    s.anchors = vec![
        small_in("D2", "small"),
        small_in("G2", "r1"),
        small_in("E4", "bad"),
        small_in("D3", "small"),
        small_in("D3", "small"),
        small_in("A3", "bad"),
        small_in("AA3", "r1"),
    ];
    s.rows[3].cells = s.rows[3]
        .cells
        .replace("<c r=\"B4\"", "<c r=\"B4\" x=\"1\"");
    let wb = parse(
        &[s],
        &[
            ("a.png", png(800, 800, "a")),
            ("s.png", png(200, 200, "s")),
            ("b.png", b"no picture".to_vec()),
        ],
    );
    assert_eq!(
        notes(&wb),
        [
            "G2 outside",
            "A3 format",
            "AA3 outside",
            "E4 format",
            "D2 small 200",
            "D3 small 200",
            "D3 small 200",
            "D3 several",
        ]
    );
}

#[test]
fn cover_sheets_hidden_sheets_and_unreadable_rows_are_silent() {
    let logo = |name: &str| {
        let mut s = sheet(name, 0).media("r1", "a.png");
        s.anchors = vec![small_in("B1", "r1"), small_in("K9", "r1")];
        s
    };
    let mut cover = logo("Cover");
    cover.rows[0].cells = fc::cell("A1", "Soup questions");
    let mut hidden = logo("Old");
    hidden.hidden = true;
    hidden.rows.push(question_row(2, "old"));
    // Row 3 has no answer in D: listed with its own reason, its picture is not listed again
    let mut s = sheet("Soup", 1).media("r1", "a.png");
    let mut broken = question_row(3, "no answer");
    let from = broken.cells.find("<c r=\"D3\"").expect("D3");
    let to = broken.cells.find("<c r=\"E3\"").expect("E3");
    broken.cells.replace_range(from..to, "");
    s.rows.push(broken);
    s.anchors = vec![small_in("E3", "r1"), small_in("E2", "r1")];
    let wb = parse(&[cover, hidden, s], &[("a.png", png(800, 800, "a"))]);
    assert_eq!(wb.questions.len(), 1);
    assert_eq!(wb.questions[0].figures.len(), 1);
    assert!(wb.sheets.iter().all(|s| s.figure_notes.is_empty()));
    let soup = wb.sheets.iter().find(|s| s.name == "Soup").expect("Soup");
    assert_eq!(soup.skipped.len(), 1);
}

#[test]
fn a_broken_or_shared_drawing_is_one_note() {
    let picture = ("a.png", png(800, 800, "a"));
    let book = || {
        sheet("Soup", 1)
            .media("r1", "a.png")
            .with(small_in("D2", "r1"))
    };
    for part in [b"<not xml".to_vec(), Vec::new()] {
        let wb = parse(
            &[book()],
            &[picture.clone(), ("xl/drawings/drawing1.xml", part)],
        );
        assert_eq!(
            (figures(&wb, 2).len(), notes(&wb)),
            (0, vec![" broken".into()])
        );
    }
    let mut missing = book();
    missing.drawing = "../drawings/none.xml".to_string();
    assert_eq!(
        notes(&parse(&[missing], std::slice::from_ref(&picture))),
        [" broken"]
    );
    // Two sheets that name the same drawing: the pictures belong to the first
    let mut second = sheet("Bread", 1);
    second.drawing = "../drawings/drawing1.xml".to_string();
    let wb = parse(&[book(), second], &[picture]);
    assert_eq!(wb.sheets[0].figures, [0, 0, 0, 1, 0, 0]);
    assert_eq!(wb.sheets[1].figures, [0; 6]);
    assert_eq!(wb.sheets[1].figure_notes[0].code, "broken");
}

// ---------------------------------------------------------------- 2.1: DOCTYPE

#[test]
fn an_svg_with_a_doctype_is_accepted_but_never_read_as_a_part() {
    let svg = br#"<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>"#.to_vec();
    let book = || {
        sheet("Soup", 1)
            .media("r1", "a.png")
            .media("svg", "a.svg")
            .with(small_in("D2", "r1"))
    };
    let parts = [("a.png", png(800, 800, "a")), ("a.svg", svg.clone())];
    // As Excel writes it: the SVG beside its PNG
    let wb = parse(&[book()], &parts);
    assert_eq!((sides(&wb, 2).as_str(), notes(&wb)), ("explain/en", vec![]));
    // Named as the picture itself
    let wb = parse(&[book().with(small_in("E2", "svg"))], &parts);
    assert_eq!(notes(&wb), ["E2 format"]);
    // Named as the drawing: refused by the XML reader, the import goes on
    let mut s = book();
    s.drawing = "../media/a.svg".to_string();
    assert_eq!(notes(&parse(&[s], &parts)), [" broken"]);
    // Named as the worksheet: the whole file is refused
    let rels = br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="media/a.svg"/></Relationships>"#;
    let mut with_rels = parts.to_vec();
    with_rels.push(("xl/_rels/workbook.xml.rels", rels.to_vec()));
    let data = xlsx(&[book()], &with_rels);
    check_xlsx(&data).expect("the check lets it pass");
    assert_eq!(parse_workbook(&data), Err(ImportError::EntityDeclaration));
    // Everywhere else a DOCTYPE is refused as before
    for name in [
        "xl/drawings/drawing1.xml",
        "xl/media/a.xml",
        "xl/media/a.rels",
        "xl/a.svg",
    ] {
        let mut more = parts.to_vec();
        more.push((name, svg.clone()));
        assert_eq!(
            check_xlsx(&xlsx(&[book()], &more)),
            Err(ImportError::EntityDeclaration),
            "{name}"
        );
    }
}

// ---------------------------------------------------------------- 2.4: pictures in the cell

#[test]
fn a_picture_in_the_cell_counts_as_an_empty_cell() {
    let in_cell = [
        r#"<c r="E2" t="e" vm="1"><v>#VALUE!</v></c>"#,
        r#"<c r="E2" t="str"><f>_xlfn.DISPIMG("ID_1",1)</f><v>=DISPIMG("ID_1",1)</v></c>"#,
        r#"<c r="E2"><f>DISPIMG("ID_1",1)</f></c>"#,
        r#"<c r="E2" t="str"><v>=DISPIMG("ID_1",1)</v></c>"#,
        r#"<c r="E2" t="inlineStr"><is><t>_xlfn.DISPIMG("ID_1",1)</t></is></c>"#,
    ];
    let with_cell = |xml: &str| {
        let mut s = sheet("Soup", 2);
        let cells = &mut s.rows[1].cells;
        let from = cells.find("<c r=\"E2\"").expect("E2");
        let to = cells.find("<c r=\"F2\"").expect("F2");
        cells.replace_range(from..to, xml);
        parse(&[s], &[])
    };
    for xml in in_cell {
        let wb = with_cell(xml);
        assert_eq!(wb.questions.len(), 2);
        let explain = wb.questions[0].explain.as_ref().expect("explain");
        assert!(explain.zh.is_none(), "{xml}: {explain:?}");
        assert_eq!(notes(&wb), ["E2 inCell"], "{xml}");
    }
    // An ordinary error value is text, as before
    let wb = with_cell(r#"<c r="E2" t="e"><v>#VALUE!</v></c>"#);
    assert!(notes(&wb).is_empty());
    // In A the question loses its text: the row is listed, and so is the picture
    let mut s = sheet("Soup", 2);
    let cells = &mut s.rows[1].cells;
    let to = cells.find("<c r=\"B2\"").expect("B2");
    cells.replace_range(0..to, r#"<c r="A2" t="e" vm="1"><v>#VALUE!</v></c>"#);
    let wb = parse(&[s], &[]);
    assert_eq!((wb.questions.len(), wb.sheets[0].skipped.len()), (1, 1));
    assert_eq!(notes(&wb), ["A2 inCell"]);
    // Beside the questions it is nobody's
    let mut s = sheet("Soup", 1);
    s.rows.push(Row {
        number: 9,
        attrs: String::new(),
        cells: r#"<c r="H9" t="e" vm="1"><v>#VALUE!</v></c>"#.to_string(),
    });
    assert!(notes(&parse(&[s], &[])).is_empty());
}

// ---------------------------------------------------------------- nothing changes without pictures

#[test]
fn a_file_without_pictures_has_no_new_keys() {
    let wb = parse(&[sheet("Soup", 3)], &[]);
    let json = serde_json::to_string(&(&wb.sheets, &wb.questions)).expect("json");
    assert!(!json.contains("igure"), "{json}");
    let q = &wb.questions[0];
    let back: xexam_backend::models::Question =
        serde_json::from_str(&serde_json::to_string(q).expect("json")).expect("question");
    assert_eq!(*q, back);
}
