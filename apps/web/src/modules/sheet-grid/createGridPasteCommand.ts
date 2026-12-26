import { normalizeCellRange } from "@sheetcraft/core/coordinates";
import { translateCellSparkline } from "@sheetcraft/core/sparklines";
import {
  createBatchCommandsCommand,
  createBatchSetCellContentsCommand,
  createMergeCellsCommand,
  createMoveCellRangeCommand,
  createPasteCellContentsCommand,
  createSetCellNotesCommand,
  createSetSheetDataValidationsCommand,
  createSetSheetDimensionSizesCommand,
  createUnmergeCellsCommand,
  subtractSheetDataValidation,
  type CellContentChange,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import {
  applyPasteSpecialOperation,
  buildPasteLinkFormula,
  clearConditionalFormatRanges,
  copyConditionalFormatRules,
  getCellMatrixSize,
  translateCellContentForCopy,
  type PasteSpecialOperation,
  type PasteSpecialWhat,
} from "@sheetcraft/core/clipboard";
import {
  cloneConditionalFormatRule,
  mapConditionalFormatFormulas,
  type ConditionalFormatStyle,
  type SheetConditionalFormatRule,
} from "@sheetcraft/core/conditional-formatting";
import {
  isFormulaError,
  translateFormulaForCopy,
  type CellContent,
  type FormulaValue,
} from "@sheetcraft/core/formula";
import { parseCellContent } from "@sheetcraft/core/input";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import { cloneCellStyle, type CellStyle } from "@sheetcraft/core/style";
import {
  cloneCellContent,
  createSheetEvaluator,
  getCellContent,
  getCellStyle,
  MAX_COLUMN_WIDTH,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  MIN_COLUMN_WIDTH,
  type CellAddress,
  type CellNamedStyleBinding,
  type CellNote,
  type CellRange,
  type Sheet,
  type SheetDataValidation,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import {
  createGridClipboardRowVisibility,
  MAX_GRID_CLIPBOARD_CELLS,
  rangeTouchesHiddenClipboardRows,
  rangeIntersectsMergedCells,
  rangeSplitsMergedCells,
} from "./gridClipboardRows";
import type { GridClipboardFeedback, GridPastePayload, GridPastePlan } from "./useGridClipboard";

export class GridPasteError extends Error {
  readonly reason: GridClipboardFeedback;

  constructor(reason: GridClipboardFeedback) {
    super(`Grid paste: ${reason}`);
    this.name = "GridPasteError";
    this.reason = reason;
  }
}

type ValidatedPlan = {
  rows: number[];
  rowCount: number;
  columnCount: number;
};

type ValidatedSourceContext = {
  sourceRange: CellRange;
  sourceRows?: number[];
  contentsSize: { rowCount: number; columnCount: number };
  origRowCount: number;
  origColCount: number;
  transpose: boolean;
  getSourceAddress: (rowIndex: number, columnIndex: number) => CellAddress | undefined;
};

const CELL_BORDER_KEYS = [
  "borderTop",
  "borderRight",
  "borderBottom",
  "borderLeft",
  "borderDiagonalUp",
  "borderDiagonalDown",
] as const;

const CELL_BORDER_KEY_SET = new Set<string>(CELL_BORDER_KEYS);

function isCellAddress(value: CellAddress): boolean {
  return (
    Number.isSafeInteger(value.row) &&
    Number.isSafeInteger(value.column) &&
    value.row >= 0 &&
    value.row < MAX_SHEET_ROWS &&
    value.column >= 0 &&
    value.column < MAX_SHEET_COLUMNS
  );
}

function isStrictlyIncreasingRows(rows: readonly number[]): boolean {
  return rows.every(
    (row, index) =>
      Number.isSafeInteger(row) &&
      row >= 0 &&
      row < MAX_SHEET_ROWS &&
      (index === 0 || row > rows[index - 1]!),
  );
}

function validatePlan(plan: GridPastePlan): ValidatedPlan {
  let size: { rowCount: number; columnCount: number };
  try {
    size = getCellMatrixSize(plan.values);
  } catch {
    throw new GridPasteError("rangeMismatch");
  }
  if (size.rowCount * size.columnCount > MAX_GRID_CLIPBOARD_CELLS) {
    throw new GridPasteError("rangeTooLarge");
  }
  if (
    !isCellAddress(plan.anchor) ||
    !isCellAddress(plan.range.start) ||
    !isCellAddress(plan.range.end)
  ) {
    throw new GridPasteError("rangeMismatch");
  }
  const range = normalizeCellRange(plan.range);
  if (
    range.start.row !== plan.range.start.row ||
    range.start.column !== plan.range.start.column ||
    range.end.row !== plan.range.end.row ||
    range.end.column !== plan.range.end.column ||
    plan.anchor.column !== range.start.column ||
    range.end.column !== plan.anchor.column + size.columnCount - 1
  ) {
    throw new GridPasteError("rangeMismatch");
  }

  const rows = plan.rows
    ? [...plan.rows]
    : Array.from({ length: size.rowCount }, (_, row) => plan.anchor.row + row);
  if (
    rows.length !== size.rowCount ||
    !isStrictlyIncreasingRows(rows) ||
    plan.anchor.row !== rows[0] ||
    range.start.row !== rows[0] ||
    range.end.row !== rows.at(-1)
  ) {
    throw new GridPasteError("rangeMismatch");
  }
  if (!plan.rows && range.end.row !== plan.anchor.row + size.rowCount - 1) {
    throw new GridPasteError("rangeMismatch");
  }
  return { rows, ...size };
}

function assertMatrixShape(
  matrix: readonly (readonly unknown[])[] | undefined,
  size: { rowCount: number; columnCount: number },
): void {
  if (
    !matrix ||
    matrix.length !== size.rowCount ||
    matrix.some((row) => row.length !== size.columnCount)
  ) {
    throw new GridPasteError("rangeMismatch");
  }
}

function ensureVisibleTargets(
  visibility: ReturnType<typeof createGridClipboardRowVisibility>,
  rows: readonly number[],
): void {
  if (rows.some((row) => !visibility.isRowVisible(row))) {
    throw new GridPasteError("rangeMismatch");
  }
}

function ensureNoSplitMergedRange(sheet: Sheet, range: CellRange): void {
  if (rangeSplitsMergedCells(sheet, range)) {
    throw new GridPasteError("mergedRangeUnsupported");
  }
}

function buildDestinationMerges(
  plan: ValidatedPlan,
  anchor: CellAddress,
  relativeMerges: readonly CellRange[] | undefined,
): CellRange[] {
  if (!relativeMerges?.length) return [];
  let unitRows = 0;
  let unitCols = 0;
  for (const m of relativeMerges) {
    unitRows = Math.max(unitRows, m.end.row + 1);
    unitCols = Math.max(unitCols, m.end.column + 1);
  }
  // If single tile, emit each merge at anchor offset; otherwise tile only when dimensions divide evenly.
  const tileRowStep = unitRows > 0 && plan.rowCount > unitRows ? unitRows : plan.rowCount;
  const tileColStep = unitCols > 0 && plan.columnCount > unitCols ? unitCols : plan.columnCount;
  const result: CellRange[] = [];
  for (let rOff = 0; rOff + unitRows <= plan.rowCount; rOff += tileRowStep) {
    for (let cOff = 0; cOff + unitCols <= plan.columnCount; cOff += tileColStep) {
      for (const m of relativeMerges) {
        result.push({
          start: {
            row: anchor.row + rOff + m.start.row,
            column: anchor.column + cOff + m.start.column,
          },
          end: { row: anchor.row + rOff + m.end.row, column: anchor.column + cOff + m.end.column },
        });
      }
    }
  }
  return result;
}

function toLiteralContent(value: string | number | boolean | null): CellContent | null {
  return value === null ? null : { kind: "literal", value };
}

function toPastedContent(
  sheet: Sheet,
  address: CellAddress,
  value: string | number | boolean | null,
  rawText: string | undefined,
): CellContent | null {
  if (rawText !== undefined && isTextCellNumberFormat(getCellStyle(sheet, address)?.numberFormat)) {
    return parseCellContent(rawText, { asText: true });
  }
  return toLiteralContent(value);
}

function targetAddress(
  plan: GridPastePlan,
  rows: readonly number[],
  row: number,
  column: number,
): CellAddress {
  return { row: rows[row]!, column: plan.anchor.column + column };
}

function isPhysicalRectangle(plan: GridPastePlan, rows: readonly number[]): boolean {
  return rows.every((row, index) => row === plan.anchor.row + index);
}

function resolveSourceContext(
  sourceRangeInput: CellRange,
  sourceRowsInput: readonly number[] | undefined,
  contents: readonly (readonly (CellContent | null)[])[] | undefined,
  transpose: boolean,
): ValidatedSourceContext {
  const sourceRange = normalizeCellRange(sourceRangeInput);
  const sourceRows = sourceRowsInput ? [...sourceRowsInput] : undefined;
  if (
    !isCellAddress(sourceRange.start) ||
    !isCellAddress(sourceRange.end) ||
    sourceRange.start.row !== sourceRangeInput.start.row ||
    sourceRange.end.row !== sourceRangeInput.end.row ||
    sourceRange.start.column !== sourceRangeInput.start.column ||
    sourceRange.end.column !== sourceRangeInput.end.column
  ) {
    throw new GridPasteError("rangeMismatch");
  }
  const origRowCount = sourceRows
    ? sourceRows.length
    : sourceRange.end.row - sourceRange.start.row + 1;
  const origColCount = sourceRange.end.column - sourceRange.start.column + 1;
  if (
    origRowCount <= 0 ||
    origColCount <= 0 ||
    (sourceRows &&
      (!isStrictlyIncreasingRows(sourceRows) ||
        sourceRows.some((row) => row < sourceRange.start.row || row > sourceRange.end.row)))
  ) {
    throw new GridPasteError("rangeMismatch");
  }
  let contentsSize: { rowCount: number; columnCount: number };
  if (contents) {
    try {
      contentsSize = getCellMatrixSize(contents);
    } catch {
      throw new GridPasteError("rangeMismatch");
    }
    if (contentsSize.rowCount * contentsSize.columnCount > MAX_GRID_CLIPBOARD_CELLS) {
      throw new GridPasteError("rangeTooLarge");
    }
    if (transpose) {
      if (contentsSize.rowCount < origColCount || contentsSize.columnCount < origRowCount) {
        throw new GridPasteError("rangeMismatch");
      }
    } else if (
      contentsSize.rowCount !== origRowCount ||
      contentsSize.columnCount !== origColCount
    ) {
      throw new GridPasteError("rangeMismatch");
    }
  } else {
    contentsSize = transpose
      ? { rowCount: origColCount, columnCount: origRowCount }
      : { rowCount: origRowCount, columnCount: origColCount };
  }
  return {
    sourceRange,
    sourceRows,
    contentsSize,
    origRowCount,
    origColCount,
    transpose,
    getSourceAddress(rowIndex, columnIndex) {
      const rIdx = rowIndex % contentsSize.rowCount;
      const cIdx = columnIndex % contentsSize.columnCount;
      if (transpose) {
        if (rIdx >= origColCount || cIdx >= origRowCount) return undefined;
        return {
          row: sourceRows?.[cIdx] ?? sourceRange.start.row + cIdx,
          column: sourceRange.start.column + rIdx,
        };
      }
      return {
        row: sourceRows?.[rIdx] ?? sourceRange.start.row + rIdx,
        column: sourceRange.start.column + cIdx,
      };
    },
  };
}

function isSourceCellBlank(
  payload: GridPastePayload,
  rowIndex: number,
  columnIndex: number,
): boolean {
  if ("contents" in payload && payload.contents) {
    const size = getCellMatrixSize(payload.contents);
    return (
      (payload.contents[rowIndex % size.rowCount]?.[columnIndex % size.columnCount] ?? null) ===
      null
    );
  }
  const value = payload.plan.values[rowIndex]?.[columnIndex] ?? null;
  const rawText =
    "rawTextValues" in payload ? payload.rawTextValues?.[rowIndex]?.[columnIndex] : undefined;
  return value === null && (rawText === undefined || rawText === "");
}

function mergeStylePreservingDestBorders(
  srcStyle: CellStyle | null | undefined,
  destStyle: CellStyle | undefined,
): CellStyle | null {
  const next: CellStyle = {};
  if (srcStyle) {
    for (const [key, value] of Object.entries(srcStyle)) {
      if (value !== undefined && !CELL_BORDER_KEY_SET.has(key)) {
        Object.assign(next, { [key]: value });
      }
    }
  }
  if (destStyle) {
    for (const key of CELL_BORDER_KEYS) {
      const value = destStyle[key];
      if (value !== undefined) {
        Object.assign(next, { [key]: { ...value } });
      }
    }
  }
  const cloned = cloneCellStyle(next);
  return cloned && Object.keys(cloned).length > 0 ? cloned : null;
}

function stripBorderFromNamedStyle(
  binding: CellNamedStyleBinding | null | undefined,
): CellNamedStyleBinding | null {
  if (!binding) return null;
  const includes = binding.includes.filter((inc) => inc !== "border");
  if (includes.length === 0) return null;
  const overrides = binding.overrides?.filter((key) => !CELL_BORDER_KEY_SET.has(key));
  return {
    styleId: binding.styleId,
    includes,
    ...(overrides?.length ? { overrides } : {}),
  };
}

function stripBorderFromConditionalRule(
  rule: SheetConditionalFormatRule,
): SheetConditionalFormatRule | null {
  const nextStyle: ConditionalFormatStyle = {};
  for (const [key, value] of Object.entries(rule.style)) {
    if (value !== undefined && !CELL_BORDER_KEY_SET.has(key)) {
      Object.assign(nextStyle, { [key]: value });
    }
  }
  const allowEmpty =
    rule.stopIfTrue === true ||
    rule.condition.kind === "dataBar" ||
    rule.condition.kind === "colorScale" ||
    rule.condition.kind === "iconSet";
  if (!allowEmpty && Object.keys(nextStyle).length === 0) {
    return null;
  }
  return { ...rule, style: nextStyle };
}

function coalesceCellsToRanges(cells: readonly CellAddress[]): CellRange[] {
  if (cells.length === 0) return [];
  const sorted = [...cells].sort(
    (left, right) => left.row - right.row || left.column - right.column,
  );
  const ranges: CellRange[] = [];
  let activeBySpan = new Map<string, CellRange>();
  let index = 0;
  while (index < sorted.length) {
    const row = sorted[index]!.row;
    const rowSpans: Array<{ startCol: number; endCol: number }> = [];
    while (index < sorted.length && sorted[index]!.row === row) {
      const startCol = sorted[index]!.column;
      let endCol = startCol;
      index += 1;
      while (
        index < sorted.length &&
        sorted[index]!.row === row &&
        sorted[index]!.column <= endCol + 1
      ) {
        endCol = Math.max(endCol, sorted[index]!.column);
        index += 1;
      }
      rowSpans.push({ startCol, endCol });
    }
    const nextActive = new Map<string, CellRange>();
    for (const span of rowSpans) {
      const spanKey = `${span.startCol}:${span.endCol}`;
      const existing = activeBySpan.get(spanKey);
      if (existing && existing.end.row === row - 1) {
        existing.end.row = row;
        nextActive.set(spanKey, existing);
      } else {
        const rect: CellRange = {
          start: { row, column: span.startCol },
          end: { row, column: span.endCol },
        };
        ranges.push(rect);
        nextActive.set(spanKey, rect);
      }
    }
    activeBySpan = nextActive;
  }
  return ranges;
}

function getTargetCuts(
  payload: GridPastePayload,
  plan: ValidatedPlan,
  skipBlanks: boolean,
): CellRange[] {
  if (!skipBlanks) {
    if (!payload.plan.rows) return [payload.plan.range];
    return coalesceCellsToRanges(
      plan.rows.flatMap((row) =>
        Array.from({ length: plan.columnCount }, (_, col) => ({
          row,
          column: payload.plan.anchor.column + col,
        })),
      ),
    );
  }
  const activeCells: CellAddress[] = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      activeCells.push(targetAddress(payload.plan, plan.rows, rowIndex, colIndex));
    }
  }
  return coalesceCellsToRanges(activeCells);
}

function isAddressInRange(address: CellAddress, range: CellRange): boolean {
  const normalized = normalizeCellRange(range);
  return (
    address.row >= normalized.start.row &&
    address.row <= normalized.end.row &&
    address.column >= normalized.start.column &&
    address.column <= normalized.end.column
  );
}

function copyConditionalFormatRulesSpecial(
  rules: readonly SheetConditionalFormatRule[],
  payload: GridPastePayload,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext,
  existingIds: readonly string[],
  skipBlanks: boolean,
  stripBorders: boolean,
): SheetConditionalFormatRule[] {
  const ids = new Set(existingIds);
  return rules.flatMap((rule) => {
    const matchedTargets: CellAddress[] = [];
    for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
      for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
        if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
        const srcAddress = sourceCtx.getSourceAddress(rowIndex, colIndex);
        if (!srcAddress) continue;
        if (rule.ranges.some((range) => isAddressInRange(srcAddress, range))) {
          matchedTargets.push(targetAddress(payload.plan, plan.rows, rowIndex, colIndex));
        }
      }
    }
    const ranges = coalesceCellsToRanges(matchedTargets);
    if (!ranges.length) return [];
    let index = 1;
    let id = `${rule.id}-copy-${index}`;
    while (ids.has(id)) id = `${rule.id}-copy-${++index}`;
    ids.add(id);
    const anchor = { ...ranges[0]!.start };
    const copy = cloneConditionalFormatRule(rule);
    const translated = mapConditionalFormatFormulas(copy, (formula) =>
      translateFormulaForCopy(formula, {
        row: anchor.row - rule.anchor.row,
        column: anchor.column - rule.anchor.column,
      }),
    );
    const finalized: SheetConditionalFormatRule = { ...translated, id, ranges, anchor };
    if (stripBorders) {
      const stripped = stripBorderFromConditionalRule(finalized);
      return stripped ? [stripped] : [];
    }
    return [finalized];
  });
}

function cloneDataValidationRule(rule: SheetDataValidation): SheetDataValidation {
  return {
    ...rule,
    range: normalizeCellRange(rule.range),
    ...(rule.list ? { list: [...rule.list] } : {}),
  };
}

function buildNextDataValidations(
  sheet: Sheet,
  capturedRules: readonly SheetDataValidation[],
  payload: GridPastePayload,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext,
  skipBlanks: boolean,
): SheetDataValidation[] {
  const existingRules = (sheet.dataValidations ?? []).map(cloneDataValidationRule);
  const cuts = getTargetCuts(payload, plan, skipBlanks);
  const ids = new Set(existingRules.map((rule) => rule.id));
  let remaining = existingRules;
  for (const cut of cuts) {
    const normalizedCut = normalizeCellRange(cut);
    remaining = remaining.flatMap((rule) => {
      const nr = normalizeCellRange(rule.range);
      const overlaps =
        nr.start.row <= normalizedCut.end.row &&
        nr.end.row >= normalizedCut.start.row &&
        nr.start.column <= normalizedCut.end.column &&
        nr.end.column >= normalizedCut.start.column;
      if (!overlaps) return [rule];
      ids.delete(rule.id);
      return subtractSheetDataValidation(rule, normalizedCut, ids);
    });
  }

  const copied: SheetDataValidation[] = [];
  for (const rule of capturedRules) {
    const matchedTargets: CellAddress[] = [];
    for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
      for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
        if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
        const srcAddress = sourceCtx.getSourceAddress(rowIndex, colIndex);
        if (!srcAddress) continue;
        if (isAddressInRange(srcAddress, rule.range)) {
          matchedTargets.push(targetAddress(payload.plan, plan.rows, rowIndex, colIndex));
        }
      }
    }
    const targetRanges = coalesceCellsToRanges(matchedTargets);
    const sourceAnchor = normalizeCellRange(rule.range).start;
    for (const targetRange of targetRanges) {
      let suffix = 1;
      let id = `${rule.id}-copy-${suffix}`;
      while (ids.has(id)) id = `${rule.id}-copy-${++suffix}`;
      ids.add(id);
      const delta = {
        row: targetRange.start.row - sourceAnchor.row,
        column: targetRange.start.column - sourceAnchor.column,
      };
      copied.push({
        ...cloneDataValidationRule(rule),
        id,
        range: targetRange,
        ...(rule.formula1 === undefined
          ? {}
          : { formula1: translateFormulaForCopy(rule.formula1, delta) }),
        ...(rule.formula2 === undefined
          ? {}
          : { formula2: translateFormulaForCopy(rule.formula2, delta) }),
      });
    }
  }
  return [...copied, ...remaining];
}

function getTranslatedContentForCell(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "all" }>,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext | undefined,
  rowIndex: number,
  columnIndex: number,
): CellContent | null {
  const target = targetAddress(payload.plan, plan.rows, rowIndex, columnIndex);
  if (!payload.contents || !sourceCtx) {
    return toPastedContent(
      sheet,
      target,
      payload.plan.values[rowIndex]?.[columnIndex] ?? null,
      payload.rawTextValues?.[rowIndex]?.[columnIndex],
    );
  }
  const content =
    payload.contents[rowIndex % sourceCtx.contentsSize.rowCount]?.[
      columnIndex % sourceCtx.contentsSize.columnCount
    ] ?? null;
  const srcAddr = sourceCtx.getSourceAddress(rowIndex, columnIndex);
  if (!srcAddr) return content ? cloneCellContent(content) : null;
  return translateCellContentForCopy(content, srcAddr, target);
}

function resolveCombinedCellContent(
  sheet: Sheet,
  evaluator: SheetEvaluator | undefined,
  address: CellAddress,
  translatedContent: CellContent | null,
  sourceComputedValue: FormulaValue,
  operation: PasteSpecialOperation,
): CellContent | null {
  if (operation === "none") return translatedContent;
  const evalInstance = evaluator ?? createSheetEvaluator(sheet);
  const destContent = getCellContent(sheet, address);
  const destEvaluated = evalInstance.getComputedValue(address);
  const translatedFormula =
    translatedContent?.kind === "formula" ? translatedContent.formula.source : undefined;
  return applyPasteSpecialOperation(
    destContent,
    destEvaluated,
    { content: translatedContent, value: sourceComputedValue },
    operation,
    translatedFormula,
  );
}

function resolveSourceComputedValue(
  payload: Extract<GridPastePayload, { kind: "all" | "values" }>,
  translatedContent: CellContent | null,
  rowIndex: number,
  columnIndex: number,
): FormulaValue {
  if (payload.computedValues) {
    return payload.computedValues[rowIndex]?.[columnIndex] ?? null;
  }
  if (translatedContent?.kind === "error") {
    return { ...translatedContent.error };
  }
  if (translatedContent?.kind === "literal") {
    return translatedContent.value;
  }
  return payload.plan.values[rowIndex]?.[columnIndex] ?? null;
}

function buildColumnWidthsCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "all" }>,
  plan: ValidatedPlan,
): WorkbookCommand {
  if (payload.special?.transpose) {
    throw new GridPasteError("pasteRejected");
  }
  if (!payload.columnWidths || payload.columnWidths.length === 0) {
    throw new GridPasteError("pasteRejected");
  }
  if (plan.columnCount % payload.columnWidths.length !== 0) {
    throw new GridPasteError("rangeMismatch");
  }
  const widthChanges = Array.from({ length: plan.columnCount }, (_, colIndex) => {
    const size = payload.columnWidths![colIndex % payload.columnWidths!.length]!;
    if (!Number.isInteger(size) || size < MIN_COLUMN_WIDTH || size > MAX_COLUMN_WIDTH) {
      throw new GridPasteError("pasteRejected");
    }
    return { index: payload.plan.anchor.column + colIndex, size };
  });
  return createSetSheetDimensionSizesCommand(sheet.id, "column", widthChanges);
}

function buildNotesCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "all" }>,
  plan: ValidatedPlan,
  skipBlanks: boolean,
): WorkbookCommand {
  assertMatrixShape(payload.notes, plan);
  const changes: Array<{ address: CellAddress; note: CellNote | null }> = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      changes.push({
        address: targetAddress(payload.plan, plan.rows, rowIndex, colIndex),
        note: payload.notes![rowIndex]![colIndex] ?? null,
      });
    }
  }
  return changes.length > 0
    ? createSetCellNotesCommand(sheet.id, changes)
    : createBatchCommandsCommand([], sheet.id);
}

function buildPasteLinkCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "all" }>,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext | undefined,
  skipBlanks: boolean,
): WorkbookCommand {
  if (!sourceCtx) {
    throw new GridPasteError("pasteRejected");
  }
  const sheetName =
    payload.sourceSheetId === sheet.id ? sheet.name : (payload.sourceSheetName ?? sheet.name);
  const isCrossSheet =
    payload.sourceSheetId !== undefined ? payload.sourceSheetId !== sheet.id : false;
  const changes: CellContentChange[] = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      const origSrc = sourceCtx.getSourceAddress(rowIndex, colIndex);
      if (!origSrc) continue;
      changes.push({
        sheetId: sheet.id,
        address: targetAddress(payload.plan, plan.rows, rowIndex, colIndex),
        content: {
          kind: "formula",
          formula: { source: buildPasteLinkFormula(sheetName, isCrossSheet, origSrc) },
        },
      });
    }
  }
  return createBatchSetCellContentsCommand(changes);
}

function buildValuesPasteCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "values" }>,
  plan: ValidatedPlan,
  evaluator: SheetEvaluator | undefined,
  operation: PasteSpecialOperation,
  skipBlanks: boolean,
): WorkbookCommand {
  if (!payload.plan.preserveHiddenRows && !skipBlanks && operation === "none") {
    return createPasteCellContentsCommand(
      sheet.id,
      payload.plan.anchor,
      payload.plan.values.map((row, rowIndex) =>
        row.map((value, columnIndex) =>
          toPastedContent(
            sheet,
            targetAddress(payload.plan, plan.rows, rowIndex, columnIndex),
            value,
            payload.rawTextValues?.[rowIndex]?.[columnIndex],
          ),
        ),
      ),
    );
  }
  const changes: CellContentChange[] = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      const address = targetAddress(payload.plan, plan.rows, rowIndex, colIndex);
      const planValue = payload.plan.values[rowIndex]![colIndex]!;
      const rawText = payload.rawTextValues?.[rowIndex]?.[colIndex];
      let content: CellContent | null;
      if (operation === "none") {
        content = toPastedContent(sheet, address, planValue, rawText);
      } else {
        const computedVal = payload.computedValues
          ? (payload.computedValues[rowIndex]?.[colIndex] ?? null)
          : planValue;
        const valContent: CellContent | null = isFormulaError(computedVal)
          ? { kind: "error", error: { ...computedVal } }
          : toLiteralContent(planValue);
        content = resolveCombinedCellContent(
          sheet,
          evaluator,
          address,
          valContent,
          computedVal,
          operation,
        );
      }
      changes.push({ sheetId: sheet.id, address, content });
    }
  }
  return createBatchSetCellContentsCommand(changes);
}

function buildFormatsPasteCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "formats" }>,
  plan: ValidatedPlan,
  skipBlanks: boolean,
): WorkbookCommand {
  assertMatrixShape(payload.styles, plan);
  if (payload.namedStyles) assertMatrixShape(payload.namedStyles, plan);
  if (!payload.plan.preserveHiddenRows && !skipBlanks) {
    return createPasteCellContentsCommand(
      sheet.id,
      payload.plan.anchor,
      Array.from({ length: plan.rowCount }, (_, row) =>
        Array.from({ length: plan.columnCount }, (_, column) =>
          getCellContent(sheet, targetAddress(payload.plan, plan.rows, row, column)),
        ),
      ),
      {
        styles: payload.styles,
        ...(payload.namedStyles ? { namedStyles: payload.namedStyles } : {}),
      },
    );
  }
  const changes: CellContentChange[] = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      const address = targetAddress(payload.plan, plan.rows, rowIndex, colIndex);
      changes.push({
        sheetId: sheet.id,
        address,
        content: getCellContent(sheet, address),
        style: payload.styles[rowIndex]?.[colIndex] ?? null,
        ...(payload.namedStyles
          ? { namedStyle: payload.namedStyles[rowIndex]?.[colIndex] ?? null }
          : {}),
      });
    }
  }
  return createBatchSetCellContentsCommand(changes, {
    reconcileBorders: !payload.plan.preserveHiddenRows && !skipBlanks,
  });
}

function buildAllOrFormulasPasteCommand(
  sheet: Sheet,
  payload: Extract<GridPastePayload, { kind: "all" }>,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext | undefined,
  evaluator: SheetEvaluator | undefined,
  what: PasteSpecialWhat,
  operation: PasteSpecialOperation,
  skipBlanks: boolean,
): WorkbookCommand {
  const formulasOnly = what === "formulas";
  const exceptBorders = what === "all-except-borders";
  if (!formulasOnly) {
    if (payload.styles) assertMatrixShape(payload.styles, plan);
    if (payload.namedStyles) assertMatrixShape(payload.namedStyles, plan);
    if (payload.hyperlinks) assertMatrixShape(payload.hyperlinks, plan);
    if (payload.notes) assertMatrixShape(payload.notes, plan);
    if (payload.sparklines) assertMatrixShape(payload.sparklines, plan);
  }

  if (
    !formulasOnly &&
    !exceptBorders &&
    !skipBlanks &&
    operation === "none" &&
    !payload.plan.preserveHiddenRows
  ) {
    const contents = Array.from({ length: plan.rowCount }, (_, row) =>
      Array.from({ length: plan.columnCount }, (_, col) =>
        getTranslatedContentForCell(sheet, payload, plan, sourceCtx, row, col),
      ),
    );
    const sparklines = payload.sparklines?.map((row, rowIndex) =>
      row.map((sparkline, columnIndex) => {
        const srcAddr = sourceCtx?.getSourceAddress(rowIndex, columnIndex);
        if (!srcAddr) return sparkline;
        const target = targetAddress(payload.plan, plan.rows, rowIndex, columnIndex);
        return (
          translateCellSparkline(sparkline, {
            row: target.row - srcAddr.row,
            column: target.column - srcAddr.column,
          }) ?? null
        );
      }),
    );
    return createPasteCellContentsCommand(
      sheet.id,
      payload.plan.anchor,
      contents,
      payload.styles || payload.namedStyles || payload.hyperlinks || payload.notes || sparklines
        ? {
            ...(payload.styles ? { styles: payload.styles } : {}),
            ...(payload.namedStyles ? { namedStyles: payload.namedStyles } : {}),
            ...(payload.hyperlinks ? { hyperlinks: payload.hyperlinks } : {}),
            ...(payload.notes ? { notes: payload.notes } : {}),
            ...(sparklines ? { sparklines } : {}),
          }
        : undefined,
    );
  }

  const changes: CellContentChange[] = [];
  for (let rowIndex = 0; rowIndex < plan.rowCount; rowIndex += 1) {
    for (let colIndex = 0; colIndex < plan.columnCount; colIndex += 1) {
      if (skipBlanks && isSourceCellBlank(payload, rowIndex, colIndex)) continue;
      const address = targetAddress(payload.plan, plan.rows, rowIndex, colIndex);
      const translatedContent = getTranslatedContentForCell(
        sheet,
        payload,
        plan,
        sourceCtx,
        rowIndex,
        colIndex,
      );
      const sourceComputedValue = resolveSourceComputedValue(
        payload,
        translatedContent,
        rowIndex,
        colIndex,
      );
      const content = resolveCombinedCellContent(
        sheet,
        evaluator,
        address,
        translatedContent,
        sourceComputedValue,
        operation,
      );
      if (formulasOnly) {
        changes.push({ sheetId: sheet.id, address, content });
        continue;
      }
      const rawStyle = payload.styles?.[rowIndex]?.[colIndex] ?? null;
      const style = exceptBorders
        ? mergeStylePreservingDestBorders(
            rawStyle,
            getCellStyle(sheet, address) as CellStyle | undefined,
          )
        : rawStyle;
      const rawNamedStyle = payload.namedStyles?.[rowIndex]?.[colIndex] ?? null;
      const namedStyle = exceptBorders ? stripBorderFromNamedStyle(rawNamedStyle) : rawNamedStyle;
      const srcAddr = sourceCtx?.getSourceAddress(rowIndex, colIndex);
      const rawSparkline = payload.sparklines?.[rowIndex]?.[colIndex];
      const sparkline =
        rawSparkline !== undefined
          ? srcAddr
            ? (translateCellSparkline(rawSparkline, {
                row: address.row - srcAddr.row,
                column: address.column - srcAddr.column,
              }) ?? null)
            : rawSparkline
          : undefined;
      changes.push({
        sheetId: sheet.id,
        address,
        content,
        ...(payload.styles || exceptBorders ? { style } : {}),
        ...(payload.namedStyles ? { namedStyle } : {}),
        ...(payload.hyperlinks
          ? { hyperlink: payload.hyperlinks[rowIndex]?.[colIndex] ?? null }
          : {}),
        ...(payload.notes ? { note: payload.notes[rowIndex]?.[colIndex] ?? null } : {}),
        ...(sparkline !== undefined ? { sparkline } : {}),
      });
    }
  }
  return createBatchSetCellContentsCommand(changes, {
    reconcileBorders:
      !formulasOnly && !exceptBorders && !skipBlanks && !payload.plan.preserveHiddenRows,
  });
}

function createCellPasteCommand(
  sheet: Sheet,
  payload: GridPastePayload,
  plan: ValidatedPlan,
  sourceCtx: ValidatedSourceContext | undefined,
  evaluator?: SheetEvaluator,
): WorkbookCommand {
  const visibility = createGridClipboardRowVisibility(sheet, evaluator);
  ensureVisibleTargets(visibility, plan.rows);
  const special = payload.special;
  const what: PasteSpecialWhat = special?.what ?? payload.kind;
  const operation: PasteSpecialOperation = special?.operation ?? "none";
  const skipBlanks = Boolean(special?.skipBlanks);

  if (what === "column-widths" && payload.kind === "all" && !special?.link) {
    return buildColumnWidthsCommand(sheet, payload, plan);
  }

  ensureNoSplitMergedRange(sheet, payload.plan.range);
  const incomingMerges = "mergedRanges" in payload ? payload.mergedRanges : undefined;
  const canReplaceTargetMerges =
    !sheet.properties.protected &&
    !special?.link &&
    !special?.transpose &&
    !payload.plan.rows &&
    !(payload.kind === "all" && payload.moveSource && !special) &&
    (what === "all" || what === "all-except-borders" || what === "formats") &&
    Boolean(incomingMerges?.length);
  if (
    (rangeIntersectsMergedCells(sheet, payload.plan.range) && !canReplaceTargetMerges) ||
    ((payload.plan.rows || special?.transpose) && Boolean(incomingMerges?.length))
  ) {
    throw new GridPasteError("mergedRangeUnsupported");
  }
  if (payload.kind !== "formats" && "rawTextValues" in payload && payload.rawTextValues) {
    assertMatrixShape(payload.rawTextValues, plan);
  }
  if ("computedValues" in payload && payload.computedValues) {
    assertMatrixShape(payload.computedValues, plan);
  }
  if (!payload.plan.preserveHiddenRows && !isPhysicalRectangle(payload.plan, plan.rows)) {
    throw new GridPasteError("rangeMismatch");
  }

  if (payload.kind === "all" && payload.moveSource && !special) {
    ensureNoSplitMergedRange(sheet, payload.moveSource);
    const source = normalizeCellRange(payload.moveSource);
    if (
      !isPhysicalRectangle(payload.plan, plan.rows) ||
      rangeTouchesHiddenClipboardRows(visibility, payload.moveSource) ||
      rangeTouchesHiddenClipboardRows(visibility, payload.plan.range)
    ) {
      throw new GridPasteError("filteredCutUnsupported");
    }
    if (
      source.start.row !== payload.moveSource.start.row ||
      source.start.column !== payload.moveSource.start.column ||
      source.end.row !== payload.moveSource.end.row ||
      source.end.column !== payload.moveSource.end.column ||
      source.end.row - source.start.row + 1 !== plan.rowCount ||
      source.end.column - source.start.column + 1 !== plan.columnCount
    ) {
      throw new GridPasteError("rangeMismatch");
    }
    const sourceHasMerges = rangeIntersectsMergedCells(sheet, payload.moveSource);
    const targetHasMerges = rangeIntersectsMergedCells(sheet, payload.plan.range);
    const destMerges = buildDestinationMerges(plan, payload.plan.anchor, payload.mergedRanges);
    if (!sourceHasMerges && !targetHasMerges && destMerges.length === 0) {
      return createMoveCellRangeCommand(sheet.id, payload.moveSource, payload.plan.anchor);
    }
    const steps: WorkbookCommand[] = [];
    if (sourceHasMerges) steps.push(createUnmergeCellsCommand(sheet.id, payload.moveSource));
    if (targetHasMerges) steps.push(createUnmergeCellsCommand(sheet.id, payload.plan.range));
    steps.push(createMoveCellRangeCommand(sheet.id, payload.moveSource, payload.plan.anchor));
    for (const merge of destMerges) {
      steps.push(createMergeCellsCommand(sheet.id, merge, "all"));
    }
    return createBatchCommandsCommand(steps, sheet.id);
  }

  if (payload.kind === "all" && special?.link) {
    return buildPasteLinkCommand(sheet, payload, plan, sourceCtx, skipBlanks);
  }

  if (payload.kind === "all" && what === "notes") {
    return buildNotesCommand(sheet, payload, plan, skipBlanks);
  }

  if (payload.kind === "all" && what === "validations") {
    if (!sourceCtx) {
      throw new GridPasteError("pasteRejected");
    }
    const nextValidations = buildNextDataValidations(
      sheet,
      payload.dataValidations ?? [],
      payload,
      plan,
      sourceCtx,
      skipBlanks,
    );
    return createSetSheetDataValidationsCommand(sheet.id, nextValidations);
  }

  if (payload.kind === "values" || what === "values") {
    return buildValuesPasteCommand(
      sheet,
      payload as Extract<GridPastePayload, { kind: "values" }>,
      plan,
      evaluator,
      operation,
      skipBlanks,
    );
  }

  if (payload.kind === "formats" || what === "formats") {
    return buildFormatsPasteCommand(
      sheet,
      payload as Extract<GridPastePayload, { kind: "formats" }>,
      plan,
      skipBlanks,
    );
  }

  return buildAllOrFormulasPasteCommand(
    sheet,
    payload as Extract<GridPastePayload, { kind: "all" }>,
    plan,
    sourceCtx,
    evaluator,
    what,
    operation,
    skipBlanks,
  );
}

/** Keeps copied document rules and cell contents in one undoable transaction. */
export function createGridPasteCommand(
  sheet: Sheet,
  payload: GridPastePayload,
  evaluator?: SheetEvaluator,
): WorkbookCommand {
  const plan = validatePlan(payload.plan);
  const special = payload.special;
  const transpose = Boolean(special?.transpose);
  const skipBlanks = Boolean(special?.skipBlanks);
  const sourceRange = "sourceRange" in payload ? payload.sourceRange : undefined;
  const sourceRows = "sourceRows" in payload ? payload.sourceRows : undefined;
  const contents = "contents" in payload ? payload.contents : undefined;
  const sourceCtx = sourceRange
    ? resolveSourceContext(sourceRange, sourceRows, contents, transpose)
    : undefined;

  let command = createCellPasteCommand(sheet, payload, plan, sourceCtx, evaluator);
  if (sheet.properties.protected && command.type === "setCellContents") {
    // Content paste on a protected form retains destination formatting and lock state.
    return {
      type: "setCellContents",
      changes: command.changes.map(({ sheetId, address, content }) => ({
        sheetId,
        address,
        content,
      })),
    };
  }

  const what: PasteSpecialWhat = special?.what ?? payload.kind;
  const copiesRules =
    !sheet.properties.protected &&
    !special?.link &&
    (what === "all" || what === "all-except-borders" || what === "formats");

  if (
    copiesRules &&
    command.type === "setCellContents" &&
    "conditionalFormats" in payload &&
    payload.conditionalFormats !== undefined &&
    sourceCtx
  ) {
    const existingRules = sheet.conditionalFormats ?? [];
    if (!transpose && !skipBlanks) {
      const cuts = payload.plan.rows
        ? plan.rows.map((row) => ({
            start: { row, column: payload.plan.range.start.column },
            end: { row, column: payload.plan.range.end.column },
          }))
        : [payload.plan.range];
      const remaining = clearConditionalFormatRanges(existingRules, cuts);
      let copied = copyConditionalFormatRules(
        payload.conditionalFormats,
        sourceCtx.sourceRange,
        payload.plan.range,
        {
          sourceRows: sourceCtx.sourceRows,
          destinationRows: plan.rows,
          existingIds: existingRules.map((rule) => rule.id),
        },
      );
      if (what === "all-except-borders") {
        copied = copied
          .map(stripBorderFromConditionalRule)
          .filter((rule): rule is SheetConditionalFormatRule => rule !== null);
      }
      command = {
        ...command,
        conditionalFormats: [{ sheetId: sheet.id, rules: [...copied, ...remaining] }],
      };
    } else {
      const cuts = getTargetCuts(payload, plan, skipBlanks);
      const remaining = clearConditionalFormatRanges(existingRules, cuts);
      const copied = copyConditionalFormatRulesSpecial(
        payload.conditionalFormats,
        payload,
        plan,
        sourceCtx,
        existingRules.map((rule) => rule.id),
        skipBlanks,
        what === "all-except-borders",
      );
      command = {
        ...command,
        conditionalFormats: [{ sheetId: sheet.id, rules: [...copied, ...remaining] }],
      };
    }
  }

  const copiesValidations =
    !sheet.properties.protected &&
    !special?.link &&
    (what === "all" || what === "all-except-borders") &&
    payload.kind === "all" &&
    !payload.moveSource &&
    payload.dataValidations !== undefined &&
    sourceCtx !== undefined;

  const copiesMerges =
    !sheet.properties.protected &&
    !special?.link &&
    !special?.transpose &&
    !payload.plan.rows &&
    !(payload.kind === "all" && payload.moveSource && !special) &&
    (what === "all" || what === "all-except-borders" || what === "formats");
  const relativeMerges = "mergedRanges" in payload ? payload.mergedRanges : undefined;
  const destMerges = copiesMerges
    ? buildDestinationMerges(plan, payload.plan.anchor, relativeMerges)
    : [];
  const shouldUnmergeTarget =
    copiesMerges && destMerges.length > 0 && rangeIntersectsMergedCells(sheet, payload.plan.range);

  const steps: WorkbookCommand[] = [];
  if (shouldUnmergeTarget) steps.push(createUnmergeCellsCommand(sheet.id, payload.plan.range));
  steps.push(command);
  if (copiesValidations) {
    const nextValidations = buildNextDataValidations(
      sheet,
      payload.dataValidations ?? [],
      payload,
      plan,
      sourceCtx,
      skipBlanks,
    );
    if (JSON.stringify(sheet.dataValidations ?? []) !== JSON.stringify(nextValidations)) {
      steps.push(createSetSheetDataValidationsCommand(sheet.id, nextValidations));
    }
  }
  for (const merge of destMerges) {
    steps.push(createMergeCellsCommand(sheet.id, merge, "all"));
  }
  return steps.length === 1 ? steps[0]! : createBatchCommandsCommand(steps, sheet.id);
}
