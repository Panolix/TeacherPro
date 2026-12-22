pub mod pdf;
pub mod chunk;
pub mod lore;
pub mod store_sqlite;
mod scan;

use crate::ai::{embeddings, reranker};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;
use tauri_plugin_fs::FsExt;

// Serialize scans and deletes so an import cannot restore rows after deletion.
static WRITE_LOCK: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

// Cooperative cancellation flag for the active scan/import (OCR + embedding).
static SCAN_CANCEL: AtomicBool = AtomicBool::new(false);

fn scan_cancelled() -> bool {
    SCAN_CANCEL.load(Ordering::Relaxed)
}

// ── Data structures ──────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Chunk {
    pub id: String,
    pub text: String,
    pub source_file: String,
    pub page: u32,
    pub subject: String,
    pub grade: String,
    pub topic: String,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScoredChunk {
    pub id: String,
    pub text: String,
    pub source: String,
    pub page: u32,
    pub subject: String,
    pub grade: String,
    pub topic: String,
    pub score: f32,
    /// Raw cosine similarity from dense retrieval (before RRF/rerank).
    /// Exposed so callers can apply confidence floors or debug rankings.
    pub dense_score: Option<f32>,
}

/// A single PDF file visible in the tree (at any folder level).
#[derive(Debug, Clone, Serialize)]
pub struct SubjectDbFile {
    pub name: String,
    pub is_embedded: bool,
    pub chunk_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubjectDbInfo {
    pub subject: String,
    pub grades: Vec<SubjectDbGrade>,
    pub files: Vec<SubjectDbFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubjectDbGrade {
    pub name: String,
    pub topics: Vec<SubjectDbTopic>,
    pub files: Vec<SubjectDbFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubjectDbTopic {
    pub name: String,
    pub chunk_count: usize,
    pub pending_pdfs: usize,
    pub files: Vec<SubjectDbFile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportResult {
    pub total_chunks: usize,
    pub processed_files: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct FolderMeta {
    pub subject: String,
    pub grade: String,
    pub topic: String,
}

fn subject_db_dir(vault_path: &str) -> PathBuf {
    PathBuf::from(vault_path).join("SubjectDBs")
}

/// Resolve SubjectDBs and refuse to use it when it is a junction/symlink that
/// points outside the vault. All destructive SubjectDB operations go through
/// this check before touching the filesystem.
fn subject_db_dir_checked(vault_path: &str) -> Result<PathBuf, String> {
    let db_dir = crate::vault_paths::resolve_within(Path::new(vault_path), &subject_db_dir(vault_path))?;
    std::fs::create_dir_all(&db_dir).map_err(|e| format!("Failed to create SubjectDBs: {e}"))?;
    let canonical_db =
        std::fs::canonicalize(&db_dir).map_err(|e| format!("Failed to resolve SubjectDBs: {e}"))?;
    let canonical_vault = std::fs::canonicalize(vault_path)
        .map_err(|e| format!("Failed to resolve vault: {e}"))?;
    if canonical_db == canonical_vault || !canonical_db.starts_with(&canonical_vault) {
        return Err("SubjectDBs resolves outside the vault.".to_string());
    }
    Ok(canonical_db)
}

fn checked_db_target(vault_path: &str, path: &Path) -> Result<PathBuf, String> {
    let root = subject_db_dir_checked(vault_path)?;
    let resolved = crate::vault_paths::resolve_within(&root, path)?;
    crate::vault_paths::ensure_no_link_components(&root, path)?;
    crate::vault_paths::ensure_no_link_components(&root, &resolved)?;
    Ok(resolved)
}

/// Validate a single folder or file name coming from the frontend.
///
/// Rejects path separators, traversal components, empty names and NUL bytes so
/// a crafted `subject`/`grade`/`topic`/`filename` can never escape the subject
/// database directory. Backslashes are only rejected on Windows, where they act
/// as path separators; on Unix they are valid (if unusual) file-name characters.
fn validate_segment(raw: &str, field: &str) -> Result<String, String> {
    if raw.is_empty() || raw == "." || raw == ".." {
        return Err(format!("Invalid {field}."));
    }
    if raw.contains('\0') || raw.contains('/') {
        return Err(format!("Invalid {field}."));
    }
    #[cfg(windows)]
    if raw.contains('\\') || raw.contains(':') || raw.ends_with([' ', '.']) {
        // A drive-relative component such as `C:` or `C:foo` has a Windows
        // path prefix: PathBuf::join replaces the vault root with it instead
        // of appending, so it must never pass as a plain folder name.
        return Err(format!("Invalid {field}."));
    }
    Ok(raw.to_string())
}

// ── Helpers ──────────────────────────────────────────────────

/// Case-insensitive PDF extension check. Users frequently import `.PDF`
/// files; the listing already accepts them, so scanning must too.
fn is_pdf_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false)
}

/// Collect immediate subdirectories, sorted by name.
fn collect_dirs(path: &Path) -> Result<Vec<std::fs::DirEntry>, String> {
    if !path.exists() { return Ok(Vec::new()); }
    let mut entries: Vec<_> = std::fs::read_dir(path)
        .map_err(|e| format!("read_dir {path:?}: {e}"))?
        .map(|entry| entry.map_err(|e| format!("read_dir entry {path:?}: {e}")))
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .collect();
    entries.sort_by_key(|e| e.file_name());
    Ok(entries)
}

/// List PDF files in a directory with embed status and real chunk counts from SQLite.
fn list_pdf_files(
    dir: &Path,
    conn: Option<&rusqlite::Connection>,
    subject: &str,
    grade: &str,
    topic: &str,
) -> Result<Vec<SubjectDbFile>, String> {
    if !dir.exists() { return Ok(Vec::new()); }
    let mut files: Vec<SubjectDbFile> = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| format!("read_dir failed: {e}"))? {
        let entry = entry.map_err(|e| format!("entry failed: {e}"))?;
        let path = entry.path();
        if !path.is_file() || !is_pdf_path(&path) { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        let chunk_count = match conn {
            Some(conn) => store_sqlite::source_chunk_count(conn, subject, grade, topic, &name)
                .map_err(|e| format!("Failed to count chunks for {name}: {e}"))?,
            None => 0,
        };
        let chunk_count = chunk_count.max(0) as usize;
        files.push(SubjectDbFile {
            name,
            is_embedded: chunk_count > 0,
            chunk_count,
        });
    }
    // Lore-imported books live only in SQLite (no PDF copy on disk). Include
    // them for this exact topic hierarchy so they stay visible and deletable.
    // Index files written by older releases predate the `documents` table;
    // scanning migrates them on open, but read-only listings must still work
    // before the next scan.
    if let Some(conn) = conn {
        let has_documents = store_sqlite::table_exists(conn, "documents")
            .map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
        if has_documents {
            let mut stmt = conn
                .prepare(
                    "SELECT c.source_file, COUNT(*)
                     FROM chunks c
                     JOIN documents d ON d.doc_key = c.doc_key
                     WHERE c.subject = ?1 AND c.grade = ?2 AND c.topic = ?3
                       AND d.fingerprint LIKE 'lore:%'
                     GROUP BY c.source_file",
                )
                .map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
            let rows = stmt
                .query_map(params![subject, grade, topic], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })
                .map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
            for row in rows {
                let (name, chunk_count) =
                    row.map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
                if files.iter().any(|file| file.name == name) {
                    continue;
                }
                let count = chunk_count.max(0) as usize;
                files.push(SubjectDbFile {
                    name,
                    is_embedded: count > 0,
                    chunk_count: count,
                });
            }
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(files)
}

fn mark_loose_pdf_status(
    conn: Option<&rusqlite::Connection>,
    subject: &str,
    grade: Option<&str>,
    files: &mut [SubjectDbFile],
) {
    for pdf in files {
        let stem = Path::new(&pdf.name).file_stem().and_then(|s| s.to_str()).unwrap_or(&pdf.name);
        let (index_grade, index_topic) = match grade {
            Some(g) => (g.to_string(), stem.to_string()),
            None => (stem.to_string(), stem.to_string()),
        };
        let chunk_count = conn
            .and_then(|conn| {
                store_sqlite::source_chunk_count(
                    conn,
                    subject,
                    &index_grade,
                    &index_topic,
                    &pdf.name,
                )
                .ok()
            })
            .unwrap_or(0)
            .max(0) as usize;
        pdf.is_embedded = chunk_count > 0;
        pdf.chunk_count = chunk_count;
    }
}

// ── subject_db_list ──────────────────────────────────────────

#[tauri::command]
pub async fn subject_db_list(vault_path: String) -> Result<Vec<SubjectDbInfo>, String> {
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    // Filesystem listings and SQLite reads can block while a scan holds the
    // write lock; keep them off the async runtime worker threads.
    tauri::async_runtime::spawn_blocking(move || subject_db_list_sync(&vault_path))
        .await
        .map_err(|e| format!("Subject DB list task failed: {e}"))?
}

fn subject_db_list_sync(vault_path: &str) -> Result<Vec<SubjectDbInfo>, String> {
    let db_dir = subject_db_dir_checked(vault_path)?;
    if !db_dir.exists() { return Ok(Vec::new()); }

    let db_path = store_sqlite::checked_db_path(vault_path)?;
    let sqlite_conn = if db_path.exists() {
        Some(store_sqlite::open_read_only(vault_path)?)
    } else {
        None
    };

    let sqlite_counts: std::collections::HashMap<(String, String, String), i64> = {
        let mut map = std::collections::HashMap::new();
        if let Some(conn) = &sqlite_conn {
            let mut stmt = conn
                .prepare("SELECT subject, grade, topic, COUNT(*) FROM chunks GROUP BY subject, grade, topic")
                .map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                })
                .map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
            for row in rows {
                let row = row.map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
                map.insert((row.0.clone(), row.1.clone(), row.2.clone()), row.3);
            }
        }
        map
    };

    let mut subjects = Vec::new();
    for s_entry in collect_dirs(&db_dir)? {
        let subject_name = s_entry.file_name().to_string_lossy().to_string();
        let subject_path = checked_db_target(vault_path, &s_entry.path())?;

        let mut subject_pdfs = list_pdf_files_in_dir(&subject_path);
        mark_loose_pdf_status(sqlite_conn.as_ref(), &subject_name, None, &mut subject_pdfs);

        let mut grades = Vec::new();
        for g_entry in collect_dirs(&subject_path)? {
            let grade_name = g_entry.file_name().to_string_lossy().to_string();
            let grade_path = checked_db_target(vault_path, &g_entry.path())?;

            // Grade-pdfs live in the DB with topic = stem; check per-topic counts.
            let mut grade_pdfs = list_pdf_files_in_dir(&grade_path);
            mark_loose_pdf_status(sqlite_conn.as_ref(), &subject_name, Some(&grade_name), &mut grade_pdfs);

            let mut topics = Vec::new();
            for t_entry in collect_dirs(&grade_path)? {
                let topic_name = t_entry.file_name().to_string_lossy().to_string();
                let topic_path = checked_db_target(vault_path, &t_entry.path())?;

                let chunk_count = sqlite_counts
                    .get(&(subject_name.clone(), grade_name.clone(), topic_name.clone()))
                    .copied()
                    .unwrap_or(0);

                let files = list_pdf_files(
                    &topic_path,
                    sqlite_conn.as_ref(),
                    &subject_name,
                    &grade_name,
                    &topic_name,
                )?;
                let pending_pdfs = files.iter().filter(|f| !f.is_embedded).count();

                topics.push(SubjectDbTopic { name: topic_name, chunk_count: chunk_count as usize, pending_pdfs, files });
            }

            grades.push(SubjectDbGrade { name: grade_name, topics, files: grade_pdfs });
        }

        subjects.push(SubjectDbInfo { subject: subject_name, grades, files: subject_pdfs });
    }

    Ok(subjects)
}

/// Simple file listing without embed status (for subject/grade-level display).
fn list_pdf_files_in_dir(dir: &Path) -> Vec<SubjectDbFile> {
    if !dir.exists() { return Vec::new(); }
    let mut files = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_file() && is_pdf_path(&p) {
                files.push(SubjectDbFile {
                    name: e.file_name().to_string_lossy().to_string(),
                    is_embedded: false,
                    chunk_count: 0,
                });
            }
        }
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    files
}

// ── subject_db_scan_import ───────────────────────────────────

#[tauri::command]
pub async fn subject_db_scan_import(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<ImportResult, String> {
    let _write_guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    init_subject_db(&app);

    // Directory discovery + SQLite reset run on the blocking pool: they can
    // block while another connection writes or on slow/network vault drives.
    let app_for_check = app.clone();
    let (vault_path, documents, seen, embedder_id) = crate::ai::client::run_blocking(move || {
        let vault_path = crate::validated_vault_path(&vault_path)?
            .to_string_lossy()
            .to_string();
        // Resolve + load the selected embedding model before touching the
        // index. Models are explicit downloads in Settings → AI; import never
        // downloads anything implicitly.
        let embedder_id = embeddings::selected_embedder_id()?;
        embeddings::ensure_embedder_for(&app_for_check, &embedder_id)?;
        let db_dir = subject_db_dir_checked(&vault_path)?;

        // Discover everything before modifying the index: incomplete directory
        // listings must never be mistaken for deleted documents.
        let documents = scan::collect_documents(&vault_path, &db_dir)?;
        let seen: HashSet<String> = documents.iter().map(|doc|
            store_sqlite::document_key(&doc.meta.subject, &doc.meta.grade, &doc.meta.topic, &doc.filename)
        ).collect();
        {
            let conn = store_sqlite::open(&vault_path)?;
            store_sqlite::reset_if_index_outdated(&conn, &embedder_id, chunk::CHUNKER_VERSION)?;
        }
        Ok((vault_path, documents, seen, embedder_id))
    })
    .await?;

    let mut total_chunks = 0usize;
    let mut processed_files = 0usize;
    let mut errors: Vec<String> = Vec::new();

    for doc in documents {
        if scan_cancelled() {
            break;
        }
        let _ = app.emit("subject-db-progress", serde_json::json!({
            "phase": "file", "filename": &doc.filename,
            "subject": &doc.meta.subject, "grade": &doc.meta.grade, "topic": &doc.meta.topic,
        }));
        match process_and_embed_pdf(&doc.path, &doc.filename, &doc.meta, &vault_path, &embedder_id).await {
            Ok(Some(count)) => {
                total_chunks += count;
                processed_files += 1;
            }
            Ok(None) => {},
            Err(e) if e == "cancelled" => break,
            Err(e) => errors.push(format!("{}: {e}", doc.filename)),
        }
    }
    {
        let vault_path_final = vault_path.clone();
        crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault_path_final)?;
            store_sqlite::retain_documents(&conn, &seen)
        })
        .await?;
    }
    Ok(ImportResult { total_chunks, processed_files, errors })
}

/// Extract text → chunk → embed a single PDF file (fastembed in-process).
async fn process_and_embed_pdf(
    path: &Path,
    filename: &str,
    meta: &FolderMeta,
    vault_path: &str,
    embedder_id: &str,
) -> Result<Option<usize>, String> {
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let path = checked_db_target(vault_path, path)?;
    let file_for_hash = path.clone();
    let fingerprint = crate::ai::client::run_blocking(move || scan::fingerprint(&file_for_hash)).await?;
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    {
        let vault_for_check = vault_path.to_string();
        let key = store_sqlite::document_key(&meta.subject, &meta.grade, &meta.topic, filename);
        let fingerprint_for_check = fingerprint.clone();
        let unchanged = crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault_for_check)?;
            store_sqlite::document_unchanged(&conn, &key, &fingerprint_for_check)
        })
        .await?;
        if unchanged { return Ok(None); }
    }
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let file_for_extract = path.clone();
    let filename_for_ocr = filename.to_string();
    let pages = crate::ai::client::run_blocking(move || {
        pdf::extract_text_from_pdf(
            &file_for_extract,
            &mut |page, total_pages| {
                if let Some(app) = APP_HANDLE.get() {
                    let _ = app.emit("subject-db-progress", serde_json::json!({
                        "phase": "ocr",
                        "filename": &filename_for_ocr,
                        "page": page,
                        "totalPages": total_pages,
                    }));
                }
            },
            &|| scan_cancelled(),
        )
    })
    .await?;
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let total_text: usize = pages.iter().map(|p| p.text.len()).sum();
    if total_text < 10 {
        return Err("no text content (scanned PDF?)".to_string());
    }

    let chunks = chunk::chunk_pages(&pages, meta, filename);
    if chunks.is_empty() {
        // The replacement PDF yielded no indexable chunks: remove any stale
        // chunks/vectors from the previous version of this file and record
        // the new fingerprint so the next scan can skip it.
        let vault_for_empty = vault_path.to_string();
        let subject = meta.subject.clone();
        let grade = meta.grade.clone();
        let topic = meta.topic.clone();
        let filename_owned = filename.to_string();
        crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault_for_empty)?;
            store_sqlite::replace_document(
                &conn,
                &subject,
                &grade,
                &topic,
                &filename_owned,
                &[],
                &fingerprint,
            )
        })
        .await?;
        return Ok(None);
    }
    let texts: Vec<String> = chunks.iter().map(|c| c.text.clone()).collect();

    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let app = APP_HANDLE
        .get()
        .ok_or("App handle not initialized")?;
    // Load the selected embedder if it is not already in memory (never
    // downloads: the model must have been installed from Settings → AI).
    let embedder_owned = embedder_id.to_string();
    crate::ai::client::run_blocking(move || embeddings::ensure_embedder_for(app, &embedder_owned))
        .await?;
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }

    let embedder_owned = embedder_id.to_string();
    let vectors = crate::ai::client::run_blocking(move || {
        embeddings::embed_document_for(app, &embedder_owned, &texts, Some(&SCAN_CANCEL))
    })
    .await?;

    // L2-normalize for pure dot-product cosine
    let rows: Vec<(String, i64, String, Vec<f32>)> = chunks
        .iter()
        .zip(vectors)
        .map(|(chunk, v)| {
            let mut v = v;
            let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
            for x in v.iter_mut() {
                *x /= norm;
            }
            (chunk.text.clone(), chunk.page as i64, chunk.language.clone(), v)
        })
        .collect();

    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let count = rows.len();
    let file_for_final_hash = path.clone();
    if crate::ai::client::run_blocking(move || scan::fingerprint(&file_for_final_hash)).await? != fingerprint {
        return Err("PDF changed during import; scan again.".into());
    }
    // SQLite write runs on the blocking pool; Connection never crosses an await.
    let vault_for_write = vault_path.to_string();
    let subject = meta.subject.clone();
    let grade = meta.grade.clone();
    let topic = meta.topic.clone();
    let filename_owned = filename.to_string();
    crate::ai::client::run_blocking(move || {
        let conn = store_sqlite::open(&vault_for_write)?;
        store_sqlite::replace_document(
            &conn,
            &subject,
            &grade,
            &topic,
            &filename_owned,
            &rows,
            &fingerprint,
        )
    })
    .await?;
    Ok(Some(count))
}

static APP_HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub fn init_subject_db(app: &tauri::AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
}

// ── subject_db_add_pdfs ──────────────────────────────────────

#[tauri::command]
pub async fn subject_db_add_pdfs(
    app: tauri::AppHandle,
    vault_path: String,
    subject: String,
    grade: Option<String>,
    topic: Option<String>,
    file_paths: Vec<String>,
) -> Result<(), String> {
    let _write_guard = WRITE_LOCK.lock().await;
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    let subject = validate_segment(&subject, "subject")?;
    let grade = grade.map(|g| validate_segment(&g, "grade")).transpose()?;
    let topic = topic.map(|t| validate_segment(&t, "topic")).transpose()?;

    let base = subject_db_dir_checked(&vault_path)?.join(&subject);

    let target_dir = match (&grade, &topic) {
        (Some(g), Some(t)) => base.join(g).join(t),
        (Some(g), None) => base.join(g),
        (None, _) => base,  // subject level (topic ignored if present without grade)
    };
    let target_dir = checked_db_target(&vault_path, &target_dir)?;

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        // Native filesystem calls do not enforce the dialog/plugin scope for us.
        let scope = app.fs_scope();
        let sources = file_paths.iter().map(|src| {
            let raw = Path::new(src);
            if raw.components().any(|part| matches!(part, std::path::Component::ParentDir)) {
                return Err("PDF source path must not contain `..` components.".to_string());
            }
            let path = std::fs::canonicalize(raw).map_err(|e| format!("Cannot resolve PDF source: {e}"))?;
            if !path.is_file() || !is_pdf_path(&path) {
                return Err("PDF source was not selected or is not an allowed PDF.".to_string());
            }
            // Canonicalization on Windows returns a verbatim `\\?\` path while
            // the dialog plugin scope stores the ordinary path, so accept either.
            if !scope.is_allowed(&path) && !scope.is_allowed(raw) {
                return Err("PDF source was not selected or is not an allowed PDF.".to_string());
            }
            Ok(path)
        }).collect::<Result<Vec<_>, String>>()?;

        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed to create target dir: {e}"))?;

        let mut copied = 0usize;
        let mut copy_errors: Vec<String> = Vec::new();
        for src_path in &sources {
            let filename = src_path.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "unknown.pdf".to_string());
            if !filename.to_lowercase().ends_with(".pdf") { continue; }
            let dest = checked_db_target(&vault_path, &target_dir.join(&filename))?;
            if dest.exists() { continue; }
            match std::fs::copy(src_path, &dest) {
                Ok(_) => copied += 1,
                Err(e) => copy_errors.push(format!("{filename}: {e}")),
            }
        }

        if !copy_errors.is_empty() {
            return Err(format!("Failed to copy some PDFs: {}", copy_errors.join("; ")));
        }
        if copied == 0 && !file_paths.is_empty() {
            return Err("No files were copied (already exist or invalid).".to_string());
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Subject DB add PDFs task failed: {e}"))?
}

// ── subject_db_delete_file ────────────────────────────────────

#[tauri::command]
pub async fn subject_db_delete_file(
    vault_path: String,
    subject: String,
    grade: Option<String>,
    topic: Option<String>,
    filename: String,
) -> Result<(), String> {
    let _write_guard = WRITE_LOCK.lock().await;
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    let subject = validate_segment(&subject, "subject")?;
    let grade = grade.map(|g| validate_segment(&g, "grade")).transpose()?;
    let topic = topic.map(|t| validate_segment(&t, "topic")).transpose()?;
    let filename = validate_segment(&filename, "filename")?;
    if grade.is_none() && topic.is_some() {
        return Err("A topic cannot be deleted without a grade.".to_string());
    }

    let base = subject_db_dir_checked(&vault_path)?.join(&subject);
    let file_path = match (&grade, &topic) {
        (Some(g), Some(t)) => base.join(g).join(t).join(&filename),
        (Some(g), None) => base.join(g).join(&filename),
        (None, _) => base.join(&filename),
    };
    let file_path = checked_db_target(&vault_path, &file_path)?;

    // Purge index rows for this source file. Loose grade-level PDFs are
    // stored with topic = filename stem, and subject-level files with
    // grade = topic = stem. Resolve that synthetic hierarchy instead of
    // deleting by source name across every topic (which would also remove a
    // same-named PDF that lives in a real topic folder).
    let stem = Path::new(&filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::to_string);
    let index_grade = match (&grade, &topic) {
        (Some(g), _) => Some(g.clone()),
        (None, _) => stem.clone(),
    };
    let index_topic = match (&grade, &topic) {
        (Some(_), Some(t)) => Some(t.clone()),
        (Some(_), None) => stem.clone(),
        (None, Some(t)) => Some(t.clone()),
        (None, None) => stem.clone(),
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if file_path.exists() {
            std::fs::remove_file(&file_path)
                .map_err(|e| format!("Failed to delete file: {e}"))?;
        }
        let conn = store_sqlite::open(&vault_path)?;
        store_sqlite::delete_document_by_source(
            &conn,
            &subject,
            index_grade.as_deref(),
            index_topic.as_deref(),
            &filename,
        )?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Subject DB delete file task failed: {e}"))?
}

// ── subject_db_lore_preview / subject_db_import_lore ─────────

#[derive(Debug, Clone, Serialize)]
pub struct LoreImportResult {
    pub chunks: usize,
    pub units: usize,
}

#[tauri::command]
pub async fn subject_db_lore_preview(book_dir: String) -> Result<lore::LoreBookPreview, String> {
    tauri::async_runtime::spawn_blocking(move || lore::preview_book(Path::new(&book_dir)))
        .await
        .map_err(|e| format!("Lore preview task failed: {e}"))?
}

#[tauri::command]
pub async fn subject_db_import_lore(
    app: tauri::AppHandle,
    vault_path: String,
    subject: String,
    grade: String,
    topic: String,
    filename: String,
    book_dir: String,
) -> Result<LoreImportResult, String> {
    let _write_guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);

    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    let subject = validate_segment(&subject, "subject")?;
    let grade = validate_segment(&grade, "grade")?;
    let topic = validate_segment(&topic, "topic")?;
    let filename = validate_segment(&filename, "filename")?;

    crate::ai::client::run_blocking(move || -> Result<LoreImportResult, String> {
        // Never downloads: the selected knowledge-base embedder must already
        // be installed from Settings → AI. Check before creating folders.
        let embedder_id = embeddings::selected_embedder_id()?;
        embeddings::ensure_embedder_for(&app, &embedder_id)?;

        let base = subject_db_dir_checked(&vault_path)?;
        let target_dir = base.join(&subject).join(&grade).join(&topic);
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed to create Lore import folder: {e}"))?;
        let _ = checked_db_target(&vault_path, &target_dir)?;

        let book = lore::read_book(Path::new(&book_dir))?;
        let unit_count = book.units.len();
        let pairs = lore::chunk_units(&book.units);
        if pairs.is_empty() {
            return Err("The Lore book contains no text units to import.".to_string());
        }
        let texts: Vec<String> = pairs.iter().map(|(text, _)| text.clone()).collect();
        let vectors = embeddings::embed_document_for(&app, &embedder_id, &texts, Some(&SCAN_CANCEL))?;

        // Normalize for pure dot-product cosine and pair with page metadata.
        let rows: Vec<(String, i64, String, Vec<f32>)> = pairs
            .into_iter()
            .zip(vectors)
            .map(|((text, page), mut vector)| {
                let norm = vector.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
                for x in vector.iter_mut() {
                    *x /= norm;
                }
                let language = chunk::detect_language(&text);
                (text, page as i64, language, vector)
            })
            .collect();
        let chunk_count = rows.len();
        let fingerprint = format!(
            "lore:{}:{}",
            book.preview.slug,
            book.source_sha256
                .or(book.updated_at)
                .unwrap_or_else(|| unit_count.to_string())
        );

        let conn = store_sqlite::open(&vault_path)?;
        // Same as Scan & Import: switching embedder/chunker resets the index;
        // the import below then rebuilds the DB for the active model.
        store_sqlite::reset_if_index_outdated(&conn, &embedder_id, chunk::CHUNKER_VERSION)?;
        store_sqlite::replace_document(
            &conn,
            &subject,
            &grade,
            &topic,
            &filename,
            &rows,
            &fingerprint,
        )?;
        Ok(LoreImportResult {
            chunks: chunk_count,
            units: unit_count,
        })
    })
    .await
}

// ── subject_db_query ─────────────────────────────────────────

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn subject_db_query(
    vault_path: String,
    subject: String,
    grade: Option<String>,
    topic: Option<String>,
    file: Option<String>,
    query: String,
    top_k: u32,
    rerank: Option<bool>,
) -> Result<Vec<ScoredChunk>, String> {
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    let subject = validate_segment(&subject, "subject")?;
    let grade = grade.map(|g| validate_segment(&g, "grade")).transpose()?;
    let topic = topic.map(|t| validate_segment(&t, "topic")).transpose()?;
    let file = file.map(|f| validate_segment(&f, "filename")).transpose()?;

    let top_k = top_k.clamp(1, 50) as usize;
    let rerank_enabled = rerank.unwrap_or(false);
    let candidate_k = if rerank_enabled {
        reranker::candidate_pool_size(top_k)
    } else {
        top_k * 2
    };

    let db_path = store_sqlite::checked_db_path(&vault_path)?;
    if !db_path.exists() {
        return Ok(Vec::new());
    }

    // Refuse to query an index built with a different embedding model.
    // All SQLite work (open, embedder check, both searches) happens on the
    // blocking pool: a busy subject index would otherwise stall the async
    // worker thread, and `Connection` must not be held across `.await`.
    let app = APP_HANDLE.get().ok_or("App handle not initialized")?;
    let embedder_id = embeddings::selected_embedder_id()?;
    // Load the selected embedder (never downloads: explicit downloads happen
    // only in Settings → AI). Correctness for concurrent model switches is
    // re-checked against the index below.
    let embedder_for_load = embedder_id.clone();
    crate::ai::client::run_blocking(move || {
        embeddings::ensure_embedder_for(app, &embedder_for_load)
    })
    .await?;

    let q = query.clone();
    let embedder_for_embed = embedder_id.clone();
    let query_emb = crate::ai::client::run_blocking(move || {
        embeddings::embed_query_for(app, &embedder_for_embed, &q)
    })
    .await?;
    let norm = query_emb.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
    let query_vec: Vec<f32> = query_emb.iter().map(|x| x / norm).collect();

    let fts_query = query.clone();
    let embedder_for_index = embedder_id.clone();
    let (dense, fts) = crate::ai::client::run_blocking(move || {
        // Queries only read; avoid creating the index file/schema or requiring
        // write access during retrieval.
        let conn = store_sqlite::open_read_only(&vault_path)?;
        // Keep dense scan+metadata fetch and FTS in one read snapshot so a
        // concurrent import/delete cannot make winners disappear or mismatch.
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        store_sqlite::assert_embedder(&tx, &embedder_for_index)?;
        let dense = store_sqlite::dense_search(
            &tx,
            &subject,
            grade.as_deref(),
            topic.as_deref(),
            file.as_deref(),
            &query_vec,
            candidate_k,
        )?;
        // Precise AND-only FTS matches: OR-fallback stopword matches are
        // excluded from RRF (calibrated on the textbook + exercise-sheet benchmarks).
        let fts = store_sqlite::fts_search_precise(
            &tx,
            &subject,
            grade.as_deref(),
            topic.as_deref(),
            file.as_deref(),
            &fts_query,
            candidate_k,
        )?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok((dense, fts))
    })
    .await?;

    let fts_empty = fts.is_empty();
    let dense = store_sqlite::filter_dense_by_floor(
        dense,
        fts_empty,
        embeddings::dense_floor_for(&embedder_id),
    );
    let dense_scores: std::collections::HashMap<i64, f32> =
        dense.iter().map(|row| (row.row.chunk_id, row.score)).collect();
    let final_rows = if rerank_enabled {
        let candidates = store_sqlite::fuse(dense, fts, candidate_k);
        if candidates.is_empty() {
            candidates
        } else {
            crate::ai::client::run_blocking(move || {
                Ok(reranker::rerank_rows_or_fallback(app, &query, candidates, top_k))
            })
            .await?
        }
    } else {
        store_sqlite::fuse(dense, fts, top_k)
    };

    Ok(final_rows
        .into_iter()
        .map(|s| ScoredChunk {
            id: s.row.chunk_id.to_string(),
            text: s.row.text,
            source: s.row.source_file,
            page: s.row.page.max(0) as u32,
            subject: s.row.subject,
            grade: s.row.grade,
            topic: s.row.topic,
            score: s.score,
            dense_score: dense_scores.get(&s.row.chunk_id).copied(),
        })
        .collect())
}

/// Request cooperative cancellation of the running scan/import (OCR pages
/// and embedding batches). Embedding-model downloads have their own cancel
/// command in Settings → AI.
#[tauri::command]
pub fn subject_db_cancel_scan() {
    SCAN_CANCEL.store(true, Ordering::Relaxed);
}

// ── subject_db_delete ────────────────────────────────────────

#[tauri::command]
pub async fn subject_db_delete(
    vault_path: String,
    subject: String,
    grade: Option<String>,
    topic: Option<String>,
) -> Result<(), String> {
    let _write_guard = WRITE_LOCK.lock().await;
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    let subject = validate_segment(&subject, "subject")?;
    let grade = grade.map(|g| validate_segment(&g, "grade")).transpose()?;
    let topic = topic.map(|t| validate_segment(&t, "topic")).transpose()?;
    if grade.is_none() && topic.is_some() {
        return Err("A topic cannot be deleted without a grade.".to_string());
    }

    let db_dir = subject_db_dir_checked(&vault_path)?;
    let target = checked_db_target(&vault_path, &db_dir.join(&subject))?;
    let target = match (&grade, &topic) {
        (Some(g), Some(t)) => checked_db_target(&vault_path, &target.join(g).join(t))?,
        (Some(g), None) => checked_db_target(&vault_path, &target.join(g))?,
        (None, _) => target,
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        // Validate the full hierarchy before changing either disk or index rows.
        if target.exists() {
            std::fs::remove_dir_all(&target).map_err(|e| format!("delete database folder: {e}"))?;
        }
        let conn = store_sqlite::open(&vault_path)?;
        store_sqlite::delete_hierarchy(
            &conn,
            &subject,
            grade.as_deref(),
            topic.as_deref(),
        )?;
        Ok(())
    })
    .await
    .map_err(|e| format!("Subject DB delete task failed: {e}"))?
}
// ── Utility ──────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{
        checked_db_target, mark_loose_pdf_status, store_sqlite, subject_db_dir_checked,
        validate_segment, SubjectDbFile,
    };

    #[test]
    fn zero_chunk_documents_do_not_linger_or_block_reimport() {
        let vault = tempfile::tempdir().unwrap();
        let conn = store_sqlite::open(vault.path().to_str().unwrap()).unwrap();
        store_sqlite::replace_document(
            &conn,
            "English",
            "9",
            "Topic",
            "short.pdf",
            &[],
            "fingerprint",
        )
        .unwrap();
        let key = store_sqlite::document_key("English", "9", "Topic", "short.pdf");
        assert!(!store_sqlite::document_unchanged(&conn, &key, "fingerprint").unwrap());
        let docs: i64 = conn
            .query_row("SELECT COUNT(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(docs, 0);
    }

    #[cfg(windows)]
    fn link_dir(target: &std::path::Path, link: &std::path::Path) {
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link.to_string_lossy().replace('/', "\\"))
            .arg(target.to_string_lossy().replace('/', "\\"))
            .output()
            .unwrap();
        assert!(output.status.success());
    }

    #[cfg(not(windows))]
    fn link_dir(target: &std::path::Path, link: &std::path::Path) {
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[test]
    fn rejects_links_inside_subject_db_and_deleting_the_root() {
        let vault = tempfile::tempdir().unwrap();
        let vault_path = vault.path().to_str().unwrap();
        let root = subject_db_dir_checked(vault_path).unwrap();
        let link = root.join("English");
        link_dir(&root, &link);
        assert!(checked_db_target(vault_path, &link).is_err());
        assert!(checked_db_target(vault_path, &root).is_err());
        // Remove the link entry itself before tempdir cleanup.
        #[cfg(windows)]
        std::fs::remove_dir(&link).unwrap();
        #[cfg(not(windows))]
        std::fs::remove_file(&link).unwrap();
    }

    #[test]
    fn loose_pdf_status_matches_its_synthetic_hierarchy() {
        let vault = tempfile::tempdir().unwrap();
        let path = vault.path().to_str().unwrap();
        let conn = store_sqlite::open(path).unwrap();
        let rows = [("fixture text".to_string(), 1, "en".to_string(), vec![1.0, 0.0])];
        store_sqlite::replace_document(&conn, "English", "curriculum", "curriculum", "curriculum.pdf", &rows, "fingerprint").unwrap();
        let mut files = vec![SubjectDbFile { name: "curriculum.pdf".into(), is_embedded: false, chunk_count: 0 }];
        mark_loose_pdf_status(Some(&conn), "English", None, &mut files);
        assert!(files[0].is_embedded);
        assert_eq!(files[0].chunk_count, 1);
        mark_loose_pdf_status(Some(&conn), "English", Some("9"), &mut files);
        assert!(!files[0].is_embedded);
        assert_eq!(files[0].chunk_count, 0);
    }

    #[test]
    fn accepts_plain_folder_names() {
        assert_eq!(validate_segment("Math", "subject").unwrap(), "Math");
        assert_eq!(validate_segment("Grade-7 A", "grade").unwrap(), "Grade-7 A");
        assert_eq!(validate_segment("Unit 1.2 (basics)", "topic").unwrap(), "Unit 1.2 (basics)");
    }

    #[cfg(windows)]
    #[test]
    fn rejects_windows_drive_relative_names() {
        assert!(validate_segment("C:", "subject").is_err());
        assert!(validate_segment("C:foo", "grade").is_err());
        assert!(validate_segment("D:\\outside", "topic").is_err());
        assert!(validate_segment("file:name.pdf", "filename").is_err());
        assert!(validate_segment(".. ", "subject").is_err());
        assert!(validate_segment(". ", "subject").is_err());
        assert!(validate_segment("topic.", "topic").is_err());
    }

    #[test]
    fn rejects_traversal_and_separators() {
        assert!(validate_segment("", "subject").is_err());
        assert!(validate_segment(".", "subject").is_err());
        assert!(validate_segment("..", "subject").is_err());
        assert!(validate_segment("../Lesson Plans", "topic").is_err());
        assert!(validate_segment("a/b", "topic").is_err());
        assert!(validate_segment("/etc", "subject").is_err());
        assert!(validate_segment("bad\0name", "filename").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_backslash_on_windows() {
        assert!(validate_segment("a\\b", "topic").is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn allows_backslash_on_unix() {
        assert_eq!(validate_segment("a\\b", "topic").unwrap(), "a\\b");
    }

    #[test]
    fn lore_virtual_documents_are_listed_and_survive_scan_retention() {
        let vault = tempfile::tempdir().unwrap();
        let vault_path = vault.path().to_str().unwrap();
        std::fs::create_dir_all(vault.path().join("SubjectDBs/English/9/Grammar")).unwrap();
        let conn = store_sqlite::open(vault_path).unwrap();
        store_sqlite::replace_document(
            &conn,
            "English",
            "9",
            "Grammar",
            "book.lore",
            &[("lore chunk".into(), 4, "deu".into(), vec![1.0, 0.0])],
            "lore:demo:abc123",
        )
        .unwrap();
        // A scan sees only the on-disk PDF; the Lore doc must stay in the tree
        // and in SQLite (retain_documents keeps lore: fingerprints).
        let seen: std::collections::HashSet<String> =
            std::collections::HashSet::from([store_sqlite::document_key(
                "English", "9", "Grammar", "worksheet.pdf",
            )]);
        store_sqlite::retain_documents(&conn, &seen).unwrap();
        drop(conn);

        let listed = super::subject_db_list_sync(vault_path).unwrap();
        let files = &listed[0].grades[0].topics[0].files;
        let lore = files.iter().find(|f| f.name == "book.lore").expect("lore doc listed");
        assert!(lore.is_embedded);
        assert_eq!(lore.chunk_count, 1);
    }

    #[test]
    fn old_index_without_documents_table_still_lists() {
        let vault = tempfile::tempdir().unwrap();
        let vault_path = vault.path().to_str().unwrap();
        let topic_dir = vault
            .path()
            .join("SubjectDBs")
            .join("Englisch")
            .join("Klasse 8")
            .join("Passiv");
        std::fs::create_dir_all(&topic_dir).unwrap();
        std::fs::write(topic_dir.join("passiv.pdf"), b"%PDF-1.4").unwrap();
        // Schema from releases before the `documents` table existed.
        let conn =
            rusqlite::Connection::open(vault.path().join("SubjectDBs").join("index.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE chunks (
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
             CREATE TABLE vecs (
                 chunk_id INTEGER PRIMARY KEY,
                 vec BLOB NOT NULL
             );
             INSERT INTO meta(key, value) VALUES('embedder_id', 'legacy-model');
             INSERT INTO chunks(chunk_id, doc_key, subject, grade, topic, source_file, page, lang, text)
             VALUES(1, 'legacy-key', 'Englisch', 'Klasse 8', 'Passiv', 'passiv.pdf', 1, 'de', 'Passiv');",
        )
        .unwrap();
        drop(conn);

        let listed = super::subject_db_list_sync(vault_path).unwrap();
        let files = &listed[0].grades[0].topics[0].files;
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "passiv.pdf");
        assert!(files[0].is_embedded);
        assert_eq!(files[0].chunk_count, 1);
    }
}
