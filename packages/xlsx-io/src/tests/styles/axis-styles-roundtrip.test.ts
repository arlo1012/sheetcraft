import { strFromU8, unzipSync } from "fflate/browser";
import {
  createWorkbook,
  getActiveSheet,
  getColumnStyle,
  getEffectiveCellStyle,
  getRowStyle,
  setCellContent,
  setColumnStyle,
  setRowStyle,
} from "@sheetcraft/core/workbook";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";

describe("XLSX row and column styles round-trip", () => {
  test("exports and re-imports columnStyles and rowStyles including blank cells", async () => {
    const workbook = createWorkbook({ id: "axis-styles", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setColumnStyle(sheet, 1, { bold: true, fillColor: "#DBEAFE" });
    setRowStyle(sheet, 2, { italic: true, textColor: "#DC2626" });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: "ColB" });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "Row3" });

    const encoded = await encodeXlsx(workbook);
    const archive = unzipSync(encoded.bytes);
    const sheetXml = strFromU8(archive["xl/worksheets/sheet1.xml"]!);

    // Column B has a style attribute and MUST NOT set customWidth="1" without an explicit width.
    const colTag = sheetXml.match(/<col min="2" max="2"[^>]*\/>/)?.[0];
    expect(colTag).toBeDefined();
    expect(colTag).toMatch(/style="\d+"/);
    expect(colTag).not.toContain('customWidth="1"');

    // Row 3 carries s="..." and customFormat="1".
    const rowTag = sheetXml.match(/<row r="3"[^>]*>/)?.[0];
    expect(rowTag).toBeDefined();
    expect(rowTag).toMatch(/s="\d+"/);
    expect(rowTag).toContain('customFormat="1"');

    const decoded = await decodeXlsx(encoded.bytes);
    const decodedSheet = getActiveSheet(decoded.workbook);

    expect(getColumnStyle(decodedSheet, 1)?.bold).toBe(true);
    expect(getColumnStyle(decodedSheet, 1)?.fillColor?.toUpperCase()).toBe("#DBEAFE");
    expect(getRowStyle(decodedSheet, 2)?.italic).toBe(true);
    expect(getRowStyle(decodedSheet, 2)?.textColor?.toUpperCase()).toBe("#DC2626");

    // Unmaterialized blank cells inherit the column and row styles after round-trip.
    expect(getEffectiveCellStyle(decodedSheet, { row: 50, column: 1 })?.bold).toBe(true);
    expect(
      getEffectiveCellStyle(decodedSheet, { row: 50, column: 1 })?.fillColor?.toUpperCase(),
    ).toBe("#DBEAFE");
    expect(getEffectiveCellStyle(decodedSheet, { row: 2, column: 50 })?.italic).toBe(true);
  });
});
