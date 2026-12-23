//! AI v3 stack: bundled llama-server sidecar engine, GGUF downloader.
//!
//! See `docs/AI_V3_STATUS.md` for current architecture and lifecycle notes.

pub mod catalog;
pub mod client;
pub mod downloader;
pub mod embeddings;
pub mod engine;
pub mod hardware;
mod http_download;
pub mod reranker;
mod stream;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use downloader::DownloadJob;
use engine::EngineState;

// ort allows one environment per process. Share it across fastembed and OCR
// regardless of which feature is used first. Sessions remain independently owned.
pub(crate) fn onnx_environment() -> Result<ort::environment::Environment, String> {
    static ENV: std::sync::OnceLock<Result<ort::environment::Environment, String>> = std::sync::OnceLock::new();
    ENV.get_or_init(|| ort::init().with_telemetry(false).build().map_err(|e| e.to_string())).clone()
}

/// Tauri-managed state for the whole AI stack.
pub struct AiState {
    pub engine: Mutex<EngineState>,
    /// Serializes engine start/retry/shutdown transitions without being held during readiness waits.
    pub start_lock: Mutex<()>,
    pub downloads: Mutex<HashMap<String, DownloadJob>>,
    pub stream_cancels: Mutex<HashMap<String, Arc<stream::Cancellation>>>,
    /// User-chosen default model ("Use" in settings); persisted by the frontend
    /// UI settings and restored on startup via `ai_set_selected_model`.
    pub selected_model: Mutex<Option<String>>,
}

impl AiState {
    pub fn new() -> Self {
        Self {
            engine: Mutex::new(EngineState::new()),
            start_lock: Mutex::new(()),
            downloads: Mutex::new(HashMap::new()),
            stream_cancels: Mutex::new(HashMap::new()),
            selected_model: Mutex::new(None),
        }
    }

    pub fn selected(&self) -> Option<String> {
        let guard = lock_unpoisoned(&self.selected_model);
        guard.clone()
    }

    pub fn set_selected(&self, id: Option<String>) {
        let mut guard = lock_unpoisoned(&self.selected_model);
        *guard = id;
    }
}

/// Lock a `Mutex` without poisoning semantics: if a panic happened in some
/// other thread while the lock was held, recover the (possibly inconsistent)
/// data instead of panicking in every subsequent caller. A poisoned AI lock
/// would otherwise permanently brick the engine/downloader/embedder subsystem
/// for the rest of the session — the data behind these mutexes is always
/// rebuildable state, so recovery is strictly better than a cascade panic.
pub(crate) fn lock_unpoisoned<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}
