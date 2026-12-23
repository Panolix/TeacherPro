// Build-time only. No application network requests or Python dependencies.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../src-tauri/resources/", import.meta.url));
const assets = join(root, "rapidocr");
const files = JSON.parse(readFileSync(join(assets, "models.json"), "utf8"));
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
for (const { file, sha256, url } of files) {
  const destination = join(assets, file);
  if (existsSync(destination) && digest(destination) === sha256) {
    console.log(`Verified ${file}`);
    continue;
  }
  const dir = mkdtempSync(join(root, ".fetch-ocr-"));
  try {
    const temp = join(dir, file);
    execFileSync("curl", ["--fail", "--silent", "--show-error", "--location", "--retry", "3", "--max-time", "240", "-o", temp, url], { stdio: "inherit" });
    if (digest(temp) !== sha256) throw new Error(`Incorrect SHA-256 for ${file}`);
    renameSync(temp, destination);
    console.log(`Downloaded and verified ${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
