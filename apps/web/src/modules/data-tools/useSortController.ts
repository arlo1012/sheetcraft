import { computed, ref } from "vue";
import { MessagePlugin } from "tdesign-vue-next/es/message";
import { createMultiKeySortSheetRangeCommand } from "@sheetcraft/core/commands";
import type { SortDraft, SortInitial, SortLevel } from "./data-tools-types";
import { getSortColorColumns } from "./sort-color-options";
import { getSortIconColumns } from "./sort-icon-options";
import { readSortSettings, writeSortSettings } from "./sort-settings";
import {
  cloneRange,
  intersects,
  type DataToolControllerOptions,
  type DataToolTarget,
  type DataToolTargetContext,
} from "./useDataToolTarget";

function sortRangeKey(target: DataToolTarget): string {
  const startRow = Math.min(target.range.start.row, target.range.end.row);
  const endRow = Math.max(target.range.start.row, target.range.end.row);
  const startColumn = Math.min(target.range.start.column, target.range.end.column);
  const endColumn = Math.max(target.range.start.column, target.range.end.column);
  return JSON.stringify([target.sheetId, startRow, startColumn, endRow, endColumn]);
}

function cloneSortLevels(levels: readonly SortLevel[] | undefined): SortLevel[] | undefined {
  return levels?.map((level) => ({
    ...level,
    ...(level.customOrder ? { customOrder: [...level.customOrder] } : {}),
    ...(level.icon ? { icon: { ...level.icon } } : {}),
  }));
}

function cloneSortInitial(initial: SortInitial): SortInitial {
  return { ...initial, levels: cloneSortLevels(initial.levels) };
}

/** Manages quick sort, multi-key sort dialog state, and per-range sort settings memory. */
export function useSortController(
  options: DataToolControllerOptions,
  targetContext: DataToolTargetContext,
) {
  const sortVisible = ref(false);
  const sortTarget = ref<DataToolTarget>();
  const sortInitial = ref<SortInitial>({
    hasHeader: true,
    column: 0,
    direction: "ascending",
  });
  let sortSettingsGeneration: number | undefined;
  const sortSettings = new Map<string, SortInitial>();

  function sortSettingsFor(target: DataToolTarget): SortInitial | undefined {
    if (sortSettingsGeneration !== target.generation) {
      sortSettings.clear();
      sortSettingsGeneration = target.generation;
    }
    const settings =
      sortSettings.get(sortRangeKey(target)) ?? readSortSettings(options.getWorkbook().id, target);
    return settings && cloneSortInitial(settings);
  }

  function rememberSortSettings(target: DataToolTarget, settings: SortInitial): void {
    if (sortSettingsGeneration !== target.generation) {
      sortSettings.clear();
      sortSettingsGeneration = target.generation;
    }
    sortSettings.set(sortRangeKey(target), cloneSortInitial(settings));
    if (!writeSortSettings(options.getWorkbook().id, target, settings)) {
      void MessagePlugin.warning(targetContext.t("dataTools.sort.storageUnavailable"));
    }
  }

  const sortColorColumns = computed(() => {
    void options.getRevision?.();
    const target = sortTarget.value;
    return sortVisible.value && target && targetContext.valid(target)
      ? getSortColorColumns(
          targetContext.activeSheet.value,
          target.range,
          options.getSheetEvaluator(),
          { dateSystem: options.getWorkbook().dateSystem },
        )
      : [];
  });

  const sortIconColumns = computed(() => {
    void options.getRevision?.();
    const target = sortTarget.value;
    return sortVisible.value && target && targetContext.valid(target)
      ? getSortIconColumns(
          targetContext.activeSheet.value,
          target.range,
          options.getSheetEvaluator(),
          { dateSystem: options.getWorkbook().dateSystem },
        )
      : [];
  });

  function inferHeader(target: DataToolTarget): boolean | undefined {
    const sheet = targetContext.activeSheet.value;
    if (sheet.filter && intersects(sheet.filter.range, target.range)) return true;
    const evaluator = options.getSheetEvaluator();
    let hasTypedBody = false;
    for (let column = target.range.start.column; column <= target.range.end.column; column++) {
      const first = evaluator.getComputedValue({ row: target.range.start.row, column });
      if (typeof first !== "string" || !first.trim()) return false;
      const second = evaluator.getComputedValue({ row: target.range.start.row + 1, column });
      if (typeof second === "number" || typeof second === "boolean") hasTypedBody = true;
    }
    // All-text ranges need the user's header choice before moving any row.
    return hasTypedBody ? true : undefined;
  }

  function sort(direction: "ascending" | "descending"): void {
    const target = targetContext.capture(true, "sort");
    if (!target) return;
    const hasHeader = inferHeader(target);
    const column = options.getSelection().address.column;
    if (hasHeader === undefined) {
      sortTarget.value = target;
      sortInitial.value = { hasHeader: true, column, direction };
      sortVisible.value = true;
      return;
    }
    if (
      targetContext.execute(target, () =>
        createMultiKeySortSheetRangeCommand(target.sheetId, target.range, [{ column, direction }], {
          hasHeader,
        }),
      )
    ) {
      rememberSortSettings(target, {
        hasHeader,
        column,
        direction,
        levels: [{ column, direction }],
        // The Core command defaults this omitted option to case-sensitive comparisons.
        caseSensitive: true,
      });
    }
  }

  function openSort(): void {
    const target = targetContext.capture(true, "sort");
    if (!target) return;
    const sheet = targetContext.activeSheet.value;
    sortTarget.value = target;
    const restored = sortSettingsFor(target);
    sortInitial.value = {
      ...restored,
      hasHeader: restored?.hasHeader ?? inferHeader(target) ?? true,
      headerLocked: Boolean(sheet.filter && intersects(sheet.filter.range, target.range)),
      column: restored?.column ?? options.getSelection().address.column,
      direction: restored?.direction ?? "ascending",
    };
    if (sortInitial.value.headerLocked) sortInitial.value.hasHeader = true;
    sortVisible.value = true;
  }

  function openSortForFilter(column: number, target: DataToolTarget): void {
    sortTarget.value = {
      ...target,
      permission: "sort",
      range: cloneRange(target.range),
    };
    sortInitial.value = {
      hasHeader: true,
      headerLocked: true,
      column,
      direction: "ascending",
    };
    sortVisible.value = true;
  }

  function applySort(draft: SortDraft): void {
    const target = sortTarget.value;
    const sheet = targetContext.activeSheet.value;
    const hasHeader =
      draft.hasHeader ||
      Boolean(sheet.filter && target && intersects(sheet.filter.range, target.range));
    if (
      targetContext.execute(target, () =>
        createMultiKeySortSheetRangeCommand(target!.sheetId, target!.range, draft.levels, {
          caseSensitive: draft.caseSensitive ?? false,
          sortMethod: draft.sortMethod,
          hasHeader,
        }),
      )
    ) {
      if (target) {
        rememberSortSettings(target, {
          hasHeader,
          column: draft.levels[0]?.column ?? target.range.start.column,
          direction: draft.levels[0]?.direction ?? "ascending",
          levels: cloneSortLevels(draft.levels),
          caseSensitive: draft.caseSensitive ?? false,
          sortMethod: draft.sortMethod,
        });
      }
      sortVisible.value = false;
      options.focusSheet();
    }
  }

  function closeSort(): void {
    sortVisible.value = false;
    sortTarget.value = undefined;
  }

  return {
    sortVisible,
    sortTarget,
    sortInitial,
    sortColorColumns,
    sortIconColumns,
    sort,
    openSort,
    openSortForFilter,
    applySort,
    closeSort,
  };
}
