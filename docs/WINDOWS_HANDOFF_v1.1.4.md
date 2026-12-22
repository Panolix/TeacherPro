# Windows / NVIDIA handoff — TeacherPro v1.1.4

Use this checklist on the Windows machine with the NVIDIA GPU. It covers both the Windows-specific build checks and the regression checks for the v1.1.4 dependency upgrades.

- **Commit:** `614e943` (`main`, tag `v1.1.4`); handoff doc committed at `4a3d668`
- **Release workflow:** GitHub Actions run `51039212819` — **all builds succeeded** (Windows NSIS, macOS DMG, Linux `.deb`); release published 2026-12-22
- **Installer:** `TeacherPro-1.1.4-windows-x64-setup.exe` (~332 MB) at <https://github.com/Panolix/TeacherPro/releases/tag/v1.1.4> (unsigned, x64; SmartScreen may warn)
- **Source:** `git pull` on `main`, then `npm install`
- **Data folder on Windows:** `%APPDATA%\com.pano.teacherpro\`
  - `teacherpro-settings.json` (vault path + `uiSettings.aiRagEmbedderId`)
  - `emb-models\granite-311m-r2\`, `emb-models\bge-m3-int8\`, `emb-models\qwen3-embedding-0.6b-q8\`, `emb-models\bge-reranker-v2-m3\`

## 1. Install and startup

- [ ] Install the NSIS `.exe` and launch TeacherPro.
- [ ] Window opens, existing vault loads or can be opened, title bar and taskbar icons look right.
- [ ] Launching a second time focuses the existing window (single-instance plugin) instead of opening a second instance.
- [ ] Close and reopen: vault path, language, model routing and `aiRagEmbedderId` persist.

## 2. Knowledge-base models (Settings → AI → Knowledge-base Models)

Expected catalogue (newest first run):

| Tier | Model | File(s) downloaded | Approx. size |
| --- | --- | --- | --- |
| Light · fastest | IBM Granite Embedding 311M R2 | `model_quint8_avx2.onnx` + 4 tokenizer/config files | ~348 MB |
| Balanced | BAAI BGE-M3 | `model_int8.onnx` + 4 tokenizer/config files | ~587 MB |
| Quality · slowest | Qwen3-Embedding 0.6B | `Qwen3-Embedding-0.6B-Q8_0.gguf` + `tokenizer.json` | ~651 MB |

Checks:

- [ ] Fresh profile (or after removing `%APPDATA%\com.pano.teacherpro\emb-models`): no model is downloaded automatically, even after opening Settings, Databases, importing a PDF, or asking a knowledge-base query.
- [ ] The three cards show tier, approximate size, dimension, description, and the selected card has the accent border.
- [ ] Download Granite: progress bar + percent appear; other Download buttons are disabled while one download runs.
- [ ] Cancel a download mid-way (e.g. BGE-M3 or Qwen3): button returns to Download, `.part` file stays under `%APPDATA%\com.pano.teacherpro\emb-models\<subdir>\`; click Download again and confirm it **resumes** and completes.
- [ ] Click **Use model** on another downloaded model: selection moves, `aiRagEmbedderId` updates in `teacherpro-settings.json`, and the note says a re-index is needed.
- [ ] Remove a non-selected model with the trash button: its folder disappears; the selected model is unaffected.
- [ ] Remove the selected model: selection falls back to another downloaded model or clears; deleting a loaded model does not leave a locked file error (the ONNX session must be released before deletion on Windows).
- [ ] Kill the app during a download and relaunch: partial `.part` is kept and Resume works; no half file is treated as installed.
- [ ] Bad-network behavior (optional): pause/disable network mid-download; retry button should reappear with an error, not hang.

Expected file-set checks (all must exist before a model is marked downloaded):

- Granite: `model_quint8_avx2.onnx`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json`, `config.json`
- BGE-M3: `model_int8.onnx`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json`, `config.json`
- Qwen3-0.6B: `Qwen3-Embedding-0.6B-Q8_0.gguf`, `tokenizer.json`

## 3. Knowledge-base import, search and citations

- [ ] With no model downloaded, Databases shows an amber notice and links to AI settings; **Scan & Import is disabled** with an explanatory tooltip.
- [ ] Download + select Granite (or BGE-M3). Databases shows a green ready banner and **Scan & Import** enables.
- [ ] Copy a few small real PDFs into `<vault>\SubjectDBs\English\9\Grammar\` (including German filenames like `Livia-Übung.pdf`, `Lösungen.pdf`) and Scan & Import. Files become embedded with chunk counts.
- [ ] Verify the index is rebuilt once for the new chunker: `<vault>\SubjectDBs\index.db` `meta` contains `embedder_id` and `chunker_version = chars-1000-150-v1`. Use DB Browser for SQLite if useful:
  - expected: 1000-char target chunks with 150 overlap (not old ~500-char chunks).
- [ ] Ask AI chat questions against the knowledge base (with a local chat model running) and confirm citations point to the right file + page. Test both English and German questions against German/English exercise sheets.
- [ ] Switch from Granite to BGE-M3 via **Use model**, then run **Scan & Import** again: index resets and re-embeds under the new `embedder_id`; queries work again afterwards.
- [ ] Try a query while the DB is still indexed with the previous model (before re-import): should show a clear error/status, not garbage results or a crash.
- [ ] Pause/cancel a long Scan & Import: cancel is responsive between batches (ONNX batch 32).

## 4. Lore book import (Windows paths / non-ASCII)

- [ ] In Databases, click **Import Lore book** and pick a Lore book folder with `book.json` + `chunks.jsonl` (or newer `units.jsonl`).
- [ ] Preview title/unit count/pages appear; Subject/Grade/Topic/Source name are prefilled and editable. Try a path with spaces or umlauts.
- [ ] Import with Granite: result reports chunks imported; the target folder tree opens with a virtual `*.lore` entry marked embedded.
- [ ] The imported book is visible in the tree, survives a normal **Scan & Import** of other PDFs, and can be deleted with its trash button (removes DB rows; no physical PDF required).
- [ ] Verify long Lore units were split into ~1000-character chunks while preserving page numbers.

## 5. Mind map — React Flow 13 regression checks

This is the most behavior-sensitive upgrade (v12 → v13). Please click through:

- [ ] Open a mind map; nodes render in dark mode even if Windows is set to light theme (`forceColorMode="dark"`).
- [ ] Drag a node; position updates and persists after save/reopen.
- [ ] Select a node/edge; press Delete/Backspace; undo/redo works and history is pushed on delete.
- [ ] Connect handles by dragging between nodes; duplicate/self connections are still rejected.
- [ ] Drag an existing edge endpoint to reconnect it; edge styling (color, line style, arrows) is preserved.
- [ ] Right-click pane / node / edge: context menus open at the pointer; pane click closes them.
- [ ] Controls (zoom in/out/fit view) work; fit view has comfortable padding around the map.
- [ ] Open a mind map from the sidebar/preview modal: preview fit view has the same padding as before (`8.33%` equivalent of the old `0.2`).
- [ ] Export mind map as PNG still captures the full canvas (print/export CSS not broken by the new `@layer xyflow` styles).

## 6. NVIDIA / AI engine regression checks (reqwest 0.13 upgrade)

No AI engine/GPU backend code changed besides the `reqwest 0.13` dependency, so this is a smoke test:

- [ ] Settings → AI: existing NVIDIA GPU detection / CUDA pack card still appears correctly.
- [ ] Start a local chat model (with your usual NVIDIA/Vulkan/CUDA setup), send a chat message, cancel mid-generation, and send another.
- [ ] Draft Generator (structured output) works and respects knowledge-base scope.
- [ ] Selected-text rewrite/translate calls work.
- [ ] Benchmark chat model still reports TTFT / tok/s.
- [ ] If your model list has not changed, nothing should be re-downloaded.

## 7. Embedding acceleration on Windows / NVIDIA (expectations)

- **Granite and BGE-M3 (ONNX)** run on **CPU only** in this release. They are already fast: ~2 minutes for a 260-page book on Apple Silicon; expect similar CPU-class timing on a modern desktop CPU. ONNX Runtime's CoreML stall on macOS is why CPU is forced; Windows CPU execution is the same code path.
- **Qwen3-Embedding 0.6B (GGUF)** runs through fastembed's **candle CPU** backend on Windows. There is **no CUDA/DirectML acceleration wired in** for Qwen3 in this build, so indexing is slow (~7× Granite on CPU; a 260-page textbook can take ~15+ minutes). Use Granite or BGE-M3 for real Windows testing; test Qwen on a small folder if you want to verify download/load/embed/cancel.
- The Metal acceleration added in v1.1.4 is macOS-only (`#[cfg(target_os = "macos")]`) and should not compile or activate on Windows. If Windows shows a Metal-related compile error, that is a bug to report.
- Optional follow-up experiment (not required for this release): benchmark ONNX CPU vs DirectML on the NVIDIA GPU. DirectML would require adding the `directml` feature/ORT DirectML binaries and testing quantized int8 op support; it is not part of v1.1.4.

## 8. Developer commands on Windows

```powershell
npm install
npm test                 # 141 frontend tests
npx tsc --noEmit
npm run lint
npm run verify:i18n
npm run verify:typography
npm run verify:scrollbars
npm run verify:capabilities
npm run build

cd src-tauri
cargo test               # 102 Rust tests
cargo clippy --all-targets -- -D warnings
cd ..
npm run tauri dev        # dev window with devtools
# or: npm run tauri build
```

Run the installed app from PowerShell to see backend stderr (embedding init logs, etc.); the Start-menu shortcut shows the exact `.exe` path (typically under `%LOCALAPPDATA%\TeacherPro\` or `%LOCALAPPDATA%\Programs\TeacherPro\`):

```powershell
& "$env:LOCALAPPDATA\TeacherPro\TeacherPro.exe"
```

## 9. What to report back

Include the Windows version, whether CUDA/Vulkan was used, and for any failure:

- exact step, expected vs actual;
- full error toast/dialog text;
- relevant lines from the PowerShell console or WebView2 devtools console;
- for model download/remove issues: the folder listing under `%APPDATA%\com.pano.teacherpro\emb-models\`;
- for index issues: `SELECT key, value FROM meta;` and `SELECT doc_key, COUNT(*) FROM chunks GROUP BY doc_key;` from `<vault>\SubjectDBs\index.db`.

Known intentional differences from older builds:

- Embedding weights never download automatically on import/query; pick and download them in Settings → AI.
- Existing knowledge indexes re-index once on the first Scan & Import because of the 1000/150 chunker and `chunker_version`.
- OR-fallback FTS hits no longer contribute to RRF ranking; exact AND matches still do.
- `ureq` is still v2 in this release (v3 migration deferred).
