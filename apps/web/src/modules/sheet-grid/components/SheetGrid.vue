<script setup lang="ts">
import type {
  EquationEditSnapshot,
  EquationEditCallbacks,
} from "../../sheet-drawings/equation/useEquationEditSession";
import { captureCellPictureSourcePresentation } from "../../sheet-images/cell-picture-presentation";
import { isFramedCellImage } from "@sheetcraft/core/cell-picture-frame";
import { canEditPictureSelection } from "@sheetcraft/core/picture-protection";
import { isPictureGroup, type PictureGroupPath } from "@sheetcraft/core/picture-group";
import { arePictureObjectsEqual, isFramedPictureObject } from "@sheetcraft/core/picture-object";
import {
  createPictureViewMetrics,
  type PictureFrameLayoutContext,
} from "@sheetcraft/sheet-engine/picture-frame-layout";
const PivotReportFilters = defineAsyncComponent(
  () => import("../../pivot-tables/components/PivotReportFilters.vue"),
);
import { isPivotValueCell } from "@sheetcraft/core/pivot-tables";
const PivotEmptyReports = defineAsyncComponent(
  () => import("../../pivot-tables/components/PivotEmptyReports.vue"),
);
import type { SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { ChartElementSelection } from "../../charts/chart-format-selection";
import type { ChartLayoutPreview } from "../../charts/chart-layout-preview";
import type { TextBoxReferenceResolver } from "../../sheet-drawings/textbox-reference-display";
import type { ShapeCreationRequest } from "../../sheet-drawings/useShapeCreation";
import type { ShapeCanvasTextEditRequest } from "../../sheet-drawings/shape-canvas-text-edit-contract";
import type {
  ShapeTextEditSnapshot,
  ShapeTextEditCallbacks,
} from "../../sheet-drawings/useShapeTextEditSession";
import { canEditCell, canEditRange, canUseSheetPermission } from "@sheetcraft/core/protection";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  markRaw,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { SheetContextAction, SheetContextMenuState } from "../context-menu-contracts";
import { formatCellContentForInput } from "@sheetcraft/core/input";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { DEFAULT_SHEET_PAGE_SETUP, type SheetPageSetup } from "@sheetcraft/core/page-setup";
import type { SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import type { PageViewPaintState } from "../../sheet-rendering/page-view-types";
import { usePageBreakDrag } from "../../page-layout/usePageBreakDrag";
import { usePageMarginDrag } from "../../page-layout/usePageMarginDrag";
import { adjustSheetPageMargin } from "@sheetcraft/sheet-engine/page-layout";
import {
  PAGE_LAYOUT_RULER_SIZE,
  type PageLayoutRulerUnit,
} from "../../page-layout/page-layout-ruler";
import { columnIndexToLabel, getCellAddressLabel } from "@sheetcraft/core/coordinates";
import { useAppI18n, type MessageKey } from "../../../shared/i18n";
import { normalizeSheetZoom } from "../../../shared/sheet-view/zoom";
import { getSelectionFitZoom } from "../selection-zoom";
import { createSheetGridEditorKeydownHandler } from "../useSheetGridEditorKeydown";
import { useSheetGridPictureClipboard } from "../useSheetGridPictureClipboard";
import { useSheetGridPictureSelection } from "../useSheetGridPictureSelection";
import { useSheetGridPictureEditing } from "../composables/useSheetGridPictureEditing";
import { useSheetGridImagePreview } from "../composables/useSheetGridImagePreview";
import { useSheetGridSurfaceInteraction } from "../composables/useSheetGridSurfaceInteraction";
import { useSheetGridSelectionAndNavigation } from "../composables/useSheetGridSelectionAndNavigation";
import {
  useSheetGridContextMenus,
  type AxisContextMenuState,
  type CellContextMenuState,
} from "../composables/useSheetGridContextMenus";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import type {
  CellEditFinishOptions,
  CellEditSession,
} from "../../../shared/cell-editing/useCellEditSession";
import type { FormulaReferenceToken } from "../../../shared/formula-editing/formula-reference-tokens";
import { getWorkbookHistoryShortcut } from "../../../shared/keyboard/workbook-history-shortcuts";
import { restoreFocusAfterRemount } from "../../../shared/floating/useDismissibleFloatingPanel";
import {
  MAX_COLUMN_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COLUMN_WIDTH,
  MIN_ROW_HEIGHT,
  createSheetEvaluator,
  getCellContent,
  getCellHyperlink,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  type FloatingImage,
  type CellAddress,
  type CellNoteBox,
  type CellRange,
  type Sheet,
  type Workbook,
  type SheetEvaluator,
  type SheetDimensionAxis,
} from "@sheetcraft/core/workbook";
import { expandSelectionToMergedCellRanges } from "@sheetcraft/core/merged-cells";
import {
  DEFAULT_GRID_EXTENT_POLICY,
  DEFAULT_INITIAL_GRID_EXTENT,
} from "@sheetcraft/sheet-engine/extent";
import {
  areCellAddressesEqual,
  createAxisSelection,
  createCellSelection,
  extendAxisSelection,
  getSelectionMode,
  getSelectionRange,
  isSingleLogicalCellSelection,
  moveActiveCellWithinSelection,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import {
  useGridClipboard,
  type GridClipboardFeedback,
  type GridPastePayload,
  type GridPasteResult,
} from "../useGridClipboard";
import {
  createSheetGridViewState,
  type SheetGridViewState,
} from "@sheetcraft/sheet-engine/view-state";
import {
  createAutoRowHeightCalculator,
  mergeRowHeightOverrides,
  type AutoRowHeightDelta,
  type AutoRowHeightInput,
} from "@sheetcraft/sheet-engine/row-height";
import { useDimensionResize } from "../composables/useDimensionResize";
import { useAxisMoveDrag, type AxisMovePayload } from "../composables/useAxisMoveDrag";
import { getViewportAxisBoundaryOffset } from "@sheetcraft/sheet-engine/axis-interactions";
import { useCellEditing } from "../composables/useCellEditing";
import { getCellStyle } from "@sheetcraft/core/workbook";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import { useDragSelection } from "../composables/useDragSelection";
import type { CellFillMode, CellFillPlan } from "@sheetcraft/core/cell-autofill";
import type { GridPasteSpecialOptions } from "@sheetcraft/core/clipboard";
import { getSelectionRanges, isMultiRangeSelection } from "@sheetcraft/sheet-engine/selection";
import { useSheetSplitPanes } from "../composables/useSheetSplitPanes";
import { useSheetAutoFill } from "../composables/useSheetAutoFill";
import type { GridFillFeedback, GridFillRequest, GridFillResult } from "../auto-fill-contracts";
import { useSheetViewport } from "../composables/useSheetViewport";
import type { SheetHorizontalScrollState } from "../horizontal-scroll";
import type { PictureAlignmentReference } from "../../sheet-images/usePictureTools";
import { resolveOwnedPictureNode } from "../../sheet-images/picture-group-interaction";
const SheetImagePreview = defineAsyncComponent(
  () => import("../../sheet-images/components/SheetImagePreview.vue"),
);
import type SheetNotePreviewType from "./SheetNotePreview.vue";
import type { SheetGridActions } from "../sheet-grid-actions";
const SheetNotePreview = defineAsyncComponent(() => import("./SheetNotePreview.vue"));
import SheetGridPageLayoutOverlay from "./SheetGridPageLayoutOverlay.vue";
import SheetGridObjectsOverlay from "./SheetGridObjectsOverlay.vue";
import { useSheetGridPermissions } from "../composables/useSheetGridPermissions";
import { useSheetGridOverlayState } from "../composables/useSheetGridOverlayState";
import { useSelectionBorderDrag } from "../composables/useSelectionBorderDrag";
import { getAutoFitColumnWidths, getAutoFitRowHeights } from "../axis-auto-fit";
import { formatShortcutDateTime } from "../useSheetGridEditorKeydown";
import { clientPointToElementSurface } from "../../../shared/sheet-input/surface-coordinates";
import { useFloatingImageClipboard } from "../../sheet-images/useFloatingImageClipboard";
import { useOwnedPictureClipboard } from "../../sheet-images/useOwnedPictureClipboard";
import { createBrowserGridClipboardPort } from "../gridClipboardPort";
import { captureFloatingImageGroup } from "@sheetcraft/sheet-engine/floating-image-group";
import CellEditor from "./CellEditor.vue";
const SheetAxisContextMenu = defineAsyncComponent(() => import("./SheetAxisContextMenu.vue"));
import SheetFreezeHandles from "./SheetFreezeHandles.vue";
const SheetSplitHandles = defineAsyncComponent(() => import("./SheetSplitHandles.vue"));
const SheetCellContextMenu = defineAsyncComponent(() => import("./SheetCellContextMenu.vue"));
import SheetCellErrorMenu, { type CellErrorDescription } from "./SheetCellErrorMenu.vue";
import SheetCellNotice from "./SheetCellNotice.vue";
import SheetSurface from "./SheetSurface.vue";
const SheetAutoFillOptions = defineAsyncComponent(() => import("./SheetAutoFillOptions.vue"));
const SheetFillDragContextMenu = defineAsyncComponent(
  () => import("./SheetFillDragContextMenu.vue"),
);
const PasteSpecialDialog = defineAsyncComponent(() => import("./PasteSpecialDialog.vue"));
import SheetDataControls, {
  type ActiveCellValidationInfo,
  type SheetFilterControl,
} from "./SheetDataControls.vue";
import {
  createSheetHiddenColumnIntervals,
  createSheetHiddenRowIntervals,
} from "../../sheet-rendering/data-visibility";
import {
  createFloatingImageCanvasCache,
  paintFloatingImages,
  type FloatingImagePaintState,
} from "../../sheet-images/floating-image-painter";
import { getDrawingThemeEffects } from "../../sheet-images/drawing-theme-effects";
import {
  getSnapshotFormulaAddresses,
  useSheetDisplaySnapshot,
  type SheetDisplaySnapshot,
  type SheetMutationDelta,
} from "../../sheet-rendering/canvas/sheet-display-snapshot";
import { createSheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import { useSheetRenderEnvironment } from "../rendering/useSheetRenderEnvironment";
import { getOutlineGutterSize } from "../outline-layout";
import type { SheetAuditArrowInput } from "../rendering/overlay-types";
import type { FormulaReferenceOverlay as FormulaReferenceOverlayGroup } from "../rendering/overlay-types";
import { getCellEditorFrameStyle, getCellEditorStyle } from "../cell-presentation";
import {
  formatCellValueForGrid,
  getCellValuePresentationForGrid,
} from "../../sheet-rendering/cell-value-presentation";
import { isCellTextWrapped } from "../../../shared/cell-text/text-presentation";
import { browserCellTextMeasurer } from "../../../shared/cell-text/text-metrics";

const CLIPBOARD_MESSAGE_KEYS: Record<GridClipboardFeedback, MessageKey> = {
  unavailable: "clipboard.unavailable",
  axisCopyUnsupported: "clipboard.axisCopyUnsupported",
  readyToMove: "clipboard.readyToMove",
  copied: "clipboard.copied",
  axisPasteUnsupported: "clipboard.axisPasteUnsupported",
  missingText: "clipboard.missingText",
  rangeMismatch: "clipboard.rangeMismatch",
  moved: "clipboard.moved",
  pasted: "clipboard.pasted",
  valuesPasted: "clipboard.valuesPasted",
  formatsPasted: "clipboard.formatsPasted",
  formatsUnavailable: "clipboard.formatsUnavailable",
  filteredCutUnsupported: "clipboard.filteredCutUnsupported",
  mergedRangeUnsupported: "clipboard.mergedRangeUnsupported",
  noVisibleCells: "clipboard.noVisibleCells",
  rangeTooLarge: "clipboard.rangeTooLarge",
  pasteRejected: "clipboard.pasteRejected",
  documentChanged: "clipboard.documentChanged",
};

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
      metrics?: import("@sheetcraft/core/picture-axis-metrics").PictureSheetMetrics,
      guard?: () => boolean,
    ) => boolean;
    shapeCreationCommit?: (
      request: ShapeCreationRequest,
      drawing: import("../../sheet-drawings/useShapeCreation").ShapeCreationDraft,
    ) => boolean;
    shapeCreationCancel?: (request: ShapeCreationRequest) => void;
    copyShapeObjects?: (
      paths: readonly import("@sheetcraft/core/shape-group").ShapeGroupPath[],
    ) => boolean;
    cutShapeObjects?: (
      paths: readonly import("@sheetcraft/core/shape-group").ShapeGroupPath[],
    ) => boolean;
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
    openTextBoxReference?: (
      root: SheetDrawing,
      path?: import("@sheetcraft/core/shape-group").ShapeGroupPath,
    ) => boolean;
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
    /** Resolved for the active cell by the Web data-tools adapter. */
    validationInfo?: ActiveCellValidationInfo;
    errorCells?: ReadonlySet<string>;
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
  selectedShapeGroupChange: [
    rootId: string | null,
    path: import("@sheetcraft/core/shape-group").ShapeGroupPath | null,
  ];
  selectedDrawingChange: [id: string | null];
  selectedShapeObjectsChange: [
    paths: readonly import("@sheetcraft/core/shape-group").ShapeGroupPath[],
    owner: Sheet,
  ];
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

const ROW_HEADER_WIDTH = 48;
const COLUMN_HEADER_HEIGHT = 28;
const PAGE_LAYOUT_ROW_HEADER_WIDTH = 36;
const PAGE_LAYOUT_COLUMN_HEADER_HEIGHT = 22;
const PAGE_LAYOUT_RULER_GAP = 10;
const AXIS_TOOL_GUTTER = 20;
const quickToolsGutter = computed(() =>
  props.viewMode === "normal" && props.showHeaders && props.showAxisQuickTools
    ? AXIS_TOOL_GUTTER
    : 0,
);
function getOutlineDepth(axis: SheetDimensionAxis): number {
  const groups = props.sheet.outlineGroups ?? [];
  return groups.reduce((max, group) => {
    if (group.axis !== axis) return max;
    const depth = groups.filter(
      (candidate) =>
        candidate.axis === axis && candidate.start <= group.start && candidate.end >= group.end,
    ).length;
    return Math.max(max, depth);
  }, 0);
}
const rowOutlineDepth = computed(() => {
  void props.workbookRevision;
  return getOutlineDepth("row");
});
const columnOutlineDepth = computed(() => {
  void props.workbookRevision;
  return getOutlineDepth("column");
});
const rowOutlineGutter = computed(() => getOutlineGutterSize(rowOutlineDepth.value));
const columnOutlineHeaderHeight = computed(() => getOutlineGutterSize(columnOutlineDepth.value));

const rulerInset = computed(() =>
  props.viewMode === "page-layout" && props.showPageRulers
    ? (PAGE_LAYOUT_RULER_SIZE + PAGE_LAYOUT_RULER_GAP) / pageUiScale.value
    : 0,
);
const headingSize = computed(() => ({
  width: props.showHeaders
    ? ((props.viewMode === "page-layout" ? PAGE_LAYOUT_ROW_HEADER_WIDTH : ROW_HEADER_WIDTH) +
        quickToolsGutter.value +
        rowOutlineGutter.value) /
      pageUiScale.value
    : 0,
  height: props.showHeaders
    ? ((props.viewMode === "page-layout"
        ? PAGE_LAYOUT_COLUMN_HEADER_HEIGHT
        : COLUMN_HEADER_HEIGHT) +
        quickToolsGutter.value +
        columnOutlineHeaderHeight.value) /
      pageUiScale.value
    : 0,
}));
const headingOrigin = computed(() => ({
  x: rulerInset.value,
  y: rulerInset.value,
}));
const headerSize = computed(() => ({
  width: headingSize.value.width + rulerInset.value,
  height: headingSize.value.height + rulerInset.value,
}));

const subtotalSummaryBelow = computed(() => {
  void props.workbookRevision;
  return Object.fromEntries(
    (props.sheet.subtotalMetadata ?? []).map((metadata) => [
      metadata.id,
      metadata.summaryBelow !== false,
    ]),
  );
});
const tableFilters = computed<SheetFilterControl[]>(() => {
  void props.workbookRevision;
  return (props.sheet.tables ?? [])
    .filter((table) => table.headerRow && table.filterButton)
    .map((table) => ({
      tableId: table.id,
      range: {
        start: table.range.start,
        end: {
          ...table.range.end,
          row: table.range.end.row - (table.totalRow ? 1 : 0),
        },
      },
      filteredColumns: table.filter?.columns.map((entry) => entry.column),
    }));
});

const outlineHiddenRowSnapshot = computed<{
  sheet: Sheet;
  generation: number | undefined;
  intervals: ReturnType<typeof createSheetHiddenRowIntervals>;
}>((previous) => {
  void props.workbookRevision;
  const sheet = props.sheet;
  const generation = props.pictureOwnerGeneration;
  const intervals = createSheetHiddenRowIntervals(sheet, sheetEvaluator.value);
  // Evaluator refreshes must not invalidate immutable geometry leases when the
  // normalized visible-row union has not changed.
  if (
    previous?.sheet === sheet &&
    previous.generation === generation &&
    previous.intervals.length === intervals.length &&
    intervals.every(
      (interval, index) =>
        interval.start === previous.intervals[index]!.start &&
        interval.end === previous.intervals[index]!.end,
    )
  )
    return previous;
  return { sheet, generation, intervals };
});
const outlineHiddenRows = computed(() => outlineHiddenRowSnapshot.value.intervals);
const outlineHiddenColumns = computed(() => {
  void props.workbookRevision;
  return createSheetHiddenColumnIntervals(props.sheet);
});
const outlineHiddenColumnSet = computed<Set<number>>((previous) => {
  void props.workbookRevision;
  const hidden = new Set(props.sheet.hiddenColumns ?? []);
  for (const interval of outlineHiddenColumns.value) {
    for (let column = interval.start; column <= interval.end; column += 1) hidden.add(column);
  }
  if (previous && previous.size === hidden.size) {
    let equal = true;
    for (const column of hidden) {
      if (!previous.has(column)) {
        equal = false;
        break;
      }
    }
    if (equal) return previous;
  }
  return hidden;
});

const { locale, t } = useAppI18n();
const rootRef = ref<HTMLElement | null>(null);
const pageSetupDraft = shallowRef<SheetPageSetup>();
const pageBoundaryPreview = shallowRef<PageViewPaintState["dragBoundary"]>();
const pageCornerPreview = shallowRef<PageViewPaintState["dragCorner"]>();
const pageSetup = computed(() => {
  void props.workbookRevision;
  if (pageSetupDraft.value) return pageSetupDraft.value;
  const setup = props.pageSetup ?? props.sheet.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP;
  const subtotalBreaks = (props.sheet.subtotalMetadata ?? []).flatMap(
    (entry) => entry.pageBreakRows ?? [],
  );
  return subtotalBreaks.length
    ? {
        ...setup,
        rowBreaks: [...new Set([...setup.rowBreaks, ...subtotalBreaks])].sort(
          (left, right) => left - right,
        ),
      }
    : setup;
});
const scale = computed(
  () =>
    (normalizeSheetZoom(props.zoom) / 100) *
    (props.viewMode === "page-layout" ? pageUiScale.value : 1),
);
const effectiveFreeze = computed<{ rows: number; columns: number }>((previous) => {
  void props.workbookRevision;
  const next = props.viewMode === "normal" ? props.sheet.freezePanes : { rows: 0, columns: 0 };
  if (previous && previous.rows === next.rows && previous.columns === next.columns) {
    return previous;
  }
  return next;
});
const selectedImageId = ref<string | null>(null);
const selectedImageIds = ref<string[]>([]);
const selectedOwnedPicturePath = shallowRef<PictureGroupPath | null>(null);
watch(selectedOwnedPicturePath, (path) =>
  emit("selectedOwnedPicturePathChange", path ? [...path] : null, props.sheet),
);
watch(selectedImageId, (id) => {
  if (!id) {
    selectedImageIds.value = [];
    selectedOwnedPicturePath.value = null;
  }
});
let lastEmittedImageId: string | null = null;
let lastEmittedImageIds: string[] = [];
watch([selectedImageId, selectedImageIds], ([id, ids]) => {
  if (
    id === lastEmittedImageId &&
    ids.length === lastEmittedImageIds.length &&
    ids.every((entry, index) => entry === lastEmittedImageIds[index])
  ) {
    return;
  }
  lastEmittedImageId = id;
  lastEmittedImageIds = [...ids];
  emit("selectedFloatingImageChange", id, [...ids]);
});
const selection = shallowRef<CellSelection>(createCellSelection({ row: 0, column: 0 }));
const {
  imagePreview,
  previewUrl,
  openImagePreview,
  openFloatingImagePreview,
  canPreviewPicture,
  previewSelectedPicture,
  imagePreviewClose,
} = useSheetGridImagePreview({
  getSheet: () => props.sheet,
  getPictureOwnerGeneration: () => props.pictureOwnerGeneration,
  getWorkbookRevision: () => props.workbookRevision,
  getImageAssetUrls: () => props.imageAssetUrls,
  selectedImageId,
  selectedImageIds,
  selectedOwnedPicturePath,
  isPictureCropActive: () => pictureCrop.active.value,
  getPictureFrameContext: () => pictureFrameContext.value,
  focusEditor: () => focusEditor(),
  onImageFeedback: (key) => emit("imageFeedback", key),
});
const axisContextMenu = ref<AxisContextMenuState>();
const cellContextMenu = ref<CellContextMenuState>();
const { environment, fontRevision: fontMetricsVersion } = useSheetRenderEnvironment(
  () => rootRef.value,
);
const defaultFontFamily = computed(() => environment.value.fontFamily);
const autoRowHeightCalculator = markRaw(createAutoRowHeightCalculator(browserCellTextMeasurer));
const sheetEvaluator = computed<SheetEvaluator>(() => {
  if (props.evaluator) return props.evaluator;
  if (props.workbookRevision !== undefined) {
    void props.workbookRevision;
  } else {
    // Value iteration also invalidates an existing sparse cell whose content changes in place.
    for (const cell of props.sheet.cells.values()) {
      void cell;
    }
  }
  return createSheetEvaluator(props.sheet);
});

const localDisplay = useSheetDisplaySnapshot({
  getSheet: () => props.sheet,
  getEvaluator: () => sheetEvaluator.value,
  getRevision: () => props.workbookRevision,
  getStructureRevision: () => props.structureRevision,
  getMutationDelta: props.getSheetMutationDelta,
  getDateSystem: () => props.dateSystem,
  getTheme: () => props.theme,
});
const display = computed(() => {
  const shared = props.displaySnapshot;
  return shared?.sheet === props.sheet &&
    shared.evaluator === sheetEvaluator.value &&
    shared.revision === props.workbookRevision
    ? shared
    : localDisplay.value;
});
const contentExtent = computed(() => display.value.contentExtent);
const {
  dimensionResize,
  request: requestDimensionResize,
  start: startDimensionResize,
  stop: stopDimensionResize,
} = useDimensionResize({
  getScale: () => scale.value,
  onBeforeStart: () => stopDragSelection(),
  onCommit: props.actions.cells.resizeDimension,
});
const {
  baseGeometry,
  baseRows,
  pagination,
  pageProjection,
  geometry,
  getCellAtClientPoint,
  gridCanvasStyle,
  gridExtent,
  renderExtent,
  horizontalScrollState,
  ensureGridExtentContains,
  ensureGridExtentCoversViewport,
  ensureSelectionVisible,
  emitViewState,
  layout,
  observe: observeViewport,
  onScroll,
  onWheel,
  restore: restoreViewport,
  rowVisibility,
  navigationRows,
  navigationColumns,
  scrollPosition,
  scrollHorizontally,
  scrollerRef,
  startGeometryWatch,
  stopObserving: stopObservingViewport,
  stopGeometryWatching,
  updateViewportSize,
  viewportSize,
} = useSheetViewport({
  getWorkbookRevision: () => props.workbookRevision,
  getViewMode: () => props.viewMode,
  getShowPageBreaks: () => props.showPageBreaks,
  getShowPageWhiteSpace: () => props.showPageWhiteSpace,
  getPagePadding: () => 20 / pageUiScale.value,
  getPageSetup: () => pageSetup.value,
  getPrintRange: () =>
    pageSetup.value.printArea ?? {
      start: { row: 0, column: 0 },
      end: {
        row: Math.max(0, contentExtent.value.rowCount - 1),
        column: Math.max(0, contentExtent.value.columnCount - 1),
      },
    },
  getScale: () => scale.value,
  initialExtent: {
    rowCount: props.initialRowCount,
    columnCount: props.initialColumnCount,
  },
  getGridExtentPolicy: () => ({
    growth: {
      rowCount: props.rowExpansionStep,
      columnCount: props.columnExpansionStep,
    },
    tail: {
      rowCount: props.rowExpansionTail,
      columnCount: props.columnExpansionTail,
    },
  }),
  getColumnWidths: () => effectiveColumnWidths.value,
  getDefaultColumnWidth: () =>
    props.showFormulas
      ? getDefaultColumnWidth(props.sheet) * 2
      : getDefaultColumnWidth(props.sheet),
  getDefaultRowHeight: () => getDefaultRowHeight(props.sheet),
  getHiddenRows: () => props.sheet.hiddenRows,
  getHiddenColumns: () => outlineHiddenColumnSet.value,
  getContentExtent: () => ({
    rowCount: Math.max(contentExtent.value.rowCount, (pageSetup.value.printArea?.end.row ?? 0) + 1),
    columnCount: Math.max(
      contentExtent.value.columnCount,
      (pageSetup.value.printArea?.end.column ?? 0) + 1,
    ),
  }),
  getRowHeights: () => effectiveRowHeights.value,
  getFreezePanes: () => effectiveFreeze.value,
  getSplit: () => splitPanes.split.value,
  getMergedCells: () => props.sheet.mergedCells,
  getHiddenRowIntervals: () => outlineHiddenRows.value,
  getSelection: () => selection.value,
  onScrollStart: () => {
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
    quickInsertHover.value = undefined;
  },
  onViewStateChange: (viewState) => emit("viewStateChange", viewState),
});
const pageUiScale = computed(() =>
  props.viewMode === "page-layout"
    ? (pagination.value?.printScale ?? pageSetup.value.scale / 100)
    : 1,
);
const selectionDragging = ref(false);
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
    setSelection(nextSelection, visibleAddress, false),
});
const formulaReferenceRange = ref<CellRange>();
let formulaReferenceDragEditor: FormulaReferenceEditor | undefined;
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
        stopFormulaReferenceDrag();
        return;
      }
      const range = getSelectionRange(nextSelection);
      formulaReferenceRange.value = range;
      editor.pickReference(range, "update");
    },
  });

const effectiveColumnWidths = computed<Map<number, number>>((previous) => {
  void props.workbookRevision;
  const columnWidths = new Map(props.sheet.columnWidths);
  if (props.showFormulas) {
    for (const [column, width] of columnWidths) {
      columnWidths.set(column, width * 2);
    }
  }
  const resize = dimensionResize.value;
  if (resize?.axis === "column") {
    for (const idx of resize.indexes) {
      columnWidths.set(idx, resize.previewSize);
    }
  }
  if (
    previous &&
    previous.size === columnWidths.size &&
    [...columnWidths].every(([column, width]) => previous.get(column) === width)
  ) {
    return previous;
  }
  return columnWidths;
});

let cachedAutoRowHeights: ReadonlyMap<number, number> = new Map();
let lastAutoRowHeightRevision: number | undefined;
let lastAutoRowHeightSheetId: string | undefined;
let lastAutoRowHeightLocale: string | undefined;
let lastAutoRowHeightDateSystem: ExcelDateSystem | undefined;
const automaticRowHeights = computed(() => {
  if (dimensionResize.value) {
    return cachedAutoRowHeights;
  }
  const snapshot = display.value;
  const sheet = props.sheet;
  const currentRevision = props.workbookRevision;
  const currentLocale = locale.value;
  const currentDateSystem = props.dateSystem;

  let delta: AutoRowHeightDelta = { full: true };
  if (
    currentRevision !== undefined &&
    lastAutoRowHeightRevision !== undefined &&
    lastAutoRowHeightSheetId === sheet.id &&
    lastAutoRowHeightLocale === currentLocale &&
    lastAutoRowHeightDateSystem === currentDateSystem
  ) {
    if (currentRevision === lastAutoRowHeightRevision) {
      delta = { changedCells: [] };
    } else {
      const sheetDelta = props.getSheetMutationDelta?.(
        sheet.id,
        lastAutoRowHeightRevision,
        currentRevision,
      );
      if (
        sheetDelta &&
        !sheetDelta.full &&
        (!sheetDelta.nonCellChanged ||
          (sheetDelta.changedHeightRows.length === 0 &&
            (sheetDelta.changedWidthColumns.length > 0 || sheetDelta.changedCells.length > 0)))
      ) {
        const formulaAddresses =
          sheetDelta.changedCells.length > 0 ? getSnapshotFormulaAddresses(snapshot) : [];
        if (formulaAddresses === undefined || formulaAddresses.length > 512) {
          delta = { full: true };
        } else {
          delta = {
            changedCells: formulaAddresses.length
              ? [...sheetDelta.changedCells, ...formulaAddresses]
              : sheetDelta.changedCells,
            changedColumns: sheetDelta.changedWidthColumns,
          };
        }
      }
    }
  }

  const autoHeightInput: AutoRowHeightInput = {
    cells: snapshot.autoRowHeightCells,
    getComputedValue: snapshot.evaluator.getComputedValue,
    formatPresentation: (address, cell, value) =>
      getCellValuePresentationForGrid(
        value,
        snapshot.getCellStyle(address),
        currentLocale,
        currentDateSystem,
        cell.content,
      ),
    getCellStyle: snapshot.getCellStyle,
    columnWidths: effectiveColumnWidths.value,
    defaultColumnWidth:
      props.showFormulas && sheet.defaultColumnWidth !== undefined
        ? sheet.defaultColumnWidth * 2
        : sheet.defaultColumnWidth,
    defaultRowHeight: getDefaultRowHeight(sheet),
    rowCount: gridExtent.rowCount,
    columnCount: gridExtent.columnCount,
    defaultFontFamily: defaultFontFamily.value,
    measurementVersion: fontMetricsVersion.value,
  };
  cachedAutoRowHeights =
    typeof autoRowHeightCalculator.reconcileIncremental === "function"
      ? autoRowHeightCalculator.reconcileIncremental(autoHeightInput, delta)
      : autoRowHeightCalculator.reconcile(autoHeightInput);
  lastAutoRowHeightSheetId = sheet.id;
  lastAutoRowHeightRevision = currentRevision;
  lastAutoRowHeightLocale = currentLocale;
  lastAutoRowHeightDateSystem = currentDateSystem;
  return cachedAutoRowHeights;
});

const effectiveRowHeightSnapshot = computed<{
  sheet: Sheet;
  generation: number | undefined;
  heights: Map<number, number>;
}>((previous) => {
  void props.workbookRevision;
  const sheet = props.sheet;
  const generation = props.pictureOwnerGeneration;
  const rowHeights = mergeRowHeightOverrides(automaticRowHeights.value, props.sheet.rowHeights);
  const resize = dimensionResize.value;
  if (resize?.axis === "row") {
    for (const idx of resize.indexes) {
      rowHeights.set(idx, resize.previewSize);
    }
  }
  // Reconciliation can allocate an equal Map after a drawing-only revision.
  // Retain the immutable effective geometry, not the document/evaluator lease.
  if (
    previous?.sheet === sheet &&
    previous.generation === generation &&
    previous.heights.size === rowHeights.size &&
    [...rowHeights].every(([row, height]) => previous.heights.get(row) === height)
  )
    return previous;
  return { sheet, generation, heights: rowHeights };
});
const effectiveRowHeights = computed(() => effectiveRowHeightSnapshot.value.heights);
startGeometryWatch();

const activeCell = computed(() => selection.value.active);
const {
  beginEdit,
  cancelEdit: cancelCellEdit,
  deferSelectionWhileComposing,
  editEntryMode,
  editSession,
  editingValue,
  editorRef,
  finishEdit: finishCellEdit,
  focusEditor,
  isComposing,
  isEditing,
  onBlur: onCellEditorBlur,
  onCompositionEnd,
  onCompositionStart,
  onInput: onEditorInput,
  setEditEntryMode,
} = useCellEditing({
  session: props.editSession,
  getSheetId: () => props.sheet.id,
  getActiveCell: () => activeCell.value,
  getInputValue: () => formatCellContentForInput(getCellContent(props.sheet, activeCell.value)),
  getContent: () => getCellContent(props.sheet, activeCell.value),
  getAsText: () =>
    isTextCellNumberFormat(getCellStyle(props.sheet, activeCell.value)?.numberFormat),
  onClearClipboard: () => clearPendingClipboard(),
  onCommit: (payload) => {
    if (payload.fillSelection)
      emit("fillSelectionRange", {
        range: selectedRange.value,
        input: payload.input,
        asText: editSession.state.asText,
      });
    else props.actions.cells.commitCell(payload);
  },
  onSelectionChange: (nextSelection) => setSelection(nextSelection),
});
const selectedRange = computed(() =>
  getSelectionRange(selection.value, {
    rowCount: renderExtent.value.rowCount,
    columnCount: renderExtent.value.columnCount,
  }),
);
const objectsOverlayRef = ref<InstanceType<typeof SheetGridObjectsOverlay>>();
const dataControlsRef = ref<InstanceType<typeof SheetDataControls>>();
const shapeDrawingLayerRef = computed(() => objectsOverlayRef.value?.shapeDrawingLayerRef);
const selectedShapeDrawingId = ref<string | null>(null);
watch(selectedShapeDrawingId, (id) => emit("selectedDrawingChange", id), { flush: "sync" });
watch(
  () => props.sheet,
  () => {
    // Drawing IDs are sheet-local; a same-ID drawing on another sheet is a new owner.
    selectedShapeDrawingId.value = null;
  },
  { flush: "sync" },
);
watch(
  () => props.shapeCreationRequest,
  (next, previous) => {
    const focused = document.activeElement;
    if (
      !previous ||
      next ||
      !(focused instanceof Element) ||
      !focused.closest("[data-shape-creation-layer]")
    )
      return;
    void nextTick(() => {
      if (
        !props.shapeCreationRequest &&
        (document.activeElement === document.body || document.activeElement === focused)
      )
        editorRef.value?.focus();
    });
  },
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
const splitDragging = ref(false);
const splitPanes = useSheetSplitPanes({
  getSheetId: () => props.sheet.id,
  getViewMode: () => props.viewMode,
  getFreezePanes: () => effectiveFreeze.value,
  getLayout: () => layout.value,
  getViewportSize: () => viewportSize,
  getScrollPosition: () => scrollPosition,
  getCellOffset: (address) => layout.value.getCellRect(address),
});
watch(
  splitPanes.splitActive,
  (active) => {
    emit("splitActiveChange", active);
  },
  { immediate: true, flush: "sync" },
);
const quickToolsAvailable = computed(
  () =>
    props.viewMode === "normal" &&
    props.showAxisQuickTools &&
    props.showHeaders &&
    !props.readOnly &&
    !isEditing.value &&
    !isComposing.value &&
    !dimensionResize.value,
);
const freezeDragging = ref(false);
const quickInsertHover = shallowRef<{
  axis: SheetDimensionAxis;
  index: number;
}>();
const {
  drag: axisMoveDrag,
  start: startAxisMoveDrag,
  stop: stopAxisMoveDrag,
} = useAxisMoveDrag({
  getRoot: () => rootRef.value,
  getLayout: () => layout.value,
  getHeaderSize: () => headerSize.value,
  getScroller: () => scrollerRef.value,
  onScroll: (position) => {
    scrollPosition.x = position.x;
    scrollPosition.y = position.y;
    emitViewState();
  },
  onBeforeStart: () => {
    stopDragSelection();
    stopFormulaReferenceDrag();
    quickInsertHover.value = undefined;
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  onCommit: (payload) => {
    if (!quickToolsAvailable.value || !props.applyAxisMove?.(payload)) return;
    clearPendingClipboard();
    const address =
      payload.axis === "row"
        ? { row: payload.toIndex, column: 0 }
        : { row: 0, column: payload.toIndex };
    const last =
      payload.axis === "row"
        ? { row: payload.toIndex + payload.count - 1, column: 0 }
        : { row: 0, column: payload.toIndex + payload.count - 1 };
    const next = extendAxisSelection(
      createAxisSelection(payload.axis === "row" ? "rows" : "columns", address),
      payload.axis === "row" ? "rows" : "columns",
      last,
    );
    setSelection(next, address);
  },
});
const headerQuickToolsEnabled = computed(
  () => quickToolsAvailable.value && !freezeDragging.value && !axisMoveDrag.value?.active,
);

function getQuickInsertCount(axis: SheetDimensionAxis, boundary: number): number {
  const expectedMode = axis === "row" ? "rows" : "columns";
  const range = selectedRange.value;
  const start = axis === "row" ? range.start.row : range.start.column;
  const end = axis === "row" ? range.end.row : range.end.column;
  return getSelectionMode(selection.value) === expectedMode &&
    (boundary === start || boundary === end + 1)
    ? end - start + 1
    : 1;
}

const axisOperationPreview = computed(() => {
  if (!quickToolsAvailable.value || freezeDragging.value) return undefined;
  const drag = axisMoveDrag.value;
  if (drag?.active) {
    return {
      axis: drag.axis,
      offset: drag.offset,
      label: t(drag.axis === "row" ? "grid.moveToRow" : "grid.moveToColumn", {
        count: drag.count,
        row: drag.boundary + 1,
        column: columnIndexToLabel(drag.boundary),
      }),
    };
  }
  const hover = quickInsertHover.value;
  if (!hover) return undefined;
  const offset = getViewportAxisBoundaryOffset(layout.value, hover.axis, hover.index);
  if (offset === null) return undefined;
  return {
    axis: hover.axis,
    offset,
    label: t(hover.axis === "row" ? "grid.insertAtRow" : "grid.insertAtColumn", {
      count: getQuickInsertCount(hover.axis, hover.index),
      row: hover.index + 1,
      column: columnIndexToLabel(hover.index),
    }),
  };
});

function onQuickInsertHover(axis: SheetDimensionAxis, payload: { index: number } | null): void {
  quickInsertHover.value = payload ? { axis, index: payload.index } : undefined;
}

function onQuickInsert(axis: SheetDimensionAxis, payload: { index: number }): void {
  if (!headerQuickToolsEnabled.value) return;
  requestAxisInsertion(axis, payload.index, getQuickInsertCount(axis, payload.index), "before");
  quickInsertHover.value = undefined;
  focusEditor();
}

function onAxisDragStart(
  axis: SheetDimensionAxis,
  payload: { index: number; event: PointerEvent },
): void {
  if (!headerQuickToolsEnabled.value || !isAxisIndexSelected(axis, payload.index)) return;
  const range = selectedRange.value;
  const start = axis === "row" ? range.start.row : range.start.column;
  const end = axis === "row" ? range.end.row : range.end.column;
  startAxisMoveDrag(axis, start, end - start + 1, payload.event);
}

watch(quickToolsAvailable, (available) => {
  if (!available) {
    stopAxisMoveDrag();
    quickInsertHover.value = undefined;
  }
});

const renderFrame = computed(() =>
  createSheetRenderFrame(
    layout.value,
    headerSize.value,
    scale.value,
    headingSize.value,
    headingOrigin.value,
  ),
);
const pageBreakGuides = computed(() => {
  if (props.viewMode !== "normal" || !props.showPageBreaks) return undefined;
  const pages = pagination.value;
  if (!pages) return undefined;
  return {
    rowBreaks: pages.layoutRowBreaks,
    columnBreaks: pages.layoutColumnBreaks,
  };
});
const pageView = computed<PageViewPaintState | undefined>(() => {
  if (props.viewMode === "normal") return undefined;
  const pages = pagination.value;
  if (!pages) return undefined;
  const range = pages.printRange;
  const x = baseGeometry.value.getColumnOffset(range.start.column);
  const y = baseRows.value.getBoundaryOffset(range.start.row) ?? 0;
  const right =
    baseGeometry.value.getColumnOffset(range.end.column) +
    baseGeometry.value.getColumnWidth(range.end.column);
  const bottom = baseRows.value.getBoundaryOffset(range.end.row + 1) ?? y;
  const scroll = layout.value.bodyScrollPosition;
  return {
    mode: props.viewMode,
    showWhiteSpace: props.showPageWhiteSpace,
    rulerSize: rulerInset.value,
    uiScale: 1 / pageUiScale.value,
    pages:
      pageProjection.value?.getVisiblePages({
        x: scroll.x,
        y: scroll.y,
        ...viewportSize,
      }) ?? pages.getVisiblePages({ x: scroll.x, y: scroll.y, ...viewportSize }, props.viewMode),
    printRect: {
      x,
      y,
      width: Math.max(0, right - x),
      height: Math.max(0, bottom - y),
    },
    rowBreaks: pages.rowBreaks,
    columnBreaks: pages.columnBreaks,
    dragBoundary: pageBoundaryPreview.value,
    dragCorner: pageCornerPreview.value,
    pageLabel: (page) => t("pageLayout.pageNumber", { page }),
    millimetresPerUnit: (pages.printScale * 25.4) / 96,
  };
});
const pageBreakDrag = usePageBreakDrag({
  getState: () => pageView.value,
  getFrame: () => renderFrame.value,
  getSetup: () => pageSetup.value,
  getPagination: () => pagination.value,
  getMergedCells: () => props.sheet.mergedCells,
  getGeometry: () => baseGeometry.value,
  getRows: () => baseRows.value,
  getSurfacePoint: (event) =>
    clientPointToElementSurface(
      { x: event.clientX, y: event.clientY },
      rootRef.value!,
      scale.value,
    ),
  isDisabled: () => props.readOnly || isEditing.value || Boolean(getReferenceEditor()),
  onBeforeStart: () => {
    stopDragSelection();
    stopFormulaReferenceDrag();
    stopDimensionResize();
    stopAxisMoveDrag();
  },
  onPreview: (setup, boundary, corner) => {
    pageSetupDraft.value = setup;
    pageBoundaryPreview.value = boundary;
    pageCornerPreview.value = corner;
  },
  onChange: (setup) => emit("pageSetupChange", setup),
});
const pageMarginDrag = usePageMarginDrag({
  getState: () => pageView.value,
  getFrame: () => renderFrame.value,
  getSetup: () => pageSetup.value,
  getSurfacePoint: (event) =>
    clientPointToElementSurface(
      { x: event.clientX, y: event.clientY },
      rootRef.value!,
      scale.value,
    ),
  isDisabled: () =>
    props.readOnly ||
    (!props.showPageMargins && !props.showPageRulers) ||
    isEditing.value ||
    Boolean(getReferenceEditor()),
  onBeforeStart: () => {
    pageBreakDrag.stop();
    pageMarginDrag.stop();
    stopDragSelection();
    stopFormulaReferenceDrag();
    stopDimensionResize();
    stopAxisMoveDrag();
    return true;
  },
  onPreview: (setup) => {
    pageSetupDraft.value = setup;
  },
  onChange: (setup) => emit("pageSetupChange", setup),
});
function adjustPageMargin(payload: {
  margin: Parameters<typeof adjustSheetPageMargin>[0]["margin"];
  valueMm: number;
}): void {
  if (props.readOnly) return;
  const setup = adjustSheetPageMargin({ setup: pageSetup.value, ...payload });
  if (setup) emit("pageSetupChange", setup);
}
watch(
  () => [
    props.sheet.id,
    props.readOnly,
    props.pageSetup,
    props.sheet.pageSetup,
    props.showPageMargins,
    props.showPageRulers,
    props.showPageWhiteSpace,
  ],
  () => {
    pageBreakDrag.stop();
    pageMarginDrag.stop();
  },
);
watch(
  () => props.viewMode,
  () => {
    pageBreakDrag.stop();
    pageMarginDrag.stop();
    stopDragSelection();
    stopFormulaReferenceDrag();
    stopDimensionResize();
    stopAxisMoveDrag();
  },
  { flush: "sync" },
);
const surfaceRef = ref<InstanceType<typeof SheetSurface>>();
const emptyImageUrls: ReadonlyMap<string, string> = new Map();
const resolvedImageUrls = computed(() => props.imageAssetUrls ?? emptyImageUrls);
const imageLayerRef = computed(() => objectsOverlayRef.value?.imageLayerRef);
const ownedImageLayerRef = computed(() => objectsOverlayRef.value?.ownedImageLayerRef);
const imagePaintStates = shallowRef<{
  standalone?: FloatingImagePaintState;
  owned?: FloatingImagePaintState;
}>({});
const imagePaintRevision = ref(0);
function acceptPicturePaintState(
  layer: "standalone" | "owned",
  state: FloatingImagePaintState,
): void {
  imagePaintStates.value = { ...imagePaintStates.value, [layer]: state };
  imagePaintRevision.value++;
}
const standalonePictures = computed(() => {
  void props.workbookRevision;
  return props.sheet.floatingImages.filter((image) => !isPictureGroup(image));
});
const floatingImageCache = createFloatingImageCanvasCache(() => surfaceRef.value?.invalidate());
const drawingThemeEffects = computed(() => getDrawingThemeEffects(props.theme));
const pictureViewMetrics = computed(() =>
  createPictureViewMetrics(props.sheet, baseGeometry.value, baseRows.value, {
    effectiveRowHeights: effectiveRowHeights.value,
  }),
);
const pictureFrameContext = computed<PictureFrameLayoutContext | undefined>(() => {
  // Paper gaps require a distinct projection; never feed them into continuous metrics.
  if (props.viewMode === "page-layout") return undefined;
  return {
    layout: layout.value,
    metrics: pictureViewMetrics.value,
  };
});
const cropOverlayRef = computed({
  get: () => objectsOverlayRef.value?.cropOverlayRef,
  set: () => undefined,
});
const cropToolbarRef = computed({
  get: () => objectsOverlayRef.value?.cropToolbarRef,
  set: () => undefined,
});
const {
  pictureCrop,
  stopCropPointer,
  finishPictureCrop,
  startPictureCrop,
  openCropContextMenu,
  startPictureCropGesture,
  startPictureShapeAdjustment,
  nudgePictureShapeAdjustment,
  pictureAdjustmentView,
  onPictureCropKeydown,
  cropControls,
  cropToolbarAnchor,
  pictureTransparentColor,
} = useSheetGridPictureEditing({
  getSheet: () => props.sheet,
  getTheme: () => props.theme,
  getGeneration: () => props.pictureOwnerGeneration ?? 0,
  getRevision: () => props.workbookRevision ?? 0,
  isPictureSourceBusy: () => Boolean(props.pictureSourceBusy),
  pictureFrameContext,
  selectedImageIds,
  selectedOwnedPicturePath,
  pictureSelectionReadOnly,
  drawingThemeEffects,
  layout,
  scale,
  headerSize,
  rootRef,
  cropOverlayRef,
  cropToolbarRef,
  resolvedImageUrls,
  floatingImageCache,
  getImageLayer: () => imageLayerRef.value,
  getOwnedImageLayer: () => ownedImageLayerRef.value,
  applyPictureCollectionChange: (roots) => props.applyPictureCollectionChange?.(roots) === true,
  flushPendingEdit,
  focusEditor,
  onImageFeedback: (key) => emit("imageFeedback", key),
});

watch(
  [
    () => props.sheet,
    () => props.sheet.floatingImages,
    pictureViewMetrics,
    () => props.viewMode,
    () => props.workbookRevision,
  ],
  () => {
    imagePaintStates.value = {};
    imagePaintRevision.value++;
  },
  { flush: "sync" },
);
const imagePaintState = computed<FloatingImagePaintState>(() => {
  const states = imagePaintStates.value;
  const cropPreview = pictureCrop.previewRoots.value;
  if (cropPreview)
    return {
      images: cropPreview,
      revision: imagePaintRevision.value,
      effects: drawingThemeEffects.value,
    };
  const originals = props.sheet.floatingImages;
  const usable = (state: FloatingImagePaintState | undefined) =>
    state &&
    state.images.length === originals.length &&
    state.images.every((image, index) => image.id === originals[index]?.id)
      ? state
      : undefined;
  const owned = usable(states.owned),
    standalone = usable(states.standalone);
  return {
    images: originals.map((original, index) => {
      const ownedPreview = owned?.images[index];
      if (ownedPreview && !arePictureObjectsEqual(ownedPreview, original)) return ownedPreview;
      const standalonePreview = standalone?.images[index];
      return standalonePreview && !arePictureObjectsEqual(standalonePreview, original)
        ? standalonePreview
        : original;
    }),
    revision: imagePaintRevision.value,
    effects: drawingThemeEffects.value,
  };
});
const paintSurfaceImages = computed(() => {
  if (!props.sheet.floatingImages.length && !pictureCrop.previewRoots.value) {
    return undefined;
  }
  const state = imagePaintState.value;
  const currentLayout = layout.value;
  const frameContext = pictureFrameContext.value;
  const assetUrls = resolvedImageUrls.value;
  const imageTheme = props.theme;
  const loadingAssetIds = props.loadingImageAssetIds;
  const palette = environment.value;
  const loadingLabel = t("image.loading");
  const unavailableLabel = t("image.assetUnavailable");
  return (context: CanvasRenderingContext2D) =>
    paintFloatingImages(context, {
      state,
      layout: currentLayout,
      frameContext,
      assetUrls,
      loadingAssetIds,
      theme: imageTheme,
      cache: floatingImageCache,
      palette: {
        placeholderBackground: palette.cells.background,
        placeholderStripe: palette.headers.background,
        placeholderBorder: palette.headers.border,
        placeholderText: palette.cells.mutedText,
      },
      loadingLabel,
      unavailableLabel,
    });
});
onBeforeUnmount(() => floatingImageCache.dispose());

const activeCellRect = computed(
  () =>
    layout.value.getCellViewportRect(activeCell.value) ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    },
);
const selectedRangeRects = computed(() =>
  selectedRanges.value.flatMap((range) => layout.value.getRangeFragments(range)),
);

function fitSelectionToViewport(): void {
  const range = selectedRange.value;
  const rect = layout.value.getRangeRect(range);
  if (!rect) return;
  const nextZoom = getSelectionFitZoom({
    selectionRect: rect,
    viewportSize: {
      width: (viewportSize.width + headerSize.value.width) * scale.value,
      height: (viewportSize.height + headerSize.value.height) * scale.value,
    },
    frozenSize: layout.value.frozenSize,
    headerSize: headerSize.value,
  });
  if (nextZoom === undefined) return;
  const sheetId = props.sheet.id;
  emit("update:zoom", nextZoom);
  void nextTick(() => {
    if (props.sheet.id !== sheetId) return;
    updateViewportSize();
    const rows = rowVisibility.value;
    const firstRow = rows.isRowVisible(range.start.row)
      ? range.start.row
      : rows.getNextVisibleRow(range.start.row);
    const lastRow = rows.isRowVisible(range.end.row)
      ? range.end.row
      : rows.getPreviousVisibleRow(range.end.row);
    if (firstRow === null || lastRow === null || firstRow > lastRow) return;
    ensureSelectionVisible({ row: lastRow, column: range.end.column }, "cells");
    ensureSelectionVisible({ row: firstRow, column: range.start.column }, "cells");
    emitViewState();
  });
}
const referenceEditor = computed<FormulaReferenceEditor | null>(() => {
  if (props.referenceEditor?.editingFormula) return props.referenceEditor;
  return editorRef.value?.formulaReferenceEditor ?? null;
});
function getReferenceEditor(): FormulaReferenceEditor | null {
  return referenceEditor.value?.canPickReference() ? referenceEditor.value : null;
}
const formulaReferenceGroups = computed<readonly FormulaReferenceOverlayGroup[]>(() => {
  const editor = referenceEditor.value;
  if (!editor?.editingFormula) return [];
  const groups = new Map<string, { token: FormulaReferenceToken; active: boolean }>();
  for (const token of editor.references) {
    if (token.sheetName && token.sheetName.toLowerCase() !== props.sheet.name.toLowerCase())
      continue;
    const existing = groups.get(token.key);
    if (existing) continue;
    groups.set(token.key, {
      token,
      active: isActiveFormulaReference(editor, token),
    });
  }
  return [...groups.values()].map(({ token, active }) => ({
    key: token.key,
    colorIndex: token.colorIndex,
    rects: layout.value.getRangeFragments({
      start: token.range.start,
      end: {
        row: Math.min(token.range.end.row, geometry.value.rowCount - 1),
        column: Math.min(token.range.end.column, geometry.value.columnCount - 1),
      },
    }),
    active,
  }));
});

function isActiveFormulaReference(
  editor: FormulaReferenceEditor,
  token: FormulaReferenceToken,
): boolean {
  const range = editor.referenceRange;
  if (!editor.referenceActive || !range) return false;
  return (
    Math.min(range.start.row, range.end.row) ===
      Math.min(token.range.start.row, token.range.end.row) &&
    Math.max(range.start.row, range.end.row) ===
      Math.max(token.range.start.row, token.range.end.row) &&
    Math.min(range.start.column, range.end.column) ===
      Math.min(token.range.start.column, token.range.end.column) &&
    Math.max(range.start.column, range.end.column) ===
      Math.max(token.range.start.column, token.range.end.column)
  );
}
const activeCellOutlineRects = computed(() =>
  layout.value.getRangeFragments(
    layout.value.getMergedRangeAt(activeCell.value) ?? {
      start: activeCell.value,
      end: activeCell.value,
    },
  ),
);
const activeCellLabel = computed(() => getCellAddressLabel(activeCell.value));
const activeCellDisplayValue = computed(() => {
  void props.workbookRevision;
  return getCellContent(props.sheet, activeCell.value)?.kind === "image"
    ? t("image.cellAlt")
    : formatCellValueForGrid(
        sheetEvaluator.value.getComputedValue(activeCell.value),
        display.value.getCellStyle(activeCell.value),
        locale.value,
        props.dateSystem,
      );
});
const activeCellEditorStyle = computed(() => {
  void props.workbookRevision;
  return getCellEditorStyle(
    display.value.getCellStyle(activeCell.value),
    sheetEvaluator.value.getComputedValue(activeCell.value),
    isEditing.value ? editingValue.value : activeCellDisplayValue.value,
  );
});
const activeCellEditorFrameStyle = computed(() => {
  void props.workbookRevision;
  return getCellEditorFrameStyle(display.value.getCellStyle(activeCell.value));
});
const activeCellWrapText = computed(() => {
  void props.workbookRevision;
  return isCellTextWrapped(display.value.getCellStyle(activeCell.value));
});
const browserClipboard = createBrowserGridClipboardPort();
const {
  canPasteFormats,
  clipboardMode,
  clipboardRange,
  cutDisabledReason,
  pasteSpecialDialogOpen,
  getPasteSpecialContext,
  requestPasteSpecialDialog,
  closePasteSpecialDialog,
  clearPendingClipboard,
  copySelection,
  cutSelection,
  onCopy,
  onCut,
  onPaste,
  pasteSelection,
  pasteSpecial,
  pasteCapturedText,
  pasteFormatsSelection,
  pasteValuesSelection,
} = useGridClipboard({
  clipboardPort: browserClipboard,
  onReadTransfer: (transfer) => {
    floatingClipboard.observeTransfer(transfer);
    ownedClipboard.observeTransfer(transfer, ownedClipboard.getIdentity());
  },
  capturePreparedSelection: () => props.captureClipboardCopy?.(),
  onPreparedSelection: () => {
    floatingClipboard.clear();
    ownedClipboard.clear();
  },
  onPasteTransfer: (transfer, target, kind) => {
    const identity = ownedClipboard.getIdentity();
    if (!identity || transfer.localToken !== identity.token) return false;
    if (kind !== "all") {
      emit("imageFeedback", "clipboard.pasteRejected");
      return true;
    }
    return ownedClipboard.paste(target.active, transfer);
  },
  onPasteImage: (transfer, targetSelection) => {
    floatingClipboard.observeTransfer(transfer);
    const address = targetSelection.active;
    const mode = getCellContent(props.sheet, address)?.kind === "image" ? "cell" : "floating";
    if (transfer.floatingImage)
      floatingClipboard.paste(
        transfer.floatingImage,
        mode,
        address,
        transfer.floatingImages,
        transfer.localToken,
      );
    else if (transfer.imageFile)
      props.actions.pictures.pasteImageFile(transfer.imageFile, mode, address);
  },
  onReadUnavailable: (targetSelection) =>
    ownedClipboard.paste(targetSelection.active) ||
    floatingClipboard.pastePending(targetSelection.active),
  getSheet: () => props.sheet,
  getWorkbook: () => props.workbook,
  resolveSheetName: (sheetId) => props.workbook?.sheets.get(sheetId)?.name,
  getEvaluator: () => sheetEvaluator.value,
  getSelection: () => selection.value,
  getRevision: () => props.workbookRevision ?? 0,
  isEditing: () => isEditing.value,
  isComposing: () => isComposing.value,
  onPaste: (payload) => {
    const result = props.applyPaste?.(payload) ?? {
      ok: false,
      reason: "pasteRejected" as const,
    };
    if (!result.ok) return result;
    ensureGridExtentContains(payload.plan.range.end);
    setSelection(
      {
        active: { ...payload.plan.anchor },
        anchor: { ...payload.plan.range.start },
        focus: { ...payload.plan.range.end },
        mode: "cells",
      },
      payload.plan.range.end,
    );
    return result;
  },
  onFeedback: (message) => {
    emit("clipboardFeedback", message);
  },
});
const floatingClipboard = useFloatingImageClipboard({
  getSelectedImages: () => {
    if (!selectedImageIds.value.length) return undefined;
    const members = props.sheet.floatingImages.filter((image) =>
      selectedImageIds.value.includes(image.id),
    );
    if (members.length !== selectedImageIds.value.length) return null;
    return captureFloatingImageGroup(members, layout.value);
  },
  onPasteMany: props.actions.pictures.pasteFloatingImages,
  onMoveMany: (images) => props.applyFloatingImageMove?.(images) === true,
  getSheet: () => props.sheet,
  getRevision: () => props.workbookRevision ?? 0,
  clipboardPort: browserClipboard,
  onCopy: () => {
    emit("clipboardCopy");
    clearPendingClipboard();
    ownedClipboard.clear();
  },
  onFeedback: (key) => emit("imageFeedback", key),
  onPaste: props.actions.pictures.pasteFloatingImage,
  onMove: (image) => props.applyFloatingImageMove?.([image]) === true,
});
const ownedClipboard = useOwnedPictureClipboard({
  getSheet: () => props.sheet,
  getRevision: () => props.workbookRevision ?? 0,
  getOwnerGeneration: () => props.pictureOwnerGeneration ?? 0,
  getFrameContext: () => pictureFrameContext.value,
  clipboardPort: browserClipboard,
  execute: (roots) => props.applyPictureCollectionChange?.(roots) === true,
  onCopy: () => {
    emit("clipboardCopy");
    clearPendingClipboard();
    floatingClipboard.clear();
  },
  onFeedback: (key) => emit("imageFeedback", key),
});
watch(
  () => props.sheet,
  () => {
    floatingClipboard.clearCut();
    ownedClipboard.clearCut();
  },
  { flush: "sync" },
);
const clipboardRangeRects = computed(() =>
  clipboardRange.value ? layout.value.getRangeFragments(clipboardRange.value) : [],
);

const {
  state: fillSession,
  pendingContextFill,
  handlePoint: fillHandlePoint,
  handleStyle: fillHandleStyle,
  optionsPosition: fillOptionsPosition,
  previewRects: fillPreviewRects,
  previewLabel: fillPreviewLabel,
  start: startFillDrag,
  doubleClick: doubleClickFill,
  clearContextFill,
  completeContextFill,
  selectMode: selectFillMode,
  fillSelection,
} = useSheetAutoFill({
  getSheet: () => props.sheet,
  getWorkbook: () => props.workbook,
  getLocale: () => locale.value,
  getEvaluator: () => sheetEvaluator.value,
  getRevision: () => props.workbookRevision ?? 0,
  getRange: () => selectedRange.value,
  getCanFill: () =>
    Boolean(props.applyFill) &&
    !props.shapeCreationRequest &&
    !selectionReadOnly.value &&
    !isEditing.value &&
    !isComposing.value &&
    !props.formatPainterActive &&
    !getReferenceEditor() &&
    !selectedImageId.value &&
    !dimensionResize.value &&
    !freezeDragging.value &&
    !splitDragging.value &&
    !axisMoveDrag.value &&
    !isMultiRange.value &&
    getSelectionMode(selection.value) === "cells",
  getLayout: () => layout.value,
  getHeaderSize: () => headerSize.value,
  getRoot: () => rootRef.value,
  getScroller: () => scrollerRef.value,
  getViewportSize: () => viewportSize,
  getScale: () => scale.value,
  getFrozenOffset: () => ({ x: layout.value.frozenSize.width, y: layout.value.frozenSize.height }),
  getContentRowCount: () => contentExtent.value.rowCount,
  getCellAtClientPoint,
  apply: (request) => props.applyFill?.(request) ?? { ok: false, reason: "failed" },
  onBeforeStart: () => {
    stopDragSelection();
    stopFormulaReferenceDrag();
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  onResult: (range, _source, visibleAddress) => {
    clearPendingClipboard();
    ensureGridExtentContains(range.end);
    setSelection(
      {
        active: selection.value.active,
        anchor: range.start,
        focus: range.end,
        mode: "cells",
      },
      visibleAddress,
    );
  },
  onFeedback: (feedback) => emit("fillFeedback", feedback),
  onEndSession: () => emit("endFill"),
  onEnsureGridExtentContains: ensureGridExtentContains,
  onEnsureGridExtentCoversViewport: ensureGridExtentCoversViewport,
  onScrollPositionChange: (position) => {
    scrollPosition.x = position.x;
    scrollPosition.y = position.y;
    emitViewState();
  },
  focusGrid: focusEditor,
});

const {
  expandFloatingImageSelection,
  selectFloatingImage,
  selectOwnedPicturePath,
  deleteOwnedPicture,
  ungroupOwnedPicture,
  formatOwnedPicture,
  requestPictureSourceAction,
  requestOwnedPictureCopy,
  requestOwnedPicturePaste,
  requiresOwnedClipboard,
  currentOwnedClipboardPaths,
  deleteSelectedFloatingImage,
  convertSelectedFloatingImageToCell,
} = useSheetGridPictureSelection({
  getSheet: () => props.sheet,
  getPictureFrameContext: () => pictureFrameContext.value,
  selectedImageId,
  selectedImageIds,
  selectedOwnedPicturePath,
  getActiveCell: () => activeCell.value,
  setActiveCell: (address) => setActiveCell(address),
  isEditing: () => isEditing.value,
  isComposing: () => isComposing.value,
  isReadOnly: () => Boolean(props.readOnly),
  isPictureSourceBusy: () => Boolean(props.pictureSourceBusy),
  isPictureSelectionReadOnly: () => pictureSelectionReadOnly.value,
  isPictureLayerReadOnly: () => pictureLayerReadOnly.value,
  isPictureCropActive: () => pictureCrop.active.value,
  finishPictureCrop,
  finishEdit: (destination, restoreFocus) => finishEdit(destination, restoreFocus),
  stopDragSelection,
  clearContextMenus: () => {
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  focusEditor,
  floatingClipboard,
  ownedClipboard,
  pasteSelection,
  applyOwnedPictureDelete: () => props.applyOwnedPictureDelete,
  applyPictureUngroup: () => props.applyPictureUngroup,
  applyPictureToCell: () => props.applyPictureToCell,
  onDeleteFloatingImages: props.actions.pictures.deleteFloatingImages,
  onDeleteFloatingImage: props.actions.pictures.deleteFloatingImage,
  onConvertFloatingImageToCell: (id) => emit("convertFloatingImageToCell", id),
  onFormatOwnedPicture: props.actions.pictures.formatOwnedPicture,
  onPictureSourceAction: props.actions.pictures.pictureSourceAction,
  onImageFeedback: (key) => emit("imageFeedback", key),
});

const {
  onImageCopy,
  onImageCut,
  requestFloatingImageCopy,
  requestFloatingImagePaste,
  onImagePaste,
} = useSheetGridPictureClipboard({
  getSheet: () => props.sheet,
  getWorkbookRevision: () => props.workbookRevision,
  getPictureOwnerGeneration: () => props.pictureOwnerGeneration,
  getPictureFrameContext: () => pictureFrameContext.value,
  getActiveCell: () => activeCell.value,
  getSelectedImageId: () => selectedImageId.value,
  isEditing: () => isEditing.value,
  isComposing: () => isComposing.value,
  getEditingValue: () => editingValue.value,
  isPictureCropActive: () => pictureCrop.active.value,
  finishPictureCrop,
  isPictureSelectionReadOnly: () => pictureSelectionReadOnly.value,
  isPictureLayerReadOnly: () => pictureLayerReadOnly.value,
  requiresOwnedClipboard,
  currentOwnedClipboardPaths,
  browserClipboard,
  floatingClipboard,
  ownedClipboard,
  clearPendingClipboard,
  setActiveCell: (address) => setActiveCell(address),
  pasteSelection,
  pasteCapturedText,
  finishEdit: (destination, restoreFocus) => finishEdit(destination, restoreFocus),
  onEditorInput,
  focusEditor,
  onPasteImageFile: props.actions.pictures.pasteImageFile,
  onImageFeedback: (key) => emit("imageFeedback", key),
  onClipboardFeedback: (message) => emit("clipboardFeedback", message),
});

watch(
  [
    () => props.sheet,
    () => props.sheet.floatingImages,
    pictureViewMetrics,
    () => props.viewMode,
    () => props.workbookRevision,
  ],
  ([sheet], [previousSheet]) => {
    if (sheet !== previousSheet) {
      selectedImageIds.value = [];
      selectedImageId.value = null;
      selectedOwnedPicturePath.value = null;
      return;
    }
    const path = selectedOwnedPicturePath.value;
    if (path) {
      try {
        const context = pictureFrameContext.value;
        if (
          !context ||
          !resolveOwnedPictureNode(props.sheet.floatingImages, path, context)?.visible
        )
          selectedOwnedPicturePath.value = null;
      } catch {
        selectedOwnedPicturePath.value = null;
      }
    }
    selectedImageIds.value = expandFloatingImageSelection(selectedImageIds.value);
    if (!props.sheet.floatingImages.some((image) => image.id === selectedImageId.value))
      selectedImageId.value = null;
  },
  { flush: "sync" },
);

const {
  normalizeSelectionForSheet,
  areSelectionsEqual,
  setSelection,
  setActiveCell,
  stopFormulaReferenceDrag,
  finishEdit,
  cancelEdit,
  onEditorBlur,
  handleReferenceKeydown,
  getNextVisibleColumn,
  navigateToCell,
  navigateToRange,
  navigateToRanges,
  moveSelection,
  moveToDataEdge,
  moveToSheetEdge,
  moveByPage,
  smartSelectAll,
  selectAxisSpan,
  onDimensionResizeRequest,
  onDimensionResizeStart,
  onGridKeydown,
  onCellMouseDown,
  selectAxis,
  onColumnHeaderSelect,
  onRowHeaderSelect,
} = useSheetGridSelectionAndNavigation({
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
  getReferenceEditor,
  editSession,
  formulaReferenceRange,
  setFormulaReferenceDragEditor: (editor) => {
    formulaReferenceDragEditor = editor;
  },
  isEditing,
  isComposing,
  hasActiveDimensionResize: () => Boolean(dimensionResize.value),
  hasPendingClipboardRange: () => Boolean(clipboardRange.value),
  hasActiveTransparentColor: () => Boolean(pictureTransparentColor.session.value),
  cancelTransparentColor: () => pictureTransparentColor.cancel(),
  hasActivePictureCrop: () => pictureCrop.active.value,
  onPictureCropKeydown,
  dimensionReadOnly,
  ensureGridExtentContains,
  ensureSelectionVisible,
  emitViewState,
  focusEditor,
  finishCellEdit,
  cancelCellEdit,
  onCellEditorBlur,
  deferSelectionWhileComposing,
  stopDragSelection,
  startDragSelection,
  stopFormulaReferenceDragInternal,
  startFormulaReferenceDrag,
  requestDimensionResize,
  startDimensionResize,
  stopDimensionResize,
  clearPendingClipboard,
  handleHistoryShortcut: (event) => handleHistoryShortcut(event),
  onCancelFormatPainter: props.actions.cells.cancelFormatPainter,
});

const {
  isAxisIndexSelected,
  openAxisContextMenu,
  getAxisMaximum,
  requestAxisInsert,
  requestAxisInsertion,
  requestAxisDelete,
  requestAxisResize,
  requestAxisClear,
  closeAxisContextMenu,
  openCellContextMenu,
  openActiveCellContextMenu,
  requestCellClipboard,
  requestAxisClipboard,
  requestContextAction,
  requestCellImageAction,
  hyperlinkEditDisabled,
  requestCellHyperlink,
  requestCellNote,
  requestCellClear,
  contextPivotDetails,
  contextPivotGroup,
  requestPivotGroup,
  requestPivotDetails,
  closeCellContextMenu,
} = useSheetGridContextMenus({
  axisContextMenu,
  cellContextMenu,
  getSheet: () => props.sheet,
  isReadOnly: () => Boolean(props.readOnly),
  selection,
  selectedRange,
  activeCell,
  activeCellRect,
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
  selectAxis,
  setActiveCell,
  focusEditor,
  clearPendingClipboard,
  clearFloatingClipboard: () => floatingClipboard.clear(),
  cutSelection,
  copySelection,
  pasteSelection,
  pasteValuesSelection,
  pasteFormatsSelection,
  openPasteSpecial: () => {
    requestPasteSpecialDialog();
  },
  openImagePreview,
  onInsertAxis: props.actions.cells.insertAxis,
  onDeleteAxis: props.actions.cells.deleteAxis,
  onResizeDimension: props.actions.cells.resizeDimension,
  onClearCells: props.actions.cells.clearCells,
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

function onCornerClick(): void {
  selectAxis("all", { row: 0, column: 0 }, false);
}

function onAutoFitAxis(axis: SheetDimensionAxis, index: number): void {
  if (dimensionReadOnly(axis)) return;
  const mode = getSelectionMode(selection.value);
  const currentRange = selectedRange.value;
  const inAxisSelection =
    mode === (axis === "row" ? "rows" : "columns") &&
    (axis === "row"
      ? index >= currentRange.start.row && index <= currentRange.end.row
      : index >= currentRange.start.column && index <= currentRange.end.column);
  const startIndex = inAxisSelection
    ? axis === "row"
      ? currentRange.start.row
      : currentRange.start.column
    : index;
  const endIndex = inAxisSelection
    ? axis === "row"
      ? currentRange.end.row
      : currentRange.end.column
    : index;
  const range: CellRange =
    axis === "column"
      ? {
          start: { row: 0, column: startIndex },
          end: { row: Math.max(0, contentExtent.value.rowCount - 1), column: endIndex },
        }
      : {
          start: { row: startIndex, column: 0 },
          end: { row: endIndex, column: Math.max(0, contentExtent.value.columnCount - 1) },
        };
  const fitInput = {
    sheet: props.sheet,
    range,
    getComputedValue: sheetEvaluator.value.getComputedValue,
    formatPresentation: (
      address: CellAddress,
      cell: import("@sheetcraft/core/workbook").Cell,
      value: import("@sheetcraft/core/formula").FormulaValue,
    ) =>
      getCellValuePresentationForGrid(
        value,
        display.value.getCellStyle(address),
        locale.value,
        props.dateSystem,
        cell.content,
      ),
    getCellStyle: (address: CellAddress) => display.value.getCellStyle(address),
    measurer: browserCellTextMeasurer,
  };
  const fitted =
    axis === "column" ? getAutoFitColumnWidths(fitInput) : getAutoFitRowHeights(fitInput);
  for (const [targetIndex, size] of fitted) {
    props.actions.cells.resizeDimension({ axis, index: targetIndex, size });
  }
}

const selectionBorderDrag = useSelectionBorderDrag({
  getFrame: () => renderFrame.value,
  getLayout: () => layout.value,
  getSelectionRange: () => selectedRange.value,
  getCellAtClientPoint,
  canMoveSelection: () =>
    !selectionReadOnly.value &&
    !props.formatPainterActive &&
    !getReferenceEditor() &&
    !selectedImageId.value &&
    !dimensionResize.value &&
    !freezeDragging.value &&
    !splitDragging.value &&
    !axisMoveDrag.value &&
    !isMultiRange.value &&
    getSelectionMode(selection.value) === "cells",
  hasFillHandle: () => Boolean(fillHandlePoint.value),
  onBeforeStart: () => {
    stopDragSelection();
    stopFormulaReferenceDrag();
    axisContextMenu.value = undefined;
    cellContextMenu.value = undefined;
  },
  onCommit: (payload) => {
    clearPendingClipboard();
    props.actions.cells.moveSelectionRange(payload);
    setSelection(
      {
        active: { ...payload.target.start },
        anchor: { ...payload.target.start },
        focus: { ...payload.target.end },
        mode: "cells",
      },
      payload.target.start,
    );
  },
});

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
  headerQuickToolsEnabled,
  quickToolsAvailable,
  quickToolsGutter,
  rowOutlineGutter,
  columnOutlineHeaderHeight,
  showHeaders: () => props.showHeaders,
  highlightEnabled: () => props.highlightEnabled,
  highlightColor: () => props.highlightColor,
  isEditing,
  isComposing,
  getReferenceEditor,
  activeCellOutlineRects,
  selectedRangeRects,
  formulaReferenceGroups,
  clipboardRangeRects,
  clipboardMode,
  fillPreviewRects,
  selectionBorderPreviewRange: selectionBorderDrag.previewRange,
  axisOperationPreview,
  auditArrows: computed(() => props.auditArrows ?? []),
  getSpillRegion: (address) => props.evaluator?.getSpillRegion?.(address),
  axisMoveDrag,
  dimensionResize,
  onRowHeaderSelect: (payload) => onRowHeaderSelect(payload),
  onColumnHeaderSelect: (payload) => onColumnHeaderSelect(payload),
  onCornerClick: () => onCornerClick(),
  onDimensionResizeStart: (axis, payload) => onDimensionResizeStart(axis, payload),
  onDimensionResizeRequest: (axis, payload) => onDimensionResizeRequest(axis, payload),
  onAutoFitAxis,
  onQuickInsert: (axis, payload) => onQuickInsert(axis, payload),
  onQuickInsertHover: (axis, payload) => onQuickInsertHover(axis, payload),
  onAxisDragStart: (axis, payload) => onAxisDragStart(axis, payload),
  openAxisContextMenu: (axis, index, clientX, clientY, trigger) =>
    openAxisContextMenu(axis, index, clientX, clientY, trigger),
  getSurfacePoint: (event) => surfacePoint(event),
});
const notePreviewRefs = ref<(InstanceType<typeof SheetNotePreviewType> | null)[]>([]);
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
  isAxisMoveDragActive: () => Boolean(axisMoveDrag.value?.active),
  getSelectionBorderCursor: () => selectionBorderDrag.cursor.value,
  hoverSelectionBorder: (point) => selectionBorderDrag.hoverBorder(point),
  clearSelectionBorderHover: () => selectionBorderDrag.clearHover(),
  startSelectionBorderDrag: (point, event) => selectionBorderDrag.onPointerDown(point, event),
  getOwnedImageLayer: () => ownedImageLayerRef.value,
  getImageLayer: () => imageLayerRef.value,
  isFormatPainterActive: () => Boolean(props.formatPainterActive),
  getReferenceEditor: () => getReferenceEditor(),
  hasActiveShapeTextEdit: () =>
    Boolean(props.shapeTextEditSnapshot && props.shapeTextEditCallbacks?.isActive()),
  commitShapeTextEdit: () => props.shapeTextEditCallbacks?.commit() ?? true,
  flushPendingEquationEdit,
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
    onCellMouseDown(address, event);
  },
  onCellDoubleClick,
  openCellContextMenu: (address, event) => openCellContextMenu(address, event),
  onEditorKeydown: (event) => onEditorKeydown(event),
  onOpenHyperlink: props.actions.links.openHyperlink,
  isNotePreviewDisabled: () => Boolean(props.notePreviewDisabled),
  getShowActiveNote: () => Boolean(props.showActiveNote),
  getShowAllNotes: () => Boolean(props.showAllNotes),
  getHiddenNoteKeys: () => props.hiddenNoteKeys,
  getNoteDraft: () => props.noteDraft,
  isEditing: () => isEditing.value,
  isSelectionDragging: () => selectionDragging.value,
  isFreezeDragging: () => freezeDragging.value,
  hasContextMenuOpen: () => Boolean(cellContextMenu.value || axisContextMenu.value),
  isTransparentColorActive: () => Boolean(pictureTransparentColor.session.value),
  cancelTransparentColor: () => pictureTransparentColor.cancel(),
  isPictureCropActive: () => pictureCrop.active.value,
  finishPictureCrop: () => finishPictureCrop(),
  notePreviewRefs,
});

function onCellDoubleClick(address: CellAddress, event: MouseEvent): void {
  // Formula reference picking owns grid gestures while a formula editor is active.
  if (getReferenceEditor()) return;
  const content = getCellContent(props.sheet, address);
  if (content?.kind === "image") {
    event.preventDefault();
    openImagePreview({
      ...content.image,
      ...(isFramedCellImage(content.image)
        ? { frameSource: captureCellPictureSourcePresentation(content.image) }
        : {}),
    });
    return;
  }
  if (isComposing.value) return;
  const pivot = props.sheet.pivotTables?.find((table) => isPivotValueCell(table, address));
  if (pivot) {
    event.preventDefault();
    props.actions.pivots.showPivotDetails(pivot.id, address);
    return;
  }
  if (props.readOnly && (!props.sheet.properties.protected || !canEditCell(props.sheet, address))) {
    props.actions.cells.unlockRange({ start: address, end: address });
    return;
  }
  if (isComposing.value) {
    return;
  }
  if (!areCellAddressesEqual(activeCell.value, address)) {
    setActiveCell(address, false);
  }
  beginEdit("append", "", event.clientX);
}

function getPictureSelectionFocusTarget(ids: readonly string[], owner: Sheet): HTMLElement | null {
  if (
    props.sheet !== owner ||
    isEditing.value ||
    isComposing.value ||
    pictureCrop.active.value ||
    pictureSelectionReadOnly.value ||
    selectedOwnedPicturePath.value ||
    !ids.length ||
    ids.length !== selectedImageIds.value.length ||
    !ids.every((id, index) => selectedImageIds.value[index] === id)
  )
    return null;
  // Resolve inside this Grid only. Both kinds already route Delete, arrows and
  // clipboard commands to the full picture selection, unlike the cell editor.
  const candidates = rootRef.value?.querySelectorAll<HTMLElement>(
    "[data-owned-picture-selected]:not([data-passive-outline]), [data-floating-image-selected]",
  );
  return (
    Array.from(candidates ?? []).find((target) =>
      ids.some(
        (id) =>
          target.dataset.floatingImageId === id ||
          target.dataset.ownedPicturePath === JSON.stringify([id]),
      ),
    ) ?? null
  );
}

function handleHistoryShortcut(event: KeyboardEvent): boolean {
  if (isEditing.value) {
    return false;
  }
  const action = getWorkbookHistoryShortcut(event, {
    allowEditableTarget: true,
  });
  if (!action) return false;
  const pictureTarget =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>(
          "[data-owned-picture-selected], [data-floating-image-selected]",
        )
      : null;
  const focusedPicture = pictureTarget?.contains(document.activeElement) ? pictureTarget : null;
  const owner = props.sheet,
    generation = props.pictureOwnerGeneration;
  event.preventDefault();
  clearPendingClipboard();
  if (action === "undo") props.actions.workbook.undo();
  else props.actions.workbook.redo();
  if (focusedPicture) {
    const roots = owner.floatingImages;
    restoreFocusAfterRemount(
      focusedPicture,
      () =>
        selectedImageIds.value.length
          ? getPictureSelectionFocusTarget(selectedImageIds.value, owner)
          : rootRef.value?.querySelector<HTMLElement>("textarea.cell-editor"),
      // Undoing Group/Ungroup removes selected overlays. Keep the next shortcut in
      // Grid without stealing focus from a newer control or text editor.
      () =>
        props.sheet === owner &&
        props.pictureOwnerGeneration === generation &&
        owner.floatingImages === roots &&
        !isEditing.value &&
        !isComposing.value &&
        !pictureCrop.active.value &&
        !!rootRef.value?.isConnected,
    );
  }
  return true;
}

function traverseSelection(
  key: "Enter" | "Tab",
  reverse: boolean,
  commitEdit: boolean,
  finishOptions: CellEditFinishOptions = {},
): void {
  if (!isSingleLogicalCellSelection(selection.value, props.sheet.mergedCells)) {
    const direction =
      key === "Tab"
        ? reverse
          ? "backward-row"
          : "forward-row"
        : reverse
          ? "backward-column"
          : "forward-column";
    const destination = moveActiveCellWithinSelection(selection.value, direction, {
      isRowVisible: (row) => navigationRows.value.isRowVisible(row),
      getNextVisibleRow: (row) => navigationRows.value.getNextVisibleRow(row),
      getPreviousVisibleRow: (row) => navigationRows.value.getPreviousVisibleRow(row),
      isColumnVisible: (column) => navigationColumns.value.isColumnVisible(column),
      getNextVisibleColumn: (column) => getNextVisibleColumn(column, 1),
      getPreviousVisibleColumn: (column) => getNextVisibleColumn(column, -1),
    });
    if (commitEdit) {
      finishEdit(destination, true, finishOptions);
    } else {
      setSelection(destination);
    }
    return;
  }

  if (key === "Tab" && !reverse && requestTableExpansion(commitEdit, finishOptions)) return;

  moveSelection(
    key === "Tab" ? { columns: reverse ? -1 : 1 } : { rows: reverse ? -1 : 1 },
    commitEdit,
    false,
    finishOptions,
  );
}

function requestTableExpansion(commitEdit: boolean, finishOptions: CellEditFinishOptions): boolean {
  const address = activeCell.value;
  const table = (props.sheet.tables ?? []).find(
    (entry) =>
      address.row >= entry.range.start.row &&
      address.row <= entry.range.end.row &&
      address.column >= entry.range.start.column &&
      address.column <= entry.range.end.column,
  );
  if (!table) return false;
  const lastDataRow = table.range.end.row - (table.totalRow ? 1 : 0);
  if (address.row !== lastDataRow || address.column !== table.range.end.column) return false;
  if (commitEdit && !finishEdit(undefined, true, finishOptions)) return true;
  const range = {
    start: { ...table.range.start },
    end: { ...table.range.end, row: table.range.end.row + 1 },
  };
  const next = { row: lastDataRow + 1, column: table.range.start.column };
  props.actions.data.tableExpandRequest({ tableId: table.id, range, next });
  const expanded = (props.sheet.tables ?? []).some(
    (entry) => entry.id === table.id && entry.range.end.row >= range.end.row,
  );
  if (expanded) setActiveCell(next);
  return true;
}

const editorDefinedNames = computed(() => {
  void props.workbookRevision;
  return (
    props.definedNames ??
    [...(props.workbook?.definedNames.values() ?? [])].map((definition) => definition.name)
  );
});
const editorTableNames = computed(() => {
  void props.workbookRevision;
  return props.tableNames ?? (props.sheet.tables ?? []).map((table) => table.name);
});
const sheetName = computed(() => {
  void props.workbookRevision;
  return props.sheet.name;
});
const sheetPageDecoration = computed(() => {
  void props.workbookRevision;
  return props.sheet.pageDecoration;
});
const sheetPivotTables = computed(() => {
  void props.workbookRevision;
  return props.sheet.pivotTables;
});
const pivotFiltersDisabled = computed(() => {
  void props.workbookRevision;
  return Boolean(
    props.readOnly &&
    (!props.sheet.properties.protected || !canUseSheetPermission(props.sheet, "pivotTables")),
  );
});
const sheetFilter = computed(() => {
  void props.workbookRevision;
  return props.sheet.filter;
});
const sheetOutlineGroups = computed(() => {
  void props.workbookRevision;
  return props.sheet.outlineGroups ?? [];
});
const contextMenuHasHyperlink = computed(() => {
  void props.workbookRevision;
  return Boolean(
    cellContextMenu.value && getCellHyperlink(props.sheet, cellContextMenu.value.address),
  );
});
const contextMenuHasNote = computed(() => {
  void props.workbookRevision;
  if (!cellContextMenu.value) return false;
  return Boolean(
    props.sheet.cells.get(
      `${cellContextMenu.value.address.row}:${cellContextMenu.value.address.column}`,
    )?.note,
  );
});
const contextMenuComments = computed(() => {
  void props.workbookRevision;
  if (!cellContextMenu.value) return undefined;
  return props.sheet.cells.get(
    `${cellContextMenu.value.address.row}:${cellContextMenu.value.address.column}`,
  )?.threadedComments;
});
const contextMenuHasComment = computed(() => Boolean(contextMenuComments.value?.length));
const contextMenuCommentResolved = computed(() => {
  const comments = contextMenuComments.value;
  if (!comments?.length) return false;
  const root = comments.find((comment) => !comment.parentId) ?? comments[0];
  return Boolean(root?.done);
});
function requestCellComment(action: "new" | "reply" | "resolve" | "delete"): void {
  const address = cellContextMenu.value?.address;
  if (!address) return;
  closeCellContextMenu(false);
  const target = { ...address };
  if (action === "new") emit("newComment", target);
  else if (action === "reply") emit("replyComment", target);
  else if (action === "resolve") emit("toggleCommentResolved", target);
  else emit("deleteComment", target);
}
const commentAnchorRect = computed(() => {
  if (!props.commentAnchorAddress) return undefined;
  const address = renderFrame.value.layout.getAnchorForAddress(props.commentAnchorAddress);
  const cellRect = renderFrame.value.layout.getCellViewportRect(address);
  if (!cellRect) return undefined;
  return {
    x: (renderFrame.value.body.x + cellRect.x) * scale.value,
    y: (renderFrame.value.body.y + cellRect.y) * scale.value,
    width: cellRect.width * scale.value,
    height: cellRect.height * scale.value,
  };
});
const commentAnchorStyle = computed(() => {
  const rect = commentAnchorRect.value;
  if (!rect) return undefined;
  const maxWidth = Math.max(360, viewportSize.width * scale.value);
  const left = Math.max(8, Math.min(rect.x + rect.width + 8, maxWidth - 348));
  const top = Math.max(8, rect.y);
  return {
    position: "absolute" as const,
    left: `${left}px`,
    top: `${top}px`,
    zIndex: 45,
  };
});
const contextMenuImageConversionDisabled = computed(() => {
  void props.workbookRevision;
  const imageAddress = cellContextMenu.value?.imageAddress;
  return (
    pictureLayerReadOnly.value ||
    !imageAddress ||
    !canEditRange(
      props.sheet,
      expandSelectionToMergedCellRanges(
        { start: imageAddress, end: imageAddress },
        props.sheet.mergedCells,
      ),
    )
  );
});

const onEditorKeydown = createSheetGridEditorKeydownHandler({
  rowHeaderWidth: ROW_HEADER_WIDTH,
  getSheet: () => props.sheet,
  getSelection: () => selection.value,
  getSelectionRanges: () => selectedRanges.value,
  getSelectedRange: () => selectedRange.value,
  getActiveCell: () => activeCell.value,
  getLayout: () => layout.value,
  getRenderFrame: () => renderFrame.value,
  getRootElement: () => rootRef.value,
  getScale: () => scale.value,
  isEditing: () => isEditing.value,
  getEditEntryMode: () => editEntryMode.value,
  setEditEntryMode,
  isComposing: () => isComposing.value,
  isReadOnly: () => Boolean(props.readOnly),
  isCellReadOnly: () => cellReadOnly.value,
  isSelectionReadOnly: () => selectionReadOnly.value,
  isFormatPainterActive: () => Boolean(props.formatPainterActive),
  isFlashFillBlocked: () =>
    Boolean(props.formatPainterActive) ||
    Boolean(getReferenceEditor()) ||
    Boolean(selectedImageId.value) ||
    Boolean(dimensionResize.value) ||
    Boolean(freezeDragging.value) ||
    Boolean(axisMoveDrag.value),
  editSession,
  getEditingValue: () => editingValue.value,
  setEditingValue: (value) => {
    editingValue.value = value;
  },
  insertEditorLineBreak: () => {
    editorRef.value?.insertLineBreak();
  },
  insertEditorText: (text) => {
    editorRef.value?.insertText(text);
  },
  handleHistoryShortcut,
  handleReferenceKeydown,
  openActiveCellContextMenu,
  openAxisContextMenu,
  beginEdit,
  cancelEdit,
  traverseSelection,
  moveSelection,
  moveToDataEdge,
  moveToSheetEdge,
  moveByPage,
  smartSelectAll,
  selectAxisSpan,
  selectAxis,
  fillSelection,
  clearPendingClipboard,
  onOpenHyperlink: props.actions.links.openHyperlink,
  onChooseFromColumn: (range) =>
    props.actions.cells.contextAction({ action: { type: "chooseFromColumn" }, range }),
  hasValidationDropdown: () => Boolean(props.validationInfo?.values.length),
  openValidationDropdown: () => dataControlsRef.value?.openValidationDropdown() ?? false,
  openFilterDropdownAtActiveCell: () =>
    dataControlsRef.value?.openFilterDropdownAtActiveCell() ?? false,
  onFormatPainterTarget: props.actions.cells.formatPainterTarget,
  onUnlockRange: props.actions.cells.unlockRange,
  onFlashFill: props.actions.data.flashFill,
  onClearCells: props.actions.cells.clearCells,
  onClearSelections: props.actions.cells.clearSelections,
  onEditNote: props.actions.notes.edit,
  onFillSelectionRange: () => {
    finishEdit(selection.value, true, {
      fillSelection: !isSingleLogicalCellSelection(selection.value, props.sheet.mergedCells),
    });
  },
  onInsertDateTime: (kind) => {
    const text = formatShortcutDateTime(kind);
    clearPendingClipboard();
    props.actions.cells.commitCell({
      sheetId: props.sheet.id,
      address: { ...activeCell.value },
      input: text,
    });
  },
  onAutoSum: props.actions.data.autoSum,
  onToggleStyle: props.actions.cells.toggleStyle,
  onToggleFilter: props.actions.data.toggleFilter,
  onPasteValues: () => {
    void pasteValuesSelection();
    emit("pasteValues");
  },
  onOpenPasteSpecial: () => {
    requestPasteSpecialDialog();
  },
  onRecalculate: props.actions.data.recalculate,
  onInsertSheet: props.actions.workbook.insertSheet,
  onSwitchSheet: props.actions.workbook.switchSheet,
  onRepeatLastAction: props.actions.workbook.repeatLastAction,
  getWorkbook: () => props.workbook!,
  getSheetEvaluator: () => props.evaluator ?? sheetEvaluator.value,
  onToggleShowFormulas: () => props.onToggleShowFormulas?.(),
  setEditorSelection: (start, end) =>
    editorRef.value?.focus({ selection: { start, end, direction: "forward" } }),
});

function restoreViewState(viewState?: SheetGridViewState): void {
  const nextViewState = viewState
    ? createSheetGridViewState(viewState)
    : createSheetGridViewState({
        gridExtent: {
          rowCount: props.initialRowCount,
          columnCount: props.initialColumnCount,
        },
      });
  stopDragSelection();
  stopFormulaReferenceDrag();
  stopDimensionResize();
  stopAxisMoveDrag();
  axisContextMenu.value = undefined;
  cellContextMenu.value = undefined;
  cancelEdit(false);
  ensureGridExtentContains(nextViewState.selection.active);
  ensureGridExtentContains(nextViewState.selection.anchor);
  ensureGridExtentContains(nextViewState.selection.focus);
  const normalized = normalizeSelectionForSheet(nextViewState.selection);
  selection.value = normalized;
  restoreViewport({ ...nextViewState, selection: normalized });
  if (!areSelectionsEqual(normalized, nextViewState.selection)) emitViewState();
}

function clearClipboard(): void {
  floatingClipboard.clear();
  ownedClipboard.clear();
  clearPendingClipboard();
}

function flushPendingShapeTextEdit(): boolean {
  if (props.shapeTextEditSnapshot && props.shapeTextEditCallbacks?.isActive()) {
    if (!props.shapeTextEditCallbacks.commit()) return false;
  }
  return true;
}

function flushPendingEquationEdit(): boolean {
  if (props.equationEditSnapshot && props.equationEditCallbacks?.isActive())
    return props.equationEditCallbacks.commit();
  return true;
}
function flushPendingEdit(): boolean {
  return flushPendingEquationEdit() && flushPendingShapeTextEdit() && flushPendingCellEdit();
}

function flushPendingCellEdit(): boolean {
  if (pictureCrop.active.value && !finishPictureCrop()) return false;
  if (isComposing.value) {
    return false;
  }
  if (isEditing.value) {
    return finishEdit(undefined, false);
  }
  return true;
}

function hasPendingEdit(): boolean {
  return (
    !!props.equationEditSnapshot ||
    !!props.shapeTextEditSnapshot ||
    pictureCrop.active.value ||
    isComposing.value ||
    isEditing.value
  );
}

watch(
  () => props.sheet.id,
  () => {
    autoRowHeightCalculator.clear();
    lastAutoRowHeightRevision = undefined;
    lastAutoRowHeightSheetId = undefined;
    restoreViewState(props.viewState);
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
    clearPendingClipboard();
  },
);

watch(
  scale,
  () => {
    stopDragSelection();
    stopFormulaReferenceDrag();
    stopDimensionResize();
    stopAxisMoveDrag();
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
  restoreViewState(props.viewState);
  observeViewport();
  focusEditor();
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  window.addEventListener("keydown", onPictureCropKeydown, true);
});

watch(horizontalScrollState, (state) => emit("horizontalScrollChange", state), {
  immediate: true,
  flush: "post",
});

onBeforeUnmount(() => {
  floatingClipboard.clear();
  ownedClipboard.clear();
  stopObservingViewport();
  stopGeometryWatching();
  stopDragSelection();
  stopFormulaReferenceDrag();
  stopDimensionResize();
  clearHyperlinkPointerGesture();
  cancelNotePreviewLeave();
  clearPendingClipboard();
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  window.removeEventListener("keydown", onPictureCropKeydown, true);
  pictureCrop.cancel();
  stopCropPointer();
});

defineExpose({
  selectShapeObjects: (paths: readonly import("@sheetcraft/core/shape-group").ShapeGroupPath[]) =>
    shapeDrawingLayerRef.value?.selectObjectPaths(paths) ?? false,
  getSelectedShapeObjects: () => shapeDrawingLayerRef.value?.getObjectSelectionPaths() ?? [],
  getShapeObjectSelectionRevision: () =>
    shapeDrawingLayerRef.value?.getObjectSelectionRevision() ?? 0,
  getDrawingLayout: (sheet: Sheet) => (props.sheet === sheet ? layout.value : undefined),
  getShapeFrameContext: (sheet: Sheet) =>
    props.sheet === sheet ? { layout: layout.value, metrics: pictureViewMetrics.value } : undefined,
  getPictureFrameContext: (sheet: Sheet) =>
    props.sheet === sheet ? pictureFrameContext.value : undefined,
  previewSelectedPicture,
  canPreviewPicture,
  selectDrawing: (id: string | null) => {
    selectFloatingImage(null);
    selectedShapeDrawingId.value = id;
  },
  selectFloatingImages: (ids: string[]) => {
    if (ids.length && !canEditPictureSelection(props.sheet, expandFloatingImageSelection(ids)))
      return;
    selectedOwnedPicturePath.value = null;
    selectedImageIds.value = expandFloatingImageSelection(ids);
    selectedImageId.value =
      [...ids].reverse().find((id) => selectedImageIds.value.includes(id)) ?? null;
  },
  focusOwnedPictureSelection: (ids: readonly string[], owner: Sheet) => {
    if (
      props.sheet === owner &&
      !isEditing.value &&
      !isComposing.value &&
      ids.length === selectedImageIds.value.length &&
      ids.every((id, index) => selectedImageIds.value[index] === id)
    )
      ownedImageLayerRef.value?.focusSelected();
  },
  getPictureSelectionFocusTarget,
  arrangePictures: (
    ids: string[],
    action: Parameters<NonNullable<typeof imageLayerRef.value>["arrangeImages"]>[1],
    reference: PictureAlignmentReference = props.pictureAlignmentReference ?? "selection",
  ) => {
    const extended = props.sheet.floatingImages.some(
      (root) => ids.includes(root.id) && (isPictureGroup(root) || isFramedPictureObject(root)),
    );
    return extended
      ? ownedImageLayerRef.value?.arrangeSelection(ids, action, reference)
      : imageLayerRef.value?.arrangeImages(ids, action, reference);
  },
  hasActivePictureCrop: () => pictureCrop.active.value,
  applyPendingPictureCrop: () => !pictureCrop.active.value || finishPictureCrop(false, false),
  cropImage: startPictureCrop,
  startPictureTransparentColor: pictureTransparentColor.start,
  canPickTransparentColor: pictureTransparentColor.canStart,
  canCropPicture: () => pictureCrop.canStart.value,
  rotateImage: (turns: -1 | 1 | 2) =>
    requiresOwnedClipboard()
      ? ownedImageLayerRef.value?.rotateSelected(turns)
      : imageLayerRef.value?.rotateImage(turns),
  flipImage: (axis: "horizontal" | "vertical") =>
    requiresOwnedClipboard()
      ? ownedImageLayerRef.value?.flipSelected(axis)
      : imageLayerRef.value?.flipImage(axis),
  restoreImage: () => imageLayerRef.value?.restoreImage(),
  fillSelection,
  clearClipboard,
  flushPendingEdit,
  flushPendingCellEdit,
  flushPendingShapeTextEdit,
  flushPendingEquationEdit,
  focusGrid: focusEditor,
  handleReferenceKeydown,
  hasPendingEdit,
  navigateToCell,
  navigateToRange,
  navigateToRanges,
  toggleSplit: toggleSplitPanes,
  clearSplit: splitPanes.clearSplit,
  selectFloatingImage,
  scrollHorizontally,
  fitSelectionToViewport,
});
function toggleSplitPanes(): void {
  splitPanes.toggleSplit(activeCell.value, viewportSize, effectiveFreeze.value, () =>
    props.actions.cells.freezeChange({ rows: 0, columns: 0 }),
  );
}
function onGridWheel(event: WheelEvent): void {
  if (splitPanes.splitActive.value && !event.ctrlKey && !event.metaKey && scrollerRef.value) {
    const horizontalDelta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
    const verticalDelta = event.shiftKey ? 0 : event.deltaY;
    if (!horizontalDelta && !verticalDelta) return;
    event.preventDefault();
    const horizontalUnit =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportSize.width : 1 / scale.value;
    const verticalUnit =
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportSize.height : 1 / scale.value;
    const point = clientPointToElementSurface(
      { x: event.clientX, y: event.clientY },
      scrollerRef.value,
      scale.value,
    );
    splitPanes.scrollSplitPaneByPoint(
      {
        x: Math.min(Math.max(point.x, 0), Math.max(0, viewportSize.width - 1)),
        y: Math.min(Math.max(point.y, 0), Math.max(0, viewportSize.height - 1)),
      },
      horizontalDelta * horizontalUnit,
      verticalDelta * verticalUnit,
      layout.value.getTotalSize(),
      viewportSize,
    );
    return;
  }
  onWheel(event);
}
function handlePasteSpecialConfirm(specialOptions: GridPasteSpecialOptions): void {
  closePasteSpecialDialog();
  void pasteSpecial(specialOptions);
  focusEditor();
}
function handlePasteSpecialCancel(): void {
  closePasteSpecialDialog();
  focusEditor();
}
function handleFillDragContextMode(mode: CellFillMode): void {
  const pending = pendingContextFill.value;
  if (!pending) return;
  const result = props.applyFillMode?.(pending.plan, mode) ?? {
    ok: false,
    reason: "failed" as const,
  };
  completeContextFill(pending, result);
}
function handleFillDragContextTrend(trend: "linear" | "growth"): void {
  const pending = pendingContextFill.value;
  if (!pending) return;
  const result = props.applyFillTrend?.(pending.plan, trend) ?? {
    ok: false,
    reason: "failed" as const,
  };
  completeContextFill(pending, result);
}
function handleFillDragContextFlashFill(): void {
  const pending = pendingContextFill.value;
  if (!pending) return;
  const result = props.applyFillFlash?.(pending.plan) ?? { ok: false, reason: "failed" as const };
  completeContextFill(pending, result);
}
function handleFillDragContextClose(restoreFocus: boolean): void {
  clearContextFill();
  props.cancelFillContext?.();
  if (restoreFocus) focusEditor();
}
const drawingActions = {
  ...props.actions.drawings,
  clipboardCopy: () => emit("clipboardCopy"),
  selectedDrawingIdChange: (id: string | null) => {
    selectedShapeDrawingId.value = id;
  },
  backgroundPointer: onSurfacePointerDown,
  selectedShapeGroupChange: (id, path) => emit("selectedShapeGroupChange", id, path),
  selectedShapeObjectsChange: (paths, owner) => emit("selectedShapeObjectsChange", paths, owner),
} satisfies InstanceType<typeof SheetGridObjectsOverlay>["$props"]["drawingActions"];

const pictureActions = {
  pictureAlignmentReference: (reference) => emit("pictureAlignmentReference", reference),
  paintStateChange: acceptPicturePaintState,
  selectFloatingImage,
  selectOwnedPicturePath,
  updateFloatingImages: props.actions.pictures.updateFloatingImages,
  updateFloatingImage: props.actions.pictures.updateFloatingImage,
  groupFloatingImages: props.actions.pictures.groupFloatingImages,
  imageFeedback: (key) => emit("imageFeedback", key),
  deleteFloatingImage: deleteSelectedFloatingImage,
  convertFloatingImageToCell: convertSelectedFloatingImageToCell,
  previewFloatingImage: openFloatingImagePreview,
  copyFloatingImage: requestFloatingImageCopy,
  pasteFloatingImage: requestFloatingImagePaste,
  sourceAction: requestPictureSourceAction,
  ungroupOwnedPicture,
  formatOwnedPicture,
  deleteOwnedPicture,
  copyOwnedPicture: requestOwnedPictureCopy,
  pasteOwnedPicture: requestOwnedPicturePaste,
} satisfies InstanceType<typeof SheetGridObjectsOverlay>["$props"]["pictureActions"];

const pageLayoutActions = {
  openHeaderFooter: props.actions.workbook.openHeaderFooter,
  startMarginDrag: pageMarginDrag.start,
  adjustMargin: adjustPageMargin,
  toggleWhiteSpace: () => emit("update:showPageWhiteSpace", !props.showPageWhiteSpace),
} satisfies InstanceType<typeof SheetGridPageLayoutOverlay>["$props"]["actions"];
</script>

<template>
  <section
    ref="rootRef"
    class="sheet-grid"
    :class="{
      'is-resizing-column': dimensionResize?.axis === 'column',
      'is-resizing-row': dimensionResize?.axis === 'row',
      'is-moving-axis': axisMoveDrag?.active,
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
    @wheel="onGridWheel"
    @keydown.capture="onGridKeydown"
    @copy.capture="onImageCopy"
    @cut.capture="onImageCut"
    @paste.capture="onImagePaste"
  >
    <SheetFreezeHandles
      v-if="quickToolsAvailable || effectiveFreeze.rows > 0 || effectiveFreeze.columns > 0"
      :key="`${sheet.id}:${scale}`"
      :layout="layout"
      :header-size="headerSize"
      :root-element="rootRef"
      :disabled="Boolean(axisMoveDrag) || !quickToolsAvailable"
      @freeze-change="actions.cells.freezeChange"
      @drag-change="freezeDragging = $event"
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
      :disabled="Boolean(axisMoveDrag) || Boolean(freezeDragging)"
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
      :paint-images="paintSurfaceImages"
      :active-cell="activeCell"
      :editing="isEditing"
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
      :page-decoration="sheetPageDecoration"
      @pointerdown="onSurfacePointerDown"
      @pointermove="onSurfacePointerMove"
      @pointerleave="onSurfacePointerLeave"
      @double-click="onSurfaceDoubleClick"
      @contextmenu="onSurfaceContextMenu"
      @keydown="onSurfaceKeydown"
    >
      <template #active-cell="{ cellRect }">
        <CellEditor
          @clipboard-copy="emit('clipboardCopy')"
          :scale="scale"
          ref="editorRef"
          :model-value="editingValue"
          :edit-session="editSession"
          :address-label="activeCellLabel"
          :display-value="activeCellDisplayValue"
          :editing="isEditing"
          :composing="isComposing"
          :wrap-text="activeCellWrapText"
          :cell-rect="cellRect"
          :viewport-size="viewportSize"
          :style="activeCellEditorStyle"
          :frame-style="activeCellEditorFrameStyle"
          :base-style="display.getCellStyle(activeCell)"
          :theme="theme"
          :defined-names="editorDefinedNames"
          :table-names="editorTableNames"
          @keydown="onEditorKeydown"
          @blur="onEditorBlur"
          @composition-start="onCompositionStart"
          @composition-end="onCompositionEnd"
          @copy="onCopy"
          @cut="onCut"
          @paste="onPaste"
          @update:model-value="onEditorInput"
        />
      </template>
    </SheetSurface>
    <SheetGridPageLayoutOverlay
      v-if="viewMode === 'page-layout' && pageView"
      :page-view="pageView"
      :render-frame="renderFrame"
      :page-setup="pageSetup"
      :sheet-name="sheetName"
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
      :actions="pageLayoutActions"
    />
    <template v-if="sheetPivotTables?.length">
      <PivotReportFilters
        v-if="workbook"
        :tables="sheetPivotTables"
        :workbook="workbook"
        :revision="workbookRevision ?? 0"
        :layout="layout"
        :body="renderFrame.body"
        :disabled="pivotFiltersDisabled"
        @update="actions.pivots.updatePivot"
        @settings="
          (id, index) => {
            const table = sheetPivotTables?.find((table) => table.id === id);
            if (table) navigateToCell(table.anchor);
            actions.pivots.configurePivotFilter(id, index);
          }
        "
      />
      <PivotEmptyReports
        :tables="sheetPivotTables"
        :layout="layout"
        :body="renderFrame.body"
        :active-address="activeCell"
        @select="
          (id) => {
            const table = sheetPivotTables?.find((table) => table.id === id);
            if (table) {
              navigateToCell(table.anchor);
              actions.pivots.configurePivot(id);
            }
          }
        "
      />
    </template>
    <SheetCellNotice
      v-if="inputError"
      tone="warning"
      data-sheet-input-error-notice
      :frame="renderFrame"
      :address="inputError.address"
      :title="inputError.title"
      :message="inputError.message"
      :close-label="t('dataTools.duplicates.closeRejection')"
      @close="actions.errors.dismissInputError"
    />
    <SheetCellErrorMenu
      :frame="renderFrame"
      :description="activeCellError"
      :active-cell="activeCell"
      :visible="
        !isEditing &&
        !referenceEditor?.editingFormula &&
        !!errorCells?.has(`${activeCell.row}:${activeCell.column}`)
      "
      :read-only="readOnly"
      @convert-number="actions.errors.convertCellToNumber"
      @convert-number-batch="actions.errors.convertSelectionToNumber"
      @correct-sheet="actions.errors.correctSheetErrors"
      @ignore="actions.errors.ignoreSelectedCellErrors"
      @ignore-all="actions.errors.ignoreAllCellErrors"
      @edit-formula-bar="actions.errors.editErrorInFormulaBar"
      @options="actions.errors.errorCheckOptions"
    />
    <SheetDataControls
      ref="dataControlsRef"
      :frame="renderFrame"
      :filter-range="sheetFilter?.advanced ? undefined : sheetFilter?.range"
      :filtered-columns="sheetFilter?.columns.map((entry) => entry.column)"
      :table-filters="tableFilters"
      :active-cell="activeCell"
      :validation-info="validationInfo"
      :suppress-validation-prompt="!!inputError"
      :outline-groups="sheetOutlineGroups"
      :subtotal-summary-below="subtotalSummaryBelow"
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
        fillHandlePoint &&
        !shapeCreationRequest &&
        !selectedShapeDrawingId &&
        !selectedImageIds.length
      "
      type="button"
      class="sheet-grid__fill-handle"
      :style="fillHandleStyle"
      :aria-label="t('autoFill.handle')"
      :title="t('autoFill.handle')"
      tabindex="-1"
      data-sheet-fill-handle
      @pointerdown="startFillDrag"
      @dblclick="doubleClickFill"
      @contextmenu.prevent.stop
    />
    <SheetAutoFillOptions
      v-if="fillSession && fillOptionsPosition"
      :position="fillOptionsPosition"
      :current-mode="fillSession.mode"
      :available-modes="fillSession.availableModes"
      :scale="scale"
      @select="selectFillMode"
    />
    <SheetFillDragContextMenu
      v-if="pendingContextFill"
      :client-x="pendingContextFill.clientX"
      :client-y="pendingContextFill.clientY"
      :available-modes="pendingContextFill.plan.availableModes"
      :linear-trend-available="pendingContextFill.linearTrendAvailable"
      :growth-trend-available="pendingContextFill.growthTrendAvailable"
      :flash-fill-available="pendingContextFill.flashFillAvailable"
      @select-mode="handleFillDragContextMode"
      @select-trend="handleFillDragContextTrend"
      @select-flash-fill="handleFillDragContextFlashFill"
      @close="handleFillDragContextClose"
    />
    <PasteSpecialDialog
      v-if="pasteSpecialDialogOpen"
      :visible="pasteSpecialDialogOpen"
      :local-copy="getPasteSpecialContext().localCopy"
      :cut-mode="getPasteSpecialContext().cutMode"
      :can-link="getPasteSpecialContext().canLink"
      @confirm="handlePasteSpecialConfirm"
      @cancel="handlePasteSpecialCancel"
    />
    <span v-if="fillPreviewLabel" class="ui-visually-hidden" role="status">{{
      fillPreviewLabel
    }}</span>
    <SheetGridObjectsOverlay
      ref="objectsOverlayRef"
      :sheet="sheet"
      :sheet-evaluator="sheetEvaluator"
      :resolve-chart-sheet="resolveChartSheet"
      :header-size="headerSize"
      :viewport-size="viewportSize"
      :layout="layout"
      :picture-view-metrics="pictureViewMetrics"
      :page-projection="pageProjection"
      :picture-frame-context="pictureFrameContext"
      :scale="scale"
      :workbook-revision="workbookRevision"
      :objects-read-only="objectsReadOnly"
      :picture-layer-read-only="pictureLayerReadOnly"
      :picture-selection-read-only="pictureSelectionReadOnly"
      :locale="locale"
      :date-system="dateSystem"
      :theme="theme"
      :drawing-theme-effects="drawingThemeEffects"
      :resolved-image-urls="resolvedImageUrls"
      :loading-image-asset-ids="loadingImageAssetIds"
      :missing-image-asset-ids="missingImageAssetIds"
      :standalone-pictures="standalonePictures"
      :selected-image-id="selectedImageId"
      :selected-image-ids="selectedImageIds"
      :selected-owned-picture-path="selectedOwnedPicturePath"
      :selected-shape-drawing-id="selectedShapeDrawingId"
      :picture-source-busy="pictureSourceBusy"
      :restore-picture-original="restorePictureOriginal"
      :can-restore-picture-original="canRestorePictureOriginal"
      :picture-alignment-reference="pictureAlignmentReference"
      :image-preview-on-double-click="imagePreviewOnDoubleClick"
      :picture-cropping-externally="pictureCrop.active.value"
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
      :picture-transparent-color-active="Boolean(pictureTransparentColor.session.value)"
      :picture-crop-view="pictureCrop.view.value"
      :picture-adjustment-view="pictureAdjustmentView"
      :crop-toolbar-anchor="cropToolbarAnchor"
      :crop-controls="cropControls"
      :start-picture-crop="startPictureCrop"
      :image-point="imagePoint"
      :pick-transparent-color="
        (point) => {
          pictureTransparentColor.pick(point);
          if (!pictureTransparentColor.session.value) focusEditor();
        }
      "
      :cancel-transparent-color="
        () => {
          pictureTransparentColor.cancel();
          focusEditor();
        }
      "
      :start-picture-crop-gesture="startPictureCropGesture"
      :on-picture-crop-keydown="onPictureCropKeydown"
      :open-crop-context-menu="openCropContextMenu"
      :start-picture-shape-adjustment="startPictureShapeAdjustment"
      :nudge-picture-shape-adjustment="nudgePictureShapeAdjustment"
      :drawing-actions="drawingActions"
      :picture-actions="pictureActions"
    />
    <div
      v-if="resizeTooltip"
      class="sheet-grid__resize-tooltip"
      :style="resizeTooltip.style"
      aria-hidden="true"
    >
      {{ resizeTooltip.text }}
    </div>
    <SheetAxisContextMenu
      v-if="axisContextMenu"
      :axis="axisContextMenu.axis"
      :state="contextMenuState"
      :sheet="sheet"
      :range="selectedRange"
      :paste-special-disabled="clipboardMode === 'cut'"
      :paste-formats-disabled="!canPasteFormats"
      :cut-disabled-reason="
        cutDisabledReason ? t(CLIPBOARD_MESSAGE_KEYS[cutDisabledReason]) : undefined
      "
      @action="requestContextAction"
      :clipboard="requestAxisClipboard"
      :selection-count="axisContextMenu.count"
      :max-before-count="getAxisMaximum(axisContextMenu.axis) - axisContextMenu.index"
      :max-after-count="
        getAxisMaximum(axisContextMenu.axis) - axisContextMenu.index - axisContextMenu.count
      "
      :current-size="
        axisContextMenu.count === 1
          ? axisContextMenu.axis === 'row'
            ? geometry.getRowHeight(axisContextMenu.index)
            : geometry.getColumnWidth(axisContextMenu.index)
          : undefined
      "
      :minimum-size="axisContextMenu.axis === 'row' ? MIN_ROW_HEIGHT : MIN_COLUMN_WIDTH"
      :maximum-size="axisContextMenu.axis === 'row' ? MAX_ROW_HEIGHT : MAX_COLUMN_WIDTH"
      :anchor="axisContextMenu.anchor"
      :read-only="readOnly"
      :dimension-read-only="dimensionReadOnly(axisContextMenu.axis)"
      :insert-read-only="axisOperationReadOnly(axisContextMenu.axis, 'insert')"
      :delete-read-only="axisOperationReadOnly(axisContextMenu.axis, 'delete')"
      @insert="requestAxisInsert"
      @resize="requestAxisResize"
      @delete="requestAxisDelete"
      @clear="requestAxisClear"
      @close="closeAxisContextMenu"
    />
    <SheetCellContextMenu
      v-if="cellContextMenu"
      :anchor="cellContextMenu.anchor"
      :has-hyperlink="contextMenuHasHyperlink"
      :hyperlink-disabled="hyperlinkEditDisabled"
      @hyperlink="requestCellHyperlink"
      :state="contextMenuState"
      :sheet="sheet"
      :range="selectedRange"
      @action="requestContextAction"
      :group-pivot-field="Boolean(contextPivotGroup)"
      :ungroup-pivot-field="
        Boolean(
          contextPivotGroup?.table.groups?.some(
            (group) => group.field === contextPivotGroup?.field,
          ),
        )
      "
      @group-pivot-field="requestPivotGroup(false)"
      @ungroup-pivot-field="requestPivotGroup(true)"
      :show-pivot-details="Boolean(contextPivotDetails)"
      @show-pivot-details="requestPivotDetails"
      :has-image="Boolean(cellContextMenu.imageAddress)"
      :image-conversion-disabled="contextMenuImageConversionDisabled"
      :has-note="contextMenuHasNote"
      :has-comment="contextMenuHasComment"
      :comment-resolved="contextMenuCommentResolved"
      :read-only="readOnly"
      :content-read-only="selectionReadOnly"
      :paste-special-disabled="clipboardMode === 'cut'"
      :paste-formats-disabled="!canPasteFormats"
      :cut-disabled-reason="
        cutDisabledReason ? t(CLIPBOARD_MESSAGE_KEYS[cutDisabledReason]) : undefined
      "
      :clipboard="requestCellClipboard"
      @convert-image-to-floating="requestCellImageAction('float')"
      @preview-image="requestCellImageAction('preview')"
      @edit-note="requestCellNote('edit')"
      @delete-note="requestCellNote('delete')"
      @new-comment="requestCellComment('new')"
      @reply-comment="requestCellComment('reply')"
      @toggle-comment-resolved="requestCellComment('resolve')"
      @delete-comment="requestCellComment('delete')"
      @clear="requestCellClear"
      @close="closeCellContextMenu"
    />
    <SheetImagePreview
      v-if="imagePreview && previewUrl"
      :key="imagePreview.ownerId"
      :src="previewUrl"
      :alt-text="imagePreview.altText"
      :transform="imagePreview.transform"
      :frame-source="imagePreview.frameSource"
      :theme="theme"
      :asset-urls="imageAssetUrls"
      @close="imagePreviewClose"
    />
    <SheetNotePreview
      v-for="preview in visibleNotes"
      :key="preview.key"
      ref="notePreviewRefs"
      :address="preview.address"
      :origin="preview.origin"
      :scale="scale"
      :note="preview.note"
      :draft="preview.draft"
      :error="preview.draft ? noteError : undefined"
      :read-only="objectsReadOnly"
      @enter="cancelNotePreviewLeave"
      @leave="scheduleNotePreviewLeave"
      :actions="actions.notes"
    />
    <div
      v-if="commentAnchorStyle && commentAnchorRect"
      class="sheet-grid__comment-overlay"
      :style="commentAnchorStyle"
      @mousedown.stop
      @pointerdown.stop
    >
      <slot name="comment-overlay" :cell-rect="commentAnchorRect" />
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
