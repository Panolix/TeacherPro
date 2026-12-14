# TeacherPro v2.14.8

A packaging, licensing, and documentation release that establishes the canonical installer and release standard. There are no changes to lesson editing, vault format, or AI behavior in this release, and existing vaults, settings, downloaded models, and engine packs remain compatible.

## Changed

- **Single Windows installer format:** Windows releases now ship one per-user NSIS `.exe` named `TeacherPro-<version>-windows-x64-setup.exe`, with a matching `SHA256SUMS.txt` checksum file. MSI packages are no longer built, so duplicate per-machine/per-user installations cannot occur.
- **Installer and upgrade polish:** the installer uses publisher `Panagiotis Smponias`, displays the project license before installation, creates a `TeacherPro` Start Menu folder containing the app and an Uninstall shortcut (desktop shortcut remains optional), and closes running `TeacherPro.exe` and `llama-server.exe` processes before installing or upgrading.
- **Legacy upgrade compatibility:** existing `<=2.14.7` installs using the old `pano` publisher are detected and migrated cleanly. Legacy per-user data under `com.pano.temp-app` is preserved by copying `teacherpro-settings.json` into `com.pano.teacherpro` before the old folder is removed; legacy registry keys and Start Menu shortcuts are cleaned up.
- **License and metadata bundle:** `LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `THIRD_PARTY_LICENSES.md`, the bundled font license, and the pinned llama.cpp MIT license are included with the app and installer. Project metadata and `©` notices are now consistent across the source manifests and installer.
- **Release automation:** release workflows build Windows NSIS installers only, normalize the Windows asset name, and upload `SHA256SUMS.txt`.
- **Documentation:** corrected README feature, platform, unsigned-installer, and release instructions; refreshed `docs/AI_V3_STATUS.md`; replaced superseded historical design/audit documents with a concise `docs/HISTORY.md`.

## Notes

- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the SHA-256 hash of the `.exe` against `SHA256SUMS.txt`.
- Linux builds remain based on Ubuntu 24.04 for compatibility with newer Ubuntu releases providing WebKitGTK 4.1.

## Downloads

- **Windows (x64):** `TeacherPro-2.14.8-windows-x64-setup.exe`
- **Checksums:** `SHA256SUMS.txt`
