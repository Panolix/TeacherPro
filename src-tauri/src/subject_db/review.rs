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
    #[serde(default)]
    clear: bool,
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
            self.grade.as_deref(),
            self.topic.as_deref(),
            &self.filename,
        )?;
        super::ensure_unique_document_path(vault, &self.subject, &grade, &topic, &self.filename)?;
        let meta = FolderMeta {
            subject: self.subject.clone(),
            grade,
            topic,
        };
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
    app: tauri::AppHandle,
    vault_path: String,
    source: Source,
    first: u32,
    last: Option<u32>,
    ocr_mode: Option<pdf::OcrMode>,
) -> Result<Preview, String> {
    let _guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    run_blocking(move || {
        let vault = crate::validated_vault_path(&vault_path)?
            .to_string_lossy()
            .into_owned();
        let (path, _, fingerprint) = source.resolve(&vault)?;
        let pages = pdf::review_pages(
            &path,
            &pdf::OcrRun::new(ocr_mode),
            first,
            last,
            &mut |page, total| {
                let _ = app.emit(
                    "subject-db-progress",
                    serde_json::json!({
                        "phase": "ocr", "filename": source.filename, "page": page, "totalPages": total,
                    }),
                );
            },
            &scan_cancelled,
        )?;
        if scan::fingerprint(&path)? != fingerprint {
            return Err("PDF changed during review.".into());
        }
        Ok(Preview { fingerprint, pages })
    })
    .await
}

#[tauri::command]
pub async fn subject_db_apply_ocr(
    app: tauri::AppHandle,
    vault_path: String,
    source: Source,
    fingerprint: String,
    pages: Vec<PageEdit>,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().await;
    SCAN_CANCEL.store(false, Ordering::Relaxed);
    run_blocking(move || {
        let vault = crate::validated_vault_path(&vault_path)?
            .to_string_lossy()
            .into_owned();
        let model = embeddings::selected_embedder_id()?;
        apply_review(
            &vault,
            &source,
            &fingerprint,
            pages,
            &model,
            &scan_cancelled,
            |texts| embeddings::embed_document_for(&app, &model, texts, Some(&SCAN_CANCEL)),
        )
    })
    .await
}

fn apply_review(
    vault: &str,
    source: &Source,
    fingerprint: &str,
    pages: Vec<PageEdit>,
    model: &str,
    cancelled: &dyn Fn() -> bool,
    embed: impl FnOnce(&[String]) -> Result<Vec<Vec<f32>>, String>,
) -> Result<(), String> {
    let (path, meta, current) = source.resolve(vault)?;
    if current != fingerprint {
        return Err("PDF changed. Review it again.".into());
    }
    let (_, count) = pdf::review_document(&path)?;
    let mut seen = BTreeSet::new();
    let mut chunks = Vec::new();
    let mut cleared_pages = Vec::new();
    if pages.is_empty() || pages.len() > pdf::MAX_OCR_PAGES {
        return Err("Select 1–300 reviewed pages.".into());
    }
    for edit in pages {
        if cancelled() {
            return Err("cancelled".into());
        }
        if edit.page == 0 || edit.page as usize > count || !seen.insert(edit.page) {
            return Err("Invalid or duplicate page.".into());
        }
        if edit.clear {
            cleared_pages.push(edit.page as i64);
            continue;
        }
        let page = pdf::PageText {
            text: edit.text,
            page_num: edit.page,
        };
        let parts = chunk::chunk_pages(&[page], &meta, &source.filename);
        if parts.is_empty() {
            return Err("A selected page has no indexable text.".into());
        }
        chunks.extend(parts);
    }
    {
        let conn = store_sqlite::open_read_only(vault)?;
        if store_sqlite::is_index_outdated(&conn, model, chunk::CHUNKER_VERSION)? {
            return Err("Run Scan & Import before reviewing pages with this model.".into());
        }
    }
    let rows = if chunks.is_empty() {
        Vec::new()
    } else {
        let texts: Vec<_> = chunks
            .iter()
            .map(|c| {
                let title = chunk::display_title_from_source(&c.source_file);
                chunk::embedding_input(&title, "", &c.text)
            })
            .collect();
        let vectors = embed(&texts)?;
        super::index_rows(chunks, vectors)?
    };
    if scan::fingerprint(&path)? != fingerprint {
        return Err("PDF changed during indexing.".into());
    }
    if cancelled() {
        return Err("cancelled".into());
    }
    let conn = store_sqlite::open(vault)?;
    store_sqlite::assert_embedder(&conn, model)?;
    store_sqlite::replace_reviewed_pages_with_clears(
        &conn,
        &meta,
        &source.filename,
        fingerprint,
        &rows,
        &cleared_pages,
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, fs};

    #[test]
    fn review_preserves_pdf_and_rejects_stale_or_cancelled_edits() {
        let temp = tempfile::tempdir().unwrap();
        let vault = temp.path().to_str().unwrap();
        let folder = temp.path().join("SubjectDBs/History/9/Rome");
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("lesson.pdf");
        let bytes = include_bytes!("../../tests/fixtures/ocr-bilingual.pdf");
        fs::write(&path, bytes).unwrap();
        let source = Source {
            subject: "History".into(),
            grade: Some("9".into()),
            topic: Some("Rome".into()),
            filename: "lesson.pdf".into(),
        };
        let hash = scan::fingerprint(&path).unwrap();
        let conn = store_sqlite::open(vault).unwrap();
        store_sqlite::reset_if_index_outdated(&conn, "test", chunk::CHUNKER_VERSION).unwrap();
        store_sqlite::replace_document(
            &conn,
            "History",
            "9",
            "Rome",
            "lesson.pdf",
            &[("Uncorrected".into(), 1, "en".into(), vec![1., 0.])],
            &hash,
        )
        .unwrap();
        let (_, meta, preview) = source.resolve(vault).unwrap();
        let approved = "Übung 4: Größe und Gewicht\nCompare height and weight.";
        let edits = || {
            vec![PageEdit {
                page: 1,
                text: approved.into(),
                clear: false,
            }]
        };
        let lookup = |q| store_sqlite::fts_search_precise(&conn, "History", None, None, None, q, 5).unwrap();
        let cancel = Cell::new(false);
        let result = apply_review(
            vault,
            &source,
            &preview,
            edits(),
            "test",
            &|| cancel.get(),
            |_| {
                cancel.set(true);
                Ok(vec![vec![0., 1.]])
            },
        );
        assert_eq!(result.unwrap_err(), "cancelled");
        assert_eq!(lookup("Uncorrected").len(), 1);
        let changed = || fs::write(&path, [bytes.as_slice(), b"\n% changed"].concat()).unwrap();
        changed();
        assert!(apply_review(
            vault,
            &source,
            &preview,
            edits(),
            "test",
            &|| false,
            |_| unreachable!()
        )
        .is_err());
        fs::write(&path, bytes).unwrap();
        let result = apply_review(vault, &source, &preview, edits(), "test", &|| false, |_| {
            changed();
            Ok(vec![vec![0., 1.]])
        });
        assert_eq!(result.unwrap_err(), "PDF changed during indexing.");
        assert_eq!(lookup("Uncorrected").len(), 1);
        fs::write(&path, bytes).unwrap();
        apply_review(vault, &source, &preview, edits(), "test", &|| false, |texts| {
            assert_eq!(texts, &[chunk::embedding_input("lesson", "", approved)]);
            Ok(vec![vec![0., 1.]])
        })
        .unwrap();
        let doc = scan::PdfDocument {
            path: path.clone(),
            filename: source.filename.clone(),
            meta,
        };
        for _ in 0..2 {
            let mut reports = vec![];
            let result = tauri::async_runtime::block_on(super::super::process_and_embed_pdf(
                &doc,
                Default::default(),
                vault,
                "test",
                false,
                &mut reports,
            ));
            assert_eq!(result.unwrap(), None);
            assert!(reports.is_empty());
        }
        assert!(lookup("Uncorrected").is_empty());
        let row = &lookup("Gewicht")[0].row;
        assert_eq!(row.text, approved);
        assert_eq!(
            (
                &*row.subject,
                &*row.grade,
                &*row.topic,
                &*row.source_file,
                row.page
            ),
            ("History", "9", "Rome", "lesson.pdf", 1)
        );
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
}
