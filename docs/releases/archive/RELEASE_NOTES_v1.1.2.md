# TeacherPro v1.1.2

TeacherPro is a local-first desktop app for planning lessons. This release cleans up the local AI model list and adds an easier-to-run Qwen4 entry with Apple Silicon-friendly loading.

## Highlights

- **AI model list ordering.** The AI Features model list and both model-routing dropdowns now pin the model recommended for this computer first, then order Lite → Balanced → Pro → XL → Workstation → EU with smaller files first inside each tier. Tier labels are capitalised.
- **Qwen4 35B A3B (XL).** Added the new Qwen4-35B-A3B MoE model as a compact single-file 23.3 GB IQ2 GGUF (`Qwen4-35B-A3B-AD-IQ2-NoMTP.gguf`) instead of the 36 GB full Q4 build. It supports thinking and 64K context, and targets 16 GB RAM / 12 GB VRAM machines.
- **Lazy PLE streaming on Apple Silicon.** Qwen4's 20B n-gram table is streamed from SSD on demand (`--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU`) instead of residing in unified memory or Metal VRAM. Metal GPU offload, Flash Attention (`-fa on`) and Q8 KV cache stay enabled, and context budgeting no longer counts the lazy table as resident memory.
- **Verified catalog.** All 15 catalog entries and MTP sidecars were checked against Hugging Face sizes and SHA-256 hashes on 2026-12-22.

## Installers

- Windows x64: `TeacherPro-1.1.2-windows-x64-setup.exe`
- macOS (Apple Silicon): `TeacherPro_1.1.2_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.1.2_amd64.deb`

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper may ask for confirmation on first launch. See the README for platform notes.
