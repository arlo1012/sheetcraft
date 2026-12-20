import { computed } from "vue";
import { resolveDataRange } from "@sheetcraft/core/data-range";
import { getClearFilterTarget } from "./clear-filter-target";
import type { DataToolCapabilities } from "./data-tools-types";
import { canUngroupOutlineRange, getOutlineDetailTargets } from "./outline-selection";
import { useAdvancedFilterController } from "./useAdvancedFilterController";
import { useColumnFilterController } from "./useColumnFilterController";
import { useConsolidateController } from "./useConsolidateController";
import { useDataComparisonController } from "./useDataComparisonController";
import { useDataProofreadingController } from "./useDataProofreadingController";
import {
  columnName,
  intersects,
  rangeLabel,
  useDataToolTarget,
  type DataToolControllerOptions,
} from "./useDataToolTarget";
import { useDropdownListController } from "./useDropdownListController";
import { useDuplicateToolsController } from "./useDuplicateToolsController";
import { useFillToolsController } from "./useFillToolsController";
import { useLookupFillController } from "./useLookupFillController";
import { useOutlineAndSubtotalController } from "./useOutlineAndSubtotalController";
import { useRemoveDuplicatesController } from "./useRemoveDuplicatesController";
import { useSimulationController } from "./useSimulationController";
import { useSortController } from "./useSortController";
import { useTextToColumnsController } from "./useTextToColumnsController";
import { useValidationController } from "./useValidationController";

export function useDataToolsController(options: DataToolControllerOptions) {
  const targetContext = useDataToolTarget(options);
  const analysisOptions = {
    ...options,
    getRevision: options.getRevision ?? options.getGeneration,
    navigateToCell: options.navigateToCell ?? (() => {}),
  };

  const simulation = useSimulationController(analysisOptions);
  const proofreading = useDataProofreadingController(analysisOptions);
  const advancedFilter = useAdvancedFilterController(options);
  const duplicates = useDuplicateToolsController(options);
  const consolidate = useConsolidateController(options);
  const lookupFill = useLookupFillController(options);
  const fillTools = useFillToolsController(options);
  const dropdownList = useDropdownListController(options);
  const comparison = useDataComparisonController(options);

  const sortController = useSortController(options, targetContext);
  const columnFilterController = useColumnFilterController(options, targetContext, {
    openSortForFilter: sortController.openSortForFilter,
    onSortApplied: () => {
      sortController.sortVisible.value = false;
    },
  });
  const textToColumnsController = useTextToColumnsController(options, targetContext);
  const removeDuplicatesController = useRemoveDuplicatesController(options, targetContext);
  const validationController = useValidationController(options, targetContext);
  const outlineController = useOutlineAndSubtotalController(options, targetContext);

  const capabilities = computed<DataToolCapabilities>(() => {
    void options.getRevision?.();
    const sheet = targetContext.activeSheet.value;
    const selection = options.getSelection();
    const range =
      sheet.filter && intersects(sheet.filter.range, selection.range)
        ? sheet.filter.range
        : resolveDataRange(sheet, selection.range);
    const rows = range.end.row - range.start.row;
    const merged = sheet.mergedCells.some((item) => intersects(item, range));
    const filtered = Boolean(sheet.filter && intersects(sheet.filter.range, range));
    const { filter } = getClearFilterTarget(sheet, selection.address);
    return {
      sort: rows > (filtered ? 1 : 0) && !merged && !(filtered && sheet.filter?.advanced),
      split:
        selection.range.start.column === selection.range.end.column &&
        !sheet.mergedCells.some((item) => intersects(item, selection.range)) &&
        !(sheet.filter && intersects(sheet.filter.range, selection.range)),
      removeDuplicates: rows > 0 && !filtered && !merged,
      subtotal:
        (rows > 1 && range.end.column > range.start.column && !filtered && !merged) ||
        Boolean(sheet.subtotalMetadata?.length),
      ungroupRows: canUngroupOutlineRange(sheet, selection, "row"),
      ungroupColumns: canUngroupOutlineRange(sheet, selection, "column"),
      clearOutline: Boolean(sheet.outlineGroups?.length),
      expand:
        getOutlineDetailTargets(sheet, outlineController.selectedOutlineRoots.value, false).length >
        0,
      collapse:
        getOutlineDetailTargets(sheet, outlineController.selectedOutlineRoots.value, true).length >
        0,
      clearFilter: Boolean(filter?.columns.length || filter?.advanced),
      reapplyFilter: Boolean(filter),
    };
  });

  const visibleDialogTarget = computed(() =>
    sortController.sortVisible.value
      ? sortController.sortTarget.value
      : textToColumnsController.textToColumnsVisible.value
        ? textToColumnsController.textTarget.value
        : removeDuplicatesController.removeDuplicatesVisible.value
          ? removeDuplicatesController.duplicateTarget.value
          : validationController.validationVisible.value
            ? validationController.validationTarget.value
            : outlineController.subtotalVisible.value
              ? outlineController.subtotalTarget.value
              : undefined,
  );

  const dialogColumns = computed(() => {
    void options.getRevision?.();
    const target = visibleDialogTarget.value;
    if (!target) return [];
    const sheet = targetContext.activeSheet.value;
    const tableId = removeDuplicatesController.removeDuplicatesVisible.value
      ? removeDuplicatesController.duplicateTarget.value?.tableId
      : undefined;
    const table = tableId && sheet.tables?.find((entry) => entry.id === tableId);
    if (table) {
      return table.columns.map((entry, offset) => ({
        column: table.range.start.column + offset,
        label: columnName(table.range.start.column + offset),
        header: entry.name,
      }));
    }
    const columns = targetContext.columnsFor(target);
    if (!outlineController.subtotalVisible.value) return columns;
    const generatedColumns = new Set(
      (sheet.subtotalMetadata ?? []).flatMap((entry) => entry.generatedColumns ?? []),
    );
    return columns.filter((column) => !generatedColumns.has(column.column));
  });

  const dialogRangeLabel = computed(() => {
    const target = visibleDialogTarget.value;
    return target ? rangeLabel(target.range) : "";
  });

  return {
    ...simulation,
    ...proofreading,
    ...advancedFilter,
    ...duplicates,
    ...comparison,
    ...lookupFill,
    ...dropdownList,
    ...fillTools,
    ...consolidate,
    disabled: targetContext.disabled,
    capabilities,
    columns: dialogColumns,
    rangeLabel: dialogRangeLabel,
    sortInitial: sortController.sortInitial,
    sortColorColumns: sortController.sortColorColumns,
    sortIconColumns: sortController.sortIconColumns,
    sortVisible: sortController.sortVisible,
    sort: sortController.sort,
    applySort: sortController.applySort,
    openSort: sortController.openSort,
    closeSort: sortController.closeSort,
    splitPreview: textToColumnsController.splitPreview,
    splitPreviewRows: textToColumnsController.splitPreviewRows,
    splitSourceRows: textToColumnsController.splitSourceRows,
    splitSuggestions: textToColumnsController.splitSuggestions,
    splitPreviewError: textToColumnsController.splitPreviewError,
    splitColumnCount: textToColumnsController.splitColumnCount,
    splitDestinationLabel: textToColumnsController.splitDestinationLabel,
    textToColumnsVisible: textToColumnsController.textToColumnsVisible,
    openTextToColumns: textToColumnsController.openTextToColumns,
    applyTextToColumns: textToColumnsController.applyTextToColumns,
    updateTextToColumnsDraft: textToColumnsController.updateTextToColumnsDraft,
    closeTextToColumns: textToColumnsController.closeTextToColumns,
    duplicateCount: removeDuplicatesController.duplicateCount,
    removeDuplicatesVisible: removeDuplicatesController.removeDuplicatesVisible,
    removeDuplicatesInitial: removeDuplicatesController.removeDuplicatesInitial,
    removeDuplicatesIsTable: removeDuplicatesController.removeDuplicatesIsTable,
    updateRemoveDuplicatesDraft: removeDuplicatesController.updateRemoveDuplicatesDraft,
    openRemoveDuplicates: removeDuplicatesController.openRemoveDuplicates,
    openTableRemoveDuplicates: removeDuplicatesController.openTableRemoveDuplicates,
    applyRemoveDuplicates: removeDuplicatesController.applyRemoveDuplicates,
    closeRemoveDuplicates: removeDuplicatesController.closeRemoveDuplicates,
    validationInitial: validationController.validationInitial,
    validationVisible: validationController.validationVisible,
    openValidation: validationController.openValidation,
    applyValidation: validationController.applyValidation,
    clearValidation: validationController.clearValidation,
    closeValidation: validationController.closeValidation,
    hasSubtotals: outlineController.hasSubtotals,
    subtotalVisible: outlineController.subtotalVisible,
    group: outlineController.group,
    ungroup: outlineController.ungroup,
    clearOutline: outlineController.clearOutline,
    setGroupsCollapsed: outlineController.setGroupsCollapsed,
    openSubtotal: outlineController.openSubtotal,
    applySubtotal: outlineController.applySubtotal,
    removeSubtotals: outlineController.removeSubtotals,
    closeSubtotal: outlineController.closeSubtotal,
    filterActive: columnFilterController.filterActive,
    filterState: columnFilterController.filterState,
    updateFilterPanelSettings: columnFilterController.updateFilterPanelSettings,
    toggleFilter: columnFilterController.toggleFilter,
    clearFilter: columnFilterController.clearFilter,
    reapplyFilter: columnFilterController.reapplyFilter,
    openColumnFilter: columnFilterController.openColumnFilter,
    openFilterSort: columnFilterController.openFilterSort,
    sortFilterColumn: columnFilterController.sortFilterColumn,
    sortFilterColumnColor: columnFilterController.sortFilterColumnColor,
    applyColumnFilter: columnFilterController.applyColumnFilter,
    clearColumnFilter: columnFilterController.clearColumnFilter,
    closeColumnFilter: columnFilterController.closeColumnFilter,
    controllers: {
      sort: sortController,
      columnFilter: columnFilterController,
      textToColumns: textToColumnsController,
      removeDuplicates: removeDuplicatesController,
      validation: validationController,
      outlineAndSubtotal: outlineController,
    },
  };
}
