//! The work lookup, one of the few places where Archilog reaches the internet (CLAUDE.md rule 8,
//! D-082).
//!
//! It runs only when the user presses Look up, it talks only to Wikidata (the search API and the
//! query service), and it sends the name that was typed. The place typed in the same form is used
//! here, on this machine, to put the work in that place first (there are dozens of Union
//! Stations); only when none of the works by that name is there are the city and state sent too,
//! in a second search (D-131). Nothing is saved from here: the answers fill the form, and the user
//! decides what to keep.

use std::collections::HashMap;
use std::time::Duration;

use archilog_core::text::fold;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::error::{AppError, AppResult};

const SEARCH_URL: &str = "https://www.wikidata.org/w/api.php";
const QUERY_URL: &str = "https://query.wikidata.org/sparql";
/// A plain client name, with nothing about the user or their library in it.
const AGENT: &str = concat!(
    "Archilog/",
    env!("CARGO_PKG_VERSION"),
    " (desktop architecture image library)"
);
const MAX_RESULTS: usize = 8;
/// How many works by the name are looked through when a place is given.
const WIDE_SEARCH: &str = "50";

/// One work Wikidata knows by the name that was typed, with what it says about it.
#[derive(Debug, Clone, Default, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkCandidate {
    /// The Wikidata item, e.g. "Q1142334".
    pub wikidata_id: String,
    pub name: String,
    pub description: Option<String>,
    /// Its architects (P84).
    pub architects: Vec<String>,
    /// Who made or designed it when that is not an architect (P170 creator, P287 designed by).
    pub makers: Vec<String>,
    /// The year it opened (P1619), else the year it was made or founded (P571).
    pub year: Option<i32>,
    /// The place it is directly in (P131): usually its city or town.
    pub city: Option<String>,
    /// For the United States, the state it is in.
    pub state: Option<String>,
    pub country: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// What Wikidata says it is (P31): "art museum", "sculpture", "bridge".
    pub types: Vec<String>,
}

/// Where the work is, as typed in the form. Any part may be missing.
#[derive(Debug, Clone, Default, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PlaceHint {
    pub city: Option<String>,
    pub state: Option<String>,
    pub country: Option<String>,
}

/// Look a work up on Wikidata by name; with a place, the works in that place come first.
#[tauri::command]
#[specta::specta]
pub async fn lookup_work(query: String, near: Option<PlaceHint>) -> AppResult<Vec<WorkCandidate>> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(vec![]);
    }
    let place = Place::new(near.unwrap_or_default());
    let client = reqwest::Client::builder()
        .user_agent(AGENT)
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(offline)?;

    // 1. Which items have this name. With a place, more of them, and the ones there first.
    let found = get_json(
        &client,
        &[
            ("action", "wbsearchentities"),
            ("search", query),
            ("language", "en"),
            ("uselang", "en"),
            ("type", "item"),
            ("limit", if place.is_empty() { "10" } else { WIDE_SEARCH }),
            ("format", "json"),
        ],
    )
    .await?;
    let mut hits = search_hits(&found);
    place.rank(&mut hits);
    hits.truncate(MAX_RESULTS);

    // 1b. None of them is in the city or state typed: search the text for the name and the place.
    if place.has_local() && !hits.first().is_some_and(|h| place.is_local(h)) {
        let text = format!("{query} {}", place.typed_local());
        let more = get_json(
            &client,
            &[
                ("action", "query"),
                ("list", "search"),
                ("srsearch", text.as_str()),
                ("srnamespace", "0"),
                ("srlimit", "10"),
                ("format", "json"),
            ],
        )
        .await?;
        let extra: Vec<WorkCandidate> = text_hits(&more)
            .into_iter()
            .filter(|e| !hits.iter().any(|h| h.wikidata_id == e.wikidata_id))
            .collect();
        hits.splice(0..0, extra);
    }
    if hits.is_empty() {
        return Ok(vec![]);
    }

    // 2. What Wikidata says about each of them, in one query.
    let ids: Vec<&str> = hits.iter().map(|h| h.wikidata_id.as_str()).collect();
    let rows: Value = client
        .post(QUERY_URL)
        .header(reqwest::header::ACCEPT, "application/sparql-results+json")
        .form(&[("query", details_query(&ids))])
        .send()
        .await
        .map_err(offline)?
        .error_for_status()
        .map_err(offline)?
        .json()
        .await
        .map_err(offline)?;
    let mut out = merge(hits, &rows);
    // Ranked again with what Wikidata says about each: its city, state and country.
    place.rank(&mut out);
    out.truncate(MAX_RESULTS);
    Ok(out)
}

async fn get_json(client: &reqwest::Client, params: &[(&str, &str)]) -> AppResult<Value> {
    client
        .get(SEARCH_URL)
        .query(params)
        .send()
        .await
        .map_err(offline)?
        .error_for_status()
        .map_err(offline)?
        .json()
        .await
        .map_err(offline)
}

/// Words for matching places: folded, punctuation dropped, "Saint" and "St." alike.
fn words(s: &str) -> Vec<String> {
    fold(s)
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .map(|w| match w {
            "saint" => "st".to_owned(),
            "sainte" => "ste".to_owned(),
            "mount" => "mt".to_owned(),
            "fort" => "ft".to_owned(),
            _ => w.to_owned(),
        })
        .collect()
}

/// Whether `needle` appears in `hay` as whole words, in order.
fn has_phrase(hay: &[String], needle: &[String]) -> bool {
    !needle.is_empty() && hay.windows(needle.len()).any(|w| w == needle)
}

/// The place typed in the form, ready to match against what Wikidata says about a work.
struct Place {
    hint: PlaceHint,
    city: Vec<String>,
    state: Vec<String>,
    /// The country's names (the United States is also "USA" in many descriptions).
    country: Vec<Vec<String>>,
}

impl Place {
    fn new(hint: PlaceHint) -> Self {
        let city = hint.city.as_deref().map(words).unwrap_or_default();
        let state = hint.state.as_deref().map(words).unwrap_or_default();
        let country = match hint.country.as_deref().map(words).unwrap_or_default() {
            c if c.is_empty() => vec![],
            c if c == ["united", "states"] || c == ["usa"] => {
                vec![c.clone(), words("USA"), words("United States of America")]
            }
            c if c == ["united", "kingdom"] || c == ["uk"] => vec![
                c.clone(),
                words("UK"),
                words("England"),
                words("Scotland"),
                words("Wales"),
            ],
            c => vec![c],
        };
        Self {
            hint,
            city,
            state,
            country,
        }
    }
    fn is_empty(&self) -> bool {
        self.city.is_empty() && self.state.is_empty() && self.country.is_empty()
    }
    fn has_local(&self) -> bool {
        !self.city.is_empty() || !self.state.is_empty()
    }
    /// The city and state as typed: what a second search sends.
    fn typed_local(&self) -> String {
        [self.hint.city.as_deref(), self.hint.state.as_deref()]
            .into_iter()
            .flatten()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
    fn hay(c: &WorkCandidate) -> Vec<String> {
        [
            Some(c.name.as_str()),
            c.description.as_deref(),
            c.city.as_deref(),
            c.state.as_deref(),
            c.country.as_deref(),
        ]
        .into_iter()
        .flatten()
        .flat_map(words)
        .collect()
    }
    /// The city counts most, then the state, then the country.
    fn score(&self, c: &WorkCandidate) -> u8 {
        let hay = Self::hay(c);
        4 * u8::from(has_phrase(&hay, &self.city))
            + 2 * u8::from(has_phrase(&hay, &self.state))
            + u8::from(self.country.iter().any(|n| has_phrase(&hay, n)))
    }
    fn is_local(&self, c: &WorkCandidate) -> bool {
        self.score(c) >= 2
    }
    /// The works in the place first; otherwise Wikidata's order is kept.
    fn rank(&self, hits: &mut [WorkCandidate]) {
        if !self.is_empty() {
            hits.sort_by_key(|h| std::cmp::Reverse(self.score(h)));
        }
    }
}

fn offline(e: reqwest::Error) -> AppError {
    tracing::warn!(error = %e, "work lookup failed");
    AppError::Invalid {
        message: if e.is_timeout() {
            "Wikidata took too long to answer. Try again in a moment.".into()
        } else if e.is_connect() {
            "Couldn't reach Wikidata. Check the internet connection and try again.".into()
        } else {
            format!("Wikidata lookup failed: {e}")
        },
    }
}

/// Item ids are `Q` and digits; anything else from the search is ignored, so the query below
/// only ever holds ids.
fn is_item_id(id: &str) -> bool {
    id.len() > 1 && id.starts_with('Q') && id[1..].bytes().all(|b| b.is_ascii_digit())
}

/// The items a text search found, in its order. Their names come with the details.
fn text_hits(found: &Value) -> Vec<WorkCandidate> {
    found["query"]["search"]
        .as_array()
        .map(|hits| {
            hits.iter()
                .filter_map(|h| {
                    let id = h["title"].as_str()?;
                    is_item_id(id).then(|| WorkCandidate {
                        wikidata_id: id.to_owned(),
                        name: id.to_owned(),
                        ..Default::default()
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The items a search found, in its order: id, label, description.
fn search_hits(found: &Value) -> Vec<WorkCandidate> {
    found["search"]
        .as_array()
        .map(|hits| {
            hits.iter()
                .filter_map(|h| {
                    let id = h["id"].as_str()?;
                    is_item_id(id).then(|| WorkCandidate {
                        wikidata_id: id.to_owned(),
                        name: h["label"].as_str().unwrap_or(id).to_owned(),
                        description: h["description"].as_str().map(str::to_owned),
                        ..Default::default()
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// One row per item. The state is found by walking up to three places up from the work, to the
/// first that is a US state (Q35657).
fn details_query(ids: &[&str]) -> String {
    let values: Vec<String> = ids
        .iter()
        .filter(|id| is_item_id(id))
        .map(|id| format!("wd:{id}"))
        .collect();
    format!(
        r#"SELECT ?item
  (GROUP_CONCAT(DISTINCT ?architectLabel; separator="|") AS ?architects)
  (GROUP_CONCAT(DISTINCT ?creatorLabel; separator="|") AS ?creators)
  (GROUP_CONCAT(DISTINCT ?designerLabel; separator="|") AS ?designers)
  (MIN(?opened) AS ?opening) (MIN(?inception) AS ?started)
  (SAMPLE(?cityLabel) AS ?city) (SAMPLE(?stateLabel) AS ?state) (SAMPLE(?countryLabel) AS ?country)
  (SAMPLE(?coord) AS ?coords)
  (GROUP_CONCAT(DISTINCT ?typeLabel; separator="|") AS ?types)
  (SAMPLE(?itemLabel) AS ?label) (SAMPLE(?itemDescription) AS ?description)
WHERE {{
  VALUES ?item {{ {values} }}
  OPTIONAL {{ ?item wdt:P84 ?architect. ?architect rdfs:label ?architectLabel FILTER(LANG(?architectLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P170 ?creator. ?creator rdfs:label ?creatorLabel FILTER(LANG(?creatorLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P287 ?designer. ?designer rdfs:label ?designerLabel FILTER(LANG(?designerLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P1619 ?opened }}
  OPTIONAL {{ ?item wdt:P571 ?inception }}
  OPTIONAL {{ ?item wdt:P131 ?cityItem. ?cityItem rdfs:label ?cityLabel FILTER(LANG(?cityLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P131/wdt:P131?/wdt:P131? ?stateItem. ?stateItem wdt:P31 wd:Q35657. ?stateItem rdfs:label ?stateLabel FILTER(LANG(?stateLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P17 ?countryItem. ?countryItem rdfs:label ?countryLabel FILTER(LANG(?countryLabel) = "en") }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item wdt:P31 ?type. ?type rdfs:label ?typeLabel FILTER(LANG(?typeLabel) = "en") }}
  OPTIONAL {{ ?item rdfs:label ?itemLabel FILTER(LANG(?itemLabel) = "en") }}
  OPTIONAL {{ ?item schema:description ?itemDescription FILTER(LANG(?itemDescription) = "en") }}
}}
GROUP BY ?item"#,
        values = values.join(" ")
    )
}

/// The query's answers laid over the search hits (whose order is kept).
fn merge(mut hits: Vec<WorkCandidate>, rows: &Value) -> Vec<WorkCandidate> {
    let mut by_id: HashMap<String, &Value> = HashMap::new();
    if let Some(rows) = rows["results"]["bindings"].as_array() {
        for row in rows {
            if let Some(id) =
                text(row, "item").and_then(|uri| uri.rsplit('/').next().map(str::to_owned))
            {
                by_id.insert(id, row);
            }
        }
    }
    for hit in &mut hits {
        let Some(row) = by_id.get(&hit.wikidata_id) else {
            continue;
        };
        // A text search gives only the id: the name and description come from here.
        if hit.name == hit.wikidata_id {
            hit.name = text(row, "label").unwrap_or_else(|| hit.name.clone());
        }
        if hit.description.is_none() {
            hit.description = text(row, "description");
        }
        hit.architects = list(row, "architects");
        let mut makers = list(row, "creators");
        for d in list(row, "designers") {
            if !makers.contains(&d) {
                makers.push(d);
            }
        }
        hit.makers = makers;
        hit.year = text(row, "opening")
            .and_then(|t| year_of(&t))
            .or_else(|| text(row, "started").and_then(|t| year_of(&t)));
        hit.city = text(row, "city");
        hit.state = text(row, "state");
        hit.country = text(row, "country");
        if let Some((lon, lat)) = text(row, "coords").and_then(|p| point(&p)) {
            hit.lat = Some(lat);
            hit.lon = Some(lon);
        }
        hit.types = list(row, "types");
    }
    hits
}

fn text(row: &Value, key: &str) -> Option<String> {
    row[key]["value"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn list(row: &Value, key: &str) -> Vec<String> {
    text(row, key)
        .map(|s| {
            s.split('|')
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// "2011-11-11T00:00:00Z" → 2011. Dates before year 1 are left out.
fn year_of(time: &str) -> Option<i32> {
    if time.starts_with('-') {
        return None;
    }
    time.split('-').next()?.parse().ok().filter(|y| *y > 0)
}

/// "Point(-94.2 36.3)" → (lon, lat).
fn point(wkt: &str) -> Option<(f64, f64)> {
    let inner = wkt.trim().strip_prefix("Point(")?.strip_suffix(')')?;
    let mut parts = inner.split_whitespace();
    let lon: f64 = parts.next()?.parse().ok()?;
    let lat: f64 = parts.next()?.parse().ok()?;
    ((-180.0..=180.0).contains(&lon) && (-90.0..=90.0).contains(&lat)).then_some((lon, lat))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_what_wikidata_says() {
        let found = json!({ "search": [
            { "id": "Q1142334", "label": "Crystal Bridges Museum of American Art", "description": "art museum in Bentonville, Arkansas" },
            { "id": "not-an-item", "label": "x" },
            { "id": "Q11333440", "label": "Fly’s Eye Dome" }
        ]});
        let hits = search_hits(&found);
        assert_eq!(hits.len(), 2);
        let q = details_query(
            &hits
                .iter()
                .map(|h| h.wikidata_id.as_str())
                .collect::<Vec<_>>(),
        );
        assert!(q.contains("VALUES ?item { wd:Q1142334 wd:Q11333440 }"));

        let rows = json!({ "results": { "bindings": [
            { "item": { "value": "http://www.wikidata.org/entity/Q1142334" },
              "architects": { "value": "Moshe Safdie" }, "creators": { "value": "" }, "designers": { "value": "" },
              "opening": { "value": "2011-11-11T00:00:00Z" }, "started": { "value": "2005-01-01T00:00:00Z" },
              "city": { "value": "Bentonville" }, "state": { "value": "Arkansas" }, "country": { "value": "United States" },
              "coords": { "value": "Point(-94.202653 36.381854)" }, "types": { "value": "art museum|museum" } },
            { "item": { "value": "http://www.wikidata.org/entity/Q11333440" },
              "creators": { "value": "Buckminster Fuller" }, "designers": { "value": "Buckminster Fuller" },
              "started": { "value": "1965-01-01T00:00:00Z" }, "types": { "value": "sculpture" } }
        ]}});
        let out = merge(hits, &rows);
        assert_eq!(out[0].architects, ["Moshe Safdie"]);
        assert_eq!(
            out[0].year,
            Some(2011),
            "the opening year comes before the inception"
        );
        assert_eq!(
            (out[0].city.as_deref(), out[0].state.as_deref()),
            (Some("Bentonville"), Some("Arkansas"))
        );
        assert_eq!(
            (out[0].lon, out[0].lat),
            (Some(-94.202653), Some(36.381854))
        );
        assert_eq!(out[0].types, ["art museum", "museum"]);
        assert_eq!(
            out[1].makers,
            ["Buckminster Fuller"],
            "a maker named twice is listed once"
        );
        assert_eq!(out[1].year, Some(1965));
        assert!(out[1].architects.is_empty() && out[1].city.is_none());
    }

    fn station(id: &str, description: &str) -> WorkCandidate {
        WorkCandidate {
            wikidata_id: id.into(),
            name: "Union Station".into(),
            description: Some(description.into()),
            ..Default::default()
        }
    }

    #[test]
    fn puts_the_work_in_the_place_typed_first() {
        let mut hits = vec![
            station(
                "Q1",
                "major railroad station which opened in 1925 in Chicago",
            ),
            station(
                "Q2",
                "main railway station in Kansas City, Missouri, United States",
            ),
            station(
                "Q3",
                "railroad station in St. Louis, Missouri, United States",
            ),
            station(
                "Q4",
                "MetroLink light rail station in St. Louis, Missouri, United States",
            ),
        ];
        let place = Place::new(PlaceHint {
            city: Some("Saint Louis".into()),
            state: None,
            country: Some("United States".into()),
        });
        place.rank(&mut hits);
        let order: Vec<&str> = hits.iter().map(|h| h.wikidata_id.as_str()).collect();
        assert_eq!(
            order,
            ["Q3", "Q4", "Q2", "Q1"],
            "St. Louis first, Wikidata's order kept within a score"
        );
        assert!(place.is_local(&hits[0]) && !place.is_local(&hits[2]));

        let state = Place::new(PlaceHint {
            city: None,
            state: Some("Missouri".into()),
            country: None,
        });
        assert!(state.is_local(&hits[2]), "a state alone is local");
        let none = Place::new(PlaceHint::default());
        let mut same = hits.clone();
        none.rank(&mut same);
        assert_eq!(same, hits, "no place, no change");
        assert_eq!(
            Place::new(PlaceHint {
                city: Some(" Saint Louis ".into()),
                state: Some("Missouri".into()),
                country: Some("United States".into())
            })
            .typed_local(),
            "Saint Louis Missouri"
        );
    }

    #[test]
    fn reads_a_text_search() {
        let found = json!({ "query": { "search": [ { "title": "Q2320348" }, { "title": "Property:P31" } ] } });
        let hits = text_hits(&found);
        assert_eq!(hits.len(), 1);
        let rows = json!({ "results": { "bindings": [
            { "item": { "value": "http://www.wikidata.org/entity/Q2320348" },
              "label": { "value": "Union Station" }, "description": { "value": "railroad station in St. Louis, Missouri, United States" } }
        ]}});
        let out = merge(hits, &rows);
        assert_eq!(out[0].name, "Union Station");
        assert!(
            out[0]
                .description
                .as_deref()
                .is_some_and(|d| d.contains("St. Louis"))
        );
    }

    #[test]
    fn reads_years_and_points() {
        assert_eq!(year_of("1931-01-01T00:00:00Z"), Some(1931));
        assert_eq!(year_of("-0500-01-01T00:00:00Z"), None);
        assert_eq!(point("Point(2.0283 48.9244)"), Some((2.0283, 48.9244)));
        assert_eq!(point("Point(500 10)"), None);
        assert!(!is_item_id("Q") && !is_item_id("P31") && is_item_id("Q42"));
    }
}
