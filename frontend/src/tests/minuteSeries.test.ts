import { describe, expect, it } from "vitest";
import { interpolateDisplayMinutes } from "../features/platform/minuteSeries";

describe("display minute interpolation", () => {
  it("fills each interior missing minute at its correct time, retaining measured zero and negative values", () => {
    const measurements = [{ at: 180_000, value: 6 }, { at: 0, value: -3 }];
    expect(interpolateDisplayMinutes(measurements)).toEqual([
      { at: 0, value: -3, interpolated: false },
      { at: 60_000, value: 0, interpolated: true },
      { at: 120_000, value: 3, interpolated: true },
      { at: 180_000, value: 6, interpolated: false },
    ]);
    expect(measurements).toHaveLength(2);
  });
  it("keeps the latest finite revision and does not extrapolate outside observations", () => {
    expect(interpolateDisplayMinutes([])).toEqual([]);
    expect(interpolateDisplayMinutes([
      { at: 60_000, value: 1 }, { at: 60_000, value: 0 }, { at: 120_000, value: NaN },
    ])).toEqual([{ at: 60_000, value: 0, interpolated: false }]);
  });
});
