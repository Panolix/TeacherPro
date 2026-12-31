import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { IconButton } from "./IconButton";

const openDialogStack: symbol[] = [];

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  description?: string;
  headerIcon?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Max width in px. Pass `null` when width is controlled via `panelClassName`. */
  width?: number | null;
  /** Accessible label for the close control. */
  closeLabel?: string;
  overlayClassName?: string;
  panelClassName?: string;
  headerClassName?: string;
  bodyClassName?: string;
  /** Reclaim window focus if an embedded PDF iframe captures it, keeping Escape working. */
  reclaimIframeFocus?: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * One modal primitive: animated entry, Escape/backdrop close, focus trap and
 * focus restoration. Every hand-rolled dialog in the app should use this so
 * keyboard behaviour is never accidental.
 */
export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  description,
  headerIcon,
  headerActions,
  children,
  footer,
  width = 420,
  closeLabel = "Close",
  overlayClassName = "",
  panelClassName = "",
  headerClassName = "",
  bodyClassName = "",
  reclaimIframeFocus = false,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogIdRef = useRef<symbol | null>(null);
  if (!dialogIdRef.current) {
    dialogIdRef.current = Symbol("dialog");
  }
  const descriptionId = useId();
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  // Keep the latest callback without re-running the focus effect whenever the
  // parent passes a fresh inline function.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;

    const dialogId = dialogIdRef.current!;
    openDialogStack.push(dialogId);

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const preferred = panel.querySelector<HTMLElement>("[data-autofocus]");
      const first = panel.querySelector<HTMLElement>(FOCUSABLE);
      (preferred ?? first ?? panel).focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (openDialogStack[openDialogStack.length - 1] !== dialogId) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((item) => item.offsetParent !== null);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    const onWindowBlur = reclaimIframeFocus
      ? () => {
          requestAnimationFrame(() => {
            const active = document.activeElement;
            if (active && active.tagName === "IFRAME") {
              (active as HTMLIFrameElement).blur();
              panelRef.current?.focus();
            }
          });
        }
      : null;
    if (onWindowBlur) {
      window.addEventListener("blur", onWindowBlur, true);
    }
    return () => {
      const stackIdx = openDialogStack.lastIndexOf(dialogId);
      if (stackIdx !== -1) {
        openDialogStack.splice(stackIdx, 1);
      }
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown, true);
      if (onWindowBlur) {
        window.removeEventListener("blur", onWindowBlur, true);
      }
      previousFocusRef.current?.focus?.();
    };
  }, [open, reclaimIframeFocus]);

  if (!rendered) return null;

  return createPortal(
    <div
      className={[
        "fixed inset-0 z-[var(--tp-z-modal)] flex items-center justify-center p-4",
        overlayClassName,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className={`tp-modal-backdrop absolute inset-0 bg-black/55 backdrop-blur-[2px]${closing ? " is-closing" : ""}`}
        onMouseDown={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={[
          `tp-modal-card relative flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-[var(--tp-radius-modal)] shadow-2xl${closing ? " is-closing" : ""}`,
          panelClassName,
        ]
          .filter(Boolean)
          .join(" ")}
        style={{
          ...(width !== null ? { maxWidth: `${width}px` } : {}),
          background: "var(--tp-bg-1)",
          border: "1px solid var(--tp-b-2)",
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div
          className={[
            "flex shrink-0 items-center justify-between gap-4 px-5 py-3.5",
            headerClassName,
          ]
            .filter(Boolean)
            .join(" ")}
          style={{ borderBottom: "1px solid var(--tp-b-1)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            {headerIcon && <div className="shrink-0">{headerIcon}</div>}
            <div className="min-w-0">
              <h3
                className="truncate text-[length:var(--tp-font-title)] font-semibold leading-tight"
                style={{ color: "var(--tp-t-1)" }}
              >
                {title}
              </h3>
              {subtitle && (
                <div
                  className="truncate text-[13px]"
                  style={{ color: "var(--tp-t-3)" }}
                >
                  {subtitle}
                </div>
              )}
              {description && (
                <p
                  id={descriptionId}
                  className="mt-1 text-[13px] leading-relaxed"
                  style={{ color: "var(--tp-t-3)" }}
                >
                  {description}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            <IconButton
              label={closeLabel}
              onClick={onClose}
              size="md"
              icon={<X className="h-[18px] w-[18px]" strokeWidth={2.15} />}
            />
          </div>
        </div>

        <div
          className={
            bodyClassName
              ? `min-h-0 flex-1 ${bodyClassName}`
              : "min-h-0 flex-1 overflow-y-auto px-5 py-4"
          }
        >
          {children}
        </div>

        {footer && (
          <div
            className="flex shrink-0 items-center justify-end gap-2 px-5 py-3"
            style={{ borderTop: "1px solid var(--tp-b-1)" }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
