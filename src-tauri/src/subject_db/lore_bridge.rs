//! Optional read-only bridge to Lore's CLI (`lore --vault <dir> ... --json`).
//!
//! Queries Lore directly without duplicating embeddings in TeacherPro's SQLite:
//! - Preserves chapters, sections, printed pages, exercise/solution cross-links,
//!   spread-grouped page ranges, figures/tables, and AI-rescue provenance.
//! - Spawns short-lived read-only processes with strict timeouts and bounded
//!   output (no background daemons, no shell injection, no zombie processes).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const SEARCH_TIMEOUT: Duration = Duration::from_secs(15);
const EXERCISE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024;
const MAX_LINKED_EXERCISES: usize = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBridgeStatus {
    pub available: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub vault_valid: bool,
    pub vault_path: Option<String>,
    pub book_count: Option<usize>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBridgeBook {
    pub slug: String,
    pub title: String,
    pub subject: Option<String>,
    pub grades: Vec<String>,
    pub page_count: Option<u64>,
    pub unit_count: Option<u64>,
    pub material_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBridgeSolution {
    pub chunk_id: Option<String>,
    pub pages: String,
    pub printed_pages: Option<String>,
    pub text: String,
    pub verbatim: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBridgeHit {
    pub chunk_id: String,
    pub book_slug: String,
    pub book_title: String,
    pub chapter: Option<String>,
    pub section: Option<String>,
    pub pages: String,
    pub spread_pages: Option<String>,
    pub printed_pages: Option<String>,
    pub kind: String,
    pub exercise_label: Option<String>,
    pub text: String,
    pub score: f64,
    pub dense_score: Option<f32>,
    pub verbatim: bool,
    pub has_media: bool,
    pub media_summary: Option<String>,
    pub linked_solution: Option<LoreBridgeSolution>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoreBridgeSearchResult {
    pub query: String,
    pub mode: String,
    pub count: usize,
    pub results: Vec<LoreBridgeHit>,
    pub citation_rule: Option<String>,
}

fn candidate_binary_paths(override_path: Option<&str>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(raw) = override_path.map(str::trim).filter(|s| !s.is_empty()) {
        out.push(PathBuf::from(raw));
        return out;
    }
    let exe_name = if cfg!(windows) { "lore.exe" } else { "lore" };
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            out.push(dir.join(exe_name));
        }
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home = PathBuf::from(home);
        out.push(home.join(".cargo").join("bin").join(exe_name));
        out.push(home.join(".local").join("bin").join(exe_name));
    }
    if cfg!(target_os = "macos") {
        out.push(PathBuf::from("/Applications/Lore.app/Contents/MacOS/lore"));
        out.push(PathBuf::from("/opt/homebrew/bin/lore"));
        out.push(PathBuf::from("/usr/local/bin/lore"));
    } else if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let local = PathBuf::from(local);
            out.push(local.join("Programs").join("Lore").join("lore.exe"));
            out.push(local.join("Lore").join("lore.exe"));
        }
    } else {
        out.push(PathBuf::from("/usr/local/bin/lore"));
        out.push(PathBuf::from("/usr/bin/lore"));
    }
    out
}

/// Locate an executable Lore CLI binary without invoking a shell.
pub fn discover_lore_binary(override_path: Option<&str>) -> Option<PathBuf> {
    candidate_binary_paths(override_path)
        .into_iter()
        .find(|p| p.is_file())
}

/// Validate that `vault_dir` looks like a real Lore vault directory.
pub fn validate_lore_vault(vault_dir: &str) -> Result<PathBuf, String> {
    let trimmed = vault_dir.trim();
    if trimmed.is_empty() {
        return Err("Lore vault path is empty.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_dir() {
        return Err(format!("Lore vault folder not found: {}", path.display()));
    }
    if !path.join("vault.json").is_file() && !path.join("books").is_dir() {
        return Err("Selected folder is not a Lore vault (missing vault.json or books/).".to_string());
    }
    Ok(path)
}

fn new_lore_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn read_bounded<R: Read + Send + 'static>(mut reader: R, limit: usize) -> thread::JoinHandle<Result<Vec<u8>, String>> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            let n = reader.read(&mut chunk).map_err(|e| format!("Failed reading Lore output: {e}"))?;
            if n == 0 {
                break;
            }
            if buf.len().saturating_add(n) > limit {
                return Err(format!("Lore output exceeded {limit} bytes limit."));
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        Ok(buf)
    })
}

/// Run `lore` with strict timeout, bounded stdout/stderr, and kill-on-timeout.
fn run_lore(bin: &Path, args: &[String], timeout: Duration) -> Result<String, String> {
    let mut child = new_lore_command(bin)
        .args(args)
        .spawn()
        .map_err(|e| format!("Failed to start Lore CLI ({}): {e}", bin.display()))?;

    let stdout = child.stdout.take().ok_or("Failed to capture Lore stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to capture Lore stderr")?;
    let out_handle = read_bounded(stdout, MAX_OUTPUT_BYTES);
    let err_handle = read_bounded(stderr, 256 * 1024);

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "Lore command timed out after {}s.",
                        timeout.as_secs()
                    ));
                }
                thread::sleep(Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Failed waiting for Lore CLI: {e}"));
            }
        }
    };

    let out_bytes = out_handle
        .join()
        .map_err(|_| "Lore stdout reader panicked".to_string())??;
    let err_bytes = err_handle
        .join()
        .map_err(|_| "Lore stderr reader panicked".to_string())??;

    if !status.success() {
        let stderr_text = String::from_utf8_lossy(&err_bytes).trim().to_string();
        let detail = if stderr_text.is_empty() {
            format!("exit code {:?}", status.code())
        } else {
            stderr_text.chars().take(400).collect()
        };
        return Err(format!("Lore CLI error: {detail}"));
    }

    String::from_utf8(out_bytes).map_err(|e| format!("Lore output was not valid UTF-8: {e}"))
}

fn parse_page_bounds(pages: &str) -> Option<(u32, u32)> {
    let mut parts = pages.trim().split(['-', '–', '—']);
    let first_str = parts.next()?.trim();
    let start: u32 = first_str
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .parse()
        .ok()?;
    let end = parts
        .next()
        .and_then(|s| {
            s.trim()
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u32>()
                .ok()
        })
        .unwrap_or(start);
    Some((start.min(end), start.max(end)))
}

type SpreadBuckets = BTreeMap<(String, String), Vec<(u32, u32, usize)>>;

/// Group adjacent hits from the same `(book_slug, section)` into spread labels
/// such as `"42-43"` so multi-page textbook explanations read naturally.
fn compute_spread_labels(hits: &mut [LoreBridgeHit]) {
    let mut buckets: SpreadBuckets = BTreeMap::new();
    for (idx, hit) in hits.iter().enumerate() {
        let Some((s, e)) = parse_page_bounds(&hit.pages) else {
            continue;
        };
        let sec = hit
            .section
            .as_deref()
            .or(hit.chapter.as_deref())
            .unwrap_or("")
            .trim()
            .to_lowercase();
        if sec.is_empty() {
            continue;
        }
        buckets
            .entry((hit.book_slug.clone(), sec))
            .or_default()
            .push((s, e, idx));
    }
    for (_key, mut items) in buckets {
        if items.len() < 2 {
            continue;
        }
        items.sort_by_key(|&(s, e, _)| (s, e));
        let mut group: Vec<(u32, u32, usize)> = Vec::new();
        let flush = |group: &mut Vec<(u32, u32, usize)>, hits: &mut [LoreBridgeHit]| {
            if group.len() >= 2 {
                let start = group.iter().map(|g| g.0).min().unwrap_or(0);
                let end = group.iter().map(|g| g.1).max().unwrap_or(start);
                if end > start {
                    let label = format!("{start}–{end}");
                    for &(_, _, idx) in group.iter() {
                        hits[idx].spread_pages = Some(label.clone());
                    }
                }
            }
            group.clear();
        };
        for item in items {
            if let Some(last_end) = group.iter().map(|g| g.1).max() {
                if item.0 <= last_end.saturating_add(1) {
                    group.push(item);
                    continue;
                }
                flush(&mut group, hits);
            }
            group.push(item);
        }
        flush(&mut group, hits);
    }
}

fn summarize_media(item: &Value) -> (bool, Option<String>) {
    let media = item.get("media");
    let Some(media_val) = media else {
        return (false, None);
    };
    let items = media_val
        .as_array()
        .map(Vec::as_slice)
        .or_else(|| {
            media_val
                .get("items")
                .or_else(|| media_val.get("assets"))
                .and_then(Value::as_array)
                .map(Vec::as_slice)
        })
        .unwrap_or(&[]);
    if items.is_empty() {
        return (false, None);
    }
    let mut labels = Vec::new();
    for entry in items.iter().take(3) {
        let kind = entry.get("kind").and_then(Value::as_str).unwrap_or("media");
        let caption = entry
            .get("caption")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        match caption {
            Some(c) => {
                let short: String = c.chars().take(60).collect();
                labels.push(format!("{kind}: {short}"));
            }
            None => labels.push(kind.to_string()),
        }
    }
    let suffix = if items.len() > 3 {
        format!(" (+{} more)", items.len() - 3)
    } else {
        String::new()
    };
    (true, Some(format!("{}{}", labels.join("; "), suffix)))
}

fn parse_search_hit(item: &Value) -> Option<LoreBridgeHit> {
    let obj = item.as_object()?;
    let chunk_id = obj.get("chunk_id")?.as_str()?.to_string();
    let book_slug = obj
        .get("book_slug")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let book_title = obj
        .get("book_title")
        .or_else(|| obj.get("book"))
        .and_then(Value::as_str)
        .unwrap_or(&book_slug)
        .to_string();
    let text = obj
        .get("text")
        .or_else(|| obj.get("snippet"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let pages = obj
        .get("pages")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let printed_pages = obj
        .get("printed_pages")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let chapter = obj
        .get("chapter")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let section = obj
        .get("section")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let exercise_label = obj
        .get("exercise_label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let kind = obj
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("explanation")
        .to_string();
    let score = obj.get("score").and_then(Value::as_f64).unwrap_or(0.0);
    let dense_score = obj
        .get("dense_score")
        .and_then(Value::as_f64)
        .map(|v| v as f32);
    let verbatim = obj
        .get("verbatim")
        .and_then(Value::as_bool)
        .or_else(|| {
            obj.get("provenance")
                .and_then(|p| p.get("verbatim"))
                .and_then(Value::as_bool)
        })
        .unwrap_or(true);
    let (has_media, media_summary) = summarize_media(item);
    Some(LoreBridgeHit {
        chunk_id,
        book_slug,
        book_title,
        chapter,
        section,
        pages,
        spread_pages: None,
        printed_pages,
        kind,
        exercise_label,
        text,
        score,
        dense_score,
        verbatim,
        has_media,
        media_summary,
        linked_solution: None,
    })
}

fn fetch_linked_solution(
    bin: &Path,
    vault: &Path,
    book_slug: &str,
    label: &str,
) -> Option<LoreBridgeSolution> {
    let args = vec![
        "--vault".to_string(),
        vault.to_string_lossy().to_string(),
        "exercise".to_string(),
        book_slug.to_string(),
        label.to_string(),
        "--json".to_string(),
    ];
    let raw = run_lore(bin, &args, EXERCISE_TIMEOUT).ok()?;
    let json: Value = serde_json::from_str(&raw).ok()?;
    let sol = json.get("solution")?.as_object()?;
    let text = sol.get("text")?.as_str()?.trim();
    if text.is_empty() {
        return None;
    }
    let pages = sol
        .get("pages")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let printed_pages = sol
        .get("printed_pages")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    let chunk_id = sol
        .get("chunk_id")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let verbatim = sol
        .get("verbatim")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    Some(LoreBridgeSolution {
        chunk_id,
        pages,
        printed_pages,
        text: text.chars().take(1200).collect(),
        verbatim,
    })
}

fn parse_book_list(raw: &str) -> Result<Vec<LoreBridgeBook>, String> {
    let json: Value = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid JSON from `lore list --json`: {e}"))?;
    let items = json
        .as_array()
        .or_else(|| json.get("books").and_then(Value::as_array))
        .ok_or("Unexpected `lore list --json` payload shape")?;
    let mut books = Vec::new();
    for item in items {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(slug) = obj.get("slug").and_then(Value::as_str) else {
            continue;
        };
        let title = obj
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or(slug)
            .to_string();
        let subject = obj
            .get("subject")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let grades = obj
            .get("grades")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| {
                        v.as_str()
                            .map(ToOwned::to_owned)
                            .or_else(|| v.as_u64().map(|n| n.to_string()))
                    })
                    .collect()
            })
            .or_else(|| {
                obj.get("grade")
                    .and_then(|v| v.as_u64().map(|n| vec![n.to_string()]))
            })
            .unwrap_or_default();
        let page_count = obj.get("page_count").and_then(Value::as_u64);
        let unit_count = obj
            .get("unit_count")
            .or_else(|| obj.get("chunks"))
            .and_then(Value::as_u64);
        let material_type = obj
            .get("material_type")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned);
        books.push(LoreBridgeBook {
            slug: slug.to_string(),
            title,
            subject,
            grades,
            page_count,
            unit_count,
            material_type,
        });
    }
    Ok(books)
}

#[allow(clippy::too_many_arguments)]
pub fn search_vault_sync(
    lore_bin: Option<&str>,
    vault_dir: &str,
    query: &str,
    book: Option<&str>,
    subject: Option<&str>,
    grade: Option<u8>,
    kind: Option<&str>,
    limit: usize,
    hybrid: bool,
    rerank: bool,
    include_solutions: bool,
) -> Result<LoreBridgeSearchResult, String> {
    let q = query.trim();
    if q.is_empty() {
        return Err("Search query is empty.".to_string());
    }
    let bin = discover_lore_binary(lore_bin)
        .ok_or("Lore CLI binary not found. Install Lore or set its path in Settings.")?;
    let vault = validate_lore_vault(vault_dir)?;
    let clamped_limit = limit.clamp(1, 24);

    let mut args = vec![
        "--vault".to_string(),
        vault.to_string_lossy().to_string(),
        "search".to_string(),
        q.to_string(),
        "--json".to_string(),
        "--limit".to_string(),
        clamped_limit.to_string(),
    ];
    if let Some(b) = book.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--book".to_string());
        args.push(b.to_string());
    }
    if let Some(s) = subject.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--subject".to_string());
        args.push(s.to_string());
    }
    if let Some(g) = grade {
        args.push("--grade".to_string());
        args.push(g.to_string());
    }
    if let Some(k) = kind.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--kind".to_string());
        args.push(k.to_string());
    }
    if hybrid {
        args.push("--hybrid".to_string());
    }
    if !rerank {
        args.push("--no-rerank".to_string());
    }

    let raw = run_lore(&bin, &args, SEARCH_TIMEOUT)?;
    let json: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid JSON from `lore search --json`: {e}"))?;
    let mode = json
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("keyword")
        .to_string();
    let citation_rule = json
        .get("citation_rule")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let mut results: Vec<LoreBridgeHit> = json
        .get("results")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_search_hit).collect())
        .unwrap_or_default();

    compute_spread_labels(&mut results);

    if include_solutions {
        let mut enriched = 0usize;
        for hit in &mut results {
            if enriched >= MAX_LINKED_EXERCISES {
                break;
            }
            if hit.kind == "exercise" && !hit.book_slug.is_empty() {
                if let Some(label) = hit.exercise_label.clone() {
                    if let Some(sol) = fetch_linked_solution(&bin, &vault, &hit.book_slug, &label) {
                        hit.linked_solution = Some(sol);
                        enriched += 1;
                    }
                }
            }
        }
    }

    Ok(LoreBridgeSearchResult {
        query: q.to_string(),
        mode,
        count: results.len(),
        results,
        citation_rule,
    })
}

pub fn list_books_sync(lore_bin: Option<&str>, vault_dir: &str) -> Result<Vec<LoreBridgeBook>, String> {
    let bin = discover_lore_binary(lore_bin)
        .ok_or("Lore CLI binary not found. Install Lore or set its path in Settings.")?;
    let vault = validate_lore_vault(vault_dir)?;
    let args = vec![
        "--vault".to_string(),
        vault.to_string_lossy().to_string(),
        "list".to_string(),
        "--json".to_string(),
    ];
    let raw = run_lore(&bin, &args, PROBE_TIMEOUT)?;
    parse_book_list(&raw)
}

pub fn status_sync(lore_bin: Option<&str>, vault_dir: Option<&str>) -> LoreBridgeStatus {
    let Some(bin) = discover_lore_binary(lore_bin) else {
        return LoreBridgeStatus {
            available: false,
            binary_path: None,
            version: None,
            vault_valid: false,
            vault_path: vault_dir.map(ToOwned::to_owned),
            book_count: None,
            error: Some("Lore CLI binary not found.".to_string()),
        };
    };
    let version = run_lore(&bin, &["--version".to_string()], PROBE_TIMEOUT)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut vault_valid = false;
    let mut book_count = None;
    let mut error = None;
    let normalized_vault = vault_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    if let Some(ref vdir) = normalized_vault {
        match validate_lore_vault(vdir) {
            Ok(_) => {
                vault_valid = true;
                match list_books_sync(Some(&bin.to_string_lossy()), vdir) {
                    Ok(books) => book_count = Some(books.len()),
                    Err(e) => error = Some(e),
                }
            }
            Err(e) => error = Some(e),
        }
    }

    LoreBridgeStatus {
        available: true,
        binary_path: Some(bin.to_string_lossy().to_string()),
        version,
        vault_valid,
        vault_path: normalized_vault,
        book_count,
        error,
    }
}

#[tauri::command]
pub async fn lore_bridge_status(
    lore_bin: Option<String>,
    vault_dir: Option<String>,
) -> Result<LoreBridgeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        status_sync(lore_bin.as_deref(), vault_dir.as_deref())
    })
    .await
    .map_err(|e| format!("Lore status task failed: {e}"))
}

#[tauri::command]
pub async fn lore_bridge_list_books(
    lore_bin: Option<String>,
    vault_dir: String,
) -> Result<Vec<LoreBridgeBook>, String> {
    tauri::async_runtime::spawn_blocking(move || list_books_sync(lore_bin.as_deref(), &vault_dir))
        .await
        .map_err(|e| format!("Lore list task failed: {e}"))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn lore_bridge_search(
    lore_bin: Option<String>,
    vault_dir: String,
    query: String,
    book: Option<String>,
    subject: Option<String>,
    grade: Option<u8>,
    kind: Option<String>,
    limit: Option<usize>,
    hybrid: Option<bool>,
    rerank: Option<bool>,
    include_solutions: Option<bool>,
) -> Result<LoreBridgeSearchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search_vault_sync(
            lore_bin.as_deref(),
            &vault_dir,
            &query,
            book.as_deref(),
            subject.as_deref(),
            grade,
            kind.as_deref(),
            limit.unwrap_or(8),
            hybrid.unwrap_or(false),
            rerank.unwrap_or(true),
            include_solutions.unwrap_or(true),
        )
    })
    .await
    .map_err(|e| format!("Lore search task failed: {e}"))?
}

/// Result returned after opening a citation's rendered page image or source file.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCitationResult {
    pub path: String,
    pub kind: String,
}

fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg != ".."
        && !seg.contains('/')
        && !seg.contains('\\')
        && !seg.contains('\0')
}

fn resolve_within_root(root: &Path, candidate: &Path) -> Option<PathBuf> {
    let canon_root = std::fs::canonicalize(root).ok()?;
    let canon_cand = std::fs::canonicalize(candidate).ok()?;
    if canon_cand.starts_with(&canon_root) && canon_cand.is_file() {
        Some(canon_cand)
    } else {
        None
    }
}

/// Resolve a citation to either a Lore rendered page PNG / source PDF or a
/// Local DB file (PDF, DOCX, image) strictly bounded to its configured vault.
#[allow(clippy::too_many_arguments)]
pub fn resolve_citation_target(
    vault_path: Option<&str>,
    lore_vault_dir: Option<&str>,
    lore_book_slug: Option<&str>,
    subject: Option<&str>,
    grade: Option<&str>,
    topic: Option<&str>,
    source_file: Option<&str>,
    page: Option<u32>,
    prefer_page_image: bool,
) -> Result<OpenCitationResult, String> {
    // 1. Lore Live book page image (preferred for graphics/exercises) or source PDF.
    if let (Some(lore_dir), Some(slug)) = (
        lore_vault_dir.map(str::trim).filter(|s| !s.is_empty()),
        lore_book_slug.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        if !is_safe_segment(slug) {
            return Err("Invalid Lore book slug.".to_string());
        }
        let vault_root = validate_lore_vault(lore_dir)?;
        let book_dir = vault_root.join("books").join(slug);

        if prefer_page_image {
            if let Some(p) = page.filter(|&p| p >= 1) {
                let page_png = book_dir.join("pages").join(format!("page-{p:04}.png"));
                if let Some(found) = resolve_within_root(&vault_root, &page_png) {
                    return Ok(OpenCitationResult {
                        path: found.to_string_lossy().to_string(),
                        kind: "page_image".to_string(),
                    });
                }
            }
        }

        let book_source_name = std::fs::read_to_string(book_dir.join("book.json"))
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|v| {
                v.get("source_file")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && is_safe_segment(s))
                    .map(str::to_string)
            })
            .unwrap_or_else(|| "source.pdf".to_string());

        let source_path = book_dir.join(&book_source_name);
        if let Some(found) = resolve_within_root(&vault_root, &source_path) {
            return Ok(OpenCitationResult {
                path: found.to_string_lossy().to_string(),
                kind: "source_file".to_string(),
            });
        }

        // Portable Lore bundles may omit `source.pdf`; fall back to page PNG if present.
        if !prefer_page_image {
            if let Some(p) = page.filter(|&p| p >= 1) {
                let page_png = book_dir.join("pages").join(format!("page-{p:04}.png"));
                if let Some(found) = resolve_within_root(&vault_root, &page_png) {
                    return Ok(OpenCitationResult {
                        path: found.to_string_lossy().to_string(),
                        kind: "page_image".to_string(),
                    });
                }
            }
        }
    }

    // 2. Local DB file inside TeacherPro's vault Databases/ hierarchy.
    if let (Some(vp), Some(subj), Some(file_name)) = (
        vault_path.map(str::trim).filter(|s| !s.is_empty()),
        subject.map(str::trim).filter(|s| !s.is_empty()),
        source_file.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        if !is_safe_segment(subj) || !is_safe_segment(file_name) {
            return Err("Invalid local citation path.".to_string());
        }
        let db_root = super::subject_db_dir_checked(vp)?;
        let mut candidates: Vec<PathBuf> = Vec::new();
        let grade_ok = grade.map(str::trim).filter(|s| !s.is_empty() && is_safe_segment(s));
        let topic_ok = topic.map(str::trim).filter(|s| !s.is_empty() && is_safe_segment(s));
        if let (Some(g), Some(t)) = (grade_ok, topic_ok) {
            candidates.push(db_root.join(subj).join(g).join(t).join(file_name));
        }
        if let Some(g) = grade_ok {
            candidates.push(db_root.join(subj).join(g).join(file_name));
        }
        candidates.push(db_root.join(subj).join(file_name));

        for cand in candidates {
            if let Some(found) = resolve_within_root(&db_root, &cand) {
                return Ok(OpenCitationResult {
                    path: found.to_string_lossy().to_string(),
                    kind: "local_file".to_string(),
                });
            }
        }
    }

    Err("Source page or file could not be found on disk.".to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn open_citation_source(
    vault_path: Option<String>,
    lore_vault_dir: Option<String>,
    lore_book_slug: Option<String>,
    subject: Option<String>,
    grade: Option<String>,
    topic: Option<String>,
    source_file: Option<String>,
    page: Option<u32>,
    prefer_page_image: Option<bool>,
) -> Result<OpenCitationResult, String> {
    crate::ai::client::run_blocking(move || -> Result<OpenCitationResult, String> {
        let target = resolve_citation_target(
            vault_path.as_deref(),
            lore_vault_dir.as_deref(),
            lore_book_slug.as_deref(),
            subject.as_deref(),
            grade.as_deref(),
            topic.as_deref(),
            source_file.as_deref(),
            page,
            prefer_page_image.unwrap_or(true),
        )?;
        tauri_plugin_opener::open_path(&target.path, None::<&str>)
            .map_err(|e| format!("Failed to open source file: {e}"))?;
        Ok(target)
    })
    .await
}

const MAX_PREVIEW_BYTES: u64 = 40 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CitationPreviewMeta {
    pub path: String,
    pub kind: String,
    pub file_name: String,
    pub mime: String,
    pub preview_type: Option<String>,
    pub size_bytes: u64,
}

fn classify_preview_file(path: &Path) -> (String, Option<String>) {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "pdf" => ("application/pdf".to_string(), Some("pdf".to_string())),
        "png" => ("image/png".to_string(), Some("image".to_string())),
        "jpg" | "jpeg" => ("image/jpeg".to_string(), Some("image".to_string())),
        "webp" => ("image/webp".to_string(), Some("image".to_string())),
        "gif" => ("image/gif".to_string(), Some("image".to_string())),
        "svg" => ("image/svg+xml".to_string(), Some("image".to_string())),
        "bmp" => ("image/bmp".to_string(), Some("image".to_string())),
        "txt" | "md" | "csv" | "json" => ("text/plain; charset=utf-8".to_string(), Some("text".to_string())),
        _ => ("application/octet-stream".to_string(), None),
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn resolve_citation_preview_meta(
    vault_path: Option<String>,
    lore_vault_dir: Option<String>,
    lore_book_slug: Option<String>,
    subject: Option<String>,
    grade: Option<String>,
    topic: Option<String>,
    source_file: Option<String>,
    page: Option<u32>,
    prefer_page_image: Option<bool>,
) -> Result<CitationPreviewMeta, String> {
    crate::ai::client::run_blocking(move || -> Result<CitationPreviewMeta, String> {
        let target = resolve_citation_target(
            vault_path.as_deref(),
            lore_vault_dir.as_deref(),
            lore_book_slug.as_deref(),
            subject.as_deref(),
            grade.as_deref(),
            topic.as_deref(),
            source_file.as_deref(),
            page,
            prefer_page_image.unwrap_or(true),
        )?;
        let path = Path::new(&target.path);
        let size_bytes = std::fs::metadata(path)
            .map_err(|e| format!("Failed reading file metadata: {e}"))?
            .len();
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("source")
            .to_string();
        let (mime, preview_type) = classify_preview_file(path);
        Ok(CitationPreviewMeta {
            path: target.path,
            kind: target.kind,
            file_name,
            mime,
            preview_type,
            size_bytes,
        })
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn read_citation_preview_bytes(
    vault_path: Option<String>,
    lore_vault_dir: Option<String>,
    lore_book_slug: Option<String>,
    subject: Option<String>,
    grade: Option<String>,
    topic: Option<String>,
    source_file: Option<String>,
    page: Option<u32>,
    prefer_page_image: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    crate::ai::client::run_blocking(move || -> Result<tauri::ipc::Response, String> {
        let target = resolve_citation_target(
            vault_path.as_deref(),
            lore_vault_dir.as_deref(),
            lore_book_slug.as_deref(),
            subject.as_deref(),
            grade.as_deref(),
            topic.as_deref(),
            source_file.as_deref(),
            page,
            prefer_page_image.unwrap_or(true),
        )?;
        let path = Path::new(&target.path);
        let size_bytes = std::fs::metadata(path)
            .map_err(|e| format!("Failed reading file metadata: {e}"))?
            .len();
        if size_bytes > MAX_PREVIEW_BYTES {
            return Err("File is too large for in-app preview (over 40 MB). Use Open externally.".to_string());
        }
        let bytes = std::fs::read(path).map_err(|e| format!("Failed reading source file: {e}"))?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_adjacent_same_section_pages_into_spreads() {
        let mut hits = vec![
            LoreBridgeHit {
                chunk_id: "c1".into(),
                book_slug: "entdecken".into(),
                book_title: "Entdecken und Verstehen".into(),
                chapter: Some("Kapitel 3".into()),
                section: Some("Die Berliner Mauer".into()),
                pages: "42".into(),
                spread_pages: None,
                printed_pages: Some("38".into()),
                kind: "explanation".into(),
                exercise_label: None,
                text: "Teil 1".into(),
                score: 1.0,
                dense_score: None,
                verbatim: true,
                has_media: false,
                media_summary: None,
                linked_solution: None,
            },
            LoreBridgeHit {
                chunk_id: "c2".into(),
                book_slug: "entdecken".into(),
                book_title: "Entdecken und Verstehen".into(),
                chapter: Some("Kapitel 3".into()),
                section: Some("Die Berliner Mauer".into()),
                pages: "43".into(),
                spread_pages: None,
                printed_pages: Some("39".into()),
                kind: "explanation".into(),
                exercise_label: None,
                text: "Teil 2".into(),
                score: 0.9,
                dense_score: None,
                verbatim: true,
                has_media: false,
                media_summary: None,
                linked_solution: None,
            },
            LoreBridgeHit {
                chunk_id: "c3".into(),
                book_slug: "entdecken".into(),
                book_title: "Entdecken und Verstehen".into(),
                chapter: Some("Kapitel 3".into()),
                section: Some("Die Berliner Mauer".into()),
                pages: "50".into(),
                spread_pages: None,
                printed_pages: Some("46".into()),
                kind: "explanation".into(),
                exercise_label: None,
                text: "Farther away".into(),
                score: 0.8,
                dense_score: None,
                verbatim: true,
                has_media: false,
                media_summary: None,
                linked_solution: None,
            },
        ];
        compute_spread_labels(&mut hits);
        assert_eq!(hits[0].spread_pages.as_deref(), Some("42–43"));
        assert_eq!(hits[1].spread_pages.as_deref(), Some("42–43"));
        assert_eq!(hits[2].spread_pages, None);
    }

    #[test]
    fn parses_real_lore_search_json_shape_including_media_and_provenance() {
        let sample = serde_json::json!({
            "query": "Mauerbau",
            "mode": "keyword+rerank",
            "count": 1,
            "results": [{
                "chunk_id": "abc123",
                "book_slug": "entdecken",
                "book": "Entdecken und Verstehen 9-10",
                "chapter": "Kapitel 3",
                "section": "Berliner Mauer",
                "pages": "42–43",
                "printed_pages": "38–39",
                "kind": "exercise",
                "exercise_label": "1.2",
                "snippet": "Beschreibe die Folgen des Mauerbaus.",
                "score": 4.2,
                "dense_score": 0.81,
                "verbatim": false,
                "media": [
                    {"kind": "figure", "caption": "Grenzanlagen 1961"}
                ]
            }]
        });
        let hit = parse_search_hit(&sample["results"][0]).unwrap();
        assert_eq!(hit.book_title, "Entdecken und Verstehen 9-10");
        assert_eq!(hit.exercise_label.as_deref(), Some("1.2"));
        assert_eq!(hit.printed_pages.as_deref(), Some("38–39"));
        assert!(!hit.verbatim);
        assert!(hit.has_media);
        assert_eq!(
            hit.media_summary.as_deref(),
            Some("figure: Grenzanlagen 1961")
        );
    }

    #[test]
    fn rejects_invalid_vault_directories() {
        let dir = tempfile::tempdir().unwrap();
        assert!(validate_lore_vault(&dir.path().to_string_lossy()).is_err());
        std::fs::write(dir.path().join("vault.json"), "{}").unwrap();
        assert!(validate_lore_vault(&dir.path().to_string_lossy()).is_ok());
    }

    #[test]
    fn parses_lore_list_json_array_and_object_shapes() {
        let arr = r#"[{"slug":"hist9","title":"Geschichte 9","subject":"Geschichte","grades":["9"],"page_count":260,"unit_count":900}]"#;
        let books = parse_book_list(arr).unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(books[0].slug, "hist9");
        assert_eq!(books[0].page_count, Some(260));

        let wrapped = r#"{"books":[{"slug":"eng10","title":"English 10","grade":10}]}"#;
        let books2 = parse_book_list(wrapped).unwrap();
        assert_eq!(books2[0].grades, vec!["10"]);
    }

    #[test]
    fn resolves_lore_page_image_then_source_pdf_and_blocks_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let book = dir.path().join("books").join("hist8");
        std::fs::create_dir_all(book.join("pages")).unwrap();
        std::fs::write(dir.path().join("vault.json"), "{}").unwrap();
        std::fs::write(book.join("pages").join("page-0042.png"), b"png").unwrap();
        std::fs::write(book.join("source.pdf"), b"pdf").unwrap();

        let res_img = resolve_citation_target(
            None,
            Some(&dir.path().to_string_lossy()),
            Some("hist8"),
            None,
            None,
            None,
            None,
            Some(42),
            true,
        )
        .unwrap();
        assert_eq!(res_img.kind, "page_image");
        assert!(res_img.path.ends_with("page-0042.png"));

        let res_pdf = resolve_citation_target(
            None,
            Some(&dir.path().to_string_lossy()),
            Some("hist8"),
            None,
            None,
            None,
            None,
            Some(99),
            true,
        )
        .unwrap();
        assert_eq!(res_pdf.kind, "source_file");
        assert!(res_pdf.path.ends_with("source.pdf"));

        assert!(resolve_citation_target(
            None,
            Some(&dir.path().to_string_lossy()),
            Some("../escape"),
            None,
            None,
            None,
            None,
            Some(1),
            true,
        )
        .is_err());
    }

    #[test]
    fn smoke_tests_local_lore_binary_when_present() {
        let local_bin = Path::new("/Users/pano/Documents/GitHub/Lore/target/debug/lore");
        if !local_bin.is_file() {
            return;
        }
        let status = status_sync(Some(&local_bin.to_string_lossy()), None);
        assert!(status.available, "expected local lore binary to respond: {status:?}");
        assert!(status.version.as_deref().is_some_and(|v| v.contains("lore")));
    }
}
