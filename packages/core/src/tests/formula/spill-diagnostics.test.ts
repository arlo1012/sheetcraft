import { describe, expect, test } from "vitest";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../../sheet-limits.js";
import {
  createSheet,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
  type Sheet,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

const formula = (sheet: Sheet, row: number, column: number, source: string) =>
  setCellContent(sheet, { row, column }, { kind: "formula", formula: { source } });

describe("spill inspection and #SPILL! diagnostics", () => {
  test("reports active spill bounds from root and any projected cell without pre-evaluation", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 1, 2, "=SEQUENCE(3, 2)"); // C2:D4

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const expected = {
      root: { row: 1, column: 2 },
      range: { start: { row: 1, column: 2 }, end: { row: 3, column: 3 } },
      status: "spilled",
    };

    expect(evaluator.getSpillRegion!({ row: 3, column: 3 })).toEqual(expected);
    expect(evaluator.getSpillRegion!({ row: 1, column: 2 })).toEqual(expected);
    expect(evaluator.getSpillRegion!({ row: 2, column: 2 })).toEqual(expected);
    expect(evaluator.getSpillRegion!({ row: 0, column: 0 })).toBeUndefined();
    expect(evaluator.getSpillRegion!({ row: 4, column: 2 })).toBeUndefined();
  });

  test("returns undefined for non-spill scalar formulas", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 0, "=1+2");
    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getComputedValue({ row: 0, column: 0 })).toBe(3);
    expect(evaluator.getSpillRegion!({ row: 0, column: 0 })).toBeUndefined();
  });

  test("diagnoses blocked spills with intended range and all obstructing cells", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 0, "=SEQUENCE(3, 2)"); // intended A1:B3
    setCellContent(sheet, { row: 2, column: 1 }, { kind: "literal", value: "B3" });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: "B1" });
    // Conflicting active spill at D2 spilling onto A2? Use C2 with horizontal or A2 root:
    formula(sheet, 1, 0, "=10"); // occupied formula cell at A2

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getComputedValue({ row: 0, column: 0 })).toMatchObject({ code: "SPILL" });
    expect(evaluator.getSpillRegion!({ row: 0, column: 0 })).toEqual({
      root: { row: 0, column: 0 },
      range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
      status: "spill-error",
      reason: "blocked",
      blockers: [
        { row: 0, column: 1 },
        { row: 1, column: 0 },
        { row: 2, column: 1 },
      ],
    });
    // Non-root cells in a failed spill range are not active spill cells.
    expect(evaluator.getSpillRegion!({ row: 2, column: 0 })).toBeUndefined();
    expect(evaluator.getSpillRegion!({ row: 0, column: 1 })).toBeUndefined();
  });

  test("records conflicting spill cells as blockers when another active spill overlaps", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 1, "=SEQUENCE(3)"); // B1:B3
    formula(sheet, 1, 0, "=SEQUENCE(1, 3)"); // intended A2:C2 (overlaps B2 projected by B1)

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getComputedValue({ row: 0, column: 1 })).toBe(1);
    expect(evaluator.getComputedValue({ row: 1, column: 0 })).toMatchObject({ code: "SPILL" });
    expect(evaluator.getSpillRegion!({ row: 1, column: 0 })).toEqual({
      root: { row: 1, column: 0 },
      range: { start: { row: 1, column: 0 }, end: { row: 1, column: 2 } },
      status: "spill-error",
      reason: "blocked",
      blockers: [{ row: 1, column: 1 }],
    });
  });

  test("diagnoses merged-cell intersections accurately", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, 0, 0, "=SEQUENCE(3, 2)"); // intended A1:B3
    sheet.mergedCells.push({ start: { row: 1, column: 1 }, end: { row: 2, column: 3 } }); // B2:D3

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getSpillRegion!({ row: 0, column: 0 })).toEqual({
      root: { row: 0, column: 0 },
      range: { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
      status: "spill-error",
      reason: "merge",
      blockers: [
        { row: 1, column: 1 },
        { row: 2, column: 1 },
      ],
    });
  });

  test("diagnoses sheet-edge overflows with clamped intended range", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    formula(sheet, MAX_SHEET_ROWS - 2, 0, "=SEQUENCE(5, 2)");
    formula(sheet, 0, MAX_SHEET_COLUMNS - 2, "=SEQUENCE(2, 4)");

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getSpillRegion!({ row: MAX_SHEET_ROWS - 2, column: 0 })).toEqual({
      root: { row: MAX_SHEET_ROWS - 2, column: 0 },
      range: {
        start: { row: MAX_SHEET_ROWS - 2, column: 0 },
        end: { row: MAX_SHEET_ROWS - 1, column: 1 },
      },
      status: "spill-error",
      reason: "edge",
    });
    expect(evaluator.getSpillRegion!({ row: 0, column: MAX_SHEET_COLUMNS - 2 })).toEqual({
      root: { row: 0, column: MAX_SHEET_COLUMNS - 2 },
      range: {
        start: { row: 0, column: MAX_SHEET_COLUMNS - 2 },
        end: { row: 1, column: MAX_SHEET_COLUMNS - 1 },
      },
      status: "spill-error",
      reason: "edge",
    });
  });

  test("forSheet returns getSpillRegion scoped accurately to the other sheet", () => {
    const workbook = createTestWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const sheet2 = createSheet("Second", "sheet-2");
    insertSheet(workbook, sheet2);

    formula(sheet1, 0, 0, "=SEQUENCE(2)"); // A1:A2 on Sheet1
    formula(sheet2, 1, 1, "=SEQUENCE(2, 2)"); // B2:C3 on Second
    setCellContent(sheet2, { row: 2, column: 2 }, { kind: "literal", value: 99 }); // blocks Second!B2

    const sheet1Eval = createWorkbookEvaluator(workbook, sheet1.id);
    const sheet2Eval = sheet1Eval.forSheet!(sheet2.id);

    expect(sheet1Eval.getSpillRegion!({ row: 1, column: 0 })).toEqual({
      root: { row: 0, column: 0 },
      range: { start: { row: 0, column: 0 }, end: { row: 1, column: 0 } },
      status: "spilled",
    });
    expect(sheet1Eval.getSpillRegion!({ row: 1, column: 1 })).toBeUndefined();

    expect(sheet2Eval.getSpillRegion!({ row: 1, column: 1 })).toEqual({
      root: { row: 1, column: 1 },
      range: { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } },
      status: "spill-error",
      reason: "blocked",
      blockers: [{ row: 2, column: 2 }],
    });
  });
});
