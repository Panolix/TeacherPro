# TeacherPro v1.2.2

Maintenance and code-organization release.

## Changed
- Split oversized modules (`src-tauri/src/lib.rs`, `src/index.css`, `src/components/SettingsModal.tsx`, `src/components/MindmapView.tsx`, `src/components/settings/AiTab.tsx`, and parts of `src/components/SidebarMinimal.tsx`) into smaller focused files without changing behavior or output.
- Consolidated shared accent-color and embedder-download-state helpers into `src/utils/colors.ts` and `src/utils/embedderModels.ts` (note: emerald/amber theme swatches now match their applied `#059669`/`#d97706` values).
- Consolidated cross-platform builds into `.github/workflows/release.yml` with `workflow_dispatch`, added `--locked` to cargo CI/release commands, and dropped unused mobile icons and stale docs.
- Updated `README.md`, `CHANGELOG.md`, `docs/HISTORY.md`, and `PULL_REQUEST_TEMPLATE.md`.

## Installers
- Windows x64: `TeacherPro-1.2.2-windows-x64-setup.exe`
- macOS Apple Silicon: `TeacherPro_1.2.2_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.2.2_amd64.deb`
