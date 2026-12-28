use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

#[path = "pdf_layout.rs"]
mod layout;
#[path = "glare.rs"]
mod glare;
#[path = "rapid.rs"]
mod rapid;
#[path = "render.rs"]
mod render;

static TESSDATA: OnceLock<PathBuf> = OnceLock::new();

pub fn set_tessdata_dir(path: PathBuf) {
    let _ = TESSDATA.set(path);
}

fn bundled_data() -> Option<PathBuf> {
    let valid = |path: &PathBuf| path.join("deu.traineddata").is_file() && path.join("eng.traineddata").is_file();
    if let Some(dir) = TESSDATA.get().filter(|dir| valid(dir)) {
        return Some(dir.clone());
    }
    #[cfg(any(debug_assertions, test))]
    if let Some(dir) = option_env!("CARGO_MANIFEST_DIR") {
        return Some(Path::new(dir).join("resources/tessdata")).filter(valid);
    }
    None
}

fn tool(name: &str) -> Command {
    // Desktop launchers often omit the Homebrew prefix from PATH.
    #[cfg(target_os = "macos")]
    if !std::env::var_os("PATH").is_some_and(|paths| std::env::split_paths(&paths).any(|p| p.join(name).is_file())) {
        for root in ["/opt/homebrew/bin", "/usr/local/bin"] {
            let candidate = Path::new(root).join(name);
            if candidate.is_file() { return crate::command_for(candidate); }
        }
    }
    #[cfg(windows)]
    if name == "tesseract" {
        if let Some(dir) = std::env::var_os("ProgramFiles") {
            let candidate = Path::new(&dir).join("Tesseract-OCR/tesseract.exe");
            if candidate.is_file() { return crate::command_for(candidate); }
        }
    }
    crate::command_for(name)
}

#[derive(Clone, Copy, PartialEq, serde::Serialize)]
enum Renderer {
    Poppler,
    #[cfg(target_os = "macos")]
    PDFKit,
    Bundled,
    Embedded,
}

fn system_renderer() -> Renderer {
    if tool("pdftoppm").arg("-v").output().is_ok_and(|out| out.status.success()) {
        return Renderer::Poppler;
    }
    #[cfg(target_os = "macos")]
    if Path::new("/usr/bin/osascript").is_file() { return Renderer::PDFKit; }
    Renderer::Embedded
}

#[derive(serde::Serialize)]
pub struct OcrStatus {
    pub rapid: bool,
    renderer: Renderer,
    pub tesseract: bool,
    pub vision: bool,
    pub languages: Option<&'static str>,
    #[serde(skip)]
    data: Option<PathBuf>,
}

pub fn ocr_status() -> OcrStatus {
    let native = cfg!(target_os = "macos") && Path::new("/usr/bin/osascript").is_file();
    let installed = tool("tesseract").arg("--list-langs").output();
    let tesseract = installed.is_ok();
    let mut languages = installed.ok().filter(|out| out.status.success()).and_then(|out| {
        choose_tesseract_language(&format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
    });
    // Preserve an existing bilingual installation (including custom models).
    let data = if tesseract && languages != Some("deu+eng") { bundled_data() } else { None };
    if data.is_some() { languages = Some("deu+eng"); }
    let vision = native && languages.is_none();
    if vision { languages = Some("de-DE + en-US"); }
    let renderer = if render::available() { Renderer::Bundled } else { system_renderer() };
    OcrStatus { rapid: rapid::available(), renderer, tesseract, vision, languages, data }
}

#[derive(Clone, Copy, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OcrMode {
    Auto,
    #[default]
    Rapid,
    System,
}

// Scope expensive sessions to one import or review, including all batches
// and documents. Digital-only imports never probe tools or load weights.
#[derive(Default)]
pub struct OcrRun {
    mode: OcrMode,
    status: OnceLock<OcrStatus>,
    engine: OnceLock<Result<std::sync::Mutex<rapid::Engine>, String>>,
}

impl OcrRun {
    pub fn new(mode: Option<OcrMode>) -> Self {
        let mode = mode.unwrap_or_else(|| if rapid::available() { OcrMode::Rapid } else { OcrMode::Auto });
        Self { mode, ..Default::default() }
    }

    fn require(&self) -> Result<&OcrStatus, String> {
        let status = self.status.get_or_init(ocr_status);
        if self.mode == OcrMode::Rapid && !status.rapid { return Err("PP-OCRv6 models unavailable".into()); }
        if status.languages.is_none() && (!status.rapid || self.mode == OcrMode::System) {
            return Err(format!("OCR tools or languages unavailable. {OCR_INSTALL_GUIDE}"));
        }
        Ok(status)
    }

    fn rapid(&self, path: &Path, cancelled: &dyn Fn() -> bool) -> Result<layout::Reading, String> {
        if cancelled() { return Err("cancelled".into()); }
        let image = image::open(path).map_err(|e| e.to_string())?.into_rgb8();
        self.rapid_image(&image, cancelled)
    }

    fn rapid_image(&self, image: &image::RgbImage, cancelled: &dyn Fn() -> bool) -> Result<layout::Reading, String> {
        if cancelled() { return Err("cancelled".into()); }
        let engine = self.engine.get_or_init(|| rapid::Engine::open().map(std::sync::Mutex::new))
            .as_ref().map_err(Clone::clone)?;
        engine.lock().map_err(|_| "OCR session unavailable")?.read(image, cancelled)
    }

    // Respect the displayed orientation first. Some scans carry an erroneous
    // /Rotate entry; retry just that rotation if the first reading is weak.
    fn rapid_page(&self, page: render::Raster, cancelled: &dyn Fn() -> bool) -> Result<layout::Reading, String> {
        let first = self.rapid_image(&page.image, cancelled)?;
        let letters = |text: &str| text.chars().filter(|c| c.is_alphanumeric()).count();
        if page.rotation == 0 || (first.confidence >= 85. && letters(&first.text) >= 10) {
            return Ok(first);
        }
        if cancelled() { return Err("cancelled".into()); }
        let upright = match page.rotation {
            90 => image::imageops::rotate270(&page.image),
            180 => image::imageops::rotate180(&page.image),
            270 => image::imageops::rotate90(&page.image),
            _ => return Ok(first),
        };
        drop(page);
        match self.rapid_image(&upright, cancelled) {
            Ok(other) if other.confidence >= 75. && letters(&other.text) >= 10
                && letters(&other.text) >= letters(&first.text)
                && (first.text.is_empty() || other.confidence >= first.confidence + 8.) => Ok(other),
            Err(e) if e == "cancelled" => Err(e),
            _ => Ok(first),
        }
    }

    fn read(&self, path: &Path, cancelled: &dyn Fn() -> bool) -> Result<layout::Reading, String> {
        let tools = self.require()?;
        if self.mode == OcrMode::Rapid { return self.rapid(path, cancelled); }
        let system = || {
            let result = tools.recognize(path).map_err(|e| e.to_string())?;
            if !result.status.success() { return Err(String::from_utf8_lossy(&result.stderr).into_owned()); }
            layout::read_tsv(&String::from_utf8_lossy(&result.stdout)).ok_or_else(|| "Invalid OCR output".to_string())
        };
        if self.mode == OcrMode::System || !tools.rapid { return system(); }
        match self.rapid(path, cancelled) {
            Ok(reading) if !reading.text.is_empty() || cancelled() => Ok(reading),
            Err(e) if e == "cancelled" || cancelled() => Err("cancelled".into()),
            Err(e) if tools.languages.is_none() => Err(e),
            _ if tools.languages.is_some() => system(),
            result => result,
        }
    }
}

impl OcrStatus {
    fn recognize(&self, path: &Path) -> std::io::Result<std::process::Output> {
        #[cfg(target_os = "macos")]
        if self.vision {
            return apple_script(include_str!("../../scripts/vision-ocr.js")).arg(path).output();
        }
        let mut command = tool("tesseract");
        if let Some(data) = &self.data { command.env("TESSDATA_PREFIX", data); }
        // Set the runtime variable directly: no system tessdata/configs/tsv needed.
        command.arg(path).args(["stdout", "-l", self.languages.unwrap_or("deu+eng"),
            "--psm", "6", "-c", "tessedit_create_tsv=1"]).output()
    }
}

#[cfg(target_os = "macos")]
fn apple_script(script: &str) -> Command {
    let mut command = crate::command_for("/usr/bin/osascript");
    command.args(["-l", "JavaScript", "-e", script]);
    command
}

/// Text content of a single page.
#[derive(Debug, Clone)]
pub struct PageText {
    pub text: String,
    pub page_num: u32,
}

/// Per-file extraction diagnostics. Failure buckets describe pages where an
/// extraction step errored; `no_text_pages` counts successful-but-empty pages
/// (covers, illustrations, intentionally blank pages).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct ExtractionCoverage {
    pub physical_pages: usize,
    pub digital_text_pages: usize,
    pub extraction_failed_pages: usize,
    pub ocr_text_pages: usize,
    pub ocr_failed_pages: usize,
    pub no_text_pages: usize,
    pub review_pages: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct PdfExtractionResult {
    pub pages: Vec<PageText>,
    pub coverage: ExtractionCoverage,
}

/// Extract text from a PDF file.
///
/// Strategy:
/// 1. Try `pdf_oxide` for digital PDFs (pure Rust, works everywhere).
/// 2. Recover missing and image-backed sparse pages locally with OCR.
/// 3. Flag suspicious existing layers for explicit review.
///
/// The cap is a guard against pathological inputs, not a typical-textbook
/// limit: large scanned/image-heavy textbook PDFs are common. Text extraction
/// itself is fast and memory-light, so 1 GiB leaves room for real textbooks.
const MAX_PDF_BYTES: u64 = 1024 * 1024 * 1024;
pub(super) const MAX_OCR_PAGES: usize = 300;
const MIN_EXTRACTED_TEXT_CHARS: usize = 50;
const OCR_INSTALL_GUIDE: &str = "Check the page and selected OCR engine. TeacherPro includes a PDF renderer and PP-OCRv6. Tesseract and Poppler are optional.";

fn extracted_text_is_sufficient<'a>(pages: impl IntoIterator<Item = &'a str>) -> bool {
    pages.into_iter().flat_map(|page| page.trim().chars())
        .take(MIN_EXTRACTED_TEXT_CHARS).count() == MIN_EXTRACTED_TEXT_CHARS
}

// A digital footer is often the only text above a scanned worksheet. Keep it
// verbatim unless already present in the OCR, and avoid duplicating short text.
fn supplement_text(digital: &mut Option<String>, ocr: String) -> bool {
    if let Some(original) = digital {
        if original.contains(&ocr) || ocr.chars().count() <= original.chars().count() {
            return false;
        }
        if !ocr.contains(original.as_str()) {
            let footer = original.strip_prefix("Page ").or_else(|| original.strip_prefix("Seite ")).unwrap_or(original);
            if footer.parse::<u32>().is_ok() {
                *original = format!("{ocr}\n{original}");
                return true;
            }
            original.push('\n');
            original.push_str(&ocr);
            return true;
        }
    }
    *digital = Some(ocr);
    true
}

/// Extract all pages plus diagnostics about digital extraction, OCR coverage
/// and failures. Digital text is always retained over OCR output.
pub fn extract_text_with_coverage(
    path: &Path,
    run: &OcrRun,
    on_ocr_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<PdfExtractionResult, String> {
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
    let extracted_pages = extract_digital_pages(path, is_cancelled);

    match extracted_pages {
        Ok(digital) => {
            let physical_pages = digital.texts.len();
            let fully_scanned = !extracted_text_is_sufficient(digital.texts.iter().filter_map(Option::as_deref));
            let mut targets = digital.ocr_targets(fully_scanned);
            let mut page_texts: Vec<Option<String>> = digital.texts;
            let mut review_pages: Vec<u32> = page_texts.iter().enumerate().filter_map(|(index, text)| {
                text.as_deref().filter(|s| layout::suspicious(s)).map(|_| index as u32 + 1)
            }).collect();
            let extraction_failed = digital.failed;
            let mut ocr_ok = vec![false; physical_pages];
            let mut ocr_failed = vec![false; physical_pages];
            let digital_text_pages = page_texts.iter().filter(|text| text.is_some()).count();
            if fully_scanned && physical_pages > MAX_OCR_PAGES {
                return Err(format!(
                    "Scanned PDF has more than {MAX_OCR_PAGES} pages; OCR is limited to {MAX_OCR_PAGES} pages per file. For large scanned textbooks over {MAX_OCR_PAGES} pages, extract in Lore and use Import Lore book."
                ));
            }
            if targets.len() > MAX_OCR_PAGES {
                for page in targets.drain(MAX_OCR_PAGES..) {
                    ocr_failed[page as usize - 1] = true;
                }
            }

            if !targets.is_empty() {
                match ocr_specific_pages(
                    path,
                    run,
                    &targets,
                    physical_pages as u32,
                    on_ocr_page,
                    is_cancelled,
                ) {
                    Ok(ocr) => {
                        review_pages.extend(ocr.review_pages.iter().copied());
                        for page in ocr.pages {
                            let index = page.page_num.saturating_sub(1) as usize;
                            if index < physical_pages {
                                if page_texts[index].is_some() && ocr.review_pages.contains(&page.page_num) {
                                    continue;
                                }
                                ocr_ok[index] = supplement_text(&mut page_texts[index], page.text);
                            }
                        }
                        for page in ocr.failed_pages {
                            let index = page.saturating_sub(1) as usize;
                            if index < physical_pages {
                                ocr_failed[index] = true;
                            }
                        }
                    }
                    Err(error) if error == "cancelled" => return Err(error),
                    Err(error) => {
                        if digital_text_pages == 0 {
                            return Err(format!("{filename}: {error}"));
                        }
                        // Keep all successful digital pages even when OCR
                        // tools are unavailable or a batch could not render.
                        eprintln!("[pdf] targeted OCR for {filename} failed: {error}");
                        for page in targets {
                            ocr_failed[page as usize - 1] = true;
                        }
                    }
                }
            }

            let ocr_text_pages = ocr_ok.iter().filter(|&&ok| ok).count();
            let ocr_failed_pages = (0..physical_pages)
                .filter(|&i| ocr_failed[i] || (extraction_failed[i] && !ocr_ok[i]))
                .count();
            let no_text_pages = (0..physical_pages)
                .filter(|&index| {
                    page_texts[index].is_none()
                        && !ocr_ok[index]
                        && !extraction_failed[index]
                        && !ocr_failed[index]
                })
                .count();
            review_pages.extend((0..physical_pages).filter(|&i| ocr_failed[i] || (extraction_failed[i] && !ocr_ok[i])).map(|i| i as u32 + 1));
            review_pages.sort_unstable();
            review_pages.dedup();
            let coverage = ExtractionCoverage {
                review_pages,
                physical_pages,
                digital_text_pages,
                extraction_failed_pages: extraction_failed.iter().filter(|&&f| f).count(),
                ocr_text_pages,
                ocr_failed_pages,
                no_text_pages,
            };

            let pages: Vec<PageText> = page_texts.into_iter().enumerate()
                .filter_map(|(index, text)| text.map(|text| PageText {
                    text,
                    page_num: (index + 1) as u32,
                }))
                .collect();
            if pages.is_empty() {
                if fully_scanned {
                    return Err(format!(
                        "{filename}: scanned PDF detected, but OCR produced no text. {OCR_INSTALL_GUIDE}"
                    ));
                }
                return Err("PDF text extraction produced empty pages".to_string());
            }
            Ok(PdfExtractionResult { pages, coverage })
        }
        Err(e) if e == "cancelled" => Err(e),
        Err(e) => {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            // Digital extraction failed entirely. Try OCR fallback for scanned PDFs.
            match ocr_fallback(path, run, on_ocr_page, is_cancelled) {
                Ok((physical_pages, images)) if !images.pages.is_empty() => {
                    let pages = images.pages;
                    let ocr_text_pages = pages.len();
                    let mut review_pages: Vec<u32> = images
                        .review_pages
                        .into_iter()
                        .chain(images.failed_pages.iter().copied())
                        .collect();
                    review_pages.sort_unstable();
                    review_pages.dedup();
                    let coverage = ExtractionCoverage {
                        review_pages,
                        physical_pages,
                        digital_text_pages: 0,
                        extraction_failed_pages: physical_pages,
                        ocr_text_pages,
                        ocr_failed_pages: images.failed_pages.len(),
                        no_text_pages: physical_pages.saturating_sub(ocr_text_pages + images.failed_pages.len()),
                    };
                    Ok(PdfExtractionResult { pages, coverage })
                }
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

struct DigitalExtraction {
    texts: Vec<Option<String>>,
    failed: Vec<bool>,
    scanned: Vec<bool>,
}

impl DigitalExtraction {
    fn ocr_targets(&self, fully_scanned: bool) -> Vec<u32> {
        let mut targets = Vec::new();
        let mut missing = Vec::new();
        for (index, text) in self.texts.iter().enumerate() {
            let page = index as u32 + 1;
            if fully_scanned || self.failed[index] || self.scanned[index] {
                targets.push(page);
            }
            if text.is_none() { missing.push(page); }
        }
        targets.extend(suitable_missing_pages(&missing));
        targets.sort_unstable();
        targets.dedup();
        targets
    }
}

fn extract_digital_pages(
    path: &Path,
    is_cancelled: &dyn Fn() -> bool,
) -> Result<DigitalExtraction, String> {
    let doc =
        pdf_oxide::PdfDocument::open(path).map_err(|e| format!("pdf_oxide open failed: {e}"))?;
    let page_count = doc
        .page_count()
        .map_err(|e| format!("pdf_oxide page count failed: {e}"))?;
    let mut texts: Vec<Option<String>> = vec![None; page_count];
    let mut failed = vec![false; page_count];
    let mut scanned = vec![false; page_count];
    for index in 0..page_count {
        if is_cancelled() {
            return Err("cancelled".to_string());
        }
        match doc.extract_text(index) {
            Ok(text) => {
                let text = text.trim();
                if !text.is_empty() {
                    texts[index] = Some(text.to_string());
                }
                // Inspect image metadata only on sparse pages. Avoid decoding
                // images or running OCR for ordinary digital pages and logos.
                if !extracted_text_is_sufficient([text]) {
                    scanned[index] = doc.page_image_handles(index).is_ok_and(|images| {
                        images.iter().any(|image| image.width >= 400 && image.height >= 400)
                    });
                }
            }
            Err(e) => {
                failed[index] = true;
                eprintln!("[pdf] page {} extraction skipped: {e}", index + 1);
            }
        }
    }
    Ok(DigitalExtraction {
        scanned,
        texts,
        failed,
    })
}

/// Fallback for scanned spreads without recognizable image metadata.
fn suitable_missing_pages(missing_pages: &[u32]) -> Vec<u32> {
    let mut targets = Vec::new();
    let mut index = 0;
    while index < missing_pages.len() {
        let start = index;
        while index + 1 < missing_pages.len()
            && missing_pages[index + 1] == missing_pages[index] + 1
        {
            index += 1;
        }
        let run = &missing_pages[start..=index];
        if run.len() >= 2 {
            targets.extend_from_slice(run);
        }
        index += 1;
    }
    targets
}

const OCR_PAGE_BATCH: usize = 10;

#[derive(Default)]
struct OcrImagesResult {
    pages: Vec<PageText>,
    failed_pages: Vec<u32>,
    review_pages: Vec<u32>,
}

impl OcrImagesResult {
    fn record(&mut self, page_num: u32, reading: layout::Reading) {
        let layout::Reading { text, confidence } = reading;
        if !text.is_empty() {
            if confidence < 75.0 || layout::suspicious(&text) { self.review_pages.push(page_num); }
            self.pages.push(PageText { text, page_num });
        }
    }
}

// A file recovered by PDFium may not open with the digital text extractor.
// Review and apply must agree on the physical page count in that case.
pub(super) fn review_document(path: &Path) -> Result<(Option<pdf_oxide::PdfDocument>, usize), String> {
    match pdf_oxide::PdfDocument::open(path).and_then(|doc| doc.page_count().map(|count| (doc, count))) {
        Ok((doc, count)) => Ok((Some(doc), count)),
        Err(_) => Ok((None, render::Document::open(path)?.page_count()?)),
    }
}

/// Explicit review also processes pages whose existing text layer looks valid.
/// Return a proposal only; the caller decides which physical pages to apply.
pub(super) fn review_pages(
    path: &Path,
    run: &OcrRun,
    first: u32,
    last: Option<u32>,
    on_page: &mut dyn FnMut(u32, u32),
    cancelled: &dyn Fn() -> bool,
) -> Result<Vec<ReviewPage>, String> {
    if path.metadata().map_err(|e| e.to_string())?.len() > MAX_PDF_BYTES {
        return Err("PDF exceeds the 1 GiB import limit.".into());
    }
    let (doc, count) = review_document(path)?;
    let count = count as u32;
    let last = last.unwrap_or(count);
    if first == 0 || first > last || last > count || last - first >= MAX_OCR_PAGES as u32 {
        return Err(format!("Select 1–{MAX_OCR_PAGES} pages within PDF pages 1–{count}."));
    }
    let targets: Vec<_> = (first..=last).collect();
    let ocr = ocr_specific_pages(path, run, &targets, count, on_page, cancelled)?;
    let mut recognized: std::collections::HashMap<_, _> = ocr.pages.into_iter()
        .map(|page| (page.page_num, page.text)).collect();
    let mut pages = Vec::new();
    for page in targets {
        if cancelled() { return Err("cancelled".into()); }
        let original = doc.as_ref().and_then(|d| d.extract_text((page - 1) as usize).ok()).unwrap_or_default();
        let text = recognized.remove(&page).unwrap_or_default();
        // High word confidence alone does not rule out an entire missing column.
        let shortfall = text.split_whitespace().count() * 4 < original.split_whitespace().count() * 3;
        pages.push(ReviewPage {
            page, uncertain: ocr.review_pages.contains(&page) || text.is_empty() || shortfall,
            original, text,
        });
    }
    Ok(pages)
}

#[derive(serde::Serialize)]
pub(super) struct ReviewPage {
    pub page: u32,
    pub original: String,
    pub text: String,
    pub uncertain: bool,
}

/// Recognize the rendered PNGs in `batch_dir`, sorted by page number.
fn ocr_rendered_images(
    batch_dir: &Path,
    run: &OcrRun,
    first_page_hint: u32,
    last_page: u32,
    total_pages: u32,
    on_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<OcrImagesResult, String> {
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

    let mut result = OcrImagesResult::default();
    let mut missing: std::collections::BTreeSet<_> = (first_page_hint..=last_page).collect();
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
        if !missing.remove(&page_num) { continue; }

        let reading = match run.read(&img_path, is_cancelled) {
            Ok(output) => output,
            Err(error) if error == "cancelled" => return Err(error),
            Err(error) => {
                eprintln!("OCR page {page_num} failed: {error}");
                result.failed_pages.push(page_num);
                on_page(page_num, total_pages);
                continue;
            }
        };

        on_page(page_num, total_pages);
        if is_cancelled() {
            return Err("cancelled".to_string());
        }

        result.record(page_num, reading);
    }
    result.failed_pages.extend(missing);
    Ok(result)
}

// Without a page renderer, only use a single upright scan covering almost
// the entire page. Never substitute a logo, diagram, or one tile of a spread.
fn embedded_scan(doc: &pdf_oxide::PdfDocument, index: usize, destination: &Path) -> Result<(), String> {
    use pdf_oxide::content::{parse_content_stream, Operator};
    let page = doc.get_page(index).map_err(|e| e.to_string())?;
    let content = doc.get_page_content_data(index).map_err(|e| e.to_string())?;
    let operators = parse_content_stream(&content).map_err(|e| e.to_string())?;
    // Image extraction does not composite annotations, clipping, masks or
    // drawing operations. Defer such pages to an actual renderer.
    if page.as_dict().is_some_and(|d| d.contains_key("Annots")) || operators.iter().any(|op| matches!(op,
        Operator::Rectangle { .. } | Operator::MoveTo { .. } | Operator::ClipNonZero |
        Operator::ClipEvenOdd | Operator::SetExtGState { .. } | Operator::PaintShading { .. })) {
        return Err("Composite page requires a full PDF renderer".into());
    }
    let images = doc.page_image_handles(index).map_err(|e| e.to_string())?;
    let [scan] = images.as_slice() else { return Err("Page requires a full PDF renderer".into()); };
    let (x0, y0, x1, y1) = doc.get_page_visible_box(index).map_err(|e| e.to_string())?;
    let (w, h) = (x1 - x0, y1 - y0);
    let rect = scan.bbox;
    if doc.get_page_rotation(index).map_err(|e| e.to_string())? != 0 || scan.rotation_degrees != 0.0
        || w <= 0.0 || h <= 0.0 || (rect.x - x0).abs() > 0.03 * w || (rect.y - y0).abs() > 0.03 * h
        || (rect.width - w).abs() > 0.03 * w || (rect.height - h).abs() > 0.03 * h
        || u64::from(scan.width) * u64::from(scan.height) > 64_000_000 {
        return Err("Page requires a full PDF renderer".into());
    }
    scan.decode().and_then(|img| img.save_as_png(destination)).map_err(|e| e.to_string())
}

/// Render and OCR only the requested pages, batching contiguous runs so
/// pdftoppm never renders unrelated pages between sparse targets.
fn ocr_specific_pages(
    path: &Path,
    run: &OcrRun,
    page_numbers: &[u32],
    total_pages: u32,
    on_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<OcrImagesResult, String> {
    if page_numbers.is_empty() {
        return Ok(OcrImagesResult::default());
    }
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    let tools = run.require()?;
    let mut sorted = page_numbers.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let tmp_dir = tempfile::tempdir().map_err(|e| format!("Failed to create temp dir: {e}"))?;
    let tmp_path = tmp_dir.path();
    let mut output = OcrImagesResult::default();
    let mut renderer = tools.renderer;
    let doc = if renderer == Renderer::Bundled {
        match render::Document::open(path) {
            Ok(doc) => Some(doc),
            Err(error) => {
                eprintln!("PDFium could not open PDF: {error}");
                renderer = system_renderer();
                None
            }
        }
    } else { None };
    if matches!(renderer, Renderer::Bundled | Renderer::Embedded) {
        let mut fallback = None;
        for page in sorted {
            if is_cancelled() { return Err("cancelled".into()); }
            let image = tmp_path.join(format!("page-{page}.png"));
            let index = (page - 1) as usize;
            let reading = (|| {
                if let Some(doc) = &doc {
                    match doc.render(index) {
                        Ok(bitmap) => {
                            if is_cancelled() { return Err("cancelled".into()); }
                            if run.mode == OcrMode::Rapid { return run.rapid_page(bitmap, is_cancelled); }
                            bitmap.image.save(&image).map_err(|e| e.to_string())?;
                            return run.read(&image, is_cancelled);
                        }
                        Err(error) => eprintln!("Bundled PDF renderer, page {page}: {error}"),
                    }
                }
                let source = fallback.get_or_insert_with(|| pdf_oxide::PdfDocument::open(path).map_err(|e| e.to_string()));
                embedded_scan(source.as_ref().map_err(Clone::clone)?, index, &image)?;
                run.read(&image, is_cancelled)
            })();
            let _ = std::fs::remove_file(&image);
            on_page(page, total_pages);
            if is_cancelled() { return Err("cancelled".into()); }
            match reading {
                Ok(reading) => output.record(page, reading),
                Err(e) if e == "cancelled" => return Err(e),
                Err(e) => {
                    eprintln!("Local OCR page {page}: {e}");
                    output.failed_pages.push(page);
                }
            }
        }
        return Ok(output);
    }

    let mut index = 0;
    while index < sorted.len() {
        let run_start = sorted[index];
        while index + 1 < sorted.len() && sorted[index + 1] == sorted[index] + 1 {
            index += 1;
        }
        let run_end = sorted[index];
        index += 1;

        let mut start = run_start;
        while start <= run_end {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            // One PDFKit page per process bounds the lifetime of native bitmaps.
            let end = if renderer == Renderer::Poppler { (start + OCR_PAGE_BATCH as u32 - 1).min(run_end) } else { start };
            let batch_dir = tmp_path.join(format!("batch-{start}"));
            std::fs::create_dir_all(&batch_dir)
                .map_err(|e| format!("Failed to create OCR batch dir: {e}"))?;
            let mut render = tool("pdftoppm");
            render
                .arg("-png")
                .arg("-r")
                .arg("300")
                .arg("-f")
                .arg(start.to_string())
                .arg("-l")
                .arg(end.to_string())
                .arg(path)
                .arg(batch_dir.join("page"));
            #[cfg(target_os = "macos")]
            if renderer == Renderer::PDFKit {
                render = apple_script(include_str!("../../scripts/pdf-page.js"));
                render.arg(path).arg(start.to_string()).arg(batch_dir.join(format!("page-{start}.png")));
            }
            let render_output = render.output().map_err(|e| format!("Failed to render PDF: {e}"))?;
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            if !render_output.status.success() {
                let stderr = String::from_utf8_lossy(&render_output.stderr);
                eprintln!("PDF rendering failed for pages {start}-{end}: {stderr}");
                for page in start..=end {
                    output.failed_pages.push(page);
                    on_page(page, total_pages);
                }
                let _ = std::fs::remove_dir_all(&batch_dir);
                start = end + 1;
                continue;
            }
            let batch = ocr_rendered_images(
                &batch_dir,
                run,
                start,
                end,
                total_pages,
                on_page,
                is_cancelled,
            );
            let batch = match batch {
                Ok(batch) => batch,
                Err(error) if error == "cancelled" => return Err(error),
                Err(error) => {
                    eprintln!("OCR failed for pages {start}-{end}: {error}");
                    output.failed_pages.extend(start..=end);
                    let _ = std::fs::remove_dir_all(&batch_dir);
                    start = end + 1;
                    continue;
                }
            };
            output.pages.extend(batch.pages);
            output.review_pages.extend(batch.review_pages);
            output.failed_pages.extend(batch.failed_pages);
            let _ = std::fs::remove_dir_all(&batch_dir);
            start = end + 1;
        }
    }
    Ok(output)
}

/// The text extractor could not open the PDF. Use an independent parser to
/// count pages before rendering, keeping the same OCR limit on every platform.
fn ocr_fallback(
    path: &Path,
    run: &OcrRun,
    on_page: &mut dyn FnMut(u32, u32),
    is_cancelled: &dyn Fn() -> bool,
) -> Result<(usize, OcrImagesResult), String> {
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    let mut renderer = run.require()?.renderer;
    if renderer == Renderer::Bundled {
        match render::Document::open(path).and_then(|doc| doc.page_count()) {
            Ok(total) => {
                if !(1..=MAX_OCR_PAGES).contains(&total) {
                    return Err(format!("OCR requires 1–{MAX_OCR_PAGES} pages."));
                }
                let targets: Vec<_> = (1..=total as u32).collect();
                let images = ocr_specific_pages(path, run, &targets, total as u32, on_page, is_cancelled)?;
                return Ok((total, images));
            }
            Err(error) => {
                renderer = system_renderer();
                if renderer == Renderer::Embedded { return Err(error); }
            }
        }
    }
    if renderer == Renderer::Embedded { return Err("Cannot open PDF for rendering.".into()); }

    #[cfg(target_os = "macos")]
    if renderer == Renderer::PDFKit {
        let result = apple_script(include_str!("../../scripts/pdf-page.js"))
            .arg(path).output().map_err(|e| e.to_string())?;
        let total = String::from_utf8_lossy(&result.stdout).trim().parse::<usize>()
            .map_err(|_| "PDFKit could not read the page count.".to_string())?;
        if !(1..=MAX_OCR_PAGES).contains(&total) {
            return Err(format!("OCR requires 1–{MAX_OCR_PAGES} pages."));
        }
        let targets: Vec<_> = (1..=total as u32).collect();
        let images = ocr_specific_pages(path, run, &targets, total as u32, on_page, is_cancelled)?;
        return Ok((total, images));
    }

    let mut known_pages: Option<usize> = None;
    if let Ok(info) = tool("pdfinfo").arg(path).output() {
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
        let mut images = OcrImagesResult::default();
        let mut start = 1usize;
        while start <= total {
            if is_cancelled() {
                return Err("cancelled".to_string());
            }
            let end = (start + OCR_PAGE_BATCH - 1).min(total);
            let batch_dir = tmp_path.join(format!("batch-{start}"));
            std::fs::create_dir_all(&batch_dir)
                .map_err(|e| format!("Failed to create OCR batch dir: {e}"))?;
            let render_output = tool("pdftoppm")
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
            let batch = ocr_rendered_images(
                &batch_dir,
                run,
                start as u32,
                end as u32,
                total_u32,
                on_page,
                is_cancelled,
            )?;
            images.pages.extend(batch.pages);
            images.review_pages.extend(batch.review_pages);
            images.failed_pages.extend(batch.failed_pages);
            let _ = std::fs::remove_dir_all(&batch_dir);
            start = end + 1;
        }
        return Ok((total, images));
    }

    // Fallback when pdfinfo is unavailable: one capped render (legacy path).
    if is_cancelled() {
        return Err("cancelled".to_string());
    }
    let render_output = tool("pdftoppm")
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
    let images = ocr_rendered_images(
        tmp_path,
        run,
        1,
        image_count as u32,
        image_count as u32,
        on_page,
        is_cancelled,
    )?;
    Ok((image_count, images))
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

#[cfg(test)]
mod tests {
    use super::{
        choose_tesseract_language, page_number_from_filename, parse_pdfinfo_pages,
        suitable_missing_pages,
    };
    use std::ffi::OsStr;

    #[test]
    fn missing_rapid_models_do_not_silently_switch_engines() {
        for languages in [None, Some("deu+eng")] {
            let run = super::OcrRun::new(Some(super::OcrMode::Rapid));
            assert!(run.status.set(super::OcrStatus {
                rapid: false, renderer: super::Renderer::Bundled, tesseract: languages.is_some(),
                vision: false, languages, data: None,
            }).is_ok());
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ocr-bilingual.pdf");
            let result = super::extract_text_with_coverage(&path, &run, &mut |_, _| unreachable!(), &|| false);
            assert!(result.err().unwrap().contains("PP-OCRv6 models unavailable"));
            assert!(run.engine.get().is_none());
        }
    }

    fn bundled_only(run: &super::OcrRun) {
        assert!(run.status.set(super::OcrStatus {
            rapid: super::rapid::available(), renderer: super::Renderer::Bundled,
            tesseract: false, vision: false, languages: None, data: None,
        }).is_ok());
    }

    #[test]
    #[ignore = "Set TEACHERPRO_TEST_PDF to a local PDF; optional comma-separated TEACHERPRO_REVIEW_PAGES"]
    fn local_pdf_replay() {
        let path = std::path::PathBuf::from(std::env::var_os("TEACHERPRO_TEST_PDF").unwrap());
        let original = super::super::scan::fingerprint(&path).unwrap();
        if std::env::var_os("TEACHERPRO_RENDER_ALL").is_some() {
            let timer = std::time::Instant::now();
            let doc = super::render::Document::open(&path).unwrap();
            let count = doc.page_count().unwrap();
            assert!((1..=super::MAX_OCR_PAGES).contains(&count));
            let mut pixels = 0u64;
            let mut empty = Vec::new();
            for index in 0..count {
                let page = doc.render(index).unwrap().image;
                pixels += u64::from(page.width()) * u64::from(page.height());
                if page.as_raw().iter().all(|&v| v > 240) { empty.push(index + 1); }
            }
            eprintln!("Rendered {count} pages, {pixels} pixels in {:?}; nearly white: {empty:?}", timer.elapsed());
            assert_eq!(original, super::super::scan::fingerprint(&path).unwrap());
            return;
        }
        let run = super::OcrRun::new(None);
        assert!(run.mode == super::OcrMode::Rapid);
        if std::env::var_os("TEACHERPRO_TEST_BUNDLED").is_some() { bundled_only(&run); }
        let mut targeted = Vec::new();
        let result = super::extract_text_with_coverage(&path, &run, &mut |p, _| targeted.push(p), &|| false).unwrap();
        eprintln!("{:?}; OCR targets: {targeted:?}", result.coverage);
        let meta = super::super::FolderMeta { subject: "Test".into(), grade: "9".into(), topic: "Replay".into() };
        let chunks = super::super::chunk::chunk_pages(&result.pages, &meta, "sample.pdf");
        let pages: std::collections::BTreeSet<_> = chunks.iter().map(|c| c.page).collect();
        let skipped: Vec<_> = (1..=result.coverage.physical_pages as u32).filter(|p| !pages.contains(p)).collect();
        eprintln!("{} chunks on {} physical pages; pages without chunks: {skipped:?}", chunks.len(), pages.len());
        assert!(!chunks.is_empty());
        assert_eq!(result.coverage.ocr_failed_pages, 0);
        let system = super::OcrRun::new(Some(super::OcrMode::System));
        for number in std::env::var("TEACHERPRO_REVIEW_PAGES").unwrap_or_default().split(',').filter(|s| !s.is_empty()) {
            let page = number.trim().parse().unwrap();
            let proposal = super::review_pages(&path, &run, page, Some(page), &mut |_, _| {}, &|| false).unwrap().remove(0);
            eprintln!("Page {page}: {} original chars, {} OCR chars, uncertain: {}", proposal.original.chars().count(), proposal.text.chars().count(), proposal.uncertain);
            assert_eq!(proposal.page, page);
            assert!(!proposal.text.trim().is_empty());
            if std::env::var_os("TEACHERPRO_COMPARE_SYSTEM").is_some() {
                let other = super::review_pages(&path, &system, page, Some(page), &mut |_, _| {}, &|| false).unwrap().remove(0);
                // Diagnostic only: a PDF's text layer may itself have OCR errors.
                // Count duplicates separately and avoid logging private text.
                let words = |text: &str| {
                    let mut counts = std::collections::HashMap::new();
                    for word in text.to_lowercase().split(|c: char| !matches!(c, 'a'..='z' | 'ä' | 'ö' | 'ü' | 'ß')).filter(|s| !s.is_empty()) {
                        *counts.entry(word.to_owned()).or_insert(0usize) += 1;
                    }
                    counts
                };
                let reference = words(&proposal.original);
                for (label, text) in [("Rapid", &proposal.text), ("System", &other.text)] {
                    let found = words(text);
                    let matched: usize = reference.iter().map(|(word, n)| n.min(found.get(word).unwrap_or(&0))).sum();
                    eprintln!("{label}: {matched}/{} word occurrences matched, {} total recognized", reference.values().sum::<usize>(), found.values().sum::<usize>());
                }
            }
        }
        assert_eq!(original, super::super::scan::fingerprint(&path).unwrap());
    }

    #[test]
    #[ignore = "Requires npm run fetch:ocr; run by each release platform"]
    fn pinned_ocr_model_smoke() {
        let installed = std::env::var_os("TEACHERPRO_TEST_RESOURCES").map(std::path::PathBuf::from);
        if let Some(root) = &installed {
            super::set_tessdata_dir(root.join("tessdata"));
            assert_eq!(super::render::directory().unwrap(), root.join("pdfium"));
            assert_eq!(super::bundled_data(), Some(root.join("tessdata")));
            assert_eq!(super::rapid::directory(), Some(root.join("rapidocr")));
        }
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ocr-bilingual.pdf");
        let bytes = std::fs::read(&path).unwrap();
        let run = super::OcrRun::new(None);
        assert!(run.mode == super::OcrMode::Rapid);
        // No Poppler, Tesseract, PDFKit or Vision: exercise only shipped files.
        bundled_only(&run);
        let raster = super::render::Document::open(&path).unwrap().render(0).unwrap();
        let result = super::extract_text_with_coverage(&path, &run, &mut |_, _| {}, &|| false).unwrap();
        assert_eq!(result.coverage.digital_text_pages, 0);
        assert_eq!(result.coverage.ocr_text_pages, 1);
        let text = result.pages[0].text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert_eq!(text, "Übung 4: Größe und Gewicht Compare height and weight.");
        for (rotation, image) in [
            (90, image::imageops::rotate90(&raster.image)),
            (180, image::imageops::rotate180(&raster.image)),
            (270, image::imageops::rotate270(&raster.image)),
        ] {
            let result = run.rapid_page(super::render::Raster { image, rotation }, &|| false).unwrap();
            assert_eq!(result.text.split_whitespace().collect::<Vec<_>>().join(" "), text, "rotation {rotation}");
        }
        // Cancellation from the final progress callback must discard the result
        // even when there is no next page to check the flag.
        let cancelled = std::cell::Cell::new(false);
        let result = super::extract_text_with_coverage(&path, &run,
            &mut |_, _| cancelled.set(true), &|| cancelled.get());
        assert_eq!(result.err().as_deref(), Some("cancelled"));
        if installed.is_some() {
            drop(run);
            let rendered = super::OcrRun::new(Some(super::OcrMode::Rapid));
            let mut status = super::ocr_status();
            status.renderer = super::system_renderer();
            assert!(status.renderer != super::Renderer::Embedded, "Expected Poppler or PDFKit in the release job");
            assert!(rendered.status.set(status).is_ok());
            let result = super::extract_text_with_coverage(&path, &rendered, &mut |_, _| {}, &|| false).unwrap();
            assert_eq!(result.coverage.ocr_text_pages, 1);
            assert_eq!(result.pages[0].text.split_whitespace().collect::<Vec<_>>().join(" "), text);
        }
        assert_eq!(std::fs::read(path).unwrap(), bytes);
    }

    fn edits(actual: &str, reference: &str) -> usize {
        let mut row: Vec<_> = (0..=reference.chars().count()).collect();
        for (i, a) in actual.chars().enumerate() {
            let mut diagonal = row[0];
            row[0] = i + 1;
            for (j, b) in reference.chars().enumerate() {
                let old = row[j + 1];
                row[j + 1] = (diagonal + usize::from(a != b)).min(old.min(row[j]) + 1);
                diagonal = old;
            }
        }
        *row.last().unwrap()
    }

    #[test]
    #[ignore = "Run npm run verify:ocr -- --compare to generate matched page images"]
    fn ocr_engine_comparison() {
        let dir = std::path::PathBuf::from(std::env::var_os("TEACHERPRO_OCR_FIXTURE").unwrap());
        let expected: Vec<String> = serde_json::from_slice(&std::fs::read(dir.join("compare.json")).unwrap()).unwrap();
        for (label, mode) in [("System", super::OcrMode::System), ("Rapid", super::OcrMode::Rapid)] {
            let run = super::OcrRun::new(Some(mode));
            if mode == super::OcrMode::System {
                let status = run.require().unwrap();
                eprintln!("System engine: {} {:?}", if status.vision { "Apple Vision" } else { "Tesseract" }, status.languages);
                assert!(status.vision || status.languages == Some("deu+eng"), "Comparison requires bilingual language data");
            }
            let mut total = 0;
            let start = std::time::Instant::now();
            for (i, reference) in expected.iter().enumerate() {
                let page = i + 1;
                let timer = std::time::Instant::now();
                let output = run.read(&dir.join(format!("page-{page}.png")), &|| false).unwrap();
                let elapsed = timer.elapsed();
                let actual = output.text.split_whitespace().collect::<Vec<_>>().join(" ");
                let reference = reference.split_whitespace().collect::<Vec<_>>().join(" ");
                let errors = edits(&actual, &reference);
                total += errors;
                eprintln!("{label} page {page}: {errors}/{} edits in {elapsed:.2?}", reference.chars().count());
                if errors > 0 { eprintln!("{actual}"); }
                assert!(!actual.is_empty());
            }
            eprintln!("{label}: {total} edits in {:.2?} including startup", start.elapsed());
        }
    }

    #[test]
    #[ignore = "Run npm run verify:ocr to generate the bilingual scan fixture"]
    fn ocr_fixture_replay() {
        let mut embed = std::env::var_os("TEACHERPRO_TEST_GRANITE").map(|dir| {
            let mut embed = crate::ai::embeddings::replay_embedder(std::path::Path::new(&dir));
            assert_eq!(embed(vec!["Größe und Gewicht".into()]).len(), 1);
            embed
        });
        let dir = std::path::PathBuf::from(std::env::var_os("TEACHERPRO_OCR_FIXTURE").unwrap());
        let path = dir.join("mixed.pdf");
        let bytes = std::fs::read(&path).unwrap();
        let expected: Vec<String> = serde_json::from_slice(&std::fs::read(dir.join("expected.json")).unwrap()).unwrap();
        let mode = match std::env::var("TEACHERPRO_TEST_OCR").as_deref() {
            Ok("rapid") => Some(super::OcrMode::Rapid),
            Ok("system") => Some(super::OcrMode::System),
            Ok("auto") => Some(super::OcrMode::Auto),
            _ => None,
        };
        let run = super::OcrRun::new(mode);
        if std::env::var_os("TEACHERPRO_TEST_BUNDLED").is_some() {
            bundled_only(&run);
        } else if std::env::var_os("TEACHERPRO_TEST_EMBEDDED").is_some() {
            let mut status = super::ocr_status();
            status.renderer = super::Renderer::Embedded;
            status.tesseract = false;
            status.vision = false;
            status.languages = None;
            assert!(run.status.set(status).is_ok());
        }
        let result = super::extract_text_with_coverage(&path, &run, &mut |_, _| {}, &|| false).unwrap();
        eprintln!("{:?}", result.coverage);
        if let Some(embed) = &mut embed {
            let meta = super::super::FolderMeta { subject: "History".into(), grade: "9".into(), topic: "Europe".into() };
            let chunks = super::super::chunk::chunk_pages(&result.pages, &meta, "mixed.pdf");
            let vectors = embed(chunks.iter().map(|c| c.text.clone()).collect());
            let rows = super::super::index_rows(chunks, vectors).unwrap();
            assert!(!rows.is_empty());
            assert!(rows.iter().all(|r| !r.3.is_empty() && r.3.iter().all(|v| v.is_finite())));
            eprintln!("Granite: {} chunks, {} dimensions", rows.len(), rows[0].3.len());
        }
        assert_eq!(result.pages.len(), 4);
        assert_eq!(result.pages[0].text, "Größe und Überprüfung: keep this existing digital layer.");
        assert_eq!(result.coverage.ocr_text_pages, 2);
        assert!(result.coverage.review_pages.contains(&4));
        let proposals = super::review_pages(&path, &run, 4, Some(4), &mut |_, _| {}, &|| false).unwrap();
        assert_eq!(proposals[0].page, 4);
        assert!(proposals[0].original.contains("cid:"));
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        for (page, actual, reference) in [
            (2, &result.pages[1].text, &expected[0]),
            (3, &result.pages[2].text, &expected[1]),
            (4, &proposals[0].text, &expected[1]),
        ] {
            let actual = actual.split_whitespace().collect::<Vec<_>>().join(" ");
            let reference = reference.split_whitespace().collect::<Vec<_>>().join(" ");
            let errors = edits(&actual, &reference);
            eprintln!("page {page}: {errors} character edits / {}", reference.chars().count());
            assert!(errors * 100 <= reference.chars().count(), "over 1% character error on page {page}: {actual}");
        }
    }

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
        assert!(!super::extracted_text_is_sufficient(["   \n", "\n\t \n"]));
        assert!(!super::extracted_text_is_sufficient(["Ü".repeat(30).as_str()]));
        assert!(super::extracted_text_is_sufficient(["Digital text that is clearly long enough for the threshold."]));
    }

    #[test]
    fn sparse_scans_and_failed_pages_are_recovered_without_replacing_digital_text() {
        let doc = super::DigitalExtraction {
            texts: vec![Some("Page 1".into()), Some("Text".repeat(40)), None, Some("Title".into()), None],
            scanned: vec![true, false, true, false, false],
            failed: vec![false, false, false, false, true],
        };
        assert_eq!(doc.ocr_targets(false), [1, 3, 5]);
        assert_eq!(doc.ocr_targets(true), [1, 2, 3, 4, 5]);
        let mut text = Some("Übung".to_owned());
        assert!(!super::supplement_text(&mut text, "Übung".into()));
        assert!(super::supplement_text(&mut text, "Explain the water cycle.".into()));
        assert_eq!(text.as_deref(), Some("Übung\nExplain the water cycle."));
    }

    #[test]
    fn targets_only_contiguous_scanned_runs_for_mixed_documents() {
        // Cover (page 1) and an illustration (page 9) are isolated and stay
        // untouched; the scanned interior run pages 3-6 is selected.
        assert_eq!(
            suitable_missing_pages(&[1, 3, 4, 5, 6, 9]),
            vec![3, 4, 5, 6]
        );
        assert_eq!(suitable_missing_pages(&[1, 3, 5]), Vec::<u32>::new());
        assert_eq!(suitable_missing_pages(&[]), Vec::<u32>::new());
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
