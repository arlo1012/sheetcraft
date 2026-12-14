import { describe, expect, test } from "vitest";
import {
  COLUMN_MAX_DIGIT_WIDTH,
  COLUMN_PADDING_PIXELS,
  dimensionValueToPixels,
  getDefaultDimensionUnit,
  getDefaultRowHeightPixelsForFont,
  getDimensionUnits,
  getMaximumDigitWidthForFont,
  pixelsToDimensionValue,
} from "../../dimension-units.js";

describe("dimension units", () => {
  test("uses spreadsheet defaults and axis-specific units", () => {
    expect(getDefaultDimensionUnit("row")).toBe("pt");
    expect(getDefaultDimensionUnit("column")).toBe("char");
    expect(getDimensionUnits("row")).toEqual(["px", "pt", "in", "cm", "mm"]);
    expect(getDimensionUnits("column")).toEqual(["px", "pt", "in", "cm", "mm", "char"]);
  });

  test.each([
    [96, "pt", 72],
    [96, "in", 1],
    [96, "cm", 2.54],
    [96, "mm", 25.4],
  ] as const)("converts %i pixels to %s", (pixels, unit, expected) => {
    expect(pixelsToDimensionValue(pixels, unit)).toBeCloseTo(expected);
    expect(dimensionValueToPixels(expected, unit)).toBeCloseTo(pixels);
  });

  test("uses the Normal-style column character baseline", () => {
    expect(COLUMN_MAX_DIGIT_WIDTH).toBe(7);
    expect(COLUMN_PADDING_PIXELS).toBe(5);
    expect(pixelsToDimensionValue(96, "char")).toBe(13);
    expect(dimensionValueToPixels(13, "char")).toBe(96);
  });

  test("round trips every valid Core column width through displayed characters", () => {
    for (let pixels = 32; pixels <= 640; pixels += 1) {
      const characters = pixelsToDimensionValue(pixels, "char");
      expect(dimensionValueToPixels(characters, "char")).toBe(pixels);
    }
  });

  test("does not clamp values before the Core command validates their bounds", () => {
    expect(pixelsToDimensionValue(-1, "pt")).toBe(-0.75);
    expect(dimensionValueToPixels(-1, "cm")).toBeCloseTo(-37.79527559055118);
  });

  test("rejects non-finite input and invalid character baselines", () => {
    expect(() => pixelsToDimensionValue(Number.NaN, "px")).toThrow(
      "Pixels must be a finite number.",
    );
    expect(() => dimensionValueToPixels(Number.POSITIVE_INFINITY, "pt")).toThrow(
      "Dimension value must be a finite number.",
    );
    expect(() => pixelsToDimensionValue(96, "char", 0)).toThrow(
      "Maximum digit width must be a positive, finite number.",
    );
    expect(() => dimensionValueToPixels(13, "char", Number.NaN)).toThrow(
      "Maximum digit width must be a positive, finite number.",
    );
  });

  test("computes maximum digit width for Latin and East Asian Normal fonts", () => {
    for (const latin of [undefined, "Calibri", "Inter", "Arial", '"Calibri", sans-serif']) {
      expect(getMaximumDigitWidthForFont(latin, 11)).toBe(7);
    }
    for (const cjk of [
      "宋体",
      "SimSun",
      "simsun",
      "等线",
      "DengXian",
      "微软雅黑",
      "Microsoft YaHei",
      "黑体",
      "SimHei",
      '"宋体", "SimSun"',
    ]) {
      expect(getMaximumDigitWidthForFont(cjk, 11)).toBe(8);
    }
    expect(getMaximumDigitWidthForFont("Calibri", 22)).toBe(14);
    expect(getMaximumDigitWidthForFont("宋体", 22)).toBe(16);
    expect(getMaximumDigitWidthForFont("宋体", 10.5)).toBeCloseTo((8 * 10.5) / 11);
    expect(getMaximumDigitWidthForFont("宋体", 12)).toBeCloseTo((8 * 12) / 11);

    const cjkWidth = dimensionValueToPixels(10, "char", getMaximumDigitWidthForFont("宋体", 11));
    expect(cjkWidth).toBe(85);
    expect(pixelsToDimensionValue(cjkWidth, "char", getMaximumDigitWidthForFont("宋体", 11))).toBe(
      10,
    );
  });

  test("computes proportional default row heights and clamps invalid font sizes safely", () => {
    const calibri11 = getDefaultRowHeightPixelsForFont("Calibri", 11);
    expect(calibri11).toBeGreaterThanOrEqual(18);
    expect(calibri11).toBeLessThanOrEqual(20);
    expect(getDefaultRowHeightPixelsForFont("Inter", 11)).toBe(calibri11);

    const song105 = getDefaultRowHeightPixelsForFont("宋体", 10.5);
    const song11 = getDefaultRowHeightPixelsForFont("宋体", 11);
    const song12 = getDefaultRowHeightPixelsForFont("宋体", 12);
    expect(Number.isInteger(song105)).toBe(true);
    expect(song11).toBeGreaterThanOrEqual(18);
    expect(song11).toBeLessThanOrEqual(20);
    expect(song12).toBeGreaterThan(song105);
    expect(getDefaultRowHeightPixelsForFont("宋体", 9)).toBeLessThan(song105);

    for (const edgeSize of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]) {
      const mdw = getMaximumDigitWidthForFont("宋体", edgeSize);
      const height = getDefaultRowHeightPixelsForFont("宋体", edgeSize);
      expect(Number.isFinite(mdw) && mdw > 0).toBe(true);
      expect(Number.isFinite(height) && height > 0).toBe(true);
    }
  });
});
