import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { useTranslation } from "../../i18n/useTranslation";
import { createImageBlobUrl } from "../../utils/filePreview";
import { resolveVaultMaterialPath } from "../../utils/vaultMaterialPath";
import type { MaterialPreviewState } from "./mindmapUtils";

export function useMindmapMaterialPreview(vaultPath: string | null) {
  const { t } = useTranslation();
  const [materialPreview, setMaterialPreview] = useState<MaterialPreviewState | null>(null);
  const previewRequestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewRequestRef.current += 1;
    };
  }, []);

  const setMaterialPreviewState = useCallback((next: MaterialPreviewState | null) => {
    setMaterialPreview((previous) => {
      if (previous?.blobUrl) {
        URL.revokeObjectURL(previous.blobUrl);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (materialPreview?.blobUrl) {
        URL.revokeObjectURL(materialPreview.blobUrl);
      }
    };
  }, [materialPreview]);

  const resolveMaterialAbsolutePath = useCallback(
    async (relativePath: string): Promise<string | null> => {
      if (!vaultPath) {
        return null;
      }

      return resolveVaultMaterialPath(vaultPath, relativePath);
    },
    [vaultPath],
  );

  const openMaterialItem = useCallback(
    async (relativePath: string) => {
      const absolutePath = await resolveMaterialAbsolutePath(relativePath);
      if (!absolutePath) {
        return;
      }

      const isPresent = await exists(absolutePath);
      if (!isPresent) {
        alert(t("mindmap.alerts.materialPathNotFound", { path: relativePath }));
        return;
      }

      await invoke("open_file_in_default_app", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath, t],
  );

  const revealMaterialItem = useCallback(
    async (relativePath: string) => {
      const absolutePath = await resolveMaterialAbsolutePath(relativePath);
      if (!absolutePath) {
        return;
      }

      const isPresent = await exists(absolutePath);
      if (!isPresent) {
        alert(t("mindmap.alerts.materialPathNotFound", { path: relativePath }));
        return;
      }

      await invoke("reveal_item_in_file_manager", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath, t],
  );

  const previewMaterialItem = useCallback(
    async (relativePath: string, itemType: "file" | "folder") => {
      const fileName = relativePath.split("/").pop() || relativePath;
      if (itemType === "folder") {
        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("mindmap.alerts.folderPreviewNotAvailable"),
        });
        return;
      }

      const requestId = ++previewRequestRef.current;
      const isStale = () => requestId !== previewRequestRef.current || !mountedRef.current;
      const extension = (fileName.split(".").pop() || "").toLowerCase();
      try {
        const absolutePath = await resolveMaterialAbsolutePath(relativePath);
        if (isStale()) return;
        if (!absolutePath) {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: vaultPath
              ? t("mindmap.alerts.materialPathNotFound", { path: relativePath })
              : t("mindmap.alerts.pleaseOpenVault"),
          });
          return;
        }

        const isPresent = await exists(absolutePath);
        if (isStale()) return;
        if (!isPresent) {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: t("mindmap.alerts.materialPathNotFound", { path: relativePath }),
          });
          return;
        }

        if (extension === "pdf") {
          const bytes = await readFile(absolutePath);
          if (isStale()) return;
          const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          if (isStale()) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          setMaterialPreviewState({
            title: fileName,
            kind: "pdf",
            src: blobUrl,
            blobUrl,
          });
          return;
        }

        if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension)) {
          const blobUrl = await createImageBlobUrl(absolutePath);
          if (isStale()) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          setMaterialPreviewState({
            title: fileName,
            kind: "image",
            src: blobUrl,
            blobUrl,
          });
          return;
        }

        if (
          ["txt", "md", "json", "csv", "log", "js", "jsx", "ts", "tsx", "html", "css"].includes(
            extension,
          )
        ) {
          const text = await readTextFile(absolutePath);
          if (isStale()) return;
          setMaterialPreviewState({
            title: fileName,
            kind: "text",
            text,
          });
          return;
        }

        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("mindmap.alerts.previewNotAvailable"),
        });
      } catch (error) {
        if (isStale()) return;
        console.error("Failed to preview mindmap material", error);
        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("editor.materialLink.couldNotLoadPreview"),
        });
      }
    },
    [resolveMaterialAbsolutePath, setMaterialPreviewState, t, vaultPath],
  );

  return {
    materialPreview,
    setMaterialPreviewState,
    openMaterialItem,
    revealMaterialItem,
    previewMaterialItem,
  };
}
