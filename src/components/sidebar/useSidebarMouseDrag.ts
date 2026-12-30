import { useCallback, useEffect, useRef, useState } from "react";
import type { VaultRoot } from "../../store";
import {
  getSidebarFileRows,
  getVaultFolderPath,
  vaultItemOrderKey,
} from "./sidebarTreeSearch";

interface UseSidebarMouseDragParams {
  moveVaultPath: (root: VaultRoot, sourceRelative: string, targetFolderRelative: string) => Promise<void>;
  setVaultItemOrder: (folderPath: string, orderedItemKeys: string[]) => Promise<void>;
}

interface DropIndicator {
  folderPath: string;
  index: number;
}

function sameIndicator(a: DropIndicator | null, b: DropIndicator | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.folderPath === b.folderPath && a.index === b.index;
}

/**
 * Mouse-based drag-and-drop for reordering files within a sidebar folder or
 * moving them into another folder (HTML5 dragstart is unreliable in WKWebView).
 *
 * Performance: drop targets are measured once when dragging starts (and again
 * on scroll/resize), the ghost moves via a composited transform, hit-testing is
 * throttled to one update per animation frame, and React state only updates
 * when the hovered folder / drop indicator value actually changes.
 */
export function useSidebarMouseDrag({
  moveVaultPath,
  setVaultItemOrder,
}: UseSidebarMouseDragParams) {
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [vaultItemDragActive, setVaultItemDragActive] = useState(false);
  const [sidebarDropIndicator, setSidebarDropIndicator] = useState<{
    folderPath: string;
    index: number;
  } | null>(null);
  const sidebarDropIndicatorRef = useRef<{
    folderPath: string;
    index: number;
  } | null>(null);
  // Fallback for WKWebView/Safari: custom MIME types are stripped from dataTransfer in drop events
  const vaultDragPayloadRef = useRef<{ root: VaultRoot; relativePath: string } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const startSidebarMouseDrag = useCallback((
    e: React.MouseEvent,
    root: VaultRoot,
    relativePath: string,
    label: string,
  ) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    document.body.classList.add("tp-is-grabbing");
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let ghost: HTMLDivElement | null = null;
    const sourceFolderPath = getVaultFolderPath(relativePath);
    const sourceKey = vaultItemOrderKey(root, relativePath);
    sidebarDropIndicatorRef.current = null;
    setSidebarDropIndicator(null);

    let frame = 0;
    let measureFrame = 0;
    let latestX = startX;
    let latestY = startY;
    let lastDragOverFolder: string | null = null;
    let lastIndicator: DropIndicator | null = null;
    let folderRects: { path: string; rect: DOMRect }[] = [];
    let explorerPanelRect: DOMRect | null = null;
    let sourceRowRects: { key: string; rect: DOMRect }[] = [];

    const measureDropTargets = () => {
      folderRects = [];
      for (const el of document.querySelectorAll<HTMLElement>("[data-folder-path]")) {
        const folderPath = el.getAttribute("data-folder-path");
        if (folderPath !== null) {
          folderRects.push({ path: folderPath, rect: el.getBoundingClientRect() });
        }
      }
      const panel = document.querySelector<HTMLElement>("[data-explorer-panel]");
      explorerPanelRect = panel ? panel.getBoundingClientRect() : null;
      sourceRowRects = getSidebarFileRows(sourceFolderPath).map((row) => ({
        key: row.dataset.vaultFileKey || "",
        rect: row.getBoundingClientRect(),
      }));
    };

    const scheduleMeasure = () => {
      if (measureFrame !== 0) return;
      measureFrame = window.requestAnimationFrame(() => {
        measureFrame = 0;
        measureDropTargets();
      });
    };

    const findFolderPathAtPoint = (x: number, y: number): string | null => {
      for (const { path, rect } of folderRects) {
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return path;
        }
      }
      return null;
    };

    const isInExplorerPanel = (x: number, y: number): boolean => {
      const rect = explorerPanelRect;
      if (!rect) return false;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };

    const getInsertIndexFromCache = (y: number): number => {
      for (let index = 0; index < sourceRowRects.length; index += 1) {
        const rect = sourceRowRects[index].rect;
        if (y < rect.top + rect.height / 2) {
          return index;
        }
      }
      return sourceRowRects.length;
    };

    const placeGhost = (x: number, y: number) => {
      if (!ghost) return;
      ghost.style.transform = `translate3d(${x + 14}px, ${y - 10}px, 0)`;
    };

    const updateDrag = (x: number, y: number) => {
      if (!dragging || !ghost) return;
      placeGhost(x, y);

      const hoveredFolder = findFolderPathAtPoint(x, y);
      const nextDragOverFolder = hoveredFolder ? `unified:d:${hoveredFolder}:` : null;
      if (nextDragOverFolder !== lastDragOverFolder) {
        lastDragOverFolder = nextDragOverFolder;
        setDragOverFolder(nextDragOverFolder);
      }

      let indicator: DropIndicator | null = null;
      if (hoveredFolder === null && isInExplorerPanel(x, y) && sourceRowRects.length > 0) {
        const firstTop = sourceRowRects[0].rect.top;
        const lastBottom = sourceRowRects[sourceRowRects.length - 1].rect.bottom;
        if (y >= firstTop - 10 && y <= lastBottom + 10) {
          indicator = {
            folderPath: sourceFolderPath,
            index: getInsertIndexFromCache(y),
          };
        }
      }

      if (!sameIndicator(indicator, lastIndicator)) {
        lastIndicator = indicator;
        sidebarDropIndicatorRef.current = indicator;
        setSidebarDropIndicator(indicator);
      }
    };

    const scheduleUpdate = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateDrag(latestX, latestY);
      });
    };

    const onMouseMove = (ev: MouseEvent) => {
      latestX = ev.clientX;
      latestY = ev.clientY;
      if (!dragging) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.sqrt(dx * dx + dy * dy) <= 5) return;
        dragging = true;
        setVaultItemDragActive(true);
        vaultDragPayloadRef.current = { root, relativePath };
        ghost = document.createElement("div");
        Object.assign(ghost.style, {
          position: "fixed",
          left: "0",
          top: "0",
          pointerEvents: "none",
          zIndex: "9999",
          background: "var(--tp-bg-3, #262626)",
          border: "1px solid var(--tp-b-2, #353535)",
          borderRadius: "6px",
          padding: "4px 10px",
          fontSize: "13px",
          fontWeight: "500",
          color: "var(--tp-t-1, #f5f5f5)",
          whiteSpace: "nowrap",
          boxShadow: "0 8px 24px rgba(0,0,0,0.52)",
          opacity: "0.95",
          userSelect: "none",
          willChange: "transform",
        });
        ghost.textContent = label;
        document.body.appendChild(ghost);
        placeGhost(ev.clientX, ev.clientY);
        measureDropTargets();
        document.addEventListener("scroll", scheduleMeasure, true);
        window.addEventListener("resize", scheduleMeasure);
      }
      scheduleUpdate();
    };

    function removeDragListeners() {
      document.body.classList.remove("tp-is-grabbing");
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("blur", cancelDrag);
      if (frame !== 0) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (measureFrame !== 0) {
        window.cancelAnimationFrame(measureFrame);
        measureFrame = 0;
      }
    }

    function cancelDrag() {
      removeDragListeners();
      if (dragCleanupRef.current === cancelDrag) {
        dragCleanupRef.current = null;
      }
      if (ghost) {
        ghost.remove();
        ghost = null;
      }
      lastDragOverFolder = null;
      lastIndicator = null;
      setDragOverFolder(null);
      setVaultItemDragActive(false);
      sidebarDropIndicatorRef.current = null;
      setSidebarDropIndicator(null);
      vaultDragPayloadRef.current = null;
    }

    const onMouseUp = (ev: MouseEvent) => {
      if (dragging) {
        // Resolve the final hover/indicator synchronously; a pending rAF may
        // not have processed the last mousemove before mouseup.
        measureDropTargets();
        updateDrag(ev.clientX, ev.clientY);
      }
      removeDragListeners();
      if (dragCleanupRef.current === cancelDrag) {
        dragCleanupRef.current = null;
      }
      if (ghost) {
        ghost.remove();
        ghost = null;
      }
      lastDragOverFolder = null;
      lastIndicator = null;
      setDragOverFolder(null);
      setVaultItemDragActive(false);

      const dropIndicator = sidebarDropIndicatorRef.current;
      sidebarDropIndicatorRef.current = null;
      setSidebarDropIndicator(null);

      const payload = vaultDragPayloadRef.current;
      vaultDragPayloadRef.current = null;
      if (!dragging || !payload) return;

      let targetFolder = findFolderPathAtPoint(ev.clientX, ev.clientY);
      if (targetFolder === null && !dropIndicator) {
        const hoveredElement = document.elementFromPoint(
          ev.clientX,
          ev.clientY,
        ) as HTMLElement | null;
        const hoveredFileRow = hoveredElement?.closest<HTMLElement>(
          "[data-vault-file-key]",
        );
        if (hoveredFileRow) {
          targetFolder = hoveredFileRow.dataset.vaultFileFolder ?? "";
        }
      }

      if (targetFolder !== null) {
        // Dropping on a folder row (or a file row in another folder) moves
        // the item into that folder; no insertion line is shown here.
        void moveVaultPath(payload.root, payload.relativePath, targetFolder);
        return;
      }

      if (dropIndicator && dropIndicator.folderPath === sourceFolderPath) {
        const keys = sourceRowRects.map((row) => row.key).filter(Boolean);
        const sourceIndex = keys.indexOf(sourceKey);

        if (sourceIndex >= 0) {
          const reordered = keys.filter((key) => key !== sourceKey);
          let insertIndex = dropIndicator.index;
          if (insertIndex > sourceIndex) insertIndex -= 1;
          insertIndex = Math.max(0, Math.min(insertIndex, reordered.length));
          reordered.splice(insertIndex, 0, sourceKey);

          if (reordered.join("\n") !== keys.join("\n")) {
            void setVaultItemOrder(sourceFolderPath, reordered);
          }
          return;
        }
      }

      if (isInExplorerPanel(ev.clientX, ev.clientY)) {
        // Dropped in the sidebar but not on any folder row -> move to root
        void moveVaultPath(payload.root, payload.relativePath, "");
      }
    };

    dragCleanupRef.current = cancelDrag;
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", cancelDrag);
  }, [moveVaultPath, setVaultItemOrder]);

  return {
    dragOverFolder,
    setDragOverFolder,
    vaultItemDragActive,
    sidebarDropIndicator,
    vaultDragPayloadRef,
    startSidebarMouseDrag,
  };
}
