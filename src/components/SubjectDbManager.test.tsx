// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useAppStore } from "../store";
import { SubjectDbManager } from "./SubjectDbManager";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: mocks.ask }));

it("stops on failed or declined previews and only sends explicitly approved books", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const initial = useAppStore.getState();
  const books = [{ subject: "History", grade: "9", topic: "Rome", filename: "A.lore" }];
  const preview = vi.fn().mockRejectedValueOnce(new Error("Preview unavailable"))
    .mockResolvedValueOnce({ needsReset: false, loreBooks: [] })
    .mockResolvedValue({ needsReset: true, loreBooks: books });
  mocks.ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mocks.invoke.mockImplementation(async (command) => {
    if (command === "subject_db_ocr_status") return { renderer: false, tesseract: true, languages: "deu+eng" };
    if (command === "subject_db_reset_preview") return preview();
    if (command === "subject_db_scan_import") return { total_chunks: 0, processed_files: 0, errors: [],
      coverage: [["History/A.pdf", { physical_pages: 12, digital_text_pages: 8, extraction_failed_pages: 1, ocr_text_pages: 3, ocr_failed_pages: 1, no_text_pages: 0 }]] };
    return [];
  });
  try {
    useAppStore.setState({ vaultPath: "/vault", language: "en" });
    await act(async () => root.render(<SubjectDbManager />));
    expect(container.textContent).toContain("Optional OCR unavailable: Poppler");
    const scan = () => act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Scan"));
      expect(button).toBeDefined();
      button!.click();
    });
    await scan();
    expect(container.textContent).toContain("Preview unavailable");
    await act(async () => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await scan();
    expect(container.textContent).toContain("Incomplete OCR");
    expect(container.textContent).toContain("History/A.pdf: 12 pages");
    expect(container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);
    await scan();
    await scan();
    expect(mocks.invoke.mock.calls.filter(([cmd]) => cmd === "subject_db_scan_import").map(([, args]) => args.confirmedLoreBooks)).toEqual([[], books]);
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState(initial, true);
    vi.unstubAllGlobals();
  }
});
