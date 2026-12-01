<script setup lang="ts">
import { defineAsyncComponent } from "vue";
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

defineProps<{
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
</script>

<template>
  <PictureAnnotationDialog
    v-if="pictureDialogs.annotation.value"
    :key="pictureDialogs.annotation.value.dialogId"
    :image="pictureDialogs.annotation.value.image"
    :source="imageAssetUrls.get(pictureDialogs.annotation.value.image.assetId) ?? ''"
    :frame-source="pictureDialogs.annotation.value.frameSource"
    :theme="workbook.theme"
    :asset-urls="imageAssetUrls"
    :confirm-handler="pictureDialogs.annotation.value.confirm"
    :error="
      pictureDialogs.annotation.value.error.value
        ? t(pictureDialogs.annotation.value.error.value as never)
        : ''
    "
    @confirm="pictureDialogs.annotation.value.confirm"
    @close="pictureDialogs.annotation.value.close()"
  />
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
  <PictureCompressDialog
    v-if="pictureDialogs.compression.value"
    :key="pictureDialogs.compression.value.dialogId"
    :busy="pictureCompressionBusy"
    :error="
      pictureDialogs.compression.value.error.value
        ? t(pictureDialogs.compression.value.error.value as never)
        : ''
    "
    @confirm="pictureDialogs.compression.value.confirm"
    @close="pictureDialogs.compression.value.close()"
  />
  <PictureBatchSizeDialog
    v-if="pictureDialogs.batch.value"
    :key="pictureDialogs.batch.value.dialogId"
    :owner-key="pictureDialogs.batch.value.dialogId"
    :size-scopes="pictureDialogs.batch.value.sizeScopes"
    :width="pictureDialogs.batch.value.image.width"
    :height="pictureDialogs.batch.value.image.height"
    :error="
      pictureDialogs.batch.value.error.value
        ? t(pictureDialogs.batch.value.error.value as never)
        : ''
    "
    @confirm="pictureDialogs.batch.value.confirm"
    @close="pictureDialogs.batch.value.close()"
  />
  <ScreenRecordingTool
    v-if="capture.recordingToolOpen"
    :can-insert="!activeSheet.dashboard && canUseSheetPermission(activeSheet, 'editObjects')"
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
  <DrawingEditorDialog
    v-if="shapeFormat.drawingDialog.value"
    :key="shapeFormat.drawingDialog.value.dialogId"
    :drawing="shapeFormat.drawingDialog.value.initial"
    :normalize-drawing="shapeFormat.drawingActions.normalizeDialogDrawing.value"
    :text-box-reference-resolver="shapeFormat.textBoxReferenceResolver.value"
    :theme="workbook.theme"
    :image-asset-urls="imageAssetUrls"
    :request-text-box="drawingTextBoxHandler"
    :confirm-drawing="drawingConfirmHandler"
    :disabled="!shapeFormat.drawingActions.canEditDialog.value"
    @confirm="shapeFormat.drawingDialog.value.confirm"
    @close="shapeFormat.drawingDialog.value.close"
  />
  <SymbolDialog
    v-if="symbolDialog"
    :key="symbolDialog.dialogId"
    :disabled="busy || !canEditCell(activeSheet, activeAddress)"
    :edit-session-id="editSessionId"
    :insert-text="symbolDialog.insert"
    :default-font-family="activeCellStyle?.fontFamily ?? DEFAULT_CELL_FONT_FAMILY"
    @close="symbolDialog.close"
  />
  <ChartEditorDialog
    v-if="charts.chartDialog.value"
    :key="charts.chartDialog.value.dialogId"
    :drawing="charts.chartDialog.value.initial"
    :mode="charts.chartDialog.value.existing ? 'change-type' : 'insert'"
    :combo-recipe="charts.chartDialog.value.comboRecipe"
    :workbook="charts.chartDialog.value.workbook"
    :sheet="charts.chartDialog.value.sheet"
    :evaluator="activeSheetEvaluator"
    :revision="workbookRevision"
    :disabled="busy || !canUseSheetPermission(activeSheet, 'editObjects')"
    :error="charts.chartError.value"
    :suspended="charts.pickingChartRange.value"
    :select-reference="charts.selectChartReference.value"
    @edit-pivot="charts.chartDialog.value.editPivot"
    @confirm="charts.chartDialog.value.confirm"
    @close="charts.chartDialog.value.close"
  />
  <ChartSourceDialog
    v-if="charts.chartSourceDialog.value"
    :key="charts.chartSourceDialog.value.dialogId"
    :drawing="charts.chartSourceDialog.value.initial"
    :workbook="charts.chartSourceDialog.value.workbook"
    :sheet="charts.chartSourceDialog.value.sheet"
    :evaluator="
      activeSheetEvaluator.forSheet?.(charts.chartSourceDialog.value.sheet.id) ??
      activeSheetEvaluator
    "
    :revision="workbookRevision"
    :disabled="busy || !canUseSheetPermission(charts.chartSourceDialog.value.sheet, 'editObjects')"
    :owner-valid="charts.chartSourceDialog.value.isCurrent"
    :error="charts.chartSourceError.value"
    :suspended="charts.pickingChartRange.value"
    :commit="charts.chartSourceDialog.value.commit"
    :select-reference="charts.chartSourceDialog.value.selectReference"
    @close="charts.chartSourceDialog.value.close"
  />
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
    :file-disabled="!canUseSheetPermission(activeSheet, 'editObjects')"
    :cloud-disabled="
      !canUseSheetPermission(activeSheet, 'insertHyperlinks') ||
      !canEditCell(activeSheet, pivotAndObjects.insertingAttachment.value.address)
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
    :date-system="workbook.dateSystem"
    :disabled="pivotAndObjects.pivotDisabled.value"
    @apply="pivotAndObjects.pivotGrouping.apply"
    @close="pivotAndObjects.pivotGrouping.close"
  />
  <PivotTableDialog
    v-if="pivotAndObjects.pivotDialog.value"
    :key="pivotAndObjects.pivotDialog.value.dialogId"
    :initial="pivotAndObjects.pivotDialog.value.initial"
    :workbook="workbook"
    :revision="workbookRevision"
    :disabled="busy"
    :error="pivotAndObjects.pivotError.value"
    :error-reason="pivotAndObjects.pivotErrorReason.value"
    :suspended="pivotAndObjects.pickingPivotRange.value"
    :select-reference="pivotAndObjects.selectPivotReference.value"
    @confirm="pivotAndObjects.pivotDialog.value.confirm"
    @close="pivotAndObjects.pivotDialog.value.close"
  />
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
  <FormControlDialog
    v-if="pivotAndObjects.controlDialog.value"
    :key="pivotAndObjects.controlDialog.value.dialogId"
    :drawing="pivotAndObjects.controlDialog.value.initial"
    :sheet-name="pivotAndObjects.controlDialog.value.sheet.name"
    :linked-sheet-name="
      pivotAndObjects.controlDialog.value.initial.control.linkedSheetId
        ? pivotAndObjects.controlDialog.value.workbook.sheets.get(
            pivotAndObjects.controlDialog.value.initial.control.linkedSheetId,
          )?.name
        : undefined
    "
    :source-sheet-name="
      pivotAndObjects.controlDialog.value.initial.control.sourceSheetId
        ? pivotAndObjects.controlDialog.value.workbook.sheets.get(
            pivotAndObjects.controlDialog.value.initial.control.sourceSheetId,
          )?.name
        : undefined
    "
    :disabled="busy || !canUseSheetPermission(activeSheet, 'editObjects')"
    :error="pivotAndObjects.controlError.value"
    :suspended="pivotAndObjects.pickingControlRange.value"
    :select-reference="
      (text, singleCell) =>
        pivotAndObjects.controlActions.pickReference(() =>
          pivotAndObjects.controlRangePicker.selectReference(text, { singleCell }),
        )
    "
    @confirm="pivotAndObjects.controlDialog.value.confirm"
    @close="pivotAndObjects.controlDialog.value.close"
  />
  <CameraEditorDialog
    v-if="pivotAndObjects.cameraDialog.value"
    :key="pivotAndObjects.cameraDialog.value.dialogId"
    :drawing="pivotAndObjects.cameraDialog.value.initial"
    :sheet-name="
      workbook.sheets.get(
        pivotAndObjects.cameraDialog.value.initial.camera.sheetId ?? activeSheet.id,
      )?.name ?? '#REF!'
    "
    :disabled="busy || !canUseSheetPermission(activeSheet, 'editObjects')"
    :error="pivotAndObjects.cameraError.value"
    :suspended="pivotAndObjects.pickingCameraRange.value"
    :select-reference="pivotAndObjects.cameraRangePicker.selectReference"
    @confirm="pivotAndObjects.cameraDialog.value.confirm"
    @close="pivotAndObjects.cameraDialog.value.close"
  />
  <SparklineDateAxisDialog
    v-if="pivotAndObjects.sparklineDates.dialog.value"
    :key="pivotAndObjects.sparklineDates.dialog.value.key"
    :initial="pivotAndObjects.sparklineDates.dialog.value.initial"
    :failed="pivotAndObjects.sparklineDates.failed.value"
    :suspended="pivotAndObjects.pickingSparklineRange.value"
    :select-reference="pivotAndObjects.selectSparklineReference.value"
    @confirm="pivotAndObjects.sparklineDates.dialog.value.confirm"
    @close="pivotAndObjects.sparklineDates.dialog.value.close"
  />
  <SparklineAxisLimitDialog
    v-if="pivotAndObjects.sparklineAxisLimit.dialog.value"
    :key="pivotAndObjects.sparklineAxisLimit.dialog.value.key"
    :initial="pivotAndObjects.sparklineAxisLimit.dialog.value.initial"
    :failed="pivotAndObjects.sparklineAxisLimit.failed.value"
    @confirm="pivotAndObjects.sparklineAxisLimit.dialog.value.confirm"
    @close="pivotAndObjects.sparklineAxisLimit.dialog.value.close"
  />
  <SparklineDataOptionsDialog
    v-if="pivotAndObjects.sparklineDataOptions.dialog.value"
    :key="pivotAndObjects.sparklineDataOptions.dialog.value.key"
    :initial="pivotAndObjects.sparklineDataOptions.dialog.value.initial"
    :disabled="
      !pivotAndObjects.sparklineToolContext.value ||
      pivotAndObjects.sparklineToolContext.value.disabled
    "
    :failed="pivotAndObjects.sparklineDataOptions.failed.value"
    @confirm="pivotAndObjects.sparklineDataOptions.dialog.value.confirm"
    @close="pivotAndObjects.sparklineDataOptions.dialog.value.close"
  />
  <SparklineDialog
    v-if="pivotAndObjects.sparklineDialog.value"
    :key="pivotAndObjects.sparklineDialog.value.dialogId"
    :initial="pivotAndObjects.sparklineDialog.value.initial"
    :editing="pivotAndObjects.sparklineDialog.value.editing"
    :disabled="busy || !canUseSheetPermission(activeSheet, 'formatCells')"
    :error="pivotAndObjects.sparklineError.value"
    :failed="pivotAndObjects.sparklineFailed.value"
    :suspended="pivotAndObjects.pickingSparklineRange.value"
    :select-reference="pivotAndObjects.selectSparklineReference.value"
    @confirm="pivotAndObjects.sparklineDialog.value.confirm"
    @close="pivotAndObjects.sparklineDialog.value.close"
  />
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
