import {
  createClearSheetFilterCommand,
  createSetSheetFilterCriteriaCommand,
} from "@sheetcraft/core/commands";
import { isCellInRange } from "@sheetcraft/core/coordinates";
import { getTableAtAddress } from "@sheetcraft/core/table-styles";
import type { CellAddress, Sheet, SheetFilter } from "@sheetcraft/core/workbook";

export function getClearFilterTarget(
  sheet: Sheet,
  address: CellAddress,
): { filter: SheetFilter | null; tableId?: string } {
  const table = getTableAtAddress(sheet, address);
  const worksheetFilter = sheet.filter;
  const coversAdvancedFilter =
    worksheetFilter?.advanced && isCellInRange(address, worksheetFilter.range);
  if (table && (table.filter?.columns.length || table.filter?.advanced || !coversAdvancedFilter)) {
    return { filter: table.filter, tableId: table.id };
  }
  // Protected sheets allow changes to existing AutoFilter criteria only.
  return {
    filter: sheet.properties.protected && worksheetFilter?.advanced ? null : worksheetFilter,
  };
}

export function createClearFilterCriteriaCommand(
  sheetId: string,
  filter: SheetFilter,
  tableId?: string,
) {
  if (tableId === undefined && filter.advanced) return createClearSheetFilterCommand(sheetId);
  const command = createSetSheetFilterCriteriaCommand(sheetId, filter.range, [], {
    allowMergedCells: filter.allowMergedCells,
  });
  // A table filter can cover a subrange, and a worksheet filter can share its range.
  return { ...command, tableId: tableId ?? null };
}
