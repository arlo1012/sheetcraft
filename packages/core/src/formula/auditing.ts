import { isCellInRange, normalizeCellRange } from "../coordinates.js";
import { createSheetRowFilter } from "../filter-values.js";
import { isSheetAddressInBounds, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "../sheet-limits.js";
import { resolveTableReferenceBounds } from "../table-references.js";
import {
  getDefinedName,
  type CellAddress,
  type CellRange,
  type Sheet,
  type Workbook,
} from "../workbook.js";
import { evaluateFormulaRuntimeAst } from "./evaluate.js";
import {
  createWorkbookEvaluator,
  needsFullInvalidation,
  parseR1C1Reference,
  type SheetEvaluator,
} from "./evaluator.js";
import {
  DEFAULT_FORMULA_FUNCTION_REGISTRY,
  normalizeFormulaFunctionName,
  type FormulaFunctionRegistry,
} from "./functions.js";
import type {
  FormulaRangeAreaArgument,
  FormulaRangeEntry,
  FormulaScalarReferenceArgument,
  ResolvedReferenceArgument,
} from "./functions/contracts.js";
import { getFormulaAst, parseFormula } from "./parser.js";
import { formulaArray, isFormulaArray } from "./runtime.js";
import {
  createFormulaError,
  isFormulaError,
  type FormulaAddress,
  type FormulaError,
  type FormulaEvaluationResolver,
  type FormulaExpression,
  type FormulaRangeBounds,
  type FormulaRuntimeValue,
  type FormulaValue,
  type StructuredFormulaReference,
} from "./types.js";

export type FormulaAuditTarget = {
  sheetId: string;
  sheetName: string;
  range: CellRange;
  address?: CellAddress;
  isExternal: boolean;
};

export type FormulaAuditResult = {
  targets: FormulaAuditTarget[];
  hasError: boolean;
};

type SheetRangeRect = {
  sheetId: string;
  start: CellAddress;
  end: CellAddress;
};

type DynamicReferenceHook = {
  onResolved?: (targetSheetId: string, start: CellAddress, end: CellAddress) => void;
  onError?: () => void;
};

function parseCellKey(key: string): CellAddress | null {
  const separator = key.indexOf(":");
  if (separator < 1 || separator === key.length - 1) return null;
  const row = Number(key.slice(0, separator));
  const column = Number(key.slice(separator + 1));
  return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : null;
}

function normalizeLexicalIdentifierName(name: string): string {
  return name.replace(/^_XLPM\./i, "").toUpperCase();
}

function isValidLexicalIdentifierExpression(expression: FormulaExpression): string | null {
  if (expression.kind !== "identifier") return null;
  const stripped = expression.name.replace(/^_XLPM\./i, "");
  if (!stripped || /^R\d+C\d+$/i.test(stripped)) return null;
  return stripped.toUpperCase();
}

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

function doRangesIntersect(left: CellRange, right: CellRange): boolean {
  const a = normalizeCellRange(left);
  const b = normalizeCellRange(right);
  return !(
    a.end.row < b.start.row ||
    a.start.row > b.end.row ||
    a.end.column < b.start.column ||
    a.start.column > b.end.column
  );
}

/** Resolves a sheet name case-insensitively inside a workbook. */
export function resolveAuditSheetId(
  workbook: Workbook,
  sheetName: string | undefined,
  fallbackSheetId: string,
): string | null {
  if (sheetName === undefined) return workbook.sheets.has(fallbackSheetId) ? fallbackSheetId : null;
  if (!sheetName) return null;
  const target = sheetName.toLocaleLowerCase("en-US");
  for (const sheet of workbook.sheets.values()) {
    if (sheet.name.toLocaleLowerCase("en-US") === target) return sheet.id;
  }
  return null;
}

function resolve3DSheetIds(
  workbook: Workbook,
  startSheet: string,
  endSheet: string,
): string[] | null {
  const ordered = [...workbook.sheets.values()];
  const startLower = startSheet.toLocaleLowerCase("en-US");
  const endLower = endSheet.toLocaleLowerCase("en-US");
  const startIndex = ordered.findIndex(
    (sheet) => sheet.name.toLocaleLowerCase("en-US") === startLower,
  );
  const endIndex = ordered.findIndex((sheet) => sheet.name.toLocaleLowerCase("en-US") === endLower);
  if (startIndex < 0 || endIndex < 0) return null;
  const low = Math.min(startIndex, endIndex);
  const high = Math.max(startIndex, endIndex);
  return ordered.slice(low, high + 1).map((sheet) => sheet.id);
}

function createSheetEvaluatorLookup(
  workbook: Workbook,
  originSheetId: string,
  evaluator?: SheetEvaluator,
): (targetSheetId: string) => SheetEvaluator {
  const bySheet = new Map<string, SheetEvaluator>();
  let fallbackRoot: SheetEvaluator | undefined;

  if (evaluator) {
    const ownerSheetId = evaluator.sheet?.id ?? originSheetId;
    bySheet.set(ownerSheetId, evaluator);
  }

  return (targetSheetId: string): SheetEvaluator => {
    const cached = bySheet.get(targetSheetId);
    if (cached) return cached;
    if (evaluator?.forSheet) {
      try {
        const view = evaluator.forSheet(targetSheetId);
        bySheet.set(targetSheetId, view);
        return view;
      } catch {
        // Caller may have passed a single-sheet evaluator alongside a multi-sheet workbook.
      }
    }
    if (!fallbackRoot) {
      fallbackRoot = createWorkbookEvaluator(
        workbook,
        workbook.sheets.has(originSheetId) ? originSheetId : targetSheetId,
      );
      if (fallbackRoot.sheet) bySheet.set(fallbackRoot.sheet.id, fallbackRoot);
    }
    const view =
      fallbackRoot.sheet?.id === targetSheetId
        ? fallbackRoot
        : (fallbackRoot.forSheet?.(targetSheetId) ??
          createWorkbookEvaluator(workbook, targetSheetId));
    bySheet.set(targetSheetId, view);
    return view;
  };
}

function collectSparseAddressesWithSpills(
  sheet: Sheet,
  sheetEvaluator: SheetEvaluator,
  bounds: FormulaRangeBounds,
): CellAddress[] {
  const normalized = normalizeBounds(bounds);
  const addresses = new Map<string, CellAddress>();
  for (const [key, cell] of sheet.cells) {
    const parsed = parseCellKey(key);
    if (!parsed) continue;
    if (
      cell.content?.kind === "formula" &&
      parsed.row <= normalized.end.row &&
      parsed.column <= normalized.end.column &&
      needsFullInvalidation(cell.content.formula.source)
    ) {
      sheetEvaluator.getComputedValue(parsed);
    }
    if (cell.content && isCellInRange(parsed, normalized)) {
      addresses.set(key, parsed);
    }
  }
  for (const projection of sheetEvaluator.getSpillProjections?.() ?? []) {
    if (isCellInRange(projection.address, normalized)) {
      const key = `${projection.address.row}:${projection.address.column}`;
      if (!addresses.has(key)) addresses.set(key, projection.address);
    }
  }
  return [...addresses.values()].sort(
    (left, right) => left.row - right.row || left.column - right.column,
  );
}

/**
 * Builds a live `FormulaEvaluationResolver` backed by a workbook and `SheetEvaluator`,
 * optionally reporting dynamic `INDIRECT` / `OFFSET` target resolutions.
 */
export function createWorkbookFormulaResolver(
  workbook: Workbook,
  fromSheetId: string,
  getSheetEvaluator: (targetSheetId: string) => SheetEvaluator,
  dynamicHook?: DynamicReferenceHook,
): FormulaEvaluationResolver {
  const orderedSheets = [...workbook.sheets.values()];
  const sheetIndexById = new Map<string, number>();
  orderedSheets.forEach((sheet, index) => sheetIndexById.set(sheet.id, index + 1));

  const readCell = (targetSheetId: string, target: CellAddress): FormulaValue => {
    if (!isSheetAddressInBounds(target) || !workbook.sheets.has(targetSheetId)) {
      return createFormulaError("REF");
    }
    return getSheetEvaluator(targetSheetId).getComputedValue({
      row: target.row,
      column: target.column,
    });
  };

  const resolveRangeAddresses = (targetSheetId: string, bounds: FormulaRangeBounds) => {
    const targetSheet = workbook.sheets.get(targetSheetId);
    if (!targetSheet) return null;
    return collectSparseAddressesWithSpills(targetSheet, getSheetEvaluator(targetSheetId), bounds);
  };

  const resolveRangeValues = (
    bounds: FormulaRangeBounds & { sheetName?: string },
  ): Iterable<FormulaValue> => {
    const targetSheetId = resolveAuditSheetId(workbook, bounds.sheetName, fromSheetId);
    if (!targetSheetId) return [createFormulaError("REF")];
    const addresses = resolveRangeAddresses(targetSheetId, bounds);
    if (!addresses) return [createFormulaError("REF")];
    return addresses.map((addr) => readCell(targetSheetId, addr));
  };

  const resolveRangeEntries = (
    bounds: FormulaRangeBounds & { sheetName?: string },
  ): Iterable<FormulaRangeEntry> => {
    const targetSheetId = resolveAuditSheetId(workbook, bounds.sheetName, fromSheetId);
    if (!targetSheetId) return [];
    const targetSheet = workbook.sheets.get(targetSheetId);
    if (!targetSheet) return [];
    const addresses = resolveRangeAddresses(targetSheetId, bounds);
    if (!addresses) return [];
    const filtered = createSheetRowFilter(
      targetSheet,
      (target) => readCell(targetSheetId, target),
      addresses.length > 1 ? "scan" : "single",
    );
    return addresses.map((addr) => {
      const content = targetSheet.cells.get(`${addr.row}:${addr.column}`)?.content;
      return {
        address: addr,
        value: readCell(targetSheetId, addr),
        hidden: targetSheet.hiddenRows?.has(addr.row) ?? false,
        filtered: filtered(addr.row),
        nestedSubtotal:
          content?.kind === "formula" &&
          /^\s*=\s*(?:_xlfn\.)?(?:SUBTOTAL|AGGREGATE)\s*\(/i.test(content.formula.source),
      };
    });
  };

  const getRangeUsedBounds = (
    bounds: FormulaRangeBounds & { sheetName?: string },
  ): FormulaRangeBounds | undefined => {
    const targetSheetId = resolveAuditSheetId(workbook, bounds.sheetName, fromSheetId);
    if (!targetSheetId) return undefined;
    const targetSheet = workbook.sheets.get(targetSheetId);
    if (!targetSheet) return undefined;
    const normalized = normalizeBounds(bounds);
    const addresses = resolveRangeAddresses(targetSheetId, normalized) ?? [];
    if (!addresses.length) {
      return {
        start: { row: normalized.start.row, column: normalized.start.column },
        end: { row: normalized.start.row - 1, column: normalized.start.column - 1 },
      };
    }
    let minRow = Infinity;
    let maxRow = -1;
    let minCol = Infinity;
    let maxCol = -1;
    for (const addr of addresses) {
      if (addr.row < minRow) minRow = addr.row;
      if (addr.row > maxRow) maxRow = addr.row;
      if (addr.column < minCol) minCol = addr.column;
      if (addr.column > maxCol) maxCol = addr.column;
    }
    return {
      start: { row: minRow, column: minCol },
      end: { row: maxRow, column: maxCol },
    };
  };

  const makeResolvedReference = (
    targetSheetId: string,
    start: CellAddress,
    end: CellAddress,
    customCellRead?: (row: number, column: number) => FormulaValue,
  ): ResolvedReferenceArgument => {
    const targetSheet = workbook.sheets.get(targetSheetId)!;
    const normalized = normalizeBounds({ start, end });
    const sheetName = targetSheet.name;
    if (
      normalized.start.row === normalized.end.row &&
      normalized.start.column === normalized.end.column
    ) {
      const address = { row: normalized.start.row, column: normalized.start.column, sheetName };
      const getVal =
        customCellRead ??
        ((row: number, column: number) => readCell(targetSheetId, { row, column }));
      const scalarArg: FormulaScalarReferenceArgument = {
        kind: "scalar",
        get value() {
          return getVal(address.row, address.column);
        },
        source: "reference",
        address,
        entries: resolveRangeEntries({ start: normalized.start, end: normalized.end, sheetName }),
        getValue: getVal,
      };
      return scalarArg;
    }
    const scopedBounds = { start: normalized.start, end: normalized.end, sheetName };
    const getVal =
      customCellRead ?? ((row: number, column: number) => readCell(targetSheetId, { row, column }));
    const rangeArg: Extract<ResolvedReferenceArgument, { kind: "range" }> = {
      kind: "range",
      bounds: scopedBounds,
      values: {
        *[Symbol.iterator]() {
          if (customCellRead) {
            for (let r = normalized.start.row; r <= normalized.end.row; r += 1) {
              for (let c = normalized.start.column; c <= normalized.end.column; c += 1) {
                yield customCellRead(r, c);
              }
            }
            return;
          }
          yield* resolveRangeValues(scopedBounds);
        },
      },
      entries: resolveRangeEntries(scopedBounds),
      get usedBounds() {
        return getRangeUsedBounds(scopedBounds);
      },
      getValue: getVal,
    };
    return rangeArg;
  };

  const resolveSpillValue = (target: CellAddress & { sheetName?: string }): FormulaRuntimeValue => {
    const targetSheetId = resolveAuditSheetId(workbook, target.sheetName, fromSheetId);
    if (!targetSheetId || !isSheetAddressInBounds(target)) return createFormulaError("REF");
    const sheetEvaluator = getSheetEvaluator(targetSheetId);
    const scalar = sheetEvaluator.getComputedValue({ row: target.row, column: target.column });
    if (isFormulaError(scalar)) return scalar;
    const runtime = sheetEvaluator.getRuntimeValue?.({ row: target.row, column: target.column });
    if (runtime && isFormulaArray(runtime)) return runtime;
    const fallbackEval = createWorkbookEvaluator(workbook, targetSheetId);
    const fallbackScalar = fallbackEval.getComputedValue({
      row: target.row,
      column: target.column,
    });
    if (isFormulaError(fallbackScalar)) return fallbackScalar;
    const fallbackRuntime = fallbackEval.getRuntimeValue?.({
      row: target.row,
      column: target.column,
    });
    return fallbackRuntime && isFormulaArray(fallbackRuntime)
      ? fallbackRuntime
      : createFormulaError("REF");
  };

  const failDynamic = (code: "REF" | "VALUE"): FormulaError => {
    dynamicHook?.onError?.();
    return createFormulaError(code);
  };

  return {
    resolveSpill: resolveSpillValue,
    resolveCell: (target) => {
      const targetSheetId = resolveAuditSheetId(workbook, target.sheetName, fromSheetId);
      return targetSheetId ? readCell(targetSheetId, target) : createFormulaError("REF");
    },
    resolveRange: resolveRangeValues,
    resolveRangeEntries,
    getRangeUsedBounds,
    resolveName: (name) => {
      const defined = getDefinedName(workbook, name, fromSheetId);
      if (!defined) return undefined;
      return {
        start: defined.reference.start,
        end: defined.reference.end,
        sheetName: workbook.sheets.get(defined.reference.sheetId)?.name,
      };
    },
    resolveStructuredReference: (
      reference: StructuredFormulaReference,
      address?: FormulaAddress,
    ) => {
      const bounds = resolveTableReferenceBounds(workbook, fromSheetId, reference, address);
      if (!bounds) return undefined;
      const sheet = workbook.sheets.get(bounds.sheetId);
      if (!sheet) return undefined;
      const scopedBounds: FormulaRangeBounds & { sheetName?: string } = {
        start: bounds.start,
        end: bounds.end,
        sheetName: sheet.name,
      };
      return {
        get value(): FormulaRuntimeValue {
          const rows: FormulaValue[][] = [];
          for (let row = bounds.start.row; row <= bounds.end.row; row += 1) {
            const rowValues: FormulaValue[] = [];
            for (let column = bounds.start.column; column <= bounds.end.column; column += 1) {
              rowValues.push(readCell(bounds.sheetId, { row, column }));
            }
            rows.push(rowValues);
          }
          return formulaArray(rows);
        },
        range: {
          bounds: scopedBounds,
          values: resolveRangeValues(scopedBounds),
          entries: resolveRangeEntries(scopedBounds),
          getValue: (row: number, column: number) => readCell(bounds.sheetId, { row, column }),
        } satisfies Omit<FormulaRangeAreaArgument, "usedBounds" | "getExactLookupIndex">,
      };
    },
    getCellFormula: (targetAddress, sheetName) => {
      const targetSheetId = resolveAuditSheetId(workbook, sheetName, fromSheetId);
      if (!targetSheetId || !isSheetAddressInBounds(targetAddress)) return undefined;
      const content = workbook.sheets
        .get(targetSheetId)
        ?.cells.get(`${targetAddress.row}:${targetAddress.column}`)?.content;
      return content?.kind === "formula" ? content.formula.source : null;
    },
    getSheetIndex: (sheetName) => {
      const targetSheetId = resolveAuditSheetId(workbook, sheetName, fromSheetId);
      return targetSheetId ? (sheetIndexById.get(targetSheetId) ?? null) : null;
    },
    getSheetCount: () => orderedSheets.length,
    get3DSheetNames: (startSheet, endSheet) => {
      const ids = resolve3DSheetIds(workbook, startSheet, endSheet);
      return ids ? ids.map((id) => workbook.sheets.get(id)!.name) : null;
    },
    resolveDynamicReference: (refText, a1, baseAddress) => {
      if (typeof refText !== "string" || !refText.trim()) return failDynamic("REF");
      if (!a1) {
        const parsedR1C1 = parseR1C1Reference(refText, baseAddress ?? { row: 0, column: 0 });
        if (!parsedR1C1) return failDynamic("REF");
        const targetSheetId = resolveAuditSheetId(workbook, parsedR1C1.sheetName, fromSheetId);
        if (!targetSheetId) return failDynamic("REF");
        const norm = normalizeBounds({ start: parsedR1C1.start, end: parsedR1C1.end });
        dynamicHook?.onResolved?.(targetSheetId, norm.start, norm.end);
        return makeResolvedReference(targetSheetId, norm.start, norm.end);
      }
      const parsed = parseFormula(`=${refText}`);
      if (!parsed.ok) return failDynamic("REF");
      const expr = parsed.ast.expression;
      if (expr.kind === "reference") {
        if (expr.reference.endSheetName) return failDynamic("REF");
        const targetSheetId = resolveAuditSheetId(workbook, expr.reference.sheetName, fromSheetId);
        if (!targetSheetId) return failDynamic("REF");
        const point = { row: expr.reference.row, column: expr.reference.column };
        dynamicHook?.onResolved?.(targetSheetId, point, point);
        return makeResolvedReference(targetSheetId, point, point);
      }
      if (expr.kind === "range") {
        if (expr.range.start.endSheetName || expr.range.end.endSheetName) return failDynamic("REF");
        const targetSheetId = resolveAuditSheetId(
          workbook,
          expr.range.start.sheetName,
          fromSheetId,
        );
        if (!targetSheetId) return failDynamic("REF");
        const norm = normalizeBounds({ start: expr.range.start, end: expr.range.end });
        dynamicHook?.onResolved?.(targetSheetId, norm.start, norm.end);
        return makeResolvedReference(targetSheetId, norm.start, norm.end);
      }
      if (expr.kind === "axis-range") {
        if (expr.range.endSheetName) return failDynamic("REF");
        const targetSheetId = resolveAuditSheetId(workbook, expr.range.sheetName, fromSheetId);
        if (!targetSheetId) return failDynamic("REF");
        const start =
          expr.range.axis === "column"
            ? { row: 0, column: Math.min(expr.range.start, expr.range.end) }
            : { row: Math.min(expr.range.start, expr.range.end), column: 0 };
        const end =
          expr.range.axis === "column"
            ? { row: MAX_SHEET_ROWS - 1, column: Math.max(expr.range.start, expr.range.end) }
            : { row: Math.max(expr.range.start, expr.range.end), column: MAX_SHEET_COLUMNS - 1 };
        dynamicHook?.onResolved?.(targetSheetId, start, end);
        return makeResolvedReference(targetSheetId, start, end);
      }
      if (expr.kind === "identifier") {
        const named = getDefinedName(workbook, expr.name, fromSheetId);
        if (!named || !workbook.sheets.has(named.reference.sheetId)) return failDynamic("REF");
        const norm = normalizeBounds(named.reference);
        dynamicHook?.onResolved?.(named.reference.sheetId, norm.start, norm.end);
        return makeResolvedReference(named.reference.sheetId, norm.start, norm.end);
      }
      if (expr.kind === "structured-reference") {
        const bounds = resolveTableReferenceBounds(
          workbook,
          fromSheetId,
          expr.reference,
          baseAddress,
        );
        if (!bounds) return failDynamic("REF");
        const norm = normalizeBounds(bounds);
        dynamicHook?.onResolved?.(bounds.sheetId, norm.start, norm.end);
        return makeResolvedReference(bounds.sheetId, norm.start, norm.end);
      }
      if (expr.kind === "spill") {
        if (expr.reference.endSheetName) return failDynamic("REF");
        const targetSheetId = resolveAuditSheetId(workbook, expr.reference.sheetName, fromSheetId);
        if (!targetSheetId) return failDynamic("REF");
        const anchor = { row: expr.reference.row, column: expr.reference.column };
        const sheetEval = getSheetEvaluator(targetSheetId);
        const spillRegion = sheetEval.getSpillRegion?.(anchor);
        if (spillRegion) {
          if (spillRegion.status === "spill-error") {
            dynamicHook?.onResolved?.(targetSheetId, anchor, anchor);
            return failDynamic("REF");
          }
          const arr = sheetEval.getRuntimeValue?.(anchor);
          const norm = normalizeBounds(spillRegion.range);
          dynamicHook?.onResolved?.(targetSheetId, norm.start, norm.end);
          if (arr && isFormulaArray(arr)) {
            return makeResolvedReference(
              targetSheetId,
              norm.start,
              norm.end,
              (r, c) => arr.rows[r - anchor.row]?.[c - anchor.column] ?? null,
            );
          }
          return makeResolvedReference(targetSheetId, norm.start, norm.end);
        }
        const resolvedSpill = resolveSpillValue({
          row: anchor.row,
          column: anchor.column,
          sheetName: workbook.sheets.get(targetSheetId)!.name,
        });
        if (isFormulaError(resolvedSpill)) {
          dynamicHook?.onResolved?.(targetSheetId, anchor, anchor);
          dynamicHook?.onError?.();
          return resolvedSpill;
        }
        if (!isFormulaArray(resolvedSpill)) {
          dynamicHook?.onResolved?.(targetSheetId, anchor, anchor);
          return failDynamic("REF");
        }
        const end = {
          row: anchor.row + resolvedSpill.rows.length - 1,
          column: anchor.column + (resolvedSpill.rows[0]?.length ?? 1) - 1,
        };
        dynamicHook?.onResolved?.(targetSheetId, anchor, end);
        return makeResolvedReference(
          targetSheetId,
          anchor,
          end,
          (r, c) => resolvedSpill.rows[r - anchor.row]?.[c - anchor.column] ?? null,
        );
      }
      return failDynamic("REF");
    },
    resolveOffsetReference: (origin, rows, cols, height, width) => {
      const targetSheetId = resolveAuditSheetId(workbook, origin.sheetName, fromSheetId);
      if (!targetSheetId) return failDynamic("REF");
      if (
        !Number.isFinite(rows) ||
        !Number.isFinite(cols) ||
        (height !== undefined && !Number.isFinite(height)) ||
        (width !== undefined && !Number.isFinite(width))
      ) {
        return failDynamic("VALUE");
      }
      const norm = normalizeBounds(origin);
      const h = height === undefined ? norm.end.row - norm.start.row + 1 : Math.trunc(height);
      const w = width === undefined ? norm.end.column - norm.start.column + 1 : Math.trunc(width);
      if (h === 0 || w === 0) return failDynamic("REF");
      const baseRow = norm.start.row + Math.trunc(rows);
      const baseCol = norm.start.column + Math.trunc(cols);
      const startRow = h > 0 ? baseRow : baseRow + h + 1;
      const endRow = h > 0 ? baseRow + h - 1 : baseRow;
      const startCol = w > 0 ? baseCol : baseCol + w + 1;
      const endCol = w > 0 ? baseCol + w - 1 : baseCol;
      if (
        !isSheetAddressInBounds({ row: startRow, column: startCol }) ||
        !isSheetAddressInBounds({ row: endRow, column: endCol })
      ) {
        return failDynamic("REF");
      }
      const start = { row: startRow, column: startCol };
      const end = { row: endRow, column: endCol };
      dynamicHook?.onResolved?.(targetSheetId, start, end);
      return makeResolvedReference(targetSheetId, start, end);
    },
  };
}

function hasDynamicReferenceCall(expression: FormulaExpression): boolean {
  const stack: FormulaExpression[] = [expression];
  while (stack.length) {
    const current = stack.pop()!;
    if (current.kind === "function") {
      const name = normalizeFormulaFunctionName(current.name);
      if (name === "INDIRECT" || name === "OFFSET") return true;
      for (const arg of current.args) stack.push(arg);
    } else if (current.kind === "call") {
      stack.push(current.callee, ...current.args);
    } else if (current.kind === "union") {
      stack.push(...current.areas);
    } else if (current.kind === "unary") {
      stack.push(current.operand);
    } else if (current.kind === "binary") {
      stack.push(current.left, current.right);
    } else if (current.kind === "array") {
      for (const row of current.rows) for (const item of row) stack.push(item);
    }
  }
  return false;
}

function createDynamicTrackingRegistry(onError: () => void): FormulaFunctionRegistry {
  const indirectDef = DEFAULT_FORMULA_FUNCTION_REGISTRY.get("INDIRECT");
  const offsetDef = DEFAULT_FORMULA_FUNCTION_REGISTRY.get("OFFSET");
  return {
    get(name) {
      const normalized = normalizeFormulaFunctionName(name);
      const base = DEFAULT_FORMULA_FUNCTION_REGISTRY.get(name);
      if (!base) return undefined;
      if (
        (normalized === "INDIRECT" && base === indirectDef) ||
        (normalized === "OFFSET" && base === offsetDef)
      ) {
        return {
          metadata: base.metadata,
          evaluate: (context) => {
            const value = base.evaluate(context);
            if (isFormulaError(value)) onError();
            return value;
          },
          ...(base.selectDependencyArguments
            ? { selectDependencyArguments: base.selectDependencyArguments }
            : {}),
        };
      }
      return base;
    },
    list: () => DEFAULT_FORMULA_FUNCTION_REGISTRY.list(),
  };
}

function traceDirectPrecedentsInternal(
  workbook: Workbook,
  originSheetId: string,
  originAddress: CellAddress,
  getSheetEvaluator: (targetSheetId: string) => SheetEvaluator,
): FormulaAuditResult {
  const originSheet = workbook.sheets.get(originSheetId);
  if (!originSheet || !isSheetAddressInBounds(originAddress)) {
    return { targets: [], hasError: true };
  }
  const cell = originSheet.cells.get(`${originAddress.row}:${originAddress.column}`);
  if (cell?.content?.kind !== "formula") {
    return { targets: [], hasError: false };
  }
  const ast = getFormulaAst(cell.content.formula.source);
  if (!ast) {
    return { targets: [], hasError: true };
  }

  let hasError = false;
  const deduped = new Map<string, FormulaAuditTarget>();

  const addTarget = (targetSheetId: string, start: CellAddress, end: CellAddress): void => {
    const targetSheet = workbook.sheets.get(targetSheetId);
    if (!targetSheet) {
      hasError = true;
      return;
    }
    const range = normalizeCellRange({ start, end });
    if (!isSheetAddressInBounds(range.start) || !isSheetAddressInBounds(range.end)) {
      hasError = true;
      return;
    }
    const key = `${targetSheetId}|${range.start.row}:${range.start.column}:${range.end.row}:${range.end.column}`;
    if (deduped.has(key)) return;
    const isSingle = range.start.row === range.end.row && range.start.column === range.end.column;
    deduped.set(key, {
      sheetId: targetSheetId,
      sheetName: targetSheet.name,
      range,
      ...(isSingle ? { address: { row: range.start.row, column: range.start.column } } : {}),
      isExternal: targetSheetId !== originSheetId,
    });
  };

  const boundNames = new Set<string>();

  const resolveStaticRects = (expr: FormulaExpression): SheetRangeRect[] | null => {
    if (expr.kind === "reference") {
      if (expr.reference.endSheetName) return null;
      const targetSheetId = resolveAuditSheetId(workbook, expr.reference.sheetName, originSheetId);
      if (!targetSheetId) {
        hasError = true;
        return [];
      }
      const point = { row: expr.reference.row, column: expr.reference.column };
      return [{ sheetId: targetSheetId, start: point, end: point }];
    }
    if (expr.kind === "range") {
      if (expr.range.start.endSheetName) return null;
      const targetSheetId = resolveAuditSheetId(
        workbook,
        expr.range.start.sheetName,
        originSheetId,
      );
      if (!targetSheetId) {
        hasError = true;
        return [];
      }
      const norm = normalizeBounds({ start: expr.range.start, end: expr.range.end });
      return [{ sheetId: targetSheetId, start: norm.start, end: norm.end }];
    }
    if (expr.kind === "axis-range") {
      if (expr.range.endSheetName) return null;
      const targetSheetId = resolveAuditSheetId(workbook, expr.range.sheetName, originSheetId);
      if (!targetSheetId) {
        hasError = true;
        return [];
      }
      const start =
        expr.range.axis === "column"
          ? { row: 0, column: Math.min(expr.range.start, expr.range.end) }
          : { row: Math.min(expr.range.start, expr.range.end), column: 0 };
      const end =
        expr.range.axis === "column"
          ? { row: MAX_SHEET_ROWS - 1, column: Math.max(expr.range.start, expr.range.end) }
          : { row: Math.max(expr.range.start, expr.range.end), column: MAX_SHEET_COLUMNS - 1 };
      return [{ sheetId: targetSheetId, start, end }];
    }
    if (expr.kind === "identifier") {
      if (boundNames.has(normalizeLexicalIdentifierName(expr.name))) return null;
      const named = getDefinedName(workbook, expr.name, originSheetId);
      if (!named) {
        hasError = true;
        return [];
      }
      const norm = normalizeBounds(named.reference);
      return [{ sheetId: named.reference.sheetId, start: norm.start, end: norm.end }];
    }
    if (expr.kind === "structured-reference") {
      const bounds = resolveTableReferenceBounds(
        workbook,
        originSheetId,
        expr.reference,
        originAddress,
      );
      if (!bounds) {
        hasError = true;
        return [];
      }
      const norm = normalizeBounds(bounds);
      return [{ sheetId: bounds.sheetId, start: norm.start, end: norm.end }];
    }
    if (expr.kind === "union") {
      const areas: SheetRangeRect[] = [];
      for (const area of expr.areas) {
        const resolved = resolveStaticRects(area);
        if (!resolved) return null;
        areas.push(...resolved);
      }
      return areas;
    }
    if (expr.kind === "binary" && expr.operator === " ") {
      const left = resolveStaticRects(expr.left);
      const right = resolveStaticRects(expr.right);
      if (!left || !right) return null;
      const intersected: SheetRangeRect[] = [];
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
      if (!intersected.length) hasError = true;
      return intersected;
    }
    return null;
  };

  const visit = (current: FormulaExpression): void => {
    if (current.kind === "error") {
      if (current.code === "REF") hasError = true;
      return;
    }
    if (current.kind === "reference") {
      const point = { row: current.reference.row, column: current.reference.column };
      if (current.reference.endSheetName && current.reference.sheetName) {
        const sheetIds = resolve3DSheetIds(
          workbook,
          current.reference.sheetName,
          current.reference.endSheetName,
        );
        if (!sheetIds) {
          hasError = true;
          return;
        }
        for (const targetSheetId of sheetIds) addTarget(targetSheetId, point, point);
        return;
      }
      const targetSheetId = resolveAuditSheetId(
        workbook,
        current.reference.sheetName,
        originSheetId,
      );
      if (!targetSheetId) {
        hasError = true;
        return;
      }
      addTarget(targetSheetId, point, point);
      return;
    }
    if (current.kind === "spill") {
      if (current.reference.endSheetName) {
        hasError = true;
        return;
      }
      const targetSheetId = resolveAuditSheetId(
        workbook,
        current.reference.sheetName,
        originSheetId,
      );
      if (!targetSheetId) {
        hasError = true;
        return;
      }
      const anchor = { row: current.reference.row, column: current.reference.column };
      const sheetEval = getSheetEvaluator(targetSheetId);
      let spillRegion = sheetEval.getSpillRegion?.(anchor);
      if (!spillRegion) {
        const fallbackEval = createWorkbookEvaluator(workbook, targetSheetId);
        spillRegion = fallbackEval.getSpillRegion?.(anchor);
      }
      if (spillRegion?.status === "spilled") {
        addTarget(targetSheetId, spillRegion.range.start, spillRegion.range.end);
      } else {
        hasError = true;
        addTarget(targetSheetId, anchor, anchor);
      }
      return;
    }
    if (current.kind === "range") {
      const norm = normalizeBounds({ start: current.range.start, end: current.range.end });
      if (current.range.start.endSheetName && current.range.start.sheetName) {
        const sheetIds = resolve3DSheetIds(
          workbook,
          current.range.start.sheetName,
          current.range.start.endSheetName,
        );
        if (!sheetIds) {
          hasError = true;
          return;
        }
        for (const targetSheetId of sheetIds) addTarget(targetSheetId, norm.start, norm.end);
        return;
      }
      const targetSheetId = resolveAuditSheetId(
        workbook,
        current.range.start.sheetName,
        originSheetId,
      );
      if (!targetSheetId) {
        hasError = true;
        return;
      }
      addTarget(targetSheetId, norm.start, norm.end);
      return;
    }
    if (current.kind === "axis-range") {
      const start =
        current.range.axis === "column"
          ? { row: 0, column: Math.min(current.range.start, current.range.end) }
          : { row: Math.min(current.range.start, current.range.end), column: 0 };
      const end =
        current.range.axis === "column"
          ? { row: MAX_SHEET_ROWS - 1, column: Math.max(current.range.start, current.range.end) }
          : {
              row: Math.max(current.range.start, current.range.end),
              column: MAX_SHEET_COLUMNS - 1,
            };
      if (current.range.endSheetName && current.range.sheetName) {
        const sheetIds = resolve3DSheetIds(
          workbook,
          current.range.sheetName,
          current.range.endSheetName,
        );
        if (!sheetIds) {
          hasError = true;
          return;
        }
        for (const targetSheetId of sheetIds) addTarget(targetSheetId, start, end);
        return;
      }
      const targetSheetId = resolveAuditSheetId(workbook, current.range.sheetName, originSheetId);
      if (!targetSheetId) {
        hasError = true;
        return;
      }
      addTarget(targetSheetId, start, end);
      return;
    }
    if (current.kind === "structured-reference") {
      const bounds = resolveTableReferenceBounds(
        workbook,
        originSheetId,
        current.reference,
        originAddress,
      );
      if (!bounds) {
        hasError = true;
        return;
      }
      addTarget(bounds.sheetId, bounds.start, bounds.end);
      return;
    }
    if (current.kind === "identifier") {
      if (boundNames.has(normalizeLexicalIdentifierName(current.name))) return;
      const named = getDefinedName(workbook, current.name, originSheetId);
      if (!named) {
        hasError = true;
        return;
      }
      addTarget(named.reference.sheetId, named.reference.start, named.reference.end);
      return;
    }
    if (current.kind === "array") {
      for (const row of current.rows) for (const item of row) visit(item);
      return;
    }
    if (current.kind === "union") {
      for (const area of current.areas) visit(area);
      return;
    }
    if (current.kind === "unary") {
      if (current.operator === "@") {
        const rects = resolveStaticRects(current.operand);
        if (rects !== null) {
          if (rects.length === 1) {
            const { sheetId: rectSheetId, start, end } = rects[0]!;
            let point: CellAddress | null = null;
            if (start.row === end.row && start.column === end.column) {
              point = start;
            } else if (start.column === end.column) {
              if (originAddress.row >= start.row && originAddress.row <= end.row) {
                point = { row: originAddress.row, column: start.column };
              }
            } else if (start.row === end.row) {
              if (originAddress.column >= start.column && originAddress.column <= end.column) {
                point = { row: start.row, column: originAddress.column };
              }
            }
            if (point) addTarget(rectSheetId, point, point);
            else hasError = true;
          } else {
            hasError = true;
          }
          return;
        }
      }
      visit(current.operand);
      return;
    }
    if (current.kind === "binary") {
      if (current.operator === " ") {
        const rects = resolveStaticRects(current);
        if (rects !== null) {
          for (const rect of rects) addTarget(rect.sheetId, rect.start, rect.end);
          return;
        }
      }
      visit(current.left);
      visit(current.right);
      return;
    }
    if (current.kind === "call") {
      visit(current.callee);
      for (const arg of current.args) visit(arg);
      return;
    }
    if (current.kind !== "function") return;
    const name = normalizeFormulaFunctionName(current.name);
    if (name === "LET") {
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
        for (const arg of current.args) visit(arg);
      }
      return;
    }
    if (name === "LAMBDA") {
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
    if (name === "ISOMITTED") return;
    for (const arg of current.args) visit(arg);
  };

  visit(ast.expression);

  if (hasDynamicReferenceCall(ast.expression)) {
    const resolver = createWorkbookFormulaResolver(workbook, originSheetId, getSheetEvaluator, {
      onResolved: (targetSheetId, start, end) => addTarget(targetSheetId, start, end),
      onError: () => {
        hasError = true;
      },
    });
    const registry = createDynamicTrackingRegistry(() => {
      hasError = true;
    });
    evaluateFormulaRuntimeAst(ast, resolver, {
      registry,
      dateSystem: workbook.dateSystem,
      address: originAddress,
    });
  }

  return { targets: [...deduped.values()], hasError };
}

/**
 * Resolves all direct precedents of the formula at `(sheetId, address)`, including
 * A1 references, ranges, whole-axis ranges, `A1#` spills, 3D sheet spans, defined names,
 * structured table references, and live `INDIRECT`/`OFFSET` dynamic reads.
 */
export function traceFormulaPrecedents(
  workbook: Workbook,
  sheetId: string,
  address: CellAddress,
  evaluator?: SheetEvaluator,
): FormulaAuditResult {
  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);
  return traceDirectPrecedentsInternal(workbook, sheetId, address, getSheetEvaluator);
}

/**
 * Finds all formula cells across every sheet in `workbook` whose static or live-evaluated
 * precedent targets include `(sheetId, address)`, grouped cleanly per sheet.
 */
export function traceFormulaDependents(
  workbook: Workbook,
  sheetId: string,
  address: CellAddress,
  evaluator?: SheetEvaluator,
): FormulaAuditResult {
  if (!workbook.sheets.has(sheetId) || !isSheetAddressInBounds(address)) {
    return { targets: [], hasError: true };
  }
  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);
  const targets: FormulaAuditTarget[] = [];

  for (const candidateSheet of workbook.sheets.values()) {
    const formulaCells: CellAddress[] = [];
    for (const [key, cell] of candidateSheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const parsed = parseCellKey(key);
      if (parsed) formulaCells.push(parsed);
    }
    formulaCells.sort((left, right) => left.row - right.row || left.column - right.column);

    for (const candidateAddress of formulaCells) {
      const precedents = traceDirectPrecedentsInternal(
        workbook,
        candidateSheet.id,
        candidateAddress,
        getSheetEvaluator,
      );
      if (
        precedents.targets.some(
          (target) => target.sheetId === sheetId && isCellInRange(address, target.range),
        )
      ) {
        targets.push({
          sheetId: candidateSheet.id,
          sheetName: candidateSheet.name,
          range: {
            start: { row: candidateAddress.row, column: candidateAddress.column },
            end: { row: candidateAddress.row, column: candidateAddress.column },
          },
          address: { row: candidateAddress.row, column: candidateAddress.column },
          isExternal: candidateSheet.id !== sheetId,
        });
      }
    }
  }

  return { targets, hasError: false };
}

/** Collects sheet-local precedent ranges for Go To Special (`direct` or transitive `all`). */
export function collectGoToPrecedentRanges(
  workbook: Workbook,
  sheetId: string,
  selection: CellRange,
  scope: "direct" | "all",
  evaluator?: SheetEvaluator,
): CellRange[] {
  const sheet = workbook.sheets.get(sheetId);
  if (!sheet) return [];
  const normalizedSelection = normalizeCellRange(selection);
  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);

  const seedCells: CellAddress[] = [];
  for (const [key, cell] of sheet.cells) {
    if (cell.content?.kind !== "formula") continue;
    const addr = parseCellKey(key);
    if (addr && isCellInRange(addr, normalizedSelection)) seedCells.push(addr);
  }
  seedCells.sort((left, right) => left.row - left.row || left.column - right.column);
  if (!seedCells.length) return [];

  const collected = new Map<string, CellRange>();
  const addSheetRange = (range: CellRange) => {
    const norm = normalizeCellRange(range);
    const key = `${norm.start.row}:${norm.start.column}:${norm.end.row}:${norm.end.column}`;
    if (!collected.has(key)) collected.set(key, norm);
  };

  if (scope === "direct") {
    for (const seed of seedCells) {
      const res = traceDirectPrecedentsInternal(workbook, sheetId, seed, getSheetEvaluator);
      for (const target of res.targets) {
        if (target.sheetId === sheetId) addSheetRange(target.range);
      }
    }
    return [...collected.values()];
  }

  const visitedFormulas = new Set<string>();
  const queue: Array<{ sheetId: string; address: CellAddress }> = seedCells.map((address) => ({
    sheetId,
    address,
  }));
  for (const item of queue) {
    visitedFormulas.add(`${item.sheetId}|${item.address.row}:${item.address.column}`);
  }

  while (queue.length) {
    const current = queue.shift()!;
    const res = traceDirectPrecedentsInternal(
      workbook,
      current.sheetId,
      current.address,
      getSheetEvaluator,
    );
    for (const target of res.targets) {
      if (target.sheetId === sheetId) addSheetRange(target.range);
      const targetSheet = workbook.sheets.get(target.sheetId);
      if (!targetSheet) continue;
      for (const [key, cell] of targetSheet.cells) {
        if (cell.content?.kind !== "formula") continue;
        const addr = parseCellKey(key);
        if (!addr || !isCellInRange(addr, target.range)) continue;
        const visitKey = `${target.sheetId}|${addr.row}:${addr.column}`;
        if (!visitedFormulas.has(visitKey)) {
          visitedFormulas.add(visitKey);
          queue.push({ sheetId: target.sheetId, address: addr });
        }
      }
      const targetEval = getSheetEvaluator(target.sheetId);
      for (const projection of targetEval.getSpillProjections?.() ?? []) {
        if (!isCellInRange(projection.address, target.range)) continue;
        const visitKey = `${target.sheetId}|${projection.root.row}:${projection.root.column}`;
        if (!visitedFormulas.has(visitKey)) {
          visitedFormulas.add(visitKey);
          queue.push({ sheetId: target.sheetId, address: projection.root });
        }
      }
    }
  }

  return [...collected.values()];
}

/** Collects sheet-local dependent formula ranges for Go To Special (`direct` or transitive `all`). */
export function collectGoToDependentRanges(
  workbook: Workbook,
  sheetId: string,
  selection: CellRange,
  scope: "direct" | "all",
  evaluator?: SheetEvaluator,
): CellRange[] {
  if (!workbook.sheets.has(sheetId)) return [];
  const normalizedSelection = normalizeCellRange(selection);
  const getSheetEvaluator = createSheetEvaluatorLookup(workbook, sheetId, evaluator);

  const allFormulas: Array<{
    sheetId: string;
    address: CellAddress;
    precedents: FormulaAuditTarget[];
  }> = [];
  for (const candidateSheet of workbook.sheets.values()) {
    if (scope === "direct" && candidateSheet.id !== sheetId) continue;
    for (const [key, cell] of candidateSheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const addr = parseCellKey(key);
      if (!addr) continue;
      const res = traceDirectPrecedentsInternal(
        workbook,
        candidateSheet.id,
        addr,
        getSheetEvaluator,
      );
      allFormulas.push({ sheetId: candidateSheet.id, address: addr, precedents: res.targets });
    }
  }

  const collected = new Map<string, CellRange>();
  const addSheetCell = (addr: CellAddress) => {
    const key = `${addr.row}:${addr.column}`;
    if (!collected.has(key)) {
      collected.set(key, {
        start: { row: addr.row, column: addr.column },
        end: { row: addr.row, column: addr.column },
      });
    }
  };

  if (scope === "direct") {
    for (const entry of allFormulas) {
      if (
        entry.precedents.some(
          (target) =>
            target.sheetId === sheetId && doRangesIntersect(target.range, normalizedSelection),
        )
      ) {
        addSheetCell(entry.address);
      }
    }
    return [...collected.values()];
  }

  const visited = new Set<string>();
  const activeRanges: Array<{ sheetId: string; range: CellRange }> = [
    { sheetId, range: normalizedSelection },
  ];

  while (activeRanges.length) {
    const batch = activeRanges.splice(0, activeRanges.length);
    for (const entry of allFormulas) {
      const visitKey = `${entry.sheetId}|${entry.address.row}:${entry.address.column}`;
      if (visited.has(visitKey)) continue;
      const matches = entry.precedents.some((target) =>
        batch.some(
          (item) => target.sheetId === item.sheetId && doRangesIntersect(target.range, item.range),
        ),
      );
      if (!matches) continue;
      visited.add(visitKey);
      if (entry.sheetId === sheetId) addSheetCell(entry.address);
      const cellRange = { start: entry.address, end: entry.address };
      activeRanges.push({ sheetId: entry.sheetId, range: cellRange });
      const spillRegion = getSheetEvaluator(entry.sheetId).getSpillRegion?.(entry.address);
      if (spillRegion?.status === "spilled") {
        activeRanges.push({ sheetId: entry.sheetId, range: spillRegion.range });
      }
    }
  }

  return [...collected.values()];
}
