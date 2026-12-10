import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { File, ExternalLink, Trash2, Folder, Eye, FolderOpen, X } from "lucide-react";
import { join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { createImageBlobUrl } from "../../utils/filePreview";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppStore } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";

interface LinkContextMenuState {
  x: number;
  y: number;
}

function clampMenuToViewport(
  x: number,
  y: number,
  estimatedWidth: number,
  estimatedHeight: number,
  padding = 8,
): LinkContextMenuState {
  return {
    x: Math.max(padding, Math.min(x, window.innerWidth - estimatedWidth - padding)),
    y: Math.max(padding, Math.min(y, window.innerHeight - estimatedHeight - padding)),
  };
}

const MaterialLinkComponent = (props: NodeViewProps) => {
  const { t } = useTranslation();
  const vaultPath = useAppStore((s) => s.vaultPath);
  const filePath = String(props.node.attrs.filePath ?? props.node.attrs.fileName ?? "");
  const fileName = filePath ? filePath.split("/").pop() || filePath : t('editor.materialLink.material');
  const itemType = props.node.attrs.itemType === "folder" ? "folder" : "file";
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewHtmlSrc, setPreviewHtmlSrc] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<LinkContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const previewModalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setPreviewOpen(false);
        if (previewBlobUrl) {
          URL.revokeObjectURL(previewBlobUrl);
          setPreviewBlobUrl(null);
        }
      }
    };

    const onPointerDown = (e: MouseEvent) => {
      // Don't close on right-click (contextmenu will handle opening)
      if (e.button === 2) return;
      // Don't close if clicking inside the menu
      if (contextMenuRef.current?.contains(e.target as Element)) return;
      closeMenu();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", closeOnEscape, true);

    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [previewBlobUrl]);

  useEffect(() => {
    if (!previewOpen) {
      return;
    }

    requestAnimationFrame(() => {
      previewModalRef.current?.focus();
    });
  }, [previewOpen]);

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

    if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension)) {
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

    const pathSegments = filePath.split("/").filter(Boolean);
    return join(vaultPath, "Materials", ...pathSegments);
  };

  const handleOpen = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) return;

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alert(t('editor.materialLink.pathNotFound', { path: filePath }));
        return;
      }
      await invoke("open_file_in_default_app", { path: fullPath });
    } catch (error) {
      console.error("Failed to open file", error);
      alert(t('editor.materialLink.couldNotOpen'));
    }
  };

  const handleReveal = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) return;

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alert(t('editor.materialLink.pathNotFound', { path: filePath }));
        return;
      }
      await invoke("reveal_item_in_file_manager", { path: fullPath });
    } catch (error) {
      console.error("Failed to reveal file", error);
      alert(t('editor.materialLink.couldNotReveal'));
    }
  };

  const handlePreview = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) return;

    setPreviewError(null);
    setPreviewHtmlSrc(null);
    setPreviewText(null);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        setPreviewError(t('editor.materialLink.pathNotFound', { path: filePath }));
        setPreviewOpen(true);
        return;
      }

      if (!previewKind) {
        setPreviewError(t('editor.materialLink.previewNotAvailable'));
        setPreviewOpen(true);
        return;
      }

      if (previewKind === "text") {
        const content = await readTextFile(fullPath);
        setPreviewText(content);
        setPreviewOpen(true);
        return;
      }

      if (previewKind === "pdf") {
        const bytes = await readFile(fullPath);
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        setPreviewBlobUrl(blobUrl);
        setPreviewHtmlSrc(blobUrl);
        setPreviewOpen(true);
        return;
      }

      const blobUrl = await createImageBlobUrl(fullPath);
      setPreviewBlobUrl(blobUrl);
      setPreviewHtmlSrc(blobUrl);
      setPreviewOpen(true);
    } catch (error) {
      console.error("Failed to preview file", error);
      setPreviewError(t('editor.materialLink.couldNotLoadPreview'));
      setPreviewOpen(true);
    }
  };

  const handleDelete = () => {
    props.deleteNode();
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const position = clampMenuToViewport(event.clientX, event.clientY, 210, 170);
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
        className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[#222] border border-[#333] rounded-lg hover:border-[color:var(--tp-accent)] transition-all shadow-sm cursor-pointer"
        style={{ maxWidth: "min(24rem, 100%)" }}
        title={t('editor.materialLink.tooltip', { name: filePath || fileName })}
      >
        {itemType === "folder" ? (
          <Folder className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
        ) : (
          <File className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
        )}
        <span
          className="text-[13px] text-gray-200 font-medium truncate min-w-0 max-w-[18rem]"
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
            <span style={{ flex: 1 }}>{t('editor.materialLink.contextMenuPreview')}</span>
          </button>
          <button onClick={() => { closeContextMenu(); void handleOpen(); }}>
            <ExternalLink className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t('editor.materialLink.contextMenuOpen')}</span>
          </button>
          <button onClick={() => { closeContextMenu(); void handleReveal(); }}>
            <FolderOpen className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t('editor.materialLink.contextMenuReveal')}</span>
          </button>
          <div className="h-px" />
          <button
            onClick={() => { closeContextMenu(); handleDelete(); }}
            className="text-red-400"
          >
            <Trash2 className="w-4 h-4" />
            <span style={{ flex: 1 }}>{t('editor.materialLink.contextMenuRemove')}</span>
          </button>
        </div>,
        document.body
      )}

      {previewOpen && createPortal(
        <div
          className="fixed inset-0 z-[var(--tp-z-modal)] bg-black/60 flex items-center justify-center p-6"
          onMouseDown={() => {
            closeContextMenu();
            closePreview();
          }}
        >
          <div
            ref={previewModalRef}
            tabIndex={-1}
            className="w-full max-w-5xl max-h-[88vh] bg-[#151515] border border-[#333] rounded-xl shadow-2xl overflow-hidden"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="h-11 border-b border-[#333] px-4 flex items-center justify-between">
              <div className="text-sm text-gray-200 font-medium truncate">{fileName}</div>
              <button
                onClick={closePreview}
                className="p-1 text-gray-400 hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 h-[calc(88vh-44px)] overflow-auto">
              {previewError && <div className="text-sm text-red-300">{previewError}</div>}

              {!previewError && previewKind === "pdf" && previewHtmlSrc && (
                <iframe src={previewHtmlSrc} className="w-full h-full min-h-[70vh] rounded-md bg-white" title={fileName} />
              )}

              {!previewError && previewKind === "image" && previewHtmlSrc && (
                <div className="w-full h-full flex items-center justify-center">
                  <img src={previewHtmlSrc} alt={fileName} className="max-w-full max-h-[72vh] object-contain rounded-md" />
                </div>
              )}

              {!previewError && previewKind === "text" && (
                <pre className="whitespace-pre-wrap break-words text-sm text-gray-200 leading-relaxed bg-[#101010] border border-[#2d2d2d] rounded-md p-4">
                  {previewText || t('editor.materialLink.emptyFile')}
                </pre>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </NodeViewWrapper>
  );
};

export const MaterialLink = Node.create({
  name: "materialLink",
  group: "inline",
  inline: true,
  selectable: true,
  draggable: true,
  atom: true,

  addAttributes() {
    return {
      fileName: {
        default: null,
      },
      filePath: {
        default: null,
      },
      itemType: {
        default: "file",
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "material-link",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["material-link", mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MaterialLinkComponent);
  },
});
