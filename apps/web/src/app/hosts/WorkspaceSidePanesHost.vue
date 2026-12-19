<script setup lang="ts">
import { computed, defineAsyncComponent, type ComponentPublicInstance } from "vue";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import type { FloatingImage, Sheet, Workbook } from "@sheetcraft/core/workbook";
import type {
  ChartFormatIntentHandler,
  ChartFormatTarget,
} from "../../modules/charts/chart-format-pane";
import type ChartFormatPaneType from "../../modules/charts/components/ChartFormatPane.vue";
import type { ChartLayoutPreview } from "../../modules/charts/chart-layout-preview";
import type PivotFieldsPaneType from "../../modules/pivot-tables/components/PivotFieldsPane.vue";
import type ShapeFormatPaneType from "../../modules/sheet-drawings/components/shape-format/ShapeFormatPane.vue";
import type { ShapeFormatPresentation } from "../../modules/sheet-drawings/useShapeFormatPresentation";
import type { ShapeFormatTab } from "../../modules/sheet-drawings/shape-format-pane-model";
import type { useShapeObjectControls } from "../../modules/sheet-drawings/useShapeObjectControls";
import type PictureFormatPaneType from "../../modules/sheet-images/components/format-pane/PictureFormatPane.vue";
import type {
  PictureFormatLabelKey,
  PictureFormatTab,
} from "../../modules/sheet-images/picture-format-pane-model";
import type { useOwnedPictureFormatPane } from "../../modules/sheet-images/useOwnedPictureFormatPane";
import type { PictureIntrinsicSizeStatus } from "../../modules/sheet-images/usePictureIntrinsicSize";
import type { usePictureTools } from "../../modules/sheet-images/usePictureTools";

const PivotFieldsPane = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotFieldsPane.vue"),
);
const PictureFormatPane = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/format-pane/PictureFormatPane.vue"),
);
const ChartFormatPane = defineAsyncComponent(
  () => import("../../modules/charts/components/ChartFormatPane.vue"),
);
const ShapeFormatPane = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/shape-format/ShapeFormatPane.vue"),
);
const ShapeSelectionPane = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/ShapeSelectionPane.vue"),
);
const PictureSelectionPane = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureSelectionPane.vue"),
);
const WatchWindowPane = defineAsyncComponent(
  () => import("../../modules/formula-tools/components/WatchWindowPane.vue"),
);
import type { WatchWindowRow } from "../../modules/formula-tools/useFormulaAuditing";
import type { WatchReferenceEditor } from "../../modules/formula-tools/useWatchReferenceEditor";

type ChartFormatContext = {
  drawing: SheetChartDrawing;
  data: ReturnType<typeof import("@sheetcraft/core/sheet-charts").getSheetChartData>;
  visibleData: ReturnType<typeof import("@sheetcraft/core/sheet-charts").getSheetChartSourceData>;
  target: ChartFormatTarget;
  apply: ChartFormatIntentHandler;
  disabled: boolean;
};

type ShapePaneSnapshot = InstanceType<typeof ShapeFormatPaneType>["$props"]["snapshot"];
type ShapePaneCapabilities = InstanceType<typeof ShapeFormatPaneType>["$props"]["capabilities"];
type ShapePaneIntent = InstanceType<typeof ShapeFormatPaneType>["$props"]["onIntent"];
type ShapeLoadPaintAsset = InstanceType<typeof ShapeFormatPaneType>["$props"]["loadPaintAsset"];
type PictureLoadPaintAsset = InstanceType<typeof PictureFormatPaneType>["$props"]["loadPaintAsset"];

const props = defineProps<{
  workbook: Workbook;
  activeSheet: Sheet;
  workbookRevision: number;
  busy: boolean;
  imageBusy: boolean;
  locale: string;
  t: (key: never) => string;
  activePivot?: SheetPivotTable;
  pivotFieldsVisible: boolean;
  pivotDisabled: boolean;
  onUpdatePivot: (table: SheetPivotTable) => void;
  onClosePivotFields: () => void;
  onPivotSettingsOpen: (open: boolean) => void;
  setPivotFieldsRef: (el: Element | ComponentPublicInstance | null) => void;
  pictureFormatVisible: boolean;
  pictureFormatInitialPaint?: "fill" | "line";
  pictureFormatInitialTab: PictureFormatTab;
  pictureIntrinsicStatus: PictureIntrinsicSizeStatus;
  pictureIntrinsicRetry?: () => void;
  pictureFormatPane: ReturnType<typeof useOwnedPictureFormatPane>;
  beforePictureFormatPaneInteraction: () => boolean;
  loadPicturePaintAsset: PictureLoadPaintAsset;
  pictureFormatLabel: (key: PictureFormatLabelKey) => string;
  onClosePictureFormat: () => void;
  setPictureFormatRef: (el: Element | ComponentPublicInstance | null) => void;
  chartFormatContext?: ChartFormatContext;
  chartFormatError: boolean;
  onSelectChartTarget: (target: ChartFormatTarget) => void;
  onCloseChartFormat: () => void;
  setChartFormatRef: (el: Element | ComponentPublicInstance | null) => void;
  activeShapeFormatPaneSnapshot?: ShapePaneSnapshot;
  activeShapeFormatPaneCapabilities?: ShapePaneCapabilities;
  activeShapeFormatPaneIntent?: ShapePaneIntent;
  activeShapeFormatInitialTab: ShapeFormatTab;
  shapeTextEditSessionId?: number;
  shapeFormatPresentation?: ShapeFormatPresentation;
  beforeShapeFormatTabChange: (tab: ShapeFormatTab) => boolean;
  loadShapePaintAsset: ShapeLoadPaintAsset;
  onCloseShapeFormat: () => void;
  setShapeFormatRef: (el: Element | ComponentPublicInstance | null) => void;
  shapeObjectControls: ReturnType<typeof useShapeObjectControls>;
  pictureTools: ReturnType<typeof usePictureTools>;
  selectedPictureIds: string[];
  picturePaneImageAvailable: (image: FloatingImage) => boolean;
  picturePaneHandlers: {
    rename: (image: FloatingImage, name: string) => boolean;
    visibility: (image: FloatingImage) => boolean;
    select: (ids: string[]) => boolean;
    close: () => boolean;
  };
  chartLayoutPreview?: ChartLayoutPreview;
  watchWindow?: {
    visible: boolean;
    workbookGeneration: number;
    rows: readonly WatchWindowRow[];
    selectionLabel?: string;
    disabled?: boolean;
    editSessionId?: string;
    referenceEditor: WatchReferenceEditor;
    onDeleteWatch: (id: string) => void;
    onNavigateWatch: (row: WatchWindowRow) => void;
    onClose: () => void;
  };
}>();

const pictureFormatOptions = computed(() => ({
  lineMode: [
    { value: "inherit" as const, label: props.t("pictureFormat.options.inheritLine" as never) },
    { value: "none" as const, label: props.t("pictureFormat.none" as never) },
    { value: "solid" as const, label: props.t("pictureFormat.options.localLine" as never) },
  ],
  shadowPreset: [
    { value: "inherit" as const, label: props.t("pictureFormat.options.inheritShadow" as never) },
    { value: "none" as const, label: props.t("pictureFormat.options.noShadow" as never) },
    { value: "soft" as const, label: props.t("pictureFormat.options.softShadow" as never) },
    { value: "hard" as const, label: props.t("pictureFormat.options.hardShadow" as never) },
  ],
}));

const activeFloatingImages = computed(() => {
  void props.workbookRevision;
  return props.activeSheet.floatingImages;
});

export type {
  PivotFieldsPaneType,
  PictureFormatPaneType,
  ChartFormatPaneType,
  ShapeFormatPaneType,
};
</script>

<template>
  <PivotFieldsPane
    v-if="activePivot && pivotFieldsVisible"
    :ref="setPivotFieldsRef"
    :table="activePivot"
    :workbook="workbook"
    :revision="workbookRevision"
    :disabled="pivotDisabled"
    @update="onUpdatePivot($event)"
    @close="onClosePivotFields()"
    @settings-open="onPivotSettingsOpen($event)"
  />
  <PictureFormatPane
    v-if="pictureFormatVisible"
    :ref="setPictureFormatRef"
    :initial-paint="pictureFormatInitialPaint"
    :initial-tab="pictureFormatInitialTab"
    :intrinsic-status="pictureIntrinsicStatus"
    :retry-intrinsic="pictureIntrinsicRetry"
    :snapshot="pictureFormatPane.snapshot.value"
    :capabilities="pictureFormatPane.capabilities.value"
    :on-intent="pictureFormatPane.onIntent"
    :before-interaction="beforePictureFormatPaneInteraction"
    :load-paint-asset="loadPicturePaintAsset"
    :options="pictureFormatOptions"
    :t="pictureFormatLabel"
    @close="onClosePictureFormat()"
  />
  <ChartFormatPane
    v-if="chartFormatContext"
    :ref="setChartFormatRef"
    :drawing="chartFormatContext.drawing"
    :data="chartFormatContext.data"
    :visible-data="chartFormatContext.visibleData"
    :target="chartFormatContext.target"
    :apply="chartFormatContext.apply"
    :disabled="busy || chartFormatContext.disabled"
    :error="chartFormatError ? t('chart.formatApplyFailed' as never) : undefined"
    @update:target="onSelectChartTarget($event)"
    @close="onCloseChartFormat()"
  />
  <ShapeFormatPane
    v-if="
      activeShapeFormatPaneSnapshot &&
      activeShapeFormatPaneCapabilities &&
      activeShapeFormatPaneIntent
    "
    :ref="setShapeFormatRef"
    :key="
      shapeTextEditSessionId !== undefined ? `character-${shapeTextEditSessionId}` : 'object-format'
    "
    :snapshot="activeShapeFormatPaneSnapshot"
    :capabilities="activeShapeFormatPaneCapabilities"
    :on-intent="activeShapeFormatPaneIntent"
    :load-paint-asset="loadShapePaintAsset"
    :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
    :t="pictureFormatLabel"
    :initial-tab="activeShapeFormatInitialTab"
    :presentation-state="shapeFormatPresentation"
    :before-tab-change="beforeShapeFormatTabChange"
    :data-shape-text-edit-session="shapeTextEditSessionId"
    @close="onCloseShapeFormat()"
  />
  <ShapeSelectionPane
    v-if="shapeObjectControls.paneVisible.value && shapeObjectControls.snapshot.value"
    :owner-key="shapeObjectControls.snapshot.value.ownerKey"
    :draft-owner-key="shapeObjectControls.snapshot.value.draftOwnerKey"
    :rows="shapeObjectControls.snapshot.value.rows"
    :disabled="busy"
    :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
    :select-handler="shapeObjectControls.snapshot.value.selectHandler"
    :rename-handler="shapeObjectControls.snapshot.value.renameHandler"
    :visibility-handler="shapeObjectControls.snapshot.value.visibilityHandler"
    :all-visibility-handler="shapeObjectControls.snapshot.value.allVisibilityHandler"
    :can-toggle-all-visibility="shapeObjectControls.snapshot.value.canToggleAllVisibility"
    :order-handler="shapeObjectControls.snapshot.value.actionHandler"
    :close-handler="shapeObjectControls.snapshot.value.closeHandler"
  />
  <PictureSelectionPane
    v-if="pictureTools.paneVisible.value"
    :images="activeFloatingImages"
    :selected-ids="selectedPictureIds"
    :disabled="busy || imageBusy"
    :can-edit-image="picturePaneImageAvailable"
    :rename-handler="picturePaneHandlers.rename"
    :visibility-handler="picturePaneHandlers.visibility"
    :select-handler="picturePaneHandlers.select"
    :close-handler="picturePaneHandlers.close"
  />
  <slot v-if="watchWindow?.visible" name="watch-window" :panel="watchWindow">
    <WatchWindowPane
      :key="watchWindow.workbookGeneration"
      :visible="watchWindow.visible"
      :rows="watchWindow.rows"
      :selection-label="watchWindow.selectionLabel"
      :disabled="watchWindow.disabled"
      :edit-session-id="watchWindow.editSessionId"
      :reference-editor="watchWindow.referenceEditor"
      @delete="watchWindow.onDeleteWatch"
      @navigate="watchWindow.onNavigateWatch"
      @close="watchWindow.onClose"
    />
  </slot>
</template>
