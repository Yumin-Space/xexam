//! Raised and lowered text (exponents, indexes) of the Office formats, written with `^` and `_`: `2` + raised `10` must not
//! become `210`.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Vert {
    Sup,
    Sub,
}

impl Vert {
    /// The value of a `vertAlign` element.
    pub fn parse(v: Option<&str>) -> Option<Vert> {
        match v {
            Some("superscript") => Some(Vert::Sup),
            Some("subscript") => Some(Vert::Sub),
            _ => None,
        }
    }

    pub fn mark(self) -> char {
        match self {
            Vert::Sup => '^',
            Vert::Sub => '_',
        }
    }
}

/// `s` in parentheses when it is longer than one character.
pub(crate) fn group(s: &str) -> String {
    if s.chars().count() > 1 {
        format!("({s})")
    } else {
        s.to_string()
    }
}

/// The raised or lowered text being read: neighbouring runs of the same position are one exponent (`1` + `0` is `10`).
#[derive(Debug, Default)]
pub(crate) struct Script {
    open: Option<(Vert, String)>,
}

impl Script {
    /// Appends the text `s` of one run to `base`.
    pub fn push(&mut self, base: &mut String, vert: Option<Vert>, s: &str) {
        if s.is_empty() {
            return;
        }
        let Some(v) = vert else {
            self.close(base, s.chars().next());
            base.push_str(s);
            return;
        };
        if self.open.as_ref().is_some_and(|(o, _)| *o != v) {
            self.close(base, None);
        }
        self.open.get_or_insert((v, String::new())).1.push_str(s);
    }

    /// Writes the open exponent; `next` is the character that follows it. Digits need no parentheses unless a letter or
    /// digit follows; an ordinal ending (`1st`) and text with nothing in front of it get no mark.
    pub fn close(&mut self, base: &mut String, next: Option<char>) {
        let Some((v, s)) = self.open.take() else {
            return;
        };
        let t = s.trim();
        let ordinal = matches!(
            t.to_ascii_lowercase().as_str(),
            "st" | "nd" | "rd" | "th" | "er" | "e"
        ) && base.chars().last().is_some_and(|c| c.is_ascii_digit());
        // `25` + raised `o`
        if v == Vert::Sup && t == "o" && base.ends_with(|c: char| c.is_ascii_digit()) {
            base.push('°');
            return;
        }
        // a footnote sign or a trade mark is no exponent
        let sign = !t.chars().any(char::is_alphanumeric) || t.eq_ignore_ascii_case("tm");
        if ordinal || sign || base.trim().is_empty() {
            base.push_str(&s);
            return;
        }
        let plain =
            t.chars().all(|c| c.is_ascii_digit()) && !next.is_some_and(char::is_alphanumeric);
        base.push(v.mark());
        base.push_str(&if plain { t.to_string() } else { group(t) });
        if s.ends_with(char::is_whitespace) {
            base.push(' ');
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(runs: &[(Option<Vert>, &str)]) -> String {
        let (mut base, mut s) = (String::new(), Script::default());
        for (v, t) in runs {
            s.push(&mut base, *v, t);
        }
        s.close(&mut base, None);
        base
    }

    #[test]
    fn exponents_and_indexes_are_marked() {
        let (sup, sub) = (Some(Vert::Sup), Some(Vert::Sub));
        assert_eq!(
            text(&[(None, "2"), (sup, "10"), (None, " boxes")]),
            "2^10 boxes"
        );
        assert_eq!(text(&[(None, "2"), (sup, "1"), (sup, "0")]), "2^10");
        assert_eq!(text(&[(None, "H"), (sub, "2"), (None, "O")]), "H_2O");
        assert_eq!(text(&[(None, "x"), (sup, "n+1"), (None, "y")]), "x^(n+1)y");
        assert_eq!(text(&[(None, "a"), (sup, "12"), (None, "b")]), "a^(12)b");
        assert_eq!(text(&[(None, "x"), (sub, "1"), (sup, "2")]), "x_1^2");
    }

    #[test]
    fn ordinals_signs_and_text_without_a_base_stay_plain() {
        let sup = Some(Vert::Sup);
        assert_eq!(
            text(&[(None, "the 1"), (sup, "st"), (None, " pot")]),
            "the 1st pot"
        );
        assert_eq!(text(&[(None, "25"), (sup, "o"), (None, "C")]), "25°C");
        assert_eq!(text(&[(None, "Pot"), (sup, "®")]), "Pot®");
        assert_eq!(text(&[(None, "Pot"), (sup, "TM")]), "PotTM");
        assert_eq!(text(&[(sup, "note")]), "note");
        assert_eq!(text(&[(None, "x"), (sup, "")]), "x");
    }
}
