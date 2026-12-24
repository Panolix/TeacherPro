import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import {
  getOcrOptions,
  type OcrMode,
  type OcrStatus,
} from "./ocrEngineOptions";

export type { OcrMode, OcrStatus };

interface Props {
  status: OcrStatus | null;
  value: OcrMode;
  onChange: (mode: OcrMode) => void;
  disabled: boolean;
  layout?: "inline" | "row";
  placement?: "bottom" | "top";
}

export function OcrEngineSelect({
  status,
  value,
  onChange,
  disabled,
  layout = "inline",
  placement = "bottom",
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const labelId = useId();
  const listboxId = useId();

  const options = useMemo(
    () => (status ? getOcrOptions(status, t) : []),
    [status, t],
  );

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  if (!status || (!status.rapid && !status.languages) || !selected) return null;

  const isRow = layout === "row";

  const openMenu = (index = selectedIndex) => {
    if (disabled) return;
    setActiveIndex(index);
    setOpen(true);
  };

  const selectOption = (mode: OcrMode) => {
    onChange(mode);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        break;
      case "ArrowDown":
        event.preventDefault();
        if (!open) {
          openMenu(selectedIndex);
        } else {
          setActiveIndex((prev) => (prev + 1) % options.length);
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) {
          openMenu(selectedIndex);
        } else {
          setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
        }
        break;
      case "Home":
        if (open) {
          event.preventDefault();
          setActiveIndex(0);
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          setActiveIndex(options.length - 1);
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (!open) {
          openMenu(selectedIndex);
        } else if (options[activeIndex]) {
          selectOption(options[activeIndex].value);
        }
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={rootRef}
      className={
        isRow
          ? "flex items-center justify-between gap-4 py-2.5 border-b border-[var(--tp-b-1)]"
          : "inline-flex items-center gap-2.5"
      }
    >
      <div className={isRow ? "flex flex-col gap-0.5 min-w-0" : "shrink-0"}>
        <span
          id={labelId}
          onClick={() => triggerRef.current?.focus()}
          className={
            isRow
              ? "text-[13px] font-medium text-[var(--tp-t-1)] cursor-default"
              : "text-[12.5px] font-medium text-[var(--tp-t-2)] cursor-default"
          }
        >
          {t("subjectDb.ocrEngine")}
        </span>
        {isRow && (
          <span className="text-[12px] text-[var(--tp-t-4)]">
            {t("subjectDb.ocrEngineDesc")}
          </span>
        )}
      </div>

      <div className="relative shrink-0">
        <button
          ref={triggerRef}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-labelledby={labelId}
          disabled={disabled}
          onClick={() => (open ? setOpen(false) : openMenu(selectedIndex))}
          onKeyDown={handleKeyDown}
          className={[
            "inline-flex items-center justify-between gap-2.5 rounded-[var(--tp-radius-control)] border bg-[var(--tp-bg-3)] text-[var(--tp-t-1)] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            isRow
              ? "h-[var(--tp-control-lg)] min-w-[172px] px-3 text-[12.5px] font-medium"
              : "h-[var(--tp-control-md)] min-w-[152px] px-2.5 text-[12px] font-medium",
            open
              ? "border-[var(--tp-accent)] bg-[var(--tp-bg-4)]"
              : "border-[var(--tp-b-2)] hover:border-[var(--tp-b-3)] hover:bg-[var(--tp-bg-4)]",
          ].join(" ")}
        >
          <span className="truncate">{selected.label}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 text-[var(--tp-t-3)] transition-transform duration-150 ${open ? "rotate-180 text-[var(--tp-t-1)]" : ""}`}
            aria-hidden="true"
          />
        </button>

        {open && (
          <div
            id={listboxId}
            role="listbox"
            aria-labelledby={labelId}
            className={[
              "tp-menu-surface absolute right-0 z-[var(--tp-z-popover)] min-w-[256px] rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] p-1 shadow-2xl",
              placement === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5",
            ].join(" ")}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    selectOption(option.value);
                  }}
                  className={[
                    "w-full flex items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left transition-colors",
                    isSelected
                      ? "bg-[var(--tp-accent-tint)]"
                      : isActive
                        ? "bg-[var(--tp-bg-4)]"
                        : "hover:bg-[var(--tp-bg-4)]",
                  ].join(" ")}
                >
                  <span className="min-w-0 flex flex-col gap-0.5">
                    <span className="text-[12.5px] font-medium text-[var(--tp-t-1)] leading-tight">
                      {option.label}
                    </span>
                    <span className="text-[11px] text-[var(--tp-t-3)] leading-tight">
                      {option.description}
                    </span>
                  </span>
                  <Check
                    className={`w-3.5 h-3.5 shrink-0 transition-opacity ${isSelected ? "opacity-100 text-[var(--tp-accent)]" : "opacity-0"}`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
