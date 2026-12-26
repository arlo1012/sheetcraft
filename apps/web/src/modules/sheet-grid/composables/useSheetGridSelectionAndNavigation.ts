import { computed, watch, type ComputedRef, type Ref } from "vue";
import { canSelectCell } from "@sheetcraft/core/protection";
import { expandSelectionToMergedCellRanges } from "@sheetcraft/core/merged-cells";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetDimensionAxis,
} from "@sheetcraft/core/workbook";
import type { SheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import {
  areCellAddressesEqual,
  beginAdditionalAxisSelection,
  beginAdditionalCellSelection,
  createAxisSelection,
  createCellSelection,
  createMultiRangeSelection,
  extendAxisSelection,
  extendCellSelection,
  getMergedStepOrigin,
  getSelectionMode,
  getSelectionRange,
  getSelectionRanges,
  moveCellSelection,
  normalizeCellRange,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type {
  ColumnVisibilityIndex,
  RowVisibilityIndex,
} from "@sheetcraft/sheet-engine/visibility";
import type {
  CellEditFinishOptions,
  CellEditSession,
} from "../../../shared/cell-editing/useCellEditSession";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import {
  createAxisVisibilityNavigator,
  findDataRegionEdge,
  findSmartSelectRegion,
  findUsedSheetEnd,
} from "../data-region-navigation";
import { useFormulaReferenceNavigation } from "./useFormulaReferenceNavigation";

type SheetGridSelectionAndNavigationOptions = {
  getSheet: () => Sheet;
  getWorkbookRevision?: () => number | undefined;
  isFormatPainterActive: () => boolean;
  selection: Ref<CellSelection>;
  activeCell: ComputedRef<CellAddress>;
  layout: ComputedRef<SheetViewportLayout>;
  geometry: ComputedRef<SheetGeometry>;
  navigationRows: ComputedRef<RowVisibilityIndex>;
  navigationColumns: ComputedRef<ColumnVisibilityIndex>;
  outlineHiddenColumnSet: ComputedRef<ReadonlySet<number>>;
  selectedImageId: Ref<string | null>;
  clearContextMenus: () => void;
  getReferenceEditor: () => FormulaReferenceEditor | null;
  editSession: CellEditSession;
  formulaReferenceRange: Ref<CellRange | undefined>;
  setFormulaReferenceDragEditor: (editor: FormulaReferenceEditor | undefined) => void;
  isEditing: ComputedRef<boolean>;
  isComposing: ComputedRef<boolean>;
  hasActiveDimensionResize: () => boolean;
  hasPendingClipboardRange: () => boolean;
  hasActiveTransparentColor: () => boolean;
  cancelTransparentColor: () => void;
  hasActivePictureCrop: () => boolean;
  onPictureCropKeydown: (event: KeyboardEvent) => void;
  dimensionReadOnly: (axis: SheetDimensionAxis) => boolean;
  ensureGridExtentContains: (address: CellAddress) => void;
  ensureSelectionVisible: (address: CellAddress, mode?: CellSelection["mode"]) => void;
  emitViewState: () => void;
  focusEditor: () => void;
  finishCellEdit: (
    destination?: CellSelection,
    restoreFocus?: boolean,
    finishOptions?: CellEditFinishOptions,
  ) => boolean;
  cancelCellEdit: (restoreFocus?: boolean) => void;
  onCellEditorBlur: (event: FocusEvent) => void;
  deferSelectionWhileComposing: (nextSelection: CellSelection, restoreFocus?: boolean) => boolean;
  stopDragSelection: () => void;
  startDragSelection: (nextSelection: CellSelection, event: MouseEvent) => void;
  stopFormulaReferenceDragInternal: () => void;
  startFormulaReferenceDrag: (selection: CellSelection, event: MouseEvent) => void;
  requestDimensionResize: (
    axis: SheetDimensionAxis,
    payload: { index: number; size: number },
  ) => void;
  startDimensionResize: (
    axis: SheetDimensionAxis,
    payload: { index: number; indexes?: number[]; event: PointerEvent; startSize: number },
  ) => void;
  stopDimensionResize: () => void;
  clearPendingClipboard: () => void;
  handleHistoryShortcut: (event: KeyboardEvent) => boolean;
  onCancelFormatPainter: () => void;
};

/** Owns selection normalization, cell/axis navigation, reference picking, and grid-level Escape/resize handlers. */
export function useSheetGridSelectionAndNavigation(
  options: SheetGridSelectionAndNavigationOptions,
) {
  const {
    selection,
    activeCell,
    layout,
    geometry,
    navigationRows,
    navigationColumns,
    selectedImageId,
    getReferenceEditor,
    editSession,
    formulaReferenceRange,
    isEditing,
    isComposing,
  } = options;

  function normalizeAdditionalRange(
    range: CellRange,
    mergedCells: readonly CellRange[],
  ): CellRange {
    const normalized = normalizeCellRange(range.start, range.end);
    const isWholeRows =
      normalized.start.column === 0 && normalized.end.column === MAX_SHEET_COLUMNS - 1;
    const isWholeColumns = normalized.start.row === 0 && normalized.end.row === MAX_SHEET_ROWS - 1;
    if (isWholeRows || isWholeColumns) {
      return normalized;
    }
    return expandSelectionToMergedCellRanges(normalized, mergedCells);
  }

  function ensureRangeGridExtentContains(range: CellRange): void {
    const normalized = normalizeCellRange(range.start, range.end);
    const isWholeRows =
      normalized.start.column === 0 && normalized.end.column === MAX_SHEET_COLUMNS - 1;
    const isWholeColumns = normalized.start.row === 0 && normalized.end.row === MAX_SHEET_ROWS - 1;
    if (isWholeRows && isWholeColumns) return;
    if (isWholeRows) {
      options.ensureGridExtentContains({ row: normalized.start.row, column: 0 });
      options.ensureGridExtentContains({ row: normalized.end.row, column: 0 });
      return;
    }
    if (isWholeColumns) {
      options.ensureGridExtentContains({ row: 0, column: normalized.start.column });
      options.ensureGridExtentContains({ row: 0, column: normalized.end.column });
      return;
    }
    options.ensureGridExtentContains(normalized.start);
    options.ensureGridExtentContains(normalized.end);
  }

  function normalizeSelectionForSheet(nextSelection: CellSelection): CellSelection {
    const mergedCells = options.getSheet().mergedCells;
    const additionalRanges = nextSelection.additionalRanges?.length
      ? nextSelection.additionalRanges.map((range) => normalizeAdditionalRange(range, mergedCells))
      : undefined;
    if (nextSelection.mode !== "cells") {
      return {
        active: { ...nextSelection.active },
        anchor: { ...nextSelection.anchor },
        focus: { ...nextSelection.focus },
        mode: nextSelection.mode,
        ...(additionalRanges ? { additionalRanges } : {}),
      };
    }
    const range = expandSelectionToMergedCellRanges(
      { start: nextSelection.anchor, end: nextSelection.focus },
      mergedCells,
    );
    return {
      active: layout.value.getAnchorForAddress(nextSelection.active),
      anchor: { ...range.start },
      focus: { ...range.end },
      mode: "cells",
      ...(additionalRanges ? { additionalRanges } : {}),
    };
  }

  function areSelectionsEqual(left: CellSelection, right: CellSelection): boolean {
    const leftAdditional = left.additionalRanges ?? [];
    const rightAdditional = right.additionalRanges ?? [];
    return (
      left.mode === right.mode &&
      areCellAddressesEqual(left.active, right.active) &&
      areCellAddressesEqual(left.anchor, right.anchor) &&
      areCellAddressesEqual(left.focus, right.focus) &&
      leftAdditional.length === rightAdditional.length &&
      leftAdditional.every((range, index) => {
        const other = rightAdditional[index]!;
        return (
          areCellAddressesEqual(range.start, other.start) &&
          areCellAddressesEqual(range.end, other.end)
        );
      })
    );
  }

  function setSelection(
    nextSelection: CellSelection,
    visibleAddress: CellAddress = nextSelection.active,
    restoreFocus = true,
  ): void {
    const sheet = options.getSheet();
    if (!canSelectCell(sheet, nextSelection.active) || !canSelectCell(sheet, nextSelection.focus))
      return;
    selectedImageId.value = null;
    options.clearContextMenus();
    options.ensureGridExtentContains(visibleAddress);
    options.ensureGridExtentContains(nextSelection.active);
    options.ensureGridExtentContains(nextSelection.anchor);
    options.ensureGridExtentContains(nextSelection.focus);
    for (const range of nextSelection.additionalRanges ?? []) {
      ensureRangeGridExtentContains(range);
    }
    const normalized = normalizeSelectionForSheet(nextSelection);
    if (!areSelectionsEqual(selection.value, normalized)) {
      // Extending a range does not change its active cell or the cell content layer.
      if (areCellAddressesEqual(selection.value.active, normalized.active)) {
        normalized.active = selection.value.active;
      }
      selection.value = normalized;
    }
    options.ensureSelectionVisible(visibleAddress, nextSelection.mode);
    options.emitViewState();
    if (restoreFocus) {
      options.focusEditor();
    }
  }

  function setActiveCell(address: CellAddress, restoreFocus = true): void {
    setSelection(createCellSelection(address), address, restoreFocus);
  }

  function stopFormulaReferenceDrag(): void {
    options.stopFormulaReferenceDragInternal();
    options.setFormulaReferenceDragEditor(undefined);
  }

  function finishEdit(
    destination?: CellSelection,
    restoreFocus = true,
    finishOptions: CellEditFinishOptions = {},
  ): boolean {
    stopFormulaReferenceDrag();
    return options.finishCellEdit(destination, restoreFocus, finishOptions);
  }

  function cancelEdit(restoreFocus = true): void {
    stopFormulaReferenceDrag();
    options.cancelCellEdit(restoreFocus);
  }

  function onEditorBlur(event: FocusEvent): void {
    stopFormulaReferenceDrag();
    options.onCellEditorBlur(event);
  }

  function getNextVisibleColumn(column: number, direction: -1 | 1): number | null {
    return direction > 0
      ? navigationColumns.value.getNextVisibleColumn(column)
      : navigationColumns.value.getPreviousVisibleColumn(column);
  }

  const axisNavigator = computed(() =>
    createAxisVisibilityNavigator(navigationRows.value, navigationColumns.value),
  );

  const { handleReferenceKeydown } = useFormulaReferenceNavigation({
    session: editSession,
    getEditor: getReferenceEditor,
    getActiveAddress: () => activeCell.value,
    getVisibleRow: (row, direction) =>
      direction > 0
        ? navigationRows.value.getNextVisibleRow(row)
        : navigationRows.value.getPreviousVisibleRow(row),
    getVisibleColumn: getNextVisibleColumn,
    getDataRegionEdge: (origin, delta) =>
      findDataRegionEdge(options.getSheet(), origin, delta, axisNavigator.value),
    ensureVisible: (address) => {
      options.ensureGridExtentContains(address);
      options.ensureSelectionVisible(address, "cells");
    },
  });

  function startReferencePick(address: CellAddress, event: MouseEvent): boolean {
    const editor = getReferenceEditor();
    if (!editor || isComposing.value) return false;
    const range = { start: { ...address }, end: { ...address } };
    if (!editor.pickReference(range, "start")) return false;
    options.clearContextMenus();
    formulaReferenceRange.value = range;
    options.stopDragSelection();
    stopFormulaReferenceDrag();
    options.setFormulaReferenceDragEditor(editor);
    options.startFormulaReferenceDrag(createCellSelection(address), event);
    return true;
  }

  watch([navigationRows, navigationColumns], () => {
    const current = selection.value.active;
    const rows = navigationRows.value;
    const columns = navigationColumns.value;
    const row = rows.isRowVisible(current.row)
      ? current.row
      : (rows.getNextVisibleRow(current.row) ?? rows.getPreviousVisibleRow(current.row));
    const column = columns.isColumnVisible(current.column)
      ? current.column
      : (columns.getNextVisibleColumn(current.column) ??
        columns.getPreviousVisibleColumn(current.column));
    if (row === null || column === null || (row === current.row && column === current.column))
      return;
    options.ensureGridExtentContains({ row, column });
    setSelection(createCellSelection({ row, column }));
  });

  watch(
    () => [options.getSheet().mergedCells, options.getWorkbookRevision?.()] as const,
    () => {
      const normalized = normalizeSelectionForSheet(selection.value);
      if (areSelectionsEqual(normalized, selection.value)) return;
      selection.value = normalized;
      options.emitViewState();
    },
  );

  function navigateToCell(address: CellAddress): void {
    const nextSelection = createCellSelection(address);
    if (options.deferSelectionWhileComposing(nextSelection)) {
      return;
    }

    if (isEditing.value) {
      if (!finishEdit(nextSelection)) return;
    } else {
      setSelection(nextSelection, address);
    }
  }

  function navigateToRange(range: CellRange): void {
    const nextSelection: CellSelection = {
      active: { ...range.start },
      anchor: { ...range.start },
      focus: { ...range.end },
      mode: "cells",
    };
    if (options.deferSelectionWhileComposing(nextSelection)) return;
    if (isEditing.value && !finishEdit(nextSelection)) return;
    options.ensureGridExtentContains(range.end);
    setSelection(nextSelection, range.start);
  }

  function navigateToRanges(ranges: readonly CellRange[], active?: CellAddress): boolean {
    if (ranges.length === 0) return false;
    const normalizedRanges = ranges.map((range) => normalizeCellRange(range.start, range.end));
    const nextSelection = createMultiRangeSelection(normalizedRanges, active);
    if (options.deferSelectionWhileComposing(nextSelection)) return false;
    if (isEditing.value && !finishEdit(nextSelection)) return false;
    const sheet = options.getSheet();
    if (!canSelectCell(sheet, nextSelection.active) || !canSelectCell(sheet, nextSelection.focus)) {
      return false;
    }
    setSelection(nextSelection, nextSelection.active);
    return true;
  }

  function moveSelection(
    delta: { rows?: number; columns?: number },
    commitEdit: boolean,
    extend = false,
    finishOptions: CellEditFinishOptions = {},
  ): void {
    const mergedCells = options.getSheet().mergedCells;
    const destination = moveCellSelection(
      selection.value,
      delta,
      {
        rowCount: MAX_SHEET_ROWS,
        columnCount: MAX_SHEET_COLUMNS,
      },
      extend,
      mergedCells,
    );
    if (delta.rows) {
      const source = extend
        ? selection.value.focus
        : getMergedStepOrigin(selection.value.active, delta, mergedCells);
      const rawNextRow = Math.max(
        0,
        Math.min(MAX_SHEET_ROWS - 1, source.row + (delta.rows > 0 ? 1 : -1)),
      );
      const row =
        delta.rows > 0
          ? navigationRows.value.getNextVisibleRow(source.row)
          : navigationRows.value.getPreviousVisibleRow(source.row);
      if (row === null) return;
      if (row !== rawNextRow || extend) {
        if (!extend) {
          destination.active.row = row;
          destination.anchor.row = row;
        }
        destination.focus.row = row;
      }
    }
    if (delta.columns) {
      const source = extend
        ? selection.value.focus
        : getMergedStepOrigin(selection.value.active, delta, mergedCells);
      const rawNextColumn = Math.max(
        0,
        Math.min(MAX_SHEET_COLUMNS - 1, source.column + (delta.columns > 0 ? 1 : -1)),
      );
      const column = getNextVisibleColumn(source.column, delta.columns > 0 ? 1 : -1);
      if (column === null) return;
      if (column !== rawNextColumn || extend) {
        if (!extend) {
          destination.active.column = column;
          destination.anchor.column = column;
        }
        destination.focus.column = column;
      }
    }
    const visibleAddress = extend ? destination.focus : destination.active;
    options.ensureGridExtentContains(visibleAddress);

    if (commitEdit) {
      if (!finishEdit(destination, true, finishOptions)) return;
    } else {
      setSelection(destination, visibleAddress);
    }
  }

  function applyTargetAddress(target: CellAddress, extend: boolean): void {
    const clamped = {
      row: Math.max(0, Math.min(MAX_SHEET_ROWS - 1, target.row)),
      column: Math.max(0, Math.min(MAX_SHEET_COLUMNS - 1, target.column)),
    };
    const nextSelection = extend
      ? extendCellSelection(selection.value, clamped)
      : createCellSelection(clamped);
    options.ensureGridExtentContains(clamped);
    setSelection(nextSelection, clamped);
  }

  function moveToDataEdge(delta: { rows?: number; columns?: number }, extend = false): void {
    const origin = extend ? selection.value.focus : selection.value.active;
    const target = findDataRegionEdge(options.getSheet(), origin, delta, axisNavigator.value);
    applyTargetAddress(target, extend);
  }

  function moveToSheetEdge(kind: "row-start" | "sheet-start" | "sheet-end", extend = false): void {
    const origin = extend ? selection.value.focus : selection.value.active;
    const firstRow = navigationRows.value.getNextVisibleRow(-1) ?? 0;
    const firstColumn = navigationColumns.value.getNextVisibleColumn(-1) ?? 0;
    let target: CellAddress;
    if (kind === "row-start") {
      target = { row: origin.row, column: firstColumn };
    } else if (kind === "sheet-start") {
      target = { row: firstRow, column: firstColumn };
    } else {
      target = findUsedSheetEnd(options.getSheet(), axisNavigator.value);
    }
    applyTargetAddress(target, extend);
  }

  function moveByPage(axis: "vertical" | "horizontal", direction: -1 | 1, extend = false): void {
    const origin = extend ? selection.value.focus : selection.value.active;
    const bodyPane = layout.value.panes.body;
    if (axis === "vertical") {
      const visibleCount = Math.max(1, bodyPane.rows.length - 1);
      let row = origin.row;
      for (let step = 0; step < visibleCount; step += 1) {
        const next =
          direction > 0
            ? navigationRows.value.getNextVisibleRow(row)
            : navigationRows.value.getPreviousVisibleRow(row);
        if (next === null) break;
        row = next;
      }
      applyTargetAddress({ row, column: origin.column }, extend);
      return;
    }
    const visibleCount = Math.max(1, bodyPane.columns.length - 1);
    let column = origin.column;
    for (let step = 0; step < visibleCount; step += 1) {
      const next = getNextVisibleColumn(column, direction);
      if (next === null) break;
      column = next;
    }
    applyTargetAddress({ row: origin.row, column }, extend);
  }

  function smartSelectAll(): void {
    if (getSelectionMode(selection.value) === "all") return;
    const region = findSmartSelectRegion(options.getSheet(), activeCell.value);
    if (!region) {
      selectAxis("all", activeCell.value, false);
      return;
    }
    const currentRange = getSelectionRange(selection.value);
    const alreadyMatchesRegion =
      getSelectionMode(selection.value) === "cells" &&
      areCellAddressesEqual(currentRange.start, region.start) &&
      areCellAddressesEqual(currentRange.end, region.end);
    if (alreadyMatchesRegion) {
      selectAxis("all", activeCell.value, false);
      return;
    }
    options.ensureGridExtentContains(region.end);
    setSelection(
      {
        active: { ...activeCell.value },
        anchor: { ...region.start },
        focus: { ...region.end },
        mode: "cells",
      },
      activeCell.value,
    );
  }

  function selectAxisSpan(mode: "rows" | "columns"): void {
    const range = getSelectionRange(selection.value);
    const startAddress =
      mode === "columns"
        ? { row: activeCell.value.row, column: range.start.column }
        : { row: range.start.row, column: activeCell.value.column };
    const endAddress =
      mode === "columns"
        ? { row: activeCell.value.row, column: range.end.column }
        : { row: range.end.row, column: activeCell.value.column };
    const nextSelection: CellSelection = {
      active: { ...activeCell.value },
      anchor: startAddress,
      focus: endAddress,
      mode,
    };
    if (options.deferSelectionWhileComposing(nextSelection)) return;
    if (isEditing.value) {
      if (!finishEdit(nextSelection, true)) return;
    } else {
      setSelection(nextSelection, activeCell.value, true);
    }
  }

  function onDimensionResizeRequest(
    axis: SheetDimensionAxis,
    payload: { index: number; size: number },
  ): void {
    if (options.dimensionReadOnly(axis)) return;
    options.requestDimensionResize(axis, payload);
  }

  function onDimensionResizeStart(
    axis: SheetDimensionAxis,
    payload: { index: number; event: PointerEvent },
  ): void {
    if (options.dimensionReadOnly(axis)) return;
    const startSize =
      axis === "row"
        ? geometry.value.getRowHeight(payload.index)
        : geometry.value.getColumnWidth(payload.index);
    const mode = getSelectionMode(selection.value);
    let indexes: number[] | undefined;
    if (mode === (axis === "row" ? "rows" : "columns")) {
      const selectedIndexes = new Set<number>();
      for (const range of getSelectionRanges(selection.value)) {
        const start = axis === "row" ? range.start.row : range.start.column;
        const end = axis === "row" ? range.end.row : range.end.column;
        for (let i = start; i <= end; i += 1) selectedIndexes.add(i);
      }
      if (selectedIndexes.has(payload.index) && selectedIndexes.size > 1) {
        indexes = [...selectedIndexes].sort((left, right) => left - right);
      }
    }
    options.startDimensionResize(axis, { ...payload, indexes, startSize });
  }

  function onGridKeydown(event: KeyboardEvent): void {
    if (options.hasActiveTransparentColor()) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        options.cancelTransparentColor();
        options.focusEditor();
      } else if (event.key === "Tab") options.cancelTransparentColor();
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest("[data-shape-canvas-text-editor], [data-equation-session]")
    )
      return;
    if (options.hasActivePictureCrop()) {
      options.onPictureCropKeydown(event);
      return;
    }
    if (event.target instanceof Element && event.target.closest("[data-page-header-footer]"))
      return;
    if (
      event.target instanceof Element &&
      event.target.closest(
        "[data-floating-image-id], [data-owned-picture-selected], [data-sheet-drawing-id], [data-shape-creation-layer]",
      )
    ) {
      options.handleHistoryShortcut(event);
      return;
    }
    if (event.key !== "Escape") {
      return;
    }
    if (options.hasActiveDimensionResize()) {
      event.preventDefault();
      event.stopPropagation();
      options.stopDimensionResize();
      return;
    }
    if (options.isFormatPainterActive()) {
      event.preventDefault();
      event.stopPropagation();
      options.onCancelFormatPainter();
      return;
    }
    if (!isEditing.value && options.hasPendingClipboardRange()) {
      event.preventDefault();
      event.stopPropagation();
      options.clearPendingClipboard();
    }
  }

  function onCellMouseDown(address: CellAddress, event: MouseEvent): void {
    if (startReferencePick(address, event)) {
      return;
    }
    const previousSelection = selection.value;
    const nextSelection = event.shiftKey
      ? extendCellSelection(previousSelection, address)
      : event.ctrlKey || event.metaKey
        ? beginAdditionalCellSelection(previousSelection, address)
        : createCellSelection(address);

    if (options.deferSelectionWhileComposing(nextSelection)) {
      return;
    }

    if (isEditing.value) {
      if (!finishEdit(nextSelection)) return;
    } else {
      setSelection(nextSelection, address);
    }

    options.startDragSelection(nextSelection, event);
  }

  function selectAxis(
    mode: "rows" | "columns" | "all",
    address: CellAddress,
    shiftKey: boolean,
    restoreFocus = true,
    ctrlKey = false,
  ): void {
    const index = mode === "rows" ? address.row : mode === "columns" ? address.column : 0;
    const nextSelection =
      shiftKey && mode !== "all"
        ? extendAxisSelection(selection.value, mode, address)
        : ctrlKey && mode !== "all"
          ? beginAdditionalAxisSelection(selection.value, mode, index)
          : createAxisSelection(mode, address);
    if (options.deferSelectionWhileComposing(nextSelection, restoreFocus)) {
      return;
    }
    if (isEditing.value) {
      if (!finishEdit(nextSelection, restoreFocus)) return;
    } else {
      setSelection(nextSelection, address, restoreFocus);
    }
  }

  function pickAxisReference(
    mode: "rows" | "columns",
    address: CellAddress,
    shiftKey: boolean,
  ): boolean {
    const editor = getReferenceEditor();
    if (!editor || isComposing.value) return false;
    const previous = editor.referenceActive ? editor.referenceRange : null;
    const next =
      shiftKey && previous
        ? extendAxisSelection(
            createAxisSelection(mode, {
              row: previous.start.row,
              column: previous.start.column,
            }),
            mode,
            address,
          )
        : createAxisSelection(mode, address);
    const range = getSelectionRange(next);
    const rangeKind = mode === "rows" ? "row-axis" : "column-axis";
    if (!editor.pickReference(range, "start", rangeKind)) return false;
    formulaReferenceRange.value = range;
    options.clearContextMenus();
    options.stopDragSelection();
    stopFormulaReferenceDrag();
    return true;
  }

  function onColumnHeaderSelect(payload: {
    column: number;
    shiftKey: boolean;
    ctrlKey?: boolean;
  }): void {
    if (pickAxisReference("columns", { row: 0, column: payload.column }, payload.shiftKey)) return;
    selectAxis(
      "columns",
      { row: 0, column: payload.column },
      payload.shiftKey,
      true,
      Boolean(payload.ctrlKey),
    );
  }

  function onRowHeaderSelect(payload: { row: number; shiftKey: boolean; ctrlKey?: boolean }): void {
    if (pickAxisReference("rows", { row: payload.row, column: 0 }, payload.shiftKey)) return;
    selectAxis(
      "rows",
      { row: payload.row, column: 0 },
      payload.shiftKey,
      true,
      Boolean(payload.ctrlKey),
    );
  }

  return {
    normalizeSelectionForSheet,
    areSelectionsEqual,
    setSelection,
    setActiveCell,
    stopFormulaReferenceDrag,
    finishEdit,
    cancelEdit,
    onEditorBlur,
    handleReferenceKeydown,
    getNextVisibleColumn,
    navigateToCell,
    navigateToRange,
    navigateToRanges,
    moveSelection,
    moveToDataEdge,
    moveToSheetEdge,
    moveByPage,
    smartSelectAll,
    selectAxisSpan,
    onDimensionResizeRequest,
    onDimensionResizeStart,
    onGridKeydown,
    onCellMouseDown,
    selectAxis,
    onColumnHeaderSelect,
    onRowHeaderSelect,
  };
}
