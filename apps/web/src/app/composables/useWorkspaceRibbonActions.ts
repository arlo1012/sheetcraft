import { computed, nextTick, watch, type ComputedRef, type Ref } from "vue";
import type { CellStylePatch } from "@sheetcraft/core/style";
import type { Sheet, SheetProperties } from "@sheetcraft/core/workbook";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import type { useCellStylesController } from "../../modules/cell-styles/useCellStylesController";
import type { useFormulaToolsController } from "../../modules/formula-tools/useFormulaToolsController";
import { provideHomeToolActions } from "../../modules/home-tools/home-tool-actions";
import type { useHyperlinksController } from "../../modules/hyperlinks/useHyperlinksController";
import type { InsertToolbarActions } from "../../modules/insert-tools/components/InsertToolbar.vue";
import type { PageToolbarActions } from "../../modules/page-layout/components/PageToolbar.vue";
import type { PivotAnalysisToolbarActions } from "../../modules/pivot-tables/components/PivotAnalysisToolbar.vue";
import type { ReviewToolbarActions } from "../../modules/review-tools/components/ReviewToolbar.vue";
import type { useProtectionController } from "../../modules/review-tools/useProtectionController";
import type { useReviewController } from "../../modules/review-tools/useReviewController";
import type { useTextReviewExtension } from "../../modules/review-tools/useTextReviewExtension";
import type { PictureToolbarActions } from "../../modules/sheet-images/components/PictureToolbar.vue";
import type { usePictureAssetTools } from "../../modules/sheet-images/usePictureAssetTools";
import type { usePictureTools } from "../../modules/sheet-images/usePictureTools";
import type { useSheetImageActions } from "../../modules/sheet-images/useSheetImageActions";
import type { useTableStylesController } from "../../modules/table-styles/useTableStylesController";
import type { ViewToolbarActions } from "../../modules/view-tools/components/ViewToolbar.vue";
import type { SheetTabGroupActions } from "../../modules/workbook/components/WorkbookSheetTabs.vue";
import type {
  SheetTabActions,
  WorkbookViewActions,
} from "../../modules/workbook/workbook-status-bar-actions";
import type { useWorkbookXlsxActions } from "../../modules/workbook-xlsx/useWorkbookXlsxActions";
import type { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import type { useSpreadsheetWorkspaceController } from "./useSpreadsheetWorkspaceController";
import type { useWorkspaceCellFormatting } from "./useWorkspaceCellFormatting";
import type { useWorkspaceCharts } from "./useWorkspaceCharts";
import type { useWorkspaceInsertCapture } from "./useWorkspaceInsertCapture";
import type { useWorkspacePageLayout } from "./useWorkspacePageLayout";
import type { useWorkspacePictureFormat } from "./useWorkspacePictureFormat";
import type { useWorkspacePivotAndObjects } from "./useWorkspacePivotAndObjects";
import type { useWorkspaceShapeFormat } from "./useWorkspaceShapeFormat";
import type { useWorkspaceViewState } from "./useWorkspaceViewState";

type WorkspaceRibbonActionsOptions = {
  controller: ReturnType<typeof useSpreadsheetWorkspaceController>;
  viewState: ReturnType<typeof useWorkspaceViewState>;
  cellEditSession: ReturnType<typeof useCellEditSession>;
  isWorkspaceBusy: () => boolean;
  imageBusy: ComputedRef<boolean>;
  encryptDocumentVisible: Ref<boolean>;
  xlsxActions: ReturnType<typeof useWorkbookXlsxActions>;
  formulaTools: ReturnType<typeof useFormulaToolsController>;
  cellFormatting: ReturnType<typeof useWorkspaceCellFormatting>;
  cellStyleActions: ReturnType<typeof useCellStylesController>;
  tableActions: ReturnType<typeof useTableStylesController>;
  hyperlinkActions: ReturnType<typeof useHyperlinksController>;
  protectionActions: ReturnType<typeof useProtectionController>;
  reviewActions: ReturnType<typeof useReviewController>;
  textReview: Pick<ReturnType<typeof useTextReviewExtension>, "open" | "enabled">;
  pageLayout: ReturnType<typeof useWorkspacePageLayout>;
  setViewMode: ReturnType<typeof useWorkspacePageLayout>["setViewMode"];
  imageActions: ReturnType<typeof useSheetImageActions>;
  pictureTools: ReturnType<typeof usePictureTools>;
  pictureAssetTools: ReturnType<typeof usePictureAssetTools>;
  pictureFormat: ReturnType<typeof useWorkspacePictureFormat>;
  pivotAndObjects: ReturnType<typeof useWorkspacePivotAndObjects>;
  charts: ReturnType<typeof useWorkspaceCharts>;
  shapeFormat: ReturnType<typeof useWorkspaceShapeFormat>;
  insertCapture: ReturnType<typeof useWorkspaceInsertCapture>;
  applyCellOrSelectionStyle: (patch: CellStylePatch) => void;
  onSelectSheet: (sheetId: string) => void;
};

/** Assembles ribbon/status-bar toolbar action groups, document encryption handlers, sheet-property updates, and Home tool provides. */
export function useWorkspaceRibbonActions(options: WorkspaceRibbonActionsOptions) {
  const {
    controller,
    viewState,
    cellEditSession,
    encryptDocumentVisible,
    xlsxActions,
    formulaTools,
    cellFormatting,
    cellStyleActions,
    tableActions,
    hyperlinkActions,
    protectionActions,
    reviewActions,
    textReview,
    pageLayout,
    imageActions,
    pictureTools,
    pictureAssetTools,
    pictureFormat,
    pivotAndObjects,
    charts,
    shapeFormat,
    insertCapture,
  } = options;

  function openDocumentEncryption(): void {
    if (options.isWorkspaceBusy() || !cellEditSession.finish()) return;
    encryptDocumentVisible.value = true;
  }

  async function exportEncryptedDocument(password: string): Promise<void> {
    await xlsxActions.exportXlsx(password);
    if (
      xlsxActions.feedback.value?.key === "xlsx.feedback.exported" ||
      xlsxActions.confirmation.value === "export"
    )
      encryptDocumentVisible.value = false;
  }

  watch(controller.workbookGeneration, () => {
    encryptDocumentVisible.value = false;
  });

  function changeSheetProperties(payload: {
    sheetId: string;
    patch: Partial<SheetProperties>;
  }): void {
    if (!cellEditSession.finish()) return;
    if (payload.patch.protected !== undefined) {
      if (payload.sheetId !== controller.activeSheet.value.id) {
        controller.selectSheet(payload.sheetId);
        void nextTick(() => protectionActions.open("sheet"));
      } else protectionActions.open("sheet");
      return;
    }
    controller.updateSheetProperties(payload);
  }

  function insertPivot(chart: boolean): void {
    if (chart && pivotAndObjects.activePivot.value)
      charts.chartActions.insertPivot(pivotAndObjects.activePivot.value.id);
    else if (!pivotAndObjects.activePivot.value) pivotAndObjects.pivotActions.open(chart);
  }

  const canFillRows = computed(
    () =>
      controller.activeSelectionMode.value === "cells" &&
      controller.activeSelectionRange.value.start.row <
        controller.activeSelectionRange.value.end.row,
  );

  const canFillColumns = computed(
    () =>
      controller.activeSelectionMode.value === "cells" &&
      controller.activeSelectionRange.value.start.column <
        controller.activeSelectionRange.value.end.column,
  );

  async function fillFromDataToolbar(direction: FillDirection): Promise<void> {
    if (
      options.isWorkspaceBusy() ||
      options.imageBusy.value ||
      controller.formatPainterActive.value
    )
      return;
    if (!cellEditSession.finish()) return;
    const generation = controller.workbookGeneration.value;
    const sheetId = controller.activeSheet.value.id;
    await nextTick();
    if (
      generation !== controller.workbookGeneration.value ||
      sheetId !== controller.activeSheet.value.id
    )
      return;
    controller.fillSelection(direction);
    controller.focusCellEditor();
  }

  const pictureToolbarActions: PictureToolbarActions = {
    insertImage: imageActions.requestInsert,
    openFormat: (target) =>
      pictureFormat.openOwnedPictureFormat(
        undefined,
        controller.activeSheet.value,
        undefined,
        target,
      ),
    rotate: (turns) => viewState.sheetGridRef.value?.rotateImage(turns),
    flip: (axis) => viewState.sheetGridRef.value?.flipImage(axis),
    group: () => pictureFormat.performPictureGroup(),
    ungroup: () => pictureFormat.performPictureGroup(true),
    align: (action, reference) =>
      viewState.sheetGridRef.value?.arrangePictures(
        viewState.selectedPictureIds.value,
        action,
        reference,
      ),
    setAlignmentReference: (reference) => {
      viewState.pictureAlignmentReference.value = reference;
    },
    layer: pictureTools.layer,
    toggleSelectionPane: () => {
      pictureTools.paneVisible.value = !pictureTools.paneVisible.value;
    },
    compress: pictureFormat.pictureDialogs.openCompression,
    batchSize: pictureFormat.pictureDialogs.openBatchSize,
    exportPictures: pictureAssetTools.exportPictures,
    setPreviewOnDoubleClick: (value) => {
      viewState.picturePreviewOnDoubleClick.value = value;
    },
    printPictures: pictureAssetTools.printPictures,
  };

  const insertToolbarActions: InsertToolbarActions = {
    insertPivot,
    editPivot: () => pivotAndObjects.openPivotFields(),
    refreshPivot: pivotAndObjects.pivotActions.refresh,
    removePivot: pivotAndObjects.pivotActions.remove,
    insertControl: pivotAndObjects.controlActions.insert,
    insertMindMap: pivotAndObjects.mindMaps.open,
    insertFlowchart: pivotAndObjects.flowcharts.open,
    insertAttachment: pivotAndObjects.attachmentActions.requestInsert,
    insertDrawing: shapeFormat.drawingActions.insert,
    insertCamera: () => pivotAndObjects.cameraActions.open(),
    insertDashboard: pivotAndObjects.dashboards.openCreate,
    insertChart: charts.chartActions.insert,
    insertSparkline: pivotAndObjects.sparklineActions.open,
    insertSymbol: insertCapture.openSymbolDialog,
    recordScreen: insertCapture.openRecorder,
    captureScreen: insertCapture.insertScreenCapture,
    insertImage: imageActions.requestInsert,
    insertHyperlink: hyperlinkActions.edit,
    insertHeaderFooter: () =>
      pageLayout.openHeaderFooter({ section: "header", part: "center", variant: "odd" }),
    insertTable: tableActions.requestCreate,
    insertSlicer: pivotAndObjects.tableSlicers.open,
    manageTable: tableActions.openSettings,
  };

  const reviewToolbarActions: ReviewToolbarActions = {
    get textReviewEnabled() {
      return textReview.enabled.value;
    },
    encryptDocument: openDocumentEncryption,
    spelling: () => textReview.open("spelling"),
    convertText: (mode, scope) => textReview.open(mode, scope),
    editNote: () => reviewActions.edit(),
    deleteNotes: () => reviewActions.remove(),
    previousNote: () => reviewActions.step(-1),
    nextNote: () => reviewActions.step(1),
    toggleNote: reviewActions.toggleNote,
    showAllNotes: () => reviewActions.setAllNotesVisible(true),
    hideAllNotes: () => reviewActions.setAllNotesVisible(false),
    resetNoteBox: reviewActions.resetBox,
    newComment: () => reviewActions.openComment(),
    replyComment: () => reviewActions.openComment(),
    toggleCommentResolved: () => reviewActions.toggleCommentResolved(),
    deleteCommentThread: () => reviewActions.deleteCommentThread(),
    previousComment: () => reviewActions.stepComment(-1),
    nextComment: () => reviewActions.stepComment(1),
    toggleProtection: () => protectionActions.open("sheet"),
    toggleCellsLock: protectionActions.toggleCells,
    editableRanges: () => protectionActions.open("ranges"),
    toggleWorkbookProtection: () => protectionActions.open("workbook"),
  };

  const pageToolbarActions: PageToolbarActions = {
    setViewMode: options.setViewMode,
    change: pageLayout.changePageSetup,
    openSetup: pageLayout.openPageSetup,
    setPrintArea: pageLayout.setPrintAreaFromSelection,
    pageBreak: pageLayout.changePageBreak,
    printPreview: pageLayout.openPrintPreview,
  };

  const sheetTabActions: SheetTabActions & SheetTabGroupActions = {
    select: options.onSelectSheet,
    add: () => {
      if (cellEditSession.finish()) controller.addSheet();
    },
    duplicate: (sheetId) => {
      if (cellEditSession.finish()) controller.duplicateSheet(sheetId);
    },
    rename: controller.renameSheet,
    delete: (sheetId) => {
      if (cellEditSession.finish()) controller.deleteSheet(sheetId);
    },
    move: controller.moveSheet,
    updateProperties: changeSheetProperties,
    restore: (sheetId) => {
      if (cellEditSession.finish()) controller.restoreSheet(sheetId);
    },
    selectGroup: (sheetId, modifiers) => {
      if (!modifiers?.ctrlKey && !modifiers?.shiftKey) {
        controller.ungroupSheets();
        options.onSelectSheet(sheetId);
        return;
      }
      if (cellEditSession.finish()) controller.selectSheetGroup(sheetId, modifiers);
    },
    selectAll: () => {
      if (cellEditSession.finish()) controller.selectAllVisibleSheets();
    },
    ungroup: controller.ungroupSheets,
    hideMany: (sheetIds) => {
      if (cellEditSession.finish()) controller.hideGroupedSheets(sheetIds);
    },
    deleteMany: (sheetIds) => {
      if (cellEditSession.finish()) controller.deleteGroupedSheets(sheetIds);
    },
    colorMany: (sheetIds, tabColor) => {
      if (cellEditSession.finish()) controller.colorGroupedSheets(sheetIds, tabColor);
    },
  };

  const workbookViewActions: WorkbookViewActions = {
    setViewMode: options.setViewMode,
    setZoom: (value) => {
      viewState.zoom.value = value;
    },
    setEyeComfort: (enabled) => {
      viewState.eyeComfortEnabled.value = enabled;
    },
    toggleFullscreen: viewState.toggleFullscreen,
    fitSelection: controller.fitSelectionToViewport,
  };

  const viewToolbarActions: ViewToolbarActions = {
    setViewMode: options.setViewMode,
    freeze: controller.freeze,
    unfreeze: controller.unfreeze,
    toggleFullscreen: viewState.toggleFullscreen,
    fitSelection: controller.fitSelectionToViewport,
    toggleSplit: () => {
      if (cellEditSession.finish()) controller.toggleSplit();
    },
  };

  const pivotAnalysisActions: PivotAnalysisToolbarActions = {
    group: () => pivotAndObjects.pivotGrouping.open(),
    ungroup: () => pivotAndObjects.pivotGrouping.ungroup(),
    rename: (name) => {
      if (pivotAndObjects.activePivot.value)
        pivotAndObjects.pivotActions.update({ ...pivotAndObjects.activePivot.value, name });
    },
    settings: pivotAndObjects.openPivotFieldSettings,
    calculatedFields: () =>
      pivotAndObjects.pivotActions.openCalculatedFields(
        undefined,
        pivotAndObjects.pivotActiveField.value?.index,
      ),
    refresh: pivotAndObjects.pivotActions.refresh,
    source: pivotAndObjects.pivotActions.source,
    clear: pivotAndObjects.pivotActions.clear,
    move: pivotAndObjects.pivotActions.move,
    remove: () => pivotAndObjects.pivotActions.remove(true),
    convert: () => pivotAndObjects.pivotActions.remove(false),
    chart: pivotAndObjects.pivotActions.chart,
    insertSlicer: () =>
      pivotAndObjects.tableSlicers.openForPivot(pivotAndObjects.activePivot.value),
    fields: () => {
      pivotAndObjects.pivotFieldsVisible.value = !pivotAndObjects.pivotFieldsVisible.value;
    },
  };

  provideHomeToolActions({
    history: { undo: controller.undo, redo: controller.redo },
    format: {
      applyCellStyle: options.applyCellOrSelectionStyle,
      applyCellBorders: controller.applyCellBorders,
      updateBorderFormat: controller.updateBorderFormat,
      openCellFormat: cellFormatting.openCellFormat,
      activateFormatPainter: controller.activateFormatPainter,
      adjustIndent: controller.adjustIndent,
      adjustNumberFormatDecimals: controller.adjustNumberFormatDecimals,
      convertNumberType: controller.convertNumberType,
      mergeSelection: controller.mergeSelection,
      unmergeSelection: controller.unmergeSelection,
    },
    data: {
      autoSum: () => formulaTools.aggregate("SUM"),
      sortSelection: controller.sortSelection,
      applyFilter: controller.applyFilter,
      clearFilter: controller.clearFilter,
      freeze: controller.freeze,
      unfreeze: controller.unfreeze,
      toggleProtection: () => {
        const sheet: Sheet = controller.activeSheet.value;
        changeSheetProperties({
          sheetId: sheet.id,
          patch: { protected: !sheet.properties.protected },
        });
      },
    },
    conditionalFormatting: {
      open: cellFormatting.openConditionalFormatting,
      clear: cellFormatting.clearConditionalFormatRules,
    },
    cellStyles: cellStyleActions,
    tableStyles: tableActions,
    insertImage: imageActions.requestInsert,
    insertHyperlink: hyperlinkActions.edit,
    print: pageLayout.openPrintPreview,
  });

  return {
    openDocumentEncryption,
    exportEncryptedDocument,
    changeSheetProperties,
    insertPivot,
    canFillRows,
    canFillColumns,
    fillFromDataToolbar,
    pictureToolbarActions,
    insertToolbarActions,
    reviewToolbarActions,
    pageToolbarActions,
    sheetTabActions,
    workbookViewActions,
    viewToolbarActions,
    pivotAnalysisActions,
  };
}
