import type { ReactNode } from "react";
import { ChevronRight, Loader2, Trash2 } from "lucide-react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { MaterialEntry } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";

interface SidebarTrashPanelProps {
  trashEntries: MaterialEntry[];
  trashTotalCount: number;
  expandedTrashSections: Record<string, boolean>;
  onToggleTrashSection: (sectionKey: string) => void;
  onPermanentlyDelete: (relativePath: string, isDirectory: boolean) => Promise<void>;
  onEmptyTrash?: (items: Array<{ relativePath: string; isDirectory: boolean }>) => Promise<void>;
  isEmptyingTrash?: boolean;
  renderTrashNode: (entry: MaterialEntry, depth: number, sectionPrefix: string) => ReactNode;
}

/** Trash panel inside the left sidebar drawer with section grouping and batched Empty All confirmation. */
export function SidebarTrashPanel({
  trashEntries,
  trashTotalCount,
  expandedTrashSections,
  onToggleTrashSection,
  onPermanentlyDelete,
  onEmptyTrash,
  isEmptyingTrash = false,
  renderTrashNode,
}: SidebarTrashPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="flex-1 overflow-y-auto py-2">
      <div className="px-3 pb-2 flex items-center justify-between">
        <span className="text-[13px] uppercase tracking-wider text-[var(--tp-t-4)]">
          {t("sidebar.trash.title", { count: trashTotalCount })}
        </span>
        {trashEntries.length > 0 && (
          <button
            type="button"
            disabled={isEmptyingTrash}
            aria-label={isEmptyingTrash ? t("sidebar.trash.emptying") : t("sidebar.trash.emptyAll")}
            onClick={async () => {
              if (isEmptyingTrash) return;
              if (!(await ask(t("sidebar.trash.emptyConfirm"), { kind: "warning" }))) return;
              const items = trashEntries.flatMap((sec) =>
                sec.children.map((child) => ({
                  relativePath: child.relativePath,
                  isDirectory: child.isDirectory,
                })),
              );
              if (onEmptyTrash) {
                await onEmptyTrash(items);
              } else {
                for (const item of items) {
                  await onPermanentlyDelete(item.relativePath, item.isDirectory);
                }
              }
            }}
            title={isEmptyingTrash ? t("sidebar.trash.emptying") : t("sidebar.trash.emptyAll")}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isEmptyingTrash ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Trash2 className="w-4 h-4" />
            )}
          </button>
        )}
      </div>
      {trashEntries.length === 0 ? (
        <div className="px-3 py-8 text-center text-[14px] text-[var(--tp-t-3)]">
          {t("sidebar.trash.empty")}
        </div>
      ) : (
        <ul className="space-y-0.5 px-2">
          {trashEntries.map((section) => {
            const sectionKey = `trash-section:${section.name}`;
            const open = expandedTrashSections[sectionKey] ?? true;
            return (
              <li key={sectionKey} className="mb-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onToggleTrashSection(sectionKey)}
                  className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[13px] rounded-md text-[var(--tp-t-4)] hover:text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] cursor-pointer uppercase tracking-wider"
                >
                  <ChevronRight
                    className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
                  />
                  <span className="font-semibold">{section.name}</span>
                  <span className="ml-auto text-[13px]">{section.children.length}</span>
                </button>
                {open && (
                  <ul className="space-y-0.5">
                    {section.children.map((child) => renderTrashNode(child, 1, section.name))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
