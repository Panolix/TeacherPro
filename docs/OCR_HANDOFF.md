# TeacherPro OCR and knowledge-base handoff — 2026-12-23

## Start here

This handoff covers the changes since `1e92d7e` (version 1.3.0) for the
TeacherPro 1.4.0 release. Check `git status -sb`, `git log --oneline
1e92d7e..HEAD` and the Release workflow for current build and publication
status. No user vault was modified during local verification.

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
   and targets missing/sparse scanned pages. Use bundled PDFium at 300 DPI,
   with Poppler and macOS PDFKit available as fallbacks. Render one page at a time
   on the bundled path and pass RGB pixels directly to PP-OCRv6. Keep the
   restricted `embedded_scan` recovery for simple upright single-image pages.
3. The default is PP-OCRv6 Medium when bundled models are available, including
   when a caller omits the engine. Review starts with the scan selection.
   If the assets are absent, the initial selection is Automatic. Users can
   also choose Automatic explicitly. It prefers installed Tesseract, retries empty/error results
   with PP-OCRv6 when present, and uses PP-OCRv6 first without Tesseract.
   Vision is a Mac fallback. The Rust implementation uses the same model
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
npm run fetch:pdfium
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
TEACHERPRO_TEST_OCR=auto npm run verify:ocr
TEACHERPRO_TEST_OCR=rapid npm run verify:ocr
TEACHERPRO_TEST_BUNDLED=1 npm run verify:ocr
TEACHERPRO_TEST_EMBEDDED=1 TEACHERPRO_TEST_OCR=rapid npm run verify:ocr
npm run verify:ocr -- --compare
TEACHERPRO_OCR_ACCELERATION=1 npm run verify:ocr -- --compare
cargo test --locked --manifest-path src-tauri/Cargo.toml replay_method_bank -- --nocapture
```

Environment prefixes above use POSIX syntax; in PowerShell use e.g.
`$env:TEACHERPRO_TEST_OCR='rapid'` and remove it after the test. The model
smoke test uses the committed `src-tauri/tests/fixtures/ocr-bilingual.pdf` and
requires no external renderer. The replay script uses PDFKit or `pdftoppm` to
*generate* the fixture, even when the test itself forces the built-in renderer
or direct image extraction. Compare builds use
the release profile; the first compile can take several minutes.

The two `.onnx` files are ignored by Git. `scripts/fetch-ocr.mjs` downloads
86,559,578 bytes in total, verifying the hashes in
`src-tauri/resources/rapidocr/models.json`. Never use the sibling project's
absolute paths in shipped code. The release matrix fetches and checks the models
before packaging. Verify both `.onnx` files, `models.json`, `tessdata` and the
licenses inside installed artifacts too. See `THIRD_PARTY_LICENSES.md` for the
Apache-2.0 model sources, ONNX Runtime MIT license and third-party notices.
Poppler and Tesseract executables remain optional external tools. Run
`python3 scripts/generate_third_party_notices.py` after dependency changes.

## Evidence and limitations

- Mac arm64: 210 frontend tests and 138 normal Rust tests passed. Four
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

## Follow-up checks — 2026-12-23 (local changes after 7eaf38c)

- The Windows and Linux release jobs now install their packages on the runner
  and run `node scripts/verify-installed-ocr.mjs <installed-resources-dir>`.
  It compares PDFium, both models, manifests, tessdata, licenses and notices
  with build inputs. The Rust smoke test asserts the resolved directories,
  compares exact bilingual output using PDFium and the system renderer and checks the
  original bytes. This uses the test binary with installed assets; launch the
  installed GUI separately to verify executable dependencies and discovery.
  On macOS a temporary resource copy passed and removing the detector caused
  verification to fail. Windows and Linux results are still pending.
- `TEACHERPRO_TEST_OCR=rapid TEACHERPRO_TEST_GRANITE=/path/to/granite-311m-r2 npm run verify:ocr`
  runs the mixed PDF replay in release mode. It opens the installed Granite
  files read-only, warms the model before OCR and embeds all resulting chunks
  while OCR is resident. Start chat separately for a combined measurement.
- Mac arm64, 16 GiB: the bundled llama-server held Gemma 4 E4B Q4_0 idle
  with one 4096-token context. Two fresh test processes used the same generated
  four-page PDF, CPU first, then `TEACHERPRO_OCR_ACCELERATION=1`. Both produced
  four 768-dimensional vectors and 0/1176 normalized character edits.

  | OCR setting | Wall time | Test peak RSS | Sampled test + chat peak RSS |
  | --- | ---: | ---: | ---: |
  | CPU | 13.45 s | 4.99 GiB | 9.29 GiB |
  | Core ML enabled | 9.98 s | 3.03 GiB | 7.28 GiB |

  `/usr/bin/time -l` covered the test binary, including embedding and review.
  The combined column sums simultaneous `ps` RSS samples about 200 ms apart;
  it can miss spikes, count shared pages twice and omit accelerator allocations.
  One run each, no active chat generation or private worksheets. Keep the
  provider opt-in.
- Disposable SQLite vault tests cover a PDF changed before apply and during
  embedding, cancellation, exact bilingual correction and citation fields,
  two unchanged incremental imports, source bytes and unaffected page vectors.
  These tests inject deterministic vectors. The smoke test also cancels on the
  final embedded page. Explicit Rapid mode reports missing models even if no
  system languages are installed. No chunker version or archival changes.

## Real PDF checks and default engine

To test a local PDF without indexing it, set `TEACHERPRO_TEST_PDF` to an
absolute path. `TEACHERPRO_RENDER_ALL=1` renders each page with the bundled
renderer, reports nearly white pages and skips OCR. For OCR, optionally set
`TEACHERPRO_REVIEW_PAGES=1,2` to force OCR
previews even for digital pages and `TEACHERPRO_COMPARE_SYSTEM=1` to compare
the system engine. Run:

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib local_pdf_replay -- --ignored --nocapture
```

The check verifies the source fingerprint and reports coverage, chunks and
aggregate counts. Keep the documents, page renders and extracted text private.

- A local 260-page German history book (520,858,014 bytes) already had a text
  layer on every page. Normal extraction targeted five sparse pages and added
  OCR text on one. Four were marked for review (physical pages 110, 134, 158,
  202). No extraction or OCR failures. The existing minimum chunk length
  yielded 989 chunks across 259 pages; only page 110 (a short chapter title)
  produced no chunk. This was extraction and chunking only.
- Separate previews on nine complex pages revealed interleaving of prose,
  sidebars and tables. PP-OCRv6 now looks for persistent gaps between blocks
  of prose before grouping rows, and reads large, upright, clearly ruled grids
  cell by cell. The test on physical page 27 separated the two main columns
  from nine election-result rows. Dense map labels, chart legends and
  irregular timelines remain unreliable. Inspect proposals before applying.
- Four German, bilingual and English worksheets (seven pages) contained
  1,400 alphabetic word occurrences in their existing text layers. PP-OCRv6
  matched 1,382 and bilingual Tesseract matched 1,338. This is case-insensitive
  multiset overlap: it ignores word order, extra words, numbers and punctuation.
  It is not a transcription accuracy score. The bilingual grammar table was
  separately checked for five cells per row across both pages, including
  wrapped content and empty cells.
- These changes affect new OCR output. Ordinary scans still retain usable
  digital layers, and unchanged indexed PDFs are skipped. Use Review OCR for
  a page that has poor existing text. No automatic index rebuild is needed.

## Bundled renderer comparison (Mac arm64)

`npm run fetch:pdfium` extracts the native PDFium 8216 library and upstream
notices from a pinned wheel at build time. The archive and binary are verified
independently. The Rust loader checks the binary against the compiled digest
and only loads from app resources. No Python installation or runtime download
is involved. Keep the renderer pin current and re-run the tests when updating.
The Tauri build runs `node scripts/verify-ocr-assets.mjs` before packaging to
reject missing notices or invalid PDFium and PP-OCRv6 binaries. On Mac arm64
the local `.app` passed `codesign --verify --deep --strict` and the installed
resource smoke test. This checks the ad-hoc signature and exercises the packaged
assets through the Rust test binary; it does not imply notarization or a GUI test.
Previewing attachments, lessons and mind maps uses the platform webview as before.

At 300 DPI with the same PP-OCRv6 recognizer, these were case-insensitive
word occurrence matches against the existing text layers, using the method
above. The private sources and intermediate page images are not part of Git.

| Renderer | 7 worksheet pages / 1,400 | 9 textbook pages / 3,632 |
| --- | ---: | ---: |
| PDFium 8216 | 1,382 | 3,326 |
| macOS PDFKit | 1,382 | 3,321 |
| PDF Oxide 0.3.78 rendering feature | 1,377 | 3,326 |

PDFium tied the best count in both sets. All three retained the five-column
grammar table and nine election rows. The comparison used PDFium via a
temporary Python harness; the app uses the same binary via `pdfium-render`.
Both PDFium and PDF Oxide rendered all 260 textbook pages without an empty
raster. In a Mac arm64 release-profile test, TeacherPro rendered the book
with PDFium at 300 DPI in 15.57 s (2,411,251,864 pixels, no nearly white
pages). That full-book check did not run recognition on all 260 pages.
PDF Oxide remains the digital text extractor. The built-in renderer is
independent so it can recover some documents the extractor cannot open.

An additional fixture used two images per page and PDF rotations of 0°, 90°,
180° and 270°, plus a crop showing only one image. Rendering respected the PDF
orientation, but sideways text defeated recognition. On weak readings from a
rotated page, the PP-OCRv6 path now tries the inverse of the PDF rotation once
and keeps it only when confidence and text coverage justify the change. The
five-page replay recovered text on every page. A separate test checks exact
bilingual output for each rotation. This does not auto-orient an arbitrary
sideways photograph without PDF rotation metadata.

With PDFium the textbook replay kept 989 chunks across 259 pages. It marked
pages 8, 110, 134, 158 and 202 for review and retained their digital text;
the older PDFKit run supplemented page 8. Recheck these sparse title pages
before accepting any proposed substitutions. Do not extrapolate the word
overlap figures to diagram interpretation, tabular accuracy or retrieval.

## Next engineering checks

1. Run the smoke test on Windows x64 and Linux x64 and verify the release
   artifact after installation. Exercise both bundled and system rendering
   paths. Only Mac execution has been verified locally.
2. Repeat the memory check on real worksheets and on Windows. Run CPU
   first, then opt-in Core ML or DirectML, using identical PDFs. Registration
   alone does not prove all operators ran on a GPU. Do not reduce source DPI,
   recognition resolution, or silently truncate inputs to improve speed.
3. In the installed GUI on a disposable vault copy, try cancellation, missing models, a changed PDF
   between review and apply, repeated scans and manual corrections. Compare
   the original bytes, unaffected page rows, citations, and exact approved text.
4. Keep engine choice independent across apps. Useful references:
   `Textbook-Scanner/src/textbook_scanner/models.json`, `ocr_layout.py`,
   `Lore/sidecar/lore_extract/main.py`, `Lore/docs/OCR_TUNING.md` and
   `Lore/crates/lore-core/src/db/query_helpers.rs`.
