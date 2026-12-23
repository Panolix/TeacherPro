// The pinned wheel is a ZIP distribution of upstream PDFium binaries and
// notices. Extract only the native library and notices. No Python dependency.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const root = fileURLToPath(new URL("../src-tauri/resources/", import.meta.url));
const dir = join(root, "pdfium");
const builds = JSON.parse(readFileSync(join(dir, "builds.json"), "utf8"));
const platform = `${process.platform}-${process.arch}`;
const build = builds[platform];
if (!build) throw new Error(`No pinned PDFium build for ${platform}`);
const digest = data => createHash("sha256").update(data).digest("hex");
const tmp = mkdtempSync(join(root, ".fetch-pdfium-"));
try {
  const path = join(tmp, "pdfium.whl");
  execFileSync("curl", ["--fail", "--silent", "--show-error", "--location", "--retry", "3", "--max-time", "240", "-o", path, build.url], { stdio: "inherit" });
  const archive = readFileSync(path);
  if (digest(archive) !== build.archive) throw new Error("PDFium archive checksum mismatch");
  const files = unzipSync(archive);
  const library = files[`pypdfium2_raw/${build.file}`];
  if (!library || digest(library) !== build.sha256) throw new Error("PDFium library checksum mismatch");
  const licenses = Object.keys(files).filter(name => name.includes("/licenses/BUILD_LICENSES/") && files[name].length).sort();
  if (!licenses.some(name => name.endsWith("/pdfium.txt"))) throw new Error("Missing PDFium license");
  const notices = licenses.map(name => `=== ${name.split("/BUILD_LICENSES/")[1]} ===\n${Buffer.from(files[name]).toString("utf8")}`);
  writeFileSync(join(tmp, build.file), library);
  writeFileSync(join(tmp, "LICENSES.txt"), notices.join("\n\n"));
  for (const file of [build.file, "LICENSES.txt"]) renameSync(join(tmp, file), join(dir, file));
  console.log(`Verified ${build.file} and extracted ${licenses.length} notices`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
