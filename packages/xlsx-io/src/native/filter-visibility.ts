import { createSheetFilterHiddenRowIntervals, getSheetFilters } from "@sheetcraft/core/commands";
import type { Sheet } from "@sheetcraft/core/workbook";
import { addWarning, MAX_SPARSE_CELLS } from "../codec-shared.js";
import type { XlsxDataMetadata } from "../data-tools-metadata.js";
import type { CompatibilityReportBuilder } from "../report.js";
import type { NativeSheetData } from "./model.js";

/** Without row provenance, only release hidden rows explained by the saved AutoFilter. */
export function restoreFilterVisibility(
  sheet: Sheet,
  source: NativeSheetData,
  metadata: XlsxDataMetadata | undefined,
  report: CompatibilityReportBuilder,
): void {
  const hidden = sheet.hiddenRows;
  if (
    !hidden?.size ||
    !metadata ||
    metadata.manualHiddenRows ||
    metadata.filterHiddenRows ||
    metadata.colorSetHiddenRows?.length ||
    metadata.unsupportedFilters
  )
    return;
  const filters = getSheetFilters(sheet).filter((filter) => filter.columns.length);
  if (!filters.length) return;
  addWarning(report, "filter-row-visibility", sheet.name);
  // WPS tables store the applied criteria in the table part without sheetPr@filterMode.
  if (sheet.filter?.columns.length && !source.properties.filterMode) return;
  let budget = MAX_SPARSE_CELLS;
  for (const filter of filters) {
    budget -= (filter.range.end.row - filter.range.start.row) * filter.columns.length;
    if (
      budget < 0 ||
      filter.allowMergedCells ||
      filter.columns.some(
        ({ condition, allowedValues }) =>
          condition?.kind === "color" ||
          condition?.kind === "color-set" ||
          (!condition && !allowedValues.length),
      )
    )
      return;
  }

  // Compare the saved projection without executing formulas or installing cached results in Core.
  let uncertain = false;
  const intervals = createSheetFilterHiddenRowIntervals(sheet, {
    getComputedValue({ row, column }) {
      const cell = source.rows.get(row + 1)?.cells.get(column + 1);
      const value = cell?.formula === undefined ? (cell?.value ?? null) : cell.result;
      if (
        value === null ||
        typeof value === "number" ||
        typeof value === "string" ||
        typeof value === "boolean"
      )
        return value;
      uncertain = true;
      return null;
    },
  });
  if (uncertain) return;
  // Abort on any visible counterexample. Extra hidden rows remain manual.
  for (const { start, end } of intervals)
    for (let row = start; row <= end; row++) if (!hidden.has(row)) return;
  for (const { start, end } of intervals)
    for (let row = start; row <= end; row++) hidden.delete(row);
}
