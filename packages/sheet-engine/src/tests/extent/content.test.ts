import type { FramedFloatingImage } from "@sheetcraft/core/picture-object";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  createSheet,
  setCellStyle,
  setColumnWidth,
  setRowHeight,
} from "@sheetcraft/core/workbook";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import { getSheetContentExtent } from "../../extent.js";

function createTestSheet() {
  return createSheet("Sheet1", "sheet-1");
}

describe("sheet content extent", () => {
  test("tracks independent sparse axis limits and shrinks after removing each extreme", () => {
    const sheet = createTestSheet();
    const bottom = { row: MAX_SHEET_ROWS - 1, column: 0 };
    const right = { row: 0, column: MAX_SHEET_COLUMNS - 1 };
    const style = { fillColor: "#123456" };
    setCellStyle(sheet, bottom, style);
    setCellStyle(sheet, right, style);
    setCellStyle(sheet, { row: 100_009, column: 10_007 }, style);
    expect(getSheetContentExtent(sheet)).toEqual({
      rowCount: MAX_SHEET_ROWS,
      columnCount: MAX_SHEET_COLUMNS,
    });

    setCellStyle(sheet, bottom, null);
    expect(getSheetContentExtent(sheet)).toEqual({
      rowCount: 100_010,
      columnCount: MAX_SHEET_COLUMNS,
    });
    setCellStyle(sheet, right, null);
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 100_010, columnCount: 10_008 });
  });

  test("a framed picture's rotated bounds and far fixed origin remain reachable", () => {
    const sheet = createTestSheet();
    const image: FramedFloatingImage = {
      id: "frame",
      assetId: "asset",
      altText: "",
      frame: {
        kind: "object-frame-v1",
        anchor: { mode: "fixed", x: 192, y: 72, size: { width: 200, height: 100 } },
        angleDeg: 90,
        source: { widthRatio: 1, heightRatio: 1, offsetXRatio: 0, offsetYRatio: 0 },
      },
    };
    sheet.floatingImages = [image];
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 10, columnCount: 4 });
    image.frame.anchor = { mode: "fixed", x: -1000, y: -1000, size: { width: 200, height: 100 } };
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 1, columnCount: 1 });
  });
  test("retains far styled blank cells and dimension metadata until each is removed", () => {
    const sheet = createTestSheet();
    setCellStyle(sheet, { row: 120, column: 4 }, { fillColor: "#123456" });
    setRowHeight(sheet, 145, 40);
    setColumnWidth(sheet, 39, 144);

    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 146, columnCount: 40 });

    setCellStyle(sheet, { row: 120, column: 4 }, null);
    setRowHeight(sheet, 145, DEFAULT_ROW_HEIGHT);
    setColumnWidth(sheet, 39, DEFAULT_COLUMN_WIDTH);
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 1, columnCount: 1 });
  });

  test("keeps freeze, merged, and filter metadata in the reclaim floor", () => {
    const sheet = createTestSheet();
    sheet.freezePanes = { rows: 8, columns: 3 };
    sheet.mergedCells = [{ start: { row: 14, column: 9 }, end: { row: 17, column: 12 } }];
    sheet.filter = {
      range: { start: { row: 20, column: 2 }, end: { row: 33, column: 18 } },
      columns: [],
    };

    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 34, columnCount: 19 });
  });

  test("keeps an empty structured table's full range reachable", () => {
    const sheet = createTestSheet();
    sheet.tables = [
      {
        id: "table-1",
        name: "Table1",
        range: { start: { row: 20, column: 2 }, end: { row: 33, column: 18 } },
        columns: [],
        style: { id: "TableStyleMedium2", name: "Medium 2", category: "medium", elements: {} },
        headerRow: true,
        totalRow: false,
        firstColumn: false,
        lastColumn: false,
        bandedRows: true,
        bandedColumns: false,
        filterButton: true,
        filter: null,
      },
    ];

    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 34, columnCount: 19 });
  });

  test("includes a floating image's transformed occupied range and releases it on removal", () => {
    const sheet = createTestSheet();
    sheet.floatingImages.push({
      id: "image-1",
      assetId: "asset-1",
      altText: "Chart",
      anchor: { row: 10, column: 10 },
      offsetX: 384,
      offsetY: 72,
      width: 96,
      height: 24,
    });

    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 14, columnCount: 15 });

    sheet.floatingImages = [];
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 1, columnCount: 1 });
  });

  test.each([
    {
      anchor: { row: 500, column: 80 },
      extent: { rowCount: 514, columnCount: 83 },
    },
    {
      anchor: { row: MAX_SHEET_ROWS - 5, column: MAX_SHEET_COLUMNS - 2 },
      extent: { rowCount: MAX_SHEET_ROWS, columnCount: MAX_SHEET_COLUMNS },
    },
  ])("keeps an empty pivot placeholder reachable at $anchor", ({ anchor, extent }) => {
    const sheet = createTestSheet();
    const table: SheetPivotTable = {
      id: "pivot-1",
      name: "Pivot1",
      sourceSheetId: "source",
      source: { start: { row: 0, column: 0 }, end: { row: 3, column: 2 } },
      anchor,
      outputRange: null,
      rowFields: [],
      columnFields: [],
      values: [],
      filters: [],
      rowTotals: true,
      columnTotals: true,
      includeHidden: false,
      sort: "source",
      totalLabel: "Grand Total",
      emptyLabel: "(blank)",
    };
    sheet.pivotTables = [table];

    expect(sheet.cells.size).toBe(0);
    expect(getSheetContentExtent(sheet)).toEqual(extent);

    sheet.pivotTables = [];
    expect(getSheetContentExtent(sheet)).toEqual({ rowCount: 1, columnCount: 1 });
  });
});
