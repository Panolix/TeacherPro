import { useTranslation } from "../i18n/useTranslation";

export type OcrMode = "auto" | "rapid" | "system";
export interface OcrStatus {
  renderer: "Poppler" | "PDFKit" | "Bundled" | "Embedded";
  tesseract: boolean;
  vision: boolean;
  rapid: boolean;
  languages: string | null;
}

interface Props {
  status: OcrStatus | null;
  value: OcrMode;
  onChange: (mode: OcrMode) => void;
  disabled: boolean;
}

export function OcrEngineSelect({ status, value, onChange, disabled }: Props) {
  const { t } = useTranslation();
  if (!status || (!status.rapid && !status.languages)) return null;
  return (
    <label className="flex items-center gap-2 mb-2 text-[12px]">
      {t("subjectDb.ocrEngine")}
      <select className="rounded border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] px-2 py-1"
        value={value} disabled={disabled} onChange={e => onChange(e.target.value as OcrMode)}>
        <option value="auto">{t("subjectDb.ocrAuto")}</option>
        {status.rapid && <option value="rapid">RapidOCR · PP-OCRv6 Medium</option>}
        {status.languages && <option value="system">{status.vision ? "Apple Vision" : "Tesseract"} ({status.languages})</option>}
      </select>
    </label>
  );
}
