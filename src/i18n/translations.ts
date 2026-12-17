import en from "./en";
import de from "./de";

export type { Language } from "./types";

const translations: Record<string, typeof en> = { en, de };

export function getTranslation(lang: string): typeof en {
  return Object.prototype.hasOwnProperty.call(translations, lang)
    ? translations[lang]
    : en;
}

export function t(lang: string, key: string, params?: Record<string, string | number>): string {
  const dict = getTranslation(lang);
  const value = resolveKey(dict, key);
  if (value === undefined || value === null) {
    return key;
  }
  let result = String(value);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      // split/join avoids String.replace replacement-pattern expansion
      // ($&, $1, $', $$) in user-provided values such as error messages.
      result = result.split(`{{${k}}}`).join(String(v));
    }
  }
  return result;
}

function resolveKey(obj: Record<string, unknown>, key: string): unknown {
  const parts = key.split(".");
  let current: unknown = obj;
  for (const part of parts) {
    if (current === undefined || current === null || typeof current !== "object") {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export { en, de };
