import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from "vue";
import { columnIndexToLabel } from "@sheetcraft/core/coordinates";
import type { ExcelDateSystem, FormulaValue } from "@sheetcraft/core/formula";
import type {
  Cell,
  CellAddress,
  CellRange,
  Sheet,
  SheetDimensionAxis,
  SheetEvaluator,
} from "@sheetcraft/core/workbook";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import type { Point } from "@sheetcraft/sheet-engine/geometry";
import { getViewportAxisBoundaryOffset } from "@sheetcraft/sheet-engine/axis-interactions";
import {
  createAxisSelection,
  extendAxisSelection,
  getSelectionMode,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { browserCellTextMeasurer } from "../../../shared/cell-text/text-metrics";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type { MessageKey } from "../../../shared/i18n";
import { getCellValuePresentationForGrid } from "../../sheet-rendering/cell-value-presentation";
import type { SheetDisplaySnapshot } from "../../sheet-rendering/canvas/sheet-display-snapshot";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import { getAutoFitColumnWidths, getAutoFitRowHeights } from "../axis-auto-fit";
import type { SheetGridActions } from "../sheet-grid-actions";
import { useAxisMoveDrag, type AxisMovePayload } from "./useAxisMoveDrag";
import type { DimensionResizeState } from "./useDimensionResize";
import { useSelectionBorderDrag } from "./useSelectionBorderDrag";

export type SheetGridAxisToolsProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly readOnly: boolean;
  readonly viewMode: SheetViewMode;
  readonly showHeaders: boolean;
  readonly showAxisQuickTools: boolean;
  readonly dateSystem: ExcelDateSystem;
  readonly formatPainterActive?: boolean;
  readonly applyAxisMove?: (payload: AxisMovePayload) => boolean;
};

export type UseSheetGridAxisToolsOptions = {
  props: SheetGridAxisToolsProps;
  rootRef: Ref<HTMLElement | null>;
  scrollerRef: Ref<HTMLDivElement | null>;
  isMultiRange: ComputedRef<boolean>;
  locale: Ref<string>;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  selection: Ref<CellSelection>;
  selectedRange: ComputedRef<CellRange>;
  selectedImageId: Ref<string | null>;
  selectionReadOnly: ComputedRef<boolean>;
  dimensionReadOnly: (axis: SheetDimensionAxis) => boolean;
  layout: ComputedRef<SheetViewportLayout>;
  renderFrame: ComputedRef<SheetRenderFrame>;
  headerSize: ComputedRef<{ width: number; height: number }>;
  contentExtent: ComputedRef<{ rowCount: number; columnCount: number }>;
  scrollPosition: Point;
  dimensionResize: Ref<DimensionResizeState | undefined>;
  splitDragging: Ref<boolean>;
  isEditing: ComputedRef<boolean>;
  isComposing: ComputedRef<boolean>;
  getReferenceEditor: () => FormulaReferenceEditor | null;
  getFillHandlePoint: () => Point | undefined;
  getCellAtClientPoint: (x: number, y: number) => CellAddress | null;
  sheetEvaluator: ComputedRef<SheetEvaluator>;
  display: ComputedRef<SheetDisplaySnapshot>;
  isAxisIndexSelected: (axis: SheetDimensionAxis, index: number) => boolean;
  requestAxisInsertion: (
    axis: SheetDimensionAxis,
    index: number,
    selectionCount: number,
    direction: "before" | "after",
  ) => boolean;
  selectAxis: (
    mode: "rows" | "columns" | "all",
    address: CellAddress,
    extend: boolean,
    restoreFocus?: boolean,
  ) => void;
  setSelection: (nextSelection: CellSelection, visibleAddress?: CellAddress) => void;
  emitViewState: () => void;
  focusEditor: () => void;
  clearPendingClipboard: () => void;
  onBeforeDragStart: () => void;
};

/**
 * Owns header quick-insert / axis-move drag, auto-fit axis sizing, corner select-all,
 * freeze-drag state, and selection border move-drag for SheetGrid.
 */
export function useSheetGridAxisTools(options: UseSheetGridAxisToolsOptions) {
  const { props } = options;

  const quickToolsAvailable = computed(
    () =>
      props.viewMode === "normal" &&
      props.showAxisQuickTools &&
      props.showHeaders &&
      !props.readOnly &&
      !options.isEditing.value &&
      !options.isComposing.value &&
      !options.dimensionResize.value,
  );
  const freezeDragging = ref(false);
  const quickInsertHover = shallowRef<{
    axis: SheetDimensionAxis;
    index: number;
  }>();

  function clearQuickInsertHover(): void {
    quickInsertHover.value = undefined;
  }

  const {
    drag: axisMoveDrag,
    start: startAxisMoveDrag,
    stop: stopAxisMoveDrag,
  } = useAxisMoveDrag({
    getRoot: () => options.rootRef.value,
    getLayout: () => options.layout.value,
    getHeaderSize: () => options.headerSize.value,
    getScroller: () => options.scrollerRef.value,
    onScroll: (position) => {
      options.scrollPosition.x = position.x;
      options.scrollPosition.y = position.y;
      options.emitViewState();
    },
    onBeforeStart: () => {
      options.onBeforeDragStart();
      quickInsertHover.value = undefined;
    },
    onCommit: (payload) => {
      if (!quickToolsAvailable.value || !props.applyAxisMove?.(payload)) return;
      options.clearPendingClipboard();
      const address =
        payload.axis === "row"
          ? { row: payload.toIndex, column: 0 }
          : { row: 0, column: payload.toIndex };
      const last =
        payload.axis === "row"
          ? { row: payload.toIndex + payload.count - 1, column: 0 }
          : { row: 0, column: payload.toIndex + payload.count - 1 };
      const next = extendAxisSelection(
        createAxisSelection(payload.axis === "row" ? "rows" : "columns", address),
        payload.axis === "row" ? "rows" : "columns",
        last,
      );
      options.setSelection(next, address);
    },
  });

  const headerQuickToolsEnabled = computed(
    () => quickToolsAvailable.value && !freezeDragging.value && !axisMoveDrag.value?.active,
  );

  function getQuickInsertCount(axis: SheetDimensionAxis, boundary: number): number {
    const expectedMode = axis === "row" ? "rows" : "columns";
    const range = options.selectedRange.value;
    const start = axis === "row" ? range.start.row : range.start.column;
    const end = axis === "row" ? range.end.row : range.end.column;
    return getSelectionMode(options.selection.value) === expectedMode &&
      (boundary === start || boundary === end + 1)
      ? end - start + 1
      : 1;
  }

  const axisOperationPreview = computed(() => {
    if (!quickToolsAvailable.value || freezeDragging.value) return undefined;
    const drag = axisMoveDrag.value;
    if (drag?.active) {
      return {
        axis: drag.axis,
        offset: drag.offset,
        label: options.t(drag.axis === "row" ? "grid.moveToRow" : "grid.moveToColumn", {
          count: drag.count,
          row: drag.boundary + 1,
          column: columnIndexToLabel(drag.boundary),
        }),
      };
    }
    const hover = quickInsertHover.value;
    if (!hover) return undefined;
    const offset = getViewportAxisBoundaryOffset(options.layout.value, hover.axis, hover.index);
    if (offset === null) return undefined;
    return {
      axis: hover.axis,
      offset,
      label: options.t(hover.axis === "row" ? "grid.insertAtRow" : "grid.insertAtColumn", {
        count: getQuickInsertCount(hover.axis, hover.index),
        row: hover.index + 1,
        column: columnIndexToLabel(hover.index),
      }),
    };
  });

  function onQuickInsertHover(axis: SheetDimensionAxis, payload: { index: number } | null): void {
    quickInsertHover.value = payload ? { axis, index: payload.index } : undefined;
  }

  function onQuickInsert(axis: SheetDimensionAxis, payload: { index: number }): void {
    if (!headerQuickToolsEnabled.value) return;
    options.requestAxisInsertion(
      axis,
      payload.index,
      getQuickInsertCount(axis, payload.index),
      "before",
    );
    quickInsertHover.value = undefined;
    options.focusEditor();
  }

  function onAxisDragStart(
    axis: SheetDimensionAxis,
    payload: { index: number; event: PointerEvent },
  ): void {
    if (!headerQuickToolsEnabled.value || !options.isAxisIndexSelected(axis, payload.index)) return;
    const range = options.selectedRange.value;
    const start = axis === "row" ? range.start.row : range.start.column;
    const end = axis === "row" ? range.end.row : range.end.column;
    startAxisMoveDrag(axis, start, end - start + 1, payload.event);
  }

  watch(quickToolsAvailable, (available) => {
    if (!available) {
      stopAxisMoveDrag();
      quickInsertHover.value = undefined;
    }
  });

  function onCornerClick(): void {
    options.selectAxis("all", { row: 0, column: 0 }, false);
  }

  function onAutoFitAxis(axis: SheetDimensionAxis, index: number): void {
    if (options.dimensionReadOnly(axis)) return;
    const mode = getSelectionMode(options.selection.value);
    const currentRange = options.selectedRange.value;
    const inAxisSelection =
      mode === (axis === "row" ? "rows" : "columns") &&
      (axis === "row"
        ? index >= currentRange.start.row && index <= currentRange.end.row
        : index >= currentRange.start.column && index <= currentRange.end.column);
    const startIndex = inAxisSelection
      ? axis === "row"
        ? currentRange.start.row
        : currentRange.start.column
      : index;
    const endIndex = inAxisSelection
      ? axis === "row"
        ? currentRange.end.row
        : currentRange.end.column
      : index;
    const range: CellRange =
      axis === "column"
        ? {
            start: { row: 0, column: startIndex },
            end: { row: Math.max(0, options.contentExtent.value.rowCount - 1), column: endIndex },
          }
        : {
            start: { row: startIndex, column: 0 },
            end: {
              row: endIndex,
              column: Math.max(0, options.contentExtent.value.columnCount - 1),
            },
          };
    const fitInput = {
      sheet: props.sheet,
      range,
      getComputedValue: options.sheetEvaluator.value.getComputedValue,
      formatPresentation: (address: CellAddress, cell: Cell, value: FormulaValue) =>
        getCellValuePresentationForGrid(
          value,
          options.display.value.getCellStyle(address),
          options.locale.value,
          props.dateSystem,
          cell.content,
        ),
      getCellStyle: (address: CellAddress) => options.display.value.getCellStyle(address),
      measurer: browserCellTextMeasurer,
    };
    const fitted =
      axis === "column" ? getAutoFitColumnWidths(fitInput) : getAutoFitRowHeights(fitInput);
    for (const [targetIndex, size] of fitted) {
      props.actions.cells.resizeDimension({ axis, index: targetIndex, size });
    }
  }

  const selectionBorderDrag = useSelectionBorderDrag({
    getFrame: () => options.renderFrame.value,
    getLayout: () => options.layout.value,
    getSelectionRange: () => options.selectedRange.value,
    getCellAtClientPoint: options.getCellAtClientPoint,
    canMoveSelection: () =>
      !options.selectionReadOnly.value &&
      !props.formatPainterActive &&
      !options.getReferenceEditor() &&
      !options.selectedImageId.value &&
      !options.dimensionResize.value &&
      !freezeDragging.value &&
      !options.splitDragging.value &&
      !axisMoveDrag.value &&
      !options.isMultiRange.value &&
      getSelectionMode(options.selection.value) === "cells",
    hasFillHandle: () => Boolean(options.getFillHandlePoint()),
    onBeforeStart: options.onBeforeDragStart,
    onCommit: (payload) => {
      options.clearPendingClipboard();
      props.actions.cells.moveSelectionRange(payload);
      options.setSelection(
        {
          active: { ...payload.target.start },
          anchor: { ...payload.target.start },
          focus: { ...payload.target.end },
          mode: "cells",
        },
        payload.target.start,
      );
    },
  });

  return {
    quickToolsAvailable,
    freezeDragging,
    clearQuickInsertHover,
    axisMoveDrag,
    stopAxisMoveDrag,
    headerQuickToolsEnabled,
    axisOperationPreview,
    onQuickInsertHover,
    onQuickInsert,
    onAxisDragStart,
    onCornerClick,
    onAutoFitAxis,
    selectionBorderDrag,
  };
}
