import type { MouseEvent } from "react";
import { ChevronRight, Eye, FileText, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import type { MaterialEntry } from "../../store";
import { stripTrashEntryName, type TrashSection } from "../../utils/trash";
import type { ContextMenuEntry } from "../ContextMenu";
import { FolderIcon, LessonIcon, MindmapIcon } from "./SidebarIcons";

interface TrashVaultPreview {
  type: "lesson" | "mindmap";
  relativePath: string;
  rootFolder: "Trash";
  displayName: string;
}

interface SidebarTrashNodeProps {
  entry: MaterialEntry;
  depth: number;
  sectionPrefix: string;
  expandedTrashSections: Record<string, boolean>;
  onToggleExpanded: (key: string) => void;
  onOpenContextMenu: (event: MouseEvent, items: ContextMenuEntry[]) => void;
  onRestore: (fullPath: string, isDirectory: boolean) => void;
  onConfirmPermanentDelete: (fullPath: string) => Promise<boolean>;
  onPermanentlyDelete: (fullPath: string, isDirectory: boolean) => Promise<void>;
  onOpenVaultPreview: (preview: TrashVaultPreview) => void;
  onOpenMaterialPreview: (fullPath: string, rootFolder: "Trash", displayName: string) => void;
}

export function SidebarTrashNode({
  entry,
  depth,
  sectionPrefix,
  expandedTrashSections,
  onToggleExpanded,
  onOpenContextMenu,
  onRestore,
  onConfirmPermanentDelete,
  onPermanentlyDelete,
  onOpenVaultPreview,
  onOpenMaterialPreview,
}: SidebarTrashNodeProps) {
  const { t } = useTranslation();
  const key = `trash:${entry.relativePath}`;
  const fullPath = entry.relativePath;
  const trashSection = sectionPrefix as TrashSection;
  const displayName = stripTrashEntryName(entry.name, trashSection);
  // Restore/permanent-delete apply only to top-level trashed entries; nested
  // children are handled by deleting/restoring their top-level folder.
  const isTopLevel = depth === 0;

  if (entry.isDirectory) {
    const isExpanded = !!expandedTrashSections[key];
    return (
      <li key={key}>
        <div
          className="tp-tree-row group w-full flex items-center gap-1.5 px-2 py-1.5 cursor-pointer"
          style={{ paddingLeft: `${8 + depth * 12}px` }}
          onClick={() => onToggleExpanded(key)}
          onContextMenu={(e) => {
            if (!isTopLevel) return;
            onOpenContextMenu(e, [
              {
                label: t("sidebar.contextMenu.restore"),
                icon: <RotateCcw className="w-4 h-4" />,
                onClick: () => onRestore(fullPath, true),
              },
              { type: "divider" },
              {
                label: t("sidebar.contextMenu.deletePermanently"),
                icon: <Trash2 className="w-4 h-4" />,
                danger: true,
                onClick: async () => {
                  if (await onConfirmPermanentDelete(fullPath)) {
                    await onPermanentlyDelete(fullPath, true);
                  }
                },
              },
            ]);
          }}
        >
          <ChevronRight
            className={`w-3.5 h-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-90" : ""}`}
          />
          <FolderIcon expanded={isExpanded} />
          <span className="truncate font-medium flex-1">{displayName}</span>
          {isTopLevel && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onRestore(fullPath, true);
                }}
                title={t("sidebar.contextMenu.restore")}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-emerald-400 hover:bg-emerald-400/10 transition-all"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  if (await onConfirmPermanentDelete(fullPath)) {
                    await onPermanentlyDelete(fullPath, true);
                  }
                }}
                title={t("sidebar.contextMenu.deletePermanently")}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-400/10 transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <span className="text-[11px] text-[var(--tp-t-4)] ml-1">{entry.children.length}</span>
        </div>
        {isExpanded && entry.children.length > 0 && (
          <ul className="space-y-0.5">
            {entry.children.map((child) => (
              <SidebarTrashNode
                key={`trash:${child.relativePath}`}
                entry={child}
                depth={depth + 1}
                sectionPrefix={sectionPrefix}
                expandedTrashSections={expandedTrashSections}
                onToggleExpanded={onToggleExpanded}
                onOpenContextMenu={onOpenContextMenu}
                onRestore={onRestore}
                onConfirmPermanentDelete={onConfirmPermanentDelete}
                onPermanentlyDelete={onPermanentlyDelete}
                onOpenVaultPreview={onOpenVaultPreview}
                onOpenMaterialPreview={onOpenMaterialPreview}
              />
            ))}
          </ul>
        )}
      </li>
    );
  }

  const isTrashLesson = sectionPrefix === "Lesson Plans";
  const isTrashJson = entry.name.toLowerCase().endsWith(".json");
  return (
    <li key={key}>
      <div
        className="tp-tree-row group w-full flex items-center gap-1.5 px-2 py-1.5 truncate cursor-pointer"
        style={{ paddingLeft: `${8 + depth * 12 + 14}px` }}
        onClick={() => {
          if (isTrashJson) {
            onOpenVaultPreview({
              type: isTrashLesson ? "lesson" : "mindmap",
              relativePath: fullPath,
              rootFolder: "Trash",
              displayName,
            });
          } else {
            onOpenMaterialPreview(fullPath, "Trash", displayName);
          }
        }}
        onContextMenu={(e) => {
          const entries: ContextMenuEntry[] = [];
          if (isTopLevel) {
            entries.push({
              label: t("sidebar.contextMenu.restore"),
              icon: <RotateCcw className="w-4 h-4" />,
              onClick: () => onRestore(fullPath, false),
            });
          }
          if (isTrashJson) {
            entries.push({
              label: t("sidebar.contextMenu.previewTrash"),
              icon: <Eye className="w-4 h-4" />,
              onClick: () => {
                onOpenVaultPreview({
                  type: isTrashLesson ? "lesson" : "mindmap",
                  relativePath: fullPath,
                  rootFolder: "Trash",
                  displayName,
                });
              },
            });
          }
          if (isTopLevel) {
            entries.push(
              { type: "divider" },
              {
                label: t("sidebar.contextMenu.deletePermanently"),
                icon: <Trash2 className="w-4 h-4" />,
                danger: true,
                onClick: async () => {
                  if (await onConfirmPermanentDelete(fullPath)) {
                    await onPermanentlyDelete(fullPath, false);
                  }
                },
              },
            );
          }
          if (entries.length > 0) {
            onOpenContextMenu(e, entries);
          }
        }}
      >
        {isTrashJson ? (
          sectionPrefix === "Mindmaps" ? <MindmapIcon /> : <LessonIcon />
        ) : (
          <FileText className="w-4 h-4 shrink-0 text-[var(--tp-t-3)]" />
        )}
        <span className="truncate flex-1">{displayName.replace(/\.json$/i, "")}</span>
        {isTopLevel && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRestore(fullPath, false);
              }}
              title={t("sidebar.contextMenu.restore")}
              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-emerald-400 hover:bg-emerald-400/10 transition-all"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={async (e) => {
                e.stopPropagation();
                if (await onConfirmPermanentDelete(fullPath)) {
                  await onPermanentlyDelete(fullPath, false);
                }
              }}
              title={t("sidebar.contextMenu.deletePermanently")}
              className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-400/10 transition-all"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </li>
  );
}
