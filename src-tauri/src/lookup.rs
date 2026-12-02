//! The work lookup: the one place Archilog reaches the internet (CLAUDE.md rule 8, D-082).
//!
//! It runs only when the user presses Look up, it talks only to Wikidata (the search API and the
//! query service), and the only thing it sends is the name that was typed. Nothing is saved from
//! here: the answers fill the new-work form, and the user decides what to keep.

use std::collections::HashMap;
use std::time::Duration;

use serde::Serialize;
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

/// Look a work up on Wikidata by name.
#[tauri::command]
#[specta::specta]
pub async fn lookup_work(query: String) -> AppResult<Vec<WorkCandidate>> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(vec![]);
    }
    let client = reqwest::Client::builder()
        .user_agent(AGENT)
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(offline)?;

    // 1. Which items have this name.
    let found: Value = client
        .get(SEARCH_URL)
        .query(&[
            ("action", "wbsearchentities"),
            ("search", query),
            ("language", "en"),
            ("uselang", "en"),
            ("type", "item"),
            ("limit", "10"),
            ("format", "json"),
        ])
        .send()
        .await
        .map_err(offline)?
        .error_for_status()
        .map_err(offline)?
        .json()
        .await
        .map_err(offline)?;
    let hits = search_hits(&found);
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
    Ok(merge(hits, &rows))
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
                .take(MAX_RESULTS)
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

    #[test]
    fn reads_years_and_points() {
        assert_eq!(year_of("1931-01-01T00:00:00Z"), Some(1931));
        assert_eq!(year_of("-0500-01-01T00:00:00Z"), None);
        assert_eq!(point("Point(2.0283 48.9244)"), Some((2.0283, 48.9244)));
        assert_eq!(point("Point(500 10)"), None);
        assert!(!is_item_id("Q") && !is_item_id("P31") && is_item_id("Q42"));
    }
}
