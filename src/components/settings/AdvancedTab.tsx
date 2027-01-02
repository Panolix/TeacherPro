import { useTranslation } from "../../i18n/useTranslation";
import { Section } from "./SettingsPrimitives";
import Select from "../Select";

interface AdvancedTabProps {
  trashAutoClearDays: number | null;
  setTrashAutoClearDays: (days: number | null) => void;
}

export function AdvancedTab({
  trashAutoClearDays,
  setTrashAutoClearDays,
}: AdvancedTabProps) {
  const { t } = useTranslation();

  return (
    <Section title={t("settings.advanced.trash")}>
      <div className="tp-form-row">
        <label className="tp-form-label">{t("settings.advanced.autoClearTrash")}</label>
        <div className="flex items-center gap-3">
          <Select
            value={trashAutoClearDays === null ? "never" : String(trashAutoClearDays)}
            onChange={(val) => {
              setTrashAutoClearDays(val === "never" ? null : parseInt(val, 10));
            }}
            aria-label={t("settings.advanced.autoClearTrash")}
          >
            <option value="never">{t("settings.advanced.trashOptions.never")}</option>
            <option value="7">{t("settings.advanced.trashOptions.after7")}</option>
            <option value="14">{t("settings.advanced.trashOptions.after14")}</option>
            <option value="30">{t("settings.advanced.trashOptions.after30")}</option>
            <option value="90">{t("settings.advanced.trashOptions.after90")}</option>
          </Select>
        </div>
        <span className="tp-form-hint">
          {t("settings.advanced.autoClearTrashHint")}
        </span>
      </div>
    </Section>
  );
}
