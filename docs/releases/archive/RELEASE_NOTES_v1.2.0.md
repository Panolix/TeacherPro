# TeacherPro v1.2.0

TeacherPro is a local-first desktop app for planning lessons. This release improves knowledge-base text extraction and citations, fixes a Windows CUDA engine crash, and polishes the AI model picker, chat header, mind-map menus, and bundled license notices.

## Highlights

- **Better PDF extraction (multi-column fix).** Digital PDFs are now extracted with `pdf_oxide` instead of `pdf-extract`, which silently dropped right-hand columns on worksheets and tables. Content such as the Metöken rights/duties column on German history worksheets is now indexed and cited correctly. Existing databases rebuild automatically once on the next **Scan & Import** (`chunker_version = chars-1000-150-v2`).
- **Large textbooks supported.** The PDF size limit is raised from 250 MB to **1 GiB**. The 260-page, 772 MB German history textbook now scans successfully: 1,154 chunks across the mixed test corpus in ~110 s with Granite or ~79 s with BGE-M3.
- **Cleaner retrieval and citations.** Per-model dense similarity floors drop weak semantic tail hits and let queries abstain when nothing relevant is found. AI Chat source chips now show only sources actually cited inline (with a fallback to all retrieved sources when the model gives no inline citation), and the English/German chat prompts ask for inline citations without a duplicate trailing "Sources" list.
- **Stable MTP inference.** `llama-server` with `draft-mtp` and more than one speculative draft token crashed with a CUDA illegal memory access and Windows `0xc0000409` after roughly 4.5k generated tokens. MTP is now capped to one draft token, verified stable through the full 8,192-token output budget and ~91 tok/s on Qwen3.8 27B.
- **AI model list and chat header polish.**
  - AI Models are grouped alphabetically by family (Gemma, GPT-OSS, Ministral, Qwen) and then by parameter count/size; the recommended model keeps its badge but is no longer forced to the top.
  - AI Chat now shows the resolved model actually in use (for example `Qwen3.8 27B`) instead of `Auto (v3)`.
- **Mind map menus.** Node shape buttons in the node context menu are now icon-only with hover tooltips, matching the line style/stroke/arrow controls.
- **Bundled license notices.** Installers now include `THIRD_PARTY_NOTICES.txt` with Rust/npm license metadata and texts, the full SIL OFL 1.1 font license, and updated third-party notices.

## Benchmarks (Windows, Ryzen 7800X3D, RTX 4090)

28 real-material questions across the German history textbook and English/German school worksheets (MRR@10, top-1 hit):

| Model | Full 1,154-chunk index | MRR@10 | Hit@1 | Recall@5 | Avg query |
| --- | ---: | ---: | ---: | ---: | ---: |
| Granite Embedding 311M R2 (default) | ~110 s | 0.838 | 78.6% | 92.9% | ~20 ms |
| BAAI BGE-M3 | ~79 s | 0.829 | 75.0% | 92.9% | ~26 ms |
| Qwen3-Embedding 0.6B | ~777 s (~13 min, CPU-only) | 0.813 | 71.4% | 89.3% | ~63 ms |

Qwen3-Embedding 0.6B had the strongest German textbook subsection score (0.840 vs Granite 0.817 / BGE-M3 0.807), but trailed on English and worksheet queries and is roughly 6–7x slower to index on CPU. Granite remains the best all-round default on Windows.

## Installers

- Windows x64: `TeacherPro-1.2.0-windows-x64-setup.exe`
- macOS (Apple Silicon): `TeacherPro_1.2.0_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.2.0_amd64.deb`

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper may ask for confirmation on first launch. See the README for platform notes.
