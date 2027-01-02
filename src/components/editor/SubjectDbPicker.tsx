import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, ChevronDown, ChevronRight, Database, File, Folder } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import type { SubjectDbInfo } from "../../store";
import type { LoreBridgeBook, LoreBridgeStatus } from "./loreBridge";

export type KnowledgeSource = "off" | "local" | "lore";

export interface SubjectDbScope {
  subject: string | null;
  grade: string | null;
  topic: string | null;
  file: string | null;
}

export interface LoreScope {
  book: string | null;
  subject: string | null;
  kind: string | null;
}

const EMPTY_SCOPE: SubjectDbScope = {
  subject: null,
  grade: null,
  topic: null,
  file: null,
};

const EMPTY_LORE_SCOPE: LoreScope = {
  book: null,
  subject: null,
  kind: null,
};

interface Props {
  databases: SubjectDbInfo[];
  value: SubjectDbScope;
  onChange: (scope: SubjectDbScope) => void;
  /** "dropdown" (chat) or "inline" (lesson-draft dialog: fixed tree in the window). */
  variant?: "dropdown" | "inline";
  /** Optional Lore Live tab (Option A: Unified Picker Source Tabs). */
  loreEnabled?: boolean;
  /** Whether the user has turned on Live Lore Bridge in Settings → AI. */
  loreConfigured?: boolean;
  source?: KnowledgeSource;
  onSourceChange?: (source: KnowledgeSource) => void;
  loreBooks?: LoreBridgeBook[];
  loreStatus?: LoreBridgeStatus | null;
  loreValue?: LoreScope;
  onLoreChange?: (scope: LoreScope) => void;
  autoScopeLabel?: string | null;
}

interface MenuGeometry {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

interface RowProps {
  depth: number;
  icon: React.ReactNode;
  name: string;
  extra?: React.ReactNode;
  active: boolean;
  expandable?: boolean;
  expanded?: boolean;
  onExpand?: (event: React.MouseEvent) => void;
  onSelect: () => void;
  title?: string;
}

// Kept at module scope so rows keep their React identity across picker
// re-renders (expanding a node must not unmount/remount sibling rows and drop
// keyboard focus).
function Row({
  depth,
  icon,
  name,
  extra,
  active,
  expandable,
  expanded,
  onExpand,
  onSelect,
  title,
}: RowProps) {
  return (
    <div className="flex items-center" style={{ paddingLeft: 4 + depth * 20 }}>
      <button
        type="button"
        onClick={onExpand}
        disabled={!expandable}
        tabIndex={expandable ? 0 : -1}
        aria-expanded={expandable ? Boolean(expanded) : undefined}
        aria-hidden={!expandable || undefined}
        className={`h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] ${
          expandable
            ? "text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            : "pointer-events-none opacity-0"
        }`}
      >
        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        onClick={onSelect}
        title={title ?? name}
        className={`flex items-center gap-1.5 flex-1 min-w-0 text-left pl-0.5 pr-2 py-1.5 rounded-[var(--tp-radius-control)] ${
          active
            ? "text-[var(--tp-accent)]"
            : "text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
        }`}
      >
        <span className="shrink-0 text-[var(--tp-t-3)]">{icon}</span>
        <span className={`truncate text-[13px] ${active ? "font-semibold" : "font-medium"}`}>{name}</span>
        {extra}
        {active && <Check className="w-3.5 h-3.5 shrink-0 ml-auto" />}
      </button>
    </div>
  );
}

/**
 * Shared knowledge-base scope picker (chat + lesson-draft dialog).
 *
 * The chevron is the single expand/collapse control (with its own hover); the
 * rest of the row is the select target with its own hover. `variant="inline"`
 * renders the tree directly in the layout (used by the lesson-draft dialog so
 * the extra window height is actually used by the tree); `variant="dropdown"`
 * renders a fixed-position menu so scroll containers can never clip it.
 */
export function SubjectDbPicker({
  databases,
  value,
  onChange,
  variant = "dropdown",
  loreEnabled = false,
  loreConfigured = true,
  source = "local",
  onSourceChange,
  loreBooks = [],
  loreStatus = null,
  loreValue = EMPTY_LORE_SCOPE,
  onLoreChange,
  autoScopeLabel = null,
}: Props) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<MenuGeometry | null>(null);
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});
  const [expandedGrades, setExpandedGrades] = useState<Record<string, boolean>>({});
  const [expandedTopics, setExpandedTopics] = useState<Record<string, boolean>>({});
  const [tabOverride, setTabOverride] = useState<KnowledgeSource | null>(null);

  const activeTab: KnowledgeSource = loreEnabled ? (tabOverride ?? source) : "local";
  const loreConnected = Boolean(loreStatus?.available && loreStatus?.vaultValid);

  const kindLabel = (kind: string | null): string => {
    if (kind === "explanation") return t("subjectDb.loreKindExplanation");
    if (kind === "exercise") return t("subjectDb.loreKindExercise");
    if (kind === "solution") return t("subjectDb.loreKindSolution");
    return t("subjectDb.loreKindAll");
  };

  const selectedLoreBook = loreValue.book
    ? loreBooks.find((b) => b.slug === loreValue.book)
    : null;

  const isOffTrigger = loreEnabled && (source === "off" || (source === "local" && !value.subject));
  const isLoreTrigger = loreEnabled && source === "lore";
  const label = isOffTrigger
    ? `— ${t("subjectDb.noDbSelected")} —`
    : isLoreTrigger
      ? [
          selectedLoreBook?.title || loreValue.book || autoScopeLabel || t("subjectDb.loreAllBooks"),
          loreValue.kind ? kindLabel(loreValue.kind) : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : value.subject
        ? [value.subject, value.grade, value.topic, value.file].filter(Boolean).join(" > ")
        : `— ${t("subjectDb.noDbSelected")} —`;

  const close = useCallback(() => {
    setOpen(false);
    setMenu(null);
    setTabOverride(null);
  }, []);

  const closeAndFocusTrigger = useCallback(() => {
    close();
    triggerRef.current?.focus();
  }, [close]);

  const computeMenuGeometry = useCallback((anchor: Element, measuredHeight?: number): MenuGeometry => {
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(rect.width, vw - 16);
    const left = Math.min(Math.max(8, rect.left), Math.max(8, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 16;
    const spaceAbove = rect.top - 16;
    const desiredHeight = measuredHeight ? Math.min(360, measuredHeight) : 320;
    const flipUp = spaceBelow < Math.min(desiredHeight, 220) && spaceAbove > spaceBelow;
    if (flipUp) {
      const maxHeight = Math.max(140, Math.min(360, spaceAbove));
      const renderedHeight = Math.min(desiredHeight, maxHeight);
      const top = Math.max(8, rect.top - renderedHeight - 4);
      return { left, top, width, maxHeight };
    }
    const maxHeight = Math.max(140, Math.min(360, spaceBelow));
    const top = Math.min(rect.bottom + 4, Math.max(8, vh - maxHeight - 8));
    return { left, top, width, maxHeight };
  }, []);

  const updateMenuGeometry = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    if (
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      close();
      return;
    }
    const measuredHeight = menuRef.current?.scrollHeight;
    const next = computeMenuGeometry(anchor, measuredHeight);
    setMenu((prev) => {
      if (
        prev &&
        Math.abs(prev.left - next.left) <= 0.5 &&
        Math.abs(prev.top - next.top) <= 0.5 &&
        Math.abs(prev.width - next.width) <= 0.5 &&
        Math.abs(prev.maxHeight - next.maxHeight) <= 0.5
      ) {
        return prev;
      }
      return next;
    });
  }, [close, computeMenuGeometry]);

  useLayoutEffect(() => {
    if (!open || variant !== "dropdown") return;
    updateMenuGeometry();
  }, [
    open,
    variant,
    activeTab,
    expandedSubjects,
    expandedGrades,
    expandedTopics,
    databases,
    loreBooks,
    updateMenuGeometry,
  ]);

  useEffect(() => {
    if (!open || variant !== "dropdown") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeAndFocusTrigger();
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target;
      if (menuRef.current && target instanceof Node && menuRef.current.contains(target)) {
        return;
      }
      updateMenuGeometry();
    };
    const onResize = () => updateMenuGeometry();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, variant, closeAndFocusTrigger, updateMenuGeometry]);

  const toggleMenu = () => {
    if (open) {
      close();
      return;
    }
    setTabOverride(source === "local" && !value.subject ? "off" : source);
    const anchor = triggerRef.current;
    if (anchor) {
      setMenu(computeMenuGeometry(anchor));
    }
    setOpen(true);
  };

  const select = (scope: SubjectDbScope) => {
    onSourceChange?.("local");
    onChange(scope);
    if (variant === "dropdown") closeAndFocusTrigger();
  };

  const selectLore = (scope: LoreScope, keepOpen = false) => {
    onSourceChange?.("lore");
    onLoreChange?.(scope);
    if (variant === "dropdown" && !keepOpen) closeAndFocusTrigger();
  };

  const toggle = (
    setter: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
    key: string,
    event: React.MouseEvent,
  ) => {
    event.stopPropagation();
    setter((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isActive = (scope: SubjectDbScope) =>
    value.subject === scope.subject &&
    value.grade === scope.grade &&
    value.topic === scope.topic &&
    value.file === scope.file;

  const tree = (
    <>
      {!loreEnabled && (
        <div className="border-b mb-1 pb-1" style={{ borderColor: "var(--tp-b-2)" }}>
          <Row
            depth={0}
            icon={<Database className="w-3.5 h-3.5" />}
            name={t("subjectDb.noDbSelected")}
            active={isActive(EMPTY_SCOPE)}
            onSelect={() => select(EMPTY_SCOPE)}
          />
        </div>
      )}

      {databases.map((subject) => {
        const subjectExpanded = expandedSubjects[subject.subject] ?? false;
        const subjectFiles = subject.files.filter((f) => f.is_embedded);
        return (
          <div key={subject.subject}>
            <Row
              depth={0}
              icon={<Folder className="w-3.5 h-3.5 text-[var(--tp-accent)]" />}
              name={subject.subject}
              active={isActive({ subject: subject.subject, grade: null, topic: null, file: null })}
              expandable={subject.grades.length > 0 || subjectFiles.length > 0}
              expanded={subjectExpanded}
              onExpand={(e) => toggle(setExpandedSubjects, subject.subject, e)}
              onSelect={() => select({ subject: subject.subject, grade: null, topic: null, file: null })}
            />

            {subjectExpanded && (
              <>
                {subjectFiles.map((file) => (
                  <Row
                    key={`sf-${file.name}`}
                    depth={1}
                    icon={<File className="w-3.5 h-3.5" />}
                    name={file.name}
                    active={isActive({ subject: subject.subject, grade: null, topic: null, file: file.name })}
                    onSelect={() =>
                      select({ subject: subject.subject, grade: null, topic: null, file: file.name })
                    }
                  />
                ))}

                {subject.grades.map((grade) => {
                  const gradeKey = `${subject.subject}::${grade.name}`;
                  const gradeExpanded = expandedGrades[gradeKey] ?? false;
                  const gradeFiles = grade.files.filter((f) => f.is_embedded);
                  const topics = grade.topics.filter((topic) => topic.chunk_count > 0);
                  return (
                    <div key={gradeKey}>
                      <Row
                        depth={1}
                        icon={<Folder className="w-3.5 h-3.5" />}
                        name={grade.name}
                        active={isActive({
                          subject: subject.subject,
                          grade: grade.name,
                          topic: null,
                          file: null,
                        })}
                        expandable={topics.length > 0 || gradeFiles.length > 0}
                        expanded={gradeExpanded}
                        onExpand={(e) => toggle(setExpandedGrades, gradeKey, e)}
                        onSelect={() =>
                          select({ subject: subject.subject, grade: grade.name, topic: null, file: null })
                        }
                      />

                      {gradeExpanded && (
                        <>
                          {gradeFiles.map((file) => (
                            <Row
                              key={`gf-${file.name}`}
                              depth={2}
                              icon={<File className="w-3.5 h-3.5" />}
                              name={file.name}
                              active={isActive({
                                subject: subject.subject,
                                grade: grade.name,
                                topic: null,
                                file: file.name,
                              })}
                              onSelect={() =>
                                select({
                                  subject: subject.subject,
                                  grade: grade.name,
                                  topic: null,
                                  file: file.name,
                                })
                              }
                            />
                          ))}

                          {topics.map((topic) => {
                            const topicKey = `${subject.subject}::${grade.name}::${topic.name}`;
                            const topicExpanded = expandedTopics[topicKey] ?? false;
                            const topicFiles = topic.files.filter((f) => f.is_embedded);
                            return (
                              <div key={topicKey}>
                                <Row
                                  depth={2}
                                  icon={<Folder className="w-3.5 h-3.5" />}
                                  name={topic.name}
                                  extra={
                                    <span className="text-[13px] text-[var(--tp-t-3)] shrink-0">
                                      ({topic.chunk_count})
                                    </span>
                                  }
                                  active={isActive({
                                    subject: subject.subject,
                                    grade: grade.name,
                                    topic: topic.name,
                                    file: null,
                                  })}
                                  expandable={topicFiles.length > 0}
                                  expanded={topicExpanded}
                                  onExpand={(e) => toggle(setExpandedTopics, topicKey, e)}
                                  onSelect={() =>
                                    select({
                                      subject: subject.subject,
                                      grade: grade.name,
                                      topic: topic.name,
                                      file: null,
                                    })
                                  }
                                />

                                {topicExpanded &&
                                  topicFiles.map((file) => (
                                    <Row
                                      key={`tf-${file.name}`}
                                      depth={3}
                                      icon={<File className="w-3.5 h-3.5" />}
                                      name={file.name}
                                      active={isActive({
                                        subject: subject.subject,
                                        grade: grade.name,
                                        topic: topic.name,
                                        file: file.name,
                                      })}
                                      onSelect={() =>
                                        select({
                                          subject: subject.subject,
                                          grade: grade.name,
                                          topic: topic.name,
                                          file: file.name,
                                        })
                                      }
                                    />
                                  ))}
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        );
      })}
    </>
  );

  const lorePanel = (
    <div className="space-y-1">
      {!loreConfigured ? (
        <div className="px-2.5 py-3 text-[13px] leading-relaxed text-[var(--tp-t-3)]">
          <div className="font-medium text-[var(--tp-t-1)] mb-1">
            {t("subjectDb.sourceLore")}
          </div>
          <div>{t("subjectDb.loreNotConfigured")}</div>
        </div>
      ) : !loreConnected ? (
        <div className="px-2.5 py-3 text-[13px] leading-relaxed text-[var(--tp-t-3)]">
          <div className="font-medium text-[var(--tp-t-1)] mb-1">
            {t("subjectDb.loreOffline")}
          </div>
          <div>
            {loreStatus?.error || t("subjectDb.loreNotConfigured")}
          </div>
        </div>
      ) : (
        <>
          <div className="px-2.5 py-2 mb-1.5 rounded-[var(--tp-radius-control)] text-[13px] leading-snug bg-[var(--tp-accent-tint-soft)] text-[var(--tp-t-2)] border border-[var(--tp-b-1)]">
            <div className="flex items-center justify-between gap-2 mb-0.5">
              <span className="font-medium text-[var(--tp-t-1)]">{t("subjectDb.sourceLore")}</span>
              {autoScopeLabel && (
                <span className="shrink-0 font-medium text-[var(--tp-accent)]">{autoScopeLabel}</span>
              )}
            </div>
            <div>{t("subjectDb.autoLoreNote")}</div>
          </div>
          {/* Quick content-kind filter (congruent r=6px sky-accent buttons) */}
          <div className="flex gap-1 px-1 pb-1.5 mb-1 border-b" style={{ borderColor: "var(--tp-b-2)" }}>
            {([null, "explanation", "exercise", "solution"] as const).map((kind) => {
              const active = source === "lore" && loreValue.kind === kind;
              return (
                <button
                  key={kind ?? "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectLore({ ...loreValue, kind }, true)}
                  className={`flex-auto h-[28px] rounded-[var(--tp-radius-control)] border px-2 text-[13px] font-medium whitespace-nowrap ${
                    active
                      ? "border-[var(--tp-accent)]/50 bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
                      : "border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                  }`}
                >
                  {kindLabel(kind)}
                </button>
              );
            })}
          </div>

          <div className="border-b mb-1 pb-1" style={{ borderColor: "var(--tp-b-2)" }}>
            <Row
              depth={0}
              icon={<BookOpen className="w-3.5 h-3.5 text-[var(--tp-accent)]" />}
              name={t("subjectDb.loreAllBooks")}
              extra={
                <span className="text-[13px] text-[var(--tp-t-3)] shrink-0 tabular-nums">
                  ({loreBooks.length})
                </span>
              }
              active={source === "lore" && loreValue.book === null}
              onSelect={() => selectLore({ book: null, subject: null, kind: loreValue.kind })}
            />
          </div>

          {loreBooks.map((book) => {
            const active = source === "lore" && loreValue.book === book.slug;
            const metaParts = [
              book.subject,
              book.grades.length > 0 ? `Kl. ${book.grades.join("-")}` : null,
              book.pageCount != null ? `${book.pageCount}p` : null,
            ].filter(Boolean);
            return (
              <Row
                key={book.slug}
                depth={0}
                icon={<BookOpen className="w-3.5 h-3.5 text-[var(--tp-accent)]" />}
                name={book.title || book.slug}
                title={metaParts.length ? `${book.title} — ${metaParts.join(" · ")}` : book.title}
                extra={
                  metaParts.length > 0 ? (
                    <span className="text-[13px] text-[var(--tp-t-3)] shrink-0 truncate max-w-[90px]">
                      {metaParts[0]}
                    </span>
                  ) : undefined
                }
                active={active}
                onSelect={() =>
                  selectLore({
                    book: book.slug,
                    subject: book.subject,
                    kind: loreValue.kind,
                  })
                }
              />
            );
          })}
        </>
      )}
    </div>
  );

  const sourceTabs = loreEnabled ? (
    <div
      role="tablist"
      className="flex gap-0.5 p-[3px] mb-1 rounded-[var(--tp-radius-control)] border"
      style={{ borderColor: "var(--tp-b-1)", background: "var(--tp-bg-app)" }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "off"}
        onClick={() => {
          onSourceChange?.("off");
          setTabOverride("off");
          if (variant === "dropdown") closeAndFocusTrigger();
        }}
        className={`flex-auto h-[28px] inline-flex items-center justify-center rounded-[5px] px-1.5 text-[13px] font-medium whitespace-nowrap ${
          activeTab === "off"
            ? "bg-[var(--tp-bg-4)] text-[var(--tp-accent)] shadow-[0_1px_2px_rgba(0,0,0,0.42)]"
            : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)]"
        }`}
      >
        {t("subjectDb.sourceOff")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "local"}
        onClick={() => setTabOverride("local")}
        className={`flex-auto h-[28px] inline-flex items-center justify-center rounded-[5px] px-1.5 text-[13px] font-medium whitespace-nowrap ${
          activeTab === "local"
            ? "bg-[var(--tp-bg-4)] text-[var(--tp-accent)] shadow-[0_1px_2px_rgba(0,0,0,0.42)]"
            : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)]"
        }`}
      >
        {t("subjectDb.sourceLocal")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "lore"}
        onClick={() => {
          setTabOverride("lore");
          if (loreConfigured && loreConnected) {
            onSourceChange?.("lore");
          }
        }}
        className={`flex-auto h-[28px] inline-flex items-center justify-center gap-1 rounded-[5px] px-1.5 text-[13px] font-medium whitespace-nowrap ${
          activeTab === "lore"
            ? "bg-[var(--tp-bg-4)] text-[var(--tp-accent)] shadow-[0_1px_2px_rgba(0,0,0,0.42)]"
            : "text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)]"
        }`}
      >
        <span>{t("subjectDb.sourceLore")}</span>
        {loreConnected && (
          <span className="text-[13px] opacity-75">({loreBooks.length})</span>
        )}
      </button>
    </div>
  ) : null;

  if (variant === "inline") {
    return (
      <div
        className="rounded-[var(--tp-radius-card)] border overflow-y-auto p-1"
        style={{
          borderColor: "var(--tp-b-2)",
          background: "var(--tp-bg-2)",
          maxHeight: 340,
        }}
      >
        {sourceTabs}
        {activeTab === "lore" ? lorePanel : activeTab === "local" ? tree : null}
      </div>
    );
  }

  return (
    <div>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleMenu}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1.5 w-full h-[28px] rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] px-2.5 text-[13px] font-medium text-left bg-[var(--tp-bg-2)] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
      >
        {isLoreTrigger ? (
          <BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
        ) : (
          <Database className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
        )}
        <span className="flex-1 truncate">{label}</span>
        {isLoreTrigger && (
          <span className="shrink-0 rounded-[var(--tp-radius-control)] border border-[var(--tp-accent)]/40 bg-[var(--tp-accent-tint)] px-1.5 py-0 text-[13px] font-medium text-[var(--tp-accent)]">
            Lore
          </span>
        )}
        <ChevronDown
          className={`w-3 h-3 shrink-0 text-[var(--tp-t-3)] transition-transform duration-150 ${open ? "rotate-180 text-[var(--tp-t-1)]" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open &&
        menu &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[var(--tp-z-dialog)]" onClick={closeAndFocusTrigger} />
            <div
              ref={menuRef}
              className="fixed z-[var(--tp-z-dialog)] rounded-[var(--tp-radius-card)] border shadow-2xl overflow-y-auto p-1"
              style={{
                left: menu.left,
                top: menu.top,
                width: menu.width,
                maxHeight: menu.maxHeight,
                background: "var(--tp-bg-1)",
                borderColor: "var(--tp-b-2)",
                color: "var(--tp-t-1)",
              }}
            >
              {sourceTabs}
              {activeTab === "lore" ? lorePanel : activeTab === "local" ? tree : (
                <div className="px-2.5 py-2 text-[13px] text-[var(--tp-t-3)]">
                  {t("subjectDb.noDbSelected")}
                </div>
              )}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
