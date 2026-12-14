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
): FormulaRuntimeValue {
  const condition = evaluateExpression(args[0]!, resolver, registry, options);
  if (!isFormulaArray(condition)) {
    const selected = ifCondition(condition);
    if (isFormulaError(selected)) return selected;
    return selected
      ? evaluateExpression(args[1]!, resolver, registry, options)
      : args[2]
        ? evaluateExpression(args[2], resolver, registry, options)
        : false;
  }
  const whenTrue = evaluateExpression(args[1]!, resolver, registry, options);
  const whenFalse = args[2] ? evaluateExpression(args[2], resolver, registry, options) : false;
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

function evaluateIfArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
): FormulaFunctionArgument {
  const condition = evaluateExpression(args[0]!, resolver, registry, options);
  if (!isFormulaArray(condition)) {
    const selected = ifCondition(condition);
    if (isFormulaError(selected)) {
      return { kind: "scalar", value: selected, source: "expression" };
    }
    if (selected) return functionArgument(args[1]!, resolver, registry, options);
    return args[2]
      ? functionArgument(args[2], resolver, registry, options)
      : { kind: "scalar", value: false, source: "expression" };
  }
  return {
    kind: "scalar",
    value: evaluateIfRuntime([...args], resolver, registry, options),
    source: "expression",
  };
}

function evaluateChooseArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
): FormulaFunctionArgument | null {
  const indexValue = evaluateExpression(args[0]!, resolver, registry, options);
  if (isFormulaArray(indexValue)) return null;
  if (isFormulaError(indexValue)) {
    return { kind: "scalar", value: indexValue, source: "expression" };
  }
  if (
    typeof indexValue !== "number" ||
    !Number.isFinite(indexValue) ||
    !Number.isInteger(indexValue) ||
    indexValue < 1 ||
    indexValue >= args.length
  ) {
    return { kind: "scalar", value: createFormulaError("VALUE"), source: "expression" };
  }
  return functionArgument(args[indexValue]!, resolver, registry, options);
}

function evaluateIndexArgument(
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
): FormulaFunctionArgument {
  const rawSource = functionArgument(args[0]!, resolver, registry, options);
  const rowArg = functionArgument(args[1]!, resolver, registry, options);
  const colArg = args[2] ? functionArgument(args[2], resolver, registry, options) : undefined;
  const areaArg = args[3] ? functionArgument(args[3], resolver, registry, options) : undefined;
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

function evaluateExpression(
  expression: FormulaExpression,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
): FormulaRuntimeValue {
  if (expression.kind === "number" || expression.kind === "string" || expression.kind === "boolean")
    return validate(expression.value);
  if (expression.kind === "omitted") return null;
  if (
    expression.kind === "reference" ||
    expression.kind === "spill" ||
    expression.kind === "range" ||
    expression.kind === "axis-range" ||
    expression.kind === "structured-reference" ||
    expression.kind === "identifier" ||
    expression.kind === "union" ||
    (expression.kind === "unary" && expression.operator === "@") ||
    (expression.kind === "binary" && expression.operator === " ")
  ) {
    return materializeArgumentToRuntime(
      functionArgument(expression, resolver, registry, options),
      resolver,
    );
  }
  if (expression.kind === "array")
    return formulaArray(
      expression.rows.map((row) =>
        row.map((item) => scalarize(evaluateExpression(item, resolver, registry, options))),
      ),
    );
  if (expression.kind === "error") return createFormulaError(expression.code);
  if (expression.kind === "unary") {
    const operator = expression.operator as "+" | "-";
    const value = evaluateExpression(expression.operand, resolver, registry, options);
    return isFormulaArray(value)
      ? formulaArray(value.rows.map((row) => row.map((item) => unaryScalar(operator, item))))
      : unaryScalar(operator, value);
  }
  if (expression.kind === "binary") {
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
    return broadcast(
      evaluateExpression(expression.left, resolver, registry, options),
      evaluateExpression(expression.right, resolver, registry, options),
      (left, right) => binaryScalar(operator, left, right),
    );
  }
  if (expression.kind === "call") {
    const callee = evaluateExpression(expression.callee, resolver, registry, options);
    return isFormulaError(callee) ? callee : createFormulaError("VALUE");
  }
  return materializeArgumentToRuntime(
    evaluateFunctionArgument(expression, resolver, registry, options),
    resolver,
  );
}

function evaluateFunctionArgument(
  expression: Extract<FormulaExpression, { kind: "function" }>,
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
): FormulaFunctionArgument {
  const definition = registry.get(expression.name);
  const name = normalizeFormulaFunctionName(expression.name);
  if (name === "IF" && expression.args.length >= 2 && expression.args.length <= 3) {
    return evaluateIfArgument(expression.args, resolver, registry, options);
  }
  if (!definition) {
    return { kind: "scalar", value: createFormulaError("NAME"), source: "expression" };
  }
  const { minArgs, maxArgs } = definition.metadata;
  if (expression.args.length < minArgs || (maxArgs !== null && expression.args.length > maxArgs)) {
    return { kind: "scalar", value: createFormulaError("VALUE"), source: "expression" };
  }
  if (name === "CHOOSE" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("CHOOSE")) {
    const chosen = evaluateChooseArgument(expression.args, resolver, registry, options);
    if (chosen) return chosen;
  }
  if (name === "INDEX" && definition === DEFAULT_FORMULA_FUNCTION_REGISTRY.get("INDEX")) {
    return evaluateIndexArgument(expression.args, resolver, registry, options);
  }
  let capturedReference: ResolvedReferenceArgument | undefined;
  const value = definition.evaluate(
    createFunctionContext(name, expression.args, resolver, registry, options, (reference) => {
      capturedReference = reference;
    }),
  );
  if (capturedReference && (!isFormulaError(value) || value.code === "CALC")) {
    return capturedReference;
  }
  return { kind: "scalar", value, source: "expression" };
}

/** Keep dependency selection and evaluation on the same argument semantics. */
export function createFunctionContext(
  name: string,
  args: readonly FormulaExpression[],
  resolver: FormulaEvaluationResolver,
  registry: FormulaFunctionRegistry,
  options?: FormulaEvaluationOptions,
  onResolvedReference?: (reference: ResolvedReferenceArgument | undefined) => void,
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
          ? functionArgument(argument, resolver, registry, options)
          : {
              kind: "scalar",
              value: argument
                ? evaluateExpression(argument, resolver, registry, options)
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
      ((row, column) =>
        resolver.resolveCell({ row, column, ...(sheetName ? { sheetName } : {}) })),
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
): FormulaFunctionArgument {
  const areas: FormulaRangeAreaArgument[] = [];
  for (const areaExpr of areasExprs) {
    const item = functionArgument(areaExpr, resolver, registry, options);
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
): FormulaFunctionArgument {
  const resolved = functionArgument(operand, resolver, registry, options);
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
  if (normalized.start.row === normalized.end.row && normalized.start.column === normalized.end.column) {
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
): FormulaFunctionArgument {
  const left = extractAreaRects(functionArgument(leftExpr, resolver, registry, options));
  if ("error" in left) return { kind: "scalar", value: left.error, source: "expression" };
  const right = extractAreaRects(functionArgument(rightExpr, resolver, registry, options));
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
): FormulaFunctionArgument {
  if (expression.kind === "omitted") {
    return { kind: "scalar", value: null, source: "omitted" };
  }
  if (expression.kind === "reference") {
    if (expression.reference.endSheetName && expression.reference.sheetName) {
      return create3DAreasArgument(
        expression.reference.sheetName,
        expression.reference.endSheetName,
        {
          start: { row: expression.reference.row, column: expression.reference.column },
          end: { row: expression.reference.row, column: expression.reference.column },
        },
        resolver,
      );
    }
    return createCellReferenceArgument(
      { row: expression.reference.row, column: expression.reference.column },
      expression.reference.sheetName,
      resolver,
    );
  }
  if (expression.kind === "spill") {
    return resolveSpillArgument(expression.reference, resolver);
  }
  if (expression.kind === "identifier") {
    const named = resolver.resolveName?.(expression.name);
    if (!named) return { kind: "scalar", value: createFormulaError("NAME"), source: "expression" };
    if (typeof named === "object" && named !== null && "start" in named) {
      const normalized = normalizeBounds(named);
      if (normalized.start.row === normalized.end.row && normalized.start.column === normalized.end.column) {
        return createCellReferenceArgument(normalized.start, named.sheetName, resolver);
      }
      return createRangeArgument(normalized, named.sheetName, resolver);
    }
    return { kind: "scalar", value: validate(named), source: "expression" };
  }
  if (expression.kind === "range") {
    if (expression.range.start.endSheetName && expression.range.start.sheetName) {
      return create3DAreasArgument(
        expression.range.start.sheetName,
        expression.range.start.endSheetName,
        rangeBounds(expression.range),
        resolver,
      );
    }
    return createRangeArgument(
      rangeBounds(expression.range),
      expression.range.start.sheetName,
      resolver,
    );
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
      return create3DAreasArgument(
        expression.range.sheetName,
        expression.range.endSheetName,
        bounds,
        resolver,
      );
    }
    return createRangeArgument(bounds, expression.range.sheetName, resolver);
  }
  if (expression.kind === "structured-reference") {
    const resolved = resolver.resolveStructuredReference?.(expression.reference, options?.address);
    if (!resolved) {
      return { kind: "scalar", value: createFormulaError("REF"), source: "expression" };
    }
    if (resolved.range) {
      const { range } = resolved;
      const normalized = normalizeBounds(range.bounds);
      if (
        normalized.start.row === normalized.end.row &&
        normalized.start.column === normalized.end.column
      ) {
        return createCellReferenceArgument(
          normalized.start,
          range.bounds.sheetName,
          resolver,
          range.getValue,
        );
      }
      const argument: Extract<FormulaFunctionArgument, { kind: "range" }> = {
        kind: "range",
        values: range.values,
        ...(range.entries ? { entries: range.entries } : {}),
        bounds: range.bounds,
        ...(range.getValue ? { getValue: range.getValue } : {}),
      };
      if (range.getValue) customValueRanges.add(argument);
      return argument;
    }
    return { kind: "scalar", value: resolved.value, source: "expression" };
  }
  if (expression.kind === "union") {
    return evaluateUnionArgument(expression.areas, resolver, registry, options);
  }
  if (expression.kind === "unary" && expression.operator === "@") {
    return evaluateImplicitIntersection(expression.operand, resolver, registry, options);
  }
  if (expression.kind === "binary" && expression.operator === " ") {
    return evaluateSpaceIntersection(
      expression.left,
      expression.right,
      resolver,
      registry,
      options,
    );
  }
  if (expression.kind === "function") {
    return evaluateFunctionArgument(expression, resolver, registry, options);
  }
  return {
    kind: "scalar" as const,
    value: evaluateExpression(expression, resolver, registry, options),
    source:
      expression.kind === "number" || expression.kind === "string" || expression.kind === "boolean"
        ? "literal"
        : "expression",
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
