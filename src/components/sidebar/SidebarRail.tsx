import {
  Calendar,
  Clock,
  FolderOpen,
  Search,
  Settings,
  Trash,
} from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import type { PanelType } from "./sidebarTreeSearch";

interface SidebarRailProps {
  activePanel: PanelType;
  pushPanelOpen: boolean;
  trashTotalCount: number;
  settingsOpen: boolean;
  onSelectPanel: (panel: PanelType) => void;
  onOpenSettings: () => void;
}

/** Always-visible 56px vertical icon rail on the far left of the workspace. */
export function SidebarRail({
  activePanel,
  pushPanelOpen,
  trashTotalCount,
  settingsOpen,
  onSelectPanel,
  onOpenSettings,
}: SidebarRailProps) {
  const { t } = useTranslation();

  const panelButtons: Array<{
    id: Exclude<PanelType, "trash">;
    title: string;
    icon: typeof FolderOpen;
  }> = [
    { id: "explorer", title: t("sidebar.rail.explorer"), icon: FolderOpen },
    { id: "search", title: t("sidebar.rail.search"), icon: Search },
    { id: "recent", title: t("sidebar.rail.recent"), icon: Clock },
    { id: "calendar", title: t("sidebar.rail.calendar"), icon: Calendar },
  ];

  return (
    <div
      className="print:hidden flex flex-col items-center py-4 gap-2 shrink-0 z-20"
      style={{
        width: "56px",
        background: "var(--tp-bg-1)",
        borderRight: "1px solid var(--tp-b-1)",
      }}
    >
      <img
        src="/icon.png"
        alt="TeacherPro"
        className="w-8 h-8 rounded-md mb-2"
      />

      <div className="w-6 h-px bg-[var(--tp-b-1)] my-1" />

      {panelButtons.map(({ id, title, icon: Icon }) => (
        <button
          key={id}
          onClick={() => onSelectPanel(id)}
          title={title}
          className={`w-11 h-11 inline-flex items-center justify-center rounded-[10px] transition-all ${
            activePanel === id && pushPanelOpen
              ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
              : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
          }`}
        >
          <Icon className="w-5 h-5" />
        </button>
      ))}

      <div className="flex-1" />

      <button
        onClick={() => onSelectPanel("trash")}
        title={trashTotalCount > 0 ? `${t("sidebar.rail.trash")} (${trashTotalCount})` : t("sidebar.rail.trash")}
        className={`relative w-11 h-11 inline-flex items-center justify-center rounded-[10px] transition-all ${
          activePanel === "trash" && pushPanelOpen
            ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
            : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
        }`}
      >
        <Trash className="w-5 h-5" />
        {trashTotalCount > 0 && (
          <span
            className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full text-[11px] font-semibold flex items-center justify-center"
            style={{ background: "var(--tp-accent)", color: "#06131c" }}
          >
            {trashTotalCount}
          </span>
        )}
      </button>

      <button
        onClick={onOpenSettings}
        title={t("sidebar.rail.settings")}
        className={`w-11 h-11 inline-flex items-center justify-center rounded-[10px] transition-all ${
          settingsOpen
            ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
            : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
        }`}
      >
        <Settings className="w-5 h-5" />
      </button>
    </div>
  );
}
