import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMBEDDER_ID,
  EMBEDDER_MODELS,
  embedderMeta,
  formatModelSize,
} from "./embedderModels";

describe("embedderModels", () => {
  it("lists three models in ascending runtime-cost tiers with the default first", () => {
    expect(EMBEDDER_MODELS).toHaveLength(3);
    expect(EMBEDDER_MODELS.map((model) => model.tier)).toEqual([
      "light",
      "balanced",
      "quality",
    ]);
    expect(EMBEDDER_MODELS[0].id).toBe(DEFAULT_EMBEDDER_ID);
    expect(new Set(EMBEDDER_MODELS.map((model) => model.id)).size).toBe(3);
  });

  it("looks up models and formats download sizes consistently", () => {
    expect(embedderMeta("bge-m3-int8")?.key).toBe("bgeM3");
    expect(embedderMeta("unknown")).toBeUndefined();
    expect(formatModelSize(347_964_115)).toBe("348 MB");
    expect(formatModelSize(2_508_126_723)).toBe("2.5 GB");
  });
});
