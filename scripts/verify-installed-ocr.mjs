// Verify installed paths and bytes before running native OCR. Never fetch or
// repair missing files here: that would mask a packaging regression.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

if (!process.argv[2]) throw new Error("Supply the installed resources directory");
const root = resolve(process.argv[2]);
const source = resolve("src-tauri/resources");
function verify(relative, original = join(source, relative)) {
  const bytes = readFileSync(join(root, relative));
  if (!bytes.length || !bytes.equals(readFileSync(original))) {
    throw new Error(`Installed resource differs from build input: ${relative}`);
  }
}
verify("rapidocr/models.json");
verify("pdfium/builds.json");
const pdfium = JSON.parse(readFileSync(join(source, "pdfium/builds.json"), "utf8"));
verify(join("pdfium", pdfium[`${process.platform}-${process.arch}`].file));
verify("pdfium/LICENSES.txt");
for (const { file } of JSON.parse(readFileSync(join(source, "rapidocr/models.json"), "utf8"))) {
  verify(join("rapidocr", file));
}
for (const folder of ["licenses", "tessdata"]) {
  for (const file of readdirSync(join(source, folder))) verify(join(folder, file));
}
for (const file of ["THIRD_PARTY_LICENSES.md", "THIRD_PARTY_NOTICES.txt"]) {
  verify(join("licenses", file), file);
}
execFileSync("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml",
  "--lib", "pinned_ocr_model_smoke", "--", "--ignored", "--nocapture"], {
  stdio: "inherit", env: { ...process.env, TEACHERPRO_TEST_RESOURCES: root },
});
