//! Query execution: resolved query → SQL over assets and regions, with inheritance
//! (asset ← building, box ← asset), the tag hierarchy, snip results, sorting, grouping, and
//! facet counts. All data logic lives here; the UI only renders the result.

use std::collections::{BTreeMap, HashMap};

use archilog_core::facets::{FixedFacet, decade_of, facet_domain};
use archilog_core::geometry::NormRect;
use archilog_core::model::Domain;
use archilog_core::query::{
    BuiltinFacets, Clause, EntityField, FacetLookup, HasWhat, IsWhat, Orientation, Predicate,
    Query, QueryError,
};
use archilog_core::text::{fold, slug};
use serde::{Deserialize, Serialize};
use specta::Type;
use sqlx::SqliteConnection;

use crate::util::{like_escape, placeholders};
use crate::{Store, StoreError, StoreResult, fts};

// ---------------------------------------------------------------------------------------------
// Request and result types
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub enum ResultMode {
    #[default]
    SnipsAndImages,
    SnipsOnly,
    FullImages,
    /// Snips, and the images set as an element (D-163): what the Details atlas shows.
    Details,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub enum SortKey {
    #[default]
    Added,
    Taken,
    BuildingYear,
    BuildingName,
    Architect,
    FileName,
    Folder,
    Random,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy {
    #[default]
    None,
    Building,
    Architect,
    Folder,
    Decade,
    /// By element: a snip under the element it shows, an image under its own first element. The
    /// element is the tag right under its group (Window for a bay window), so variants sit together.
    Element,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub query: String,
    #[serde(default)]
    pub mode: ResultMode,
    #[serde(default)]
    pub sort: SortKey,
    /// Reverse the natural order of the sort key.
    #[serde(default)]
    pub reverse: bool,
    #[serde(default)]
    pub group: GroupBy,
    /// Seed for the stable random sort.
    #[serde(default)]
    pub seed: u32,
    /// How much of the image shows around a snip in its card, for snip aspect ratios: 0 (the
    /// snip alone) to 1 (the whole image). See `NormRect::context`.
    #[serde(default)]
    pub padding: f64,
    /// Only the art or only the architecture (D-168); None is both.
    #[serde(default)]
    pub domain: Option<Domain>,
}

/// Results in a compact column layout: index i of every vector describes item i.
#[derive(Debug, Clone, Serialize, Type, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    /// "a" for an image, "r" for a snip (box).
    pub kinds: String,
    pub ids: Vec<String>,
    /// The image id (equal to the id for images; the parent image for snips).
    pub asset_ids: Vec<String>,
    /// Width / height of the card image (oriented; padded crop for snips).
    pub aspects: Vec<f32>,
    pub groups: Vec<GroupRun>,
    pub image_count: u32,
    pub snip_count: u32,
    /// True when the query selects boxes (a positive tag clause and a mode other than FULL IMAGES).
    pub snips_active: bool,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GroupRun {
    pub label: String,
    pub start: u32,
    pub count: u32,
    /// Grouped by work: the images of no named work (D-154). Its label is a key, not a name.
    pub anonymous: bool,
}

/// The group key of images of no named work, grouped by work (D-154): a control character, so
/// no work's name can be the same.
pub const ANONYMOUS_GROUP: &str = "\u{1}anonymous";

impl SearchResult {
    pub fn len(&self) -> usize {
        self.ids.len()
    }
    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }
}

// ---------------------------------------------------------------------------------------------
// SQL builder
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum P {
    T(String),
    I(i64),
}

#[derive(Debug, Default, Clone)]
struct Sql {
    s: String,
    p: Vec<P>,
}

impl Sql {
    fn raw(s: impl Into<String>) -> Self {
        Self {
            s: s.into(),
            p: vec![],
        }
    }
    fn push(&mut self, s: &str) {
        self.s.push_str(s);
    }
    fn ids_in(&mut self, ids: &[String]) {
        self.s.push('(');
        self.s.push_str(&placeholders(ids.len()));
        self.s.push(')');
        self.p.extend(ids.iter().cloned().map(P::T));
    }
    fn text(&mut self, t: impl Into<String>) {
        self.s.push('?');
        self.p.push(P::T(t.into()));
    }
    fn append(&mut self, other: Sql) {
        self.s.push_str(&other.s);
        self.p.extend(other.p);
    }
}

fn bind_all<'q, O>(
    mut q: sqlx::query::QueryAs<'q, sqlx::Sqlite, O, sqlx::sqlite::SqliteArguments>,
    params: &'q [P],
) -> sqlx::query::QueryAs<'q, sqlx::Sqlite, O, sqlx::sqlite::SqliteArguments> {
    for p in params {
        q = match p {
            P::T(s) => q.bind(s.as_str()),
            P::I(i) => q.bind(*i),
        };
    }
    q
}

fn bind_exec<'q>(
    mut q: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>,
    params: &'q [P],
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    for p in params {
        q = match p {
            P::T(s) => q.bind(s.as_str()),
            P::I(i) => q.bind(*i),
        };
    }
    q
}

// ---------------------------------------------------------------------------------------------
// Resolution: names → ids
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum RKind {
    /// Free text. `box_tags`: tags the text names that at least one box carries (with their
    /// descendants). When set, the text behaves like a tag search: the boxes show as snips and
    /// an image shows only for what it carries itself.
    Text {
        expr: String,
        box_tags: Vec<String>,
    },
    /// Expanded tag ids (tag + descendants). Empty matches nothing.
    Tags(Vec<String>),
    Architects(Vec<String>),
    Buildings(Vec<String>),
    /// Kinds of work, as stored (lowercase).
    Kinds(Vec<String>),
    Photographers(Vec<String>),
    Place {
        /// The project column compared: city_fold, region (state) or country_fold.
        col: &'static str,
        folds: Vec<String>,
        tag_ids: Vec<String>,
    },
    Area(i64, i64, i64, i64),
    Year(Option<i32>, Option<i32>),
    Decades(Vec<i32>),
    Orient(Vec<Orientation>),
    Folder(Vec<String>),
    Collections(Vec<String>),
    Status(Vec<String>),
    Has(HasWhat),
    Is(IsWhat),
    NeedsReview,
}

#[derive(Debug, Clone)]
struct Resolved {
    negated: bool,
    kind: RKind,
}

/// Facet lookup backed by the facets table (custom facets by key or folded name).
pub struct DbFacets(pub HashMap<String, String>);

impl FacetLookup for DbFacets {
    fn tag_facet_key(&self, field: &str) -> Option<String> {
        self.0.get(field).cloned()
    }
}

pub async fn db_facets(conn: &mut SqliteConnection) -> StoreResult<DbFacets> {
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, name FROM facets")
        .fetch_all(&mut *conn)
        .await?;
    let mut map = HashMap::new();
    for (key, name) in rows {
        map.insert(key.clone(), key.clone());
        map.insert(slug(&name), key.clone());
        map.insert(fold(&name).replace(' ', "-"), key);
    }
    Ok(DbFacets(map))
}

async fn tag_ids_for(
    conn: &mut SqliteConnection,
    facet: Option<&str>,
    value: &str,
) -> StoreResult<Vec<String>> {
    let v = fold(value);
    let s = slug(value);
    let exact: Vec<String> = sqlx::query_scalar(
        "SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id
         WHERE (?1 IS NULL OR f.key = ?1)
           AND (t.name_fold = ?2 OR t.slug = ?3 OR (' | ' || t.aliases_fold || ' | ') LIKE '% | ' || ?2 || ' | %' OR t.id = ?4)",
    )
    .bind(facet)
    .bind(&v)
    .bind(&s)
    .bind(value)
    .fetch_all(&mut *conn)
    .await?;
    if !exact.is_empty() {
        return Ok(exact);
    }
    // Plural ("beams") and prefix ("bea") fallbacks.
    if let Some(singular) = v.strip_suffix('s') {
        let r: Vec<String> = sqlx::query_scalar(
            "SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id WHERE (?1 IS NULL OR f.key = ?1) AND t.name_fold = ?2",
        )
        .bind(facet)
        .bind(singular)
        .fetch_all(&mut *conn)
        .await?;
        if !r.is_empty() {
            return Ok(r);
        }
    }
    Ok(sqlx::query_scalar(
        "SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id WHERE (?1 IS NULL OR f.key = ?1) AND t.name_fold LIKE ?2 ESCAPE '\\'",
    )
    .bind(facet)
    .bind(format!("{}%", like_escape(&v)))
    .fetch_all(&mut *conn)
    .await?)
}

async fn expand_tags(conn: &mut SqliteConnection, ids: &[String]) -> StoreResult<Vec<String>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let sql = format!(
        "SELECT DISTINCT descendant_id FROM tag_closure WHERE ancestor_id IN ({})",
        placeholders(ids.len())
    );
    let mut q = sqlx::query_scalar::<_, String>(::sqlx::AssertSqlSafe(sql.clone()));
    for id in ids {
        q = q.bind(id);
    }
    Ok(q.fetch_all(&mut *conn).await?)
}

/// Match a name: exact, prefix, word prefix, or alias; ids also match directly.
async fn names(
    conn: &mut SqliteConnection,
    table: &str,
    extra: &str,
    value: &str,
) -> StoreResult<Vec<String>> {
    let v = fold(value);
    let like = like_escape(&v);
    let sql = format!(
        "SELECT id FROM {table} WHERE ({extra}) AND (id = ?1 OR name_fold = ?2 OR name_fold LIKE ?3 ESCAPE '\\' OR name_fold LIKE ?4 ESCAPE '\\' OR aliases_fold LIKE ?5 ESCAPE '\\')"
    );
    Ok(sqlx::query_scalar(::sqlx::AssertSqlSafe(sql.clone()))
        .bind(value)
        .bind(&v)
        .bind(format!("{like}%"))
        .bind(format!("% {like}%"))
        .bind(format!("%{like}%"))
        .fetch_all(&mut *conn)
        .await?)
}

async fn people_with_firms(
    conn: &mut SqliteConnection,
    ids: Vec<String>,
) -> StoreResult<Vec<String>> {
    if ids.is_empty() {
        return Ok(ids);
    }
    let sql = format!(
        "SELECT firm_id FROM firm_members WHERE person_id IN ({})",
        placeholders(ids.len())
    );
    let mut q = sqlx::query_scalar::<_, String>(::sqlx::AssertSqlSafe(sql.clone()));
    for id in &ids {
        q = q.bind(id);
    }
    let firms = q.fetch_all(&mut *conn).await?;
    let mut out = ids;
    for f in firms {
        if !out.contains(&f) {
            out.push(f);
        }
    }
    Ok(out)
}

async fn resolve_clause(conn: &mut SqliteConnection, c: &Clause) -> StoreResult<Resolved> {
    let kind = match &c.predicate {
        Predicate::Text { text, prefix } => {
            let mut named = tag_ids_for(conn, None, text).await?;
            // Also tags that carry the word in their name or an alias: "arch" names
            // "Ornamental arch" as well as "Arch".
            let word = fold(text);
            if !word.is_empty() && !word.contains(' ') {
                let more: Vec<String> = sqlx::query_scalar(
                    "SELECT id FROM tags WHERE (' ' || name_fold || ' ') LIKE ?1 ESCAPE '\\'
                        OR (' ' || replace(aliases_fold, ' | ', ' ') || ' ') LIKE ?1 ESCAPE '\\'",
                )
                .bind(format!("% {} %", like_escape(&word)))
                .fetch_all(&mut *conn)
                .await?;
                named.extend(more);
            }
            let mut box_tags = expand_tags(conn, &named).await?;
            if !box_tags.is_empty() {
                let sql = format!(
                    "SELECT EXISTS (SELECT 1 FROM region_tags WHERE tag_id IN ({}))",
                    placeholders(box_tags.len())
                );
                let mut q = sqlx::query_scalar::<_, i64>(::sqlx::AssertSqlSafe(sql.clone()));
                for id in &box_tags {
                    q = q.bind(id);
                }
                if q.fetch_one(&mut *conn).await? == 0 {
                    box_tags.clear();
                }
            }
            RKind::Text {
                expr: fts::match_expr(text, *prefix),
                box_tags,
            }
        }
        Predicate::Tag { facet, values } => {
            let mut ids = Vec::new();
            for v in values {
                ids.extend(tag_ids_for(conn, facet.as_deref(), v).await?);
            }
            RKind::Tags(expand_tags(conn, &ids).await?)
        }
        Predicate::Entity { entity, values } => {
            let mut ids = Vec::new();
            match entity {
                EntityField::Architect | EntityField::Photographer => {
                    for v in values {
                        ids.extend(names(conn, "people", "1", v).await?);
                    }
                    if *entity == EntityField::Architect {
                        RKind::Architects(people_with_firms(conn, ids).await?)
                    } else {
                        RKind::Photographers(ids)
                    }
                }
                EntityField::Building => {
                    for v in values {
                        ids.extend(names(conn, "projects", "1", v).await?);
                    }
                    RKind::Buildings(ids)
                }
                EntityField::Kind => RKind::Kinds(
                    values
                        .iter()
                        .map(|v| archilog_core::model::work_kind(Some(v)))
                        .collect(),
                ),
                EntityField::City | EntityField::Country => {
                    let folds: Vec<String> = values.iter().map(|v| fold(v)).collect();
                    let mut tag_ids = Vec::new();
                    for v in values {
                        tag_ids.extend(tag_ids_for(conn, Some("locations"), v).await?);
                    }
                    RKind::Place {
                        col: if *entity == EntityField::City {
                            "p.city_fold"
                        } else {
                            "p.country_fold"
                        },
                        folds,
                        tag_ids: expand_tags(conn, &tag_ids).await?,
                    }
                }
                // A state is only ever a work's: location tags have no states.
                EntityField::Museum => RKind::Place {
                    col: "p.held_at_fold",
                    folds: values.iter().map(|v| fold(v)).collect(),
                    tag_ids: vec![],
                },
                EntityField::State => RKind::Place {
                    col: "p.region",
                    folds: values.iter().map(|v| v.trim().to_string()).collect(),
                    tag_ids: vec![],
                },
            }
        }
        Predicate::Area {
            south,
            west,
            north,
            east,
        } => RKind::Area(*south, *west, *north, *east),
        Predicate::Year { from, to } => RKind::Year(*from, *to),
        Predicate::Decade { decades } => RKind::Decades(decades.clone()),
        Predicate::Orientation { values } => RKind::Orient(values.clone()),
        Predicate::Folder { paths } => RKind::Folder(
            paths
                .iter()
                .map(|p| {
                    let mut p = p.replace('/', "\\").to_lowercase();
                    while p.ends_with('\\') {
                        p.pop();
                    }
                    // An escaped backslash (the folder separator), then the wildcard.
                    format!("{}\\\\%", like_escape(&p))
                })
                .collect(),
        ),
        Predicate::Collection { names: ns } => {
            let mut ids = Vec::new();
            for n in ns {
                let v = fold(n);
                let r: Vec<String> = sqlx::query_scalar(
                    "SELECT id FROM collections WHERE id = ?1 OR name_fold = ?2 OR name_fold LIKE ?3 ESCAPE '\\'",
                )
                .bind(n)
                .bind(&v)
                .bind(format!("{}%", like_escape(&v)))
                .fetch_all(&mut *conn)
                .await?;
                ids.extend(r);
            }
            RKind::Collections(ids)
        }
        Predicate::Status { values } => {
            RKind::Status(values.iter().map(|s| s.as_str().to_string()).collect())
        }
        Predicate::Has { what } => RKind::Has(*what),
        Predicate::Is { what } => RKind::Is(*what),
        Predicate::NeedsReview => RKind::NeedsReview,
    };
    Ok(Resolved {
        negated: c.negated,
        kind,
    })
}

async fn resolve_query(conn: &mut SqliteConnection, q: &Query) -> StoreResult<Vec<Resolved>> {
    let mut out = Vec::with_capacity(q.clauses.len());
    for c in &q.clauses {
        out.push(resolve_clause(conn, c).await?);
    }
    Ok(out)
}

/// Parse and resolve query text against this library's facets.
pub async fn compile_text(conn: &mut SqliteConnection, text: &str) -> StoreResult<Query> {
    let facets = db_facets(conn).await?;
    Ok(archilog_core::query::compile(text, &facets)?)
}

pub fn compile_builtin(text: &str) -> Result<Query, QueryError> {
    archilog_core::query::compile(text, &BuiltinFacets)
}

// ---------------------------------------------------------------------------------------------
// Predicate SQL
// ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scope {
    /// Image-level. `via_boxes`: tag clauses also match through the image's boxes.
    Image { via_boxes: bool },
    /// Box-level (alias `r`, its image `a`): tag clauses match the box's own tags or the
    /// image's direct and building tags (a box inherits from its image).
    Region,
}

/// Who a work is by (`CreditRole::AUTHORS`): architects, artists, designers.
const ARCHITECT_ROLES: &str = "('architect','design_architect','associate_architect','project_architect','landscape_architect','interior_designer','artist','designer')";
const BUILDING_YEAR: &str = "coalesce(p.year_end, p.year_start)";

fn tags_sql(ids: &[String], scope: Scope) -> Sql {
    if ids.is_empty() {
        return Sql::raw("0");
    }
    // Set form, starting from the tag: the images carrying it directly, through their building,
    // or (image scope) through a box. SQLite builds each set once per statement, so a filter
    // costs the size of the set, not a probe per image (seconds at 100k images otherwise).
    let mut s = Sql::raw("(a.id IN (SELECT x.asset_id FROM asset_tags x WHERE x.tag_id IN ");
    s.ids_in(ids);
    s.push(" UNION SELECT ap.asset_id FROM project_tags pt JOIN asset_projects ap ON ap.project_id = pt.project_id WHERE pt.tag_id IN ");
    s.ids_in(ids);
    match scope {
        Scope::Image { via_boxes: true } => {
            s.push(" UNION SELECT r2.asset_id FROM region_tags rt JOIN regions r2 ON r2.id = rt.region_id WHERE rt.tag_id IN ");
            s.ids_in(ids);
            s.push(")");
        }
        Scope::Region => {
            s.push(") OR r.id IN (SELECT rt.region_id FROM region_tags rt WHERE rt.tag_id IN ");
            s.ids_in(ids);
            s.push(")");
        }
        Scope::Image { via_boxes: false } => s.push(")"),
    }
    s.push(")");
    s
}

fn own_region_tags_sql(ids: &[String]) -> Sql {
    if ids.is_empty() {
        return Sql::raw("0");
    }
    let mut s = Sql::raw(
        "EXISTS (SELECT 1 FROM region_tags rt WHERE rt.region_id = r.id AND rt.tag_id IN ",
    );
    s.ids_in(ids);
    s.push(")");
    s
}

fn exists_project(cond: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id AND {cond})"
    )
}

fn clause_sql(r: &Resolved, scope: Scope) -> Sql {
    // Negated tag clauses always look through boxes: "not beam" excludes images with beam boxes.
    let scope = match (r.negated, scope) {
        (true, Scope::Image { .. }) => Scope::Image { via_boxes: true },
        (_, s) => s,
    };
    let mut s = match &r.kind {
        RKind::Text { expr, box_tags } => {
            let mut s =
                Sql::raw("a.id IN (SELECT asset_id FROM assets_fts WHERE assets_fts MATCH ");
            s.text(expr.clone());
            s.push(")");
            // The text names a tag that boxes carry, and the boxes are shown as snips: an image
            // whose only match is such a box steps aside for it. It still shows when it carries
            // the tag itself (directly or through its building).
            if !box_tags.is_empty() && matches!(scope, Scope::Image { via_boxes: false }) {
                let mut t = Sql::raw("((");
                t.append(s);
                t.push(" AND NOT EXISTS (SELECT 1 FROM regions rx JOIN region_tags rtx ON rtx.region_id = rx.id WHERE rx.asset_id = a.id AND rtx.tag_id IN ");
                t.ids_in(box_tags);
                t.push(")) OR ");
                t.append(tags_sql(box_tags, Scope::Image { via_boxes: false }));
                t.push(")");
                t
            } else {
                s
            }
        }
        RKind::Tags(ids) => tags_sql(ids, scope),
        RKind::Architects(ids) => {
            if ids.is_empty() {
                Sql::raw("0")
            } else {
                let mut s = Sql::raw(format!(
                    "EXISTS (SELECT 1 FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id WHERE ap.asset_id = a.id AND pc.role IN {ARCHITECT_ROLES} AND pc.person_id IN "
                ));
                s.ids_in(ids);
                s.push(")");
                s
            }
        }
        RKind::Buildings(ids) => {
            if ids.is_empty() {
                Sql::raw("0")
            } else {
                let mut s = Sql::raw(
                    "EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id AND ap.project_id IN ",
                );
                s.ids_in(ids);
                s.push(")");
                s
            }
        }
        RKind::Kinds(kinds) => {
            if kinds.is_empty() {
                Sql::raw("0")
            } else {
                let mut s = Sql::raw(
                    "EXISTS (SELECT 1 FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id AND p.kind IN ",
                );
                s.ids_in(kinds);
                s.push(")");
                s
            }
        }
        RKind::Photographers(ids) => {
            if ids.is_empty() {
                Sql::raw("0")
            } else {
                let mut s = Sql::raw(
                    "EXISTS (SELECT 1 FROM asset_credits ac WHERE ac.asset_id = a.id AND ac.role = 'photographer' AND ac.person_id IN ",
                );
                s.ids_in(ids);
                s.push(")");
                s
            }
        }
        RKind::Place {
            col,
            folds,
            tag_ids,
        } => {
            // The state is stored as typed: compared without regard to case (ASCII, as LIKE is).
            let cmp = if *col == "p.region" {
                " COLLATE NOCASE"
            } else {
                ""
            };
            let mut s = Sql::raw("(");
            let mut first = true;
            for f in folds {
                if !first {
                    s.push(" OR ");
                }
                first = false;
                s.push(&exists_project(&format!(
                    "({col} = ?{cmp} OR {col} LIKE ? ESCAPE '\\')"
                )));
                s.p.push(P::T(f.clone()));
                s.p.push(P::T(format!("{}%", like_escape(f))));
            }
            if !tag_ids.is_empty() {
                if !first {
                    s.push(" OR ");
                }
                first = false;
                s.push(
                    "EXISTS (SELECT 1 FROM asset_tags x WHERE x.asset_id = a.id AND x.tag_id IN ",
                );
                s.ids_in(tag_ids);
                s.push(")");
            }
            if first {
                s.push("0");
            }
            s.push(")");
            s
        }
        RKind::Area(south, west, north, east) => {
            // In millionths of a degree, like the predicate; across the date line when west > east.
            let lon = if west <= east {
                "p.lon * 1000000 BETWEEN ? AND ?"
            } else {
                "(p.lon * 1000000 >= ? OR p.lon * 1000000 <= ?)"
            };
            let mut s = Sql::raw(exists_project(&format!(
                "p.lat IS NOT NULL AND p.lon IS NOT NULL AND p.lat * 1000000 BETWEEN ? AND ? AND {lon}"
            )));
            for v in [south, north, west, east] {
                s.p.push(P::I(*v));
            }
            s
        }
        RKind::Year(from, to) => {
            let mut s = Sql::raw(exists_project(&format!(
                "{BUILDING_YEAR} IS NOT NULL AND {BUILDING_YEAR} >= ? AND {BUILDING_YEAR} <= ?"
            )));
            s.p.push(P::I(from.map(i64::from).unwrap_or(i64::MIN)));
            s.p.push(P::I(to.map(i64::from).unwrap_or(i64::MAX)));
            s
        }
        RKind::Decades(ds) => {
            let list = ds
                .iter()
                .map(|d| d.to_string())
                .collect::<Vec<_>>()
                .join(",");
            Sql::raw(exists_project(&format!(
                "{BUILDING_YEAR} IS NOT NULL AND ({BUILDING_YEAR} / 10) * 10 IN ({list})"
            )))
        }
        RKind::Orient(os) => {
            let parts: Vec<&str> = os
                .iter()
                .map(|o| match o {
                    Orientation::Panorama => "(a.width >= 2 * a.height AND a.height > 0)",
                    Orientation::Square => "(abs(a.width - a.height) <= 0.05 * a.height)",
                    Orientation::Landscape => {
                        "(a.width > a.height AND a.width < 2 * a.height AND abs(a.width - a.height) > 0.05 * a.height)"
                    }
                    Orientation::Portrait => {
                        "(a.width < a.height AND abs(a.width - a.height) > 0.05 * a.height)"
                    }
                })
                .collect();
            Sql::raw(format!("({})", parts.join(" OR ")))
        }
        RKind::Folder(patterns) => {
            let mut s = Sql::raw("(");
            for (i, pat) in patterns.iter().enumerate() {
                if i > 0 {
                    s.push(" OR ");
                }
                s.push("EXISTS (SELECT 1 FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = a.id AND (ro.path_lower || '\\' || f.rel_path_lower) LIKE ");
                s.text(pat.clone());
                s.push(" ESCAPE '\\')");
            }
            if patterns.is_empty() {
                s.push("0");
            }
            s.push(")");
            s
        }
        RKind::Collections(ids) => {
            if ids.is_empty() {
                Sql::raw("0")
            } else {
                let mut s = Sql::raw(
                    "(EXISTS (SELECT 1 FROM collection_items ci WHERE ci.asset_id = a.id AND ci.collection_id IN ",
                );
                s.ids_in(ids);
                s.push(") OR EXISTS (SELECT 1 FROM collection_items ci JOIN regions r3 ON r3.id = ci.region_id WHERE r3.asset_id = a.id AND ci.collection_id IN ");
                s.ids_in(ids);
                s.push("))");
                s
            }
        }
        RKind::Status(values) => {
            let mut s = Sql::raw(
                "EXISTS (SELECT 1 FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id AND p.status IN ",
            );
            s.ids_in(values);
            s.push(")");
            s
        }
        RKind::Has(w) => Sql::raw(match w {
            HasWhat::Boxes => "EXISTS (SELECT 1 FROM regions r4 WHERE r4.asset_id = a.id)",
            HasWhat::Building => {
                "EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id)"
            }
            HasWhat::Tags => "EXISTS (SELECT 1 FROM asset_tags x WHERE x.asset_id = a.id)",
            HasWhat::Note => "(a.note IS NOT NULL AND a.note <> '')",
            HasWhat::Gps => "(a.gps_lat IS NOT NULL AND a.gps_lon IS NOT NULL)",
        }),
        // An element is sorted once it says which one (D-163). A suggestion of Claude's waits
        // here for a yes or a no, also on an image that has tags (D-170).
        RKind::Is(IsWhat::Untagged) => Sql::raw(format!(
            "((NOT EXISTS (SELECT 1 FROM asset_projects ap WHERE ap.asset_id = a.id) AND (NOT EXISTS (SELECT 1 FROM asset_tags x WHERE x.asset_id = a.id) OR (a.anonymous = 1 AND NOT EXISTS (SELECT 1 FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id WHERE x.asset_id = a.id AND f.key = 'elements')))) OR {})",
            crate::identify::SUGGESTED
        )),
        RKind::Is(w) => Sql::raw(match w {
            IsWhat::Favorite => "a.favorite = 1",
            IsWhat::Art => "a.domain = 'art'",
            IsWhat::Architecture => "a.domain = 'architecture'",
            IsWhat::Suggested => crate::identify::SUGGESTED,
            IsWhat::Identified => {
                "EXISTS (SELECT 1 FROM identifications i JOIN asset_projects ap ON ap.asset_id = i.asset_id WHERE i.asset_id = a.id AND i.status = 'applied')"
            }
            IsWhat::Untagged => unreachable!("handled above"),
            IsWhat::Missing => {
                "(EXISTS (SELECT 1 FROM files f WHERE f.asset_id = a.id) AND NOT EXISTS (SELECT 1 FROM files f WHERE f.asset_id = a.id AND f.status <> 'missing'))"
            }
            IsWhat::Cloud => {
                "EXISTS (SELECT 1 FROM files f WHERE f.asset_id = a.id AND f.status = 'cloud_only')"
            }
            IsWhat::Duplicate => "(SELECT COUNT(*) FROM files f WHERE f.asset_id = a.id) > 1",
            IsWhat::Offline => {
                "EXISTS (SELECT 1 FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = a.id AND ro.status = 'offline')"
            }
            IsWhat::Anonymous => "a.anonymous = 1",
            IsWhat::Prominent => {
                "EXISTS (SELECT 1 FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id AND p.prominent = 1)"
            }
        }),
        RKind::NeedsReview => Sql::raw(
            "(a.needs_review = 1 OR EXISTS (SELECT 1 FROM regions r5 WHERE r5.asset_id = a.id AND r5.needs_review = 1))",
        ),
    };
    if r.negated {
        let mut n = Sql::raw("NOT (");
        n.append(std::mem::take(&mut s));
        n.push(")");
        n
    } else {
        s
    }
}

fn where_sql(clauses: &[Resolved], scope: Scope, domain: Option<Domain>) -> Sql {
    let mut s = Sql::raw(match domain {
        None => "1",
        Some(Domain::Art) => "a.domain = 'art'",
        Some(Domain::Architecture) => "a.domain = 'architecture'",
    });
    for c in clauses {
        s.push(" AND ");
        s.append(clause_sql(c, scope));
    }
    s
}

/// The "driving" condition for snips: a box's OWN tags satisfy at least one positive tag clause,
/// or one positive text clause that names a tag boxes carry.
fn driving_sql(clauses: &[Resolved]) -> Option<Sql> {
    let positive: Vec<&Vec<String>> = clauses
        .iter()
        .filter(|c| !c.negated)
        .filter_map(|c| match &c.kind {
            RKind::Tags(ids) => Some(ids),
            RKind::Text { box_tags, .. } if !box_tags.is_empty() => Some(box_tags),
            _ => None,
        })
        .collect();
    if positive.is_empty() {
        return None;
    }
    let mut s = Sql::raw("(");
    for (i, ids) in positive.iter().enumerate() {
        if i > 0 {
            s.push(" OR ");
        }
        s.append(own_region_tags_sql(ids));
    }
    s.push(")");
    Some(s)
}

fn sort_expr(key: SortKey, seed: u32) -> String {
    match key {
        SortKey::Added => "a.added_at".into(),
        SortKey::Taken => "a.taken_at".into(),
        SortKey::BuildingYear => format!(
            "(SELECT {BUILDING_YEAR} FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1)"
        ),
        SortKey::BuildingName => "(SELECT p.name_fold FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1)".into(),
        SortKey::Architect => format!(
            "(SELECT lower(pe.sort_name) FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id JOIN people pe ON pe.id = pc.person_id WHERE ap.asset_id = a.id AND pc.role IN {ARCHITECT_ROLES} ORDER BY ap.is_primary DESC, pc.sort_order LIMIT 1)"
        ),
        SortKey::FileName => "a.sort_file_name".into(),
        SortKey::Folder => "(a.sort_folder || char(1) || a.sort_file_name)".into(),
        SortKey::Random => format!("((a.rowid * 2654435761 + {seed}) % 4294967296)"),
    }
}

/// Natural direction: newest first for dates, A to Z for names, oldest first for years.
fn natural_desc(key: SortKey) -> bool {
    matches!(key, SortKey::Added | SortKey::Taken)
}

/// The element a set of tag rows (`{table}` of `{owner}` = `{id}`) is grouped under: the tag right
/// under its group, or the group itself when that is what was tagged.
fn element_group(table: &str, owner: &str, id: &str) -> String {
    format!(
        "(SELECT coalesce(lvl.name, g.name) FROM {table} x
           JOIN tag_closure tc ON tc.descendant_id = x.tag_id
           JOIN tags g ON g.id = tc.ancestor_id AND g.parent_id IS NULL
           JOIN facets f ON f.id = g.facet_id AND f.key = 'elements'
           LEFT JOIN tag_closure tl ON tl.descendant_id = x.tag_id
           LEFT JOIN tags lvl ON lvl.id = tl.ancestor_id AND lvl.parent_id = g.id
         WHERE x.{owner} = {id}
         ORDER BY g.sort_order, lvl.sort_order IS NULL, lvl.sort_order, lvl.name
         LIMIT 1)"
    )
}

/// The group of a snip row, where it differs from its image's.
fn region_group_expr(g: GroupBy) -> String {
    match g {
        GroupBy::Element => element_group("region_tags", "region_id", "r.id"),
        other => group_expr(other),
    }
}

fn group_expr(g: GroupBy) -> String {
    match g {
        GroupBy::Element => element_group("asset_tags", "asset_id", "a.id"),
        GroupBy::None => "NULL".into(),
        // Images of no named work are a group of their own, apart from those not sorted yet (D-154).
        GroupBy::Building => format!(
            "coalesce((SELECT p.name FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1), CASE WHEN a.anonymous = 1 THEN '{ANONYMOUS_GROUP}' END)"
        ),
        GroupBy::Architect => format!(
            "(SELECT pe.name FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id JOIN people pe ON pe.id = pc.person_id WHERE ap.asset_id = a.id AND pc.role IN {ARCHITECT_ROLES} ORDER BY ap.is_primary DESC, pc.sort_order LIMIT 1)"
        ),
        GroupBy::Folder => "nullif(a.sort_folder, '')".into(),
        GroupBy::Decade => format!(
            "(SELECT ({BUILDING_YEAR} / 10) * 10 FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1)"
        ),
    }
}

type Row = (
    String,
    String,
    String,
    i64,
    i64,
    f64,
    f64,
    f64,
    f64,
    Option<String>,
    Option<String>,
);

impl Store {
    /// Run a search.
    pub async fn search(&self, req: &SearchRequest) -> StoreResult<SearchResult> {
        let mut conn = self.pool.acquire().await?;
        // The whole library (the home view) is reused until the library changes.
        if req.query.trim().is_empty() {
            let key = serde_json::to_string(req).unwrap_or_default();
            let version = library_version(&mut conn).await?;
            if let Some((k, hit)) = self.search_cache.lock().as_ref()
                && *k == format!("{key}@{version}")
            {
                return Ok(hit.clone());
            }
            let query = compile_text(&mut conn, "").await?;
            let fresh = run_search(&mut conn, &query, req).await?;
            *self.search_cache.lock() = Some((format!("{key}@{version}"), fresh.clone()));
            return Ok(fresh);
        }
        let query = compile_text(&mut conn, &req.query).await?;
        run_search(&mut conn, &query, req).await
    }

    /// Facet counts for the images matching a query text.
    pub async fn facet_counts(
        &self,
        query_text: &str,
        domain: Option<Domain>,
        limit: u32,
    ) -> StoreResult<Vec<FacetCounts>> {
        let mut conn = self.pool.acquire().await?;
        if query_text.trim().is_empty() {
            let key = format!("facets:{limit}:{domain:?}");
            return self
                .cached_counts(&mut conn, &key, async |c| {
                    let query = compile_text(c, "").await?;
                    facet_counts(c, &query, domain, limit).await
                })
                .await;
        }
        let query = compile_text(&mut conn, query_text).await?;
        facet_counts(&mut conn, &query, domain, limit).await
    }

    /// Whole-library counts, recomputed only when the library changed: any metadata change
    /// bumps change_seq; file status and root status cover missing and offline images.
    async fn cached_counts<F>(
        &self,
        conn: &mut SqliteConnection,
        key: &str,
        compute: F,
    ) -> StoreResult<Vec<FacetCounts>>
    where
        F: AsyncFnOnce(&mut SqliteConnection) -> StoreResult<Vec<FacetCounts>>,
    {
        let version = library_version(conn).await?;
        if let Some((v, hit)) = self.counts_cache.lock().get(key)
            && *v == version
        {
            return Ok(hit.clone());
        }
        let fresh = compute(conn).await?;
        self.counts_cache
            .lock()
            .insert(key.to_string(), (version, fresh.clone()));
        Ok(fresh)
    }
}

pub async fn run_search(
    conn: &mut SqliteConnection,
    query: &Query,
    req: &SearchRequest,
) -> StoreResult<SearchResult> {
    let clauses = resolve_query(conn, query).await?;
    let driving = if req.mode == ResultMode::FullImages {
        None
    } else {
        driving_sql(&clauses)
    };
    let snips_active = driving.is_some();

    let sort = sort_expr(req.sort, req.seed);
    let grp = group_expr(req.group);
    let region_grp = region_group_expr(req.group);
    // Grouped by work, the image chosen as a work's title image leads its group, so it is the
    // cover and the first in the tray (D-144). Snips are never a title image.
    let hero = if req.group == GroupBy::Building {
        "coalesce((SELECT p.hero_asset_id = a.id FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1), 0)"
    } else {
        "0"
    };

    let mut sql = Sql::raw("SELECT kind, id, asset_id, aw, ah, rx, ry, rw, rh, grp, crop FROM (");
    let want_images = !(snips_active && req.mode == ResultMode::SnipsOnly);
    if want_images {
        let scope = Scope::Image {
            via_boxes: !snips_active,
        };
        sql.push(&format!(
            "SELECT 'a' AS kind, a.id AS id, a.id AS asset_id, a.width AS aw, a.height AS ah, 0.0 AS rx, 0.0 AS ry, 1.0 AS rw, 1.0 AS rh, 0 AS z, {grp} AS grp, {sort} AS s, {hero} AS hero, a.crop AS crop FROM assets a WHERE "
        ));
        sql.append(where_sql(&clauses, scope, req.domain));
        if req.mode == ResultMode::Details {
            sql.push(" AND a.anonymous = 1");
        }
    }
    if let Some(drive) = driving {
        if want_images {
            sql.push(" UNION ALL ");
        }
        sql.push(&format!(
            "SELECT 'r' AS kind, r.id AS id, a.id AS asset_id, a.width AS aw, a.height AS ah, r.x AS rx, r.y AS ry, r.w AS rw, r.h AS rh, r.z_index AS z, {region_grp} AS grp, {sort} AS s, 0 AS hero, NULL AS crop FROM regions r JOIN assets a ON a.id = r.asset_id WHERE "
        ));
        sql.append(drive);
        sql.push(" AND ");
        sql.append(where_sql(&clauses, Scope::Region, req.domain));
    }
    let desc = natural_desc(req.sort) != req.reverse;
    let dir = if desc { "DESC" } else { "ASC" };
    // Grouped by work, a work's images stay together and the works follow the sort: the work
    // whose leading image sorts first comes first (the newest addition, the earliest year).
    // Images with no work are one group, placed the same way. Other groupings go by their label.
    let lead = if req.group == GroupBy::Building {
        let best = if desc { "max" } else { "min" };
        format!(
            "{best}(s) OVER (PARTITION BY grp) IS NULL, {best}(s) OVER (PARTITION BY grp) {dir}, "
        )
    } else {
        String::new()
    };
    sql.push(&format!(
        ") ORDER BY {lead}grp IS NULL, grp, hero DESC, s IS NULL, s {dir}, asset_id, kind, z"
    ));

    let rows: Vec<Row> = bind_all(
        sqlx::query_as::<_, Row>(::sqlx::AssertSqlSafe(sql.s.clone())),
        &sql.p,
    )
    .fetch_all(&mut *conn)
    .await?;

    let mut out = SearchResult {
        snips_active,
        ..Default::default()
    };
    let context = req.padding;
    let mut last_group: Option<Option<String>> = None;
    for (i, (kind, id, asset_id, aw, ah, rx, ry, rw, rh, grp, crop)) in rows.into_iter().enumerate()
    {
        let (w, h) = (aw.max(1) as u32, ah.max(1) as u32);
        let aspect = if kind == "r" {
            out.snip_count += 1;
            out.kinds.push('r');
            NormRect {
                x: rx,
                y: ry,
                w: rw,
                h: rh,
            }
            .context(context, w, h)
            .aspect(w, h)
        } else {
            out.image_count += 1;
            out.kinds.push('a');
            if aw <= 0 || ah <= 0 {
                1.5
            } else if let Some(piece) = crate::read::crop_rect(crop.as_deref()) {
                piece.aspect(w, h)
            } else {
                aw as f64 / ah as f64
            }
        };
        if req.group != GroupBy::None {
            let label = grp.clone().map(|g| {
                if req.group == GroupBy::Decade {
                    format!("{g}s")
                } else {
                    g
                }
            });
            if last_group.as_ref() != Some(&label) {
                out.groups.push(GroupRun {
                    anonymous: req.group == GroupBy::Building
                        && label.as_deref() == Some(ANONYMOUS_GROUP),
                    label: label.clone().unwrap_or_default(),
                    start: i as u32,
                    count: 0,
                });
                last_group = Some(label);
            }
            if let Some(g) = out.groups.last_mut() {
                g.count += 1;
            }
        }
        out.ids.push(id);
        out.asset_ids.push(asset_id);
        out.aspects.push(aspect.clamp(0.05, 20.0) as f32);
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------
// Facet counts
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FacetValueCount {
    /// Tag id, person id, building id, collection id, or a literal value (city, decade, …).
    pub id: String,
    pub label: String,
    /// Query clause that selects this value, e.g. `element:beam` or `building:"therme vals"`.
    pub clause: String,
    pub count: u32,
    /// Parent tag id for hierarchical tag facets.
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FacetCounts {
    pub key: String,
    pub name: String,
    pub values: Vec<FacetValueCount>,
    /// Number of distinct values with a count above zero.
    pub total_values: u32,
}

async fn fill_result_table(
    conn: &mut SqliteConnection,
    query: &Query,
    domain: Option<Domain>,
) -> StoreResult<()> {
    let clauses = resolve_query(conn, query).await?;
    sqlx::query("CREATE TEMP TABLE IF NOT EXISTS res (id TEXT PRIMARY KEY) WITHOUT ROWID")
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM temp.res")
        .execute(&mut *conn)
        .await?;
    let mut sql = Sql::raw("INSERT INTO temp.res (id) SELECT a.id FROM assets a WHERE ");
    sql.append(where_sql(
        &clauses,
        Scope::Image { via_boxes: true },
        domain,
    ));
    bind_exec(sqlx::query(::sqlx::AssertSqlSafe(sql.s.clone())), &sql.p)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

fn tag_clause(field: &str, name: &str) -> String {
    format!("{field}:{}", archilog_core::facets::quote_value(name))
}

/// Facet field name for a tag facet key in query syntax.
pub fn field_for_facet_key(key: &str) -> &str {
    match key {
        "elements" => "element",
        "materiality" => "material",
        "types" => "type",
        "spaces" => "space",
        "media" => "media",
        "styles" => "style",
        "ideas" => "idea",
        "locations" => "location",
        "colors" => "color",
        "subjects" => "subject",
        "movements" => "movement",
        other => other,
    }
}

pub async fn facet_counts(
    conn: &mut SqliteConnection,
    query: &Query,
    domain: Option<Domain>,
    limit: u32,
) -> StoreResult<Vec<FacetCounts>> {
    fill_result_table(conn, query, domain).await?;
    counts_over_res(conn, limit, false).await
}

/// Counts over `temp.res`. With `all_values`, values with a zero count are included too
/// (index menu); otherwise only values present in the results (search sidebar).
pub(crate) async fn counts_over_res(
    conn: &mut SqliteConnection,
    limit: u32,
    all_values: bool,
) -> StoreResult<Vec<FacetCounts>> {
    let limit = if limit == 0 { u32::MAX } else { limit } as usize;
    let mut out = Vec::new();

    // Tag facets: images count once per tag and per ancestor (hierarchy roll-up).
    let facets: Vec<(String, String, String)> =
        sqlx::query_as("SELECT id, key, name FROM facets ORDER BY sort_order, name")
            .fetch_all(&mut *conn)
            .await?;
    let tag_counts: Vec<(String, i64)> = sqlx::query_as(
        "WITH hits AS (
            SELECT x.asset_id AS aid, x.tag_id AS tid FROM asset_tags x JOIN temp.res ON temp.res.id = x.asset_id
            UNION SELECT ap.asset_id, pt.tag_id FROM asset_projects ap JOIN temp.res ON temp.res.id = ap.asset_id JOIN project_tags pt ON pt.project_id = ap.project_id
            UNION SELECT r.asset_id, rt.tag_id FROM regions r JOIN temp.res ON temp.res.id = r.asset_id JOIN region_tags rt ON rt.region_id = r.id
         )
         SELECT tc.ancestor_id, COUNT(DISTINCT h.aid) FROM hits h JOIN tag_closure tc ON tc.descendant_id = h.tid GROUP BY tc.ancestor_id",
    )
    .fetch_all(&mut *conn)
    .await?;
    let counts: HashMap<String, i64> = tag_counts.into_iter().collect();
    let tags: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
        "SELECT id, facet_id, parent_id, name FROM tags WHERE hidden = 0 ORDER BY sort_order, name_fold",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut by_facet: BTreeMap<&str, Vec<FacetValueCount>> = BTreeMap::new();
    for (id, facet_id, parent_id, name) in &tags {
        let c = counts.get(id).copied().unwrap_or(0);
        if c == 0 && !all_values {
            continue;
        }
        by_facet
            .entry(facet_id.as_str())
            .or_default()
            .push(FacetValueCount {
                id: id.clone(),
                label: name.clone(),
                clause: String::new(),
                count: c as u32,
                parent_id: parent_id.clone(),
            });
    }
    for (fid, key, name) in &facets {
        let field = field_for_facet_key(key);
        let mut values = by_facet.remove(fid.as_str()).unwrap_or_default();
        for v in &mut values {
            v.clause = tag_clause(field, &v.label);
        }
        out.push(finish(key, name, values, limit, all_values));
    }

    // Entity facets
    let architects: Vec<(String, String, i64)> = sqlx::query_as(sqlf!(
        "SELECT pe.id, pe.name, coalesce(c.n, 0) FROM people pe
         LEFT JOIN (SELECT pc.person_id AS pid, COUNT(DISTINCT ap.asset_id) AS n FROM temp.res
                    JOIN asset_projects ap ON ap.asset_id = temp.res.id
                    JOIN project_credits pc ON pc.project_id = ap.project_id AND pc.role IN {ARCHITECT_ROLES}
                    GROUP BY pc.person_id) c ON c.pid = pe.id
         WHERE EXISTS (SELECT 1 FROM project_credits pc WHERE pc.person_id = pe.id AND pc.role IN {ARCHITECT_ROLES})
            OR pe.professions LIKE '%architect%'
         ORDER BY pe.sort_name"
    ))
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Architects,
        architects,
        limit,
        all_values,
    ));

    let photographers: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT pe.id, pe.name, coalesce(c.n, 0) FROM people pe
         LEFT JOIN (SELECT ac.person_id AS pid, COUNT(DISTINCT ac.asset_id) AS n FROM temp.res
                    JOIN asset_credits ac ON ac.asset_id = temp.res.id AND ac.role = 'photographer'
                    GROUP BY ac.person_id) c ON c.pid = pe.id
         WHERE EXISTS (SELECT 1 FROM asset_credits ac WHERE ac.person_id = pe.id AND ac.role = 'photographer')
            OR pe.professions LIKE '%photographer%'
         ORDER BY pe.sort_name",
    )
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Photographers,
        photographers,
        limit,
        all_values,
    ));

    let buildings: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT p.id, p.name, coalesce(c.n, 0) FROM projects p
         LEFT JOIN (SELECT ap.project_id AS pid, COUNT(DISTINCT ap.asset_id) AS n FROM temp.res
                    JOIN asset_projects ap ON ap.asset_id = temp.res.id
                    GROUP BY ap.project_id) c ON c.pid = p.id
         ORDER BY p.name_fold",
    )
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Buildings,
        buildings,
        limit,
        all_values,
    ));

    // Kinds of work: the label is the kind with a capital (they are stored lowercase).
    let kinds: Vec<(String, i64)> = sqlx::query_as(
        "SELECT k.kind, coalesce(c.n, 0) FROM (SELECT DISTINCT kind FROM projects) k
         LEFT JOIN (SELECT p.kind AS kind, COUNT(DISTINCT ap.asset_id) AS n FROM temp.res
                    JOIN asset_projects ap ON ap.asset_id = temp.res.id
                    JOIN projects p ON p.id = ap.project_id
                    GROUP BY p.kind) c ON c.kind = k.kind
         ORDER BY k.kind",
    )
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Kinds,
        kinds
            .into_iter()
            .map(|(k, n)| {
                let mut label = k.clone();
                if let Some(first) = label.get(0..1) {
                    let upper = first.to_uppercase();
                    label.replace_range(0..1, &upper);
                }
                (k, label, n)
            })
            .collect(),
        limit,
        all_values,
    ));

    for (facet, col, fold_col) in [
        (FixedFacet::Cities, "city", "city_fold"),
        (FixedFacet::Countries, "country", "country_fold"),
    ] {
        let rows: Vec<(String, String, i64)> = sqlx::query_as(sqlf!(
            "SELECT a.k, a.label, coalesce(c.n, 0) FROM
               (SELECT p.{fold_col} AS k, min(p.{col}) AS label FROM projects p
                WHERE p.{fold_col} IS NOT NULL AND p.{fold_col} <> '' GROUP BY p.{fold_col}) a
             LEFT JOIN (SELECT p.{fold_col} AS k, COUNT(DISTINCT ap.asset_id) AS n FROM temp.res
                        JOIN asset_projects ap ON ap.asset_id = temp.res.id
                        JOIN projects p ON p.id = ap.project_id
                        GROUP BY p.{fold_col}) c ON c.k = a.k
             ORDER BY a.k"
        ))
        .fetch_all(&mut *conn)
        .await?;
        out.push(entity_counts(facet, rows, limit, all_values));
    }
    out.push(place_counts(conn, all_values).await?);

    let collections: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT c.id, c.name, COUNT(DISTINCT temp.res.id) FROM collections c
         LEFT JOIN collection_items ci ON ci.collection_id = c.id
         LEFT JOIN regions r ON r.id = ci.region_id
         LEFT JOIN temp.res ON temp.res.id = coalesce(ci.asset_id, r.asset_id)
         GROUP BY c.id ORDER BY c.sort_order, c.name_fold",
    )
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Collections,
        collections,
        limit,
        all_values,
    ));

    let museums: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT p.held_at_fold, min(p.held_at), COUNT(DISTINCT temp.res.id) FROM projects p
         LEFT JOIN asset_projects ap ON ap.project_id = p.id
         LEFT JOIN temp.res ON temp.res.id = ap.asset_id
         WHERE p.held_at_fold IS NOT NULL AND p.held_at_fold <> ''
         GROUP BY p.held_at_fold ORDER BY p.held_at_fold",
    )
    .fetch_all(&mut *conn)
    .await?;
    out.push(entity_counts(
        FixedFacet::Museums,
        museums,
        limit,
        all_values,
    ));

    // Derived facets
    let decades: Vec<(i64, i64)> = sqlx::query_as(sqlf!(
        "SELECT ({BUILDING_YEAR} / 10) * 10 AS d, COUNT(DISTINCT temp.res.id) FROM temp.res
         JOIN asset_projects ap ON ap.asset_id = temp.res.id JOIN projects p ON p.id = ap.project_id
         WHERE {BUILDING_YEAR} IS NOT NULL GROUP BY d ORDER BY d"
    ))
    .fetch_all(&mut *conn)
    .await?;
    let values = decades
        .into_iter()
        .map(|(d, c)| FacetValueCount {
            id: d.to_string(),
            label: format!("{}s", decade_of(d as i32)),
            clause: format!("decade:{d}s"),
            count: c as u32,
            parent_id: None,
        })
        .collect();
    out.push(finish(
        FixedFacet::Decade.key(),
        FixedFacet::Decade.name(),
        values,
        limit,
        false,
    ));

    let orient: (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT
           coalesce(sum(a.width >= 2 * a.height AND a.height > 0), 0),
           coalesce(sum(abs(a.width - a.height) <= 0.05 * a.height), 0),
           coalesce(sum(a.width > a.height AND a.width < 2 * a.height AND abs(a.width - a.height) > 0.05 * a.height), 0),
           coalesce(sum(a.width < a.height AND abs(a.width - a.height) > 0.05 * a.height), 0)
         FROM assets a JOIN temp.res ON temp.res.id = a.id",
    )
    .fetch_one(&mut *conn)
    .await?;
    let values = [
        ("landscape", "Landscape", orient.2),
        ("portrait", "Portrait", orient.3),
        ("square", "Square", orient.1),
        ("panorama", "Panorama", orient.0),
    ]
    .into_iter()
    .filter(|(_, _, c)| *c > 0)
    .map(|(k, l, c)| FacetValueCount {
        id: k.into(),
        label: l.into(),
        clause: format!("orientation:{k}"),
        count: c as u32,
        parent_id: None,
    })
    .collect();
    out.push(finish(
        FixedFacet::Orientation.key(),
        FixedFacet::Orientation.name(),
        values,
        limit,
        false,
    ));

    let boxes: (i64, i64) = sqlx::query_as(
        "SELECT coalesce(sum(EXISTS (SELECT 1 FROM regions r WHERE r.asset_id = temp.res.id)), 0),
                coalesce(sum(NOT EXISTS (SELECT 1 FROM regions r WHERE r.asset_id = temp.res.id)), 0)
         FROM temp.res",
    )
    .fetch_one(&mut *conn)
    .await?;
    let values = [
        ("yes", "With snips", "has:snips", boxes.0),
        ("no", "Without snips", "-has:snips", boxes.1),
    ]
    .into_iter()
    .filter(|v| v.3 > 0)
    .map(|(k, l, q, c)| FacetValueCount {
        id: k.into(),
        label: l.into(),
        clause: q.into(),
        count: c as u32,
        parent_id: None,
    })
    .collect();
    out.push(finish(
        FixedFacet::HasBoxes.key(),
        FixedFacet::HasBoxes.name(),
        values,
        limit,
        false,
    ));

    let status: Vec<(String, i64)> = sqlx::query_as(
        "SELECT p.status, COUNT(DISTINCT temp.res.id) FROM temp.res
         JOIN asset_projects ap ON ap.asset_id = temp.res.id JOIN projects p ON p.id = ap.project_id
         WHERE p.status IS NOT NULL GROUP BY p.status ORDER BY 2 DESC",
    )
    .fetch_all(&mut *conn)
    .await?;
    let values = status
        .into_iter()
        .map(|(s, c)| FacetValueCount {
            label: s.replace('_', " "),
            clause: format!("status:{s}"),
            id: s,
            count: c as u32,
            parent_id: None,
        })
        .collect();
    out.push(finish(
        FixedFacet::Status.key(),
        FixedFacet::Status.name(),
        values,
        limit,
        false,
    ));

    Ok(out)
}

/// Every place as one tree, from the works: a country, its states or regions, their cities (a
/// city with no state sits under its country). Each counts its images once. A city's clause names
/// its state or country too, so two cities with one name stay apart (D-135).
async fn place_counts(conn: &mut SqliteConnection, all_values: bool) -> StoreResult<FacetCounts> {
    use archilog_core::facets::quote_value as q;
    let rows: Vec<(String, String, Option<String>, Option<String>, Option<String>, i64)> = sqlx::query_as(
        "SELECT p.country_fold, min(p.country), nullif(trim(p.region), ''), p.city_fold, min(p.city),
                COUNT(DISTINCT temp.res.id)
         FROM projects p
         LEFT JOIN asset_projects ap ON ap.project_id = p.id
         LEFT JOIN temp.res ON temp.res.id = ap.asset_id
         WHERE p.country_fold IS NOT NULL AND p.country_fold <> ''
         GROUP BY p.country_fold, lower(nullif(trim(p.region), '')), p.city_fold
         ORDER BY p.country_fold",
    )
    .fetch_all(&mut *conn)
    .await?;
    // Parents count their images once, not once per child (an image of two works in one city).
    let country_n: HashMap<String, i64> = sqlx::query_as::<_, (String, i64)>(
        "SELECT p.country_fold, COUNT(DISTINCT temp.res.id) FROM temp.res
         JOIN asset_projects ap ON ap.asset_id = temp.res.id JOIN projects p ON p.id = ap.project_id
         WHERE p.country_fold IS NOT NULL AND p.country_fold <> '' GROUP BY p.country_fold",
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();
    let state_n: HashMap<(String, String), i64> = sqlx::query_as::<_, (String, String, i64)>(
        "SELECT p.country_fold, lower(trim(p.region)), COUNT(DISTINCT temp.res.id) FROM temp.res
         JOIN asset_projects ap ON ap.asset_id = temp.res.id JOIN projects p ON p.id = ap.project_id
         WHERE p.country_fold IS NOT NULL AND p.country_fold <> '' AND nullif(trim(p.region), '') IS NOT NULL
         GROUP BY p.country_fold, lower(trim(p.region))",
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|(c, r, n)| ((c, r), n))
    .collect();

    let mut values: Vec<FacetValueCount> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (cf, country, region, city_fold, city, n) in rows {
        let cid = format!("country:{cf}");
        if seen.insert(cid.clone()) {
            values.push(FacetValueCount {
                id: cid.clone(),
                label: country.clone(),
                clause: format!("country:{}", q(&country)),
                count: *country_n.get(&cf).unwrap_or(&0) as u32,
                parent_id: None,
            });
        }
        let mut parent = cid.clone();
        let mut within = format!("country:{}", q(&country));
        if let Some(region) = &region {
            let sid = format!("state:{cf}/{}", region.to_lowercase());
            if seen.insert(sid.clone()) {
                values.push(FacetValueCount {
                    id: sid.clone(),
                    label: region.clone(),
                    clause: format!("state:{}", q(region)),
                    count: *state_n
                        .get(&(cf.clone(), region.to_lowercase()))
                        .unwrap_or(&0) as u32,
                    parent_id: Some(cid.clone()),
                });
            }
            parent = sid;
            within = format!("state:{}", q(region));
        }
        if let (Some(city_fold), Some(city)) = (city_fold.filter(|c| !c.is_empty()), city) {
            let id = format!("city:{parent}/{city_fold}");
            if seen.insert(id.clone()) {
                values.push(FacetValueCount {
                    id,
                    label: city.clone(),
                    clause: format!("city:{} {within}", q(&city)),
                    count: n as u32,
                    parent_id: Some(parent.clone()),
                });
            }
        }
    }
    if !all_values {
        values.retain(|v| v.count > 0);
    }
    let total = values.iter().filter(|v| v.count > 0).count() as u32;
    Ok(FacetCounts {
        key: FixedFacet::Places.key().to_string(),
        name: FixedFacet::Places.name().to_string(),
        values,
        total_values: total,
    })
}

fn entity_counts(
    facet: FixedFacet,
    rows: Vec<(String, String, i64)>,
    limit: usize,
    all_values: bool,
) -> FacetCounts {
    let field = facet.field();
    let values = rows
        .into_iter()
        .filter(|(_, _, c)| all_values || *c > 0)
        .map(|(id, label, c)| FacetValueCount {
            clause: format!("{field}:{}", archilog_core::facets::quote_value(&label)),
            id,
            label,
            count: c as u32,
            parent_id: None,
        })
        .collect();
    finish(facet.key(), facet.name(), values, limit, all_values)
}

fn finish(
    key: &str,
    name: &str,
    mut values: Vec<FacetValueCount>,
    limit: usize,
    keep_order: bool,
) -> FacetCounts {
    let total = values.iter().filter(|v| v.count > 0).count() as u32;
    if !keep_order {
        values.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.label.cmp(&b.label)));
        values.truncate(limit);
    }
    FacetCounts {
        key: key.into(),
        name: name.into(),
        values,
        total_values: total,
    }
}

/// Every value of every facet with its library-wide count (index menu, general index). For one
/// half of the library, what belongs to the other half is left out: its facets, and the names
/// with no image here.
pub async fn index_counts(
    conn: &mut SqliteConnection,
    domain: Option<Domain>,
) -> StoreResult<Vec<FacetCounts>> {
    sqlx::query("CREATE TEMP TABLE IF NOT EXISTS res (id TEXT PRIMARY KEY) WITHOUT ROWID")
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM temp.res")
        .execute(&mut *conn)
        .await?;
    sqlx::query("INSERT INTO temp.res (id) SELECT id FROM assets WHERE ?1 IS NULL OR domain = ?1")
        .bind(domain.map(Domain::as_str))
        .execute(&mut *conn)
        .await?;
    let mut counts = counts_over_res(conn, 0, true).await?;
    if let Some(here) = domain {
        let tag_facets: Vec<String> = sqlx::query_scalar("SELECT key FROM facets")
            .fetch_all(&mut *conn)
            .await?;
        counts.retain(|f| f.total_values > 0 || facet_domain(&f.key).is_none_or(|d| d == here));
        for f in &mut counts {
            // Tags are a vocabulary to pick from; names are only listed where they are used.
            if !tag_facets.contains(&f.key) || facet_domain(&f.key).is_some_and(|d| d != here) {
                f.values.retain(|v| v.count > 0);
            }
            // One half has artists or architects, never both.
            if f.key == FixedFacet::Architects.key() {
                f.name = match here {
                    Domain::Art => "Artists",
                    Domain::Architecture => "Architects",
                }
                .to_owned();
            }
        }
    }
    Ok(counts)
}

impl Store {
    pub async fn index_counts(&self, domain: Option<Domain>) -> StoreResult<Vec<FacetCounts>> {
        let mut conn = self.pool.acquire().await?;
        let key = format!("index:{domain:?}");
        self.cached_counts(&mut conn, &key, async |c| index_counts(c, domain).await)
            .await
    }
}

/// Changes whenever anything a whole-library result depends on changes: any metadata write
/// bumps change_seq; file and root status cover missing, offline, and newly scanned images.
async fn library_version(conn: &mut SqliteConnection) -> StoreResult<String> {
    Ok(sqlx::query_scalar(
        "SELECT (SELECT value FROM counters WHERE name = 'change_seq') || '/' ||
                (SELECT COUNT(*) FROM files WHERE status <> 'ok') || '/' ||
                (SELECT COUNT(*) FROM assets) || '/' ||
                coalesce((SELECT group_concat(status) FROM roots), '')",
    )
    .fetch_one(&mut *conn)
    .await?)
}

/// Validation helper for the UI: parse and resolve without running.
pub fn check_query(text: &str) -> Result<(), StoreError> {
    compile_builtin(text).map(|_| ()).map_err(StoreError::from)
}

/// Combination entries for the index ("Plans of museums"): each drawing or media type paired
/// with each building type that has images of both (building tags are inherited).
pub async fn index_combinations(
    conn: &mut SqliteConnection,
    domain: Option<Domain>,
) -> StoreResult<Vec<FacetValueCount>> {
    let rows: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        "WITH hits AS (
            SELECT x.asset_id AS aid, x.tag_id AS tid FROM asset_tags x
            UNION SELECT ap.asset_id, pt.tag_id FROM asset_projects ap JOIN project_tags pt ON pt.project_id = ap.project_id
         ),
         m AS (
            SELECT DISTINCT h.aid, tc.ancestor_id AS mid FROM hits h
            JOIN tag_closure tc ON tc.descendant_id = h.tid
            JOIN tags t ON t.id = tc.ancestor_id JOIN facets f ON f.id = t.facet_id
            WHERE f.key = 'media' AND t.hidden = 0 AND t.parent_id IS NOT NULL
         ),
         ty AS (
            SELECT DISTINCT h.aid, tc.ancestor_id AS tyid FROM hits h
            JOIN tag_closure tc ON tc.descendant_id = h.tid
            JOIN tags t ON t.id = tc.ancestor_id JOIN facets f ON f.id = t.facet_id
            WHERE f.key = 'types' AND t.hidden = 0 AND t.parent_id IS NOT NULL
         )
         SELECT m.mid, mt.name, ty.tyid, tt.name, COUNT(*) FROM m
         JOIN ty ON ty.aid = m.aid
         JOIN assets a ON a.id = m.aid AND (?1 IS NULL OR a.domain = ?1)
         JOIN tags mt ON mt.id = m.mid JOIN tags tt ON tt.id = ty.tyid
         GROUP BY m.mid, ty.tyid
         ORDER BY mt.name_fold, tt.name_fold
         LIMIT 2000",
    )
    .bind(domain.map(Domain::as_str))
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(mid, media, tid, ty, n)| FacetValueCount {
            id: format!("{mid}+{tid}"),
            label: format!(
                "{} of {}",
                archilog_core::text::plural_en(&media),
                archilog_core::text::plural_en(&ty).to_lowercase()
            ),
            clause: format!(
                "{} {}",
                tag_clause("media", &media),
                tag_clause("type", &ty)
            ),
            count: n.max(0) as u32,
            parent_id: None,
        })
        .collect())
}

impl Store {
    pub async fn index_combinations(
        &self,
        domain: Option<Domain>,
    ) -> StoreResult<Vec<FacetValueCount>> {
        let mut conn = self.pool.acquire().await?;
        index_combinations(&mut conn, domain).await
    }
}
