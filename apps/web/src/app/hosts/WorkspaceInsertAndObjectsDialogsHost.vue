<script setup lang="ts">
import DialogSession from "../../shared/dialog/DialogSession.vue";
import { computed, defineAsyncComponent } from "vue";
import { canEditCell, canUseSheetPermission } from "@sheetcraft/core";
import { DEFAULT_CELL_FONT_FAMILY } from "@sheetcraft/core/style";
import type { CellStyle } from "@sheetcraft/core/style";
import type { SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import type { CellAddress, Sheet, SheetEvaluator, Workbook } from "@sheetcraft/core/workbook";
import type { PictureCellOverwriteConfirmation } from "../../modules/sheet-images/picture-cell-overwrite-confirmation";
import type { usePictureDialogSessions } from "../../modules/sheet-images/usePictureDialogSessions";
import type { useSheetImageActions } from "../../modules/sheet-images/useSheetImageActions";
import type { SymbolInsertion } from "../../modules/insert-tools/symbols/symbol-preferences";
import type { useWorkspaceCharts } from "../composables/useWorkspaceCharts";
import type { useWorkspacePivotAndObjects } from "../composables/useWorkspacePivotAndObjects";
import type { useWorkspaceShapeFormat } from "../composables/useWorkspaceShapeFormat";
import type { ShapeClipboardTransferConfirmation } from "../../modules/sheet-drawings/useShapeClipboard";
import type { CaptureShape } from "../../modules/insert-tools/capture-region";

const PictureAnnotationDialog = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureAnnotationDialog.vue"),
);
const PictureBatchInsertDialog = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureBatchInsertDialog.vue"),
);
const PictureCellOverwriteDialog = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureCellOverwriteDialog.vue"),
);
const PictureCompressDialog = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureCompressDialog.vue"),
);
const PictureBatchSizeDialog = defineAsyncComponent(
  () => import("../../modules/sheet-images/components/PictureBatchSizeDialog.vue"),
);
const ScreenRecordingTool = defineAsyncComponent(
  () => import("../../modules/insert-tools/components/ScreenRecordingTool.vue"),
);
const ScreenCaptureSourceDialog = defineAsyncComponent(
  () => import("../../modules/insert-tools/components/ScreenCaptureSourceDialog.vue"),
);
const ScreenCaptureDialog = defineAsyncComponent(
  () => import("../../modules/insert-tools/components/ScreenCaptureDialog.vue"),
);
const ShapeClipboardTransferDialog = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/ShapeClipboardTransferDialog.vue"),
);
const TextBoxReferenceDialog = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/TextBoxReferenceDialog.vue"),
);
const DrawingEditorDialog = defineAsyncComponent(
  () => import("../../modules/sheet-drawings/components/DrawingEditorDialog.vue"),
);
const SymbolDialog = defineAsyncComponent(
  () => import("../../modules/insert-tools/components/SymbolDialog.vue"),
);
const ChartEditorDialog = defineAsyncComponent(
  () => import("../../modules/charts/components/ChartEditorDialog.vue"),
);
const ChartSourceDialog = defineAsyncComponent(
  () => import("../../modules/charts/components/ChartSourceDialog.vue"),
);
const MindMapDialog = defineAsyncComponent(
  () => import("../../modules/mind-maps/MindMapDialog.vue"),
);
const FlowchartDialog = defineAsyncComponent(
  () => import("../../modules/flowcharts/FlowchartDialog.vue"),
);
const AttachmentInsertDialog = defineAsyncComponent(
  () => import("../../modules/attachments/components/AttachmentInsertDialog.vue"),
);
const AttachmentDialog = defineAsyncComponent(
  () => import("../../modules/attachments/components/AttachmentDialog.vue"),
);
const PivotGroupingDialog = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotGroupingDialog.vue"),
);
const PivotCalculatedFieldDialog = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotCalculatedFieldDialog.vue"),
);
const PivotTableDialog = defineAsyncComponent(
  () => import("../../modules/pivot-tables/components/PivotTableDialog.vue"),
);
const InsertSlicerDialog = defineAsyncComponent(
  () => import("../../modules/slicers/components/InsertSlicerDialog.vue"),
);
const SlicerSettingsDialog = defineAsyncComponent(
  () => import("../../modules/slicers/components/SlicerSettingsDialog.vue"),
);
const FormControlDialog = defineAsyncComponent(
  () => import("../../modules/form-controls/components/FormControlDialog.vue"),
);
const CameraEditorDialog = defineAsyncComponent(
  () => import("../../modules/camera/components/CameraEditorDialog.vue"),
);
const SparklineDateAxisDialog = defineAsyncComponent(
  () => import("../../modules/sparklines/components/SparklineDateAxisDialog.vue"),
);
const SparklineAxisLimitDialog = defineAsyncComponent(
  () => import("../../modules/sparklines/components/SparklineAxisLimitDialog.vue"),
);
const SparklineDataOptionsDialog = defineAsyncComponent(
  () => import("../../modules/sparklines/components/SparklineDataOptionsDialog.vue"),
);
const SparklineDialog = defineAsyncComponent(
  () => import("../../modules/sparklines/components/SparklineDialog.vue"),
);
const DashboardCreateDialog = defineAsyncComponent(
  () => import("../../modules/dashboards/DashboardCreateDialog.vue"),
);
const DashboardWidgetDialog = defineAsyncComponent(
  () => import("../../modules/dashboards/DashboardWidgetDialog.vue"),
);

type ScreenCaptureSession = { shape?: CaptureShape; file?: File };

const props = defineProps<{
  gridId: string;
  workbook: Workbook;
  activeSheet: Sheet;
  activeAddress: CellAddress;
  activeSheetEvaluator: SheetEvaluator;
  activeCellStyle?: CellStyle;
  workbookRevision: number;
  historyRevision: number;
  busy: boolean;
  imageBusy: boolean;
  editSessionId: string;
  attachmentLabel: string;
  imageAssetUrls: ReadonlyMap<string, string>;
  t: (key: never) => string;
  imageActions: ReturnType<typeof useSheetImageActions>;
  pictureDialogs: ReturnType<typeof usePictureDialogSessions>;
  pictureCellOverwriteConfirmation: PictureCellOverwriteConfirmation | null;
  pictureCompressionBusy: boolean;
  capture: {
    recordingToolOpen: boolean;
    canCaptureScreen: boolean;
    screenCapture?: ScreenCaptureSession;
    requestingCapture?: ScreenCaptureSession;
    preparingFrame?: ScreenCaptureSession;
    captureBusy: boolean;
    onRecordingModal: (open: boolean) => void;
    onInsertRecording: (file: File) => void;
    onCloseRecorder: () => void;
    onAcquireScreenCapture: (prompt: boolean) => void;
    onSetScreenCaptureFile: (file: File) => void;
    onInsertCapturedRegion: (file: File) => void;
    onCloseScreenCapture: () => void;
  };
  shapeClipboardTransferConfirmation?: ShapeClipboardTransferConfirmation;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  drawingTextBoxHandler: (direction: "horizontal" | "vertical") => boolean;
  drawingConfirmHandler: (drawing: SheetGraphicDrawing) => boolean;
  symbolDialog?: {
    dialogId: number;
    insert: (payload: SymbolInsertion) => boolean;
    close: () => void;
  };
  charts: ReturnType<typeof useWorkspaceCharts>;
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  onChooseCloudAttachment: () => void;
}>();

const workbookTheme = computed(() => {
  void props.workbookRevision;
  return props.workbook.theme;
});
const workbookDateSystem = computed(() => {
  void props.workbookRevision;
  return props.workbook.dateSystem;
});
const pivotCalculatedDialogTable = computed(() => {
  void props.workbookRevision;
  const target = props.pivotAndObjects.calculatedDialog.value;
  if (!target) return undefined;
  return props.activeSheet.pivotTables?.find((table) => table.id === target.tableId);
});
const canEditObjects = computed(() => {
  void props.workbookRevision;
  return canUseSheetPermission(props.activeSheet, "editObjects");
});
const canInsertHyperlinks = computed(() => {
  void props.workbookRevision;
  return canUseSheetPermission(props.activeSheet, "insertHyperlinks");
});
const canFormatCells = computed(() => {
  void props.workbookRevision;
  return canUseSheetPermission(props.activeSheet, "formatCells");
});
const canInsertDrawingObjects = computed(() => {
  void props.workbookRevision;
  return !props.activeSheet.dashboard && canEditObjects.value;
});
const canEditActiveCell = computed(() => {
  void props.workbookRevision;
  return canEditCell(props.activeSheet, props.activeAddress);
});

function getRevisionSheetName(workbook: Workbook, sheetId: string | undefined): string | undefined {
  void props.workbookRevision;
  return sheetId ? workbook.sheets.get(sheetId)?.name : undefined;
}

function canEditSheetTargetCell(address: CellAddress): boolean {
  void props.workbookRevision;
  return canEditCell(props.activeSheet, address);
}

function canUseTargetSheetObjects(sheet: Sheet): boolean {
  void props.workbookRevision;
  return canUseSheetPermission(sheet, "editObjects");
}
</script>

<template>
  <DialogSession :session="pictureDialogs.annotation.value" v-slot="{ session }">
    <PictureAnnotationDialog
      :image="session.image"
      :source="imageAssetUrls.get(session.image.assetId) ?? ''"
      :frame-source="session.frameSource"
      :theme="workbookTheme"
      :asset-urls="imageAssetUrls"
      :confirm-handler="session.confirm"
      :error="session.error.value ? t(session.error.value as never) : ''"
      @confirm="session.confirm"
      @close="session.close()"
    />
  </DialogSession>
  <PictureBatchInsertDialog
    v-if="imageActions.batchInsertion.value"
    :key="imageActions.pickerKey.value"
    :file-names="imageActions.batchInsertion.value.files.map((file) => file.name)"
    :mode="imageActions.batchInsertion.value.mode"
    :workbook="imageActions.batchInsertion.value.target.workbook"
    :sheet-id="imageActions.batchInsertion.value.target.sheetId"
    :initial-range="imageActions.batchInsertion.value.target.selectionRange"
    :revision="historyRevision"
    :error="imageActions.batchError.value ? t(imageActions.batchError.value as never) : ''"
    :busy="imageBusy"
    @confirm="imageActions.confirmBatchInsertion"
    @close="imageActions.cancelPending"
  />
  <PictureCellOverwriteDialog
    v-if="pictureCellOverwriteConfirmation"
    :key="`${pictureCellOverwriteConfirmation.insertionTargets ? 'insert' : 'convert'}:${pictureCellOverwriteConfirmation.key}`"
    :confirmation="pictureCellOverwriteConfirmation"
  />
  <DialogSession :session="pictureDialogs.compression.value" v-slot="{ session }">
    <PictureCompressDialog
      :busy="pictureCompressionBusy"
      :error="session.error.value ? t(session.error.value as never) : ''"
      @confirm="session.confirm"
      @close="session.close()"
    />
  </DialogSession>
  <DialogSession :session="pictureDialogs.batch.value" v-slot="{ session }">
    <PictureBatchSizeDialog
      :owner-key="session.dialogId"
      :size-scopes="session.sizeScopes"
      :width="session.image.width"
      :height="session.image.height"
      :error="session.error.value ? t(session.error.value as never) : ''"
      @confirm="session.confirm"
      @close="session.close()"
    />
  </DialogSession>
  <ScreenRecordingTool
    v-if="capture.recordingToolOpen"
    :can-insert="canInsertDrawingObjects"
    @modal="capture.onRecordingModal($event)"
    @insert="capture.onInsertRecording($event)"
    @close="capture.onCloseRecorder()"
  />
  <ScreenCaptureSourceDialog
    v-if="
      capture.screenCapture &&
      !capture.screenCapture.file &&
      capture.preparingFrame !== capture.screenCapture
    "
    :can-capture="capture.canCaptureScreen"
    :busy="capture.requestingCapture === capture.screenCapture"
    @screen="capture.onAcquireScreenCapture(false)"
    @file="capture.onSetScreenCaptureFile($event)"
    @close="capture.onCloseScreenCapture()"
  />
  <ScreenCaptureDialog
    v-if="capture.screenCapture?.file"
    :shape="capture.screenCapture.shape"
    :file="capture.screenCapture.file"
    :busy="capture.captureBusy"
    @confirm="capture.onInsertCapturedRegion($event)"
    @close="capture.onCloseScreenCapture()"
  />
  <ShapeClipboardTransferDialog
    v-if="shapeClipboardTransferConfirmation"
    :key="shapeClipboardTransferConfirmation.sessionId"
    :request="shapeClipboardTransferConfirmation"
  />
  <TextBoxReferenceDialog
    v-if="shapeFormat.textBoxReferenceDialog.value"
    :key="shapeFormat.textBoxReferenceDialog.value.sessionId"
    :request="shapeFormat.textBoxReferenceDialog.value"
    :disabled="shapeFormat.textBoxReferenceActions.disabled.value"
    :busy="shapeFormat.textBoxReferenceActions.busy.value"
    :error="shapeFormat.textBoxReferenceActions.error.value"
    :suspended="shapeFormat.pickingTextBoxReference.value"
    :select-reference="shapeFormat.selectTextBoxReference.value"
  />
  <DialogSession :session="shapeFormat.drawingDialog.value" v-slot="{ session }">
    <DrawingEditorDialog
      :drawing="session.initial"
      :normalize-drawing="shapeFormat.drawingActions.normalizeDialogDrawing.value"
      :text-box-reference-resolver="shapeFormat.textBoxReferenceResolver.value"
      :theme="workbookTheme"
      :image-asset-urls="imageAssetUrls"
      :request-text-box="drawingTextBoxHandler"
      :confirm-drawing="drawingConfirmHandler"
      :disabled="!shapeFormat.drawingActions.canEditDialog.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="symbolDialog" v-slot="{ session: symbol }">
    <SymbolDialog
      :disabled="busy || !canEditActiveCell"
      :edit-session-id="editSessionId"
      :insert-text="symbol.insert"
      :default-font-family="activeCellStyle?.fontFamily ?? DEFAULT_CELL_FONT_FAMILY"
      @close="symbol.close"
    />
  </DialogSession>
  <DialogSession :session="charts.chartDialog.value" v-slot="{ session }">
    <ChartEditorDialog
      :drawing="session.initial"
      :mode="session.existing ? 'change-type' : 'insert'"
      :combo-recipe="session.comboRecipe"
      :workbook="session.workbook"
      :sheet="session.sheet"
      :evaluator="activeSheetEvaluator"
      :revision="workbookRevision"
      :disabled="busy || !canEditObjects"
      :error="charts.chartError.value"
      :suspended="charts.pickingChartRange.value"
      :select-reference="charts.selectChartReference.value"
      @edit-pivot="session.editPivot"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="charts.chartSourceDialog.value" v-slot="{ session }">
    <ChartSourceDialog
      :drawing="session.initial"
      :workbook="session.workbook"
      :sheet="session.sheet"
      :evaluator="activeSheetEvaluator.forSheet?.(session.sheet.id) ?? activeSheetEvaluator"
      :revision="workbookRevision"
      :disabled="busy || !canUseTargetSheetObjects(session.sheet)"
      :owner-valid="session.isCurrent"
      :error="charts.chartSourceError.value"
      :suspended="charts.pickingChartRange.value"
      :commit="session.commit"
      :select-reference="session.selectReference"
      @close="session.close"
    />
  </DialogSession>
  <input
    :id="`${gridId}-attachment-file`"
    name="insert-attachment-file"
    :aria-label="attachmentLabel"
    :ref="pivotAndObjects.attachmentActions.fileInput"
    type="file"
    hidden
    @change="pivotAndObjects.attachmentActions.onFiles"
  />
  <MindMapDialog
    v-if="pivotAndObjects.mindMapEditor.value"
    :start="pivotAndObjects.mindMapEditor.value.start"
    :existing="pivotAndObjects.mindMapEditor.value.existing"
    :source="pivotAndObjects.mindMapEditor.value.document"
    :error="pivotAndObjects.mindMapError.value"
    @save="pivotAndObjects.mindMaps.save"
    @close="pivotAndObjects.mindMaps.close"
  />
  <FlowchartDialog
    v-if="pivotAndObjects.flowchartEditor.value"
    :start="pivotAndObjects.flowchartEditor.value.start"
    :existing="pivotAndObjects.flowchartEditor.value.existing"
    :source="pivotAndObjects.flowchartEditor.value.document"
    :error="pivotAndObjects.flowchartError.value"
    @save="pivotAndObjects.flowcharts.save"
    @close="pivotAndObjects.flowcharts.close"
  />
  <AttachmentInsertDialog
    v-if="pivotAndObjects.insertingAttachment.value"
    :key="pivotAndObjects.insertingAttachment.value.id"
    :display="pivotAndObjects.insertingAttachment.value.display"
    :file-name="pivotAndObjects.insertingAttachment.value.file?.name"
    :file-disabled="!canEditObjects"
    :cloud-disabled="
      !canInsertHyperlinks ||
      !canEditSheetTargetCell(pivotAndObjects.insertingAttachment.value.address)
    "
    @choose-cloud="onChooseCloudAttachment()"
    :busy="pivotAndObjects.attachmentBusy.value"
    :error="pivotAndObjects.attachmentActions.insertError.value"
    @choose-file="pivotAndObjects.attachmentActions.chooseFile"
    @confirm="pivotAndObjects.attachmentActions.confirmInsert"
    @close="pivotAndObjects.attachmentActions.close"
  />
  <AttachmentDialog
    v-if="pivotAndObjects.viewingAttachment.value"
    :drawing="pivotAndObjects.viewingAttachment.value"
    @download="pivotAndObjects.attachmentActions.download(pivotAndObjects.viewingAttachment.value!)"
    @close="pivotAndObjects.attachmentActions.close"
  />
  <PivotGroupingDialog
    v-if="pivotAndObjects.pivotGroupingDraft.value"
    :draft="pivotAndObjects.pivotGroupingDraft.value"
    :date-system="workbookDateSystem"
    :disabled="pivotAndObjects.pivotDisabled.value"
    @apply="pivotAndObjects.pivotGrouping.apply"
    @close="pivotAndObjects.pivotGrouping.close"
  />
  <PivotCalculatedFieldDialog
    v-if="pivotCalculatedDialogTable"
    :table="pivotCalculatedDialogTable"
    :workbook="workbook"
    :revision="workbookRevision"
    :disabled="pivotAndObjects.pivotDisabled.value"
    :active-field="pivotAndObjects.calculatedDialog.value?.activeField"
    @confirm="pivotAndObjects.confirmCalculatedFields"
    @close="pivotAndObjects.closeCalculatedFields"
  />
  <DialogSession :session="pivotAndObjects.pivotDialog.value" v-slot="{ session }">
    <PivotTableDialog
      :initial="session.initial"
      :workbook="workbook"
      :revision="workbookRevision"
      :disabled="busy"
      :error="pivotAndObjects.pivotError.value"
      :error-reason="pivotAndObjects.pivotErrorReason.value"
      :suspended="pivotAndObjects.pickingPivotRange.value"
      :select-reference="pivotAndObjects.selectPivotReference.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <InsertSlicerDialog
    v-if="pivotAndObjects.tableSlicers.fields.value"
    :fields="pivotAndObjects.tableSlicers.fields.value"
    :tables="pivotAndObjects.tableSlicers.dialogTables.value"
    :table-id="pivotAndObjects.tableSlicers.target.value?.targetKey"
    @select-table="pivotAndObjects.tableSlicers.selectTargetTable"
    @confirm="pivotAndObjects.tableSlicers.insert"
    @close="pivotAndObjects.tableSlicers.target.value = undefined"
  />
  <SlicerSettingsDialog
    v-if="pivotAndObjects.tableSlicers.settingsDrawing.value"
    :drawing="pivotAndObjects.tableSlicers.settingsDrawing.value"
    :state="pivotAndObjects.tableSlicers.settingsState.value"
    @confirm="pivotAndObjects.tableSlicers.applySettings"
    @close="pivotAndObjects.tableSlicers.closeSettings"
  />
  <DialogSession :session="pivotAndObjects.controlDialog.value" v-slot="{ session }">
    <FormControlDialog
      :drawing="session.initial"
      :sheet-name="session.sheet.name"
      :linked-sheet-name="
        getRevisionSheetName(session.workbook, session.initial.control.linkedSheetId)
      "
      :source-sheet-name="
        getRevisionSheetName(session.workbook, session.initial.control.sourceSheetId)
      "
      :disabled="busy || !canEditObjects"
      :error="pivotAndObjects.controlError.value"
      :suspended="pivotAndObjects.pickingControlRange.value"
      :select-reference="
        (text, singleCell) =>
          pivotAndObjects.controlActions.pickReference(() =>
            pivotAndObjects.controlRangePicker.selectReference(text, { singleCell }),
          )
      "
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="pivotAndObjects.cameraDialog.value" v-slot="{ session }">
    <CameraEditorDialog
      :drawing="session.initial"
      :sheet-name="
        getRevisionSheetName(workbook, session.initial.camera.sheetId ?? activeSheet.id) ?? '#REF!'
      "
      :disabled="busy || !canEditObjects"
      :error="pivotAndObjects.cameraError.value"
      :suspended="pivotAndObjects.pickingCameraRange.value"
      :select-reference="pivotAndObjects.cameraRangePicker.selectReference"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="pivotAndObjects.sparklineDates.dialog.value" v-slot="{ session }">
    <SparklineDateAxisDialog
      :initial="session.initial"
      :failed="pivotAndObjects.sparklineDates.failed.value"
      :suspended="pivotAndObjects.pickingSparklineRange.value"
      :select-reference="pivotAndObjects.selectSparklineReference.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="pivotAndObjects.sparklineAxisLimit.dialog.value" v-slot="{ session }">
    <SparklineAxisLimitDialog
      :initial="session.initial"
      :failed="pivotAndObjects.sparklineAxisLimit.failed.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="pivotAndObjects.sparklineDataOptions.dialog.value" v-slot="{ session }">
    <SparklineDataOptionsDialog
      :initial="session.initial"
      :disabled="
        !pivotAndObjects.sparklineToolContext.value ||
        pivotAndObjects.sparklineToolContext.value.disabled
      "
      :failed="pivotAndObjects.sparklineDataOptions.failed.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DialogSession :session="pivotAndObjects.sparklineDialog.value" v-slot="{ session }">
    <SparklineDialog
      :initial="session.initial"
      :editing="session.editing"
      :disabled="busy || !canFormatCells"
      :error="pivotAndObjects.sparklineError.value"
      :failed="pivotAndObjects.sparklineFailed.value"
      :suspended="pivotAndObjects.pickingSparklineRange.value"
      :select-reference="pivotAndObjects.selectSparklineReference.value"
      @confirm="session.confirm"
      @close="session.close"
    />
  </DialogSession>
  <DashboardCreateDialog
    v-if="pivotAndObjects.creatingDashboard.value"
    :error="pivotAndObjects.dashboardError.value"
    @create="pivotAndObjects.dashboards.create"
    @close="pivotAndObjects.dashboards.close"
  />
  <DashboardWidgetDialog
    v-if="pivotAndObjects.editingDashboard.value"
    :key="pivotAndObjects.editingDashboard.value.initial.id"
    :initial="pivotAndObjects.editingDashboard.value.initial"
    :workbook="workbook"
    :evaluator="activeSheetEvaluator"
    :revision="workbookRevision"
    :error="pivotAndObjects.dashboardError.value"
    :picking="pivotAndObjects.pickingDashboardRange.value"
    :pick="pivotAndObjects.dashboards.pick"
    @save="pivotAndObjects.dashboards.save"
    @close="pivotAndObjects.dashboards.close"
  />
</template>
