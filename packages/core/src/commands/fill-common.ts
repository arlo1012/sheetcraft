import { isCellInRange } from "../coordinates.js";
import { needsFullInvalidation } from "../formula/evaluator.js";
import { canEditRange } from "../protection.js";
import { createSheetFilterHiddenRowIntervals } from "./filter.js";
import { doMergedCellRangesIntersect, doesMergedCellRangeContainRange } from "../merged-cells.js";
import {
  createWorkbookEvaluator,
  getCell,
  isCellAddressInBounds,
  type CellRange,
  type Sheet,
  type Workbook,
} from "../workbook.js";
import { getSheetOrThrow, normalizeRange, parseCellKey } from "./helpers.js";

export const MAX_FILL_CELLS = 100_000;

export type DataFillErrorReason =
  | "flashFillRange"
  | "flashFillExamples"
  | "flashFillSource"
  | "flashFillPattern"
  | "flashFillAmbiguous"
  | "flashFillTooComplex"
  | "validation"
  | "invalidRange"
  | "tooLarge"
  | "protected"
  | "mergedCells"
  | "spillCells"
  | "hiddenCells"
  | "invalidOptions"
  | "invalidSeed"
  | "targetOccupied"
  | "emptyResult";

export class DataFillError extends Error {
  constructor(
    readonly reason: DataFillErrorReason,
    message: string,
  ) {
    super(message);
    this.name = "DataFillError";
  }
}

function hasEmptyTarget(sheet: Sheet, range: CellRange): boolean {
  for (let row = range.start.row; row <= range.end.row; row++)
    for (let column = range.start.column; column <= range.end.column; column++)
      if (!getCell(sheet, { row, column })?.content) return true;
  return false;
}

/** Performs the shared preflight before commands build their complete change set. */
export function prepareFillTarget(
  workbook: Workbook,
  sheetId: string,
  input: CellRange,
  options: { includeHiddenTableMembers?: boolean; allowContainedMerges?: boolean } = {},
) {
  let range: CellRange;
  try {
    range = normalizeRange(input);
  } catch {
    throw new DataFillError("invalidRange", "The fill range is invalid.");
  }
  if (!isCellAddressInBounds(range.start) || !isCellAddressInBounds(range.end))
    throw new DataFillError("invalidRange", "The fill range is outside the sheet.");
  const count = (range.end.row - range.start.row + 1) * (range.end.column - range.start.column + 1);
  if (count > MAX_FILL_CELLS)
    throw new DataFillError("tooLarge", `A fill can change at most ${MAX_FILL_CELLS} cells.`);

  const sheet = getSheetOrThrow(workbook, sheetId);
  if (!canEditRange(sheet, range))
    throw new DataFillError("protected", "Cannot fill cells on a protected sheet.");
  const merges: CellRange[] = [];
  for (const merged of sheet.mergedCells) {
    if (!doMergedCellRangesIntersect(merged, range)) continue;
    if (!options.allowContainedMerges || !doesMergedCellRangeContainRange(range, merged))
      throw new DataFillError("mergedCells", "Cannot fill across merged cells.");
    merges.push(merged);
  }
  if (
    !options.includeHiddenTableMembers &&
    ([...(sheet.hiddenRows ?? [])].some((row) => row >= range.start.row && row <= range.end.row) ||
      [...(sheet.hiddenColumns ?? [])].some(
        (column) => column >= range.start.column && column <= range.end.column,
      ) ||
      createSheetFilterHiddenRowIntervals(sheet).some(
        (hidden) => hidden.start <= range.end.row && hidden.end >= range.start.row,
      ))
  )
    throw new DataFillError("hiddenCells", "Cannot fill hidden or filtered cells.");

  const evaluator = createWorkbookEvaluator(workbook, sheetId);
  // Projections only occupy empty cells and extend down and right from their root.
  if (sheet.cells.size && hasEmptyTarget(sheet, range)) {
    for (const [key, cell] of sheet.cells) {
      if (cell.content?.kind !== "formula") continue;
      const address = parseCellKey(key);
      if (address.row > range.end.row || address.column > range.end.column) continue;
      if (needsFullInvalidation(cell.content.formula.source)) evaluator.getComputedValue(address);
    }
    for (const item of evaluator.getSpillProjections?.() ?? [])
      if (isCellInRange(item.address, range))
        throw new DataFillError("spillCells", "Cannot fill a dynamic-array spill cell.");
  }
  return { sheet, range, evaluator, merges };
}
