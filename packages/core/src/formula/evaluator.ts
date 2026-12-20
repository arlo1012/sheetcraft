import { isCellInRange } from "../coordinates.js";
import { DEFAULT_WORKBOOK_CALCULATION_SETTINGS } from "../calculation.js";
import { isSimulationTableRoot, parseSimulationTableFormula } from "../data-table-formula.js";
import { createSheetRowFilter } from "../filter-values.js";
import { doMergedCellRangesIntersect } from "../merged-cells.js";
import { isSheetAddressInBounds, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../sheet-limits.js";
import { resolveTableReferenceBounds } from "../table-references.js";
import { cloneWorkbookTheme, DEFAULT_WORKBOOK_THEME } from "../workbook-theme.js";
import {
  setCellContent,
  type CellAddress,
  type CellRange,
  type DefinedName,
  type Sheet,
  type Workbook,
} from "../workbook.js";
import type { ExcelDateParts, ExcelDateSystem } from "./date-system.js";
import {
  createFunctionContext,
  evaluateFormulaRuntime,
  evaluateFormulaRuntimeAst,
} from "./evaluate.js";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  normalizeFormulaFunctionName,
  type FormulaRangeLookupIndex,
} from "./functions.js";
import { buildRangeLookupIndex } from "./functions/lookup.js";
import { calculateIterativeComponents } from "./iterative-calculation.js";
import { getFormulaAst, parseFormula } from "./parser.js";
import { formulaArray, isFormulaArray, scalarize } from "./runtime.js";
import type { ResolvedReferenceArgument } from "./functions/contracts.js";
import {
  createFormulaError,
  isFormulaError,
  type CellContent,
  type FormulaArray,
  type FormulaAst,
  type FormulaError,
  type FormulaEvaluationResolver,
  type FormulaExpression,
  type FormulaRangeBounds,
  type FormulaRuntimeValue,
  type FormulaValue,
  type StructuredFormulaReference,
} from "./types.js";

export type SpillRegionInfo = Readonly<{
  root: CellAddress;
  range: CellRange;
  status: "spilled" | "spill-error";
  reason?: "blocked" | "merge" | "edge";
  blockers?: readonly CellAddress[];
}>;

/** Evaluates a cell against the current sparse sheet state. */
export type SheetEvaluator = {
  readonly sheet?: Sheet;
  /** Calendar used when interpreting numeric dates from this workbook. */
  readonly dateSystem?: ExcelDateSystem;
  getComputedValue: (address: CellAddress) => FormulaValue;
  /** Evaluates a formula in the context of an address without persisting a cell. */
  evaluateFormula?: (source: string, address: CellAddress) => FormulaValue;
  getSpillProjections?: () => Iterable<{
    address: CellAddress;
    root: CellAddress;
    value: FormulaValue;
  }>;
  getSpillRegion?: (address: CellAddress) => SpillRegionInfo | undefined;
  getRuntimeValue?: (address: CellAddress) => FormulaRuntimeValue;
  /** Gets another sheet's view over this workbook calculation cycle. */
  forSheet?: (sheetId: string) => SheetEvaluator;
};

export type FormulaDependencyRange = Readonly<{
  sheetId: string;
  start: CellAddress;
  end: CellAddress;
}>;

export type WorkbookEvaluatorOptions = Readonly<{
  getCachedFormulaValue?: (
    sheetId: string,
    address: CellAddress,
    source: string,
  ) => FormulaRuntimeValue | undefined;
  /** Supplies the prior converged/capped value for an iterative SCC cell across recalculations. */
  getPriorIterativeValue?: (
    sheetId: string,
    address: CellAddress,
    source: string,
  ) => FormulaValue | undefined;
  /** Supplies one deterministic clock for volatile date functions in this calculation cycle. */
  now?: () => ExcelDateParts;
  /** Internal shared guard for shadow-evaluated What-If Data Table formulas. */
  simulationTableComputing?: Set<string>;
  /** Session-owned negative index. Invalidated on structural and potential spill edits. */
  spillFreeSheets?: Set<string>;
  /** Sheets whose row visibility has been consulted, including before the first filter. */
  filterReadSheets?: Set<string>;
  /** A traversal was cut short, even if IFERROR later hides the circular reference. */
  onCircularReference?: () => void;
  /** Reports resolved dependencies and volatile status for incremental calculation sessions. */
  onFormulaEvaluated?: (entry: {
    sheetId: string;
    address: CellAddress;
    source: string;
    value: FormulaRuntimeValue;
    dependencies: ReadonlyArray<{ sheetId: string; address: CellAddress }>;
    ranges: ReadonlyArray<FormulaDependencyRange>;
    volatile: boolean;
    /** The formula can read outside the explicitly referenced ranges. */
    implicitDependencies?: boolean;
    spillTargets: ReadonlyArray<CellAddress>;
    iterative?: boolean;
  }) => void;
}>;

type SparseRangeIndex = { rows: number[]; byRow: Map<number, CellAddress[]> };

const volatileAstCache = new WeakMap<FormulaAst, boolean>();

function isVolatileAst(ast: FormulaAst): boolean {
  const cached = volatileAstCache.get(ast);
  if (cached !== undefined) return cached;
  let volatile = false;
  const stack: FormulaExpression[] = [ast.expression];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind === "function") {
      if (DEFAULT_FORMULA_FUNCTION_REGISTRY.get(node.name)?.metadata.volatile) {
        volatile = true;
        break;
      }
      for (const arg of node.args) stack.push(arg);
    } else if (node.kind === "call") {
      stack.push(node.callee, ...node.args);
    } else if (node.kind === "union") {
      stack.push(...node.areas);
    } else if (node.kind === "unary") {
      stack.push(node.operand);
    } else if (node.kind === "binary") {
      stack.push(node.left, node.right);
    } else if (node.kind === "array") {
      for (const row of node.rows) for (const item of row) stack.push(item);
    }
  }
  volatileAstCache.set(ast, volatile);
  return volatile;
}

const SPILL_LAMBDA_FUNCTIONS = new Set([
  "LET",
  "REDUCE",
  "MAP",
  "SCAN",
  "BYROW",
  "BYCOL",
  "MAKEARRAY",
]);

function normalizeLexicalIdentifierName(name: string): string {
  return name.replace(/^_XLPM\./i, "").toUpperCase();
}

function isValidLexicalIdentifierExpression(expression: FormulaExpression): string | null {
  if (expression.kind !== "identifier") return null;
  const stripped = expression.name.replace(/^_XLPM\./i, "");
  if (!stripped || /^R\d+C\d+$/i.test(stripped)) return null;
  return stripped.toUpperCase();
}

function canSpill(expression: FormulaExpression): boolean {
  const pending = [expression];
  while (pending.length) {
    const next = pending.pop()!;
    if (
      next.kind === "array" ||
      next.kind === "range" ||
      next.kind === "axis-range" ||
      next.kind === "structured-reference" ||
      next.kind === "spill" ||
      next.kind === "identifier" ||
      next.kind === "call"
    )
      return true;
    if (next.kind === "function") {
      const name = normalizeFormulaFunctionName(next.name);
      if (["IF", "IFERROR", "IFNA", "IFS", "SWITCH", "CHOOSE", "INDEX"].includes(name))
        pending.push(...next.args);
      else if (
        name === "OFFSET" ||
        name === "INDIRECT" ||
        SPILL_LAMBDA_FUNCTIONS.has(name) ||
        DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name)?.metadata.arrayResult
      )
        return true;
    } else if (next.kind === "unary") {
      if (next.operator !== "@") pending.push(next.operand);
    } else if (next.kind === "binary") pending.push(next.left, next.right);
  }
  return false;
}

export type R1C1ParseResult = {
  sheetName?: string;
  start: CellAddress;
  end: CellAddress;
};

function parseR1C1Axis(
  token: string,
  prefix: "R" | "C",
  base: number,
  maximum: number,
): number | null {
  const pattern =
    prefix === "R" ? /^R(?:\[([+-]?\d+)\]|([1-9]\d*))?$/i : /^C(?:\[([+-]?\d+)\]|([1-9]\d*))?$/i;
  const match = pattern.exec(token);
  if (!match) return null;
  let value: number;
  if (match[1] !== undefined) {
    value = base + Number(match[1]);
  } else if (match[2] !== undefined) {
    value = Number(match[2]) - 1;
  } else {
    value = base;
  }
  return Number.isInteger(value) && value >= 0 && value < maximum ? value : null;
}

function parseR1C1Cell(token: string, baseAddress: CellAddress): CellAddress | null {
  const match = /^(R(?:\[[+-]?\d+\]|[1-9]\d*)?)(C(?:\[[+-]?\d+\]|[1-9]\d*)?)$/i.exec(token);
  if (!match) return null;
  const row = parseR1C1Axis(match[1]!, "R", baseAddress.row, MAX_SHEET_ROWS);
  const column = parseR1C1Axis(match[2]!, "C", baseAddress.column, MAX_SHEET_COLUMNS);
  return row !== null && column !== null ? { row, column } : null;
}

export function parseR1C1Reference(
  refText: string,
  baseAddress: CellAddress,
): R1C1ParseResult | null {
  const trimmed = refText.trim();
  if (!trimmed) return null;
  let sheetName: string | undefined;
  let body = trimmed;
  const bang = trimmed.lastIndexOf("!");
  if (bang >= 0) {
    const rawSheet = trimmed.slice(0, bang);
    if (!rawSheet) return null;
    if (rawSheet.startsWith("'")) {
      if (rawSheet.length < 2 || !rawSheet.endsWith("'")) return null;
      let offset = 1;
      let unquoted = "";
      while (offset < rawSheet.length - 1) {
        const ch = rawSheet[offset]!;
        if (ch === "'") {
          if (rawSheet[offset + 1] !== "'") return null;
          unquoted += "'";
          offset += 2;
        } else {
          unquoted += ch;
          offset += 1;
        }
      }
      if (!unquoted || unquoted.includes(":")) return null;
      sheetName = unquoted;
    } else {
      if (!/^[\p{L}\p{N}_.]+$/u.test(rawSheet)) return null;
      sheetName = rawSheet;
    }
    body = trimmed.slice(bang + 1).trim();
  }
  if (!body) return null;
  const parts = body.split(":");
  if (parts.length > 2) return null;
  if (parts.length === 1) {
    const single = parts[0]!.trim();
    const cell = parseR1C1Cell(single, baseAddress);
    if (cell) return { ...(sheetName ? { sheetName } : {}), start: cell, end: cell };
    const row = parseR1C1Axis(single, "R", baseAddress.row, MAX_SHEET_ROWS);
    if (row !== null) {
      return {
        ...(sheetName ? { sheetName } : {}),
        start: { row, column: 0 },
        end: { row, column: MAX_SHEET_COLUMNS - 1 },
      };
    }
    const column = parseR1C1Axis(single, "C", baseAddress.column, MAX_SHEET_COLUMNS);
    if (column !== null) {
      return {
        ...(sheetName ? { sheetName } : {}),
        start: { row: 0, column },
        end: { row: MAX_SHEET_ROWS - 1, column },
      };
    }
    return null;
  }
  const left = parts[0]!.trim();
  const right = parts[1]!.trim();
  const leftCell = parseR1C1Cell(left, baseAddress);
  const rightCell = parseR1C1Cell(right, baseAddress);
  if (leftCell && rightCell) {
    return { ...(sheetName ? { sheetName } : {}), start: leftCell, end: rightCell };
  }
  const leftRow = parseR1C1Axis(left, "R", baseAddress.row, MAX_SHEET_ROWS);
  const rightRow = parseR1C1Axis(right, "R", baseAddress.row, MAX_SHEET_ROWS);
  if (leftRow !== null && rightRow !== null) {
    return {
      ...(sheetName ? { sheetName } : {}),
      start: { row: Math.min(leftRow, rightRow), column: 0 },
      end: { row: Math.max(leftRow, rightRow), column: MAX_SHEET_COLUMNS - 1 },
    };
  }
  const leftCol = parseR1C1Axis(left, "C", baseAddress.column, MAX_SHEET_COLUMNS);
  const rightCol = parseR1C1Axis(right, "C", baseAddress.column, MAX_SHEET_COLUMNS);
  if (leftCol !== null && rightCol !== null) {
    return {
      ...(sheetName ? { sheetName } : {}),
      start: { row: 0, column: Math.min(leftCol, rightCol) },
      end: { row: MAX_SHEET_ROWS - 1, column: Math.max(leftCol, rightCol) },
    };
  }
  return null;
}

// Projected cells and What-If table inputs are not fully represented by direct dependencies.
export function needsFullInvalidation(source: string): boolean {
  const ast = getFormulaAst(source);
  return !!ast && (isSimulationTableRoot(ast.expression) || canSpill(ast.expression));
}

// SUMIF and AVERAGEIF size their value range from the criteria, even if the
// last argument only specifies a corner. Equal-sized A1 ranges are explicit.
function mayExtendValueRange(args: readonly FormulaExpression[]): boolean {
  const [criteria, , values] = args;
  if (!criteria || !values || criteria.kind === "reference") return false;
  if (criteria.kind !== "range" || values.kind !== "range") return true;
  const a = criteria.range;
  const b = values.range;
  return (
    Math.abs(a.end.row - a.start.row) > Math.abs(b.end.row - b.start.row) ||
    Math.abs(a.end.column - a.start.column) > Math.abs(b.end.column - b.start.column)
  );
}

function cellKey(address: CellAddress): string {
  return `${address.row}:${address.column}`;
}

function parseCellKey(key: string): CellAddress {
  const separator = key.indexOf(":");
  return {
    row: Number(key.slice(0, separator)),
    column: Number(key.slice(separator + 1)),
  };
}

function localDateParts(date: Date): ExcelDateParts {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
    millisecond: date.getMilliseconds(),
  };
}

function lowerBoundRows(rows: readonly number[], target: number): number {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((rows[middle] ?? 0) < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function upperBoundRows(rows: readonly number[], target: number, startFrom: number): number {
  let low = startFrom;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((rows[middle] ?? 0) <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function lowerBoundCols(row: readonly CellAddress[], target: number): number {
  let low = 0;
  let high = row.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((row[middle]?.column ?? 0) < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function upperBoundCols(row: readonly CellAddress[], target: number, startFrom: number): number {
  let low = startFrom;
  let high = row.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((row[middle]?.column ?? 0) <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function getSparseRangeAddresses(
  sparseIndex: SparseRangeIndex,
  start: CellAddress,
  end: CellAddress,
): CellAddress[] {
  const minRow = Math.min(start.row, end.row);
  const maxRow = Math.max(start.row, end.row);
  const minColumn = Math.min(start.column, end.column);
  const maxColumn = Math.max(start.column, end.column);
  const first = lowerBoundRows(sparseIndex.rows, minRow);
  const last = upperBoundRows(sparseIndex.rows, maxRow, first);
  const addresses: CellAddress[] = [];
  for (let i = first; i < last; i += 1) {
    const rowIndex = sparseIndex.rows[i]!;
    const row = sparseIndex.byRow.get(rowIndex);
    if (!row) continue;
    const firstColumn = lowerBoundCols(row, minColumn);
    const lastColumn = upperBoundCols(row, maxColumn, firstColumn);
    for (let c = firstColumn; c < lastColumn; c += 1) addresses.push(row[c]!);
  }
  return addresses;
}

/**
 * Creates a reusable derived-value evaluator for one current sheet state.
 * It shares DFS memoization across all requested cells and resolves ranges from
 * the sparse address index, never by walking a rectangular area.
 */
export function createSheetEvaluator(sheet: Sheet): SheetEvaluator {
  return createWorkbookEvaluator(
    {
      id: "isolated-sheet-evaluator",
      dateSystem: "1900",
      calculation: { ...DEFAULT_WORKBOOK_CALCULATION_SETTINGS },
      theme: cloneWorkbookTheme(DEFAULT_WORKBOOK_THEME),
      sheets: new Map([[sheet.id, sheet]]),
      activeSheetId: sheet.id,
      definedNames: new Map(),
    },
    sheet.id,
  );
}

/**
 * Evaluates formulas in a workbook, resolving qualified A1 references and
 * workbook/sheet scoped names. The existing sheet evaluator remains available
 * for consumers that own an isolated sheet (such as the canvas adapter).
 */
export function createWorkbookEvaluator(
  workbook: Workbook,
  sheetId: string,
  options?: WorkbookEvaluatorOptions,
): SheetEvaluator {
  if (!workbook.sheets.has(sheetId)) throw new Error(`Sheet ${sheetId} does not exist.`);

  const cycleNow = options?.now?.() ?? localDateParts(new Date());

  const orderedSheets = [...workbook.sheets.values()];
  const sheetIndexById = new Map<string, number>();
  orderedSheets.forEach((sheet, index) => sheetIndexById.set(sheet.id, index + 1));

  const sheetNameIndex = new Map<string, string>();
  for (const sheet of orderedSheets) {
    const lower = sheet.name.toLocaleLowerCase("en-US");
    if (!sheetNameIndex.has(lower)) sheetNameIndex.set(lower, sheet.id);
  }

  const scopedDefinedNames = new Map<string, Map<string, DefinedName>>();
  const workbookDefinedNames = new Map<string, DefinedName>();
  for (const item of workbook.definedNames.values()) {
    const upper = item.name.toUpperCase();
    if (item.scopeSheetId !== undefined) {
      let scoped = scopedDefinedNames.get(item.scopeSheetId);
      if (!scoped) {
        scoped = new Map();
        scopedDefinedNames.set(item.scopeSheetId, scoped);
      }
      if (!scoped.has(upper)) scoped.set(upper, item);
    } else if (!workbookDefinedNames.has(upper)) {
      workbookDefinedNames.set(upper, item);
    }
  }

  type Dependency = { sheetId: string; address: CellAddress };
  type DependencyMap = Map<string, Dependency>;
  type Frame = Dependency & { stage: "prepare" | "select" | "evaluate" };
  const memo = new Map<string, FormulaValue>();
  const arrayResults = new Map<string, FormulaArray>();
  const spills = new Map<string, { root: CellAddress; value: FormulaValue }>();
  const spillTargetsByRoot = new Map<string, CellAddress[]>();
  const spillBoundsByRoot = new Map<string, SpillRegionInfo>();
  const discovering = new Set<string>();
  const visiting = new Set<string>();
  const indexes = new Map<string, SparseRangeIndex>();
  const spillIndexes = new Map<string, SparseRangeIndex>();
  const formulaDependencies = new Map<string, Set<string>>();
  const dependencyReports = new Map<
    string,
    {
      inputs: DependencyMap;
      ranges: FormulaDependencyRange[];
      implicit: boolean;
    }
  >();
  const formulaAddresses = new Map<string, Dependency>();
  const possibleSpillRoots = new Map<string, CellAddress[]>();
  const rangeUsedBoundsCache = new Map<string, FormulaRangeBounds>();
  const lookupIndexes = new Map<string, FormulaRangeLookupIndex>();
  const simulationTableComputing = options?.simulationTableComputing ?? new Set<string>();

  const keyFor = (targetSheetId: string, address: CellAddress) =>
    `${targetSheetId}|${cellKey(address)}`;

  const sheetForName = (name: string | undefined, fallback: string): string | null => {
    if (name === undefined) return fallback;
    if (name === "") return null;
    return sheetNameIndex.get(name.toLocaleLowerCase("en-US")) ?? null;
  };

  const get3DSheetIds = (startSheet: string, endSheet: string): string[] | null => {
    const startId = sheetNameIndex.get(startSheet.toLocaleLowerCase("en-US"));
    const endId = sheetNameIndex.get(endSheet.toLocaleLowerCase("en-US"));
    if (!startId || !endId) return null;
    const startIndex = sheetIndexById.get(startId)! - 1;
    const endIndex = sheetIndexById.get(endId)! - 1;
    const low = Math.min(startIndex, endIndex);
    const high = Math.max(startIndex, endIndex);
    return orderedSheets.slice(low, high + 1).map((sheet) => sheet.id);
  };

  const indexFor = (targetSheetId: string): SparseRangeIndex => {
    const cached = indexes.get(targetSheetId);
    if (cached) return cached;
    const sheet = workbook.sheets.get(targetSheetId);
    if (!sheet) return { rows: [], byRow: new Map() };
    const byRow = new Map<number, CellAddress[]>();
    for (const key of sheet.cells.keys()) {
      const address = parseCellKey(key);
      const row = byRow.get(address.row) ?? [];
      row.push(address);
      byRow.set(address.row, row);
    }
    for (const row of byRow.values()) row.sort((left, right) => left.column - right.column);
    const index = { rows: [...byRow.keys()].sort((left, right) => left - right), byRow };
    indexes.set(targetSheetId, index);
    return index;
  };

  const contentFor = (targetSheetId: string, address: CellAddress): CellContent | undefined =>
    workbook.sheets.get(targetSheetId)?.cells.get(cellKey(address))?.content;

  const spillRootsFor = (targetSheetId: string): CellAddress[] => {
    const existing = possibleSpillRoots.get(targetSheetId);
    if (existing) return existing;
    const roots: CellAddress[] = [];
    if (options?.spillFreeSheets?.has(targetSheetId)) {
      possibleSpillRoots.set(targetSheetId, roots);
      return roots;
    }
    for (const [key, cell] of workbook.sheets.get(targetSheetId)?.cells ?? []) {
      if (cell.content?.kind !== "formula") continue;
      const ast = getFormulaAst(cell.content.formula.source);
      if (ast && canSpill(ast.expression)) roots.push(parseCellKey(key));
    }
    roots.sort((a, b) => a.row - b.row || a.column - b.column);
    if (!roots.length) options?.spillFreeSheets?.add(targetSheetId);
    possibleSpillRoots.set(targetSheetId, roots);
    return roots;
  };

  const addressesForRange = (
    targetSheetId: string,
    start: CellAddress,
    end: CellAddress,
  ): CellAddress[] => {
    const addresses = getSparseRangeAddresses(indexFor(targetSheetId), start, end);
    const projected = spillIndexes.get(targetSheetId);
    if (!projected) return addresses;
    const keys = new Set(addresses.map(cellKey));
    for (const address of getSparseRangeAddresses(projected, start, end)) {
      if (!keys.has(cellKey(address))) addresses.push(address);
    }
    return addresses.sort((a, b) => a.row - b.row || a.column - b.column);
  };

  const memoizedValue = (key: string): FormulaValue => {
    // A completed formula can return null when it references a blank cell.
    const cached = memo.get(key);
    return cached === undefined ? createFormulaError("CYCLE") : cached;
  };

  const cellValue = (
    targetSheetId: string,
    address: CellAddress,
    content: CellContent | undefined,
  ): FormulaValue => {
    if (!content) {
      if (!workbook.sheets.has(targetSheetId)) return createFormulaError("REF");
      const key = keyFor(targetSheetId, address);
      const spill = spills.get(key);
      if (spill) return spill.value;
      discoverSpillAt(targetSheetId, address);
      return spills.get(key)?.value ?? null;
    }
    if (content.kind === "literal") return content.value;
    if (content.kind === "error") return createFormulaError(content.error.code);
    if (content.kind === "image") return createFormulaError("VALUE");
    return memoizedValue(keyFor(targetSheetId, address));
  };

  const valueFor = (targetSheetId: string, address: CellAddress): FormulaValue =>
    isSheetAddressInBounds(address)
      ? cellValue(targetSheetId, address, contentFor(targetSheetId, address))
      : createFormulaError("REF");

  const registerSpill = (
    targetSheetId: string,
    root: CellAddress,
    value: FormulaRuntimeValue,
  ): FormulaValue => {
    const rootKey = keyFor(targetSheetId, root);
    if (!isFormulaArray(value)) {
      spillBoundsByRoot.delete(rootKey);
      return scalarize(value);
    }
    const rows = value.rows.length;
    const columns = value.rows[0]?.length ?? 0;
    if (
      !rows ||
      !columns ||
      root.row + rows > MAX_SHEET_ROWS ||
      root.column + columns > MAX_SHEET_COLUMNS
    ) {
      spillBoundsByRoot.set(rootKey, {
        root: { row: root.row, column: root.column },
        range: {
          start: { row: root.row, column: root.column },
          end: {
            row: Math.max(root.row, Math.min(MAX_SHEET_ROWS - 1, root.row + rows - 1)),
            column: Math.max(
              root.column,
              Math.min(MAX_SHEET_COLUMNS - 1, root.column + columns - 1),
            ),
          },
        },
        status: "spill-error",
        reason: "edge",
      });
      return createFormulaError("SPILL");
    }
    const sheet = workbook.sheets.get(targetSheetId)!;
    const range: CellRange = {
      start: { row: root.row, column: root.column },
      end: { row: root.row + rows - 1, column: root.column + columns - 1 },
    };
    const blockerMap = new Map<string, CellAddress>();
    let hasMerge = false;
    for (const merge of sheet.mergedCells) {
      if (!doMergedCellRangesIntersect(merge, range)) continue;
      hasMerge = true;
      const minRow = Math.max(Math.min(merge.start.row, merge.end.row), range.start.row);
      const maxRow = Math.min(Math.max(merge.start.row, merge.end.row), range.end.row);
      const minCol = Math.max(Math.min(merge.start.column, merge.end.column), range.start.column);
      const maxCol = Math.min(Math.max(merge.start.column, merge.end.column), range.end.column);
      for (let r = minRow; r <= maxRow; r += 1) {
        for (let c = minCol; c <= maxCol; c += 1) {
          const addr = { row: r, column: c };
          blockerMap.set(cellKey(addr), addr);
          if (blockerMap.size >= 100_000) break;
        }
        if (blockerMap.size >= 100_000) break;
      }
    }
    let hasBlocked = false;
    for (const address of getSparseRangeAddresses(
      indexFor(targetSheetId),
      range.start,
      range.end,
    )) {
      if (address.row === root.row && address.column === root.column) continue;
      if (contentFor(targetSheetId, address)) {
        hasBlocked = true;
        blockerMap.set(cellKey(address), address);
      }
    }
    const existingProjected = spillIndexes.get(targetSheetId);
    if (existingProjected) {
      for (const address of getSparseRangeAddresses(existingProjected, range.start, range.end)) {
        if (address.row === root.row && address.column === root.column) continue;
        if (spills.has(keyFor(targetSheetId, address))) {
          hasBlocked = true;
          blockerMap.set(cellKey(address), address);
        }
      }
    }
    if (hasMerge || hasBlocked) {
      const blockers = [...blockerMap.values()].sort(
        (left, right) => left.row - right.row || left.column - right.column,
      );
      spillBoundsByRoot.set(rootKey, {
        root: { row: root.row, column: root.column },
        range,
        status: "spill-error",
        reason: hasMerge ? "merge" : "blocked",
        blockers,
      });
      return createFormulaError("SPILL");
    }
    const inputs = dependencyReports.get(rootKey)?.inputs;
    if (inputs) {
      for (const dependency of inputs.values()) {
        if (
          dependency.sheetId === targetSheetId &&
          (dependency.address.row !== root.row || dependency.address.column !== root.column) &&
          isCellInRange(dependency.address, range)
        ) {
          spillBoundsByRoot.delete(rootKey);
          return createFormulaError("CYCLE");
        }
      }
    }
    arrayResults.set(rootKey, value);
    spillBoundsByRoot.set(rootKey, {
      root: { row: root.row, column: root.column },
      range,
      status: "spilled",
    });
    let projected = spillIndexes.get(targetSheetId);
    if (!projected) {
      projected = { rows: [], byRow: new Map() };
      spillIndexes.set(targetSheetId, projected);
    }
    const spillTargets: CellAddress[] = [];
    for (let row = 0; row < rows; row += 1)
      for (let column = 0; column < columns; column += 1) {
        if (row === 0 && column === 0) continue;
        const address = { row: root.row + row, column: root.column + column };
        spillTargets.push(address);
        spills.set(keyFor(targetSheetId, address), { root, value: value.rows[row]![column]! });
        let projectedRow = projected.byRow.get(address.row);
        if (!projectedRow) {
          projectedRow = [];
          projected.byRow.set(address.row, projectedRow);
          projected.rows.push(address.row);
        }
        projectedRow.push(address);
      }
    projected.rows.sort((a, b) => a - b);
    for (let row = root.row; row < root.row + rows; row++)
      projected.byRow.get(row)?.sort((a, b) => a.column - b.column);
    if (spillTargets.length) {
      if (options?.onFormulaEvaluated) spillTargetsByRoot.set(rootKey, spillTargets);
      rangeUsedBoundsCache.clear();
    }
    return scalarize(value);
  };

  const discoverSpillAt = (targetSheetId: string, address: CellAddress): void => {
    const marker = keyFor(targetSheetId, address);
    if (discovering.has(marker)) return;
    discovering.add(marker);
    for (const root of spillRootsFor(targetSheetId)) {
      const rootKey = keyFor(targetSheetId, root);
      if (
        root.row <= address.row &&
        root.column <= address.column &&
        !memo.has(rootKey) &&
        !visiting.has(rootKey)
      )
        resolve(targetSheetId, root);
    }
    discovering.delete(marker);
  };

  const nameReference = (name: string, fromSheetId: string) => {
    const upper = name.toUpperCase();
    const defined =
      scopedDefinedNames.get(fromSheetId)?.get(upper) ?? workbookDefinedNames.get(upper);
    if (!defined) return null;
    const targetSheet = workbook.sheets.get(defined.reference.sheetId);
    return targetSheet
      ? { start: defined.reference.start, end: defined.reference.end, sheetId: targetSheet.id }
      : null;
  };

  const getRangeUsedBounds = (
    fromSheetId: string,
    bounds: FormulaRangeBounds & { sheetName?: string },
  ): FormulaRangeBounds | undefined => {
    const targetSheetId = sheetForName(bounds.sheetName, fromSheetId);
    if (!targetSheetId) return undefined;
    const minRow = Math.min(bounds.start.row, bounds.end.row);
    const maxRow = Math.max(bounds.start.row, bounds.end.row);
    const minCol = Math.min(bounds.start.column, bounds.end.column);
    const maxCol = Math.max(bounds.start.column, bounds.end.column);
    const cacheKey = `${targetSheetId}|${minRow}:${minCol}:${maxRow}:${maxCol}`;
    const cached = rangeUsedBoundsCache.get(cacheKey);
    if (cached) return cached;

    discoverSpillAt(targetSheetId, { row: maxRow, column: maxCol });

    let usedMinRow = Infinity;
    let usedMaxRow = -1;
    let usedMinCol = Infinity;
    let usedMaxCol = -1;

    const scan = (sparseIndex: SparseRangeIndex | undefined) => {
      if (!sparseIndex || !sparseIndex.rows.length) return;
      const first = lowerBoundRows(sparseIndex.rows, minRow);
      const last = upperBoundRows(sparseIndex.rows, maxRow, first);
      for (let i = first; i < last; i += 1) {
        const rowIndex = sparseIndex.rows[i]!;
        const row = sparseIndex.byRow.get(rowIndex);
        if (!row) continue;
        const firstCol = lowerBoundCols(row, minCol);
        const lastCol = upperBoundCols(row, maxCol, firstCol);
        if (firstCol >= lastCol) continue;
        if (rowIndex < usedMinRow) usedMinRow = rowIndex;
        if (rowIndex > usedMaxRow) usedMaxRow = rowIndex;
        const rowFirstCol = row[firstCol]!.column;
        const rowLastCol = row[lastCol - 1]!.column;
        if (rowFirstCol < usedMinCol) usedMinCol = rowFirstCol;
        if (rowLastCol > usedMaxCol) usedMaxCol = rowLastCol;
      }
    };

    scan(indexFor(targetSheetId));
    scan(spillIndexes.get(targetSheetId));

    const result: FormulaRangeBounds =
      usedMaxRow < minRow
        ? {
            start: { row: minRow, column: minCol },
            end: { row: minRow - 1, column: minCol - 1 },
          }
        : {
            start: { row: usedMinRow, column: usedMinCol },
            end: { row: usedMaxRow, column: usedMaxCol },
          };
    rangeUsedBoundsCache.set(cacheKey, result);
    return result;
  };

  const getRangeLookupIndex = (
    fromSheetId: string,
    bounds: FormulaRangeBounds & { sheetName?: string },
    direction: "column" | "row",
    reverse: boolean,
  ): FormulaRangeLookupIndex | undefined => {
    const targetSheetId = sheetForName(bounds.sheetName, fromSheetId);
    if (!targetSheetId) return undefined;
    const minRow = Math.min(bounds.start.row, bounds.end.row);
    const maxRow = Math.max(bounds.start.row, bounds.end.row);
    const minCol = Math.min(bounds.start.column, bounds.end.column);
    const maxCol = Math.max(bounds.start.column, bounds.end.column);
    const cacheKey = `${targetSheetId}|${minRow}:${minCol}:${maxRow}:${maxCol}|${direction}|${reverse ? 1 : 0}`;
    const cached = lookupIndexes.get(cacheKey);
    if (cached) return cached;

    const used = getRangeUsedBounds(fromSheetId, bounds);
    const totalLength = direction === "column" ? maxRow - minRow + 1 : maxCol - minCol + 1;
    const usedLength = used
      ? direction === "column"
        ? Math.min(totalLength, Math.max(0, used.end.row - minRow + 1))
        : Math.min(totalLength, Math.max(0, used.end.column - minCol + 1))
      : totalLength;

    const built = buildRangeLookupIndex(
      totalLength,
      usedLength,
      direction === "column"
        ? (offset) => valueFor(targetSheetId, { row: minRow + offset, column: minCol })
        : (offset) => valueFor(targetSheetId, { row: minRow, column: minCol + offset }),
      reverse,
    );
    lookupIndexes.set(cacheKey, built);
    return built;
  };

  const resolveRange = (
    fromSheetId: string,
    start: CellAddress & { sheetName?: string },
    end: CellAddress,
    read = valueFor,
  ) => {
    const targetSheetId = sheetForName(start.sheetName, fromSheetId);
    if (!targetSheetId) return [createFormulaError("REF")];
    discoverSpillAt(targetSheetId, {
      row: Math.max(start.row, end.row),
      column: Math.max(start.column, end.column),
    });
    return addressesForRange(targetSheetId, start, end).map((address) =>
      read(targetSheetId, address),
    );
  };

  const resolveRangeEntries = (
    fromSheetId: string,
    start: CellAddress & { sheetName?: string },
    end: CellAddress,
    read = valueFor,
  ) => {
    const targetSheetId = sheetForName(start.sheetName, fromSheetId);
    if (!targetSheetId) return [];
    const targetSheet = workbook.sheets.get(targetSheetId);
    if (!targetSheet) return [];
    options?.filterReadSheets?.add(targetSheetId);
    discoverSpillAt(targetSheetId, {
      row: Math.max(start.row, end.row),
      column: Math.max(start.column, end.column),
    });
    const addresses = addressesForRange(targetSheetId, start, end);
    const filtered = createSheetRowFilter(
      targetSheet,
      (target) => read(targetSheetId, target),
      addresses.length > 1 ? "scan" : "single",
    );
    return addresses.map((address) => {
      const content = contentFor(targetSheetId, address);
      return {
        address,
        value: read(targetSheetId, address),
        hidden: targetSheet.hiddenRows?.has(address.row) ?? false,
        filtered: filtered(address.row),
        nestedSubtotal:
          content?.kind === "formula" &&
          /^\s*=\s*(?:_xlfn\.)?(?:SUBTOTAL|AGGREGATE)\s*\(/i.test(content.formula.source),
      };
    });
  };

  const tableReferenceBounds = (
    fromSheetId: string,
    reference: StructuredFormulaReference,
    address?: CellAddress,
  ) => resolveTableReferenceBounds(workbook, fromSheetId, reference, address);

  const structuredReferenceResolution = (
    fromSheetId: string,
    reference: StructuredFormulaReference,
    address: CellAddress | undefined,
    read = valueFor,
  ) => {
    const bounds = tableReferenceBounds(fromSheetId, reference, address);
    if (!bounds) return undefined;
    const sheet = workbook.sheets.get(bounds.sheetId);
    if (!sheet) return undefined;
    let cachedValue: FormulaRuntimeValue | undefined;
    let cachedValues: FormulaValue[] | undefined;
    let cachedEntries: ReturnType<typeof resolveRangeEntries> | undefined;
    const scopedBounds = { ...bounds.start, sheetName: sheet.name };
    return {
      get value(): FormulaRuntimeValue {
        if (cachedValue !== undefined) return cachedValue;
        const rows: FormulaValue[][] = [];
        for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
          const rowValues: FormulaValue[] = [];
          for (let column = bounds.start.column; column <= bounds.end.column; column += 1)
            rowValues.push(read(bounds.sheetId, { row, column }));
          rows.push(rowValues);
        }
        cachedValue = formulaArray(rows);
        return cachedValue;
      },
      range: {
        bounds: { start: bounds.start, end: bounds.end, sheetName: sheet.name },
        values: {
          *[Symbol.iterator]() {
            cachedValues ??= resolveRange(fromSheetId, scopedBounds, bounds.end, read);
            yield* cachedValues;
          },
        },
        entries: {
          *[Symbol.iterator]() {
            cachedEntries ??= resolveRangeEntries(fromSheetId, scopedBounds, bounds.end, read);
            yield* cachedEntries;
          },
        },
        getValue: (row: number, column: number) => read(bounds.sheetId, { row, column }),
      },
    };
  };

  const resolverFor = (
    fromSheetId: string,
    read = valueFor,
    onImplicitRead?: () => void,
  ): FormulaEvaluationResolver => {
    const readDynamicCell = (targetSheetId: string, target: CellAddress): FormulaValue => {
      if (read !== valueFor) return read(targetSheetId, target);
      if (!isSheetAddressInBounds(target) || !workbook.sheets.has(targetSheetId)) {
        return createFormulaError("REF");
      }
      const targetKey = keyFor(targetSheetId, target);
      if (visiting.has(targetKey)) {
        options?.onCircularReference?.();
        return createFormulaError("CYCLE");
      }
      return resolve(targetSheetId, target);
    };

    const makeResolvedReference = (
      targetSheetId: string,
      start: CellAddress,
      end: CellAddress,
      readCell = readDynamicCell,
    ): ResolvedReferenceArgument => {
      const targetSheet = workbook.sheets.get(targetSheetId)!;
      const minRow = Math.min(start.row, end.row);
      const maxRow = Math.max(start.row, end.row);
      const minCol = Math.min(start.column, end.column);
      const maxCol = Math.max(start.column, end.column);
      const sheetName = targetSheet.name;
      if (minRow === maxRow && minCol === maxCol) {
        const address = { row: minRow, column: minCol, sheetName };
        let cachedCellValue: FormulaValue | undefined;
        let hasCellValue = false;
        const readSingle = () => {
          if (!hasCellValue) {
            hasCellValue = true;
            cachedCellValue = readCell(targetSheetId, { row: minRow, column: minCol });
          }
          return cachedCellValue!;
        };
        return {
          kind: "scalar",
          get value() {
            return readSingle();
          },
          source: "reference",
          address,
          entries: {
            *[Symbol.iterator]() {
              yield* resolveRangeEntries(
                fromSheetId,
                { row: minRow, column: minCol, sheetName },
                { row: minRow, column: minCol },
                readCell,
              );
            },
          },
          getValue: (row, column) => readCell(targetSheetId, { row, column }),
        };
      }
      const normalizedStart = { row: minRow, column: minCol };
      const normalizedEnd = { row: maxRow, column: maxCol };
      const scopedStart = { ...normalizedStart, sheetName };
      const scopedBounds = { start: normalizedStart, end: normalizedEnd, sheetName };
      let cachedValues: FormulaValue[] | undefined;
      let cachedEntries: ReturnType<typeof resolveRangeEntries> | undefined;
      let cachedUsedBounds: FormulaRangeBounds | undefined;
      let hasUsedBounds = false;
      return {
        kind: "range",
        bounds: scopedBounds,
        values: {
          *[Symbol.iterator]() {
            cachedValues ??= resolveRange(fromSheetId, scopedStart, normalizedEnd, readCell);
            yield* cachedValues;
          },
        },
        entries: {
          *[Symbol.iterator]() {
            cachedEntries ??= resolveRangeEntries(
              fromSheetId,
              scopedStart,
              normalizedEnd,
              readCell,
            );
            yield* cachedEntries;
          },
        },
        get usedBounds() {
          if (!hasUsedBounds) {
            hasUsedBounds = true;
            cachedUsedBounds = getRangeUsedBounds(fromSheetId, scopedBounds);
          }
          return cachedUsedBounds;
        },
        getValue: (row, column) => readCell(targetSheetId, { row, column }),
      };
    };

    return {
      resolveSpill: (target: CellAddress & { sheetName?: string }): FormulaRuntimeValue => {
        const targetSheetId = sheetForName(target.sheetName, fromSheetId);
        if (!targetSheetId) return createFormulaError("REF");
        const value = resolve(targetSheetId, target);
        if (isFormulaError(value)) return value;
        return arrayResults.get(keyFor(targetSheetId, target)) ?? createFormulaError("REF");
      },
      resolveCell: (target: CellAddress & { sheetName?: string }) => {
        const targetSheetId = sheetForName(target.sheetName, fromSheetId);
        return targetSheetId ? read(targetSheetId, target) : createFormulaError("REF");
      },
      resolveRange: (bounds: { start: CellAddress; end: CellAddress; sheetName?: string }) =>
        resolveRange(
          fromSheetId,
          { ...bounds.start, ...(bounds.sheetName ? { sheetName: bounds.sheetName } : {}) },
          bounds.end,
          read,
        ),
      resolveRangeEntries: (bounds: { start: CellAddress; end: CellAddress; sheetName?: string }) =>
        resolveRangeEntries(
          fromSheetId,
          { ...bounds.start, ...(bounds.sheetName ? { sheetName: bounds.sheetName } : {}) },
          bounds.end,
          read,
        ),
      getRangeUsedBounds: (bounds: FormulaRangeBounds & { sheetName?: string }) =>
        getRangeUsedBounds(fromSheetId, bounds),
      ...(read === valueFor
        ? {
            getRangeLookupIndex: (
              bounds: FormulaRangeBounds & { sheetName?: string },
              direction: "column" | "row",
              reverse: boolean,
            ) => getRangeLookupIndex(fromSheetId, bounds, direction, reverse),
          }
        : {}),
      resolveName: (name: string) => {
        const named = nameReference(name, fromSheetId);
        return named
          ? {
              start: named.start,
              end: named.end,
              sheetName: workbook.sheets.get(named.sheetId)?.name,
            }
          : undefined;
      },
      resolveStructuredReference: (reference: StructuredFormulaReference, address?: CellAddress) =>
        structuredReferenceResolution(fromSheetId, reference, address, read),
      getCellFormula: (targetAddress: CellAddress, sheetName?: string) => {
        const targetSheetId = sheetForName(sheetName, fromSheetId);
        if (!targetSheetId || !isSheetAddressInBounds(targetAddress)) return undefined;
        const content = contentFor(targetSheetId, targetAddress);
        return content?.kind === "formula" ? content.formula.source : null;
      },
      getSheetIndex: (sheetName?: string) => {
        const targetSheetId = sheetForName(sheetName, fromSheetId);
        return targetSheetId ? (sheetIndexById.get(targetSheetId) ?? null) : null;
      },
      getSheetCount: () => orderedSheets.length,
      get3DSheetNames: (startSheet: string, endSheet: string) => {
        const ids = get3DSheetIds(startSheet, endSheet);
        return ids ? ids.map((id) => workbook.sheets.get(id)!.name) : null;
      },
      resolveDynamicReference: (
        refText: string,
        a1: boolean,
        baseAddress?: CellAddress,
      ): ResolvedReferenceArgument | FormulaError => {
        onImplicitRead?.();
        if (typeof refText !== "string" || !refText.trim()) return createFormulaError("REF");
        if (!a1) {
          const parsedR1C1 = parseR1C1Reference(refText, baseAddress ?? { row: 0, column: 0 });
          if (!parsedR1C1) return createFormulaError("REF");
          const targetSheetId = sheetForName(parsedR1C1.sheetName, fromSheetId);
          if (!targetSheetId) return createFormulaError("REF");
          return makeResolvedReference(targetSheetId, parsedR1C1.start, parsedR1C1.end);
        }
        const parsed = parseFormula(`=${refText}`);
        if (!parsed.ok) return createFormulaError("REF");
        const expr = parsed.ast.expression;
        if (expr.kind === "reference") {
          if (expr.reference.endSheetName) return createFormulaError("REF");
          const targetSheetId = sheetForName(expr.reference.sheetName, fromSheetId);
          return targetSheetId
            ? makeResolvedReference(targetSheetId, expr.reference, expr.reference)
            : createFormulaError("REF");
        }
        if (expr.kind === "range") {
          if (expr.range.start.endSheetName || expr.range.end.endSheetName) {
            return createFormulaError("REF");
          }
          const targetSheetId = sheetForName(expr.range.start.sheetName, fromSheetId);
          return targetSheetId
            ? makeResolvedReference(targetSheetId, expr.range.start, expr.range.end)
            : createFormulaError("REF");
        }
        if (expr.kind === "axis-range") {
          if (expr.range.endSheetName) return createFormulaError("REF");
          const targetSheetId = sheetForName(expr.range.sheetName, fromSheetId);
          if (!targetSheetId) return createFormulaError("REF");
          const start =
            expr.range.axis === "column"
              ? { row: 0, column: Math.min(expr.range.start, expr.range.end) }
              : { row: Math.min(expr.range.start, expr.range.end), column: 0 };
          const end =
            expr.range.axis === "column"
              ? { row: MAX_SHEET_ROWS - 1, column: Math.max(expr.range.start, expr.range.end) }
              : { row: Math.max(expr.range.start, expr.range.end), column: MAX_SHEET_COLUMNS - 1 };
          return makeResolvedReference(targetSheetId, start, end);
        }
        if (expr.kind === "identifier") {
          const named = nameReference(expr.name, fromSheetId);
          return named
            ? makeResolvedReference(named.sheetId, named.start, named.end)
            : createFormulaError("REF");
        }
        if (expr.kind === "structured-reference") {
          const bounds = tableReferenceBounds(fromSheetId, expr.reference, baseAddress);
          return bounds
            ? makeResolvedReference(bounds.sheetId, bounds.start, bounds.end)
            : createFormulaError("REF");
        }
        if (expr.kind === "spill") {
          if (expr.reference.endSheetName) return createFormulaError("REF");
          const targetSheetId = sheetForName(expr.reference.sheetName, fromSheetId);
          if (!targetSheetId) return createFormulaError("REF");
          const targetKey = keyFor(targetSheetId, expr.reference);
          if (read === valueFor && visiting.has(targetKey)) {
            options?.onCircularReference?.();
            return createFormulaError("CYCLE");
          }
          const val =
            read === valueFor
              ? resolve(targetSheetId, expr.reference)
              : readDynamicCell(targetSheetId, expr.reference);
          if (isFormulaError(val)) return val;
          const arr = arrayResults.get(targetKey);
          if (!arr) return createFormulaError("REF");
          const end = {
            row: expr.reference.row + arr.rows.length - 1,
            column: expr.reference.column + (arr.rows[0]?.length ?? 1) - 1,
          };
          return makeResolvedReference(
            targetSheetId,
            expr.reference,
            end,
            (_sid, addr) =>
              arr.rows[addr.row - expr.reference.row]?.[addr.column - expr.reference.column] ??
              null,
          );
        }
        return createFormulaError("REF");
      },
      resolveOffsetReference: (
        origin: { sheetName?: string; start: CellAddress; end: CellAddress },
        rows: number,
        cols: number,
        height?: number,
        width?: number,
      ): ResolvedReferenceArgument | FormulaError => {
        onImplicitRead?.();
        const targetSheetId = sheetForName(origin.sheetName, fromSheetId);
        if (!targetSheetId) return createFormulaError("REF");
        if (
          !Number.isFinite(rows) ||
          !Number.isFinite(cols) ||
          (height !== undefined && !Number.isFinite(height)) ||
          (width !== undefined && !Number.isFinite(width))
        ) {
          return createFormulaError("VALUE");
        }
        const minRow = Math.min(origin.start.row, origin.end.row);
        const maxRow = Math.max(origin.start.row, origin.end.row);
        const minCol = Math.min(origin.start.column, origin.end.column);
        const maxCol = Math.max(origin.start.column, origin.end.column);
        const h = height === undefined ? maxRow - minRow + 1 : Math.trunc(height);
        const w = width === undefined ? maxCol - minCol + 1 : Math.trunc(width);
        if (h === 0 || w === 0) return createFormulaError("REF");
        const baseRow = minRow + Math.trunc(rows);
        const baseCol = minCol + Math.trunc(cols);
        const startRow = h > 0 ? baseRow : baseRow + h + 1;
        const endRow = h > 0 ? baseRow + h - 1 : baseRow;
        const startCol = w > 0 ? baseCol : baseCol + w + 1;
        const endCol = w > 0 ? baseCol + w - 1 : baseCol;
        if (
          !isSheetAddressInBounds({ row: startRow, column: startCol }) ||
          !isSheetAddressInBounds({ row: endRow, column: endCol })
        ) {
          return createFormulaError("REF");
        }
        return makeResolvedReference(
          targetSheetId,
          { row: startRow, column: startCol },
          { row: endRow, column: endCol },
        );
      },
    };
  };

  // Lazy arguments may reference more cells than a single call can accept.
  function mergeDependencies(target: DependencyMap, source: DependencyMap) {
    for (const [id, input] of source) target.set(id, input);
  }

  function hasUnresolved(inputs: DependencyMap) {
    for (const [id, input] of inputs) {
      if (!memo.has(id) && contentFor(input.sheetId, input.address)?.kind === "formula")
        return true;
    }
    return false;
  }

  const dependenciesFor = (
    { sheetId: fromSheetId, address }: Dependency,
    stage: "prepare" | "select",
    key: string,
    source: string,
  ) => {
    const ast = getFormulaAst(source);
    if (!ast) return { dependencies: [], needsSelection: false };
    let needsSelection = false;
    const collectedRanges: FormulaDependencyRange[] = [];
    let implicit = false;
    const collect = (
      expression: FormulaExpression,
      mode: "prepare" | "select" | "shape",
      initialBoundNames?: ReadonlySet<string>,
    ): DependencyMap => {
      const dependencies: DependencyMap = new Map();
      const add = (sheetId: string, address: CellAddress) => {
        const id = keyFor(sheetId, address);
        dependencies.set(id, { sheetId, address });
        return id;
      };
      const boundNames = new Set(initialBoundNames);
      type Exclusions = { hidden: boolean; nested: boolean };
      const addRange = (
        targetSheetId: string,
        start: CellAddress,
        end: CellAddress,
        exclusions?: Exclusions,
      ) => {
        collectedRanges.push({
          sheetId: targetSheetId,
          start: { row: Math.min(start.row, end.row), column: Math.min(start.column, end.column) },
          end: { row: Math.max(start.row, end.row), column: Math.max(start.column, end.column) },
        });
        const sheet = workbook.sheets.get(targetSheetId)!;
        if (exclusions) options?.filterReadSheets?.add(targetSheetId);
        // Filter thresholds, merged blocks and table filters can consult other rows.
        let pendingFilter = false;
        let filtered: ((row: number) => boolean) | undefined;
        if (exclusions && (sheet.filter || sheet.tables?.some((table) => table.filter))) {
          implicit = true;
          // A range can contain only projections. They still need filter inputs.
          discoverSpillAt(targetSheetId, {
            row: Math.max(start.row, end.row),
            column: Math.max(start.column, end.column),
          });
          filtered = createSheetRowFilter(
            sheet,
            (input) => {
              const content = contentFor(targetSheetId, input);
              if (content?.kind === "formula") {
                const inputKey = add(targetSheetId, input);
                if (!memo.has(inputKey)) {
                  pendingFilter = true;
                  // Accessing a spill later in this scan can resolve an input
                  // before scheduling. The provisional cutoff still needs a retry.
                  if (!visiting.has(inputKey)) needsSelection = true;
                  return null;
                }
              }
              return cellValue(targetSheetId, input, content);
            },
            start.row === end.row ? "single" : "scan",
          );
        }
        const targets = filtered
          ? addressesForRange(targetSheetId, start, end)
          : getSparseRangeAddresses(indexFor(targetSheetId), start, end);
        for (const target of targets) {
          if (exclusions) {
            const targetContent = contentFor(targetSheetId, target);
            if (exclusions.hidden && (sheet.hiddenRows?.has(target.row) ?? false)) continue;
            if (
              exclusions.nested &&
              targetContent?.kind === "formula" &&
              /^\s*=\s*(?:_xlfn\.)?(?:SUBTOTAL|AGGREGATE)\s*\(/i.test(targetContent.formula.source)
            )
              continue;
            // Discover every threshold input before scheduling amounts. A
            // provisionally visible row can contain a filtered-out self-reference.
            if (filtered && (filtered(target.row) || pendingFilter)) continue;
          }
          add(targetSheetId, target);
        }
      };
      const staticRects = (
        expr: FormulaExpression,
      ): Array<{ sheetId: string; start: CellAddress; end: CellAddress }> | null => {
        if (expr.kind === "reference") {
          if (expr.reference.endSheetName) return [];
          const targetSheetId = sheetForName(expr.reference.sheetName, fromSheetId);
          return targetSheetId
            ? [{ sheetId: targetSheetId, start: expr.reference, end: expr.reference }]
            : [];
        }
        if (expr.kind === "range") {
          if (expr.range.start.endSheetName) return [];
          const targetSheetId = sheetForName(expr.range.start.sheetName, fromSheetId);
          if (!targetSheetId) return [];
          return [
            {
              sheetId: targetSheetId,
              start: {
                row: Math.min(expr.range.start.row, expr.range.end.row),
                column: Math.min(expr.range.start.column, expr.range.end.column),
              },
              end: {
                row: Math.max(expr.range.start.row, expr.range.end.row),
                column: Math.max(expr.range.start.column, expr.range.end.column),
              },
            },
          ];
        }
        if (expr.kind === "axis-range") {
          if (expr.range.endSheetName) return [];
          const targetSheetId = sheetForName(expr.range.sheetName, fromSheetId);
          if (!targetSheetId) return [];
          const start =
            expr.range.axis === "column"
              ? { row: 0, column: Math.min(expr.range.start, expr.range.end) }
              : { row: Math.min(expr.range.start, expr.range.end), column: 0 };
          const end =
            expr.range.axis === "column"
              ? {
                  row: MAX_SHEET_ROWS - 1,
                  column: Math.max(expr.range.start, expr.range.end),
                }
              : {
                  row: Math.max(expr.range.start, expr.range.end),
                  column: MAX_SHEET_COLUMNS - 1,
                };
          return [{ sheetId: targetSheetId, start, end }];
        }
        if (expr.kind === "identifier") {
          if (boundNames.has(normalizeLexicalIdentifierName(expr.name))) return null;
          const named = nameReference(expr.name, fromSheetId);
          return named
            ? [
                {
                  sheetId: named.sheetId,
                  start: {
                    row: Math.min(named.start.row, named.end.row),
                    column: Math.min(named.start.column, named.end.column),
                  },
                  end: {
                    row: Math.max(named.start.row, named.end.row),
                    column: Math.max(named.start.column, named.end.column),
                  },
                },
              ]
            : [];
        }
        if (expr.kind === "structured-reference") {
          const bounds = tableReferenceBounds(fromSheetId, expr.reference, address);
          return bounds ? [{ sheetId: bounds.sheetId, start: bounds.start, end: bounds.end }] : [];
        }
        if (expr.kind === "union") {
          const areas: Array<{ sheetId: string; start: CellAddress; end: CellAddress }> = [];
          for (const area of expr.areas) {
            const resolved = staticRects(area);
            if (!resolved) return null;
            areas.push(...resolved);
          }
          return areas;
        }
        if (expr.kind === "binary" && expr.operator === " ") {
          const left = staticRects(expr.left);
          const right = staticRects(expr.right);
          if (!left || !right) return null;
          const intersected: Array<{ sheetId: string; start: CellAddress; end: CellAddress }> = [];
          for (const a of left) {
            for (const b of right) {
              if (a.sheetId !== b.sheetId) continue;
              const startRow = Math.max(a.start.row, b.start.row);
              const endRow = Math.min(a.end.row, b.end.row);
              const startCol = Math.max(a.start.column, b.start.column);
              const endCol = Math.min(a.end.column, b.end.column);
              if (startRow <= endRow && startCol <= endCol) {
                intersected.push({
                  sheetId: a.sheetId,
                  start: { row: startRow, column: startCol },
                  end: { row: endRow, column: endCol },
                });
              }
            }
          }
          return intersected;
        }
        return null;
      };
      const visit = (current: FormulaExpression, exclusions?: Exclusions): void => {
        // A scalar or fixed rectangle has a known shape even if its cells are cyclic.
        if (
          mode === "shape" &&
          current.kind !== "spill" &&
          !(current.kind === "unary" && current.operator !== "@") &&
          current.kind !== "binary" &&
          current.kind !== "call" &&
          !(current.kind === "function" && canSpill(current))
        )
          return;
        if (current.kind === "reference" || current.kind === "spill") {
          if (
            current.kind === "reference" &&
            current.reference.endSheetName &&
            current.reference.sheetName
          ) {
            for (const targetSheetId of get3DSheetIds(
              current.reference.sheetName,
              current.reference.endSheetName,
            ) ?? []) {
              if (exclusions)
                addRange(targetSheetId, current.reference, current.reference, exclusions);
              else add(targetSheetId, current.reference);
            }
            return;
          }
          const targetSheetId = sheetForName(current.reference.sheetName, fromSheetId);
          if (targetSheetId) {
            if (exclusions && current.kind === "reference")
              addRange(targetSheetId, current.reference, current.reference, exclusions);
            else add(targetSheetId, current.reference);
          }
          return;
        }
        if (current.kind === "range") {
          if (current.range.start.endSheetName && current.range.start.sheetName) {
            for (const targetSheetId of get3DSheetIds(
              current.range.start.sheetName,
              current.range.start.endSheetName,
            ) ?? []) {
              addRange(targetSheetId, current.range.start, current.range.end, exclusions);
            }
            return;
          }
          const targetSheetId = sheetForName(current.range.start.sheetName, fromSheetId);
          if (targetSheetId)
            addRange(targetSheetId, current.range.start, current.range.end, exclusions);
          return;
        }
        if (current.kind === "axis-range") {
          const start =
            current.range.axis === "column"
              ? { row: 0, column: Math.min(current.range.start, current.range.end) }
              : { row: Math.min(current.range.start, current.range.end), column: 0 };
          const end =
            current.range.axis === "column"
              ? {
                  row: MAX_SHEET_ROWS - 1,
                  column: Math.max(current.range.start, current.range.end),
                }
              : {
                  row: Math.max(current.range.start, current.range.end),
                  column: MAX_SHEET_COLUMNS - 1,
                };
          if (current.range.endSheetName && current.range.sheetName) {
            for (const targetSheetId of get3DSheetIds(
              current.range.sheetName,
              current.range.endSheetName,
            ) ?? []) {
              addRange(targetSheetId, start, end, exclusions);
            }
            return;
          }
          const targetSheetId = sheetForName(current.range.sheetName, fromSheetId);
          if (targetSheetId) addRange(targetSheetId, start, end, exclusions);
          return;
        }
        if (current.kind === "structured-reference") {
          const bounds = tableReferenceBounds(fromSheetId, current.reference, address);
          if (bounds) addRange(bounds.sheetId, bounds.start, bounds.end, exclusions);
          return;
        }
        if (current.kind === "array") {
          for (const row of current.rows) for (const item of row) visit(item);
          return;
        }
        if (current.kind === "union") {
          for (const area of current.areas) visit(area, exclusions);
          return;
        }
        if (current.kind === "identifier") {
          if (boundNames.has(normalizeLexicalIdentifierName(current.name))) return;
          const named = nameReference(current.name, fromSheetId);
          if (named) addRange(named.sheetId, named.start, named.end, exclusions);
          return;
        }
        if (current.kind === "unary") {
          if (current.operator === "@") {
            const rects = staticRects(current.operand);
            if (rects !== null) {
              if (rects.length === 1) {
                const { sheetId, start, end } = rects[0]!;
                let point: CellAddress | null = null;
                if (start.row === end.row && start.column === end.column) {
                  point = start;
                } else if (start.column === end.column) {
                  if (address.row >= start.row && address.row <= end.row) {
                    point = { row: address.row, column: start.column };
                  }
                } else if (start.row === end.row) {
                  if (address.column >= start.column && address.column <= end.column) {
                    point = { row: start.row, column: address.column };
                  }
                }
                if (point) {
                  if (exclusions) addRange(sheetId, point, point, exclusions);
                  else add(sheetId, point);
                }
              }
              return;
            }
          }
          visit(current.operand, exclusions);
          return;
        }
        if (current.kind === "binary") {
          if (current.operator === " ") {
            const rects = staticRects(current);
            if (rects !== null) {
              for (const rect of rects) addRange(rect.sheetId, rect.start, rect.end, exclusions);
              return;
            }
          }
          visit(current.left, exclusions);
          visit(current.right, exclusions);
          return;
        }
        if (current.kind === "call") {
          visit(current.callee);
          for (const argument of current.args) visit(argument);
          return;
        }
        if (current.kind !== "function") return;
        const name = normalizeFormulaFunctionName(current.name);
        if (name === "LET") {
          if (mode === "shape") {
            mergeDependencies(dependencies, collect(current, "select", boundNames));
            return;
          }
          if (current.args.length >= 3 && current.args.length % 2 === 1) {
            const added: string[] = [];
            for (let i = 0; i < current.args.length - 1; i += 2) {
              visit(current.args[i + 1]!);
              const paramName = isValidLexicalIdentifierExpression(current.args[i]!);
              if (paramName && !boundNames.has(paramName)) {
                boundNames.add(paramName);
                added.push(paramName);
              }
            }
            visit(current.args[current.args.length - 1]!);
            for (const paramName of added) boundNames.delete(paramName);
          } else {
            for (const argument of current.args) visit(argument);
          }
          return;
        }
        if (name === "LAMBDA") {
          if (mode === "shape") {
            mergeDependencies(dependencies, collect(current, "select", boundNames));
            return;
          }
          if (current.args.length >= 1) {
            const added: string[] = [];
            for (let i = 0; i < current.args.length - 1; i += 1) {
              const paramName = isValidLexicalIdentifierExpression(current.args[i]!);
              if (paramName && !boundNames.has(paramName)) {
                boundNames.add(paramName);
                added.push(paramName);
              }
            }
            visit(current.args[current.args.length - 1]!);
            for (const paramName of added) boundNames.delete(paramName);
          }
          return;
        }
        if (name === "ISOMITTED") {
          return;
        }
        if ((name === "SUMIF" || name === "AVERAGEIF") && mayExtendValueRange(current.args)) {
          implicit = true;
          for (const argument of current.args) visit(argument);
          if (mode === "prepare") {
            needsSelection = true;
            return;
          }
          if (hasUnresolved(dependencies)) return;
          // The criteria can select formulas outside the written value range.
          // Discover only actual reads, so unmatched rows cannot create cycles.
          const resolver = resolverFor(
            fromSheetId,
            (sheetId, address) => {
              const value = valueFor(sheetId, address);
              if (!isFormulaError(value) || value.code !== "CYCLE") return value;
              if (
                contentFor(sheetId, address)?.kind !== "formula" ||
                memo.has(keyFor(sheetId, address))
              )
                return value;
              add(sheetId, address);
              // Continue through all matches before scheduling the next pass.
              return null;
            },
            () => {
              implicit = true;
            },
          );
          evaluateFormulaRuntimeAst({ source, expression: current }, resolver, {
            dateSystem: workbook.dateSystem,
            address,
            now: () => cycleNow,
          });
          return;
        }
        if (name === "SUBTOTAL" || name === "AGGREGATE") {
          const firstData = name === "SUBTOTAL" ? 1 : 2;
          for (const argument of current.args.slice(0, firstData)) visit(argument);
          if (mode === "prepare") {
            needsSelection = true;
            return;
          }
          if (hasUnresolved(dependencies)) return;
          const numbers = current.args.slice(0, firstData).map((argument) =>
            scalarize(
              evaluateFormulaRuntimeAst(
                { source, expression: argument },
                resolverFor(fromSheetId, valueFor, () => {
                  implicit = true;
                }),
                { dateSystem: workbook.dateSystem, address, now: () => cycleNow },
              ),
            ),
          );
          const code = numbers[0];
          const option = numbers[1];
          const excludes = {
            hidden:
              name === "SUBTOTAL"
                ? typeof code === "number" && code >= 101
                : typeof option === "number" && [1, 3, 5, 7].includes(option),
            nested: name === "SUBTOTAL" || (typeof option === "number" && option < 4),
          };
          for (const argument of current.args.slice(firstData)) visit(argument, excludes);
          return;
        }
        const definition = DEFAULT_FORMULA_FUNCTION_REGISTRY.get(current.name);
        if (!definition?.selectDependencyArguments || boundNames.size > 0) {
          if (mode === "shape")
            mergeDependencies(dependencies, collect(current, "select", boundNames));
          else for (const argument of current.args) visit(argument);
          return;
        }
        const selector = current.args[0];
        if (!selector) return;
        if (mode === "prepare") {
          needsSelection = true;
          mergeDependencies(dependencies, collect(selector, "prepare", boundNames));
          return;
        }
        const context = createFunctionContext(
          name,
          current.args,
          resolverFor(fromSheetId, valueFor, () => {
            implicit = true;
          }),
          DEFAULT_FORMULA_FUNCTION_REGISTRY,
          { dateSystem: workbook.dateSystem, address, now: () => cycleNow },
        );
        // IFS and SWITCH can read several candidates. Defer selection on the first
        // unresolved one, before IFERROR can mistake an uncached formula for an error.
        const checked = new Set<number>();
        let pending = false;
        const selected = definition.selectDependencyArguments({
          ...context,
          evaluateArgument(index) {
            const argument = current.args[index];
            if (!pending && argument && !checked.has(index)) {
              checked.add(index);
              const inputs = collect(argument, "select", boundNames);
              mergeDependencies(dependencies, inputs);
              pending = hasUnresolved(inputs);
            }
            return pending
              ? { kind: "scalar", value: createFormulaError("CALC"), source: "expression" }
              : context.evaluateArgument(index);
          },
        });
        if (pending) return;
        if (name === "IF") {
          const test = context.evaluateArgument(0);
          // Array IF checks both result shapes, even when every element picks the same side.
          if (test.kind === "scalar" && isFormulaArray(test.value)) {
            for (let index = 1; index < current.args.length; index++) {
              if (!selected.includes(index))
                mergeDependencies(dependencies, collect(current.args[index]!, "shape", boundNames));
            }
          }
        }
        for (const index of selected) {
          const argument = current.args[index];
          if (argument && !checked.has(index)) visit(argument);
        }
      };
      visit(expression);
      // Unselected values cannot introduce a cycle into the selected branch.
      if (mode === "shape")
        for (const id of dependencies.keys()) if (visiting.has(id)) dependencies.delete(id);
      return dependencies;
    };
    const current = collect(ast.expression, stage);
    const previous = stage === "select" ? dependencyReports.get(key) : undefined;
    const inputs = previous?.inputs ?? current;
    if (previous) mergeDependencies(inputs, current);
    dependencyReports.set(key, {
      inputs,
      ranges: collectedRanges,
      implicit: implicit || !!previous?.implicit,
    });
    // Only iterative evaluation needs a complete graph after publishing results.
    if (workbook.calculation.iterative) {
      formulaAddresses.set(key, { sheetId: fromSheetId, address });
      formulaDependencies.set(key, new Set(inputs.keys()));
    }
    return { dependencies: [...current.values()], needsSelection };
  };

  const evaluateSimulationTable = (
    currentSheetId: string,
    address: CellAddress,
    expression: FormulaExpression,
  ): FormulaValue | undefined => {
    const table = parseSimulationTableFormula(expression);
    if (!table) {
      if (!isSimulationTableRoot(expression)) return undefined;
      return expression.args.some(
        (argument) => argument.kind === "error" && argument.code === "REF",
      )
        ? createFormulaError("REF")
        : createFormulaError("VALUE");
    }
    const tableKey = keyFor(currentSheetId, address);
    if (simulationTableComputing.has(tableKey)) return createFormulaError("CYCLE");
    simulationTableComputing.add(tableKey);
    try {
      const resolveReferenceSheet = (sheetName: string | undefined): string | null =>
        sheetForName(sheetName, currentSheetId);
      const scalarReference = (reference: typeof table.formula): FormulaValue => {
        const referenceSheetId = resolveReferenceSheet(reference.sheetName);
        return referenceSheetId ? resolve(referenceSheetId, reference) : createFormulaError("REF");
      };
      const formulaSheetId = resolveReferenceSheet(table.formula.sheetName);
      const firstInputSheetId = resolveReferenceSheet(table.rowInput?.sheetName);
      const firstValue = table.rowValue
        ? scalarReference(table.rowValue)
        : createFormulaError("VALUE");
      const secondInputSheetId = table.columnInput
        ? resolveReferenceSheet(table.columnInput.sheetName)
        : undefined;
      const secondValue = table.columnValue ? scalarReference(table.columnValue) : undefined;
      if (
        !formulaSheetId ||
        !firstInputSheetId ||
        (table.columnInput && !secondInputSheetId) ||
        (isFormulaError(firstValue) && firstValue.code === "REF") ||
        (isFormulaError(secondValue) && secondValue.code === "REF")
      )
        return createFormulaError("REF");
      if (typeof firstValue !== "number" || (table.columnInput && typeof secondValue !== "number"))
        return createFormulaError("VALUE");
      const formulaContent = contentFor(formulaSheetId, table.formula);
      if (formulaContent?.kind !== "formula") return createFormulaError("VALUE");
      const sheets = new Map(workbook.sheets);
      const cloneInputSheet = (inputSheetId: string) => {
        const source = sheets.get(inputSheetId)!;
        if (source === workbook.sheets.get(inputSheetId))
          sheets.set(inputSheetId, { ...source, cells: new Map(source.cells) });
        return sheets.get(inputSheetId)!;
      };
      setCellContent(cloneInputSheet(firstInputSheetId), table.rowInput!, {
        kind: "literal",
        value: firstValue,
      });
      if (table.columnInput && secondInputSheetId && typeof secondValue === "number")
        setCellContent(cloneInputSheet(secondInputSheetId), table.columnInput, {
          kind: "literal",
          value: secondValue,
        });
      const shadow = { ...workbook, sheets };
      return createWorkbookEvaluator(shadow, formulaSheetId, {
        now: () => cycleNow,
        simulationTableComputing,
      }).getComputedValue(table.formula);
    } finally {
      simulationTableComputing.delete(tableKey);
    }
  };

  const reportEvaluated = (
    targetSheetId: string,
    address: CellAddress,
    source: string,
    value: FormulaRuntimeValue,
    iterative?: boolean,
  ): void => {
    const key = keyFor(targetSheetId, address);
    const report = dependencyReports.get(key);
    const spillTargets = spillTargetsByRoot.get(key);
    if (!workbook.calculation.iterative) {
      dependencyReports.delete(key);
      if (spillTargets) spillTargetsByRoot.delete(key);
    }
    if (!options?.onFormulaEvaluated) return;
    const ast = getFormulaAst(source);
    options.onFormulaEvaluated({
      sheetId: targetSheetId,
      address,
      source,
      value,
      dependencies: report ? [...report.inputs.values()] : [],
      ranges: report?.ranges ?? [],
      volatile: ast ? isVolatileAst(ast) : false,
      ...(report?.implicit ? { implicitDependencies: true } : {}),
      spillTargets: spillTargets ?? [],
      ...(iterative ? { iterative: true } : {}),
    });
  };

  const markCircularReference = (key: string) => {
    memo.set(key, createFormulaError("CYCLE"));
    if (!workbook.calculation.iterative) dependencyReports.delete(key);
    options?.onCircularReference?.();
  };

  const resolve = (targetSheetId: string, target: CellAddress): FormulaValue => {
    if (!isSheetAddressInBounds(target)) return createFormulaError("REF");
    const targetKey = keyFor(targetSheetId, target);
    const resolved = memo.get(targetKey);
    if (resolved !== undefined) return resolved;
    const source = contentFor(targetSheetId, target);
    if (source?.kind !== "formula") return cellValue(targetSheetId, target, source);
    const hydrateCachedFormula = (
      currentSheetId: string,
      address: CellAddress,
      content: Extract<CellContent, { kind: "formula" }>,
    ): boolean => {
      const cached = options?.getCachedFormulaValue?.(
        currentSheetId,
        address,
        content.formula.source,
      );
      if (cached === undefined) return false;
      const cachedKey = keyFor(currentSheetId, address);
      memo.set(cachedKey, registerSpill(currentSheetId, address, cached));
      visiting.delete(cachedKey);
      return true;
    };
    if (hydrateCachedFormula(targetSheetId, target, source)) {
      return memoizedValue(targetKey);
    }
    const simulation = getFormulaAst(source.formula.source);
    if (simulation) {
      const tableValue = evaluateSimulationTable(targetSheetId, target, simulation.expression);
      if (tableValue !== undefined) {
        memo.set(targetKey, tableValue);
        visiting.delete(targetKey);
        reportEvaluated(targetSheetId, target, source.formula.source, tableValue);
        return tableValue;
      }
    }
    const stack: Frame[] = [{ sheetId: targetSheetId, address: target, stage: "prepare" }];
    while (stack.length) {
      const frame = stack.pop();
      if (!frame) break;
      const frameKey = keyFor(frame.sheetId, frame.address);
      if (memo.has(frameKey)) continue;
      const content = contentFor(frame.sheetId, frame.address);
      if (content?.kind !== "formula") continue;
      if (frame.stage === "prepare") {
        if (frameKey !== targetKey && hydrateCachedFormula(frame.sheetId, frame.address, content))
          continue;
        if (visiting.has(frameKey)) {
          markCircularReference(frameKey);
          continue;
        }
        visiting.add(frameKey);
      }
      if (frame.stage !== "evaluate") {
        // Static inputs are complete after preparation. Only deferred arguments or
        // a selection that discovered another pending input need a further pass.
        const { dependencies, needsSelection } = dependenciesFor(
          frame,
          frame.stage,
          frameKey,
          content.formula.source,
        );
        const next: Frame = { ...frame, stage: needsSelection ? "select" : "evaluate" };
        stack.push(next);
        for (const dependency of dependencies.reverse()) {
          if (contentFor(dependency.sheetId, dependency.address)?.kind !== "formula") continue;
          const dependencyKey = keyFor(dependency.sheetId, dependency.address);
          if (memo.has(dependencyKey)) continue;
          if (frame.stage === "select") next.stage = "select";
          if (visiting.has(dependencyKey)) markCircularReference(dependencyKey);
          else stack.push({ ...dependency, stage: "prepare" });
        }
        continue;
      }
      const ast = getFormulaAst(content.formula.source);
      if (ast) {
        const tableValue = evaluateSimulationTable(frame.sheetId, frame.address, ast.expression);
        if (tableValue !== undefined) {
          memo.set(frameKey, tableValue);
          visiting.delete(frameKey);
          reportEvaluated(frame.sheetId, frame.address, content.formula.source, tableValue);
          continue;
        }
      }
      const runtime = evaluateFormulaRuntime(
        content.formula.source,
        resolverFor(frame.sheetId, valueFor, () => {
          const report = dependencyReports.get(frameKey);
          if (report) report.implicit = true;
        }),
        {
          dateSystem: workbook.dateSystem,
          address: frame.address,
          now: () => cycleNow,
        },
      );
      memo.set(frameKey, registerSpill(frame.sheetId, frame.address, runtime));
      visiting.delete(frameKey);
      reportEvaluated(frame.sheetId, frame.address, content.formula.source, runtime);
    }
    return memoizedValue(targetKey);
  };

  const compute = (targetSheetId: string, address: CellAddress): FormulaValue => {
    const value = resolve(targetSheetId, address);
    if (!workbook.calculation.iterative || !isFormulaError(value) || value.code !== "CYCLE")
      return value;
    const solved = calculateIterativeComponents({
      dependencies: formulaDependencies,
      maxIterations: workbook.calculation.maxIterations,
      maxChange: workbook.calculation.maxChange,
      initialValue: (key) => {
        const current = memo.get(key);
        if (current !== undefined && !isFormulaError(current)) return current;
        const target = formulaAddresses.get(key);
        if (target && options?.getPriorIterativeValue) {
          const content = contentFor(target.sheetId, target.address);
          if (content?.kind === "formula") {
            const prior = options.getPriorIterativeValue(
              target.sheetId,
              target.address,
              content.formula.source,
            );
            if (prior !== undefined) return prior;
          }
        }
        return current ?? null;
      },
      evaluate: (key, read) => {
        const target = formulaAddresses.get(key);
        if (!target) return memo.get(key) ?? null;
        const content = contentFor(target.sheetId, target.address);
        if (content?.kind !== "formula") return valueFor(target.sheetId, target.address);
        const runtime = evaluateFormulaRuntime(
          content.formula.source,
          resolverFor(target.sheetId, (readSheetId, readAddress) => {
            const readKey = keyFor(readSheetId, readAddress);
            return contentFor(readSheetId, readAddress)?.kind === "formula"
              ? read(readKey)
              : valueFor(readSheetId, readAddress);
          }),
          { dateSystem: workbook.dateSystem, address: target.address, now: () => cycleNow },
        );
        return scalarize(runtime);
      },
    });
    if (!solved.size) return value;
    for (const [key, cached] of memo) {
      if (isFormulaError(cached) && cached.code === "CYCLE") {
        memo.delete(key);
        arrayResults.delete(key);
        visiting.delete(key);
      }
    }
    for (const [key, result] of solved) {
      memo.set(key, result);
      arrayResults.delete(key);
      visiting.delete(key);
      const target = formulaAddresses.get(key);
      if (target) {
        const content = contentFor(target.sheetId, target.address);
        if (content?.kind === "formula") {
          reportEvaluated(target.sheetId, target.address, content.formula.source, result, true);
        }
      }
    }
    return resolve(targetSheetId, address);
  };

  const getSpillRegionForSheet = (
    targetSheetId: string,
    address: CellAddress,
  ): SpillRegionInfo | undefined => {
    if (!isSheetAddressInBounds(address) || !workbook.sheets.has(targetSheetId)) return undefined;
    const targetKey = keyFor(targetSheetId, address);
    const content = contentFor(targetSheetId, address);
    if (content?.kind === "formula") {
      compute(targetSheetId, address);
      const direct = spillBoundsByRoot.get(targetKey);
      if (direct) return direct;
      const cachedValue = memo.get(targetKey);
      if (isFormulaError(cachedValue) && cachedValue.code === "SPILL") {
        const runtime = evaluateFormulaRuntime(
          content.formula.source,
          resolverFor(targetSheetId, valueFor),
          {
            dateSystem: workbook.dateSystem,
            address,
            now: () => cycleNow,
          },
        );
        if (isFormulaArray(runtime)) {
          registerSpill(targetSheetId, address, runtime);
          return spillBoundsByRoot.get(targetKey);
        }
      }
      return undefined;
    }
    if (!content) {
      discoverSpillAt(targetSheetId, address);
      const spill = spills.get(targetKey);
      if (spill) {
        return spillBoundsByRoot.get(keyFor(targetSheetId, spill.root));
      }
    }
    return undefined;
  };

  const forSheet = (targetSheetId: string): SheetEvaluator => {
    if (!workbook.sheets.has(targetSheetId))
      throw new Error(`Sheet ${targetSheetId} does not exist.`);
    return {
      sheet: workbook.sheets.get(targetSheetId),
      dateSystem: workbook.dateSystem,
      getComputedValue: (address) => compute(targetSheetId, address),
      evaluateFormula: (source, address) =>
        scalarize(
          evaluateFormulaRuntime(
            source,
            resolverFor(targetSheetId, (readSheetId, readAddress) =>
              compute(readSheetId, readAddress),
            ),
            {
              dateSystem: workbook.dateSystem,
              address,
              now: () => cycleNow,
            },
          ),
        ),
      getRuntimeValue: (address) => {
        const value = compute(targetSheetId, address);
        if (isFormulaError(value) && (value.code === "SPILL" || value.code === "CYCLE"))
          return value;
        return arrayResults.get(keyFor(targetSheetId, address)) ?? value;
      },
      getSpillProjections: function* () {
        for (const [key, projection] of spills) {
          const divider = key.lastIndexOf("|");
          if (key.slice(0, divider) === targetSheetId)
            yield { address: parseCellKey(key.slice(divider + 1)), ...projection };
        }
      },
      getSpillRegion: (address) => getSpillRegionForSheet(targetSheetId, address),
      forSheet,
    };
  };

  return forSheet(sheetId);
}
