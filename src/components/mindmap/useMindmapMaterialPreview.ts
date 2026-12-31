import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { exists } from "@tauri-apps/plugin-fs";
import { useTranslation } from "../../i18n/useTranslation";
import { classifyPreviewKind, loadVaultFilePreview } from "../../utils/filePreview";
import { alertT } from "../../store/helpers";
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
        alertT("mindmap.alerts.materialPathNotFound", { path: relativePath });
        return;
      }

      await invoke("open_file_in_default_app", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath],
  );

  const revealMaterialItem = useCallback(
    async (relativePath: string) => {
      const absolutePath = await resolveMaterialAbsolutePath(relativePath);
      if (!absolutePath) {
        return;
      }

      const isPresent = await exists(absolutePath);
      if (!isPresent) {
        alertT("mindmap.alerts.materialPathNotFound", { path: relativePath });
        return;
      }

      await invoke("reveal_item_in_file_manager", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath],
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
      const kind = classifyPreviewKind(fileName, itemType);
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

        const result = await loadVaultFilePreview(absolutePath, kind);
        if (isStale()) {
          if (result.status === "ok" && "blobUrl" in result) {
            URL.revokeObjectURL(result.blobUrl);
          }
          return;
        }
        if (result.status === "missing") {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: t("mindmap.alerts.materialPathNotFound", { path: relativePath }),
          });
          return;
        }
        if (result.status === "unsupported") {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: t("mindmap.alerts.previewNotAvailable"),
          });
          return;
        }
        if (result.kind === "text") {
          setMaterialPreviewState({
            title: fileName,
            kind: "text",
            text: result.text,
          });
          return;
        }
        setMaterialPreviewState({
          title: fileName,
          kind: result.kind,
          src: result.src,
          blobUrl: result.blobUrl,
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
