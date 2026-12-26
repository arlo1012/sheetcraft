import { computed, type ComputedRef, type Ref } from "vue";
import { doMergedCellRangesIntersect } from "@sheetcraft/core/merged-cells";
import {
  createClearSheetFilterCommand,
  createSetSheetFilterCriteriaCommand,
  createSetSheetFreezePanesCommand,
  createSortSheetRangeCommand,
  getCellMergeModeAvailability,
  getSheetFilterColumnDistinctValues,
  getSheetFilterValueKey,
  getSheetFilters,
  type CellMergeMode,
  type SortDirection,
  type WorkbookCommand,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import { createFormulaError } from "@sheetcraft/core/formula";
import { formatComputedValueForDisplay } from "@sheetcraft/core/input";
import { isCellStyleRangeSupported } from "@sheetcraft/core/style-state";
import { getTableAtAddress } from "@sheetcraft/core/table-styles";
import type {
  CellAddress,
  CellRange,
  Sheet,
  SheetEvaluator,
  SheetFilterValue,
} from "@sheetcraft/core/workbook";
import {
  areCellAddressesEqual,
  isCellInRange,
  type SelectionMode,
} from "@sheetcraft/sheet-engine/selection";
import {
  createClearFilterCriteriaCommand,
  getClearFilterTarget,
} from "../../modules/data-tools/clear-filter-target";
import { findSmartSelectRegion } from "../../modules/sheet-grid/data-region-navigation";
import type {
  FilterValueKey,
  HomeDataToolState,
  MergeCellsState,
} from "../../modules/home-tools/components/data-tool-state";
import type { DeferredSelectionSnapshot } from "../../modules/workbook/composables/useDeferredSelectionSnapshot";
import type { MessageKey } from "../../shared/i18n";
import type { CellFormatSelection } from "./useWorkspaceControllerFormatting";

type DataToolOptions = {
  activeSheet: ComputedRef<Sheet>;
  activeAddress: ComputedRef<CellAddress>;
  activeSelectionRange: ComputedRef<CellRange>;
  activeSelectionMode: ComputedRef<SelectionMode>;
  toolbarSelection: Readonly<Ref<DeferredSelectionSnapshot>>;
  activeSheetEvaluator: ComputedRef<SheetEvaluator>;
  workbookVersion: Ref<number>;
  calculationVersion: Ref<number>;
  t: (key: MessageKey) => string;
  executeFeature: (
    createCommand: () => WorkbookCommand,
    operation: WorkbookOperation,
    failureKey: MessageKey,
  ) => boolean;
  showWorkspaceStatus: (status: { key: MessageKey }) => void;
  clearGridClipboard: () => void;
};

function areRangesEqual(left: CellRange, right: CellRange): boolean {
  return (
    areCellAddressesEqual(left.start, right.start) && areCellAddressesEqual(left.end, right.end)
  );
}

/** Toolbar availability follows the settled selection. Commands target the live selection. */
export function useWorkspaceControllerDataTools({
  activeSheet,
  activeAddress,
  activeSelectionRange,
  activeSelectionMode,
  toolbarSelection,
  activeSheetEvaluator,
  workbookVersion,
  calculationVersion,
  t,
  executeFeature,
  showWorkspaceStatus,
  clearGridClipboard,
}: DataToolOptions) {
  const dataToolState = computed<HomeDataToolState>(() => {
    void workbookVersion.value;
    void calculationVersion.value;
    const sheet = activeSheet.value;
    const selection = toolbarSelection.value;
    const filters = getSheetFilters(sheet);
    const filterRange = getFilterTargetRange(selection, filters);
    const sortRange = getSortTargetRange(selection);
    const activeFilter =
      filterRange && filters.find((filter) => areRangesEqual(filter.range, filterRange));
    const intersectingFilter =
      sortRange && filters.find((filter) => doMergedCellRangesIntersect(sortRange, filter.range));
    const isUnmerged = (range: CellRange) =>
      !sheet.mergedCells.some((merged) => doMergedCellRangesIntersect(merged, range));
    const filterEnabled = !!filterRange && isUnmerged(filterRange);
    const column = selection.activeAddress.column;
    const evaluator = activeSheetEvaluator.value;
    const criterion = activeFilter?.columns.find((entry) => entry.column === column);
    // Distinct values can require a full column scan. Resolve only on first access.
    let values: HomeDataToolState["filter"]["options"] | undefined;
    let keys: HomeDataToolState["filter"]["appliedKeys"] | undefined;
    return {
      activeCell: { ...selection.activeAddress },
      sortEnabled:
        !!sortRange &&
        isUnmerged(sortRange) &&
        (!intersectingFilter ||
          areRangesEqual(sortRange, getFilterDataRange(intersectingFilter.range))),
      filterEnabled,
      freezeEnabled: true,
      filter: {
        active: !!activeFilter,
        get options() {
          return (values ??= filterEnabled
            ? getSheetFilterColumnDistinctValues(sheet, filterRange, column, evaluator).map(
                (key) => ({ key, label: formatFilterValueLabel(key) }),
              )
            : []);
        },
        get appliedKeys() {
          return (keys ??= (
            criterion?.allowedValues ?? this.options.map((option) => option.key)
          ).map((value) => ({ ...value })));
        },
      },
      freeze: { ...sheet.freezePanes },
    };
  });
  const mergeState = computed<MergeCellsState>(() => {
    void workbookVersion.value;
    const sheet = activeSheet.value;
    const selection = toolbarSelection.value;
    const range = selection.range;
    const cellSelection = selection.mode === "cells";
    const intersectsMerge = sheet.mergedCells.some((merged) =>
      doMergedCellRangesIntersect(merged, range),
    );
    const crossesFreeze =
      (range.start.row < sheet.freezePanes.rows && range.end.row >= sheet.freezePanes.rows) ||
      (range.start.column < sheet.freezePanes.columns &&
        range.end.column >= sheet.freezePanes.columns);
    const intersectsFilter = Boolean(
      sheet.filter && doMergedCellRangesIntersect(sheet.filter.range, range),
    );
    const hasMultipleCells =
      range.start.row !== range.end.row || range.start.column !== range.end.column;
    const canUseModes =
      cellSelection &&
      hasMultipleCells &&
      isCellStyleRangeSupported(range) &&
      !sheet.properties.protected;
    const available = (mode: CellMergeMode) =>
      canUseModes && getCellMergeModeAvailability(sheet, range, mode, activeSheetEvaluator.value);
    return {
      canMerge:
        cellSelection &&
        hasMultipleCells &&
        !intersectsMerge &&
        !crossesFreeze &&
        !intersectsFilter,
      canUnmerge: cellSelection && intersectsMerge,
      availableModes: {
        all: available("all"),
        center: available("center"),
        "same-columns": available("same-columns"),
        "same-rows": available("same-rows"),
        content: available("content"),
        across: available("across"),
      },
    };
  });

  function getCellFormatMergeState(
    sheet: Sheet,
    range: CellRange,
  ): CellFormatSelection["mergeState"] {
    const intersecting = sheet.mergedCells.filter((merged) =>
      doMergedCellRangesIntersect(merged, range),
    );
    const exactMerge = intersecting.some((merged) => areRangesEqual(merged, range));
    return {
      canMerge: mergeState.value.canMerge,
      canUnmerge: mergeState.value.canUnmerge,
      merged: exactMerge ? "on" : intersecting.length > 0 ? "mixed" : "off",
    };
  }

  function getFilterDataRange(range: CellRange): CellRange {
    return {
      start: { row: range.start.row + 1, column: range.start.column },
      end: { ...range.end },
    };
  }

  function liveSelection(): DeferredSelectionSnapshot {
    return {
      range: activeSelectionRange.value,
      activeAddress: activeAddress.value,
      mode: activeSelectionMode.value,
    };
  }

  function findColumnSelectionUsedRange(
    sheet: Sheet,
    startColumn: number,
    endColumn: number,
  ): CellRange | null {
    let maxRow = -1;
    for (const key of sheet.cells.keys()) {
      const separator = key.indexOf(":");
      const row = Number(key.slice(0, separator));
      const column = Number(key.slice(separator + 1));
      if (column >= startColumn && column <= endColumn && row > maxRow) {
        maxRow = row;
      }
    }
    return maxRow > 0
      ? { start: { row: 0, column: startColumn }, end: { row: maxRow, column: endColumn } }
      : null;
  }

  function getFilterTargetRange(
    selection = liveSelection(),
    filters = getSheetFilters(activeSheet.value),
  ): CellRange | null {
    const sheet = activeSheet.value;
    if (selection.mode === "columns") {
      const { start, end } = selection.range;
      const existing = filters.find(
        ({ range }) =>
          range.start.column <= end.column && range.end.column >= start.column,
      );
      return existing?.range ?? findColumnSelectionUsedRange(sheet, start.column, end.column);
    }
    if (selection.mode !== "cells") return null;
    const filter = filters.find(({ range }) => isCellInRange(selection.activeAddress, range));
    if (filter) return filter.range;
    const { range } = selection;
    if (range.end.row > range.start.row) return range;
    const region = findSmartSelectRegion(sheet, selection.activeAddress);
    return region && region.end.row > region.start.row ? region : null;
  }

  function getSortTargetRange(selection = liveSelection()): CellRange | null {
    const sheet = activeSheet.value;
    if (selection.mode === "columns") {
      return findColumnSelectionUsedRange(
        sheet,
        selection.range.start.column,
        selection.range.end.column,
      );
    }
    if (selection.mode !== "cells") return null;
    const table = getTableAtAddress(sheet, selection.activeAddress);
    let { range } = selection;
    if (table) {
      const { start, end } = table.range;
      range = {
        start: { ...start, row: start.row + (table.headerRow ? 1 : 0) },
        end: { ...end, row: end.row - (table.totalRow ? 1 : 0) },
      };
    } else if (sheet.filter && isCellInRange(selection.activeAddress, sheet.filter.range)) {
      range = getFilterDataRange(sheet.filter.range);
    } else if (range.end.row === range.start.row) {
      const region = findSmartSelectRegion(sheet, selection.activeAddress);
      if (region && region.end.row > region.start.row) range = region;
    }
    return range.end.row > range.start.row ? range : null;
  }

  function formatFilterValueLabel(value: SheetFilterValue): string {
    if (value.kind === "blank") return t("cell.blank");
    if (value.kind === "string" && value.value === "") return '""';
    return formatComputedValueForDisplay(
      value.kind === "error" ? createFormulaError(value.code) : value.value,
    );
  }

  function sortSelection(direction: SortDirection): void {
    const range = getSortTargetRange();
    if (!range || !dataToolState.value.sortEnabled) {
      showWorkspaceStatus({ key: "workspace.sortUnavailable" });
      return;
    }
    const column = activeAddress.value.column;
    const sorted = executeFeature(
      () => createSortSheetRangeCommand(activeSheet.value.id, range, column, direction),
      "data.sort",
      "workspace.sortUnavailable",
    );
    if (sorted) clearGridClipboard();
  }

  function applyFilter(includedKeys: FilterValueKey[]): void {
    const range = getFilterTargetRange();
    if (!range || !dataToolState.value.filterEnabled) {
      showWorkspaceStatus({ key: "workspace.filterUnavailable" });
      return;
    }
    const column = activeAddress.value.column;
    const valuesByKey = new Map<string, SheetFilterValue>();
    for (const value of includedKeys) valuesByKey.set(getSheetFilterValueKey(value), { ...value });
    const allowedValues = [...valuesByKey.values()];
    const options = dataToolState.value.filter.options;
    const allSelected =
      allowedValues.length === options.length &&
      options.every((option) => valuesByKey.has(getSheetFilterValueKey(option.key)));
    const currentFilter = getSheetFilters(activeSheet.value).find((filter) =>
      areRangesEqual(filter.range, range),
    );
    // The command constructor snapshots the retained criteria.
    const columns = currentFilter?.columns.filter((criterion) => criterion.column !== column) ?? [];
    if (!allSelected) columns.push({ column, allowedValues });
    executeFeature(
      () =>
        createSetSheetFilterCriteriaCommand(activeSheet.value.id, range, columns, {
          allowMergedCells: currentFilter?.allowMergedCells,
        }),
      "data.filter",
      "workspace.filterUnavailable",
    );
  }

  function clearFilter(): void {
    const sheet = activeSheet.value;
    const { filter, tableId } = getClearFilterTarget(sheet, activeAddress.value);
    if (!filter) return;
    executeFeature(
      () =>
        tableId !== undefined
          ? createClearFilterCriteriaCommand(sheet.id, filter, tableId)
          : createClearSheetFilterCommand(sheet.id),
      "data.filter",
      "workspace.filterUnavailable",
    );
  }

  function freeze(mode: "panes" | "rows" | "columns" | "top-row" | "first-column"): void {
    if (mode === "top-row") return setFreezePanes({ rows: 1, columns: 0 });
    if (mode === "first-column") return setFreezePanes({ rows: 0, columns: 1 });
    setFreezePanes({
      rows: mode === "columns" ? 0 : activeAddress.value.row,
      columns: mode === "rows" ? 0 : activeAddress.value.column,
    });
  }

  function unfreeze(): void {
    setFreezePanes({ rows: 0, columns: 0 });
  }

  function setFreezePanes(freezePanes: { rows: number; columns: number }): void {
    executeFeature(
      () => createSetSheetFreezePanesCommand(activeSheet.value.id, freezePanes),
      "view.freeze",
      "workspace.freezeUnavailable",
    );
  }

  return {
    dataToolState,
    mergeState,
    getCellFormatMergeState,
    sortSelection,
    applyFilter,
    clearFilter,
    freeze,
    unfreeze,
    setFreezePanes,
  };
}
