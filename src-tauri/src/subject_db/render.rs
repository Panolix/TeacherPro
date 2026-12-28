//! Offline PDF rasterization for OCR. PDFium reads the file on demand and
//! only one rendered page is held at a time. Never load a system library or
//! a library from the PDF's directory.
use pdfium_render::prelude::{PdfDocument, PdfRenderConfig, Pdfium};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
};

const DPI: u32 = 300;
const MAX_PIXELS: u64 = 64_000_000;

fn dimensions(width: f32, height: f32) -> Result<(u32, u32), String> {
    let pixels = |points: f32| (points * (DPI as f32 / 72.)).ceil() as u32;
    let (w, h) = (pixels(width), pixels(height));
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err("Unsupported PDF page size at 300 DPI".into());
    }
    Ok((w, h))
}

pub(super) fn directory() -> Result<PathBuf, String> {
    if let Some(root) = super::TESSDATA.get().and_then(|path| path.parent()) {
        return Ok(root.join("pdfium"));
    }
    if cfg!(any(debug_assertions, test)) {
        return Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/pdfium"));
    }
    Err("Missing application resources".into())
}

fn library() -> Result<&'static Pdfium, String> {
    static LIBRARY: OnceLock<Result<Pdfium, String>> = OnceLock::new();
    LIBRARY
        .get_or_init(|| {
            let builds: serde_json::Value =
                serde_json::from_str(include_str!("../../resources/pdfium/builds.json"))
                    .map_err(|e| e.to_string())?;
            let platform = match (std::env::consts::OS, std::env::consts::ARCH) {
                ("macos", "aarch64") => "darwin-arm64",
                ("windows", "x86_64") => "win32-x64",
                ("linux", "x86_64") => "linux-x64",
                _ => return Err("Unsupported PDFium platform".into()),
            };
            let build = &builds[platform];
            let path = directory()?.join(build["file"].as_str().ok_or("Missing PDFium pin")?);
            let bytes =
                std::fs::read(&path).map_err(|e| format!("Bundled PDFium unavailable: {e}"))?;
            let digest = Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>();
            if Some(digest.as_str()) != build["sha256"].as_str() {
                return Err("PDFium checksum mismatch".into());
            }
            Pdfium::bind_to_library(&path)
                .map(Pdfium::new)
                .map_err(|e| format!("Cannot load PDFium: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub(super) struct Document(PdfDocument<'static>);

pub(super) struct Raster {
    pub image: image::RgbImage,
    pub rotation: u16,
}

pub(super) fn available() -> bool {
    library().is_ok()
}

impl Document {
    pub fn open(path: &Path) -> Result<Self, String> {
        library()?
            .load_pdf_from_file(path, None)
            .map(Self)
            .map_err(|e| e.to_string())
    }

    pub fn page_count(&self) -> Result<usize, String> {
        usize::try_from(self.0.pages().len()).map_err(|_| "Invalid PDFium page count".into())
    }

    pub fn render(&self, index: usize) -> Result<Raster, String> {
        let page = self
            .0
            .pages()
            .get(index.try_into().map_err(|_| "Invalid page index")?)
            .map_err(|e| e.to_string())?;
        let (width, height) = dimensions(page.width().value, page.height().value)?;
        let config = PdfRenderConfig::new()
            .set_fixed_size(width as i32, height as i32)
            .render_annotations(true)
            .set_reverse_byte_order(true);
        let bitmap = page
            .render_with_config(&config)
            .map_err(|e| e.to_string())?;
        if (bitmap.width(), bitmap.height()) != (width as i32, height as i32) {
            return Err("Unexpected PDFium raster dimensions".into());
        }
        let expected = (width as usize)
            .checked_mul(height as usize)
            .and_then(|px| px.checked_mul(3))
            .ok_or("Invalid rendered bitmap dimensions")?;
        let raw = bitmap.as_raw_bytes();
        let stride = raw.len() / (height as usize);
        let rgb = match bitmap.format() {
            Ok(
                pdfium_render::prelude::PdfBitmapFormat::BGRA
                | pdfium_render::prelude::PdfBitmapFormat::BGRx,
            ) if stride >= (width as usize) * 4 => {
                // set_reverse_byte_order(true) ensures bytes are [R, G, B, x/A]
                // on all platforms; copying RGB directly skips the ~33 MB RGBA Vec.
                let mut out = Vec::with_capacity(expected);
                for row in raw.chunks_exact(stride).take(height as usize) {
                    for px in row[..(width as usize) * 4].as_chunks::<4>().0 {
                        out.extend_from_slice(&px[..3]);
                    }
                }
                out
            }
            _ => {
                let rgba = image::RgbaImage::from_raw(width, height, bitmap.as_rgba_bytes())
                    .ok_or("Invalid rendered bitmap")?;
                image::DynamicImage::ImageRgba8(rgba).into_rgb8().into_raw()
            }
        };
        drop(bitmap);
        let image = image::RgbImage::from_raw(width, height, rgb)
            .ok_or("Invalid rendered RGB image")?;
        Ok(Raster {
            image,
            rotation: page.rotation().map_or(0, |r| r.as_degrees() as u16),
        })
    }
}

#[cfg(test)]
#[path = "render_tests.rs"]
mod tests;
