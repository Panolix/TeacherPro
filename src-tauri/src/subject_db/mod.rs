pub mod pdf;
pub mod chunk;
pub mod lore;
pub mod lore_bridge;
pub mod store_sqlite;
mod scan;
pub mod review;

use crate::ai::{embeddings, reranker};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub printed_page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section_label: Option<String>,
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
    pub cancelled: bool,
    pub coverage: Vec<(String, pdf::ExtractionCoverage)>,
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
pub(super) fn subject_db_dir_checked(vault_path: &str) -> Result<PathBuf, String> {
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

static COPY_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Copy a PDF next to its final path, then rename it into place. A failed or
/// interrupted copy leaves only a hidden temporary sibling (removed here) and
/// never a partial final PDF that would block later retries.
fn copy_pdf_atomically(source: &Path, destination: &Path) -> Result<bool, String> {
    if destination.exists() {
        return Ok(false);
    }
    let parent = destination
        .parent()
        .ok_or_else(|| "Invalid destination path.".to_string())?;
    let file_name = destination
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Invalid destination filename.".to_string())?;
    let seq = COPY_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_path = parent.join(format!(
        ".{file_name}.{}-{seq}.importing",
        std::process::id()
    ));
    if temp_path.exists() {
        let _ = std::fs::remove_file(&temp_path);
    }
    if let Err(error) = std::fs::copy(source, &temp_path) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error.to_string());
    }
    if destination.exists() {
        let _ = std::fs::remove_file(&temp_path);
        return Ok(false);
    }
    if let Err(error) = std::fs::rename(&temp_path, destination) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error.to_string());
    }
    Ok(true)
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

/// List PDF files in a directory with embed status and real chunk counts from
/// the listing's already-grouped `source_file` counts.
fn list_pdf_files(
    dir: &Path,
    subject: &str,
    grade: &str,
    topic: &str,
    source_counts: &HashMap<(String, String, String, String), i64>,
    lore_files: &[(String, i64)],
) -> Result<Vec<SubjectDbFile>, String> {
    if !dir.exists() { return Ok(Vec::new()); }
    let mut files: Vec<SubjectDbFile> = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| format!("read_dir failed: {e}"))? {
        let entry = entry.map_err(|e| format!("entry failed: {e}"))?;
        let path = entry.path();
        if !path.is_file() || !is_pdf_path(&path) { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        let chunk_count = source_counts
            .get(&(
                subject.to_string(),
                grade.to_string(),
                topic.to_string(),
                name.clone(),
            ))
            .copied()
            .unwrap_or(0)
            .max(0) as usize;
        files.push(SubjectDbFile {
            name,
            is_embedded: chunk_count > 0,
            chunk_count,
        });
    }
    // Lore-imported books live only in SQLite (no PDF copy on disk). Include
    // them for this exact topic hierarchy so they stay visible and deletable.
    for (name, chunk_count) in lore_files {
        if files.iter().any(|file| file.name == *name) {
            continue;
        }
        let count = (*chunk_count).max(0) as usize;
        files.push(SubjectDbFile {
            name: name.clone(),
            is_embedded: count > 0,
            chunk_count: count,
        });
    }
    files.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(files)
}

fn mark_loose_pdf_status(
    source_counts: &HashMap<(String, String, String, String), i64>,
    subject: &str,
    grade: Option<&str>,
    files: &mut [SubjectDbFile],
) {
    for pdf in files {
        let chunk_count = store_sqlite::resolve_file_hierarchy(grade, None, &pdf.name)
            .ok()
            .and_then(|(index_grade, index_topic)| {
                source_counts
                    .get(&(
                        subject.to_string(),
                        index_grade,
                        index_topic,
                        pdf.name.clone(),
                    ))
                    .copied()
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

    // One grouped read feeds topic totals and per-source counts for every PDF.
    let mut source_counts: HashMap<(String, String, String, String), i64> =
        HashMap::new();
    let mut topic_counts: HashMap<(String, String, String), i64> = HashMap::new();
    let mut lore_by_topic: HashMap<(String, String, String), Vec<(String, i64)>> =
        HashMap::new();
    if let Some(conn) = &sqlite_conn {
        let has_documents = store_sqlite::table_exists(conn, "documents")
            .map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
        let mut stmt = conn
            .prepare(
                "SELECT subject, grade, topic, source_file, COUNT(*)
                 FROM chunks GROUP BY subject, grade, topic, source_file",
            )
            .map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })
            .map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
        for row in rows {
            let (subject, grade, topic, source_file, count) =
                row.map_err(|e| format!("Failed to list SubjectDB chunks: {e}"))?;
            *topic_counts
                .entry((subject.clone(), grade.clone(), topic.clone()))
                .or_default() += count;
            source_counts.insert((subject, grade, topic, source_file), count);
        }

        if has_documents {
            // Migrated Lore books have no PDF on disk; fetch their presence
            // once instead of querying every topic separately.
            let mut lore_stmt = conn
                .prepare(
                    "SELECT c.subject, c.grade, c.topic, c.source_file, COUNT(*)
                     FROM chunks c
                     JOIN documents d ON d.doc_key = c.doc_key
                     WHERE d.fingerprint LIKE 'lore:%'
                     GROUP BY c.subject, c.grade, c.topic, c.source_file",
                )
                .map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
            let rows = lore_stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })
                .map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
            for row in rows {
                let (subject, grade, topic, source_file, count) =
                    row.map_err(|e| format!("Failed to list imported Lore books: {e}"))?;
                lore_by_topic
                    .entry((subject, grade, topic))
                    .or_default()
                    .push((source_file, count));
            }
        }
    }

    let mut subjects = Vec::new();
    let mut seen_lore_topics = std::collections::HashSet::new();
    for s_entry in collect_dirs(&db_dir)? {
        let subject_name = s_entry.file_name().to_string_lossy().to_string();
        let subject_path = checked_db_target(vault_path, &s_entry.path())?;

        let mut subject_pdfs = list_pdf_files_in_dir(&subject_path);
        mark_loose_pdf_status(&source_counts, &subject_name, None, &mut subject_pdfs);

        let mut grades = Vec::new();
        for g_entry in collect_dirs(&subject_path)? {
            let grade_name = g_entry.file_name().to_string_lossy().to_string();
            let grade_path = checked_db_target(vault_path, &g_entry.path())?;

            // Grade-pdfs live in the DB with topic = stem; check per-topic counts.
            let mut grade_pdfs = list_pdf_files_in_dir(&grade_path);
            mark_loose_pdf_status(&source_counts, &subject_name, Some(&grade_name), &mut grade_pdfs);

            let mut topics = Vec::new();
            for t_entry in collect_dirs(&grade_path)? {
                let topic_name = t_entry.file_name().to_string_lossy().to_string();
                let topic_path = checked_db_target(vault_path, &t_entry.path())?;
                let topic_key = (subject_name.clone(), grade_name.clone(), topic_name.clone());
                seen_lore_topics.insert(topic_key.clone());

                let chunk_count = topic_counts.get(&topic_key).copied().unwrap_or(0);

                let files = list_pdf_files(
                    &topic_path,
                    &subject_name,
                    &grade_name,
                    &topic_name,
                    &source_counts,
                    lore_by_topic.get(&topic_key).map(Vec::as_slice).unwrap_or(&[]),
                )?;
                let pending_pdfs = files.iter().filter(|f| !f.is_embedded).count();

                topics.push(SubjectDbTopic { name: topic_name, chunk_count: chunk_count as usize, pending_pdfs, files });
            }

            grades.push(SubjectDbGrade { name: grade_name, topics, files: grade_pdfs });
        }

        subjects.push(SubjectDbInfo { subject: subject_name, grades, files: subject_pdfs });
    }

    // Surface SQLite-only Lore books even if their filesystem topic/grade/subject
    // folder was renamed or deleted, so they stay visible and deletable.
    let mut orphan_lore: Vec<_> = lore_by_topic
        .into_iter()
        .filter(|(key, _)| !seen_lore_topics.contains(key))
        .collect();
    orphan_lore.sort_by(|(a, _), (b, _)| a.cmp(b));
    for ((subject_name, grade_name, topic_name), entries) in orphan_lore {
        let key = (subject_name.clone(), grade_name.clone(), topic_name.clone());
        let chunk_count = topic_counts.get(&key).copied().unwrap_or(0);
        let mut files: Vec<SubjectDbFile> = entries
            .into_iter()
            .map(|(name, count)| SubjectDbFile {
                name,
                is_embedded: count > 0,
                chunk_count: count.max(0) as usize,
            })
            .collect();
        files.sort_by(|a, b| a.name.cmp(&b.name));
        let topic = SubjectDbTopic {
            name: topic_name,
            chunk_count: chunk_count as usize,
            pending_pdfs: 0,
            files,
        };
        let subject_entry = match subjects.iter_mut().find(|s| s.subject == subject_name) {
            Some(s) => s,
            None => {
                subjects.push(SubjectDbInfo {
                    subject: subject_name,
                    grades: Vec::new(),
                    files: Vec::new(),
                });
                subjects.last_mut().unwrap()
            }
        };
        let grade_entry = match subject_entry.grades.iter_mut().find(|g| g.name == grade_name) {
            Some(g) => g,
            None => {
                subject_entry.grades.push(SubjectDbGrade {
                    name: grade_name,
                    topics: Vec::new(),
                    files: Vec::new(),
                });
                subject_entry.grades.last_mut().unwrap()
            }
        };
        grade_entry.topics.push(topic);
        grade_entry.topics.sort_by(|a, b| a.name.cmp(&b.name));
    }
    subjects.sort_by(|a, b| a.subject.cmp(&b.subject));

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetPreview {
    pub needs_reset: bool,
    pub lore_books: Vec<store_sqlite::VirtualDocumentRef>,
}

fn check_lore_reset(
    books: &[store_sqlite::VirtualDocumentRef],
    confirmed: &[store_sqlite::VirtualDocumentRef],
) -> Result<(), String> {
    if books.is_empty() || books == confirmed {
        return Ok(());
    }
    let list = books
        .iter()
        .map(|book| format!("{}/{}/{}/{}", book.subject, book.grade, book.topic, book.filename))
        .collect::<Vec<_>>()
        .join(", ");
    Err(format!(
        "Resetting the knowledge index would remove {} imported Lore book(s) stored only in SQLite: {}. Confirm this reset explicitly first; the affected books must be reimported afterwards.",
        books.len(),
        list
    ))
}

#[tauri::command]
pub async fn subject_db_reset_preview(vault_path: String) -> Result<ResetPreview, String> {
    let vault_path = crate::validated_vault_path(&vault_path)?
        .to_string_lossy()
        .to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let db_path = store_sqlite::checked_db_path(&vault_path)?;
        if !db_path.exists() {
            return Ok(ResetPreview {
                needs_reset: false,
                lore_books: Vec::new(),
            });
        }
        let embedder_id = embeddings::selected_embedder_id()?;
        let conn = store_sqlite::open_read_only(&vault_path)?;
        let needs_reset =
            store_sqlite::is_index_outdated(&conn, &embedder_id, chunk::CHUNKER_VERSION)?;
        let lore_books = if needs_reset {
            store_sqlite::outdated_lore_documents(&conn, &embedder_id, chunk::CHUNKER_VERSION)?
        } else {
            Vec::new()
        };
        Ok(ResetPreview {
            needs_reset,
            lore_books,
        })
    })
    .await
    .map_err(|e| format!("Subject DB reset preview task failed: {e}"))?
}

#[tauri::command]
pub async fn subject_db_scan_import(
    app: tauri::AppHandle,
    vault_path: String,
    confirmed_lore_books: Vec<store_sqlite::VirtualDocumentRef>,
    recheck_pdfs: Option<bool>,
    ocr_mode: Option<pdf::OcrMode>,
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
            let affected_lore = store_sqlite::outdated_lore_documents(
                &conn,
                &embedder_id,
                chunk::CHUNKER_VERSION,
            )?;
            check_lore_reset(&affected_lore, &confirmed_lore_books)?;
            if scan_cancelled() { return Err("cancelled".into()); }
            store_sqlite::reset_if_index_outdated(&conn, &embedder_id, chunk::CHUNKER_VERSION)?;
        }
        Ok((vault_path, documents, seen, embedder_id))
    })
    .await?;

    let mut total_chunks = 0usize;
    let mut processed_files = 0usize;
    let mut errors: Vec<String> = Vec::new();
    let mut cancelled = false;
    let mut coverage = Vec::new();
    let ocr = std::sync::Arc::new(pdf::OcrRun::new(ocr_mode));

    for doc in documents {
        if scan_cancelled() {
            cancelled = true;
            break;
        }
        let _ = app.emit("subject-db-progress", serde_json::json!({
            "phase": "file", "filename": &doc.filename,
            "subject": &doc.meta.subject, "grade": &doc.meta.grade, "topic": &doc.meta.topic,
        }));
        match process_and_embed_pdf(
            &doc, ocr.clone(), &vault_path, &embedder_id,
            recheck_pdfs.unwrap_or(false), &mut coverage,
        ).await {
            Ok(Some(count)) => {
                total_chunks += count;
                processed_files += 1;
            }
            Ok(None) => {},
            Err(e) if e == "cancelled" => {
                cancelled = true;
                break;
            }
            Err(e) => errors.push(format!("{}: {e}", doc.filename)),
        }
    }
    if scan_cancelled() {
        cancelled = true;
    }
    {
        let vault_path_final = vault_path.clone();
        crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault_path_final)?;
            store_sqlite::retain_documents(&conn, &seen)
        })
        .await?;
    }
    Ok(ImportResult { total_chunks, processed_files, errors, cancelled, coverage })
}

/// Extract text → chunk → embed a single PDF file (fastembed in-process).
async fn process_and_embed_pdf(
    doc: &scan::PdfDocument,
    ocr: std::sync::Arc<pdf::OcrRun>,
    vault_path: &str,
    embedder_id: &str,
    recheck: bool,
    reports: &mut Vec<(String, pdf::ExtractionCoverage)>,
) -> Result<Option<usize>, String> {
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let filename = doc.filename.as_str();
    let meta = &doc.meta;
    let path = checked_db_target(vault_path, &doc.path)?;
    let file_for_hash = path.clone();
    let fingerprint = crate::ai::client::run_blocking(move || scan::fingerprint(&file_for_hash)).await?;
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let (unchanged, retrying) = {
        let vault_for_check = vault_path.to_string();
        let key = store_sqlite::document_key(&meta.subject, &meta.grade, &meta.topic, filename);
        let fingerprint_for_check = fingerprint.clone();
        crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault_for_check)?;
            let stored = store_sqlite::indexed_fingerprint(&conn, &key)?;
            Ok((stored.as_ref() == Some(&fingerprint_for_check),
                stored.as_deref().and_then(|s| s.strip_prefix("partial:")) == Some(fingerprint_for_check.as_str())))
        })
        .await?
    };
    if unchanged && !recheck { return Ok(None); }
    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let file_for_extract = path.clone();
    let filename_for_ocr = filename.to_string();
    let extraction = crate::ai::client::run_blocking(move || {
        pdf::extract_text_with_coverage(
            &file_for_extract,
            &ocr,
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
    let coverage = extraction.coverage;
    let incomplete = coverage.ocr_failed_pages > 0;
    reports.push((path.strip_prefix(vault_path).unwrap_or(&path).display().to_string(), coverage.clone()));
    eprintln!(
        "[subject_db] {filename}: pages={} digital={} extraction_failed={} ocr_text={} ocr_failed={} no_text={}",
        coverage.physical_pages,
        coverage.digital_text_pages,
        coverage.extraction_failed_pages,
        coverage.ocr_text_pages,
        coverage.ocr_failed_pages,
        coverage.no_text_pages,
    );
    let pages = extraction.pages;
    // Never replace a previously indexed copy of the same PDF with a failed
    // recheck. A previously successful fingerprint must now permit retry.
    if incomplete && retrying { return Ok(None); }
    if incomplete && unchanged {
        let vault = vault_path.to_owned();
        let key = store_sqlite::document_key(&meta.subject, &meta.grade, &meta.topic, filename);
        crate::ai::client::run_blocking(move || {
            let conn = store_sqlite::open(&vault)?;
            store_sqlite::mark_pdf_for_retry(&conn, &key, &fingerprint)
        }).await?;
        return Ok(None);
    }
    let total_text: usize = pages.iter().map(|p| p.text.len()).sum();
    if total_text < 10 {
        return Err("no text content (scanned PDF?)".to_string());
    }

    let chunks = chunk::chunk_pages(&pages, meta, filename);
    if chunks.is_empty() {
        if incomplete || unchanged || retrying {
            return Err("No usable chunks; previous index retained.".into());
        }
        // A successfully extracted replacement has no indexable chunks.
        let vault_for_empty = vault_path.to_string();
        let subject = meta.subject.clone();
        let grade = meta.grade.clone();
        let topic = meta.topic.clone();
        let filename_owned = filename.to_string();
        crate::ai::client::run_blocking(move || {
            if scan::fingerprint(&path)? != fingerprint {
                return Err("PDF changed during import; scan again.".into());
            }
            let conn = store_sqlite::open(&vault_for_empty)?;
            if scan_cancelled() { return Err("cancelled".into()); }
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
    let texts: Vec<String> = chunks
        .iter()
        .map(|c| {
            let title = chunk::display_title_from_source(&c.source_file);
            chunk::embedding_input(&title, "", &c.text)
        })
        .collect();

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
    let rows = index_rows(chunks, vectors)?;

    if scan_cancelled() {
        return Err("cancelled".to_string());
    }
    let count = rows.len();
    let file_for_final_hash = path.clone();
    if crate::ai::client::run_blocking(move || scan::fingerprint(&file_for_final_hash)).await? != fingerprint {
        return Err("PDF changed during import; scan again.".into());
    }
    let fingerprint = if incomplete { format!("partial:{fingerprint}") } else { fingerprint };
    // SQLite write runs on the blocking pool; Connection never crosses an await.
    let vault_for_write = vault_path.to_string();
    let subject = meta.subject.clone();
    let grade = meta.grade.clone();
    let topic = meta.topic.clone();
    let filename_owned = filename.to_string();
    crate::ai::client::run_blocking(move || {
        let conn = store_sqlite::open(&vault_for_write)?;
        if scan_cancelled() { return Err("cancelled".into()); }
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

fn index_rows(chunks: Vec<Chunk>, vectors: Vec<Vec<f32>>) -> Result<Vec<store_sqlite::IndexRow>, String> {
    if chunks.len() != vectors.len() {
        return Err("Embedding count does not match the extracted chunks.".into());
    }
    Ok(chunks.into_iter().zip(vectors).map(|(chunk, mut vector)| {
        let norm = vector.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
        for x in &mut vector { *x /= norm; }
        (chunk.text, i64::from(chunk.page), chunk.language, vector)
    }).collect())
}

static APP_HANDLE: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub fn init_subject_db(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Ok(dir) = app.path().resource_dir() {
        pdf::set_tessdata_dir(dir.join("resources/tessdata"));
    }
    let _ = APP_HANDLE.set(app.clone());
}

#[tauri::command]
pub async fn subject_db_ocr_status() -> Result<pdf::OcrStatus, String> {
    crate::ai::client::run_blocking(|| Ok(pdf::ocr_status())).await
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
            match copy_pdf_atomically(src_path, &dest) {
                Ok(true) => copied += 1,
                Ok(false) => {}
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
    let (index_grade, index_topic) =
        store_sqlite::resolve_file_hierarchy(grade.as_deref(), topic.as_deref(), &filename)?;

    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        if file_path.exists() {
            std::fs::remove_file(&file_path)
                .map_err(|e| format!("Failed to delete file: {e}"))?;
        }
        let conn = store_sqlite::open(&vault_path)?;
        store_sqlite::delete_document_by_source(
            &conn,
            &subject,
            Some(&index_grade),
            Some(&index_topic),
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
#[allow(clippy::too_many_arguments)]
pub async fn subject_db_import_lore(
    app: tauri::AppHandle,
    vault_path: String,
    subject: String,
    grade: String,
    topic: String,
    filename: String,
    book_dir: String,
    confirmed_lore_books: Vec<store_sqlite::VirtualDocumentRef>,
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
        {
            let conn = store_sqlite::open(&vault_path)?;
            let affected_lore = store_sqlite::outdated_lore_documents(
                &conn,
                &embedder_id,
                chunk::CHUNKER_VERSION,
            )?;
            check_lore_reset(&affected_lore, &confirmed_lore_books)?;
        }

        let base = subject_db_dir_checked(&vault_path)?;
        let target_dir = base.join(&subject).join(&grade).join(&topic);
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed to create Lore import folder: {e}"))?;
        let _ = checked_db_target(&vault_path, &target_dir)?;

        let book = lore::read_book(Path::new(&book_dir))?;
        let unit_count = book.units.len();
        let lore_chunks = lore::chunk_units_with_meta(&book.units);
        if lore_chunks.is_empty() {
            return Err("The Lore book contains no text units to import.".to_string());
        }
        let book_title = book.preview.title.clone();
        let texts: Vec<String> = lore_chunks
            .iter()
            .map(|c| {
                chunk::embedding_input(
                    &book_title,
                    c.section_label.as_deref().unwrap_or(""),
                    &c.text,
                )
            })
            .collect();
        let vectors = embeddings::embed_document_for(&app, &embedder_id, &texts, Some(&SCAN_CANCEL))?;

        // Normalize for pure dot-product cosine and preserve Lore metadata in
        // optional SQLite columns without mutating `chunks.text`.
        let rows: Vec<store_sqlite::LoreIndexRow> = lore_chunks
            .into_iter()
            .zip(vectors)
            .map(|(lc, mut vector)| {
                let norm = vector.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
                for x in vector.iter_mut() {
                    *x /= norm;
                }
                let language = chunk::detect_language(&lc.text);
                (
                    lc.text,
                    lc.page as i64,
                    language,
                    lc.printed_page,
                    lc.section_label,
                    lc.kind,
                    lc.role,
                    vector,
                )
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
        if scan_cancelled() { return Err("cancelled".into()); }
        store_sqlite::reset_if_index_outdated(&conn, &embedder_id, chunk::CHUNKER_VERSION)?;
        store_sqlite::replace_lore_document(
            &conn,
            &subject,
            &grade,
            &topic,
            &filename,
            &book_dir,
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

/// A specific loose-file selection can collide with a real folder named after
/// its filename stem (e.g. `Subject/Test.pdf` and `Subject/Test/Test/Test.pdf`
/// both map to `Subject/Test/Test/Test.pdf` in SQLite). Detect that before
/// returning records for a key that could belong to either physical file.
fn ensure_unique_document_path(
    vault_path: &str,
    subject: &str,
    grade: &str,
    topic: &str,
    filename: &str,
) -> Result<(), String> {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "Invalid document filename.".to_string())?;
    let subject_dir = Path::new(vault_path).join("SubjectDBs").join(subject);
    let mut matches: Vec<PathBuf> = Vec::new();
    if grade == stem && topic == stem {
        let path = subject_dir.join(filename);
        if path.is_file() {
            matches.push(path);
        }
    }
    if topic == stem {
        let path = subject_dir.join(grade).join(filename);
        if path.is_file() {
            matches.push(path);
        }
    }
    let topic_path = subject_dir.join(grade).join(topic).join(filename);
    if topic_path.is_file() {
        matches.push(topic_path);
    }
    if matches.len() > 1 {
        let paths = matches
            .iter()
            .map(|path| path.display().to_string())
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "Ambiguous SubjectDB document key '{subject}/{grade}/{topic}/{filename}': matches {paths}. Rename one of the colliding files or folders to keep them distinct."
        ));
    }
    Ok(())
}

/// Resolve a retrieval selection into SQLite filter values. A selected file
/// gets its deterministic synthetic hierarchy; folder-wide selections keep
/// `None` as an intentional wildcard.
fn resolve_query_scope(
    vault_path: &str,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    file: Option<&str>,
) -> Result<(Option<String>, Option<String>), String> {
    let resolved = store_sqlite::resolve_query_scope(grade, topic, file)?;
    if let (Some(filename), Some(resolved_grade), Some(resolved_topic)) = (
        file,
        resolved.0.as_deref(),
        resolved.1.as_deref(),
    ) {
        ensure_unique_document_path(
            vault_path,
            subject,
            resolved_grade,
            resolved_topic,
            filename,
        )?;
    }
    Ok(resolved)
}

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
    let (query_grade, query_topic) = resolve_query_scope(
        &vault_path,
        &subject,
        grade.as_deref(),
        topic.as_deref(),
        file.as_deref(),
    )?;

    let top_k = top_k.clamp(1, 50) as usize;
    let rerank_enabled = rerank.unwrap_or(false);
    let candidate_k = if rerank_enabled {
        reranker::candidate_pool_size(top_k).max(store_sqlite::hybrid_candidate_count(top_k))
    } else {
        store_sqlite::hybrid_candidate_count(top_k)
    };
    let intent = embeddings::detect_query_intent(&query, None, None);
    let keep_non_content = store_sqlite::is_reference_query(&query);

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
    let vault_for_meta = vault_path.clone();
    let (dense, fts, precise_empty, display_meta) = crate::ai::client::run_blocking(move || {
        // Queries only read; avoid creating the index file/schema or requiring
        // write access during retrieval.
        let conn = store_sqlite::open_read_only(&vault_path)?;
        // Keep dense scan+metadata fetch and FTS in one read snapshot so a
        // concurrent import/delete cannot make winners disappear or mismatch.
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        store_sqlite::assert_embedder(&tx, &embedder_for_index)?;
        let dense = store_sqlite::dense_search_with_role_filter(
            &tx,
            &subject,
            query_grade.as_deref(),
            query_topic.as_deref(),
            file.as_deref(),
            &query_vec,
            candidate_k,
            keep_non_content,
        )?;
        // Strict-first FTS ladder (exact/orthographic, acronym/compound,
        // question fallback, lightweight stemming) with pre-LIMIT role filter.
        let (fts, precise_empty) = store_sqlite::fts_search_hybrid_with_role_filter(
            &tx,
            &subject,
            query_grade.as_deref(),
            query_topic.as_deref(),
            file.as_deref(),
            &fts_query,
            candidate_k,
            keep_non_content,
        )?;
        let ids: Vec<i64> = dense
            .iter()
            .chain(fts.iter())
            .map(|r| r.row.chunk_id)
            .collect();
        let display_meta = store_sqlite::fetch_chunk_display_meta(&tx, &ids);
        tx.commit().map_err(|e| e.to_string())?;
        Ok((dense, fts, precise_empty, display_meta))
    })
    .await?;
    let _ = vault_for_meta;

    // Question fallback must not admit weak dense candidates.
    let dense = store_sqlite::filter_dense_by_floor(
        dense,
        precise_empty,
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
                Ok(reranker::rerank_rows_with_intent_or_fallback(
                    app, &query, candidates, top_k, intent,
                ))
            })
            .await?
        }
    } else {
        let mut fused = store_sqlite::fuse(dense, fts, candidate_k);
        store_sqlite::apply_hybrid_priors(&query, &mut fused, intent);
        reranker::diversify_by_source_rrf(&mut fused);
        fused.truncate(top_k);
        fused
    };

    Ok(final_rows
        .into_iter()
        .map(|s| {
            let (printed_page, section_label) = display_meta
                .get(&s.row.chunk_id)
                .cloned()
                .unwrap_or((None, None));
            ScoredChunk {
                id: s.row.chunk_id.to_string(),
                text: s.row.text,
                source: s.row.source_file,
                page: s.row.page.max(0) as u32,
                subject: s.row.subject,
                grade: s.row.grade,
                topic: s.row.topic,
                score: s.score,
                dense_score: dense_scores.get(&s.row.chunk_id).copied(),
                printed_page,
                section_label,
            }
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
    use std::collections::HashMap;

    #[test]
    fn reset_requires_the_exact_previewed_lore_books() {
        let book = |filename: &str| super::store_sqlite::VirtualDocumentRef {
            subject: "History".into(), grade: "9".into(), topic: "Rome".into(),
            filename: filename.into(),
        };
        let preview = [book("A.lore")];
        assert!(super::check_lore_reset(&[], &[]).is_ok());
        assert!(super::check_lore_reset(&preview, &[]).is_err());
        assert!(super::check_lore_reset(&preview, &preview).is_ok());
        assert!(super::check_lore_reset(&[book("A.lore"), book("B.lore")], &preview).is_err());
    }

    #[test]
    fn copy_pdf_atomically_skips_existing_and_cleans_failed_temps() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.pdf");
        std::fs::write(&source, b"pdf-bytes").unwrap();
        let dest = dir.path().join("dest.pdf");

        assert!(super::copy_pdf_atomically(&source, &dest).unwrap());
        assert_eq!(std::fs::read(&dest).unwrap(), b"pdf-bytes");
        assert!(!super::copy_pdf_atomically(&source, &dest).unwrap());
        assert!(super::copy_pdf_atomically(
            &dir.path().join("missing.pdf"),
            &dir.path().join("other.pdf")
        )
        .is_err());
        let leftovers: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".importing"))
            .collect();
        assert!(leftovers.is_empty());
    }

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
    fn detects_ambiguous_loose_file_collision_before_query() {
        let vault = tempfile::tempdir().unwrap();
        let vault_path = vault.path().to_str().unwrap();
        let root = vault.path().join("SubjectDBs/Englisch/Test/Test");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(vault.path().join("SubjectDBs/Englisch/Test.pdf"), b"loose").unwrap();
        std::fs::write(root.join("Test.pdf"), b"nested").unwrap();
        let error =
            super::resolve_query_scope(vault_path, "Englisch", None, None, Some("Test.pdf"))
                .unwrap_err();
        assert!(error.contains("Ambiguous SubjectDB document key"), "{error}");

        std::fs::remove_file(vault.path().join("SubjectDBs/Englisch/Test.pdf")).unwrap();
        assert_eq!(
            super::resolve_query_scope(vault_path, "Englisch", None, None, Some("Test.pdf"))
                .unwrap(),
            (Some("Test".to_string()), Some("Test".to_string()))
        );
    }

    #[test]
    fn loose_pdf_status_matches_its_synthetic_hierarchy() {
        let vault = tempfile::tempdir().unwrap();
        let path = vault.path().to_str().unwrap();
        let conn = store_sqlite::open(path).unwrap();
        let rows = [("fixture text".to_string(), 1, "en".to_string(), vec![1.0, 0.0])];
        store_sqlite::replace_document(&conn, "English", "curriculum", "curriculum", "curriculum.pdf", &rows, "fingerprint").unwrap();
        let source_counts = HashMap::from([(
            (
                "English".to_string(),
                "curriculum".to_string(),
                "curriculum".to_string(),
                "curriculum.pdf".to_string(),
            ),
            1_i64,
        )]);
        let mut files = vec![SubjectDbFile { name: "curriculum.pdf".into(), is_embedded: false, chunk_count: 0 }];
        mark_loose_pdf_status(&source_counts, "English", None, &mut files);
        assert!(files[0].is_embedded);
        assert_eq!(files[0].chunk_count, 1);
        mark_loose_pdf_status(&source_counts, "English", Some("9"), &mut files);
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
