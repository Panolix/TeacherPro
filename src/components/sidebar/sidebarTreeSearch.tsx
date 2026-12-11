import type { MaterialEntry, VaultRoot } from "../../store";
import { stripTrashEntryName, TRASH_SECTIONS, type TrashSection } from "../../utils/trash";

export type PanelType = "explorer" | "search" | "recent" | "calendar" | "trash";

export type SidebarSearchResult =
  | {
      kind: "lesson" | "mindmap";
      name: string;
      relativePath: string;
      folderPath: string;
      snippet?: string;
    }
  | {
      kind: "material";
      name: string;
      relativePath: string;
      folderPath: string;
    }
  | {
      kind: "trash";
      itemType: "lesson" | "mindmap";
      name: string;
      relativePath: string;
      displayName: string;
      section: TrashSection;
    }
  | {
      kind: "trash-material";
      name: string;
      relativePath: string;
      displayName: string;
      section: "Materials";
    };

export type UnifiedNode = {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  fileType?: "lesson" | "mindmap";
  children: UnifiedNode[];
  /** Which vault roots contain this path (both roots may share same folder name). */
  roots: VaultRoot[];
  fileIndex?: number;
  isLastFile?: boolean;
};

export const LessonIcon = () => (
  <svg className="w-4 h-4 shrink-0 text-green-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
  </svg>
);

export const MindmapIcon = () => (
  <svg className="w-4 h-4 shrink-0 text-purple-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v4M12 18v4" />
  </svg>
);

export const FolderIcon = ({ expanded }: { expanded?: boolean }) =>
  expanded ? (
    <svg className="w-4 h-4 shrink-0 text-amber-500" viewBox="0 0 24 24" fill="currentColor">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  ) : (
    <svg className="w-4 h-4 shrink-0 text-amber-500" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2z" />
    </svg>
  );

export const getVaultFolderPath = (relativePath: string): string => {
  const slash = relativePath.lastIndexOf("/");
  return slash >= 0 ? relativePath.slice(0, slash) : "";
};

export const vaultItemOrderKey = (root: VaultRoot, relativePath: string): string =>
  `${root}:${relativePath}`;

export const getSidebarFileRows = (folderPath: string): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-vault-file-key]")).filter(
    (row) => row.dataset.vaultFileFolder === folderPath,
  );

export const getSidebarInsertIndex = (folderPath: string, clientY: number): number => {
  const rows = getSidebarFileRows(folderPath);
  for (let index = 0; index < rows.length; index += 1) {
    const rect = rows[index].getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) {
      return index;
    }
  }
  return rows.length;
};

export const getSidebarFileKeys = (folderPath: string): string[] =>
  getSidebarFileRows(folderPath)
    .map((row) => row.dataset.vaultFileKey || "")
    .filter(Boolean);

/**
 * Merges the Lesson Plans and Mindmaps directory trees into one unified
 * explorer tree while preserving per-folder custom file ordering.
 */
export function buildUnifiedTreeData(
  lessonTree: MaterialEntry[],
  mindmapTree: MaterialEntry[],
  vaultItemOrder: Record<string, string[]>,
): UnifiedNode[] {
  const folderMap = new Map<string, UnifiedNode>();
  const rootFiles: UnifiedNode[] = [];

  const walk = (
    entries: MaterialEntry[],
    parent: UnifiedNode[],
    parentFolderMap: Map<string, UnifiedNode>,
    sourceRoot: VaultRoot,
    fileType: "lesson" | "mindmap",
  ) => {
    for (const e of entries) {
      if (e.isDirectory) {
        const existing = parentFolderMap.get(e.relativePath);
        if (existing) {
          // Merge: ensure root list includes sourceRoot, recurse children
          if (!existing.roots.includes(sourceRoot)) existing.roots.push(sourceRoot);
          // Build a child folder map for the existing node so nested merges work
          const childMap = new Map<string, UnifiedNode>();
          for (const c of existing.children) {
            if (c.isDirectory) childMap.set(c.relativePath, c);
          }
          walk(e.children, existing.children, childMap, sourceRoot, fileType);
        } else {
          const node: UnifiedNode = {
            name: e.name,
            relativePath: e.relativePath,
            isDirectory: true,
            children: [],
            roots: [sourceRoot],
          };
          parent.push(node);
          parentFolderMap.set(e.relativePath, node);
          const childMap = new Map<string, UnifiedNode>();
          walk(e.children, node.children, childMap, sourceRoot, fileType);
        }
      } else if (e.name.toLowerCase().endsWith(".json")) {
        parent.push({
          name: e.name,
          relativePath: e.relativePath,
          isDirectory: false,
          fileType,
          children: [],
          roots: [sourceRoot],
        });
      }
    }
  };

  walk(lessonTree, rootFiles, folderMap, "Lesson Plans", "lesson");
  walk(mindmapTree, rootFiles, folderMap, "Mindmaps", "mindmap");

  // Folders stay first. Files use the saved per-folder order; unlisted files
  // fall back to alphabetical order.
  const sortNode = (nodes: UnifiedNode[], folderPath: string) => {
    const order = vaultItemOrder[folderPath] ?? [];
    const orderIndex = new Map(order.map((key, index) => [key, index]));

    nodes.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;

      if (!a.isDirectory && !b.isDirectory) {
        const aOrder = orderIndex.get(
          vaultItemOrderKey(
            a.fileType === "mindmap" ? "Mindmaps" : "Lesson Plans",
            a.relativePath,
          ),
        );
        const bOrder = orderIndex.get(
          vaultItemOrderKey(
            b.fileType === "mindmap" ? "Mindmaps" : "Lesson Plans",
            b.relativePath,
          ),
        );

        if (aOrder !== undefined || bOrder !== undefined) {
          if (aOrder === undefined) return 1;
          if (bOrder === undefined) return -1;
          if (aOrder !== bOrder) return aOrder - bOrder;
        }
      }

      return a.name.localeCompare(b.name);
    });

    const files = nodes.filter((n) => !n.isDirectory);
    files.forEach((node, index) => {
      node.fileIndex = index;
      node.isLastFile = index === files.length - 1;
    });

    for (const n of nodes) if (n.isDirectory) sortNode(n.children, n.relativePath);
  };
  sortNode(rootFiles, "");

  return rootFiles;
}

/** Searches across lessons, mindmaps, materials, and trash entries, ranked by match relevance. */
export function computeSidebarSearchResults(params: {
  searchQuery: string;
  lessonTree: MaterialEntry[];
  mindmapTree: MaterialEntry[];
  materials: MaterialEntry[];
  trashEntries: MaterialEntry[];
  lessonSearchIndex: Record<string, string>;
  mindmapSearchIndex: Record<string, string>;
}): SidebarSearchResult[] {
  const {
    searchQuery,
    lessonTree,
    mindmapTree,
    materials,
    trashEntries,
    lessonSearchIndex,
    mindmapSearchIndex,
  } = params;
  const query = searchQuery.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const results: SidebarSearchResult[] = [];
  const matches = (value: string) => value.toLowerCase().includes(query);
  const snippet = (text: string): string | undefined => {
    const index = text.indexOf(query);
    if (index < 0) {
      return undefined;
    }
    const start = Math.max(0, index - 35);
    const end = Math.min(text.length, index + query.length + 60);
    return `${start > 0 ? "..." : ""}${text.slice(start, end).trim()}${end < text.length ? "..." : ""}`;
  };

  const walkVaultFiles = (
    entries: MaterialEntry[],
    type: "lesson" | "mindmap",
    parentPath = "",
  ) => {
    for (const entry of entries) {
      if (entry.isDirectory) {
        walkVaultFiles(
          entry.children,
          type,
          parentPath ? `${parentPath}/${entry.name}` : entry.name,
        );
        continue;
      }
      if (!entry.name.toLowerCase().endsWith(".json")) {
        continue;
      }

      const folderPath = parentPath;
      const contentIndex =
        type === "lesson" ? lessonSearchIndex : mindmapSearchIndex;
      const content = contentIndex[entry.relativePath] ?? "";
      const contentMatch = query.length >= 2 && content.includes(query);
      if (!matches(entry.name) && !matches(folderPath) && !contentMatch) {
        continue;
      }

      results.push({
        kind: type,
        name: entry.name,
        relativePath: entry.relativePath,
        folderPath,
        snippet: contentMatch ? snippet(content) : undefined,
      });
    }
  };

  walkVaultFiles(lessonTree, "lesson");
  walkVaultFiles(mindmapTree, "mindmap");

  const walkMaterials = (entries: MaterialEntry[], parentPath = "") => {
    for (const entry of entries) {
      if (entry.isDirectory) {
        walkMaterials(
          entry.children,
          parentPath ? `${parentPath}/${entry.name}` : entry.name,
        );
        continue;
      }
      if (!matches(entry.name) && !matches(parentPath) && !matches(entry.relativePath)) {
        continue;
      }
      results.push({
        kind: "material",
        name: entry.name,
        relativePath: entry.relativePath,
        folderPath: parentPath,
      });
    }
  };
  walkMaterials(materials);

  const walkTrashFiles = (
    entries: MaterialEntry[],
    section: TrashSection,
    itemType: "lesson" | "mindmap",
  ) => {
    for (const entry of entries) {
      if (entry.isDirectory) {
        walkTrashFiles(entry.children, section, itemType);
        continue;
      }
      if (!entry.name.toLowerCase().endsWith(".json")) {
        continue;
      }
      const displayName = stripTrashEntryName(entry.name, section);
      if (!matches(displayName) && !matches(entry.relativePath)) {
        continue;
      }
      results.push({
        kind: "trash",
        itemType,
        name: displayName,
        relativePath: entry.relativePath,
        displayName,
        section,
      });
    }
  };

  const walkTrashMaterials = (entries: MaterialEntry[]) => {
    for (const entry of entries) {
      if (entry.isDirectory) {
        walkTrashMaterials(entry.children);
        continue;
      }
      const displayName = stripTrashEntryName(entry.name, "Materials");
      if (!matches(displayName) && !matches(entry.relativePath)) {
        continue;
      }
      results.push({
        kind: "trash-material",
        name: displayName,
        relativePath: entry.relativePath,
        displayName,
        section: "Materials",
      });
    }
  };

  for (const sectionEntry of trashEntries) {
    if (
      !sectionEntry.isDirectory ||
      !(TRASH_SECTIONS as readonly string[]).includes(sectionEntry.name)
    ) {
      continue;
    }
    const section = sectionEntry.name as TrashSection;
    if (section === "Materials") {
      walkTrashMaterials(sectionEntry.children);
      continue;
    }
    walkTrashFiles(
      sectionEntry.children,
      section,
      section === "Mindmaps" ? "mindmap" : "lesson",
    );
  }

  const rank = (item: SidebarSearchResult): number => {
    const name = "displayName" in item ? item.displayName : item.name;
    if (name.toLowerCase().startsWith(query)) return 0;
    if (name.toLowerCase().includes(query)) return 1;
    if ("folderPath" in item && item.folderPath.toLowerCase().includes(query)) return 2;
    return 3;
  };

  results.sort((a, b) => {
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    const aName = "displayName" in a ? a.displayName : a.name;
    const bName = "displayName" in b ? b.displayName : b.name;
    return aName.localeCompare(bName);
  });

  return results.slice(0, 40);
}
