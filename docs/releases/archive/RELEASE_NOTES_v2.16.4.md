# TeacherPro v2.16.4

Maintenance and security release with fixes from a deep code audit and dependency refresh.

## Fixed

- **Lesson safety:** duplicate lesson ids no longer risk overwriting another file; autosave flushing during a first-save file rename now targets the renamed file.
- **Mindmaps:** overlapping saves can no longer roll back newer edits; opening a mindmap no longer shows a false unsaved state.
- **Subject databases:** destructive operations reject symlink/junction escapes inside `SubjectDBs`; scan read errors no longer prune valid index entries; zero-chunk documents no longer block re-import; short digital PDFs keep extracted text when OCR is unavailable.
- **Editor/UI:** external changes to the active lesson reload into a clean editor; tall mindmap PDF exports are no longer clipped; Cut only deletes after clipboard copy succeeds; zoom and mindmap shortcuts work with closed side panels; new lessons use a stable local-noon date and weekend dates clamp to Friday; trash actions on nested folder children no longer fail or restore to the wrong folder; Unix material names with colons restore correctly.
- **AI:** engine startup verifies the active model/context; cancel is honored during download hashing/finalization/extraction; unknown model ids report an error; chat history no longer duplicates the current message.
- **Build/CI:** release workflow input is passed safely via environment variables; macOS/Linux installer failures are no longer masked; macOS universal artifacts are uploaded from the correct path; version sync updates `Cargo.lock`; i18n verification checks placeholder parity; method-bank QA checklist updated.

## Dependencies

- Updated npm lockfile dependencies (`npm audit`: 0 vulnerabilities).
- Updated Rust crates including `serde`, `serde_json`, `rusqlite`/`libsqlite3-sys`, `zip` and Tauri patch releases (`cargo audit`: 0 vulnerabilities; only unmaintained transitive warnings without upstream fixes remain).

## Notes

- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.
