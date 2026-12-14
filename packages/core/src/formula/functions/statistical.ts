import { isFormulaArray } from "../runtime.js";
import { isFormulaError, type FormulaValue } from "../types.js";
import type { FormulaFunctionArgument, FormulaFunctionDefinition } from "./contracts.js";
import {
  compareValues,
  compileWildcardRegExp,
  defineFunction,
  finiteNumber,
  formulaError,
  scalar,
  values,
} from "./helpers.js";

function aggregateNumbers(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  directCoercion = true,
): number[] | FormulaValue {
  const result: number[] = [];
  for (let index = 0; index < context.argumentCount; index += 1) {
    const argument = context.evaluateArgument(index);
    for (const value of values(argument)) {
      if (isFormulaError(value)) return value;
      if (typeof value === "number") {
        if (!Number.isFinite(value)) return formulaError("VALUE");
        result.push(value);
      } else if (directCoercion && argument.kind === "scalar" && argument.source !== "reference") {
        if (typeof value === "boolean") result.push(Number(value));
        else if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
          result.push(Number(value));
      }
    }
  }
  return result;
}
function numericAggregate(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  operation: "average" | "min" | "max",
): FormulaValue {
  const values = aggregateNumbers(context);
  if (!Array.isArray(values)) return values;
  if (operation === "average") {
    if (!values.length) return formulaError("DIV0");
    let mean = 0;
    for (let index = 0; index < values.length; index += 1)
      mean += (values[index]! - mean) / (index + 1);
    return Number.isFinite(mean) ? mean : formulaError("NUM");
  }
  if (!values.length) return 0;
  let extremum = values[0]!;
  if (operation === "min") {
    for (let index = 1; index < values.length; index += 1) {
      if (values[index]! < extremum) extremum = values[index]!;
    }
  } else {
    for (let index = 1; index < values.length; index += 1) {
      if (values[index]! > extremum) extremum = values[index]!;
    }
  }
  return extremum;
}
function argumentValues(argument: FormulaFunctionArgument): FormulaValue[] {
  return [...values(argument)];
}

type CompiledCriterion =
  | {
      kind: "error";
      error: ReturnType<typeof formulaError> | Extract<FormulaValue, { kind: "formula-error" }>;
    }
  | { kind: "literal"; value: FormulaValue }
  | {
      kind: "parsed";
      operator: "=" | "<>" | "<" | "<=" | ">" | ">=";
      right: FormulaValue;
      wildcard: RegExp | null;
    };

function compileCriterion(criteria: FormulaValue): CompiledCriterion {
  if (isFormulaError(criteria)) return { kind: "error", error: criteria };
  if (typeof criteria === "string") {
    const found = /^(<=|>=|<>|=|<|>)(.*)$/s.exec(criteria);
    const operator = (found?.[1] ?? "=") as "=" | "<>" | "<" | "<=" | ">" | ">=";
    const operand = found?.[2] ?? criteria;
    const numeric = Number(operand);
    const right: FormulaValue = operand !== "" && Number.isFinite(numeric) ? numeric : operand;
    const wildcard = /[*?~]/.test(operand) ? compileWildcardRegExp(operand) : null;
    return { kind: "parsed", operator, right, wildcard };
  }
  return { kind: "literal", value: criteria };
}

function matchCompiledCriterion(
  value: FormulaValue,
  compiled: CompiledCriterion,
): boolean | FormulaValue {
  if (isFormulaError(value)) return value;
  if (compiled.kind === "error") return compiled.error;
  if (compiled.kind === "literal") {
    const comparison = compareValues(value, compiled.value);
    return isFormulaError(comparison) ? comparison : comparison === 0;
  }
  const comparison = compareValues(value, compiled.right);
  if (isFormulaError(comparison)) return comparison;
  if (compiled.operator === "=" || compiled.operator === "<>") {
    const matches = compiled.wildcard
      ? compiled.wildcard.test(String(value ?? ""))
      : comparison === 0;
    return compiled.operator === "=" ? matches : !matches;
  }
  if (compiled.operator === ">") return comparison > 0;
  if (compiled.operator === ">=") return comparison >= 0;
  if (compiled.operator === "<") return comparison < 0;
  return comparison <= 0;
}

type ConditionalMatrixReader = {
  rows: number;
  cols: number;
  usedRows: number;
  usedCols: number;
  getAt: (row: number, column: number) => FormulaValue;
};

function toConditionalReader(
  argument: FormulaFunctionArgument,
): ConditionalMatrixReader | ReturnType<typeof formulaError> {
  if (argument.kind === "areas") return formulaError("VALUE");
  if (argument.kind === "range" && argument.bounds && argument.getValue) {
    const startRow = argument.bounds.start.row;
    const startCol = argument.bounds.start.column;
    const rows = argument.bounds.end.row - startRow + 1;
    const cols = argument.bounds.end.column - startCol + 1;
    const usedRows = argument.usedBounds
      ? Math.min(rows, Math.max(0, argument.usedBounds.end.row - startRow + 1))
      : rows;
    const usedCols = argument.usedBounds
      ? Math.min(cols, Math.max(0, argument.usedBounds.end.column - startCol + 1))
      : cols;
    const getValue = argument.getValue;
    return {
      rows,
      cols,
      usedRows,
      usedCols,
      getAt: (row, column) => getValue(startRow + row, startCol + column),
    };
  }
  if (argument.kind === "scalar" && isFormulaArray(argument.value)) {
    const array = argument.value;
    const rows = array.rows.length;
    const cols = array.rows[0]?.length ?? 0;
    return {
      rows,
      cols,
      usedRows: rows,
      usedCols: cols,
      getAt: (row, column) => array.rows[row]?.[column] ?? null,
    };
  }
  if (argument.kind === "scalar") {
    const value = scalar(argument);
    return { rows: 1, cols: 1, usedRows: 1, usedCols: 1, getAt: () => value };
  }
  const items = [...values(argument)];
  return {
    rows: items.length,
    cols: 1,
    usedRows: items.length,
    usedCols: 1,
    getAt: (row) => items[row] ?? null,
  };
}

function conditional(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  mode: "count" | "sum" | "average",
  anchorValueRange = false,
): FormulaValue {
  const anchorArg = context.evaluateArgument(0);
  const anchor = toConditionalReader(anchorArg);
  if (isFormulaError(anchor)) return anchor;
  const criteriaPairs = mode === "count" ? context.argumentCount - 1 : context.argumentCount - 2;
  const valueArg =
    mode === "count" ? undefined : context.evaluateArgument(context.argumentCount - 1);

  const pairs: Array<{ reader: ConditionalMatrixReader; compiled: CompiledCriterion }> = [];
  let scanRows = 0;
  let scanCols = 0;
  for (let pair = 0; pair < criteriaPairs; pair += 2) {
    const rangeArg = context.evaluateArgument(pair);
    const reader = pair === 0 ? anchor : toConditionalReader(rangeArg);
    if (isFormulaError(reader)) return reader;
    if (reader.rows !== anchor.rows || reader.cols !== anchor.cols) return formulaError("VALUE");
    const compiled = compileCriterion(scalar(context.evaluateArgument(pair + 1)));
    pairs.push({ reader, compiled });
    if (reader.usedRows > scanRows) scanRows = reader.usedRows;
    if (reader.usedCols > scanCols) scanCols = reader.usedCols;
  }

  let valueGetAt: ((row: number, column: number) => FormulaValue) | undefined;
  if (valueArg) {
    if (!anchorValueRange) {
      const valueReader = toConditionalReader(valueArg);
      if (isFormulaError(valueReader)) return valueReader;
      if (valueReader.rows !== anchor.rows || valueReader.cols !== anchor.cols)
        return formulaError("VALUE");
      valueGetAt = valueReader.getAt;
      if (valueReader.usedRows > scanRows) scanRows = valueReader.usedRows;
      if (valueReader.usedCols > scanCols) scanCols = valueReader.usedCols;
    } else {
      if (valueArg.kind === "areas") return formulaError("VALUE");
      const origin = valueArg.kind === "range" ? valueArg.bounds?.start : valueArg.address;
      if (origin && valueArg.getValue) {
        const read = valueArg.getValue;
        valueGetAt = (row, column) => read(origin.row + row, origin.column + column);
        if (valueArg.kind === "range" && valueArg.usedBounds) {
          const valUsedRows = Math.min(
            anchor.rows,
            Math.max(0, valueArg.usedBounds.end.row - origin.row + 1),
          );
          const valUsedCols = Math.min(
            anchor.cols,
            Math.max(0, valueArg.usedBounds.end.column - origin.column + 1),
          );
          if (valUsedRows > scanRows) scanRows = valUsedRows;
          if (valUsedCols > scanCols) scanCols = valUsedCols;
        } else {
          scanRows = anchor.rows;
          scanCols = anchor.cols;
        }
      } else {
        const valueReader = toConditionalReader(valueArg);
        if (isFormulaError(valueReader)) return valueReader;
        valueGetAt = (row, column) =>
          row < valueReader.rows && column < valueReader.cols
            ? valueReader.getAt(row, column)
            : null;
        scanRows = Math.max(scanRows, Math.min(anchor.rows, valueReader.usedRows));
        scanCols = Math.max(scanCols, Math.min(anchor.cols, valueReader.usedCols));
      }
    }
  }

  let count = 0;
  let total = 0;
  let mean = 0;
  for (let row = 0; row < scanRows; row += 1) {
    for (let column = 0; column < scanCols; column += 1) {
      let matches = true;
      for (const pair of pairs) {
        const match = matchCompiledCriterion(pair.reader.getAt(row, column), pair.compiled);
        if (isFormulaError(match)) return match;
        if (!match) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;
      if (mode === "count") {
        count += 1;
        continue;
      }
      const value = valueGetAt!(row, column);
      if (isFormulaError(value)) return value;
      if (typeof value === "number") {
        count += 1;
        if (mode === "sum") {
          total += value;
          if (!Number.isFinite(total)) return formulaError("NUM");
        } else {
          mean += (value - mean) / count;
          if (!Number.isFinite(mean)) return formulaError("NUM");
        }
      }
    }
  }

  const tailCount = anchor.rows * anchor.cols - scanRows * scanCols;
  if (tailCount > 0 && pairs.length > 0) {
    let tailMatches = true;
    for (const pair of pairs) {
      const match = matchCompiledCriterion(null, pair.compiled);
      if (isFormulaError(match)) return match;
      if (!match) {
        tailMatches = false;
        break;
      }
    }
    if (tailMatches && mode === "count") count += tailCount;
  }

  return mode === "count" ? count : mode === "sum" ? total : count ? mean : formulaError("DIV0");
}

export const STATISTICAL_FUNCTIONS = [
  defineFunction(
    {
      name: "AVERAGE",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => numericAggregate(context, "average"),
  ),
  defineFunction(
    {
      name: "COUNT",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "value1" }, { name: "value2", optional: true }],
      lazy: false,
    },
    count,
  ),
  defineFunction(
    {
      name: "COUNTA",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "value1" }, { name: "value2", optional: true }],
      lazy: false,
    },
    (context) => {
      let count = 0;
      for (let i = 0; i < context.argumentCount; i += 1)
        for (const value of argumentValues(context.evaluateArgument(i)))
          if (value !== null) count += 1;
      return count;
    },
  ),
  defineFunction(
    {
      name: "COUNTBLANK",
      category: "Statistical",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "range" }],
      lazy: false,
    },
    (context) => {
      const argument = context.evaluateArgument(0);
      if (argument.kind === "areas") return formulaError("VALUE");
      if (argument.kind === "range" && argument.bounds) {
        const total =
          (argument.bounds.end.row - argument.bounds.start.row + 1) *
          (argument.bounds.end.column - argument.bounds.start.column + 1);
        let nonBlank = 0;
        for (const value of values(argument)) {
          if (value !== null && value !== "") nonBlank += 1;
        }
        return total - nonBlank;
      }
      let blank = 0;
      for (const value of values(argument)) {
        if (value === null || value === "") blank += 1;
      }
      return blank;
    },
  ),
  defineFunction(
    {
      name: "MIN",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => numericAggregate(context, "min"),
  ),
  defineFunction(
    {
      name: "MAX",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => numericAggregate(context, "max"),
  ),
  defineFunction(
    {
      name: "COUNTIF",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "range" }, { name: "criteria" }],
      lazy: false,
    },
    (context) => conditional(context, "count"),
  ),
  defineFunction(
    {
      name: "COUNTIFS",
      category: "Statistical",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "criteria_range1" }, { name: "criteria1" }],
      lazy: false,
    },
    (context) =>
      context.argumentCount % 2 === 0 ? conditional(context, "count") : formulaError("VALUE"),
  ),
  defineFunction(
    {
      name: "SUMIF",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "range" }, { name: "criteria" }, { name: "sum_range", optional: true }],
      lazy: false,
    },
    (context) => {
      if (context.argumentCount === 2)
        return conditional(
          {
            ...context,
            argumentCount: 3,
            evaluateArgument: (i) =>
              i === 2 ? context.evaluateArgument(0) : context.evaluateArgument(i),
          },
          "sum",
          true,
        );
      return conditional(context, "sum", true);
    },
  ),
  defineFunction(
    {
      name: "SUMIFS",
      category: "Statistical",
      minArgs: 3,
      maxArgs: null,
      arguments: [{ name: "sum_range" }, { name: "criteria_range1" }, { name: "criteria1" }],
      lazy: false,
    },
    (context) => {
      if (context.argumentCount % 2 === 0) return formulaError("VALUE");
      const sum = context.evaluateArgument(0);
      return conditional(
        {
          ...context,
          argumentCount: context.argumentCount,
          evaluateArgument: (i) =>
            i === context.argumentCount - 1 ? sum : context.evaluateArgument(i + 1),
        },
        "sum",
      );
    },
  ),
  defineFunction(
    {
      name: "AVERAGEIF",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "range" },
        { name: "criteria" },
        { name: "average_range", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      if (context.argumentCount === 2)
        return conditional(
          {
            ...context,
            argumentCount: 3,
            evaluateArgument: (i) =>
              i === 2 ? context.evaluateArgument(0) : context.evaluateArgument(i),
          },
          "average",
          true,
        );
      return conditional(context, "average", true);
    },
  ),
  defineFunction(
    {
      name: "AVERAGEIFS",
      category: "Statistical",
      minArgs: 3,
      maxArgs: null,
      arguments: [{ name: "average_range" }, { name: "criteria_range1" }, { name: "criteria1" }],
      lazy: false,
    },
    (context) => {
      if (context.argumentCount % 2 === 0) return formulaError("VALUE");
      const average = context.evaluateArgument(0);
      return conditional(
        {
          ...context,
          argumentCount: context.argumentCount,
          evaluateArgument: (i) =>
            i === context.argumentCount - 1 ? average : context.evaluateArgument(i + 1),
        },
        "average",
      );
    },
  ),
  defineFunction(
    {
      name: "MEDIAN",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => {
      const values = aggregateNumbers(context);
      if (!Array.isArray(values)) return values;
      if (!values.length) return formulaError("NUM");
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return values.length % 2 ? values[middle]! : values[middle - 1]! / 2 + values[middle]! / 2;
    },
  ),
  defineFunction(
    {
      name: "LARGE",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array" }, { name: "k" }],
      lazy: false,
    },
    (context) => nth(context, "large"),
  ),
  defineFunction(
    {
      name: "SMALL",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array" }, { name: "k" }],
      lazy: false,
    },
    (context) => nth(context, "small"),
  ),
  defineFunction(
    {
      name: "RANK",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "number" }, { name: "ref" }, { name: "order", optional: true }],
      lazy: false,
    },
    rank,
  ),
  defineFunction(
    {
      name: "RANK.EQ",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "number" }, { name: "ref" }, { name: "order", optional: true }],
      lazy: false,
    },
    rank,
  ),
  defineFunction(
    {
      name: "RANK.AVG",
      category: "Statistical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "number" }, { name: "ref" }, { name: "order", optional: true }],
      lazy: false,
    },
    rankAverage,
  ),
  ...["VAR.S", "VAR.P", "STDEV.S", "STDEV.P", "AVEDEV", "DEVSQ", "GEOMEAN", "HARMEAN"].map((name) =>
    defineFunction(
      {
        name,
        category: "Statistical",
        minArgs: 1,
        maxArgs: null,
        arguments: [{ name: "number1" }, { name: "number2", optional: true }],
        lazy: false,
      },
      (context) => dispersion(context, name),
    ),
  ),
  ...["PERCENTILE.INC", "PERCENTILE.EXC", "QUARTILE.INC", "QUARTILE.EXC"].map((name) =>
    defineFunction(
      {
        name,
        category: "Statistical",
        minArgs: 2,
        maxArgs: 2,
        arguments: [{ name: "array" }, { name: name.startsWith("QUARTILE") ? "quart" : "k" }],
        lazy: false,
      },
      (context) => percentile(context, name.endsWith(".EXC"), name.startsWith("QUARTILE")),
    ),
  ),
  ...["PERCENTRANK.INC", "PERCENTRANK.EXC"].map((name) =>
    defineFunction(
      {
        name,
        category: "Statistical",
        minArgs: 2,
        maxArgs: 3,
        arguments: [{ name: "array" }, { name: "x" }, { name: "significance", optional: true }],
        lazy: false,
      },
      (context) => percentRank(context, name.endsWith(".EXC")),
    ),
  ),
  defineFunction(
    {
      name: "MODE.SNGL",
      category: "Statistical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    modeSingle,
  ),
  defineFunction(
    {
      name: "STDEV",
      category: "Compatibility",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => dispersion(context, "STDEV.S"),
  ),
  defineFunction(
    {
      name: "STDEVP",
      category: "Compatibility",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => dispersion(context, "STDEV.P"),
  ),
  defineFunction(
    {
      name: "VAR",
      category: "Compatibility",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => dispersion(context, "VAR.S"),
  ),
  defineFunction(
    {
      name: "VARP",
      category: "Compatibility",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "number1" }, { name: "number2", optional: true }],
      lazy: false,
    },
    (context) => dispersion(context, "VAR.P"),
  ),
  defineFunction(
    {
      name: "PERCENTILE",
      category: "Compatibility",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array" }, { name: "k" }],
      lazy: false,
    },
    (context) => percentile(context, false, false),
  ),
  defineFunction(
    {
      name: "QUARTILE",
      category: "Compatibility",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "array" }, { name: "quart" }],
      lazy: false,
    },
    (context) => percentile(context, false, true),
  ),
  defineFunction(
    {
      name: "PERCENTRANK",
      category: "Compatibility",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "array" }, { name: "x" }, { name: "significance", optional: true }],
      lazy: false,
    },
    (context) => percentRank(context, false),
  ),
] as const satisfies readonly FormulaFunctionDefinition[];

function numericValues(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
): number[] | FormulaValue {
  return aggregateNumbers(context);
}
function dispersion(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  kind: string,
): FormulaValue {
  const values = numericValues(context);
  if (!Array.isArray(values)) return values;
  if (!values.length) return formulaError("DIV0");
  if (kind === "GEOMEAN") {
    if (values.some((value) => value <= 0)) return formulaError("NUM");
    const result = Math.exp(
      values.reduce((sum, value) => sum + Math.log(value), 0) / values.length,
    );
    return Number.isFinite(result) ? result : formulaError("NUM");
  }
  if (kind === "HARMEAN") {
    if (values.some((value) => value <= 0)) return formulaError("NUM");
    return values.length / values.reduce((sum, value) => sum + 1 / value, 0);
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  if (kind === "DEVSQ") return squares;
  if (kind === "AVEDEV")
    return values.reduce((sum, value) => sum + Math.abs(value - mean), 0) / values.length;
  const sample = kind.endsWith(".S");
  if (sample && values.length < 2) return formulaError("DIV0");
  const variance = squares / (values.length - (sample ? 1 : 0));
  return kind.startsWith("STDEV") ? Math.sqrt(variance) : variance;
}
function rangeNumbers(argument: FormulaFunctionArgument): number[] | FormulaValue {
  const result: number[] = [];
  for (const value of argumentValues(argument)) {
    if (isFormulaError(value)) return value;
    if (typeof value === "number") result.push(value);
  }
  return result;
}
function percentile(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  exclusive: boolean,
  quartile: boolean,
): FormulaValue {
  const values = rangeNumbers(context.evaluateArgument(0));
  const kValue = finiteNumber(scalar(context.evaluateArgument(1)));
  if (!Array.isArray(values)) return values;
  if (isFormulaError(kValue)) return kValue;
  const k = quartile ? Math.trunc(kValue) / 4 : kValue;
  if (!values.length || k < 0 || k > 1 || (exclusive && (k <= 0 || k >= 1)))
    return formulaError("NUM");
  values.sort((a, b) => a - b);
  const index = exclusive ? k * (values.length + 1) - 1 : k * (values.length - 1);
  if (index < 0 || index > values.length - 1) return formulaError("NUM");
  const lower = Math.floor(index);
  return values[lower]! + (values[Math.ceil(index)]! - values[lower]!) * (index - lower);
}
function percentRank(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  exclusive: boolean,
): FormulaValue {
  const values = rangeNumbers(context.evaluateArgument(0));
  const x = finiteNumber(scalar(context.evaluateArgument(1)));
  const significance =
    context.argumentCount === 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 3;
  if (!Array.isArray(values)) return values;
  if (isFormulaError(x)) return x;
  if (isFormulaError(significance) || !Number.isInteger(significance) || significance < 1)
    return formulaError("NUM");
  values.sort((a, b) => a - b);
  const found = values.indexOf(x);
  let rank: number;
  if (found >= 0) rank = found;
  else {
    const upper = values.findIndex((value) => value > x);
    if (upper <= 0) return formulaError("NA");
    rank = upper - 1 + (x - values[upper - 1]!) / (values[upper]! - values[upper - 1]!);
  }
  const denominator = exclusive ? values.length + 1 : values.length - 1;
  const offset = exclusive ? 1 : 0;
  if (denominator <= 0) return formulaError("NUM");
  return Math.floor(((rank + offset) / denominator) * 10 ** significance) / 10 ** significance;
}
function modeSingle(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const values = numericValues(context);
  if (!Array.isArray(values)) return values;
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let mode = 0,
    maximum = 1;
  for (const [value, count] of counts)
    if (count > maximum) {
      mode = value;
      maximum = count;
    }
  return maximum === 1 ? formulaError("NA") : mode;
}
function rankAverage(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const base = rank(context);
  if (isFormulaError(base)) return base;
  if (typeof base !== "number") return formulaError("VALUE");
  const n = finiteNumber(scalar(context.evaluateArgument(0)));
  if (isFormulaError(n)) return n;
  const values = rangeNumbers(context.evaluateArgument(1));
  if (!Array.isArray(values)) return values;
  const order = context.argumentCount === 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 0;
  if (isFormulaError(order)) return order;
  const equal = values.filter((value) => value === n).length;
  return base + (equal - 1) / 2;
}
function nth(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  order: "large" | "small",
): FormulaValue {
  const values: number[] = [];
  for (const value of argumentValues(context.evaluateArgument(0))) {
    if (isFormulaError(value)) return value;
    if (typeof value === "number") values.push(value);
  }
  const k = finiteNumber(scalar(context.evaluateArgument(1)));
  if (isFormulaError(k)) return k;
  if (!Number.isInteger(k) || k < 1 || k > values.length) return formulaError("NUM");
  values.sort(order === "large" ? (a, b) => b - a : (a, b) => a - b);
  return values[k - 1]!;
}
function count(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  let count = 0;
  for (let index = 0; index < context.argumentCount; index += 1) {
    const argument = context.evaluateArgument(index);
    for (const value of argumentValues(argument)) {
      if (isFormulaError(value)) {
        if (argument.kind === "scalar" && argument.source !== "reference") return value;
        continue;
      }
      if (typeof value === "number") count += 1;
      else if (
        argument.kind === "scalar" &&
        argument.source !== "reference" &&
        (typeof value === "boolean" ||
          (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))))
      )
        count += 1;
    }
  }
  return count;
}
function rank(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const n = finiteNumber(scalar(context.evaluateArgument(0)));
  if (isFormulaError(n)) return n;
  const values: number[] = [];
  for (const value of argumentValues(context.evaluateArgument(1))) {
    if (isFormulaError(value)) return value;
    if (typeof value === "number") values.push(value);
  }
  const order = context.argumentCount === 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 0;
  if (isFormulaError(order)) return order;
  if (!values.includes(n)) return formulaError("NA");
  return values.filter((value) => (order === 0 ? value > n : value < n)).length + 1;
}
