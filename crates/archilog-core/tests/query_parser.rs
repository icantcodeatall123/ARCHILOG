//! Golden tests for the query parser (`parse`), and a property test that it never panics and
//! always returns valid spans.

use archilog_core::query::{BuiltinFacets, RawClauseKind, RawQuery, Span, compile, parse};
use proptest::prelude::*;
use serde::Serialize;

/// Snapshot of a successful parse. `sources` is the input text under each clause span.
#[derive(Serialize)]
struct Parsed<'a> {
    input: &'a str,
    sources: Vec<&'a str>,
    query: RawQuery,
}

/// Snapshot of a failed parse. `at` is the input text under the error span.
#[derive(Serialize)]
struct Failed<'a> {
    input: &'a str,
    message: String,
    span: Span,
    at: &'a str,
}

fn slice(input: &str, span: Span) -> &str {
    &input[span.start as usize..span.end as usize]
}

fn check_span(input: &str, span: Span) {
    let (start, end) = (span.start as usize, span.end as usize);
    assert!(
        start <= end && end <= input.len(),
        "span {start}..{end} out of range for {input:?}"
    );
    assert!(
        input.is_char_boundary(start) && input.is_char_boundary(end),
        "span {start}..{end} not on char boundaries in {input:?}"
    );
}

/// Every span is valid, clauses are non-empty and in order without overlap, and no field has an
/// empty value.
fn check_spans(input: &str, query: &RawQuery) {
    let mut previous_end = 0;
    for clause in &query.clauses {
        check_span(input, clause.span);
        assert!(
            previous_end <= clause.span.start && clause.span.start < clause.span.end,
            "clause span {:?} is empty or overlaps in {input:?}",
            clause.span
        );
        previous_end = clause.span.end;
        if let RawClauseKind::Field {
            name_span, values, ..
        } = &clause.kind
        {
            check_span(input, *name_span);
            assert!(!values.is_empty(), "field without values in {input:?}");
            for value in values {
                check_span(input, value.span);
                assert!(!value.text.trim().is_empty(), "empty value in {input:?}");
            }
        }
    }
}

fn parsed(input: &str) -> Parsed<'_> {
    let query = parse(input).unwrap_or_else(|e| panic!("{input:?} should parse: {e:?}"));
    check_spans(input, &query);
    Parsed {
        input,
        sources: query.clauses.iter().map(|c| slice(input, c.span)).collect(),
        query,
    }
}

fn failed(input: &str) -> Failed<'_> {
    let error = parse(input).expect_err("should fail to parse");
    check_span(input, error.span);
    Failed {
        input,
        at: slice(input, error.span),
        message: error.message,
        span: error.span,
    }
}

macro_rules! parse_ok {
    ($($name:ident: $input:expr;)*) => {$(
        #[test]
        fn $name() {
            insta::assert_yaml_snapshot!(stringify!($name), parsed($input));
        }
    )*};
}

macro_rules! parse_err {
    ($($name:ident: $input:expr;)*) => {$(
        #[test]
        fn $name() {
            insta::assert_yaml_snapshot!(stringify!($name), failed($input));
        }
    )*};
}

parse_ok! {
    empty: "";
    whitespace_only: "  \t\n ";
    free_text_words: "zumthor  stair\tconcrete";
    quoted_phrase: r#""therme vals""#;
    plus_is_and_in_a_field: "element:arch+ceiling";
    plus_and_comma_groups: r#"-material:concrete,"exposed concrete"+steel year:1990..2005"#;
    field: "element:beam";
    field_name_lowercased_value_keeps_case: "Element:Steel_Beam";
    field_name_with_dash_and_underscore: "building-type:museum cad_layer:A-WALL";
    comma_or: "element:beam,column,slab";
    quoted_value: r#"building:"therme vals""#;
    quoted_and_bare_values: r#"building:"therme vals",kolumba,"Bruder Klaus""#;
    negated_text: "-render";
    negated_field: "-media:render";
    negated_quoted_phrase: r#"-"therme vals""#;
    folder_windows_path_quoted: r#"folder:"D:\Refs\Japan""#;
    folder_windows_path_bare: r"folder:D:\Refs\Japan";
    accents: r#"Álvaro architect:Siza,"Álvaro Siza" Fundação"#;
    cjk: r#"安藤忠雄 architect:安藤忠雄 "光の教会""#;
    ideographic_space_separates: "安藤\u{3000}光の教会";
    emoji: "🏛 tag:🏛";
    dash_inside_word_is_text: "double-skin";
    drive_path_is_text: r"D:\foo";
    drive_path_forward_slash_is_text: "d:/foo";
    time_is_text: "12:30";
    leading_colon_is_text: ":beam";
    quote_inside_word_is_text: r#"5'10" 12"x"#;
    comma_in_text_is_text: "beam,column";
    double_dash_negates_text: "--beam";
    mixed_query: r#"architect:zumthor element:beam,column -media:render year:1990..2005 "therme vals" is:favorite"#;
}

parse_err! {
    plus_without_a_value_before: "element:+beam";
    plus_without_a_value_after: "element:beam+";
    plus_then_comma: "element:beam+,column";
    unterminated_quote: r#"zumthor "therme vals"#;
    unterminated_quote_in_value: r#"folder:"D:\Refs"#;
    unterminated_quote_after_negation: r#"-"therme"#;
    lone_dash: "glass - steel";
    lone_dash_at_end: "glass -";
    empty_value: "element:";
    empty_value_before_space: "element: beam";
    trailing_comma: "element:beam,";
    space_after_comma: "element:beam, column";
    leading_comma: "element:,beam";
    double_comma: "element:beam,,column";
    empty_quotes: r#""""#;
    blank_quotes: r#""   ""#;
    empty_quotes_in_value: r#"building:"""#;
    text_after_closing_quote: r#""therme vals"x"#;
    text_after_quoted_value: r#"building:"therme vals"x"#;
    error_span_after_unicode: r#"Álvaro 安藤 element:,beam"#;
}

/// Spans in a Unicode query are byte offsets that slice back to the typed text.
#[test]
fn unicode_spans_slice_back_to_source() {
    let input = r#"Álvaro -安藤 architect:"Álvaro Siza",安藤忠雄"#;
    let query = parse(input).expect("should parse");
    let sources: Vec<_> = query.clauses.iter().map(|c| slice(input, c.span)).collect();
    assert_eq!(
        sources,
        ["Álvaro", "-安藤", r#"architect:"Álvaro Siza",安藤忠雄"#]
    );
    let RawClauseKind::Field {
        name_span, values, ..
    } = &query.clauses[2].kind
    else {
        panic!("third clause should be a field");
    };
    assert_eq!(slice(input, *name_span), "architect");
    assert_eq!(slice(input, values[0].span), r#""Álvaro Siza""#);
    assert_eq!(values[0].text, "Álvaro Siza");
    assert_eq!(slice(input, values[1].span), "安藤忠雄");
}

/// Strings built from query-ish pieces, so the property tests reach fields, quotes and commas.
fn query_like() -> impl Strategy<Value = String> {
    let pieces = vec![
        "element", "year", "decade", "is", "has", "needs", "D", "x", ":", ",", "\"", "-", "..",
        " ", "  ", "\t", "\n", "\u{3000}", "\\", "/", "_", "1990", "60s", "favorite", "é", "Á",
        "安藤", "🏛", "\u{301}",
    ];
    prop::collection::vec(prop::sample::select(pieces), 0..24).prop_map(|pieces| pieces.concat())
}

fn any_chars() -> impl Strategy<Value = String> {
    prop::collection::vec(any::<char>(), 0..48).prop_map(String::from_iter)
}

/// Parsing and resolving never panic, and every span is in range and on char boundaries.
fn check_never_panics(input: &str) {
    match parse(input) {
        Ok(query) => check_spans(input, &query),
        Err(error) => check_span(input, error.span),
    }
    if let Err(error) = compile(input, &BuiltinFacets) {
        check_span(input, error.span);
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2048))]

    #[test]
    fn parse_never_panics_on_arbitrary_strings(input in any::<String>()) {
        check_never_panics(&input);
    }

    #[test]
    fn parse_never_panics_on_arbitrary_chars(input in any_chars()) {
        check_never_panics(&input);
    }

    #[test]
    fn parse_never_panics_on_query_like_strings(input in query_like()) {
        check_never_panics(&input);
    }
}
