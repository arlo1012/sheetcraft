import { computed, ref } from "vue";
import {
  createAddSheetOutlineGroupCommand,
  createApplySubtotalsCommand,
  createClearSheetOutlineCommand,
  createRemoveSubtotalsCommand,
  createSetSheetOutlineGroupsCollapsedCommand,
  createUngroupSheetRangeCommand,
} from "@sheetcraft/core/commands";
import type { DataToolAxis, SubtotalDraft } from "./data-tools-types";
import {
  canUngroupOutlineRange,
  getOutlineDetailTargets,
  getOutlineSelectionRoots,
} from "./outline-selection";
import {
  intersects,
  type DataToolControllerOptions,
  type DataToolTarget,
  type DataToolTargetContext,
} from "./useDataToolTarget";

/** Manages row/column outline grouping, detail collapse/expand, and subtotal dialogs. */
export function useOutlineAndSubtotalController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
) {
  const subtotalVisible = ref(false);
  const subtotalTarget = ref<DataToolTarget>();

  const selectedOutlineRoots = computed(() => {
    void options.getRevision?.();
    return getOutlineSelectionRoots(targetContext.activeSheet.value, options.getSelection());
  });
  const hasSubtotals = computed(() => {
    void options.getRevision?.();
    return Boolean(targetContext.activeSheet.value.subtotalMetadata?.length);
  });

  function group(axis: DataToolAxis): void {
    const target = targetContext.capture(false);
    if (!target) return;
    targetContext.execute(target, () =>
      createAddSheetOutlineGroupCommand(target.sheetId, {
        id: targetContext.createId("outline"),
        axis: axis === "rows" ? "row" : "column",
        start: axis === "rows" ? target.range.start.row : target.range.start.column,
        end: axis === "rows" ? target.range.end.row : target.range.end.column,
        collapsed: false,
      }),
    );
  }

  function ungroup(axis: DataToolAxis): void {
    const target = targetContext.capture(false);
    if (!target) return;
    const dimension = axis === "rows" ? "row" : "column";
    if (
      !canUngroupOutlineRange(targetContext.activeSheet.value, options.getSelection(), dimension)
    ) {
      return;
    }
    targetContext.execute(target, () =>
      createUngroupSheetRangeCommand(
        target.sheetId,
        dimension,
        Math.min(target.range.start[dimension], target.range.end[dimension]),
        Math.max(target.range.start[dimension], target.range.end[dimension]),
      ),
    );
  }

  function clearOutline(): void {
    const target = targetContext.capture(false);
    if (target && targetContext.activeSheet.value.outlineGroups?.length) {
      targetContext.execute(target, () => createClearSheetOutlineCommand(target.sheetId));
    }
  }

  function setGroupsCollapsed(collapsed: boolean): void {
    const target = targetContext.capture(false);
    if (!target) return;
    const sheet = targetContext.activeSheet.value;
    const roots = getOutlineSelectionRoots(sheet, options.getSelection());
    const groups = getOutlineDetailTargets(sheet, roots, collapsed);
    if (groups.length) {
      targetContext.execute(target, () =>
        createSetSheetOutlineGroupsCollapsedCommand(
          target.sheetId,
          groups.map((item) => item.id),
          collapsed,
        ),
      );
    }
  }

  function openSubtotal(): void {
    const target = targetContext.capture();
    if (!target) return;
    const existing = (targetContext.activeSheet.value.subtotalMetadata ?? []).filter((entry) =>
      intersects(entry.range, target.range),
    );
    for (const entry of existing) {
      target.range = {
        start: {
          row: Math.min(target.range.start.row, entry.range.start.row),
          column: Math.min(target.range.start.column, entry.range.start.column),
        },
        end: {
          row: Math.max(target.range.end.row, entry.range.end.row),
          column: Math.max(target.range.end.column, entry.range.end.column),
        },
      };
    }
    subtotalTarget.value = target;
    subtotalVisible.value = true;
  }

  function applySubtotal(draft: SubtotalDraft): void {
    const target = subtotalTarget.value;
    if (!draft.valueColumns.length) {
      targetContext.error();
      return;
    }
    if (
      targetContext.execute(target, () =>
        createApplySubtotalsCommand(
          target!.sheetId,
          target!.range,
          [draft.groupColumn],
          draft.valueColumns,
          draft.function,
          {
            hasHeader: true,
            replaceExisting: draft.replaceExisting,
            pageBreaks: draft.pageBreaks,
            summaryBelow: draft.summaryBelow,
            labels: {
              subtotal: targetContext.t("dataTools.outline.subtotalLabel"),
              grandTotal: targetContext.t("dataTools.outline.grandTotalLabel"),
            },
          },
        ),
      )
    ) {
      subtotalVisible.value = false;
    }
  }

  function removeSubtotals(): void {
    const target = subtotalTarget.value;
    if (targetContext.execute(target, () => createRemoveSubtotalsCommand(target!.sheetId))) {
      subtotalVisible.value = false;
    }
  }

  function closeSubtotal(): void {
    subtotalVisible.value = false;
    subtotalTarget.value = undefined;
  }

  return {
    subtotalVisible,
    subtotalTarget,
    selectedOutlineRoots,
    hasSubtotals,
    group,
    ungroup,
    clearOutline,
    setGroupsCollapsed,
    openSubtotal,
    applySubtotal,
    removeSubtotals,
    closeSubtotal,
  };
}
