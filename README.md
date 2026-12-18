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
      <img src="docs/screenshots/screenshot1.webp" alt="Weekly planner" width="100%"><br>
      <b>Weekly planner</b><br>
      <sub>Lessons grouped by day and colour-coded by subject, with drag-to-reschedule, quick add and bulk trash.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot3.webp" alt="Lesson plan editor" width="100%"><br>
      <b>Lesson plan editor</b><br>
      <sub>Print-matched lesson sheet with Class, Period, Room, Planned For and Subject metadata plus an editable Topic title.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot4.webp" alt="Pedagogy table and slash menu" width="100%"><br>
      <b>Method picker &amp; pedagogy table</b><br>
      <sub>Type <code>/</code> in a lesson-table body cell for column-aware suggestions across 101 bilingual phases, social forms and methods.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot2.webp" alt="Mindmap" width="100%"><br>
      <b>Mind maps</b><br>
      <sub>Infinite canvas for curriculum maps, with multiple connections between nodes, custom colours, undo/redo and linked material files from the sidebar.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot6.webp" alt="Method bank side panel" width="200"><br>
      <b>Method bank panel</b><br>
      <sub>Filter across phases, social forms and methods, read full descriptions, and insert directly into your lesson table.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot7.webp" alt="AI Chat side panel" width="200"><br>
      <b>AI Chat panel</b><br>
      <sub>Switch knowledge bases, toggle reasoning, launch the lesson generator, or start from one-click prompts.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot8.webp" alt="AI Lesson Draft generator window" width="100%"><br>
      <b>AI lesson generator</b><br>
      <sub>Generate a structured lesson draft from a topic, target class, duration, focus notes and an attached subject knowledge base.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot5.webp" alt="Local AI settings and model catalog" width="100%"><br>
      <b>Local AI catalog in Settings</b><br>
      <sub>Download GGUF models directly, check VRAM fit and translation quality badges, and switch models without leaving the app.</sub>
    </td>
  </tr>
</table>

## Features

- **Vault-based storage.** Lessons and mind maps are plain JSON files in a folder you pick; TeacherPro creates `Lesson Plans`, `Mindmaps`, `Materials`, `Exports` and `Trash` automatically, keeps materials in place, and mirrors UI settings inside the vault. Avoid editing the same vault from two machines at once, as simultaneous autosaves are not merged.
- **Lesson plans.** Rich-text editor on a print-matched A4 landscape sheet with headings, lists, checklists, tables and pedagogy columns (time, phase, activity, social form, media), metadata (Class, Period, Room, Planned For, Subject, Topic), autosave with rolling backups and 50–200% zoom.
- **Method bank and `/` picker.** 101 bilingual entries (23 phases, 13 social forms, 65 methods) in English and German, searchable in the side panel and insertable into lesson tables with column-aware suggestions.
- **Planning and notes.** Weekly calendar with colour-coded subjects, drag-to-reschedule, quick lesson creation and bulk trash; every lesson has a notes drawer that saves with it and is excluded from PDF exports unless added to the lesson.
- **Mind maps.** Node canvas with eight connection handles per node, multiple connections, custom colours with contrast-aware text, undo/redo, multi-select copy/paste and material files dragged from the sidebar as linked preview nodes.
- **Materials, search and previews.** Unified vault explorer and search, recents, in-app preview for PDFs, images and text/code files, and a restorable trash with configurable auto-clear.
- **Print and PDF.** Native print dialog or preview modal, with PDF export into the vault's `Exports` folder.
- **Optional local AI.** Downloads GGUF chat and rewrite/translate models after SHA-256 verification, manages its own llama-server runtime, and supports per-subject knowledge bases with cited answers, selected-text rewrite/translate, lesson-draft generation and a speed benchmark. Nothing AI-related is enabled by default.

## Installation

Installers are available on the [Releases](https://github.com/Panolix/TeacherPro/releases/latest) page:

| Platform | Installer |
| --- | --- |
| Windows x64 | `TeacherPro-<version>-windows-x64-setup.exe` — per-user NSIS installer |
| macOS (Apple Silicon) | `TeacherPro_<version>_aarch64.dmg` |
| Linux x64 (Debian/Ubuntu) | `TeacherPro_<version>_amd64.deb` |

On Linux, install the package with:

```bash
sudo apt install ./TeacherPro_<version>_amd64.deb
```

> **Unsigned builds.** Windows SmartScreen may warn about an unknown publisher; choose **More info → Run anyway** if you downloaded the installer from this repository. On macOS, if Gatekeeper reports the app as damaged, move `TeacherPro.app` to `/Applications` and run `xattr -cr /Applications/TeacherPro.app`, then open it normally.

## Build from source

Requires Node.js 20.19+, a recent stable Rust toolchain and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/Panolix/TeacherPro.git
cd TeacherPro
npm install
npm run fetch:engines   # downloads the pinned llama-server build (not committed)

npm run tauri dev       # development
npm run tauri build     # platform bundles in src-tauri/target/release/bundle/
```

The canonical Windows installer can be packaged locally with `npm run release:windows`.

## Documentation

- [Changelog](CHANGELOG.md) · [Release notes for v1.0.0](release-notes/RELEASE_NOTES_v1.0.0.md) · [all releases](https://github.com/Panolix/TeacherPro/releases)
- [AI implementation status](docs/AI_V3_STATUS.md) · [Historical notes](docs/HISTORY.md)
- [Third-party models and licenses](THIRD_PARTY_LICENSES.md)

## Third-party models

Model weights are not bundled with the app. They are downloaded at runtime from their official Hugging Face repositories under their respective licenses:

- Chat and draft models: GGUF builds (Qwen, Gemma, Ministral, …); each model's license is listed in the app's model catalog.
- Embedding: **IBM Granite Embedding 311M Multilingual R2** (Apache 2.0); its tokenizer derives from the Gemma 3 tokenizer and is subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).
- Reranker (optional): **BAAI BGE Reranker v2 M3** (`onnx-community/bge-reranker-v2-m3-ONNX`, Apache 2.0).
- Engine: [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT).

## License

TeacherPro is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) — see [LICENSE](LICENSE). It is source-available, not open source: you may use, modify and share it for non-commercial purposes with attribution to **Panagiotis Smponias**, a link back to this repository, a note of your changes and the same license. Commercial use requires a paid license — see [COMMERCIAL.md](COMMERCIAL.md). See [NOTICE](NOTICE) for attribution and trademark terms.

Made by Panagiotis Smponias · [@Panolix](https://github.com/Panolix) · [cityframe-photography.com](https://cityframe-photography.com)
