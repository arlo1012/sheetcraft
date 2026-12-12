import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
  type Sheet,
} from "@sheetcraft/core/workbook";
import type {
  ColumnVisibilityIndex,
  RowVisibilityIndex,
} from "@sheetcraft/sheet-engine/visibility";

export type AxisVisibilityNavigator = Readonly<{
  isRowVisible: (row: number) => boolean;
  getNextVisibleRow: (row: number) => number | null;
  getPreviousVisibleRow: (row: number) => number | null;
  getLastVisibleRow: () => number | null;
  isColumnVisible: (column: number) => boolean;
  getNextVisibleColumn: (column: number) => number | null;
  getPreviousVisibleColumn: (column: number) => number | null;
  getLastVisibleColumn: () => number | null;
}>;

export function createAxisVisibilityNavigator(
  rows: RowVisibilityIndex,
  columns: ColumnVisibilityIndex,
): AxisVisibilityNavigator {
  return {
    isRowVisible: (row) => rows.isRowVisible(row),
    getNextVisibleRow: (row) => rows.getNextVisibleRow(row),
    getPreviousVisibleRow: (row) => rows.getPreviousVisibleRow(row),
    getLastVisibleRow: () => {
      const last = rows.rowCount - 1;
      if (last < 0) return null;
      return rows.isRowVisible(last) ? last : rows.getPreviousVisibleRow(last);
    },
    isColumnVisible: (column) => columns.isColumnVisible(column),
    getNextVisibleColumn: (column) => columns.getNextVisibleColumn(column),
    getPreviousVisibleColumn: (column) => columns.getPreviousVisibleColumn(column),
    getLastVisibleColumn: () => {
      const last = columns.columnCount - 1;
      if (last < 0) return null;
      return columns.isColumnVisible(last) ? last : columns.getPreviousVisibleColumn(last);
    },
  };
}

export function isPopulatedSheetCell(sheet: Sheet, address: CellAddress): boolean {
  const cell = sheet.cells.get(`${address.row}:${address.column}`);
  if (!cell?.content) return false;
  if (cell.content.kind === "literal") {
    return cell.content.value !== "";
  }
  return true;
}

function parseCellKey(key: string): CellAddress | null {
  const separator = key.indexOf(":");
  if (separator <= 0) return null;
  const row = Number(key.slice(0, separator));
  const column = Number(key.slice(separator + 1));
  if (!Number.isInteger(row) || !Number.isInteger(column)) return null;
  return { row, column };
}

function stepVisible(
  address: CellAddress,
  delta: { rows?: number; columns?: number },
  nav: AxisVisibilityNavigator,
): CellAddress | null {
  if (delta.rows) {
    const nextRow =
      delta.rows > 0 ? nav.getNextVisibleRow(address.row) : nav.getPreviousVisibleRow(address.row);
    return nextRow === null ? null : { row: nextRow, column: address.column };
  }
  if (delta.columns) {
    const nextColumn =
      delta.columns > 0
        ? nav.getNextVisibleColumn(address.column)
        : nav.getPreviousVisibleColumn(address.column);
    return nextColumn === null ? null : { row: address.row, column: nextColumn };
  }
  return null;
}

function getBoundaryVisibleAddress(
  origin: CellAddress,
  delta: { rows?: number; columns?: number },
  nav: AxisVisibilityNavigator,
): CellAddress {
  if (delta.rows) {
    const edgeRow =
      delta.rows > 0
        ? (nav.getLastVisibleRow() ?? origin.row)
        : nav.isRowVisible(0)
          ? 0
          : (nav.getNextVisibleRow(0) ?? origin.row);
    return { row: edgeRow, column: origin.column };
  }
  if (delta.columns) {
    const edgeColumn =
      delta.columns > 0
        ? (nav.getLastVisibleColumn() ?? origin.column)
        : nav.isColumnVisible(0)
          ? 0
          : (nav.getNextVisibleColumn(0) ?? origin.column);
    return { row: origin.row, column: edgeColumn };
  }
  return { ...origin };
}

/**
 * Resolves Excel Ctrl+Arrow edge jumps in O(block + sparse cells) without
 * scanning million-row empty regions.
 */
export function findDataRegionEdge(
  sheet: Sheet,
  origin: CellAddress,
  delta: { rows?: number; columns?: number },
  nav: AxisVisibilityNavigator,
): CellAddress {
  const step1 = stepVisible(origin, delta, nav);
  if (!step1) return { ...origin };

  if (isPopulatedSheetCell(sheet, origin) && isPopulatedSheetCell(sheet, step1)) {
    let current = step1;
    while (true) {
      const next = stepVisible(current, delta, nav);
      if (!next || !isPopulatedSheetCell(sheet, next)) {
        return current;
      }
      current = next;
    }
  }

  // Crossing an empty gap: inspect only populated cells on the travel axis.
  if (delta.rows) {
    const direction = delta.rows > 0 ? 1 : -1;
    let bestRow: number | null = null;
    for (const [key] of sheet.cells) {
      const parsed = parseCellKey(key);
      if (!parsed || parsed.column !== origin.column) continue;
      if (direction > 0 ? parsed.row <= origin.row : parsed.row >= origin.row) continue;
      if (!nav.isRowVisible(parsed.row) || !isPopulatedSheetCell(sheet, parsed)) continue;
      if (bestRow === null || (direction > 0 ? parsed.row < bestRow : parsed.row > bestRow)) {
        bestRow = parsed.row;
      }
    }
    return bestRow !== null
      ? { row: bestRow, column: origin.column }
      : getBoundaryVisibleAddress(origin, delta, nav);
  }

  if (delta.columns) {
    const direction = delta.columns > 0 ? 1 : -1;
    let bestColumn: number | null = null;
    for (const [key] of sheet.cells) {
      const parsed = parseCellKey(key);
      if (!parsed || parsed.row !== origin.row) continue;
      if (direction > 0 ? parsed.column <= origin.column : parsed.column >= origin.column) continue;
      if (!nav.isColumnVisible(parsed.column) || !isPopulatedSheetCell(sheet, parsed)) continue;
      if (
        bestColumn === null ||
        (direction > 0 ? parsed.column < bestColumn : parsed.column > bestColumn)
      ) {
        bestColumn = parsed.column;
      }
    }
    return bestColumn !== null
      ? { row: origin.row, column: bestColumn }
      : getBoundaryVisibleAddress(origin, delta, nav);
  }

  return { ...origin };
}

export function findUsedSheetEnd(sheet: Sheet, nav: AxisVisibilityNavigator): CellAddress {
  let maxRow = nav.isRowVisible(0) ? 0 : (nav.getNextVisibleRow(0) ?? 0);
  let maxColumn = nav.isColumnVisible(0) ? 0 : (nav.getNextVisibleColumn(0) ?? 0);
  let found = false;

  for (const [key] of sheet.cells) {
    const parsed = parseCellKey(key);
    if (!parsed || !isPopulatedSheetCell(sheet, parsed)) continue;
    if (nav.isRowVisible(parsed.row)) {
      maxRow = found ? Math.max(maxRow, parsed.row) : parsed.row;
    }
    if (nav.isColumnVisible(parsed.column)) {
      maxColumn = found ? Math.max(maxColumn, parsed.column) : parsed.column;
    }
    found = true;
  }

  return { row: maxRow, column: maxColumn };
}

/**
 * Resolves the active table or contiguous 8-connected data region for Ctrl+A.
 */
export function findSmartSelectRegion(sheet: Sheet, origin: CellAddress): CellRange | null {
  const activeTable = (sheet.tables ?? []).find(
    (table) =>
      origin.row >= table.range.start.row &&
      origin.row <= table.range.end.row &&
      origin.column >= table.range.start.column &&
      origin.column <= table.range.end.column,
  );
  if (activeTable) {
    return {
      start: { ...activeTable.range.start },
      end: { ...activeTable.range.end },
    };
  }

  const visited = new Set<number>();
  const runs: { row: number; left: number; right: number }[] = [];
  let minRow = origin.row;
  let maxRow = origin.row;
  let minColumn = origin.column;
  let maxColumn = origin.column;

  // Discover each horizontal run once. Only probe its immediate neighbors,
  // including one extra column on each side for diagonal connections.
  function scan(row: number, start: number, end: number): void {
    if (row < 0 || row >= MAX_SHEET_ROWS) return;
    const offset = row * MAX_SHEET_COLUMNS;
    const available = (column: number) =>
      !visited.has(offset + column) && isPopulatedSheetCell(sheet, { row, column });
    const last = Math.min(end + 1, MAX_SHEET_COLUMNS - 1);
    for (let column = Math.max(start - 1, 0); column <= last; column++) {
      if (!available(column)) continue;
      let left = column;
      let right = column;
      while (left > 0 && available(left - 1)) left--;
      while (right + 1 < MAX_SHEET_COLUMNS && available(right + 1)) right++;
      for (let index = left; index <= right; index++) visited.add(offset + index);
      runs.push({ row, left, right });
      minRow = Math.min(minRow, row);
      maxRow = Math.max(maxRow, row);
      minColumn = Math.min(minColumn, left);
      maxColumn = Math.max(maxColumn, right);
      column = right;
    }
  }

  for (let row = origin.row - 1; row <= origin.row + 1; row++) {
    scan(row, origin.column, origin.column);
  }
  if (!runs.length) return null;
  while (runs.length) {
    const { row, left, right } = runs.pop()!;
    scan(row - 1, left, right);
    scan(row + 1, left, right);
  }

  return {
    start: { row: minRow, column: minColumn },
    end: { row: maxRow, column: maxColumn },
  };
}
