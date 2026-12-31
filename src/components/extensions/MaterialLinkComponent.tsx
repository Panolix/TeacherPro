import { useEffect, useMemo, useRef, useState } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import { File, ExternalLink, Trash2, Folder, Eye, FolderOpen } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { exists } from "@tauri-apps/plugin-fs";
import { classifyPreviewKind, loadVaultFilePreview, type PreviewKind } from "../../utils/filePreview";
import { alertT } from "../../store/helpers";
import { resolveVaultMaterialPath } from "../../utils/vaultMaterialPath";
import { useAppStore } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { ContextMenu, type ContextMenuEntry } from "../ContextMenu";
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
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<LinkContextMenuState | null>(null);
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

  const previewKind = useMemo<PreviewKind>(
    () => classifyPreviewKind(fileName, itemType),
    [fileName, itemType],
  );

  const resolveMaterialPath = async (): Promise<string | null> => {
    if (!vaultPath || !filePath) {
      return null;
    }

    return resolveVaultMaterialPath(vaultPath, filePath);
  };

  const handleOpen = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) {
      if (vaultPath) alertT("editor.materialLink.pathNotFound", { path: filePath });
      return;
    }

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alertT("editor.materialLink.pathNotFound", { path: filePath });
        return;
      }
      await invoke("open_file_in_default_app", { path: fullPath });
    } catch (error) {
      console.error("Failed to open file", error);
      alertT("editor.materialLink.couldNotOpen");
    }
  };

  const handleReveal = async () => {
    const fullPath = await resolveMaterialPath();
    if (!fullPath) {
      if (vaultPath) alertT("editor.materialLink.pathNotFound", { path: filePath });
      return;
    }

    try {
      const isPresent = await exists(fullPath);
      if (!isPresent) {
        alertT("editor.materialLink.pathNotFound", { path: filePath });
        return;
      }
      await invoke("reveal_item_in_file_manager", { path: fullPath });
    } catch (error) {
      console.error("Failed to reveal file", error);
      alertT("editor.materialLink.couldNotReveal");
    }
  };

  const handlePreview = async () => {
    const requestId = ++previewRequestRef.current;
    const isStale = () => requestId !== previewRequestRef.current || !mountedRef.current;

    setPreviewError(null);
    setPreviewHtmlSrc(null);
    setPreviewText(null);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewLoading(true);
    setPreviewOpen(true);

    const fullPath = await resolveMaterialPath();
    if (isStale()) return;
    if (!fullPath) {
      setPreviewLoading(false);
      if (!vaultPath) {
        setPreviewOpen(false);
        return;
      }
      setPreviewError(t("editor.materialLink.pathNotFound", { path: filePath }));
      return;
    }

    try {
      const result = await loadVaultFilePreview(fullPath, previewKind);
      if (isStale()) {
        if (result.status === "ok" && "blobUrl" in result) {
          URL.revokeObjectURL(result.blobUrl);
        }
        return;
      }
      if (result.status === "missing") {
        setPreviewError(t("editor.materialLink.pathNotFound", { path: filePath }));
      } else if (result.status === "unsupported") {
        setPreviewError(t("editor.materialLink.previewNotAvailable"));
      } else if (result.kind === "text") {
        setPreviewText(result.text);
      } else {
        setPreviewBlobUrl(result.blobUrl);
        setPreviewHtmlSrc(result.src);
      }
    } catch (error) {
      if (isStale()) return;
      console.error("Failed to preview file", error);
      setPreviewError(t("editor.materialLink.couldNotLoadPreview"));
    } finally {
      if (!isStale()) {
        setPreviewLoading(false);
      }
    }
  };

  const handleDelete = () => {
    props.deleteNode();
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const closeContextMenu = () => setContextMenu(null);

  const closePreview = () => {
    previewRequestRef.current += 1;
    setPreviewOpen(false);
    setPreviewLoading(false);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
  };

  const menuItems: ContextMenuEntry[] = [
    {
      label: t("editor.materialLink.contextMenuPreview"),
      icon: <Eye className="w-4 h-4" />,
      onClick: () => void handlePreview(),
    },
    {
      label: t("editor.materialLink.contextMenuOpen"),
      icon: <ExternalLink className="w-4 h-4" />,
      onClick: () => void handleOpen(),
    },
    {
      label: t("editor.materialLink.contextMenuReveal"),
      icon: <FolderOpen className="w-4 h-4" />,
      onClick: () => void handleReveal(),
    },
    { type: "divider" },
    {
      label: t("editor.materialLink.contextMenuRemove"),
      icon: <Trash2 className="w-4 h-4" />,
      danger: true,
      onClick: handleDelete,
    },
  ];

  return (
    <NodeViewWrapper as="span" className="inline-flex max-w-full align-middle my-1 mx-0.5">
      <span
        onContextMenu={handleContextMenu}
        onDoubleClick={() => {
          closeContextMenu();
          void handlePreview();
        }}
        className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-[var(--tp-bg-2)] border border-[var(--tp-b-2)] rounded-lg hover:border-[color:var(--tp-accent)] shadow-sm cursor-pointer"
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

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={menuItems}
          alignIcons
          ariaLabel={fileName}
          onClose={closeContextMenu}
        />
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
          loading={previewLoading}
          loadingLabel={t("vaultPreview.loading")}
          emptyFileLabel={t("editor.materialLink.emptyFile")}
          errorActions={
            previewKind === null && itemType === "file" ? (
              <button
                type="button"
                onClick={() => void handleOpen()}
                className="tp-btn tp-btn-primary w-fit"
              >
                {t("sidebar.contextMenu.openInDefaultApp")}
              </button>
            ) : undefined
          }
        />
      </PreviewDialog>
    </NodeViewWrapper>
  );
}
