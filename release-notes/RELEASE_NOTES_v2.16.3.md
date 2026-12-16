# TeacherPro v2.16.3

Hotfix for the v2.16.2 app icon packaging on macOS.

## Fixed

- **macOS `.icns` bundle:** rebuilt `src-tauri/icons/icon.icns` with the complete 16–1024 px icon family (10 representations) using `iconutil`. The v2.16.2 `.icns` only exposed 16/32/128 px to macOS while its larger frames were unreadable JPEG-2000 chunks, which could make Finder, Dock and the DMG show a blurry or low-resolution icon. The refreshed cleaned-up TeacherPro artwork itself is unchanged.
- **Version:** synchronized to `2.16.3` across `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`.

## Notes

- All other v2.16.2 fixes (TipTap content-panel crash rollback, editor guards, status-bar polish) carry over unchanged.
- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.

## Downloads

- **Windows (x64):** `TeacherPro-2.16.3-windows-x64-setup.exe` (per-user NSIS installer)
- **macOS (universal):** `TeacherPro_2.16.3_universal.dmg`
- **Linux (x64, Ubuntu 24.04 baseline):** `TeacherPro_2.16.3_amd64.deb`, `TeacherPro-2.16.3-1.x86_64.rpm`, `TeacherPro_2.16.3_amd64.AppImage`
- **Checksums:** `SHA256SUMS.txt`
