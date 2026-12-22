import { Plus, X } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import type { SubjectConfig } from "../../store";
import { FormRow, NumberInput, Section } from "./SettingsPrimitives";

interface LessonsTabProps {
  defaultLessonTableBodyRows: number;
  setDefaultLessonTableBodyRows: (rows: number) => void;
  subjects: SubjectConfig[];
  setSubjects: (subjects: SubjectConfig[]) => void;
}

export function LessonsTab({
  defaultLessonTableBodyRows,
  setDefaultLessonTableBodyRows,
  subjects,
  setSubjects,
}: LessonsTabProps) {
  const { t } = useTranslation();

  return (
    <>
      <Section title={t("settings.lessons.defaultLessonSettings")}>
        <FormRow label={t("settings.lessons.defaultTableRows")}>
          <NumberInput
            value={defaultLessonTableBodyRows}
            min={1}
            max={12}
            onChange={setDefaultLessonTableBodyRows}
          />
        </FormRow>
      </Section>

      <Section title={t("settings.lessons.subjects")}>
        {subjects.length === 0 && (
          <p className="text-[12px] mb-2" style={{ color: "var(--tp-t-3)" }}>
            {t("settings.lessons.subjectsHint")}
          </p>
        )}
        <div className="flex flex-col gap-2">
          {subjects.map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="color"
                value={s.color}
                onChange={(e) => {
                  const next = subjects.map((x, i) =>
                    i === idx ? { ...x, color: e.target.value } : x,
                  );
                  setSubjects(next);
                }}
                className="h-8 w-9 cursor-pointer rounded border border-[var(--tp-b-1)] bg-transparent p-0.5 shrink-0"
              />
              <input
                type="text"
                className="tp-input flex-1"
                placeholder={t("settings.lessons.egMathematics")}
                value={s.name}
                onChange={(e) => {
                  const next = subjects.map((x, i) =>
                    i === idx ? { ...x, name: e.target.value } : x,
                  );
                  setSubjects(next);
                }}
              />
              <button
                onClick={() => setSubjects(subjects.filter((_, i) => i !== idx))}
                className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-[var(--tp-bg-4)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
        {subjects.length < 4 && (
          <button
            onClick={() => setSubjects([...subjects, { name: "", color: "#6366f1" }])}
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors hover:brightness-125"
            style={{
              background: "var(--tp-bg-3)",
              border: "1px solid var(--tp-b-2)",
              color: "var(--tp-t-2)",
            }}
          >
            <Plus className="w-3.5 h-3.5" /> {t("settings.lessons.addSubject")}
          </button>
        )}
      </Section>
    </>
  );
}
