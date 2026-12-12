import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import type { TableStyleDefinition } from "@sheetcraft/core/table-styles";
import type { SheetTable } from "@sheetcraft/core/workbook";

export interface TableStylesMenuActions {
  applyStyle(style: TableStyleDefinition): void;
  openStyle(style?: TableStyleDefinition): void;
  deleteStyle(style: TableStyleDefinition): void;
  openPivotStyle(style?: PivotTableStyleDefinition): void;
  deletePivotStyle(style: PivotTableStyleDefinition): void;
  clearStyle(): void;
  openSettings(): void;
}

export type CreateTableDraft = {
  range: string;
  mode: "styleOnly" | "table";
  headerRows: number;
  hasHeaders: boolean;
  filterButton: boolean;
};
export type TableSettingsDraft = Pick<
  SheetTable,
  | "name"
  | "headerRow"
  | "totalRow"
  | "firstColumn"
  | "lastColumn"
  | "bandedRows"
  | "bandedColumns"
  | "filterButton"
> & { range: string };

export type TableOptionsPatch = Partial<
  Pick<
    SheetTable,
    | "headerRow"
    | "totalRow"
    | "firstColumn"
    | "lastColumn"
    | "bandedRows"
    | "bandedColumns"
    | "filterButton"
  >
>;
