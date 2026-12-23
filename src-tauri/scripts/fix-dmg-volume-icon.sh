#!/bin/bash
set -euo pipefail

DMG="${1:-}"
if [ -z "$DMG" ] || [ ! -f "$DMG" ]; then
  echo "Usage: $(basename "$0") <path/to/installer.dmg>" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VOLICON="$SCRIPT_DIR/../icons/icon.icns"
if [ ! -f "$VOLICON" ]; then
  echo "Volume icon not found: $VOLICON" >&2
  exit 1
fi

if codesign -dv "$DMG" >/dev/null 2>&1 && [ "${ALLOW_SIGNED_DMG:-0}" != "1" ]; then
  echo "Refusing to modify signed DMG: $DMG" >&2
  echo "Set ALLOW_SIGNED_DMG=1 to override (this invalidates the DMG signature)." >&2
  exit 1
fi

WORK_DIR="$(mktemp -d)"
MOUNT_DIR="$WORK_DIR/mnt"
RW_DMG="$WORK_DIR/rw.dmg"
FIXED_DMG="$WORK_DIR/fixed.dmg"
mkdir -p "$MOUNT_DIR"

cleanup() {
  hdiutil detach "$MOUNT_DIR" >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

if ! command -v SetFile >/dev/null 2>&1 || ! command -v GetFileInfo >/dev/null 2>&1; then
  echo "SetFile/GetFileInfo are required to set and verify the DMG volume icon" >&2
  exit 1
fi

hdiutil convert "$DMG" -format UDRW -ov -o "$RW_DMG" >/dev/null
hdiutil attach "$RW_DMG" -readwrite -noverify -noautoopen -nobrowse -mountpoint "$MOUNT_DIR" >/dev/null

cp "$VOLICON" "$MOUNT_DIR/.VolumeIcon.icns"
SetFile -c icnC "$MOUNT_DIR/.VolumeIcon.icns"
SetFile -a C "$MOUNT_DIR"
sync

hdiutil detach "$MOUNT_DIR" >/dev/null
hdiutil convert "$RW_DMG" -format UDZO -imagekey zlib-level=9 -o "$FIXED_DMG" >/dev/null
mv "$FIXED_DMG" "$DMG"

VERIFY_DIR="$WORK_DIR/verify"
mkdir -p "$VERIFY_DIR"
hdiutil attach "$DMG" -readonly -nobrowse -noverify -noautoopen -mountpoint "$VERIFY_DIR" >/dev/null
if [ ! -f "$VERIFY_DIR/.VolumeIcon.icns" ] || \
   ! GetFileInfo -a "$VERIFY_DIR" | grep -q 'C' || \
   ! GetFileInfo -c "$VERIFY_DIR/.VolumeIcon.icns" | grep -q 'icnC'; then
  hdiutil detach "$VERIFY_DIR" >/dev/null 2>&1 || true
  echo "Final DMG failed volume icon verification: $DMG" >&2
  exit 1
fi
hdiutil detach "$VERIFY_DIR" >/dev/null
echo "Fixed volume icon: $DMG"
