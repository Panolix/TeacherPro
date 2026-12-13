// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { toCanvas } = vi.hoisted(() => ({ toCanvas: vi.fn() }));

vi.mock("html-to-image", () => ({ toCanvas }));

import { renderElementToPdfBytes } from "./pdfExport";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  return {
    width,
    height,
    toDataURL: () => TINY_PNG,
  } as unknown as HTMLCanvasElement;
}

function pdfText(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

describe("renderElementToPdfBytes", () => {
  beforeEach(() => {
    toCanvas.mockReset();
    toCanvas.mockResolvedValue(fakeCanvas(1000, 4000));
  });

  it("clips multi-page images to the printable area and embeds them once", async () => {
    const pdfBytes = await renderElementToPdfBytes(document.createElement("div"), {
      scale: 1,
      marginMm: 10,
      multiPage: true,
    });
    const raw = pdfText(pdfBytes);

    // 264.6mm wide → capped to 190mm, so 4000px tall becomes 760mm:
    // page 1 + two overflow pages at ~277mm printable height each.
    expect(raw).toMatch(/\/Count 3\b/);
    // Every page must paint the same image XObject. jsPDF also emits a
    // separate /SMask object for PNG transparency, so count the page paint
    // operators rather than /Subtype /Image objects.
    const imagePaints = Array.from(raw.matchAll(/\/I(\d+) Do/g), (match) => match[1]);
    expect(imagePaints).toHaveLength(3);
    expect(new Set(imagePaints).size).toBe(1);
    expect((raw.match(/\bW\s+n\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
