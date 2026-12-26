# TeacherPro v2.16.6

Llama.cpp engine refresh and macOS platform focus.

## Changed

- **llama.cpp engine updated:** bundled `llama-server` refreshed from `b12977` (v1.1.1) to `b13368` (the build pinned by llama.cpp v1.2.0). Updated the Windows x64 Vulkan, macOS Apple Silicon Metal, and Linux x64 Vulkan engine assets and the optional Windows CUDA 12.4 pack with fresh SHA-256 pins and sizes.
- **macOS builds now target Apple Silicon only:** dropped Intel (x86_64) macOS support and its separate engine variant, matching upstream (llama.cpp stopped publishing macOS x64 binaries after `b13082`). Release installers are now built for `aarch64-apple-darwin` (Apple Silicon `.dmg`) instead of a universal binary.

## Notes

- Windows installers are not code-signed, so SmartScreen may show an unknown-publisher warning. Download only from this repository's Releases page and verify the asset's SHA-256 hash against `SHA256SUMS.txt`.
- On macOS, if Gatekeeper reports the app as damaged, move `TeacherPro.app` to `/Applications` and run `xattr -cr /Applications/TeacherPro.app`, then open it normally.
