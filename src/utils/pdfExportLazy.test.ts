// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

const factories = vi.hoisted(() => ({
  htmlToImage: vi.fn(),
  jspdf: vi.fn(),
}));

vi.mock("html-to-image", () => {
  factories.htmlToImage();
  const canvas = {
    width: 100,
    height: 100,
    toDataURL: () => "data:image/png;base64,AAAA",
  };
  const capture = {
    width: 100,
    height: 100,
    diagnostics: [],
    regionRequiresFullRaster: true,
    dispose: () => {},
    toCanvas: async () => canvas,
  };
  const renderer = {
    capture: async () => capture,
    toCanvas: async () => canvas,
    dispose: () => {},
  };
  return {
    createRenderer: () => renderer,
    toCanvas: async () => canvas,
  };
});

vi.mock("jspdf", () => {
  factories.jspdf();
  class FakeJsPDF {
    internal = {
      pageSize: {
        getWidth: () => 297,
        getHeight: () => 210,
      },
    };
    saveGraphicsState() {}
    restoreGraphicsState() {}
    rect() {}
    clip() {}
    discardPath() {}
    addImage() {}
    addPage() {}
    output() {
      return new ArrayBuffer(4);
    }
  }
  return { jsPDF: FakeJsPDF };
});

import { renderElementToPdfBytes } from "./pdfExport";

describe("pdfExport lazy dependencies", () => {
  it("loads rendering libraries only when a PDF is rendered", async () => {
    expect(factories.htmlToImage).not.toHaveBeenCalled();
    expect(factories.jspdf).not.toHaveBeenCalled();

    const bytes = await renderElementToPdfBytes(document.createElement("div"), {
      scale: 1,
      marginMm: 5,
      multiPage: false,
    });

    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(factories.htmlToImage).toHaveBeenCalledOnce();
    expect(factories.jspdf).toHaveBeenCalledOnce();
  });
});
