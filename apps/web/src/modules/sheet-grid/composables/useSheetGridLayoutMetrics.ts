import { computed, markRaw, ref, shallowRef, watch, type Ref } from "vue";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { DEFAULT_SHEET_PAGE_SETUP, type SheetPageSetup } from "@sheetcraft/core/page-setup";
import {
  createSheetEvaluator,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  type CellAddress,
  type Sheet,
  type SheetDimensionAxis,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { adjustSheetPageMargin, type SheetViewMode } from "@sheetcraft/sheet-engine/page-layout";
import {
  createAutoRowHeightCalculator,
  mergeRowHeightOverrides,
  type AutoRowHeightDelta,
  type AutoRowHeightInput,
} from "@sheetcraft/sheet-engine/row-height";
import type { CellSelection } from "@sheetcraft/sheet-engine/selection";
import type { SheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { useAppI18n } from "../../../shared/i18n";
import { browserCellTextMeasurer } from "../../../shared/cell-text/text-metrics";
import type { FormulaReferenceEditor } from "../../../shared/formula-editing/formula-editor-contract";
import { clientPointToElementSurface } from "../../../shared/sheet-input/surface-coordinates";
import { normalizeSheetZoom } from "../../../shared/sheet-view/zoom";
import {
  getDynamicRowHeaderWidth,
  SHEET_DEFAULTS_PRESETS,
  useSheetDefaults,
} from "../../../shared/workbook/sheet-defaults";
import { PAGE_LAYOUT_RULER_SIZE } from "../../page-layout/page-layout-ruler";
import { usePageBreakDrag } from "../../page-layout/usePageBreakDrag";
import { usePageMarginDrag } from "../../page-layout/usePageMarginDrag";
import { getCellValuePresentationForGrid } from "../../sheet-rendering/cell-value-presentation";
import {
  createSheetHiddenColumnIntervals,
  createSheetHiddenRowIntervals,
} from "../../sheet-rendering/data-visibility";
import type { PageViewPaintState } from "../../sheet-rendering/page-view-types";
import { createSheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import {
  conditionalFormatsAffectRowHeight,
  getSnapshotFormulaAddresses,
  plainSingleLinesFitDefaultHeight,
  useSheetDisplaySnapshot,
  type SheetDisplaySnapshot,
  type SheetMutationDelta,
} from "../../sheet-rendering/canvas/sheet-display-snapshot";
import { getOutlineGutterSize } from "../outline-layout";
import type { SheetGridActions } from "../sheet-grid-actions";
import { useSheetRenderEnvironment } from "../rendering/useSheetRenderEnvironment";
import { useDimensionResize } from "./useDimensionResize";
import { useSheetSplitPanes } from "./useSheetSplitPanes";
import { useSheetViewport } from "./useSheetViewport";

export const ROW_HEADER_WIDTH = SHEET_DEFAULTS_PRESETS.wps.rowHeaderBaseWidth;
const COLUMN_HEADER_HEIGHT = SHEET_DEFAULTS_PRESETS.wps.columnHeaderHeight;
const PAGE_LAYOUT_ROW_HEADER_WIDTH = 36;
const PAGE_LAYOUT_COLUMN_HEADER_HEIGHT = 22;
const PAGE_LAYOUT_RULER_GAP = 10;
const AXIS_TOOL_GUTTER = 20;

/** Widens the row header by the configured step per digit beyond 3 digits (default: 36, 43, 50, ...). */
export function getRowHeaderWidthForRowCount(maxRowNumber: number): number {
  return getDynamicRowHeaderWidth(maxRowNumber);
}

export type SheetGridLayoutProps = {
  readonly actions: SheetGridActions;
  readonly sheet: Sheet;
  readonly workbookRevision?: number;
  readonly structureRevision?: number;
  readonly pictureOwnerGeneration?: number;
  readonly evaluator?: SheetEvaluator;
  readonly displaySnapshot?: SheetDisplaySnapshot;
  readonly getSheetMutationDelta?: (
    sheetId: string,
    fromRevision: number,
    toRevision: number,
  ) => SheetMutationDelta | undefined;
  readonly dateSystem: ExcelDateSystem;
  readonly theme?: WorkbookTheme;
  readonly readOnly: boolean;
  readonly showHeaders: boolean;
  readonly showAxisQuickTools: boolean;
  readonly showFormulas?: boolean;
  readonly zoom: number;
  readonly viewMode: SheetViewMode;
  readonly pageSetup?: SheetPageSetup;
  readonly showPageRulers: boolean;
  readonly showPageMargins: boolean;
  readonly showPageBreaks: boolean;
  readonly showPageWhiteSpace: boolean;
  readonly initialRowCount: number;
  readonly initialColumnCount: number;
  readonly rowExpansionStep: number;
  readonly columnExpansionStep: number;
  readonly rowExpansionTail: number;
  readonly columnExpansionTail: number;
};

export type UseSheetGridLayoutMetricsOptions = {
  props: SheetGridLayoutProps;
  rootRef: Ref<HTMLElement | null>;
  getSelection: () => CellSelection;
  getActiveCell: () => CellAddress;
  getIsEditing: () => boolean;
  getReferenceEditor: () => FormulaReferenceEditor | null;
  onBeforeDimensionResizeStart: () => void;
  onScrollStart: () => void;
  onBeforePageDragStart: () => void;
  onViewStateChange: (viewState: SheetGridViewState) => void;
  onPageSetupChange: (setup: SheetPageSetup) => void;
  onSplitActiveChange: (active: boolean) => void;
};

/**
 * Owns SheetGrid render environment, evaluator/display snapshot, effective column/row
 * dimensions (including 2x showFormulas scaling and incremental auto-row-height),
 * viewport pagination, split panes, and page-layout break/margin drag metrics.
 */
export function useSheetGridLayoutMetrics(options: UseSheetGridLayoutMetricsOptions) {
  const { props } = options;
  const { locale, t } = useAppI18n();

  const { environment, fontRevision: fontMetricsVersion } = useSheetRenderEnvironment(
    () => options.rootRef.value,
  );
  const defaultFontFamily = computed(() => environment.value.fontFamily);
  const autoRowHeightCalculator = markRaw(createAutoRowHeightCalculator(browserCellTextMeasurer));

  // Vue applies props one at a time. The viewport watches geometry synchronously,
  // so consume a shared revision and its evaluator as a single unit.
  const sharedDisplay = computed(() => {
    const current = props.displaySnapshot;
    if (current?.sheet !== props.sheet) return;
    if (
      props.workbookRevision !== undefined &&
      (current.revision === undefined || current.revision < props.workbookRevision)
    )
      return;
    return current;
  });
  const sheetEvaluator = computed<SheetEvaluator>(() => {
    if (sharedDisplay.value) return sharedDisplay.value.evaluator;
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

  const display = computed(() => sharedDisplay.value ?? localDisplay.value);
  const contentExtent = computed(() => display.value.contentExtent);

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

  const {
    dimensionResize,
    request: requestDimensionResize,
    start: startDimensionResize,
    stop: stopDimensionResize,
  } = useDimensionResize({
    getScale: () => scale.value,
    onBeforeStart: options.onBeforeDimensionResizeStart,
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
      rowCount: Math.max(
        contentExtent.value.rowCount,
        (pageSetup.value.printArea?.end.row ?? 0) + 1,
      ),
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
    getSelection: options.getSelection,
    onScrollStart: options.onScrollStart,
    onViewStateChange: options.onViewStateChange,
  });

  const pageUiScale = computed(() =>
    props.viewMode === "page-layout"
      ? (pagination.value?.printScale ?? pageSetup.value.scale / 100)
      : 1,
  );

  const { config: sheetDefaults } = useSheetDefaults();

  const rowHeaderWidth = computed(() => {
    let maxVisibleRow = 1;
    for (const id of ["topLeft", "left"] as const) {
      const rows = layout.value.panes[id].rows;
      const last = rows[rows.length - 1];
      if (last && last.index + 1 > maxVisibleRow) maxVisibleRow = last.index + 1;
    }
    const dynamicWidth = getDynamicRowHeaderWidth(maxVisibleRow, sheetDefaults.value);
    return props.viewMode === "page-layout"
      ? Math.max(PAGE_LAYOUT_ROW_HEADER_WIDTH, dynamicWidth)
      : dynamicWidth;
  });

  const rulerInset = computed(() =>
    props.viewMode === "page-layout" && props.showPageRulers
      ? (PAGE_LAYOUT_RULER_SIZE + PAGE_LAYOUT_RULER_GAP) / pageUiScale.value
      : 0,
  );
  const headingSize = computed(() => ({
    width: props.showHeaders
      ? (rowHeaderWidth.value + quickToolsGutter.value + rowOutlineGutter.value) / pageUiScale.value
      : 0,
    height: props.showHeaders
      ? ((props.viewMode === "page-layout"
          ? PAGE_LAYOUT_COLUMN_HEADER_HEIGHT
          : (sheetDefaults.value.columnHeaderHeight ?? COLUMN_HEADER_HEIGHT)) +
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
  let lastHeightEvaluator: SheetDisplaySnapshot["evaluator"] | undefined;

  const automaticRowHeights = computed(() => {
    if (dimensionResize.value) {
      return cachedAutoRowHeights;
    }
    const snapshot = display.value;
    const sheet = props.sheet;
    const currentRevision = snapshot.revision;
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
        if (lastHeightEvaluator === snapshot.evaluator) delta = { changedCells: [] };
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
              (sheetDelta.changedWidthColumns.length > 0 ||
                sheetDelta.changedCells.length > 0 ||
                sheetDelta.changedFormulaCells?.length === 0)))
        ) {
          // A missing report can hide cross-sheet changes, including coalesced updates that
          // exceeded the reporting limit. Only an explicit [] means no formulas changed.
          const formulaAddresses =
            sheetDelta.changedFormulaCells ?? getSnapshotFormulaAddresses(snapshot, 512);
          // Conditional-format formulas are evaluated outside the cell dependency graph.
          if (formulaAddresses && !conditionalFormatsAffectRowHeight(sheet)) {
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

    const plainLinesFit = plainSingleLinesFitDefaultHeight(sheet);
    const autoHeightInput: AutoRowHeightInput = {
      cells: snapshot.autoRowHeightCells,
      // The workspace shares its cached formula results. A standalone reactive
      // grid reads directly from the same evaluator as its other consumers.
      getComputedValue:
        sharedDisplay.value?.getComputedValue ?? snapshot.evaluator.getComputedValue,
      formatPresentation: (address, cell, value) =>
        // Keep formula addresses in the height index. Their next result may contain newlines.
        plainLinesFit && typeof value === "number" && !cell.style && !cell.namedStyle
          ? null
          : getCellValuePresentationForGrid(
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
    lastHeightEvaluator = snapshot.evaluator;
    lastAutoRowHeightRevision = currentRevision;
    lastAutoRowHeightLocale = currentLocale;
    lastAutoRowHeightDateSystem = currentDateSystem;
    return cachedAutoRowHeights;
  });

  function resetAutoRowHeights(): void {
    autoRowHeightCalculator.clear();
    lastAutoRowHeightRevision = undefined;
    lastAutoRowHeightSheetId = undefined;
  }

  const effectiveRowHeightSnapshot = computed<{
    sheet: Sheet;
    generation: number | undefined;
    heights: Map<number, number>;
  }>((previous) => {
    void props.workbookRevision;
    const sheet = props.sheet;
    const generation = props.pictureOwnerGeneration;
    const rowHeights = mergeRowHeightOverrides(automaticRowHeights.value, sheet.rowHeights);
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
      options.onSplitActiveChange(active);
    },
    { immediate: true, flush: "sync" },
  );

  function toggleSplitPanes(): void {
    splitPanes.toggleSplit(options.getActiveCell(), viewportSize, effectiveFreeze.value, () =>
      props.actions.cells.freezeChange({ rows: 0, columns: 0 }),
    );
  }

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
        options.rootRef.value!,
        scale.value,
      ),
    isDisabled: () =>
      props.readOnly || options.getIsEditing() || Boolean(options.getReferenceEditor()),
    onBeforeStart: () => {
      options.onBeforePageDragStart();
      stopDimensionResize();
    },
    onPreview: (setup, boundary, corner) => {
      pageSetupDraft.value = setup;
      pageBoundaryPreview.value = boundary;
      pageCornerPreview.value = corner;
    },
    onChange: options.onPageSetupChange,
  });

  const pageMarginDrag = usePageMarginDrag({
    getState: () => pageView.value,
    getFrame: () => renderFrame.value,
    getSetup: () => pageSetup.value,
    getSurfacePoint: (event) =>
      clientPointToElementSurface(
        { x: event.clientX, y: event.clientY },
        options.rootRef.value!,
        scale.value,
      ),
    isDisabled: () =>
      props.readOnly ||
      (!props.showPageMargins && !props.showPageRulers) ||
      options.getIsEditing() ||
      Boolean(options.getReferenceEditor()),
    onBeforeStart: () => {
      pageBreakDrag.stop();
      pageMarginDrag.stop();
      options.onBeforePageDragStart();
      stopDimensionResize();
      return true;
    },
    onPreview: (setup) => {
      pageSetupDraft.value = setup;
    },
    onChange: options.onPageSetupChange,
  });

  function adjustPageMargin(payload: {
    margin: Parameters<typeof adjustSheetPageMargin>[0]["margin"];
    valueMm: number;
  }): void {
    if (props.readOnly) return;
    const setup = adjustSheetPageMargin({ setup: pageSetup.value, ...payload });
    if (setup) options.onPageSetupChange(setup);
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
      options.onBeforePageDragStart();
      stopDimensionResize();
    },
    { flush: "sync" },
  );

  return {
    locale,
    t,
    environment,
    fontMetricsVersion,
    defaultFontFamily,
    sheetEvaluator,
    display,
    contentExtent,
    quickToolsGutter,
    rowOutlineGutter,
    columnOutlineHeaderHeight,
    outlineHiddenRows,
    outlineHiddenColumnSet,
    pageSetup,
    pageUiScale,
    scale,
    rulerInset,
    rowHeaderWidth,
    headingSize,
    headingOrigin,
    headerSize,
    effectiveFreeze,
    dimensionResize,
    requestDimensionResize,
    startDimensionResize,
    stopDimensionResize,
    effectiveColumnWidths,
    effectiveRowHeights,
    resetAutoRowHeights,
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
    observeViewport,
    onScroll,
    onWheel,
    restoreViewport,
    rowVisibility,
    navigationRows,
    navigationColumns,
    scrollPosition,
    scrollHorizontally,
    scrollerRef,
    stopObservingViewport,
    stopGeometryWatching,
    updateViewportSize,
    viewportSize,
    splitDragging,
    splitPanes,
    toggleSplitPanes,
    renderFrame,
    pageBreakGuides,
    pageView,
    pageBreakDrag,
    pageMarginDrag,
    adjustPageMargin,
  };
}
