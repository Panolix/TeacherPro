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
        for text in split_text(&page.text) {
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
