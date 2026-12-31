import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, FolderOpen, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { getLoreBridgeStatus, type LoreBridgeStatus } from "../editor/loreBridge";
import { FormRow, Section, ToggleRow } from "./SettingsPrimitives";

interface AiLoreBridgeSectionProps {
  loreBridgeEnabled: boolean;
  setLoreBridgeEnabled: (value: boolean) => void;
  loreBridgeVaultDir: string | null;
  setLoreBridgeVaultDir: (dir: string | null) => void;
  loreBridgeBinaryPath: string | null;
  setLoreBridgeBinaryPath: (path: string | null) => void;
  loreBridgeHybrid: boolean;
  setLoreBridgeHybrid: (value: boolean) => void;
  loreBridgeIncludeSolutions: boolean;
  setLoreBridgeIncludeSolutions: (value: boolean) => void;
}

export function AiLoreBridgeSection({
  loreBridgeEnabled,
  setLoreBridgeEnabled,
  loreBridgeVaultDir,
  setLoreBridgeVaultDir,
  loreBridgeBinaryPath,
  setLoreBridgeBinaryPath,
  loreBridgeHybrid,
  setLoreBridgeHybrid,
  loreBridgeIncludeSolutions,
  setLoreBridgeIncludeSolutions,
}: AiLoreBridgeSectionProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<LoreBridgeStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [vaultDraft, setVaultDraft] = useState(loreBridgeVaultDir ?? "");
  const [binaryDraft, setBinaryDraft] = useState(loreBridgeBinaryPath ?? "");
  const statusRequestIdRef = useRef(0);

  // Reflect external setting changes (Browse, Clear, other settings surfaces).
  useEffect(() => {
    setVaultDraft(loreBridgeVaultDir ?? "");
  }, [loreBridgeVaultDir]);
  useEffect(() => {
    setBinaryDraft(loreBridgeBinaryPath ?? "");
  }, [loreBridgeBinaryPath]);

  useEffect(() => {
    return () => {
      // Invalidate any in-flight status probe when the section unmounts.
      statusRequestIdRef.current += 1;
    };
  }, []);

  const checkStatus = useCallback(
    async (opts?: { loreBin?: string | null; vaultDir?: string | null }) => {
      const requestId = ++statusRequestIdRef.current;
      setChecking(true);
      try {
        const result = await getLoreBridgeStatus({
          loreBin: opts?.loreBin !== undefined ? opts.loreBin : loreBridgeBinaryPath,
          vaultDir: opts?.vaultDir !== undefined ? opts.vaultDir : loreBridgeVaultDir,
        });
        if (requestId !== statusRequestIdRef.current) return;
        setStatus(result);
      } catch (error) {
        if (requestId !== statusRequestIdRef.current) return;
        setStatus({
          available: false,
          binaryPath: null,
          version: null,
          vaultValid: false,
          vaultPath: null,
          bookCount: null,
          error: String(error),
        });
      } finally {
        if (requestId === statusRequestIdRef.current) {
          setChecking(false);
        }
      }
    },
    [loreBridgeBinaryPath, loreBridgeVaultDir],
  );

  // Debounce probes so committing a path does not spawn a CLI process per keystroke.
  useEffect(() => {
    if (!loreBridgeEnabled) return;
    const timer = window.setTimeout(() => {
      void checkStatus();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [loreBridgeEnabled, loreBridgeBinaryPath, loreBridgeVaultDir, checkStatus]);

  const commitVaultDraft = () => {
    const next = vaultDraft.trim() || null;
    if (next !== (loreBridgeVaultDir ?? null)) {
      setLoreBridgeVaultDir(next);
    } else if (vaultDraft !== (loreBridgeVaultDir ?? "")) {
      setVaultDraft(loreBridgeVaultDir ?? "");
    }
  };

  const commitBinaryDraft = () => {
    const next = binaryDraft.trim() || null;
    if (next !== (loreBridgeBinaryPath ?? null)) {
      setLoreBridgeBinaryPath(next);
    } else if (binaryDraft !== (loreBridgeBinaryPath ?? "")) {
      setBinaryDraft(loreBridgeBinaryPath ?? "");
    }
  };

  const pickVaultFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: t("settings.ai.lore.pickVaultTitle"),
      });
      if (typeof selected === "string" && selected.trim()) {
        setVaultDraft(selected);
        setLoreBridgeVaultDir(selected);
      }
    } catch (error) {
      console.error("Failed to pick Lore vault folder:", error);
    }
  };

  const pickBinary = async () => {
    try {
      const selected = await open({
        directory: false,
        multiple: false,
        title: t("settings.ai.lore.pickBinaryTitle"),
      });
      if (typeof selected === "string" && selected.trim()) {
        setBinaryDraft(selected);
        setLoreBridgeBinaryPath(selected);
      }
    } catch (error) {
      console.error("Failed to pick Lore binary:", error);
    }
  };

  const isConnected = Boolean(status?.available && status?.vaultValid);

  return (
    <Section title={t("settings.ai.lore.title")}>
      <ToggleRow
        label={t("settings.ai.lore.enable")}
        desc={t("settings.ai.lore.enableDesc")}
        value={loreBridgeEnabled}
        onChange={setLoreBridgeEnabled}
      />

      {loreBridgeEnabled && (
        <div className="mt-3 space-y-3">
          <div
            className="rounded-[var(--tp-radius-card)] border px-3 py-2.5 flex items-start gap-2.5"
            style={{
              borderColor: isConnected
                ? "rgba(34,197,94,0.35)"
                : status?.error
                  ? "rgba(245,158,11,0.35)"
                  : "var(--tp-b-2)",
              background: isConnected
                ? "rgba(34,197,94,0.08)"
                : status?.error
                  ? "rgba(245,158,11,0.08)"
                  : "var(--tp-bg-2)",
            }}
          >
            {isConnected ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
            ) : (
              <TriangleAlert
                className="w-4 h-4 shrink-0 mt-0.5"
                style={{ color: status?.error ? "#fbbf24" : "var(--tp-t-3)" }}
              />
            )}
            <div className="min-w-0 flex-1 text-[13px] leading-relaxed">
              {checking ? (
                <span style={{ color: "var(--tp-t-3)" }}>
                  {t("settings.ai.lore.checking")}
                </span>
              ) : isConnected ? (
                <>
                  <div className="font-medium text-emerald-300">
                    {t("settings.ai.lore.connected", {
                      version: status?.version ?? "Lore",
                      count: status?.bookCount ?? 0,
                    })}
                  </div>
                  {status?.binaryPath && (
                    <div
                      className="truncate font-mono text-[13px] mt-0.5"
                      style={{ color: "var(--tp-t-3)" }}
                      title={status.binaryPath}
                    >
                      {status.binaryPath}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="font-medium" style={{ color: "var(--tp-t-1)" }}>
                    {!status?.available
                      ? t("settings.ai.lore.cliMissing")
                      : !loreBridgeVaultDir
                        ? t("settings.ai.lore.noVaultSelected")
                        : t("settings.ai.lore.vaultInvalid")}
                  </div>
                  {status?.error && (
                    <div className="mt-0.5 text-[13px]" style={{ color: "var(--tp-t-3)" }}>
                      {status.error}
                    </div>
                  )}
                </>
              )}
            </div>
            <button
              type="button"
              disabled={checking}
              onClick={() => {
                commitVaultDraft();
                commitBinaryDraft();
                void checkStatus({
                  loreBin: binaryDraft.trim() || null,
                  vaultDir: vaultDraft.trim() || null,
                });
              }}
              className="tp-btn shrink-0 inline-flex items-center gap-1.5"
              title={t("settings.ai.lore.testConnection")}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
              <span>{t("settings.ai.lore.testConnection")}</span>
            </button>
          </div>

          <FormRow
            label={t("settings.ai.lore.vaultDir")}
            hint={t("settings.ai.lore.vaultDirHint")}
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                className="tp-input flex-1 min-w-0 font-mono text-[13px]"
                value={vaultDraft}
                placeholder={t("settings.ai.lore.vaultDirPlaceholder")}
                onChange={(e) => setVaultDraft(e.target.value)}
                onBlur={commitVaultDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitVaultDraft();
                  }
                }}
              />
              {vaultDraft && (
                <button
                  type="button"
                  onClick={() => {
                    setVaultDraft("");
                    setLoreBridgeVaultDir(null);
                  }}
                  className="tp-btn px-2"
                  title={t("common.clear")}
                  aria-label={t("common.clear")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void pickVaultFolder()}
                className="tp-btn shrink-0 inline-flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{t("settings.ai.lore.browse")}</span>
              </button>
            </div>
          </FormRow>

          <FormRow
            label={t("settings.ai.lore.binaryPath")}
            hint={t("settings.ai.lore.binaryPathHint")}
          >
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                className="tp-input flex-1 min-w-0 font-mono text-[13px]"
                value={binaryDraft}
                placeholder={
                  status?.binaryPath ?? t("settings.ai.lore.binaryPathPlaceholder")
                }
                onChange={(e) => setBinaryDraft(e.target.value)}
                onBlur={commitBinaryDraft}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitBinaryDraft();
                  }
                }}
              />
              {binaryDraft && (
                <button
                  type="button"
                  onClick={() => {
                    setBinaryDraft("");
                    setLoreBridgeBinaryPath(null);
                  }}
                  className="tp-btn px-2"
                  title={t("common.clear")}
                  aria-label={t("common.clear")}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void pickBinary()}
                className="tp-btn shrink-0 inline-flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{t("settings.ai.lore.browse")}</span>
              </button>
            </div>
          </FormRow>

          <ToggleRow
            label={t("settings.ai.lore.includeSolutions")}
            desc={t("settings.ai.lore.includeSolutionsDesc")}
            value={loreBridgeIncludeSolutions}
            onChange={setLoreBridgeIncludeSolutions}
          />
          <ToggleRow
            label={t("settings.ai.lore.hybridSearch")}
            desc={t("settings.ai.lore.hybridSearchDesc")}
            value={loreBridgeHybrid}
            onChange={setLoreBridgeHybrid}
          />
        </div>
      )}
    </Section>
  );
}
