import type { CollaborationEdit } from "@sheetcraft/core/collaboration";
import { isSingleCellRange } from "@sheetcraft/core/merged-cells";
import type { CellRange } from "@sheetcraft/core/workbook";
import type { SheetGridActions } from "../sheet-grid/sheet-grid-actions";

// No command can fall back to the owner's workbook or its undo stack.
export function collaborationGridActions(options: {
  sheetId: () => string;
  apply: (edit: CollaborationEdit) => void;
  undo: () => void;
  switchSheet: (direction: -1 | 1) => void;
  unsupported: () => void;
}): SheetGridActions {
  const { apply, sheetId, unsupported } = options;
  function clearCells(range: CellRange) {
    if (!isSingleCellRange(range)) return unsupported();
    apply({ kind: "write-cell", sheetId: sheetId(), address: range.start, value: null });
  }
  return {
    drawings: {
      updateDrawing: unsupported,
      deleteDrawing: unsupported,
      editDrawing: unsupported,
      editOwnedShape: unsupported,
      formatDrawing: unsupported,
      formatShapeGroup: unsupported,
      selectChartElement: unsupported,
      changeControl: unsupported,
    },
    pictures: {
      formatOwnedPicture: unsupported,
      updateFloatingImage: unsupported,
      updateFloatingImages: unsupported,
      groupFloatingImages: unsupported,
      deleteFloatingImages: unsupported,
      deleteFloatingImage: unsupported,
      convertCellImageToFloating: unsupported,
      pictureSourceAction: unsupported,
      pasteImageFile: unsupported,
      pasteFloatingImage: unsupported,
      pasteFloatingImages: unsupported,
    },
    pivots: {
      configurePivot: unsupported,
      updatePivot: unsupported,
      configurePivotFilter: unsupported,
      showPivotDetails: unsupported,
      groupPivotField: unsupported,
      ungroupPivotField: unsupported,
    },
    notes: {
      edit: unsupported,
      save: unsupported,
      cancel: unsupported,
      updateBox: unsupported,
      remove: unsupported,
    },
    errors: {
      convertCellToNumber: unsupported,
      convertSelectionToNumber: unsupported,
      correctSheetErrors: unsupported,
      ignoreSelectedCellErrors: unsupported,
      dismissInputError: unsupported,
      ignoreAllCellErrors: unsupported,
      editErrorInFormulaBar: unsupported,
      errorCheckOptions: unsupported,
    },
    cells: {
      commitCell: unsupported,
      clearCells,
      clearSelections(ranges) {
        if (ranges.length !== 1) return unsupported();
        clearCells(ranges[0]!);
      },
      resizeDimension: unsupported,
      insertAxis({ axis, index, count }) {
        if (axis !== "row") return unsupported();
        apply({ kind: "insert-rows", sheetId: sheetId(), index, count });
      },
      deleteAxis({ axis, index, count }) {
        if (axis !== "row") return unsupported();
        apply({ kind: "delete-rows", sheetId: sheetId(), index, count });
      },
      freezeChange: unsupported,
      formatPainterTarget: unsupported,
      cancelFormatPainter: unsupported,
      moveSelectionRange: unsupported,
      toggleStyle: unsupported,
      unlockRange: unsupported,
      contextAction: unsupported,
    },
    data: {
      flashFill: unsupported,
      autoSum: unsupported,
      toggleFilter: unsupported,
      recalculate: unsupported,
      filterColumnRequest: unsupported,
      tableExpandRequest: unsupported,
      validationChoose({ address, value }) {
        apply({ kind: "write-cell", sheetId: sheetId(), address, value });
      },
      outlineToggle: unsupported,
      outlineLevel: unsupported,
    },
    links: {
      openHyperlink: unsupported,
      editHyperlink: unsupported,
      removeHyperlink: unsupported,
    },
    workbook: {
      openHeaderFooter: unsupported,
      insertSheet: unsupported,
      switchSheet: options.switchSheet,
      repeatLastAction: unsupported,
      undo: options.undo,
      redo: unsupported,
    },
  };
}
