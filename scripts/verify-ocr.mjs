// Local integration check. Generate the same bilingual pages on demand without
// committing scans or needing a personal vault, embedding model, or network.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jsPDF } from "jspdf";

const dir = mkdtempSync(join(tmpdir(), "teacherpro-ocr-"));
const compare = process.argv.includes("--compare");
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
  const reference = [columns.join(" "), rows.join(" ")];
  if (compare) {
    const labels = ["Hamburg", "Göteborg", "München", "Thüringen", "Österreich", "Zürich", "Brüssel", "Straßburg"];
    doc.addPage();
    doc.setFontSize(10);
    labels.forEach((label, i) => {
      const x = 22 + ((i * 47) % 130), y = 25 + i * 28;
      doc.setDrawColor(145, 178, 205);
      doc.line(x - 10, y + 6, x + 30, y + 4);
      doc.text(label, x, y, { angle: i % 2 ? 6 : -5 });
    });
    reference.push(labels.join(" "));
    for (const bank of banks) {
      doc.addPage();
      doc.setTextColor(144);
      doc.setFontSize(9);
      const questions = bank.slice(13, 21).map((item, i) => `${i + 1}. ${item.summary}`);
      questions.forEach((q, i) => doc.text(doc.splitTextToSize(q, 159), 20, 27 + 27 * i, { angle: 2 }));
      reference.push(questions.join(" "));
    }
    writeFileSync(join(dir, "compare.json"), JSON.stringify(reference));
  }
  const digital = join(dir, "digital.pdf");
  writeFileSync(digital, Buffer.from(doc.output("arraybuffer")));
  const prefix = join(dir, "page");
  if (process.platform === "darwin") {
    for (let page = 1; page <= reference.length; page++) {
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
  const release = compare || process.env.TEACHERPRO_TEST_GRANITE;
  execFileSync("cargo", ["test", "--locked", "--lib", ...(release ? ["--release"] : []), "--manifest-path", "src-tauri/Cargo.toml", compare ? "ocr_engine_comparison" : "ocr_fixture_replay", "--", "--ignored", "--nocapture"], {
    env: { ...process.env, TEACHERPRO_OCR_FIXTURE: dir }, stdio: "inherit",
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
