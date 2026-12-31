//! Pure-Rust, deterministic linear-light glare detection and conservative
//! physical de-veiling before PP-OCRv6.
//!
//! Mirrors the verified FolioScan algorithm using zero external crates:
//! exact no-op on clean digital PDFs, flatbed scans, shaded gray boxes, and
//! shadowed pages. Pixels outside the soft mask keep their exact input bytes.

use image::RgbImage;
use std::sync::OnceLock;

const PAPER_DIST_MAX: f32 = 0.060;
const STROKE95_MIN: f32 = 12.0;
const STROKE_COV_MIN: f32 = 0.025;
const WHITE_MIN: f32 = 0.45;
const BUMP_MIN: f32 = 0.015;
const GLOBAL_CLEAN_R: f32 = 0.10;
const LOCAL_MIN_FRAC: f32 = 0.012;
const KEEP_MIN_V: f32 = 0.18;
const KEEP_CONTEXT_MIN: f32 = 0.75;
const PAGE_CLIP_MAX: f32 = 0.30;
const BRIGHT_PAPER_FRAC: f32 = 0.90;
const ENVELOPE_LOCAL_SIZE: usize = 7;
const ENVELOPE_ITERS: usize = 24;

const BETA_LOCALIZED_BASE: f32 = 0.34;
const BETA_LOCALIZED_GAIN: f32 = 0.57;
const BETA_LOCALIZED_MAX: f32 = 0.90;
const BETA_BUMP_BONUS: f32 = 0.13;
const BETA_GLOBAL_BASE: f32 = 0.62;
const BETA_GLOBAL_GAIN: f32 = 0.44;
const V_MAX: f32 = 2.0 / 3.0;
const NOISE_FLOOR: f32 = 0.015;
const NOISE_CEIL: f32 = 0.050;

pub(super) struct GlareOutput {
    pub image: RgbImage,
    pub has_clipped: bool,
    pub mode: &'static str,
}

fn luts() -> &'static ([f32; 256], [u8; 4096]) {
    static LUTS: OnceLock<([f32; 256], [u8; 4096])> = OnceLock::new();
    LUTS.get_or_init(|| {
        let mut s2l = [0.0f32; 256];
        for (i, slot) in s2l.iter_mut().enumerate() {
            let s = i as f64 / 255.0;
            *slot = (if s <= 0.04045 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }) as f32;
        }
        let mut l2s = [0u8; 4096];
        for (i, slot) in l2s.iter_mut().enumerate() {
            let g = i as f64 / 4095.0;
            let s = if g <= 0.0031308 {
                g * 12.92
            } else {
                1.055 * g.powf(1.0 / 2.4) - 0.055
            };
            *slot = (s.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        (s2l, l2s)
    })
}

#[inline]
fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    let span = edge1 - edge0;
    if span.abs() < 1e-12 {
        return if x >= edge0 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / span).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn cell_grid(ph: usize, pw: usize) -> (usize, usize) {
    let gh = ((ph as f32 / 55.0).round() as usize).clamp(12, 22);
    let gw = ((pw as f32 / 55.0).round() as usize).clamp(12, 22);
    (gh, gw)
}

fn preview_area(image: &RgbImage, max_side: f32) -> (usize, usize, Vec<[u8; 3]>) {
    let (w, h) = (image.width() as usize, image.height() as usize);
    let scale = (max_side / (w.max(h) as f32)).min(1.0);
    if scale >= 1.0 {
        let raw = image.as_raw();
        let buf = raw.as_chunks::<3>().0.to_vec();
        return (w, h, buf);
    }
    let pw = ((w as f32 * scale).round() as usize).max(32);
    let ph = ((h as f32 * scale).round() as usize).max(32);
    let raw = image.as_raw();
    let mut out = vec![[0u8; 3]; pw * ph];
    for py in 0..ph {
        let y0 = py * h / ph;
        let y1 = ((py + 1) * h / ph).max(y0 + 1).min(h);
        for px in 0..pw {
            let x0 = px * w / pw;
            let x1 = ((px + 1) * w / pw).max(x0 + 1).min(w);
            let mut sum = [0u32; 3];
            let mut cnt = 0u32;
            for y in y0..y1 {
                let row = y * w * 3;
                for x in x0..x1 {
                    let o = row + x * 3;
                    sum[0] += raw[o] as u32;
                    sum[1] += raw[o + 1] as u32;
                    sum[2] += raw[o + 2] as u32;
                    cnt += 1;
                }
            }
            let c = cnt.max(1);
            out[py * pw + px] = [
                (sum[0] / c) as u8,
                (sum[1] / c) as u8,
                (sum[2] / c) as u8,
            ];
        }
    }
    (pw, ph, out)
}

fn gaussian_blur_1d_kernel(sigma: f32) -> Vec<f32> {
    let radius = (sigma * 3.0).ceil() as usize;
    let mut k = Vec::with_capacity(radius * 2 + 1);
    let inv = if sigma > 0.0 {
        -0.5 / (sigma * sigma)
    } else {
        0.0
    };
    let mut sum = 0.0f32;
    for i in -(radius as isize)..=(radius as isize) {
        let v = ((i * i) as f32 * inv).exp();
        k.push(v);
        sum += v;
    }
    for v in &mut k {
        *v /= sum;
    }
    k
}

fn gaussian_blur(src: &[f32], w: usize, h: usize, sigma: f32) -> Vec<f32> {
    if sigma <= 0.05 || w == 0 || h == 0 {
        return src.to_vec();
    }
    let k = gaussian_blur_1d_kernel(sigma);
    let r = k.len() / 2;
    let mut tmp = vec![0.0f32; w * h];
    let mut out = vec![0.0f32; w * h];
    let reflect = |idx: isize, len: usize| -> usize {
        if len <= 1 {
            return 0;
        }
        let mut p = idx;
        while p < 0 || p >= len as isize {
            if p < 0 {
                p = -p;
            } else {
                p = 2 * (len as isize - 1) - p;
            }
        }
        p as usize
    };
    for y in 0..h {
        let row = y * w;
        if w > r * 2 {
            for x in 0..r {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sx = reflect(x as isize + ki as isize - r as isize, w);
                    acc += src[row + sx] * kv;
                }
                tmp[row + x] = acc;
            }
            for x in r..(w - r) {
                let base = row + x - r;
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    acc += src[base + ki] * kv;
                }
                tmp[row + x] = acc;
            }
            for x in (w - r)..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sx = reflect(x as isize + ki as isize - r as isize, w);
                    acc += src[row + sx] * kv;
                }
                tmp[row + x] = acc;
            }
        } else {
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sx = reflect(x as isize + ki as isize - r as isize, w);
                    acc += src[row + sx] * kv;
                }
                tmp[row + x] = acc;
            }
        }
    }
    if h > r * 2 {
        for y in 0..r {
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sy = reflect(y as isize + ki as isize - r as isize, h);
                    acc += tmp[sy * w + x] * kv;
                }
                out[y * w + x] = acc;
            }
        }
        for y in r..(h - r) {
            let y_base = y - r;
            let out_row = y * w;
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    acc += tmp[(y_base + ki) * w + x] * kv;
                }
                out[out_row + x] = acc;
            }
        }
        for y in (h - r)..h {
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sy = reflect(y as isize + ki as isize - r as isize, h);
                    acc += tmp[sy * w + x] * kv;
                }
                out[y * w + x] = acc;
            }
        }
    } else {
        for y in 0..h {
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in k.iter().enumerate() {
                    let sy = reflect(y as isize + ki as isize - r as isize, h);
                    acc += tmp[sy * w + x] * kv;
                }
                out[y * w + x] = acc;
            }
        }
    }
    out
}

fn box_blur_3x3_replicate(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; w * h];
    for y in 0..h {
        let y0 = y.saturating_sub(1);
        let y1 = (y + 1).min(h - 1);
        for x in 0..w {
            let x0 = x.saturating_sub(1);
            let x1 = (x + 1).min(w - 1);
            let mut acc = 0.0f32;
            for yy in y0..=y1 {
                for xx in x0..=x1 {
                    acc += src[yy * w + xx];
                }
            }
            let cnt = ((y1 - y0 + 1) * (x1 - x0 + 1)) as f32;
            out[y * w + x] = acc / cnt;
        }
    }
    out
}

fn box_filter_reflect(src: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    if w == 0 || h == 0 {
        return Vec::new();
    }
    let stride = w + 1;
    let mut integral = vec![0.0f64; (w + 1) * (h + 1)];
    for y in 0..h {
        let mut row_sum = 0.0f64;
        for x in 0..w {
            row_sum += src[y * w + x] as f64;
            integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row_sum;
        }
    }
    let mut out = vec![0.0f32; w * h];
    let r = radius as isize;
    for y in 0..h {
        let y0 = (y as isize - r).max(0) as usize;
        let y1 = (y + radius).min(h - 1) + 1;
        for x in 0..w {
            let x0 = (x as isize - r).max(0) as usize;
            let x1 = (x + radius).min(w - 1) + 1;
            let sum = integral[y1 * stride + x1]
                - integral[y0 * stride + x1]
                - integral[y1 * stride + x0]
                + integral[y0 * stride + x0];
            let area = ((y1 - y0) * (x1 - x0)) as f64;
            out[y * w + x] = (sum / area) as f32;
        }
    }
    out
}

fn guided_filter(guide: &[f32], src: &[f32], w: usize, h: usize, radius: usize, eps: f32) -> Vec<f32> {
    let mean_i = box_filter_reflect(guide, w, h, radius);
    let mean_p = box_filter_reflect(src, w, h, radius);
    let ii: Vec<f32> = guide.iter().map(|&v| v * v).collect();
    let ip: Vec<f32> = guide.iter().zip(src).map(|(&g, &p)| g * p).collect();
    let corr_i = box_filter_reflect(&ii, w, h, radius);
    let corr_ip = box_filter_reflect(&ip, w, h, radius);
    let mut a = vec![0.0f32; w * h];
    let mut b = vec![0.0f32; w * h];
    for idx in 0..w * h {
        let var_i = corr_i[idx] - mean_i[idx] * mean_i[idx];
        let cov_ip = corr_ip[idx] - mean_i[idx] * mean_p[idx];
        let ai = cov_ip / (var_i + eps);
        a[idx] = ai;
        b[idx] = mean_p[idx] - ai * mean_i[idx];
    }
    let ma = box_filter_reflect(&a, w, h, radius);
    let mb = box_filter_reflect(&b, w, h, radius);
    (0..w * h).map(|i| ma[i] * guide[i] + mb[i]).collect()
}

fn percentile_mut(values: &mut [f32], p: f32) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let k = ((p * (values.len() - 1) as f32).round() as usize).min(values.len() - 1);
    let (_, val, _) = values.select_nth_unstable_by(k, f32::total_cmp);
    *val
}

fn keep_components_shaped(
    mask: &[bool],
    gw: usize,
    gh: usize,
    min_area: usize,
    v_values: Option<&[f32]>,
    min_median_v: f32,
) -> Vec<bool> {
    let mut visited = vec![false; gw * gh];
    let mut keep = vec![false; gw * gh];
    let mut stack = Vec::new();
    let mut comp = Vec::new();
    for sy in 0..gh {
        for sx in 0..gw {
            let start = sy * gw + sx;
            if !mask[start] || visited[start] {
                continue;
            }
            visited[start] = true;
            stack.clear();
            comp.clear();
            stack.push((sx, sy));
            let (mut min_x, mut max_x, mut min_y, mut max_y) = (sx, sx, sy, sy);
            while let Some((x, y)) = stack.pop() {
                comp.push(y * gw + x);
                min_x = min_x.min(x);
                max_x = max_x.max(x);
                min_y = min_y.min(y);
                max_y = max_y.max(y);
                for dy in -1isize..=1 {
                    for dx in -1isize..=1 {
                        if dx == 0 && dy == 0 {
                            continue;
                        }
                        let nx = x as isize + dx;
                        let ny = y as isize + dy;
                        if nx >= 0 && ny >= 0 && (nx as usize) < gw && (ny as usize) < gh {
                            let ni = ny as usize * gw + nx as usize;
                            if mask[ni] && !visited[ni] {
                                visited[ni] = true;
                                stack.push((nx as usize, ny as usize));
                            }
                        }
                    }
                }
            }
            if comp.len() < min_area {
                continue;
            }
            let bw = max_x - min_x + 1;
            let bh = max_y - min_y + 1;
            if bw.min(bh) < 2 || bw.max(bh) as f32 / bw.min(bh).max(1) as f32 > 5.0 {
                continue;
            }
            if let Some(vv) = v_values {
                let mut vals: Vec<f32> = comp.iter().map(|&i| vv[i]).collect();
                if percentile_mut(&mut vals, 0.5) < min_median_v {
                    continue;
                }
            }
            for &i in &comp {
                keep[i] = true;
            }
        }
    }
    keep
}

fn dilate_bool(mask: &[bool], w: usize, h: usize, radius: usize) -> Vec<bool> {
    let mut out = vec![false; w * h];
    let r = radius as isize;
    for y in 0..h {
        let y0 = (y as isize - r).max(0) as usize;
        let y1 = (y + radius).min(h - 1);
        for x in 0..w {
            let x0 = (x as isize - r).max(0) as usize;
            let x1 = (x + radius).min(w - 1);
            'outer: for yy in y0..=y1 {
                for xx in x0..=x1 {
                    if mask[yy * w + xx] {
                        out[y * w + x] = true;
                        break 'outer;
                    }
                }
            }
        }
    }
    out
}

fn dilate_f32_3x3(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; w * h];
    for y in 0..h {
        let y0 = y.saturating_sub(1);
        let y1 = (y + 1).min(h - 1);
        for x in 0..w {
            let x0 = x.saturating_sub(1);
            let x1 = (x + 1).min(w - 1);
            let mut m = 0.0f32;
            for yy in y0..=y1 {
                for xx in x0..=x1 {
                    m = m.max(src[yy * w + xx]);
                }
            }
            out[y * w + x] = m;
        }
    }
    out
}

fn resize_bilinear(src: &[f32], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; dw * dh];
    let sx_scale = sw as f32 / dw as f32;
    let sy_scale = sh as f32 / dh as f32;
    for dy in 0..dh {
        let fy = ((dy as f32 + 0.5) * sy_scale - 0.5).clamp(0.0, (sh - 1) as f32);
        let y0 = fy.floor() as usize;
        let y1 = (y0 + 1).min(sh - 1);
        let wy = fy - y0 as f32;
        for dx in 0..dw {
            let fx = ((dx as f32 + 0.5) * sx_scale - 0.5).clamp(0.0, (sw - 1) as f32);
            let x0 = fx.floor() as usize;
            let x1 = (x0 + 1).min(sw - 1);
            let wx = fx - x0 as f32;
            let v00 = src[y0 * sw + x0];
            let v10 = src[y0 * sw + x1];
            let v01 = src[y1 * sw + x0];
            let v11 = src[y1 * sw + x1];
            let top = v00 + (v10 - v00) * wx;
            let bot = v01 + (v11 - v01) * wx;
            out[dy * dw + dx] = top + (bot - top) * wy;
        }
    }
    out
}

fn smooth_grid(values: &[f32], weight: &[f32], w: usize, h: usize, sigma: f32) -> (Vec<f32>, Vec<f32>) {
    let vw: Vec<f32> = values.iter().zip(weight).map(|(&v, &wt)| v * wt).collect();
    let ws = gaussian_blur(weight, w, h, sigma);
    let vs = gaussian_blur(&vw, w, h, sigma);
    let out: Vec<f32> = vs.iter().zip(&ws).map(|(&v, &wt)| v / wt.max(1e-4)).collect();
    (out, ws)
}

fn has_large_clipped_component(mask: &[bool], w: usize, h: usize, min_frac: f32) -> bool {
    let limit = (min_frac * (w * h) as f32) as usize;
    let mut visited = vec![false; w * h];
    let mut stack = Vec::new();
    for sy in 0..h {
        for sx in 0..w {
            let start = sy * w + sx;
            if !mask[start] || visited[start] {
                continue;
            }
            visited[start] = true;
            stack.clear();
            stack.push((sx, sy));
            let mut area = 0usize;
            while let Some((x, y)) = stack.pop() {
                area += 1;
                if area > limit {
                    return true;
                }
                for dy in -1isize..=1 {
                    for dx in -1isize..=1 {
                        if dx == 0 && dy == 0 {
                            continue;
                        }
                        let nx = x as isize + dx;
                        let ny = y as isize + dy;
                        if nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h {
                            let ni = ny as usize * w + nx as usize;
                            if mask[ni] && !visited[ni] {
                                visited[ni] = true;
                                stack.push((nx as usize, ny as usize));
                            }
                        }
                    }
                }
            }
        }
    }
    false
}

/// Detect recoverable/clipped specular glare on an RGB page and apply
/// conservative linear-light de-veiling only inside the soft mask.
/// Returns `None` on clean pages (exact no-op, zero full-resolution copy).
pub(super) fn deveil_if_needed(image: &RgbImage) -> Option<GlareOutput> {
    let (w, h) = (image.width() as usize, image.height() as usize);
    if w.min(h) < 32 {
        return None;
    }
    let (pw, ph, preview) = preview_area(image, 1100.0);
    let (gh, gw) = cell_grid(ph, pw);
    let n_prev = pw * ph;

    // Early-exit on clipped-white digital/overexposed pages before converting
    // the preview into sRGB gray and linear-light floats (FolioScan `ce0ff74`).
    let mut clip_px = vec![false; n_prev];
    let mut clip_count = 0usize;
    for i in 0..n_prev {
        let [r, g, b] = preview[i];
        if r.min(g).min(b) >= 250 {
            clip_px[i] = true;
            clip_count += 1;
        }
    }
    if clip_count as f32 / n_prev as f32 > PAGE_CLIP_MAX {
        return None;
    }

    let (s2l, l2s) = luts();
    let mut y_srgb = vec![0.0f32; n_prev];
    let mut lin_rgb = vec![[0.0f32; 3]; n_prev];
    let mut y_lin = vec![0.0f32; n_prev];
    let mut min_c = vec![0.0f32; n_prev];

    for i in 0..n_prev {
        let [r, g, b] = preview[i];
        y_srgb[i] = 0.299 * r as f32 + 0.587 * g as f32 + 0.114 * b as f32;
        let lr = s2l[r as usize];
        let lg = s2l[g as usize];
        let lb = s2l[b as usize];
        lin_rgb[i] = [lr, lg, lb];
        y_lin[i] = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
        min_c[i] = lr.min(lg).min(lb);
    }

    let y_dn = gaussian_blur(&y_srgb, pw, ph, 0.75);
    let bg_srgb = gaussian_blur(&y_srgb, pw, ph, (0.004 * pw.max(ph) as f32).max(3.0));
    let stroke_srgb: Vec<f32> = bg_srgb.iter().zip(&y_dn).map(|(&b, &d)| (b - d).max(0.0)).collect();
    let mut quiet_diffs: Vec<f32> = (0..n_prev)
        .filter(|&i| stroke_srgb[i] < 6.0)
        .map(|i| (y_srgb[i] - y_dn[i]).abs())
        .collect();
    let noise_sigma = if quiet_diffs.is_empty() {
        1.0
    } else {
        (1.4826 * percentile_mut(&mut quiet_diffs, 0.5)).clamp(1.0, 6.0)
    };
    let stroke_thresh = (5.0 * noise_sigma).max(14.0);
    let stroke_px: Vec<bool> = stroke_srgb.iter().map(|&s| s > stroke_thresh).collect();

    let mut y_copy = y_lin.clone();
    let y60 = percentile_mut(&mut y_copy, 0.60);
    let mut ratio_r = vec![0.0f32; n_prev];
    let mut ratio_g = vec![0.0f32; n_prev];
    let mut ref_rs = Vec::new();
    let mut ref_gs = Vec::new();
    for i in 0..n_prev {
        let [lr, lg, lb] = lin_rgb[i];
        let sum = lr + lg + lb + 1e-4;
        let rr = lr / sum;
        let rg = lg / sum;
        ratio_r[i] = rr;
        ratio_g[i] = rg;
        if y_lin[i] >= y60 && !clip_px[i] {
            ref_rs.push(rr);
            ref_gs.push(rg);
        }
    }
    if ref_rs.len() < ((0.02 * n_prev as f32) as usize).max(100) {
        ref_rs.clear();
        ref_gs.clear();
        for i in 0..n_prev {
            if y_lin[i] >= y60 {
                ref_rs.push(ratio_r[i]);
                ref_gs.push(ratio_g[i]);
            }
        }
    }
    if ref_rs.len() < 100 {
        ref_rs = ratio_r.clone();
        ref_gs = ratio_g.clone();
    }
    let ref_r = percentile_mut(&mut ref_rs, 0.5);
    let ref_g = percentile_mut(&mut ref_gs, 0.5);
    let paper_dist: Vec<f32> = (0..n_prev)
        .map(|i| ((ratio_r[i] - ref_r).powi(2) + (ratio_g[i] - ref_g).powi(2)).sqrt())
        .collect();

    let ys: Vec<usize> = (0..=gh).map(|i| i * ph / gh).collect();
    let xs: Vec<usize> = (0..=gw).map(|i| i * pw / gw).collect();
    let n_cells = gh * gw;
    let mut white = vec![0.0f32; n_cells];
    let mut white_rgb = vec![[0.0f32; 3]; n_cells];
    let mut paper_sat = vec![0.0f32; n_cells];
    let mut stroke_cov = vec![0.0f32; n_cells];
    let mut stroke95 = vec![0.0f32; n_cells];
    let mut k_min = vec![f32::NAN; n_cells];

    let mut buf = Vec::new();
    let mut cbuf = [Vec::new(), Vec::new(), Vec::new()];
    let mut dbuf = Vec::new();
    let mut sbuf = Vec::new();
    let mut kbuf = Vec::new();

    for iy in 0..gh {
        let (y0, y1) = (ys[iy], ys[iy + 1].max(ys[iy] + 1).min(ph));
        for ix in 0..gw {
            let (x0, x1) = (xs[ix], xs[ix + 1].max(xs[ix] + 1).min(pw));
            let ci = iy * gw + ix;
            buf.clear();
            for c in &mut cbuf {
                c.clear();
            }
            sbuf.clear();
            kbuf.clear();
            let mut sp_count = 0usize;
            let mut total = 0usize;
            for y in y0..y1 {
                let row = y * pw;
                for x in x0..x1 {
                    let i = row + x;
                    buf.push(y_lin[i]);
                    let [lr, lg, lb] = lin_rgb[i];
                    cbuf[0].push(lr);
                    cbuf[1].push(lg);
                    cbuf[2].push(lb);
                    sbuf.push(stroke_srgb[i]);
                    if stroke_px[i] {
                        sp_count += 1;
                        kbuf.push(min_c[i]);
                    }
                    total += 1;
                }
            }
            if total == 0 {
                continue;
            }
            let w95 = percentile_mut(&mut buf, 0.95);
            let t70 = percentile_mut(&mut buf, 0.70);
            white[ci] = w95;
            white_rgb[ci] = [
                percentile_mut(&mut cbuf[0], 0.95),
                percentile_mut(&mut cbuf[1], 0.95),
                percentile_mut(&mut cbuf[2], 0.95),
            ];
            dbuf.clear();
            for y in y0..y1 {
                let row = y * pw;
                for x in x0..x1 {
                    let i = row + x;
                    if y_lin[i] >= t70 {
                        dbuf.push(paper_dist[i]);
                    }
                }
            }
            if !dbuf.is_empty() {
                paper_sat[ci] = percentile_mut(&mut dbuf, 0.5);
            }
            stroke_cov[ci] = sp_count as f32 / total as f32;
            stroke95[ci] = percentile_mut(&mut sbuf, 0.95);
            if !kbuf.is_empty() {
                k_min[ci] = percentile_mut(&mut kbuf, 0.15);
            }
        }
    }

    let text_cell: Vec<bool> = (0..n_cells)
        .map(|i| {
            paper_sat[i] < PAPER_DIST_MAX
                && white[i] > 0.20
                && stroke_cov[i] >= STROKE_COV_MIN
                && stroke95[i] >= STROKE95_MIN
                && k_min[i].is_finite()
        })
        .collect();
    if !text_cell.iter().any(|&v| v) {
        return None;
    }
    let mut r = vec![f32::NAN; n_cells];
    let mut r_vals = Vec::new();
    let mut w_vals = Vec::new();
    for i in 0..n_cells {
        if text_cell[i] {
            let rv = k_min[i] / white[i].max(0.10);
            r[i] = rv;
            r_vals.push(rv);
            w_vals.push(white[i]);
        }
    }
    let rho_page = percentile_mut(&mut r_vals, 0.15).clamp(0.025, 0.12);
    let mut v_ink = vec![0.0f32; n_cells];
    let mut veiled = vec![false; n_cells];
    let mut v_global = vec![0.0f32; n_cells];
    let mut veiled_global = vec![false; n_cells];
    let mut clean_count = 0usize;
    let mut vg_count = 0usize;
    for i in 0..n_cells {
        if !text_cell[i] {
            continue;
        }
        v_ink[i] = ((r[i] - rho_page) / (1.0 - rho_page).max(1e-3)).clamp(0.0, 0.90);
        veiled[i] = v_ink[i] > 0.13 && white[i] > WHITE_MIN;
        v_global[i] = ((r[i] - 0.055) / (1.0 - 0.055)).clamp(0.0, 0.90);
        veiled_global[i] = v_global[i] > 0.13 && white[i] > WHITE_MIN;
        if r[i] <= GLOBAL_CLEAN_R {
            clean_count += 1;
        }
        if veiled_global[i] {
            vg_count += 1;
        }
    }
    let min_area = ((LOCAL_MIN_FRAC * n_cells as f32).round() as usize).max(4);
    let med_w = percentile_mut(&mut w_vals, 0.5);
    let med_r = percentile_mut(&mut r_vals, 0.5);
    let text_count = text_cell.iter().filter(|&&v| v).count();
    let mut global_ok = clean_count < 6
        && vg_count >= ((0.06 * n_cells as f32).round() as usize).max(8)
        && med_w >= 0.62
        && med_r >= 0.17;
    let alt_global_ok = !global_ok
        && text_count >= 24
        && (((clean_count as f32) < 0.12 * text_count as f32
            && vg_count >= ((0.25 * text_count as f32) as usize).max(12)
            && med_w >= 0.62
            && med_r >= 0.18)
            || ((clean_count as f32) < 0.22 * text_count as f32
                && vg_count >= (0.50 * text_count as f32) as usize
                && med_w >= 0.70
                && med_r >= 0.22));

    let mut mode = "localized";
    let mut keep = if global_ok {
        mode = "global";
        v_ink = v_global.clone();
        keep_components_shaped(&veiled_global, gw, gh, min_area, None, 0.0)
    } else {
        vec![false; n_cells]
    };
    let veiled_union: Vec<bool> = (0..n_cells)
        .map(|i| if global_ok { keep[i] || veiled_global[i] } else { veiled[i] })
        .collect();

    let neutral_paper: Vec<bool> = (0..n_cells)
        .map(|i| paper_sat[i] < PAPER_DIST_MAX && white[i] > 0.18 && !veiled_union[i])
        .collect();
    let mut bump = vec![0.0f32; n_cells];
    let mut v_bump = vec![0.0f32; n_cells];
    if neutral_paper.iter().filter(|&&v| v).count() >= 6 {
        let half = ENVELOPE_LOCAL_SIZE / 2;
        let mut bright_paper = vec![false; n_cells];
        let mut bp_vals = Vec::new();
        for iy in 0..gh {
            let y0 = iy.saturating_sub(half);
            let y1 = (iy + half).min(gh - 1);
            for ix in 0..gw {
                let x0 = ix.saturating_sub(half);
                let x1 = (ix + half).min(gw - 1);
                let mut local_hi = 0.0f32;
                for yy in y0..=y1 {
                    for xx in x0..=x1 {
                        let ni = yy * gw + xx;
                        if neutral_paper[ni] {
                            local_hi = local_hi.max(white[ni]);
                        }
                    }
                }
                let ci = iy * gw + ix;
                if neutral_paper[ci] && white[ci] >= BRIGHT_PAPER_FRAC * local_hi {
                    bright_paper[ci] = true;
                    bp_vals.push(white[ci]);
                }
            }
        }
        if bp_vals.len() < 6 {
            bp_vals.clear();
            for i in 0..n_cells {
                if neutral_paper[i] {
                    bright_paper[i] = true;
                    bp_vals.push(white[i]);
                }
            }
        }
        let median_paper = percentile_mut(&mut bp_vals, 0.5);
        let mut base = white.clone();
        for i in 0..n_cells {
            if !bright_paper[i] {
                base[i] = median_paper;
            }
        }
        for _ in 0..ENVELOPE_ITERS {
            let blurred = box_blur_3x3_replicate(&base, gw, gh);
            for i in 0..n_cells {
                if !bright_paper[i] {
                    base[i] = blurred[i];
                }
            }
        }
        let diffuse = gaussian_blur(&base, gw, gh, 2.5);
        for i in 0..n_cells {
            bump[i] = (white[i] - diffuse[i]).max(0.0);
            v_bump[i] = (bump[i] / white[i].max(0.10)).clamp(0.0, 0.90);
        }
    }

    if mode == "localized" {
        let cand: Vec<bool> = (0..n_cells).map(|i| veiled[i] && bump[i] > BUMP_MIN).collect();
        keep = keep_components_shaped(&cand, gw, gh, min_area, Some(&v_ink), KEEP_MIN_V);
        if keep.iter().any(|&v| v) {
            let dilated = dilate_bool(&keep, gw, gh, 2);
            let mut ring_total = 0usize;
            let mut ring_neutral = 0usize;
            for i in 0..n_cells {
                if dilated[i] && !keep[i] {
                    ring_total += 1;
                    if paper_sat[i] < PAPER_DIST_MAX && white[i] > 0.18 {
                        ring_neutral += 1;
                    }
                }
            }
            let ctx = ring_neutral as f32 / ring_total.max(1) as f32;
            if ctx < KEEP_CONTEXT_MIN {
                keep.fill(false);
            }
        }
        if alt_global_ok && !keep.iter().any(|&v| v) {
            mode = "global";
            global_ok = true;
            v_ink = v_global;
            keep = keep_components_shaped(&veiled_global, gw, gh, min_area, None, 0.0);
        }
    }
    let _ = global_ok;
    let near_keep = dilate_bool(&keep, gw, gh, 2);
    let merged: Vec<bool> = (0..n_cells)
        .map(|i| keep[i] || (white[i] > 0.72 && paper_sat[i] < PAPER_DIST_MAX && bump[i] > 0.05 && near_keep[i]))
        .collect();
    if !merged.iter().any(|&v| v) {
        return None;
    }

    let mut clipped_inside = vec![false; n_prev];
    let mut clipped_count = 0usize;
    for py in 0..ph {
        let iy = (py * gh / ph).min(gh - 1);
        for px in 0..pw {
            let gx = (px * gw / pw).min(gw - 1);
            let i = py * pw + px;
            if clip_px[i] && merged[iy * gw + gx] {
                clipped_inside[i] = true;
                clipped_count += 1;
            }
        }
    }
    let mut has_clipped = clipped_count as f32 / n_prev as f32 > 0.0025;
    if !has_clipped && clipped_count > 0 {
        has_clipped = has_large_clipped_component(&clipped_inside, pw, ph, 0.0012);
    }

    let weight: Vec<f32> = merged.iter().map(|&v| if v { 1.0 } else { 0.0 }).collect();
    let v_cell: Vec<f32> = (0..n_cells)
        .map(|i| if merged[i] { v_ink[i].max(v_bump[i]) } else { 0.0 })
        .collect();
    let (mut v_grid, _) = smooth_grid(&v_cell, &weight, gw, gh, 1.0);
    let (mut vb_grid, _) = smooth_grid(&v_bump, &weight, gw, gh, 1.0);
    let support_grid = dilate_f32_3x3(&weight, gw, gh);
    let support_s = gaussian_blur(&support_grid, gw, gh, 0.8);
    for i in 0..n_cells {
        let s = (support_s[i] * 1.6).clamp(0.0, 1.0);
        v_grid[i] = (v_grid[i] * s).clamp(0.0, 0.90);
        vb_grid[i] = (vb_grid[i] * s).clamp(0.0, 0.90);
    }
    let v_up = resize_bilinear(&v_grid, gw, gh, pw, ph);
    let vb_up = resize_bilinear(&vb_grid, gw, gh, pw, ph);
    let guide = gaussian_blur(&y_lin, pw, ph, 0.015 * pw.max(ph) as f32);
    let radius = (ph.min(pw) / 40).max(12);
    let v_map: Vec<f32> = guided_filter(&guide, &v_up, pw, ph, radius, 0.02)
        .into_iter()
        .map(|v| v.clamp(0.0, 0.92))
        .collect();
    let mask: Vec<f32> = v_map.iter().map(|&v| smoothstep(0.06, 0.14, v)).collect();
    let max_mask = mask.iter().copied().fold(0.0f32, f32::max);
    if max_mask < 0.05 && !has_clipped {
        return None;
    }

    let paper_w: Vec<f32> = (0..n_cells)
        .map(|i| if merged[i] || (paper_sat[i] < PAPER_DIST_MAX && white[i] > 0.18) { 1.0 } else { 0.0 })
        .collect();
    let mut w_grids = [vec![0.0f32; n_cells], vec![0.0f32; n_cells], vec![0.0f32; n_cells]];
    for ch in 0..3 {
        let vals: Vec<f32> = white_rgb.iter().map(|p| p[ch]).collect();
        let (sm, ws) = smooth_grid(&vals, &paper_w, gw, gh, 1.0);
        for i in 0..n_cells {
            w_grids[ch][i] = (if ws[i] > 0.05 { sm[i] } else { white[i] }).clamp(0.10, 1.0);
        }
    }
    let w_prev = [
        resize_bilinear(&w_grids[0], gw, gh, pw, ph),
        resize_bilinear(&w_grids[1], gw, gh, pw, ph),
        resize_bilinear(&w_grids[2], gw, gh, pw, ph),
    ];

    let mut v_eff_prev = vec![0.0f32; n_prev];
    let (mut py0, mut px0, mut py1, mut px1) = (ph, pw, 0usize, 0usize);
    for py in 0..ph {
        for px in 0..pw {
            let i = py * pw + px;
            let vm = v_map[i];
            let beta = if mode == "global" {
                BETA_GLOBAL_BASE + BETA_GLOBAL_GAIN * smoothstep(0.16, 0.50, vm)
            } else {
                let sev = smoothstep(0.14, 0.46, vm);
                let bonus = BETA_BUMP_BONUS * smoothstep(0.06, 0.16, vb_up[i]);
                (BETA_LOCALIZED_BASE + BETA_LOCALIZED_GAIN * sev + bonus).min(BETA_LOCALIZED_MAX)
            };
            let ve = (beta * mask[i] * vm).min(V_MAX);
            v_eff_prev[i] = ve;
            if ve > 1e-4 {
                py0 = py0.min(py);
                px0 = px0.min(px);
                py1 = py1.max(py + 1);
                px1 = px1.max(px + 1);
            }
        }
    }
    if py0 >= py1 || px0 >= px1 {
        return None;
    }

    let fx0 = ((px0 as f32 * w as f32 / pw as f32).floor() as isize - 2).max(0) as usize;
    let fy0 = ((py0 as f32 * h as f32 / ph as f32).floor() as isize - 2).max(0) as usize;
    let fx1 = (((px1 as f32 * w as f32 / pw as f32).ceil() as usize) + 2).min(w);
    let fy1 = (((py1 as f32 * h as f32 / ph as f32).ceil() as usize) + 2).min(h);
    let mut out = image.clone();
    let raw = out.as_mut();
    let mut changed = false;

    for y in fy0..fy1 {
        let pfy = ((y as f32 + 0.5) * ph as f32 / h as f32 - 0.5).clamp(0.0, (ph - 1) as f32);
        let sy0 = pfy.floor() as usize;
        let sy1 = (sy0 + 1).min(ph - 1);
        let wy = pfy - sy0 as f32;
        for x in fx0..fx1 {
            let pfx = ((x as f32 + 0.5) * pw as f32 / w as f32 - 0.5).clamp(0.0, (pw - 1) as f32);
            let sx0 = pfx.floor() as usize;
            let sx1 = (sx0 + 1).min(pw - 1);
            let wx = pfx - sx0 as f32;
            let bilerp = |arr: &[f32]| -> f32 {
                let top = arr[sy0 * pw + sx0] + (arr[sy0 * pw + sx1] - arr[sy0 * pw + sx0]) * wx;
                let bot = arr[sy1 * pw + sx0] + (arr[sy1 * pw + sx1] - arr[sy1 * pw + sx0]) * wx;
                top + (bot - top) * wy
            };
            let mut ve = bilerp(&v_eff_prev);
            if ve <= 1e-4 {
                continue;
            }
            let off = (y * w + x) * 3;
            let c = [s2l[raw[off] as usize], s2l[raw[off + 1] as usize], s2l[raw[off + 2] as usize]];
            let wp = [
                bilerp(&w_prev[0]).clamp(0.10, 1.0),
                bilerp(&w_prev[1]).clamp(0.10, 1.0),
                bilerp(&w_prev[2]).clamp(0.10, 1.0),
            ];
            let delta = (wp[0] - c[0])
                .max(0.0)
                .max((wp[1] - c[1]).max(0.0))
                .max((wp[2] - c[2]).max(0.0));
            ve *= smoothstep(NOISE_FLOOR, NOISE_CEIL, delta);
            let min_ratio = (c[0] / wp[0]).min(c[1] / wp[1]).min(c[2] / wp[2]);
            let vp = ve.min(0.94 * min_ratio);
            if vp <= 1e-4 {
                continue;
            }
            let denom = (1.0 - vp).max(1.0 / 3.0);
            for ch in 0..3 {
                let restored = ((c[ch] - vp * wp[ch]) / denom).clamp(0.0, 1.0).min(c[ch]);
                let byte = l2s[(restored * 4095.0).round().clamp(0.0, 4095.0) as usize];
                if byte != raw[off + ch] {
                    raw[off + ch] = byte;
                    changed = true;
                }
            }
        }
    }
    if !changed {
        return None;
    }
    Some(GlareOutput {
        image: out,
        has_clipped,
        mode,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    #[test]
    fn clean_and_shaded_box_pages_are_exact_noops() {
        let mut boxed = RgbImage::from_pixel(600, 800, Rgb([246, 246, 246]));
        for row in 0..4 {
            let y0 = 60 + row * 170;
            for y in y0..y0 + 130 {
                for x in 50..550 {
                    let border = y < y0 + 2 || y >= y0 + 128 || !(52..548).contains(&x);
                    boxed.put_pixel(x, y, if border { Rgb([140, 140, 140]) } else { Rgb([226, 226, 226]) });
                }
            }
        }
        assert!(deveil_if_needed(&boxed).is_none());
    }

    #[test]
    fn shadowed_page_is_exact_noop() {
        let mut page = RgbImage::from_pixel(500, 700, Rgb([246, 246, 246]));
        for row in 0..20 {
            let y0 = 30 + row * 32;
            for y in y0..y0 + 4 {
                for x in 30..470 {
                    if (x / 10) % 3 != 0 {
                        page.put_pixel(x, y, Rgb([25, 25, 25]));
                    }
                }
            }
        }
        for y in 0..page.height() {
            for x in 0..page.width() {
                let s = 0.5 + 0.5 * (x as f32 / page.width() as f32);
                let p = page.get_pixel_mut(x, y);
                for c in &mut p.0 {
                    *c = (*c as f32 * s).clamp(0.0, 255.0) as u8;
                }
            }
        }
        assert!(deveil_if_needed(&page).is_none());
    }

    #[test]
    #[ignore = "uses local real-file validation datasets"]
    fn glare_real_file_validation() {
        let count_active = |dir: &str| -> (usize, usize, Vec<String>) {
            let mut total = 0usize;
            let mut active = 0usize;
            let mut names = Vec::new();
            let mut entries: Vec<_> = std::fs::read_dir(dir)
                .unwrap()
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("png")))
                .collect();
            entries.sort();
            for path in entries {
                let img = image::open(&path).unwrap().into_rgb8();
                total += 1;
                if deveil_if_needed(&img).is_some() {
                    active += 1;
                    names.push(path.file_name().unwrap().to_string_lossy().into_owned());
                }
            }
            (total, active, names)
        };

        let lore_dir = std::env::var("TP_LORE_PAGES").unwrap();
        let (lt, la, ln) = count_active(&lore_dir);
        println!("Lore clean: {la}/{lt} active {ln:?}");
        assert_eq!(la, 0, "Lore false positives: {ln:?}");

        let scan_dir = std::env::var("TP_SCAN_PAGES").unwrap();
        let (st, sa, sn) = count_active(&scan_dir);
        println!("DocUNet scans: {sa}/{st} active {sn:?}");
        assert_eq!(sa, 0, "DocUNet scan false positives: {sn:?}");

        let dh_dir = std::env::var("TP_DH_PNG").unwrap();
        let mut engine = super::super::rapid::Engine::open().unwrap();
        for n in [5, 35, 44, 419, 440] {
            let p_in = std::path::Path::new(&dh_dir).join(format!("{n}_in.png"));
            let raw = image::open(&p_in).unwrap().into_rgb8();
            let res = deveil_if_needed(&raw);
            let mode = res.as_ref().map_or("none", |g| g.mode);
            let clip = res.as_ref().is_some_and(|g| g.has_clipped);
            let r_raw = engine.read_raw(&raw, &|| false).unwrap();
            let mut ocr_note = format!(
                "raw: chars={} conf={:.1}",
                r_raw.text.len(),
                r_raw.confidence
            );
            if let Some(ref g) = res {
                let r_de = engine.read_raw(&g.image, &|| false).unwrap();
                ocr_note.push_str(&format!(
                    " | deveil: chars={} conf={:.1}",
                    r_de.text.len(),
                    r_de.confidence
                ));
            }
            let p_gt = std::path::Path::new(&dh_dir).join(format!("{n}_gt.png"));
            if p_gt.is_file() {
                let gt = image::open(&p_gt).unwrap().into_rgb8();
                let r_gt = engine.read_raw(&gt, &|| false).unwrap();
                ocr_note.push_str(&format!(
                    " | GT: chars={} conf={:.1}",
                    r_gt.text.len(),
                    r_gt.confidence
                ));
            }
            println!("DH {n:3}: mode={mode:9} clip={clip} | {ocr_note}");
        }
    }
}
