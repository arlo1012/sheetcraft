import { computed, ref } from "vue";
import { describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellContent,
  setCellValue,
  type CellAddress,
} from "@sheetcraft/core/workbook";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { createCellSelection } from "@sheetcraft/sheet-engine/selection";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { createSheetRenderFrame } from "../../modules/sheet-rendering/sheet-render-frame";
import { paintSheetForeground } from "../../modules/sheet-grid/rendering/overlay-painter";
import type {
  SheetAuditArrowInput,
  SheetOverlayPalette,
} from "../../modules/sheet-grid/rendering/overlay-types";
import { useSheetGridOverlayState } from "../../modules/sheet-grid/composables/useSheetGridOverlayState";

function createCanvasMock() {
  const strokeStyles: string[] = [];
  const fillStyles: string[] = [];
  const lineDashes: number[][] = [];
  const ctx = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineDashOffset: 0,
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    getTransform: vi.fn(() => ({ a: 1, d: 1, e: 0, f: 0 })),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(() => {
      strokeStyles.push(String(ctx.strokeStyle));
    }),
    fill: vi.fn(() => {
      fillStyles.push(String(ctx.fillStyle));
    }),
    setLineDash: vi.fn((segments: number[]) => {
      lineDashes.push([...segments]);
    }),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 60 })),
  } as unknown as CanvasRenderingContext2D;

  return { ctx, strokeStyles, fillStyles, lineDashes };
}

const palette: SheetOverlayPalette = {
  actionPrimary: "#227c5b",
  mutedText: "#64748b",
  panel: "#ffffff",
  inverseText: "#ffffff",
  iconHover: "rgb(32 36 44 / 12%)",
  formulaReferenceColors: ["#2f6fed", "#c93f37"],
};

function createTestLayout() {
  const geometry = createSheetGeometry({
    rowCount: 12,
    columnCount: 12,
    rowHeight: 20,
    columnWidth: 50,
  });
  const rows = createRowVisibilityIndex({ rowCount: 12, defaultRowHeight: 20 });
  const layout = createSheetViewportLayout({
    geometry,
    rows,
    freeze: { rows: 0, columns: 0 },
    viewportSize: { width: 400, height: 240 },
  });
  const frame = createSheetRenderFrame(layout, { width: 32, height: 24 }, 1);
  return { geometry, layout, frame };
}

describe("auditing and spill overlay state & painter", () => {
  test("computes same-sheet and cross-sheet arrows and paints blue/red colors, dots, arrowheads, and badges", () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    const { geometry, layout, frame } = createTestLayout();

    const arrowsRef = ref<readonly SheetAuditArrowInput[]>([
      {
        id: "same-normal",
        direction: "precedents",
        fromCell: { row: 0, column: 0 }, // A1 center = (25, 10)
        toCell: { row: 1, column: 2 }, // C2 center = (125, 30)
        isError: false,
        crossSheet: false,
      },
      {
        id: "same-error",
        direction: "dependents",
        fromCell: { row: 2, column: 0 },
        toCell: { row: 2, column: 1 },
        isError: true,
        crossSheet: false,
      },
      {
        id: "cross-sheet-prec",
        direction: "precedents",
        fromCell: { row: 3, column: 3 },
        toCell: { row: 3, column: 3 },
        isError: false,
        crossSheet: true,
        externalSheetName: "Sheet2",
      },
    ]);

    const selection = ref(createCellSelection({ row: 1, column: 2 }));
    const overlay = useSheetGridOverlayState({
      getSheet: () => sheet,
      t: (key) => key,
      selection,
      selectedRange: computed(() => ({
        start: selection.value.active,
        end: selection.value.active,
      })),
      activeCell: computed(() => selection.value.active),
      layout: computed(() => layout),
      geometry: computed(() => geometry),
      renderExtent: computed(() => ({ rowCount: 12, columnCount: 12 })),
      renderFrame: computed(() => frame),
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
      highlightColor: () => palette.actionPrimary,
      isEditing: ref(false),
      isComposing: ref(false),
      getReferenceEditor: () => null,
      activeCellOutlineRects: computed(() => []),
      selectedRangeRects: computed(() => []),
      formulaReferenceGroups: computed(() => []),
      clipboardRangeRects: computed(() => []),
      clipboardMode: ref(null),
      fillPreviewRects: computed(() => []),
      selectionBorderPreviewRange: ref(undefined),
      axisOperationPreview: computed(() => undefined),
      auditArrows: computed(() => arrowsRef.value),
      axisMoveDrag: ref(undefined),
      dimensionResize: ref(undefined),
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
    });

    const state = overlay.overlayState.value;
    expect(state.auditArrows).toHaveLength(3);
    expect(state.auditArrows?.[0]).toMatchObject({
      fromPoint: { x: 25, y: 10 },
      toPoint: { x: 125, y: 30 },
      isError: false,
      crossSheet: false,
    });
    expect(state.auditArrows?.[2]).toMatchObject({
      crossSheet: true,
      direction: "precedents",
    });

    const { ctx, strokeStyles, fillStyles, lineDashes } = createCanvasMock();
    paintSheetForeground(ctx, frame, state, palette, 0);

    // Blue arrow (#2563eb) + error arrow (#dc2626), source dots (arc), arrowheads (fill), cross-sheet dashed badge (strokeRect)
    expect(strokeStyles).toContain("#2563eb");
    expect(strokeStyles).toContain("#dc2626");
    expect(fillStyles).toContain("#2563eb");
    expect(fillStyles).toContain("#dc2626");
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.strokeRect).toHaveBeenCalled();
    expect(lineDashes).toContainEqual([4, 3]);
  });

  test("computes and paints glowing blue spill border when active cell is inside getSpillRegion", () => {
    const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
    const sheet = getActiveSheet(workbook);
    setCellContent(
      sheet,
      { row: 1, column: 1 },
      { kind: "formula", formula: { source: "=SEQUENCE(3, 2)" } },
    );
    const evaluator = createWorkbookEvaluator(workbook, sheet.id);
    const { geometry, layout, frame } = createTestLayout();

    // Active cell inside spilled extent (row 2, col 2 = C3 inside B2:C4)
    const activeCellRef = ref<CellAddress>({ row: 2, column: 2 });
    const selection = computed(() => createCellSelection(activeCellRef.value));

    const overlay = useSheetGridOverlayState({
      getSheet: () => sheet,
      t: (key) => key,
      selection,
      selectedRange: computed(() => ({ start: activeCellRef.value, end: activeCellRef.value })),
      activeCell: computed(() => activeCellRef.value),
      layout: computed(() => layout),
      geometry: computed(() => geometry),
      renderExtent: computed(() => ({ rowCount: 12, columnCount: 12 })),
      renderFrame: computed(() => frame),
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
      highlightColor: () => palette.actionPrimary,
      isEditing: ref(false),
      isComposing: ref(false),
      getReferenceEditor: () => null,
      activeCellOutlineRects: computed(() => []),
      selectedRangeRects: computed(() => []),
      formulaReferenceGroups: computed(() => []),
      clipboardRangeRects: computed(() => []),
      clipboardMode: ref(null),
      fillPreviewRects: computed(() => []),
      selectionBorderPreviewRange: ref(undefined),
      axisOperationPreview: computed(() => undefined),
      getSpillRegion: (addr) => evaluator.getSpillRegion?.(addr),
      axisMoveDrag: ref(undefined),
      dimensionResize: ref(undefined),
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
    });

    expect(overlay.overlayState.value.spillBorderIsError).toBe(false);
    expect(overlay.overlayState.value.spillBorderRects).toHaveLength(1);
    expect(overlay.overlayState.value.spillBorderRects?.[0]?.rect).toEqual({
      x: 50,
      y: 20,
      width: 100,
      height: 60,
    });

    const { ctx, strokeStyles } = createCanvasMock();
    paintSheetForeground(ctx, frame, overlay.overlayState.value, palette, 0);
    expect(strokeStyles).toContain("#2563eb");

    // Moving outside the spill region hides the spill border
    activeCellRef.value = { row: 8, column: 8 };
    expect(overlay.overlayState.value.spillBorderRects).toBeUndefined();

    // Blocking a cell turns the spill border into dashed spill-error extent
    setCellValue(sheet, { row: 2, column: 1 }, "block");
    const blockedEval = createWorkbookEvaluator(workbook, sheet.id);
    activeCellRef.value = { row: 1, column: 1 };
    expect(blockedEval.getSpillRegion?.({ row: 1, column: 1 })?.status).toBe("spill-error");
  });
});
