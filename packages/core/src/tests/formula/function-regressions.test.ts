import { describe, expect, test } from "vitest";
import {
  createFormulaError,
  evaluateFormula,
  type FormulaEvaluationResolver,
  type FormulaValue,
} from "../../formula/index.js";
import { createTestWorkbook } from "../helpers.js";
import { createSheetEvaluator, getActiveSheet, setCellContent } from "../../workbook.js";

function resolver(entries: readonly [string, FormulaValue][]): FormulaEvaluationResolver {
  const values = new Map(entries);
  return {
    resolveCell: ({ row, column }) => values.get(`${row}:${column}`) ?? null,
    resolveRange: ({ start, end }) => {
      const result: FormulaValue[] = [];
      for (let row = start.row; row <= end.row; row += 1)
        for (let column = start.column; column <= end.column; column += 1)
          result.push(values.get(`${row}:${column}`) ?? null);
      return result;
    },
  };
}

describe("formula function regressions", () => {
  test("keeps extreme arithmetic finite and calculates stable statistical means", () => {
    const formulas = resolver([]);
    expect(evaluateFormula("=TRUNC(123,-400)", formulas)).toBe(0);
    expect(evaluateFormula("=MOD(1e308,1e-308)", formulas)).not.toEqual(Infinity);
    expect(evaluateFormula("=AVERAGE(1e308,1e308)", formulas)).toBe(1e308);
    expect(evaluateFormula("=MEDIAN(1e308,1e308)", formulas)).toBe(1e308);
    expect(
      evaluateFormula(
        '=SUMIF(A1:A2,">0",B1:B2)',
        resolver([
          ["0:0", 1],
          ["1:0", 1],
          ["0:1", 1e308],
          ["1:1", 1e308],
        ]),
      ),
    ).toEqual(createFormulaError("NUM"));
  });

  test("uses Excel wildcards for exact MATCH, XLOOKUP, and negated COUNTIF criteria", () => {
    const formulas = resolver([
      ["0:0", "apple"],
      ["1:0", "a*"],
      ["2:0", "berry"],
      ["0:1", 10],
      ["1:1", 20],
      ["2:1", 30],
      ["0:3", 1],
      ["1:3", 3],
      ["2:3", 5],
      ["0:4", 10],
      ["1:4", 30],
      ["2:4", 50],
      ["0:5", 5],
      ["1:5", 3],
      ["2:5", 1],
      ["0:6", 50],
      ["1:6", 30],
      ["2:6", 10],
    ]);
    expect(evaluateFormula('=MATCH("ap*",A1:A3,0)', formulas)).toBe(1);
    expect(evaluateFormula('=MATCH("a~*",A1:A3,0)', formulas)).toBe(2);
    expect(evaluateFormula('=XLOOKUP("ap*",A1:A3,B1:B3,"missing",2)', formulas)).toBe(10);
    expect(evaluateFormula('=COUNTIF(A1:A3,"<>ap*")', formulas)).toBe(2);
    expect(evaluateFormula('=XLOOKUP(4,D1:D3,E1:E3,"missing",-1,2)', formulas)).toBe(30);
    expect(evaluateFormula('=XLOOKUP(4,F1:F3,G1:G3,"missing",1,-2)', formulas)).toBe(50);
  });

  test("anchors unequal SUMIF and AVERAGEIF value ranges at their top left", () => {
    const formulas = resolver([
      ["0:0", 1],
      ["1:0", 1],
      ["0:1", 10],
      ["1:1", 20],
    ]);
    expect(evaluateFormula('=SUMIF(A1:A2,">0",B1)', formulas)).toBe(30);
    expect(evaluateFormula('=AVERAGEIF(A1:A2,">0",B1)', formulas)).toBe(15);
  });

  test("rejects incomplete IFS pairs and ignores unreachable SWITCH cycles", () => {
    expect(evaluateFormula("=IFS(FALSE,1,FALSE)", resolver([]))).toEqual(
      createFormulaError("VALUE"),
    );
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SWITCH(TRUE,TRUE,42,A1)" } },
    );
    expect(createSheetEvaluator(sheet).getComputedValue({ row: 0, column: 0 })).toBe(42);
  });

  test("handles whole-column lookups, sparse COUNTIF/COUNTBLANK/SUMPRODUCT, and >120k MIN/MAX", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "apple" });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "banana" });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 10 });
    setCellContent(sheet, { row: 2, column: 1 }, { kind: "literal", value: 30 });
    setCellContent(
      sheet,
      { row: 0, column: 3 },
      { kind: "formula", formula: { source: '=VLOOKUP("banana",A:B,2,FALSE)' } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 3 },
      { kind: "formula", formula: { source: '=MATCH("banana",A:A,0)' } },
    );
    setCellContent(
      sheet,
      { row: 2, column: 3 },
      { kind: "formula", formula: { source: '=XLOOKUP("apple",A:A,B:B)' } },
    );
    setCellContent(
      sheet,
      { row: 3, column: 3 },
      { kind: "formula", formula: { source: "=COUNTBLANK(A1:A5)" } },
    );
    setCellContent(
      sheet,
      { row: 4, column: 3 },
      { kind: "formula", formula: { source: '=SUMIF(A1:A3,"banana",B1:B3)' } },
    );
    setCellContent(
      sheet,
      { row: 5, column: 3 },
      { kind: "formula", formula: { source: '=COUNTIF(A1:A4,"")' } },
    );
    setCellContent(
      sheet,
      { row: 6, column: 3 },
      { kind: "formula", formula: { source: "=SUMPRODUCT(A1:B2,C1:C4)" } },
    );
    setCellContent(
      sheet,
      { row: 7, column: 3 },
      { kind: "formula", formula: { source: "=SUMPRODUCT(B1:B3,B1:B3)" } },
    );

    const evaluator = createSheetEvaluator(sheet);
    expect(evaluator.getComputedValue({ row: 0, column: 3 })).toBe(30);
    expect(evaluator.getComputedValue({ row: 1, column: 3 })).toBe(3);
    expect(evaluator.getComputedValue({ row: 2, column: 3 })).toBe(10);
    expect(evaluator.getComputedValue({ row: 3, column: 3 })).toBe(3);
    expect(evaluator.getComputedValue({ row: 4, column: 3 })).toBe(30);
    expect(evaluator.getComputedValue({ row: 5, column: 3 })).toBe(2);
    expect(evaluator.getComputedValue({ row: 6, column: 3 })).toEqual(createFormulaError("VALUE"));
    expect(evaluator.getComputedValue({ row: 7, column: 3 })).toBe(1000);

    // >120k numbers in MIN/MAX/SUBTOTAL(4|5) without stack overflow
    const largeSheet = getActiveSheet(createTestWorkbook());
    for (let r = 0; r < 130_000; r += 1) {
      largeSheet.cells.set(`${r}:0`, { content: { kind: "literal", value: r + 1 } });
    }
    setCellContent(
      largeSheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=MIN(A1:A130000)" } },
    );
    setCellContent(
      largeSheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=MAX(A1:A130000)" } },
    );
    setCellContent(
      largeSheet,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: "=SUBTOTAL(4,A1:A130000)" } },
    );
    setCellContent(
      largeSheet,
      { row: 3, column: 1 },
      { kind: "formula", formula: { source: "=SUBTOTAL(5,A1:A130000)" } },
    );
    const largeEval = createSheetEvaluator(largeSheet);
    expect(largeEval.getComputedValue({ row: 0, column: 1 })).toBe(1);
    expect(largeEval.getComputedValue({ row: 1, column: 1 })).toBe(130_000);
    expect(largeEval.getComputedValue({ row: 2, column: 1 })).toBe(130_000);
    expect(largeEval.getComputedValue({ row: 3, column: 1 })).toBe(1);
  }, 20_000);
});
