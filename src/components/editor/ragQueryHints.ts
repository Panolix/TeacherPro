import type { SubjectDbInfo } from "../../store";
import type { LoreBridgeBook } from "./loreBridge";

export interface RagQueryHints {
  /** Search query with grade phrases stripped so BM25 stays focused on content. */
  cleanedQuery: string;
  /** Numeric grade extracted from prompt first, falling back to lesson className. */
  grade: number | null;
  /** Whether the grade came from the user's message rather than lesson metadata. */
  gradeFromQuery: boolean;
  /** Matched subject label (case-preserved from available DB/books or lesson). */
  matchedLocalSubject: string | null;
  matchedLoreSubject: string | null;
}

// Match explicit German/English grade phrases like "Klasse 8", "Kl. 8a",
// "Jahrgang 10", "Jg. 9", "Class 8", "Grade 7", "8. Klasse".
const EXPLICIT_GRADE_PATTERNS: RegExp[] = [
  /\b(?:klasse|kl\.?|jahrgang(?:sstufe)?|jg\.?|class|grade|gr\.?)\s*(\d{1,2})[a-z]?\b/gi,
  /\b(\d{1,2})\.?\s*(?:klasse|jahrgang)\b/gi,
];

function validGrade(raw: number): number | null {
  return Number.isInteger(raw) && raw >= 1 && raw <= 13 ? raw : null;
}

/** Extract grade from a lesson class field such as `"8a"`, `"Klasse 10b"`, `"9-10"`. */
export function parseGradeFromClassName(className: string | null | undefined): number | null {
  if (!className) return null;
  const match = className.match(/\b(\d{1,2})\b|(\d{1,2})[a-zA-Z]/);
  const numStr = match?.[1] ?? match?.[2];
  if (!numStr) return null;
  return validGrade(Number(numStr));
}

/** Extract an explicit grade phrase from free-form chat text and return the cleaned query. */
export function extractGradeFromQuery(query: string): {
  grade: number | null;
  cleanedQuery: string;
} {
  let found: number | null = null;
  let cleaned = query;

  for (const pattern of EXPLICIT_GRADE_PATTERNS) {
    pattern.lastIndex = 0;
    cleaned = cleaned.replace(pattern, (match, numStr: string) => {
      const parsed = validGrade(Number(numStr));
      if (parsed !== null && found === null) {
        found = parsed;
        return " ";
      }
      return match;
    });
  }

  cleaned = cleaned
    .replace(/\(\s*\)/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, "")
    .trim();

  // Never send an empty query if the user literally typed only "Klasse 8".
  return {
    grade: found,
    cleanedQuery: cleaned || query.trim(),
  };
}

function normalizeSubject(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u");
}

function findMatchingSubject(
  candidates: string[],
  queryNorm: string,
  lessonSubject: string,
): string | null {
  const unique = Array.from(new Set(candidates.filter((s) => s.trim().length > 0)));
  if (unique.length === 0) return null;

  // 1. Prefer a subject explicitly mentioned in the user's message.
  const fromQuery = unique.find((subj) => {
    const norm = normalizeSubject(subj);
    if (norm.length < 3) return false;
    return new RegExp(`\\b${norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(queryNorm);
  });
  if (fromQuery) return fromQuery;

  // 2. Otherwise match the open lesson's subject (exact or prefix/contains).
  const lessonNorm = normalizeSubject(lessonSubject);
  if (lessonNorm) {
    const exact = unique.find((s) => normalizeSubject(s) === lessonNorm);
    if (exact) return exact;
    const partial = unique.find((s) => {
      const n = normalizeSubject(s);
      return n.length >= 3 && (lessonNorm.includes(n) || n.includes(lessonNorm));
    });
    if (partial) return partial;
  }

  return null;
}

/**
 * Derive structured retrieval hints from the user's chat prompt plus the open
 * lesson's metadata so Auto-Scope works seamlessly for both Local DB and Lore.
 */
export function deriveRagQueryHints(params: {
  query: string;
  lessonSubject: string;
  lessonClassName: string;
  localDatabases: SubjectDbInfo[];
  loreBooks: LoreBridgeBook[];
}): RagQueryHints {
  const { grade: qGrade, cleanedQuery } = extractGradeFromQuery(params.query);
  const lessonGrade = parseGradeFromClassName(params.lessonClassName);
  const queryNorm = normalizeSubject(params.query);

  const localSubjects = (params.localDatabases ?? []).map((db) => db.subject);
  const loreSubjects = (params.loreBooks ?? [])
    .map((book) => book.subject)
    .filter((s): s is string => Boolean(s && s.trim()));

  return {
    cleanedQuery,
    grade: qGrade ?? lessonGrade,
    gradeFromQuery: qGrade !== null,
    matchedLocalSubject: findMatchingSubject(localSubjects, queryNorm, params.lessonSubject),
    matchedLoreSubject: findMatchingSubject(loreSubjects, queryNorm, params.lessonSubject),
  };
}

/** Match a Local DB grade folder name (e.g., `"Klasse 8"`, `"8"`, `"7-8"`) against a numeric grade. */
export function matchLocalGradeFolder(
  db: SubjectDbInfo | undefined,
  grade: number | null,
): string | null {
  if (!db || grade === null) return null;
  for (const entry of db.grades) {
    const range = entry.name.match(/(\d{1,2})\s*[-–—]\s*(\d{1,2})/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (grade >= Math.min(start, end) && grade <= Math.max(start, end)) {
        return entry.name;
      }
    }
    const single = entry.name.match(/\b(\d{1,2})\b/);
    if (single && Number(single[1]) === grade) {
      return entry.name;
    }
  }
  return null;
}
