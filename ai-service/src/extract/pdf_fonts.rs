//! Fonts `pdf-extract` cannot read, rewritten into a form it can. It panics on every composite font whose `/Encoding` is one
//! of the predefined CMaps of the PDF format except Identity (common in Chinese and Japanese files without embedded fonts)
//! and on a simple font with an unusual encoding name.
use super::{ExtractError, Limits};
use pdf_extract::content::Content;
use pdf_extract::{Dictionary, Document, Object, ObjectId, Stream};
use std::collections::BTreeSet;

/// How the bytes of a string become characters in a predefined CMap.
#[derive(Clone, Copy)]
enum Codes {
    /// two bytes, UTF-16
    Utf16,
    /// one or two bytes of a legacy encoding
    Legacy(&'static encoding_rs::Encoding),
}

fn codes_of(encoding: &[u8]) -> Option<Codes> {
    let name = std::str::from_utf8(encoding).ok()?;
    let base = name
        .strip_suffix("-H")
        .or_else(|| name.strip_suffix("-V"))?;
    match base {
        "GBK-EUC" | "GBKp-EUC" | "GB-EUC" | "GBpc-EUC" => Some(Codes::Legacy(encoding_rs::GBK)),
        "90ms-RKSJ" | "90msp-RKSJ" | "90pv-RKSJ" => Some(Codes::Legacy(encoding_rs::SHIFT_JIS)),
        _ if base.ends_with("-UCS2") || base.ends_with("-UTF16") => Some(Codes::Utf16),
        _ => None,
    }
}

/// Does this byte start a two-byte character?
fn is_lead(enc: &'static encoding_rs::Encoding, b: u8) -> bool {
    if enc == encoding_rs::SHIFT_JIS {
        matches!(b, 0x81..=0x9F | 0xE0..=0xFC)
    } else {
        b >= 0x81
    }
}

fn deref<'a>(doc: &'a Document, o: &'a Object) -> &'a Object {
    match o {
        Object::Reference(id) => doc.get_object(*id).unwrap_or(o),
        _ => o,
    }
}

fn name_of<'a>(doc: &'a Document, dict: &'a Dictionary, key: &[u8]) -> Option<&'a [u8]> {
    dict.get(key)
        .ok()
        .and_then(|o| deref(doc, o).as_name().ok())
}

/// Every string the pages show, also through form objects.
fn shown_strings(doc: &Document, limits: &Limits) -> Result<Vec<Vec<u8>>, ExtractError> {
    let mut out = Vec::new();
    let mut read = |bytes: &[u8]| {
        let Ok(content) = Content::decode(bytes) else {
            return;
        };
        for o in content.operations.into_iter().flat_map(|op| op.operands) {
            match o {
                Object::String(s, _) => out.push(s),
                Object::Array(a) => out.extend(a.into_iter().filter_map(|o| match o {
                    Object::String(s, _) => Some(s),
                    _ => None,
                })),
                _ => {}
            }
        }
    };
    for page in doc.get_pages().into_values() {
        limits.check_deadline()?;
        if let Ok(c) = doc.get_page_content(page) {
            read(&c);
        }
    }
    for o in doc.objects.values() {
        if let Object::Stream(s) = o {
            if name_of(doc, &s.dict, b"Subtype") == Some(b"Form") {
                limits.check_deadline()?;
                read(&s.get_plain_content().unwrap_or_default());
            }
        }
    }
    Ok(out)
}

/// The character codes of `strings` with their UTF-16 text (only the ones used: the library reads the map again for
/// every page).
fn unicode_of(codes: Codes, strings: &[Vec<u8>]) -> Vec<(u32, Vec<u16>)> {
    let mut used: BTreeSet<u32> = BTreeSet::new();
    let pair = |a: u8, b: u8| u32::from(a) << 8 | u32::from(b);
    for s in strings {
        match codes {
            Codes::Utf16 => used.extend(s.as_chunks::<2>().0.iter().map(|p| pair(p[0], p[1]))),
            Codes::Legacy(enc) => {
                let mut it = s.iter();
                while let Some(&a) = it.next() {
                    if !is_lead(enc, a) {
                        used.insert(u32::from(a));
                    } else if let Some(&b) = it.next() {
                        used.insert(pair(a, b));
                    }
                }
            }
        }
    }
    used.into_iter()
        .filter_map(|c| match codes {
            Codes::Utf16 => {
                // half of a surrogate pair has no text of its own
                let unit = u16::try_from(c)
                    .ok()
                    .filter(|u| !(0xD800..=0xDFFF).contains(u));
                unit.map(|u| (c, vec![u]))
            }
            Codes::Legacy(enc) => {
                let bytes = [(c >> 8) as u8, c as u8];
                let bytes = if c > 0xFF { &bytes[..] } else { &bytes[1..] };
                enc.decode_without_bom_handling_and_without_replacement(bytes)
                    .map(|s| (c, s.encode_utf16().collect()))
            }
        })
        .collect()
}

fn to_unicode(map: &[(u32, Vec<u16>)]) -> Stream {
    let mut s = format!("{} beginbfchar\n", map.len());
    for (code, units) in map {
        let hex: String = units.iter().map(|u| format!("{u:04X}")).collect();
        s.push_str(&format!("<{code:04X}> <{hex}>\n"));
    }
    s.push_str("endbfchar\n");
    Stream::new(Dictionary::new(), s.into_bytes())
}

/// The CMap of a legacy encoding in the form `adobe-cmap-parser` 0.4.1 reads right: it takes half the length of a code
/// space string as the length of a code (so the strings are twice as long as the format says), and it loses its place
/// after the first range of a list (so there is one range, which maps every code to itself).
fn code_space(enc: &'static encoding_rs::Encoding) -> Stream {
    let ranges: &[&str] = if enc == encoding_rs::SHIFT_JIS {
        &[
            "<0000> <0080>",
            "<00A0> <00DF>",
            "<00008140> <00009FFC>",
            "<0000E040> <0000FCFC>",
        ]
    } else {
        &["<0000> <0080>", "<00008140> <0000FEFE>"]
    };
    let s = format!(
        "{} begincodespacerange\n{}\nendcodespacerange\n1 begincidrange\n<0000> <FFFF> 0\nendcidrange\n",
        ranges.len(),
        ranges.join("\n")
    );
    Stream::new(Dictionary::new(), s.into_bytes())
}

/// Rewrites the fonts the library would give up on.
pub(super) fn prepare(doc: &mut Document, limits: &Limits) -> Result<(), ExtractError> {
    let mut composite: Vec<(ObjectId, Codes)> = Vec::new();
    let mut simple: Vec<(ObjectId, Object)> = Vec::new();
    let known = |name: &[u8]| {
        matches!(
            name,
            b"WinAnsiEncoding" | b"MacRomanEncoding" | b"MacExpertEncoding"
        )
    };
    // letters, digits and most signs are the same in every Latin encoding
    let latin = || Object::Name(b"WinAnsiEncoding".to_vec());
    for (id, o) in &doc.objects {
        let Ok(font) = o.as_dict() else {
            continue;
        };
        let Ok(encoding) = font.get(b"Encoding").map(|o| deref(doc, o)) else {
            continue;
        };
        match (name_of(doc, font, b"Subtype"), encoding) {
            (Some(b"Type0"), Object::Name(n)) => {
                composite.extend(codes_of(n).map(|c| (*id, c)));
            }
            (Some(b"Type1" | b"MMType1" | b"TrueType" | b"Type3"), Object::Name(n))
                if !known(n) =>
            {
                simple.push((*id, latin()));
            }
            (Some(b"Type1" | b"MMType1" | b"TrueType" | b"Type3"), Object::Dictionary(d))
                if name_of(doc, d, b"BaseEncoding").is_some_and(|n| !known(n)) =>
            {
                let mut d = d.clone();
                d.set("BaseEncoding", latin());
                simple.push((*id, Object::Dictionary(d)));
            }
            _ => {}
        }
    }
    for (id, encoding) in simple {
        if let Ok(font) = doc.get_object_mut(id).and_then(Object::as_dict_mut) {
            font.set("Encoding", encoding);
        }
    }
    if composite.is_empty() {
        return Ok(());
    }
    let strings = shown_strings(doc, limits)?;
    for (id, codes) in composite {
        let Ok(font) = doc.get_object(id).and_then(Object::as_dict).cloned() else {
            continue;
        };
        let mapped = font
            .get(b"ToUnicode")
            .is_ok_and(|o| deref(doc, o).as_stream().is_ok());
        let map = (!mapped).then(|| unicode_of(codes, &strings));
        let map = map.map(|m| doc.add_object(to_unicode(&m)));
        let encoding = match codes {
            Codes::Utf16 => Object::Name(b"Identity-H".to_vec()),
            Codes::Legacy(enc) => Object::Reference(doc.add_object(code_space(enc))),
        };
        // the widths are listed by glyph number, which is not the code any more
        let descendant = font
            .get(b"DescendantFonts")
            .ok()
            .and_then(|o| deref(doc, o).as_array().ok())
            .and_then(|a| a.first())
            .and_then(|o| deref(doc, o).as_dict().ok())
            .cloned();
        let Ok(font) = doc.get_object_mut(id).and_then(Object::as_dict_mut) else {
            continue;
        };
        font.set("Encoding", encoding);
        if let Some(m) = map {
            font.set("ToUnicode", Object::Reference(m));
        }
        if let Some(mut d) = descendant {
            d.remove(b"W");
            font.set(
                "DescendantFonts",
                Object::Array(vec![Object::Dictionary(d)]),
            );
        }
    }
    Ok(())
}
