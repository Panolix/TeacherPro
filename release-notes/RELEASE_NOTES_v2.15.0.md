# TeacherPro v2.15.0

A mindmap usability release. Nodes now have more attachment points and can be connected to the same node multiple times at different points, making curriculum maps and relationship diagrams easier to build. Existing vaults, saved mindmaps, settings, downloaded models, and engine packs remain compatible.

## Highlights

- **Eight attachment points per node:** every mindmap node now has the original top, right, bottom, and left handles plus four corner handles (`top-left`, `top-right`, `bottom-right`, `bottom-left`). Existing saved edges keep their handle ids and continue to render.
- **Connect any handle to any handle:** mindmap connections now use loose connection mode, so you can drag from or to any handle instead of only bottom/right → top/left.
- **Multiple connections between the same nodes:** you can connect the same pair of nodes several times using different attachment points. Exact duplicates and the same physical connection in reverse are still ignored.

## Notes

- No vault or mindmap file schema migration is required; existing `.json` mindmaps remain compatible.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.

## Downloads

- **Windows (x64):** `TeacherPro-2.15.0-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.15.0_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.15.0_amd64.deb`, `TeacherPro-2.15.0-1.x86_64.rpm`, `TeacherPro_2.15.0_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
