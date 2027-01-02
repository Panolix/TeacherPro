import { format } from "date-fns";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, FolderOpen, Loader2, Minus, Plus, Sparkles, X } from "lucide-react";
import { useAppStore } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "../i18n/useTranslation";

const ZOOM_PRESETS: ReadonlyArray<number> = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

/**
 * StatusBar — bottom rail, visible across all views.
 * Shows vault status and view-specific info, plus lesson canvas zoom controls.
 */
export function StatusBar() {
  const {
    vaultPath,
    currentView,
    activeFilePath,
    lessonZoomMode,
    lessonZoomFixed,
    lessonFitZoom,
    setLessonZoomMode,
    setLessonZoomFixed,
    lastSavedAt,
    documentSaveState,
    aiStatusMessage,
    setAiStatusMessage,
    activeSelectionAiRequestId,
    aiSelectionStartedAt,
    setActiveSelectionAiRequest,
  } = useAppStore(
    useShallow((s) => ({
      vaultPath: s.vaultPath,
      currentView: s.currentView,
      activeFilePath: s.activeFilePath,
      lessonZoomMode: s.lessonZoomMode,
      lessonZoomFixed: s.lessonZoomFixed,
      lessonFitZoom: s.lessonFitZoom,
      setLessonZoomMode: s.setLessonZoomMode,
      setLessonZoomFixed: s.setLessonZoomFixed,
      lastSavedAt: s.lastSavedAt,
      documentSaveState: s.documentSaveState,
      aiStatusMessage: s.aiStatusMessage,
      setAiStatusMessage: s.setAiStatusMessage,
      activeSelectionAiRequestId: s.activeSelectionAiRequestId,
      aiSelectionStartedAt: s.aiSelectionStartedAt,
      setActiveSelectionAiRequest: s.setActiveSelectionAiRequest,
    })),
  );

  const { t } = useTranslation();
  const [aiElapsedSec, setAiElapsedSec] = useState(0);

  useEffect(() => {
    if (!activeSelectionAiRequestId || !aiSelectionStartedAt) {
      setAiElapsedSec(0);
      return;
    }
    const tick = () => setAiElapsedSec(Math.max(0, Math.floor((Date.now() - aiSelectionStartedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeSelectionAiRequestId, aiSelectionStartedAt]);

  useEffect(() => {
    if (!aiStatusMessage || activeSelectionAiRequestId) return;
    const timer = window.setTimeout(() => setAiStatusMessage(null), 6000);
    return () => window.clearTimeout(timer);
  }, [aiStatusMessage, activeSelectionAiRequestId, setAiStatusMessage]);

  const handleCancelInlineAi = () => {
    if (!activeSelectionAiRequestId) return;
    const requestId = activeSelectionAiRequestId;
    setActiveSelectionAiRequest(null);
    setAiStatusMessage(null);
    void invoke("ai_chat_cancel", { requestId }).catch((err) => {
      console.error("Inline AI cancel failed:", err);
    });
  };

  const zoomControlsVisible = currentView === "editor" && !!activeFilePath;

  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);
  const zoomMenuListRef = useRef<HTMLDivElement | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const menu = zoomMenuListRef.current;
    if (!menu) return;
    const target =
      menu.querySelector<HTMLButtonElement>('[role="menuitemradio"][aria-checked="true"]') ??
      menu.querySelector<HTMLButtonElement>('[role="menuitemradio"]');
    target?.focus();
  }, [zoomMenuOpen]);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (zoomMenuRef.current && !zoomMenuRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setZoomMenuOpen(false);
        zoomTriggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [zoomMenuOpen]);

  const zoomLabel =
    lessonZoomMode === "fit"
      ? t("statusBar.fit")
      : `${Math.round(lessonZoomFixed * 100)}%`;

  const bumpZoom = (delta: number) => {
    const base = lessonZoomMode === "fit" ? lessonFitZoom : lessonZoomFixed;
    setLessonZoomFixed(Math.round((base + delta) * 100) / 100);
  };

  const vaultName = vaultPath?.split(/[\/\\]/).filter(Boolean).pop();

  return (
    <div
      className="tp-statusbar @container flex items-center gap-3 px-3 print:hidden shrink-0"
      style={{
        height: "var(--tp-statusbar-h)",
        background: "var(--tp-bg-1)",
        borderTop: "1px solid var(--tp-b-1)",
        color: "var(--tp-t-3)",
        fontSize: "var(--tp-font-ui)",
      }}
    >
      {vaultPath ? (
        <span
          className="inline-flex min-w-0 items-center gap-1.5"
        >
          <FolderOpen
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--tp-t-4)" }}
            aria-hidden="true"
          />
          <span className="max-w-[180px] truncate">{vaultName}</span>
        </span>
      ) : (
        <span>{t("statusBar.noVault")}</span>
      )}

      {documentSaveState === "saving" ? (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5"
        >
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          {t("statusBar.saving")}
        </span>
      ) : documentSaveState === "error" ? (
        <span role="alert" style={{ color: "var(--tp-red, #e11d48)" }}>
          {t("statusBar.saveFailed")}
        </span>
      ) : documentSaveState !== "dirty" ? (
        currentView !== "calendar" &&
        lastSavedAt && (
          <span
            title={t("statusBar.saved", {
              time: format(new Date(lastSavedAt), "HH:mm:ss"),
            })}
          >
            {t("statusBar.saved", {
              time: format(new Date(lastSavedAt), "HH:mm"),
            })}
          </span>
        )
      ) : null}

      {(aiStatusMessage || activeSelectionAiRequestId) && (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex h-[22px] items-center gap-1.5 rounded-[var(--tp-radius-control)] px-2"
          style={{
            background: "var(--tp-bg-3)",
            border: activeSelectionAiRequestId
              ? "1px solid color-mix(in srgb, var(--tp-accent) 42%, transparent)"
              : "1px solid var(--tp-b-2)",
            color: "var(--tp-accent)",
          }}
          title={aiStatusMessage ?? undefined}
        >
          {activeSelectionAiRequestId ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          <span className="max-w-[340px] truncate">{aiStatusMessage}</span>
          {activeSelectionAiRequestId && (
            <>
              <span className="tabular-nums opacity-75">({aiElapsedSec}s)</span>
              <button
                type="button"
                onClick={handleCancelInlineAi}
                className="ml-0.5 inline-flex h-[18px] items-center gap-1 rounded-[4px] border px-1.5 text-[12px] font-medium leading-none hover:bg-[var(--tp-bg-4)]"
                style={{
                  background: "var(--tp-bg-2)",
                  borderColor: "var(--tp-b-3)",
                  color: "var(--tp-t-1)",
                }}
              >
                <X className="h-2.5 w-2.5" aria-hidden="true" />
                {t("common.cancel")}
              </button>
            </>
          )}
        </span>
      )}

      <div className="flex-1" />

      {zoomControlsVisible && (
        <div
          ref={zoomMenuRef}
          className="relative inline-flex items-center gap-0.5 select-none"
        >
          <button
            type="button"
            onClick={() => bumpZoom(-0.1)}
            title={t("statusBar.zoomOut")}
            aria-label={t("statusBar.zoomOut")}
            className="inline-flex h-[28px] w-[24px] items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            ref={zoomTriggerRef}
            type="button"
            onClick={() => setZoomMenuOpen((v) => !v)}
            title={t("statusBar.zoomPresets")}
            aria-label={t("statusBar.zoomPresets")}
            aria-haspopup="menu"
            aria-expanded={zoomMenuOpen}
            className="inline-flex h-[28px] min-w-[46px] items-center justify-center rounded-[var(--tp-radius-control)] px-1.5 font-medium tabular-nums text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
          >
            {zoomLabel}
          </button>
          <button
            type="button"
            onClick={() => bumpZoom(0.1)}
            title={t("statusBar.zoomIn")}
            aria-label={t("statusBar.zoomIn")}
            className="inline-flex h-[28px] w-[24px] items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
          >
            <Plus className="w-3 h-3" />
          </button>

          {zoomMenuOpen && (
            <div
              ref={zoomMenuListRef}
              role="menu"
              aria-label={t("statusBar.zoomPresets")}
              onKeyDown={(e) => {
                if (e.key === "Tab") {
                  setZoomMenuOpen(false);
                  return;
                }
                if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
                const items = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
                );
                if (items.length === 0) return;
                e.preventDefault();
                const currentIndex = items.findIndex((item) => item === document.activeElement);
                let nextIndex: number;
                if (e.key === "Home") {
                  nextIndex = 0;
                } else if (e.key === "End") {
                  nextIndex = items.length - 1;
                } else if (currentIndex === -1) {
                  nextIndex = e.key === "ArrowDown" ? 0 : items.length - 1;
                } else if (e.key === "ArrowDown") {
                  nextIndex = (currentIndex + 1) % items.length;
                } else {
                  nextIndex = (currentIndex - 1 + items.length) % items.length;
                }
                items[nextIndex]?.focus();
              }}
              className="absolute bottom-full right-0 z-[var(--tp-z-popover)] mb-1.5 min-w-[156px] rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] p-1 shadow-2xl"
            >
              <button
                type="button"
                role="menuitemradio"
                aria-checked={lessonZoomMode === "fit"}
                onClick={() => {
                  setLessonZoomMode("fit");
                  setZoomMenuOpen(false);
                  zoomTriggerRef.current?.focus();
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] ${
                  lessonZoomMode === "fit"
                    ? "bg-[var(--tp-accent-tint)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_23%,transparent)] text-[var(--tp-accent)] font-medium"
                    : "text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                }`}
              >
                <span>{t("statusBar.fitToWidth")}</span>
                {lessonZoomMode === "fit" && (
                  <Check className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" aria-hidden="true" />
                )}
              </button>
              <div
                className="mx-1.5 my-1 h-px"
                style={{ background: "var(--tp-b-1)" }}
              />
              {ZOOM_PRESETS.map((preset) => {
                const active =
                  lessonZoomMode === "fixed" &&
                  Math.abs(lessonZoomFixed - preset) < 0.001;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      setLessonZoomFixed(preset);
                      setZoomMenuOpen(false);
                      zoomTriggerRef.current?.focus();
                    }}
                    className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] tabular-nums ${
                      active
                        ? "bg-[var(--tp-accent-tint)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_23%,transparent)] text-[var(--tp-accent)] font-medium"
                        : "text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                    }`}
                  >
                    <span>{Math.round(preset * 100)}%</span>
                    {active && (
                      <Check className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
