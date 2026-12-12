# TeacherPro v2.14.5

Adds an optional, CPU-only **Enhanced RAG Reranker** (`BAAI/bge-reranker-v2-m3`) for Knowledge Base search, keeping vault `SubjectDBs/index.db` files 100% compatible across all devices.

## Added

- **Optional Enhanced RAG Reranker (`Settings → AI Features → AI Runtime`):**
  - Opt-in toggle (`aiRagRerankEnabled`, off by default) to re-score retrieved Knowledge Base chunks using **BAAI BGE Reranker v2 M3** (`onnx-community/bge-reranker-v2-m3-ONNX`, int8 ONNX, Apache 2.0) in system RAM without using GPU VRAM or changing `index.db`.
  - When enabled, `subject_db_query` widens the pre-rerank hybrid dense + FTS5 candidate pool (`(top_k * 4).clamp(24, 64)`), fuses candidates via RRF, re-scores via `fastembed::TextRerank` on CPU, and returns the top-`top_k` passages (falling back cleanly to hybrid RRF if weights are unavailable offline).
  - Resumable, SHA-256-verified weight download (`model_int8.onnx` and tokenizer files) with inline download progress, cancel, and remove controls in Settings.
  - Wired into both Lesson AI Chat (`useEditorAiChat`) and the AI Lesson Generator (`DraftGeneratorDialog`).

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
