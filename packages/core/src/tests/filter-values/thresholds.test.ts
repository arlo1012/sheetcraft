import { expect, test, vi } from "vitest";
import { createSheetFilterHiddenRowIntervals } from "../../commands/filter.js";
import { createWorkbookCalculationSession } from "../../formula/calculation-session.js";
import { createBuiltinTableStyles } from "../../table-styles.js";
import {
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  setCellValue,
  setSheetDimensionHidden,
  type SheetFilterCondition,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

const aboveAverage = { kind: "average", above: true } as const;
const top = { kind: "rank", bottom: false, percent: false, count: 1 } as const;
const total = { row: 0, column: 2 };
const thresholdInput = { row: 3, column: 0 };

function fixture(condition: SheetFilterCondition, rows = 3) {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  for (let row = 1; row <= rows; row++) {
    setCellValue(sheet, { row, column: 0 }, row);
    setCellValue(sheet, { row, column: 1 }, row * 10);
  }
  const formula = (row: number, column: number, source: string) =>
    setCellContent(sheet, { row, column }, { kind: "formula", formula: { source } });
  const filter = {
    range: { start: { row: 0, column: 0 }, end: { row: rows, column: 1 } },
    columns: [{ column: 0, allowedValues: [], condition }],
  };
  sheet.filter = filter;
  return { workbook, sheet, filter, formula };
}

test.each([aboveAverage, top])(
  "resolves $kind inputs outside each subtotal before selecting amounts",
  (condition) => {
    const { workbook, sheet, formula } = fixture(condition);
    formula(3, 0, "=100");
    for (const source of ["=SUBTOTAL(9,B2:B3)", "=AGGREGATE(9,0,B2:B3)"]) {
      formula(0, 2, source);
      for (const warm of [false, true]) {
        const evaluator = createWorkbookEvaluator(workbook, sheet.id);
        if (warm) expect(evaluator.getComputedValue(thresholdInput)).toBe(100);
        expect(evaluator.getComputedValue(total)).toBe(0);
        expect(createSheetFilterHiddenRowIntervals(sheet, evaluator)).toEqual([
          { start: 1, end: 2 },
        ]);
      }
    }
  },
);

test.each([aboveAverage, top])(
  "reads the $kind column a bounded number of times per range",
  (condition) => {
    const rows = 80;
    const { workbook, sheet, formula } = fixture(condition, rows);
    formula(0, 2, `=SUBTOTAL(9,B2:B${rows + 1})`);
    const reads = vi.spyOn(sheet.cells, "get");
    try {
      const evaluator = createWorkbookEvaluator(workbook, sheet.id);
      expect(evaluator.getComputedValue(total)).toBe(condition.kind === "rank" ? 800 : 24200);
      expect(reads.mock.calls.filter(([key]) => key.endsWith(":0")).length).toBeLessThanOrEqual(
        rows * 8,
      );
    } finally {
      reads.mockRestore();
    }
  },
);

test("rebuilds thresholds after edits and keeps manual totals frozen until recalculation", () => {
  const { workbook, sheet, formula } = fixture(top);
  const input = { row: 0, column: 3 };
  formula(0, 2, "=SUBTOTAL(9,B2:B3)");
  formula(3, 0, "=D1");
  const session = createWorkbookCalculationSession(workbook);
  const read = () => session.getEvaluator(sheet.id).getComputedValue(total);
  const edit = (value: number) => {
    session.prepareMutation();
    setCellValue(sheet, input, value);
    session.invalidateCells([{ sheetId: sheet.id, address: input }]);
  };
  edit(100);
  expect(read()).toBe(0);
  edit(0);
  expect(read()).toBe(20);
  session.prepareMutation("manual");
  workbook.calculation.mode = "manual";
  session.invalidate();
  edit(100);
  expect(read()).toBe(20);
  session.recalculate();
  expect(read()).toBe(0);
});

test("does not follow a hidden or provisionally visible circular amount", () => {
  const { workbook, sheet, formula } = fixture(top);
  formula(0, 2, "=SUBTOTAL(109,B2:B4)");
  formula(2, 1, "=C1");
  formula(3, 0, "=100");
  setSheetDimensionHidden(sheet, "row", 3, true);
  const read = () => createWorkbookEvaluator(workbook, sheet.id).getComputedValue(total);
  expect(read()).toBe(0);
  setSheetDimensionHidden(sheet, "row", 3, false);
  expect(read()).toBe(30);
  formula(3, 0, "=0");
  expect(read()).toMatchObject({ code: "CYCLE" });
});

test("applies table criteria and a computed threshold to a spill projection", () => {
  const { workbook, sheet, filter, formula } = fixture(top);
  sheet.filter = null;
  sheet.tables = [
    {
      id: "table",
      name: "Scores",
      range: filter.range,
      columns: [
        { id: "score", name: "Score" },
        { id: "amount", name: "Amount" },
      ],
      style: createBuiltinTableStyles()[0]!,
      headerRow: true,
      totalRow: false,
      firstColumn: false,
      lastColumn: false,
      bandedRows: false,
      bandedColumns: false,
      filterButton: true,
      filter: {
        ...filter,
        columns: [...filter.columns, { column: 1, allowedValues: [{ kind: "number", value: 20 }] }],
      },
    },
  ];
  formula(1, 3, "=SEQUENCE(3,1,10,10)");
  formula(0, 2, "=AGGREGATE(9,0,D3:D4)");
  formula(3, 0, "=100");
  const read = () => createWorkbookEvaluator(workbook, sheet.id).getComputedValue(total);
  expect(read()).toBe(0);
  formula(3, 0, "=0");
  expect(read()).toBe(20);
});

test("resolves a merged block of computed criteria together and keeps tied scores", () => {
  const rows = 40;
  const { workbook, sheet, filter, formula } = fixture(
    { ...top, bottom: true, percent: true, count: 25 },
    rows,
  );
  sheet.mergedCells = [{ start: { row: 1, column: 0 }, end: { row: rows, column: 0 } }];
  sheet.filter = {
    ...filter,
    allowMergedCells: true,
    columns: [...filter.columns, { column: 1, allowedValues: [{ kind: "number", value: 1 }] }],
  };
  for (let row = 1; row <= rows; row++) {
    if (row > 1) setCellContent(sheet, { row, column: 0 }, null);
    formula(row, 1, "=1");
    setCellValue(sheet, { row, column: 3 }, 10);
  }
  formula(0, 2, `=SUBTOTAL(9,D2:D${rows + 1})`);
  const reads = vi.spyOn(sheet.cells, "get");
  try {
    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getComputedValue(total)).toBe(rows * 10);
    expect(reads.mock.calls.filter(([key]) => key.endsWith(":1")).length).toBeLessThan(rows * 16);
  } finally {
    reads.mockRestore();
  }
});
