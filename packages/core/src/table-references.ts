import type { StructuredFormulaReference } from "./formula/types.js";
import type { SheetTable, Workbook } from "./workbook.js";

/** Resolves a structured reference to its inclusive A1 bounds. */
export function resolveTableReferenceBounds(
  workbook: Workbook,
  fromSheetId: string,
  reference: StructuredFormulaReference,
  formulaAddress?: { row: number; column: number },
): {
  sheetId: string;
  start: { row: number; column: number };
  end: { row: number; column: number };
} | null {
  let sheetId = fromSheetId;
  let table: SheetTable | undefined;
  if (reference.tableName) {
    for (const sheet of workbook.sheets.values()) {
      const found = (sheet.tables ?? []).find(
        (item) => item.name.toLowerCase() === reference.tableName!.toLowerCase(),
      );
      if (found) {
        table = found;
        sheetId = sheet.id;
        break;
      }
    }
  } else if (formulaAddress) {
    table = (workbook.sheets.get(fromSheetId)?.tables ?? []).find(
      (item) =>
        formulaAddress.row >= item.range.start.row &&
        formulaAddress.row <= item.range.end.row &&
        formulaAddress.column >= item.range.start.column &&
        formulaAddress.column <= item.range.end.column,
    );
  }
  if (!table) return null;
  const start = { ...table.range.start };
  const end = { ...table.range.end };
  if (reference.scope === "data" || reference.scope === "this-row") {
    start.row += table.headerRow ? 1 : 0;
    end.row -= table.totalRow ? 1 : 0;
  } else if (reference.scope === "headers") {
    if (!table.headerRow) return null;
    end.row = start.row;
  } else if (reference.scope === "totals") {
    if (!table.totalRow) return null;
    start.row = end.row;
  }
  if (reference.scope === "this-row") {
    if (!formulaAddress || formulaAddress.row < start.row || formulaAddress.row > end.row) {
      return null;
    }
    start.row = formulaAddress.row;
    end.row = formulaAddress.row;
  }
  if (reference.columns.length) {
    const indexes = reference.columns.map((column) =>
      table!.columns.findIndex((entry) => entry.name.toLowerCase() === column.name.toLowerCase()),
    );
    if (indexes.some((index) => index < 0)) return null;
    start.column = table.range.start.column + Math.min(...indexes);
    end.column = table.range.start.column + Math.max(...indexes);
  }
  return start.row <= end.row ? { sheetId, start, end } : null;
}
