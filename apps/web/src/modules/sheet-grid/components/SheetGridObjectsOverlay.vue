<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from "vue";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import type { GroupedPicture, PictureGroupPath } from "@sheetcraft/core/picture-group";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import type { ResolvedPictureFrame } from "@sheetcraft/core/picture-frame";
import type {
  FramedFloatingImage,
  PictureObject,
  StandalonePictureObject,
} from "@sheetcraft/core/picture-object";
import type { ShapePresetParameters } from "@sheetcraft/core/shape-presets";
import type { ShapeGroupPath } from "@sheetcraft/core/shape-group";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { FloatingImage, Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { FloatingImageResizeDirection } from "@sheetcraft/sheet-engine/floating-image-layout";
import type { Point } from "@sheetcraft/sheet-engine/geometry";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import type { PictureFrameLayoutContext } from "@sheetcraft/sheet-engine/picture-frame-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import type { MessageKey } from "../../../shared/i18n";
import type { SheetGridActions } from "../sheet-grid-actions";
import type { ChartElementSelection } from "../../charts/chart-format-selection";
import type { ChartLayoutPreview } from "../../charts/chart-layout-preview";
import type SheetDrawingLayerType from "../../sheet-drawings/components/SheetDrawingLayer.vue";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
} from "../../sheet-drawings/equation/useEquationEditSession";
import type { ShapeCanvasTextEditRequest } from "../../sheet-drawings/shape-canvas-text-edit-contract";
import type { TextBoxReferenceResolver } from "../../sheet-drawings/textbox-reference-display";
import type {
  ShapeCreationDraft,
  ShapeCreationRequest,
} from "../../sheet-drawings/useShapeCreation";
import type {
  ShapeTextEditCallbacks,
  ShapeTextEditSnapshot,
} from "../../sheet-drawings/useShapeTextEditSession";
import type SheetFloatingImageLayerType from "../../sheet-images/components/SheetFloatingImageLayer.vue";
import type SheetOwnedPictureGroupLayerType from "../../sheet-images/components/SheetOwnedPictureGroupLayer.vue";
import type SheetPictureCropOverlayType from "../../sheet-images/components/SheetPictureCropOverlay.vue";
import type PictureCropToolbarType from "../../sheet-images/components/PictureCropToolbar.vue";
import type { DrawingThemeEffects } from "../../sheet-images/drawing-theme-effects";
import type { FloatingImagePaintState } from "../../sheet-images/floating-image-painter";
import type { PictureContextSourceAction } from "../../sheet-images/picture-context-source-action";
import type { PictureAlignmentReference } from "../../sheet-images/usePictureTools";

import SheetDrawingLayer from "../../sheet-drawings/components/SheetDrawingLayer.vue";
const SheetFreeShapeCreationLayer = defineAsyncComponent(
  () => import("../../sheet-drawings/components/SheetFreeShapeCreationLayer.vue"),
);
const SheetShapeCreationLayer = defineAsyncComponent(
  () => import("../../sheet-drawings/components/SheetShapeCreationLayer.vue"),
);
import SheetFloatingImageLayer from "../../sheet-images/components/SheetFloatingImageLayer.vue";
import SheetOwnedPictureGroupLayer from "../../sheet-images/components/SheetOwnedPictureGroupLayer.vue";
const PictureColorPickLayer = defineAsyncComponent(
  () => import("../../sheet-images/components/PictureColorPickLayer.vue"),
);
const SheetPictureAdjustmentHandles = defineAsyncComponent(
  () => import("../../sheet-images/components/SheetPictureAdjustmentHandles.vue"),
);
const SheetPictureCropOverlay = defineAsyncComponent(
  () => import("../../sheet-images/components/SheetPictureCropOverlay.vue"),
);
const PictureCropToolbar = defineAsyncComponent(
  () => import("../../sheet-images/components/PictureCropToolbar.vue"),
);

type CropControls = {
  id: number;
  apply: () => boolean;
  cancel: () => void;
  setRatio: (ratio: number) => boolean;
  setShape: (shape: ShapePresetParameters | undefined) => boolean;
  resetShapeAndCrop: () => boolean;
};

type PictureCropView = {
  id: number;
  picture: FramedFloatingImage | GroupedPicture;
  geometry: ResolvedPictureFrame;
};

type PictureAdjustmentView = {
  picture: FramedFloatingImage | GroupedPicture;
  geometry: ResolvedPictureFrame;
};

type DrawingActions = SheetGridActions["drawings"] & {
  clipboardCopy: () => void;
  selectedDrawingIdChange: (id: string | null) => void;
  backgroundPointer: (event: PointerEvent) => void;
  selectedShapeGroupChange: (rootId: string | null, path: ShapeGroupPath | null) => void;
  selectedShapeObjectsChange: (paths: readonly ShapeGroupPath[], owner: Sheet) => void;
};

type PictureActions = Pick<
  SheetGridActions["pictures"],
  "updateFloatingImages" | "updateFloatingImage" | "groupFloatingImages"
> & {
  pictureAlignmentReference: (reference: PictureAlignmentReference) => void;
  paintStateChange: (layer: "standalone" | "owned", state: FloatingImagePaintState) => void;
  selectFloatingImage: (id: string | null, additive?: boolean) => void;
  selectOwnedPicturePath: (path: PictureGroupPath | null) => void;
  imageFeedback: (key: MessageKey) => void;
  deleteFloatingImage: (id: string) => void;
  convertFloatingImageToCell: (id: string, path?: PictureGroupPath) => void;
  previewFloatingImage: (image: StandalonePictureObject, trigger?: HTMLElement) => void;
  copyFloatingImage: (id: string, mode: "copy" | "cut") => void;
  pasteFloatingImage: (id: string) => void;
  sourceAction: (
    action: PictureContextSourceAction,
    path: PictureGroupPath,
    owner?: object,
  ) => void;
  ungroupOwnedPicture: (id: string) => void;
  formatOwnedPicture: (path: PictureGroupPath, owner?: object, paint?: "fill" | "line") => void;
  deleteOwnedPicture: (path: PictureGroupPath, owner?: object) => void;
  copyOwnedPicture: (path: PictureGroupPath, mode: "copy" | "cut", owner?: object) => void;
  pasteOwnedPicture: (path: PictureGroupPath, owner?: object) => void;
};

const props = defineProps<{
  drawingActions: DrawingActions;
  pictureActions: PictureActions;
  sheet: Sheet;
  sheetEvaluator: SheetEvaluator;
  resolveChartSheet: (sheetId: string) => Sheet | undefined;
  headerSize: { width: number; height: number };
  viewportSize: { width: number; height: number };
  layout: SheetViewportLayout;
  pictureViewMetrics: PictureSheetMetrics;
  pageProjection?: PageLayoutProjection;
  pictureFrameContext?: PictureFrameLayoutContext;
  scale: number;
  workbookRevision?: number;
  objectsReadOnly: boolean;
  pictureLayerReadOnly: boolean;
  pictureSelectionReadOnly: boolean;
  locale: string;
  dateSystem: ExcelDateSystem;
  theme?: WorkbookTheme;
  drawingThemeEffects?: DrawingThemeEffects;
  resolvedImageUrls: ReadonlyMap<string, string>;
  loadingImageAssetIds?: ReadonlySet<string>;
  missingImageAssetIds?: ReadonlySet<string>;
  standalonePictures: readonly PictureObject[];
  selectedImageId: string | null;
  selectedImageIds: string[];
  selectedOwnedPicturePath: PictureGroupPath | null;
  selectedShapeDrawingId: string | null;
  pictureSourceBusy?: boolean;
  restorePictureOriginal?: () => boolean;
  canRestorePictureOriginal?: boolean;
  pictureAlignmentReference?: PictureAlignmentReference;
  imagePreviewOnDoubleClick?: boolean;
  pictureCroppingExternally: boolean;
  canConvertPictureToCell?: (id: string, path?: PictureGroupPath) => boolean;
  pictureRootAvailable: (root: FloatingImage) => boolean;
  applyFloatingImageMove?: (images: readonly FloatingImage[]) => boolean;
  applyPictureCollectionChange?: (images: readonly FloatingImage[]) => boolean;
  applyDrawingUpdate?: (drawing: SheetDrawing, expected: SheetDrawing) => boolean;
  applyDrawingCollection?: (
    drawings: readonly SheetDrawing[],
    expected: readonly SheetDrawing[],
    metrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ) => boolean;
  shapeCreationRequest?: ShapeCreationRequest;
  shapeCreationCommit?: (request: ShapeCreationRequest, drawing: ShapeCreationDraft) => boolean;
  shapeCreationCancel?: (request: ShapeCreationRequest) => void;
  copyShapeObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
  cutShapeObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
  pasteShapeObjects?: () => boolean;
  canPasteShapeObjects?: boolean;
  equationPlaceholdersHidden?: boolean;
  equationEditSnapshot?: EquationEditSnapshot;
  chartLayoutPreview?: ChartLayoutPreview;
  chartElementSelection?: ChartElementSelection;
  equationEditCallbacks?: EquationEditCallbacks;
  ownsSelectedShapeFieldTarget?: (target: EventTarget | null) => boolean;
  shapeTextEditSnapshot?: ShapeTextEditSnapshot | null;
  shapeTextEditCallbacks?: ShapeTextEditCallbacks;
  shapeTextEditStart?: (request: ShapeCanvasTextEditRequest) => boolean;
  shapeTextEditSelection?: { start: number; end: number };
  textBoxReferenceResolver?: TextBoxReferenceResolver;
  openTextBoxReference?: (root: SheetDrawing, path?: ShapeGroupPath) => boolean;
  pictureTransparentColorActive: boolean;
  pictureCropView?: PictureCropView;
  pictureAdjustmentView?: PictureAdjustmentView;
  cropToolbarAnchor: FloatingReference | null;
  cropControls: CropControls | null;
  startPictureCrop: () => boolean;
  imagePoint: (event: MouseEvent) => Point;
  pickTransparentColor: (point: Point) => void;
  cancelTransparentColor: () => void;
  startPictureCropGesture: (
    direction: FloatingImageResizeDirection | "source",
    event: PointerEvent,
  ) => void;
  onPictureCropKeydown: (event: KeyboardEvent) => void;
  openCropContextMenu: (event: MouseEvent) => void;
  startPictureShapeAdjustment: (handleIndex: number, event: PointerEvent) => void;
  nudgePictureShapeAdjustment: (index: number, delta: Point) => void;
}>();

const shapeDrawingLayerRef = ref<InstanceType<typeof SheetDrawingLayerType>>();
const imageLayerRef = ref<InstanceType<typeof SheetFloatingImageLayerType>>();
const ownedImageLayerRef = ref<InstanceType<typeof SheetOwnedPictureGroupLayerType>>();
const cropOverlayRef = ref<InstanceType<typeof SheetPictureCropOverlayType>>();
const cropToolbarRef = ref<InstanceType<typeof PictureCropToolbarType>>();

const hasDrawingContent = computed(() => {
  void props.workbookRevision;
  return (
    (props.sheet.drawings?.length ?? 0) > 0 ||
    Boolean(props.shapeCreationRequest) ||
    Boolean(props.equationEditSnapshot)
  );
});
const hasFloatingPictures = computed(() => {
  void props.workbookRevision;
  return props.sheet.floatingImages.length > 0;
});
const canGroupObjects = computed(() => {
  void props.workbookRevision;
  return canUseSheetPermission(props.sheet, "editObjects");
});
const adjustmentShape = computed(() => {
  const view = props.pictureAdjustmentView;
  if (!view || !("frame" in view.picture)) return undefined;
  return view.picture.frame.cropShape;
});

defineExpose({
  shapeDrawingLayerRef,
  imageLayerRef,
  ownedImageLayerRef,
  cropOverlayRef,
  cropToolbarRef,
});
</script>

<template>
  <div
    v-if="shapeCreationRequest && shapeCreationCommit && shapeCreationCancel"
    class="sheet-grid__shape-creation-controls"
    :style="{
      left: `${headerSize.width}px`,
      top: `${headerSize.height}px`,
      width: `${viewportSize.width}px`,
      height: `${viewportSize.height}px`,
    }"
  >
    <SheetFreeShapeCreationLayer
      v-if="shapeCreationRequest.choice.kind === 'drawingTool'"
      :request="shapeCreationRequest"
      :commit="shapeCreationCommit"
      :cancel="shapeCreationCancel"
      :layout="layout"
      :metrics="pictureViewMetrics"
      :page-projection="pageProjection"
      :scale="scale"
      :revision="workbookRevision"
      :read-only="objectsReadOnly"
      :locale="locale"
    />
    <SheetShapeCreationLayer
      v-else
      :request="shapeCreationRequest"
      :commit="shapeCreationCommit"
      :cancel="shapeCreationCancel"
      :layout="layout"
      :metrics="pictureViewMetrics"
      :page-projection="pageProjection"
      :scale="scale"
      :revision="workbookRevision"
      :read-only="objectsReadOnly"
      :locale="locale"
    />
  </div>
  <div
    v-if="
      hasDrawingContent ||
      hasFloatingPictures ||
      pictureTransparentColorActive ||
      pictureCropView ||
      adjustmentShape ||
      (cropToolbarAnchor && cropControls)
    "
    class="sheet-grid__image-controls"
    :style="{
      left: `${headerSize.width}px`,
      top: `${headerSize.height}px`,
      width: `${viewportSize.width}px`,
      height: `${viewportSize.height}px`,
    }"
  >
    <SheetDrawingLayer
      v-if="hasDrawingContent"
      ref="shapeDrawingLayerRef"
      :key="sheet.id"
      :copy-objects="copyShapeObjects"
      :cut-objects="cutShapeObjects"
      :paste-objects="pasteShapeObjects"
      :can-paste-objects="canPasteShapeObjects"
      :equation-placeholders-hidden="equationPlaceholdersHidden"
      :equation-edit-snapshot="equationEditSnapshot"
      :chart-layout-preview="chartLayoutPreview"
      :chart-element-selection="chartElementSelection"
      :equation-edit-callbacks="equationEditCallbacks"
      :owns-selected-shape-field-target="ownsSelectedShapeFieldTarget"
      :text-edit-snapshot="shapeTextEditSnapshot"
      :text-edit-callbacks="shapeTextEditCallbacks"
      :start-text-edit="shapeTextEditStart"
      :text-edit-selection="shapeTextEditSelection"
      :text-box-reference-resolver="textBoxReferenceResolver"
      :open-text-box-reference="openTextBoxReference"
      :drawings="sheet.drawings ?? []"
      :metrics="pictureViewMetrics"
      :page-projection="pageProjection"
      :selected-drawing-id="selectedShapeDrawingId"
      :theme="theme"
      :image-asset-urls="resolvedImageUrls"
      :loading-image-asset-ids="loadingImageAssetIds"
      :missing-image-asset-ids="missingImageAssetIds"
      :locale="locale"
      :date-system="dateSystem"
      :sheet="sheet"
      :evaluator="sheetEvaluator"
      :resolve-sheet="resolveChartSheet"
      :revision="workbookRevision"
      :layout="layout"
      :scale="scale"
      :read-only="pictureLayerReadOnly"
      :apply-update="applyDrawingUpdate"
      :apply-collection="applyDrawingCollection"
      @clipboard-copy="drawingActions.clipboardCopy"
      @selection-change="drawingActions.selectedDrawingIdChange"
      @format="drawingActions.formatDrawing"
      @background-pointer="drawingActions.backgroundPointer"
      @control-change="drawingActions.changeControl"
      @chart-element-select="drawingActions.selectChartElement"
      @select="pictureActions.selectFloatingImage(null)"
      @update="drawingActions.updateDrawing"
      @delete="drawingActions.deleteDrawing"
      @edit="drawingActions.editDrawing"
      @edit-owned="drawingActions.editOwnedShape"
      @format-group="drawingActions.formatShapeGroup"
      @group-selection-change="drawingActions.selectedShapeGroupChange"
      @object-selection-change="(paths) => drawingActions.selectedShapeObjectsChange(paths, sheet)"
    />
    <SheetFloatingImageLayer
      v-if="hasFloatingPictures && standalonePictures.length > 0"
      ref="imageLayerRef"
      :source-tools-disabled="pictureSourceBusy"
      :restore-original-handler="restorePictureOriginal"
      :can-restore-original="canRestorePictureOriginal"
      :alignment-reference="pictureAlignmentReference"
      :preview-on-double-click="imagePreviewOnDoubleClick ?? true"
      :crop-handler="startPictureCrop"
      :cropping-externally="pictureCroppingExternally"
      :scale="scale"
      :revision="workbookRevision"
      :images="standalonePictures"
      :selection-roots="sheet.floatingImages"
      :owner="sheet"
      :apply-update-many="applyFloatingImageMove"
      :effects="drawingThemeEffects"
      :layout="layout"
      :frame-context="pictureFrameContext"
      :asset-urls="resolvedImageUrls"
      :loading-asset-ids="loadingImageAssetIds"
      :missing-asset-ids="missingImageAssetIds"
      :selected-image-id="selectedImageId"
      :selected-image-ids="selectedImageIds"
      :can-convert-to-cell="(id) => canConvertPictureToCell?.(id) ?? false"
      :read-only="pictureLayerReadOnly"
      :can-edit-root="pictureRootAvailable"
      :can-group="canGroupObjects"
      @reference="pictureActions.pictureAlignmentReference"
      @paint-state-change="pictureActions.paintStateChange('standalone', $event)"
      @update-many="pictureActions.updateFloatingImages"
      @group="pictureActions.groupFloatingImages"
      @feedback="pictureActions.imageFeedback"
      @select="pictureActions.selectFloatingImage"
      @update="pictureActions.updateFloatingImage"
      @delete="pictureActions.deleteFloatingImage"
      @convert-to-cell="pictureActions.convertFloatingImageToCell"
      @preview="pictureActions.previewFloatingImage"
      @copy="pictureActions.copyFloatingImage($event, 'copy')"
      @cut="pictureActions.copyFloatingImage($event, 'cut')"
      @paste="pictureActions.pasteFloatingImage"
      @source-action="pictureActions.sourceAction"
    />
    <SheetOwnedPictureGroupLayer
      v-if="pictureFrameContext && hasFloatingPictures"
      ref="ownedImageLayerRef"
      :source-tools-disabled="pictureSourceBusy"
      :alignment-reference="pictureAlignmentReference"
      :roots="sheet.floatingImages"
      :asset-urls="resolvedImageUrls"
      :cropping-externally="pictureCroppingExternally"
      :owner="sheet"
      :revision="workbookRevision ?? 0"
      :layout="layout"
      :frame-context="pictureFrameContext"
      :scale="scale"
      :selected-root-id="selectedImageId"
      :selected-root-ids="selectedImageIds"
      :selected-path="selectedOwnedPicturePath"
      :read-only="pictureLayerReadOnly"
      :can-convert-to-cell="(path) => canConvertPictureToCell?.(path[0]!, path) ?? false"
      :can-edit-root="pictureRootAvailable"
      :can-group="canGroupObjects"
      :apply-update-many="applyPictureCollectionChange"
      @reference="pictureActions.pictureAlignmentReference"
      @source-action="pictureActions.sourceAction"
      @paint-state-change="pictureActions.paintStateChange('owned', $event)"
      @select="pictureActions.selectFloatingImage"
      @select-path="pictureActions.selectOwnedPicturePath"
      @feedback="pictureActions.imageFeedback"
      @ungroup="pictureActions.ungroupOwnedPicture"
      @group="pictureActions.groupFloatingImages"
      @convert-to-cell="
        (path, owner) => {
          if (owner === sheet) pictureActions.convertFloatingImageToCell(path[0]!, path);
        }
      "
      @format="pictureActions.formatOwnedPicture"
      @delete="pictureActions.deleteOwnedPicture"
      @copy="(path, owner) => pictureActions.copyOwnedPicture(path, 'copy', owner)"
      @cut="(path, owner) => pictureActions.copyOwnedPicture(path, 'cut', owner)"
      @paste="pictureActions.pasteOwnedPicture"
    />
    <PictureColorPickLayer
      v-if="pictureTransparentColorActive"
      @pick="pickTransparentColor(imagePoint($event))"
      @cancel="cancelTransparentColor"
    />
    <SheetPictureCropOverlay
      v-if="pictureCropView"
      ref="cropOverlayRef"
      :key="pictureCropView.id"
      :picture="pictureCropView.picture"
      :geometry="pictureCropView.geometry"
      :layout="layout"
      :scale="scale"
      :asset-url="resolvedImageUrls.get(pictureCropView.picture.assetId)"
      @start="startPictureCropGesture"
      @keydown="onPictureCropKeydown"
      @contextmenu="openCropContextMenu"
    />
    <SheetPictureAdjustmentHandles
      v-if="adjustmentShape && pictureAdjustmentView"
      :shape="adjustmentShape"
      :geometry="pictureAdjustmentView.geometry"
      :layout="layout"
      :disabled="pictureSelectionReadOnly"
      @start="startPictureShapeAdjustment"
      @nudge="nudgePictureShapeAdjustment"
    />
    <PictureCropToolbar
      v-if="cropToolbarAnchor && cropControls"
      ref="cropToolbarRef"
      :key="cropControls.id"
      :anchor="cropToolbarAnchor"
      :owner-id="cropControls.id"
      :apply="cropControls.apply"
      :cancel="cropControls.cancel"
      :set-ratio="cropControls.setRatio"
      :set-shape="cropControls.setShape"
      :reset-shape-and-crop="cropControls.resetShapeAndCrop"
      :shape="adjustmentShape"
    />
  </div>
</template>

<style scoped lang="scss">
.sheet-grid__shape-creation-controls {
  position: absolute;
  z-index: 20;
  pointer-events: none;
}

.sheet-grid__image-controls {
  position: absolute;
  z-index: 6;
  pointer-events: none;
}
</style>
