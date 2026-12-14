import { strFromU8, unzipSync } from "fflate/browser";
import {
  createWorkbook,
  getActiveSheet,
  getCellStyle,
  setCellContent,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { DEFAULT_CELL_FONT_SIZE, type CellStyle } from "@sheetcraft/core/style";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { CompatibilityReportBuilder } from "../../report.js";
import { readStyle } from "../../style-mapper.js";

const implicitAlignmentStyles: Array<CellStyle | undefined> = [
  undefined,
  { fontSize: 12 },
  { bold: true },
  { wrapText: true },
];

function cellFormat(bytes: Uint8Array, address: string) {
  const entries = unzipSync(bytes);
  const sheet = strFromU8(entries["xl/worksheets/sheet1.xml"]!);
  const styles = strFromU8(entries["xl/styles.xml"]!);
  const cell = sheet.match(new RegExp(`<c r="${address}"[^>]*>`))![0];
  const styleId = Number(cell.match(/ s="(\d+)"/)?.[1] ?? 0);
  const cellXfs = styles.match(/<cellXfs\b[^>]*>(.*?)<\/cellXfs>/s)![1]!;
  const formats = [...cellXfs.matchAll(/<xf\b[^>]*?(?:\/>|>.*?<\/xf>)/gs)];
  const format = formats[styleId]![0];
  const fontId = Number(format.match(/ fontId="(\d+)"/)![1]);
  const font = [...styles.matchAll(/<font>(.*?)<\/font>/gs)][fontId]![1]!;
  return { sheet, format, font };
}

describe("XLSX typography", () => {
  test("round-trips every supported underline, strikethrough, and script effect", async () => {
    const workbook = createWorkbook({ id: "font-effects", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const effects: Array<{ style: CellStyle; xml: string }> = [
      { style: { underline: true }, xml: "<u/>" },
      { style: { underline: "double" }, xml: '<u val="double"/>' },
      { style: { underline: "singleAccounting" }, xml: '<u val="singleAccounting"/>' },
      { style: { underline: "doubleAccounting" }, xml: '<u val="doubleAccounting"/>' },
      { style: { strikethrough: true }, xml: "<strike/>" },
      { style: { fontScript: "superscript" }, xml: '<vertAlign val="superscript"/>' },
      { style: { fontScript: "subscript" }, xml: '<vertAlign val="subscript"/>' },
    ];
    for (const [column, effect] of effects.entries()) {
      setCellContent(sheet, { row: 0, column }, { kind: "literal", value: column });
      setCellStyle(sheet, { row: 0, column }, effect.style);
    }

    const encoded = await encodeXlsx(workbook);
    expect(encoded.report.issues).toEqual([]);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(decoded.report.issues).toEqual([]);
    const restored = getActiveSheet(decoded.workbook);
    for (const [column, effect] of effects.entries()) {
      expect(cellFormat(encoded.bytes, `${String.fromCharCode(65 + column)}1`).font).toContain(
        effect.xml,
      );
      expect(getCellStyle(restored, { row: 0, column })).toMatchObject(effect.style);
    }
  });

  test("preserves every supported font-size number in XML and after reimport", async () => {
    const workbook = createWorkbook({ id: "font-sizes", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const sizes = [1, 7, 23, 72, 90, 999];
    for (const [row, size] of sizes.entries()) {
      const address = { row, column: 0 };
      setCellContent(sheet, address, { kind: "literal", value: size });
      setCellStyle(sheet, address, { fontSize: size, bold: true });
    }
    const before = serializeWorkbook(workbook);
    const result = await encodeXlsx(workbook);
    const restored = getActiveSheet((await decodeXlsx(result.bytes)).workbook);
    for (const [row, size] of sizes.entries()) {
      const { font } = cellFormat(result.bytes, `A${row + 1}`);
      expect(font).toContain(`<sz val="${size}"/>`);
      expect(font).toContain('<name val="Calibri"/>');
      expect(font).not.toContain("<scheme");
      expect(getCellStyle(restored, { row, column: 0 })).toMatchObject({
        fontSize: size,
        bold: true,
      });
    }
    expect(serializeWorkbook(workbook)).toEqual(before);
  });

  test("roundtrips fractional font sizes in XML and after reimport", async () => {
    const workbook = createWorkbook({ id: "fractional-font-sizes", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const sizes = [7.5, 10.5, 12.5];
    for (const [row, size] of sizes.entries()) {
      const address = { row, column: 0 };
      setCellContent(sheet, address, { kind: "literal", value: size });
      setCellStyle(sheet, address, { fontSize: size });
    }
    const result = await encodeXlsx(workbook);
    const restored = getActiveSheet((await decodeXlsx(result.bytes)).workbook);
    for (const [row, size] of sizes.entries()) {
      const { font } = cellFormat(result.bytes, `A${row + 1}`);
      expect(font).toContain(`<sz val="${size}"/>`);
      expect(getCellStyle(restored, { row, column: 0 })).toMatchObject({ fontSize: size });
    }
  });

  test("readStyle accepts finite fractional font sizes and diagnoses invalid ones", () => {
    for (const size of [7.5, 10.5, 12.5]) {
      const report = new CompatibilityReportBuilder();
      expect(
        readStyle({ font: { name: "Calibri", size } }, undefined, "Sheet1!A1", report),
      ).toEqual({
        fontFamily: "Calibri",
        fontSize: size,
      });
      expect(report.build().issues).toEqual([]);
    }
    for (const invalidSize of [0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const report = new CompatibilityReportBuilder();
      expect(
        readStyle({ font: { name: "Calibri", size: invalidSize } }, undefined, "Sheet1!A1", report),
      ).toEqual({ fontFamily: "Calibri" });
      expect(report.build().issues).toEqual([
        expect.objectContaining({ code: "style-omitted", severity: "warning" }),
      ]);
    }
  });

  test.each(implicitAlignmentStyles)(
    "leaves the default bottom alignment implicit for style %j",
    async (style) => {
      const workbook = createWorkbook({ id: "default-alignment", sheetId: "sheet" });
      const sheet = getActiveSheet(workbook);
      setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "centered" });
      if (style) setCellStyle(sheet, { row: 0, column: 0 }, style);
      const result = await encodeXlsx(workbook);
      const { font, format } = cellFormat(result.bytes, "A1");
      expect(font).toContain(`<sz val="${style?.fontSize ?? DEFAULT_CELL_FONT_SIZE}"/>`);
      expect(format).not.toContain("vertical=");
      expect(format).not.toContain("horizontal=");
      if (style?.wrapText) expect(format).toContain('wrapText="1"');
      const restored = getActiveSheet((await decodeXlsx(result.bytes)).workbook);
      expect(getCellStyle(restored, { row: 0, column: 0 })?.verticalAlign).toBeUndefined();
    },
  );

  test.each(["top", "middle", "bottom"] as const)(
    "preserves explicit %s alignment with horizontal centering and wrapping",
    async (verticalAlign) => {
      const workbook = createWorkbook({ id: "alignment", sheetId: "sheet" });
      const sheet = getActiveSheet(workbook);
      const style: CellStyle = {
        fontSize: 12,
        verticalAlign,
        horizontalAlign: "center",
        wrapText: true,
      };
      setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "First\nSecond" });
      setCellStyle(sheet, { row: 0, column: 0 }, style);
      const result = await encodeXlsx(workbook);
      const { format } = cellFormat(result.bytes, "A1");
      if (verticalAlign === "bottom") expect(format).not.toContain("vertical=");
      else
        expect(format).toContain(
          `vertical="${verticalAlign === "middle" ? "center" : verticalAlign}"`,
        );
      expect(format).toContain('horizontal="center"');
      expect(format).toContain('wrapText="1"');
      const restored = getActiveSheet((await decodeXlsx(result.bytes)).workbook);
      const expectedStyle = getCellStyle(sheet, { row: 0, column: 0 });
      expect(expectedStyle).toBeDefined();
      expect(getCellStyle(restored, { row: 0, column: 0 })).toMatchObject(expectedStyle!);
    },
  );

  test("keeps centering on styled blanks and merged cells", async () => {
    const workbook = createWorkbook({ id: "merged", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.mergedCells.push({ start: { row: 2, column: 0 }, end: { row: 3, column: 1 } });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "merged" });
    setCellStyle(sheet, { row: 0, column: 0 }, { fillColor: "#112233" });
    const result = await encodeXlsx(workbook);
    expect(cellFormat(result.bytes, "A1").format).not.toContain("vertical=");
    const merged = cellFormat(result.bytes, "A3");
    expect(merged.format).not.toContain("vertical=");
    expect(merged.sheet).toContain('<mergeCell ref="A3:B4"/>');
  });
});
