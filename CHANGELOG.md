# Changelog

## [1.4.3] - 2026-12-24

- Switch default accent color to sky blue (`#38aee6`) with dark `#06131c` ink across TopBar, `Button`, `MethodBankPanel`, `AiChatPanel`, `ErrorBoundary`, context menus, and `editor.css`; keep neutral `#181818` / `#1e1e1e` shell.
- Standardize danger buttons (`rgba(244, 67, 54, 0.12)` / `0.40` border / `#f87171`), clean border-only keyboard focus, and centered `.tp-btn` text.
- Swap **Notes** icon to `StickyNote`, swap **AI Chat** send icon to `ArrowRight` (`6px` radius), align **Weekly View** to exact `28px` / `gap-1.5`, match **Method Bank** **Insert** button to `h-8`, and improve **AI Chat** header spacing, active **Thinking mode** pill, and disabled `Trash2`/`Brain` visibility.

## [1.4.2] - 2026-12-23

- Remove flag emoji from the **Settings → Appearance** language buttons so the **English** / **Deutsch** switcher looks identical on macOS and Windows (Windows lacks flag glyphs in its emoji font and showed fallback letters instead).

## [1.4.1] - 2026-12-23

- Clean up **Settings → Databases**: hide OCR boilerplate when healthy, move scan controls into a collapsible **Scan options** panel, add a custom accessible OCR dropdown, sharpen header button hierarchy, and show the setup hint only when empty.
- Change `Auto` OCR mode to try **PP-OCRv6 Medium** first with Tesseract/Apple Vision fallback, and default the Databases tab to **Automatic (PP-OCRv6 Medium)**.
- Fix 21 Tailwind v4 `text-[var(--tp-font-...)]` classes across 11 components to `text-[length:var(--tp-font-...)]` so `font-size` applies properly (fixes the oversized Settings footer hint and other chrome labels).
- Let `Escape` close an open combobox inside Settings before closing the modal, and theme `summary:focus-visible` with the accent outline.

## [1.4.0] - 2026-12-23

- Bundle PDFium and PP-OCRv6 for offline scans. Add page-level OCR review, selective corrections and import coverage reporting.
- Improve table and column ordering, bilingual knowledge-base search, citations, and recovery of sparse and rotated pages.
- Protect pending lesson and mind-map saves, warn about material links before renaming, and confirm affected Lore books before resetting an index.
- Improve large PDF export, calendar updates and AI context handling. See the [release notes](docs/releases/v1.4.0.md) for upgrade guidance.

## [1.2.2] - 2026-12-22

### Changed
- **Code structure & modularity:** split `src-tauri/src/lib.rs`, `src/index.css`, `src/components/SettingsModal.tsx`, `src/components/MindmapView.tsx`, `src/components/settings/AiTab.tsx`, and parts of `src/components/SidebarMinimal.tsx` into focused modules with no behavior or output changes.
- **Shared helpers & CI hygiene:** deduplicated accent-color and embedder-download-state helpers (`src/utils/colors.ts`, `src/utils/embedderModels.ts`; emerald/amber swatches now match applied `#059669`/`#d97706`), folded cross-platform builds into `.github/workflows/release.yml`, added `--locked` to cargo CI/release commands, removed unused mobile icons and stale docs, and refreshed `README.md` and history notes.

## [1.2.1] - 2026-12-22

### Fixed
- **Settings → Knowledge bases with older index files:** listing databases no longer fails with `Failed to list imported Lore books: no such table: documents` when `SubjectDBs/index.db` was created by an older release whose schema predates the `documents` table. Read-only listings skip the Lore-book query until the next Scan & Import (or Lore import) opens the database read-write and adds the missing table automatically.

## [1.2.0] - 2026-12-22

### Added
- **Bundled third-party notices:** `THIRD_PARTY_NOTICES.txt` now collects license metadata and texts for all Rust crates and production npm packages and is bundled in installer resources; the full SIL OFL 1.1 text with per-family copyright notices is included for the bundled fonts.
- **Dense retrieval confidence floors:** per-embedding-model cosine floors (Granite 0.83, BGE-M3 0.45, Qwen3-Embedding 0.6B 0.45) drop weak dense-only tails and let knowledge-base queries abstain instead of returning unrelated chunks. Keyword hits bypass the floor.
- **AI Chat model badge:** the chat header now shows the resolved model actually in use (for example `Qwen3.8 27B`) with the full catalog name as tooltip instead of `Auto (v3)`.
- **Third-party notices generator:** `scripts/generate_third_party_notices.py` regenerates the bundled notices after dependency updates.

### Changed
- **PDF extraction:** replaced `pdf-extract` with `pdf_oxide` (pure Rust, MIT/Apache-2.0). The old extractor silently dropped right-hand columns and table cells on multi-column worksheets; the new extractor preserves them. Chunker version bumped to `chars-1000-150-v2` so existing databases rebuild once on the next Scan & Import.
- **PDF size limit:** raised the PDF cap from 250 MB to 1 GiB and removed the separate 250 MB check from file fingerprinting. The real 260-page / 772 MB German history textbook now scans successfully (1,154-chunk mixed index in ~110 s with Granite, ~79 s with BGE-M3).
- **Citations in AI Chat:** source chips now show only sources actually cited inline in the answer (falling back to all retrieved sources when no inline citation is present). Default English/German chat prompts ask for inline citations only and no duplicate trailing "Sources"/"Quellen" list.
- **MTP engine stability:** llama.cpp b13368 `draft-mtp` with more than one speculative draft token caused a CUDA illegal memory access after roughly 4.5k generated tokens and aborted `llama-server.exe` with `0xc0000409`. MTP is now capped at one draft token, which is stable through the full 8,192-token budget and measured as fast or faster (~91 tok/s on Qwen3.8 27B).
- **AI model ordering:** the AI Features list and routing dropdowns are grouped alphabetically by model family (Gemma, GPT-OSS, Ministral, Qwen) and then by parameter count/size within each family; the hardware-recommended model keeps its badge but is no longer pinned to the top.
- **Mind map context menus:** node shape buttons are icon-only with tooltips/ARIA labels, matching the already icon-only line style, stroke, and arrow controls.
- **Dependency refresh:** added `pdf_oxide` 0.3.78 and regenerated `THIRD_PARTY_NOTICES.txt`; removed `pdf-extract`.
- Bumped application version to 1.2.0.

### Fixed
- Multi-column worksheet text loss in knowledge-base imports (for example, the Metöken rights/duties column in `Arbeitsblatt3.2.pdf` was previously missing from the indexed chunk).
- `llama-server.exe` crash (`0xc0000409`) during long thinking generations with MTP on CUDA.
- Chat sources panel listing every retrieved chunk instead of the sources the answer actually cited.

## [1.1.4] - 2026-12-22

### Added
- **Knowledge-base models in Settings → AI:** three explicitly downloadable CPU embedding models in ascending runtime cost — **Light:** IBM Granite Embedding 311M R2 (int8 ONNX, 768-dim, ~348 MB); **Balanced:** BAAI BGE-M3 (int8 ONNX, 1024-dim, 8K context, ~587 MB); **Quality:** Qwen3-Embedding 0.6B (Q8 GGUF via fastembed's candle backend, 1024-dim, official query instruction, 32K context, ~651 MB). Each card has download, live progress, cancel/resume, remove, and selection; the device-local selection is stored as `aiRagEmbedderId`.
- **Lore book import:** Databases → Import Lore book reads a processed Lore folder (`book.json` + `chunks.jsonl` or `units.jsonl`), splits oversized units with TeacherPro's chunker, re-embeds everything with the selected TeacherPro model (Lore's 2560-dim vectors are never imported), and stores it as a page-aware virtual document that stays visible, survives Scan & Import retention, and can be deleted like a PDF.
- **Apple Silicon GPU acceleration for Qwen3:** the macOS build enables fastembed's custom Metal kernels for Qwen3 (`metal` feature) with a probe self-test and CPU fallback. Qwen3-0.6B embedded 32 textbook chunks in 3.38 s on Metal vs 20.75 s on CPU (~6×), cosine 0.9996 vs CPU.

### Changed
- **No implicit embedding downloads:** importing or querying a knowledge base no longer auto-downloads Granite. Databases shows the selected model status with an AI-settings link, Scan & Import stays disabled until it is downloaded, and a missing model returns an actionable error.
- **Larger knowledge-base chunks:** target chunk size is now 1000 characters with 150-character overlap (previously 500/100); a new `chunker_version` meta key re-indexes existing databases once on the next Scan & Import. On the 260-page history textbook this lifted dense retrieval MRR@10 from 0.78 to 0.95 (nDCG 0.82 → 0.91).
- **Faster indexing & cleaner fusion:** ONNX document indexing token-buckets chunks across each document before batching (~19% faster embedding: 367 chunks 47.8 s → 38.7 s including tokenization, with equal retrieval quality). Hybrid queries now fuse dense vectors with precise AND-only FTS5 matches; excluding OR-fallback stopword noise lifted textbook MRR from 0.90 to 0.97 and kept exercise-sheet MRR at dense-only level.
- **Model setup & safety:** query prefixes are applied only to queries for Qwen3; all ONNX sessions force `AutoDevicePolicy::PreferCPU` to avoid macOS CoreML initialization stalls; reranker downloads remain CPU-only and opt-in.
- **Dependency upgrades:** fastembed 8.0 (Qwen3 GGUF support), reqwest 0.13, sha2 0.11, whatlang 0.18, `@xyflow/react` 13.1 (changeset API migration, forced dark color mode, preserved fit-view padding), TypeScript 7.1 with a TypeScript 6 alias for typescript-eslint, Vite 8.4, `@vitejs/plugin-react` 6.3, html-to-image 2.2.4, jsdom 29.1. The ureq 2→3 migration remains deferred (touches chat, engine health/warmup and downloaders).
- Bumped application version to 1.1.4.

### Removed
- Automatic embedding-model download and the `embed-model-download` progress listener in Databases.

## [1.1.3] - 2026-12-22

### Removed
- **Qwen3.6 35B A3B (XL):** removed the older entry now that Qwen4 35B A3B replaces it in the same 35B-A3B class with lower RAM requirements. Its old GGUF filename is listed as a legacy file on the Qwen4 card so it can be cleaned up from Settings.

### Changed
- **Safe dependency updates:** Tiptap 3.35.3, Tauri CLI 2.13.1, lucide-react 1.95.0, zustand 5.1.1, ESLint 10.17.0, typescript-eslint 8.77.0, `@types/react` 19.3.4, globals 17.15.1, tokio 1.55.0, zip 9.10.0 and compatible transitive lockfile updates. `npm audit` remains clean.
- Bumped application version to 1.1.3.


## [1.1.2] - 2026-12-22

### Added
- **Qwen4 35B A3B (XL):** added `qwen4-35b-a3b`, a compact single-file 23.3 GB IQ2 GGUF (`Qwen4-35B-A3B-AD-IQ2-NoMTP.gguf`) with SHA-256 verification, 64K context, thinking support and a lazy-loaded 20B n-gram table.
- **Lazy PLE engine flags:** Qwen4 runs with `--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU` so its n-gram table streams from SSD instead of occupying unified memory or Metal VRAM; context budgeting subtracts the lazy bytes.

### Changed
- **AI model list ordering:** the AI Features list and both routing dropdowns now pin the hardware-recommended model first, then order Lite → Balanced → Pro → XL → Workstation → EU with smaller files first inside each tier; tier labels are capitalised.
- Updated AI catalog verification date and model status documentation.
- Bumped application version to 1.1.2.

## [1.1.1] - 2026-12-22

### Added
- **Mind map node shapes:** rounded, pill, square and oval, selectable from the node context menu. Connection handles now follow the visible outline of the chosen shape and re-measure when the shape or node size changes.
- **Mind map line styling:** right-click any connection for the node colour palette plus custom colours (default stays normal grey), line style (smooth, curved, step, straight), stroke (solid, dashed, dotted), arrowheads (none, end, both) and Delete Line.
- **Apply colour scope:** colour either the clicked line or all lines leaving the same node, with a live indicator when the source node has multiple outgoing connections.
- **Draggable edge reconnection** and styled connection preview line.
- **Material context menu actions** to insert files at the cursor in a lesson or drag them into a lesson table.
- **New README screenshots** with English UI, expanded sidebar folders, the AI settings dialog, PDF preview and material workflow examples.
- **Method Bank ordering:** filter buttons and the unfiltered item list now follow the lesson-table column order: Phase, Method, Social form.

### Changed
- Line context menu now shows visual SVG previews for path style, stroke and arrows, places the shared colour palette at the bottom, and clamps itself inside the viewport after measuring.
- Swatches in both node and line colour grids are fixed square controls matching the node selector.
- Bumped application version to 1.1.1.

> **Version reset note:** Public GitHub releases reset to `v1.0.0` on 2026-12-18 (after `v2.16.6`). Entries below are kept for pre-reset history.

## [2.16.3] - 2026-12-16

### Fixed
- **macOS app icon bundle:** rebuilt `src-tauri/icons/icon.icns` with `iconutil` so it contains the complete 10-size (16–1024 px) icon family; the v2.16.2 bundle only exposed 16/32/128 px to macOS (larger frames were unreadable JPEG-2000 chunks). The refreshed TeacherPro artwork is unchanged.
- **Version:** synchronized to `2.16.3` across manifests and lockfiles.

## [2.16.2] - 2026-12-16

### Fixed
- **Content panel crash on lesson/mindmap navigation:** reverted the v2.16.1 lazy-loading of `Editor`, `MindmapView`, and the read-only `MindmapPreview` back to eager static imports. Under `React.lazy`/`Suspense`, TipTap's deferred editor teardown could race against `EditorContent` mount and throw `[tiptap error]: The editor view is not available. Cannot access view['dom']. The editor may not be mounted yet.` when opening lessons or mindmaps.
- Added defensive `try/catch` guards around TipTap `editor.view` access in the slash-menu refresh and native editor drag/drop listener setup so an unavailable view during mount/unmount clears the menu or skips binding instead of crashing the content panel (`useEditorMethodAndDrop.ts`).
- Restored the original `vite.config.ts` named vendor chunks alongside the eager imports, bringing back instant in-app lesson/mindmap navigation and the v2.16.0 caching layout.

### Changed
- Removed the persistent amber “Unsaved changes” message from the bottom status bar; saving, saved-time, and save-failure indicators remain, but typing/short autosave windows no longer flash a distracting warning.
- Updated `docs/AUDIT_FOLLOWUPS.md` to record the lazy-loading rollback and TipTap mount-lifecycle constraint for future performance work.
- Refreshed the application icon set (`public/icon.png` and the Tauri bundle icons) with the cleaned-up artwork.

## [2.16.1] - 2026-12-16

### Fixed
- **Security and privacy:** escaped `font-family` values in lesson preview HTML so quotes cannot break out of the inline `style` attribute; macOS print spool copies are created with `0600` permissions and stale `teacherpro-print-<uuid>.pdf` files older than 24 h are pruned on startup and before printing; removed the unnecessary `-ExecutionPolicy Bypass` flag from Windows PowerShell printing; canonicalized validated paths before passing them to OS open/print/reveal commands (stripping Windows `\\?\`/UNC verbatim prefixes); permanently deleting a trash entry now validates its relative path against traversal (`..`, `.`, NUL, backslashes, Windows drive prefixes, trailing dot/space) while still allowing Unix-legal material names.
- **Local AI:** `ai_generate_text_v2` is now an async cancellable `reqwest` request registered in `stream_cancels` (like chat/structured), freed on cancellation and visible to `ai_benchmark`'s busy check; the editor passes a request id and cancels in-flight rewrite/translate requests on unmount. Loopback ureq agents set `.redirects(0)` while download agents keep redirect support. Windows and macOS RAM probes round bytes to the nearest GiB (`bytes_to_rounded_gib`) so nominal 16 GB machines keep 16 GB tiers. `ai_reranker_download_cancel` advances the job generation so late progress cannot overwrite `cancelled`. Initial Granite embedding-model downloads now pass a cancellation flag with generation-gated progress events and a new `ai_embed_download_cancel` command.
- **AI downloads:** Windows `finalize_part_file` uses `MoveFileExW(MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)` instead of deleting the destination before rename.
- **Subject DB and RAG:** `subject_db_query` uses `open_read_only`; scan discovery, resets, document checks, replacements and retention run on the blocking pool; OCR checks cooperative cancellation between pages and emits `subject-db-progress` events with `phase: "ocr"` and page counts; scans, embedding batches and embedding-model downloads can be cancelled via `subject_db_cancel_scan`, and cancelled scans stop processing remaining files while preserving existing rows.
- **Store and UI:** `reorderCalendarLessons` creates rolling document backups before overwriting lessons; `duplicateLesson` resolves nested lessons to their own parent folder and passes a plain basename to `ensureUniqueTargetPath`; `alertT` uses native plugin-dialog `message()` instead of blocking `window.alert()`; `logDebug` event ids use a monotonic counter; `t()` substitutes placeholder values literally so `$&`/`$1`/`$'`/`$$` in error text are preserved; `SubjectDbManager` shows OCR page progress, a Cancel button for scans/embedding downloads, and localized chunk counts.
- **Build and CI:** `fetch-engines.mjs` fails closed before downloading when the pinned SHA-256 is missing or malformed; ESLint additionally covers `scripts/**/*.mjs`, `vite.config.ts`, and `eslint.config.js` (Node globals); `npm run lint` lints those paths too.
- **Hygiene:** removed redundant re-canonicalization of the registered vault root in `validated_vault_path`; updated stale bge-m3/`selected_model` comments; documented deferred items and watch items in `docs/AUDIT_FOLLOWUPS.md`.

### Changed
- `Editor`, `MindmapView`, and the read-only `MindmapPreview` are loaded with `React.lazy`/`Suspense`; removed the manual Rollup vendor chunk map that was merging React and Vite's preload helper into eagerly loaded vendor chunks, reducing the initial eager JS bundle from about 1.16 MB to about 0.57 MB (minified).
- Added regression tests for preview escaping, literal placeholder substitution, nested lesson duplication, calendar reorder backups, trash relative-path validation, rounded byte-to-GiB conversion, reranker cancel generation handling, stale print spool pruning, and read-only SQLite dense/FTS queries.

## [2.16.0] - 2026-12-14

### Added
- Mindmap node clipboard and selection shortcuts: `Ctrl/Cmd+C` copies selected nodes plus edges between them, `Ctrl/Cmd+X` cuts selected nodes, `Ctrl/Cmd+V` pastes fresh-ID copies with offset positions and remapped internal edges, `Ctrl/Cmd+A` selects all nodes, and `Delete`/`Backspace` remove selected nodes.
- Node and pane context menus now expose Copy, Cut, Paste, and Select All Nodes actions; multi-select works with `Ctrl/Cmd+click` or `Shift+drag`.

### Changed
- Added unit coverage for mindmap clipboard snapshotting (selected nodes + internal edges) and paste instantiation (fresh IDs, offsets, selection, edge remapping).
- Updated README mindmap feature description for node clipboard shortcuts.

## [2.15.0] - 2026-12-14

### Added
- Mindmap nodes now expose eight attachment points: the existing top/left/bottom/right center handles plus four corner handles (`top-left`, `top-right`, `bottom-right`, `bottom-left`). Existing saved edge handle ids remain compatible.

### Changed
- Mindmap connections use React Flow's loose connection mode, so any handle can start or end an edge (no longer restricted to bottom/right → top/left).
- Multiple connections between the same pair of nodes are allowed at different attachment points; duplicate detection compares exact handle endpoints and blocks only exact duplicates or the same physical connection in reverse.
- Updated README mindmap feature description for the new handles and multi-connection support.
- Added unit coverage for same-pair connections at different handles and duplicate/reverse rejection.

## [2.14.9] - 2026-12-14

### Fixed
- **Persistence and editor safety:** queued lesson saves merge the newest live document state instead of overwriting earlier queued metadata; rename/move/delete/reorder actions re-read `activeFilePath` after async flushes; concurrent `openLesson`/`openMindmap` calls use a monotonic request token; cross-view lesson/mindmap content is cleared and saves are root-guarded; `flushPendingAutosave` updates saved snapshot/meta baselines; 600 ms autosave retry timers are tracked and cancelled on unmount/manual save; metadata indexes update even when a background index build has not populated the key yet; atomic temp recovery files are hidden dotfiles; deleted lessons/mindmaps are pruned from recents and only recorded after successful parsing.
- **Security and path handling:** `validated_vault_path` requires exact equality with the registered vault root; Subject DB deletion rejects `(grade=None, topic=Some)` hierarchies; `open_file_in_default_app` and `reveal_item_in_file_manager` no longer accept `$TEMP` paths; `allow_fs_scopes` validates the full batch before mutating scope and receives an explicit directory flag; MaterialLink/Mindmap/preview/trash-restore paths reject traversal and unsafe segments; `subject_db_add_pdfs` accepts canonical or raw dialog-scoped paths and rejects `..`.
- **Subject DB and RAG:** read-only listings use a 5 s SQLite busy timeout and propagate errors; blocking FS/SQLite work runs on `spawn_blocking`; per-file chunk counts are real; zero-chunk replacement PDFs clear stale chunks and fingerprints; RRF ties break deterministically by chunk id; OCR checks `pdfinfo` page count before rendering 301 pages; SQLite error handling and chunk counts are covered by tests.
- **Local AI:** a crashed `llama-server` is detected from `connection()` and transitions to failed for automatic restart; `kill_on_exit` cannot leak an engine spawned concurrently with exit; `ai_structured` is cancellable through `ai_chat_cancel` using async `reqwest`, with Cancel wired into the Draft Generator; `ensure_model_ready` preempts a different model/context instead of waiting on and propagating its failure; `<think>`-only responses are rejected as empty; model/CUDA-pack deletion waits for download worker threads; reranker attempts use fresh generation/cancel tokens; download progress keeps a stable aggregate total; unknown explicit tokenizer model ids are rejected.
- **Editor, chat, and UI:** stopping AI chat before the first token cancels cleanly instead of writing `(No response)`; `AiMarkdown` decodes entities only in prose and memoizes blocks; AI selection actions have busy/unmount guards; Draft Generator keeps identity across auto-rename, defaults grade from the lesson class, ignores stale responses, and can be cancelled; Escape in modals no longer closes side panels underneath; zoom shortcuts ignore Alt, form inputs, and open dialogs; chat cache is bounded and vault-scoped; temp print PDFs are cleaned up; leftover Drop `.tmp` recovery files stay hidden.
- **Views and installer:** Mindmap autosave timers clean up, preview errors are handled, and per-frame `JSON.stringify` is skipped during node drags; Subject DB Manager counts loose PDF chunks and surfaces action errors; Settings AI polling no longer overlaps or re-renders every second and pack cancellation updates state; sidebar mouse drag uses cached rects, rAF throttling, transforms, and value-change guards; cross-day calendar drops refresh once and normalize per-day order without rewriting unchanged files; sidebar rename uses full vault-name validation; lesson preview serializer covers task lists, code blocks, links, scripts, text styles, alignment, and material links; NSIS WiX detection handles full-path `msiexec` uninstall strings, closes active CUDA pack engines, and the macOS print-preview AppleScript waits longer and reports timeout failure.

### Changed
- Universal macOS releases bundle both `macos-arm64-metal` and `macos-x64-cpu` engines; `fetch-engines.mjs` tracks the engine pin with a marker and replaces stale engine directories; release workflows run the full verification/test suite and `cargo clippy --all-targets`; release-body heredocs use randomized delimiters.
- Aligned `@tiptap/extension-text-style` to `^3.35.1`; removed unused `autoprefixer`/`postcss` dev dependencies; stripped UTF-8 BOMs from remaining source files; declared Rust MSRV `1.88`; moved README screenshots to `docs/screenshots/`, removed leftover template SVGs, and shrank `public/icon.png`.
- Combines lesson search/metadata indexing into one bounded-concurrency pass and throttles automatic trash cleanup to once per vault/day.

## [2.14.8] - 2026-12-14

### Changed
- Standardized Windows distribution on a single per-user NSIS `.exe` (`TeacherPro-<version>-windows-x64-setup.exe`) with a `SHA256SUMS.txt` checksum file; the MSI target is no longer built. The installer now uses publisher `Panagiotis Smponias`, shows the license page, installs a Start Menu folder with app and Uninstall shortcuts, closes running `TeacherPro.exe`/`llama-server.exe` processes before upgrading, cleanly handles legacy `<=2.14.7` `pano`-publisher installs, and safely migrates legacy `com.pano.temp-app` settings data.
- Added complete project metadata (`license`, `repository`, `homepage`, author, description) to `src-tauri/Cargo.toml` and `package.json`; standardized copyright notices on `©`; bundled `LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `THIRD_PARTY_LICENSES.md`, the bundled font license, and the llama.cpp MIT license as application installer resources.
- Updated the GitHub release and cross-platform build workflows to build Windows NSIS installers only, publish the canonical renamed Windows asset, and upload `SHA256SUMS.txt`.
- Corrected README feature, platform, unsigned-installer, and release documentation; refreshed `docs/AI_V3_STATUS.md` for the current implementation; removed superseded historical design/audit documents and consolidated their history in `docs/HISTORY.md`.

## [2.14.7] - 2026-12-14

### Fixed
- The optional CUDA acceleration pack is only selected when the detected GPU vendor is NVIDIA. Linux Intel Arc/discrete GPUs are no longer classified as unified-memory iGPUs, and Linux `MemTotal` is rounded to the nearest GiB so nominal 16 GB machines keep 16 GB model tiers.
- Cancelling a model download during the MTP draft-model phase now ends in `state: "cancelled"` instead of a generic `"failed"` error. `ai_delete_model`, `ai_engine_pack_remove`, and `ai_delete_legacy_model` run their engine shutdown/file removal on the blocking pool instead of the Tauri command thread.
- `ai_structured` (Draft Generator) explicitly disables reasoning/thinking for thinking-capable models, matching the other non-streaming generation paths.
- PDF ingestion embeds chunks in batches of 32 so the global embedder lock is released between batches and chat RAG queries can interleave. Nested lock acquisition in `already_ensured` is flattened in both the embedder and reranker.
- Calendar lesson reordering performs the file existence check, read, mutation, and write inside `enqueueDocumentWrite`, preventing stale snapshots from overwriting in-flight autosave edits.
- Stored `tp-recents` are validated as an array of well-formed entries. Renaming a mindmap now remaps and persists its recent entries, and renaming/moving Materials files no longer mutates unrelated mindmap recents.
- Draft Generator re-seeds topic, grade, and knowledge-base scope whenever it reopens and closes with Escape. Subject DB progress listeners clean up safely on fast unmount. Settings download and engine-pack polling timers are cleaned up on modal close, tab change, and unmount, while resuming active jobs on reopen.
- Sidebar and weekly-calendar mouse drags remove ghost elements and document listeners on window blur and component unmount.
- Accessibility and localization polish: shared context-menu clamping in MaterialLink, Escape/ARIA handling and localized overflow text in the custom table dialog, localized citation page labels (`p.` / `S.`), accessible labels for mini-calendar month navigation, and no adjacent duplicate divider in the editor context menu.
- Removed leading UTF-8 BOMs from `lib.rs` and the affected frontend files; `lib.rs` passes paths directly to OS commands without lossy string conversion.

### Changed
- Added regression tests for CUDA vendor gating, Linux Intel/RAM detection, MTP cancellation status, structured thinking controls, recents validation/remapping, and calendar reorder write serialization.

## [2.14.6] - 2026-12-13

### Fixed
- Multi-page PDF exports clip each page to the printable rectangle, restoring the intended 5 mm top/bottom margins without re-embedding the image, and the print iframe's 10-minute cleanup timer is cleared.
- Scanned PDFs with a whitespace-only text layer now reach the OCR fallback; OCR chooses an installed Tesseract language (`deu+eng`, `deu`, or `eng`), handles non-UTF-8 temp paths, and shows the install guide when tools or language data are missing.
- FTS5 keyword search runs the precise `AND` query first and falls back to `OR` only when there are no matches, restoring keyword retrieval for conversational questions without adding OR noise to exact queries.
- Reranker cancellation is no longer stored as an error; a job generation token prevents an exiting download thread from overwriting a newer download or a removal, and `ai_reranker_remove` runs on the blocking pool instead of the UI thread.
- Arbitrary plain-text drags are no longer treated as Material paths on mindmaps; internal drags keep working via the custom MIME payload and the WKWebView `draggedMaterial` fallback.
- Date-only ISO values are treated as local calendar dates in the editor, weekly planner, and vault preview, and invalid date input still preserves the previous autosaved value.
- Reserved Windows device names with extensions (`CON.1`, `NUL.tar.gz`, `COM1.txt`) are escaped in generated lesson filenames.
- Unterminated `<think>` blocks are stripped from one-shot AI output, and code fences with non-letter info strings are unwrapped.
- Chunk overlap starts on a word boundary and is clamped so it cannot skip characters that were not emitted into a chunk.

### Changed
- Dense retrieval borrows vector blobs directly from SQLite instead of allocating a `Vec<u8>` per chunk, and PDF blob creation no longer boxes every byte into a JavaScript number array.
- Added regression coverage for PDF page/clip/image reuse, FTS `AND`/`OR` fallback, OCR text/language detection, date parsing, drag/drop payload gating, chunk boundaries, and reserved filenames.

## [2.14.5] - 2026-12-12

### Added
- Optional **Enhanced RAG Reranker** (`aiRagRerankEnabled`, off by default) in **Settings → AI Features → AI Runtime**, powered by **BAAI/bge-reranker-v2-m3** (`onnx-community/bge-reranker-v2-m3-ONNX`, int8 ONNX, Apache 2.0) running strictly on CPU RAM via `fastembed::TextRerank` without altering `<vault>/SubjectDBs/index.db`.
- Expanded hybrid candidate fetch (`candidate_pool_size` `(top_k * 4).clamp(24, 64)`) and cross-encoder re-scoring with offline RRF fallback in `subject_db_query`, wired into both Lesson AI Chat and the AI Lesson Generator.
- Resumable, SHA-256-verified weight download, progress bar, cancel, and uninstall commands (`ai_reranker_status`, `ai_reranker_download_start`, `ai_reranker_download_cancel`, `ai_reranker_remove`) in `src-tauri/src/ai/reranker.rs`.

## [2.14.4] - 2026-12-12

### Changed
- Decomposed `src/store/helpers.ts` into domain modules (`vaultFsHelpers.ts`, `lessonHelpers.ts`, `searchIndexHelpers.ts`, `settingsHelpers.ts`) while keeping `src/store/helpers.ts` as a re-export barrel; extracted pure drop/table logic into `src/components/editor/methodDropHelpers.ts` and pure prompt/token/RAG helpers into `src/components/editor/aiChatHelpers.ts`.
- Cleared all 62 ESLint warnings across `src/` (typed `LessonData.content` / `MindmapData` / editor refs cleanly, split React component exports from `.ts` helpers for React Refresh, resolved `exhaustive-deps` and `no-empty`) and enabled `--max-warnings=0` in `package.json` and `.github/workflows/ci.yml`.
- Added unit tests for `SlashMethodMenu` (`role="listbox"`/`"option"`, scrollIntoView, viewport clamping), `PreviewDialog`/`FilePreviewBody`, Zustand slices (`uiSlice`, `aiSlice`, `calendarSlice`), and `finalize_part_file` overwrite behavior in `http_download.rs`.
- Replaced downscaled PNG README screenshots with lossless native-resolution `.webp` assets (`public/screenshot1.webp`–`screenshot8.webp`), adding coverage for the Method bank, AI Chat panel, and AI Lesson Draft generator.

### Fixed
- Guarded `finalize_part_file` in `src-tauri/src/ai/http_download.rs` against Windows `std::fs::rename` failures when the destination file already exists by removing the prior destination file on `#[cfg(windows)]`.
- Added `role="listbox"`, `role="option"`, and `aria-selected` accessibility attributes to `SlashMethodMenu.tsx` and clamped popover coordinates inside viewport edges via `clampSlashMenuPosition`.

## [2.14.3] - 2026-12-11

### Changed
- Decomposed `src/store.ts` into domain slices (`src/store/uiSlice.ts`, `aiSlice.ts`, `vaultSlice.ts`, `editorSlice.ts`, `calendarSlice.ts`, `types.ts`, `helpers.ts`), extracted subcomponents and hooks from `Editor.tsx` into `src/components/editor/`, from `SidebarMinimal.tsx` into `src/components/sidebar/`, and pure helpers from `MindmapView.tsx` into `src/components/mindmap/mindmapUtils.tsx`.
- Consolidated all preview modals (`MaterialPreviewModal`, `LessonPdfPreviewModal`, `VaultItemPreviewModal`, `MindmapView` previews, `MaterialLink`) onto a shared `PreviewDialog` / `FilePreviewBody` shell on `src/components/ui/Dialog.tsx`, synced `.bmp`/`.ico`/`.avif` image preview extensions in `MaterialLink`, and migrated remaining legacy CSS tokens in `.tsx` components to `--tp-bg-*`, `--tp-b-*`, and `--tp-t-*`.
- Extracted shared `.part` download, HTTP `416` resume, and SHA-256 verification helpers into `src-tauri/src/ai/http_download.rs` used by both `downloader.rs` and `embeddings.rs`.
- Updated 18 `@tiptap/*` dependencies from `3.32.0` to `3.35.1` (#14).

### Fixed
- Auto-scroll the highlighted option into view (`scrollIntoView({ block: "nearest" })`) when navigating the lesson table `/` method/time slash menu (`SlashMethodMenu`) with `ArrowDown` or `ArrowUp`.
- Guarded `moveVaultPath` against missing source entries and remapped `recents` with `extractBaseName(newPath)` when a destination name collision triggers a unique suffix.

## [2.14.2] - 2026-12-10

### Changed
- Method Bank now generates both locale files from one source (`scripts/method-bank-source.json`, `npm run build:method-bank`), grew to 101 entries (23 phases, 13 social forms, 65 methods) with German core methods and English language-teaching routines, fixed the duplicate `method-tableau` ID, and dropped the unused `tags` field from the schema and UI.

### Fixed
- Corrected method-bank content and translations: removed the misplaced "Advance Organizer" from the Hook, fixed the Turn-and-Talk summary, reworded Snowball, Socratic Seminar, Case Study, and Whip Around, aligned the Traffic Light descriptions across languages, fixed the 5E German quotation marks, localized durations, and removed duplicate IDs.

## [2.14.1] - 2026-12-10

### Changed
- Reused shared `LazyLock` HTTP clients (`reqwest::Client` / `ureq::Agent`) across `src-tauri/src/ai/` instead of allocating a new client per request.
- Promoted `react-hooks/rules-of-hooks` and `no-debugger` to `"error"` in `eslint.config.js`, removed unused `asset:` / `http://asset.localhost` CSP origins from `tauri.conf.json`, replaced `as any` escapes in `SidebarMinimal.tsx`, `store.ts`, `Editor.tsx`, and `pdfExport.ts`, and updated `Cargo.toml` package author metadata.

### Fixed
- Standardized z-index layering tokens (`--tp-z-drawer` below `--tp-z-modal` and `--tp-z-dialog`) so Settings and Preview modals render above slide-in panels (`NotesPanel`, `MethodBankPanel`, `AiChatPanel`).
- Aligned `TopBar` Weekly View active/breadcrumb state with `MainContent` when no document is open, synced `lessonFitZoom` with `StatusBar` zoom `+`/`-`, and added `Escape` closing for the zoom popover and `NotesPanel`.
- Switched backdrop close handlers in `SettingsModal`, `MindmapView`, and `MaterialLink` to `onMouseDown`, added stack-aware `Escape` and `aria-describedby` to `ui/Dialog`, replaced `pointer-events-none` with `disabled`, added missing `type="button"` / `aria-label` attributes, and added `"Reload app"` recovery to panel `ErrorBoundary` fallbacks.
- Allowed right-click copy on selected static text in `App.tsx`, fixed `ChatContextBar` background class and localized tooltips, cached `AiMarkdown`'s HTML-entity decoder and added fenced code blocks, added `.avif` support and loading state to `MaterialPreviewModal`, and logged corrupt trash manifest fallbacks in `trash.ts`.
- Fixed ISO 639-3 fallback language (`"deu"`) and lookahead splitting in `subject_db/chunk.rs`, and hardened `subject_db/scan.rs` to skip individual bad file entries rather than aborting the scan.

## [2.14.0] - 2026-12-06

### Changed
- Bundled llama.cpp engine and the optional Windows CUDA pack move from `b11960` (v0.8.0) to `b12977` (v1.1.1): Qwen3.5/3.6/4 MTP fixes, Gemma 4 MTP shared-KV placement, Vulkan Flash Attention tuning, Metal bf16 K/V, and ggml 1.2.0. The CUDA pack is invalidated on upgrade and reinstalls once.
- Updated Tauri to 2.13.0 and the Tauri plugins to their current 2.x releases; updated Zustand, Tailwind, Vite 7.3.8, TypeScript 5.9.3, ESLint and Vitest within their existing majors.
- Components subscribe to the store through narrow selectors instead of the whole store, so an update in one feature no longer re-renders every mounted view (including each material-link node in the editor).

### Fixed
- Restarting the engine on the same model can no longer be corrupted by a stale readiness thread: every spawn/shutdown bumps a generation counter and old pollers/warmup threads bail out instead of flipping `ready` early or killing the new process.
- Engine start/stop/select and PDF printing no longer run blocking subprocess and lock work on the main thread; they run on the blocking pool so the UI cannot freeze.
- Lazy AI starts skip the dummy warmup prompt, so it no longer competes with the waiting user request for the single engine slot.
- Release builds detach the engine's `stdout`/`stderr` so a filled pipe buffer cannot stall generation; debug builds still show engine logs.
- Subject-database search reads only vectors during the scan (no per-row allocation), keeps a bounded top-k heap instead of sorting every chunk, fetches text only for the winners, and runs on the blocking pool. Inserts use cached statements and the FTS limit is bound as a parameter.
- Pinned `dompurify` to 3.5.1 (via `overrides`) to clear the SAFE_FOR_TEMPLATES advisory inherited from `jspdf` (GHSA-qm7q-q8h9-jg8q, GHSA-hrxw-jjj6-2g2j).
- `.svg` materials can no longer be handed to the OS default handler (where embedded scripts run); they still preview safely in-app.

## [2.13.5] - 2026-11-26

### Changed
- Replaced the lesson header's native subject `<select>` with a cross-platform TeacherPro dropdown popover showing each subject's configured color circle both in the list and inline beside the selected subject name.
- Styled the lesson header's planned-date calendar button and popover to match the sidebar mini-calendar, adding button hover feedback, day hover states, a today indicator, and an accent selection highlight.

### Fixed
- Auto-renaming a lesson on save no longer flushes against the old deleted path or triggers a false save error state.
- Cancelling AI chat now aborts preflight steps cleanly, avoids blank/duplicate error bubbles, and prevents pre-token errors from stranding an empty assistant bubble.
- Startup now applies saved UI settings even if the previously saved vault path is unavailable, and vault-open failures surface an alert to the user.
- Manual lesson and mindmap renames preserve subfolder paths and case-insensitive `.json` extensions; invalid file/folder names (path separators, traversal segments, forbidden characters, trailing dots, Windows reserved names) are rejected across lessons, mindmaps, materials, folders, and Subject DB folders.
- Sidebar active-file highlighting now matches exact root-relative paths so files with matching names in different folders are not both highlighted.
- Serialized local AI engine start/retry/shutdown state transitions cleanly and removed recursive retry re-entry.
- Model/engine-pack downloads now retry transient HTTP/transport/read errors with resume, validate completed `.part` files on HTTP `416`, and cancel active pack downloads / stop the engine before removing the CUDA pack.
- Filesystem scope containment now inspects symlink metadata and rejects dangling symlinks/Windows junctions instead of falling back to string matching; `subject_db_list` reuses a single read-only SQLite connection per scan.
- Removed doubled `:focus-visible` outlines on custom-styled text inputs/textareas/selects, prevented dark-scheme WebView2 autofill styling on lesson header/topic inputs, fixed native `<select>` dark-on-black contrast, and scoped light-paper calendar button rules to the trigger button only.

## [2.13.4] - 2026-11-25

### Fixed
- The Windows release build now extracts the bundled llama-server engine with
  the bsdtar shipped with Windows instead of PowerShell's `Expand-Archive`.
  This fixes the missing `llama-server.exe` that stopped the v2.13.3 Windows
  installer build.

## [2.13.3] - 2026-11-25

### Changed
- The right-rail color tools are now independent toggles: left-click A/U/H
  applies or removes that color, while right-click still opens the palette.
- Underline color no longer enables underline as a side effect. Picking an
  underline color only stores the color; underline itself stays a separate
  formatting toggle. An underline without a chosen color uses the text color.
- The A/U/H chips keep the last chosen color as their fill even when the color
  is not applied. An accent ring marks the active state, and each tool activates
  independently, including while its palette is open.
- The color palette is more compact (128px wide, 18px swatches, 12px Reset
  row), sits clear of the rail chips, and no longer covers the A/U/H buttons.
- Font-size/font-family rail buttons and dropdown rows now match the rest of
  the rail; rail group labels use a lighter weight.

### Fixed
- Right-clicking a toolbar button no longer selects its label and paints the
  native blue text-selection highlight.
- The mindmap node color palette now marks the active node color.

### Notes
- The palette's Reset row is an action again; it no longer shows an active
  state or checkmark. The checkmark only appears on the applied color swatch.

## [2.13.2] - 2026-11-18

### Changed
- The weekly planner now shows a Monday–Friday school week instead of all seven
  days. Every remaining column is about 40% wider, so lesson cards no longer
  get squished on smaller displays. The minimum grid width drops from 812px to
  596px, which delays horizontal scrolling considerably.
- The week label ends on Friday (e.g. "W47 · Nov 16 – Nov 20, 2026").
- "New lesson" now anchors to Friday when clicked on a Saturday or Sunday, so a
  newly created lesson always lands in a visible column.

### Notes
- Lessons already planned for a weekend still exist in the vault and in the
  Explorer, but the weekly grid no longer renders Saturday and Sunday columns.

## [2.13.1] - 2026-11-16

### Fixed
- The German UI no longer shows a half-open quote in the method bank search
  hint, and the empty week state now reads "Für diese Woche sind keine Stunden
  geplant".
- German copy tightened across the sidebar, weekly planner, editor, settings and
  knowledge-base manager ("Neue Stunde hier", "In den Papierkorb", "Es ist ein
  Fehler aufgetreten", "z. B." spacing, German quotation marks, and others).
- Week labels, confirmation dialogs and generated lesson titles use German date
  order ("16. Nov. – 22. Nov. 2026") instead of English ("Nov. 16 – Nov. 22,
  2026"). The planned-date picker writes `DD.MM.YYYY` in German to match the
  field's placeholder.
- The English AI draft hint no longer points at the German tab name
  "Datenbanken".
- AI model downloads for Qwen3.8 27B verify again: the pinned MTP draft-head
  hash was two characters short (so it could never match), and the main GGUF
  hash and size were stale after the upstream file was re-uploaded.
- A malformed pinned SHA-256 now fails with a clear "pinned SHA-256 is
  malformed" message instead of a misleading checksum mismatch.

## [2.13.0] - 2026-11-16

### Added
- Lesson topics now name the lesson throughout the app: the top bar, sidebar,
  recent list and search results show the topic, with the filename as fallback.
- Placeholder lesson files (`Stunde`, `Lesson-2`, legacy untitled drafts) adopt
  their first real topic as the filename. The rename happens once; later topic
  edits leave the file name alone, and manual rename stays available.
- AI lesson drafts now also set the lesson topic. The model's draft title is
  applied when the lesson is still untitled, or the topic typed in the draft
  dialog if you changed it. A topic the lesson already had is never overwritten.
- Duplicated lessons receive a `(Copy)` topic suffix so the weekly planner can
  tell the copies apart. PDF exports now use the lesson topic in the filename.
- Weekly planner cards show class, period and room as compact tags with
  matching icons in a wrapping row under the subject, so longer values stay
  readable.

### Fixed
- Weekly calendar lesson cards now use the lesson topic as the card title
  (falling back to the filename-derived title), so a named lesson no longer
  shows "Stunde 2". Long topics are clamped to two lines with the full text
  available on hover and to screen readers.
- The calendar class tag tooltip now shows the class itself instead of the
  field label.
- Class, period, room and topic values are trimmed and whitespace-normalized
  when read and saved, so the incremental index and a full vault refresh agree.
- The legacy default lesson heading is also removed when an older lesson has
  empty paragraphs before it.
- The lesson topic, class, period and room inputs now cap input length
  (120/40 characters), and printed topics wrap instead of overflowing the page.
- Recent entries follow lesson renames, placeholder auto-renames and lesson
  folder renames instead of pointing at the old path.
- Weekly planner drag-and-drop no longer measures the whole board on every
  mouse move. Drop targets are measured once per drag and the indicator updates
  at most once per animation frame, removing the stutter when moving lessons.

## [2.12.1] - 2026-11-16

### Fixed
- The class chip on weekly calendar lesson cards now uses the app's 11px
  minimum font size, so the typography gate passes again. No visual change
  beyond the chip being one pixel larger.

## [2.12.0] - 2026-11-16

### Added
- Lesson metadata now includes class, period, room and topic. They are
  persisted in the lesson file, included in search, shown in the vault
  preview, passed to the AI lesson context, and rendered in PDF preview,
  print and export.
- The lesson topic is edited as a plain `Thema:` / `Topic:` line where the
  static "New Lesson Plan" / "Neue Stunde" heading used to be. Existing
  default headings are dropped on open; an empty topic is omitted from print
  and PDF.
- Weekly calendar lesson cards show a compact class chip next to the subject
  when a class is set; lessons without a class keep the previous look.

### Changed
- Lesson header metadata row now shows class, period, room, planned date and
  subject. The teacher and created fields were removed from the header,
  Settings, vault preview and PDF export.

### Compatibility
- Older lesson files still open unchanged. The `teacher` field is accepted on
  read but no longer shown or edited.

## [2.11.2] - 2026-11-08

### Fixed
- Completed saves no longer replace newer notes or lesson metadata. Renaming a
  lesson no longer reloads an older text snapshot over in-progress edits.
- Vault and weekly-view switches wait for pending saves; failed saves require
  an explicit discard decision. Vault switches clear stale document/database state.
- Duplicated lessons receive separate document identities, undo history and
  chat sessions, and include the latest saved edits.
- Failed atomic file replacement preserves the original document and a complete
  temporary recovery copy instead of falling back to a truncating direct write.
- Subject database operations validate nested paths, junctions/symlinks, PDF
  import sources and SQLite sidecars. Filesystem-root aliases are rejected.
- Knowledge-base rescans detect changed PDFs, remove externally deleted files
  from the index and skip unchanged files at every folder level. Subject-level
  PDFs remain in their original location and report their correct indexed state.
- AI Stop can interrupt stalled response headers/body reads. Cancelled and
  failed requests release their listeners and cancellation state.
- The window-close watchdog no longer overrides a pending save/discard dialog.
- Uppercase `.JSON` lessons and mindmaps now open correctly.
- macOS printing matches the exact current spool document, not an earlier print.
- macOS Clippy checks no longer include an unused Windows/Linux-only AMD GPU helper.

### Tests
- Added 39 regression tests: 29 frontend and 51 Rust tests pass on Windows.
- Added a macOS preflight workflow for native Rust tests, Clippy, AppleScript
  compilation and exact-document targeting checks.
- No visual redesign or new user-facing features.

### Notes
- Existing lesson files remain supported; stable IDs are retained on save.
- The next knowledge-base scan computes missing fingerprints and may re-index
  existing PDFs. Original PDF files are not rewritten.

## [2.11.1] - 2026-11-08

### Changed
- The weekly planner now uses more of the available window width: its maximum
  content width is 1800px instead of 1600px. Large displays no longer show wide
  empty gutters on either side of the week.

## [2.11.0] - 2026-11-08

### Changed
- Unified the app on one control scale: 24px small icon actions, 28px standard
  chrome buttons, 32-34px inputs and font selectors, and 44-48px navigation and
  modal headers. Applied across the top bar, editor rail, sidebar, calendar,
  settings, dialogs and chat panel.
- Reworked the editor right rail with named Text / Color / Blocks / Insert /
  History groups, centered 40x32px font selectors, a Reset action inside each
  color palette, and cleaner alignment and subscript groups.
- Restored the lesson meta strip to the transparent document-header treatment;
  inputs no longer get opaque grey backgrounds.
- Moved mindmap Save, Preview, Print and Export into the shared top bar. Added a
  "Rendering PDF..." busy state and matched icon-only action sizing to labeled
  actions.
- Rebalanced the weekly planner: 1600px maximum width, denser day headers and
  lesson cards, hover/focus card actions, quieter day footers, a subtle accent
  dot for today, and horizontal scrolling at narrow window widths instead of
  clipping.
- Unified sidebar tree rows across explorer, search, recents, materials and
  trash; search snippets now render on their own line.
- Replaced the hand-rolled rename and new-folder dialogs with a shared dialog
  primitive with focus trap, Escape/backdrop close and focus restoration.
- Simplified Settings: one Done button plus an autosave hint instead of two exit
  controls; inputs and number steppers now match the control scale.
- Added a launch skeleton, dynamic window title with dirty marker, folder-based
  vault label in the status bar, and a real save spinner.
- Removed the duplicate "Editing" status-bar label and the unused `App.css`.

### Fixed
- The save-failure close prompt now uses the native dialog plugin instead of
  `window.confirm`, which always returns `false` in the Tauri webview.
- The welcome screen no longer flashes before the vault finishes loading.
- The weekly planner no longer clips at the 960px minimum window width.
- Inputs, selects and textareas now show a visible keyboard focus ring.
- Context menus support keyboard roles and arrow-key, Home/End and Enter
  navigation.
- Icon-only controls now have accessible labels.

## [2.10.1] - 2026-11-03

### Changed
- README update: corrected the English AI settings label, refreshed the model
  catalog description, and removed internal planning-document links. No
  application code changed.

## [2.10.0] - 2026-11-03

### Added
- **Hardware-aware AI** - GPU probing now covers NVIDIA, AMD, Intel and Apple
  on Windows, Linux and macOS, including dedicated vs. unified/shared memory.
  Auto model selection and recommendations use the detected hardware.
- **Context-window control** - Auto or manual 4K-128K context, limited to the
  selected chat model's maximum. Applies to chat, rewrite/translate, drafts and
  token counting.
- **Local benchmark** - on-demand TTFT, decode tokens/sec, backend, context and
  MTP status in Settings. It runs only when clicked.
- **MTP speculative decoding** - Gemma 4 E2B/E4B/12B/26B-A4B/31B on CUDA/Metal
  and Qwen3.8-27B on CUDA. Existing models can download only the missing MTP
  head with **Get MTP head**.
- **Model catalog updates** - Gemma 4 entries moved to official QAT `q4_0`
  GGUFs; Ministral 3 8B and 14B added; Qwen3.8-27B MTP head added.
- **Translation quality badges** - Best translation, Good translation, Basic
  translation and English-first, with complete German translations.
- **CUDA pack version marker** - old engine binaries are rejected instead of
  being silently reused after an update.

### Changed
- Bundled llama.cpp engine and Windows CUDA pack updated from `b11669` to
  **`b11960`** (v0.8.0).
- Auto start now includes XL/workstation models as a fallback, so a machine
  with only a large model installed no longer fails.
- The selected chat model is persisted backend-side on startup without
  starting the engine.
- Warmup runs in the background after readiness, so it no longer inflates the
  displayed engine startup time.
- Model downloads can represent an MTP-head-only download.
- The old info hover tooltips were replaced by a single visible detail line.

### Fixed
- Cold starts no longer load the Auto model and then switch to the requested
  model, causing two model loads.
- A context-window change now reloads the engine only when the window actually
  changes.
- Token counting and draft generation now use the selected model instead of
  falling back to Auto.
- Auto no longer fails when the only downloaded model is an XL/workstation
  model.
- Old pre-QAT Gemma files are detected as legacy and can be removed from the
  model row.
- Existing Qwen3.8-27B installs can download the missing MTP head without
  re-downloading the main GGUF.
- CUDA pack detection now checks the engine version instead of treating any
  existing `llama-server.exe` as current.

### Notes
- No vault migration is required.
- CUDA pack users must reinstall the pack once to get `b11960`; until then the
  app uses the bundled Vulkan engine.
- Gemma 4 QAT files use new filenames and must be downloaded once. Old files
  are flagged as legacy.
- Qwen3.8-27B MTP is CUDA-only. Linux still uses Vulkan and has no CUDA/ROCm
  pack in this release. macOS uses Metal; MLX-only models are not supported.

## [2.9.5] - 2026-10-26

### Fixed
- **Stale lesson text after switching views** - the unmount/switch flush now
  writes the saved snapshot back to the active document. Returning to a lesson
  no longer shows older text that can overwrite the freshly saved content.
- **Trash retention setting ignored at startup** - `trashAutoClearDays` is now
  loaded with the other UI settings. Choosing "Never" no longer falls back to
  the 30-day default and permanently deletes old trash entries on launch.
- **AI rewrite/translate after a model switch** - the AI client re-reads the
  engine port and per-spawn API key after switching models instead of reusing
  the dead connection.
- **Windows Subject DB path escape** - names containing `:` are rejected on
  Windows, so drive-relative components like `C:` or `C:foo` can no longer make
  `PathBuf::join` escape the vault.
- **Sidebar collapse/reopen** - the sidebar now uses the persisted store state,
  so the TopBar expand button works and the state survives restarts. Opening
  Notes, AI Chat or the Method Bank no longer force-opens the explorer.
- **Folder insertion removed** - material folders are navigation only.
  Dragging, double-clicking, or choosing a folder no longer inserts it into a
  lesson or mindmap; only files can be added.
- **Clear notes button** - uses the native dialog plugin instead of
  `window.confirm`, which is blocked in the Tauri webview.
- **Clear formatting scope** - the eraser now only clears the current selection
  instead of selecting the whole document first.
- **AI chat double-send** - Enter is ignored while a response is streaming, and
  a synchronous guard prevents a second request from replacing the active
  stream.
- **Chat context bar reset** - clearing the chat or switching lessons clears the
  stale token budget display.
- **Subject DB add controls** - adding a grade/topic from a collapsed row now
  expands the parent and shows the inline input.
- **Indigo/Violet accent presets** - both now map to real colors instead of
  falling back to blue.
- **Mindmap preview colors** - preview reads the saved node `style`, with a
  legacy `data.style` fallback.
- **Calendar order after editing** - opening a lesson preserves
  `metadata.calendarOrder`, so the first save no longer erases manual ordering.
- **Reschedule races** - rescheduling reads and writes inside the document write
  queue and only updates the active editor when that lesson is still open.
- **Recursive material import** - importing the vault, Materials, or an ancestor
  folder into itself is blocked instead of copying until the path limit.
- **Uppercase `.PDF` imports** - scanning and listing now treat the extension
  case-insensitively.
- **Grade-level PDF deletion** - deleting a loose PDF now removes only its
  synthetic topic index rows, not same-named PDFs in real topic folders.
- **macOS print targeting** - printing finds the spooled TeacherPro PDF by name
  instead of printing whichever Preview document is frontmost.
- **CUDA pack removal on Windows** - the engine is stopped before deleting the
  pack, avoiding locked file failures.
- **Window startup permissions** - `window.show()` and `setFocus()` now have
  the required Tauri permissions.

### Changed
- Method Bank QA preflight now expects the enabled drag/drop path.
- Sidebar panel state is persisted through the existing UI settings instead of
  local component state.

### Security
- Hardened Subject DB folder validation on Windows against drive-relative path
  components.

### Tests
- Added a Windows-only Rust test for drive-relative Subject DB names.

## [2.9.4] - 2026-10-26

### Added
- **Manual calendar ordering** - drag lesson cards up or down within a day, or
  into another day, with a thin insertion line. The order is stored in lesson
  metadata and survives restarts.
- **Sidebar reordering** - drag lessons and mindmaps up or down within folders
  or at the root. The order is saved in `.teacherpro/sidebar-order.json`;
  folder drops still use the folder target highlight.
- **Recoverable Trash** - a `.teacherpro/trash.json` manifest records the
  original folder; restore returns items to that folder, and trash items can be
  previewed and searched.
- **Unified vault search** - recursive lesson/mindmap names, folders and
  content, live materials, and trash entries with paths and snippets.
- **Mindmap connection handles** - top, right, bottom and left handles while
  preserving existing top/bottom edges.
- **Material fallback opening** - unsupported previews can be opened in the
  default app, including materials opened from Trash.
- **Calendar rename button** - lessons can be renamed inline from the weekly
  calendar without opening the editor.

### Changed
- New lessons use clean default names (`Lesson.json`/`Stunde.json`) and new
  mindmaps use `Mindmap.json`; moving a lesson between days no longer renames
  it. Only legacy `Untitled-Lesson` drafts are still auto-renamed.
- Calendar rows are sorted by saved order, then by filename for unlisted
  lessons. Sidebar folders stay first; files use saved order with an
  alphabetical fallback.
- The sidebar new-item controls use the shorter Lesson/Mindmap/Folder labels
  and a horizontal layout.
- Drag feedback is limited to the thin insertion line and the folder drop
  highlight; card and file hover highlights are suppressed while dragging.

### Fixed
- Dragging a lesson to another day no longer resets its title or creates a
  random date-stamped filename.
- The material count and search-result subtitle no longer render replacement
  glyphs.
- Calendar insertion markers are thin accent lines without a glow or start
  dot.
- Trash restoration now respects the original folder instead of placing every
  item at the section root.

### Tests
- Added Vitest coverage for trash manifest parsing, display-name cleanup,
  original-folder restoration and retention checks.

## [2.9.3] - 2026-10-26

### Fixed
- **Single sidebar selection** - folder and file/mindmap highlights are now
  mutually exclusive. Empty-space clicks clear both; the open document stays
  open.
- **Nested file highlighting on Windows** - active files are matched by root
  and normalized path, instead of relying on native separators.
- **Subfolder creation** - opening "New Subfolder" now clears the file
  highlight before the folder becomes the target.
- **Release draft tagging** - version-tag drafts now explicitly use the pushed
  tag instead of being left untagged.

### Changed
- Minor dependency updates: React/React DOM 19.3.1, React types 19.3,
  Tailwind 4.3.3, `@xyflow/react` 12.12.0, date-fns 4.4.0, Zustand 5.0.16,
  Tauri CLI 2.12.4, autoprefixer 10.6.1, PostCSS 8.5.31.
- Added a warnings-only ESLint baseline with TypeScript, React hooks and React
  refresh rules, and a CI lint step. Current baseline: 80 warnings, 0 errors.
- Updated GitHub Actions majors and added Dependabot for GitHub Actions, npm
  minor/patch and Cargo minor/patch updates.

## [2.9.2] - 2026-10-26

### Fixed
- **Renamed lessons disappear from the week** - the calendar now reads
  `metadata.plannedFor` instead of relying on the filename date. Renamed and
  duplicated lessons stay on their planned day.
- **Duplicates from Calendar** - duplicating no longer pulls you into the
  editor, so the copy is visible immediately. Duplicates in subfolders open
  with the correct relative path.
- **Save races** - lesson/mindmap writes, flushes, renames and deletes use a
  serialized write queue. A save that finishes late can no longer overwrite a
  newer one, and edits typed during a save stay dirty.
- **Cross-lesson undo** - each lesson gets a fresh editor history, so Ctrl+Z
  cannot restore another lesson's text into the current file.
- **Close/save failures** - the status bar shows Saving/Unsaved/Save failed;
  closing with a failed save asks before discarding. The force-close grace
  period is 30 s and cancellable.
- **Rename window closing** - Delete, Backspace, Ctrl+A and selection drags no
  longer close the rename dialog. Folder renames preflight every root and name
  the conflicting root.
- **Active-document path bugs** - folder rename/move/delete and Calendar
  deletion no longer leave a stale active file or resurrect a deleted lesson.
- **Settings startup race** - startup no longer overwrites the vault settings
  backup with defaults.
- **Trash retention** - auto-clear uses the trash-entry timestamp instead of
  the original file mtime. Existing items older than the retention period may
  be removed on the next refresh.
- **Materials** - copy-file permission restores import/duplicate; image/HTML
  previews use blob URLs; double-click inserts outside tables and into
  mindmaps; drag-and-drop handlers are enabled with a WebView2 fallback;
  material chips and mindmap nodes are compact.
- **Security** - fixed a `..` path-containment bypass, added an open-file
  allowlist, hardened ZIP extraction, added SQLite `busy_timeout`, rejected
  SubjectDB roots outside the vault, added single-instance protection, and
  escaped retrieved PDF text.
- **AI streaming** - truncated streams become errors; usage fields deserialize
  correctly and are requested from llama-server.
- **PDF/OCR limits** - 250 MB PDF cap and 300-page OCR cap.
- **Accessibility/i18n** - dialog roles, inert closed panels, aria-live,
  labels, contrast fixes, `html lang`, notes-clear confirmation, and Settings
  Close/Done semantics.

### Changed
- Undo history is per lesson; content is saved, but switching away and back
  starts a fresh undo stack.
- Executable/script/HTML materials cannot be opened from material links; use
  Reveal in folder instead.
- One app instance per vault; a second launch focuses the existing window.

### Added
- Vitest tests for the write queue, close flush and trash retention.
- Rust tests for path-component and executable-material rejection.
- `verify:capabilities` and CI steps for frontend tests, Rust tests and the
  capability check.

## [2.9.1] - 2026-10-19

### Fixed
- **Models can be removed from disk** — Settings → AI Features now has a
  delete action for downloaded models. It confirms first, unloads the engine if
  that model is running, clears the active selection, and removes the GGUF,
  partial download and optional MTP draft files.
- **"Use" routes both AI tasks** — activating a model now sets both the chat
  model and the rewrite/translate model instead of leaving the latter on
  "Automatic".
- **Knowledge-base scope no longer leaks between lessons** — opening a new or
  different lesson clears the previous DB selection; save-driven renames of the
  same lesson keep it. The draft generator resets too.
- **Citation chips are visible** — they used an undefined `--tp-text-secondary`
  variable and rendered dark-on-dark until selected. The variable is fixed, and
  source chips now only list excerpts actually sent to the model.
- **OCR page order** — scanned PDF pages are sorted numerically, so page 10 no
  longer comes before page 2 and later citations point at the correct page.
- **Top-bar label toggle** — "Aktionsbutton-Beschriftungen anzeigen" now
  actually hides/shows the editor action labels.
- **Target-model context budget** — chat now resolves the real context window
  of the model that will serve the request, reserves output tokens and trims
  history to fit. The previous hardcoded 32k cap and fake context-growth logic
  are gone.

### Improved
- **Unified teacher-assistant prompt** — lesson questions, general questions
  and source-grounded research are handled by one prompt; replies follow the
  user's language instead of forcing German.
- **Retrieval contract** — the model receives a language-neutral
  `<knowledge_base>` block with explicit `found`, `no_matches` or
  `search_failed` state and a consistent `[file, p.N]` citation format.
- **Context bar** — now includes the question segment and uses the real total
  context for segment widths.

## [2.9.0] - 2026-10-18

### Fixed
- **UI no longer freezes during AI** — AI chat, rewrites, drafts and token
  counting ran as synchronous commands on the main thread and blocked the
  whole window for their duration (up to the 120 s engine-start wait or the
  600 s generation timeout). All four commands now run on the blocking pool.
- **Closing the window can no longer lose edits** — the last autosave window
  (up to 1.8 s of typing) was discarded on close. The window now stays open
  while pending saves flush, then closes; a safety timer force-closes a hung
  webview after 6 s.
- **A crashed panel no longer white-screens the app** — React error bounds
  now wrap the sidebar, the content area and the app root; a crashed panel
  shows a "Try again / Reload" card instead of a blank window.
- **Cancelling AI while the engine was still starting** left the chat waiting
  forever; the cancel is now honoured and the chat resolves immediately.

### Added
- **Mindmap autosave** — mindmaps save automatically 1.8 s after the last
  change, mirroring the lesson editor. The save button still works; the
  flush also runs when switching views, switching mindmaps and on app close.
- **Mindmap undo/redo** — Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) for add, delete,
  connect, colour and rename operations (50 steps). Text inputs keep their
  native undo.
- **Rolling document backups** — before every in-place lesson or mindmap
  write, the previous version is copied to
  `<vault>/.teacherpro/document-backups/` (`<name>.bak-1`, `.bak-2`).
  Accidental select-all + delete + autosave is now recoverable.

### Improved
- **Hardened sandbox** — the webview can no longer grant itself filesystem
  access outside the vault (or temp). Native file dialogs still work
  everywhere because picked paths are recorded automatically by the dialog
  plugin; all knowledge-base commands now additionally verify the vault root
  against the registered vault on the Rust side.
- **Panic-proof AI subsystem** — a panic while an AI lock was held no longer
  permanently bricks engine/downloads/embeddings for the session; locks
  recover instead of cascading.
- **Recent list** — the "Verlauf löschen" text button is now the same trash
  icon used in the trash header.

### Internal
- Version drift fix: release automation now syncs versions from the tag, and
  this release is the first tagged with repo and release in agreement.

## [2.7.1] - 2026-10-17

### Fixed
- **Weekly planner dialogs** — "delete all for this day" showed a raw key
  (`calendar.confirm.moveAllForDate`); key names from code and dictionaries
  now match. Single-lesson delete no longer prompts; only bulk deletes ask.
- **Localized dialog buttons** — native confirmations show Ja/Nein in German
  and Yes/No in English (weekly planner, trash, subject DB).
- **Missing translation** — `mindmap.emptyFile` added in both languages.

### Improved
- **Readability pass** — 11px minimum UI text size enforced app-wide,
  secondary text 12px → 12.5px, brighter muted colors (WCAG AA ~5.2:1),
  larger/brighter status bar.
- **Inter UI font** — app chrome uses bundled Inter; paper and mindmaps keep
  their previous system font stack for unchanged exports.
- **CI guards** — typography minimum and i18n key parity checks added.

### Internal
- Planning docs moved to `docs/`, release notes to `release-notes/`, stale
  duplicate assets removed from the repo root.

## [2.7.0] - 2026-10-17

### Fixed
- **Underline colour rendering** — underline colour was stored but never
  painted (underlines always used the text colour). Now renders correctly in
  the editor, preview and printed output, independent of the text colour.
- **Text-style attributes overwriting each other** — changing text colour,
  underline colour, font size or font family wiped the other attributes on
  the shared text-style mark; all changes now merge.
- **Preview/print/export failing on lessons with material links** — snapshot
  failures caused by dead image references are now benign; the pipeline skips
  them and tolerates broken images.
- **Material preview scaling with canvas zoom** — the preview modal is now
  rendered outside the zoomed canvas at a consistent size.

### Added / Improved
- **One-click rail colours + palette** — click A/U/H to apply the last-used
  colour; right-click opens a compact 15-colour palette.
- **Formatting bar inside table selections** — right-clicking selected text in
  a table shows the mini formatting toolbar.
- **Table context menu trimmed** — merge/split cells and header toggles
  removed; menu ends at Delete Table.

### Internal
- Editor split into focused modules (rail, context menu, AI chat, notes,
  method bank, PDF pipeline). No functional change intended.

## [2.6.1] - 2026-10-16

### Fixed
- **Context menu "Select All Text" alignment** — the row now carries a
  leading icon like its siblings, so it aligns flush-left instead of
  appearing shifted toward the middle of the menu.

## [2.6.0] - 2026-10-16

### Added
- **Twelve bundled fonts** — Inter, Lato, Nunito, Lexend, Atkinson Hyperlegible,
  Merriweather, Lora, Playfair Display, EB Garamond, Caveat, Patrick Hand and
  Shadows Into Light, grouped by category in a new font picker. Shipped inside
  the app (SIL OFL, see `src/assets/fonts/LICENSE.txt`) so documents render
  identically on every machine and in every export.
- **Editor features** — text alignment, checklists, subscript/superscript,
  blockquote and web links (with insert/edit/remove popover and safe browser
  opening).
- **Word-style shortcuts** — Ctrl/Cmd+E/L/R/J alignment, Ctrl/Cmd+K link,
  Ctrl/Cmd+P print, Ctrl/Cmd+Shift+V paste-as-plain-text; tooltips display the
  correct modifier key per platform.
- **Clipboard in context menus** — Cut/Copy/Paste backed by the native OS
  clipboard (Tauri clipboard-manager plugin). Copy writes formatted HTML for
  pasting into Word/Docs; menu Paste inserts clean plain text and only shows
  when the clipboard has content.
- **Context-aware right-click menus** — format bar + clipboard on selections,
  insert menu on empty space, table operations inside tables, AI entries when
  local AI is enabled; menus appear at the click point on all zoom levels.

### Fixed
- **Windows printing** — closing the print preview no longer leaves the
  toolbar greyed out, and the phantom second print dialog no longer appears
  (WebView2 does not reliably fire `afterprint` for PDF previews).
- **Print quality** — exports now render at ~300 DPI (was ~192), drawn at true
  physical size (no 2% stretch), with 5 mm top/bottom page margins (was 8 mm).
- **Paste position** — single-line pastes land inline exactly where clicked,
  including whitespace above/below content; multi-line content becomes
  paragraphs.
- **Context menu scaling** — menus were scaled/displaced by the page zoom;
  now rendered outside the zoom container at intended size and position.

### Changed
- **Toolbar rail** — consistent control sizing and larger hit areas.
- **Accessibility** — keyboard focus rings, reduced-motion support, toolbar
  semantics.

## [2.5.3] - 2026-10-16

### Fixed
- **macOS printing** — print spool PDFs are now handed to Preview through
  LaunchServices so the sandboxed Preview app can actually read them;
  printing previously failed with "couldn't be opened because you don't have
  permission to view it" (AppleEvent error -10000).

### Security
- **Dependency security refresh** — `npm audit` and `cargo audit` now report
  zero known vulnerabilities: TipTap updated 3.22 → 3.32 (fixes a ProseMirror
  paste XSS and a `mergeAttributes` prototype-pollution advisory), plus
  patched prosemirror-view, markdown-it, nanoid, postcss, vite, esbuild,
  rustls, quick-xml and rustls-webpki.

### Changed
- **App identifier** — Tauri identifier changed from `com.pano.temp-app` to
  `com.pano.teacherpro`. On first launch the settings store is copied from the
  legacy app-data directory, so existing local settings are preserved.

### Removed
- **Unused dependencies** — dropped `docx` and `html2pdf.js`; no code
  referenced them.

## [2.5.2] - 2026-10-11

### Improved
- **Smarter minimum window size** — window can no longer be resized below
  960 × 540 (was 800 × 600); guarantees the lesson paper fits at Fit zoom
  with the sidebar open while still allowing Windows half-screen snapping.
- **Top bar buttons collapse on narrow windows** — labeled actions shrink
  to icon-only when the bar runs out of room and restore their labels when
  space returns; fixes button overflow on small windows.
- **Lesson paper fills very wide screens** — Fit zoom ceiling raised from
  150 % to 200 % so large/ultrawide monitors use the available width.

### Removed
- **Unused layout CSS variables** — dropped the never-referenced
  `--tp-sidebar-w`, `--tp-sidebar-cw` and `--tp-panel-w` tokens.

## [2.5.1] - 2026-10-04

### Removed
- **Status bar item counts** — the lesson plan/mindmap counts no longer
  appear in the bottom bar; it now shows only vault status, save time and
  zoom controls.
- **Status bar "editing" indicator** — the "Bearbeite"/"Editing" label while
  a lesson plan or mindmap is open was removed as well.

## [2.5.0] - 2026-10-04

### Added
- **Apple Silicon (MLX) model variants** — 10 models also available as MLX
  builds (qwen3.5 4B/9B, gemma4 E2B/E4B/12B/26B/31B, qwen3.6 27B/35B,
  qwen3.8 27B) with an "Apple Silicon optimized" badge; standard builds stay
  in the list for Windows/Linux/dedicated GPUs.
- **Full translation coverage** — vault error alerts, AI model management
  errors, AI selection/chat status messages, PDF export error details, chat
  quick-action prompts, Knowledge Databases panel strings, file picker
  titles, date-picker tooltip and mindmap "New Idea" label now follow the
  language selector; AI model descriptions are bilingual.

### Improved
- **Status bar counts** — always shows `N lesson plans · N mindmaps`
  (translated, proper singulars) instead of switching with the active view;
  the "editing" indicator now also appears for open mindmaps.

### Fixed
- **Empty folders counted as lessons/mindmaps** — leftover subject subfolders
  no longer inflate the status bar counts.
- **Model catalog accuracy** — verified against the live Ollama registry;
  corrected the bge-m3 disk estimate.

## [2.4.0] - 2026-10-04

### Added
- **"Saved" indicator** — the status bar shows `Saved HH:MM` after every
  successful save (autosave, manual save and mindmap saves).
- **Confirmation dialogs for destructive actions** — Empty Trash, per-item
  "Delete permanently" in the trash, and subject/grade/topic/file deletes in
  the Knowledge Databases now ask before destroying anything.

### Fixed
- **Autosave silently disabled by an invalid "Planned for" date** — a mistyped
  date stopped all saving without warning; saving now continues and the file
  keeps its previous valid date.
- **Failed saves were marked as saved** — save failures are now detected and
  retried by the next autosave instead of being recorded as saved.
- **Switching lessons lost pending edits** — edits typed within the 1.8 s
  autosave window are now flushed immediately when the lesson changes, and an
  in-flight save can no longer overwrite a newly opened document's state.
- **Calendar lesson deletion never worked** — the delete buttons used
  `window.confirm`, which Tauri's webview silently blocks (always "no");
  deletion now works and asks for confirmation first.
- **Empty Trash never worked** — same blocked-dialog cause; it now shows a
  native confirmation and actually empties the trash.
- **Renaming materials silently did nothing** — `window.prompt` is blocked in
  the webview; renaming now opens the shared in-app rename dialog.
- **Nested lessons jumped to the root on Windows** — saving a subfolder lesson
  with a subject set could move it to "Lesson Plans" root (separator-sensitive
  prefix comparison); folder placement is preserved on all platforms.
- **Mindmap edits discarded while saving** — the save-completion echo no longer
  resets the graph, keeping edits made during the write.

### Changed
- **Security: contained file access** — opening, revealing and printing paths
  are now validated on the Rust side to stay inside the vault (or the OS temp
  directory for print spool files), on all platforms. Crafted lesson documents
  can no longer open arbitrary files.
- **Typing performance** — the editor no longer re-renders the full component
  tree on every keystroke.
- **Save performance** — same-name autosaves update only the affected file's
  search index entries instead of rescanning the entire vault.
- **macOS/Linux: closing the app no longer kills an independently started
  Ollama server** — only a server spawned by TeacherPro is stopped.

## [2.3.1] - 2026-10-03

### Fixed
- **Crash-safe document saving** — lessons, mindmaps and settings backups are
  written atomically (temp file + rename) on Windows, macOS and Linux, so a
  crash or power loss can no longer truncate a document.
- **Embedding stores no longer wiped by corruption** — a partially written
  `chunks.json` is quarantined (`chunks.json.corrupt-<timestamp>`) instead of
  being silently reset to an empty store.
- **UI freezes during AI operations** — runtime status, diagnostics and model
  install/removal commands moved to background threads (`spawn_blocking`).
- **Duplicating binary materials** — PDFs, images and other non-text files can
  now be duplicated from the vault context menu (uses `copyFile` instead of
  text read/write).
- **Wrong document closed on delete/rename** — the `endsWith` filename match is
  replaced with an exact, separator-aware path comparison, so files like
  "My Lesson.json" no longer get confused with "Lesson.json".
- **Settings write races** — settings persistence is serialized, so rapid
  changes can no longer drop a merged value.
- **Swallowed save errors** — chunk-store write failures are now reported in
  the import/delete result messages instead of failing silently.
- **Test fix** — the vector store top-k test used parallel embeddings that made
  all cosine scores identical; embeddings are now strictly ordered.

### Changed
- Dependency hygiene: `zustand` and `lucide-react` moved to `dependencies`;
  unused `clsx` and `tailwind-merge` removed.
- Removed leftover debug `console.log` output (including AI response dumps).
- Removed obsolete files: `patch_main_content.js`, `MindmapView.tsx.bak`,
  `pdfExport.ts.bak2/.bak3`.
- Zero `cargo clippy` warnings across platforms.

## [2.3.0] - 2026-09-21

### Changed
- **AI model catalog refreshed** — outdated locally-runnable models replaced with
  current generations: Granite 4.2, LFM 2.5, Ministral 3, GPT-OSS 20B,
  Qwen 3.6/3.8 and Gemma 4 12B/31B. Removed Llama 3.1/3.2, DeepSeek R1,
  Mistral Nemo and Mistral Small 3.1. All entries now fit hardware from
  8 GB RAM laptops up to a 24 GB VRAM (RTX 4090 class) GPU.

### Removed
- Unused legacy `modelCatalog` translation strings in `src/i18n/de.ts` and `en.ts`.

## [2.2.4] - 2026-09-21

### Added
- **Unified hover/press feedback** — all buttons use the same subtle interaction
  (slight lift, soft press, consistent hover surfaces)
- **Column resize cursor in tables** — the cursor changes to the left-right resize
  icon at column borders, with an accent line marking the active edge

### Fixed
- **Security hardening** — path validation for print/open, subject DB path
  traversal protection, restricted filesystem scope with runtime grants,
  production CSP, secure GGUF temp file, and sanitized preview rendering
- **Dead hover effects** — font size picker, date picker, AI chat selector,
  calendar navigation and other buttons respond visibly again

## [2.2.3] - 2026-06-28

### Added
- **Geräteübergreifende Vault-Portabilität** — Settings wie Lehrername, Fächer,
  Sprache und Sidebar-Zustand werden jetzt beim ersten Öffnen eines Vaults aus
  der `.teacherpro/ui-settings.backup.json` gelesen und nicht mehr mit Defaults
  überschrieben. KI-Modell-Einstellungen bleiben gerätespezifisch.

### Fixed
- **Settings-Overwrite-Bug in `openVault`** — Beim Öffnen eines Vaults auf einem
  neuen Gerät wurde die Backup-Datei im Vault mit leeren Defaults überschrieben,
  sodass alle portablen Einstellungen verloren gingen

## [2.2.2] - 2026-06-27

### Fixed
- **Alle KI-Modelle werden korrekt erkannt** — `parse_ollama_models` entfernt
  nur noch das `:latest`-Suffix statt alle Tags. Modelle mit Doppelpunkt in der
  ID (z. B. `qwen3.5:9b`) werden nicht mehr zerstört

## [2.2.1] - 2026-06-27

### Fixed
- **HTML-Entities im KI-Chat** — `&rightarrow;` und andere HTML-Entities werden
  jetzt korrekt dekodiert und als tatsächliche Zeichen angezeigt
- **Embedding-Modell nicht erkannt** — `bge-m3` wird jetzt auch dann als
  installiert erkannt, wenn Ollama es mit `:latest`-Tag listet; Modellvergleich
  ignoriert Tags
- **„Aktualisieren"-Button flackert nicht mehr** — `syncInstalledModels` ist in
  `useCallback` gewrapped, sodass der Effekt nicht mehr in einer Endlosschleife
  feuert

### Fixed (previous unreleased)
- **Ollama GPU-Erkennung auf Windows** — `OLLAMA_LLM_LIBRARY` wird nicht mehr gesetzt;
  Ollama auto-detect findet jetzt CUDA/cuBLAS korrekt (z. B. RTX 4090, 24 GB VRAM)
- **Ollama-Prozesse werden nicht mehr gekillt** — Der Windows-Dienst/die Tray-App
  bleibt beim App-Start erhalten und wird beim Beenden nicht mehr mit `taskkill`
  beendet; CPU-Fallback bei eigenem Start entfällt
- **GPU-Erkennung robuster gemacht** — `query_nvidia_gpu_names` probiert jetzt
  auch Standard-NVIDIA-Pfade (`C:\Program Files\NVIDIA Corporation\NVSMI\`),
  falls `nvidia-smi` nicht im PATH liegt; zusätzlich Fallback auf den
  CUDA-Backend-Ordner (`cuda_v12/`)

### Changed
- **Ollama-Shutdown unter Windows** — Löscht nur den eigenen Child-Prozess;
  der Windows-Dienst wird nicht mehr mit `sc stop` gestoppt

## [2.1.1] - 2026-06-25
### Fixed
- **UI freeze on Refresh** — `ai_list_models` made async so clicking Refresh in AI Settings no longer blocks the UI when Ollama isn't running.
- **Right-click context menu** — Browser default menu (Inspect/Refresh) is now globally suppressed; only app context menus appear.
- **Font readability** — Tertiary/quaternary text colors brightened (`#888→#9a9a9a`, `#555→#777`) for better contrast on dark theme.

### Changed
- **Calendar buttons** — Day footer Add/Delete buttons are now icon-only with equal size (w-7 h-7), centered layout, no text labels.
- **Header delete button** — Icon-only with tooltip, matching the balanced design.

## [2.1.0] - 2026-06-25
### Added
- **German localization (i18n)** — Complete UI translation, language switcher in Settings, persistent language selection
- **German Method Bank** — `method-bank.de.json` with all content translated
- **11 new teaching methods**: Kugellager/Speed Dating, Placemat, Card Query, Traffic Light Self-Assessment, Learning Diary, Portfolio Work, Weekly Plan Work, Tandem Work, Free Work, Learning Circuit, Learning Pace Duet
- **3 new lesson phases**: Homework Review, Consolidation/Written Record, Repetition/Drill Practice
- **Time suggestions via `/`** in lesson table Time column (5-60 min in 5-min steps)
- **New AI models**: Qwen 3.5 4B/9B/27B, Qwen 3.6 27B, TranslateGemma
- **German date formatting** — Weekdays and months now localized via date-fns locale

### Changed
- Default AI model changed to **Qwen 3.5 9B** (256K context, 201 languages, thinking support)
- Slash menu limit increased from 7 to 30 suggestions
- "Social Form" column width increased from 100px to 140px
- Ollama now always terminates on app exit (all platforms)
- Removed 28 exotic/niche method bank entries

### Removed
- Outdated models: Qwen 3 8B/14B, Phi 4 14B, Gemma 4 31B
- Runtime diagnostics section from AI Settings (removed freeze-on-tab-switch)

### Fixed
- "New Lesson Plan" now shows "Neue Stunde" on German setting
- Calendar showing raw key "calendar.defaultlessontitle"
- Language buttons in Settings were illegible (used color-swatch class)
- Method Bank entries were limited to 7 in slash menu

## [2.0.4] - 2026-04-19
### Added
- **Method Bank expansion** — 20 new teaching methods added (103 total): All-Student Response, Peer Teaching Protocol, Self-Regulation Check-in, Purposeful Questioning Sequence, Productive Struggle Support, Sentence Stems for Academic Talk, Frontloading Vocabulary, Graphic Organizer with Word Bank, Comprehensible Input Routine, Tableau (Frozen Scene), Reader's Theatre, Shadow Puppet Narrative, Error Analysis Protocol, Number Talk, Claim-Evidence-Reasoning, Notice & Wonder, Which One Doesn't Belong?, Co-Creating Success Criteria, Two Stars and a Wish, Traffic Light Self-Assessment.
- **Trash auto-clear** — New setting in Settings > Advanced to automatically delete items from trash after a specified period (7, 14, 30, or 90 days). Default is 30 days. Set to "Never" for manual-only deletion.

### Changed
- Trash cleanup now runs automatically on vault refresh when auto-clear is enabled.

## [2.0.3] - 2026-04-19
### Added
- **Lesson canvas zoom controls** — new zoom cluster in status bar (visible when lesson open) with `−` / `%` / `+` buttons, preset menu (Fit to width, 50–200%), and keyboard shortcuts (`Cmd/Ctrl ±0`).
- **Fit-to-width mode** dynamically scales the paper to fill available space (capped at 150%).

### Changed
- Lesson paper now px-locked to PDF export width (1062px) instead of `min(297mm, 100%)`, eliminating silent squish/reflow on narrow viewports.
- Paper dimensions now driven by CSS variables (`--tp-export-content-w`, `--tp-paper-w`, `--tp-paper-h`) as single source of truth.

### Fixed
- Weekly calendar "Today" button now shows hover/click feedback (was blocked by inline styles).

## [2.0.2] - 2026-04-19
### Changed
- Default lesson editor font size reduced from 12pt to 11pt for better readability.
- Table headers and headings adjusted proportionally.

## [2.0.1] - 2026-04-19
### Fixed
- Renaming a lesson (via the subject field) no longer moves it out of its subfolder. The save path now preserves the relative folder prefix (e.g. `History/`) when building the new filename.

## [2.0.0] - 2026-04-19
### Changed — UI Overhaul
- **Complete interface redesign.** The entire shell — sidebar, top bar, status bar, and context menus — has been rebuilt from scratch with a cleaner, more focused aesthetic.
- **New minimal icon sidebar** (`SidebarMinimal`). A 56 px icon rail with a slide-out explorer panel replaces the old wide sidebar. The explorer shows a unified lesson + mindmap file tree with nested folder support, drag-to-folder, and a trash section — all in one scrollable view.
- **New top bar** (`TopBar`). Slimmer single-row bar with view tabs, vault breadcrumb, and quick-action buttons. Removes the old double-row chrome.
- **New status bar** (`StatusBar`). Persistent bottom strip showing vault path, active file, word count, and app version.
- **New context menu system** (`ContextMenu`). Fully custom floating context menus with submenus, keyboard-navigable, and correctly viewport-anchored.
- **Mouse-based drag & drop** throughout. HTML5 DnD was replaced entirely with `mousedown/mousemove/mouseup` tracking — the only approach that works reliably in Tauri's WKWebView on macOS. Applies to calendar lesson rescheduling and sidebar file-to-folder moves.
- **Calendar lesson cards redesigned.** Larger two-row cards with a colored left-border accent per subject, always-visible grip/select/delete controls, and a clean separator between title and action rows.
- **Vault item preview modal** (`VaultItemPreviewModal`). Inline read-only preview of lessons and mindmaps without opening the full editor.
- **Material preview modal** (`MaterialPreviewModal`). Dedicated preview for vault material files.
- **Settings modal** (`SettingsModal`). Moved app settings into a focused modal rather than an inline panel.

### Fixed
- Lesson cards in calendar no longer show the subject name twice when the title matches the subject (e.g. "English / English") — falls back to a date label.
- Subject color accent on lesson cards is now preserved after moving a lesson into a subfolder. Root cause: the subject index was keyed by bare filename; it now walks the full `MaterialEntry` tree and keys by `relativePath`.
- Folder drag-and-drop: items can now be dragged back to vault root by dropping anywhere in the explorer panel outside a folder row.
- Context menu submenu positioning no longer breaks when near the viewport edge.
- CSS drop-target highlight changed from dashed to solid outline, consistent with calendar day hover.
- Trash icon on individual calendar lesson cards now turns red on hover/press.

## [1.6.0] - 2026-04-17
### Added
- Method Bank is now fully integrated as a third left-side dock in the lesson editor, with local JSON seed loading from `public/method-bank.json`.
- Method Bank supports searchable entries, compact cards, contextual detail preview, and table-aware insertion flows aligned with lesson-plan columns.
- New Method Bank QA preflight script and npm command (`npm run qa:method-bank`) to validate interaction and regression checkpoints.

### Changed
- Method Bank filtering now uses `Phase`, `Social`, and `Method` chips where no active chip means an unfiltered list.
- Sidebar/dock readability and density were refined across AI Chat, Notes, and Method Bank (header hierarchy, compact spacing, and width alignment).
- Lesson metadata Subject control no longer stretches across the row; dropdown/input width now stays compact and consistent with surrounding controls.
- Weekly calendar bulk-delete controls now guard against overlapping operations and show explicit in-progress state while moving items to Trash.

### Fixed
- Method and material double-click insertion now targets inline end-of-cell content, preventing unintended blank line insertion in lesson-table cells.
- Lesson deletion is now idempotent during rapid mass-delete flows; missing/already-moved files are treated as non-fatal instead of surfacing noisy rename errors.
- AI Chat top bar structure was rebalanced to a cleaner compact row (title + model badge) for better visual consistency with other side docks.

## [1.5.1] - 2026-04-16
### Changed
- AI model catalog context windows now reflect each model's actual architecture rather than hardware-specific assumptions: thinking models (Gemma 4 E4B, 26B, 31B, Qwen 3, DeepSeek R1) use 32K default context; edge/rewrite-focused models retain 16K.
- `gemma4:31b` default context raised to match `gemma4:26b` (32768); `gemma4:e4b` raised to 32768 as the recommended default chat model.
- `recommendedContext` display strings now state model maximum token counts only, without GPU-specific assumptions.
- Lesson chat context injection ceiling raised from 10K to up to 20K characters, scaling with the selected model's context window.
- Rewrite and translate tasks now use a capped 8K context window (sufficient for any selection-based task, avoids unnecessary KV cache allocation).
- Rewrite and translate temperature fixed at 0.35 for deterministic, consistent output independent of the chat temperature setting.
- "Set Default" AI button now sets both the chat model and rewrite/translate model slots simultaneously.

## [1.5.0] - 2026-04-16
### Added
- New `ai_runtime_diagnostics` backend command and AI Settings diagnostics panel fields for server source, active model processor usage, and backend policy text.
- Vault-backed settings durability backup at `.teacherpro/ui-settings.backup.json`, with automatic fallback restore when app-local settings are missing.
- AI model cards now include neutral capability chips (`reasoning`, `multilingual`, `low-latency`, `long-context`, `english-focused`) for lightweight guidance.
- Unified, collapsible sidebar search block with one global query applied across lesson plans, mindmaps, materials, and trash.
- Model-aware thinking support map in chat; unsupported models now disable the thinking toggle and never send thinking requests.

### Changed
- AI model catalog is modernized around current practical Ollama families/tags including Gemma 4, Qwen 3, Llama 3.2, DeepSeek R1 8B, Mistral Small 3.1, and Phi 4.
- AI generation now accepts model-aware runtime defaults (`num_ctx`, `num_predict`) and raises the prompt guardrail to 30,000 characters for richer lesson-context chat prompts.
- AI settings now expose separate routing selectors: one model for lesson chat and one shared model for rewrite + translation.
- Gemma 4 guidance now uses practical RAM/VRAM estimates and labels memory guidance consistently as `RAM/VRAM`.
- Runtime diagnostics now describe hybrid GPU behavior explicitly (CUDA backend targets NVIDIA GPU when available).
- Sidebar section actions were visually simplified to cleaner icon-ghost controls, and Materials now uses one `+` action with a compact add-files/add-folder menu.
- Material image previews now use blob URLs with extension-to-MIME mapping for broader cross-file compatibility.
- Settings modal size and tab/card typography were increased for better readability on high-resolution displays.

### Fixed
- Mini sidebar calendar date cells now use fixed dimensions and stable border sizing to prevent jumpy day-gap shifts while changing selected dates.
- Theme mode setter now persists the selected mode value instead of forcing a hardcoded dark value.
- Windows AI runtime/model process launches now consistently run with hidden process flags to prevent random command-window flashes.
- App-managed Ollama runtime now self-corrects CPU-only fallback by restarting with the preferred GPU backend when diagnostics detect the selected model running on CPU despite GPU-capable hardware.
- Material preview reliability improved for more image file types (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `bmp`, `avif`, `tif`, `tiff`, `ico`).

## [1.4.1] - 2026-04-16
### Added
- New release guard script `npm run verify:scrollbars` to enforce thin dark scrollbar invariants before packaging.
- Both GitHub workflows (`release.yml` and `build-cross-platform.yml`) now run scrollbar invariant verification before building installers.

### Changed
- Component-level scrollbar overrides in main content, Notes, and AI Chat now use explicit dark track + thumb colors instead of transparent tracks.

### Fixed
- Packaged app builds no longer fall back to large white/native scrollbar gutters on macOS WKWebView.
- Global scrollbar fallback CSS in `index.html` and `src/index.css` is now hardened for consistent thin dark rendering across installed app targets.

## [1.4.0] - 2026-04-16
### Added
- Private per-lesson Notes drawer in the editor with autosave persistence and local search indexing support.
- Configurable default lesson-table body row count in Settings > Defaults (range 1-12, default 4).
- Weekly Calendar drag-and-drop lesson rescheduling across day columns.

### Changed
- Notes and AI Chat now share the same left slide-out dock footprint, with mutual exclusivity (only one can be open at a time).
- Notes action button is now in the main editor action row, styled consistently with the other header actions.
- Opening Notes or AI Chat now auto-expands the collapsible sidebar to avoid clipped dock layouts.

### Fixed
- Drag-rescheduling now updates both `metadata.plannedFor` and the lesson filename date token so cards move immediately to the correct day.
- Rescheduling no longer drops selected subject values; subject metadata is preserved with robust fallback handling.
- Notes textarea now explicitly uses the same thin dark scrollbar styling as the rest of the app for consistent WKWebView rendering.

## [1.3.2] - 2026-04-15
### Fixed
- Scrollbar fix from v1.3.1 was never actually committed — the `index.html` stylesheet change was only applied locally. CSS is now properly committed and included in the release.
- Custom thin dark scrollbar styles (`::-webkit-scrollbar`, `scrollbar-color`) are now injected via a `<style>` block directly in `index.html` `<head>`, which is the only method reliably respected by the Tauri WKWebView document model.

### Known Issues
- Automatic shutdown of the Ollama background service when quitting TeacherPro is not yet fully working and is still under investigation.

## [1.3.1] - 2026-04-15
### Fixed
- Scrollbars throughout the app now consistently use the thin dark style. The main editor area and AI chat panel were showing a white OS-native scrollbar in certain cases; all scroll containers now explicitly override `-webkit-scrollbar` styles and `scrollbar-color`.
- Ollama menu bar app (`Ollama.app`) now closes when TeacherPro quits on macOS. Previously only the CLI process (`ollama`) was killed; now a graceful `osascript quit` is sent to the app bundle followed by a case-insensitive `pkill -ix ollama` to catch both the app and any CLI remnants.

## [1.3.0] - 2026-04-15
### Added
- AI rewrite context menu now expands into six tone options: Improve, More Formal, More Casual, Simpler, More Engaging, More Concise.
- AI translate context menu now expands into a language picker with 12 common languages. The configured target language is pinned at the top with a ★ indicator.
- Lesson AI Chat now includes five quick-action chips when the chat is empty: Summarize this lesson, Key themes & topics, Check learning objectives, Suggest improvements, Activity ideas.
- Chat clear button (trash icon) in the chat header resets conversation history and restores quick-action chips.

### Changed
- AI rewrite and translate are now permitted inside table cells and list items, not just plain paragraphs and headings. The guard now only blocks selections that span across multiple textblocks.
- AI rewrite prompt overhauled: dedicated system prompt per mode, explicit instruction that the model must change the wording (not echo back the input), and tone-specific instructions per variant.
- Lesson AI Chat is now purely conversational — the REPLACE:N automatic in-place editing approach has been removed in favor of reliability. The chat reads and discusses the lesson but does not modify it.
- Chat now includes teacher name, subject, and planned date metadata in every message sent to the AI.
- Default chat system prompt now explicitly forbids asking the teacher to paste content, covers summarization, theme identification, and recommendations, and acknowledges empty lessons gracefully.
- `AiMarkdown` renderer rewritten to properly handle headings (`#`/`##`/`###`), bullet lists (`-`/`*`/`+`), numbered lists, bold, italic, and inline code. Raw `*` characters no longer appear in chat responses.

### Fixed
- Ollama server shutdown now fires reliably on app quit (Cmd+Q and all exit paths) using `RunEvent::Exit` via `.build()` + `.run()` instead of the per-window `WindowEvent::Destroyed` which did not fire consistently on macOS.
- Ollama child process is now tracked in a static `OLLAMA_SERVER_CHILD` and killed directly rather than running `ollama stop` as a subprocess.

## [1.2.1] - 2026-04-15
### Changed
- Windows print flow now prioritizes in-app print dialogs for lesson and mindmap PDFs (PDF iframe print first, then webview print fallback) before shell-level fallback behavior.
- White lesson paper behavior on wide Windows monitors now keeps dark out-of-bounds canvas styling while still fixing gray side gutters inside the lesson container.
- GitHub release workflow now attempts to load release body content from a version-matched release-notes file (`RELEASE_NOTES_vX.Y.Z.md`) when a tag is pushed.

### Fixed
- Windows backend PDF print command path handling was hardened to avoid false failures that caused print to fall back to opening the PDF.
- Lesson paper tone regression where out-of-bounds editor areas became white in light paper mode has been corrected.

## [1.2.0] - 2026-04-15
### Added
- Subject defaults with color coding in Settings, including subject dropdown selection in the lesson editor.
- In-app rename dialog for lesson plans, mindmaps, and materials (replaces blocked prompt dialogs in Tauri).
- Centered Settings modal with tabbed sections, ESC close, and backdrop-dismiss behavior.

### Changed
- Default app accent blue is now darker (`#2d86a5`) for improved readability.
- Light mode has been removed from runtime behavior and appearance controls; dark mode is now the only app theme.
- Default mindmap blue node preset and starter node color now match the new accent blue.
- App scrollbars are slimmer and use neutral gray styling; main content scrolling now keeps a stable gutter to prevent layout width jumps.
- Lesson paper container top corners are now square to avoid clipped corner artifacts under the sticky header while scrolling.

### Fixed
- Subject color indicator in lesson metadata now uses configured subject color reliably.
- Lesson PDF preview/export subject metadata spacing and dot rendering are aligned and compact.
- First-open PDF preview no longer closes immediately due to overlay interaction timing.
- Lesson file naming on autosave now remains subject/date-based while avoiding filename collisions.
- Sidebar lesson rename flow is stable again in desktop runtime.
- White paper mode now controls the lesson paper area correctly, including the toolbar-to-paper gap strip.
- Mindmap node context menu now repositions near viewport edges so it no longer gets clipped near window bounds.
- Material-link context menu now uses viewport-safe positioning.
- All major right-click menus (sidebar, editor table, mindmap, material link) now enforce viewport max-size and internal scroll to remain fully accessible.

## [1.1.1] - 2026-04-15
### Added
- Custom accent color picker in Settings, alongside preset accent swatches.
- Independent paper-tone defaults for Lesson Plans and Mindmaps (white/dark writing surface).
- Expanded Settings panel with section tabs: Appearance, Defaults, and Advanced.

### Changed
- Light mode styling overhaul for better readability and consistency across sidebar, menus, settings, previews, and calendar surfaces.
- Sidebar collapsible category spacing and header action controls are now visually consistent across Lesson Plans, Mindmaps, Materials, and Trash.
- Settings panel now uses fixed-height tab content so switching tabs no longer causes layout jumps.

### Fixed
- Ordered list numbering visibility in lesson editor content.

## [1.1.0] - 2026-04-14
### Added
- Content-aware sidebar search for Lesson Plans and Mindmaps using indexed document data (not only file names).
- Dedicated Material and Trash search support, including nested path matching.
- In-app Trash management with restore and permanent delete actions for soft-deleted items.
- Rendered Trash preview modes for deleted lesson and mindmap JSON files to resemble in-app views.
- Optional, section-level search toggles in sidebar headers (magnifier button opens/hides search fields on demand).
- Lesson duplication from context menu for faster recurring class workflows.
- Calendar "Today" quick-jump button for instant return to current week.
- Editor autosave for lesson body and metadata, while keeping manual save available.
- Shared toolbar preference for icon-first action buttons with optional text labels.

### Changed
- Delete flows now use soft-delete semantics by default and move items into Vault Trash.
- Editor and Mindmap top action rows now default to compact icon-first controls.
- Sidebar search UX is now cleaner by hiding search fields until requested.

### Removed
- Recent lessons sidebar block was removed to reduce visual clutter and keep navigation focused.

### Fixed
- Trash context actions no longer expose confusing "Open" behavior for deleted entries.
- Trash file previews now provide useful rendered output instead of raw JSON where applicable.

## [1.0.3] - 2026-04-14
### Added
- **Intelligent Mindmap PDF Scaling**: PDF exports for Mindmaps now dynamically calculate the total bounding box of all nodes and automatically expand the PDF canvas. Your mindmaps will no longer be cropped or distorted by your zoom/pan level, maintaining an infinite, perfectly-sized wrap-around.

### Fixed
- **Clean Mindmap Export UI**: Automatically strips out the visual "React Flow" attribution watermark and floating UI control panels from the exported PDF so that print-outs look clean and professional.


## [1.0.2] - 2026-04-14
### Added
- **Typography Controls**: New Font Size dropdown added to the ProseMirror formatting toolbar (10pt up to 24pt).
- **A4 Layout Standard**: Base editor typography scaled natively to 12pt (matching Microsoft Word) for perfect 1:1 physical printing.
- **Widescreen Support**: Editor max-width container relaxed to `1800px` to naturally handle ultrawide desktop monitors seamlessly without weird gaps.

### Fixed
- **macOS Invisible Startup Issue**: Removed the background-rendering hide feature. App now reliably displays natively maximized without hijacking macOS fullscreen workspaces.
- **PDF Export Aspect Ratio Distortion**: Reverted squashing math scaling bugs inside `jsPDF`. The hidden web renderer now locks perfectly to an A4 pixel-width (`1062px` at 96 DPI) before taking the PDF snapshot, perfectly preserving sizing.
- **Table Formatting Gaps**: Erased excess bottom-spacing underneath table header cells that occurred whenever TipTap dynamically wrapped titles inside standard `<p>` margin tags.
