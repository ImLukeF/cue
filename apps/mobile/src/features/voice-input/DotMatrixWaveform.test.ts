import { describe, expect, it } from "vite-plus/test";

import { computeDotMatrixCellIntensity } from "./dotMatrixWaveformMath";

describe("computeDotMatrixCellIntensity", () => {
  it("keeps a quiet center baseline when audio level is zero", () => {
    const center = computeDotMatrixCellIntensity(0, 2, 5, 10, 20);
    const outer = computeDotMatrixCellIntensity(0, 0, 5, 10, 20);
    expect(center).toBeGreaterThan(outer);
    expect(outer).toBeLessThanOrEqual(0.1);
  });

  it("illuminates outer rows symmetrically as audio level rises", () => {
    const top = computeDotMatrixCellIntensity(0.95, 0, 5, 10, 20);
    const bottom = computeDotMatrixCellIntensity(0.95, 4, 5, 10, 20);
    const center = computeDotMatrixCellIntensity(0.95, 2, 5, 10, 20);
    expect(top).toBeCloseTo(bottom, 5);
    expect(center).toBeGreaterThanOrEqual(top);
    expect(top).toBeGreaterThan(0.4);
  });

  it("tapers edge columns smoothly compared to center columns", () => {
    const edge = computeDotMatrixCellIntensity(0.8, 1, 5, 0, 20);
    const mid = computeDotMatrixCellIntensity(0.8, 1, 5, 10, 20);
    expect(mid).toBeGreaterThan(edge);
  });

  it("clamps invalid and out-of-range levels", () => {
    expect(computeDotMatrixCellIntensity(Number.NaN, 2, 5, 5, 10)).toBeGreaterThan(0);
    expect(computeDotMatrixCellIntensity(5, 0, 5, 5, 10)).toBeLessThanOrEqual(1);
    expect(computeDotMatrixCellIntensity(-2, 0, 5, 5, 10)).toBeGreaterThanOrEqual(0);
  });
});
