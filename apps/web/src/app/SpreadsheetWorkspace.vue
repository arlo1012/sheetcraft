<script setup lang="ts">
import { createWorkspaceExtensions } from "./workspace-extensions";
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { getCellContent, getCellStyle, createWorkbookEvaluator } from "@sheetcraft/core/workbook";
import type { CellStylePatch } from "@sheetcraft/core/style";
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
const SheetCommentThreadPreview = defineAsyncComponent(
  () => import("../modules/review-tools/components/SheetCommentThreadPreview.vue"),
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
  createUpsertDefinedNameCommand,
  isDefinedNameValid,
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
import {
  getSpillObstructingCells,
  getSpillObstructingRanges,
} from "../modules/data-tools/error-check-rules";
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
import { useSheetDisplaySnapshot } from "../modules/sheet-rendering/canvas/sheet-display-snapshot";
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
import type { Sheet } from "@sheetcraft/core/workbook";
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
import type { InsertToolbarActions } from "../modules/insert-tools/components/InsertToolbar.vue";
import type { ReviewToolbarActions } from "../modules/review-tools/components/ReviewToolbar.vue";
import type { PageToolbarActions } from "../modules/page-layout/components/PageToolbar.vue";
import type { ViewToolbarActions } from "../modules/view-tools/components/ViewToolbar.vue";
import type { PivotAnalysisToolbarActions } from "../modules/pivot-tables/components/PivotAnalysisToolbar.vue";
import SpreadsheetRibbon from "./SpreadsheetRibbon.vue";
import HomeFormatToolbar from "../modules/home-tools/components/HomeFormatToolbar.vue";
import { provideHomeToolActions } from "../modules/home-tools/home-tool-actions";
const loadFormulaToolbar = () => import("../modules/formula-tools/components/FormulaToolbar.vue");
const FormulaToolbar = defineAsyncComponent(loadFormulaToolbar);
import { useSheetContextActions } from "./composables/useSheetContextActions";
import { useWorkspaceCellFormatting } from "./composables/useWorkspaceCellFormatting";
import { useWorkspaceCharts } from "./composables/useWorkspaceCharts";
import { useWorkspaceDataRangePickers } from "./composables/useWorkspaceDataRangePickers";
import { bindRangePicker } from "./range-picker-binding";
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
import type { SheetGridActions } from "../modules/sheet-grid/sheet-grid-actions";
import SheetGrid from "../modules/sheet-grid/components/SheetGrid.vue";
import SheetHorizontalScrollbar from "../modules/sheet-grid/components/SheetHorizontalScrollbar.vue";
import type { SheetHorizontalScrollState } from "../modules/sheet-grid/horizontal-scroll";
import WorkbookFormulaBar from "../modules/workbook/components/WorkbookFormulaBar.vue";
import type { WorkbookFindMode } from "../modules/workbook/workbook-find-types";
import {
  formatRangeReference,
  resolveRangeReference,
} from "../shared/range-reference/formatRangeReference";
import type WorkbookFindDialogType from "../modules/workbook/components/WorkbookFindDialog.vue";
import WorkbookStatusBar from "../modules/workbook/components/WorkbookStatusBar.vue";
import type { SheetTabGroupActions } from "../modules/workbook/components/WorkbookSheetTabs.vue";
import type {
  SheetTabActions,
  WorkbookViewActions,
} from "../modules/workbook/workbook-status-bar-actions";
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
import CsvFileActions from "../modules/workbook-csv/components/CsvFileActions.vue";
import CsvFileFeedback from "../modules/workbook-csv/components/CsvFileFeedback.vue";
import { useWorkbookCsvActions } from "../modules/workbook-csv/useWorkbookCsvActions";
const CsvImportDialog = defineAsyncComponent(
  () => import("../modules/workbook-csv/components/CsvImportDialog.vue"),
);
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
  applyExtensionEdit,
  selectionDragging,
  executeReplaceableCommand,
  recalculate,
  workbookRevision,
  structureRevision,
  workbookGeneration,
  historyRevision,
  canUndo,
  canRedo,
  getSheetMutationDelta,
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
  clearSelections,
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
  groupedSheetIds,
  selectSheet,
  selectSheetGroup,
  selectAllVisibleSheets,
  ungroupSheets,
  hideGroupedSheets,
  deleteGroupedSheets,
  colorGroupedSheets,
  unhideSelectedSheets,
  updateSheetProperties,
  restoreSheet,
  addSheet,
  duplicateSheet,
  renameSheet,
  deleteSheet,
  moveSheet,
  toggleSplit,
  updateActiveSheetViewState,
  navigateToAddress,
  traverseFromFormulaBar,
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

function isWorkspaceBusy(): boolean {
  return loading.value || fileBusy.value || xlsxBusy.value || csvBusy.value;
}

const workspaceRuntime = createWorkspaceRuntime({
  events: workspaceEvents,
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionRange: () => activeSelectionRange.value,
  getEvaluator: () => activeSheetEvaluator.value,
  workbookGeneration,
  workbookRevision,
  isBusy: isWorkspaceBusy,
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
const { draft: hyperlinkDraft } = hyperlinkActions;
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
const {
  dialog: protectionDialog,
  canLockCells,
  lockedState,
  structureProtected,
} = protectionActions;
const protectedFormatting = computed(() => {
  void workbookRevision.value;
  return activeSheet.value.properties.protected && !activeSheet.value.protection?.formatCells;
});
const hyperlinkInsertDisabled = computed(() => {
  void workbookRevision.value;
  return (
    isWorkspaceBusy() ||
    !canUseSheetPermission(activeSheet.value, "insertHyperlinks") ||
    !canEditCell(activeSheet.value, activeAddress.value)
  );
});
const objectEditDisabled = computed(() => {
  void workbookRevision.value;
  return isWorkspaceBusy() || !canUseSheetPermission(activeSheet.value, "editObjects");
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
  isBusy: isWorkspaceBusy,
  finishEditing: () => cellEditSession.finish(),
  execute: executeCommand,
});
const wordProofreading = useWordProofreading({
  getWorkbook: () => session.workbook,
  getSheet: () => activeSheet.value,
  getSelection: () => activeSelectionRange.value,
  getGeneration: () => workbookGeneration.value,
  getRevision: () => workbookRevision.value,
  isBusy: isWorkspaceBusy,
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
  isBusy: () => isWorkspaceBusy() || activeSheet.value.properties.protected,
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
  isBusy: isWorkspaceBusy,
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
const { active: pickingTableRange } = tableRangePicker;
watch(tableModalOpen, (open) => {
  if (!open) tableRangePicker.cancel();
});
const picturePreviewOnDoubleClick = ref(true);
const selectedPictureId = ref<string | null>(null);
const selectedPictureIds = ref<string[]>([]);
const pictureAlignmentReference = ref<PictureAlignmentReference>("selection");
const selectedOwnedPicturePath = shallowRef<PictureGroupPath | null>(null);
const selectedPicture = computed(() => {
  void workbookRevision.value;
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
  getWorkbookRevision: () => workbookRevision.value,
  getSelectionRange: () => activeSelectionRange.value,
  getActiveAddress: () => activeAddress.value,
  getSelectionMode: () => activeSelectionMode.value,
  isBusy: isWorkspaceBusy,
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
const splitActive = ref(false);
const nameBoxDefinedNames = computed(() => {
  void workbookRevision.value;
  const currentSheetId = activeSheet.value.id;
  return [...session.workbook.definedNames.values()]
    .filter((entry) => entry.scopeSheetId === undefined || entry.scopeSheetId === currentSheetId)
    .map((entry) => {
      const targetSheet = session.workbook.sheets.get(entry.reference.sheetId);
      return {
        name: entry.name,
        reference: targetSheet
          ? formatRangeReference(targetSheet.name, {
              start: entry.reference.start,
              end: entry.reference.end,
            }).replace(/^=/, "")
          : undefined,
      };
    });
});
const selectionDimensionLabel = computed(() => {
  if (!selectionDragging.value || activeSelectionMode.value !== "cells") return "";
  const range = activeSelectionRange.value;
  const rows = Math.abs(range.end.row - range.start.row) + 1;
  const cols = Math.abs(range.end.column - range.start.column) + 1;
  return rows > 1 || cols > 1 ? `${rows}R × ${cols}C` : "";
});
function createDefinedNameFromNameBox(rawName: string): void {
  const name = rawName.trim();
  if (!name || !isDefinedNameValid(name)) {
    void MessagePlugin.warning(t("nameBox.invalidName"));
    return;
  }
  const sheet = activeSheet.value;
  const range = activeSelectionRange.value;
  try {
    const executed = executeCommand(
      createUpsertDefinedNameCommand(session.workbook, {
        name,
        reference: formatRangeReference(sheet.name, range),
      }),
      "formulas.names",
    );
    if (executed) {
      void MessagePlugin.success(t("nameBox.created", { name }));
    }
  } catch {
    void MessagePlugin.warning(t("nameBox.invalidName"));
  }
  focusCellEditor();
}
const fillActions = createCellFillActions({
  getWorkbook: () => session.workbook,
  getSheetId: () => activeSheet.value.id,
  getRevision: () => workbookRevision.value,
  getLocale: () => locale.value,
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
  if (isWorkspaceBusy() || imageBusy.value || formatPainterActive.value) return;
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
  getStructureRevision: () => structureRevision.value,
  getMutationDelta: getSheetMutationDelta,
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
        applyCellOrSelectionStyle(action.patch);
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
const workbookDateSystem = computed(() => {
  void workbookRevision.value;
  return session.workbook.dateSystem;
});
const workbookWatermarkPresets = computed(() => {
  void workbookRevision.value;
  return session.workbook.watermarkPresets;
});
const hasWorkbookStructurePassword = computed(() => {
  void workbookRevision.value;
  return Boolean(session.workbook.structurePassword);
});
const activeSheetName = computed(() => {
  void workbookRevision.value;
  return activeSheet.value.name;
});
const activeSheetProtected = computed(() => {
  void workbookRevision.value;
  return activeSheet.value.properties.protected;
});
const activeSheetFreezePanes = computed(() => {
  void workbookRevision.value;
  return activeSheet.value.freezePanes;
});
const activeSheetDashboard = computed(() => {
  void workbookRevision.value;
  return activeSheet.value.dashboard;
});
const activeCellContentValue = computed(() => {
  void workbookRevision.value;
  return getCellContent(activeSheet.value, activeAddress.value);
});
const activeCellAsText = computed(() => {
  void workbookRevision.value;
  return isTextCellNumberFormat(getCellStyle(activeSheet.value, activeAddress.value)?.numberFormat);
});
const activeSheetCanEditObjects = computed(() => {
  void workbookRevision.value;
  return canUseSheetPermission(activeSheet.value, "editObjects");
});
const activeSheetCanSort = computed(() => {
  void workbookRevision.value;
  return canUseSheetPermission(activeSheet.value, "sort");
});
const activeSheetCanAutoFilter = computed(() => {
  void workbookRevision.value;
  return canUseSheetPermission(activeSheet.value, "autoFilter");
});
const activeSheetCanPivotTables = computed(() => {
  void workbookRevision.value;
  return canUseSheetPermission(activeSheet.value, "pivotTables");
});
const activeSheetCanFormatCells = computed(() => {
  void workbookRevision.value;
  return canUseSheetPermission(activeSheet.value, "formatCells");
});
const activeSheetCanEditActiveCell = computed(() => {
  void workbookRevision.value;
  return canEditCell(activeSheet.value, activeAddress.value);
});
const selectedPicturesEditable = computed(() => {
  void workbookRevision.value;
  return canEditPictureSelection(activeSheet.value, selectedPictureIds.value);
});
provide(workbookThemeKey, workbookTheme);
const themeDialogVisible = ref(false);
function isPageThemeDisabled(): boolean {
  void workbookRevision.value;
  return (
    isWorkspaceBusy() ||
    [...session.workbook.sheets.values()].some((sheet) => sheet.properties.protected)
  );
}
const pageThemeController = usePageThemeController({
  isBusy: isPageThemeDisabled,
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
} = useImageAssetUrls(
  () => session.workbook,
  assetStore,
  () => structureRevision.value,
);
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
  tableSlicers,
  controlActions,
  controlDialog,
  editingControl,
  controlRangePicker,
  pickingControlRange,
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
  sparklineActions,
  sparklineDialog,
  sparklineDraft,
  sparklineToolContext,
  sparklineRangePicker,
  sparklineDataOptions,
  sparklineDates,
  sparklineAxisLimit,
  pickingSparklineRange,
  sparklinePicker,
  selectedChartId,
  selectedSlicerId,
  selectedSlicer,
  selectedSlicerState,
  dashboards,
  creatingDashboard,
  editingDashboard,
  pickingDashboardRange,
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
  isBusy: isWorkspaceBusy,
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
  isBusy: isWorkspaceBusy,
  isImageBusy: () => imageBusy.value,
  focusCellEditor,
  focusFormulaBarOrGrid,
  pasteFloatingImage: (file, address) => imageActions.pasteImageFile(file, "floating", address),
  insertRecordingAttachment: (file) => Boolean(attachmentActions.requestInsert("icon", file)),
  t,
});
const persistence = useWorkbookPersistence({
  store: props.workbookStore ?? createIndexedDbWorkbookStore(),
  assetStore,
  getWorkbook: () => session.workbook,
  getRevision: () => workbookRevision.value,
  replaceWorkbook,
});
const { loading, status: saveStatus, error: saveError } = persistence;
// The note editor owns its draft until the user saves or cancels it.
function flushPendingEdits(): boolean {
  return !noteDraft.value && cellEditSession.finish() && flushPendingGridEdit();
}
function hasPendingEdits(): boolean {
  return !!noteDraft.value || cellEditSession.hasPendingEdit() || hasPendingGridEdit();
}
const fileActions = useWorkbookFileActions({
  persistence,
  assetStore,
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
  flushPendingEdits,
  hasPendingEdits,
  isBlocked: () =>
    fileBusy.value ||
    confirmation.value !== undefined ||
    imageBusy.value ||
    csvActions.busy.value ||
    csvActions.importPreview.value !== undefined,
});
const {
  busy: xlsxBusy,
  confirmation: xlsxConfirmation,
  feedback: xlsxFeedback,
  report: xlsxReport,
} = xlsxActions;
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
    confirmation.value !== undefined ||
    imageBusy.value ||
    xlsxBusy.value ||
    xlsxConfirmation.value !== undefined ||
    xlsxActions.passwordRequired.value,
});
const { busy: csvBusy, importPreview: csvImportPreview, feedback: csvFeedback } = csvActions;
watch(xlsxFeedback, (next) => {
  if (!next) return;
  if (next.error) {
    encryptDocumentVisible.value = false;
  } else {
    void MessagePlugin.success(t(next.key));
  }
});
watch(csvFeedback, (next) => {
  if (next && !next.error) {
    void MessagePlugin.success(t(next.key));
  }
});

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
  isBusy: isWorkspaceBusy,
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
  isBusy: () => isWorkspaceBusy() || imageActions.busy.value,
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
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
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
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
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
  if (isWorkspaceBusy() || !cellEditSession.finish()) return;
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
  getRevision: () => workbookRevision.value,
  getSelection: () => ({
    address: activeAddress.value,
    range: activeSelectionRange.value,
  }),
  getSheetEvaluator: () => activeSheetEvaluator.value,
  editSession: cellEditSession,
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
  execute: executeCommand,
  focusFormulaBar: focusFormulaBarOrGrid,
  onNavigateWatchTarget: ({ sheetId, address }) => {
    if (sheetId !== activeSheet.value.id) onSelectSheet(sheetId);
    void nextTick(() => sheetGridRef.value?.navigateToCell(address));
  },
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
  if (isWorkspaceBusy() || imageBusy.value) return;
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
  if (isWorkspaceBusy() || imageBusy.value) return;
  if (!cellEditSession.finish()) return;
  recalculate();
  void nextTick(focusCellEditor);
}
const activeSpillRegion = computed(() => {
  void workbookRevision.value;
  return activeSheetEvaluator.value.getSpillRegion?.(activeAddress.value);
});
const activeSpillSourceFormula = computed(() => {
  void workbookRevision.value;
  if (activeCellInput.value) return undefined;
  const spill = activeSpillRegion.value;
  if (!spill) return undefined;
  const rootContent = getCellContent(activeSheet.value, spill.root);
  return rootContent?.kind === "formula" ? rootContent.formula.source : undefined;
});
const RICH_RUN_STYLE_KEYS = new Set([
  "fontFamily",
  "fontTheme",
  "fontSize",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "fontScript",
  "textColor",
  "textColorTheme",
]);
function applyCellOrSelectionStyle(patch: CellStylePatch): void {
  if (cellEditSession.state.active && cellEditSession.state.richTextMode) {
    const keys = Object.keys(patch);
    if (keys.length > 0 && keys.every((key) => RICH_RUN_STYLE_KEYS.has(key))) {
      const targetAddress = cellEditSession.state.owner?.address ?? activeAddress.value;
      const baseStyle = activeSheetDisplay.value.getCellStyle(targetAddress);
      const selection = cellEditSession.state.selection;
      if (
        cellEditSession.applySelectionFormat(
          patch as Parameters<typeof cellEditSession.applySelectionFormat>[0],
          { baseStyle, start: selection.start, end: selection.end },
        )
      ) {
        return;
      }
    }
  }
  applyCellStyle(patch);
}
const activeCellErrorDescription = computed(() =>
  describeCellErrorCheck(
    activeCellErrorKind.value,
    t,
    {
      trimActiveSpaces: trimActiveCellErrorSpaces,
      recalculateWorkbook: recalculateFromCellError,
      getSpillObstructingCells: () =>
        getSpillObstructingCells(activeSheetEvaluator.value, activeAddress.value),
      selectObstructingCells: (cells) => {
        if (!cells.length) return;
        const ranges = getSpillObstructingRanges(activeSheetEvaluator.value, activeAddress.value);
        if (ranges.length) sheetGridRef.value?.navigateToRanges(ranges);
        else sheetGridRef.value?.navigateToCell(cells[0]!);
        void nextTick(focusCellEditor);
      },
    },
    { spillRegion: activeSpillRegion.value },
  ),
);
const duplicateErrorOptionsVisible = ref(false);
function openDuplicateErrorOptions(): void {
  if (isWorkspaceBusy() || imageBusy.value || !cellEditSession.finish()) return;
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
  if (isWorkspaceBusy() || imageBusy.value) return;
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
  openFind,
  runFind,
  runFindAll,
  runReplace,
  runGoTo,
  selectGoToResult,
  selectFindResult,
  selectAllFindResults,
  selectAllGoToResults,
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
  pickers: dataRangePickers,
  dataToolsModalOpen,
  activeDataRangePicker,
} = useWorkspaceDataRangePickers({
  getWorkbook: () => session.workbook,
  getActiveSheet: () => activeSheet.value,
  getWorkbookGeneration: () => workbookGeneration.value,
  editSessionId: cellEditSession.id,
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
  isBusy: () => isWorkspaceBusy() || imageBusy.value,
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
const { active: pickingProtectionRange } = protectionRangePicker;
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
const { active: pickingNameRange } = nameRangePicker;
// Resolve priority once for grid reference editing, keyboard actions and the dialog.
const activeRangePicker = computed(() => {
  const editSessionId = cellEditSession.id;
  if (pickingDashboardRange.value)
    return bindRangePicker("dashboard", dashboards.picker, {
      title: t("dashboard.pick"),
      hint: t("dashboard.pickHint"),
      editSessionId,
    });
  if (pickingTextBoxReference.value)
    return bindRangePicker("textbox", textBoxReferencePicker, {
      title: t("drawing.textBoxReferenceSource"),
      hint: t("drawing.textBoxReferenceHint"),
      actions: textBoxReferencePickerCallbacks.value,
    });
  if (pickingProtectionRange.value) return bindRangePicker("protection", protectionRangePicker);
  if (pickingTableRange.value)
    return bindRangePicker("table", tableRangePicker, {
      title: t("tables.selectRange"),
      editSessionId,
    });
  if (pickingPivotRange.value) return bindRangePicker("pivot", pivotRangePicker, { editSessionId });
  if (pickingControlRange.value)
    return bindRangePicker("control", controlRangePicker, { editSessionId });
  if (pickingCameraRange.value)
    return bindRangePicker("camera", cameraRangePicker, { editSessionId });
  if (pickingChartRange.value && chartPicker.value)
    return bindRangePicker(`chart-${chartPicker.value.id}`, chartRangePicker, {
      editSessionId,
      actions: chartPicker.value,
    });
  if (pickingSparklineRange.value && sparklinePicker.value)
    return bindRangePicker(`sparkline-${sparklinePicker.value.id}`, sparklineRangePicker, {
      editSessionId,
      actions: sparklinePicker.value,
    });
  if (pickingPageSetupRange.value)
    return bindRangePicker("page-setup", pageSetupRangePicker, {
      title: t(
        pageSetupRangeField.value === "printArea"
          ? "pageLayout.printArea"
          : pageSetupRangeField.value === "titleColumns"
            ? "pageLayout.titleColumns"
            : pageSetupRangeField.value === "bottomTitleRows"
              ? "pageLayout.bottomTitleRows"
              : "pageLayout.titleRows",
      ),
    });
  if (pickingFindFormat.value)
    return bindRangePicker("find-format", findFormatPicker, {
      title: t("navigation.findPickFormat"),
      hint: t("navigation.findPickFormatHint"),
      editSessionId,
    });
  if (activeDataRangePicker.value) return activeDataRangePicker.value;
  if (pickingConditionalFormatRange.value)
    return bindRangePicker("conditional-format", conditionalFormatRangePicker, {
      title: t(
        conditionalFormatPickingValue.value
          ? "conditionalFormatting.value"
          : "conditionalFormatting.appliesTo",
      ),
      editSessionId,
    });
  if (pickingNameRange.value)
    return bindRangePicker("named-range", nameRangePicker, { editSessionId });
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

const pictureToolbarActions = {
  insertImage: imageActions.requestInsert,
  openFormat: (target) => openOwnedPictureFormat(undefined, activeSheet.value, undefined, target),
  rotate: (turns) => sheetGridRef.value?.rotateImage(turns),
  flip: (axis) => sheetGridRef.value?.flipImage(axis),
  group: () => performPictureGroup(),
  ungroup: () => performPictureGroup(true),
  align: (action, reference) =>
    sheetGridRef.value?.arrangePictures(selectedPictureIds.value, action, reference),
  setAlignmentReference: (reference) => {
    pictureAlignmentReference.value = reference;
  },
  layer: pictureTools.layer,
  toggleSelectionPane: () => {
    pictureTools.paneVisible.value = !pictureTools.paneVisible.value;
  },
  compress: pictureDialogs.openCompression,
  batchSize: pictureDialogs.openBatchSize,
  exportPictures: pictureAssetTools.exportPictures,
  setPreviewOnDoubleClick: (value) => {
    picturePreviewOnDoubleClick.value = value;
  },
  printPictures: pictureAssetTools.printPictures,
} satisfies InstanceType<typeof PictureToolbarType>["$props"]["actions"];

const insertToolbarActions: InsertToolbarActions = {
  insertPivot,
  editPivot: () => openPivotFields(),
  refreshPivot: pivotActions.refresh,
  removePivot: pivotActions.remove,
  insertControl: controlActions.insert,
  insertMindMap: mindMaps.open,
  insertFlowchart: flowcharts.open,
  insertAttachment: attachmentActions.requestInsert,
  insertDrawing: drawingActions.insert,
  insertCamera: () => cameraActions.open(),
  insertDashboard: dashboards.openCreate,
  insertChart: chartActions.insert,
  insertSparkline: sparklineActions.open,
  insertSymbol: openSymbolDialog,
  recordScreen: openRecorder,
  captureScreen: insertScreenCapture,
  insertImage: imageActions.requestInsert,
  insertHyperlink: hyperlinkActions.edit,
  insertHeaderFooter: () => openHeaderFooter({ section: "header", part: "center", variant: "odd" }),
  insertTable: tableActions.requestCreate,
  insertSlicer: tableSlicers.open,
  manageTable: tableActions.openSettings,
};

const reviewToolbarActions: ReviewToolbarActions = {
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
  setViewMode,
  change: changePageSetup,
  openSetup: openPageSetup,
  setPrintArea: setPrintAreaFromSelection,
  pageBreak: changePageBreak,
  printPreview: openPrintPreview,
};

const sheetTabActions: SheetTabActions & SheetTabGroupActions = {
  select: onSelectSheet,
  add: () => {
    if (cellEditSession.finish()) addSheet();
  },
  duplicate: (sheetId) => {
    if (cellEditSession.finish()) duplicateSheet(sheetId);
  },
  rename: renameSheet,
  delete: (sheetId) => {
    if (cellEditSession.finish()) deleteSheet(sheetId);
  },
  move: moveSheet,
  updateProperties: changeSheetProperties,
  restore: (sheetId) => {
    if (cellEditSession.finish()) restoreSheet(sheetId);
  },
  selectGroup: (sheetId, modifiers) => {
    if (!modifiers?.ctrlKey && !modifiers?.shiftKey) {
      ungroupSheets();
      onSelectSheet(sheetId);
      return;
    }
    if (cellEditSession.finish()) selectSheetGroup(sheetId, modifiers);
  },
  selectAll: () => {
    if (cellEditSession.finish()) selectAllVisibleSheets();
  },
  ungroup: ungroupSheets,
  hideMany: (sheetIds) => {
    if (cellEditSession.finish()) hideGroupedSheets(sheetIds);
  },
  deleteMany: (sheetIds) => {
    if (cellEditSession.finish()) deleteGroupedSheets(sheetIds);
  },
  colorMany: (sheetIds, tabColor) => {
    if (cellEditSession.finish()) colorGroupedSheets(sheetIds, tabColor);
  },
};
const workbookViewActions: WorkbookViewActions = {
  setViewMode,
  setZoom: (value) => {
    zoom.value = value;
  },
  setEyeComfort: (enabled) => {
    eyeComfortEnabled.value = enabled;
  },
  toggleFullscreen,
  fitSelection: fitSelectionToViewport,
};

const viewToolbarActions: ViewToolbarActions = {
  setViewMode,
  freeze,
  unfreeze,
  toggleFullscreen,
  fitSelection: fitSelectionToViewport,
  toggleSplit: () => {
    if (cellEditSession.finish()) toggleSplit();
  },
};

const pivotAnalysisActions: PivotAnalysisToolbarActions = {
  group: () => pivotGrouping.open(),
  ungroup: () => pivotGrouping.ungroup(),
  rename: (name) => {
    if (activePivot.value) pivotActions.update({ ...activePivot.value, name });
  },
  settings: openPivotFieldSettings,
  calculatedFields: () =>
    pivotActions.openCalculatedFields(undefined, pivotActiveField.value?.index),
  refresh: pivotActions.refresh,
  source: pivotActions.source,
  clear: pivotActions.clear,
  move: pivotActions.move,
  remove: () => pivotActions.remove(true),
  convert: () => pivotActions.remove(false),
  chart: pivotActions.chart,
  insertSlicer: () => tableSlicers.openForPivot(activePivot.value),
  fields: () => {
    pivotFieldsVisible.value = !pivotFieldsVisible.value;
  },
};

provideHomeToolActions({
  history: { undo, redo },
  format: {
    applyCellStyle: applyCellOrSelectionStyle,
    applyCellBorders,
    updateBorderFormat,
    openCellFormat,
    activateFormatPainter,
    adjustIndent,
    adjustNumberFormatDecimals,
    convertNumberType,
    mergeSelection,
    unmergeSelection,
  },
  data: {
    autoSum: () => formulaTools.aggregate("SUM"),
    sortSelection,
    applyFilter,
    clearFilter,
    freeze,
    unfreeze,
    toggleProtection: () =>
      changeSheetProperties({
        sheetId: activeSheet.value.id,
        patch: { protected: !activeSheet.value.properties.protected },
      }),
  },
  conditionalFormatting: { open: openConditionalFormatting, clear: clearConditionalFormatRules },
  cellStyles: cellStyleActions,
  tableStyles: tableActions,
  insertImage: imageActions.requestInsert,
  insertHyperlink: hyperlinkActions.edit,
  print: openPrintPreview,
});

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

const workspaceBusy = computed(isWorkspaceBusy);
const workspaceOrImageBusy = computed(() => workspaceBusy.value || imageBusy.value);
const sheetToolsDisabled = computed(() => {
  void workbookRevision.value;
  return workspaceBusy.value || activeSheet.value.properties.protected;
});

const axisToolsDisabled = computed(() => {
  void workbookRevision.value;
  const { properties, protection } = activeSheet.value;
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
    !!cellFormatSelection.value ||
    !!hyperlinkDraft.value ||
    (!!editingCamera.value && !pickingCameraRange.value) ||
    (!!editingControl.value && !pickingControlRange.value) ||
    (!!editingPivot.value && !pickingPivotRange.value) ||
    pivotFieldSettingsOpen.value ||
    !!pictureAnnotation.value ||
    !!viewingAttachment.value ||
    !!mindMapEditor.value ||
    !!flowchartEditor.value ||
    !!insertingAttachment.value ||
    !!editingDrawing.value ||
    !!shapeClipboardTransferConfirmation.value ||
    symbolVisible.value ||
    ((!!editingChart.value || !!chartSourceDialog.value) && !pickingChartRange.value) ||
    ((!!sparklineDraft.value || !!sparklineDates.dialog.value) && !pickingSparklineRange.value) ||
    cellStylesModalOpen.value,
);

const gridAndStatusBarBlocked = computed(
  () =>
    sheetEditingBlocked.value ||
    !!creatingDashboard.value ||
    (!!editingDashboard.value && !pickingDashboardRange.value) ||
    (tableModalOpen.value && !pickingTableRange.value),
);
const formulaBarInert = computed(
  () =>
    sheetEditingBlocked.value ||
    !!findFormatDraft.value ||
    pickingReferenceRange.value ||
    !!textBoxReferenceDialog.value ||
    tableModalOpen.value ||
    dataToolsModalOpen.value ||
    formulaEditorVisible.value ||
    formulaInsertVisible.value ||
    !!modalValidationFeedback.value,
);

const gridInert = computed(
  () =>
    gridAndStatusBarBlocked.value ||
    recordingModal.value ||
    !!screenCapture.value ||
    !!imageActions.batchInsertion.value ||
    (!!protectionDialog.value && !pickingProtectionRange.value) ||
    !!textReview.mode.value ||
    !!wordProofreading.panel.value ||
    encryptDocumentVisible.value ||
    xlsxActions.passwordRequired.value ||
    Boolean(xlsxConfirmation.value) ||
    Boolean(xlsxFeedback.value?.error) ||
    Boolean(csvImportPreview.value) ||
    Boolean(csvFeedback.value?.error) ||
    !!findFormatDraft.value ||
    dataToolsModalOpen.value ||
    (!!textBoxReferenceDialog.value && !pickingTextBoxReference.value) ||
    !!sparklineDataOptions.dialog.value ||
    !!sparklineAxisLimit.dialog.value ||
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
  () => gridAndStatusBarBlocked.value || !!textBoxReferenceDialog.value,
);

const extensions = createWorkspaceExtensions(workspaceRuntime, {
  apply: applyExtensionEdit,
  hasStableSelection: () =>
    activeSheetViewState.value?.selection.mode === "cells" &&
    !selectionDragging.value &&
    !ribbonInert.value &&
    !hasPendingGridEdit() &&
    !noteDraft.value &&
    !imageBusy.value &&
    !selectedPictureId.value &&
    !selectedChartId.value &&
    !selectedShapeObjectPaths.value.length,
});
defineExpose({ extensions });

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
    isBusy: isWorkspaceBusy,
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

const gridActions: SheetGridActions = {
  drawings: {
    updateDrawing: drawingActions.update,
    deleteDrawing: drawingActions.remove,
    editDrawing: editSheetDrawing,
    editOwnedShape: editOwnedDrawing,
    formatDrawing: openShapeFormat,
    formatShapeGroup: openShapeGroupFormat,
    selectChartElement: selectChartFormatElement,
    changeControl: controlActions.change,
  },
  pictures: {
    formatOwnedPicture: openOwnedPictureFormat,
    updateFloatingImage: setFloatingImage,
    updateFloatingImages: pictureTools.updateMany,
    groupFloatingImages: (ids) => performPictureGroup(false, ids),
    deleteFloatingImages: pictureTools.remove,
    deleteFloatingImage,
    convertCellImageToFloating: imageActions.convertCellImageToFloating,
    pictureSourceAction: performPictureContextSourceAction,
    pasteImageFile: imageActions.pasteImageFile,
    pasteFloatingImage: imageActions.pasteFloatingImage,
    pasteFloatingImages: imageActions.pasteFloatingImages,
  },
  pivots: {
    configurePivot: openPivotFields,
    updatePivot: pivotActions.update,
    configurePivotFilter: (id, index) => {
      openPivotFields(id);
      void nextTick(() => pivotFieldsPaneRef.value?.openFieldSettings({ area: "filters", index }));
    },
    showPivotDetails: (id, address) => pivotActions.showDetails(id, address),
    groupPivotField: pivotGrouping.open,
    ungroupPivotField: pivotGrouping.ungroup,
  },
  notes: {
    edit: reviewActions.edit,
    save: reviewActions.save,
    cancel: () => reviewActions.close(false),
    updateBox: reviewActions.updateBox,
    remove: reviewActions.remove,
  },
  errors: {
    convertCellToNumber: () => convertCellErrorValues("cell"),
    convertSelectionToNumber: () => convertCellErrorValues("selection"),
    correctSheetErrors: () => convertCellErrorValues("sheet"),
    ignoreSelectedCellErrors: ignoreSelectedDuplicateErrors,
    dismissInputError: retryValidationInput,
    ignoreAllCellErrors: ignoreAllDuplicateErrors,
    editErrorInFormulaBar,
    errorCheckOptions: openDuplicateErrorOptions,
  },
  cells: {
    commitCell,
    clearCells,
    clearSelections,
    resizeDimension,
    insertAxis,
    deleteAxis,
    freezeChange: setFreezePanes,
    formatPainterTarget: applyFormatPainterTarget,
    cancelFormatPainter,
    moveSelectionRange,
    toggleStyle: toggleSelectionStyle,
    unlockRange: protectionActions.requestRangeUnlock,
    contextAction: contextActions.request,
  },
  data: {
    flashFill: dataTools.flashFill,
    autoSum: () => formulaTools.aggregate("SUM"),
    toggleFilter: dataTools.toggleFilter,
    recalculate: formulaTools.recalculate,
    filterColumnRequest: dataTools.openColumnFilter,
    tableExpandRequest: tableActions.expandTable,
    validationChoose: chooseValidationValue,
    outlineToggle: toggleOutline,
    outlineLevel: showOutlineLevel,
  },
  links: {
    openHyperlink: hyperlinkActions.open,
    editHyperlink: hyperlinkActions.edit,
    removeHyperlink: hyperlinkActions.removeFromMenu,
  },
  workbook: {
    openHeaderFooter,
    insertSheet: addSheet,
    switchSheet: switchVisibleSheet,
    repeatLastAction,
    undo,
    redo,
  },
};
</script>

<template>
  <section
    class="spreadsheet-workspace"
    :class="{
      'is-formula-bar-hidden': !showFormulaBar,
      'is-dashboard': !!activeSheetDashboard,
    }"
    :aria-label="t('workspace.editor')"
    :aria-busy="workspaceOrImageBusy"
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
      v-if="!activeSheetDashboard"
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
      :has-table="!!activeTable"
      :edit-session-id="cellEditSession.id"
      :prefetch-formulas="loadFormulaToolbar"
      :inert="ribbonInert"
    >
      <template #home-tools="{ openDataTools }">
        <HomeFormatToolbar
          :open-data-tools="openDataTools"
          :has-table="!!activeTable"
          :print-disabled="workspaceBusy"
          :hyperlink-disabled="hyperlinkInsertDisabled"
          :image-disabled="objectEditDisabled"
          :theme="workbookTheme"
          :state="activeSelectionStyle"
          :disabled="!isFormattingSupported || protectedFormatting"
          :conditional-formatting-disabled="activeSheetProtected"
          :read-only="activeSheetProtected"
          :format-painter-active="formatPainterActive"
          :format-painter-sticky="formatPainterSticky"
          :data-state="dataToolState"
          :merge-state="mergeState"
          :edit-session-id="cellEditSession.id"
          :cell-styles="customCellStyles"
          :table-styles="customTableStyles"
          :pivot-table-styles="customPivotTableStyles"
          :selected-table-style-id="activeTable?.style.id"
          :selected-table-style-color="activeTable?.style.accentColor"
        >
          <template #row-column-tools>
            <RowColumnOperationsMenu
              :sheet="activeSheet"
              :range="activeSelectionRange"
              :edit-session-id="cellEditSession.id"
              :disabled="axisToolsDisabled"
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
              :disabled="workspaceBusy || structureProtected"
              @add="cellEditSession.finish() && addSheet()"
              @duplicate="cellEditSession.finish() && duplicateSheet($event)"
              @rename="cellEditSession.finish() && renameSheet($event)"
              @move="cellEditSession.finish() && moveSheet($event)"
              @delete="cellEditSession.finish() && deleteSheet($event)"
              @update-properties="changeSheetProperties"
              @restore="cellEditSession.finish() && restoreSheet($event)"
              @unhide-multiple="cellEditSession.finish() && unhideSelectedSheets($event)"
            />
          </template>
        </HomeFormatToolbar>
      </template>
      <template #formulas-tools>
        <FormulaToolbar
          :actions="formulaTools"
          :disabled="formulaToolsDisabled"
          :edit-session-id="cellEditSession.id"
          :recent-functions="recentFunctions"
          :name-creation-enabled="!formulaToolsDisabled"
          :calculation-settings="calculationSettings"
          :show-formulas="formulaTools.showFormulas.value"
          :has-audit-arrows="formulaTools.hasAuditArrows.value"
          :watch-window-open="formulaTools.watchWindowVisible.value"
        />
      </template>
      <template #pivot-analysis-tools>
        <PivotAnalysisToolbar
          :actions="pivotAnalysisActions"
          v-if="activePivot"
          :table="activePivot"
          :disabled="pivotDisabled"
          :fields-visible="pivotFieldsVisible"
          :active-field="pivotActiveField?.name ?? ''"
          :group-enabled="pivotGroupField !== undefined"
          :ungroup-enabled="activePivot.groups?.some((group) => group.field === pivotGroupField)"
          :slicer-disabled="!activeSheetCanEditObjects"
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
          :disabled="workspaceBusy || equationEdit.snapshot.value.composing"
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
          :actions="pictureToolbarActions"
          :restore-effects-focus-target="pictureEffectsFocusReturn"
          :can-restore="pictureOriginalResetOwner.available"
          :restore-handler="pictureOriginalResetOwner.apply"
          :restore-unavailable-reason="pictureOriginalResetOwner.reason"
          :alignment-reference="pictureAlignmentReference"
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
          :busy="workspaceOrImageBusy"
          :disabled="
            workspaceBusy ||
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
          @crop="sheetGridRef?.cropImage()"
          @restore="sheetGridRef?.restoreImage()"
          @replace="imageActions.requestReplace(selectedPicture.id)"
          @annotate="pictureDialogs.openAnnotation"
          @preview="sheetGridRef?.previewSelectedPicture()"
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
          :busy="workspaceOrImageBusy"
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
            workspaceBusy || imageBusy || !canEditPictureSelection(activeSheet, selectedPictureIds)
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
          :group-create-disabled="!activeSheetCanEditObjects"
          @compress="pictureDialogs.openCompression"
          @batch-size="pictureDialogs.openBatchSize"
          :disabled="workspaceBusy || imageBusy || !selectedPicturesEditable"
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
          :disabled="workspaceBusy || chartObjectContext.disabled"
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
          :disabled="objectEditDisabled"
          :filter-editable="(workbookRevision, tableSlicers.editable(activeSheet, selectedSlicer))"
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
          :actions="insertToolbarActions"
          :theme-colors="workbookTheme.accentColors"
          :pivot-disabled="workspaceBusy"
          :pivot-chart-disabled="workspaceBusy || (!!activePivot && !activeSheetCanEditObjects)"
          :pivot-manage-disabled="workspaceBusy || !activeSheetCanPivotTables"
          :has-pivot="!!activePivot"
          :insert-icon-handler="drawingActions.insertIcon"
          :insert-shape-handler="shapeInsertHandler"
          :insert-word-art-handler="wordArtInsertHandler"
          :insert-equation-handler="equationInsertHandler"
          :shape-owner-id="`${workbookGeneration}:${activeSheet.id}:${workbookRevision}`"
          :dashboard-disabled="workspaceBusy || structureProtected"
          :sparkline-disabled="workspaceBusy || !activeSheetCanFormatCells"
          :symbol-disabled="workspaceBusy || !activeSheetCanEditActiveCell"
          :insert-symbol-text-handler="quickSymbolInsert"
          :disabled="sheetToolsDisabled"
          :image-disabled="objectEditDisabled || imageBusy || attachmentBusy"
          :hyperlink-disabled="hyperlinkInsertDisabled"
          :header-footer-disabled="sheetToolsDisabled"
          :slicer-disabled="
            workspaceBusy ||
            !activeSheetCanEditObjects ||
            tableSlicers.availableTargets.value.length === 0
          "
          :has-table="!!activeTable"
          :edit-session-id="cellEditSession.id"
        />
      </template>
      <template #table-tools>
        <TableToolsToolbar
          :actions="tableActions"
          :insert-slicer="tableSlicers.open"
          :remove-duplicates="dataTools.openTableRemoveDuplicates"
          v-if="activeTable"
          :table="activeTable"
          :custom-styles="customTableStyles"
          :custom-pivot-styles="customPivotTableStyles"
          :disabled="sheetToolsDisabled"
          :edit-session-id="cellEditSession.id"
        />
      </template>
      <template #proofreading-tools="{ close }">
        <ProofreadingToolbar
          :busy="workspaceBusy"
          @open="wordProofreading.open"
          @close="
            wordProofreading.panel.value = undefined;
            close();
          "
        />
      </template>
      <template #review-tools="{ openProofreading }">
        <ReviewToolbar
          :actions="reviewToolbarActions"
          :proofread="openProofreading"
          :objects-read-only="!activeSheetCanEditObjects"
          :busy="workspaceBusy"
          :read-only="activeSheetProtected"
          :can-lock-cells="canLockCells"
          :locked-state="lockedState"
          :structure-protected="structureProtected"
          :has-note="hasNote"
          :has-selected-notes="hasSelectedNotes"
          :has-notes="reviewNotes.length > 0"
          :show-active-note="showActiveNote"
          :has-comment="reviewActions.hasComment.value"
          :has-comments="reviewActions.hasComments.value"
          :has-selected-comments="reviewActions.hasSelectedComments.value"
          :is-comment-resolved="reviewActions.isCommentResolved.value"
          :edit-session-id="cellEditSession.id"
        />
      </template>
      <template #page-tools>
        <PageToolbar
          :actions="pageToolbarActions"
          :setup="activePageSetup"
          :last-custom-margins="lastCustomMargins"
          :disabled="sheetToolsDisabled"
          :busy="workspaceBusy"
          :active-cell="activeAddress"
          :selection-mode="activeSelectionMode"
          :view-mode="activeViewMode"
          v-model:show-page-breaks="showPageBreaks"
          :edit-session-id="cellEditSession.id"
        >
          <template #appearance>
            <PageThemeMenu
              :theme="workbookTheme"
              :context-key="String(workbookGeneration)"
              @update:dialog-visible="themeDialogVisible = $event"
              :disabled="isPageThemeDisabled()"
              @apply="pageThemeController.apply"
            />
            <PageBackgroundMenu
              :background-conflict="
                !!pageDecoration.watermark && pageDecoration.watermark.mode !== 'independent'
              "
              :context-key="`${workbookGeneration}:${activeSheet.id}`"
              @update:conflict-visible="backgroundConflictVisible = $event"
              :has-background="!!pageDecoration.backgroundAssetId"
              :disabled="sheetToolsDisabled"
              :busy="decorationBusy"
              @select-file="decorations.setBackgroundFile"
              @remove="decorations.removeBackground"
            />
            <PageWatermarkMenu
              :watermark="pageDecoration.watermark"
              :presets="workbookWatermarkPresets"
              :image-asset-urls="imageAssetUrls"
              :disabled="sheetToolsDisabled || decorationBusy"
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
              :theme-accent-color="workbookTheme.accentColors[0]"
              :custom-styles="customTableStyles"
              :custom-pivot-styles="customPivotTableStyles"
              :selected-style-id="activeTable?.style.id"
              :selected-accent-color="activeTable?.style.accentColor"
              :has-table="!!activeTable"
              :disabled="sheetToolsDisabled"
              :edit-session-id="cellEditSession.id"
              :actions="tableActions"
            />
          </template>
        </PageToolbar>
      </template>
      <template #view-tools>
        <ViewToolbar
          :actions="viewToolbarActions"
          :view-mode="activeViewMode"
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
          :freeze-disabled="
            activeViewMode !== 'normal' || activeSheetProtected || !dataToolState.freezeEnabled
          "
          :active-cell="activeAddress"
          :freeze-panes="activeSheetFreezePanes"
          :split-active="splitActive"
        />
      </template>
      <template #data-tools>
        <DataToolbar
          :actions="dataTools"
          :error-check-options="openDuplicateErrorOptions"
          :fill="fillFromDataToolbar"
          :sort-disabled="workspaceBusy || !activeSheetCanSort"
          :filter-criteria-disabled="workspaceBusy || !activeSheetCanAutoFilter"
          :disabled="dataToolsDisabled"
          :comparison-disabled="workspaceOrImageBusy"
          :capabilities="dataToolCapabilities"
          :fill-disabled="formatPainterActive"
          :can-fill-rows="canFillRows"
          :can-fill-columns="canFillColumns"
          :filter-active="dataFilterActive"
          :edit-session-id="cellEditSession.id"
        />
      </template>
      <template #file-actions>
        <WorkbookFileActions
          :status="saveStatus"
          :error="saveError"
          :feedback="feedback"
          :can-reset="fileActions.canReset.value"
          :has-history="
            !!persistence.history &&
            saveError !== 'unsupported-picture-frame' &&
            saveError !== 'unsupported-shape-frame'
          "
          :disabled="workspaceBusy || !!xlsxConfirmation || !!csvImportPreview"
          @save="fileActions.save"
          @import-json="fileActions.importJson"
          @export-json="fileActions.exportJson"
          @reload="fileActions.requestReload"
          @reset="fileActions.requestReset"
          @history="fileActions.requestHistory"
        >
          <template #extra-menu-actions="{ close }">
            <XlsxFileActions
              :disabled="
                loading ||
                fileBusy ||
                csvBusy ||
                imageBusy ||
                !!confirmation ||
                !!xlsxConfirmation ||
                !!csvImportPreview
              "
              :busy="xlsxBusy"
              @close="close"
              @import-xlsx="xlsxActions.importXlsx"
              @export-xlsx="xlsxActions.exportXlsx"
            />
            <CsvFileActions
              :disabled="
                loading ||
                fileBusy ||
                xlsxBusy ||
                imageBusy ||
                !!confirmation ||
                !!xlsxConfirmation ||
                !!csvImportPreview
              "
              :busy="csvBusy"
              @close="close"
              @import-csv="csvActions.openImportFile"
              @export-csv="csvActions.exportCsv('csv')"
              @export-tsv="csvActions.exportCsv('tsv')"
            />
          </template>
        </WorkbookFileActions>
      </template>
    </SpreadsheetRibbon>

    <WorkspaceDataDialogsHost
      :busy="workspaceOrImageBusy"
      :locale="locale"
      :date-system="workbookDateSystem"
      :active-sheet="activeSheet"
      :active-sheet-evaluator="activeSheetEvaluator"
      :workbook-revision="workbookRevision"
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
      :pickers="dataRangePickers"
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
        canSelectAll: workbookFind.canSelectAll.value,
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
        onSelectAll: selectAllFindResults,
        onSelectAllGoTo: selectAllGoToResults,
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
        closeWatermark: () => {
          watermarkVisible = false;
        },
        closePageSetup: () => {
          pageSetupVisible = false;
        },
        onOpenPrintPageSetup: openPrintPageSetup,
        onSaveCustomWatermark: saveCustomWatermark,
        onSavePageSetup: savePageSetup,
      }"
    />
    <div class="spreadsheet-workspace__file-feedback">
      <WorkbookFileFeedback
        :confirmation="confirmation"
        :versions="fileActions.versions.value"
        :history-error="fileActions.historyError.value"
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
      <CsvImportDialog
        v-if="csvImportPreview"
        :preview="csvImportPreview"
        :busy="csvBusy"
        :structure-protected="structureProtected"
        @update-options="csvActions.updateImportOptions"
        @confirm="csvActions.confirmImport"
        @cancel="csvActions.cancelImport"
      />
      <CsvFileFeedback
        :feedback="csvFeedback"
        :busy="csvBusy"
        @dismiss="csvActions.dismissFeedback"
      />
    </div>
    <DashboardPanel
      v-if="activeSheetDashboard"
      :key="activeSheet.id"
      :sheet="activeSheet"
      :workbook="session.workbook"
      :revision="workbookRevision"
      :evaluator="activeSheetEvaluator"
      :disabled="sheetToolsDisabled"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :update="dashboards.update"
      @add="dashboards.edit($event)"
      @edit="dashboards.edit($event.kind, $event)"
      @undo="undo"
      @redo="redo"
      @xlsx="xlsxActions.exportXlsx()"
    />
    <template v-else>
      <WorkbookFormulaBar
        @clipboard-copy="clearCompetingShapeClipboard"
        v-show="showFormulaBar"
        :read-only="formulaReadOnly"
        :key="workbookGeneration"
        ref="formulaBarRef"
        :inert="formulaBarInert"
        :address="activeAddress"
        :sheet-id="activeSheet.id"
        :sheet-name="activeSheetName"
        :edit-target-sheet-name="editTargetSheet.name"
        :address-label="activeAddressLabel"
        :selection-dimension-label="selectionDimensionLabel"
        :defined-names="nameBoxDefinedNames"
        :input-value="activeCellInput"
        :spill-formula="activeSpillSourceFormula"
        :content="activeCellContentValue"
        :as-text="activeCellAsText"
        :workbook="session.workbook"
        :evaluator="activeSheetEvaluator"
        :edit-session="cellEditSession"
        :handle-reference-keydown="handleFormulaReferenceKeydown"
        :search-open="findDialogVisible"
        :previewing="formulaPreviewing"
        :preview-value="formulaPreviewValue"
        :formula-editor-disabled="formulaEditorDisabled"
        @navigate="navigateToAddress"
        @create-name="createDefinedNameFromNameBox"
        @commit-cell="commitCell"
        @traverse="onTraverseFromFormulaBar"
        @cancel-edit="onCancelFormulaEdit"
        @open-search="openFind('find')"
        @update-previewing="formulaPreviewing = $event"
        @open-formula-editor="formulaEditor.open"
        @open-insert-function="formulaInsertVisible = true"
      />
      <div
        class="spreadsheet-workspace__grid"
        :class="{ 'is-eye-comfort': eyeComfortEnabled }"
        :inert="gridInert"
      >
        <div class="spreadsheet-workspace__sheet">
          <SheetGrid
            :actions="gridActions"
            :picture-source-busy="workspaceOrImageBusy"
            :restore-picture-original="pictureOriginalResetOwner.apply"
            :can-restore-picture-original="pictureOriginalResetOwner.available"
            :picture-alignment-reference="pictureAlignmentReference"
            @picture-alignment-reference="pictureAlignmentReference = $event"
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
            v-model:zoom="zoom"
            :show-headers="showHeaders"
            :show-grid-lines="showGridLines"
            :show-axis-quick-tools="showAxisQuickTools"
            :highlight-enabled="highlightEnabled"
            :highlight-color="highlightColor"
            :grid-id="gridId"
            external-horizontal-scrollbar
            :read-only="activeSheetProtected"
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
            :display-snapshot="activeSheetDisplay"
            :context-menu-state="contextMenuState"
            :validation-info="activeValidationInfo"
            :input-error="duplicateInputError"
            :error-cells="duplicateErrorCells"
            :active-cell-error="activeCellErrorDescription"
            :error-indicator-color="duplicateCheckSettings.indicatorColor"
            :date-system="workbookDateSystem"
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
            @selected-shape-group-change="selectedShapeGroupChanged"
            @selected-shape-objects-change="selectedShapeObjectsChanged"
            @selected-drawing-change="selectedShapeChanged"
            :apply-picture-to-cell="pictureCellConversion.request"
            :can-convert-picture-to-cell="pictureCellConversion.canConvert"
            @image-feedback="showImageFeedback"
            :workbook-revision="workbookRevision"
            :structure-revision="structureRevision"
            :get-sheet-mutation-delta="getSheetMutationDelta"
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
            :apply-fill="fillActions.apply"
            :apply-fill-mode="fillActions.fillMode"
            :apply-fill-trend="fillActions.fillTrend"
            :apply-fill-flash="fillActions.flashFill"
            :cancel-fill-context="fillActions.cancelContextFill"
            @end-fill="fillActions.clear"
            @split-active-change="splitActive = $event"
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
            @view-state-change="updateActiveSheetViewState"
            @selection-dragging-change="setSelectionDragging"
            @horizontal-scroll-change="updateHorizontalScrollState"
          >
            <template #comment-overlay>
              <SheetCommentThreadPreview
                v-if="reviewActions.commentOpen.value"
                :address="reviewActions.commentTarget.value ?? activeAddress"
                :comments="reviewActions.activeComments.value"
                :persons="reviewActions.persons.value"
                :read-only="!activeSheetCanEditObjects"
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
          :busy="workspaceBusy"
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
          :watch-window="{
            visible: formulaTools.watchWindowVisible.value,
            rows: formulaTools.watchRows.value,
            selectionLabel: activeAddressLabel,
            disabled: formulaToolsDisabled,
            editSessionId: cellEditSession.id,
            onAddWatch: formulaTools.addWatch,
            onDeleteWatch: formulaTools.deleteWatch,
            onNavigateWatch: formulaTools.navigateWatch,
            onClose: () => formulaTools.toggleWatchWindow(false),
          }"
        />
      </div>
    </template>
    <WorkbookStatusBar
      :sheet-actions="sheetTabActions"
      :view-actions="workbookViewActions"
      :sheet-tabs-disabled="
        pickingTableRange ||
        (pickingChartRange && !chartSourceDialog) ||
        (pickingSparklineRange &&
          !sparklineDates.picking.value &&
          !sparklineActions.pickerOwner.value) ||
        pickingCameraRange
      "
      :view-mode="activeViewMode"
      :edit-session-id="
        cellEditSession.state.draft.startsWith('=') ? cellEditSession.id : undefined
      "
      :zoom="zoom"
      v-model:show-headers="showHeaders"
      v-model:show-grid-lines="showGridLines"
      v-model:show-axis-quick-tools="showAxisQuickTools"
      :eye-comfort-enabled="eyeComfortEnabled"
      v-model:highlight-enabled="highlightEnabled"
      v-model:highlight-color="highlightColor"
      :fullscreen="fullscreen"
      :fullscreen-available="fullscreenAvailable"
      :inert="statusBarInert"
      :sheets="sheets"
      :grouped-sheet-ids="groupedSheetIds"
      :structure-protected="structureProtected"
      :active-sheet-id="session.workbook.activeSheetId"
      :selection-summary="activeSelectionSummary"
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
      :workbook-revision="workbookRevision"
      :has-structure-password="hasWorkbookStructurePassword"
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
    :history-revision="historyRevision"
    :busy="workspaceBusy"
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
    v-if="activeRangePicker"
    :key="activeRangePicker.key"
    :reference="activeRangePicker.reference"
    :title="activeRangePicker.title"
    :hint="activeRangePicker.hint"
    :edit-session-id="activeRangePicker.editSessionId"
    @confirm="activeRangePicker.confirm"
    @cancel="activeRangePicker.cancel"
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
