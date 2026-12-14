import { MAX_MATRIX_CELLS, broadcast, broadcastCell, formulaValuesEqual } from "../evaluate.js";
import { formulaArray, isFormulaArray } from "../runtime.js";
import {
  createFormulaError,
  isFormulaError,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "../types.js";
import type { FormulaFunctionArgument, FormulaFunctionDefinition } from "./contracts.js";
import { condition, defineFunction, formulaError, scalar, values } from "./helpers.js";

function validateScalar(value: FormulaValue): FormulaValue {
  return typeof value === "number" && !Number.isFinite(value) ? formulaError("VALUE") : value;
}

export function materializeRuntime(argument: FormulaFunctionArgument): FormulaRuntimeValue {
  if (argument.kind === "areas") return formulaError("VALUE");
  if (argument.kind === "scalar") return argument.value;
  const bounds = argument.bounds;
  if (!bounds) {
    const items = [...argument.values].map(validateScalar);
    if (items.length === 0) return formulaError("VALUE");
    return items.length === 1 ? items[0]! : formulaArray(items.map((value) => [value]));
  }
  const minRow = Math.min(bounds.start.row, bounds.end.row);
  const maxRow = Math.max(bounds.start.row, bounds.end.row);
  const minColumn = Math.min(bounds.start.column, bounds.end.column);
  const maxColumn = Math.max(bounds.start.column, bounds.end.column);
  const rows = maxRow - minRow + 1;
  const columns = maxColumn - minColumn + 1;
  if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
  if (rows === 1 && columns === 1) {
    if (argument.getValue) return validateScalar(argument.getValue(minRow, minColumn));
    const first = [...argument.values][0];
    return first === undefined ? null : validateScalar(first);
  }
  if (argument.getValue) {
    return formulaArray(
      Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (_, column) =>
          validateScalar(argument.getValue!(minRow + row, minColumn + column)),
        ),
      ),
    );
  }
  const items = [...argument.values].map(validateScalar);
  if (items.length !== rows * columns) return formulaError("VALUE");
  return formulaArray(
    Array.from({ length: rows }, (_, row) => items.slice(row * columns, (row + 1) * columns)),
  );
}

function runtimeDimensions(value: FormulaRuntimeValue): readonly [number, number] {
  return isFormulaArray(value) ? [value.rows.length, value.rows[0]?.length ?? 0] : [1, 1];
}

function isAnyFormulaError(value: FormulaValue): boolean {
  return isFormulaError(value);
}

function isNaFormulaError(value: FormulaValue): boolean {
  return isFormulaError(value) && value.code === "NA";
}

function evaluateIfErrorLike(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  matchesError: (value: FormulaValue) => boolean,
): FormulaRuntimeValue {
  const value = materializeRuntime(context.evaluateArgument(0));
  if (!isFormulaArray(value)) {
    return matchesError(value) ? materializeRuntime(context.evaluateArgument(1)) : value;
  }
  if (!value.rows.some((row) => row.some(matchesError))) return value;
  const fallback = materializeRuntime(context.evaluateArgument(1));
  return broadcast(value, fallback, (cell, fb) => (matchesError(cell) ? fb : cell));
}

function selectIfErrorDependencies(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  matchesError: (value: FormulaValue) => boolean,
): readonly number[] {
  const value = materializeRuntime(context.evaluateArgument(0));
  if (!isFormulaArray(value)) return matchesError(value) ? [0, 1] : [0];
  return value.rows.some((row) => row.some(matchesError)) ? [0, 1] : [0];
}

function evaluateIfsArray(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  startIndex: number,
  initialCondition: FormulaRuntimeValue,
  selectedPrefix: readonly number[],
  collectOnly: boolean,
): FormulaRuntimeValue | readonly number[] {
  const pairs: Array<{
    cond: FormulaRuntimeValue;
    res?: FormulaRuntimeValue;
  }> = [];
  const selected = [...selectedPrefix];
  let [rows, columns] = runtimeDimensions(initialCondition);
  if (rows * columns > MAX_MATRIX_CELLS) {
    return collectOnly ? selected : createFormulaError("CALC");
  }

  for (let index = startIndex; index < context.argumentCount; index += 2) {
    const cond =
      index === startIndex ? initialCondition : materializeRuntime(context.evaluateArgument(index));
    if (index !== startIndex) {
      selected.push(index);
      const [condRows, condCols] = runtimeDimensions(cond);
      rows = Math.max(rows, condRows);
      columns = Math.max(columns, condCols);
      if (rows * columns > MAX_MATRIX_CELLS) {
        return collectOnly ? selected : createFormulaError("CALC");
      }
    }
    const pairIndex = pairs.length;
    pairs.push({ cond });

    let needsResult = false;
    let hasUnresolved = false;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < columns; c += 1) {
        let resolved = false;
        for (let p = 0; p <= pairIndex; p += 1) {
          const test = condition(broadcastCell(pairs[p]!.cond, r, c));
          if (isFormulaError(test)) {
            resolved = true;
            break;
          }
          if (test) {
            if (p === pairIndex) needsResult = true;
            resolved = true;
            break;
          }
        }
        if (!resolved) hasUnresolved = true;
        if (needsResult && hasUnresolved) break;
      }
      if (needsResult && hasUnresolved) break;
    }

    if (needsResult) {
      selected.push(index + 1);
      if (!collectOnly) {
        const res = materializeRuntime(context.evaluateArgument(index + 1));
        pairs[pairIndex]!.res = res;
        const [resRows, resCols] = runtimeDimensions(res);
        rows = Math.max(rows, resRows);
        columns = Math.max(columns, resCols);
        if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
      }
    }
    if (!hasUnresolved) break;
  }

  if (collectOnly) return selected;

  return formulaArray(
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (_, c) => {
        for (const pair of pairs) {
          const test = condition(broadcastCell(pair.cond, r, c));
          if (isFormulaError(test)) return test;
          if (test) return broadcastCell(pair.res!, r, c);
        }
        return formulaError("NA");
      }),
    ),
  );
}

function evaluateIfs(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  collectOnly: boolean,
): FormulaRuntimeValue | readonly number[] {
  if (context.argumentCount % 2 !== 0) {
    return collectOnly
      ? Array.from({ length: context.argumentCount }, (_, index) => index)
      : formulaError("VALUE");
  }
  const selected: number[] = [];
  for (let index = 0; index < context.argumentCount; index += 2) {
    selected.push(index);
    const rawCondition = materializeRuntime(context.evaluateArgument(index));
    if (isFormulaArray(rawCondition)) {
      return evaluateIfsArray(context, index, rawCondition, selected, collectOnly);
    }
    const test = condition(rawCondition);
    if (isFormulaError(test)) return collectOnly ? selected : test;
    if (test) {
      selected.push(index + 1);
      return collectOnly ? selected : materializeRuntime(context.evaluateArgument(index + 1));
    }
  }
  return collectOnly ? selected : formulaError("NA");
}

function hasUnresolvedSwitchCell(
  expression: FormulaRuntimeValue,
  rows: number,
  columns: number,
): boolean {
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) {
      if (!isFormulaError(broadcastCell(expression, r, c))) return true;
    }
  }
  return false;
}

function evaluateSwitchArray(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  expression: FormulaRuntimeValue,
  startIndex: number,
  initialCaseValue: FormulaRuntimeValue | undefined,
  pairsEnd: number,
  hasDefault: boolean,
  selectedPrefix: readonly number[],
  collectOnly: boolean,
): FormulaRuntimeValue | readonly number[] {
  const selected = [...selectedPrefix];
  const pairs: Array<{
    caseValue: FormulaRuntimeValue;
    res?: FormulaRuntimeValue;
  }> = [];
  let [rows, columns] = runtimeDimensions(expression);
  if (initialCaseValue !== undefined) {
    const [caseRows, caseCols] = runtimeDimensions(initialCaseValue);
    rows = Math.max(rows, caseRows);
    columns = Math.max(columns, caseCols);
  }
  if (rows * columns > MAX_MATRIX_CELLS) {
    return collectOnly ? selected : createFormulaError("CALC");
  }

  let hasUnresolved = hasUnresolvedSwitchCell(expression, rows, columns);
  for (let index = startIndex; hasUnresolved && index < pairsEnd; index += 2) {
    const caseValue =
      index === startIndex && initialCaseValue !== undefined
        ? initialCaseValue
        : materializeRuntime(context.evaluateArgument(index));
    if (index !== startIndex || initialCaseValue === undefined) {
      selected.push(index);
      const [caseRows, caseCols] = runtimeDimensions(caseValue);
      rows = Math.max(rows, caseRows);
      columns = Math.max(columns, caseCols);
      if (rows * columns > MAX_MATRIX_CELLS) {
        return collectOnly ? selected : createFormulaError("CALC");
      }
    }
    const pairIndex = pairs.length;
    pairs.push({ caseValue });

    let needsResult = false;
    hasUnresolved = false;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < columns; c += 1) {
        const target = broadcastCell(expression, r, c);
        if (isFormulaError(target)) continue;
        let resolved = false;
        for (let p = 0; p <= pairIndex; p += 1) {
          const equal = formulaValuesEqual(broadcastCell(pairs[p]!.caseValue, r, c), target);
          if (isFormulaError(equal)) {
            resolved = true;
            break;
          }
          if (equal) {
            if (p === pairIndex) needsResult = true;
            resolved = true;
            break;
          }
        }
        if (!resolved) hasUnresolved = true;
        if (needsResult && hasUnresolved) break;
      }
      if (needsResult && hasUnresolved) break;
    }

    if (needsResult) {
      selected.push(index + 1);
      if (!collectOnly) {
        const res = materializeRuntime(context.evaluateArgument(index + 1));
        pairs[pairIndex]!.res = res;
        const [resRows, resCols] = runtimeDimensions(res);
        rows = Math.max(rows, resRows);
        columns = Math.max(columns, resCols);
        if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
      }
    }
  }

  let defaultValue: FormulaRuntimeValue = formulaError("NA");
  if (hasUnresolved && hasDefault) {
    selected.push(pairsEnd);
    if (!collectOnly) {
      defaultValue = materializeRuntime(context.evaluateArgument(pairsEnd));
      const [defRows, defCols] = runtimeDimensions(defaultValue);
      rows = Math.max(rows, defRows);
      columns = Math.max(columns, defCols);
      if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    }
  }

  if (collectOnly) return selected;

  return formulaArray(
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (_, c) => {
        const target = broadcastCell(expression, r, c);
        if (isFormulaError(target)) return target;
        for (const pair of pairs) {
          const equal = formulaValuesEqual(broadcastCell(pair.caseValue, r, c), target);
          if (isFormulaError(equal)) return equal;
          if (equal) return broadcastCell(pair.res!, r, c);
        }
        return broadcastCell(defaultValue, r, c);
      }),
    ),
  );
}

function evaluateSwitch(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  collectOnly: boolean,
): FormulaRuntimeValue | readonly number[] {
  const expression = materializeRuntime(context.evaluateArgument(0));
  const pairsEnd =
    context.argumentCount % 2 === 0 ? context.argumentCount - 1 : context.argumentCount;
  const hasDefault = context.argumentCount % 2 === 0;
  const selected = [0];

  if (!isFormulaArray(expression)) {
    if (isFormulaError(expression)) return collectOnly ? selected : expression;
    for (let index = 1; index < pairsEnd; index += 2) {
      selected.push(index);
      const caseValue = materializeRuntime(context.evaluateArgument(index));
      if (isFormulaArray(caseValue)) {
        return evaluateSwitchArray(
          context,
          expression,
          index,
          caseValue,
          pairsEnd,
          hasDefault,
          selected,
          collectOnly,
        );
      }
      const equal = formulaValuesEqual(caseValue, expression);
      if (isFormulaError(equal)) return collectOnly ? selected : equal;
      if (equal) {
        selected.push(index + 1);
        return collectOnly ? selected : materializeRuntime(context.evaluateArgument(index + 1));
      }
    }
    if (hasDefault) {
      selected.push(pairsEnd);
      return collectOnly ? selected : materializeRuntime(context.evaluateArgument(pairsEnd));
    }
    return collectOnly ? selected : formulaError("NA");
  }

  return evaluateSwitchArray(
    context,
    expression,
    1,
    undefined,
    pairsEnd,
    hasDefault,
    selected,
    collectOnly,
  );
}

function booleanAggregate(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  operator: "and" | "or" | "xor",
): FormulaValue {
  let count = 0;
  let truthy = 0;
  for (let index = 0; index < context.argumentCount; index += 1) {
    const argument = context.evaluateArgument(index);
    for (const value of values(argument)) {
      if (value === null || typeof value === "string") continue;
      const item = condition(value);
      if (isFormulaError(item)) return item;
      count += 1;
      if (item) truthy += 1;
    }
  }
  if (count === 0) return formulaError("VALUE");
  return operator === "and" ? truthy === count : operator === "or" ? truthy > 0 : truthy % 2 === 1;
}

export const LOGICAL_FUNCTIONS = [
  defineFunction(
    {
      name: "IF",
      category: "Logical",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "logical_test" },
        { name: "value_if_true" },
        { name: "value_if_false", optional: true },
      ],
      lazy: true,
    },
    (context) => {
      const test = condition(scalar(context.evaluateArgument(0)));
      if (isFormulaError(test)) return test;
      return context.argumentCount === 2 && !test
        ? false
        : scalar(context.evaluateArgument(test ? 1 : 2));
    },
    selectIfDependencies,
  ),
  defineFunction(
    {
      name: "IFERROR",
      category: "Logical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "value" }, { name: "value_if_error" }],
      lazy: true,
    },
    (context) => evaluateIfErrorLike(context, isAnyFormulaError),
    (context) => selectIfErrorDependencies(context, isAnyFormulaError),
  ),
  defineFunction(
    {
      name: "IFNA",
      category: "Logical",
      minArgs: 2,
      maxArgs: 2,
      arguments: [{ name: "value" }, { name: "value_if_na" }],
      lazy: true,
    },
    (context) => evaluateIfErrorLike(context, isNaFormulaError),
    (context) => selectIfErrorDependencies(context, isNaFormulaError),
  ),
  defineFunction(
    {
      name: "AND",
      category: "Logical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "logical1" }, { name: "logical2", optional: true }],
      lazy: false,
    },
    (context) => booleanAggregate(context, "and"),
  ),
  defineFunction(
    {
      name: "OR",
      category: "Logical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "logical1" }, { name: "logical2", optional: true }],
      lazy: false,
    },
    (context) => booleanAggregate(context, "or"),
  ),
  defineFunction(
    {
      name: "XOR",
      category: "Logical",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "logical1" }, { name: "logical2", optional: true }],
      lazy: false,
    },
    (context) => booleanAggregate(context, "xor"),
  ),
  defineFunction(
    {
      name: "NOT",
      category: "Logical",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "logical" }],
      lazy: false,
    },
    (context) => {
      const value = condition(scalar(context.evaluateArgument(0)));
      return isFormulaError(value) ? value : !value;
    },
  ),
  defineFunction(
    {
      name: "TRUE",
      category: "Logical",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
    },
    () => true,
  ),
  defineFunction(
    {
      name: "FALSE",
      category: "Logical",
      minArgs: 0,
      maxArgs: 0,
      arguments: [],
      lazy: false,
    },
    () => false,
  ),
  defineFunction(
    {
      name: "IFS",
      category: "Logical",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "logical_test1" }, { name: "value_if_true1" }],
      lazy: true,
    },
    (context) => evaluateIfs(context, false) as FormulaRuntimeValue,
    (context) => evaluateIfs(context, true) as readonly number[],
  ),
  defineFunction(
    {
      name: "SWITCH",
      category: "Logical",
      minArgs: 3,
      maxArgs: null,
      arguments: [
        { name: "expression" },
        { name: "value1" },
        { name: "result1" },
        { name: "default", optional: true },
      ],
      lazy: true,
    },
    (context) => evaluateSwitch(context, false) as FormulaRuntimeValue,
    (context) => evaluateSwitch(context, true) as readonly number[],
  ),
] as const satisfies readonly FormulaFunctionDefinition[];

function selectIfDependencies(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
): readonly number[] {
  const argument = context.evaluateArgument(0);
  const items =
    argument.kind === "scalar" && isFormulaArray(argument.value)
      ? argument.value.rows.flat()
      : [scalar(argument)];
  let trueBranch = false;
  let falseBranch = false;
  for (const item of items) {
    const test = condition(item);
    if (isFormulaError(test)) continue;
    if (test) trueBranch = true;
    else falseBranch = true;
  }
  return [
    0,
    ...(trueBranch ? [1] : []),
    ...(falseBranch && context.argumentCount === 3 ? [2] : []),
  ];
}
