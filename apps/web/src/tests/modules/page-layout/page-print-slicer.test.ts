import { describe, expect, test, vi } from "vitest";
import { createThemedTableStyles } from "@sheetcraft/core/table-styles";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import type { SheetSlicerDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
  type SheetTable,
} from "@sheetcraft/core/workbook";
import { createPrintShapeMetrics } from "../../../modules/page-layout/page-print-shapes";
import {
  capturePrintWidgets,
  paintPrintWidget,
} from "../../../modules/page-layout/page-print-widgets";
import { createCanvasImageCache } from "../../../shared/images/canvas-image-cache";

function createMockContext() {
  const calls: { fillText: string[] } = { fillText: [] };
  const context = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn((text: string) => {
      calls.fillText.push(text);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { context, calls };
}

function makeSlicer(overrides?: Partial<SheetSlicerDrawing>): SheetSlicerDrawing {
  return {
    id: "slicer-1",
    kind: "slicer",
    name: "Region",
    slicer: { tableId: "table-1", columnId: "c-region", caption: "Territory", columns: 2 },
    anchor: { row: 0, column: 2 },
    offsetX: 8,
    offsetY: 8,
    width: 200,
    height: 160,
    text: "",
    shape: "rectangle",
    fill: "#ffffff",
    stroke: "#5b9bd5",
    strokeWidth: 1,
    color: "#202124",
    fontSize: 12,
    bold: false,
    italic: false,
    rotation: 0,
    ...overrides,
  };
}

describe("slicer print & PDF rendering", () => {
  test("captures visible table slicers with state, including headerless filtered slicers", () => {
    const workbook = createWorkbook({ id: "print-slicer", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Region" });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: "North" });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "South" });
    const table: SheetTable = {
      id: "table-1",
      name: "Orders",
      range: { start: { row: 0, column: 0 }, end: { row: 2, column: 0 } },
      style: createThemedTableStyles()[0]!,
      headerRow: true,
      totalRow: false,
      bandedRows: true,
      bandedColumns: false,
      firstColumn: false,
      lastColumn: false,
      filterButton: true,
      filter: null,
      columns: [{ id: "c-region", name: "Region" }],
    };
    sheet.tables = [table];
    table.filter = {
      range: table.range,
      columns: [{ column: 0, allowedValues: [{ kind: "string", value: "North" }] }],
    };
    sheet.drawings = [
      makeSlicer(),
      makeSlicer({
        id: "headerless-slicer",
        slicer: { tableId: "table-1", columnId: "c-region", showHeader: false },
      }),
    ];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    expect(widgets).toHaveLength(2);
    expect(widgets[0]!.drawing.id).toBe("slicer-1");
    expect(widgets[0]!.slicerState?.filtered).toBe(true);
    expect(widgets[0]!.slicerState?.items.map((item) => item.value)).toEqual([
      { kind: "string", value: "North" },
      { kind: "string", value: "South" },
    ]);

    const { context, calls } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(calls.fillText).toContain("Territory");
    expect(calls.fillText).toContain("North");
    expect(calls.fillText).toContain("South");
  });

  test("renders fallback text when the slicer source table is missing", () => {
    const workbook = createWorkbook({ id: "print-slicer-missing", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    sheet.drawings = [makeSlicer({ slicer: { tableId: "gone", columnId: "c1" } })];

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const metrics = createPrintShapeMetrics(sheet, evaluator);
    const widgets = capturePrintWidgets(sheet, evaluator, metrics);
    expect(widgets).toHaveLength(1);
    expect(widgets[0]!.slicerState).toBeUndefined();

    const { context, calls } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet,
      evaluator,
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(calls.fillText).toContain("Region");
    expect(calls.fillText).toContain("Slicer source unavailable");
  });

  test("captures and paints pivot slicers when workbook is provided", () => {
    const workbook = createWorkbook({ id: "print-pivot-slicer", sheetId: "data-sheet" });
    const dataSheet = getActiveSheet(workbook);
    setCellContent(dataSheet, { row: 0, column: 0 }, { kind: "literal", value: "Category" });
    setCellContent(dataSheet, { row: 0, column: 1 }, { kind: "literal", value: "Amount" });
    setCellContent(dataSheet, { row: 1, column: 0 }, { kind: "literal", value: "Hardware" });
    setCellContent(dataSheet, { row: 1, column: 1 }, { kind: "literal", value: 120 });
    setCellContent(dataSheet, { row: 2, column: 0 }, { kind: "literal", value: "Software" });
    setCellContent(dataSheet, { row: 2, column: 1 }, { kind: "literal", value: 240 });

    const reportSheet = createSheet("Report", "report-sheet");
    insertSheet(workbook, reportSheet);
    const pivot: SheetPivotTable = {
      id: "pivot-1",
      name: "SalesPivot",
      sourceSheetId: dataSheet.id,
      source: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
      anchor: { row: 0, column: 0 },
      outputRange: null,
      rowFields: [0],
      columnFields: [],
      values: [{ field: 1, aggregate: "sum", caption: "Sum of Amount" }],
      filters: [],
      includeHidden: false,
      sort: "source",
      rowTotals: true,
      columnTotals: true,
      totalLabel: "Total",
      emptyLabel: "(blank)",
    };
    reportSheet.pivotTables = [pivot];
    reportSheet.drawings = [
      makeSlicer({
        id: "pivot-slicer-1",
        name: "Category",
        slicer: { pivotTableId: "pivot-1", fieldIndex: 0, caption: "Pivot Category" },
      }),
    ];

    const evaluator = createWorkbookEvaluator(workbook, reportSheet.id);
    const metrics = createPrintShapeMetrics(reportSheet, evaluator);
    const widgets = capturePrintWidgets(
      reportSheet,
      evaluator,
      metrics,
      (id) => workbook.sheets.get(id),
      workbook,
    );
    expect(widgets).toHaveLength(1);
    expect(widgets[0]!.slicerState?.kind).toBe("pivot");
    expect(widgets[0]!.slicerState?.items.map((item) => item.value)).toEqual([
      { kind: "string", value: "Hardware" },
      { kind: "string", value: "Software" },
    ]);

    const { context, calls } = createMockContext();
    paintPrintWidget(context, widgets[0]!, {
      viewport: { x: 0, y: 0, width: 1000, height: 1000 },
      sheet: reportSheet,
      evaluator,
      resolveSheet: (id) => workbook.sheets.get(id),
      revision: 1,
      images: createCanvasImageCache(() => {}),
      locale: "en-US",
      dateSystem: "1900",
    });
    expect(calls.fillText).toContain("Pivot Category");
    expect(calls.fillText).toContain("Hardware");
    expect(calls.fillText).toContain("Software");
  });
});
