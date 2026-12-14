import { describe, expect, test } from "vitest";
import {
  buildPivotResult,
  getPivotDetails,
  isPivotValueCell,
  normalizePivotTable,
  type SheetPivotTable,
} from "../../pivot-tables.js";
import { createSetPivotTableCommand } from "../../commands/pivot-tables.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import { getSheetChartData } from "../../sheet-charts.js";
import type { SheetChartDrawing } from "../../sheet-drawings.js";
import { createSheetEvaluator, getCellStyle } from "../../workbook.js";
import { fixture } from "./fixture.js";

const currency = { kind: "currency", currency: "USD", fractionDigits: 2 } as const;
const integer = { kind: "number", fractionDigits: 0 } as const;

describe("pivot dataOnRows and dataPosition", () => {
  test("defaults dataOnRows to false for backwards compatibility when omitted", () => {
    const f = fixture();
    const table: SheetPivotTable = {
      ...f.table,
      values: [
        { field: 2, aggregate: "sum", caption: "Amount" },
        { field: 3, aggregate: "sum", caption: "Units" },
      ],
    };
    const normalized = normalizePivotTable(table);
    expect("dataOnRows" in normalized).toBe(false);
    expect(buildPivotResult(f.workbook, table).matrix[0]).toEqual([
      "Region",
      "Q1 / Amount",
      "Q1 / Units",
      "Q2 / Amount",
      "Q2 / Units",
      "Grand Total / Amount",
      "Grand Total / Units",
    ]);
  });

  test("lays out multiple measures along rows at end of rowFields by default", () => {
    const f = fixture();
    const table: SheetPivotTable = {
      ...f.table,
      dataOnRows: true,
      values: [
        { field: 2, aggregate: "sum", caption: "Amount", numberFormat: currency },
        { field: 3, aggregate: "sum", caption: "Units", numberFormat: integer },
      ],
    };
    const result = buildPivotResult(f.workbook, table);
    expect(result.rowLabelColumns).toBe(2);
    expect(result.seriesLabels).toEqual(["Q1", "Q2", "Grand Total"]);
    expect(result.rowLabels).toEqual([
      "East / Amount",
      "East / Units",
      "West / Amount",
      "West / Units",
    ]);
    expect(result.rowMeasureIndices).toEqual([null, 0, 1, 0, 1, 0, 1]);
    expect(result.totalRow).toBe(5);
    expect(result.totalColumnStart).toBe(4);
    expect(result.matrix).toEqual([
      ["Region", "Values", "Q1", "Q2", "Grand Total"],
      ["East", "Amount", 30, 30, 60],
      ["East", "Units", 5, 4, 9],
      ["West", "Amount", 40, 0, 40],
      ["West", "Units", 5, 0, 5],
      ["Grand Total", "Amount", 70, 30, 100],
      ["Grand Total", "Units", 10, 4, 14],
    ]);
  });

  test("supports explicit dataOnRows: true with a single measure", () => {
    const f = fixture();
    const result = buildPivotResult(f.workbook, {
      ...f.table,
      dataOnRows: true,
    });
    expect(result.rowLabelColumns).toBe(2);
    expect(result.matrix).toEqual([
      ["Region", "Values", "Q1", "Q2", "Grand Total"],
      ["East", "Amount", 30, 30, 60],
      ["West", "Amount", 40, 0, 40],
      ["Grand Total", "Amount", 70, 30, 100],
    ]);
  });

  test("supports dataPosition: 0 and intermediate dataPosition across layouts and subtotals", () => {
    const f = fixture([
      ["Region", "Team", "Amount", "Units"],
      ["East", "A", 10, 2],
      ["East", "B", 20, 3],
      ["West", "A", 40, 5],
    ]);
    const values: SheetPivotTable["values"] = [
      { field: 2, aggregate: "sum", caption: "Amount" },
      { field: 3, aggregate: "sum", caption: "Units" },
    ];
    const atStart = buildPivotResult(f.workbook, {
      ...f.table,
      rowFields: [0, 1],
      columnFields: [],
      values,
      dataOnRows: true,
      dataPosition: 0,
      presentation: {
        layout: "tabular",
        subtotals: "bottom",
        repeatLabels: false,
        blankRows: false,
        rowHeaders: true,
        columnHeaders: true,
        bandedRows: false,
        bandedColumns: false,
      },
    });
    expect(atStart.matrix).toEqual([
      ["Values", "Region", "Team", "Grand Total"],
      ["Amount", "East", "A", 10],
      ["", "", "B", 20],
      ["Amount", "East Grand Total", "", 30],
      ["", "West", "A", 40],
      ["Amount", "West Grand Total", "", 40],
      ["Units", "East", "A", 2],
      ["", "", "B", 3],
      ["Units", "East Grand Total", "", 5],
      ["", "West", "A", 5],
      ["Units", "West Grand Total", "", 5],
      ["Amount", "Grand Total", "", 70],
      ["Units", "Grand Total", "", 10],
    ]);

    const middle = buildPivotResult(f.workbook, {
      ...f.table,
      rowFields: [0, 1],
      columnFields: [],
      values,
      dataOnRows: true,
      dataPosition: 1,
      presentation: {
        layout: "tabular",
        subtotals: "bottom",
        repeatLabels: true,
        blankRows: false,
        rowHeaders: true,
        columnHeaders: true,
        bandedRows: false,
        bandedColumns: false,
      },
    });
    expect(middle.matrix).toEqual([
      ["Region", "Values", "Team", "Grand Total"],
      ["East", "Amount", "A", 10],
      ["East", "Amount", "B", 20],
      ["East", "Units", "A", 2],
      ["East", "Units", "B", 3],
      ["East Grand Total", "Amount", "", 30],
      ["East Grand Total", "Units", "", 5],
      ["West", "Amount", "A", 40],
      ["West", "Units", "A", 5],
      ["West Grand Total", "Amount", "", 40],
      ["West Grand Total", "Units", "", 5],
      ["Grand Total", "Amount", "", 70],
      ["Grand Total", "Units", "", 10],
    ]);

    const compact = buildPivotResult(f.workbook, {
      ...f.table,
      rowFields: [0],
      columnFields: [1],
      values,
      dataOnRows: true,
      presentation: {
        layout: "compact",
        subtotals: "off",
        repeatLabels: true,
        blankRows: false,
        rowHeaders: true,
        columnHeaders: true,
        bandedRows: false,
        bandedColumns: false,
      },
    });
    expect(compact.rowLabelColumns).toBe(1);
    expect(compact.rowIndents).toEqual([0, 0, 1, 1, 0, 1, 1, 0, 0]);
    expect(compact.matrix).toEqual([
      ["Region", "A", "B", "Grand Total"],
      ["East", null, null, null],
      ["Amount", 10, 20, 30],
      ["Units", 2, 3, 5],
      ["West", null, null, null],
      ["Amount", 40, 0, 40],
      ["Units", 5, 0, 5],
      ["Grand Total Amount", 50, 20, 70],
      ["Grand Total Units", 7, 3, 10],
    ]);
  });

  test("supports dataOnRows with empty rowFields without adding a cross-measure grand total", () => {
    const f = fixture();
    const result = buildPivotResult(f.workbook, {
      ...f.table,
      rowFields: [],
      columnFields: [1],
      dataOnRows: true,
      values: [
        { field: 2, aggregate: "sum", caption: "Amount" },
        { field: 3, aggregate: "sum", caption: "Units" },
      ],
    });
    expect(result.totalRow).toBeNull();
    expect(result.matrix).toEqual([
      ["Values", "Q1", "Q2", "Grand Total"],
      ["Amount", 70, 30, 100],
      ["Units", 10, 4, 14],
    ]);
  });

  test("applies per-row number formatting, grand total styles, details, and chart series via command", () => {
    const f = fixture();
    const table: SheetPivotTable = {
      ...f.table,
      dataOnRows: true,
      values: [
        { field: 2, aggregate: "sum", caption: "Amount", numberFormat: currency },
        { field: 3, aggregate: "sum", caption: "Share", display: { type: "percentOfTotal" } },
      ],
      reportLayout: {
        rowLabel: "Rows",
        columnLabel: "Columns",
        allLabel: "All",
        multipleLabel: "Multiple",
        fillColor: "#dce6f1",
        borderColor: "#8db4e2",
      },
    };
    const before = serializeWorkbook(f.workbook);
    executeWorkbookCommand(
      f.session,
      createSetPivotTableCommand(f.destination.id, table, { chartId: "data-rows-chart" }),
    );
    const installed = f.destination.pivotTables![0]!;
    expect(installed.resultLayout).toMatchObject({
      labelColumns: 2,
      headerRows: 2,
      seriesLabels: ["Q1", "Q2", "Grand Total"],
      rowMeasureIndices: [null, null, 0, 1, 0, 1, 0, 1],
    });
    expect(
      getCellStyle(f.destination, {
        row: installed.anchor.row + 2,
        column: installed.anchor.column + 2,
      })?.numberFormat,
    ).toEqual(currency);
    expect(
      getCellStyle(f.destination, {
        row: installed.anchor.row + 3,
        column: installed.anchor.column + 2,
      })?.numberFormat,
    ).toEqual({ kind: "custom", code: "0.00%" });
    expect(
      getCellStyle(f.destination, {
        row: installed.anchor.row + 6,
        column: installed.anchor.column + 2,
      }),
    ).toMatchObject({ fillColor: "#dce6f1", bold: true, numberFormat: currency });
    expect(
      getCellStyle(f.destination, {
        row: installed.anchor.row + 7,
        column: installed.anchor.column + 2,
      }),
    ).toMatchObject({
      fillColor: "#dce6f1",
      bold: true,
      numberFormat: { kind: "custom", code: "0.00%" },
    });

    expect(
      isPivotValueCell(installed, {
        row: installed.anchor.row + 2,
        column: installed.anchor.column + 2,
      }),
    ).toBe(true);
    expect(
      getPivotDetails(f.workbook, installed, {
        row: installed.anchor.row + 2,
        column: installed.anchor.column + 2,
      }).records,
    ).toEqual([
      ["East", "Q1", 10, 2],
      ["East", "Q1", 20, 3],
    ]);
    expect(
      getPivotDetails(f.workbook, installed, {
        row: installed.anchor.row + 7,
        column: installed.anchor.column + 4,
      }).records,
    ).toHaveLength(4);

    const drawing = f.destination.drawings![0] as SheetChartDrawing;
    const chartData = getSheetChartData(
      f.destination,
      drawing.chart,
      createSheetEvaluator(f.destination),
    );
    expect(chartData.categories).toEqual([
      "East / Amount",
      "East / Share",
      "West / Amount",
      "West / Share",
    ]);
    expect(chartData.series).toEqual([
      { name: "Q1", values: [30, 5 / 14, 40, 5 / 14] },
      { name: "Q2", values: [30, 4 / 14, null, null] },
    ]);

    const saved = serializeWorkbook(f.workbook);
    expect(serializeWorkbook(deserializeWorkbook(saved))).toEqual(saved);
    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(serializeWorkbook(f.workbook)).toEqual(before);
    expect(redoWorkbookCommand(f.session)).toBe(true);
    expect(serializeWorkbook(f.workbook)).toEqual(saved);
  });

  test("rejects invalid dataOnRows and out-of-range dataPosition", () => {
    const f = fixture();
    expect(() =>
      normalizePivotTable({
        ...f.table,
        dataOnRows: "yes" as unknown as boolean,
      }),
    ).toThrow(RangeError);
    expect(() =>
      normalizePivotTable({
        ...f.table,
        dataOnRows: true,
        dataPosition: -1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      normalizePivotTable({
        ...f.table,
        dataOnRows: true,
        dataPosition: 2,
      }),
    ).toThrow(RangeError);
  });
});
