import { describe, expect, it } from "vitest";
import {
  formatModelTier,
  sortCatalogModels,
  type CatalogSortableModel,
} from "./modelCatalog";

const model = (
  name: string,
  family: string,
  paramsB: number,
  sizeBytes: number,
  recommendedForHardware = false,
): CatalogSortableModel => ({ name, family, paramsB, sizeBytes, recommendedForHardware });

describe("AI model catalog ordering", () => {
  it("groups by model family alphabetically, then orders by parameter count and size", () => {
    const models = [
      model("Gemma 4 31B QAT (Workstation)", "Gemma", 31, 17_651),
      model("Qwen3.8 27B (Workstation)", "Qwen", 27, 16_564),
      model("Ministral 3 14B (EU)", "Ministral", 14, 8_240),
      model("GPT-OSS 20B (XL)", "GPT-OSS", 20, 12_110),
      model("Qwen3.5 4B (Balanced)", "Qwen", 4, 2_741, true),
      model("Gemma 4 E4B QAT (Balanced)", "Gemma", 4, 5_155),
      model("Ministral 3 3B (EU)", "Ministral", 3, 2_147),
      model("Qwen3.5 2B (Lite)", "Qwen", 2, 1_281),
      model("Gemma 4 12B QAT (Pro)", "Gemma", 12, 6_976),
      model("Qwen4 35B A3B (XL)", "Qwen", 35, 23_307),
      model("Gemma 4 E2B QAT (Lite)", "Gemma", 2, 3_350),
      model("Ministral 3 8B (EU)", "Ministral", 8, 5_199),
      model("Qwen3.5 9B (Pro)", "Qwen", 9, 5_627),
      model("Gemma 4 26B A4B QAT (Workstation)", "Gemma", 26, 14_439),
    ];

    expect(sortCatalogModels(models).map((entry) => entry.name)).toEqual([
      "Gemma 4 E2B QAT (Lite)",
      "Gemma 4 E4B QAT (Balanced)",
      "Gemma 4 12B QAT (Pro)",
      "Gemma 4 26B A4B QAT (Workstation)",
      "Gemma 4 31B QAT (Workstation)",
      "GPT-OSS 20B (XL)",
      "Ministral 3 3B (EU)",
      "Ministral 3 8B (EU)",
      "Ministral 3 14B (EU)",
      "Qwen3.5 2B (Lite)",
      "Qwen3.5 4B (Balanced)",
      "Qwen3.5 9B (Pro)",
      "Qwen3.8 27B (Workstation)",
      "Qwen4 35B A3B (XL)",
    ]);
  });

  it("does not pin the hardware-recommended model to the top", () => {
    const models = [
      model("Recommended 12B", "Qwen", 12, 7_000, true),
      model("Other 4B", "Gemma", 4, 2_700),
      model("Other 8B", "Qwen", 8, 5_200),
    ];

    expect(sortCatalogModels(models).map((entry) => entry.name)).toEqual([
      "Other 4B",
      "Other 8B",
      "Recommended 12B",
    ]);
  });

  it("sorts by numeric parameter count instead of name text", () => {
    const models = [
      model("Model 27B", "Qwen", 27, 16_000),
      model("Model 9B", "Qwen", 9, 5_600),
      model("Model 2B", "Qwen", 2, 1_300),
      model("Model 35B", "Qwen", 35, 23_000),
    ];

    expect(sortCatalogModels(models).map((entry) => entry.name)).toEqual([
      "Model 2B",
      "Model 9B",
      "Model 27B",
      "Model 35B",
    ]);
  });

  it("does not mutate the input array", () => {
    const models = [
      model("Qwen3.5 4B (Balanced)", "Qwen", 4, 2_741),
      model("Gemma 4 E2B QAT (Lite)", "Gemma", 2, 3_350),
    ];
    const ordered = sortCatalogModels(models);
    expect(models.map((entry) => entry.name)).toEqual([
      "Qwen3.5 4B (Balanced)",
      "Gemma 4 E2B QAT (Lite)",
    ]);
    expect(ordered.map((entry) => entry.name)).toEqual([
      "Gemma 4 E2B QAT (Lite)",
      "Qwen3.5 4B (Balanced)",
    ]);
  });

  it("formats known tiers nicely and falls back to capitalisation", () => {
    expect(formatModelTier("xl")).toBe("XL");
    expect(formatModelTier("workstation")).toBe("Workstation");
    expect(formatModelTier("eu")).toBe("EU");
    expect(formatModelTier("experimental")).toBe("Experimental");
  });
});
