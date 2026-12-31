import { format, startOfWeek, addDays, isSameDay } from "date-fns";
import { de } from "date-fns/locale";
import { useEffect, useRef, useMemo, useState, useCallback, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2, CheckSquare, Square, GripVertical, Pencil, Clock, MapPin, Users } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import { ask } from "@tauri-apps/plugin-dialog";
import { useAppStore, type MaterialEntry } from "../store";
import { alertT } from "../store/helpers";
import { useShallow } from "zustand/react/shallow";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { parseIsoToLocalDate } from "../utils/dates";

/**
 * The weekly view is a school-week view (Monday–Friday). Dropping the weekend
 * gives every remaining column noticeably more width on narrow windows.
 */
const SCHOOL_WEEK_DAYS = 5;

/** Compact metadata tag used on weekly lesson cards. */
function LessonMetaTag({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <span
      className="inline-flex h-[24px] max-w-full min-w-0 items-center gap-1.5 rounded-[6px] px-[9px] text-[13px] font-medium leading-none tabular-nums"
      style={{
        background: "var(--tp-bg-3)",
        color: "var(--tp-t-2)",
      }}
      title={`${label}: ${value}`}
      aria-label={`${label}: ${value}`}
    >
      <span className="shrink-0 opacity-70" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 truncate">{value}</span>
    </span>
  );
}

export function CalendarView() {
  const [currentWeek, setCurrentWeek] = useState(new Date());
  const [selectedLessons, setSelectedLessons] = useState<Set<string>>(new Set());
  const [dragOverDayKey, setDragOverDayKey] = useState<string | null>(null);
  const [lessonDropIndicator, setLessonDropIndicator] = useState<{
    dayKey: string;
    index: number;
  } | null>(null);
  const [isDraggingLesson, setIsDraggingLesson] = useState(false);
  const [draggingLesson, setDraggingLesson] = useState<string | null>(null);
  const [isDeletingLessons, setIsDeletingLessons] = useState(false);
  const [renamingLesson, setRenamingLesson] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  // Mouse-based drag state - bypasses HTML5 DnD which is unreliable in WKWebView.
  const draggingLessonRef = useRef<string | null>(null);
  const mouseDragActiveRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const renameTargetRef = useRef<string | null>(null);
  const renameCancelledRef = useRef(false);
  const {
    lessonTree,
    openLesson,
    deleteLesson,
    deleteLessons,
    createNewLesson,
    rescheduleLesson,
    reorderCalendarLessons,
    renameVaultPath,
    subjects,
    lessonSubjectIndex,
    lessonClassIndex,
    lessonPeriodIndex,
    lessonRoomIndex,
    lessonTopicIndex,
    lessonPlannedDateIndex,
    lessonCalendarOrderIndex,
  } = useAppStore(
    useShallow((s) => ({
      lessonTree: s.lessonTree,
      openLesson: s.openLesson,
      deleteLesson: s.deleteLesson,
      deleteLessons: s.deleteLessons,
      createNewLesson: s.createNewLesson,
      rescheduleLesson: s.rescheduleLesson,
      reorderCalendarLessons: s.reorderCalendarLessons,
      renameVaultPath: s.renameVaultPath,
      subjects: s.subjects,
      lessonSubjectIndex: s.lessonSubjectIndex,
      lessonClassIndex: s.lessonClassIndex,
      lessonPeriodIndex: s.lessonPeriodIndex,
      lessonRoomIndex: s.lessonRoomIndex,
      lessonTopicIndex: s.lessonTopicIndex,
      lessonPlannedDateIndex: s.lessonPlannedDateIndex,
      lessonCalendarOrderIndex: s.lessonCalendarOrderIndex,
    })),
  );

  const { t, language } = useTranslation();
  const dateLocale = language === "de" ? de : undefined;
  // German puts the day first ("16. Nov."), English the month ("Nov. 16").
  const monthDay = language === "de" ? "d. MMM" : "MMM d";
  const monthDayYear = language === "de" ? "d. MMM yyyy" : "MMM d, yyyy";
  const weekdayMonthDay = language === "de" ? "EEE, d. MMM" : "EEE, MMM d";
  // Widest possible date fragments for the active locale so the week label
  // reserves a constant slot and "New lesson" never shifts while navigating.
  const widestMonthDay = useMemo(() => {
    let best = "";
    for (let month = 0; month < 12; month++) {
      const sample = format(new Date(2024, month, 28), monthDay, { locale: dateLocale });
      if (sample.length > best.length) best = sample;
    }
    return best;
  }, [dateLocale, monthDay]);
  const widestMonthDayYear = useMemo(() => {
    let best = "";
    for (let month = 0; month < 12; month++) {
      const sample = format(new Date(2024, month, 28), monthDayYear, { locale: dateLocale });
      if (sample.length > best.length) best = sample;
    }
    return best;
  }, [dateLocale, monthDayYear]);

  const start = useMemo(
    () => startOfWeek(currentWeek, { weekStartsOn: 1 }),
    [currentWeek],
  ); // Monday
  
  const nextWeek = () => setCurrentWeek(addDays(currentWeek, 7));
  const prevWeek = () => setCurrentWeek(addDays(currentWeek, -7));
  const goToToday = () => setCurrentWeek(new Date());

  /**
   * Weekend dates have no column in the school-week grid. Anchor them to the
   * Friday of the same week so a lesson created on a weekend stays visible.
   */
  const clampToSchoolDay = (date: Date) => {
    const day = date.getDay(); // 0 = Sunday, 6 = Saturday
    if (day === 6) return addDays(date, -1);
    if (day === 0) return addDays(date, -2);
    return date;
  };

  const beginRenameLesson = (
    event: React.MouseEvent,
    relativePath: string,
    seed: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    renameTargetRef.current = relativePath;
    renameCancelledRef.current = false;
    setRenameValue(seed);
    setRenamingLesson(relativePath);
  };

  const commitLessonRename = async () => {
    const target = renameTargetRef.current;
    const nextName = renameValue.trim();
    renameTargetRef.current = null;
    setRenamingLesson(null);
    setRenameValue("");

    if (!target || !nextName || renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }

    const currentName = target.split("/").pop()?.replace(/\.json$/i, "") || "";
    if (nextName === currentName) {
      return;
    }

    await renameVaultPath("Lesson Plans", target, nextName);
    setSelectedLessons(new Set());
  };

  // Generate the school days of the week (Monday–Friday).
  const weekDays = useMemo(
    () => Array.from({ length: SCHOOL_WEEK_DAYS }).map((_, i) => addDays(start, i)),
    [start],
  );

  const startTime = start.getTime();

  useEffect(() => {
    // Reset selection when changing week to avoid accidental cross-week deletes.
    setSelectedLessons(new Set());
    draggingLessonRef.current = null;
    setDragOverDayKey(null);
    setLessonDropIndicator(null);
    setIsDraggingLesson(false);
    setDraggingLesson(null);
  }, [startTime]);

  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  // We could filter `lessonPlans` by date if we stored it in the filename,
  // but for a robust system we would actually load the JSONs. Since loading all JSONs
  // can be slow, a quick hack is parsing the filename if we use intelligent naming: Lesson-YYYY-MM-DD...
  // Collect all lessons from lessonTree (includes both root and nested)
  const allLessonEntries = useMemo(() => {
    const entries: { name: string; relativePath: string }[] = [];
    const seen = new Set<string>();
    // Walk lessonTree to get all lessons (root + nested folders)
    const walk = (nodes: MaterialEntry[], parentPath: string) => {
      for (const n of nodes) {
        if (n.isDirectory) {
          walk(n.children || [], parentPath ? `${parentPath}/${n.name}` : n.name);
        } else if (n.name?.toLowerCase().endsWith(".json")) {
          const relativePath = parentPath ? `${parentPath}/${n.name}` : n.name;
          if (!seen.has(relativePath)) {
            seen.add(relativePath);
            entries.push({ name: n.name, relativePath });
          }
        }
      }
    };
    walk(lessonTree, "");
    return entries;
  }, [lessonTree]);

  const getLessonsForDate = useCallback((date: Date) => {
    const dateStr = format(date, "yyyy-MM-dd");
    return allLessonEntries
      .filter((lesson) => {
        const plannedIso = lessonPlannedDateIndex[lesson.relativePath];
        if (plannedIso) {
          const plannedDate = parseIsoToLocalDate(plannedIso);
          if (plannedDate) {
            return format(plannedDate, "yyyy-MM-dd") === dateStr;
          }
        }
        return lesson.name.includes(dateStr);
      })
      .sort((a, b) => {
        const aOrder = lessonCalendarOrderIndex[a.relativePath];
        const bOrder = lessonCalendarOrderIndex[b.relativePath];

        if (aOrder !== undefined || bOrder !== undefined) {
          if (aOrder === undefined) return 1;
          if (bOrder === undefined) return -1;
          if (aOrder !== bOrder) return aOrder - bOrder;
        }

        return a.relativePath.localeCompare(b.relativePath, undefined, {
          numeric: true,
          sensitivity: "base",
        });
      });
  }, [allLessonEntries, lessonPlannedDateIndex, lessonCalendarOrderIndex]);

  const getLessonDateToken = (lessonRelativePath: string): string | null => {
    const plannedIso = lessonPlannedDateIndex[lessonRelativePath];
    if (plannedIso) {
      const plannedDate = parseIsoToLocalDate(plannedIso);
      if (plannedDate) {
        return format(plannedDate, "yyyy-MM-dd");
      }
    }
    const match = lessonRelativePath.match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : null;
  };

  const getLessonInsertIndex = (dayKey: string, clientY: number): number => {
    const column = document.querySelector<HTMLElement>(`[data-day-key="${dayKey}"]`);
    const cards = column
      ? Array.from(column.querySelectorAll<HTMLElement>("[data-lesson-card]"))
      : [];

    for (let index = 0; index < cards.length; index += 1) {
      const rect = cards[index].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        return index;
      }
    }

    return cards.length;
  };

  const handleLessonDrop = async (
    lessonName: string,
    targetDayKey: string,
    clientY: number,
  ) => {
    const targetDay = weekDays.find(
      (day) => format(day, "yyyy-MM-dd") === targetDayKey,
    );
    if (!targetDay) {
      return;
    }

    const targetPaths = getLessonsForDate(targetDay)
      .map((lesson) => lesson.relativePath)
      .filter(Boolean);
    let insertIndex = getLessonInsertIndex(targetDayKey, clientY);
    const sourceDayKey = getLessonDateToken(lessonName);

    if (sourceDayKey === targetDayKey) {
      const sourceIndex = targetPaths.indexOf(lessonName);
      const reordered = targetPaths.filter((path) => path !== lessonName);

      if (sourceIndex >= 0 && insertIndex > sourceIndex) {
        insertIndex -= 1;
      }
      insertIndex = Math.max(0, Math.min(insertIndex, reordered.length));
      reordered.splice(insertIndex, 0, lessonName);

      if (reordered.join("\n") !== targetPaths.join("\n")) {
        await reorderCalendarLessons(reordered);
      }
      return;
    }

    const sourceDay = sourceDayKey
      ? weekDays.find((day) => format(day, "yyyy-MM-dd") === sourceDayKey)
      : undefined;
    const sourcePaths = sourceDay
      ? getLessonsForDate(sourceDay)
          .map((lesson) => lesson.relativePath)
          .filter((path) => path && path !== lessonName)
      : [];

    const nextFileName = await rescheduleLesson(lessonName, targetDay, { skipRefresh: true });
    if (!nextFileName) {
      return;
    }

    const folderSlash = lessonName.lastIndexOf("/");
    const folderPrefix = folderSlash >= 0 ? lessonName.slice(0, folderSlash + 1) : "";
    const movedPath = folderPrefix + nextFileName;

    const targetWithMoved = targetPaths.filter((path) => path !== movedPath);
    insertIndex = Math.max(0, Math.min(insertIndex, targetWithMoved.length));
    targetWithMoved.splice(insertIndex, 0, movedPath);

    setSelectedLessons((previous) => {
      if (!previous.has(lessonName) || movedPath === lessonName) {
        return previous;
      }

      const next = new Set(previous);
      next.delete(lessonName);
      next.add(movedPath);
      return next;
    });

    await reorderCalendarLessons([...sourcePaths, ...targetWithMoved]);
  };

  /** Returns the data-day-key of whichever day column contains the point (x, y). */
  const findDayKeyAtPoint = (x: number, y: number): string | null => {
    const cols = document.querySelectorAll<HTMLElement>('[data-day-key]');
    for (const col of cols) {
      const r = col.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        return col.getAttribute('data-day-key');
      }
    }
    return null;
  };

  /**
   * Mouse-based drag for lesson cards.
   * HTML5 dragstart on div elements does not fire reliably in WKWebView (Tauri/macOS).
   * We use mousedown → mousemove → mouseup with a floating ghost chip instead.
   *
   * Performance: drop targets are measured once when the drag starts (and
   * again on scroll/resize), the ghost is moved with a composited transform,
   * and hit-testing runs at most once per animation frame. Querying and
   * measuring the DOM inside every mousemove made the weekly view stutter.
   */
  const startMouseDrag = (e: React.MouseEvent, lessonName: string, title: string) => {
    if (!lessonName) return;
    e.preventDefault(); // prevent text selection
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    document.body.classList.add("tp-is-grabbing");

    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let ghost: HTMLDivElement | null = null;
    let frame = 0;
    let latestX = startX;
    let latestY = startY;
    let lastDayKey: string | null = null;
    let lastIndicator: { dayKey: string; index: number } | null = null;
    let dayRects: { dayKey: string; rect: DOMRect }[] = [];
    let cardRects = new Map<string, DOMRect[]>();

    const measureDropTargets = () => {
      dayRects = [];
      cardRects = new Map();
      const columns = document.querySelectorAll<HTMLElement>("[data-day-key]");
      for (const column of columns) {
        const dayKey = column.getAttribute("data-day-key");
        if (!dayKey) continue;
        dayRects.push({ dayKey, rect: column.getBoundingClientRect() });
        cardRects.set(
          dayKey,
          Array.from(column.querySelectorAll<HTMLElement>("[data-lesson-card]")).map(
            (card) => card.getBoundingClientRect(),
          ),
        );
      }
    };

    let measureFrame = 0;
    const scheduleMeasure = () => {
      if (measureFrame !== 0) return;
      measureFrame = window.requestAnimationFrame(() => {
        measureFrame = 0;
        measureDropTargets();
      });
    };

    const findDayKeyFromCache = (x: number, y: number): string | null => {
      for (const { dayKey, rect } of dayRects) {
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          return dayKey;
        }
      }
      return null;
    };

    const getInsertIndexFromCache = (dayKey: string, y: number): number => {
      const cards = cardRects.get(dayKey) ?? [];
      for (let index = 0; index < cards.length; index += 1) {
        const rect = cards[index];
        if (y < rect.top + rect.height / 2) {
          return index;
        }
      }
      return cards.length;
    };

    const placeGhost = (x: number, y: number) => {
      if (!ghost) return;
      ghost.style.transform = `translate3d(${x + 14}px, ${y - 12}px, 0) scale(1.03)`;
    };

    const updateDrag = (x: number, y: number) => {
      if (!dragging || !ghost) return;
      placeGhost(x, y);

      const targetDayKey = findDayKeyFromCache(x, y);
      if (lastDayKey !== targetDayKey) {
        lastDayKey = targetDayKey;
        setDragOverDayKey(targetDayKey);
      }
      if (targetDayKey) {
        const index = getInsertIndexFromCache(targetDayKey, y);
        if (!lastIndicator || lastIndicator.dayKey !== targetDayKey || lastIndicator.index !== index) {
          lastIndicator = { dayKey: targetDayKey, index };
          setLessonDropIndicator(lastIndicator);
        }
      } else if (lastIndicator !== null) {
        lastIndicator = null;
        setLessonDropIndicator(null);
      }
    };

    const scheduleUpdate = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateDrag(latestX, latestY);
      });
    };

    const onMouseMove = (ev: MouseEvent) => {
      latestX = ev.clientX;
      latestY = ev.clientY;

      if (!dragging) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.sqrt(dx * dx + dy * dy) <= 5) return;

        dragging = true;
        mouseDragActiveRef.current = true;
        draggingLessonRef.current = lessonName;
        setIsDraggingLesson(true);
        setDraggingLesson(lessonName);

        ghost = document.createElement("div");
        Object.assign(ghost.style, {
          position: "fixed",
          left: "0",
          top: "0",
          pointerEvents: "none",
          zIndex: "9999",
          background: "var(--tp-bg-3, #262626)",
          border: "1px solid var(--tp-b-2, #353535)",
          borderRadius: "6px",
          padding: "5px 10px",
          fontSize: "13px",
          fontWeight: "500",
          color: "var(--tp-t-1, #f5f5f5)",
          whiteSpace: "nowrap",
          maxWidth: "280px",
          overflow: "hidden",
          textOverflow: "ellipsis",
          boxShadow: "0 8px 24px rgba(0,0,0,0.52)",
          opacity: "0.95",
          userSelect: "none",
          willChange: "transform",
        });
        ghost.textContent = title;
        document.body.appendChild(ghost);
        placeGhost(ev.clientX, ev.clientY);

        measureDropTargets();
        document.addEventListener("scroll", scheduleMeasure, true);
        window.addEventListener("resize", scheduleMeasure);
      }

      scheduleUpdate();
    };

    function cleanupDrag() {
      document.body.classList.remove("tp-is-grabbing");
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("blur", onBlur);
      if (measureFrame !== 0) {
        window.cancelAnimationFrame(measureFrame);
        measureFrame = 0;
      }
      if (frame !== 0) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }

      if (ghost) { ghost.remove(); ghost = null; }
      if (dragCleanupRef.current === cleanupDrag) {
        dragCleanupRef.current = null;
      }

      draggingLessonRef.current = null;
      mouseDragActiveRef.current = false;
      setDragOverDayKey(null);
      setLessonDropIndicator(null);
      setIsDraggingLesson(false);
      setDraggingLesson(null);
    }

    function onBlur() {
      cleanupDrag();
    }

    function onMouseUp(ev: MouseEvent) {
      const wasLessonName = draggingLessonRef.current;
      const wasDragging = dragging;
      cleanupDrag();

      if (!wasDragging || !wasLessonName) return;

      const targetDayKey = findDayKeyAtPoint(ev.clientX, ev.clientY);
      if (targetDayKey) {
        void handleLessonDrop(wasLessonName, targetDayKey, ev.clientY);
      }
    }

    dragCleanupRef.current = cleanupDrag;
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onBlur);
  };

  const toggleSelectedLesson = (lessonName: string) => {
    setSelectedLessons((previous) => {
      const next = new Set(previous);
      if (next.has(lessonName)) {
        next.delete(lessonName);
      } else {
        next.add(lessonName);
      }
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    if (selectedLessons.size === 0 || isDeletingLessons) {
      return;
    }

    const names = Array.from(selectedLessons);
    const confirmed = await ask(t('calendar.confirm.moveSelected', { count: names.length }), {
      okLabel: t('common.yes'),
      cancelLabel: t('common.no'),
    });
    if (!confirmed) {
      return;
    }

    setIsDeletingLessons(true);
    try {
      const results = await deleteLessons(names);
      setSelectedLessons(
        new Set(
          results
            .filter((result) => !result.deleted)
            .map((result) => result.fileName),
        ),
      );
    } finally {
      setIsDeletingLessons(false);
    }
  };

  const handleDeleteAllForDate = async (date: Date) => {
    if (isDeletingLessons) {
      return;
    }

    const lessons = getLessonsForDate(date).filter((lesson) => !!lesson.name);
    if (lessons.length === 0) {
      return;
    }

    const dateLabel = format(date, weekdayMonthDay, { locale: dateLocale });
    const confirmed = await ask(t('calendar.confirm.moveAll', { count: lessons.length, date: dateLabel }), {
      okLabel: t('common.yes'),
      cancelLabel: t('common.no'),
    });
    if (!confirmed) {
      return;
    }

    const lessonPaths = lessons
      .map((lesson) => lesson.relativePath || lesson.name || "")
      .filter(Boolean);

    setIsDeletingLessons(true);
    try {
      const results = await deleteLessons(lessonPaths);
      const failed = new Set(
        results
          .filter((result) => !result.deleted)
          .map((result) => result.fileName),
      );
      setSelectedLessons((previous) => {
        const next = new Set(previous);
        for (const lessonPath of lessonPaths) {
          if (!failed.has(lessonPath)) next.delete(lessonPath);
        }
        return next;
      });
    } finally {
      setIsDeletingLessons(false);
    }
  };

  const today = new Date();
  // Resolve the week once; the columns below read from this list.
  const weekLessons = useMemo(
    () => weekDays.map((day) => getLessonsForDate(day)),
    [weekDays, getLessonsForDate],
  );
  const weekHasLessons = weekLessons.some((lessons) => lessons.length > 0);

  const renderLessonDropLine = (
    dayKey: string,
    index: number,
    placement: "top" | "bottom" = "top",
  ) => {
    if (lessonDropIndicator?.dayKey !== dayKey || lessonDropIndicator.index !== index) {
      return null;
    }

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 z-10 h-[2px] rounded-full"
        style={{
          top: placement === "top" ? "-5px" : undefined,
          bottom: placement === "bottom" ? "-5px" : undefined,
          background: "var(--tp-accent)",
        }}
      />
    );
  };

  return (
    <div
      className="tp-calendar-page mx-auto w-full max-w-[1800px] px-6 pt-5 pb-6 h-full flex flex-col gap-3.5"
      style={{ background: "var(--tp-bg-app)" }}
    >
      {/* Controls row */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          className="inline-flex overflow-hidden rounded-[var(--tp-radius-control)]"
          style={{ background: "var(--tp-bg-1)", border: "1px solid var(--tp-b-1)" }}
        >
          <button
            onClick={prevWeek}
            className="inline-flex h-[var(--tp-control-md)] w-[var(--tp-control-md)] items-center justify-center text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            title={t('calendar.navigation.previousWeek')}
            aria-label={t('calendar.navigation.previousWeek')}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={nextWeek}
            className="inline-flex h-[var(--tp-control-md)] w-[var(--tp-control-md)] items-center justify-center text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            title={t('calendar.navigation.nextWeek')}
            aria-label={t('calendar.navigation.nextWeek')}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        <Button variant="secondary" size="sm" onClick={goToToday}>
          {t('calendar.navigation.today')}
        </Button>
        <span
          className="grid text-[14px] font-semibold tracking-[-0.01em] tabular-nums"
          style={{ color: "var(--tp-t-1)" }}
        >
          <span className="invisible col-start-1 row-start-1 whitespace-nowrap" aria-hidden="true">
            {t('calendar.weekLabel', { week: "88", start: widestMonthDay, end: widestMonthDayYear })}
          </span>
          <span className="col-start-1 row-start-1 whitespace-nowrap">
            {t('calendar.weekLabel', { week: format(start, "I"), start: format(start, monthDay, { locale: dateLocale }), end: format(addDays(start, SCHOOL_WEEK_DAYS - 1), monthDayYear, { locale: dateLocale }) })}
          </span>
        </span>

        <Button
          variant="primary"
          size="sm"
          leadingIcon={<Plus className="h-3.5 w-3.5" />}
          onClick={() => void createNewLesson(clampToSchoolDay(new Date()))}
        >
          {t('calendar.actions.newLesson')}
        </Button>

        <div className="flex-1" />

        <IconButton
          label={
            isDeletingLessons
              ? t('calendar.actions.moving')
              : t('calendar.tooltips.moveToTrash')
          }
          icon={<Trash2 className="h-4 w-4" />}
          tone={selectedLessons.size > 0 ? "danger" : "default"}
          disabled={selectedLessons.size === 0 || isDeletingLessons}
          onClick={handleDeleteSelected}
          className={selectedLessons.size > 0 ? "border border-[rgba(239,68,68,0.35)]" : ""}
        />
      </div>

      {/* Day columns */}
      <div className="relative min-h-0 flex-1 overflow-x-auto pb-1">
        <div className="grid h-full min-w-[596px] grid-cols-[repeat(5,minmax(108px,1fr))] gap-3.5">
        {weekDays.map((day, idx) => {
          const lessons = weekLessons[idx];
          const dayKey = format(day, "yyyy-MM-dd");
          const isDropTarget = dragOverDayKey === dayKey;
          const isToday = isSameDay(day, today);

          const borderColor = isDropTarget
            ? "var(--tp-accent)"
            : "var(--tp-b-1)";

          return (
            <div
              key={idx}
              data-day-key={dayKey}
              aria-current={isToday ? "date" : undefined}
              className="tp-calendar-day-card flex flex-col rounded-[var(--tp-radius-card)] overflow-hidden transition-colors backdrop-blur-[2px]"
              style={{
                background: isDropTarget
                  ? "var(--tp-accent-tint-soft)"
                  : "color-mix(in srgb, var(--tp-bg-1) 55%, transparent)",
                border: `1px solid ${borderColor}`,
                boxShadow: isToday ? "inset 0 2px 0 var(--tp-accent)" : undefined,
              }}
            >
              {/* Day header */}
              <div
                className="px-3.5 py-3 shrink-0"
                style={{ borderBottom: "1px solid var(--tp-b-1)" }}
              >
                <div
                  className="text-[13px] font-semibold uppercase tracking-[0.08em]"
                  style={{ color: "var(--tp-t-4)" }}
                >
                  {format(day, "EEE", { locale: dateLocale })}
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <span
                    className="text-[14px] font-semibold leading-none tabular-nums"
                    style={{ color: isToday ? "var(--tp-accent)" : "var(--tp-t-1)" }}
                  >
                    {format(day, "d")}
                  </span>
                  {isToday && (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: "var(--tp-accent)" }}
                      title={t('calendar.navigation.today')}
                      aria-label={t('calendar.navigation.today')}
                    />
                  )}
                </div>
              </div>

              {/* Lessons list */}
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {lessons.length === 0 ? null : (
                  <>
                    {lessons.map((lesson, lIdx) => {
                    // Clean title: strip date token, "Lesson" prefix, trailing IDs
                    const rawStem = (lesson.name || "").replace(/\.json$/i, "");
                    const uniqueStemMatch = rawStem.match(/^(Lesson|Stunde|Mindmap)-(\d+)$/i);
                    const uniqueTitle = uniqueStemMatch
                      ? `${uniqueStemMatch[1]}-${uniqueStemMatch[2]}`
                      : "";
                    const withoutDate = rawStem.replace(/\d{4}-\d{2}-\d{2}-?/, "");
                    const withoutLesson = withoutDate.replace(/^Lesson-?/i, "");
                    const withoutTrailingId = withoutLesson.replace(/-?\d{3,6}$/, "").replace(/-$/, "");
                    const derivedTitle = uniqueTitle || withoutTrailingId.replace(/-/g, " ").trim();

                    const lessonName = lesson.relativePath || lesson.name || "";
                    const isSelected = lessonName ? selectedLessons.has(lessonName) : false;
                    const subjectName = lessonName ? (lessonSubjectIndex[lessonName] || "") : "";
                    const subjectColor = subjectName ? subjects.find((s) => s.name === subjectName)?.color : undefined;
                    const className = lessonName ? (lessonClassIndex[lessonName] || "") : "";
                    const period = lessonName ? (lessonPeriodIndex[lessonName] || "") : "";
                    const room = lessonName ? (lessonRoomIndex[lessonName] || "") : "";
                    const topic = lessonName ? (lessonTopicIndex[lessonName] || "").trim() : "";

                    // If the derived title is just the subject name, the file was auto-named
                    // from the subject (e.g. "2026-04-17-English.json"). Use a date label so
                    // the subject badge isn't duplicated as the heading.
                    const titleEqualsSubject = !!subjectName && derivedTitle.toLowerCase() === subjectName.toLowerCase();
                    const cleanTitle = (derivedTitle && !titleEqualsSubject)
                      ? derivedTitle
                       : t('calendar.defaultLessonTitle', { date: format(day, monthDay, { locale: dateLocale }) });
                    // The authored topic is the real lesson title; the filename-derived
                    // title is only a fallback. Mirror the subject-duplication guard above.
                    const topicEqualsSubject = !!topic && !!subjectName &&
                      topic.toLowerCase() === subjectName.toLowerCase();
                    const cardTitle = topic && !topicEqualsSubject ? topic : cleanTitle;
                    const renameSeed = uniqueTitle || derivedTitle || rawStem;
                    return (
                      <div
                        key={`${lessonName}:${lIdx}`}
                        className={`relative ${isDraggingLesson ? "pointer-events-none" : ""}`}
                      >
                        {renderLessonDropLine(dayKey, lIdx)}
                        <div
                          data-lesson-card
                          data-lesson-path={lessonName}
                          className="group w-full overflow-hidden rounded-[var(--tp-radius-control)]"
                          style={{
                            background: isSelected
                              ? "var(--tp-accent-tint-soft)"
                              : "var(--tp-bg-2)",
                            border: `1px solid ${isSelected ? "var(--tp-accent)" : "var(--tp-b-2)"}`,
                            borderLeft: `3px solid ${subjectColor || "var(--tp-b-3)"}`,
                            opacity: draggingLesson === lessonName ? 0.4 : 1,
                            transition: "opacity 120ms var(--tp-ease)",
                          }}
                        >
                        {/* Compact title row with inline drag grip and hover actions */}
                        <div className="flex items-start gap-1 px-2 pt-2 pb-1.5 hover:bg-[var(--tp-bg-4)]/60 transition-colors">
                          <div
                            onMouseDown={(e) => startMouseDrag(e, lessonName, cardTitle)}
                            className="tp-grab mt-0.5 h-5 w-5 shrink-0 inline-flex items-center justify-center rounded select-none opacity-45 group-hover:opacity-100 transition-opacity"
                            style={{ color: "var(--tp-t-3)" }}
                            title={t('calendar.tooltips.dragToReschedule')}
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </div>

                          <button
                            type="button"
                            onClick={() => lessonName && openLesson(lessonName)}
                            className="min-w-0 flex-1 pb-0.5 text-left"
                          >
                            <div
                              className="text-[13px] font-semibold leading-snug line-clamp-2"
                              style={{ color: "var(--tp-t-1)", wordBreak: "break-word" }}
                              title={cardTitle}
                            >
                              {cardTitle}
                            </div>
                            {subjectName && (
                              <div
                                className="mt-0.5 truncate text-[13px] font-medium"
                                style={{ color: subjectColor || "var(--tp-accent)" }}
                                title={subjectName}
                              >
                                {subjectName}
                              </div>
                            )}
                            {(className || period || room) && (
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 min-w-0">
                                {className && (
                                  <LessonMetaTag
                                    icon={<Users className="w-3 h-3" />}
                                    label={t("editor.meta.className")}
                                    value={className}
                                  />
                                )}
                                {period && (
                                  <LessonMetaTag
                                    icon={<Clock className="w-3 h-3" />}
                                    label={t("editor.meta.period")}
                                    value={period}
                                  />
                                )}
                                {room && (
                                  <LessonMetaTag
                                    icon={<MapPin className="w-3 h-3" />}
                                    label={t("editor.meta.room")}
                                    value={room}
                                  />
                                )}
                              </div>
                            )}
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (lessonName) toggleSelectedLesson(lessonName);
                              }}
                              className={`h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] transition-opacity hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] ${
                                isSelected
                                  ? "opacity-100"
                                  : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                              }`}
                              style={isSelected ? { color: "var(--tp-accent)" } : undefined}
                              title={isSelected ? t('calendar.tooltips.deselect') : t('calendar.tooltips.select')}
                              aria-label={isSelected ? t('calendar.tooltips.deselect') : t('calendar.tooltips.select')}
                              aria-pressed={isSelected}
                            >
                              {isSelected ? <CheckSquare className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
                            </button>

                            {lessonName && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  beginRenameLesson(event, lessonName, renameSeed);
                                }}
                                className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] opacity-0 transition-opacity hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] group-hover:opacity-100 group-focus-within:opacity-100"
                                title={t('sidebar.contextMenu.rename')}
                                aria-label={t('sidebar.contextMenu.rename')}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {lessonName && (
                              <button
                                type="button"
                                onClick={async (event) => {
                                  event.stopPropagation();
                                  setIsDeletingLessons(true);
                                  try {
                                    await deleteLesson(lessonName);
                                    setSelectedLessons((previous) => {
                                      const next = new Set(previous);
                                      next.delete(lessonName);
                                      return next;
                                    });
                                  } catch (err) {
                                    console.error("Failed to delete lesson:", err);
                                    alertT("common.deleteError", { detail: String(err) });
                                  } finally {
                                    setIsDeletingLessons(false);
                                  }
                                }}
                                disabled={isDeletingLessons}
                                className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] opacity-0 transition-opacity hover:bg-red-400/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-30 group-hover:opacity-100 group-focus-within:opacity-100"
                                title={t('calendar.tooltips.moveToTrash')}
                                aria-label={t('calendar.tooltips.moveToTrash')}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {renamingLesson === lessonName && (
                          <div className="px-2 pb-2">
                            <input
                              autoFocus
                              value={renameValue}
                              aria-label={t('sidebar.contextMenu.rename')}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onMouseDown={(event) => event.stopPropagation()}
                              onClick={(event) => event.stopPropagation()}
                              onBlur={() => {
                                if (!renameCancelledRef.current) {
                                  void commitLessonRename();
                                }
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  void commitLessonRename();
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  renameCancelledRef.current = true;
                                  renameTargetRef.current = null;
                                  setRenamingLesson(null);
                                  setRenameValue("");
                                }
                              }}
                              className="w-full rounded-md border px-2 py-1 text-[13px] font-semibold outline-none"
                              style={{
                                background: "var(--tp-bg-3)",
                                borderColor: "var(--tp-accent)",
                                color: "var(--tp-t-1)",
                              }}
                            />
                          </div>
                        )}
                        </div>
                        {lIdx === lessons.length - 1 &&
                          renderLessonDropLine(dayKey, lessons.length, "bottom")}
                      </div>
                    )
                  })}
                  </>
                )}
              </div>

              {/* Day footer */}
      <div
                className="shrink-0 flex items-center justify-center gap-1 p-2.5"
                style={{ borderTop: "1px solid var(--tp-b-1)" }}
              >
                <button
                  onClick={() => void createNewLesson(day)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                  title={t('calendar.actions.add')}
                  aria-label={t('calendar.actions.add')}
                >
                  <Plus className="w-4 h-4" />
                </button>
                {lessons.length > 0 && (
                <button
                  onClick={() => void handleDeleteAllForDate(day)}
                  disabled={isDeletingLessons}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--tp-t-3)] hover:bg-[rgba(239,68,68,0.12)] hover:text-[#f87171] disabled:cursor-not-allowed disabled:opacity-30"
                  title={isDeletingLessons ? t('calendar.actions.deleting') : t('calendar.tooltips.moveAllForDate', { count: lessons.length })}
                  aria-label={isDeletingLessons ? t('calendar.actions.deleting') : t('calendar.tooltips.moveAllForDate', { count: lessons.length })}
                  style={{
                    color: lessons.length > 0 ? "var(--tp-t-3)" : "var(--tp-t-4)",
                    background: "transparent",
                    border: "1px solid transparent",
                  }}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                )}
              </div>
            </div>
          );
        })}
        </div>

        {!weekHasLessons && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <div
              className="rounded-[var(--tp-radius-card)] px-4 py-3 text-center shadow-sm"
              style={{
                background: "color-mix(in srgb, var(--tp-bg-1) 92%, transparent)",
                border: "1px solid var(--tp-b-1)",
              }}
            >
              <p
                className="text-[13px] font-medium"
                style={{ color: "var(--tp-t-2)" }}
              >
                {t('calendar.placeholders.emptyWeek')}
              </p>
              <p
                className="mt-1 text-[13px]"
                style={{ color: "var(--tp-t-4)" }}
              >
                {t('calendar.placeholders.emptyWeekHint')}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
