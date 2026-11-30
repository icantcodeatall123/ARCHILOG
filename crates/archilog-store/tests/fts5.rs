//! Proves that the SQLite bundled through sqlx has FTS5 compiled in.

use archilog_store::open_pool;

#[tokio::test]
async fn bundled_sqlite_has_fts5() {
    let dir = tempfile::tempdir().unwrap();
    let pool = open_pool(&dir.path().join("fts5.db")).await.unwrap();

    let enabled: i64 = sqlx::query_scalar("SELECT sqlite_compileoption_used('ENABLE_FTS5')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(enabled, 1, "SQLite was built without FTS5");

    sqlx::query(
        "CREATE VIRTUAL TABLE t USING fts5(body, tokenize = 'unicode61 remove_diacritics 2')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO t(body) VALUES ('Álvaro Siza, Leça Swimming Pools'), ('Peter Zumthor, Therme Vals')")
        .execute(&pool)
        .await
        .unwrap();
    let hits: Vec<String> =
        sqlx::query_scalar("SELECT body FROM t WHERE t MATCH 'alvaro AND lec*'")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(hits, vec!["Álvaro Siza, Leça Swimming Pools".to_string()]);
}
