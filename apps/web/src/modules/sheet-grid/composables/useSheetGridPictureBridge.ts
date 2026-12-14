import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";
import { isPictureGroup, type PictureGroupPath } from "@sheetcraft/core/picture-group";
import { arePictureObjectsEqual } from "@sheetcraft/core/picture-object";
import type { FloatingImage, Sheet } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import {
  createPictureViewMetrics,
  type PictureFrameLayoutContext,
} from "@sheetcraft/sheet-engine/picture-frame-layout";
import type { CellSelection } from "@sheetcraft/sheet-engine/selection";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type { GridClipboardPort } from "../../../shared/clipboard/grid-clipboard";
import type { MessageKey } from "../../../shared/i18n";
import type { GridClipboardFeedback } from "../useGridClipboard";
import { getDrawingThemeEffects } from "../../sheet-images/drawing-theme-effects";
import {
  createFloatingImageCanvasCache,
  paintFloatingImages,
  type FloatingImagePaintState,
} from "../../sheet-images/floating-image-painter";
import { resolveOwnedPictureNode } from "../../sheet-images/picture-group-interaction";
import type { useFloatingImageClipboard } from "../../sheet-images/useFloatingImageClipboard";
import type { useOwnedPictureClipboard } from "../../sheet-images/useOwnedPictureClipboard";
import type { ShapeCreationRequest } from "../../sheet-drawings/useShapeCreation";
import type SheetGridObjectsOverlay from "../components/SheetGridObjectsOverlay.vue";
import type { SheetGridActions } from "../sheet-grid-actions";
import type { SheetRenderEnvironment } from "../rendering/useSheetRenderEnvironment";
import { useSheetGridPictureClipboard } from "../useSheetGridPictureClipboard";
import { useSheetGridPictureSelection } from "../useSheetGridPictureSelection";
import { useSheetGridImagePreview } from "./useSheetGridImagePreview";
import { useSheetGridPictureEditing } from "./useSheetGridPictureEditing";

type ObjectsOverlayInstance = InstanceType<typeof SheetGridObjectsOverlay>;
type FloatingImageClipboard = ReturnType<typeof useFloatingImageClipboard>;
type OwnedPictureClipboard = ReturnType<typeof useOwnedPictureClipboard>;

export type SheetGridPictureBridgeProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly theme?: WorkbookTheme;
  readonly workbookRevision?: number;
  readonly pictureOwnerGeneration?: number;
  readonly viewMode: SheetViewMode;
  readonly readOnly: boolean;
  readonly pictureSourceBusy?: boolean;
  readonly imageAssetUrls?: ReadonlyMap<string, string>;
  readonly loadingImageAssetIds?: ReadonlySet<string>;
  readonly shapeCreationRequest?: ShapeCreationRequest;
  readonly applyPictureCollectionChange?: (images: readonly FloatingImage[]) => boolean;
  readonly applyOwnedPictureDelete?: (paths: readonly PictureGroupPath[], owner: Sheet) => boolean;
  readonly applyPictureUngroup?: (ids: readonly string[], owner: Sheet) => boolean;
  readonly applyPictureToCell?: (id: string, path?: PictureGroupPath) => boolean;
};

export type UseSheetGridPictureBridgeOptions = {
  props: SheetGridPictureBridgeProps;
  rootRef: Ref<HTMLElement | null>;
  objectsOverlayRef: Ref<ObjectsOverlayInstance | undefined>;
  invalidateSurface: () => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
  environment: ComputedRef<SheetRenderEnvironment>;
  selectedImageId: Ref<string | null>;
  selectedImageIds: Ref<string[]>;
  selectedOwnedPicturePath: Ref<PictureGroupPath | null>;
  selectedShapeDrawingId: Ref<string | null>;
  pictureSelectionReadOnly: ComputedRef<boolean>;
  pictureLayerReadOnly: ComputedRef<boolean>;
  layout: ComputedRef<SheetViewportLayout>;
  baseGeometry: ComputedRef<Parameters<typeof createPictureViewMetrics>[1]>;
  baseRows: ComputedRef<Parameters<typeof createPictureViewMetrics>[2]>;
  effectiveRowHeights: ComputedRef<Map<number, number>>;
  scale: ComputedRef<number>;
  headerSize: ComputedRef<{ width: number; height: number }>;
  getActiveCell: () => { row: number; column: number };
  setActiveCell: (address: { row: number; column: number }) => void;
  isEditing: () => boolean;
  isComposing: () => boolean;
  getEditingValue: () => string;
  finishEdit: (destination?: CellSelection, restoreFocus?: boolean) => boolean;
  flushPendingEdit: () => boolean;
  focusEditor: () => void;
  focusTextareaElement: () => void;
  onEditorInput: (value: string) => void;
  stopDragSelection: () => void;
  clearContextMenus: () => void;
  browserClipboard: GridClipboardPort;
  floatingClipboard: FloatingImageClipboard;
  ownedClipboard: OwnedPictureClipboard;
  clearPendingClipboard: () => void;
  pasteSelection: () => Promise<unknown>;
  pasteCapturedText: (text: string) => void;
  onSelectedOwnedPicturePathChange: (path: PictureGroupPath | null, owner: Sheet) => void;
  onSelectedFloatingImageChange: (id: string | null, ids: string[]) => void;
  onSelectedDrawingChange: (id: string | null) => void;
  onConvertFloatingImageToCell: (id: string) => void;
  onImageFeedback: (key: MessageKey) => void;
  onClipboardFeedback: (feedback: Extract<GridClipboardFeedback, "documentChanged">) => void;
};

/**
 * Owns SheetGrid floating/owned picture state, image preview & crop sessions,
 * canvas image painting caches, picture selection/clipboard, and drawing focus watches.
 */
export function useSheetGridPictureBridge(options: UseSheetGridPictureBridgeOptions) {
  const {
    props,
    selectedImageId,
    selectedImageIds,
    selectedOwnedPicturePath,
    selectedShapeDrawingId,
    objectsOverlayRef,
  } = options;

  watch(selectedOwnedPicturePath, (path) =>
    options.onSelectedOwnedPicturePathChange(path ? [...path] : null, props.sheet),
  );
  watch(selectedImageId, (id) => {
    if (!id) {
      selectedImageIds.value = [];
      selectedOwnedPicturePath.value = null;
    }
  });
  let lastEmittedImageId: string | null = null;
  let lastEmittedImageIds: string[] = [];
  watch([selectedImageId, selectedImageIds], ([id, ids]) => {
    if (
      id === lastEmittedImageId &&
      ids.length === lastEmittedImageIds.length &&
      ids.every((entry, index) => entry === lastEmittedImageIds[index])
    ) {
      return;
    }
    lastEmittedImageId = id;
    lastEmittedImageIds = [...ids];
    options.onSelectedFloatingImageChange(id, [...ids]);
  });

  watch(selectedShapeDrawingId, (id) => options.onSelectedDrawingChange(id), { flush: "sync" });
  watch(
    () => props.sheet,
    () => {
      // Drawing IDs are sheet-local; a same-ID drawing on another sheet is a new owner.
      selectedShapeDrawingId.value = null;
    },
    { flush: "sync" },
  );
  watch(
    () => props.shapeCreationRequest,
    (next, previous) => {
      const focused = document.activeElement;
      if (
        !previous ||
        next ||
        !(focused instanceof Element) ||
        !focused.closest("[data-shape-creation-layer]")
      )
        return;
      void nextTick(() => {
        if (
          !props.shapeCreationRequest &&
          (document.activeElement === document.body || document.activeElement === focused)
        )
          options.focusTextareaElement();
      });
    },
  );

  const emptyImageUrls: ReadonlyMap<string, string> = new Map();
  const resolvedImageUrls = computed(() => props.imageAssetUrls ?? emptyImageUrls);
  const shapeDrawingLayerRef = computed(() => objectsOverlayRef.value?.shapeDrawingLayerRef);
  const imageLayerRef = computed(() => objectsOverlayRef.value?.imageLayerRef);
  const ownedImageLayerRef = computed(() => objectsOverlayRef.value?.ownedImageLayerRef);
  const cropOverlayRef = computed({
    get: () => objectsOverlayRef.value?.cropOverlayRef,
    set: () => undefined,
  });
  const cropToolbarRef = computed({
    get: () => objectsOverlayRef.value?.cropToolbarRef,
    set: () => undefined,
  });

  const imagePaintStates = shallowRef<{
    standalone?: FloatingImagePaintState;
    owned?: FloatingImagePaintState;
  }>({});
  const imagePaintRevision = ref(0);
  function acceptPicturePaintState(
    layer: "standalone" | "owned",
    state: FloatingImagePaintState,
  ): void {
    imagePaintStates.value = { ...imagePaintStates.value, [layer]: state };
    imagePaintRevision.value++;
  }

  const standalonePictures = computed(() => {
    void props.workbookRevision;
    return props.sheet.floatingImages.filter((image) => !isPictureGroup(image));
  });
  const floatingImageCache = createFloatingImageCanvasCache(() => options.invalidateSurface());
  const drawingThemeEffects = computed(() => getDrawingThemeEffects(props.theme));
  const pictureViewMetrics = computed(() =>
    createPictureViewMetrics(props.sheet, options.baseGeometry.value, options.baseRows.value, {
      effectiveRowHeights: options.effectiveRowHeights.value,
    }),
  );
  const pictureFrameContext = computed<PictureFrameLayoutContext | undefined>(() => {
    // Paper gaps require a distinct projection; never feed them into continuous metrics.
    if (props.viewMode === "page-layout") return undefined;
    return {
      layout: options.layout.value,
      metrics: pictureViewMetrics.value,
    };
  });

  const {
    imagePreview,
    previewUrl,
    openImagePreview,
    openFloatingImagePreview,
    canPreviewPicture,
    previewSelectedPicture,
    imagePreviewClose,
  } = useSheetGridImagePreview({
    getSheet: () => props.sheet,
    getPictureOwnerGeneration: () => props.pictureOwnerGeneration,
    getWorkbookRevision: () => props.workbookRevision,
    getImageAssetUrls: () => props.imageAssetUrls,
    selectedImageId,
    selectedImageIds,
    selectedOwnedPicturePath,
    isPictureCropActive: () => pictureCrop.active.value,
    getPictureFrameContext: () => pictureFrameContext.value,
    focusEditor: options.focusEditor,
    onImageFeedback: (key) => options.onImageFeedback(key),
  });

  const {
    pictureCrop,
    stopCropPointer,
    finishPictureCrop,
    startPictureCrop,
    openCropContextMenu,
    startPictureCropGesture,
    startPictureShapeAdjustment,
    nudgePictureShapeAdjustment,
    pictureAdjustmentView,
    onPictureCropKeydown,
    cropControls,
    cropToolbarAnchor,
    pictureTransparentColor,
  } = useSheetGridPictureEditing({
    getSheet: () => props.sheet,
    getTheme: () => props.theme,
    getGeneration: () => props.pictureOwnerGeneration ?? 0,
    getRevision: () => props.workbookRevision ?? 0,
    isPictureSourceBusy: () => Boolean(props.pictureSourceBusy),
    pictureFrameContext,
    selectedImageIds,
    selectedOwnedPicturePath,
    pictureSelectionReadOnly: options.pictureSelectionReadOnly,
    drawingThemeEffects,
    layout: options.layout,
    scale: options.scale,
    headerSize: options.headerSize,
    rootRef: options.rootRef,
    cropOverlayRef,
    cropToolbarRef,
    resolvedImageUrls,
    floatingImageCache,
    getImageLayer: () => imageLayerRef.value,
    getOwnedImageLayer: () => ownedImageLayerRef.value,
    applyPictureCollectionChange: (roots) => props.applyPictureCollectionChange?.(roots) === true,
    flushPendingEdit: options.flushPendingEdit,
    focusEditor: options.focusEditor,
    onImageFeedback: options.onImageFeedback,
  });

  watch(
    [
      () => props.sheet,
      () => props.sheet.floatingImages,
      pictureViewMetrics,
      () => props.viewMode,
      () => props.workbookRevision,
    ],
    () => {
      imagePaintStates.value = {};
      imagePaintRevision.value++;
    },
    { flush: "sync" },
  );

  const imagePaintState = computed<FloatingImagePaintState>(() => {
    const states = imagePaintStates.value;
    const cropPreview = pictureCrop.previewRoots.value;
    if (cropPreview)
      return {
        images: cropPreview,
        revision: imagePaintRevision.value,
        effects: drawingThemeEffects.value,
      };
    const originals = props.sheet.floatingImages;
    const usable = (state: FloatingImagePaintState | undefined) =>
      state &&
      state.images.length === originals.length &&
      state.images.every((image, index) => image.id === originals[index]?.id)
        ? state
        : undefined;
    const owned = usable(states.owned);
    const standalone = usable(states.standalone);
    return {
      images: originals.map((original, index) => {
        const ownedPreview = owned?.images[index];
        if (ownedPreview && !arePictureObjectsEqual(ownedPreview, original)) return ownedPreview;
        const standalonePreview = standalone?.images[index];
        return standalonePreview && !arePictureObjectsEqual(standalonePreview, original)
          ? standalonePreview
          : original;
      }),
      revision: imagePaintRevision.value,
      effects: drawingThemeEffects.value,
    };
  });

  const paintSurfaceImages = computed(() => {
    if (!props.sheet.floatingImages.length && !pictureCrop.previewRoots.value) {
      return undefined;
    }
    const state = imagePaintState.value;
    const currentLayout = options.layout.value;
    const frameContext = pictureFrameContext.value;
    const assetUrls = resolvedImageUrls.value;
    const imageTheme = props.theme;
    const loadingAssetIds = props.loadingImageAssetIds;
    const palette = options.environment.value;
    const loadingLabel = options.t("image.loading");
    const unavailableLabel = options.t("image.assetUnavailable");
    return (context: CanvasRenderingContext2D) =>
      paintFloatingImages(context, {
        state,
        layout: currentLayout,
        frameContext,
        assetUrls,
        loadingAssetIds,
        theme: imageTheme,
        cache: floatingImageCache,
        palette: {
          placeholderBackground: palette.cells.background,
          placeholderStripe: palette.headers.background,
          placeholderBorder: palette.headers.border,
          placeholderText: palette.cells.mutedText,
        },
        loadingLabel,
        unavailableLabel,
      });
  });

  onBeforeUnmount(() => floatingImageCache.dispose());

  const {
    expandFloatingImageSelection,
    selectFloatingImage,
    selectOwnedPicturePath,
    deleteOwnedPicture,
    ungroupOwnedPicture,
    formatOwnedPicture,
    requestPictureSourceAction,
    requestOwnedPictureCopy,
    requestOwnedPicturePaste,
    requiresOwnedClipboard,
    currentOwnedClipboardPaths,
    deleteSelectedFloatingImage,
    convertSelectedFloatingImageToCell,
  } = useSheetGridPictureSelection({
    getSheet: () => props.sheet,
    getPictureFrameContext: () => pictureFrameContext.value,
    selectedImageId,
    selectedImageIds,
    selectedOwnedPicturePath,
    getActiveCell: options.getActiveCell,
    setActiveCell: options.setActiveCell,
    isEditing: options.isEditing,
    isComposing: options.isComposing,
    isReadOnly: () => props.readOnly,
    isPictureSourceBusy: () => Boolean(props.pictureSourceBusy),
    isPictureSelectionReadOnly: () => options.pictureSelectionReadOnly.value,
    isPictureLayerReadOnly: () => options.pictureLayerReadOnly.value,
    isPictureCropActive: () => pictureCrop.active.value,
    finishPictureCrop,
    finishEdit: options.finishEdit,
    stopDragSelection: options.stopDragSelection,
    clearContextMenus: options.clearContextMenus,
    focusEditor: options.focusEditor,
    floatingClipboard: options.floatingClipboard,
    ownedClipboard: options.ownedClipboard,
    pasteSelection: options.pasteSelection,
    applyOwnedPictureDelete: () => props.applyOwnedPictureDelete,
    applyPictureUngroup: () => props.applyPictureUngroup,
    applyPictureToCell: () => props.applyPictureToCell,
    onDeleteFloatingImages: props.actions.pictures.deleteFloatingImages,
    onDeleteFloatingImage: props.actions.pictures.deleteFloatingImage,
    onConvertFloatingImageToCell: options.onConvertFloatingImageToCell,
    onFormatOwnedPicture: props.actions.pictures.formatOwnedPicture,
    onPictureSourceAction: props.actions.pictures.pictureSourceAction,
    onImageFeedback: options.onImageFeedback,
  });

  const {
    onImageCopy,
    onImageCut,
    requestFloatingImageCopy,
    requestFloatingImagePaste,
    onImagePaste,
  } = useSheetGridPictureClipboard({
    getSheet: () => props.sheet,
    getWorkbookRevision: () => props.workbookRevision,
    getPictureOwnerGeneration: () => props.pictureOwnerGeneration,
    getPictureFrameContext: () => pictureFrameContext.value,
    getActiveCell: options.getActiveCell,
    getSelectedImageId: () => selectedImageId.value,
    isEditing: options.isEditing,
    isComposing: options.isComposing,
    getEditingValue: options.getEditingValue,
    isPictureCropActive: () => pictureCrop.active.value,
    finishPictureCrop,
    isPictureSelectionReadOnly: () => options.pictureSelectionReadOnly.value,
    isPictureLayerReadOnly: () => options.pictureLayerReadOnly.value,
    requiresOwnedClipboard,
    currentOwnedClipboardPaths,
    browserClipboard: options.browserClipboard,
    floatingClipboard: options.floatingClipboard,
    ownedClipboard: options.ownedClipboard,
    clearPendingClipboard: options.clearPendingClipboard,
    setActiveCell: options.setActiveCell,
    pasteSelection: options.pasteSelection,
    pasteCapturedText: options.pasteCapturedText,
    finishEdit: options.finishEdit,
    onEditorInput: options.onEditorInput,
    focusEditor: options.focusEditor,
    onPasteImageFile: props.actions.pictures.pasteImageFile,
    onImageFeedback: options.onImageFeedback,
    onClipboardFeedback: options.onClipboardFeedback,
  });

  watch(
    [
      () => props.sheet,
      () => props.sheet.floatingImages,
      pictureViewMetrics,
      () => props.viewMode,
      () => props.workbookRevision,
    ],
    ([sheet], [previousSheet]) => {
      if (sheet !== previousSheet) {
        selectedImageIds.value = [];
        selectedImageId.value = null;
        selectedOwnedPicturePath.value = null;
        return;
      }
      const path = selectedOwnedPicturePath.value;
      if (path) {
        try {
          const context = pictureFrameContext.value;
          if (!context || !resolveOwnedPictureNode(sheet.floatingImages, path, context)?.visible)
            selectedOwnedPicturePath.value = null;
        } catch {
          selectedOwnedPicturePath.value = null;
        }
      }
      selectedImageIds.value = expandFloatingImageSelection(selectedImageIds.value);
      if (!sheet.floatingImages.some((image) => image.id === selectedImageId.value))
        selectedImageId.value = null;
    },
    { flush: "sync" },
  );

  return {
    resolvedImageUrls,
    shapeDrawingLayerRef,
    imageLayerRef,
    ownedImageLayerRef,
    acceptPicturePaintState,
    standalonePictures,
    drawingThemeEffects,
    pictureViewMetrics,
    pictureFrameContext,
    imagePreview,
    previewUrl,
    openImagePreview,
    openFloatingImagePreview,
    canPreviewPicture,
    previewSelectedPicture,
    imagePreviewClose,
    pictureCrop,
    stopCropPointer,
    finishPictureCrop,
    startPictureCrop,
    openCropContextMenu,
    startPictureCropGesture,
    startPictureShapeAdjustment,
    nudgePictureShapeAdjustment,
    pictureAdjustmentView,
    onPictureCropKeydown,
    cropControls,
    cropToolbarAnchor,
    pictureTransparentColor,
    paintSurfaceImages,
    expandFloatingImageSelection,
    selectFloatingImage,
    selectOwnedPicturePath,
    deleteOwnedPicture,
    ungroupOwnedPicture,
    formatOwnedPicture,
    requestPictureSourceAction,
    requestOwnedPictureCopy,
    requestOwnedPicturePaste,
    requiresOwnedClipboard,
    deleteSelectedFloatingImage,
    convertSelectedFloatingImageToCell,
    onImageCopy,
    onImageCut,
    requestFloatingImageCopy,
    requestFloatingImagePaste,
    onImagePaste,
  };
}
