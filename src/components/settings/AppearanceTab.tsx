import { useTranslation } from "../../i18n/useTranslation";
import { ACCENT_OPTIONS } from "../../utils/colors";
import type { AccentColor } from "../../store";
import { Section, ToggleRow } from "./SettingsPrimitives";

interface AppearanceTabProps {
  language: "en" | "de";
  setLanguage: (lang: "en" | "de") => void;
  accentColor: AccentColor;
  setAccentColor: (color: AccentColor) => void;
  showActionButtonLabels: boolean;
  setShowActionButtonLabels: (value: boolean) => void;
}

export function AppearanceTab({
  language,
  setLanguage,
  accentColor,
  setAccentColor,
  showActionButtonLabels,
  setShowActionButtonLabels,
}: AppearanceTabProps) {
  const { t } = useTranslation();

  return (
    <>
      <Section title={t("settings.appearance.language")}>
        <div className="flex gap-2">
          <button
            onClick={() => setLanguage("en")}
            className={`tp-action-btn px-3 py-1.5 rounded-md text-[13px] font-medium ${language === "en" ? "ring-2 ring-[var(--tp-accent)]" : ""}`}
            title={t("languages.en")}
          >
            {t("languages.en")}
          </button>
          <button
            onClick={() => setLanguage("de")}
            className={`tp-action-btn px-3 py-1.5 rounded-md text-[13px] font-medium ${language === "de" ? "ring-2 ring-[var(--tp-accent)]" : ""}`}
            title={t("languages.de")}
          >
            {t("languages.de")}
          </button>
        </div>
      </Section>

      <Section title={t("settings.appearance.accentColor")}>
        <div className="tp-color-group">
          {ACCENT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setAccentColor(opt.value)}
              title={t(opt.labelKey)}
              className={`tp-color-option ${accentColor === opt.value ? "active" : ""}`}
              style={{ background: opt.color }}
            />
          ))}
          <input
            type="color"
            value={accentColor.startsWith("#") ? accentColor : "#38aee6"}
            onChange={(e) => setAccentColor(e.target.value.toLowerCase())}
            className="tp-color-custom"
            title={t("settings.appearance.customColor")}
          />
        </div>
      </Section>

      <Section title={t("settings.appearance.editorPreferences")}>
        <ToggleRow
          label={t("settings.appearance.showActionButtonLabels")}
          desc={t("settings.appearance.showActionButtonLabelsDesc")}
          value={showActionButtonLabels}
          onChange={setShowActionButtonLabels}
        />
      </Section>
    </>
  );
}
