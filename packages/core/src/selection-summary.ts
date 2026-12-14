import { isCellInRange, normalizeCellRange } from "./coordinates.js";
import {
  createCellKey,
  createSheetEvaluator,
  type CellAddress,
  type Cell,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
} from "./workbook.js";
import { isFormulaError, type FormulaValue } from "./formula/types.js";

export type SelectionSummary = {
  average: number;
  count: number;
  maximum: number;
  minimum: number;
  numericCount: number;
  selectedCellCount: number;
  sum: number;
};

const DIRECT_RANGE_CELL_LIMIT = 1_024;

function parseCellKey(key: string): CellAddress {
  const separator = key.indexOf(":");
  return {
    row: Number(key.slice(0, separator)),
    column: Number(key.slice(separator + 1)),
  };
}

function getRangeSize(range: CellRange): number {
  return (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
}

function isRangeList(value: CellRange | readonly CellRange[]): value is readonly CellRange[] {
  return Array.isArray(value);
}

function normalizeSelectionRanges(selection: CellRange | readonly CellRange[]): CellRange[] {
  const raw = isRangeList(selection) ? selection : [selection];
  if (raw.length === 0) return [];
  if (raw.length === 1) return [normalizeCellRange(raw[0]!)];
  const seen = new Set<string>();
  const normalized: CellRange[] = [];
  for (const range of raw) {
    const next = normalizeCellRange(range);
    const key = `${next.start.row}:${next.start.column}:${next.end.row}:${next.end.column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(next);
  }
  return normalized;
}

/**
 * Computes the exact cell count of a union of possibly overlapping rectangles
 * via a row-slab interval sweep without materializing cell coordinates.
 */
function countUnionSelectedCells(ranges: readonly CellRange[]): number {
  if (ranges.length === 0) return 0;
  if (ranges.length === 1) return getRangeSize(ranges[0]!);

  const rowBoundarySet = new Set<number>();
  for (const range of ranges) {
    rowBoundarySet.add(range.start.row);
    rowBoundarySet.add(range.end.row + 1);
  }
  const rowBoundaries = Array.from(rowBoundarySet).sort((left, right) => left - right);

  let total = 0;
  const intervals: Array<[number, number]> = [];
  for (let index = 0; index < rowBoundaries.length - 1; index += 1) {
    const rowStart = rowBoundaries[index]!;
    const rowEnd = rowBoundaries[index + 1]!;
    const rowSpan = rowEnd - rowStart;
    if (rowSpan <= 0) continue;

    intervals.length = 0;
    for (const range of ranges) {
      if (range.start.row <= rowStart && range.end.row >= rowStart) {
        intervals.push([range.start.column, range.end.column]);
      }
    }
    if (intervals.length === 0) continue;

    intervals.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    let coveredColumns = 0;
    let currentStart = intervals[0]![0];
    let currentEnd = intervals[0]![1];
    for (let item = 1; item < intervals.length; item += 1) {
      const [nextStart, nextEnd] = intervals[item]!;
      if (nextStart <= currentEnd + 1) {
        if (nextEnd > currentEnd) currentEnd = nextEnd;
      } else {
        coveredColumns += currentEnd - currentStart + 1;
        currentStart = nextStart;
        currentEnd = nextEnd;
      }
    }
    coveredColumns += currentEnd - currentStart + 1;
    total += rowSpan * coveredColumns;
  }

  return total;
}

function getDirectCellLookupBudget(ranges: readonly CellRange[]): number {
  let total = 0;
  for (const range of ranges) {
    total += getRangeSize(range);
    if (total > DIRECT_RANGE_CELL_LIMIT) return total;
  }
  return total;
}

function* getSelectedContentCells(
  sheet: Sheet,
  ranges: readonly CellRange[],
): Generator<[CellAddress, Cell]> {
  if (ranges.length === 0) return;

  if (getDirectCellLookupBudget(ranges) <= DIRECT_RANGE_CELL_LIMIT) {
    const seen = ranges.length > 1 ? new Set<string>() : undefined;
    for (const range of ranges) {
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        for (let column = range.start.column; column <= range.end.column; column += 1) {
          const key = createCellKey({ row, column });
          if (seen) {
            if (seen.has(key)) continue;
            seen.add(key);
          }
          const cell = sheet.cells.get(key);
          if (cell?.content !== undefined) yield [{ row, column }, cell];
        }
      }
    }
    return;
  }

  const seen = ranges.length > 1 ? new Set<string>() : undefined;
  for (const [key, cell] of sheet.cells) {
    if (cell.content === undefined) continue;
    const address = parseCellKey(key);
    if (!ranges.some((range) => isCellInRange(address, range))) continue;
    if (seen) {
      const coordKey = createCellKey(address);
      if (seen.has(coordKey)) continue;
      seen.add(coordKey);
    }
    yield [address, cell];
  }
}

export function getSelectionSummary(
  sheet: Sheet,
  selection: CellRange | readonly CellRange[],
  evaluator?: SheetEvaluator,
): SelectionSummary {
  const ranges = normalizeSelectionRanges(selection);
  let count = 0;
  let numericCount = 0;
  let sum = 0;
  let minimum = 0;
  let maximum = 0;

  const addValue = (value: FormulaValue): void => {
    if (value === null || isFormulaError(value)) {
      return;
    }
    count += 1;
    if (typeof value === "number" && Number.isFinite(value)) {
      if (numericCount === 0) {
        minimum = value;
        maximum = value;
      } else {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
      numericCount += 1;
      sum += value;
    }
  };

  const selectedCellCount = countUnionSelectedCells(ranges);
  for (const [address, cell] of getSelectedContentCells(sheet, ranges)) {
    const content = cell.content;
    if (!content) continue;
    if (content.kind === "formula") {
      evaluator ??= createSheetEvaluator(sheet);
      addValue(evaluator.getComputedValue(address));
    } else if (content.kind === "literal") {
      addValue(content.value);
    } else if (content.kind === "error") {
      addValue(content.error);
    } else {
      addValue(null);
    }
  }

  return {
    average: numericCount === 0 ? 0 : sum / numericCount,
    count,
    maximum: Object.is(maximum, -0) ? 0 : maximum,
    minimum: Object.is(minimum, -0) ? 0 : minimum,
    numericCount,
    selectedCellCount,
    sum: Object.is(sum, -0) ? 0 : sum,
  };
}
