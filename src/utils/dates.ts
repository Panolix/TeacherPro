/**
 * European date helpers used by the lesson metadata form.
 * Produces "DD/MM/YYYY" by default ("DD.MM.YYYY" for German) while storing
 * ISO strings; accepts /, . and - as input separators.
 */

const DATE_ONLY_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses an ISO string to a `Date`, treating plain `YYYY-MM-DD` values as
 * local calendar dates. `new Date("2026-12-13")` is parsed as UTC midnight,
 * which shows up as the previous day in negative UTC offsets; lessons store
 * full timestamps, but imported or hand-edited files may contain date-only
 * values.
 */
export function parseIsoToLocalDate(isoString?: string | null): Date | null {
  if (!isoString) return null;

  const trimmed = isoString.trim();
  if (!trimmed) return null;

  const dateOnly = trimmed.match(DATE_ONLY_ISO_RE);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const localNoon = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
      localNoon.getFullYear() !== year ||
      localNoon.getMonth() !== month - 1 ||
      localNoon.getDate() !== day
    ) {
      return null;
    }
    return localNoon;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatIsoToEuropeanDate(isoString?: string | null, separator = "/"): string {
  const date = parseIsoToLocalDate(isoString);
  if (!date) {
    return "";
  }

  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear());

  return `${day}${separator}${month}${separator}${year}`;
}

export function parseEuropeanDateToIso(value: string): string | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Reuse the same validation, but preserve the null/undefined distinction:
  // empty means "clear the date", invalid means "leave the previous date".
  const parsed = parseEuropeanDateToDate(trimmed);
  return parsed ? parsed.toISOString() : undefined;
}

export function parseEuropeanDateToDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }

  return parsed;
}
