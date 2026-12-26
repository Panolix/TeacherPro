//! OpenAI-compatible client for the llama-server sidecar: streaming chat relay,
//! one-shot generation, reasoning_content routing, ureq v3 timeout semantics, cancellation.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::Emitter;
use tauri::{AppHandle, Manager};

use super::catalog;
use super::engine::{self, STATUS_READY};
use super::{lock_unpoisoned, AiState};
use super::stream::{Cancellation, StreamReader};

const FLUSH_INTERVAL_MS: u128 = 50;

static TOKENIZE_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_per_read(Some(Duration::from_secs(30)))
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into()
});

static BENCHMARK_AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_per_read(Some(Duration::from_secs(180)))
        .timeout_global(Some(Duration::from_secs(300)))
        .build()
        .into()
});

static STRUCTURED_CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())
});

static GENERATE_CLIENT: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(300))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())
});
#[derive(Deserialize, Serialize, Clone)]
pub struct ChatMsg {
    pub role: String,
    pub content: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StreamEvent {
    pub kind: String,
    pub text: Option<String>,
    pub usage: Option<Usage>,
    pub finish: Option<String>,
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    // OpenAI-compatible servers emit snake_case. `rename_all` keeps the
    // frontend contract camelCase; the aliases are for deserialization.
    #[serde(alias = "prompt_tokens")]
    pub prompt_tokens: u64,
    #[serde(alias = "completion_tokens")]
    pub completion_tokens: u64,
}

fn emit_event(app: &AppHandle, request_id: &str, event: StreamEvent) {
    let _ = app.emit(&format!("ai-stream-{request_id}"), event);
}

struct StreamAggregator {
    last_flush: Instant,
    pending: String,
    pending_thinking: String,
    usage: Option<Usage>,
    finish: Option<String>,
    cancelled: bool,
}

impl StreamAggregator {
    fn new() -> Self {
        Self {
            last_flush: Instant::now(),
            pending: String::new(),
            pending_thinking: String::new(),
            usage: None,
            finish: None,
            cancelled: false,
        }
    }

    fn flush(&mut self, app: &AppHandle, request_id: &str, force: bool) {
        let elapsed = self.last_flush.elapsed().as_millis();
        if !force && elapsed < FLUSH_INTERVAL_MS {
            return;
        }
        if !self.pending.is_empty() {
            emit_event(
                app,
                request_id,
                StreamEvent {
                    kind: "chunk".into(),
                    text: Some(std::mem::take(&mut self.pending)),
                    usage: None,
                    finish: None,
                    error: None,
                },
            );
        }
        if !self.pending_thinking.is_empty() {
            emit_event(
                app,
                request_id,
                StreamEvent {
                    kind: "thinking".into(),
                    text: Some(std::mem::take(&mut self.pending_thinking)),
                    usage: None,
                    finish: None,
                    error: None,
                },
            );
        }
        self.last_flush = Instant::now();
    }
}

#[derive(Deserialize)]
struct SseChunk {
    #[allow(dead_code)]
    #[serde(default)]
    choices: Vec<SseChoice>,
    #[serde(default)]
    usage: Option<Usage>,
    #[serde(default)]
    error: Option<SseErrorPayload>,
}

#[derive(Deserialize, Default)]
struct SseErrorPayload {
    #[serde(default)]
    message: Option<String>,
}

#[derive(Deserialize, Default)]
struct SseDelta {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    reasoning_content: Option<String>,
}

#[derive(Deserialize)]
struct SseChoice {
    #[serde(default)]
    delta: SseDelta,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
#[allow(dead_code)]
struct ErrorResponse {
    error: serde_json::Value,
}

/// Resolve the requested model (explicit > selected > auto-downloaded order),
/// switching the engine if a different model is already loaded. Blocking:
/// engine startup and model switching wait up to the 120 s health timeout,
/// so this must only run on the blocking pool (see run_blocking).
fn prepare_chat_connection(
    app: &AppHandle,
    model_id: Option<&str>,
    num_ctx: Option<u32>,
) -> Result<(&'static catalog::ModelEntry, u16, String), String> {
    let target = match model_id {
        Some(id) => Some(catalog::find_model(id).ok_or_else(|| format!("Unknown model: {id}"))?),
        None => {
            let selected = app.state::<AiState>().selected();
            selected
                .as_deref()
                .and_then(catalog::find_model)
                .filter(|model| catalog::is_downloaded(app, model))
        }
    };

    match target {
        Some(want) => engine::ensure_model_ready(app, want, num_ctx),
        None => engine::ensure_ready_for_request(app, num_ctx),
    }
}

/// Async command contract: sync Tauri commands run on the main thread, where
/// the (up to 120 s) engine-start wait would freeze the UI. The stream itself
/// already ran on its own thread; the connection setup now does too.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ai_chat(
    app: AppHandle,
    state: tauri::State<'_, AiState>,
    request_id: String,
    messages: Vec<ChatMsg>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    thinking: Option<bool>,
    model_id: Option<String>,
    num_ctx: Option<u32>,
) -> Result<(), String> {
    let cancel = Arc::new(Cancellation::new());
    register_stream(&state, &request_id, &cancel)?;

    let app_for_ready = app.clone();
    let prepared = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("cancelled".to_string()),
        result = run_blocking(move || prepare_chat_connection(&app_for_ready, model_id.as_deref(), num_ctx)) => result,
    };
    let (model, port, key) = match prepared {
        Ok(connection) => connection,
        Err(error) => {
            cleanup_stream(&app, &request_id, &cancel);
            if error == "cancelled" {
                emit_event(&app, &request_id, StreamEvent { kind: "done".into(), text: None, usage: None, finish: None, error: Some(error) });
                return Ok(());
            }
            return Err(error);
        }
    };

    // A cancel that arrived while engine prep was running (up to the 120 s
    // readiness wait) removed the flag — the stream below must not spawn
    // uncancellable. Emit the same "done/cancelled" terminal event run_stream
    // would have, so the frontend listener resolves instead of hanging.
    // (Request ids are unique per call, so an entry being present with a
    // different Arc cannot happen in practice.)
    {
        let cancels = lock_unpoisoned(&state.stream_cancels);
        let present = cancels.get(&request_id);
        match present {
            Some(_) => {}
            None => {
                emit_event(
                    &app,
                    &request_id,
                    StreamEvent {
                        kind: "done".into(),
                        text: None,
                        usage: None,
                        finish: None,
                        error: Some("cancelled".into()),
                    },
                );
                return Ok(());
            }
        }
    }

    let body = build_chat_body(
        model.id,
        &messages,
        temperature,
        max_tokens,
        thinking,
        model.supports_thinking,
        model.thinking_control,
        true,
    );

    let app_handle = app.clone();
    let request_id_thread = request_id.clone();
    tauri::async_runtime::spawn(async move {
        run_stream(app_handle, request_id_thread, port, key, body, cancel).await;
    });
    Ok(())
}

/// Drop the cancel flag → thread closes the connection → server aborts the slot.
#[tauri::command]
pub fn ai_chat_cancel(state: tauri::State<'_, AiState>, request_id: String) -> Result<(), String> {
    if let Some(cancel) = lock_unpoisoned(&state.stream_cancels).remove(&request_id) {
        cancel.cancel();
    }
    Ok(())
}

async fn run_stream(
    app: AppHandle,
    request_id: String,
    port: u16,
    key: String,
    body: String,
    cancel: Arc<Cancellation>,
) {
    let mut reader = match StreamReader::connect(port, &key, body, cancel.clone()).await {
        Ok(r) => r,
        Err(e) => {
            emit_event(
                &app,
                &request_id,
                StreamEvent {
                    kind: if e == "cancelled" { "done".into() } else { "error".into() },
                    text: None,
                    usage: None,
                    finish: None,
                    error: Some(e),
                },
            );
            cleanup_stream(&app, &request_id, &cancel);
            return;
        }
    };

    let mut agg = StreamAggregator::new();
    let mut saw_done = false;
    let mut terminal_error: Option<String> = None;
    loop {
        if cancel.is_cancelled() {
            agg.cancelled = true;
            break;
        }
        let line = match reader.next_line().await {
            Ok(None) => break,
            Ok(Some(line)) => line,
            Err(error) => {
                if error == "cancelled" { agg.cancelled = true; }
                else { terminal_error = Some(error); }
                break;
            }
        };
        let line = line.trim_end();
        if !line.starts_with("data:") {
            continue;
        }
        let payload = line[5..].trim();
        if payload == "[DONE]" {
            saw_done = true;
            break;
        }
        let Ok(chunk) = serde_json::from_str::<SseChunk>(payload) else {
            continue;
        };
        if let Some(error) = chunk.error {
            terminal_error = Some(
                error
                    .message
                    .unwrap_or_else(|| "The AI engine returned an error.".to_string()),
            );
            break;
        }
        if let Some(usage) = chunk.usage {
            agg.usage = Some(usage);
        }
        if let Some(choice) = chunk.choices.first() {
            if let Some(text) = &choice.delta.content {
                if !text.is_empty() {
                    agg.pending.push_str(text);
                }
            }
            if let Some(text) = &choice.delta.reasoning_content {
                if !text.is_empty() {
                    agg.pending_thinking.push_str(text);
                }
            }
            if let Some(finish) = &choice.finish_reason {
                agg.finish = Some(finish.clone());
            }
        }
        agg.flush(&app, &request_id, false);
    }

    agg.flush(&app, &request_id, true);
    let completed = saw_done || agg.finish.is_some();
    let error = if agg.cancelled {
        Some("cancelled".to_string())
    } else if terminal_error.is_some() {
        terminal_error
    } else if !completed {
        Some("The AI stream ended before the answer was complete.".to_string())
    } else {
        None
    };
    emit_event(
        &app,
        &request_id,
        StreamEvent {
            kind: "done".into(),
            text: None,
            usage: agg.usage,
            finish: agg.finish,
            error,
        },
    );
    cleanup_stream(&app, &request_id, &cancel);
}

fn register_stream(
    state: &AiState,
    request_id: &str,
    cancel: &Arc<Cancellation>,
) -> Result<(), String> {
    let mut cancels = lock_unpoisoned(&state.stream_cancels);
    if cancels.contains_key(request_id) {
        return Err(format!("Duplicate AI request id: {request_id}"));
    }
    cancels.insert(request_id.to_string(), cancel.clone());
    Ok(())
}

struct StreamReservation<'a> {
    app: &'a AppHandle,
    request_id: String,
    cancel: Arc<Cancellation>,
}

impl Drop for StreamReservation<'_> {
    fn drop(&mut self) {
        cleanup_stream(self.app, &self.request_id, &self.cancel);
    }
}

fn cleanup_stream(app: &AppHandle, request_id: &str, cancel: &Arc<Cancellation>) {
    cancel.cancel();
    if let Some(ai) = app.try_state::<AiState>() {
        let mut cancels = lock_unpoisoned(&ai.stream_cancels);
        if cancels
            .get(request_id)
            .is_some_and(|existing| Arc::ptr_eq(existing, cancel))
        {
            cancels.remove(request_id);
        }
    }
}

fn apply_thinking_controls(
    body: &mut serde_json::Value,
    thinking: bool,
    supports_thinking: bool,
    thinking_control: &str,
) {
    if !supports_thinking {
        return;
    }
    if thinking_control == "reasoning_effort" {
        body["reasoning_effort"] = serde_json::json!(if thinking { "high" } else { "low" });
    } else {
        body["chat_template_kwargs"] = serde_json::json!({ "enable_thinking": thinking });
    }
}

#[allow(clippy::too_many_arguments)]
fn build_chat_body(
    model_id: &str,
    messages: &[ChatMsg],
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    thinking: Option<bool>,
    supports_thinking: bool,
    thinking_control: &str,
    stream: bool,
) -> String {
    let mut body = serde_json::json!({
        "model": model_id,
        "messages": messages,
        "stream": stream,
    });
    if let Some(t) = temperature {
        body["temperature"] = serde_json::json!(t.clamp(0.0, 2.0));
    }
    if let Some(mt) = max_tokens {
        body["max_tokens"] = serde_json::json!(mt.clamp(64, 8192));
    }
    if stream {
        body["stream_options"] = serde_json::json!({ "include_usage": true });
    }
    apply_thinking_controls(
        &mut body,
        thinking.unwrap_or(false),
        supports_thinking,
        thinking_control,
    );
    body.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateResult {
    pub text: String,
    pub usage: Option<Usage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finish_reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkResult {
    pub model_id: String,
    pub model_name: String,
    pub backend: Option<String>,
    pub used_mtp: bool,
    pub ctx: Option<u32>,
    pub ttft_ms: u64,
    pub total_ms: u64,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub tokens_per_sec: f64,
}

#[tauri::command]
/// One-shot (non-streaming) generation. Async contract: connection setup runs
/// on the blocking pool and the HTTP request uses reqwest with a `Cancellation`
/// token registered in `stream_cancels` (like `ai_chat`/`ai_structured`), so
/// cancelling drops the future, closes the socket and frees llama-server's
/// single generation slot. It is also visible to `ai_benchmark`'s busy check.
#[allow(clippy::too_many_arguments)]
pub async fn ai_generate_text_v2(
    app: AppHandle,
    state: tauri::State<'_, AiState>,
    request_id: String,
    model_id: Option<String>,
    prompt: String,
    system_prompt: Option<String>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    num_ctx: Option<u32>,
) -> Result<GenerateResult, String> {
    let cancel = Arc::new(Cancellation::new());
    register_stream(&state, &request_id, &cancel)?;
    let result = generate_text_cancellable(
        &app,
        model_id,
        prompt,
        system_prompt,
        temperature,
        max_tokens,
        num_ctx,
        cancel.clone(),
    )
    .await;
    cleanup_stream(&app, &request_id, &cancel);
    result
}

fn prepare_generate_connection(
    app: &AppHandle,
    model_id: Option<&str>,
    num_ctx: Option<u32>,
) -> Result<(&'static catalog::ModelEntry, u16, String), String> {
    let target_model = match model_id {
        Some(id) => catalog::find_model(id).ok_or_else(|| format!("Unknown model: {id}"))?,
        None => {
            let selected = app.state::<AiState>().selected();
            selected
                .as_deref()
                .and_then(catalog::find_model)
                .filter(|model| catalog::is_downloaded(app, model))
                .or_else(|| catalog::first_downloaded_auto(app))
                .ok_or_else(|| "No model downloaded yet.".to_string())?
        }
    };

    // Start the target directly. Starting Auto first and switching afterwards
    // would load two models on a cold start.
    engine::ensure_model_ready(app, target_model, num_ctx)
}

#[allow(clippy::too_many_arguments)]
async fn generate_text_cancellable(
    app: &AppHandle,
    model_id: Option<String>,
    prompt: String,
    system_prompt: Option<String>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    num_ctx: Option<u32>,
    cancel: Arc<Cancellation>,
) -> Result<GenerateResult, String> {
    let app_for_ready = app.clone();
    let prepared = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("cancelled".to_string()),
        result = run_blocking(move || {
            prepare_generate_connection(&app_for_ready, model_id.as_deref(), num_ctx)
        }) => result,
    };
    let (model, port, key) = prepared?;

    let mut messages = Vec::new();
    if let Some(sys) = system_prompt.as_deref().filter(|s| !s.is_empty()) {
        messages.push(ChatMsg {
            role: "system".into(),
            content: sys.to_string(),
        });
    }
    messages.push(ChatMsg {
        role: "user".into(),
        content: prompt,
    });

    let body = build_chat_body(
        model.id,
        &messages,
        temperature,
        max_tokens,
        Some(false),
        model.supports_thinking,
        model.thinking_control,
        false,
    );

    let client = GENERATE_CLIENT.as_ref().map_err(Clone::clone)?;
    let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
    let request = client
        .post(&url)
        .bearer_auth(&key)
        .header("Content-Type", "application/json")
        .body(body)
        .send();
    let response = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled".into()),
        response = request => response.map_err(|e| format!("Generation request failed: {e}"))?,
    };
    let status = response.status();
    let parsed: serde_json::Value = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled".into()),
        parsed = response.json() => parsed.map_err(|e| format!("Invalid JSON response: {e}"))?,
    };

    if parsed["error"].is_object() {
        let msg = parsed["error"]["message"]
            .as_str()
            .unwrap_or("unknown error");
        return Err(format!("Engine error: {msg}"));
    }
    if !status.is_success() {
        return Err(format!("Generation request failed: HTTP {status}"));
    }

    let choice = &parsed["choices"][0];
    let content = choice["message"]["content"]
        .as_str()
        .unwrap_or_default();
    let finish_reason = choice["finish_reason"].as_str().map(str::to_string);
    ensure_generation_finished(finish_reason.as_deref())?;

    let usage = parsed["usage"].as_object().map(|_| Usage {
        prompt_tokens: parsed["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
        completion_tokens: parsed["usage"]["completion_tokens"].as_u64().unwrap_or(0),
    });

    Ok(GenerateResult {
        text: finalize_generation_text(content)?,
        usage,
        finish_reason,
    })
}

/// Reject one-shot generations that stopped at the token limit so callers never
/// replace a selection with a visibly truncated answer.
fn ensure_generation_finished(finish_reason: Option<&str>) -> Result<(), String> {
    if matches!(finish_reason, Some(reason) if reason.eq_ignore_ascii_case("length")) {
        return Err("Generation reached the token limit before finishing.".into());
    }
    Ok(())
}

/// Strip leaked think blocks, then reject responses that were non-empty only
/// because they contained reasoning (e.g. `<think>...</think>` with no answer).
fn finalize_generation_text(raw: &str) -> Result<String, String> {
    let cleaned = strip_think_fallback(raw);
    if cleaned.is_empty() {
        return Err("Engine returned an empty response.".into());
    }
    Ok(cleaned)
}

/// Defensive cleanup for engines that leak think tags into content.
/// Handles repeated blocks and an unterminated `<think>` at the end of a
/// truncated response; everything after an unclosed tag is treated as
/// reasoning and dropped.
fn strip_think_fallback(text: &str) -> String {
    const OPEN: &str = "\u{3c}think\u{3e}";
    const CLOSE: &str = "\u{3c}/think\u{3e}";
    let mut cleaned = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find(OPEN) {
        cleaned.push_str(&rest[..start]);
        let after_open = &rest[start + OPEN.len()..];
        if let Some(end) = after_open.find(CLOSE) {
            rest = &after_open[end + CLOSE.len()..];
        } else {
            rest = "";
        }
    }
    cleaned.push_str(rest);
    cleaned.trim().to_string()
}

/// Status helper for the frontend (preflight before expensive calls).
#[tauri::command]
pub fn ai_generate_ready(app: AppHandle) -> Result<bool, String> {
    let ai = app.state::<AiState>();
    let guard = lock_unpoisoned(&ai.engine);
    Ok(guard.status == STATUS_READY)
}

/// Exact token counts via the engine tokenizer (replaces chars÷4 estimates).
/// Async contract: a single call issues one tokenize request per input text
/// with a 60 s timeout each — on the main thread that would freeze the UI for
/// the whole batch, so the serial loop runs on the blocking pool.
#[tauri::command]
pub async fn ai_count_tokens(
    app: AppHandle,
    model_id: Option<String>,
    num_ctx: Option<u32>,
    texts: Vec<String>,
) -> Result<Vec<u64>, String> {
    run_blocking(move || count_tokens_sync(&app, model_id, num_ctx, &texts)).await
}

fn count_tokens_sync(
    app: &AppHandle,
    model_id: Option<String>,
    num_ctx: Option<u32>,
    texts: &[String],
) -> Result<Vec<u64>, String> {
    let target = match model_id.as_deref() {
        Some(id) => Some(
            catalog::find_model(id).ok_or_else(|| format!("Unknown model: {id}"))?,
        ),
        None => None,
    };
    let (_model, port, key) = match target {
        Some(want) => engine::ensure_model_ready(app, want, num_ctx)?,
        None => engine::ensure_ready_for_request(app, num_ctx)?,
    };
    let url = format!("http://127.0.0.1:{port}/tokenize");

    let mut out = Vec::with_capacity(texts.len());
    for text in texts {
        let body = serde_json::json!({ "content": text, "add_special": false });
        let response = TOKENIZE_AGENT
            .post(&url)
            .header("Authorization", format!("Bearer {key}"))
            .header("Content-Type", "application/json")
            .send(body.to_string())
            .map_err(|e| format!("Tokenize request failed: {e}"))?;
        let parsed: serde_json::Value = response
            .into_body()
            .read_json()
            .map_err(|e| format!("Invalid tokenize response: {e}"))?;
        let n = parsed["tokens"]
            .as_array()
            .map(|a| a.len() as u64)
            .unwrap_or(0);
        out.push(n);
    }
    Ok(out)
}

/// Local, on-demand benchmark. Runs one fixed streaming prompt and reports
/// TTFT / decode speed. Nothing runs unless the user clicks the button.
#[tauri::command]
pub async fn ai_benchmark(
    app: AppHandle,
    model_id: Option<String>,
    num_ctx: Option<u32>,
) -> Result<BenchmarkResult, String> {
    run_blocking(move || benchmark_sync(&app, model_id, num_ctx)).await
}

fn benchmark_sync(
    app: &AppHandle,
    model_id: Option<String>,
    num_ctx: Option<u32>,
) -> Result<BenchmarkResult, String> {
    static BENCHMARK_SEQ: AtomicU64 = AtomicU64::new(0);
    let request_id = format!(
        "__benchmark_{}",
        BENCHMARK_SEQ.fetch_add(1, Ordering::Relaxed)
    );
    let cancel = Arc::new(Cancellation::new());
    let _reservation = {
        let ai = app.state::<AiState>();
        let mut cancels = lock_unpoisoned(&ai.stream_cancels);
        if !cancels.is_empty() {
            return Err("AI is busy; wait for the current response to finish.".into());
        }
        cancels.insert(request_id.clone(), cancel.clone());
        StreamReservation {
            app,
            request_id,
            cancel,
        }
    };

    let (model, port, key) = prepare_chat_connection(app, model_id.as_deref(), num_ctx)?;
    let messages = vec![ChatMsg {
        role: "user".into(),
        content: "Explain photosynthesis in one short sentence.".into(),
    }];
    let body = build_chat_body(
        model.id,
        &messages,
        Some(0.2),
        Some(96),
        Some(false),
        model.supports_thinking,
        model.thinking_control,
        true,
    );

    let start = Instant::now();
    let response = BENCHMARK_AGENT
        .post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .header("Authorization", format!("Bearer {key}"))
        .header("Content-Type", "application/json")
        .send(body)
        .map_err(|e| format!("Benchmark request failed: {e}"))?;

    let mut reader = std::io::BufReader::new(response.into_body().into_reader());
    let mut first_token: Option<Duration> = None;
    let mut usage: Option<Usage> = None;
    let mut completed = false;

    loop {
        let mut line = String::new();
        match std::io::BufRead::read_line(&mut reader, &mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("Benchmark stream failed: {e}")),
        }
        let line = line.trim_end();
        if !line.starts_with("data:") {
            continue;
        }
        let payload = line[5..].trim();
        if payload == "[DONE]" {
            completed = true;
            break;
        }
        let Ok(chunk) = serde_json::from_str::<SseChunk>(payload) else {
            continue;
        };
        if let Some(error) = chunk.error {
            return Err(error
                .message
                .unwrap_or_else(|| "The AI engine returned an error.".to_string()));
        }
        if let Some(chunk_usage) = chunk.usage {
            usage = Some(chunk_usage);
        }
        if let Some(choice) = chunk.choices.first() {
            let has_token = choice
                .delta
                .content
                .as_deref()
                .map(|text| !text.is_empty())
                .unwrap_or(false)
                || choice
                    .delta
                    .reasoning_content
                    .as_deref()
                    .map(|text| !text.is_empty())
                    .unwrap_or(false);
            if has_token && first_token.is_none() {
                first_token = Some(start.elapsed());
            }
            if choice.finish_reason.is_some() {
                completed = true;
            }
        }
    }

    let total = start.elapsed();
    if !completed && usage.is_none() {
        return Err("Benchmark ended before the model returned a response.".into());
    }
    let ttft = first_token.unwrap_or(total);
    let (prompt_tokens, completion_tokens) = usage
        .map(|u| (u.prompt_tokens, u.completion_tokens))
        .unwrap_or((0, 0));
    let decode_secs = total.saturating_sub(ttft).as_secs_f64();
    let tokens_per_sec = if decode_secs > 0.0 && completion_tokens > 0 {
        completion_tokens as f64 / decode_secs
    } else {
        0.0
    };

    let (backend, used_mtp, ctx) = {
        let ai = app.state::<AiState>();
        let guard = lock_unpoisoned(&ai.engine);
        (
            guard.variant.map(|v| v.to_string()),
            guard.used_mtp,
            guard.ctx,
        )
    };

    Ok(BenchmarkResult {
        model_id: model.id.to_string(),
        model_name: model.name.to_string(),
        backend,
        used_mtp,
        ctx,
        ttft_ms: ttft.as_millis() as u64,
        total_ms: total.as_millis() as u64,
        prompt_tokens,
        completion_tokens,
        tokens_per_sec,
    })
}

/// Grammar-enforced structured generation: the model cannot produce output
/// that violates `schema` (llama-server compiles it to a GBNF grammar).
/// Cancellable via the same `ai_chat_cancel(request_id)` path as chat: the
/// request runs asynchronously so dropping the HTTP future closes the socket
/// and releases llama-server's single generation slot immediately.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn ai_structured(
    app: AppHandle,
    state: tauri::State<'_, AiState>,
    request_id: String,
    messages: Vec<ChatMsg>,
    schema: serde_json::Value,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    model_id: Option<String>,
    num_ctx: Option<u32>,
) -> Result<serde_json::Value, String> {
    let cancel = Arc::new(Cancellation::new());
    register_stream(&state, &request_id, &cancel)?;

    let result = structured_request(
        &app,
        messages,
        schema,
        temperature,
        max_tokens,
        model_id,
        num_ctx,
        cancel.clone(),
    )
    .await;
    cleanup_stream(&app, &request_id, &cancel);
    result
}

#[allow(clippy::too_many_arguments)]
async fn structured_request(
    app: &AppHandle,
    messages: Vec<ChatMsg>,
    schema: serde_json::Value,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    model_id: Option<String>,
    num_ctx: Option<u32>,
    cancel: Arc<Cancellation>,
) -> Result<serde_json::Value, String> {
    let app_for_ready = app.clone();
    let prepared = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err("cancelled".to_string()),
        result = run_blocking(move || {
            prepare_structured_connection(&app_for_ready, model_id.as_deref(), num_ctx)
        }) => result,
    };
    let (model, port, key) = prepared?;

    let mut body = serde_json::json!({
        "model": model.id,
        "messages": messages,
        "stream": false,
        "response_format": {
            "type": "json_schema",
            "json_schema": { "schema": schema }
        },
    });
    if let Some(t) = temperature {
        body["temperature"] = serde_json::json!(t.clamp(0.0, 2.0));
    }
    if let Some(mt) = max_tokens {
        body["max_tokens"] = serde_json::json!(mt.clamp(64, 8192));
    }
    // JSON drafts must not spend the token budget on hidden reasoning or emit
    // prose before the grammar-constrained JSON. Mirror the other non-streaming
    // generation paths and explicitly disable thinking for capable models.
    apply_thinking_controls(
        &mut body,
        false,
        model.supports_thinking,
        model.thinking_control,
    );

    let client = STRUCTURED_CLIENT.as_ref().map_err(Clone::clone)?;
    let url = format!("http://127.0.0.1:{port}/v1/chat/completions");
    let request = client
        .post(&url)
        .bearer_auth(&key)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send();
    let response = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled".into()),
        response = request => response.map_err(|e| format!("Structured request failed: {e}"))?,
    };
    let status = response.status();
    let parsed: serde_json::Value = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("cancelled".into()),
        parsed = response.json() => parsed.map_err(|e| format!("Invalid JSON response: {e}"))?,
    };

    if parsed["error"].is_object() {
        let msg = parsed["error"]["message"]
            .as_str()
            .unwrap_or("unknown error");
        return Err(format!("Engine error: {msg}"));
    }
    if !status.is_success() {
        return Err(format!("Structured request failed: HTTP {status}"));
    }

    let content = parsed["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(content.trim())
        .map_err(|e| format!("Model output was not valid JSON: {e}"))?;
    Ok(value)
}

fn prepare_structured_connection(
    app: &AppHandle,
    model_id: Option<&str>,
    num_ctx: Option<u32>,
) -> Result<(&'static catalog::ModelEntry, u16, String), String> {
    let target = match model_id {
        Some(id) => Some(catalog::find_model(id).ok_or_else(|| format!("Unknown model: {id}"))?),
        None => {
            let selected = app.state::<AiState>().selected();
            selected
                .as_deref()
                .and_then(catalog::find_model)
                .filter(|model| catalog::is_downloaded(app, model))
        }
    };
    match target {
        Some(want) => engine::ensure_model_ready(app, want, num_ctx),
        None => engine::ensure_ready_for_request(app, num_ctx),
    }
}
/// Run a blocking closure on Tauri's blocking pool and await its result.
/// MUST be `.await`ed (never `block_on`'d): callers are async Tauri commands
/// already running inside the tokio runtime — blocking the worker thread there
/// panics with "Cannot start a runtime from within a runtime" and detaches
/// the spawned task (two detached callers would race on shared files).
pub(crate) async fn run_blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    match tauri::async_runtime::spawn_blocking(f).await {
        Ok(inner) => inner,
        Err(e) => Err(format!("Blocking task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_chat_body, ensure_generation_finished, finalize_generation_text,
        strip_think_fallback, ChatMsg,
    };

    #[test]
    fn rejects_generation_truncated_at_token_limit() {
        assert!(ensure_generation_finished(Some("length")).is_err());
        assert!(ensure_generation_finished(Some("stop")).is_ok());
        assert!(ensure_generation_finished(None).is_ok());
    }

    #[test]
    fn strips_closed_think_blocks() {
        assert_eq!(
            strip_think_fallback("<think>reasoning</think>Answer"),
            "Answer"
        );
        assert_eq!(
            strip_think_fallback("<think>one</think>Answer<think>two</think>"),
            "Answer"
        );
    }

    #[test]
    fn drops_unclosed_think_tails() {
        assert_eq!(strip_think_fallback("<think>still thinking"), "");
        assert_eq!(
            strip_think_fallback("Answer<think>still thinking"),
            "Answer"
        );
    }

    #[test]
    fn leaves_normal_content_alone() {
        assert_eq!(strip_think_fallback("  Answer  "), "Answer");
    }

    #[test]
    fn think_only_generation_is_rejected_as_empty() {
        assert!(finalize_generation_text("<think>only reasoning</think>").is_err());
        assert!(finalize_generation_text("  <think>unterminated").is_err());
        assert!(finalize_generation_text("   ").is_err());
        assert_eq!(
            finalize_generation_text("<think>x</think> Answer ").unwrap(),
            "Answer"
        );
    }

    #[test]
    fn thinking_controls_disable_thinking_for_both_control_styles() {
        let messages = vec![ChatMsg {
            role: "user".into(),
            content: "hi".into(),
        }];
        let template_body: serde_json::Value = serde_json::from_str(&build_chat_body(
            "m",
            &messages,
            None,
            None,
            Some(false),
            true,
            "chat_template_kwargs",
            false,
        ))
        .unwrap();
        assert_eq!(
            template_body["chat_template_kwargs"]["enable_thinking"],
            serde_json::json!(false)
        );
        assert!(template_body.get("reasoning_effort").is_none());

        let effort_body: serde_json::Value = serde_json::from_str(&build_chat_body(
            "m",
            &messages,
            None,
            None,
            Some(false),
            true,
            "reasoning_effort",
            false,
        ))
        .unwrap();
        assert_eq!(effort_body["reasoning_effort"], serde_json::json!("low"));
        assert!(effort_body.get("chat_template_kwargs").is_none());
    }

    #[test]
    fn thinking_controls_are_omitted_for_non_thinking_models() {
        let messages = vec![ChatMsg {
            role: "user".into(),
            content: "hi".into(),
        }];
        let body: serde_json::Value = serde_json::from_str(&build_chat_body(
            "m",
            &messages,
            None,
            None,
            Some(false),
            false,
            "chat_template_kwargs",
            false,
        ))
        .unwrap();
        assert!(body.get("chat_template_kwargs").is_none());
        assert!(body.get("reasoning_effort").is_none());
    }
}
