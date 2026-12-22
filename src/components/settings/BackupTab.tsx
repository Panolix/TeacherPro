import { useTranslation } from "../../i18n/useTranslation";
import { Section } from "./SettingsPrimitives";

export function BackupTab() {
  const { t } = useTranslation();

  return (
    <Section title={t("settings.backup.vaultBackup")}>
      <p className="text-[13px]" style={{ color: "var(--tp-t-3)" }}>
        {t("settings.backup.descriptionBefore")}{" "}
        <code
          style={{
            background: "var(--tp-bg-3)",
            padding: "2px 6px",
            borderRadius: 4,
            fontSize: 12,
          }}
        >
          .teacherpro/ui-settings.backup.json
        </code>
        . {t("settings.backup.descriptionAfter")}
      </p>
    </Section>
  );
}
