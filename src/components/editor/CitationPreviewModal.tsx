import { useEffect, useRef, useState } from "react";
import { BookOpen, ExternalLink, Plus } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { FilePreviewBody, PreviewDialog } from "../ui/PreviewDialog";
import { formatSectionLabel, type RagCitation } from "./aiChatHelpers";
import {
  readCitationPreviewBytes,
  resolveCitationPreviewMeta,
} from "./loreBridge";

interface Props {
  citation: RagCitation | null;
  vaultPath: string | null;
  loreVaultDir: string | null;
  onClose: () => void;
  onOpenExternally: (citation: RagCitation) => void;
  onInsertMaterial: (citation: RagCitation) => void;
}

/**
 * In-app citation preview reusing TeacherPro's shared `PreviewDialog` shell:
 * - Lore Live: renders the exact page PNG (or falls back to source.pdf#page=N).
 * - Local DB: renders PDF#page=N, image, or plain text directly inside the app.
 */
export function CitationPreviewModal({
  citation,
  vaultPath,
  loreVaultDir,
  onClose,
  onOpenExternally,
  onInsertMaterial,
}: Props) {
  const { t, language } = useTranslation();
  const [kind, setKind] = useState<"pdf" | "image" | "text" | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const releaseBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => releaseBlob();
  }, []);

  useEffect(() => {
    if (!citation) {
      releaseBlob();
      setKind(null);
      setSrc(null);
      setText(null);
      setError(null);
      setSubtitle(undefined);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setSrc(null);
    setText(null);
    setKind(null);
    releaseBlob();

    const params = {
      vaultPath,
      loreVaultDir,
      loreBookSlug: citation.lore_book_slug ?? null,
      subject: citation.subject ?? null,
      grade: citation.grade ?? null,
      topic: citation.topic ?? null,
      sourceFile: citation.source,
      page: citation.page,
      preferPageImage: true,
    };

    void (async () => {
      try {
        const meta = await resolveCitationPreviewMeta(params);
        if (cancelled) return;

        const pageLabel = citation.printed_page
          ? `${t("editor.chat.citationPage")} ${citation.printed_page} (PDF ${citation.page})`
          : `${t("editor.chat.citationPage")} ${citation.page}`;
        setSubtitle(
          [
            meta.fileName,
            pageLabel,
            citation.section_label
              ? formatSectionLabel(citation.section_label, language)
              : undefined,
          ]
            .filter(Boolean)
            .join(" · "),
        );

        if (!meta.previewType) {
          setError(t("materialPreview.cantPreview"));
          return;
        }

        const raw = await readCitationPreviewBytes(params);
        if (cancelled) return;

        if (meta.previewType === "text") {
          setKind("text");
          setText(new TextDecoder("utf-8").decode(raw));
          return;
        }

        const blob = new Blob([raw], { type: meta.mime });
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        blobUrlRef.current = url;
        setKind(meta.previewType);
        setSrc(
          meta.previewType === "pdf" && citation.page > 0
            ? `${url}#page=${citation.page}`
            : url,
        );
      } catch (err) {
        if (!cancelled) {
          setError(t("materialPreview.couldNotLoad", { error: String(err) }));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [citation, language, loreVaultDir, t, vaultPath]);

  const title = citation?.source ?? t("materialPreview.title");

  return (
    <PreviewDialog
      open={Boolean(citation)}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      headerIcon={<BookOpen className="h-4 w-4 shrink-0 text-[var(--tp-accent)]" />}
      closeLabel={t("common.close")}
      size="5xl"
      reclaimIframeFocus={kind === "pdf"}
      headerActions={
        citation ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onInsertMaterial(citation)}
              className="inline-flex h-7 items-center gap-1 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] px-2.5 text-[13px] font-medium text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] hover:border-[var(--tp-b-3)] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Material</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenExternally(citation)}
              className="inline-flex h-7 items-center gap-1 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] px-2.5 text-[13px] font-medium text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] hover:border-[var(--tp-b-3)] whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t("editor.panels.openExternally")}</span>
            </button>
          </div>
        ) : null
      }
    >
      <FilePreviewBody
        title={title}
        kind={kind}
        src={src}
        text={text}
        error={error}
        loading={loading}
        loadingLabel={t("common.loading")}
        emptyFileLabel={t("materialPreview.emptyFile")}
        errorActions={
          citation ? (
            <button
              type="button"
              onClick={() => onOpenExternally(citation)}
              className="inline-flex h-[28px] w-fit items-center gap-1.5 rounded-[var(--tp-radius-control)] bg-[var(--tp-accent)] px-3 text-[13px] font-semibold text-[#06131c] hover:bg-[var(--tp-accent-hover)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t("editor.panels.openExternally")}</span>
            </button>
          ) : null
        }
      />
    </PreviewDialog>
  );
}
