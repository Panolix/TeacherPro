import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import { OcrEngineSelect, type OcrMode, type OcrStatus } from "./OcrEngineSelect";
import { IconButton } from "./ui/IconButton";
import Select from "./Select";

export interface PdfSource {
  subject: string;
  grade: string | null;
  topic: string | null;
  filename: string;
}

interface Page {
  page: number;
  original: string;
  text: string;
  uncertain: boolean;
}

interface Preview {
  fingerprint: string;
  pages: Page[];
}

interface Props {
  status: OcrStatus | null;
  initialMode: OcrMode;
  vaultPath: string;
  source: PdfSource;
  progress: string | null;
  onClose: (updated: boolean) => void;
}

export function OcrReview({ vaultPath, source, progress, onClose, status, initialMode }: Props) {
  const { t } = useTranslation();
  const [choice, setOcrMode] = useState<OcrMode | null>(null);
  const ocrMode = choice ?? initialMode;
  const [first, setFirst] = useState("1");
  const [last, setLast] = useState("1");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  const page = preview?.pages[index];
  const eligible = (item: Page) => item.text.trim().length >= 20;
  const run = async (action: "preview" | "apply") => {
    setBusy(action);
    setError("");
    try {
      if (action === "preview") {
        const result = await invoke<Preview>("subject_db_ocr_preview", {
          vaultPath, source, first: Number(first), last: last ? Number(last) : null, ocrMode: status ? ocrMode : undefined,
        });
        setPreview(result);
        setIndex(0);
        setSelected([]);
      } else if (preview && selected.length) {
        await invoke("subject_db_apply_ocr", {
          vaultPath, source, fingerprint: preview.fingerprint,
          pages: preview.pages.filter(p => selected.includes(p.page)).map(({ page, text }) => ({ page, text })),
        });
        onClose(true);
      }
    } catch (e) {
      if (String(e) !== "cancelled") setError(String(e));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        if (document.querySelector('[role="combobox"][aria-expanded="true"]')) {
          return;
        }
        event.stopPropagation();
        onClose(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onClose]);

  const input = "rounded border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-2 py-1 text-[var(--tp-t-1)]";
  return (
    <section
      aria-label={t("subjectDb.reviewOcr")}
      className="space-y-3 rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] p-4 text-[13px]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[var(--tp-b-1)] pb-3">
        <div className="min-w-0">
          <h3 className="font-semibold break-words text-[var(--tp-t-1)]">
            {t("subjectDb.reviewOcr")} · {[source.subject, source.grade, source.topic, source.filename].filter(Boolean).join(" / ")}
          </h3>
          <p className="mt-1 text-[var(--tp-t-3)]">{t("subjectDb.reviewHint")}</p>
        </div>
        {!busy && (
          <IconButton
            label={t("common.close")}
            size="sm"
            onClick={() => onClose(false)}
            icon={<X className="h-4 w-4" />}
          />
        )}
      </div>
      <OcrEngineSelect status={status} value={ocrMode} disabled={!!busy} onChange={mode => {
        setOcrMode(mode);
        setPreview(null);
        setSelected([]);
        setError("");
      }} />
      {!preview && (
        <form className="flex items-end flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void run("preview"); }}>
          <label>{t("subjectDb.fromPage")} <input className={`${input} w-20`} type="number" min={1} required disabled={!!busy} value={first} onChange={e => setFirst(e.target.value)} /></label>
          <label>{t("subjectDb.toPage")} <input className={`${input} w-20`} type="number" min={Number(first)} max={Number(first) + 299} disabled={!!busy} value={last} onChange={e => setLast(e.target.value)} /></label>
          <button className="tp-btn" disabled={!!busy}>{t("common.preview")}</button>
        </form>
      )}
      {preview && page && (
        <>
          <div className="flex items-center flex-wrap gap-2">
            <Select
              className="is-auto min-w-[160px]"
              value={String(index)}
              aria-label={t("subjectDb.pdfPage")}
              onChange={(val) => setIndex(Number(val))}
            >
              {preview.pages.map((p, i) => (
                <option key={p.page} value={String(i)}>
                  {t("subjectDb.pdfPage")} {p.page} {p.uncertain ? "⚠" : ""} {selected.includes(p.page) ? "✓" : ""}
                </option>
              ))}
            </Select>
            <button className="tp-btn" disabled={!!busy} onClick={() => setSelected(preview.pages.filter(p => eligible(p) && !p.uncertain).map(p => p.page))}>{t("subjectDb.chooseConfident")}</button>
            <button className="tp-btn" disabled={!!busy} onClick={() => setSelected([])}>{t("subjectDb.clearPages")}</button>
          </div>
          {page.uncertain && <p className="text-amber-400">{t("subjectDb.uncertain")}</p>}
          <div className="grid grid-cols-2 gap-2" key={page.page}>
            {[page.original, page.text].map((text, i) => (
              <label key={i}>{t(i ? "subjectDb.newOcr" : "subjectDb.pdfLayer")}
                <textarea readOnly className={`${input} mt-1 w-full h-56 font-mono text-[13px]`} value={text} />
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={!!busy || !eligible(page)} checked={selected.includes(page.page)}
              onChange={e => setSelected(e.target.checked ? [...selected, page.page] : selected.filter(n => n !== page.page))} />
            {eligible(page) ? t("subjectDb.usePage") : t("subjectDb.shortPage")}
          </label>
          <button className="tp-btn" disabled={!!busy || !selected.length} onClick={() => void run("apply")}>{t("subjectDb.applyPages", { count: selected.length })}</button>
        </>
      )}
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {busy ? (
        <div role="status" className="flex items-center gap-2">
          <span className="truncate">{busy === "preview" && progress ? progress : t("subjectDb.importing")}</span>
          <button className="tp-btn" onClick={() => void invoke("subject_db_cancel_scan").catch(e => setError(String(e)))}>{t("common.cancel")}</button>
        </div>
      ) : <button className="tp-btn block" onClick={() => onClose(false)}>{t("common.close")}</button>}
    </section>
  );
}
