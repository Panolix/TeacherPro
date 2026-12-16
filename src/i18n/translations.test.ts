import { describe, expect, it } from "vitest";
import { t } from "./translations";

const lang = "en";

describe("t", () => {
  it("substitutes placeholder values literally without replacement-pattern expansion", () => {
    expect(t(lang, "alerts.saveLesson", { error: "bad $& value $1 $' $$" })).toBe(
      "Error saving lesson plan: bad $& value $1 $' $$",
    );
  });

  it("returns the key when a translation is missing", () => {
    expect(t(lang, "missing.key")).toBe("missing.key");
  });
});
