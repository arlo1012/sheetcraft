import { describe, expect, test } from "vitest";
import { createFormulaError } from "@sheetcraft/core/formula";
import { formatCellNumberValue } from "@sheetcraft/core/number-format";
import type { CellStyle } from "@sheetcraft/core/style";
import type { AutoRowHeightFont, TextMeasurer } from "@sheetcraft/sheet-engine/row-height";
import {
  isNumericHashOverflowEligible,
  isNumericValueForHashOverflow,
  resolveNumericHashOverflow,
} from "../../shared/cell-text/numeric-overflow";

const defaultFont: AutoRowHeightFont = {
  family: "Inter",
  size: 13,
  weight: 400,
  italic: false,
};

const fixedMeasurer: TextMeasurer = {
  measure: (text, font) => Array.from(text).length * (font.size * 0.6),
};

describe("numeric-overflow", () => {
  test("recognizes finite numeric values and rejects non-numeric FormulaValues", () => {
    expect(isNumericValueForHashOverflow(0)).toBe(true);
    expect(isNumericValueForHashOverflow(-42.5)).toBe(true);
    expect(isNumericValueForHashOverflow(45321)).toBe(true);
    expect(isNumericValueForHashOverflow("123456")).toBe(false);
    expect(isNumericValueForHashOverflow(true)).toBe(false);
    expect(isNumericValueForHashOverflow(false)).toBe(false);
    expect(isNumericValueForHashOverflow(null)).toBe(false);
    expect(isNumericValueForHashOverflow(undefined)).toBe(false);
    expect(isNumericValueForHashOverflow(NaN)).toBe(false);
    expect(isNumericValueForHashOverflow(Infinity)).toBe(false);
    expect(isNumericValueForHashOverflow(createFormulaError("DIV0"))).toBe(false);
  });

  test("replaces overflowing formatted numbers, dates, times, currency, percentages, and scientific values with #", () => {
    const cases: Array<{ value: number; style?: CellStyle }> = [
      { value: 1234567890 },
      { value: 45321, style: { numberFormat: { kind: "date", code: "yyyy-mm-dd" } } },
      { value: 0.753472, style: { numberFormat: { kind: "time", code: "hh:mm:ss" } } },
      {
        value: 12345.67,
        style: { numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 } },
      },
      {
        value: 0.12345,
        style: { numberFormat: { kind: "percent", fractionDigits: 2 } },
      },
      {
        value: 123456789,
        style: { numberFormat: { kind: "scientific", fractionDigits: 2 } },
      },
    ];

    for (const entry of cases) {
      const formatted = formatCellNumberValue(entry.value, entry.style?.numberFormat, {
        locale: "en-US",
      });
      // Width of each char at size 13 is 7.8px. 32px fits floor(32 / 7.8) = 4 '#' glyphs.
      const result = resolveNumericHashOverflow({
        text: formatted.text,
        value: entry.value,
        style: entry.style,
        availableWidth: 32,
        font: defaultFont,
        measurer: fixedMeasurer,
      });
      expect(result).toEqual({
        overflowed: true,
        text: "####",
        hashCount: 4,
      });
    }
  });

  test("preserves numeric text when it fits or equals availableWidth", () => {
    // 5 chars * 7.8 = 39px
    const exact = resolveNumericHashOverflow({
      text: "12345",
      value: 12345,
      availableWidth: 39,
      font: defaultFont,
      measurer: fixedMeasurer,
    });
    expect(exact).toEqual({ overflowed: false, text: "12345", hashCount: 0 });

    const ample = resolveNumericHashOverflow({
      text: "12.34",
      value: 12.34,
      availableWidth: 80,
      font: defaultFont,
      measurer: fixedMeasurer,
    });
    expect(ample).toEqual({ overflowed: false, text: "12.34", hashCount: 0 });
  });

  test("emits at least one # in ultra-narrow or zero-width boxes", () => {
    const ultraNarrow = resolveNumericHashOverflow({
      text: "999",
      value: 999,
      availableWidth: 2,
      font: defaultFont,
      measurer: fixedMeasurer,
    });
    expect(ultraNarrow).toEqual({ overflowed: true, text: "#", hashCount: 1 });

    const zeroWidth = resolveNumericHashOverflow({
      text: "0",
      value: 0,
      availableWidth: 0,
      font: defaultFont,
      measurer: fixedMeasurer,
    });
    expect(zeroWidth).toEqual({ overflowed: true, text: "#", hashCount: 1 });
  });

  test("does not trigger ### for plain strings, booleans, errors, or empty strings", () => {
    expect(
      resolveNumericHashOverflow({
        text: "1234567890",
        value: "1234567890",
        availableWidth: 20,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: false, text: "1234567890", hashCount: 0 });

    expect(
      resolveNumericHashOverflow({
        text: "TRUE",
        value: true,
        availableWidth: 10,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: false, text: "TRUE", hashCount: 0 });

    expect(
      resolveNumericHashOverflow({
        text: "#DIV/0!",
        value: createFormulaError("DIV0"),
        availableWidth: 10,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: false, text: "#DIV/0!", hashCount: 0 });

    expect(
      resolveNumericHashOverflow({
        text: "",
        value: 0,
        availableWidth: 10,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: false, text: "", hashCount: 0 });
  });

  test("skips ### when wrapText, shrinkToFit, justify/distributed, fill, rotation, or text format applies", () => {
    const suppressedStyles: Array<{ label: string; style: CellStyle; text?: string }> = [
      { label: "wrapText", style: { wrapText: true } },
      { label: "shrinkToFit", style: { shrinkToFit: true } },
      { label: "horizontal justify", style: { horizontalAlign: "justify" } },
      { label: "horizontal distributed", style: { horizontalAlign: "distributed" } },
      { label: "horizontal fill", style: { horizontalAlign: "fill" } },
      { label: "rotated 45", style: { textRotation: 45 } },
      { label: "vertical stacked", style: { textRotation: "vertical" } },
      { label: "text number format", style: { numberFormat: { kind: "text" } } },
      { label: "custom @ format", style: { numberFormat: { kind: "custom", code: "@" } } },
      { label: "explicit newline", style: {}, text: "123\n456" },
    ];

    for (const { label, style, text = "123456789" } of suppressedStyles) {
      expect(
        isNumericHashOverflowEligible({ text, value: 123456789, style }),
        `expected ${label} to suppress ###`,
      ).toBe(false);
      expect(
        resolveNumericHashOverflow({
          text,
          value: 123456789,
          style,
          availableWidth: 15,
          font: defaultFont,
          measurer: fixedMeasurer,
        }),
      ).toEqual({ overflowed: false, text, hashCount: 0 });
    }
  });

  test("handles existing negative-date/time ###### gracefully across wide and narrow columns", () => {
    const negativeDate = formatCellNumberValue(-1, { kind: "date", code: "yyyy-mm-dd" });
    expect(negativeDate.text).toBe("######");

    // Wide column: preserves exact 6 hashes without expanding to fill the column.
    expect(
      resolveNumericHashOverflow({
        text: negativeDate.text,
        value: -1,
        style: { numberFormat: { kind: "date", code: "yyyy-mm-dd" } },
        availableWidth: 120,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: false, text: "######", hashCount: 0 });

    // Narrow column fitting 3 hashes: narrows cleanly to ###.
    expect(
      resolveNumericHashOverflow({
        text: negativeDate.text,
        value: -1,
        style: { numberFormat: { kind: "date", code: "yyyy-mm-dd" } },
        availableWidth: 25,
        font: defaultFont,
        measurer: fixedMeasurer,
      }),
    ).toEqual({ overflowed: true, text: "###", hashCount: 3 });
  });

  test("steps down hashCount when kerning makes repeated ### wider than single # multiple", () => {
    const nonLinearMeasurer: TextMeasurer = {
      measure: (text) => {
        if (text === "#") return 10;
        if (text === "###") return 32; // slightly wider than 3 * 10
        if (text === "##") return 21;
        return text.length * 10;
      },
    };
    const result = resolveNumericHashOverflow({
      text: "123456",
      value: 123456,
      availableWidth: 30,
      font: defaultFont,
      measurer: nonLinearMeasurer,
    });
    expect(result).toEqual({ overflowed: true, text: "##", hashCount: 2 });
  });
});
