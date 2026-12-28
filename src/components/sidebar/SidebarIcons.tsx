export const LessonIcon = () => (
  <svg className="w-4 h-4 shrink-0" style={{ color: "var(--tp-icon-lesson)" }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
  </svg>
);

export const MindmapIcon = () => (
  <svg className="w-4 h-4 shrink-0" style={{ color: "var(--tp-icon-mindmap)" }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v4M12 18v4" />
  </svg>
);

export const FolderIcon = ({ expanded }: { expanded?: boolean }) =>
  expanded ? (
    <svg className="w-4 h-4 shrink-0" style={{ color: "var(--tp-icon-folder)" }} viewBox="0 0 24 24" fill="currentColor">
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  ) : (
    <svg className="w-4 h-4 shrink-0" style={{ color: "var(--tp-icon-folder)" }} viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2z" />
    </svg>
  );
