import { describe, expect, it } from "vitest";
import {
  formatModelTier,
  sortCatalogModels,
  type CatalogSortableModel,
} from "./modelCatalog";

const model = (
  name: string,
  tier: string,
  sizeBytes: number,
  recommendedForHardware = false,
): CatalogSortableModel => ({ name, tier, sizeBytes, recommendedForHardware });

describe("AI model catalog ordering", () => {
  it("pins the recommended model first, then orders Lite through EU by tier and size", () => {
    const models = [
      model("EU 14B", "eu", 8_200),
      model("Workstation 31B", "workstation", 17_700),
      model("XL 35B", "xl", 23_300),
      model("Workstation 27B", "workstation", 16_600),
      model("Pro 9B", "pro", 5_600),
      model("Balanced 4B", "balanced", 2_700),
      model("Lite 2B", "lite", 1_300),
      model("Lite E2B", "lite", 3_300),
      model("Recommended 12B", "pro", 7_000, true),
      model("XL 20B", "xl", 12_100),
      model("EU 3B", "eu", 2_100),
      model("Balanced E4B", "balanced", 5_200),
    ];

    expect(sortCatalogModels(models).map((entry) => entry.name)).toEqual([
      "Recommended 12B",
      "Lite 2B",
      "Lite E2B",
      "Balanced 4B",
      "Balanced E4B",
      "Pro 9B",
      "XL 20B",
      "XL 35B",
      "Workstation 27B",
      "Workstation 31B",
      "EU 3B",
      "EU 14B",
    ]);
  });

  it("does not mutate the input array", () => {
    const models = [model("XL 35B", "xl", 23_300), model("Lite 2B", "lite", 1_300)];
    const ordered = sortCatalogModels(models);
    expect(models.map((entry) => entry.name)).toEqual(["XL 35B", "Lite 2B"]);
    expect(ordered.map((entry) => entry.name)).toEqual(["Lite 2B", "XL 35B"]);
  });

  it("formats known tiers nicely and falls back to capitalisation", () => {
    expect(formatModelTier("xl")).toBe("XL");
    expect(formatModelTier("workstation")).toBe("Workstation");
    expect(formatModelTier("eu")).toBe("EU");
    expect(formatModelTier("experimental")).toBe("Experimental");
  });
});
