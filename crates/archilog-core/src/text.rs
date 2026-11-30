//! Text helpers: accent and case folding, slugs, sort names.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Fold for matching: strip accents (NFD, drop combining marks), lowercase, collapse whitespace.
/// `Álvaro` → `alvaro`, `Zürich` → `zurich`, `Jørn` → `jorn`, `Bagsværd` → `bagsvaerd`.
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_space = true;
    for c in s.nfd().filter(|c| !is_combining_mark(*c)) {
        let mapped: &str = match c {
            'ø' | 'Ø' => "o",
            'æ' | 'Æ' => "ae",
            'œ' | 'Œ' => "oe",
            'ß' => "ss",
            'đ' | 'Đ' => "d",
            'ł' | 'Ł' => "l",
            'þ' | 'Þ' => "th",
            'ı' => "i",
            _ => "",
        };
        if !mapped.is_empty() {
            out.push_str(mapped);
            last_space = false;
            continue;
        }
        if c.is_whitespace() {
            if !last_space {
                out.push(' ');
                last_space = true;
            }
            continue;
        }
        for lc in c.to_lowercase() {
            out.push(lc);
        }
        last_space = false;
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

/// URL- and key-safe slug: ASCII transliteration, lowercase, `&` → `and`, other runs → `-`.
/// `Double-skin facade` → `double-skin-facade`, `Herzog & de Meuron` → `herzog-and-de-meuron`.
pub fn slug(s: &str) -> String {
    let ascii = deunicode::deunicode(&s.replace('&', " and "));
    let mut out = String::with_capacity(ascii.len());
    let mut dash = false;
    for c in ascii.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out
}

/// "Last, First" for people with two or more words; the name itself otherwise.
pub fn person_sort_name(name: &str) -> String {
    let parts: Vec<&str> = name.split_whitespace().collect();
    match parts.as_slice() {
        [] => String::new(),
        [one] => (*one).to_string(),
        [first @ .., last] => format!("{last}, {}", first.join(" ")),
    }
}

/// Sort key for A to Z lists: folded, leading articles kept (architecture names rarely use them).
pub fn sort_key(s: &str) -> String {
    fold(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_accents_and_case() {
        assert_eq!(fold("Álvaro Siza"), "alvaro siza");
        assert_eq!(fold("Zürich"), "zurich");
        assert_eq!(fold("Jørn Utzon"), "jorn utzon");
        assert_eq!(fold("Bagsværd  Church"), "bagsvaerd church");
        assert_eq!(fold("  São   Paulo "), "sao paulo");
        assert_eq!(fold("Säynätsalo"), "saynatsalo");
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("Double-skin facade"), "double-skin-facade");
        assert_eq!(slug("Herzog & de Meuron"), "herzog-and-de-meuron");
        assert_eq!(slug("ETFE"), "etfe");
        assert_eq!(
            slug("Unité d'Habitation (Marseille)"),
            "unite-d-habitation-marseille"
        );
        assert_eq!(slug("  --x--  "), "x");
    }

    #[test]
    fn sort_names() {
        assert_eq!(person_sort_name("Alvar Aalto"), "Aalto, Alvar");
        assert_eq!(
            person_sort_name("Ludwig Mies van der Rohe"),
            "Rohe, Ludwig Mies van der"
        );
        assert_eq!(person_sort_name("SANAA"), "SANAA");
    }
}
