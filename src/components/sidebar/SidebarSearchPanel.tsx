import { FileText, Search, Trash2, X } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { LessonIcon, MindmapIcon } from "./SidebarIcons";
import type { SidebarSearchResult } from "./sidebarTreeSearch";

interface SidebarSearchPanelProps {
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  searchResults: SidebarSearchResult[];
  lessonTopicIndex: Record<string, string>;
  onOpenLesson: (relativePath: string) => Promise<void>;
  onOpenMindmap: (relativePath: string) => Promise<void>;
  onOpenMaterialPreview: (
    relativePath: string,
    rootFolder?: "Materials" | "Trash",
    displayName?: string,
  ) => void | Promise<void>;
  onOpenVaultPreview: (preview: {
    type: "lesson" | "mindmap";
    relativePath: string;
    rootFolder: "Trash";
    displayName: string;
  }) => void;
}

/** Search panel for lessons, mindmaps, materials, and trashed files inside the active vault. */
export function SidebarSearchPanel({
  searchQuery,
  onSearchQueryChange,
  searchResults,
  lessonTopicIndex,
  onOpenLesson,
  onOpenMindmap,
  onOpenMaterialPreview,
  onOpenVaultPreview,
}: SidebarSearchPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="flex-1 overflow-y-auto py-2">
      <div className="px-3 pb-2">
        <div
          className="flex items-center gap-2 px-3 py-2 rounded-md transition-colors focus-within:border-[var(--tp-accent)]"
          style={{
            background: "var(--tp-bg-2)",
            border: "1px solid var(--tp-b-2)",
          }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--tp-t-3)" }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            aria-label={t("sidebar.search.placeholder")}
            placeholder={t("sidebar.search.placeholder")}
            className="flex-1 min-w-0 bg-transparent outline-none border-none text-[12.5px]"
            style={{ color: "var(--tp-t-1)" }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange("")}
              aria-label={t("common.clear")}
              title={t("common.clear")}
              className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {searchQuery.trim() === "" ? (
        <div className="px-3 py-4 text-center text-sm text-[var(--tp-t-3)]">
          {t("sidebar.search.typeToSearch")}
        </div>
      ) : searchResults.length === 0 ? (
        <div className="px-3 py-4 text-center text-sm text-[var(--tp-t-3)]">
          {t("sidebar.search.noResults", { query: searchQuery })}
        </div>
      ) : (
        <ul className="space-y-0.5 px-2 mt-2">
          {searchResults.map((item) => {
            const rawDisplayName = "displayName" in item ? item.displayName : item.name;
            const displayName = (
              item.kind === "lesson"
                ? (lessonTopicIndex[item.relativePath] || "").trim() || rawDisplayName
                : rawDisplayName
            ).replace(/\.json$/i, "");
            let subtitle = "";
            let key = `${item.kind}-${item.relativePath}`;

            if (item.kind === "lesson" || item.kind === "mindmap") {
              const rootLabel =
                item.kind === "lesson"
                  ? t("sidebar.sections.lessonPlans")
                  : t("sidebar.sections.mindmaps");
              subtitle = item.folderPath
                ? `${rootLabel} / ${item.folderPath.split("/").join(" / ")}`
                : rootLabel;
            } else if (item.kind === "material") {
              subtitle = item.folderPath
                ? `${t("sidebar.sections.materials")} / ${item.folderPath.split("/").join(" / ")}`
                : t("sidebar.sections.materials");
            } else if (item.kind === "trash") {
              subtitle = `${t("sidebar.sections.trash")} / ${item.section}`;
              key += `-${item.section}`;
            } else if (item.kind === "trash-material") {
              subtitle = `${t("sidebar.sections.trash")} / ${t("sidebar.sections.materials")}`;
              key += `-${item.section}`;
            }

            return (
              <li key={key}>
                <button
                  onClick={() => {
                    if (item.kind === "lesson") {
                      void onOpenLesson(item.relativePath);
                    } else if (item.kind === "mindmap") {
                      void onOpenMindmap(item.relativePath);
                    } else if (item.kind === "material") {
                      void onOpenMaterialPreview(item.relativePath);
                    } else if (item.kind === "trash-material") {
                      void onOpenMaterialPreview(
                        item.relativePath,
                        "Trash",
                        item.displayName,
                      );
                    } else if (item.kind === "trash") {
                      onOpenVaultPreview({
                        type: item.itemType,
                        relativePath: item.relativePath,
                        rootFolder: "Trash",
                        displayName: item.displayName,
                      });
                    }
                  }}
                  className="tp-tree-row w-full flex items-start gap-2 px-2 py-1.5 text-left"
                >
                  <div className="mt-0.5">
                    {item.kind === "lesson" ? (
                      <LessonIcon />
                    ) : item.kind === "mindmap" ? (
                      <MindmapIcon />
                    ) : item.kind === "material" || item.kind === "trash-material" ? (
                      <FileText className="w-4 h-4 shrink-0 text-amber-400/80" />
                    ) : (
                      <Trash2 className="w-4 h-4 shrink-0 text-[var(--tp-t-3)]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--tp-font-body-sm)]">{displayName}</div>
                    <div className="truncate text-[length:var(--tp-font-caption)]" style={{ color: "var(--tp-t-4)" }}>
                      {subtitle}
                    </div>
                    {"snippet" in item && item.snippet && (
                      <div
                        className="mt-0.5 line-clamp-2 text-[length:var(--tp-font-caption)] leading-snug"
                        style={{ color: "var(--tp-t-3)" }}
                      >
                        {item.snippet}
                      </div>
                    )}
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
