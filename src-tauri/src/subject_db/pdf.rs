use std::path::Path;

/// Text content of a single page.
#[derive(Debug, Clone)]
pub struct PageText {
    pub text: String,
    pub page_num: u32,
}

/// Extract text from a PDF file.
///
/// Strategy:
/// 1. Try `pdf_oxide` for digital PDFs (pure Rust, works everywhere).
/// 2. If extraction yields very little text (< 50 chars) and Tesseract CLI
///    is available, render pages via `pdftoppm` + OCR via `tesseract`.
/// 3. Otherwise, return what we got (or an error).
///
/// The cap is a guard against pathological inputs, not a typical-textbook
/// limit: large scanned/image-heavy textbook PDFs are common. Text extraction
/// itself is fast and memory-light, so 1 GiB leaves room for real textbooks.
const MAX_PDF_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_OCR_PAGES: usize = 300;
const MIN_EXTRACTED_TEXT_CHARS: usize = 50;
const OCR_INSTALL_GUIDE: &str = "Install Tesseract + poppler for OCR support.\n\
macOS: brew install tesseract tesseract-lang poppler\n\
Linux: sudo apt install tesseract-ocr tesseract-ocr-deu poppler-utils\n\
Windows: https://github.com/UB-Mannheim/tesseract/wiki (select German language data)";

/// Count only non-padding text. `pages.join("")` previously counted the
/// whitespace-only text layer of scanned PDFs, which sent them down the
/// digital-PDF path and skipped OCR entirely.
fn extracted_text_is_sufficient(pages: &[String]) -> bool {
    pages.iter().map(|page| page.trim().len()).sum::<usize>() >= MIN_EXTRACTED_TEXT_CHARS
}

pub fn extract_text_from_pdf(
    path: &Path,
    on_ocr_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<Vec<PageText>, String> {
    let filename = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    if let Ok(metadata) = std::fs::metadata(path) {
        if metadata.len() > MAX_PDF_BYTES {
            return Err(format!(
                "{filename}: PDF is too large ({} MB, limit {} MB).",
                metadata.len() / (1024 * 1024),
                MAX_PDF_BYTES / (1024 * 1024)
            ));
        }
    }

    // Strategy 1: pdf_oxide (handles digital PDFs, including multi-column
    // tables; pdf-extract silently lost right-hand table columns).
    let extracted_pages: Result<Vec<PageText>, String> = (|| {
        let doc = pdf_oxide::PdfDocument::open(path)
            .map_err(|e| format!("pdf_oxide open failed: {e}"))?;
        let page_count = doc
            .page_count()
            .map_err(|e| format!("pdf_oxide page count failed: {e}"))?;
        let mut extracted: Vec<PageText> = Vec::new();
        for index in 0..page_count {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            match doc.extract_text(index) {
                Ok(text) => {
                    let text = text.trim();
                    if !text.is_empty() {
                        extracted.push(PageText {
                            text: text.to_string(),
                            page_num: (index + 1) as u32,
                        });
                    }
                }
                Err(e) => {
                    eprintln!("[pdf] page {} extraction skipped: {e}", index + 1);
                }
            }
        }
        Ok(extracted)
    })();

    match extracted_pages {
        Ok(extracted) => {
            let page_texts: Vec<String> = extracted.iter().map(|page| page.text.clone()).collect();
            if extracted_text_is_sufficient(&page_texts) {
                if is_cancelled() {
                    return Err("cancelled".to_string());
                }
                if extracted.is_empty() {
                    return Err("PDF text extraction produced empty pages".to_string());
                }
                Ok(extracted)
            } else {
                // Very little real text → likely a scanned PDF. Try OCR, but
                // keep whatever digital text exists if OCR tools fail/unavailable.
                match ocr_fallback(path, on_ocr_page, is_cancelled) {
                    Ok(pages) if !pages.is_empty() => Ok(pages),
                    Ok(_) => {
                        if !extracted.is_empty() {
                            Ok(extracted)
                        } else {
                            Err(format!(
                                "{filename}: scanned PDF detected, but OCR produced no text. {OCR_INSTALL_GUIDE}"
                            ))
                        }
                    }
                    Err(e) if e == "cancelled" => Err(e),
                    Err(e) => {
                        if !extracted.is_empty() {
                            Ok(extracted)
                        } else {
                            Err(format!("{filename}: {e}"))
                        }
                    }
                }
            }
        }
        Err(e) if e == "cancelled" => Err(e),
        Err(e) => {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            // Digital extraction failed entirely. Try OCR fallback for scanned PDFs.
            match ocr_fallback(path, on_ocr_page, is_cancelled) {
                Ok(pages) if !pages.is_empty() => Ok(pages),
                Ok(_) => Err(format!(
                    "{filename}: PDF extraction failed: {e}.\n\
                     If this is a scanned PDF, OCR produced no text. {OCR_INSTALL_GUIDE}",
                )),
                Err(ocr_err) if ocr_err == "cancelled" => Err(ocr_err),
                Err(ocr_err) => Err(format!(
                    "{filename}: PDF text extraction error: {e}; OCR fallback error: {ocr_err}",
                )),
            }
        }
    }
}

const OCR_PAGE_BATCH: usize = 10;

/// OCR rendered PNGs in `batch_dir` with Tesseract, sorted by page number.
fn ocr_rendered_images(
    batch_dir: &Path,
    language: &str,
    first_page_hint: u32,
    total_pages: u32,
    on_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<Vec<PageText>, String> {
    let mut page_images: Vec<_> = std::fs::read_dir(batch_dir)
        .map_err(|e| format!("Failed to read temp dir: {e}"))?
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_type().map(|t| t.is_file()).unwrap_or(false)
                && e.path()
                    .extension()
                    .map(|ext| ext == "png")
                    .unwrap_or(false)
        })
        .collect();
    page_images.sort_by_key(|e| page_number_from_filename(&e.file_name()));
    if page_images.is_empty() {
        return Err("pdftoppm produced no page images".to_string());
    }

    let mut pages: Vec<PageText> = Vec::new();
    for (i, entry) in page_images.iter().enumerate() {
        if is_cancelled() {
            return Err("cancelled".to_string());
        }
        let img_path = entry.path();
        let parsed_page = page_number_from_filename(&entry.file_name());
        let page_num = if parsed_page > 0 {
            parsed_page
        } else {
            first_page_hint + i as u32
        };

        let ocr_output = crate::command_for("tesseract")
            .arg(&img_path)
            .arg("stdout")
            .arg("-l")
            .arg(language) // German first when available, English fallback
            .arg("--psm")
            .arg("6") // Assume uniform text block
            .output()
            .map_err(|e| format!("Tesseract failed on page {page_num}: {e}"))?;

        on_page(page_num, total_pages);
        if is_cancelled() {
            return Err("cancelled".to_string());
        }

        if !ocr_output.status.success() {
            let stderr = String::from_utf8_lossy(&ocr_output.stderr);
            // Non-fatal: skip this page
            eprintln!("Tesseract page {page_num} warning: {stderr}");
            continue;
        }

        let text = String::from_utf8_lossy(&ocr_output.stdout)
            .trim()
            .to_string();
        if !text.is_empty() {
            pages.push(PageText { text, page_num });
        }
    }
    Ok(pages)
}

/// Fallback OCR for scanned PDFs using system CLI tools.
///
/// Requires: `pdftoppm` (poppler) and `tesseract` to be installed.
/// Renders pages in small batches to PNG, OCRs them, and deletes each batch so
/// a long scanned PDF cannot fill the temp drive all at once.
fn ocr_fallback(
    path: &Path,
    on_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<Vec<PageText>, String> {
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    // Check if required tools are available
    if !command_exists("pdftoppm") || !command_exists("tesseract") {
        return Err(format!("OCR tools not found. {OCR_INSTALL_GUIDE}"));
    }

    // Pick a language pack that is actually installed. The old hardcoded
    // `-l deu+eng` made every page fail on the common English-only installs.
    let language = tesseract_language_arg();

    let mut known_pages: Option<usize> = None;
    if let Ok(info) = crate::command_for("pdfinfo").arg(path).output() {
        if info.status.success() {
            let info_text = String::from_utf8_lossy(&info.stdout);
            if let Some(pages) = parse_pdfinfo_pages(&info_text) {
                if pages > MAX_OCR_PAGES {
                    return Err(format!(
                        "Scanned PDF has more than {MAX_OCR_PAGES} pages; OCR is limited to {MAX_OCR_PAGES} pages per file."
                    ));
                }
                known_pages = Some(pages);
            }
        }
    }

    let tmp_dir = tempfile::tempdir().map_err(|e| format!("Failed to create temp dir: {e}"))?;
    let tmp_path = tmp_dir.path();

    if let Some(total) = known_pages {
        if total == 0 {
            return Err("PDF has no pages.".to_string());
        }
        let total_u32 = total as u32;
        let mut pages: Vec<PageText> = Vec::new();
        let mut start = 1usize;
        while start <= total {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            let end = (start + OCR_PAGE_BATCH - 1).min(total);
            let batch_dir = tmp_path.join(format!("batch-{start}"));
            std::fs::create_dir_all(&batch_dir)
                .map_err(|e| format!("Failed to create OCR batch dir: {e}"))?;
            let render_output = crate::command_for("pdftoppm")
                .arg("-png")
                .arg("-r")
                .arg("300")
                .arg("-f")
                .arg(start.to_string())
                .arg("-l")
                .arg(end.to_string())
                .arg(path)
                .arg(batch_dir.join("page"))
                .output()
                .map_err(|e| format!("Failed to run pdftoppm: {e}"))?;
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            if !render_output.status.success() {
                let stderr = String::from_utf8_lossy(&render_output.stderr);
                return Err(format!("pdftoppm failed: {stderr}"));
            }
            let batch_pages = ocr_rendered_images(
                &batch_dir,
                &language,
                start as u32,
                total_u32,
                on_page,
                is_cancelled,
            )?;
            pages.extend(batch_pages);
            let _ = std::fs::remove_dir_all(&batch_dir);
            start = end + 1;
        }
        return Ok(pages);
    }

    // Fallback when pdfinfo is unavailable: one capped render (legacy path).
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    let render_output = crate::command_for("pdftoppm")
        .arg("-png")
        .arg("-r")
        .arg("300") // 300 DPI for good OCR
        .arg("-l")
        .arg((MAX_OCR_PAGES + 1).to_string())
        .arg(path)
        .arg(tmp_path.join("page"))
        .output()
        .map_err(|e| format!("Failed to run pdftoppm: {e}"))?;
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    if !render_output.status.success() {
        let stderr = String::from_utf8_lossy(&render_output.stderr);
        return Err(format!("pdftoppm failed: {stderr}"));
    }
    let image_count = std::fs::read_dir(tmp_path)
        .map_err(|e| format!("Failed to read temp dir: {e}"))?
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_type().map(|t| t.is_file()).unwrap_or(false)
                && e.path()
                    .extension()
                    .map(|ext| ext == "png")
                    .unwrap_or(false)
        })
        .count();
    if image_count > MAX_OCR_PAGES {
        return Err(format!(
            "Scanned PDF has more than {MAX_OCR_PAGES} pages; OCR is limited to {MAX_OCR_PAGES} pages per file."
        ));
    }
    ocr_rendered_images(
        tmp_path,
        &language,
        1,
        image_count as u32,
        on_page,
        is_cancelled,
    )
}

/// Choose a Tesseract language argument from `--list-langs` output.
/// German + English is preferred; English is the safe fallback.
fn choose_tesseract_language(list_output: &str) -> Option<&'static str> {
    let mut has_deu = false;
    let mut has_eng = false;
    for line in list_output.lines() {
        let language = line.trim();
        if language.eq_ignore_ascii_case("deu") {
            has_deu = true;
        } else if language.eq_ignore_ascii_case("eng") {
            has_eng = true;
        }
    }

    match (has_deu, has_eng) {
        (true, true) => Some("deu+eng"),
        (true, false) => Some("deu"),
        (false, true) => Some("eng"),
        (false, false) => None,
    }
}

/// Query Tesseract once per OCR run. If the query fails (older build,
/// unusual output), keep the historical `deu+eng` default so behaviour does
/// not regress on installations where the list is unavailable.
fn tesseract_language_arg() -> String {
    let output = match crate::command_for("tesseract").arg("--list-langs").output() {
        Ok(output) if output.status.success() => output,
        _ => return "deu+eng".to_string(),
    };

    // Depending on the Tesseract build/version the list is printed to stdout
    // or stderr, so inspect both.
    let mut languages = String::from_utf8_lossy(&output.stdout).into_owned();
    languages.push('\n');
    languages.push_str(&String::from_utf8_lossy(&output.stderr));

    choose_tesseract_language(&languages)
        .unwrap_or("eng")
        .to_string()
}

fn parse_pdfinfo_pages(output: &str) -> Option<usize> {
    output.lines().find_map(|line| {
        line.strip_prefix("Pages:")
            .and_then(|rest| rest.trim().parse::<usize>().ok())
    })
}

/// Extract the numeric page suffix from `page-12.png` / `page-12`.
fn page_number_from_filename(name: &std::ffi::OsStr) -> u32 {
    name.to_string_lossy()
        .rsplit('-')
        .next()
        .and_then(|s| s.split('.').next())
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(0)
}

fn command_exists(cmd: &str) -> bool {
    crate::command_for(if cfg!(windows) { "where" } else { "which" })
        .arg(cmd)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::{
        choose_tesseract_language, extracted_text_is_sufficient, page_number_from_filename,
        parse_pdfinfo_pages,
    };
    use std::ffi::OsStr;

    #[test]
    fn parses_page_count_from_pdfinfo_output() {
        let sample = "Title: Example\nPages:          301\nEncrypted:      no\n";
        assert_eq!(parse_pdfinfo_pages(sample), Some(301));
        assert_eq!(parse_pdfinfo_pages("Title: x\n"), None);
    }

    #[test]
    fn parses_page_numbers_from_pdftoppm_names() {
        assert_eq!(page_number_from_filename(OsStr::new("page-1.png")), 1);
        assert_eq!(page_number_from_filename(OsStr::new("page-9.png")), 9);
        assert_eq!(page_number_from_filename(OsStr::new("page-10.png")), 10);
        assert_eq!(page_number_from_filename(OsStr::new("page-01.png")), 1);
        assert_eq!(page_number_from_filename(OsStr::new("page.png")), 0);
    }

    #[test]
    fn whitespace_only_text_layers_do_not_count_as_extracted_text() {
        assert!(!extracted_text_is_sufficient(&[
            "   \n".to_string(),
            "\n\t \n".to_string(),
        ]));
        assert!(extracted_text_is_sufficient(&[
            "Digital text that is clearly long enough for the threshold.".to_string(),
        ]));
    }

    #[test]
    fn chooses_an_installed_tesseract_language() {
        assert_eq!(
            choose_tesseract_language("List of available languages (3):\ndeu\neng\nosd\n"),
            Some("deu+eng")
        );
        assert_eq!(
            choose_tesseract_language("List of available languages (2):\neng\nosd\n"),
            Some("eng")
        );
        assert_eq!(
            choose_tesseract_language("List of available languages (2):\ndeu\nosd\n"),
            Some("deu")
        );
        assert_eq!(
            choose_tesseract_language("List of available languages (1):\nosd\n"),
            None
        );
    }
}
