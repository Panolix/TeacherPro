import { useCallback, useEffect, useRef, useState } from "react";
import type { VaultRoot } from "../../store";
import {
  getSidebarFileKeys,
  getSidebarFileRows,
  getSidebarInsertIndex,
  getVaultFolderPath,
  vaultItemOrderKey,
} from "./sidebarTreeSearch";

interface UseSidebarMouseDragParams {
  moveVaultPath: (root: VaultRoot, sourceRelative: string, targetFolderRelative: string) => Promise<void>;
  setVaultItemOrder: (folderPath: string, orderedItemKeys: string[]) => Promise<void>;
}

/**
 * Mouse-based drag-and-drop for reordering files within a sidebar folder or
 * moving them into another folder (HTML5 dragstart is unreliable in WKWebView).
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
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let ghost: HTMLDivElement | null = null;
    const sourceFolderPath = getVaultFolderPath(relativePath);
    const sourceKey = vaultItemOrderKey(root, relativePath);
    sidebarDropIndicatorRef.current = null;
    setSidebarDropIndicator(null);

    const findFolderPathAtPoint = (x: number, y: number): string | null => {
      const els = document.querySelectorAll<HTMLElement>("[data-folder-path]");
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          return el.getAttribute("data-folder-path");
        }
      }
      return null;
    };

    const isInExplorerPanel = (x: number, y: number): boolean => {
      const panel = document.querySelector<HTMLElement>("[data-explorer-panel]");
      if (!panel) return false;
      const r = panel.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };

    const onMouseMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging && Math.sqrt(dx * dx + dy * dy) > 5) {
        dragging = true;
        setVaultItemDragActive(true);
        vaultDragPayloadRef.current = { root, relativePath };
        ghost = document.createElement("div");
        Object.assign(ghost.style, {
          position: "fixed",
          pointerEvents: "none",
          zIndex: "9999",
          background: "var(--tp-bg-3, #2a2a2a)",
          border: "2px solid var(--tp-accent, #2d86a5)",
          borderRadius: "6px",
          padding: "4px 10px",
          fontSize: "12px",
          fontWeight: "600",
          color: "var(--tp-t-1, #fff)",
          whiteSpace: "nowrap",
          boxShadow: "0 6px 20px rgba(0,0,0,0.6)",
          opacity: "0.95",
          userSelect: "none",
        });
        ghost.textContent = label;
        document.body.appendChild(ghost);
      }

      if (dragging && ghost) {
        ghost.style.left = `${ev.clientX + 14}px`;
        ghost.style.top = `${ev.clientY - 10}px`;

        const hoveredFolder = findFolderPathAtPoint(ev.clientX, ev.clientY);
        setDragOverFolder(hoveredFolder ? `unified:d:${hoveredFolder}:` : null);

        let indicator: { folderPath: string; index: number } | null = null;
        if (hoveredFolder === null && isInExplorerPanel(ev.clientX, ev.clientY)) {
          const rows = getSidebarFileRows(sourceFolderPath);
          if (rows.length > 0) {
            const firstTop = rows[0].getBoundingClientRect().top;
            const lastBottom = rows[rows.length - 1].getBoundingClientRect().bottom;
            if (ev.clientY >= firstTop - 10 && ev.clientY <= lastBottom + 10) {
              indicator = {
                folderPath: sourceFolderPath,
                index: getSidebarInsertIndex(sourceFolderPath, ev.clientY),
              };
            }
          }
        }

        sidebarDropIndicatorRef.current = indicator;
        setSidebarDropIndicator(indicator);
      }
    };

    function removeMouseListeners() {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", cancelDrag);
    }

    function cancelDrag() {
      removeMouseListeners();
      if (dragCleanupRef.current === cancelDrag) {
        dragCleanupRef.current = null;
      }
      if (ghost) {
        ghost.remove();
        ghost = null;
      }
      setDragOverFolder(null);
      setVaultItemDragActive(false);
      sidebarDropIndicatorRef.current = null;
      setSidebarDropIndicator(null);
      vaultDragPayloadRef.current = null;
    }

    const onMouseUp = (ev: MouseEvent) => {
      removeMouseListeners();
      if (dragCleanupRef.current === cancelDrag) {
        dragCleanupRef.current = null;
      }
      if (ghost) {
        ghost.remove();
        ghost = null;
      }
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
        const keys = getSidebarFileKeys(sourceFolderPath);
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
