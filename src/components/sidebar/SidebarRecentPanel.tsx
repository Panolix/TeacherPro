import { Trash2 } from "lucide-react";
import type { RecentItem, VaultRoot } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import type { ContextMenuEntry } from "../ContextMenu";
import { LessonIcon, MindmapIcon } from "./SidebarIcons";

interface SidebarRecentPanelProps {
  recents: RecentItem[];
  lessonTopicIndex: Record<string, string>;
  onClearRecents: () => void;
  onOpenLesson: (relativePath: string) => Promise<void>;
  onOpenMindmap: (relativePath: string) => Promise<void>;
  onOpenContextMenu: (event: React.MouseEvent, items: ContextMenuEntry[]) => void;
  buildFileMenu: (root: VaultRoot, relativePath: string) => ContextMenuEntry[];
}

/** Recent documents list panel inside the left sidebar drawer. */
export function SidebarRecentPanel({
  recents,
  lessonTopicIndex,
  onClearRecents,
  onOpenLesson,
  onOpenMindmap,
  onOpenContextMenu,
  buildFileMenu,
}: SidebarRecentPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="flex-1 overflow-y-auto py-2">
      <div className="px-3 pb-2 flex items-center justify-between">
        <span className="text-[11px] uppercase tracking-wider text-[var(--tp-t-4)]">
          {t("sidebar.recent.title")}
        </span>
        {recents.length > 0 && (
          <button
            onClick={onClearRecents}
            aria-label={t("sidebar.tooltips.clearRecents")}
            title={t("sidebar.tooltips.clearRecents")}
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
      {recents.length === 0 ? (
        <div className="px-3 py-6 text-center text-sm text-[var(--tp-t-3)]">
          {t("sidebar.recent.empty")}
        </div>
      ) : (
        <ul className="space-y-0.5 px-2">
          {recents.map((r) => {
            const segs = r.relativePath.split("/");
            const fileStem = (segs[segs.length - 1] || "").replace(/\.json$/i, "");
            const name =
              r.type === "lesson"
                ? (lessonTopicIndex[r.relativePath] || "").trim() || fileStem
                : fileStem;
            const folderPath = segs.slice(0, -1).join(" / ");
            const root = r.type === "lesson" ? t("sidebar.sections.lessonPlans") : t("sidebar.sections.mindmaps");
            const breadcrumb = folderPath ? `${root} / ${folderPath}` : root;
            return (
              <li key={`${r.type}-${r.relativePath}`}>
                <button
                  onClick={() => {
                    if (r.type === "lesson") void onOpenLesson(r.relativePath);
                    else void onOpenMindmap(r.relativePath);
                  }}
                  onContextMenu={(e) =>
                    onOpenContextMenu(
                      e,
                      buildFileMenu(
                        r.type === "lesson" ? "Lesson Plans" : "Mindmaps",
                        r.relativePath,
                      ),
                    )
                  }
                  className="tp-tree-row w-full flex items-start gap-2 px-2 py-1.5 text-left"
                >
                  <div className="mt-0.5">
                    {r.type === "lesson" ? <LessonIcon /> : <MindmapIcon />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--tp-font-body-sm)]">{name}</div>
                    <div className="truncate text-[length:var(--tp-font-caption)]" style={{ color: "var(--tp-t-4)" }}>
                      {breadcrumb}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
