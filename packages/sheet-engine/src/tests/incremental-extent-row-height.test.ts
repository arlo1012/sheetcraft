import { describe, expect, test, vi } from "vitest";
import {
  FULL_WORKBOOK_MUTATION,
  NON_CALC_WORKBOOK_MUTATION,
  mergeWorkbookCommandMutations,
  type WorkbookCommandMutation,
} from "@sheetcraft/core/commands";
import {
  DEFAULT_ROW_HEIGHT,
  createSheet,
  setCellContent,
  setCellStyle,
  setCellValue,
  setColumnWidth,
  setRowHeight,
  type Cell,
  type CellAddress,
} from "@sheetcraft/core/workbook";
import {
  getSheetContentExtent,
  measureSheetNonCellExtent,
  updateSheetContentExtent,
} from "../extent.js";
import {
  createAutoRowHeightCalculator,
  type AutoRowHeightInput,
  type TextMeasurer,
} from "../row-height.js";

const fixedMeasurer: TextMeasurer = {
  measure: (text, font) => Array.from(text).length * font.size,
};

describe("incremental sheet content extent", () => {
  test("updates extent in O(K) for added and interior deleted cells without rescanning", () => {
    const sheet = createSheet("Sheet1", "s1");
    setCellValue(sheet, { row: 10, column: 5 }, "edge");
    setCellValue(sheet, { row: 2, column: 2 }, "mid");

    const initialNonCell = measureSheetNonCellExtent(sheet);
    let state = {
      extent: getSheetContentExtent(sheet),
      nonCellExtent: initialNonCell,
    };
    expect(state.extent).toEqual({ rowCount: 11, columnCount: 6 });

    const keysSpy = vi.spyOn(sheet.cells, "keys");

    // Adding a cell expands without scanning existing keys.
    setCellValue(sheet, { row: 25, column: 12 }, 1);
    state = updateSheetContentExtent({
      sheet,
      previousExtent: state.extent,
      cachedNonCellExtent: state.nonCellExtent,
      changedCells: [{ row: 25, column: 12 }],
      nonCellChanged: false,
    });
    expect(state.extent).toEqual({ rowCount: 26, columnCount: 13 });
    expect(keysSpy).not.toHaveBeenCalled();

    // Deleting an interior cell keeps extent in O(1) without scanning.
    setCellContent(sheet, { row: 2, column: 2 }, null);
    state = updateSheetContentExtent({
      sheet,
      previousExtent: state.extent,
      cachedNonCellExtent: state.nonCellExtent,
      changedCells: [{ row: 2, column: 2 }],
      nonCellChanged: false,
    });
    expect(state.extent).toEqual({ rowCount: 26, columnCount: 13 });
    expect(keysSpy).not.toHaveBeenCalled();

    // Deleting the cell on the boundary triggers a rescan and shrinks accurately.
    setCellContent(sheet, { row: 25, column: 12 }, null);
    state = updateSheetContentExtent({
      sheet,
      previousExtent: state.extent,
      cachedNonCellExtent: state.nonCellExtent,
      changedCells: [{ row: 25, column: 12 }],
      nonCellChanged: false,
    });
    expect(state.extent).toEqual({ rowCount: 11, columnCount: 6 });
    expect(keysSpy).toHaveBeenCalledTimes(1);
  });

  test("skips cell rescan when nonCellExtent already covers the deleted cell boundary", () => {
    const sheet = createSheet("Sheet1", "s1");
    setRowHeight(sheet, 20, 40);
    setCellStyle(sheet, { row: 20, column: 3 }, { bold: true });

    const nonCellExtent = measureSheetNonCellExtent(sheet);
    const previousExtent = getSheetContentExtent(sheet);
    expect(previousExtent).toEqual({ rowCount: 21, columnCount: 4 });
    expect(nonCellExtent).toEqual({ rowCount: 21, columnCount: 1 });

    const keysSpy = vi.spyOn(sheet.cells, "keys");
    setCellStyle(sheet, { row: 20, column: 3 }, null);

    // Column boundary (3) shrinks so column triggers rescan, while row-only boundary stays covered.
    const next = updateSheetContentExtent({
      sheet,
      previousExtent,
      cachedNonCellExtent: nonCellExtent,
      changedCells: [{ row: 20, column: 3 }],
      nonCellChanged: false,
    });
    expect(next.extent).toEqual({ rowCount: 21, columnCount: 1 });
    expect(keysSpy).toHaveBeenCalledTimes(1);

    // Now delete a cell whose BOTH row and col are covered by a merge boundary -> zero scans.
    sheet.mergedCells.push({ start: { row: 30, column: 8 }, end: { row: 30, column: 10 } });
    setCellValue(sheet, { row: 30, column: 10 }, "merged");
    const mergedNonCell = measureSheetNonCellExtent(sheet);
    const mergedExtent = getSheetContentExtent(sheet);
    keysSpy.mockClear();

    setCellContent(sheet, { row: 30, column: 10 }, null);
    const afterMergeDelete = updateSheetContentExtent({
      sheet,
      previousExtent: mergedExtent,
      cachedNonCellExtent: mergedNonCell,
      changedCells: [{ row: 30, column: 10 }],
      nonCellChanged: false,
    });
    expect(afterMergeDelete.extent).toEqual({ rowCount: 31, columnCount: 11 });
    expect(keysSpy).not.toHaveBeenCalled();
  });

  test("recomputes nonCellExtent when nonCellChanged is true and handles shrinking non-cell boundaries", () => {
    const sheet = createSheet("Sheet1", "s1");
    setCellValue(sheet, { row: 5, column: 2 }, 42);
    setColumnWidth(sheet, 25, 150);
    sheet.mergedCells.push({ start: { row: 40, column: 0 }, end: { row: 40, column: 2 } });

    const cachedNonCell = measureSheetNonCellExtent(sheet);
    const previousExtent = getSheetContentExtent(sheet);
    expect(previousExtent).toEqual({ rowCount: 41, columnCount: 26 });

    // Remove both the far merge and column width.
    sheet.mergedCells = [];
    sheet.columnWidths.clear();

    const updated = updateSheetContentExtent({
      sheet,
      previousExtent,
      cachedNonCellExtent: cachedNonCell,
      changedCells: [],
      nonCellChanged: true,
    });
    expect(updated.nonCellExtent).toEqual({ rowCount: 1, columnCount: 1 });
    expect(updated.extent).toEqual(getSheetContentExtent(sheet));
    expect(updated.extent).toEqual({ rowCount: 6, columnCount: 3 });
  });
});

describe("incremental auto row height", () => {
  function makeInput(
    cells: Map<string, Cell>,
    overrides: Partial<AutoRowHeightInput> = {},
  ): AutoRowHeightInput {
    return {
      cells,
      getComputedValue: (_address, cell) =>
        cell.content?.kind === "literal" ? cell.content.value : null,
      columnWidths: new Map([
        [0, 42],
        [1, 120],
      ]),
      rowCount: 20,
      columnCount: 5,
      defaultFontFamily: "Test Sans",
      ...overrides,
    };
  }

  test("falls back to full reconcile initially, on delta.full, and on global config changes", () => {
    const measure = vi.fn(fixedMeasurer.measure);
    const calculator = createAutoRowHeightCalculator({ measure });
    const cells = new Map<string, Cell>([
      ["0:0", { content: { kind: "literal", value: "abcdefg" }, style: { wrapText: true } }],
      ["1:1", { content: { kind: "literal", value: "short" }, style: { wrapText: true } }],
    ]);

    const initial = calculator.reconcileIncremental(makeInput(cells), {});
    expect(initial).toEqual(calculator.reconcile(makeInput(cells)));
    const callsAfterBaseline = measure.mock.calls.length;

    // Empty incremental delta touches zero cells.
    const unchanged = calculator.reconcileIncremental(makeInput(cells), { changedCells: [] });
    expect(unchanged).toEqual(initial);
    expect(measure).toHaveBeenCalledTimes(callsAfterBaseline);

    // Mutating returned Map does not corrupt internal baseline.
    unchanged.set(0, 999);
    expect(calculator.reconcileIncremental(makeInput(cells), { changedCells: [] }).get(0)).toBe(
      initial.get(0),
    );

    // Global config change (defaultRowHeight / non-listed columnWidths) triggers full reconcile.
    const bumpedDefault = calculator.reconcileIncremental(
      makeInput(cells, { defaultRowHeight: 30 }),
      { changedCells: [] },
    );
    expect(bumpedDefault).toEqual(calculator.reconcile(makeInput(cells, { defaultRowHeight: 30 })));

    const unlistedCol = makeInput(cells, {
      columnWidths: new Map([
        [0, 30],
        [1, 120],
      ]),
    });
    const afterUnlisted = calculator.reconcileIncremental(unlistedCol, { changedCells: [] });
    expect(afterUnlisted.get(0)!).toBeGreaterThan(initial.get(0)!);
  });

  test("updates only changedCells and shrinks row heights accurately when cells are edited or deleted", () => {
    const cells = new Map<string, Cell>();
    for (let row = 0; row < 30; row += 1) {
      cells.set(`${row}:0`, {
        content: { kind: "literal", value: "abcdefg" },
        style: { wrapText: true },
      });
    }
    cells.set("0:1", {
      content: { kind: "literal", value: "x".repeat(20) },
      style: { wrapText: true, fontSize: 16 },
    });

    const getComputedValue = vi.fn((_address: CellAddress, cell: Readonly<Cell>) =>
      cell.content?.kind === "literal" ? cell.content.value : null,
    );
    const calculator = createAutoRowHeightCalculator(fixedMeasurer);
    const input = makeInput(cells, {
      rowCount: 40,
      columnWidths: new Map([
        [0, 42],
        [1, 42],
      ]),
      getComputedValue,
    });

    const baseline = calculator.reconcile(input);
    const row0Initial = baseline.get(0)!;
    const row1Initial = baseline.get(1)!;
    expect(row0Initial).toBeGreaterThan(row1Initial);

    getComputedValue.mockClear();

    // Deleting the taller cell (0:1) shrinks row 0 down to the height of (0:0), visiting only (0:1).
    cells.delete("0:1");
    const afterDeleteTall = calculator.reconcileIncremental(input, {
      changedCells: [{ row: 0, column: 1 }],
    });
    expect(getComputedValue).not.toHaveBeenCalled();
    expect(afterDeleteTall.get(0)).toBe(row1Initial);
    expect(afterDeleteTall).toEqual(createAutoRowHeightCalculator(fixedMeasurer).reconcile(input));

    // Changing (0:0) to plain short text drops row 0 out of rowHeights.
    getComputedValue.mockClear();
    cells.set("0:0", { content: { kind: "literal", value: "ok" } });
    const afterPlain = calculator.reconcileIncremental(input, {
      changedCells: [{ row: 0, column: 0 }],
    });
    expect(getComputedValue).toHaveBeenCalledTimes(1);
    expect(afterPlain.has(0)).toBe(false);
    expect(afterPlain.get(1)).toBe(row1Initial);

    // Clear resets baseline; next incremental reconcile rebuilds cleanly.
    calculator.clear();
    expect(calculator.reconcileIncremental(input, { changedCells: [] })).toEqual(afterPlain);
  });

  test("re-evaluates only column-indexed cells when changedColumns shrinks or widens a column", () => {
    const cells = new Map<string, Cell>([
      ["0:0", { content: { kind: "literal", value: "abcdefg" }, style: { wrapText: true } }],
      // Initially fits on one line at width 200, so height === DEFAULT_ROW_HEIGHT, yet still indexed in columnCells!
      ["2:1", { content: { kind: "literal", value: "hello world" }, style: { wrapText: true } }],
      ["3:1", { content: { kind: "literal", value: "plain" } }],
    ]);
    const getComputedValue = vi.fn((_address: CellAddress, cell: Readonly<Cell>) =>
      cell.content?.kind === "literal" ? cell.content.value : null,
    );
    const calculator = createAutoRowHeightCalculator(fixedMeasurer);
    const columnWidths = new Map([
      [0, 42],
      [1, 200],
    ]);
    const input = makeInput(cells, { columnWidths, getComputedValue });

    const baseline = calculator.reconcile(input);
    expect(baseline.has(2)).toBe(false);
    getComputedValue.mockClear();

    // Narrow column 1: (2:1) now wraps and grows row 2, while (0:0) is untouched.
    columnWidths.set(1, 42);
    const narrowed = calculator.reconcileIncremental(input, { changedColumns: [1] });
    expect(getComputedValue).toHaveBeenCalledTimes(1);
    expect(getComputedValue.mock.calls[0]?.[0]).toEqual({ row: 2, column: 1 });
    expect(narrowed.get(2)!).toBeGreaterThan(DEFAULT_ROW_HEIGHT);
    expect(narrowed).toEqual(createAutoRowHeightCalculator(fixedMeasurer).reconcile(input));

    // Widen column 1 back: (2:1) unwraps and row 2 returns to default.
    getComputedValue.mockClear();
    columnWidths.set(1, 200);
    const widened = calculator.reconcileIncremental(input, { changedColumns: [1] });
    expect(getComputedValue).toHaveBeenCalledTimes(1);
    expect(widened.has(2)).toBe(false);
  });

  test("merges bounded WorkbookCommandMutation delta hints cleanly", () => {
    const cellA: WorkbookCommandMutation = {
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: "s1", address: { row: 0, column: 0 } }],
      layoutStable: false,
      changedCells: [{ sheetId: "s1", row: 0, column: 0 }],
      nonCellChanged: false,
    };
    const cellB: WorkbookCommandMutation = {
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: "s1", address: { row: 1, column: 2 } }],
      layoutStable: false,
      changedCells: [
        { sheetId: "s1", row: 0, column: 0 },
        { sheetId: "s1", row: 1, column: 2 },
      ],
      changedDimensionAxis: { sheetId: "s1", axis: "column", indexes: [2] },
      nonCellChanged: false,
    };

    expect(mergeWorkbookCommandMutations(cellA, cellB)).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [
        { sheetId: "s1", address: { row: 0, column: 0 } },
        { sheetId: "s1", address: { row: 1, column: 2 } },
      ],
      layoutStable: false,
      changedCells: [
        { sheetId: "s1", row: 0, column: 0 },
        { sheetId: "s1", row: 1, column: 2 },
      ],
      changedDimensionAxis: { sheetId: "s1", axis: "column", indexes: [2] },
      nonCellChanged: false,
    });

    // Merging with legacy unbounded mutation drops bounded changedCells and stays conservative.
    expect(mergeWorkbookCommandMutations(cellA, NON_CALC_WORKBOOK_MUTATION)).toEqual({
      calculationInvalidation: "cells",
      changedContentCells: [{ sheetId: "s1", address: { row: 0, column: 0 } }],
      layoutStable: false,
    });
    expect(mergeWorkbookCommandMutations(cellA, FULL_WORKBOOK_MUTATION)).toEqual(
      FULL_WORKBOOK_MUTATION,
    );
  });
});
