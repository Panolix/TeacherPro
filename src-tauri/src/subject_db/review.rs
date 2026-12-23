//! Explicit, page-scoped OCR recovery. Never modify a source PDF, reset the
//! index, or replace unselected pages while reviewing a document.
use super::{chunk, pdf, scan, scan_cancelled, store_sqlite, FolderMeta, SCAN_CANCEL, WRITE_LOCK};
use crate::ai::{client::run_blocking, embeddings};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, path::PathBuf, sync::atomic::Ordering};
use tauri::Emitter;

#[derive(Deserialize)]
pub struct Source {
    subject: String,
    grade: Option<String>,
    topic: Option<String>,
    filename: String,
}

#[derive(Serialize)]
pub struct Preview {
    fingerprint: String,
    pages: Vec<pdf::ReviewPage>,
}

#[derive(Deserialize)]
pub struct PageEdit {
    page: u32,
    text: String,
}

impl Source {
    fn resolve(&self, vault: &str) -> Result<(PathBuf, FolderMeta, String), String> {
        let mut path = super::subject_db_dir_checked(vault)?;
        path.push(super::validate_segment(&self.subject, "subject")?);
        for folder in [&self.grade, &self.topic].into_iter().flatten() {
            path.push(super::validate_segment(folder, "folder")?);
        }
        path.push(super::validate_segment(&self.filename, "filename")?);
        let path = super::checked_db_target(vault, &path)?;
        if !super::is_pdf_path(&path) || !path.is_file() {
            return Err("Select a PDF in the knowledge base.".into());
        }
        let (grade, topic) = store_sqlite::resolve_file_hierarchy(
            self.grade.as_deref(), self.topic.as_deref(), &self.filename,
        )?;
        super::ensure_unique_document_path(vault, &self.subject, &grade, &topic, &self.filename)?;
        let meta = FolderMeta { subject: self.subject.clone(), grade, topic };
        let key = store_sqlite::document_key(&meta.subject, &meta.grade, &meta.topic, &self.filename);
        let hash = scan::fingerprint(&path)?;
        let conn = store_sqlite::open_read_only(vault)?;
        let stored = store_sqlite::indexed_fingerprint(&conn, &key)?.unwrap_or_default();
        if stored != hash && stored != format!("partial:{hash}") {
            return Err("Scan the current PDF before reviewing its OCR.".into());
        }
        Ok((path, meta, hash))
    }
}

#[tauri::command]
pub async fn subject_db_ocr_preview(
    app: tauri::AppHandle, vault_path: String, source: Source, first: u32, last: Option<u32>,
    ocr_mode: Option<pdf::OcrMode>,
) -> Result<Preview, String> {
    let _guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    run_blocking(move || {
        let vault = crate::validated_vault_path(&vault_path)?.to_string_lossy().into_owned();
        let (path, _, fingerprint) = source.resolve(&vault)?;
        let pages = pdf::review_pages(&path, &pdf::OcrRun::new(ocr_mode), first, last, &mut |page, total| {
            let _ = app.emit("subject-db-progress", serde_json::json!({
                "phase": "ocr", "filename": source.filename, "page": page, "totalPages": total,
            }));
        }, &scan_cancelled)?;
        if scan::fingerprint(&path)? != fingerprint { return Err("PDF changed during review.".into()); }
        Ok(Preview { fingerprint, pages })
    }).await
}

#[tauri::command]
pub async fn subject_db_apply_ocr(
    app: tauri::AppHandle, vault_path: String, source: Source, fingerprint: String, pages: Vec<PageEdit>,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    run_blocking(move || {
        let vault = crate::validated_vault_path(&vault_path)?.to_string_lossy().into_owned();
        let (path, meta, current) = source.resolve(&vault)?;
        if current != fingerprint { return Err("PDF changed. Review it again.".into()); }
        let count = pdf_oxide::PdfDocument::open(&path).and_then(|doc| doc.page_count()).map_err(|e| e.to_string())?;
        let mut seen = BTreeSet::new();
        let mut chunks = Vec::new();
        if pages.is_empty() || pages.len() > pdf::MAX_OCR_PAGES { return Err("Select 1–300 reviewed pages.".into()); }
        for edit in pages {
            if edit.page == 0 || edit.page as usize > count || !seen.insert(edit.page) {
                return Err("Invalid or duplicate page.".into());
            }
            let page = pdf::PageText { text: edit.text, page_num: edit.page };
            let parts = chunk::chunk_pages(&[page], &meta, &source.filename);
            if parts.is_empty() { return Err("A selected page has no indexable text.".into()); }
            chunks.extend(parts);
        }
        let model = embeddings::selected_embedder_id()?;
        {
            let conn = store_sqlite::open_read_only(&vault)?;
            if store_sqlite::is_index_outdated(&conn, &model, chunk::CHUNKER_VERSION)? {
                return Err("Run Scan & Import before reviewing pages with this model.".into());
            }
        }
        let texts: Vec<_> = chunks.iter().map(|c| c.text.clone()).collect();
        let vectors = embeddings::embed_document_for(&app, &model, &texts, Some(&SCAN_CANCEL))?;
        let rows = super::index_rows(chunks, vectors)?;
        if scan::fingerprint(&path)? != fingerprint { return Err("PDF changed during indexing.".into()); }
        if scan_cancelled() { return Err("cancelled".into()); }
        let conn = store_sqlite::open(&vault)?;
        store_sqlite::assert_embedder(&conn, &model)?;
        store_sqlite::replace_reviewed_pages(&conn, &meta, &source.filename, &fingerprint, &rows)?;
        Ok(())
    }).await
}
