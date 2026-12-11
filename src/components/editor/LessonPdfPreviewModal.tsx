import { useTranslation } from "../../i18n/useTranslation";
import { Button } from "../ui/Button";
import { PreviewDialog } from "../ui/PreviewDialog";

interface Props {
  url: string | null;
  onClose: () => void;
  onPrint: () => void;
}

/** Full-screen PDF preview for the lesson plan export. */
export function LessonPdfPreviewModal({ url, onClose, onPrint }: Props) {
  const { t } = useTranslation();

  if (!url) {
    return null;
  }

  return (
    <PreviewDialog
      open={Boolean(url)}
      onClose={onClose}
      title={t("editor.pdf.lessonPlanPreview")}
      closeLabel={t("materialPreview.close")}
      size="6xl"
      overlayClassName="p-6 print:hidden pdf-preview-modal"
      bodyClassName="overflow-hidden p-0"
      reclaimIframeFocus
      headerActions={
        <Button type="button" size="sm" variant="secondary" onClick={onPrint}>
          {t("editor.pdf.printSavePDF")}
        </Button>
      }
    >
      <iframe
        src={url}
        title={t("editor.pdf.lessonPlanPreview")}
        className="h-full w-full bg-white"
      />
    </PreviewDialog>
  );
}
