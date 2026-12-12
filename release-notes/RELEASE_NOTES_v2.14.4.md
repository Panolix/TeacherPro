# TeacherPro v2.14.4

A stability, code-quality, accessibility, and documentation polish release following v2.14.3: fixes the Windows file-overwrite edge case in verified AI downloads, hardens slash-menu accessibility and viewport positioning, decomposes the remaining large helper and hook modules, brings ESLint down to zero warnings with strict CI enforcement, adds component and slice test suites, and optimizes the repository screenshots.

## Fixed

- **Windows file replacement on verified downloads (`http_download.rs`):** `finalize_part_file` now removes an existing destination file on Windows before `std::fs::rename` so replacing or re-downloading a model or engine asset no longer fails with a Windows rename error, while preserving atomic overwrite on macOS and Linux.
- **`SlashMethodMenu` accessibility & viewport clamping:** Added `role="listbox"`, `role="option"`, and `aria-selected` to lesson-table `/` suggestion items (`SlashMethodMenu.tsx`), and clamped popover coordinates (`clampSlashMenuPosition`) against the viewport edges so `/` near the bottom or right edge of a table never clips off-screen.

## Changed

- **Modular helper & hook extraction:** Split `src/store/helpers.ts` into domain modules (`vaultFsHelpers.ts`, `lessonHelpers.ts`, `searchIndexHelpers.ts`, `settingsHelpers.ts`) with a barrel re-export, extracted pure table/drop logic from `useEditorMethodAndDrop.ts` into `methodDropHelpers.ts`, and extracted pure token/context/prompt/RAG formatting helpers from `useEditorAiChat.ts` into `aiChatHelpers.ts`.
- **Component & slice unit tests:** Added Vitest suites for `SlashMethodMenu` (`SlashMethodMenu.test.tsx`), `PreviewDialog` / `FilePreviewBody` (`PreviewDialog.test.tsx`), and individual Zustand reducers (`src/store/slices.test.ts`), alongside a Rust unit test covering existing-destination overwrite in `http_download.rs`.
- **Zero-warning TypeScript & ESLint baseline:** Resolved all 62 remaining ESLint warnings (`@typescript-eslint/no-explicit-any`, `react-hooks/exhaustive-deps`, `react-refresh/only-export-components`, and `no-empty`) and enforced `--max-warnings=0` in `npm run lint` and CI.
- **Documentation & screenshots:** Updated the README with native-resolution screenshots covering the weekly planner, lesson editor, pedagogy table/`/` picker, method bank panel, mindmaps, AI chat panel, AI lesson generator, and Local AI catalog, converted losslessly to WebP (~70% smaller).

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
