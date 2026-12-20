import { expect, test, vi } from "vitest";
import { createWorkbookCalculationSession } from "../../../formula/calculation-session.js";
import {
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
} from "../../../workbook.js";
import { createTestWorkbook } from "../../helpers.js";

const filter = {
  range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
  columns: [{ column: 0, allowedValues: [{ kind: "number" as const, value: 1 }] }],
};

test("filtering a literal sheet refreshes the evaluator without rescanning cells", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  const blank = { row: 0, column: 2 };
  setCellValue(sheet, { row: 1, column: 0 }, 1);
  const before = session.getEvaluator(sheet.id);
  expect(before.getComputedValue(blank)).toBeNull();
  const scan = vi.spyOn(sheet.cells, Symbol.iterator);
  try {
    sheet.filter = filter;
    expect(session.invalidateFilter(sheet.id, 0)).toEqual([]);
    const after = session.getEvaluator(sheet.id);
    expect(after).not.toBe(before);
    expect(after.getComputedValue(blank)).toBeNull();
    expect(scan).not.toHaveBeenCalled();
    sheet.filter = null;
    expect(session.invalidateFilter(sheet.id)).toBeUndefined();
  } finally {
    scan.mockRestore();
  }
});

test("an unread subtotal sees the new filter and then participates in invalidation", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  const total = { row: 0, column: 2 };
  setCellValue(sheet, { row: 1, column: 0 }, 1);
  setCellValue(sheet, { row: 2, column: 0 }, 2);
  setCellContent(sheet, total, { kind: "formula", formula: { source: "=SUBTOTAL(9,A2:A3)" } });
  const read = () => session.getEvaluator(sheet.id).getComputedValue(total);
  expect(session.getEvaluator(sheet.id).getComputedValue({ row: 1, column: 0 })).toBe(1);
  sheet.filter = filter;
  expect(session.invalidateFilter(sheet.id, 5)).toEqual([]);
  expect(read()).toBe(1);
  sheet.filter = null;
  expect(session.invalidateFilter(sheet.id, 5)).toBeUndefined();
  expect(read()).toBe(3);
});

test("a filter cannot supply a missing report after a cross-sheet edit before the next read", () => {
  const workbook = createTestWorkbook();
  const summary = getActiveSheet(workbook);
  const data = createSheet("Data", "d");
  insertSheet(workbook, data);
  const session = createWorkbookCalculationSession(workbook);
  const input = { row: 1, column: 0 };
  const total = { row: 0, column: 0 };
  setCellValue(data, input, 1);
  setCellContent(summary, total, { kind: "formula", formula: { source: "=Data!A2*2" } });
  expect(session.getEvaluator(summary.id).getComputedValue(total)).toBe(2);
  setCellValue(data, input, 3);
  expect(session.invalidateCells([{ sheetId: data.id, address: input }], 1)).toBeUndefined();
  summary.filter = filter;
  expect(session.invalidateFilter(summary.id, 5)).toBeUndefined();
  expect(session.getEvaluator(summary.id).getComputedValue(total)).toBe(6);
});

test("filter reports stay conservative for manual, iterative and spilling calculations", () => {
  for (const settings of [{ mode: "manual" as const }, { iterative: true }]) {
    const workbook = createTestWorkbook();
    workbook.calculation = { ...workbook.calculation, ...settings };
    const sheet = getActiveSheet(workbook);
    const session = createWorkbookCalculationSession(workbook);
    session.getEvaluator(sheet.id);
    sheet.filter = filter;
    expect(session.invalidateFilter(sheet.id, 5)).toBeUndefined();
  }

  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  const root = { row: 0, column: 2 };
  setCellContent(sheet, root, { kind: "formula", formula: { source: "=SEQUENCE(2)" } });
  expect(session.getEvaluator(sheet.id).getComputedValue(root)).toBe(1);
  sheet.filter = filter;
  expect(session.invalidateFilter(sheet.id, 5)).toBeUndefined();
});

test("a first filter refreshes cross-sheet totals and their dependents without changing other sheets", () => {
  const workbook = createTestWorkbook();
  const summary = getActiveSheet(workbook);
  const data = createSheet("Data", "d");
  insertSheet(workbook, data);
  const session = createWorkbookCalculationSession(workbook);
  for (const row of [1, 2]) {
    setCellValue(data, { row, column: 0 }, row);
    setCellValue(data, { row, column: 1 }, row * 10);
  }
  ["=SUBTOTAL(9,Data!B2:B3)", "=AGGREGATE(9,0,Data!B2:B3)", "=A1+B1"].forEach((source, column) =>
    setCellContent(summary, { row: 0, column }, { kind: "formula", formula: { source } }),
  );
  const read = () => session.getEvaluator(summary.id).getComputedValue({ row: 0, column: 2 });
  expect(read()).toBe(60);
  expect(session.invalidateFilter(summary.id, 5)).toEqual([]);
  data.filter = filter;
  expect(session.invalidateFilter(data.id, 5)).toBeUndefined();
  expect(read()).toBe(20);
  data.filter = null;
  session.invalidateFilter(data.id);
  expect(read()).toBe(60);
});

test("filter changes retain ordinary results and continue tracking edits and volatile dependents", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const session = createWorkbookCalculationSession(workbook);
  setCellValue(sheet, { row: 1, column: 0 }, 2);
  ["=A2*10", "=RAND()", "=B1+1"].forEach((source, column) =>
    setCellContent(sheet, { row: 0, column }, { kind: "formula", formula: { source } }),
  );
  const read = (column: number) =>
    session.getEvaluator(sheet.id).getComputedValue({ row: 0, column });
  expect(read(0)).toBe(20);
  read(2);
  sheet.filter = filter;
  expect(session.invalidateFilter(sheet.id, 4)).toEqual(
    [1, 2].map((column) => ({ sheetId: sheet.id, address: { row: 0, column } })),
  );
  setCellValue(sheet, { row: 1, column: 0 }, 5);
  session.invalidateCells([{ sheetId: sheet.id, address: { row: 1, column: 0 } }]);
  expect(read(0)).toBe(50);
});
