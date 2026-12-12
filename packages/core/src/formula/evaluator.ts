import { DEFAULT_WORKBOOK_CALCULATION_SETTINGS } from "../calculation.js";
import { isSimulationTableRoot, parseSimulationTableFormula } from "../data-table-formula.js";
import { isSheetRowFiltered } from "../filter-values.js";
import { doMergedCellRangesIntersect } from "../merged-cells.js";
import { isSheetAddressInBounds, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../sheet-limits.js";
import { resolveTableReferenceBounds } from "../table-references.js";
import { cloneWorkbookTheme, DEFAULT_WORKBOOK_THEME } from "../workbook-theme.js";
import {
  setCellContent,
  type CellAddress,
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
import { getFormulaAst } from "./parser.js";
import { formulaArray, isFormulaArray, scalarize } from "./runtime.js";
import {
  createFormulaError,
  isFormulaError,
  type CellContent,
  type FormulaAst,
  type FormulaExpression,
  type FormulaRangeBounds,
  type FormulaRuntimeValue,
  type FormulaValue,
  type StructuredFormulaReference,
} from "./types.js";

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
  /** Supplies one deterministic clock for volatile date functions in this calculation cycle. */
  now?: () => ExcelDateParts;
  /** Internal shared guard for shadow-evaluated What-If Data Table formulas. */
  simulationTableComputing?: Set<string>;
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
      next.kind === "identifier"
    )
      return true;
    if (next.kind === "function") {
      const name = normalizeFormulaFunctionName(next.name);
      if (["IF", "IFERROR", "IFNA", "IFS", "SWITCH", "CHOOSE", "INDEX"].includes(name))
        pending.push(...next.args);
      else if (DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name)?.metadata.arrayResult) return true;
    } else if (next.kind === "unary") pending.push(next.operand);
    else if (next.kind === "binary") pending.push(next.left, next.right);
  }
  return false;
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

  const sheetNameIndex = new Map<string, string>();
  for (const sheet of workbook.sheets.values()) {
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
  type Frame = Dependency & { stage: "prepare" | "select" | "evaluate" };
  const memo = new Map<string, FormulaValue>();
  const runtimeMemo = new Map<string, FormulaRuntimeValue>();
  const spills = new Map<string, { root: CellAddress; value: FormulaValue }>();
  const spillTargetsByRoot = new Map<string, CellAddress[]>();
  const discovering = new Set<string>();
  const state = new Map<string, "visiting" | "done">();
  const indexes = new Map<string, SparseRangeIndex>();
  const spillIndexes = new Map<string, SparseRangeIndex>();
  const formulaDependencies = new Map<string, Set<string>>();
  const formulaDependencyLists = new Map<string, Dependency[]>();
  const formulaDependencyRanges = new Map<string, FormulaDependencyRange[]>();
  const implicitDependencies = new Set<string>();
  const formulaAddresses = new Map<string, Dependency>();
  const possibleSpillRoots = new Map<string, CellAddress[]>();
  const rangeUsedBoundsCache = new Map<string, FormulaRangeBounds>();
  const lookupIndexes = new Map<string, FormulaRangeLookupIndex>();
  const simulationTableComputing = options?.simulationTableComputing ?? new Set<string>();

  const keyFor = (targetSheetId: string, address: CellAddress) =>
    `${targetSheetId}|${cellKey(address)}`;

  const sheetForName = (name: string | undefined, fallback: string): string | null => {
    if (!name) return fallback;
    return sheetNameIndex.get(name.toLocaleLowerCase("en-US")) ?? null;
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
    for (const [key, cell] of workbook.sheets.get(targetSheetId)?.cells ?? []) {
      if (cell.content?.kind !== "formula") continue;
      const ast = getFormulaAst(cell.content.formula.source);
      if (ast && canSpill(ast.expression)) roots.push(parseCellKey(key));
    }
    roots.sort((a, b) => a.row - b.row || a.column - b.column);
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

  const valueFor = (targetSheetId: string, address: CellAddress): FormulaValue => {
    if (!isSheetAddressInBounds(address) || !workbook.sheets.has(targetSheetId))
      return createFormulaError("REF");
    const content = contentFor(targetSheetId, address);
    const spill = spills.get(keyFor(targetSheetId, address));
    if (!content && spill) return spill.value;
    if (!content) discoverSpillAt(targetSheetId, address);
    const discovered = spills.get(keyFor(targetSheetId, address));
    if (!content && discovered) return discovered.value;
    if (!content) return null;
    if (content.kind === "literal") return content.value;
    if (content.kind === "error") return createFormulaError(content.error.code);
    if (content.kind === "image") return createFormulaError("VALUE");
    // A completed formula can return null when it references a blank cell.
    const cached = memo.get(keyFor(targetSheetId, address));
    return cached === undefined ? createFormulaError("CYCLE") : cached;
  };

  const registerSpill = (
    targetSheetId: string,
    root: CellAddress,
    value: FormulaRuntimeValue,
  ): FormulaValue => {
    if (!isFormulaArray(value)) return scalarize(value);
    const rows = value.rows.length;
    const columns = value.rows[0]?.length ?? 0;
    if (
      !rows ||
      !columns ||
      root.row + rows > MAX_SHEET_ROWS ||
      root.column + columns > MAX_SHEET_COLUMNS
    )
      return createFormulaError("SPILL");
    const sheet = workbook.sheets.get(targetSheetId)!;
    const range = {
      start: root,
      end: { row: root.row + rows - 1, column: root.column + columns - 1 },
    };
    if (sheet.mergedCells.some((merge) => doMergedCellRangesIntersect(merge, range)))
      return createFormulaError("SPILL");
    const rootKey = keyFor(targetSheetId, root);
    for (let row = 0; row < rows; row += 1)
      for (let column = 0; column < columns; column += 1) {
        if (row === 0 && column === 0) continue;
        const address = { row: root.row + row, column: root.column + column };
        if (contentFor(targetSheetId, address) || spills.has(keyFor(targetSheetId, address)))
          return createFormulaError("SPILL");
        if (formulaDependencies.get(rootKey)?.has(keyFor(targetSheetId, address)))
          return createFormulaError("CYCLE");
      }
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
      spillTargetsByRoot.set(rootKey, spillTargets);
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
        state.get(rootKey) !== "visiting"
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
    discoverSpillAt(targetSheetId, {
      row: Math.max(start.row, end.row),
      column: Math.max(start.column, end.column),
    });
    return addressesForRange(targetSheetId, start, end).map((address) => {
      const content = contentFor(targetSheetId, address);
      return {
        address,
        value: read(targetSheetId, address),
        hidden: targetSheet.hiddenRows?.has(address.row) ?? false,
        filtered: isSheetRowFiltered(targetSheet, address.row, (target) =>
          read(targetSheetId, target),
        ),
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

  const resolverFor = (fromSheetId: string, read = valueFor) => ({
    resolveSpill: (target: CellAddress & { sheetName?: string }): FormulaRuntimeValue => {
      const targetSheetId = sheetForName(target.sheetName, fromSheetId);
      if (!targetSheetId) return createFormulaError("REF");
      const value = resolve(targetSheetId, target);
      if (isFormulaError(value)) return value;
      const runtime = runtimeMemo.get(keyFor(targetSheetId, target));
      return runtime && isFormulaArray(runtime) ? runtime : createFormulaError("REF");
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
  });

  const dependenciesFor = (
    fromSheetId: string,
    address: CellAddress,
    stage: "prepare" | "select",
  ): Dependency[] => {
    const content = contentFor(fromSheetId, address);
    if (content?.kind !== "formula") return [];
    const ast = getFormulaAst(content.formula.source);
    if (!ast) return [];
    const key = keyFor(fromSheetId, address);
    const unresolvedFormula = (dependency: Dependency): boolean =>
      contentFor(dependency.sheetId, dependency.address)?.kind === "formula" &&
      !memo.has(keyFor(dependency.sheetId, dependency.address));
    const collectedRanges: FormulaDependencyRange[] = [];
    const collect = (
      expression: FormulaExpression,
      mode: "prepare" | "select" | "shape",
    ): Dependency[] => {
      const dependencies: Dependency[] = [];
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
        // Filter thresholds, merged blocks and table filters can consult other rows.
        if (exclusions && (sheet.filter || sheet.tables?.some((table) => table.filter)))
          implicitDependencies.add(key);
        for (const target of getSparseRangeAddresses(indexFor(targetSheetId), start, end)) {
          if (exclusions) {
            const targetContent = contentFor(targetSheetId, target);
            if (exclusions.hidden && (sheet.hiddenRows?.has(target.row) ?? false)) continue;
            if (
              exclusions.nested &&
              targetContent?.kind === "formula" &&
              /^\s*=\s*(?:_xlfn\.)?(?:SUBTOTAL|AGGREGATE)\s*\(/i.test(targetContent.formula.source)
            )
              continue;
            const filter = sheet.filter;
            if (
              filter &&
              target.row > filter.range.start.row &&
              target.row <= filter.range.end.row
            ) {
              const filterDependencies = filter.columns.map((column) => ({
                sheetId: targetSheetId,
                address: { row: target.row, column: column.column },
              }));
              dependencies.push(...filterDependencies);
              if (filterDependencies.some(unresolvedFormula)) continue;
              if (
                isSheetRowFiltered(sheet, target.row, (filterAddress) =>
                  valueFor(targetSheetId, filterAddress),
                )
              )
                continue;
            }
          }
          dependencies.push({ sheetId: targetSheetId, address: target });
        }
      };
      const visit = (current: FormulaExpression, exclusions?: Exclusions): void => {
        // A scalar or fixed rectangle has a known shape even if its cells are cyclic.
        if (
          mode === "shape" &&
          current.kind !== "spill" &&
          current.kind !== "unary" &&
          current.kind !== "binary" &&
          !(current.kind === "function" && canSpill(current))
        )
          return;
        if (current.kind === "reference" || current.kind === "spill") {
          const targetSheetId = sheetForName(current.reference.sheetName, fromSheetId);
          if (targetSheetId) {
            if (exclusions && current.kind === "reference")
              addRange(targetSheetId, current.reference, current.reference, exclusions);
            else dependencies.push({ sheetId: targetSheetId, address: current.reference });
          }
          return;
        }
        if (current.kind === "range") {
          const targetSheetId = sheetForName(current.range.start.sheetName, fromSheetId);
          if (targetSheetId)
            addRange(targetSheetId, current.range.start, current.range.end, exclusions);
          return;
        }
        if (current.kind === "axis-range") {
          const targetSheetId = sheetForName(current.range.sheetName, fromSheetId);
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
        if (current.kind === "identifier") {
          const named = nameReference(current.name, fromSheetId);
          if (named) addRange(named.sheetId, named.start, named.end, exclusions);
          return;
        }
        if (current.kind === "unary") {
          visit(current.operand);
          return;
        }
        if (current.kind === "binary") {
          visit(current.left);
          visit(current.right);
          return;
        }
        if (current.kind !== "function") return;
        const name = normalizeFormulaFunctionName(current.name);
        if ((name === "SUMIF" || name === "AVERAGEIF") && mayExtendValueRange(current.args)) {
          implicitDependencies.add(key);
          for (const argument of current.args) visit(argument);
          if (mode === "prepare" || dependencies.some(unresolvedFormula)) return;
          // The criteria can select formulas outside the written value range.
          // Discover only actual reads, so unmatched rows cannot create cycles.
          const resolver = resolverFor(fromSheetId, (sheetId, address) => {
            const value = valueFor(sheetId, address);
            if (!isFormulaError(value) || value.code !== "CYCLE") return value;
            const input = { sheetId, address };
            if (!unresolvedFormula(input)) return value;
            dependencies.push(input);
            // Continue through all matches before scheduling the next pass.
            return null;
          });
          evaluateFormulaRuntimeAst(
            { source: content.formula.source, expression: current },
            resolver,
            {
              dateSystem: workbook.dateSystem,
              address,
              now: () => cycleNow,
            },
          );
          return;
        }
        if (name === "SUBTOTAL" || name === "AGGREGATE") {
          const firstData = name === "SUBTOTAL" ? 1 : 2;
          for (const argument of current.args.slice(0, firstData)) visit(argument);
          if (mode === "prepare" || dependencies.some(unresolvedFormula)) return;
          const numbers = current.args
            .slice(0, firstData)
            .map((argument) =>
              scalarize(
                evaluateFormulaRuntimeAst(
                  { source: content.formula.source, expression: argument },
                  resolverFor(fromSheetId),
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
        if (!definition?.selectDependencyArguments) {
          if (mode === "shape") dependencies.push(...collect(current, "select"));
          else for (const argument of current.args) visit(argument);
          return;
        }
        const selector = current.args[0];
        if (!selector) return;
        if (mode === "prepare") {
          dependencies.push(...collect(selector, "prepare"));
          return;
        }
        const context = createFunctionContext(
          name,
          current.args,
          resolverFor(fromSheetId),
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
              const inputs = collect(argument, "select");
              dependencies.push(...inputs);
              pending = inputs.some(unresolvedFormula);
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
                dependencies.push(...collect(current.args[index]!, "shape"));
            }
          }
        }
        for (const index of selected) {
          const argument = current.args[index];
          if (argument && !checked.has(index)) visit(argument);
        }
      };
      visit(expression);
      const unique = new Map<string, Dependency>();
      for (const dependency of dependencies) {
        const inputKey = keyFor(dependency.sheetId, dependency.address);
        // Unselected values cannot introduce a cycle into the selected branch.
        if (mode === "shape" && state.get(inputKey) === "visiting") continue;
        unique.set(inputKey, dependency);
      }
      return [...unique.values()];
    };
    const dependencies = collect(ast.expression, stage);
    formulaAddresses.set(key, { sheetId: fromSheetId, address });
    const keys =
      stage === "prepare" ? new Set<string>() : (formulaDependencies.get(key) ?? new Set<string>());
    const mergedList = new Map<string, Dependency>();
    if (stage === "select") {
      for (const existing of formulaDependencyLists.get(key) ?? []) {
        mergedList.set(keyFor(existing.sheetId, existing.address), existing);
      }
    }
    for (const dependency of dependencies) {
      const depKey = keyFor(dependency.sheetId, dependency.address);
      keys.add(depKey);
      mergedList.set(depKey, dependency);
    }
    formulaDependencies.set(key, keys);
    formulaDependencyLists.set(key, [...mergedList.values()]);
    formulaDependencyRanges.set(key, collectedRanges);
    return dependencies;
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
  ): void => {
    if (!options?.onFormulaEvaluated) return;
    const key = keyFor(targetSheetId, address);
    const ast = getFormulaAst(source);
    options.onFormulaEvaluated({
      sheetId: targetSheetId,
      address,
      source,
      value,
      dependencies: formulaDependencyLists.get(key) ?? [],
      ranges: formulaDependencyRanges.get(key) ?? [],
      volatile: ast ? isVolatileAst(ast) : false,
      ...(implicitDependencies.has(key) ? { implicitDependencies: true } : {}),
      spillTargets: spillTargetsByRoot.get(key) ?? [],
    });
  };

  const markCircularReference = (key: string) => {
    memo.set(key, createFormulaError("CYCLE"));
    options?.onCircularReference?.();
  };

  const resolve = (targetSheetId: string, target: CellAddress): FormulaValue => {
    if (!isSheetAddressInBounds(target)) return createFormulaError("REF");
    const targetKey = keyFor(targetSheetId, target);
    if (memo.has(targetKey)) return memo.get(targetKey) ?? null;
    const source = contentFor(targetSheetId, target);
    if (source?.kind !== "formula") return valueFor(targetSheetId, target);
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
      runtimeMemo.set(cachedKey, cached);
      memo.set(cachedKey, registerSpill(currentSheetId, address, cached));
      state.set(cachedKey, "done");
      return true;
    };
    if (hydrateCachedFormula(targetSheetId, target, source)) {
      return valueFor(targetSheetId, target);
    }
    const simulation = getFormulaAst(source.formula.source);
    if (simulation) {
      const tableValue = evaluateSimulationTable(targetSheetId, target, simulation.expression);
      if (tableValue !== undefined) {
        memo.set(targetKey, tableValue);
        runtimeMemo.set(targetKey, tableValue);
        state.set(targetKey, "done");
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
        if (hydrateCachedFormula(frame.sheetId, frame.address, content)) continue;
        if (state.get(frameKey) === "visiting") {
          markCircularReference(frameKey);
          continue;
        }
        state.set(frameKey, "visiting");
        stack.push({ ...frame, stage: "select" });
        for (const dependency of dependenciesFor(
          frame.sheetId,
          frame.address,
          "prepare",
        ).reverse()) {
          const dependencyKey = keyFor(dependency.sheetId, dependency.address);
          if (
            contentFor(dependency.sheetId, dependency.address)?.kind !== "formula" ||
            memo.has(dependencyKey)
          )
            continue;
          if (state.get(dependencyKey) === "visiting") markCircularReference(dependencyKey);
          else stack.push({ ...dependency, stage: "prepare" });
        }
        continue;
      }
      if (frame.stage === "select") {
        const dependencies = dependenciesFor(frame.sheetId, frame.address, "select");
        const pending = dependencies.some(
          (dependency) =>
            contentFor(dependency.sheetId, dependency.address)?.kind === "formula" &&
            !memo.has(keyFor(dependency.sheetId, dependency.address)),
        );
        stack.push({ ...frame, stage: pending ? "select" : "evaluate" });
        for (const dependency of dependencies.reverse()) {
          const dependencyKey = keyFor(dependency.sheetId, dependency.address);
          if (
            contentFor(dependency.sheetId, dependency.address)?.kind !== "formula" ||
            memo.has(dependencyKey)
          )
            continue;
          if (state.get(dependencyKey) === "visiting") markCircularReference(dependencyKey);
          else stack.push({ ...dependency, stage: "prepare" });
        }
        continue;
      }
      const ast = getFormulaAst(content.formula.source);
      if (ast) {
        const tableValue = evaluateSimulationTable(frame.sheetId, frame.address, ast.expression);
        if (tableValue !== undefined) {
          runtimeMemo.set(frameKey, tableValue);
          memo.set(frameKey, tableValue);
          state.set(frameKey, "done");
          reportEvaluated(frame.sheetId, frame.address, content.formula.source, tableValue);
          continue;
        }
      }
      const runtime = evaluateFormulaRuntime(content.formula.source, resolverFor(frame.sheetId), {
        dateSystem: workbook.dateSystem,
        address: frame.address,
        now: () => cycleNow,
      });
      runtimeMemo.set(frameKey, runtime);
      memo.set(frameKey, registerSpill(frame.sheetId, frame.address, runtime));
      state.set(frameKey, "done");
      reportEvaluated(frame.sheetId, frame.address, content.formula.source, runtime);
    }
    return valueFor(targetSheetId, target);
  };

  const compute = (targetSheetId: string, address: CellAddress): FormulaValue => {
    const value = resolve(targetSheetId, address);
    if (!workbook.calculation.iterative || !isFormulaError(value) || value.code !== "CYCLE")
      return value;
    const solved = calculateIterativeComponents({
      dependencies: formulaDependencies,
      maxIterations: workbook.calculation.maxIterations,
      maxChange: workbook.calculation.maxChange,
      initialValue: (key) => memo.get(key) ?? null,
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
        runtimeMemo.delete(key);
        state.delete(key);
      }
    }
    for (const [key, result] of solved) {
      memo.set(key, result);
      runtimeMemo.set(key, result);
      state.set(key, "done");
      const target = formulaAddresses.get(key);
      if (target) {
        const content = contentFor(target.sheetId, target.address);
        if (content?.kind === "formula") {
          reportEvaluated(target.sheetId, target.address, content.formula.source, result);
        }
      }
    }
    return resolve(targetSheetId, address);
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
          evaluateFormulaRuntime(source, resolverFor(targetSheetId), {
            dateSystem: workbook.dateSystem,
            address,
            now: () => cycleNow,
          }),
        ),
      getRuntimeValue: (address) => {
        const value = compute(targetSheetId, address);
        if (isFormulaError(value) && (value.code === "SPILL" || value.code === "CYCLE"))
          return value;
        return runtimeMemo.get(keyFor(targetSheetId, address)) ?? value;
      },
      getSpillProjections: function* () {
        for (const [key, projection] of spills) {
          const divider = key.lastIndexOf("|");
          if (key.slice(0, divider) === targetSheetId)
            yield { address: parseCellKey(key.slice(divider + 1)), ...projection };
        }
      },
      forSheet,
    };
  };

  return forSheet(sheetId);
}
