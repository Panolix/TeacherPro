import { describe, expect, it } from "vitest";
import { parseVaultRelativeSegments } from "./vaultMaterialPath";

describe("parseVaultRelativeSegments", () => {
  it("accepts safe nested vault-relative paths", () => {
    expect(parseVaultRelativeSegments("Folder/Unit 1/notes.pdf")).toEqual([
      "Folder",
      "Unit 1",
      "notes.pdf",
    ]);
  });

  it("rejects traversal, separators, unsafe names, and empty segments", () => {
    for (const bad of [
      "",
      "../.teacherpro/ui-settings.backup.json",
      "Folder/../../Lesson Plans/A.json",
      "Folder//notes.pdf",
      "/Folder/notes.pdf",
      "Folder/notes.pdf/",
      "Folder\\notes.pdf",
      "Folder/CON",
      "Folder/bad:name.pdf",
      "Folder/trailing.",
    ]) {
      expect(parseVaultRelativeSegments(bad), bad).toBeNull();
    }
  });
});
