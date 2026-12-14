import { nextTick, type ComputedRef, type Ref } from "vue";
import { isPictureGroup, type PictureGroupPath } from "@sheetcraft/core/picture-group";
import { isFramedPictureObject } from "@sheetcraft/core/picture-object";
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import type { ShapeGroupPath } from "@sheetcraft/core/shape-group";
import type { CellAddress, CellRange, Sheet } from "@sheetcraft/core/workbook";
import type { CellSelection } from "@sheetcraft/sheet-engine/selection";
import {
  createSheetGridViewState,
  type SheetGridViewState,
} from "@sheetcraft/sheet-engine/view-state";
import type { MessageKey } from "../../../shared/i18n";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
} from "../../sheet-drawings/equation/useEquationEditSession";
import type {
  ShapeTextEditCallbacks,
  ShapeTextEditSnapshot,
} from "../../sheet-drawings/useShapeTextEditSession";
import type { PictureAlignmentReference } from "../../sheet-images/usePictureTools";
import type SheetGridObjectsOverlay from "../components/SheetGridObjectsOverlay.vue";
import type SheetGridPageLayoutOverlay from "../components/SheetGridPageLayoutOverlay.vue";
import { getSelectionFitZoom } from "../selection-zoom";
import type { SheetGridActions } from "../sheet-grid-actions";
import type { AxisContextMenuState, CellContextMenuState } from "./useSheetGridContextMenus";
import type { useSheetGridFillAndWheel } from "./useSheetGridFillAndWheel";
import type { useSheetGridLayoutMetrics } from "./useSheetGridLayoutMetrics";
import type { useSheetGridPictureBridge } from "./useSheetGridPictureBridge";
import type { useSheetGridSelectionAndNavigation } from "./useSheetGridSelectionAndNavigation";

type LayoutMetricsApi = ReturnType<typeof useSheetGridLayoutMetrics>;
type PictureBridgeApi = ReturnType<typeof useSheetGridPictureBridge>;
type FillAndWheelApi = ReturnType<typeof useSheetGridFillAndWheel>;
type SelectionNavigationApi = ReturnType<typeof useSheetGridSelectionAndNavigation>;

export type SheetGridExposedProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly showPageWhiteSpace: boolean;
  readonly initialRowCount: number;
  readonly initialColumnCount: number;
  readonly pictureAlignmentReference?: PictureAlignmentReference;
  readonly equationEditSnapshot?: EquationEditSnapshot;
  readonly equationEditCallbacks?: EquationEditCallbacks;
  readonly shapeTextEditSnapshot?: ShapeTextEditSnapshot | null;
  readonly shapeTextEditCallbacks?: ShapeTextEditCallbacks;
};

export type UseSheetGridExposedApiOptions = {
  props: SheetGridExposedProps;
  rootRef: Ref<HTMLElement | null>;
  selection: Ref<CellSelection>;
  selectedRange: ComputedRef<CellRange>;
  activeCell: ComputedRef<CellAddress>;
  selectedImageId: Ref<string | null>;
  selectedImageIds: Ref<string[]>;
  selectedOwnedPicturePath: Ref<PictureGroupPath | null>;
  selectedShapeDrawingId: Ref<string | null>;
  axisContextMenu: Ref<AxisContextMenuState | undefined>;
  cellContextMenu: Ref<CellContextMenuState | undefined>;
  isEditing: ComputedRef<boolean>;
  isComposing: ComputedRef<boolean>;
  pictureSelectionReadOnly: ComputedRef<boolean>;
  focusEditor: () => void;
  stopDragSelection: () => void;
  stopFormulaReferenceDrag: () => void;
  stopAxisMoveDrag: () => void;
  layoutMetrics: Pick<
    LayoutMetricsApi,
    | "layout"
    | "headerSize"
    | "scale"
    | "viewportSize"
    | "rowVisibility"
    | "ensureGridExtentContains"
    | "ensureSelectionVisible"
    | "updateViewportSize"
    | "emitViewState"
    | "restoreViewport"
    | "stopDimensionResize"
    | "toggleSplitPanes"
    | "splitPanes"
    | "scrollHorizontally"
    | "pageMarginDrag"
    | "adjustPageMargin"
  >;
  pictureBridge: Pick<
    PictureBridgeApi,
    | "pictureViewMetrics"
    | "pictureFrameContext"
    | "shapeDrawingLayerRef"
    | "imageLayerRef"
    | "ownedImageLayerRef"
    | "pictureCrop"
    | "pictureTransparentColor"
    | "startPictureCrop"
    | "finishPictureCrop"
    | "previewSelectedPicture"
    | "canPreviewPicture"
    | "openFloatingImagePreview"
    | "acceptPicturePaintState"
    | "expandFloatingImageSelection"
    | "selectFloatingImage"
    | "selectOwnedPicturePath"
    | "deleteSelectedFloatingImage"
    | "convertSelectedFloatingImageToCell"
    | "requestFloatingImageCopy"
    | "requestFloatingImagePaste"
    | "requestPictureSourceAction"
    | "ungroupOwnedPicture"
    | "formatOwnedPicture"
    | "deleteOwnedPicture"
    | "requestOwnedPictureCopy"
    | "requestOwnedPicturePaste"
    | "requiresOwnedClipboard"
  >;
  fillAndWheel: Pick<FillAndWheelApi, "fillSelection" | "clearClipboard">;
  selectionNav: Pick<
    SelectionNavigationApi,
    | "normalizeSelectionForSheet"
    | "areSelectionsEqual"
    | "finishEdit"
    | "cancelEdit"
    | "handleReferenceKeydown"
    | "navigateToCell"
    | "navigateToRange"
    | "navigateToRanges"
  >;
  onSurfacePointerDown: (event: PointerEvent) => void;
  onUpdateZoom: (zoom: number) => void;
  onToggleWhiteSpace: (value: boolean) => void;
  onClipboardCopy: () => void;
  onImageFeedback: (key: MessageKey) => void;
  onPictureAlignmentReference: (reference: PictureAlignmentReference) => void;
  onSelectedShapeGroupChange: (rootId: string | null, path: ShapeGroupPath | null) => void;
  onSelectedShapeObjectsChange: (paths: readonly ShapeGroupPath[], owner: Sheet) => void;
};

/**
 * Owns SheetGrid overlay action objects, view-state restoration, edit-flush
 * lifecycle helpers, viewport zoom-to-fit, and the complete defineExpose surface.
 */
export function useSheetGridExposedApi(options: UseSheetGridExposedApiOptions) {
  const { props, layoutMetrics, pictureBridge, fillAndWheel, selectionNav } = options;

  function fitSelectionToViewport(): void {
    const range = options.selectedRange.value;
    const rect = layoutMetrics.layout.value.getRangeRect(range);
    if (!rect) return;
    const nextZoom = getSelectionFitZoom({
      selectionRect: rect,
      viewportSize: {
        width:
          (layoutMetrics.viewportSize.width + layoutMetrics.headerSize.value.width) *
          layoutMetrics.scale.value,
        height:
          (layoutMetrics.viewportSize.height + layoutMetrics.headerSize.value.height) *
          layoutMetrics.scale.value,
      },
      frozenSize: layoutMetrics.layout.value.frozenSize,
      headerSize: layoutMetrics.headerSize.value,
    });
    if (nextZoom === undefined) return;
    const sheetId = props.sheet.id;
    options.onUpdateZoom(nextZoom);
    void nextTick(() => {
      if (props.sheet.id !== sheetId) return;
      layoutMetrics.updateViewportSize();
      const rows = layoutMetrics.rowVisibility.value;
      const firstRow = rows.isRowVisible(range.start.row)
        ? range.start.row
        : rows.getNextVisibleRow(range.start.row);
      const lastRow = rows.isRowVisible(range.end.row)
        ? range.end.row
        : rows.getPreviousVisibleRow(range.end.row);
      if (firstRow === null || lastRow === null || firstRow > lastRow) return;
      layoutMetrics.ensureSelectionVisible({ row: lastRow, column: range.end.column }, "cells");
      layoutMetrics.ensureSelectionVisible({ row: firstRow, column: range.start.column }, "cells");
      layoutMetrics.emitViewState();
    });
  }

  function getPictureSelectionFocusTarget(
    ids: readonly string[],
    owner: Sheet,
  ): HTMLElement | null {
    if (
      props.sheet !== owner ||
      options.isEditing.value ||
      options.isComposing.value ||
      pictureBridge.pictureCrop.active.value ||
      options.pictureSelectionReadOnly.value ||
      options.selectedOwnedPicturePath.value ||
      !ids.length ||
      ids.length !== options.selectedImageIds.value.length ||
      !ids.every((id, index) => options.selectedImageIds.value[index] === id)
    )
      return null;
    // Resolve inside this Grid only. Both kinds already route Delete, arrows and
    // clipboard commands to the full picture selection, unlike the cell editor.
    const candidates = options.rootRef.value?.querySelectorAll<HTMLElement>(
      "[data-owned-picture-selected]:not([data-passive-outline]), [data-floating-image-selected]",
    );
    return (
      Array.from(candidates ?? []).find((target) =>
        ids.some(
          (id) =>
            target.dataset.floatingImageId === id ||
            target.dataset.ownedPicturePath === JSON.stringify([id]),
        ),
      ) ?? null
    );
  }

  function restoreViewState(viewState?: SheetGridViewState): void {
    const nextViewState = viewState
      ? createSheetGridViewState(viewState)
      : createSheetGridViewState({
          gridExtent: {
            rowCount: props.initialRowCount,
            columnCount: props.initialColumnCount,
          },
        });
    options.stopDragSelection();
    options.stopFormulaReferenceDrag();
    layoutMetrics.stopDimensionResize();
    options.stopAxisMoveDrag();
    options.axisContextMenu.value = undefined;
    options.cellContextMenu.value = undefined;
    selectionNav.cancelEdit(false);
    layoutMetrics.ensureGridExtentContains(nextViewState.selection.active);
    layoutMetrics.ensureGridExtentContains(nextViewState.selection.anchor);
    layoutMetrics.ensureGridExtentContains(nextViewState.selection.focus);
    const normalized = selectionNav.normalizeSelectionForSheet(nextViewState.selection);
    options.selection.value = normalized;
    layoutMetrics.restoreViewport({ ...nextViewState, selection: normalized });
    if (!selectionNav.areSelectionsEqual(normalized, nextViewState.selection))
      layoutMetrics.emitViewState();
  }

  function flushPendingShapeTextEdit(): boolean {
    if (props.shapeTextEditSnapshot && props.shapeTextEditCallbacks?.isActive()) {
      if (!props.shapeTextEditCallbacks.commit()) return false;
    }
    return true;
  }

  function flushPendingEquationEdit(): boolean {
    if (props.equationEditSnapshot && props.equationEditCallbacks?.isActive())
      return props.equationEditCallbacks.commit();
    return true;
  }

  function flushPendingCellEdit(): boolean {
    if (pictureBridge.pictureCrop.active.value && !pictureBridge.finishPictureCrop()) return false;
    if (options.isComposing.value) {
      return false;
    }
    if (options.isEditing.value) {
      return selectionNav.finishEdit(undefined, false);
    }
    return true;
  }

  function flushPendingEdit(): boolean {
    return flushPendingEquationEdit() && flushPendingShapeTextEdit() && flushPendingCellEdit();
  }

  function hasPendingEdit(): boolean {
    return (
      Boolean(props.equationEditSnapshot) ||
      Boolean(props.shapeTextEditSnapshot) ||
      pictureBridge.pictureCrop.active.value ||
      options.isComposing.value ||
      options.isEditing.value
    );
  }

  const drawingActions = {
    ...props.actions.drawings,
    clipboardCopy: options.onClipboardCopy,
    selectedDrawingIdChange: (id: string | null) => {
      options.selectedShapeDrawingId.value = id;
    },
    backgroundPointer: options.onSurfacePointerDown,
    selectedShapeGroupChange: options.onSelectedShapeGroupChange,
    selectedShapeObjectsChange: options.onSelectedShapeObjectsChange,
  } satisfies InstanceType<typeof SheetGridObjectsOverlay>["$props"]["drawingActions"];

  const pictureActions = {
    pictureAlignmentReference: options.onPictureAlignmentReference,
    paintStateChange: pictureBridge.acceptPicturePaintState,
    selectFloatingImage: pictureBridge.selectFloatingImage,
    selectOwnedPicturePath: pictureBridge.selectOwnedPicturePath,
    updateFloatingImages: props.actions.pictures.updateFloatingImages,
    updateFloatingImage: props.actions.pictures.updateFloatingImage,
    groupFloatingImages: props.actions.pictures.groupFloatingImages,
    imageFeedback: options.onImageFeedback,
    deleteFloatingImage: pictureBridge.deleteSelectedFloatingImage,
    convertFloatingImageToCell: pictureBridge.convertSelectedFloatingImageToCell,
    previewFloatingImage: pictureBridge.openFloatingImagePreview,
    copyFloatingImage: pictureBridge.requestFloatingImageCopy,
    pasteFloatingImage: pictureBridge.requestFloatingImagePaste,
    sourceAction: pictureBridge.requestPictureSourceAction,
    ungroupOwnedPicture: pictureBridge.ungroupOwnedPicture,
    formatOwnedPicture: pictureBridge.formatOwnedPicture,
    deleteOwnedPicture: pictureBridge.deleteOwnedPicture,
    copyOwnedPicture: pictureBridge.requestOwnedPictureCopy,
    pasteOwnedPicture: pictureBridge.requestOwnedPicturePaste,
  } satisfies InstanceType<typeof SheetGridObjectsOverlay>["$props"]["pictureActions"];

  const pageLayoutActions = {
    openHeaderFooter: props.actions.workbook.openHeaderFooter,
    startMarginDrag: layoutMetrics.pageMarginDrag.start,
    adjustMargin: layoutMetrics.adjustPageMargin,
    toggleWhiteSpace: () => options.onToggleWhiteSpace(!props.showPageWhiteSpace),
  } satisfies InstanceType<typeof SheetGridPageLayoutOverlay>["$props"]["actions"];

  const exposedApi = {
    selectShapeObjects: (paths: readonly ShapeGroupPath[]) =>
      pictureBridge.shapeDrawingLayerRef.value?.selectObjectPaths(paths) ?? false,
    getSelectedShapeObjects: () =>
      pictureBridge.shapeDrawingLayerRef.value?.getObjectSelectionPaths() ?? [],
    getShapeObjectSelectionRevision: () =>
      pictureBridge.shapeDrawingLayerRef.value?.getObjectSelectionRevision() ?? 0,
    getDrawingLayout: (sheet: Sheet) =>
      props.sheet === sheet ? layoutMetrics.layout.value : undefined,
    getShapeFrameContext: (sheet: Sheet) =>
      props.sheet === sheet
        ? { layout: layoutMetrics.layout.value, metrics: pictureBridge.pictureViewMetrics.value }
        : undefined,
    getPictureFrameContext: (sheet: Sheet) =>
      props.sheet === sheet ? pictureBridge.pictureFrameContext.value : undefined,
    previewSelectedPicture: pictureBridge.previewSelectedPicture,
    canPreviewPicture: pictureBridge.canPreviewPicture,
    selectDrawing: (id: string | null) => {
      pictureBridge.selectFloatingImage(null);
      options.selectedShapeDrawingId.value = id;
    },
    selectFloatingImages: (ids: string[]) => {
      if (
        ids.length &&
        !canEditPictureSelection(props.sheet, pictureBridge.expandFloatingImageSelection(ids))
      )
        return;
      options.selectedOwnedPicturePath.value = null;
      options.selectedImageIds.value = pictureBridge.expandFloatingImageSelection(ids);
      options.selectedImageId.value =
        [...ids].reverse().find((id) => options.selectedImageIds.value.includes(id)) ?? null;
    },
    focusOwnedPictureSelection: (ids: readonly string[], owner: Sheet) => {
      if (
        props.sheet === owner &&
        !options.isEditing.value &&
        !options.isComposing.value &&
        ids.length === options.selectedImageIds.value.length &&
        ids.every((id, index) => options.selectedImageIds.value[index] === id)
      )
        pictureBridge.ownedImageLayerRef.value?.focusSelected();
    },
    getPictureSelectionFocusTarget,
    arrangePictures: (
      ids: string[],
      action: Parameters<NonNullable<typeof pictureBridge.imageLayerRef.value>["arrangeImages"]>[1],
      reference: PictureAlignmentReference = props.pictureAlignmentReference ?? "selection",
    ) => {
      const extended = props.sheet.floatingImages.some(
        (root) => ids.includes(root.id) && (isPictureGroup(root) || isFramedPictureObject(root)),
      );
      return extended
        ? pictureBridge.ownedImageLayerRef.value?.arrangeSelection(ids, action, reference)
        : pictureBridge.imageLayerRef.value?.arrangeImages(ids, action, reference);
    },
    hasActivePictureCrop: () => pictureBridge.pictureCrop.active.value,
    applyPendingPictureCrop: () =>
      !pictureBridge.pictureCrop.active.value || pictureBridge.finishPictureCrop(false, false),
    cropImage: pictureBridge.startPictureCrop,
    startPictureTransparentColor: pictureBridge.pictureTransparentColor.start,
    canPickTransparentColor: pictureBridge.pictureTransparentColor.canStart,
    canCropPicture: () => pictureBridge.pictureCrop.canStart.value,
    rotateImage: (turns: -1 | 1 | 2) =>
      pictureBridge.requiresOwnedClipboard()
        ? pictureBridge.ownedImageLayerRef.value?.rotateSelected(turns)
        : pictureBridge.imageLayerRef.value?.rotateImage(turns),
    flipImage: (axis: "horizontal" | "vertical") =>
      pictureBridge.requiresOwnedClipboard()
        ? pictureBridge.ownedImageLayerRef.value?.flipSelected(axis)
        : pictureBridge.imageLayerRef.value?.flipImage(axis),
    restoreImage: () => pictureBridge.imageLayerRef.value?.restoreImage(),
    fillSelection: fillAndWheel.fillSelection,
    clearClipboard: fillAndWheel.clearClipboard,
    flushPendingEdit,
    flushPendingCellEdit,
    flushPendingShapeTextEdit,
    flushPendingEquationEdit,
    focusGrid: options.focusEditor,
    handleReferenceKeydown: selectionNav.handleReferenceKeydown,
    hasPendingEdit,
    navigateToCell: selectionNav.navigateToCell,
    navigateToRange: selectionNav.navigateToRange,
    navigateToRanges: selectionNav.navigateToRanges,
    toggleSplit: layoutMetrics.toggleSplitPanes,
    clearSplit: layoutMetrics.splitPanes.clearSplit,
    selectFloatingImage: pictureBridge.selectFloatingImage,
    scrollHorizontally: layoutMetrics.scrollHorizontally,
    fitSelectionToViewport,
  };

  return {
    fitSelectionToViewport,
    getPictureSelectionFocusTarget,
    restoreViewState,
    flushPendingShapeTextEdit,
    flushPendingEquationEdit,
    flushPendingCellEdit,
    flushPendingEdit,
    hasPendingEdit,
    drawingActions,
    pictureActions,
    pageLayoutActions,
    exposedApi,
  };
}
