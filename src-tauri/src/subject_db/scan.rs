use super::{checked_db_target, collect_dirs, is_pdf_path, store_sqlite, FolderMeta};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct PdfDocument {
    pub path: PathBuf,
    pub filename: String,
    pub meta: FolderMeta,
}

fn add_pdfs(
    vault: &str,
    folder: &Path,
    subject: &str,
    grade: Option<&str>,
    topic: Option<&str>,
    docs: &mut Vec<PdfDocument>,
) -> Result<(), String> {
    let folder = checked_db_target(vault, folder)?;
    for entry in std::fs::read_dir(&folder).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| {
            format!(
                "SubjectDB scan: unreadable entry in {}: {e}",
                folder.display()
            )
        })?;
        let entry_path = entry.path();
        if topic.is_some() && entry_path.is_dir() {
            eprintln!(
                "SubjectDB scan: ignoring nested subfolder beyond Subject/Grade/Topic: {}",
                entry_path.display()
            );
            continue;
        }
        if !is_pdf_path(&entry_path) || !entry_path.is_file() {
            continue;
        }
        let path = checked_db_target(vault, &entry_path).map_err(|e| {
            format!(
                "SubjectDB scan: refusing unsafe entry {}: {e}",
                entry_path.display()
            )
        })?;
        let filename = entry.file_name().to_string_lossy().to_string();
        if path.file_stem().and_then(|s| s.to_str()).is_none() {
            return Err(format!(
                "SubjectDB scan: non-UTF-8 PDF filename: {}",
                path.display()
            ));
        }
        let (grade_index, topic_index) =
            store_sqlite::resolve_file_hierarchy(grade, topic, &filename)?;
        docs.push(PdfDocument {
            meta: FolderMeta {
                subject: subject.into(),
                grade: grade_index,
                topic: topic_index,
            },
            path,
            filename,
        });
    }
    Ok(())
}

/// Use the same synthetic hierarchy at all levels, without moving user files.
pub fn collect_documents(vault: &str, root: &Path) -> Result<Vec<PdfDocument>, String> {
    let mut docs = Vec::new();
    for subject in collect_dirs(root)? {
        let name = subject.file_name().to_string_lossy().to_string();
        let subject_path = checked_db_target(vault, &subject.path())?;
        add_pdfs(vault, &subject_path, &name, None, None, &mut docs)?;
        for grade in collect_dirs(&subject_path)? {
            let grade_name = grade.file_name().to_string_lossy().to_string();
            let grade_path = checked_db_target(vault, &grade.path())?;
            add_pdfs(
                vault,
                &grade_path,
                &name,
                Some(&grade_name),
                None,
                &mut docs,
            )?;
            for topic in collect_dirs(&grade_path)? {
                let topic_name = topic.file_name().to_string_lossy().to_string();
                add_pdfs(
                    vault,
                    &topic.path(),
                    &name,
                    Some(&grade_name),
                    Some(&topic_name),
                    &mut docs,
                )?;
            }
        }
    }
    let mut seen_keys: HashMap<String, PathBuf> = HashMap::new();
    for doc in &docs {
        let key = store_sqlite::document_key(
            &doc.meta.subject,
            &doc.meta.grade,
            &doc.meta.topic,
            &doc.filename,
        );
        if let Some(previous) = seen_keys.insert(key.clone(), doc.path.clone()) {
            return Err(format!(
                "Ambiguous SubjectDB document key '{key}': both '{}' and '{}' map to the same indexed document. Rename one of the files or folders to keep them distinct.",
                previous.display(),
                doc.path.display()
            ));
        }
    }
    docs.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(docs)
}

pub fn fingerprint(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    let digest = hash.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for &byte in digest.as_slice() {
        use std::fmt::Write;
        let _ = write!(out, "{byte:02x}");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_all_folder_levels_without_moving_files() {
        let vault = tempfile::tempdir().unwrap();
        let root = vault.path().join("SubjectDBs");
        std::fs::create_dir_all(root.join("English/9/Grammar")).unwrap();
        for relative in [
            "English/curriculum.PDF",
            "English/9/guide.pdf",
            "English/9/Grammar/worksheet.pdf",
        ] {
            std::fs::write(root.join(relative), b"fixture").unwrap();
        }
        let docs = collect_documents(vault.path().to_str().unwrap(), &root).unwrap();
        assert_eq!(docs.len(), 3);
        let subject = docs
            .iter()
            .find(|d| d.filename == "curriculum.PDF")
            .unwrap();
        assert_eq!(
            (&*subject.meta.grade, &*subject.meta.topic),
            ("curriculum", "curriculum")
        );
        let grade = docs.iter().find(|d| d.filename == "guide.pdf").unwrap();
        assert_eq!((&*grade.meta.grade, &*grade.meta.topic), ("9", "guide"));
        let topic = docs.iter().find(|d| d.filename == "worksheet.pdf").unwrap();
        assert_eq!((&*topic.meta.grade, &*topic.meta.topic), ("9", "Grammar"));
        assert!(root.join("English/curriculum.PDF").exists());
    }

    #[test]
    fn rejects_colliding_synthetic_and_real_document_keys() {
        let vault = tempfile::tempdir().unwrap();
        let root = vault.path().join("SubjectDBs");
        std::fs::create_dir_all(root.join("Englisch/Test/Test")).unwrap();
        std::fs::write(root.join("Englisch/Test.pdf"), b"loose").unwrap();
        std::fs::write(root.join("Englisch/Test/Test/Test.pdf"), b"nested").unwrap();
        let error = collect_documents(vault.path().to_str().unwrap(), &root).unwrap_err();
        assert!(
            error.contains("Ambiguous SubjectDB document key"),
            "{error}"
        );
    }

    #[test]
    fn detects_same_name_content_changes() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("same.pdf");
        std::fs::write(&pdf, b"first").unwrap();
        let first = fingerprint(&pdf).unwrap();
        assert_eq!(first, fingerprint(&pdf).unwrap());
        std::fs::write(&pdf, b"second").unwrap();
        assert_ne!(first, fingerprint(&pdf).unwrap());
    }
}
