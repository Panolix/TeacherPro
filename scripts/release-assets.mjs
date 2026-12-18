#!/usr/bin/env node
/**
 * Collects the local Windows NSIS installer under the canonical release asset
 * name for GitHub releases.
 *
 * Output:
 *   release-assets/TeacherPro-<version>-windows-x64-setup.exe
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";

const root = process.cwd();
const tauriConfig = JSON.parse(
  readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"),
);
const version = tauriConfig.version;
const productName = "TeacherPro";

const sourceRelative = path.join(
  "src-tauri",
  "target",
  "release",
  "bundle",
  "nsis",
  `${productName}_${version}_x64-setup.exe`,
);
const sourcePath = path.join(root, sourceRelative);
if (!existsSync(sourcePath)) {
  console.error(`Missing NSIS installer: ${sourceRelative}`);
  console.error("Run `npm run tauri build -- --bundles nsis` first.");
  process.exit(1);
}

const outputDir = path.join(root, "release-assets");
rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });

const assetName = `${productName}-${version}-windows-x64-setup.exe`;
const outputPath = path.join(outputDir, assetName);
copyFileSync(sourcePath, outputPath);

console.log(`Prepared ${assetName}`);
console.log(`Wrote: ${path.relative(root, outputPath)}`);
