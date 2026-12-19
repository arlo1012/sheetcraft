import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import { canEditCell, canUseSheetPermission } from "@sheetcraft/core";
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import {
  getCellContent,
  getCellStyle,
  type CellAddress,
  type Sheet,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { DataValidationFeedback } from "../../modules/data-tools/useDataValidationInput";
import type { useFormulaEditorController } from "../../modules/formula-tools/useFormulaEditorController";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { useTextReviewController } from "../../modules/review-tools/useTextReviewController";
import type { useSheetImageActions } from "../../modules/sheet-images/useSheetImageActions";
import type { useWordProofreading } from "../../modules/text-proofreading/useWordProofreading";
import type { useWorkbookCsvActions } from "../../modules/workbook-csv/useWorkbookCsvActions";
import type { useWorkbookXlsxActions } from "../../modules/workbook-xlsx/useWorkbookXlsxActions";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import type { useWorkspaceCellFormatting } from "./useWorkspaceCellFormatting";
import type { useWorkspaceCharts } from "./useWorkspaceCharts";
import type { useWorkspaceFindAndGoTo } from "./useWorkspaceFindAndGoTo";
import type { useWorkspaceInsertCapture } from "./useWorkspaceInsertCapture";
import type { useWorkspacePageLayout } from "./useWorkspacePageLayout";
import type { useWorkspacePivotAndObjects } from "./useWorkspacePivotAndObjects";
import type { useWorkspaceShapeFormat } from "./useWorkspaceShapeFormat";

type WorkspaceInertStateOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getActiveAddress: () => CellAddress;
  getWorkbookRevision: () => number;
  isWorkspaceBusy: () => boolean;
  imageBusy: ComputedRef<boolean>;
  selectedPictureIds: Ref<string[]>;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  editTargetSheet: Ref<Sheet>;
  hyperlinkDraft: Ref<unknown>;
  protectionActions: ReturnType<typeof useProtectionController>;
  cellStyleActions: { modalOpen: Ref<boolean> };
  tableActions: { modalOpen: Ref<boolean> };
  cellFormatting: ReturnType<typeof useWorkspaceCellFormatting>;
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  charts: ReturnType<typeof useWorkspaceCharts>;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  shapeClipboardTransferConfirmation: Ref<unknown>;
  pictureAnnotation: Ref<unknown>;
  insertCapture: ReturnType<typeof useWorkspaceInsertCapture>;
  pageLayout: ReturnType<typeof useWorkspacePageLayout>;
  findAndGoTo: ReturnType<typeof useWorkspaceFindAndGoTo>;
  formulaEditor: ReturnType<typeof useFormulaEditorController>;
  formulaInsertVisible: Ref<boolean>;
  namesVisible: Ref<boolean>;
  imageActions: ReturnType<typeof useSheetImageActions>;
  textReview: Pick<ReturnType<typeof useTextReviewController>, "mode">;
  wordProofreading: ReturnType<typeof useWordProofreading>;
  xlsxActions: ReturnType<typeof useWorkbookXlsxActions>;
  csvActions: ReturnType<typeof useWorkbookCsvActions>;
  encryptDocumentVisible: Ref<boolean>;
  dataToolsModalOpen: ComputedRef<boolean>;
  modalValidationFeedback: ComputedRef<DataValidationFeedback | undefined>;
  pickingReferenceRange: ComputedRef<boolean>;
  pickingTableRange: Ref<boolean>;
  pickingProtectionRange: Ref<boolean>;
};

/** Owns workbook/sheet read-only & permission computeds, busy flags, and inert/blocked UI state. */
export function useWorkspaceInertState(options: WorkspaceInertStateOptions) {
  const themeDialogVisible = ref(false);
  const {
    cellFormatting,
    pivotAndObjects,
    charts,
    shapeFormat,
    insertCapture,
    pageLayout,
    findAndGoTo,
  } = options;

  const workbookTheme = computed(() => {
    void options.getWorkbookRevision();
    return options.getWorkbook().theme;
  });

  const workbookDateSystem = computed(() => {
    void options.getWorkbookRevision();
    return options.getWorkbook().dateSystem;
  });

  const workbookWatermarkPresets = computed(() => {
    void options.getWorkbookRevision();
    return options.getWorkbook().watermarkPresets;
  });

  const hasWorkbookStructurePassword = computed(() => {
    void options.getWorkbookRevision();
    return Boolean(options.getWorkbook().structurePassword);
  });

  const activeSheetName = computed(() => {
    void options.getWorkbookRevision();
    return options.getActiveSheet().name;
  });

  const activeSheetProtected = computed(() => {
    void options.getWorkbookRevision();
    return options.getActiveSheet().properties.protected;
  });

  const activeSheetFreezePanes = computed(() => {
    void options.getWorkbookRevision();
    return options.getActiveSheet().freezePanes;
  });

  const activeSheetDashboard = computed(() => {
    void options.getWorkbookRevision();
    return options.getActiveSheet().dashboard;
  });

  const activeCellContentValue = computed(() => {
    void options.getWorkbookRevision();
    return getCellContent(options.getActiveSheet(), options.getActiveAddress());
  });

  const activeCellAsText = computed(() => {
    void options.getWorkbookRevision();
    return isTextCellNumberFormat(
      getCellStyle(options.getActiveSheet(), options.getActiveAddress())?.numberFormat,
    );
  });

  const activeSheetCanEditObjects = computed(() => {
    void options.getWorkbookRevision();
    return canUseSheetPermission(options.getActiveSheet(), "editObjects");
  });

  const activeSheetCanSort = computed(() => {
    void options.getWorkbookRevision();
    return canUseSheetPermission(options.getActiveSheet(), "sort");
  });

  const activeSheetCanAutoFilter = computed(() => {
    void options.getWorkbookRevision();
    return canUseSheetPermission(options.getActiveSheet(), "autoFilter");
  });

  const activeSheetCanPivotTables = computed(() => {
    void options.getWorkbookRevision();
    return canUseSheetPermission(options.getActiveSheet(), "pivotTables");
  });

  const activeSheetCanFormatCells = computed(() => {
    void options.getWorkbookRevision();
    return canUseSheetPermission(options.getActiveSheet(), "formatCells");
  });

  const activeSheetCanEditActiveCell = computed(() => {
    void options.getWorkbookRevision();
    return canEditCell(options.getActiveSheet(), options.getActiveAddress());
  });

  const selectedPicturesEditable = computed(() => {
    void options.getWorkbookRevision();
    return canEditPictureSelection(options.getActiveSheet(), options.selectedPictureIds.value);
  });

  const protectedFormatting = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getActiveSheet();
    return sheet.properties.protected && !sheet.protection?.formatCells;
  });

  const hyperlinkInsertDisabled = computed(() => {
    void options.getWorkbookRevision();
    const sheet = options.getActiveSheet();
    return (
      options.isWorkspaceBusy() ||
      !canUseSheetPermission(sheet, "insertHyperlinks") ||
      !canEditCell(sheet, options.getActiveAddress())
    );
  });

  const objectEditDisabled = computed(() => {
    void options.getWorkbookRevision();
    return (
      options.isWorkspaceBusy() || !canUseSheetPermission(options.getActiveSheet(), "editObjects")
    );
  });

  function isPageThemeDisabled(): boolean {
    void options.getWorkbookRevision();
    return (
      options.isWorkspaceBusy() ||
      [...options.getWorkbook().sheets.values()].some((sheet) => sheet.properties.protected)
    );
  }

  const formulaReadOnly = computed(() => {
    void options.getWorkbookRevision();
    return !canEditCell(
      options.editTargetSheet.value,
      options.cellEditSession.state.owner?.address ?? options.getActiveAddress(),
    );
  });

  const workspaceBusy = computed(options.isWorkspaceBusy);
  const workspaceOrImageBusy = computed(() => workspaceBusy.value || options.imageBusy.value);

  const sheetToolsDisabled = computed(() => {
    void options.getWorkbookRevision();
    return workspaceBusy.value || options.getActiveSheet().properties.protected;
  });

  const axisToolsDisabled = computed(() => {
    void options.getWorkbookRevision();
    const { properties, protection } = options.getActiveSheet();
    return (
      workspaceBusy.value ||
      (properties.protected &&
        !protection?.formatRows &&
        !protection?.formatColumns &&
        !protection?.insertRows &&
        !protection?.insertColumns &&
        !protection?.deleteRows &&
        !protection?.deleteColumns)
    );
  });

  const sheetEditingBlocked = computed(
    () =>
      workspaceBusy.value ||
      !!cellFormatting.cellFormatSelection.value ||
      !!options.hyperlinkDraft.value ||
      (!!pivotAndObjects.editingCamera.value && !pivotAndObjects.pickingCameraRange.value) ||
      (!!pivotAndObjects.editingControl.value && !pivotAndObjects.pickingControlRange.value) ||
      (!!pivotAndObjects.editingPivot.value && !pivotAndObjects.pickingPivotRange.value) ||
      pivotAndObjects.pivotFieldSettingsOpen.value ||
      !!options.pictureAnnotation.value ||
      !!pivotAndObjects.viewingAttachment.value ||
      !!pivotAndObjects.mindMapEditor.value ||
      !!pivotAndObjects.flowchartEditor.value ||
      !!pivotAndObjects.insertingAttachment.value ||
      !!shapeFormat.editingDrawing.value ||
      !!options.shapeClipboardTransferConfirmation.value ||
      insertCapture.symbolVisible.value ||
      ((!!charts.editingChart.value || !!charts.chartSourceDialog.value) &&
        !charts.pickingChartRange.value) ||
      ((!!pivotAndObjects.sparklineDraft.value || !!pivotAndObjects.sparklineDates.dialog.value) &&
        !pivotAndObjects.pickingSparklineRange.value) ||
      options.cellStyleActions.modalOpen.value,
  );

  const gridAndStatusBarBlocked = computed(
    () =>
      sheetEditingBlocked.value ||
      !!pivotAndObjects.creatingDashboard.value ||
      (!!pivotAndObjects.editingDashboard.value && !pivotAndObjects.pickingDashboardRange.value) ||
      (options.tableActions.modalOpen.value && !options.pickingTableRange.value),
  );

  const formulaBarInert = computed(
    () =>
      sheetEditingBlocked.value ||
      !!findAndGoTo.findFormatDraft.value ||
      options.pickingReferenceRange.value ||
      !!shapeFormat.textBoxReferenceDialog.value ||
      options.tableActions.modalOpen.value ||
      options.dataToolsModalOpen.value ||
      options.formulaEditor.visible.value ||
      options.formulaInsertVisible.value ||
      !!options.modalValidationFeedback.value,
  );

  const gridInert: ComputedRef<boolean> = computed(
    () =>
      gridAndStatusBarBlocked.value ||
      insertCapture.recordingModal.value ||
      !!insertCapture.screenCapture.value ||
      !!options.imageActions.batchInsertion.value ||
      (!!options.protectionActions.dialog.value && !options.pickingProtectionRange.value) ||
      !!options.textReview.mode.value ||
      !!options.wordProofreading.panel.value ||
      options.encryptDocumentVisible.value ||
      options.xlsxActions.passwordRequired.value ||
      Boolean(options.xlsxActions.confirmation.value) ||
      Boolean(options.xlsxActions.feedback.value?.error) ||
      Boolean(options.csvActions.importPreview.value) ||
      Boolean(options.csvActions.feedback.value?.error) ||
      !!findAndGoTo.findFormatDraft.value ||
      options.dataToolsModalOpen.value ||
      (!!shapeFormat.textBoxReferenceDialog.value && !shapeFormat.pickingTextBoxReference.value) ||
      !!pivotAndObjects.sparklineDataOptions.dialog.value ||
      !!pivotAndObjects.sparklineAxisLimit.dialog.value ||
      options.formulaEditor.visible.value ||
      options.formulaInsertVisible.value ||
      pageLayout.printPreviewVisible.value ||
      pageLayout.backgroundConflictVisible.value ||
      themeDialogVisible.value ||
      pageLayout.watermarkVisible.value ||
      (pageLayout.pageSetupVisible.value && !pageLayout.pickingPageSetupRange.value) ||
      !!options.modalValidationFeedback.value,
  );

  watch(
    gridInert,
    (blocked) => {
      shapeFormat.shapeInteractionBlocked.value = blocked;
      if (blocked) shapeFormat.shapeCreation.cancel();
    },
    { immediate: true, flush: "sync" },
  );

  const ribbonInert = computed(
    () =>
      gridInert.value ||
      options.pickingReferenceRange.value ||
      !!cellFormatting.conditionalFormattingSelection.value ||
      options.namesVisible.value,
  );

  const statusBarInert = computed(
    () => gridAndStatusBarBlocked.value || !!shapeFormat.textBoxReferenceDialog.value,
  );

  return {
    themeDialogVisible,
    workbookTheme,
    workbookDateSystem,
    workbookWatermarkPresets,
    hasWorkbookStructurePassword,
    activeSheetName,
    activeSheetProtected,
    activeSheetFreezePanes,
    activeSheetDashboard,
    activeCellContentValue,
    activeCellAsText,
    activeSheetCanEditObjects,
    activeSheetCanSort,
    activeSheetCanAutoFilter,
    activeSheetCanPivotTables,
    activeSheetCanFormatCells,
    activeSheetCanEditActiveCell,
    selectedPicturesEditable,
    protectedFormatting,
    hyperlinkInsertDisabled,
    objectEditDisabled,
    isPageThemeDisabled,
    formulaReadOnly,
    workspaceBusy,
    workspaceOrImageBusy,
    sheetToolsDisabled,
    axisToolsDisabled,
    sheetEditingBlocked,
    gridAndStatusBarBlocked,
    formulaBarInert,
    gridInert,
    ribbonInert,
    statusBarInert,
  };
}
