//! SQLite vector+FTS store for SubjectDBs.
//!
//! One database per vault: `<vault>/SubjectDBs/index.db`.
//! - `chunks`: metadata + text (hierarchical: subject/grade/topic)
//! - `vecs`: L2-normalized f32 blob (768-dim Granite Embedding R2) — brute-force cosine in Rust
//! - `fts`: FTS5 keyword index for hybrid retrieval
//!
//! Replaces the per-topic chunks.json stores. Existing chunk folders are NOT
//! migrated; re-run "Scan & Import" to rebuild.

use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

#[derive(Debug, Clone, Serialize)]
pub struct StoredChunkRow {
    pub chunk_id: i64,
    pub subject: String,
    pub grade: String,
    pub topic: String,
    pub source_file: String,
    pub page: i64,
    pub lang: String,
    pub text: String,
    pub section_label: Option<String>,
    pub kind: Option<String>,
    pub role: Option<String>,
}

pub struct ScoredRow {
    pub row: StoredChunkRow,
    pub score: f32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VirtualDocumentRef {
    pub subject: String,
    pub grade: String,
    pub topic: String,
    pub filename: String,
}

pub fn db_path(vault_path: &str) -> std::path::PathBuf {
    std::path::PathBuf::from(vault_path)
        .join("SubjectDBs")
        .join("index.db")
}

pub fn checked_db_path(vault_path: &str) -> Result<std::path::PathBuf, String> {
    let path =
        crate::vault_paths::resolve_within(std::path::Path::new(vault_path), &db_path(vault_path))?;
    // Read-only listing/query connections can also touch SQLite sidecars.
    for suffix in ["-wal", "-shm", "-journal"] {
        let sidecar = std::path::PathBuf::from(format!("{}{suffix}", path.display()));
        crate::vault_paths::resolve_within(std::path::Path::new(vault_path), &sidecar)?;
    }
    Ok(path)
}

pub fn open(vault_path: &str) -> Result<Connection, String> {
    let path = checked_db_path(vault_path)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )
    .map_err(|e| format!("Failed to open SubjectDB index: {e}"))?;
    // Scans and queries use separate connections; wait instead of failing
    // immediately with SQLITE_BUSY while another connection is writing.
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to configure SubjectDB busy timeout: {e}"))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "temp_store", "MEMORY")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "cache_size", -65536)
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "mmap_size", 268_435_456)
        .map_err(|e| e.to_string())?;
    // Required for the vecs ON DELETE CASCADE to fire (SQLite defaults FK off);
    // without it, replaced/deleted docs leave orphan vec blobs behind.
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| e.to_string())?;
    create_schema(&conn)?;
    Ok(conn)
}

/// Open an existing index read-only with the same busy timeout as writer
/// connections, so listings wait briefly during a scan instead of failing
/// with SQLITE_BUSY and appearing empty.
pub fn open_read_only(vault_path: &str) -> Result<Connection, String> {
    let path = checked_db_path(vault_path)?;
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("Failed to open SubjectDB index: {e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("Failed to configure SubjectDB busy timeout: {e}"))?;
    let _ = conn.execute_batch(
        "PRAGMA temp_store = MEMORY; PRAGMA cache_size = -65536; PRAGMA mmap_size = 268435456;",
    );
    Ok(conn)
}

/// Whether an ordinary table exists in the database schema. Read-only
/// listings use this to stay compatible with index files created before a
/// newer table (for example `documents`) was added.
pub fn table_exists(conn: &Connection, table: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        params![table],
        |r| r.get::<_, i64>(0),
    )
    .map(|exists| exists != 0)
    .map_err(|e| e.to_string())
}

/// Actual chunk count for one PDF source under its hierarchy.
#[allow(dead_code)]
pub fn source_chunk_count(
    conn: &Connection,
    subject: &str,
    grade: &str,
    topic: &str,
    source_file: &str,
) -> Result<i64, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM chunks WHERE subject=?1 AND grade=?2 AND topic=?3 AND source_file=?4",
        params![subject, grade, topic, source_file],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

fn create_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS documents (
            doc_key TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chunks (
            chunk_id INTEGER PRIMARY KEY,
            doc_key TEXT NOT NULL,
            subject TEXT NOT NULL,
            grade TEXT NOT NULL,
            topic TEXT NOT NULL,
            source_file TEXT NOT NULL,
            page INTEGER NOT NULL,
            lang TEXT NOT NULL,
            text TEXT NOT NULL,
            printed_page TEXT,
            section_label TEXT,
            kind TEXT,
            role TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_key);
        CREATE INDEX IF NOT EXISTS idx_chunks_hier ON chunks(subject, grade, topic);
        CREATE TABLE IF NOT EXISTS vecs (
            chunk_id INTEGER PRIMARY KEY REFERENCES chunks(chunk_id) ON DELETE CASCADE,
            vec BLOB NOT NULL
        );
        "#,
    )
    .map_err(|e| format!("Failed to create schema: {e}"))?;
    ensure_optional_columns(conn)?;
    ensure_fts_schema(conn)?;
    Ok(())
}

/// Ensure FTS5 indexes `text`, `section_label`, and `source_file`.
/// Upgrades legacy 1-column `fts(text)` tables in place and rebuilds them.
fn ensure_fts_schema(conn: &Connection) -> Result<(), String> {
    let fts_exists = table_exists(conn, "fts")?;
    let has_meta = fts_exists && table_has_column(conn, "fts", "section_label")?;
    if fts_exists && has_meta {
        return Ok(());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(
        r#"
        DROP TRIGGER IF EXISTS fts_ins;
        DROP TRIGGER IF EXISTS fts_del;
        DROP TABLE IF EXISTS fts;
        CREATE VIRTUAL TABLE fts USING fts5(
            text, section_label, source_file, content='chunks', content_rowid='chunk_id', tokenize='unicode61'
        );
        CREATE TRIGGER fts_ins AFTER INSERT ON chunks BEGIN
            INSERT INTO fts(rowid, text, section_label, source_file)
            VALUES (new.chunk_id, new.text, new.section_label, new.source_file);
        END;
        CREATE TRIGGER fts_del AFTER DELETE ON chunks BEGIN
            INSERT INTO fts(fts, rowid, text, section_label, source_file)
            VALUES ('delete', old.chunk_id, old.text, old.section_label, old.source_file);
        END;
        INSERT INTO fts(fts) VALUES('rebuild');
        "#,
    )
    .map_err(|e| format!("Failed to upgrade FTS schema: {e}"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&pragma).map_err(|e| e.to_string())?;
    let cols = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?;
    for col in cols {
        if col.map_err(|e| e.to_string())? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Add optional metadata columns on writable connections only. Read-only
/// queries remain compatible with pre-migration databases.
fn ensure_optional_columns(conn: &Connection) -> Result<(), String> {
    for (table, column, ty) in [
        ("documents", "source_book_dir", "TEXT"),
        ("chunks", "printed_page", "TEXT"),
        ("chunks", "section_label", "TEXT"),
        ("chunks", "kind", "TEXT"),
        ("chunks", "role", "TEXT"),
    ] {
        if !table_has_column(conn, table, column)? {
            conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {ty};"))
                .map_err(|e| format!("Failed to add {table}.{column}: {e}"))?;
        }
    }
    Ok(())
}

/// Insert/replace all chunks for one document (doc_key = subject/grade/topic/file).
pub fn replace_document(
    conn: &Connection,
    subject: &str,
    grade: &str,
    topic: &str,
    source_file: &str,
    rows: &[(String, i64, String, Vec<f32>)], // (text, page, lang, vec)
    fingerprint: &str,
) -> Result<usize, String> {
    let doc_key = document_key(subject, grade, topic, source_file);
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Old rows deleted; the fts_del trigger removes their FTS entries and the
    // vecs FK cascade removes their vectors.
    tx.execute("DELETE FROM chunks WHERE doc_key = ?1", params![doc_key])
        .map_err(|e| e.to_string())?;
    if rows.is_empty() {
        // A zero-chunk document must not keep a stale fingerprint: otherwise
        // deleting it leaves the documents row behind and re-adding the same
        // file would be skipped forever as "unchanged".
        tx.execute("DELETE FROM documents WHERE doc_key = ?1", params![doc_key])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(0);
    }
    insert_rows(&tx, &doc_key, subject, grade, topic, source_file, rows)?;
    tx.execute(
        "INSERT INTO documents(doc_key, fingerprint) VALUES(?1, ?2)
         ON CONFLICT(doc_key) DO UPDATE SET fingerprint = excluded.fingerprint",
        params![doc_key, fingerprint],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    let _ = conn.execute_batch("PRAGMA optimize;");
    Ok(rows.len())
}

pub(super) type LoreIndexRow = (
    String,
    i64,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Vec<f32>,
);

/// Insert/replace a Lore-imported document while storing optional
/// `source_book_dir`, `printed_page`, `section_label`, `kind`, and `role`
/// metadata outside `chunks.text` so displayed snippets and language detection
/// remain clean.
#[allow(clippy::too_many_arguments)]
pub fn replace_lore_document(
    conn: &Connection,
    subject: &str,
    grade: &str,
    topic: &str,
    source_file: &str,
    source_book_dir: &str,
    rows: &[LoreIndexRow],
    fingerprint: &str,
) -> Result<usize, String> {
    let doc_key = document_key(subject, grade, topic, source_file);
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM chunks WHERE doc_key = ?1", params![doc_key])
        .map_err(|e| e.to_string())?;
    if rows.is_empty() {
        tx.execute("DELETE FROM documents WHERE doc_key = ?1", params![doc_key])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(0);
    }
    {
        let mut insert_chunk = tx
            .prepare_cached(
                "INSERT INTO chunks (doc_key, subject, grade, topic, source_file, page, lang, text, printed_page, section_label, kind, role)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            )
            .map_err(|e| e.to_string())?;
        let mut insert_vec = tx
            .prepare_cached("INSERT INTO vecs (chunk_id, vec) VALUES (?1, ?2)")
            .map_err(|e| e.to_string())?;
        for (text, page, lang, printed_page, section_label, kind, role, vec) in rows {
            insert_chunk
                .execute(params![
                    doc_key,
                    subject,
                    grade,
                    topic,
                    source_file,
                    page,
                    lang,
                    text,
                    printed_page,
                    section_label,
                    kind,
                    role
                ])
                .map_err(|e| e.to_string())?;
            let chunk_id = tx.last_insert_rowid();
            let blob = vec_to_blob(vec);
            insert_vec
                .execute(params![chunk_id, blob])
                .map_err(|e| e.to_string())?;
        }
    }
    tx.execute(
        "INSERT INTO documents(doc_key, fingerprint, source_book_dir) VALUES(?1, ?2, ?3)
         ON CONFLICT(doc_key) DO UPDATE SET fingerprint = excluded.fingerprint, source_book_dir = excluded.source_book_dir",
        params![doc_key, fingerprint, source_book_dir],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    let _ = conn.execute_batch("PRAGMA optimize;");
    Ok(rows.len())
}

pub(super) type IndexRow = (String, i64, String, Vec<f32>);

fn insert_rows(
    tx: &Connection, doc_key: &str, subject: &str, grade: &str, topic: &str,
    source_file: &str, rows: &[IndexRow],
) -> Result<(), String> {
    {
        // Cached statements: one prepare for the whole document instead of two
        // per chunk (a long PDF can carry hundreds of chunks).
        let mut insert_chunk = tx
            .prepare_cached(
                "INSERT INTO chunks (doc_key, subject, grade, topic, source_file, page, lang, text)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|e| e.to_string())?;
        let mut insert_vec = tx
            .prepare_cached("INSERT INTO vecs (chunk_id, vec) VALUES (?1, ?2)")
            .map_err(|e| e.to_string())?;
        for (text, page, lang, vec) in rows {
            insert_chunk
                .execute(params![
                    doc_key,
                    subject,
                    grade,
                    topic,
                    source_file,
                    page,
                    lang,
                    text
                ])
                .map_err(|e| e.to_string())?;
            let chunk_id = tx.last_insert_rowid();
            let blob = vec_to_blob(vec);
            insert_vec
                .execute(params![chunk_id, blob])
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Replace only reviewed pages, including their FTS entries and vectors. The
/// document fingerprint stays tied to the PDF bytes for incremental scans.
#[cfg(test)]
pub(super) fn replace_reviewed_pages(
    conn: &Connection, meta: &super::FolderMeta, filename: &str, fingerprint: &str,
    rows: &[IndexRow],
) -> Result<usize, String> {
    replace_reviewed_pages_with_clears(conn, meta, filename, fingerprint, rows, &[])
}

/// Same as `replace_reviewed_pages`, plus explicitly cleared page numbers.
/// Removes the `documents` row if the document ends up with zero chunks.
pub(super) fn replace_reviewed_pages_with_clears(
    conn: &Connection,
    meta: &super::FolderMeta,
    filename: &str,
    fingerprint: &str,
    rows: &[IndexRow],
    cleared_pages: &[i64],
) -> Result<usize, String> {
    let key = document_key(&meta.subject, &meta.grade, &meta.topic, filename);
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let stored = indexed_fingerprint(&tx, &key)?.unwrap_or_default();
    if stored != fingerprint && stored != format!("partial:{fingerprint}") {
        return Err("PDF index changed. Scan the PDF and review it again.".into());
    }
    let mut pages: std::collections::BTreeSet<_> = rows.iter().map(|row| row.1).collect();
    pages.extend(cleared_pages.iter().copied());
    if pages.is_empty() { return Err("No reviewed pages.".into()); }
    for page in pages {
        tx.execute("DELETE FROM chunks WHERE doc_key=?1 AND page=?2", params![key, page])
            .map_err(|e| e.to_string())?;
    }
    if !rows.is_empty() {
        insert_rows(&tx, &key, &meta.subject, &meta.grade, &meta.topic, filename, rows)?;
    }
    let remaining: i64 = tx
        .query_row("SELECT COUNT(*) FROM chunks WHERE doc_key=?1", params![key], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if remaining == 0 {
        tx.execute("DELETE FROM documents WHERE doc_key=?1", params![key])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    let _ = conn.execute_batch("PRAGMA optimize;");
    Ok(rows.len())
}

/// Load optional `printed_page` and `section_label` metadata for final search
/// results. Safely returns an empty map on pre-migration databases.
pub fn fetch_chunk_display_meta(
    conn: &Connection,
    chunk_ids: &[i64],
) -> std::collections::HashMap<i64, (Option<String>, Option<String>)> {
    let mut out = std::collections::HashMap::new();
    if chunk_ids.is_empty() {
        return out;
    }
    let has_printed = table_has_column(conn, "chunks", "printed_page").unwrap_or(false);
    let has_section = table_has_column(conn, "chunks", "section_label").unwrap_or(false);
    if !has_printed && !has_section {
        return out;
    }
    let p_expr = if has_printed { "printed_page" } else { "NULL" };
    let s_expr = if has_section { "section_label" } else { "NULL" };
    let sql = format!("SELECT {p_expr}, {s_expr} FROM chunks WHERE chunk_id = ?1");
    let Ok(mut stmt) = conn.prepare_cached(&sql) else {
        return out;
    };
    for &id in chunk_ids {
        if let Ok((p, s)) = stmt.query_row(params![id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        }) {
            if p.is_some() || s.is_some() {
                out.insert(id, (p, s));
            }
        }
    }
    out
}

pub fn document_key(subject: &str, grade: &str, topic: &str, filename: &str) -> String {
    format!("{subject}/{grade}/{topic}/{filename}")
}

/// Resolve the indexed hierarchy stored for one physical PDF in the
/// `Subject/...` tree. Loose PDFs below a subject or grade get synthetic
/// `grade`/`topic` values based on the filename stem, matching
/// `scan::collect_documents` and scoped deletion.
pub fn resolve_file_hierarchy(
    grade: Option<&str>,
    topic: Option<&str>,
    filename: &str,
) -> Result<(String, String), String> {
    if grade.is_none() && topic.is_some() {
        return Err("A topic requires a grade.".to_string());
    }
    let stem = std::path::Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Invalid document filename.".to_string())?;
    Ok(match (grade, topic) {
        (Some(grade), Some(topic)) => (grade.to_string(), topic.to_string()),
        (Some(grade), None) => (grade.to_string(), stem.to_string()),
        (None, None) => (stem.to_string(), stem.to_string()),
        (None, Some(_)) => unreachable!("checked above"),
    })
}

/// Resolve query filters without changing explicit folder-wide selections:
/// `grade = None` / `topic = None` stay wildcards when no file is selected,
/// while selecting a specific file resolves its synthetic loose-file hierarchy.
pub fn resolve_query_scope(
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
) -> Result<(Option<String>, Option<String>), String> {
    if let Some(filename) = file {
        let (grade, topic) = resolve_file_hierarchy(grade, topic, filename)?;
        return Ok((Some(grade), Some(topic)));
    }
    if grade.is_none() && topic.is_some() {
        return Err("A topic requires a grade.".to_string());
    }
    Ok((grade.map(str::to_string), topic.map(str::to_string)))
}

pub fn mark_pdf_for_retry(conn: &Connection, key: &str, fingerprint: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE documents SET fingerprint='partial:' || fingerprint WHERE doc_key=?1 AND fingerprint=?2",
        params![key, fingerprint],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn indexed_fingerprint(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    use rusqlite::OptionalExtension;
    conn
        .query_row(
            "SELECT fingerprint FROM documents WHERE doc_key=?1
             AND EXISTS(SELECT 1 FROM chunks WHERE chunks.doc_key = documents.doc_key)",
            [key],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
pub fn document_unchanged(conn: &Connection, key: &str, fingerprint: &str) -> Result<bool, String> {
    Ok(indexed_fingerprint(conn, key)?.as_deref() == Some(fingerprint))
}

/// Reconcile only after a complete directory scan. Failed imports remain seen,
/// so they keep their previous index instead of being mistaken for deletions.
pub fn retain_documents(
    conn: &Connection,
    seen: &std::collections::HashSet<String>,
) -> Result<(), String> {
    let existing = {
        let mut stmt = conn
            .prepare(
                "SELECT keys.doc_key, COALESCE(d.fingerprint, '')
                 FROM (SELECT doc_key FROM documents UNION SELECT DISTINCT doc_key FROM chunks) keys
                 LEFT JOIN documents d ON d.doc_key = keys.doc_key",
            )
            .map_err(|e| e.to_string())?;
        let keys = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        keys
    };
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    for (key, fingerprint) in existing {
        // Virtual Lore-imported documents have no PDF on disk; keep them until
        // the user deletes them or re-imports / the embedder changes.
        if seen.contains(&key) || fingerprint.starts_with("lore:") {
            continue;
        }
        tx.execute("DELETE FROM chunks WHERE doc_key=?1", [&key])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM documents WHERE doc_key=?1", [&key])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Remove all chunks for a source file under a hierarchy prefix.
///
/// `topic = None` matches every topic under the grade (covers loose grade-level
/// PDFs, which are stored with topic = filename stem); `grade = None` matches
/// the whole subject (subject-level files).
pub fn delete_document_by_source(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    source_file: &str,
) -> Result<(), String> {
    if grade.is_none() && topic.is_some() {
        return Err("A topic cannot be deleted without a grade.".to_string());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Remove fingerprints while the matching chunk metadata still exists.
    tx.execute(
        "DELETE FROM documents WHERE doc_key IN (SELECT doc_key FROM chunks WHERE subject=?1
         AND (?2 IS NULL OR grade=?2) AND (?3 IS NULL OR topic=?3) AND source_file=?4)",
        params![subject, grade, topic, source_file],
    )
    .map_err(|e| e.to_string())?;
    if let (Some(g), Some(t)) = (grade, topic) {
        tx.execute(
            "DELETE FROM documents WHERE doc_key=?1",
            params![document_key(subject, g, t, source_file)],
        )
        .map_err(|e| e.to_string())?;
    }
    match (grade, topic) {
        (Some(g), Some(t)) => tx.execute(
            "DELETE FROM chunks WHERE subject=?1 AND grade=?2 AND topic=?3 AND source_file=?4",
            params![subject, g, t, source_file],
        ),
        (Some(g), None) => tx.execute(
            "DELETE FROM chunks WHERE subject=?1 AND grade=?2 AND source_file=?3",
            params![subject, g, source_file],
        ),
        (None, _) => tx.execute(
            "DELETE FROM chunks WHERE subject=?1 AND source_file=?2",
            params![subject, source_file],
        ),
    }
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// Remove all chunks under a hierarchy prefix (used by delete of grade/topic/subject).
pub fn delete_hierarchy(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
) -> Result<(), String> {
    if grade.is_none() && topic.is_some() {
        return Err("A topic cannot be deleted without a grade.".to_string());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM documents WHERE doc_key IN (SELECT doc_key FROM chunks WHERE subject=?1
         AND (?2 IS NULL OR grade=?2) AND (?3 IS NULL OR topic=?3))",
        params![subject, grade, topic],
    )
    .map_err(|e| e.to_string())?;
    // Also remove zero-chunk documents (their doc_key still starts with the
    // hierarchy prefix, e.g. "subject/grade/topic/").
    let prefix = match (grade, topic) {
        (Some(g), Some(t)) => format!("{subject}/{g}/{t}/"),
        (Some(g), None) => format!("{subject}/{g}/"),
        (None, _) => format!("{subject}/"),
    };
    tx.execute(
        "DELETE FROM documents WHERE substr(doc_key, 1, length(?1)) = ?1",
        params![prefix],
    )
    .map_err(|e| e.to_string())?;
    if let Some(g) = grade {
        if let Some(t) = topic {
            tx.execute(
                "DELETE FROM chunks WHERE subject=?1 AND grade=?2 AND topic=?3",
                params![subject, g, t],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "DELETE FROM chunks WHERE subject=?1 AND grade=?2",
                params![subject, g],
            )
            .map_err(|e| e.to_string())?;
        }
    } else {
        tx.execute("DELETE FROM chunks WHERE subject=?1", params![subject])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// A `(chunk_id, score)` pair ordered by score, so a min-heap can keep the
/// current best `top_k` while scanning.
#[derive(PartialEq)]
struct ScoredCandidate {
    score: f32,
    chunk_id: i64,
}

impl Eq for ScoredCandidate {}

impl PartialOrd for ScoredCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for ScoredCandidate {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.score
            .total_cmp(&other.score)
            .then_with(|| self.chunk_id.cmp(&other.chunk_id))
    }
}

/// Minimum keyword/dense candidate pool per branch in hybrid search before RRF
/// (matches Lore `db::hybrid_candidate_count`).
pub fn hybrid_candidate_count(top_k: usize) -> usize {
    top_k.saturating_mul(4).max(40)
}

/// Whether a query explicitly asks for reference/navigation/boilerplate
/// material rather than lesson content (ported from Lore `ranking::is_reference_query`).
pub fn is_reference_query(query: &str) -> bool {
    let norm = normalize_match_text(query);
    if norm.is_empty() {
        return false;
    }
    const CUES: &[&str] = &[
        "vocabulary", "vocab", "wordbank", "word bank", "glossary", "worterverzeichnis",
        "woerterverzeichnis", "vokabelverzeichnis", "vokabeln", "vokabel", "bedeutung",
        "bedeutungen", "ubersetzung", "uebersetzung", "translation", "contents",
        "table of contents", "inhalt", "inhaltsverzeichnis", "overview", "ubersicht",
        "uebersicht", "index", "register", "appendix", "anhang", "solutions", "losung",
        "losungen", "loesung", "loesungen", "answer", "answers", "answer key", "credits",
        "picture credits", "photo credits", "image credits", "imprint", "impressum",
        "bildnachweis", "copyright", "front matter", "frontmatter", "vorspann", "vorwort",
        "preface", "title page", "titelblatt",
    ];
    let hay: Vec<&str> = norm.split_whitespace().collect();
    CUES.iter().any(|cue| {
        let needle: Vec<&str> = cue.split_whitespace().collect();
        !needle.is_empty()
            && needle.len() <= hay.len()
            && hay.windows(needle.len()).any(|w| w == needle.as_slice())
    })
}

fn is_solution_chunk(row: &StoredChunkRow) -> bool {
    row.kind
        .as_deref()
        .is_some_and(|k| matches!(k.trim().to_ascii_lowercase().as_str(), "solution" | "solutions"))
        || row
            .role
            .as_deref()
            .is_some_and(|r| matches!(r.trim().to_ascii_lowercase().as_str(), "solution" | "solutions"))
}

fn fold_match_char(ch: char) -> char {
    match ch.to_lowercase().next().unwrap_or(ch) {
        'ä' => 'a',
        'á' | 'à' | 'â' | 'ã' | 'å' => 'a',
        'ö' => 'o',
        'ó' | 'ò' | 'ô' | 'õ' => 'o',
        'ü' => 'u',
        'ú' | 'ù' | 'û' => 'u',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' => 'i',
        'ç' => 'c',
        'ñ' => 'n',
        other => other,
    }
}

fn normalize_match_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pending_space = false;
    for ch in text.chars() {
        if matches!(ch, 'ß' | 'ẞ') {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            out.push_str("ss");
            pending_space = false;
            continue;
        }
        let folded = fold_match_char(ch);
        if folded.is_alphanumeric() {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            out.push(folded);
            pending_space = false;
        } else if !out.is_empty() {
            pending_space = true;
        }
    }
    out
}

fn contains_phrase(haystack: &str, phrase: &str) -> bool {
    let hay: Vec<&str> = haystack.split_whitespace().collect();
    let needle: Vec<&str> = phrase.split_whitespace().collect();
    !needle.is_empty()
        && needle.len() <= hay.len()
        && hay.windows(needle.len()).any(|w| w == needle.as_slice())
}

/// Apply Lore's soft heading/opening-text boost and solution-key penalty on
/// RRF scores (called before truncation on the non-rerank hybrid path).
pub fn apply_hybrid_priors(
    query: &str,
    hits: &mut [ScoredRow],
    intent: crate::ai::embeddings::QueryIntent,
) {
    const HYBRID_TITLE_WEIGHT: f32 = 0.0025;
    const SOLUTION_HYBRID_MULTIPLIER: f32 = 0.85;
    let query_norm = normalize_match_text(query);
    if query_norm.chars().count() < 4 {
        return;
    }
    for hit in hits.iter_mut() {
        let mut prior = 0.0_f32;
        let section_norm = hit
            .row
            .section_label
            .as_deref()
            .map(normalize_match_text)
            .unwrap_or_default();
        let title_norm = normalize_match_text(&super::chunk::display_title_from_source(
            &hit.row.source_file,
        ));
        let text_norm = normalize_match_text(&hit.row.text);
        if !section_norm.is_empty() && contains_phrase(&section_norm, &query_norm) {
            prior = prior.max(if section_norm == query_norm { 1.0 } else { 0.6 });
        }
        if !title_norm.is_empty() && contains_phrase(&title_norm, &query_norm) {
            prior = prior.max(0.45);
        }
        let head_end = text_norm
            .char_indices()
            .nth(180)
            .map(|(idx, _)| idx)
            .unwrap_or(text_norm.len());
        let head_slice = text_norm[..head_end]
            .rfind(' ')
            .filter(|_| head_end < text_norm.len())
            .map(|end| &text_norm[..end])
            .unwrap_or(&text_norm[..head_end]);
        if text_norm == query_norm || text_norm.starts_with(&format!("{query_norm} ")) {
            prior = prior.max(0.65);
        } else if contains_phrase(head_slice, &query_norm) {
            prior = prior.max(0.45);
        }
        if prior > 0.0 {
            hit.score += HYBRID_TITLE_WEIGHT * prior;
        }
        if intent != crate::ai::embeddings::QueryIntent::Solution
            && is_solution_chunk(&hit.row)
            && hit.score >= 0.0
        {
            hit.score *= SOLUTION_HYBRID_MULTIPLIER;
        }
    }
    hits.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.row.chunk_id.cmp(&b.row.chunk_id))
    });
}

fn optional_meta_exprs(conn: &Connection, alias: &str) -> (String, String, String, bool) {
    let has_sec = table_has_column(conn, "chunks", "section_label").unwrap_or(false);
    let has_kind = table_has_column(conn, "chunks", "kind").unwrap_or(false);
    let has_role = table_has_column(conn, "chunks", "role").unwrap_or(false);
    let p = if alias.is_empty() {
        String::new()
    } else {
        format!("{alias}.")
    };
    (
        if has_sec { format!("{p}section_label") } else { "NULL".to_string() },
        if has_kind { format!("{p}kind") } else { "NULL".to_string() },
        if has_role { format!("{p}role") } else { "NULL".to_string() },
        has_role,
    )
}

/// Dense retrieval: cosine over all vectors under the hierarchy filter.
/// Keeps all roles (used by existing tests).
#[cfg(test)]
pub fn dense_search(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query_vec: &[f32],
    top_k: usize,
) -> Result<Vec<ScoredRow>, String> {
    dense_search_with_role_filter(conn, subject, grade, topic, file, query_vec, top_k, true)
}

/// Dense retrieval that filters out `front_matter`/`contents` roles *before*
/// top-K selection when `keep_non_content` is false (Lore `v1.5.4` `B2`).
#[allow(clippy::too_many_arguments)]
pub fn dense_search_with_role_filter(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query_vec: &[f32],
    top_k: usize,
    keep_non_content: bool,
) -> Result<Vec<ScoredRow>, String> {
    if top_k == 0 || query_vec.is_empty() {
        return Ok(Vec::new());
    }

    let (sec_expr, kind_expr, role_expr, has_role) = optional_meta_exprs(conn, "");
    let role_clause = if has_role {
        "AND (?5 = 1 OR c.role IS NULL OR lower(c.role) NOT IN ('front_matter', 'front-matter', 'contents', 'toc'))"
    } else {
        ""
    };
    let scan_sql = format!(
        "SELECT c.chunk_id, v.vec
         FROM chunks c JOIN vecs v ON v.chunk_id = c.chunk_id
         WHERE c.subject = ?1
           AND (?2 IS NULL OR c.grade = ?2)
           AND (?3 IS NULL OR c.topic = ?3)
           AND (?4 IS NULL OR c.source_file = ?4)
           {role_clause}"
    );
    let mut stmt = conn.prepare(&scan_sql).map_err(|e| e.to_string())?;

    let expected_bytes = query_vec.len() * 4;
    let mut best: BinaryHeap<Reverse<ScoredCandidate>> = BinaryHeap::with_capacity(top_k);
    let mut rows = if has_role {
        stmt.query(params![subject, grade, topic, file, i64::from(keep_non_content)])
    } else {
        stmt.query(params![subject, grade, topic, file])
    }
    .map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let chunk_id: i64 = row.get(0).map_err(|e| e.to_string())?;
        // Borrow the blob straight from SQLite's row buffer instead of
        // allocating a Vec<u8> for every chunk in the subject.
        let blob = row
            .get_ref(1)
            .map_err(|e| e.to_string())?
            .as_blob()
            .map_err(|e| e.to_string())?;
        // A vector of a different width cannot be compared meaningfully.
        if blob.len() != expected_bytes {
            continue;
        }
        let score = dot_blob(query_vec, blob);
        let candidate = ScoredCandidate { score, chunk_id };
        if best.len() < top_k {
            best.push(Reverse(candidate));
        } else if let Some(Reverse(worst)) = best.peek() {
            if score > worst.score {
                best.pop();
                best.push(Reverse(candidate));
            }
        }
    }
    drop(rows);
    drop(stmt);

    let mut winners: Vec<ScoredCandidate> = best.into_iter().map(|Reverse(c)| c).collect();
    winners.sort_by(|a, b| b.score.total_cmp(&a.score));

    let fetch_sql = format!(
        "SELECT subject, grade, topic, source_file, page, lang, text, {sec_expr}, {kind_expr}, {role_expr}
         FROM chunks WHERE chunk_id = ?1"
    );
    let mut fetch = conn.prepare_cached(&fetch_sql).map_err(|e| e.to_string())?;
    let mut scored = Vec::with_capacity(winners.len());
    for winner in winners {
        let row = fetch
            .query_row([winner.chunk_id], |r| {
                Ok(StoredChunkRow {
                    chunk_id: winner.chunk_id,
                    subject: r.get(0)?,
                    grade: r.get(1)?,
                    topic: r.get(2)?,
                    source_file: r.get(3)?,
                    page: r.get(4)?,
                    lang: r.get(5)?,
                    text: r.get(6)?,
                    section_label: r.get(7)?,
                    kind: r.get(8)?,
                    role: r.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?;
        scored.push(ScoredRow {
            row,
            score: winner.score,
        });
    }
    Ok(scored)
}

const NUMBER_LABEL_WORDS: &[&str] = &[
    "unit", "chapter", "kapitel", "part", "teil", "page", "seite", "task", "exercise",
    "aufgabe", "übung", "section", "abschnitt", "lesson", "lektion", "grade", "klasse",
];

/// Widely used school-subject acronyms and their full forms (ported from Lore
/// `db/query_helpers.rs`). Only ALL-CAPS query tokens trigger expansion.
const ACRONYM_ALIASES: &[(&str, &[&[&str]])] = &[
    ("ddr", &[&["deutsche", "demokratische", "republik"], &["german", "democratic", "republic"]]),
    ("brd", &[&["bundesrepublik", "deutschland"]]),
    ("gdr", &[&["german", "democratic", "republic"]]),
    ("frg", &[&["federal", "republic", "germany"]]),
    ("udssr", &[&["sowjetunion"], &["union", "sowjetischen", "sozialistischen", "republiken"]]),
    ("sowjetunion", &[&["udssr"]]),
    ("usa", &[&["vereinigte", "staaten"], &["united", "states"]]),
    ("uk", &[&["united", "kingdom"], &["großbritannien"]]),
    ("eu", &[&["europäische", "union"], &["european", "union"]]),
    ("un", &[&["vereinte", "nationen"], &["united", "nations"]]),
    ("uno", &[&["vereinte", "nationen"], &["united", "nations"]]),
    ("nato", &[&["north", "atlantic", "treaty", "organization"], &["nordatlantikpakt"]]),
    ("ksze", &[&["konferenz", "sicherheit", "zusammenarbeit", "europa"]]),
    ("ewg", &[&["europäische", "wirtschaftsgemeinschaft"]]),
    ("eg", &[&["europäische", "gemeinschaft"]]),
    ("nsdap", &[&["nationalsozialistische", "deutsche", "arbeiterpartei"]]),
    ("fdj", &[&["freie", "deutsche", "jugend"]]),
    ("rgw", &[&["rat", "gegenseitige", "wirtschaftshilfe"]]),
    ("gatt", &[&["general", "agreement", "tariffs", "trade"]]),
    ("wto", &[&["world", "trade", "organization"]]),
];

fn spelling_variants(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    let mut variants = vec![lower.clone()];
    let push = |list: &mut Vec<String>, cand: String| {
        if cand.chars().count() >= 2 && !list.contains(&cand) {
            list.push(cand);
        }
    };
    // SQLite unicode61 folds ẞ ↔ ß but does not fold ß ↔ ss.
    if lower.contains('ß') || lower.contains('\u{1e9e}') {
        push(&mut variants, lower.replace(['ß', '\u{1e9e}'], "ss"));
    } else if lower.contains("ss") {
        push(&mut variants, lower.replacen("ss", "ß", 1));
    }
    // English-keyboard German umlaut spellings: "maechte" -> "machte" (matches "Mächte").
    if lower.contains("ae") || lower.contains("oe") || lower.contains("ue") {
        let folded = lower
            .replace("ae", "a")
            .replace("oe", "o")
            .replace("ue", "u");
        if folded != lower {
            push(&mut variants, folded);
        }
    }
    variants
}

fn format_variant_group(variants: &[String]) -> String {
    if variants.len() == 1 {
        format!("\"{}\"*", variants[0])
    } else {
        let clause = variants
            .iter()
            .map(|v| format!("\"{v}\"*"))
            .collect::<Vec<_>>()
            .join(" OR ");
        format!("({clause})")
    }
}

fn raw_query_tokens(query: &str) -> Vec<String> {
    let sanitized: String = super::chunk::normalize_glyphs(query)
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' { c } else { ' ' })
        .collect();
    let raw: Vec<&str> = sanitized.split_whitespace().collect();
    raw.iter()
        .enumerate()
        .filter(|(idx, tok)| {
            if tok.chars().count() >= 2 {
                return true;
            }
            tok.chars().all(|c| c.is_ascii_digit())
                && *idx > 0
                && NUMBER_LABEL_WORDS.contains(&raw[*idx - 1].to_lowercase().as_str())
        })
        .map(|(_, tok)| (*tok).to_string())
        .collect()
}

/// Escape a query into prefix tokens so partial German words still match.
fn fts_prefix_tokens(query: &str) -> Vec<String> {
    let sanitized: String = super::chunk::normalize_glyphs(query)
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' {
                c
            } else {
                ' '
            }
        })
        .collect();
    sanitized
        .split_whitespace()
        .map(|w| format_variant_group(&spelling_variants(w)))
        .collect()
}

fn is_all_caps_acronym(term: &str) -> bool {
    let mut letters = 0usize;
    for ch in term.chars() {
        if ch.is_alphabetic() {
            letters += 1;
            if !ch.is_uppercase() {
                return false;
            }
        }
    }
    letters >= 2
}

fn has_vowel(text: &str) -> bool {
    text.chars().any(|ch| {
        matches!(
            ch.to_lowercase().next().unwrap_or(ch),
            'a' | 'e' | 'i' | 'o' | 'u' | 'ä' | 'ö' | 'ü' | 'y'
        )
    })
}

fn alias_expanded_fts_query(query: &str) -> Option<String> {
    let tokens = raw_query_tokens(query);
    if tokens.is_empty() {
        return None;
    }
    let mut changed = false;
    let mut groups = Vec::with_capacity(tokens.len());
    for term in &tokens {
        // Preserve orthographic variants (`ß`/`ss`, `ae`/`oe`/`ue`) inside
        // alias/compound queries so mixed queries like "DDR Maechte" match.
        let mut alternatives: Vec<String> = spelling_variants(term)
            .into_iter()
            .map(|v| format!("\"{v}\"*"))
            .collect();
        let lower = term.to_lowercase();
        let mut alias_hit = false;
        if is_all_caps_acronym(term) {
            for (_, expansion_list) in ACRONYM_ALIASES.iter().filter(|(a, _)| *a == lower) {
                for words in *expansion_list {
                    let parts = words
                        .iter()
                        .map(|w| format!("\"{w}\"*"))
                        .collect::<Vec<_>>()
                        .join(" AND ");
                    alternatives.push(format!("({parts})"));
                    alias_hit = true;
                }
            }
        }
        if !alias_hit && term.chars().all(char::is_alphabetic) {
            let chars: Vec<char> = term.chars().collect();
            // Allow 3-char German compound tails such as "-bau" ("Mauerbau" ->
            // "Mauer" + "bau"), "-tag", "-rat", "-zug", matching Lore's
            // title compound matcher (`ranking.rs`).
            if chars.len() >= 7 {
                let mut added = 0;
                for split in 4..=chars.len().saturating_sub(3) {
                    let head: String = chars[..split].iter().collect();
                    let tail: String = chars[split..].iter().collect();
                    if has_vowel(&head) && has_vowel(&tail) {
                        alternatives.push(format!("(\"{head}\"* AND \"{tail}\"*)"));
                        added += 1;
                        if added >= 3 {
                            break;
                        }
                    }
                }
                if added > 0 {
                    changed = true;
                }
            }
        } else if alias_hit {
            changed = true;
        }
        if alternatives.len() == 1 {
            groups.push(alternatives.remove(0));
        } else {
            groups.push(format!("({})", alternatives.join(" OR ")));
        }
    }
    changed.then(|| groups.join(" AND "))
}

fn stemmed_fts_query(query: &str) -> Option<String> {
    let tokens = raw_query_tokens(query);
    if tokens.is_empty() {
        return None;
    }
    let mut changed = false;
    let mut groups = Vec::with_capacity(tokens.len());
    for term in &tokens {
        let lower = term.to_lowercase();
        let mut variants = spelling_variants(term);
        let stem_opt = if let Some(stem) = lower.strip_suffix("ies") {
            (stem.chars().count() >= 4).then(|| format!("{stem}y"))
        } else {
            ["ing", "ed", "en", "er", "es", "e", "n", "s"]
                .iter()
                .find_map(|suffix| {
                    lower
                        .strip_suffix(suffix)
                        .filter(|stem| stem.chars().count() >= 5)
                        .map(str::to_string)
                })
        };
        if let Some(stem) = stem_opt {
            if stem != lower && !variants.contains(&stem) {
                variants.push(stem);
                changed = true;
            }
        }
        groups.push(format_variant_group(&variants));
    }
    changed.then(|| groups.join(" AND "))
}

/// Second pass for questions only, after the literal AND search returned
/// nothing. Keep every content term, including dates and negations. A single
/// common word must never turn an unrelated question into a keyword hit.
pub fn question_terms(query: &str) -> Option<String> {
    let mut words = query.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty());
    let first = words.next()?.to_lowercase();
    if !matches!(first.as_str(), "what" | "which" | "when" | "where" | "why" | "who" | "how"
        | "was" | "welche" | "welcher" | "welches" | "welchen" | "wann" | "wo" | "warum" | "wer" | "wie") {
        return None;
    }
    let terms: Vec<_> = words.filter(|w| !matches!(w.to_lowercase().as_str(),
        "a" | "an" | "the" | "is" | "are" | "was" | "were" | "do" | "does" | "did" | "of" | "in" | "and"
        | "der" | "die" | "das" | "den" | "dem" | "des" | "ein" | "eine" | "einer" | "einem" | "einen"
        | "ist" | "sind" | "war" | "waren" | "hat" | "haben" | "hatte" | "hatten" | "von" | "im" | "und"))
        .collect();
    let mut distinctive = terms.iter().filter(|w| {
        (w.chars().count() >= 4 && w.chars().any(char::is_alphabetic)) || is_all_caps_acronym(w)
    });
    let first = distinctive.next()?;
    distinctive.any(|w| !w.eq_ignore_ascii_case(first)).then(|| terms.join(" "))
}

/// Precise keyword retrieval (AND of all prefix tokens, BM25 order).
///
/// Used alongside dense search in RRF fusion. OR-fallback hits are
/// deliberately excluded there: benchmarks on the 260-page history textbook
/// and the English/German exercise sheets showed OR matches inject enough
/// noise into RRF to lower MRR (0.90 vs 0.95–0.97 for dense + precise FTS).
#[cfg(test)]
pub fn fts_search_precise(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query: &str,
    top_k: usize,
) -> Result<Vec<ScoredRow>, String> {
    fts_search_precise_with_role_filter(conn, subject, grade, topic, file, query, top_k, true)
}

#[allow(clippy::too_many_arguments)]
pub fn fts_search_precise_with_role_filter(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query: &str,
    top_k: usize,
    keep_non_content: bool,
) -> Result<Vec<ScoredRow>, String> {
    if top_k == 0 {
        return Ok(Vec::new());
    }
    let tokens = fts_prefix_tokens(query);
    if tokens.is_empty() {
        return Ok(Vec::new());
    }
    let and_query = tokens.join(" AND ");
    run_fts_match(conn, subject, grade, topic, file, &and_query, top_k, keep_non_content)
}

/// Hybrid FTS retrieval following Lore's strict-first expansion ladder:
/// 1. exact + orthographic AND (`ß`/`ss`, `ae`/`oe`/`ue`)
/// 2. ALL-CAPS acronym + dictionary-free German compound splitting
/// 3. question fallback (returns `precise_empty = true` when passes 1–2 missed)
/// 4. lightweight stemming AND fallback when still below `top_k`
#[allow(clippy::too_many_arguments)]
pub fn fts_search_hybrid_with_role_filter(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query: &str,
    top_k: usize,
    keep_non_content: bool,
) -> Result<(Vec<ScoredRow>, bool), String> {
    if top_k == 0 {
        return Ok((Vec::new(), true));
    }
    let mut hits = fts_search_precise_with_role_filter(
        conn,
        subject,
        grade,
        topic,
        file,
        query,
        top_k,
        keep_non_content,
    )?;
    if hits.len() < top_k {
        if let Some(expanded) = alias_expanded_fts_query(query) {
            append_fts_match(
                &mut hits,
                conn,
                subject,
                grade,
                topic,
                file,
                &expanded,
                top_k,
                keep_non_content,
            )?;
        }
    }
    let precise_empty = hits.is_empty();
    if precise_empty {
        if let Some(terms) = question_terms(query) {
            hits = fts_search_precise_with_role_filter(
                conn,
                subject,
                grade,
                topic,
                file,
                &terms,
                top_k,
                keep_non_content,
            )?;
            if hits.len() < top_k {
                if let Some(expanded) = alias_expanded_fts_query(&terms) {
                    append_fts_match(
                        &mut hits,
                        conn,
                        subject,
                        grade,
                        topic,
                        file,
                        &expanded,
                        top_k,
                        keep_non_content,
                    )?;
                }
            }
        }
    }
    if hits.len() < top_k {
        if let Some(stemmed) = stemmed_fts_query(query) {
            append_fts_match(
                &mut hits,
                conn,
                subject,
                grade,
                topic,
                file,
                &stemmed,
                top_k,
                keep_non_content,
            )?;
        }
    }
    Ok((hits, precise_empty))
}

#[allow(clippy::too_many_arguments)]
fn append_fts_match(
    hits: &mut Vec<ScoredRow>,
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    fts_query: &str,
    top_k: usize,
    keep_non_content: bool,
) -> Result<(), String> {
    let seen: std::collections::HashSet<i64> = hits.iter().map(|h| h.row.chunk_id).collect();
    for row in run_fts_match(conn, subject, grade, topic, file, fts_query, top_k, keep_non_content)? {
        if !seen.contains(&row.row.chunk_id) {
            hits.push(row);
            if hits.len() >= top_k {
                break;
            }
        }
    }
    Ok(())
}

/// Keyword-only retrieval: FTS5 BM25 with an OR fallback when the precise AND
/// query has no hits (retained for tests and standalone keyword search).
#[cfg(test)]
pub fn fts_search(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query: &str,
    top_k: usize,
) -> Result<Vec<ScoredRow>, String> {
    if top_k == 0 {
        return Ok(Vec::new());
    }
    let tokens = fts_prefix_tokens(query);
    if tokens.is_empty() {
        return Ok(Vec::new());
    }
    let and_query = tokens.join(" AND ");
    let results = run_fts_match(conn, subject, grade, topic, file, &and_query, top_k, true)?;
    if !results.is_empty() || tokens.len() == 1 {
        return Ok(results);
    }
    let or_query = tokens.join(" OR ");
    run_fts_match(conn, subject, grade, topic, file, &or_query, top_k, true)
}

#[allow(clippy::too_many_arguments)]
fn run_fts_match(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    fts_query: &str,
    top_k: usize,
    keep_non_content: bool,
) -> Result<Vec<ScoredRow>, String> {
    let has_fts_meta = table_has_column(conn, "fts", "section_label").unwrap_or(false);
    let rank_expr = if has_fts_meta {
        "bm25(fts, 1.0, 2.5, 2.0)"
    } else {
        "bm25(fts)"
    };
    let (sec_expr, kind_expr, role_expr, has_role) = optional_meta_exprs(conn, "c");
    let role_clause = if has_role {
        "AND (?7 = 1 OR c.role IS NULL OR lower(c.role) NOT IN ('front_matter', 'front-matter', 'contents', 'toc'))"
    } else {
        ""
    };
    let sql = format!(
        "SELECT c.chunk_id, c.subject, c.grade, c.topic, c.source_file, c.page, c.lang, c.text,
                {sec_expr}, {kind_expr}, {role_expr},
                {rank_expr} AS rank
         FROM fts
         JOIN chunks c ON c.chunk_id = fts.rowid
         WHERE fts MATCH ?4
           AND c.subject = ?1
           AND (?2 IS NULL OR c.grade = ?2)
           AND (?3 IS NULL OR c.topic = ?3)
           AND (?5 IS NULL OR c.source_file = ?5)
           {role_clause}
         ORDER BY rank
         LIMIT ?6"
    );
    let mut stmt = conn.prepare_cached(&sql).map_err(|e| e.to_string())?;
    let map_row = |r: &rusqlite::Row<'_>| {
        Ok((
            StoredChunkRow {
                chunk_id: r.get(0)?,
                subject: r.get(1)?,
                grade: r.get(2)?,
                topic: r.get(3)?,
                source_file: r.get(4)?,
                page: r.get(5)?,
                lang: r.get(6)?,
                text: r.get(7)?,
                section_label: r.get(8)?,
                kind: r.get(9)?,
                role: r.get(10)?,
            },
            r.get::<_, f64>(11)?,
        ))
    };
    let rows = if has_role {
        stmt.query_map(
            params![
                subject,
                grade,
                topic,
                fts_query,
                file,
                top_k as i64,
                i64::from(keep_non_content)
            ],
            map_row,
        )
    } else {
        stmt.query_map(
            params![subject, grade, topic, fts_query, file, top_k as i64],
            map_row,
        )
    }
    .map_err(|e| e.to_string())?;

    let mut scored: Vec<ScoredRow> = Vec::new();
    for row in rows {
        let (row, bm25) = row.map_err(|e| e.to_string())?;
        // bm25() returns lower=better (matches are ≤ 0, strong matches more
        // negative). Flip the sign so the exposed score is higher=better and
        // monotonic with the bm25 ranking. RRF only consumes ranks, this just
        // keeps the legacy `ScoredChunk.score` field honest.
        let score = 1.0 - bm25 as f32;
        scored.push(ScoredRow { row, score });
    }
    Ok(scored)
}

/// Apply the dense-only confidence floor. Keyword hits are authoritative: keep
/// the full dense candidate list when FTS matched. With no FTS hits, abstain
/// when even the best dense score is below the floor, otherwise drop the weak
/// semantic tail. `dense` is expected in descending cosine order.
pub fn filter_dense_by_floor(
    mut dense: Vec<ScoredRow>,
    fts_empty: bool,
    floor: f32,
) -> Vec<ScoredRow> {
    if floor <= 0.0 || !fts_empty || dense.is_empty() {
        return dense;
    }
    let best = dense
        .iter()
        .map(|row| row.score)
        .fold(f32::NEG_INFINITY, f32::max);
    if best < floor {
        return Vec::new();
    }
    dense.retain(|row| row.score >= floor);
    dense
}

/// Reciprocal-rank fusion of two ranked lists.
pub fn fuse(dense: Vec<ScoredRow>, fts: Vec<ScoredRow>, top_k: usize) -> Vec<ScoredRow> {
    const K: f32 = 60.0;
    let mut fused: std::collections::HashMap<i64, (f32, ScoredRow)> =
        std::collections::HashMap::new();
    for (rank, row) in dense.into_iter().enumerate() {
        let entry = fused.entry(row.row.chunk_id).or_insert((0.0, row));
        entry.0 += 1.0 / (K + rank as f32 + 1.0);
    }
    for (rank, row) in fts.into_iter().enumerate() {
        let entry = fused.entry(row.row.chunk_id).or_insert((0.0, row));
        entry.0 += 1.0 / (K + rank as f32 + 1.0);
    }
    let mut out: Vec<ScoredRow> = fused
        .into_values()
        .map(|(score, entry)| ScoredRow {
            score,
            row: entry.row,
        })
        .collect();
    out.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.row.chunk_id.cmp(&b.row.chunk_id))
    });
    out.truncate(top_k);
    out
}

// ---- embedder identity marker (re-index detection) ----

const META_EMBEDDER_ID: &str = "embedder_id";
const META_CHUNKER_VERSION: &str = "chunker_version";

pub fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    use rusqlite::OptionalExtension;
    conn.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| {
        r.get::<_, String>(0)
    })
    .optional()
    .map_err(|e| e.to_string())
}

fn chunk_total(conn: &Connection) -> Result<i64, String> {
    conn.query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

pub fn is_index_outdated(
    conn: &Connection,
    embedder_id: &str,
    chunker_version: &str,
) -> Result<bool, String> {
    let same_embedder = get_meta(conn, META_EMBEDDER_ID)?.as_deref() == Some(embedder_id);
    let same_chunker = get_meta(conn, META_CHUNKER_VERSION)?.as_deref() == Some(chunker_version);
    Ok(!(same_embedder && same_chunker))
}

/// Virtual Lore documents that an outdated-index reset would delete. They have
/// no PDF copy in the vault, so callers must warn and obtain confirmation
/// before discarding them.
pub fn outdated_lore_documents(
    conn: &Connection,
    embedder_id: &str,
    chunker_version: &str,
) -> Result<Vec<VirtualDocumentRef>, String> {
    if !is_index_outdated(conn, embedder_id, chunker_version)? {
        return Ok(Vec::new());
    }
    if !table_exists(conn, "documents")? {
        return Ok(Vec::new());
    }
    let mut stmt = conn
        .prepare(
            "SELECT c.subject, c.grade, c.topic, c.source_file
             FROM chunks c
             JOIN documents d ON d.doc_key = c.doc_key
             WHERE d.fingerprint LIKE 'lore:%'
             GROUP BY c.subject, c.grade, c.topic, c.source_file
             ORDER BY c.subject, c.grade, c.topic, c.source_file",
        )
        .map_err(|e| format!("Failed to inspect imported Lore books: {e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok(VirtualDocumentRef {
                subject: r.get(0)?,
                grade: r.get(1)?,
                topic: r.get(2)?,
                filename: r.get(3)?,
            })
        })
        .map_err(|e| format!("Failed to inspect imported Lore books: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to inspect imported Lore books: {e}"))
}

/// Clear the whole index when it was built with a different embedding model
/// or chunker version (different model vectors are not comparable; old chunks
/// should be rebuilt with the current chunking). Returns true if reset.
pub fn reset_if_index_outdated(
    conn: &Connection,
    embedder_id: &str,
    chunker_version: &str,
) -> Result<bool, String> {
    if !is_index_outdated(conn, embedder_id, chunker_version)? {
        return Ok(false);
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM documents", [])
        .map_err(|e| e.to_string())?;
    if chunk_total(conn)? > 0 {
        tx.execute("DELETE FROM chunks", [])
            .map_err(|e| e.to_string())?;
    }
    for (key, value) in [
        (META_EMBEDDER_ID, embedder_id),
        (META_CHUNKER_VERSION, chunker_version),
    ] {
        tx.execute(
            "INSERT INTO meta(key, value) VALUES(?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(true)
}

/// Reject queries against an index built with a different embedding model.
pub fn assert_embedder(conn: &Connection, embedder_id: &str) -> Result<(), String> {
    if chunk_total(conn)? == 0 {
        return Ok(());
    }
    if get_meta(conn, META_EMBEDDER_ID)?.as_deref() == Some(embedder_id) {
        return Ok(());
    }
    Err("The knowledge index was built with a different embedding model. Run \"Scan & Import\" in Datenbanken to re-index.".to_string())
}

// ---- blob helpers (little-endian f32) ----

fn vec_to_blob(vec: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vec.len() * 4);
    for f in vec {
        out.extend_from_slice(&f.to_le_bytes());
    }
    out
}

/// Dot product against a little-endian f32 blob, without allocating a Vec.
fn dot_blob(query: &[f32], blob: &[u8]) -> f32 {
    let mut acc = [0.0_f32; 8];
    let (q_chunks, q_rem) = query.as_chunks::<8>();
    let (b_chunks, b_rem) = blob.as_chunks::<32>();
    for (left, bytes) in q_chunks.iter().zip(b_chunks) {
        let (lanes, _) = bytes.as_chunks::<4>();
        for lane in 0..8 {
            acc[lane] += left[lane] * f32::from_le_bytes(lanes[lane]);
        }
    }
    let mut sum: f32 = acc.into_iter().sum();
    for (left, bytes) in q_rem.iter().zip(b_rem.as_chunks::<4>().0) {
        sum += left * f32::from_le_bytes(*bytes);
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let conn = open(dir.path().to_str().unwrap()).unwrap();
        (dir, conn)
    }

    fn insert(conn: &Connection, topic: &str, source: &str, text: &str, hash: &str) {
        replace_document(
            conn,
            "English",
            "9",
            topic,
            source,
            &[(text.into(), 1, "en".into(), vec![1.0, 0.0])],
            hash,
        )
        .unwrap();
    }

    #[test]
    fn review_only_updates_selected_pages_and_rejects_stale_files() {
        let (_dir, conn) = fixture();
        let meta = super::super::FolderMeta { subject: "History".into(), grade: "9".into(), topic: "Rome".into() };
        let row = |text: &str, page| (text.to_owned(), page, "deu".into(), vec![1.0, 0.0]);
        replace_document(&conn, "History", "9", "Rome", "a.pdf", &[row("Original", 1), row("Typo", 2)], "abc").unwrap();
        let lookup = |q: &str| fts_search_precise(&conn, "History", None, None, None, q, 5).unwrap();
        let id = lookup("Original")[0].row.chunk_id;
        let original_vector = || conn.query_row("SELECT vec FROM vecs WHERE chunk_id=?1", [id],
            |r| r.get::<_, Vec<u8>>(0)).unwrap();
        let before = original_vector();
        let edit = [row("Überprüfung", 2)];
        assert!(replace_reviewed_pages(&conn, &meta, "a.pdf", "stale", &edit).is_err());
        assert_eq!(lookup("Typo").len(), 1);
        replace_reviewed_pages(&conn, &meta, "a.pdf", "abc", &edit).unwrap();
        assert!(lookup("Typo").is_empty());
        assert_eq!(lookup("Überprüfung")[0].row.page, 2);
        assert_eq!(lookup("Original")[0].row.chunk_id, id);
        assert_eq!(original_vector(), before);
        assert_eq!(dense_search(&conn, "History", None, None, None, &[1.0, 0.0], 5).unwrap().len(), 2);
    }

    #[test]
    fn incomplete_recheck_preserves_rows_but_allows_targeted_retry() {
        let (_dir, conn) = fixture();
        let key = document_key("English", "9", "Grammar", "a.pdf");
        insert(&conn, "Grammar", "a.pdf", "original", "abc");
        insert(&conn, "Grammar", "b.pdf", "other", "def");
        mark_pdf_for_retry(&conn, &key, "abc").unwrap();
        assert!(!document_unchanged(&conn, &key, "abc").unwrap());
        assert_eq!(chunk_total(&conn).unwrap(), 2);
        assert!(document_unchanged(&conn, &document_key("English", "9", "Grammar", "b.pdf"), "def").unwrap());
        insert(&conn, "Grammar", "a.pdf", "recovered", "abc");
        assert!(document_unchanged(&conn, &key, "abc").unwrap());
    }

    #[test]
    fn unchanged_documents_are_skipped_and_replacements_refresh_all_indexes() {
        let (_dir, conn) = fixture();
        let key = document_key("English", "9", "Grammar", "lesson.pdf");
        insert(&conn, "Grammar", "lesson.pdf", "oldvocabulary", "hash-one");
        assert!(document_unchanged(&conn, &key, "hash-one").unwrap());
        assert!(!document_unchanged(&conn, &key, "hash-two").unwrap());
        insert(&conn, "Grammar", "lesson.pdf", "newvocabulary", "hash-two");
        assert_eq!(chunk_total(&conn).unwrap(), 1);
        assert!(
            fts_search(&conn, "English", None, None, None, "oldvocabulary", 5)
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            fts_search(&conn, "English", None, None, None, "newvocabulary", 5)
                .unwrap()
                .len(),
            1
        );
        let vectors: i64 = conn
            .query_row("SELECT COUNT(*) FROM vecs", [], |r| r.get(0))
            .unwrap();
        assert_eq!(vectors, 1);
    }

    #[test]
    fn external_deletions_prune_chunks_vectors_fts_and_fingerprints() {
        let (_dir, conn) = fixture();
        insert(
            &conn,
            "Grammar",
            "removed.pdf",
            "removedvocabulary",
            "hash-one",
        );
        insert(&conn, "Grammar", "kept.pdf", "keptvocabulary", "hash-two");
        let kept = document_key("English", "9", "Grammar", "kept.pdf");
        retain_documents(&conn, &std::collections::HashSet::from([kept.clone()])).unwrap();
        assert_eq!(chunk_total(&conn).unwrap(), 1);
        assert!(document_unchanged(&conn, &kept, "hash-two").unwrap());
        assert!(!document_unchanged(
            &conn,
            &document_key("English", "9", "Grammar", "removed.pdf"),
            "hash-one"
        )
        .unwrap());
        assert!(
            fts_search(&conn, "English", None, None, None, "removedvocabulary", 5)
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            dense_search(&conn, "English", None, None, None, &[1.0, 0.0], 5)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn read_only_connections_can_run_dense_and_fts_queries() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        {
            let conn = open(vault).unwrap();
            insert(&conn, "Grammar", "lesson.pdf", "vocabulary", "hash-one");
        }
        let conn = open_read_only(vault).unwrap();
        assert_eq!(
            dense_search(&conn, "English", None, None, None, &[1.0, 0.0], 5)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            fts_search(&conn, "English", None, None, None, "vocabulary", 5)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn dense_search_keeps_only_the_best_top_k_in_descending_order() {
        let (_dir, conn) = fixture();
        let rows = [
            ("best", vec![1.0f32, 0.0]),
            ("middle", vec![0.8, 0.6]),
            ("worst", vec![0.0, 1.0]),
        ];
        for (index, (text, vector)) in rows.into_iter().enumerate() {
            replace_document(
                &conn,
                "English",
                "9",
                "Vectors",
                &format!("file-{index}.pdf"),
                &[(text.into(), 1, "en".into(), vector)],
                "hash",
            )
            .unwrap();
        }

        let top = dense_search(
            &conn,
            "English",
            Some("9"),
            Some("Vectors"),
            None,
            &[1.0, 0.0],
            2,
        )
        .unwrap();
        assert_eq!(top.len(), 2);
        assert_eq!(top[0].row.text, "best");
        assert_eq!(top[1].row.text, "middle");
        assert!(top[0].score >= top[1].score);
    }

    #[test]
    fn resolve_file_hierarchy_matches_synthetic_and_explicit_scopes() {
        assert_eq!(
            resolve_file_hierarchy(None, None, "Test.pdf").unwrap(),
            ("Test".to_string(), "Test".to_string())
        );
        assert_eq!(
            resolve_file_hierarchy(Some("9"), None, "Test.pdf").unwrap(),
            ("9".to_string(), "Test".to_string())
        );
        assert_eq!(
            resolve_file_hierarchy(Some("9"), Some("Grammatik"), "Test.pdf").unwrap(),
            ("9".to_string(), "Grammatik".to_string())
        );
        assert!(resolve_file_hierarchy(None, Some("Grammatik"), "Test.pdf").is_err());
        assert_eq!(resolve_query_scope(None, None, None).unwrap(), (None, None));
        assert_eq!(
            resolve_query_scope(Some("9"), None, None).unwrap(),
            (Some("9".to_string()), None)
        );
        assert_eq!(
            resolve_query_scope(None, None, Some("Test.pdf")).unwrap(),
            (Some("Test".to_string()), Some("Test".to_string()))
        );
    }

    #[test]
    fn same_named_pdfs_at_each_depth_retrieve_only_the_selected_document() {
        let (_dir, conn) = fixture();
        let insert_at = |grade: &str, topic: &str, text: &str, hash: &str| {
            replace_document(
                &conn,
                "English",
                grade,
                topic,
                "Test.pdf",
                &[(text.into(), 1, "de".into(), vec![1.0, 0.0])],
                hash,
            )
            .unwrap();
        };
        insert_at("Test", "Test", "subjektblatt gemeinsam", "h1");
        insert_at("9", "Test", "notenblatt gemeinsam", "h2");
        insert_at("9", "Grammatik", "themablat gemeinsam", "h3");
        insert_at("10", "Test", "zehnblatt gemeinsam", "h4");

        let cases = [
            (None, None, "subjektblatt"),
            (Some("9"), None, "notenblatt"),
            (Some("9"), Some("Grammatik"), "themablat"),
            (Some("10"), None, "zehnblatt"),
        ];
        for (grade, topic, expected_text) in cases {
            let (resolved_grade, resolved_topic) =
                resolve_query_scope(grade, topic, Some("Test.pdf")).unwrap();
            let dense = dense_search(
                &conn,
                "English",
                resolved_grade.as_deref(),
                resolved_topic.as_deref(),
                Some("Test.pdf"),
                &[1.0, 0.0],
                10,
            )
            .unwrap();
            assert_eq!(dense.len(), 1, "dense for {:?}/{:?}", grade, topic);
            assert!(dense[0].row.text.contains(expected_text));
            let fts = fts_search_precise(
                &conn,
                "English",
                resolved_grade.as_deref(),
                resolved_topic.as_deref(),
                Some("Test.pdf"),
                expected_text,
                10,
            )
            .unwrap();
            assert_eq!(fts.len(), 1, "fts for {:?}/{:?}", grade, topic);
            assert!(fts[0].row.text.contains(expected_text));
            let fused = fuse(dense, fts, 10);
            assert_eq!(fused.len(), 1, "fused for {:?}/{:?}", grade, topic);
            assert!(fused[0].row.text.contains(expected_text));
        }

        // Folder-wide selections keep their wildcard semantics.
        let all_subject =
            dense_search(&conn, "English", None, None, None, &[1.0, 0.0], 10).unwrap();
        assert_eq!(all_subject.len(), 4);
        let all_grade =
            dense_search(&conn, "English", Some("9"), None, None, &[1.0, 0.0], 10).unwrap();
        assert_eq!(all_grade.len(), 2);
        assert!(all_grade
            .iter()
            .all(|row| row.row.source_file == "Test.pdf"));
    }

    #[test]
    fn same_named_pdfs_in_other_topics_survive_scoped_deletion() {
        let (_dir, conn) = fixture();
        insert(&conn, "Grammar", "lesson.pdf", "grammar", "hash-one");
        insert(&conn, "Writing", "lesson.pdf", "writing", "hash-two");
        delete_document_by_source(&conn, "English", Some("9"), Some("Grammar"), "lesson.pdf")
            .unwrap();
        assert_eq!(chunk_total(&conn).unwrap(), 1);
        assert!(document_unchanged(
            &conn,
            &document_key("English", "9", "Writing", "lesson.pdf"),
            "hash-two"
        )
        .unwrap());
    }

    #[test]
    fn topic_without_grade_is_rejected_without_deleting_rows() {
        let (_dir, conn) = fixture();
        insert(&conn, "Grammar", "lesson.pdf", "grammar", "hash-one");
        let key = document_key("English", "9", "Grammar", "lesson.pdf");
        assert!(delete_hierarchy(&conn, "English", None, Some("Grammar")).is_err());
        assert!(
            delete_document_by_source(&conn, "English", None, Some("Grammar"), "lesson.pdf")
                .is_err()
        );
        assert_eq!(chunk_total(&conn).unwrap(), 1);
        assert!(document_unchanged(&conn, &key, "hash-one").unwrap());
        assert_eq!(
            source_chunk_count(&conn, "English", "9", "Grammar", "lesson.pdf").unwrap(),
            1
        );
        assert_eq!(
            source_chunk_count(&conn, "English", "9", "Grammar", "missing.pdf").unwrap(),
            0
        );
    }

    #[test]
    fn fuse_breaks_equal_scores_by_chunk_id_deterministically() {
        let row = |id: i64| ScoredRow {
            row: StoredChunkRow {
                chunk_id: id,
                subject: "English".into(),
                grade: "9".into(),
                topic: "Grammar".into(),
                source_file: format!("file-{id}.pdf"),
                page: 1,
                lang: "en".into(),
                text: format!("chunk {id}"),
                section_label: None,
                kind: None,
                role: None,
            },
            score: 0.0,
        };
        // Both chunks get the same two reciprocal ranks, one from each list.
        let fused = fuse(vec![row(5), row(3)], vec![row(3), row(5)], 2);
        assert_eq!(
            fused
                .iter()
                .map(|item| item.row.chunk_id)
                .collect::<Vec<_>>(),
            vec![3, 5]
        );
        let reversed = fuse(vec![row(3), row(5)], vec![row(5), row(3)], 2);
        assert_eq!(
            reversed
                .iter()
                .map(|item| item.row.chunk_id)
                .collect::<Vec<_>>(),
            vec![3, 5]
        );
    }

    #[test]
    fn retain_documents_keeps_foreign_pdf_rows_seen_and_lore_virtual_docs() {
        let (_dir, conn) = fixture();
        insert(&conn, "Grammar", "kept.pdf", "keptvocabulary", "hash-one");
        // An ordinary on-disk PDF missing from the scan is pruned.
        insert(&conn, "Grammar", "gone.pdf", "gonevocabulary", "hash-two");
        // A Lore-imported virtual document (no PDF on disk) survives scan retention.
        replace_document(
            &conn,
            "English",
            "9",
            "Grammar",
            "book.lore",
            &[("lore text".into(), 1, "de".into(), vec![1.0, 0.0])],
            "lore:demo:abc123",
        )
        .unwrap();
        let kept = document_key("English", "9", "Grammar", "kept.pdf");
        retain_documents(&conn, &std::collections::HashSet::from([kept.clone()])).unwrap();
        assert!(document_unchanged(&conn, &kept, "hash-one").unwrap());
        assert!(!document_unchanged(
            &conn,
            &document_key("English", "9", "Grammar", "gone.pdf"),
            "hash-two"
        )
        .unwrap());
        let lore_key = document_key("English", "9", "Grammar", "book.lore");
        assert!(document_unchanged(&conn, &lore_key, "lore:demo:abc123").unwrap());
        assert_eq!(chunk_total(&conn).unwrap(), 2);
    }

    #[test]
    fn embedding_model_or_chunker_changes_clear_fingerprints_too() {
        let (_dir, conn) = fixture();
        assert!(reset_if_index_outdated(&conn, "model-one", "chunker-v1").unwrap());
        insert(&conn, "Grammar", "lesson.pdf", "grammar", "hash-one");
        // Same embedder + chunker keeps the index and fingerprints.
        assert!(!reset_if_index_outdated(&conn, "model-one", "chunker-v1").unwrap());
        assert_eq!(chunk_total(&conn).unwrap(), 1);
        // A new embedder clears everything.
        assert!(reset_if_index_outdated(&conn, "model-two", "chunker-v1").unwrap());
        assert_eq!(chunk_total(&conn).unwrap(), 0);
        assert!(!document_unchanged(
            &conn,
            &document_key("English", "9", "Grammar", "lesson.pdf"),
            "hash-one"
        )
        .unwrap());
        // A new chunker version alone also clears everything.
        insert(&conn, "Grammar", "lesson.pdf", "grammar", "hash-one");
        assert!(reset_if_index_outdated(&conn, "model-two", "chunker-v2").unwrap());
        assert_eq!(chunk_total(&conn).unwrap(), 0);
        assert!(!document_unchanged(
            &conn,
            &document_key("English", "9", "Grammar", "lesson.pdf"),
            "hash-one"
        )
        .unwrap());
    }

    #[test]
    fn reports_virtual_lore_books_before_an_outdated_index_reset() {
        let (_dir, conn) = fixture();
        assert!(reset_if_index_outdated(&conn, "model-one", "chunker-v1").unwrap());
        insert(&conn, "Grammar", "lesson.pdf", "grammar", "hash-one");
        replace_document(
            &conn,
            "English",
            "9",
            "Grammar",
            "book-a.lore",
            &[("lore a".into(), 1, "de".into(), vec![1.0, 0.0])],
            "lore:demo:a",
        )
        .unwrap();
        replace_document(
            &conn,
            "English",
            "10",
            "Writing",
            "book-b.lore",
            &[("lore b".into(), 1, "de".into(), vec![1.0, 0.0])],
            "lore:demo:b",
        )
        .unwrap();

        assert!(!is_index_outdated(&conn, "model-one", "chunker-v1").unwrap());
        assert!(outdated_lore_documents(&conn, "model-one", "chunker-v1")
            .unwrap()
            .is_empty());

        assert!(is_index_outdated(&conn, "model-two", "chunker-v1").unwrap());
        let lore = outdated_lore_documents(&conn, "model-two", "chunker-v1").unwrap();
        assert_eq!(lore.len(), 2);
        assert!(lore
            .iter()
            .any(|book| book.filename == "book-a.lore" && book.grade == "9"));
        assert!(lore
            .iter()
            .any(|book| book.filename == "book-b.lore" && book.grade == "10"));

        assert!(is_index_outdated(&conn, "model-one", "chunker-v2").unwrap());
        assert_eq!(
            outdated_lore_documents(&conn, "model-one", "chunker-v2")
                .unwrap()
                .len(),
            2
        );
        assert!(reset_if_index_outdated(&conn, "model-two", "chunker-v1").unwrap());
        assert!(outdated_lore_documents(&conn, "model-two", "chunker-v1")
            .unwrap()
            .is_empty());
        assert_eq!(chunk_total(&conn).unwrap(), 0);
    }

    #[test]
    fn rejects_traversing_database_roots() {
        let vault = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(vault.path().join("SubjectDBs")).unwrap();
        // Parent components are forbidden independently of whether the file exists.
        assert!(checked_db_path(vault.path().join("../other").to_str().unwrap()).is_err());
    }

    #[test]
    fn dense_floor_abstains_when_best_is_weak_and_drops_weak_tail_without_keyword_hits() {
        let scored = |id: i64, score: f32| ScoredRow {
            row: StoredChunkRow {
                chunk_id: id,
                subject: "English".into(),
                grade: "9".into(),
                topic: "Grammar".into(),
                source_file: format!("file-{id}.pdf"),
                page: 1,
                lang: "en".into(),
                text: format!("chunk {id}"),
                section_label: None,
                kind: None,
                role: None,
            },
            score,
        };
        let dense = || vec![scored(1, 0.61), scored(2, 0.40), scored(3, 0.20)];
        // Keyword hits keep the full dense list untouched.
        assert_eq!(filter_dense_by_floor(dense(), false, 0.45).len(), 3);
        // Dense-only: weak tail is dropped, strong hits remain.
        let kept = filter_dense_by_floor(dense(), true, 0.45);
        assert_eq!(
            kept.iter().map(|r| r.row.chunk_id).collect::<Vec<_>>(),
            vec![1]
        );
        // Dense-only with no candidate above the floor abstains.
        assert!(
            filter_dense_by_floor(vec![scored(4, 0.30), scored(5, 0.10)], true, 0.45).is_empty()
        );
        // A disabled floor (0.0) leaves results unchanged.
        assert_eq!(filter_dense_by_floor(dense(), true, 0.0).len(), 3);
    }

    #[test]
    fn replay_method_bank_questions_keeps_literal_hits_and_recovers_missing_titles() {
        for (lang, raw, prefix) in [
            ("de", include_str!("../../../public/method-bank.de.json"), "Was ist"),
            ("en", include_str!("../../../public/method-bank.json"), "What is"),
        ] {
            let (_dir, conn) = fixture();
            let entries: Vec<serde_json::Value> = serde_json::from_str(raw).unwrap();
            for entry in &entries {
                let title = entry["title"].as_str().unwrap();
                let summary = entry["summary"].as_str().unwrap();
                insert(&conn, "Methods", entry["id"].as_str().unwrap(), &format!("{title}\n{summary}"), "fixture");
            }
            let search = |q: &str| fts_search_precise(&conn, "English", Some("9"), None, None, q, 10).unwrap();
            let (mut before, mut after, mut wrong) = (0, 0, 0);
            for entry in &entries {
                let q = format!("{prefix} {}?", entry["title"].as_str().unwrap());
                let expected = entry["id"].as_str().unwrap();
                let mut hits = search(&q);
                if hits.first().is_some_and(|hit| hit.row.source_file == expected) { before += 1; }
                if hits.is_empty() {
                    if let Some(terms) = question_terms(&q) {
                        hits = search(&terms);
                        if hits.first().is_some_and(|hit| hit.row.source_file != expected) { wrong += 1; }
                    }
                }
                if hits.first().is_some_and(|hit| hit.row.source_file == expected) { after += 1; }
            }
            eprintln!("{lang}: keyword hit@1 {before} -> {after} of {}, new incorrect first hits {wrong}", entries.len());
            assert!(after > before);
            assert_eq!(wrong, 0);
        }
    }

    #[test]
    fn questions_recover_bilingual_evidence_but_require_all_content_terms() {
        let (_dir, conn) = fixture();
        insert(&conn, "History", "a.pdf", "Metöken: Rechte und Pflichten", "h1");
        insert(&conn, "History", "b.pdf", "Rechte der Bürger", "h2");
        insert(&conn, "Science", "c.pdf", "Water cycle: evaporation", "h3");
        for (question, source) in [("Welche Rechte hatten die Metöken?", "a.pdf"), ("What is the water cycle?", "c.pdf")] {
            let search = |q| fts_search_precise(&conn, "English", Some("9"), None, None, q, 5).unwrap();
            assert!(search(question).is_empty());
            let terms = question_terms(question).unwrap();
            let hits = search(&terms);
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].row.source_file, source);
        }
        assert!(question_terms("What is the answer?").is_none());
        assert!(question_terms("was ist die Klasse 9").is_none());
        assert!(question_terms("What rights did people not have in 1919?").unwrap().contains("not"));
    }

    #[test]
    fn fts_search_prefers_and_results_and_falls_back_to_or() {
        let (_dir, conn) = fixture();
        insert(
            &conn,
            "Grammar",
            "klasse9.pdf",
            "Klasse 9 Englisch Grammatik Passiv",
            "hash-1",
        );
        insert(
            &conn,
            "Grammar",
            "klasse10.pdf",
            "Klasse 10 Deutsch Aufsatz",
            "hash-2",
        );
        insert(
            &conn,
            "Grammar",
            "schule.pdf",
            "Was ist eine Klasse im Schulsystem",
            "hash-3",
        );

        // Both terms are present in exactly one document. The OR fallback must
        // not run here, otherwise the other "Klasse" documents would appear.
        let precise = fts_search(&conn, "English", None, None, None, "Klasse 9", 10).unwrap();
        assert_eq!(precise.len(), 1);
        assert!(precise[0].row.text.contains("Klasse 9"));

        // A conversational query has no document containing every term, so
        // the AND query is empty and the OR fallback retrieves keyword hits.
        let conversational = fts_search(
            &conn,
            "English",
            None,
            None,
            None,
            "was ist die Klasse 9",
            10,
        )
        .unwrap();
        // Fusion uses precise AND-only hits so OR-fallback stopword matches
        // cannot dilute dense rankings in RRF.
        assert!(fts_search_precise(
            &conn,
            "English",
            None,
            None,
            None,
            "was ist die Klasse 9",
            10
        )
        .unwrap()
        .is_empty());
        assert_eq!(
            fts_search_precise(&conn, "English", None, None, None, "Klasse 9", 10)
                .unwrap()
                .len(),
            1
        );
        assert!(!conversational.is_empty());
        assert!(conversational
            .iter()
            .any(|row| row.row.text.contains("Klasse 9")));
    }

    #[test]
    fn fts_expands_acronyms_umlauts_compounds_and_filters_non_content_roles() {
        let (_dir, conn) = fixture();
        replace_lore_document(
            &conn,
            "History",
            "10",
            "ColdWar",
            "textbook.lore",
            "/tmp/lore",
            &[
                (
                    "Inhaltsverzeichnis zur Geschichte".into(),
                    1,
                    "deu".into(),
                    None,
                    Some("Contents".into()),
                    Some("explanation".into()),
                    Some("contents".into()),
                    vec![1.0, 0.0],
                ),
                (
                    "Die Deutsche Demokratische Republik und die Mächte.".into(),
                    10,
                    "deu".into(),
                    Some("8".into()),
                    Some("Der Bau der Mauer".into()),
                    Some("explanation".into()),
                    Some("main".into()),
                    vec![0.99, 0.0],
                ),
                (
                    "Lösung zur Aufgabe 1".into(),
                    90,
                    "deu".into(),
                    None,
                    Some("Lösungen".into()),
                    Some("solution".into()),
                    Some("solutions".into()),
                    vec![0.98, 0.0],
                ),
            ],
            "lore:demo:v3",
        )
        .unwrap();

        // Non-content filtering excludes TOC before dense top-K selection.
        let dense = dense_search_with_role_filter(
            &conn, "History", Some("10"), Some("ColdWar"), None, &[1.0, 0.0], 2, false,
        )
        .unwrap();
        assert_eq!(dense.len(), 2);
        assert!(dense.iter().all(|r| r.row.role.as_deref() != Some("contents")));

        // Explicit reference query keeps TOC.
        assert!(is_reference_query("Inhaltsverzeichnis"));
        let dense_ref = dense_search_with_role_filter(
            &conn, "History", Some("10"), Some("ColdWar"), None, &[1.0, 0.0], 1, true,
        )
        .unwrap();
        assert_eq!(dense_ref[0].row.role.as_deref(), Some("contents"));

        // Acronym + umlaut digraph + compound expansion.
        let (acronym_hits, _) = fts_search_hybrid_with_role_filter(
            &conn, "History", None, None, None, "DDR Maechte", 5, false,
        )
        .unwrap();
        assert_eq!(acronym_hits.len(), 1);
        assert!(acronym_hits[0].row.text.contains("Deutsche Demokratische Republik"));

        let (compound_hits, _) = fts_search_hybrid_with_role_filter(
            &conn, "History", None, None, None, "Mauerbau", 5, false,
        )
        .unwrap();
        assert_eq!(compound_hits.len(), 1);

        // Question fallback also expands acronyms ("DDR") and umlaut digraphs ("Maechte").
        let (q_hits, q_empty) = fts_search_hybrid_with_role_filter(
            &conn, "History", None, None, None, "Welche Maechte hatten die DDR?", 5, false,
        )
        .unwrap();
        assert!(q_empty);
        assert_eq!(q_hits.len(), 1);
        assert!(q_hits[0].row.text.contains("Deutsche Demokratische Republik"));

        // Solution penalty demotes solutions on general queries, preserves them on solution queries.
        let mut hits = dense;
        apply_hybrid_priors("Deutsche Demokratische Republik", &mut hits, crate::ai::embeddings::QueryIntent::General);
        assert_eq!(hits[0].row.role.as_deref(), Some("main"));

        // Word-boundary check: "test" must not boost "protest".
        let mut wb = vec![
            ScoredRow {
                row: StoredChunkRow {
                    chunk_id: 1,
                    subject: "History".into(),
                    grade: "10".into(),
                    topic: "ColdWar".into(),
                    source_file: "protest.pdf".into(),
                    page: 1,
                    lang: "eng".into(),
                    text: "A large protest took place.".into(),
                    section_label: Some("Protest".into()),
                    kind: None,
                    role: None,
                },
                score: 0.02,
            },
        ];
        apply_hybrid_priors("test", &mut wb, crate::ai::embeddings::QueryIntent::General);
        assert!((wb[0].score - 0.02).abs() < 1e-6);
    }

    #[test]
    fn legacy_one_column_fts_table_upgrades_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_str().unwrap();
        let db_dir = dir.path().join("SubjectDBs");
        std::fs::create_dir_all(&db_dir).unwrap();
        let raw = Connection::open(db_dir.join("index.db")).unwrap();
        raw.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE documents (doc_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
             CREATE TABLE chunks (
                 chunk_id INTEGER PRIMARY KEY, doc_key TEXT NOT NULL, subject TEXT NOT NULL,
                 grade TEXT NOT NULL, topic TEXT NOT NULL, source_file TEXT NOT NULL,
                 page INTEGER NOT NULL, lang TEXT NOT NULL, text TEXT NOT NULL
             );
             CREATE TABLE vecs (chunk_id INTEGER PRIMARY KEY, vec BLOB NOT NULL);
             CREATE VIRTUAL TABLE fts USING fts5(text, content='chunks', content_rowid='chunk_id', tokenize='unicode61');
             INSERT INTO chunks VALUES (1, 'k', 'History', '9', 'Rome', 'Caesar.pdf', 1, 'deu', 'Alea iacta est');
             INSERT INTO fts(rowid, text) VALUES (1, 'Alea iacta est');",
        )
        .unwrap();
        drop(raw);

        let upgraded = open(vault).unwrap();
        assert!(table_has_column(&upgraded, "fts", "section_label").unwrap());
        assert!(table_has_column(&upgraded, "chunks", "role").unwrap());
        let hits = fts_search_precise(&upgraded, "History", None, None, None, "Caesar", 5).unwrap();
        assert_eq!(hits.len(), 1);
    }
}
