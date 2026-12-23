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

/// Recognition batches are grouped by width, so restore visual rows before
/// applying the same column and table rules used by Tesseract and Vision.
pub(super) fn read_regions(mut regions: Vec<Region>) -> String {
    regions.sort_by_key(|r| r.y + r.height / 2);
    let mut lines = Vec::new();
    let mut rest = regions.as_mut_slice();
    while let Some(first) = rest.first() {
        let center = first.y + first.height / 2;
        let n = rest.iter().take_while(|r| {
            r.y + r.height / 2 - center <= first.height.min(r.height) / 2
        }).count();
        let (row, next) = rest.split_at_mut(n);
        row.sort_by_key(|r| r.x);
        let mut line = Line { top: row[0].y, ..Line::default() };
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
            && self.cells.iter().zip(&other.cells).all(|(a, b)| {
                (a.0 - b.0).abs() <= self.height.max(other.height)
            })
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
        let prose = run.len() >= 4 && first.cells.len() == 2 && (0..2).all(|col| {
            run.iter().filter(|line| {
                let (left, right, text) = &line.cells[col];
                right - left >= line.height * 9 && text.split_whitespace().count() >= 4
            }).count() * 3 >= run.len() * 2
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
                if !line.follows(&lines[end - 1]) { break; }
                let [(x, x2, text)] = &line.cells[..] else { break };
                if *x2 < gutter && (*x - first.cells[0].0).abs() <= first.height {
                    left.push(text.as_str());
                } else if (*x - gutter).abs() <= first.height {
                    right.push(text.as_str());
                } else { break; }
                end += 1;
            }
            out.push(left.join("\n"));
            out.push(String::new());
            out.push(right.join("\n"));
        } else {
            let separator = if run.len() >= 3 { "\t" } else { " " };
            for line in run {
                out.push(line.cells.iter().map(|c| c.2.as_str()).collect::<Vec<_>>().join(separator));
            }
        }
        i = end;
    }
    out.join("\n")
}

/// TSV level 5 contains recognized words. Do not discard uncertain names,
/// dates, or individual table cells based on a per-word confidence threshold.
pub(super) fn read_tsv(tsv: &str) -> Option<Reading> {
    if !tsv.starts_with("level\tpage_num\t") { return None; }
    let mut lines = Vec::<Line>::new();
    let mut last = None;
    let mut sum = 0.0;
    let mut count = 0;
    for row in tsv.lines().filter(|r| r.starts_with("5\t")) {
        let cols: Vec<_> = row.splitn(12, '\t').collect();
        let word = cols.get(11)?.trim();
        if word.is_empty() { continue; }
        let id = (cols[1], cols[2], cols[3], cols[4]);
        if last != Some(id) {
            lines.push(Line { top: cols[7].parse().ok()?, ..Line::default() });
            last = Some(id);
        }
        lines.last_mut()?.push(cols[6].parse().ok()?, cols[8].parse().ok()?, cols[9].parse().ok()?, word);
        sum += cols[10].parse::<f32>().ok()?;
        count += 1;
    }
    Some(Reading { text: arrange(&lines), confidence: sum / count.max(1) as f32 })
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
    (broken >= 3 && broken * 100 >= visible * 5) || text.matches("(cid:").take(4).count() == 4
        || text.matches(['Ã', 'Â']).take(4).count() == 4 && (text.contains("Ã¼") || text.contains("Ã¶") || text.contains("Ã¤"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognition_batches_reassemble_as_rows_instead_of_width_order() {
        let region = |x, y, s: &str| Region {
            x, y, width: 42, height: 12, text: s.into(),
        };
        let result = read_regions(vec![region(120, 60, "Paris"), region(0, 40, "Italien"),
            region(120, 21, "Stadt"), region(0, 20, "Land"), region(0, 61, "Frankreich"),
            region(120, 42, "Rom")]);
        assert_eq!(result, "Land\tStadt\nItalien\tRom\nFrankreich\tParis");
    }

    #[test]
    fn separates_prose_columns_and_keeps_an_uneven_tail() {
        let mut lines = Vec::new();
        for n in 1..=5 {
            let mut line = Line { top: n * 20, ..Line::default() };
            line.push(5, 200, 12, &format!("left line number {n}"));
            if n < 5 { line.push(300, 200, 12, &format!("right line number {n}")); }
            lines.push(line);
        }
        let mut footer = Line { top: 900, ..Line::default() };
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
        assert!(!suspicious("Größe überprüfen. Lösung: __ + __ = ___; x² + y² ≤ 8"));
        assert!(!suspicious("___ | — | — | __"));
    }
}
