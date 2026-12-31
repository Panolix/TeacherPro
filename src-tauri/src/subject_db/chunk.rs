use super::pdf::PageText;
use super::Chunk;
use super::FolderMeta;

const CHUNK_SIZE: usize = 1000; // target characters per chunk
const CHUNK_OVERLAP: usize = 150; // overlap between consecutive chunks (in chars)

/// Stored in the SubjectDB `meta` table; bumping it forces a one-time
/// re-index on the next Scan & Import (see `reset_if_index_outdated`).
/// v3: Lore/FolioScan parity — German `| am ` pipe guard, fused function-word
/// repair, context-enriched embeddings, FTS metadata indexing, and role/kind
/// metadata columns.
pub const CHUNKER_VERSION: &str = "chars-1000-150-v3";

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

// Expand typographic glyphs and strip control/PUA junk for embedding and FTS
// without guessing whether visible hyphens are part of a name
// (Baden-Württemberg) or a line wrap.
pub(super) fn normalize_glyphs(text: &str) -> std::borrow::Cow<'_, str> {
    let needs = text.chars().any(|ch| {
        matches!(
            ch,
            '\u{00}'..='\u{08}'
                | '\u{0b}'
                | '\u{0e}'..='\u{1f}'
                | '\u{ad}'
                | '\u{200b}'
                | '\u{2010}'
                | '\u{2011}'
                | '\u{2212}'
                | '\u{e000}'..='\u{f8ff}'
                | 'ﬀ'
                | 'ﬁ'
                | 'ﬂ'
                | 'ﬃ'
                | 'ﬄ'
                | 'ﬅ'
                | 'ﬆ'
        )
    });
    if !needs {
        return text.into();
    }
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut prev: Option<char> = None;
    while let Some(ch) = chars.next() {
        match ch {
            'ﬀ' => {
                out.push_str("ff");
                prev = Some('f');
            }
            'ﬁ' => {
                out.push_str("fi");
                prev = Some('i');
            }
            'ﬂ' => {
                out.push_str("fl");
                prev = Some('l');
            }
            'ﬃ' => {
                out.push_str("ffi");
                prev = Some('i');
            }
            'ﬄ' => {
                out.push_str("ffl");
                prev = Some('l');
            }
            'ﬅ' | 'ﬆ' => {
                out.push_str("st");
                prev = Some('t');
            }
            '\u{2010}' | '\u{2011}' => {
                out.push('-');
                prev = Some('-');
            }
            '\u{2212}' => {
                // Only convert U+2212 (minus sign) to ASCII hyphen when it ends
                // a wrapped word right before a line break, preserving inline
                // math/unit minus signs ("x − y = −5").
                let follows_letter = prev.is_some_and(char::is_alphabetic);
                let mut look = chars.clone();
                while matches!(look.peek(), Some(' ' | '\t')) {
                    look.next();
                }
                let before_break = matches!(look.peek(), Some('\r' | '\n'));
                let mapped = if follows_letter && before_break { '-' } else { '\u{2212}' };
                out.push(mapped);
                prev = Some(mapped);
            }
            '\u{200b}' => (),
            '\u{00}'..='\u{08}' | '\u{0b}' | '\u{0e}'..='\u{1f}' | '\u{e000}'..='\u{f8ff}' => {
                if !out.ends_with([' ', '\n', '\t']) && !out.is_empty() {
                    out.push(' ');
                    prev = Some(' ');
                }
            }
            '\u{ad}' => {
                if chars.peek() == Some(&'\r') {
                    chars.next();
                }
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
            }
            _ => {
                out.push(ch);
                prev = Some(ch);
            }
        }
    }
    out.into()
}

fn is_spelled_page_number_footer(line: &str) -> bool {
    let trimmed = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if trimmed.is_empty() || trimmed.len() > 64 {
        return false;
    }
    let mut parts = trimmed.splitn(2, ' ');
    let Some(num) = parts.next() else {
        return false;
    };
    let Some(words) = parts.next() else {
        return false;
    };
    if num.is_empty() || num.len() > 4 || !num.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let lower = words.to_ascii_lowercase();
    let has_number_word = ["hundred", "ty", "teen", "hundert", "zig"]
        .iter()
        .any(|w| lower.contains(w));
    if !has_number_word {
        return false;
    }
    lower.split([' ', '-']).all(|tok| {
        matches!(
            tok,
            "and"
                | "und"
                | "zero"
                | "one"
                | "two"
                | "three"
                | "four"
                | "five"
                | "six"
                | "seven"
                | "eight"
                | "nine"
                | "ten"
                | "eleven"
                | "twelve"
                | "thirteen"
                | "fourteen"
                | "fifteen"
                | "sixteen"
                | "seventeen"
                | "eighteen"
                | "nineteen"
                | "twenty"
                | "thirty"
                | "forty"
                | "fifty"
                | "sixty"
                | "seventy"
                | "eighty"
                | "ninety"
                | "hundred"
                | "ein"
                | "eins"
                | "zwei"
                | "drei"
                | "vier"
                | "fünf"
                | "sechs"
                | "sieben"
                | "acht"
                | "neun"
                | "zehn"
                | "elf"
                | "zwölf"
                | "zwanzig"
                | "dreißig"
                | "vierzig"
                | "fünfzig"
                | "sechzig"
                | "siebzig"
                | "achtzig"
                | "neunzig"
                | "hundert"
        ) || tok.ends_with("hundert")
            || tok.ends_with("zig")
            || tok.ends_with("ßig")
    })
}

fn fix_ordinal_date_spacing(line: &str) -> String {
    if !line.contains('.') {
        return line.to_string();
    }
    const MONTHS: [&str; 13] = [
        "Januar",
        "Februar",
        "März",
        "Maerz",
        "April",
        "Mai",
        "Juni",
        "Juli",
        "August",
        "September",
        "Oktober",
        "November",
        "Dezember",
    ];
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(dot) = rest.find('.') {
        let before = &rest[..dot];
        let after = &rest[dot + 1..];
        let digits_len = before
            .bytes()
            .rev()
            .take_while(|b| b.is_ascii_digit())
            .count();
        let is_day = (1..=2).contains(&digits_len)
            && (before.len() == digits_len
                || !before.as_bytes()[before.len() - digits_len - 1].is_ascii_alphanumeric());
        let is_month = MONTHS.iter().any(|m| {
            after.strip_prefix(m).is_some_and(|tail| {
                tail.chars()
                    .next()
                    .is_none_or(|c| !c.is_alphanumeric())
            })
        });
        out.push_str(before);
        out.push('.');
        if is_day && is_month {
            out.push(' ');
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

fn has_ipa_bracket(line: &str) -> bool {
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        let after = &rest[open + 1..];
        if let Some(close) = after.find(']') {
            let len = after[..close].chars().count();
            if (2..=40).contains(&len) {
                return true;
            }
            rest = &after[close + 1..];
        } else {
            break;
        }
    }
    false
}

fn is_pipe_verb(word: &str) -> bool {
    matches!(
        word,
        "am" | "was"
            | "were"
            | "have"
            | "had"
            | "will"
            | "would"
            | "can"
            | "could"
            | "shall"
            | "should"
            | "shouldn't"
            | "shouldn’t"
            | "couldn't"
            | "couldn’t"
            | "wouldn't"
            | "wouldn’t"
            | "won't"
            | "won’t"
            | "can't"
            | "can’t"
            | "don't"
            | "don’t"
            | "didn't"
            | "didn’t"
            | "haven't"
            | "haven’t"
            | "do"
            | "did"
            | "know"
            | "knew"
            | "think"
            | "thought"
            | "want"
            | "wanted"
            | "wonder"
            | "wondered"
            | "ask"
            | "asked"
            | "like"
            | "liked"
            | "love"
            | "loved"
            | "enjoy"
            | "hate"
            | "need"
            | "needed"
            | "feel"
            | "felt"
            | "hope"
            | "hoped"
            | "mean"
            | "meant"
            | "believe"
            | "wish"
            | "guess"
            | "suppose"
            | "remember"
            | "used"
            | "got"
            | "went"
            | "saw"
            | "made"
            | "said"
            | "told"
            | "arrived"
            | "study"
            | "studied"
            | "speak"
            | "spoke"
            | "live"
            | "lived"
            | "read"
            | "write"
            | "wrote"
            | "learn"
            | "learned"
            | "play"
            | "played"
            | "work"
            | "worked"
            | "watch"
            | "watched"
            | "use"
            | "listen"
            | "start"
            | "finish"
            | "try"
            | "help"
            | "meet"
            | "see"
            | "hear"
            | "call"
            | "talk"
            | "visit"
            | "just"
            | "really"
            | "always"
            | "never"
            | "also"
            | "still"
            | "often"
            | "only"
    )
}

fn is_pipe_contraction(tail: &str) -> bool {
    let Some(rest) = tail.strip_prefix('\'').or_else(|| tail.strip_prefix('’')) else {
        return false;
    };
    ["m", "ve", "ll", "d"].iter().any(|suffix| {
        rest.strip_prefix(suffix).is_some_and(|after| {
            after
                .chars()
                .next()
                .is_none_or(|c| !c.is_alphanumeric() && c != '_')
        })
    })
}

/// Build the model input for document embeddings, keeping metadata outside
/// `chunks.text` so FTS5 and displayed snippets remain verbatim.
pub(crate) fn embedding_input(title: &str, context: &str, text: &str) -> String {
    let title = title.trim();
    let context = context.trim();
    match (!title.is_empty(), !context.is_empty()) {
        (true, true) => format!("{title}\n{context}\n{text}"),
        (true, false) => format!("{title}\n{text}"),
        (false, true) => format!("{context}\n{text}"),
        (false, false) => text.to_string(),
    }
}

/// Normalize a source filename into a readable document title for embeddings
/// and reranker inputs (e.g. `"Unit_4-Passiv.pdf"` → `"Unit 4-Passiv"`).
pub(crate) fn display_title_from_source(source_file: &str) -> String {
    let stem = std::path::Path::new(source_file)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(source_file);
    let cleaned = stem.replace('_', " ");
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        source_file.trim().to_string()
    } else {
        trimmed.to_string()
    }
}

const FUSED_FUNCTION_WORDS: &[&str] = &[
    // German (longest variants first where one is a prefix of another).
    "Während", "Einen", "Einem", "Einer", "Über", "Unter", "Wenn", "Weil", "Aber", "Oder", "Und",
    "Für", "Der", "Die", "Das", "Den", "Dem", "Des", "Eine", "Ein", "Am", "An", "Auf", "Aus",
    "Bei", "Beim", "Im", "In", "Mit", "Nach", "Von", "Vom", "Zu", "Zum", "Zur", "Vor",
    // English.
    "Because", "Their", "These", "Those", "Which", "While", "Where", "About", "Should", "Would",
    "Could", "From", "Into", "When", "With", "This", "That", "They", "Your", "Have", "Were",
    "Will", "What", "And", "But", "For", "Not", "Our", "The", "You", "Are", "Was", "Can", "Her",
    "His", "Its",
];

const FUSED_BRAND_ALLOWLIST: &[&str] = &[
    "InDesign", "InCopy", "InVision", "InShot", "InBev", "YouTube", "YouTrack", "Youku",
];

fn is_separator_boundary(previous: Option<char>) -> bool {
    match previous {
        None => true,
        Some(ch) if ch.is_alphanumeric() => false,
        Some('/' | '.' | '_' | '@' | '=' | '&' | '?' | '#' | '-') => false,
        Some(_) => true,
    }
}

/// Split OCR/layout-glued function words (`DerKoreakrieg` → `Der Koreakrieg`,
/// `DieFDJ` → `Die FDJ`, `OderNeiße` → `Oder-Neiße`) while preserving URLs,
/// file paths, ordinary compounds, and allowlisted brand names.
pub(super) fn normalize_fused_function_words(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() + 8);
    let mut index = 0;
    while index < chars.len() {
        if !chars[index].is_alphanumeric() {
            out.push(chars[index]);
            index += 1;
            continue;
        }
        let start = index;
        while index < chars.len() && chars[index].is_alphanumeric() {
            index += 1;
        }
        let word: String = chars[start..index].iter().collect();
        let previous = start.checked_sub(1).map(|pos| chars[pos]);
        if !is_separator_boundary(previous) || FUSED_BRAND_ALLOWLIST.contains(&word.as_str()) {
            out.push_str(&word);
            continue;
        }
        let mut split = None;
        for prefix in FUSED_FUNCTION_WORDS {
            let Some(rest) = word.strip_prefix(prefix) else {
                continue;
            };
            if rest.chars().next().is_some_and(char::is_uppercase)
                && rest.chars().count() >= 3
            {
                split = Some((*prefix, rest));
                break;
            }
        }
        match split {
            Some((prefix, rest)) => {
                out.push_str(prefix);
                out.push(if word == "OderNeiße" { '-' } else { ' ' });
                out.push_str(rest);
            }
            None => out.push_str(&word),
        }
    }
    out
}

/// True for isolated page-number / footer-only fragments (<15 tokens).
pub(super) fn is_footer_only_text(text: &str) -> bool {
    let words: Vec<String> = text
        .split(|ch: char| ch.is_whitespace() || ch == '-')
        .filter(|part| !part.is_empty())
        .map(str::to_lowercase)
        .collect();
    if words.is_empty() || words.len() > 8 {
        return false;
    }
    const NUM_WORDS: &[&str] = &[
        "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
        "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
        "hundred", "and",
    ];
    let has_number_word = words.iter().any(|w| {
        w.contains("hundred") || w.ends_with("ty") || w.ends_with("teen") || w.contains("hundert")
    });
    let all_footer_tokens = words.iter().all(|w| {
        w.chars().all(|c| c.is_ascii_digit())
            || NUM_WORDS.contains(&w.as_str())
            || (w.contains("hundert") && w.chars().all(|c| c.is_alphabetic()))
    });
    all_footer_tokens && (has_number_word || words.len() == 1)
}

/// Check whether a line segment starting right after `|` is a German
/// separator pattern like `"Text | am Montag"` (FolioScan `697ec19`).
fn is_german_am_pipe(before: &str, after: &str) -> bool {
    let Some(before_trimmed) = before.strip_suffix([' ', '\t']) else {
        return false;
    };
    let prev_word_char = before_trimmed
        .trim_end_matches([' ', '\t'])
        .chars()
        .next_back();
    if !prev_word_char.is_some_and(char::is_alphanumeric) {
        return false;
    }
    let after_ws = after.trim_start_matches([' ', '\t']);
    if after_ws.len() == after.len() {
        return false;
    }
    let Some(rest) = after_ws.strip_prefix("am") else {
        return false;
    };
    let rest_after_ws = rest.trim_start_matches([' ', '\t']);
    if rest_after_ws.len() == rest.len() {
        return false;
    }
    rest_after_ws
        .chars()
        .next()
        .is_some_and(|c| c.is_uppercase())
}

fn fix_ocr_pipe_pronoun(line: &str) -> String {
    if !line.contains('|') {
        return line.to_string();
    }
    let stripped = line.trim_start();
    if (stripped.starts_with("| ") && line.matches('|').count() >= 2 && stripped.trim_end().ends_with('|'))
        || has_ipa_bracket(line)
    {
        return line.to_string();
    }
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut idx = 0;
    while idx < bytes.len() {
        let ch = line[idx..].chars().next().unwrap();
        let next_idx = idx + ch.len_utf8();
        if ch == '|' {
            let before = &line[..idx];
            let prev_ok = idx == 0
                || before
                    .chars()
                    .next_back()
                    .is_some_and(|c| c.is_whitespace() || matches!(c, '(' | '"' | '\'' | '“' | '‘'));
            let tail = &line[next_idx..];
            let after_ws = tail.trim_start_matches([' ', '\t']);
            let has_ws = after_ws.len() < tail.len();
            let word = after_ws
                .split(|c: char| !(c.is_alphanumeric() || c == '\'' || c == '’'))
                .next()
                .unwrap_or("");
            if prev_ok
                && !is_german_am_pipe(before, tail)
                && (is_pipe_contraction(tail) || (has_ws && is_pipe_verb(word)))
            {
                out.push('I');
                idx = next_idx;
                continue;
            }
        }
        out.push(ch);
        idx = next_idx;
    }
    out
}

fn collapse_repeated_table_cells(line: &str) -> String {
    let delimiter = if line.contains('\t') {
        '\t'
    } else if line.matches('|').count() >= 2 {
        '|'
    } else {
        return line.to_string();
    };
    let mut prev_norm: Option<String> = None;
    let mut changed = false;
    let cells: Vec<String> = line
        .split(delimiter)
        .map(|cell| {
            let norm = cell.split_whitespace().collect::<Vec<_>>().join(" ");
            if norm.chars().count() >= 16 && prev_norm.as_deref() == Some(norm.as_str()) {
                changed = true;
                String::new()
            } else {
                prev_norm = Some(norm);
                cell.to_string()
            }
        })
        .collect();
    if !changed {
        return line.to_string();
    }
    cells.join(if delimiter == '\t' { "\t" } else { "|" })
}

fn clean_page_text(text: &str) -> String {
    let normalized = normalize_glyphs(text);
    normalized
        .lines()
        .filter(|line| !is_spelled_page_number_footer(line))
        .map(|line| {
            let line = fix_ordinal_date_spacing(line);
            let line = fix_ocr_pipe_pronoun(&line);
            let line = normalize_fused_function_words(&line);
            collapse_repeated_table_cells(&line)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// Large, consistently delimited tables need the column names in every
// retrieval result. Leave short tables and ordinary prose on the old path.
pub(super) fn split_page(text: &str) -> Vec<String> {
    let cleaned = clean_page_text(text);
    let text = cleaned.as_str();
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
        let count_cols = |line: &str| {
            let trimmed = if delimiter == '|' { line.trim() } else { line };
            trimmed.trim_matches('|').matches(delimiter).count()
        };
        let columns = count_cols(header);
        if columns == 0 || !header.chars().any(char::is_alphabetic) {
            i += 1;
            continue;
        }
        let mut end = i + 1;
        while end < lines.len() && count_cols(lines[end]) == columns {
            end += 1;
        }
        // Preserve Markdown pipe table separator rows (`| --- | --- |`) in the
        // repeated header of every sub-chunk so chunks remain valid tables.
        let is_md_separator = delimiter == '|'
            && end > i + 1
            && lines[i + 1]
                .trim()
                .trim_matches('|')
                .split('|')
                .all(|cell| {
                    let c = cell.trim();
                    !c.is_empty()
                        && c.chars().all(|ch| matches!(ch, '-' | ':'))
                        && c.contains('-')
                });
        let header_lines_end = if is_md_separator { i + 2 } else { i + 1 };
        let table_header = if is_md_separator {
            format!("{}\n{}", lines[i], lines[i + 1])
        } else {
            header.to_owned()
        };
        let header_size = table_header.chars().count();
        let min_table_lines = if is_md_separator { 4 } else { 3 };
        if end - i < min_table_lines
            || lines[i..end].iter().map(|s| s.chars().count() + 1).sum::<usize>() <= CHUNK_SIZE
            || lines[header_lines_end..end]
                .iter()
                .any(|s| 1 + header_size + s.chars().count() > CHUNK_SIZE)
        {
            i = end;
            continue;
        }
        let intro = lines[start..i].join("\n");
        if !intro.trim().is_empty() {
            if intro.len() < 20 { out.push(intro); } else { out.extend(split_text(&intro)); }
        }
        let mut group = table_header.clone();
        let mut size = header_size;
        for row in &lines[header_lines_end..end] {
            let extra = row.chars().count() + 1;
            if size + extra > CHUNK_SIZE {
                out.push(group);
                group = table_header.clone();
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
    split_text_min_chars(text, 20)
}

/// Variant for structured Lore units: uses character count with a lower floor
/// so concise headings/prompts (e.g. "Unit 4: Vocabulary", 18 chars) are kept.
pub(super) fn split_lore_text(text: &str) -> Vec<String> {
    split_text_min_chars(text, 12)
}

fn split_text_min_chars(text: &str, min_chars: usize) -> Vec<String> {
    chunk_text(text, CHUNK_SIZE, CHUNK_OVERLAP)
        .into_iter()
        .map(|chunk| chunk.trim().to_string())
        .filter(|chunk| chunk.chars().count() >= min_chars)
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

        // Markdown pipe tables must repeat both the header row and separator row.
        let md_header = "| Jahr | Ereignis | Beschreibung |";
        let md_sep = "| --- | --- | --- |";
        let md_rows: Vec<String> = (1..=35)
            .map(|n| format!("| 19{n:02} | Ereignis {n} | Dies ist ein ausführlicher Tabelleninhalt für Zeile {n}. |"))
            .collect();
        let md_page = std::iter::once(md_header.to_string())
            .chain(std::iter::once(md_sep.to_string()))
            .chain(md_rows.iter().cloned())
            .collect::<Vec<_>>()
            .join("\n");
        let md_chunks = split_page(&md_page);
        let expected_prefix = format!("{md_header}\n{md_sep}");
        assert!(md_chunks.len() > 1);
        assert!(md_chunks.iter().all(|c| c.starts_with(&expected_prefix) && c.chars().count() <= CHUNK_SIZE));
        assert_eq!(
            md_chunks.iter().flat_map(|c| c.lines().skip(2)).collect::<Vec<_>>(),
            md_rows.iter().map(String::as_str).collect::<Vec<_>>()
        );
    }

    #[test]
    fn repairs_discretionary_hyphens_and_ligatures_only() {
        assert_eq!(normalize_glyphs("Über\u{ad}\nprüfung oﬃce Pﬂanze Baden-Württemberg"), "Überprüfung office Pflanze Baden-Württemberg");
        assert_eq!(normalize_glyphs("ﬁrst ﬂow ﬆop 1\u{2011}2 \u{07}\u{e101}ok"), "first flow stop 1-2 ok");
        assert_eq!(normalize_glyphs("x \u{2212} y = \u{2212}5 (\u{2212}10 °C)"), "x \u{2212} y = \u{2212}5 (\u{2212}10 °C)");
        assert_eq!(normalize_glyphs("Temp\u{2212}\neratur"), "Temp-\neratur");
        let ordinary = "Staats- und Regierungschefs in Baden-Württemberg.".repeat(80);
        assert_eq!(split_page(&ordinary), split_text(&ordinary));
    }

    #[test]
    fn cleans_pipe_pronouns_dates_footers_and_duplicate_table_cells() {
        assert_eq!(
            clean_page_text("Sydney is great and | love it."),
            "Sydney is great and I love it."
        );
        assert_eq!(clean_page_text("|'m ready."), "I'm ready.");
        assert_eq!(clean_page_text("Now |'ve seen it."), "Now I've seen it.");
        assert_eq!(clean_page_text("Yes, |\u{2019}ll go."), "Yes, I\u{2019}ll go.");
        assert_eq!(clean_page_text("|'d prefer tea."), "I'd prefer tea.");
        assert_eq!(clean_page_text("a|'m |'more Hund | dog"), "a|'m |'more Hund | dog");
        let table = "| | have | a note |";
        assert_eq!(clean_page_text(table), table);
        let ipa = "breakfast ['brekfast] Frühstück | have breakfast frühstücken";
        assert_eq!(clean_page_text(ipa), ipa);
        assert_eq!(clean_page_text("Am 17.Juli 1945"), "Am 17. Juli 1945");
        assert_eq!(
            clean_page_text("122 one hundred and twenty-two\nReal body paragraph."),
            "Real body paragraph."
        );
        assert_eq!(
            clean_page_text("Alpha\tLong repeated merged cell text\tLong repeated merged cell text\tBeta"),
            "Alpha\tLong repeated merged cell text\t\tBeta"
        );
        // German separator pipes before `am <Capitalized>` must stay intact.
        assert_eq!(
            clean_page_text("Text | am Montag"),
            "Text | am Montag"
        );
        assert_eq!(
            clean_page_text("Konzert | am Übermorgen und | am happy"),
            "Konzert | am Übermorgen und I am happy"
        );
        assert_eq!(clean_page_text("| am ready"), "I am ready");
    }

    #[test]
    fn splits_fused_function_words_without_touching_brands_or_urls() {
        assert_eq!(
            normalize_fused_function_words("DerKoreakrieg und DieFDJ an der OderNeiße"),
            "Der Koreakrieg und Die FDJ an der Oder-Neiße"
        );
        assert_eq!(
            normalize_fused_function_words("TheUnitedStates in YouTube und InDesign"),
            "The UnitedStates in YouTube und InDesign"
        );
        assert_eq!(
            normalize_fused_function_words("https://example.com/ThePage path/DerTest"),
            "https://example.com/ThePage path/DerTest"
        );
        assert!(is_footer_only_text("122"));
        assert!(is_footer_only_text("122 one hundred and twenty-two"));
        assert!(!is_footer_only_text("122 students visited Berlin yesterday"));
    }

    #[test]
    fn embedding_input_combines_title_context_and_text_cleanly() {
        assert_eq!(
            embedding_input("History 9", "Cold War · Berlin", "The wall fell."),
            "History 9\nCold War · Berlin\nThe wall fell."
        );
        assert_eq!(
            embedding_input("History 9", "", "The wall fell."),
            "History 9\nThe wall fell."
        );
        assert_eq!(embedding_input("", "", "The wall fell."), "The wall fell.");
        assert_eq!(display_title_from_source("Unit_4-Passiv.pdf"), "Unit 4-Passiv");
    }

    #[test]
    fn canonical_textclean_fixture() {
        let raw = include_str!("../../tests/fixtures/textclean_cases.json");
        let data: serde_json::Value = serde_json::from_str(raw).unwrap();
        for case in data["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let input = case["input"].as_str().unwrap();
            let expected = case["expected_teacherpro"]
                .as_str()
                .or_else(|| case["expected_dehyp"].as_str())
                .unwrap();
            assert_eq!(clean_page_text(input), expected, "case {name}");
        }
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
