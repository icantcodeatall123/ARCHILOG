//! Plinth storage: SQLite (WAL, foreign keys on), embedded migrations, FTS5, commands with
//! undo/redo changesets, query execution, facet counts, backups.

/// Dynamic SQL. Only identifiers from constants and `?` placeholders are ever interpolated;
/// every user value is a bound parameter. Audited for sqlx's `SqlSafeStr`.
macro_rules! sqlf {
    ($($t:tt)*) => { ::sqlx::AssertSqlSafe(format!($($t)*)) };
}

pub mod assets;
pub mod backup;
pub mod capture;
pub mod catalog;
pub mod closure;
pub mod collections;
pub mod commands;
pub mod fts;
pub mod identify;
pub mod imported;
pub mod index_db;
pub mod interchange;
pub mod read;
pub mod rules;
pub mod search;
pub mod seed;
pub mod stats;
pub mod triggers;
pub mod util;

use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

use sqlx::SqliteConnection;
use sqlx::sqlite::{
    SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions, SqliteSynchronous,
};

pub use capture::RowChanges;

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("{entity} not found: {id}")]
    NotFound { entity: &'static str, id: String },
    #[error("invalid: {0}")]
    Invalid(String),
    #[error("query error: {0}")]
    Query(#[from] plinth_core::query::QueryError),
    #[error("seed error: {0}")]
    Seed(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

impl StoreError {
    pub fn not_found(entity: &'static str, id: impl Into<String>) -> Self {
        Self::NotFound {
            entity,
            id: id.into(),
        }
    }
}

pub type StoreResult<T> = Result<T, StoreError>;

static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// Builds before 0.4.1 were made with either line ending in the migration files (CRLF on GitHub,
/// LF on a PC), and sqlx compares a checksum of the whole text, so a library made by one kind of
/// build was refused by the other (D-174). Their comments also named the app by its first name
/// (D-182). Where these are the only differences, record this build's checksum. Any other
/// difference is left for sqlx to refuse.
async fn accept_same_migrations(pool: &SqlitePool) -> StoreResult<()> {
    let known: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(pool)
    .await?;
    if !known {
        return Ok(());
    }
    let applied: Vec<(i64, Vec<u8>)> =
        sqlx::query_as("SELECT version, checksum FROM _sqlx_migrations")
            .fetch_all(pool)
            .await?;
    let mut tx = pool.begin().await?;
    for (version, checksum) in applied {
        let Some(m) = MIGRATOR.iter().find(|m| m.version == version) else {
            continue;
        };
        if *m.checksum == *checksum {
            continue;
        }
        let lf = m.sql.as_str().replace("\r\n", "\n");
        let (now, then) = (plinth_core::APP_NAME, plinth_core::OLD_NAME);
        let old = lf
            .replace(now, then)
            .replace(&now.to_lowercase(), &then.to_lowercase());
        let same = [lf, old].iter().any(|sql| {
            let crlf = sql.replace('\n', "\r\n");
            [sql, &crlf].iter().any(|t| text_checksum(t) == checksum)
        });
        if same {
            sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = ?")
                .bind(m.checksum.as_ref())
                .bind(version)
                .execute(&mut *tx)
                .await?;
        }
    }
    tx.commit().await?;
    Ok(())
}

/// The checksum sqlx gives a migration with this text.
fn text_checksum(sql: &str) -> Vec<u8> {
    use sqlx::SqlSafeStr as _;
    sqlx::migrate::Migration::new(
        0,
        "".into(),
        sqlx::migrate::MigrationType::Simple,
        sqlx::AssertSqlSafe(sql.to_string()).into_sql_str(),
        false,
    )
    .checksum
    .into_owned()
}

/// Connect options shared by every pool we open.
pub fn connect_options(db_path: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::from_str("sqlite://")
        .expect("static sqlite url")
        .filename(db_path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(10))
        .pragma("temp_store", "MEMORY")
        .pragma("cache_size", "-65536")
        .pragma("mmap_size", "268435456")
}

/// Open (or create) a raw pool without migrations. Used by tests and tools.
pub async fn open_pool(db_path: &Path) -> StoreResult<SqlitePool> {
    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(connect_options(db_path))
        .await?;
    Ok(pool)
}

/// The library store.
#[derive(Clone)]
pub struct Store {
    pub pool: SqlitePool,
    pub path: PathBuf,
    /// Whole-library counts (index menu, home sidebar), reused until the library changes.
    pub(crate) counts_cache: std::sync::Arc<
        parking_lot::Mutex<std::collections::HashMap<String, (String, Vec<search::FacetCounts>)>>,
    >,
    /// The last whole-library search, keyed by request and library version.
    pub(crate) search_cache:
        std::sync::Arc<parking_lot::Mutex<Option<(String, search::SearchResult)>>>,
}

/// Options for [`Store::open`].
#[derive(Debug, Clone, Default)]
pub struct OpenOptions {
    /// Run the taxonomy seed (and its upgrade). On by default in the app.
    pub skip_seed: bool,
}

impl Store {
    /// Refresh the query planner statistics (sampled, so it is quick even at 100k images).
    /// Without them SQLite can pick an index that scans every file or tag for each row.
    pub async fn optimize(&self) -> StoreResult<()> {
        let mut conn = self.pool.acquire().await?;
        sqlx::query("PRAGMA analysis_limit = 1000")
            .execute(&mut *conn)
            .await?;
        sqlx::query("ANALYZE").execute(&mut *conn).await?;
        sqlx::query("PRAGMA optimize").execute(&mut *conn).await?;
        Ok(())
    }

    /// Open a library: migrate, install triggers, seed or upgrade the taxonomy.
    pub async fn open(db_path: &Path) -> StoreResult<Self> {
        Self::open_with(db_path, OpenOptions::default()).await
    }

    pub async fn open_with(db_path: &Path, opts: OpenOptions) -> StoreResult<Self> {
        let pool = open_pool(db_path).await?;
        accept_same_migrations(&pool).await?;
        MIGRATOR.run(&pool).await?;
        let store = Self {
            pool,
            path: db_path.to_path_buf(),
            counts_cache: Default::default(),
            search_cache: Default::default(),
        };
        {
            let mut tx = store.write().await?;
            triggers::install(&mut tx).await?;
            ensure_library_id(&mut tx).await?;
            sqlx::query("UPDATE capture_state SET active = 0 WHERE id = 1")
                .execute(&mut *tx)
                .await?;
            tx.commit().await?;
        }
        if !opts.skip_seed {
            seed::apply_default_taxonomy(&store).await?;
        }
        // After the seed: its upgrade takes a backup first, and turns the style Graffiti into an
        // element, which then counts as naming one (D-164).
        store.reset_unnamed_elements().await?;
        // Planner statistics: without them a 100k library can take seconds per query.
        store.optimize().await?;
        Ok(store)
    }

    /// Once per library (D-163): images set as an element before the app asked which one go back
    /// to the Inbox to be sorted again, without their own tags, since a tagged image is not in the
    /// Inbox. Snips, notes and everything else stay. Those that name an element are left alone.
    async fn reset_unnamed_elements(&self) -> StoreResult<()> {
        const DONE: &str = "elements_reset";
        if self.get_meta(DONE).await?.is_some() {
            return Ok(());
        }
        let mut tx = self.write().await?;
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT a.id FROM assets a WHERE a.anonymous = 1 AND NOT EXISTS (
               SELECT 1 FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id
               WHERE x.asset_id = a.id AND f.key = 'elements')",
        )
        .fetch_all(&mut *tx)
        .await?;
        for id in &ids {
            sqlx::query("DELETE FROM asset_tags WHERE asset_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("UPDATE assets SET anonymous = 0 WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        fts::reindex(&mut tx, &ids).await?;
        sqlx::query("INSERT INTO meta (key, value) VALUES (?, ?)")
            .bind(DONE)
            .bind(ids.len().to_string())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Start a write transaction (BEGIN IMMEDIATE, so concurrent writers wait instead of failing).
    pub async fn write(&self) -> StoreResult<sqlx::Transaction<'static, sqlx::Sqlite>> {
        Ok(self.pool.begin_with("BEGIN IMMEDIATE").await?)
    }

    pub async fn library_id(&self) -> StoreResult<String> {
        Ok(
            sqlx::query_scalar("SELECT value FROM meta WHERE key = 'library_id'")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    pub async fn get_meta(&self, key: &str) -> StoreResult<Option<String>> {
        Ok(sqlx::query_scalar("SELECT value FROM meta WHERE key = ?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?)
    }

    pub async fn set_meta(&self, key: &str, value: &str) -> StoreResult<()> {
        sqlx::query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(key)
            .bind(value)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn close(&self) {
        self.pool.close().await;
    }
}

async fn ensure_library_id(conn: &mut SqliteConnection) -> StoreResult<()> {
    sqlx::query("INSERT OR IGNORE INTO meta (key, value) VALUES ('library_id', ?)")
        .bind(plinth_core::ids::new_id())
        .execute(&mut *conn)
        .await?;
    Ok(())
}
