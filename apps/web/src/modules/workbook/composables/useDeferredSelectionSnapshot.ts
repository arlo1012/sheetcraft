import type { CellAddress, CellRange } from "@sheetcraft/core/workbook";
import { computed, readonly, shallowRef, watch, type Ref } from "vue";

export type DeferredSelectionSnapshot = {
  activeAddress: CellAddress;
  mode: "cells" | "rows" | "columns" | "all";
  range: CellRange;
  ranges?: readonly CellRange[];
};

type DeferredSelectionSnapshotOptions = {
  activeAddress: Readonly<Ref<CellAddress>>;
  isDragging: Readonly<Ref<boolean>>;
  range: Readonly<Ref<CellRange>>;
  ranges?: Readonly<Ref<readonly CellRange[]>>;
  selectionMode: Readonly<Ref<DeferredSelectionSnapshot["mode"]>>;
};

function cloneRange(range: CellRange): CellRange {
  return { start: { ...range.start }, end: { ...range.end } };
}

function cloneSnapshot(
  activeAddress: CellAddress,
  mode: DeferredSelectionSnapshot["mode"],
  range: CellRange,
  ranges?: readonly CellRange[],
): DeferredSelectionSnapshot {
  return {
    activeAddress: { ...activeAddress },
    mode,
    range: cloneRange(range),
    ...(ranges ? { ranges: ranges.map(cloneRange) } : {}),
  };
}

/** Freezes toolbar derivations during pointer selection drags only. */
export function useDeferredSelectionSnapshot({
  activeAddress,
  isDragging,
  range,
  ranges,
  selectionMode,
}: DeferredSelectionSnapshotOptions) {
  const settledSnapshot = shallowRef(
    cloneSnapshot(activeAddress.value, selectionMode.value, range.value, ranges?.value),
  );
  const refresh = () => {
    settledSnapshot.value = cloneSnapshot(
      activeAddress.value,
      selectionMode.value,
      range.value,
      ranges?.value,
    );
  };
  watch(isDragging, refresh, { flush: "sync" });

  return readonly(
    computed(() =>
      isDragging.value
        ? settledSnapshot.value
        : cloneSnapshot(activeAddress.value, selectionMode.value, range.value, ranges?.value),
    ),
  );
}
