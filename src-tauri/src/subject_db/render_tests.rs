//! Exercise page composition without fonts, an external renderer or OCR weights.
use super::*;
use std::fmt::Write;

// Two image tiles and a blue vector overlay. The crop removes the margins;
// the blue patch belongs in the upper left corner before page rotation.
fn fixture(rotation: u16) -> tempfile::NamedTempFile {
    let content = "q 36 0 0 144 12 12 cm /A Do Q\nq 36 0 0 144 48 12 cm /B Do Q\n0 0 1 rg 12 120 36 36 re f\n";
    let tile = |rgb: &str| {
        format!("<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\nstream\n{rgb}>\nendstream")
    };
    let objects = [
        "<< /Type /Catalog /Pages 2 0 R >>".into(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 96 168] /CropBox [12 12 84 156] /Rotate {rotation} /Resources << /XObject << /A 5 0 R /B 6 0 R >> >> /Contents 4 0 R >>"),
        format!("<< /Length {} >>\nstream\n{content}endstream", content.len()),
        tile("FF0000"), tile("00FF00"),
    ];
    let mut pdf = String::from("%PDF-1.5\n");
    let mut xref = String::from("xref\n0 7\n0000000000 65535 f \n");
    for (i, obj) in objects.iter().enumerate() {
        writeln!(xref, "{:010} 00000 n ", pdf.len()).unwrap();
        writeln!(pdf, "{} 0 obj\n{obj}\nendobj", i + 1).unwrap();
    }
    let offset = pdf.len();
    writeln!(
        pdf,
        "{xref}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF"
    )
    .unwrap();
    let file = tempfile::Builder::new().suffix(".pdf").tempfile().unwrap();
    std::fs::write(file.path(), pdf).unwrap();
    file
}

#[test]
fn bundled_renderer_composes_tiles_crops_overlays_and_rotations_at_300_dpi() {
    for rotation in [0, 90, 180, 270] {
        let file = fixture(rotation);
        let original = std::fs::read(file.path()).unwrap();
        let doc = Document::open(file.path()).unwrap();
        let raster = doc.render(0).unwrap();
        assert_eq!(raster.rotation, rotation);
        let img = raster.image;
        let upright = match rotation {
            90 => image::imageops::rotate270(&img),
            180 => image::imageops::rotate180(&img),
            270 => image::imageops::rotate90(&img),
            _ => img,
        };
        assert_eq!(upright.dimensions(), (300, 600));
        assert_eq!(upright.get_pixel(75, 75).0, [0, 0, 255]);
        assert_eq!(upright.get_pixel(75, 525).0, [255, 0, 0]);
        assert_eq!(upright.get_pixel(225, 300).0, [0, 255, 0]);
        assert!(doc.render(1).is_err());
        assert_eq!(std::fs::read(file.path()).unwrap(), original);
    }
}

#[test]
fn oversized_rasters_are_rejected_instead_of_downscaled() {
    assert_eq!(dimensions(72., 144.).unwrap(), (300, 600));
    assert!(dimensions(4000., 4000.).is_err());
    assert!(dimensions(f32::NAN, 10.).is_err());
    assert!(dimensions(0., 100.).is_err());
}
