//! Optional query-time cross-encoder reranker via fastembed/ONNX (CPU-only).
//!
//! Model: BAAI BGE Reranker v2 M3 (`onnx-community/bge-reranker-v2-m3-ONNX`, int8 ONNX,
//! Apache 2.0, multilingual incl. German + English).
//! Loaded only when enabled in Settings ("Enhanced RAG Reranker") — never modifies
//! `<vault>/SubjectDBs/index.db` and runs in system RAM without touching VRAM.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::Duration;

use fastembed::{
    AutoDevicePolicy, RerankInitOptionsUserDefined, TextRerank, TokenizerFiles,
    UserDefinedRerankingModel,
};
use serde::Serialize;

use crate::ai::embeddings::QueryIntent;
use crate::subject_db::chunk::display_title_from_source;
use crate::subject_db::store_sqlite::ScoredRow;
use crate::subject_db::store_sqlite::StoredChunkRow;

use super::http_download::{download_verified_file, part_path, VerifiedDownload};
use super::lock_unpoisoned;

const RERANKER_SUBDIR: &str = "bge-reranker-v2-m3";
/// Matches Lore's 4000-char reranker window (~1024 tokens) so long worksheet
/// task/answer tails stay visible to `bge-reranker-v2-m3` (max 8192 tokens).
const MAX_LENGTH: usize = 1024;
const MAX_DOCUMENT_CHARS: usize = 4000;
/// Kept at 8 so `8 * 1024` matches the previous `16 * 512` peak activation budget.
const RERANK_BATCH_SIZE: usize = 8;
/// Gentle logit-space nudge for answer-key/solution separation on
/// `bge-reranker-v2-m3` raw logits (deliberately NOT Lore's 0.05 probability
/// constant, which is calibrated for Qwen3-Reranker 0..1 outputs).
const SOLUTION_LOGIT_NUDGE: f32 = 0.25;

struct RerankerAsset {
    file_name: &'static str,
    url: &'static str,
    sha256: &'static str,
    size_bytes: u64,
}

/// Pinned HF files for `onnx-community/bge-reranker-v2-m3-ONNX` (Apache 2.0).
const ASSETS: &[RerankerAsset] = &[
    RerankerAsset {
        file_name: "model_int8.onnx",
        url: "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/main/onnx/model_int8.onnx",
        sha256: "912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d",
        size_bytes: 570_727_094,
    },
    RerankerAsset {
        file_name: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/main/tokenizer.json",
        sha256: "8bf8afbfd11306bd872018c53bfdf2e160a56f8edbcf49933324404791c148d3",
        size_bytes: 17_082_900,
    },
    RerankerAsset {
        file_name: "config.json",
        url: "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/main/config.json",
        sha256: "122e922dcfed6503c8721e6fe1daf090340c3d95ca7f3aa3a72730b321a51cfd",
        size_bytes: 848,
    },
    RerankerAsset {
        file_name: "tokenizer_config.json",
        url: "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/main/tokenizer_config.json",
        sha256: "b87c8703482b0300d3da30e201519aa641f6a450f5eb5bf1e624afbf70c74d80",
        size_bytes: 1203,
    },
    RerankerAsset {
        file_name: "special_tokens_map.json",
        url: "https://huggingface.co/onnx-community/bge-reranker-v2-m3-ONNX/resolve/main/special_tokens_map.json",
        sha256: "8c785abebea9ae3257b61681b4e6fd8365ceafde980c21970d001e834cf10835",
        size_bytes: 964,
    },
];

pub const RERANKER_TOTAL_BYTES: u64 = 587_813_009;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RerankerStatusDto {
    pub downloaded: bool,
    pub state: String, // idle | queued | downloading | verifying | completed | failed | cancelled
    pub received: u64,
    pub total: u64,
    pub size_on_disk_bytes: u64,
    pub error: Option<String>,
}

struct RerankerJobState {
    state: String,
    received: u64,
    total: u64,
    error: Option<String>,
    cancel: Arc<AtomicBool>,
    /// Identifies one download/remove cycle. A worker only publishes progress
    /// while its generation is current, so a thread exiting after a remove
    /// cannot resurrect the job state.
    generation: u64,
}

impl Default for RerankerJobState {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            received: 0,
            total: RERANKER_TOTAL_BYTES,
            error: None,
            cancel: Arc::new(AtomicBool::new(false)),
            generation: 0,
        }
    }
}

static RERANK_DOWNLOAD_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_per_read(Some(Duration::from_secs(120)))
        .build()
        .into()
});

static RERANK_JOB: LazyLock<Mutex<RerankerJobState>> =
    LazyLock::new(|| Mutex::new(RerankerJobState::default()));

fn rerank_model_static() -> &'static Mutex<Option<TextRerank>> {
    static CELL: OnceLock<Mutex<Option<TextRerank>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(None))
}

fn rerank_ensured_static() -> &'static Mutex<Option<String>> {
    static CELL: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(None))
}

fn rerank_init_lock() -> &'static Mutex<()> {
    static CELL: OnceLock<Mutex<()>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(()))
}

fn model_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = super::embeddings::emb_models_dir(app)?.join(RERANKER_SUBDIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn all_assets_present(dir: &Path) -> bool {
    ASSETS
        .iter()
        .all(|asset| dir.join(asset.file_name).is_file())
}

fn dir_bytes_on_disk(dir: &Path) -> u64 {
    ASSETS
        .iter()
        .filter_map(|asset| std::fs::metadata(dir.join(asset.file_name)).ok())
        .map(|meta| meta.len())
        .sum()
}

fn already_ensured(ensured_key: &str) -> bool {
    // Avoid nesting the two global locks; keep acquisition flat.
    let ensured = {
        let guard = lock_unpoisoned(rerank_ensured_static());
        guard.as_deref() == Some(ensured_key)
    };
    ensured && lock_unpoisoned(rerank_model_static()).is_some()
}

fn apply_job_progress(
    job: &mut RerankerJobState,
    state: &str,
    received: u64,
    total: u64,
    error: Option<String>,
) {
    job.state = state.to_string();
    job.received = received;
    job.total = total;
    job.error = error;
}

/// Publish progress only if `generation` still identifies the active job.
/// Returns `false` when a remove or a newer download has superseded it.
fn set_job_progress_for_generation(
    generation: u64,
    state: &str,
    received: u64,
    total: u64,
    error: Option<String>,
) -> bool {
    let mut job = lock_unpoisoned(&RERANK_JOB);
    if job.generation != generation {
        return false;
    }
    apply_job_progress(&mut job, state, received, total, error);
    true
}

fn download_missing_assets(dir: &Path, cancel: &AtomicBool, generation: u64) -> Result<(), String> {
    let mut completed_base: u64 = ASSETS
        .iter()
        .filter(|asset| dir.join(asset.file_name).is_file())
        .map(|asset| asset.size_bytes)
        .sum();

    for asset in ASSETS {
        let dest = dir.join(asset.file_name);
        if dest.is_file() {
            continue;
        }
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".to_string());
        }
        let part = part_path(&dest);
        download_verified_file(
            VerifiedDownload {
                agent: &RERANK_DOWNLOAD_AGENT,
                url: asset.url,
                size_hint: asset.size_bytes,
                part: &part,
                dest: &dest,
                sha: asset.sha256,
                cancel: Some(cancel),
            },
            |received, _file_total| {
                set_job_progress_for_generation(
                    generation,
                    "downloading",
                    (completed_base + received).min(RERANKER_TOTAL_BYTES),
                    RERANKER_TOTAL_BYTES,
                    None,
                );
            },
            || {
                set_job_progress_for_generation(
                    generation,
                    "verifying",
                    completed_base + asset.size_bytes,
                    RERANKER_TOTAL_BYTES,
                    None,
                );
            },
        )?;
        completed_base += asset.size_bytes;
    }

    set_job_progress_for_generation(
        generation,
        "completed",
        RERANKER_TOTAL_BYTES,
        RERANKER_TOTAL_BYTES,
        None,
    );
    Ok(())
}

/// Ensure the reranker weights are downloaded + verified and the ONNX session is loaded.
/// Must run on a blocking thread.
pub fn ensure_reranker(app: &tauri::AppHandle) -> Result<(), String> {
    let dir = model_dir(app)?;
    let ensured_key = dir.to_string_lossy().to_string();
    if already_ensured(&ensured_key) {
        return Ok(());
    }

    let _init_guard = lock_unpoisoned(rerank_init_lock());
    if already_ensured(&ensured_key) {
        return Ok(());
    }

    // Start a fresh generation + cancellation flag for this download attempt
    // instead of clearing a shared flag that a concurrent user cancel may own.
    let (cancel, generation) = {
        let mut job = lock_unpoisoned(&RERANK_JOB);
        job.generation = job.generation.wrapping_add(1);
        let cancel = Arc::new(AtomicBool::new(false));
        job.cancel = cancel.clone();
        (cancel, job.generation)
    };

    if !all_assets_present(&dir) {
        set_job_progress_for_generation(
            generation,
            "downloading",
            dir_bytes_on_disk(&dir),
            RERANKER_TOTAL_BYTES,
            None,
        );
        if let Err(err) = download_missing_assets(&dir, &cancel, generation) {
            let cancelled = err == "cancelled";
            let state = if cancelled { "cancelled" } else { "failed" };
            // Cancellation is not an error the user needs to see in red.
            let error = if cancelled { None } else { Some(err.clone()) };
            set_job_progress_for_generation(generation, state, 0, RERANKER_TOTAL_BYTES, error);
            return Err(err);
        }
    }

    let tokenizer_files = TokenizerFiles {
        tokenizer_file: std::fs::read(dir.join("tokenizer.json")).map_err(|e| e.to_string())?,
        config_file: std::fs::read(dir.join("config.json")).map_err(|e| e.to_string())?,
        special_tokens_map_file: std::fs::read(dir.join("special_tokens_map.json"))
            .map_err(|e| e.to_string())?,
        tokenizer_config_file: std::fs::read(dir.join("tokenizer_config.json"))
            .map_err(|e| e.to_string())?,
    };
    let model = UserDefinedRerankingModel::new(dir.join("model_int8.onnx"), tokenizer_files);
    let mut options = RerankInitOptionsUserDefined::default().with_environment(super::onnx_environment()?);
    options.max_length = MAX_LENGTH;
    // Keep reranking on CPU (auto selection registers CoreML on macOS).
    options.auto_device = Some(AutoDevicePolicy::PreferCPU);
    let reranker = TextRerank::try_new_from_user_defined(model, options)
        .map_err(|e| format!("Failed to initialize reranker model: {e}"))?;

    *lock_unpoisoned(rerank_model_static()) = Some(reranker);
    *lock_unpoisoned(rerank_ensured_static()) = Some(ensured_key);
    Ok(())
}

/// True for a very short numbered exercise item that stops mid-clause.
/// Page-wide section labels can mislead such fragments into high false-positive
/// reranker scores (Lore `rerank.rs::is_tiny_truncated_fragment`).
fn is_tiny_truncated_fragment(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.chars().count() > 90 {
        return false;
    }
    let digit_count = trimmed
        .bytes()
        .take_while(|byte| byte.is_ascii_digit())
        .count();
    if digit_count == 0 || digit_count > 3 {
        return false;
    }
    let rest = &trimmed[digit_count..];
    if !(rest.starts_with(". ") || rest.starts_with(") ")) {
        return false;
    }
    let last = trimmed.chars().last().unwrap_or_default();
    if matches!(
        last,
        '.' | '?' | '!' | ':' | ';' | '…' | ')' | ']' | '}' | '»' | '“'
    ) {
        return false;
    }
    if !last.is_alphanumeric() {
        return true;
    }
    let last_word: String = trimmed
        .chars()
        .rev()
        .take_while(|ch| ch.is_alphabetic())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<String>()
        .to_lowercase();
    const TRAILING_FUNCTION_WORDS: &[&str] = &[
        "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "for", "from", "has",
        "have", "in", "is", "it", "of", "on", "or", "that", "the", "their", "this", "to", "was",
        "were", "which", "with", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer",
        "eines", "einem", "einen", "und", "oder", "aber", "als", "wie", "mit", "von", "zu", "zum",
        "zur", "auf", "aus", "bei", "für", "im", "am", "an", "ist", "sind", "wird", "werden",
        "sich",
    ];
    TRAILING_FUNCTION_WORDS.contains(&last_word.as_str())
}

/// Build the structured passage scored by the cross-encoder: section label
/// (unless the chunk is a tiny truncated fragment), document title, optional
/// `[kind]`, then verbatim chunk text, capped cleanly on a word boundary.
pub fn rerank_document(row: &StoredChunkRow) -> String {
    let mut text = String::new();
    if !is_tiny_truncated_fragment(&row.text) {
        if let Some(sec) = row.section_label.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            text.push_str(sec);
            text.push('\n');
        }
    }
    let title = display_title_from_source(&row.source_file);
    if !title.is_empty() {
        text.push_str(&title);
        text.push('\n');
    }
    if let Some(kind) = row.kind.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        text.push('[');
        text.push_str(kind);
        text.push_str("]\n");
    }
    text.push_str(&row.text);
    if text.chars().count() > MAX_DOCUMENT_CHARS {
        let prefix: Vec<char> = text.chars().take(MAX_DOCUMENT_CHARS).collect();
        let cut = prefix
            .iter()
            .rposition(|ch| ch.is_whitespace())
            .filter(|&index| index >= MAX_DOCUMENT_CHARS * 3 / 4)
            .map(|index| {
                prefix[..index]
                    .iter()
                    .rposition(|ch| !ch.is_whitespace())
                    .map(|end| end + 1)
                    .unwrap_or(index)
            })
            .unwrap_or(MAX_DOCUMENT_CHARS);
        text = prefix[..cut].iter().collect();
    }
    text
}

fn is_solution_row(row: &StoredChunkRow) -> bool {
    row.kind
        .as_deref()
        .is_some_and(|k| matches!(k.trim().to_ascii_lowercase().as_str(), "solution" | "solutions"))
        || row
            .role
            .as_deref()
            .is_some_and(|r| matches!(r.trim().to_ascii_lowercase().as_str(), "solution" | "solutions"))
}

fn sigmoid(logit: f32) -> f32 {
    1.0 / (1.0 + (-logit).exp())
}

/// Decay repeated hits from the same `source_file` so a single textbook cannot
/// fill the whole top-K during subject/grade-wide queries (Lore `rerank.rs::diversify_by_book`).
/// Uses `sigmoid(logit)` for decay math so negative `bge-reranker-v2-m3` logits
/// are never accidentally boosted by multiplying by `< 1.0`. Single-source
/// result sets are left completely untouched.
pub fn diversify_by_source(rows: &mut Vec<ScoredRow>) {
    diversify_by_source_inner(rows, true);
}

/// Same source diversity decay for non-negative RRF fusion scores (`~0.01..0.03`),
/// multiplying scores directly so strong dual-list hits keep their margin over
/// weak tail hits. Updates `item.score` so displayed scores match order.
pub fn diversify_by_source_rrf(rows: &mut Vec<ScoredRow>) {
    diversify_by_source_inner(rows, false);
}

fn diversify_by_source_inner(rows: &mut Vec<ScoredRow>, is_logits: bool) {
    let distinct: std::collections::HashSet<&str> = rows
        .iter()
        .map(|r| r.row.source_file.as_str())
        .collect();
    if distinct.len() <= 1 {
        return;
    }
    let mut remaining: Vec<Option<ScoredRow>> = rows.drain(..).map(Some).collect();
    let mut counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut ordered = Vec::with_capacity(remaining.len());
    while ordered.len() < remaining.len() {
        let mut best: Option<(usize, f32)> = None;
        for (index, slot) in remaining.iter().enumerate() {
            let Some(item) = slot else { continue };
            if !item.score.is_finite() {
                continue;
            }
            let seen = counts.get(item.row.source_file.as_str()).copied().unwrap_or(0);
            let factor = match seen {
                0 => 1.0,
                1 => 0.92,
                2 => 0.85,
                _ => 0.80,
            };
            let key = if is_logits {
                sigmoid(item.score) * factor
            } else {
                item.score * factor
            };
            if best.is_none_or(|(_, best_key)| key > best_key) {
                best = Some((index, key));
            }
        }
        let Some((index, key)) = best else {
            ordered.extend(remaining.into_iter().flatten());
            break;
        };
        let mut item = remaining[index].take().expect("chosen slot exists");
        if !is_logits {
            item.score = key;
        }
        *counts.entry(item.row.source_file.clone()).or_default() += 1;
        ordered.push(item);
    }
    *rows = ordered;
}

/// Recommended number of pre-rerank candidates fetched from hybrid dense+FTS5 search.
pub fn candidate_pool_size(top_k: usize) -> usize {
    top_k.saturating_mul(4).clamp(24, 64)
}

/// Apply `(original_index, score)` reranker results to `candidates` and truncate to `top_k`.
pub fn apply_rerank_order(
    candidates: Vec<ScoredRow>,
    reranked: &[(usize, f32)],
    top_k: usize,
) -> Vec<ScoredRow> {
    let mut slots: Vec<Option<ScoredRow>> = candidates.into_iter().map(Some).collect();
    let mut out = Vec::with_capacity(top_k.min(slots.len()));

    for &(idx, score) in reranked {
        if out.len() >= top_k {
            break;
        }
        if let Some(slot) = slots.get_mut(idx) {
            if let Some(mut item) = slot.take() {
                item.score = score;
                out.push(item);
            }
        }
    }

    // Safety fallback if the reranker returned fewer items than requested.
    if out.len() < top_k {
        for item in slots.into_iter().flatten() {
            if out.len() >= top_k {
                break;
            }
            out.push(item);
        }
    }

    out
}

/// Ensure the reranker is initialized and score + reorder `candidates` using
/// structured context documents, query intent separation, and source diversity,
/// then truncate to `top_k`. Falls back to truncating the hybrid RRF candidates
/// if initialization or inference fails.
pub fn rerank_rows_with_intent_or_fallback(
    app: &tauri::AppHandle,
    query: &str,
    mut candidates: Vec<ScoredRow>,
    top_k: usize,
    intent: QueryIntent,
) -> Vec<ScoredRow> {
    if candidates.is_empty() || top_k == 0 {
        return Vec::new();
    }

    if let Err(err) = ensure_reranker(app) {
        eprintln!("[subject_db] reranker fallback to hybrid RRF: {err}");
        candidates.truncate(top_k);
        return candidates;
    }

    let docs: Vec<String> = candidates.iter().map(|c| rerank_document(&c.row)).collect();
    let rerank_pairs: Result<Vec<(usize, f32)>, String> = {
        let doc_refs: Vec<&str> = docs.iter().map(String::as_str).collect();
        let mut guard = lock_unpoisoned(rerank_model_static());
        match guard.as_mut() {
            Some(model) => model
                .rerank(query, doc_refs, false, Some(RERANK_BATCH_SIZE))
                .map(|res| {
                    let mut pairs: Vec<(usize, f32)> = res
                        .into_iter()
                        .map(|r| {
                            let mut score = r.score;
                            if score.is_finite() {
                                if let Some(cand) = candidates.get(r.index) {
                                    if is_solution_row(&cand.row) {
                                        score += if intent == QueryIntent::Solution {
                                            SOLUTION_LOGIT_NUDGE
                                        } else {
                                            -SOLUTION_LOGIT_NUDGE
                                        };
                                    }
                                }
                            }
                            (r.index, score)
                        })
                        .collect();
                    pairs.sort_by(|a, b| {
                        b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0))
                    });
                    pairs
                })
                .map_err(|e| format!("Reranking failed: {e}")),
            None => Err("Reranker model not initialized".to_string()),
        }
    };

    match rerank_pairs {
        Ok(pairs) => {
            let mut ordered = apply_rerank_order(candidates, &pairs, usize::MAX);
            diversify_by_source(&mut ordered);
            ordered.truncate(top_k);
            ordered
        }
        Err(err) => {
            eprintln!("[subject_db] reranker fallback to hybrid RRF: {err}");
            candidates.truncate(top_k);
            candidates
        }
    }
}

#[tauri::command]
pub fn ai_reranker_status(app: tauri::AppHandle) -> Result<RerankerStatusDto, String> {
    let dir = model_dir(&app)?;
    let downloaded = all_assets_present(&dir);
    let size_on_disk_bytes = dir_bytes_on_disk(&dir);
    let job = lock_unpoisoned(&RERANK_JOB);
    let state = if downloaded && matches!(job.state.as_str(), "idle" | "cancelled") {
        "completed".to_string()
    } else {
        job.state.clone()
    };
    Ok(RerankerStatusDto {
        downloaded,
        state,
        received: if downloaded {
            RERANKER_TOTAL_BYTES
        } else {
            job.received
        },
        total: job.total,
        size_on_disk_bytes,
        error: job.error.clone(),
    })
}

#[tauri::command]
pub fn ai_reranker_download_start(app: tauri::AppHandle) -> Result<RerankerStatusDto, String> {
    let dir = model_dir(&app)?;
    if all_assets_present(&dir) {
        let generation = {
            let mut job = lock_unpoisoned(&RERANK_JOB);
            job.generation = job.generation.wrapping_add(1);
            job.generation
        };
        set_job_progress_for_generation(
            generation,
            "completed",
            RERANKER_TOTAL_BYTES,
            RERANKER_TOTAL_BYTES,
            None,
        );
        return ai_reranker_status(app);
    }

    let (generation, cancel) = {
        let mut job = lock_unpoisoned(&RERANK_JOB);
        if matches!(job.state.as_str(), "queued" | "downloading" | "verifying") {
            return Ok(RerankerStatusDto {
                downloaded: false,
                state: job.state.clone(),
                received: job.received,
                total: job.total,
                size_on_disk_bytes: dir_bytes_on_disk(&dir),
                error: job.error.clone(),
            });
        }
        job.generation = job.generation.wrapping_add(1);
        let cancel = Arc::new(AtomicBool::new(false));
        job.cancel = cancel.clone();
        job.state = "queued".to_string();
        job.received = dir_bytes_on_disk(&dir);
        job.total = RERANKER_TOTAL_BYTES;
        job.error = None;
        (job.generation, cancel)
    };

    let app_clone = app.clone();
    std::thread::spawn(move || {
        let result = {
            let _init_guard = lock_unpoisoned(rerank_init_lock());
            download_missing_assets(&dir, &cancel, generation)
        };
        if let Err(err) = result {
            let cancelled = err == "cancelled";
            let state = if cancelled { "cancelled" } else { "failed" };
            // Cancellation is not an error the user needs to see in red.
            let error = if cancelled { None } else { Some(err) };
            set_job_progress_for_generation(generation, state, 0, RERANKER_TOTAL_BYTES, error);
        } else {
            let _ = ai_reranker_status(app_clone);
        }
    });

    ai_reranker_status(app)
}

#[tauri::command]
pub fn ai_reranker_download_cancel() -> Result<(), String> {
    let mut job = lock_unpoisoned(&RERANK_JOB);
    if matches!(job.state.as_str(), "queued" | "downloading" | "verifying") {
        job.cancel.store(true, Ordering::Relaxed);
        // Advance the generation so in-flight chunk/verifying callbacks from
        // the cancelled worker can no longer overwrite the terminal state
        // back to "downloading".
        job.generation = job.generation.wrapping_add(1);
        job.state = "cancelled".to_string();
    }
    Ok(())
}

#[tauri::command]
pub async fn ai_reranker_remove(app: tauri::AppHandle) -> Result<(), String> {
    // Sync Tauri commands run on the main thread. Removing ~570 MB while an
    // in-flight download releases the init lock would freeze the UI, so do the
    // filesystem/lock work on the blocking pool.
    crate::ai::client::run_blocking(move || ai_reranker_remove_blocking(&app)).await
}

fn ai_reranker_remove_blocking(app: &tauri::AppHandle) -> Result<(), String> {
    // Acquire the init lock BEFORE bumping generation/resetting state so a
    // concurrent ensure_reranker/download cannot start after our reset and
    // then leave a stale "completed" status while we delete the files.
    let _init_guard = lock_unpoisoned(rerank_init_lock());
    {
        let mut job = lock_unpoisoned(&RERANK_JOB);
        job.generation = job.generation.wrapping_add(1);
        job.cancel.store(true, Ordering::Relaxed);
        job.state = "idle".to_string();
        job.received = 0;
        job.error = None;
    }

    // Release the ONNX session before deleting files so Windows doesn't hold a handle.
    *lock_unpoisoned(rerank_model_static()) = None;
    *lock_unpoisoned(rerank_ensured_static()) = None;

    let dir = super::embeddings::emb_models_dir(app)?.join(RERANKER_SUBDIR);
    if dir.exists() {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Failed to remove reranker files: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subject_db::store_sqlite::StoredChunkRow;

    fn sample_row(id: i64, score: f32) -> ScoredRow {
        ScoredRow {
            row: StoredChunkRow {
                chunk_id: id,
                subject: "History".to_string(),
                grade: "9a".to_string(),
                topic: "Rome".to_string(),
                source_file: "unit.pdf".to_string(),
                page: id,
                lang: "en".to_string(),
                text: format!("Chunk {id}"),
                section_label: None,
                kind: None,
                role: None,
            },
            score,
        }
    }

    #[test]
    fn rerank_document_includes_context_and_drops_heading_for_tiny_fragments() {
        let mut fragment = sample_row(1, 0.0).row;
        fragment.section_label = Some("1.3 The Language of Physics".into());
        fragment.source_file = "Physics_9.pdf".into();
        fragment.kind = Some("exercise".into());
        fragment.text = "34. A commemorative coin that sells for $40 is".into();
        let doc = rerank_document(&fragment);
        assert!(!doc.contains("Language of Physics"), "{doc}");
        assert!(doc.contains("Physics 9\n[exercise]\n34. A commemorative coin"));

        let mut normal = sample_row(2, 0.0).row;
        normal.section_label = Some("Cold War · Berlin".into());
        normal.source_file = "History_10.pdf".into();
        normal.text = "The Berlin Wall was constructed in 1961.".into();
        let normal_doc = rerank_document(&normal);
        assert!(normal_doc.starts_with("Cold War · Berlin\nHistory 10\nThe Berlin Wall"));
    }

    #[test]
    fn diversify_by_source_handles_negative_logits_and_preserves_single_source() {
        let mut tb1 = sample_row(1, -0.2);
        tb1.row.source_file = "textbook.pdf".into();
        let mut tb2 = sample_row(2, -0.22);
        tb2.row.source_file = "textbook.pdf".into();
        let mut ws = sample_row(3, -0.25);
        ws.row.source_file = "worksheet.pdf".into();
        let mut rows = vec![tb1, tb2, ws];
        diversify_by_source(&mut rows);
        let ids: Vec<i64> = rows.iter().map(|r| r.row.chunk_id).collect();
        assert_eq!(ids, vec![1, 3, 2]);

        let mut single = vec![sample_row(1, 2.0), sample_row(2, 1.0)];
        diversify_by_source(&mut single);
        assert_eq!(single[0].row.chunk_id, 1);
        assert_eq!(single[1].row.chunk_id, 2);

        // Linear RRF diversity must not let a weak single-hit source jump over
        // a much stronger dual-list RRF score.
        let mut rrf_tb1 = sample_row(1, 0.033);
        rrf_tb1.row.source_file = "textbook.pdf".into();
        let mut rrf_tb2 = sample_row(2, 0.032);
        rrf_tb2.row.source_file = "textbook.pdf".into();
        let mut rrf_weak = sample_row(3, 0.016);
        rrf_weak.row.source_file = "other.pdf".into();
        let mut rrf_rows = vec![rrf_tb1, rrf_tb2, rrf_weak];
        diversify_by_source_rrf(&mut rrf_rows);
        assert_eq!(
            rrf_rows.iter().map(|r| r.row.chunk_id).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
    }

    #[test]
    fn cancel_advances_generation_and_blocks_stale_progress() {
        {
            let mut job = lock_unpoisoned(&RERANK_JOB);
            job.generation = 7;
            job.state = "downloading".to_string();
            job.received = 100;
            job.total = RERANKER_TOTAL_BYTES;
            job.error = None;
            job.cancel = Arc::new(AtomicBool::new(false));
        }

        ai_reranker_download_cancel().expect("cancel");
        {
            let job = lock_unpoisoned(&RERANK_JOB);
            assert_eq!(job.state, "cancelled");
            assert_eq!(job.generation, 8);
            assert!(job.cancel.load(Ordering::Relaxed));
        }

        // A late chunk callback from the cancelled worker must be ignored.
        assert!(!set_job_progress_for_generation(
            7,
            "downloading",
            200,
            RERANKER_TOTAL_BYTES,
            None,
        ));
        let job = lock_unpoisoned(&RERANK_JOB);
        assert_eq!(job.state, "cancelled");
        assert_eq!(job.received, 100);
    }

    #[test]
    fn candidate_pool_expands_for_small_top_k_and_caps_cleanly() {
        assert_eq!(candidate_pool_size(1), 24);
        assert_eq!(candidate_pool_size(6), 24);
        assert_eq!(candidate_pool_size(10), 40);
        assert_eq!(candidate_pool_size(50), 64);
    }

    #[test]
    fn apply_rerank_order_promotes_higher_rerank_scores_and_truncates() {
        let candidates = vec![
            sample_row(10, 0.016),
            sample_row(20, 0.015),
            sample_row(30, 0.014),
            sample_row(40, 0.013),
        ];
        // Cross-encoder ranks chunk index 2 first and index 0 second, dropping low scores.
        let reranked = vec![(2, 4.25_f32), (0, 1.10_f32), (3, -0.5_f32), (1, -2.0_f32)];
        let ordered = apply_rerank_order(candidates, &reranked, 2);

        assert_eq!(ordered.len(), 2);
        assert_eq!(ordered[0].row.chunk_id, 30);
        assert!((ordered[0].score - 4.25).abs() < 1e-6);
        assert_eq!(ordered[1].row.chunk_id, 10);
        assert!((ordered[1].score - 1.10).abs() < 1e-6);
    }

    #[test]
    fn apply_rerank_order_ignores_out_of_bounds_or_duplicate_indices() {
        let candidates = vec![sample_row(1, 0.5), sample_row(2, 0.4)];
        let reranked = vec![(99, 9.0), (1, 2.0), (1, 1.5), (0, 0.5)];
        let ordered = apply_rerank_order(candidates, &reranked, 2);

        assert_eq!(ordered.len(), 2);
        assert_eq!(ordered[0].row.chunk_id, 2);
        assert_eq!(ordered[1].row.chunk_id, 1);
    }
}
