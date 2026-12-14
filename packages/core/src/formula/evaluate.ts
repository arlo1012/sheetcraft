import type { ExcelDateParts, ExcelDateSystem } from "./date-system.js";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  normalizeFormulaFunctionName,
  type FormulaFunctionArgument,
  type FormulaFunctionContext,
  type FormulaFunctionRegistry,
} from "./functions.js";
import type {
  FormulaRangeAreaArgument,
  FormulaRangeEntry,
  FormulaScalarReferenceArgument,
  ResolvedReferenceArgument,
} from "./functions/contracts.js";
import { getLambdaBuiltinKind } from "./functions/lambda.js";
import { evaluateIndexSelection, resolveIndexSelection } from "./functions/lookup.js";
import { parseFormula } from "./parser.js";
import { formulaArray, isFormulaArray, scalarize } from "./runtime.js";
import {
  createFormulaError,
  isFormulaError,
  type FormulaAddress,
  type FormulaAst,
  type FormulaError,
  type FormulaEvaluationResolver,
  type FormulaExpression,
  type FormulaRange,
  type FormulaRangeBounds,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "./types.js";

export type FormulaEvaluationOptions = Readonly<{
  registry?: FormulaFunctionRegistry;
  dateSystem?: ExcelDateSystem;
  now?: () => ExcelDateParts;
  address?: { row: number; column: number };
}>;

export const MAX_MATRIX_CELLS = 100_000;
export const MAX_LAMBDA_DEPTH = 512;

type FormulaLambdaValue = {
  kind: "formula-lambda";
  params: readonly string[];
  body: FormulaExpression;
  closure: LexicalScope;
};

type InternalFormulaValue = FormulaRuntimeValue | FormulaLambdaValue;

type InternalArgument =
  | { kind: "lambda"; value: FormulaLambdaValue }
  | { kind: "argument"; arg: FormulaFunctionArgument };

type ScopeBinding =
  | { kind: "omitted" }
  | { kind: "lambda"; value: FormulaLambdaValue }
  | { kind: "argument"; arg: FormulaFunctionArgument }
  | { kind: "thunk"; evaluateOnce: (depth: number) => InternalArgument };

type LexicalScope = ReadonlyMap<string, ScopeBinding>;

const EMPTY_SCOPE: LexicalScope = new Map();

function isFormulaLambda(value: unknown): value is FormulaLambdaValue {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "formula-lambda"
  );
}

function toExternalRuntime(value: InternalFormulaValue): FormulaRuntimeValue {
  return isFormulaLambda(value) ? createFormulaError("CALC") : value;
}

function toExternalScalar(value: InternalFormulaValue): FormulaValue {
  return isFormulaLambda(value) ? createFormulaError("CALC") : scalarize(value);
}

function scalarArgument(value: FormulaRuntimeValue): InternalArgument {
  return { kind: "argument", arg: { kind: "scalar", value, source: "expression" } };
}

function lookupLexicalBinding(scope: LexicalScope, rawName: string): ScopeBinding | undefined {
  if (scope.size === 0) return undefined;
  const normalized = (
    rawName.startsWith("_xlpm.") || rawName.startsWith("_XLPM.")
      ? rawName.slice(6)
      : rawName.replace(/^_XLPM\./i, "")
  ).toUpperCase();
  return normalized ? scope.get(normalized) : undefined;
}

function normalizeLexicalName(expression: FormulaExpression): string | null {
  if (expression.kind !== "identifier") return null;
  const stripped = expression.name.replace(/^_XLPM\./i, "");
  if (!stripped || /^R\d+C\d+$/i.test(stripped)) return null;
  return stripped.toUpperCase();
}
function evaluateOnceWithDepth<T>(compute: (depth: number) => T): (depth: number) => T {
  let computed = false;
  let cached: T;
  return (depth: number) => {
    if (!computed) {
      computed = true;
      cached = compute(depth);
    }
    return cached;
  };
}

const ARITHMETIC_NUMBER_RE =
  /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?(?:[eE][+-]?\d+)?$|^[+-]?\.\d+(?:[eE][+-]?\d+)?$/;

/** Parses strict Excel numeric text for arithmetic operators (`"5"`, `"-1,000"`, `"50%"`, `"1e3"`). */
export function parseArithmeticString(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const percent = trimmed.endsWith("%");
  const body = percent ? trimmed.slice(0, -1) : trimmed;
  if (!ARITHMETIC_NUMBER_RE.test(body)) return null;
  const normalized = body.includes(",") ? body.replaceAll(",", "") : body;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  const value = percent ? parsed / 100 : parsed;
  if (!Number.isFinite(value)) return null;
  return value === 0 ? 0 : value;
}

function finite(value: FormulaValue): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validate(value: FormulaValue): FormulaValue {
  return typeof value === "number" && !Number.isFinite(value) ? createFormulaError("VALUE") : value;
}

function arithmetic(value: FormulaValue): number | ReturnType<typeof createFormulaError> {
  value = validate(value);
  if (isFormulaError(value)) return value;
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const parsed = parseArithmeticString(value);
    return parsed === null ? createFormulaError("VALUE") : parsed;
  }
  return finite(value) ? value : createFormulaError("VALUE");
}

function text(value: FormulaValue): string | ReturnType<typeof createFormulaError> {
  value = validate(value);
  if (isFormulaError(value)) return value;
  if (value === null) return "";
  return typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value);
}

function rangeBounds(range: FormulaRange) {
  return {
    start: {
      row: Math.min(range.start.row, range.end.row),
      column: Math.min(range.start.column, range.end.column),
    },
    end: {
      row: Math.max(range.start.row, range.end.row),
      column: Math.max(range.start.column, range.end.column),
    },
  };
}

function evaluateRange(
  bounds: FormulaRangeBounds & { sheetName?: string },
  resolver: FormulaEvaluationResolver,
): FormulaRuntimeValue {
  const rows = bounds.end.row - bounds.start.row + 1,
    columns = bounds.end.column - bounds.start.column + 1;
  if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
  return formulaArray(
    Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_, column) =>
        resolver.resolveCell({
          row: bounds.start.row + row,
          column: bounds.start.column + column,
          ...(bounds.sheetName ? { sheetName: bounds.sheetName } : {}),
        }),
      ),
    ),
  );
}

function compare(
  left: FormulaValue,
  right: FormulaValue,
): -1 | 0 | 1 | ReturnType<typeof createFormulaError> {
  left = validate(left);
  right = validate(right);
  if (isFormulaError(left)) return left;
  if (isFormulaError(right)) return right;
  if (left === null && right === null) return 0;
  if (left === null) return compare(blankFor(right as Exclude<FormulaValue, null>), right);
  if (right === null) return compare(left, blankFor(left as Exclude<FormulaValue, null>));
  if (typeof left === typeof right) {
    if (typeof left === "string" && typeof right === "string") {
      left = left.toLocaleUpperCase("en-US");
      right = right.toLocaleUpperCase("en-US");
    }
    return left === right ? 0 : left < right ? -1 : 1;
  }
  return rank(left) < rank(right) ? -1 : 1;
}

function blankFor(value: Exclude<FormulaValue, null>): FormulaValue {
  return typeof value === "number" ? 0 : typeof value === "string" ? "" : false;
}

/** Strict Excel `=` equality (`number ===`, case-insensitive string, boolean `===`, blank matches `0`/`""`/`false`). */
export function formulaValuesEqual(left: FormulaValue, right: FormulaValue): FormulaValue {
  const compared = compare(left, right);
  return isFormulaError(compared) ? compared : compared === 0;
}

function rank(value: Exclude<FormulaValue, null>): number {
  return typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2;
}

function comparison(operator: string, value: -1 | 0 | 1): boolean {
  if (operator === "=") return value === 0;
  if (operator === "<>") return value !== 0;
  if (operator === "<") return value < 0;
  if (operator === "<=") return value <= 0;
  if (operator === ">") return value > 0;
  return value >= 0;
}

function isComparison(operator: string): boolean {
  return ["=", "<>", "<", "<=", ">", ">="].includes(operator);
}

export function broadcastCell(
  value: FormulaRuntimeValue,
  row: number,
  column: number,
): FormulaValue {
  if (!isFormulaArray(value)) return value;
  const rows = value.rows.length;
  const columns = value.rows[0]?.length ?? 0;
  if (rows === 0 || columns === 0) return createFormulaError("VALUE");
  const r = rows === 1 ? 0 : row;
  const c = columns === 1 ? 0 : column;
  return r < rows && c < columns
    ? (value.rows[r]?.[c] ?? createFormulaError("NA"))
    : createFormulaError("NA");
}

function runtimeDimensions(value: FormulaRuntimeValue): readonly [number, number] {
  return isFormulaArray(value) ? [value.rows.length, value.rows[0]?.length ?? 0] : [1, 1];
}

export function broadcast(
  left: FormulaRuntimeValue,
  right: FormulaRuntimeValue,
  operation: (left: FormulaValue, right: FormulaValue) => FormulaValue,
): FormulaRuntimeValue {
  if (!isFormulaArray(left) && !isFormulaArray(right)) return operation(left, right);
  const [leftRows, leftColumns] = runtimeDimensions(left);
  const [rightRows, rightColumns] = runtimeDimensions(right);
  const rows = Math.max(leftRows, rightRows);
  const columns = Math.max(leftColumns, rightColumns);
  if (rows === 0 || columns === 0) return createFormulaError("VALUE");
  if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
  return formulaArray(
    Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_, column) =>
        operation(broadcastCell(left, row, column), broadcastCell(right, row, column)),
      ),
    ),
  );
}

function binaryScalar(
  operator: "+" | "-" | "*" | "/" | "^" | "&" | "=" | "<>" | "<" | "<=" | ">" | ">=",
  left: FormulaValue,
  right: FormulaValue,
): FormulaValue {
  if (operator === "&") {
    const first = text(left),
      second = text(right);
    return isFormulaError(first) ? first : isFormulaError(second) ? second : `${first}${second}`;
  }
  if (isComparison(operator)) {
    const value = compare(left, right);
    return isFormulaError(value) ? value : comparison(operator, value);
  }
  const first = arithmetic(left),
    second = arithmetic(right);
  if (isFormulaError(first)) return first;
  if (isFormulaError(second)) return second;
  if (operator === "+") return result(first + second);
  if (operator === "-") return result(first - second);
  if (operator === "*") return result(first * second);
  if (operator === "^") return result(first ** second);
  return second === 0 ? createFormulaError("DIV0") : result(first / second);
}

function unaryScalar(operator: "+" | "-", value: FormulaValue): FormulaValue {
  if (operator === "+") {
    const validated = validate(value);
    if (isFormulaError(validated)) return validated;
    if (validated === null) return 0;
    return typeof validated === "number" ? result(validated) : validated;
  }
  const operand = arithmetic(value);
  return isFormulaError(operand) ? operand : result(-operand);
}

const customValueRanges = new WeakSet<object>();

function normalizeBounds(bounds: FormulaRangeBounds): FormulaRangeBounds {
  return {
    start: {
      row: Math.min(bounds.start.row, bounds.end.row),
      column: Math.min(bounds.start.column, bounds.end.column),
    },
    end: {
      row: Math.max(bounds.start.row, bounds.end.row),
      column: Math.max(bounds.start.column, bounds.end.column),
    },
  };
}

function sameSheet(
  left: string | undefined,
  right: string | undefined,
  resolver: FormulaEvaluationResolver,
): boolean | "missing" {
  if (resolver.getSheetIndex) {
    const leftIndex = resolver.getSheetIndex(left);
    const rightIndex = resolver.getSheetIndex(right);
    if (leftIndex === null || rightIndex === null) return "missing";
    return leftIndex === rightIndex;
  }
  return (left ?? "").toLocaleLowerCase("en-US") === (right ?? "").toLocaleLowerCase("en-US");
}

function lazyCustomRangeValues(
  bounds: FormulaRangeBounds,
  getValue: (row: number, column: number) => FormulaValue,
): Iterable<FormulaValue> {
  const normalized = normalizeBounds(bounds);
  return {
    *[Symbol.iterator]() {
      for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
        for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
          yield getValue(row, column);
        }
      }
    },
  };
}

function lazyAreasValues(areas: readonly FormulaRangeAreaArgument[]): Iterable<FormulaValue> {
  return {
    *[Symbol.iterator]() {
      for (const area of areas) yield* area.values;
    },
  };
}

function lazyAreasEntries(areas: readonly FormulaRangeAreaArgument[]): Iterable<FormulaRangeEntry> {
  return {
    *[Symbol.iterator]() {
      for (const area of areas) {
        if (area.entries) {
          yield* area.entries;
        } else {
          for (const value of area.values) {
            yield {
              address: area.bounds?.start ?? { row: 0, column: 0 },
              value,
              hidden: false,
              filtered: false,
              nestedSubtotal: false,
            };
          }
        }
      }
    },
  };
}

function createCellReferenceArgument(
  address: FormulaAddress,
  sheetName: string | undefined,
  resolver: FormulaEvaluationResolver,
  customGetValue?: (row: number, column: number) => FormulaValue,
): FormulaScalarReferenceArgument {
  const scopedAddress: FormulaAddress & { sheetName?: string } = sheetName
    ? { row: address.row, column: address.column, sheetName }
    : { row: address.row, column: address.column };
  let cachedValue: FormulaValue | undefined;
  let hasCached = false;
  const read = () => {
    if (!hasCached) {
      hasCached = true;
      cachedValue = validate(
        customGetValue
          ? customGetValue(address.row, address.column)
          : resolver.resolveCell(scopedAddress),
      );
    }
    return cachedValue!;
  };
  const argument: FormulaScalarReferenceArgument = {
    kind: "scalar",
    get value() {
      return read();
    },
    source: "reference",
    address: scopedAddress,
    ...(resolver.resolveRangeEntries && !customGetValue
      ? {
          entries: rangeEntries(
            {
              start: { row: address.row, column: address.column },
              end: { row: address.row, column: address.column },
              ...(sheetName ? { sheetName } : {}),
            },
            resolver,
          ),
        }
      : {}),
    getValue:
      customGetValue ??
      ((row: number, column: number) =>
        resolver.resolveCell({ row, column, ...(sheetName ? { sheetName } : {}) })),
  };
  if (customGetValue) customValueRanges.add(argument);
  return argument;
}

function materializeArgumentToRuntime(
  argument: FormulaFunctionArgument,
  resolver: FormulaEvaluationResolver,
): FormulaRuntimeValue {
  if (argument.kind === "scalar") return scalarizeRuntime(argument.value);
  if (argument.kind === "areas") return createFormulaError("VALUE");
  const bounds = argument.bounds;
  if (!bounds) {
    const items = [...argument.values].map(validate);
    if (items.length === 0) return createFormulaError("VALUE");
    return items.length === 1 ? items[0]! : formulaArray(items.map((value) => [value]));
  }
  const normalized = normalizeBounds(bounds);
  if (customValueRanges.has(argument) && argument.getValue) {
    const rows = normalized.end.row - normalized.start.row + 1;
    const columns = normalized.end.column - normalized.start.column + 1;
    if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    const getValue = argument.getValue;
    return formulaArray(
      Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (_, column) =>
          validate(getValue(normalized.start.row + row, normalized.start.column + column)),
        ),
      ),
    );
  }
  return evaluateRange(
    { ...normalized, ...(bounds.sheetName ? { sheetName: bounds.sheetName } : {}) },
    resolver,
  );
}

function scalarizeRuntime(value: FormulaRuntimeValue): FormulaRuntimeValue {
  return isFormulaArray(value) ? value : validate(value);
}

function ifCondition(value: FormulaValue): boolean | FormulaValue {
  if (isFormulaError(value)) return value;
  if (value === null) return false;
  if (typeof value === "boolean") return value;
  return typeof value === "number" ? value !== 0 : createFormulaError("VALUE");
}

function evaluateIfRuntime(
  args: FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaRuntimeValue {
  const condition = evaluateInternal(args[0]!, resolver, registry, options, scope, depth);
  if (isFormulaLambda(condition)) return createFormulaError("VALUE");
  if (!isFormulaArray(condition)) {
    const selected = ifCondition(condition);
    if (isFormulaError(selected)) return selected;
    return selected
      ? toExternalRuntime(evaluateInternal(args[1]!, resolver, registry, options, scope, depth))
      : args[2]
        ? toExternalRuntime(evaluateInternal(args[2], resolver, registry, options, scope, depth))
        : false;
  }
  const whenTrue = toExternalRuntime(
    evaluateInternal(args[1]!, resolver, registry, options, scope, depth),
  );
  const whenFalse = args[2]
    ? toExternalRuntime(evaluateInternal(args[2], resolver, registry, options, scope, depth))
    : false;
  const trueRows = isFormulaArray(whenTrue) ? whenTrue.rows : [[whenTrue]],
    falseRows = isFormulaArray(whenFalse) ? whenFalse.rows : [[whenFalse]];
  const rows = condition.rows.length,
    columns = condition.rows[0]?.length ?? 0;
  if (
    (isFormulaArray(whenTrue) &&
      (trueRows.length !== rows || (trueRows[0]?.length ?? 0) !== columns)) ||
    (isFormulaArray(whenFalse) &&
      (falseRows.length !== rows || (falseRows[0]?.length ?? 0) !== columns))
  )
    return createFormulaError("VALUE");
  return formulaArray(
    condition.rows.map((row, r) =>
      row.map((item, c) => {
        const selected = ifCondition(item);
        return isFormulaError(selected)
          ? selected
          : selected
            ? trueRows[isFormulaArray(whenTrue) ? r : 0]![isFormulaArray(whenTrue) ? c : 0]!
            : falseRows[isFormulaArray(whenFalse) ? r : 0]![isFormulaArray(whenFalse) ? c : 0]!;
      }),
    ),
  );
}

function evaluateIfInternalArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const condition = evaluateInternal(args[0]!, resolver, registry, options, scope, depth);
  if (isFormulaLambda(condition)) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  if (!isFormulaArray(condition)) {
    const selected = ifCondition(condition);
    if (isFormulaError(selected)) {
      return scalarArgument(selected);
    }
    if (selected)
      return evaluateInternalArgument(args[1]!, resolver, registry, options, scope, depth);
    return args[2]
      ? evaluateInternalArgument(args[2], resolver, registry, options, scope, depth)
      : scalarArgument(false);
  }
  return scalarArgument(evaluateIfRuntime([...args], resolver, registry, options, scope, depth));
}

function evaluateChooseInternalArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument | null {
  const indexValue = evaluateInternal(args[0]!, resolver, registry, options, scope, depth);
  if (isFormulaLambda(indexValue)) return scalarArgument(createFormulaError("VALUE"));
  if (isFormulaArray(indexValue)) return null;
  if (isFormulaError(indexValue)) {
    return scalarArgument(indexValue);
  }
  if (
    typeof indexValue !== "number" ||
    !Number.isFinite(indexValue) ||
    !Number.isInteger(indexValue) ||
    indexValue < 1 ||
    indexValue >= args.length
  ) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  return evaluateInternalArgument(args[indexValue]!, resolver, registry, options, scope, depth);
}

function materializeOrLambda(
  argument: InternalArgument,
  resolver: FormulaEvaluationResolver,
): InternalArgument {
  if (argument.kind === "lambda") return argument;
  return scalarArgument(materializeArgumentToRuntime(argument.arg, resolver));
}

function evaluateIfErrorLikeInternal(
  args: readonly FormulaExpression[],
  matchesError: (value: FormulaValue) => boolean,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const first = evaluateInternalArgument(args[0]!, resolver, registry, options, scope, depth);
  if (first.kind === "lambda") return first;
  const value = materializeArgumentToRuntime(first.arg, resolver);
  if (!isFormulaArray(value)) {
    return matchesError(value)
      ? materializeOrLambda(
          evaluateInternalArgument(args[1]!, resolver, registry, options, scope, depth),
          resolver,
        )
      : scalarArgument(value);
  }
  if (!value.rows.some((row) => row.some(matchesError))) return scalarArgument(value);
  const fallback = toExternalRuntime(
    evaluateInternal(args[1]!, resolver, registry, options, scope, depth),
  );
  return scalarArgument(broadcast(value, fallback, (cell, fb) => (matchesError(cell) ? fb : cell)));
}

function conditionValue(value: FormulaValue): boolean | FormulaValue {
  if (isFormulaError(value)) return value;
  if (value === null) return false;
  if (typeof value === "boolean") return value;
  return typeof value === "number" && Number.isFinite(value)
    ? value !== 0
    : createFormulaError("VALUE");
}

function runtimeDims(value: FormulaRuntimeValue): readonly [number, number] {
  return isFormulaArray(value) ? [value.rows.length, value.rows[0]?.length ?? 0] : [1, 1];
}

function evaluateIfsArrayInternal(
  args: readonly FormulaExpression[],
  startIndex: number,
  initialCondition: FormulaRuntimeValue,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): FormulaRuntimeValue {
  const pairs: Array<{ cond: FormulaRuntimeValue; res?: FormulaRuntimeValue }> = [];
  let [rows, columns] = runtimeDims(initialCondition);
  if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");

  for (let index = startIndex; index < args.length; index += 2) {
    let cond: FormulaRuntimeValue;
    if (index === startIndex) {
      cond = initialCondition;
    } else {
      const nextCond = evaluateInternal(args[index]!, resolver, registry, options, scope, depth);
      cond = isFormulaLambda(nextCond) ? createFormulaError("VALUE") : nextCond;
      const [condRows, condCols] = runtimeDims(cond);
      rows = Math.max(rows, condRows);
      columns = Math.max(columns, condCols);
      if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    }
    const pairIndex = pairs.length;
    pairs.push({ cond });

    let needsResult = false;
    let hasUnresolved = false;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < columns; c += 1) {
        let resolved = false;
        for (let p = 0; p <= pairIndex; p += 1) {
          const test = conditionValue(broadcastCell(pairs[p]!.cond, r, c));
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
      const res = toExternalRuntime(
        evaluateInternal(args[index + 1]!, resolver, registry, options, scope, depth),
      );
      pairs[pairIndex]!.res = res;
      const [resRows, resCols] = runtimeDims(res);
      rows = Math.max(rows, resRows);
      columns = Math.max(columns, resCols);
      if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    }
    if (!hasUnresolved) break;
  }

  return formulaArray(
    Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (_, c) => {
        for (const pair of pairs) {
          const test = conditionValue(broadcastCell(pair.cond, r, c));
          if (isFormulaError(test)) return test;
          if (test) return broadcastCell(pair.res!, r, c);
        }
        return createFormulaError("NA");
      }),
    ),
  );
}

function evaluateIfsInternal(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  if (args.length % 2 !== 0) return scalarArgument(createFormulaError("VALUE"));
  for (let index = 0; index < args.length; index += 2) {
    const rawCondition = evaluateInternal(args[index]!, resolver, registry, options, scope, depth);
    if (isFormulaLambda(rawCondition)) return scalarArgument(createFormulaError("VALUE"));
    if (isFormulaArray(rawCondition)) {
      return scalarArgument(
        evaluateIfsArrayInternal(
          args,
          index,
          rawCondition,
          resolver,
          registry,
          options,
          scope,
          depth,
        ),
      );
    }
    const test = conditionValue(rawCondition);
    if (isFormulaError(test)) return scalarArgument(test);
    if (test) {
      return materializeOrLambda(
        evaluateInternalArgument(args[index + 1]!, resolver, registry, options, scope, depth),
        resolver,
      );
    }
  }
  return scalarArgument(createFormulaError("NA"));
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

function evaluateSwitchArrayInternal(
  args: readonly FormulaExpression[],
  expression: FormulaRuntimeValue,
  startIndex: number,
  initialCaseValue: FormulaRuntimeValue | undefined,
  pairsEnd: number,
  hasDefault: boolean,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): FormulaRuntimeValue {
  const pairs: Array<{ caseValue: FormulaRuntimeValue; res?: FormulaRuntimeValue }> = [];
  let [rows, columns] = runtimeDims(expression);
  if (initialCaseValue !== undefined) {
    const [caseRows, caseCols] = runtimeDims(initialCaseValue);
    rows = Math.max(rows, caseRows);
    columns = Math.max(columns, caseCols);
  }
  if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");

  let hasUnresolved = hasUnresolvedSwitchCell(expression, rows, columns);
  for (let index = startIndex; hasUnresolved && index < pairsEnd; index += 2) {
    let caseValue: FormulaRuntimeValue;
    if (index === startIndex && initialCaseValue !== undefined) {
      caseValue = initialCaseValue;
    } else {
      const nextCase = evaluateInternal(args[index]!, resolver, registry, options, scope, depth);
      caseValue = isFormulaLambda(nextCase) ? createFormulaError("VALUE") : nextCase;
      const [caseRows, caseCols] = runtimeDims(caseValue);
      rows = Math.max(rows, caseRows);
      columns = Math.max(columns, caseCols);
      if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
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
      const res = toExternalRuntime(
        evaluateInternal(args[index + 1]!, resolver, registry, options, scope, depth),
      );
      pairs[pairIndex]!.res = res;
      const [resRows, resCols] = runtimeDims(res);
      rows = Math.max(rows, resRows);
      columns = Math.max(columns, resCols);
      if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
    }
  }

  let defaultValue: FormulaRuntimeValue = createFormulaError("NA");
  if (hasUnresolved && hasDefault) {
    defaultValue = toExternalRuntime(
      evaluateInternal(args[pairsEnd]!, resolver, registry, options, scope, depth),
    );
    const [defRows, defCols] = runtimeDims(defaultValue);
    rows = Math.max(rows, defRows);
    columns = Math.max(columns, defCols);
    if (rows * columns > MAX_MATRIX_CELLS) return createFormulaError("CALC");
  }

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

function evaluateSwitchInternal(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const expression = evaluateInternal(args[0]!, resolver, registry, options, scope, depth);
  if (isFormulaLambda(expression)) return scalarArgument(createFormulaError("VALUE"));
  const pairsEnd = args.length % 2 === 0 ? args.length - 1 : args.length;
  const hasDefault = args.length % 2 === 0;

  if (!isFormulaArray(expression)) {
    if (isFormulaError(expression)) return scalarArgument(expression);
    for (let index = 1; index < pairsEnd; index += 2) {
      const caseValue = evaluateInternal(args[index]!, resolver, registry, options, scope, depth);
      if (isFormulaLambda(caseValue)) return scalarArgument(createFormulaError("VALUE"));
      if (isFormulaArray(caseValue)) {
        return scalarArgument(
          evaluateSwitchArrayInternal(
            args,
            expression,
            index,
            caseValue,
            pairsEnd,
            hasDefault,
            resolver,
            registry,
            options,
            scope,
            depth,
          ),
        );
      }
      const equal = formulaValuesEqual(caseValue, expression);
      if (isFormulaError(equal)) return scalarArgument(equal);
      if (equal) {
        return materializeOrLambda(
          evaluateInternalArgument(args[index + 1]!, resolver, registry, options, scope, depth),
          resolver,
        );
      }
    }
    if (hasDefault) {
      return materializeOrLambda(
        evaluateInternalArgument(args[pairsEnd]!, resolver, registry, options, scope, depth),
        resolver,
      );
    }
    return scalarArgument(createFormulaError("NA"));
  }

  return scalarArgument(
    evaluateSwitchArrayInternal(
      args,
      expression,
      1,
      undefined,
      pairsEnd,
      hasDefault,
      resolver,
      registry,
      options,
      scope,
      depth,
    ),
  );
}

function evaluateIndexArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionArgument {
  const rawSource = functionArgument(args[0]!, resolver, registry, options, scope, depth);
  const rowArg = functionArgument(args[1]!, resolver, registry, options, scope, depth);
  const colArg = args[2]
    ? functionArgument(args[2], resolver, registry, options, scope, depth)
    : undefined;
  const areaArg = args[3]
    ? functionArgument(args[3], resolver, registry, options, scope, depth)
    : undefined;
  const selection = resolveIndexSelection(rawSource, rowArg, colArg, areaArg);
  if (selection.error) {
    return { kind: "scalar", value: selection.error, source: "expression" };
  }
  if (selection.selectedBounds) {
    const { start, end, sheetName } = selection.selectedBounds;
    const custom =
      selection.getValue && customValueRanges.has(selection.source)
        ? selection.getValue
        : undefined;
    if (start.row === end.row && start.column === end.column) {
      return createCellReferenceArgument(start, sheetName, resolver, custom);
    }
    return createRangeArgument({ start, end }, sheetName, resolver, custom);
  }
  return {
    kind: "scalar",
    value: evaluateIndexSelection(selection),
    source: "expression",
  };
}

function invokeLambdaWithInternalArgs(
  lambda: FormulaLambdaValue,
  internalArgs: readonly ScopeBinding[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  depth: number,
): InternalArgument {
  if (internalArgs.length > lambda.params.length) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  if (depth >= MAX_LAMBDA_DEPTH) {
    return scalarArgument(createFormulaError("NUM"));
  }
  const callScope = new Map(lambda.closure);
  for (let i = 0; i < lambda.params.length; i += 1) {
    callScope.set(lambda.params[i]!, internalArgs[i] ?? { kind: "omitted" });
  }
  return evaluateInternalArgument(lambda.body, resolver, registry, options, callScope, depth + 1);
}

function invokeLambdaFromExpressions(
  lambda: FormulaLambdaValue,
  argExprs: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  callerScope: LexicalScope,
  depth: number,
): InternalArgument {
  if (argExprs.length > lambda.params.length) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  if (depth >= MAX_LAMBDA_DEPTH) {
    return scalarArgument(createFormulaError("NUM"));
  }
  const callScope = new Map(lambda.closure);
  for (let i = 0; i < lambda.params.length; i += 1) {
    const argExpr = argExprs[i];
    if (!argExpr || argExpr.kind === "omitted") {
      callScope.set(lambda.params[i]!, { kind: "omitted" });
    } else {
      const evaluated = evaluateInternalArgument(
        argExpr,
        resolver,
        registry,
        options,
        callerScope,
        depth,
      );
      callScope.set(
        lambda.params[i]!,
        evaluated.kind === "lambda"
          ? { kind: "lambda", value: evaluated.value }
          : { kind: "argument", arg: evaluated.arg },
      );
    }
  }
  return evaluateInternalArgument(lambda.body, resolver, registry, options, callScope, depth + 1);
}

type MatrixInput = {
  rows: number;
  columns: number;
  getCellBinding: (row: number, column: number) => ScopeBinding;
};

function toMatrixInput(
  arg: Exclude<FormulaFunctionArgument, { kind: "areas" }>,
  resolver: FormulaEvaluationResolver,
): MatrixInput | FormulaError {
  if (arg.kind === "scalar") {
    if (isFormulaArray(arg.value)) {
      const array = arg.value;
      const rows = array.rows.length;
      const columns = array.rows[0]?.length ?? 0;
      if (rows === 0 || columns === 0) return createFormulaError("VALUE");
      return {
        rows,
        columns,
        getCellBinding: (row, column) => ({
          kind: "argument",
          arg: {
            kind: "scalar",
            value: validate(array.rows[row]?.[column] ?? null),
            source: "expression",
          },
        }),
      };
    }
    const cellArg: FormulaFunctionArgument =
      arg.source === "reference" && arg.address
        ? arg
        : { kind: "scalar", value: validate(arg.value), source: "expression" };
    return {
      rows: 1,
      columns: 1,
      getCellBinding: () => ({ kind: "argument", arg: cellArg }),
    };
  }
  if (!arg.bounds) {
    const items = [...arg.values].map(validate);
    if (items.length === 0) return createFormulaError("VALUE");
    return {
      rows: items.length,
      columns: 1,
      getCellBinding: (row) => ({
        kind: "argument",
        arg: { kind: "scalar", value: items[row] ?? null, source: "expression" },
      }),
    };
  }
  const normalized = normalizeBounds(arg.bounds);
  const rows = normalized.end.row - normalized.start.row + 1;
  const columns = normalized.end.column - normalized.start.column + 1;
  const sheetName = arg.bounds.sheetName;
  const custom = customValueRanges.has(arg) ? arg.getValue : undefined;
  return {
    rows,
    columns,
    getCellBinding: (row, column) => ({
      kind: "argument",
      arg: createCellReferenceArgument(
        { row: normalized.start.row + row, column: normalized.start.column + column },
        sheetName,
        resolver,
        custom,
      ),
    }),
  };
}

function unwrapCallbackScalar(
  result: InternalArgument,
  resolver: FormulaEvaluationResolver,
): { ok: true; value: FormulaValue } | { ok: false; error: FormulaError } {
  if (result.kind === "lambda") {
    return { ok: false, error: createFormulaError("CALC") };
  }
  if (result.arg.kind === "areas") {
    return { ok: false, error: createFormulaError("CALC") };
  }
  if (result.arg.kind === "range") {
    const bounds = result.arg.bounds;
    if (bounds) {
      const normalized = normalizeBounds(bounds);
      const rows = normalized.end.row - normalized.start.row + 1;
      const columns = normalized.end.column - normalized.start.column + 1;
      if (rows * columns > 1) {
        return { ok: false, error: createFormulaError("CALC") };
      }
    }
  }
  const runtime = materializeArgumentToRuntime(result.arg, resolver);
  if (isFormulaArray(runtime)) {
    if (runtime.rows.length === 1 && (runtime.rows[0]?.length ?? 0) === 1) {
      return { ok: true, value: validate(runtime.rows[0]![0]!) };
    }
    return { ok: false, error: createFormulaError("CALC") };
  }
  return { ok: true, value: validate(runtime) };
}

function toScopeBinding(arg: InternalArgument): ScopeBinding {
  return arg.kind === "lambda"
    ? { kind: "lambda", value: arg.value }
    : { kind: "argument", arg: arg.arg };
}

function finiteNumberScalar(value: InternalFormulaValue): number | FormulaError {
  if (isFormulaLambda(value)) return createFormulaError("VALUE");
  const s = scalarize(value);
  if (isFormulaError(s)) return s;
  return typeof s === "number" && Number.isFinite(s) ? s : createFormulaError("VALUE");
}

function evaluateLetBuiltin(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  if (args.length < 3 || args.length % 2 === 0) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  const body = args[args.length - 1]!;
  if (body.kind === "omitted") {
    return scalarArgument(createFormulaError("VALUE"));
  }
  let currentScope = scope;
  for (let i = 0; i < args.length - 1; i += 2) {
    const paramName = normalizeLexicalName(args[i]!);
    const valueExpr = args[i + 1]!;
    if (!paramName || valueExpr.kind === "omitted") {
      return scalarArgument(createFormulaError("VALUE"));
    }
    const capturedScope = currentScope;
    const nextScope = new Map(currentScope);
    nextScope.set(paramName, {
      kind: "thunk",
      evaluateOnce: evaluateOnceWithDepth((callDepth) =>
        evaluateInternalArgument(valueExpr, resolver, registry, options, capturedScope, callDepth),
      ),
    });
    currentScope = nextScope;
  }
  return evaluateInternalArgument(body, resolver, registry, options, currentScope, depth);
}

function evaluateLambdaBuiltin(
  args: readonly FormulaExpression[],
  scope: LexicalScope,
): InternalArgument {
  if (args.length < 1 || args.length > 254) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  const body = args[args.length - 1]!;
  if (body.kind === "omitted") {
    return scalarArgument(createFormulaError("VALUE"));
  }
  const params: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < args.length - 1; i += 1) {
    const paramName = normalizeLexicalName(args[i]!);
    if (!paramName || seen.has(paramName)) {
      return scalarArgument(createFormulaError("VALUE"));
    }
    seen.add(paramName);
    params.push(paramName);
  }
  return {
    kind: "lambda",
    value: {
      kind: "formula-lambda",
      params,
      body,
      closure: scope,
    },
  };
}

function evaluateIsOmittedBuiltin(
  args: readonly FormulaExpression[],
  scope: LexicalScope,
): InternalArgument {
  if (args.length !== 1) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  const arg = args[0]!;
  if (arg.kind === "omitted") return scalarArgument(true);
  if (arg.kind === "identifier") {
    const binding = lookupLexicalBinding(scope, arg.name);
    return scalarArgument(binding?.kind === "omitted");
  }
  return scalarArgument(false);
}

function evaluateLambdaParameter(
  expr: FormulaExpression,
  minParams: number,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): FormulaLambdaValue | FormulaError {
  if (expr.kind === "omitted") return createFormulaError("VALUE");
  const candidate = evaluateInternal(expr, resolver, registry, options, scope, depth);
  if (isFormulaError(candidate)) return candidate;
  if (!isFormulaLambda(candidate) || candidate.params.length < minParams) {
    return createFormulaError("VALUE");
  }
  return candidate;
}

function evaluateMatrixArgument(
  expr: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): MatrixInput | FormulaError {
  if (expr.kind === "omitted") return createFormulaError("VALUE");
  const internal = evaluateInternalArgument(expr, resolver, registry, options, scope, depth);
  if (internal.kind === "lambda" || internal.arg.kind === "areas") {
    return createFormulaError("VALUE");
  }
  return toMatrixInput(internal.arg, resolver);
}

function evaluateMapBuiltin(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const inputCount = args.length - 1;
  const lambda = evaluateLambdaParameter(
    args[args.length - 1]!,
    inputCount,
    resolver,
    registry,
    options,
    scope,
    depth,
  );
  if (isFormulaError(lambda)) return scalarArgument(lambda);

  const inputs: MatrixInput[] = [];
  for (let i = 0; i < inputCount; i += 1) {
    const input = evaluateMatrixArgument(args[i]!, resolver, registry, options, scope, depth);
    if (isFormulaError(input)) return scalarArgument(input);
    inputs.push(input);
  }

  let maxRows = 1;
  let maxCols = 1;
  for (const input of inputs) {
    if (input.rows > maxRows) maxRows = input.rows;
    if (input.columns > maxCols) maxCols = input.columns;
  }
  if (maxRows * maxCols > MAX_MATRIX_CELLS) {
    return scalarArgument(createFormulaError("CALC"));
  }

  const naBinding: ScopeBinding = {
    kind: "argument",
    arg: { kind: "scalar", value: createFormulaError("NA"), source: "expression" },
  };
  const rows: FormulaValue[][] = [];
  for (let r = 0; r < maxRows; r += 1) {
    const outRow: FormulaValue[] = [];
    for (let c = 0; c < maxCols; c += 1) {
      const callBindings: ScopeBinding[] = inputs.map((input) => {
        const rr = input.rows === 1 ? 0 : r;
        const cc = input.columns === 1 ? 0 : c;
        return rr < input.rows && cc < input.columns ? input.getCellBinding(rr, cc) : naBinding;
      });
      const result = invokeLambdaWithInternalArgs(
        lambda,
        callBindings,
        resolver,
        registry,
        options,
        depth,
      );
      const unwrapped = unwrapCallbackScalar(result, resolver);
      if (!unwrapped.ok) return scalarArgument(unwrapped.error);
      outRow.push(unwrapped.value);
    }
    rows.push(outRow);
  }
  return scalarArgument(formulaArray(rows));
}

function evaluateReduceOrScanSetup(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
):
  | {
      lambda: FormulaLambdaValue;
      matrix: MatrixInput;
      initial: InternalArgument;
    }
  | FormulaError {
  const lambda = evaluateLambdaParameter(
    args[args.length - 1]!,
    2,
    resolver,
    registry,
    options,
    scope,
    depth,
  );
  if (isFormulaError(lambda)) return lambda;

  const hasInitial = args.length === 3 && args[0]!.kind !== "omitted";
  const arrayExpr = args.length === 2 ? args[0]! : args[1]!;
  const matrix = evaluateMatrixArgument(arrayExpr, resolver, registry, options, scope, depth);
  if (isFormulaError(matrix)) return matrix;
  if (matrix.rows * matrix.columns > MAX_MATRIX_CELLS) {
    return createFormulaError("CALC");
  }

  const initial: InternalArgument = hasInitial
    ? evaluateInternalArgument(args[0]!, resolver, registry, options, scope, depth)
    : scalarArgument(null);
  return { lambda, matrix, initial };
}

function evaluateReduceBuiltin(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const setup = evaluateReduceOrScanSetup(args, resolver, registry, options, scope, depth);
  if (isFormulaError(setup)) return scalarArgument(setup);

  let acc = setup.initial;
  for (let r = 0; r < setup.matrix.rows; r += 1) {
    for (let c = 0; c < setup.matrix.columns; c += 1) {
      acc = invokeLambdaWithInternalArgs(
        setup.lambda,
        [toScopeBinding(acc), setup.matrix.getCellBinding(r, c)],
        resolver,
        registry,
        options,
        depth,
      );
      if (acc.kind === "argument" && acc.arg.kind === "scalar" && isFormulaArray(acc.arg.value)) {
        const arr = acc.arg.value;
        if (arr.rows.length * (arr.rows[0]?.length ?? 0) > MAX_MATRIX_CELLS) {
          return scalarArgument(createFormulaError("CALC"));
        }
      }
    }
  }
  if (acc.kind === "lambda") {
    return scalarArgument(createFormulaError("CALC"));
  }
  return acc;
}

function evaluateScanBuiltin(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const setup = evaluateReduceOrScanSetup(args, resolver, registry, options, scope, depth);
  if (isFormulaError(setup)) return scalarArgument(setup);

  let acc = setup.initial;
  const outRows: FormulaValue[][] = [];
  for (let r = 0; r < setup.matrix.rows; r += 1) {
    const outRow: FormulaValue[] = [];
    for (let c = 0; c < setup.matrix.columns; c += 1) {
      const next = invokeLambdaWithInternalArgs(
        setup.lambda,
        [toScopeBinding(acc), setup.matrix.getCellBinding(r, c)],
        resolver,
        registry,
        options,
        depth,
      );
      const unwrapped = unwrapCallbackScalar(next, resolver);
      if (!unwrapped.ok) return scalarArgument(unwrapped.error);
      outRow.push(unwrapped.value);
      acc = scalarArgument(unwrapped.value);
    }
    outRows.push(outRow);
  }
  return scalarArgument(formulaArray(outRows));
}

function evaluateByAxisBuiltin(
  args: readonly FormulaExpression[],
  axis: "row" | "column",
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const lambda = evaluateLambdaParameter(args[1]!, 1, resolver, registry, options, scope, depth);
  if (isFormulaError(lambda)) return scalarArgument(lambda);

  const arrayExpr = args[0]!;
  if (arrayExpr.kind === "omitted") return scalarArgument(createFormulaError("VALUE"));
  const internal = evaluateInternalArgument(arrayExpr, resolver, registry, options, scope, depth);
  if (internal.kind === "lambda" || internal.arg.kind === "areas") {
    return scalarArgument(createFormulaError("VALUE"));
  }

  const results: FormulaValue[] = [];
  const arg = internal.arg;
  if (arg.kind === "range" && arg.bounds) {
    const normalized = normalizeBounds(arg.bounds);
    const sheetName = arg.bounds.sheetName;
    const totalRows = normalized.end.row - normalized.start.row + 1;
    const totalCols = normalized.end.column - normalized.start.column + 1;
    const count = axis === "row" ? totalRows : totalCols;
    if (count > MAX_MATRIX_CELLS) return scalarArgument(createFormulaError("CALC"));
    const custom = customValueRanges.has(arg) ? arg.getValue : undefined;
    for (let i = 0; i < count; i += 1) {
      const start: FormulaAddress =
        axis === "row"
          ? { row: normalized.start.row + i, column: normalized.start.column }
          : { row: normalized.start.row, column: normalized.start.column + i };
      const end: FormulaAddress =
        axis === "row"
          ? { row: normalized.start.row + i, column: normalized.end.column }
          : { row: normalized.end.row, column: normalized.start.column + i };
      const sliceArg =
        start.row === end.row && start.column === end.column
          ? createCellReferenceArgument(start, sheetName, resolver, custom)
          : createRangeArgument({ start, end }, sheetName, resolver, custom);
      const res = invokeLambdaWithInternalArgs(
        lambda,
        [{ kind: "argument", arg: sliceArg }],
        resolver,
        registry,
        options,
        depth,
      );
      const unwrapped = unwrapCallbackScalar(res, resolver);
      if (!unwrapped.ok) return scalarArgument(unwrapped.error);
      results.push(unwrapped.value);
    }
  } else {
    const runtime = materializeArgumentToRuntime(arg, resolver);
    if (!isFormulaArray(runtime)) {
      const sliceArg: FormulaFunctionArgument =
        arg.kind === "scalar" && arg.source === "reference" && arg.address
          ? arg
          : { kind: "scalar", value: validate(runtime), source: "expression" };
      const res = invokeLambdaWithInternalArgs(
        lambda,
        [{ kind: "argument", arg: sliceArg }],
        resolver,
        registry,
        options,
        depth,
      );
      const unwrapped = unwrapCallbackScalar(res, resolver);
      if (!unwrapped.ok) return scalarArgument(unwrapped.error);
      results.push(unwrapped.value);
    } else {
      const totalRows = runtime.rows.length;
      const totalCols = runtime.rows[0]?.length ?? 0;
      if (totalRows === 0 || totalCols === 0) return scalarArgument(createFormulaError("VALUE"));
      const count = axis === "row" ? totalRows : totalCols;
      if (count > MAX_MATRIX_CELLS) return scalarArgument(createFormulaError("CALC"));
      for (let i = 0; i < count; i += 1) {
        const sliceArray =
          axis === "row"
            ? formulaArray([runtime.rows[i]!])
            : formulaArray(runtime.rows.map((row) => [row[i]!]));
        const res = invokeLambdaWithInternalArgs(
          lambda,
          [{ kind: "argument", arg: { kind: "scalar", value: sliceArray, source: "expression" } }],
          resolver,
          registry,
          options,
          depth,
        );
        const unwrapped = unwrapCallbackScalar(res, resolver);
        if (!unwrapped.ok) return scalarArgument(unwrapped.error);
        results.push(unwrapped.value);
      }
    }
  }
  return scalarArgument(
    axis === "row" ? formulaArray(results.map((item) => [item])) : formulaArray([results]),
  );
}

function evaluateMakeArrayBuiltin(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const rowsVal = finiteNumberScalar(
    evaluateInternal(args[0]!, resolver, registry, options, scope, depth),
  );
  if (isFormulaError(rowsVal)) return scalarArgument(rowsVal);
  const colsVal = finiteNumberScalar(
    evaluateInternal(args[1]!, resolver, registry, options, scope, depth),
  );
  if (isFormulaError(colsVal)) return scalarArgument(colsVal);
  const rows = Math.trunc(rowsVal);
  const columns = Math.trunc(colsVal);
  if (rows < 1 || columns < 1) return scalarArgument(createFormulaError("VALUE"));
  if (rows * columns > MAX_MATRIX_CELLS) return scalarArgument(createFormulaError("CALC"));

  const lambda = evaluateLambdaParameter(args[2]!, 2, resolver, registry, options, scope, depth);
  if (isFormulaError(lambda)) return scalarArgument(lambda);

  const out: FormulaValue[][] = [];
  for (let r = 1; r <= rows; r += 1) {
    const outRow: FormulaValue[] = [];
    for (let c = 1; c <= columns; c += 1) {
      const res = invokeLambdaWithInternalArgs(
        lambda,
        [
          { kind: "argument", arg: { kind: "scalar", value: r, source: "literal" } },
          { kind: "argument", arg: { kind: "scalar", value: c, source: "literal" } },
        ],
        resolver,
        registry,
        options,
        depth,
      );
      const unwrapped = unwrapCallbackScalar(res, resolver);
      if (!unwrapped.ok) return scalarArgument(unwrapped.error);
      outRow.push(unwrapped.value);
    }
    out.push(outRow);
  }
  return scalarArgument(formulaArray(out));
}

function evaluateInternal(
  expression: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): InternalFormulaValue {
  if (expression.kind === "number" || expression.kind === "string" || expression.kind === "boolean")
    return validate(expression.value);
  if (expression.kind === "omitted") return null;
  if (expression.kind === "function") {
    const resolved = evaluateInternalFunctionArgument(
      expression,
      resolver,
      registry,
      options,
      scope,
      depth,
    );
    return resolved.kind === "lambda"
      ? resolved.value
      : materializeArgumentToRuntime(resolved.arg, resolver);
  }
  if (
    expression.kind === "reference" ||
    expression.kind === "spill" ||
    expression.kind === "range" ||
    expression.kind === "axis-range" ||
    expression.kind === "structured-reference" ||
    expression.kind === "identifier" ||
    expression.kind === "union" ||
    (expression.kind === "unary" && expression.operator === "@") ||
    (expression.kind === "binary" && expression.operator === " ") ||
    expression.kind === "call"
  ) {
    const resolved = evaluateInternalArgument(
      expression,
      resolver,
      registry,
      options,
      scope,
      depth,
    );
    return resolved.kind === "lambda"
      ? resolved.value
      : materializeArgumentToRuntime(resolved.arg, resolver);
  }
  if (expression.kind === "array")
    return formulaArray(
      expression.rows.map((row) =>
        row.map((item) =>
          toExternalScalar(evaluateInternal(item, resolver, registry, options, scope, depth)),
        ),
      ),
    );
  if (expression.kind === "error") return createFormulaError(expression.code);
  if (expression.kind === "unary") {
    const operator = expression.operator as "+" | "-";
    const value = evaluateInternal(expression.operand, resolver, registry, options, scope, depth);
    if (isFormulaLambda(value)) return createFormulaError("VALUE");
    return isFormulaArray(value)
      ? formulaArray(value.rows.map((row) => row.map((item) => unaryScalar(operator, item))))
      : unaryScalar(operator, value);
  }
  const operator = expression.operator as
    | "+"
    | "-"
    | "*"
    | "/"
    | "^"
    | "&"
    | "="
    | "<>"
    | "<"
    | "<="
    | ">"
    | ">=";
  const left = evaluateInternal(expression.left, resolver, registry, options, scope, depth);
  const right = evaluateInternal(expression.right, resolver, registry, options, scope, depth);
  return broadcast(
    isFormulaLambda(left) ? createFormulaError("VALUE") : left,
    isFormulaLambda(right) ? createFormulaError("VALUE") : right,
    (l, r) => binaryScalar(operator, l, r),
  );
}

function evaluateExpression(
  expression: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaRuntimeValue {
  return toExternalRuntime(evaluateInternal(expression, resolver, registry, options, scope, depth));
}

function evaluateInternalFunctionArgument(
  expression: Extract<FormulaExpression, { kind: "function" }>,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options: FormulaEvaluationOptions | undefined,
  scope: LexicalScope,
  depth: number,
): InternalArgument {
  const definition = registry.get(expression.name);
  const name = normalizeFormulaFunctionName(expression.name);
  if (!/^_xlfn\./i.test(expression.name)) {
    const binding = lookupLexicalBinding(scope, expression.name);
    if (binding) {
      const resolved =
        binding.kind === "thunk"
          ? binding.evaluateOnce(depth)
          : binding.kind === "omitted"
            ? scalarArgument(null)
            : binding;
      if (resolved.kind === "lambda") {
        return invokeLambdaFromExpressions(
          resolved.value,
          expression.args,
          resolver,
          registry,
          options,
          scope,
          depth,
        );
      }
      if (!definition) {
        const value = materializeArgumentToRuntime(resolved.arg, resolver);
        return scalarArgument(isFormulaError(value) ? value : createFormulaError("VALUE"));
      }
    }
  }
  if (
    name === "IF" &&
    expression.args.length >= 2 &&
    expression.args.length <= 3 &&
    (!definition || definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("IF"))
  ) {
    return evaluateIfInternalArgument(expression.args, resolver, registry, options, scope, depth);
  }
  if (!definition) {
    return scalarArgument(createFormulaError("NAME"));
  }
  const { minArgs, maxArgs } = definition.metadata;
  if (expression.args.length < minArgs || (maxArgs !== null && expression.args.length > maxArgs)) {
    return scalarArgument(createFormulaError("VALUE"));
  }
  const lambdaBuiltin = getLambdaBuiltinKind(definition.evaluate);
  if (lambdaBuiltin) {
    if (lambdaBuiltin === "LET") {
      return evaluateLetBuiltin(expression.args, resolver, registry, options, scope, depth);
    }
    if (lambdaBuiltin === "LAMBDA") {
      return evaluateLambdaBuiltin(expression.args, scope);
    }
    if (lambdaBuiltin === "ISOMITTED") {
      return evaluateIsOmittedBuiltin(expression.args, scope);
    }
    if (lambdaBuiltin === "MAP") {
      return evaluateMapBuiltin(expression.args, resolver, registry, options, scope, depth);
    }
    if (lambdaBuiltin === "REDUCE") {
      return evaluateReduceBuiltin(expression.args, resolver, registry, options, scope, depth);
    }
    if (lambdaBuiltin === "SCAN") {
      return evaluateScanBuiltin(expression.args, resolver, registry, options, scope, depth);
    }
    if (lambdaBuiltin === "BYROW") {
      return evaluateByAxisBuiltin(
        expression.args,
        "row",
        resolver,
        registry,
        options,
        scope,
        depth,
      );
    }
    if (lambdaBuiltin === "BYCOL") {
      return evaluateByAxisBuiltin(
        expression.args,
        "column",
        resolver,
        registry,
        options,
        scope,
        depth,
      );
    }
    return evaluateMakeArrayBuiltin(expression.args, resolver, registry, options, scope, depth);
  }
  if (name === "CHOOSE" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("CHOOSE")) {
    const chosen = evaluateChooseInternalArgument(
      expression.args,
      resolver,
      registry,
      options,
      scope,
      depth,
    );
    if (chosen) return chosen;
  }
  if (name === "IFERROR" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("IFERROR")) {
    return evaluateIfErrorLikeInternal(
      expression.args,
      isFormulaError,
      resolver,
      registry,
      options,
      scope,
      depth,
    );
  }
  if (name === "IFNA" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("IFNA")) {
    return evaluateIfErrorLikeInternal(
      expression.args,
      (value) => isFormulaError(value) && value.code === "NA",
      resolver,
      registry,
      options,
      scope,
      depth,
    );
  }
  if (name === "IFS" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("IFS")) {
    return evaluateIfsInternal(expression.args, resolver, registry, options, scope, depth);
  }
  if (name === "SWITCH" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("SWITCH")) {
    return evaluateSwitchInternal(expression.args, resolver, registry, options, scope, depth);
  }
  if (name === "INDEX" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("INDEX")) {
    return {
      kind: "argument",
      arg: evaluateIndexArgument(expression.args, resolver, registry, options, scope, depth),
    };
  }
  let capturedReference: ResolvedReferenceArgument | undefined;
  const value = definition.evaluate(
    createFunctionContext(
      name,
      expression.args,
      resolver,
      registry,
      options,
      (reference) => {
        capturedReference = reference;
      },
      scope,
      depth,
    ),
  );
  if (capturedReference && (!isFormulaError(value) || value.code === "CALC")) {
    return { kind: "argument", arg: capturedReference };
  }
  return scalarArgument(value);
}

/** Keep dependency selection and evaluation on the same argument semantics. */
export function createFunctionContext(
  name: string,
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  onResolvedReference?: (reference: ResolvedReferenceArgument | undefined) => void,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionContext {
  const cache: FormulaFunctionArgument[] = [];
  return {
    argumentCount: args.length,
    ...(options?.dateSystem ? { dateSystem: options.dateSystem } : {}),
    ...(options?.now ? { now: options.now } : {}),
    ...(options?.address ? { address: options.address } : {}),
    ...(resolver.getCellFormula ? { getCellFormula: resolver.getCellFormula } : {}),
    ...(resolver.getSheetIndex ? { getSheetIndex: resolver.getSheetIndex } : {}),
    ...(resolver.getSheetCount ? { getSheetCount: resolver.getSheetCount } : {}),
    ...(resolver.get3DSheetNames ? { get3DSheetNames: resolver.get3DSheetNames } : {}),
    ...(resolver.resolveDynamicReference
      ? {
          resolveDynamicReference: (
            refText: string,
            a1: boolean,
            baseAddress?: FormulaAddress,
          ): ResolvedReferenceArgument | FormulaError => {
            const resolved = resolver.resolveDynamicReference!(refText, a1, baseAddress);
            onResolvedReference?.(isFormulaError(resolved) ? undefined : resolved);
            return resolved;
          },
        }
      : {}),
    ...(resolver.resolveOffsetReference
      ? {
          resolveOffsetReference: (
            origin: { sheetName?: string; start: FormulaAddress; end: FormulaAddress },
            rows: number,
            cols: number,
            height?: number,
            width?: number,
          ): ResolvedReferenceArgument | FormulaError => {
            const resolved = resolver.resolveOffsetReference!(origin, rows, cols, height, width);
            onResolvedReference?.(isFormulaError(resolved) ? undefined : resolved);
            return resolved;
          },
        }
      : {}),
    evaluateArgument(index) {
      const cached = cache[index];
      if (cached) return cached;
      const argument = args[index];
      // evaluateIfRuntime consumes expressions directly, including rectangular arrays with blanks.
      const next: FormulaFunctionArgument =
        argument && name !== "IF"
          ? functionArgument(argument, resolver, registry, options, scope, depth)
          : {
              kind: "scalar",
              value: argument
                ? evaluateExpression(argument, resolver, registry, options, scope, depth)
                : createFormulaError("VALUE"),
              source: "expression",
            };
      cache[index] = next;
      return next;
    },
  };
}

function* rangeEntries(
  bounds: FormulaRangeBounds & { sheetName?: string },
  resolver: FormulaEvaluationResolver,
) {
  yield* resolver.resolveRangeEntries?.(bounds) ?? [];
}

function lazyRangeValues(
  bounds: FormulaRangeBounds & { sheetName?: string },
  resolver: FormulaEvaluationResolver,
): Iterable<FormulaValue> {
  let materialized: Iterable<FormulaValue> | undefined;
  return {
    *[Symbol.iterator]() {
      materialized ??= resolver.resolveRange(bounds);
      yield* materialized;
    },
  };
}

function createRangeArgument(
  bounds: FormulaRangeBounds,
  sheetName: string | undefined,
  resolver: FormulaEvaluationResolver,
  customGetValue?: (row: number, column: number) => FormulaValue,
): Extract<FormulaFunctionArgument, { kind: "range" }> {
  const scopedBounds = sheetName ? { ...bounds, sheetName } : bounds;
  let cachedUsedBounds: FormulaRangeBounds | undefined;
  let usedBoundsResolved = false;
  const argument: Extract<FormulaFunctionArgument, { kind: "range" }> = {
    kind: "range",
    values: customGetValue
      ? lazyCustomRangeValues(bounds, customGetValue)
      : lazyRangeValues(scopedBounds, resolver),
    ...(resolver.resolveRangeEntries && !customGetValue
      ? { entries: rangeEntries(scopedBounds, resolver) }
      : {}),
    bounds: scopedBounds,
    get usedBounds() {
      if (!usedBoundsResolved) {
        usedBoundsResolved = true;
        cachedUsedBounds = customGetValue ? bounds : resolver.getRangeUsedBounds?.(scopedBounds);
      }
      return cachedUsedBounds;
    },
    getValue:
      customGetValue ??
      ((row, column) => resolver.resolveCell({ row, column, ...(sheetName ? { sheetName } : {}) })),
    ...(resolver.getRangeLookupIndex && !customGetValue
      ? {
          getExactLookupIndex: (direction: "column" | "row", reverse: boolean) =>
            resolver.getRangeLookupIndex!(scopedBounds, direction, reverse),
        }
      : {}),
  };
  if (customGetValue) customValueRanges.add(argument);
  return argument;
}

function create3DAreasArgument(
  startSheet: string,
  endSheet: string,
  bounds: FormulaRangeBounds,
  resolver: FormulaEvaluationResolver,
): FormulaFunctionArgument {
  const sheetNames = resolver.get3DSheetNames?.(startSheet, endSheet);
  if (!sheetNames || !sheetNames.length) {
    return { kind: "scalar", value: createFormulaError("REF"), source: "expression" };
  }
  const areas = sheetNames.map((name) => createRangeArgument(bounds, name, resolver));
  return {
    kind: "areas",
    areas,
    is3D: true,
    sheetSpanCount: sheetNames.length,
    values: lazyAreasValues(areas),
    ...(resolver.resolveRangeEntries ? { entries: lazyAreasEntries(areas) } : {}),
  };
}

function resolveSpillArgument(
  reference: Extract<FormulaExpression, { kind: "spill" }>["reference"],
  resolver: FormulaEvaluationResolver,
): FormulaFunctionArgument {
  const value = resolver.resolveSpill?.({
    row: reference.row,
    column: reference.column,
    ...(reference.sheetName ? { sheetName: reference.sheetName } : {}),
  });
  if (value === undefined) {
    return { kind: "scalar", value: createFormulaError("REF"), source: "expression" };
  }
  if (!isFormulaArray(value)) {
    return { kind: "scalar", value: validate(value), source: "expression" };
  }
  const rows = value.rows.length;
  const columns = value.rows[0]?.length ?? 0;
  if (!rows || !columns) {
    return { kind: "scalar", value: createFormulaError("CALC"), source: "expression" };
  }
  const customGetValue = (row: number, column: number) =>
    value.rows[row - reference.row]?.[column - reference.column] ?? null;
  if (rows === 1 && columns === 1) {
    return createCellReferenceArgument(
      { row: reference.row, column: reference.column },
      reference.sheetName,
      resolver,
      customGetValue,
    );
  }
  return createRangeArgument(
    {
      start: { row: reference.row, column: reference.column },
      end: { row: reference.row + rows - 1, column: reference.column + columns - 1 },
    },
    reference.sheetName,
    resolver,
    customGetValue,
  );
}

function evaluateUnionArgument(
  areasExprs: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionArgument {
  const areas: FormulaRangeAreaArgument[] = [];
  for (const areaExpr of areasExprs) {
    const item = functionArgument(areaExpr, resolver, registry, options, scope, depth);
    if (item.kind === "areas") {
      if (item.is3D) {
        return { kind: "scalar", value: createFormulaError("VALUE"), source: "expression" };
      }
      areas.push(...item.areas);
      continue;
    }
    if (item.kind === "range") {
      areas.push(item);
      continue;
    }
    if (item.source === "reference" && item.address) {
      const bounds: FormulaRangeBounds & { sheetName?: string } = {
        start: { row: item.address.row, column: item.address.column },
        end: { row: item.address.row, column: item.address.column },
        ...(item.address.sheetName ? { sheetName: item.address.sheetName } : {}),
      };
      const area: FormulaRangeAreaArgument = {
        values: [scalarize(item.value)],
        ...(item.entries ? { entries: item.entries } : {}),
        bounds,
        ...(item.getValue ? { getValue: item.getValue } : {}),
      };
      if (customValueRanges.has(item)) customValueRanges.add(area);
      areas.push(area);
      continue;
    }
    return {
      kind: "scalar",
      value: isFormulaError(item.value) ? item.value : createFormulaError("VALUE"),
      source: "expression",
    };
  }
  return {
    kind: "areas",
    areas,
    values: lazyAreasValues(areas),
    ...(resolver.resolveRangeEntries ? { entries: lazyAreasEntries(areas) } : {}),
  };
}

function evaluateImplicitIntersection(
  operand: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionArgument {
  const resolved = functionArgument(operand, resolver, registry, options, scope, depth);
  if (resolved.kind === "areas") {
    return { kind: "scalar", value: createFormulaError("VALUE"), source: "expression" };
  }
  if (resolved.kind === "scalar") {
    if (resolved.source === "reference") return resolved;
    return {
      kind: "scalar",
      value: validate(scalarize(resolved.value)),
      source: "expression",
    };
  }
  const bounds = resolved.bounds;
  if (!bounds) {
    const first = [...resolved.values][0];
    return {
      kind: "scalar",
      value: first === undefined ? createFormulaError("VALUE") : validate(first),
      source: "expression",
    };
  }
  const normalized = normalizeBounds(bounds);
  const custom = customValueRanges.has(resolved) ? resolved.getValue : undefined;
  let target: FormulaAddress | null = null;
  if (
    normalized.start.row === normalized.end.row &&
    normalized.start.column === normalized.end.column
  ) {
    target = normalized.start;
  } else if (normalized.start.column === normalized.end.column) {
    if (
      options?.address &&
      options.address.row >= normalized.start.row &&
      options.address.row <= normalized.end.row
    ) {
      target = { row: options.address.row, column: normalized.start.column };
    }
  } else if (normalized.start.row === normalized.end.row) {
    if (
      options?.address &&
      options.address.column >= normalized.start.column &&
      options.address.column <= normalized.end.column
    ) {
      target = { row: normalized.start.row, column: options.address.column };
    }
  }
  if (!target) {
    return { kind: "scalar", value: createFormulaError("VALUE"), source: "expression" };
  }
  return createCellReferenceArgument(target, bounds.sheetName, resolver, custom);
}

type AreaRect = {
  bounds: FormulaRangeBounds & { sheetName?: string };
  customGetValue?: (row: number, column: number) => FormulaValue;
};

function extractAreaRects(
  argument: FormulaFunctionArgument,
): { areas: AreaRect[] } | { error: FormulaError } {
  if (argument.kind === "scalar") {
    if (argument.source === "reference" && argument.address) {
      return {
        areas: [
          {
            bounds: {
              start: { row: argument.address.row, column: argument.address.column },
              end: { row: argument.address.row, column: argument.address.column },
              ...(argument.address.sheetName ? { sheetName: argument.address.sheetName } : {}),
            },
            ...(customValueRanges.has(argument) ? { customGetValue: argument.getValue } : {}),
          },
        ],
      };
    }
    return {
      error: isFormulaError(argument.value) ? argument.value : createFormulaError("VALUE"),
    };
  }
  if (argument.kind === "range") {
    if (!argument.bounds) return { error: createFormulaError("VALUE") };
    return {
      areas: [
        {
          bounds: argument.bounds,
          ...(customValueRanges.has(argument) ? { customGetValue: argument.getValue } : {}),
        },
      ],
    };
  }
  if (argument.is3D) return { error: createFormulaError("VALUE") };
  const areas: AreaRect[] = [];
  for (const area of argument.areas) {
    if (!area.bounds) return { error: createFormulaError("VALUE") };
    areas.push({
      bounds: area.bounds,
      ...(customValueRanges.has(area) ? { customGetValue: area.getValue } : {}),
    });
  }
  return { areas };
}

function evaluateSpaceIntersection(
  leftExpr: FormulaExpression,
  rightExpr: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionArgument {
  const left = extractAreaRects(
    functionArgument(leftExpr, resolver, registry, options, scope, depth),
  );
  if ("error" in left) return { kind: "scalar", value: left.error, source: "expression" };
  const right = extractAreaRects(
    functionArgument(rightExpr, resolver, registry, options, scope, depth),
  );
  if ("error" in right) return { kind: "scalar", value: right.error, source: "expression" };

  const intersected: AreaRect[] = [];
  for (const a of left.areas) {
    for (const b of right.areas) {
      const same = sameSheet(a.bounds.sheetName, b.bounds.sheetName, resolver);
      if (same === "missing") {
        return { kind: "scalar", value: createFormulaError("REF"), source: "expression" };
      }
      if (!same) continue;
      const aNorm = normalizeBounds(a.bounds);
      const bNorm = normalizeBounds(b.bounds);
      const startRow = Math.max(aNorm.start.row, bNorm.start.row);
      const endRow = Math.min(aNorm.end.row, bNorm.end.row);
      const startCol = Math.max(aNorm.start.column, bNorm.start.column);
      const endCol = Math.min(aNorm.end.column, bNorm.end.column);
      if (startRow > endRow || startCol > endCol) continue;
      const sheetName = a.bounds.sheetName ?? b.bounds.sheetName;
      intersected.push({
        bounds: {
          start: { row: startRow, column: startCol },
          end: { row: endRow, column: endCol },
          ...(sheetName ? { sheetName } : {}),
        },
        customGetValue: a.customGetValue ?? b.customGetValue,
      });
    }
  }
  if (intersected.length === 0) {
    return { kind: "scalar", value: createFormulaError("NULL"), source: "expression" };
  }
  if (intersected.length === 1) {
    const only = intersected[0]!;
    const { start, end, sheetName } = only.bounds;
    if (start.row === end.row && start.column === end.column) {
      return createCellReferenceArgument(start, sheetName, resolver, only.customGetValue);
    }
    return createRangeArgument({ start, end }, sheetName, resolver, only.customGetValue);
  }
  const areaArgs = intersected.map((item) =>
    createRangeArgument(
      { start: item.bounds.start, end: item.bounds.end },
      item.bounds.sheetName,
      resolver,
      item.customGetValue,
    ),
  );
  return {
    kind: "areas",
    areas: areaArgs,
    values: lazyAreasValues(areaArgs),
    ...(resolver.resolveRangeEntries ? { entries: lazyAreasEntries(areaArgs) } : {}),
  };
}

function functionArgument(
  expression: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): FormulaFunctionArgument {
  const internal = evaluateInternalArgument(expression, resolver, registry, options, scope, depth);
  return internal.kind === "lambda"
    ? { kind: "scalar", value: createFormulaError("CALC"), source: "expression" }
    : internal.arg;
}

function evaluateInternalArgument(
  expression: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  scope: LexicalScope = EMPTY_SCOPE,
  depth = 0,
): InternalArgument {
  if (expression.kind === "omitted") {
    return { kind: "argument", arg: { kind: "scalar", value: null, source: "omitted" } };
  }
  if (expression.kind === "reference") {
    if (expression.reference.endSheetName && expression.reference.sheetName) {
      return {
        kind: "argument",
        arg: create3DAreasArgument(
          expression.reference.sheetName,
          expression.reference.endSheetName,
          {
            start: { row: expression.reference.row, column: expression.reference.column },
            end: { row: expression.reference.row, column: expression.reference.column },
          },
          resolver,
        ),
      };
    }
    return {
      kind: "argument",
      arg: createCellReferenceArgument(
        { row: expression.reference.row, column: expression.reference.column },
        expression.reference.sheetName,
        resolver,
      ),
    };
  }
  if (expression.kind === "spill") {
    return { kind: "argument", arg: resolveSpillArgument(expression.reference, resolver) };
  }
  if (expression.kind === "identifier") {
    const binding = lookupLexicalBinding(scope, expression.name);
    if (binding) {
      if (binding.kind === "omitted") {
        return scalarArgument(null);
      }
      if (binding.kind === "lambda") {
        return { kind: "lambda", value: binding.value };
      }
      if (binding.kind === "thunk") {
        return binding.evaluateOnce(depth);
      }
      return { kind: "argument", arg: binding.arg };
    }
    const named = resolver.resolveName?.(expression.name);
    if (!named) return scalarArgument(createFormulaError("NAME"));
    if (typeof named === "object" && named !== null && "start" in named) {
      const normalized = normalizeBounds(named);
      if (
        normalized.start.row === normalized.end.row &&
        normalized.start.column === normalized.end.column
      ) {
        return {
          kind: "argument",
          arg: createCellReferenceArgument(normalized.start, named.sheetName, resolver),
        };
      }
      return { kind: "argument", arg: createRangeArgument(normalized, named.sheetName, resolver) };
    }
    return scalarArgument(validate(named));
  }
  if (expression.kind === "range") {
    if (expression.range.start.endSheetName && expression.range.start.sheetName) {
      return {
        kind: "argument",
        arg: create3DAreasArgument(
          expression.range.start.sheetName,
          expression.range.start.endSheetName,
          rangeBounds(expression.range),
          resolver,
        ),
      };
    }
    return {
      kind: "argument",
      arg: createRangeArgument(
        rangeBounds(expression.range),
        expression.range.start.sheetName,
        resolver,
      ),
    };
  }
  if (expression.kind === "axis-range") {
    const bounds =
      expression.range.axis === "column"
        ? {
            start: { row: 0, column: Math.min(expression.range.start, expression.range.end) },
            end: { row: 1_048_575, column: Math.max(expression.range.start, expression.range.end) },
          }
        : {
            start: { row: Math.min(expression.range.start, expression.range.end), column: 0 },
            end: { row: Math.max(expression.range.start, expression.range.end), column: 16_383 },
          };
    if (expression.range.endSheetName && expression.range.sheetName) {
      return {
        kind: "argument",
        arg: create3DAreasArgument(
          expression.range.sheetName,
          expression.range.endSheetName,
          bounds,
          resolver,
        ),
      };
    }
    return {
      kind: "argument",
      arg: createRangeArgument(bounds, expression.range.sheetName, resolver),
    };
  }
  if (expression.kind === "structured-reference") {
    const resolved = resolver.resolveStructuredReference?.(expression.reference, options?.address);
    if (!resolved) {
      return scalarArgument(createFormulaError("REF"));
    }
    if (resolved.range) {
      const { range } = resolved;
      const normalized = normalizeBounds(range.bounds);
      if (
        normalized.start.row === normalized.end.row &&
        normalized.start.column === normalized.end.column
      ) {
        return {
          kind: "argument",
          arg: createCellReferenceArgument(
            normalized.start,
            range.bounds.sheetName,
            resolver,
            range.getValue,
          ),
        };
      }
      const argument: Extract<FormulaFunctionArgument, { kind: "range" }> = {
        kind: "range",
        values: range.values,
        ...(range.entries ? { entries: range.entries } : {}),
        bounds: range.bounds,
        ...(range.getValue ? { getValue: range.getValue } : {}),
      };
      if (range.getValue) customValueRanges.add(argument);
      return { kind: "argument", arg: argument };
    }
    return scalarArgument(resolved.value);
  }
  if (expression.kind === "union") {
    return {
      kind: "argument",
      arg: evaluateUnionArgument(expression.areas, resolver, registry, options, scope, depth),
    };
  }
  if (expression.kind === "unary" && expression.operator === "@") {
    return {
      kind: "argument",
      arg: evaluateImplicitIntersection(
        expression.operand,
        resolver,
        registry,
        options,
        scope,
        depth,
      ),
    };
  }
  if (expression.kind === "binary" && expression.operator === " ") {
    return {
      kind: "argument",
      arg: evaluateSpaceIntersection(
        expression.left,
        expression.right,
        resolver,
        registry,
        options,
        scope,
        depth,
      ),
    };
  }
  if (expression.kind === "function") {
    return evaluateInternalFunctionArgument(expression, resolver, registry, options, scope, depth);
  }
  if (expression.kind === "call") {
    const callee = evaluateInternal(expression.callee, resolver, registry, options, scope, depth);
    if (isFormulaError(callee)) return scalarArgument(callee);
    if (!isFormulaLambda(callee)) return scalarArgument(createFormulaError("VALUE"));
    return invokeLambdaFromExpressions(
      callee,
      expression.args,
      resolver,
      registry,
      options,
      scope,
      depth,
    );
  }
  const internalValue = evaluateInternal(expression, resolver, registry, options, scope, depth);
  if (isFormulaLambda(internalValue)) {
    return { kind: "lambda", value: internalValue };
  }
  return {
    kind: "argument",
    arg: {
      kind: "scalar" as const,
      value: internalValue,
      source:
        expression.kind === "number" ||
        expression.kind === "string" ||
        expression.kind === "boolean"
          ? "literal"
          : "expression",
    },
  };
}

function result(value: number): FormulaValue {
  if (!Number.isFinite(value)) return createFormulaError("VALUE");
  return value === 0 ? 0 : value;
}

export function evaluateFormulaAst(
  ast: FormulaAst,
  resolver: FormulaEvaluationResolver,
  options?: FormulaEvaluationOptions,
): FormulaValue {
  return scalarize(
    evaluateExpression(
      ast.expression,
      resolver,
      options?.registry ?? DEFAULT_FORMULA_FUNCTION_REGISTRY,
      options,
    ),
  );
}

export function evaluateFormulaRuntimeAst(
  ast: FormulaAst,
  resolver: FormulaEvaluationResolver,
  options?: FormulaEvaluationOptions,
): FormulaRuntimeValue {
  return evaluateExpression(
    ast.expression,
    resolver,
    options?.registry ?? DEFAULT_FORMULA_FUNCTION_REGISTRY,
    options,
  );
}

export function evaluateFormulaRuntime(
  source: string,
  resolver: FormulaEvaluationResolver,
  options?: FormulaEvaluationOptions,
): FormulaRuntimeValue {
  const parsed = parseFormula(source);
  return parsed.ok
    ? evaluateFormulaRuntimeAst(parsed.ast, resolver, options)
    : createFormulaError("PARSE");
}

export function evaluateFormula(
  source: string,
  resolver: FormulaEvaluationResolver,
  options?: FormulaEvaluationOptions,
): FormulaValue {
  const parsed = parseFormula(source);
  return parsed.ok
    ? evaluateFormulaAst(parsed.ast, resolver, options)
    : createFormulaError("PARSE");
}
