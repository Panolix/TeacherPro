# TeacherPro v1.1.4

TeacherPro is a local-first desktop app for planning lessons. This release makes knowledge-base embedding models explicit, improves retrieval on real textbooks and exercise sheets, adds Lore book import, and upgrades the mind map and build stack.

## Highlights

- **Three knowledge-base embedding models in Settings → AI** — all downloaded on demand, never bundled, with download progress, cancel/resume, remove and selection:
  - **Light · IBM Granite Embedding 311M R2** (int8 ONNX, 768-dim, ~348 MB) — fastest and strongest measured on the 260-page German history textbook.
  - **Balanced · BAAI BGE-M3** (int8 ONNX, 1024-dim, 8K context, ~587 MB) — same CPU speed class; best measured on English/German exercise sheets and cross-lingual searches.
  - **Quality · Qwen3-Embedding 0.6B** (Q8 GGUF, 1024-dim, 32K context, ~651 MB) — uses the official Qwen3 query instruction; runs on the Apple Silicon GPU via Metal on macOS (about as fast as Granite in our test), CPU-only on Windows/Linux (~7× slower to index).
- **No automatic embedding downloads.** Importing or querying a knowledge base no longer starts a download behind your back. Databases shows the selected model, links to AI settings, and waits until the model is installed.
- **Better retrieval on real materials.**
  - Chunks increased from 500/100 to 1000/150 characters; dense MRR@10 on the history textbook rose from 0.78 to 0.95.
  - ONNX indexing groups chunks by token length before batching (~19% faster embedding with no measured quality loss).
  - Hybrid search now fuses dense results with precise AND-only FTS5 matches, removing OR-fallback noise (textbook MRR 0.90 → 0.97; exercise-sheet MRR stays at dense level).
  - Existing databases re-index once on the next Scan & Import.
- **Lore book import.** Databases → Import Lore book imports a processed Lore folder (`book.json` + `chunks.jsonl`/`units.jsonl`) into a topic, splits oversized units, and re-embeds them with the selected TeacherPro model. Imported books appear as virtual documents with page citations and survive Scan & Import.
- **Mind map upgraded to React Flow 13** with the new changeset API and forced dark mode; fit-view padding preserved.
- **Dependency refresh.** fastembed 8, reqwest 0.13, sha2 0.11, whatlang 0.18, TypeScript 7.1 + TypeScript 6 alias for ESLint, Vite 8.4, `@vitejs/plugin-react` 6.3, html-to-image 2.2.4, jsdom 29.1. The ureq 3 migration remains deferred.

## Benchmarks (22 queries each)

| Model | History textbook (German, 260 pp) MRR@10 | Exercise sheets (EN/DE, cross-lingual) MRR@10 | Indexing speed |
| --- | --- | --- | --- |
| Granite 311M R2 (Light) | 0.947 | 0.932 | ~2 min / textbook (CPU) |
| BGE-M3 (Balanced) | 0.841 | 0.955 | ~2 min / textbook (CPU) |
| Qwen3-Embedding 0.6B (Quality) | 0.858 | 0.955 | ~15 min textbook on CPU; Metal on Apple Silicon ~6× faster on chunks |

The optional BGE Reranker v2 M3 stays opt-in; it is CPU-only and untouched except for the fastembed 8 CPU-device fix.

## Installers

- Windows x64: `TeacherPro-1.1.4-windows-x64-setup.exe`
- macOS (Apple Silicon): `TeacherPro_1.1.4_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.1.4_amd64.deb`

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper may ask for confirmation on first launch. See the README for platform notes.
