import { describe, expect, test, vi } from "vitest";
import { reactive, ref } from "vue";
import {
  createSheet,
  createSheetEvaluator,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellStyle,
  setCellValue,
} from "@sheetcraft/core/workbook";
import type { SheetTable } from "@sheetcraft/core/workbook";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import { DEFAULT_WORKBOOK_THEME, resolveThemeFontFamily } from "@sheetcraft/core/workbook-theme";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import {
  createAutoRowHeightCalculator,
  type AutoRowHeightInput,
} from "@sheetcraft/sheet-engine/row-height";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { getCellValuePresentationForGrid } from "../../../../modules/sheet-rendering/cell-value-presentation";
import {
  createCellPresentationCache,
  createSheetCanvasScene,
} from "../../../../modules/sheet-rendering/canvas/cell-scene";
import {
  createSheetDisplaySnapshot,
  getSnapshotFormulaAddresses,
  useSheetDisplaySnapshot,
  type SheetMutationDelta,
} from "../../../../modules/sheet-rendering/canvas/sheet-display-snapshot";

function createLayout(scrollY = 0) {
  const geometry = createSheetGeometry({ rowCount: 120, columnCount: 10 });
  const rows = createRowVisibilityIndex({ rowCount: 120, defaultRowHeight: 24 });
  return createSheetViewportLayout({
    geometry,
    rows,
    viewportSize: { width: 288, height: 120 },
    bodyScrollPosition: { x: 0, y: scrollY },
    freeze: { rows: 0, columns: 0 },
    mergeResolver: { getRangeAt: () => undefined },
  });
}

function paintScene(display: ReturnType<typeof createSheetDisplaySnapshot>, scrollY = 0) {
  return createSheetCanvasScene({
    display,
    layout: createLayout(scrollY),
    columnCount: 10,
    locale: "en-US",
    dateSystem: "1900",
    fontRevision: 0,
    cache: createCellPresentationCache({ measure: (text) => text.length * 7 }),
  });
}

describe("Sheet display snapshot", () => {
  test("reuses only the sparse inputs and rebuilds formulas, projections and their extent", () => {
    const sheet = createSheet("Display", "snapshot");
    const revision = ref(1);
    const a1 = { row: 0, column: 0 };
    const b1 = { row: 0, column: 1 };
    for (let column = 0; column < 10; column++) setCellValue(sheet, { row: 0, column }, 1);
    setCellContent(sheet, b1, { kind: "formula", formula: { source: "=SEQUENCE(A1)" } });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "formula", formula: { source: "=A1*2" } });
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => createSheetEvaluator(sheet),
      getRevision: () => revision.value,
      getStructureRevision: () => 1,
    });
    const first = display.value;
    expect(first.autoRowHeightCells.size).toBe(2);
    setCellValue(sheet, a1, 4);
    revision.value++;
    const expanded = display.value;
    expect(expanded.getComputedValue({ row: 0, column: 2 })).toBe(8);
    expect(expanded.getSpill({ row: 3, column: 1 })?.value).toBe(4);
    expect(expanded.autoRowHeightCells).toBe(sheet.cells);
    expect(expanded.contentExtent.rowCount).toBe(4);
    expect(first.contentExtent.rowCount).toBe(1);
    setCellValue(sheet, a1, 1);
    revision.value++;
    expect(display.value.contentExtent.rowCount).toBe(1);
    expect(display.value.getSpill({ row: 3, column: 1 })).toBeUndefined();
    expect(display.value.autoRowHeightCells).toBe(first.autoRowHeightCells);
  });
  test("keeps sparse formula inputs while a filter grows and shrinks the extent", () => {
    const sheet = createSheet("Filter", "sheet");
    for (let row = 0; row < 20; row++) setCellValue(sheet, { row, column: 0 }, row + 1);
    const start = { row: 0, column: 0 };
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1*2" } });
    const revision = ref(1);
    const evaluator = createSheetEvaluator(sheet);
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => evaluator,
      getRevision: () => revision.value,
      getStructureRevision: () => revision.value,
      getMutationDelta: (_, fromRevision, toRevision) => ({
        fromRevision,
        toRevision,
        full: false,
        nonCellChanged: true,
        changedCells: [],
        changedFormulaCells: toRevision < 4 ? [] : undefined,
        changedWidthColumns: [],
        changedHeightRows: [],
      }),
    });
    const first = display.value;
    const scan = vi.spyOn(sheet.cells, Symbol.iterator);
    const read = vi.spyOn(evaluator, "getComputedValue");
    sheet.filter = { range: { start, end: { row: 24, column: 4 } }, columns: [] };
    revision.value++;
    expect(display.value.contentExtent).toEqual({ rowCount: 25, columnCount: 5 });
    expect(scan).not.toHaveBeenCalled();
    expect(display.value.autoRowHeightCells).toBe(first.autoRowHeightCells);
    sheet.filter = null;
    revision.value++;
    expect(display.value.contentExtent).toEqual(first.contentExtent);
    expect(display.value.autoRowHeightCells).toBe(first.autoRowHeightCells);
    expect(read).not.toHaveBeenCalled();

    // Without a complete calculation report the result must be read again.
    revision.value++;
    expect(display.value.contentExtent).toEqual(first.contentExtent);
    expect(read).toHaveBeenCalledWith({ row: 0, column: 1 });
  });

  test("matches full row heights while skipping plain numbers after edits", () => {
    const workbook = createWorkbook({ id: "test", sheetId: "snapshot" });
    const sheet = getActiveSheet(workbook);
    const other = createSheet("Other", "other");
    insertSheet(workbook, other);
    for (let row = 0; row < 1000; row++) setCellValue(sheet, { row, column: 0 }, row);
    const a1 = { row: 0, column: 0 };
    const calculator = () => createAutoRowHeightCalculator({ measure: (text) => text.length * 7 });
    const filtered = calculator();
    function check(revision: number, expectedFormats: number) {
      const evaluator = createWorkbookEvaluator(workbook, sheet.id);
      const display = createSheetDisplaySnapshot({ sheet, evaluator, revision });
      let formatted = 0;
      const input: AutoRowHeightInput = {
        cells: display.autoRowHeightCells,
        ...display.contentExtent,
        columnWidths: sheet.columnWidths,
        defaultRowHeight: sheet.defaultRowHeight,
        getComputedValue: evaluator.getComputedValue,
        getCellStyle: display.getCellStyle,
        formatPresentation(address, cell, value) {
          formatted++;
          return getCellValuePresentationForGrid(
            value,
            display.getCellStyle(address),
            "en-US",
            "1900",
            cell.content,
          );
        },
      };
      const heights = filtered.reconcile(input);
      expect(formatted).toBe(expectedFormats);
      expect(heights).toEqual(calculator().reconcile({ ...input, cells: sheet.cells }));
      expect(formatted).toBe(expectedFormats + sheet.cells.size);
      return heights;
    }

    expect(check(1, 0).size).toBe(0);
    setCellValue(sheet, a1, -123.45);
    expect(check(2, 0).size).toBe(0);
    setCellStyle(sheet, a1, { fontSize: 40 });
    setCellValue(other, a1, "one\ntwo");
    setCellContent(
      sheet,
      { row: 1, column: 0 },
      { kind: "formula", formula: { source: "=Other!A1" } },
    );
    sheet.hiddenRows = new Set([1]);
    expect(check(3, 2).size).toBe(2);
    setCellValue(other, a1, "one");
    setCellStyle(sheet, a1, undefined);
    expect(check(4, 1).size).toBe(0);
    sheet.defaultRowHeight = 16;
    expect(check(5, 1000).size).toBe(1000);
    sheet.defaultRowHeight = 24;
    sheet.conditionalFormats = [
      {
        id: "negative",
        anchor: a1,
        ranges: [{ start: a1, end: a1 }],
        condition: { kind: "cellValue", operator: "lessThan", value: 0 },
        style: { fontSize: 40 },
      },
    ];
    expect(check(6, 1000).size).toBe(1);

    const rule = sheet.conditionalFormats[0]!;
    sheet.conditionalFormats = [{ ...rule, style: { fillColor: "#FDE68A", textColor: "#AA0000" } }];
    expect(check(7, 1).size).toBe(0);
    setCellValue(other, a1, "one\ntwo");
    expect(check(8, 1).size).toBe(1);
    sheet.conditionalFormats = [
      {
        ...rule,
        style: { numberFormat: { kind: "number", fractionDigits: 2 }, fillColor: "#FDE68A" },
      },
    ];
    expect(check(9, 1000).size).toBe(1);
    sheet.defaultRowHeight = 16;
    sheet.conditionalFormats = [{ ...rule, style: { fillColor: "#FDE68A" } }];
    expect(check(10, 1000).size).toBe(1000);
  });

  test("skips plain text and booleans but keeps line separators, font runs and styles", () => {
    const sheet = createSheet("Text", "text");
    const snapshot = () =>
      createSheetDisplaySnapshot({ sheet, evaluator: createSheetEvaluator(sheet) });
    for (let row = 0; row < 12; row++) setCellValue(sheet, { row, column: 0 }, `商品 🧑‍💻 ${row}`);
    setCellValue(sheet, { row: 0, column: 1 }, true);
    setCellValue(sheet, { row: 1, column: 1 }, false);
    sheet.hiddenRows = new Set([0, 1]);
    const plain = snapshot();
    expect(plain.autoRowHeightCells.size).toBe(0);
    expect(plain.getComputedValue({ row: 0, column: 0 })).toBe("商品 🧑‍💻 0");
    expect(plain.getComputedValue({ row: 1, column: 1 })).toBe(false);

    const breaks = ["\r", "\n", "\r\n", "\v", "\f", "\u0085", "\u2028", "\u2029"];
    breaks.forEach((separator, row) => setCellValue(sheet, { row, column: 2 }, `a${separator}b`));
    setCellContent(
      sheet,
      { row: 0, column: 3 },
      {
        kind: "literal",
        value: "文字",
        fontRuns: [{ start: 0, end: 1, fontFamily: "宋体" }],
      },
    );
    setCellStyle(sheet, { row: 1, column: 0 }, { fontFamily: "Arial", fontSize: 32 });
    expect([...snapshot().autoRowHeightCells.keys()]).toEqual([
      "1:0",
      ...breaks.map((_, row) => `${row}:2`),
      "0:3",
    ]);
    sheet.defaultRowHeight = 16;
    expect(snapshot().autoRowHeightCells).toBe(sheet.cells);
    sheet.defaultRowHeight = 24;
    sheet.duplicateRules = [
      {
        id: "dup",
        kind: "highlight",
        fillColor: "#123456",
        range: { start: { row: 0, column: 0 }, end: { row: 11, column: 0 } },
      },
    ];
    expect(snapshot().autoRowHeightCells).toBe(sheet.cells);
  });

  test("refreshes height candidates on replacement, revision and isolated nested changes", () => {
    const sheet = reactive(createSheet("Snapshot", "snapshot"));
    const revision = ref<number | undefined>(1);
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => createSheetEvaluator(sheet),
      getRevision: () => revision.value,
    });
    const address = { row: 0, column: 0 };
    setCellValue(sheet, address, 42);
    expect(display.value.autoRowHeightCells.size).toBe(0);
    setCellValue(sheet, address, "one\ntwo");
    expect(display.value.autoRowHeightCells.size).toBe(1);
    const cell = sheet.cells.get("0:0")!;
    cell.content = { kind: "literal", value: 42 };
    revision.value = 2;
    expect(display.value.autoRowHeightCells.size).toBe(0);
    revision.value = undefined;
    expect(display.value.autoRowHeightCells.size).toBe(0);
    cell.content = { kind: "literal", value: "one" };
    expect(display.value.autoRowHeightCells.size).toBe(0);
    cell.content.value = "one\ntwo";
    expect(display.value.autoRowHeightCells.size).toBe(1);
    cell.content.value = "one";
    expect(display.value.autoRowHeightCells.size).toBe(0);
    cell.style = { fontSize: 30 };
    expect(display.value.autoRowHeightCells.size).toBe(1);
  });

  test("invalidates an isolated display when only the row baseline changes", () => {
    const sheet = reactive(createSheet("Snapshot", "snapshot"));
    const evaluator = createSheetEvaluator(sheet);
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => evaluator,
    });
    const before = display.value;
    sheet.defaultRowHeight = 20;
    const imported = display.value;
    expect(imported).not.toBe(before);
    expect(imported.sheet.defaultRowHeight).toBe(20);
    sheet.defaultRowHeight = 24;
    expect(display.value).not.toBe(imported);
    expect(sheet.rowHeights.size).toBe(0);
  });

  test("resolves live theme colors and multilingual fonts without rewriting direct formatting", () => {
    const sheet = createSheet("Theme", "theme");
    const theme = {
      ...DEFAULT_WORKBOOK_THEME,
      bodyFont: "Calibri",
      fonts: { name: "Custom", headingEastAsia: "黑体", bodyEastAsia: "宋体" },
    };
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "Hello 世界" },
      style: { fillColor: "#abcdef", fillColorTheme: { slot: "accent1" }, fontTheme: "major" },
    });
    sheet.cells.set("0:1", {
      content: { kind: "literal", value: "Fixed" },
      style: { fillColor: "#123456", fontFamily: "Arial" },
    });
    const display = createSheetDisplaySnapshot({
      sheet,
      theme,
      evaluator: createSheetEvaluator(sheet),
    });
    expect(display.getCellStyle({ row: 0, column: 0 })).toMatchObject({
      fillColor: theme.accentColors[0],
      fontFamily: resolveThemeFontFamily(theme, "major"),
    });
    expect(display.getCellStyle({ row: 0, column: 1 })).toMatchObject({
      fillColor: "#123456",
      fontFamily: "Arial",
    });
    expect(display.getCellStyle({ row: 1, column: 0 })?.fontFamily).toBe(
      resolveThemeFontFamily(theme, "minor"),
    );
    expect(sheet.cells.get("0:0")?.style?.fillColor).toBe("#abcdef");
  });

  test("layers table styles, direct cell formatting and conditional formatting in order", () => {
    const sheet = createSheet("Table", "table");
    const table: SheetTable = {
      id: "sales",
      name: "Sales",
      range: { start: { row: 0, column: 0 }, end: { row: 3, column: 1 } },
      columns: [
        { id: "region", name: "Region" },
        { id: "amount", name: "Amount" },
      ],
      style: createBuiltinTableStyles().find((style) => style.id === "table-light-9")!,
      headerRow: true,
      totalRow: false,
      firstColumn: false,
      lastColumn: false,
      bandedRows: true,
      bandedColumns: false,
      filterButton: true,
      filter: null,
    };
    sheet.tables = [table];
    setCellValue(sheet, { row: 1, column: 1 }, 12);
    const tableDisplay = createSheetDisplaySnapshot({
      sheet,
      evaluator: createSheetEvaluator(sheet),
    });
    expect(tableDisplay.autoRowHeightCells).toBe(sheet.cells);
    sheet.cells.set("0:0", { content: { kind: "literal", value: "Region" } });
    sheet.cells.set("1:0", {
      content: { kind: "literal", value: 10 },
      style: { fillColor: "#f79646" },
    });
    sheet.cells.set("2:0", {
      content: { kind: "literal", value: 20 },
      style: { fillColor: "#f79646" },
    });
    sheet.conditionalFormats = [
      {
        id: "high",
        ranges: [{ start: { row: 2, column: 0 }, end: { row: 2, column: 0 } }],
        anchor: { row: 2, column: 0 },
        condition: { kind: "cellValue", operator: "greaterThan", value: 15 },
        style: { fillColor: "#c0504d" },
      },
    ];
    const display = createSheetDisplaySnapshot({ sheet, evaluator: createSheetEvaluator(sheet) });
    expect(display.getCellStyle({ row: 0, column: 0 })?.fillColor).toBe("#4f81bd");
    expect(display.getCellStyle({ row: 1, column: 0 })?.fillColor).toBe("#f79646");
    expect(display.getCellStyle({ row: 2, column: 0 })?.fillColor).toBe("#c0504d");
    expect(sheet.cells.get("0:0")?.style).toBeUndefined();
  });
  test("evaluates document formulas once and does not rescan them for viewport scenes", () => {
    const sheet = createSheet("Snapshot", "snapshot");
    for (let row = 80; row < 100; row += 1) {
      setCellContent(sheet, { row, column: 0 }, { kind: "formula", formula: { source: "=1" } });
    }
    const evaluator = createSheetEvaluator(sheet);
    const evaluate = vi.spyOn(evaluator, "getComputedValue");
    const spills = vi.spyOn(evaluator, "getSpillProjections");
    const display = createSheetDisplaySnapshot({ sheet, evaluator, revision: 1 });
    expect(evaluate).toHaveBeenCalledTimes(20);
    expect(spills).toHaveBeenCalledTimes(1);

    evaluate.mockClear();
    spills.mockClear();
    paintScene(display);
    paintScene(display, 24);

    expect(spills).not.toHaveBeenCalled();
    for (let row = 80; row < 100; row += 1) {
      expect(evaluate).not.toHaveBeenCalledWith({ row, column: 0 });
    }
  });

  test("refreshes both spill display and reachable extent for a document revision", () => {
    const sheet = createSheet("Snapshot", "snapshot");
    setCellValue(sheet, { row: 0, column: 0 }, 42);
    setCellContent(
      sheet,
      { row: 99, column: 0 },
      {
        kind: "formula",
        formula: { source: "=SEQUENCE(2)" },
      },
    );
    const before = createSheetDisplaySnapshot({
      sheet,
      evaluator: createSheetEvaluator(sheet),
      revision: 1,
    });
    expect(before.contentExtent.rowCount).toBe(101);
    expect(before.autoRowHeightCells).toBe(sheet.cells);
    expect(before.getSpill({ row: 100, column: 0 })?.value).toBe(2);

    setCellContent(
      sheet,
      { row: 99, column: 0 },
      {
        kind: "formula",
        formula: { source: "=SEQUENCE(4)" },
      },
    );
    const after = createSheetDisplaySnapshot({
      sheet,
      evaluator: createSheetEvaluator(sheet),
      revision: 2,
    });
    expect(after.contentExtent.rowCount).toBe(103);
    expect(after.getSpill({ row: 102, column: 0 })?.value).toBe(4);
  });

  test("tracks sparse document mutations when a Grid fixture has no workbook revision", () => {
    const sheet = reactive(createSheet("Snapshot", "snapshot"));
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => createSheetEvaluator(sheet),
    });
    expect(display.value.contentExtent.rowCount).toBe(1);

    setCellContent(
      sheet,
      { row: 99, column: 0 },
      {
        kind: "formula",
        formula: { source: "=SEQUENCE(3)" },
      },
    );
    expect(display.value.contentExtent.rowCount).toBe(102);
    expect(display.value.getSpill({ row: 101, column: 0 })?.value).toBe(3);
  });

  test("uses bounded mutation deltas without rescanning sheet cells and shrinks spills accurately", () => {
    const sheet = createSheet("Delta", "delta");
    for (let row = 0; row < 200; row += 1) {
      setCellValue(sheet, { row, column: 0 }, row + 1);
    }
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1*2" } });
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=SEQUENCE(5)" } },
    );

    const revision = ref(1);
    const structureRevision = ref(1);
    const deltas = new Map<string, SheetMutationDelta>();
    const display = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => createSheetEvaluator(sheet),
      getRevision: () => revision.value,
      getStructureRevision: () => structureRevision.value,
      getMutationDelta: (_sheetId, fromRevision, toRevision) =>
        deltas.get(`${fromRevision}->${toRevision}`),
    });

    expect(display.value.getComputedValue({ row: 0, column: 1 })).toBe(2);
    expect(display.value.contentExtent.rowCount).toBe(200);
    expect(getSnapshotFormulaAddresses(display.value)).toHaveLength(2);

    const cellsIterSpy = vi.spyOn(sheet.cells, Symbol.iterator);

    // Edit A1 and replace SEQUENCE(5) with scalar 10 (causes structural change + spill shrink)
    setCellValue(sheet, { row: 0, column: 0 }, 50);
    setCellValue(sheet, { row: 1, column: 1 }, 10);
    deltas.set("1->2", {
      fromRevision: 1,
      toRevision: 2,
      full: false,
      nonCellChanged: false,
      changedCells: [
        { row: 0, column: 0 },
        { row: 1, column: 1 },
      ],
      changedWidthColumns: [],
      changedHeightRows: [],
    });
    structureRevision.value = 2;
    revision.value = 2;

    expect(display.value.getComputedValue({ row: 0, column: 1 })).toBe(100);
    expect(display.value.getSpill({ row: 2, column: 1 })).toBeUndefined();
    expect(getSnapshotFormulaAddresses(display.value)).toEqual([{ row: 0, column: 1 }]);
    expect(cellsIterSpy).not.toHaveBeenCalled();

    // Extend beyond row 200 incrementally
    setCellStyle(sheet, { row: 250, column: 0 }, { bold: true });
    deltas.set("2->3", {
      fromRevision: 2,
      toRevision: 3,
      full: false,
      nonCellChanged: false,
      changedCells: [{ row: 250, column: 0 }],
      changedWidthColumns: [],
      changedHeightRows: [],
    });
    structureRevision.value = 3;
    revision.value = 3;

    expect(display.value.contentExtent.rowCount).toBe(251);
    expect(display.value.autoRowHeightCells.has("250:0")).toBe(true);
    expect(cellsIterSpy).not.toHaveBeenCalled();

    // Full delta triggers full scan fallback
    deltas.set("3->4", {
      fromRevision: 3,
      toRevision: 4,
      full: true,
      nonCellChanged: true,
      changedCells: [],
      changedWidthColumns: [],
      changedHeightRows: [],
    });
    structureRevision.value = 4;
    revision.value = 4;

    void display.value;
    expect(cellsIterSpy).toHaveBeenCalledTimes(1);
  });
});
