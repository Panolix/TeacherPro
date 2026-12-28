import { useEffect, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  METHOD_BANK_FILTER_TYPES,
  METHOD_TYPE_ACCENT,
  sortMethodBankItems,
} from "../../utils/methodBank";
import type { MethodBankItem, MethodBankType } from "../../utils/methodBank";

interface Props {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  error: string | null;
  items: MethodBankItem[];
  onInsert: (item: MethodBankItem) => void;
}

const ACTIVE_FILTER_CLASSES: Record<MethodBankType, string> = {
  phase: "border-cyan-400/50 bg-cyan-500/15 text-cyan-300",
  method: "border-amber-400/50 bg-amber-500/15 text-amber-300",
  socialForm: "border-emerald-400/50 bg-emerald-500/15 text-emerald-300",
};

/** Slide-in Method Bank browser with congruent filters and in-card title-only insertion. */
export function MethodBankPanel({ open, onClose, loading, error, items, onInsert }: Props) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<MethodBankType | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = sortMethodBankItems(items).filter((entry) => {
    if (typeFilter && entry.type !== typeFilter) {
      return false;
    }
    if (!normalizedSearch) {
      return true;
    }
    const searchable = `${entry.title}\n${entry.summary}\n${entry.description}\n${entry.duration}`.toLowerCase();
    return searchable.includes(normalizedSearch);
  });

  useEffect(() => {
    if (filtered.length === 0) {
      setExpandedId(null);
      return;
    }
    if (expandedId && !filtered.some((entry) => entry.id === expandedId)) {
      setExpandedId(null);
    }
  }, [filtered, expandedId]);

  const getTypeLabel = (type: MethodBankType): string => {
    if (type === "phase") return t("editor.methodBank.phase");
    if (type === "socialForm") return t("editor.methodBank.social");
    return t("editor.methodBank.method");
  };

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      role="dialog"
      aria-label={t("editor.panels.methodBank")}
      className={`fixed left-0 top-0 bottom-0 z-[var(--tp-z-drawer)] w-[336px] max-w-[336px] print:hidden flex flex-col transition-transform duration-300 ease-in-out ${
        open ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="flex h-full flex-col border-r border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] shadow-2xl">
        {/* 48px Header matching TopBar & SidebarMinimal */}
        <div className="flex h-[var(--tp-topbar-h)] shrink-0 items-center gap-2 border-b border-[var(--tp-b-1)] px-3">
          <BookOpen className="h-4 w-4 shrink-0 text-[var(--tp-accent)]" />
          <span className="flex-1 truncate text-[14px] font-semibold text-[var(--tp-t-1)]">
            {t("editor.panels.methodBank")}
          </span>
          <span className="inline-flex h-[24px] min-w-[38px] shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-[7px] text-[13px] font-medium text-[var(--tp-t-3)] tabular-nums">
            {filtered.length}
          </span>
          <button
            type="button"
            onClick={() => onClose()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            title={t("editor.panels.closeMethodBank")}
            aria-label={t("editor.panels.closeMethodBank")}
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.15} />
          </button>
        </div>

        {/* Search + Congruent r=6px semantic filter buttons (no colored dots) */}
        <div className="shrink-0 space-y-2 border-b border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-3 py-2.5">
          <div className="flex h-[28px] items-center gap-2 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-2.5 focus-within:border-[var(--tp-accent)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--tp-t-3)]" />
            <input
              type="text"
              value={search}
              aria-label={t("editor.methodBank.searchMethods")}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("editor.methodBank.searchMethods")}
              className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--tp-t-1)] outline-none placeholder:text-[var(--tp-t-3)]"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTypeFilter(null)}
              className={`flex-auto h-[28px] rounded-[var(--tp-radius-control)] border px-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                typeFilter === null
                  ? "border-[var(--tp-accent)]/50 bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
                  : "border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
              }`}
            >
              {t("editor.methodBank.all")}
            </button>
            {METHOD_BANK_FILTER_TYPES.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter((previous) => (previous === key ? null : key))}
                className={`flex-auto h-[28px] rounded-[var(--tp-radius-control)] border px-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                  typeFilter === key
                    ? ACTIVE_FILTER_CLASSES[key]
                    : "border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                }`}
              >
                {getTypeLabel(key)}
              </button>
            ))}
          </div>
        </div>

        {/* Full-height card list with in-card expand & title-only Insert */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--tp-bg-app)] p-3 [scrollbar-gutter:stable] [scrollbar-width:thin] [scrollbar-color:var(--tp-scrollbar-thumb)_var(--tp-scrollbar-track)] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-[var(--tp-scrollbar-track)] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--tp-scrollbar-thumb)]">
          {loading && (
            <p className="text-[13px] text-[var(--tp-t-3)]">{t("editor.methodBank.loading")}</p>
          )}

          {!loading && error && (
            <p className="rounded-[var(--tp-radius-control)] border border-red-500/40 bg-red-500/10 px-3 py-2 text-[13px] text-red-200">
              {error}
            </p>
          )}

          {!loading && !error && filtered.length === 0 && (
            <p className="text-[13px] text-[var(--tp-t-3)]">{t("editor.methodBank.noMethodsMatch")}</p>
          )}

          {!loading && !error && filtered.length > 0 && (
            <div className="space-y-2">
              {filtered.map((entry) => {
                const isExpanded = expandedId === entry.id;
                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    draggable={false}
                    onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    onDoubleClick={() => onInsert(entry)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        if (event.key === "Enter" && isExpanded) {
                          onInsert(entry);
                        } else {
                          setExpandedId(isExpanded ? null : entry.id);
                        }
                      }
                    }}
                    title={entry.title}
                    className={`w-full cursor-pointer rounded-[var(--tp-radius-card)] border p-2.5 text-left transition-colors ${
                      isExpanded
                        ? "border-[var(--tp-accent)]/50 bg-[var(--tp-bg-1)]"
                        : "border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] hover:border-[var(--tp-b-3)] hover:bg-[var(--tp-bg-2)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13px] font-semibold text-[var(--tp-t-1)]">
                        {entry.title}
                      </p>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className={`text-[13px] font-medium whitespace-nowrap ${METHOD_TYPE_ACCENT[entry.type]}`}>
                          {getTypeLabel(entry.type)}
                        </span>
                        <span className="inline-flex h-[24px] items-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-1.5 font-mono text-[13px] text-[var(--tp-t-3)] tabular-nums">
                          {entry.duration}
                        </span>
                      </div>
                    </div>

                    <p
                      className={`mt-1 text-[13px] leading-relaxed text-[var(--tp-t-3)] ${
                        isExpanded ? "" : "line-clamp-2"
                      }`}
                    >
                      {isExpanded ? entry.description : entry.summary}
                    </p>

                    {isExpanded && (
                      <div className="mt-2.5 space-y-1">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onInsert(entry);
                          }}
                          className="inline-flex h-[28px] w-full items-center justify-center whitespace-nowrap rounded-[var(--tp-radius-control)] bg-[var(--tp-accent)] px-3 text-[13px] font-semibold text-[#06131c] hover:bg-[var(--tp-accent-hover)]"
                        >
                          {t("editor.methodBank.insert")}
                        </button>
                        <p className="text-center text-[13px] text-[var(--tp-t-4)]">
                          {t("editor.methodBank.insertTitleOnly")}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
