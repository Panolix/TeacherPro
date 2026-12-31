import { Table as TableIcon } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { Dialog } from "../ui/Dialog";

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

  if (!dialog) {
    return null;
  }

  return (
    <Dialog
      open={Boolean(dialog)}
      onClose={() => onChange(null)}
      title={t("editor.insertTableDialog.title")}
      headerIcon={<TableIcon className="w-4 h-4" style={{ color: "var(--tp-accent)" }} />}
      width={340}
      closeLabel={t("common.close")}
      overlayClassName="print:hidden"
      footer={
        <>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="h-[28px] px-3 rounded-md text-[13px] font-medium whitespace-nowrap hover:brightness-125"
            style={{ background: "var(--tp-bg-3)", color: "var(--tp-t-2)", border: "1px solid var(--tp-b-2)" }}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-[28px] px-3 rounded-md text-[13px] font-semibold whitespace-nowrap text-[#06131c] bg-[var(--tp-accent)] hover:bg-[var(--tp-accent-hover)]"
          >
            {t("editor.insertTableDialog.title")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-2)" }}>
            {t("editor.insertTableDialog.rows")}
          </label>
          <input
            type="number"
            min={1}
            max={30}
            data-autofocus
            value={dialog.rows}
            onChange={(e) =>
              onChange({
                ...dialog,
                rows: Math.max(1, Math.min(30, Number(e.target.value) || 1)),
              })
            }
            className="w-20 h-7 px-2 rounded-md text-[13px] text-center outline-none"
            style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-2)", color: "var(--tp-t-1)" }}
          />
        </div>
        <div className="flex items-center justify-between">
          <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-2)" }}>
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
            className="w-20 h-7 px-2 rounded-md text-[13px] text-center outline-none"
            style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-2)", color: "var(--tp-t-1)" }}
          />
        </div>
        <div className="flex items-center justify-between">
          <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-2)" }}>
            {t("editor.insertTableDialog.headerRow")}
          </label>
          <button
            type="button"
            role="switch"
            aria-checked={dialog.withHeaderRow}
            onClick={() => onChange({ ...dialog, withHeaderRow: !dialog.withHeaderRow })}
            className={`tp-toggle ${dialog.withHeaderRow ? "active" : ""}`}
          />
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
            <div className="text-[13px] text-center pt-0.5" style={{ color: "var(--tp-t-4)" }}>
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
    </Dialog>
  );
}
