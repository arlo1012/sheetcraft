import { describe, expect, test, vi } from "vitest";
import { isFormulaError } from "../../formula/types.js";
import { createTestWorkbook } from "../helpers.js";
import {
  createSheetEvaluator,
  createWorkbookEvaluator,
  getActiveSheet,
  getCellComputedValue,
  getCellContent,
  setCellContent,
} from "../../workbook.js";

describe("sheet formula evaluation", () => {
  test("checks the session cache once per formula and accepts a cached blank", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const a = { row: 0, column: 0 };
    const b = { row: 0, column: 1 };
    setCellContent(sheet, a, { kind: "formula", formula: { source: "=10" } });
    setCellContent(sheet, b, { kind: "formula", formula: { source: "=A1+2" } });
    const lookups: string[] = [];
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, {
      getCachedFormulaValue: (_, address, source) => {
        lookups.push(source);
        return address.column === 0 ? null : undefined;
      },
    });
    expect(evaluator.getComputedValue(b)).toBe(2);
    expect(evaluator.getComputedValue(a)).toBeNull();
    expect(lookups).toEqual(["=A1+2", "=10"]);
  });

  test("publishes dependencies once and preserves cached scalar and spill results", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const at = (column: number, row = 0) => ({ row, column });
    setCellContent(sheet, at(0), { kind: "literal", value: 1 });
    const formulas = [
      "=A1+1",
      "=IF(B1,SUM(A1:B1)+A1,C1)",
      "=SEQUENCE(2,1,C1)",
      "=SUM(D1#)",
      "=SEQUENCE(2,1,F2+1)",
    ];
    formulas.forEach((source, index) =>
      setCellContent(sheet, at(index + 1), { kind: "formula", formula: { source } }),
    );
    const onFormulaEvaluated = vi.fn();
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, { onFormulaEvaluated });
    expect(evaluator.getComputedValue(at(4))).toBe(9);
    expect(evaluator.getRuntimeValue?.(at(1))).toBe(2);
    expect(evaluator.getRuntimeValue?.(at(3))).toMatchObject({ rows: [[4], [5]] });
    expect(evaluator.getComputedValue(at(3, 1))).toBe(5);
    expect(onFormulaEvaluated).toHaveBeenCalledTimes(4);
    expect(onFormulaEvaluated.mock.calls[1]?.[0]).toMatchObject({
      dependencies: [{ address: at(1) }, { address: at(0) }],
      ranges: [{ start: at(0), end: at(1) }],
    });
    expect(onFormulaEvaluated.mock.calls[2]?.[0]).toMatchObject({ spillTargets: [at(3, 1)] });
    // The array still needs its inputs while checking for a spill over its own source.
    expect(evaluator.getRuntimeValue?.(at(5))).toMatchObject({ code: "CYCLE" });
  });

  test("evaluates a large IF condition without spreading its dependencies as arguments", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const rows = 135_000;
    for (let row = 0; row < rows; row++) {
      setCellContent(sheet, { row, column: 0 }, { kind: "literal", value: 1 });
    }
    const target = { row: 0, column: 1 };
    setCellContent(sheet, target, {
      kind: "formula",
      formula: { source: `=IF(SUM(A1:A${rows})=${rows},A1+A2,B1)` },
    });
    let count = 0;
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, {
      onFormulaEvaluated: ({ dependencies }) => {
        count = dependencies.length;
      },
    });
    expect(evaluator.getComputedValue(target)).toBe(2);
    expect(count).toBe(rows);
  });

  test("resolves a computed branch inside a sum after its static inputs are ready", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const at = (column: number) => ({ row: 0, column });
    const formulas = ["=2", "=A1*2", "=SUM(A1:B1,IF(B1=4,D1,C1))", "=B1+3"];
    formulas.forEach((source, column) =>
      setCellContent(sheet, at(column), { kind: "formula", formula: { source } }),
    );
    const onFormulaEvaluated = vi.fn();
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, { onFormulaEvaluated });
    expect(evaluator.getComputedValue(at(2))).toBe(13);
    expect(onFormulaEvaluated).toHaveBeenCalledTimes(4);
    expect(onFormulaEvaluated.mock.calls.at(-1)?.[0]).toMatchObject({
      address: at(2),
      dependencies: [0, 1, 3].map((column) => ({ address: at(column) })),
      ranges: [{ sheetId: sheet.id, start: at(0), end: at(1) }],
    });
  });

  test("keeps raw formula source while calculating direct and indirect dependencies", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 4 });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1+2" } });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "formula", formula: { source: "=B1*3" } });

    expect(getCellContent(sheet, { row: 0, column: 2 })).toEqual({
      kind: "formula",
      formula: { source: "=B1*3" },
    });
    expect(getCellComputedValue(sheet, { row: 0, column: 2 })).toBe(18);
  });

  test("detects direct and indirect cycles and memoizes a batch evaluator", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=A1" } });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "formula", formula: { source: "=C1" } });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A2" } });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "formula", formula: { source: "=B1" } });
    const evaluator = createSheetEvaluator(sheet);

    const direct = evaluator.getComputedValue({ row: 0, column: 0 });
    const indirect = evaluator.getComputedValue({ row: 0, column: 2 });
    expect(isFormulaError(direct) && direct.code).toBe("CYCLE");
    expect(isFormulaError(indirect) && indirect.code).toBe("CYCLE");
    expect(evaluator.getComputedValue({ row: 0, column: 2 })).toBe(indirect);
  });

  test("sums a large sparse range without enumerating missing cells", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 2 });
    setCellContent(sheet, { row: 900_000, column: 10 }, { kind: "literal", value: 5 });
    setCellContent(
      sheet,
      { row: 0, column: 11 },
      { kind: "formula", formula: { source: "=SUM(A1:K900001)" } },
    );

    expect(getCellComputedValue(sheet, { row: 0, column: 11 })).toBe(7);
  });

  test("projects dynamic arrays without persisting synthetic cells", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SEQUENCE(2,2)" } },
    );
    const evaluator = createSheetEvaluator(sheet);
    expect(evaluator.getComputedValue({ row: 1, column: 1 })).toBe(4);
    expect(evaluator.getComputedValue({ row: 0, column: 0 })).toBe(1);
    expect(getCellContent(sheet, { row: 1, column: 1 })).toBeNull();
    expect([...evaluator.getSpillProjections!()]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          address: { row: 1, column: 1 },
          root: { row: 0, column: 0 },
          value: 4,
        }),
      ]),
    );
  });

  test("returns SPILL when a dynamic result would overwrite content", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SEQUENCE(2)" } },
    );
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: 9 });
    const result = getCellComputedValue(sheet, { row: 0, column: 0 });
    expect(isFormulaError(result) && result.code).toBe("SPILL");
  });

  test("uses sparse traversal for whole-axis references", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 900_000, column: 0 }, { kind: "literal", value: 5 });
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=SUM(A:A)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 1 })).toBe(5);
  });

  test("returns parse errors and propagates dependency errors", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=SUM(" } });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1+1" } });

    const result = getCellComputedValue(sheet, { row: 0, column: 1 });
    expect(isFormulaError(result) && result.code).toBe("PARSE");
  });

  test("does not schedule an unreachable literal IF branch as a cycle", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(FALSE,A1,42)" } },
    );

    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);
  });

  test("does not schedule an unreachable literal IFERROR fallback as a cycle", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR(42,A1)" } },
    );

    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);
  });

  test("selects nested lazy dependencies without scheduling unreachable cycles", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=1+IF(FALSE,A1,42)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(43);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(IFERROR(42,A1),1,0)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(1);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(TRUE,IF(FALSE,A1,42),0)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    setCellContent(sheet, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=42" } });
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(TRUE,IFERROR(B1,A1),0)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    const nestedSelector = Array.from({ length: 32 }).reduce(
      (expression) => `IF(TRUE,${expression},0)`,
      "B1",
    );
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: `=IFERROR(${nestedSelector},A1)` } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR(IF(TRUE,B1+B1,0),A1)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(84);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR(IF(FALSE,A1,B1),0)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR(IF(FALSE,B1,A1),0)" } },
    );
    const actualCycle = getCellComputedValue(sheet, { row: 0, column: 0 });
    expect(isFormulaError(actualCycle) && actualCycle.code).toBe("CYCLE");
  });

  test("selects IF and IFERROR dependencies after evaluating nonliteral selector values", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: -1 });
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(B1>0,A1,42)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 42 });
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR(B1,A1)" } },
    );
    expect(getCellComputedValue(sheet, { row: 0, column: 0 })).toBe(42);

    setCellContent(
      sheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IF(B1>0,A1,42)" } },
    );
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 1 });
    const result = getCellComputedValue(sheet, { row: 0, column: 0 });
    expect(isFormulaError(result) && result.code).toBe("CYCLE");
  });

  test("evaluates a 15k nested IF dependency chain without using the JavaScript call stack", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 1 });
    for (let row = 1; row < 15_000; row += 1) {
      setCellContent(
        sheet,
        { row, column: 0 },
        { kind: "formula", formula: { source: `=IF(TRUE,A${row},0)` } },
      );
    }
    expect(getCellComputedValue(sheet, { row: 14_999, column: 0 })).toBe(1);
  });

  test("evaluates many narrow ranges against a row-dense sparse index", () => {
    const sheet = getActiveSheet(createTestWorkbook());
    for (let column = 0; column < 6_000; column += 1) {
      setCellContent(sheet, { row: 0, column }, { kind: "literal", value: 1 });
    }
    for (let column = 0; column < 6_000; column += 1) {
      // Each narrow range targets one column; a whole-row scan per formula would be quadratic.
      setCellContent(
        sheet,
        { row: 1, column },
        { kind: "formula", formula: { source: "=SUM(A1:A1)" } },
      );
    }
    const evaluator = createSheetEvaluator(sheet);
    for (let column = 0; column < 6_000; column += 1) {
      expect(evaluator.getComputedValue({ row: 1, column })).toBe(1);
    }
  });
});
