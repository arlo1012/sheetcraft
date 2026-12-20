import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { computed, ref } from "vue";
import {
  createAdvancedFilterCommand,
  createClearSheetFilterCommand,
  createMultiKeySortSheetRangeCommand,
  createSetSheetFilterCriteriaCommand,
  getSheetFilterColumnValueCounts,
  getSheetFilters,
  getSheetFilterValueKey,
} from "@sheetcraft/core/commands";
import { formatCellNumberValue } from "@sheetcraft/core/number-format";
import { getCellStyle, type CellRange } from "@sheetcraft/core/workbook";
import {
  readFilterPanelSettings,
  writeFilterPanelSettings,
  type FilterPanelSettings,
} from "../../shared/filter/filter-panel-settings";
import { createClearFilterCriteriaCommand, getClearFilterTarget } from "./clear-filter-target";
import type {
  DataToolFilterAnchor,
  DataToolFilterCriteria,
  DataToolFilterValueOption,
  FilterColorSort,
} from "./data-tools-types";
import { getSortColorColumns } from "./sort-color-options";
import {
  cloneRange,
  columnName,
  intersects,
  type DataToolControllerOptions,
  type DataToolTarget,
  type DataToolTargetContext,
} from "./useDataToolTarget";

/** Manages sheet auto-filter toggles, column filter dropdown state, and filter-driven sorting. */
export function useColumnFilterController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
  callbacks: {
    openSortForFilter: (column: number, target: DataToolTarget) => void;
    onSortApplied: () => void;
  },
) {
  const filterPanelSettings = ref(readFilterPanelSettings());
  const filterPanel = ref<{
    column: number;
    anchor?: DataToolFilterAnchor;
    target: DataToolTarget;
    tableId?: string;
  }>();

  function updateFilterPanelSettings(settings: FilterPanelSettings): void {
    Object.assign(filterPanelSettings.value, settings);
    writeFilterPanelSettings(settings);
  }

  function filterForRange(range: CellRange) {
    return getSheetFilters(targetContext.activeSheet.value).find(
      (filter) =>
        filter.range.start.row === range.start.row &&
        filter.range.start.column === range.start.column &&
        filter.range.end.row === range.end.row &&
        filter.range.end.column === range.end.column,
    );
  }

  const filterActive = computed(() => {
    void options.getRevision?.();
    return Boolean(targetContext.activeSheet.value.filter);
  });

  const filterState = computed(() => {
    void options.getRevision?.();
    const panel = filterPanel.value;
    const sheet = targetContext.activeSheet.value;
    if (!panel || panel.target.sheetId !== sheet.id) return undefined;
    const filter = filterForRange(panel.target.range) ?? {
      range: panel.target.range,
      columns: [],
    };
    const existing = filter.columns.find((item) => item.column === panel.column);
    const evaluator = options.getSheetEvaluator();
    const counts = getSheetFilterColumnValueCounts(sheet, filter.range, panel.column, evaluator, {
      allowMergedCells: filterPanelSettings.value.allowMergedCells,
    });
    const values = counts.map(({ value: key, count, address }) => ({
      key,
      count,
      label:
        key.kind === "blank"
          ? targetContext.t("dataTools.filter.blank")
          : key.kind === "error"
            ? `#${key.code}!`
            : formatCellNumberValue(
                key.value,
                address ? getCellStyle(sheet, address)?.numberFormat : undefined,
                {
                  locale: targetContext.locale.value,
                  dateSystem: options.getWorkbook().dateSystem,
                },
              ).text,
    }));
    const header = evaluator.getComputedValue({
      row: filter.range.start.row,
      column: panel.column,
    });
    const columnLabel = columnName(panel.column);
    const numeric = counts.filter((item) => item.value.kind === "number");
    const preferredKind = numeric.some(
      (item) => item.address && getCellStyle(sheet, item.address)?.numberFormat?.kind === "date",
    )
      ? ("date" as const)
      : numeric.length > 0
        ? ("number" as const)
        : ("text" as const);
    const colorColumn = getSortColorColumns(
      sheet,
      {
        start: { row: filter.range.start.row, column: panel.column },
        end: { row: filter.range.end.row, column: panel.column },
      },
      evaluator,
      { dateSystem: options.getWorkbook().dateSystem },
    )[0];
    return {
      visible: true,
      anchor: panel.anchor,
      columnLabel:
        header !== null && typeof header !== "object" && String(header).trim()
          ? `${header} (${columnLabel})`
          : columnLabel,
      values,
      appliedKeys: existing?.allowedValues ?? values.map((item) => item.key),
      criteria: existing?.condition,
      colors: {
        cellColors: colorColumn?.cellColors ?? [],
        fontColors: colorColumn?.fontColors ?? [],
      },
      preferredKind,
      hasCriteria: Boolean(existing),
      canSort:
        canUseSheetPermission(sheet, "sort") &&
        filter.range.end.row - filter.range.start.row > 1 &&
        !sheet.mergedCells.some((merge) => intersects(merge, filter.range)),
      includesMergedCells: sheet.mergedCells.some(
        (merge) =>
          merge.end.row > filter.range.start.row &&
          merge.start.row <= filter.range.end.row &&
          [panel.column, ...filter.columns.map((entry) => entry.column)].some(
            (column) => column >= merge.start.column && column <= merge.end.column,
          ),
      ),
      settings: filterPanelSettings.value,
      disabled: targetContext.disabled.value,
    };
  });

  function toggleFilter(): void {
    const target = targetContext.capture();
    if (!target) return;
    targetContext.execute(target, () =>
      targetContext.activeSheet.value.filter
        ? createClearSheetFilterCommand(target.sheetId)
        : createSetSheetFilterCriteriaCommand(target.sheetId, target.range, [], {
            allowMergedCells: filterPanelSettings.value.allowMergedCells,
          }),
    );
  }

  function clearFilter(): void {
    const target = targetContext.capture(false, "autoFilter");
    if (!target) return;
    const { filter, tableId } = getClearFilterTarget(
      targetContext.activeSheet.value,
      options.getSelection().address,
    );
    if (filter) {
      targetContext.execute(target, () =>
        createClearFilterCriteriaCommand(target.sheetId, filter, tableId),
      );
    }
  }

  function reapplyFilter(): void {
    const target = targetContext.capture(true, "autoFilter");
    const filter = targetContext.activeSheet.value.filter;
    if (!target || !filter) return;
    targetContext.execute(target, () =>
      filter.advanced
        ? createAdvancedFilterCommand(target.sheetId, filter.range, {
            mode: "inPlace",
            ...(filter.advanced.criteria ? { criteria: filter.advanced.criteria } : {}),
            uniqueOnly: filter.advanced.uniqueOnly,
            overwrite: false,
          })
        : createSetSheetFilterCriteriaCommand(target.sheetId, filter.range, filter.columns, {
            allowMergedCells: filter.allowMergedCells,
          }),
    );
    options.recalculate?.();
  }

  function openColumnFilter(
    request:
      | number
      | {
          column: number;
          range: CellRange;
          tableId?: string;
          anchor?: DataToolFilterAnchor;
        },
    anchor?: DataToolFilterAnchor,
  ): void {
    const sheet = targetContext.activeSheet.value;
    if (options.isBusy() || !options.flush() || !canUseSheetPermission(sheet, "autoFilter")) {
      return;
    }
    const column = typeof request === "number" ? request : request.column;
    const range = typeof request === "number" ? sheet.filter?.range : request.range;
    if (!range) return;
    const target: DataToolTarget = {
      permission: "autoFilter",
      sheetId: sheet.id,
      generation: options.getGeneration(),
      range: cloneRange(range),
    };
    filterPanel.value = {
      column,
      anchor: typeof request === "number" ? anchor : request.anchor,
      target,
      ...(typeof request === "number" || !request.tableId ? {} : { tableId: request.tableId }),
    };
  }

  function openFilterSort(): void {
    const panel = filterPanel.value;
    if (!panel || !options.flush()) return;
    if (!targetContext.valid(panel.target)) {
      targetContext.error(targetContext.t("dataTools.common.rangeChanged"));
      return;
    }
    if (!filterState.value?.canSort) return;
    filterPanel.value = undefined;
    callbacks.openSortForFilter(panel.column, panel.target);
  }

  function sortFilterColumn(direction: "ascending" | "descending"): void {
    const panel = filterPanel.value;
    if (
      panel &&
      targetContext.execute({ ...panel.target, permission: "sort" }, () =>
        createMultiKeySortSheetRangeCommand(
          panel.target.sheetId,
          panel.target.range,
          [{ column: panel.column, direction }],
          { hasHeader: true },
        ),
      )
    ) {
      filterPanel.value = undefined;
    }
  }

  function sortFilterColumnColor(payload: FilterColorSort): void {
    const panel = filterPanel.value;
    if (!panel || !filterState.value?.canSort) return;
    if (
      targetContext.execute({ ...panel.target, permission: "sort" }, () =>
        createMultiKeySortSheetRangeCommand(
          panel.target.sheetId,
          panel.target.range,
          [{ column: panel.column, direction: "ascending", ...payload }],
          { hasHeader: true },
        ),
      )
    ) {
      filterPanel.value = undefined;
      callbacks.onSortApplied();
    }
  }

  function applyColumnFilter(payload: {
    includedKeys: DataToolFilterValueOption["key"][];
    criteria?: DataToolFilterCriteria;
    allowMergedCells?: boolean;
  }): void {
    const panel = filterPanel.value;
    if (!panel) return;
    const filter = filterForRange(panel.target.range) ?? { range: panel.target.range, columns: [] };
    const nextColumns = filter.columns.filter((item) => item.column !== panel.column);
    const selected = new Set(payload.includedKeys.map(getSheetFilterValueKey));
    const available = filterState.value?.values ?? [];
    const allSelected =
      !payload.criteria &&
      available.length > 0 &&
      available.every((option) => selected.has(getSheetFilterValueKey(option.key)));
    if (!allSelected) {
      nextColumns.push({
        column: panel.column,
        allowedValues: payload.includedKeys.map((key) => ({ ...key })),
        ...(payload.criteria ? { condition: payload.criteria } : {}),
      });
    }
    if (
      targetContext.execute(panel.target, () =>
        createSetSheetFilterCriteriaCommand(panel.target.sheetId, filter.range, nextColumns, {
          allowMergedCells: payload.allowMergedCells ?? filter.allowMergedCells,
        }),
      )
    ) {
      filterPanel.value = undefined;
    }
  }

  function clearColumnFilter(): void {
    const panel = filterPanel.value;
    const filter = panel && filterForRange(panel.target.range);
    if (
      panel &&
      filter &&
      targetContext.execute(panel.target, () =>
        createSetSheetFilterCriteriaCommand(
          panel.target.sheetId,
          filter.range,
          filter.columns.filter((item) => item.column !== panel.column),
          { allowMergedCells: filter.allowMergedCells },
        ),
      )
    ) {
      filterPanel.value = undefined;
    }
  }

  function closeColumnFilter(): void {
    filterPanel.value = undefined;
  }

  return {
    filterActive,
    filterState,
    updateFilterPanelSettings,
    toggleFilter,
    clearFilter,
    reapplyFilter,
    openColumnFilter,
    openFilterSort,
    sortFilterColumn,
    sortFilterColumnColor,
    applyColumnFilter,
    clearColumnFilter,
    closeColumnFilter,
  };
}
