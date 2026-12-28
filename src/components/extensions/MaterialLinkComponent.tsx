import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import { File, ExternalLink, Trash2, Folder, Eye, FolderOpen } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { createImageBlobUrl } from "../../utils/filePreview";
import { resolveVaultMaterialPath } from "../../utils/vaultMaterialPath";
import { useAppStore } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { clampContextMenuPosition } from "../../utils/contextMenu";
import { FilePreviewBody, PreviewDialog } from "../ui/PreviewDialog";

interface LinkContextMenuState {
  x: number;
  y: number;
}

export function MaterialLinkComponent(props: NodeViewProps) {
  const { t } = useTranslation();
  const vaultPath = useAppStore((s) => s.vaultPath);
  const filePath = String(props.node.attrs.filePath ?? props.node.attrs.fileName ?? "");
  const fileName = filePath ? filePath.split("/").pop() || filePath : t("editor.materialLink.material");
  const itemType = props.node.attrs.itemType === "folder" ? "folder" : "file";
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewHtmlSrc, setPreviewHtmlSrc] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<LinkContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const previewRequestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewRequestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const closeMenu = () => setContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };

    const onPointerDown = (e: MouseEvent) => {
      if (e.button === 2) return;
      if (contextMenuRef.current?.contains(e.target as Element)) return;
      closeMenu();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [contextMenu]);

  const extension = useMemo(() => {
    const ext = fileName.split(".").pop();
    return (ext || "").toLowerCase();
  }, [fileName]);

  const previewKind = useMemo<"pdf" | "image" | "text" | null>(() => {
    if (itemType === "folder") {
      return null;
    }

    if (extension === "pdf") {
      return "pdf";
    }

    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(extension)) {
      return "image";
    }

    if (["txt", "md", "json", "csv", "log", "js", "jsx", "ts", "tsx", "html", "css"].includes(extension)) {
      return "text";
    }

    return null;
  }, [extension, itemType]);

  const resolveMaterialPath = async (): Promise<string | null> => {
    if (!vaultPath || !filePath) {
      return null;
    }

    return resolveVaultMaterialPath(vaultPath, filePath);
  };

  const handleOpen = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) {
      if (vaultPath) alert(t("editor.materialLink.pathNotFound", { path: filePath }));
      return;
    }

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alert(t("editor.materialLink.pathNotFound", { path: filePath }));
        return;
      }
      await invoke("open_file_in_default_app", { path: fullPath });
    } catch (error) {
      console.error("Failed to open file", error);
      alert(t("editor.materialLink.couldNotOpen"));
    }
  };

  const handleReveal = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) {
      if (vaultPath) alert(t("editor.materialLink.pathNotFound", { path: filePath }));
      return;
    }

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alert(t("editor.materialLink.pathNotFound", { path: filePath }));
        return;
      }
      await invoke("reveal_item_in_file_manager", { path: fullPath });
    } catch (error) {
      console.error("Failed to reveal file", error);
      alert(t("editor.materialLink.couldNotReveal"));
    }
  };

  const handlePreview = async () => {
    const requestId = ++previewRequestRef.current;
    const isStale = () => requestId !== previewRequestRef.current || !mountedRef.current;
    const fullPath = await resolveMaterialPath();
    if (isStale()) return;
    if (!fullPath) {
      if (!vaultPath) return;
      setPreviewError(t("editor.materialLink.pathNotFound", { path: filePath }));
      setPreviewOpen(true);
      return;
    }

    setPreviewError(null);
    setPreviewHtmlSrc(null);
    setPreviewText(null);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }

    try {
      const isPresent = await exists(fullPath);
      if (isStale()) return;
      if (!isPresent) {
        setPreviewError(t("editor.materialLink.pathNotFound", { path: filePath }));
        setPreviewOpen(true);
        return;
      }

      if (!previewKind) {
        setPreviewError(t("editor.materialLink.previewNotAvailable"));
        setPreviewOpen(true);
        return;
      }

      if (previewKind === "text") {
        const content = await readTextFile(fullPath);
        if (isStale()) return;
        setPreviewText(content);
        setPreviewOpen(true);
        return;
      }

      if (previewKind === "pdf") {
        const bytes = await readFile(fullPath);
        if (isStale()) return;
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        if (isStale()) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        setPreviewBlobUrl(blobUrl);
        setPreviewHtmlSrc(blobUrl);
        setPreviewOpen(true);
        return;
      }

      const blobUrl = await createImageBlobUrl(fullPath);
      if (isStale()) {
        URL.revokeObjectURL(blobUrl);
        return;
      }
      setPreviewBlobUrl(blobUrl);
      setPreviewHtmlSrc(blobUrl);
      setPreviewOpen(true);
    } catch (error) {
      if (isStale()) return;
      console.error("Failed to preview file", error);
      setPreviewError(t("editor.materialLink.couldNotLoadPreview"));
      setPreviewOpen(true);
    }
  };

  const handleDelete = () => {
    props.deleteNode();
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const position = clampContextMenuPosition(event.clientX, event.clientY, {
      estimatedWidth: 210,
      estimatedHeight: 170,
    });
    setContextMenu(position);
  };

  const closeContextMenu = () => setContextMenu(null);

  const closePreview = () => {
    setPreviewOpen(false);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
  };

  return (
    <NodeViewWrapper as="span" className="inline-flex max-w-full align-middle my-1 mx-0.5">
      <span
        onContextMenu={handleContextMenu}
        onDoubleClick={() => {
          closeContextMenu();
          void handlePreview();
        }}
        className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[var(--tp-bg-2)] border border-[var(--tp-b-2)] rounded-lg hover:border-[color:var(--tp-accent)] transition-all shadow-sm cursor-pointer"
        style={{ maxWidth: "min(24rem, 100%)" }}
        title={t("editor.materialLink.tooltip", { name: filePath || fileName })}
      >
        {itemType === "folder" ? (
          <Folder className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
        ) : (
          <File className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
        )}
        <span
          className="text-[13px] text-[var(--tp-t-1)] font-medium truncate min-w-0 max-w-[18rem]"
          title={filePath || fileName}
        >
          {fileName}
        </span>
      </span>

      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          className="tp-context-menu tp-context-menu--legacy fixed z-[var(--tp-z-dialog)]"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={(event) => event.stopPropagation()}
        >
          <button onClick={() => { closeContextMenu(); void handlePreview(); }}>
            <Eye className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t("editor.materialLink.contextMenuPreview")}</span>
          </button>
          <button onClick={() => { closeContextMenu(); void handleOpen(); }}>
            <ExternalLink className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t("editor.materialLink.contextMenuOpen")}</span>
          </button>
          <button onClick={() => { closeContextMenu(); void handleReveal(); }}>
            <FolderOpen className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t("editor.materialLink.contextMenuReveal")}</span>
          </button>
          <div className="h-px" />
          <button
            onClick={() => { closeContextMenu(); handleDelete(); }}
            className="text-red-400"
          >
            <Trash2 className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t("editor.materialLink.contextMenuRemove")}</span>
          </button>
        </div>,
        document.body
      )}

      <PreviewDialog
        open={previewOpen}
        onClose={() => {
          closeContextMenu();
          closePreview();
        }}
        title={fileName}
        closeLabel={t("materialPreview.close")}
        size="5xl"
        reclaimIframeFocus={previewKind === "pdf"}
      >
        <FilePreviewBody
          title={fileName}
          kind={previewKind}
          src={previewHtmlSrc}
          text={previewText}
          error={previewError}
          emptyFileLabel={t("editor.materialLink.emptyFile")}
        />
      </PreviewDialog>
    </NodeViewWrapper>
  );
}
