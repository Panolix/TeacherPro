# TeacherPro v2.14.0

A maintenance release built from the 2026-11-28 codebase audit: a newer
llama.cpp engine, current Tauri and frontend dependencies, and the confirmed
correctness and performance fixes from the audit. Lesson, calendar, mindmap and
Subject DB behavior is unchanged.

## Highlights

- **Newer AI engine** - the bundled llama.cpp sidecar moves from `b11960`
  (v0.8.0) to `b12977` (v1.1.1). This brings Qwen3.5/3.6/4 MTP fixes, Gemma 4
  MTP memory improvements, Vulkan Flash Attention tuning, Metal bf16 K/V and
  ggml 1.2.0. Existing models keep working; the optional Windows CUDA pack
  reinstalls itself once.

- **No more engine restart races** - stop/start or a context-size change on the
  same model can no longer be corrupted by the previous startup thread. A stale
  thread could previously mark the new engine ready too early or kill it.

- **UI stays responsive during AI start/stop and printing** - these commands no
  longer run blocking subprocess and lock work on the main thread.

- **Faster startup and lighter memory** - components only re-render for the state
  they actually use, instead of every mounted view reacting to unrelated state
  changes (for example an AI status message or a save-state flip).

- **Snappier knowledge-base search** - dense retrieval no longer allocates a
  vector per chunk or sorts the entire subject; it keeps a bounded top-k and
  fetches text only for the winners. PDF imports use cached SQL statements.

- **Security** - a high-severity `DOMPurify` advisory inherited from the PDF
  library is cleared, and `.svg` materials can no longer be handed to the OS
  default handler (where embedded scripts would run). They still preview safely
  inside the app.

## Changed

- Tauri 2.13.0 and current 2.x plugins, TipTap, Zustand, Tailwind, Vite 7.3.8,
  TypeScript 5.9.3, ESLint and Vitest. No major-version migrations are included.

## Fixed

- A stale engine-readiness thread could flip `ready` early or kill a newly
  restarted engine running the same model.
- Lazy AI starts ran a warmup prompt that competed with the waiting user request
  for the engine's single slot.
- Release builds inherited the sidecar's `stdout`/`stderr`, allowing a full
  pipe buffer to stall generation.
- Dense search buffered and sorted every chunk in a subject; FTS interpolated
  its `LIMIT` instead of binding it; SQLite work ran on the async worker.
- Material links could open `.svg` files in a browser context.
- Unscoped store subscriptions re-rendered all mounted views on unrelated state
  changes.

## Notes

- Users with the optional CUDA acceleration pack will see it reinstall once
  after updating; until then the app uses the bundled Vulkan engine.
- Lazy-loading the editor/calendar/mindmap chunks is deliberately **not** in
  this release: under React StrictMode it can surface a TipTap
  "editor view is not available" crash when a view remounts. It stays a
  follow-up.
- The remaining audit items (`register_vault_root` authorization and overview
  chunking) are unchanged and still tracked.
