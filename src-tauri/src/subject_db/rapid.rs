//! Native inference for RapidAI's PP-OCRv6 small detector and medium
//! multilingual CTC recognizer. All platforms use the same weights and decoder.
use super::layout::{read_page, Reading, Region};
use image::RgbImage;
use ort::{session::Session, value::Tensor};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(serde::Deserialize)]
struct Model {
    file: String,
    sha256: String,
}

fn manifest() -> [Model; 2] {
    serde_json::from_str(include_str!("../../resources/rapidocr/models.json"))
        .expect("bundled OCR manifest")
}

pub(super) fn directory() -> Option<PathBuf> {
    let models = manifest();
    let installed = |p: &PathBuf| models.iter().all(|m| p.join(&m.file).is_file());
    let packaged = super::TESSDATA
        .get()
        .and_then(|p| p.parent())
        .map(|p| p.join("rapidocr"));
    packaged.filter(installed).or_else(|| {
        cfg!(any(debug_assertions, test))
            .then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/rapidocr"))
            .filter(installed)
    })
}

pub(super) fn available() -> bool {
    directory().is_some()
}

fn cpu_threads() -> usize {
    let logical = std::thread::available_parallelism().map_or(1, |n| n.get());
    let physical = physical_cpu_cores();
    physical.unwrap_or(logical).clamp(1, logical).min(4)
}

#[cfg(target_os = "macos")]
fn physical_cpu_cores() -> Option<usize> {
    let out = std::process::Command::new("sysctl")
        .args(["-n", "hw.perflevel0.physicalcpu"])
        .output()
        .ok()?;
    String::from_utf8(out.stdout).ok()?.trim().parse().ok()
}

#[cfg(windows)]
fn physical_cpu_cores() -> Option<usize> {
    use windows_sys::Win32::System::SystemInformation::{
        GetLogicalProcessorInformationEx, RelationProcessorCore,
        SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,
    };
    let mut len: u32 = 0;
    // First call discovers required buffer size.
    unsafe {
        GetLogicalProcessorInformationEx(RelationProcessorCore, std::ptr::null_mut(), &mut len);
    }
    if len == 0 {
        return None;
    }
    let mut buf = vec![0u8; len as usize];
    let ok = unsafe {
        GetLogicalProcessorInformationEx(
            RelationProcessorCore,
            buf.as_mut_ptr().cast::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>(),
            &mut len,
        )
    };
    if ok == 0 {
        return None;
    }
    let mut offset = 0usize;
    let mut cores = 0usize;
    while offset + 8 <= len as usize {
        let rel = i32::from_ne_bytes(buf[offset..offset + 4].try_into().ok()?);
        let size = u32::from_ne_bytes(buf[offset + 4..offset + 8].try_into().ok()?) as usize;
        if size < 8 {
            return None;
        }
        if rel == RelationProcessorCore {
            cores += 1;
        }
        offset += size;
    }
    (offset == len as usize && cores > 0).then_some(cores)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn physical_cpu_cores() -> Option<usize> {
    None
}

#[cfg(target_os = "macos")]
fn coreml_cache_dir() -> PathBuf {
    std::env::temp_dir().join("teacherpro-coreml-cache")
}

/// Remove half-written ML Program packages left by an interrupted CoreML compile.
#[cfg(target_os = "macos")]
fn prune_incomplete_coreml_cache(cache: &Path) {
    let Ok(groups) = std::fs::read_dir(cache) else {
        return;
    };
    for group in groups.flatten() {
        let Ok(entries) = std::fs::read_dir(group.path()) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            if !name.to_string_lossy().ends_with("_mlprogram") {
                continue;
            }
            let model_dir = entry.path().join("model");
            if model_dir.is_dir() && !model_dir.join("Manifest.json").is_file() {
                let _ = std::fs::remove_dir_all(&model_dir);
            }
        }
    }
}

#[cfg(windows)]
fn accel_lock() -> &'static std::sync::Mutex<()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    &LOCK
}

#[cfg(any(target_os = "macos", windows))]
fn acceleration_enabled() -> bool {
    std::env::var("TEACHERPRO_OCR_ACCELERATION").as_deref() == Ok("1")
}

/// Model-tier-aware CoreML routing (FolioScan v1.4.11): on Apple Silicon,
/// CoreML speeds up the `medium` recognizer (~2.3×) but slows down `small`/
/// `tiny` models due to graph-compile/dispatch overhead. Windows DirectML
/// remains unchanged when acceleration is opted in.
#[cfg(target_os = "macos")]
fn use_coreml_for_model(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower.contains("medium") || (!lower.contains("small") && !lower.contains("tiny"))
}

fn session(dir: &Path, model: Model) -> Result<Session, String> {
    let bytes = std::fs::read(dir.join(&model.file)).map_err(|e| e.to_string())?;
    let digest = Sha256::digest(&bytes);
    if digest
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != model.sha256
    {
        return Err(format!("OCR model checksum mismatch: {}", model.file));
    }
    let threads = cpu_threads();
    let mut builder = Session::builder(&crate::ai::onnx_environment()?)
        .map_err(|e| e.to_string())?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?
        .with_memory_pattern(false)
        .map_err(|e| e.to_string())?;
    // Opt-in only. Dynamic OCR shapes can make hardware compilation slower
    // than CPU execution. Never change the embedder's provider settings.
    #[cfg(target_os = "macos")]
    if acceleration_enabled() && use_coreml_for_model(&model.file) {
        let cache = coreml_cache_dir();
        let _ = std::fs::create_dir_all(&cache);
        prune_incomplete_coreml_cache(&cache);
        let provider = ort::ep::CoreML::default()
            .with_model_format(ort::ep::coreml::ModelFormat::MLProgram)
            .with_compute_units(ort::ep::coreml::ComputeUnits::CPUAndGPU)
            .with_model_cache_dir(cache.to_string_lossy())
            .build();
        if let Err(e) = provider.register(&mut builder) {
            eprintln!("PP-OCRv6 accelerator unavailable; using CPU: {e}");
        } else {
            eprintln!("PP-OCRv6 registered CoreML provider for {}", model.file);
        }
    }
    #[cfg(windows)]
    if acceleration_enabled() {
        let provider = ort::ep::DirectML::default().build();
        if let Err(e) = provider.register(&mut builder) {
            eprintln!("PP-OCRv6 accelerator unavailable; using CPU: {e}");
        } else {
            eprintln!("PP-OCRv6 registered hardware provider for {}", model.file);
        }
    }
    // Page and crop sizes vary. Avoid retaining the largest activation arena
    // while the embedding and chat models also occupy system memory.
    ort::ep::CPU::default()
        .with_arena_allocator(false)
        .build()
        .register(&mut builder)
        .map_err(|e| e.to_string())?;
    builder
        .commit_from_memory(&bytes)
        .map_err(|e| e.to_string())
}

pub(super) struct Engine {
    detector: Session,
    recognizer: Session,
    alphabet: Vec<String>,
}

impl Engine {
    pub fn open() -> Result<Self, String> {
        let dir = directory().ok_or("PP-OCRv6 models are missing")?;
        let [det, rec] = manifest();
        let detector = session(&dir, det)?;
        let recognizer = session(&dir, rec)?;
        let chars = recognizer
            .metadata()
            .map_err(|e| e.to_string())?
            .custom("character")
            .ok_or("Missing OCR alphabet")?;
        let alphabet = std::iter::once("")
            .chain(chars.split('\n'))
            .chain([" "])
            .map(str::to_owned)
            .collect();
        Ok(Self {
            detector,
            recognizer,
            alphabet,
        })
    }

    pub fn read(
        &mut self,
        image: &RgbImage,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reading, String> {
        self.read_inner(image, true, cancelled)
    }

    #[cfg(test)]
    pub(super) fn read_raw(
        &mut self,
        image: &RgbImage,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reading, String> {
        self.read_inner(image, false, cancelled)
    }

    fn read_inner(
        &mut self,
        image: &RgbImage,
        apply_glare: bool,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Reading, String> {
        if cancelled() {
            return Err("cancelled".into());
        }
        // Conservative physical de-veiling: exact no-op on clean digital PDFs
        // and flatbed scans; only copies when specular glare is detected.
        let deveiled = apply_glare
            .then(|| super::glare::deveil_if_needed(image))
            .flatten();
        if let Some(ref res) = deveiled {
            if res.has_clipped {
                eprintln!(
                    "PP-OCRv6: clipped glare detected ({}); retake page if text is missing",
                    res.mode
                );
            }
        }
        let image = deveiled.as_ref().map_or(image, |g| &g.image);
        let mut boxes = self.detect(image)?;
        let tilt = page_tilt(&boxes);
        boxes.sort_by_key(|b| b.rec_width());
        let mut regions = Vec::new();
        let mut region_scores = 0.0;
        let mut remaining = boxes.as_slice();
        while !remaining.is_empty() {
            if cancelled() {
                return Err("cancelled".into());
            }
            // Bound total padded width instead of shrinking long lines.
            let n = remaining
                .iter()
                .take(6)
                .enumerate()
                .take_while(|(i, b)| (i + 1) * b.rec_width().max(320) <= 2048)
                .count();
            let (batch, tail) = remaining.split_at(n.max(1));
            remaining = tail;
            let width = batch
                .iter()
                .map(Rect::rec_width)
                .max()
                .unwrap_or(0)
                .max(320);
            let mut input = vec![0.0; batch.len() * 3 * 48 * width];
            for (b, pixels) in batch.iter().zip(input.chunks_exact_mut(3 * 48 * width)) {
                b.sample(image, b.rec_width(), 48, width, pixels);
            }
            let input = Tensor::from_array(([batch.len(), 3, 48, width], input))
                .map_err(|e| e.to_string())?;
            #[cfg(windows)]
            let _dml_guard = acceleration_enabled().then(|| accel_lock().lock().ok());
            let outputs = self
                .recognizer
                .run(ort::inputs![input])
                .map_err(|e| e.to_string())?;
            let (shape, data) = outputs[0]
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            if shape.len() != 3
                || shape[0] != batch.len() as i64
                || shape[2] != self.alphabet.len() as i64
                || shape[1] <= 0
            {
                return Err(format!("Unexpected PP-OCRv6 recognition shape: {shape:?}"));
            }
            let stride = self.alphabet.len() * shape[1] as usize;
            for (b, logits) in batch.iter().zip(data.chunks_exact(stride)) {
                let (text, confidence) = decode(logits, &self.alphabet);
                region_scores += confidence;
                if confidence < 50.0 || text.is_empty() || is_ocr_garbage_region(&text, confidence) {
                    continue;
                }
                regions.push(Region {
                    x: (b.cx - b.w / 2.0 + tilt * b.cy) as i32,
                    y: (b.cy - b.h / 2.0 - tilt * b.cx) as i32,
                    width: b.w as i32,
                    height: b.h as i32,
                    text,
                });
            }
        }
        // Include discarded regions in the page score so a few good lines
        // cannot mask a page of uncertain readings.
        Ok(Reading {
            text: read_page(image, regions, tilt),
            confidence: region_scores / boxes.len().max(1) as f32,
        })
    }

    fn detect(&mut self, image: &RgbImage) -> Result<Vec<Rect>, String> {
        let (w, h) = (image.width() as f32, image.height() as f32);
        if w < 1.0 || h < 1.0 {
            return Err("Empty OCR image".into());
        }
        let scale = (736.0 / w.min(h)).max(1.0).min(2000.0 / w.max(h));
        let size = |x: f32| ((x * scale / 32.0).round() as usize).max(1) * 32;
        let (width, height) = (size(w), size(h));
        let mut input = vec![0.0; 3 * width * height];
        Rect {
            cx: w / 2.,
            cy: h / 2.,
            w,
            h,
            slope: 0.,
        }
        .sample(image, width, height, width, &mut input);
        let input =
            Tensor::from_array(([1, 3, height, width], input)).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        let _dml_guard = acceleration_enabled().then(|| accel_lock().lock().ok());
        let outputs = self
            .detector
            .run(ort::inputs![input])
            .map_err(|e| e.to_string())?;
        let (shape, pixels) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| e.to_string())?;
        if shape.len() != 4 || shape[0] != 1 || shape[1] != 1 || shape[2] <= 0 || shape[3] <= 0 {
            return Err(format!("Unexpected PP-OCRv6 detection shape: {shape:?}"));
        }
        components(pixels, shape[3] as usize, shape[2] as usize, w, h)
    }
}

// A slight tilt can put the far end of a table row below the next row's
// first cell. Correct only the ordering coordinates, and only if a majority
// of elongated regions agree. Each crop still uses its own local angle.
fn page_tilt(boxes: &[Rect]) -> f32 {
    let mut slopes: Vec<_> = boxes.iter().filter(|b| b.w > 2. * b.h).map(|b| b.slope).collect();
    if slopes.len() < 4 { return 0.0; }
    slopes.sort_by(f32::total_cmp);
    let median = slopes[slopes.len() / 2];
    let agreeing = slopes.iter().filter(|&&s| (s - median).abs() <= 0.035).count();
    if median.abs() < 0.01 || agreeing * 2 <= slopes.len() { 0.0 } else { median }
}

fn decode(scores: &[f32], alphabet: &[String]) -> (String, f32) {
    let (mut last, mut n, mut total) = (0, 0, 0.0);
    let mut text = String::new();
    for step in scores.chunks_exact(alphabet.len()) {
        let mut best = 0;
        for (i, &score) in step.iter().enumerate() {
            if score > step[best] {
                best = i;
            }
        }
        if best != 0 && best != last {
            text.push_str(&alphabet[best]);
            total += step[best];
            n += 1;
        }
        last = best;
    }
    (text.trim().to_string(), 100.0 * total / n.max(1) as f32)
}

struct Rect {
    cx: f32,
    cy: f32,
    w: f32,
    h: f32,
    slope: f32,
}

impl Rect {
    fn rec_width(&self) -> usize {
        ((48. * self.w / self.h).ceil() as usize).clamp(1, 2048)
    }

    // Sample directly from the full-resolution page into normalized BGR planes.
    // This deskews a detected line without allocating a second rotated page.
    fn sample(
        &self,
        image: &RgbImage,
        width: usize,
        height: usize,
        stride: usize,
        dst: &mut [f32],
    ) {
        let iw = image.width() as usize;
        let ih = image.height() as usize;
        let src = image.as_raw();
        for j in 0..height {
            let dy = ((j as f32 + 0.5) / height as f32 - 0.5) * self.h;
            for i in 0..width {
                let dx = ((i as f32 + 0.5) / width as f32 - 0.5) * self.w;
                let x = (self.cx + dx - dy * self.slope - 0.5).clamp(0., (iw - 1) as f32);
                let y = (self.cy + dy + dx * self.slope - 0.5).clamp(0., (ih - 1) as f32);
                let (ix, iy) = (x as usize, y as usize);
                let (fx, fy) = (x - ix as f32, y - iy as f32);
                let next = (ix + 1).min(iw - 1);
                for c in 0..3 {
                    let row = |v: usize| {
                        let offset = v * iw * 3 + 2 - c;
                        (1. - fx) * src[offset + ix * 3] as f32 + fx * src[offset + next * 3] as f32
                    };
                    let p = (1. - fy) * row(iy) + fy * row((iy + 1).min(ih - 1));
                    dst[(c * height + j) * stride + i] = p / 127.5 - 1.;
                }
            }
        }
    }
}

// Connected regions of the DB probability map. Estimate a small baseline
// tilt using second moments, then expand the tight box by 1.6 × area/perimeter.
fn components(
    map: &[f32],
    width: usize,
    height: usize,
    w: f32,
    h: f32,
) -> Result<Vec<Rect>, String> {
    let stride = width + 2;
    let mut mask = vec![false; stride * (height + 2)];
    for (i, &probability) in map.iter().enumerate() {
        if probability > 0.3 {
            mask[(i / width + 1) * stride + i % width + 1] = true;
        }
    }
    let mut boxes = Vec::new();
    let mut pixels = Vec::new();
    for start in 0..mask.len() {
        if !mask[start] {
            continue;
        }
        mask[start] = false;
        pixels.clear();
        pixels.push(start);
        let mut cursor = 0;
        let (mut sx, mut sy, mut xx, mut xy) = (0_f64, 0_f64, 0_f64, 0_f64);
        while cursor < pixels.len() {
            let k = pixels[cursor];
            cursor += 1;
            let (x, y) = ((k % stride) as f64, (k / stride) as f64);
            sx += x;
            sy += y;
            xx += x * x;
            xy += x * y;
            for row in [k - stride, k, k + stride] {
                for n in [row - 1, row, row + 1] {
                    if mask[n] {
                        mask[n] = false;
                        pixels.push(n);
                    }
                }
            }
        }
        if pixels.len() < 8 {
            continue;
        }
        let count = pixels.len() as f64;
        let slope = ((xy - sx * sy / count) / (xx - sx * sx / count).max(1.)) as f32;
        let slope = if slope.abs() < 0.25 { slope } else { 0. };
        let cx = (sx / count) as f32 - 0.5;
        let (mut x0, mut x1, mut y0, mut y1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
        for &k in &pixels {
            let x = (k % stride) as f32 - 0.5;
            let y = (k / stride) as f32 - 0.5 - (x - cx) * slope;
            x0 = x0.min(x);
            x1 = x1.max(x);
            y0 = y0.min(y);
            y1 = y1.max(y);
        }
        let (bw, bh) = (x1 - x0 + 1., y1 - y0 + 1.);
        if bw.min(bh) < 3. {
            continue;
        }
        if boxes.len() >= 1000 {
            return Err("Too many detected text regions".into());
        }
        let padding = 0.8 * bw * bh / (bw + bh);
        let (xs, ys) = (w / width as f32, h / height as f32);
        let mid = (x0 + x1) / 2.;
        boxes.push(Rect {
            cx: mid * xs,
            cy: ((y0 + y1) / 2. + (mid - cx) * slope) * ys,
            w: (bw + 2. * padding) * xs,
            h: (bh + 2. * padding) * ys,
            slope: slope * ys / xs,
        });
    }
    Ok(boxes)
}

/// Conservatively detect photo/border OCR hallucinations (ported from Lore).
/// Never drops IPA pronunciation blocks, digits/equations, or normal words.
fn is_ocr_garbage_region(text: &str, confidence: f32) -> bool {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        return true;
    }
    // Preserve IPA pronunciation entries like "dolphin ['dɔlfɪn] Delfin".
    let has_ipa = compact.find('[').is_some_and(|open| {
        compact[open + 1..].find(']').is_some_and(|close| {
            let len = compact[open + 1..open + 1 + close].chars().count();
            (2..=40).contains(&len)
        })
    });
    if has_ipa {
        return false;
    }
    if !compact.chars().any(char::is_alphanumeric) {
        return true;
    }
    if compact.chars().count() == 1
        && !compact.chars().all(|c| c.is_ascii_digit())
        && confidence < 70.0
    {
        return true;
    }
    let tokens: Vec<&str> = compact.split_whitespace().collect();
    if tokens.len() >= 4 {
        let sym_tokens = tokens
            .iter()
            .filter(|tok| {
                !tok.chars().any(char::is_alphanumeric)
                    && !tok
                        .chars()
                        .all(|c| matches!(c, '=' | '+' | '-' | '−' | '×' | '÷' | '·' | '(' | ')' | '_'))
            })
            .count();
        if sym_tokens * 2 >= tokens.len() {
            return true;
        }
    }
    if tokens.len() >= 6
        && !compact
            .chars()
            .any(|c| c.is_ascii_digit() || matches!(c, '=' | '+' | '-' | '−' | '×' | '÷' | '·' | '/'))
    {
        let short_tokens = tokens
            .iter()
            .filter(|tok| tok.chars().count() <= 2)
            .count();
        if short_tokens as f32 / tokens.len() as f32 >= 0.65 {
            return true;
        }
    }
    if compact.chars().count() >= 10 && tokens.len() >= 3 && confidence < 75.0 {
        let mut prev = None;
        let mut run = 0usize;
        for ch in compact.chars() {
            if ch.is_ascii_alphanumeric() && Some(ch) == prev {
                run += 1;
                if run >= 5 {
                    return true;
                }
            } else {
                prev = Some(ch);
                run = 1;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garbage_filter_drops_soup_and_preserves_real_text() {
        assert!(is_ocr_garbage_region("| > > |", 85.0));
        assert!(is_ocr_garbage_region("x", 60.0));
        assert!(is_ocr_garbage_region("D > > > D P > F > D >", 90.0));
        assert!(is_ocr_garbage_region("N An An A A A Ar rt A a", 80.0));
        assert!(is_ocr_garbage_region("OOOOO OOO DC pe oO", 65.0));
        assert!(!is_ocr_garbage_region("5", 55.0));
        assert!(!is_ocr_garbage_region("dolphin ['dɔlfɪn] Delfin", 60.0));
        assert!(!is_ocr_garbage_region("2 + 3 = 5", 80.0));
        assert!(!is_ocr_garbage_region("Die Verfassung", 95.0));
    }

    #[test]
    fn skew_requires_consistent_text_baselines() {
        let rect = |slope| Rect { cx: 0., cy: 0., w: 100., h: 20., slope };
        assert_eq!(page_tilt(&[0.08, 0.07, 0.08, 0.09, -0.22].map(rect)), 0.08);
        assert_eq!(page_tilt(&[-0.12, -0.07, 0.06, 0.13].map(rect)), 0.);
        assert_eq!(page_tilt(&[0.001, 0., 0., 0.2].map(rect)), 0.);
    }

    #[test]
    fn ctc_blank_separates_repeated_characters() {
        let alphabet = [String::new(), "ü".into(), "ß".into()];
        let scores = [1, 1, 0, 1, 2]
            .into_iter()
            .flat_map(|id| (0..3).map(move |i| if i == id { 1. } else { 0. }))
            .collect::<Vec<_>>();
        assert_eq!(decode(&scores, &alphabet), ("üüß".into(), 100.));
    }

    #[test]
    fn boundary_components_do_not_wrap_to_next_row() {
        let mut map = vec![0.; 80];
        for row in map.chunks_mut(10) {
            row[..3].fill(1.);
            row[7..].fill(1.);
        }
        assert_eq!(components(&map, 10, 8, 10., 8.).unwrap().len(), 2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn coreml_routing_keeps_small_detector_on_cpu() {
        assert!(!use_coreml_for_model("pp-ocrv6-det-small.onnx"));
        assert!(!use_coreml_for_model("pp-ocrv6-rec-tiny.onnx"));
        assert!(use_coreml_for_model("pp-ocrv6-rec-medium.onnx"));
    }
}
