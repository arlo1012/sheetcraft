import { describe, expect, test, vi } from "vitest";
import { createWorkbookCalculationSession } from "../../../formula/calculation-session.js";
import {
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
} from "../../../workbook.js";
import { createTestWorkbook } from "../../helpers.js";

const at = (column: number, row = 0) => ({ row, column });

function fixture() {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  const formula = (column: number, source: string) =>
    setCellContent(sheet, at(column), { kind: "formula", formula: { source } });
  const read = (...columns: number[]) =>
    columns.map((column) => session.getEvaluator(sheet.id).getComputedValue(at(column)));
  return { workbook, sheet, session, formula, read };
}

describe("targeted formula invalidation", () => {
  test("reports transitive cached dependents only when the whole change fits the budget", () => {
    const { sheet, session, formula, read } = fixture();
    const change = (column: number) => ({ sheetId: sheet.id, address: at(column) });
    setCellValue(sheet, at(0), 1);
    formula(1, "=A1*2");
    formula(2, "=B1+3");
    formula(3, "=E1+1");
    expect(read(2, 3)).toEqual([5, 1]);
    setCellValue(sheet, at(0), 4);
    expect(session.invalidateCells([change(0)], 3)).toEqual([change(0), change(1), change(2)]);
    expect(read(2)).toEqual([11]);
    setCellValue(sheet, at(0), 5);
    expect(session.invalidateCells([change(0)], 2)).toBeUndefined();
    expect(read(2)).toEqual([13]);
    formula(0, "=SEQUENCE(2)");
    expect(session.invalidateCells([change(0)], 99)).toBeUndefined();
  });

  test("avoids rediscovering spill roots on scalar edits but discovers a newly inserted array", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 2);
    formula(1, "=A1*2");
    expect(read(1, 2)).toEqual([4, null]);
    const scan = vi.spyOn(sheet.cells, Symbol.iterator);
    try {
      setCellValue(sheet, at(0), 5);
      session.invalidateCells([{ sheetId: sheet.id, address: at(0) }]);
      expect(read(1, 2)).toEqual([10, null]);
      expect(scan).not.toHaveBeenCalled();
      formula(1, "=SEQUENCE(1,2)");
      session.invalidateCells([{ sheetId: sheet.id, address: at(1) }]);
      // Read the projection first. A stale negative index would give a blank.
      expect(read(2, 1)).toEqual([2, 1]);
    } finally {
      scan.mockRestore();
    }
  });

  test("budgets large edits using the current cache and tracked ranges", () => {
    const { session, formula, read } = fixture();
    expect(session.shouldTargetCells(1)).toBe(false);
    const columns = Array.from({ length: 100 }, (_, index) => index + 1);
    for (const column of columns) formula(column, "=A1+1");
    read(...columns);
    expect(session.shouldTargetCells(100)).toBe(true);
    expect(session.shouldTargetCells(101)).toBe(false);
    session.invalidate();
    for (const column of columns) formula(column, "=SUM(A1:A3)");
    read(...columns);
    expect(session.shouldTargetCells(100)).toBe(false);
    expect(session.shouldTargetCells(64)).toBe(true);
    session.invalidate();
    expect(session.shouldTargetCells(1)).toBe(false);
  });

  test("clears downstream cycle errors when an edit breaks a loop", () => {
    const { sheet, session, formula, read } = fixture();
    formula(0, "=B1+1");
    formula(1, "=A1+1");
    formula(2, "=A1+1");
    expect(read(2)[0]).toMatchObject({ code: "CYCLE" });
    setCellValue(sheet, at(1), 4);
    session.invalidateCells([{ sheetId: sheet.id, address: at(1) }]);
    expect(read(0, 2)).toEqual([5, 6]);
  });

  test("handles cycles masked by IFERROR when a numeric change selects a different branch", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0, 1), 1);
    formula(0, "=IF(A2,B1,10)");
    formula(1, "=IFERROR(A1,5)");
    formula(2, "=IFERROR(A1,6)");
    expect(read(2)).toEqual([6]);
    setCellValue(sheet, at(0, 1), 0);
    session.invalidateCells([{ sheetId: sheet.id, address: at(0, 1) }]);
    expect(read(2)).toEqual([10]);
  });

  test("a retained evaluator cannot publish an old dependency into the next cycle", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 2);
    formula(1, "=A1*2");
    formula(2, "=B1+1");
    const old = session.getEvaluator(sheet.id);
    expect(old.getComputedValue(at(1))).toBe(4);
    setCellValue(sheet, at(0), 6);
    session.invalidateCells([{ sheetId: sheet.id, address: at(0) }]);
    old.getComputedValue(at(2));
    expect(read(2)).toEqual([13]);
  });

  test("propagates a range edit through direct references and their dependents", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 1);
    formula(1, "=A1*2");
    formula(2, "=SUM(A1:A2)");
    formula(3, "=B1+1");
    expect(read(1, 2, 3)).toEqual([2, 1, 3]);

    setCellValue(sheet, at(0), 5);
    session.invalidateRange(sheet.id, { start: at(0), end: at(0) });
    expect(read(1, 2, 3)).toEqual([10, 5, 11]);
  });

  test("tracks cross-sheet blank and deleted inputs, names, and reversed ranges", () => {
    const { workbook, sheet, session, formula, read } = fixture();
    const data = createSheet("Data", "sheet|with:separator");
    insertSheet(workbook, data);
    workbook.definedNames.set("source", {
      id: "source",
      name: "SourceValues",
      reference: { sheetId: data.id, start: at(0), end: at(0, 1) },
    });
    formula(1, "=Data!A1+1");
    formula(2, "=SUM(SourceValues)");
    formula(3, "=B1+C1");
    formula(4, "=A1*10");
    setCellValue(sheet, at(0), 8);
    expect(read(1, 2, 3, 4)).toEqual([1, 0, 1, 80]);

    // Leave a change on a different sheet unreported to verify cache isolation.
    setCellValue(sheet, at(0), 9);
    setCellValue(data, at(0), 7);
    setCellValue(data, at(0, 1), 4);
    session.invalidateRange(data.id, { start: at(1, 1), end: at(0) });
    expect(read(1, 2, 3, 4)).toEqual([8, 11, 19, 80]);

    setCellValue(data, at(0), null);
    session.invalidate({
      ranges: [{ sheetId: data.id, range: { start: at(0), end: at(0) } }],
      cells: [{ sheetId: sheet.id, address: at(0) }],
    });
    expect(read(1, 2, 3, 4)).toEqual([1, 4, 5, 90]);
  });

  test("invalidates both direct and range references when a spill grows and shrinks", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 2);
    formula(1, "=SEQUENCE(A1)");
    formula(2, "=B3+7");
    formula(3, "=SUM(B2:B3)");
    expect(read(1, 2, 3)).toEqual([1, 7, 2]);

    setCellValue(sheet, at(0), 3);
    session.invalidateCells([{ sheetId: sheet.id, address: at(0) }]);
    expect(read(1, 2, 3)).toEqual([1, 10, 5]);

    setCellValue(sheet, at(0), 1);
    session.invalidateCells([{ sheetId: sheet.id, address: at(0) }]);
    expect(read(1, 2, 3)).toEqual([1, 7, 0]);
  });

  test("refreshes previously blank cells when a spill is inserted, unblocked, or removed", () => {
    const { sheet, session, formula, read } = fixture();
    const anchor = { start: at(1), end: at(1) };
    formula(2, "=B3+1");
    expect(read(2)).toEqual([1]);
    formula(1, "=SEQUENCE(3)");
    session.invalidateRange(sheet.id, anchor);
    expect(read(2)).toEqual([4]);

    setCellValue(sheet, at(1, 1), 42);
    session.invalidateCells([{ sheetId: sheet.id, address: at(1, 1) }]);
    expect(read(2)).toEqual([1]);
    setCellValue(sheet, at(1, 1), null);
    session.invalidateCells([{ sheetId: sheet.id, address: at(1, 1) }]);
    expect(read(2)).toEqual([4]);
    setCellValue(sheet, at(1), null);
    session.invalidateRange(sheet.id, anchor);
    expect(read(2)).toEqual([1]);
  });

  test("recognizes a spill behind an initially scalar branch", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 0);
    formula(1, "=IF(A1,SEQUENCE(3),0)");
    formula(2, "=B3+1");
    expect(read(2)).toEqual([1]);
    setCellValue(sheet, at(0), 1);
    session.invalidateCells([{ sheetId: sheet.id, address: at(0) }]);
    expect(read(2)).toEqual([4]);
  });

  test("keeps manual results frozen except for edited formulas until explicit calculation", () => {
    const { workbook, sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 1);
    formula(1, "=A1+1");
    formula(2, "=B1*2");
    session.prepareMutation("manual");
    workbook.calculation.mode = "manual";
    session.invalidate();
    session.prepareMutation();
    setCellValue(sheet, at(0), 5);
    formula(2, "=B1*3");
    session.invalidateRange(sheet.id, { start: at(2), end: at(0) });
    expect(read(1, 2)).toEqual([2, 6]);
    session.recalculate();
    expect(read(1, 2)).toEqual([6, 18]);
  });

  test("recomputes hidden What-If table inputs outside the result's direct references", () => {
    const { sheet, session, formula, read } = fixture();
    setCellValue(sheet, at(0), 2);
    setCellValue(sheet, at(1), 4);
    setCellValue(sheet, at(2), 5);
    formula(3, "=A1*B1");
    formula(4, "=SIMTABLE(D1,A1,C1)");
    expect(read(4)).toEqual([20]);
    setCellValue(sheet, at(1), 6);
    session.invalidateCells([{ sheetId: sheet.id, address: at(1) }]);
    expect(read(4)).toEqual([30]);
  });
});
