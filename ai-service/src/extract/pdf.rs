//! PDF (IX-3): the text layer only, page by page (`pdf-extract` over `lopdf`). A scan without a text layer is `NoText`;
//! an encrypted file opens only when the empty password does (`Protected` otherwise). The library gives up on some fonts
//! with a panic: the page is left empty and counted (`Doc::unreadable`), the others are read; a file without a readable
//! page is `Corrupt` (the child process also catches panics, this is the second line).
use super::clean::drop_cjk_spaces;
use super::{Collector, Doc, ExtractError, FileKind, Limits};
use std::panic::{catch_unwind, AssertUnwindSafe};

pub fn extract(bytes: &[u8], limits: &Limits) -> Result<Doc, ExtractError> {
    match catch_unwind(AssertUnwindSafe(|| extract_inner(bytes, limits))) {
        Ok(r) => r,
        Err(_) => Err(ExtractError::Corrupt),
    }
}

fn extract_inner(bytes: &[u8], limits: &Limits) -> Result<Doc, ExtractError> {
    let mut doc = pdf_extract::Document::load_mem(bytes).map_err(|_| ExtractError::Corrupt)?;
    if doc.is_encrypted() {
        doc.decrypt("").map_err(|_| ExtractError::Protected)?;
    }
    let pages = doc.get_pages();
    if pages.len() > limits.pdf_pages {
        return Err(ExtractError::TooComplex);
    }
    let mut col = Collector::new(limits.max_chars);
    super::pdf_fonts::prepare(&mut doc, limits)?;
    let mut meaningful_total = 0usize;
    let mut unreadable = 0usize;
    for (n, (&page_no, _)) in pages.iter().enumerate() {
        limits.check_deadline()?;
        let mut text = String::new();
        // every page is read on its own, so one the library cannot read costs only itself
        let page_ok = catch_unwind(AssertUnwindSafe(|| {
            let mut out = pdf_extract::PlainTextOutput::new(&mut text);
            pdf_extract::output_doc_page(&doc, &mut out, page_no).is_ok()
        }))
        .unwrap_or(false);
        col.begin(&format!("p. {}", n + 1));
        if page_ok {
            let text = drop_cjk_spaces(&text);
            meaningful_total += text.chars().filter(|c| c.is_alphanumeric()).count();
            for line in text.split('\n') {
                col.add(line)?;
            }
        } else {
            unreadable += 1;
        }
    }
    // a scan with only page numbers: fewer than 8 meaningful characters per page
    if meaningful_total < 8 * (pages.len() - unreadable).max(1) {
        return Err(if unreadable > 0 {
            ExtractError::Corrupt
        } else {
            ExtractError::NoText
        });
    }
    let mut doc = col.finish(FileKind::Pdf, pages.len(), None);
    doc.unreadable = unreadable;
    Ok(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extract::testgen;

    const EN_1: &str = "Which tool keeps a stock pot at a steady simmer";
    const EN_2: &str = "A second page about knife storage and safety";
    const ZH: &str = "请问哪种工具可以让汤锅保持稳定的小火炖煮";
    const JA: &str = "ストックポットを一定の弱火で保つ道具はどれですか";

    fn text_of(doc: &Doc) -> String {
        doc.sections
            .iter()
            .flat_map(|s| s.blocks.iter())
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn two_latin_pages_become_two_sections() {
        let pdf = testgen::pdf_latin(&[EN_1, EN_2]);
        let doc = extract(&pdf, &Limits::default()).unwrap();
        assert_eq!(doc.pages, 2);
        assert_eq!(doc.sections.len(), 2);
        assert_eq!(doc.sections[0].label, "p. 1");
        assert!(text_of(&doc).contains(EN_1), "{}", text_of(&doc));
        assert!(doc.sections[1].blocks.join(" ").contains("knife storage"));
    }

    #[test]
    fn chinese_and_japanese_text_comes_back_without_spaces_between_characters() {
        for s in [ZH, JA] {
            let pdf = testgen::pdf_cjk(s);
            let doc = extract(&pdf, &Limits::default()).unwrap();
            let t = text_of(&doc).replace('\n', "");
            assert!(t.contains(s), "{t:?} should contain {s:?}");
        }
    }

    #[test]
    fn pages_without_text_are_no_text() {
        assert_eq!(
            extract(&testgen::pdf_empty(3), &Limits::default()),
            Err(ExtractError::NoText)
        );
        // page numbers only
        let nums: Vec<String> = (1..=3).map(|n| n.to_string()).collect();
        let refs: Vec<&str> = nums.iter().map(String::as_str).collect();
        assert_eq!(
            extract(&testgen::pdf_latin(&refs), &Limits::default()),
            Err(ExtractError::NoText)
        );
    }

    #[test]
    fn an_encrypted_file_that_needs_a_password_is_protected() {
        assert_eq!(
            extract(&testgen::pdf_encrypted_junk(), &Limits::default()),
            Err(ExtractError::Protected)
        );
    }

    #[test]
    fn too_many_pages_garbage_and_truncation() {
        assert_eq!(
            extract(&testgen::pdf_pages(21), &Limits::small()),
            Err(ExtractError::TooComplex)
        );
        assert_eq!(
            extract(
                b"%PDF-1.4\nthis is not a pdf body at all",
                &Limits::default()
            ),
            Err(ExtractError::Corrupt)
        );
        let full = testgen::pdf_latin(&[EN_1]);
        let cut = &full[..full.len() / 2];
        assert!(matches!(
            extract(cut, &Limits::default()),
            Err(ExtractError::Corrupt) | Err(ExtractError::NoText)
        ));
    }

    #[test]
    fn a_page_the_library_cannot_read_costs_only_itself() {
        // a composite font without its descriptor, a Type3 font without a width
        for font in [
            "<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /DescendantFonts [<< /Subtype /CIDFontType2 >>] >>",
            "<< /Type /Font /Subtype /Type3 /FontBBox [0 0 1 1] /FontMatrix [1 0 0 1 0 0] /FirstChar 0 /LastChar 0 /Widths [1] /CharProcs << >> /Encoding << /Differences [] >> >>",
        ] {
            let pdf = testgen::pdf_with_second_page(EN_1, font, "<4142>");
            let doc = extract(&pdf, &Limits::default()).unwrap();
            assert_eq!((doc.pages, doc.unreadable), (2, 1), "{font}");
            assert!(text_of(&doc).contains(EN_1));
        }
        assert_eq!(
            extract(&testgen::pdf_latin(&[EN_1]), &Limits::default())
                .unwrap()
                .unreadable,
            0
        );
    }

    fn hex(bytes: &[u8]) -> String {
        format!(
            "<{}>",
            bytes.iter().map(|b| format!("{b:02X}")).collect::<String>()
        )
    }

    #[test]
    fn the_usual_chinese_and_japanese_encodings_are_read() {
        let zh = format!("{ZH} abc 12%");
        let ja = format!("{JA} abc 12%");
        let utf16 = |s: &str| hex(&testgen::utf16be_bom(s)[2..]);
        for (encoding, text, shown) in [
            ("UniGB-UCS2-H", &zh, utf16(&zh)),
            ("UniGB-UTF16-V", &zh, utf16(&zh)),
            ("UniJIS-UTF16-H", &ja, utf16(&ja)),
            ("GBK-EUC-H", &zh, hex(&testgen::gb18030(&zh))),
            ("GB-EUC-V", &zh, hex(&testgen::gb18030(&zh))),
            ("90ms-RKSJ-H", &ja, hex(&testgen::shift_jis(&ja))),
            // half-width katakana is one byte long
            (
                "90ms-RKSJ-V",
                &"ﾅｲﾌ と 鍋".to_string(),
                hex(&testgen::shift_jis("ﾅｲﾌ と 鍋")),
            ),
        ] {
            let font = testgen::pdf_cjk_font(encoding);
            let pdf = testgen::pdf_with_second_page(EN_1, &font, &shown);
            let doc = extract(&pdf, &Limits::default()).unwrap();
            assert_eq!(doc.unreadable, 0, "{encoding}");
            assert_eq!(
                doc.sections[1].blocks.concat().replace(' ', ""),
                text.replace(' ', ""),
                "{encoding}"
            );
        }
    }

    #[test]
    fn a_simple_font_with_another_named_encoding_is_read() {
        for encoding in [
            "/StandardEncoding",
            "/PDFDocEncoding",
            "<< /Type /Encoding /BaseEncoding /StandardEncoding /Differences [1 /a] >>",
        ] {
            let font = format!(
                "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding {encoding} >>"
            );
            let pdf = testgen::pdf_with_second_page(EN_1, &font, &hex(EN_2.as_bytes()));
            let doc = extract(&pdf, &Limits::default()).unwrap();
            assert_eq!(doc.unreadable, 0);
            assert!(text_of(&doc).contains(EN_2), "{encoding}");
        }
    }

    #[test]
    fn a_library_panic_is_corrupt() {
        assert_eq!(
            extract(&testgen::pdf_bad_tounicode(), &Limits::default()),
            Err(ExtractError::Corrupt)
        );
    }
}
