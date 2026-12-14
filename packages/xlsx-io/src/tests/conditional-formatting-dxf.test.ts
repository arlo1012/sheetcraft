import { strFromU8, unzipSync } from "fflate/browser";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../index.js";
import { readXlsxDxfStyle } from "../conditional-formatting.js";
import { createXlsxColorPalette } from "../xlsx-colors.js";

const range = { start: { row: 0, column: 0 }, end: { row: 2, column: 0 } };

describe("XLSX conditional-format differential styles", () => {
  test("writes differential border children in the native schema sequence", async () => {
    const workbook = createWorkbook({ id: "conditional-border-sequence", sheetId: "sheet" });
    const border = { style: "thin", color: "#112233" } as const;
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "all-borders",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "greaterThan", value: 0 },
        style: {
          borderTop: border,
          borderRight: false,
          borderBottom: border,
          borderLeft: null,
          borderDiagonalUp: border,
        },
      },
    ];
    const styles = strFromU8(unzipSync((await encodeXlsx(workbook)).bytes)["xl/styles.xml"]!);
    const dxf = /<dxf>([\s\S]*?)<\/dxf>/.exec(styles)![1]!;
    expect(
      [...dxf.matchAll(/<(left|right|top|bottom|diagonal)\b/g)].map((entry) => entry[1]),
    ).toEqual(["left", "right", "top", "bottom", "diagonal"]);
  });

  test("roundtrips number, font, pattern, and explicit border/font clears", async () => {
    const workbook = createWorkbook({ id: "conditional-dxf", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "complete-style",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "greaterThan", value: 0 },
        style: {
          numberFormat: { kind: "percent", fractionDigits: 2 },
          fontFamily: "Arial",
          fontSize: 14,
          bold: false,
          italic: true,
          underline: "double",
          strikethrough: false,
          fontScript: "superscript",
          textColor: "#112233",
          fillPattern: "darkGrid",
          fillColor: "#445566",
          fillPatternColor: "#778899",
          borderTop: { style: "thin", color: "#aabbcc" },
          borderRight: false,
          borderDiagonalUp: { style: "double", color: "#010203" },
          borderDiagonalDown: false,
        },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const styles = strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!);
    expect(styles).toContain('formatCode="#,##0.00%"');
    expect(styles).toContain('<name val="Arial"/>');
    expect(styles).toContain('<b val="0"/>');
    expect(styles).toContain('<u val="double"/>');
    expect(styles).toContain('<strike val="0"/>');
    expect(styles).toContain('<vertAlign val="superscript"/>');
    expect(styles).toContain('<patternFill patternType="darkGrid">');
    expect(styles).toContain("<right/>");
    expect(styles).toContain('diagonalUp="1" diagonalDown="0"');

    expect(
      getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats?.[0],
    ).toMatchObject({
      style: {
        numberFormat: { kind: "percent", fractionDigits: 2 },
        fontFamily: "Arial",
        fontSize: 14,
        bold: false,
        italic: true,
        underline: "double",
        strikethrough: false,
        fontScript: "superscript",
        textColor: "#112233",
        fillPattern: "darkGrid",
        fillColor: "#445566",
        fillPatternColor: "#778899",
        borderTop: { style: "thin", color: "#aabbcc" },
        borderRight: false,
        borderDiagonalUp: { style: "double", color: "#010203" },
        borderDiagonalDown: false,
      },
    });
  });

  test("roundtrips differential gradients and clear fills", async () => {
    const workbook = createWorkbook({ id: "conditional-gradient", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "gradient",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "lessThan", value: 0 },
        style: {
          fillGradient: {
            type: "path",
            left: 0.2,
            right: 0.7,
            top: 0.3,
            bottom: 0.8,
            stops: [
              { position: 0, color: "#123456" },
              { position: 1, color: "#654321" },
            ],
          },
        },
      },
      {
        id: "clear-fill",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "equal", value: 0 },
        style: {
          numberFormat: false,
          underline: false,
          fontScript: false,
          textColor: false,
          fillColor: false,
          fillGradient: false,
        },
      },
    ];

    const encoded = await encodeXlsx(workbook);
    const styles = strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!);
    expect(styles).toContain(
      '<gradientFill type="path" left="0.2" right="0.7" top="0.3" bottom="0.8">',
    );
    expect(styles).toContain('<patternFill patternType="none"/>');
    expect(styles).toContain('formatCode="General"');
    expect(styles).toContain('<u val="none"/>');
    expect(styles).toContain('<vertAlign val="baseline"/>');
    expect(styles).toContain('<color auto="1"/>');
    const stylesByRule = getActiveSheet(
      (await decodeXlsx(encoded.bytes)).workbook,
    ).conditionalFormats;
    expect(stylesByRule?.[0]?.style.fillGradient).toMatchObject({
      type: "path",
      left: 0.2,
      right: 0.7,
    });
    expect(stylesByRule?.[1]?.style.fillPattern).toBe(false);
    expect(stylesByRule?.[1]?.style).toMatchObject({
      numberFormat: false,
      underline: false,
      fontScript: false,
      textColor: false,
      fillColor: false,
      fillPattern: false,
      fillGradient: false,
    });
  });

  test("reports an unrepresentable selective fill clear instead of clearing the whole base fill", async () => {
    const workbook = createWorkbook({ id: "conditional-selective-clear", sheetId: "sheet" });
    getActiveSheet(workbook).conditionalFormats = [
      {
        id: "gradient-only-clear",
        ranges: [range],
        anchor: range.start,
        condition: { kind: "cellValue", operator: "equal", value: 0 },
        style: { fillGradient: false },
      },
    ];
    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "style-omitted" })]),
    );
    const styles = strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!);
    expect(styles.match(/<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>/)?.[1]).not.toContain("<fill>");
  });

  test("roundtrips fractional font sizes in differential styles", async () => {
    const workbook = createWorkbook({ id: "conditional-fractional-font-size", sheetId: "sheet" });
    const sizes = [7.5, 10.5, 12.5];
    getActiveSheet(workbook).conditionalFormats = sizes.map((fontSize, index) => ({
      id: `size-${fontSize}`,
      ranges: [{ start: { row: index, column: 0 }, end: { row: index, column: 0 } }],
      anchor: { row: index, column: 0 },
      condition: { kind: "cellValue", operator: "greaterThan", value: index },
      style: { fontSize },
    }));
    const encoded = await encodeXlsx(workbook);
    const styles = strFromU8(unzipSync(encoded.bytes)["xl/styles.xml"]!);
    for (const fontSize of sizes) expect(styles).toContain(`<sz val="${fontSize}"/>`);
    const restored = getActiveSheet((await decodeXlsx(encoded.bytes)).workbook).conditionalFormats;
    expect(restored?.map((rule) => rule.style.fontSize)).toEqual(sizes);
  });

  test("readXlsxDxfStyle accepts fractional font sizes within Core bounds", () => {
    for (const size of [7.5, 10.5, 12.5]) {
      expect(readXlsxDxfStyle(`<font><sz val="${size}"/></font>`)).toEqual({
        style: { fontSize: size },
        unsupported: false,
      });
    }
    for (const invalid of ["0.5", "0", "abc"]) {
      expect(readXlsxDxfStyle(`<font><sz val="${invalid}"/></font>`)).toEqual({
        style: {},
        unsupported: true,
      });
    }
  });

  test("resolves theme+tint, 64-entry indexed, custom indexedColors, and auto/OOB colors in DXFs", () => {
    const themeXml =
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Custom"><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:accent1><a:srgbClr val="FF0000"/></a:accent1><a:accent2><a:srgbClr val="00FF00"/></a:accent2><a:accent3><a:srgbClr val="0000FF"/></a:accent3><a:accent4><a:srgbClr val="8064A2"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="112233"/></a:hlink><a:folHlink><a:srgbClr val="445566"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>';
    const defaultPalette = createXlsxColorPalette(themeXml);
    expect(
      readXlsxDxfStyle(
        '<font><color theme="4" tint="0.5"/></font><fill><patternFill patternType="solid"><fgColor indexed="63"/></patternFill></fill><border><top style="thin"><color theme="10"/></top><bottom style="thin"><color indexed="25"/></bottom></border>',
        defaultPalette,
      ),
    ).toEqual({
      style: {
        textColor: "#FF8080",
        fillColor: "#333333",
        borderTop: { style: "thin", color: "#112233" },
        borderBottom: { style: "thin", color: "#993366" },
      },
      unsupported: false,
    });

    const customStylesXml =
      '<styleSheet><colors><indexedColors><rgbColor rgb="FF123ABC"/></indexedColors></colors></styleSheet>';
    const customPalette = createXlsxColorPalette(themeXml, customStylesXml);
    expect(
      readXlsxDxfStyle(
        '<font><color indexed="0" tint="-0.5"/></font><fill><patternFill patternType="solid"><fgColor theme="11"/></patternFill></fill>',
        customPalette,
      ),
    ).toEqual({
      style: { textColor: "#091D5E", fillColor: "#445566" },
      unsupported: false,
    });

    expect(
      readXlsxDxfStyle(
        '<font><color auto="1"/></font><fill><patternFill patternType="solid"><fgColor indexed="64"/></patternFill></fill>',
        defaultPalette,
      ),
    ).toEqual({
      style: { textColor: false },
      unsupported: true,
    });
    expect(readXlsxDxfStyle('<font><color indexed="65"/></font>', defaultPalette)).toEqual({
      style: {},
      unsupported: true,
    });
  });
});
