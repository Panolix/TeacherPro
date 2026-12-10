import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { useAppStore } from "../store";
import { useTranslation } from "../i18n/useTranslation";
import { createImageBlobUrl } from "../utils/filePreview";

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
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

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

  // Cleanup blob URL on unmount / change
  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  // Closing the modal must release the preview blob, not only changing files
  // or unmounting the always-mounted sidebar dialog.
  useEffect(() => {
    if (open || !blobUrl) {
      return;
    }
    URL.revokeObjectURL(blobUrl);
    setBlobUrl(null);
    setSrc(null);
  }, [open, blobUrl]);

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
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        setBlobUrl(null);
      }

      const segs = relativePath.split("/").filter(Boolean);
      const fullPath = await join(vaultPath, rootFolder, ...segs);

      try {
        const present = await exists(fullPath);
        if (!present) {
          if (!cancelled) setError(t("materialPreview.fileNotFound"));
          return;
        }

        if (previewKind === "pdf") {
          const bytes = await readFile(fullPath);
          const blob = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
          const url = URL.createObjectURL(blob);
          if (!cancelled) {
            setBlobUrl(url);
            setSrc(url);
          } else {
            URL.revokeObjectURL(url);
          }
        } else if (previewKind === "image") {
          const url = await createImageBlobUrl(fullPath);
          if (!cancelled) {
            setBlobUrl(url);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, relativePath, vaultPath, rootFolder, previewKind, t]);

  // Esc to close + reclaim focus from PDF iframe
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    const reclaimFocus = () => {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active.tagName === "IFRAME") {
          (active as HTMLIFrameElement).blur();
          modalRef.current?.focus();
        }
      });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", reclaimFocus, true);
    requestAnimationFrame(() => modalRef.current?.focus());
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", reclaimFocus, true);
    };
  }, [open, onClose]);

  if (!open || !relativePath) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--tp-z-modal)] bg-black/65 p-6 flex items-center justify-center"
      onMouseDown={onClose}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={fileName}
        className="tp-preview-surface w-full max-w-5xl h-[88vh] rounded-xl shadow-2xl overflow-hidden flex flex-col"
        style={{ background: "#161616", border: "1px solid #333" }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="h-11 px-4 flex items-center justify-between shrink-0"
          style={{ borderBottom: "1px solid #333" }}
        >
          <div className="text-sm text-gray-200 font-medium truncate">{fileName}</div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded"
            title={t("materialPreview.close")}
            aria-label={t("materialPreview.close")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {loading && (
            <div className="h-full flex items-center justify-center text-gray-400">
              {t("vaultPreview.loading")}
            </div>
          )}
          {!loading && error && (
            <div className="flex flex-col gap-3">
              <div className="text-sm text-red-300">{error}</div>
              {previewKind === null && (
                <button
                  type="button"
                  onClick={async () => {
                    if (!vaultPath || !relativePath) return;
                    const segs = relativePath.split("/").filter(Boolean);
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
              )}
            </div>
          )}
          {!loading && !error && previewKind === "pdf" && src && (
            <iframe src={src} className="w-full h-full min-h-[70vh] rounded-md bg-white" title={fileName} />
          )}
          {!loading && !error && previewKind === "image" && src && (
            <div className="w-full h-full flex items-center justify-center">
              <img
                src={src}
                alt={fileName}
                className="max-w-full max-h-[72vh] object-contain rounded-md"
              />
            </div>
          )}
          {!loading && !error && previewKind === "text" && (
            <pre className="whitespace-pre-wrap break-words text-sm text-gray-200 leading-relaxed bg-[#101010] border border-[#2d2d2d] rounded-md p-4">
              {text || t("materialPreview.emptyFile")}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
