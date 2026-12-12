import { computed, ref, shallowRef, type ComputedRef, type Ref } from "vue";
import { columnIndexToLabel } from "@sheetcraft/core/coordinates";
import type { CellAddress, CellRange, Sheet, SheetDimensionAxis } from "@sheetcraft/core/workbook";
import type { Point, SheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { getSelectionMode, type CellSelection } from "@sheetcraft/sheet-engine/selection";
import type {
  SheetViewportLayout,
  SheetViewportRangeFragment,
} from "@sheetcraft/sheet-engine/viewport-layout";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type { MessageKey } from "../../../shared/i18n";
import { useHeaderInteraction, type HeaderInteractionState } from "../input/useHeaderInteraction";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type {
  SheetAxisOperationOverlay,
  FormulaReferenceOverlay as FormulaReferenceOverlayGroup,
  SheetFreezeDragOverlay,
  SheetFreezeHandlesOverlay,
  SheetOverlayState,
} from "../rendering/overlay-types";
import type { DimensionResizeState } from "./useDimensionResize";

export type UseSheetGridOverlayStateOptions = {
  getSheet: () => Sheet;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  selection: Ref<CellSelection>;
  selectedRange: ComputedRef<CellRange>;
  activeCell: ComputedRef<CellAddress>;
  layout: ComputedRef<SheetViewportLayout>;
  geometry: ComputedRef<SheetGeometry>;
  renderExtent: ComputedRef<{ rowCount: number; columnCount: number }>;
  renderFrame: ComputedRef<SheetRenderFrame>;
  effectiveFreeze: ComputedRef<{ rows: number; columns: number }>;
  scale: ComputedRef<number>;
  rootRef: Ref<HTMLElement | null>;
  headerQuickToolsEnabled: ComputedRef<boolean>;
  quickToolsAvailable: ComputedRef<boolean>;
  quickToolsGutter: ComputedRef<number>;
  rowOutlineGutter: ComputedRef<number>;
  columnOutlineHeaderHeight: ComputedRef<number>;
  showHeaders: () => boolean;
  highlightEnabled: () => boolean;
  highlightColor: () => string;
  isEditing: Ref<boolean>;
  isComposing: Ref<boolean>;
  getReferenceEditor: () => FormulaReferenceEditor | null;
  activeCellOutlineRects: ComputedRef<SheetViewportRangeFragment[]>;
  selectedRangeRects: ComputedRef<SheetViewportRangeFragment[]>;
  formulaReferenceGroups: ComputedRef<readonly FormulaReferenceOverlayGroup[]>;
  clipboardRangeRects: ComputedRef<SheetViewportRangeFragment[]>;
  clipboardMode: Ref<"copy" | "cut" | null>;
  fillPreviewRects: ComputedRef<SheetViewportRangeFragment[]>;
  selectionBorderPreviewRange: Ref<CellRange | undefined>;
  axisOperationPreview: ComputedRef<SheetAxisOperationOverlay | undefined>;
  axisMoveDrag: Ref<unknown>;
  dimensionResize: Ref<DimensionResizeState | undefined>;
  onRowHeaderSelect: (payload: { row: number; shiftKey: boolean }) => void;
  onColumnHeaderSelect: (payload: { column: number; shiftKey: boolean }) => void;
  onCornerClick: () => void;
  onDimensionResizeStart: (
    axis: SheetDimensionAxis,
    payload: { index: number; event: PointerEvent },
  ) => void;
  onDimensionResizeRequest: (
    axis: SheetDimensionAxis,
    payload: { index: number; size: number },
  ) => void;
  onAutoFitAxis: (axis: SheetDimensionAxis, index: number) => void;
  onQuickInsert: (axis: SheetDimensionAxis, payload: { index: number }) => void;
  onQuickInsertHover: (axis: SheetDimensionAxis, payload: { index: number } | null) => void;
  onAxisDragStart: (
    axis: SheetDimensionAxis,
    payload: { index: number; event: PointerEvent },
  ) => void;
  openAxisContextMenu: (
    axis: SheetDimensionAxis,
    index: number,
    clientX: number,
    clientY: number,
    trigger: HTMLElement,
  ) => void;
  getSurfacePoint: (event: MouseEvent) => Point;
};

/**
 * Owns header interaction state, freeze-handle overlay state, live resize tooltip,
 * and merged grid overlay rects for SheetGrid.
 */
export function useSheetGridOverlayState(options: UseSheetGridOverlayStateOptions) {
  const headerState = ref<HeaderInteractionState>({});
  const headerSelection = computed(() => ({
    startRow: options.selectedRange.value.start.row,
    endRow: options.selectedRange.value.end.row,
    startColumn: options.selectedRange.value.start.column,
    endColumn: options.selectedRange.value.end.column,
    mode: getSelectionMode(options.selection.value),
    activeRow: options.activeCell.value.row,
    activeColumn: options.activeCell.value.column,
  }));
  const headerQuickTools = computed(() => ({
    enabled: options.headerQuickToolsEnabled.value,
    gutter: options.quickToolsGutter.value,
    rowOutlineGutter: options.showHeaders() ? options.rowOutlineGutter.value : 0,
    columnOutlineGutter: options.showHeaders() ? options.columnOutlineHeaderHeight.value : 0,
  }));
  const headerInput = useHeaderInteraction({
    canFocus: () => !options.getReferenceEditor() && !options.isComposing.value,
    getFrame: () => options.renderFrame.value,
    getSelection: () => headerSelection.value,
    getQuickTools: () => headerQuickTools.value,
    getGeometry: () => options.geometry.value,
    getSurfacePoint: (event) => options.getSurfacePoint(event),
    onInvalidate: () => {
      headerState.value = headerInput.state;
    },
    callbacks: {
      selectAxis: (axis, index, shiftKey) =>
        axis === "row"
          ? options.onRowHeaderSelect({ row: index, shiftKey })
          : options.onColumnHeaderSelect({ column: index, shiftKey }),
      selectAll: options.onCornerClick,
      resizeStart: (axis, index, event) => options.onDimensionResizeStart(axis, { index, event }),
      resize: (axis, index, size) => options.onDimensionResizeRequest(axis, { index, size }),
      autoFitAxis: (axis, index) => options.onAutoFitAxis(axis, index),
      quickInsert: (axis, index) => options.onQuickInsert(axis, { index }),
      quickInsertHover: (axis, index) =>
        options.onQuickInsertHover(axis, index === null ? null : { index }),
      axisDragStart: (axis, index, event) => options.onAxisDragStart(axis, { index, event }),
      openContextMenu: (axis, index, clientX, clientY, trigger) =>
        options.openAxisContextMenu(axis, index, clientX, clientY, trigger),
    },
  });

  const headerLabel = computed(() => {
    const focused = headerState.value.focused;
    if (!focused) return options.t("grid.worksheet", { name: options.getSheet().name });
    if (focused.axis === "corner") return options.t("grid.selectAll");
    return focused.axis === "row"
      ? options.t("grid.selectRow", { row: (focused.index ?? 0) + 1 })
      : options.t("grid.selectColumn", {
          column: columnIndexToLabel(focused.index ?? 0),
        });
  });

  const headerPaintState = computed(() => ({
    selection: headerSelection.value,
    quickTools: headerQuickTools.value,
    ...headerState.value,
  }));

  const freezePreview = shallowRef<SheetFreezeDragOverlay>();
  const freezeHandleState = shallowRef<SheetFreezeHandlesOverlay>();

  const overlayState = computed<SheetOverlayState>(() => {
    const range = options.selectedRange.value;
    const readingRects = !options.highlightEnabled()
      ? []
      : getSelectionMode(options.selection.value) !== "cells"
        ? options.layout.value.getRangeFragments(range)
        : [
            ...options.layout.value.getRangeFragments({
              start: { row: range.start.row, column: 0 },
              end: {
                row: range.end.row,
                column: options.renderExtent.value.columnCount - 1,
              },
            }),
            ...options.layout.value.getRangeFragments({
              start: { row: 0, column: range.start.column },
              end: {
                row: options.renderExtent.value.rowCount - 1,
                column: range.end.column,
              },
            }),
          ];
    const borderPreview = options.selectionBorderPreviewRange.value;
    const fillPreviewRects = options.fillPreviewRects.value.length
      ? options.fillPreviewRects.value
      : borderPreview
        ? options.layout.value.getRangeFragments(borderPreview)
        : [];
    const hasFreeze =
      options.effectiveFreeze.value.rows > 0 || options.effectiveFreeze.value.columns > 0;
    return {
      activeRects: options.activeCellOutlineRects.value,
      rangeRects: options.selectedRangeRects.value,
      editing: options.isEditing.value,
      referenceGroups: options.formulaReferenceGroups.value,
      clipboardRects: options.clipboardRangeRects.value,
      clipboardMode: options.clipboardMode.value ?? undefined,
      fillPreviewRects,
      readingRects,
      readingColor: options.highlightColor(),
      axisOperationPreview: options.axisOperationPreview.value,
      freezeDrag: freezePreview.value,
      freezeHandles: {
        ...freezeHandleState.value,
        visible: options.quickToolsAvailable.value || hasFreeze,
        disabled: Boolean(options.axisMoveDrag.value) || !options.quickToolsAvailable.value,
      },
    };
  });

  const resizeTooltip = computed(() => {
    const resize = options.dimensionResize.value;
    const root = options.rootRef.value;
    if (!resize || !root) return undefined;
    const bounds = root.getBoundingClientRect();
    const scale = options.scale.value || 1;
    const left = Math.max(8, (resize.clientX - bounds.left) / scale + 12);
    const top = Math.max(8, (resize.clientY - bounds.top) / scale - 28);
    return {
      text: `${resize.previewSize} px`,
      style: {
        left: `${left}px`,
        top: `${top}px`,
      },
    };
  });

  return {
    headerState,
    headerSelection,
    headerQuickTools,
    headerInput,
    headerLabel,
    headerPaintState,
    freezePreview,
    freezeHandleState,
    overlayState,
    resizeTooltip,
  };
}
