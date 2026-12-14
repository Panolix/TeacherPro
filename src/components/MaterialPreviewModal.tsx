import { useEffect, useMemo, useRef, useState } from "react";
import { join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { useAppStore } from "../store";
import { useTranslation } from "../i18n/useTranslation";
import { createImageBlobUrl } from "../utils/filePreview";
import { parseVaultRelativeSegments } from "../utils/vaultMaterialPath";
import { FilePreviewBody, PreviewDialog } from "./ui/PreviewDialog";

type PreviewKind = "pdf" | "image" | "text" | null;

interface Props {
  open: boolean;
  relativePath: string | null;
  rootFolder?: "Materials" | "Trash";
  displayName?: string;
  onClose: () => void;
}

export function MaterialPreviewModal({
  open,
  relativePath,
  rootFolder = "Materials",
  displayName,
  onClose,
}: Props) {
  const vaultPath = useAppStore((s) => s.vaultPath);
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const blobUrlRef = useRef<string | null>(null);

  const fileName = useMemo(() => {
    if (displayName) return displayName;
    if (!relativePath) return t("materialPreview.title");
    return relativePath.split("/").pop() || relativePath;
  }, [displayName, relativePath, t]);

  const extension = useMemo(() => {
    return (fileName.split(".").pop() || "").toLowerCase();
  }, [fileName]);

  const previewKind = useMemo<PreviewKind>(() => {
    if (extension === "pdf") return "pdf";
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(extension)) return "image";
    if (["txt", "md", "json", "csv", "log", "js", "jsx", "ts", "tsx", "html", "css", "yml", "yaml"].includes(extension)) return "text";
    return null;
  }, [extension]);

  // Release the preview blob on unmount and when the modal closes.
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  // Closing the modal must release the preview blob, not only changing files
  // or unmounting the always-mounted sidebar dialog.
  useEffect(() => {
    if (open) return;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setSrc(null);
    setText(null);
  }, [open]);

  // Load preview content whenever modal opens for a new file
  useEffect(() => {
    if (!open || !relativePath || !vaultPath) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    (async () => {
      setError(null);
      setSrc(null);
      setText(null);
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }

      const segs = parseVaultRelativeSegments(relativePath);
      if (!segs) {
        if (!cancelled) {
          setError(t("materialPreview.fileNotFound"));
          setLoading(false);
        }
        return;
      }
      const fullPath = await join(vaultPath, rootFolder, ...segs);

      try {
        const present = await exists(fullPath);
        if (!present) {
          if (!cancelled) setError(t("materialPreview.fileNotFound"));
          return;
        }

        if (previewKind === "pdf") {
          const bytes = await readFile(fullPath);
          if (cancelled) return;
          const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
          const url = URL.createObjectURL(blob);
          if (!cancelled) {
            blobUrlRef.current = url;
            setSrc(url);
          } else {
            URL.revokeObjectURL(url);
          }
        } else if (previewKind === "image") {
          const url = await createImageBlobUrl(fullPath);
          if (!cancelled) {
            blobUrlRef.current = url;
            setSrc(url);
          } else {
            URL.revokeObjectURL(url);
          }
        } else if (previewKind === "text") {
          const content = await readTextFile(fullPath);
          if (!cancelled) setText(content);
        } else {
          if (!cancelled) setError(t("materialPreview.cantPreview"));
        }
      } catch (err) {
        console.error("Failed to load preview", err);
        if (!cancelled) setError(t("materialPreview.couldNotLoad", { error: String(err) }));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, relativePath, vaultPath, rootFolder, previewKind, t]);

  if (!open || !relativePath) return null;

  return (
    <PreviewDialog
      open={open}
      onClose={onClose}
      title={fileName}
      closeLabel={t("materialPreview.close")}
      size="5xl"
      reclaimIframeFocus={previewKind === "pdf"}
    >
      <FilePreviewBody
        title={fileName}
        kind={previewKind}
        src={src}
        text={text}
        error={error}
        loading={loading}
        loadingLabel={t("vaultPreview.loading")}
        emptyFileLabel={t("materialPreview.emptyFile")}
        errorActions={
          previewKind === null ? (
            <button
              type="button"
              onClick={async () => {
                if (!vaultPath || !relativePath) return;
                const segs = parseVaultRelativeSegments(relativePath);
                if (!segs) {
                  setError(t("materialPreview.fileNotFound"));
                  return;
                }
                const fullPath = await join(vaultPath, rootFolder, ...segs);
                try {
                  await invoke("open_file_in_default_app", { path: fullPath });
                } catch (openError) {
                  setError(String(openError));
                }
              }}
              className="tp-btn tp-btn-primary w-fit"
            >
              {t("sidebar.contextMenu.openInDefaultApp")}
            </button>
          ) : undefined
        }
      />
    </PreviewDialog>
  );
}
