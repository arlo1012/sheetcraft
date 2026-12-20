import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { computed, ref } from "vue";
import {
  createAdvancedFilterCommand,
  createClearSheetFilterCommand,
  createMultiKeySortSheetRangeCommand,
  createSetSheetFilterCommand,
  createSetSheetFilterCriteriaCommand,
  getSheetFilterColumnValueCounts,
  getSheetFilterForRange,
  getSheetFilterValueKey,
} from "@sheetcraft/core/commands";
import { calendarDateFormat, formatCellNumberValue } from "@sheetcraft/core/number-format";
import {
  createFilterDatePeriodCondition,
  getCellStyle,
  type CellRange,
} from "@sheetcraft/core/workbook";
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

  function filterForPanel(panel: NonNullable<typeof filterPanel.value>) {
    return getSheetFilterForRange(
      targetContext.activeSheet.value,
      panel.target.range,
      panel.tableId ?? null,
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
    const filter = filterForPanel(panel) ?? {
      range: panel.target.range,
      columns: [],
    };
    const existing = filter.columns.find((item) => item.column === panel.column);
    const evaluator = options.getSheetEvaluator();
    const counts = getSheetFilterColumnValueCounts(sheet, filter.range, panel.column, evaluator, {
      allowMergedCells: filterPanelSettings.value.allowMergedCells,
      tableId: panel.tableId ?? null,
    });
    const condition = existing?.condition;
    let hasDate =
      condition?.kind === "date" ||
      (condition?.kind === "compound" &&
        condition.conditions.every((item) => item.kind === "date"));
    let hasNumber = false;
    const formatOptions = {
      locale: targetContext.locale.value,
      dateSystem: options.getWorkbook().dateSystem,
    };
    const values = counts.map(({ value: key, count, address }) => {
      if (key.kind === "blank")
        return { key, count, label: targetContext.t("dataTools.filter.blank") };
      if (key.kind === "error") return { key, count, label: `#${key.code}!` };
      const format = address ? getCellStyle(sheet, address)?.numberFormat : undefined;
      if (key.kind === "number") {
        hasNumber = true;
        hasDate ||= Boolean(calendarDateFormat(format, key.value));
      }
      return { key, count, label: formatCellNumberValue(key.value, format, formatOptions).text };
    });
    const header = evaluator.getComputedValue({
      row: filter.range.start.row,
      column: panel.column,
    });
    const columnLabel = columnName(panel.column);
    const preferredKind = hasDate
      ? ("date" as const)
      : hasNumber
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
      disabled: options.isBusy() || !canUseSheetPermission(sheet, "autoFilter"),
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
    const target = targetContext.capture(false, "autoFilter");
    if (!target) return;
    const { filter, tableId } = getClearFilterTarget(
      targetContext.activeSheet.value,
      options.getSelection().address,
    );
    if (!filter) return;
    const applied = targetContext.execute(target, () => {
      if (filter.advanced && tableId === undefined) {
        return createAdvancedFilterCommand(target.sheetId, filter.range, {
          mode: "inPlace",
          ...(filter.advanced.criteria ? { criteria: filter.advanced.criteria } : {}),
          uniqueOnly: filter.advanced.uniqueOnly,
          overwrite: false,
        });
      }
      const now = new Date();
      const { dateSystem } = options.getWorkbook();
      const columns = filter.columns.map((column) => {
        const condition = column.condition;
        if (condition?.kind !== "compound" || condition.datePeriod === undefined) return column;
        return {
          ...column,
          condition: createFilterDatePeriodCondition(condition.datePeriod, now, dateSystem),
        };
      });
      return {
        ...createSetSheetFilterCommand(target.sheetId, { ...filter, columns }),
        tableId: tableId ?? null,
      };
    });
    if (applied) options.recalculate?.();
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
    const filter = filterForPanel(panel) ?? { range: panel.target.range, columns: [] };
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
      targetContext.execute(panel.target, () => ({
        ...createSetSheetFilterCriteriaCommand(panel.target.sheetId, filter.range, nextColumns, {
          allowMergedCells: payload.allowMergedCells ?? filter.allowMergedCells,
        }),
        tableId: panel.tableId ?? null,
      }))
    ) {
      filterPanel.value = undefined;
    }
  }

  function clearColumnFilter(): void {
    const panel = filterPanel.value;
    const filter = panel && filterForPanel(panel);
    if (
      panel &&
      filter &&
      targetContext.execute(panel.target, () => ({
        ...createSetSheetFilterCriteriaCommand(
          panel.target.sheetId,
          filter.range,
          filter.columns.filter((item) => item.column !== panel.column),
          { allowMergedCells: filter.allowMergedCells },
        ),
        tableId: panel.tableId ?? null,
      }))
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
