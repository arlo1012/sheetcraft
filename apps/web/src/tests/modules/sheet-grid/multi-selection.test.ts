import { computed, effectScope, ref, shallowRef } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import { MergedCellRangeResolver } from "@sheetcraft/core/merged-cells";
import {
  createSheet,
  MAX_SHEET_COLUMNS,
  type CellAddress,
  type Sheet,
} from "@sheetcraft/core/workbook";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import {
  beginAdditionalCellSelection,
  createCellSelection,
  createMultiRangeSelection,
  getSelectionRange,
  getSelectionRanges,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import {
  createColumnVisibilityIndex,
  createRowVisibilityIndex,
} from "@sheetcraft/sheet-engine/visibility";
import { createSheetRenderFrame } from "../../../modules/sheet-rendering/sheet-render-frame";
import { useDragSelection } from "../../../modules/sheet-grid/composables/useDragSelection";
import { useSheetGridOverlayState } from "../../../modules/sheet-grid/composables/useSheetGridOverlayState";
import { useSheetGridPermissions } from "../../../modules/sheet-grid/composables/useSheetGridPermissions";
import { useSheetGridSelectionAndNavigation } from "../../../modules/sheet-grid/composables/useSheetGridSelectionAndNavigation";
import { useSheetGridSurfaceInteraction } from "../../../modules/sheet-grid/composables/useSheetGridSurfaceInteraction";
import { useSheetViewport } from "../../../modules/sheet-grid/composables/useSheetViewport";
import { useHeaderInteraction } from "../../../modules/sheet-grid/input/useHeaderInteraction";
import {
  DEFAULT_SHEET_HEADER_PALETTE,
  paintSheetHeaders,
} from "../../../modules/sheet-grid/rendering/header-painter";
import {
  paintSheetForeground,
  paintSheetUnderlay,
} from "../../../modules/sheet-grid/rendering/overlay-painter";
import type { SheetOverlayPalette } from "../../../modules/sheet-grid/rendering/overlay-types";
import { useCellEditSession } from "../../../shared/cell-editing/useCellEditSession";
import type { MessageKey } from "../../../shared/i18n";

function createNavigationFixture(sheet: Sheet = createSheet("Multi", "sheet-1")) {
  const scope = effectScope();
  const selection = shallowRef<CellSelection>(createCellSelection({ row: 0, column: 0 }));
  const activeCell = computed(() => selection.value.active);
  const geometry = computed(() =>
    createSheetGeometry({ rowCount: 40, columnCount: 20, rowHeight: 20, columnWidth: 40 }),
  );
  const rows = computed(() => createRowVisibilityIndex({ rowCount: 40, defaultRowHeight: 20 }));
  const columns = computed(() =>
    createColumnVisibilityIndex({ columnCount: 20, defaultColumnWidth: 40 }),
  );
  const layout = computed(() => {
    const resolver =
      sheet.mergedCells.length > 0 ? new MergedCellRangeResolver(sheet.mergedCells) : undefined;
    return createSheetViewportLayout({
      geometry: geometry.value,
      rows: rows.value,
      columns: columns.value,
      viewportSize: { width: 400, height: 240 },
      mergeResolver: resolver
        ? { getRangeAt: (address) => resolver.getRangeAtAddress(address) }
        : undefined,
    });
  });
  const ensureGridExtentContains = vi.fn();
  const ensureSelectionVisible = vi.fn();
  const startDragSelection = vi.fn();
  const nav = scope.run(() =>
    useSheetGridSelectionAndNavigation({
      getSheet: () => sheet,
      isFormatPainterActive: () => false,
      selection,
      activeCell,
      layout,
      geometry,
      navigationRows: rows,
      navigationColumns: columns,
      outlineHiddenColumnSet: computed(() => new Set<number>()),
      selectedImageId: ref<string | null>(null),
      clearContextMenus: vi.fn(),
      getReferenceEditor: () => null,
      editSession: useCellEditSession({ onCommit: () => true }),
      formulaReferenceRange: ref(),
      setFormulaReferenceDragEditor: vi.fn(),
      isEditing: computed(() => false),
      isComposing: computed(() => false),
      hasActiveDimensionResize: () => false,
      hasPendingClipboardRange: () => false,
      hasActiveTransparentColor: () => false,
      cancelTransparentColor: vi.fn(),
      hasActivePictureCrop: () => false,
      onPictureCropKeydown: vi.fn(),
      dimensionReadOnly: () => false,
      ensureGridExtentContains,
      ensureSelectionVisible,
      emitViewState: vi.fn(),
      focusEditor: vi.fn(),
      finishCellEdit: () => true,
      cancelCellEdit: vi.fn(),
      onCellEditorBlur: vi.fn(),
      deferSelectionWhileComposing: () => false,
      stopDragSelection: vi.fn(),
      startDragSelection,
      stopFormulaReferenceDragInternal: vi.fn(),
      startFormulaReferenceDrag: vi.fn(),
      requestDimensionResize: vi.fn(),
      startDimensionResize: vi.fn(),
      stopDimensionResize: vi.fn(),
      clearPendingClipboard: vi.fn(),
      handleHistoryShortcut: () => false,
      onCancelFormatPainter: vi.fn(),
    }),
  )!;
  return {
    scope,
    sheet,
    selection,
    layout,
    geometry,
    nav,
    ensureGridExtentContains,
    ensureSelectionVisible,
    startDragSelection,
  };
}

function createCanvasContextMock() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    getTransform: vi.fn(() => ({ a: 1, d: 1, e: 0, f: 0 })),
    fillRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fillText: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    measureText: vi.fn(() => ({ width: 80 })),
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    lineCap: "butt",
    lineDashOffset: 0,
  } as unknown as CanvasRenderingContext2D;
}

const overlayPalette: SheetOverlayPalette = {
  actionPrimary: "#3b82f6",
  mutedText: "#64748b",
  panel: "#ffffff",
  inverseText: "#ffffff",
  iconHover: "rgb(32 36 44 / 12%)",
  formulaReferenceColors: ["#ef4444", "#22c55e"],
};

describe("sheet-grid multi-range selection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("Ctrl+Click and Cmd+Click add cell ranges while Shift+Click extends the newest range", () => {
    const { scope, selection, nav } = createNavigationFixture();
    try {
      nav.onCellMouseDown({ row: 0, column: 0 }, new MouseEvent("mousedown", { button: 0 }));
      expect(getSelectionRanges(selection.value)).toEqual([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      ]);

      nav.onCellMouseDown(
        { row: 2, column: 3 },
        new MouseEvent("mousedown", { button: 0, ctrlKey: true }),
      );
      expect(selection.value.active).toEqual({ row: 2, column: 3 });
      expect(getSelectionRanges(selection.value)).toEqual([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 2, column: 3 }, end: { row: 2, column: 3 } },
      ]);

      nav.onCellMouseDown(
        { row: 3, column: 4 },
        new MouseEvent("mousedown", { button: 0, shiftKey: true, ctrlKey: true }),
      );
      expect(selection.value.active).toEqual({ row: 2, column: 3 });
      expect(getSelectionRanges(selection.value)).toEqual([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 2, column: 3 }, end: { row: 3, column: 4 } },
      ]);

      nav.onCellMouseDown(
        { row: 5, column: 1 },
        new MouseEvent("mousedown", { button: 0, metaKey: true }),
      );
      expect(getSelectionRanges(selection.value)).toEqual([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 2, column: 3 }, end: { row: 3, column: 4 } },
        { start: { row: 5, column: 1 }, end: { row: 5, column: 1 } },
      ]);
    } finally {
      scope.stop();
    }
  });

  test("navigateToRanges normalizes ranges, rejects empty arrays, and keeps additionalRanges equality accurate", () => {
    const sheet = createSheet("Merged", "sheet-m");
    sheet.mergedCells = [{ start: { row: 1, column: 1 }, end: { row: 2, column: 2 } }];
    const { scope, selection, nav, ensureGridExtentContains, ensureSelectionVisible } =
      createNavigationFixture(sheet);
    try {
      expect(nav.navigateToRanges([])).toBe(false);

      const applied = nav.navigateToRanges(
        [
          { start: { row: 2, column: 2 }, end: { row: 1, column: 1 } },
          { start: { row: 6, column: 4 }, end: { row: 5, column: 3 } },
        ],
        { row: 2, column: 2 },
      );
      expect(applied).toBe(true);
      expect(selection.value.active).toEqual({ row: 1, column: 1 });
      expect(getSelectionRanges(selection.value)).toEqual([
        { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } },
        { start: { row: 5, column: 3 }, end: { row: 6, column: 4 } },
      ]);
      expect(ensureGridExtentContains).toHaveBeenCalledWith({ row: 6, column: 4 });
      expect(ensureSelectionVisible).toHaveBeenLastCalledWith({ row: 2, column: 2 }, "cells");

      const copy = createMultiRangeSelection(
        [
          { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } },
          { start: { row: 5, column: 3 }, end: { row: 6, column: 4 } },
        ],
        { row: 1, column: 1 },
      );
      expect(nav.areSelectionsEqual(selection.value, copy)).toBe(true);
      const differentAdditional = createMultiRangeSelection(
        [
          { start: { row: 0, column: 0 }, end: { row: 2, column: 2 } },
          { start: { row: 5, column: 3 }, end: { row: 6, column: 4 } },
        ],
        { row: 1, column: 1 },
      );
      expect(nav.areSelectionsEqual(selection.value, differentAdditional)).toBe(false);
    } finally {
      scope.stop();
    }
  });

  test("Ctrl+Drag preserves baseSelection.additionalRanges through drag moves", () => {
    const scope = effectScope();
    let pointerCell: CellAddress = { row: 3, column: 3 };
    const changes: CellSelection[] = [];
    const drag = scope.run(() =>
      useDragSelection({
        getCellAtClientPoint: () => pointerCell,
        getScroller: () => null,
        getViewportSize: () => ({ width: 400, height: 300 }),
        onComplete: vi.fn(),
        onEnsureGridExtentContains: vi.fn(),
        onEnsureGridExtentCoversViewport: vi.fn(),
        onScrollPositionChange: vi.fn(),
        onSelectionChange: (next) => changes.push(next),
      }),
    )!;
    try {
      const base = beginAdditionalCellSelection(createCellSelection({ row: 0, column: 0 }), {
        row: 2,
        column: 2,
      });
      drag.start(base, new MouseEvent("mousedown", { buttons: 1, clientX: 0, clientY: 0 }));
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 12, clientY: 12 }));
      pointerCell = { row: 4, column: 5 };
      window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 24, clientY: 24 }));
      window.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));

      expect(changes).toHaveLength(2);
      expect(getSelectionRanges(changes[1]!)).toEqual([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 2, column: 2 }, end: { row: 4, column: 5 } },
      ]);
    } finally {
      scope.stop();
    }
  });

  test("row/column header Ctrl+Click and Ctrl+Drag add non-contiguous axis selections", () => {
    const { scope, selection, nav, ensureGridExtentContains } = createNavigationFixture();
    try {
      nav.onRowHeaderSelect({ row: 1, shiftKey: false });
      nav.onRowHeaderSelect({ row: 4, shiftKey: false, ctrlKey: true });
      nav.onRowHeaderSelect({ row: 5, shiftKey: true });
      expect(getSelectionRanges(selection.value, { rowCount: 40, columnCount: 20 })).toEqual([
        { start: { row: 1, column: 0 }, end: { row: 1, column: 19 } },
        { start: { row: 4, column: 0 }, end: { row: 5, column: 19 } },
      ]);
      // Must not expand grid extent to MAX_SHEET_COLUMNS for whole-row selections.
      expect(ensureGridExtentContains).not.toHaveBeenCalledWith({
        row: 1,
        column: MAX_SHEET_COLUMNS - 1,
      });

      nav.onColumnHeaderSelect({ column: 2, shiftKey: false, ctrlKey: true });
      expect(getSelectionRanges(selection.value, { rowCount: 40, columnCount: 20 })).toEqual([
        { start: { row: 1, column: 0 }, end: { row: 1, column: 19 } },
        { start: { row: 4, column: 0 }, end: { row: 5, column: 19 } },
        { start: { row: 0, column: 2 }, end: { row: 39, column: 2 } },
      ]);
    } finally {
      scope.stop();
    }
  });

  test("useHeaderInteraction forwards ctrlKey || metaKey and avoids axisDragStart on Ctrl+Click", () => {
    const geometry = createSheetGeometry({
      rowCount: 8,
      columnCount: 8,
      rowHeight: 20,
      columnWidth: 40,
    });
    const rows = createRowVisibilityIndex({ rowCount: 8, defaultRowHeight: 20 });
    const layout = createSheetViewportLayout({
      geometry,
      rows,
      viewportSize: { width: 200, height: 120 },
    });
    const callbacks = {
      selectAxis: vi.fn(),
      selectAll: vi.fn(),
      resizeStart: vi.fn(),
      resize: vi.fn(),
      autoFitAxis: vi.fn(),
      quickInsert: vi.fn(),
      quickInsertHover: vi.fn(),
      axisDragStart: vi.fn(),
      openContextMenu: vi.fn(),
    };
    const interaction = useHeaderInteraction({
      getFrame: () => createSheetRenderFrame(layout, { width: 36, height: 24 }, 1),
      getSelection: () => ({
        startRow: 0,
        endRow: 0,
        startColumn: 0,
        endColumn: 0,
        mode: "rows",
      }),
      getQuickTools: () => ({ enabled: true, gutter: 16 }),
      getGeometry: () => geometry,
      callbacks,
      onInvalidate: vi.fn(),
    });
    const trigger = { focus: vi.fn() } as unknown as HTMLElement;
    interaction.onPointerDown(
      { x: 24, y: 32 },
      {
        button: 0,
        buttons: 1,
        shiftKey: false,
        ctrlKey: true,
        metaKey: false,
        preventDefault: vi.fn(),
      } as unknown as PointerEvent,
      trigger,
    );
    expect(callbacks.axisDragStart).not.toHaveBeenCalled();
    expect(callbacks.selectAxis).toHaveBeenCalledWith("row", 0, false, true);
  });

  test("Ctrl+Click and Cmd+Click on a hyperlink select the cell without opening the link", () => {
    const scope = effectScope();
    const sheet = createSheet("Links", "sheet-links");
    sheet.cells.set("0:0", {
      content: { kind: "literal", value: "Site" },
      hyperlink: { target: "https://example.com" },
    });
    const geometry = createSheetGeometry({
      rowCount: 10,
      columnCount: 10,
      rowHeight: 20,
      columnWidth: 40,
    });
    const rows = createRowVisibilityIndex({ rowCount: 10, defaultRowHeight: 20 });
    const layout = computed(() =>
      createSheetViewportLayout({
        geometry,
        rows,
        viewportSize: { width: 400, height: 200 },
      }),
    );
    const frame = computed(() =>
      createSheetRenderFrame(layout.value, { width: 40, height: 20 }, 1),
    );
    const rootRef = ref<HTMLElement | null>({
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 200 }),
    } as unknown as HTMLElement);
    const onCellMouseDown = vi.fn();
    const onOpenHyperlink = vi.fn();
    const surface = scope.run(() =>
      useSheetGridSurfaceInteraction({
        getSheet: () => sheet,
        getWorkbookRevision: () => 1,
        rootRef,
        scale: computed(() => 1),
        rulerInset: computed(() => 0),
        renderFrame: frame,
        layout,
        effectiveFreeze: computed(() => ({ rows: 0, columns: 0 })),
        activeCell: computed(() => ({ row: 0, column: 0 })),
        headerState: ref({}),
        headerInput: {
          onPointerDown: () => false,
          onPointerMove: () => undefined,
          onPointerLeave: () => undefined,
          onContextMenu: () => false,
          onKeyDown: () => false,
          focus: () => undefined,
        },
        getPageMarginDragCursor: () => undefined,
        getPageBreakDragCursor: () => undefined,
        startPageBreakDrag: () => false,
        hoverPageBreakDrag: () => undefined,
        clearPageBreakDragHover: () => undefined,
        getDimensionResizeAxis: () => undefined,
        isAxisMoveDragActive: () => false,
        getOwnedImageLayer: () => undefined,
        getImageLayer: () => undefined,
        isFormatPainterActive: () => false,
        getReferenceEditor: () => null,
        hasActiveShapeTextEdit: () => false,
        commitShapeTextEdit: () => true,
        flushPendingEquationEdit: () => true,
        onCellMouseDown,
        onCellDoubleClick: vi.fn(),
        openCellContextMenu: vi.fn(),
        onEditorKeydown: vi.fn(),
        onOpenHyperlink,
        isNotePreviewDisabled: () => false,
        getShowActiveNote: () => false,
        getShowAllNotes: () => false,
        getHiddenNoteKeys: () => [],
        getNoteDraft: () => undefined,
        isEditing: () => false,
        isSelectionDragging: () => false,
        isFreezeDragging: () => false,
        hasContextMenuOpen: () => false,
        isTransparentColorActive: () => false,
        cancelTransparentColor: vi.fn(),
        isPictureCropActive: () => false,
        finishPictureCrop: () => true,
        notePreviewRefs: ref([]),
      }),
    )!;
    try {
      const clickAtCell = (modifiers: { ctrlKey?: boolean; metaKey?: boolean }) => {
        const down = {
          button: 0,
          pointerId: 1,
          clientX: 50,
          clientY: 30,
          shiftKey: false,
          ctrlKey: Boolean(modifiers.ctrlKey),
          metaKey: Boolean(modifiers.metaKey),
          currentTarget: rootRef.value,
          preventDefault: vi.fn(),
          stopPropagation: vi.fn(),
        } as unknown as PointerEvent;
        surface.onSurfacePointerDown(down);
        const up = new MouseEvent("pointerup", { clientX: 50, clientY: 30 }) as PointerEvent;
        Object.defineProperty(up, "pointerId", { value: 1 });
        window.dispatchEvent(up);
      };

      clickAtCell({ ctrlKey: true });
      clickAtCell({ metaKey: true });
      expect(onOpenHyperlink).not.toHaveBeenCalled();
      expect(onCellMouseDown).toHaveBeenCalledTimes(2);

      clickAtCell({});
      expect(onOpenHyperlink).toHaveBeenCalledWith({ row: 0, column: 0 });
    } finally {
      scope.stop();
    }
  });

  test("overlay state and painters render disjoint multi-range fills, separate outlines, and multi-header highlights", () => {
    const scope = effectScope();
    const sheet = createSheet("Overlay", "sheet-o");
    const geometry = computed(() =>
      createSheetGeometry({ rowCount: 10, columnCount: 10, rowHeight: 20, columnWidth: 40 }),
    );
    const rows = createRowVisibilityIndex({ rowCount: 10, defaultRowHeight: 20 });
    const layout = computed(() =>
      createSheetViewportLayout({
        geometry: geometry.value,
        rows,
        viewportSize: { width: 320, height: 160 },
      }),
    );
    const renderFrame = computed(() =>
      createSheetRenderFrame(layout.value, { width: 36, height: 24 }, 1),
    );
    const selection = shallowRef<CellSelection>(
      createMultiRangeSelection(
        [
          { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } },
          { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } },
        ],
        { row: 1, column: 1 },
      ),
    );
    const selectedRange = computed(() =>
      getSelectionRange(selection.value, { rowCount: 10, columnCount: 10 }),
    );
    const overlay = scope.run(() =>
      useSheetGridOverlayState({
        getSheet: () => sheet,
        t: (key: MessageKey) => String(key),
        selection,
        selectedRange,
        activeCell: computed(() => selection.value.active),
        layout,
        geometry,
        renderExtent: computed(() => ({ rowCount: 10, columnCount: 10 })),
        renderFrame,
        effectiveFreeze: computed(() => ({ rows: 0, columns: 0 })),
        scale: computed(() => 1),
        rootRef: ref(null),
        headerQuickToolsEnabled: computed(() => false),
        quickToolsAvailable: computed(() => false),
        quickToolsGutter: computed(() => 0),
        rowOutlineGutter: computed(() => 0),
        columnOutlineHeaderHeight: computed(() => 0),
        showHeaders: () => true,
        highlightEnabled: () => false,
        highlightColor: () => "#22a06b",
        isEditing: ref(false),
        isComposing: ref(false),
        getReferenceEditor: () => null,
        activeCellOutlineRects: computed(() =>
          layout.value.getRangeFragments({
            start: { row: 1, column: 1 },
            end: { row: 1, column: 1 },
          }),
        ),
        selectedRangeRects: computed(() => layout.value.getRangeFragments(selectedRange.value)),
        formulaReferenceGroups: computed(() => []),
        clipboardRangeRects: computed(() => []),
        clipboardMode: ref(null),
        fillPreviewRects: computed(() => []),
        selectionBorderPreviewRange: ref(),
        axisOperationPreview: computed(() => undefined),
        axisMoveDrag: ref(),
        dimensionResize: ref(),
        onRowHeaderSelect: vi.fn(),
        onColumnHeaderSelect: vi.fn(),
        onCornerClick: vi.fn(),
        onDimensionResizeStart: vi.fn(),
        onDimensionResizeRequest: vi.fn(),
        onAutoFitAxis: vi.fn(),
        onQuickInsert: vi.fn(),
        onQuickInsertHover: vi.fn(),
        onAxisDragStart: vi.fn(),
        openAxisContextMenu: vi.fn(),
        getSurfacePoint: () => ({ x: 0, y: 0 }),
      }),
    )!;
    try {
      expect(overlay.overlayState.value.rangeRectGroups).toHaveLength(2);
      expect(overlay.headerSelection.value.rowRanges).toEqual([
        { start: 0, end: 1 },
        { start: 1, end: 2 },
      ]);
      expect(overlay.headerSelection.value.columnRanges).toEqual([
        { start: 0, end: 1 },
        { start: 1, end: 2 },
      ]);

      // Verify overlapping fill rects are decomposed into non-overlapping disjoint rects.
      const underlayCtx = createCanvasContextMock();
      paintSheetUnderlay(
        underlayCtx,
        renderFrame.value,
        overlay.overlayState.value,
        overlayPalette,
      );
      const fillRects = vi
        .mocked(underlayCtx.fillRect)
        .mock.calls.map(([x, y, width, height]) => ({ x, y, width, height }));
      expect(fillRects.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < fillRects.length; i += 1) {
        for (let j = i + 1; j < fillRects.length; j += 1) {
          const a = fillRects[i]!;
          const b = fillRects[j]!;
          const overlaps =
            a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height;
          expect(overlaps).toBe(false);
        }
      }
      // The active B2 cell retains its own background inside the selection outline.
      const coversCellCenter = (row: number, column: number) => {
        const rect = layout.value.getCellViewportRect({ row, column })!;
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        return fillRects.some(
          (fill) =>
            x >= fill.x && x < fill.x + fill.width && y >= fill.y && y < fill.y + fill.height,
        );
      };
      expect(
        [0, 1, 2].map((row) => [0, 1, 2].map((column) => coversCellCenter(row, column))),
      ).toEqual([
        [true, true, false],
        [true, false, true],
        [false, true, true],
      ]);
      const cell = layout.value.getCellViewportRect({ row: 1, column: 1 })!;
      expect(fillRects.reduce((sum, rect) => sum + rect.width * rect.height, 0)).toBe(
        6 * cell.width * cell.height,
      );

      // Both selection rectangles keep their own outlines. The active cell is
      // identified by its untinted background, without a third outline.
      const fgCtx = createCanvasContextMock();
      paintSheetForeground(fgCtx, renderFrame.value, overlay.overlayState.value, overlayPalette, 0);
      expect(fgCtx.stroke).toHaveBeenCalledTimes(2);
      expect(vi.mocked(fgCtx.moveTo).mock.calls.filter((_, index) => index % 4 === 0)).toEqual([
        [-0.5, -0.5],
        [cell.x - 0.5, cell.y - 0.5],
      ]);

      // Header painter highlights only rows 0, 2 (not row 1) when rowRanges = [{0,0}, {2,2}].
      const headerCtx = createCanvasContextMock();
      const headerFills: Array<{ fill: string | CanvasGradient | CanvasPattern; rect: number[] }> =
        [];
      vi.mocked(headerCtx.fillRect).mockImplementation((...args) => {
        headerFills.push({ fill: headerCtx.fillStyle, rect: args });
      });
      paintSheetHeaders(headerCtx, {
        frame: renderFrame.value,
        selection: {
          startRow: 2,
          endRow: 2,
          startColumn: 0,
          endColumn: 0,
          mode: "cells",
          rowRanges: [
            { start: 0, end: 0 },
            { start: 2, end: 2 },
          ],
          columnRanges: [
            { start: 0, end: 0 },
            { start: 3, end: 3 },
          ],
        },
        quickTools: { enabled: false, gutter: 0 },
        palette: DEFAULT_SHEET_HEADER_PALETTE,
      });
      const subtleRowHighlights = headerFills.filter(
        ({ fill, rect }) =>
          fill === DEFAULT_SHEET_HEADER_PALETTE.actionSubtle && rect[0] === 0 && rect[2] === 35,
      );
      expect(subtleRowHighlights.map(({ rect }) => rect[1])).toEqual([24, 64]);
    } finally {
      scope.stop();
    }
  });

  test("useSheetViewport preserves extent for additionalRanges and permissions check all selected ranges", () => {
    const scope = effectScope();
    const sheet = createSheet("ProtectedMulti", "sheet-p");
    sheet.properties.protected = true;
    sheet.cells.set("0:0", { style: { unlocked: true } });
    sheet.cells.set("1:1", { style: { unlocked: true } });
    const selection = shallowRef<CellSelection>(
      createMultiRangeSelection([
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
      ]),
    );
    const viewport = scope.run(() =>
      useSheetViewport({
        initialExtent: { rowCount: 10, columnCount: 10 },
        getGridExtentPolicy: () => ({
          growth: { rowCount: 5, columnCount: 5 },
          tail: { rowCount: 0, columnCount: 0 },
        }),
        getColumnWidths: () => sheet.columnWidths,
        getRowHeights: () => sheet.rowHeights,
        getContentExtent: () => ({ rowCount: 2, columnCount: 2 }),
        getFreezePanes: () => sheet.freezePanes,
        getMergedCells: () => sheet.mergedCells,
        getHiddenRowIntervals: () => [],
        getSelection: () => selection.value,
        onScrollStart: vi.fn(),
        onViewStateChange: vi.fn(),
      }),
    )!;
    const permissions = scope.run(() =>
      useSheetGridPermissions({
        getSheet: () => sheet,
        getReadOnly: () => true,
        getWorkbookRevision: () => 1,
        activeCell: computed(() => selection.value.active),
        selectedRange: computed(() => getSelectionRange(selection.value)),
        selection,
        selectedImageIds: ref([]),
      }),
    )!;
    try {
      expect(permissions.selectionReadOnly.value).toBe(false);

      // Make primary range unlocked (1:1) while additional range includes locked 0:2.
      selection.value = createMultiRangeSelection([
        { start: { row: 0, column: 2 }, end: { row: 0, column: 2 } },
        { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
      ]);
      expect(permissions.selectionReadOnly.value).toBe(true);

      // Restore expands grid extent to include additionalRanges even when primary is near origin,
      // and compactUnusedExtent preserves that extent via getSelectionRanges.
      const farMulti = createMultiRangeSelection([
        { start: { row: 24, column: 12 }, end: { row: 24, column: 12 } },
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      ]);
      selection.value = farMulti;
      const restored = viewport.restore({
        selection: farMulti,
        scrollPosition: { x: 0, y: 0 },
        gridExtent: { rowCount: 10, columnCount: 10 },
      });
      expect(viewport.gridExtent.rowCount).toBeGreaterThanOrEqual(25);
      expect(viewport.gridExtent.columnCount).toBeGreaterThanOrEqual(13);
      expect(restored.selection.additionalRanges).toHaveLength(1);
    } finally {
      scope.stop();
    }
  });
});
