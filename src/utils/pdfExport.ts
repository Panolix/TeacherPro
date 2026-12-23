import { save } from "@tauri-apps/plugin-dialog";
import { exists, mkdir, writeFile } from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import type {
  Capture,
  Options as HtmlToImageOptions,
  Renderer,
} from "html-to-image";

/**
 * html-to-image silently downscales canvases above this axis limit. PDF
 * exports of long lessons must stay at the requested 300 DPI resolution, so
 * oversized documents are captured as vertical sections instead.
 */
export const PRINT_PDF_MAX_CANVAS_DIMENSION = 16384;

/**
 * Keep each vertical section comfortably below the per-axis canvas limit:
 * 16M pixels is about 64 MiB of RGBA backing store, so long single-page
 * mindmaps do not allocate an almost 16k x 16k canvas in one go.
 */
const PRINT_PDF_MAX_SLICE_PIXELS = 16_777_216;

const PX_TO_MM = 0.2645833333;

type CreateRenderer = (defaults?: HtmlToImageOptions) => Renderer;
type HtmlToImageModule = typeof import("html-to-image");

let htmlToImageModulePromise: Promise<HtmlToImageModule> | null = null;

function loadHtmlToImage(): Promise<HtmlToImageModule> {
  if (!htmlToImageModulePromise) {
    htmlToImageModulePromise = import("html-to-image");
  }
  return htmlToImageModulePromise;
}

function getCreateRenderer(module: Partial<HtmlToImageModule>): CreateRenderer | null {
  try {
    const candidate = module.createRenderer;
    return typeof candidate === "function" ? candidate : null;
  } catch {
    // Partial test mocks may only expose the legacy toCanvas export.
    return null;
  }
}

interface HtmlSnapshot {
  renderer: Renderer;
  capture: Capture;
}

async function createHtmlSnapshot(
  element: HTMLElement,
  options: HtmlToImageOptions,
): Promise<HtmlSnapshot | null> {
  const htmlToImage = await loadHtmlToImage();
  const createRenderer = getCreateRenderer(htmlToImage);
  if (!createRenderer) {
    return null;
  }
  const attempt = async (attemptOptions: HtmlToImageOptions): Promise<HtmlSnapshot> => {
    const renderer = createRenderer(attemptOptions);
    try {
      const capture = await renderer.capture(element);
      return { renderer, capture };
    } catch (error) {
      renderer.dispose();
      throw error;
    }
  };

  try {
    return await attempt(options);
  } catch (error) {
    if (typeof Event !== "undefined" && error instanceof Event) {
      console.warn(
        "PDF snapshot failed while loading a resource, retrying without embedded webfonts",
        {
          event: error.type,
          source: describePdfRenderError(error),
        },
      );
      try {
        return await attempt({ ...options, skipFonts: true });
      } catch (retryError) {
        throw new Error(
          `${describePdfRenderError(retryError)}; snapshot resources in element: ${collectSnapshotResources(element)}`,
        );
      }
    }
    throw error;
  }
}

async function renderLegacyCanvas(
  element: HTMLElement,
  options: HtmlToImageOptions,
): Promise<HTMLCanvasElement> {
  const htmlToImage = await loadHtmlToImage();
  try {
    return await htmlToImage.toCanvas(element, options);
  } catch (error) {
    if (typeof Event !== "undefined" && error instanceof Event) {
      console.warn(
        "PDF snapshot failed while loading a resource, retrying without embedded webfonts",
        {
          event: error.type,
          source: describePdfRenderError(error),
        },
      );
      try {
        return await htmlToImage.toCanvas(element, {
          ...options,
          skipFonts: true,
        });
      } catch (retryError) {
        throw new Error(
          `${describePdfRenderError(retryError)}; snapshot resources in element: ${collectSnapshotResources(element)}`,
        );
      }
    }
    throw error;
  }
}

type PdfOrientation = "portrait" | "landscape";

/**
 * Error carrying an i18n key so callers can show a localized message
 * (they interpolate `String(error)` into already-translated alert texts).
 */
export class PdfExportError extends Error {
  messageKey: string;
  constructor(messageKey: string) {
    super(messageKey);
    this.name = "PdfExportError";
    this.messageKey = messageKey;
  }
}

interface RenderPdfOptions {
  orientation?: PdfOrientation;
  marginMm?: number;
  scale?: number;
  backgroundColor?: string;
  multiPage?: boolean;
  autoFormat?: boolean;
}

/**
 * Pixel ratio used when rasterizing lesson/mindmap exports.
 *
 * The export layouts are sized so CSS pixels map 1:1 to print millimetres at
 * 96 DPI, which means the effective print resolution is `ratio × 96` DPI.
 * 3.125 therefore yields the ~300 DPI expected of print-quality documents
 * (the previous value of 2 only produced ~192 DPI and looked soft when
 * printed).
 */
export const PRINT_PDF_PIXEL_RATIO = 3.125;

interface SavePdfOptions {
  pdfBytes: Uint8Array;
  fileName: string;
  vaultPath: string;
  dialogTitle: string;
}

/**
 * html-to-image rejects with a raw DOM `Event` (not an Error) when a resource
 * inside the snapshot fails to load, which stringifies to the useless
 * "[object Event]". Turn it into something actionable for alerts/logs.
 */
export function describePdfRenderError(error: unknown): string {
  if (typeof Event !== "undefined" && error instanceof Event) {
    const target = error.target as HTMLImageElement | null;
    const tag = target?.tagName ? `<${target.tagName.toLowerCase()}>` : "";
    const src = target?.src ? ` src=${target.src.slice(0, 120)}` : "";
    return `snapshot resource failed to load (${error.type} ${tag}${src})`;
  }
  return String(error);
}

function collectSnapshotResources(root: HTMLElement): string {
  const found: string[] = [];
  root.querySelectorAll("img").forEach((node) => {
    found.push(`img:${node.currentSrc || node.src || "(empty src)"}`);
  });
  root.querySelectorAll("image").forEach((node) => {
    const href = (node as SVGImageElement).href?.baseVal ?? "(no href)";
    found.push(`svg-image:${href}`);
  });
  root.querySelectorAll("canvas").forEach(() => found.push("canvas"));
  root.querySelectorAll("video").forEach((node) => {
    const video = node as HTMLVideoElement;
    found.push(`video:${video.currentSrc || video.poster || "(no source)"}`);
  });
  root.querySelectorAll("iframe").forEach((node) => {
    found.push(`iframe:${(node as HTMLIFrameElement).src || "(empty src)"}`);
  });
  return found.length > 0 ? found.join(" | ") : "none";
}

export async function renderElementToPdfBytes(
  element: HTMLElement,
  options: RenderPdfOptions = {},
): Promise<Uint8Array> {
  const {
    orientation = "portrait",
    marginMm = 10,
    scale = 2,
    backgroundColor = "#ffffff",
    multiPage = true,
    autoFormat = false,

  } = options;

  // Rendering races pending webfont loads: a font applied just before
  // exporting could otherwise rasterize with a fallback font.
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const renderOptions: HtmlToImageOptions = {
    pixelRatio: scale,
    cacheBust: true,
    backgroundColor,
    // A broken image must never abort a preview/print/export.
    onImageErrorHandler: () => undefined,
    filter: (node: HTMLElement) => {
      // Empty-src <img> elements (stale editor artifacts) make html-to-image
      // fetch the document URL itself, which returns text/html and aborts
      // the whole snapshot. They cannot render anyway, so drop them.
      if (node instanceof HTMLImageElement && !(node.currentSrc || node.getAttribute("src"))) {
        return false;
      }
      // Do not include the preview modal or other print-hidden UI elements
      if (node.classList && typeof node.classList.contains === "function") {
        if (node.classList.contains("print:hidden") || node.classList.contains("pdf-preview-modal")) {
          return false;
        }
      }
      return true;
    },
  };

  let snapshot = await createHtmlSnapshot(element, renderOptions);
  let canvas: HTMLCanvasElement | null = null;
  let useSlicedRender = false;

  const disposeSnapshot = () => {
    try {
      snapshot?.capture.dispose?.();
    } catch {
      // Ignore cleanup errors from an already disposed snapshot.
    }
    try {
      snapshot?.renderer.dispose?.();
    } catch {
      // Ignore cleanup errors from an already disposed renderer.
    }
    snapshot = null;
  };

  if (snapshot) {
    const cssWidth = snapshot.capture.width;
    const cssHeight = snapshot.capture.height;
    const expectedWidth = Math.trunc(cssWidth * scale);
    const expectedHeight = Math.trunc(cssHeight * scale);

    if (
      expectedWidth > PRINT_PDF_MAX_CANVAS_DIMENSION ||
      expectedHeight > PRINT_PDF_MAX_CANVAS_DIMENSION
    ) {
      useSlicedRender = true;
    } else {
      try {
        canvas = await snapshot.capture.toCanvas();
      } catch (error) {
        if (typeof Event !== "undefined" && error instanceof Event) {
          console.warn(
            "PDF snapshot failed while loading a resource, retrying without embedded webfonts",
            {
              event: error.type,
              source: describePdfRenderError(error),
            },
          );
          const failedCapture = snapshot.capture;
          const failedRenderer = snapshot.renderer;
          try {
            failedCapture.dispose?.();
            failedRenderer.dispose?.();
          } catch {
            // Continue with the font-free retry.
          }
          snapshot = await createHtmlSnapshot(element, {
            ...renderOptions,
            skipFonts: true,
          });
          if (!snapshot) throw error;
          canvas = await snapshot.capture.toCanvas();
        } else {
          throw error;
        }
      }

      if (
        canvas.width !== expectedWidth ||
        canvas.height !== expectedHeight
      ) {
        // The installed renderer clips/auto-scales canvases above its axis
        // limit. Treat any such dimension change as oversized and capture
        // bounded vertical sections at the original pixel ratio instead.
        useSlicedRender = true;
        canvas = null;
      }
    }

    if (useSlicedRender) {
      const cssWidth = snapshot.capture.width;
      const cssHeight = snapshot.capture.height;
      const renderer = snapshot.renderer;
      // The initial capture only provided dimensions and the renderer. Let it
      // go before rasterizing sections so the full-page SVG/resources are not
      // retained alongside the per-section canvases.
      try {
        snapshot.capture.dispose?.();
      } catch {
        // Ignore capture cleanup errors; renderer disposal still runs below.
      }
      try {
        return await renderSlicedPdfBytes(element, renderer, {
          cssWidth,
          cssHeight,
          orientation,
          marginMm,
          scale,
          multiPage,
          autoFormat,
        });
      } finally {
        try {
          renderer.dispose?.();
        } catch {
          // Ignore cleanup errors from an already disposed renderer.
        }
        snapshot = null;
      }
    }
    disposeSnapshot();
  } else {
    // Compatibility path for legacy html-to-image mocks/builds without the
    // capture/renderer API.
    canvas = await renderLegacyCanvas(element, renderOptions);
  }

  if (!canvas) {
    throw new Error("PDF snapshot produced no canvas");
  }

  const pxToMm = PX_TO_MM;
  const autoWidthMm = (canvas.width / scale) * pxToMm + marginMm * 2;
  const autoHeightMm = (canvas.height / scale) * pxToMm + marginMm * 2;
  const pdfOptFormat: string | [number, number] = autoFormat
    ? [autoWidthMm, autoHeightMm]
    : "a4";
  // jsPDF swaps a custom [w,h] format whenever orientation is "landscape" and
  // h > w (or "portrait" and w > h). Pick orientation from the actual aspect
  // ratio so tall mindmaps are not rotated/swapped and clipped.
  const effectiveOrientation: PdfOrientation = autoFormat
    ? autoWidthMm >= autoHeightMm
      ? "landscape"
      : "portrait"
    : orientation;

  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    orientation: effectiveOrientation,
    unit: "mm",
    format: pdfOptFormat,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const printableWidth = pageWidth - marginMm * 2;
  const printableHeight = pageHeight - marginMm * 2;

  // Draw at the element's true physical size (CSS px → mm at 96 DPI) rather
  // than stretching to the printable width: the export layouts are locked to
  // fixed mm dimensions, so 1:1 keeps 12pt print = 12pt CSS. A narrower
  // printable area simply gets centered (e.g. A4 landscape with 5mm page
  // margins still prints the 281mm-wide lesson content at real size).
  const naturalWidthMm = (canvas.width / scale) * pxToMm;
  const imageWidth = Math.min(naturalWidthMm, printableWidth);
  const imageHeight = (canvas.height * imageWidth) / canvas.width;
  const imageX = marginMm + Math.max(0, (printableWidth - imageWidth) / 2);
  const imageData = canvas.toDataURL("image/png", 1.0);

  // The image is drawn taller than one printable page on multi-page exports.
  // Clip every page to the printable rectangle so the overflow does not paint
  // into the top/bottom margins (or duplicate a strip of the neighbouring
  // page). Clipping keeps a single embedded image for ordinary documents.
  const drawPageImage = (yOffset: number) => {
    pdf.saveGraphicsState();
    try {
      pdf.rect(marginMm, marginMm, printableWidth, printableHeight, null);
      pdf.clip();
      pdf.discardPath();
      pdf.addImage(imageData, "PNG", imageX, yOffset, imageWidth, imageHeight);
    } finally {
      pdf.restoreGraphicsState();
    }
  };

  drawPageImage(marginMm);

  if (multiPage && imageHeight > printableHeight) {
    let remainingHeight = imageHeight - printableHeight;

    while (remainingHeight > 0) {
      pdf.addPage();
      const yOffset = marginMm - (imageHeight - remainingHeight);
      drawPageImage(yOffset);
      remainingHeight -= printableHeight;
    }
  }

  const arrayBuffer = pdf.output("arraybuffer");
  return new Uint8Array(arrayBuffer);
}

interface SliceRenderOptions {
  cssWidth: number;
  cssHeight: number;
  orientation: PdfOrientation;
  marginMm: number;
  scale: number;
  multiPage: boolean;
  autoFormat: boolean;
}

function createSliceHost(
  element: HTMLElement,
  width: number,
  top: number,
  height: number,
): { host: HTMLDivElement; viewport: HTMLDivElement } {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-100000px";
  host.style.top = "0";
  host.style.pointerEvents = "none";
  host.style.zIndex = "-1";

  // Capture a normal-flow viewport rather than the fixed offscreen host so
  // renderers do not need to normalize fixed-root insets on every section.
  const viewport = document.createElement("div");
  viewport.style.width = `${width}px`;
  viewport.style.height = `${height}px`;
  viewport.style.overflow = "hidden";

  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.width = `${width}px`;
  clone.style.minWidth = `${width}px`;
  clone.style.maxWidth = `${width}px`;
  clone.style.transform = `translateY(-${top}px)`;
  clone.style.transformOrigin = "top left";
  clone.style.margin = "0";

  viewport.appendChild(clone);
  host.appendChild(viewport);
  document.body.appendChild(host);
  return { host, viewport };
}

async function renderSlicedPdfBytes(
  element: HTMLElement,
  renderer: Renderer,
  options: SliceRenderOptions,
): Promise<Uint8Array> {
  const {
    cssWidth,
    cssHeight,
    orientation,
    marginMm,
    scale,
    multiPage,
    autoFormat,
  } = options;
  const pxToMm = PX_TO_MM;
  const autoWidthMm = cssWidth * pxToMm + marginMm * 2;
  const autoHeightMm = cssHeight * pxToMm + marginMm * 2;
  const pdfOptFormat: string | [number, number] = autoFormat
    ? [autoWidthMm, autoHeightMm]
    : "a4";
  const effectiveOrientation: PdfOrientation = autoFormat
    ? autoWidthMm >= autoHeightMm
      ? "landscape"
      : "portrait"
    : orientation;
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({
    orientation: effectiveOrientation,
    unit: "mm",
    format: pdfOptFormat,
  });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const printableWidth = pageWidth - marginMm * 2;
  const printableHeight = pageHeight - marginMm * 2;

  const naturalWidthMm = cssWidth * pxToMm;
  const imageWidth = Math.min(naturalWidthMm, printableWidth);
  const scaleToPdf = imageWidth / naturalWidthMm;
  const imageHeight = cssHeight * pxToMm * scaleToPdf;
  const imageX = marginMm + Math.max(0, (printableWidth - imageWidth) / 2);

  const widthPx = Math.max(1, Math.trunc(cssWidth * scale));
  const maxSlicePixelsHeight = Math.trunc(
    (PRINT_PDF_MAX_SLICE_PIXELS - 1) / widthPx,
  );
  const maxSliceCssHeight = Math.floor(
    Math.min(PRINT_PDF_MAX_CANVAS_DIMENSION - 1, maxSlicePixelsHeight) / scale,
  );
  if (maxSliceCssHeight < 1) {
    throw new Error("Requested PDF resolution exceeds the canvas height limit");
  }
  const pageSliceCssHeight =
    multiPage && printableHeight > 0
      ? printableHeight / (pxToMm * scaleToPdf)
      : cssHeight;
  const sliceHeightCss = Math.min(
    maxSliceCssHeight,
    Math.max(1, Math.min(pageSliceCssHeight, cssHeight)),
  );

  const tiles: Array<{
    topCss: number;
    heightCss: number;
    dataUrl: string;
  }> = [];
  let topCss = 0;
  while (topCss < cssHeight - 0.01) {
    const heightCss = Math.min(sliceHeightCss, cssHeight - topCss);
    const { host, viewport } = createSliceHost(element, cssWidth, topCss, heightCss);
    try {
      const tileCanvas = await renderer.toCanvas(viewport);
      const expectedTileWidth = Math.trunc(cssWidth * scale);
      const expectedTileHeight = Math.max(1, Math.trunc(heightCss * scale));
      if (
        tileCanvas.width > PRINT_PDF_MAX_CANVAS_DIMENSION ||
        tileCanvas.height > PRINT_PDF_MAX_CANVAS_DIMENSION ||
        Math.abs(tileCanvas.width - expectedTileWidth) > 1 ||
        Math.abs(tileCanvas.height - expectedTileHeight) > 1
      ) {
        throw new Error(
          `PDF section rendered at ${tileCanvas.width}x${tileCanvas.height}, expected ${expectedTileWidth}x${expectedTileHeight}`,
        );
      }
      tiles.push({
        topCss,
        heightCss,
        dataUrl: tileCanvas.toDataURL("image/png", 1.0),
      });
    } finally {
      host.remove();
    }
    topCss += sliceHeightCss;
  }

  let totalPages = 1;
  if (multiPage && imageHeight > printableHeight) {
    let remainingHeight = imageHeight - printableHeight;
    while (remainingHeight > 0) {
      totalPages += 1;
      remainingHeight -= printableHeight;
    }
  }

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    if (pageIndex > 0) pdf.addPage();
    const pageContentTop = pageIndex * printableHeight;
    const pageContentBottom = pageContentTop + printableHeight;
    pdf.saveGraphicsState();
    try {
      pdf.rect(marginMm, marginMm, printableWidth, printableHeight, null);
      pdf.clip();
      pdf.discardPath();
      for (const tile of tiles) {
        const tileTopMm = tile.topCss * pxToMm * scaleToPdf;
        const tileHeightMm = tile.heightCss * pxToMm * scaleToPdf;
        if (
          tileTopMm < pageContentBottom &&
          tileTopMm + tileHeightMm > pageContentTop
        ) {
          pdf.addImage(
            tile.dataUrl,
            "PNG",
            imageX,
            marginMm + tileTopMm - pageContentTop,
            imageWidth,
            tileHeightMm,
          );
        }
      }
    } finally {
      pdf.restoreGraphicsState();
    }
  }

  const arrayBuffer = pdf.output("arraybuffer");
  return new Uint8Array(arrayBuffer);
}

export async function savePdfToVault({
  pdfBytes,
  fileName,
  vaultPath,
  dialogTitle,
}: SavePdfOptions): Promise<string | null> {
  const exportsDir = await join(vaultPath, "Exports");
  const exportsDirExists = await exists(exportsDir);

  if (!exportsDirExists) {
    await mkdir(exportsDir, { recursive: true });
  }

  const defaultPath = await join(exportsDir, fileName);
  const selectedPath = await save({
    title: dialogTitle,
    defaultPath,
    filters: [
      {
        name: "PDF",
        extensions: ["pdf"],
      },
    ],
  });

  if (!selectedPath) {
    return null;
  }

  // The native save dialog already records the chosen destination in the
  // plugin fs scope; no runtime scope grant call is needed here.
  await writeFile(selectedPath, pdfBytes);
  return selectedPath;
}

export function createPdfBlobUrl(pdfBytes: Uint8Array): string {
  // `slice()` returns a `Uint8Array<ArrayBuffer>` (safe for `BlobPart` under
  // TS 5.7+) without boxing every byte into a JS number array first.
  return URL.createObjectURL(new Blob([pdfBytes.slice()], { type: "application/pdf" }));
}

export function revokePdfBlobUrl(url: string | null): void {
  if (!url) {
    return;
  }

  URL.revokeObjectURL(url);
}

const PRINT_PDF_LOAD_TIMEOUT_MS = 15000;
// The print preview can stay open as long as the user likes; the hidden
// iframe and the blob URL must survive until it is gone. After this safety
// window they are dropped even if `afterprint` never fired at all.
const PRINT_PDF_CLEANUP_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Opens the platform print dialog for a PDF served from a blob URL.
 *
 * Takes ownership of `blobUrl`: it is revoked when the hidden iframe is
 * cleaned up, so callers must not revoke it themselves.
 *
 * On Windows (WebView2) the PDF print preview does not reliably dispatch
 * `afterprint` when the user closes it (long-standing Chromium regression),
 * so the returned promise settles as soon as the preview has been handed
 * off to the platform. Waiting for `afterprint` previously left the UI in a
 * permanent "busy" state and, after an artificial timeout, opened a bogus
 * second print of the whole app. Cleanup is deferred: the iframe and blob
 * URL are removed on `afterprint` (best effort) or after a generous safety
 * timeout.
 */
export async function printPdfBlobUrl(blobUrl: string): Promise<void> {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-10000px";
  iframe.style.top = "0";
  iframe.style.width = "1px";
  iframe.style.height = "1px";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.src = blobUrl;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let removed = false;
    let loadTimer = 0;
    let cleanupTimer = 0;

    const cleanup = () => {
      if (removed) {
        return;
      }
      removed = true;
      window.clearTimeout(loadTimer);
      window.clearTimeout(cleanupTimer);
      window.removeEventListener("afterprint", cleanup);
      iframe.contentWindow?.removeEventListener("afterprint", cleanup);
      iframe.remove();
      revokePdfBlobUrl(blobUrl);
    };

    const settle = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;

      if (error) {
        cleanup();
        reject(error);
        return;
      }

      resolve();
    };

    loadTimer = window.setTimeout(
      () => settle(new PdfExportError("pdfExport.printDialogTimeout")),
      PRINT_PDF_LOAD_TIMEOUT_MS,
    );

    iframe.onload = () => {
      if (settled) {
        return;
      }
      window.clearTimeout(loadTimer);

      try {
        const frameWindow = iframe.contentWindow;
        if (!frameWindow) {
          settle(new PdfExportError("pdfExport.printWindowAccess"));
          return;
        }

        // Register cleanup hooks before printing: some environments fire
        // `afterprint` on the main window instead of inside the iframe.
        frameWindow.addEventListener("afterprint", cleanup, { once: true });
        window.addEventListener("afterprint", cleanup, { once: true });
        cleanupTimer = window.setTimeout(cleanup, PRINT_PDF_CLEANUP_TIMEOUT_MS);

        frameWindow.focus();
        frameWindow.print();
        settle();
      } catch (error) {
        settle(error instanceof Error ? error : new Error(String(error)));
      }
    };

    iframe.onerror = () => {
      settle(new PdfExportError("pdfExport.printLoad"));
    };

    document.body.appendChild(iframe);
  });
}

export async function printCurrentWindow(additionalBodyClassNames: string[] = []): Promise<void> {
  const { body } = document;
  additionalBodyClassNames.forEach((className) => body.classList.add(className));

  await new Promise<void>((resolve) => {
    let finished = false;

    const complete = () => {
      if (finished) {
        return;
      }
      finished = true;
      window.removeEventListener("afterprint", onAfterPrint);
      resolve();
    };

    const onAfterPrint = () => complete();
    window.addEventListener("afterprint", onAfterPrint, { once: true });

    try {
      // Keep print call in the same click call stack as much as possible.
      window.print();
    } finally {
      // Fallback for environments that don't emit afterprint reliably.
      setTimeout(() => complete(), 1800);
    }
  });

  additionalBodyClassNames.forEach((className) => body.classList.remove(className));
}