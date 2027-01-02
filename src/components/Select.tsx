import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

interface OptionProps {
  value?: string | number;
  disabled?: boolean;
  hidden?: boolean;
  children?: ReactNode;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
  id?: string;
  className?: string;
  size?: "default" | "compact";
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

interface OptionItem {
  value: string;
  label: ReactNode;
  disabled: boolean;
}

interface MenuCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

const MENU_MAX_HEIGHT = 260;
const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;
const MENU_MIN_WIDTH = 150;
const CLOSE_FADE_MS = 80;
const TYPEAHEAD_RESET_MS = 500;

function getFocusable(root: ParentNode): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter(
    (element) =>
      !element.closest(".csd-menu") &&
      element.tabIndex >= 0 &&
      (element.offsetWidth > 0 || element.offsetHeight > 0)
  );
}

/**
 * Shared Document Suite `.csd` dropdown (matches FolioScan, Lore & FilmLogPro):
 * portalled to <body>, auto-flipping, 0ms open / 80ms fade close, single focus
 * ring, deepened accent hover on selected items, no press bounce, 500ms typeahead.
 */
export default function Select({
  value,
  onChange,
  children,
  disabled = false,
  id,
  className = "",
  size = "default",
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [flip, setFlip] = useState(false);
  const [coords, setCoords] = useState<MenuCoords>({ left: 0, width: 0, top: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const trigRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typeaheadRef = useRef("");
  const typeaheadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuId = `csd-menu-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;

  const options = useMemo<OptionItem[]>(() => {
    const items: OptionItem[] = [];
    Children.forEach(children, (child) => {
      if (!isValidElement<OptionProps>(child) || child.type !== "option") return;
      if (child.props.hidden) return;
      items.push({
        value: String(child.props.value ?? ""),
        label: child.props.children,
        disabled: Boolean(child.props.disabled),
      });
    });
    return items;
  }, [children]);

  const selected = options.find((option) => option.value === String(value));
  const isDisabled = disabled || options.length === 0;

  const computeCoords = useCallback((): { coords: MenuCoords; flip: boolean } | null => {
    const trigger = trigRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const menuHeight = Math.min(menuRef.current?.scrollHeight || 220, MENU_MAX_HEIGHT);
    const spaceBelow = window.innerHeight - rect.bottom;
    const shouldFlip = spaceBelow < menuHeight + 12 && rect.top > menuHeight + 12;
    const availableWidth = Math.max(0, window.innerWidth - VIEWPORT_MARGIN * 2);
    const minW = size === "compact" ? Math.max(rect.width, 96) : Math.max(rect.width, MENU_MIN_WIDTH);
    const width = Math.min(minW, availableWidth);
    const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), maxLeft);
    if (shouldFlip) {
      return {
        flip: true,
        coords: { left, width, bottom: window.innerHeight - rect.top + MENU_GAP },
      };
    }
    return {
      flip: false,
      coords: { left, width, top: rect.bottom + MENU_GAP },
    };
  }, [size]);

  const position = useCallback(() => {
    const next = computeCoords();
    if (!next) return;
    setFlip(next.flip);
    setCoords(next.coords);
  }, [computeCoords]);

  const openMenu = useCallback(() => {
    if (isDisabled) return;
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const next = computeCoords();
    if (next) {
      setFlip(next.flip);
      setCoords(next.coords);
    }
    setRendered(true);
    setOpen(true);
  }, [computeCoords, isDisabled]);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    typeaheadRef.current = "";
    if (typeaheadTimer.current !== null) {
      clearTimeout(typeaheadTimer.current);
      typeaheadTimer.current = null;
    }
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setRendered(false);
    }, CLOSE_FADE_MS);
    if (restoreFocus) trigRef.current?.focus();
  }, []);

  useEffect(
    () => () => {
      if (closeTimer.current !== null) clearTimeout(closeTimer.current);
      if (typeaheadTimer.current !== null) clearTimeout(typeaheadTimer.current);
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open) return;
    position();
    const menu = menuRef.current;
    if (!menu) return;
    const target =
      menu.querySelector<HTMLButtonElement>(".csd-option.is-selected:not(:disabled)") ??
      menu.querySelector<HTMLButtonElement>(".csd-option:not(:disabled)");
    target?.focus({ preventScroll: true });
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onMove = () => position();
    const onScroll = (event: Event) => {
      if (event.target === menuRef.current) return;
      position();
    };
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (wrapRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      close(false);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", onDocumentClick);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", onDocumentClick);
    };
  }, [open, position, close]);

  const selectOption = (option: OptionItem) => {
    if (option.disabled) return;
    const changed = option.value !== String(value);
    close(true);
    if (changed) onChange(option.value);
  };

  const onTriggerClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (isDisabled) return;
    if (open) close(false);
    else openMenu();
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isDisabled) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (open) close(false);
      else openMenu();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(".csd-option:not(:disabled)") ?? []
    );
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(current + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(current - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const trigger = trigRef.current;
      close(false);
      if (!trigger) return;
      const scope: ParentNode = trigger.closest('[role="dialog"], [aria-modal="true"]') ?? document;
      const focusable = getFocusable(scope);
      const index = focusable.indexOf(trigger);
      if (index === -1) {
        trigger.focus();
        return;
      }
      const nextIndex = index + (event.shiftKey ? -1 : 1);
      const wrappedIndex = ((nextIndex % focusable.length) + focusable.length) % focusable.length;
      (focusable[wrappedIndex] ?? trigger).focus();
    } else if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      (event.key !== " " || typeaheadRef.current.length > 0)
    ) {
      const query = (typeaheadRef.current + event.key).toLowerCase();
      typeaheadRef.current = query;
      if (typeaheadTimer.current !== null) clearTimeout(typeaheadTimer.current);
      typeaheadTimer.current = setTimeout(() => {
        typeaheadTimer.current = null;
        typeaheadRef.current = "";
      }, TYPEAHEAD_RESET_MS);
      const start = current >= 0 ? current : -1;
      const ordered =
        query.length === 1
          ? [...items.slice(start + 1), ...items.slice(0, start + 1)]
          : [...items.slice(Math.max(0, start)), ...items.slice(0, Math.max(0, start))];
      const match = ordered.find((item) =>
        (item.querySelector("span")?.textContent ?? item.textContent ?? "")
          .trim()
          .toLowerCase()
          .startsWith(query)
      );
      if (match) {
        event.preventDefault();
        match.focus();
      } else if (event.key === " ") {
        event.preventDefault();
      }
    }
  };

  const menuStyle: CSSProperties = flip
    ? {
        position: "fixed",
        left: coords.left,
        width: coords.width,
        right: "auto",
        top: "auto",
        bottom: coords.bottom,
        zIndex: 250,
      }
    : {
        position: "fixed",
        left: coords.left,
        width: coords.width,
        right: "auto",
        top: coords.top,
        bottom: "auto",
        zIndex: 250,
      };

  return (
    <div
      ref={wrapRef}
      className={`csd${size === "compact" ? " is-compact" : ""}${open ? " is-open" : ""}${flip ? " is-flip" : ""}${className ? ` ${className}` : ""}`}
    >
      <button
        ref={trigRef}
        type="button"
        id={id}
        className="csd-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={isDisabled}
        onClick={onTriggerClick}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="csd-label">
          {selected?.label ?? (String(value) === "" ? "" : String(value))}
        </span>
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
            id={menuId}
            className={`csd-menu${open ? " is-open" : ""}${flip ? " is-flip" : ""}`}
            role="listbox"
            style={menuStyle}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={onMenuKeyDown}
          >
            {options.map((option, index) => {
              const isSelected = option.value === String(value);
              return (
                <button
                  key={`${option.value}-${index}`}
                  type="button"
                  className={`csd-option${isSelected ? " is-selected" : ""}`}
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  data-index={index}
                  onClick={(event) => {
                    event.stopPropagation();
                    selectOption(option);
                  }}
                >
                  <span>{option.label}</span>
                  {isSelected && (
                    <span className="csd-check" aria-hidden="true">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
