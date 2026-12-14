import { isCellInRange, normalizeCellRange as normalizeRange } from "@sheetcraft/core/coordinates";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
} from "@sheetcraft/core/workbook";

export type SelectionMode = "cells" | "rows" | "columns" | "all";

export type CellSelection = {
  active: CellAddress;
  anchor: CellAddress;
  focus: CellAddress;
  mode: SelectionMode;
  additionalRanges?: readonly CellRange[];
};

export type SelectionBounds = {
  rowCount: number;
  columnCount: number;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

export function moveCellAddress(
  address: CellAddress,
  delta: { rows?: number; columns?: number },
  bounds: { rowCount: number; columnCount: number },
): CellAddress {
  return {
    row: clamp(address.row + (delta.rows ?? 0), 0, bounds.rowCount - 1),
    column: clamp(address.column + (delta.columns ?? 0), 0, bounds.columnCount - 1),
  };
}

export function areCellAddressesEqual(left: CellAddress, right: CellAddress): boolean {
  return left.row === right.row && left.column === right.column;
}

export function createCellSelection(address: CellAddress): CellSelection {
  return {
    active: { ...address },
    anchor: { ...address },
    focus: { ...address },
    mode: "cells",
  };
}

export function getSelectionMode(selection: CellSelection): SelectionMode {
  return selection.mode;
}

export function createAxisSelection(
  mode: Exclude<SelectionMode, "cells">,
  address: CellAddress,
): CellSelection {
  return {
    active: { ...address },
    anchor: { ...address },
    focus: { ...address },
    mode,
  };
}

export function normalizeCellRange(start: CellAddress, end: CellAddress): CellRange {
  return normalizeRange({ start, end });
}

export function getSelectionRange(selection: CellSelection, bounds?: SelectionBounds): CellRange {
  const range = normalizeCellRange(selection.anchor, selection.focus);
  const rowEnd = (bounds?.rowCount ?? MAX_SHEET_ROWS) - 1;
  const columnEnd = (bounds?.columnCount ?? MAX_SHEET_COLUMNS) - 1;
  const mode = getSelectionMode(selection);
  if (mode === "rows") {
    return {
      start: { row: range.start.row, column: 0 },
      end: { row: range.end.row, column: columnEnd },
    };
  }
  if (mode === "columns") {
    return {
      start: { row: 0, column: range.start.column },
      end: { row: rowEnd, column: range.end.column },
    };
  }
  if (mode === "all") {
    return {
      start: { row: 0, column: 0 },
      end: { row: rowEnd, column: columnEnd },
    };
  }
  return range;
}

function cloneCellRange(range: CellRange): CellRange {
  return {
    start: { ...range.start },
    end: { ...range.end },
  };
}

function getPreservedAdditionalRanges(
  selection: CellSelection,
): { additionalRanges: CellRange[] } | Record<string, never> {
  return selection.additionalRanges?.length
    ? { additionalRanges: selection.additionalRanges.map(cloneCellRange) }
    : {};
}

function clampAdditionalRangeToBounds(range: CellRange, bounds?: SelectionBounds): CellRange {
  const normalized = normalizeRange(range);
  if (!bounds) return normalized;
  const rowEnd = bounds.rowCount - 1;
  const columnEnd = bounds.columnCount - 1;
  const isWholeRows =
    normalized.start.column === 0 && normalized.end.column === MAX_SHEET_COLUMNS - 1;
  const isWholeColumns = normalized.start.row === 0 && normalized.end.row === MAX_SHEET_ROWS - 1;
  return {
    start: { ...normalized.start },
    end: {
      row: isWholeColumns ? rowEnd : normalized.end.row,
      column: isWholeRows ? columnEnd : normalized.end.column,
    },
  };
}

export function getSelectionRanges(
  selection: CellSelection,
  bounds?: SelectionBounds,
): CellRange[] {
  const primary = getSelectionRange(selection, bounds);
  if (!selection.additionalRanges?.length) {
    return [primary];
  }
  return [
    ...selection.additionalRanges.map((range) => clampAdditionalRangeToBounds(range, bounds)),
    primary,
  ];
}

export function isMultiRangeSelection(selection: CellSelection): boolean {
  return Boolean(selection.additionalRanges && selection.additionalRanges.length > 0);
}

export function beginAdditionalCellSelection(
  selection: CellSelection,
  address: CellAddress,
): CellSelection {
  const previousPrimary = getSelectionRange(selection);
  return {
    active: { ...address },
    anchor: { ...address },
    focus: { ...address },
    mode: "cells",
    additionalRanges: [
      ...(selection.additionalRanges?.map(cloneCellRange) ?? []),
      cloneCellRange(previousPrimary),
    ],
  };
}

export function beginAdditionalAxisSelection(
  selection: CellSelection,
  mode: Exclude<SelectionMode, "cells">,
  index: number,
): CellSelection {
  const previousPrimary = getSelectionRange(selection);
  const address =
    mode === "rows"
      ? { row: index, column: 0 }
      : mode === "columns"
        ? { row: 0, column: index }
        : { row: 0, column: 0 };
  return {
    active: { ...address },
    anchor: { ...address },
    focus: { ...address },
    mode,
    additionalRanges: [
      ...(selection.additionalRanges?.map(cloneCellRange) ?? []),
      cloneCellRange(previousPrimary),
    ],
  };
}

export function createMultiRangeSelection(
  ranges: readonly CellRange[],
  active?: CellAddress,
): CellSelection {
  if (ranges.length === 0) {
    throw new RangeError("Multi-range selection requires at least one range.");
  }
  const normalized = ranges.map((range) => normalizeRange(range));
  const primary = normalized[normalized.length - 1]!;
  const additional = normalized.slice(0, -1).map(cloneCellRange);
  return {
    active: active ? { ...active } : { ...primary.start },
    anchor: { ...primary.start },
    focus: { ...primary.end },
    mode: "cells",
    ...(additional.length > 0 ? { additionalRanges: additional } : {}),
  };
}

function isCellInPrimarySelection(address: CellAddress, selection: CellSelection): boolean {
  const range = normalizeCellRange(selection.anchor, selection.focus);
  const mode = getSelectionMode(selection);
  if (mode === "all") {
    return true;
  }
  if (mode === "rows") {
    return address.row >= range.start.row && address.row <= range.end.row;
  }
  if (mode === "columns") {
    return address.column >= range.start.column && address.column <= range.end.column;
  }
  return isCellInRange(address, range);
}

export function isCellSelected(address: CellAddress, selection: CellSelection): boolean {
  if (isCellInPrimarySelection(address, selection)) {
    return true;
  }
  if (!selection.additionalRanges?.length) {
    return false;
  }
  return selection.additionalRanges.some((range) => isCellInRange(address, normalizeRange(range)));
}

export { isCellInRange };

function findMergedCellRange(
  address: CellAddress,
  mergedCells?: readonly CellRange[],
): CellRange | null {
  if (!mergedCells?.length) return null;
  for (const merged of mergedCells) {
    const normalized = normalizeCellRange(merged.start, merged.end);
    if (isCellInRange(address, normalized)) {
      return normalized;
    }
  }
  return null;
}

export function isSingleCellSelection(selection: CellSelection): boolean {
  if (isMultiRangeSelection(selection)) return false;
  return (
    getSelectionMode(selection) === "cells" &&
    areCellAddressesEqual(selection.anchor, selection.focus)
  );
}

/**
 * Returns true when the selection covers a single cell or exactly matches one
 * merged cell range.
 */
export function isSingleLogicalCellSelection(
  selection: CellSelection,
  mergedCells?: readonly CellRange[],
): boolean {
  if (isMultiRangeSelection(selection)) return false;
  if (isSingleCellSelection(selection)) return true;
  if (getSelectionMode(selection) !== "cells" || !mergedCells?.length) return false;
  const range = normalizeCellRange(selection.anchor, selection.focus);
  return mergedCells.some((merged) => {
    const normalized = normalizeCellRange(merged.start, merged.end);
    return (
      areCellAddressesEqual(range.start, normalized.start) &&
      areCellAddressesEqual(range.end, normalized.end)
    );
  });
}

/**
 * Resolves the step origin for keyboard navigation so stepping out of a merged
 * cell starts from its far edge in the travel direction.
 */
export function getMergedStepOrigin(
  address: CellAddress,
  delta: { rows?: number; columns?: number },
  mergedCells?: readonly CellRange[],
): CellAddress {
  const merged = findMergedCellRange(address, mergedCells);
  if (!merged) return { ...address };
  const rowDelta = delta.rows ?? 0;
  const columnDelta = delta.columns ?? 0;
  return {
    row: rowDelta > 0 ? merged.end.row : rowDelta < 0 ? merged.start.row : address.row,
    column:
      columnDelta > 0 ? merged.end.column : columnDelta < 0 ? merged.start.column : address.column,
  };
}

export function extendCellSelection(selection: CellSelection, focus: CellAddress): CellSelection {
  return {
    active: { ...selection.active },
    anchor: { ...selection.anchor },
    focus: { ...focus },
    mode: "cells",
    ...getPreservedAdditionalRanges(selection),
  };
}

export function extendAxisSelection(
  selection: CellSelection,
  mode: Exclude<SelectionMode, "cells">,
  address: CellAddress,
): CellSelection {
  if (getSelectionMode(selection) !== mode) {
    return createAxisSelection(mode, address);
  }
  return {
    active: { ...selection.active },
    anchor: { ...selection.anchor },
    focus: { ...address },
    mode,
    ...getPreservedAdditionalRanges(selection),
  };
}

export function moveCellSelection(
  selection: CellSelection,
  delta: { rows?: number; columns?: number },
  bounds: { rowCount: number; columnCount: number },
  extend: boolean,
  mergedCells?: readonly CellRange[],
): CellSelection {
  if (getSelectionMode(selection) !== "cells") {
    return createCellSelection(moveCellAddress(selection.active, delta, bounds));
  }
  if (extend) {
    return extendCellSelection(selection, moveCellAddress(selection.focus, delta, bounds));
  }

  const origin = getMergedStepOrigin(selection.active, delta, mergedCells);
  return createCellSelection(moveCellAddress(origin, delta, bounds));
}

export function moveActiveCellWithinSelection(
  selection: CellSelection,
  direction: "forward-row" | "backward-row" | "forward-column" | "backward-column",
  visibility?: SelectionAxisVisibility,
): CellSelection {
  if (getSelectionMode(selection) !== "cells") {
    return createCellSelection(selection.active);
  }
  const range = getSelectionRange(selection);
  const rowCount = range.end.row - range.start.row + 1;
  const columnCount = range.end.column - range.start.column + 1;
  if (!visibility) {
    const rowOffset = selection.active.row - range.start.row;
    const columnOffset = selection.active.column - range.start.column;
    const isRowOrder = direction === "forward-row" || direction === "backward-row";
    const length = rowCount * columnCount;
    const currentIndex = isRowOrder
      ? rowOffset * columnCount + columnOffset
      : columnOffset * rowCount + rowOffset;
    const step = direction === "forward-row" || direction === "forward-column" ? 1 : -1;
    const nextIndex = (currentIndex + step + length) % length;
    const nextAddress = isRowOrder
      ? {
          row: range.start.row + Math.floor(nextIndex / columnCount),
          column: range.start.column + (nextIndex % columnCount),
        }
      : {
          row: range.start.row + (nextIndex % rowCount),
          column: range.start.column + Math.floor(nextIndex / rowCount),
        };

    return { ...selection, active: nextAddress };
  }

  const firstVisibleRow = firstVisibleIndex(
    range.start.row,
    range.end.row,
    visibility.isRowVisible,
    visibility.getNextVisibleRow,
  );
  const lastVisibleRow = lastVisibleIndex(
    range.start.row,
    range.end.row,
    visibility.isRowVisible,
    visibility.getPreviousVisibleRow,
  );
  const firstVisibleColumn = firstVisibleIndex(
    range.start.column,
    range.end.column,
    visibility.isColumnVisible,
    visibility.getNextVisibleColumn,
  );
  const lastVisibleColumn = lastVisibleIndex(
    range.start.column,
    range.end.column,
    visibility.isColumnVisible,
    visibility.getPreviousVisibleColumn,
  );
  if (
    firstVisibleRow === null ||
    lastVisibleRow === null ||
    firstVisibleColumn === null ||
    lastVisibleColumn === null
  ) {
    return { ...selection, active: { ...selection.active } };
  }

  const forward = direction === "forward-row" || direction === "forward-column";
  const isRowOrder = direction === "forward-row" || direction === "backward-row";
  let row = selection.active.row;
  let column = selection.active.column;

  if (isRowOrder) {
    const nextColumn = forward
      ? nextVisibleIndex(
          column,
          range.end.column,
          visibility.isColumnVisible,
          visibility.getNextVisibleColumn,
        )
      : previousVisibleIndex(
          column,
          range.start.column,
          visibility.isColumnVisible,
          visibility.getPreviousVisibleColumn,
        );
    if (nextColumn !== null && (visibility.isRowVisible?.(row) ?? true)) {
      column = nextColumn;
    } else {
      row = forward
        ? (nextVisibleIndex(
            row,
            range.end.row,
            visibility.isRowVisible,
            visibility.getNextVisibleRow,
          ) ?? firstVisibleRow)
        : (previousVisibleIndex(
            row,
            range.start.row,
            visibility.isRowVisible,
            visibility.getPreviousVisibleRow,
          ) ?? lastVisibleRow);
      column = forward ? firstVisibleColumn : lastVisibleColumn;
    }
  } else {
    const nextRow = forward
      ? nextVisibleIndex(row, range.end.row, visibility.isRowVisible, visibility.getNextVisibleRow)
      : previousVisibleIndex(
          row,
          range.start.row,
          visibility.isRowVisible,
          visibility.getPreviousVisibleRow,
        );
    if (nextRow !== null && (visibility.isColumnVisible?.(column) ?? true)) {
      row = nextRow;
    } else {
      column = forward
        ? (nextVisibleIndex(
            column,
            range.end.column,
            visibility.isColumnVisible,
            visibility.getNextVisibleColumn,
          ) ?? firstVisibleColumn)
        : (previousVisibleIndex(
            column,
            range.start.column,
            visibility.isColumnVisible,
            visibility.getPreviousVisibleColumn,
          ) ?? lastVisibleColumn);
      row = forward ? firstVisibleRow : lastVisibleRow;
    }
  }

  return { ...selection, active: { row, column } };
}

export type SelectionAxisVisibility = {
  isRowVisible?: (row: number) => boolean;
  isColumnVisible?: (column: number) => boolean;
  getNextVisibleRow?: (row: number) => number | null;
  getPreviousVisibleRow?: (row: number) => number | null;
  getNextVisibleColumn?: (column: number) => number | null;
  getPreviousVisibleColumn?: (column: number) => number | null;
};

function nextVisibleIndex(
  index: number,
  end: number,
  isVisible: ((index: number) => boolean) | undefined,
  getNext: ((index: number) => number | null) | undefined,
): number | null {
  const candidate = getNext ? getNext(index) : index + 1;
  return candidate !== null &&
    candidate > index &&
    candidate <= end &&
    (isVisible?.(candidate) ?? true)
    ? candidate
    : null;
}

function previousVisibleIndex(
  index: number,
  start: number,
  isVisible: ((index: number) => boolean) | undefined,
  getPrevious: ((index: number) => number | null) | undefined,
): number | null {
  const candidate = getPrevious ? getPrevious(index) : index - 1;
  return candidate !== null &&
    candidate < index &&
    candidate >= start &&
    (isVisible?.(candidate) ?? true)
    ? candidate
    : null;
}

function firstVisibleIndex(
  start: number,
  end: number,
  isVisible: ((index: number) => boolean) | undefined,
  getNext: ((index: number) => number | null) | undefined,
): number | null {
  if (isVisible?.(start) ?? true) return start;
  return nextVisibleIndex(start, end, isVisible, getNext);
}

function lastVisibleIndex(
  start: number,
  end: number,
  isVisible: ((index: number) => boolean) | undefined,
  getPrevious: ((index: number) => number | null) | undefined,
): number | null {
  if (isVisible?.(end) ?? true) return end;
  return previousVisibleIndex(end, start, isVisible, getPrevious);
}

function getAxisAutoScrollDelta(position: number, start: number, end: number): number {
  const edgeSize = Math.min(40, Math.max(16, (end - start) / 4));
  const maximumDelta = 24;
  if (position < start + edgeSize) {
    return -Math.ceil(Math.min(1, (start + edgeSize - position) / edgeSize) * maximumDelta);
  }
  if (position > end - edgeSize) {
    return Math.ceil(Math.min(1, (position - (end - edgeSize)) / edgeSize) * maximumDelta);
  }
  return 0;
}

export function getSelectionAutoScrollDelta(
  pointer: { x: number; y: number },
  viewport: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number } {
  return {
    x: getAxisAutoScrollDelta(pointer.x, viewport.left, viewport.right),
    y: getAxisAutoScrollDelta(pointer.y, viewport.top, viewport.bottom),
  };
}
