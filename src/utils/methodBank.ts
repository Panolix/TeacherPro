export type MethodBankType = "phase" | "socialForm" | "method";

export interface MethodBankItem {
  id: string;
  type: MethodBankType;
  title: string;
  summary: string;
  description: string;
  duration: string;
}

export interface MethodDropPayload {
  id: string;
  type: MethodBankType;
  title: string;
  summary: string;
  duration: string;
}

export const METHOD_TYPE_ORDER: Record<MethodBankType, number> = {
  phase: 0,
  method: 1,
  socialForm: 2,
};

/** Filter buttons and unfiltered list share the lesson-table column order. */
export const METHOD_BANK_FILTER_TYPES: MethodBankType[] = ["phase", "method", "socialForm"];

export const METHOD_TYPE_ACCENT: Record<MethodBankType, string> = {
  phase: "text-cyan-300",
  socialForm: "text-emerald-300",
  method: "text-amber-300",
};

export function sortMethodBankItems(items: MethodBankItem[]): MethodBankItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        METHOD_TYPE_ORDER[a.item.type] - METHOD_TYPE_ORDER[b.item.type] || a.index - b.index,
    )
    .map(({ item }) => item);
}

export function normalizeMethodBankItem(raw: unknown): MethodBankItem | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const candidate = raw as Partial<MethodBankItem>;
  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const summary = typeof candidate.summary === "string" ? candidate.summary.trim() : "";
  const description = typeof candidate.description === "string" ? candidate.description.trim() : "";
  const duration = typeof candidate.duration === "string" ? candidate.duration.trim() : "";
  const type =
    candidate.type === "phase" || candidate.type === "socialForm" || candidate.type === "method"
      ? candidate.type
      : null;

  if (!id || !title || !summary || !description || !duration || !type) {
    return null;
  }

  return {
    id,
    type,
    title,
    summary,
    description,
    duration,
  };
}

export function parseMethodBankSeed(raw: unknown): MethodBankItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const parsed: MethodBankItem[] = [];
  for (const entry of raw) {
    const normalized = normalizeMethodBankItem(entry);
    if (normalized) {
      parsed.push(normalized);
    }
  }

  return sortMethodBankItems(parsed);
}

export function getMethodDropPayload(dataTransfer: DataTransfer): MethodDropPayload | null {
  const structuredPayload = dataTransfer.getData("application/teacherpro-method");
  if (!structuredPayload) {
    return null;
  }

  try {
    const parsed = JSON.parse(structuredPayload) as Partial<MethodDropPayload>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.type !== "string" ||
      typeof parsed.title !== "string" ||
      typeof parsed.summary !== "string" ||
      typeof parsed.duration !== "string"
    ) {
      return null;
    }

    if (parsed.type !== "phase" && parsed.type !== "socialForm" && parsed.type !== "method") {
      return null;
    }

    return {
      id: parsed.id,
      type: parsed.type,
      title: parsed.title,
      summary: parsed.summary,
      duration: parsed.duration,
    };
  } catch {
    return null;
  }
}
