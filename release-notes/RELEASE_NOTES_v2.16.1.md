# TeacherPro v2.16.1

A security, reliability, and performance patch release addressing the v2.16.0 deep audit. It hardens lesson previews, print spool privacy, local AI cancellation, Subject DB retrieval/OCR, and vault/trash handling, while cutting the initial startup bundle roughly in half. Existing vaults, saved mindmaps, settings, downloaded models, and engine packs remain compatible.

## Highlights

- **Faster startup:** the lesson editor (TipTap), mindmap view, mindmap previews, and PDF export libraries now load on demand. The initial eager JavaScript bundle drops from about 1.16 MB to about 0.57 MB (minified) before gzip.
- **Safer lesson previews:** `font-family` values from lesson content are HTML-escaped before being written into preview markup, closing an attribute-injection gap.
- **Private macOS print spooling:** print copies in `/private/tmp` are created with `0600` permissions and stale `teacherpro-print-<uuid>.pdf` files older than 24 hours are pruned automatically.
- **Cancellable AI actions:** inline AI rewrite/translate is now cancellable through the same cancellation channel as chat and structured drafts, frees llama-server's single generation slot when cancelled, and is visible to the benchmark busy check. The initial embedding-model download and long OCR imports can now be cancelled from the Knowledge Databases panel.
- **More reliable Windows & Subject DB behavior:** Windows download finalization uses an atomic replace instead of deleting the destination first; Subject DB queries open SQLite read-only; PDF/OCR and SQLite work no longer run on Tokio async worker threads.

## Fixed

- **Security & privacy:** escaped font-family preview styles; created macOS print spool copies as `0600` and pruned stale spool files; removed the unnecessary PowerShell `-ExecutionPolicy Bypass` argument; canonicalized paths before handing them to OS commands (stripping the Windows `\\?\` prefix); validated permanently deleted trash paths against traversal.
- **Local AI:** routed `ai_generate_text_v2` through async `reqwest` with `stream_cancels`; disabled redirects on loopback-only ureq agents; rounded RAM to the nearest GiB on Windows and macOS so nominal 16 GB machines keep 16 GB model tiers; advanced the reranker download generation on cancel so stale progress cannot overwrite `cancelled`; wired cancellation and generation gating into the initial Granite embedding-model download.
- **Subject DB & RAG:** `subject_db_query` uses a read-only SQLite connection; scan discovery, resets, checks, and writes run on the blocking pool; OCR emits per-page progress events (`phase: "ocr"`) and checks cooperative cancellation between pages and embedding batches.
- **Vault & editor UI:** `reorderCalendarLessons` now writes rolling document backups; `duplicateLesson` keeps nested lessons in their subfolder; debug log event IDs are monotonic; `permanentlyDeleteTrashEntry` rejects unsafe relative paths; repeated-name validation keeps legal Unix material names deletable.
- **Text & dialogs:** translation placeholders no longer interpret `$&`, `$1`, `$'`, or `$$` in error messages; blocking browser `alert()` calls were replaced with native Tauri message dialogs.
- **Build & CI:** `fetch-engines.mjs` fails closed when a pinned SHA-256 is missing or malformed; ESLint now also covers `scripts/**/*.mjs`, `vite.config.ts`, and `eslint.config.js`.

## Changed

- Removed the custom Rollup `manualChunks` map that was pulling shared React/preload dependencies into eagerly loaded vendor chunks; lazy views now genuinely split on demand.
- Added regression coverage for preview escaping, translation `$` patterns, nested lesson duplication, calendar backups, trash path validation, rounded RAM conversion, reranker cancellation, stale print spool pruning, and read-only SQLite queries.
- Documented remaining deferred items and watch items in [`docs/AUDIT_FOLLOWUPS.md`](https://github.com/Panolix/TeacherPro/blob/main/docs/AUDIT_FOLLOWUPS.md).

## Notes

- No vault or file schema migration is required; existing `.json` lessons, mindmaps, settings, models, and engine packs remain compatible.
- The inline rewrite/translate flow is cancellable via the backend and on editor unmount, but there is no dedicated Cancel button in the context menu yet; see `docs/AUDIT_FOLLOWUPS.md`.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.
- macOS `open -a Preview` printing, Windows PowerShell printing, and system Tesseract OCR cancellation should be spot-checked in the release installers; see `docs/AUDIT_FOLLOWUPS.md`.

## Downloads

- **Windows (x64):** `TeacherPro-2.16.1-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.16.1_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.16.1_amd64.deb`, `TeacherPro-2.16.1-1.x86_64.rpm`, `TeacherPro_2.16.1_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
