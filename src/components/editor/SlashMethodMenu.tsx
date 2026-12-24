import { useEffect, useRef } from "react";
import { useTranslation } from "../../i18n/useTranslation";
import type { MethodBankItem, MethodBankType } from "../../utils/methodBank";
import { METHOD_TYPE_ACCENT } from "../../utils/methodBank";

export interface SlashMenuState {
  query: string;
  from: number;
  to: number;
  x: number;
  y: number;
  requiredType: MethodBankType | "time";
  selectedIndex: number;
}

interface SlashMethodMenuProps {
  slashMenu: SlashMenuState | null;
  suggestions: MethodBankItem[];
  onSelect: (entry: MethodBankItem) => void;
}

/** Floating slash-command suggestion popover for lesson table body cells. */
export function SlashMethodMenu({
  slashMenu,
  suggestions,
  onSelect,
}: SlashMethodMenuProps) {
  const { t } = useTranslation();
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const clampedIndex =
    slashMenu && suggestions.length > 0
      ? Math.max(0, Math.min(slashMenu.selectedIndex, suggestions.length - 1))
      : -1;

  useEffect(() => {
    if (!slashMenu || clampedIndex < 0) {
      return;
    }
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [slashMenu, clampedIndex]);

  if (!slashMenu) {
    return null;
  }

  return (
    <div
      className="fixed z-[var(--tp-z-popover)] w-[320px] overflow-hidden rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] shadow-2xl print:hidden"
      style={{ left: slashMenu.x, top: slashMenu.y }}
    >
      <div className="border-b border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-3 py-2 text-[11px] text-[var(--tp-t-3)]">
        {t(`editor.slashMenu.${slashMenu.requiredType}Suggestions`)}
      </div>
      <div
        role="listbox"
        aria-label={t(`editor.slashMenu.${slashMenu.requiredType}Suggestions`)}
        className="max-h-[250px] overflow-y-auto [scrollbar-width:thin] [scrollbar-color:var(--tp-scrollbar-thumb)_var(--tp-scrollbar-track)] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-[var(--tp-scrollbar-track)] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--tp-scrollbar-thumb)]"
      >
        {suggestions.length === 0 ? (
          <div className="px-3 py-2 text-[11px] text-[var(--tp-t-3)]">
            {t("editor.slashMenu.noMatches", { query: slashMenu.query })}
          </div>
        ) : (
          suggestions.map((entry, index) => {
            const isSelected = index === clampedIndex;
            return (
              <button
                key={`slash-${entry.id}`}
                ref={isSelected ? activeItemRef : undefined}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelect(entry);
                }}
                className={`w-full px-3 py-2 text-left transition-colors ${
                  isSelected
                    ? "bg-[var(--tp-accent)]/20"
                    : "hover:bg-[var(--tp-bg-4)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12px] font-medium text-[var(--tp-t-1)]">{entry.title}</span>
                  <span className={`shrink-0 text-[11px] ${METHOD_TYPE_ACCENT[entry.type]}`}>
                    {entry.duration}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-[var(--tp-t-3)]">{entry.summary}</p>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
