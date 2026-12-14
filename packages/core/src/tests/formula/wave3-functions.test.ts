import { describe, expect, test } from "vitest";
import { evaluateFormula, evaluateFormulaRuntime } from "../../formula/evaluate.js";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  normalizeFormulaFunctionName,
  type FormulaFunctionDefinition,
  type FormulaFunctionRegistry,
} from "../../formula/functions.js";
import { DATE_FUNCTIONS } from "../../formula/functions/date.js";
import { DYNAMIC_ARRAY_FUNCTIONS } from "../../formula/functions/dynamic-array.js";
import { FINANCIAL_FUNCTIONS } from "../../formula/functions/financial.js";
import { MATH_FUNCTIONS } from "../../formula/functions/math.js";
import { STATISTICAL_FUNCTIONS } from "../../formula/functions/statistical.js";
import { isFormulaArray } from "../../formula/runtime.js";
import {
  createFormulaError,
  type FormulaEvaluationResolver,
  type FormulaValue,
} from "../../formula/types.js";

const WAVE3_DEFINITIONS: readonly FormulaFunctionDefinition[] = [
  ...FINANCIAL_FUNCTIONS,
  ...STATISTICAL_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...MATH_FUNCTIONS,
  ...DYNAMIC_ARRAY_FUNCTIONS,
];

const wave3ByName = new Map(WAVE3_DEFINITIONS.map((def) => [def.metadata.name, def]));

const wave3Registry: FormulaFunctionRegistry = {
  get: (name) => {
    const normalized = normalizeFormulaFunctionName(name);
    return wave3ByName.get(normalized) ?? DEFAULT_FORMULA_FUNCTION_REGISTRY.get(normalized);
  },
  list: () => {
    const combined = new Map(
      DEFAULT_FORMULA_FUNCTION_REGISTRY.list().map((item) => [item.name, item]),
    );
    for (const def of WAVE3_DEFINITIONS) combined.set(def.metadata.name, def.metadata);
    return [...combined.values()];
  },
};

function resolver(entries: readonly [string, FormulaValue][] = []): FormulaEvaluationResolver {
  const cells = new Map(entries);
  return {
    resolveCell: ({ row, column }) => cells.get(`${row}:${column}`) ?? null,
    resolveRange: ({ start, end }) => {
      const result: FormulaValue[] = [];
      for (let row = start.row; row <= end.row; row += 1) {
        for (let column = start.column; column <= end.column; column += 1) {
          result.push(cells.get(`${row}:${column}`) ?? null);
        }
      }
      return result;
    },
  };
}

function evalScalar(
  formula: string,
  sheet: FormulaEvaluationResolver = resolver(),
  dateSystem?: "1900" | "1904",
) {
  return evaluateFormula(formula, sheet, {
    registry: wave3Registry,
    ...(dateSystem ? { dateSystem } : {}),
  });
}

function evalRuntime(
  formula: string,
  sheet: FormulaEvaluationResolver = resolver(),
  dateSystem?: "1900" | "1904",
) {
  return evaluateFormulaRuntime(formula, sheet, {
    registry: wave3Registry,
    ...(dateSystem ? { dateSystem } : {}),
  });
}

describe("wave 3 metadata contracts and arity boundaries", () => {
  const expectedContracts = [
    {
      name: "NPV",
      category: "Financial",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "rate" }, { name: "value1" }, { name: "value2", optional: true }],
    },
    {
      name: "MAXIFS",
      category: "Statistical",
      minArgs: 3,
      maxArgs: null,
      arguments: [{ name: "max_range" }, { name: "criteria_range1" }, { name: "criteria1" }],
    },
    {
      name: "MINIFS",
      category: "Statistical",
      minArgs: 3,
      maxArgs: null,
      arguments: [{ name: "min_range" }, { name: "criteria_range1" }, { name: "criteria1" }],
    },
    {
      name: "CORREL",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array1" }, { name: "array2" }],
    },
    {
      name: "SLOPE",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "known_y" }, { name: "known_x" }],
    },
    {
      name: "INTERCEPT",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "known_y" }, { name: "known_x" }],
    },
    {
      name: "FORECAST",
      category: "Statistical",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "x" }, { name: "known_y" }, { name: "known_x" }],
    },
    {
      name: "FREQUENCY",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "data_array" }, { name: "bins_array" }],
    },
    {
      name: "DATEDIF",
      category: "Date",
      minArgs: 3,
      maxArgs: 3,
      arguments: [{ name: "start_date" }, { name: "end_date" }, { name: "unit" }],
    },
    {
      name: "DATEVALUE",
      category: "Date",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "date_text" }],
    },
    {
      name: "TIMEVALUE",
      category: "Date",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "time_text" }],
    },
    {
      name: "MMULT",
      category: "Math",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array1" }, { name: "array2" }],
    },
    {
      name: "MINVERSE",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
    },
    {
      name: "MDETERM",
      category: "Math",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
    },
    {
      name: "SORTBY",
      category: "Lookup",
      minArgs: 2,
      maxArgs: null,
      arguments: [
        { name: "array" },
        { name: "by_array1" },
        { name: "sort_order1", optional: true },
      ],
    },
    {
      name: "TEXTSPLIT",
      category: "Text",
      minArgs: 2,
      maxArgs: 6,
      arguments: [
        { name: "text" },
        { name: "col_delimiter" },
        { name: "row_delimiter", optional: true },
        { name: "ignore_empty", optional: true },
        { name: "match_mode", optional: true },
        { name: "pad_with", optional: true },
      ],
    },
    {
      name: "TOROW",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 3,
      arguments: [
        { name: "array" },
        { name: "ignore", optional: true },
        { name: "scan_by_column", optional: true },
      ],
    },
    {
      name: "TOCOL",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 3,
      arguments: [
        { name: "array" },
        { name: "ignore", optional: true },
        { name: "scan_by_column", optional: true },
      ],
    },
    {
      name: "WRAPROWS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "vector" }, { name: "wrap_count" }, { name: "pad_with", optional: true }],
    },
    {
      name: "WRAPCOLS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "vector" }, { name: "wrap_count" }, { name: "pad_with", optional: true }],
    },
    {
      name: "EXPAND",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 4,
      arguments: [
        { name: "array" },
        { name: "rows" },
        { name: "columns", optional: true },
        { name: "pad_with", optional: true },
      ],
    },
    {
      name: "RANDARRAY",
      category: "Math",
      minArgs: 0,
      maxArgs: 5,
      arguments: [
        { name: "rows", optional: true },
        { name: "columns", optional: true },
        { name: "min", optional: true },
        { name: "max", optional: true },
        { name: "whole_number", optional: true },
      ],
      volatile: true,
    },
  ] as const;

  test.each(expectedContracts)("$name matches exact metadata and arity bounds", (contract) => {
    const def = wave3Registry.get(contract.name);
    expect(def).toBeDefined();
    expect(def?.metadata).toMatchObject(contract);
    if (contract.minArgs > 0) {
      const tooFew = Array.from({ length: contract.minArgs - 1 }, () => "#N/A").join(",");
      expect(evalScalar(`=${contract.name}(${tooFew})`)).toEqual(createFormulaError("VALUE"));
    }
    if (contract.maxArgs !== null) {
      const tooMany = Array.from({ length: contract.maxArgs + 1 }, () => "#N/A").join(",");
      expect(evalScalar(`=${contract.name}(${tooMany})`)).toEqual(createFormulaError("VALUE"));
    }
  });
});

describe("financial: NPV", () => {
  test("discounts scalar and range cashflows, coerces direct scalars, and validates rate", () => {
    expect(evalScalar("=NPV(0.1,100,200,300)")).toBeCloseTo(481.5927873779113, 10);
    expect(evalScalar("=NPV(-1.5,100,200)")).toBeCloseTo(600, 10);
    expect(evalScalar("=NPV(-1,100)")).toEqual(createFormulaError("DIV0"));

    // Direct scalar coercion vs range skipping text/booleans/blanks
    const coerced = evalScalar('=NPV(0.1,"100",TRUE,,200)');
    expect(coerced).toBeCloseTo(100 / 1.1 + 1 / 1.21 + 200 / 1.1 ** 4, 10);
    expect(evalScalar('=NPV(0.1,"bad",100)')).toEqual(createFormulaError("VALUE"));

    const rangeSheet = resolver([
      ["0:0", 100],
      ["1:0", "skip"],
      ["2:0", true],
      ["3:0", null],
      ["4:0", 200],
      ["5:0", createFormulaError("NA")],
    ]);
    expect(evalScalar("=NPV(0.1,A1:A5)", rangeSheet)).toBeCloseTo(100 / 1.1 + 200 / 1.21, 10);
    expect(evalScalar("=NPV(0.1,A4,A5)", rangeSheet)).toBeCloseTo(200 / 1.1, 10);
    expect(evalScalar("=NPV(0.1,A1:A6)", rangeSheet)).toEqual(createFormulaError("NA"));
  });
});

describe("date: DATEDIF, DATEVALUE, TIMEVALUE", () => {
  test("computes DATEDIF across all units and both date systems", () => {
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"Y")')).toBe(4);
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"M")')).toBe(50);
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"D")')).toBe(1526);
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"ym")')).toBe(2);
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,10),"MD")')).toBe(24);
    expect(evalScalar('=DATEDIF(DATE(2020,1,15),DATE(2024,3,20),"YD")')).toBe(65);

    // Leap day and month-end edge cases
    expect(evalScalar('=DATEDIF(DATE(2020,2,29),DATE(2021,2,28),"Y")')).toBe(0);
    expect(evalScalar('=DATEDIF(DATE(2020,2,29),DATE(2021,3,1),"Y")')).toBe(1);
    expect(evalScalar('=DATEDIF(DATE(2020,2,29),DATE(2021,3,1),"YD")')).toBe(1);
    expect(evalScalar('=DATEDIF(DATE(2023,1,31),DATE(2023,3,1),"MD")')).toBe(1);
    expect(evalScalar('=DATEDIF(DATE(2024,1,31),DATE(2024,2,29),"MD")')).toBe(29);

    // 1904 system and bounds
    expect(evalScalar('=DATEDIF(DATE(2020,1,1),DATE(2024,1,1),"D")', resolver(), "1904")).toBe(
      1461,
    );
    expect(evalScalar('=DATEDIF(100,50,"D")')).toEqual(createFormulaError("NUM"));
    expect(evalScalar('=DATEDIF(-1,50,"D")')).toEqual(createFormulaError("NUM"));
    expect(evalScalar('=DATEDIF(10,50,"BAD")')).toEqual(createFormulaError("NUM"));
  });

  test("parses DATEVALUE and TIMEVALUE text formats and honors dateSystem", () => {
    expect(evalScalar('=DATEVALUE("2024-01-15")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("2024/01/15")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("1/15/2024")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("Jan 15, 2024")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("15-Jan-2024")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("1/15/24")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("2024-01-15 14:30:00")')).toBe(45306);
    expect(evalScalar('=DATEVALUE("1904-01-01")', resolver(), "1904")).toBe(0);
    expect(evalScalar('=DATEVALUE("2024-01-15")', resolver(), "1904")).toBe(43844);

    expect(evalScalar('=DATEVALUE("2023-02-29")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=DATEVALUE("14:30")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=DATEVALUE("not a date")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=DATEVALUE(45306)")).toEqual(createFormulaError("VALUE"));

    expect(evalScalar('=TIMEVALUE("12:00:00")')).toBeCloseTo(0.5, 12);
    expect(evalScalar('=TIMEVALUE("00:00")')).toBe(0);
    expect(evalScalar('=TIMEVALUE("12:00 AM")')).toBe(0);
    expect(evalScalar('=TIMEVALUE("12:00 PM")')).toBeCloseTo(0.5, 12);
    expect(evalScalar('=TIMEVALUE("6:30 PM")')).toBeCloseTo(18.5 / 24, 12);
    expect(evalScalar('=TIMEVALUE("2024-01-15 6:00 AM")')).toBeCloseTo(0.25, 12);
    expect(evalScalar('=TIMEVALUE("2024-01-15T18:00:00Z")')).toBeCloseTo(0.75, 12);
    expect(evalScalar('=TIMEVALUE("24:00")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=TIMEVALUE("13:00 PM")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=TIMEVALUE("2024-01-15")')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=TIMEVALUE(0.5)")).toEqual(createFormulaError("VALUE"));
  });
});

describe("statistical: MAXIFS, MINIFS, regression, FREQUENCY", () => {
  test("computes MAXIFS and MINIFS with multiple criteria, zero-match fallback, and bounds", () => {
    const sheet = resolver([
      ["0:0", -10],
      ["1:0", -5],
      ["2:0", 20],
      ["3:0", "text"],
      ["4:0", createFormulaError("DIV0")],
      ["0:1", "apple"],
      ["1:1", "apricot"],
      ["2:1", "banana"],
      ["3:1", "apple"],
      ["4:1", "cherry"],
      ["0:2", 1],
      ["1:2", 2],
      ["2:2", 3],
      ["3:2", 4],
      ["4:2", 5],
    ]);

    expect(evalScalar('=MAXIFS(A1:A4,B1:B4,"ap*",C1:C4,">=1")', sheet)).toBe(-5);
    expect(evalScalar('=MINIFS(A1:A4,B1:B4,"ap*",C1:C4,">=1")', sheet)).toBe(-10);
    expect(evalScalar('=MAXIFS(A1:A4,B1:B4,"missing")', sheet)).toBe(0);
    expect(evalScalar('=MINIFS(A1:A4,B1:B4,"missing")', sheet)).toBe(0);
    // Unmatched error cell in target range does not abort; matched error propagates
    expect(evalScalar('=MAXIFS(A1:A5,B1:B5,"banana")', sheet)).toBe(20);
    expect(evalScalar('=MAXIFS(A1:A5,B1:B5,"cherry")', sheet)).toEqual(createFormulaError("DIV0"));
    // Mismatched dimensions / odd arg count / areas -> #VALUE!
    expect(evalScalar('=MAXIFS(A1:A3,B1:B4,"apple")', sheet)).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=MINIFS(A1:A4,B1:B4,"apple",C1:C4)', sheet)).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evalScalar('=MAXIFS((A1:A2,A3:A4),B1:B4,"apple")', sheet)).toEqual(
      createFormulaError("VALUE"),
    );
  });

  test("computes CORREL, SLOPE, INTERCEPT, and FORECAST with pair filtering and errors", () => {
    const sheet = resolver([
      ["0:0", 2],
      ["1:0", 4],
      ["2:0", "skip"],
      ["3:0", 6],
      ["4:0", true],
      ["5:0", 8],
      ["0:1", 1],
      ["1:1", 2],
      ["2:1", 99],
      ["3:1", 3],
      ["4:1", 4],
      ["5:1", null],
    ]);

    expect(evalScalar("=CORREL(A1:A6,B1:B6)", sheet)).toBeCloseTo(1, 12);
    expect(evalScalar("=SLOPE(A1:A6,B1:B6)", sheet)).toBeCloseTo(2, 12);
    expect(evalScalar("=INTERCEPT(A1:A6,B1:B6)", sheet)).toBeCloseTo(0, 12);
    expect(evalScalar("=FORECAST(5,A1:A6,B1:B6)", sheet)).toBeCloseTo(10, 12);

    expect(evalScalar("=INTERCEPT({3,5,7},{1,2,3})")).toBeCloseTo(1, 12);
    expect(evalScalar("=CORREL({1,2,3},{1,2})")).toEqual(createFormulaError("NA"));
    expect(evalScalar("=SLOPE({1,2},{1,1})")).toEqual(createFormulaError("DIV0"));
    expect(evalScalar("=CORREL({5,5},{1,2})")).toEqual(createFormulaError("DIV0"));
    expect(evalScalar("=FORECAST(5,{1},{1})")).toEqual(createFormulaError("DIV0"));
    expect(evalScalar('=FORECAST("x",{2,4},{1,2})')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=SLOPE({1,#N/A},{1,2})")).toEqual(createFormulaError("NA"));
  });

  test("computes FREQUENCY bins in original order with overflow and error handling", () => {
    const res = evalRuntime("=FREQUENCY({5,10,15,25,35},{30,10,20})");
    expect(isFormulaArray(res) && res.rows).toEqual([[1], [2], [1], [1]]);

    // Duplicate bins and non-numeric values ignored in data_array
    const sheet = resolver([
      ["0:0", 5],
      ["1:0", "text"],
      ["2:0", 10],
      ["3:0", createFormulaError("DIV0")],
      ["4:0", 15],
    ]);
    const dupRes = evalRuntime("=FREQUENCY(A1:A5,{10,10,20})", sheet);
    expect(isFormulaArray(dupRes) && dupRes.rows).toEqual([[2], [0], [1], [0]]);

    const emptyBins = evalRuntime("=FREQUENCY({1,2,3},B1:B2)", sheet);
    expect(isFormulaArray(emptyBins) && emptyBins.rows).toEqual([[3]]);
    expect(evalRuntime("=FREQUENCY({1,2},{1,#N/A})")).toEqual(createFormulaError("NA"));
  });
});

describe("math: MMULT, MINVERSE, MDETERM", () => {
  test("multiplies, inverts, and computes determinants accurately", () => {
    const mul = evalRuntime("=MMULT({1,2,3;4,5,6},{7,8;9,10;11,12})");
    expect(isFormulaArray(mul) && mul.rows).toEqual([
      [58, 64],
      [139, 154],
    ]);

    expect(evalScalar("=MDETERM({1,2;3,4})")).toBeCloseTo(-2, 12);
    expect(evalScalar("=MDETERM({2,-3,1;2,0,-1;1,4,5})")).toBeCloseTo(49, 12);
    expect(evalScalar("=MDETERM({5})")).toBe(5);

    const inv = evalRuntime("=MINVERSE({4,7;2,6})");
    expect(isFormulaArray(inv)).toBe(true);
    if (isFormulaArray(inv)) {
      expect(inv.rows[0]![0]).toBeCloseTo(0.6, 12);
      expect(inv.rows[0]![1]).toBeCloseTo(-0.7, 12);
      expect(inv.rows[1]![0]).toBeCloseTo(-0.2, 12);
      expect(inv.rows[1]![1]).toBeCloseTo(0.4, 12);
    }

    const identity = evalRuntime("=MMULT({2,-3,1;2,0,-1;1,4,5},MINVERSE({2,-3,1;2,0,-1;1,4,5}))");
    expect(isFormulaArray(identity)).toBe(true);
    if (isFormulaArray(identity)) {
      for (let r = 0; r < 3; r += 1) {
        for (let c = 0; c < 3; c += 1) {
          expect(identity.rows[r]![c]).toBeCloseTo(r === c ? 1 : 0, 10);
        }
      }
    }

    // Singular and validation errors
    expect(evalScalar("=MDETERM({1,2,3;4,5,6;7,8,9})")).toBe(0);
    expect(evalScalar("=MINVERSE({1,2,3;4,5,6;7,8,9})")).toEqual(createFormulaError("NUM"));
    expect(evalScalar("=MINVERSE({1,2;2,4})")).toEqual(createFormulaError("NUM"));
    expect(evalScalar("=MMULT({1,2},{1,2})")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MINVERSE({1,2,3;4,5,6})")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MDETERM({1,2,3;4,5,6})")).toEqual(createFormulaError("VALUE"));
    expect(evalScalar('=MDETERM({1,"a";3,4})')).toEqual(createFormulaError("VALUE"));
    expect(evalScalar("=MMULT({1,#N/A},{1;2})")).toEqual(createFormulaError("NA"));
  });
});

describe("dynamic arrays & text: SORTBY, TEXTSPLIT, TOROW, TOCOL, WRAPROWS, WRAPCOLS, EXPAND, RANDARRAY", () => {
  test("SORTBY sorts by one or multiple keys along rows or columns", () => {
    const multi = evalRuntime(
      '=SORTBY({"b",2;"a",1;"b",1;"a",2},{"b";"a";"b";"a"},1,{2;1;1;2},-1)',
    );
    expect(isFormulaArray(multi) && multi.rows).toEqual([
      ["a", 2],
      ["a", 1],
      ["b", 2],
      ["b", 1],
    ]);

    const colSort = evalRuntime('=SORTBY({"c","a","b"},{30,10,20},1)');
    expect(isFormulaArray(colSort) && colSort.rows).toEqual([["a", "b", "c"]]);

    const omittedOrder = evalRuntime('=SORTBY({"b";"a";"c"},{2;1;3},,{"x";"y";"z"},-1)');
    expect(isFormulaArray(omittedOrder) && omittedOrder.rows).toEqual([["a"], ["b"], ["c"]]);

    expect(evalRuntime("=SORTBY({1;2;3},{1;2},1)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=SORTBY({1;2},{1,2;3,4},1)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=SORTBY({1;2},{1;2},0)")).toEqual(createFormulaError("VALUE"));
  });

  test("TEXTSPLIT handles col/row delimiters, delimiter arrays, ignore_empty, match_mode, and pad_with", () => {
    const both = evalRuntime('=TEXTSPLIT("a,b;c",",",";",FALSE,0,"-")');
    expect(isFormulaArray(both) && both.rows).toEqual([
      ["a", "b"],
      ["c", "-"],
    ]);

    const colArray = evalRuntime('=TEXTSPLIT("a,b;c,d",{",",";"})');
    expect(isFormulaArray(colArray) && colArray.rows).toEqual([["a", "b", "c", "d"]]);

    const rowOnly = evalRuntime('=TEXTSPLIT("r1;r2;;r3",,";",TRUE)');
    expect(isFormulaArray(rowOnly) && rowOnly.rows).toEqual([["r1"], ["r2"], ["r3"]]);

    const ci = evalRuntime('=TEXTSPLIT("oneANDtwoandthree","and",,FALSE,1)');
    expect(isFormulaArray(ci) && ci.rows).toEqual([["one", "two", "three"]]);

    expect(evalRuntime('=TEXTSPLIT("",",",,TRUE)')).toEqual(createFormulaError("CALC"));
    expect(evalRuntime('=TEXTSPLIT("a,b","")')).toEqual(createFormulaError("VALUE"));
  });

  test("TOROW and TOCOL flatten with ignore modes and scan_by_column", () => {
    const sheet = resolver([
      ["0:0", 1],
      ["0:1", null],
      ["0:2", ""],
      ["1:0", createFormulaError("NA")],
      ["1:1", 2],
      ["1:2", 3],
    ]);

    const rowKeep = evalRuntime("=TOROW(A1:C2)", sheet);
    expect(isFormulaArray(rowKeep) && rowKeep.rows).toEqual([
      [1, null, "", createFormulaError("NA"), 2, 3],
    ]);
    const rowNoBlanks = evalRuntime("=TOROW(A1:C2,1)", sheet);
    expect(isFormulaArray(rowNoBlanks) && rowNoBlanks.rows).toEqual([
      [1, "", createFormulaError("NA"), 2, 3],
    ]);
    const colBothByCol = evalRuntime("=TOCOL(A1:C2,3,TRUE)", sheet);
    expect(isFormulaArray(colBothByCol) && colBothByCol.rows).toEqual([[1], [2], [""], [3]]);

    expect(evalRuntime("=TOROW({#N/A},2)")).toEqual(createFormulaError("CALC"));
    expect(evalRuntime("=TOCOL({1,2},4)")).toEqual(createFormulaError("VALUE"));
  });

  test("WRAPROWS and WRAPCOLS reshape 1D vectors and preserve blank cells", () => {
    const sheet = resolver([
      ["0:0", 1],
      ["0:1", null],
      ["0:2", 3],
      ["0:3", 4],
      ["0:4", 5],
    ]);
    const rows = evalRuntime("=WRAPROWS(A1:E1,2,0)", sheet);
    expect(isFormulaArray(rows) && rows.rows).toEqual([
      [1, null],
      [3, 4],
      [5, 0],
    ]);

    const cols = evalRuntime("=WRAPCOLS({1,2,3,4,5},2)");
    expect(isFormulaArray(cols) && cols.rows).toEqual([
      [1, 3, 5],
      [2, 4, createFormulaError("NA")],
    ]);

    expect(evalRuntime("=WRAPROWS({1,2;3,4},2)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=WRAPCOLS({1,2,3},0)")).toEqual(createFormulaError("VALUE"));
  });

  test("EXPAND pads arrays and guards dimensions and cell limits", () => {
    const expanded = evalRuntime('=EXPAND({1,2;3,4},3,3,"x")');
    expect(isFormulaArray(expanded) && expanded.rows).toEqual([
      [1, 2, "x"],
      [3, 4, "x"],
      ["x", "x", "x"],
    ]);

    const colsOnly = evalRuntime("=EXPAND({1,2},3)");
    expect(isFormulaArray(colsOnly) && colsOnly.rows).toEqual([
      [1, 2],
      [createFormulaError("NA"), createFormulaError("NA")],
      [createFormulaError("NA"), createFormulaError("NA")],
    ]);

    const omittedRows = evalRuntime("=EXPAND({1;2},,3,0)");
    expect(isFormulaArray(omittedRows) && omittedRows.rows).toEqual([
      [1, 0, 0],
      [2, 0, 0],
    ]);

    expect(evalRuntime("=EXPAND({1,2;3,4},1,3)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=EXPAND({1,2},400,400)")).toEqual(createFormulaError("CALC"));
  });

  test("RANDARRAY respects shape, bounds, whole_number, and size/domain guards", () => {
    const def = evalRuntime("=RANDARRAY()");
    expect(isFormulaArray(def) && def.rows.length === 1 && def.rows[0]?.length === 1).toBe(true);
    if (isFormulaArray(def)) {
      const value = def.rows[0]![0] as number;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }

    const ints = evalRuntime("=RANDARRAY(4,3,5,10,TRUE)");
    expect(isFormulaArray(ints) && ints.rows.length === 4 && ints.rows[0]?.length === 3).toBe(true);
    if (isFormulaArray(ints)) {
      for (const row of ints.rows) {
        for (const cell of row) {
          expect(typeof cell).toBe("number");
          expect(Number.isInteger(cell)).toBe(true);
          expect(cell as number).toBeGreaterThanOrEqual(5);
          expect(cell as number).toBeLessThanOrEqual(10);
        }
      }
    }

    expect(evalRuntime("=RANDARRAY(0,2)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=RANDARRAY(2,2,10,5)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=RANDARRAY(2,2,1.5,5,TRUE)")).toEqual(createFormulaError("VALUE"));
    expect(evalRuntime("=RANDARRAY(400,400)")).toEqual(createFormulaError("CALC"));
  });
});
