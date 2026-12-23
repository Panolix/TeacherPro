use super::pdf::PageText;
use super::Chunk;
use super::FolderMeta;

const CHUNK_SIZE: usize = 1000; // target characters per chunk
const CHUNK_OVERLAP: usize = 150; // overlap between consecutive chunks (in chars)

/// Stored in the SubjectDB `meta` table; bumping it forces a one-time
/// re-index on the next Scan & Import (see `reset_if_index_outdated`).
/// v2: pdf_oxide extraction preserves right-hand/multi-column table text that
/// pdf-extract dropped, so existing indexes need rebuilding.
pub const CHUNKER_VERSION: &str = "chars-1000-150-v2";

/// Split pages into chunks, each tagged with folder metadata.
pub fn chunk_pages(pages: &[PageText], meta: &FolderMeta, source_file: &str) -> Vec<Chunk> {
    let mut chunks: Vec<Chunk> = Vec::new();

    for page in pages {
        for text in split_page(&page.text) {
            let language = detect_language(&text);
            chunks.push(Chunk {
                id: uuid::Uuid::new_v4().to_string(),
                text,
                source_file: source_file.to_string(),
                page: page.page_num,
                subject: meta.subject.clone(),
                grade: meta.grade.clone(),
                topic: meta.topic.clone(),
                language,
            });
        }
    }

    chunks
}

// Expand typographic glyphs for embedding and FTS without guessing whether
// visible hyphens are part of a name (Baden-Württemberg) or a line wrap.
pub(super) fn normalize_glyphs(text: &str) -> std::borrow::Cow<'_, str> {
    if !text.contains(['\u{ad}', 'ﬀ', 'ﬁ', 'ﬂ', 'ﬃ', 'ﬄ', '\u{200b}']) {
        return text.into();
    }
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            'ﬀ' => out.push_str("ff"), 'ﬁ' => out.push_str("fi"), 'ﬂ' => out.push_str("fl"),
            'ﬃ' => out.push_str("ffi"), 'ﬄ' => out.push_str("ffl"),
            '\u{200b}' => (),
            '\u{ad}' => {
                if chars.peek() == Some(&'\r') { chars.next(); }
                if chars.peek() == Some(&'\n') { chars.next(); }
            }
            _ => out.push(ch),
        }
    }
    out.into()
}

// Large, consistently delimited tables need the column names in every
// retrieval result. Leave short tables and ordinary prose on the old path.
fn split_page(text: &str) -> Vec<String> {
    let normalized = normalize_glyphs(text);
    let text = normalized.as_ref();
    if !text.contains(['\t', '|']) || text.chars().count() <= CHUNK_SIZE {
        return split_text(text);
    }
    let lines: Vec<_> = text.lines().collect();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < lines.len() {
        let header = lines[i];
        let delimiter = if header.contains('\t') { '\t' } else { '|' };
        let columns = header.trim_matches('|').matches(delimiter).count();
        if columns == 0 || !header.chars().any(char::is_alphabetic) {
            i += 1;
            continue;
        }
        let mut end = i + 1;
        while end < lines.len() && lines[end].trim_matches('|').matches(delimiter).count() == columns {
            end += 1;
        }
        let header_size = header.chars().count();
        if end - i < 3 || lines[i..end].iter().map(|s| s.chars().count() + 1).sum::<usize>() <= CHUNK_SIZE
            || lines[i+1..end].iter().any(|s| 1 + header_size + s.chars().count() > CHUNK_SIZE) {
            i = end;
            continue;
        }
        let intro = lines[start..i].join("\n");
        if !intro.trim().is_empty() {
            if intro.len() < 20 { out.push(intro); } else { out.extend(split_text(&intro)); }
        }
        let mut group = header.to_owned();
        let mut size = header_size;
        for row in &lines[i+1..end] {
            let extra = row.chars().count() + 1;
            if size + extra > CHUNK_SIZE {
                out.push(group);
                group = header.to_owned();
                size = header_size;
            }
            group.push('\n');
            group.push_str(row);
            size += extra;
        }
        out.push(group);
        start = end;
        i = end;
    }
    if start == 0 { return split_text(text); }
    let rest = lines[start..].join("\n");
    if rest.len() < 20 && !rest.trim().is_empty() { out.push(rest); } else { out.extend(split_text(&rest)); }
    out
}

/// Split one text block into trimmed, non-trivial chunks using the shared
/// knowledge-base chunker (also used when importing Lore units).
pub fn split_text(text: &str) -> Vec<String> {
    chunk_text(text, CHUNK_SIZE, CHUNK_OVERLAP)
        .into_iter()
        .map(|chunk| chunk.trim().to_string())
        .filter(|chunk| chunk.len() >= 20)
        .collect()
}

/// Detect the chunk language (ISO 639-3 code). Defaults to German when the
/// text is too short/ambiguous for reliable detection (app default locale).
pub(crate) fn detect_language(text: &str) -> String {
    whatlang::detect(text)
        .map(|info| info.lang().code().to_string())
        .unwrap_or_else(|| "deu".to_string())
}

/// Split text into overlapping chunks of approximately `size` **characters**.
///
/// Works on chars (not bytes) so multi-byte UTF-8 is handled correctly.
/// Tries to split on paragraph → newline → sentence → word boundaries.
fn chunk_text(text: &str, size: usize, overlap: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let total = chars.len();

    if total <= size {
        return vec![chars.into_iter().collect()];
    }

    let mut chunks: Vec<String> = Vec::new();
    let mut start: usize = 0;

    loop {
        if start >= total {
            break;
        }

        let end = find_split_char(&chars, start, size);
        let chunk: String = chars[start..end].iter().collect();
        chunks.push(chunk);

        if end >= total {
            break;
        }

        // Move start backwards by `overlap` chars, then snap forward to the
        // next word boundary so the overlap does not begin mid-word. The
        // search is capped at `end`: if there is no boundary inside the
        // overlap (for example a long unbroken token), keep the original
        // position instead of jumping past characters that were never
        // emitted into a chunk.
        let next_start = snap_forward_to_word_boundary(&chars, end.saturating_sub(overlap), end);
        if next_start <= start {
            start = end;
        } else {
            start = next_start;
        }
    }

    chunks
}

/// Advance `start` to just after the next run of whitespace before `limit`, so
/// an overlapping chunk begins on a word boundary. Returns `start` unchanged
/// when the overlap contains no whitespace (long unbroken token) or when the
/// only boundary would be past `limit`; never returns more than `limit`.
fn snap_forward_to_word_boundary(chars: &[char], start: usize, limit: usize) -> usize {
    let end = limit.min(chars.len());
    let mut index = start;
    while index < end {
        if chars[index].is_whitespace() {
            let mut next = index + 1;
            // Skip the whole whitespace run so a chunk never starts on the
            // second newline of a paragraph break.
            while next < end && chars[next].is_whitespace() {
                next += 1;
            }
            return next;
        }
        index += 1;
    }
    start
}

/// Find a good split position (as char-index) around `start + max_size`.
/// Prefers paragraph breaks > newlines > sentence ends > word boundaries.
fn find_split_char(chars: &[char], start: usize, max_size: usize) -> usize {
    let total = chars.len();
    let target = start + max_size;
    if target >= total {
        return total;
    }

    let search_start = target.saturating_sub(60);
    let search_end = total.min(target + 20);

    // Search backwards from search_end through the search window

    // 1. Paragraph break: \n\n
    let mut i = search_end;
    while i > search_start + 2 {
        if chars[i - 1] == '\n' && chars[i - 2] == '\n' {
            return i;
        }
        i -= 1;
    }

    // 2. Single newline
    let mut i = search_end;
    while i > search_start + 1 {
        if chars[i - 1] == '\n' {
            return i;
        }
        i -= 1;
    }

    // 3. Sentence end (. ! ?)
    let mut i = search_end;
    while i > search_start + 1 {
        if chars[i - 1] == '.' || chars[i - 1] == '!' || chars[i - 1] == '?' {
            return i;
        }
        i -= 1;
    }

    // 4. Space (word boundary)
    let mut i = search_end;
    while i > search_start + 1 {
        if chars[i - 1] == ' ' {
            return i;
        }
        i -= 1;
    }

    // 5. Exact cut
    target.min(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_and_whole_rows_remain_citable_on_their_physical_page() {
        let rows: Vec<_> = (1..100).map(|n| format!("Ort {n}\tHauptstadt {n}\tSprache {n}")).collect();
        let header = "Land\tStadt\tSprache";
        let text = format!("{header}\n{}", rows.join("\n"));
        let chunks = chunk_pages(&[PageText { page_num: 17, text }], &FolderMeta {
            subject: "Geografie".into(), grade: "7".into(), topic: "Europa".into(),
        }, "Übung.pdf");
        assert!(chunks.len() > 1);
        assert!(chunks.iter().all(|c| c.page == 17 && c.text.starts_with(header) && c.text.chars().count() <= CHUNK_SIZE));
        assert_eq!(chunks.iter().flat_map(|c| c.text.lines().skip(1)).collect::<Vec<_>>(), rows);
    }

    #[test]
    fn repairs_discretionary_hyphens_and_ligatures_only() {
        assert_eq!(normalize_glyphs("Über\u{ad}\nprüfung oﬃce Pﬂanze Baden-Württemberg"), "Überprüfung office Pflanze Baden-Württemberg");
        let ordinary = "Staats- und Regierungschefs in Baden-Württemberg.".repeat(80);
        assert_eq!(split_page(&ordinary), split_text(&ordinary));
    }

    #[test]
    fn test_short_text() {
        let text = "Kurzer Text.";
        let chunks = chunk_text(text, 500, 100);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0], "Kurzer Text.");
    }

    #[test]
    fn test_long_text_splits() {
        let text = "a".repeat(1200);
        let chunks = chunk_text(&text, 500, 100);
        assert!(chunks.len() >= 2);
    }

    #[test]
    fn test_utf8_special_chars() {
        // Contains multi-byte UTF-8: ’ → U+2019 (3 bytes), ä → U+00E4 (2 bytes)
        let text = "Grammatik  [Das Passiv in allen Zeiten]\n\n© englischtipps.com\n\nDas ist ’ein Test’ mit ä, ö, ü und ß."
            .repeat(10);
        let chunks = chunk_text(&text, 100, 20);
        assert!(!chunks.is_empty());
        // Should not panic (this was the crashing case)
        for chunk in &chunks {
            assert!(!chunk.is_empty());
        }
    }

    #[test]
    fn test_split_on_paragraph() {
        let text = "Absatz eins.\n\nAbsatz zwei.\n\nAbsatz drei.\n\nAbsatz vier.\n\nAbsatz fünf.";
        let chunks = chunk_text(text, 30, 5);
        for chunk in &chunks {
            if chunk.len() > 3 {
                assert!(!chunk.starts_with('\n'), "Chunk starts with newline");
            }
        }
    }

    #[test]
    fn test_detect_language_fallback_uses_iso_639_3() {
        assert_eq!(detect_language("12345"), "deu");
    }

    #[test]
    fn test_find_split_char_uses_lookahead_window() {
        let text = format!("{} sentence ends here. {}", "a".repeat(95), "b".repeat(40));
        let chars: Vec<char> = text.chars().collect();
        let split = find_split_char(&chars, 0, 100);
        // The period sits within target + 20 (at index 114), so lookahead should split right after it.
        assert_eq!(chars[split - 1], '.');
        assert!(split > 100 && split <= 120);
    }

    #[test]
    fn test_overlap_snaps_to_a_word_boundary() {
        let text = format!("{} {}", "x".repeat(90), "y".repeat(90));
        let chunks = chunk_text(&text, 100, 20);
        assert!(chunks.len() >= 2);
        assert!(
            chunks[1].starts_with('y'),
            "overlap should start at the next word"
        );
    }

    #[test]
    fn test_word_boundary_snap_never_skips_past_the_split() {
        let chars: Vec<char> = "a".repeat(50).chars().collect();
        // No whitespace in the overlap: keep the original position.
        assert_eq!(snap_forward_to_word_boundary(&chars, 10, 30), 10);

        let mut with_space: Vec<char> = "a".repeat(50).chars().collect();
        with_space[20] = ' ';
        assert_eq!(snap_forward_to_word_boundary(&with_space, 10, 30), 21);
        // Whitespace at the last included position yields the split boundary;
        // one position earlier it is outside the overlap and is ignored.
        assert_eq!(snap_forward_to_word_boundary(&with_space, 10, 21), 21);
        assert_eq!(snap_forward_to_word_boundary(&with_space, 10, 20), 10);

        let mut paragraph_break: Vec<char> = "a".repeat(50).chars().collect();
        paragraph_break[20] = '\n';
        paragraph_break[21] = '\n';
        assert_eq!(snap_forward_to_word_boundary(&paragraph_break, 10, 30), 22);
    }
}
