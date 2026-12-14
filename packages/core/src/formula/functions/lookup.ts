import { formulaArray, isFormulaArray } from "../runtime.js";
import {
  createFormulaError,
  isFormulaError,
  type FormulaError,
  type FormulaRangeBounds,
  type FormulaRuntimeValue,
  type FormulaValue,
} from "../types.js";
import type {
  FormulaFunctionArgument,
  FormulaFunctionDefinition,
  FormulaRangeLookupIndex,
} from "./contracts.js";
import {
  compareValues,
  compileWildcardRegExp,
  defineFunction,
  finiteNumber,
  formulaError,
  isOmittedArgument,
  scalar,
} from "./helpers.js";

const MAX_MATERIALIZED_LOOKUP_CELLS = 100_000;

type VectorAccess = {
  length: number;
  usedLength: number;
  getAt: (index: number) => FormulaValue;
};

type MatrixAccess = {
  rows: number;
  columns: number;
  usedRows: number;
  usedColumns: number;
  getAt: (row: number, column: number) => FormulaValue;
};

function matrixAccess(
  argument: FormulaFunctionArgument,
): MatrixAccess | ReturnType<typeof formulaError> {
  if (argument.kind === "areas") return formulaError("VALUE");
  if (argument.kind === "range") {
    if (!argument.bounds || !argument.getValue) {
      const items = [...argument.values];
      return {
        rows: items.length,
        columns: 1,
        usedRows: items.length,
        usedColumns: 1,
        getAt: (row) => items[row] ?? null,
      };
    }
    const startRow = argument.bounds.start.row;
    const startCol = argument.bounds.start.column;
    const rows = argument.bounds.end.row - startRow + 1;
    const columns = argument.bounds.end.column - startCol + 1;
    const usedRows = argument.usedBounds
      ? Math.min(rows, Math.max(0, argument.usedBounds.end.row - startRow + 1))
      : rows;
    const usedColumns = argument.usedBounds
      ? Math.min(columns, Math.max(0, argument.usedBounds.end.column - startCol + 1))
      : columns;
    const getValue = argument.getValue;
    return {
      rows,
      columns,
      usedRows,
      usedColumns,
      getAt: (row, column) => getValue(startRow + row, startCol + column),
    };
  }
  if (!isFormulaArray(argument.value)) return formulaError("VALUE");
  const array = argument.value;
  const rows = array.rows.length;
  const columns = array.rows[0]?.length ?? 0;
  return {
    rows,
    columns,
    usedRows: rows,
    usedColumns: columns,
    getAt: (row, column) => array.rows[row]?.[column] ?? null,
  };
}

function vectorAccess(
  argument: FormulaFunctionArgument,
): VectorAccess | ReturnType<typeof formulaError> {
  const matrix = matrixAccess(argument);
  if (isFormulaError(matrix)) return matrix;
  const { rows, columns, usedRows, usedColumns, getAt } = matrix;
  if (rows === 1) {
    return {
      length: columns,
      usedLength: usedColumns,
      getAt: (index) => getAt(0, index),
    };
  }
  if (columns === 1) {
    return {
      length: rows,
      usedLength: usedRows,
      getAt: (index) => getAt(index, 0),
    };
  }
  const length = rows * columns;
  const usedLength = usedRows * columns;
  return {
    length,
    usedLength,
    getAt: (index) => getAt(Math.floor(index / columns), index % columns),
  };
}

function hasWildcardChars(value: FormulaValue): value is string {
  return typeof value === "string" && /[*?~]/.test(value);
}

/** Builds a hash lookup index over a 1D slice of length `totalLength` with `usedLength` populated entries. */
export function buildRangeLookupIndex(
  totalLength: number,
  usedLength: number,
  getAt: (index: number) => FormulaValue,
  reverse: boolean,
): FormulaRangeLookupIndex {
  const byNumber = new Map<number, number>();
  const byText = new Map<string, number>();
  let firstErrorIndex = -1;
  let firstError: FormulaError | null = null;
  const limit = Math.min(totalLength, usedLength);

  if (reverse && limit < totalLength) {
    byText.set("", totalLength - 1);
  }

  for (let offset = 0; offset < limit; offset += 1) {
    const index = reverse ? limit - 1 - offset : offset;
    const value = getAt(index);
    if (isFormulaError(value)) {
      if (firstError === null) {
        firstError = value;
        firstErrorIndex = index;
      }
      continue;
    }
    if (typeof value === "number") {
      const normalized = value === 0 ? 0 : value;
      if (!byNumber.has(normalized)) byNumber.set(normalized, index);
      const textKey = String(value).toLocaleUpperCase();
      if (!byText.has(textKey)) byText.set(textKey, index);
    } else {
      const textKey = value === null ? "" : String(value).toLocaleUpperCase();
      if (!byText.has(textKey)) byText.set(textKey, index);
    }
  }

  if (!reverse && limit < totalLength && !byText.has("")) {
    byText.set("", limit);
  }

  return { totalLength, firstErrorIndex, firstError, byNumber, byText };
}

function lookupWithHashIndex(
  lookup: FormulaValue,
  index: FormulaRangeLookupIndex,
  reverse: boolean,
): number | ReturnType<typeof formulaError> {
  if (isFormulaError(lookup)) return lookup;
  let found: number | undefined;
  if (typeof lookup === "number") {
    const normalized = lookup === 0 ? 0 : lookup;
    const byNum = index.byNumber.get(normalized);
    const byTxt = index.byText.get(String(lookup).toLocaleUpperCase());
    if (byNum !== undefined && byTxt !== undefined) {
      found = reverse ? Math.max(byNum, byTxt) : Math.min(byNum, byTxt);
    } else {
      found = byNum ?? byTxt;
    }
  } else {
    const key = lookup === null ? "" : String(lookup).toLocaleUpperCase();
    found = index.byText.get(key);
  }
  if (index.firstError !== null) {
    if (
      found === undefined ||
      (!reverse && found > index.firstErrorIndex) ||
      (reverse && found < index.firstErrorIndex)
    ) {
      return index.firstError;
    }
  }
  return found === undefined ? formulaError("NA") : found;
}

function dimensions(
  argument: FormulaFunctionArgument,
): { rows: number; columns: number } | ReturnType<typeof formulaError> {
  if (argument.kind === "areas") return formulaError("VALUE");
  if (argument.kind === "scalar") {
    if (isFormulaArray(argument.value)) {
      return {
        rows: argument.value.rows.length,
        columns: argument.value.rows[0]?.length ?? 0,
      };
    }
    return argument.source === "reference" ? { rows: 1, columns: 1 } : formulaError("VALUE");
  }
  if (!argument.bounds) return formulaError("VALUE");
  return {
    rows: argument.bounds.end.row - argument.bounds.start.row + 1,
    columns: argument.bounds.end.column - argument.bounds.start.column + 1,
  };
}

function exactIndex(
  lookup: FormulaValue,
  vector: VectorAccess,
  wildcard = false,
  reverse = false,
): number | ReturnType<typeof formulaError> {
  const compiledWildcard =
    wildcard && typeof lookup === "string" ? compileWildcardRegExp(lookup) : null;
  const limit = Math.min(vector.length, vector.usedLength);
  if (reverse && limit < vector.length) {
    const blankCmp = compareValues(null, lookup);
    if (isFormulaError(blankCmp)) return blankCmp;
    if (blankCmp === 0 || (compiledWildcard && compiledWildcard.test(""))) {
      return vector.length - 1;
    }
  }
  for (let offset = 0; offset < limit; offset += 1) {
    const index = reverse ? limit - 1 - offset : offset;
    const value = vector.getAt(index);
    const comparison = compareValues(value, lookup);
    if (isFormulaError(comparison)) return comparison;
    if (comparison === 0 || (compiledWildcard && compiledWildcard.test(String(value ?? "")))) {
      return index;
    }
  }
  if (!reverse && limit < vector.length) {
    const blankCmp = compareValues(null, lookup);
    if (isFormulaError(blankCmp)) return blankCmp;
    if (blankCmp === 0 || (compiledWildcard && compiledWildcard.test(""))) {
      return limit;
    }
  }
  return formulaError("NA");
}

function approximateIndex(
  lookup: FormulaValue,
  vector: VectorAccess,
  descending = false,
): number | ReturnType<typeof formulaError> {
  const limit = Math.min(vector.length, vector.usedLength);
  let result = -1;
  for (let index = 0; index < limit; index += 1) {
    const comparison = compareValues(vector.getAt(index), lookup);
    if (isFormulaError(comparison)) return comparison;
    if (comparison === 0) return index;
    if (descending ? comparison >= 0 : comparison <= 0) result = index;
    else break;
  }
  return result < 0 ? formulaError("NA") : result;
}

export type IndexSelection =
  | { error: FormulaError }
  | {
      error?: undefined;
      source: FormulaFunctionArgument;
      row: number;
      column: number;
      selectedBounds?: FormulaRangeBounds & { sheetName?: string };
      getValue?: (row: number, column: number) => FormulaValue;
    };

/** Resolves INDEX coordinates and optional 4th area_num while preserving reference bounds. */
export function resolveIndexSelection(
  rawSource: FormulaFunctionArgument,
  rowArg: FormulaFunctionArgument,
  colArg?: FormulaFunctionArgument,
  areaArg?: FormulaFunctionArgument,
): IndexSelection {
  const areaValue = areaArg && !isOmittedArgument(areaArg) ? finiteNumber(scalar(areaArg)) : 1;
  if (isFormulaError(areaValue)) return { error: areaValue };
  if (!Number.isInteger(areaValue)) return { error: formulaError("VALUE") };

  let source: FormulaFunctionArgument;
  if (rawSource.kind === "areas") {
    if (rawSource.is3D) return { error: formulaError("VALUE") };
    if (areaValue < 1 || areaValue > rawSource.areas.length) return { error: formulaError("REF") };
    source = { kind: "range", ...rawSource.areas[areaValue - 1]! };
  } else {
    if (areaValue !== 1) return { error: formulaError("REF") };
    source = rawSource;
  }

  const shape = dimensions(source);
  if (isFormulaError(shape)) return { error: shape };

  const rawRow = isOmittedArgument(rowArg) ? 0 : finiteNumber(scalar(rowArg));
  if (isFormulaError(rawRow)) return { error: rawRow };

  let row = rawRow;
  let column: number;
  if (!colArg) {
    if (shape.rows === 1 && shape.columns > 1) {
      column = rawRow;
      row = rawRow === 0 ? 0 : 1;
    } else {
      column = 1;
    }
  } else if (isOmittedArgument(colArg)) {
    column = shape.columns === 1 ? 1 : 0;
  } else {
    const rawCol = finiteNumber(scalar(colArg));
    if (isFormulaError(rawCol)) return { error: rawCol };
    column = rawCol;
  }

  if (
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 0 ||
    column < 0 ||
    row > shape.rows ||
    column > shape.columns ||
    (row === 0 && column === 0 && shape.rows === 0)
  ) {
    return { error: formulaError("REF") };
  }

  const origin =
    source.kind === "range" && source.bounds
      ? source.bounds
      : source.kind === "scalar" && source.source === "reference" && source.address
        ? {
            start: source.address,
            end: source.address,
            ...(source.address.sheetName ? { sheetName: source.address.sheetName } : {}),
          }
        : undefined;
  if (!origin) return { source, row, column };

  const minRow = Math.min(origin.start.row, origin.end.row);
  const maxRow = Math.max(origin.start.row, origin.end.row);
  const minCol = Math.min(origin.start.column, origin.end.column);
  const maxCol = Math.max(origin.start.column, origin.end.column);
  const startRow = row > 0 ? minRow + row - 1 : minRow;
  const endRow = row > 0 ? minRow + row - 1 : maxRow;
  const startCol = column > 0 ? minCol + column - 1 : minCol;
  const endCol = column > 0 ? minCol + column - 1 : maxCol;
  const selectedBounds: FormulaRangeBounds & { sheetName?: string } = {
    start: { row: startRow, column: startCol },
    end: { row: endRow, column: endCol },
    ...(origin.sheetName ? { sheetName: origin.sheetName } : {}),
  };
  return { source, row, column, selectedBounds, getValue: source.getValue };
}

/** Evaluates a pre-resolved INDEX selection to a scalar or dynamic array value. */
export function evaluateIndexSelection(
  selection: Exclude<IndexSelection, { error: FormulaError }>,
): FormulaRuntimeValue {
  const { source, row, column } = selection;
  if (row > 0 && column > 0) {
    if (source.kind === "range" && source.bounds && source.getValue)
      return source.getValue(
        Math.min(source.bounds.start.row, source.bounds.end.row) + row - 1,
        Math.min(source.bounds.start.column, source.bounds.end.column) + column - 1,
      );
    if (source.kind === "scalar" && source.source === "reference") {
      return source.getValue && source.address
        ? source.getValue(source.address.row, source.address.column)
        : source.value;
    }
    if (source.kind === "scalar" && isFormulaArray(source.value))
      return source.value.rows[row - 1]?.[column - 1] ?? null;
  }
  const matrix =
    source.kind === "scalar" && source.source === "reference"
      ? {
          rows: 1,
          columns: 1,
          usedRows: 1,
          usedColumns: 1,
          getAt: () =>
            source.getValue && source.address
              ? source.getValue(source.address.row, source.address.column)
              : (source.value as FormulaValue),
        }
      : matrixAccess(source);
  if (isFormulaError(matrix)) return matrix;
  if (row === 0 && column === 0) {
    if (matrix.rows * matrix.columns > MAX_MATERIALIZED_LOOKUP_CELLS)
      return createFormulaError("CALC");
    return formulaArray(
      Array.from({ length: matrix.rows }, (_, r) =>
        Array.from({ length: matrix.columns }, (_, c) => matrix.getAt(r, c)),
      ),
    );
  }
  if (row === 0) {
    if (matrix.rows > MAX_MATERIALIZED_LOOKUP_CELLS) return createFormulaError("CALC");
    return formulaArray(
      Array.from({ length: matrix.rows }, (_, r) => [matrix.getAt(r, column - 1)]),
    );
  }
  if (column === 0) {
    if (matrix.columns > MAX_MATERIALIZED_LOOKUP_CELLS) return createFormulaError("CALC");
    return formulaArray([
      Array.from({ length: matrix.columns }, (_, c) => matrix.getAt(row - 1, c)),
    ]);
  }
  return matrix.getAt(row - 1, column - 1);
}

export const LOOKUP_FUNCTIONS = [
  defineFunction(
    {
      name: "INDEX",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 4,
      arguments: [
        { name: "array" },
        { name: "row_num" },
        { name: "column_num", optional: true },
        { name: "area_num", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const selection = resolveIndexSelection(
        context.evaluateArgument(0),
        context.evaluateArgument(1),
        context.argumentCount >= 3 ? context.evaluateArgument(2) : undefined,
        context.argumentCount === 4 ? context.evaluateArgument(3) : undefined,
      );
      return selection.error ? selection.error : evaluateIndexSelection(selection);
    },
  ),
  defineFunction(
    {
      name: "MATCH",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "lookup_value" },
        { name: "lookup_array" },
        { name: "match_type", optional: true },
      ],
      lazy: false,
    },
    (context) => {
      const lookup = scalar(context.evaluateArgument(0));
      const arrayArg = context.evaluateArgument(1);
      const type =
        context.argumentCount === 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 1;
      if (isFormulaError(lookup)) return lookup;
      const vector = vectorAccess(arrayArg);
      if (isFormulaError(vector)) return vector;
      if (isFormulaError(type) || ![1, 0, -1].includes(type))
        return isFormulaError(type) ? type : formulaError("NUM");
      if (
        type === 0 &&
        !hasWildcardChars(lookup) &&
        arrayArg.kind === "range" &&
        arrayArg.bounds &&
        (arrayArg.bounds.start.row === arrayArg.bounds.end.row ||
          arrayArg.bounds.start.column === arrayArg.bounds.end.column) &&
        arrayArg.getExactLookupIndex
      ) {
        const direction = arrayArg.bounds.start.row === arrayArg.bounds.end.row ? "row" : "column";
        const hashIndex = arrayArg.getExactLookupIndex(direction, false);
        if (hashIndex) {
          const found = lookupWithHashIndex(lookup, hashIndex, false);
          return isFormulaError(found) ? found : found + 1;
        }
      }
      const index =
        type === 0
          ? exactIndex(lookup, vector, true)
          : approximateIndex(lookup, vector, type === -1);
      return isFormulaError(index) ? index : index + 1;
    },
  ),
  defineFunction(
    {
      name: "VLOOKUP",
      category: "Lookup",
      minArgs: 3,
      maxArgs: 4,
      arguments: [
        { name: "lookup_value" },
        { name: "table_array" },
        { name: "col_index_num" },
        { name: "range_lookup", optional: true },
      ],
      lazy: false,
    },
    (context) => vertical(context, "VLOOKUP"),
  ),
  defineFunction(
    {
      name: "HLOOKUP",
      category: "Lookup",
      minArgs: 3,
      maxArgs: 4,
      arguments: [
        { name: "lookup_value" },
        { name: "table_array" },
        { name: "row_index_num" },
        { name: "range_lookup", optional: true },
      ],
      lazy: false,
    },
    (context) => vertical(context, "HLOOKUP"),
  ),
  defineFunction(
    {
      name: "XLOOKUP",
      category: "Lookup",
      minArgs: 3,
      maxArgs: 6,
      arguments: [
        { name: "lookup_value" },
        { name: "lookup_array" },
        { name: "return_array" },
        { name: "if_not_found", optional: true },
        { name: "match_mode", optional: true },
        { name: "search_mode", optional: true },
      ],
      lazy: false,
    },
    xlookup,
  ),
  defineFunction(
    {
      name: "XMATCH",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 4,
      arguments: [
        { name: "lookup_value" },
        { name: "lookup_array" },
        { name: "match_mode", optional: true },
        { name: "search_mode", optional: true },
      ],
      lazy: false,
    },
    xmatch,
  ),
  defineFunction(
    {
      name: "LOOKUP",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 3,
      arguments: [
        { name: "lookup_value" },
        { name: "lookup_vector" },
        { name: "result_vector", optional: true },
      ],
      lazy: false,
    },
    lookup,
  ),
  defineFunction(
    {
      name: "CHOOSE",
      category: "Lookup",
      minArgs: 2,
      maxArgs: null,
      arguments: [{ name: "index_num" }, { name: "value1" }, { name: "value2", optional: true }],
      lazy: false,
    },
    (context) => {
      const index = finiteNumber(scalar(context.evaluateArgument(0)));
      if (isFormulaError(index)) return index;
      return !Number.isInteger(index) || index < 1 || index >= context.argumentCount
        ? formulaError("VALUE")
        : scalar(context.evaluateArgument(index));
    },
  ),
  defineFunction(
    {
      name: "AREAS",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "reference" }],
      lazy: false,
    },
    (context) => {
      const argument = context.evaluateArgument(0);
      if (argument.kind === "areas") {
        return argument.is3D ? formulaError("VALUE") : argument.areas.length;
      }
      if (argument.kind === "range") return 1;
      if (argument.kind === "scalar" && argument.source === "reference") return 1;
      return formulaError("VALUE");
    },
  ),
  defineFunction(
    {
      name: "ROWS",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
      lazy: false,
    },
    (context) => {
      const size = dimensions(context.evaluateArgument(0));
      return isFormulaError(size) ? size : size.rows;
    },
  ),
  defineFunction(
    {
      name: "COLUMNS",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 1,
      arguments: [{ name: "array" }],
      lazy: false,
    },
    (context) => {
      const size = dimensions(context.evaluateArgument(0));
      return isFormulaError(size) ? size : size.columns;
    },
  ),
  defineFunction(
    {
      name: "ROW",
      category: "Lookup",
      minArgs: 0,
      maxArgs: 1,
      arguments: [{ name: "reference", optional: true }],
      lazy: false,
    },
    (context) => coordinate(context, "row"),
  ),
  defineFunction(
    {
      name: "COLUMN",
      category: "Lookup",
      minArgs: 0,
      maxArgs: 1,
      arguments: [{ name: "reference", optional: true }],
      lazy: false,
    },
    (context) => coordinate(context, "column"),
  ),
  defineFunction(
    {
      name: "ADDRESS",
      category: "Lookup",
      minArgs: 2,
      maxArgs: 5,
      arguments: [
        { name: "row_num" },
        { name: "column_num" },
        { name: "abs_num", optional: true },
        { name: "a1", optional: true },
        { name: "sheet_text", optional: true },
      ],
      lazy: false,
    },
    address,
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
      const addr =
        arg.kind === "range"
          ? arg.bounds
            ? {
                row: Math.min(arg.bounds.start.row, arg.bounds.end.row),
                column: Math.min(arg.bounds.start.column, arg.bounds.end.column),
              }
            : undefined
          : arg.address;
      const sheetName = arg.kind === "range" ? arg.bounds?.sheetName : arg.address?.sheetName;
      if (!addr || (arg.kind === "scalar" && arg.source !== "reference")) {
        return formulaError("VALUE");
      }
      if (!context.getCellFormula) return formulaError("NA");
      const raw = context.getCellFormula(addr, sheetName);
      if (raw === undefined) return formulaError("REF");
      return raw ?? formulaError("NA");
    },
  ),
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
      if (typeof refText !== "string") return formulaError("REF");
      let useA1 = true;
      if (context.argumentCount === 2) {
        const a1Arg = context.evaluateArgument(1);
        if (!isOmittedArgument(a1Arg)) {
          const a1Raw = scalar(a1Arg);
          if (isFormulaError(a1Raw)) return a1Raw;
          if (typeof a1Raw === "boolean") {
            useA1 = a1Raw;
          } else if (typeof a1Raw === "number" && Number.isFinite(a1Raw)) {
            useA1 = a1Raw !== 0;
          } else {
            return formulaError("VALUE");
          }
        }
      }
      const resolved = context.resolveDynamicReference?.(refText, useA1, context.address);
      if (!resolved) return formulaError("REF");
      if (isFormulaError(resolved)) return resolved;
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
      const rows = finiteNumber(scalar(context.evaluateArgument(1)));
      if (isFormulaError(rows)) return rows;
      const cols = finiteNumber(scalar(context.evaluateArgument(2)));
      if (isFormulaError(cols)) return cols;
      const heightArg = context.argumentCount >= 4 ? context.evaluateArgument(3) : undefined;
      const widthArg = context.argumentCount === 5 ? context.evaluateArgument(4) : undefined;
      const height =
        heightArg && !isOmittedArgument(heightArg) ? finiteNumber(scalar(heightArg)) : undefined;
      if (height !== undefined && isFormulaError(height)) return height;
      const width =
        widthArg && !isOmittedArgument(widthArg) ? finiteNumber(scalar(widthArg)) : undefined;
      if (width !== undefined && isFormulaError(width)) return width;
      const resolved = context.resolveOffsetReference?.(origin, rows, cols, height, width);
      if (!resolved) return formulaError("REF");
      if (isFormulaError(resolved)) return resolved;
      return null;
    },
  ),
  defineFunction(
    {
      name: "HYPERLINK",
      category: "Lookup",
      minArgs: 1,
      maxArgs: 2,
      arguments: [{ name: "link_location" }, { name: "friendly_name", optional: true }],
      lazy: false,
    },
    (context) => {
      const linkLocation = scalar(context.evaluateArgument(0));
      if (isFormulaError(linkLocation)) return linkLocation;
      if (context.argumentCount === 2) {
        const friendlyArg = context.evaluateArgument(1);
        if (!isOmittedArgument(friendlyArg)) {
          return scalar(friendlyArg);
        }
      }
      return linkLocation;
    },
  ),
] as const satisfies readonly FormulaFunctionDefinition[];

function xmatch(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const lookupValue = scalar(context.evaluateArgument(0));
  const arrayArg = context.evaluateArgument(1);
  const mode = context.argumentCount >= 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 0;
  const search =
    context.argumentCount === 4 ? finiteNumber(scalar(context.evaluateArgument(3))) : 1;
  if (isFormulaError(lookupValue)) return lookupValue;
  const vector = vectorAccess(arrayArg);
  if (isFormulaError(vector)) return vector;
  if (
    isFormulaError(mode) ||
    isFormulaError(search) ||
    ![0, -1, 1, 2].includes(mode) ||
    ![1, -1, 2, -2].includes(search)
  )
    return formulaError("VALUE");
  if (
    mode === 0 &&
    (search === 1 || search === -1) &&
    arrayArg.kind === "range" &&
    arrayArg.bounds &&
    (arrayArg.bounds.start.row === arrayArg.bounds.end.row ||
      arrayArg.bounds.start.column === arrayArg.bounds.end.column) &&
    arrayArg.getExactLookupIndex
  ) {
    const direction = arrayArg.bounds.start.row === arrayArg.bounds.end.row ? "row" : "column";
    const hashIndex = arrayArg.getExactLookupIndex(direction, search === -1);
    if (hashIndex) {
      const found = lookupWithHashIndex(lookupValue, hashIndex, search === -1);
      return isFormulaError(found) ? found : found + 1;
    }
  }
  const found =
    search === 2 || search === -2
      ? binaryLookup(lookupValue, vector, mode, search === -2)
      : linearLookup(lookupValue, vector, mode, search === -1);
  return isFormulaError(found) ? found : found + 1;
}

function lookup(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const lookupValue = scalar(context.evaluateArgument(0));
  if (isFormulaError(lookupValue)) return lookupValue;
  const lookupArgument = context.evaluateArgument(1);
  const matrix = matrixAccess(lookupArgument);
  if (isFormulaError(matrix)) return matrix;
  let keys: VectorAccess;
  let returns: VectorAccess;
  if (context.argumentCount === 2) {
    if (matrix.rows >= matrix.columns) {
      keys = {
        length: matrix.rows,
        usedLength: matrix.usedRows,
        getAt: (row) => matrix.getAt(row, 0),
      };
      returns = {
        length: matrix.rows,
        usedLength: matrix.usedRows,
        getAt: (row) => matrix.getAt(row, matrix.columns - 1),
      };
    } else {
      keys = {
        length: matrix.columns,
        usedLength: matrix.usedColumns,
        getAt: (column) => matrix.getAt(0, column),
      };
      returns = {
        length: matrix.columns,
        usedLength: matrix.usedColumns,
        getAt: (column) => matrix.getAt(matrix.rows - 1, column),
      };
    }
  } else {
    const returnArgument = context.evaluateArgument(2);
    const resultMatrix = matrixAccess(returnArgument);
    if (isFormulaError(resultMatrix)) return resultMatrix;
    if (
      (matrix.rows !== 1 && matrix.columns !== 1) ||
      (resultMatrix.rows !== 1 && resultMatrix.columns !== 1)
    )
      return formulaError("NA");
    const kVec = vectorAccess(lookupArgument);
    const rVec = vectorAccess(returnArgument);
    if (isFormulaError(kVec)) return kVec;
    if (isFormulaError(rVec)) return rVec;
    keys = kVec;
    returns = rVec;
  }
  if (keys.length !== returns.length) return formulaError("NA");
  const limit = Math.min(keys.length, keys.usedLength);
  let found = -1;
  for (let i = 0; i < limit; i += 1) {
    const comparison = compareValues(keys.getAt(i), lookupValue);
    if (isFormulaError(comparison)) return comparison;
    if (comparison <= 0) found = i;
    else break;
  }
  return found < 0 ? formulaError("NA") : returns.getAt(found);
}

function coordinate(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  part: "row" | "column",
): FormulaValue {
  if (context.argumentCount === 0)
    return context.address ? context.address[part] + 1 : formulaError("VALUE");
  const argument = context.evaluateArgument(0);
  if (argument.kind === "areas") return formulaError("VALUE");
  const address = argument.kind === "range" ? argument.bounds?.start : argument.address;
  return address ? address[part] + 1 : formulaError("VALUE");
}

function address(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const row = finiteNumber(scalar(context.evaluateArgument(0)));
  const column = finiteNumber(scalar(context.evaluateArgument(1)));
  const abs = context.argumentCount >= 3 ? finiteNumber(scalar(context.evaluateArgument(2))) : 1;
  const a1 = context.argumentCount >= 4 ? scalar(context.evaluateArgument(3)) : true;
  const sheet = context.argumentCount === 5 ? scalar(context.evaluateArgument(4)) : null;
  if (isFormulaError(row)) return row;
  if (isFormulaError(column)) return column;
  if (isFormulaError(abs)) return abs;
  if (isFormulaError(a1) || (typeof a1 !== "boolean" && typeof a1 !== "number"))
    return formulaError("VALUE");
  if (isFormulaError(sheet) || (sheet !== null && typeof sheet !== "string"))
    return formulaError("VALUE");
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 1 ||
    column < 1 ||
    ![1, 2, 3, 4].includes(abs)
  )
    return formulaError("VALUE");
  const useA1 = typeof a1 === "boolean" ? a1 : a1 !== 0;
  let letters = "";
  for (let index = column; index; index = Math.floor((index - 1) / 26))
    letters = String.fromCharCode(65 + ((index - 1) % 26)) + letters;
  const reference = useA1
    ? `${abs === 1 || abs === 3 ? "$" : ""}${letters}${abs === 1 || abs === 2 ? "$" : ""}${row}`
    : `${abs === 1 || abs === 2 ? "R" + row : "R[" + row + "]"}${abs === 1 || abs === 3 ? "C" + column : "C[" + column + "]"}`;
  return sheet === null
    ? reference
    : `${sheet.includes(" ") ? `'${sheet.replaceAll("'", "''")}'` : sheet}!${reference}`;
}

function vertical(
  context: Parameters<FormulaFunctionDefinition["evaluate"]>[0],
  direction: "VLOOKUP" | "HLOOKUP",
): FormulaValue {
  const lookup = scalar(context.evaluateArgument(0));
  const tableArg = context.evaluateArgument(1);
  const index = finiteNumber(scalar(context.evaluateArgument(2)));
  const approximate = context.argumentCount === 4 ? scalar(context.evaluateArgument(3)) : true;
  if (isFormulaError(lookup)) return lookup;
  const matrix = matrixAccess(tableArg);
  if (isFormulaError(matrix)) return matrix;
  if (isFormulaError(index)) return index;
  const approximateMatch =
    typeof approximate === "boolean"
      ? approximate
      : typeof approximate === "number"
        ? approximate !== 0
        : null;
  if (approximateMatch === null || !Number.isInteger(index)) return formulaError("VALUE");
  const max = direction === "VLOOKUP" ? matrix.columns : matrix.rows;
  if (index < 1 || index > max) return formulaError("REF");

  let found: number | ReturnType<typeof formulaError>;
  if (!approximateMatch && tableArg.kind === "range" && tableArg.getExactLookupIndex) {
    const hashIndex = tableArg.getExactLookupIndex(
      direction === "VLOOKUP" ? "column" : "row",
      false,
    );
    if (hashIndex) {
      found = lookupWithHashIndex(lookup, hashIndex, false);
    } else {
      const candidates: VectorAccess =
        direction === "VLOOKUP"
          ? { length: matrix.rows, usedLength: matrix.usedRows, getAt: (r) => matrix.getAt(r, 0) }
          : {
              length: matrix.columns,
              usedLength: matrix.usedColumns,
              getAt: (c) => matrix.getAt(0, c),
            };
      found = exactIndex(lookup, candidates);
    }
  } else {
    const candidates: VectorAccess =
      direction === "VLOOKUP"
        ? { length: matrix.rows, usedLength: matrix.usedRows, getAt: (r) => matrix.getAt(r, 0) }
        : {
            length: matrix.columns,
            usedLength: matrix.usedColumns,
            getAt: (c) => matrix.getAt(0, c),
          };
    found = approximateMatch
      ? approximateIndex(lookup, candidates)
      : exactIndex(lookup, candidates);
  }

  if (isFormulaError(found)) return found;
  return direction === "VLOOKUP" ? matrix.getAt(found, index - 1) : matrix.getAt(index - 1, found);
}

function xlookup(context: Parameters<FormulaFunctionDefinition["evaluate"]>[0]): FormulaValue {
  const lookup = scalar(context.evaluateArgument(0));
  const keysArg = context.evaluateArgument(1);
  const returnsArg = context.evaluateArgument(2);
  if (isFormulaError(lookup)) return lookup;
  const keys = vectorAccess(keysArg);
  const returns = vectorAccess(returnsArg);
  if (isFormulaError(keys)) return keys;
  if (isFormulaError(returns)) return returns;
  if (keys.length !== returns.length) return formulaError("VALUE");
  const ifMissing =
    context.argumentCount >= 4 ? scalar(context.evaluateArgument(3)) : formulaError("NA");
  const mode = context.argumentCount >= 5 ? finiteNumber(scalar(context.evaluateArgument(4))) : 0;
  const search = context.argumentCount >= 6 ? finiteNumber(scalar(context.evaluateArgument(5))) : 1;
  if (
    isFormulaError(mode) ||
    isFormulaError(search) ||
    ![0, -1, 1, 2].includes(mode) ||
    ![1, -1, 2, -2].includes(search)
  )
    return formulaError("VALUE");

  let found: number | ReturnType<typeof formulaError>;
  if (
    mode === 0 &&
    (search === 1 || search === -1) &&
    keysArg.kind === "range" &&
    keysArg.bounds &&
    (keysArg.bounds.start.row === keysArg.bounds.end.row ||
      keysArg.bounds.start.column === keysArg.bounds.end.column) &&
    keysArg.getExactLookupIndex
  ) {
    const direction = keysArg.bounds.start.row === keysArg.bounds.end.row ? "row" : "column";
    const hashIndex = keysArg.getExactLookupIndex(direction, search === -1);
    if (hashIndex) {
      found = lookupWithHashIndex(lookup, hashIndex, search === -1);
    } else {
      found = linearLookup(lookup, keys, mode, search === -1);
    }
  } else {
    found =
      search === 2 || search === -2
        ? binaryLookup(lookup, keys, mode, search === -2)
        : linearLookup(lookup, keys, mode, search === -1);
  }
  return isFormulaError(found) ? ifMissing : returns.getAt(found);
}

function linearLookup(
  lookup: FormulaValue,
  vector: VectorAccess,
  mode: number,
  reverse: boolean,
): number | ReturnType<typeof formulaError> {
  if (mode === 0 || mode === 2) return exactIndex(lookup, vector, mode === 2, reverse);
  const limit = Math.min(vector.length, vector.usedLength);
  let closest = -1;
  for (let offset = 0; offset < limit; offset += 1) {
    const index = reverse ? limit - 1 - offset : offset;
    const comparison = compareValues(vector.getAt(index), lookup);
    if (isFormulaError(comparison)) return comparison;
    if (comparison === 0) return index;
    if ((mode === -1 && comparison <= 0) || (mode === 1 && comparison >= 0)) closest = index;
  }
  return closest < 0 ? formulaError("NA") : closest;
}

function binaryLookup(
  lookup: FormulaValue,
  vector: VectorAccess,
  mode: number,
  descending: boolean,
): number | ReturnType<typeof formulaError> {
  let low = 0,
    high = vector.length - 1,
    closest = -1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const comparison = compareValues(vector.getAt(middle), lookup);
    if (isFormulaError(comparison)) return comparison;
    if (comparison === 0) return middle;
    if ((mode === -1 && comparison < 0) || (mode === 1 && comparison > 0)) closest = middle;
    const ordered = descending ? -comparison : comparison;
    if (ordered < 0) low = middle + 1;
    else high = middle - 1;
  }
  return closest < 0 ? formulaError("NA") : closest;
}
