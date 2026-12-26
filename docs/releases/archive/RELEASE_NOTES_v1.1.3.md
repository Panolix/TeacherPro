# TeacherPro v1.1.3

TeacherPro is a local-first desktop app for planning lessons. This release removes the superseded Qwen3.6 model and refreshes the project's dependencies.

## Highlights

- **Qwen3.6 removed.** Qwen4 35B A3B replaces Qwen3.6 35B A3B in the same 35B-A3B class with lower RAM requirements. If you still have the old Qwen3.6 GGUF, the Qwen4 card in Settings shows it as a legacy file you can remove.
- **Dependency updates.** Updated Tiptap to 3.35.3, Tauri CLI to 2.13.1, lucide-react to 1.95.0, zustand to 5.1.1, ESLint to 10.17.0, typescript-eslint to 8.77.0, tokio to 1.55.0 and zip to 9.10.0, plus compatible transitive updates.
- **Small RAM Qwen3.5 models kept.** Benchmark checks showed Gemma 4 E2B/E4B/12B are complementary rather than strictly better than Qwen3.5 2B/4B/9B, so the lower-RAM Qwen options remain available.

## Installers

- Windows x64: `TeacherPro-1.1.3-windows-x64-setup.exe`
- macOS (Apple Silicon): `TeacherPro_1.1.3_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.1.3_amd64.deb`

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper may ask for confirmation on first launch. See the README for platform notes.
