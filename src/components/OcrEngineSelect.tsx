import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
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
  placement?: "bottom" | "top" | "auto";
}

interface MenuCoords {
  right: number;
  width: number;
  top?: number;
  bottom?: number;
}

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;
const CLOSE_FADE_MS = 80;

export function OcrEngineSelect({
  status,
  value,
  onChange,
  disabled,
  layout = "inline",
  placement = "auto",
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [flip, setFlip] = useState(false);
  const [coords, setCoords] = useState<MenuCoords>({ right: 8, width: 220, top: 0 });
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  const computeCoords = useCallback((): { coords: MenuCoords; flip: boolean } | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const estHeight = menuRef.current?.scrollHeight || Math.max(160, options.length * 52 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const shouldFlip =
      placement === "top"
        ? true
        : placement === "bottom"
          ? false
          : spaceBelow < estHeight + 12 && spaceAbove > spaceBelow;
    const rawWidth = Math.max(rect.width, 220);
    const maxW = Math.max(0, window.innerWidth - VIEWPORT_MARGIN * 2);
    const measuredW = menuRef.current?.offsetWidth || rawWidth;
    const width = Math.min(Math.max(rawWidth, measuredW), maxW);
    const rawRight = window.innerWidth - rect.right;
    const maxRight = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    const right = Math.min(Math.max(VIEWPORT_MARGIN, rawRight), maxRight);
    if (shouldFlip) {
      return {
        flip: true,
        coords: { right, width, bottom: window.innerHeight - rect.top + MENU_GAP },
      };
    }
    return {
      flip: false,
      coords: { right, width, top: rect.bottom + MENU_GAP },
    };
  }, [options.length, placement]);

  const position = useCallback(() => {
    const next = computeCoords();
    if (!next) return;
    setFlip(next.flip);
    setCoords(next.coords);
  }, [computeCoords]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setRendered(false);
    }, CLOSE_FADE_MS);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const openMenu = useCallback(
    (index = selectedIndex) => {
      if (disabled) return;
      if (closeTimer.current) {
        clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      setActiveIndex(index);
      const next = computeCoords();
      if (next) {
        setFlip(next.flip);
        setCoords(next.coords);
      }
      setRendered(true);
      setOpen(true);
    },
    [computeCoords, disabled, selectedIndex],
  );

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    if (!open) return;
    position();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onMove = () => position();
    const onScroll = (event: Event) => {
      if (event.target === menuRef.current) return;
      position();
    };
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMenu(true);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleEscape, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [open, position, closeMenu]);

  if (!status || (!status.rapid && !status.languages) || !selected) return null;

  const isRow = layout === "row";

  const selectOption = (mode: OcrMode) => {
    const changed = mode !== value;
    closeMenu(true);
    if (changed) onChange(mode);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "Tab":
        if (open) closeMenu(false);
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
        }
        break;
      case "ArrowDown":
        event.preventDefault();
        if (!open) openMenu(selectedIndex);
        else setActiveIndex((prev) => (prev + 1) % options.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) openMenu(selectedIndex);
        else setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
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
        if (!open) openMenu(selectedIndex);
        else if (options[activeIndex]) selectOption(options[activeIndex].value);
        break;
      default:
        break;
    }
  };

  const menuStyle: CSSProperties = flip
    ? {
        position: "fixed",
        right: coords.right,
        left: "auto",
        width: "max-content",
        minWidth: Math.max(triggerRef.current?.getBoundingClientRect().width || 0, 220),
        maxWidth: "min(340px, calc(100vw - 16px))",
        top: "auto",
        bottom: coords.bottom,
        maxHeight: 280,
        zIndex: 250,
      }
    : {
        position: "fixed",
        right: coords.right,
        left: "auto",
        width: "max-content",
        minWidth: Math.max(triggerRef.current?.getBoundingClientRect().width || 0, 220),
        maxWidth: "min(340px, calc(100vw - 16px))",
        top: coords.top,
        bottom: "auto",
        maxHeight: 280,
        zIndex: 250,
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
              : "text-[13px] font-medium text-[var(--tp-t-2)] cursor-default"
          }
        >
          {t("subjectDb.ocrEngine")}
        </span>
        {isRow && (
          <span className="text-[13px] text-[var(--tp-t-4)]">
            {t("subjectDb.ocrEngineDesc")}
          </span>
        )}
      </div>

      <div className={`csd is-auto shrink-0${open ? " is-open" : ""}${flip ? " is-flip" : ""}`}>
        <button
          ref={triggerRef}
          type="button"
          className="csd-trigger"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-labelledby={labelId}
          aria-activedescendant={
            open && options[activeIndex] ? `${listboxId}-option-${activeIndex}` : undefined
          }
          disabled={disabled}
          onClick={() => (open ? closeMenu(false) : openMenu(selectedIndex))}
          onKeyDown={handleKeyDown}
          style={{
            minWidth: isRow ? 172 : 152,
            height: isRow ? "var(--tp-control-lg, 32px)" : "var(--tp-control-md, 28px)",
          }}
        >
          <span className="csd-label">{selected.label}</span>
          <svg
            className="csd-chevron"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {rendered &&
          createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-labelledby={labelId}
              className={`csd-menu${open ? " is-open" : ""}${flip ? " is-flip" : ""}`}
              style={menuStyle}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {options.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;
                return (
                  <button
                    key={option.value}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => {
                      if (open) setActiveIndex(index);
                    }}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      selectOption(option.value);
                    }}
                    className={[
                      "shrink-0 w-full flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-2 text-left whitespace-nowrap transition-[background-color,color] duration-[60ms] ease-out",
                      isSelected
                        ? "bg-[color-mix(in_srgb,var(--tp-accent)_14%,transparent)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_23%,transparent)]"
                        : isActive
                          ? "bg-[var(--tp-bg-4)]"
                          : "hover:bg-[var(--tp-bg-4)]",
                    ].join(" ")}
                  >
                    <span className="min-w-0 flex flex-col gap-0.5">
                      <span
                        className={`text-[13px] font-medium leading-tight ${
                          isSelected ? "text-[var(--tp-accent)]" : "text-[var(--tp-t-1)]"
                        }`}
                      >
                        {option.label}
                      </span>
                      <span className="text-[13px] text-[var(--tp-t-3)] leading-tight">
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
            </div>,
            document.body,
          )}
      </div>
    </div>
  );
}
