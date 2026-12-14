import { DEFAULT_WORKBOOK_THEME } from "@sheetcraft/core/workbook-theme";
import { describe, expect, test, vi } from "vitest";
import {
  ATTRIBUTED_TEXT_SCRIPT_SCALE,
  createLayoutContext,
  getAttributedTextLineHeight,
  getAttributedTextLayoutLineHeights,
  getAttributedTextSegments,
  measureAttributedText,
  requiresAttributedNativeBidiLayout,
  splitAttributedTextLines,
  supportsAttributedGraphemeSegmentation,
  type AutoRowHeightFont,
} from "../../attributed-text-layout.js";
import {
  getCellTextGraphemes,
  MAX_CELL_TEXT_LAYOUT_LINES,
  splitCellTextLines,
  type TextMeasurer,
} from "../../text-layout.js";

const font: AutoRowHeightFont = { family: "Base", size: 10, weight: 700, italic: true };
const fixed: TextMeasurer = { measure: (text) => getCellTextGraphemes(text).length * 10 };
const familyWidth: TextMeasurer = {
  measure: (text, currentFont) =>
    (text.length * 10 - (text.match(/AV/gu)?.length ?? 0) * 4) *
    (currentFont.family === "Wide" ? 2 : 1),
};

describe("attributed text layout", () => {
  test("signals native bidi only for distinct effective text families, excluding delimiter-only runs", () => {
    const document = { text: "a\nTא", fontRuns: [{ start: 2, end: 3, fontFamily: "Tall" }] };
    expect(requiresAttributedNativeBidiLayout(document, font)).toBe(true);
    expect(requiresAttributedNativeBidiLayout({ ...document, text: "a\nTΩ" }, font)).toBe(false);
    expect(requiresAttributedNativeBidiLayout({ ...document, text: "a\nTΩ" }, font, "rtl")).toBe(
      true,
    );
    expect(requiresAttributedNativeBidiLayout({ text: document.text }, font, "rtl")).toBe(false);
    expect(
      requiresAttributedNativeBidiLayout(
        { ...document, fontRuns: [{ start: 0, end: document.text.length, fontFamily: "Tall" }] },
        font,
      ),
    ).toBe(false);
    expect(
      requiresAttributedNativeBidiLayout(
        { ...document, fontRuns: [{ start: 2, end: 3, fontFamily: "Base" }] },
        font,
      ),
    ).toBe(false);
    expect(
      requiresAttributedNativeBidiLayout(
        { text: "a\r\nא", fontRuns: [{ start: 1, end: 3, fontFamily: "Tall" }] },
        font,
      ),
    ).toBe(false);
    expect(
      requiresAttributedNativeBidiLayout(
        { text: "áא", fontRuns: [{ start: 1, end: 2, fontFamily: "Tall" }] },
        font,
      ),
    ).toBe(false);
    expect(
      requiresAttributedNativeBidiLayout(
        { text: "A\u{1e900}", fontRuns: [{ start: 1, end: 3, fontFamily: "Tall" }] },
        font,
      ),
    ).toBe(true);
  });

  test("uniform native bidi advances leave ordinary LTR and single-effective-family metrics alone", () => {
    const document = { text: "a\nTא", fontRuns: [{ start: 2, end: 3, fontFamily: "Tall" }] };
    const lines = [
      { ascent: 8, descent: 2 },
      { ascent: 35, descent: 5 },
    ];
    expect(getAttributedTextLayoutLineHeights(document, lines, font)).toEqual([40, 40]);
    expect(getAttributedTextLayoutLineHeights({ ...document, text: "a\nTΩ" }, lines, font)).toEqual(
      [12.5, 40],
    );
    expect(
      getAttributedTextLayoutLineHeights(
        { ...document, fontRuns: [{ start: 0, end: document.text.length, fontFamily: "Tall" }] },
        lines,
        font,
      ),
    ).toEqual([12.5, 40]);
    expect(
      getAttributedTextLayoutLineHeights(
        { ...document, fontRuns: [{ start: 1, end: 2, fontFamily: "Tall" }] },
        lines,
        font,
      ),
    ).toEqual([12.5, 40]);
    expect(getAttributedTextLayoutLineHeights(document, [], font)).toEqual([]);
  });

  test("measures whole effective families with inherited gaps and inherited size/style", () => {
    const measure = vi.fn(familyWidth.measure);
    const document = {
      text: "AVAV",
      fontRuns: [
        { start: 0, end: 1, fontFamily: "Wide" },
        { start: 1, end: 2, fontFamily: "Wide" },
        { start: 2, end: 3, fontFamily: "Base" },
      ],
    };
    expect(measureAttributedText(document, font, { measure })).toBe(48);
    expect(measure.mock.calls).toEqual([
      ["AV", { ...font, family: "Wide" }],
      ["AV", font],
    ]);
    expect(getAttributedTextSegments(document, font)).toEqual([
      { text: "AV", start: 0, end: 2, font: { ...font, family: "Wide" } },
      { text: "AV", start: 2, end: 4, font },
    ]);
    expect(measureAttributedText(document, font, familyWidth, 2, 4)).toBe(16);
  });

  test("uses complete line shaping across word tokens and never wraps at a font boundary", () => {
    const shaping: TextMeasurer = {
      measure: (text) => text.length * 10 - (text.includes("A V") ? 12 : 0),
    };
    expect(splitAttributedTextLines({ text: "A V" }, 25, font, shaping, true)).toMatchObject([
      { text: "A V", width: 18, start: 0, end: 3, paragraphEnd: true },
    ]);
    const mixed = {
      text: "ab cd",
      fontRuns: [{ start: 1, end: 4, fontFamily: "Wide" }],
    };
    expect(
      splitAttributedTextLines(mixed, 70, font, familyWidth, true).map((line) => line.text),
    ).toEqual(["ab ", "cd"]);
    expect(
      splitAttributedTextLines(mixed, 80, font, familyWidth, true).map((line) => line.text),
    ).toEqual(["ab cd"]);
  });

  test("keeps original UTF-16 offsets across CRLF, CR, LF, and trailing empty paragraphs", () => {
    const document = {
      text: "A\r\nB\rC\n",
      fontRuns: [{ start: 3, end: 4, fontFamily: "Wide" }],
    };
    const lines = splitAttributedTextLines(document, 1, font, familyWidth, false);
    expect(
      lines.map(({ text, start, end, width, paragraphEnd }) => ({
        text,
        start,
        end,
        width,
        paragraphEnd,
      })),
    ).toEqual([
      { text: "A", start: 0, end: 1, width: 10, paragraphEnd: true },
      { text: "B", start: 3, end: 4, width: 20, paragraphEnd: true },
      { text: "C", start: 5, end: 6, width: 10, paragraphEnd: true },
      { text: "", start: 7, end: 7, width: 0, paragraphEnd: true },
    ]);
    expect(lines[1]?.segments[0]?.font.family).toBe("Wide");
    for (const line of lines) expect(document.text.slice(line.start, line.end)).toBe(line.text);
  });

  test("preserves supplementary, combining, ZWJ, and flag clusters using leading-scalar family", () => {
    expect(supportsAttributedGraphemeSegmentation()).toBe(true);
    const document = {
      text: "😀a\u0301👩‍💻🇺🇳",
      fontRuns: [
        { start: 3, end: 4, fontFamily: "Combining Override" },
        { start: 4, end: 6, fontFamily: "Leading Override" },
        { start: 6, end: 9, fontFamily: "ZWJ Override" },
      ],
    };
    const lines = splitAttributedTextLines(document, 1, font, fixed, true);
    expect(lines.map(({ text, start, end }) => ({ text, start, end }))).toEqual([
      { text: "😀", start: 0, end: 2 },
      { text: "a\u0301", start: 2, end: 4 },
      { text: "👩‍💻", start: 4, end: 9 },
      { text: "🇺🇳", start: 9, end: 13 },
    ]);
    expect(lines.map((line) => line.segments[0]?.font.family)).toEqual([
      "Base",
      "Base",
      "Leading Override",
      "Base",
    ]);
    expect(document.fontRuns[0]).toEqual({ start: 3, end: 4, fontFamily: "Combining Override" });
    expect(() => measureAttributedText(document, font, fixed, 2, 3)).toThrow(RangeError);
    expect(() => measureAttributedText(document, font, fixed, 1, 2)).toThrow(RangeError);
  });

  test("takes authoritative widths and maximal ascent/descent from optional segment metrics", () => {
    const measurer: TextMeasurer = {
      measure: vi.fn(() => 999),
      measureMetrics: (text, currentFont) => ({
        width: text.length * (currentFont.family === "Tall" ? 20 : 10),
        ascent: currentFont.family === "Tall" ? 30 : 7,
        descent: currentFont.family === "Tall" ? 4 : 8,
      }),
    };
    const [line] = splitAttributedTextLines(
      {
        text: "ab",
        fontRuns: [{ start: 1, end: 2, fontFamily: "Tall" }],
      },
      100,
      font,
      measurer,
      false,
    );
    expect(line).toMatchObject({ width: 30, ascent: 30, descent: 8 });
    expect(line?.segments[1]).toMatchObject({ width: 20, ascent: 30, descent: 4 });
    expect(getAttributedTextLineHeight(line!, font)).toBe(38);
    expect(measurer.measure).not.toHaveBeenCalled();
  });

  test("retains legacy word/CJK wrapping with additive fontless measurements", () => {
    for (const text of ["aa bb", "中文测试", "abcdef", "one two\r\nthree", "\n", ""]) {
      for (const wrap of [true, false]) {
        const lines = splitAttributedTextLines({ text }, 25, font, fixed, wrap);
        expect(
          lines.map(({ text: lineText, width, paragraphEnd }) => ({
            text: lineText,
            width,
            paragraphEnd,
          })),
        ).toEqual(splitCellTextLines(text, 25, font, fixed, wrap));
      }
    }
  });

  test("bounds newline and narrow long-word output at the shared maximum", () => {
    expect(
      splitAttributedTextLines({ text: "x\n".repeat(5_000) }, 1, font, fixed, false),
    ).toHaveLength(MAX_CELL_TEXT_LAYOUT_LINES);
    expect(
      splitAttributedTextLines({ text: "x".repeat(5_000) }, 1, font, fixed, true),
    ).toHaveLength(MAX_CELL_TEXT_LAYOUT_LINES);
  });

  test("resolves full per-run style overrides, explicit false resets, scripts, and theme refs", () => {
    const base: AutoRowHeightFont = { family: "Inter", size: 16, weight: 700, italic: true };
    const baseStyle = {
      fontFamily: "Inter",
      fontSize: 16,
      bold: true as const,
      italic: true as const,
      underline: "double" as const,
      strikethrough: true as const,
      fontScript: "superscript" as const,
      textColor: "#112233",
    };
    const theme = {
      ...DEFAULT_WORKBOOK_THEME,
      headingFont: "Georgia",
      fonts: { name: "Custom", headingEastAsia: "微软雅黑", bodyEastAsia: "宋体" },
      accentColors: [
        "#cc0000",
        "#00cc00",
        "#0000cc",
        "#cccc00",
        "#cc00cc",
        "#00cccc",
      ] as typeof DEFAULT_WORKBOOK_THEME.accentColors,
    };
    const document = {
      text: "AB CD EF",
      fontRuns: [
        {
          start: 0,
          end: 2,
          bold: false,
          italic: false,
          underline: false as const,
          strikethrough: false,
          fontScript: false as const,
          fontSize: 20,
          fontTheme: "major" as const,
          textColorTheme: { slot: "accent1" as const },
        },
        {
          start: 3,
          end: 5,
          underline: "singleAccounting" as const,
          fontScript: "subscript" as const,
          textColor: "#445566",
        },
      ],
    };

    const segments = getAttributedTextSegments(document, base, { baseStyle, theme });
    expect(segments).toEqual([
      {
        text: "AB",
        start: 0,
        end: 2,
        font: { family: '"Georgia", "微软雅黑"', size: 20, weight: 400, italic: false },
        textColor: "#cc0000",
      },
      {
        text: " ",
        start: 2,
        end: 3,
        font: {
          family: "Inter",
          size: 16 * ATTRIBUTED_TEXT_SCRIPT_SCALE,
          weight: 700,
          italic: true,
        },
        underline: "double",
        strikethrough: true,
        fontScript: "superscript",
        textColor: "#112233",
        baseFontSize: 16,
      },
      {
        text: "CD",
        start: 3,
        end: 5,
        font: {
          family: "Inter",
          size: 16 * ATTRIBUTED_TEXT_SCRIPT_SCALE,
          weight: 700,
          italic: true,
        },
        underline: "singleAccounting",
        strikethrough: true,
        fontScript: "subscript",
        textColor: "#445566",
        baseFontSize: 16,
      },
      {
        text: " EF",
        start: 5,
        end: 8,
        font: {
          family: "Inter",
          size: 16 * ATTRIBUTED_TEXT_SCRIPT_SCALE,
          weight: 700,
          italic: true,
        },
        underline: "double",
        strikethrough: true,
        fontScript: "superscript",
        textColor: "#112233",
        baseFontSize: 16,
      },
    ]);
    const context = createLayoutContext(document, base, { baseStyle, theme });
    expect(context.baseFont.size).toBe(12);
  });

  test("measures segments with their own size/weight/script and derives line heights from max segment size", () => {
    const plainBase: AutoRowHeightFont = { family: "Inter", size: 10, weight: 400, italic: false };
    const measurer: TextMeasurer = {
      measure: (text, currentFont) =>
        text.length *
        currentFont.size *
        (currentFont.weight === 700 ? 1.5 : 1) *
        (currentFont.italic ? 1.2 : 1),
    };
    const document = {
      text: "ab\ncd",
      fontRuns: [
        { start: 0, end: 1, fontSize: 20, bold: true },
        { start: 1, end: 2, fontScript: "superscript" as const },
        { start: 3, end: 4, fontSize: 12.5, italic: true },
      ],
    };

    const lines = splitAttributedTextLines(document, 500, plainBase, measurer, true);
    expect(lines[0]!.width).toBe(1 * 20 * 1.5 + 1 * 7.5);
    expect(lines[1]!.width).toBe(1 * 12.5 * 1.2 + 1 * 10);
    expect(getAttributedTextLayoutLineHeights(document, lines, plainBase)).toEqual([
      20 * 1.25,
      12.5 * 1.25,
    ]);
  });

  test("propagates shrink scale onto overridden fontSize runs and merges identical effective styles", () => {
    const shrunkBase: AutoRowHeightFont = {
      family: "Inter",
      size: 6,
      weight: 400,
      italic: false,
      scale: 0.5,
    };
    const document = {
      text: "abcd",
      fontRuns: [
        { start: 0, end: 2, fontSize: 24, fontScript: "superscript" as const },
        { start: 2, end: 3, bold: false },
      ],
    };
    const segments = getAttributedTextSegments(document, shrunkBase);
    expect(segments).toEqual([
      {
        text: "ab",
        start: 0,
        end: 2,
        font: { family: "Inter", size: 9, weight: 400, italic: false, scale: 0.5 },
        fontScript: "superscript",
        baseFontSize: 12,
      },
      {
        text: "cd",
        start: 2,
        end: 4,
        font: { family: "Inter", size: 6, weight: 400, italic: false, scale: 0.5 },
      },
    ]);
    expect(
      requiresAttributedNativeBidiLayout(
        { text: "a\nTא", fontRuns: [{ start: 2, end: 3, bold: true }] },
        { family: "Inter", size: 10, weight: 400, italic: false },
      ),
    ).toBe(true);
    expect(
      requiresAttributedNativeBidiLayout(
        { text: "a\nTא", fontRuns: [{ start: 2, end: 3, bold: true }] },
        { family: "Inter", size: 10, weight: 700, italic: false },
      ),
    ).toBe(false);
  });
});
