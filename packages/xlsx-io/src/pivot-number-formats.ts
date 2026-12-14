import type { Workbook, CellAddress } from "@sheetcraft/core/workbook";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import { resolvePivotTableSource, type SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import { readXlsxWorksheetStyleIds } from "./hyperlinks.js";
import { builtinNumberFormat, toExcelNumberFormat } from "./number-format.js";
import { attr, child, nodes, parseXml } from "./pivot-xml.js";

/** Reuse the generated style table's IDs, including custom date/currency formats. */
export function createPivotNumberFormatReader(
  entries: Record<string, Uint8Array>,
  workbook: Workbook,
): {
  source: (table: SheetPivotTable, fieldCount: number) => number[];
  values: (sheetId: string, table: SheetPivotTable) => Array<number | undefined>;
  calculatedFields: (table: SheetPivotTable) => number[];
} {
  const sheets = [...workbook.sheets.values()];
  const sheetStyles = readXlsxWorksheetStyleIds(entries);
  const styleRoot = child(parseXml(entries["xl/styles.xml"]), "styleSheet");
  const formats = nodes(child(styleRoot, "cellXfs").xf).map((xf) =>
    Number(attr(xf, "numFmtId", "0")),
  );
  const codeToId = new Map<string, number>();
  for (let id = 0; id < 50; id++) {
    const builtin = builtinNumberFormat(id);
    if (builtin && !codeToId.has(builtin)) codeToId.set(builtin, id);
  }
  for (const numFmt of nodes(child(styleRoot, "numFmts").numFmt)) {
    const code = attr(numFmt, "formatCode");
    const id = Number(attr(numFmt, "numFmtId", "0"));
    if (code && id > 0) codeToId.set(code, id);
  }
  const byFormat = (format: CellNumberFormat | undefined): number | undefined => {
    if (!format) return undefined;
    return codeToId.get(toExcelNumberFormat(format));
  };
  const formatAt = (sheetId: string, address: CellAddress): number => {
    const index = sheets.findIndex((sheet) => sheet.id === sheetId);
    const styleId = sheetStyles[index]?.get(formatCellAddress(address));
    return styleId === undefined ? 0 : (formats[styleId] ?? 0);
  };
  return {
    values: (sheetId, table) =>
      table.values.map((value, index) => {
        const useDataOnRows = table.dataOnRows === true && table.values.length > 0;
        const labelCols = table.resultLayout?.labelColumns ?? 1;
        const headerRows = table.resultLayout?.headerRows ?? 1;
        let row = table.anchor.row + headerRows;
        let column = table.anchor.column + labelCols + index;
        if (useDataOnRows) {
          const measureRow = table.resultLayout?.rowMeasureIndices?.indexOf(index) ?? -1;
          row = table.anchor.row + (measureRow >= 0 ? measureRow : headerRows + index);
          column = table.anchor.column + labelCols;
        }
        const id = formatAt(sheetId, { row, column });
        if (id > 0) return id;
        if (value.numberFormat !== undefined) return byFormat(value.numberFormat) ?? 0;
        if (value.calculatedField !== undefined) {
          const cf = table.calculatedFields?.find(
            (entry) =>
              entry.name.trim().toLowerCase() === value.calculatedField!.trim().toLowerCase(),
          );
          if (cf?.numberFormat) return byFormat(cf.numberFormat) ?? 0;
        }
        return undefined;
      }),
    calculatedFields: (table) =>
      (table.calculatedFields ?? []).map((cf) => byFormat(cf.numberFormat) ?? 0),
    source: (table, fieldCount) => {
      const source =
        table.sourceTableId === undefined
          ? table.source
          : resolvePivotTableSource(workbook, table).range;
      return Array.from({ length: fieldCount }, (_, field) => {
        if (!table.consolidation)
          return source
            ? formatAt(table.sourceSheetId, {
                row: source.start.row + 1,
                column: source.start.column + field,
              })
            : 0;
        const area = table.consolidation.ranges[0];
        if (!area?.range || field > 2) return 0;
        return formatAt(area.sheetId, {
          row: area.range.start.row + (field === 1 ? 0 : 1),
          column: area.range.start.column + (field === 0 ? 0 : 1),
        });
      });
    },
  };
}
