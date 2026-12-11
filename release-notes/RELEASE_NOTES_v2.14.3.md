# TeacherPro v2.14.3

An internal architecture, UI consistency, and quality-of-life maintenance release: modularizes the largest store and view components into focused slices and hooks, unifies all preview dialogs and theme tokens, consolidates the Rust download/resume logic, updates TipTap dependencies, and fixes slash-menu keyboard scrolling.

## Changed

- **Store Slices (`src/store/`):** Split the monolithic store into focused Zustand slices (`uiSlice`, `aiSlice`, `vaultSlice`, `editorSlice`, `calendarSlice`, `types`, `helpers`) while keeping the public `useAppStore` API and exports unchanged.
- **Editor & Sidebar & Mindmap Modularity:** Extracted `LessonMetadataBar`, `CustomTableDialog`, `SlashMethodMenu`, `useEditorAiChat`, and `useEditorMethodAndDrop` into `src/components/editor/`; extracted `sidebarTreeSearch`, `useSidebarMouseDrag`, `SidebarRail`, `SidebarSearchPanel`, `SidebarRecentPanel`, and `SidebarTrashPanel` into `src/components/sidebar/`; and moved Mindmap color/layout helpers into `src/components/mindmap/mindmapUtils.tsx`.
- **Unified Preview Dialogs & v3 Tokens:** Consolidated `MaterialPreviewModal`, `LessonPdfPreviewModal`, `VaultItemPreviewModal`, `MindmapView` previews, and `MaterialLink` preview onto shared `PreviewDialog` / `FilePreviewBody` primitives (`src/components/ui/PreviewDialog.tsx`), and migrated legacy CSS tokens across `.tsx` components to `--tp-bg-*`, `--tp-b-*`, and `--tp-t-*`.
- **Rust Download Consolidation:** Extracted shared `.part` HTTP download, `416` range resume, and SHA-256 verification helpers into `src-tauri/src/ai/http_download.rs`, shared by `downloader.rs` and `embeddings.rs`.
- **Dependencies:** Updated 18 `@tiptap/*` packages from `3.32.0` to `3.35.1` (PR #14).

## Fixed

- **Slash-menu keyboard scrolling:** Pressing `ArrowDown` or `ArrowUp` inside the lesson table `/` suggestion menu (`SlashMethodMenu`) now scrolls the highlighted item into view instead of moving off-screen.
- **Vault move collision tracking:** `moveVaultPath` now checks that the source entry exists before moving and remaps `recents` using the resolved destination filename when a name collision produces a `-1` suffix.

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
