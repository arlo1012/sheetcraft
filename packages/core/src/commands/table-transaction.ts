import { createSheetSparseState, type Workbook } from "../workbook.js";
import type { RestoreTableTransactionCommand } from "./contracts.js";

function clone<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value)) as Value;
}

export function createRestoreTableTransactionCommand(
  workbook: Workbook,
): RestoreTableTransactionCommand {
  return {
    type: "restoreTableTransaction",
    states: [...workbook.sheets.values()].map((sheet) => ({
      sheetId: sheet.id,
      state: createSheetSparseState(sheet),
    })),
    tableStyles: clone(workbook.tableStyles ?? []),
    ...(workbook.defaultTableStyleId ? { defaultTableStyleId: workbook.defaultTableStyleId } : {}),
    pivotTableStyles: clone(workbook.pivotTableStyles ?? []),
    ...(workbook.defaultPivotTableStyleId
      ? { defaultPivotTableStyleId: workbook.defaultPivotTableStyleId }
      : {}),
    definedNames: clone([...workbook.definedNames.values()]),
  };
}
