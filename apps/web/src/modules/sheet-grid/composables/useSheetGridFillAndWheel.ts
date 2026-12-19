import { computed, watch, type ComputedRef, type Ref } from "vue";
import type { HiddenRowInterval } from "@sheetcraft/sheet-engine/visibility";
import type { CellFillMode, CellFillPlan } from "@sheetcraft/core/cell-autofill";
import type { GridPasteSpecialOptions } from "@sheetcraft/core/clipboard";
import {
  getCellContent,
  type CellAddress,
  type CellRange,
  type FloatingImage,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { captureFloatingImageGroup } from "@sheetcraft/sheet-engine/floating-image-group";
import type { Point, Size } from "@sheetcraft/sheet-engine/geometry";
import type { PictureFrameLayoutContext } from "@sheetcraft/sheet-engine/picture-frame-layout";
import { getSelectionMode, type CellSelection } from "@sheetcraft/sheet-engine/selection";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import { clientPointToElementSurface } from "../../../shared/sheet-input/surface-coordinates";
import { useFloatingImageClipboard } from "../../sheet-images/useFloatingImageClipboard";
import { useOwnedPictureClipboard } from "../../sheet-images/useOwnedPictureClipboard";
import type { GridFillFeedback, GridFillRequest, GridFillResult } from "../auto-fill-contracts";
import { createBrowserGridClipboardPort } from "../gridClipboardPort";
import type { SheetGridActions } from "../sheet-grid-actions";
import {
  useGridClipboard,
  type GridClipboardFeedback,
  type GridPastePayload,
  type GridPasteResult,
} from "../useGridClipboard";
import { useSheetAutoFill } from "./useSheetAutoFill";

export const CLIPBOARD_MESSAGE_KEYS: Record<GridClipboardFeedback, MessageKey> = {
  unavailable: "clipboard.unavailable",
  axisCopyUnsupported: "clipboard.axisCopyUnsupported",
  readyToMove: "clipboard.readyToMove",
  copied: "clipboard.copied",
  axisPasteUnsupported: "clipboard.axisPasteUnsupported",
  missingText: "clipboard.missingText",
  rangeMismatch: "clipboard.rangeMismatch",
  moved: "clipboard.moved",
  pasted: "clipboard.pasted",
  valuesPasted: "clipboard.valuesPasted",
  formatsPasted: "clipboard.formatsPasted",
  formatsUnavailable: "clipboard.formatsUnavailable",
  filteredCutUnsupported: "clipboard.filteredCutUnsupported",
  mergedRangeUnsupported: "clipboard.mergedRangeUnsupported",
  noVisibleCells: "clipboard.noVisibleCells",
  rangeTooLarge: "clipboard.rangeTooLarge",
  pasteRejected: "clipboard.pasteRejected",
  documentChanged: "clipboard.documentChanged",
};

export type SheetGridFillAndWheelProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly workbook?: Workbook;
  readonly workbookRevision?: number;
  readonly pictureOwnerGeneration?: number;
  readonly captureClipboardCopy?: () => () => void;
  readonly applyPaste?: (payload: GridPastePayload) => GridPasteResult;
  readonly applyFloatingImageMove?: (images: readonly FloatingImage[]) => boolean;
  readonly applyPictureCollectionChange?: (images: readonly FloatingImage[]) => boolean;
  readonly applyFill?: (request: GridFillRequest) => GridFillResult;
  readonly applyFillMode?: (plan: CellFillPlan, mode: CellFillMode) => GridFillResult;
  readonly applyFillTrend?: (plan: CellFillPlan, trend: "linear" | "growth") => GridFillResult;
  readonly applyFillFlash?: (plan: CellFillPlan) => GridFillResult;
  readonly cancelFillContext?: () => void;
};

export type UseSheetGridFillAndWheelOptions = {
  props: SheetGridFillAndWheelProps;
  selection: Ref<CellSelection>;
  selectedRange: ComputedRef<CellRange>;
  isMultiRange: ComputedRef<boolean>;
  selectedImageId: Ref<string | null>;
  selectedImageIds: Ref<string[]>;
  layout: ComputedRef<SheetViewportLayout>;
  headerSize: ComputedRef<Size>;
  rootRef: Ref<HTMLElement | null>;
  scrollerRef: Ref<HTMLDivElement | null>;
  viewportSize: Size;
  scrollPosition: Point;
  scale: ComputedRef<number>;
  contentExtent: ComputedRef<{ rowCount: number; columnCount: number }>;
  sheetEvaluator: ComputedRef<SheetEvaluator>;
  getHiddenRowIntervals: () => readonly HiddenRowInterval[];
  getPictureFrameContext: () => PictureFrameLayoutContext | undefined;
  getCellAtClientPoint: (x: number, y: number) => CellAddress | null;
  getIsEditing: () => boolean;
  getIsComposing: () => boolean;
  getCanFill: () => boolean;
  isSplitActive: () => boolean;
  scrollSplitPaneByPoint: (
    point: Point,
    deltaX: number,
    deltaY: number,
    contentSize: Size,
    viewportSize: Size,
  ) => void;
  onWheel: (event: WheelEvent) => void;
  ensureGridExtentContains: (address: CellAddress) => void;
  ensureGridExtentCoversViewport: () => void;
  setSelection: (nextSelection: CellSelection, visibleAddress?: CellAddress) => void;
  emitViewState: () => void;
  focusEditor: () => void;
  onBeforeFillStart: () => void;
  onClipboardFeedback: (feedback: GridClipboardFeedback) => void;
  onClipboardCopy: () => void;
  onImageFeedback: (key: MessageKey) => void;
  onFillFeedback: (feedback: GridFillFeedback) => void;
  onEndFill: () => void;
};

/**
 * Owns grid & picture clipboard sessions, Paste Special dialog actions, autofill
 * / right-drag fill context handlers, and split-aware wheel scrolling for SheetGrid.
 */
export function useSheetGridFillAndWheel(options: UseSheetGridFillAndWheelOptions) {
  const { props } = options;
  const { locale, t } = useAppI18n();
  const browserClipboard = createBrowserGridClipboardPort();

  const {
    canPasteFormats,
    clipboardMode,
    clipboardRange,
    cutDisabledReason,
    pasteSpecialDialogOpen,
    getPasteSpecialContext,
    requestPasteSpecialDialog,
    closePasteSpecialDialog,
    clearPendingClipboard,
    copySelection,
    cutSelection,
    onCopy,
    onCut,
    onPaste,
    pasteSelection,
    pasteSpecial,
    pasteCapturedText,
    pasteFormatsSelection,
    pasteValuesSelection,
  } = useGridClipboard({
    clipboardPort: browserClipboard,
    onReadTransfer: (transfer) => {
      floatingClipboard.observeTransfer(transfer);
      ownedClipboard.observeTransfer(transfer, ownedClipboard.getIdentity());
    },
    capturePreparedSelection: () => props.captureClipboardCopy?.(),
    onPreparedSelection: () => {
      floatingClipboard.clear();
      ownedClipboard.clear();
    },
    onPasteTransfer: (transfer, target, kind) => {
      const identity = ownedClipboard.getIdentity();
      if (!identity || transfer.localToken !== identity.token) return false;
      if (kind !== "all") {
        options.onImageFeedback("clipboard.pasteRejected");
        return true;
      }
      return ownedClipboard.paste(target.active, transfer);
    },
    onPasteImage: (transfer, targetSelection) => {
      floatingClipboard.observeTransfer(transfer);
      const address = targetSelection.active;
      const mode = getCellContent(props.sheet, address)?.kind === "image" ? "cell" : "floating";
      if (transfer.floatingImage)
        floatingClipboard.paste(
          transfer.floatingImage,
          mode,
          address,
          transfer.floatingImages,
          transfer.localToken,
        );
      else if (transfer.imageFile)
        props.actions.pictures.pasteImageFile(transfer.imageFile, mode, address);
    },
    onReadUnavailable: (targetSelection) =>
      ownedClipboard.paste(targetSelection.active) ||
      floatingClipboard.pastePending(targetSelection.active),
    getSheet: () => props.sheet,
    getWorkbook: () => props.workbook,
    resolveSheetName: (sheetId) => props.workbook?.sheets.get(sheetId)?.name,
    getEvaluator: () => options.sheetEvaluator.value,
    getHiddenRowIntervals: options.getHiddenRowIntervals,
    getSelection: () => options.selection.value,
    getRevision: () => props.workbookRevision ?? 0,
    isEditing: options.getIsEditing,
    isComposing: options.getIsComposing,
    onPaste: (payload) => {
      const result = props.applyPaste?.(payload) ?? {
        ok: false,
        reason: "pasteRejected" as const,
      };
      if (!result.ok) return result;
      options.ensureGridExtentContains(payload.plan.range.end);
      options.setSelection(
        {
          active: { ...payload.plan.anchor },
          anchor: { ...payload.plan.range.start },
          focus: { ...payload.plan.range.end },
          mode: "cells",
        },
        payload.plan.range.end,
      );
      return result;
    },
    onFeedback: options.onClipboardFeedback,
  });

  const floatingClipboard = useFloatingImageClipboard({
    getSelectedImages: () => {
      const selectedIds = options.selectedImageIds.value;
      if (!selectedIds.length) return undefined;
      const members = props.sheet.floatingImages.filter((image) => selectedIds.includes(image.id));
      if (members.length !== selectedIds.length) return null;
      return captureFloatingImageGroup(members, options.layout.value);
    },
    onPasteMany: props.actions.pictures.pasteFloatingImages,
    onMoveMany: (images) => props.applyFloatingImageMove?.(images) === true,
    getSheet: () => props.sheet,
    getRevision: () => props.workbookRevision ?? 0,
    clipboardPort: browserClipboard,
    onCopy: () => {
      options.onClipboardCopy();
      clearPendingClipboard();
      ownedClipboard.clear();
    },
    onFeedback: options.onImageFeedback,
    onPaste: props.actions.pictures.pasteFloatingImage,
    onMove: (image) => props.applyFloatingImageMove?.([image]) === true,
  });

  const ownedClipboard = useOwnedPictureClipboard({
    getSheet: () => props.sheet,
    getRevision: () => props.workbookRevision ?? 0,
    getOwnerGeneration: () => props.pictureOwnerGeneration ?? 0,
    getFrameContext: options.getPictureFrameContext,
    clipboardPort: browserClipboard,
    execute: (roots) => props.applyPictureCollectionChange?.(roots) === true,
    onCopy: () => {
      options.onClipboardCopy();
      clearPendingClipboard();
      floatingClipboard.clear();
    },
    onFeedback: options.onImageFeedback,
  });

  watch(
    () => props.sheet,
    () => {
      floatingClipboard.clearCut();
      ownedClipboard.clearCut();
    },
    { flush: "sync" },
  );

  const clipboardRangeRects = computed(() =>
    clipboardRange.value ? options.layout.value.getRangeFragments(clipboardRange.value) : [],
  );

  const cutDisabledReasonText = computed(() =>
    cutDisabledReason.value ? t(CLIPBOARD_MESSAGE_KEYS[cutDisabledReason.value]) : undefined,
  );

  const {
    state: fillSession,
    pendingContextFill,
    handlePoint: fillHandlePoint,
    handleStyle: fillHandleStyle,
    optionsPosition: fillOptionsPosition,
    previewRects: fillPreviewRects,
    previewLabel: fillPreviewLabel,
    start: startFillDrag,
    doubleClick: doubleClickFill,
    clearContextFill,
    completeContextFill,
    selectMode: selectFillMode,
    fillSelection,
  } = useSheetAutoFill({
    getSheet: () => props.sheet,
    getWorkbook: () => props.workbook,
    getLocale: () => locale.value,
    getEvaluator: () => options.sheetEvaluator.value,
    getRevision: () => props.workbookRevision ?? 0,
    getRange: () => options.selectedRange.value,
    getCanFill: () =>
      Boolean(props.applyFill) &&
      options.getCanFill() &&
      !options.selectedImageId.value &&
      !options.isMultiRange.value &&
      getSelectionMode(options.selection.value) === "cells",
    getLayout: () => options.layout.value,
    getHeaderSize: () => options.headerSize.value,
    getRoot: () => options.rootRef.value,
    getScroller: () => options.scrollerRef.value,
    getViewportSize: () => options.viewportSize,
    getScale: () => options.scale.value,
    getFrozenOffset: () => ({
      x: options.layout.value.frozenSize.width,
      y: options.layout.value.frozenSize.height,
    }),
    getContentRowCount: () => options.contentExtent.value.rowCount,
    getCellAtClientPoint: options.getCellAtClientPoint,
    apply: (request) => props.applyFill?.(request) ?? { ok: false, reason: "failed" },
    onBeforeStart: options.onBeforeFillStart,
    onResult: (range, _source, visibleAddress) => {
      clearPendingClipboard();
      options.ensureGridExtentContains(range.end);
      options.setSelection(
        {
          active: options.selection.value.active,
          anchor: range.start,
          focus: range.end,
          mode: "cells",
        },
        visibleAddress,
      );
    },
    onFeedback: options.onFillFeedback,
    onEndSession: options.onEndFill,
    onEnsureGridExtentContains: options.ensureGridExtentContains,
    onEnsureGridExtentCoversViewport: options.ensureGridExtentCoversViewport,
    onScrollPositionChange: (position) => {
      options.scrollPosition.x = position.x;
      options.scrollPosition.y = position.y;
      options.emitViewState();
    },
    focusGrid: options.focusEditor,
  });

  function clearClipboard(): void {
    floatingClipboard.clear();
    ownedClipboard.clear();
    clearPendingClipboard();
  }

  function handlePasteSpecialConfirm(specialOptions: GridPasteSpecialOptions): void {
    closePasteSpecialDialog();
    void pasteSpecial(specialOptions);
    options.focusEditor();
  }

  function handlePasteSpecialCancel(): void {
    closePasteSpecialDialog();
    options.focusEditor();
  }

  function handleFillDragContextMode(mode: CellFillMode): void {
    const pending = pendingContextFill.value;
    if (!pending) return;
    const result = props.applyFillMode?.(pending.plan, mode) ?? {
      ok: false,
      reason: "failed" as const,
    };
    completeContextFill(pending, result);
  }

  function handleFillDragContextTrend(trend: "linear" | "growth"): void {
    const pending = pendingContextFill.value;
    if (!pending) return;
    const result = props.applyFillTrend?.(pending.plan, trend) ?? {
      ok: false,
      reason: "failed" as const,
    };
    completeContextFill(pending, result);
  }

  function handleFillDragContextFlashFill(): void {
    const pending = pendingContextFill.value;
    if (!pending) return;
    const result = props.applyFillFlash?.(pending.plan) ?? {
      ok: false,
      reason: "failed" as const,
    };
    completeContextFill(pending, result);
  }

  function handleFillDragContextClose(restoreFocus: boolean): void {
    clearContextFill();
    props.cancelFillContext?.();
    if (restoreFocus) options.focusEditor();
  }

  function onGridWheel(event: WheelEvent): void {
    const scroller = options.scrollerRef.value;
    if (options.isSplitActive() && !event.ctrlKey && !event.metaKey && scroller) {
      const horizontalDelta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      const verticalDelta = event.shiftKey ? 0 : event.deltaY;
      if (!horizontalDelta && !verticalDelta) return;
      event.preventDefault();
      const currentScale = options.scale.value;
      const horizontalUnit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? options.viewportSize.width
            : 1 / currentScale;
      const verticalUnit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? options.viewportSize.height
            : 1 / currentScale;
      const point = clientPointToElementSurface(
        { x: event.clientX, y: event.clientY },
        scroller,
        currentScale,
      );
      options.scrollSplitPaneByPoint(
        {
          x: Math.min(Math.max(point.x, 0), Math.max(0, options.viewportSize.width - 1)),
          y: Math.min(Math.max(point.y, 0), Math.max(0, options.viewportSize.height - 1)),
        },
        horizontalDelta * horizontalUnit,
        verticalDelta * verticalUnit,
        options.layout.value.getTotalSize(),
        options.viewportSize,
      );
      return;
    }
    options.onWheel(event);
  }

  return {
    browserClipboard,
    floatingClipboard,
    ownedClipboard,
    canPasteFormats,
    clipboardMode,
    clipboardRange,
    cutDisabledReason,
    cutDisabledReasonText,
    pasteSpecialDialogOpen,
    getPasteSpecialContext,
    requestPasteSpecialDialog,
    clearPendingClipboard,
    copySelection,
    cutSelection,
    onCopy,
    onCut,
    onPaste,
    pasteSelection,
    pasteCapturedText,
    pasteFormatsSelection,
    pasteValuesSelection,
    clipboardRangeRects,
    fillSession,
    pendingContextFill,
    fillHandlePoint,
    fillHandleStyle,
    fillOptionsPosition,
    fillPreviewRects,
    fillPreviewLabel,
    startFillDrag,
    doubleClickFill,
    selectFillMode,
    fillSelection,
    clearClipboard,
    handlePasteSpecialConfirm,
    handlePasteSpecialCancel,
    handleFillDragContextMode,
    handleFillDragContextTrend,
    handleFillDragContextFlashFill,
    handleFillDragContextClose,
    onGridWheel,
  };
}
