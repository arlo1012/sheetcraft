import type { ComputedRef, Ref } from "vue";
import { isFramedCellImage } from "@sheetcraft/core/cell-picture-frame";
import { isPivotValueCell } from "@sheetcraft/core/pivot-tables";
import { canEditCell } from "@sheetcraft/core/protection";
import {
  getCellContent,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetDimensionAxis,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  areCellAddressesEqual,
  isSingleLogicalCellSelection,
  moveActiveCellWithinSelection,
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
import { restoreFocusAfterRemount } from "../../../shared/floating/useDismissibleFloatingPanel";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import { getWorkbookHistoryShortcut } from "../../../shared/keyboard/workbook-history-shortcuts";
import { captureCellPictureSourcePresentation } from "../../sheet-images/cell-picture-presentation";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type SheetDataControls from "../components/SheetDataControls.vue";
import type { ActiveCellValidationInfo } from "../components/SheetDataControls.vue";
import type { SheetGridActions } from "../sheet-grid-actions";
import {
  createSheetGridEditorKeydownHandler,
  formatShortcutDateTime,
} from "../useSheetGridEditorKeydown";
import type { CellEditorHandle } from "./useCellEditing";
import type { DimensionResizeState } from "./useDimensionResize";
import { ROW_HEADER_WIDTH } from "./useSheetGridLayoutMetrics";
import type { SheetGridImagePreviewInput } from "./useSheetGridImagePreview";
import type { useSheetGridSelectionAndNavigation } from "./useSheetGridSelectionAndNavigation";

type SelectionNavigationApi = ReturnType<typeof useSheetGridSelectionAndNavigation>;

export type SheetGridKeyboardAndEditingProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly workbook?: Workbook;
  readonly evaluator?: SheetEvaluator;
  readonly pictureOwnerGeneration?: number;
  readonly readOnly: boolean;
  readonly formatPainterActive?: boolean;
  readonly validationInfo?: ActiveCellValidationInfo;
  readonly onToggleShowFormulas?: () => void;
};

export type UseSheetGridKeyboardAndEditingOptions = {
  props: SheetGridKeyboardAndEditingProps;
  rootRef: Ref<HTMLElement | null>;
  dataControlsRef: Ref<InstanceType<typeof SheetDataControls> | undefined>;
  selection: Ref<CellSelection>;
  activeCell: ComputedRef<CellAddress>;
  selectedRange: ComputedRef<CellRange>;
  selectedRanges: ComputedRef<readonly CellRange[]>;
  selectedImageId: Ref<string | null>;
  selectedImageIds: Ref<string[]>;
  layout: ComputedRef<SheetViewportLayout>;
  renderFrame: ComputedRef<SheetRenderFrame>;
  rowHeaderWidth?: ComputedRef<number>;
  scale: ComputedRef<number>;
  sheetEvaluator: ComputedRef<SheetEvaluator>;
  navigationRows: ComputedRef<RowVisibilityIndex>;
  navigationColumns: ComputedRef<ColumnVisibilityIndex>;
  cellReadOnly: ComputedRef<boolean>;
  selectionReadOnly: ComputedRef<boolean>;
  dimensionResize: Ref<DimensionResizeState | undefined>;
  freezeDragging: Ref<boolean>;
  axisMoveDrag: Ref<unknown>;
  isEditing: ComputedRef<boolean>;
  isComposing: ComputedRef<boolean>;
  editEntryMode: Ref<"enter" | "edit">;
  setEditEntryMode: (mode: "enter" | "edit") => void;
  editingValue: Ref<string>;
  editorRef: Ref<CellEditorHandle | null>;
  editSession: CellEditSession;
  beginEdit: (
    mode: "append" | "replace",
    initialValue?: string,
    clientX?: number,
    clientY?: number,
  ) => void;
  getReferenceEditor: () => FormulaReferenceEditor | null;
  isPictureCropActive: () => boolean;
  getPictureSelectionFocusTarget: (ids: readonly string[], owner: Sheet) => HTMLElement | null;
  openImagePreview: (image: SheetGridImagePreviewInput, trigger?: HTMLElement) => void;
  selectionNav: Pick<
    SelectionNavigationApi,
    | "setSelection"
    | "setActiveCell"
    | "finishEdit"
    | "cancelEdit"
    | "handleReferenceKeydown"
    | "getNextVisibleColumn"
    | "moveSelection"
    | "moveToDataEdge"
    | "moveToSheetEdge"
    | "moveByPage"
    | "smartSelectAll"
    | "selectAxisSpan"
    | "selectAxis"
  >;
  openActiveCellContextMenu: () => void;
  openAxisContextMenu: (
    axis: SheetDimensionAxis,
    index: number,
    clientX: number,
    clientY: number,
    trigger: HTMLElement,
  ) => void;
  fillSelection: (direction: "down" | "right" | "up" | "left") => boolean;
  clearPendingClipboard: () => void;
  hasPendingClipboardRange?: () => boolean;
  pasteSelection?: () => Promise<unknown>;
  pasteValuesSelection: () => Promise<unknown>;
  requestPasteSpecialDialog: () => boolean;
  onPasteValues: () => void;
};

/**
 * Owns SheetGrid cell double-click editing/drilldown, undo/redo picture focus
 * recovery, selection Enter/Tab traversal + table auto-expansion, and keydown dispatch.
 */
export function useSheetGridKeyboardAndEditing(options: UseSheetGridKeyboardAndEditingOptions) {
  const { props, selectionNav } = options;

  function onCellDoubleClick(address: CellAddress, event: MouseEvent): void {
    // Formula reference picking owns grid gestures while a formula editor is active.
    if (options.getReferenceEditor()) return;
    const content = getCellContent(props.sheet, address);
    if (content?.kind === "image") {
      event.preventDefault();
      options.openImagePreview({
        ...content.image,
        ...(isFramedCellImage(content.image)
          ? { frameSource: captureCellPictureSourcePresentation(content.image) }
          : {}),
      });
      return;
    }
    if (options.isComposing.value) return;
    const pivot = props.sheet.pivotTables?.find((table) => isPivotValueCell(table, address));
    if (pivot) {
      event.preventDefault();
      props.actions.pivots.showPivotDetails(pivot.id, address);
      return;
    }
    if (
      props.readOnly &&
      (!props.sheet.properties.protected || !canEditCell(props.sheet, address))
    ) {
      props.actions.cells.unlockRange({ start: address, end: address });
      return;
    }
    if (options.isComposing.value) {
      return;
    }
    if (!areCellAddressesEqual(options.activeCell.value, address)) {
      selectionNav.setActiveCell(address, false);
    }
    options.beginEdit("append", "", event.clientX, event.clientY);
  }

  function handleHistoryShortcut(event: KeyboardEvent): boolean {
    if (options.isEditing.value) {
      return false;
    }
    const action = getWorkbookHistoryShortcut(event, {
      allowEditableTarget: true,
    });
    if (!action) return false;
    const pictureTarget =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            "[data-owned-picture-selected], [data-floating-image-selected]",
          )
        : null;
    const focusedPicture = pictureTarget?.contains(document.activeElement) ? pictureTarget : null;
    const owner = props.sheet,
      generation = props.pictureOwnerGeneration;
    event.preventDefault();
    options.clearPendingClipboard();
    if (action === "undo") props.actions.workbook.undo();
    else props.actions.workbook.redo();
    if (focusedPicture) {
      const roots = owner.floatingImages;
      restoreFocusAfterRemount(
        focusedPicture,
        () =>
          options.selectedImageIds.value.length
            ? options.getPictureSelectionFocusTarget(options.selectedImageIds.value, owner)
            : options.rootRef.value?.querySelector<HTMLElement>("textarea.cell-editor"),
        // Undoing Group/Ungroup removes selected overlays. Keep the next shortcut in
        // Grid without stealing focus from a newer control or text editor.
        () =>
          props.sheet === owner &&
          props.pictureOwnerGeneration === generation &&
          owner.floatingImages === roots &&
          !options.isEditing.value &&
          !options.isComposing.value &&
          !options.isPictureCropActive() &&
          !!options.rootRef.value?.isConnected,
      );
    }
    return true;
  }

  function requestTableExpansion(
    commitEdit: boolean,
    finishOptions: CellEditFinishOptions,
  ): boolean {
    const address = options.activeCell.value;
    const table = (props.sheet.tables ?? []).find(
      (entry) =>
        address.row >= entry.range.start.row &&
        address.row <= entry.range.end.row &&
        address.column >= entry.range.start.column &&
        address.column <= entry.range.end.column,
    );
    if (!table) return false;
    const lastDataRow = table.range.end.row - (table.totalRow ? 1 : 0);
    if (address.row !== lastDataRow || address.column !== table.range.end.column) return false;
    if (commitEdit && !selectionNav.finishEdit(undefined, true, finishOptions)) return true;
    const range = {
      start: { ...table.range.start },
      end: { ...table.range.end, row: table.range.end.row + 1 },
    };
    const next = { row: lastDataRow + 1, column: table.range.start.column };
    props.actions.data.tableExpandRequest({ tableId: table.id, range, next });
    const expanded = (props.sheet.tables ?? []).some(
      (entry) => entry.id === table.id && entry.range.end.row >= range.end.row,
    );
    if (expanded) selectionNav.setActiveCell(next);
    return true;
  }

  function traverseSelection(
    key: "Enter" | "Tab",
    reverse: boolean,
    commitEdit: boolean,
    finishOptions: CellEditFinishOptions = {},
  ): void {
    if (!isSingleLogicalCellSelection(options.selection.value, props.sheet.mergedCells)) {
      const direction =
        key === "Tab"
          ? reverse
            ? "backward-row"
            : "forward-row"
          : reverse
            ? "backward-column"
            : "forward-column";
      const destination = moveActiveCellWithinSelection(options.selection.value, direction, {
        isRowVisible: (row) => options.navigationRows.value.isRowVisible(row),
        getNextVisibleRow: (row) => options.navigationRows.value.getNextVisibleRow(row),
        getPreviousVisibleRow: (row) => options.navigationRows.value.getPreviousVisibleRow(row),
        isColumnVisible: (column) => options.navigationColumns.value.isColumnVisible(column),
        getNextVisibleColumn: (column) => selectionNav.getNextVisibleColumn(column, 1),
        getPreviousVisibleColumn: (column) => selectionNav.getNextVisibleColumn(column, -1),
      });
      if (commitEdit) {
        selectionNav.finishEdit(destination, true, finishOptions);
      } else {
        selectionNav.setSelection(destination);
      }
      return;
    }

    if (key === "Tab" && !reverse && requestTableExpansion(commitEdit, finishOptions)) return;

    selectionNav.moveSelection(
      key === "Tab" ? { columns: reverse ? -1 : 1 } : { rows: reverse ? -1 : 1 },
      commitEdit,
      false,
      finishOptions,
    );
  }

  const onEditorKeydown = createSheetGridEditorKeydownHandler({
    rowHeaderWidth: () => options.rowHeaderWidth?.value ?? ROW_HEADER_WIDTH,
    getSheet: () => props.sheet,
    getSelection: () => options.selection.value,
    getSelectionRanges: () => options.selectedRanges.value,
    getSelectedRange: () => options.selectedRange.value,
    getActiveCell: () => options.activeCell.value,
    getLayout: () => options.layout.value,
    getRenderFrame: () => options.renderFrame.value,
    getRootElement: () => options.rootRef.value,
    getScale: () => options.scale.value,
    isEditing: () => options.isEditing.value,
    getEditEntryMode: () => options.editEntryMode.value,
    setEditEntryMode: options.setEditEntryMode,
    isComposing: () => options.isComposing.value,
    isReadOnly: () => props.readOnly,
    isCellReadOnly: () => options.cellReadOnly.value,
    isSelectionReadOnly: () => options.selectionReadOnly.value,
    isFormatPainterActive: () => Boolean(props.formatPainterActive),
    isFlashFillBlocked: () =>
      Boolean(props.formatPainterActive) ||
      Boolean(options.getReferenceEditor()) ||
      Boolean(options.selectedImageId.value) ||
      Boolean(options.dimensionResize.value) ||
      Boolean(options.freezeDragging.value) ||
      Boolean(options.axisMoveDrag.value),
    editSession: options.editSession,
    getEditingValue: () => options.editingValue.value,
    setEditingValue: (value) => {
      options.editingValue.value = value;
    },
    insertEditorLineBreak: () => {
      options.editorRef.value?.insertLineBreak();
    },
    insertEditorText: (text) => {
      options.editorRef.value?.insertText(text);
    },
    handleHistoryShortcut,
    handleReferenceKeydown: selectionNav.handleReferenceKeydown,
    openActiveCellContextMenu: options.openActiveCellContextMenu,
    openAxisContextMenu: options.openAxisContextMenu,
    beginEdit: options.beginEdit,
    cancelEdit: selectionNav.cancelEdit,
    traverseSelection,
    moveSelection: selectionNav.moveSelection,
    moveToDataEdge: selectionNav.moveToDataEdge,
    moveToSheetEdge: selectionNav.moveToSheetEdge,
    moveByPage: selectionNav.moveByPage,
    smartSelectAll: selectionNav.smartSelectAll,
    selectAxisSpan: selectionNav.selectAxisSpan,
    selectAxis: selectionNav.selectAxis,
    fillSelection: options.fillSelection,
    clearPendingClipboard: options.clearPendingClipboard,
    hasPendingClipboardRange: options.hasPendingClipboardRange,
    onPastePendingClipboard: options.pasteSelection
      ? () => {
          void options.pasteSelection!().finally(() => {
            options.clearPendingClipboard();
          });
        }
      : undefined,
    onOpenHyperlink: props.actions.links.openHyperlink,
    onChooseFromColumn: (range) =>
      props.actions.cells.contextAction({ action: { type: "chooseFromColumn" }, range }),
    hasValidationDropdown: () => Boolean(props.validationInfo?.values.length),
    openValidationDropdown: () => options.dataControlsRef.value?.openValidationDropdown() ?? false,
    openFilterDropdownAtActiveCell: () =>
      options.dataControlsRef.value?.openFilterDropdownAtActiveCell() ?? false,
    onFormatPainterTarget: props.actions.cells.formatPainterTarget,
    onUnlockRange: props.actions.cells.unlockRange,
    onFlashFill: props.actions.data.flashFill,
    onClearCells: props.actions.cells.clearCells,
    onClearSelections: props.actions.cells.clearSelections,
    onEditNote: props.actions.notes.edit,
    onFillSelectionRange: () => {
      selectionNav.finishEdit(options.selection.value, true, {
        fillSelection: !isSingleLogicalCellSelection(
          options.selection.value,
          props.sheet.mergedCells,
        ),
      });
    },
    onInsertDateTime: (kind) => {
      const text = formatShortcutDateTime(kind);
      options.clearPendingClipboard();
      props.actions.cells.commitCell({
        sheetId: props.sheet.id,
        address: { ...options.activeCell.value },
        input: text,
      });
    },
    onAutoSum: props.actions.data.autoSum,
    onToggleStyle: props.actions.cells.toggleStyle,
    onToggleFilter: props.actions.data.toggleFilter,
    onPasteValues: () => {
      void options.pasteValuesSelection();
      options.onPasteValues();
    },
    onOpenPasteSpecial: () => {
      options.requestPasteSpecialDialog();
    },
    onRecalculate: props.actions.data.recalculate,
    onInsertSheet: props.actions.workbook.insertSheet,
    onSwitchSheet: props.actions.workbook.switchSheet,
    onRepeatLastAction: props.actions.workbook.repeatLastAction,
    getWorkbook: () => props.workbook!,
    getSheetEvaluator: () => props.evaluator ?? options.sheetEvaluator.value,
    onToggleShowFormulas: () => props.onToggleShowFormulas?.(),
    setEditorSelection: (start, end) =>
      options.editorRef.value?.focus({ selection: { start, end, direction: "forward" } }),
  });

  return {
    onCellDoubleClick,
    handleHistoryShortcut,
    onEditorKeydown,
  };
}
