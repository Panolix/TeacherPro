import { invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import {
  copyFile,
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
  rename,
  writeTextFile,
} from "@tauri-apps/plugin-fs";
import {
  addTrashManifestEntry,
  parseTrashManifest,
  TRASH_SECTIONS,
  type TrashManifest,
  type TrashSection,
} from "../utils/trash";
import type { MaterialEntry, SidebarOrderMap } from "./types";

export const SETTINGS_BACKUP_DIR = ".teacherpro";
export const TRASH_MANIFEST_FILE = "trash.json";
export const SIDEBAR_ORDER_FILE = "sidebar-order.json";

export function parseSidebarOrder(raw: string | null): SidebarOrderMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { folders?: unknown };
    const folders = parsed?.folders;
    if (!folders || typeof folders !== "object" || Array.isArray(folders)) {
      return {};
    }

    const result: SidebarOrderMap = {};
    for (const [folderPath, value] of Object.entries(
      folders as Record<string, unknown>,
    )) {
      if (!Array.isArray(value)) continue;
      result[folderPath] = value.filter(
        (item): item is string => typeof item === "string",
      );
    }
    return result;
  } catch (error) {
    console.warn("Could not parse sidebar order", error);
    return {};
  }
}

export async function readSidebarOrder(vaultPath: string): Promise<SidebarOrderMap> {
  try {
    const orderPath = await join(
      vaultPath,
      SETTINGS_BACKUP_DIR,
      SIDEBAR_ORDER_FILE,
    );
    if (!(await exists(orderPath))) return {};
    return parseSidebarOrder(await readTextFile(orderPath));
  } catch (error) {
    console.warn("Could not read sidebar order", error);
    return {};
  }
}

let sidebarOrderWriteChain: Promise<void> = Promise.resolve();

export function writeSidebarOrder(
  vaultPath: string,
  order: SidebarOrderMap,
): Promise<void> {
  const run = sidebarOrderWriteChain.then(async () => {
    const settingsDir = await join(vaultPath, SETTINGS_BACKUP_DIR);
    await mkdir(settingsDir, { recursive: true });
    await writeTextFileAtomic(
      await join(settingsDir, SIDEBAR_ORDER_FILE),
      JSON.stringify({ version: 1, folders: order }, null, 2),
    );
  });
  sidebarOrderWriteChain = run.catch((error) => {
    console.warn("Could not write sidebar order", error);
  });
  return run;
}

let trashManifestWriteChain: Promise<void> = Promise.resolve();

export async function readTrashManifest(vaultPath: string): Promise<TrashManifest> {
  try {
    const manifestPath = await join(
      vaultPath,
      SETTINGS_BACKUP_DIR,
      TRASH_MANIFEST_FILE,
    );
    if (!(await exists(manifestPath))) {
      return parseTrashManifest(null);
    }
    return parseTrashManifest(await readTextFile(manifestPath));
  } catch (error) {
    console.warn("Could not read trash manifest", error);
    return parseTrashManifest(null);
  }
}

export function updateTrashManifest(
  vaultPath: string,
  update: (manifest: TrashManifest) => TrashManifest,
): Promise<void> {
  const run = trashManifestWriteChain.then(async () => {
    const manifest = await readTrashManifest(vaultPath);
    const next = update(manifest);
    const dir = await join(vaultPath, SETTINGS_BACKUP_DIR);
    await mkdir(dir, { recursive: true });
    await writeTextFileAtomic(
      await join(dir, TRASH_MANIFEST_FILE),
      JSON.stringify(next, null, 2),
    );
  });
  trashManifestWriteChain = run.catch((error) => {
    console.warn("Could not update trash manifest", error);
  });
  return run;
}

/**
 * Register paths in the Tauri fs scope at runtime (canonicalized on the Rust
 * side). The static scope is intentionally narrow, so every path the frontend
 * wants to read or write must be granted here or by a dialog selection.
 */
export async function registerFsPaths(paths: Array<string | null | undefined>): Promise<void> {
  const cleaned = paths.filter(
    (path): path is string => typeof path === "string" && path.trim().length > 0,
  );

  try {
    await invoke("allow_fs_scopes", { paths: cleaned });
  } catch (error) {
    console.warn("Could not register fs scope", error);
  }
}

export async function grantVaultScope(path: string | null): Promise<void> {
  if (path) await invoke("allow_fs_scopes", { paths: [path] });
}

/**
 * Write a file atomically: content goes to a temp file in the same directory,
 * then replaces the target via rename. Keeps the temp recovery file on error.
 */
export async function writeTextFileAtomic(path: string, contents: string): Promise<void> {
  const tmpPath = `${path}.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeTextFile(tmpPath, contents);
  try {
    await rename(tmpPath, path);
  } catch (error) {
    throw new Error(`Atomic replace failed; recovery copy retained at ${tmpPath}: ${String(error)}`);
  }
}

/**
 * Keep two rolling backups (`.bak-1` / `.bak-2`) of a document before an in-place
 * write replaces it. Best-effort so backup failures never block saving.
 */
export async function backupDocumentBeforeWrite(vaultPath: string, filePath: string): Promise<void> {
  try {
    if (!(await exists(filePath))) {
      return;
    }
    const previousContent = await readTextFile(filePath);

    const vaultNorm = vaultPath.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
    const fileNorm = filePath.replace(/\\/g, "/");
    const relativePath = fileNorm.startsWith(vaultNorm)
      ? fileNorm.slice(vaultNorm.length)
      : fileNorm;
    let hash = 5381;
    for (let i = 0; i < relativePath.length; i++) {
      hash = ((hash * 33) ^ relativePath.charCodeAt(i)) >>> 0;
    }
    const hashHex = hash.toString(16).padStart(8, "0");
    const readableKey = relativePath
      .replace(/[\/\\]/g, "__")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 140);

    const backupsDir = await join(vaultPath, SETTINGS_BACKUP_DIR, "document-backups");
    await mkdir(backupsDir, { recursive: true });
    const bak1 = await join(backupsDir, `${readableKey}-${hashHex}.bak-1`);
    const bak2 = await join(backupsDir, `${readableKey}-${hashHex}.bak-2`);

    if (await exists(bak2)) {
      await remove(bak2);
    }
    if (await exists(bak1)) {
      await rename(bak1, bak2);
    }
    await writeTextFile(bak1, previousContent);
  } catch (error) {
    console.warn("Could not create document backup", error);
  }
}

export const sameVaultPath = (a: string, b: string) =>
  a.replace(/\\/g, "/") === b.replace(/\\/g, "/");

export const normalizeVaultPath = (path: string) =>
  path.replace(/\\/g, "/").replace(/\/+$/, "");

/** Returns the child-relative suffix when `candidate` is inside or equal to `parent`. */
export function relativePathWithin(candidate: string, parent: string): string | null {
  const normalizedCandidate = normalizeVaultPath(candidate);
  const normalizedParent = normalizeVaultPath(parent);
  if (normalizedCandidate === normalizedParent) {
    return "";
  }
  if (normalizedCandidate.startsWith(`${normalizedParent}/`)) {
    return normalizedCandidate.slice(normalizedParent.length + 1);
  }
  return null;
}

export function appendRelativePath(base: string, relative: string): string {
  if (!relative) {
    return base;
  }
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${relative.replace(/\//g, separator)}`;
}

export function createTrashName(originalName: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${originalName}`;
}

export function pruneEmptyTrashSections(entries: MaterialEntry[]): MaterialEntry[] {
  const sectionNames = new Set<string>(TRASH_SECTIONS);
  return entries.filter((entry) => !sectionNames.has(entry.name) || entry.children.length > 0);
}

export async function relativePathForRoot(
  vaultPath: string,
  root: "Lesson Plans" | "Mindmaps" | "Materials",
  filePath: string,
): Promise<string | null> {
  const rootFolder = await join(vaultPath, root);
  const prefix = rootFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : null;
}

export const byName = (a: { name?: string }, b: { name?: string }) =>
  (a.name || "").localeCompare(b.name || "");

export async function readMaterialTree(
  absolutePath: string,
  relativePrefix = "",
): Promise<MaterialEntry[]> {
  const entries = (await readDir(absolutePath))
    .filter((entry) => entry.name && !entry.name.startsWith("."))
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1;
      }
      return byName(a, b);
    });

  const tree: MaterialEntry[] = [];

  for (const entry of entries) {
    const relativePath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;

    if (entry.isDirectory) {
      const childPath = await join(absolutePath, entry.name);
      const children = await readMaterialTree(childPath, relativePath);
      tree.push({
        name: entry.name,
        relativePath,
        isDirectory: true,
        children,
      });
    } else {
      tree.push({
        name: entry.name,
        relativePath,
        isDirectory: false,
        children: [],
      });
    }
  }

  return tree;
}

export const extractBaseName = (path: string) => path.split(/[\/\\]/).pop() || path;

export async function ensureUniqueTargetPath(targetDirectory: string, fileName: string): Promise<string> {
  let candidate = await join(targetDirectory, fileName);
  let suffix = 1;

  while (await exists(candidate)) {
    const dotIndex = fileName.lastIndexOf(".");
    const hasExtension = dotIndex > 0;
    const stem = hasExtension ? fileName.slice(0, dotIndex) : fileName;
    const extension = hasExtension ? fileName.slice(dotIndex) : "";
    const nextName = `${stem}-${suffix}${extension}`;
    candidate = await join(targetDirectory, nextName);
    suffix += 1;
  }

  return candidate;
}

export async function copyDirectoryRecursive(sourceDir: string, destinationDir: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true });
  const entries = await readDir(sourceDir);

  for (const entry of entries) {
    if (!entry.name || entry.name.startsWith(".")) {
      continue;
    }

    const sourcePath = await join(sourceDir, entry.name);
    const destinationPath = await join(destinationDir, entry.name);

    if (entry.isDirectory) {
      await copyDirectoryRecursive(sourcePath, destinationPath);
    } else {
      await copyFile(sourcePath, destinationPath);
    }
  }
}

export async function movePathToTrash(
  vaultPath: string,
  sourcePath: string,
  trashSection: TrashSection,
  originalName: string,
  isDirectory = false,
): Promise<boolean> {
  if (!(await exists(sourcePath))) {
    return false;
  }

  const trashRoot = await join(vaultPath, "Trash", trashSection);
  await mkdir(trashRoot, { recursive: true });

  const trashName = createTrashName(originalName);
  const trashTargetPath = await ensureUniqueTargetPath(trashRoot, trashName);

  try {
    await rename(sourcePath, trashTargetPath);

    const sectionRoot = await join(vaultPath, trashSection);
    const originalRelativePath =
      relativePathWithin(sourcePath, sectionRoot) ?? originalName;
    const recordedTrashName = extractBaseName(trashTargetPath);

    try {
      await updateTrashManifest(vaultPath, (manifest) =>
        addTrashManifestEntry(manifest, {
          trashName: recordedTrashName,
          section: trashSection,
          originalRelativePath,
          deletedAt: new Date().toISOString(),
          isDirectory,
        }),
      );
    } catch (manifestError) {
      console.warn("Could not record trash manifest entry", manifestError);
    }

    return true;
  } catch (error) {
    if (!(await exists(sourcePath))) {
      return false;
    }
    throw error;
  }
}
