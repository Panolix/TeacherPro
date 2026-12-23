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

it("previews OCR without writing, then applies only selected pages from the right file", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const initial = useAppStore.getState();
  const text = "Schülerinnen und Schüler üben das Gelernte.";
  mocks.invoke.mockReset().mockImplementation(async (command) => {
    if (command === "subject_db_ocr_status") return { rapid: true, renderer: "PDFKit", tesseract: false, vision: true, languages: "de-DE + en-US" };
    if (command === "subject_db_list") return [{ subject: "History", grades: [], files: [
      { name: "A.pdf", chunk_count: 3, is_embedded: true },
      { name: "B.lore", chunk_count: 2, is_embedded: true },
    ] }];
    if (command === "subject_db_ocr_preview") return { fingerprint: "fixture", pages: [
      { page: 1, original: "Schulerinnen", text, uncertain: false },
      { page: 2, original: "Do not lose this", text: "x".repeat(40), uncertain: true },
      { page: 3, original: "Keep", text: "", uncertain: true },
    ] };
    return [];
  });
  const buttons = (label: string) => Array.from(container.querySelectorAll("button")).filter(b => b.textContent?.includes(label));
  try {
    useAppStore.setState({ vaultPath: "/vault", language: "en" });
    await act(async () => root.render(<SubjectDbManager />));
    // Ready OCR stays quiet instead of showing renderer/setup boilerplate.
    expect(container.textContent).not.toContain("PDFKit");
    expect(container.textContent).not.toContain("Built-in PDF renderer");
    expect(buttons("Scan options")[0].textContent).toContain("Automatic (PP-OCRv6 Medium)");
    await act(async () => container.querySelector<HTMLButtonElement>('button[title="Expand/collapse"]')!.click());
    expect(buttons("Review OCR")).toHaveLength(1);
    await act(async () => buttons("Review OCR")[0].click());
    const picker = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(picker.textContent).toContain("Automatic (PP-OCRv6 Medium)");
    await act(async () => buttons("Preview")[0].click());
    expect(mocks.invoke).toHaveBeenCalledWith("subject_db_ocr_preview", expect.objectContaining({ ocrMode: "auto" }));
    expect(Array.from(container.querySelectorAll("textarea")).map(el => el.value)).toEqual(["Schulerinnen", text]);
    expect(buttons("Update index")[0].disabled).toBe(true);
    await act(async () => buttons("Select high-confidence")[0].click());
    // A new engine must never apply the selection from an earlier preview.
    await act(async () => picker.click());
    const systemOption = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find(el => el.querySelector("span span")?.textContent === "Apple Vision")!;
    await act(async () => {
      systemOption.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(picker.textContent).toContain("Apple Vision");
    expect(buttons("Update index")).toHaveLength(0);
    await act(async () => buttons("Preview")[0].click());
    expect(mocks.invoke).toHaveBeenCalledWith("subject_db_ocr_preview", expect.objectContaining({ ocrMode: "system" }));
    expect(buttons("Update index")[0].disabled).toBe(true);
    await act(async () => buttons("Select high-confidence")[0].click());
    expect(mocks.invoke.mock.calls.some(([cmd]) => cmd === "subject_db_apply_ocr")).toBe(false);
    await act(async () => buttons("Update index")[0].click());
    expect(mocks.invoke).toHaveBeenCalledWith("subject_db_apply_ocr", {
      vaultPath: "/vault", fingerprint: "fixture", pages: [{ page: 1, text }],
      source: { subject: "History", grade: null, topic: null, filename: "A.pdf" },
    });
  } finally {
    await act(async () => root.unmount());
    container.remove();
    useAppStore.setState(initial, true);
    vi.unstubAllGlobals();
  }
});

it("falls back to Automatic when the bundled models are absent", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const initial = useAppStore.getState();
  mocks.invoke.mockReset().mockImplementation(async command => {
    if (command === "subject_db_ocr_status") return { rapid: false, renderer: "Poppler", tesseract: true, languages: "deu+eng" };
    return [];
  });
  try {
    useAppStore.setState({ vaultPath: "/vault", language: "en" });
    await act(async () => root.render(<SubjectDbManager />));
    const toggle = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Scan options"))!;
    await act(async () => toggle.click());
    const picker = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(picker.textContent).toContain("Automatic (Tesseract)");
    await act(async () => picker.click());
    const labels = Array.from(container.querySelectorAll('[role="option"]')).map(el => el.textContent);
    expect(labels.some(text => text?.includes("PP-OCRv6"))).toBe(false);
    expect(labels.some(text => text?.includes("Tesseract"))).toBe(true);
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState(initial, true);
    vi.unstubAllGlobals();
  }
});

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
    if (command === "subject_db_ocr_status") return { rapid: true, renderer: "Bundled", tesseract: true, languages: "deu+eng" };
    if (command === "subject_db_reset_preview") return preview();
    if (command === "subject_db_scan_import") return { total_chunks: 0, processed_files: 0, errors: [],
      coverage: [["History/A.pdf", { physical_pages: 12, digital_text_pages: 8, extraction_failed_pages: 1, ocr_text_pages: 3, ocr_failed_pages: 1, no_text_pages: 0 }]] };
    return [];
  });
  try {
    useAppStore.setState({ vaultPath: "/vault", language: "en" });
    await act(async () => root.render(<SubjectDbManager />));
    // Bundled healthy OCR stays hidden instead of dumping renderer details.
    expect(container.textContent).not.toContain("PDFium");
    const scanOptions = () => Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Scan options"))!;
    const scan = () => act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find(b => b.textContent?.includes("Scan & Import"));
      expect(button).toBeDefined();
      button!.click();
    });
    await scan();
    expect(container.textContent).toContain("Preview unavailable");
    expect(scanOptions().textContent).toContain("Automatic (PP-OCRv6 Medium)");
    await act(async () => scanOptions().click());
    const recheckToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Reprocess unchanged PDFs"]')!;
    await act(async () => recheckToggle.click());
    expect(recheckToggle.getAttribute("aria-pressed")).toBe("true");
    await act(async () => scanOptions().click());
    expect(scanOptions().textContent).toContain("Rescan all");
    await scan();
    expect(mocks.invoke).toHaveBeenCalledWith("subject_db_scan_import", expect.objectContaining({ ocrMode: "auto", recheckPdfs: true }));
    expect(container.textContent).toContain("Incomplete OCR");
    expect(container.textContent).toContain("History/A.pdf: 12 pages");
    expect(scanOptions().textContent).not.toContain("Rescan all");
    await scan();
    await scan();
    expect(mocks.invoke.mock.calls.filter(([cmd]) => cmd === "subject_db_scan_import").map(([, args]) => args.confirmedLoreBooks)).toEqual([[], books]);
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState(initial, true);
    vi.unstubAllGlobals();
  }
});

it("shows a compact warning only when OCR is missing or degraded", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const initial = useAppStore.getState();
  mocks.invoke.mockReset().mockImplementation(async command => {
    if (command === "subject_db_ocr_status") return { rapid: false, renderer: "Poppler", tesseract: false, vision: false, languages: null };
    return [];
  });
  try {
    useAppStore.setState({ vaultPath: "/vault", language: "en" });
    await act(async () => root.render(<SubjectDbManager />));
    expect(container.textContent).toContain("Local OCR unavailable");
  } finally {
    await act(async () => root.unmount());
    useAppStore.setState(initial, true);
    vi.unstubAllGlobals();
  }
});
