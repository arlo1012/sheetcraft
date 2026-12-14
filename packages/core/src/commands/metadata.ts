import {
  doMergedCellRangesIntersect,
  MergedCellRangeResolver,
  normalizeMergedCellRange,
  validateMergedCellRanges,
} from "../merged-cells.js";
import { normalizeSheetFilterForSheet } from "../sheet-metadata.js";
import { cloneCellSparkline } from "../sparklines.js";
import {
  areCellContentsEqual,
  cloneCellContent,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  cloneCellNote,
  createCellKey,
  createSheetEvaluator,
  createWorkbookEvaluator,
  getCellContent,
  getCellStyle,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  normalizeCellContent,
  normalizeCellStyleForBinding,
  type Cell,
  type CellAddress,
  type CellRange,
  type FreezePanes,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "../workbook.js";
import {
  areCellStylesEqual,
  cloneCellStyle,
  MAX_CELL_STYLE_PATCH_CELLS,
  type CellStyle,
} from "../style.js";
import { formatCellNumberValue } from "../number-format.js";
import { isFormulaError, type CellContent } from "../formula/types.js";
import type {
  CellMergeMode,
  MergeCellsCommand,
  MoveCellRangeDeltaCell,
  RestoreMergedCellsCommand,
  SetSheetFreezePanesCommand,
  UnmergeCellsCommand,
} from "./contracts.js";
import {
  assertCellAddress,
  assertCellRange,
  getSheetOrThrow,
  invalidCommandPayload,
  normalizeRange,
  parseCellKey,
  validateCommandPayload,
} from "./helpers.js";

function cloneAddress(address: CellAddress): CellAddress {
  return { row: address.row, column: address.column };
}

function cloneRange(range: CellRange): CellRange {
  return { start: cloneAddress(range.start), end: cloneAddress(range.end) };
}

function cloneFreezePanes(freezePanes: FreezePanes): FreezePanes {
  return { rows: freezePanes.rows || 0, columns: freezePanes.columns || 0 };
}

function validateFreezePanes(value: unknown): FreezePanes {
  if (!value || typeof value !== "object") throw new TypeError("Expected frozen pane boundaries.");
  const freezePanes = value as FreezePanes;
  if (
    !Number.isInteger(freezePanes.rows) ||
    freezePanes.rows < 0 ||
    freezePanes.rows > MAX_SHEET_ROWS ||
    !Number.isInteger(freezePanes.columns) ||
    freezePanes.columns < 0 ||
    freezePanes.columns > MAX_SHEET_COLUMNS
  ) {
    throw new RangeError("Frozen pane boundaries are outside the sheet.");
  }
  return cloneFreezePanes(freezePanes);
}

function assertFreezePanesDoNotCutMerges(
  mergedCells: readonly CellRange[],
  freezePanes: FreezePanes,
): void {
  for (const rawRange of mergedCells) {
    const range = normalizeMergedCellRange(rawRange);
    if (
      (range.start.row < freezePanes.rows && range.end.row >= freezePanes.rows) ||
      (range.start.column < freezePanes.columns && range.end.column >= freezePanes.columns)
    ) {
      throw new RangeError("A frozen pane boundary cannot cut through a merged cell range.");
    }
  }
}

function captureDeltaCell(address: CellAddress, cell: Cell | undefined): MoveCellRangeDeltaCell {
  return {
    address: cloneAddress(address),
    content: cell?.content ? cloneCellContent(cell.content) : null,
    style: cloneCellStyle(cell?.style) ?? null,
    namedStyle: cloneCellNamedStyleBinding(cell?.namedStyle) ?? null,
    hyperlink: cloneCellHyperlink(cell?.hyperlink) ?? null,
    note: cloneCellNote(cell?.note) ?? null,
    sparkline: cloneCellSparkline(cell?.sparkline) ?? null,
  };
}

function areMergedCellListsEqual(left: readonly CellRange[], right: readonly CellRange[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (range, index) =>
        range.start.row === right[index]!.start.row &&
        range.start.column === right[index]!.start.column &&
        range.end.row === right[index]!.end.row &&
        range.end.column === right[index]!.end.column,
    )
  );
}

function isCellMatchingSnapshot(cell: Cell | undefined, snapshot: MoveCellRangeDeltaCell): boolean {
  return (
    areCellContentsEqual(cell?.content, snapshot.content ?? undefined) &&
    areCellStylesEqual(cell?.style, snapshot.style ?? undefined) &&
    JSON.stringify(cell?.namedStyle ?? null) === JSON.stringify(snapshot.namedStyle) &&
    JSON.stringify(cell?.hyperlink ?? null) === JSON.stringify(snapshot.hyperlink) &&
    JSON.stringify(cell?.note ?? null) === JSON.stringify(snapshot.note) &&
    JSON.stringify(cell?.sparkline ?? null) === JSON.stringify(snapshot.sparkline)
  );
}

type MergePerimeter = Pick<CellStyle, "borderTop" | "borderRight" | "borderBottom" | "borderLeft">;
type MergeCandidate = {
  range: CellRange;
  anchorCell?: Cell;
  existingCells: Array<{ key: string; address: CellAddress; cell: Cell }>;
  perimeter: MergePerimeter;
  topColumn: number;
  rightRow: number;
  bottomColumn: number;
  leftRow: number;
};

function mergeRangeKey(range: CellRange): string {
  return `${range.start.row}:${range.start.column}:${range.end.row}:${range.end.column}`;
}

function createMergeCandidate(range: CellRange): MergeCandidate {
  return {
    range,
    existingCells: [],
    perimeter: {},
    topColumn: Number.POSITIVE_INFINITY,
    rightRow: Number.POSITIVE_INFINITY,
    bottomColumn: Number.POSITIVE_INFINITY,
    leftRow: Number.POSITIVE_INFINITY,
  };
}

function collectMergedPerimeter(
  candidate: MergeCandidate,
  key: string,
  address: CellAddress,
  cell: Cell,
): void {
  const { row, column } = address;
  const { range, perimeter } = candidate;
  candidate.existingCells.push({ key, address, cell });
  if (row === range.start.row && column === range.start.column) candidate.anchorCell = cell;
  const style = cell.style;
  if (row === range.start.row && column < candidate.topColumn && style?.borderTop) {
    perimeter.borderTop = { ...style.borderTop };
    candidate.topColumn = column;
  }
  if (column === range.end.column && row < candidate.rightRow && style?.borderRight) {
    perimeter.borderRight = { ...style.borderRight };
    candidate.rightRow = row;
  }
  if (row === range.end.row && column < candidate.bottomColumn && style?.borderBottom) {
    perimeter.borderBottom = { ...style.borderBottom };
    candidate.bottomColumn = column;
  }
  if (column === range.start.column && row < candidate.leftRow && style?.borderLeft) {
    perimeter.borderLeft = { ...style.borderLeft };
    candidate.leftRow = row;
  }
}

export function createSetSheetFreezePanesCommand(
  sheetId: string,
  freezePanes: FreezePanes,
): SetSheetFreezePanesCommand {
  return { type: "setSheetFreezePanes", sheetId, freezePanes: cloneFreezePanes(freezePanes) };
}

export function createMergeCellsCommand(
  sheetId: string,
  range: CellRange,
  mode: CellMergeMode = "all",
  locale?: string,
): MergeCellsCommand {
  const normalized = normalizeRange(range);
  assertCellRange(normalized);
  const normalizedMode = normalizeCellMergeMode(mode);
  const normalizedLocale = normalizeContentLocale(locale);
  return {
    type: "mergeCells",
    sheetId,
    range: cloneRange(normalized),
    ...(normalizedMode === "all" ? {} : { mode: normalizedMode }),
    ...(normalizedMode === "content" && normalizedLocale ? { locale: normalizedLocale } : {}),
  };
}

export function createUnmergeCellsCommand(sheetId: string, range: CellRange): UnmergeCellsCommand {
  const normalized = normalizeRange(range);
  assertCellRange(normalized);
  return { type: "unmergeCells", sheetId, range: cloneRange(normalized) };
}

export function applySetSheetFreezePanesCommand(
  workbook: Workbook,
  command: SetSheetFreezePanesCommand,
): SetSheetFreezePanesCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const freezePanes = validateCommandPayload("freezePanes", command.freezePanes, () =>
    validateFreezePanes(command.freezePanes),
  );
  validateCommandPayload("freezePanes", command.freezePanes, () =>
    assertFreezePanesDoNotCutMerges(sheet.mergedCells, freezePanes),
  );
  if (
    sheet.freezePanes.rows === freezePanes.rows &&
    sheet.freezePanes.columns === freezePanes.columns
  ) {
    return null;
  }
  const previous = cloneFreezePanes(sheet.freezePanes);
  sheet.freezePanes = freezePanes;
  return createSetSheetFreezePanesCommand(command.sheetId, previous);
}

export function applyMergeCellsCommand(
  workbook: Workbook,
  command: MergeCellsCommand,
): RestoreMergedCellsCommand | null {
  const normalized = validateCommandPayload("range", command.range, () => {
    const range = normalizeRange(command.range);
    assertCellRange(range);
    return normalizeMergedCellRange(range);
  });
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const mode = validateCommandPayload("mode", command.mode, () =>
    normalizeCellMergeMode(command.mode),
  );
  const locale = validateCommandPayload("locale", command.locale, () =>
    normalizeContentLocale(command.locale),
  );
  assertSupportedMergeModeRange(normalized, mode);
  const ranges = getCellMergeModeRanges(
    sheet,
    normalized,
    mode,
    createWorkbookEvaluator(workbook, sheet.id),
  );
  if (!ranges.length) return null;
  const nextMergedCells = validateMergePlan(sheet, ranges, command.range);
  const mergedContent =
    mode === "content" ? getMergedContentText(workbook, sheet, normalized, locale) : undefined;

  const candidates = new Map<string, MergeCandidate>(
    ranges.map((range) => [mergeRangeKey(range), createMergeCandidate(range)]),
  );
  let totalArea = 0;
  for (const range of ranges) {
    totalArea +=
      (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
    if (totalArea > sheet.cells.size) break;
  }
  if (totalArea <= sheet.cells.size) {
    for (const range of ranges) {
      const candidate = candidates.get(mergeRangeKey(range))!;
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        for (let column = range.start.column; column <= range.end.column; column += 1) {
          const address = { row, column };
          const key = createCellKey(address);
          const cell = sheet.cells.get(key);
          if (cell) collectMergedPerimeter(candidate, key, address, cell);
        }
      }
    }
  } else {
    const resolver = new MergedCellRangeResolver(ranges);
    for (const [key, cell] of sheet.cells) {
      const address = parseCellKey(key);
      const range = resolver.getRangeAtAddress(address);
      if (!range) continue;
      const candidate = candidates.get(mergeRangeKey(range));
      if (!candidate) throw new Error("Missing merge candidate.");
      collectMergedPerimeter(candidate, key, address, cell);
    }
  }

  const previousMergedCells = sheet.mergedCells.map(cloneRange);
  const deltaCells: MoveCellRangeDeltaCell[] = [];
  const anchorWrites: Array<{ key: string; cell: Cell | undefined }> = [];
  const subordinateDeletes: string[] = [];

  for (const candidate of candidates.values()) {
    const anchor = candidate.range.start;
    const anchorKey = createCellKey(anchor);
    for (const existing of candidate.existingCells) {
      deltaCells.push(captureDeltaCell(existing.address, existing.cell));
      if (existing.key !== anchorKey) subordinateDeletes.push(existing.key);
    }

    const existingAnchor = candidate.anchorCell;
    const isPrimaryAnchor =
      anchor.row === normalized.start.row && anchor.column === normalized.start.column;
    let content: CellContent | undefined =
      existingAnchor?.content !== undefined ? cloneCellContent(existingAnchor.content) : undefined;
    if (mode === "content" && isPrimaryAnchor) {
      content = mergedContent ? { kind: "literal", value: mergedContent } : undefined;
    }

    const namedStyle = cloneCellNamedStyleBinding(existingAnchor?.namedStyle);
    const {
      borderTop: _top,
      borderRight: _right,
      borderBottom: _bottom,
      borderLeft: _left,
      ...restStyle
    } = existingAnchor?.style ?? {};
    const rawStyle: CellStyle = {
      ...restStyle,
      ...candidate.perimeter,
      ...(mode === "center" && isPrimaryAnchor ? { horizontalAlign: "center" as const } : {}),
    };
    const style = normalizeCellStyleForBinding(
      Object.keys(rawStyle).length > 0 ? rawStyle : undefined,
      namedStyle,
    );
    const hyperlink = cloneCellHyperlink(existingAnchor?.hyperlink);
    const note = cloneCellNote(existingAnchor?.note);
    const sparkline = cloneCellSparkline(existingAnchor?.sparkline);

    const nextCell: Cell | undefined =
      content !== undefined || style || namedStyle || hyperlink || note || sparkline
        ? {
            ...(content === undefined ? {} : { content }),
            ...(style ? { style } : {}),
            ...(namedStyle ? { namedStyle } : {}),
            ...(hyperlink ? { hyperlink } : {}),
            ...(note ? { note } : {}),
            ...(sparkline ? { sparkline } : {}),
          }
        : undefined;

    if (!existingAnchor && nextCell) {
      deltaCells.push(captureDeltaCell(anchor, undefined));
    }
    if (existingAnchor || nextCell) {
      anchorWrites.push({ key: anchorKey, cell: nextCell });
    }
  }

  sheet.mergedCells = nextMergedCells;
  for (const key of subordinateDeletes) sheet.cells.delete(key);
  for (const write of anchorWrites) {
    if (write.cell) sheet.cells.set(write.key, write.cell);
    else sheet.cells.delete(write.key);
  }

  return {
    type: "restoreMergedCells",
    sheetId: command.sheetId,
    mergedCells: previousMergedCells,
    ...(deltaCells.length ? { cells: deltaCells } : {}),
  };
}

function normalizeCellMergeMode(value: unknown): CellMergeMode {
  if (value === undefined) return "all";
  if (
    value === "all" ||
    value === "center" ||
    value === "same-columns" ||
    value === "same-rows" ||
    value === "content" ||
    value === "across"
  ) {
    return value;
  }
  throw new TypeError("Cell merge mode is invalid.");
}

function normalizeContentLocale(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim())
    throw new TypeError("Merge content locale must be a non-empty string.");
  return value;
}

/** Returns false when the mode has no mergeable ranges or violates sheet metadata constraints. */
export function getCellMergeModeAvailability(
  sheet: Sheet,
  range: CellRange,
  mode: CellMergeMode,
  evaluator: SheetEvaluator = createSheetEvaluator(sheet),
): boolean {
  try {
    const normalized = normalizeMergedCellRange(normalizeRange(range));
    const normalizedMode = normalizeCellMergeMode(mode);
    assertSupportedMergeModeRange(normalized, normalizedMode);
    const ranges = getCellMergeModeRanges(sheet, normalized, normalizedMode, evaluator);
    if (!ranges.length) return false;
    validateMergePlan(sheet, ranges, range);
    return true;
  } catch {
    return false;
  }
}

function getCellMergeModeRanges(
  sheet: Sheet,
  range: CellRange,
  mode: CellMergeMode,
  evaluator: SheetEvaluator,
): CellRange[] {
  if (mode === "all" || mode === "center" || mode === "content") {
    if (mode === "content") assertNoCellImages(sheet, range);
    return [range];
  }
  if (mode === "across") {
    if (range.start.column === range.end.column) return [];
    assertNoCellImages(sheet, range);
    return Array.from({ length: range.end.row - range.start.row + 1 }, (_, offset) => ({
      start: { row: range.start.row + offset, column: range.start.column },
      end: { row: range.start.row + offset, column: range.end.column },
    }));
  }
  const vertical = mode === "same-columns";
  if (vertical ? range.start.row === range.end.row : range.start.column === range.end.column)
    return [];
  assertNoCellImages(sheet, range);
  const ranges: CellRange[] = [];
  const outerStart = vertical ? range.start.column : range.start.row;
  const outerEnd = vertical ? range.end.column : range.end.row;
  const innerStart = vertical ? range.start.row : range.start.column;
  const innerEnd = vertical ? range.end.row : range.end.column;
  for (let outer = outerStart; outer <= outerEnd; outer += 1) {
    let runStart: number | undefined;
    let previousKey: string | undefined;
    for (let inner = innerStart; inner <= innerEnd; inner += 1) {
      const address = vertical ? { row: inner, column: outer } : { row: outer, column: inner };
      const key = getComparableComputedValueKey(evaluator.getComputedValue(address));
      if (key !== undefined && key === previousKey) continue;
      if (runStart !== undefined && inner - runStart > 1) {
        ranges.push(
          vertical
            ? { start: { row: runStart, column: outer }, end: { row: inner - 1, column: outer } }
            : { start: { row: outer, column: runStart }, end: { row: outer, column: inner - 1 } },
        );
      }
      runStart = key === undefined ? undefined : inner;
      previousKey = key;
    }
    if (runStart !== undefined && innerEnd - runStart > 0) {
      ranges.push(
        vertical
          ? { start: { row: runStart, column: outer }, end: { row: innerEnd, column: outer } }
          : { start: { row: outer, column: runStart }, end: { row: outer, column: innerEnd } },
      );
    }
  }
  return ranges;
}

function assertSupportedMergeModeRange(range: CellRange, mode: CellMergeMode): void {
  if (mode === "all" || mode === "center") return;
  const cellCount =
    (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
  if (cellCount > MAX_CELL_STYLE_PATCH_CELLS) {
    throw invalidCommandPayload(
      "range",
      range,
      `Cell merge modes are limited to ${MAX_CELL_STYLE_PATCH_CELLS} cells per command.`,
    );
  }
}

function getComparableComputedValueKey(
  value: ReturnType<ReturnType<typeof createSheetEvaluator>["getComputedValue"]>,
): string | undefined {
  if (value === null || value === "") return undefined;
  if (isFormulaError(value)) return `error:${value.code}`;
  return `${typeof value}:${String(value)}`;
}

function assertNoCellImages(sheet: Sheet, range: CellRange): void {
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      if (getCellContent(sheet, { row, column })?.kind === "image") {
        throw new TypeError("Merge content cannot include cell images.");
      }
    }
  }
}

function validateMergePlan(
  sheet: Sheet,
  ranges: readonly CellRange[],
  payload: unknown,
): CellRange[] {
  try {
    const nextMergedCells = validateMergedCellRanges([...sheet.mergedCells, ...ranges]);
    assertFreezePanesDoNotCutMerges(nextMergedCells, sheet.freezePanes);
    normalizeSheetFilterForSheet(sheet.filter, nextMergedCells);
    return nextMergedCells;
  } catch (error) {
    throw invalidCommandPayload(
      "range",
      payload,
      error instanceof Error ? error.message : "Invalid merged cell ranges.",
    );
  }
}

function getMergedContentText(
  workbook: Workbook,
  sheet: Sheet,
  range: CellRange,
  locale: string | undefined,
): string {
  const evaluator = createWorkbookEvaluator(workbook, sheet.id);
  const values: string[] = [];
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let column = range.start.column; column <= range.end.column; column += 1) {
      const address = { row, column };
      const text = formatCellNumberValue(
        evaluator.getComputedValue(address),
        getCellStyle(sheet, address)?.numberFormat,
        { locale, dateSystem: workbook.dateSystem },
      ).text;
      if (text) values.push(text);
    }
  }
  return values.join("\n");
}

export function applyUnmergeCellsCommand(
  workbook: Workbook,
  command: UnmergeCellsCommand,
): RestoreMergedCellsCommand | null {
  const range = normalizeRange(command.range);
  assertCellRange(range);
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const mergedCells = sheet.mergedCells.filter(
    (merged) => !doMergedCellRangesIntersect(merged, range),
  );
  if (mergedCells.length === sheet.mergedCells.length) return null;
  const previousMergedCells = sheet.mergedCells.map(cloneRange);
  sheet.mergedCells = validateCommandPayload("range", command.range, () =>
    validateMergedCellRanges(mergedCells),
  );
  return {
    type: "restoreMergedCells",
    sheetId: command.sheetId,
    mergedCells: previousMergedCells,
  };
}

export function applyRestoreMergedCellsCommand(
  workbook: Workbook,
  command: RestoreMergedCellsCommand,
): RestoreMergedCellsCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const nextMergedCells = validateCommandPayload("mergedCells", command.mergedCells, () => {
    const validated = validateMergedCellRanges(command.mergedCells);
    assertFreezePanesDoNotCutMerges(validated, sheet.freezePanes);
    normalizeSheetFilterForSheet(sheet.filter, validated);
    return validated;
  });
  if (command.cells !== undefined && !Array.isArray(command.cells)) {
    throw invalidCommandPayload("cells", command.cells);
  }
  const rawCells = command.cells ?? [];
  const seenKeys = new Set<string>();
  const normalizedCells: Array<{
    key: string;
    address: CellAddress;
    cell: Cell | undefined;
    snapshot: MoveCellRangeDeltaCell;
  }> = [];
  for (let index = 0; index < rawCells.length; index += 1) {
    const entry = rawCells[index];
    if (
      !entry ||
      typeof entry !== "object" ||
      !entry.address ||
      typeof entry.address !== "object"
    ) {
      throw invalidCommandPayload(`cells.${index}`, entry);
    }
    assertCellAddress(entry.address);
    const address = cloneAddress(entry.address);
    const key = createCellKey(address);
    if (seenKeys.has(key)) {
      throw invalidCommandPayload(
        `cells.${index}.address`,
        entry.address,
        `Duplicate cell ${key}.`,
      );
    }
    seenKeys.add(key);
    const content = validateCommandPayload(`cells.${index}.content`, entry.content, () =>
      normalizeCellContent(entry.content),
    );
    const namedStyle = validateCommandPayload(`cells.${index}.namedStyle`, entry.namedStyle, () =>
      cloneCellNamedStyleBinding(entry.namedStyle),
    );
    const style = validateCommandPayload(`cells.${index}.style`, entry.style, () =>
      normalizeCellStyleForBinding(entry.style, namedStyle),
    );
    const hyperlink = validateCommandPayload(`cells.${index}.hyperlink`, entry.hyperlink, () =>
      cloneCellHyperlink(entry.hyperlink),
    );
    const note = validateCommandPayload(`cells.${index}.note`, entry.note, () =>
      cloneCellNote(entry.note),
    );
    const sparkline = validateCommandPayload(`cells.${index}.sparkline`, entry.sparkline, () =>
      cloneCellSparkline(entry.sparkline),
    );
    const nextCell: Cell | undefined =
      content !== undefined || style || namedStyle || hyperlink || note || sparkline
        ? {
            ...(content === undefined ? {} : { content }),
            ...(style ? { style } : {}),
            ...(namedStyle ? { namedStyle } : {}),
            ...(hyperlink ? { hyperlink } : {}),
            ...(note ? { note } : {}),
            ...(sparkline ? { sparkline } : {}),
          }
        : undefined;
    normalizedCells.push({
      key,
      address,
      cell: nextCell,
      snapshot: {
        address,
        content: content ?? null,
        style: style ?? null,
        namedStyle: namedStyle ?? null,
        hyperlink: hyperlink ?? null,
        note: note ?? null,
        sparkline: sparkline ?? null,
      },
    });
  }

  const mergedCellsChanged = !areMergedCellListsEqual(sheet.mergedCells, nextMergedCells);
  const cellsChanged = normalizedCells.some(
    (item) => !isCellMatchingSnapshot(sheet.cells.get(item.key), item.snapshot),
  );
  if (!mergedCellsChanged && !cellsChanged) return null;

  const redoMergedCells = sheet.mergedCells.map(cloneRange);
  const redoCells: MoveCellRangeDeltaCell[] = normalizedCells.map((item) =>
    captureDeltaCell(item.address, sheet.cells.get(item.key)),
  );

  sheet.mergedCells = nextMergedCells;
  for (const item of normalizedCells) {
    if (item.cell) sheet.cells.set(item.key, item.cell);
    else sheet.cells.delete(item.key);
  }

  return {
    type: "restoreMergedCells",
    sheetId: command.sheetId,
    mergedCells: redoMergedCells,
    ...(redoCells.length ? { cells: redoCells } : {}),
  };
}
