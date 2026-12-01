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
import type { ShapeGroupDrawing, ShapeGroupPath } from "@sheetcraft/core/shape-group";
import type {
  SheetChartDrawing,
  SheetDrawing,
  SheetFramedGraphicDrawing,
  SheetGraphicDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type { FloatingImage, Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { FloatingImageResizeDirection } from "@sheetcraft/sheet-engine/floating-image-layout";
import type { Point } from "@sheetcraft/sheet-engine/geometry";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import type { PictureFrameLayoutContext } from "@sheetcraft/sheet-engine/picture-frame-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import type { MessageKey } from "../../../shared/i18n";
import type { ChartFormatTarget } from "../../charts/chart-format-pane";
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

const props = defineProps<{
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

const emit = defineEmits<{
  clipboardCopy: [];
  selectedDrawingIdChange: [id: string | null];
  formatDrawing: [drawing: SheetGraphicDrawing | SheetFramedGraphicDrawing];
  backgroundPointer: [event: PointerEvent];
  changeControl: [id: string, value: unknown];
  selectChartElement: [drawing: SheetChartDrawing, target: ChartFormatTarget, openPane: boolean];
  updateDrawing: [drawing: SheetDrawing];
  deleteDrawing: [id: string];
  editDrawing: [drawing: SheetDrawing];
  editOwnedShape: [root: ShapeGroupDrawing, path: ShapeGroupPath];
  formatShapeGroup: [root: ShapeGroupDrawing, path: ShapeGroupPath];
  selectedShapeGroupChange: [rootId: string | null, path: ShapeGroupPath | null];
  selectedShapeObjectsChange: [paths: readonly ShapeGroupPath[], owner: Sheet];
  pictureAlignmentReference: [reference: PictureAlignmentReference];
  paintStateChange: [layer: "standalone" | "owned", state: FloatingImagePaintState];
  selectFloatingImage: [id: string | null, additive?: boolean];
  selectOwnedPicturePath: [path: PictureGroupPath | null];
  updateFloatingImages: [images: FloatingImage[]];
  updateFloatingImage: [image: FloatingImage];
  groupFloatingImages: [ids: string[]];
  imageFeedback: [key: MessageKey];
  deleteFloatingImage: [id: string];
  convertFloatingImageToCell: [id: string, path?: PictureGroupPath];
  previewFloatingImage: [image: StandalonePictureObject, trigger?: HTMLElement];
  copyFloatingImage: [id: string, mode: "copy" | "cut"];
  pasteFloatingImage: [id: string];
  sourceAction: [action: PictureContextSourceAction, path: PictureGroupPath, owner?: object];
  ungroupOwnedPicture: [id: string];
  formatOwnedPicture: [path: PictureGroupPath, owner?: object, paint?: "fill" | "line"];
  deleteOwnedPicture: [path: PictureGroupPath, owner?: object];
  copyOwnedPicture: [path: PictureGroupPath, mode: "copy" | "cut", owner?: object];
  pasteOwnedPicture: [path: PictureGroupPath, owner?: object];
}>();

const shapeDrawingLayerRef = ref<InstanceType<typeof SheetDrawingLayerType>>();
const imageLayerRef = ref<InstanceType<typeof SheetFloatingImageLayerType>>();
const ownedImageLayerRef = ref<InstanceType<typeof SheetOwnedPictureGroupLayerType>>();
const cropOverlayRef = ref<InstanceType<typeof SheetPictureCropOverlayType>>();
const cropToolbarRef = ref<InstanceType<typeof PictureCropToolbarType>>();

const hasDrawingContent = computed(
  () =>
    (props.sheet.drawings?.length ?? 0) > 0 ||
    Boolean(props.shapeCreationRequest) ||
    Boolean(props.equationEditSnapshot),
);
const hasFloatingPictures = computed(() => props.sheet.floatingImages.length > 0);
const canGroupObjects = computed(() => canUseSheetPermission(props.sheet, "editObjects"));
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
      @clipboard-copy="emit('clipboardCopy')"
      @selection-change="emit('selectedDrawingIdChange', $event)"
      @format="emit('formatDrawing', $event)"
      @background-pointer="emit('backgroundPointer', $event)"
      @control-change="(id, value) => emit('changeControl', id, value)"
      @chart-element-select="
        (drawing, target, openPane) => emit('selectChartElement', drawing, target, openPane)
      "
      @select="emit('selectFloatingImage', null)"
      @update="emit('updateDrawing', $event)"
      @delete="emit('deleteDrawing', $event)"
      @edit="emit('editDrawing', $event)"
      @edit-owned="(root, path) => emit('editOwnedShape', root, path)"
      @format-group="(root, path) => emit('formatShapeGroup', root, path)"
      @group-selection-change="(id, path) => emit('selectedShapeGroupChange', id, path)"
      @object-selection-change="(paths) => emit('selectedShapeObjectsChange', paths, sheet)"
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
      @reference="emit('pictureAlignmentReference', $event)"
      @paint-state-change="emit('paintStateChange', 'standalone', $event)"
      @update-many="emit('updateFloatingImages', $event)"
      @group="emit('groupFloatingImages', $event)"
      @feedback="emit('imageFeedback', $event)"
      @select="(id, additive) => emit('selectFloatingImage', id, additive)"
      @update="emit('updateFloatingImage', $event)"
      @delete="emit('deleteFloatingImage', $event)"
      @convert-to-cell="emit('convertFloatingImageToCell', $event)"
      @preview="(image, trigger) => emit('previewFloatingImage', image, trigger)"
      @copy="emit('copyFloatingImage', $event, 'copy')"
      @cut="emit('copyFloatingImage', $event, 'cut')"
      @paste="emit('pasteFloatingImage', $event)"
      @source-action="(action, path, owner) => emit('sourceAction', action, path, owner)"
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
      @reference="emit('pictureAlignmentReference', $event)"
      @source-action="(action, path, owner) => emit('sourceAction', action, path, owner)"
      @paint-state-change="emit('paintStateChange', 'owned', $event)"
      @select="(id, additive) => emit('selectFloatingImage', id, additive)"
      @select-path="emit('selectOwnedPicturePath', $event)"
      @feedback="emit('imageFeedback', $event)"
      @ungroup="emit('ungroupOwnedPicture', $event)"
      @group="emit('groupFloatingImages', $event)"
      @convert-to-cell="
        (path, owner) => {
          if (owner === sheet) emit('convertFloatingImageToCell', path[0]!, path);
        }
      "
      @format="(path, owner, paint) => emit('formatOwnedPicture', path, owner, paint)"
      @delete="(path, owner) => emit('deleteOwnedPicture', path, owner)"
      @copy="(path, owner) => emit('copyOwnedPicture', path, 'copy', owner)"
      @cut="(path, owner) => emit('copyOwnedPicture', path, 'cut', owner)"
      @paste="(path, owner) => emit('pasteOwnedPicture', path, owner)"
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
