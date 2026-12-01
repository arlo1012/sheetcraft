<script setup lang="ts">
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { getCellContent, getCellStyle, createWorkbookEvaluator } from "@sheetcraft/core/workbook";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import { useWordProofreading } from "../modules/text-proofreading/useWordProofreading";
const ProofreadingToolbar = defineAsyncComponent(
  () => import("../modules/text-proofreading/components/ProofreadingToolbar.vue"),
);
import { useTextReviewController } from "../modules/review-tools/useTextReviewController";
import type { FillDirection } from "@sheetcraft/sheet-engine/fill-selection";
import {
  canEditCell,
  canUseSheetPermission,
  isPictureGroup,
  type PictureGroupPath,
} from "@sheetcraft/core";
import { useProtectionController } from "../modules/review-tools/useProtectionController";
const ReviewToolbar = defineAsyncComponent(
  () => import("../modules/review-tools/components/ReviewToolbar.vue"),
);
import { useReviewController } from "../modules/review-tools/useReviewController";
import { formatCellAddress } from "@sheetcraft/core/coordinates";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  provide,
  ref,
  shallowRef,
  shallowReactive,
  useId,
  watch,
  type ComponentPublicInstance,
} from "vue";
import {
  createSetSheetOutlineGroupCollapsedCommand,
  createSetSheetOutlineLevelCommand,
  createSetSheetPageDecorationCommand,
  createSetSheetsWatermarkCommand,
  createSetWorkbookWatermarkPresetsCommand,
} from "@sheetcraft/core/commands";
import { DEFAULT_SHEET_PAGE_SETUP } from "@sheetcraft/core/page-setup";
import { MessagePlugin } from "tdesign-vue-next/es/message";
import { useWorkbookFullscreen } from "../modules/workbook/composables/useWorkbookFullscreen";
import { useEyeComfortMode } from "../modules/workbook/composables/useEyeComfortMode";
import { normalizeSheetZoom, SHEET_ZOOM_STEP } from "../shared/sheet-view/zoom";
import { useCellEditSession } from "../shared/cell-editing/useCellEditSession";
import { useFormulaToolsController } from "../modules/formula-tools/useFormulaToolsController";
import { useFormulaEditorController } from "../modules/formula-tools/useFormulaEditorController";
import { useDataToolsController } from "../modules/data-tools/useDataToolsController";
import { useDuplicateErrorChecks } from "../modules/data-tools/useDuplicateErrorChecks";
import { describeCellErrorCheck } from "../modules/data-tools/error-check-descriptions";
import type { ErrorCheckSettings } from "../modules/data-tools/duplicate-error-preferences";
const TableToolsToolbar = defineAsyncComponent(
  () => import("../modules/table-styles/components/TableToolsToolbar.vue"),
);
import { useWorkspaceKeyboardShortcuts } from "./composables/useWorkspaceKeyboardShortcuts";
import { useWorkspacePivotAndObjects } from "./composables/useWorkspacePivotAndObjects";
import { useWorkspaceShapeClipboard } from "./composables/useWorkspaceShapeClipboard";
import { useHyperlinksController } from "../modules/hyperlinks/useHyperlinksController";
import { useCellStylesController } from "../modules/cell-styles/useCellStylesController";
import { useTableStylesController } from "../modules/table-styles/useTableStylesController";
import { useSheetDisplaySnapshot } from "../modules/sheet-grid/canvas/sheet-display-snapshot";
const DataToolbar = defineAsyncComponent(
  () => import("../modules/data-tools/components/DataToolbar.vue"),
);
const ViewToolbar = defineAsyncComponent(
  () => import("../modules/view-tools/components/ViewToolbar.vue"),
);
const PageThemeMenu = defineAsyncComponent(
  () => import("../modules/page-layout/components/PageThemeMenu.vue"),
);
import { usePageThemeController } from "../modules/page-layout/usePageThemeController";
import { workbookThemeKey } from "../shared/color/workbook-theme-context";
const PageBackgroundMenu = defineAsyncComponent(
  () => import("../modules/page-decorations/components/PageBackgroundMenu.vue"),
);
import { usePictureAssetTools } from "../modules/sheet-images/usePictureAssetTools";
import { usePictureCellConversion } from "../modules/sheet-images/usePictureCellConversion";
import type { PictureCellOverwriteConfirmation } from "../modules/sheet-images/picture-cell-overwrite-confirmation";
import {
  usePictureTools,
  type PictureAlignmentReference,
} from "../modules/sheet-images/usePictureTools";
import type PictureToolbarType from "../modules/sheet-images/components/PictureToolbar.vue";
const PictureToolbar = defineAsyncComponent(
  () => import("../modules/sheet-images/components/PictureToolbar.vue"),
);
import type { Sheet, FloatingImage } from "@sheetcraft/core/workbook";
const PictureGroupRibbon = defineAsyncComponent(
  () => import("../modules/sheet-images/components/PictureGroupRibbon.vue"),
);
import type PictureOwnedLeafRibbonType from "../modules/sheet-images/components/PictureOwnedLeafRibbon.vue";
const PictureOwnedLeafRibbon = defineAsyncComponent(
  () => import("../modules/sheet-images/components/PictureOwnedLeafRibbon.vue"),
);
import type PictureFormatPaneType from "../modules/sheet-images/components/format-pane/PictureFormatPane.vue";
import { pictureFormatOwnerKey } from "../modules/sheet-images/picture-format-pane-model";
import type ShapeFormatPaneType from "../modules/sheet-drawings/components/shape-format/ShapeFormatPane.vue";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
const SparklineToolsToolbar = defineAsyncComponent(
  () => import("../modules/sparklines/components/SparklineToolsToolbar.vue"),
);
import type PivotFieldsPaneType from "../modules/pivot-tables/components/PivotFieldsPane.vue";
const PivotAnalysisToolbar = defineAsyncComponent(
  () => import("../modules/pivot-tables/components/PivotAnalysisToolbar.vue"),
);
const PivotDesignToolbar = defineAsyncComponent(
  () => import("../modules/pivot-tables/components/PivotDesignToolbar.vue"),
);
const TableStyleGallery = defineAsyncComponent(
  () => import("../modules/table-styles/components/TableStyleGallery.vue"),
);
const SlicerToolbar = defineAsyncComponent(
  () => import("../modules/slicers/components/SlicerToolbar.vue"),
);
import type ChartFormatPaneType from "../modules/charts/components/ChartFormatPane.vue";
const ChartElementsToolbar = defineAsyncComponent(
  () => import("../modules/charts/components/ChartElementsToolbar.vue"),
);
const DashboardPanel = defineAsyncComponent(
  () => import("../modules/dashboards/DashboardPanel.vue"),
);
const ShapeTextRibbonTools = defineAsyncComponent(
  () => import("../modules/sheet-drawings/components/ShapeTextRibbonTools.vue"),
);
const ShapeToolsToolbar = defineAsyncComponent(
  () => import("../modules/sheet-drawings/components/ShapeToolsToolbar.vue"),
);
const EquationTools = defineAsyncComponent(
  () => import("../modules/sheet-drawings/equation/EquationTools.vue"),
);
const InsertToolbar = defineAsyncComponent(
  () => import("../modules/insert-tools/components/InsertToolbar.vue"),
);
const PageWatermarkMenu = defineAsyncComponent(
  () => import("../modules/page-decorations/components/PageWatermarkMenu.vue"),
);
import { usePageDecorationActions } from "../modules/page-decorations/usePageDecorationActions";
const PageToolbar = defineAsyncComponent(
  () => import("../modules/page-layout/components/PageToolbar.vue"),
);
const TableStylesMenu = defineAsyncComponent(
  () => import("../modules/table-styles/components/TableStylesMenu.vue"),
);
const RangeReferencePicker = defineAsyncComponent(
  () => import("../shared/range-reference/RangeReferencePicker.vue"),
);
import { useRangeReferencePicker } from "../shared/range-reference/useRangeReferencePicker";
import WorkspaceSidePanesHost from "./hosts/WorkspaceSidePanesHost.vue";
import WorkspaceDataDialogsHost from "./hosts/WorkspaceDataDialogsHost.vue";
import WorkspaceReviewAndProtectionDialogsHost from "./hosts/WorkspaceReviewAndProtectionDialogsHost.vue";
import WorkspaceFormattingAndPageDialogsHost from "./hosts/WorkspaceFormattingAndPageDialogsHost.vue";
import WorkspaceInsertAndObjectsDialogsHost from "./hosts/WorkspaceInsertAndObjectsDialogsHost.vue";
import {
  createIndexedDbImageAssetStore,
  type ImageAssetStore,
} from "../shared/image-assets/imageAssetStore";
import { useImageAssetUrls } from "../shared/image-assets/useImageAssetUrls";
import { useSheetImageActions } from "../modules/sheet-images/useSheetImageActions";
import { SUPPORTED_IMAGE_FILE_ACCEPT } from "../shared/image-assets/supportedImageTypes";
import SpreadsheetRibbon from "./SpreadsheetRibbon.vue";
import { useSheetContextActions } from "./composables/useSheetContextActions";
import { useWorkspaceCellFormatting } from "./composables/useWorkspaceCellFormatting";
import { useWorkspaceCharts } from "./composables/useWorkspaceCharts";
import { useWorkspaceDataRangePickers } from "./composables/useWorkspaceDataRangePickers";
import { useWorkspaceEquationEditing } from "./composables/useWorkspaceEquationEditing";
import { useWorkspaceFindAndGoTo } from "./composables/useWorkspaceFindAndGoTo";
import { useWorkspaceInsertCapture } from "./composables/useWorkspaceInsertCapture";
import { useWorkspacePageLayout } from "./composables/useWorkspacePageLayout";
import { useWorkspacePictureFormat } from "./composables/useWorkspacePictureFormat";
import { useWorkspaceShapeFormat } from "./composables/useWorkspaceShapeFormat";
import { createTypedEventBus } from "../shared/runtime/typed-event-bus";
import {
  createWorkspaceRuntime,
  provideWorkspaceRuntime,
  type WorkspaceEvents,
} from "../shared/runtime/workspace-runtime";
import type { SheetContextMenuState } from "../modules/sheet-grid/context-menu-contracts";
import { createAxisToolActions } from "../modules/sheet-grid/axis-tool-actions";
import { createCellFillActions } from "../modules/sheet-grid/cell-fill-actions";
import { createCellOperationActions } from "../modules/sheet-grid/cell-operation-actions";
import { browserCellTextMeasurer } from "../shared/cell-text/text-metrics";
import { useAppI18n, type MessageKey } from "../shared/i18n";
import RowColumnOperationsMenu from "../modules/sheet-grid/components/RowColumnOperationsMenu.vue";
import WorksheetOperationsMenu from "../modules/workbook/components/WorksheetOperationsMenu.vue";
import SheetGrid from "../modules/sheet-grid/components/SheetGrid.vue";
import SheetHorizontalScrollbar from "../modules/sheet-grid/components/SheetHorizontalScrollbar.vue";
import type { SheetHorizontalScrollState } from "../modules/sheet-grid/horizontal-scroll";
import WorkbookFormulaBar from "../modules/workbook/components/WorkbookFormulaBar.vue";
import type { WorkbookFindMode } from "../modules/workbook/workbook-find-types";
import { resolveRangeReference } from "../shared/range-reference/formatRangeReference";
import type WorkbookFindDialogType from "../modules/workbook/components/WorkbookFindDialog.vue";
import WorkbookStatusBar from "../modules/workbook/components/WorkbookStatusBar.vue";
import { useSpreadsheetWorkspaceController } from "./composables/useSpreadsheetWorkspaceController";
import WorkbookFileActions from "../modules/workbook-persistence/components/WorkbookFileActions.vue";
import WorkbookFileFeedback from "../modules/workbook-persistence/components/WorkbookFileFeedback.vue";
import { createIndexedDbWorkbookStore } from "../modules/workbook-persistence/indexedDbWorkbookStore";
import { useWorkbookPersistence } from "../modules/workbook-persistence/useWorkbookPersistence";
import { useWorkbookFileActions } from "../modules/workbook-persistence/useWorkbookFileActions";
import type { WorkbookStore } from "../modules/workbook-persistence/workbookStore";
import XlsxFileActions from "../modules/workbook-xlsx/components/XlsxFileActions.vue";
import XlsxFileFeedback from "../modules/workbook-xlsx/components/XlsxFileFeedback.vue";
import { useWorkbookXlsxActions } from "../modules/workbook-xlsx/useWorkbookXlsxActions";
import type { CellAddress, SheetDimensionAxis, SheetProperties } from "@sheetcraft/core/workbook";

const props = defineProps<{
  workbookStore?: WorkbookStore;
  imageAssetStore?: ImageAssetStore;
}>();
const formulaBarRef = ref<InstanceType<typeof WorkbookFormulaBar> | null>(null);
const findDialogVisible = ref(false);
const findDialogRef = ref<InstanceType<typeof WorkbookFindDialogType>>();
const findMode = ref<WorkbookFindMode>("find");

function setFindDialogRef(el: Element | ComponentPublicInstance | null): void {
  findDialogRef.value = (el as InstanceType<typeof WorkbookFindDialogType> | null) ?? undefined;
}
function setPivotFieldsPaneRef(el: Element | ComponentPublicInstance | null): void {
  pivotFieldsPaneRef.value = (el as InstanceType<typeof PivotFieldsPaneType> | null) ?? undefined;
}
function setPictureFormatComponentRef(el: Element | ComponentPublicInstance | null): void {
  pictureFormatComponentRef.value = el as InstanceType<typeof PictureFormatPaneType> | null;
}
function setChartFormatPaneRef(el: Element | ComponentPublicInstance | null): void {
  chartFormatPaneRef.value = (el as InstanceType<typeof ChartFormatPaneType> | null) ?? undefined;
}
function setShapeObjectFormatPaneRef(el: Element | ComponentPublicInstance | null): void {
  shapeObjectFormatPaneRef.value =
    (el as InstanceType<typeof ShapeFormatPaneType> | null) ?? undefined;
}

function restoreSearchFocus(): void {
  if (!findDialogVisible.value) {
    focusCellEditor();
  }
}
const gridId = `workbook-grid-${useId()}`;
const zoom = ref(100);
const showFormulaBar = ref(true);
const showHeaders = ref(true);
const showGridLines = ref(true);
const showAxisQuickTools = ref(false);
const eyeComfortEnabled = useEyeComfortMode();
const highlightEnabled = ref(false);
const highlightColor = ref("#22a06b");
const { fullscreen, fullscreenAvailable, toggleFullscreen } = useWorkbookFullscreen(() => {
  void MessagePlugin.warning(t("statusBar.fullscreenFailed"));
});
const horizontalScrollState = shallowReactive<SheetHorizontalScrollState>({
  position: 0,
  viewportSize: 0,
  contentSize: 0,
});

function updateHorizontalScrollState(state: SheetHorizontalScrollState): void {
  Object.assign(horizontalScrollState, state);
}

const workspaceEvents = createTypedEventBus<WorkspaceEvents>();
const {
  session,
  executeCommand,
  executeReplaceableCommand,
  recalculate,
  workbookRevision,
  workbookGeneration,
  replaceWorkbook,
  focusCellEditor,
  fitSelectionToViewport,
  handleFormulaReferenceKeydown,
  searchQuery,
  workbookFind,
  workbookGoTo,
  t,
  activeSheet,
  sheets,
  activeSheetViewState,
  activeAddress,
  activeAddressLabel,
  activeCellInput,
  activeSelectionRange,
  activeSelectionMode,
  fillSelection,
  activeSheetEvaluator,
  isFormattingSupported,
  activeSelectionStyle,
  formatPainterActive,
  formatPainterSticky,
  activeSelectionSummary,
  setSelectionDragging,
  dataToolState,
  activeValidationInfo,
  validationFeedback,
  acceptValidationInput,
  dismissValidationInput,
  mergeState,
  commitCell,
  commitCellValue,
  setCellImage,
  setFloatingImage,
  deleteFloatingImage,
  convertFloatingImageToCell,
  convertCellImageToFloating,
  pasteCells,
  clearCells,
  sortSelection,
  applyFilter,
  clearFilter,
  freeze,
  unfreeze,
  setFreezePanes,
  mergeSelection,
  unmergeSelection,
  applyCellStyle,
  convertNumberType,
  applyCellBorders,
  captureCellFormatSelection,
  captureConditionalFormattingSelection,
  setConditionalFormats,
  setConditionalFormatsForSheets,
  clearConditionalFormats,
  applyCellFormat,
  updateBorderFormat,
  adjustNumberFormatDecimals,
  adjustIndent,
  activateFormatPainter,
  applyFormatPainterTarget,
  cancelFormatPainter,
  resizeDimension,
  insertAxis,
  deleteAxis,
  moveAxis,
  selectSheet,
  updateSheetProperties,
  restoreSheet,
  addSheet,
  duplicateSheet,
  renameSheet,
  deleteSheet,
  moveSheet,
  updateActiveSheetViewState,
  navigateToAddress,
  traverseFromFormulaBar,
  fillSelectionRange,
  moveSelectionRange,
  toggleSelectionStyle,
  switchVisibleSheet,
  repeatLastAction,
  updateSearchQuery,
  undo,
  redo,
  setGridNavigator,
  clearGridClipboard,
  flushPendingGridEdit,
  hasPendingGridEdit,
  scrollGridHorizontally,
} = useSpreadsheetWorkspaceController({ events: workspaceEvents });

const workspaceRuntime = createWorkspaceRuntime({
  events: workspaceEvents,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  workbookGeneration,
  workbookRevision,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  executeCommand,
  executeReplaceableCommand,
  undo,
  redo,
  selectSheet,
  focusGrid: focusCellEditor,
  notify: (level, message) => {
    void MessagePlugin[level](message);
  },
});
provideWorkspaceRuntime(workspaceRuntime);

const cellEditSession = useCellEditSession({ onCommit: commitCell });
workspaceRuntime.coordinator.registerEditParticipant({
  id: "cell",
  priority: 10,
  isActive: () => cellEditSession.state.active,
  flush: () => cellEditSession.finish(),
  cancel: () => cellEditSession.cancel(),
});
workspaceRuntime.coordinator.registerClipboardOwner("cell", () => clearGridClipboard());
const hyperlinkActions = useHyperlinksController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getGeneration: () => workbookGeneration.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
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
const { draft: hyperlinkDraft } = hyperlinkActions;
const protectionActions = useProtectionController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getRange: () => activeSelectionRange.value,
  getRevision: () => workbookRevision.value,
  getGeneration: () => workbookGeneration.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
});
const {
  dialog: protectionDialog,
  canLockCells,
  lockedState,
  structureProtected,
} = protectionActions;
const protectedFormatting = computed(
  () => activeSheet.value.properties.protected && !activeSheet.value.protection?.formatCells,
);
const reviewActions = useReviewController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  navigate: (address) => navigateToAddress(formatCellAddress(address)),
  focus: focusCellEditor,
});
const {
  draft: noteDraft,
  error: noteError,
  notes: reviewNotes,
  showActiveNote,
  showAllNotes,
  hiddenNoteKeys,
  displayedNoteKeys,
  hasNote,
  hasSelectedNotes,
} = reviewActions;
const textReview = useTextReviewController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
});
const wordProofreading = useWordProofreading({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  navigateToCell: (sheetId, address) => {
    if (activeSheet.value.id !== sheetId) selectSheet(sheetId);
    void nextTick(() => navigateToAddress(formatCellAddress(address)));
  },
});
const cellStyleActions = useCellStylesController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () =>
    loading.value || fileBusy.value || xlsxBusy.value || activeSheet.value.properties.protected,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  focus: focusCellEditor,
});
const { customStyles: customCellStyles, modalOpen: cellStylesModalOpen } = cellStyleActions;
const tableActions = useTableStylesController({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getAddress: () => activeAddress.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
  focus: focusCellEditor,
});
const {
  activeTable,
  customStyles: customTableStyles,
  customPivotStyles: customPivotTableStyles,
  modalOpen: tableModalOpen,
} = tableActions;
const tableRangePicker = useRangeReferencePicker(() => activeSheet.value.name);
const { active: pickingTableRange, reference: pickedTableReference } = tableRangePicker;
watch(tableModalOpen, (open) => {
  if (!open) tableRangePicker.cancel();
});
const picturePreviewOnDoubleClick = ref(true);
const selectedPictureId = ref<string | null>(null);
const selectedPictureIds = ref<string[]>([]);
const pictureAlignmentReference = ref<PictureAlignmentReference>("selection");
const selectedOwnedPicturePath = shallowRef<PictureGroupPath | null>(null);
const selectedPicture = computed(() => {
  const image = activeSheet.value.floatingImages.find(
    (image) => image.id === selectedPictureId.value,
  );
  return image;
});
watch(
  () => activeSheet.value,
  () => {
    selectedPictureId.value = null;
    selectedPictureIds.value = [];
    selectedOwnedPicturePath.value = null;
  },
);
const sheetGridRef = shallowRef<InstanceType<typeof SheetGrid> | null>(null);
function setSheetGridRef(value: Element | ComponentPublicInstance | null): void {
  sheetGridRef.value = value as InstanceType<typeof SheetGrid> | null;
  setGridNavigator(value);
}
const {
  pageSetupVisible,
  pageSetupRangePicker,
  pickingPageSetupRange,
  pickedPageSetupReference,
  pageSetupRangeField,
  selectPageSetupReference,
  showPageBreaks,
  printPreviewVisible,
  returnToPrintPreview,
  watermarkVisible,
  backgroundConflictVisible,
  watermarkDialogValue,
  showPageRulers,
  showPageMargins,
  showPageWhiteSpace,
  pageRulerUnit,
  pageSetupTab,
  headerFooterTarget,
  activeViewMode,
  activePageSetup,
  lastCustomMargins,
  setPageWhiteSpace,
  openHeaderFooter,
  setViewMode,
  applyPageSetup,
  openPageSetup,
  changePageSetup,
  setPrintAreaFromSelection,
  changePageBreak,
  applyWatermark,
  saveCustomWatermark,
  openWatermark,
  applyWatermarkPreset,
  openPrintPreview,
  openPrintPageSetup,
  savePageSetup,
} = useWorkspacePageLayout({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getSelectionRange: () => activeSelectionRange.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionMode: () => activeSelectionMode.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  flushPendingEdit: () => sheetGridRef.value?.flushPendingEdit() !== false,
  executeCommand,
  focusCellEditor,
  getDecorations: () => decorations,
  showImageFeedback,
  t,
});
const duplicateInputError = computed(() => {
  const feedback = validationFeedback.value;
  if (feedback?.source !== "duplicate" || feedback.target.sheetId !== activeSheet.value.id)
    return undefined;
  return {
    address: feedback.target.address,
    title: t("dataTools.duplicates.rejectionTitle"),
    message: t("dataTools.duplicates.rejectionMessage"),
  };
});
const modalValidationFeedback = computed(() =>
  duplicateInputError.value ? undefined : validationFeedback.value,
);
watch(
  () => [
    cellEditSession.state.active,
    cellEditSession.state.draft,
    cellEditSession.state.owner?.sheetId,
    cellEditSession.state.owner?.address.row,
    cellEditSession.state.owner?.address.column,
    activeSheet.value.id,
  ],
  () => {
    if (validationFeedback.value?.source === "duplicate") dismissValidationInput();
  },
  { flush: "sync" },
);
const { locale } = useAppI18n();
const fillActions = createCellFillActions({
  getWorkbook: () => session.workbook,
  getSheetId: () => activeSheet.value.id,
  getRevision: () => workbookRevision.value,
  execute: executeReplaceableCommand,
});
const canFillRows = computed(
  () =>
    activeSelectionMode.value === "cells" &&
    activeSelectionRange.value.start.row < activeSelectionRange.value.end.row,
);
const canFillColumns = computed(
  () =>
    activeSelectionMode.value === "cells" &&
    activeSelectionRange.value.start.column < activeSelectionRange.value.end.column,
);
async function fillFromDataToolbar(direction: FillDirection): Promise<void> {
  if (
    loading.value ||
    fileBusy.value ||
    xlsxBusy.value ||
    imageBusy.value ||
    formatPainterActive.value
  )
    return;
  if (!cellEditSession.finish()) return;
  const generation = workbookGeneration.value;
  const sheetId = activeSheet.value.id;
  await nextTick();
  if (generation !== workbookGeneration.value || sheetId !== activeSheet.value.id) return;
  fillSelection(direction);
  focusCellEditor();
}
const activeSheetDisplay = useSheetDisplaySnapshot({
  getSheet: () => activeSheet.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getRevision: () => workbookRevision.value,
  getDateSystem: () => session.workbook.dateSystem,
  getTheme: () => session.workbook.theme,
});
const axisTools = createAxisToolActions({
  getSheet: () => activeSheet.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getLocale: () => locale.value,
  getDateSystem: () => session.workbook.dateSystem,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  getTheme: () => session.workbook.theme,
  getCellStyle: (address) => activeSheetDisplay.value.getCellStyle(address),
  measurer: browserCellTextMeasurer,
  flushPendingEdits: () => cellEditSession.finish(),
  execute: executeCommand,
  onError: () => {
    void MessagePlugin.warning(t("axisMenu.operationFailed"));
  },
});
const cellOperationActions = createCellOperationActions({
  getSheet: () => activeSheet.value,
  flushPendingEdits: () => cellEditSession.finish(),
  execute: executeCommand,
  onError: () => {
    void MessagePlugin.warning(t("axisMenu.operationFailed"));
  },
});
const contextMenuState = computed<SheetContextMenuState>(() => ({
  format: activeSelectionStyle.value,
  formattingDisabled: !isFormattingSupported.value || protectedFormatting.value,
  data: dataToolState.value,
  merge: mergeState.value,
}));
const contextActions = useSheetContextActions({
  getSheet: () => activeSheet.value,
  getRange: () => activeSelectionRange.value,
  getAddress: () => activeAddress.value,
  getState: () => contextMenuState.value,
  getGeneration: () => workbookGeneration.value,
  flush: () => cellEditSession.finish(),
  execute: executeCommand,
  axis: axisTools,
  cells: cellOperationActions,
  focus: focusCellEditor,
  onError: () => {
    void MessagePlugin.warning(t("axisMenu.operationFailed"));
  },
  applyFilter,
  runExisting: ({ action, range }) => {
    switch (action.type) {
      case "insert": {
        const address = action.direction === "before" ? range.start : range.end;
        const index =
          (action.axis === "row" ? address.row : address.column) +
          (action.direction === "after" ? 1 : 0);
        insertAxis({ axis: action.axis, index, count: action.count });
        break;
      }
      case "delete": {
        const index = action.axis === "row" ? range.start.row : range.start.column;
        const count = (action.axis === "row" ? range.end.row : range.end.column) - index + 1;
        deleteAxis({ axis: action.axis, index, count });
        break;
      }
      case "formatCells":
        openCellFormat("number");
        break;
      case "formatPainter":
        activateFormatPainter();
        break;
      case "sort":
        sortSelection(action.direction);
        break;
      case "clearFilter":
        clearFilter();
        break;
      case "applyStyle":
        applyCellStyle(action.patch);
        break;
      case "applyBorders":
        applyCellBorders(action.action);
        break;
      case "updateBorderFormat":
        updateBorderFormat(action.patch);
        break;
      case "merge":
        mergeSelection(action.mode);
        break;
      case "unmerge":
        unmergeSelection();
        break;
      case "autoSum":
        formulaTools.aggregate("SUM");
        break;
    }
  },
});
const { statisticsRange, choiceAddress, filterState: contextFilterState } = contextActions;
watch(workbookGeneration, () => cellEditSession.cancel(), { flush: "sync" });
const {
  cellFormatSelection,
  cellFormatInitialTab,
  conditionalFormattingSelection,
  conditionalFormattingSheets,
  conditionalFormatQuickRule,
  conditionalFormatRangePicker,
  conditionalFormatPickingValue,
  pickingConditionalFormatRange,
  pickedConditionalFormatReference,
  openCellFormat,
  closeCellFormat,
  confirmCellFormat,
  openConditionalFormatting,
  closeConditionalFormatting,
  selectConditionalFormatReference,
  selectConditionalFormatValueReference,
  saveConditionalFormats,
  saveConditionalFormatSheets,
  clearConditionalFormatRules,
} = useWorkspaceCellFormatting({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getSheets: () => sheets.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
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

function onSelectSheet(sheetId: string): void {
  if (sparklineActions.pickerOwner.value) {
    const target = sparklineDialog.value?.workbook.sheets.get(sheetId);
    if (target && !target.dashboard && !target.properties.hidden) selectSheet(sheetId);
    return;
  }
  if (pickingControlRange.value) {
    const target = controlDialog.value?.workbook.sheets.get(sheetId);
    if (target && !target.dashboard && !target.properties.hidden) selectSheet(sheetId);
    return;
  }
  if (sparklineDates.picking.value) {
    sparklineDates.selectPickerSheet(sheetId);
    return;
  }
  if (sheetGridRef.value?.flushPendingShapeTextEdit() === false) return;
  if (cellEditSession.state.composing) return;
  if (cellEditSession.state.active && cellEditSession.state.draft.startsWith("=")) {
    cellEditSession.activateSurface("formula-bar");
    selectSheet(sheetId);
    void nextTick(focusFormulaBarOrGrid);
    return;
  }
  if (cellEditSession.finish()) selectSheet(sheetId);
}

async function onTraverseFromFormulaBar(payload: {
  address: { row: number; column: number };
  direction: "up" | "down" | "left" | "right";
  sheetId?: string;
}): Promise<void> {
  if (payload.sheetId && payload.sheetId !== activeSheet.value.id) {
    selectSheet(payload.sheetId);
    await nextTick();
  }
  traverseFromFormulaBar(payload);
}

function onCancelFormulaEdit(sheetId?: string): void {
  if (sheetId && sheetId !== activeSheet.value.id) selectSheet(sheetId);
  void nextTick(focusCellEditor);
}

const assetStore = props.imageAssetStore ?? createIndexedDbImageAssetStore();
const workbookTheme = computed(() => {
  void workbookRevision.value;
  return session.workbook.theme;
});
provide(workbookThemeKey, workbookTheme);
const themeDialogVisible = ref(false);
const pageThemeController = usePageThemeController({
  isBusy: () =>
    loading.value ||
    fileBusy.value ||
    xlsxBusy.value ||
    [...session.workbook.sheets.values()].some((sheet) => sheet.properties.protected),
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
watch(watermarkVisible, (visible) => {
  if (!visible) decorations.cancelWatermark();
});
const { busy: decorationBusy, current: pageDecoration, feedback: decorationFeedback } = decorations;
watch(decorationFeedback, (feedback) => {
  if (feedback) void MessagePlugin.error(t(`pageDecoration.${feedback}`));
});

const {
  urls: imageAssetUrls,
  sizes: imageAssetSizes,
  loading: loadingImageAssetIds,
  missing: missingImageAssetIds,
} = useImageAssetUrls(() => session.workbook, assetStore);
const pictureOwnerGeneration = ref(0);
watch(
  () => [session.workbook, activeSheet.value, workbookGeneration.value],
  () => {
    pictureOwnerGeneration.value += 1;
  },
  { flush: "sync" },
);
const pictureCellConversion = usePictureCellConversion({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => pictureOwnerGeneration.value,
  getSelectedIds: () => selectedPictureIds.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  flushPendingEdits: () =>
    cellEditSession.finish() && (sheetGridRef.value?.applyPendingPictureCrop() ?? true),
  apply: convertFloatingImageToCell,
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
  convertCellImageToFloating,
});
const pictureCellOverwriteConfirmation = computed<PictureCellOverwriteConfirmation | null>(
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
function showImageFeedback(key: MessageKey): void {
  if (key === "image.unchanged" || key === "clipboard.readyToMove") {
    workspaceRuntime.notify("info", t(key));
  } else if (
    key === "image.inserted" ||
    key === "image.copied" ||
    key === "image.convertedToFloating"
  ) {
    workspaceRuntime.notify("success", t(key));
  } else {
    workspaceRuntime.notify("error", t(key));
  }
}
watch(
  imageActions.feedback,
  (key) => {
    if (key) showImageFeedback(key);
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
  getActiveTable: () => activeTable.value,
  customPivotTableStyles,
  getSelectedShapeObjectPaths: () => selectedShapeObjectPaths.value,
  workbookGeneration,
  workbookRevision,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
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
  t,
});
const {
  pivotActions,
  editingPivot,
  activePivot,
  pivotFieldsVisible,
  pivotFieldSettingsOpen,
  pivotFieldsPaneRef,
  pivotStyles,
  pivotDisabled,
  pivotActiveField,
  pivotGroupField,
  pivotGrouping,
  openPivotFields,
  openPivotFieldSettings,
  pivotRangePicker,
  pickingPivotRange,
  pickedPivotReference,
  tableSlicers,
  controlActions,
  controlDialog,
  editingControl,
  controlRangePicker,
  pickingControlRange,
  pickedControlReference,
  attachmentActions,
  viewingAttachment,
  attachmentBusy,
  insertingAttachment,
  flowcharts,
  mindMaps,
  mindMapEditor,
  flowchartEditor,
  cameraActions,
  editingCamera,
  cameraRangePicker,
  pickingCameraRange,
  pickedCameraReference,
  sparklineActions,
  sparklineDialog,
  sparklineDraft,
  sparklineToolContext,
  sparklineRangePicker,
  sparklineDataOptions,
  sparklineDates,
  sparklineAxisLimit,
  pickingSparklineRange,
  pickedSparklineReference,
  sparklinePicker,
  selectedChartId,
  selectedSlicerId,
  selectedSlicer,
  selectedSlicerState,
  dashboards,
  creatingDashboard,
  editingDashboard,
  pickingDashboardRange,
  dashboardReference,
} = pivotAndObjectsController;
const chartsController = useWorkspaceCharts({
  runtime: workspaceRuntime,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  selectedChartId,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  flushCellEdit: () => cellEditSession.finish(),
  flushGridOrCellEdit: () => sheetGridRef.value?.flushPendingEdit() ?? cellEditSession.finish(),
  executeCommand,
  selectSheet,
  selectDrawing: (drawingId) => sheetGridRef.value?.selectDrawing(drawingId),
  openPivotFields,
  t,
});
const {
  chartFormatPaneVisible,
  chartFormatPaneRef,
  chartFormatTarget,
  chartActions,
  chartDialog,
  editingChart,
  chartSourceDialog,
  chartObjectContext,
  chartLayoutPreview,
  chartFormatControls,
  chartFormatContext,
  chartFormatChoices,
  selectChartFormatElement,
  chartRangePicker,
  pickingChartRange,
  pickedChartReference,
  chartPicker,
} = chartsController;
watch(
  [activeSheet, workbookGeneration],
  () => {
    selectedChartId.value = null;
    selectedSlicerId.value = null;
    chartFormatPaneVisible.value = false;
    chartFormatTarget.value = { kind: "chart" };
  },
  { flush: "sync" },
);
watch(workbookGeneration, () => {
  drawingActions.close();
  symbolDialog.value = undefined;
});
function insertPivot(chart: boolean): void {
  if (chart && activePivot.value) chartActions.insertPivot(activePivot.value.id);
  else if (!activePivot.value) pivotActions.open(chart);
}
function editSheetDrawing(drawing: SheetDrawing): void {
  if (drawing.kind !== "equation") cancelPendingEquationOpen();
  if (drawing.kind === "shapeGroup") {
    openShapeGroupFormat(drawing, [drawing.id]);
    return;
  }
  if (drawing.kind === "chart") chartActions.edit(drawing);
  else if (drawing.kind === "control") controlActions.open(drawing);
  else if (drawing.kind === "attachment") {
    if (!flowcharts.open("gallery", drawing) && !mindMaps.open("workbook", drawing))
      attachmentActions.viewing.value = drawing;
  } else if (drawing.kind === "camera") cameraActions.open(drawing);
  else if (drawing.kind === "slicer") {
    sheetGridRef.value?.selectDrawing(drawing.id);
    tableSlicers.openSettings(drawing);
  } else if (drawing.kind === "equation") beginEquationEdit(drawing);
  else drawingActions.edit(drawing);
}
const {
  symbolDialog,
  symbolVisible,
  symbolPreferences,
  openSymbolDialog,
  insertSymbol,
  quickSymbolInsert,
  captureBusy,
  recordingToolOpen,
  recordingModal,
  openRecorder,
  closeRecorder,
  insertRecording,
  canCaptureScreen,
  screenCapture,
  requestingCapture,
  preparingFrame,
  insertScreenCapture,
  acquireScreenCapture,
  insertCapturedRegion,
} = useWorkspaceInsertCapture({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  getActiveAddress: () => activeAddress.value,
  getActiveCellInput: () => activeCellInput.value,
  cellEditSession,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  isImageBusy: () => imageBusy.value,
  focusCellEditor,
  focusFormulaBarOrGrid,
  pasteFloatingImage: (file, address) => imageActions.pasteImageFile(file, "floating", address),
  insertRecordingAttachment: (file) => Boolean(attachmentActions.requestInsert("icon", file)),
  t,
});
const persistence = useWorkbookPersistence({
  store: props.workbookStore ?? createIndexedDbWorkbookStore(),
  getWorkbook: () => session.workbook,
  getRevision: () => workbookRevision.value,
  replaceWorkbook,
});
const { loading, status: saveStatus, error: saveError } = persistence;
const fileActions = useWorkbookFileActions({
  persistence,
  assetStore,
  getWorkbook: () => session.workbook,
  flushPendingEdits: () => cellEditSession.finish() && flushPendingGridEdit(),
  hasPendingEdits: () => cellEditSession.hasPendingEdit() || hasPendingGridEdit(),
  isBlocked: () =>
    xlsxActions.busy.value ||
    xlsxActions.passwordRequired.value ||
    xlsxActions.confirmation.value !== undefined,
});
const { busy: fileBusy, confirmation, feedback } = fileActions;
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
  flushPendingEdits: () => cellEditSession.finish() && flushPendingGridEdit(),
  hasPendingEdits: () => cellEditSession.hasPendingEdit() || hasPendingGridEdit(),
  isBlocked: () => fileBusy.value || confirmation.value !== undefined || imageBusy.value,
});
const {
  busy: xlsxBusy,
  confirmation: xlsxConfirmation,
  feedback: xlsxFeedback,
  report: xlsxReport,
} = xlsxActions;

const workbookPrintSheets = computed(() => {
  void workbookRevision.value;
  return [...session.workbook.sheets.values()].map((sheet) => ({
    sheet,
    evaluator:
      activeSheetEvaluator.value.forSheet?.(sheet.id) ??
      createWorkbookEvaluator(session.workbook, sheet.id),
    setup: sheet.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP,
    displayedNoteKeys: reviewActions.getDisplayedNoteKeys(sheet),
  }));
});
const chartPrintSheetResolver = computed(() => {
  void workbookRevision.value;
  const workbook = session.workbook;
  return (id: string) => workbook.sheets.get(id);
});
const shapeObjectFormatPaneRef = ref<InstanceType<typeof ShapeFormatPaneType>>();
const shapeFormatController = useWorkspaceShapeFormat({
  runtime: workspaceRuntime,
  shapeObjectFormatPaneRef,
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
    if (selectedChartId.value !== id) {
      chartFormatPaneVisible.value = false;
      chartFormatTarget.value = { kind: "chart" };
    }
    selectedChartId.value = activeSheet.value.drawings?.some(
      (node) => node.id === id && node.kind === "chart",
    )
      ? id
      : null;
    selectedSlicerId.value = activeSheet.value.drawings?.some(
      (node) => node.id === id && node.kind === "slicer",
    )
      ? id
      : null;
  },
  t,
});
const {
  getShapePaintAssetSize,
  textBoxReferenceResolver,
  prepareWorkspaceDrawing,
  drawingActions,
  editingDrawing,
  shapeFormatPane,
  shapeGroupFormatPane,
  shapeConnectorFormatPane,
  shapeTextEditSelection,
  shapeTextEdit,
  shapeTextEditCallbacks,
  shapeFormatPresentation,
  closeAllShapeFormatPanes,
  startShapeTextEdit,
  textBoxReferenceActions,
  textBoxReferenceDialog,
  textBoxReferencePicker,
  pickingTextBoxReference,
  pickedTextBoxReference,
  textBoxReferencePickerCallbacks,
  openShapeGroupFormat,
  selectedShapeGroupChanged,
  shapePaintAssets,
  beforeShapeFormatTabChange,
  openShapeFormat,
  selectedShapeChanged,
  shapeInteractionBlocked,
  shapeCreation,
  selectedShapeObjectPaths,
  selectedShapeObjectsChanged,
  shapeRibbonFormat,
  shapeRibbonSnapshot,
  shapeRibbonCapabilities,
  shapeRibbonIntent,
  ownsSelectedShapeFieldTarget,
  selectedShapePaneFieldLease,
  flushSelectedShapeFieldDrafts,
  beforeShapeContextChange,
  shapeObjectControls,
  shapeRibbonObjectTools,
  activeShapeFormatPaneSnapshot,
  activeShapeFormatPaneCapabilities,
  activeShapeFormatPaneIntent,
  activeShapeFormatInitialTab,
} = shapeFormatController;
const {
  equationEdit,
  equationPlaceholdersHidden,
  cancelPendingEquationOpen,
  beginEquationEdit,
  editOwnedDrawing,
  equationInsertHandler,
  equationMatrixCell,
  insertEquationTemplate,
  insertEquationSymbol,
  insertEquationNormalText,
  editEquationMathOption,
} = useWorkspaceEquationEditing({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getWorkbookRevision: () => workbookRevision.value,
  getActiveAddress: () => activeAddress.value,
  getMetrics: () => sheetGridRef.value?.getShapeFrameContext?.(activeSheet.value)?.metrics,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  flush: () =>
    sheetGridRef.value
      ? sheetGridRef.value.flushPendingShapeTextEdit() && sheetGridRef.value.flushPendingCellEdit()
      : cellEditSession.finish(),
  executeCommand,
  getEquationName: () => t("equation.equation"),
  closeCompetingDrawingsAndPanes: () => {
    drawingActions.close();
    shapeFormatPane.close();
    shapeGroupFormatPane.close();
    shapeConnectorFormatPane.close();
  },
  editGroupLeafDrawing: drawingActions.editGroupLeaf,
});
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
const {
  shapeClipboard,
  shapeClipboardEpoch,
  shapeClipboardTransferConfirmation,
  canPasteShapeObjects,
  shapeClipboardHandlers,
  clearCompetingShapeClipboard,
  captureCompetingShapeClipboardCopy,
  wordArtInsertHandler,
  shapeInsertHandler,
  drawingTextBoxHandler,
  drawingConfirmHandler,
} = useWorkspaceShapeClipboard({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  workbookGeneration,
  workbookRevision,
  getDocumentRevision: () => session.history.revision,
  locale,
  getShapeMetrics: (sheet) => sheetGridRef.value?.getShapeFrameContext(sheet)?.metrics,
  getSelectedShapeObjects: () =>
    sheetGridRef.value?.getSelectedShapeObjects() ?? selectedShapeObjectPaths.value,
  getShapeObjectSelectionRevision: () => sheetGridRef.value?.getShapeObjectSelectionRevision(),
  selectShapeObjects: (paths) => sheetGridRef.value?.selectShapeObjects(paths) ?? false,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
  isWordArtBusy: () =>
    loading.value || fileBusy.value || xlsxBusy.value || shapeInteractionBlocked.value,
  isShapeTextEditing: () => Boolean(shapeTextEdit.snapshot.value),
  flushPendingEdit: () => sheetGridRef.value?.flushPendingEdit() ?? cellEditSession.finish(),
  executeCommand,
  prepareDrawing: (sheet, metrics, next, owner, forest) =>
    prepareWorkspaceDrawing(sheet, metrics, next, owner, forest, "preserve-geometry"),
  getShapePaintAssetSize,
  drawingActions,
  shapeCreation,
  startShapeTextEdit,
  t,
});
const pictureAssetTools = usePictureAssetTools({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getGeneration: () => pictureOwnerGeneration.value,
  getSelectedIds: () => selectedPictureIds.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  assetStore,
  getFrameContext: () => sheetGridRef.value?.getPictureFrameContext?.(activeSheet.value),
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageActions.busy.value,
  execute: executeCommand,
  feedback: (key, error) => {
    void (error ? MessagePlugin.error(t(key)) : MessagePlugin.success(t(key)));
  },
});
const imageBusy = computed(() => imageActions.busy.value || pictureAssetTools.busy.value);
const pictureTools = usePictureTools({
  getSheet: () => activeSheet.value,
  getSelectedPath: () => selectedOwnedPicturePath.value,
  selectedIds: selectedPictureIds,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value,
  execute: executeCommand,
  getFrameContext: () => sheetGridRef.value?.getPictureFrameContext?.(activeSheet.value),
});
workspaceRuntime.coordinator.registerClipboardOwner("shape", clearCompetingShapeClipboard);
const pictureToolbarRef = ref<InstanceType<typeof PictureToolbarType> | null>(null);
const pictureOwnedLeafRibbonRef = ref<InstanceType<typeof PictureOwnedLeafRibbonType> | null>(null);
const pictureFormatComponentRef = ref<InstanceType<typeof PictureFormatPaneType> | null>(null);
const {
  performPictureGroup,
  deleteOwnedPictures,
  picturePaneImageAvailable,
  picturePaneHandlers,
  selectedOwnedPictureLeaf,
  pictureEffectsFocusReturn,
  pictureFormatVisible,
  pictureFormatInitialTab,
  pictureFormatInitialPaint,
  pictureIntrinsic,
  pictureIntrinsicRetry,
  pictureOriginalResetOwner,
  beforePictureFormatPaneInteraction,
  pictureFormatPane,
  picturePaintAssets,
  pictureFormatLabel,
  openOwnedPictureFormat,
  closeOwnedPictureFormat,
  pictureSourceRibbonOwner,
  performPictureContextSourceAction,
  pictureToolbarOwner,
  pictureDialogs,
  pictureAnnotation,
} = useWorkspacePictureFormat({
  runtime: workspaceRuntime,
  pictureFormatComponentRef,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookRevision: () => workbookRevision.value,
  getPictureOwnerGeneration: () => pictureOwnerGeneration.value,
  selectedPictureId,
  selectedPictureIds,
  selectedOwnedPicturePath,
  selectedPicture,
  imageAssetUrls,
  assetStore,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value,
  isPageLayoutMode: () => activeViewMode.value === "page-layout",
  isPictureInteractionBlocked: () =>
    gridInert.value ||
    imageBusy.value ||
    cellEditSession.state.active ||
    cellEditSession.state.composing ||
    Boolean(shapeTextEdit.snapshot.value) ||
    Boolean(equationEdit.snapshot.value),
  isEffectsFocusReturnBlocked: () =>
    gridInert.value ||
    imageBusy.value ||
    Boolean(activeRangePicker.value) ||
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
  getEffectsTrigger: (mode) =>
    mode === "owned"
      ? (pictureOwnedLeafRibbonRef.value?.getEffectsTrigger() ?? null)
      : (pictureToolbarRef.value?.getEffectsTrigger() ?? null),
  showImageFeedback,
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

const encryptDocumentVisible = ref(false);
function openDocumentEncryption(): void {
  if (loading.value || fileBusy.value || xlsxBusy.value || !cellEditSession.finish()) return;
  encryptDocumentVisible.value = true;
}
async function exportEncryptedDocument(password: string): Promise<void> {
  await xlsxActions.exportXlsx(password);
  if (xlsxFeedback.value?.key === "xlsx.feedback.exported" || xlsxConfirmation.value === "export")
    encryptDocumentVisible.value = false;
}
watch(workbookGeneration, () => {
  encryptDocumentVisible.value = false;
});

const formulaTools = useFormulaToolsController({
  getWorkbook: () => session.workbook,
  getSelection: () => ({
    address: activeAddress.value,
    range: activeSelectionRange.value,
  }),
  getSheetEvaluator: () => activeSheetEvaluator.value,
  editSession: cellEditSession,
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value,
  execute: executeCommand,
  focusFormulaBar: focusFormulaBarOrGrid,
  recalculate,
});
const duplicateErrorChecks = useDuplicateErrorChecks({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getEvaluator: () => activeSheetEvaluator.value,
  getRevision: () => workbookRevision.value,
});
const {
  errorCells: duplicateErrorCells,
  settings: duplicateCheckSettings,
  ignoredCount: ignoredDuplicateCount,
} = duplicateErrorChecks;
const activeCellErrorKind = computed(() =>
  duplicateErrorChecks.errorKinds.value.get(
    `${activeAddress.value.row}:${activeAddress.value.column}`,
  ),
);
function trimActiveCellErrorSpaces(): void {
  if (loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value) return;
  if (!cellEditSession.finish()) return;
  const content = getCellContent(activeSheet.value, activeAddress.value);
  if (content?.kind !== "literal" || typeof content.value !== "string") return;
  const trimmed = content.value.trim();
  if (trimmed === content.value) return;
  executeCommand({
    type: "setCellContents",
    changes: [
      {
        sheetId: activeSheet.value.id,
        address: activeAddress.value,
        content: trimmed === "" ? null : { kind: "literal", value: trimmed },
      },
    ],
  });
  void nextTick(focusCellEditor);
}
function recalculateFromCellError(): void {
  if (loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value) return;
  if (!cellEditSession.finish()) return;
  recalculate();
  void nextTick(focusCellEditor);
}
const activeCellErrorDescription = computed(() =>
  describeCellErrorCheck(activeCellErrorKind.value, t, {
    trimActiveSpaces: trimActiveCellErrorSpaces,
    recalculateWorkbook: recalculateFromCellError,
  }),
);
const duplicateErrorOptionsVisible = ref(false);
function openDuplicateErrorOptions(): void {
  if (
    loading.value ||
    fileBusy.value ||
    xlsxBusy.value ||
    imageBusy.value ||
    !cellEditSession.finish()
  )
    return;
  duplicateErrorOptionsVisible.value = true;
}
function closeDuplicateErrorOptions(): void {
  duplicateErrorOptionsVisible.value = false;
  void nextTick(focusCellEditor);
}
function confirmDuplicateErrorOptions(payload: {
  settings: ErrorCheckSettings;
  resetIgnored: boolean;
}): void {
  duplicateErrorChecks.applySettings(payload.settings, payload.resetIgnored);
  closeDuplicateErrorOptions();
}
function convertCellErrorValues(scope: "cell" | "selection" | "sheet"): void {
  if (loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value) return;
  if (!cellEditSession.finish()) return;
  convertNumberType("text-to-number", scope, { allowPrecisionLoss: true });
  void nextTick(focusCellEditor);
}
function ignoreSelectedDuplicateErrors(): void {
  duplicateErrorChecks.ignoreRange(activeSelectionRange.value);
  void nextTick(focusCellEditor);
}
function ignoreAllDuplicateErrors(): void {
  duplicateErrorChecks.ignoreAll(activeCellErrorKind.value);
  void nextTick(focusCellEditor);
}
function editErrorInFormulaBar(): void {
  if (!activeSheet.value.properties.protected) {
    void nextTick(focusFormulaBarOrGrid);
  }
}
watch([workbookGeneration, () => activeSheet.value.id], () => {
  duplicateErrorOptionsVisible.value = false;
});
const dataTools = useDataToolsController({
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
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value,
  execute: (command) => {
    const changed = executeCommand(command);
    if (changed) clearGridClipboard();
    return changed;
  },
  flush: () => cellEditSession.finish(),
  focusSheet: focusCellEditor,
  recalculate,
});
const {
  disabled: dataToolsDisabled,
  capabilities: dataToolCapabilities,
  filterActive: dataFilterActive,
} = dataTools;
const {
  history: findHistory,
  replacement: findReplacement,
  replacementFormat: findReplacementFormat,
  replacementFormatSummary: findReplacementFormatSummary,
  format: findFormat,
  options: findOptions,
  optionsExpanded: findOptionsExpanded,
  results: findResults,
  resultCount: findResultCount,
  hasSearchedAll: findHasSearchedAll,
  status: findStatus,
  formatSummary: findFormatSummary,
} = workbookFind;
const {
  findDialogMounted,
  findFormatTarget,
  findFormatDraft,
  findFormatPicker,
  pickingFindFormat,
  pickedFindFormatReference,
  openFind,
  runFind,
  runFindAll,
  runReplace,
  runGoTo,
  selectGoToResult,
  selectFindResult,
  configureFindFormat,
  confirmFindFormat,
  pickFindFormat,
} = useWorkspaceFindAndGoTo({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  getActiveAddress: () => activeAddress.value,
  cellEditSession,
  workbookFind,
  workbookGoTo,
  findDialogVisible,
  findDialogRef,
  findMode,
  isShortcutBlocked: () =>
    formulaEditorVisible.value ||
    formulaInsertVisible.value ||
    Boolean(activeRangePicker.value) ||
    Boolean(cellFormatSelection.value),
});
const {
  simulationRangePicker,
  pickingSimulationRange,
  pickedSimulationReference,
  selectSimulationReference,
  proofreadingRangePicker,
  pickingProofreadingRange,
  pickedProofreadingReference,
  selectProofreadingReference,
  splitRangePicker,
  pickingSplitRange,
  pickedSplitReference,
  selectSplitReference,
  validationRangePicker,
  pickingValidationRange,
  pickedValidationReference,
  validationPickingCell,
  selectValidationReference,
  dropdownRangePicker,
  pickingDropdownRange,
  pickedDropdownReference,
  selectDropdownReference,
  fillRankRangePicker,
  pickingFillRankRange,
  pickedFillRankReference,
  fillRankPickingDestination,
  selectFillRankSource,
  selectFillRankDestination,
  advancedRangePicker,
  pickingAdvancedRange,
  pickedAdvancedReference,
  advancedRangeField,
  pickAdvancedFilterRange,
  duplicateRangePicker,
  pickingDuplicateRange,
  pickedDuplicateReference,
  pickDuplicateRange,
  comparisonRangePicker,
  pickingComparisonRange,
  pickedComparisonReference,
  pickComparisonRange,
  lookupFillRangePicker,
  pickingLookupFillRange,
  pickedLookupFillReference,
  pickLookupFillRange,
  consolidateRangePicker,
  pickingConsolidateRange,
  pickedConsolidateReference,
  selectConsolidateSourceReference,
  pickConsolidateRange,
  dataToolsModalOpen,
  activeDataRangePicker,
} = useWorkspaceDataRangePickers({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  selectSheet,
  dataTools,
  duplicateErrorOptionsVisible,
});

function chooseValidationValue(payload: {
  address: CellAddress;
  value: string | number | boolean;
}): void {
  if (!cellEditSession.finish()) return;
  commitCellValue(payload);
  void nextTick(focusCellEditor);
}

function retryValidationInput(): void {
  dismissValidationInput();
  void nextTick(() =>
    cellEditSession.state.surface === "formula-bar" ? focusFormulaBarOrGrid() : focusCellEditor(),
  );
}

function cancelValidationInput(): void {
  dismissValidationInput();
  cellEditSession.cancel();
  void nextTick(focusCellEditor);
}

function handleAcceptValidationInput(): void {
  if (!acceptValidationInput()) return;
  cellEditSession.cancel();
  void nextTick(focusCellEditor);
}

function toggleOutline(payload: { id: string; collapsed: boolean }): void {
  if (dataToolsDisabled.value || !cellEditSession.finish()) return;
  executeCommand(
    createSetSheetOutlineGroupCollapsedCommand(activeSheet.value.id, payload.id, payload.collapsed),
  );
}

function showOutlineLevel(payload: { axis: SheetDimensionAxis; level: number }): void {
  if (dataToolsDisabled.value || !cellEditSession.finish()) return;
  executeCommand(
    createSetSheetOutlineLevelCommand(activeSheet.value.id, payload.axis, payload.level),
  );
}
const {
  disabled: formulaToolsDisabled,
  editTargetSheet,
  namesVisible,
  recentFunctions,
  calculationSettings,
} = formulaTools;
const formulaReadOnly = computed(() => {
  void workbookRevision.value;
  return !canEditCell(
    editTargetSheet.value,
    cellEditSession.state.owner?.address ?? activeAddress.value,
  );
});
const formulaInsertVisible = ref(false);

function closeFormulaInsert(): void {
  formulaInsertVisible.value = false;
  void nextTick(focusFormulaBarOrGrid);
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
  isBusy: () => loading.value || fileBusy.value || xlsxBusy.value || imageBusy.value,
  focusFormulaBar: focusFormulaBarOrGrid,
});
const {
  visible: formulaEditorVisible,
  previewing: formulaPreviewing,
  previewValue: formulaPreviewValue,
  disabled: formulaEditorDisabled,
} = formulaEditor;
watch(workbookGeneration, () => {
  formulaEditor.reset();
  formulaInsertVisible.value = false;
  namesVisible.value = false;
  recentFunctions.value = [];
});

const protectionRangePicker = useRangeReferencePicker(() => activeSheet.value.name);
const { active: pickingProtectionRange, reference: pickedProtectionReference } =
  protectionRangePicker;
async function selectProtectionReference(current: string): Promise<string | undefined> {
  const workbook = session.workbook;
  const sheetId = activeSheet.value.id;
  const selected = await protectionRangePicker.selectReference(current);
  if (
    selected === undefined ||
    session.workbook !== workbook ||
    protectionDialog.value !== "ranges"
  )
    return undefined;
  const resolved = resolveRangeReference(workbook, selected, sheetId);
  if (!resolved || resolved.sheetId !== sheetId) return undefined;
  return `${formatCellAddress(resolved.range.start)}:${formatCellAddress(resolved.range.end)}`;
}
watch(protectionDialog, (dialog) => {
  if (dialog !== "ranges") protectionRangePicker.cancel();
});

const nameRangePicker = useRangeReferencePicker(() => activeSheet.value.name);
const { active: pickingNameRange, reference: pickedNameReference } = nameRangePicker;
const activeRangePicker = computed(() => {
  if (pickingDashboardRange.value) return dashboards.picker;
  if (pickingTextBoxReference.value) return textBoxReferencePicker;
  if (pickingProtectionRange.value) return protectionRangePicker;
  if (pickingTableRange.value) return tableRangePicker;
  if (pickingPivotRange.value) return pivotRangePicker;
  if (pickingControlRange.value) return controlRangePicker;
  if (pickingCameraRange.value) return cameraRangePicker;
  if (pickingChartRange.value) return chartRangePicker;
  if (pickingSparklineRange.value) return sparklineRangePicker;
  if (pickingPageSetupRange.value) return pageSetupRangePicker;
  if (pickingFindFormat.value) return findFormatPicker;
  if (activeDataRangePicker.value) return activeDataRangePicker.value;
  if (pickingConditionalFormatRange.value) return conditionalFormatRangePicker;
  if (pickingNameRange.value) return nameRangePicker;
  return undefined;
});
const activeRangePickerView = computed(() => {
  if (pickingDashboardRange.value) {
    return {
      key: "dashboard",
      reference: dashboardReference.value,
      title: t("dashboard.pick"),
      hint: t("dashboard.pickHint"),
      editSessionId: cellEditSession.id,
      confirm: dashboards.picker.confirm,
      cancel: dashboards.picker.cancel,
    };
  }
  if (pickingTextBoxReference.value) {
    return {
      key: "textbox",
      reference: pickedTextBoxReference.value,
      title: t("drawing.textBoxReferenceSource"),
      hint: t("drawing.textBoxReferenceHint"),
      confirm: textBoxReferencePickerCallbacks.value.confirm,
      cancel: textBoxReferencePickerCallbacks.value.cancel,
    };
  }
  if (pickingProtectionRange.value) {
    return {
      key: "protection",
      reference: pickedProtectionReference.value,
      confirm: protectionRangePicker.confirm,
      cancel: protectionRangePicker.cancel,
    };
  }
  if (pickingTableRange.value) {
    return {
      key: "table",
      reference: pickedTableReference.value,
      title: t("tables.selectRange"),
      editSessionId: cellEditSession.id,
      confirm: tableRangePicker.confirm,
      cancel: tableRangePicker.cancel,
    };
  }
  if (pickingPivotRange.value) {
    return {
      key: "pivot",
      reference: pickedPivotReference.value,
      editSessionId: cellEditSession.id,
      confirm: pivotRangePicker.confirm,
      cancel: pivotRangePicker.cancel,
    };
  }
  if (pickingControlRange.value) {
    return {
      key: "control",
      reference: pickedControlReference.value,
      editSessionId: cellEditSession.id,
      confirm: controlRangePicker.confirm,
      cancel: controlRangePicker.cancel,
    };
  }
  if (pickingCameraRange.value) {
    return {
      key: "camera",
      reference: pickedCameraReference.value,
      editSessionId: cellEditSession.id,
      confirm: cameraRangePicker.confirm,
      cancel: cameraRangePicker.cancel,
    };
  }
  if (pickingChartRange.value && chartPicker.value) {
    return {
      key: `chart-${chartPicker.value.id}`,
      reference: pickedChartReference.value,
      editSessionId: cellEditSession.id,
      confirm: chartPicker.value.confirm,
      cancel: chartPicker.value.cancel,
    };
  }
  if (pickingSparklineRange.value && sparklinePicker.value) {
    return {
      key: `sparkline-${sparklinePicker.value.id}`,
      reference: pickedSparklineReference.value,
      editSessionId: cellEditSession.id,
      confirm: sparklinePicker.value.confirm,
      cancel: sparklinePicker.value.cancel,
    };
  }
  if (pickingPageSetupRange.value) {
    return {
      key: "page-setup",
      reference: pickedPageSetupReference.value,
      title: t(
        pageSetupRangeField.value === "printArea"
          ? "pageLayout.printArea"
          : pageSetupRangeField.value === "titleColumns"
            ? "pageLayout.titleColumns"
            : pageSetupRangeField.value === "bottomTitleRows"
              ? "pageLayout.bottomTitleRows"
              : "pageLayout.titleRows",
      ),
      confirm: pageSetupRangePicker.confirm,
      cancel: pageSetupRangePicker.cancel,
    };
  }
  if (pickingFindFormat.value) {
    return {
      key: "find-format",
      reference: pickedFindFormatReference.value,
      title: t("navigation.findPickFormat"),
      hint: t("navigation.findPickFormatHint"),
      editSessionId: cellEditSession.id,
      confirm: findFormatPicker.confirm,
      cancel: findFormatPicker.cancel,
    };
  }
  if (pickingSplitRange.value) {
    return {
      key: "split",
      reference: pickedSplitReference.value,
      editSessionId: cellEditSession.id,
      confirm: splitRangePicker.confirm,
      cancel: splitRangePicker.cancel,
    };
  }
  if (pickingValidationRange.value) {
    return {
      key: "validation",
      reference: pickedValidationReference.value,
      title: validationPickingCell.value ? t("dataTools.validation.selectCell") : undefined,
      hint: validationPickingCell.value ? t("dataTools.validation.selectCellHint") : undefined,
      editSessionId: cellEditSession.id,
      confirm: validationRangePicker.confirm,
      cancel: validationRangePicker.cancel,
    };
  }
  if (pickingConsolidateRange.value) {
    return {
      key: "consolidate",
      reference: pickedConsolidateReference.value,
      title: t("dataTools.consolidate.title"),
      confirm: consolidateRangePicker.confirm,
      cancel: consolidateRangePicker.cancel,
    };
  }
  if (pickingFillRankRange.value) {
    return {
      key: "fill-rank",
      reference: pickedFillRankReference.value,
      title: t(
        fillRankPickingDestination.value
          ? "dataTools.fill.pickRankDestination"
          : "dataTools.fill.pickRankSource",
      ),
      editSessionId: cellEditSession.id,
      confirm: fillRankRangePicker.confirm,
      cancel: fillRankRangePicker.cancel,
    };
  }
  if (pickingDropdownRange.value) {
    return {
      key: "dropdown",
      reference: pickedDropdownReference.value,
      title: t("dataTools.dropdown.title"),
      editSessionId: cellEditSession.id,
      confirm: dropdownRangePicker.confirm,
      cancel: dropdownRangePicker.cancel,
    };
  }
  if (pickingLookupFillRange.value) {
    return {
      key: "lookup-fill",
      reference: pickedLookupFillReference.value,
      title: t("dataTools.lookupFill.title"),
      confirm: lookupFillRangePicker.confirm,
      cancel: lookupFillRangePicker.cancel,
    };
  }
  if (pickingComparisonRange.value) {
    return {
      key: "comparison",
      reference: pickedComparisonReference.value,
      editSessionId: cellEditSession.id,
      confirm: comparisonRangePicker.confirm,
      cancel: comparisonRangePicker.cancel,
    };
  }
  if (pickingSimulationRange.value) {
    return {
      key: "simulation",
      reference: pickedSimulationReference.value,
      editSessionId: cellEditSession.id,
      confirm: simulationRangePicker.confirm,
      cancel: simulationRangePicker.cancel,
    };
  }
  if (pickingProofreadingRange.value) {
    return {
      key: "proofreading",
      reference: pickedProofreadingReference.value,
      editSessionId: cellEditSession.id,
      confirm: proofreadingRangePicker.confirm,
      cancel: proofreadingRangePicker.cancel,
    };
  }
  if (pickingDuplicateRange.value) {
    return {
      key: "duplicate",
      reference: pickedDuplicateReference.value,
      editSessionId: cellEditSession.id,
      confirm: duplicateRangePicker.confirm,
      cancel: duplicateRangePicker.cancel,
    };
  }
  if (pickingAdvancedRange.value) {
    return {
      key: "advanced-filter",
      reference: pickedAdvancedReference.value,
      editSessionId: cellEditSession.id,
      confirm: advancedRangePicker.confirm,
      cancel: advancedRangePicker.cancel,
    };
  }
  if (pickingConditionalFormatRange.value) {
    return {
      key: "conditional-format",
      reference: pickedConditionalFormatReference.value,
      title: t(
        conditionalFormatPickingValue.value
          ? "conditionalFormatting.value"
          : "conditionalFormatting.appliesTo",
      ),
      editSessionId: cellEditSession.id,
      confirm: conditionalFormatRangePicker.confirm,
      cancel: conditionalFormatRangePicker.cancel,
    };
  }
  if (pickingNameRange.value) {
    return {
      key: "named-range",
      reference: pickedNameReference.value,
      editSessionId: cellEditSession.id,
      confirm: nameRangePicker.confirm,
      cancel: nameRangePicker.cancel,
    };
  }
  return undefined;
});
const pickingReferenceRange = computed(() => activeRangePicker.value !== undefined);
watch(namesVisible, (visible) => {
  if (!visible) nameRangePicker.cancel();
});

function changeSheetProperties(payload: {
  sheetId: string;
  patch: Partial<SheetProperties>;
}): void {
  if (!cellEditSession.finish()) return;
  if (payload.patch.protected !== undefined) {
    if (payload.sheetId !== activeSheet.value.id) {
      selectSheet(payload.sheetId);
      void nextTick(() => protectionActions.open("sheet"));
    } else protectionActions.open("sheet");
    return;
  }
  updateSheetProperties(payload);
}

function onWorkspaceWheel(event: WheelEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0 || gridInert.value) return;
  event.preventDefault();
  event.stopPropagation();
  zoom.value = normalizeSheetZoom(
    zoom.value + (event.deltaY < 0 ? SHEET_ZOOM_STEP : -SHEET_ZOOM_STEP),
  );
}

function focusFormulaBarOrGrid(): void {
  if (showFormulaBar.value) formulaBarRef.value?.focus({ preserveSelection: true });
  else focusCellEditor();
}

function setShowFormulaBar(visible: boolean): void {
  if (showFormulaBar.value === visible || (!visible && cellEditSession.state.composing)) return;
  const transferDraft =
    !visible && cellEditSession.state.active && cellEditSession.state.surface === "formula-bar";
  if (transferDraft) cellEditSession.activateSurface("grid");
  showFormulaBar.value = visible;
  if (transferDraft) void nextTick(focusCellEditor);
}

const gridInert = computed(
  () =>
    loading.value ||
    fileBusy.value ||
    xlsxBusy.value ||
    recordingModal.value ||
    !!screenCapture.value ||
    !!imageActions.batchInsertion.value ||
    (!!protectionDialog.value && !pickingProtectionRange.value) ||
    !!textReview.mode.value ||
    !!wordProofreading.panel.value ||
    encryptDocumentVisible.value ||
    xlsxActions.passwordRequired.value ||
    !!cellFormatSelection.value ||
    !!findFormatDraft.value ||
    dataToolsModalOpen.value ||
    !!hyperlinkDraft.value ||
    (!!editingCamera.value && !pickingCameraRange.value) ||
    (!!editingControl.value && !pickingControlRange.value) ||
    (!!editingPivot.value && !pickingPivotRange.value) ||
    pivotFieldSettingsOpen.value ||
    !!pictureAnnotation.value ||
    !!viewingAttachment.value ||
    !!mindMapEditor.value ||
    !!creatingDashboard.value ||
    (!!editingDashboard.value && !pickingDashboardRange.value) ||
    !!flowchartEditor.value ||
    !!insertingAttachment.value ||
    !!editingDrawing.value ||
    (!!textBoxReferenceDialog.value && !pickingTextBoxReference.value) ||
    !!shapeClipboardTransferConfirmation.value ||
    symbolVisible.value ||
    ((!!editingChart.value || !!chartSourceDialog.value) && !pickingChartRange.value) ||
    ((!!sparklineDraft.value || !!sparklineDates.dialog.value) && !pickingSparklineRange.value) ||
    !!sparklineDataOptions.dialog.value ||
    !!sparklineAxisLimit.dialog.value ||
    cellStylesModalOpen.value ||
    (tableModalOpen.value && !pickingTableRange.value) ||
    formulaEditorVisible.value ||
    formulaInsertVisible.value ||
    printPreviewVisible.value ||
    backgroundConflictVisible.value ||
    themeDialogVisible.value ||
    watermarkVisible.value ||
    (pageSetupVisible.value && !pickingPageSetupRange.value) ||
    !!modalValidationFeedback.value,
);
watch(
  gridInert,
  (blocked) => {
    shapeInteractionBlocked.value = blocked;
    if (blocked) shapeCreation.cancel();
  },
  { immediate: true, flush: "sync" },
);

const ribbonInert = computed(
  () =>
    gridInert.value ||
    pickingReferenceRange.value ||
    !!conditionalFormattingSelection.value ||
    namesVisible.value,
);
const statusBarInert = computed(
  () =>
    loading.value ||
    fileBusy.value ||
    xlsxBusy.value ||
    !!cellFormatSelection.value ||
    !!hyperlinkDraft.value ||
    (!!editingCamera.value && !pickingCameraRange.value) ||
    (!!editingControl.value && !pickingControlRange.value) ||
    (!!editingPivot.value && !pickingPivotRange.value) ||
    pivotFieldSettingsOpen.value ||
    !!pictureAnnotation.value ||
    !!viewingAttachment.value ||
    !!mindMapEditor.value ||
    !!creatingDashboard.value ||
    (!!editingDashboard.value && !pickingDashboardRange.value) ||
    !!flowchartEditor.value ||
    !!insertingAttachment.value ||
    !!editingDrawing.value ||
    !!textBoxReferenceDialog.value ||
    !!shapeClipboardTransferConfirmation.value ||
    symbolVisible.value ||
    ((!!editingChart.value || !!chartSourceDialog.value) && !pickingChartRange.value) ||
    ((!!sparklineDraft.value || !!sparklineDates.dialog.value) && !pickingSparklineRange.value) ||
    cellStylesModalOpen.value ||
    (tableModalOpen.value && !pickingTableRange.value),
);
const { onWorkspaceShapeTextOutsideAction, onWorkspaceNativeTextCopy, onWorkspaceKeydown } =
  useWorkspaceKeyboardShortcuts({
    getWorkbook: () => session.workbook,
    getActiveSheet: () => activeSheet.value,
    getActiveAddress: () => activeAddress.value,
    workbookGeneration,
    workbookRevision,
    cellEditSession,
    gridInert,
    imageBusy,
    showFormulaBar,
    formatPainterActive,
    selectedShapeObjectPaths,
    isEditingDashboard: () => Boolean(editingDashboard.value),
    isShortcutsSuppressedByDialog: () => gridInert.value || Boolean(noteDraft.value),
    isBusy: () => loading.value || fileBusy.value || xlsxBusy.value,
    hasChartModalOpen: () => Boolean(chartDialog.value || chartSourceDialog.value),
    hasCellFormatOpen: () => Boolean(cellFormatSelection.value),
    getActiveRangePicker: () => activeRangePicker.value,
    getEquationSnapshot: () => equationEdit.snapshot.value,
    getShapeTextEditSnapshot: () => shapeTextEdit.snapshot.value,
    getShapeRibbonFormatSnapshot: () => shapeRibbonFormat.snapshot.value,
    ownsSelectedShapeFieldTarget,
    flushSelectedShapeFieldDrafts: (selected) =>
      flushSelectedShapeFieldDrafts(
        selected as NonNullable<typeof shapeRibbonFormat.snapshot.value>,
      ),
    cancelPendingEquationOpen,
    flushPendingEquationEdit: () => sheetGridRef.value?.flushPendingEquationEdit(),
    flushPendingShapeTextEdit: () => sheetGridRef.value?.flushPendingShapeTextEdit(),
    hasActivePictureCrop: () => sheetGridRef.value?.hasActivePictureCrop() ?? false,
    getSelectedShapeObjects: () => sheetGridRef.value?.getSelectedShapeObjects() ?? [],
    getPictureEffectsFocusReturn: () => pictureEffectsFocusReturn.value,
    getChartFormatContext: () => chartFormatContext.value,
    chartFormatPaneRef,
    getSelectedShapePaneFieldLease: () => selectedShapePaneFieldLease(),
    getPictureFormatHistoryLease: () => {
      const element = pictureFormatComponentRef.value?.getHistoryElement();
      const snapshot = pictureFormatPane.snapshot.value;
      if (!pictureFormatVisible.value || !element || !snapshot) return undefined;
      const workbook = session.workbook;
      const sheet = activeSheet.value;
      const generation = pictureOwnerGeneration.value;
      const ownerKey = pictureFormatOwnerKey(snapshot.owner);
      return {
        element,
        ownerKey,
        current: () => {
          const latest = pictureFormatPane.snapshot.value;
          return (
            pictureFormatVisible.value &&
            session.workbook === workbook &&
            activeSheet.value === sheet &&
            pictureOwnerGeneration.value === generation &&
            !loading.value &&
            !fileBusy.value &&
            !xlsxBusy.value &&
            !imageBusy.value &&
            pictureFormatComponentRef.value?.getHistoryElement() === element &&
            pictureFormatComponentRef.value?.hasActiveNumericDraft() !== true &&
            !!latest &&
            pictureFormatOwnerKey(latest.owner) === ownerKey &&
            canEditPictureSelection(sheet, selectedPictureIds.value)
          );
        },
      };
    },
    shapeClipboard,
    shapeClipboardEpoch,
    symbolPreferences,
    insertSymbol,
    editOwnedDrawing,
    beginEquationEdit,
    insertScreenCapture,
    openHyperlinkEdit: () => hyperlinkActions.edit(),
    requestCreateTable: () => tableActions.requestCreate(),
    openCellFormat: () => openCellFormat(),
    focusCellEditor,
    focusFormulaBar: () => formulaBarRef.value?.focus({ preserveSelection: true }),
    cancelFormatPainter,
    undo,
    redo,
    t,
  });
</script>

<template>
  <section
    class="spreadsheet-workspace"
    :class="{
      'is-formula-bar-hidden': !showFormulaBar,
      'is-dashboard': !!activeSheet.dashboard,
    }"
    :aria-label="t('workspace.editor')"
    :aria-busy="loading || fileBusy || imageBusy || xlsxBusy"
    @keydown.capture="onWorkspaceKeydown"
    @copy.capture="onWorkspaceNativeTextCopy"
    @cut.capture="onWorkspaceNativeTextCopy"
    @pointerdown.capture="onWorkspaceShapeTextOutsideAction"
    @click.capture="onWorkspaceShapeTextOutsideAction"
    @wheel.capture="onWorkspaceWheel"
  >
    <input
      :id="`${gridId}-image-file`"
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
    <SpreadsheetRibbon
      v-if="!activeSheet.dashboard"
      :print-disabled="loading || fileBusy || xlsxBusy"
      :has-chart="!!chartObjectContext"
      :has-slicer="!!selectedSlicer"
      :has-sparkline="!!sparklineToolContext"
      :has-image="!!selectedPicture"
      :has-shape="!!shapeObjectControls.snapshot.value?.paths.length"
      :before-shape-context-change="beforeShapeContextChange"
      :has-shape-text="
        !!shapeRibbonSnapshot &&
        (shapeRibbonSnapshot.values.fontSizePt !== undefined ||
          shapeRibbonSnapshot.mixedFields?.includes('fontSizePt') === true)
      "
      :shape-text-session-id="shapeTextEdit.snapshot.value?.sessionId"
      :shape-context-key="
        JSON.stringify([activeSheet.id, workbookGeneration, selectedShapeObjectPaths])
      "
      :has-equation="!!equationEdit.snapshot.value"
      :pivot-id="activePivot?.id"
      :hyperlink-disabled="
        loading ||
        fileBusy ||
        xlsxBusy ||
        !canUseSheetPermission(activeSheet, 'insertHyperlinks') ||
        !canEditCell(activeSheet, activeAddress)
      "
      :image-disabled="
        loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'editObjects')
      "
      :theme="session.workbook.theme"
      :state="activeSelectionStyle"
      :disabled="!isFormattingSupported || protectedFormatting"
      :conditional-formatting-disabled="activeSheet.properties.protected"
      :read-only="activeSheet.properties.protected"
      @toggle-protection="
        changeSheetProperties({
          sheetId: activeSheet.id,
          patch: { protected: !activeSheet.properties.protected },
        })
      "
      :format-painter-active="formatPainterActive"
      :format-painter-sticky="formatPainterSticky"
      :data-state="dataToolState"
      :merge-state="mergeState"
      :formula-disabled="formulaToolsDisabled"
      :edit-session-id="cellEditSession.id"
      :recent-functions="recentFunctions"
      :name-creation-enabled="!formulaToolsDisabled"
      :calculation-settings="calculationSettings"
      :cell-styles="customCellStyles"
      :table-styles="customTableStyles"
      :pivot-table-styles="customPivotTableStyles"
      :selected-table-style-id="activeTable?.style.id"
      :selected-table-style-color="activeTable?.style.accentColor"
      :has-table="!!activeTable"
      :inert="ribbonInert"
      @insert-image="imageActions.requestInsert"
      @insert-hyperlink="hyperlinkActions.edit"
      @print="openPrintPreview"
      @apply-borders="applyCellBorders"
      @update-border-format="updateBorderFormat"
      @open-cell-format="openCellFormat"
      @create-conditional-format="openConditionalFormatting"
      @manage-conditional-formats="openConditionalFormatting()"
      @clear-conditional-formats="clearConditionalFormatRules"
      @apply-named-cell-style="cellStyleActions.applyStyle"
      @create-cell-style="cellStyleActions.createStyle"
      @edit-cell-style="cellStyleActions.editStyle"
      @delete-cell-style="cellStyleActions.deleteStyle"
      @merge-cell-styles="cellStyleActions.openMerge"
      @apply-table-style="tableActions.applyStyle"
      @create-table-style="tableActions.openStyle()"
      @edit-table-style="tableActions.openStyle($event)"
      @delete-table-style="tableActions.deleteStyle"
      @create-pivot-table-style="tableActions.openPivotStyle()"
      @edit-pivot-table-style="tableActions.openPivotStyle($event)"
      @delete-pivot-table-style="tableActions.deletePivotStyle"
      @clear-table-style="tableActions.clearStyle"
      @manage-table="tableActions.openSettings"
      @apply-style="applyCellStyle"
      @convert-number-type="convertNumberType"
      @adjust-decimals="adjustNumberFormatDecimals"
      @adjust-indent="adjustIndent"
      @activate-format-painter="activateFormatPainter"
      @auto-sum="formulaTools.aggregate('SUM')"
      @insert-function="formulaTools.insertFunction"
      @aggregate="formulaTools.aggregate"
      @open-names="formulaTools.openNames"
      @create-names-from-selection="formulaTools.createNamesFromSelection"
      @update-calculation-settings="formulaTools.updateCalculationSettings"
      @recalculate="formulaTools.recalculate"
      @formula-interaction-end="formulaTools.focusFormulaBar"
      @sort="sortSelection"
      @apply-filter="applyFilter"
      @clear-filter="clearFilter"
      @freeze="freeze"
      @unfreeze="unfreeze"
      @merge="mergeSelection"
      @unmerge="unmergeSelection"
      @undo="undo"
      @redo="redo"
    >
      <template #pivot-analysis-tools>
        <PivotAnalysisToolbar
          v-if="activePivot"
          :table="activePivot"
          :disabled="pivotDisabled"
          :fields-visible="pivotFieldsVisible"
          :active-field="pivotActiveField?.name ?? ''"
          :group-enabled="pivotGroupField !== undefined"
          :ungroup-enabled="activePivot.groups?.some((group) => group.field === pivotGroupField)"
          :slicer-disabled="!canUseSheetPermission(activeSheet, 'editObjects')"
          @group="pivotGrouping.open()"
          @ungroup="pivotGrouping.ungroup()"
          @rename="pivotActions.update({ ...activePivot, name: $event })"
          @settings="openPivotFieldSettings"
          @refresh="pivotActions.refresh"
          @source="pivotActions.source"
          @clear="pivotActions.clear"
          @move="pivotActions.move"
          @remove="pivotActions.remove(true)"
          @convert="pivotActions.remove(false)"
          @chart="pivotActions.chart"
          @insert-slicer="tableSlicers.openForPivot(activePivot)"
          @fields="pivotFieldsVisible = !pivotFieldsVisible"
        />
      </template>
      <template #pivot-design-tools>
        <PivotDesignToolbar
          v-if="activePivot"
          :table="activePivot"
          :disabled="pivotDisabled"
          @update="pivotActions.update($event)"
        >
          <template #styles
            ><TableStyleGallery
              kind="pivot"
              :styles="pivotStyles"
              :selected-style-id="activePivot.styleId ?? pivotStyles[0]?.id"
              compact
              layout="ribbon"
              :disabled="pivotDisabled"
              @select="pivotActions.update({ ...activePivot, styleId: $event.id })"
              @edit="tableActions.openPivotStyle($event)"
              @delete="tableActions.deletePivotStyle"
          /></template>
        </PivotDesignToolbar>
      </template>
      <template #equation-tools>
        <EquationTools
          v-if="equationEdit.snapshot.value"
          :owner-id="equationEdit.snapshot.value.ownerId"
          :session-id="equationEdit.snapshot.value.sessionId"
          :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          :disabled="loading || fileBusy || xlsxBusy || equationEdit.snapshot.value.composing"
          :restore-structured-available="!!equationEdit.snapshot.value.draft"
          :normal-text-active="equationEdit.snapshot.value.normalText"
          :source-mode="equationEdit.snapshot.value.mode"
          :selected-structure="equationEdit.selectedStructure.value"
          :selected-matrix-row="equationMatrixCell.row"
          :selected-matrix-column="equationMatrixCell.column"
          :placeholders-hidden="equationPlaceholdersHidden"
          :insert-template="insertEquationTemplate"
          :insert-symbol="insertEquationSymbol"
          :convert-fraction="
            (intent) => editEquationMathOption({ type: 'fraction-style', ...intent })
          "
          :edit-matrix="editEquationMathOption"
          :edit-source="() => equationEdit.callbacks.value?.sourceMode() ?? false"
          :edit-normal-text="insertEquationNormalText"
          :reload-structured="() => equationEdit.callbacks.value?.reloadStructured() ?? false"
          :hide-placeholders="
            (hidden) => {
              equationPlaceholdersHidden = hidden;
              return true;
            }
          "
          :finish="() => equationEdit.callbacks.value?.commit() ?? false"
        />
        <div
          v-if="equationEdit.snapshot.value?.sourceWarning"
          role="alert"
          data-equation-source-warning
          :data-equation-session="equationEdit.snapshot.value.sessionId"
          class="spreadsheet-workspace__equation-warning"
        >
          <p>{{ t("equation.sourceNotice") }}</p>
          <button type="button" @click="equationEdit.callbacks.value?.confirmSourceMode()">
            {{ t("equation.source") }}
          </button>
          <button type="button" @click="equationEdit.callbacks.value?.dismissSourceWarning()">
            {{ t("equation.cancel") }}
          </button>
        </div>
      </template>
      <template #shape-tools>
        <ShapeTextRibbonTools
          v-if="shapeRibbonSnapshot"
          mode="drawing"
          :snapshot="shapeRibbonSnapshot"
          :capabilities="shapeRibbonCapabilities"
          :on-intent="shapeRibbonIntent"
          :session-id="shapeTextEdit.snapshot.value?.sessionId"
          :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          :t="pictureFormatLabel"
          :load-paint-asset="shapePaintAssets.load"
          :object-tools="shapeRibbonObjectTools"
        />
        <ShapeToolsToolbar
          v-else-if="shapeObjectControls.snapshot.value"
          :owner-key="shapeObjectControls.snapshot.value.ownerKey"
          :disabled="shapeObjectControls.snapshot.value.disabled"
          :can-flip="shapeObjectControls.snapshot.value.canFlip"
          :can-rotate="shapeObjectControls.snapshot.value.canRotate"
          :can-order="shapeObjectControls.snapshot.value.canOrder"
          :can-format="shapeObjectControls.snapshot.value.canFormat"
          :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          :unavailable-reason="t('common.unsupportedObjectOperation')"
          :action-handler="shapeObjectControls.snapshot.value.actionHandler"
          :format-handler="shapeObjectControls.snapshot.value.formatHandler"
          :selection-pane-handler="shapeObjectControls.snapshot.value.selectionPaneHandler"
        />
      </template>
      <template #shape-text-tools>
        <ShapeTextRibbonTools
          v-if="shapeRibbonSnapshot"
          mode="text"
          :snapshot="shapeRibbonSnapshot"
          :capabilities="shapeRibbonCapabilities"
          :on-intent="shapeRibbonIntent"
          :session-id="shapeTextEdit.snapshot.value?.sessionId"
          :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          :t="pictureFormatLabel"
          :load-paint-asset="shapePaintAssets.load"
        />
      </template>
      <template #image-tools>
        <PictureToolbar
          ref="pictureToolbarRef"
          :restore-effects-focus-target="pictureEffectsFocusReturn"
          :can-restore="pictureOriginalResetOwner.available"
          :restore-handler="pictureOriginalResetOwner.apply"
          :restore-unavailable-reason="pictureOriginalResetOwner.reason"
          :alignment-reference="pictureAlignmentReference"
          @reference="pictureAlignmentReference = $event"
          v-if="selectedPicture && !isPictureGroup(selectedPicture)"
          :key="pictureToolbarOwner?.key"
          :image="selectedPicture"
          :geometry="pictureToolbarOwner?.geometry"
          :draft-owner-key="pictureToolbarOwner?.draftKey"
          :appearance-draft-key="pictureToolbarOwner?.appearanceDraftKey"
          :error="
            pictureTools.sizeFeedback.value
              ? t(pictureTools.sizeFeedback.value)
              : pictureTools.operationFeedback.value
                ? t(pictureTools.operationFeedback.value)
                : undefined
          "
          :selection-count="selectedPictureIds.length"
          :group-create-disabled="!canUseSheetPermission(activeSheet, 'editObjects')"
          :preview-on-double-click="picturePreviewOnDoubleClick"
          @view-settings="picturePreviewOnDoubleClick = $event"
          :busy="loading || fileBusy || xlsxBusy || imageBusy"
          :disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            imageBusy ||
            attachmentBusy ||
            captureBusy ||
            !canEditPictureSelection(activeSheet, selectedPictureIds)
          "
          :resize-handler="pictureToolbarOwner?.resize"
          :aspect-ratio-handler="pictureToolbarOwner?.aspectRatio"
          :appearance-handler="pictureToolbarOwner?.appearance"
          :pick-transparent-color="
            sheetGridRef?.canPickTransparentColor()
              ? sheetGridRef.startPictureTransparentColor
              : undefined
          "
          :effect-handler="pictureToolbarOwner?.effect"
          :convert-handler="pictureSourceRibbonOwner?.convert"
          :can-convert="pictureSourceRibbonOwner?.canConvert"
          :replace-handler="pictureSourceRibbonOwner?.replace"
          :can-replace="pictureSourceRibbonOwner?.canReplace"
          :can-preview="pictureSourceRibbonOwner?.canPreview"
          :preview-handler="pictureSourceRibbonOwner?.preview"
          :can-annotate="pictureSourceRibbonOwner?.canAnnotate"
          :annotate-handler="pictureSourceRibbonOwner?.annotate"
          :can-crop="pictureSourceRibbonOwner?.canCrop"
          :crop-handler="pictureSourceRibbonOwner?.crop"
          @insert-image="imageActions.requestInsert"
          @crop="sheetGridRef?.cropImage()"
          @format="openOwnedPictureFormat(undefined, activeSheet, undefined, $event)"
          @rotate="sheetGridRef?.rotateImage($event)"
          @flip="sheetGridRef?.flipImage($event)"
          @restore="sheetGridRef?.restoreImage()"
          @replace="imageActions.requestReplace(selectedPicture.id)"
          @annotate="pictureDialogs.openAnnotation"
          @compress="pictureDialogs.openCompression"
          @batch-size="pictureDialogs.openBatchSize"
          @export="pictureAssetTools.exportPictures"
          @preview="sheetGridRef?.previewSelectedPicture()"
          @print="pictureAssetTools.printPictures"
          @group="performPictureGroup()"
          @ungroup="performPictureGroup(true)"
          @layer="pictureTools.layer"
          @align="
            (action, reference) =>
              sheetGridRef?.arrangePictures(selectedPictureIds, action, reference)
          "
          @selection-pane="pictureTools.paneVisible.value = !pictureTools.paneVisible.value"
          @convert-to-cell="pictureCellConversion.request(selectedPicture.id)"
        />
        <PictureOwnedLeafRibbon
          ref="pictureOwnedLeafRibbonRef"
          :restore-effects-focus-target="pictureEffectsFocusReturn"
          :can-restore="pictureOriginalResetOwner.available"
          :restore-handler="pictureOriginalResetOwner.apply"
          :restore-unavailable-reason="pictureOriginalResetOwner.reason"
          v-if="selectedOwnedPictureLeaf && pictureSourceRibbonOwner"
          :key="pictureSourceRibbonOwner.displayKey"
          :display-owner-key="pictureSourceRibbonOwner.displayKey"
          :image="selectedOwnedPictureLeaf.node"
          :busy="loading || fileBusy || xlsxBusy || imageBusy"
          :owner-key="pictureSourceRibbonOwner.key"
          :appearance-handler="pictureSourceRibbonOwner.appearance"
          :pick-transparent-color="
            sheetGridRef?.canPickTransparentColor()
              ? sheetGridRef.startPictureTransparentColor
              : undefined
          "
          :effect-handler="pictureSourceRibbonOwner.effect"
          :replace-handler="pictureSourceRibbonOwner.replace"
          :format-handler="pictureSourceRibbonOwner.format"
          :can-replace="pictureSourceRibbonOwner.canReplace"
          :can-preview="pictureSourceRibbonOwner.canPreview"
          :preview-handler="pictureSourceRibbonOwner.preview"
          :convert-handler="pictureSourceRibbonOwner.convert"
          :can-convert="pictureSourceRibbonOwner.canConvert"
          :can-annotate="pictureSourceRibbonOwner.canAnnotate"
          :annotate-handler="pictureSourceRibbonOwner.annotate"
          :can-crop="pictureSourceRibbonOwner.canCrop"
          :crop-handler="pictureSourceRibbonOwner.crop"
          @compress="pictureDialogs.openCompression"
          @batch-size="pictureDialogs.openBatchSize"
          @export="pictureAssetTools.exportPictures"
          :disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            imageBusy ||
            !canEditPictureSelection(activeSheet, selectedPictureIds)
          "
        />
        <PictureGroupRibbon
          :alignment-reference="pictureAlignmentReference"
          @reference="pictureAlignmentReference = $event"
          v-if="
            selectedPicture &&
            isPictureGroup(selectedPicture) &&
            (selectedOwnedPicturePath?.length ?? 0) <= 1
          "
          :key="pictureToolbarOwner?.key"
          :image="selectedPicture"
          :geometry="pictureToolbarOwner?.geometry"
          :draft-owner-key="pictureToolbarOwner?.draftKey"
          :error="
            pictureTools.sizeFeedback.value
              ? t(pictureTools.sizeFeedback.value)
              : pictureTools.operationFeedback.value
                ? t(pictureTools.operationFeedback.value)
                : undefined
          "
          :selection-count="selectedPictureIds.length"
          :group-create-disabled="!canUseSheetPermission(activeSheet, 'editObjects')"
          @compress="pictureDialogs.openCompression"
          @batch-size="pictureDialogs.openBatchSize"
          :disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            imageBusy ||
            !canEditPictureSelection(activeSheet, selectedPictureIds)
          "
          :resize-handler="pictureToolbarOwner?.resize"
          :aspect-ratio-handler="pictureToolbarOwner?.aspectRatio"
          @group="performPictureGroup()"
          @ungroup="performPictureGroup(true)"
          @layer="pictureTools.layer"
          @align="
            (action, reference) =>
              sheetGridRef?.arrangePictures(selectedPictureIds, action, reference)
          "
          @rotate="sheetGridRef?.rotateImage($event)"
          @flip="sheetGridRef?.flipImage($event)"
          @selection-pane="pictureTools.paneVisible.value = !pictureTools.paneVisible.value"
          @format="openOwnedPictureFormat()"
        />
      </template>
      <template #chart-tools>
        <ChartElementsToolbar
          v-if="chartObjectContext"
          :key="chartObjectContext.drawing.id"
          :chart="chartObjectContext.drawing.chart"
          :disabled="loading || fileBusy || xlsxBusy || chartObjectContext.disabled"
          :apply="chartObjectContext.apply"
          :apply-design="chartObjectContext.applyDesign"
          :apply-layout="chartObjectContext.applyLayout"
          :preview-layout="chartObjectContext.previewLayout"
          :apply-and-run="chartObjectContext.applyAndRun"
          :on-edit="chartObjectContext.edit"
          :on-source="chartObjectContext.source"
          :on-switch-direction="chartObjectContext.switchDirection"
          :on-format="chartObjectContext.format"
          :apply-and-format="chartObjectContext.applyAndFormat"
          :format-target="chartFormatTarget"
          :format-targets="chartFormatChoices"
        />
      </template>
      <template #slicer-tools>
        <SlicerToolbar
          v-if="selectedSlicer"
          :drawing="selectedSlicer"
          :state="selectedSlicerState"
          :disabled="
            loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'editObjects')
          "
          :filter-editable="tableSlicers.editable(activeSheet, selectedSlicer)"
          @update="tableSlicers.updateOptions(activeSheet, selectedSlicer.id, $event)"
          @clear-filter="tableSlicers.clearFilter(activeSheet, selectedSlicer)"
          @open-settings="tableSlicers.openSettings(selectedSlicer)"
        />
      </template>
      <template #sparkline-tools>
        <SparklineToolsToolbar
          v-if="sparklineToolContext"
          :key="sparklineToolContext.key"
          :context="sparklineToolContext"
          @data-options="sparklineDataOptions.open"
          @custom-axis="sparklineAxisLimit.open"
          @date-axis="sparklineDates.open"
        />
      </template>
      <template #insert-tools>
        <InsertToolbar
          :theme-colors="session.workbook.theme.accentColors"
          :pivot-disabled="loading || fileBusy || xlsxBusy"
          :pivot-chart-disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            (!!activePivot && !canUseSheetPermission(activeSheet, 'editObjects'))
          "
          :pivot-manage-disabled="
            loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'pivotTables')
          "
          :has-pivot="!!activePivot"
          @insert-pivot="insertPivot"
          @edit-pivot="openPivotFields()"
          @refresh-pivot="pivotActions.refresh"
          @remove-pivot="pivotActions.remove"
          @insert-control="controlActions.insert($event)"
          @insert-mind-map="mindMaps.open($event)"
          @insert-flowchart="flowcharts.open($event)"
          @insert-attachment="attachmentActions.requestInsert"
          @insert-drawing="drawingActions.insert"
          :insert-icon-handler="drawingActions.insertIcon"
          :insert-shape-handler="shapeInsertHandler"
          :insert-word-art-handler="wordArtInsertHandler"
          :insert-equation-handler="equationInsertHandler"
          :shape-owner-id="`${workbookGeneration}:${activeSheet.id}:${workbookRevision}`"
          @insert-camera="cameraActions.open()"
          :dashboard-disabled="
            loading || fileBusy || xlsxBusy || !!session.workbook.structureProtected
          "
          @insert-dashboard="dashboards.openCreate"
          @insert-chart="chartActions.insert"
          :sparkline-disabled="
            loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'formatCells')
          "
          @insert-sparkline="sparklineActions.open"
          @clear-sparklines="sparklineActions.remove"
          :symbol-disabled="
            loading || fileBusy || xlsxBusy || !canEditCell(activeSheet, activeAddress)
          "
          @insert-symbol="openSymbolDialog"
          :insert-symbol-text-handler="quickSymbolInsert"
          @record-screen="openRecorder"
          @capture-screen="insertScreenCapture"
          :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
          :image-disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            imageBusy ||
            attachmentBusy ||
            !canUseSheetPermission(activeSheet, 'editObjects')
          "
          :hyperlink-disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            !canUseSheetPermission(activeSheet, 'insertHyperlinks') ||
            !canEditCell(activeSheet, activeAddress)
          "
          :header-footer-disabled="
            loading || fileBusy || xlsxBusy || activeSheet.properties.protected
          "
          :slicer-disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            !canUseSheetPermission(activeSheet, 'editObjects') ||
            tableSlicers.availableTargets.value.length === 0
          "
          :has-table="!!activeTable"
          :edit-session-id="cellEditSession.id"
          @insert-image="imageActions.requestInsert"
          @insert-hyperlink="hyperlinkActions.edit"
          @insert-header-footer="
            openHeaderFooter({ section: 'header', part: 'center', variant: 'odd' })
          "
          @insert-table="tableActions.requestCreate"
          @insert-slicer="tableSlicers.open"
          @manage-table="tableActions.openSettings"
        />
      </template>
      <template #table-tools>
        <TableToolsToolbar
          v-if="activeTable"
          :table="activeTable"
          :custom-styles="customTableStyles"
          :custom-pivot-styles="customPivotTableStyles"
          :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
          :edit-session-id="cellEditSession.id"
          @rename="tableActions.renameTable"
          @change-options="tableActions.updateTable"
          @resize="tableActions.openResize"
          @insert-slicer="tableSlicers.open"
          @calculated-column="tableActions.openCalculatedColumn"
          @remove-duplicates="dataTools.openTableRemoveDuplicates(activeTable.id)"
          @convert="tableActions.convertToRange"
          @apply-style="tableActions.applyStyle"
          @create-style="tableActions.openStyle()"
          @edit-style="tableActions.openStyle($event)"
          @delete-style="tableActions.deleteStyle"
          @create-pivot-style="tableActions.openPivotStyle()"
          @edit-pivot-style="tableActions.openPivotStyle($event)"
          @delete-pivot-style="tableActions.deletePivotStyle"
          @clear-style="tableActions.clearStyle"
          @settings="tableActions.openSettings"
        />
      </template>
      <template #proofreading-tools="{ close }">
        <ProofreadingToolbar
          :busy="loading || fileBusy || xlsxBusy"
          @open="wordProofreading.open"
          @close="
            wordProofreading.panel.value = undefined;
            close();
          "
        />
      </template>
      <template #review-tools="{ openProofreading }">
        <ReviewToolbar
          :objects-read-only="!canUseSheetPermission(activeSheet, 'editObjects')"
          :busy="loading || fileBusy || xlsxBusy"
          :read-only="activeSheet.properties.protected"
          :can-lock-cells="canLockCells"
          :locked-state="lockedState"
          :structure-protected="structureProtected"
          :has-note="hasNote"
          :has-selected-notes="hasSelectedNotes"
          :has-notes="reviewNotes.length > 0"
          :show-active-note="showActiveNote"
          :edit-session-id="cellEditSession.id"
          @encrypt-document="openDocumentEncryption"
          @proofread="openProofreading"
          @spelling="textReview.open('spelling')"
          @convert-text="(mode, scope) => textReview.open(mode, scope)"
          @edit-note="reviewActions.edit()"
          @delete-notes="reviewActions.remove()"
          @previous-note="reviewActions.step(-1)"
          @next-note="reviewActions.step(1)"
          @toggle-note="reviewActions.toggleNote"
          @show-all-notes="reviewActions.setAllNotesVisible(true)"
          @hide-all-notes="reviewActions.setAllNotesVisible(false)"
          @reset-note-box="reviewActions.resetBox"
          @toggle-protection="protectionActions.open('sheet')"
          @toggle-cells-lock="protectionActions.toggleCells"
          @editable-ranges="protectionActions.open('ranges')"
          @toggle-workbook-protection="protectionActions.open('workbook')"
        />
      </template>
      <template #page-tools>
        <PageToolbar
          :setup="activePageSetup"
          :last-custom-margins="lastCustomMargins"
          :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
          :busy="loading || fileBusy || xlsxBusy"
          :active-cell="activeAddress"
          :selection-mode="activeSelectionMode"
          :view-mode="activeViewMode"
          v-model:show-page-breaks="showPageBreaks"
          :edit-session-id="cellEditSession.id"
          @change="changePageSetup"
          @open-setup="openPageSetup"
          @set-print-area="setPrintAreaFromSelection"
          @page-break="changePageBreak"
          @print-preview="openPrintPreview"
          @update:view-mode="setViewMode"
        >
          <template #appearance>
            <PageThemeMenu
              :theme="workbookTheme"
              :context-key="String(workbookGeneration)"
              @update:dialog-visible="themeDialogVisible = $event"
              :disabled="
                loading ||
                fileBusy ||
                xlsxBusy ||
                [...session.workbook.sheets.values()].some((sheet) => sheet.properties.protected)
              "
              @apply="pageThemeController.apply"
            />
            <PageBackgroundMenu
              :background-conflict="
                !!pageDecoration.watermark && pageDecoration.watermark.mode !== 'independent'
              "
              :context-key="`${workbookGeneration}:${activeSheet.id}`"
              @update:conflict-visible="backgroundConflictVisible = $event"
              :has-background="!!pageDecoration.backgroundAssetId"
              :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
              :busy="decorationBusy"
              @select-file="decorations.setBackgroundFile"
              @remove="decorations.removeBackground"
            />
            <PageWatermarkMenu
              :watermark="pageDecoration.watermark"
              :presets="session.workbook.watermarkPresets"
              :image-asset-urls="imageAssetUrls"
              :disabled="
                loading ||
                fileBusy ||
                xlsxBusy ||
                decorationBusy ||
                activeSheet.properties.protected
              "
              @apply="applyWatermark"
              @custom="openWatermark"
              @edit-document="openWatermark(undefined, pageDecoration.watermark)"
              @apply-preset="applyWatermarkPreset"
              @edit-preset="openWatermark"
              @delete-preset="decorations.deletePreset"
              @remove="decorations.removeWatermark"
            />
          </template>
          <template #beautify>
            <TableStylesMenu
              variant="tall"
              :label="t('pageTools.beautify')"
              :theme-accent-color="session.workbook.theme.accentColors[0]"
              :custom-styles="customTableStyles"
              :custom-pivot-styles="customPivotTableStyles"
              :selected-style-id="activeTable?.style.id"
              :selected-accent-color="activeTable?.style.accentColor"
              :has-table="!!activeTable"
              :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
              :edit-session-id="cellEditSession.id"
              @apply="tableActions.applyStyle"
              @create="tableActions.openStyle()"
              @edit="tableActions.openStyle($event)"
              @delete="tableActions.deleteStyle"
              @create-pivot="tableActions.openPivotStyle()"
              @edit-pivot="tableActions.openPivotStyle($event)"
              @delete-pivot="tableActions.deletePivotStyle"
              @clear="tableActions.clearStyle"
              @manage="tableActions.openSettings"
            />
          </template>
        </PageToolbar>
      </template>
      <template #view-tools>
        <ViewToolbar
          :view-mode="activeViewMode"
          @update:view-mode="setViewMode"
          v-model:show-page-rulers="showPageRulers"
          v-model:show-page-margins="showPageMargins"
          :show-page-white-space="showPageWhiteSpace"
          @update:show-page-white-space="setPageWhiteSpace"
          v-model:page-ruler-unit="pageRulerUnit"
          :edit-session-id="cellEditSession.id"
          :show-formula-bar="showFormulaBar"
          @update:show-formula-bar="setShowFormulaBar"
          v-model:show-headers="showHeaders"
          v-model:show-grid-lines="showGridLines"
          v-model:eye-comfort-enabled="eyeComfortEnabled"
          v-model:highlight-enabled="highlightEnabled"
          v-model:highlight-color="highlightColor"
          v-model:zoom="zoom"
          :fullscreen="fullscreen"
          :fullscreen-available="fullscreenAvailable"
          @toggle-fullscreen="toggleFullscreen"
          @fit-selection="fitSelectionToViewport"
          :freeze-disabled="
            activeViewMode !== 'normal' ||
            activeSheet.properties.protected ||
            !dataToolState.freezeEnabled
          "
          :active-cell="activeAddress"
          :freeze-panes="activeSheet.freezePanes"
          @freeze="freeze"
          @unfreeze="unfreeze"
        />
      </template>
      <template #data-tools>
        <DataToolbar
          :sort-disabled="
            loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'sort')
          "
          :filter-criteria-disabled="
            loading || fileBusy || xlsxBusy || !canUseSheetPermission(activeSheet, 'autoFilter')
          "
          :disabled="dataToolsDisabled"
          :comparison-disabled="loading || fileBusy || xlsxBusy || imageBusy"
          :capabilities="dataToolCapabilities"
          :fill-disabled="formatPainterActive"
          :can-fill-rows="canFillRows"
          :can-fill-columns="canFillColumns"
          :filter-active="dataFilterActive"
          :edit-session-id="cellEditSession.id"
          @sort="dataTools.sort"
          @open-sort="dataTools.openSort"
          @open-goal-seek="dataTools.openGoalSeek"
          @open-planning="dataTools.openPlanning"
          @open-data-table="dataTools.openDataTable"
          @open-proofreading="dataTools.openDataProofreading"
          @toggle-filter="dataTools.toggleFilter"
          @advanced-filter="dataTools.openAdvancedFilter"
          @clear-filter="dataTools.clearFilter"
          @reapply-filter="dataTools.reapplyFilter"
          @open-text-to-columns="dataTools.openTextToColumns"
          @open-remove-duplicates="dataTools.openRemoveDuplicates"
          @open-duplicate-values="dataTools.openDuplicateValues"
          @open-consolidate="dataTools.openConsolidate"
          @open-lookup-fill="dataTools.openLookupFill"
          @open-comparison="dataTools.openComparison"
          @error-check-options="openDuplicateErrorOptions"
          @clear-duplicate-highlights="dataTools.clearDuplicateHighlights"
          @clear-duplicate-rejections="dataTools.clearDuplicateRejections"
          @open-validation="dataTools.openValidation"
          @open-dropdown-list="dataTools.openDropdownList"
          @fill="fillFromDataToolbar"
          @open-fill-series="dataTools.openFillSeries"
          @open-fill-number-sequence="dataTools.openFillNumberSequence"
          @open-fill-rank="dataTools.openFillRank"
          @flash-fill="dataTools.flashFill"
          @open-fill-current-date="dataTools.fillCurrentDate"
          @open-fill-blanks="dataTools.openFillBlanks"
          @open-fill-text="dataTools.openFillText"
          @group="dataTools.group"
          @ungroup="dataTools.ungroup"
          @clear-outline="dataTools.clearOutline"
          @expand="dataTools.setGroupsCollapsed(false)"
          @collapse="dataTools.setGroupsCollapsed(true)"
          @open-subtotal="dataTools.openSubtotal"
        />
      </template>
      <template #row-column-tools>
        <RowColumnOperationsMenu
          :sheet="activeSheet"
          :range="activeSelectionRange"
          :edit-session-id="cellEditSession.id"
          :disabled="
            loading ||
            fileBusy ||
            xlsxBusy ||
            (activeSheet.properties.protected &&
              !activeSheet.protection?.formatRows &&
              !activeSheet.protection?.formatColumns &&
              !activeSheet.protection?.insertRows &&
              !activeSheet.protection?.insertColumns &&
              !activeSheet.protection?.deleteRows &&
              !activeSheet.protection?.deleteColumns)
          "
          @resize="axisTools.resize"
          @auto-fit="axisTools.autoFit"
          @standard-width="axisTools.standardWidth"
          @visibility="axisTools.visibility"
          @cell-operation="cellOperationActions.cellOperation"
          @delete-empty-rows="cellOperationActions.deleteEmptyRows"
          @insert="cellEditSession.finish() && insertAxis($event)"
          @delete="cellEditSession.finish() && deleteAxis($event)"
        />
      </template>
      <template #worksheet-tools>
        <WorksheetOperationsMenu
          :sheets="sheets"
          :active-sheet-id="activeSheet.id"
          :disabled="loading || fileBusy || xlsxBusy || structureProtected"
          @add="cellEditSession.finish() && addSheet()"
          @duplicate="cellEditSession.finish() && duplicateSheet($event)"
          @rename="cellEditSession.finish() && renameSheet($event)"
          @move="cellEditSession.finish() && moveSheet($event)"
          @delete="cellEditSession.finish() && deleteSheet($event)"
          @update-properties="changeSheetProperties"
          @restore="cellEditSession.finish() && restoreSheet($event)"
        />
      </template>
      <template #file-actions>
        <WorkbookFileActions
          :status="saveStatus"
          :error="saveError"
          :feedback="feedback"
          :can-reset="fileActions.canReset.value"
          :disabled="loading || fileBusy || xlsxBusy || !!xlsxConfirmation"
          @save="fileActions.save"
          @import-json="fileActions.importJson"
          @export-json="fileActions.exportJson"
          @reload="fileActions.requestReload"
          @reset="fileActions.requestReset"
        >
          <template #extra-menu-actions="{ close }">
            <XlsxFileActions
              :disabled="loading || fileBusy || imageBusy || !!confirmation || !!xlsxConfirmation"
              :busy="xlsxBusy"
              @close="close"
              @import-xlsx="xlsxActions.importXlsx"
              @export-xlsx="xlsxActions.exportXlsx"
            />
          </template>
        </WorkbookFileActions>
      </template>
    </SpreadsheetRibbon>

    <WorkspaceDataDialogsHost
      :busy="loading || fileBusy || xlsxBusy || imageBusy"
      :locale="locale"
      :date-system="session.workbook.dateSystem"
      :active-sheet="activeSheet"
      :active-sheet-evaluator="activeSheetEvaluator"
      :data-tools="dataTools"
      :duplicate-error-options-visible="duplicateErrorOptionsVisible"
      :duplicate-check-settings="duplicateCheckSettings"
      :ignored-duplicate-count="ignoredDuplicateCount"
      :on-confirm-duplicate-error-options="confirmDuplicateErrorOptions"
      :on-close-duplicate-error-options="closeDuplicateErrorOptions"
      :modal-validation-feedback="modalValidationFeedback"
      :on-retry-validation-input="retryValidationInput"
      :on-accept-validation-input="handleAcceptValidationInput"
      :on-cancel-validation-input="cancelValidationInput"
      :statistics-range="statisticsRange"
      :choice-address="choiceAddress"
      :context-filter-state="contextFilterState"
      :on-choose-context-value="contextActions.choose"
      :on-confirm-context-filter="contextActions.confirmFilter"
      :on-close-context-panels="() => contextActions.closePanels()"
      :pickers="{
        pickingSplitRange,
        selectSplitReference,
        pickingValidationRange,
        selectValidationReference,
        pickingConsolidateRange,
        selectConsolidateSourceReference,
        pickConsolidateRange,
        pickingFillRankRange,
        selectFillRankSource,
        selectFillRankDestination,
        pickingDropdownRange,
        selectDropdownReference,
        pickingLookupFillRange,
        pickLookupFillRange,
        pickingComparisonRange,
        pickComparisonRange,
        pickingSimulationRange,
        selectSimulationReference,
        pickingProofreadingRange,
        selectProofreadingReference,
        pickingDuplicateRange,
        pickDuplicateRange,
        advancedRangeField,
        pickAdvancedFilterRange,
      }"
    />
    <WorkspaceFormattingAndPageDialogsHost
      :workbook="session.workbook"
      :active-sheet="activeSheet"
      :sheets="sheets"
      :active-address="activeAddress"
      :active-selection-range="activeSelectionRange"
      :active-sheet-evaluator="activeSheetEvaluator"
      :workbook-revision="workbookRevision"
      :workbook-theme="workbookTheme"
      :locale="locale"
      :edit-session-id="cellEditSession.id"
      :image-asset-urls="imageAssetUrls"
      :decoration-busy="decorationBusy"
      :formula-tools="formulaTools"
      :picking-name-range="pickingNameRange"
      :select-name-reference="nameRangePicker.selectReference"
      :formula-insert-visible="formulaInsertVisible"
      :on-insert-function-from-bar="insertFunctionFromBar"
      :on-close-formula-insert="closeFormulaInsert"
      :formula-editor="formulaEditor"
      :cell-format-selection="cellFormatSelection"
      :cell-format-initial-tab="cellFormatInitialTab"
      :on-confirm-cell-format="confirmCellFormat"
      :on-close-cell-format="closeCellFormat"
      :table-actions="tableActions"
      :picking-table-range="pickingTableRange"
      :select-table-reference="tableRangePicker.selectReference"
      :hyperlink-actions="hyperlinkActions"
      :cell-style-actions="cellStyleActions"
      :conditional-formatting-selection="conditionalFormattingSelection"
      :conditional-formatting-sheets="conditionalFormattingSheets"
      :conditional-format-quick-rule="conditionalFormatQuickRule"
      :select-conditional-format-reference="selectConditionalFormatReference"
      :select-conditional-format-value-reference="selectConditionalFormatValueReference"
      :on-save-conditional-formats="saveConditionalFormats"
      :on-save-conditional-format-sheets="saveConditionalFormatSheets"
      :on-close-conditional-formatting="closeConditionalFormatting"
      :find="{
        mounted: findDialogMounted,
        visible: findDialogVisible && !pickingFindFormat && !findFormatDraft,
        mode: findMode,
        replacement: findReplacement,
        replacementFormat: findReplacementFormat,
        replacementFormatSummary: findReplacementFormatSummary,
        query: searchQuery,
        history: findHistory,
        options: findOptions,
        optionsExpanded: findOptionsExpanded,
        results: findResults,
        resultCount: findResultCount,
        hasSearchedAll: findHasSearchedAll,
        status: findStatus,
        format: findFormat,
        formatSummary: findFormatSummary,
        formatDraft: findFormatDraft,
        formatTarget: findFormatTarget,
        pickingFormat: pickingFindFormat,
        workbookGoTo,
        setDialogRef: setFindDialogRef,
        onUpdateQuery: updateSearchQuery,
        onUpdateMode: (mode: WorkbookFindMode) => {
          findMode = mode;
        },
        onUpdateReplacement: (replacement: string) => {
          findReplacement = replacement;
        },
        onUpdateOptions: workbookFind.updateOptions,
        onUpdateExpanded: workbookFind.setOptionsExpanded,
        onFind: runFind,
        onFindAll: runFindAll,
        onReplace: () => runReplace(),
        onReplaceAll: () => runReplace(true),
        onGoTo: runGoTo,
        onSelectGoToResult: selectGoToResult,
        onSelectResult: selectFindResult,
        onPickFormat: pickFindFormat,
        onConfigureFormat: (target?: 'find' | 'replace') => configureFindFormat(target),
        onClearReplacementFormat: () => workbookFind.setReplacementFormat(),
        onClearFormat: () => workbookFind.setFormat(),
        onConfirmFormat: confirmFindFormat,
        onCancelFormat: () => {
          findFormatDraft = undefined;
        },
        onClose: () => {
          findDialogVisible = false;
        },
        onClosed: restoreSearchFocus,
      }"
      :page-layout="{
        printPreviewVisible,
        returnToPrintPreview,
        watermarkVisible,
        pageSetupVisible,
        displayedNoteKeys,
        workbookPrintSheets,
        chartPrintSheetResolver,
        textBoxReferenceResolver,
        activePageSetup,
        pageSetupTab,
        headerFooterTarget,
        pickingPageSetupRange,
        watermarkDialogValue,
        selectPageSetupReference,
        onUpdatePrintPreviewVisible: (v) => {
          printPreviewVisible = v;
        },
        onUpdateWatermarkVisible: (v) => {
          watermarkVisible = v;
        },
        onUpdatePageSetupVisible: (v) => {
          pageSetupVisible = v;
        },
        onOpenPrintPageSetup: openPrintPageSetup,
        onSaveCustomWatermark: saveCustomWatermark,
        onSavePageSetup: savePageSetup,
      }"
    />
    <div class="spreadsheet-workspace__file-feedback">
      <WorkbookFileFeedback
        :confirmation="confirmation"
        :busy="fileBusy"
        @confirm="fileActions.confirm"
        @cancel="fileActions.cancel"
      />
      <XlsxFileFeedback
        :feedback="xlsxFeedback"
        :report="xlsxReport"
        :confirmation="xlsxConfirmation"
        :busy="xlsxBusy"
        @confirm="xlsxActions.confirm"
        @cancel="xlsxActions.cancel"
        @dismiss="xlsxActions.dismissFeedback"
      />
    </div>
    <DashboardPanel
      v-if="activeSheet.dashboard"
      :key="activeSheet.id"
      :sheet="activeSheet"
      :workbook="session.workbook"
      :revision="workbookRevision"
      :evaluator="activeSheetEvaluator"
      :disabled="loading || fileBusy || xlsxBusy || activeSheet.properties.protected"
      :can-undo="session.history.undoStack.length > 0"
      :can-redo="session.history.redoStack.length > 0"
      :update="dashboards.update"
      @add="dashboards.edit($event)"
      @edit="dashboards.edit($event.kind, $event)"
      @undo="undo"
      @redo="redo"
      @xlsx="xlsxActions.exportXlsx()"
    />
    <WorkbookFormulaBar
      v-if="!activeSheet.dashboard"
      @clipboard-copy="clearCompetingShapeClipboard"
      v-show="showFormulaBar"
      :read-only="formulaReadOnly"
      :key="workbookGeneration"
      ref="formulaBarRef"
      :inert="
        loading ||
        fileBusy ||
        xlsxBusy ||
        !!cellFormatSelection ||
        !!findFormatDraft ||
        pickingReferenceRange ||
        !!hyperlinkDraft ||
        (!!editingCamera && !pickingCameraRange) ||
        (!!editingControl && !pickingControlRange) ||
        (!!editingPivot && !pickingPivotRange) ||
        pivotFieldSettingsOpen ||
        !!pictureAnnotation ||
        !!viewingAttachment ||
        !!mindMapEditor ||
        !!flowchartEditor ||
        !!insertingAttachment ||
        !!editingDrawing ||
        !!textBoxReferenceDialog ||
        !!shapeClipboardTransferConfirmation ||
        symbolVisible ||
        ((!!editingChart || !!chartSourceDialog) && !pickingChartRange) ||
        ((!!sparklineDraft || !!sparklineDates.dialog.value) && !pickingSparklineRange) ||
        cellStylesModalOpen ||
        tableModalOpen ||
        dataToolsModalOpen ||
        formulaEditorVisible ||
        formulaInsertVisible ||
        !!modalValidationFeedback
      "
      :address="activeAddress"
      :sheet-id="activeSheet.id"
      :sheet-name="activeSheet.name"
      :edit-target-sheet-name="editTargetSheet.name"
      :address-label="activeAddressLabel"
      :input-value="activeCellInput"
      :content="getCellContent(activeSheet, activeAddress)"
      :as-text="isTextCellNumberFormat(getCellStyle(activeSheet, activeAddress)?.numberFormat)"
      :edit-session="cellEditSession"
      :handle-reference-keydown="handleFormulaReferenceKeydown"
      :search-open="findDialogVisible"
      :previewing="formulaPreviewing"
      :preview-value="formulaPreviewValue"
      :formula-editor-disabled="formulaEditorDisabled"
      @navigate="navigateToAddress"
      @commit-cell="commitCell"
      @traverse="onTraverseFromFormulaBar"
      @cancel-edit="onCancelFormulaEdit"
      @open-search="openFind('find')"
      @update-previewing="formulaPreviewing = $event"
      @open-formula-editor="formulaEditor.open"
      @open-insert-function="formulaInsertVisible = true"
    />
    <div
      v-if="!activeSheet.dashboard"
      class="spreadsheet-workspace__grid"
      :class="{ 'is-eye-comfort': eyeComfortEnabled }"
      :inert="gridInert"
    >
      <div class="spreadsheet-workspace__sheet">
        <SheetGrid
          :picture-source-busy="imageBusy || loading || fileBusy || xlsxBusy"
          :restore-picture-original="pictureOriginalResetOwner.apply"
          :can-restore-picture-original="pictureOriginalResetOwner.available"
          :picture-alignment-reference="pictureAlignmentReference"
          @picture-alignment-reference="pictureAlignmentReference = $event"
          @unlock-range="protectionActions.requestRangeUnlock"
          :note-draft="noteDraft"
          :note-error="noteError"
          :show-active-note="showActiveNote"
          :show-all-notes="showAllNotes"
          :hidden-note-keys="hiddenNoteKeys"
          :note-preview-disabled="gridInert"
          :theme="workbookTheme"
          :show-page-breaks="showPageBreaks"
          :view-mode="activeViewMode"
          :page-setup="activePageSetup"
          @page-setup-change="applyPageSetup"
          :show-page-rulers="showPageRulers"
          :show-page-margins="showPageMargins"
          :show-page-white-space="showPageWhiteSpace"
          @update:show-page-white-space="setPageWhiteSpace"
          :page-ruler-unit="pageRulerUnit"
          file-name="workbook.xlsx"
          @open-header-footer="openHeaderFooter"
          v-model:zoom="zoom"
          :show-headers="showHeaders"
          :show-grid-lines="showGridLines"
          :show-axis-quick-tools="showAxisQuickTools"
          :highlight-enabled="highlightEnabled"
          :highlight-color="highlightColor"
          :grid-id="gridId"
          external-horizontal-scrollbar
          :read-only="activeSheet.properties.protected"
          :key="workbookGeneration"
          :ref="setSheetGridRef"
          :sheet="activeSheet"
          :chart-layout-preview="chartLayoutPreview"
          :chart-element-selection="
            chartObjectContext
              ? { owner: chartObjectContext.drawing, target: chartFormatTarget }
              : undefined
          "
          :workbook="session.workbook"
          :evaluator="activeSheetEvaluator"
          :context-menu-state="contextMenuState"
          :validation-info="activeValidationInfo"
          :input-error="duplicateInputError"
          @dismiss-input-error="retryValidationInput"
          :error-cells="duplicateErrorCells"
          :active-cell-error="activeCellErrorDescription"
          :error-indicator-color="duplicateCheckSettings.indicatorColor"
          @convert-cell-to-number="convertCellErrorValues('cell')"
          @convert-selection-to-number="convertCellErrorValues('selection')"
          @correct-sheet-errors="convertCellErrorValues('sheet')"
          @ignore-selected-cell-errors="ignoreSelectedDuplicateErrors"
          @ignore-all-cell-errors="ignoreAllDuplicateErrors"
          @edit-error-in-formula-bar="editErrorInFormulaBar"
          @error-check-options="openDuplicateErrorOptions"
          @filter-column-request="dataTools.openColumnFilter($event)"
          @table-expand-request="tableActions.expandTable"
          @open-hyperlink="hyperlinkActions.open"
          @edit-hyperlink="hyperlinkActions.edit"
          @remove-hyperlink="hyperlinkActions.removeFromMenu"
          @edit-note="reviewActions.edit($event)"
          @save-note="reviewActions.save"
          @cancel-note="reviewActions.close(false)"
          @update-note-box="reviewActions.updateBox"
          @delete-note="reviewActions.remove($event)"
          @validation-choose="chooseValidationValue"
          @outline-toggle="toggleOutline"
          @outline-level="showOutlineLevel"
          @context-action="contextActions.request"
          :date-system="session.workbook.dateSystem"
          :reference-editor="activeRangePicker?.editor ?? formulaBarRef"
          :edit-session="cellEditSession"
          :image-asset-urls="imageAssetUrls"
          :image-preview-on-double-click="picturePreviewOnDoubleClick"
          :loading-image-asset-ids="loadingImageAssetIds"
          :missing-image-asset-ids="missingImageAssetIds"
          @selected-floating-image-change="
            (id, ids) => {
              selectedPictureId = id;
              selectedPictureIds = ids;
            }
          "
          :shape-creation-request="shapeCreation.request.value"
          :equation-edit-snapshot="equationEdit.snapshot.value"
          :equation-edit-callbacks="equationEdit.callbacks.value"
          :equation-placeholders-hidden="equationPlaceholdersHidden"
          :owns-selected-shape-field-target="ownsSelectedShapeFieldTarget"
          :shape-text-edit-snapshot="shapeTextEdit.snapshot.value"
          :shape-text-edit-callbacks="shapeTextEditCallbacks"
          :shape-text-edit-start="startShapeTextEdit"
          :shape-text-edit-selection="shapeTextEditSelection"
          :text-box-reference-resolver="textBoxReferenceResolver"
          :open-text-box-reference="textBoxReferenceActions.open"
          :shape-creation-commit="shapeCreation.commit"
          :shape-creation-cancel="shapeCreation.cancel"
          :apply-drawing-update="drawingActions.update"
          :apply-drawing-collection="drawingActions.replaceCollection"
          :copy-shape-objects="shapeClipboardHandlers.copy"
          :cut-shape-objects="shapeClipboardHandlers.cut"
          :paste-shape-objects="shapeClipboardHandlers.paste"
          :can-paste-shape-objects="canPasteShapeObjects"
          :capture-clipboard-copy="captureCompetingShapeClipboardCopy"
          @clipboard-copy="clearCompetingShapeClipboard"
          @update-drawing="drawingActions.update"
          @delete-drawing="drawingActions.remove"
          @edit-drawing="editSheetDrawing"
          @edit-owned-shape="editOwnedDrawing"
          @format-drawing="openShapeFormat"
          @format-shape-group="openShapeGroupFormat"
          @selected-shape-group-change="selectedShapeGroupChanged"
          @selected-shape-objects-change="selectedShapeObjectsChanged"
          @selected-drawing-change="selectedShapeChanged"
          @select-chart-element="selectChartFormatElement"
          @configure-pivot="openPivotFields"
          @update-pivot="pivotActions.update"
          @show-pivot-details="(id, address) => pivotActions.showDetails(id, address)"
          @group-pivot-field="pivotGrouping.open"
          @ungroup-pivot-field="pivotGrouping.ungroup"
          @configure-pivot-filter="
            (id, index) => {
              openPivotFields(id);
              void nextTick(() =>
                pivotFieldsPaneRef?.openFieldSettings({ area: 'filters', index }),
              );
            }
          "
          @change-control="controlActions.change"
          @update-floating-images="pictureTools.updateMany"
          @group-floating-images="(ids) => performPictureGroup(false, ids)"
          @delete-floating-images="pictureTools.remove"
          @update-floating-image="setFloatingImage"
          @delete-floating-image="deleteFloatingImage"
          :apply-picture-to-cell="pictureCellConversion.request"
          :can-convert-picture-to-cell="pictureCellConversion.canConvert"
          @paste-image-file="imageActions.pasteImageFile"
          @convert-cell-image-to-floating="imageActions.convertCellImageToFloating"
          @paste-floating-image="imageActions.pasteFloatingImage"
          @paste-floating-images="imageActions.pasteFloatingImages"
          @image-feedback="showImageFeedback"
          @picture-source-action="performPictureContextSourceAction"
          :workbook-revision="workbookRevision"
          :apply-paste="pasteCells"
          :apply-axis-move="moveAxis"
          :apply-floating-image-move="pictureTools.updateMany"
          :apply-picture-collection-change="pictureTools.replaceAll"
          :picture-owner-generation="pictureOwnerGeneration"
          :apply-owned-picture-delete="deleteOwnedPictures"
          :apply-picture-ungroup="(ids, owner) => performPictureGroup(true, ids, owner)"
          @selected-owned-picture-path-change="
            (path, owner) => {
              if (owner === activeSheet) selectedOwnedPicturePath = path;
            }
          "
          @format-owned-picture="openOwnedPictureFormat"
          :apply-fill="fillActions.apply"
          @end-fill="fillActions.clear"
          @fill-feedback="
            MessagePlugin.warning(
              t(
                $event === 'pivotResultProtected'
                  ? 'pivot.resultProtected'
                  : $event === 'duplicate'
                    ? 'dataTools.duplicates.duplicateRejected'
                    : `autoFill.${$event}`,
              ),
            )
          "
          :view-state="activeSheetViewState"
          :format-painter-active="formatPainterActive"
          @clear-cells="clearCells"
          @commit-cell="commitCell"
          @delete-axis="deleteAxis"
          @format-painter-target="applyFormatPainterTarget"
          @insert-axis="insertAxis"
          @freeze-change="setFreezePanes"
          @resize-dimension="resizeDimension"
          @cancel-format-painter="cancelFormatPainter"
          @flash-fill="dataTools.flashFill"
          @fill-selection-range="fillSelectionRange"
          @move-selection-range="moveSelectionRange"
          @auto-sum="formulaTools.aggregate('SUM')"
          @toggle-style="toggleSelectionStyle"
          @toggle-filter="dataTools.toggleFilter"
          @recalculate="formulaTools.recalculate"
          @insert-sheet="addSheet"
          @switch-sheet="switchVisibleSheet"
          @repeat-last-action="repeatLastAction"
          @undo="undo"
          @redo="redo"
          @view-state-change="updateActiveSheetViewState"
          @selection-dragging-change="setSelectionDragging"
          @horizontal-scroll-change="updateHorizontalScrollState"
        />
      </div>
      <WorkspaceSidePanesHost
        :workbook="session.workbook"
        :active-sheet="activeSheet"
        :workbook-revision="workbookRevision"
        :busy="loading || fileBusy || xlsxBusy"
        :image-busy="imageBusy"
        :locale="locale"
        :t="t as never"
        :active-pivot="activePivot"
        :pivot-fields-visible="pivotFieldsVisible"
        :pivot-disabled="pivotDisabled"
        :on-update-pivot="pivotActions.update"
        :on-close-pivot-fields="
          () => {
            pivotFieldsVisible = false;
          }
        "
        :on-pivot-settings-open="
          (open) => {
            pivotFieldSettingsOpen = open;
          }
        "
        :set-pivot-fields-ref="setPivotFieldsPaneRef"
        :picture-format-visible="pictureFormatVisible"
        :picture-format-initial-paint="pictureFormatInitialPaint"
        :picture-format-initial-tab="pictureFormatInitialTab"
        :picture-intrinsic-status="pictureIntrinsic.status.value"
        :picture-intrinsic-retry="pictureIntrinsicRetry"
        :picture-format-pane="pictureFormatPane"
        :before-picture-format-pane-interaction="beforePictureFormatPaneInteraction"
        :load-picture-paint-asset="picturePaintAssets.load"
        :picture-format-label="pictureFormatLabel"
        :on-close-picture-format="closeOwnedPictureFormat"
        :set-picture-format-ref="setPictureFormatComponentRef"
        :chart-format-context="chartFormatContext"
        :chart-format-error="chartFormatControls.error.value"
        :on-select-chart-target="(target) => chartObjectContext?.format?.(target)"
        :on-close-chart-format="
          () => {
            if (chartFormatPaneRef?.canChangeTarget() !== false) chartFormatPaneVisible = false;
          }
        "
        :set-chart-format-ref="setChartFormatPaneRef"
        :active-shape-format-pane-snapshot="activeShapeFormatPaneSnapshot"
        :active-shape-format-pane-capabilities="activeShapeFormatPaneCapabilities"
        :active-shape-format-pane-intent="activeShapeFormatPaneIntent"
        :active-shape-format-initial-tab="activeShapeFormatInitialTab"
        :shape-text-edit-session-id="shapeTextEdit.snapshot.value?.sessionId"
        :shape-format-presentation="shapeFormatPresentation"
        :before-shape-format-tab-change="beforeShapeFormatTabChange"
        :load-shape-paint-asset="shapePaintAssets.load"
        :on-close-shape-format="() => closeAllShapeFormatPanes(true)"
        :set-shape-format-ref="setShapeObjectFormatPaneRef"
        :shape-object-controls="shapeObjectControls"
        :picture-tools="pictureTools"
        :selected-picture-ids="selectedPictureIds"
        :picture-pane-image-available="picturePaneImageAvailable"
        :picture-pane-handlers="picturePaneHandlers"
        :chart-layout-preview="chartLayoutPreview"
      />
    </div>
    <WorkbookStatusBar
      :sheet-tabs-disabled="
        pickingTableRange ||
        (pickingChartRange && !chartSourceDialog) ||
        (pickingSparklineRange &&
          !sparklineDates.picking.value &&
          !sparklineActions.pickerOwner.value) ||
        pickingCameraRange
      "
      :view-mode="activeViewMode"
      @update:view-mode="setViewMode"
      :edit-session-id="
        cellEditSession.state.draft.startsWith('=') ? cellEditSession.id : undefined
      "
      v-model:zoom="zoom"
      @fit-selection="fitSelectionToViewport"
      v-model:show-headers="showHeaders"
      v-model:show-grid-lines="showGridLines"
      v-model:show-axis-quick-tools="showAxisQuickTools"
      v-model:eye-comfort-enabled="eyeComfortEnabled"
      v-model:highlight-enabled="highlightEnabled"
      v-model:highlight-color="highlightColor"
      :fullscreen="fullscreen"
      :fullscreen-available="fullscreenAvailable"
      @toggle-fullscreen="toggleFullscreen"
      :inert="statusBarInert"
      :sheets="sheets"
      :structure-protected="structureProtected"
      :active-sheet-id="session.workbook.activeSheetId"
      :selection-summary="activeSelectionSummary"
      @select="onSelectSheet"
      @add="cellEditSession.finish() && addSheet()"
      @duplicate="cellEditSession.finish() && duplicateSheet($event)"
      @rename="renameSheet"
      @delete="cellEditSession.finish() && deleteSheet($event)"
      @move="moveSheet"
      @update-properties="changeSheetProperties"
      @restore="cellEditSession.finish() && restoreSheet($event)"
    >
      <template #horizontal-scrollbar>
        <SheetHorizontalScrollbar
          :key="activeSheet.id"
          :state="horizontalScrollState"
          :controls="gridId"
          @scroll="scrollGridHorizontally"
        />
      </template>
    </WorkbookStatusBar>
    <WorkspaceReviewAndProtectionDialogsHost
      :encrypt-document-visible="encryptDocumentVisible"
      :xlsx-busy="xlsxBusy"
      :on-export-encrypted-document="exportEncryptedDocument"
      :on-close-encrypt-document="
        () => {
          encryptDocumentVisible = false;
        }
      "
      :xlsx-actions="xlsxActions"
      :word-proofreading="wordProofreading"
      :text-review="textReview"
      :active-sheet="activeSheet"
      :has-structure-password="Boolean(session.workbook.structurePassword)"
      :protection-actions="protectionActions"
      :picking-protection-range="pickingProtectionRange"
      :select-protection-reference="selectProtectionReference"
    />
  </section>
  <WorkspaceInsertAndObjectsDialogsHost
    :grid-id="gridId"
    :workbook="session.workbook"
    :active-sheet="activeSheet"
    :active-address="activeAddress"
    :active-sheet-evaluator="activeSheetEvaluator"
    :active-cell-style="activeSheetDisplay.getCellStyle(activeAddress)"
    :workbook-revision="workbookRevision"
    :history-revision="session.history.revision"
    :busy="loading || fileBusy || xlsxBusy"
    :image-busy="imageBusy"
    :edit-session-id="cellEditSession.id"
    :attachment-label="t('attachment.title')"
    :image-asset-urls="imageAssetUrls"
    :t="t as never"
    :image-actions="imageActions"
    :picture-dialogs="pictureDialogs"
    :picture-cell-overwrite-confirmation="pictureCellOverwriteConfirmation"
    :picture-compression-busy="pictureAssetTools.busy.value"
    :capture="{
      recordingToolOpen,
      canCaptureScreen,
      screenCapture,
      requestingCapture,
      preparingFrame,
      captureBusy,
      onRecordingModal: (v) => {
        recordingModal = v;
      },
      onInsertRecording: insertRecording,
      onCloseRecorder: closeRecorder,
      onAcquireScreenCapture: acquireScreenCapture,
      onSetScreenCaptureFile: (file) => {
        if (screenCapture) screenCapture = { ...screenCapture, file };
      },
      onInsertCapturedRegion: insertCapturedRegion,
      onCloseScreenCapture: () => {
        screenCapture = undefined;
      },
    }"
    :shape-clipboard-transfer-confirmation="shapeClipboardTransferConfirmation"
    :shape-format="shapeFormatController"
    :drawing-text-box-handler="drawingTextBoxHandler"
    :drawing-confirm-handler="drawingConfirmHandler"
    :symbol-dialog="symbolDialog"
    :charts="chartsController"
    :pivot-and-objects="pivotAndObjectsController"
    :on-choose-cloud-attachment="
      () => attachmentActions.chooseCloudDocument(hyperlinkActions.editCloudDocument)
    "
  />
  <RangeReferencePicker
    v-if="activeRangePickerView"
    :key="activeRangePickerView.key"
    :reference="activeRangePickerView.reference"
    :title="activeRangePickerView.title"
    :hint="activeRangePickerView.hint"
    :edit-session-id="activeRangePickerView.editSessionId"
    @confirm="activeRangePickerView.confirm"
    @cancel="activeRangePickerView.cancel"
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
