//! In-process embeddings (CPU-only for ONNX; Metal GPU option for Qwen3 on macOS).
//!
//! Weights are explicit downloads managed from Settings → AI
//! ("Knowledge-base models"); nothing is bundled and nothing is downloaded
//! implicitly on import or query.
//!
//! - ONNX Runtime models via fastembed's `TextEmbedding` (CLS pooling):
//!   IBM Granite Embedding 311M R2 (int8, 768-dim) and BAAI BGE-M3 (int8,
//!   1024-dim).
//! - Qwen3-Embedding GGUF models via fastembed's candle backend
//!   (`Qwen3TextEmbedding`: last-token pooling + L2 normalization; queries get
//!   the official instruction prefix, documents do not).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use fastembed::{
    AutoDevicePolicy, InitOptionsUserDefined, Qwen3TextEmbedding, TextEmbedding, TokenizerFiles,
    UserDefinedEmbeddingModel,
};
use serde::Serialize;
use tauri::Manager;

use super::http_download::{download_verified_file, part_path, VerifiedDownload};
use super::lock_unpoisoned;

pub struct EmbedderAsset {
    pub file_name: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size_bytes: u64,
}

pub enum EmbedderBackend {
    /// ONNX Runtime model loaded through fastembed's `TextEmbedding`.
    Onnx {
        onnx_file: &'static str,
        /// Must match the tokenizer files listed in `assets`.
        max_length: usize,
    },
    /// Qwen3-Embedding GGUF model loaded through fastembed's candle
    /// `Qwen3TextEmbedding` (last-token pooling, grouped by token length).
    Qwen3Gguf {
        gguf_file: &'static str,
        max_length: usize,
    },
}

pub struct EmbedderSpec {
    /// Stable id persisted in UI settings and in the SubjectDB `meta` table.
    /// Changing it triggers a re-index.
    pub id: &'static str,
    /// Short name for backend error messages.
    pub name: &'static str,
    /// Subdirectory under `<app_data>/emb-models/`.
    pub subdir: &'static str,
    pub dimension: usize,
    pub backend: EmbedderBackend,
    pub total_bytes: u64,
    pub assets: &'static [EmbedderAsset],
    /// Instruction prepended to search queries only (never to indexed chunks).
    pub query_prefix: Option<&'static str>,
    /// Optional task-specific query instruction for exercise/worksheet queries.
    pub query_prefix_exercise: Option<&'static str>,
    /// Optional task-specific query instruction for solution/answer-key queries.
    pub query_prefix_solution: Option<&'static str>,
    /// Minimum cosine similarity for dense-only retrieval candidates. When
    /// keyword hits exist the dense list is left untouched; when there are no
    /// keyword hits this drops weak semantic noise and lets the caller abstain
    /// instead of returning unrelated chunks.
    pub dense_similarity_floor: f32,
}

/// Coarse query intent used to pick a task-specific embedding instruction
/// (ported from Lore `query_fields::query_intent_with_role`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QueryIntent {
    General,
    Exercise,
    Solution,
}

/// Detect whether a query asks for exercises/worksheets, solutions/answer
/// keys, or general content. Document embeddings remain unchanged.
pub fn detect_query_intent(query: &str, kind: Option<&str>, role: Option<&str>) -> QueryIntent {
    if role.is_some_and(|r| matches!(r.trim().to_ascii_lowercase().as_str(), "solution" | "solutions")) {
        return QueryIntent::Solution;
    }
    if let Some(kind) = kind {
        match kind.trim().to_ascii_lowercase().as_str() {
            "solution" | "solutions" => return QueryIntent::Solution,
            "exercise" | "exercises" => return QueryIntent::Exercise,
            _ => {}
        }
    }
    let lower = query.to_lowercase();
    let words: Vec<&str> = lower
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    let wants_exercise = words.iter().any(|word| {
        matches!(
            *word,
            "aufgabe"
                | "aufgaben"
                | "übung"
                | "übungen"
                | "uebung"
                | "uebungen"
                | "exercise"
                | "exercises"
                | "worksheet"
                | "arbeitsblatt"
                | "task"
                | "tasks"
                | "practice"
        )
    });
    let wants_solution = words.iter().any(|word| {
        matches!(
            *word,
            "lösung"
                | "lösungen"
                | "loesung"
                | "loesungen"
                | "musterlösung"
                | "musterloesung"
                | "solution"
                | "solutions"
                | "answer"
                | "answers"
                | "antwort"
                | "antworten"
        )
    }) || lower.contains("answer key")
        || lower.contains("solution key");
    match (wants_exercise, wants_solution) {
        (_, true) if !wants_exercise => QueryIntent::Solution,
        (true, false) => QueryIntent::Exercise,
        _ => QueryIntent::General,
    }
}

pub fn query_prefix_for(spec: &EmbedderSpec, intent: QueryIntent) -> Option<&'static str> {
    match intent {
        QueryIntent::Exercise => spec.query_prefix_exercise.or(spec.query_prefix),
        QueryIntent::Solution => spec.query_prefix_solution.or(spec.query_prefix),
        QueryIntent::General => spec.query_prefix,
    }
}

pub const DEFAULT_EMBEDDER_ID: &str = "granite-embedding-311m-multilingual-r2-q8";
pub const BGE_M3_ID: &str = "bge-m3-int8";
pub const QWEN3_06B_ID: &str = "qwen3-embedding-0.6b-q8";

/// Official Qwen3-Embedding retrieval instructions (queries only; trailing
/// space matches Lore `assets/models.json`).
pub const QWEN3_QUERY_PREFIX: &str =
    "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: ";
pub const QWEN3_QUERY_PREFIX_EXERCISE: &str =
    "Instruct: Retrieve exercises, worksheet tasks or practice questions matching the topic.\nQuery: ";
pub const QWEN3_QUERY_PREFIX_SOLUTION: &str =
    "Instruct: Retrieve answer keys or model solutions for this exercise.\nQuery: ";

// IBM Granite Embedding 311M Multilingual R2 (Apache 2.0) — pinned via HF API.
const GRANITE_ONNX_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/onnx/model_quint8_avx2.onnx";
const GRANITE_ONNX_SHA: &str = "f1fdd44e7e1ac51f12ab7957c7bd092e064d596c288513bf9d326842f669edee";
const GRANITE_TOKENIZER_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/tokenizer.json";
const GRANITE_TOKENIZER_SHA: &str = "0087c868b33bad550a78a08d19798cfd7f713cde4f020803b8f51f405503e15f";
const GRANITE_TOKENIZER_CONFIG_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/tokenizer_config.json";
const GRANITE_TOKENIZER_CONFIG_SHA: &str =
    "7947bdf0378520e69ca412b8c4dacd1cffa8aef099f851fdd5c65aa27c6b36a0";
const GRANITE_SPECIAL_TOKENS_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/special_tokens_map.json";
const GRANITE_SPECIAL_TOKENS_SHA: &str =
    "cb9e60dcf4d8d314315cb3e761fe4c2e664fda8dbf66d7815372b2639e381182";
const GRANITE_CONFIG_URL: &str = "https://huggingface.co/ibm-granite/granite-embedding-311m-multilingual-r2/resolve/main/config.json";
const GRANITE_CONFIG_SHA: &str = "e1e3fc842a8e0537e25d6e4c93879698b92ae96722e8c162bef334b57978a3b0";

// BAAI BGE-M3 (MIT) int8 ONNX from Xenova/bge-m3 — pinned via HF API.
const BGE_M3_ONNX_URL: &str =
    "https://huggingface.co/Xenova/bge-m3/resolve/main/onnx/model_int8.onnx";
const BGE_M3_ONNX_SHA: &str = "a206e10e995aa2a833924bcd725ba5dd6c3425cd34bac3cf2b5677cd2a1c51d6";
const BGE_M3_TOKENIZER_URL: &str =
    "https://huggingface.co/Xenova/bge-m3/resolve/main/tokenizer.json";
const BGE_M3_TOKENIZER_SHA: &str = "6710678b12670bc442b99edc952c4d996ae309a7020c1fa0096dd245c2faf790";
const BGE_M3_TOKENIZER_CONFIG_URL: &str =
    "https://huggingface.co/Xenova/bge-m3/resolve/main/tokenizer_config.json";
const BGE_M3_TOKENIZER_CONFIG_SHA: &str =
    "7e4c1cc848840aeccdd763458c18dd525eb0f795c992e00ebe9c28554e7db2d4";
const BGE_M3_SPECIAL_TOKENS_URL: &str =
    "https://huggingface.co/Xenova/bge-m3/resolve/main/special_tokens_map.json";
const BGE_M3_SPECIAL_TOKENS_SHA: &str =
    "8c785abebea9ae3257b61681b4e6fd8365ceafde980c21970d001e834cf10835";
const BGE_M3_CONFIG_URL: &str = "https://huggingface.co/Xenova/bge-m3/resolve/main/config.json";
const BGE_M3_CONFIG_SHA: &str = "734a79bf12d388c1467a4e3ab625f45de7f6906cffcfb93a1eca1787504bed95";

// Qwen3-Embedding 0.6B (Apache 2.0) Q8_0 GGUF + tokenizer.json from Qwen.
const QWEN3_06B_GGUF_URL: &str = "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/main/Qwen3-Embedding-0.6B-Q8_0.gguf";
const QWEN3_06B_GGUF_SHA: &str =
    "06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439";
const QWEN3_06B_TOKENIZER_URL: &str =
    "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B/resolve/main/tokenizer.json";
const QWEN3_06B_TOKENIZER_SHA: &str =
    "def76fb086971c7867b829c23a26261e38d9d74e02139253b38aeb9df8b4b50a";

static GRANITE_ASSETS: &[EmbedderAsset] = &[
    EmbedderAsset {
        file_name: "model_quint8_avx2.onnx",
        url: GRANITE_ONNX_URL,
        sha256: GRANITE_ONNX_SHA,
        size_bytes: 313_421_909,
    },
    EmbedderAsset {
        file_name: "tokenizer.json",
        url: GRANITE_TOKENIZER_URL,
        sha256: GRANITE_TOKENIZER_SHA,
        size_bytes: 33_384_821,
    },
    EmbedderAsset {
        file_name: "tokenizer_config.json",
        url: GRANITE_TOKENIZER_CONFIG_URL,
        sha256: GRANITE_TOKENIZER_CONFIG_SHA,
        size_bytes: 1_155_500,
    },
    EmbedderAsset {
        file_name: "special_tokens_map.json",
        url: GRANITE_SPECIAL_TOKENS_URL,
        sha256: GRANITE_SPECIAL_TOKENS_SHA,
        size_bytes: 694,
    },
    EmbedderAsset {
        file_name: "config.json",
        url: GRANITE_CONFIG_URL,
        sha256: GRANITE_CONFIG_SHA,
        size_bytes: 1_191,
    },
];

static BGE_M3_ASSETS: &[EmbedderAsset] = &[
    EmbedderAsset {
        file_name: "model_int8.onnx",
        url: BGE_M3_ONNX_URL,
        sha256: BGE_M3_ONNX_SHA,
        size_bytes: 568_456_694,
    },
    EmbedderAsset {
        file_name: "tokenizer.json",
        url: BGE_M3_TOKENIZER_URL,
        sha256: BGE_M3_TOKENIZER_SHA,
        size_bytes: 17_082_821,
    },
    EmbedderAsset {
        file_name: "tokenizer_config.json",
        url: BGE_M3_TOKENIZER_CONFIG_URL,
        sha256: BGE_M3_TOKENIZER_CONFIG_SHA,
        size_bytes: 1_173,
    },
    EmbedderAsset {
        file_name: "special_tokens_map.json",
        url: BGE_M3_SPECIAL_TOKENS_URL,
        sha256: BGE_M3_SPECIAL_TOKENS_SHA,
        size_bytes: 964,
    },
    EmbedderAsset {
        file_name: "config.json",
        url: BGE_M3_CONFIG_URL,
        sha256: BGE_M3_CONFIG_SHA,
        size_bytes: 770,
    },
];

static QWEN3_06B_ASSETS: &[EmbedderAsset] = &[
    EmbedderAsset {
        file_name: "Qwen3-Embedding-0.6B-Q8_0.gguf",
        url: QWEN3_06B_GGUF_URL,
        sha256: QWEN3_06B_GGUF_SHA,
        size_bytes: 639_150_592,
    },
    EmbedderAsset {
        file_name: "tokenizer.json",
        url: QWEN3_06B_TOKENIZER_URL,
        sha256: QWEN3_06B_TOKENIZER_SHA,
        size_bytes: 11_423_705,
    },
];

pub static EMBEDDERS: &[EmbedderSpec] = &[
    EmbedderSpec {
        id: DEFAULT_EMBEDDER_ID,
        name: "IBM Granite Embedding 311M R2",
        // Keep the pre-existing directory name so Granite files downloaded by
        // earlier versions are detected without downloading again.
        subdir: "granite-311m-r2",
        dimension: 768,
        backend: EmbedderBackend::Onnx {
            onnx_file: "model_quint8_avx2.onnx",
            max_length: 512,
        },
        total_bytes: 313_421_909 + 33_384_821 + 1_155_500 + 694 + 1_191,
        assets: GRANITE_ASSETS,
        query_prefix: None,
        query_prefix_exercise: None,
        query_prefix_solution: None,
        dense_similarity_floor: 0.83,
    },
    EmbedderSpec {
        id: BGE_M3_ID,
        name: "BAAI BGE-M3",
        subdir: "bge-m3-int8",
        dimension: 1024,
        backend: EmbedderBackend::Onnx {
            onnx_file: "model_int8.onnx",
            // BGE-M3 supports 8K tokens; keeps long imported chunks untruncated.
            max_length: 8192,
        },
        total_bytes: 568_456_694 + 17_082_821 + 1_173 + 964 + 770,
        assets: BGE_M3_ASSETS,
        query_prefix: None,
        query_prefix_exercise: None,
        query_prefix_solution: None,
        dense_similarity_floor: 0.45,
    },
    EmbedderSpec {
        id: QWEN3_06B_ID,
        name: "Qwen3-Embedding 0.6B",
        subdir: "qwen3-embedding-0.6b-q8",
        dimension: 1024,
        backend: EmbedderBackend::Qwen3Gguf {
            gguf_file: "Qwen3-Embedding-0.6B-Q8_0.gguf",
            max_length: 1024,
        },
        total_bytes: 639_150_592 + 11_423_705,
        assets: QWEN3_06B_ASSETS,
        query_prefix: Some(QWEN3_QUERY_PREFIX),
        query_prefix_exercise: Some(QWEN3_QUERY_PREFIX_EXERCISE),
        query_prefix_solution: Some(QWEN3_QUERY_PREFIX_SOLUTION),
        dense_similarity_floor: 0.45,
    },
];

pub fn find_embedder(id: &str) -> Option<&'static EmbedderSpec> {
    EMBEDDERS.iter().find(|spec| spec.id == id)
}

/// Cosine floor for dense-only retrieval, or 0.0 if disabled/unknown.
pub fn dense_floor_for(id: &str) -> f32 {
    find_embedder(id).map(|spec| spec.dense_similarity_floor).unwrap_or(0.0)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbedderModelStatusDto {
    pub id: String,
    pub downloaded: bool,
    pub state: String, // idle | queued | downloading | verifying | completed | failed | cancelled
    pub received: u64,
    pub total: u64,
    pub size_on_disk_bytes: u64,
    pub dimension: usize,
    pub error: Option<String>,
}

struct EmbedDownloadJobState {
    model_id: Option<String>,
    /// True while a worker thread owns the job (including until a cancelled
    /// worker has actually exited).
    active: bool,
    state: String,
    received: u64,
    total: u64,
    error: Option<String>,
    cancel: Arc<AtomicBool>,
    generation: u64,
}

impl Default for EmbedDownloadJobState {
    fn default() -> Self {
        Self {
            model_id: None,
            active: false,
            state: "idle".to_string(),
            received: 0,
            total: 0,
            error: None,
            cancel: Arc::new(AtomicBool::new(false)),
            generation: 0,
        }
    }
}

static EMBED_DOWNLOAD_JOB: LazyLock<Mutex<EmbedDownloadJobState>> =
    LazyLock::new(|| Mutex::new(EmbedDownloadJobState::default()));

static SELECTED_EMBEDDER: LazyLock<Mutex<Option<String>>> =
    LazyLock::new(|| Mutex::new(Some(DEFAULT_EMBEDDER_ID.to_string())));

enum LoadedEmbedder {
    Onnx {
        id: String,
        model: TextEmbedding,
        /// Second copy of the tokenizer used only to bucket chunks by token
        /// length before batching (fastembed keeps its own tokenizer private).
        length_tokenizer: tokenizers::Tokenizer,
    },
    Qwen3 {
        id: String,
        model: Box<Qwen3TextEmbedding>,
    },
}

impl LoadedEmbedder {
    fn id(&self) -> &str {
        match self {
            LoadedEmbedder::Onnx { id, .. } | LoadedEmbedder::Qwen3 { id, .. } => id,
        }
    }
}

fn embed_model_static() -> &'static Mutex<Option<LoadedEmbedder>> {
    static CELL: LazyLock<Mutex<Option<LoadedEmbedder>>> = LazyLock::new(|| Mutex::new(None));
    &CELL
}

/// Serializes loading + removal of models against each other.
fn embed_init_lock() -> &'static Mutex<()> {
    static CELL: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
    &CELL
}

/// Base directory for embedding-model files (also used by the reranker and diagnose).
pub fn emb_models_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("emb-models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn all_assets_present(spec: &EmbedderSpec, dir: &Path) -> bool {
    spec.assets
        .iter()
        .all(|asset| dir.join(asset.file_name).is_file())
}

fn dir_bytes_on_disk(spec: &EmbedderSpec, dir: &Path) -> u64 {
    spec.assets
        .iter()
        .filter_map(|asset| std::fs::metadata(dir.join(asset.file_name)).ok())
        .map(|meta| meta.len())
        .sum()
}

/// The currently selected knowledge-base embedder id (validated against the catalog).
pub fn selected_embedder_id() -> Result<String, String> {
    let guard = lock_unpoisoned(&SELECTED_EMBEDDER);
    guard
        .as_deref()
        .filter(|id| find_embedder(id).is_some())
        .map(str::to_string)
        .ok_or_else(|| {
            "No knowledge-base embedding model is selected. Download and choose one in Settings → AI."
                .to_string()
        })
}

pub fn set_selected_embedder_id(embedder_id: Option<String>) -> Result<(), String> {
    if let Some(id) = embedder_id.as_deref() {
        if find_embedder(id).is_none() {
            return Err(format!("Unknown embedding model: {id}"));
        }
    }
    *lock_unpoisoned(&SELECTED_EMBEDDER) = embedder_id;
    Ok(())
}

/// Remember the UI-selected knowledge-base embedder without loading it.
#[tauri::command]
pub fn ai_set_embedder_model(embedder_id: Option<String>) -> Result<(), String> {
    set_selected_embedder_id(embedder_id)
}

/// The bge-m3 era left ~600 MB of ONNX files in the base emb-models dir.
/// Best-effort cleanup once an embedder is ready.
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

/// Load a Qwen3 GGUF embedding model. On macOS, try fastembed's custom Metal
/// kernels on the Apple Silicon GPU first (about 6× faster than CPU in the
/// lab benchmark); validate with a tiny embedding and fall back to CPU if
/// Metal is unavailable or a kernel fails. Other platforms use CPU.
fn load_qwen3_embedder(
    gguf_path: &Path,
    tokenizer_path: &Path,
    max_length: usize,
    name: &str,
) -> Result<Qwen3TextEmbedding, String> {
    #[cfg(target_os = "macos")]
    match candle_core::Device::new_metal(0) {
        Ok(device) => match Qwen3TextEmbedding::from_gguf(gguf_path, tokenizer_path, &device, max_length) {
            Ok(model) => match model.embed(&["probe"]) {
                Ok(_) => {
                    eprintln!("[embeddings] {name}: using Metal GPU (Apple Silicon)");
                    return Ok(model);
                }
                Err(err) => eprintln!(
                    "[embeddings] {name}: Metal self-test failed, falling back to CPU: {err}"
                ),
            },
            Err(err) => eprintln!(
                "[embeddings] {name}: Metal init failed, falling back to CPU: {err}"
            ),
        },
        Err(err) => {
            eprintln!("[embeddings] {name}: Metal device unavailable, falling back to CPU: {err}")
        }
    }
    Qwen3TextEmbedding::from_gguf(
        gguf_path,
        tokenizer_path,
        &candle_core::Device::Cpu,
        max_length,
    )
    .map_err(|e| format!("Failed to initialize embedding model {name}: {e}"))
}

/// Load the requested embedder from already-downloaded local files and cache
/// its session. Never downloads anything. Must run on a blocking thread.
pub fn ensure_embedder_for(app: &tauri::AppHandle, embedder_id: &str) -> Result<(), String> {
    let spec = find_embedder(embedder_id)
        .ok_or_else(|| format!("Unknown embedding model: {embedder_id}"))?;

    {
        let cache = lock_unpoisoned(embed_model_static());
        if cache.as_ref().is_some_and(|loaded| loaded.id() == spec.id) {
            return Ok(());
        }
    }

    let _init_guard = lock_unpoisoned(embed_init_lock());
    {
        let cache = lock_unpoisoned(embed_model_static());
        if cache.as_ref().is_some_and(|loaded| loaded.id() == spec.id) {
            return Ok(());
        }
    }

    let dir = emb_models_dir(app)?.join(spec.subdir);
    let loaded = load_embedder(spec, &dir)?;
    *lock_unpoisoned(embed_model_static()) = Some(loaded);
    cleanup_legacy_files(app);
    Ok(())
}

fn load_embedder(spec: &EmbedderSpec, dir: &Path) -> Result<LoadedEmbedder, String> {
    if !all_assets_present(spec, dir) {
        return Err(format!(
            "The knowledge-base embedding model \"{}\" is not downloaded. Download it under Settings → AI → Knowledge-base models.",
            spec.name
        ));
    }

    let loaded = match &spec.backend {
        EmbedderBackend::Onnx {
            onnx_file,
            max_length,
        } => {
            let read = |name: &str| -> Result<Vec<u8>, String> {
                std::fs::read(dir.join(name))
                    .map_err(|e| format!("Failed to read embedding-model file {name}: {e}"))
            };
            let tokenizer_files = TokenizerFiles {
                tokenizer_file: read("tokenizer.json")?,
                config_file: read("config.json")?,
                special_tokens_map_file: read("special_tokens_map.json")?,
                tokenizer_config_file: read("tokenizer_config.json")?,
            };
            let onnx_bytes = read(onnx_file)?;
            let length_tokenizer = tokenizers::from_file(dir.join("tokenizer.json"))
                .map_err(|e| format!("Failed to load embedding tokenizer: {e}"))?;
            let model = UserDefinedEmbeddingModel::new(onnx_bytes, tokenizer_files);
            // Catalog ONNX models use CLS pooling (fastembed's default for
            // user-defined models) and need no query/document prefixes.
            let embedding = TextEmbedding::try_new_from_user_defined(
                model,
                InitOptionsUserDefined::new()
                    .with_environment(super::onnx_environment()?)
                    .with_max_length(*max_length)
                    // Always run embeddings on the CPU: auto device selection
                    // would register CoreML on macOS and can stall/hog memory.
                    .with_auto_device(AutoDevicePolicy::PreferCPU),
            )
            .map_err(|e| format!("Failed to initialize embedding model {}: {e}", spec.name))?;
            LoadedEmbedder::Onnx {
                id: spec.id.to_string(),
                model: embedding,
                length_tokenizer,
            }
        }
        EmbedderBackend::Qwen3Gguf {
            gguf_file,
            max_length,
        } => {
            let model = load_qwen3_embedder(
                &dir.join(gguf_file),
                &dir.join("tokenizer.json"),
                *max_length,
                spec.name,
            )?;
            LoadedEmbedder::Qwen3 {
                id: spec.id.to_string(),
                model: Box::new(model),
            }
        }
    };

    Ok(loaded)
}

// Keep a real session resident across the OCR replay without app state,
// downloads, cache changes or legacy-file cleanup in the supplied directory.
#[cfg(test)]
pub(crate) fn replay_embedder(dir: &Path) -> impl FnMut(Vec<String>) -> Vec<Vec<f32>> {
    let spec = find_embedder(DEFAULT_EMBEDDER_ID).unwrap();
    let LoadedEmbedder::Onnx { mut model, .. } = load_embedder(spec, dir).unwrap() else {
        panic!("OCR replay requires the Granite ONNX embedder");
    };
    move |texts| model.embed(texts, Some(32)).unwrap()
}

fn embed_loaded(
    app: &tauri::AppHandle,
    embedder_id: &str,
    texts: &[String],
    is_query: bool,
    intent: QueryIntent,
) -> Result<Vec<Vec<f32>>, String> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    ensure_embedder_for(app, embedder_id)?;
    let spec = find_embedder(embedder_id)
        .ok_or_else(|| format!("Unknown embedding model: {embedder_id}"))?;
    let prepared: Vec<String> = if is_query {
        match query_prefix_for(spec, intent) {
            Some(prefix) => texts.iter().map(|t| format!("{prefix}{t}")).collect(),
            None => texts.to_vec(),
        }
    } else {
        texts.to_vec()
    };

    let mut guard = lock_unpoisoned(embed_model_static());
    let loaded = guard
        .as_mut()
        .filter(|loaded| loaded.id() == embedder_id)
        .ok_or_else(|| "Embedding model not loaded".to_string())?;
    match loaded {
        LoadedEmbedder::Onnx { model, .. } => {
            let vectors = model
                .embed(prepared, None)
                .map_err(|e| format!("Embedding failed: {e}"))?;
            Ok(vectors.into_iter().map(|v| v.to_vec()).collect())
        }
        LoadedEmbedder::Qwen3 { model, .. } => {
            let refs: Vec<&str> = prepared.iter().map(String::as_str).collect();
            model
                .embed(&refs)
                .map_err(|e| format!("Embedding failed: {e}"))
        }
    }
}

/// Batch sizes used while indexing a document. Small enough that a scan
/// cancel takes at most one batch; ONNX models additionally reorder chunks by
/// token length across the whole document so padding waste stays near 2%.
fn scan_batch_size(spec: &EmbedderSpec) -> usize {
    match &spec.backend {
        EmbedderBackend::Onnx { .. } => 32,
        // Candle Qwen3 runs grouped-by-length forwards; 8 keeps cancel latency
        // around one batch (~6 s) on CPU.
        EmbedderBackend::Qwen3Gguf { .. } => 8,
    }
}

/// Embed all chunks of one document in the order of `texts`, checking
/// `cancel` between batches. Never downloads anything. Blocks the calling
/// thread (must run on the blocking pool).
pub fn embed_document_for(
    app: &tauri::AppHandle,
    embedder_id: &str,
    texts: &[String],
    cancel: Option<&AtomicBool>,
) -> Result<Vec<Vec<f32>>, String> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    let spec = find_embedder(embedder_id)
        .ok_or_else(|| format!("Unknown embedding model: {embedder_id}"))?;
    ensure_embedder_for(app, embedder_id)?;
    let batch_size = scan_batch_size(spec);
    let mut out: Vec<Vec<f32>> = vec![Vec::new(); texts.len()];

    match &spec.backend {
        EmbedderBackend::Onnx { max_length, .. } => {
            // Length-bucket the whole document: batching adjacent token
            // lengths cuts ONNX padding from ~1.3x to ~1.02x without changing
            // any vector (attention masks still apply per sequence).
            let lengths: Vec<usize> = {
                let guard = lock_unpoisoned(embed_model_static());
                let tokenizer = match guard.as_ref() {
                    Some(LoadedEmbedder::Onnx {
                        id,
                        length_tokenizer,
                        ..
                    }) if id == embedder_id => length_tokenizer,
                    _ => return Err("Embedding model not loaded".to_string()),
                };
                let mut lengths = Vec::with_capacity(texts.len());
                for text in texts {
                    if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
                        return Err("cancelled".to_string());
                    }
                    let encodings = tokenizer
                        .encode(text.as_str(), &tokenizers::EncodeOptions::default())
                        .wait()
                        .map_err(|e| format!("Failed to tokenize chunk: {e}"))?;
                    let len = encodings
                        .first()
                        .map(|enc| enc.ids().len())
                        .unwrap_or(0)
                        .clamp(1, *max_length);
                    lengths.push(len);
                }
                lengths
            };
            let mut order: Vec<usize> = (0..texts.len()).collect();
            order.sort_unstable_by_key(|&idx| (lengths[idx], idx));

            for (chunk_no, batch_indices) in order.chunks(batch_size).enumerate() {
                if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
                    return Err("cancelled".to_string());
                }
                ensure_embedder_for(app, embedder_id)?;
                let batch: Vec<String> = batch_indices
                    .iter()
                    .map(|&idx| texts[idx].clone())
                    .collect();
                let mut guard = lock_unpoisoned(embed_model_static());
                let result = match guard.as_mut() {
                    Some(LoadedEmbedder::Onnx { id, model, .. }) if id == embedder_id => model
                        .embed(batch, None)
                        .map_err(|e| format!("Embedding failed: {e}"))?,
                    _ => return Err("Embedding model changed during import".to_string()),
                };
                drop(guard);
                if result.len() != batch_indices.len() {
                    return Err(format!(
                        "Embedding returned {} vectors for {} chunks (batch {chunk_no})",
                        result.len(),
                        batch_indices.len()
                    ));
                }
                for (&idx, vector) in batch_indices.iter().zip(result) {
                    out[idx] = vector.to_vec();
                }
            }
        }
        EmbedderBackend::Qwen3Gguf { .. } => {
            // Length-bucket batches (matching the ONNX path) to minimize padding;
            // output order is preserved because results scatter via `out[idx]`.
            let mut order: Vec<usize> = (0..texts.len()).collect();
            order.sort_by_key(|&idx| (texts[idx].len(), idx));
            for batch_indices in order.chunks(batch_size) {
                if cancel.is_some_and(|flag| flag.load(Ordering::Relaxed)) {
                    return Err("cancelled".to_string());
                }
                ensure_embedder_for(app, embedder_id)?;
                let batch: Vec<&str> = batch_indices
                    .iter()
                    .map(|&idx| texts[idx].as_str())
                    .collect();
                let mut guard = lock_unpoisoned(embed_model_static());
                let vectors = match guard.as_mut() {
                    Some(LoadedEmbedder::Qwen3 { id, model }) if id == embedder_id => model
                        .embed(&batch)
                        .map_err(|e| format!("Embedding failed: {e}"))?,
                    _ => return Err("Embedding model changed during import".to_string()),
                };
                drop(guard);
                if vectors.len() != batch_indices.len() {
                    return Err(format!(
                        "Embedding returned {} vectors for {} chunks",
                        vectors.len(),
                        batch_indices.len()
                    ));
                }
                for (&idx, vector) in batch_indices.iter().zip(vectors) {
                    out[idx] = vector;
                }
            }
        }
    }
    Ok(out)
}

/// Embed a single search query (applies the model's intent-specific query
/// prefix if required).
pub fn embed_query_for(
    app: &tauri::AppHandle,
    embedder_id: &str,
    query: &str,
) -> Result<Vec<f32>, String> {
    let intent = detect_query_intent(query, None, None);
    embed_loaded(app, embedder_id, &[query.to_string()], true, intent)?
        .into_iter()
        .next()
        .ok_or_else(|| "Embedding returned empty result".to_string())
}

static EMB_DOWNLOAD_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_per_read(Some(Duration::from_secs(120)))
        .build()
        .into()
});

/// Publish progress only while `generation` still identifies the active job.
fn set_job_progress_for_generation(
    generation: u64,
    state: &str,
    received: u64,
    total: u64,
    error: Option<String>,
) -> bool {
    let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
    if !job.active || job.generation != generation {
        return false;
    }
    job.state = state.to_string();
    job.received = received;
    job.total = total;
    job.error = error;
    true
}

fn download_missing_assets(
    spec: &EmbedderSpec,
    dir: &Path,
    cancel: &AtomicBool,
    generation: u64,
) -> Result<(), String> {
    let mut completed_base: u64 = spec
        .assets
        .iter()
        .filter(|asset| dir.join(asset.file_name).is_file())
        .map(|asset| asset.size_bytes)
        .sum();

    for asset in spec.assets {
        let dest = dir.join(asset.file_name);
        if dest.is_file() {
            continue;
        }
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelled".to_string());
        }
        let part = part_path(&dest);
        let base = completed_base;
        download_verified_file(
            VerifiedDownload {
                agent: &EMB_DOWNLOAD_AGENT,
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
                    (base + received).min(spec.total_bytes),
                    spec.total_bytes,
                    None,
                );
            },
            || {
                set_job_progress_for_generation(
                    generation,
                    "verifying",
                    (base + asset.size_bytes).min(spec.total_bytes),
                    spec.total_bytes,
                    None,
                );
            },
        )?;
        completed_base += asset.size_bytes;
    }
    Ok(())
}

fn status_for_spec(
    spec: &EmbedderSpec,
    dir: &Path,
    job: &EmbedDownloadJobState,
) -> EmbedderModelStatusDto {
    let downloaded = all_assets_present(spec, dir);
    let size_on_disk_bytes = dir_bytes_on_disk(spec, dir);
    let matching = job.model_id.as_deref() == Some(spec.id);
    let job_visible = matching
        && matches!(
            job.state.as_str(),
            "queued" | "downloading" | "verifying" | "failed" | "cancelled"
        );
    let (state, received, total, error) = if downloaded {
        (
            "completed".to_string(),
            spec.total_bytes,
            spec.total_bytes,
            None,
        )
    } else if job_visible {
        (
            job.state.clone(),
            job.received.min(spec.total_bytes),
            spec.total_bytes,
            job.error.clone(),
        )
    } else {
        (
            "idle".to_string(),
            size_on_disk_bytes,
            spec.total_bytes,
            None,
        )
    };
    EmbedderModelStatusDto {
        id: spec.id.to_string(),
        downloaded,
        state,
        received,
        total,
        size_on_disk_bytes,
        dimension: spec.dimension,
        error,
    }
}

/// Status of every catalog embedding model (files + active download progress).
pub fn embedder_statuses(app: &tauri::AppHandle) -> Result<Vec<EmbedderModelStatusDto>, String> {
    let base = emb_models_dir(app)?;
    let job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
    Ok(EMBEDDERS
        .iter()
        .map(|spec| status_for_spec(spec, &base.join(spec.subdir), &job))
        .collect())
}

#[tauri::command]
pub fn ai_embedder_models_status(
    app: tauri::AppHandle,
) -> Result<Vec<EmbedderModelStatusDto>, String> {
    embedder_statuses(&app)
}

/// Start downloading a catalog embedding model. Only one download runs at a
/// time; partial `.part` files resume on retry. Never called implicitly.
#[tauri::command]
pub fn ai_embedder_download_start(
    app: tauri::AppHandle,
    model_id: String,
) -> Result<Vec<EmbedderModelStatusDto>, String> {
    let spec = find_embedder(&model_id)
        .ok_or_else(|| format!("Unknown embedding model: {model_id}"))?;
    let dir = emb_models_dir(&app)?.join(spec.subdir);

    let (generation, cancel) = {
        let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
        if job.active {
            if job.model_id.as_deref() == Some(spec.id)
                && matches!(job.state.as_str(), "queued" | "downloading" | "verifying")
            {
                drop(job);
                return embedder_statuses(&app);
            }
            return Err(
                "Another embedding-model download is already in progress. Cancel it first."
                    .to_string(),
            );
        }
        if all_assets_present(spec, &dir) {
            job.model_id = Some(spec.id.to_string());
            job.state = "completed".to_string();
            job.received = spec.total_bytes;
            job.total = spec.total_bytes;
            job.error = None;
            drop(job);
            return embedder_statuses(&app);
        }
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        job.generation = job.generation.wrapping_add(1);
        let cancel = Arc::new(AtomicBool::new(false));
        job.cancel = cancel.clone();
        job.model_id = Some(spec.id.to_string());
        job.active = true;
        job.state = "queued".to_string();
        job.received = dir_bytes_on_disk(spec, &dir);
        job.total = spec.total_bytes;
        job.error = None;
        (job.generation, cancel)
    };

    std::thread::spawn(move || {
        let result = download_missing_assets(spec, &dir, &cancel, generation);
        let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
        // Only this job's worker clears `active`; a cancelled worker whose
        // generation was advanced leaves the terminal "cancelled" state intact.
        if job.generation == generation {
            job.active = false;
            match result {
                Ok(()) => {
                    job.state = "completed".to_string();
                    job.received = spec.total_bytes;
                    job.total = spec.total_bytes;
                    job.error = None;
                }
                Err(err) => {
                    let cancelled = err == "cancelled";
                    job.state = if cancelled { "cancelled" } else { "failed" }.to_string();
                    job.error = if cancelled { None } else { Some(err) };
                }
            }
        } else if job.model_id.as_deref() == Some(spec.id) {
            // Cancelled: keep the terminal cancelled state, just mark worker done.
            job.active = false;
        }
    });

    embedder_statuses(&app)
}

/// Cancel the active embedding-model download. Partial `.part` files stay on
/// disk so a later download can resume.
#[tauri::command]
pub fn ai_embedder_download_cancel() -> Result<(), String> {
    let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
    if job.active {
        job.cancel.store(true, Ordering::Relaxed);
        // Advance the generation so in-flight progress callbacks from the
        // cancelled worker cannot overwrite the terminal state.
        job.generation = job.generation.wrapping_add(1);
        job.state = "cancelled".to_string();
        job.error = None;
    }
    Ok(())
}

/// Remove a downloaded embedding model's files. Refuses while that model is
/// still downloading; releases the loaded session first (needed on Windows
/// so the file handles are not held during deletion).
#[tauri::command]
pub async fn ai_embedder_remove(
    app: tauri::AppHandle,
    model_id: String,
) -> Result<Vec<EmbedderModelStatusDto>, String> {
    let app_clone = app.clone();
    crate::ai::client::run_blocking(move || ai_embedder_remove_blocking(&app_clone, &model_id))
        .await?;
    embedder_statuses(&app)
}

fn ai_embedder_remove_blocking(app: &tauri::AppHandle, model_id: &str) -> Result<(), String> {
    let spec = find_embedder(model_id)
        .ok_or_else(|| format!("Unknown embedding model: {model_id}"))?;
    let _init_guard = lock_unpoisoned(embed_init_lock());
    {
        let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
        if job.active && job.model_id.as_deref() == Some(spec.id) {
            return Err(
                "Cancel the running embedding-model download before removing it.".to_string(),
            );
        }
        if job.model_id.as_deref() == Some(spec.id) {
            job.generation = job.generation.wrapping_add(1);
            job.model_id = None;
            job.state = "idle".to_string();
            job.received = 0;
            job.error = None;
        }
    }
    {
        let mut cache = lock_unpoisoned(embed_model_static());
        if cache.as_ref().is_some_and(|loaded| loaded.id() == spec.id) {
            *cache = None;
        }
    }
    let dir = emb_models_dir(app)?.join(spec.subdir);
    if dir.exists() {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Failed to remove embedding-model files: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_prefix_is_only_set_for_qwen3() {
        assert_eq!(find_embedder(DEFAULT_EMBEDDER_ID).unwrap().query_prefix, None);
        assert_eq!(find_embedder(BGE_M3_ID).unwrap().query_prefix, None);
        let qwen = find_embedder(QWEN3_06B_ID).unwrap();
        assert_eq!(query_prefix_for(qwen, QueryIntent::General), Some(QWEN3_QUERY_PREFIX));
        assert_eq!(query_prefix_for(qwen, QueryIntent::Exercise), Some(QWEN3_QUERY_PREFIX_EXERCISE));
        assert_eq!(query_prefix_for(qwen, QueryIntent::Solution), Some(QWEN3_QUERY_PREFIX_SOLUTION));
        assert!(QWEN3_QUERY_PREFIX.ends_with("Query: "));
    }

    #[test]
    fn detects_query_intent_for_exercises_and_solutions() {
        assert_eq!(detect_query_intent("Was ist die DDR?", None, None), QueryIntent::General);
        assert_eq!(detect_query_intent("Aufgaben zur Kubakrise", None, None), QueryIntent::Exercise);
        assert_eq!(detect_query_intent("Passive voice worksheet", None, None), QueryIntent::Exercise);
        assert_eq!(detect_query_intent("Lösungen Passive Voice", None, None), QueryIntent::Solution);
        assert_eq!(detect_query_intent("answer key passive", None, None), QueryIntent::Solution);
        assert_eq!(detect_query_intent("x", Some("exercise"), None), QueryIntent::Exercise);
        assert_eq!(detect_query_intent("x", Some("solution"), None), QueryIntent::Solution);
        assert_eq!(detect_query_intent("x", None, Some("solutions")), QueryIntent::Solution);
    }

    #[test]
    fn dense_similarity_floors_are_plausible() {
        for spec in EMBEDDERS {
            assert!(
                spec.dense_similarity_floor > 0.0 && spec.dense_similarity_floor < 1.0,
                "invalid dense floor for {}",
                spec.id
            );
        }
    }

    #[test]
    fn catalog_entries_have_valid_assets_and_totals() {
        let mut ids = std::collections::HashSet::new();
        for spec in EMBEDDERS {
            assert!(ids.insert(spec.id), "duplicate embedder id {}", spec.id);
            assert!(!spec.subdir.is_empty());
            assert!(spec.dimension > 0);
            let sum: u64 = spec.assets.iter().map(|asset| asset.size_bytes).sum();
            assert_eq!(sum, spec.total_bytes, "total_bytes mismatch for {}", spec.id);
            let primary = match &spec.backend {
                EmbedderBackend::Onnx { onnx_file, .. } => *onnx_file,
                EmbedderBackend::Qwen3Gguf { gguf_file, .. } => *gguf_file,
            };
            assert!(spec.assets.iter().any(|asset| asset.file_name == primary));
            assert!(
                spec.assets
                    .iter()
                    .any(|asset| asset.file_name == "tokenizer.json")
            );
            for asset in spec.assets {
                assert!(
                    asset.url.starts_with("https://"),
                    "{} must use https",
                    asset.file_name
                );
                assert_eq!(asset.sha256.len(), 64, "sha256 length for {}", asset.file_name);
                assert!(asset
                    .sha256
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
                assert!(asset.size_bytes > 0);
            }
        }
        assert!(find_embedder(DEFAULT_EMBEDDER_ID).is_some());
    }

    #[test]
    fn status_reports_downloaded_files_and_job_progress() {
        let spec = &EMBEDDERS[0];
        let dir = tempfile::tempdir().unwrap();
        let mut job = EmbedDownloadJobState::default();

        // Nothing on disk, no job for this model → idle.
        let idle = status_for_spec(spec, dir.path(), &job);
        assert!(!idle.downloaded);
        assert_eq!(idle.state, "idle");
        assert_eq!(idle.total, spec.total_bytes);
        assert_eq!(idle.dimension, spec.dimension);

        // Active download for this model → progress forwarded.
        job.model_id = Some(spec.id.to_string());
        job.active = true;
        job.state = "downloading".to_string();
        job.received = 1234;
        let downloading = status_for_spec(spec, dir.path(), &job);
        assert!(!downloading.downloaded);
        assert_eq!(downloading.state, "downloading");
        assert_eq!(downloading.received, 1234);

        // Cancelled/failed state stays visible but an unrelated model stays idle.
        job.state = "cancelled".to_string();
        job.active = false;
        let cancelled = status_for_spec(spec, dir.path(), &job);
        assert_eq!(cancelled.state, "cancelled");
        let other = status_for_spec(&EMBEDDERS[1], dir.path(), &job);
        assert_eq!(other.state, "idle");

        // All assets present → completed with full size even with stale job.
        for asset in spec.assets {
            std::fs::write(dir.path().join(asset.file_name), b"x").unwrap();
        }
        let done = status_for_spec(spec, dir.path(), &job);
        assert!(done.downloaded);
        assert_eq!(done.state, "completed");
        assert_eq!(done.received, spec.total_bytes);
        assert_eq!(done.size_on_disk_bytes, spec.assets.len() as u64);
    }

    #[test]
    fn cancel_advances_generation_and_blocks_stale_progress() {
        {
            let mut job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
            job.model_id = Some(DEFAULT_EMBEDDER_ID.to_string());
            job.active = true;
            job.generation = 7;
            job.state = "downloading".to_string();
            job.received = 100;
            job.total = 1000;
            job.error = None;
            job.cancel = Arc::new(AtomicBool::new(false));
        }
        ai_embedder_download_cancel().expect("cancel");
        {
            let job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
            assert_eq!(job.state, "cancelled");
            assert_eq!(job.generation, 8);
            assert!(job.cancel.load(Ordering::Relaxed));
        }
        assert!(!set_job_progress_for_generation(
            7,
            "downloading",
            200,
            1000,
            None
        ));
        {
            let job = lock_unpoisoned(&EMBED_DOWNLOAD_JOB);
            assert_eq!(job.state, "cancelled");
            assert_eq!(job.received, 100);
        }
        // Restore the shared default so other tests start clean.
        *lock_unpoisoned(&EMBED_DOWNLOAD_JOB) = EmbedDownloadJobState::default();
    }

    #[test]
    fn selected_embedder_rejects_unknown_ids_and_allows_clearing() {
        set_selected_embedder_id(Some(BGE_M3_ID.to_string())).unwrap();
        assert_eq!(selected_embedder_id().unwrap(), BGE_M3_ID);
        assert!(set_selected_embedder_id(Some("does-not-exist".to_string())).is_err());
        assert_eq!(selected_embedder_id().unwrap(), BGE_M3_ID);
        set_selected_embedder_id(None).unwrap();
        assert!(selected_embedder_id().is_err());
        set_selected_embedder_id(Some(DEFAULT_EMBEDDER_ID.to_string())).unwrap();
        assert_eq!(selected_embedder_id().unwrap(), DEFAULT_EMBEDDER_ID);
    }
}
