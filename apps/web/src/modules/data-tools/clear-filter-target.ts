import { createSetSheetFilterCriteriaCommand } from "@sheetcraft/core/commands";
import { getTableAtAddress } from "@sheetcraft/core/table-styles";
import type { CellAddress, Sheet, SheetFilter } from "@sheetcraft/core/workbook";

export function getClearFilterTarget(
  sheet: Sheet,
  address: CellAddress,
): { filter: SheetFilter | null; tableId?: string } {
  const table = getTableAtAddress(sheet, address);
  return table ? { filter: table.filter, tableId: table.id } : { filter: sheet.filter };
}

export function createClearFilterCriteriaCommand(
  sheetId: string,
  filter: SheetFilter,
  tableId?: string,
) {
  const command = createSetSheetFilterCriteriaCommand(sheetId, filter.range, [], {
    allowMergedCells: filter.allowMergedCells,
  });
  // A table filter can cover a subrange, and a worksheet filter can share its range.
  return { ...command, tableId: tableId ?? null };
}
