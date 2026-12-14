# TeacherPro v2.16.0

A mindmap editing release. Selected nodes can now be copied, cut, and pasted with keyboard shortcuts or the context menu, and multi-selection works naturally with the existing selection highlight. Existing vaults, saved mindmaps, settings, downloaded models, and engine packs remain compatible.

## Highlights

- **Copy, cut, and paste nodes:** select one or more mindmap nodes and use `Ctrl/Cmd+C`, `Ctrl/Cmd+X`, and `Ctrl/Cmd+V`. Pasting creates fresh node and edge IDs, offsets the copies, remaps edges between copied nodes, and selects the newly pasted nodes. Repeated pastes cascade so copies do not stack directly on top of each other.
- **Selection shortcuts:** `Ctrl/Cmd+A` selects all nodes on the canvas, and `Delete` / `Backspace` remove the currently selected nodes.
- **Multi-select:** use `Ctrl/Cmd+click` to toggle individual nodes or `Shift+drag` to marquee-select several nodes.
- **Context menu actions:** right-clicking a node offers Copy and Cut; Paste appears when the mindmap clipboard has content; right-clicking the pane offers Paste and Select All Nodes.
- **Preserves internal connections:** copying a group of connected nodes carries over the edges whose endpoints are both in the selection, while connections to unselected nodes are left untouched.

## Notes

- No vault or mindmap file schema migration is required; existing `.json` mindmaps remain compatible.
- The mindmap clipboard is session-scoped, so copied nodes can be pasted into the same mindmap or another mindmap during the same app session.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.

## Downloads

- **Windows (x64):** `TeacherPro-2.16.0-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.16.0_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.16.0_amd64.deb`, `TeacherPro-2.16.0-1.x86_64.rpm`, `TeacherPro_2.16.0_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
