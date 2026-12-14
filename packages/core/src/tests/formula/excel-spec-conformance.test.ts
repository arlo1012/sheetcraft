import { describe, expect, test } from "vitest";
import { excelSerialToDateParts } from "../../formula/date-system.js";
import {
  evaluateFormulaRuntime,
  formulaValuesEqual,
  parseArithmeticString,
} from "../../formula/evaluate.js";
import {
  createFormulaError,
  evaluateFormula,
  parseFormula,
  type FormulaEvaluationResolver,
  type FormulaValue,
} from "../../formula/index.js";
import { formatCellNumberValue } from "../../number-format.js";
import { createSheetEvaluator, getActiveSheet, setCellContent } from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

function resolver(entries: readonly [string, FormulaValue][] = []): FormulaEvaluationResolver {
  const values = new Map(entries);
  return {
    resolveCell: ({ row, column }) => values.get(`${row}:${column}`) ?? null,
    resolveRange: ({ start, end }) => {
      const result: FormulaValue[] = [];
      for (let row = start.row; row <= end.row; row += 1) {
        for (let column = start.column; column <= end.column; column += 1) {
          result.push(values.get(`${row}:${column}`) ?? null);
        }
      }
      return result;
    },
  };
}

describe("Excel spec conformance", () => {
  test("follows Excel operator precedence and left-associative exponentiation", () => {
    const empty = resolver();
    expect(evaluateFormula("=-2^2", empty)).toBe(4);
    expect(evaluateFormula("=2^3^2", empty)).toBe(64);
    expect(evaluateFormula("=2^-3", empty)).toBe(0.125);
    expect(evaluateFormula("=2^-3^2", empty)).toBe(0.015625);
    expect(evaluateFormula("=-(2^2)", empty)).toBe(-4);
    expect(evaluateFormula("=-(2)^2", empty)).toBe(4);
    expect(evaluateFormula("=2*3^2", empty)).toBe(18);
    expect(evaluateFormula("=10-2^2", empty)).toBe(6);
    expect(evaluateFormula("=2^50%", empty)).toBeCloseTo(Math.SQRT2, 12);
    expect(evaluateFormula("=100*50%", empty)).toBe(50);
    expect(evaluateFormula("=(100+100)%", empty)).toBe(2);
    expect(evaluateFormula("=--5", empty)).toBe(5);
    expect(evaluateFormula("=-+5", empty)).toBe(-5);
    expect(parseFormula("={1%}").ok).toBe(false);
  });

  test("coerces booleans and strict Excel numeric strings in arithmetic while preserving unary + identity", () => {
    const empty = resolver();
    expect(parseArithmeticString("5")).toBe(5);
    expect(parseArithmeticString(" 5.5 ")).toBe(5.5);
    expect(parseArithmeticString("-1,000")).toBe(-1000);
    expect(parseArithmeticString("50%")).toBe(0.5);
    expect(parseArithmeticString("1e3")).toBe(1000);
    for (const invalid of ["", "   ", "0x10", "0b10", "0o10", "Infinity", "NaN", "1,23", "50%%"]) {
      expect(parseArithmeticString(invalid)).toBeNull();
      expect(evaluateFormula(`="${invalid}"+0`, empty)).toEqual(createFormulaError("VALUE"));
    }

    expect(evaluateFormula('="5"+1', empty)).toBe(6);
    expect(evaluateFormula('=" 5.5 "+0', empty)).toBe(5.5);
    expect(evaluateFormula('="-1,000"+500', empty)).toBe(-500);
    expect(evaluateFormula('=--"50%"', empty)).toBe(0.5);
    expect(evaluateFormula('="1e3"+1', empty)).toBe(1001);
    expect(evaluateFormula("=TRUE+1", empty)).toBe(2);
    expect(evaluateFormula("=FALSE+1", empty)).toBe(1);

    // Function finiteNumber contract stays strict.
    expect(evaluateFormula('=ABS("1")', empty)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=ROUND("12",1)', empty)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=HOUR("0.5")', empty)).toEqual(createFormulaError("VALUE"));

    // Unary + is identity for strings and booleans, maps blank to 0, and applies element-wise.
    expect(evaluateFormula('=+"abc"', empty)).toBe("abc");
    expect(evaluateFormula('=+"5"', empty)).toBe("5");
    expect(evaluateFormula("=+TRUE", empty)).toBe(true);
    expect(evaluateFormula("=+FALSE", empty)).toBe(false);
    expect(evaluateFormula("=+A1", empty)).toBe(0);
    expect(evaluateFormulaRuntime('=+{"abc",5,TRUE,FALSE}', empty)).toEqual({
      kind: "formula-array",
      rows: [["abc", 5, true, false]],
    });
    expect(evaluateFormula('=+"5"+1', empty)).toBe(6);

    // -0 normalization
    expect(Object.is(evaluateFormula("=-0", empty), 0)).toBe(true);
    expect(Object.is(evaluateFormula("=0*-1", empty), 0)).toBe(true);
    expect(Object.is(evaluateFormula("=0/-1", empty), 0)).toBe(true);
    expect(Object.is(evaluateFormula('=-"0"', empty), 0)).toBe(true);

    const grid = resolver([
      ["0:0", "alpha"],
      ["1:0", "beta"],
      ["2:0", "gamma"],
      ["3:0", "delta"],
      ["4:0", "epsilon"],
      ["0:1", "x"],
      ["1:1", "y"],
      ["2:1", "x"],
      ["3:1", "x"],
      ["4:1", "z"],
      ["0:2", 10],
      ["1:2", 20],
      ["2:2", -5],
      ["3:2", 30],
      ["4:2", 40],
    ]);
    expect(evaluateFormulaRuntime('=FILTER(A1:A5,(B1:B5="x")*(C1:C5>0))', grid)).toEqual({
      kind: "formula-array",
      rows: [["alpha"], ["delta"]],
    });
    expect(evaluateFormula('=SUMPRODUCT(--(B1:B5="x"),C1:C5)', grid)).toBe(35);
  });

  test("enforces strict Excel equality semantics in formulaValuesEqual", () => {
    expect(formulaValuesEqual(1, 1)).toBe(true);
    expect(formulaValuesEqual("abc", "ABC")).toBe(true);
    expect(formulaValuesEqual(true, true)).toBe(true);
    expect(formulaValuesEqual(null, 0)).toBe(true);
    expect(formulaValuesEqual(null, "")).toBe(true);
    expect(formulaValuesEqual(null, false)).toBe(true);
    expect(formulaValuesEqual(0, null)).toBe(true);
    expect(formulaValuesEqual(1, "1")).toBe(false);
    expect(formulaValuesEqual(true, "TRUE")).toBe(false);
    expect(formulaValuesEqual(null, "null")).toBe(false);
    expect(formulaValuesEqual(true, 1)).toBe(false);
    expect(formulaValuesEqual(createFormulaError("NA"), 1)).toEqual(createFormulaError("NA"));
    expect(formulaValuesEqual(1, createFormulaError("DIV0"))).toEqual(createFormulaError("DIV0"));
  });

  test("performs full 2D Excel array broadcasting with #N/A padding and 100k #CALC! guard", () => {
    const empty = resolver();
    expect(evaluateFormulaRuntime("={1,2,3}+{10;20}", empty)).toEqual({
      kind: "formula-array",
      rows: [
        [11, 12, 13],
        [21, 22, 23],
      ],
    });
    expect(evaluateFormulaRuntime("={1,2,3}+{10,20}", empty)).toEqual({
      kind: "formula-array",
      rows: [[11, 22, createFormulaError("NA")]],
    });
    expect(evaluateFormulaRuntime("={5}+{10,20;30,40}", empty)).toEqual({
      kind: "formula-array",
      rows: [
        [15, 25],
        [35, 45],
      ],
    });
    expect(evaluateFormulaRuntime("=SEQUENCE(400,1)+SEQUENCE(1,400)", empty)).toEqual(
      createFormulaError("CALC"),
    );
  });

  test("propagates arrays, enforces strict SWITCH typing, and preserves lazy short-circuiting", () => {
    const empty = resolver();
    expect(evaluateFormulaRuntime("=IFERROR(1/0,{10;20})", empty)).toEqual({
      kind: "formula-array",
      rows: [[10], [20]],
    });
    expect(evaluateFormulaRuntime("=IFERROR({1,#DIV/0!,#N/A},{10;20})", empty)).toEqual({
      kind: "formula-array",
      rows: [
        [1, 10, 10],
        [1, 20, 20],
      ],
    });
    expect(evaluateFormulaRuntime("=IFNA({1,#N/A},{10,20})", empty)).toEqual({
      kind: "formula-array",
      rows: [[1, 20]],
    });
    expect(evaluateFormulaRuntime("=IFS({TRUE;FALSE},10,{FALSE;TRUE},{20,30})", empty)).toEqual({
      kind: "formula-array",
      rows: [
        [10, 10],
        [20, 30],
      ],
    });
    expect(evaluateFormulaRuntime("=IFS({TRUE;FALSE},10)", empty)).toEqual({
      kind: "formula-array",
      rows: [[10], [createFormulaError("NA")]],
    });

    // Strict SWITCH equality
    expect(evaluateFormula('=SWITCH(1,"1","str",1,"num")', empty)).toBe("num");
    expect(evaluateFormula('=SWITCH(TRUE,"TRUE","str",TRUE,"bool")', empty)).toBe("bool");
    expect(evaluateFormula('=SWITCH(A1,"null","str",0,"zero")', empty)).toBe("zero");
    expect(evaluateFormula('=SWITCH("abc","ABC","match")', empty)).toBe("match");
    expect(
      evaluateFormulaRuntime('=SWITCH({1;2;"1"},1,"one","1","str-one",2,"two")', empty),
    ).toEqual({
      kind: "formula-array",
      rows: [["one"], ["two"], ["str-one"]],
    });
    expect(evaluateFormulaRuntime('=SWITCH(1,{1;2},"hit","miss")', empty)).toEqual({
      kind: "formula-array",
      rows: [["hit"], ["miss"]],
    });
    expect(evaluateFormulaRuntime("=SWITCH({1;2},1,{10,20},2,{30,40})", empty)).toEqual({
      kind: "formula-array",
      rows: [
        [10, 20],
        [30, 40],
      ],
    });

    // Lazy non-cyclic short-circuiting in workbook evaluation
    const spillWorkbook = createTestWorkbook();
    const sw = getActiveSheet(spillWorkbook);
    setCellContent(
      sw,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=IFERROR({1,2},A1)" } },
    );
    setCellContent(
      sw,
      { row: 0, column: 2 },
      { kind: "formula", formula: { source: "=IFNA({1,#DIV/0!},C1)" } },
    );
    setCellContent(
      sw,
      { row: 0, column: 4 },
      { kind: "formula", formula: { source: "=IFS({TRUE;TRUE},10,TRUE,E1)" } },
    );
    setCellContent(
      sw,
      { row: 0, column: 6 },
      { kind: "formula", formula: { source: "=IFS({FALSE;FALSE},G1,{TRUE;TRUE},5)" } },
    );
    setCellContent(
      sw,
      { row: 0, column: 8 },
      { kind: "formula", formula: { source: '=SWITCH({1;2},1,"a",2,"b",I1)' } },
    );
    setCellContent(
      sw,
      { row: 0, column: 10 },
      { kind: "formula", formula: { source: "=IFS(TRUE,{10;20},FALSE,K1)" } },
    );
    const ev = createSheetEvaluator(sw);
    expect(ev.getRuntimeValue?.({ row: 0, column: 0 })).toEqual({
      kind: "formula-array",
      rows: [[1, 2]],
    });
    expect(ev.getRuntimeValue?.({ row: 0, column: 2 })).toEqual({
      kind: "formula-array",
      rows: [[1, createFormulaError("DIV0")]],
    });
    expect(ev.getRuntimeValue?.({ row: 0, column: 4 })).toEqual({
      kind: "formula-array",
      rows: [[10], [10]],
    });
    expect(ev.getRuntimeValue?.({ row: 0, column: 6 })).toEqual({
      kind: "formula-array",
      rows: [[5], [5]],
    });
    expect(ev.getRuntimeValue?.({ row: 0, column: 8 })).toEqual({
      kind: "formula-array",
      rows: [["a"], ["b"]],
    });
    expect(ev.getRuntimeValue?.({ row: 0, column: 10 })).toEqual({
      kind: "formula-array",
      rows: [[10], [20]],
    });

    // Workbook dependency scheduling across array IFERROR, IFS, SWITCH with formula branches
    const depWorkbook = createTestWorkbook();
    const dw = getActiveSheet(depWorkbook);
    setCellContent(dw, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=1" } });
    setCellContent(dw, { row: 1, column: 0 }, { kind: "formula", formula: { source: "=1/0" } });
    setCellContent(dw, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=99" } });
    setCellContent(
      dw,
      { row: 0, column: 2 },
      { kind: "formula", formula: { source: "=IFERROR(A1:A2,B1)" } },
    );
    setCellContent(dw, { row: 0, column: 4 }, { kind: "formula", formula: { source: "=1" } });
    setCellContent(dw, { row: 1, column: 4 }, { kind: "formula", formula: { source: "=0" } });
    setCellContent(dw, { row: 0, column: 5 }, { kind: "formula", formula: { source: "=20" } });
    setCellContent(dw, { row: 0, column: 6 }, { kind: "formula", formula: { source: "=0" } });
    setCellContent(dw, { row: 1, column: 6 }, { kind: "formula", formula: { source: "=1" } });
    setCellContent(dw, { row: 0, column: 7 }, { kind: "formula", formula: { source: "=30" } });
    setCellContent(
      dw,
      { row: 0, column: 8 },
      { kind: "formula", formula: { source: "=IFS(E1:E2,F1,G1:G2,H1)" } },
    );
    setCellContent(
      dw,
      { row: 0, column: 10 },
      { kind: "formula", formula: { source: "=SWITCH(E1:E2,1,F1,0,H1,K1)" } },
    );
    const dev = createSheetEvaluator(dw);
    expect(dev.getRuntimeValue?.({ row: 0, column: 2 })).toEqual({
      kind: "formula-array",
      rows: [[1], [99]],
    });
    expect(dev.getRuntimeValue?.({ row: 0, column: 8 })).toEqual({
      kind: "formula-array",
      rows: [[20], [30]],
    });
    expect(dev.getRuntimeValue?.({ row: 0, column: 10 })).toEqual({
      kind: "formula-array",
      rows: [[20], [30]],
    });
  });

  test("rejects AGGREGATE(109, ...) with #VALUE! while keeping SUBTOTAL(109, ...)", () => {
    const grid = resolver([
      ["0:0", 10],
      ["1:0", 20],
      ["2:0", 30],
    ]);
    expect(evaluateFormula("=AGGREGATE(109,0,A1:A3)", grid)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula("=SUBTOTAL(109,A1:A3)", grid)).toBe(60);
  });

  test("formats negative dates/times as ######, normalizes -0 serials, and returns #VALUE! in TEXT()", () => {
    const empty = resolver();
    const zeroParts = excelSerialToDateParts(-0, "1900");
    expect(Object.is(zeroParts.hour, 0)).toBe(true);
    expect(Object.is(zeroParts.millisecond, 0)).toBe(true);

    expect(formatCellNumberValue(-1, { kind: "date", code: "yyyy-mm-dd" }).text).toBe("######");
    expect(formatCellNumberValue(-0.5, { kind: "time", code: "h:mm:ss" }).text).toBe("######");
    expect(formatCellNumberValue(-0.5, { kind: "time", code: "[h]:mm:ss" }).text).toBe("######");
    expect(formatCellNumberValue(-0.5, { kind: "custom", code: "[h]" }).text).toBe("######");
    expect(formatCellNumberValue(-1, { kind: "custom", code: "[m]" }).text).toBe("######");
    expect(formatCellNumberValue(-1, { kind: "custom", code: "[s]" }).text).toBe("######");
    expect(
      formatCellNumberValue(-1, { kind: "date", code: "yyyy-mm-dd" }, { dateSystem: "1904" }).text,
    ).toBe("######");
    expect(formatCellNumberValue(2958466, { kind: "date", code: "yyyy-mm-dd" }).text).toBe(
      "######",
    );
    expect(() =>
      formatCellNumberValue(-1, { kind: "custom", code: "[h]" }, { dateErrorThrows: true }),
    ).toThrow(RangeError);
    expect(() =>
      formatCellNumberValue(-1, { kind: "date", code: "yyyy-mm-dd" }, { dateErrorThrows: true }),
    ).toThrow(RangeError);

    expect(evaluateFormula('=TEXT(-1,"yyyy-mm-dd")', empty)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=TEXT(-0.5,"[h]")', empty)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=TEXT(-0.5,"h:mm:ss")', empty)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula('=TEXT(99999999,"yyyy-mm-dd")', empty)).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateFormula('=TEXT(-1,"0.00")', empty)).toBe("-1.00");
  });
});
