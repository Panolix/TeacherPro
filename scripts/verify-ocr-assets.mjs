// Offline preflight for local installer builds as well as release jobs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src-tauri/resources/", import.meta.url));
const manifest = name => JSON.parse(readFileSync(join(root, name), "utf8"));
const platform = `${process.platform}-${process.arch}`;
const renderer = manifest("pdfium/builds.json")[platform];
if (!renderer) throw new Error(`No pinned PDFium build for ${platform}`);

function check(folder, { file, sha256 }, command) {
  const path = join(root, folder, file);
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (cause) {
    throw new Error(`Cannot read ${path}. Run npm run ${command}.`, { cause });
  }
  if (!bytes.length || (sha256 && createHash("sha256").update(bytes).digest("hex") !== sha256)) {
    throw new Error(`Invalid ${path}. Run npm run ${command}.`);
  }
}

check("pdfium", renderer, "fetch:pdfium");
check("pdfium", { file: "LICENSES.txt" }, "fetch:pdfium");
for (const model of manifest("rapidocr/models.json")) check("rapidocr", model, "fetch:ocr");
console.log(`Verified bundled PDFium and PP-OCRv6 for ${platform}`);
