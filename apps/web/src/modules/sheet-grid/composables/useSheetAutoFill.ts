import {
  captureCellFill,
  type CellFillMode,
  type CellFillPlan,
} from "@sheetcraft/core/cell-autofill";
import { assertFillDataValidation, createFlashFillCommand } from "@sheetcraft/core/commands";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import { DEFAULT_WORKBOOK_THEME } from "@sheetcraft/core/workbook-theme";
import {
  getCellContent,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  getDoubleClickFillRange,
  getFillHandlePoint,
  type FillRange,
  type FillDirection,
} from "@sheetcraft/sheet-engine/fill-selection";
import type { Point, Size } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useAppI18n } from "../../../shared/i18n";
import type {
  GridFillFeedback,
  GridFillRequest,
  GridFillResult,
  GridFillSession,
} from "../auto-fill-contracts";
import { createTrendCommandForFillPlan, mapCellFillFailure } from "../cell-fill-actions";
import { useFillDrag } from "./useFillDrag";
import { createSheetHiddenRowIntervals } from "../../sheet-rendering/data-visibility";

export type PendingContextFill = Readonly<{
  plan: CellFillPlan;
  clientX: number;
  clientY: number;
  anchorCell: CellAddress;
  direction: FillDirection;
  linearTrendAvailable: boolean;
  growthTrendAvailable: boolean;
  flashFillAvailable: boolean;
}>;

function sameRange(left: CellRange, right: CellRange): boolean {
  return (
    left.start.row === right.start.row &&
    left.start.column === right.start.column &&
    left.end.row === right.end.row &&
    left.end.column === right.end.column
  );
}

/** Connects a temporary fill gesture and its options to the grid's existing geometry. */
export function useSheetAutoFill(options: {
  getSheet: () => Sheet;
  getWorkbook?: () => Workbook | undefined;
  getLocale?: () => string;
  getEvaluator?: () => SheetEvaluator;
  getRevision: () => number;
  getRange: () => CellRange;
  getCanFill: () => boolean;
  getLayout: () => SheetViewportLayout;
  getHeaderSize: () => Size;
  getRoot: () => HTMLElement | null;
  getScroller: () => HTMLDivElement | null;
  getViewportSize: () => Size;
  getScale: () => number;
  getFrozenOffset?: () => Point;
  getContentRowCount: () => number;
  getCellAtClientPoint: (x: number, y: number) => CellAddress | null;
  apply: (request: GridFillRequest) => GridFillResult;
  onBeforeStart: () => void;
  onResult: (range: CellRange, source: CellRange, visibleAddress: CellAddress) => void;
  onFeedback: (feedback: GridFillFeedback) => void;
  onEndSession: () => void;
  onEnsureGridExtentContains: (address: CellAddress) => void;
  onEnsureGridExtentCoversViewport: () => void;
  onScrollPositionChange: (position: Point) => void;
  focusGrid: () => void;
}) {
  const { t } = useAppI18n();
  const state = shallowRef<GridFillSession>();
  const pendingContextFill = shallowRef<PendingContextFill | null>(null);
  const dragging = ref(false);
  const copyPreview = ref(false);
  let gestureRevision = 0;

  function clear(): void {
    if (state.value) {
      state.value = undefined;
      options.onEndSession();
    }
  }

  function clearContextFill(): void {
    pendingContextFill.value = null;
  }

  function resolveWorkbook(): Workbook {
    const provided = options.getWorkbook?.();
    if (provided) return provided;
    const sheet = options.getSheet();
    return {
      id: "autofill-context",
      dateSystem: "1900",
      calculation: { mode: "automatic", iterative: false, maxIterations: 100, maxChange: 0.001 },
      theme: DEFAULT_WORKBOOK_THEME,
      activeSheetId: sheet.id,
      sheets: new Map([[sheet.id, sheet]]),
      definedNames: new Map(),
    };
  }

  function canRunTrend(
    workbook: Workbook,
    plan: CellFillPlan,
    trendType: "linear" | "growth",
  ): boolean {
    if (plan.direction !== 1) return false;
    try {
      const command = createTrendCommandForFillPlan(workbook, plan, trendType);
      if (!command.changes.length) return false;
      assertFillDataValidation(workbook, command);
      return true;
    } catch {
      return false;
    }
  }

  function canRunFlashFill(workbook: Workbook, plan: CellFillPlan): boolean {
    try {
      const locale = options.getLocale?.();
      const command = createFlashFillCommand(workbook, plan.sheetId, plan.resultRange, {
        ...(locale ? { locale } : {}),
        anchor: plan.sourceRange.start,
      });
      if (!command.changes.length) return false;
      assertFillDataValidation(workbook, command);
      return true;
    } catch {
      return false;
    }
  }

  function openContextFill(fill: FillRange, clientX: number, clientY: number): void {
    if (!options.getCanFill()) return;
    if (gestureRevision !== options.getRevision()) {
      clearContextFill();
      options.onFeedback("documentChanged");
      options.focusGrid();
      return;
    }
    const workbook = resolveWorkbook();
    const sheet = options.getSheet();
    try {
      const plan = captureCellFill(workbook, sheet.id, fill.source, fill.range);
      const anchorCell =
        fill.direction === "up" || fill.direction === "left" ? fill.target.start : fill.target.end;
      pendingContextFill.value = {
        plan,
        clientX,
        clientY,
        anchorCell,
        direction: fill.direction,
        linearTrendAvailable: canRunTrend(workbook, plan, "linear"),
        growthTrendAvailable: canRunTrend(workbook, plan, "growth"),
        flashFillAvailable: canRunFlashFill(workbook, plan),
      };
    } catch (error) {
      clearContextFill();
      options.onFeedback(mapCellFillFailure(error));
      options.focusGrid();
    }
  }

  function completeContextFill(pending: PendingContextFill, result: GridFillResult): void {
    clearContextFill();
    if (!result.ok) {
      clear();
      options.onFeedback(result.reason);
      options.focusGrid();
      return;
    }
    state.value = result.session.availableModes.length > 0 ? result.session : undefined;
    options.onResult(pending.plan.resultRange, pending.plan.sourceRange, pending.anchorCell);
    if (!state.value) options.onEndSession();
  }

  const drag = useFillDrag({
    getBounds: () => ({
      rowCount: MAX_SHEET_ROWS,
      columnCount: MAX_SHEET_COLUMNS,
    }),
    getCaptureTarget: options.getRoot,
    getCellAtClientPoint: options.getCellAtClientPoint,
    getSourceRange: () => (options.getCanFill() ? options.getRange() : null),
    getScroller: options.getScroller,
    getViewportSize: options.getViewportSize,
    getScale: options.getScale,
    getFrozenOffset: options.getFrozenOffset,
    onDragStart: () => {
      clear();
      clearContextFill();
      dragging.value = true;
    },
    onPreviewChange: (fill, { copy }) => {
      copyPreview.value = copy;
      if (!fill) dragging.value = false;
    },
    onCommit: (fill, { copy, triggerButton, clientX, clientY }) => {
      dragging.value = false;
      if (triggerButton === 2) {
        openContextFill(fill, clientX ?? 0, clientY ?? 0);
        return;
      }
      clearContextFill();
      complete(fill, copy, gestureRevision);
    },
    onEnsureGridExtentContains: options.onEnsureGridExtentContains,
    onEnsureGridExtentCoversViewport: options.onEnsureGridExtentCoversViewport,
    onScrollPositionChange: options.onScrollPositionChange,
  });

  function stop(): void {
    drag.stop();
    dragging.value = false;
  }

  function start(event: PointerEvent): void {
    if (!options.getCanFill() || (event.button !== 0 && event.button !== 2)) return;
    event.preventDefault();
    event.stopPropagation();
    options.onBeforeStart();
    gestureRevision = options.getRevision();
    drag.start(event);
  }

  function complete(
    fill: FillRange,
    copy: boolean,
    revision: number,
    selectedRange = fill.range,
  ): void {
    if (!options.getCanFill()) return;
    const result = options.apply({
      type: "fill",
      sheetId: options.getSheet().id,
      source: fill.source,
      range: fill.range,
      revision,
      copy,
    });
    if (!result.ok) {
      clear();
      options.onFeedback(result.reason);
      options.focusGrid();
      return;
    }
    state.value = result.session;
    options.onResult(
      selectedRange,
      fill.source,
      fill.direction === "up" || fill.direction === "left" ? fill.target.start : fill.target.end,
    );
  }

  function doubleClick(event: MouseEvent): void {
    if (!options.getCanFill()) return;
    event.preventDefault();
    event.stopPropagation();
    stop();
    options.onBeforeStart();
    const sheet = options.getSheet();
    const source = options.getRange();
    const hiddenRows = createSheetHiddenRowIntervals(sheet, options.getEvaluator?.());
    const fill = getDoubleClickFillRange(source, {
      rowCount: Math.min(MAX_SHEET_ROWS, options.getContentRowCount()),
      columnCount: MAX_SHEET_COLUMNS,
      hasValue: (address) => {
        const content = getCellContent(sheet, address);
        return Boolean(content && (content.kind !== "literal" || content.value !== ""));
      },
      // A double click must stop before an area that a normal fill cannot cross.
      // This avoids computing a distant end only for Core to reject it afterwards.
      isRowFillable: (row) =>
        !sheet.hiddenRows?.has(row) &&
        !hiddenRows.some((interval) => row >= interval.start && row <= interval.end) &&
        !sheet.mergedCells.some(
          (merge) =>
            row >= merge.start.row &&
            row <= merge.end.row &&
            merge.start.column <= source.end.column &&
            merge.end.column >= source.start.column,
        ),
    });
    if (!fill) {
      options.onFeedback("noAdjacentData");
      return;
    }
    clear();
    clearContextFill();
    complete(fill, event.ctrlKey, options.getRevision());
  }

  /** Fills from the selection edge, shared by the ribbon and Ctrl/Cmd+D/R. */
  function fillSelection(direction: FillDirection): boolean {
    if (!options.getCanFill()) return false;
    const range = options.getRange();
    const vertical = direction === "down" || direction === "up";
    const singleAxisSpan = vertical
      ? range.start.row === range.end.row
      : range.start.column === range.end.column;
    if (singleAxisSpan) {
      if (direction === "down") {
        if (range.start.row === 0) return false;
        const source: CellRange = {
          start: { row: range.start.row - 1, column: range.start.column },
          end: { row: range.start.row - 1, column: range.end.column },
        };
        const target: CellRange = { start: { ...range.start }, end: { ...range.end } };
        options.onBeforeStart();
        clear();
        complete(
          { direction, source, target, range: { start: source.start, end: target.end } },
          true,
          options.getRevision(),
          range,
        );
        return true;
      }
      if (direction === "right") {
        if (range.start.column === 0) return false;
        const source: CellRange = {
          start: { row: range.start.row, column: range.start.column - 1 },
          end: { row: range.end.row, column: range.start.column - 1 },
        };
        const target: CellRange = { start: { ...range.start }, end: { ...range.end } };
        options.onBeforeStart();
        clear();
        complete(
          { direction, source, target, range: { start: source.start, end: target.end } },
          true,
          options.getRevision(),
          range,
        );
        return true;
      }
      return false;
    }
    const source: CellRange = { start: { ...range.start }, end: { ...range.end } };
    const target: CellRange = { start: { ...range.start }, end: { ...range.end } };
    switch (direction) {
      case "down":
        source.end.row = range.start.row;
        target.start.row++;
        break;
      case "up":
        source.start.row = range.end.row;
        target.end.row--;
        break;
      case "right":
        source.end.column = range.start.column;
        target.start.column++;
        break;
      case "left":
        source.start.column = range.end.column;
        target.end.column--;
        break;
    }
    options.onBeforeStart();
    clear();
    clearContextFill();
    complete({ direction, source, target, range }, true, options.getRevision());
    return true;
  }

  function selectMode(mode: CellFillMode): void {
    const current = state.value;
    if (!current || !options.getCanFill()) return;
    const result = options.apply({ type: "mode", sessionId: current.id, mode });
    if (result.ok) state.value = result.session;
    else {
      clear();
      options.onFeedback(result.reason);
    }
    options.focusGrid();
  }

  const handlePoint = computed(() => {
    if (!options.getCanFill()) return null;
    const point = getFillHandlePoint(options.getLayout(), options.getRange());
    const header = options.getHeaderSize();
    return point ? { x: point.x + header.width, y: point.y + header.height } : null;
  });
  const handleStyle = computed(() => ({
    left: `${(handlePoint.value?.x ?? 0) - 6 / options.getScale()}px`,
    top: `${(handlePoint.value?.y ?? 0) - 6 / options.getScale()}px`,
  }));
  const optionsPosition = computed(() => {
    if (!state.value?.availableModes.length || !options.getCanFill() || !handlePoint.value)
      return null;
    const viewport = options.getViewportSize();
    const header = options.getHeaderSize();
    const point = handlePoint.value;
    const scale = options.getScale();
    return {
      x: Math.max(
        header.width,
        Math.min(point.x + 5 / scale, header.width + viewport.width - 38 / scale),
      ),
      y: Math.max(
        header.height,
        Math.min(point.y + 5 / scale, header.height + viewport.height - 26 / scale),
      ),
    };
  });
  const previewRects = computed(() =>
    drag.preview.value ? options.getLayout().getRangeFragments(drag.preview.value.range) : [],
  );
  const previewLabel = computed(() => {
    const fill = drag.preview.value;
    if (!fill) return "";
    const range = `${formatCellAddress(fill.target.start)}:${formatCellAddress(fill.target.end)}`;
    const label = t("autoFill.preview", { range });
    return copyPreview.value ? `${label} · ${t("autoFill.copy")}` : label;
  });

  watch(
    () => [options.getSheet().id, options.getRevision()],
    () => {
      clearContextFill();
      if (
        state.value?.revision === options.getRevision() &&
        state.value.sheetId === options.getSheet().id
      )
        return;
      stop();
      clear();
    },
  );
  watch(options.getRange, (range) => {
    clearContextFill();
    if (!state.value || sameRange(range, state.value.range)) return;
    clear();
  });
  watch(options.getCanFill, (available) => {
    if (available) return;
    stop();
    clear();
    clearContextFill();
  });
  watch(options.getScale, stop);

  function isFillControl(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      Boolean(
        target.closest(
          "[data-sheet-fill-handle], [data-sheet-auto-fill-options-trigger], .sheet-auto-fill-options__menu, [data-fill-drag-context-menu]",
        ),
      )
    );
  }
  function onOutsidePointerDown(event: PointerEvent): void {
    if (!isFillControl(event.target)) clear();
  }
  function onDocumentKeydown(event: KeyboardEvent): void {
    if (dragging.value || isFillControl(event.target)) return;
    if (
      event.key === "Shift" ||
      event.key === "Control" ||
      event.key === "Alt" ||
      event.key === "Meta"
    )
      return;
    clear();
  }
  onMounted(() => {
    window.addEventListener("pointerdown", onOutsidePointerDown, true);
    window.addEventListener("keydown", onDocumentKeydown, true);
  });
  onScopeDispose(() => {
    window.removeEventListener("pointerdown", onOutsidePointerDown, true);
    window.removeEventListener("keydown", onDocumentKeydown, true);
    clear();
    clearContextFill();
  });

  return {
    state,
    pendingContextFill,
    dragging,
    handlePoint,
    handleStyle,
    optionsPosition,
    previewRects,
    previewLabel,
    start,
    stop,
    clear,
    clearContextFill,
    completeContextFill,
    doubleClick,
    fillSelection,
    selectMode,
  };
}
