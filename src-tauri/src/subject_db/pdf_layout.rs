//! Use Tesseract's word geometry to distinguish wrapped prose from short table
//! cells. Ambiguous regions keep their original line and word order.

pub(super) struct Reading {
    pub text: String,
    pub confidence: f32,
}

pub(super) struct Region {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub text: String,
}

/// On large ruled worksheets a cell can contain several lines. Only trust a
/// rectangular grid with continuous borders and no text spanning cells.
pub(super) fn read_page(image: &image::RgbImage, regions: Vec<Region>, tilt: f32) -> String {
    if tilt.abs() < 0.005 && regions.len() >= 9 {
        if let Some(text) = ruled_table(image, &regions) {
            return text;
        }
    }
    read_regions(regions)
}

fn ruled_table(image: &image::RgbImage, regions: &[Region]) -> Option<String> {
    let (w, h) = image.dimensions();
    let dark = |x, y| image.get_pixel(x, y).0.iter().all(|&v| v < 190);
    // Sample along the line, never across its thickness: a one-pixel rule
    // is meaningful. Merge adjacent pixels of the same rule.
    let rules = |limit: u32, test: &dyn Fn(u32) -> bool| {
        let mut lines = Vec::new();
        let mut previous = None;
        for i in (0..limit).filter(|&i| test(i)) {
            if previous.is_none_or(|last| i > last + 3) {
                lines.push(i);
            }
            previous = Some(i);
        }
        lines
    };
    let ys = rules(h, &|y| {
        let mut length = 0;
        (0..w).step_by(8).any(|x| {
            length = if dark(x, y) { length + 8 } else { 0 };
            length > w / 2
        })
    });
    if !(4..=100).contains(&ys.len()) {
        return None;
    }
    let (top, bottom) = (ys[0], *ys.last()?);
    if bottom - top < h / 3 {
        return None;
    }
    let xs = rules(w, &|x| {
        (top..bottom).step_by(8).filter(|&y| dark(x, y)).count() * 8 * 10 >= (bottom - top) as usize * 9
    });
    if !(3..=20).contains(&xs.len()) {
        return None;
    }
    let (left, right) = (xs[0], *xs.last()?);
    if right - left < w / 2
        || ys.iter().any(|&y| {
            (left..right).step_by(8).filter(|&x| dark(x, y)).count() * 8 * 10 < (right - left) as usize * 9
        })
    {
        return None;
    }
    let mut cells = vec![vec![Vec::new(); xs.len() - 1]; ys.len() - 1];
    let mut before = Vec::new();
    let mut after = Vec::new();
    for r in regions {
        let x = r.x + r.width / 2;
        let y = r.y + r.height / 2;
        if y < top as i32 {
            before.push(r);
            continue;
        }
        if y >= bottom as i32 {
            after.push(r);
            continue;
        }
        let col = xs.partition_point(|&v| v as i32 <= x).checked_sub(1)?;
        let row = ys.partition_point(|&v| v as i32 <= y).checked_sub(1)?;
        let pad = r.height / 3;
        if r.x < xs[col] as i32 - pad
            || r.x + r.width > *xs.get(col + 1)? as i32 + pad
            || r.y < ys[row] as i32 - pad
            || r.y + r.height > ys[row + 1] as i32 + pad
        {
            return None;
        }
        cells[row][col].push(r);
    }
    let mut lines = Vec::new();
    before.sort_by_key(|r| r.y + r.height / 2);
    after.sort_by_key(|r| r.y + r.height / 2);
    if !before.is_empty() {
        lines.push(read_rows(before));
    }
    for row in cells {
        if row.iter().filter(|c| !c.is_empty()).count() < 2 {
            return None;
        }
        lines.push(
            row.into_iter()
                .map(|mut c| {
                    c.sort_by_key(|r| r.y + r.height / 2);
                    read_rows(c).replace(['\n', '\t'], " ")
                })
                .collect::<Vec<_>>()
                .join("\t"),
        );
    }
    if !after.is_empty() {
        lines.push(read_rows(after));
    }
    Some(lines.join("\n"))
}

/// Recognition batches are grouped by width, so restore visual rows before
/// applying the same column and table rules used by Tesseract and Vision.
/// On two-page spreads with a clean central gutter, order the left and right
/// page halves independently so right-page headings never interleave ahead of
/// the left-page body (FolioScan `c3e07ab` + v1.5.5 `B11`).
pub(super) fn read_regions(mut regions: Vec<Region>) -> String {
    regions.sort_by_key(|r| r.y + r.height / 2);
    let ordered: Vec<_> = regions.iter().collect();
    if let Some((left, right)) = split_spread_halves(&ordered) {
        let left_text = order_single_page(left);
        let right_text = order_single_page(right);
        return [left_text, right_text]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
    }
    order_single_page(ordered)
}

fn order_single_page(ordered: Vec<&Region>) -> String {
    prose_columns(&ordered, 2).unwrap_or_else(|| read_rows(ordered))
}

/// Detect a clean vertical central gutter separating two full textbook pages
/// inside a single scanned spread image. Returns `None` for single pages or
/// pages with spanning titles/banners crossing the center.
fn split_spread_halves<'a>(regions: &[&'a Region]) -> Option<(Vec<&'a Region>, Vec<&'a Region>)> {
    if regions.len() < 8 {
        return None;
    }
    let min_x = regions.iter().map(|r| r.x).min()?;
    let max_x = regions.iter().map(|r| r.x + r.width).max()?;
    let span_w = max_x - min_x;
    if span_w <= 0 {
        return None;
    }
    let min_y = regions.iter().map(|r| r.y).min()?;
    let max_y = regions.iter().map(|r| r.y + r.height).max()?;
    let span_h = max_y - min_y;
    if span_h <= 0 {
        return None;
    }
    let median_h = {
        let mut hs: Vec<i32> = regions.iter().map(|r| r.height).collect();
        hs.sort_unstable();
        hs[hs.len() / 2].max(1)
    };

    // Only consider candidate cuts within the central band (42%–58% of width).
    let band_lo = min_x + (span_w * 42) / 100;
    let band_hi = min_x + (span_w * 58) / 100;
    // Build right-edge candidates from left-side regions plus midpoint.
    let mut cuts: Vec<i32> = regions
        .iter()
        .map(|r| r.x + r.width)
        .filter(|&x| x >= band_lo && x <= band_hi)
        .collect();
    cuts.push(min_x + span_w / 2);
    cuts.sort_unstable();
    cuts.dedup();

    let mut best: Option<(i32, i32)> = None; // (gap_width, cut)
    for cut in cuts {
        // Reject if any region spans across the gutter.
        if regions.iter().any(|r| r.x < cut && r.x + r.width > cut) {
            continue;
        }
        let mut left_max = i32::MIN;
        let mut right_min = i32::MAX;
        let (mut left_n, mut right_n) = (0usize, 0usize);
        let (mut l_y0, mut l_y1) = (i32::MAX, i32::MIN);
        let (mut r_y0, mut r_y1) = (i32::MAX, i32::MIN);
        for r in regions {
            if r.x + r.width <= cut {
                left_n += 1;
                left_max = left_max.max(r.x + r.width);
                l_y0 = l_y0.min(r.y);
                l_y1 = l_y1.max(r.y + r.height);
            } else {
                right_n += 1;
                right_min = right_min.min(r.x);
                r_y0 = r_y0.min(r.y);
                r_y1 = r_y1.max(r.y + r.height);
            }
        }
        if left_n < 3 || right_n < 3 {
            continue;
        }
        let gap = right_min - left_max;
        let min_gap = (span_w / 25).max(median_h);
        if gap < min_gap {
            continue;
        }
        let y_overlap = l_y1.min(r_y1) - l_y0.max(r_y0);
        if y_overlap * 2 < span_h {
            continue;
        }
        let candidate = (gap, (left_max + right_min) / 2);
        if best.is_none_or(|(bg, _)| candidate.0 > bg) {
            best = Some(candidate);
        }
    }

    let (_, cut) = best?;
    let (left, right): (Vec<&Region>, Vec<&Region>) =
        regions.iter().copied().partition(|r| r.x + r.width <= cut);
    Some((left, right))
}

// Find a persistent gutter between two blocks of wrapped prose before
// grouping rows. A spanning title, map or footer stays outside the block.
fn prose_columns(regions: &[&Region], depth: usize) -> Option<String> {
    if depth == 0 || regions.len() < 12 {
        return None;
    }
    let prose = |r: &Region| r.width >= 9 * r.height && r.text.split_whitespace().take(4).count() == 4;
    let long: Vec<_> = regions.iter().map(|r| prose(r)).collect();
    let mut best = None;
    let mut score = (0, 0);
    for anchor in regions.iter().filter(|r| prose(r)) {
        let cut = anchor.x - anchor.height / 3;
        let mut start = 0;
        let (mut left, mut right) = (0, 0);
        let mut bounds = [(i32::MAX, i32::MIN); 2];
        for (i, r) in regions.iter().enumerate() {
            if r.x < cut && r.x + r.width > cut {
                start = i + 1;
                (left, right) = (0, 0);
                bounds = [(i32::MAX, i32::MIN); 2];
                continue;
            }
            if long[i] {
                if r.x < cut {
                    left += 1;
                } else {
                    right += 1;
                }
                let span = &mut bounds[usize::from(r.x >= cut)];
                span.0 = span.0.min(r.y);
                span.1 = span.1.max(r.y);
            }
            // Staggered sections that never run alongside each other are not columns.
            if left.min(right) < 6
                || bounds[0].1.min(bounds[1].1) - bounds[0].0.max(bounds[1].0) < 3 * anchor.height
            {
                continue;
            }
            let candidate = (left.min(right), i - start);
            if candidate > score {
                score = candidate;
                best = Some((start, cut));
            }
        }
    }
    let (start, cut) = best?;
    let mut end = start
        + regions[start..]
            .iter()
            .take_while(|r| r.x >= cut || r.x + r.width <= cut)
            .count();
    // A page number can be a label ("Page 2") or a bare number. A distant
    // footer aligned to the left column still belongs after both columns.
    if end > start + 1 {
        let last = regions[end - 1];
        let previous = regions[end - 2];
        let gap = last.y - previous.y;
        if gap > previous.height.max(last.height) * 4
            || (last.text.trim().parse::<u32>().is_ok() && gap > previous.height * 2)
        {
            end -= 1;
        }
    }
    let (left, right): (Vec<_>, Vec<_>) = regions[start..end].iter().copied().partition(|r| r.x < cut);
    let mut blocks = vec![read_rows(regions[..start].to_vec())];
    let mut margins = Vec::new();
    for column in [left, right] {
        if let Some(nested) = prose_columns(&column, depth - 1) {
            blocks.push(nested);
            continue;
        }
        // A narrow margin glossary or table can share baselines with the
        // paragraph next to it. Separate it only across a clear vertical gap.
        let min = column.iter().filter(|r| prose(r)).map(|r| r.x).min()?;
        let max = column.iter().filter(|r| prose(r)).map(|r| r.x + r.width).max()?;
        let gap = (max - min) / 40;
        let (side, body): (Vec<_>, Vec<_>) = column
            .iter()
            .copied()
            .partition(|r| r.x + r.width < min - gap || r.x > max + gap);
        if side.len() < 3 || body.iter().any(|r| r.x < min - gap || r.x + r.width > max + gap) {
            blocks.push(read_rows(column));
            continue;
        }
        blocks.push(read_rows(body));
        margins.push(read_rows(side));
    }
    blocks.extend(margins);
    blocks.push(read_rows(regions[end..].to_vec()));
    Some(
        blocks
            .into_iter()
            .filter(|b| !b.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n"),
    )
}

fn read_rows(mut regions: Vec<&Region>) -> String {
    let mut lines = Vec::new();
    let mut rest = regions.as_mut_slice();
    while let Some(first) = rest.first() {
        let center = first.y + first.height / 2;
        let n = rest
            .iter()
            .take_while(|r| r.y + r.height / 2 - center <= first.height.min(r.height) / 2)
            .count();
        let (row, next) = rest.split_at_mut(n);
        row.sort_by_key(|r| r.x);
        let mut line = Line {
            top: row[0].y,
            ..Line::default()
        };
        for r in row {
            line.push(r.x, r.width, r.height, &r.text);
        }
        lines.push(line);
        rest = next;
    }
    arrange(&lines)
}

#[derive(Default)]
struct Line {
    // Left edge, right edge, text. Large visual gaps separate cells.
    cells: Vec<(i32, i32, String)>,
    top: i32,
    height: i32,
}

impl Line {
    fn push(&mut self, x: i32, width: i32, height: i32, word: &str) {
        self.height = self.height.max(height);
        if let Some((_, end, text)) = self.cells.last_mut() {
            if x - *end <= 2 * self.height {
                text.push(' ');
                text.push_str(word);
                *end = (*end).max(x + width);
                return;
            }
        }
        self.cells.push((x, x + width, word.to_owned()));
    }

    fn aligned(&self, other: &Self) -> bool {
        self.cells.len() == other.cells.len()
            && self
                .cells
                .iter()
                .zip(&other.cells)
                .all(|(a, b)| (a.0 - b.0).abs() <= self.height.max(other.height))
    }

    fn follows(&self, previous: &Self) -> bool {
        self.top - previous.top <= 4 * self.height.max(previous.height)
    }
}

fn arrange(lines: &[Line]) -> String {
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let first = &lines[i];
        let mut end = i + 1;
        if first.cells.len() >= 2 {
            while end < lines.len() && first.aligned(&lines[end]) && lines[end].follows(&lines[end - 1]) {
                end += 1;
            }
        }
        let run = &lines[i..end];
        let prose = run.len() >= 4
            && first.cells.len() == 2
            && (0..2).all(|col| {
                run.iter()
                    .filter(|line| {
                        let (left, right, text) = &line.cells[col];
                        right - left >= line.height * 9 && text.split_whitespace().count() >= 4
                    })
                    .count()
                    * 3
                    >= run.len() * 2
            });
        if prose {
            let mut left = Vec::new();
            let mut right = Vec::new();
            for row in run {
                left.push(row.cells[0].2.as_str());
                right.push(row.cells[1].2.as_str());
            }
            // Unequal column lengths: include trailing lines only while they
            // remain fully inside one of the same two columns.
            let gutter = first.cells[1].0;
            while let Some(line) = lines.get(end) {
                // A distant footer/page number belongs after both columns.
                if !line.follows(&lines[end - 1]) {
                    break;
                }
                let [(x, x2, text)] = &line.cells[..] else { break };
                if *x2 < gutter && (*x - first.cells[0].0).abs() <= first.height {
                    left.push(text.as_str());
                } else if (*x - gutter).abs() <= first.height {
                    right.push(text.as_str());
                } else {
                    break;
                }
                end += 1;
            }
            out.push(left.join("\n"));
            out.push(String::new());
            out.push(right.join("\n"));
        } else {
            let separator = if run.len() >= 3 { "\t" } else { " " };
            for line in run {
                out.push(
                    line.cells
                        .iter()
                        .map(|c| c.2.as_str())
                        .collect::<Vec<_>>()
                        .join(separator),
                );
            }
        }
        i = end;
    }
    out.join("\n")
}

/// TSV level 5 contains recognized words. Do not discard uncertain names,
/// dates, or individual table cells based on a per-word confidence threshold.
pub(super) fn read_tsv(tsv: &str) -> Option<Reading> {
    if !tsv.starts_with("level\tpage_num\t") {
        return None;
    }
    let mut lines = Vec::<Line>::new();
    let mut last = None;
    let mut sum = 0.0;
    let mut count = 0;
    for row in tsv.lines().filter(|r| r.starts_with("5\t")) {
        let cols: Vec<_> = row.splitn(12, '\t').collect();
        let word = cols.get(11)?.trim();
        if word.is_empty() {
            continue;
        }
        let id = (cols[1], cols[2], cols[3], cols[4]);
        if last != Some(id) {
            lines.push(Line {
                top: cols[7].parse().ok()?,
                ..Line::default()
            });
            last = Some(id);
        }
        lines.last_mut()?.push(
            cols[6].parse().ok()?,
            cols[8].parse().ok()?,
            cols[9].parse().ok()?,
            word,
        );
        sum += cols[10].parse::<f32>().ok()?;
        count += 1;
    }
    Some(Reading {
        text: arrange(&lines),
        confidence: sum / count.max(1) as f32,
    })
}

/// Strong encoding artifacts are safer signals than punctuation density:
/// equations, source code, and fill-in-the-blank questions are intentional.
pub(super) fn suspicious(text: &str) -> bool {
    let mut visible = 0;
    let mut broken = 0;
    for c in text.chars().filter(|c| !c.is_whitespace()) {
        visible += 1;
        if c == '\u{fffd}' || c.is_control() || ('\u{e000}'..='\u{f8ff}').contains(&c) {
            broken += 1;
        }
    }
    (broken >= 3 && broken * 100 >= visible * 5)
        || text.matches("(cid:").take(4).count() == 4
        || text.matches(['Ã', 'Â']).take(4).count() == 4
            && (text.contains("Ã¼")
                || text.contains("Ã¶")
                || text.contains("Ã¤")
                || text.contains("ÃŸ")
                || text.contains("Ã„")
                || text.contains("Ã–")
                || text.contains("Ãœ"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn narrow_gutters_keep_prose_and_sidebar_rows_separate() {
        let region = |x, y, width, text| Region {
            x,
            y,
            width,
            height: 12,
            text,
        };
        let mut boxes = vec![region(0, 0, 315, "Chapter title".into())];
        for i in 0..7 {
            boxes.push(region(0, 40 + 15 * i, 150, format!("Left column line {i}")));
            boxes.push(region(158, 45 + 16 * i, 150, format!("Right column line {i}")));
            boxes.push(region(322, 40 + 14 * i, 25, format!("A{i}")));
            boxes.push(region(366, 41 + 14 * i, 25, format!("{i}%")));
        }
        boxes.push(region(0, 230, 60, "Page 17".into()));
        boxes.reverse();
        let text = read_regions(boxes);
        assert!(text.starts_with("Chapter title\n\nLeft column line 0"));
        assert!(text.contains("Left column line 6\n\nRight column line 0"));
        assert!(text.contains("Right column line 6\n\nA0 0%\nA1 1%"));
        assert!(text.ends_with("A6 6%\n\nPage 17"));
    }

    #[test]
    fn ruled_worksheet_keeps_wrapped_cells_and_blank_columns() {
        let image = image::RgbImage::from_fn(320, 200, |x, y| {
            let rule = [10, 110, 210, 310].contains(&x) && (30..=180).contains(&y)
                || [30, 80, 130, 180].contains(&y) && (10..=310).contains(&x);
            image::Rgb([if rule { 0 } else { 255 }; 3])
        });
        let region = |x, y, text: &str| Region {
            x,
            y,
            width: 70,
            height: 12,
            text: text.into(),
        };
        let mut boxes = vec![
            region(20, 5, "Übung"),
            region(20, 40, "Zeit"),
            region(120, 40, "Signal"),
            region(220, 40, "Beispiel"),
            region(20, 90, "Simple"),
            region(20, 105, "Past"),
            region(220, 90, "I read"),
            region(20, 140, "Present"),
            region(120, 140, "now"),
            region(220, 140, "I write"),
        ];
        boxes.reverse();
        assert_eq!(
            ruled_table(&image, &boxes).unwrap(),
            "Übung\nZeit\tSignal\tBeispiel\nSimple Past\t\tI read\nPresent\tnow\tI write"
        );
        boxes.push(region(80, 115, "spanning"));
        assert!(ruled_table(&image, &boxes).is_none());
    }

    #[test]
    fn recognition_batches_reassemble_as_rows_instead_of_width_order() {
        let region = |x, y, s: &str| Region {
            x,
            y,
            width: 42,
            height: 12,
            text: s.into(),
        };
        let result = read_regions(vec![
            region(120, 60, "Paris"),
            region(0, 40, "Italien"),
            region(120, 21, "Stadt"),
            region(0, 20, "Land"),
            region(0, 61, "Frankreich"),
            region(120, 42, "Rom"),
        ]);
        assert_eq!(result, "Land\tStadt\nItalien\tRom\nFrankreich\tParis");
    }

    #[test]
    fn separates_prose_columns_and_keeps_an_uneven_tail() {
        let mut lines = Vec::new();
        for n in 1..=5 {
            let mut line = Line {
                top: n * 20,
                ..Line::default()
            };
            line.push(5, 200, 12, &format!("left line number {n}"));
            if n < 5 {
                line.push(300, 200, 12, &format!("right line number {n}"));
            }
            lines.push(line);
        }
        let mut footer = Line {
            top: 900,
            ..Line::default()
        };
        footer.push(5, 60, 12, "Page 2");
        lines.push(footer);
        let text = arrange(&lines);
        assert!(text.contains("left line number 5\n\nright line number 1"));
        assert!(text.ends_with("right line number 4\nPage 2"));
        assert_eq!(text.lines().count(), 11);
    }

    #[test]
    fn tsv_preserves_table_cells_and_confidence() {
        let mut tsv = String::from("level\tpage_num\t\n");
        for (n, name) in ["Land", "Österreich", "Italien"].iter().enumerate() {
            tsv.push_str(&format!("5\t1\t1\t1\t{n}\t1\t10\t5\t80\t12\t90\t{name}\n5\t1\t1\t1\t{n}\t2\t200\t5\t60\t12\t70\t{n}\n"));
        }
        let result = read_tsv(&tsv).unwrap();
        assert_eq!(result.text, "Land\t0\nÖsterreich\t1\nItalien\t2");
        assert_eq!(result.confidence, 80.0);
    }

    #[test]
    fn flags_damaged_encoding_without_treating_math_as_noise() {
        assert!(suspicious("Gr��e �berpr�fen"));
        assert!(suspicious("(cid:7)(cid:10)(cid:5)(cid:4)"));
        assert!(!suspicious(
            "Größe überprüfen. Lösung: __ + __ = ___; x² + y² ≤ 8"
        ));
        assert!(!suspicious("___ | — | — | __"));
    }

    #[test]
    fn spread_halves_keep_right_page_title_after_left_page_body() {
        let region = |x, y, width, text: &str| Region {
            x,
            y,
            width,
            height: 12,
            text: text.into(),
        };
        let mut boxes = Vec::new();
        // Left page: x in 20..260, body starting at y=60..180
        for i in 0..5 {
            boxes.push(region(20, 60 + i * 24, 240, &format!("Left paragraph line {i}")));
        }
        // Right page: x in 340..580, title sits higher at y=20!
        boxes.push(region(340, 20, 220, "Right Page Title"));
        for i in 0..5 {
            boxes.push(region(340, 60 + i * 24, 240, &format!("Right paragraph line {i}")));
        }
        let text = read_regions(boxes);
        let left_end = text.find("Left paragraph line 4").unwrap();
        let right_title = text.find("Right Page Title").unwrap();
        assert!(
            left_end < right_title,
            "right-page title must not jump ahead of left-page body:\n{text}"
        );
    }

    #[test]
    fn spanning_title_prevents_spread_split() {
        let region = |x, y, width, text: &str| Region {
            x,
            y,
            width,
            height: 12,
            text: text.into(),
        };
        let mut boxes = vec![region(20, 10, 560, "Spanning Chapter Title")];
        for i in 0..4 {
            boxes.push(region(20, 50 + i * 24, 220, &format!("Left {i}")));
            boxes.push(region(340, 50 + i * 24, 220, &format!("Right {i}")));
        }
        let text = read_regions(boxes);
        assert!(text.starts_with("Spanning Chapter Title"));
    }
}
