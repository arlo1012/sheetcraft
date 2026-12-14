import { describe, expect, test } from "vitest";
import { findSheetGoToTargets, type SheetGoToOptions } from "../../go-to.js";
import {
  createSheet,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
  type CellAddress,
  type CellRange,
  type Sheet,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

function goToOptions(
  kind: "precedents" | "dependents",
  scope?: "direct" | "all",
): SheetGoToOptions {
  return {
    kind,
    constants: true,
    formulas: true,
    valueTypes: ["number", "text", "logical", "error"],
    ...(scope ? { scope } : {}),
  };
}

const cellRange = (addr: CellAddress): CellRange => ({ start: addr, end: addr });

const formula = (sheet: Sheet, row: number, column: number, source: string) =>
  setCellContent(sheet, { row, column }, { kind: "formula", formula: { source } });

describe("sheet Go To Special: precedents & dependents", () => {
  test("resolves direct and all-level precedents on single and multi-cell selections", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, { row: 0, column: 0 }, 5); // A1
    setCellValue(sheet, { row: 1, column: 0 }, 10); // A2
    formula(sheet, 0, 1, "=A1+1"); // B1
    formula(sheet, 1, 1, "=A2+2"); // B2
    formula(sheet, 0, 2, "=SUM(B1:B2)"); // C1
    formula(sheet, 0, 3, "=C1*2"); // D1

    // Direct precedents of D1 -> C1
    expect(
      findSheetGoToTargets(sheet, goToOptions("precedents"), {
        selection: cellRange({ row: 0, column: 3 }),
        active: { row: 0, column: 3 },
      }),
    ).toEqual([{ range: cellRange({ row: 0, column: 2 }) }]);

    // All-level precedents of D1 -> A1, B1:B2, C1, A2
    expect(
      findSheetGoToTargets(sheet, goToOptions("precedents", "all"), {
        selection: cellRange({ row: 0, column: 3 }),
        active: { row: 0, column: 3 },
      }),
    ).toEqual([
      { range: cellRange({ row: 0, column: 0 }) },
      { range: { start: { row: 0, column: 1 }, end: { row: 1, column: 1 } } },
      { range: cellRange({ row: 0, column: 2 }) },
      { range: cellRange({ row: 1, column: 0 }) },
    ]);

    // Direct precedents across multi-cell selection B1:B2 -> A1, A2
    expect(
      findSheetGoToTargets(sheet, goToOptions("precedents"), {
        selection: { start: { row: 0, column: 1 }, end: { row: 1, column: 1 } },
        active: { row: 0, column: 1 },
      }),
    ).toEqual([
      { range: cellRange({ row: 0, column: 0 }) },
      { range: cellRange({ row: 1, column: 0 }) },
    ]);
  });

  test("resolves direct and all-level dependents including spills and cross-sheet hops", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Bridge", "sheet-2");
    insertSheet(workbook, sheet2);

    setCellValue(sheet1, { row: 0, column: 0 }, 2); // A1
    formula(sheet1, 0, 1, "=SEQUENCE(A1)"); // B1 spills B1:B2
    formula(sheet1, 0, 2, "=B2+10"); // C1 reads spilled B2
    formula(sheet2, 0, 0, "=Sheet1!C1+1"); // Bridge!A1
    formula(sheet1, 0, 3, "=Bridge!A1*3"); // D1 depends transitively via Bridge!A1

    // Direct dependents of A1 -> B1
    expect(
      findSheetGoToTargets(sheet1, goToOptions("dependents"), {
        selection: cellRange({ row: 0, column: 0 }),
        active: { row: 0, column: 0 },
        workbook,
      }),
    ).toEqual([{ range: cellRange({ row: 0, column: 1 }) }]);

    // All-level dependents of A1 -> B1, C1 (via B1's spill), and D1 (via Bridge!A1)
    expect(
      findSheetGoToTargets(sheet1, goToOptions("dependents", "all"), {
        selection: cellRange({ row: 0, column: 0 }),
        active: { row: 0, column: 0 },
        workbook,
      }),
    ).toEqual([
      { range: cellRange({ row: 0, column: 1 }) },
      { range: cellRange({ row: 0, column: 2 }) },
      { range: cellRange({ row: 0, column: 3 }) },
    ]);
  });
});
