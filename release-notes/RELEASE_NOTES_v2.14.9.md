# TeacherPro v2.14.9

A deep-audit reliability and security release. It hardens lesson/mindmap persistence and close/save flushes, tightens vault path containment, fixes local AI engine/download/reranker races, makes structured drafts cancellable, improves Subject DB listing and counts, and cleans up editor/chat/view lifecycle issues. Existing vaults, settings, downloaded models, and engine packs remain compatible.

## Highlights

- **Safer lesson and mindmap saves:** queued saves merge the newest live document state, stale active paths are re-read after flushes, rapid lesson/mindmap opens cannot race, cross-view content is cleared, and autosave retry timers/baselines/manual-save races are fixed.
- **Tighter vault containment:** Subject DB commands require the exact registered vault root, open/reveal reject `$TEMP` paths, filesystem scope grants validate the whole batch first, and material/preview/trash paths reject traversal segments.
- **More reliable local AI:** crashed `llama-server` processes are detected and restarted, engine shutdown cannot orphan a concurrently spawned child, structured draft generation is cancellable from the Draft Generator, wrong-model requests preempt instead of stalling, and model/CUDA-pack deletion waits for worker threads.
- **Subject DB and RAG fixes:** read-only listings wait on SQLite busy locks instead of appearing empty, blocking work runs off async workers, per-file chunk counts are real, replaced zero-chunk PDFs clear stale chunks, and RRF tie-breaking is deterministic.
- **Editor and UI polish:** stopping chat before the first token cancels cleanly; Markdown entity decoding no longer corrupts code blocks; modals shield side panels from Escape; Mindmap autosave/preview/drag handling is stabilized; Settings polling no longer overlaps; sidebar drag is rAF-throttled; unique lesson/mindmap previews render task lists, code blocks, links, and text styles.
- **Packaging and CI:** universal macOS builds now bundle both Apple Silicon and Intel engines, stale engine pins are replaced automatically, release workflows run the full verification/test suite, and the Windows NSIS installer detects full-path `msiexec` uninstall strings and closes active CUDA pack engines.

## Fixed

- Lesson persistence: queued lost-update merges, stale `activeFilePath` across async flush, open-request races, cross-view stale content, `flushPendingAutosave` baseline race, untracked autosave retry timers, and `Ctrl+S` vs armed autosave race.
- Security: exact `validated_vault_path`, vault-only open/reveal, atomic fs-scope batch validation, traversal validation in MaterialLink/Mindmap/previews/trash restore, and canonical/raw dialog scope checks for PDF imports.
- AI: crashed engine detection, exit spawn race, cancellable `ai_structured`, empty-after-`<think>` rejection, wrong-model readiness stall, downloader deletion race, reranker cancellation generation, progress total continuity, and unknown tokenizer model errors.
- Subject DB/RAG: invalid topic-without-grade deletion hierarchies are rejected, listing errors and busy timeouts are fixed, real per-file chunk counts, zero-chunk replacement pruning, deterministic RRF ties, and early OCR page-count rejection.
- UI/installer: AI chat Stop handling, `AiMarkdown` code-safe entity decoding, Draft Generator cancel/stale guards and class default, selection action concurrency guards, Escape/zoom shortcut guards, Mindmap timers/previews/drag stringify, Subject DB Manager counts/errors, Settings polling/cancel, sidebar drag throttling, calendar cross-day refresh/order, TipTap preview serializer, NSIS WiX/CUDA handling, and AppleScript print timeout.

## Changed

- Universal macOS release assets bundle `macos-arm64-metal` and `macos-x64-cpu`; engine downloads track pins with `.engine-pin` and replace stale directories.
- Release workflows run `verify:*`, TypeScript, ESLint, frontend/Rust tests, and `cargo clippy --all-targets`; CI clippy covers all targets.
- Dependency cleanup: `@tiptap/extension-text-style` aligned to `^3.35.1`; removed unused `autoprefixer`/`postcss`; stripped remaining source BOMs; declared Rust MSRV `1.88`; moved README screenshots to `docs/screenshots/`, removed template SVGs, and shrank the favicon.
- Lesson indexing reads each lesson once with bounded concurrency; automatic trash cleanup runs at most once per vault/day.

## Notes

- No Subject DB schema migration is required; existing vaults, downloaded models, and engine packs remain compatible.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.

## Downloads

- **Windows (x64):** `TeacherPro-2.14.9-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.14.9_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.14.9_amd64.deb`, `TeacherPro-2.14.9-1.x86_64.rpm`, `TeacherPro_2.14.9_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
