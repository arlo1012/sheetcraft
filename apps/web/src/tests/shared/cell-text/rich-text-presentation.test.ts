import { mount } from "@vue/test-utils";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_WORKBOOK_THEME,
  resolveThemeFontFamily,
  type WorkbookTheme,
} from "@sheetcraft/core/workbook-theme";
import type { TextMeasurer } from "@sheetcraft/sheet-engine/row-height";
import CellTextContent from "../../../shared/cell-text/CellTextContent.vue";
import {
  getCellTextRunInputCssStyle,
  getCellTextSegmentCssStyle,
  getCellTextTypographyStyle,
  resolveCellStyleWithTheme,
} from "../../../shared/cell-text/font-presentation";
import { layoutCellText } from "../../../shared/cell-text/text-presentation";

const theme: WorkbookTheme = {
  ...DEFAULT_WORKBOOK_THEME,
  id: "custom",
  name: "Custom",
  accentColors: ["#2563EB", "#DC2626", "#16A34A", "#7C3AED", "#0891B2", "#D97706"],
  headingFont: "Playfair Display",
  bodyFont: "Source Sans 3",
};

const measurer: TextMeasurer = {
  measure: (text, font) => Array.from(text).length * font.size * 0.5,
  measureMetrics: (text, font) => ({
    width: Array.from(text).length * font.size * 0.5,
    ascent: font.size * 0.8,
    descent: font.size * 0.2,
  }),
};

describe("rich text font & layout presentation", () => {
  test("resolves theme fonts and theme colors in CSS helpers", () => {
    const resolved = resolveCellStyleWithTheme(
      { fontTheme: "major", textColorTheme: { slot: "accent1" } },
      theme,
    );
    expect(resolved?.fontFamily).toBe(resolveThemeFontFamily(theme, "major"));
    expect(resolved?.textColor).toBe("#2563eb");

    const typography = getCellTextTypographyStyle(
      { fontTheme: "minor", textColorTheme: { slot: "accent2" }, bold: true },
      { theme },
    );
    expect(typography.fontFamily).toBe(resolveThemeFontFamily(theme, "minor"));
    expect(typography.color).toBe("#dc2626");
    expect(typography.fontWeight).toBe(700);

    const segCss = getCellTextSegmentCssStyle(
      {
        fontFamily: "Source Sans 3",
        fontSize: 15,
        weight: 700,
        italic: true,
        underline: "doubleAccounting",
        strikethrough: true,
        fontScript: "superscript",
        textColor: "#DC2626",
      },
      { includeUnderline: true, includeStrikethrough: true, includeScript: true },
    );
    expect(segCss).toMatchObject({
      fontFamily: "Source Sans 3",
      fontSize: "15px",
      fontWeight: 700,
      fontStyle: "italic",
      color: "#DC2626",
      textDecoration: "underline line-through double",
      textUnderlineOffset: "0.18em",
      position: "relative",
      top: "-0.35em",
    });

    const resetInputCss = getCellTextRunInputCssStyle(
      { fontScript: false, underline: false, strikethrough: false },
      {
        baseStyle: {
          fontSize: 16,
          fontScript: "superscript",
          underline: true,
          strikethrough: true,
        },
      },
    );
    expect(resetInputCss.fontSize).toBe("16px");
    expect(resetInputCss.position).toBe("relative");
    expect(resetInputCss.top).toBe("0px");
    expect(resetInputCss.textDecoration).toBeUndefined();
  });

  test("does not double-scale fontScript when baseStyle omits explicit fontSize", () => {
    const layout = layoutCellText({
      text: "H2",
      fontRuns: [{ start: 1, end: 2, fontScript: "subscript" }],
      style: { fontFamily: "Base" },
      width: 120,
      height: 40,
      measurer,
    });
    const segments = layout.lines[0]?.segments ?? [];
    expect(segments.map((segment) => [segment.text, segment.font.size])).toEqual([
      ["H", 13],
      ["2", 9.75],
    ]);
  });

  test("preserves run attributes under shrinkToFit, stacked mode, theme resolution, and native bidi", () => {
    const shrunk = layoutCellText({
      text: "HelloBig",
      fontRuns: [
        { start: 5, end: 8, fontSize: 20, fontTheme: "major", textColorTheme: { slot: "accent1" } },
      ],
      style: { fontSize: 10, shrinkToFit: true, fontTheme: "minor" },
      theme,
      width: 40,
      height: 40,
      measurer,
    });
    const shrunkSegments = shrunk.lines[0]?.segments ?? [];
    expect(shrunkSegments[0]?.font.family).toBe(resolveThemeFontFamily(theme, "minor"));
    expect(shrunkSegments[1]?.font.family).toBe(resolveThemeFontFamily(theme, "major"));
    expect(shrunkSegments[1]?.textColor).toBe("#2563eb");
    expect(shrunkSegments[1]!.font.size).toBeGreaterThan(shrunkSegments[0]!.font.size);
    expect(shrunkSegments[1]!.font.size).toBeLessThan(20);

    const stacked = layoutCellText({
      text: "AB",
      fontRuns: [{ start: 1, end: 2, fontSize: 20, underline: "double", textColor: "#ff0000" }],
      style: { textRotation: "vertical", fontSize: 10 },
      width: 100,
      height: 100,
      measurer,
    });
    expect(stacked.lines[1]?.segments?.[0]).toMatchObject({
      text: "B",
      underline: "double",
      textColor: "#ff0000",
    });
    expect(stacked.lines[1]?.height).toBeGreaterThan(20);

    const bidi = layoutCellText({
      text: "AאבB",
      fontRuns: [{ start: 1, end: 3, fontTheme: "major", textColorTheme: { slot: "accent2" } }],
      style: { fontTheme: "minor" },
      theme,
      width: 120,
      height: 40,
      measurer,
    });
    expect(bidi.canvasBidiRequired).toBe(true);
    expect(
      bidi.bidiSegments?.map((segment) => [segment.text, segment.font.family, segment.textColor]),
    ).toEqual([
      ["A", resolveThemeFontFamily(theme, "minor"), undefined],
      ["אב", resolveThemeFontFamily(theme, "major"), "#dc2626"],
      ["B", resolveThemeFontFamily(theme, "minor"), undefined],
    ]);
  });

  test("CellTextContent renders per-segment color, decorations, fontSize, and inline script offsets", () => {
    const wrapper = mount(CellTextContent, {
      props: {
        text: "H2SO4",
        fontRuns: [
          { start: 0, end: 1, bold: true, textColorTheme: { slot: "accent1" } },
          { start: 1, end: 2, fontScript: "subscript", underline: "singleAccounting" },
          { start: 2, end: 3, strikethrough: false, fontSize: 18 },
        ],
        cellStyle: { fontFamily: "Base", fontSize: 12, strikethrough: true },
        theme,
        width: 200,
        height: 40,
      },
    });
    const spans = wrapper.findAll<HTMLElement>(".cell-text__line .cell-text__strikethrough > span");
    expect(spans).toHaveLength(4);
    expect(spans[0]!.element.style.color).toBe("#2563eb");
    expect(spans[0]!.element.style.fontWeight).toBe("700");
    expect(spans[1]!.element.style.position).toBe("relative");
    expect(spans[1]!.element.style.top).toBe("0.2em");
    expect(spans[1]!.element.style.textDecoration).toContain("underline");
    expect(spans[1]!.element.style.textUnderlineOffset).toBe("0.18em");
    expect(spans[2]!.element.style.fontSize).toBe("18px");
    expect(spans[2]!.element.style.textDecoration).toBe("");
    expect(spans[3]!.element.style.textDecoration).toBe("line-through");
  });
});
