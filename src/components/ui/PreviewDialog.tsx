import type { ReactNode } from "react";
import { Dialog } from "./Dialog";

export type PreviewDialogSize = "4xl" | "5xl" | "6xl";

const SIZE_CLASS: Record<PreviewDialogSize, string> = {
  "4xl": "max-w-4xl",
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
};

export interface PreviewDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerIcon?: ReactNode;
  headerActions?: ReactNode;
  closeLabel?: string;
  size?: PreviewDialogSize;
  heightClassName?: string;
  overlayClassName?: string;
  bodyClassName?: string;
  reclaimIframeFocus?: boolean;
  children: ReactNode;
}

/** Shared preview modal shell built on `Dialog` for PDFs, images, text files, lessons, and mindmaps. */
export function PreviewDialog({
  open,
  onClose,
  title,
  subtitle,
  headerIcon,
  headerActions,
  closeLabel = "Close",
  size = "5xl",
  heightClassName = "h-[88vh]",
  overlayClassName = "p-6",
  bodyClassName = "overflow-auto p-4",
  reclaimIframeFocus = false,
  children,
}: PreviewDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      headerIcon={headerIcon}
      headerActions={headerActions}
      closeLabel={closeLabel}
      width={null}
      overlayClassName={overlayClassName}
      panelClassName={`tp-preview-surface ${SIZE_CLASS[size]} ${heightClassName}`}
      headerClassName="px-4 py-2.5"
      bodyClassName={bodyClassName}
      reclaimIframeFocus={reclaimIframeFocus}
    >
      {children}
    </Dialog>
  );
}

export interface FilePreviewBodyProps {
  title: string;
  kind: "pdf" | "image" | "text" | null;
  src?: string | null;
  text?: string | null;
  error?: string | null;
  loading?: boolean;
  loadingLabel?: string;
  emptyFileLabel: string;
  errorActions?: ReactNode;
}

/** Shared body renderer for file previews (PDF iframe, image, plain text, loading, and errors). */
export function FilePreviewBody({
  title,
  kind,
  src,
  text,
  error,
  loading = false,
  loadingLabel,
  emptyFileLabel,
  errorActions,
}: FilePreviewBodyProps) {
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-[var(--tp-t-3)]">
        {loadingLabel}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col gap-3">
        <div className="text-[14px] text-red-300">{error}</div>
        {errorActions}
      </div>
    );
  }

  if (kind === "pdf" && src) {
    return (
      <iframe
        src={src}
        title={title}
        className="h-full min-h-[70vh] w-full rounded-md bg-white"
      />
    );
  }

  if (kind === "image" && src) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <img
          src={src}
          alt={title}
          className="max-h-[72vh] max-w-full rounded-md object-contain"
        />
      </div>
    );
  }

  if (kind === "text") {
    return (
      <pre
        className="whitespace-pre-wrap break-words rounded-md p-4 text-[14px] leading-relaxed"
        style={{
          background: "var(--tp-bg-2)",
          border: "1px solid var(--tp-b-1)",
          color: "var(--tp-t-1)",
        }}
      >
        {text || emptyFileLabel}
      </pre>
    );
  }

  return null;
}
