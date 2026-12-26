<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { CellFillMode, CellFillPlan } from "@sheetcraft/core/cell-autofill";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import { formatCellContentForInput } from "@sheetcraft/core/input";
import type { SheetPageSetup } from "@sheetcraft/core/page-setup";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import type { PictureGroupPath } from "@sheetcraft/core/picture-group";
import type { ShapeGroupPath } from "@sheetcraft/core/shape-group";
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  getCellContent,
  getCellStyle,
  type CellAddress,
  type CellNoteBox,
  type CellRange,
  type FloatingImage,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  DEFAULT_GRID_EXTENT_POLICY,
  DEFAULT_INITIAL_GRID_EXTENT,
} from "@sheetcraft/sheet-engine/extent";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import {
  createCellSelection,
  getSelectionRange,
  getSelectionRanges,
  isMultiRangeSelection,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import type { SheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import type { CellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type { MessageKey } from "../../../shared/i18n";
import { clientPointToElementSurface } from "../../../shared/sheet-input/surface-coordinates";
import type { ChartElementSelection } from "../../charts/chart-format-selection";
import type { ChartLayoutPreview } from "../../charts/chart-layout-preview";
import type { PageLayoutRulerUnit } from "../../page-layout/page-layout-ruler";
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
import type { PictureAlignmentReference } from "../../sheet-images/usePictureTools";
import type {
  SheetDisplaySnapshot,
  SheetMutationDelta,
} from "../../sheet-rendering/canvas/sheet-display-snapshot";
import type { GridFillFeedback, GridFillRequest, GridFillResult } from "../auto-fill-contracts";
import type { SheetContextMenuState } from "../context-menu-contracts";
import type { SheetHorizontalScrollState } from "../horizontal-scroll";
import type { SheetAuditArrowInput } from "../rendering/overlay-types";
import type { SheetGridActions } from "../sheet-grid-actions";
import type { GridClipboardFeedback, GridPastePayload, GridPasteResult } from "../useGridClipboard";
import type { AxisMovePayload } from "../composables/useAxisMoveDrag";
import { useCellEditing } from "../composables/useCellEditing";
import { useDragSelection } from "../composables/useDragSelection";
import { useSheetGridAxisTools } from "../composables/useSheetGridAxisTools";
import { useSheetGridContextAdapters } from "../composables/useSheetGridContextAdapters";
import {
  useSheetGridContextMenus,
  type AxisContextMenuState,
  type CellContextMenuState,
} from "../composables/useSheetGridContextMenus";
import { useSheetGridExposedApi } from "../composables/useSheetGridExposedApi";
import { useSheetGridFillAndWheel } from "../composables/useSheetGridFillAndWheel";
import { useSheetGridKeyboardAndEditing } from "../composables/useSheetGridKeyboardAndEditing";
import { useSheetGridLayoutMetrics } from "../composables/useSheetGridLayoutMetrics";
import { useSheetGridOverlayState } from "../composables/useSheetGridOverlayState";
import { useSheetGridPermissions } from "../composables/useSheetGridPermissions";
import { useSheetGridPictureBridge } from "../composables/useSheetGridPictureBridge";
import { useSheetGridSelectionAndNavigation } from "../composables/useSheetGridSelectionAndNavigation";
import { useSheetGridSurfaceInteraction } from "../composables/useSheetGridSurfaceInteraction";
import CellEditor from "./CellEditor.vue";
import type { CellErrorDescription } from "./SheetCellErrorMenu.vue";
import SheetDataControls, { type ActiveCellValidationInfo } from "./SheetDataControls.vue";
import SheetFreezeHandles from "./SheetFreezeHandles.vue";
import SheetGridMenusAndNotices from "./SheetGridMenusAndNotices.vue";
import SheetGridObjectsOverlay from "./SheetGridObjectsOverlay.vue";
import SheetGridPageLayoutOverlay from "./SheetGridPageLayoutOverlay.vue";
import SheetSurface from "./SheetSurface.vue";

const PivotReportFilters = defineAsyncComponent(
  () => import("../../pivot-tables/components/PivotReportFilters.vue"),
);
const PivotEmptyReports = defineAsyncComponent(
  () => import("../../pivot-tables/components/PivotEmptyReports.vue"),
);
const SheetSplitHandles = defineAsyncComponent(() => import("./SheetSplitHandles.vue"));

const props = withDefaults(
  defineProps<{
    actions: SheetGridActions;
    contextMenuState?: SheetContextMenuState;
    sheet: Sheet;
    workbook?: Workbook;
    /** Workbook-level effects for drawable sheet objects. */
    theme?: WorkbookTheme;
    evaluator?: SheetEvaluator;
    displaySnapshot?: SheetDisplaySnapshot;
    workbookRevision?: number;
    structureRevision?: number;
    getSheetMutationDelta?: (
      sheetId: string,
      fromRevision: number,
      toRevision: number,
    ) => SheetMutationDelta | undefined;
    applyPaste?: (payload: GridPastePayload) => GridPasteResult;
    applyAxisMove?: (payload: AxisMovePayload) => boolean;
    applyFloatingImageMove?: (images: readonly FloatingImage[]) => boolean;
    applyPictureCollectionChange?: (images: readonly FloatingImage[]) => boolean;
    pictureOwnerGeneration?: number;
    canConvertPictureToCell?: (id: string, path?: PictureGroupPath) => boolean;
    applyPictureToCell?: (id: string, path?: PictureGroupPath) => boolean;
    applyOwnedPictureDelete?: (paths: readonly PictureGroupPath[], owner: Sheet) => boolean;
    applyPictureUngroup?: (ids: readonly string[], owner: Sheet) => boolean;
    applyFill?: (request: GridFillRequest) => GridFillResult;
    applyFillMode?: (plan: CellFillPlan, mode: CellFillMode) => GridFillResult;
    applyFillTrend?: (plan: CellFillPlan, trend: "linear" | "growth") => GridFillResult;
    applyFillFlash?: (plan: CellFillPlan) => GridFillResult;
    cancelFillContext?: () => void;
    initialRowCount?: number;
    initialColumnCount?: number;
    rowExpansionStep?: number;
    columnExpansionStep?: number;
    rowExpansionTail?: number;
    columnExpansionTail?: number;
    viewState?: SheetGridViewState;
    formatPainterActive?: boolean;
    referenceEditor?: FormulaReferenceEditor | null;
    editSession?: CellEditSession;
    imageAssetUrls?: ReadonlyMap<string, string>;
    imagePreviewOnDoubleClick?: boolean;
    pictureAlignmentReference?: PictureAlignmentReference;
    pictureSourceBusy?: boolean;
    restorePictureOriginal?: () => boolean;
    canRestorePictureOriginal?: boolean;
    loadingImageAssetIds?: ReadonlySet<string>;
    missingImageAssetIds?: ReadonlySet<string>;
    readOnly?: boolean;
    shapeCreationRequest?: ShapeCreationRequest;
    applyDrawingUpdate?: (drawing: SheetDrawing, expected: SheetDrawing) => boolean;
    applyDrawingCollection?: (
      drawings: readonly SheetDrawing[],
      expected: readonly SheetDrawing[],
      metrics?: PictureSheetMetrics,
      guard?: () => boolean,
    ) => boolean;
    shapeCreationCommit?: (request: ShapeCreationRequest, drawing: ShapeCreationDraft) => boolean;
    shapeCreationCancel?: (request: ShapeCreationRequest) => void;
    copyShapeObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
    cutShapeObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
    pasteShapeObjects?: () => boolean;
    canPasteShapeObjects?: boolean;
    captureClipboardCopy?: () => () => void;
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
    gridId?: string;
    externalHorizontalScrollbar?: boolean;
    zoom?: number;
    highlightEnabled?: boolean;
    highlightColor?: string;
    showHeaders?: boolean;
    showGridLines?: boolean;
    showAxisQuickTools?: boolean;
    viewMode?: SheetViewMode;
    pageSetup?: SheetPageSetup;
    showPageRulers?: boolean;
    showPageMargins?: boolean;
    showPageBreaks?: boolean;
    showPageWhiteSpace?: boolean;
    pageRulerUnit?: PageLayoutRulerUnit;
    fileName?: string;
    dateSystem?: ExcelDateSystem;
    calendarDateEditing?: boolean;
    /** Resolved for the active cell by the Web data-tools adapter. */
    validationInfo?: ActiveCellValidationInfo;
    errorCells?: Pick<ReadonlySet<string>, "has">;
    activeCellError?: CellErrorDescription;
    inputError?: { address: CellAddress; title: string; message: string };
    errorIndicatorColor?: string | null;
    noteDraft?: {
      address: CellAddress;
      text: string;
      author: string;
      box?: CellNoteBox;
    };
    noteError?: string;
    /** Whether selecting a noted cell shows its classic note preview. */
    showActiveNote?: boolean;
    showAllNotes?: boolean;
    hiddenNoteKeys?: readonly string[];
    /** Suppresses the selected-cell note preview while a workspace interaction owns focus. */
    notePreviewDisabled?: boolean;
    definedNames?: readonly string[];
    tableNames?: readonly string[];
    showFormulas?: boolean;
    auditArrows?: readonly SheetAuditArrowInput[];
    onToggleShowFormulas?: () => void;
    commentAnchorAddress?: CellAddress;
  }>(),
  {
    initialRowCount: DEFAULT_INITIAL_GRID_EXTENT.rowCount,
    initialColumnCount: DEFAULT_INITIAL_GRID_EXTENT.columnCount,
    rowExpansionStep: DEFAULT_GRID_EXTENT_POLICY.growth.rowCount,
    columnExpansionStep: DEFAULT_GRID_EXTENT_POLICY.growth.columnCount,
    rowExpansionTail: DEFAULT_GRID_EXTENT_POLICY.tail.rowCount,
    columnExpansionTail: DEFAULT_GRID_EXTENT_POLICY.tail.columnCount,
    readOnly: false,
    externalHorizontalScrollbar: false,
    zoom: 100,
    highlightEnabled: false,
    highlightColor: "#22a06b",
    showHeaders: true,
    showGridLines: true,
    showAxisQuickTools: false,
    viewMode: "normal",
    showPageRulers: true,
    showPageMargins: false,
    showPageBreaks: false,
    showPageWhiteSpace: true,
    pageRulerUnit: "cm",
    dateSystem: "1900",
    showActiveNote: true,
    showAllNotes: false,
    hiddenNoteKeys: () => [],
    notePreviewDisabled: false,
  },
);

// Keep chart data dependencies stable across selection/focus renders. The resolver
// still reads the current workbook so replacement and sheet edits cannot go stale.
function resolveChartSheet(sheetId: string): Sheet | undefined {
  return props.workbook?.sheets.get(sheetId);
}

const emit = defineEmits<{
  selectedShapeGroupChange: [rootId: string | null, path: ShapeGroupPath | null];
  selectedDrawingChange: [id: string | null];
  selectedShapeObjectsChange: [paths: readonly ShapeGroupPath[], owner: Sheet];
  pageSetupChange: [setup: SheetPageSetup];
  "update:showPageWhiteSpace": [value: boolean];
  selectedFloatingImageChange: [id: string | null, ids: string[]];
  selectedOwnedPicturePathChange: [path: PictureGroupPath | null, owner: Sheet];
  convertFloatingImageToCell: [id: string];
  imageFeedback: [key: MessageKey];
  pictureAlignmentReference: [reference: PictureAlignmentReference];
  clipboardFeedback: [feedback: GridClipboardFeedback];
  clipboardCopy: [];
  fillSelectionRange: [payload: { range: CellRange; input: string; asText?: boolean }];
  pasteValues: [];
  viewStateChange: [viewState: SheetGridViewState];
  selectionDraggingChange: [dragging: boolean];
  fillFeedback: [feedback: GridFillFeedback];
  endFill: [];
  splitActiveChange: [active: boolean];
  horizontalScrollChange: [state: SheetHorizontalScrollState];
  "update:zoom": [zoom: number];
  newComment: [address: CellAddress];
  replyComment: [address: CellAddress];
  toggleCommentResolved: [address: CellAddress];
  deleteComment: [address: CellAddress];
}>();

const rootRef = ref<HTMLElement | null>(null);
const surfaceRef = ref<InstanceType<typeof SheetSurface>>();
const objectsOverlayRef = ref<InstanceType<typeof SheetGridObjectsOverlay>>();
const dataControlsRef = ref<InstanceType<typeof SheetDataControls>>();
const menusAndNoticesRef = ref<InstanceType<typeof SheetGridMenusAndNotices>>();
const notePreviewRefs = computed({
  get: () => menusAndNoticesRef.value?.notePreviewRefs ?? [],
  set: () => undefined,
});

const selectedImageId = ref<string | null>(null);
const selectedImageIds = ref<string[]>([]);
const selectedOwnedPicturePath = shallowRef<PictureGroupPath | null>(null);
const selectedShapeDrawingId = ref<string | null>(null);
const selection = shallowRef<CellSelection>(createCellSelection({ row: 0, column: 0 }));
const activeCell = computed(() => selection.value.active);
const axisContextMenu = ref<AxisContextMenuState>();
const cellContextMenu = ref<CellContextMenuState>();
const selectionDragging = ref(false);
const formulaReferenceRange = ref<CellRange>();
let formulaReferenceDragEditor: FormulaReferenceEditor | undefined;

const layoutMetrics = useSheetGridLayoutMetrics({
  props,
  rootRef,
  getSelection: () => selection.value,
  getActiveCell: () => activeCell.value,
  getIsEditing: () => editing.isEditing.value,
  getReferenceEditor: () => adapters.getReferenceEditor(),
  onBeforeDimensionResizeStart: () => stopDragSelection(),
  onScrollStart: () => {
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
    axisTools.clearQuickInsertHover();
  },
  onBeforePageDragStart: () => {
    stopDragSelection();
    selectionNav.stopFormulaReferenceDrag();
    axisTools.stopAxisMoveDrag();
  },
  onViewStateChange: (viewState) => emit("viewStateChange", viewState),
  onPageSetupChange: (setup) => emit("pageSetupChange", setup),
  onSplitActiveChange: (active) => emit("splitActiveChange", active),
});

const {
  locale,
  t,
  environment,
  sheetEvaluator,
  display,
  contentExtent,
  quickToolsGutter,
  rowOutlineGutter,
  columnOutlineHeaderHeight,
  outlineHiddenColumnSet,
  pageSetup,
  pageUiScale,
  scale,
  rulerInset,
  rowHeaderWidth,
  headerSize,
  effectiveFreeze,
  dimensionResize,
  requestDimensionResize,
  startDimensionResize,
  stopDimensionResize,
  baseGeometry,
  baseRows,
  pagination,
  pageProjection,
  geometry,
  getCellAtClientPoint,
  gridCanvasStyle,
  renderExtent,
  horizontalScrollState,
  ensureGridExtentContains,
  ensureGridExtentCoversViewport,
  ensureSelectionVisible,
  emitViewState,
  layout,
  observeViewport,
  onScroll,
  onWheel,
  rowVisibility,
  navigationRows,
  navigationColumns,
  scrollPosition,
  scrollerRef,
  stopObservingViewport,
  stopGeometryWatching,
  updateViewportSize,
  viewportSize,
  splitDragging,
  splitPanes,
  renderFrame,
  pageBreakGuides,
  pageView,
  pageBreakDrag,
  pageMarginDrag,
  resetAutoRowHeights,
  effectiveRowHeights,
} = layoutMetrics;

const selectedRange = computed(() =>
  getSelectionRange(selection.value, {
    rowCount: renderExtent.value.rowCount,
    columnCount: renderExtent.value.columnCount,
  }),
);
const selectedRanges = computed(() =>
  getSelectionRanges(selection.value, {
    rowCount: renderExtent.value.rowCount,
    columnCount: renderExtent.value.columnCount,
  }),
);
const isMultiRange = computed(() => isMultiRangeSelection(selection.value));

const {
  objectsReadOnly,
  pictureLayerReadOnly,
  pictureRootAvailable,
  pictureSelectionReadOnly,
  filterReadOnly,
  cellReadOnly,
  selectionReadOnly,
  axisOperationReadOnly,
  dimensionReadOnly,
} = useSheetGridPermissions({
  getSheet: () => props.sheet,
  getReadOnly: () => Boolean(props.readOnly),
  getWorkbookRevision: () => props.workbookRevision,
  activeCell,
  selectedRange,
  selection,
  selectedRanges,
  selectedImageIds,
});

const editing = useCellEditing({
  session: props.editSession,
  getSheetId: () => props.sheet.id,
  getActiveCell: () => activeCell.value,
  getInputValue: () => {
    const address = activeCell.value;
    const format = getCellStyle(props.sheet, address)?.numberFormat;
    return formatCellContentForInput(getCellContent(props.sheet, address), {
      calendarDateSystem: props.calendarDateEditing && format ? props.dateSystem : undefined,
      numberFormat: format,
    });
  },
  getContent: () => getCellContent(props.sheet, activeCell.value),
  getAsText: () =>
    isTextCellNumberFormat(getCellStyle(props.sheet, activeCell.value)?.numberFormat),
  onClearClipboard: () => fillAndWheel.clearPendingClipboard(),
  onCommit: (payload) => {
    if (payload.fillSelection)
      emit("fillSelectionRange", {
        range: selectedRange.value,
        input: payload.input,
        asText: editing.editSession.state.asText,
      });
    else props.actions.cells.commitCell(payload);
  },
  onSelectionChange: (nextSelection, restoreFocus) =>
    selectionNav.setSelection(nextSelection, undefined, restoreFocus),
});
const {
  cancelEdit: cancelCellEdit,
  editSession,
  editingValue,
  editorRef,
  focusEditor,
  isComposing,
  isEditing,
  onCompositionEnd,
  onCompositionStart,
  onInput: onEditorInput,
} = editing;

const { start: startDragSelection, stop: stopDragSelection } = useDragSelection({
  getScale: () => scale.value,
  getFrozenOffset: () => ({ x: layout.value.frozenSize.width, y: layout.value.frozenSize.height }),
  getCellAtClientPoint,
  getScroller: () => scrollerRef.value,
  getViewportSize: () => viewportSize,
  onDraggingChange: (dragging) => {
    selectionDragging.value = dragging;
    emit("selectionDraggingChange", dragging);
  },
  onComplete: () => {
    if (props.formatPainterActive && !props.readOnly) {
      props.actions.cells.formatPainterTarget(getSelectionRange(selection.value));
      return;
    }
    focusEditor();
  },
  onEnsureGridExtentContains: ensureGridExtentContains,
  onEnsureGridExtentCoversViewport: ensureGridExtentCoversViewport,
  onScrollPositionChange: (position) => {
    scrollPosition.x = position.x;
    scrollPosition.y = position.y;
  },
  onSelectionChange: (nextSelection, visibleAddress) =>
    selectionNav.setSelection(nextSelection, visibleAddress, false),
});

const { start: startFormulaReferenceDrag, stop: stopFormulaReferenceDragInternal } =
  useDragSelection({
    getScale: () => scale.value,
    getCellAtClientPoint,
    getScroller: () => scrollerRef.value,
    getViewportSize: () => viewportSize,
    onComplete: () => {
      const editor = formulaReferenceDragEditor;
      const range = formulaReferenceRange.value;
      formulaReferenceDragEditor = undefined;
      if (editor?.canPickReference() && range) {
        editor.pickReference(range, "end");
      }
    },
    onEnsureGridExtentContains: ensureGridExtentContains,
    onEnsureGridExtentCoversViewport: ensureGridExtentCoversViewport,
    onScrollPositionChange: (position) => {
      scrollPosition.x = position.x;
      scrollPosition.y = position.y;
    },
    onSelectionChange: (nextSelection) => {
      const editor = formulaReferenceDragEditor;
      if (!editor?.canPickReference()) {
        selectionNav.stopFormulaReferenceDrag();
        return;
      }
      const range = getSelectionRange(nextSelection);
      formulaReferenceRange.value = range;
      editor.pickReference(range, "update");
    },
  });

const adapters = useSheetGridContextAdapters({
  props,
  locale,
  t,
  activeCell,
  selectedRanges,
  layout,
  geometry,
  renderFrame,
  scale,
  viewportSize,
  sheetEvaluator,
  display,
  editorRef,
  isEditing,
  editingValue,
  pictureLayerReadOnly,
  cellContextMenu,
  closeCellContextMenu: (restoreFocus) => contextMenus.closeCellContextMenu(restoreFocus),
  onCommentAction: (action, target) => {
    if (action === "new") emit("newComment", target);
    else if (action === "reply") emit("replyComment", target);
    else if (action === "resolve") emit("toggleCommentResolved", target);
    else emit("deleteComment", target);
  },
});

let isAxisFreezeDragging = () => false;
let isAxisMoveDragging = () => false;

const fillAndWheel = useSheetGridFillAndWheel({
  props,
  selection,
  selectedRange,
  isMultiRange,
  selectedImageId,
  selectedImageIds,
  layout,
  headerSize,
  rootRef,
  scrollerRef,
  viewportSize,
  scrollPosition,
  scale,
  contentExtent,
  sheetEvaluator,
  getHiddenRowIntervals: () => layoutMetrics.outlineHiddenRows.value,
  getPictureFrameContext: () => pictureBridge.pictureFrameContext.value,
  getCellAtClientPoint,
  getIsEditing: () => isEditing.value,
  getIsComposing: () => isComposing.value,
  getCanFill: () =>
    !props.shapeCreationRequest &&
    !selectionReadOnly.value &&
    !isEditing.value &&
    !isComposing.value &&
    !props.formatPainterActive &&
    !adapters.getReferenceEditor() &&
    !dimensionResize.value &&
    !isAxisFreezeDragging() &&
    !splitDragging.value &&
    !isAxisMoveDragging(),
  isSplitActive: () => splitPanes.splitActive.value,
  scrollSplitPaneByPoint: splitPanes.scrollSplitPaneByPoint,
  onWheel,
  ensureGridExtentContains,
  ensureGridExtentCoversViewport,
  setSelection: (nextSelection, visibleAddress) =>
    selectionNav.setSelection(nextSelection, visibleAddress),
  emitViewState,
  focusEditor,
  onBeforeFillStart: () => {
    stopDragSelection();
    selectionNav.stopFormulaReferenceDrag();
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  onClipboardFeedback: (message) => emit("clipboardFeedback", message),
  onClipboardCopy: () => emit("clipboardCopy"),
  onImageFeedback: (key) => emit("imageFeedback", key),
  onFillFeedback: (feedback) => emit("fillFeedback", feedback),
  onEndFill: () => emit("endFill"),
});
const { copySelection, browserClipboard } = fillAndWheel;
void copySelection;
void browserClipboard;

const pictureBridge = useSheetGridPictureBridge({
  props,
  rootRef,
  objectsOverlayRef,
  invalidateSurface: () => surfaceRef.value?.invalidate(),
  t,
  environment,
  selectedImageId,
  selectedImageIds,
  selectedOwnedPicturePath,
  selectedShapeDrawingId,
  pictureSelectionReadOnly,
  pictureLayerReadOnly,
  layout,
  baseGeometry,
  baseRows,
  effectiveRowHeights,
  scale,
  headerSize,
  getActiveCell: () => activeCell.value,
  setActiveCell: (address) => selectionNav.setActiveCell(address),
  isEditing: () => isEditing.value,
  isComposing: () => isComposing.value,
  getEditingValue: () => editingValue.value,
  finishEdit: (destination, restoreFocus) => selectionNav.finishEdit(destination, restoreFocus),
  flushPendingEdit: () => exposed.flushPendingEdit(),
  focusEditor,
  focusTextareaElement: () => editorRef.value?.focus(),
  onEditorInput,
  stopDragSelection,
  clearContextMenus: () => {
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  browserClipboard: fillAndWheel.browserClipboard,
  floatingClipboard: fillAndWheel.floatingClipboard,
  ownedClipboard: fillAndWheel.ownedClipboard,
  clearPendingClipboard: fillAndWheel.clearPendingClipboard,
  pasteSelection: fillAndWheel.pasteSelection,
  pasteCapturedText: fillAndWheel.pasteCapturedText,
  onSelectedOwnedPicturePathChange: (path, owner) =>
    emit("selectedOwnedPicturePathChange", path, owner),
  onSelectedFloatingImageChange: (id, ids) => emit("selectedFloatingImageChange", id, ids),
  onSelectedDrawingChange: (id) => emit("selectedDrawingChange", id),
  onConvertFloatingImageToCell: (id) => emit("convertFloatingImageToCell", id),
  onImageFeedback: (key) => emit("imageFeedback", key),
  onClipboardFeedback: (message) => emit("clipboardFeedback", message),
});

const selectionNav = useSheetGridSelectionAndNavigation({
  getSheet: () => props.sheet,
  getWorkbookRevision: () => props.workbookRevision,
  isFormatPainterActive: () => Boolean(props.formatPainterActive),
  selection,
  activeCell,
  layout,
  geometry,
  navigationRows,
  navigationColumns,
  outlineHiddenColumnSet,
  selectedImageId,
  clearContextMenus: () => {
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  getReferenceEditor: adapters.getReferenceEditor,
  editSession,
  formulaReferenceRange,
  setFormulaReferenceDragEditor: (editor) => {
    formulaReferenceDragEditor = editor;
  },
  isEditing,
  isComposing,
  hasActiveDimensionResize: () => Boolean(dimensionResize.value),
  hasPendingClipboardRange: () => Boolean(fillAndWheel.clipboardRange.value),
  hasActiveTransparentColor: () => Boolean(pictureBridge.pictureTransparentColor.session.value),
  cancelTransparentColor: () => pictureBridge.pictureTransparentColor.cancel(),
  hasActivePictureCrop: () => pictureBridge.pictureCrop.active.value,
  onPictureCropKeydown: pictureBridge.onPictureCropKeydown,
  dimensionReadOnly,
  ensureGridExtentContains,
  ensureSelectionVisible,
  emitViewState,
  focusEditor,
  finishCellEdit: editing.finishEdit,
  cancelCellEdit,
  onCellEditorBlur: editing.onBlur,
  deferSelectionWhileComposing: editing.deferSelectionWhileComposing,
  stopDragSelection,
  startDragSelection,
  stopFormulaReferenceDragInternal,
  startFormulaReferenceDrag,
  requestDimensionResize,
  startDimensionResize,
  stopDimensionResize,
  clearPendingClipboard: fillAndWheel.clearPendingClipboard,
  handleHistoryShortcut: (event) => keyboardAndEditing.handleHistoryShortcut(event),
  onCancelFormatPainter: props.actions.cells.cancelFormatPainter,
});

const contextMenus = useSheetGridContextMenus({
  axisContextMenu,
  cellContextMenu,
  getSheet: () => props.sheet,
  isReadOnly: () => Boolean(props.readOnly),
  selection,
  selectedRange,
  activeCell,
  activeCellRect: adapters.activeCellRect,
  layout,
  scale,
  rootRef,
  scrollerRef,
  isEditing,
  isComposing,
  selectionReadOnly,
  objectsReadOnly,
  pictureLayerReadOnly,
  dimensionReadOnly,
  axisOperationReadOnly,
  selectAxis: selectionNav.selectAxis,
  setActiveCell: selectionNav.setActiveCell,
  focusEditor,
  clearPendingClipboard: fillAndWheel.clearPendingClipboard,
  clearFloatingClipboard: () => fillAndWheel.floatingClipboard.clear(),
  cutSelection: fillAndWheel.cutSelection,
  copySelection: fillAndWheel.copySelection,
  pasteSelection: fillAndWheel.pasteSelection,
  pasteValuesSelection: fillAndWheel.pasteValuesSelection,
  pasteFormatsSelection: fillAndWheel.pasteFormatsSelection,
  openPasteSpecial: () => {
    fillAndWheel.requestPasteSpecialDialog();
  },
  openImagePreview: pictureBridge.openImagePreview,
  onInsertAxis: props.actions.cells.insertAxis,
  onDeleteAxis: props.actions.cells.deleteAxis,
  onResizeDimension: props.actions.cells.resizeDimension,
  onClearCells: props.actions.cells.clearCells,
  onClearSelections: props.actions.cells.clearSelections,
  onContextAction: props.actions.cells.contextAction,
  onConvertCellImageToFloating: props.actions.pictures.convertCellImageToFloating,
  onOpenHyperlink: props.actions.links.openHyperlink,
  onEditHyperlink: props.actions.links.editHyperlink,
  onRemoveHyperlink: props.actions.links.removeHyperlink,
  onEditNote: props.actions.notes.edit,
  onDeleteNote: props.actions.notes.remove,
  onGroupPivotField: props.actions.pivots.groupPivotField,
  onUngroupPivotField: props.actions.pivots.ungroupPivotField,
  onShowPivotDetails: props.actions.pivots.showPivotDetails,
});

const axisTools = useSheetGridAxisTools({
  props,
  rootRef,
  scrollerRef,
  isMultiRange,
  locale,
  t,
  selection,
  selectedRange,
  selectedImageId,
  selectionReadOnly,
  dimensionReadOnly,
  layout,
  renderFrame,
  headerSize,
  contentExtent,
  scrollPosition,
  dimensionResize,
  splitDragging,
  isEditing,
  isComposing,
  getReferenceEditor: adapters.getReferenceEditor,
  getFillHandlePoint: () => fillAndWheel.fillHandlePoint.value ?? undefined,
  getCellAtClientPoint,
  sheetEvaluator,
  display,
  isAxisIndexSelected: contextMenus.isAxisIndexSelected,
  requestAxisInsertion: contextMenus.requestAxisInsertion,
  selectAxis: selectionNav.selectAxis,
  setSelection: (nextSelection, visibleAddress) =>
    selectionNav.setSelection(nextSelection, visibleAddress),
  emitViewState,
  focusEditor,
  clearPendingClipboard: fillAndWheel.clearPendingClipboard,
  onBeforeDragStart: () => {
    stopDragSelection();
    selectionNav.stopFormulaReferenceDrag();
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
});
isAxisFreezeDragging = () => axisTools.freezeDragging.value;
isAxisMoveDragging = () => Boolean(axisTools.axisMoveDrag.value);

const {
  headerState,
  headerInput,
  headerLabel,
  headerPaintState,
  freezePreview,
  freezeHandleState,
  overlayState,
  resizeTooltip,
} = useSheetGridOverlayState({
  getSheet: () => props.sheet,
  t,
  selection,
  selectedRange,
  selectedRanges,
  activeCell,
  layout,
  geometry,
  renderExtent,
  renderFrame,
  effectiveFreeze,
  scale,
  rootRef,
  headerQuickToolsEnabled: axisTools.headerQuickToolsEnabled,
  quickToolsAvailable: axisTools.quickToolsAvailable,
  quickToolsGutter,
  rowOutlineGutter,
  columnOutlineHeaderHeight,
  showHeaders: () => props.showHeaders,
  highlightEnabled: () => props.highlightEnabled,
  highlightColor: () => props.highlightColor,
  isEditing,
  isComposing,
  getReferenceEditor: adapters.getReferenceEditor,
  isFormatPainterActive: () => Boolean(props.formatPainterActive),
  onFormatPainterTarget: props.actions.cells.formatPainterTarget,
  activeCellOutlineRects: adapters.activeCellOutlineRects,
  selectedRangeRects: adapters.selectedRangeRects,
  formulaReferenceGroups: adapters.formulaReferenceGroups,
  clipboardRangeRects: fillAndWheel.clipboardRangeRects,
  clipboardMode: fillAndWheel.clipboardMode,
  fillPreviewRects: fillAndWheel.fillPreviewRects,
  selectionBorderPreviewRange: axisTools.selectionBorderDrag.previewRange,
  axisOperationPreview: axisTools.axisOperationPreview,
  auditArrows: computed(() => props.auditArrows ?? []),
  getSpillRegion: (address) => props.evaluator?.getSpillRegion?.(address),
  axisMoveDrag: axisTools.axisMoveDrag,
  dimensionResize,
  onRowHeaderSelect: (payload) => selectionNav.onRowHeaderSelect(payload),
  onColumnHeaderSelect: (payload) => selectionNav.onColumnHeaderSelect(payload),
  onCornerClick: () => axisTools.onCornerClick(),
  onDimensionResizeStart: (axis, payload) => selectionNav.onDimensionResizeStart(axis, payload),
  onDimensionResizeRequest: (axis, payload) => selectionNav.onDimensionResizeRequest(axis, payload),
  onAutoFitAxis: axisTools.onAutoFitAxis,
  onQuickInsert: (axis, payload) => axisTools.onQuickInsert(axis, payload),
  onQuickInsertHover: (axis, payload) => axisTools.onQuickInsertHover(axis, payload),
  onAxisDragStart: (axis, payload) => axisTools.onAxisDragStart(axis, payload),
  openAxisContextMenu: (axis, index, clientX, clientY, trigger) =>
    contextMenus.openAxisContextMenu(axis, index, clientX, clientY, trigger),
  getSurfacePoint: (event) => surfacePoint(event),
});

const {
  hoveredHyperlink,
  surfaceCursor,
  surfacePoint,
  imagePoint,
  cancelNotePreviewLeave,
  scheduleNotePreviewLeave,
  clearHyperlinkPointerGesture,
  onSurfacePointerDown,
  onSurfacePointerMove,
  onSurfacePointerLeave,
  onSurfaceContextMenu,
  onSurfaceDoubleClick,
  onSurfaceKeydown,
  visibleNotes,
  onDocumentPointerDown,
} = useSheetGridSurfaceInteraction({
  getSheet: () => props.sheet,
  getWorkbookRevision: () => props.workbookRevision,
  rootRef,
  scale,
  rulerInset,
  renderFrame,
  layout,
  effectiveFreeze,
  activeCell,
  headerState,
  headerInput,
  getPageMarginDragCursor: () => pageMarginDrag.cursor.value,
  getPageBreakDragCursor: () => pageBreakDrag.cursor.value,
  startPageBreakDrag: (event) => pageBreakDrag.start(event),
  hoverPageBreakDrag: (event) => pageBreakDrag.hover(event),
  clearPageBreakDragHover: () => pageBreakDrag.clearHover(),
  getDimensionResizeAxis: () => dimensionResize.value?.axis,
  isAxisMoveDragActive: () => Boolean(axisTools.axisMoveDrag.value?.active),
  getSelectionBorderCursor: () => axisTools.selectionBorderDrag.cursor.value,
  hoverSelectionBorder: (point) => axisTools.selectionBorderDrag.hoverBorder(point),
  clearSelectionBorderHover: () => axisTools.selectionBorderDrag.clearHover(),
  startSelectionBorderDrag: (point, event) =>
    axisTools.selectionBorderDrag.onPointerDown(point, event),
  getOwnedImageLayer: () => pictureBridge.ownedImageLayerRef.value,
  getImageLayer: () => pictureBridge.imageLayerRef.value,
  isFormatPainterActive: () => Boolean(props.formatPainterActive),
  getReferenceEditor: adapters.getReferenceEditor,
  hasActiveShapeTextEdit: () =>
    Boolean(props.shapeTextEditSnapshot && props.shapeTextEditCallbacks?.isActive()),
  commitShapeTextEdit: () => props.shapeTextEditCallbacks?.commit() ?? true,
  flushPendingEquationEdit: () => exposed.flushPendingEquationEdit(),
  onCellMouseDown: (address, event) => {
    if (splitPanes.splitActive.value && scrollerRef.value) {
      const point = clientPointToElementSurface(
        { x: event.clientX, y: event.clientY },
        scrollerRef.value,
        scale.value,
      );
      splitPanes.focusPaneAtPoint({
        x: Math.min(Math.max(point.x, 0), Math.max(0, viewportSize.width - 1)),
        y: Math.min(Math.max(point.y, 0), Math.max(0, viewportSize.height - 1)),
      });
    }
    selectionNav.onCellMouseDown(address, event);
  },
  onCellDoubleClick: (address, event) => keyboardAndEditing.onCellDoubleClick(address, event),
  openCellContextMenu: (address, event) => contextMenus.openCellContextMenu(address, event),
  onEditorKeydown: (event) => keyboardAndEditing.onEditorKeydown(event),
  onOpenHyperlink: props.actions.links.openHyperlink,
  isNotePreviewDisabled: () => Boolean(props.notePreviewDisabled),
  getShowActiveNote: () => Boolean(props.showActiveNote),
  getShowAllNotes: () => Boolean(props.showAllNotes),
  getHiddenNoteKeys: () => props.hiddenNoteKeys,
  getNoteDraft: () => props.noteDraft,
  isEditing: () => isEditing.value,
  isSelectionDragging: () => selectionDragging.value,
  isFreezeDragging: () => axisTools.freezeDragging.value,
  hasContextMenuOpen: () => Boolean(cellContextMenu.value || axisContextMenu.value),
  isTransparentColorActive: () => Boolean(pictureBridge.pictureTransparentColor.session.value),
  cancelTransparentColor: () => pictureBridge.pictureTransparentColor.cancel(),
  isPictureCropActive: () => pictureBridge.pictureCrop.active.value,
  finishPictureCrop: () => pictureBridge.finishPictureCrop(),
  notePreviewRefs,
});

const keyboardAndEditing = useSheetGridKeyboardAndEditing({
  props,
  rootRef,
  dataControlsRef,
  selection,
  activeCell,
  selectedRange,
  selectedRanges,
  selectedImageId,
  selectedImageIds,
  layout,
  renderFrame,
  rowHeaderWidth,
  scale,
  sheetEvaluator,
  navigationRows,
  navigationColumns,
  cellReadOnly,
  selectionReadOnly,
  dimensionResize,
  freezeDragging: axisTools.freezeDragging,
  axisMoveDrag: axisTools.axisMoveDrag,
  isEditing,
  isComposing,
  editEntryMode: editing.editEntryMode,
  setEditEntryMode: editing.setEditEntryMode,
  editingValue,
  editorRef,
  editSession,
  beginEdit: editing.beginEdit,
  getReferenceEditor: adapters.getReferenceEditor,
  isPictureCropActive: () => pictureBridge.pictureCrop.active.value,
  getPictureSelectionFocusTarget: (ids, owner) =>
    exposed.getPictureSelectionFocusTarget(ids, owner),
  openImagePreview: pictureBridge.openImagePreview,
  selectionNav,
  openActiveCellContextMenu: contextMenus.openActiveCellContextMenu,
  openAxisContextMenu: contextMenus.openAxisContextMenu,
  fillSelection: fillAndWheel.fillSelection,
  clearPendingClipboard: fillAndWheel.clearPendingClipboard,
  hasPendingClipboardRange: () => Boolean(fillAndWheel.clipboardRange.value),
  pasteSelection: fillAndWheel.pasteSelection,
  pasteValuesSelection: fillAndWheel.pasteValuesSelection,
  requestPasteSpecialDialog: fillAndWheel.requestPasteSpecialDialog,
  onPasteValues: () => emit("pasteValues"),
});

const exposed = useSheetGridExposedApi({
  props,
  rootRef,
  selection,
  selectedRange,
  activeCell,
  selectedImageId,
  selectedImageIds,
  selectedOwnedPicturePath,
  selectedShapeDrawingId,
  axisContextMenu,
  cellContextMenu,
  isEditing,
  isComposing,
  pictureSelectionReadOnly,
  focusEditor,
  stopDragSelection,
  stopFormulaReferenceDrag: selectionNav.stopFormulaReferenceDrag,
  stopAxisMoveDrag: axisTools.stopAxisMoveDrag,
  layoutMetrics,
  pictureBridge,
  fillAndWheel,
  selectionNav,
  onSurfacePointerDown,
  onUpdateZoom: (nextZoom) => emit("update:zoom", nextZoom),
  onToggleWhiteSpace: (value) => emit("update:showPageWhiteSpace", value),
  onClipboardCopy: () => emit("clipboardCopy"),
  onImageFeedback: (key) => emit("imageFeedback", key),
  onPictureAlignmentReference: (reference) => emit("pictureAlignmentReference", reference),
  onSelectedShapeGroupChange: (id, path) => emit("selectedShapeGroupChange", id, path),
  onSelectedShapeObjectsChange: (paths, owner) => emit("selectedShapeObjectsChange", paths, owner),
});

watch(
  () => props.sheet.id,
  () => {
    resetAutoRowHeights();
    exposed.restoreViewState(props.viewState);
    if (!(editSession.state.active && editSession.state.surface === "formula-bar")) {
      focusEditor();
    }
  },
);

watch(
  () => props.readOnly,
  (readOnly) => {
    if (!readOnly) return;
    stopDimensionResize();
    cancelCellEdit(false);
    fillAndWheel.clearPendingClipboard();
  },
);

watch(
  scale,
  () => {
    stopDragSelection();
    selectionNav.stopFormulaReferenceDrag();
    stopDimensionResize();
    axisTools.stopAxisMoveDrag();
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
    updateViewportSize();
    ensureSelectionVisible(activeCell.value);
    emitViewState();
  },
  { flush: "post" },
);

onMounted(() => {
  updateViewportSize();
  exposed.restoreViewState(props.viewState);
  observeViewport();
  focusEditor();
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  window.addEventListener("keydown", pictureBridge.onPictureCropKeydown, true);
});

watch(horizontalScrollState, (state) => emit("horizontalScrollChange", state), {
  immediate: true,
  flush: "post",
});

onBeforeUnmount(() => {
  fillAndWheel.floatingClipboard.clear();
  fillAndWheel.ownedClipboard.clear();
  stopObservingViewport();
  stopGeometryWatching();
  stopDragSelection();
  selectionNav.stopFormulaReferenceDrag();
  stopDimensionResize();
  clearHyperlinkPointerGesture();
  cancelNotePreviewLeave();
  fillAndWheel.clearPendingClipboard();
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  window.removeEventListener("keydown", pictureBridge.onPictureCropKeydown, true);
  pictureBridge.pictureCrop.cancel();
  pictureBridge.stopCropPointer();
});

defineExpose(exposed.exposedApi);
</script>

<template>
  <section
    ref="rootRef"
    class="sheet-grid"
    :class="{
      'is-resizing-column': dimensionResize?.axis === 'column',
      'is-resizing-row': dimensionResize?.axis === 'row',
      'is-moving-axis': axisTools.axisMoveDrag.value?.active,
    }"
    :style="{
      zoom: scale,
      '--sheet-scale': scale,
      '--sheet-row-header-width': `${headerSize.width}px`,
      '--sheet-column-header-height': `${headerSize.height}px`,
      '--sheet-axis-tools-size': `${quickToolsGutter}px`,
    }"
    role="grid"
    :aria-label="t('grid.worksheet', { name: sheet.name })"
    :aria-readonly="cellReadOnly"
    :data-sheet-view="viewMode"
    :data-page-count="pagination?.pageCount"
    :aria-rowcount="renderExtent.rowCount"
    :aria-colcount="renderExtent.columnCount"
    aria-multiselectable="true"
    @wheel="fillAndWheel.onGridWheel"
    @keydown.capture="selectionNav.onGridKeydown"
    @copy.capture="pictureBridge.onImageCopy"
    @cut.capture="pictureBridge.onImageCut"
    @paste.capture="pictureBridge.onImagePaste"
  >
    <SheetFreezeHandles
      v-if="
        axisTools.quickToolsAvailable.value ||
        effectiveFreeze.rows > 0 ||
        effectiveFreeze.columns > 0
      "
      :key="`${sheet.id}:${scale}`"
      :layout="layout"
      :header-size="headerSize"
      :root-element="rootRef"
      :disabled="Boolean(axisTools.axisMoveDrag.value) || !axisTools.quickToolsAvailable.value"
      @freeze-change="actions.cells.freezeChange"
      @drag-change="axisTools.freezeDragging.value = $event"
      @preview-change="freezePreview = $event"
      @visual-state-change="freezeHandleState = $event"
    />
    <SheetSplitHandles
      v-if="splitPanes.split.value && viewMode === 'normal'"
      :split="splitPanes.split.value"
      :header-size="headerSize"
      :viewport-size="viewportSize"
      :content-size="layout.getTotalSize()"
      :root-element="rootRef"
      :disabled="Boolean(axisTools.axisMoveDrag.value) || Boolean(axisTools.freezeDragging.value)"
      @split-position-change="splitPanes.setSplitPosition($event, viewportSize)"
      @clear-axis="splitPanes.clearSplitAxis($event)"
      @scroll-axis="
        splitPanes.setSplitAxisScroll({
          ...$event,
          contentSize: layout.getTotalSize(),
          viewportSize,
        })
      "
      @drag-change="splitDragging = $event"
    />
    <div
      ref="scrollerRef"
      :id="gridId"
      class="sheet-grid__scroller"
      :class="{
        'has-external-horizontal-scrollbar': externalHorizontalScrollbar,
      }"
      @scroll="onScroll"
    >
      <div class="sheet-grid__canvas" :style="gridCanvasStyle" />
    </div>
    <SheetSurface
      ref="surfaceRef"
      :display="display"
      :geometry="geometry"
      :rows="rowVisibility"
      :frame="renderFrame"
      :environment="environment"
      :page-view="pageView"
      :page-break-guides="pageBreakGuides"
      :headers="headerPaintState"
      :overlays="overlayState"
      :paint-images="pictureBridge.paintSurfaceImages.value"
      :active-cell="activeCell"
      :editing="isEditing"
      :display-text="isEditing ? adapters.activeCellDisplayValue.value : undefined"
      :draft-text="isEditing ? editingValue : undefined"
      :composing="isComposing"
      :draft-selection="isEditing ? editSession.state.selection : undefined"
      :draft-runs="editSession.state.draftFontRuns"
      :source-runs="editSession.state.sourceFontRuns"
      :error-cells="errorCells"
      :error-indicator-color="errorIndicatorColor"
      :label="headerLabel"
      :cursor="surfaceCursor"
      :title="hoveredHyperlink?.title"
      :show-grid-lines="showGridLines"
      :locale="locale"
      :date-system="dateSystem"
      :show-formulas="showFormulas"
      :image-theme="theme"
      :image-asset-urls="imageAssetUrls"
      :loading-image-asset-ids="loadingImageAssetIds"
      :page-decoration="adapters.sheetPageDecoration.value"
      @pointerdown="onSurfacePointerDown"
      @pointermove="onSurfacePointerMove"
      @pointerleave="onSurfacePointerLeave"
      @double-click="onSurfaceDoubleClick"
      @contextmenu="onSurfaceContextMenu"
      @keydown="onSurfaceKeydown"
    >
      <template #active-cell="{ cellRect, gridLineWidth, draftLayout, nativeDraft }">
        <CellEditor
          @clipboard-copy="emit('clipboardCopy')"
          :scale="scale"
          ref="editorRef"
          :model-value="editingValue"
          :edit-session="editSession"
          :address-label="adapters.activeCellLabel.value"
          :display-value="adapters.activeCellDisplayValue.value"
          :editing="isEditing"
          :composing="isComposing"
          :wrap-text="adapters.activeCellWrapText.value"
          :cell-rect="cellRect"
          :grid-line-width="gridLineWidth"
          :draft-layout="draftLayout"
          :native-draft="nativeDraft"
          :viewport-size="viewportSize"
          :style="adapters.activeCellEditorStyle.value"
          :frame-style="adapters.activeCellEditorFrameStyle.value"
          :base-style="display.getCellStyle(activeCell)"
          :theme="theme"
          :defined-names="adapters.editorDefinedNames.value"
          :table-names="adapters.editorTableNames.value"
          @keydown="keyboardAndEditing.onEditorKeydown"
          @blur="selectionNav.onEditorBlur"
          @composition-start="onCompositionStart"
          @composition-end="onCompositionEnd"
          @copy="fillAndWheel.onCopy"
          @cut="fillAndWheel.onCut"
          @paste="fillAndWheel.onPaste"
          @update:model-value="onEditorInput"
        />
      </template>
    </SheetSurface>
    <SheetGridPageLayoutOverlay
      v-if="viewMode === 'page-layout' && pageView"
      :page-view="pageView"
      :render-frame="renderFrame"
      :page-setup="pageSetup"
      :sheet-name="adapters.sheetName.value"
      :read-only="readOnly"
      :page-count="pagination?.pageCount ?? 0"
      :file-name="fileName ?? t('pageLayout.unnamedWorkbook')"
      :show-page-white-space="showPageWhiteSpace"
      :show-page-rulers="showPageRulers"
      :show-page-margins="showPageMargins"
      :page-ruler-unit="pageRulerUnit"
      :selected-range="selectedRange"
      :active-margin="pageMarginDrag.activeMargin.value"
      :drag-point="pageMarginDrag.pointerPosition.value"
      :page-ui-scale="pageUiScale"
      :rulers-label="t('pageLayout.rulers')"
      :actions="exposed.pageLayoutActions"
    />
    <template v-if="adapters.sheetPivotTables.value?.length">
      <PivotReportFilters
        v-if="workbook"
        :tables="adapters.sheetPivotTables.value"
        :workbook="workbook"
        :revision="workbookRevision ?? 0"
        :layout="layout"
        :body="renderFrame.body"
        :disabled="adapters.pivotFiltersDisabled.value"
        @update="actions.pivots.updatePivot"
        @settings="
          (id, index) => {
            const table = adapters.sheetPivotTables.value?.find((table) => table.id === id);
            if (table) selectionNav.navigateToCell(table.anchor);
            actions.pivots.configurePivotFilter(id, index);
          }
        "
      />
      <PivotEmptyReports
        :tables="adapters.sheetPivotTables.value"
        :layout="layout"
        :body="renderFrame.body"
        :active-address="activeCell"
        @select="
          (id) => {
            const table = adapters.sheetPivotTables.value?.find((table) => table.id === id);
            if (table) {
              selectionNav.navigateToCell(table.anchor);
              actions.pivots.configurePivot(id);
            }
          }
        "
      />
    </template>
    <SheetDataControls
      ref="dataControlsRef"
      :frame="renderFrame"
      :filter-range="
        adapters.sheetFilter.value?.advanced ? undefined : adapters.sheetFilter.value?.range
      "
      :filtered-columns="adapters.sheetFilter.value?.columns.map((entry) => entry.column)"
      :table-filters="adapters.tableFilters.value"
      :active-cell="activeCell"
      :validation-info="validationInfo"
      :suppress-validation-prompt="!!inputError"
      :outline-groups="adapters.sheetOutlineGroups.value"
      :subtotal-summary-below="adapters.subtotalSummaryBelow.value"
      :outline-control-offset="quickToolsGutter"
      :show-outline="showHeaders"
      :read-only="readOnly"
      :content-read-only="cellReadOnly"
      :filter-read-only="filterReadOnly"
      @filter-column-request="actions.data.filterColumnRequest"
      @validation-choose="actions.data.validationChoose"
      @outline-toggle="actions.data.outlineToggle"
      @outline-level="actions.data.outlineLevel"
    />
    <button
      v-if="
        fillAndWheel.fillHandlePoint.value &&
        !shapeCreationRequest &&
        !selectedShapeDrawingId &&
        !selectedImageIds.length
      "
      type="button"
      class="sheet-grid__fill-handle"
      :style="fillAndWheel.fillHandleStyle.value"
      :aria-label="t('autoFill.handle')"
      :title="t('autoFill.handle')"
      tabindex="-1"
      data-sheet-fill-handle
      @pointerdown="fillAndWheel.startFillDrag"
      @dblclick="fillAndWheel.doubleClickFill"
      @contextmenu.prevent.stop
    />
    <span v-if="fillAndWheel.fillPreviewLabel.value" class="ui-visually-hidden" role="status">{{
      fillAndWheel.fillPreviewLabel.value
    }}</span>
    <SheetGridObjectsOverlay
      ref="objectsOverlayRef"
      :sheet="sheet"
      :sheet-evaluator="sheetEvaluator"
      :resolve-chart-sheet="resolveChartSheet"
      :header-size="headerSize"
      :viewport-size="viewportSize"
      :layout="layout"
      :picture-view-metrics="pictureBridge.pictureViewMetrics.value"
      :page-projection="pageProjection"
      :picture-frame-context="pictureBridge.pictureFrameContext.value"
      :scale="scale"
      :workbook-revision="workbookRevision"
      :objects-read-only="objectsReadOnly"
      :picture-layer-read-only="pictureLayerReadOnly"
      :picture-selection-read-only="pictureSelectionReadOnly"
      :locale="locale"
      :date-system="dateSystem"
      :theme="theme"
      :drawing-theme-effects="pictureBridge.drawingThemeEffects.value"
      :resolved-image-urls="pictureBridge.resolvedImageUrls.value"
      :loading-image-asset-ids="loadingImageAssetIds"
      :missing-image-asset-ids="missingImageAssetIds"
      :standalone-pictures="pictureBridge.standalonePictures.value"
      :selected-image-id="selectedImageId"
      :selected-image-ids="selectedImageIds"
      :selected-owned-picture-path="selectedOwnedPicturePath"
      :selected-shape-drawing-id="selectedShapeDrawingId"
      :picture-source-busy="pictureSourceBusy"
      :restore-picture-original="restorePictureOriginal"
      :can-restore-picture-original="canRestorePictureOriginal"
      :picture-alignment-reference="pictureAlignmentReference"
      :image-preview-on-double-click="imagePreviewOnDoubleClick"
      :picture-cropping-externally="pictureBridge.pictureCrop.active.value"
      :can-convert-picture-to-cell="canConvertPictureToCell"
      :picture-root-available="pictureRootAvailable"
      :apply-floating-image-move="applyFloatingImageMove"
      :apply-picture-collection-change="applyPictureCollectionChange"
      :apply-drawing-update="applyDrawingUpdate"
      :apply-drawing-collection="applyDrawingCollection"
      :shape-creation-request="shapeCreationRequest"
      :shape-creation-commit="shapeCreationCommit"
      :shape-creation-cancel="shapeCreationCancel"
      :copy-shape-objects="copyShapeObjects"
      :cut-shape-objects="cutShapeObjects"
      :paste-shape-objects="pasteShapeObjects"
      :can-paste-shape-objects="canPasteShapeObjects"
      :equation-placeholders-hidden="equationPlaceholdersHidden"
      :equation-edit-snapshot="equationEditSnapshot"
      :chart-layout-preview="chartLayoutPreview"
      :chart-element-selection="chartElementSelection"
      :equation-edit-callbacks="equationEditCallbacks"
      :owns-selected-shape-field-target="ownsSelectedShapeFieldTarget"
      :shape-text-edit-snapshot="shapeTextEditSnapshot"
      :shape-text-edit-callbacks="shapeTextEditCallbacks"
      :shape-text-edit-start="shapeTextEditStart"
      :shape-text-edit-selection="shapeTextEditSelection"
      :text-box-reference-resolver="textBoxReferenceResolver"
      :open-text-box-reference="openTextBoxReference"
      :picture-transparent-color-active="
        Boolean(pictureBridge.pictureTransparentColor.session.value)
      "
      :picture-crop-view="pictureBridge.pictureCrop.view.value"
      :picture-adjustment-view="pictureBridge.pictureAdjustmentView.value"
      :crop-toolbar-anchor="pictureBridge.cropToolbarAnchor.value"
      :crop-controls="pictureBridge.cropControls.value"
      :start-picture-crop="pictureBridge.startPictureCrop"
      :image-point="imagePoint"
      :pick-transparent-color="
        (point) => {
          pictureBridge.pictureTransparentColor.pick(point);
          if (!pictureBridge.pictureTransparentColor.session.value) focusEditor();
        }
      "
      :cancel-transparent-color="
        () => {
          pictureBridge.pictureTransparentColor.cancel();
          focusEditor();
        }
      "
      :start-picture-crop-gesture="pictureBridge.startPictureCropGesture"
      :on-picture-crop-keydown="pictureBridge.onPictureCropKeydown"
      :open-crop-context-menu="pictureBridge.openCropContextMenu"
      :start-picture-shape-adjustment="pictureBridge.startPictureShapeAdjustment"
      :nudge-picture-shape-adjustment="pictureBridge.nudgePictureShapeAdjustment"
      :drawing-actions="exposed.drawingActions"
      :picture-actions="exposed.pictureActions"
    />
    <div
      v-if="resizeTooltip"
      class="sheet-grid__resize-tooltip"
      :style="resizeTooltip.style"
      aria-hidden="true"
    >
      {{ resizeTooltip.text }}
    </div>
    <SheetGridMenusAndNotices
      ref="menusAndNoticesRef"
      :render-frame="renderFrame"
      :sheet="sheet"
      :geometry="geometry"
      :scale="scale"
      :read-only="readOnly"
      :selected-range="selectedRange"
      :active-cell="activeCell"
      :theme="theme"
      :context-menu-state="contextMenuState"
      :input-error="inputError"
      :active-cell-error="activeCellError"
      :error-menu-visible="adapters.errorMenuVisible.value"
      :fill-session="fillAndWheel.fillSession.value"
      :fill-options-position="fillAndWheel.fillOptionsPosition.value ?? undefined"
      :pending-context-fill="fillAndWheel.pendingContextFill.value"
      :paste-special-dialog-open="fillAndWheel.pasteSpecialDialogOpen.value"
      :paste-special-context="
        fillAndWheel.pasteSpecialDialogOpen.value
          ? fillAndWheel.getPasteSpecialContext()
          : undefined
      "
      :axis-context-menu="axisContextMenu"
      :cell-context-menu="cellContextMenu"
      :clipboard-mode="fillAndWheel.clipboardMode.value"
      :can-paste-formats="fillAndWheel.canPasteFormats.value"
      :cut-disabled-reason="fillAndWheel.cutDisabledReasonText.value"
      :axis-clipboard="contextMenus.requestAxisClipboard"
      :cell-clipboard="contextMenus.requestCellClipboard"
      :get-axis-maximum="contextMenus.getAxisMaximum"
      :dimension-read-only="dimensionReadOnly"
      :axis-operation-read-only="axisOperationReadOnly"
      :context-menu-has-hyperlink="adapters.contextMenuHasHyperlink.value"
      :hyperlink-edit-disabled="contextMenus.hyperlinkEditDisabled.value"
      :context-menu-group-pivot-field="Boolean(contextMenus.contextPivotGroup.value)"
      :context-menu-ungroup-pivot-field="
        Boolean(
          contextMenus.contextPivotGroup.value?.table.groups?.some(
            (group) => group.field === contextMenus.contextPivotGroup.value?.field,
          ),
        )
      "
      :context-menu-show-pivot-details="Boolean(contextMenus.contextPivotDetails.value)"
      :context-menu-image-conversion-disabled="adapters.contextMenuImageConversionDisabled.value"
      :context-menu-has-note="adapters.contextMenuHasNote.value"
      :context-menu-has-comment="adapters.contextMenuHasComment.value"
      :context-menu-comment-resolved="adapters.contextMenuCommentResolved.value"
      :selection-read-only="selectionReadOnly"
      :objects-read-only="objectsReadOnly"
      :image-preview="pictureBridge.imagePreview.value"
      :preview-url="pictureBridge.previewUrl.value"
      :image-preview-close-handler="pictureBridge.imagePreviewClose.value"
      :image-asset-urls="imageAssetUrls"
      :visible-notes="visibleNotes"
      :note-error="noteError"
      :note-actions="actions.notes"
      @dismiss-input-error="actions.errors.dismissInputError"
      @convert-error-number="actions.errors.convertCellToNumber"
      @convert-error-number-batch="actions.errors.convertSelectionToNumber"
      @correct-sheet-errors="actions.errors.correctSheetErrors"
      @ignore-cell-errors="actions.errors.ignoreSelectedCellErrors"
      @ignore-all-cell-errors="actions.errors.ignoreAllCellErrors"
      @edit-error-formula-bar="actions.errors.editErrorInFormulaBar"
      @error-check-options="actions.errors.errorCheckOptions"
      @select-fill-mode="fillAndWheel.selectFillMode"
      @fill-drag-context-mode="fillAndWheel.handleFillDragContextMode"
      @fill-drag-context-trend="fillAndWheel.handleFillDragContextTrend"
      @fill-drag-context-flash-fill="fillAndWheel.handleFillDragContextFlashFill"
      @fill-drag-context-close="fillAndWheel.handleFillDragContextClose"
      @paste-special-confirm="fillAndWheel.handlePasteSpecialConfirm"
      @paste-special-cancel="fillAndWheel.handlePasteSpecialCancel"
      @context-action="contextMenus.requestContextAction"
      @axis-insert="contextMenus.requestAxisInsert"
      @axis-resize="contextMenus.requestAxisResize"
      @axis-delete="contextMenus.requestAxisDelete"
      @axis-clear="contextMenus.requestAxisClear"
      @axis-close="contextMenus.closeAxisContextMenu"
      @cell-hyperlink="contextMenus.requestCellHyperlink"
      @pivot-group="contextMenus.requestPivotGroup"
      @show-pivot-details="contextMenus.requestPivotDetails"
      @cell-image-action="contextMenus.requestCellImageAction"
      @cell-note="contextMenus.requestCellNote"
      @cell-comment="adapters.requestCellComment"
      @cell-clear="contextMenus.requestCellClear"
      @cell-close="contextMenus.closeCellContextMenu"
      @note-preview-enter="cancelNotePreviewLeave"
      @note-preview-leave="scheduleNotePreviewLeave"
    />
    <div
      v-if="adapters.commentAnchorStyle.value && adapters.commentAnchorRect.value"
      class="sheet-grid__comment-overlay"
      :style="adapters.commentAnchorStyle.value"
      @mousedown.stop
      @pointerdown.stop
    >
      <slot name="comment-overlay" :cell-rect="adapters.commentAnchorRect.value" />
    </div>
  </section>
</template>

<style scoped lang="scss">
.sheet-grid {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--sheetcraft-surface-panel);

  &.is-resizing-column {
    cursor: col-resize;
  }

  &.is-resizing-row {
    cursor: row-resize;
  }

  &.is-moving-axis {
    cursor: grabbing;
  }

  &__scroller {
    position: absolute;
    inset: var(--sheet-column-header-height) 0 0 var(--sheet-row-header-width);
    overflow: auto;
    background: var(--sheetcraft-surface-panel);
    outline: none;
    scrollbar-color: var(--sheetcraft-border-control) var(--sheetcraft-sheet-bar-surface);
    scrollbar-width: auto;

    @supports selector(::-webkit-scrollbar) {
      scrollbar-color: auto;
    }

    &::-webkit-scrollbar {
      width: calc(16px / var(--sheet-scale, 1));
      height: calc(16px / var(--sheet-scale, 1));
    }

    &::-webkit-scrollbar-track {
      background: var(--sheetcraft-sheet-bar-surface);
    }

    &::-webkit-scrollbar-thumb {
      border: calc(4px / var(--sheet-scale, 1)) solid var(--sheetcraft-sheet-bar-surface);
      border-radius: 999px;
      background: var(--sheetcraft-sheet-bar-thumb);

      &:hover {
        background: var(--sheetcraft-sheet-bar-thumb-hover);
      }
    }

    &.has-external-horizontal-scrollbar {
      overflow-x: hidden;
    }
  }

  &__canvas {
    position: relative;
  }

  &__resize-tooltip {
    position: absolute;
    z-index: 22;
    padding: 2px 6px;
    border-radius: var(--sheetcraft-radius-small);
    background: var(--sheetcraft-text-primary);
    color: var(--sheetcraft-text-inverse);
    font-size: var(--sheetcraft-font-size-body-small);
    font-weight: var(--sheetcraft-font-weight-medium);
    line-height: var(--sheetcraft-line-height-body-small);
    white-space: nowrap;
    pointer-events: none;
  }

  &__fill-handle {
    position: absolute;
    z-index: 5;
    display: grid;
    place-items: center;
    width: calc(12px / var(--sheet-scale, 1));
    height: calc(12px / var(--sheet-scale, 1));
    padding: 0;
    border: 0;
    background: transparent;
    cursor: crosshair;
    touch-action: none;

    &::after {
      width: calc(6px / var(--sheet-scale, 1));
      height: calc(6px / var(--sheet-scale, 1));
      border: calc(1px / var(--sheet-scale, 1)) solid var(--sheetcraft-surface-panel);
      background: var(--sheetcraft-action-primary);
      content: "";
    }
  }
}
</style>
