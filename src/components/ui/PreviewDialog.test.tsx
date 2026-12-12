// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilePreviewBody, PreviewDialog } from "./PreviewDialog";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe("FilePreviewBody", () => {
  it("renders loading and error states", async () => {
    await act(async () => {
      root.render(
        <FilePreviewBody
          title="Worksheet.pdf"
          kind="pdf"
          loading
          loadingLabel="Loading file..."
          emptyFileLabel="Empty"
        />,
      );
    });
    expect(container.textContent).toContain("Loading file...");

    await act(async () => {
      root.render(
        <FilePreviewBody
          title="Worksheet.pdf"
          kind="pdf"
          error="Could not open PDF"
          emptyFileLabel="Empty"
          errorActions={<button type="button">Open externally</button>}
        />,
      );
    });
    expect(container.textContent).toContain("Could not open PDF");
    expect(container.querySelector("button")?.textContent).toBe("Open externally");
  });

  it("renders pdf, image, and text states including empty-file fallback", async () => {
    await act(async () => {
      root.render(
        <FilePreviewBody
          title="Notes.pdf"
          kind="pdf"
          src="blob:notes"
          emptyFileLabel="Empty"
        />,
      );
    });
    const iframe = container.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toBe("blob:notes");
    expect(iframe?.getAttribute("title")).toBe("Notes.pdf");

    await act(async () => {
      root.render(
        <FilePreviewBody
          title="Diagram.png"
          kind="image"
          src="data:image/png;base64,abc"
          emptyFileLabel="Empty"
        />,
      );
    });
    const img = container.querySelector("img");
    expect(img?.getAttribute("src")).toBe("data:image/png;base64,abc");
    expect(img?.getAttribute("alt")).toBe("Diagram.png");

    await act(async () => {
      root.render(
        <FilePreviewBody
          title="Readme.txt"
          kind="text"
          text=""
          emptyFileLabel="File is empty"
        />,
      );
    });
    expect(container.querySelector("pre")?.textContent).toBe("File is empty");
  });
});

describe("PreviewDialog", () => {
  it("opens, renders content, and invokes onClose when closing", async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <PreviewDialog
          open
          onClose={onClose}
          title="Unit Plan"
          closeLabel="Close dialog"
        >
          <div>Preview Content</div>
        </PreviewDialog>,
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Unit Plan");
    expect(dialog?.textContent).toContain("Preview Content");

    const closeBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]');
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      closeBtn?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
