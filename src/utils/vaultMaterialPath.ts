import { join } from "@tauri-apps/api/path";
import { isValidVaultEntryName } from "./lessonFileName";

/**
 * Split a vault-relative `/` path and reject traversal or unsafe segments.
 * Returns null when any segment is empty, `..`, a separator, or otherwise not
 * a valid vault entry name.
 */
export function parseVaultRelativeSegments(relativePath: string): string[] | null {
  const segments = relativePath.split("/");
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment.length === 0 || !isValidVaultEntryName(segment))) {
    return null;
  }
  return segments;
}

/** Resolve a material relative path strictly inside `<vault>/Materials`. */
export async function resolveVaultMaterialPath(
  vaultPath: string,
  relativePath: string,
): Promise<string | null> {
  const segments = parseVaultRelativeSegments(relativePath);
  if (!segments) return null;
  return join(vaultPath, "Materials", ...segments);
}
