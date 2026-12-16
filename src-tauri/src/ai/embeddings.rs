//! In-process embeddings via fastembed/ONNX (CPU-only, docs/AI_V3_PLAN.md §3.5).
//!
//! Model: IBM Granite Embedding 311M Multilingual R2 (int8 ONNX, 768-dim,
//! Apache 2.0, CLS pooling, no query/document prefixes, 32K context,
//! German explicitly in the enhanced-retrieval language set).
//! Weights auto-download on first RAG index into app_data_dir/emb-models/ —
//! never bundled, never a separate process, never touches the GPU.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::Duration;

use fastembed::{InitOptionsUserDefined, TextEmbedding, TokenizerFiles, UserDefinedEmbeddingModel};
use serde::Serialize;
use tauri::Emitter;
use tauri::Manager;

use super::http_download::{download_verified_file, part_path, VerifiedDownload};
use super::lock_unpoisoned;

/// Stored in the SubjectDB `meta` table; changing it triggers a re-index.
pub const EMBEDDER_ID: &str = "granite-embedding-311m-multilingual-r2-q8";

/// (url, sha256) — verified 2026-10-18 via HF API (LFS oids) / local hashing.
const ONNX_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/onnx/model_quint8_avx2.onnx";
const ONNX_SHA: &str = "f1fdd44e7e1ac51f12ab7957c7bd092e064d596c288513bf9d326842f669edee";
const TOKENIZER_URL: &str =
    "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/tokenizer.json";
const TOKENIZER_SHA: &str = "0087c868b33bad550a78a08d19798cfd7f713cde4f020803b8f51f405503e15f";
const TOKENIZER_CONFIG_URL: &str =
    "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/tokenizer_config.json";
const TOKENIZER_CONFIG_SHA: &str =
    "7947bdf0378520e69ca412b8c4dacd1cffa8aef099f851fdd5c65aa27c6b36a0";
const SPECIAL_TOKENS_URL: &str =
    "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/special_tokens_map.json";
const SPECIAL_TOKENS_SHA: &str = "cb9e60dcf4d8d314315cb3e761fe4c2e664fda8dbf66d7815372b2639e381182";
const CONFIG_URL: &str =
    "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/config.json";
const CONFIG_SHA: &str = "e1e3fc842a8e0537e25d6e4c93879698b92ae96722e8c162bef334b57978a3b0";

/// Cap per-input length; Granite supports 32K but our chunks are 256-512 tokens.
const MAX_LENGTH: usize = 512;

/// Base directory for embedding-model files (also used by diagnose).
pub fn emb_models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("emb-models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Per-embedder subdirectory so files from older models never collide.
fn model_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = emb_models_dir(app)?.join("granite-311m-r2");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Progress payload for the `embed-model-download` event.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EmbedModelDownloadEvent {
    file: String,
    state: String, // downloading | verifying | completed | failed
    received: u64,
    total: u64,
    error: Option<String>,
}

struct EmbedDownloadJobState {
    active: bool,
    generation: u64,
    cancel: Arc<AtomicBool>,
}

impl Default for EmbedDownloadJobState {
    fn default() -> Self {
        Self {
            active: false,
            generation: 0,
            cancel: Arc::new(AtomicBool::new(false)),
        }
    }
}

static EMBED_DOWNLOAD_JOB: LazyLock<Mutex<EmbedDownloadJobState>> =
    LazyLock::new(|| Mutex::new(EmbedDownloadJobState::default()));

/// Emit a progress event only while `generation` still identifies the active
/// download. Holding the job lock across the check + emit guarantees a
/// cancelled worker cannot publish a "downloading" event after the cancel
/// command's terminal "cancelled" event.
fn emit_progress_for_generation(
    app: &tauri::AppHandle,
    generation: u64,
    file: &str,
    state: &str,
    received: u64,
    total: u64,
    error: Option<&str>,
) -> bool {
    let job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
    if !job.active || job.generation != generation {
        return false;
    }
    let _ = app.emit(
        "embed-model-download",
        EmbedModelDownloadEvent {
            file: file.to_string(),
            state: state.to_string(),
            received,
            total,
            error: error.map(str::to_string),
        },
    );
    true
}

fn finish_download_job(generation: u64) {
    let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
    if job.generation == generation {
        job.active = false;
    }
}

/// Cancel an in-flight embedding-model download. Advances the generation so
/// any late progress callback from the worker is ignored.
pub fn cancel_embed_model_download(app: &tauri::AppHandle) -> Result<(), String> {
    let cancelled = {
        let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
        if !job.active {
            false
        } else {
            job.cancel.store(true, Ordering::Relaxed);
            job.generation = job.generation.wrapping_add(1);
            job.active = false;
            true
        }
    };
    if cancelled {
        let _ = app.emit(
            "embed-model-download",
            EmbedModelDownloadEvent {
                file: String::new(),
                state: "cancelled".to_string(),
                received: 0,
                total: 0,
                error: None,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub fn ai_embed_download_cancel(app: tauri::AppHandle) -> Result<(), String> {
    cancel_embed_model_download(&app)
}

const EMB_DL_EMIT_EVERY: u64 = 5 * 1024 * 1024; // throttle progress events to ~5 MB steps

static EMB_DOWNLOAD_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(120))
        .build()
});

/// Download `url` into `dest` with resume + retry + SHA-256 verification, then
/// atomic rename. Never leaves a partial file behind that could later be
/// mistaken for a complete download (the `.part` file is verified first).
fn download_if_missing(
    app: &tauri::AppHandle,
    url: &str,
    sha: &str,
    dest: &Path,
    cancel: &AtomicBool,
    generation: u64,
) -> Result<(), String> {
    if dest.is_file() {
        return Ok(());
    }
    let part = part_path(dest);
    let file_label = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "embedding model file".to_string());

    let mut last_emit: Option<u64> = None;
    let result = download_verified_file(
        VerifiedDownload {
            agent: &EMB_DOWNLOAD_AGENT,
            url,
            size_hint: 0,
            part: &part,
            dest,
            sha,
            cancel: Some(cancel),
        },
        |received, total| {
            let should_emit = match last_emit {
                None => true,
                Some(prev) => received.saturating_sub(prev) >= EMB_DL_EMIT_EVERY,
            };
            if should_emit
                && emit_progress_for_generation(
                    app,
                    generation,
                    &file_label,
                    "downloading",
                    received,
                    total,
                    None,
                )
            {
                last_emit = Some(received);
            }
        },
        || {
            emit_progress_for_generation(app, generation, &file_label, "verifying", 0, 0, None);
        },
    );

    match result {
        Ok(()) => {
            emit_progress_for_generation(app, generation, &file_label, "completed", 0, 0, None);
            Ok(())
        }
        Err(msg) if msg == "cancelled" => Err(msg),
        Err(msg) => {
            let formatted = format!("Embedding-model download failed for {file_label}: {msg}");
            emit_progress_for_generation(
                app,
                generation,
                &file_label,
                "failed",
                0,
                0,
                Some(&formatted),
            );
            Err(formatted)
        }
    }
}

fn embed_model_static() -> &'static Mutex<Option<TextEmbedding>> {
    static CELL: OnceLock<Mutex<Option<TextEmbedding>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(None))
}

fn embed_ensured_static() -> &'static Mutex<Option<String>> {
    static CELL: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(None))
}

/// Serializes concurrent embedder initialization (scan import + chat query can
/// overlap). Without it, two callers download into the same `.part` file and
/// interleave writes — a full-size file with garbage bytes that fails SHA-256.
fn embed_init_lock() -> &'static Mutex<()> {
    static CELL: OnceLock<Mutex<()>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(()))
}

fn already_ensured(ensured_key: &str) -> bool {
    // Never hold both globals at once: today `embed_texts` only takes the
    // model lock, but nesting makes the lock order fragile.
    let ensured = {
        let guard = lock_unpoisoned(embed_ensured_static());
        guard.as_deref() == Some(ensured_key)
    };
    ensured && lock_unpoisoned(embed_model_static()).is_some()
}

/// The bge-m3 era left ~600 MB of ONNX files in the base emb-models dir.
/// Best-effort cleanup once the Granite model is ready.
fn cleanup_legacy_files(app: &tauri::AppHandle) {
    let Ok(base) = emb_models_dir(app) else {
        return;
    };
    for name in [
        "model_quantized.onnx",
        "tokenizer.json",
        "tokenizer_config.json",
        "special_tokens_map.json",
        "config.json",
    ] {
        let _ = std::fs::remove_file(base.join(name));
        let _ = std::fs::remove_file(base.join(format!("{name}.part")));
    }
}

/// Ensure weights exist + model session is built. Cheap after first call.
/// Must run on a blocking thread (download + session init on first use).
pub fn ensure_embedder(app: &tauri::AppHandle) -> Result<(), String> {
    let dir = model_dir(app)?;
    let ensured_key = dir.to_string_lossy().to_string();

    if already_ensured(&ensured_key) {
        return Ok(());
    }

    // First caller downloads + builds the session while holding the init lock;
    // concurrent callers block here, then hit the re-check below and return.
    let _init_guard = lock_unpoisoned(embed_init_lock());
    if already_ensured(&ensured_key) {
        return Ok(());
    }

    let onnx_path = dir.join("model_quint8_avx2.onnx");
    let tokenizer_path = dir.join("tokenizer.json");
    let tokenizer_config_path = dir.join("tokenizer_config.json");
    let special_tokens_path = dir.join("special_tokens_map.json");
    let config_path = dir.join("config.json");

    let needs_download = [
        &onnx_path,
        &tokenizer_path,
        &tokenizer_config_path,
        &special_tokens_path,
        &config_path,
    ]
    .iter()
    .any(|path| !path.is_file());

    if needs_download {
        let (cancel, generation) = {
            let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
            job.generation = job.generation.wrapping_add(1);
            let cancel = Arc::new(AtomicBool::new(false));
            job.cancel = cancel.clone();
            job.active = true;
            (cancel, job.generation)
        };
        let download_result = (|| -> Result<(), String> {
            download_if_missing(app, ONNX_URL, ONNX_SHA, &onnx_path, &cancel, generation)?;
            download_if_missing(app, TOKENIZER_URL, TOKENIZER_SHA, &tokenizer_path, &cancel, generation)?;
            download_if_missing(
                app,
                TOKENIZER_CONFIG_URL,
                TOKENIZER_CONFIG_SHA,
                &tokenizer_config_path,
                &cancel,
                generation,
            )?;
            download_if_missing(
                app,
                SPECIAL_TOKENS_URL,
                SPECIAL_TOKENS_SHA,
                &special_tokens_path,
                &cancel,
                generation,
            )?;
            download_if_missing(app, CONFIG_URL, CONFIG_SHA, &config_path, &cancel, generation)?;
            Ok(())
        })();
        finish_download_job(generation);
        download_result?;
    }

    let tokenizer_files = TokenizerFiles {
        tokenizer_file: std::fs::read(&tokenizer_path).map_err(|e| e.to_string())?,
        config_file: std::fs::read(&config_path).map_err(|e| e.to_string())?,
        special_tokens_map_file: std::fs::read(&special_tokens_path).map_err(|e| e.to_string())?,
        tokenizer_config_file: std::fs::read(&tokenizer_config_path).map_err(|e| e.to_string())?,
    };
    let onnx_bytes = std::fs::read(&onnx_path).map_err(|e| e.to_string())?;

    let model = UserDefinedEmbeddingModel::new(onnx_bytes, tokenizer_files);
    // Granite uses CLS pooling, which is fastembed's default for user-defined
    // models — no `.with_pooling()` needed. No query/document prefixes either.
    let embedding = TextEmbedding::try_new_from_user_defined(
        model,
        InitOptionsUserDefined::new().with_max_length(MAX_LENGTH),
    )
    .map_err(|e| format!("Failed to initialize embedding model: {e}"))?;

    *lock_unpoisoned(embed_model_static()) = Some(embedding);
    *lock_unpoisoned(embed_ensured_static()) = Some(ensured_key);
    cleanup_legacy_files(app);
    Ok(())
}

/// Embed texts (documents and queries alike — Granite needs no prefixes) into
/// 768-dim vectors. Blocks the calling thread (spawn_blocking).
pub fn embed_texts(texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
    let mut guard = lock_unpoisoned(embed_model_static());
    let model = guard
        .as_mut()
        .ok_or_else(|| "Embedding model not initialized".to_string())?;
    let owned: Vec<String> = texts.to_vec();
    let vectors = model
        .embed(owned, None)
        .map_err(|e| format!("Embedding failed: {e}"))?;
    Ok(vectors.into_iter().map(|v| v.to_vec()).collect())
}
