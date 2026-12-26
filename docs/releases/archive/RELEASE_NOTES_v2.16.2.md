# TeacherPro v2.16.2

A small regression-fix and UX patch for v2.16.1. It fixes the intermittent content-panel crash when opening lessons or mindmaps, restores instant in-app view switching, and removes the distracting "Unsaved changes" message from the bottom status bar. Existing vaults, saved mindmaps, settings, downloaded models, and engine packs remain compatible.

## Fixed

- **Lesson/mindmap crash:** fixed `The content panel crashed` with `[tiptap error]: The editor view is not available. Cannot access view['dom']. The editor may not be mounted yet.` when navigating to lessons or mindmaps. The v2.16.1 lazy-loaded editor/mindmap views were rolled back to eager imports and the original vendor chunking, restoring instant view switches and avoiding the TipTap Suspense mount race.
- **Defensive editor guards:** slash-menu refresh and native editor drag/drop listener setup now tolerate a temporarily unavailable TipTap view during mount/unmount instead of throwing into the content ErrorBoundary.
- **Status bar polish:** removed the persistent amber “Unsaved changes” indicator from the bottom bar. The spinner while saving, `Saved HH:mm`, and `Save failed` alert still show when relevant.
- **Refreshed app icon:** updated the application icon set (`public/icon.png` and the macOS/Windows/Linux bundle icons) with the cleaned-up artwork.

## Notes

- This release intentionally favors instant in-app navigation over the smaller startup bundle from v2.16.1; the editor, mindmap view, and PDF/export libraries are loaded eagerly again.
- No vault or file schema migration is required.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.

## Downloads

- **Windows (x64):** `TeacherPro-2.16.2-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.16.2_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.16.2_amd64.deb`, `TeacherPro-2.16.2-1.x86_64.rpm`, `TeacherPro_2.16.2_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
