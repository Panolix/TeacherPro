// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const htmlMock = vi.hoisted(() => ({
  toCanvas: vi.fn(),
  createRenderer: undefined as
    | undefined
    | ((options?: Record<string, unknown>) => Record<string, unknown>),
}));

vi.mock("html-to-image", () => ({
  toCanvas: htmlMock.toCanvas,
  get createRenderer() {
    return htmlMock.createRenderer;
  },
}));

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

interface MockRendererSetup {
  captureWidth: number;
  captureHeight: number;
  scale: number;
  fullCanvas?: HTMLCanvasElement;
}

function installRendererMock({
  captureWidth,
  captureHeight,
  scale,
  fullCanvas,
}: MockRendererSetup) {
  const capture = {
    width: captureWidth,
    height: captureHeight,
    dispose: vi.fn(),
    regionRequiresFullRaster: true,
    diagnostics: [],
    toCanvas: vi.fn(async () => fullCanvas ?? fakeCanvas(
      Math.trunc(captureWidth * scale),
      Math.trunc(captureHeight * scale),
    )),
  };
  const renderer = {
    capture: vi.fn(async () => capture),
    toCanvas: vi.fn(async (host: HTMLElement) => {
      const width = parseFloat(host.style.width);
      const height = parseFloat(host.style.height);
      return fakeCanvas(
        Math.trunc(width * scale),
        Math.trunc(height * scale),
      );
    }),
    dispose: vi.fn(),
  };
  htmlMock.createRenderer = vi.fn(() => renderer as Record<string, unknown>);
  return { capture, renderer };
}

describe("renderElementToPdfBytes", () => {
  beforeEach(() => {
    htmlMock.toCanvas.mockReset();
    htmlMock.toCanvas.mockResolvedValue(fakeCanvas(1000, 4000));
    htmlMock.createRenderer = undefined;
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

  it("captures oversized lessons as bounded vertical sections at the original scale", async () => {
    const scale = 3.125;
    const cssWidth = 1062;
    const cssHeight = 8000;
    const { capture, renderer } = installRendererMock({
      captureWidth: cssWidth,
      captureHeight: cssHeight,
      scale,
    });
    const tiles: Array<{ top: number; height: number; widthPx: number; heightPx: number }> = [];
    renderer.toCanvas.mockImplementation(async (host: HTMLElement) => {
      const width = parseFloat(host.style.width);
      const height = parseFloat(host.style.height);
      const clone = host.firstElementChild as HTMLElement;
      const match = clone.style.transform.match(/translate\((-?[\d.]+)px(?:,\s*-?([\d.]+)px)?\)/);
      expect(match).not.toBeNull();
      const top = parseFloat(match![2] ?? "0");
      const widthPx = Math.trunc(width * scale);
      const heightPx = Math.trunc(height * scale);
      tiles.push({ top, height, widthPx, heightPx });
      return fakeCanvas(widthPx, heightPx);
    });

    const pdfBytes = await renderElementToPdfBytes(document.createElement("div"), {
      orientation: "landscape",
      marginMm: 5,
      scale,
      multiPage: true,
    });
    const raw = pdfText(pdfBytes);

    // A4 landscape with 5mm margins -> 200mm printable height ≈ 755.9 CSS px.
    expect(raw).toMatch(/\/Count 11\b/);
    expect(tiles.length).toBeGreaterThan(1);
    expect(tiles[0].top).toBe(0);
    let covered = 0;
    for (const tile of tiles) {
      expect(tile.top).toBeCloseTo(covered, 5);
      expect(tile.widthPx).toBeLessThanOrEqual(16384);
      expect(tile.heightPx).toBeLessThanOrEqual(16384);
      covered += tile.height;
    }
    expect(covered).toBeCloseTo(cssHeight, 3);
    expect(capture.toCanvas).not.toHaveBeenCalled();
    expect(renderer.toCanvas).toHaveBeenCalledTimes(tiles.length);
    expect(capture.dispose).toHaveBeenCalledOnce();
    expect(renderer.dispose).toHaveBeenCalledOnce();
  });

  it.each([[1062, 5300], [6000, 650], [6000, 6000]])("covers %i × %i using integer browser viewport sizes", async (width, height) => {
    const scale = 3.125;
    const { renderer } = installRendererMock({ captureWidth: width, captureHeight: height, scale });
    let area = 0;
    const origins = new Set<string>();
    renderer.toCanvas.mockImplementation(async (viewport: HTMLElement) => {
      const w = parseFloat(viewport.style.width);
      const h = parseFloat(viewport.style.height);
      expect([w, h].every(Number.isInteger)).toBe(true);
      const clone = viewport.firstElementChild as HTMLElement;
      expect(clone.style.width).toBe(`${width}px`);
      const coords = clone.style.transform.match(/\d+/g)!.map(Number);
      const x = coords[0] ?? 0;
      const y = coords[1] ?? 0;
      expect(x + w).toBeLessThanOrEqual(width);
      expect(y + h).toBeLessThanOrEqual(height);
      expect(origins.has(`${x},${y}`)).toBe(false);
      origins.add(`${x},${y}`);
      expect(Math.max(w, h) * scale).toBeLessThan(16384);
      expect(w * h * scale ** 2).toBeLessThan(16_777_216);
      area += w * h;
      return fakeCanvas(Math.trunc(w * scale), Math.trunc(h * scale));
    });
    const lesson = width === 1062;
    const bytes = await renderElementToPdfBytes(document.createElement("div"), {
      scale, orientation: "landscape", marginMm: 5, multiPage: lesson, autoFormat: !lesson,
    });
    expect(area).toBe(width * height);
    expect(pdfText(bytes)).toContain(`/Count ${lesson ? 8 : 1}`);
  });

  it("detects renderer dimension changes and falls back to vertical sections", async () => {
    const scale = 3.125;
    const { capture, renderer } = installRendererMock({
      captureWidth: 1062,
      // Within both the axis and area limits so the full capture is tried.
      captureHeight: 1500,
      scale,
      // Simulates html-to-image silently downscaling a full canvas.
      fullCanvas: fakeCanvas(2166, 3060),
    });

    const pdfBytes = await renderElementToPdfBytes(document.createElement("div"), {
      orientation: "landscape",
      marginMm: 5,
      scale,
      multiPage: true,
    });
    const raw = pdfText(pdfBytes);

    expect(capture.toCanvas).toHaveBeenCalledOnce();
    expect(renderer.toCanvas).toHaveBeenCalled();
    // 1500 CSS px at 100% width -> ~397mm -> 2 A4-landscape pages.
    expect(raw).toMatch(/\/Count 2\b/);
    expect(capture.dispose).toHaveBeenCalledOnce();
    expect(renderer.dispose).toHaveBeenCalledOnce();
  });

  it("keeps the ordinary single-snapshot path when dimensions are unchanged", async () => {
    const scale = 3.125;
    const { capture, renderer } = installRendererMock({
      captureWidth: 1062,
      captureHeight: 900,
      scale,
    });

    const pdfBytes = await renderElementToPdfBytes(document.createElement("div"), {
      orientation: "landscape",
      marginMm: 5,
      scale,
      multiPage: true,
    });
    const raw = pdfText(pdfBytes);
    expect(raw).toMatch(/\/Count 2\b/);
    expect(capture.toCanvas).toHaveBeenCalledOnce();
    expect(renderer.toCanvas).not.toHaveBeenCalled();
    expect(htmlMock.toCanvas).not.toHaveBeenCalled();
  });

  it("bounds tile pixel area for tall single-page exports", async () => {
    const scale = 3.125;
    let coveredCssHeight = 0;
    const { capture, renderer } = installRendererMock({
      captureWidth: 1100,
      captureHeight: 6000,
      scale,
    });
    renderer.toCanvas.mockImplementation(async (viewport: HTMLElement) => {
      const widthCss = parseFloat(viewport.style.width);
      const heightCss = parseFloat(viewport.style.height);
      const widthPx = Math.trunc(widthCss * scale);
      const heightPx = Math.trunc(heightCss * scale);
      expect(widthPx * heightPx).toBeLessThan(16_777_216);
      coveredCssHeight += heightCss;
      return fakeCanvas(widthPx, heightPx);
    });

    const pdfBytes = await renderElementToPdfBytes(document.createElement("div"), {
      marginMm: 5,
      scale,
      multiPage: false,
      autoFormat: true,
    });
    const raw = pdfText(pdfBytes);

    expect(raw).toMatch(/\/Count 1\b/);
    expect(renderer.toCanvas.mock.calls.length).toBeGreaterThan(1);
    expect(coveredCssHeight).toBeCloseTo(6000, 3);
    expect(capture.toCanvas).not.toHaveBeenCalled();
  });
});
