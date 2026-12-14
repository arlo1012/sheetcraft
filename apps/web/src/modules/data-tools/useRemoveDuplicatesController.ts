import { computed, ref } from "vue";
import { createRemoveDuplicatesCommand, getRemoveDuplicatesCount } from "@sheetcraft/core/commands";
import type { RemoveDuplicatesDraft } from "./data-tools-types";
import {
  cloneRange,
  type DataToolControllerOptions,
  type DataToolTarget,
  type DataToolTargetContext,
} from "./useDataToolTarget";

export type DuplicateTarget = DataToolTarget & { tableId?: string };

/** Manages Remove Duplicates dialog state, duplicate count preview, and table/range deduplication. */
export function useRemoveDuplicatesController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
) {
  const removeDuplicatesVisible = ref(false);
  const duplicateTarget = ref<DuplicateTarget>();
  const removeDuplicatesInitial = ref<RemoveDuplicatesDraft>();
  const duplicateDraft = ref<RemoveDuplicatesDraft>();

  const duplicateCount = computed(() => {
    void options.getRevision?.();
    const target = duplicateTarget.value;
    if (!target || !targetContext.valid(target)) return undefined;
    try {
      return getRemoveDuplicatesCount(
        options.getWorkbook(),
        createRemoveDuplicatesCommand(
          target.sheetId,
          target.range,
          duplicateDraft.value?.columns ?? [target.range.start.column],
          { hasHeader: duplicateDraft.value?.hasHeader, tableId: target.tableId },
        ),
      );
    } catch {
      return undefined;
    }
  });

  const removeDuplicatesIsTable = computed(() => Boolean(duplicateTarget.value?.tableId));

  function openRemoveDuplicates(): void {
    const target = targetContext.capture();
    if (!target) return;
    duplicateTarget.value = target;
    duplicateDraft.value = undefined;
    removeDuplicatesInitial.value = undefined;
    removeDuplicatesVisible.value = true;
  }

  function openTableRemoveDuplicates(tableId: string): void {
    const target = targetContext.capture(false);
    if (!target) return;
    const table = targetContext.activeSheet.value.tables?.find((entry) => entry.id === tableId);
    if (!table) return;
    duplicateTarget.value = { ...target, range: cloneRange(table.range), tableId };
    const initial: RemoveDuplicatesDraft = {
      hasHeader: table.headerRow,
      columns: table.columns.map((_, offset) => table.range.start.column + offset),
    };
    removeDuplicatesInitial.value = initial;
    duplicateDraft.value = initial;
    removeDuplicatesVisible.value = true;
  }

  function updateRemoveDuplicatesDraft(draft: RemoveDuplicatesDraft): void {
    duplicateDraft.value = draft;
  }

  function applyRemoveDuplicates(draft: RemoveDuplicatesDraft): void {
    const target = duplicateTarget.value;
    if (!draft.columns.length) {
      targetContext.error();
      return;
    }
    if (
      targetContext.execute(target, () =>
        createRemoveDuplicatesCommand(target!.sheetId, target!.range, draft.columns, {
          hasHeader: draft.hasHeader,
          tableId: target!.tableId,
        }),
      )
    ) {
      removeDuplicatesVisible.value = false;
    }
  }

  function closeRemoveDuplicates(): void {
    removeDuplicatesVisible.value = false;
    duplicateTarget.value = undefined;
    removeDuplicatesInitial.value = undefined;
  }

  return {
    removeDuplicatesVisible,
    duplicateTarget,
    removeDuplicatesInitial,
    removeDuplicatesIsTable,
    duplicateCount,
    openRemoveDuplicates,
    openTableRemoveDuplicates,
    updateRemoveDuplicatesDraft,
    applyRemoveDuplicates,
    closeRemoveDuplicates,
  };
}
