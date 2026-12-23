// Local integration check. Generate the same bilingual pages on demand without
// committing scans or needing a personal vault, embedding model, or network.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jsPDF } from "jspdf";

const dir = mkdtempSync(join(tmpdir(), "teacherpro-ocr-"));
try {
  const doc = new jsPDF();
  const banks = ["method-bank.de", "method-bank"].map(name => JSON.parse(readFileSync(`public/${name}.json`, "utf8")));
  const columns = banks.map(bank => bank.slice(0, 5).map(entry => entry.summary).join(" "));
  doc.setFontSize(11);
  columns.forEach((text, i) => doc.text(doc.splitTextToSize(text, 78), 14 + 97 * i, 20));
  doc.addPage();
  doc.setFontSize(15);
  const rows = ["Land Hauptstadt Sprache", "Deutschland Berlin Deutsch", "Österreich Wien Deutsch", "Frankreich Paris Französisch", "England London Englisch", "Spanien Madrid Spanisch", "Italien Rom Italienisch"];
  rows.forEach((row, i) => row.split(" ").forEach((cell, j) => doc.text(cell, 15 + 62 * j, 28 + 11 * i)));
  const digital = join(dir, "digital.pdf");
  writeFileSync(digital, Buffer.from(doc.output("arraybuffer")));
  const prefix = join(dir, "page");
  if (process.platform === "darwin") {
    for (const page of [1, 2]) {
      execFileSync("osascript", ["-l", "JavaScript", "src-tauri/scripts/pdf-page.js", digital, String(page), `${prefix}-${page}.png`]);
    }
  } else {
    execFileSync("pdftoppm", ["-png", "-r", "300", digital, prefix]);
  }
  const mixed = new jsPDF({ compress: true });
  mixed.text("Größe und Überprüfung: keep this existing digital layer.", 14, 20);
  for (const page of [1, 2, 3]) {
    mixed.addPage();
    if (page === 3) mixed.text("(cid:22)".repeat(10), 10, 20);
    // A full-page scan above the damaged text layer on the last page.
    mixed.addImage(readFileSync(`${prefix}-${Math.min(page, 2)}.png`), "PNG", 0, 0, 210, 297);
    if (page === 1) mixed.text("Page 2", 10, 280);
  }
  writeFileSync(join(dir, "mixed.pdf"), Buffer.from(mixed.output("arraybuffer")));
  writeFileSync(join(dir, "expected.json"), JSON.stringify([columns.join(" ") + " Page 2", rows.join(" ")]));
  execFileSync("cargo", ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "ocr_fixture_replay", "--", "--ignored", "--nocapture"], {
    env: { ...process.env, TEACHERPRO_OCR_FIXTURE: dir }, stdio: "inherit",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
