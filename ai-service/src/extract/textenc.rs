//! Decoding of text files (IX-4). A byte order mark decides; else valid UTF-8 (a few damaged characters are dropped); else
//! windows-1252 when the high bytes look like single accented letters or curly quotes; else the East Asian guesses in the
//! order of the UI language hint, first strict, then with a few damaged characters; else windows-1252 when the high bytes
//! are few and none it leaves undefined is present; else `BadEncoding`.
use super::{ExtractError, LangHint};

/// The decoded text and the name of the encoding that read it.
pub fn decode(bytes: &[u8], hint: LangHint) -> Result<(String, &'static str), ExtractError> {
    let (text, name) = decode_inner(bytes, hint)?;
    if text.contains('\0') {
        return Err(ExtractError::Unsupported);
    }
    Ok((text, name))
}

fn decode_inner(bytes: &[u8], hint: LangHint) -> Result<(String, &'static str), ExtractError> {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return nearly_utf8(rest)
            .map(|s| (s, "utf-8"))
            .ok_or(ExtractError::BadEncoding);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, false);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, true);
    }
    if let Some(s) = nearly_utf8(bytes) {
        return Ok((s, "utf-8"));
    }
    let high = HighBytes::of(bytes);
    if high.looks_western() {
        return Ok((western(bytes), "windows-1252"));
    }
    let order: [(&'static encoding_rs::Encoding, &'static str); 2] = match hint {
        LangHint::Ja => [
            (encoding_rs::SHIFT_JIS, "shift_jis"),
            (encoding_rs::GB18030, "gb18030"),
        ],
        _ => [
            (encoding_rs::GB18030, "gb18030"),
            (encoding_rs::SHIFT_JIS, "shift_jis"),
        ],
    };
    for (enc, name) in order {
        if let Some(s) = enc.decode_without_bom_handling_and_without_replacement(bytes) {
            return Ok((s.into_owned(), name));
        }
    }
    // the same two with a few damaged characters: the one that loses fewer (the hint's first on a tie)
    let best = order
        .into_iter()
        .filter_map(|(enc, name)| {
            let (s, _) = enc.decode_without_bom_handling(bytes);
            let lost = damaged(&s)?;
            Some((lost, s.into_owned(), name))
        })
        .min_by_key(|(lost, _, _)| *lost);
    if let Some((_, s, name)) = best {
        return Ok((s, name));
    }
    if !high.undefined && high.count * 10 < bytes.len() * 3 {
        return Ok((western(bytes), "windows-1252"));
    }
    Err(ExtractError::BadEncoding)
}

fn western(bytes: &[u8]) -> String {
    encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned()
}

/// Damaged characters a decoder may leave in a text: 1 per 1 000 characters, at least one.
fn damage_allowed(chars: usize) -> usize {
    (chars / 1000).max(1)
}

/// The damaged characters of a decoded text; `None` when they are too many, or the text has too few characters outside
/// ASCII to tell that the encoding is the right one.
fn damaged(s: &str) -> Option<usize> {
    let lost = s.chars().filter(|c| *c == '\u{FFFD}').count();
    let good = s
        .chars()
        .filter(|c| !c.is_ascii() && *c != '\u{FFFD}')
        .count();
    (good >= 4 * lost && lost <= damage_allowed(s.chars().count())).then_some(lost)
}

/// UTF-8, also with a few damaged characters or cut inside its last one (which is dropped).
fn nearly_utf8(bytes: &[u8]) -> Option<String> {
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Some(s.to_string());
    }
    let s = String::from_utf8_lossy(bytes);
    // only the last character is cut: one other character outside ASCII is proof enough
    let cut = std::str::from_utf8(bytes).err().and_then(|e| {
        let head = std::str::from_utf8(&bytes[..e.valid_up_to()]).ok()?;
        (e.error_len().is_none() && !head.is_ascii()).then(|| head.to_string())
    });
    cut.or_else(|| damaged(&s).map(|_| s.into_owned()))
}

/// What the bytes from 0x80 up look like.
struct HighBytes {
    count: usize,
    /// runs of neighbouring high bytes, and how many of them are one byte long
    runs: usize,
    single: usize,
    /// a byte windows-1252 leaves undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D)
    undefined: bool,
    /// 0x83, the first byte of most katakana in Shift_JIS (its second byte is often in the ASCII range)
    katakana: bool,
    of: usize,
}

impl HighBytes {
    fn of(bytes: &[u8]) -> HighBytes {
        let mut h = HighBytes {
            count: 0,
            runs: 0,
            single: 0,
            undefined: false,
            katakana: false,
            of: bytes.len(),
        };
        for run in bytes.split(|b| b.is_ascii()).filter(|r| !r.is_empty()) {
            h.count += run.len();
            h.runs += 1;
            h.single += usize::from(run.len() == 1);
            h.undefined |= run
                .iter()
                .any(|b| matches!(b, 0x81 | 0x8D | 0x8F | 0x90 | 0x9D));
            h.katakana |= run.contains(&0x83);
        }
        h
    }

    /// Accented letters and curly quotes stand alone between ASCII letters; East Asian text has pairs of high bytes.
    fn looks_western(&self) -> bool {
        self.count > 0
            && !self.undefined
            && !self.katakana
            && self.single * 10 >= self.runs * 9
            && self.count * 4 < self.of
    }
}

fn utf16(rest: &[u8], big: bool) -> Result<(String, &'static str), ExtractError> {
    let (pairs, tail) = rest.as_chunks::<2>();
    if !tail.is_empty() {
        return Err(ExtractError::BadEncoding);
    }
    let units: Vec<u16> = pairs
        .iter()
        .map(|p| {
            if big {
                u16::from_be_bytes(*p)
            } else {
                u16::from_le_bytes(*p)
            }
        })
        .collect();
    match String::from_utf16(&units) {
        Ok(s) => Ok((s, if big { "utf-16be" } else { "utf-16le" })),
        Err(_) => Err(ExtractError::BadEncoding),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extract::testgen;

    const SAMPLE_ZH: &str = "请问哪种工具可以让汤锅保持稳定的小火炖煮？";
    const SAMPLE_JA: &str = "ストックポットを一定の弱火で保つ道具はどれですか。";

    #[test]
    fn utf8_with_and_without_a_bom() {
        assert_eq!(
            decode("plain é".as_bytes(), LangHint::En).unwrap().1,
            "utf-8"
        );
        let (t, n) = decode(&testgen::utf8_bom("bom text"), LangHint::En).unwrap();
        assert_eq!((t.as_str(), n), ("bom text", "utf-8"));
    }

    #[test]
    fn utf16_with_a_bom() {
        let (t, n) = decode(&testgen::utf16le_bom("hello 世界"), LangHint::En).unwrap();
        assert_eq!((t.as_str(), n), ("hello 世界", "utf-16le"));
        let (t, n) = decode(&testgen::utf16be_bom("hello"), LangHint::En).unwrap();
        assert_eq!((t.as_str(), n), ("hello", "utf-16be"));
        assert_eq!(
            decode(&[0xFF, 0xFE, 0x41], LangHint::En),
            Err(ExtractError::BadEncoding)
        );
    }

    #[test]
    fn legacy_chinese_and_japanese_follow_the_hint() {
        let gb = testgen::gb18030(SAMPLE_ZH);
        let (t, n) = decode(&gb, LangHint::Zh).unwrap();
        assert_eq!((t.as_str(), n), (SAMPLE_ZH, "gb18030"));
        let sj = testgen::shift_jis(SAMPLE_JA);
        let (t, n) = decode(&sj, LangHint::Ja).unwrap();
        assert_eq!((t.as_str(), n), (SAMPLE_JA, "shift_jis"));
    }

    #[test]
    fn the_hint_orders_the_guesses() {
        // bytes valid in both: the hint decides which one reads them
        let bytes = [0xB0, 0xA1, 0xB0, 0xA2];
        assert_eq!(decode(&bytes, LangHint::Zh).unwrap().1, "gb18030");
        assert_eq!(decode(&bytes, LangHint::En).unwrap().1, "gb18030");
        assert_eq!(decode(&bytes, LangHint::Ja).unwrap().1, "shift_jis");
    }

    #[test]
    fn windows_1252_and_bad_encodings() {
        let (t, n) = decode(&[b'c', b'a', b'f', 0xE9], LangHint::En).unwrap();
        assert_eq!((t.as_str(), n), ("café", "windows-1252"));
        // 0x81 is undefined in windows-1252; a lone one is not valid in the other two either
        assert_eq!(
            decode(&[b'a', 0x81], LangHint::En),
            Err(ExtractError::BadEncoding)
        );
    }

    #[test]
    fn western_text_with_curly_quotes_is_not_read_as_chinese() {
        let (en, _, _) = encoding_rs::WINDOWS_1252
            .encode("Which tool doesn’t need heat?\nA. The chef’s knife\nB. The oven");
        let (fr, _, _) = encoding_rs::WINDOWS_1252
            .encode("Quel récipient protège le mieux la crème brûlée pendant la cuisson ?");
        for hint in [LangHint::En, LangHint::Zh, LangHint::Ja] {
            let (t, n) = decode(&en, hint).unwrap();
            assert_eq!(n, "windows-1252");
            assert!(t.contains("doesn’t") && t.contains("chef’s"), "{t}");
            let (t, n) = decode(&fr, hint).unwrap();
            assert_eq!(n, "windows-1252");
            assert!(t.contains("crème brûlée"), "{t}");
        }
    }

    #[test]
    fn one_damaged_character_does_not_garble_the_whole_text() {
        let text = format!("1. {SAMPLE_ZH}\nA. 恒温器\nB. 柠檬刨");
        // GBK: the last byte is missing, or one stray byte stands in the middle
        let gb = testgen::gb18030(&text);
        let mut stray = gb.clone();
        stray.insert(3, 0xFF);
        for (bytes, keeps) in [(&gb[..gb.len() - 1], "恒温器"), (&stray[..], "柠檬刨")] {
            for hint in [LangHint::Zh, LangHint::En] {
                let (t, n) = decode(bytes, hint).unwrap();
                assert_eq!(n, "gb18030");
                assert!(t.contains(keeps), "{t}");
            }
        }
        // UTF-8 cut inside its last character, with and without a byte order mark
        let u = text.as_bytes();
        let (t, n) = decode(&u[..u.len() - 1], LangHint::Zh).unwrap();
        assert_eq!(n, "utf-8");
        assert!(t.ends_with("柠檬"), "{t}");
        let bom = testgen::utf8_bom(&text);
        let (t, n) = decode(&bom[..bom.len() - 1], LangHint::Zh).unwrap();
        assert_eq!(n, "utf-8");
        assert!(t.contains("恒温器"));
        // many damaged characters are not one
        let mut bad = testgen::utf8_bom(&text);
        bad.extend_from_slice(&[0xFF; 20]);
        assert_eq!(decode(&bad, LangHint::Zh), Err(ExtractError::BadEncoding));
    }

    #[test]
    fn katakana_in_shift_jis_is_not_western_text() {
        // most second bytes of katakana are in the ASCII range, so its high bytes stand alone too
        let sj = testgen::shift_jis("ナイフ\nフライパン\nスプーン\nオーブン");
        let (t, n) = decode(&sj, LangHint::Ja).unwrap();
        assert_eq!(n, "shift_jis");
        assert!(t.contains("フライパン"));
        let (_, n) = decode(&sj, LangHint::En).unwrap();
        assert_ne!(n, "windows-1252");
    }

    #[test]
    fn a_nul_byte_is_unsupported() {
        assert_eq!(
            decode(b"ab\0cd", LangHint::En),
            Err(ExtractError::Unsupported)
        );
    }
}
