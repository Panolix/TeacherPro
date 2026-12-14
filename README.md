# TeacherPro

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC_BY--NC--SA_4.0-blue.svg)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![CI](https://github.com/Panolix/TeacherPro/actions/workflows/ci.yml/badge.svg)](https://github.com/Panolix/TeacherPro/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-blue.svg)

TeacherPro is a desktop app for planning lessons. It combines a lesson-plan
editor, a weekly calendar, note-taking, a bilingual method bank, mindmaps, and
optional local AI tools in one window, keeping everything in a folder you choose
on your own disk — no account, no cloud, no subscription.

It's built with Tauri (Rust) and React, and the interface is available in
English and German. I made it for my own teaching work and use it daily; it's
shared here in case it's useful to someone else.

<p align="center">
  <img src="public/icon.png" width="150" alt="TeacherPro">
</p>

## Screenshots

<table align="center">
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot1.webp" alt="Weekly planner" width="100%"><br>
      <b>Weekly planner</b><br>
      <sub>Lessons grouped by day, colour-coded by subject. Drag to reschedule or reorder, or select several and move them to the trash.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot3.webp" alt="Lesson plan editor" width="100%"><br>
      <b>Lesson plan editor</b><br>
      <sub>Print-matched lesson sheet with Class, Period, Room, Planned For, and Subject metadata plus an editable Topic title.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot4.webp" alt="Pedagogy table and slash menu" width="100%"><br>
      <b>Method picker &amp; pedagogy table</b><br>
      <sub>Type <code>/</code> inside any lesson-table body cell for column-aware suggestions across 101 bilingual phases, social forms, and methods.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/screenshot2.webp" alt="Mindmap" width="100%"><br>
      <b>Mindmaps</b><br>
      <sub>Infinite canvas for curriculum maps. Nodes have eight attachment points and support multiple connections between the same pair, custom colours, undo/redo, and linked material files from the sidebar.</sub>
    </td>
  </tr>
</table>

## How it works

Everything lives in a **vault** — a normal folder you pick on first launch.
TeacherPro creates `Lesson Plans`, `Mindmaps`, `Materials`, `Exports`, and
`Trash` subfolders automatically. Lessons and mindmaps are plain JSON files,
materials stay where you put them, and UI settings are mirrored to
`.teacherpro/ui-settings.backup.json` inside the vault so preferences survive
moving between devices. Because it's all plain files, you can back the vault up,
sync it with Dropbox/ownCloud, or put it on a USB stick. Avoid editing the same
vault from two machines at the same time: the app has no merge or conflict
detection, and simultaneous autosaves can overwrite each other.

## What's included

**Lessons.** A rich-text TipTap editor on a print-matched A4 landscape sheet
with headings, lists, checklists, quotes, links, tables, alignment, subscript/superscript,
text/underline colours, multicolor highlights, and a dozen bundled fonts (plus
system fonts) so documents look consistent across machines. The metadata header
tracks **Class**, **Period**, **Room**, **Planned For** (with a calendar picker),
and **Subject** (backed by up to 4 custom colour-coded subjects in Settings, or
free text), followed by an editable **Topic** line used as the lesson title
throughout the app and for naming new placeholder drafts. Lesson tables come with
pedagogy columns (time, phase, activity, social form, media) with configurable
default rows (`1–12`), custom table sizing, and a right-click table menu
(insert/delete rows or columns, merge/split cells, header toggles). Lessons
autosave with rolling backup snapshots (`.bak-1`/`.bak-2`), live save-state status,
and fit-to-width or manual zoom controls (`50%–200%`) in the status bar.

**Notes.** Every lesson has a dedicated notes drawer that saves with it, is
included in search, and stays out of PDF exports unless you add it to the lesson
itself.

**Method bank & `/` quick picker.** Ships with a unified bilingual set of **101
entries** (23 phases, 13 social forms, 65 methods) in English and German. Filter
by type or search in the side panel, double-click an entry, press Enter, or use
the Insert button to add it to a lesson table row, or type `/` inside any
lesson-table body cell to get column-aware suggestions (`Time`, `Phase`,
`Method`, `Social Form`) with keyboard navigation.

<p align="center">
  <img src="docs/screenshots/screenshot6.webp" alt="Method bank side panel" width="220"><br>
  <sub><b>Method bank panel:</b> filter across phases, social forms, and methods, read full descriptions, and insert directly into your lesson table.</sub>
</p>

**Mindmaps.** A node-based canvas for mapping out units or topics. Nodes have
eight connection handles (four side centers and four corners) and support
multiple connections between the same pair at different points, preset and custom hex colour pickers with
automatic text-contrast adjustment, full undo/redo (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`),
multi-select with copy/cut/paste (`Ctrl/Cmd+A`, `Ctrl/Cmd+C`, `Ctrl/Cmd+X`,
`Ctrl/Cmd+V`), and material files can be dragged directly from the sidebar to
create linked material nodes that preview, open, or reveal on click.

**Calendar.** A week view of planned lessons grouped by day with colour-coded
subject badges, class/period/room/topic pills, custom per-day ordering,
drag-to-reschedule between days, quick `+ Add` lesson creation, and multi-select
bulk move to trash. Lessons can be duplicated from the Explorer context menu.

**Explorer, search, recents, and previews.** A unified folder tree shows lessons
and mindmaps together alongside a separate Materials tree. Files can be renamed,
duplicated, reordered inside folders, or dragged between folders. A dedicated
**Recents** panel tracks your last opened documents, and the **Search** panel
searches full lesson and mindmap content (with snippet previews); materials and
trash entries are matched by name and path. Clicking material links or sidebar items opens
a unified in-app preview modal for PDFs, images (including `.avif` and safe
in-app `.svg` viewing), and text/code files. Deleted items move to the vault's
`Trash` with original-folder restore tracking and configurable auto-clear retention.

**Printing and PDF.** Lessons and mindmaps print through the native print
dialog (`Ctrl/Cmd+P`) or a print preview modal, and export as PDF into an
`Exports` folder matching what's on screen, including table borders and colours.

**Shortcuts.**
- `Ctrl/Cmd+S` — save now
- `Ctrl/Cmd+P` — print / PDF print flow
- `Ctrl/Cmd+=` / `-` / `0` — zoom lesson paper in, out, or reset to Fit
- `Ctrl/Cmd+Z` / `Y` (`Shift+Z`) — undo / redo in editor & mindmaps
- `Ctrl/Cmd+B` / `I` / `U` — bold, italic, underline
- `Ctrl/Cmd+E` / `L` / `R` / `J` — text alignment
- `Ctrl/Cmd+K` — insert/edit link
- `Ctrl/Cmd+Shift+V` — paste as plain text
- `/` (inside lesson table body cells) — quick-insert time, phase, method, or social form
- `Esc` — close active popovers, side panels, and modals

## Local AI

AI is optional and runs entirely on your machine. TeacherPro starts its own
`llama-server` process lazily when needed and shuts it down with the app —
there is no Ollama install, no runtime to set up, and nothing sent to the
internet.

- **Models & hardware recommendations.** Models are downloaded in Settings →
  AI Features as GGUF files from Hugging Face and verified with SHA-256. The
  catalog spans `2B`–`35B A3B` models across Qwen (`3.5` / `3.6` / `3.8`),
  Gemma `4`, Ministral `3`, and GPT-OSS `20B`, with per-model capability and
  translation-quality badges.
  A hardware probe recommends a model for the detected GPU/RAM, and you can
  pick separate models for **Chat** and **Rewrite/Translate** plus context size,
  temperature, custom system prompt, thinking mode (model-aware), and target
  translation language.
- **Chat & inline editing.** Streams token by token (including collapsible
  reasoning blocks on thinking models), can be stopped mid-answer, and displays
  a live **context-budget bar** (`Lesson`, `History`, `RAG`, `System`, `User`,
  `Free`). Selected text in the editor can be rewritten (multiple tones) or
  translated via the toolbar or right-click menu.
- **Knowledge bases (Subject DBs).** Import PDFs into per-subject databases
  organized by subject, grade/class, and topic. They're chunked and embedded
  locally (**IBM Granite Embedding 311M Multilingual R2**, CPU) and stored in a
  single SQLite index per vault combining dense vector similarity with FTS keyword
  search (with an optional CPU **Enhanced RAG Reranker** powered by **BAAI BGE
  Reranker v2 M3** in Settings). Chat answers cite the source file and page
  number, and you can scope queries to a subject, grade, topic, or individual PDF.
- **Lesson drafts.** The sparkle button in the chat panel generates a structured
  lesson table from a topic, duration, and any attached knowledge-base scope.
- **CUDA (optional).** On NVIDIA machines a separate acceleration pack can be
  installed from Settings to run chat/draft inference on the GPU. Without it, the
  app uses the bundled Vulkan build (or Metal on macOS) and falls back cleanly if
  needed.
- **Benchmark.** Settings can measure prompt and decode speed (`tok/s`) for the
  selected model on demand.

AI settings live in Settings → AI Features. Nothing AI-related is enabled by
default, and disabling it leaves the rest of the app untouched.

<table align="center">
  <tr>
    <td align="center" width="28%" rowspan="2">
      <img src="docs/screenshots/screenshot7.webp" alt="AI Chat side panel" width="200"><br>
      <b>AI Chat panel</b><br>
      <sub>Switch knowledge bases, toggle reasoning, launch the lesson generator, or start from one-click prompts.</sub>
    </td>
    <td align="center" width="72%">
      <img src="docs/screenshots/screenshot8.webp" alt="AI Lesson Draft generator window" width="100%"><br>
      <b>AI lesson generator</b><br>
      <sub>Generate a structured lesson draft from a topic, target class, duration, focus notes, and an attached subject knowledge base.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="72%">
      <img src="docs/screenshots/screenshot5.webp" alt="Local AI settings and model catalog" width="100%"><br>
      <b>Local AI catalog in Settings</b><br>
      <sub>Download GGUF models directly, check VRAM fit and translation quality badges, and switch models without leaving the app.</sub>
    </td>
  </tr>
</table>

## Installation

Ready-to-run installers are on the
[Releases](https://github.com/Panolix/TeacherPro/releases) page. Asset
availability varies by release — check the assets list for that release before
downloading. Windows releases ship a per-user NSIS `.exe` installer; releases
that include macOS provide a `.dmg`, and releases that include Linux provide
`.deb`, `.rpm`, and `.AppImage` packages. Linux release builds use Ubuntu 24.04
as the compatibility baseline so they remain usable on newer Ubuntu releases
that provide WebKitGTK 4.1.

### Windows: SmartScreen warning

Windows installers are not code-signed, so SmartScreen may warn about an
unknown publisher. Download only from this repository's Releases page and
compare the installer's SHA-256 hash with the release's `SHA256SUMS.txt`.

### macOS: "App is damaged"

The macOS build is not signed with a paid Apple Developer certificate, so
Gatekeeper sometimes refuses to open it. If that happens:

1. Move `TeacherPro.app` from the `.dmg` into `/Applications`.
2. Open Terminal and run:

   ```bash
   xattr -cr /Applications/TeacherPro.app
   ```

3. Open the app normally.

Without signing there isn't a nicer workaround; the command only removes the
"downloaded from the internet" flag.

## Building from source

You need Node.js 20.19+ and a recent stable Rust toolchain. On Linux you also need
the usual Tauri system packages (webkit2gtk, gtk3, etc.) — see the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/Panolix/TeacherPro.git
cd TeacherPro
npm install

# Fetches the pinned llama-server build for your platform into
# src-tauri/resources/engines/ (required before building; not committed)
npm run fetch:engines

npm run tauri dev     # development with hot reload
npm run tauri build   # installer in src-tauri/target/release/bundle/
```

The engine pin lives in `scripts/engine-config.json`. To bump it, change the
pin there and regenerate the checksum with
`node scripts/fetch-engines.mjs --print-hashes <asset>`.

## Releases

Releases are tag-driven. Sync versions across manifests with
`npm run sync:version <X.Y.Z>`, write the notes in
`release-notes/RELEASE_NOTES_vX.Y.Z.md`, then push a matching annotated tag:

```bash
git tag -a vX.Y.Z -m "TeacherPro vX.Y.Z"
git push origin vX.Y.Z
```

The Release workflow builds the Windows, macOS and Linux installers and
attaches them to a draft release. The "Build Installers" workflow can rebuild
an existing version from the Actions tab.

To build and package the canonical Windows installer locally:

```bash
npm run release:windows
```

This builds the per-user NSIS installer only and writes
`release-assets/TeacherPro-<version>-windows-x64-setup.exe` together with
`release-assets/SHA256SUMS.txt` for uploading to a GitHub release. The
installer detects and migrates existing per-user installs from earlier
publisher keys, keeps a Start Menu folder with app and Uninstall shortcuts,
and does not produce an MSI so duplicate per-machine/per-user installs cannot
occur.

## Documentation

- [CHANGELOG.md](CHANGELOG.md) — version-by-version change history
- [release-notes/](release-notes/) — notes for every release
- [docs/AI_V3_STATUS.md](docs/AI_V3_STATUS.md) — current AI implementation status
- [docs/HISTORY.md](docs/HISTORY.md) — consolidated historical notes

## Third-party models

Model weights are not bundled with the app. They're downloaded at runtime from
their official Hugging Face repositories and stay under their respective
licenses.

- Chat and draft models: various GGUF builds (Qwen, Gemma, Ministral, …); each
  model's license is listed in the app's model catalog.
- Embedding: **IBM Granite Embedding 311M Multilingual R2** (Apache 2.0). Its
  tokenizer derives from the Gemma 3 tokenizer and is subject to the
  [Gemma Terms of Use](https://ai.google.dev/gemma/terms).
- Reranker (optional): **BAAI BGE Reranker v2 M3** (`onnx-community/bge-reranker-v2-m3-ONNX`, Apache 2.0).
- Engine: [llama.cpp](https://github.com/ggml-org/llama.cpp) (MIT).

See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for the details.

## License

TeacherPro is licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

**License text:** [human-readable summary](https://creativecommons.org/licenses/by-nc-sa/4.0/) · [full legal code](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode.en) · [SPDX entry](https://spdx.org/licenses/CC-BY-NC-SA-4.0.html) · [LICENSE](LICENSE)

**Source-available, not open source.** You may use, fork, modify and share it
for non-commercial purposes, provided you credit **Panagiotis Smponias**, link
back to this repository, state what you changed, and license your version
under the same terms.

**Commercial use requires a paid license** — see [COMMERCIAL.md](COMMERCIAL.md).
Attribution, share-alike and trademark terms: [NOTICE](NOTICE).
