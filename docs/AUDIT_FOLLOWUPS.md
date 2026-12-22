# Audit Follow-Ups and Risk Register

> **Note:** Written after the pre-reset `v2.16.0–v2.16.2` deep audit (public releases later reset from `v2.16.6` to `v1.0.0` on 2026-12-18). The rationale below remains relevant unless noted otherwise.

**Updated:** 2026-12-16  
**Context:** Post-fix notes for the v2.16.0 deep audit (see
[CHANGELOG.md](../CHANGELOG.md) for the v2.16.1 fixes and the v2.16.2
crash/UX regression fix). This file records items that were intentionally
**not** changed and known **risky/watch** areas so future contributors do not
rediscover them the hard way.

---

## Not done (deferred by choice)

### 1. No visible Cancel button for inline AI rewrite/translate
`ai_generate_text_v2` is now cancellable through `ai_chat_cancel` (same
`stream_cancels` path as chat and structured drafts), and the editor
automatically cancels the in-flight request on unmount. There is still no
dedicated Cancel button in the context-menu/status-bar UX while a selection
rewrite or translation is running.

- **Why deferred:** the audit fix was about freeing the single llama-server
  slot and making the request visible to `ai_benchmark`; adding a new
  transient busy/cancel state to the status bar is a UX change with
  translation/layout implications.
- **Next step if desired:** expose the active selection request id through the
  store (or a small hook return) and render a Cancel control next to the AI
  status message while `isAiBusy` is true.

### 2. `restoreTrashEntry` still uses strict cross-platform name validation
`permanentlyDeleteTrashEntry` now uses `isValidTrashRelativePath` (blocks
`..`, `.`, NUL, backslashes, Windows drive prefixes and trailing dot/space,
while allowing Unix-legal names such as colons). `restoreTrashEntry` still
validates every segment with `isValidVaultEntryName`, which rejects `:`, `?`,
`*` etc. A material file created with such a name on macOS/Linux can therefore
be permanently deleted but not restored through the UI.

- **Risk:** low; pre-existing behavior. Aligning restore with the traversal-safe
  helper (plus a safe destination name check) would fix the asymmetry.

### 3. `ureq` and `reqwest` are both kept
The audit noted both crates are maintained in parallel. **Do not consolidate
them casually:** `reqwest` is built with `default-features = false, features =
["json"]` (no TLS) and is used only for loopback llama-server calls, while
`ureq` handles HTTPS downloads (Hugging Face / GitHub redirects, TLS, sync
streaming). Moving downloads to `reqwest` would add a TLS backend and a much
larger refactor for negligible runtime benefit.

### 4. `requireLiteralLeadingDot` remains `false`
The informational audit note suggested this is low risk because the static fs
scope is `$TEMP/**`. It is intentionally left `false`: the frontend writes
hidden `.tmp` files during atomic saves and hidden `.teacherpro` backups inside
the vault, and tightening glob dotfile matching could break scoped hidden-file
writes.

### 5. `ai_count_tokens` remains non-cancellable
It still uses blocking `ureq` on the blocking pool (one request per text, 60 s
timeout each) and is not registered in `stream_cancels`. It is short-lived
compared with generation and was not part of the audit finding; registering it
would require another cancel/generation protocol.

### 6. Large view component extraction
The five 43–62 KB view components (`Editor`, `MindmapView`, `CalendarView`,
`SettingsModal`, `SidebarMinimal`) were not split further. This is a
subjective maintainability refactor, not a bug fix.

### 7. Real-device validation still needed in CI/release
The following were implemented and covered by native unit/type checks, but
need real OS verification in the release workflows or manual QA:

- Windows NSIS build and printing via PowerShell/Preview-less handlers
  (`-ExecutionPolicy Bypass` removed; `MoveFileExW` replace path).
- macOS `open -a Preview` with the 0600 spool copy and print dialog flow.
- System Tesseract/`pdftoppm` OCR cancellation and per-page progress on a
  large scanned PDF.
- Real `llama-server` rewrite/translate cancellation under a loaded model.

---

## Risky / watch items (implemented with mitigations)

### Windows atomic finalize (`src-tauri/src/ai/http_download.rs`)
`finalize_part_file` now calls `MoveFileExW(MOVEFILE_REPLACE_EXISTING |
MOVEFILE_WRITE_THROUGH)`. It was type-checked against `x86_64-pc-windows-msvc`
with `windows-sys` 0.59, and the existing overwrite test runs in Windows CI.
**Watch:** unusual non-NTFS/network destinations could behave differently from
a local app-data directory; if a failure is ever reported, fall back to a
backup-swap strategy instead of delete-then-rename.

### Read-only SQLite queries (`subject_db_query`)
Queries now open the index with `open_read_only`, matching
`subject_db_list`. A regression test verifies dense + FTS queries on a WAL
index after the writer closes, and Windows/Linux CI will re-verify it.
**Watch:** if SQLite ever reports WAL sidecar errors on exotic/read-only vault
locations, the sidecar containment logic in `checked_db_path` is the place to
inspect.

### Subject DB scan cancellation (`SCAN_CANCEL` + `subject_db_cancel_scan`)
Cancellation is cooperative and assumes one active scan at a time, enforced by
`WRITE_LOCK`. OCR checks cancellation between Tesseract pages; `pdftoppm`
rendering itself is still a single blocking call and can only be checked
before/after it finishes. A cancelled scan returns a partial `ImportResult`
(processed files so far) without a dedicated "cancelled" banner; remaining
documents are preserved by `retain_documents` because `seen` contains every
discovered document.

There is a tiny race if Cancel is clicked before the scan command reaches its
initial `SCAN_CANCEL.store(false)`: the reset could clear the early cancel
request. Normal UI ordering makes this unlikely; a generation token would close
it completely if it ever matters.

### Embedding-model download cancellation (`embeddings.rs`)
Cancellation advances the job generation, sets the worker flag and emits a
`cancelled` event; late worker callbacks are suppressed by the generation
check. A cancelled download leaves its resumable `.part` file behind (by
design, like other downloads), and the next RAG/import request starts a fresh
download attempt. Only one job is tracked at a time; concurrent callers are
serialized by `embed_init_lock`.

### Lazy-loaded views and chunking — reverted in v2.16.2
v2.16.1 made `Editor`, `MindmapView`, and `MindmapPreview` load through
`React.lazy`/`Suspense` and removed the custom Rollup `manualChunks` map to
shrink the initial bundle. That shipped with an intermittent crash when
navigating to lessons/mindmaps: the Suspense reveal could let TipTap's
deferred editor teardown win the race against `EditorContent` mount, producing
`[tiptap error]: The editor view is not available. Cannot access view['dom'].`
It also made mindmap/editor opening visibly wait on a chunk load.

v2.16.2 restored the eager static imports and the original `vite.config.ts`
vendor chunking, and added defensive `try/catch` guards around TipTap view
access in the slash-menu and native drag/drop effects. Do **not** reintroduce
lazy-loading for the editor without explicitly handling TipTap's mount
lifecycle (for example `immediatelyRender: false` plus verification under
Suspense) and accepting the first-open load delay.

### macOS print spool cleanup (`prune_stale_print_spools_in`)
Only regular files in `/private/tmp` matching `teacherpro-print-<uuid>.pdf`
older than 24 hours are pruned; symlinks and non-matching files are skipped,
and removal failures (e.g. another user's sticky-bit file) are ignored.
**Edge:** a Preview print dialog left open on a single spool file for more than
24 hours could lose its spool copy if another print/startup prunes it; this is
considered acceptable versus leaving lesson PDFs in `/private/tmp`
indefinitely. Clock skew on the machine also affects the age check.

### Native alert dialogs (`alertT`)
Browser `window.alert()` was replaced with plugin-dialog `message()` with
`kind: "warning"`. JavaScript no longer blocks while the dialog is open, so
several queued save failures could in theory stack multiple native dialogs.
Call sites are error/guard paths that return or clean up immediately, and the
existing tests now mock `message`.

### Canonical paths to OS commands (`lib.rs`)
`validated_existing_path` canonicalizes and strips the Windows `\\?\`/UNC
verbatim prefix before passing paths to `open`, `Start-Process`, `lpr`, and
Explorer reveal. **Edge:** prefix stripping uses lossy string conversion, so a
path containing unpaired UTF-16 surrogates (extremely rare on Windows) could be
altered; use a wide-string prefix strip if that ever matters.

### Windows proxy/redirect behavior for loopback agents
`.redirects(0)` was added only to the loopback `ureq` agents; download agents
still follow redirects because Hugging Face and GitHub asset URLs depend on
them. Keep this distinction when adding new agents.

### Async `subject_db_scan_import` blocking-pool moves
All SQLite connections are now created and used inside `run_blocking`
closures and are never held across `.await`; the Tokio `WRITE_LOCK` guard
stays in the async function. Keep this structure when extending scan/import
logic so `rusqlite::Connection` never crosses an async boundary.

### `ai_generate_text_v2` cancellation result
Cancellation returns `Err("cancelled")` to the caller (matching `ai_structured`)
rather than emitting a chat `done` event. The editor treats that error as a
silent cancel, but any future caller must handle the exact string or it will
surface as a failure.
