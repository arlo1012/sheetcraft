import { inject, provide, type InjectionKey } from "vue";
import type { CellStyleDefinition } from "@sheetcraft/core/cell-styles";
import type { CellMergeMode, CellValueConversionMode } from "@sheetcraft/core/commands";
import type { PivotTableStyleDefinition } from "@sheetcraft/core/pivot-table-styles";
import type {
  CellBorderAction,
  CellBorderFormatPatch,
  CellStylePatch,
} from "@sheetcraft/core/style";
import type { TableStyleDefinition } from "@sheetcraft/core/table-styles";
import type { CellFormatTab } from "../cell-format/components/CellFormatDialog.vue";
import type { ConditionalFormatQuickRule } from "../conditional-formatting/components/ConditionalFormattingMenu.vue";
import type { FilterValueKey } from "./components/data-tool-state";

export interface HomeToolActions {
  history: {
    undo(): void;
    redo(): void;
  };
  format: {
    applyCellStyle(patch: CellStylePatch): void;
    applyCellBorders(action: CellBorderAction): void;
    updateBorderFormat(patch: CellBorderFormatPatch): void;
    openCellFormat(tab: CellFormatTab): void;
    activateFormatPainter(sticky?: boolean): void;
    adjustIndent(delta: -1 | 1): void;
    adjustNumberFormatDecimals(delta: -1 | 1): void;
    convertNumberType(mode: CellValueConversionMode): void;
    mergeSelection(mode: CellMergeMode): void;
    unmergeSelection(): void;
  };
  data: {
    autoSum(): void;
    sortSelection(direction: "ascending" | "descending"): void;
    applyFilter(keys: FilterValueKey[]): void;
    clearFilter(): void;
    freeze(mode: "panes" | "rows" | "columns" | "top-row" | "first-column"): void;
    unfreeze(): void;
    toggleProtection(): void;
  };
  conditionalFormatting: {
    open(kind?: ConditionalFormatQuickRule): void;
    clear(scope: "selection" | "sheet"): void;
  };
  cellStyles: {
    applyStyle(style: CellStyleDefinition): void;
    createStyle(): void;
    editStyle(style: CellStyleDefinition): void;
    deleteStyle(style: CellStyleDefinition): void;
    openMerge(): void;
  };
  tableStyles: {
    applyStyle(style: TableStyleDefinition): void;
    openStyle(style?: TableStyleDefinition): void;
    deleteStyle(style: TableStyleDefinition): void;
    openPivotStyle(style?: PivotTableStyleDefinition): void;
    deletePivotStyle(style: PivotTableStyleDefinition): void;
    clearStyle(): void;
    openSettings(): void;
  };
  insertImage(mode: "cell" | "floating"): void;
  insertHyperlink(): void;
  print(): void;
}

export const homeToolActionsKey: InjectionKey<HomeToolActions> = Symbol("home-tool-actions");

export function provideHomeToolActions(actions: HomeToolActions): void {
  provide(homeToolActionsKey, actions);
}

export function useHomeToolActions(): HomeToolActions {
  const actions = inject(homeToolActionsKey);
  if (!actions) throw new Error("Home tools require workspace actions.");
  return actions;
}
