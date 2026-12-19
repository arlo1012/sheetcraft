import { expect, test } from "vitest";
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
