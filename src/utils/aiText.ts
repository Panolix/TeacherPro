// Matches a complete reasoning block or everything after an unterminated
// `<think>` (truncated generation). The `$` alternative is what prevents raw
// reasoning from leaking into the editor.
const THINK_BLOCK_RE = /<think>([\s\S]*?)(?:<\/think>|$)/gi;

export function parseThinkingFromResponse(raw: string): { thinking: string | null; response: string } {
  const thinkMatch = raw.match(/<think>([\s\S]*?)(?:<\/think>|$)/i);
  const thinking = thinkMatch ? thinkMatch[1].trim() : null;
  const response = raw.replace(THINK_BLOCK_RE, "").trim();
  return { thinking, response };
}

export function normalizeAiFragmentOutput(rawOutput: string, originalSelection: string): string {
  let normalized = rawOutput.trim();

  // Strip <think>...</think> blocks emitted by reasoning models, including a
  // block left open when generation stopped at the token limit.
  normalized = normalized.replace(THINK_BLOCK_RE, "").trim();

  // Drop wrapping code fences if the model emits markdown blocks. Accept any
  // info string (```json5, ```c++, ```{...}) instead of letters only.
  if (normalized.startsWith("```")) {
    normalized = normalized.replace(/^```[^\n]*\n?/, "").replace(/```$/, "").trim();
  }

  normalized = normalized.replace(/\r\n/g, "\n").trim();

  const originalHadLineBreaks = originalSelection.includes("\n");
  if (!originalHadLineBreaks) {
    // Keep single-line fragments single-line.
    normalized = normalized.replace(/\s+/g, " ").trim();
  }

  const originalHasLists = /(^\s*[-*]\s+)|(^\s*\d+\.\s+)/m.test(originalSelection);
  if (!originalHasLists) {
    normalized = normalized
      .replace(/^\s*[-*]\s+/gm, "")
      .replace(/^\s*\d+\.\s+/gm, "")
      .trim();
  }

  return normalized;
}
