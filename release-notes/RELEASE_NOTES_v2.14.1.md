# TeacherPro v2.14.1

A maintenance and bug-fix release addressing issues identified in the full repository audit: modal/drawer layering, UI state and zoom fixes, keyboard and copy accessibility, AI Markdown rendering, and Rust SubjectDB / HTTP improvements.

## Fixed

- **Overlay Layering (Z-Index):** Standardized slide-in drawers (`--tp-z-drawer`), popovers (`--tp-z-popover`), modals (`--tp-z-modal`), and nested dialog menus (`--tp-z-dialog`) so Settings and Preview modals always render above open side panels (Notes, Method Bank, AI Chat).
- **Weekly View & Status Bar Zoom:**
  - Highlighted the Weekly View tab and Weekly Planner breadcrumb consistently when the calendar is shown as the default home view, and prevented the toggle from dropping active state when no document is open.
  - Step-zoom (`+`/`-`) in the status bar now starts from the actual computed Fit scale rather than jumping from `100%`, and `Escape` closes the zoom preset popover.
- **Previews, Modals & Accessibility:**
  - Added `.avif` support, a loading indicator, and dead-code cleanup in `MaterialPreviewModal`.
  - Switched backdrop-close handlers to `onMouseDown` across Settings, Mindmap material preview, and MaterialLink preview so dragging a text selection onto the backdrop does not close the modal.
  - Added `Escape` closing for `NotesPanel`, stacked `Escape` handling and `aria-describedby` in `Dialog`, real `disabled` states and `type="button"`/`aria-label` attributes on panel/preview buttons, and a `"Reload app"` fallback on sidebar/content `ErrorBoundary` crashes.
  - Allowed native right-click copy when static text is selected (such as AI chat responses or previews) while keeping browser context menus suppressed on UI chrome.
- **AI Chat & Context Bar:**
  - Fixed the `ChatContextBar` background utility syntax (`bg-[var(--tp-panel-muted)]/50`) and replaced raw segment keys (`lesson`, `history`, `free`) in tooltips with localized labels.
  - Cached the HTML-entity decoder element in `AiMarkdown` and added fenced code block (` ``` `) rendering.
- **Rust Backend & Data Safety:**
  - Standardized `chunk.rs` fallback language detection to ISO 639-3 (`"deu"`) and enabled the `+20`-character lookahead window in `find_split_char`.
  - Hardened `scan.rs` to log and skip individual unreadable entries, escaping/broken file symlinks, or non-UTF-8 PDF filenames instead of aborting the entire SubjectDB scan.
  - Added warning logging in `parseTrashManifest` when a corrupt trash manifest falls back to empty.

## Changed

- Reused shared `LazyLock` HTTP clients (`reqwest::Client` / `ureq::Agent`) across `src-tauri/src/ai/` instead of constructing new client instances per request.
- Promoted `react-hooks/rules-of-hooks` and `no-debugger` to `"error"` in `eslint.config.js`, removed unused `asset:` / `http://asset.localhost` CSP entries from `tauri.conf.json`, removed remaining `as any` escapes in `SidebarMinimal.tsx`, `store.ts`, `Editor.tsx`, and `pdfExport.ts`, and updated package author metadata in `Cargo.toml`.

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
