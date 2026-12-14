import { describe, expect, test, vi } from "vitest";
import { createTestSheet, createTestWorkbook } from "../helpers.js";
import { getSelectionSummary } from "../../selection-summary.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  createSheet,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  setCellStyle,
  setCellValue,
} from "../../workbook.js";

describe("multi-range selection summary", () => {
  test("returns zero summary for an empty range list", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, { row: 0, column: 0 }, 10);

    expect(getSelectionSummary(sheet, [])).toEqual({
      average: 0,
      count: 0,
      maximum: 0,
      minimum: 0,
      numericCount: 0,
      selectedCellCount: 0,
      sum: 0,
    });
  });

  test("deduplicates overlapping and reversed ranges without double-counting", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, { row: 0, column: 0 }, 10); // A1
    setCellValue(sheet, { row: 1, column: 1 }, 20); // B2 (shared overlap)
    setCellValue(sheet, { row: 2, column: 2 }, 30); // C3
    setCellValue(sheet, { row: 1, column: 2 }, "note"); // C2
    setCellStyle(sheet, { row: 0, column: 1 }, { bold: true }); // style-only ignored in count

    const summary = getSelectionSummary(sheet, [
      { start: { row: 1, column: 1 }, end: { row: 0, column: 0 } }, // A1:B2
      { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } }, // B2:C3
      { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } }, // duplicate A1:B2
    ]);

    expect(summary).toEqual({
      average: 20,
      count: 4,
      maximum: 30,
      minimum: 10,
      numericCount: 3,
      selectedCellCount: 7,
      sum: 60,
    });
  });

  test("computes exact union selectedCellCount across complex intersecting rectangles", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, { row: 1, column: 1 }, -0);
    setCellValue(sheet, { row: 2, column: 2 }, 5);

    const summary = getSelectionSummary(sheet, [
      { start: { row: 1, column: 0 }, end: { row: 1, column: 3 } }, // 1x4
      { start: { row: 0, column: 1 }, end: { row: 3, column: 1 } }, // 4x1 (overlaps at 1,1)
      { start: { row: 2, column: 2 }, end: { row: 3, column: 3 } }, // 2x2 disjoint
    ]);

    // Union = 4 + 4 - 1 + 4 = 11 cells.
    expect(summary).toEqual({
      average: 2.5,
      count: 2,
      maximum: 5,
      minimum: 0,
      numericCount: 2,
      selectedCellCount: 11,
      sum: 5,
    });
  });

  test("handles whole-column and whole-row unions without scanning or blowing memory", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, { row: 0, column: 0 }, 10);
    setCellValue(sheet, { row: 0, column: 1 }, 20);
    setCellValue(sheet, { row: MAX_SHEET_ROWS - 1, column: 0 }, 30);
    setCellValue(sheet, { row: 5, column: 5 }, 999);

    const summary = getSelectionSummary(sheet, [
      { start: { row: 0, column: 0 }, end: { row: MAX_SHEET_ROWS - 1, column: 0 } }, // Col A
      { start: { row: 0, column: 0 }, end: { row: MAX_SHEET_ROWS - 1, column: 1 } }, // Cols A:B
      { start: { row: 0, column: 0 }, end: { row: 0, column: MAX_SHEET_COLUMNS - 1 } }, // Row 1
    ]);

    // Union of Cols A:B (2 * MAX_SHEET_ROWS) and Row 1 (MAX_SHEET_COLUMNS, sharing 2 cells in A1:B1)
    expect(summary).toEqual({
      average: 20,
      count: 3,
      maximum: 30,
      minimum: 10,
      numericCount: 3,
      selectedCellCount: 2 * MAX_SHEET_ROWS + MAX_SHEET_COLUMNS - 2,
      sum: 60,
    });
  });

  test("avoids full sheet scan on small multi-range selections and evaluates cross-sheet formulas", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const other = createSheet("Other", "other");
    workbook.sheets.set(other.id, other);
    setCellValue(other, { row: 0, column: 0 }, 15);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=Other!A1" } },
    );
    setCellValue(sheet, { row: 1, column: 1 }, 5);
    for (let row = 10; row < 2_000; row += 1) {
      setCellValue(sheet, { row, column: 10 }, row);
    }

    const iteratorSpy = vi.spyOn(sheet.cells, Symbol.iterator);
    const keysSpy = vi.spyOn(sheet.cells, "keys");

    const summary = getSelectionSummary(
      sheet,
      [
        { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      ],
      createWorkbookEvaluator(workbook, sheet.id),
    );

    expect(summary).toEqual({
      average: 10,
      count: 2,
      maximum: 15,
      minimum: 5,
      numericCount: 2,
      selectedCellCount: 4,
      sum: 20,
    });
    expect(iteratorSpy).not.toHaveBeenCalled();
    expect(keysSpy).not.toHaveBeenCalled();
  });
});
