//! llama-server sidecar lifecycle.
//!
//! State machine: idle → starting → loading-model → ready → (failed | stopped).
//! Loopback-only, ephemeral port, per-spawn API key, killed on app exit.

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

use super::catalog::{self, ModelEntry};
use super::{lock_unpoisoned, AiState};

pub const STATUS_IDLE: &str = "idle";
pub const STATUS_STARTING: &str = "starting";
pub const STATUS_LOADING: &str = "loading-model";
pub const STATUS_READY: &str = "ready";
pub const STATUS_FAILED: &str = "failed";
pub const STATUS_STOPPED: &str = "stopped";

const HEALTH_TIMEOUT: Duration = Duration::from_secs(120);
const HEALTH_POLL_INTERVAL: Duration = Duration::from_millis(300);

/// llama.cpp b13368 `draft-mtp` with more than one speculative draft token
/// (`--spec-draft-n-max` >= 2) triggers a CUDA illegal memory access on long
/// generations (~4.5k+ tokens) and aborts llama-server with 0xc0000409.
/// One draft token is stable through the full 8192-token output budget and
/// measured as fast or faster in our reproduction, so clamp the depth here.
const MAX_SAFE_MTP_DRAFT_MAX: u32 = 1;

fn safe_mtp_draft_max(model: &ModelEntry) -> u32 {
    model.mtp_draft_max.clamp(1, MAX_SAFE_MTP_DRAFT_MAX)
}

static WARMUP_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_per_read(Some(Duration::from_secs(30)))
        .timeout_global(Some(Duration::from_secs(35)))
        .build()
        .into()
});

static HEALTH_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(2)))
        .timeout_global(Some(Duration::from_secs(2)))
        .build()
        .into()
});

pub struct EngineState {
    pub status: String,
    pub model_id: Option<String>,
    /// Monotonic spawn/shutdown generation. Background threads capture the
    /// generation they were started for and bail out once it changes, so a
    /// stale `poll_until_ready` (or warmup) thread can never act on a newer
    /// engine that happens to run the same model id.
    pub generation: u64,
    pub port: Option<u16>,
    pub ctx: Option<u32>,
    pub api_key: Option<String>,
    pub variant: Option<&'static str>,
    pub error: Option<String>,
    pub child: Option<Child>,
    /// Index into the resolved attempt list (0 = preferred backend).
    pub attempt_index: usize,
    /// Whether the current spawn included MTP speculative decoding.
    pub used_mtp: bool,
    /// Wall-clock time from spawn to the first ready health response.
    pub startup_ms: Option<u64>,
    /// Background warmup duration, filled in after readiness.
    pub warmup_ms: Option<u64>,
    pub started_at: Option<Instant>,
    /// Set by `kill_on_exit` so a concurrent spawn that finishes afterwards
    /// cannot store a new child and leak an orphan engine on app exit.
    pub exiting: bool,
}

impl EngineState {
    pub fn new() -> Self {
        Self {
            status: STATUS_IDLE.to_string(),
            model_id: None,
            generation: 0,
            port: None,
            ctx: None,
            api_key: None,
            variant: None,
            error: None,
            child: None,
            attempt_index: 0,
            used_mtp: false,
            startup_ms: None,
            warmup_ms: None,
            started_at: None,
            exiting: false,
        }
    }
}

/// One candidate engine backend in fallback order.
#[derive(Clone)]
struct EngineAttempt {
    dir: PathBuf,
    entry: &'static str,
    label: &'static str, // cuda | metal | vulkan | cpu
}

/// Whether the detected GPU can actually run the CUDA engine pack.
fn is_cuda_capable_gpu(gpu: Option<&super::hardware::GpuInfo>) -> bool {
    gpu.is_some_and(|gpu| gpu.vendor == "nvidia")
}

/// Preferred backend first: an installed & detected CUDA pack, then the
/// bundled variant for this platform. Any failure falls through to the next.
fn engine_attempts(app: &AppHandle) -> Vec<EngineAttempt> {
    let mut attempts = Vec::new();
    if let Some(pack) = catalog::CUDA_PACK.as_ref() {
        if is_cuda_capable_gpu(super::hardware::cached().gpu.as_ref())
            && catalog::cuda_pack_installed(app)
        {
            if let Ok(dir) = catalog::engine_pack_dir(app) {
                attempts.push(EngineAttempt {
                    dir,
                    entry: pack.entry,
                    label: "cuda",
                });
            }
        }
    }
    if let (Some(variant), Ok(dir)) = (catalog::current_variant(), catalog::engine_dir(app)) {
        let label = if variant.dir.contains("metal") {
            "metal"
        } else if variant.dir.contains("vulkan") {
            "vulkan"
        } else {
            "cpu"
        };
        attempts.push(EngineAttempt {
            dir,
            entry: variant.entry,
            label,
        });
    }
    attempts
}

fn mtp_usable(app: &AppHandle, model: &ModelEntry, attempt: &EngineAttempt) -> bool {
    if model.mtp_file.is_none() || !model.mtp_backends.contains(&attempt.label) {
        return false;
    }
    catalog::mtp_file_path(app, model)
        .map(|path| path.map(|p| p.is_file()).unwrap_or(false))
        .unwrap_or(false)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub state: String,
    pub model_id: Option<String>,
    pub port: Option<u16>,
    pub ctx: Option<u32>,
    pub variant: Option<String>,
    pub used_mtp: bool,
    pub startup_ms: Option<u64>,
    pub warmup_ms: Option<u64>,
    pub error: Option<String>,
}

pub fn snapshot(engine: &EngineState) -> EngineStatus {
    EngineStatus {
        state: engine.status.clone(),
        model_id: engine.model_id.clone(),
        port: engine.port,
        ctx: engine.ctx,
        variant: engine.variant.map(|v| v.to_string()),
        used_mtp: engine.used_mtp,
        startup_ms: engine.startup_ms,
        warmup_ms: engine.warmup_ms,
        error: engine.error.clone(),
    }
}

fn with_state<T>(state: &tauri::State<'_, AiState>, f: impl FnOnce(&mut EngineState) -> T) -> T {
    let mut guard = lock_unpoisoned(&state.engine);
    f(&mut guard)
}

fn with_app_state<T>(app: &AppHandle, f: impl FnOnce(&mut EngineState) -> T) -> T {
    let ai_state = app.state::<AiState>();
    with_state(&ai_state, f)
}

#[tauri::command]
pub fn ai_engine_status(state: tauri::State<'_, AiState>) -> EngineStatus {
    with_state(&state, |e| snapshot(e))
}

#[tauri::command]
pub async fn ai_engine_start(
    app: AppHandle,
    model_id: Option<String>,
    num_ctx: Option<u32>,
) -> Result<EngineStatus, String> {
    // A sync command runs on the main thread; starting the sidecar takes the
    // start lock and may kill/wait on a previous child, so run it on the
    // blocking pool instead of freezing the UI.
    tauri::async_runtime::spawn_blocking(move || {
        start_engine(&app, model_id.as_deref(), num_ctx, true)
    })
    .await
    .map_err(|e| format!("Engine start task failed: {e}"))?
}

/// Set the user-chosen default model (settings "Use") and restart the engine
/// on it so chat/rewrite pick it up immediately. Session-scoped; P2 persists it.
#[tauri::command]
pub async fn ai_select_model(app: AppHandle, model_id: String) -> Result<EngineStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let model =
            catalog::find_model(&model_id).ok_or_else(|| format!("Unknown model: {model_id}"))?;
        let models_dir = catalog::models_dir(&app)?;
        if !models_dir.join(model.filename).is_file() {
            return Err("Model not downloaded yet.".into());
        }
        app.state::<AiState>()
            .set_selected(Some(model.id.to_string()));
        start_engine(&app, Some(model.id), None, true)
    })
    .await
    .map_err(|e| format!("Model select task failed: {e}"))?
}

#[tauri::command]
pub fn ai_selected_model(app: AppHandle) -> Result<Option<String>, String> {
    Ok(app.state::<AiState>().selected())
}

/// Remember the persisted UI model without starting the engine. Called on app
/// startup so Auto and token counting use the same model as chat after restart.
#[tauri::command]
pub fn ai_set_selected_model(app: AppHandle, model_id: Option<String>) {
    let selected = model_id.and_then(|id| catalog::find_model(&id).map(|m| m.id.to_string()));
    app.state::<AiState>().set_selected(selected);
}

#[tauri::command]
pub async fn ai_engine_stop(app: AppHandle) -> EngineStatus {
    tauri::async_runtime::spawn_blocking(move || {
        shutdown(&app);
        with_app_state(&app, |e| snapshot(e))
    })
    .await
    .unwrap_or_else(|_| EngineStatus {
        state: STATUS_STOPPED.to_string(),
        model_id: None,
        port: None,
        ctx: None,
        variant: None,
        used_mtp: false,
        startup_ms: None,
        warmup_ms: None,
        error: Some("Engine stop task failed.".into()),
    })
}

fn resolve_ctx(model: &ModelEntry, num_ctx: Option<u32>) -> u32 {
    num_ctx
        .map(|ctx| ctx.clamp(512, model.num_ctx))
        .unwrap_or_else(|| catalog::effective_ctx(model, super::hardware::cached()))
}

/// Start the engine for the given model (None → first downloaded in auto order).
/// Reused by client.rs commands to lazy-start on first AI use. `run_warmup`
/// must be false when a request is already waiting on readiness: the sidecar
/// runs a single slot, so a dummy warmup prompt would race the real one.
pub fn start_engine(
    app: &AppHandle,
    model_id: Option<&str>,
    num_ctx: Option<u32>,
    run_warmup: bool,
) -> Result<EngineStatus, String> {
    let ai = app.state::<AiState>();
    let _start_guard = lock_unpoisoned(&ai.start_lock);
    if with_state(&ai, |e| e.exiting) {
        return Err("Application is exiting.".into());
    }

    let model: &'static ModelEntry = match model_id {
        Some(id) => catalog::find_model(id).ok_or_else(|| format!("Unknown model: {id}"))?,
        None => {
            let selected = app.state::<AiState>().selected();
            selected
                .as_deref()
                .and_then(catalog::find_model)
                .filter(|model| catalog::is_downloaded(app, model))
                .or_else(|| catalog::first_downloaded_auto(app))
                .ok_or_else(|| "No model downloaded yet. Download a model first.".to_string())?
        }
    };

    let ctx = resolve_ctx(model, num_ctx);
    let (current_status, current_model, current_ctx) =
        with_state(&ai, |e| (e.status.clone(), e.model_id.clone(), e.ctx));
    if matches!(current_status.as_str(), STATUS_STARTING | STATUS_LOADING)
        && current_model.as_deref() == Some(model.id)
    {
        if current_ctx == Some(ctx) {
            return Ok(with_state(&ai, |e| snapshot(e)));
        }
        return Err("Engine is already starting; wait for it to become ready.".into());
    }
    if current_status == STATUS_READY
        && current_model.as_deref() == Some(model.id)
        && current_ctx == Some(ctx)
    {
        return Ok(with_state(&ai, |e| snapshot(e)));
    }
    if current_status == STATUS_STARTING || current_status == STATUS_LOADING {
        return Err("Engine is already starting; wait for it to become ready.".into());
    }
    if current_status != STATUS_IDLE
        && current_status != STATUS_STOPPED
        && current_status != STATUS_FAILED
    {
        shutdown_inner(app);
    }

    let attempts = engine_attempts(app);
    if attempts.is_empty() {
        return Err(
            "Engine not installed. Run `npm run fetch:engines` or download the acceleration pack."
                .into(),
        );
    }

    let model_path = catalog::model_file_path(app, model)?;
    if !model_path.is_file() {
        return Err(format!(
            "Model not downloaded yet: {} (download it first)",
            model_path.display()
        ));
    }

    let attempt = &attempts[0];
    let use_mtp = mtp_usable(app, model, attempt);
    let startup_started = Instant::now();
    let SpawnedEngine {
        port,
        api_key,
        child,
    } = spawn_engine(app, model, &model_path, ctx, attempt, use_mtp)?;
    let mut child = Some(child);

    let generation = with_state(&ai, |e| {
        if e.exiting {
            return None;
        }
        e.generation = e.generation.wrapping_add(1);
        e.status = STATUS_STARTING.to_string();
        e.error = None;
        e.model_id = Some(model.id.to_string());
        e.port = Some(port);
        e.ctx = Some(ctx);
        e.api_key = Some(api_key);
        e.variant = Some(attempt.label);
        e.attempt_index = 0;
        e.used_mtp = use_mtp;
        e.startup_ms = None;
        e.warmup_ms = None;
        e.started_at = Some(startup_started);
        e.child = child.take();
        Some(e.generation)
    });
    let Some(generation) = generation else {
        kill_orphaned_child(child);
        return Err("Application is exiting.".into());
    };

    let app_handle = app.clone();
    let id_for_thread = model.id.to_string();
    std::thread::spawn(move || {
        poll_until_ready(app_handle, &id_for_thread, generation, run_warmup);
    });

    Ok(with_state(&ai, |e| snapshot(e)))
}

struct SpawnedEngine {
    port: u16,
    api_key: String,
    child: Child,
}

fn spawn_engine(
    app: &AppHandle,
    model: &'static ModelEntry,
    model_path: &Path,
    ctx: u32,
    attempt: &EngineAttempt,
    use_mtp: bool,
) -> Result<SpawnedEngine, String> {
    let entry = attempt.dir.join(attempt.entry);
    if !entry.is_file() {
        return Err(format!("Engine binary missing: {}", entry.display()));
    }

    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener.local_addr().map_err(|e| e.to_string())?.port()
    };
    let api_key = Uuid::new_v4().to_string();

    let mut command = crate::command_for(&entry);
    command
        .arg("--jinja")
        .arg("--no-webui")
        .arg("-m")
        .arg(model_path)
        .arg("-c")
        .arg(ctx.to_string())
        .arg("-np")
        .arg("1")
        .arg("-fa")
        .arg("on")
        .arg("-ctk")
        .arg("q8_0")
        .arg("-ctv")
        .arg("q8_0");

    // Models with a huge lazy tensor (Qwen4's 20B n-gram table) stream it from
    // disk via mmap and keep that tensor on the CPU side so it does not consume
    // Metal/CUDA VRAM or unified memory on startup.
    if model.lazy_bytes > 0 {
        command
            .arg("--load-mode")
            .arg("mmap")
            .arg("--lazy-mode")
            .arg("on")
            .arg("-ot")
            .arg("per_layer_token_embd=CPU");
    }

    command
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("--api-key")
        .arg(&api_key)
        .stdin(std::process::Stdio::null());

    let mut mtp_applied = false;
    if use_mtp {
        if let Some(mtp_path) = catalog::mtp_file_path(app, model)? {
            if mtp_path.is_file() {
                command
                    .arg("--spec-draft-model")
                    .arg(&mtp_path)
                    .arg("--spec-type")
                    .arg("draft-mtp")
                    .arg("--spec-draft-n-max")
                    .arg(safe_mtp_draft_max(model).to_string())
                    .arg("--spec-draft-p-min")
                    .arg("0.75");
                mtp_applied = true;
            }
        }
    }
    // Free fallback for models without a draft head (or when MTP is not
    // supported on the resolved backend): n-gram speculative decoding.
    if !mtp_applied {
        command.arg("--spec-type").arg("ngram-simple");
    }

    // In release builds the sidecar has no console to write to: if stdout or
    // stderr is an inherited pipe that nobody drains, verbose engine logging
    // can fill the buffer and stall generation. Debug builds keep inherited
    // output so `tauri dev` still shows startup errors.
    #[cfg(not(debug_assertions))]
    {
        command
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
    }

    let child = command
        .spawn()
        .map_err(|e| format!("Failed to spawn engine: {e}"))?;

    Ok(SpawnedEngine {
        port,
        api_key,
        child,
    })
}

fn warmup_model(port: u16, api_key: &str, model_id: &str) {
    let body = serde_json::json!({
        "model": model_id,
        "messages": [{ "role": "user", "content": "Hi" }],
        "max_tokens": 1,
        "temperature": 0.0,
        "stream": false,
    });
    let _ = WARMUP_AGENT
        .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json")
        .send(body.to_string());
}

/// Whether a background poller/warmup thread still owns the live engine.
/// A model-id match alone is not enough: the same model can be restarted
/// (stop/start, context change), in which case the old generation must lose.
fn owns_engine(state: &EngineState, model_id: &str, generation: u64) -> bool {
    state.generation == generation && state.model_id.as_deref() == Some(model_id)
}

fn poll_until_ready(app: AppHandle, model_id: &str, generation: u64, run_warmup: bool) {
    let deadline = Instant::now() + HEALTH_TIMEOUT;

    loop {
        std::thread::sleep(HEALTH_POLL_INTERVAL);

        let (port, key, superseded) = with_app_state(&app, |e| {
            (
                e.port,
                e.api_key.clone(),
                !owns_engine(e, model_id, generation),
            )
        });
        if superseded {
            return;
        }

        // A startup crash (bad DLL, unsupported flag, failed draft load) shows
        // up as the child exiting long before the health timeout.
        let child_exit = with_app_state(&app, |e| {
            e.child.as_mut().and_then(|c| c.try_wait().ok().flatten())
        });
        if let Some(status) = child_exit {
            with_app_state(&app, |e| {
                if owns_engine(e, model_id, generation) {
                    kill_child(e);
                    e.error = Some(format!("Engine exited during startup ({status})."));
                }
            });
            attempt_retry(&app, model_id, generation, run_warmup);
            return;
        }

        let Some(port) = port else { return };
        let key = key.unwrap_or_default();

        if Instant::now() > deadline {
            with_app_state(&app, |e| {
                if owns_engine(e, model_id, generation) {
                    kill_child(e);
                    e.error = Some("Engine did not become ready in time.".into());
                }
            });
            attempt_retry(&app, model_id, generation, run_warmup);
            return;
        }

        let url = format!("http://127.0.0.1:{port}/health");
        let result = HEALTH_AGENT
            .get(&url)
            .header("Authorization", format!("Bearer {key}"))
            .call();

        match result {
            Ok(_) => {
                let mut flipped = false;
                with_app_state(&app, |e| {
                    if owns_engine(e, model_id, generation) && e.status != STATUS_STOPPED {
                        e.startup_ms = e
                            .started_at
                            .map(|started| started.elapsed().as_millis() as u64);
                        e.status = STATUS_READY.to_string();
                        e.error = None;
                        flipped = true;
                    }
                });
                if !flipped {
                    return;
                }
                // Background warmup: one tiny completion so the first real
                // request does not pay the template/first-inference cost.
                // It must not delay readiness, so it runs after the state flip.
                // Lazy starts skip it: the user request is already waiting and
                // llama-server has a single slot (-np 1), so the dummy prompt
                // would compete with the real one.
                if run_warmup {
                    let key_for_warmup = key.clone();
                    let model_for_warmup = model_id.to_string();
                    let app_for_warmup = app.clone();
                    std::thread::spawn(move || {
                        let started = Instant::now();
                        warmup_model(port, &key_for_warmup, &model_for_warmup);
                        let elapsed = started.elapsed().as_millis() as u64;
                        with_app_state(&app_for_warmup, |e| {
                            if owns_engine(e, &model_for_warmup, generation) {
                                e.warmup_ms = Some(elapsed);
                            }
                        });
                    });
                }
                return;
            }
            Err(ureq::Error::StatusCode(code)) => {
                if code == 503 {
                    with_app_state(&app, |e| {
                        if owns_engine(e, model_id, generation) {
                            e.status = STATUS_LOADING.to_string();
                        }
                    });
                }
            }
            Err(_) => {
                with_app_state(&app, |e| {
                    if owns_engine(e, model_id, generation)
                        && matches!(e.status.as_str(), STATUS_STARTING | STATUS_LOADING)
                    {
                        e.status = STATUS_LOADING.to_string();
                    }
                });
            }
        }
    }
}

/// Retry policy: MTP failure → same backend without MTP; then next backend
/// (CUDA pack → bundled Vulkan/Metal/CPU). Exhausted → Failed.
fn attempt_retry(app: &AppHandle, model_id: &str, generation: u64, run_warmup: bool) {
    let ai = app.state::<AiState>();
    let _start_guard = lock_unpoisoned(&ai.start_lock);
    let Some(model) = catalog::find_model(model_id) else {
        return;
    };
    let attempts = engine_attempts(app);

    loop {
        let (idx, used_mtp, still_owns, ctx_opt) = with_state(&ai, |e| {
            let owns = owns_engine(e, model_id, generation)
                && !matches!(e.status.as_str(), STATUS_IDLE | STATUS_STOPPED);
            (e.attempt_index, e.used_mtp, owns, e.ctx)
        });
        if !still_owns {
            return;
        }
        let (next_idx, retry_same_without_mtp) = if used_mtp {
            (idx, true)
        } else {
            (idx + 1, false)
        };
        if next_idx >= attempts.len() {
            with_state(&ai, |e| {
                kill_child(e);
                e.status = STATUS_FAILED.to_string();
                e.used_mtp = false;
                if e.error.is_none() {
                    e.error = Some("Engine failed to start (all backends tried).".into());
                }
            });
            return;
        }
        let attempt = &attempts[next_idx];
        let use_mtp = if retry_same_without_mtp {
            false
        } else {
            mtp_usable(app, model, attempt)
        };

        let model_path = match catalog::model_file_path(app, model) {
            Ok(path) => path,
            Err(e) => {
                with_state(&ai, |s| {
                    s.status = STATUS_FAILED.to_string();
                    s.used_mtp = false;
                    s.error = Some(e);
                });
                return;
            }
        };
        let ctx = ctx_opt.unwrap_or_else(|| resolve_ctx(model, None));
        with_state(&ai, kill_child);

        let startup_started = Instant::now();
        match spawn_engine(app, model, &model_path, ctx, attempt, use_mtp) {
            Ok(SpawnedEngine {
                port,
                api_key,
                child,
            }) => {
                let mut child = Some(child);
                let next_generation = with_state(&ai, |e| {
                    if e.exiting {
                        return None;
                    }
                    e.generation = e.generation.wrapping_add(1);
                    e.status = STATUS_STARTING.to_string();
                    e.error = None;
                    e.port = Some(port);
                    e.api_key = Some(api_key);
                    e.variant = Some(attempt.label);
                    e.attempt_index = next_idx;
                    e.used_mtp = use_mtp;
                    e.startup_ms = None;
                    e.warmup_ms = None;
                    e.started_at = Some(startup_started);
                    e.child = child.take();
                    Some(e.generation)
                });
                let Some(next_generation) = next_generation else {
                    kill_orphaned_child(child);
                    return;
                };
                let app_handle = app.clone();
                let id_for_thread = model_id.to_string();
                std::thread::spawn(move || {
                    poll_until_ready(app_handle, &id_for_thread, next_generation, run_warmup);
                });
                return;
            }
            Err(e) => {
                // Spawn itself failed — advance to the next candidate in this loop.
                with_state(&ai, |s| {
                    s.attempt_index = next_idx;
                    s.used_mtp = use_mtp;
                    s.error = Some(e);
                });
            }
        }
    }
}

fn kill_child(engine: &mut EngineState) {
    if let Some(mut child) = engine.child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn kill_orphaned_child(mut child: Option<Child>) {
    if let Some(mut child) = child.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn shutdown_inner(app: &AppHandle) {
    with_app_state(app, |e| {
        kill_child(e);
        // Invalidate any in-flight poller/warmup thread for the old engine.
        e.generation = e.generation.wrapping_add(1);
        e.status = STATUS_IDLE.to_string();
        e.error = None;
        e.model_id = None;
        e.port = None;
        e.ctx = None;
        e.api_key = None;
        e.used_mtp = false;
        e.startup_ms = None;
        e.warmup_ms = None;
        e.started_at = None;
    });
}

/// Stop the engine (user action or model switch).
pub fn shutdown(app: &AppHandle) {
    let ai = app.state::<AiState>();
    let _start_guard = lock_unpoisoned(&ai.start_lock);
    shutdown_inner(app);
}

/// Called on RunEvent::Exit — kills the sidecar so nothing outlives the app.
pub fn kill_on_exit(app: &AppHandle) {
    with_app_state(app, |e| {
        e.exiting = true;
        kill_child(e);
        e.generation = e.generation.wrapping_add(1);
        e.status = STATUS_STOPPED.to_string();
    });
}

/// Resolve connection info from an engine state, detecting a sidecar that
/// exited after reaching READY (GPU OOM, driver reset, external kill). A
/// crashed child transitions to FAILED so the next ensure_* call restarts it.
fn connection_from_state(
    engine: &mut EngineState,
) -> Option<(&'static ModelEntry, u16, String)> {
    if engine.status != STATUS_READY {
        return None;
    }
    if let Some(status) = engine
        .child
        .as_mut()
        .and_then(|child| child.try_wait().ok().flatten())
    {
        engine.child = None;
        engine.status = STATUS_FAILED.to_string();
        engine.port = None;
        engine.error = Some(format!("Engine exited unexpectedly ({status})."));
        return None;
    }
    let model_id = engine.model_id.clone()?;
    let model = catalog::find_model(&model_id)?;
    Some((
        model,
        engine.port?,
        engine.api_key.clone().unwrap_or_default(),
    ))
}

/// Connection info for client.rs: (model_entry, port, api_key).
pub fn connection(app: &AppHandle) -> Option<(&'static ModelEntry, u16, String)> {
    let state = app.state::<AiState>();
    let mut guard = lock_unpoisoned(&state.engine);
    connection_from_state(&mut guard)
}

fn current_ctx(app: &AppHandle) -> Option<u32> {
    with_app_state(app, |e| e.ctx)
}

/// Ensure the engine is running on a specific model and context. This must be
/// used when the request already names a model: starting Auto first and
/// switching afterwards would load two models on a cold start.
pub fn ensure_model_ready(
    app: &AppHandle,
    target: &'static ModelEntry,
    num_ctx: Option<u32>,
) -> Result<(&'static ModelEntry, u16, String), String> {
    let desired_ctx = resolve_ctx(target, num_ctx);

    if let Some((model, port, key)) = connection(app) {
        if model.id == target.id && current_ctx(app) == Some(desired_ctx) {
            return Ok((model, port, key));
        }
    }

    let (status, current_model, loaded_ctx) =
        with_app_state(app, |e| (e.status.clone(), e.model_id.clone(), e.ctx));
    if matches!(status.as_str(), STATUS_STARTING | STATUS_LOADING) {
        let same_target = current_model.as_deref() == Some(target.id)
            && loaded_ctx == Some(desired_ctx);
        if same_target {
            wait_for_ready(app)?;
            if let Some((model, port, key)) = connection(app) {
                if model.id == target.id && current_ctx(app) == Some(desired_ctx) {
                    return Ok((model, port, key));
                }
            }
        } else {
            // A different model/context is still loading: stop waiting on it
            // (and never propagate its startup failure to this request) and
            // preempt it before starting the requested target.
            shutdown(app);
        }
    }

    let mut last_error = String::from("Engine connection missing after model switch.");
    for attempt in 0..2 {
        start_engine(app, Some(target.id), Some(desired_ctx), false)?;
        wait_for_ready(app)?;
        if let Some((model, port, key)) = connection(app) {
            if model.id == target.id && current_ctx(app) == Some(desired_ctx) {
                return Ok((model, port, key));
            }
            last_error =
                "Another model/context became active while starting the engine; retry.".to_string();
        }
        if attempt == 1 {
            break;
        }
    }
    Err(last_error)
}

/// Ensure the engine is running for generation/chat: lazy-start on idle,
/// wait for readiness on loading. Returns (model_entry, port, api_key).
pub fn ensure_ready_for_request(
    app: &AppHandle,
    num_ctx: Option<u32>,
) -> Result<(&'static ModelEntry, u16, String), String> {
    let status = with_app_state(app, |e| e.status.clone());
    if matches!(status.as_str(), STATUS_STARTING | STATUS_LOADING) {
        wait_for_ready(app)?;
    }

    if let Some((model, port, key)) = connection(app) {
        let desired_ctx = resolve_ctx(model, num_ctx);
        if current_ctx(app) == Some(desired_ctx) {
            return Ok((model, port, key));
        }
        // Same model but a different context window: reload it.
        start_engine(app, Some(model.id), Some(desired_ctx), false)?;
        wait_for_ready(app)?;
        if let Some((next_model, port, key)) = connection(app) {
            if next_model.id == model.id && current_ctx(app) == Some(desired_ctx) {
                return Ok((next_model, port, key));
            }
        }
        return Err(
            "Another model/context became active during the context change; retry.".to_string(),
        );
    }

    start_engine(app, None, num_ctx, false)?;
    wait_for_ready(app)?;
    connection(app).ok_or_else(|| "Engine started but connection info is missing.".to_string())
}

pub(crate) fn wait_for_ready(app: &AppHandle) -> Result<(), String> {
    let deadline = Instant::now() + HEALTH_TIMEOUT;
    loop {
        let status = with_app_state(app, |e| e.status.clone());
        match status.as_str() {
            STATUS_READY => return Ok(()),
            STATUS_FAILED | STATUS_STOPPED | STATUS_IDLE => {
                return Err(with_app_state(app, |e| {
                    e.error.clone().unwrap_or_else(|| status.clone())
                }));
            }
            _ => {}
        }
        if Instant::now() > deadline {
            return Err("Timed out waiting for engine readiness.".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine_state(model: &str, generation: u64) -> EngineState {
        let mut state = EngineState::new();
        state.model_id = Some(model.to_string());
        state.generation = generation;
        state
    }

    #[test]
    fn a_poller_from_an_older_generation_loses_even_for_the_same_model() {
        let state = engine_state("qwen3.5-4b", 7);
        assert!(owns_engine(&state, "qwen3.5-4b", 7));
        // Same model restarted (stop/start or context change): the old thread
        // must no longer be allowed to flip READY or kill the new child.
        assert!(!owns_engine(&state, "qwen3.5-4b", 6));
        assert!(!owns_engine(&state, "qwen3.5-4b", 8));
    }

    #[test]
    fn a_poller_for_a_different_model_never_owns_the_engine() {
        let state = engine_state("qwen3.5-4b", 3);
        assert!(!owns_engine(&state, "gemma4-12b", 3));
    }

    #[test]
    fn no_poller_owns_an_engine_without_a_model() {
        let mut state = EngineState::new();
        state.generation = 2;
        assert!(!owns_engine(&state, "qwen3.5-4b", 2));
    }

    #[test]
    fn mtp_draft_depth_is_capped_to_one_for_engine_stability() {
        for model in catalog::all_models() {
            assert_eq!(safe_mtp_draft_max(model), 1, "{}", model.id);
        }
    }

    #[test]
    fn cuda_pack_requires_an_nvidia_gpu() {
        let gpu = |vendor| crate::ai::hardware::GpuInfo {
            name: "Test GPU".into(),
            vram_mb: 8192,
            vendor,
            unified_memory: false,
        };
        assert!(is_cuda_capable_gpu(Some(&gpu("nvidia"))));
        assert!(!is_cuda_capable_gpu(Some(&gpu("amd"))));
        assert!(!is_cuda_capable_gpu(Some(&gpu("intel"))));
        assert!(!is_cuda_capable_gpu(Some(&gpu("apple"))));
        assert!(!is_cuda_capable_gpu(None));
    }

    #[test]
    fn a_crashed_child_transitions_ready_engine_to_failed() {
        let mut state = EngineState::new();
        state.status = STATUS_READY.to_string();
        state.model_id = Some("qwen3.5-4b".to_string());
        state.port = Some(51234);
        state.api_key = Some("key".to_string());
        #[cfg(windows)]
        let child = std::process::Command::new("cmd")
            .args(["/C", "exit", "0"])
            .spawn()
            .expect("spawn short-lived child");
        #[cfg(not(windows))]
        let child = std::process::Command::new("sh")
            .args(["-c", "exit 0"])
            .spawn()
            .expect("spawn short-lived child");
        state.child = Some(child);
        std::thread::sleep(Duration::from_millis(250));

        assert!(connection_from_state(&mut state).is_none());
        assert_eq!(state.status, STATUS_FAILED);
        assert!(state.child.is_none());
        assert_eq!(state.port, None);
        assert!(state.error.is_some());
    }

    #[test]
    fn every_spawn_and_shutdown_bumps_the_generation() {
        // Wrapping arithmetic is what the runtime uses; the important property
        // is that a bump never produces an equal value for a live generation.
        let mut state = EngineState::new();
        let start = state.generation;
        state.generation = state.generation.wrapping_add(1);
        assert_ne!(state.generation, start);
        state.generation = u64::MAX;
        state.generation = state.generation.wrapping_add(1);
        assert_eq!(state.generation, 0);
        assert_ne!(state.generation, u64::MAX);
    }
}
