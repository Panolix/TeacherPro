import { describe, expect, it } from "vitest";
import {
  formatIsoToEuropeanDate,
  parseEuropeanDateToDate,
  parseEuropeanDateToIso,
  parseIsoToLocalDate,
} from "./dates";

describe("parseIsoToLocalDate", () => {
  it("treats date-only values as local calendar dates", () => {
    const date = parseIsoToLocalDate("2026-12-13");
    expect(date).not.toBeNull();
    expect(date!.getFullYear()).toBe(2026);
    expect(date!.getMonth()).toBe(11);
    expect(date!.getDate()).toBe(13);
    expect(date!.getHours()).toBe(12);
  });

  it("rejects impossible calendar dates", () => {
    expect(parseIsoToLocalDate("2026-02-30")).toBeNull();
    expect(parseIsoToLocalDate("2026-13-01")).toBeNull();
    expect(parseIsoToLocalDate("")).toBeNull();
    expect(parseIsoToLocalDate(null)).toBeNull();
  });

  it("keeps full timestamps as instants", () => {
    const date = parseIsoToLocalDate("2026-12-13T00:00:00.000Z");
    expect(date?.toISOString()).toBe("2026-12-13T00:00:00.000Z");
  });
});

describe("formatIsoToEuropeanDate", () => {
  it("formats date-only ISO values on the intended calendar day", () => {
    expect(formatIsoToEuropeanDate("2026-12-13")).toBe("13/12/2026");
    expect(formatIsoToEuropeanDate("2026-12-13", ".")).toBe("13.12.2026");
  });

  it("returns an empty string for missing or invalid values", () => {
    expect(formatIsoToEuropeanDate(null)).toBe("");
    expect(formatIsoToEuropeanDate("")).toBe("");
    expect(formatIsoToEuropeanDate("not-a-date")).toBe("");
    expect(formatIsoToEuropeanDate("2026-02-30")).toBe("");
  });
});

describe("parseEuropeanDateToIso", () => {
  it("keeps the empty/invalid distinction used by autosave", () => {
    expect(parseEuropeanDateToIso("  ")).toBeNull();
    expect(parseEuropeanDateToIso("not a date")).toBeUndefined();
    expect(parseEuropeanDateToIso("31/02/2026")).toBeUndefined();
  });

  it("round-trips a valid European date", () => {
    const iso = parseEuropeanDateToIso("13.12.2026");
    expect(iso).toBeTypeOf("string");
    expect(formatIsoToEuropeanDate(iso)).toBe("13/12/2026");
  });
});

describe("parseEuropeanDateToDate", () => {
  it("rejects invalid dates instead of letting Date roll them over", () => {
    expect(parseEuropeanDateToDate("31/02/2026")).toBeNull();
    expect(parseEuropeanDateToDate("13/12/2026")?.getFullYear()).toBe(2026);
  });
});
