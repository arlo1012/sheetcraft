import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellRange,
  type SheetFilter,
} from "@sheetcraft/core/workbook";
import type { CompatibilityReportBuilder } from "./report.js";

export const MAX_SPARSE_CELLS = 1_000_000;

export function columnIndex(label: string): number | null {
  let value = 0;
  for (const character of label.toUpperCase()) {
    if (character < "A" || character > "Z") return null;
    value = value * 26 + character.charCodeAt(0) - 64;
  }
  return value > 0 ? value - 1 : null;
}

export function columnLabel(column: number): string {
  let value = column + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

export function cellAddressLabel(row: number, column: number): string {
  return `${columnLabel(column)}${row + 1}`;
}

export function addWarning(
  report: CompatibilityReportBuilder,
  code: Parameters<CompatibilityReportBuilder["add"]>[0],
  issueLocation: string,
): void {
  report.add(code, "warning", issueLocation);
}

export function parseCellRangeRef(value: string): CellRange | null {
  const match = /^([A-Z]+)([1-9]\d*):([A-Z]+)([1-9]\d*)$/i.exec(value);
  if (!match) return null;
  const toColumn = (label: string) =>
    [...label.toUpperCase()].reduce(
      (result, character) => result * 26 + character.charCodeAt(0) - 64,
      0,
    ) - 1;
  const start = { row: Number(match[2]) - 1, column: toColumn(match[1] ?? "") };
  const end = { row: Number(match[4]) - 1, column: toColumn(match[3] ?? "") };
  return start.row >= 0 &&
    end.row < MAX_SHEET_ROWS &&
    start.column >= 0 &&
    end.column < MAX_SHEET_COLUMNS
    ? { start, end }
    : null;
}

export function rangesEqual(left: CellRange, right: CellRange): boolean {
  return (
    left.start.row === right.start.row &&
    left.start.column === right.start.column &&
    left.end.row === right.end.row &&
    left.end.column === right.end.column
  );
}

export function rangesIntersect(left: CellRange, right: CellRange): boolean {
  return (
    left.start.row <= right.end.row &&
    left.end.row >= right.start.row &&
    left.start.column <= right.end.column &&
    left.end.column >= right.start.column
  );
}

export function sheetFilterOutsideTables(
  filter: SheetFilter | null,
  tables: readonly { filter: SheetFilter | null }[],
  report: CompatibilityReportBuilder,
  diagnosticLocation: string,
): SheetFilter | null {
  if (!filter) return null;
  for (const table of tables) {
    if (!table.filter) continue;
    if (rangesEqual(filter.range, table.filter.range)) return null;
    if (rangesIntersect(filter.range, table.filter.range)) {
      addWarning(report, "filter-omitted", diagnosticLocation);
      return null;
    }
  }
  return filter;
}
