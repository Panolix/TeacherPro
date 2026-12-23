import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="tp-settings-section">
      <div className="tp-section-title">{title}</div>
      {children}
    </div>
  );
}

export function FormRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="tp-form-row">
      <label className="tp-form-label">{label}</label>
      {children}
      {hint && <span className="tp-form-hint">{hint}</span>}
    </div>
  );
}

export function ToggleRow({
  label,
  desc,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  desc?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="tp-toggle-row">
      <div className="flex flex-col gap-0.5 min-w-0 pr-3">
        <span className="text-[13px] font-medium" style={{ color: "var(--tp-t-1)" }}>
          {label}
        </span>
        {desc && (
          <span className="text-[12px]" style={{ color: "var(--tp-t-4)" }}>
            {desc}
          </span>
        )}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(!value)}
        className={`tp-toggle ${value ? "active" : ""} disabled:opacity-50 disabled:cursor-not-allowed`}
        aria-label={label}
        aria-pressed={value}
      />
    </div>
  );
}

export function NumberInput({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => onChange(Math.max(min, value - 1))}
        className="tp-num-btn"
        type="button"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="tp-input tp-num-input"
      />
      <button
        onClick={() => onChange(Math.min(max, value + 1))}
        className="tp-num-btn"
        type="button"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
      <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
        {t("common.range", { min, max })}
      </span>
    </div>
  );
}
