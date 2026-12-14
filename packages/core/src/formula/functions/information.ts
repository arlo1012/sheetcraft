import {
  createFormulaError,
  isFormulaError,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "../types.js";
import { formulaArray } from "../runtime.js";
import type { FormulaFunctionDefinition } from "./contracts.js";
import { defineFunction, formulaError, isOmittedArgument, scalar } from "./helpers.js";

export const INFORMATION_FUNCTIONS = [
  defineFunction(
    {
      name: "ISBLANK",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => scalar(context.evaluateArgument(0)) === null,
  ),
  defineFunction(
    {
      name: "ISNUMBER",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => typeof scalar(context.evaluateArgument(0)) === "number",
  ),
  defineFunction(
    {
      name: "ISTEXT",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => typeof scalar(context.evaluateArgument(0)) === "string",
  ),
  defineFunction(
    {
      name: "ISLOGICAL",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => typeof scalar(context.evaluateArgument(0)) === "boolean",
  ),
  defineFunction(
    {
      name: "ISERROR",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => isFormulaError(scalar(context.evaluateArgument(0))),
  ),
  defineFunction(
    {
      name: "ISERR",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => {
      const value = scalar(context.evaluateArgument(0));
      return isFormulaError(value) && value.code !== "NA";
    },
  ),
  defineFunction(
    {
      name: "ISNA",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => {
      const value = scalar(context.evaluateArgument(0));
      return isFormulaError(value) && value.code === "NA";
    },
  ),
  defineFunction(
    {
      name: "NA",
      category: "Information",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
    },
    () => formulaError("NA"),
  ),
  defineFunction(
    {
      name: "N",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => {
      const value = scalar(context.evaluateArgument(0));
      if (isFormulaError(value)) return value;
      return typeof value === "number" ? value : typeof value === "boolean" ? Number(value) : 0;
    },
  ),
  defineFunction(
    {
      name: "TYPE",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => {
      const value = scalar(context.evaluateArgument(0));
      return isFormulaError(value)
        ? 16
        : typeof value === "number"
          ? 1
          : typeof value === "string"
            ? 2
            : typeof value === "boolean"
              ? 4
              : 1;
    },
  ),
  defineFunction(
    {
      name: "ERROR.TYPE",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "error_val" }],
      lazy: false,
    },
    (context) => {
      const value = scalar(context.evaluateArgument(0));
      if (!isFormulaError(value)) return formulaError("NA");
      return (
        (
          {
            NULL: 1,
            DIV0: 2,
            VALUE: 3,
            REF: 4,
            NAME: 5,
            NUM: 6,
            NA: 7,
          } as Record<string, number>
        )[value.code] ?? formulaError("NA")
      );
    },
  ),
  defineFunction(
    {
      name: "ISNONTEXT",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "value" }],
      lazy: false,
    },
    (context) => typeof scalar(context.evaluateArgument(0)) !== "string",
  ),
  defineFunction(
    {
      name: "ISEVEN",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => parity(context, true),
  ),
  defineFunction(
    {
      name: "ISODD",
      category: "Information",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "number" }],
      lazy: false,
    },
    (context) => parity(context, false),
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
    (context): FormulaRuntimeValue => {
      const arg = context.evaluateArgument(0);
      if (arg.kind === "areas") return formulaError("VALUE");
      if (arg.kind === "scalar") {
        if (arg.source !== "reference" || !arg.address) return formulaError("VALUE");
        if (!context.getCellFormula) return formulaError("NA");
        const raw = context.getCellFormula(arg.address, arg.address.sheetName);
        return raw === undefined ? formulaError("REF") : raw !== null;
      }
      if (!arg.bounds) return formulaError("VALUE");
      if (!context.getCellFormula) return formulaError("NA");
      const { start, end, sheetName } = arg.bounds;
      const minRow = Math.min(start.row, end.row);
      const maxRow = Math.max(start.row, end.row);
      const minCol = Math.min(start.column, end.column);
      const maxCol = Math.max(start.column, end.column);
      const rows = maxRow - minRow + 1;
      const cols = maxCol - minCol + 1;
      if (rows * cols > 100_000) return createFormulaError("CALC");
      if (rows === 1 && cols === 1) {
        const raw = context.getCellFormula({ row: minRow, column: minCol }, sheetName);
        return raw === undefined ? formulaError("REF") : raw !== null;
      }
      const result: boolean[][] = [];
      for (let row = minRow; row <= maxRow; row += 1) {
        const rowValues: boolean[] = [];
        for (let column = minCol; column <= maxCol; column += 1) {
          const raw = context.getCellFormula({ row, column }, sheetName);
          if (raw === undefined) return formulaError("REF");
          rowValues.push(raw !== null);
        }
        result.push(rowValues);
      }
      return formulaArray(result);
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
      if (arg.kind === "areas") {
        return arg.areas.every(
          (area) =>
            area.bounds?.sheetName === undefined ||
            context.getSheetIndex?.(area.bounds.sheetName) !== null,
        );
      }
      if (arg.kind === "range") {
        const sheetName = arg.bounds?.sheetName;
        return sheetName === undefined || context.getSheetIndex?.(sheetName) !== null;
      }
      if (arg.source !== "reference") return false;
      const sheetName = arg.address?.sheetName;
      return sheetName === undefined || context.getSheetIndex?.(sheetName) !== null;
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
      if (isOmittedArgument(arg)) {
        return context.getSheetIndex?.() ?? formulaError("NA");
      }
      if (arg.kind === "areas") return formulaError("VALUE");
      if (arg.kind === "range" || (arg.kind === "scalar" && arg.source === "reference")) {
        const sheetName = arg.kind === "range" ? arg.bounds?.sheetName : arg.address?.sheetName;
        if (!context.getSheetIndex) return formulaError("NA");
        const index = context.getSheetIndex(sheetName);
        return index === null ? formulaError("REF") : index;
      }
      if (isFormulaError(arg.value)) return arg.value;
      if (typeof arg.value === "string") {
        if (!context.getSheetIndex) return formulaError("NA");
        return context.getSheetIndex(arg.value) ?? formulaError("NA");
      }
      return formulaError("VALUE");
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
      if (isOmittedArgument(arg)) {
        return context.getSheetCount?.() ?? formulaError("NA");
      }
      if (arg.kind === "areas") {
        return arg.is3D ? (arg.sheetSpanCount ?? arg.areas.length) : formulaError("VALUE");
      }
      if (arg.kind === "range" || (arg.kind === "scalar" && arg.source === "reference")) {
        const sheetName = arg.kind === "range" ? arg.bounds?.sheetName : arg.address?.sheetName;
        if (
          sheetName !== undefined &&
          context.getSheetIndex &&
          context.getSheetIndex(sheetName) === null
        ) {
          return formulaError("REF");
        }
        return 1;
      }
      return isFormulaError(arg.value) ? arg.value : formulaError("VALUE");
    },
  ),
] as const satisfies readonly FormulaFunctionDefinition[];

function parity(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  even: boolean,
): FormulaValue {
  const value = scalar(context.evaluateArgument(0));
  return typeof value === "number" && Number.isFinite(value)
    ? Math.abs(Math.trunc(value)) % 2 === (even ? 0 : 1)
    : isFormulaError(value)
      ? value
      : formulaError("VALUE");
}
