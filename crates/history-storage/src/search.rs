//! Text matching that treats common Persian spelling variants as equal.

const MAX_TERMS: usize = 16;
const EXCERPT_CHARS: usize = 160;

/// Maps Arabic letter variants and digits to one form and drops marks that do not change
/// the word, such as the half-space. Everything else is lowercased.
fn fold_char(c: char) -> impl Iterator<Item = char> {
    let folded = match c {
        '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{feff}' | '\u{0640}' | '\u{064b}'..='\u{065f}' | '\u{0670}' => None,
        'ي' | 'ى' | 'ئ' => Some('ی'),
        'ك' => Some('ک'),
        'أ' | 'إ' | 'آ' | 'ٱ' => Some('ا'),
        'ؤ' => Some('و'),
        'ة' | 'ۀ' => Some('ه'),
        '۰'..='۹' => char::from_u32(c as u32 - '۰' as u32 + '0' as u32),
        '٠'..='٩' => char::from_u32(c as u32 - '٠' as u32 + '0' as u32),
        _ => Some(c),
    };
    folded.into_iter().flat_map(char::to_lowercase)
}
fn fold(text: &str) -> String {
    text.chars().flat_map(fold_char).collect()
}

pub fn terms(query: &str) -> Vec<String> {
    query.split_whitespace().map(fold).filter(|term| !term.is_empty()).take(MAX_TERMS).collect()
}

/// None if a term occurs in none of the `fields`. Otherwise a piece of the first field
/// after the title that contains a term, or the start of `body`.
pub fn excerpt(fields: &[&str; 4], body: &str, terms: &[String]) -> Option<String> {
    if terms.is_empty() {
        return Some(cut(body, 0));
    }
    let folded = fields.map(fold);
    if !terms.iter().all(|term| folded.iter().any(|field| field.contains(term))) {
        return None;
    }
    let hit = (1..fields.len()).find_map(|i| Some((i, terms.iter().filter_map(|term| folded[i].find(term)).min()?)));
    Some(match hit {
        None => cut(body, 0),
        Some((i, position)) => {
            let mut length = 0;
            let original = fields[i].char_indices().find(|(_, c)| {
                length += fold_char(*c).map(char::len_utf8).sum::<usize>();
                length > position
            });
            cut(fields[i], original.map_or(0, |(byte, _)| byte))
        }
    })
}

/// About EXCERPT_CHARS characters, beginning a few words before the byte `around`.
fn cut(text: &str, around: usize) -> String {
    let mut start = text[..around].char_indices().rev().take(40).last().map_or(around, |(i, _)| i);
    if start > 0 {
        start += text[start..around].find(char::is_whitespace).unwrap_or(0);
    }
    let end = text[start..].char_indices().nth(EXCERPT_CHARS).map_or(text.len(), |(i, _)| start + i);
    let piece = text[start..end].split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{}{piece}{}", if start > 0 { "…" } else { "" }, if end < text.len() { "…" } else { "" })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(text: &str, query: &str) -> Option<String> {
        excerpt(&["", "", text, ""], text, &terms(query))
    }

    #[test]
    fn spelling_variants_match() {
        for (text, query) in [
            ("كتاب‌هاي علي", "کتابهای علی"),
            ("کتاب‌های علی", "كتاب‌هاي"),
            ("مُدَرِّس", "مدرس"),
            ("می‌روم", "می روم"),
            ("سال ۱۴۰۵", "1405"),
            ("٢٠٢٦", "۲۰۲۶"),
            ("Budget MEETING", "meeting budget"),
        ] {
            assert!(find(text, query).is_some(), "{text} / {query}");
        }
        assert_eq!(find("Budget", "budget missing"), None);
        // A query of marks only is the same as an empty one.
        assert_eq!(find("متن", "\u{200c}").as_deref(), Some("متن"));
    }

    #[test]
    fn words_may_match_in_different_fields_and_the_excerpt_surrounds_the_hit() {
        let long = format!("{} هدف\u{200c}ها {}", "کلمه ".repeat(100), "word ".repeat(100));
        let shown = excerpt(&["Team", "", &long, ""], &long, &terms("team هدفها")).unwrap();
        assert!(shown.starts_with("…") && shown.ends_with("…") && shown.contains("هدف\u{200c}ها"), "{shown}");
        assert!(shown.chars().count() <= EXCERPT_CHARS + 2);
        assert_eq!(excerpt(&["Team", "", "body", ""], "body", &terms("team")).as_deref(), Some("body"));
        assert_eq!(excerpt(&["", "", "body", "sum up"], "body", &terms("SUM")).as_deref(), Some("sum up"));
        // İ lowercases to more bytes than it has; positions must still be valid.
        assert!(find(&format!("{} end", "İ".repeat(300)), "end").unwrap().ends_with("end"));
    }
}
