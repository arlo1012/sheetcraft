import { getCell, type CellAddress, type CellRange, type Sheet } from "./workbook.js";
import {
  assertCellAddress,
  assertCellRange,
  normalizeRange,
  parseCellKey,
} from "./commands/helpers.js";

// Every interval tested during expansion contains the anchor coordinate.
// Only the nearest occupied position on either side can decide an intersection.
function createLineIndex(anchor: number) {
  const before = new Map<number, number>();
  const after = new Map<number, number>();
  return {
    add(line: number, position: number) {
      if (position <= anchor) before.set(line, Math.max(position, before.get(line) ?? -Infinity));
      else after.set(line, Math.min(position, after.get(line) ?? Infinity));
    },
    intersects(line: number, start: number, end: number) {
      return (before.get(line) ?? -Infinity) >= start || (after.get(line) ?? Infinity) <= end;
    },
  };
}

/**
 * Resolves an Excel-style current region.  A blank row or column forms a
 * boundary; sparse cells within the resulting rectangle remain part of it.
 */
export function resolveContiguousDataRange(sheet: Sheet, anchor: CellAddress): CellRange {
  assertCellAddress(anchor);
  if (!getCell(sheet, anchor)?.content) return { start: { ...anchor }, end: { ...anchor } };

  const rows = createLineIndex(anchor.column);
  const columns = createLineIndex(anchor.row);
  let top = anchor.row;
  let bottom = anchor.row;
  let left = anchor.column;
  let right = anchor.column;
  for (const [key, cell] of sheet.cells) {
    if (!cell.content) continue;
    const { row, column } = parseCellKey(key);
    // Expansion is monotonic. Consume hits on an edge immediately and index
    // only deferred cells, which might become reachable from a later edge.
    if (row >= top && row <= bottom && column >= left - 1 && column <= right + 1) {
      left = Math.min(left, column);
      right = Math.max(right, column);
      continue;
    }
    if (column >= left && column <= right && row >= top - 1 && row <= bottom + 1) {
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
      continue;
    }
    rows.add(row, column);
    columns.add(column, row);
  }

  let changed = true;
  while (changed) {
    changed = false;
    while (rows.intersects(top - 1, left, right)) {
      top -= 1;
      changed = true;
    }
    while (rows.intersects(bottom + 1, left, right)) {
      bottom += 1;
      changed = true;
    }
    while (columns.intersects(left - 1, top, bottom)) {
      left -= 1;
      changed = true;
    }
    while (columns.intersects(right + 1, top, bottom)) {
      right += 1;
      changed = true;
    }
  }
  return { start: { row: top, column: left }, end: { row: bottom, column: right } };
}

/** Uses an explicit multi-cell selection as-is, and resolves a single cell to its current region. */
export function resolveDataRange(sheet: Sheet, selection: CellRange): CellRange {
  const range = normalizeRange(selection);
  assertCellRange(range);
  return range.start.row === range.end.row && range.start.column === range.end.column
    ? resolveContiguousDataRange(sheet, range.start)
    : range;
}
