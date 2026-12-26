<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, provide, ref, watch } from "vue";
import { createWorkspaceExtensions } from "./workspace-extensions";
import { openOfficeMacroGrant } from "./office-macro-grant";
import type { MacroScope } from "../modules/automation/macro-scope";
import type { OpenPluginSelection } from "./selection-plugin-library";
import { useWorkspaceLayout, workspaceLayout } from "./composables/useWorkspaceLayout";
import WorkspaceLayoutBoundary from "../shared/sheet-view/WorkspaceLayoutBoundary.vue";
import WorkspaceLayoutRestore from "./hosts/WorkspaceLayoutRestore.vue";
import CompactSelectionStatistics from "../modules/workbook/components/CompactSelectionStatistics.vue";
import WorkspaceToolsMenu from "./hosts/WorkspaceToolsMenu.vue";
import type { AssistantPurpose } from "../modules/ai-assistant/assistant-selection";
import WorkspaceToolsHost, { type WorkspaceTool } from "./hosts/WorkspaceToolsHost.vue";
import {
  createSetSheetPageDecorationCommand,
  createSetSheetsWatermarkCommand,
  createSetWorkbookWatermarkPresetsCommand,
} from "@sheetcraft/core/commands";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import type { WorkspaceNotifier } from "../shared/runtime/workspace-runtime";
import { notifyWithTDesign } from "../shared/tdesign/feedback";
import { useAppI18n } from "../shared/i18n";
import type { AttachmentAssetStore } from "../shared/attachments/attachmentAssetStore";
import type { ImageAssetStore } from "../shared/image-assets/imageAssetStore";
import { useImageAssetUrls } from "../shared/image-assets/useImageAssetUrls";
import { SUPPORTED_IMAGE_FILE_ACCEPT } from "../shared/image-assets/supportedImageTypes";
import { useOfficePaletteExtension } from "../modules/office-palette/useOfficePaletteExtension";
import { workbookThemeKey, standardPaletteKey } from "../shared/color/workbook-theme-context";
import { useCellStylesController } from "../modules/cell-styles/useCellStylesController";
import { useDataToolsController } from "../modules/data-tools/useDataToolsController";
import { useFormulaEditorController } from "../modules/formula-tools/useFormulaEditorController";
import { useFormulaToolsController } from "../modules/formula-tools/useFormulaToolsController";
import { useHyperlinksController } from "../modules/hyperlinks/useHyperlinksController";
import { usePageDecorationActions } from "../modules/page-decorations/usePageDecorationActions";
import { usePageThemeController } from "../modules/page-layout/usePageThemeController";
import { useProtectionController } from "../modules/review-tools/useProtectionController";
import { useReviewController } from "../modules/review-tools/useReviewController";
import { useTextReviewExtension } from "../modules/review-tools/useTextReviewExtension";
import SheetGrid from "../modules/sheet-grid/components/SheetGrid.vue";
import SheetHorizontalScrollbar from "../modules/sheet-grid/components/SheetHorizontalScrollbar.vue";
import { usePictureAssetTools } from "../modules/sheet-images/usePictureAssetTools";
import { usePictureCellConversion } from "../modules/sheet-images/usePictureCellConversion";
import { usePictureTools } from "../modules/sheet-images/usePictureTools";
import { useSheetImageActions } from "../modules/sheet-images/useSheetImageActions";
import { useTableStylesController } from "../modules/table-styles/useTableStylesController";
import { useWordProofreading } from "../modules/text-proofreading/useWordProofreading";
import CsvFileFeedback from "../modules/workbook-csv/components/CsvFileFeedback.vue";
import { useWorkbookCsvActions } from "../modules/workbook-csv/useWorkbookCsvActions";
import WorkbookFileFeedback from "../modules/workbook-persistence/components/WorkbookFileFeedback.vue";
import { useWorkbookFileActions } from "../modules/workbook-persistence/useWorkbookFileActions";
import type { WorkbookStore } from "../modules/workbook-persistence/workbookStore";
import XlsxFileFeedback from "../modules/workbook-xlsx/components/XlsxFileFeedback.vue";
import { useWorkbookXlsxActions } from "../modules/workbook-xlsx/useWorkbookXlsxActions";
import WorkbookFormulaBar from "../modules/workbook/components/WorkbookFormulaBar.vue";
import WorkbookStatusBar from "../modules/workbook/components/WorkbookStatusBar.vue";
import { useWorkspaceSession } from "./composables/useWorkspaceSession";
import { useWorkspaceCellErrorBridge } from "./composables/useWorkspaceCellErrorBridge";
import { useWorkspaceCellFormatting } from "./composables/useWorkspaceCellFormatting";
import { useWorkspaceCharts } from "./composables/useWorkspaceCharts";
import { useWorkspaceEquationEditing } from "./composables/useWorkspaceEquationEditing";
import { useWorkspaceFindAndGoTo } from "./composables/useWorkspaceFindAndGoTo";
import { useWorkspaceGridBridge } from "./composables/useWorkspaceGridBridge";
import { useWorkspaceInertState } from "./composables/useWorkspaceInertState";
import { useWorkspaceInsertCapture } from "./composables/useWorkspaceInsertCapture";
import { useWorkspacePageLayout } from "./composables/useWorkspacePageLayout";
import { useWorkspacePictureFormat } from "./composables/useWorkspacePictureFormat";
import { useWorkspacePivotAndObjects } from "./composables/useWorkspacePivotAndObjects";
import { useWorkspaceRangePickers } from "./composables/useWorkspaceRangePickers";
import { useWorkspaceRibbonActions } from "./composables/useWorkspaceRibbonActions";
import { useWorkspaceShapeClipboard } from "./composables/useWorkspaceShapeClipboard";
import { useWorkspaceShapeFormat } from "./composables/useWorkspaceShapeFormat";
import WorkspaceDataDialogsHost from "./hosts/WorkspaceDataDialogsHost.vue";
import WorkspaceFormattingAndPageDialogsHost from "./hosts/WorkspaceFormattingAndPageDialogsHost.vue";
import WorkspaceInsertAndObjectsDialogsHost from "./hosts/WorkspaceInsertAndObjectsDialogsHost.vue";
import WorkspaceReviewAndProtectionDialogsHost from "./hosts/WorkspaceReviewAndProtectionDialogsHost.vue";
import WorkspaceRibbonSlotsHost from "./hosts/WorkspaceRibbonSlotsHost.vue";
import WorkspaceSidePanesHost from "./hosts/WorkspaceSidePanesHost.vue";

const SheetCommentThreadPreview = defineAsyncComponent(
  () => import("../modules/review-tools/components/SheetCommentThreadPreview.vue"),
);
const DashboardPanel = defineAsyncComponent(
  () => import("../modules/dashboards/DashboardPanel.vue"),
);
const RangeReferencePicker = defineAsyncComponent(
  () => import("../shared/range-reference/RangeReferencePicker.vue"),
);
const CsvImportDialog = defineAsyncComponent(
  () => import("../modules/workbook-csv/components/CsvImportDialog.vue"),
);

const props = defineProps<{
  notify?: WorkspaceNotifier;
  workbookStore?: WorkbookStore;
  imageAssetStore?: ImageAssetStore;
  attachmentAssetStore?: AttachmentAssetStore;
}>();

const {
  controller,
  runtime: workspaceRuntime,
  viewState,
  assetStore,
  attachmentAssetStore,
  persistence,
  cellEditSession,
} = useWorkspaceSession({
  workbookStore: props.workbookStore,
  imageAssetStore: props.imageAssetStore,
  attachmentAssetStore: props.attachmentAssetStore,
  isFileBusy: () => fileBusy.value || xlsxBusy.value || csvBusy.value,
  notify: (level, message) => (props.notify ?? notifyWithTDesign)(level, message),
});
const { isBusy: isWorkspaceBusy, notify } = workspaceRuntime;
const { error: saveError } = persistence;
const {
  session,
  executeCommand,
  applyExtensionEdit,
  selectionDragging,
  recalculate,
  workbookRevision,
  structureRevision,
  workbookGeneration,
  historyRevision,
  canUndo,
  canRedo,
  getSheetMutationDelta,
  focusCellEditor,
  handleFormulaReferenceKeydown,
  t,
  activeSheet,
  sheets,
  activeSheetViewState,
  activeAddress,
  activeAddressLabel,
  activeCellInput,
  activeSelectionRange,
  activeSelectionMode,
  activeSheetEvaluator,
  formatPainterActive,
  activeSelectionSummary,
  setSelectionDragging,
  activeValidationInfo,
  validationFeedback,
  acceptValidationInput,
  dismissValidationInput,
  commitCell,
  commitCellValue,
  setCellImage,
  setFloatingImage,
  pasteCells,
  moveAxis,
  applyCellStyle,
  convertNumberType,
  captureCellFormatSelection,
  captureConditionalFormattingSelection,
  setConditionalFormats,
  setConditionalFormatsForSheets,
  clearConditionalFormats,
  applyCellFormat,
  groupedSheetIds,
  selectSheet,
  navigateToAddress,
  undo,
  redo,
  clearGridClipboard,
  flushPendingGridEdit,
  hasPendingGridEdit,
  scrollGridHorizontally,
} = controller;

const {
  formulaBarRef,
  findDialogVisible,
  findDialogRef,
  findMode,
  selectedPictureId,
  selectedPictureIds,
  selectedOwnedPicturePath,
  pictureOwnerGeneration,
  sheetGridRef,
} = viewState;

const hyperlinkActions = useHyperlinksController({
  notify,
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getGeneration: () => workbookGeneration.value,
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  navigate: (sheetId, address) => {
    selectSheet(sheetId);
    void nextTick(() => navigateToAddress(formatCellAddress(address)));
  },
  openExternal: (target) => {
    window.open(target, "_blank", "noopener,noreferrer");
  },
  focus: focusCellEditor,
});

const protectionActions = useProtectionController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getRange: () => activeSelectionRange.value,
  getRevision: () => workbookRevision.value,
  getGeneration: () => workbookGeneration.value,
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
});

const reviewActions = useReviewController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  navigate: (address) => navigateToAddress(formatCellAddress(address)),
  focus: focusCellEditor,
});

const textActions = {
  getWorkbook: workspaceRuntime.getWorkbook,
  getSheet: workspaceRuntime.getActiveSheet,
  getSelection: workspaceRuntime.getSelectionRange,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
};
const textReview = useTextReviewExtension({
  ...textActions,
  t,
  notifyError: (message) => notify("error", message),
  focus: focusCellEditor,
});

const wordProofreading = useWordProofreading({
  ...textActions,
  navigateToCell: (sheetId, address) => {
    if (activeSheet.value.id !== sheetId) selectSheet(sheetId);
    void nextTick(() => navigateToAddress(formatCellAddress(address)));
  },
});

const cellStyleActions = useCellStylesController({
  notify,
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () => isWorkspaceBusy() || activeSheet.value.properties.protected,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  focus: focusCellEditor,
});

const tableActions = useTableStylesController({
  notify,
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  focus: focusCellEditor,
});

const pageLayout = useWorkspacePageLayout({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  getSelectionRange: () => activeSelectionRange.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionMode: () => activeSelectionMode.value,
  isBusy: isWorkspaceBusy,
  flushPendingEdit: () => sheetGridRef.value?.flushPendingEdit() !== false,
  executeCommand,
  focusCellEditor,
  getDecorations: () => decorations,
  showImageFeedback: viewState.showImageFeedback,
  t,
});
const { setViewMode } = pageLayout;

const { locale } = useAppI18n();
const pageThemeController = usePageThemeController({
  isBusy: () => inertState.isPageThemeDisabled(),
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  focus: focusCellEditor,
});

const decorations = usePageDecorationActions({
  assetStore,
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => workbookGeneration.value,
  flushPendingEdits: () => cellEditSession.finish(),
  setDecoration: (sheetId, decoration) =>
    executeCommand(createSetSheetPageDecorationCommand(sheetId, decoration)),
  setWatermarks: (sheetIds, watermark, presets) =>
    executeCommand(createSetSheetsWatermarkCommand(sheetIds, watermark, presets)),
  setPresets: (presets) => executeCommand(createSetWorkbookWatermarkPresetsCommand(presets)),
});
watch(pageLayout.watermarkVisible, (visible) => {
  if (!visible) decorations.cancelWatermark();
});
watch(decorations.feedback, (feedback) => {
  if (feedback) notify("error", t(`pageDecoration.${feedback}`));
});

const {
  urls: imageAssetUrls,
  sizes: imageAssetSizes,
  loading: loadingImageAssetIds,
  missing: missingImageAssetIds,
} = useImageAssetUrls(
  () => session.workbook,
  assetStore,
  () => structureRevision.value,
);

const pictureCellConversion = usePictureCellConversion({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => pictureOwnerGeneration.value,
  getSelectedIds: () => selectedPictureIds.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  flushPendingEdits: () =>
    cellEditSession.finish() && (sheetGridRef.value?.applyPendingPictureCrop() ?? true),
  apply: controller.convertFloatingImageToCell,
  onApplied: (address) => {
    sheetGridRef.value?.selectFloatingImage(null);
    navigateToAddress(formatCellAddress(address));
  },
});

const imageActions = useSheetImageActions({
  assetStore,
  execute: (command) => {
    const oldIds = new Set(activeSheet.value.floatingImages.map((image) => image.id));
    const result = executeCommand(command);
    if (
      (command.type === "setSheetFloatingImages" || command.type === "insertPictureBatch") &&
      command.sheetId === activeSheet.value.id
    ) {
      const added = activeSheet.value.floatingImages
        .filter((image) => !oldIds.has(image.id))
        .map((image) => image.id);
      if (added.length) void nextTick(() => sheetGridRef.value?.selectFloatingImages(added));
    }
    return result;
  },
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => pictureOwnerGeneration.value,
  getAddress: () => activeAddress.value,
  getRange: () => activeSelectionRange.value,
  getSelectedIds: () => selectedPictureIds.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  getFrameContext: () => sheetGridRef.value?.getPictureFrameContext(activeSheet.value),
  flushPendingEdits: () => cellEditSession.finish(),
  setCellImage,
  setFloatingImage: (image, sheetId) => {
    const changed = setFloatingImage(image, sheetId);
    if (changed && activeSheet.value.id === sheetId)
      void nextTick(() => sheetGridRef.value?.selectFloatingImage(image.id));
    return changed;
  },
  convertCellImageToFloating: controller.convertCellImageToFloating,
});
const pictureCellOverwriteConfirmation = computed(
  () => imageActions.insertionConfirmation.value ?? pictureCellConversion.confirmation.value,
);
watch(
  imageActions.insertionConfirmation,
  (confirmation) => {
    if (confirmation) pictureCellConversion.confirmation.value = null;
  },
  { flush: "sync" },
);
watch(
  pictureCellConversion.confirmation,
  (confirmation) => {
    if (confirmation) imageActions.cancelPending();
  },
  { flush: "sync" },
);
watch(
  imageActions.feedback,
  (key) => {
    if (key) viewState.showImageFeedback(key);
  },
  { flush: "sync" },
);

const pivotAndObjectsController = useWorkspacePivotAndObjects({
  runtime: workspaceRuntime,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getActiveTable: () => tableActions.activeTable.value,
  customPivotTableStyles: tableActions.customPivotStyles,
  getSelectedShapeObjectPaths: () => selectedShapeObjectPaths.value,
  workbookGeneration,
  workbookRevision,
  isBusy: isWorkspaceBusy,
  flushCellEdit: () => cellEditSession.finish(),
  executeCommand,
  selectSheet,
  navigateToCell: (address) => {
    sheetGridRef.value?.navigateToCell(address);
  },
  selectDrawing: (id) => {
    sheetGridRef.value?.selectDrawing(id);
  },
  selectShapeObjects: (paths) => {
    sheetGridRef.value?.selectShapeObjects(paths);
  },
  attachmentAssetStore,
  t,
});

const chartsController = useWorkspaceCharts({
  runtime: workspaceRuntime,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  selectedChartId: pivotAndObjectsController.selectedChartId,
  isBusy: isWorkspaceBusy,
  flushCellEdit: () => cellEditSession.finish(),
  flushGridOrCellEdit: () => sheetGridRef.value?.flushPendingEdit() ?? cellEditSession.finish(),
  executeCommand,
  selectSheet,
  selectDrawing: (drawingId) => sheetGridRef.value?.selectDrawing(drawingId),
  openPivotFields: pivotAndObjectsController.openPivotFields,
  t,
});

watch(
  [activeSheet, workbookGeneration],
  () => {
    pivotAndObjectsController.selectedChartId.value = null;
    pivotAndObjectsController.selectedSlicerId.value = null;
    chartsController.chartFormatPaneVisible.value = false;
    chartsController.chartFormatTarget.value = { kind: "chart" };
  },
  { flush: "sync" },
);
watch(workbookGeneration, () => {
  drawingActions.close();
  insertCapture.symbolDialog.value = undefined;
});

const insertCapture = useWorkspaceInsertCapture({
  notify,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  getActiveAddress: () => activeAddress.value,
  getActiveCellInput: () => activeCellInput.value,
  cellEditSession,
  isBusy: isWorkspaceBusy,
  isImageBusy: () => imageBusy.value,
  focusCellEditor,
  focusFormulaBarOrGrid: viewState.focusFormulaBarOrGrid,
  pasteFloatingImage: (file, address) => imageActions.pasteImageFile(file, "floating", address),
  insertRecordingAttachment: (file) =>
    Boolean(pivotAndObjectsController.attachmentActions.requestInsert("icon", file)),
  t,
});

// The note editor owns its draft until the user saves or cancels it.
function flushPendingEdits(): boolean {
  return !reviewActions.draft.value && cellEditSession.finish() && flushPendingGridEdit();
}
function hasPendingEdits(): boolean {
  return !!reviewActions.draft.value || cellEditSession.hasPendingEdit() || hasPendingGridEdit();
}

const fileActions = useWorkbookFileActions({
  ownsSaveShortcut: () => !workspaceTool.value,
  persistence,
  assetStore,
  attachmentAssetStore,
  getWorkbook: () => session.workbook,
  flushPendingEdits,
  hasPendingEdits,
  isBlocked: () =>
    xlsxActions.busy.value ||
    xlsxActions.passwordRequired.value ||
    xlsxActions.confirmation.value !== undefined ||
    csvActions.busy.value ||
    csvActions.importPreview.value !== undefined,
});
const { busy: fileBusy } = fileActions;

const xlsxActions = useWorkbookXlsxActions({
  dashboardLabels: () => ({
    records: t("dashboard.records"),
    blank: t("dashboard.blank"),
    noSource: t("dashboard.noSource"),
  }),
  assetStore,
  persistence,
  getWorkbook: () => session.workbook,
  getRevision: () => workbookRevision.value,
  flushPendingEdits,
  hasPendingEdits,
  isBlocked: () =>
    fileBusy.value ||
    fileActions.confirmation.value !== undefined ||
    imageBusy.value ||
    csvActions.busy.value ||
    csvActions.importPreview.value !== undefined,
});
const { busy: xlsxBusy } = xlsxActions;

const csvActions = useWorkbookCsvActions({
  persistence,
  getWorkbook: () => session.workbook,
  getRevision: () => workbookRevision.value,
  executeCommand,
  flushPendingEdits,
  hasPendingEdits,
  locale: () => locale.value,
  isBlocked: () =>
    fileBusy.value ||
    fileActions.confirmation.value !== undefined ||
    imageBusy.value ||
    xlsxBusy.value ||
    xlsxActions.confirmation.value !== undefined ||
    xlsxActions.passwordRequired.value,
});
const { busy: csvBusy } = csvActions;

watch(xlsxActions.feedback, (next) => {
  if (!next) return;
  if (next.error) {
    viewState.encryptDocumentVisible.value = false;
  } else {
    notify("success", t(next.key));
  }
});
watch(csvActions.feedback, (next) => {
  if (next && !next.error) {
    notify("success", t(next.key));
  }
});

const shapeFormatController = useWorkspaceShapeFormat({
  runtime: workspaceRuntime,
  shapeObjectFormatPaneRef: viewState.shapeObjectFormatPaneRef,
  assetStore,
  locale,
  imageAssetUrls,
  imageAssetSizes,
  getShapeMetrics: (sheet) => sheetGridRef.value?.getShapeFrameContext?.(sheet)?.metrics,
  getDrawingLayout: (sheet) => sheetGridRef.value?.getDrawingLayout(sheet),
  flushPendingEdit: () => sheetGridRef.value?.flushPendingEdit() ?? cellEditSession.finish(),
  flushPendingCellEdit: () =>
    sheetGridRef.value?.flushPendingCellEdit() ?? cellEditSession.finish(),
  flushPendingShapeTextEdit: () => sheetGridRef.value?.flushPendingShapeTextEdit(),
  selectDrawing: (id) => {
    sheetGridRef.value?.selectDrawing(id);
  },
  selectShapeObjects: (paths) => sheetGridRef.value?.selectShapeObjects(paths) ?? false,
  onRootDrawingSelectionChanged: (id) => {
    if (pivotAndObjectsController.selectedChartId.value !== id) {
      chartsController.chartFormatPaneVisible.value = false;
      chartsController.chartFormatTarget.value = { kind: "chart" };
    }
    pivotAndObjectsController.selectedChartId.value = activeSheet.value.drawings?.some(
      (node) => node.id === id && node.kind === "chart",
    )
      ? id
      : null;
    pivotAndObjectsController.selectedSlicerId.value = activeSheet.value.drawings?.some(
      (node) => node.id === id && node.kind === "slicer",
    )
      ? id
      : null;
  },
  t,
});
const {
  drawingActions,
  shapeGroupFormatPane,
  shapeConnectorFormatPane,
  shapeTextEdit,
  shapePaintAssets,
  shapeInteractionBlocked,
  shapeCreation,
  selectedShapeObjectPaths,
  shapeRibbonFormat,
  textBoxReferencePickerCallbacks,
} = shapeFormatController;

const equationEditing = useWorkspaceEquationEditing({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  getActiveAddress: () => activeAddress.value,
  getMetrics: () => sheetGridRef.value?.getShapeFrameContext?.(activeSheet.value)?.metrics,
  isBusy: isWorkspaceBusy,
  flush: () =>
    sheetGridRef.value
      ? sheetGridRef.value.flushPendingShapeTextEdit() && sheetGridRef.value.flushPendingCellEdit()
      : cellEditSession.finish(),
  executeCommand,
  getEquationName: () => t("equation.equation"),
  loadFailed: () => notify("warning", t("extensions.unavailable")),
  closeCompetingDrawingsAndPanes: () => {
    drawingActions.close();
    shapeFormatController.shapeFormatPane.close();
    shapeGroupFormatPane.close();
    shapeConnectorFormatPane.close();
  },
  editGroupLeafDrawing: drawingActions.editGroupLeaf,
});
const { equationEdit, equationPlaceholdersHidden } = equationEditing;

workspaceRuntime.coordinator.registerEditParticipant({
  id: "shape-text",
  priority: 30,
  isActive: () => Boolean(shapeTextEdit.snapshot.value),
  flush: () => sheetGridRef.value?.flushPendingShapeTextEdit() ?? true,
});
workspaceRuntime.coordinator.registerEditParticipant({
  id: "equation",
  priority: 25,
  isActive: () => Boolean(equationEdit.snapshot.value),
  flush: () => sheetGridRef.value?.flushPendingEquationEdit() ?? true,
});
workspaceRuntime.coordinator.registerEditParticipant({
  id: "picture-crop",
  priority: 20,
  isActive: () => sheetGridRef.value?.hasActivePictureCrop() ?? false,
  flush: () => sheetGridRef.value?.applyPendingPictureCrop() ?? true,
});

const shapeClipboardController = useWorkspaceShapeClipboard({
  notify,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  workbookGeneration,
  workbookRevision,
  getDocumentRevision: () => historyRevision.value,
  locale,
  getShapeMetrics: (sheet) => sheetGridRef.value?.getShapeFrameContext(sheet)?.metrics,
  getSelectedShapeObjects: () =>
    sheetGridRef.value?.getSelectedShapeObjects() ?? selectedShapeObjectPaths.value,
  getShapeObjectSelectionRevision: () => sheetGridRef.value?.getShapeObjectSelectionRevision(),
  selectShapeObjects: (paths) => sheetGridRef.value?.selectShapeObjects(paths) ?? false,
  isBusy: isWorkspaceBusy,
  isWordArtBusy: () => isWorkspaceBusy() || shapeInteractionBlocked.value,
  isShapeTextEditing: () => Boolean(shapeTextEdit.snapshot.value),
  flushPendingEdit: () => sheetGridRef.value?.flushPendingEdit() ?? cellEditSession.finish(),
  executeCommand,
  prepareDrawing: (sheet, metrics, next, owner, forest) =>
    shapeFormatController.prepareWorkspaceDrawing(
      sheet,
      metrics,
      next,
      owner,
      forest,
      "preserve-geometry",
    ),
  getShapePaintAssetSize: shapeFormatController.getShapePaintAssetSize,
  drawingActions,
  shapeCreation,
  startShapeTextEdit: shapeFormatController.startShapeTextEdit,
  t,
});
const { shapeClipboard, wordArtInsertHandler } = shapeClipboardController;
workspaceRuntime.coordinator.registerClipboardOwner(
  "shape",
  shapeClipboardController.clearCompetingShapeClipboard,
);

const pictureAssetTools = usePictureAssetTools({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => pictureOwnerGeneration.value,
  getSelectedIds: () => selectedPictureIds.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  assetStore,
  getFrameContext: () => sheetGridRef.value?.getPictureFrameContext?.(activeSheet.value),
  isBusy: () => isWorkspaceBusy() || imageActions.busy.value,
  execute: executeCommand,
  feedback: (key, error) => {
    notify(error ? "error" : "success", t(key));
  },
});
const imageBusy = computed(() => imageActions.busy.value || pictureAssetTools.busy.value);
const pictureTools = usePictureTools({
  getSheet: () => activeSheet.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  selectedIds: selectedPictureIds,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  execute: executeCommand,
  getFrameContext: () => sheetGridRef.value?.getPictureFrameContext?.(activeSheet.value),
});

const ribbonHostRef = ref<InstanceType<typeof WorkspaceRibbonSlotsHost> | null>(null);
const pictureFormat = useWorkspacePictureFormat({
  runtime: workspaceRuntime,
  pictureFormatComponentRef: viewState.pictureFormatComponentRef,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookRevision: () => workbookRevision.value,
  getPictureOwnerGeneration: () => pictureOwnerGeneration.value,
  selectedPictureId,
  selectedPictureIds,
  selectedOwnedPicturePath,
  selectedPicture: viewState.selectedPicture,
  imageAssetUrls,
  assetStore,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  isPageLayoutMode: () => pageLayout.activeViewMode.value === "page-layout",
  isPictureInteractionBlocked: () =>
    inertState.gridInert.value ||
    imageBusy.value ||
    cellEditSession.state.active ||
    cellEditSession.state.composing ||
    Boolean(shapeTextEdit.snapshot.value) ||
    Boolean(equationEdit.snapshot.value),
  isEffectsFocusReturnBlocked: () =>
    inertState.gridInert.value ||
    imageBusy.value ||
    Boolean(rangePickers.activeRangePicker.value) ||
    cellEditSession.state.active ||
    cellEditSession.state.composing ||
    Boolean(shapeTextEdit.snapshot.value) ||
    Boolean(equationEdit.snapshot.value) ||
    (sheetGridRef.value?.hasActivePictureCrop() ?? false),
  getGridToken: () => sheetGridRef.value,
  selectFloatingImages: (ids) => sheetGridRef.value?.selectFloatingImages(ids),
  getPictureSelectionFocusTarget: (ids, owner) =>
    sheetGridRef.value?.getPictureSelectionFocusTarget(ids, owner),
  focusOwnedPictureSelection: (ids, owner) =>
    sheetGridRef.value?.focusOwnedPictureSelection(ids, owner),
  getEffectsTrigger: (mode) => ribbonHostRef.value?.getEffectsTrigger(mode) ?? null,
  showImageFeedback: viewState.showImageFeedback,
  getPictureFrameContext: (sheet) => sheetGridRef.value?.getPictureFrameContext?.(sheet),
  applyPendingPictureCrop: () => sheetGridRef.value?.applyPendingPictureCrop(),
  canCropPicture: () => sheetGridRef.value?.canCropPicture() ?? false,
  cropImage: () => sheetGridRef.value?.cropImage() ?? false,
  canPreviewPicture: () => sheetGridRef.value?.canPreviewPicture() ?? false,
  previewSelectedPicture: () => sheetGridRef.value?.previewSelectedPicture() ?? false,
  finishCellEdit: () => cellEditSession.finish(),
  setFloatingImage,
  pictureTools,
  pictureAssetTools,
  pictureCellConversion,
  imageActions,
  t,
});
const { pictureEffectsFocusReturn, selectedOwnedPictureLeaf, pictureSourceRibbonOwner } =
  pictureFormat;
workspaceRuntime.coordinator.registerPane("pictureSelection", () => {
  pictureTools.paneVisible.value = false;
});
watch(
  () => pictureTools.paneVisible.value,
  (visible) => {
    if (visible) workspaceRuntime.coordinator.notifyPaneOpened("pictureSelection");
  },
  { flush: "sync" },
);

const formulaTools = useFormulaToolsController({
  notify,
  getWorkbook: () => session.workbook,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  getSelection: () => ({
    address: activeAddress.value,
    range: activeSelectionRange.value,
  }),
  getSheetEvaluator: () => activeSheetEvaluator.value,
  editSession: cellEditSession,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  execute: executeCommand,
  focusFormulaBar: viewState.focusFormulaBarOrGrid,
  onNavigateWatchTarget: ({ sheetId, address }) => {
    if (sheetId !== activeSheet.value.id) onSelectSheet(sheetId);
    void nextTick(() => sheetGridRef.value?.navigateToCell(address));
  },
  recalculate,
});

const dataTools = useDataToolsController({
  notify,
  getWorkbook: () => session.workbook,
  getSelection: () => ({
    address: activeAddress.value,
    range: activeSelectionRange.value,
    mode: activeSelectionMode.value,
  }),
  getSheetEvaluator: () => activeSheetEvaluator.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  navigateToCell: (sheetId, address) => {
    if (activeSheet.value.id !== sheetId) selectSheet(sheetId);
    void nextTick(() => navigateToAddress(formatCellAddress(address)));
  },
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  execute: (command) => {
    const changed = executeCommand(command);
    if (changed) clearGridClipboard();
    return changed;
  },
  flush: () => cellEditSession.finish(),
  focusSheet: focusCellEditor,
  recalculate,
});

const findAndGoTo = useWorkspaceFindAndGoTo({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getActiveAddress: () => activeAddress.value,
  cellEditSession,
  workbookFind: controller.workbookFind,
  workbookGoTo: controller.workbookGoTo,
  findDialogVisible,
  findDialogRef,
  findMode,
  isShortcutBlocked: () =>
    Boolean(workspaceTool.value) ||
    formulaEditor.visible.value ||
    formulaInsertVisible.value ||
    Boolean(rangePickers.activeRangePicker.value) ||
    Boolean(cellFormatSelection.value),
});

const formulaInsertVisible = ref(false);
function closeFormulaInsert(): void {
  formulaInsertVisible.value = false;
  void nextTick(viewState.focusFormulaBarOrGrid);
}
function insertFunctionFromBar(name: string): void {
  formulaTools.insertFunction(name);
  closeFormulaInsert();
}
const formulaEditor = useFormulaEditorController({
  getWorkbook: () => session.workbook,
  getRevision: () => workbookRevision.value,
  getAddress: () => activeAddress.value,
  editSession: cellEditSession,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  focusFormulaBar: viewState.focusFormulaBarOrGrid,
});
watch(workbookGeneration, () => {
  formulaEditor.reset();
  formulaInsertVisible.value = false;
  formulaTools.namesVisible.value = false;
  formulaTools.recentFunctions.value = [];
});

watch(workbookGeneration, () => cellEditSession.cancel(), { flush: "sync" });
const cellFormatting = useWorkspaceCellFormatting({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getSheets: () => sheets.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  isBusy: isWorkspaceBusy,
  cellEditSession,
  selectSheet,
  focusCellEditor,
  captureCellFormatSelection,
  applyCellFormat,
  captureConditionalFormattingSelection,
  setConditionalFormats,
  setConditionalFormatsForSheets,
  clearConditionalFormats,
});
const { cellFormatSelection } = cellFormatting;

const cellErrorBridge = useWorkspaceCellErrorBridge({
  getMutationDelta: controller.getSheetMutationDelta,
  getCalculationRevision: () => controller.calculationRevision.value,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getActiveCellInput: () => activeCellInput.value,
  getWorkbookRevision: () => workbookRevision.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  cellEditSession,
  getCellDisplayStyle: (address) => viewState.activeSheetDisplay.value.getCellStyle(address),
  applyCellStyle,
  convertNumberType,
  commitCellValue,
  executeCommand,
  recalculate,
  validationFeedback,
  acceptValidationInput,
  dismissValidationInput,
  navigateToRanges: (ranges) => {
    sheetGridRef.value?.navigateToRanges(ranges);
  },
  navigateToCell: (address) => {
    sheetGridRef.value?.navigateToCell(address);
  },
  focusCellEditor,
  focusFormulaBarOrGrid: viewState.focusFormulaBarOrGrid,
  t,
});

const rangePickers = useWorkspaceRangePickers({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  editSessionId: cellEditSession.id,
  selectSheet,
  tableModalOpen: tableActions.modalOpen,
  protectionDialog: protectionActions.dialog,
  namesVisible: formulaTools.namesVisible,
  duplicateErrorOptionsVisible: cellErrorBridge.duplicateErrorOptionsVisible,
  dataTools,
  pivotAndObjects: pivotAndObjectsController,
  charts: chartsController,
  shapeFormat: shapeFormatController,
  textBoxReferencePickerCallbacks,
  pageLayout,
  findAndGoTo,
  cellFormatting,
  t,
});

const inertState = useWorkspaceInertState({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  getWorkbookRevision: () => workbookRevision.value,
  isWorkspaceBusy,
  imageBusy,
  selectedPictureIds,
  cellEditSession,
  editTargetSheet: formulaTools.editTargetSheet,
  hyperlinkDraft: hyperlinkActions.draft,
  protectionActions,
  cellStyleActions,
  tableActions,
  cellFormatting,
  pivotAndObjects: pivotAndObjectsController,
  charts: chartsController,
  shapeFormat: shapeFormatController,
  shapeClipboardTransferConfirmation: shapeClipboardController.shapeClipboardTransferConfirmation,
  pictureAnnotation: pictureFormat.pictureAnnotation,
  insertCapture,
  pageLayout,
  findAndGoTo,
  formulaEditor,
  formulaInsertVisible,
  namesVisible: formulaTools.namesVisible,
  imageActions,
  textReview,
  wordProofreading,
  xlsxActions,
  csvActions,
  encryptDocumentVisible: viewState.encryptDocumentVisible,
  dataToolsModalOpen: rangePickers.dataToolsModalOpen,
  modalValidationFeedback: cellErrorBridge.modalValidationFeedback,
  pickingReferenceRange: rangePickers.pickingReferenceRange,
  pickingTableRange: rangePickers.pickingTableRange,
  pickingProtectionRange: rangePickers.pickingProtectionRange,
});
provide(workbookThemeKey, inertState.workbookTheme);
const officePalette = useOfficePaletteExtension();
provide(
  standardPaletteKey,
  computed(() => {
    const scheme = officePalette.selectedScheme.value;
    if (scheme)
      return {
        label: scheme.name[locale.value === "zh-CN" ? "zh-CN" : "en-US"],
        colors: scheme.colors,
      };
  }),
);

const gridBridge = useWorkspaceGridBridge({
  notify,
  controller,
  viewState,
  cellEditSession,
  locale,
  isWorkspaceBusy,
  imageBusy,
  persistence,
  fileActions,
  xlsxActions,
  formulaTools,
  dataTools,
  tableActions,
  hyperlinkActions,
  protectionActions,
  reviewActions,
  cellFormatting,
  pageLayout,
  imageActions,
  pictureTools,
  pictureFormat,
  pictureEffectsFocusReturn,
  pivotAndObjects: pivotAndObjectsController,
  charts: chartsController,
  shapeFormat: shapeFormatController,
  shapeRibbonFormat,
  equationEditing,
  shapeClipboard,
  shapeClipboardController,
  insertCapture,
  findAndGoTo,
  cellErrorBridge,
  rangePickers,
  inertState,
  applyCellOrSelectionStyle: cellErrorBridge.applyCellOrSelectionStyle,
});
const { onSelectSheet } = gridBridge;

const ribbonActions = useWorkspaceRibbonActions({
  controller,
  viewState,
  cellEditSession,
  isWorkspaceBusy,
  imageBusy,
  encryptDocumentVisible: viewState.encryptDocumentVisible,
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
  setViewMode,
  imageActions,
  pictureTools,
  pictureAssetTools,
  pictureFormat,
  pivotAndObjects: pivotAndObjectsController,
  charts: chartsController,
  shapeFormat: shapeFormatController,
  insertCapture,
  applyCellOrSelectionStyle: cellErrorBridge.applyCellOrSelectionStyle,
  onSelectSheet,
});

const extensionActions = {
  apply: applyExtensionEdit,
  hasStableSelection: () =>
    activeSheetViewState.value?.selection.mode === "cells" &&
    !selectionDragging.value &&
    !inertState.ribbonInert.value &&
    !hasPendingGridEdit() &&
    !reviewActions.draft.value &&
    !imageBusy.value &&
    !selectedPictureId.value &&
    !pivotAndObjectsController.selectedChartId.value &&
    !selectedShapeObjectPaths.value.length,
};
const extensions = createWorkspaceExtensions(workspaceRuntime, extensionActions);
const workspaceTool = ref<WorkspaceTool>();
const openPluginSelection: OpenPluginSelection = (id, operation) => {
  if (workspaceTool.value !== "extensions") throw new Error("closed");
  return extensions
    .authorize("plugin:" + id, operation === "truncate" ? ["read", "preview", "commit"] : ["read"])
    .openNumberSelection(operation);
};
const CompactToolbar = defineAsyncComponent(() => import("./compact/CompactToolbar.vue"));
const CompactFormulaControls = defineAsyncComponent(
  () => import("./compact/CompactFormulaControls.vue"),
);
const CompactFileCommands = defineAsyncComponent(() => import("./compact/CompactFileCommands.vue"));
const CompactWatchWindow = defineAsyncComponent(() => import("./compact/CompactWatchWindow.vue"));
const CompactStatusControls = defineAsyncComponent(
  () => import("./compact/CompactStatusControls.vue"),
);
const layout = useWorkspaceLayout({
  defer: () =>
    cellEditSession.state.composing || (sheetGridRef.value?.hasActivePictureCrop() ?? false),
  canSwitch: () =>
    !isWorkspaceBusy() &&
    !imageBusy.value &&
    !hasPendingEdits() &&
    !workspaceRuntime.coordinator.hasActiveEdit() &&
    !selectionDragging.value,
  notify: (reason) => notify("warning", t(`extensions.layout.${reason}`)),
});
const compact = layout.current;
function resetLayout() {
  void layout.apply(workspaceLayout(false)).then((ok) => {
    if (ok) void nextTick(focusCellEditor);
  });
}
function openMacroSelection(scope: MacroScope) {
  if (workspaceTool.value !== "automation") throw new Error("closed");
  return openOfficeMacroGrant(workspaceRuntime, extensionActions, scope);
}
function openScriptSelection() {
  if (workspaceTool.value !== "automation") throw new Error("closed");
  return extensions
    .authorize("local-script", ["read", "preview", "commit"])
    .openScriptSelection("run");
}
function openAssistantSelection(purpose: AssistantPurpose) {
  if (workspaceTool.value !== "assistant") throw new Error("closed");
  const instance = extensions.authorize(
    "assistant",
    purpose === "clean" ? ["read", "preview", "commit"] : ["read"],
  );
  return instance.openAssistantSelection(purpose, purpose);
}
const documentOptions = {
  persistence,
  assetStore,
  flushPendingEdits,
  getWorkbook: () => session.workbook,
  isBlocked: () => isWorkspaceBusy() || imageBusy.value,
};
function openWorkspaceTool(tool: WorkspaceTool, closeMenu: () => void) {
  closeMenu();
  if (isWorkspaceBusy() || imageBusy.value || !flushPendingEdits()) return;
  workspaceTool.value = tool;
}
function closeWorkspaceTool() {
  workspaceTool.value = undefined;
  void nextTick(focusCellEditor);
}
function toolUnavailable() {
  closeWorkspaceTool();
  notify("warning", t("extensions.unavailable"));
}
defineExpose({ extensions });
</script>

<template>
  <section
    class="spreadsheet-workspace"
    :inert="!!workspaceTool"
    :class="{
      'is-formula-bar-hidden': !viewState.showFormulaBar.value,
      'is-dashboard': !!inertState.activeSheetDashboard.value,
    }"
    :aria-label="t('workspace.editor')"
    :aria-busy="inertState.workspaceOrImageBusy.value"
    @keydown.capture="gridBridge.onWorkspaceKeydown"
    @copy.capture="gridBridge.onWorkspaceNativeTextCopy"
    @cut.capture="gridBridge.onWorkspaceNativeTextCopy"
    @pointerdown.capture="gridBridge.onWorkspaceShapeTextOutsideAction"
    @click.capture="gridBridge.onWorkspaceShapeTextOutsideAction"
    @wheel.capture="gridBridge.onWorkspaceWheel"
  >
    <input
      :id="`${viewState.gridId}-image-file`"
      name="insert-image-file"
      :ref="imageActions.fileInput"
      :key="imageActions.pickerKey.value"
      type="file"
      class="spreadsheet-workspace__image-input"
      :accept="SUPPORTED_IMAGE_FILE_ACCEPT"
      :aria-label="t('image.insertMenu')"
      @change="imageActions.onFileChange"
      @cancel="imageActions.onFileCancel"
    />
    <WorkspaceRibbonSlotsHost
      v-if="!inertState.activeSheetDashboard.value"
      ref="ribbonHostRef"
      :active-sheet="activeSheet"
      :sheets="sheets"
      :active-address="activeAddress"
      :active-selection-range="activeSelectionRange"
      :active-selection-mode="activeSelectionMode"
      :workbook-generation="workbookGeneration"
      :workbook-revision="workbookRevision"
      :locale="locale"
      :t="t"
      :cell-edit-session="cellEditSession"
      :controller="controller"
      :view-state="viewState"
      :inert-state="inertState"
      :ribbon-actions="ribbonActions"
      :axis-tools="gridBridge.axisTools"
      :cell-operation-actions="gridBridge.cellOperationActions"
      :cell-style-actions="cellStyleActions"
      :table-actions="tableActions"
      :formula-tools="formulaTools"
      :pivot-and-objects="pivotAndObjectsController"
      :equation-editing="equationEditing"
      :shape-format="shapeFormatController"
      :shape-clipboard="shapeClipboardController"
      :word-art-insert-handler="wordArtInsertHandler"
      :picture-tools="pictureTools"
      :picture-asset-tools="pictureAssetTools"
      :picture-cell-conversion="pictureCellConversion"
      :picture-format="pictureFormat"
      :selected-owned-picture-leaf="selectedOwnedPictureLeaf"
      :picture-source-ribbon-owner="pictureSourceRibbonOwner"
      :image-actions="imageActions"
      :image-asset-urls="imageAssetUrls"
      :image-busy="imageBusy"
      :charts="chartsController"
      :insert-capture="insertCapture"
      :word-proofreading="wordProofreading"
      :review-actions="reviewActions"
      :protection-actions="protectionActions"
      :page-layout="pageLayout"
      :page-theme-controller="pageThemeController"
      :decorations="decorations"
      :data-tools="dataTools"
      :open-duplicate-error-options="cellErrorBridge.openDuplicateErrorOptions"
      :persistence="persistence"
      :save-error="saveError"
      :file-actions="fileActions"
      :xlsx-actions="xlsxActions"
      :csv-actions="csvActions"
    >
      <template v-if="compact.toolbar" #quick-actions="{ bold, italic }">
        <WorkspaceLayoutBoundary @failed="layout.recover">
          <CompactToolbar
            :can-undo="canUndo"
            :can-redo="canRedo"
            :can-format="
              controller.isFormattingSupported.value && !inertState.protectedFormatting.value
            "
            :bold="bold"
            :italic="italic"
            :watching="formulaTools.watchWindowVisible.value"
            :data-cell-edit-session="cellEditSession.id"
            @undo="undo"
            @redo="redo"
            @bold="cellErrorBridge.applyCellOrSelectionStyle({ bold: !bold })"
            @italic="cellErrorBridge.applyCellOrSelectionStyle({ italic: !italic })"
            @watch="formulaTools.toggleWatchWindow()"
            @search="findAndGoTo.openFind('find')"
          />
        </WorkspaceLayoutBoundary>
      </template>
      <template v-if="compact.menu" #file-commands="{ save, open, backup, close }">
        <WorkspaceLayoutBoundary @failed="layout.recover">
          <CompactFileCommands
            @save="save"
            @open="open"
            @backup="backup"
            @documents="openWorkspaceTool('documents', close)"
          />
        </WorkspaceLayoutBoundary>
      </template>
      <template #recovery
        ><WorkspaceLayoutRestore v-if="layout.active.value" @restore="resetLayout"
      /></template>
      <template #workspace-actions="{ close }">
        <WorkspaceToolsMenu
          :include-documents="!compact.menu || fileActions.canReset.value"
          @open="openWorkspaceTool($event, close)"
        />
      </template>
    </WorkspaceRibbonSlotsHost>

    <WorkspaceDataDialogsHost
      :busy="inertState.workspaceOrImageBusy.value"
      :locale="locale"
      :date-system="inertState.workbookDateSystem.value"
      :active-sheet="activeSheet"
      :active-sheet-evaluator="activeSheetEvaluator"
      :workbook-revision="workbookRevision"
      :data-tools="dataTools"
      :duplicate-error-options-visible="cellErrorBridge.duplicateErrorOptionsVisible.value"
      :duplicate-check-settings="cellErrorBridge.duplicateCheckSettings.value"
      :ignored-duplicate-count="cellErrorBridge.ignoredDuplicateCount.value"
      :on-confirm-duplicate-error-options="cellErrorBridge.confirmDuplicateErrorOptions"
      :on-close-duplicate-error-options="cellErrorBridge.closeDuplicateErrorOptions"
      :modal-validation-feedback="cellErrorBridge.modalValidationFeedback.value"
      :on-retry-validation-input="cellErrorBridge.retryValidationInput"
      :on-accept-validation-input="cellErrorBridge.handleAcceptValidationInput"
      :on-cancel-validation-input="cellErrorBridge.cancelValidationInput"
      :statistics-range="gridBridge.contextActions.statisticsRange.value"
      :choice-address="gridBridge.contextActions.choiceAddress.value"
      :context-filter-state="gridBridge.contextActions.filterState.value"
      :on-choose-context-value="gridBridge.contextActions.choose"
      :on-confirm-context-filter="gridBridge.contextActions.confirmFilter"
      :on-close-context-panels="() => gridBridge.contextActions.closePanels()"
      :pickers="rangePickers.dataRangePickers"
    />
    <WorkspaceFormattingAndPageDialogsHost
      :workbook="session.workbook"
      :active-sheet="activeSheet"
      :sheets="sheets"
      :active-address="activeAddress"
      :active-selection-range="activeSelectionRange"
      :active-sheet-evaluator="activeSheetEvaluator"
      :workbook-revision="workbookRevision"
      :workbook-theme="inertState.workbookTheme.value"
      :locale="locale"
      :edit-session-id="cellEditSession.id"
      :image-asset-urls="imageAssetUrls"
      :decoration-busy="decorations.busy.value"
      :formula-tools="formulaTools"
      :picking-name-range="rangePickers.pickingNameRange.value"
      :select-name-reference="rangePickers.nameRangePicker.selectReference"
      :formula-insert-visible="formulaInsertVisible"
      :on-insert-function-from-bar="insertFunctionFromBar"
      :on-close-formula-insert="closeFormulaInsert"
      :formula-editor="formulaEditor"
      :cell-format-selection="cellFormatSelection"
      :cell-format-initial-tab="cellFormatting.cellFormatInitialTab.value"
      :on-confirm-cell-format="cellFormatting.confirmCellFormat"
      :on-close-cell-format="cellFormatting.closeCellFormat"
      :table-actions="tableActions"
      :picking-table-range="rangePickers.pickingTableRange.value"
      :select-table-reference="rangePickers.tableRangePicker.selectReference"
      :hyperlink-actions="hyperlinkActions"
      :cell-style-actions="cellStyleActions"
      :conditional-formatting-selection="cellFormatting.conditionalFormattingSelection.value"
      :conditional-formatting-sheets="cellFormatting.conditionalFormattingSheets.value"
      :conditional-format-quick-rule="cellFormatting.conditionalFormatQuickRule.value"
      :select-conditional-format-reference="cellFormatting.selectConditionalFormatReference"
      :select-conditional-format-value-reference="
        cellFormatting.selectConditionalFormatValueReference
      "
      :on-save-conditional-formats="cellFormatting.saveConditionalFormats"
      :on-save-conditional-format-sheets="cellFormatting.saveConditionalFormatSheets"
      :on-close-conditional-formatting="cellFormatting.closeConditionalFormatting"
      :find="gridBridge.findDialogHostProps.value"
      :page-layout="gridBridge.pageLayoutHostProps.value"
    />
    <div class="spreadsheet-workspace__file-feedback">
      <WorkbookFileFeedback
        :confirmation="fileActions.confirmation.value"
        :versions="fileActions.versions.value"
        :history-error="fileActions.historyError.value"
        :busy="fileBusy"
        @confirm="fileActions.confirm"
        @cancel="fileActions.cancel"
      />
      <XlsxFileFeedback
        :feedback="xlsxActions.feedback.value"
        :report="xlsxActions.report.value"
        :confirmation="xlsxActions.confirmation.value"
        :busy="xlsxBusy"
        @confirm="xlsxActions.confirm"
        @cancel="xlsxActions.cancel"
        @dismiss="xlsxActions.dismissFeedback"
      />
      <CsvImportDialog
        v-if="csvActions.importPreview.value"
        :preview="csvActions.importPreview.value"
        :busy="csvBusy"
        :structure-protected="protectionActions.structureProtected.value"
        @update-options="csvActions.updateImportOptions"
        @confirm="csvActions.confirmImport"
        @cancel="csvActions.cancelImport"
      />
      <CsvFileFeedback
        :feedback="csvActions.feedback.value"
        :busy="csvBusy"
        @dismiss="csvActions.dismissFeedback"
      />
    </div>
    <DashboardPanel
      v-if="inertState.activeSheetDashboard.value"
      :key="activeSheet.id"
      :sheet="activeSheet"
      :workbook="session.workbook"
      :revision="workbookRevision"
      :evaluator="activeSheetEvaluator"
      :disabled="inertState.sheetToolsDisabled.value"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :update="pivotAndObjectsController.dashboards.update"
      @add="pivotAndObjectsController.dashboards.edit($event)"
      @edit="pivotAndObjectsController.dashboards.edit($event.kind, $event)"
      @undo="undo"
      @redo="redo"
      @xlsx="xlsxActions.exportXlsx()"
    >
      <template #recovery
        ><WorkspaceLayoutRestore v-if="layout.active.value" @restore="resetLayout"
      /></template>
    </DashboardPanel>
    <template v-else>
      <WorkbookFormulaBar
        @clipboard-copy="shapeClipboardController.clearCompetingShapeClipboard"
        v-show="viewState.showFormulaBar.value"
        :read-only="inertState.formulaReadOnly.value"
        :key="workbookGeneration"
        ref="formulaBarRef"
        :inert="inertState.formulaBarInert.value"
        :address="activeAddress"
        :sheet-id="activeSheet.id"
        :sheet-name="inertState.activeSheetName.value"
        :edit-target-sheet-name="formulaTools.editTargetSheet.value.name"
        :address-label="activeAddressLabel"
        :selection-dimension-label="gridBridge.selectionDimensionLabel.value"
        :defined-names="gridBridge.nameBoxDefinedNames.value"
        :input-value="activeCellInput"
        :spill-formula="cellErrorBridge.activeSpillSourceFormula.value"
        :content="inertState.activeCellContentValue.value"
        :as-text="inertState.activeCellAsText.value"
        :workbook="session.workbook"
        :evaluator="activeSheetEvaluator"
        :edit-session="cellEditSession"
        :handle-reference-keydown="handleFormulaReferenceKeydown"
        :search-open="findDialogVisible"
        :previewing="formulaEditor.previewing.value"
        :preview-value="formulaEditor.previewValue.value"
        :formula-editor-disabled="formulaEditor.disabled.value"
        @navigate="navigateToAddress"
        @create-name="gridBridge.createDefinedNameFromNameBox"
        @commit-cell="commitCell"
        @traverse="gridBridge.onTraverseFromFormulaBar"
        @cancel-edit="gridBridge.onCancelFormulaEdit"
        @open-search="findAndGoTo.openFind('find')"
        @update-previewing="formulaEditor.previewing.value = $event"
        @open-formula-editor="formulaEditor.open"
        @open-insert-function="formulaInsertVisible = true"
      >
        <template
          v-if="compact.formula"
          #formula-controls="{ previewing, composing, disabled, preview, insert }"
        >
          <WorkspaceLayoutBoundary @failed="layout.recover">
            <CompactFormulaControls
              :previewing="previewing"
              :composing="composing"
              :disabled="disabled"
              @preview="preview"
              @insert="insert"
            />
          </WorkspaceLayoutBoundary>
        </template>
      </WorkbookFormulaBar>
      <div
        class="spreadsheet-workspace__grid"
        :class="{ 'is-eye-comfort': viewState.eyeComfortEnabled.value }"
        :inert="inertState.gridInert.value"
      >
        <div class="spreadsheet-workspace__sheet">
          <SheetGrid
            calendar-date-editing
            :actions="gridBridge.gridActions"
            :picture-source-busy="inertState.workspaceOrImageBusy.value"
            :restore-picture-original="pictureFormat.pictureOriginalResetOwner.value.apply"
            :can-restore-picture-original="pictureFormat.pictureOriginalResetOwner.value.available"
            :picture-alignment-reference="viewState.pictureAlignmentReference.value"
            @picture-alignment-reference="viewState.pictureAlignmentReference.value = $event"
            :note-draft="reviewActions.draft.value"
            :note-error="reviewActions.error.value"
            :show-active-note="reviewActions.showActiveNote.value"
            :show-all-notes="reviewActions.showAllNotes.value"
            :hidden-note-keys="reviewActions.hiddenNoteKeys.value"
            :note-preview-disabled="inertState.gridInert.value"
            :theme="inertState.workbookTheme.value"
            :show-page-breaks="pageLayout.showPageBreaks.value"
            :view-mode="pageLayout.activeViewMode.value"
            :page-setup="pageLayout.activePageSetup.value"
            @page-setup-change="pageLayout.applyPageSetup"
            :show-page-rulers="pageLayout.showPageRulers.value"
            :show-page-margins="pageLayout.showPageMargins.value"
            :show-page-white-space="pageLayout.showPageWhiteSpace.value"
            @update:show-page-white-space="pageLayout.setPageWhiteSpace"
            :page-ruler-unit="pageLayout.pageRulerUnit.value"
            file-name="workbook.xlsx"
            v-model:zoom="viewState.zoom.value"
            :show-headers="viewState.showHeaders.value"
            :show-grid-lines="viewState.showGridLines.value"
            :show-axis-quick-tools="viewState.showAxisQuickTools.value"
            :highlight-enabled="viewState.highlightEnabled.value"
            :highlight-color="viewState.highlightColor.value"
            :grid-id="viewState.gridId"
            external-horizontal-scrollbar
            :read-only="inertState.activeSheetProtected.value"
            :key="workbookGeneration"
            :ref="viewState.setSheetGridRef"
            :sheet="activeSheet"
            :chart-layout-preview="chartsController.chartLayoutPreview.value"
            :chart-element-selection="
              chartsController.chartObjectContext.value
                ? {
                    owner: chartsController.chartObjectContext.value.drawing,
                    target: chartsController.chartFormatTarget.value,
                  }
                : undefined
            "
            :workbook="session.workbook"
            :evaluator="activeSheetEvaluator"
            :display-snapshot="viewState.activeSheetDisplay.value"
            :context-menu-state="gridBridge.contextMenuState.value"
            :validation-info="activeValidationInfo"
            :input-error="cellErrorBridge.duplicateInputError.value"
            :error-cells="cellErrorBridge.duplicateErrorCells.value"
            :active-cell-error="cellErrorBridge.activeCellErrorDescription.value"
            :error-indicator-color="cellErrorBridge.duplicateCheckSettings.value.indicatorColor"
            :date-system="inertState.workbookDateSystem.value"
            :reference-editor="rangePickers.activeRangePicker.value?.editor ?? formulaBarRef"
            :edit-session="cellEditSession"
            :image-asset-urls="imageAssetUrls"
            :image-preview-on-double-click="viewState.picturePreviewOnDoubleClick.value"
            :loading-image-asset-ids="loadingImageAssetIds"
            :missing-image-asset-ids="missingImageAssetIds"
            @selected-floating-image-change="viewState.setPictureSelection"
            :shape-creation-request="shapeCreation.request.value"
            :equation-edit-snapshot="equationEdit.snapshot.value"
            :equation-edit-callbacks="equationEdit.callbacks.value"
            :equation-placeholders-hidden="equationPlaceholdersHidden"
            :owns-selected-shape-field-target="shapeFormatController.ownsSelectedShapeFieldTarget"
            :shape-text-edit-snapshot="shapeTextEdit.snapshot.value"
            :shape-text-edit-callbacks="shapeFormatController.shapeTextEditCallbacks.value"
            :shape-text-edit-start="shapeFormatController.startShapeTextEdit"
            :shape-text-edit-selection="shapeFormatController.shapeTextEditSelection.value"
            :text-box-reference-resolver="shapeFormatController.textBoxReferenceResolver.value"
            :open-text-box-reference="shapeFormatController.textBoxReferenceActions.open"
            :shape-creation-commit="shapeCreation.commit"
            :shape-creation-cancel="shapeCreation.cancel"
            :apply-drawing-update="drawingActions.update"
            :apply-drawing-collection="drawingActions.replaceCollection"
            :copy-shape-objects="shapeClipboardController.shapeClipboardHandlers.value.copy"
            :cut-shape-objects="shapeClipboardController.shapeClipboardHandlers.value.cut"
            :paste-shape-objects="shapeClipboardController.shapeClipboardHandlers.value.paste"
            :can-paste-shape-objects="shapeClipboardController.canPasteShapeObjects.value"
            :capture-clipboard-copy="shapeClipboardController.captureCompetingShapeClipboardCopy"
            @clipboard-copy="shapeClipboardController.clearCompetingShapeClipboard"
            @selected-shape-group-change="shapeFormatController.selectedShapeGroupChanged"
            @selected-shape-objects-change="shapeFormatController.selectedShapeObjectsChanged"
            @selected-drawing-change="shapeFormatController.selectedShapeChanged"
            :apply-picture-to-cell="pictureCellConversion.request"
            :can-convert-picture-to-cell="pictureCellConversion.canConvert"
            @image-feedback="viewState.showImageFeedback"
            :workbook-revision="workbookRevision"
            :structure-revision="structureRevision"
            :get-sheet-mutation-delta="getSheetMutationDelta"
            :apply-paste="pasteCells"
            :apply-axis-move="moveAxis"
            :apply-floating-image-move="pictureTools.updateMany"
            :apply-picture-collection-change="pictureTools.replaceAll"
            :picture-owner-generation="pictureOwnerGeneration"
            :apply-owned-picture-delete="pictureFormat.deleteOwnedPictures"
            :apply-picture-ungroup="
              (ids, owner) => pictureFormat.performPictureGroup(true, ids, owner)
            "
            @selected-owned-picture-path-change="viewState.setOwnedPicturePathIfSheet"
            :apply-fill="gridBridge.fillActions.apply"
            :apply-fill-mode="gridBridge.fillActions.fillMode"
            :apply-fill-trend="gridBridge.fillActions.fillTrend"
            :apply-fill-flash="gridBridge.fillActions.flashFill"
            :cancel-fill-context="gridBridge.fillActions.cancelContextFill"
            @end-fill="gridBridge.fillActions.clear"
            @split-active-change="viewState.splitActive.value = $event"
            @clipboard-feedback="gridBridge.onClipboardFeedback"
            @fill-feedback="gridBridge.onFillFeedback"
            :view-state="activeSheetViewState"
            :format-painter-active="formatPainterActive"
            :show-formulas="formulaTools.showFormulas.value"
            :audit-arrows="formulaTools.activeAuditArrows.value"
            :on-toggle-show-formulas="formulaTools.toggleShowFormulas"
            :comment-anchor-address="
              reviewActions.commentOpen.value
                ? (reviewActions.commentTarget.value ?? activeAddress)
                : undefined
            "
            @new-comment="reviewActions.openComment($event)"
            @reply-comment="reviewActions.openComment($event)"
            @toggle-comment-resolved="reviewActions.toggleCommentResolved($event)"
            @delete-comment="reviewActions.deleteCommentThread($event)"
            @view-state-change="controller.updateActiveSheetViewState"
            @selection-dragging-change="setSelectionDragging"
            @horizontal-scroll-change="viewState.updateHorizontalScrollState"
          >
            <template #comment-overlay>
              <SheetCommentThreadPreview
                v-if="reviewActions.commentOpen.value"
                :address="reviewActions.commentTarget.value ?? activeAddress"
                :comments="reviewActions.activeComments.value"
                :persons="reviewActions.persons.value"
                :read-only="!inertState.activeSheetCanEditObjects.value"
                :error="reviewActions.commentError.value"
                :auto-focus="true"
                @add-comment="reviewActions.addComment($event)"
                @reply="(text, parentId) => reviewActions.replyComment(text, undefined, parentId)"
                @edit="(commentId, text) => reviewActions.editComment(commentId, text)"
                @delete-comment="reviewActions.deleteComment($event)"
                @delete-thread="reviewActions.deleteCommentThread()"
                @toggle-resolved="reviewActions.setCommentThreadResolved($event)"
                @close="reviewActions.closeComment(true)"
              />
            </template>
          </SheetGrid>
        </div>
        <WorkspaceSidePanesHost
          :workbook="session.workbook"
          :active-sheet="activeSheet"
          :workbook-revision="workbookRevision"
          :busy="inertState.workspaceBusy.value"
          :image-busy="imageBusy"
          :locale="locale"
          :t="t as never"
          :active-pivot="pivotAndObjectsController.activePivot.value"
          :pivot-fields-visible="pivotAndObjectsController.pivotFieldsVisible.value"
          :pivot-disabled="pivotAndObjectsController.pivotDisabled.value"
          :on-update-pivot="pivotAndObjectsController.pivotActions.update"
          :on-close-pivot-fields="
            () => {
              pivotAndObjectsController.pivotFieldsVisible.value = false;
            }
          "
          :on-pivot-settings-open="
            (open) => {
              pivotAndObjectsController.pivotFieldSettingsOpen.value = open;
            }
          "
          :set-pivot-fields-ref="gridBridge.setPivotFieldsPaneRef"
          :picture-format-visible="pictureFormat.pictureFormatVisible.value"
          :picture-format-initial-paint="pictureFormat.pictureFormatInitialPaint.value"
          :picture-format-initial-tab="pictureFormat.pictureFormatInitialTab.value"
          :picture-intrinsic-status="pictureFormat.pictureIntrinsic.status.value"
          :picture-intrinsic-retry="pictureFormat.pictureIntrinsicRetry.value"
          :picture-format-pane="pictureFormat.pictureFormatPane"
          :before-picture-format-pane-interaction="pictureFormat.beforePictureFormatPaneInteraction"
          :load-picture-paint-asset="pictureFormat.picturePaintAssets.load"
          :picture-format-label="pictureFormat.pictureFormatLabel"
          :on-close-picture-format="pictureFormat.closeOwnedPictureFormat"
          :set-picture-format-ref="gridBridge.setPictureFormatComponentRef"
          :chart-format-context="chartsController.chartFormatContext.value"
          :chart-format-error="chartsController.chartFormatControls.error.value"
          :on-select-chart-target="
            (target) => chartsController.chartObjectContext.value?.format?.(target)
          "
          :on-close-chart-format="
            () => {
              if (chartsController.chartFormatPaneRef.value?.canChangeTarget() !== false)
                chartsController.chartFormatPaneVisible.value = false;
            }
          "
          :set-chart-format-ref="gridBridge.setChartFormatPaneRef"
          :active-shape-format-pane-snapshot="
            shapeFormatController.activeShapeFormatPaneSnapshot.value
          "
          :active-shape-format-pane-capabilities="
            shapeFormatController.activeShapeFormatPaneCapabilities.value
          "
          :active-shape-format-pane-intent="shapeFormatController.activeShapeFormatPaneIntent.value"
          :active-shape-format-initial-tab="shapeFormatController.activeShapeFormatInitialTab.value"
          :shape-text-edit-session-id="shapeTextEdit.snapshot.value?.sessionId"
          :shape-format-presentation="shapeFormatController.shapeFormatPresentation.value"
          :before-shape-format-tab-change="shapeFormatController.beforeShapeFormatTabChange"
          :load-shape-paint-asset="shapePaintAssets.load"
          :on-close-shape-format="() => shapeFormatController.closeAllShapeFormatPanes(true)"
          :set-shape-format-ref="gridBridge.setShapeObjectFormatPaneRef"
          :shape-object-controls="shapeFormatController.shapeObjectControls"
          :picture-tools="pictureTools"
          :selected-picture-ids="selectedPictureIds"
          :picture-pane-image-available="pictureFormat.picturePaneImageAvailable"
          :picture-pane-handlers="pictureFormat.picturePaneHandlers.value"
          :chart-layout-preview="chartsController.chartLayoutPreview.value"
          :watch-window="gridBridge.watchWindowHostProps.value"
        >
          <template v-if="compact.watch" #watch-window="{ panel }">
            <WorkspaceLayoutBoundary @failed="layout.recover">
              <CompactWatchWindow
                :key="workbookGeneration"
                :rows="panel.rows"
                :selection-label="panel.selectionLabel"
                :disabled="panel.disabled"
                :edit-session-id="panel.editSessionId"
                :reference-editor="panel.referenceEditor"
                @navigate="panel.onNavigateWatch"
                @delete="panel.onDeleteWatch"
                @close="panel.onClose"
              />
            </WorkspaceLayoutBoundary>
          </template>
        </WorkspaceSidePanesHost>
      </div>
    </template>
    <WorkbookStatusBar
      :sheet-actions="ribbonActions.sheetTabActions"
      :compact-sheet-tabs="compact.sheetTabs"
      :view-actions="ribbonActions.workbookViewActions"
      :sheet-tabs-disabled="rangePickers.sheetTabsDisabled.value"
      :view-mode="pageLayout.activeViewMode.value"
      :edit-session-id="
        cellEditSession.state.draft.startsWith('=') ? cellEditSession.id : undefined
      "
      :zoom="viewState.zoom.value"
      v-model:show-headers="viewState.showHeaders.value"
      v-model:show-grid-lines="viewState.showGridLines.value"
      v-model:show-axis-quick-tools="viewState.showAxisQuickTools.value"
      :eye-comfort-enabled="viewState.eyeComfortEnabled.value"
      v-model:highlight-enabled="viewState.highlightEnabled.value"
      v-model:highlight-color="viewState.highlightColor.value"
      :fullscreen="viewState.fullscreen.value"
      :fullscreen-available="viewState.fullscreenAvailable.value"
      :inert="inertState.statusBarInert.value"
      :sheets="sheets"
      :grouped-sheet-ids="groupedSheetIds"
      :structure-protected="protectionActions.structureProtected.value"
      :active-sheet-id="session.workbook.activeSheetId"
      :selection-summary="activeSelectionSummary"
    >
      <template v-if="compact.status" #selection-summary="{ statistics, copiedKey, copy }">
        <WorkspaceLayoutBoundary @failed="layout.recover">
          <CompactSelectionStatistics
            :statistics="statistics"
            :copied-key="copiedKey"
            @copy="copy"
          />
        </WorkspaceLayoutBoundary>
      </template>
      <template v-if="compact.status" #view-controls="{ zoom, setZoom, gridLines, toggleGrid }">
        <WorkspaceLayoutBoundary @failed="layout.recover">
          <CompactStatusControls
            :zoom="zoom"
            :grid-lines="gridLines"
            @zoom="setZoom"
            @toggle-grid="toggleGrid"
          />
        </WorkspaceLayoutBoundary>
      </template>
      <template #horizontal-scrollbar>
        <SheetHorizontalScrollbar
          :key="activeSheet.id"
          :state="viewState.horizontalScrollState"
          :controls="viewState.gridId"
          @scroll="scrollGridHorizontally"
        />
      </template>
    </WorkbookStatusBar>
    <WorkspaceReviewAndProtectionDialogsHost
      :encrypt-document-visible="viewState.encryptDocumentVisible.value"
      :xlsx-busy="xlsxBusy"
      :on-export-encrypted-document="ribbonActions.exportEncryptedDocument"
      :on-close-encrypt-document="
        () => {
          viewState.encryptDocumentVisible.value = false;
        }
      "
      :xlsx-actions="xlsxActions"
      :word-proofreading="wordProofreading"
      :text-review="textReview.active.value"
      :active-sheet="activeSheet"
      :workbook-revision="workbookRevision"
      :has-structure-password="inertState.hasWorkbookStructurePassword.value"
      :protection-actions="protectionActions"
      :picking-protection-range="rangePickers.pickingProtectionRange.value"
      :select-protection-reference="rangePickers.selectProtectionReference"
    />
  </section>
  <WorkspaceToolsHost
    v-if="workspaceTool"
    :tool="workspaceTool"
    :layout="layout"
    :open-assistant-selection="openAssistantSelection"
    :open-plugin-selection="openPluginSelection"
    :open-script-selection="openScriptSelection"
    :open-macro-selection="openMacroSelection"
    :documents="documentOptions"
    @history="fileActions.requestHistory"
    :workbook="session.workbook"
    :review="textReview"
    :proof="wordProofreading.extension"
    :palette="officePalette"
    @close="closeWorkspaceTool"
    @unavailable="toolUnavailable"
  />
  <WorkspaceInsertAndObjectsDialogsHost
    :grid-id="viewState.gridId"
    :workbook="session.workbook"
    :active-sheet="activeSheet"
    :active-address="activeAddress"
    :active-sheet-evaluator="activeSheetEvaluator"
    :active-cell-style="viewState.activeSheetDisplay.value.getCellStyle(activeAddress)"
    :workbook-revision="workbookRevision"
    :history-revision="historyRevision"
    :busy="inertState.workspaceBusy.value"
    :image-busy="imageBusy"
    :edit-session-id="cellEditSession.id"
    :attachment-label="t('attachment.title')"
    :image-asset-urls="imageAssetUrls"
    :t="t as never"
    :image-actions="imageActions"
    :picture-dialogs="pictureFormat.pictureDialogs"
    :picture-cell-overwrite-confirmation="pictureCellOverwriteConfirmation"
    :picture-compression-busy="pictureAssetTools.busy.value"
    :capture="gridBridge.captureHostProps.value"
    :shape-clipboard-transfer-confirmation="
      shapeClipboardController.shapeClipboardTransferConfirmation.value
    "
    :shape-format="shapeFormatController"
    :drawing-text-box-handler="shapeClipboardController.drawingTextBoxHandler.value"
    :drawing-confirm-handler="shapeClipboardController.drawingConfirmHandler.value"
    :symbol-dialog="insertCapture.symbolDialog.value"
    :charts="chartsController"
    :pivot-and-objects="pivotAndObjectsController"
    :on-choose-cloud-attachment="
      () =>
        pivotAndObjectsController.attachmentActions.chooseCloudDocument(
          hyperlinkActions.editCloudDocument,
        )
    "
  />
  <RangeReferencePicker
    v-if="rangePickers.activeRangePicker.value"
    :key="rangePickers.activeRangePicker.value.key"
    :reference="rangePickers.activeRangePicker.value.reference"
    :title="rangePickers.activeRangePicker.value.title"
    :hint="rangePickers.activeRangePicker.value.hint"
    :edit-session-id="rangePickers.activeRangePicker.value.editSessionId"
    @confirm="rangePickers.activeRangePicker.value.confirm"
    @cancel="rangePickers.activeRangePicker.value.cancel"
  />
</template>

<style scoped lang="scss">
.spreadsheet-workspace {
  display: grid;
  grid-template-rows: auto auto auto minmax(0, 1fr) 49px;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  height: 100dvh;
  min-width: 320px;
  min-height: 360px;
  overflow: hidden;
  background: var(--sheetcraft-surface-panel);

  &.is-formula-bar-hidden {
    grid-template-rows: auto auto minmax(0, 1fr) 49px;
  }

  &.is-dashboard {
    grid-template-rows: auto minmax(0, 1fr) 49px;
  }
  &__image-input {
    display: none;
  }
  &__sheet {
    flex: 1;
    min-width: 0;
    min-height: 0;
  }

  &__grid {
    display: flex;
    min-width: 0;
    min-height: 0;

    &.is-eye-comfort {
      --sheetcraft-surface-panel: var(--sheetcraft-eye-comfort-surface);
      --sheetcraft-surface-secondary: var(--sheetcraft-eye-comfort-header);
      --sheetcraft-border-subtle: var(--sheetcraft-eye-comfort-gridline);
    }
  }
}
</style>
