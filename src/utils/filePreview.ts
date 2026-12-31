import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";

export type PreviewKind = "pdf" | "image" | "text" | null;

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
  "avif",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "json",
  "csv",
  "log",
  "js",
  "jsx",
  "ts",
  "tsx",
  "html",
  "css",
  "yml",
  "yaml",
]);

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};

/**
 * Single source of truth for classifying previewable vault files across
 * Sidebar, Editor material links, and Mindmap material nodes.
 */
export function classifyPreviewKind(
  fileName: string,
  itemType: "file" | "folder" = "file",
): PreviewKind {
  if (itemType === "folder") return null;
  const extension = (fileName.split(".").pop() || "").toLowerCase();
  if (extension === "pdf") return "pdf";
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  return null;
}

/**
 * The Tauri asset protocol is not enabled in this app's configuration, so
 * `convertFileSrc` URLs cannot be loaded by the webview. Reading the file and
 * handing it to the webview as a blob URL works under the existing CSP and
 * does not require widening the asset protocol scope.
 */
export async function createImageBlobUrl(path: string): Promise<string> {
  const extension = (path.split(".").pop() || "").toLowerCase();
  const bytes = await readFile(path);
  const type = IMAGE_MIME_TYPES[extension] ?? "application/octet-stream";
  return URL.createObjectURL(new Blob([bytes], { type }));
}

export type LoadedPreviewResult =
  | { status: "ok"; kind: "pdf" | "image"; src: string; blobUrl: string }
  | { status: "ok"; kind: "text"; text: string }
  | { status: "missing" }
  | { status: "unsupported" };

/** Shared vault file loader used by Sidebar, Editor link, and Mindmap previews. */
export async function loadVaultFilePreview(
  fullPath: string,
  kind: PreviewKind,
): Promise<LoadedPreviewResult> {
  const present = await exists(fullPath);
  if (!present) return { status: "missing" };
  if (!kind) return { status: "unsupported" };
  if (kind === "text") {
    return { status: "ok", kind: "text", text: await readTextFile(fullPath) };
  }
  if (kind === "pdf") {
    const bytes = await readFile(fullPath);
    const blobUrl = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
    );
    return { status: "ok", kind: "pdf", src: blobUrl, blobUrl };
  }
  const blobUrl = await createImageBlobUrl(fullPath);
  return { status: "ok", kind: "image", src: blobUrl, blobUrl };
}
