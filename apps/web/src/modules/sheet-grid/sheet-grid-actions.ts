import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import type { ShapeGroupDrawing, ShapeGroupPath } from "@sheetcraft/core/shape-group";
import type {
  SheetDrawing,
  SheetChartDrawing,
  SheetGraphicDrawing,
  SheetFramedGraphicDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type {
  CellAddress,
  CellRange,
  Sheet,
  SheetDimensionAxis,
  FloatingImage,
} from "@sheetcraft/core/workbook";
import type { CellEditCommit } from "../../shared/cell-editing/useCellEditSession";
import type { ChartFormatTarget } from "../charts/chart-format-pane";
import type { HeaderFooterEditTarget } from "../page-layout/header-footer-editor";
import type { PictureContextSourceAction } from "../sheet-images/picture-context-source-action";
import type { ImageInsertMode } from "../sheet-images/useSheetImageActions";
import type { SheetContextRequest } from "./context-menu-contracts";
import type { SheetNoteActions } from "./sheet-note-actions";

export type SheetGridActions = {
  drawings: {
    updateDrawing(drawing: SheetDrawing): void;
    deleteDrawing(id: string): void;
    editDrawing(drawing: SheetDrawing): void;
    editOwnedShape(root: ShapeGroupDrawing, path: ShapeGroupPath): void;
    formatDrawing(drawing: SheetGraphicDrawing | SheetFramedGraphicDrawing): void;
    formatShapeGroup(root: ShapeGroupDrawing, path: ShapeGroupPath): void;
    selectChartElement(
      drawing: SheetChartDrawing,
      target: ChartFormatTarget,
      openPane: boolean,
    ): void;
    changeControl(id: string, value: unknown): void;
  };
  pictures: {
    formatOwnedPicture(
      path: PictureGroupPath | undefined,
      owner: Sheet,
      paint?: "fill" | "line",
    ): void;
    updateFloatingImage(image: FloatingImage): void;
    updateFloatingImages(images: FloatingImage[]): void;
    groupFloatingImages(ids: string[]): void;
    deleteFloatingImages(ids: string[]): void;
    deleteFloatingImage(id: string): void;
    convertCellImageToFloating(address: CellAddress): void;
    pictureSourceAction(
      action: PictureContextSourceAction,
      path: PictureGroupPath,
      owner: Sheet,
    ): void;
    pasteImageFile(file: File, mode: ImageInsertMode, address?: CellAddress): void;
    pasteFloatingImage(image: FloatingImage, mode: ImageInsertMode, address?: CellAddress): void;
    pasteFloatingImages(images: readonly FloatingImage[], address: CellAddress): void;
  };
  pivots: {
    configurePivot(id: string): void;
    updatePivot(table: SheetPivotTable): void;
    configurePivotFilter(id: string, index: number): void;
    showPivotDetails(id: string, address: CellAddress): void;
    groupPivotField(id: string): void;
    ungroupPivotField(id: string): void;
  };
  notes: SheetNoteActions & { remove(address: CellAddress): void };
  errors: {
    convertCellToNumber(): void;
    convertSelectionToNumber(): void;
    correctSheetErrors(): void;
    ignoreSelectedCellErrors(): void;
    dismissInputError(): void;
    ignoreAllCellErrors(): void;
    editErrorInFormulaBar(): void;
    errorCheckOptions(): void;
  };
  cells: {
    commitCell(payload: CellEditCommit): void;
    clearCells(range: CellRange): void;
    clearSelections?(ranges: readonly CellRange[]): void;
    resizeDimension(payload: {
      axis: SheetDimensionAxis;
      index: number;
      indexes?: number[];
      size: number;
    }): void;
    setDimensionSizes?(payload: {
      axis: SheetDimensionAxis;
      changes: Array<{ index: number; size: number }>;
    }): void;
    insertAxis(payload: { axis: SheetDimensionAxis; index: number; count: number }): void;
    deleteAxis(payload: { axis: SheetDimensionAxis; index: number; count: number }): void;
    freezeChange(freezePanes: { rows: number; columns: number }): void;
    formatPainterTarget(range: CellRange): void;
    cancelFormatPainter(): void;
    moveSelectionRange(payload: {
      source: CellRange;
      target: CellRange;
      copy: boolean;
      insert?: boolean;
    }): void;
    toggleStyle(style: "bold" | "italic" | "underline" | "strikethrough"): void;
    unlockRange(range: CellRange): void;
    contextAction(request: SheetContextRequest): void;
  };
  data: {
    flashFill(): void;
    autoSum(): void;
    toggleFilter(): void;
    recalculate(): void;
    filterColumnRequest(payload: {
      column: number;
      range: CellRange;
      tableId?: string;
      anchor: DOMRect;
    }): void;
    tableExpandRequest(payload: { tableId: string; range: CellRange; next: CellAddress }): void;
    validationChoose(payload: { address: CellAddress; value: string | number | boolean }): void;
    outlineToggle(payload: { id: string; collapsed: boolean }): void;
    outlineLevel(payload: { axis: SheetDimensionAxis; level: number }): void;
  };
  links: {
    openHyperlink(address: CellAddress): void;
    editHyperlink(): void;
    removeHyperlink(address: CellAddress): void;
  };
  workbook: {
    openHeaderFooter(target: HeaderFooterEditTarget): void;
    insertSheet(): void;
    switchSheet(direction: -1 | 1): void;
    repeatLastAction(): void;
    undo(): void;
    redo(): void;
  };
};
