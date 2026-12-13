# TeacherPro v2.14.6

A maintenance release built from the post-v2.14.5 audit: PDF page margins and scanned-PDF OCR are fixed, keyword retrieval works for conversational questions again, reranker downloads/removal and material drag/drop are hardened, and date-only values are handled consistently.

## Fixed

- **PDF page margins:** multi-page exports now clip each page to the printable rectangle, so continuation pages keep the intended 5 mm top/bottom margins instead of painting a strip of the previous page into them. The image is still embedded once, and the 10-minute print cleanup timer is now cleared.
- **Scanned PDF OCR:** whitespace-only text layers no longer skip the OCR fallback. OCR now picks an installed Tesseract language (`deu+eng`, `deu`, or `eng`), handles non-UTF-8 temp paths, and shows the install guide when tools or language data are missing.
- **Knowledge-base keyword search:** FTS5 now runs the precise `AND` query first and only falls back to `OR` when it finds nothing, so conversational questions no longer return zero keyword hits while short exact queries stay precise.
- **Reranker downloads:** cancellation is stored as `cancelled`, not as an error. A job generation token prevents an exiting download thread from overwriting a newer download or a removal, and Remove now runs on the blocking pool instead of the UI thread.
- **Material drag/drop:** arbitrary plain text dropped on a mindmap is no longer treated as a Material path. Real internal drags still work through the custom MIME payload and the WKWebView `draggedMaterial` fallback.
- **Dates:** plain `YYYY-MM-DD` values are treated as local calendar dates in the editor, weekly planner, and vault preview. Invalid input still keeps the previous date during autosave instead of clearing it.
- **Lesson filenames:** reserved Windows device names with extensions (`CON.1`, `NUL.tar.gz`, `COM1.txt`) are escaped like `CON`.
- **AI text:** an unterminated `<think>` block is stripped from one-shot output instead of leaking reasoning into the editor, and fenced code blocks with non-letter info strings (for example `c++`) are unwrapped.
- **Chunk overlap:** overlapping chunks now start at a word boundary and never jump past characters that were not emitted into a chunk. This applies to newly indexed or changed PDFs.

## Changed

- Dense retrieval borrows vector blobs directly from SQLite instead of allocating a `Vec<u8>` per chunk, and PDF blob creation no longer boxes every byte into a JavaScript number array.
- Added regression coverage for PDF page/clip/image reuse, FTS `AND`/`OR` fallback, OCR text/language detection, date parsing, drag/drop payload gating, chunk boundaries, and reserved filenames.

## Notes

- Existing Subject DB documents keep their current chunk boundaries until they are re-indexed or their source PDF changes. Previously failed scanned PDFs may need a rescan.
- No database schema changes; existing vaults remain compatible.

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
