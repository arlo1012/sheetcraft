import { MAX_MATRIX_CELLS } from "../evaluate.js";
import {
  createFormulaError,
  isFormulaError,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "../types.js";
import { formulaArray, isFormulaArray, scalarize } from "../runtime.js";
import type { FormulaFunctionArgument, FormulaFunctionDefinition } from "./contracts.js";
import { defineFunction, finiteNumber, isOmittedArgument, scalar } from "./helpers.js";

type Matrix = FormulaValue[][];
const error = (code: "VALUE" | "NUM" | "CALC") => createFormulaError(code);
const defineDynamic = (
  metadata: FormulaFunctionDefinition["metadata"],
  evaluate: (context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]) => FormulaRuntimeValue,
) => defineFunction(metadata, evaluate as unknown as FormulaFunctionDefinition["evaluate"]);
const number = (argument: FormulaFunctionArgument): number | ReturnType<typeof error> => {
  const value = finiteNumber(scalar(argument));
  return isFormulaError(value) ? value : Math.trunc(value);
};
function matrix(argument: FormulaFunctionArgument): Matrix | FormulaValue {
  if (argument.kind === "areas") return error("VALUE");
  if (argument.kind === "scalar") {
    const value = argument.value as unknown as FormulaRuntimeValue;
    return isFormulaArray(value) ? value.rows.map((row) => [...row]) : [[scalarize(value)]];
  }
  const bounds = argument.bounds;
  if (!bounds || !argument.getValue) return [...argument.values].map((value) => [value]);
  const rows = bounds.end.row - bounds.start.row + 1,
    columns = bounds.end.column - bounds.start.column + 1;
  if (rows * columns > MAX_MATRIX_CELLS) return error("CALC");
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: columns }, (_, c) =>
      argument.getValue!(bounds.start.row + r, bounds.start.column + c),
    ),
  );
}
function array(rows: Matrix): FormulaRuntimeValue {
  return formulaArray(rows);
}
function dimensions(rows: Matrix): [number, number] {
  return [rows.length, rows[0]?.length ?? 0];
}
function compare(left: FormulaValue, right: FormulaValue): number | FormulaValue {
  if (isFormulaError(left)) return left;
  if (isFormulaError(right)) return right;
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left ?? "").localeCompare(String(right ?? ""), "en", {
    sensitivity: "accent",
  });
}
function includeValue(value: FormulaValue): boolean | FormulaValue {
  if (isFormulaError(value)) return value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === null) return false;
  return error("VALUE");
}

export const DYNAMIC_ARRAY_FUNCTIONS = [
  defineDynamic(
    {
      name: "SEQUENCE",
      category: "Math",
      minArgs: 1,
      maxArgs: 4,
      arguments: [
        { name: "rows" },
        { name: "columns", optional: true },
        { name: "start", optional: true },
        { name: "step", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const rows = number(context.evaluateArgument(0));
      const columns =
        context.argumentCount > 1 && !isOmittedArgument(context.evaluateArgument(1))
          ? number(context.evaluateArgument(1))
          : 1;
      const start =
        context.argumentCount > 2 && !isOmittedArgument(context.evaluateArgument(2))
          ? finiteNumber(scalar(context.evaluateArgument(2)))
          : 1;
      const step =
        context.argumentCount > 3 && !isOmittedArgument(context.evaluateArgument(3))
          ? finiteNumber(scalar(context.evaluateArgument(3)))
          : 1;
      if (
        isFormulaError(rows) ||
        isFormulaError(columns) ||
        isFormulaError(start) ||
        isFormulaError(step)
      )
        return isFormulaError(rows)
          ? rows
          : isFormulaError(columns)
            ? columns
            : isFormulaError(start)
              ? start
              : step;
      if (rows < 1 || columns < 1 || rows * columns > 1_000_000) return error("NUM");
      return array(
        Array.from({ length: rows }, (_, r) =>
          Array.from({ length: columns }, (_, c) => start + (r * columns + c) * step),
        ),
      );
    },
  ),
  defineDynamic(
    {
      name: "FILTER",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "array" }, { name: "include" }, { name: "if_empty", optional: true }],
      lazy: false,
    },
    (context) => {
      const source = matrix(context.evaluateArgument(0)),
        include = matrix(context.evaluateArgument(1));
      if (!Array.isArray(source)) return source;
      if (!Array.isArray(include)) return include;
      const [rows, columns] = dimensions(source);
      const [includeRows, includeColumns] = dimensions(include);
      const byRows = includeRows === rows && includeColumns === 1,
        byColumns = includeRows === 1 && includeColumns === columns;
      if (!byRows && !byColumns) return error("VALUE");
      const included = include.flat().map(includeValue);
      const failed = included.find(isFormulaError);
      if (failed) return failed;
      const result = byRows
        ? source.filter((_, index) => included[index]!)
        : source.map((row) => row.filter((_, index) => included[index]!));
      return result.length && result[0]?.length
        ? array(result)
        : context.argumentCount === 3
          ? scalar(context.evaluateArgument(2))
          : error("CALC");
    },
  ),
  defineDynamic(
    {
      name: "TAKE",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "array" }, { name: "rows" }, { name: "columns", optional: true }],
      lazy: false,
    },
    (c) => takeDrop(c, true),
  ),
  defineDynamic(
    {
      name: "DROP",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "array" }, { name: "rows" }, { name: "columns", optional: true }],
      lazy: false,
    },
    (c) => takeDrop(c, false),
  ),
  defineDynamic(
    {
      name: "HSTACK",
      category: "Lookup",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "array1" }, { name: "array2", optional: true }],
      lazy: false,
    },
    (c) => stack(c, "horizontal"),
  ),
  defineDynamic(
    {
      name: "VSTACK",
      category: "Lookup",
      minArgs: 1,
      maxArgs: null,
      arguments: [{ name: "array1" }, { name: "array2", optional: true }],
      lazy: false,
    },
    (c) => stack(c, "vertical"),
  ),
  defineDynamic(
    {
      name: "CHOOSECOLS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "array" }, { name: "col_num1" }],
      lazy: false,
    },
    (c) => choose(c, "column"),
  ),
  defineDynamic(
    {
      name: "CHOOSEROWS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "array" }, { name: "row_num1" }],
      lazy: false,
    },
    (c) => choose(c, "row"),
  ),
  defineDynamic(
    {
      name: "SORT",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 4,
      arguments: [
        { name: "array" },
        { name: "sort_index", optional: true },
        { name: "sort_order", optional: true },
        { name: "by_col", optional: true },
      ],
      lazy: false,
    },
    (c) => sort(c),
  ),
  defineDynamic(
    {
      name: "UNIQUE",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 3,
      arguments: [
        { name: "array" },
        { name: "by_col", optional: true },
        { name: "exactly_once", optional: true },
      ],
      lazy: false,
    },
    (c) => unique(c),
  ),
  defineDynamic(
    {
      name: "TRANSPOSE",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
      lazy: false,
    },
    (c) => {
      const source = matrix(c.evaluateArgument(0));
      if (!Array.isArray(source)) return source;
      return array(
        Array.from({ length: source[0]?.length ?? 0 }, (_, column) =>
          source.map((row) => row[column]!),
        ),
      );
    },
  ),
  defineDynamic(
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
      lazy: false,
    },
    (c) => sortBy(c),
  ),
  defineDynamic(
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
      lazy: false,
    },
    (c) => textSplit(c),
  ),
  defineDynamic(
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
      lazy: false,
    },
    (c) => toVector(c, "row"),
  ),
  defineDynamic(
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
      lazy: false,
    },
    (c) => toVector(c, "col"),
  ),
  defineDynamic(
    {
      name: "WRAPROWS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "vector" }, { name: "wrap_count" }, { name: "pad_with", optional: true }],
      lazy: false,
    },
    (c) => wrapVector(c, true),
  ),
  defineDynamic(
    {
      name: "WRAPCOLS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [{ name: "vector" }, { name: "wrap_count" }, { name: "pad_with", optional: true }],
      lazy: false,
    },
    (c) => wrapVector(c, false),
  ),
  defineDynamic(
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
      lazy: false,
    },
    (c) => expandArray(c),
  ),
  defineDynamic(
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
      lazy: false,
      volatile: true,
    },
    (c) => randArray(c),
  ),
] as const as readonly FormulaFunctionDefinition[];
function takeDrop(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  take: boolean,
): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  const rows = number(c.evaluateArgument(1)),
    columns = c.argumentCount > 2 ? number(c.evaluateArgument(2)) : undefined;
  if (!Array.isArray(source)) return source;
  if (isFormulaError(rows) || isFormulaError(columns))
    return isFormulaError(rows) ? rows : columns!;
  if (!rows || columns === 0) return error("CALC");
  const crop = <T>(items: T[], count: number) =>
    take
      ? count >= 0
        ? items.slice(0, count)
        : items.slice(count)
      : count >= 0
        ? items.slice(count)
        : items.slice(0, count);
  const out = crop(source, rows).map((row) => (columns === undefined ? row : crop(row, columns)));
  return out.length && out[0]?.length ? array(out) : error("CALC");
}
function stack(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  axis: "horizontal" | "vertical",
): FormulaRuntimeValue {
  const matrices = Array.from({ length: c.argumentCount }, (_, i) => matrix(c.evaluateArgument(i)));
  const invalid = matrices.find((item) => !Array.isArray(item));
  if (invalid && !Array.isArray(invalid)) return invalid;
  const input = matrices as Matrix[];
  const width = Math.max(...input.map((item) => dimensions(item)[1]));
  const height = Math.max(...input.map((item) => dimensions(item)[0]));
  if (axis === "horizontal")
    return array(
      Array.from({ length: height }, (_, row) =>
        input.flatMap(
          (item) => item[row] ?? Array(dimensions(item)[1]).fill(createFormulaError("NA")),
        ),
      ),
    );
  return array(
    input.flatMap((item) =>
      item.map((row) => [...row, ...Array(width - row.length).fill(createFormulaError("NA"))]),
    ),
  );
}
function choose(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  axis: "row" | "column",
): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const limit = axis === "row" ? source.length : (source[0]?.length ?? 0);
  const indexes: number[] = [];
  for (let i = 1; i < c.argumentCount; i += 1) {
    const value = number(c.evaluateArgument(i));
    if (isFormulaError(value)) return value;
    const index = value < 0 ? limit + value : value - 1;
    if (index < 0 || index >= limit) return error("VALUE");
    indexes.push(index);
  }
  return axis === "row"
    ? array(indexes.map((i) => [...source[i]!]))
    : array(source.map((row) => indexes.map((i) => row[i]!)));
}
function sort(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const index = c.argumentCount > 1 ? number(c.evaluateArgument(1)) : 1,
    order = c.argumentCount > 2 ? number(c.evaluateArgument(2)) : 1,
    byColumn = c.argumentCount > 3 ? includeValue(scalar(c.evaluateArgument(3))) : false;
  if (isFormulaError(index) || isFormulaError(order) || isFormulaError(byColumn))
    return isFormulaError(index) ? index : isFormulaError(order) ? order : byColumn;
  const limit = byColumn ? source.length : (source[0]?.length ?? 0);
  if (index < 1 || index > limit || (order !== 1 && order !== -1)) return error("VALUE");
  const items = byColumn ? source[0]!.map((_, i) => i) : source.map((_, i) => i);
  items.sort((a, b) => {
    const result = compare(
      byColumn ? source[index - 1]![a]! : source[a]![index - 1]!,
      byColumn ? source[index - 1]![b]! : source[b]![index - 1]!,
    );
    return typeof result === "number" ? result * order : 0;
  });
  return byColumn
    ? array(source.map((row) => items.map((item) => row[item]!)))
    : array(items.map((item) => [...source[item]!]));
}
function unique(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const byColumn = c.argumentCount > 1 ? includeValue(scalar(c.evaluateArgument(1))) : false,
    once = c.argumentCount > 2 ? includeValue(scalar(c.evaluateArgument(2))) : false;
  if (isFormulaError(byColumn) || isFormulaError(once))
    return isFormulaError(byColumn) ? byColumn : once;
  const units = byColumn ? (source[0] ?? []).map((_, i) => source.map((row) => row[i]!)) : source;
  const equal = (a: FormulaValue[], b: FormulaValue[]) =>
    a.length === b.length && a.every((v, i) => compare(v, b[i]!) === 0);
  const results = units.filter((unit, index) => {
    const count = units.filter((candidate) => equal(unit, candidate)).length;
    return once ? count === 1 : units.findIndex((candidate) => equal(unit, candidate)) === index;
  });
  if (!results.length) return error("CALC");
  return byColumn
    ? array(Array.from({ length: source.length }, (_, row) => results.map((unit) => unit[row]!)))
    : array(results.map((unit) => [...unit]));
}

function sortValueRank(value: Exclude<FormulaValue, null>): number {
  if (typeof value === "number") return 0;
  if (typeof value === "string") return 1;
  if (typeof value === "boolean") return 2;
  return 3;
}

function compareSortByValues(left: FormulaValue, right: FormulaValue, order: number): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  const leftRank = sortValueRank(left);
  const rightRank = sortValueRank(right);
  if (leftRank !== rightRank) return (leftRank - rightRank) * order;
  if (typeof left === "number" && typeof right === "number") return (left - right) * order;
  if (typeof left === "string" && typeof right === "string") {
    return left.localeCompare(right, "en", { sensitivity: "accent" }) * order;
  }
  if (typeof left === "boolean" && typeof right === "boolean") {
    return (Number(left) - Number(right)) * order;
  }
  return 0;
}

function sortBy(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const [srcRows, srcCols] = dimensions(source);

  let axis: "rows" | "cols" | null = null;
  const keys: Array<{ values: FormulaValue[]; order: number }> = [];
  for (let i = 1; i < c.argumentCount; i += 2) {
    const byMat = matrix(c.evaluateArgument(i));
    if (!Array.isArray(byMat)) return byMat;
    const [byRows, byCols] = dimensions(byMat);
    const isRowKey = byCols === 1 && byRows === srcRows;
    const isColKey = byRows === 1 && byCols === srcCols;
    if (!isRowKey && !isColKey) return error("VALUE");
    if (axis === null) axis = isRowKey ? "rows" : "cols";
    else if ((axis === "rows" && !isRowKey) || (axis === "cols" && !isColKey)) {
      return error("VALUE");
    }

    let order = 1;
    if (i + 1 < c.argumentCount) {
      const orderArg = c.evaluateArgument(i + 1);
      if (!isOmittedArgument(orderArg)) {
        const orderVal = number(orderArg);
        if (isFormulaError(orderVal)) return orderVal;
        if (orderVal !== 1 && orderVal !== -1) return error("VALUE");
        order = orderVal;
      }
    }
    const keyValues = byCols === 1 ? byMat.map((row) => row[0]!) : [...byMat[0]!];
    keys.push({ values: keyValues, order });
  }

  const count = axis === "cols" ? srcCols : srcRows;
  const indices = Array.from({ length: count }, (_, idx) => idx);
  indices.sort((a, b) => {
    for (const key of keys) {
      const diff = compareSortByValues(key.values[a]!, key.values[b]!, key.order);
      if (diff !== 0) return diff;
    }
    return 0;
  });
  return axis === "cols"
    ? array(source.map((row) => indices.map((idx) => row[idx]!)))
    : array(indices.map((idx) => [...source[idx]!]));
}

function valueToText(value: FormulaValue): string | ReturnType<typeof createFormulaError> {
  if (isFormulaError(value)) return value;
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : error("VALUE");
  return value;
}

function parseDelimiters(argument: FormulaFunctionArgument): string[] | FormulaValue {
  if (isOmittedArgument(argument)) return [];
  const mat = matrix(argument);
  if (!Array.isArray(mat)) return mat;
  const [rows, cols] = dimensions(mat);
  if (rows > 1 && cols > 1) return error("VALUE");
  const flat = rows === 1 ? mat[0]! : mat.map((row) => row[0]!);
  const delimiters: string[] = [];
  for (const item of flat) {
    const text = valueToText(item);
    if (isFormulaError(text)) return text;
    if (text === "") return error("VALUE");
    delimiters.push(text);
  }
  return delimiters;
}

function optionalPadValue(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  index: number,
): { pad: FormulaValue } | { abort: FormulaValue } {
  if (c.argumentCount <= index) return { pad: createFormulaError("NA") };
  const argument = c.evaluateArgument(index);
  if (isOmittedArgument(argument)) return { pad: createFormulaError("NA") };
  if (argument.kind !== "scalar" || isFormulaArray(argument.value)) {
    return { abort: error("VALUE") };
  }
  return { pad: scalar(argument) };
}

function matchDelimiterAt(
  source: string,
  pos: number,
  delimiters: readonly string[],
  lowerDelimiters: readonly string[],
  caseInsensitive: boolean,
): number {
  for (let i = 0; i < delimiters.length; i += 1) {
    const delimiter = delimiters[i]!;
    if (pos + delimiter.length > source.length) continue;
    if (!caseInsensitive) {
      if (source.startsWith(delimiter, pos)) return delimiter.length;
    } else if (
      source.slice(pos, pos + delimiter.length).toLocaleLowerCase() === lowerDelimiters[i]!
    ) {
      return delimiter.length;
    }
  }
  return 0;
}

function textSplit(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const rawText = scalar(c.evaluateArgument(0));
  const source = valueToText(rawText);
  if (typeof source !== "string") return source;

  const colDelims = parseDelimiters(c.evaluateArgument(1));
  if (!Array.isArray(colDelims)) return colDelims;
  const rowDelims = c.argumentCount > 2 ? parseDelimiters(c.evaluateArgument(2)) : ([] as string[]);
  if (!Array.isArray(rowDelims)) return rowDelims;
  if (colDelims.length === 0 && rowDelims.length === 0) return error("VALUE");

  const ignoreEmpty =
    c.argumentCount > 3 && !isOmittedArgument(c.evaluateArgument(3))
      ? includeValue(scalar(c.evaluateArgument(3)))
      : false;
  if (isFormulaError(ignoreEmpty)) return ignoreEmpty;

  const matchMode =
    c.argumentCount > 4 && !isOmittedArgument(c.evaluateArgument(4))
      ? number(c.evaluateArgument(4))
      : 0;
  if (isFormulaError(matchMode)) return matchMode;
  if (matchMode !== 0 && matchMode !== 1) return error("VALUE");

  const padRes = optionalPadValue(c, 5);
  if ("abort" in padRes) return padRes.abort;

  const caseInsensitive = matchMode === 1;
  const colLower = colDelims.map((d) => d.toLocaleLowerCase());
  const rowLower = rowDelims.map((d) => d.toLocaleLowerCase());

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let tokenStart = 0;
  let pos = 0;
  while (pos < source.length) {
    const colLen = matchDelimiterAt(source, pos, colDelims, colLower, caseInsensitive);
    const rowLen = matchDelimiterAt(source, pos, rowDelims, rowLower, caseInsensitive);
    if (colLen === 0 && rowLen === 0) {
      pos += 1;
      continue;
    }
    const isRow = rowLen > colLen;
    const matchedLen = isRow ? rowLen : colLen;
    const token = source.slice(tokenStart, pos);
    if (!ignoreEmpty || token !== "") currentRow.push(token);
    if (isRow) {
      if (!ignoreEmpty || currentRow.length > 0) rows.push(currentRow);
      currentRow = [];
    }
    pos += matchedLen;
    tokenStart = pos;
  }
  const tail = source.slice(tokenStart);
  if (!ignoreEmpty || tail !== "") currentRow.push(tail);
  if (!ignoreEmpty || currentRow.length > 0) rows.push(currentRow);

  if (rows.length === 0) return error("CALC");
  const maxCols = Math.max(...rows.map((row) => row.length));
  if (maxCols === 0 || rows.length * maxCols > MAX_MATRIX_CELLS) return error("CALC");

  const padded: Matrix = rows.map((row) =>
    Array.from({ length: maxCols }, (_, col) => (col < row.length ? row[col]! : padRes.pad)),
  );
  return array(padded);
}

function toVector(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  orientation: "row" | "col",
): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;

  const ignore =
    c.argumentCount > 1 && !isOmittedArgument(c.evaluateArgument(1))
      ? number(c.evaluateArgument(1))
      : 0;
  if (isFormulaError(ignore)) return ignore;
  if (ignore < 0 || ignore > 3) return error("VALUE");

  const scanByCol =
    c.argumentCount > 2 && !isOmittedArgument(c.evaluateArgument(2))
      ? includeValue(scalar(c.evaluateArgument(2)))
      : false;
  if (isFormulaError(scanByCol)) return scanByCol;

  const [rows, cols] = dimensions(source);
  const skipBlanks = ignore === 1 || ignore === 3;
  const skipErrors = ignore === 2 || ignore === 3;
  const items: FormulaValue[] = [];
  if (scanByCol) {
    for (let col = 0; col < cols; col += 1) {
      for (let row = 0; row < rows; row += 1) {
        const value = source[row]![col]!;
        if (skipBlanks && value === null) continue;
        if (skipErrors && isFormulaError(value)) continue;
        items.push(value);
      }
    }
  } else {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const value = source[row]![col]!;
        if (skipBlanks && value === null) continue;
        if (skipErrors && isFormulaError(value)) continue;
        items.push(value);
      }
    }
  }

  if (items.length === 0 || items.length > MAX_MATRIX_CELLS) return error("CALC");
  return orientation === "row" ? array([items]) : array(items.map((item) => [item]));
}

function wrapVector(
  c: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  byRows: boolean,
): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const [rows, cols] = dimensions(source);
  if (rows > 1 && cols > 1) return error("VALUE");

  const wrapCount = number(c.evaluateArgument(1));
  if (isFormulaError(wrapCount)) return wrapCount;
  if (wrapCount < 1) return error("VALUE");

  const padRes = optionalPadValue(c, 2);
  if ("abort" in padRes) return padRes.abort;

  const items = rows === 1 ? source[0]! : source.map((row) => row[0]!);
  const groups = Math.ceil(items.length / wrapCount);
  if (groups * wrapCount > MAX_MATRIX_CELLS) return error("CALC");

  if (byRows) {
    return array(
      Array.from({ length: groups }, (_, r) =>
        Array.from({ length: wrapCount }, (_, col) => {
          const idx = r * wrapCount + col;
          return idx < items.length ? items[idx]! : padRes.pad;
        }),
      ),
    );
  }
  return array(
    Array.from({ length: wrapCount }, (_, r) =>
      Array.from({ length: groups }, (_, col) => {
        const idx = col * wrapCount + r;
        return idx < items.length ? items[idx]! : padRes.pad;
      }),
    ),
  );
}

function expandArray(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const source = matrix(c.evaluateArgument(0));
  if (!Array.isArray(source)) return source;
  const [srcRows, srcCols] = dimensions(source);

  const rowArg = c.evaluateArgument(1);
  const colArg = c.argumentCount > 2 ? c.evaluateArgument(2) : undefined;
  const rowsOmitted = isOmittedArgument(rowArg);
  const colsOmitted = colArg === undefined || isOmittedArgument(colArg);
  if (rowsOmitted && colsOmitted) return error("VALUE");

  const targetRows = rowsOmitted ? srcRows : number(rowArg);
  const targetCols = colsOmitted ? srcCols : number(colArg);
  if (isFormulaError(targetRows)) return targetRows;
  if (isFormulaError(targetCols)) return targetCols;
  if (targetRows < srcRows || targetCols < srcCols) return error("VALUE");
  if (targetRows * targetCols > MAX_MATRIX_CELLS) return error("CALC");

  const padRes = optionalPadValue(c, 3);
  if ("abort" in padRes) return padRes.abort;

  return array(
    Array.from({ length: targetRows }, (_, r) =>
      Array.from({ length: targetCols }, (_, col) =>
        r < srcRows && col < srcCols ? source[r]![col]! : padRes.pad,
      ),
    ),
  );
}

function randArray(c: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaRuntimeValue {
  const rows =
    c.argumentCount > 0 && !isOmittedArgument(c.evaluateArgument(0))
      ? number(c.evaluateArgument(0))
      : 1;
  const cols =
    c.argumentCount > 1 && !isOmittedArgument(c.evaluateArgument(1))
      ? number(c.evaluateArgument(1))
      : 1;
  const minVal =
    c.argumentCount > 2 && !isOmittedArgument(c.evaluateArgument(2))
      ? finiteNumber(scalar(c.evaluateArgument(2)))
      : 0;
  const maxVal =
    c.argumentCount > 3 && !isOmittedArgument(c.evaluateArgument(3))
      ? finiteNumber(scalar(c.evaluateArgument(3)))
      : 1;
  const wholeNumber =
    c.argumentCount > 4 && !isOmittedArgument(c.evaluateArgument(4))
      ? includeValue(scalar(c.evaluateArgument(4)))
      : false;

  if (isFormulaError(rows)) return rows;
  if (isFormulaError(cols)) return cols;
  if (isFormulaError(minVal)) return minVal;
  if (isFormulaError(maxVal)) return maxVal;
  if (isFormulaError(wholeNumber)) return wholeNumber;

  if (rows < 1 || cols < 1) return error("VALUE");
  if (rows * cols > MAX_MATRIX_CELLS) return error("CALC");
  if (minVal > maxVal) return error("VALUE");
  if (wholeNumber && (!Number.isInteger(minVal) || !Number.isInteger(maxVal))) {
    return error("VALUE");
  }

  const span = maxVal - minVal;
  if (wholeNumber && !Number.isFinite(span)) return error("NUM");
  return array(
    Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => {
        if (wholeNumber) {
          return minVal + Math.floor(Math.random() * (span + 1));
        }
        return Number.isFinite(span)
          ? minVal + Math.random() * span
          : minVal + Math.random() * (maxVal / 2 - minVal / 2) * 2;
      }),
    ),
  );
}
