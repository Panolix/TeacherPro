import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  type?: "item";
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  onClick?: () => void;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
  submenu?: ContextMenuEntry[];
}

export interface ContextMenuDivider {
  type: "divider";
}

export interface ContextMenuSection {
  type: "section";
  label: string;
}

export interface ContextMenuColorGrid {
  type: "color-grid";
  colors: string[];
  active?: string;
  onPick: (color: string) => void;
}

export type ContextMenuEntry =
  | ContextMenuItem
  | ContextMenuDivider
  | ContextMenuSection
  | ContextMenuColorGrid;

interface Props {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  /** Localized accessible label for the menu container. */
  ariaLabel?: string;
  /** Reserve a uniform icon gutter on every row so text labels stay aligned. */
  alignIcons?: boolean;
}

const VIEWPORT_PAD = 8;
const SUBMENU_CLOSE_DELAY_MS = 220;

export function ContextMenu({ x, y, items, onClose, ariaLabel, alignIcons = false }: Props) {
  const menuId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pendingSubmenuFocusRef = useRef<string | null>(null);
  const [pos, setPos] = useState({ x, y });
  const [openSubmenuIdx, setOpenSubmenuIdx] = useState<number | null>(null);
  const openSubmenuIdxRef = useRef<number | null>(null);
  openSubmenuIdxRef.current = openSubmenuIdx;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const submenuOpenTimer = useRef<number | null>(null);
  const submenuCloseTimer = useRef<number | null>(null);
  const hasAnyIcon = alignIcons || items.some((entry) => Boolean((entry as ContextMenuItem).icon));

  const cancelOpenTimer = () => {
    if (submenuOpenTimer.current) {
      window.clearTimeout(submenuOpenTimer.current);
      submenuOpenTimer.current = null;
    }
  };
  const cancelCloseTimer = () => {
    if (submenuCloseTimer.current) {
      window.clearTimeout(submenuCloseTimer.current);
      submenuCloseTimer.current = null;
    }
  };
  const scheduleCloseSubmenu = (onlyIdx?: number) => {
    cancelCloseTimer();
    submenuCloseTimer.current = window.setTimeout(() => {
      if (onlyIdx === undefined) {
        setOpenSubmenuIdx(null);
      } else {
        setOpenSubmenuIdx((cur) => (cur === onlyIdx ? null : cur));
      }
    }, SUBMENU_CLOSE_DELAY_MS);
  };

  // Close on outside click / capture-phase Escape
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (ref.current && ref.current.contains(target as Node)) return;
      // Submenus are portaled to document.body so ancestor transforms can never displace them.
      if (target?.closest?.(".tp-cm-submenu-pop")) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const curSubIdx = openSubmenuIdxRef.current;
      if (curSubIdx !== null) {
        const trigger = ref.current?.querySelector<HTMLElement>(
          `[data-menu-idx="${curSubIdx}"]`,
        );
        setOpenSubmenuIdx(null);
        trigger?.focus();
        return;
      }
      const prev = previousFocusRef.current;
      onCloseRef.current();
      if (prev && prev.isConnected && typeof prev.focus === "function") {
        prev.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      cancelOpenTimer();
      cancelCloseTimer();
    };
  }, []);

  // Capture previously focused element and move keyboard focus into the menu when it opens.
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      const first = ref.current?.querySelector<HTMLElement>(
        ".tp-cm-item:not(.disabled)",
      );
      (first ?? ref.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // When ArrowRight opens a portalled submenu, focus its first enabled item once mounted & visible.
  useEffect(() => {
    const targetSubmenuId = pendingSubmenuFocusRef.current;
    if (openSubmenuIdx === null || !targetSubmenuId) return;
    const submenuEl = document.getElementById(targetSubmenuId);
    if (!submenuEl) return;
    pendingSubmenuFocusRef.current = null;
    const firstSub = submenuEl.querySelector<HTMLElement>(
      ".tp-cm-item:not(.disabled)",
    );
    firstSub?.focus();
  }, [openSubmenuIdx]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    const menuItems = Array.from(
      ref.current.querySelectorAll<HTMLElement>(
        ":scope > .tp-cm-item:not(.disabled)",
      ),
    );
    if (menuItems.length === 0) return;
    const activeIndex = menuItems.indexOf(document.activeElement as HTMLElement);

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next =
        activeIndex < 0
          ? event.key === "ArrowDown"
            ? 0
            : menuItems.length - 1
          : (activeIndex + delta + menuItems.length) % menuItems.length;
      menuItems[next]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      menuItems[event.key === "Home" ? 0 : menuItems.length - 1]?.focus();
    } else if (event.key === "Enter" || event.key === " ") {
      const focused = document.activeElement as HTMLElement | null;
      if (
        focused?.classList.contains("tp-cm-item") &&
        !focused.classList.contains("disabled")
      ) {
        event.preventDefault();
        focused.click();
      }
    } else if (event.key === "ArrowRight" && activeIndex >= 0) {
      const activeItem = menuItems[activeIndex];
      if (activeItem.classList.contains("has-submenu")) {
        event.preventDefault();
        const submenuId = activeItem.getAttribute("data-submenu-id");
        const idxAttr = activeItem.getAttribute("data-menu-idx");
        const itemIdx = idxAttr !== null ? Number(idxAttr) : null;
        if (submenuId) {
          const existingSub = document.getElementById(submenuId);
          if (existingSub) {
            existingSub.querySelector<HTMLElement>(".tp-cm-item:not(.disabled)")?.focus();
          } else if (itemIdx !== null && !Number.isNaN(itemIdx)) {
            pendingSubmenuFocusRef.current = submenuId;
            setOpenSubmenuIdx(itemIdx);
          }
        }
      }
    } else if (event.key === "ArrowLeft" && openSubmenuIdx !== null) {
      event.preventDefault();
      const trigger = ref.current.querySelector<HTMLElement>(
        `[data-menu-idx="${openSubmenuIdx}"]`,
      );
      setOpenSubmenuIdx(null);
      trigger?.focus();
    }
  };

  // Reposition root menu so it fully fits inside the viewport
  useLayoutEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    // Use documentElement for more reliable app boundary detection in Tauri
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    let nx = x;
    let ny = y;
    // Ensure menu doesn't overflow right edge
    if (nx + rect.width + VIEWPORT_PAD > vw) {
      nx = Math.max(VIEWPORT_PAD, vw - rect.width - VIEWPORT_PAD);
    }
    // Ensure menu doesn't overflow bottom edge
    if (ny + rect.height + VIEWPORT_PAD > vh) {
      ny = Math.max(VIEWPORT_PAD, vh - rect.height - VIEWPORT_PAD);
    }
    // Ensure menu doesn't overflow left edge (in case x was very small)
    if (nx < VIEWPORT_PAD) nx = VIEWPORT_PAD;
    // Ensure menu doesn't overflow top edge
    if (ny < VIEWPORT_PAD) ny = VIEWPORT_PAD;
    setPos((prev) => (prev.x !== nx || prev.y !== ny ? { x: nx, y: ny } : prev));
  }, [x, y, items]);

  const renderItem = (entry: ContextMenuEntry, idx: number) => {
    if ((entry as ContextMenuDivider).type === "divider") {
      return <div key={`d-${idx}`} className="tp-cm-divider" />;
    }
    if ((entry as ContextMenuSection).type === "section") {
      return (
        <div key={`s-${idx}`} className="tp-cm-section">
          {(entry as ContextMenuSection).label}
        </div>
      );
    }
    if ((entry as ContextMenuColorGrid).type === "color-grid") {
      const cg = entry as ContextMenuColorGrid;
      return (
        <div key={`c-${idx}`} className="tp-cm-color-grid">
          {cg.colors.map((c) => (
            <button
              key={c}
              className={`tp-cm-color-dot ${cg.active === c ? "active" : ""}`}
              style={{ background: c }}
              onClick={() => {
                cg.onPick(c);
                onClose();
              }}
              aria-label={`Color ${c}`}
            />
          ))}
        </div>
      );
    }

    const it = entry as ContextMenuItem;
    const hasSubmenu = !!it.submenu && it.submenu.length > 0;
    const isSubmenuOpen = openSubmenuIdx === idx;
    const submenuId = hasSubmenu ? `${menuId}-submenu-${idx}` : undefined;

    return (
      <SubmenuItem
        key={`i-${idx}`}
        item={it}
        itemIdx={idx}
        submenuId={submenuId}
        hasSubmenu={hasSubmenu}
        isOpen={isSubmenuOpen}
        reserveIconGutter={hasAnyIcon}
        onClose={onClose}
        onCloseSubmenu={() => setOpenSubmenuIdx(null)}
        onMouseEnterItem={() => {
          cancelCloseTimer();
          if (hasSubmenu) {
            cancelOpenTimer();
            const delay = openSubmenuIdx !== null ? 0 : 120;
            submenuOpenTimer.current = window.setTimeout(() => {
              setOpenSubmenuIdx(idx);
            }, delay);
          } else {
            cancelOpenTimer();
            if (openSubmenuIdx !== null) {
              scheduleCloseSubmenu();
            }
          }
        }}
        onMouseLeaveItem={() => {
          cancelOpenTimer();
          if (hasSubmenu && isSubmenuOpen) {
            scheduleCloseSubmenu(idx);
          }
        }}
        onClickItem={(e) => {
          if (it.disabled) return;
          if (hasSubmenu) {
            e.stopPropagation();
            setOpenSubmenuIdx(isSubmenuOpen ? null : idx);
            return;
          }
          it.onClick?.();
          onClose();
        }}
        onSubmenuMouseEnter={() => cancelCloseTimer()}
        onSubmenuMouseLeave={() => {
          scheduleCloseSubmenu(idx);
        }}
      />
    );
  };

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label={ariaLabel ?? "Menu"}
      className="tp-context-menu"
      style={{
        position: "fixed",
        top: pos.y,
        left: pos.x,
        zIndex: "var(--tp-z-dialog)",
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => cancelCloseTimer()}
      onMouseLeave={() => {
        cancelOpenTimer();
        if (openSubmenuIdx !== null) {
          scheduleCloseSubmenu();
        }
      }}
    >
      {items.map((entry, idx) => renderItem(entry, idx))}
    </div>
  );
}

// Internal: a single item that may render a submenu, with viewport-aware positioning
function SubmenuItem({
  item,
  itemIdx,
  submenuId,
  hasSubmenu,
  isOpen,
  reserveIconGutter,
  onClose,
  onCloseSubmenu,
  onMouseEnterItem,
  onMouseLeaveItem,
  onClickItem,
  onSubmenuMouseEnter,
  onSubmenuMouseLeave,
}: {
  item: ContextMenuItem;
  itemIdx: number;
  submenuId?: string;
  hasSubmenu: boolean;
  isOpen: boolean;
  reserveIconGutter: boolean;
  onClose: () => void;
  onCloseSubmenu: () => void;
  onMouseEnterItem: () => void;
  onMouseLeaveItem: () => void;
  onClickItem: (e: React.MouseEvent) => void;
  onSubmenuMouseEnter: () => void;
  onSubmenuMouseLeave: () => void;
}) {
  const itemRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  // side and verticalShift are computed AFTER the submenu renders so we
  // know its actual size; null = first paint, default to right.
  const [submenuStyle, setSubmenuStyle] = useState<React.CSSProperties>({
    position: "fixed",
    visibility: "hidden",
    zIndex: "var(--tp-z-dialog)",
  });

  useLayoutEffect(() => {
    if (!isOpen || !itemRef.current || !submenuRef.current) return;
    const itemRect = itemRef.current.getBoundingClientRect();
    const subRect = submenuRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const gap = 4;
    // Default: show to the right of the menu item
    let left = itemRect.right + gap;
    let top = itemRect.top - 6;

    // Flip to left if not enough room on right
    if (left + subRect.width > vw - VIEWPORT_PAD) {
      left = itemRect.left - subRect.width - gap;
    }

    // Ensure within viewport horizontally
    if (left < VIEWPORT_PAD) left = VIEWPORT_PAD;
    if (left + subRect.width > vw - VIEWPORT_PAD) {
      left = Math.max(VIEWPORT_PAD, vw - subRect.width - VIEWPORT_PAD);
    }

    // Adjust vertical if overflowing
    if (top + subRect.height > vh - VIEWPORT_PAD) {
      top = Math.max(VIEWPORT_PAD, vh - subRect.height - VIEWPORT_PAD);
    }
    if (top < VIEWPORT_PAD) top = VIEWPORT_PAD;

    setSubmenuStyle({
      position: "fixed",
      top,
      left,
      visibility: "visible",
      zIndex: "var(--tp-z-dialog)",
    });
  }, [isOpen]);

  // Reset visibility while closed so next open re-measures
  useEffect(() => {
    if (!isOpen) {
      setSubmenuStyle({
        position: "fixed",
        visibility: "hidden",
        zIndex: "var(--tp-z-dialog)",
      });
    }
  }, [isOpen]);

  return (
    <div
      ref={itemRef}
      role="menuitem"
      tabIndex={item.disabled ? -1 : 0}
      data-menu-idx={itemIdx}
      data-submenu-id={submenuId}
      aria-disabled={item.disabled || undefined}
      aria-haspopup={hasSubmenu ? "menu" : undefined}
      aria-expanded={hasSubmenu ? isOpen : undefined}
      aria-controls={hasSubmenu && isOpen ? submenuId : undefined}
      className={`tp-cm-item ${item.danger ? "danger" : ""} ${item.active ? "active" : ""} ${item.disabled ? "disabled" : ""} ${hasSubmenu ? "has-submenu" : ""}`}
      onMouseEnter={onMouseEnterItem}
      onMouseLeave={onMouseLeaveItem}
      onClick={onClickItem}
    >
      {(item.icon || reserveIconGutter) && (
        <span className="tp-cm-icon" aria-hidden={!item.icon || undefined}>
          {item.icon ?? null}
        </span>
      )}
      <span className="tp-cm-label">{item.label}</span>
      {item.shortcut && <span className="tp-cm-kbd">{item.shortcut}</span>}
      {hasSubmenu && <span className="tp-cm-arrow" />}

      {hasSubmenu && isOpen && createPortal(
        <div
          ref={submenuRef}
          id={submenuId}
          role="menu"
          className="tp-context-menu tp-cm-submenu-pop"
          style={submenuStyle}
          onMouseEnter={onSubmenuMouseEnter}
          onMouseLeave={onSubmenuMouseLeave}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              e.stopPropagation();
              onCloseSubmenu();
              itemRef.current?.focus();
              return;
            }
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
            const subItems = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>(":scope > .tp-cm-item:not(.disabled)"),
            );
            if (!subItems.length) return;
            e.preventDefault();
            e.stopPropagation();
            const cur = subItems.indexOf(document.activeElement as HTMLElement);
            const next =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? subItems.length - 1
                  : cur < 0
                    ? e.key === "ArrowDown" ? 0 : subItems.length - 1
                    : (cur + (e.key === "ArrowDown" ? 1 : -1) + subItems.length) % subItems.length;
            subItems[next]?.focus();
          }}
        >
          {item.submenu!.map((sub, sIdx) => renderSubItem(sub, sIdx, onClose))}
        </div>,
        document.body,
      )}
    </div>
  );
}

function renderSubItem(entry: ContextMenuEntry, idx: number, onClose: () => void) {
  if ((entry as ContextMenuDivider).type === "divider") {
    return <div key={`sd-${idx}`} className="tp-cm-divider" />;
  }
  if ((entry as ContextMenuSection).type === "section") {
    return (
      <div key={`ss-${idx}`} className="tp-cm-section">
        {(entry as ContextMenuSection).label}
      </div>
    );
  }
  const it = entry as ContextMenuItem;
  return (
    <div
      key={`si-${idx}`}
      role="menuitem"
      tabIndex={it.disabled ? -1 : 0}
      aria-disabled={it.disabled || undefined}
      className={`tp-cm-item ${it.danger ? "danger" : ""} ${it.active ? "active" : ""} ${it.disabled ? "disabled" : ""}`}
      onClick={(e) => {
        if (it.disabled) return;
        e.stopPropagation();
        it.onClick?.();
        onClose();
      }}
    >
      {it.icon && <span className="tp-cm-icon">{it.icon}</span>}
      <span className="tp-cm-label">{it.label}</span>
      {it.shortcut && <span className="tp-cm-kbd">{it.shortcut}</span>}
    </div>
  );
}
