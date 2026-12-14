import { describe, expect, test } from "vitest";
import {
  applyWorkbookCommand,
  createDeleteSheetCommand,
  createRenameSheetCommand,
  createUpsertDefinedNameCommand,
} from "../../commands/index.js";
import { createWorkbookCalculationSession } from "../../formula/calculation-session.js";
import { evaluateFormula, evaluateFormulaRuntime } from "../../formula/evaluate.js";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  type FormulaFunctionDefinition,
  type FormulaFunctionRegistry,
} from "../../formula/functions.js";
import { defineFunction, formulaError, scalar } from "../../formula/functions/helpers.js";
import { parseFormula } from "../../formula/parser.js";
import { parseFormulaReference } from "../../formula/reference-model.js";
import {
  collectFormulaEvaluationDependencies,
  collectFormulaRanges,
  collectFormulaReferences,
} from "../../formula/references.js";
import { isFormulaArray } from "../../formula/runtime.js";
import {
  createFormulaError,
  FORMULA_ERROR_TOKENS,
  formulaErrorCodeFromToken,
  isFormulaError,
  type FormulaErrorCode,
  type FormulaEvaluationResolver,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "../../formula/types.js";
import { hasVolatileDependency } from "../../goal-seek.js";
import { executeWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import {
  formatCellContentForInput,
  formatComputedValueForDisplay,
  parseCellContent,
} from "../../input.js";
import { solvePlanning } from "../../planning-solver.js";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
} from "../../workbook.js";
import { createTestWorkbook, createTestWorkbookSession } from "../helpers.js";

function gridResolver(entries: readonly [string, FormulaValue][] = []): FormulaEvaluationResolver {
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

function createRefTestRegistry(): FormulaFunctionRegistry {
  const extra: FormulaFunctionDefinition[] = [
    defineFunction(
      {
        name: "INDIRECT",
        category: "Lookup",
        minArgs: 1,
        maxArgs: 2,
        arguments: [{ name: "ref_text" }, { name: "a1", optional: true }],
        lazy: false,
        volatile: true,
      },
      (context) => {
        const refText = scalar(context.evaluateArgument(0));
        if (isFormulaError(refText)) return refText;
        if (typeof refText !== "string") return formulaError("VALUE");
        const a1Raw = context.argumentCount === 2 ? scalar(context.evaluateArgument(1)) : true;
        if (isFormulaError(a1Raw)) return a1Raw;
        if (typeof a1Raw !== "boolean" && typeof a1Raw !== "number") return formulaError("VALUE");
        const resolved = context.resolveDynamicReference?.(
          refText,
          typeof a1Raw === "boolean" ? a1Raw : a1Raw !== 0,
          context.address,
        );
        if (!resolved) return formulaError("REF");
        if (isFormulaError(resolved)) return resolved;
        if (resolved.kind === "scalar") return resolved.value as FormulaValue;
        return null;
      },
    ),
    defineFunction(
      {
        name: "OFFSET",
        category: "Lookup",
        minArgs: 3,
        maxArgs: 5,
        arguments: [
          { name: "reference" },
          { name: "rows" },
          { name: "cols" },
          { name: "height", optional: true },
          { name: "width", optional: true },
        ],
        lazy: false,
        volatile: true,
      },
      (context) => {
        const ref = context.evaluateArgument(0);
        if (ref.kind === "areas") return formulaError("VALUE");
        const origin =
          ref.kind === "range"
            ? ref.bounds
            : ref.source === "reference" && ref.address
              ? {
                  start: ref.address,
                  end: ref.address,
                  ...(ref.address.sheetName ? { sheetName: ref.address.sheetName } : {}),
                }
              : undefined;
        if (!origin) return formulaError("VALUE");
        const rows = scalar(context.evaluateArgument(1));
        const cols = scalar(context.evaluateArgument(2));
        const height = context.argumentCount >= 4 ? scalar(context.evaluateArgument(3)) : undefined;
        const width = context.argumentCount === 5 ? scalar(context.evaluateArgument(4)) : undefined;
        for (const arg of [rows, cols, height, width]) {
          if (isFormulaError(arg)) return arg;
          if (arg !== undefined && typeof arg !== "number") return formulaError("VALUE");
        }
        const resolved = context.resolveOffsetReference?.(
          origin,
          rows as number,
          cols as number,
          height as number | undefined,
          width as number | undefined,
        );
        if (!resolved) return formulaError("REF");
        if (isFormulaError(resolved)) return resolved;
        return resolved.kind === "scalar" ? (resolved.value as FormulaValue) : null;
      },
    ),
    defineFunction(
      {
        name: "ISREF",
        category: "Information",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "value" }],
        lazy: false,
      },
      (context) => {
        const arg = context.evaluateArgument(0);
        return arg.kind !== "scalar" || arg.source === "reference";
      },
    ),
    defineFunction(
      {
        name: "SHEET",
        category: "Information",
        minArgs: 0,
        maxArgs: 1,
        arguments: [{ name: "value", optional: true }],
        lazy: false,
      },
      (context) => {
        if (context.argumentCount === 0) {
          return context.getSheetIndex?.() ?? formulaError("NA");
        }
        const arg = context.evaluateArgument(0);
        if (arg.kind === "areas") return formulaError("VALUE");
        const sheetName =
          arg.kind === "range"
            ? arg.bounds?.sheetName
            : arg.source === "reference"
              ? arg.address?.sheetName
              : undefined;
        if (arg.kind === "scalar" && arg.source !== "reference") return formulaError("VALUE");
        return context.getSheetIndex?.(sheetName) ?? formulaError("NA");
      },
    ),
    defineFunction(
      {
        name: "SHEETS",
        category: "Information",
        minArgs: 0,
        maxArgs: 1,
        arguments: [{ name: "reference", optional: true }],
        lazy: false,
      },
      (context) => {
        if (context.argumentCount === 0) {
          return context.getSheetCount?.() ?? formulaError("NA");
        }
        const arg = context.evaluateArgument(0);
        if (arg.kind === "areas") {
          return arg.is3D ? (arg.sheetSpanCount ?? arg.areas.length) : formulaError("VALUE");
        }
        if (arg.kind === "range" || (arg.kind === "scalar" && arg.source === "reference")) return 1;
        return formulaError("VALUE");
      },
    ),
    defineFunction(
      {
        name: "ISFORMULA",
        category: "Information",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "reference" }],
        lazy: false,
      },
      (context) => {
        const arg = context.evaluateArgument(0);
        if (arg.kind === "areas") return formulaError("VALUE");
        const addr = arg.kind === "range" ? arg.bounds?.start : arg.address;
        const sheetName = arg.kind === "range" ? arg.bounds?.sheetName : arg.address?.sheetName;
        if (!addr || (arg.kind === "scalar" && arg.source !== "reference"))
          return formulaError("VALUE");
        const raw = context.getCellFormula?.(addr, sheetName);
        return raw === undefined ? formulaError("REF") : raw !== null;
      },
    ),
    defineFunction(
      {
        name: "FORMULATEXT",
        category: "Lookup",
        minArgs: 1,
        maxArgs: 1,
        arguments: [{ name: "reference" }],
        lazy: false,
      },
      (context) => {
        const arg = context.evaluateArgument(0);
        if (arg.kind === "areas") return formulaError("VALUE");
        const addr = arg.kind === "range" ? arg.bounds?.start : arg.address;
        const sheetName = arg.kind === "range" ? arg.bounds?.sheetName : arg.address?.sheetName;
        if (!addr || (arg.kind === "scalar" && arg.source !== "reference"))
          return formulaError("VALUE");
        const raw = context.getCellFormula?.(addr, sheetName);
        return raw ? raw : formulaError("NA");
      },
    ),
  ];
  const byName = new Map(extra.map((item) => [item.metadata.name, item]));
  return {
    get: (name) => byName.get(name.toUpperCase()) ?? DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name),
    list: () => [
      ...DEFAULT_FORMULA_FUNCTION_REGISTRY.list(),
      ...extra.map((item) => item.metadata),
    ],
  };
}

const REF_TEST_REGISTRY = createRefTestRegistry();

describe("Wave 3A-1 syntax, iteration, and reference foundation", () => {
  test("supports #FIELD!, #CONNECT!, #BLOCKED!, and #UNKNOWN! error tokens cleanly", () => {
    for (const [code, token] of [
      ["FIELD", "#FIELD!"],
      ["CONNECT", "#CONNECT!"],
      ["BLOCKED", "#BLOCKED!"],
      ["UNKNOWN", "#UNKNOWN!"],
    ] as const) {
      expect(FORMULA_ERROR_TOKENS[code]).toBe(token);
      expect(formulaErrorCodeFromToken(token.toLowerCase())).toBe(code);
      const err = createFormulaError(code);
      expect(formatComputedValueForDisplay(err)).toBe(token);
      expect(parseCellContent(formatCellContentForInput({ kind: "error", error: err }))).toEqual({
        kind: "error",
        error: err,
      });
      expect(evaluateFormula(`=${token}`, gridResolver())).toEqual(err);
    }
    expect(() => createFormulaError("BOGUS" as FormulaErrorCode)).toThrow(TypeError);
  });

  test("persists prior iterative values across session recalculations and prunes on edits or disablement", () => {
    const workbook = createTestWorkbook();
    workbook.calculation = {
      mode: "automatic",
      iterative: true,
      maxIterations: 1,
      maxChange: 0.001,
    };
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=A1+1" } });
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=A1*10" } },
    );

    const session = createWorkbookCalculationSession(workbook);
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(1);
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 1 })).toBe(10);

    session.recalculate();
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(2);
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 1 })).toBe(20);

    session.recalculate();
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(3);

    // Replacing A1 with a literal and back to =A1+1 restarts from 1.
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 5 });
    session.invalidateCells([{ sheetId: sheet.id, address: { row: 0, column: 0 } }]);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=A1+1" } });
    session.invalidateCells([{ sheetId: sheet.id, address: { row: 0, column: 0 } }]);
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(1);

    session.recalculate();
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(2);

    // Turning iterative off clears prior state even if re-enabled later.
    workbook.calculation = { ...workbook.calculation, iterative: false };
    session.invalidate();
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toEqual(
      createFormulaError("CYCLE"),
    );
    workbook.calculation = { ...workbook.calculation, iterative: true };
    session.invalidate();
    expect(session.getEvaluator(sheet.id).getComputedValue({ row: 0, column: 0 })).toBe(1);
  });

  test("marks iterative: true in onFormulaEvaluated ONLY for solved iterative SCC cells", () => {
    const workbook = createTestWorkbook();
    workbook.calculation = {
      mode: "automatic",
      iterative: true,
      maxIterations: 1,
      maxChange: 0.001,
    };
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=A1+1" } });
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=A1*10" } },
    );

    const seen: Array<{
      row: number;
      col: number;
      iterative?: boolean;
      value: FormulaRuntimeValue;
    }> = [];
    const evaluator = createWorkbookEvaluator(workbook, sheet.id, {
      onFormulaEvaluated: (entry) => {
        seen.push({
          row: entry.address.row,
          col: entry.address.column,
          iterative: entry.iterative,
          value: entry.value,
        });
      },
    });
    expect(evaluator.getComputedValue({ row: 0, column: 1 })).toBe(10);
    const iterEntries = seen.filter((item) => item.iterative === true);
    expect(iterEntries).toEqual([{ row: 0, col: 0, iterative: true, value: 1 }]);
    const consumerEntry = seen.find((item) => item.col === 1 && item.value === 10);
    expect(consumerEntry?.iterative).toBeUndefined();
  });

  test("parses postfix call, @ implicit intersection, space intersection, union, and 3D references with right precedence", () => {
    // Postfix calls
    const lambdaCall = parseFormula("=LAMBDA(x, x+1)(5)");
    expect(lambdaCall.ok).toBe(true);
    if (lambdaCall.ok) expect(lambdaCall.ast.expression.kind).toBe("call");

    const chainedCall = parseFormula("=LAMBDA(x, LAMBDA(y, x+y))(1)(2)");
    expect(chainedCall.ok).toBe(true);
    if (chainedCall.ok) {
      expect(chainedCall.ast.expression.kind).toBe("call");
      if (chainedCall.ast.expression.kind === "call") {
        expect(chainedCall.ast.expression.callee.kind).toBe("call");
      }
    }

    const parenIdCall = parseFormula("=(f)(5)");
    expect(parenIdCall.ok).toBe(true);
    if (parenIdCall.ok && parenIdCall.ast.expression.kind === "call") {
      expect(parenIdCall.ast.expression.callee.kind).toBe("identifier");
    }

    const chooseCall = parseFormula("=CHOOSE(1, f, g)(5)");
    expect(chooseCall.ok).toBe(true);
    if (chooseCall.ok && chooseCall.ast.expression.kind === "call") {
      expect(chooseCall.ast.expression.callee.kind).toBe("function");
    }

    expect(parseFormula("=1(2)").ok).toBe(false);
    expect(parseFormula("=A1(2)").ok).toBe(false);
    expect(parseFormula("=(1)(2)").ok).toBe(false);
    expect(parseFormula("=(A1)(2)").ok).toBe(false);
    expect(parseFormula("=LOG10(10)").ok).toBe(true);
    expect(parseFormula("=SUM (A1)").ok).toBe(true);

    // @ precedence: tighter than unary +/-, looser than space intersection & union
    const negAt = parseFormula("=-@A1:A3");
    expect(negAt.ok).toBe(true);
    if (negAt.ok && negAt.ast.expression.kind === "unary") {
      expect(negAt.ast.expression.operator).toBe("-");
      expect(negAt.ast.expression.operand.kind).toBe("unary");
      if (negAt.ast.expression.operand.kind === "unary") {
        expect(negAt.ast.expression.operand.operator).toBe("@");
      }
    }

    const powAt = parseFormula("=@A1:A3^2");
    expect(powAt.ok).toBe(true);
    if (powAt.ok && powAt.ast.expression.kind === "binary") {
      expect(powAt.ast.expression.operator).toBe("^");
      expect(powAt.ast.expression.left.kind).toBe("unary");
    }

    const atIntersect = parseFormula("=@A1:B3 B1:C3");
    expect(atIntersect.ok).toBe(true);
    if (atIntersect.ok && atIntersect.ast.expression.kind === "unary") {
      expect(atIntersect.ast.expression.operator).toBe("@");
      expect(atIntersect.ast.expression.operand.kind).toBe("binary");
      if (atIntersect.ast.expression.operand.kind === "binary") {
        expect(atIntersect.ast.expression.operand.operator).toBe(" ");
      }
    }

    expect(parseFormula("={@1}").ok).toBe(false);
    expect(parseFormula("=Table1[@Amount]").ok).toBe(true);

    // Space intersection and union precedence
    const spaceInter = parseFormula("=A1:B5 $B$2:$C$6");
    expect(spaceInter.ok).toBe(true);
    if (spaceInter.ok) {
      expect(spaceInter.ast.expression.kind).toBe("binary");
      if (spaceInter.ast.expression.kind === "binary") {
        expect(spaceInter.ast.expression.operator).toBe(" ");
      }
    }
    expect(parseFormula("=A1 2").ok).toBe(false);
    expect(parseFormula('="a" "b"').ok).toBe(false);
    expect(parseFormula("=A1,B1").ok).toBe(false);

    const unionAst = parseFormula("=(A1:B2, C1:D2)");
    expect(unionAst.ok).toBe(true);
    if (unionAst.ok) {
      expect(unionAst.ast.expression.kind).toBe("union");
    }
    const singleParen = parseFormula("=(A1:B2)");
    expect(singleParen.ok).toBe(true);
    if (singleParen.ok) {
      expect(singleParen.ast.expression.kind).toBe("range");
    }

    // 3D references: all 5 quoting combinations + axis ranges, reject spill #, reference-model stays 2D
    for (const source of [
      "='S1:S3'!A1",
      "=S1:S3!A1",
      "='S1':S3!A1",
      "=S1:'S3'!A1",
      "='S1':'S3'!A1",
      "='S1:S3'!A1:B2",
      "=S1:S3!A:B",
      "='S1:S3'!1:2",
      "=SUM(Jan:Dec!A1)",
      "=SUM(First:S2!A1:B2)",
    ]) {
      const parsed = parseFormula(source);
      expect(parsed.ok, source).toBe(true);
      const refs = collectFormulaReferences(source);
      if (refs.length > 0) {
        if (source.includes("S1") && source.includes("S3")) {
          expect(refs[0]!.sheetName).toBe("S1");
          expect(refs[0]!.endSheetName).toBe("S3");
        }
      }
    }
    expect(parseFormula("='S1:S3'!A1#").ok).toBe(false);
    expect(parseFormula("=S1:S3!A1#").ok).toBe(false);
    expect(parseFormula("='S1:'!A1").ok).toBe(false);
    expect(parseFormula("=':S3'!A1").ok).toBe(false);
    expect(parseFormula("='S1:S2:S3'!A1").ok).toBe(false);
    expect(
      parseFormulaReference("'S1:S3'!A1", {
        currentSheetId: "s1",
        resolveSheetId: () => "s1",
      }),
    ).toBeNull();
  });

  test("evaluates @ implicit intersection geometrically, narrows dependencies, and prevents false spills", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 10 });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: 20 });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: 30 });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 100 });
    setCellContent(sheet, { row: 0, column: 2 }, { kind: "literal", value: 200 });
    // Whole-column @A:A at C2 (row 1, col 2) must not hit MAX_MATRIX_CELLS #CALC!
    setCellContent(sheet, { row: 1, column: 2 }, { kind: "formula", formula: { source: "=@A:A" } });
    // 1-row intersection at C3? No, C1 is literal 200; evaluate @A1:C1 at B2 (row 1, col 1) -> 100!
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=@A1:C1" } },
    );
    // Out-of-bounds row at D5 (row 4, col 3) -> #VALUE!
    setCellContent(
      sheet,
      { row: 4, column: 3 },
      { kind: "formula", formula: { source: "=@A1:A3" } },
    );
    // 2D & union -> #VALUE!
    setCellContent(
      sheet,
      { row: 1, column: 3 },
      { kind: "formula", formula: { source: "=@A1:B2" } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 4 },
      { kind: "formula", formula: { source: "=@(A1,A2)" } },
    );
    // Array literal and dynamic array -> [0][0]
    setCellContent(
      sheet,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: "=@{7,8;9,10}" } },
    );
    setCellContent(
      sheet,
      { row: 2, column: 2 },
      { kind: "formula", formula: { source: "=@SEQUENCE(3,1,5)" } },
    );
    // Spill @E1# at F2 (row 1)
    setCellContent(
      sheet,
      { row: 0, column: 5 },
      { kind: "formula", formula: { source: "=SEQUENCE(3,1,11)" } },
    );
    setCellContent(sheet, { row: 1, column: 6 }, { kind: "formula", formula: { source: "=@F1#" } });

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    expect(evaluator.getComputedValue({ row: 1, column: 2 })).toBe(20);
    expect(evaluator.getComputedValue({ row: 1, column: 1 })).toBe(100);
    expect(evaluator.getComputedValue({ row: 4, column: 3 })).toEqual(createFormulaError("VALUE"));
    expect(evaluator.getComputedValue({ row: 1, column: 3 })).toEqual(createFormulaError("VALUE"));
    expect(evaluator.getComputedValue({ row: 1, column: 4 })).toEqual(createFormulaError("VALUE"));
    expect(evaluator.getComputedValue({ row: 2, column: 1 })).toBe(7);
    expect(evaluator.getComputedValue({ row: 2, column: 2 })).toBe(5);
    expect(evaluator.getComputedValue({ row: 1, column: 6 })).toBe(12);
    expect([...(evaluator.getSpillProjections?.() ?? [])].every((p) => p.root.column !== 2)).toBe(
      true,
    );

    // Dependency narrowing: B2 = @A1:A3 while A1 = B2 must NOT report a false cycle!
    const narrowWb = createTestWorkbook();
    const narrowSheet = getActiveSheet(narrowWb);
    setCellContent(
      narrowSheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=B2" } },
    );
    setCellContent(narrowSheet, { row: 1, column: 0 }, { kind: "literal", value: 42 });
    setCellContent(
      narrowSheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=@A1:A3" } },
    );
    const narrowEval = createWorkbookEvaluator(narrowWb, narrowSheet.id);
    expect(narrowEval.getComputedValue({ row: 1, column: 1 })).toBe(42);
    expect(narrowEval.getComputedValue({ row: 0, column: 0 })).toBe(42);
  });

  test("evaluates space intersection, distributes over unions, preserves single-cell address, and narrows dependencies", () => {
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    const other = createSheet("Other", "other");
    insertSheet(workbook, other);
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        setCellContent(
          sheet,
          { row: r, column: c },
          { kind: "literal", value: (r + 1) * 10 + c + 1 },
        );
      }
    }
    setCellContent(other, { row: 1, column: 1 }, { kind: "literal", value: 999 });

    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    // 1x1 intersection B2 (row 1, col 1 -> 22)
    expect(evaluator.evaluateFormula!("=A1:B2 B2:C3", { row: 5, column: 0 })).toBe(22);
    expect(evaluator.evaluateFormula!("=ROW(A1:B2 B2:C3)", { row: 5, column: 0 })).toBe(2);
    expect(evaluator.evaluateFormula!("=COLUMN(A1:B2 B2:C3)", { row: 5, column: 0 })).toBe(2);
    // 2x2 intersection B2:C3
    expect(evaluator.evaluateFormula!("=SUM(A1:C3 B2:D4)", { row: 5, column: 0 })).toBe(
      22 + 23 + 32 + 33,
    );
    // Mixed explicit/implicit sheet on same sheet
    expect(evaluator.evaluateFormula!("=Sheet1!A1:B2 B2:C3", { row: 5, column: 0 })).toBe(22);
    // Disjoint and cross-sheet -> #NULL!
    expect(evaluator.evaluateFormula!("=A1:A2 C1:C2", { row: 5, column: 0 })).toEqual(
      createFormulaError("NULL"),
    );
    expect(evaluator.evaluateFormula!("=A1:B2 Other!B2:C3", { row: 5, column: 0 })).toEqual(
      createFormulaError("NULL"),
    );
    // Distributes over unions
    expect(evaluator.evaluateFormula!("=AREAS((A1:B2, C1:D2) B1:D2)", { row: 5, column: 0 })).toBe(
      2,
    );
    expect(evaluator.evaluateFormula!("=SUM((A1:B2, C1:D2) B2:D2)", { row: 5, column: 0 })).toBe(
      22 + 23 + 24,
    );

    // Dependency narrowing: C1 = SUM(A1:A5 A2:B3) with A1 = C1 must NOT cycle!
    const depWb = createTestWorkbook();
    const depSheet = getActiveSheet(depWb);
    setCellContent(
      depSheet,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=C1" } },
    );
    setCellContent(depSheet, { row: 1, column: 0 }, { kind: "literal", value: 5 });
    setCellContent(depSheet, { row: 2, column: 0 }, { kind: "literal", value: 6 });
    setCellContent(
      depSheet,
      { row: 0, column: 2 },
      { kind: "formula", formula: { source: "=SUM(A1:A5 A2:B3)" } },
    );
    const depEval = createWorkbookEvaluator(depWb, depSheet.id);
    expect(depEval.getComputedValue({ row: 0, column: 2 })).toBe(11);
    expect(depEval.getComputedValue({ row: 0, column: 0 })).toBe(11);
  });

  test("handles multi-area unions in AREAS, INDEX area_num, SUBTOTAL/AGGREGATE, and area guards", () => {
    const grid = gridResolver([
      ["0:0", 1],
      ["0:1", 2],
      ["1:0", 3],
      ["1:1", 4],
      ["0:2", 10],
      ["0:3", 20],
      ["1:2", 30],
      ["1:3", 40],
    ]);
    expect(evaluateFormula("=AREAS((A1:B2, C1:D2))", grid)).toBe(2);
    expect(evaluateFormula("=AREAS(((A1, B1), C1:D2))", grid)).toBe(3);
    expect(evaluateFormula("=AREAS(A1)", grid)).toBe(1);
    expect(evaluateFormula("=AREAS(5)", grid)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula("=INDEX((A1:B2, C1:D2), 2, 1, 2)", grid)).toBe(30);
    expect(evaluateFormulaRuntime("=INDEX((A1:B2, C1:D2), 0, 2, 2)", grid)).toEqual({
      kind: "formula-array",
      rows: [[20], [40]],
    });
    expect(evaluateFormula("=INDEX((A1:B2, C1:D2), 1, 1, 3)", grid)).toEqual(
      createFormulaError("REF"),
    );
    expect(evaluateFormula("=ROW(INDEX((A1:B2, C1:D2), 2, 2, 2))", grid)).toBe(2);
    expect(evaluateFormula("=COLUMN(INDEX((A1:B2, C1:D2), 2, 2, 2))", grid)).toBe(4);

    // Guards on multi-area unions
    expect(evaluateFormula("=IFERROR((A1, C1), 99)", grid)).toBe(99);
    expect(evaluateFormula("=COUNTIF((A1, C1), 1)", grid)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula("=COUNTBLANK((A1, C1))", grid)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula("=VLOOKUP(1, (A1:B2, C1:D2), 2)", grid)).toEqual(
      createFormulaError("VALUE"),
    );
    expect(evaluateFormula("=ROWS((A1, C1))", grid)).toEqual(createFormulaError("VALUE"));
    expect(evaluateFormula("=SUMPRODUCT((A1, C1))", grid)).toEqual(createFormulaError("VALUE"));

    // SUBTOTAL and AGGREGATE accept areas entries with hidden/nested exclusions
    const workbook = createTestWorkbook();
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 5 });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: 7 });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 10 });
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=SUBTOTAL(9, A1:A1)" } },
    );
    sheet.hiddenRows = new Set([1]);
    const evalSheet = createWorkbookEvaluator(workbook, sheet.id);
    expect(
      evalSheet.evaluateFormula!("=SUBTOTAL(109, (A1:A2, B1:B2))", { row: 5, column: 0 }),
    ).toBe(15);
    expect(
      evalSheet.evaluateFormula!("=AGGREGATE(9, 1, (A1:A2, B1:B2))", { row: 5, column: 0 }),
    ).toBe(15);
  });

  test("evaluates 3D references across sheet spans and invalidates incrementally on intermediate sheet edits", () => {
    const workbook = createWorkbook({ id: "w3d", sheetId: "s1", sheetName: "S1" });
    const s2 = createSheet("S2", "s2");
    const s3 = createSheet("S3", "s3");
    const summary = createSheet("Summary", "summary");
    insertSheet(workbook, s2);
    insertSheet(workbook, s3);
    insertSheet(workbook, summary);

    setCellContent(
      workbook.sheets.get("s1")!,
      { row: 0, column: 0 },
      { kind: "literal", value: 10 },
    );
    setCellContent(s2, { row: 0, column: 0 }, { kind: "literal", value: 20 });
    setCellContent(s3, { row: 0, column: 0 }, { kind: "literal", value: 30 });
    setCellContent(
      summary,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SUM('S1:S3'!A1)" } },
    );
    setCellContent(
      summary,
      { row: 1, column: 0 },
      { kind: "formula", formula: { source: "=AVERAGE(S3:S1!A1)" } },
    );
    setCellContent(
      summary,
      { row: 2, column: 0 },
      { kind: "formula", formula: { source: "=SUM(S1:'Missing'!A1)" } },
    );
    setCellContent(
      summary,
      { row: 3, column: 0 },
      { kind: "formula", formula: { source: "=AREAS(S1:S3!A1)" } },
    );
    setCellContent(
      summary,
      { row: 4, column: 0 },
      { kind: "formula", formula: { source: "=INDEX(S1:S3!A1:A1, 1, 1)" } },
    );

    const session = createWorkbookCalculationSession(workbook);
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 0, column: 0 })).toBe(60);
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 1, column: 0 })).toBe(20);
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 2, column: 0 })).toEqual(
      createFormulaError("REF"),
    );
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 3, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 4, column: 0 })).toEqual(
      createFormulaError("VALUE"),
    );

    // Incremental targeted invalidation on intermediate sheet S2!A1 updates Summary!A1
    setCellContent(s2, { row: 0, column: 0 }, { kind: "literal", value: 50 });
    session.invalidateCells([{ sheetId: s2.id, address: { row: 0, column: 0 } }]);
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 0, column: 0 })).toBe(90);
    expect(session.getEvaluator(summary.id).getComputedValue({ row: 1, column: 0 })).toBe(30);
  });

  test("exposes evaluator hooks and propagates internal reference identity across INDIRECT/OFFSET/INDEX/IF/CHOOSE/@/space", () => {
    const workbook = createWorkbook({ id: "hooks", sheetId: "s1", sheetName: "Main" });
    const s2 = createSheet("Second Sheet", "s2");
    const s3 = createSheet("Third", "s3");
    insertSheet(workbook, s2);
    insertSheet(workbook, s3);

    const s1 = workbook.sheets.get("s1")!;
    setCellContent(s1, { row: 0, column: 0 }, { kind: "literal", value: 11 });
    setCellContent(s1, { row: 1, column: 0 }, { kind: "literal", value: 22 });
    setCellContent(s1, { row: 2, column: 0 }, { kind: "literal", value: 33 });
    setCellContent(s1, { row: 0, column: 1 }, { kind: "formula", formula: { source: "=A1+1" } });
    setCellContent(s2, { row: 1, column: 2 }, { kind: "formula", formula: { source: "=100*2" } });
    setCellContent(
      s1,
      { row: 0, column: 3 },
      { kind: "formula", formula: { source: "=SEQUENCE(3,1,7)" } },
    );
    setCellContent(s1, { row: 1, column: 2 }, { kind: "literal", value: 77 });

    const s1Eval = createWorkbookEvaluator(workbook, s1.id);
    expect(s1Eval.getComputedValue({ row: 0, column: 1 })).toBe(12);

    const ordered = [...workbook.sheets.values()];
    const resolveSheet = (name?: string) =>
      name ? ordered.find((item) => item.name.toLowerCase() === name.toLowerCase()) : s1;
    const workbookBackedResolver: FormulaEvaluationResolver = {
      resolveCell: ({ row, column, sheetName }) => {
        const target = resolveSheet(sheetName);
        return target
          ? s1Eval.forSheet!(target.id).getComputedValue({ row, column })
          : createFormulaError("REF");
      },
      resolveRange: ({ start, end, sheetName }) => {
        const target = resolveSheet(sheetName);
        if (!target) return [createFormulaError("REF")];
        const view = s1Eval.forSheet!(target.id);
        const out: FormulaValue[] = [];
        for (let r = start.row; r <= end.row; r += 1) {
          for (let c = start.column; c <= end.column; c += 1) {
            out.push(view.getComputedValue({ row: r, column: c }));
          }
        }
        return out;
      },
      resolveSpill: ({ row, column, sheetName }) => {
        const target = resolveSheet(sheetName);
        if (!target) return createFormulaError("REF");
        const val = s1Eval.forSheet!(target.id).getRuntimeValue!({ row, column });
        return isFormulaArray(val) ? val : createFormulaError("REF");
      },
      getCellFormula: (addr, sheetName) => {
        const target = resolveSheet(sheetName);
        if (!target) return undefined;
        const content = target.cells.get(`${addr.row}:${addr.column}`)?.content;
        return content?.kind === "formula" ? content.formula.source : null;
      },
      getSheetIndex: (sheetName) => {
        const target = resolveSheet(sheetName);
        return target ? ordered.indexOf(target) + 1 : null;
      },
      getSheetCount: () => ordered.length,
      get3DSheetNames: (start, end) => {
        const startIdx = ordered.findIndex(
          (item) => item.name.toLowerCase() === start.toLowerCase(),
        );
        const endIdx = ordered.findIndex((item) => item.name.toLowerCase() === end.toLowerCase());
        if (startIdx < 0 || endIdx < 0) return null;
        return ordered
          .slice(Math.min(startIdx, endIdx), Math.max(startIdx, endIdx) + 1)
          .map((item) => item.name);
      },
      resolveDynamicReference: (refText, a1, baseAddress) => {
        const parsed = a1 ? parseFormula(`=${refText}`) : null;
        if (a1 && parsed?.ok && parsed.ast.expression.kind === "reference") {
          const r = parsed.ast.expression.reference;
          const target = resolveSheet(r.sheetName);
          if (!target) return createFormulaError("REF");
          return {
            kind: "scalar",
            source: "reference",
            address: { row: r.row, column: r.column, sheetName: target.name },
            value: s1Eval.forSheet!(target.id).getComputedValue(r),
          };
        }
        if (a1 && parsed?.ok && parsed.ast.expression.kind === "range") {
          const r = parsed.ast.expression.range;
          const target = resolveSheet(r.start.sheetName);
          if (!target) return createFormulaError("REF");
          const bounds = { start: r.start, end: r.end, sheetName: target.name };
          return {
            kind: "range",
            bounds,
            values: workbookBackedResolver.resolveRange(bounds),
            getValue: (row, column) =>
              s1Eval.forSheet!(target.id).getComputedValue({ row, column }),
          };
        }
        if (!a1 && refText === "R2C3" && baseAddress) {
          return {
            kind: "scalar",
            source: "reference",
            address: { row: 1, column: 2, sheetName: s1.name },
            value: s1Eval.getComputedValue({ row: 1, column: 2 }),
          };
        }
        return createFormulaError("REF");
      },
      resolveOffsetReference: (origin, rows, cols, height, width) => {
        const target = resolveSheet(origin.sheetName);
        if (!target) return createFormulaError("REF");
        const startRow = origin.start.row + rows;
        const startCol = origin.start.column + cols;
        const h = height ?? origin.end.row - origin.start.row + 1;
        const w = width ?? origin.end.column - origin.start.column + 1;
        if (h <= 0 || w <= 0 || startRow < 0 || startCol < 0) return createFormulaError("REF");
        if (h === 1 && w === 1) {
          return {
            kind: "scalar",
            source: "reference",
            address: { row: startRow, column: startCol, sheetName: target.name },
            value: s1Eval.forSheet!(target.id).getComputedValue({
              row: startRow,
              column: startCol,
            }),
          };
        }
        const bounds = {
          start: { row: startRow, column: startCol },
          end: { row: startRow + h - 1, column: startCol + w - 1 },
          sheetName: target.name,
        };
        return {
          kind: "range",
          bounds,
          values: workbookBackedResolver.resolveRange(bounds),
          getValue: (row, column) => s1Eval.forSheet!(target.id).getComputedValue({ row, column }),
        };
      },
    };

    const evalRef = (formula: string, address = { row: 1, column: 4 }) =>
      evaluateFormula(formula, workbookBackedResolver, { registry: REF_TEST_REGISTRY, address });

    expect(evalRef('=ISREF(INDIRECT("B1"))')).toBe(true);
    expect(evalRef('=ISFORMULA(INDIRECT("B1"))')).toBe(true);
    expect(evalRef('=FORMULATEXT(INDIRECT("B1"))')).toBe("=A1+1");
    expect(evalRef("=SHEET(INDIRECT(\"'Second Sheet'!C2\"))")).toBe(2);
    expect(evalRef("=ISFORMULA(INDIRECT(\"'Second Sheet'!C2\"))")).toBe(true);
    expect(evalRef("=FORMULATEXT(INDIRECT(\"'Second Sheet'!C2\"))")).toBe("=100*2");
    expect(evalRef('=SUM(INDIRECT("A1:A3"))')).toBe(66);
    expect(evalRef("=ROW(OFFSET(A1, 1, 0))")).toBe(2);
    expect(evalRef('=SUM(OFFSET(INDIRECT("A1"), 0, 0, 3, 1))')).toBe(66);
    expect(evalRef("=ISREF(OFFSET(A1, 1, 0))")).toBe(true);
    expect(evalRef("=OFFSET(A1, 0, 0, 0, 1)")).toEqual(createFormulaError("REF"));
    expect(evalRef("=OFFSET(A1, 0, 0, -1, 1)")).toEqual(createFormulaError("REF"));
    expect(evalRef("=ISFORMULA(INDEX(A1:B2, 1, 2))")).toBe(true);
    expect(evalRef("=FORMULATEXT(INDEX(A1:B2, 1, 2))")).toBe("=A1+1");
    expect(evalRef("=ROW(IF(TRUE, A2:A3, B1:B2))")).toBe(2);
    expect(evalRef('=ISREF(IF(TRUE, INDIRECT("B1"), A1))')).toBe(true);
    expect(evalRef("=FORMULATEXT(CHOOSE(2, A1, B1))")).toBe("=A1+1");
    expect(evalRef("=ISREF(@A1:A3)")).toBe(true);
    expect(evalRef("=ROW(@A1:A3)", { row: 2, column: 4 })).toBe(3);
    expect(evalRef("=ISREF(A1:B2 B1:C2)")).toBe(true);
    expect(evalRef("=FORMULATEXT(A1:B1 B1:C2)")).toBe("=A1+1");
    expect(evalRef("=SHEETS('Main:Third'!A1)")).toBe(3);
    expect(evalRef("=SHEET()")).toBe(1);
    expect(evalRef("=SHEETS()")).toBe(3);
    expect(evalRef("=ISREF(INDEX({1,2},1,1))")).toBe(false);
    expect(evalRef('=INDIRECT("R2C3", FALSE)')).toBe(77);
  });

  test("evaluates quoted 3D sheet spans and cross-sheet @/space expressions in WorkbookEvaluator", () => {
    const workbook = createWorkbook({ id: "evhooks", sheetId: "s1", sheetName: "Main" });
    const s2 = createSheet("Second Sheet", "s2");
    insertSheet(workbook, s2);
    const s1 = workbook.sheets.get("s1")!;
    setCellContent(s1, { row: 0, column: 0 }, { kind: "literal", value: 10 });
    setCellContent(s1, { row: 1, column: 0 }, { kind: "literal", value: 20 });
    setCellContent(s1, { row: 2, column: 0 }, { kind: "formula", formula: { source: "=A1+A2" } });
    setCellContent(s2, { row: 0, column: 0 }, { kind: "formula", formula: { source: "=Main!A3" } });

    const evaluator = createWorkbookEvaluator(workbook, s1.id);
    expect(evaluator.getComputedValue({ row: 2, column: 0 })).toBe(30);
    expect(evaluator.evaluateFormula!("=SUM(Main:'Second Sheet'!A1)", { row: 5, column: 0 })).toBe(
      40,
    );
    expect(evaluator.evaluateFormula!("=@'Second Sheet'!A1:A1", { row: 0, column: 3 })).toBe(30);
    expect(
      evaluator.evaluateFormula!("='Second Sheet'!A1:B2 'Second Sheet'!A1:A3", {
        row: 0,
        column: 3,
      }),
    ).toBe(30);
  });

  test("rewrites 3D references on sheet rename and sheet delete with >33 char names and undo support", () => {
    const session = createTestWorkbookSession();
    const s1 = getActiveSheet(session.workbook); // Sheet1
    const s2 = createSheet("S2", "s2");
    const s3 = createSheet("S3", "s3");
    const summary = createSheet("Summary", "summary");
    insertSheet(session.workbook, s2);
    insertSheet(session.workbook, s3);
    insertSheet(session.workbook, summary);

    setCellContent(
      summary,
      { row: 0, column: 0 },
      { kind: "formula", formula: { source: "=SUM(Sheet1:S3!A1)" } },
    );
    setCellContent(
      summary,
      { row: 1, column: 0 },
      { kind: "formula", formula: { source: "=SUM('Sheet1':'S2'!A1:B2)" } },
    );
    setCellContent(
      summary,
      { row: 2, column: 0 },
      { kind: "formula", formula: { source: "=SUM(S2:S2!A:A)" } },
    );
    setCellContent(
      summary,
      { row: 3, column: 0 },
      { kind: "formula", formula: { source: "=SUM(S3:Sheet1!B2)" } },
    );

    // Rename Sheet1 to a long name (>33 chars total with S3) containing spaces
    const longName = "Very Long Sheet Name One";
    executeWorkbookCommand(session, createRenameSheetCommand(s1.id, longName));
    expect(summary.cells.get("0:0")?.content).toMatchObject({
      formula: { source: `=SUM('${longName}:S3'!A1)` },
    });
    expect(summary.cells.get("1:0")?.content).toMatchObject({
      formula: { source: `=SUM('${longName}:S2'!A1:B2)` },
    });

    // Rename again to verify >33-char quoted 3D qualifier scan works without 33-char truncation!
    executeWorkbookCommand(session, createRenameSheetCommand(s1.id, "First"));
    expect(summary.cells.get("0:0")?.content).toMatchObject({
      formula: { source: "=SUM(First:S3!A1)" },
    });

    // Delete middle sheet S2: First:S3!A1 stays First:S3!A1; First:S2!A1:B2 collapses to First!A1:B2; S2:S2!A:A -> #REF!
    executeWorkbookCommand(session, createDeleteSheetCommand(session.workbook, s2.id));
    expect(summary.cells.get("0:0")?.content).toMatchObject({
      formula: { source: "=SUM(First:S3!A1)" },
    });
    expect(summary.cells.get("1:0")?.content).toMatchObject({
      formula: { source: "=SUM(First!A1:B2)" },
    });
    expect(summary.cells.get("2:0")?.content).toMatchObject({
      formula: { source: "=SUM(#REF!)" },
    });

    // Undo delete restores S2 AND original 3D formulas
    undoWorkbookCommand(session);
    expect(summary.cells.get("1:0")?.content).toMatchObject({
      formula: { source: "=SUM(First:S2!A1:B2)" },
    });
    expect(summary.cells.get("2:0")?.content).toMatchObject({
      formula: { source: "=SUM(S2:S2!A:A)" },
    });

    // Delete start endpoint First: First:S3!A1 shifts inward to S2:S3!A1; S3:First!B2 shifts end inward to S3:S2!B2
    executeWorkbookCommand(session, createDeleteSheetCommand(session.workbook, s1.id));
    expect(summary.cells.get("0:0")?.content).toMatchObject({
      formula: { source: "=SUM(S2:S3!A1)" },
    });
    expect(summary.cells.get("3:0")?.content).toMatchObject({
      formula: { source: "=SUM(S3:S2!B2)" },
    });
  });

  test("walks call and union AST nodes in references, names rename, goal-seek, and planning-solver", () => {
    // references.ts
    const astDeps = collectFormulaEvaluationDependencies("=CHOOSE(1, f, g)(A1) + SUM((B1:B2, C1))");
    expect(astDeps.references).toHaveLength(2);
    expect(astDeps.ranges).toHaveLength(1);
    expect(collectFormulaReferences("=LAMBDA(x, x + A1)(B1)")).toHaveLength(2);
    expect(collectFormulaRanges("=SUM((A1:A2, B1:B2))")).toHaveLength(2);

    // commands/names.ts
    const wb = createTestWorkbook();
    const sheet = getActiveSheet(wb);
    const created = createUpsertDefinedNameCommand(wb, { name: "MyFn", reference: "=A1" });
    applyWorkbookCommand(wb, created);
    setCellContent(
      sheet,
      { row: 0, column: 1 },
      { kind: "formula", formula: { source: "=(MyFn)(5) + SUM((MyFn, A2))" } },
    );
    applyWorkbookCommand(
      wb,
      createUpsertDefinedNameCommand(wb, {
        id: created.definition.id,
        name: "NextFn",
        reference: "=A1",
      }),
    );
    expect(sheet.cells.get("0:1")?.content).toMatchObject({
      formula: { source: "=(NextFn)(5) + SUM((NextFn, A2))" },
    });

    // goal-seek.ts (walk call.callee, call.args, and union.areas)
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=CHOOSE(1, RAND(), SUM)(1)" } },
    );
    setCellContent(
      sheet,
      { row: 1, column: 2 },
      { kind: "formula", formula: { source: "=CHOOSE(1, f, g)(RAND())" } },
    );
    setCellContent(
      sheet,
      { row: 2, column: 1 },
      { kind: "formula", formula: { source: "=SUM((A1, RAND()))" } },
    );
    expect(hasVolatileDependency(wb, { sheetId: sheet.id, address: { row: 1, column: 1 } })).toBe(
      true,
    );
    expect(hasVolatileDependency(wb, { sheetId: sheet.id, address: { row: 1, column: 2 } })).toBe(
      true,
    );
    expect(hasVolatileDependency(wb, { sheetId: sheet.id, address: { row: 2, column: 1 } })).toBe(
      true,
    );

    // planning-solver.ts: @ must fail closed as unsupported, NOT negate!
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 2 });
    setCellContent(
      sheet,
      { row: 3, column: 0 },
      { kind: "formula", formula: { source: "=@A1:A1" } },
    );
    const planResult = solvePlanning(wb, {
      objective: { sheetId: sheet.id, address: { row: 3, column: 0 } },
      direction: "maximize",
      variables: [
        { cell: { sheetId: sheet.id, address: { row: 0, column: 0 } }, kind: "continuous" },
      ],
      constraints: [],
    });
    expect(planResult.status).toBe("unsupported");
  });
});
