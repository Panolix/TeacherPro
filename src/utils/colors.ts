import type { AccentColor } from "../store/types";

export interface AccentOption {
  value: AccentColor;
  label: string;
  labelKey: string;
  color: string;
}

export const ACCENT_OPTIONS: AccentOption[] = [
  { value: "blue", label: "Blue", labelKey: "settings.accentLabels.blue", color: "#2d86a5" },
  { value: "emerald", label: "Emerald", labelKey: "settings.accentLabels.emerald", color: "#059669" },
  { value: "indigo", label: "Indigo", labelKey: "settings.accentLabels.indigo", color: "#3b82f6" },
  { value: "violet", label: "Violet", labelKey: "settings.accentLabels.violet", color: "#a855f7" },
  { value: "amber", label: "Amber", labelKey: "settings.accentLabels.amber", color: "#d97706" },
  { value: "rose", label: "Rose", labelKey: "settings.accentLabels.rose", color: "#e11d48" },
];

export const ACCENT_COLORS: Record<AccentColor, string> = ACCENT_OPTIONS.reduce(
  (acc, option) => {
    acc[option.value] = option.color;
    return acc;
  },
  {} as Record<AccentColor, string>,
);

/**
 * Normalizes 3-digit or 6-digit hex color strings to 6-digit lowercase hex.
 */
export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  const shortHex = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }

  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return fallback;
}

export function resolveAccentColor(accentValue: string): string {
  if (Object.prototype.hasOwnProperty.call(ACCENT_COLORS, accentValue)) {
    return ACCENT_COLORS[accentValue as AccentColor];
  }

  return normalizeHexColor(accentValue, ACCENT_COLORS.blue);
}

/**
 * Normalizes arbitrary CSS color values (hex, short hex, rgb/rgba) into a
 * 6-digit lowercase hex string suitable for `<input type="color">`.
 */
export function normalizeColorForPicker(colorValue: unknown, fallback: string): string {
  if (typeof colorValue !== "string") {
    return fallback;
  }

  const hex = normalizeHexColor(colorValue, "");
  if (hex) {
    return hex;
  }

  const trimmed = colorValue.trim();
  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[0-9.]+)?\s*\)$/i,
  );
  if (rgbMatch) {
    const rgb = rgbMatch
      .slice(1, 4)
      .map((chunk) => Math.max(0, Math.min(255, Number(chunk))));
    return `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  }

  return fallback;
}
