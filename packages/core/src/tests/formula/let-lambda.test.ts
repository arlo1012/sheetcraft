import { describe, expect, test } from "vitest";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  createFormulaError,
  evaluateFormula,
  evaluateFormulaAst,
  evaluateFormulaRuntime,
  evaluateFormulaRuntimeAst,
  normalizeFormulaFunctionName,
  parseFormula,
  type FormulaFunctionMetadata,
  type FormulaFunctionRegistry,
} from "../../formula/index.js";
import { needsFullInvalidation } from "../../formula/evaluator.js";
import { LAMBDA_FUNCTIONS } from "../../formula/functions/lambda.js";
import { isFormulaArray } from "../../formula/runtime.js";
import type {
  FormulaAst,
  FormulaEvaluationResolver,
  FormulaExpression,
  FormulaValue,
} from "../../formula/types.js";
import { createWorkbookEvaluator, getActiveSheet, setCellContent } from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

const lambdaByName = new Map(
  LAMBDA_FUNCTIONS.map((definition) => [definition.metadata.name, definition]),
);
const combinedMetadata: readonly FormulaFunctionMetadata[] = [
  ...DEFAULT_FORMULA_FUNCTION_REGISTRY.list(),
  ...LAMBDA_FUNCTIONS.map((definition) => definition.metadata),
];
const COMBINED_REGISTRY: FormulaFunctionRegistry = {
  get: (name) => {
    const normalized = normalizeFormulaFunctionName(name);
    return lambdaByName.get(normalized) ?? DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name);
  },
  list: () => combinedMetadata,
};

function gridResolver(
  entries: readonly [string, FormulaValue][] = [],
  options?: {
    names?: ReadonlyMap<
      string,
      | FormulaValue
      | {
          start: { row: number; column: number };
          end: { row: number; column: number };
          sheetName?: string;
        }
    >;
    onResolveCell?: (address: { row: number; column: number }) => void;
    onResolveRange?: () => void;
  },
): FormulaEvaluationResolver {
  const cells = new Map(entries);
  return {
    resolveCell: (address) => {
      options?.onResolveCell?.(address);
      return cells.get(`${address.row}:${address.column}`) ?? null;
    },
    resolveRange: ({ start, end }) => {
      options?.onResolveRange?.();
      const result: FormulaValue[] = [];
      for (let row = start.row; row <= end.row; row += 1) {
        for (let column = start.column; column <= end.column; column += 1) {
          result.push(cells.get(`${row}:${column}`) ?? null);
        }
      }
      return result;
    },
    ...(options?.names ? { resolveName: (name) => options.names!.get(name.toUpperCase()) } : {}),
  };
}

function evalScalar(
  formula: string,
  resolver: FormulaEvaluationResolver = gridResolver(),
): FormulaValue {
  return evaluateFormula(formula, resolver, { registry: COMBINED_REGISTRY });
}

function evalRuntime(formula: string, resolver: FormulaEvaluationResolver = gridResolver()) {
  return evaluateFormulaRuntime(formula, resolver, { registry: COMBINED_REGISTRY });
}

describe("LAMBDA_FUNCTIONS metadata & arity contracts", () => {
  test("exports exact metadata for all 9 functions", () => {
    expect(LAMBDA_FUNCTIONS.map((item) => item.metadata)).toEqual([
      {
        name: "LET",
        category: "Logical",
        minArgs: 3,
        maxArgs: null,
        arguments: [{ name: "name1" }, { name: "name_value1" }, { name: "calculation" }],
        lazy: true,
      },
      {
        name: "LAMBDA",
        category: "Logical",
        minArgs: 1,
        maxArgs: 254,
        arguments: [{ name: "parameter" }, { name: "calculation" }],
        lazy: true,
      },
      {
        name: "ISOMITTED",
        category: "Information",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "argument" }],
        lazy: true,
      },
      {
        name: "MAP",
        category: "Logical",
        minArgs: 2,
        maxArgs: null,
        arguments: [{ name: "array1" }, { name: "lambda" }],
        lazy: true,
        arrayResult: true,
      },
      {
        name: "REDUCE",
        category: "Logical",
        minArgs: 2,
        maxArgs: 3,
        arguments: [
          { name: "initial_value", optional: true },
          { name: "array" },
          { name: "lambda" },
        ],
        lazy: true,
      },
      {
        name: "SCAN",
        category: "Logical",
        minArgs: 2,
        maxArgs: 3,
        arguments: [
          { name: "initial_value", optional: true },
          { name: "array" },
          { name: "lambda" },
        ],
        lazy: true,
        arrayResult: true,
      },
      {
        name: "BYROW",
        category: "Logical",
        minArgs: 2,
        maxArgs: 2,
        arguments: [{ name: "array" }, { name: "lambda" }],
        lazy: true,
        arrayResult: true,
      },
      {
        name: "BYCOL",
        category: "Logical",
        minArgs: 2,
        maxArgs: 2,
        arguments: [{ name: "array" }, { name: "lambda" }],
        lazy: true,
        arrayResult: true,
      },
      {
        name: "MAKEARRAY",
        category: "Logical",
        minArgs: 3,
        maxArgs: 3,
        arguments: [{ name: "rows" }, { name: "columns" }, { name: "lambda" }],
        lazy: true,
        arrayResult: true,
      },
    ]);
  });

  test("rejects arity violations with #VALUE! before evaluating args (via registry and direct evaluate)", () => {
    for (const def of LAMBDA_FUNCTIONS) {
      const { name, minArgs, maxArgs } = def.metadata;
      if (minArgs > 0) {
        const belowArgs = Array.from({ length: minArgs - 1 }, () => "#N/A").join(",");
        expect(evalRuntime(`=${name}(${belowArgs})`)).toEqual(createFormulaError("VALUE"));
        let evaluated = false;
        expect(
          def.evaluate({
            argumentCount: minArgs - 1,
            evaluateArgument: () => {
              evaluated = true;
              return { kind: "scalar", value: createFormulaError("NA"), source: "expression" };
            },
          }),
        ).toEqual(createFormulaError("VALUE"));
        expect(evaluated).toBe(false);
      }
      if (maxArgs !== null) {
        const aboveArgs = Array.from({ length: maxArgs + 1 }, () => "#N/A").join(",");
        expect(evalRuntime(`=${name}(${aboveArgs})`)).toEqual(createFormulaError("VALUE"));
        let evaluated = false;
        expect(
          def.evaluate({
            argumentCount: maxArgs + 1,
            evaluateArgument: () => {
              evaluated = true;
              return { kind: "scalar", value: createFormulaError("NA"), source: "expression" };
            },
          }),
        ).toEqual(createFormulaError("VALUE"));
        expect(evaluated).toBe(false);
      }
    }
  });

  test("returns #NAME? when functions are not registered in the active registry", () => {
    const emptyRegistry: FormulaFunctionRegistry = {
      get: () => undefined,
      list: () => [],
    };
    expect(evaluateFormula("=LET(x, 1, x)", gridResolver(), { registry: emptyRegistry })).toEqual(
      createFormulaError("NAME"),
    );
  });
});

describe("LET semantics, laziness, and scope", () => {
  test("evaluates single, sequential, shadowed, and _xlfn/_xlpm bindings", () => {
    expect(evalScalar("=LET(x, 2, x + 3)")).toBe(5);
    expect(evalScalar("=LET(x, 2, y, x + 3, x * y)")).toBe(10);
    expect(evalScalar("=LET(x, 1, x, x + 2, x)")).toBe(3);
    expect(evalScalar("=LET(x, 10, y, x * 2, x, 3, x + y)")).toBe(23);
    expect(evalScalar("=_xlfn.LET(_xlpm.x, 4, _xlpm.y, _XLPM.X + 1, x * y)")).toBe(20);
  });

  test("evaluates lazy bindings at most once and skips unused error bindings", () => {
    expect(evalScalar("=LET(x, 1/0, 42)")).toBe(42);
    expect(evalScalar("=LET(x, #REF!, y, x + 1, 42)")).toBe(42);
    expect(evalScalar("=LET(r, RAND(), r - r)")).toBe(0);

    let cellReads = 0;
    const resolver = gridResolver([["0:0", 7]], {
      onResolveCell: () => {
        cellReads += 1;
      },
    });
    expect(evalScalar("=LET(v, A1 + 1, v * v)", resolver)).toBe(64);
    expect(cellReads).toBe(1);
  });

  test("keeps bound ranges sparse without hitting MAX_MATRIX_CELLS and preserves references", () => {
    const sparseResolver: FormulaEvaluationResolver = {
      resolveCell: ({ row, column }) => (row === 1 && column === 1 ? 99 : null),
      resolveRange: ({ start, end }) => {
        // Return sparse populated items without materializing 1M+ cells.
        expect(end.row - start.row + 1).toBe(1_048_576);
        return [5, 10, 15];
      },
    };
    expect(evalScalar("=LET(col, A:A, SUM(col))", sparseResolver)).toBe(30);
    expect(evalScalar("=LET(c, B2, ROW(c) * 10 + COLUMN(c))", sparseResolver)).toBe(22);
    expect(evalScalar("=LET(rng, A1:B3, ROWS(rng) * 10 + COLUMNS(rng))", sparseResolver)).toBe(32);
    expect(
      evalScalar(
        "=LET(u, (A1:A2, B1:B2), SUM(u))",
        gridResolver([
          ["0:0", 1],
          ["1:0", 2],
          ["0:1", 3],
          ["1:1", 4],
        ]),
      ),
    ).toBe(10);
  });

  test("shadows external defined names cleanly", () => {
    const resolver = gridResolver([], {
      names: new Map([["X", 999]]),
    });
    expect(evalScalar("=LET(x, 5, x + 1)", resolver)).toBe(6);
    expect(evalScalar("=LET(x, x + 1, x)", resolver)).toBe(1000);
  });

  test("rejects invalid LET arity, names, and omitted value/body slots with #VALUE!", () => {
    expect(evalScalar("=LET(x, 1, y, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(x, , 1)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(x, 1, )")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(, 1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(A1, 1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(_xlpm.R1C1, 1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(TRUE, 1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(123, 1, 2)")).toEqual(createFormulaError("VALUE"));

    const r1c1Ast: FormulaAst = {
      source: "=LET(R1C1, 1, 2)",
      expression: {
        kind: "function",
        name: "LET",
        args: [
          { kind: "identifier", name: "R1C1", start: 5, end: 9 },
          { kind: "number", value: 1, start: 11, end: 12 },
          { kind: "number", value: 2, start: 14, end: 15 },
        ],
        start: 1,
        end: 16,
      },
    };
    expect(evaluateFormulaAst(r1c1Ast, gridResolver(), { registry: COMBINED_REGISTRY })).toEqual(
      createFormulaError("VALUE"),
    );

    const emptyAfterPrefixAst: FormulaAst = {
      source: "=LET(_xlpm., 1, 2)",
      expression: {
        kind: "function",
        name: "LET",
        args: [
          { kind: "identifier", name: "_xlpm.", start: 5, end: 11 },
          { kind: "number", value: 1, start: 13, end: 14 },
          { kind: "number", value: 2, start: 16, end: 17 },
        ],
        start: 1,
        end: 18,
      },
    };
    expect(
      evaluateFormulaAst(emptyAfterPrefixAst, gridResolver(), { registry: COMBINED_REGISTRY }),
    ).toEqual(createFormulaError("VALUE"));
  });

  test("spills dynamic array results from LET", () => {
    const result = evalRuntime("=LET(x, SEQUENCE(2, 2), x * 2)");
    expect(isFormulaArray(result) && result.rows).toEqual([
      [2, 4],
      [6, 8],
    ]);
  });
});

describe("LAMBDA, closures, combinators, ISOMITTED, and boundaries", () => {
  test("invokes direct, curried, 0-arg, and LET-bound lambdas", () => {
    expect(evalScalar("=LAMBDA(x, x + 1)(5)")).toBe(6);
    expect(evalScalar("=_xlfn.LAMBDA(_xlpm.x, _xlpm.x * 2)(5)")).toBe(10);
    expect(evalScalar("=LAMBDA(42)()")).toBe(42);
    expect(evalScalar("=LAMBDA(x, LAMBDA(y, x + y))(5)(3)")).toBe(8);
    expect(evalScalar("=LET(f, LAMBDA(x, x * 3), f(7))")).toBe(21);
    expect(evalScalar("=LET(f, LAMBDA(x, x * 3), (f)(7))")).toBe(21);
    expect(evalScalar("=LET(t, LAMBDA(x, x * 2), t(5))")).toBe(10);
    expect(evalScalar("=LET(row, 1, ROW(A1))")).toBe(1);
    expect(evalScalar("=LET(a, 10, f, LAMBDA(x, x + a), LET(a, 99, f(5)))")).toBe(15);
    expect(
      evalScalar(
        "=LET(makeAdder, LAMBDA(n, LAMBDA(x, x + n)), addFive, makeAdder(5), addFive(10))",
      ),
    ).toBe(15);
  });

  test("enforces lambda parameter validation, arity, and recursion depth", () => {
    expect(evalScalar("=LAMBDA(x, x)(1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(42)(1)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(x, X, x)(1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(x, _xlpm.x, x)(1, 2)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(, 1)()")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(x, )()")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(A1, A1)(1)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(_xlpm.R1C1, 1)(1)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=IF(TRUE, 5, 6)(1)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(x, 5, (x)(1))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LET(x, 5, x(1))")).toEqual(createFormulaError("VALUE"));

    expect(
      evalScalar(
        "=LET(fact, LAMBDA(self, n, IF(n <= 1, 1, n * self(self, n - 1))), fact(fact, 5))",
      ),
    ).toBe(120);
    expect(
      evalScalar("=LET(cnt, LAMBDA(self, n, IF(n <= 0, 0, 1 + self(self, n - 1))), cnt(cnt, 100))"),
    ).toBe(100);
    expect(
      evalScalar("=LET(cnt, LAMBDA(self, n, IF(n <= 0, 0, 1 + self(self, n - 1))), cnt(cnt, 511))"),
    ).toBe(511);
    expect(
      evalScalar("=LET(cnt, LAMBDA(self, n, IF(n <= 0, 0, 1 + self(self, n - 1))), cnt(cnt, 512))"),
    ).toEqual(createFormulaError("NUM"));
    expect(
      evalScalar("=LET(cnt, LAMBDA(self, n, IF(n <= 0, 0, 1 + self(self, n - 1))), cnt(cnt, 600))"),
    ).toEqual(createFormulaError("NUM"));
  });

  test("turns uninvoked lambdas into #CALC! at external boundaries and #VALUE! on coercion", () => {
    expect(evalScalar("=LAMBDA(x, x)")).toEqual(createFormulaError("CALC"));
    expect(evalRuntime("=LAMBDA(x, x)")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=LET(f, LAMBDA(x, x + 1), f)")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=IF(TRUE, LAMBDA(x, x), 0)")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=SUM(LAMBDA(x, x))")).toEqual(createFormulaError("CALC"));

    const parsed = parseFormula("=LAMBDA(x, x)");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(
        evaluateFormulaAst(parsed.ast, gridResolver(), { registry: COMBINED_REGISTRY }),
      ).toEqual(createFormulaError("CALC"));
      expect(
        evaluateFormulaRuntimeAst(parsed.ast, gridResolver(), { registry: COMBINED_REGISTRY }),
      ).toEqual(createFormulaError("CALC"));
    }

    expect(evalScalar("=LAMBDA(x, x) + 1")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=1 - LAMBDA(x, x)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=-LAMBDA(x, x)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=+LAMBDA(x, x)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=LAMBDA(x, x) & "a"')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(x, x) = 1")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=LAMBDA(x, x) = LAMBDA(x, x)")).toEqual(createFormulaError("VALUE"));
  });

  test("preserves lambdas through IF, IFERROR, IFNA, IFS, SWITCH, and CHOOSE", () => {
    const resolver = gridResolver([["0:0", true]]);
    expect(evalScalar("=IF(A1, LAMBDA(x, x + 1), LAMBDA(x, x * 2))(5)", resolver)).toBe(6);
    expect(evalScalar("=IF(FALSE, LAMBDA(x, x + 1), LAMBDA(x, x * 2))(5)")).toBe(10);
    expect(evalScalar("=IFERROR(1/0, LAMBDA(x, x + 1))(5)")).toBe(6);
    expect(evalScalar("=IFERROR(LAMBDA(x, x + 1), LAMBDA(x, x * 2))(5)")).toBe(6);
    expect(evalScalar("=IFNA(#N/A, LAMBDA(x, x + 1))(5)")).toBe(6);
    expect(evalScalar("=IFNA(#DIV/0!, LAMBDA(x, x + 1))(5)")).toEqual(createFormulaError("DIV0"));
    expect(evalScalar("=IFNA(LAMBDA(x, x + 1), 0)(5)")).toBe(6);
    expect(evalScalar("=IFS(FALSE, 1, TRUE, LAMBDA(x, x + 10))(5)")).toBe(15);
    expect(evalScalar("=SWITCH(2, 1, LAMBDA(x, x + 1), 2, LAMBDA(x, x * 2))(5)")).toBe(10);
    expect(evalScalar("=SWITCH(9, 1, LAMBDA(x, x + 1), LAMBDA(x, x * 10))(5)")).toBe(50);
    expect(evalScalar("=CHOOSE(2, LAMBDA(x, x + 1), LAMBDA(x, x * 2))(5)")).toBe(10);

    const mapped = evalRuntime(
      "=LET(f, LAMBDA(x, x + 1), g, LAMBDA(x, x * 2), MAP(A1:A3, CHOOSE(1, f, g)))",
      gridResolver([
        ["0:0", 1],
        ["1:0", 2],
        ["2:0", 3],
      ]),
    );
    expect(isFormulaArray(mapped) && mapped.rows).toEqual([[2], [3], [4]]);
  });

  test("preserves references through LAMBDA calls and handles ISOMITTED strictly", () => {
    expect(evalScalar("=ROW(LAMBDA(r, r)(B3:B5))")).toBe(3);
    expect(evalScalar("=ISREF(LAMBDA(r, r)(B3))")).toBe(true);
    expect(
      evalScalar("=SUM(LAMBDA(col, col)(A:A))", {
        resolveCell: () => null,
        resolveRange: () => [2, 4, 6],
      }),
    ).toBe(12);

    expect(evalScalar("=LAMBDA(x, ISOMITTED(x))()")).toBe(true);
    expect(evalScalar("=LAMBDA(x, y, ISOMITTED(x))(, 2)")).toBe(true);
    expect(evalScalar("=LAMBDA(x, y, ISOMITTED(y))(1)")).toBe(true);
    expect(evalScalar("=LAMBDA(x, IF(ISOMITTED(x), 100, x * 2))()")).toBe(100);
    expect(evalScalar("=LAMBDA(x, IF(ISOMITTED(x), 100, x * 2))(7)")).toBe(14);
    expect(evalScalar("=LAMBDA(x, ISOMITTED(x))(A1)")).toBe(false);
    expect(evalScalar('=LAMBDA(x, ISOMITTED(x))("")')).toBe(false);
    expect(evalScalar("=LAMBDA(x, ISOMITTED(x))(0)")).toBe(false);
    expect(evalScalar("=LAMBDA(x, ISOMITTED(x))(1/0)")).toBe(false);
    expect(evalScalar("=ISOMITTED(#N/A)")).toBe(false);
    expect(evalScalar("=LAMBDA(x, LET(y, x, ISOMITTED(y)))()")).toBe(false);
    expect(evalScalar("=LAMBDA(x, LAMBDA(y, ISOMITTED(y))(x))()")).toBe(false);
  });

  test("handles empty omitted expression node directly in ISOMITTED", () => {
    const omittedAst: FormulaAst = {
      source: "=ISOMITTED()",
      expression: {
        kind: "function",
        name: "ISOMITTED",
        args: [{ kind: "omitted", start: 11, end: 11 } satisfies FormulaExpression],
        start: 1,
        end: 12,
      },
    };
    expect(evaluateFormulaAst(omittedAst, gridResolver(), { registry: COMBINED_REGISTRY })).toBe(
      true,
    );
  });
});

describe("MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY", () => {
  test("MAP transforms single/multiple inputs with 2D broadcast and #N/A padding", () => {
    const doubled = evalRuntime("=MAP({1,2;3,4}, LAMBDA(x, x * 10))");
    expect(isFormulaArray(doubled) && doubled.rows).toEqual([
      [10, 20],
      [30, 40],
    ]);

    const broadcast = evalRuntime("=MAP({1,2}, {10;20;30}, LAMBDA(a, b, a + b))");
    expect(isFormulaArray(broadcast) && broadcast.rows).toEqual([
      [11, 12],
      [21, 22],
      [31, 32],
    ]);

    const padded = evalRuntime("=MAP({1;2;3}, {10;20}, LAMBDA(a, b, a + b))");
    expect(isFormulaArray(padded) && padded.rows).toEqual([[11], [22], [createFormulaError("NA")]]);

    const optionalParam = evalRuntime("=MAP({1,2}, LAMBDA(x, y, IF(ISOMITTED(y), x * 2, x + y)))");
    expect(isFormulaArray(optionalParam) && optionalParam.rows).toEqual([[2, 4]]);

    const rowRefs = evalRuntime("=MAP(A1:A3, LAMBDA(x, ROW(x)))");
    expect(isFormulaArray(rowRefs) && rowRefs.rows).toEqual([[1], [2], [3]]);

    const unwrapped = evalRuntime("=MAP({1,2}, LAMBDA(x, SEQUENCE(1, 1, x)))");
    expect(isFormulaArray(unwrapped) && unwrapped.rows).toEqual([[1, 2]]);

    expect(evalScalar("=MAP({1,2}, LAMBDA(x, {10,20}))")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=MAP({1,2}, LAMBDA(x, LAMBDA(y, y)))")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=MAP({1,2}, {3,4}, LAMBDA(x, x))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MAP({1,2}, 5)")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MAP(A:A, LAMBDA(x, x))")).toEqual(createFormulaError("CALC"));
  });

  test("REDUCE folds row-major with optional initial_value, array growth, and lambda guard", () => {
    expect(evalScalar("=REDUCE(10, {1,2,3}, LAMBDA(a, b, a + b))")).toBe(16);
    expect(evalScalar("=REDUCE({1,2,3}, LAMBDA(a, b, a + b))")).toBe(6);
    expect(evalScalar("=REDUCE(, {1,2,3}, LAMBDA(a, b, a + b))")).toBe(6);
    expect(evalScalar("=REDUCE(, {5}, LAMBDA(a, b, a + b + 100))")).toBe(105);
    expect(evalScalar('=REDUCE("", {1,2;3,4}, LAMBDA(a, b, a & b))')).toBe("1234");

    const stacked = evalRuntime(
      '=DROP(REDUCE("", {1,2,3}, LAMBDA(acc, v, VSTACK(acc, HSTACK(v, v * 10)))), 1)',
    );
    expect(isFormulaArray(stacked) && stacked.rows).toEqual([
      [1, 10],
      [2, 20],
      [3, 30],
    ]);

    expect(
      evalScalar("=REDUCE({1}, SEQUENCE(20), LAMBDA(acc, i, VSTACK(acc, SEQUENCE(6000))))"),
    ).toEqual(createFormulaError("CALC"));

    expect(
      evalScalar("=REDUCE(LAMBDA(x, x), {1,2}, LAMBDA(a, b, IF(b = 1, LAMBDA(x, x + 10), a(b))))"),
    ).toBe(12);
    expect(evalScalar("=REDUCE(0, {1,2}, LAMBDA(a, b, LAMBDA(x, x)))")).toEqual(
      createFormulaError("CALC"),
    );
    expect(evalScalar("=REDUCE(0, {1,2}, LAMBDA(x, x))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=REDUCE(0, {1,2}, 5)")).toEqual(createFormulaError("VALUE"));
  });

  test("SCAN emits running row-major array of matching shape", () => {
    const scanned = evalRuntime("=SCAN(10, {1,2;3,4}, LAMBDA(a, b, a + b))");
    expect(isFormulaArray(scanned) && scanned.rows).toEqual([
      [11, 13],
      [16, 20],
    ]);

    const omittedInit = evalRuntime("=SCAN(, {1,2,3}, LAMBDA(a, b, a + b))");
    expect(isFormulaArray(omittedInit) && omittedInit.rows).toEqual([[1, 3, 6]]);

    const twoArg = evalRuntime("=SCAN({1,2,3}, LAMBDA(a, b, a + b))");
    expect(isFormulaArray(twoArg) && twoArg.rows).toEqual([[1, 3, 6]]);

    const unwrapped = evalRuntime("=SCAN(0, {1,2}, LAMBDA(a, b, SEQUENCE(1, 1, a + b)))");
    expect(isFormulaArray(unwrapped) && unwrapped.rows).toEqual([[1, 3]]);

    expect(evalScalar("=SCAN(0, {1,2}, LAMBDA(a, b, {1,2}))")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=SCAN(0, {1,2}, LAMBDA(a, b, LAMBDA(x, x)))")).toEqual(
      createFormulaError("CALC"),
    );
  });

  test("BYROW and BYCOL slice arrays and preserve lazy range slices", () => {
    const rowsResult = evalRuntime("=BYROW({1,2,3;4,5,6}, LAMBDA(r, SUM(r)))");
    expect(isFormulaArray(rowsResult) && rowsResult.rows).toEqual([[6], [15]]);

    const colsResult = evalRuntime("=BYCOL({1,2,3;4,5,6}, LAMBDA(c, SUM(c)))");
    expect(isFormulaArray(colsResult) && colsResult.rows).toEqual([[5, 7, 9]]);

    const rowCoords = evalRuntime("=BYROW(B2:D4, LAMBDA(r, ROW(r)))");
    expect(isFormulaArray(rowCoords) && rowCoords.rows).toEqual([[2], [3], [4]]);

    const colCoords = evalRuntime("=BYCOL(B2:D4, LAMBDA(c, COLUMN(c)))");
    expect(isFormulaArray(colCoords) && colCoords.rows).toEqual([[2, 3, 4]]);

    const sparseRowRange = evalRuntime("=BYROW(1:2, LAMBDA(r, SUM(r)))", {
      resolveCell: () => null,
      resolveRange: ({ start, end }) => {
        expect(start.column).toBe(0);
        expect(end.column).toBe(16_383);
        return start.row === 0 ? [1, 2] : [3, 4];
      },
    });
    expect(isFormulaArray(sparseRowRange) && sparseRowRange.rows).toEqual([[3], [7]]);

    expect(evalScalar("=BYROW(A:A, LAMBDA(r, SUM(r)))")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=BYROW({1,2;3,4}, LAMBDA(r, r))")).toEqual(createFormulaError("CALC"));
    expect(evalScalar("=BYCOL({1,2;3,4}, LAMBDA(c, LAMBDA(x, x)))")).toEqual(
      createFormulaError("CALC"),
    );
  });

  test("MAKEARRAY constructs 1-based matrices and enforces bounds", () => {
    const matrix = evalRuntime("=MAKEARRAY(2, 3, LAMBDA(r, c, r * 10 + c))");
    expect(isFormulaArray(matrix) && matrix.rows).toEqual([
      [11, 12, 13],
      [21, 22, 23],
    ]);

    expect(evalScalar("=MAKEARRAY(0, 2, LAMBDA(r, c, 1))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MAKEARRAY(2, -1, LAMBDA(r, c, 1))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=MAKEARRAY("x", 2, LAMBDA(r, c, 1))')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MAKEARRAY(2, 2, LAMBDA(r, r))")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MAKEARRAY(1000, 101, LAMBDA(r, c, 1))")).toEqual(
      createFormulaError("CALC"),
    );
    expect(evalScalar("=MAKEARRAY(2, 2, LAMBDA(r, c, {1,2}))")).toEqual(createFormulaError("CALC"));
  });
});

describe("Evaluator canSpill and lexical dependency tracking", () => {
  test("canSpill recognizes LET, MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY, and call nodes", () => {
    expect(needsFullInvalidation("=LET(x, 1, x + 2)")).toBe(true);
    expect(needsFullInvalidation("=MAP(A1:A2, LAMBDA(x, x))")).toBe(true);
    expect(needsFullInvalidation("=REDUCE(0, A1:A2, LAMBDA(a, b, a + b))")).toBe(true);
    expect(needsFullInvalidation("=SCAN(0, A1:A2, LAMBDA(a, b, a + b))")).toBe(true);
    expect(needsFullInvalidation("=BYROW(A1:B2, LAMBDA(r, SUM(r)))")).toBe(true);
    expect(needsFullInvalidation("=BYCOL(A1:B2, LAMBDA(c, SUM(c)))")).toBe(true);
    expect(needsFullInvalidation("=MAKEARRAY(2, 2, LAMBDA(r, c, r + c))")).toBe(true);
    expect(needsFullInvalidation("=LAMBDA(x, x)(5)")).toBe(true);
    expect(needsFullInvalidation("=LAMBDA(x, x)")).toBe(false);
    expect(needsFullInvalidation("=ISOMITTED(1)")).toBe(false);
  });

  test("dependenciesFor tracks lexical scope so bound names do not trigger false DefinedName deps", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    // Define workbook names `x` -> C1 and `r` -> A1 (A1 itself will contain LET(r, ...)).
    workbook.definedNames.set("x", {
      id: "x",
      name: "x",
      reference: { sheetId: sheet.id, start: { row: 0, column: 2 }, end: { row: 0, column: 2 } },
    });
    workbook.definedNames.set("r", {
      id: "r",
      name: "r",
      reference: { sheetId: sheet.id, start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
    });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 10 });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "literal", value: 99 });
    setCellContent(
      sheet,
      { row: 0, column: 0 },
      {
        kind: "formula",
        formula: { source: "=LET(_xlpm.r, B1, x, _xlpm.r + 1, IF(x > 0, x, B1))" },
      },
    );
    setCellContent(
      sheet,
      { row: 1, column: 0 },
      { kind: "formula", formula: { source: "=MAP(B1:B2, LAMBDA(x, x + 1))" } },
    );
    setCellContent(
      sheet,
      { row: 2, column: 0 },
      { kind: "formula", formula: { source: "=LET(x, x + B1, x)" } },
    );

    const reports = new Map<
      string,
      {
        dependencies: ReadonlyArray<{ address: { row: number; column: number } }>;
        ranges: ReadonlyArray<{
          start: { row: number; column: number };
          end: { row: number; column: number };
        }>;
      }
    >();
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, {
      onFormulaEvaluated: (entry) => {
        reports.set(`${entry.address.row}:${entry.address.column}`, {
          dependencies: entry.dependencies,
          ranges: entry.ranges,
        });
      },
    });

    evaluator.getComputedValue({ row: 0, column: 0 });
    evaluator.getComputedValue({ row: 1, column: 0 });
    evaluator.getComputedValue({ row: 2, column: 0 });

    // A1: depends only on B1 (0:1), NOT on A1 (`r`) or C1 (`x`).
    expect(reports.get("0:0")?.dependencies).toEqual([
      { sheetId: sheet.id, address: expect.objectContaining({ row: 0, column: 1 }) },
    ]);
    expect(reports.get("0:0")?.ranges).toEqual([]);
    // A2: depends only on B1 (0:1) from B1:B2, NOT on C1 (`x`).
    expect(reports.get("1:0")?.dependencies).toEqual([
      { sheetId: sheet.id, address: expect.objectContaining({ row: 0, column: 1 }) },
    ]);
    // A3: initializer `x + B1` BEFORE `x` is bound DOES depend on C1 (0:2) and B1 (0:1).
    expect(reports.get("2:0")?.dependencies).toEqual([
      { sheetId: sheet.id, address: expect.objectContaining({ row: 0, column: 2 }) },
      { sheetId: sheet.id, address: expect.objectContaining({ row: 0, column: 1 }) },
    ]);
  });
});
