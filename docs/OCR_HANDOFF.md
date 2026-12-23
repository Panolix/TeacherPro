# TeacherPro OCR and knowledge-base handoff — 2026-12-23

## Start here

Work is local on `main` in `TeacherPro`. The last remote revision checked was
`1e92d7e` (version 1.3.0); nothing was pushed, tagged, published, or installed
system-wide. Run `git status -sb` and `git log --oneline 1e92d7e..HEAD` before
continuing. Preserve local commits. No user vault was modified.

**Goal:** reliable offline German and English knowledge-base import directly in
TeacherPro. Keep the same pinned PP-OCRv6 option on Mac, Windows and Linux.
Textbook-Scanner and Lore serve different jobs and can use different defaults.
Both sibling repos were read-only references. No change to TeacherPro's chat
models, embedding weights, reranker weights, PDF originals or lesson formats.

**Highest priority before release:** run the packaged Windows and Linux smoke
tests, then benchmark real worksheets with the embedder loaded. The Mac tests
below are controlled fixtures. Native PP-OCRv6 improved difficult scans but can
use several GiB of RAM. Keep the faster Tesseract option.

## What is implemented

| Commits | Changes |
| --- | --- |
| `68d946d`, `509ce6f`, `4b6027b` | Mind-map close awaits the actual write result; destructive resets require the exact approved Lore book list; oversized PDF exports tile on both axes. |
| `7f9166f`, `bf9b126`, `e0536e3` | Sparse OCR recovery, coverage and partial retries; small chat budgets; disambiguated citations. |
| `e46d3f5`, `c61ccf7`, `229c624` | Bundled DE/EN Tesseract data, word geometry, column/table ordering, table-aware chunks, conservative keyword fallback for questions. |
| `e95dcca`, `80d0b15`, `d8981b7` | Page-specific review and reindex, Apple PDFKit/Vision fallbacks, reproducible OCR replay. |
| `d53b374`, `99f5678`, `0363049`, `1983ab6` | Verified model fetch, license resources, shared ONNX environment, native inference, external-tool-free scan fallback, release smoke check and bilingual engine selectors. |

The tilt fix `8ef9a49` in `src-tauri/src/subject_db/rapid.rs` estimates a
common baseline from elongated regions before grouping rows. Keep it: otherwise
the skewed table test interleaves adjacent rows.

### Execution path

1. **Settings → Databases**: `src/components/SubjectDbManager.tsx` and
   `OcrEngineSelect.tsx` send `ocrMode` (`auto`, `rapid`, `system`) on scan.
   Choice is local to the mounted panel. `OcrReview.tsx` allows a separate
   preview choice and clears the old selection when changing engines.
2. `src-tauri/src/subject_db/mod.rs` creates one lazily initialized `OcrRun`
   per scan. `pdf.rs` keeps successful PDF text, reports suspect encodings,
   and targets missing/sparse scanned pages. Full rendering uses Poppler at
   300 DPI, or PDFKit on macOS. Without a renderer, `embedded_scan` handles
   simple upright single-image pages. Complex pages still need a renderer.
3. Automatic mode prefers installed Tesseract, retries empty/error results
   with PP-OCRv6 when present, and uses PP-OCRv6 first without Tesseract.
   Vision is a Mac fallback. Select `RapidOCR · PP-OCRv6 Medium` explicitly
   when comparing platforms. The Rust implementation uses the same model
   files as Textbook-Scanner, with its own preprocessing, region extraction,
   and CTC decoder. It does not run the Python RapidOCR package.
4. `pdf_layout.rs` restores row order and distinguishes prose columns from
   short table cells. `chunk.rs` preserves physical pages, repeats headers
   on long delimited tables and retains the existing 1000/150 prose defaults.
   `store_sqlite.rs` retries an empty precise keyword search with meaningful
   question terms, still requiring AND matches. The dense-only floor stays on.
5. **Review OCR** is available for indexed PDFs. `review.rs` previews up to
   300 pages, checks the PDF fingerprint, embeds selected pages only and uses
   `replace_reviewed_pages` in a transaction. Unselected vectors and keywords
   remain intact. Corrections live in the index. A full recheck, automatic
   retry of a partial import, changed source or index rebuild can replace them.
   Reprocess older imports before making manual corrections. Do not bump
   `CHUNKER_VERSION` casually: it resets the whole index, including Lore rows.

## Build and verify

From the `TeacherPro` root, with the prerequisites in `README.md`:

```sh
npm ci
npm run fetch:engines
npm run fetch:ocr
npm test
npx tsc --noEmit
npm run lint
npm run verify:i18n
npm run verify:capabilities
npm run verify:scrollbars
npm run verify:typography
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib pinned_ocr_model_smoke -- --ignored
npm run verify:ocr
TEACHERPRO_TEST_OCR=rapid npm run verify:ocr
TEACHERPRO_TEST_EMBEDDED=1 TEACHERPRO_TEST_OCR=rapid npm run verify:ocr
npm run verify:ocr -- --compare
TEACHERPRO_OCR_ACCELERATION=1 npm run verify:ocr -- --compare
cargo test --locked --manifest-path src-tauri/Cargo.toml replay_method_bank -- --nocapture
```

Environment prefixes above use POSIX syntax; in PowerShell use e.g.
`$env:TEACHERPRO_TEST_OCR='rapid'` and remove it after the test. The model
smoke test uses the committed `src-tauri/tests/fixtures/ocr-bilingual.pdf` and
requires no renderer. The replay script uses PDFKit or `pdftoppm` to *generate*
the fixture, even when the test itself disables renderers. Compare builds use
the release profile; the first compile can take several minutes.

The two `.onnx` files are ignored by Git. `scripts/fetch-ocr.mjs` downloads
86,559,578 bytes in total, verifying the hashes in
`src-tauri/resources/rapidocr/models.json`. Never use the sibling project's
absolute paths in shipped code. The release matrix fetches and checks the models
before packaging. Verify both `.onnx` files, `models.json`, `tessdata` and the
licenses inside installed artifacts too. See `THIRD_PARTY_LICENSES.md` for the
Apache-2.0 model sources, ONNX Runtime MIT license and third-party notices.
Poppler and Tesseract executables remain external. No new Cargo package versions
were added: `ort` and `image` were already locked through `fastembed`.

## Evidence and limitations

- Mac arm64: 209 frontend tests and 132 normal Rust tests passed. Three
  separate OCR checks are intentionally ignored by ordinary `cargo test`.
  TypeScript, ESLint, Clippy, translation parity and frontend compilation passed.
- The mixed PDF replay checks 1,176 reference characters, source byte equality,
  a damaged hidden layer, a page-number-only layer, columns and a table.
  Tesseract and PP-OCRv6 both reached zero normalized character edits in testing.
- Five generated pages (2,402 characters): bilingual columns, table, scattered
  labels, light and tilted DE/EN exercises. Both engines reached zero edits.
  Discard the early 39-error Tesseract run: release tests initially used only
  English. The harness now checks for `deu+eng` in comparisons with Tesseract.
- In one optimized Mac run before the final ordering fix, those five images
  took 2.22 s with bilingual Tesseract, 11.10 s with PP-OCRv6 CPU and 11.01 s
  with Core ML enabled. `/usr/bin/time -l` reported roughly 5.45 GiB peak RSS
  for the CPU comparison and 2.12 GiB with Core ML. These are whole test-process
  peaks, not model sizes. Tesseract runs in a separate process. Times varied
  across runs; keep acceleration opt-in. The tests did not load a chat model.
- Harder variant: resize those same images to 993 × 1403 grayscale, rotate
  −4.5° with bicubic interpolation on white, Gaussian blur radius 0.55, JPEG
  quality 50, then decode to PNG. Use the same reference strings. In the
  controlled replay, Tesseract had 57 edits, PP-OCRv6 had 80 before correcting
  tilt and 3 afterwards. The table alone improved from 77 to 0. The remaining
  errors were German substitutions. This extra degradation was a separate
  experiment, not part of the default `--compare` generator.
- Generated method-bank questions: literal keyword search missed the question
  prefixes; fallback got the intended first result for 82/101 German and 97/101
  English queries. These are keyword-only results, not end-to-end RAG scores.
- The private 260-page history textbook, worksheets and 28 labeled questions
  referenced by `release-notes/RELEASE_NOTES_v1.2.0.md` are absent from Git.
  Real-document MRR@10, Hit@1, Recall@5 and answer quality remain unverified.

## Next engineering checks

1. Run the smoke test on Windows x64 and Linux x64 and verify the release
   artifact after installation. Exercise both renderer-present and renderer-free
   paths. Only Mac execution has been verified locally.
2. Measure peak memory with actual embeddings and a loaded chat model. Run CPU
   first, then opt-in Core ML or DirectML, using identical PDFs. Registration
   alone does not prove all operators ran on a GPU. Do not reduce source DPI,
   recognition resolution, or silently truncate inputs to improve speed.
3. On a disposable vault copy, try cancellation, missing models, a changed PDF
   between review and apply, repeated scans and manual corrections. Compare
   the original bytes, unaffected page rows, citations, and exact approved text.
4. Keep engine choice independent across apps. Useful references:
   `Textbook-Scanner/src/textbook_scanner/models.json`, `ocr_layout.py`,
   `Lore/sidecar/lore_extract/main.py`, `Lore/docs/OCR_TUNING.md` and
   `Lore/crates/lore-core/src/db/query_helpers.rs`.
