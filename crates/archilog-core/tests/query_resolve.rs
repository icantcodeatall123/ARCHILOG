//! Golden tests for the query resolver (`parse` + `resolve`, via `compile`).

use archilog_core::query::{FacetLookup, Query, Span, compile};
use serde::Serialize;

/// A library with one custom facet, `period` (also typed as `periods`).
struct TestFacets;

impl FacetLookup for TestFacets {
    fn tag_facet_key(&self, field: &str) -> Option<String> {
        if matches!(field, "period" | "periods") {
            Some("period".to_owned())
        } else {
            None
        }
    }
}

#[derive(Serialize)]
struct Resolved<'a> {
    input: &'a str,
    query: Query,
}

/// `at` is the input text under the error span.
#[derive(Serialize)]
struct Failed<'a> {
    input: &'a str,
    message: String,
    span: Span,
    at: &'a str,
}

fn resolved(input: &str) -> Resolved<'_> {
    let query =
        compile(input, &TestFacets).unwrap_or_else(|e| panic!("{input:?} should resolve: {e:?}"));
    Resolved { input, query }
}

fn failed(input: &str) -> Failed<'_> {
    let error = compile(input, &TestFacets).expect_err("should fail to resolve");
    let (start, end) = (error.span.start as usize, error.span.end as usize);
    Failed {
        input,
        at: &input[start..end],
        message: error.message,
        span: error.span,
    }
}

macro_rules! resolve_ok {
    ($($name:ident: $input:expr;)*) => {$(
        #[test]
        fn $name() {
            insta::assert_yaml_snapshot!(stringify!($name), resolved($input));
        }
    )*};
}

macro_rules! resolve_err {
    ($($name:ident: $input:expr;)*) => {$(
        #[test]
        fn $name() {
            insta::assert_yaml_snapshot!(stringify!($name), failed($input));
        }
    )*};
}

resolve_ok! {
    empty: "";
    text_prefix_and_phrase: r#"zumthor "therme vals""#;
    tag_facet_aliases: "element:beam elements:column material:concrete materials:glass \
        materiality:timber type:museum types:house space:stair spaces:atrium media:photo \
        drawing:section drawings:plan style:brutalism styles:modernism idea:light \
        ideas:threshold location:japan locations:alps";
    tag_any_facet: "tag:roof,Canopy";
    custom_facet: "period:baroque Periods:Gothic,romanesque";
    entities: "architect:zumthor architects:\"Álvaro Siza\" building:\"therme vals\" \
        buildings:kolumba project:\"Bruder Klaus\" photographer:binet \
        photographers:\"Hélène Binet\" city:Vals country:Switzerland";
    entity_values_keep_case_and_unicode: "architect:Zumthor,安藤忠雄";
    year_single: "year:1990";
    year_range: "year:1990..2005";
    year_open_end: "year:1990..";
    year_open_start: "year:..2005";
    year_same_bounds: "year:1990..1990";
    year_short: "year:800..1200";
    decades: "decade:1960s,1970,80s,1500S";
    orientations: "orientation:landscape,Portrait,SQUARE,panorama,pano";
    folder_and_collection: r#"folder:"D:\Refs\Japan",E:\Photos collection:"Studio picks",lisbon"#;
    has_values: "has:boxes has:box has:building has:tags has:tag has:note has:gps has:location";
    has_snips: "has:snips -has:snip";
    is_values: "is:favorite is:favourite is:fav is:untagged is:missing is:cloud is:duplicate \
        is:dupe is:offline is:FAVORITE";
    needs_review: "needs:review -needs:Review";
    negation: r#"-zumthor -"therme vals" -element:beam -year:..1950 -is:cloud"#;
    mixed_query: r#"architect:zumthor element:beam,column -media:render year:1990..2005 "therme vals" is:favorite"#;
}

resolve_err! {
    unknown_field: "zumthor height:red";
    unknown_field_without_custom_facet: "epoch:baroque";
    bad_year: "year:19x0";
    bad_year_too_long: "year:19900";
    bad_year_negative: "year:-500";
    bad_year_open_both_ends: "year:..";
    bad_year_three_dots: "year:1990...2005";
    bad_year_range_end: "year:1990..now";
    year_range_inverted: "year:2005..1990";
    year_multiple_values: "year:1990,2000,2010";
    bad_decade: "decade:1965";
    bad_decade_short: "decade:65s";
    bad_decade_word: "decade:sixties";
    bad_decade_among_good: "decade:1960s,1975s";
    unknown_orientation: "orientation:landscape,diagonal";
    unknown_has: "has:roof";
    has_multiple_values: "has:boxes,gps";
    unknown_is: "is:pretty";
    is_multiple_values: "is:favorite,cloud";
    unknown_needs: "needs:love";
    needs_multiple_values: "needs:review,review";
    error_span_after_unicode: "Álvaro 安藤 is:精選";
}

/// Custom facets are looked up only after the built-in names, with the lowercased name.
#[test]
fn builtin_names_win_over_custom_facets() {
    struct Greedy;
    impl FacetLookup for Greedy {
        fn tag_facet_key(&self, field: &str) -> Option<String> {
            Some(format!("custom-{field}"))
        }
    }
    let query = compile("element:beam year:1990 Era:modern", &Greedy).expect("should resolve");
    let json = serde_json::to_value(&query).expect("serializes");
    assert_eq!(json["clauses"][0]["predicate"]["facet"], "elements");
    assert_eq!(json["clauses"][1]["predicate"]["type"], "year");
    assert_eq!(json["clauses"][2]["predicate"]["facet"], "custom-era");
}

/// `area:` and `state:` (D-135, D-140): a box drawn on the map, and a state or region.
#[test]
fn area_and_state() {
    use archilog_core::query::Predicate;
    let q = compile(r#"area:"46.5 8.9 46.7 9.3" state:oregon"#, &TestFacets).unwrap();
    let preds: Vec<&Predicate> = q.clauses.iter().map(|c| &c.predicate).collect();
    assert!(matches!(
        preds[0],
        Predicate::Area {
            south: 46_500_000,
            west: 8_900_000,
            north: 46_700_000,
            east: 9_300_000
        }
    ));
    assert!(matches!(preds[1], Predicate::Entity { .. }));
    for bad in [
        r#"area:"46 8 47""#,
        r#"area:"47 8 46 9""#,
        r#"area:"46 200 47 9""#,
        "area:north",
    ] {
        assert!(compile(bad, &TestFacets).is_err(), "{bad} should fail");
    }
}
