import {
  useEffect,
  useRef,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format as formatDateFn,
  isSameDay,
  isSameMonth,
  isToday,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { de as deLocale } from "date-fns/locale";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { SubjectConfig } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { normalizeColorForPicker } from "../../utils/colors";
import { parseEuropeanDateToDate } from "../../utils/dates";

function handleOptionListKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'),
  );
  if (options.length === 0) return;
  event.preventDefault();
  const currentIndex = options.findIndex((option) => option === document.activeElement);
  let nextIndex: number;
  if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = options.length - 1;
  } else if (currentIndex === -1) {
    nextIndex = event.key === "ArrowDown" ? 0 : options.length - 1;
  } else if (event.key === "ArrowDown") {
    nextIndex = (currentIndex + 1) % options.length;
  } else {
    nextIndex = (currentIndex - 1 + options.length) % options.length;
  }
  options[nextIndex]?.focus();
}

interface LessonMetadataBarProps {
  language: "en" | "de";
  className: string;
  setClassName: (val: string) => void;
  period: string;
  setPeriod: (val: string) => void;
  room: string;
  setRoom: (val: string) => void;
  subject: string;
  setSubject: (val: string) => void;
  topic: string;
  setTopic: (val: string) => void;
  plannedForInput: string;
  setPlannedForInput: (val: string) => void;
  plannedCalendarMonth: Date;
  setPlannedCalendarMonth: Dispatch<SetStateAction<Date>>;
  plannedCalendarOpen: boolean;
  setPlannedCalendarOpen: Dispatch<SetStateAction<boolean>>;
  subjectDropdownOpen: boolean;
  setSubjectDropdownOpen: Dispatch<SetStateAction<boolean>>;
  subjects: SubjectConfig[];
  selectedSubjectConfig: SubjectConfig | undefined;
  selectedSubjectColor: string | null;
}

/** Top metadata header and topic input rendered at the top of the lesson sheet. */
export function LessonMetadataBar({
  language,
  className,
  setClassName,
  period,
  setPeriod,
  room,
  setRoom,
  subject,
  setSubject,
  topic,
  setTopic,
  plannedForInput,
  setPlannedForInput,
  plannedCalendarMonth,
  setPlannedCalendarMonth,
  plannedCalendarOpen,
  setPlannedCalendarOpen,
  subjectDropdownOpen,
  setSubjectDropdownOpen,
  subjects,
  selectedSubjectConfig,
  selectedSubjectColor,
}: LessonMetadataBarProps) {
  const { t } = useTranslation();
  const plannedCalendarRef = useRef<HTMLDivElement | null>(null);
  const calendarTriggerRef = useRef<HTMLButtonElement | null>(null);
  const subjectDropdownRef = useRef<HTMLDivElement | null>(null);
  const subjectTriggerRef = useRef<HTMLButtonElement | null>(null);
  const subjectListboxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!subjectDropdownOpen) return;
    const listbox = subjectListboxRef.current;
    if (!listbox) return;
    const target =
      listbox.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]') ??
      listbox.querySelector<HTMLButtonElement>('[role="option"]');
    target?.focus();
  }, [subjectDropdownOpen]);

  useEffect(() => {
    if (!plannedCalendarOpen && !subjectDropdownOpen) {
      return;
    }

    const closeOnOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (plannedCalendarOpen && !plannedCalendarRef.current?.contains(target)) {
        setPlannedCalendarOpen(false);
      }
      if (subjectDropdownOpen && !subjectDropdownRef.current?.contains(target)) {
        setSubjectDropdownOpen(false);
      }
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (subjectDropdownOpen) {
          setSubjectDropdownOpen(false);
          subjectTriggerRef.current?.focus();
        }
        if (plannedCalendarOpen) {
          setPlannedCalendarOpen(false);
          calendarTriggerRef.current?.focus();
        }
      }
    };

    window.addEventListener("mousedown", closeOnOutside);
    window.addEventListener("keydown", closeOnEscape, true);

    return () => {
      window.removeEventListener("mousedown", closeOnOutside);
      window.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [plannedCalendarOpen, subjectDropdownOpen, setPlannedCalendarOpen, setSubjectDropdownOpen]);

  const selectedPlannedDate = parseEuropeanDateToDate(plannedForInput);
  const plannedDateInvalid = Boolean(plannedForInput.trim()) && !selectedPlannedDate;
  const monthStart = startOfMonth(plannedCalendarMonth);
  const monthEnd = endOfMonth(monthStart);
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 1 });
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
  const calendarDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd });

  return (
    <>
      <div
        className="px-6 pt-4 pb-4 lesson-export-meta"
        style={{ borderBottom: "1px solid var(--tp-paper-line)", marginBottom: "20px" }}
      >
        <div className="flex flex-wrap justify-around gap-x-4 gap-y-4 items-start [&_input]:text-center [&_select]:text-center [&>div]:flex [&>div]:flex-col [&>div]:items-center [&>div]:text-center [&>div]:flex-1 [&>div]:min-w-0 [&>div]:max-w-[200px]">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] lesson-export-label"
              style={{ color: "var(--tp-paper-ink-3)" }}
            >
              {t("editor.meta.className")}
            </span>
            <input
              type="text"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              placeholder={t("editor.meta.egClass")}
              aria-label={t("editor.meta.className")}
              autoComplete="off"
              maxLength={40}
              className="tp-meta-input lesson-export-input w-full"
            />
            <span className="hidden lesson-export-value lesson-export-class-text">
              {className.trim() || t("editor.meta.notSet")}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] lesson-export-label"
              style={{ color: "var(--tp-paper-ink-3)" }}
            >
              {t("editor.meta.period")}
            </span>
            <input
              type="text"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              placeholder={t("editor.meta.egPeriod")}
              aria-label={t("editor.meta.period")}
              autoComplete="off"
              maxLength={40}
              className="tp-meta-input lesson-export-input w-full"
            />
            <span className="hidden lesson-export-value lesson-export-period-text">
              {period.trim() || t("editor.meta.notSet")}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] lesson-export-label"
              style={{ color: "var(--tp-paper-ink-3)" }}
            >
              {t("editor.meta.room")}
            </span>
            <input
              type="text"
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              placeholder={t("editor.meta.egRoom")}
              aria-label={t("editor.meta.room")}
              autoComplete="off"
              maxLength={40}
              className="tp-meta-input lesson-export-input w-full"
            />
            <span className="hidden lesson-export-value lesson-export-room-text">
              {room.trim() || t("editor.meta.notSet")}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] lesson-export-label"
              style={{ color: "var(--tp-paper-ink-3)" }}
            >
              {t("editor.meta.plannedFor")}
            </span>
            <div className="flex flex-col items-center gap-0.5 w-full">
              <div className="flex items-center justify-center gap-1.5 w-full">
                <input
                  type="text"
                  inputMode="numeric"
                  value={plannedForInput}
                  onChange={(event) => setPlannedForInput(event.target.value)}
                  placeholder={t("editor.meta.dateFormat")}
                  aria-label={t("editor.meta.plannedFor")}
                  aria-invalid={plannedDateInvalid || undefined}
                  title={plannedDateInvalid ? t("editor.meta.invalidDate", { format: t("editor.meta.dateFormat") }) : undefined}
                  autoComplete="off"
                  className={`tp-meta-input lesson-export-input lesson-export-planned-input flex-1 min-w-0 text-center ${
                    plannedDateInvalid ? "is-invalid" : ""
                  }`}
                />
                <div className="relative lesson-export-calendar-trigger print:hidden" ref={plannedCalendarRef}>
                <button
                  ref={calendarTriggerRef}
                  type="button"
                  onClick={() => {
                    setSubjectDropdownOpen(false);
                    if (!plannedCalendarOpen) {
                      setPlannedCalendarMonth(selectedPlannedDate || new Date());
                    }
                    setPlannedCalendarOpen((previous) => !previous);
                  }}
                  aria-haspopup="dialog"
                  aria-expanded={plannedCalendarOpen}
                  aria-label={t("editor.pdf.pickPlannedDate")}
                  className="h-7 w-7 inline-flex items-center justify-center rounded cursor-pointer print:hidden"
                  style={{ color: "var(--tp-paper-ink-3)", border: "1px solid var(--tp-paper-line)" }}
                  title={t("editor.pdf.pickPlannedDate")}
                >
                  <CalendarDays className="w-4 h-4" />
                </button>

                {plannedCalendarOpen && (
                  <div
                    role="dialog"
                    aria-label={t("editor.pdf.pickPlannedDate")}
                    className="absolute top-full mt-2 right-0 z-[var(--tp-z-popover)] w-[252px] rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] p-3.5 shadow-2xl print:hidden lesson-export-calendar-popover"
                  >
                    <div className="mb-2.5 flex items-center justify-between">
                      <span
                        className="text-sm font-semibold tracking-[-0.01em]"
                        style={{ color: "var(--tp-t-1)" }}
                      >
                        {formatDateFn(plannedCalendarMonth, "MMM yyyy", { locale: language === "de" ? deLocale : undefined })}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPlannedCalendarMonth((prev) => subMonths(prev, 1))}
                          aria-label={t("calendar.navigation.previousMonth")}
                          title={t("calendar.navigation.previousMonth")}
                          className="tp-mini-cal-nav h-7 w-7 inline-flex items-center justify-center rounded"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlannedCalendarMonth((prev) => addMonths(prev, 1))}
                          aria-label={t("calendar.navigation.nextMonth")}
                          title={t("calendar.navigation.nextMonth")}
                          className="tp-mini-cal-nav h-7 w-7 inline-flex items-center justify-center rounded"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="mb-1.5 grid grid-cols-7 gap-[3px] text-center">
                      {Array.from({ length: 7 }, (_, i) => t(`calendar.dayHeader${i}`)).map((day) => (
                        <span
                          key={day}
                          className="text-[11px] font-semibold uppercase tracking-[0.04em] py-1"
                          style={{ color: "var(--tp-t-4)" }}
                        >
                          {day}
                        </span>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-[3px] text-[12.5px]">
                      {calendarDays.map((day) => {
                        const inCurrentMonth = isSameMonth(day, monthStart);
                        const isSelected = !!selectedPlannedDate && isSameDay(day, selectedPlannedDate);
                        const isCurrentDay = isToday(day);

                        return (
                          <button
                            key={day.toISOString()}
                            type="button"
                            aria-current={isCurrentDay ? "date" : undefined}
                            onClick={() => {
                              setPlannedForInput(formatDateFn(day, language === "de" ? "dd.MM.yyyy" : "dd/MM/yyyy"));
                              setPlannedCalendarOpen(false);
                              calendarTriggerRef.current?.focus();
                            }}
                            className={`box-border inline-flex aspect-square items-center justify-center rounded-[var(--tp-radius-control)] border tabular-nums cursor-pointer ${
                              isSelected ? "" : "hover:bg-[var(--tp-bg-4)]"
                            }`}
                            style={{
                              color: isSelected
                                ? "var(--tp-accent)"
                                : inCurrentMonth
                                  ? "var(--tp-t-1)"
                                  : "var(--tp-t-4)",
                              borderColor: isSelected
                                ? "var(--tp-accent)"
                                : isCurrentDay
                                  ? "var(--tp-b-1)"
                                  : "transparent",
                              backgroundColor: isSelected ? "var(--tp-accent-tint)" : "transparent",
                              fontWeight: isSelected ? 600 : 400,
                            }}
                          >
                            {formatDateFn(day, "d")}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <span className="hidden lesson-export-value lesson-export-planned-text">
                {plannedForInput.trim() || t("editor.meta.notSet")}
              </span>
              </div>
              {plannedDateInvalid && (
                <span
                  role="alert"
                  className="text-[11px] font-medium leading-tight text-[#dc2626] print:hidden"
                >
                  {t("editor.meta.invalidDate", { format: t("editor.meta.dateFormat") })}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-0.5 min-w-0">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.06em] lesson-export-label"
              style={{ color: "var(--tp-paper-ink-3)" }}
            >
              {t("editor.meta.subject")}
            </span>
            {subjects.length > 0 ? (
              <div
                className="relative flex items-center justify-center lesson-export-subject-picker w-full"
                ref={subjectDropdownRef}
              >
                <button
                  ref={subjectTriggerRef}
                  type="button"
                  onClick={() => {
                    setPlannedCalendarOpen(false);
                    setSubjectDropdownOpen((previous) => !previous);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={subjectDropdownOpen}
                  aria-label={t("editor.meta.subject")}
                  className="tp-meta-input lesson-export-input flex items-center justify-center gap-1.5 w-full min-w-0 cursor-pointer"
                  style={!subject.trim() ? { color: "var(--tp-paper-ink-3)" } : undefined}
                >
                  <span className="inline-flex items-center justify-center gap-1.5 min-w-0">
                    {selectedSubjectColor && (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
                        style={{ backgroundColor: selectedSubjectColor }}
                      />
                    )}
                    <span className="truncate">
                      {subject.trim()
                        ? (selectedSubjectConfig?.name ?? subject)
                        : t("editor.meta.none")}
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 opacity-60 transition-transform ${
                      subjectDropdownOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {subjectDropdownOpen && (
                  <div
                    ref={subjectListboxRef}
                    role="listbox"
                    aria-label={t("editor.meta.subject")}
                    onKeyDown={(event) => {
                      if (event.key === "Tab") {
                        setSubjectDropdownOpen(false);
                        return;
                      }
                      handleOptionListKeyDown(event);
                    }}
                    className="absolute top-full mt-2 left-1/2 -translate-x-1/2 z-[var(--tp-z-popover)] min-w-[180px] max-w-[240px] max-h-[240px] overflow-y-auto rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] p-1 shadow-2xl print:hidden text-left text-[var(--tp-t-1)]"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={!subject.trim()}
                      onClick={() => {
                        setSubject("");
                        setSubjectDropdownOpen(false);
                        subjectTriggerRef.current?.focus();
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] ${
                        !subject.trim()
                          ? "bg-[var(--tp-accent-tint)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_23%,transparent)] text-[var(--tp-accent)] font-medium"
                          : "text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)]"
                      }`}
                    >
                      <span className="truncate">{t("editor.meta.none")}</span>
                      {!subject.trim() && (
                        <Check className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
                      )}
                    </button>

                    {subjects.map((s) => {
                      const dotColor = normalizeColorForPicker(s.color, "#9ca3af");
                      const isSelected =
                        selectedSubjectConfig?.name === s.name || subject === s.name;
                      return (
                        <button
                          key={s.name}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            setSubject(s.name);
                            setSubjectDropdownOpen(false);
                            subjectTriggerRef.current?.focus();
                          }}
                          className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[12.5px] ${
                            isSelected
                              ? "bg-[var(--tp-accent-tint)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_23%,transparent)] text-[var(--tp-accent)] font-medium"
                              : "text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/15"
                              style={{ backgroundColor: dotColor }}
                            />
                            <span className="truncate">{s.name}</span>
                          </span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={t("editor.meta.egMathematics")}
                aria-label={t("editor.meta.subject")}
                autoComplete="off"
                className="tp-meta-input lesson-export-input w-full"
              />
            )}
            <span className="hidden lesson-export-value lesson-export-subject-text">
              <span className="lesson-export-subject-dot-print h-2.5 w-2.5 rounded-full border border-black/10" />
              <span className="lesson-export-subject-name-print">{subject.trim() || t("editor.meta.notSet")}</span>
            </span>
          </div>
        </div>
      </div>

      <div
        className={`lesson-export-topic px-6 flex items-baseline gap-1.5 ${topic.trim() ? "" : "is-empty"}`}
        style={{ marginBottom: "6px" }}
      >
        <span
          className="shrink-0 text-[13pt] font-bold tp-topic-label"
          style={{ color: "var(--tp-paper-ink)" }}
        >
          {t("editor.meta.topic")}:
        </span>
        <input
          id="lesson-topic-input"
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          aria-label={t("editor.meta.topic")}
          autoComplete="off"
          maxLength={120}
          className="tp-topic-input lesson-export-input flex-1 min-w-0"
        />
        <span className="hidden lesson-export-value lesson-export-topic-text min-w-0 break-words">
          {topic.trim() || t("editor.meta.notSet")}
        </span>
      </div>
    </>
  );
}
