# TeacherPro

<p align="center">
  <img src="public/icon.png" width="120" alt="TeacherPro icon">
</p>

TeacherPro is a local-first desktop app for planning lessons. It combines a lesson-plan editor, weekly calendar, mind maps, a bilingual English/German method bank and optional offline AI tools in one window. Everything is stored in a vault folder you choose on your own disk — no account, cloud or subscription.

Built with Tauri (Rust) and React. I made it for my own teaching work and use it daily; it is shared here in case it is useful to someone else.

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC_BY--NC--SA_4.0-blue.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![CI](https://github.com/Panolix/TeacherPro/actions/workflows/ci.yml/badge.svg)](https://github.com/Panolix/TeacherPro/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-blue.svg)

**[Download the latest release](https://github.com/Panolix/TeacherPro/releases/latest)**

## Screenshots

<table align="center">
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/01-weekly-planner.webp" alt="TeacherPro weekly planner with English and History folders and materials expanded in the sidebar" width="100%"><br>
      <b>Weekly planner</b><br>
      <sub>Lessons grouped by day and colour-coded by subject, with drag-to-reschedule, quick add and bulk trash. The explorer shows lesson folders and materials.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/02-lesson-editor.webp" alt="TeacherPro lesson plan editor with expanded sidebar folders, a pedagogy table and an inserted material link" width="100%"><br>
      <b>Lesson plan editor</b><br>
      <sub>Print-matched lesson sheet with Class, Period, Room, Planned For and Subject metadata, an editable Topic title, pedagogy tables and material links.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/03-method-picker.webp" alt="Method suggestions popup opened by typing a slash in a lesson table cell" width="100%"><br>
      <b>Method picker &amp; pedagogy table</b><br>
      <sub>Type <code>/</code> in a lesson-table body cell for column-aware suggestions across 101 bilingual phases, methods and social forms.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/04-mindmap.webp" alt="Weimar Republic mind map with oval, pill, square and rounded nodes, coloured lines and arrowheads" width="100%"><br>
      <b>Mind maps</b><br>
      <sub>Infinite canvas with node shapes, coloured nodes and lines, smooth, curved, step or straight connections, arrowheads, draggable reconnection and linked material files.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/05-mindmap-line-menu.webp" alt="Line context menu showing line style previews, line path, arrows and the line colour palette" width="100%"><br>
      <b>Line styling menu</b><br>
      <sub>Right-click any connection to change its colour, path style, stroke or arrows, or apply the colour to this line or all lines leaving the node.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/06-mindmap-node-menu.webp" alt="Node context menu with shape and colour choices" width="100%"><br>
      <b>Node shapes and colours</b><br>
      <sub>Switch nodes between rounded, pill, square and oval shapes and pick from the node colour palette or a custom colour.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/07-ai-chat.webp" alt="TeacherPro lesson plan editor with the local AI Chat side panel open" width="100%"><br>
      <b>AI Chat panel</b><br>
      <sub>Ask questions about the current lesson plan, switch knowledge bases, toggle reasoning, launch the lesson generator or start from one-click prompts.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/08-ai-models.webp" alt="AI Features settings dialog listing local AI models with download buttons" width="100%"><br>
      <b>Local AI models</b><br>
      <sub>Download and manage GGUF chat and rewrite/translate models inside the app. Everything runs locally, and no AI features are enabled by default.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/09-method-bank.webp" alt="Method Bank side panel with Phase, Method and Social filters and a list of teaching entries" width="100%"><br>
      <b>Method bank panel</b><br>
      <sub>Filter across phases, methods and social forms in lesson-table column order, read full descriptions and insert directly into your lesson table.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/10-pdf-preview.webp" alt="Lesson Plan PDF Preview dialog showing a print-matched lesson table with a material link" width="100%"><br>
      <b>PDF preview</b><br>
      <sub>Preview the lesson sheet and print or save it as a PDF straight into the vault&#39;s <code>Exports</code> folder.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/11-material-menu.webp" alt="Material file context menu in the sidebar with Preview, Open in Default App, Reveal in Finder, Insert at Cursor, Rename and Move to Trash" width="100%"><br>
      <b>Material context menu</b><br>
      <sub>Right-click a material for preview, opening it in the default app, revealing it in the file manager, inserting it at the cursor, renaming or moving it to trash.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/12-material-in-table.webp" alt="Lesson table with an inserted material link and its context menu offering Preview, Open in Default App, Reveal in Finder and Remove Link" width="100%"><br>
      <b>Materials in lesson tables</b><br>
      <sub>Insert a material with <i>Insert at Cursor</i>, double-click it, or drag it into the lesson table; it becomes a clickable material link with its own context menu.</sub>
    </td>
  </tr>
</table>

## Features

- **Vault-based storage.** Lessons and mind maps are plain JSON files in a folder you pick; TeacherPro creates `Lesson Plans`, `Mindmaps`, `Materials`, `Exports` and `Trash` automatically, keeps materials in place, and mirrors UI settings inside the vault. Avoid editing the same vault from two machines at once, as simultaneous autosaves are not merged.
- **Lesson plans.** Rich-text editor on a print-matched A4 landscape sheet with headings, lists, checklists, tables and pedagogy columns (time, phase, activity, social form, media), metadata (Class, Period, Room, Planned For, Subject, Topic), autosave with rolling backups and 50–200% zoom.
- **Method bank and `/` picker.** 101 bilingual entries (23 phases, 65 methods, 13 social forms) in English and German, searchable in the side panel with filters and list ordered to match the lesson-table columns, and insertable into lesson tables with column-aware suggestions.
- **Planning and notes.** Weekly calendar with colour-coded subjects, drag-to-reschedule, quick lesson creation and bulk trash; every lesson has a notes drawer that saves with it and is excluded from PDF exports unless added to the lesson.
- **Mind maps.** Node canvas with eight connection handles per node, multiple connections and draggable endpoint reconnection; node shapes (rounded, pill, square, oval) and custom colours with contrast-aware text; per-line colours, path styles (smooth, curved, step, straight), solid/dashed/dotted strokes and optional arrowheads, with an option to colour all lines leaving a node at once; undo/redo, multi-select copy/paste and material files dragged from the sidebar as linked preview nodes.
- **Materials, search and previews.** Unified vault explorer and search, recents, in-app preview for PDFs, images and text/code files, context menus to insert materials at the cursor in lessons or as linked preview nodes in mind maps, and a restorable trash with configurable auto-clear.
- **Print and PDF.** Native print dialog or preview modal, with PDF export into the vault's `Exports` folder.
- **Optional local AI.** Downloads GGUF chat and rewrite/translate models after SHA-256 verification, manages its own llama-server runtime, and supports per-subject knowledge bases with cited answers, selected-text rewrite/translate, lesson-draft generation and a speed benchmark. Nothing AI-related is enabled by default.

## Installation

Installers are available on the [Releases](https://github.com/Panolix/TeacherPro/releases/latest) page:

| Platform | Installer |
| --- | --- |
| Windows x64 | `TeacherPro-<version>-windows-x64-setup.exe` — per-user Inno Setup wizard; includes the WebView2 offline runtime |
| macOS (Apple Silicon) | `TeacherPro-<version>-macos-arm64.dmg` |
| Linux x64 (Debian/Ubuntu) | `TeacherPro-<version>-linux-amd64.deb` |

On Linux, install the package with:

```bash
sudo apt install ./TeacherPro-<version>-linux-amd64.deb
```

> **Unsigned builds.** Windows SmartScreen may warn about an unknown publisher; choose **More info → Run anyway** if you downloaded the installer from this repository. On macOS, if Gatekeeper reports the app as damaged, move `TeacherPro.app` to `/Applications` and run `xattr -cr /Applications/TeacherPro.app`, then open it normally.

### System requirements and local data

- **Core app:** Windows 10/11 (x64), macOS on **Apple Silicon** (arm64 only; Intel Macs are not supported), or Debian/Ubuntu Linux (x64). Lightweight — runs fine on any modern machine.
- **Optional local AI:** disabled by default. Chat/draft GGUF models range from ~2 GB to ~23 GB on disk; allow 8–32+ GB RAM/unified memory depending on the model tier you pick (Settings → AI recommends models for your hardware).
- **Local data:** lessons, mind maps, exports and trash live in the vault folder you choose. App settings and downloaded AI/embedding models live in the standard OS app-data folder (`com.pano.teacherpro`).

## PDF knowledge bases and OCR

Download a knowledge-base embedding model under **Settings → AI**, then use
**Databases → Scan & Import**. TeacherPro reads the existing PDF text layer
first. It can recover image-only pages, scanned pages with short digital
footers, and failed extraction pages. All processing stays local. Ordinary
digital PDFs and processed Lore exports work without OCR tools.

The Databases screen shows the available renderer and lets you choose an OCR
engine for the scan or separately in **Review OCR**. Selecting another engine
does not reset the index or change the embedding, reranking or chat models.

- **RapidOCR · PP-OCRv6 Medium** is the default for new scans and OCR reviews
  when the bundled models are available. It runs the same RapidAI small detector and
  multilingual medium recognizer on macOS, Windows and Linux. The app uses
  native Rust and ONNX Runtime. Release installers include both models
  (about 83 MiB before compression); no Python environment or model download
  is needed on first use.
- **Tesseract** uses a local installation. Both German and English language
  data ship with TeacherPro. An existing bilingual installation takes precedence.
  macOS also offers Apple Vision when Tesseract is unavailable.
- **Automatic** is selected if the bundled models are absent. It uses bilingual
  Tesseract when installed, with PP-OCRv6 as a
  second attempt if Tesseract fails or returns no text. On a clean installation
  without Tesseract, it uses PP-OCRv6. Apple Vision is the last fallback on Mac.
  Choose PP-OCRv6 explicitly for the same recognition model on each computer.

PP-OCRv6 uses the CPU by default. To try hardware acceleration, set the
environment variable `TEACHERPRO_OCR_ACCELERATION=1` before launching the app
on macOS (Core ML) or Windows (DirectML). This setting only affects OCR.
Unsupported operators may still run on CPU. Compare results and memory on your
own hardware before enabling it for long imports.

PDFium is used for knowledge-base OCR and page review. Lesson attachments,
material previews and mind maps still display the original PDF in the system
webview. OCR does not change those previews or rewrite archived files.

**No separate PDF renderer is required.** TeacherPro can render rotated pages,
multiple scan tiles and overlays locally at 300 DPI. TeacherPro includes PDFium
on macOS arm64, Windows x64 and Linux x64. If PDFium is unavailable or cannot
open a document, TeacherPro can use installed Poppler or macOS PDFKit.
The built-in path processes one page at a time and passes
the bitmap directly to PP-OCRv6. The 64-megapixel page limit protects memory;
check the extraction report for pages that could not be rendered.

Optional system tools:

- **macOS:** `brew install tesseract poppler`.
- **Debian/Ubuntu:** `sudo apt install poppler-utils tesseract-ocr`.
- **Windows:** add the folders containing `pdftoppm.exe`, `pdfinfo.exe` or
  `tesseract.exe` to `PATH` if you want to use those tools.

Restart TeacherPro after installing external tools. Check **PDF extraction
details** after a scan for uncertain pages. The checks can spot encoding damage
and low recognition confidence, but can miss plausible spelling mistakes.

Use **Review OCR** beside an indexed PDF to compare its original text layer
with a fresh reading of a physical page or range (up to 300 pages per review).
Check names, numbers, columns and tables before selecting pages. The preview
does not write anything. Applying the selection replaces only those pages in
the search index, including their embeddings. The source PDF is never edited.
These corrections are index-only: a changed PDF, retry of an incomplete import,
explicit reprocessing or a model/index rebuild can replace them. Use the
one-time reprocessing checkbox for older imports **before** reviewing pages.

### Checking extraction quality locally

With the build prerequisites below and OCR available, `npm run verify:ocr`
creates temporary German/English scans from the shipped method bank and checks
reading order, table rows, a damaged hidden text layer, physical page numbers,
and unchanged PDF bytes. `cargo test --manifest-path src-tauri/Cargo.toml
replay_method_bank -- --nocapture` compares literal and fallback keyword
matching for 202 generated questions. These checks do not measure chat quality
or replace a benchmark on real classroom documents.

`npm run verify:ocr -- --compare` runs an optimized comparison on the same
five rendered pages for both engines: bilingual columns, a table, scattered
map labels, and tilted low-contrast German and English exercises. It requires
both sets of models and a system OCR engine. Timings include engine startup
and image decoding, and exclude PDF rendering and compilation. Set
`TEACHERPRO_TEST_OCR=rapid` or `system` for a single-engine `npm run verify:ocr`.
The release matrix additionally runs `cargo test --locked --manifest-path
src-tauri/Cargo.toml --lib pinned_ocr_model_smoke -- --ignored` on a fixed
image-only PDF with all external tools disabled.

## Build from source

Requires Node.js 20.19+, a recent stable Rust toolchain and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/Panolix/TeacherPro.git
cd TeacherPro
npm install
npm run fetch:engines   # downloads the pinned llama-server build (not committed)
npm run fetch:pdfium    # verifies and extracts the native renderer and notices
npm run fetch:ocr       # verifies or downloads the two pinned PP-OCRv6 files

npm run tauri dev       # development
npm run tauri build     # platform bundles in src-tauri/target/release/bundle/
```

The desktop build verifies the native PDFium library, its notices and both
OCR models locally before packaging. Build on the target OS and architecture
so the downloaded library matches the application.

The canonical Windows installer can be packaged locally with `npm run release:windows`.

## Contributing

Bug reports and pull requests are welcome. Please review [NOTICE](NOTICE) and [CLA.md](CLA.md) before opening a PR (outside contributions require agreeing to the CLA so commercial licensing remains possible).

Before submitting changes, run the same checks CI enforces:

```bash
npx tsc --noEmit
npm run lint
npm run verify:scrollbars && npm run verify:i18n && npm run verify:typography && npm run verify:capabilities
npm test
(cd src-tauri && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked)
```

## Documentation

- [Changelog](CHANGELOG.md) · [Latest release](https://github.com/Panolix/TeacherPro/releases/latest) · [All releases](https://github.com/Panolix/TeacherPro/releases)
- [AI implementation status](docs/AI_V3_STATUS.md) · [Historical notes](docs/HISTORY.md)
- [Third-party models and licenses](THIRD_PARTY_LICENSES.md)

## Third-party models

The OCR weights ship with the app. Chat, embedding and reranking weights are downloaded on demand from their official Hugging Face repositories under their respective licenses:

- Chat and draft models: GGUF builds (Qwen, Gemma, Ministral, …); each model's license is listed in the app's model catalog.
- Knowledge-base embedding models (all downloaded on demand; CPU-only for ONNX models, Apple Silicon Metal GPU for Qwen3-Embedding 0.6B):
  - **IBM Granite Embedding 311M Multilingual R2** (Apache 2.0); its tokenizer derives from the Gemma 3 tokenizer and is subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).
  - **BAAI BGE-M3** (`Xenova/bge-m3` ONNX conversion, MIT).
  - **Qwen3-Embedding 0.6B** (Apache 2.0, Q8_0 GGUF by Qwen).
- Reranker (optional): **BAAI BGE Reranker v2 M3** (`onnx-community/bge-reranker-v2-m3-ONNX`, Apache 2.0).
- Engine: [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT).

## License

TeacherPro is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) — see [LICENSE](LICENSE). It is source-available, not open source: you may use, modify and share it for non-commercial purposes with attribution to **Panagiotis Smponias**, a link back to this repository, a note of your changes and the same license. Commercial use requires a paid license — see [COMMERCIAL.md](COMMERCIAL.md). See [NOTICE](NOTICE) for attribution and trademark terms.

Made by Panagiotis Smponias · [@Panolix](https://github.com/Panolix) · [cityframe-photography.com](https://cityframe-photography.com)
