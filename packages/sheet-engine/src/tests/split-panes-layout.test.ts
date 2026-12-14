import { describe, expect, test } from "vitest";
import { createSheetGeometry } from "../geometry.js";
import { createSheetViewportLayout, type SheetSplitPanes } from "../index.js";
import { createColumnVisibilityIndex, createRowVisibilityIndex } from "../visibility.js";

function createTestLayout(options?: {
  rowCount?: number;
  columnCount?: number;
  hiddenRows?: readonly number[];
  hiddenColumns?: readonly number[];
  freeze?: { rows: number; columns: number };
  split?: SheetSplitPanes;
  bodyScrollPosition?: { x: number; y: number };
  viewportSize?: { width: number; height: number };
  mergeResolver?: {
    getRangeAt: (address: { row: number; column: number }) => {
      start: { row: number; column: number };
      end: { row: number; column: number };
    } | null;
  };
}) {
  const rowCount = options?.rowCount ?? 20;
  const columnCount = options?.columnCount ?? 12;
  const geometry = createSheetGeometry({
    rowCount,
    columnCount,
    rowHeight: 20,
    columnWidth: 80,
    hiddenRows: options?.hiddenRows ? new Set(options.hiddenRows) : undefined,
    hiddenColumns: options?.hiddenColumns ? new Set(options.hiddenColumns) : undefined,
  });
  const rows = createRowVisibilityIndex({
    rowCount,
    defaultRowHeight: 20,
    hiddenRows: options?.hiddenRows,
  });
  const columns = createColumnVisibilityIndex({
    columnCount,
    defaultColumnWidth: 80,
    hiddenColumns: options?.hiddenColumns,
  });
  return createSheetViewportLayout({
    geometry,
    rows,
    columns,
    freeze: options?.freeze,
    split: options?.split,
    bodyScrollPosition: options?.bodyScrollPosition,
    viewportSize: options?.viewportSize ?? { width: 400, height: 200 },
    mergeResolver: options?.mergeResolver,
  });
}

describe("split panes viewport layout", () => {
  test("computes 4 independently scrollable pane clips bounded by splitX and splitY", () => {
    const layout = createTestLayout({
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 0, secondary: 240 },
        scrollY: { primary: 20, secondary: 120 },
      },
      viewportSize: { width: 400, height: 200 },
    });

    expect(layout.frozenSize).toEqual({ width: 0, height: 0 });
    expect(layout.freeze).toEqual({ rows: 0, columns: 0 });
    expect(layout.split).toEqual({
      splitX: 160,
      splitY: 80,
      scrollX: { primary: 0, secondary: 240 },
      scrollY: { primary: 20, secondary: 120 },
    });
    expect(layout.bodyScrollPosition).toEqual({ x: 240, y: 120 });

    expect(layout.panes.topLeft.clip).toEqual({ x: 0, y: 0, width: 160, height: 80 });
    expect(layout.panes.top.clip).toEqual({ x: 160, y: 0, width: 240, height: 80 });
    expect(layout.panes.left.clip).toEqual({ x: 0, y: 80, width: 160, height: 120 });
    expect(layout.panes.body.clip).toEqual({ x: 160, y: 80, width: 240, height: 120 });

    expect(layout.panes.topLeft.scroll).toEqual({ x: 0, y: 20 });
    expect(layout.panes.top.scroll).toEqual({ x: 240, y: 20 });
    expect(layout.panes.left.scroll).toEqual({ x: 0, y: 120 });
    expect(layout.panes.body.scroll).toEqual({ x: 240, y: 120 });

    expect(layout.panes.topLeft.rows.map((r) => r.index)).toEqual([1, 2, 3, 4]);
    expect(layout.panes.topLeft.columns.map((c) => c.index)).toEqual([0, 1]);
    expect(layout.panes.top.columns.map((c) => c.index)).toEqual([3, 4, 5]);
    expect(layout.panes.left.rows.map((r) => r.index)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(layout.panes.body.rows.map((r) => r.index)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(layout.panes.body.columns.map((c) => c.index)).toEqual([3, 4, 5]);
  });

  test("resolves getCellAtViewportPoint using the exact quadrant scroll offset", () => {
    const layout = createTestLayout({
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 80, secondary: 320 },
        scrollY: { primary: 20, secondary: 160 },
      },
      viewportSize: { width: 400, height: 200 },
    });

    // topLeft: scroll (80, 20) -> col 1, row 1 at (0, 0)
    expect(layout.getCellAtViewportPoint({ x: 10, y: 10 })).toEqual({ row: 1, column: 1 });
    // top: scroll (320, 20) -> col 4, row 1 at (160, 0)
    expect(layout.getCellAtViewportPoint({ x: 165, y: 10 })).toEqual({ row: 1, column: 4 });
    // left: scroll (80, 160) -> col 1, row 8 at (0, 80)
    expect(layout.getCellAtViewportPoint({ x: 10, y: 85 })).toEqual({ row: 8, column: 1 });
    // body: scroll (320, 160) -> col 4, row 8 at (160, 80)
    expect(layout.getCellAtViewportPoint({ x: 165, y: 85 })).toEqual({ row: 8, column: 4 });

    expect(layout.getCellAtViewportPoint({ x: -1, y: 0 })).toBeNull();
    expect(layout.getCellAtViewportPoint({ x: 400, y: 100 })).toBeNull();
  });

  test("projects getCellViewportRect into requested pane or visible pane when cells repeat across quadrants", () => {
    // Scroll both primary and secondary so row 4 (y=80) and col 2 (x=160) appear in all 4 panes!
    const layout = createTestLayout({
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 80, secondary: 160 },
        scrollY: { primary: 40, secondary: 80 },
      },
      viewportSize: { width: 400, height: 200 },
    });

    const target = { row: 4, column: 2 }; // sheet rect { x: 160, y: 80, width: 80, height: 20 }
    // Visible in body -> default returns body pane rect
    expect(layout.getCellViewportRect(target)).toEqual({ x: 160, y: 80, width: 80, height: 20 });
    expect(layout.getCellViewportRect(target, "body")).toEqual({
      x: 160,
      y: 80,
      width: 80,
      height: 20,
    });
    // Also explicitly queryable in topLeft, top, left
    expect(layout.getCellViewportRect(target, "topLeft")).toEqual({
      x: 80,
      y: 40,
      width: 80,
      height: 20,
    });
    expect(layout.getCellViewportRect(target, "top")).toEqual({
      x: 160,
      y: 40,
      width: 80,
      height: 20,
    });
    expect(layout.getCellViewportRect(target, "left")).toEqual({
      x: 80,
      y: 80,
      width: 80,
      height: 20,
    });

    // Cell visible only in topLeft (row 0, col 0) when primary=(0,0) and secondary=(320,160)
    const scrolledAwayLayout = createTestLayout({
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 0, secondary: 320 },
        scrollY: { primary: 0, secondary: 160 },
      },
      viewportSize: { width: 400, height: 200 },
    });
    expect(scrolledAwayLayout.getPaneForAddress({ row: 0, column: 0 })).toBe("topLeft");
    expect(scrolledAwayLayout.getCellViewportRect({ row: 0, column: 0 })).toEqual({
      x: 0,
      y: 0,
      width: 80,
      height: 20,
    });
  });

  test("projects getRangeFragments into every overlapping quadrant clipped to each pane", () => {
    // Row 4 (y=80..100) and Col 2 (x=160..240) visible in ALL 4 quadrants simultaneously!
    const layout = createTestLayout({
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 80, secondary: 120 },
        scrollY: { primary: 40, secondary: 60 },
      },
      viewportSize: { width: 400, height: 200 },
    });

    // Single cell C5 ({ row: 4, column: 2 }) at sheet { x: 160, y: 80, width: 80, height: 20 }
    const fragments = layout.getRangeFragments({
      start: { row: 4, column: 2 },
      end: { row: 4, column: 2 },
    });

    expect(fragments).toEqual([
      // topLeft: clip (0,0,160,80), scroll (80,40) -> x=80, y=40, w=80, h=20
      { paneId: "topLeft", rect: { x: 80, y: 40, width: 80, height: 20 } },
      // top: clip (160,0,240,80), scroll (120,40) -> x=160+160-120=200, y=40
      { paneId: "top", rect: { x: 200, y: 40, width: 80, height: 20 } },
      // left: clip (0,80,160,120), scroll (80,60) -> x=80, y=80+80-60=100
      { paneId: "left", rect: { x: 80, y: 100, width: 80, height: 20 } },
      // body: clip (160,80,240,120), scroll (120,60) -> x=200, y=100
      { paneId: "body", rect: { x: 200, y: 100, width: 80, height: 20 } },
    ]);

    // Multi-cell range partially clipped at pane boundaries
    const clippedFragments = layout.getRangeFragments({
      start: { row: 1, column: 0 },
      end: { row: 5, column: 3 },
    });
    expect(clippedFragments.map((fragment) => fragment.paneId)).toEqual([
      "topLeft",
      "top",
      "left",
      "body",
    ]);
    for (const fragment of clippedFragments) {
      const clip = layout.panes[fragment.paneId].clip;
      expect(fragment.rect.x).toBeGreaterThanOrEqual(clip.x);
      expect(fragment.rect.y).toBeGreaterThanOrEqual(clip.y);
      expect(fragment.rect.x + fragment.rect.width).toBeLessThanOrEqual(clip.x + clip.width);
      expect(fragment.rect.y + fragment.rect.height).toBeLessThanOrEqual(clip.y + clip.height);
    }
  });

  test("supports 2-way horizontal split (splitX === 0) and 2-way vertical split (splitY === 0)", () => {
    const horizontalOnly = createTestLayout({
      split: {
        splitX: 0,
        splitY: 60,
        scrollX: { primary: 0, secondary: 80 },
        scrollY: { primary: 0, secondary: 100 },
      },
      viewportSize: { width: 320, height: 180 },
    });

    expect(horizontalOnly.panes.topLeft.clip).toEqual({ x: 0, y: 0, width: 0, height: 60 });
    expect(horizontalOnly.panes.top.clip).toEqual({ x: 0, y: 0, width: 320, height: 60 });
    expect(horizontalOnly.panes.left.clip).toEqual({ x: 0, y: 60, width: 0, height: 120 });
    expect(horizontalOnly.panes.body.clip).toEqual({ x: 0, y: 60, width: 320, height: 120 });
    // Header row visibility still populated for topLeft & left when splitX === 0
    expect(horizontalOnly.panes.topLeft.rows.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(horizontalOnly.panes.left.rows.map((r) => r.index)).toEqual([5, 6, 7, 8, 9, 10]);

    expect(horizontalOnly.getCellAtViewportPoint({ x: 10, y: 10 })).toEqual({ row: 0, column: 1 });
    expect(horizontalOnly.getCellAtViewportPoint({ x: 10, y: 65 })).toEqual({ row: 5, column: 1 });

    const verticalOnly = createTestLayout({
      split: {
        splitX: 160,
        splitY: 0,
        scrollX: { primary: 0, secondary: 240 },
        scrollY: { primary: 0, secondary: 40 },
      },
      viewportSize: { width: 320, height: 180 },
    });

    expect(verticalOnly.panes.topLeft.clip).toEqual({ x: 0, y: 0, width: 160, height: 0 });
    expect(verticalOnly.panes.top.clip).toEqual({ x: 160, y: 0, width: 160, height: 0 });
    expect(verticalOnly.panes.left.clip).toEqual({ x: 0, y: 0, width: 160, height: 180 });
    expect(verticalOnly.panes.body.clip).toEqual({ x: 160, y: 0, width: 160, height: 180 });
    // Header column visibility still populated for topLeft & top when splitY === 0
    expect(verticalOnly.panes.topLeft.columns.map((c) => c.index)).toEqual([0, 1]);
    expect(verticalOnly.panes.top.columns.map((c) => c.index)).toEqual([3, 4]);

    expect(verticalOnly.getCellAtViewportPoint({ x: 10, y: 10 })).toEqual({ row: 2, column: 0 });
    expect(verticalOnly.getCellAtViewportPoint({ x: 170, y: 10 })).toEqual({ row: 2, column: 3 });
  });

  test("ignores split when freeze panes are active and treats zero split as unfrozen", () => {
    const frozenLayout = createTestLayout({
      freeze: { rows: 1, columns: 1 },
      split: {
        splitX: 160,
        splitY: 80,
        scrollX: { primary: 80, secondary: 160 },
        scrollY: { primary: 40, secondary: 80 },
      },
      bodyScrollPosition: { x: 80, y: 20 },
      viewportSize: { width: 320, height: 160 },
    });

    expect(frozenLayout.split).toBeUndefined();
    expect(frozenLayout.frozenSize).toEqual({ width: 80, height: 20 });
    expect(frozenLayout.bodyScrollPosition).toEqual({ x: 80, y: 20 });
    expect(frozenLayout.getCellAtViewportPoint({ x: 10, y: 10 })).toEqual({ row: 0, column: 0 });

    const zeroSplit = createTestLayout({
      split: {
        splitX: 0,
        splitY: 0,
        scrollX: { primary: 0, secondary: 0 },
        scrollY: { primary: 0, secondary: 0 },
      },
      bodyScrollPosition: { x: 80, y: 40 },
    });
    expect(zeroSplit.split).toBeUndefined();
    expect(zeroSplit.bodyScrollPosition).toEqual({ x: 80, y: 40 });
  });

  test("clamps split positions and per-pane scrolls, and deduplicates forEachVisibleCell", () => {
    const layout = createTestLayout({
      rowCount: 10,
      columnCount: 6,
      split: {
        splitX: 999,
        splitY: 999,
        scrollX: { primary: 9999, secondary: 9999 },
        scrollY: { primary: 9999, secondary: 9999 },
      },
      viewportSize: { width: 240, height: 100 },
    });

    // Total size is 480 x 200; split clamped to 240 x 100
    expect(layout.split).toEqual({
      splitX: 240,
      splitY: 100,
      scrollX: { primary: 240, secondary: 480 },
      scrollY: { primary: 100, secondary: 200 },
    });

    // Deduplicates visible cells across overlapping panes
    const overlapLayout = createTestLayout({
      rowCount: 4,
      columnCount: 4,
      split: {
        splitX: 160,
        splitY: 40,
        scrollX: { primary: 0, secondary: 0 },
        scrollY: { primary: 0, secondary: 0 },
      },
      viewportSize: { width: 320, height: 80 },
    });
    const seen = new Set<string>();
    let calls = 0;
    overlapLayout.forEachVisibleCell((address) => {
      calls += 1;
      seen.add(`${address.row}:${address.column}`);
    });
    expect(calls).toBe(seen.size);
    expect(overlapLayout.getScrollPositionForAddress({ row: 3, column: 3 }, "topLeft")).toEqual({
      x: 160,
      y: 40,
    });
  });

  test("resolves merged cell anchors and hidden axes cleanly inside split panes", () => {
    const merge = { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } };
    const layout = createTestLayout({
      hiddenRows: [4],
      hiddenColumns: [3],
      split: {
        splitX: 160,
        splitY: 60,
        scrollX: { primary: 0, secondary: 80 },
        scrollY: { primary: 0, secondary: 20 },
      },
      viewportSize: { width: 320, height: 120 },
      mergeResolver: {
        getRangeAt: ({ row, column }) =>
          row >= 1 && row <= 2 && column >= 1 && column <= 2 ? merge : null,
      },
    });

    // Clicking tail of merge (row 2, col 2) inside body pane (x=160+80=240 at col 2? body scrollX=80 -> col 1 starts at x=160, col 2 starts at x=240)
    expect(layout.getCellAtViewportPoint({ x: 250, y: 90 })).toEqual({ row: 1, column: 1 });
    expect(layout.getCellRect({ row: 4, column: 0 })).toBeNull();
    expect(layout.getCellRect({ row: 0, column: 3 })).toBeNull();
  });
});
