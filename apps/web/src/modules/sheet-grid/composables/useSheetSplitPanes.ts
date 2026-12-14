import { computed, reactive, ref, watch, type ComputedRef, type Ref } from "vue";
import {
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  type CellAddress,
  type FreezePanes,
} from "@sheetcraft/core/workbook";
import type { FrozenPaneId, SheetSplitPanes } from "@sheetcraft/sheet-engine/frozen-layout";
import type { Point, Size } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";

export const SPLIT_EDGE_SNAP_THRESHOLD = 8;

export type SheetSplitPanesState = SheetSplitPanes;

export type UseSheetSplitPanesOptions = {
  getSheetId?: () => string;
  getViewMode?: () => SheetViewMode;
  getFreezePanes?: () => FreezePanes;
  getLayout?: () => SheetViewportLayout | undefined;
  getViewportSize?: () => Size;
  getScrollPosition?: () => Point;
  getCellOffset?: (address: CellAddress) => Point | null;
};

export type UseSheetSplitPanesResult = {
  split: ComputedRef<SheetSplitPanesState | undefined>;
  splitActive: ComputedRef<boolean>;
  focusedPane: Ref<FrozenPaneId>;
  splitsBySheet: ReadonlyMap<string, SheetSplitPanesState>;
  toggleSplit: (
    activeAddress: CellAddress,
    viewportSize: Size,
    freezePanes?: FreezePanes,
    unfreeze?: () => void,
  ) => void;
  setSplitPosition: (position: { splitX?: number; splitY?: number }, viewportSize?: Size) => void;
  clearSplitAxis: (axis: "row" | "column") => void;
  clearSplit: () => void;
  scrollSplitPaneByPoint: (
    point: Point,
    deltaX: number,
    deltaY: number,
    contentSize: Size,
    viewportSize: Size,
  ) => SheetSplitPanesState | undefined;
  setSplitAxisScroll: (payload: {
    axis: "x" | "y";
    branch: "primary" | "secondary";
    offset: number;
    contentSize: Size;
    viewportSize: Size;
  }) => SheetSplitPanesState | undefined;
  resolvePaneAtPoint: (point: Point) => FrozenPaneId;
  focusPaneAtPoint: (point: Point) => FrozenPaneId;
  setFocusedPane: (pane: FrozenPaneId) => void;
};

/** Snaps split divider positions close to viewport edges to 0 to unsplit that axis. */
export function snapSplitPosition(value: number, viewportAxisSize?: number): number {
  if (!Number.isFinite(value) || value < SPLIT_EDGE_SNAP_THRESHOLD) return 0;
  if (viewportAxisSize !== undefined && Number.isFinite(viewportAxisSize) && viewportAxisSize > 0) {
    if (viewportAxisSize <= SPLIT_EDGE_SNAP_THRESHOLD * 2) return 0;
    if (value > viewportAxisSize - SPLIT_EDGE_SNAP_THRESHOLD) return 0;
  }
  return value;
}

function clampSplitScroll(value: number, contentAxisSize: number, paneAxisSize: number): number {
  const safeValue = Number.isFinite(value) ? value : 0;
  const maxScroll = Math.max(0, contentAxisSize - Math.max(0, paneAxisSize));
  return Math.min(Math.max(safeValue, 0), maxScroll);
}

function resolveInitialAxisSplit(rawOffset: number, viewportAxisSize: number): number {
  if (!Number.isFinite(viewportAxisSize) || viewportAxisSize <= 0) return 0;
  if (
    Number.isFinite(rawOffset) &&
    rawOffset >= SPLIT_EDGE_SNAP_THRESHOLD &&
    rawOffset <= viewportAxisSize - SPLIT_EDGE_SNAP_THRESHOLD
  ) {
    return rawOffset;
  }
  return Math.round(viewportAxisSize / 2);
}

function normalizeFocusedPane(pane: FrozenPaneId, splitX: number, splitY: number): FrozenPaneId {
  let next = pane;
  if (splitX <= 0) {
    if (next === "topLeft") next = "top";
    else if (next === "left") next = "body";
  }
  if (splitY <= 0) {
    if (next === "topLeft") next = "left";
    else if (next === "top") next = "body";
  }
  return next;
}

/**
 * Manages view-only, per-sheet split pane state, mutually exclusive with frozen
 * panes and active only in normal sheet view mode.
 */
export function useSheetSplitPanes(options?: UseSheetSplitPanesOptions): UseSheetSplitPanesResult {
  const splitsBySheet = reactive(new Map<string, SheetSplitPanesState>());
  const focusedPane = ref<FrozenPaneId>("body");

  const getSheetId = options?.getSheetId ?? (() => "default");
  const getViewMode = options?.getViewMode ?? (() => "normal");
  const getFreezePanes = options?.getFreezePanes ?? (() => ({ rows: 0, columns: 0 }));

  const split = computed<SheetSplitPanesState | undefined>(() => {
    if (getViewMode() !== "normal") return undefined;
    const freeze = getFreezePanes();
    if (freeze.rows > 0 || freeze.columns > 0) return undefined;
    const current = splitsBySheet.get(getSheetId());
    if (!current || (current.splitX <= 0 && current.splitY <= 0)) return undefined;
    return current;
  });

  const splitActive = computed(() => Boolean(split.value));

  function clearSplit(): void {
    splitsBySheet.delete(getSheetId());
    focusedPane.value = "body";
  }

  function toggleSplit(
    activeAddress: CellAddress,
    viewportSize: Size,
    freezePanes?: FreezePanes,
    unfreeze?: () => void,
  ): void {
    if (getViewMode() !== "normal") return;
    const sheetId = getSheetId();
    if (split.value) {
      clearSplit();
      return;
    }

    const activeFreeze = freezePanes ?? getFreezePanes();
    if (activeFreeze.rows > 0 || activeFreeze.columns > 0) {
      unfreeze?.();
    }

    const layout = options?.getLayout?.();
    const scroll = options?.getScrollPosition?.() ?? layout?.bodyScrollPosition ?? { x: 0, y: 0 };
    const cellOffset = options?.getCellOffset?.(activeAddress) ??
      layout?.getCellRect(activeAddress) ?? {
        x: activeAddress.column * DEFAULT_COLUMN_WIDTH,
        y: activeAddress.row * DEFAULT_ROW_HEIGHT,
      };

    const isOrigin = activeAddress.row === 0 && activeAddress.column === 0;
    const splitX = isOrigin
      ? Math.round(Math.max(0, viewportSize.width) / 2)
      : activeAddress.column === 0
        ? 0
        : resolveInitialAxisSplit(cellOffset.x - scroll.x, viewportSize.width);
    const splitY = isOrigin
      ? Math.round(Math.max(0, viewportSize.height) / 2)
      : activeAddress.row === 0
        ? 0
        : resolveInitialAxisSplit(cellOffset.y - scroll.y, viewportSize.height);

    if (splitX <= 0 && splitY <= 0) return;

    const totalSize = layout?.getTotalSize();
    const rawSecondaryX = splitX > 0 ? scroll.x + splitX : scroll.x;
    const rawSecondaryY = splitY > 0 ? scroll.y + splitY : scroll.y;
    const secondaryX = totalSize
      ? clampSplitScroll(rawSecondaryX, totalSize.width, viewportSize.width - splitX)
      : Math.max(0, rawSecondaryX);
    const secondaryY = totalSize
      ? clampSplitScroll(rawSecondaryY, totalSize.height, viewportSize.height - splitY)
      : Math.max(0, rawSecondaryY);

    splitsBySheet.set(sheetId, {
      splitX,
      splitY,
      scrollX: {
        primary: splitX > 0 ? Math.max(0, scroll.x) : 0,
        secondary: secondaryX,
      },
      scrollY: {
        primary: splitY > 0 ? Math.max(0, scroll.y) : 0,
        secondary: secondaryY,
      },
    });
    focusedPane.value = "body";
  }

  function setSplitPosition(
    position: { splitX?: number; splitY?: number },
    viewportSize = options?.getViewportSize?.(),
  ): void {
    if (getViewMode() !== "normal") return;
    const freeze = getFreezePanes();
    if (freeze.rows > 0 || freeze.columns > 0) return;

    const sheetId = getSheetId();
    const current = splitsBySheet.get(sheetId);
    const scroll = options?.getScrollPosition?.() ??
      options?.getLayout?.()?.bodyScrollPosition ?? { x: 0, y: 0 };
    const nextSplitX =
      position.splitX !== undefined
        ? snapSplitPosition(position.splitX, viewportSize?.width)
        : (current?.splitX ?? 0);
    const nextSplitY =
      position.splitY !== undefined
        ? snapSplitPosition(position.splitY, viewportSize?.height)
        : (current?.splitY ?? 0);

    if (nextSplitX <= 0 && nextSplitY <= 0) {
      clearSplit();
      return;
    }

    const nextScrollX =
      nextSplitX > 0
        ? current && current.splitX > 0
          ? current.scrollX
          : {
              primary: Math.max(0, scroll.x),
              secondary: Math.max(
                0,
                (current?.scrollX.secondary ?? scroll.x) + (current ? 0 : nextSplitX),
              ),
            }
        : {
            primary: 0,
            secondary: current?.scrollX.secondary ?? Math.max(0, scroll.x),
          };
    const nextScrollY =
      nextSplitY > 0
        ? current && current.splitY > 0
          ? current.scrollY
          : {
              primary: Math.max(0, scroll.y),
              secondary: Math.max(
                0,
                (current?.scrollY.secondary ?? scroll.y) + (current ? 0 : nextSplitY),
              ),
            }
        : {
            primary: 0,
            secondary: current?.scrollY.secondary ?? Math.max(0, scroll.y),
          };

    splitsBySheet.set(sheetId, {
      splitX: nextSplitX,
      splitY: nextSplitY,
      scrollX: nextScrollX,
      scrollY: nextScrollY,
    });
    focusedPane.value = normalizeFocusedPane(focusedPane.value, nextSplitX, nextSplitY);
  }

  function clearSplitAxis(axis: "row" | "column"): void {
    if (!splitsBySheet.has(getSheetId())) return;
    setSplitPosition(axis === "row" ? { splitY: 0 } : { splitX: 0 });
  }

  function scrollSplitPaneByPoint(
    point: Point,
    deltaX: number,
    deltaY: number,
    contentSize: Size,
    viewportSize: Size,
  ): SheetSplitPanesState | undefined {
    const current = split.value;
    if (!current) return undefined;
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.y < 0 ||
      point.x >= viewportSize.width ||
      point.y >= viewportSize.height
    ) {
      return undefined;
    }

    const xBranch: "primary" | "secondary" =
      current.splitX > 0 && point.x < current.splitX ? "primary" : "secondary";
    const yBranch: "primary" | "secondary" =
      current.splitY > 0 && point.y < current.splitY ? "primary" : "secondary";
    const xPaneSize =
      current.splitX === 0
        ? viewportSize.width
        : xBranch === "primary"
          ? current.splitX
          : Math.max(0, viewportSize.width - current.splitX);
    const yPaneSize =
      current.splitY === 0
        ? viewportSize.height
        : yBranch === "primary"
          ? current.splitY
          : Math.max(0, viewportSize.height - current.splitY);
    const safeDeltaX = Number.isFinite(deltaX) ? deltaX : 0;
    const safeDeltaY = Number.isFinite(deltaY) ? deltaY : 0;

    const next: SheetSplitPanesState = {
      splitX: current.splitX,
      splitY: current.splitY,
      scrollX: {
        primary:
          xBranch === "primary"
            ? clampSplitScroll(current.scrollX.primary + safeDeltaX, contentSize.width, xPaneSize)
            : current.scrollX.primary,
        secondary:
          xBranch === "secondary"
            ? clampSplitScroll(current.scrollX.secondary + safeDeltaX, contentSize.width, xPaneSize)
            : current.scrollX.secondary,
      },
      scrollY: {
        primary:
          yBranch === "primary"
            ? clampSplitScroll(current.scrollY.primary + safeDeltaY, contentSize.height, yPaneSize)
            : current.scrollY.primary,
        secondary:
          yBranch === "secondary"
            ? clampSplitScroll(
                current.scrollY.secondary + safeDeltaY,
                contentSize.height,
                yPaneSize,
              )
            : current.scrollY.secondary,
      },
    };
    splitsBySheet.set(getSheetId(), next);
    return next;
  }

  function setSplitAxisScroll(payload: {
    axis: "x" | "y";
    branch: "primary" | "secondary";
    offset: number;
    contentSize: Size;
    viewportSize: Size;
  }): SheetSplitPanesState | undefined {
    const current = split.value;
    if (!current) return undefined;
    const { axis, branch, offset, contentSize, viewportSize } = payload;
    if (axis === "x") {
      if (branch === "primary" && current.splitX <= 0) return current;
      const paneSize =
        current.splitX === 0
          ? viewportSize.width
          : branch === "primary"
            ? current.splitX
            : Math.max(0, viewportSize.width - current.splitX);
      const next: SheetSplitPanesState = {
        ...current,
        scrollX: {
          ...current.scrollX,
          [branch]: clampSplitScroll(offset, contentSize.width, paneSize),
        },
      };
      splitsBySheet.set(getSheetId(), next);
      return next;
    }

    if (branch === "primary" && current.splitY <= 0) return current;
    const paneSize =
      current.splitY === 0
        ? viewportSize.height
        : branch === "primary"
          ? current.splitY
          : Math.max(0, viewportSize.height - current.splitY);
    const next: SheetSplitPanesState = {
      ...current,
      scrollY: {
        ...current.scrollY,
        [branch]: clampSplitScroll(offset, contentSize.height, paneSize),
      },
    };
    splitsBySheet.set(getSheetId(), next);
    return next;
  }

  function resolvePaneAtPoint(point: Point): FrozenPaneId {
    const current = split.value;
    if (!current) return "body";
    const inPrimaryX = current.splitX > 0 && point.x < current.splitX;
    const inPrimaryY = current.splitY > 0 && point.y < current.splitY;
    if (inPrimaryY) return inPrimaryX ? "topLeft" : "top";
    return inPrimaryX ? "left" : "body";
  }

  function setFocusedPane(pane: FrozenPaneId): void {
    const current = split.value;
    focusedPane.value = current
      ? normalizeFocusedPane(pane, current.splitX, current.splitY)
      : "body";
  }

  function focusPaneAtPoint(point: Point): FrozenPaneId {
    const pane = resolvePaneAtPoint(point);
    focusedPane.value = pane;
    return pane;
  }

  watch(
    getSheetId,
    () => {
      focusedPane.value = "body";
    },
    { flush: "sync" },
  );

  watch(
    getViewMode,
    (mode) => {
      if (mode !== "normal") clearSplit();
    },
    { flush: "sync" },
  );

  watch(
    () => {
      const freeze = getFreezePanes();
      return `${freeze.rows}:${freeze.columns}`;
    },
    () => {
      const freeze = getFreezePanes();
      if (freeze.rows > 0 || freeze.columns > 0) clearSplit();
    },
    { flush: "sync" },
  );

  return {
    split,
    splitActive,
    focusedPane,
    splitsBySheet,
    toggleSplit,
    setSplitPosition,
    clearSplitAxis,
    clearSplit,
    scrollSplitPaneByPoint,
    setSplitAxisScroll,
    resolvePaneAtPoint,
    focusPaneAtPoint,
    setFocusedPane,
  };
}
