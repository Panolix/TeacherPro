# AI v3 — Implementation Status

Current as of **2026-12-18** (`v1.0.0`). See [CHANGELOG.md](../CHANGELOG.md) for
release history and [HISTORY.md](./HISTORY.md) for the archived project history.

## Engine and models

- **Engine:** bundled `llama-server` from the pinned llama.cpp build `b13368`
  (`v1.2.0`) configured in `scripts/engine-config.json`. Platform variants:
  Windows x64 Vulkan, macOS Apple Silicon (arm64 Metal), Linux x64 Vulkan.
  macOS builds target Apple Silicon only; Intel Mac support was dropped after
  upstream stopped publishing macOS x64 llama.cpp binaries.
- **Lifecycle:** loopback-only on an ephemeral port with a per-spawn API key,
  lazy start on first use, background warmup after readiness, and shutdown on
  app exit. A monotonic generation counter prevents stale readiness/warmup
  threads from affecting a restarted engine, an `exiting` flag prevents
  orphans racing shutdown, and a crashed child transitions READY to FAILED so
  the next request restarts it.
- **Spawn flags:** `--jinja --no-webui -m <gguf> -c <ctx> -np 1 -fa on -ctk q8_0
  -ctv q8_0`. Models with a lazy tensor (Qwen4's 20B n-gram table) also pass
  `--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU` so the table
  streams from disk instead of occupying Metal/CUDA VRAM or unified memory.
  Then `--host 127.0.0.1 --port <p> --api-key <uuid>`. Supported draft
  models use `--spec-draft-model <file> --spec-type draft-mtp` (with
  `--spec-draft-n-max` / `--spec-draft-p-min`), otherwise the engine falls back
  to `--spec-type ngram-simple`. Do not add `-ngl`; llama.cpp's fit logic stays
  active.
- **CUDA pack (optional):** installed from Settings and selected only when the
  detected GPU vendor is NVIDIA. Other vendors fall through to the bundled
  engine.
- **Model catalog:** 15 main GGUF entries (Qwen 3.5/3.6/3.8/4, Gemma 4 QAT,
  Ministral 3, GPT-OSS 20B) plus the separate SmolLM2 smoke model. Qwen4 35B
  A3B uses a single-file 23.3 GB IQ2 GGUF with a lazy 20B n-gram table.
  Downloads are resumable and SHA-256 verified; all 15 entries and MTP sidecars
  were re-verified against Hugging Face on 2026-12-22. Model selection is
  hardware-aware and the selected model is persisted in settings. The UI orders
  models by recommended-for-this-machine, then Lite → Balanced → Pro → XL →
  Workstation → EU and size ascending.
- **Downloads and deletes:** cancellation is preserved through the MTP phase;
  deleting models, legacy files, or engine packs runs on the blocking pool and
  waits for download worker threads before removing files.

## Retrieval and generation

- **Embeddings:** in-process CPU **IBM Granite Embedding 311M Multilingual R2**
  (int8 ONNX via fastembed, 768-dim, CLS pooling). PDF chunks are embedded in
  batches of 32 so concurrent chat retrieval can interleave.
- **Subject DB:** one SQLite index per vault (`<vault>/SubjectDBs/index.db`)
  combining dense vector cosine search with FTS5 keyword search; queries use
  reciprocal-rank fusion. The index records the `embedder_id` and resets when
  the embedder changes.
- **Reranker (optional, CPU):** **BAAI BGE Reranker v2 M3**
  (`onnx-community/bge-reranker-v2-m3-ONNX`) with resumable SHA-256 downloads,
  cancellation, removal, and RRF fallback.
- **Generation paths:** streaming chat (`ai_chat` + `ai_chat_cancel`), one-shot
  generation (`ai_generate_text_v2`), and cancellable grammar-enforced JSON
  generation (`ai_structured`, async `reqwest` + `ai_chat_cancel`).
  Non-streaming and structured paths explicitly disable thinking/reasoning for
  thinking-capable models. Token counts use the engine tokenizer
  (`ai_count_tokens`).
- **UI:** AI Chat and Draft Generator support knowledge-base scope, method-bank
  injection, context-budget tracking, localized citation page labels, and
  closing the Draft Generator with Escape.

## Release and verification notes

- AI is disabled by default (`aiEnabled: false`); enabling it leaves the rest of
  the app unchanged.
- Models and embeddings are downloaded at runtime, never bundled; the pinned
  llama.cpp engine is bundled as an app resource.
- Verify with `npm test`, `npm run lint`, `npm run verify:i18n`, `cargo test`,
  `cargo clippy --all-targets -- -D warnings`, and a local installer build
  (`npm run release:windows` on Windows).
