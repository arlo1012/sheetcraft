import { DEFAULT_WORKBOOK_THEME } from "@sheetcraft/core/workbook-theme";
import { describe, expect, test, vi } from "vitest";
import { type CellTextDocument } from "@sheetcraft/core/text-font-runs";
import { DEFAULT_ROW_HEIGHT, MAX_ROW_HEIGHT } from "@sheetcraft/core/workbook";
import { type CellStyle } from "@sheetcraft/core/style";
import {
  createAutoRowHeightCalculator,
  measureWrappedCellHeight,
  mergeRowHeightOverrides,
  type AutoRowHeightInput,
  type TextMeasurer,
} from "../../row-height.js";
import { getCellTextGraphemes, type AutoRowHeightFont } from "../../text-layout.js";

const font: AutoRowHeightFont = { family: "Base", size: 10, weight: 400, italic: false };
const widths: TextMeasurer = {
  measure: (text, currentFont) =>
    getCellTextGraphemes(text).length * currentFont.size * (currentFont.family === "Wide" ? 2 : 1),
};

function input(
  document: CellTextDocument,
  style: CellStyle = { wrapText: true },
): AutoRowHeightInput {
  return {
    cells: new Map([
      [
        "0:0",
        { content: { kind: "literal", value: document.text }, style: { fontSize: 10, ...style } },
      ],
    ]),
    getComputedValue: () => document.text,
    formatPresentation: () => document,
    defaultFontFamily: "Base",
    columnWidths: new Map([[0, 51]]),
    rowCount: 1,
    columnCount: 1,
  };
}

describe("attributed automatic row height", () => {
  test("reserves a uniform native multi-family bidi advance across explicit newlines", () => {
    const tallMetrics: TextMeasurer = {
      ...widths,
      measureMetrics: (text, currentFont) => ({
        width: widths.measure(text, currentFont),
        ascent: currentFont.family === "Tall" ? 35 : 8,
        descent: currentFont.family === "Tall" ? 5 : 2,
      }),
    };
    const document = { text: "a\nTא", fontRuns: [{ start: 2, end: 3, fontFamily: "Tall" }] };
    expect(measureWrappedCellHeight(document, 100, font, tallMetrics, false)).toBe(85);
    const calculator = createAutoRowHeightCalculator(tallMetrics);
    expect(calculator.reconcile(input(document, {})).get(0)).toBe(85);
    expect(calculator.reconcile(input({ ...document, text: "a\nTΩ" }, {})).get(0)).toBe(58);
    expect(
      calculator.reconcile(input({ ...document, text: "a\nTΩ" }, { textDirection: "rtl" })).get(0),
    ).toBe(85);
    expect(calculator.reconcile(input(document, { textRotation: 45 })).get(0)).toBe(
      Math.ceil((20 + 80) / Math.sqrt(2) + 5),
    );
    expect(calculator.reconcile(input(document, { textRotation: "vertical" })).get(0)).toBe(58);
    const wrapped = input({ text: "a Tא", fontRuns: document.fontRuns });
    expect(calculator.reconcile({ ...wrapped, columnWidths: new Map([[0, 35]]) }).get(0)).toBe(85);
    expect(
      createAutoRowHeightCalculator({
        ...tallMetrics,
        measureMetrics: (text, currentFont) => ({
          width: widths.measure(text, currentFont),
          ascent: currentFont.family === "Tall" ? 1_000 : 8,
          descent: 2,
        }),
      })
        .reconcile(input(document, {}))
        .get(0),
    ).toBe(MAX_ROW_HEIGHT);
  });

  test("uses effective theme/table formatting without mutating sparse cell styles", () => {
    const calculator = createAutoRowHeightCalculator(widths);
    const document = { text: "abcdef" };
    const layout = input(document, {});
    const stored = [...layout.cells.values()][0]!.style;
    const plain = calculator.reconcile(layout).get(0);
    const themed = calculator
      .reconcile({
        ...layout,
        getCellStyle: () => ({ fontFamily: "Wide", fontSize: 10, wrapText: true }),
      })
      .get(0);
    expect(themed).toBeGreaterThan(plain ?? DEFAULT_ROW_HEIGHT);
    expect([...layout.cells.values()][0]!.style).toEqual(stored);
  });
  test("invalidates cached height when only font runs change the effective widths", () => {
    const measure = vi.fn(widths.measure);
    const calculator = createAutoRowHeightCalculator({ measure });
    let document: CellTextDocument = { text: "abcdef" };
    const layout = { ...input(document), formatPresentation: () => document };
    const first = calculator.reconcile(layout).get(0);
    const calls = measure.mock.calls.length;
    expect(calculator.reconcile(layout).get(0)).toBe(first);
    expect(measure).toHaveBeenCalledTimes(calls);
    document = { text: "abcdef", fontRuns: [{ start: 0, end: 6, fontFamily: "Wide" }] };
    expect(calculator.reconcile(layout).get(0)).toBeGreaterThan(first!);
    expect(measure.mock.calls.length).toBeGreaterThan(calls);
  });

  test("invalidates cached metrics extents on measurementVersion without re-measuring cache hits", () => {
    let ascent = 30;
    const measure = vi.fn(widths.measure);
    const measureMetrics = vi.fn((text: string, currentFont: AutoRowHeightFont) => ({
      width: widths.measure(text, currentFont),
      ascent: currentFont.family === "Tall" ? ascent : 7,
      descent: 3,
    }));
    const calculator = createAutoRowHeightCalculator({ measure, measureMetrics });
    const document = { text: "ab", fontRuns: [{ start: 1, end: 2, fontFamily: "Tall" }] };
    const layout = input(document, {});
    expect(calculator.reconcile(layout).get(0)).toBe(38);
    const initialMeasureCalls = measure.mock.calls.length;
    const initialMetricsCalls = measureMetrics.mock.calls.length;
    expect(initialMetricsCalls).toBeGreaterThan(0);

    ascent = 40;
    // Cache hit with unchanged measurementVersion must not invoke measurer at all.
    expect(calculator.reconcile(layout).get(0)).toBe(38);
    expect(measure).toHaveBeenCalledTimes(initialMeasureCalls);
    expect(measureMetrics).toHaveBeenCalledTimes(initialMetricsCalls);

    // Bumping measurementVersion invalidates cached extents and picks up updated font metrics.
    expect(calculator.reconcile({ ...layout, measurementVersion: 1 }).get(0)).toBe(48);
    expect(measureMetrics.mock.calls.length).toBeGreaterThan(initialMetricsCalls);
    expect(mergeRowHeightOverrides(calculator.reconcile(layout), new Map([[0, 24]])).get(0)).toBe(
      24,
    );
  });

  test("skips text measurement in O(1) for plain single-line cells even when measureMetrics is provided", () => {
    const measure = vi.fn(widths.measure);
    const measureMetrics = vi.fn((text: string, currentFont: AutoRowHeightFont) => ({
      width: widths.measure(text, currentFont),
      ascent: 7,
      descent: 3,
    }));
    const calculator = createAutoRowHeightCalculator({ measure, measureMetrics });
    const plainLayout: AutoRowHeightInput = {
      cells: new Map([
        ["0:0", { content: { kind: "literal", value: "plain" }, style: { fontSize: 10 } }],
        ["1:0", { content: { kind: "literal", value: "also plain" } }],
      ]),
      getComputedValue: (_address, cell) =>
        cell.content?.kind === "literal" ? cell.content.value : null,
      columnWidths: new Map([[0, 51]]),
      rowCount: 2,
      columnCount: 1,
      defaultRowHeight: 24,
    };

    expect(calculator.reconcile(plainLayout).size).toBe(0);
    expect(measure).not.toHaveBeenCalled();
    expect(measureMetrics).not.toHaveBeenCalled();
  });

  test("uses formatted projected runs before legacy formatValue", () => {
    const calculator = createAutoRowHeightCalculator(widths);
    const document = { text: "ab\r\ncd", fontRuns: [{ start: 4, end: 6, fontFamily: "Wide" }] };
    const heights = calculator.reconcile({ ...input(document), formatValue: () => "" });
    expect(heights.get(0)).toBe(30);
    expect(measureWrappedCellHeight(document, 51, font, widths, true)).toBe(30);
  });

  test("keeps fontless nominal heights and empty values unchanged", () => {
    for (const text of ["abcdef", "aa bb", "中文测试", "a\r\nb", ""]) {
      expect(measureWrappedCellHeight({ text }, 51, font, widths)).toBe(
        measureWrappedCellHeight(text, 51, font, widths),
      );
    }
    expect(createAutoRowHeightCalculator(widths).reconcile(input({ text: "a" }, {})).size).toBe(0);
    expect(measureWrappedCellHeight({ text: "" }, 51, font, widths)).toBe(DEFAULT_ROW_HEIGHT);
  });

  test("retains rotation, stacked paragraphs, and shrink-to-fit using actual families", () => {
    const calculator = createAutoRowHeightCalculator({
      ...widths,
      measureMetrics: (text, currentFont) => ({
        width: widths.measure(text, currentFont),
        ascent: currentFont.size * (currentFont.family === "Tall" ? 2 : 0.7),
        descent: currentFont.size * 0.3,
      }),
    });
    const document = { text: "abcd", fontRuns: [{ start: 0, end: 4, fontFamily: "Wide" }] };
    const natural = calculator.reconcile(input(document, { textRotation: 45 })).get(0)!;
    const shrunk = calculator
      .reconcile(input(document, { textRotation: 45, shrinkToFit: true }))
      .get(0)!;
    expect(natural).toBeGreaterThan(shrunk);
    expect(shrunk).toBeGreaterThanOrEqual(DEFAULT_ROW_HEIGHT);
    const stacked = { text: "ab\r\nc", fontRuns: [{ start: 1, end: 2, fontFamily: "Tall" }] };
    expect(calculator.reconcile(input(stacked, { textRotation: "vertical" })).get(0)).toBe(41);
    expect(
      calculator
        .reconcile(
          input({
            text: "x".repeat(10_000),
            fontRuns: [{ start: 0, end: 10_000, fontFamily: "Wide" }],
          }),
        )
        .get(0),
    ).toBe(MAX_ROW_HEIGHT);
  });

  test("fits mixed fontSize, fractional sizes, bold/italic, script overrides, and theme font runs", () => {
    const scaledMeasurer: TextMeasurer = {
      measure: (text, currentFont) =>
        getCellTextGraphemes(text).length *
        currentFont.size *
        (currentFont.weight === 700 ? 1.5 : 1) *
        (currentFont.italic ? 1.2 : 1),
    };
    const calculator = createAutoRowHeightCalculator(scaledMeasurer);

    const tallRun = calculator
      .reconcile({
        cells: new Map([
          [
            "0:0",
            {
              content: {
                kind: "literal",
                value: "ab",
                fontRuns: [{ start: 1, end: 2, fontSize: 24.5 }],
              },
              style: { fontSize: 10 },
            },
          ],
        ]),
        getComputedValue: (_address, cell) =>
          cell.content?.kind === "literal" ? cell.content.value : null,
        columnWidths: new Map([[0, 200]]),
        rowCount: 1,
        columnCount: 1,
      })
      .get(0);
    expect(tallRun).toBe(Math.ceil(24.5 * 1.25 + 5));

    // Bold false override reduces segment width and avoids wrapping compared to bold cell text.
    const boldCell = {
      content: {
        kind: "literal" as const,
        value: "aaaa",
        fontRuns: [{ start: 0, end: 4, bold: false }],
      },
      style: { fontSize: 10, bold: true as const, wrapText: true as const },
    };
    const unboldedRunHeight = calculator
      .reconcile({
        cells: new Map([["0:0", boldCell]]),
        getComputedValue: (_address, cell) =>
          cell.content?.kind === "literal" ? cell.content.value : null,
        columnWidths: new Map([[0, 52]]),
        rowCount: 1,
        columnCount: 1,
      })
      .get(0);
    expect(unboldedRunHeight).toBeUndefined();

    // Flipping cell style.fontScript or fontRuns invalidates cached cell heights.
    const scriptedDoc: CellTextDocument = {
      text: "ab",
      fontRuns: [{ start: 0, end: 1, fontScript: false }],
    };
    const scriptCell = {
      content: { kind: "literal" as const, value: "ab" },
      style: { fontSize: 20, fontScript: "superscript" as const },
    };
    const withScriptFalseOverride = calculator
      .reconcile({
        cells: new Map([["0:0", scriptCell]]),
        getComputedValue: () => "ab",
        formatPresentation: () => scriptedDoc,
        columnWidths: new Map([[0, 200]]),
        rowCount: 1,
        columnCount: 1,
      })
      .get(0);
    expect(withScriptFalseOverride).toBe(30);

    const allSuperscript = calculator
      .reconcile({
        cells: new Map([["0:0", scriptCell]]),
        getComputedValue: () => "ab",
        formatPresentation: () => ({ text: "ab", fontRuns: [{ start: 0, end: 2, italic: true }] }),
        columnWidths: new Map([[0, 200]]),
        defaultRowHeight: 20,
        rowCount: 1,
        columnCount: 1,
      })
      .get(0);
    expect(allSuperscript).toBe(24);
    expect(
      calculator
        .reconcile({
          cells: new Map([["0:0", scriptCell]]),
          getComputedValue: () => "ab",
          formatPresentation: () => ({
            text: "ab",
            fontRuns: [{ start: 0, end: 2, italic: true }],
          }),
          columnWidths: new Map([[0, 200]]),
          rowCount: 1,
          columnCount: 1,
        })
        .get(0),
    ).toBeUndefined();

    // Theme font runs and shrinkToFit scaling across mixed fontSize runs.
    const wideWhenMajor: TextMeasurer = {
      measure: (text, currentFont) =>
        getCellTextGraphemes(text).length *
        currentFont.size *
        (currentFont.family.includes("WideTheme") ? 2 : 1),
    };
    const themeCalculator = createAutoRowHeightCalculator(wideWhenMajor);
    const themeLayout: AutoRowHeightInput = {
      cells: new Map([
        [
          "0:0",
          {
            content: {
              kind: "literal",
              value: "abcd",
              fontRuns: [{ start: 0, end: 4, fontTheme: "major" }],
            },
            style: { fontSize: 10, wrapText: true },
          },
        ],
        [
          "1:0",
          {
            content: {
              kind: "literal",
              value: "abcd",
              fontRuns: [{ start: 1, end: 3, fontSize: 20 }],
            },
            style: { fontSize: 10, shrinkToFit: true, textRotation: 45 },
          },
        ],
      ]),
      getComputedValue: (_address, cell) =>
        cell.content?.kind === "literal" ? cell.content.value : null,
      columnWidths: new Map([[0, 51]]),
      rowCount: 2,
      columnCount: 1,
      theme: DEFAULT_WORKBOOK_THEME,
    };
    const defaultThemeHeights = themeCalculator.reconcile(themeLayout);
    expect(defaultThemeHeights.has(0)).toBe(false);
    expect(defaultThemeHeights.get(1)).toBeGreaterThan(DEFAULT_ROW_HEIGHT);

    const wideThemeHeights = themeCalculator.reconcile({
      ...themeLayout,
      theme: { ...DEFAULT_WORKBOOK_THEME, headingFont: "WideTheme" },
    });
    expect(wideThemeHeights.get(0)).toBe(30);
  });
});
