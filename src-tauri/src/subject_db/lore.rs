//! Read Lore book output directories for importing into a SubjectDB.
//!
//! Expected files in `<book_dir>`:
//! - `book.json` (metadata: slug/title/subject/grades/language/grades...)
//! - `chunks.jsonl` (or `units.jsonl` in newer Lore pipelines), one JSON
//!   object per line with at least `text` and optionally `pages` /
//!   `printed_pages` / `kind` / `exercise_label`.
//!
//! Lore embeddings (Qwen3-Embedding 4B, 2560-dim) are never imported here;
//! TeacherPro splits oversized units with its own chunker and re-embeds
//! everything with the currently selected knowledge-base embedding model.

use serde::Serialize;
use serde_json::Value;
use std::path::Path;

use super::chunk;

const MAX_BOOK_JSON_BYTES: u64 = 4 * 1024 * 1024;
const MAX_UNITS_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_UNITS: usize = 50_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBookPreview {
    pub slug: String,
    pub title: String,
    pub subject: String,
    pub language: Option<String>,
    pub grades: Vec<String>,
    pub page_count: Option<u64>,
    pub unit_count: usize,
    #[serde(default)]
    pub review_page_count: usize,
}

#[derive(Debug, Clone)]
pub struct LoreUnit {
    pub text: String,
    pub page: u32,
    pub printed_page: Option<String>,
    pub section_label: Option<String>,
    pub kind: Option<String>,
    pub role: Option<String>,
    pub is_table: bool,
}

#[derive(Debug, Clone)]
pub struct LoreChunk {
    pub text: String,
    pub page: u32,
    pub printed_page: Option<String>,
    pub section_label: Option<String>,
    pub kind: Option<String>,
    pub role: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LoreBook {
    pub preview: LoreBookPreview,
    pub source_sha256: Option<String>,
    pub updated_at: Option<String>,
    pub units: Vec<LoreUnit>,
}

#[derive(Clone)]
struct BookJson {
    slug: Option<String>,
    title: Option<String>,
    subject: Option<String>,
    language: Option<String>,
    grades: Vec<String>,
    page_count: Option<u64>,
    source_sha256: Option<String>,
    updated_at: Option<String>,
    counts_chunks: Option<usize>,
}

fn value_to_string(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Strip a UTF-8 byte-order mark written by some Windows editors.
fn strip_bom(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

fn parse_book_json(book_dir: &Path) -> Result<BookJson, String> {
    let path = book_dir.join("book.json");
    let metadata = std::fs::metadata(&path)
        .map_err(|e| format!("Lore book.json not found: {e}"))?;
    if metadata.len() > MAX_BOOK_JSON_BYTES {
        return Err("Lore book.json is too large.".to_string());
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("Failed to read book.json: {e}"))?;
    let value: Value = serde_json::from_str(strip_bom(&raw)).map_err(|e| format!("Invalid book.json: {e}"))?;
    let obj = value
        .as_object()
        .ok_or_else(|| "Invalid book.json: expected a JSON object.".to_string())?;

    let mut grades: Vec<String> = Vec::new();
    if let Some(Value::Array(items)) = obj.get("grades") {
        for item in items {
            if let Some(text) = value_to_string(Some(item)) {
                if !grades.contains(&text) {
                    grades.push(text);
                }
            }
        }
    }
    if grades.is_empty() {
        if let Some(grade) = value_to_string(obj.get("grade")) {
            grades.push(grade);
        }
    }
    // Grades like ["9", "10"] are shown as "9-10" in folder suggestions.
    if grades.len() > 2 {
        grades.truncate(2);
    }

    let counts_chunks = obj
        .get("counts")
        .and_then(|c| c.get("chunks"))
        .and_then(|c| c.as_u64())
        .map(|c| c as usize);

    Ok(BookJson {
        slug: value_to_string(obj.get("slug")),
        title: value_to_string(obj.get("title")),
        subject: value_to_string(obj.get("subject")),
        language: value_to_string(obj.get("language")),
        grades,
        page_count: obj.get("page_count").and_then(|v| v.as_u64()),
        source_sha256: value_to_string(obj.get("source_sha256")),
        updated_at: value_to_string(obj.get("updated_at")),
        counts_chunks,
    })
}

fn units_file_path(book_dir: &Path) -> Option<std::path::PathBuf> {
    for name in ["chunks.jsonl", "units.jsonl"] {
        let path = book_dir.join(name);
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

fn count_non_empty_lines(path: &Path) -> Result<usize, String> {
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_UNITS_FILE_BYTES {
        return Err("Lore units file is too large (limit 128 MB).".to_string());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
    Ok(strip_bom(&raw).lines().filter(|line| !line.trim().is_empty()).count())
}

/// Parse the first positive integer in `pages`, `printed_pages`, or similar
/// fields ("31-32" → 31, 12 → 12, [3, 4] → 3).
fn first_page_value(value: &Value) -> Option<u32> {
    match value {
        Value::Number(n) => n
            .as_u64()
            .filter(|p| *p > 0 && *p <= u32::MAX as u64)
            .map(|p| p as u32),
        Value::String(text) => {
            let digits: String = text
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            digits.parse::<u32>().ok().filter(|p| *p > 0)
        }
        Value::Array(items) => items.iter().find_map(first_page_value),
        _ => None,
    }
}

fn unit_page(obj: &serde_json::Map<String, Value>) -> u32 {
    let citation = obj.get("citation").and_then(Value::as_object);
    obj.get("pages")
        .and_then(first_page_value)
        .or_else(|| obj.get("printed_pages").and_then(first_page_value))
        .or_else(|| obj.get("page").and_then(first_page_value))
        .or_else(|| {
            citation.and_then(|c| {
                c.get("scan_pages")
                    .and_then(first_page_value)
                    .or_else(|| c.get("printed_pages").and_then(first_page_value))
                    .or_else(|| c.get("page").and_then(first_page_value))
            })
        })
        .unwrap_or(1)
}

fn non_empty_str(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn unit_printed_page(obj: &serde_json::Map<String, Value>) -> Option<String> {
    let citation = obj.get("citation").and_then(Value::as_object);
    non_empty_str(obj.get("printed_pages"))
        .or_else(|| non_empty_str(citation.and_then(|c| c.get("printed_pages"))))
}

fn unit_section_label(obj: &serde_json::Map<String, Value>) -> Option<String> {
    let parts: Vec<String> = [
        non_empty_str(obj.get("chapter")),
        non_empty_str(obj.get("section")),
        non_empty_str(obj.get("exercise_label")).map(|l| format!("Ex. {l}")),
    ]
    .into_iter()
    .flatten()
    .collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

fn has_word(lower: &str, needle: &str) -> bool {
    lower
        .split(|ch: char| !ch.is_alphanumeric())
        .any(|word| word == needle)
}

/// Infer canonical section role from a Lore chapter title when older
/// `chunks.jsonl` exports omit the explicit `role` field (mirrors Lore
/// `structure::classify_chapter_role`).
fn classify_chapter_role(title: &str) -> Option<String> {
    let lower = title.trim().to_lowercase();
    if lower.is_empty() {
        return None;
    }
    if ["front matter", "vorspann", "vorwort", "impressum", "imprint", "bildnachweis"]
        .iter()
        .any(|k| lower.contains(k))
    {
        return Some("front_matter".to_string());
    }
    if has_word(&lower, "inhalt")
        || lower.starts_with("inhaltsverzeichnis")
        || lower.starts_with("inhaltsübersicht")
        || lower.starts_with("inhaltsuebersicht")
        || has_word(&lower, "contents")
        || lower.contains("table of contents")
    {
        return Some("contents".to_string());
    }
    if [
        "vocabulary", "word bank", "wordbank", "glossary", "wörterverzeichnis",
        "woerterverzeichnis", "worterverzeichnis", "worterklärungen", "wörterklärungen",
        "worterklaerungen", "woerterklaerungen", "vokabel", "lexikon", "register",
    ]
    .iter()
    .any(|k| lower.contains(k))
    {
        return Some("vocabulary".to_string());
    }
    let mentions_solution = lower.contains("musterlösung")
        || lower.contains("musterloesung")
        || lower.contains("lösungsteil")
        || lower.contains("loesungsteil")
        || lower.contains("answer key")
        || has_word(&lower, "solutions")
        || has_word(&lower, "lösungen")
        || has_word(&lower, "loesungen")
        || matches!(lower.as_str(), "solution" | "lösung" | "loesung");
    if mentions_solution {
        let science_context = [
            "mixture", "mixtures", "aqueous", "acid", "acids", "base", "bases",
            "basen", "molarity", "solvent", "solute", "säure", "säuren", "saeure",
            "gemisch", "konzentration", "salz", "salze",
        ]
        .iter()
        .any(|w| has_word(&lower, w));
        if !science_context {
            return Some("solutions".to_string());
        }
    }
    None
}

fn load_units_file(path: &Path) -> Result<Vec<LoreUnit>, String> {
    let metadata = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if metadata.len() > MAX_UNITS_FILE_BYTES {
        return Err("Lore units file is too large (limit 128 MB).".to_string());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
    let mut units = Vec::new();
    for (line_no, line) in strip_bom(&raw).lines().enumerate() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if units.len() >= MAX_UNITS {
            return Err(format!("Lore book has more than {MAX_UNITS} units."));
        }
        let value: Value = serde_json::from_str(line)
            .map_err(|e| format!("Invalid JSON in {} line {}: {e}", path.display(), line_no + 1))?;
        let Some(obj) = value.as_object() else {
            continue;
        };
        let text = obj
            .get("text")
            .and_then(|t| t.as_str())
            .map(str::trim)
            .unwrap_or("");
        if text.is_empty() {
            continue;
        }
        let kind = non_empty_str(obj.get("kind")).map(|k| k.to_ascii_lowercase());
        let role = non_empty_str(obj.get("role"))
            .map(|r| r.to_ascii_lowercase())
            .or_else(|| {
                non_empty_str(obj.get("chapter"))
                    .and_then(|ch| classify_chapter_role(&ch))
            });
        let is_table = kind.as_deref() == Some("table");
        units.push(LoreUnit {
            text: text.to_string(),
            page: unit_page(obj),
            printed_page: unit_printed_page(obj),
            section_label: unit_section_label(obj),
            kind,
            role,
            is_table,
        });
    }
    Ok(units)
}

/// Lightweight metadata preview used by the import dialog (does not parse all
/// unit text beyond counting lines).
pub fn preview_book(book_dir: &Path) -> Result<LoreBookPreview, String> {
    if !book_dir.is_dir() {
        return Err("Lore book folder not found.".to_string());
    }
    let book = parse_book_json(book_dir)?;
    let units_path = units_file_path(book_dir)
        .ok_or_else(|| "No chunks.jsonl or units.jsonl found in this folder.".to_string())?;
    let unit_count = book
        .counts_chunks
        .unwrap_or(count_non_empty_lines(&units_path)?);
    Ok(build_preview(book_dir, book, unit_count))
}

fn read_sidecar_review_count(book_dir: &Path) -> usize {
    let path = book_dir.join("scanner-sidecar.json");
    let Ok(raw) = std::fs::read_to_string(path) else {
        return 0;
    };
    let Ok(value) = serde_json::from_str::<Value>(strip_bom(&raw)) else {
        return 0;
    };
    value
        .get("pages")
        .and_then(Value::as_array)
        .map(|pages| {
            pages
                .iter()
                .filter(|p| p.get("needs_review").and_then(Value::as_bool) == Some(true))
                .count()
        })
        .unwrap_or(0)
}

fn build_preview(book_dir: &Path, book: BookJson, unit_count: usize) -> LoreBookPreview {
    let folder_slug = book_dir
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("lore-book")
        .to_string();
    let slug = book.slug.unwrap_or_else(|| folder_slug.clone());
    let title = book
        .title
        .clone()
        .or_else(|| book.subject.clone())
        .unwrap_or_else(|| slug.clone());
    let subject = book
        .subject
        .clone()
        .unwrap_or_else(|| title.clone());
    LoreBookPreview {
        slug,
        title,
        subject,
        language: book.language,
        grades: book.grades,
        page_count: book.page_count,
        unit_count,
        review_page_count: read_sidecar_review_count(book_dir),
    }
}

/// Parse book metadata + all units.
pub fn read_book(book_dir: &Path) -> Result<LoreBook, String> {
    if !book_dir.is_dir() {
        return Err("Lore book folder not found.".to_string());
    }
    let book = parse_book_json(book_dir)?;
    let units_path = units_file_path(book_dir)
        .ok_or_else(|| "No chunks.jsonl or units.jsonl found in this folder.".to_string())?;
    let units = load_units_file(&units_path)?;
    let preview = build_preview(book_dir, book.clone(), units.len());
    Ok(LoreBook {
        preview,
        source_sha256: book.source_sha256,
        updated_at: book.updated_at,
        units,
    })
}

/// Split Lore units with TeacherPro's own chunker while keeping structural
/// metadata (`printed_page`, `section_label`, `kind`, `role`) out of
/// `chunks.text` so FTS5, language detection, and embeddings stay clean. Table
/// units use `split_page()` so repeated Markdown column headers and separator
/// rows stay intact. Drops footer-only fragments and merges consecutive tiny
/// `explanation`/`vocabulary` units within the same page/section/role (Lore
/// `chunk.rs::merge_tiny_chunks`).
pub fn chunk_units_with_meta(units: &[LoreUnit]) -> Vec<LoreChunk> {
    let mut out: Vec<LoreChunk> = Vec::new();
    for unit in units {
        let pieces = if unit.is_table {
            chunk::split_page(&unit.text)
        } else {
            chunk::split_lore_text(&unit.text)
        };
        for piece in pieces {
            let est_tokens = piece.chars().count() / 4;
            let droppable_kind = matches!(
                unit.kind.as_deref().unwrap_or("explanation"),
                "explanation" | "front_matter"
            );
            if droppable_kind && est_tokens < 15 && chunk::is_footer_only_text(&piece) {
                continue;
            }
            let can_merge = if let Some(prev) = out.last() {
                let prev_tokens = prev.text.chars().count() / 4;
                let mergeable_kind = matches!(
                    prev.kind.as_deref().unwrap_or("explanation"),
                    "explanation" | "vocabulary"
                ) && prev.kind == unit.kind;
                prev_tokens < 15
                    && mergeable_kind
                    && prev.page == unit.page
                    && prev.section_label == unit.section_label
                    && prev.role == unit.role
                    && prev.text.chars().count() + 2 + piece.chars().count() <= 1000
            } else {
                false
            };
            if can_merge {
                let prev = out.last_mut().unwrap();
                prev.text.push_str("\n\n");
                prev.text.push_str(&piece);
                if prev.printed_page.is_none() {
                    prev.printed_page = unit.printed_page.clone();
                }
                continue;
            }
            out.push(LoreChunk {
                text: piece,
                page: unit.page,
                printed_page: unit.printed_page.clone(),
                section_label: unit.section_label.clone(),
                kind: unit.kind.clone(),
                role: unit.role.clone(),
            });
        }
    }
    out
}

/// Split Lore units with TeacherPro's own chunker (oversized explanation
/// units get sub-chunks on the same page so embeddings stay within the
/// model's effective context). Returns `(text, page)` pairs.
#[cfg(test)]
pub fn chunk_units(units: &[LoreUnit]) -> Vec<(String, u32)> {
    chunk_units_with_meta(units)
        .into_iter()
        .map(|c| (c.text, c.page))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_fixture(dir: &Path) {
        std::fs::write(
            dir.join("book.json"),
            r#"{
              "slug": "demo-book",
              "title": "Demo Book",
              "subject": "History",
              "language": "de",
              "grades": [9, 10],
              "page_count": 12,
              "source_sha256": "abc123",
              "updated_at": "2026-01-01T00:00:00Z",
              "counts": {"chunks": 3}
            }"#,
        )
        .unwrap();
        let long_text = "Satz eins. ".repeat(120);
        let lines = [
            serde_json::json!({"text": "Kurzer Absatz über die Mauer.", "pages": "31-32", "kind": "explanation"}),
            serde_json::json!({"text": long_text, "pages": 7, "printed_pages": "5", "kind": "exercise", "exercise_label": "1.2"}),
            serde_json::json!({"text": "   ", "pages": "9"}),
            serde_json::json!({"text": "Nur printed pages vorhanden.", "pages": null, "printed_pages": "12"}),
        ]
        .iter()
        .map(|v| v.to_string())
        .collect::<Vec<_>>()
        .join("\n");
        std::fs::write(dir.join("chunks.jsonl"), lines).unwrap();
    }

    #[test]
    fn preview_reads_metadata_and_counts_units() {
        let dir = tempfile::tempdir().unwrap();
        write_fixture(dir.path());
        let preview = preview_book(dir.path()).unwrap();
        assert_eq!(preview.slug, "demo-book");
        assert_eq!(preview.title, "Demo Book");
        assert_eq!(preview.subject, "History");
        assert_eq!(preview.grades, vec!["9", "10"]);
        assert_eq!(preview.page_count, Some(12));
        // book.json counts.chunks takes precedence for the preview.
        assert_eq!(preview.unit_count, 3);
        assert_eq!(preview.review_page_count, 0);

        std::fs::write(
            dir.path().join("scanner-sidecar.json"),
            r#"{"schema_version":1,"pages":[{"pdf_page":1,"needs_review":true},{"pdf_page":2,"needs_review":false},{"pdf_page":3,"needs_review":true}]}"#,
        )
        .unwrap();
        let preview_with_sidecar = preview_book(dir.path()).unwrap();
        assert_eq!(preview_with_sidecar.review_page_count, 2);
    }

    #[test]
    fn read_book_skips_blank_text_and_parses_pages() {
        let dir = tempfile::tempdir().unwrap();
        write_fixture(dir.path());
        let book = read_book(dir.path()).unwrap();
        assert_eq!(book.units.len(), 3);
        assert_eq!(book.units[0].page, 31);
        assert_eq!(book.units[1].page, 7);
        assert_eq!(book.units[2].page, 12);
        assert_eq!(book.source_sha256.as_deref(), Some("abc123"));
    }

    #[test]
    fn chunk_units_splits_long_units_and_keeps_page() {
        let dir = tempfile::tempdir().unwrap();
        write_fixture(dir.path());
        let book = read_book(dir.path()).unwrap();
        let chunks = chunk_units(&book.units);
        assert!(chunks.len() > book.units.len());
        let long_chunks: Vec<_> = chunks.iter().filter(|(_, page)| *page == 7).collect();
        assert!(long_chunks.len() >= 2);
        assert!(long_chunks.iter().all(|(text, _)| text.len() <= 1100));
        assert!(chunks.iter().any(|(text, page)| text.contains("Mauer") && *page == 31));
        assert!(chunks.iter().any(|(text, page)| text.contains("printed pages") && *page == 12));
    }

    #[test]
    fn supports_units_jsonl_fallback_and_rejects_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("book.json"), r#"{"title": "T"}"#).unwrap();
        assert!(preview_book(dir.path()).is_err());
        std::fs::write(
            dir.path().join("units.jsonl"),
            concat!(
                "{\"text\":\"Ein Unit-Text aus neuerem Format.\",\"pages\":\"4\"}\n",
                "{\"text\":\"Exported bundle unit with citation.\",\"citation\":{\"scan_pages\":\"31-32\",\"printed_pages\":\"29-30\"}}\n",
                "{\"text\":\"Exported bundle printed-only unit.\",\"citation\":{\"printed_pages\":\"14\"}}\n",
            ),
        )
        .unwrap();
        let preview = preview_book(dir.path()).unwrap();
        assert_eq!(preview.unit_count, 3);
        assert_eq!(preview.title, "T");
        let book = read_book(dir.path()).unwrap();
        assert_eq!(book.units[0].page, 4);
        assert_eq!(book.units[1].page, 31);
        assert_eq!(book.units[2].page, 14);
    }

    #[test]
    fn strips_utf8_bom_across_lore_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("book.json"), "\u{feff}{\"title\":\"BOM Book\"}").unwrap();
        std::fs::write(
            dir.path().join("units.jsonl"),
            "\u{feff}{\"text\":\"Text nach BOM.\",\"pages\":\"2\"}\n",
        )
        .unwrap();
        std::fs::write(
            dir.path().join("scanner-sidecar.json"),
            "\u{feff}{\"schema_version\":1,\"pages\":[{\"pdf_page\":1,\"needs_review\":true}]}",
        )
        .unwrap();

        let preview = preview_book(dir.path()).unwrap();
        assert_eq!(preview.title, "BOM Book");
        assert_eq!(preview.unit_count, 1);
        assert_eq!(preview.review_page_count, 1);

        let book = read_book(dir.path()).unwrap();
        assert_eq!(book.units.len(), 1);
        assert_eq!(book.units[0].text, "Text nach BOM.");
        assert_eq!(book.units[0].page, 2);
    }

    #[test]
    fn preserves_role_kind_drops_footers_and_merges_tiny_explanations_only() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("book.json"), r#"{"title":"Meta"}"#).unwrap();
        let lines = [
            serde_json::json!({"text": "122 one hundred and twenty-two", "pages": 1, "kind": "explanation", "role": "main"}),
            serde_json::json!({"text": "Short note one.", "pages": 2, "kind": "explanation", "role": "main"}),
            serde_json::json!({"text": "Short note two.", "pages": 2, "kind": "explanation", "role": "main"}),
            serde_json::json!({"text": "Exercise 1: Fill in.", "pages": 2, "kind": "exercise", "role": "main"}),
            serde_json::json!({"text": "Exercise 2: Rewrite.", "pages": 2, "kind": "exercise", "role": "main"}),
            serde_json::json!({"text": "Answer key line.", "pages": 9, "kind": "solution", "role": "solutions"}),
        ]
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join("\n");
        std::fs::write(dir.path().join("chunks.jsonl"), lines).unwrap();

        let book = read_book(dir.path()).unwrap();
        let chunks = chunk_units_with_meta(&book.units);
        // Footer dropped; two tiny explanations merged; two exercises kept separate; solution keeps role/kind.
        assert_eq!(chunks.len(), 4);
        assert!(chunks[0].text.contains("Short note one.") && chunks[0].text.contains("Short note two."));
        assert_eq!(chunks[1].kind.as_deref(), Some("exercise"));
        assert_eq!(chunks[2].kind.as_deref(), Some("exercise"));
        assert_eq!(chunks[3].kind.as_deref(), Some("solution"));
        assert_eq!(chunks[3].role.as_deref(), Some("solutions"));

        // Numeric/word-number solutions >= min_chars must never be dropped as
        // page-number footers, and chapters like "Front matter" infer role
        // when `role` is absent.
        std::fs::write(
            dir.path().join("units.jsonl"),
            concat!(
                "{\"text\":\"Impressum Seite 2\",\"pages\":2,\"chapter\":\"Front matter\",\"kind\":\"explanation\"}\n",
                "{\"text\":\"122 one hundred and twenty-two\",\"pages\":9,\"chapter\":\"Lösungen\",\"kind\":\"solution\"}\n",
                "{\"text\":\"122 one hundred and twenty-two\",\"pages\":1,\"chapter\":\"Main\",\"kind\":\"explanation\"}\n",
            ),
        )
        .unwrap();
        std::fs::remove_file(dir.path().join("chunks.jsonl")).unwrap();
        let inferred = read_book(dir.path()).unwrap();
        assert_eq!(inferred.units[0].role.as_deref(), Some("front_matter"));
        assert_eq!(inferred.units[1].role.as_deref(), Some("solutions"));
        let inferred_chunks = chunk_units_with_meta(&inferred.units);
        assert_eq!(inferred_chunks.len(), 2);
        assert!(inferred_chunks.iter().any(|c| c.kind.as_deref() == Some("solution")));
        assert!(!inferred_chunks.iter().any(|c| c.page == 1));
    }
}
