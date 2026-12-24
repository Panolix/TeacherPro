import { useEffect } from "react";
import { Table as TableIcon } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";

export interface CustomTableDialogState {
  rows: number;
  cols: number;
  withHeaderRow: boolean;
}

interface CustomTableDialogProps {
  dialog: CustomTableDialogState | null;
  onChange: (next: CustomTableDialogState | null) => void;
  onConfirm: () => void;
}

/** Modal dialog for configuring and inserting a custom TipTap table into the lesson sheet. */
export function CustomTableDialog({
  dialog,
  onChange,
  onConfirm,
}: CustomTableDialogProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!dialog) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onChange(null);
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [dialog, onChange]);

  if (!dialog) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[var(--tp-z-modal)] bg-black/50 flex items-center justify-center print:hidden"
      onMouseDown={() => onChange(null)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("editor.insertTableDialog.title")}
        className="w-[320px] rounded-[var(--tp-radius-modal)] overflow-hidden shadow-2xl"
        style={{ background: "var(--tp-bg-1)", border: "1px solid var(--tp-b-2)" }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3 flex items-center gap-2 font-semibold text-[13px]"
          style={{ borderBottom: "1px solid var(--tp-b-1)", color: "var(--tp-t-1)" }}
        >
          <TableIcon className="w-4 h-4" style={{ color: "var(--tp-accent)" }} />
          {t("editor.insertTableDialog.title")}
        </div>
        <div className="px-4 py-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium" style={{ color: "var(--tp-t-2)" }}>
              {t("editor.insertTableDialog.rows")}
            </label>
            <input
              type="number"
              min={1}
              max={30}
              value={dialog.rows}
              onChange={(e) =>
                onChange({
                  ...dialog,
                  rows: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
                })
              }
              className="w-20 h-7 px-2 rounded-md text-[12px] text-center outline-none"
              style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-2)", color: "var(--tp-t-1)" }}
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium" style={{ color: "var(--tp-t-2)" }}>
              {t("editor.insertTableDialog.columns")}
            </label>
            <input
              type="number"
              min={1}
              max={12}
              value={dialog.cols}
              onChange={(e) =>
                onChange({
                  ...dialog,
                  cols: Math.max(1, Math.min(12, Number(e.target.value) || 1)),
                })
              }
              className="w-20 h-7 px-2 rounded-md text-[12px] text-center outline-none"
              style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-2)", color: "var(--tp-t-1)" }}
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium" style={{ color: "var(--tp-t-2)" }}>
              {t("editor.insertTableDialog.headerRow")}
            </label>
            <button
              type="button"
              onClick={() => onChange({ ...dialog, withHeaderRow: !dialog.withHeaderRow })}
              className="w-10 h-5 rounded-full relative transition-colors hover:brightness-125"
              style={{ background: dialog.withHeaderRow ? "var(--tp-accent)" : "var(--tp-bg-4)" }}
            >
              <span
                className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform"
                style={{ left: dialog.withHeaderRow ? "calc(100% - 18px)" : "2px" }}
              />
            </button>
          </div>

          {/* Visual grid preview */}
          <div
            className="mt-1 rounded-md p-2 flex flex-col gap-[2px] overflow-hidden"
            style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-1)" }}
          >
            {Array.from({ length: Math.min(dialog.rows, 6) }, (_, r) => (
              <div key={r} className="flex gap-[2px]">
                {Array.from({ length: Math.min(dialog.cols, 8) }, (_, c) => (
                  <div
                    key={c}
                    className="flex-1 h-3 rounded-sm"
                    style={{
                      background: r === 0 && dialog.withHeaderRow ? "var(--tp-accent)" : "var(--tp-bg-4)",
                      opacity: r === 0 && dialog.withHeaderRow ? 0.6 : 0.4,
                    }}
                  />
                ))}
              </div>
            ))}
            {dialog.rows > 6 && (
              <div className="text-[11px] text-center pt-0.5" style={{ color: "var(--tp-t-4)" }}>
                {t(
                  dialog.rows - 6 > 1
                    ? "editor.insertTableDialog.moreRows"
                    : "editor.insertTableDialog.moreRow",
                  { count: dialog.rows - 6 },
                )}
              </div>
            )}
          </div>
        </div>
        <div
          className="px-4 py-3 flex items-center justify-end gap-2"
          style={{ borderTop: "1px solid var(--tp-b-1)" }}
        >
          <button
            onClick={() => onChange(null)}
            className="h-7 px-3 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors hover:brightness-125"
            style={{ background: "var(--tp-bg-3)", color: "var(--tp-t-2)", border: "1px solid var(--tp-b-2)" }}
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            className="h-7 px-4 rounded-md text-[13px] font-semibold whitespace-nowrap text-[#06131c] bg-[var(--tp-accent)] hover:bg-[var(--tp-accent-hover)] transition-colors"
          >
            {t("editor.insertTableDialog.title")}
          </button>
        </div>
      </div>
    </div>
  );
}
