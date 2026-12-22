# Historical Notes

This file replaces the earlier long-form design, handoff, feature-tracker, and
audit documents that described intermediate states of TeacherPro. Those files
were removed once their content became superseded by the current code,
[CHANGELOG.md](../CHANGELOG.md), and [release-notes/](../release-notes/).

## Timeline

- **Early 2026 — foundations:** Tauri + React/TypeScript desktop app with a
  local-first vault model (lesson JSON files, mindmaps, materials, trash),
  TipTap lesson editor, weekly calendar, and bilingual Method Bank.
- **Method Bank:** evolved to 101 source-driven entries (23 phases, 13 social
  forms, 65 methods) generated from `scripts/method-bank-source.json`. Earlier
  drag-to-insert and older spec drafts were superseded by click/double-click,
  Enter, the Insert button, and the `/` quick picker.
- **AI v3 (October 2026):** replaced the early Ollama-based prototype with the
  bundled `llama-server` sidecar, resumable SHA-256 model downloads, streaming
  chat with thinking traces, grammar-constrained lesson drafts, hardware-aware
  model recommendations, and the optional CUDA acceleration pack. The
  Ollama-era implementation plan was retired.
- **RAG (October–December 2026):** moved Subject DB storage to a single SQLite
  index per vault (dense vectors + FTS5), switched embeddings to IBM Granite
  311M Multilingual R2, added the optional BAAI BGE Reranker v2 M3, and added
  PDF page margins/OCR fixes and conversational FTS queries.
- **Audit releases (November–December 2026):** hardened persistence/path
  containment, close/save flushing, trash restore and retention, calendar and
  recents consistency, PDF export/print handling, drag lifecycle cleanup, and
  AI download/engine concurrency. Full per-release details live in
  [CHANGELOG.md](../CHANGELOG.md) and [release-notes/](../release-notes/).
- **v2.14.6 → v2.14.7 (December 2026):** post-release audits fixed CUDA vendor
  gating, Linux hardware/RAM detection, MTP cancellation status, blocking-pool
  model deletion, structured-draft thinking flags, batched embeddings, modal
  and drag lifecycle leaks, and localized polish.
- **v2.14.8 (December 2026):** consolidated the Windows installer standard
  around a single per-user NSIS `.exe` with a stable publisher, license and
  metadata bundling, Start Menu folder with app and Uninstall shortcuts, legacy
  publisher/identifier migration, safe legacy settings migration, and
  checksummed release assets. Obsolete design/audit documents were condensed
  into this history file, and the README and AI status docs were refreshed.
- **v2.14.9 (December 2026):** deep-audit fix release hardening lesson/mindmap
  save and flush ordering, vault path containment, fs-scope batch validation,
  AI engine crash detection/exit races, cancellable structured drafts,
  downloader/reranker concurrency, Subject DB busy timeouts and chunk counts,
  editor/chat/view lifecycle cleanup, universal macOS engine bundling, and
  release CI gates.
- **v2.15.0 (December 2026):** mindmap nodes gained eight attachment points
  (four side centers plus four corners), loose connection mode so any handle
  can connect to any handle, and support for multiple connections between the
  same node pair at different handles.
- **v2.16.0 (December 2026):** mindmap selection gained copy/cut/paste of
  selected nodes and internal edges (`Ctrl/Cmd+C/X/V`, `Ctrl/Cmd+A`,
  `Delete`/`Backspace`), plus context-menu actions and session-scoped node
  clipboard support.
- **v2.16.1 (December 2026):** deep-audit patch release escaping lesson-preview
  font-family styles, privatizing/pruning macOS print spool files, making
  one-shot AI generation and embedding-model/OCR scan work cancellable,
  switching Subject DB queries to read-only SQLite and blocking-pool work,
  using atomic Windows download finalization, rounding RAM on Windows/macOS,
  hardening trash deletion and nested lesson duplication, localizing chunk
  counts, enforcing fail-closed engine SHA pins and wider ESLint coverage,
  and lazy-loading the editor, mindmap views, previews, and PDF export to cut
  the eager startup bundle roughly in half.
- **v2.16.2 (December 2026):** fixed an intermittent TipTap content-panel
  crash introduced by v2.16.1 lazy loading under Suspense by restoring eager
  editor/mindmap imports and the original vendor chunking; added defensive
  view-access guards around TipTap effects and removed the distracting
  persistent "Unsaved changes" status-bar message while keeping save/saved/
  failure indicators.

- **v2.16.3 (December 2026):** rebuilt `icon.icns` with the complete 10-size (16–1024 px)
  macOS icon family so Finder, Dock and the DMG render the refreshed TeacherPro icon sharply.
- **Version reset (`v2.16.6` → `v1.0.0`, 2026-12-18):** public GitHub releases
  were reset to `v1.0.0` for the first public release line. Pre-reset entries
  (`v2.16.x`) remain in [CHANGELOG.md](../CHANGELOG.md) and `release-notes/`
  for historical reference.

## Where to look instead

- Current user documentation: [README.md](../README.md)
- Current AI implementation status: [AI_V3_STATUS.md](./AI_V3_STATUS.md)
- Version-by-version changes: [CHANGELOG.md](../CHANGELOG.md)
- Per-release notes: [release-notes/](../release-notes/)
