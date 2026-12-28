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
            text TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_key);
        CREATE INDEX IF NOT EXISTS idx_chunks_hier ON chunks(subject, grade, topic);
        CREATE TABLE IF NOT EXISTS vecs (
            chunk_id INTEGER PRIMARY KEY REFERENCES chunks(chunk_id) ON DELETE CASCADE,
            vec BLOB NOT NULL
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
            text, content='chunks', content_rowid='chunk_id', tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS fts_ins AFTER INSERT ON chunks BEGIN
            INSERT INTO fts(rowid, text) VALUES (new.chunk_id, new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS fts_del AFTER DELETE ON chunks BEGIN
            INSERT INTO fts(fts, rowid, text) VALUES ('delete', old.chunk_id, old.text);
        END;
        "#,
    )
    .map_err(|e| format!("Failed to create schema: {e}"))?;
    ensure_optional_columns(conn)?;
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
    Vec<f32>,
);

/// Insert/replace a Lore-imported document while storing optional
/// `source_book_dir`, `printed_page`, and `section_label` metadata outside
/// `chunks.text` so FTS5, language detection, and embeddings remain clean.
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
                "INSERT INTO chunks (doc_key, subject, grade, topic, source_file, page, lang, text, printed_page, section_label)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )
            .map_err(|e| e.to_string())?;
        let mut insert_vec = tx
            .prepare_cached("INSERT INTO vecs (chunk_id, vec) VALUES (?1, ?2)")
            .map_err(|e| e.to_string())?;
        for (text, page, lang, printed_page, section_label, vec) in rows {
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
                    section_label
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

/// Dense retrieval: cosine over all vectors under the hierarchy filter.
///
/// The scan reads only `(chunk_id, vec)` and computes the dot product straight
/// from the little-endian blob — no per-row `Vec<f32>`. Only the best `top_k`
/// chunk ids are buffered (min-heap), and their text/metadata is fetched in a
/// second pass, so memory stays flat as a subject grows.
pub fn dense_search(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    query_vec: &[f32],
    top_k: usize,
) -> Result<Vec<ScoredRow>, String> {
    if top_k == 0 || query_vec.is_empty() {
        return Ok(Vec::new());
    }

    let mut stmt = conn
        .prepare(
            "SELECT c.chunk_id, v.vec
             FROM chunks c JOIN vecs v ON v.chunk_id = c.chunk_id
             WHERE c.subject = ?1
               AND (?2 IS NULL OR c.grade = ?2)
               AND (?3 IS NULL OR c.topic = ?3)
               AND (?4 IS NULL OR c.source_file = ?4)",
        )
        .map_err(|e| e.to_string())?;

    let expected_bytes = query_vec.len() * 4;
    let mut best: BinaryHeap<Reverse<ScoredCandidate>> = BinaryHeap::with_capacity(top_k);
    let mut rows = stmt
        .query(params![subject, grade, topic, file])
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

    let mut fetch = conn
        .prepare_cached(
            "SELECT subject, grade, topic, source_file, page, lang, text
             FROM chunks WHERE chunk_id = ?1",
        )
        .map_err(|e| e.to_string())?;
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
        .map(|w| {
            let lower = w.to_lowercase();
            // SQLite unicode61 folds ẞ ↔ ß but does not fold ß ↔ ss.
            // Emit a parenthesized OR group; callers must join tokens with
            // explicit `AND` (implicit AND after `)` is an FTS5 syntax error).
            if lower.contains('ß') || lower.contains('\u{1e9e}') {
                let ss = w.replace(['ß', '\u{1e9e}'], "ss");
                format!("(\"{w}\"* OR \"{ss}\"*)")
            } else if lower.matches("ss").count() == 1 {
                let sz = lower.replacen("ss", "ß", 1);
                format!("(\"{w}\"* OR \"{sz}\"*)")
            } else {
                format!("\"{w}\"*")
            }
        })
        .collect()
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
    let mut distinctive = terms.iter().filter(|w| w.chars().count() >= 4 && w.chars().any(char::is_alphabetic));
    let first = distinctive.next()?;
    distinctive.any(|w| !w.eq_ignore_ascii_case(first)).then(|| terms.join(" "))
}

/// Precise keyword retrieval (AND of all prefix tokens, BM25 order).
///
/// Used alongside dense search in RRF fusion. OR-fallback hits are
/// deliberately excluded there: benchmarks on the 260-page history textbook
/// and the English/German exercise sheets showed OR matches inject enough
/// noise into RRF to lower MRR (0.90 vs 0.95–0.97 for dense + precise FTS).
pub fn fts_search_precise(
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
    run_fts_match(conn, subject, grade, topic, file, &and_query, top_k)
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
    let results = run_fts_match(conn, subject, grade, topic, file, &and_query, top_k)?;
    if !results.is_empty() || tokens.len() == 1 {
        return Ok(results);
    }
    let or_query = tokens.join(" OR ");
    run_fts_match(conn, subject, grade, topic, file, &or_query, top_k)
}

fn run_fts_match(
    conn: &Connection,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
    fts_query: &str,
    top_k: usize,
) -> Result<Vec<ScoredRow>, String> {
    let sql =
        "SELECT c.chunk_id, c.subject, c.grade, c.topic, c.source_file, c.page, c.lang, c.text,
                bm25(fts) AS rank
         FROM fts
         JOIN chunks c ON c.chunk_id = fts.rowid
         WHERE fts MATCH ?4
           AND c.subject = ?1
           AND (?2 IS NULL OR c.grade = ?2)
           AND (?3 IS NULL OR c.topic = ?3)
           AND (?5 IS NULL OR c.source_file = ?5)
         ORDER BY rank
         LIMIT ?6";
    let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            params![subject, grade, topic, fts_query, file, top_k as i64],
            |r| {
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
                    },
                    r.get::<_, f64>(8)?,
                ))
            },
        )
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
}
