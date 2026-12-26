import { computed, ref, shallowRef, type ComputedRef, type Ref } from "vue";
import { columnIndexToLabel } from "@sheetcraft/core/coordinates";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetDimensionAxis,
} from "@sheetcraft/core/workbook";
import type { SpillRegionInfo } from "@sheetcraft/core/formula";
import type { Point, SheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import {
  getSelectionMode,
  getSelectionRange,
  getSelectionRanges,
  normalizeCellRange,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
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
  SheetAuditArrowInput,
  SheetAuditArrowOverlay,
  SheetFreezeDragOverlay,
  SheetFreezeHandlesOverlay,
  SheetOverlayState,
} from "../rendering/overlay-types";
import type { HeaderSelectionState } from "../rendering/header-painter";
import type { DimensionResizeState } from "./useDimensionResize";

export type UseSheetGridOverlayStateOptions = {
  getSheet: () => Sheet;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  selection: Ref<CellSelection>;
  selectedRange: ComputedRef<CellRange>;
  selectedRanges?: ComputedRef<readonly CellRange[]>;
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
  isFormatPainterActive?: () => boolean;
  onFormatPainterTarget?: (range: CellRange) => void;
  activeCellOutlineRects: ComputedRef<SheetViewportRangeFragment[]>;
  selectedRangeRects: ComputedRef<SheetViewportRangeFragment[]>;
  formulaReferenceGroups: ComputedRef<readonly FormulaReferenceOverlayGroup[]>;
  clipboardRangeRects: ComputedRef<SheetViewportRangeFragment[]>;
  clipboardMode: Ref<"copy" | "cut" | null>;
  fillPreviewRects: ComputedRef<SheetViewportRangeFragment[]>;
  selectionBorderPreviewRange: Ref<CellRange | undefined>;
  axisOperationPreview: ComputedRef<SheetAxisOperationOverlay | undefined>;
  auditArrows?: ComputedRef<readonly SheetAuditArrowInput[]>;
  getAuditArrows?: () => readonly SheetAuditArrowInput[];
  spillRegion?: ComputedRef<SpillRegionInfo | undefined>;
  spillRange?: ComputedRef<CellRange | undefined>;
  getSpillRegion?: (address: CellAddress) => SpillRegionInfo | undefined;
  axisMoveDrag: Ref<unknown>;
  dimensionResize: Ref<DimensionResizeState | undefined>;
  onRowHeaderSelect: (payload: { row: number; shiftKey: boolean; ctrlKey?: boolean }) => void;
  onColumnHeaderSelect: (payload: { column: number; shiftKey: boolean; ctrlKey?: boolean }) => void;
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

function getWholeAxisRanges(
  selection: CellSelection,
  axis: SheetDimensionAxis,
): readonly { start: number; end: number }[] {
  const mode = getSelectionMode(selection);
  const ranges: { start: number; end: number }[] = [];
  for (const range of selection.additionalRanges ?? []) {
    const normalized = normalizeCellRange(range.start, range.end);
    const isWholeRows =
      normalized.start.column === 0 && normalized.end.column === MAX_SHEET_COLUMNS - 1;
    const isWholeColumns = normalized.start.row === 0 && normalized.end.row === MAX_SHEET_ROWS - 1;
    if (axis === "row" && isWholeRows && !isWholeColumns) {
      ranges.push({ start: normalized.start.row, end: normalized.end.row });
    } else if (axis === "column" && isWholeColumns && !isWholeRows) {
      ranges.push({ start: normalized.start.column, end: normalized.end.column });
    }
  }
  if (axis === "row" && mode === "rows") {
    const primary = normalizeCellRange(selection.anchor, selection.focus);
    ranges.push({ start: primary.start.row, end: primary.end.row });
  } else if (axis === "column" && mode === "columns") {
    const primary = normalizeCellRange(selection.anchor, selection.focus);
    ranges.push({ start: primary.start.column, end: primary.end.column });
  }
  return ranges;
}

/**
 * Owns header interaction state, freeze-handle overlay state, live resize tooltip,
 * and merged grid overlay rects for SheetGrid.
 */
export function useSheetGridOverlayState(options: UseSheetGridOverlayStateOptions) {
  const headerState = ref<HeaderInteractionState>({});
  const resolvedSelectedRanges = computed<readonly CellRange[]>(() => {
    if (options.selectedRanges) return options.selectedRanges.value;
    return getSelectionRanges(options.selection.value, {
      rowCount: options.renderExtent.value.rowCount,
      columnCount: options.renderExtent.value.columnCount,
    });
  });
  const headerSelection = computed<HeaderSelectionState>(() => {
    const sel = options.selection.value;
    const primaryRange = options.selectedRange.value;
    const ranges = resolvedSelectedRanges.value;
    return {
      startRow: primaryRange.start.row,
      endRow: primaryRange.end.row,
      startColumn: primaryRange.start.column,
      endColumn: primaryRange.end.column,
      mode: getSelectionMode(sel),
      activeRow: options.activeCell.value.row,
      activeColumn: options.activeCell.value.column,
      rowRanges: ranges.map((range) => ({ start: range.start.row, end: range.end.row })),
      columnRanges: ranges.map((range) => ({
        start: range.start.column,
        end: range.end.column,
      })),
      axisRowRanges: getWholeAxisRanges(sel, "row"),
      axisColumnRanges: getWholeAxisRanges(sel, "column"),
    };
  });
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
      selectAxis: (axis, index, shiftKey, ctrlKey) =>
        axis === "row"
          ? options.onRowHeaderSelect({ row: index, shiftKey, ctrlKey })
          : options.onColumnHeaderSelect({ column: index, shiftKey, ctrlKey }),
      selectAll: options.onCornerClick,
      resizeStart: (axis, index, event) => options.onDimensionResizeStart(axis, { index, event }),
      resize: (axis, index, size) => options.onDimensionResizeRequest(axis, { index, size }),
      autoFitAxis: (axis, index) => options.onAutoFitAxis(axis, index),
      quickInsert: (axis, index) => options.onQuickInsert(axis, { index }),
      quickInsertHover: (axis, index) =>
        options.onQuickInsertHover(axis, index === null ? null : { index }),
      axisDragStart: (axis, index, event) => options.onAxisDragStart(axis, { index, event }),
      canDragAxis: () => !options.isFormatPainterActive?.(),
      onAxisSelectionEnd: () => {
        if (options.isFormatPainterActive?.() && options.onFormatPainterTarget) {
          options.onFormatPainterTarget(getSelectionRange(options.selection.value));
        }
      },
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

  function getClampedRangeFragments(range: CellRange): SheetViewportRangeFragment[] {
    const rowCount = options.geometry.value.rowCount;
    const columnCount = options.geometry.value.columnCount;
    if (rowCount <= 0 || columnCount <= 0) return [];
    const normalized = normalizeCellRange(range.start, range.end);
    if (normalized.start.row >= rowCount || normalized.start.column >= columnCount) return [];
    if (normalized.end.row < 0 || normalized.end.column < 0) return [];
    return options.layout.value.getRangeFragments({
      start: {
        row: Math.max(0, normalized.start.row),
        column: Math.max(0, normalized.start.column),
      },
      end: {
        row: Math.min(rowCount - 1, normalized.end.row),
        column: Math.min(columnCount - 1, normalized.end.column),
      },
    });
  }

  const overlayState = computed<SheetOverlayState>(() => {
    const range = options.selectedRange.value;
    const ranges = resolvedSelectedRanges.value;
    const rangeRectGroups =
      ranges.length <= 1 && !options.selectedRanges
        ? options.selectedRangeRects.value.length
          ? [options.selectedRangeRects.value]
          : []
        : ranges
            .map((entry, index) =>
              index === ranges.length - 1 && !options.selectedRanges
                ? options.selectedRangeRects.value
                : getClampedRangeFragments(entry),
            )
            .filter((group) => group.length > 0);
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
    const resolvedSpillRegion =
      options.spillRegion?.value ??
      (options.spillRange?.value
        ? {
            root: options.spillRange.value.start,
            range: options.spillRange.value,
            status: "spilled" as const,
          }
        : options.getSpillRegion?.(options.activeCell.value));
    const spillBorderRects = resolvedSpillRegion
      ? getClampedRangeFragments(resolvedSpillRegion.range)
      : undefined;
    const spillBorderIsError = resolvedSpillRegion?.status === "spill-error";

    const rawAuditArrows = options.auditArrows?.value ?? options.getAuditArrows?.() ?? [];
    const auditArrows: SheetAuditArrowOverlay[] = [];
    const externalOffsetCountByCell = new Map<string, number>();
    for (const arrow of rawAuditArrows) {
      if (arrow.crossSheet) {
        const anchorCell = arrow.direction === "precedents" ? arrow.toCell : arrow.fromCell;
        const cellRect = options.layout.value.getCellViewportRect(anchorCell);
        if (!cellRect) continue;
        const cellKey = `${arrow.direction}:${anchorCell.row}:${anchorCell.column}`;
        const index = externalOffsetCountByCell.get(cellKey) ?? 0;
        externalOffsetCountByCell.set(cellKey, index + 1);
        const centerY = cellRect.y + cellRect.height / 2;
        if (arrow.direction === "precedents") {
          const badgePoint = {
            x: Math.max(10, cellRect.x - 18),
            y: Math.max(10, cellRect.y - 12 - index * 14),
          };
          auditArrows.push({
            id: arrow.id,
            direction: arrow.direction,
            fromPoint: badgePoint,
            toPoint: { x: cellRect.x + Math.min(8, cellRect.width / 3), y: centerY },
            isError: arrow.isError,
            crossSheet: true,
          });
        } else {
          const badgePoint = {
            x: cellRect.x + cellRect.width + 18,
            y: Math.max(10, cellRect.y - 12 - index * 14),
          };
          auditArrows.push({
            id: arrow.id,
            direction: arrow.direction,
            fromPoint: {
              x: cellRect.x + cellRect.width - Math.min(8, cellRect.width / 3),
              y: centerY,
            },
            toPoint: badgePoint,
            isError: arrow.isError,
            crossSheet: true,
          });
        }
        continue;
      }

      const fromRect = options.layout.value.getCellViewportRect(arrow.fromCell);
      const toRect = options.layout.value.getCellViewportRect(arrow.toCell);
      if (!fromRect || !toRect) continue;
      const sourceRangeRects = arrow.sourceRange
        ? getClampedRangeFragments(arrow.sourceRange)
        : undefined;
      auditArrows.push({
        id: arrow.id,
        direction: arrow.direction,
        fromPoint: {
          x: fromRect.x + fromRect.width / 2,
          y: fromRect.y + fromRect.height / 2,
        },
        toPoint: {
          x: toRect.x + toRect.width / 2,
          y: toRect.y + toRect.height / 2,
        },
        isError: arrow.isError,
        crossSheet: false,
        ...(sourceRangeRects?.length ? { sourceRangeRects } : {}),
      });
    }

    const hasFreeze =
      options.effectiveFreeze.value.rows > 0 || options.effectiveFreeze.value.columns > 0;
    return {
      activeRects: options.activeCellOutlineRects.value,
      rangeRects: options.selectedRangeRects.value,
      rangeRectGroups,
      editing: options.isEditing.value,
      referenceGroups: options.formulaReferenceGroups.value,
      clipboardRects: options.clipboardRangeRects.value,
      clipboardMode: options.clipboardMode.value ?? undefined,
      fillPreviewRects,
      ...(spillBorderRects?.length ? { spillBorderRects, spillBorderIsError } : {}),
      ...(auditArrows.length ? { auditArrows } : {}),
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
