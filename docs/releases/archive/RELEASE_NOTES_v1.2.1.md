# TeacherPro v1.2.1

TeacherPro is a local-first desktop app for planning lessons. This patch fixes the Knowledge bases settings view for knowledge databases created by older TeacherPro releases.

## Highlights

- **Fixed Knowledge bases listing for older index files.** Opening **Settings → Wissensdatenbanken** could show `Failed to list imported Lore books: no such table: documents` when `SubjectDBs/index.db` was created by an older release whose schema predates the `documents` table. Read-only listings now skip the Lore-book query for such databases, so existing PDFs and chunk counts appear normally.
- **Automatic schema upgrade.** No manual migration is needed: the next **Scan & Import** (or Lore-book import) opens the database read-write and adds the missing `documents` table automatically. Note that the v1.2.0 chunker change (`chars-1000-150-v2`) still triggers a one-time re-index on the next scan.

## Installers

- Windows x64: `TeacherPro-1.2.1-windows-x64-setup.exe`
- macOS (Apple Silicon): `TeacherPro_1.2.1_aarch64.dmg`
- Linux x64 (Debian/Ubuntu): `TeacherPro_1.2.1_amd64.deb`

Builds are unsigned, so Windows SmartScreen and macOS Gatekeeper may ask for confirmation on first launch. See the README for platform notes.
