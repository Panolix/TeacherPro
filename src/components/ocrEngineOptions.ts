export type OcrMode = "auto" | "rapid" | "system";

export interface OcrStatus {
  renderer: "Poppler" | "PDFKit" | "Bundled" | "Embedded";
  tesseract: boolean;
  vision: boolean;
  rapid: boolean;
  languages: string | null;
}

export interface OcrOption {
  value: OcrMode;
  label: string;
  description: string;
}

export function getOcrOptions(
  status: OcrStatus,
  t: (key: string) => string,
): OcrOption[] {
  const autoBase = t("subjectDb.ocrAuto");
  const systemName = status.vision ? "Apple Vision" : "Tesseract";
  const autoOption: OcrOption = status.rapid
    ? {
        value: "auto",
        label: `${autoBase} (PP-OCRv6 Medium)`,
        description: status.languages
          ? `${t("subjectDb.ocrFallback")}: ${systemName} (${status.languages})`
          : t("subjectDb.ocrAutoDesc"),
      }
    : {
        value: "auto",
        label: status.languages ? `${autoBase} (${systemName})` : autoBase,
        description: status.languages ?? t("subjectDb.ocrAutoDesc"),
      };

  const options: OcrOption[] = [autoOption];
  if (status.rapid) {
    options.push({
      value: "rapid",
      label: "PP-OCRv6 Medium",
      description: t("subjectDb.ocrRapidOnlyDesc"),
    });
  }
  if (status.languages) {
    options.push({
      value: "system",
      label: systemName,
      description: status.languages,
    });
  }
  return options;
}

export function getOcrModeLabel(
  status: OcrStatus | null,
  value: OcrMode,
  t: (key: string) => string,
): string | null {
  if (!status || (!status.rapid && !status.languages)) return null;
  const options = getOcrOptions(status, t);
  return options.find((opt) => opt.value === value)?.label ?? options[0]?.label ?? null;
}
