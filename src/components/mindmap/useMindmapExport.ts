import { useEffect, useState, type RefObject } from "react";
import { getNodesBounds, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import { type as osType } from "@tauri-apps/plugin-os";
import { useTranslation } from "../../i18n/useTranslation";
import {
  createPdfBlobUrl,
  describePdfRenderError,
  PdfExportError,
  PRINT_PDF_PIXEL_RATIO,
  printCurrentWindow,
  printPdfBlobUrl,
  renderElementToPdfBytes,
  revokePdfBlobUrl,
  savePdfToVault,
} from "../../utils/pdfExport";
import { sanitizeLessonFileStem } from "../../utils/lessonFileName";
import { alertT } from "../../store/helpers";

interface UseMindmapExportParams {
  vaultPath: string | null;
  activeFilePath: string | null;
  flowInstance: ReactFlowInstance<Node, Edge> | null;
  nodes: Node[];
  mindmapSurfaceRef: RefObject<HTMLDivElement | null>;
  clearUiOverlays: () => void;
  clearMaterialPreview: () => void;
}

export function useMindmapExport({
  vaultPath,
  activeFilePath,
  flowInstance,
  nodes,
  mindmapSurfaceRef,
  clearUiOverlays,
  clearMaterialPreview,
}: UseMindmapExportParams) {
  const { t } = useTranslation();
  const [isPdfBusy, setIsPdfBusy] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      revokePdfBlobUrl(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  const createMindmapPdf = async (): Promise<{ pdfBytes: Uint8Array; fileName: string }> => {
    clearUiOverlays();
    clearMaterialPreview();

    const sourceElement =
      mindmapSurfaceRef.current || document.getElementById("mindmap-export-surface");
    if (!sourceElement) {
      throw new Error(t("mindmap.alerts.noCanvas"));
    }

    const exportHost = document.createElement("div");
    exportHost.style.position = "fixed";
    exportHost.style.left = "-100000px";
    exportHost.style.top = "0";
    exportHost.style.pointerEvents = "none";
    exportHost.style.opacity = "0";
    exportHost.style.zIndex = "-1";

    const clonedElement = sourceElement.cloneNode(true) as HTMLElement;
    clonedElement.classList.add("tp-mindmap-export-clone");

    let exportWidth = 1100;
    let exportHeight = 650;

    if (flowInstance && nodes.length > 0) {
      const bounds = getNodesBounds(flowInstance.getNodes());
      const minPadding = 100;

      exportWidth = Math.max(bounds.width + minPadding * 2, 1100);
      exportHeight = Math.max(bounds.height + minPadding * 2, 650);

      const paddingX = (exportWidth - bounds.width) / 2;
      const paddingY = (exportHeight - bounds.height) / 2;

      const viewportNode = clonedElement.querySelector(".react-flow__viewport") as HTMLElement;
      if (viewportNode) {
        viewportNode.style.transform = `translate(${-bounds.x + paddingX}px, ${-bounds.y + paddingY}px) scale(1)`;
      }
    } else {
      const sourceRect = sourceElement.getBoundingClientRect();
      exportWidth = Math.max(sourceRect.width, sourceElement.scrollWidth, 1100);
      exportHeight = Math.max(sourceRect.height, sourceElement.scrollHeight, 650);
    }

    clonedElement.style.width = `${exportWidth}px`;
    clonedElement.style.height = `${exportHeight}px`;

    clonedElement
      .querySelectorAll<HTMLElement>(
        ".react-flow__controls, .react-flow__background, .react-flow__attribution, .react-flow__panel",
      )
      .forEach((node) => {
        node.style.display = "none";
      });

    exportHost.appendChild(clonedElement);
    document.body.appendChild(exportHost);

    try {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });

      const stem = (activeFilePath?.split(/[\/\\]/).pop() || "mindmap").replace(
        /\.json$/i,
        "",
      );
      const baseName = sanitizeLessonFileStem(stem).replace(/\s+/g, "-") || "mindmap";
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");

      const pdfBytes = await renderElementToPdfBytes(clonedElement, {
        orientation: "landscape",
        marginMm: 5,
        scale: PRINT_PDF_PIXEL_RATIO,
        backgroundColor: "#ffffff",
        multiPage: false,
        autoFormat: true,
      });
      return { pdfBytes, fileName: `${baseName}-${stamp}.pdf` };
    } finally {
      exportHost.remove();
    }
  };

  const handleExportPDF = async () => {
    if (!vaultPath) {
      alertT("mindmap.alerts.pleaseOpenVault");
      return;
    }

    setIsPdfBusy(true);

    try {
      const { pdfBytes, fileName } = await createMindmapPdf();

      const savedPath = await savePdfToVault({
        pdfBytes,
        fileName,
        vaultPath,
        dialogTitle: t("mindmap.alerts.exportDialogTitle"),
      });

      if (savedPath) {
        alertT("mindmap.alerts.exportedSuccessfully", undefined, "info");
      }
    } catch (error) {
      console.error("Mindmap PDF export failed:", error);
      alertT("mindmap.alerts.exportFailed", {
        error:
          error instanceof PdfExportError
            ? t(error.messageKey)
            : describePdfRenderError(error),
      });
    } finally {
      setIsPdfBusy(false);
    }
  };

  const handlePreviewPDF = async () => {
    setIsPdfBusy(true);

    try {
      const { pdfBytes } = await createMindmapPdf();
      const nextUrl = createPdfBlobUrl(pdfBytes);
      setPdfPreviewUrl((previous) => {
        revokePdfBlobUrl(previous);
        return nextUrl;
      });
    } catch (error) {
      console.error("Mindmap PDF preview failed:", error);
      alertT("mindmap.alerts.previewFailed", { error: describePdfRenderError(error) });
    } finally {
      setIsPdfBusy(false);
    }
  };

  const handlePrintPDF = async () => {
    if (!vaultPath) {
      alertT("mindmap.alerts.pleaseOpenVault");
      return;
    }

    setIsPdfBusy(true);

    try {
      clearUiOverlays();

      const { pdfBytes, fileName } = await createMindmapPdf();

      if (osType() === "windows") {
        // printPdfBlobUrl owns the blob URL lifecycle (it keeps it alive
        // while the print preview is open and revokes it on cleanup), so no
        // manual revoke here.
        try {
          await printPdfBlobUrl(createPdfBlobUrl(pdfBytes));
          return;
        } catch (printError) {
          console.warn(
            "Mindmap PDF blob print failed on Windows, falling back to webview print dialog.",
            printError,
          );
          await printCurrentWindow();
          return;
        }
      }

      const { tempDir, join } = await import("@tauri-apps/api/path");
      const { writeFile } = await import("@tauri-apps/plugin-fs");
      const { invoke } = await import("@tauri-apps/api/core");

      const sysTempDir = await tempDir();
      const tempPdfPath = await join(sysTempDir, fileName);

      await writeFile(tempPdfPath, pdfBytes);
      try {
        await invoke("print_pdf_file", { path: tempPdfPath });
      } finally {
        const { remove } = await import("@tauri-apps/plugin-fs");
        await remove(tempPdfPath).catch(() => {});
      }
    } catch (error) {
      console.error("Mindmap PDF print failed:", error);
      alertT("mindmap.alerts.printFailed", {
        error:
          error instanceof PdfExportError
            ? t(error.messageKey)
            : describePdfRenderError(error),
      });
    } finally {
      setIsPdfBusy(false);
    }
  };

  return {
    isPdfBusy,
    pdfPreviewUrl,
    setPdfPreviewUrl,
    handleExportPDF,
    handlePreviewPDF,
    handlePrintPDF,
  };
}
