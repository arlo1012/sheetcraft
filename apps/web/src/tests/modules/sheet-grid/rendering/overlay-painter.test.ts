import { describe, expect, test, vi } from "vitest";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { createSheetRenderFrame } from "../../../../modules/sheet-rendering/sheet-render-frame";
import {
  paintSheetChrome,
  paintSheetForeground,
  paintSheetUnderlay,
} from "../../../../modules/sheet-grid/rendering/overlay-painter";
import type { SheetOverlayPalette } from "../../../../modules/sheet-grid/rendering/overlay-types";

function createContext() {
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
    stroke: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 80 })),
  } as unknown as CanvasRenderingContext2D;
}

const palette: SheetOverlayPalette = {
  actionPrimary: "#3b82f6",
  mutedText: "#64748b",
  panel: "#ffffff",
  inverseText: "#ffffff",
  iconHover: "rgb(32 36 44 / 12%)",
  formulaReferenceColors: ["#ef4444", "#22c55e"],
};

function createFrame() {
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
    freeze: { rows: 1, columns: 1 },
    viewportSize: { width: 120, height: 80 },
  });
  return createSheetRenderFrame(layout, { width: 36, height: 24 }, 1);
}

describe("overlay painter", () => {
  test("paints a single-cell selection once at the former one-pixel border position", () => {
    const frame = createFrame();
    const context = createContext();
    const fragments = frame.layout.getRangeFragments({
      start: { row: 2, column: 2 },
      end: { row: 2, column: 2 },
    });

    paintSheetForeground(
      context,
      frame,
      { rangeRects: fragments, activeRects: fragments },
      palette,
      0,
    );

    expect(context.stroke).toHaveBeenCalledTimes(1);
    expect(context.moveTo).toHaveBeenCalledTimes(4);
    expect(context.lineWidth).toBe(1);
    expect(context.moveTo).toHaveBeenNthCalledWith(1, 79.5, 39.5);
    expect(context.lineTo).toHaveBeenNthCalledWith(1, 119.5, 39.5);
    expect(context.lineTo).toHaveBeenNthCalledWith(2, 119.5, 59.5);
  });

  test.each([
    [1, 2, 80, 20, 40, 20],
    [2, 1, 40, 40, 40, 20],
  ])(
    "paints one outer border and leaves the active cell unshaded for selection ending at %i,%i",
    (row, column, x, y, w, h) => {
      const frame = createFrame();
      const context = createContext();
      const start = { row: 1, column: 1 };
      const state = {
        activeRects: frame.layout.getRangeFragments({ start, end: start }),
        rangeRects: frame.layout.getRangeFragments({ start, end: { row, column } }),
      };
      paintSheetUnderlay(context, frame, state, palette);
      paintSheetForeground(context, frame, state, palette, 0);
      expect(context.stroke).toHaveBeenCalledTimes(1);
      expect(context.fillRect).toHaveBeenCalledTimes(1);
      expect(context.fillRect).toHaveBeenCalledWith(x, y, w, h);
    },
  );

  test("preserves the unshaded single cell and opens only the right edge for overflow", () => {
    const frame = createFrame();
    const activeRects = frame.layout.getRangeFragments({
      start: { row: 2, column: 2 },
      end: { row: 2, column: 2 },
    });
    function draw(editing: boolean, editingOverflowRight = false) {
      const ctx = createContext();
      const state = { activeRects, rangeRects: activeRects, editing, editingOverflowRight };
      paintSheetUnderlay(ctx, frame, state, palette);
      paintSheetForeground(ctx, frame, state, palette, 0);
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
      expect(ctx.fillRect).not.toHaveBeenCalled();
      return [
        vi.mocked(ctx.fillRect).mock.calls,
        vi.mocked(ctx.moveTo).mock.calls,
        vi.mocked(ctx.lineTo).mock.calls,
      ];
    }
    expect(draw(true)).toEqual(draw(false));
    expect(draw(true, true)[2]).toEqual([
      [119.5, 39.5],
      [79.5, 59.5],
      [79.5, 39.5],
    ]);
  });

  test.each([0.9, 1.25, 1.5, 2])(
    "aligns selection stroke edges to physical pixels at density %s",
    (density) => {
      const frame = createFrame();
      const context = createContext();
      vi.mocked(context.getTransform).mockReturnValue({
        a: density,
        d: density,
        e: 0,
        f: 0,
      } as DOMMatrix);
      const fragments = frame.layout.getRangeFragments({
        start: { row: 2, column: 2 },
        end: { row: 2, column: 2 },
      });

      paintSheetForeground(context, frame, { rangeRects: fragments }, palette, 0);

      const [x, y] = vi.mocked(context.moveTo).mock.calls[0]!;
      const halfWidth = (context.lineWidth * density) / 2;
      expect(x * density + halfWidth).toBeCloseTo(Math.round(80 * density));
      expect(y * density + halfWidth).toBeCloseTo(Math.round(40 * density));
      for (const center of [x * density, y * density]) {
        expect(center - halfWidth).toBeCloseTo(Math.round(center - halfWidth));
        expect(center + halfWidth).toBeCloseTo(Math.round(center + halfWidth));
      }
    },
  );

  test("clips and translates body fragments once before painting underlay fills", () => {
    const frame = createFrame();
    const context = createContext();
    const fragments = frame.layout.getRangeFragments({
      start: { row: 0, column: 0 },
      end: { row: 2, column: 2 },
    });

    paintSheetUnderlay(context, frame, { rangeRects: fragments, readingRects: fragments }, palette);

    expect(context.translate).toHaveBeenCalledWith(36, 24);
    expect(context.rect).toHaveBeenCalledWith(0, 0, 40, 20);
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 40, 20);
  });

  test.each([
    [1.25, 1, 1],
    [2, 1, 1],
    [4, 1, 1],
    [1.25, 2, 2],
    [0.8, 1.25, 1],
  ])("keeps selection width stable at zoom %s, DPR %s", (zoom, dpr, physicalWidth) => {
    const frame = { ...createFrame(), scale: zoom };
    const context = createContext();
    const density = zoom * dpr;
    vi.mocked(context.getTransform).mockReturnValue({
      a: density,
      d: density,
      e: 0.3,
      f: -0.65,
    } as DOMMatrix);
    const fragments = frame.layout.getRangeFragments({
      start: { row: 0, column: 0 },
      end: { row: 2, column: 2 },
    });
    paintSheetForeground(context, frame, { rangeRects: fragments }, palette, 0);
    expect(context.lineWidth * density).toBeCloseTo(physicalWidth);
    expect(context.stroke).toHaveBeenCalledTimes(4);
    expect(context.moveTo).toHaveBeenCalledTimes(8);
    for (const [x, y, width, height] of vi.mocked(context.rect).mock.calls) {
      for (const edge of [
        x * density + 0.3,
        (x + width) * density + 0.3,
        y * density - 0.65,
        (y + height) * density - 0.65,
      ])
        expect(edge).toBeCloseTo(Math.round(edge), 9);
    }
    for (const [index, [x1, y1]] of vi.mocked(context.moveTo).mock.calls.entries()) {
      const [, y2] = vi.mocked(context.lineTo).mock.calls[index]!;
      const center = y1 === y2 ? y1 * density - 0.65 : x1 * density + 0.3;
      for (const edge of [center - physicalWidth / 2, center + physicalWidth / 2])
        expect(edge).toBeCloseTo(Math.round(edge), 9);
    }
  });

  test("does not draw duplicate range-outline seams where frozen fragments meet", () => {
    const frame = createFrame();
    const context = createContext();
    const fragments = frame.layout.getRangeFragments({
      start: { row: 0, column: 0 },
      end: { row: 2, column: 2 },
    });

    paintSheetForeground(context, frame, { rangeRects: fragments }, palette, 0);

    // Four frozen fragments contribute their outer edges only (eight segments,
    // batched into one stroke per fragment), rather than outlining all four sides (sixteen).
    expect(context.stroke).toHaveBeenCalledTimes(4);
    expect(context.moveTo).toHaveBeenCalledTimes(8);
  });

  test("uses the shared clock for clipboard dashes and paints reference fills after borders", () => {
    const frame = createFrame();
    const context = createContext();
    const fragments = frame.layout.getRangeFragments({
      start: { row: 1, column: 1 },
      end: { row: 1, column: 1 },
    });

    paintSheetForeground(
      context,
      frame,
      {
        referenceGroups: [{ key: "ref", colorIndex: 0, rects: fragments, active: true }],
        clipboardRects: fragments,
      },
      palette,
      120,
    );

    expect(context.fillRect).toHaveBeenCalledWith(40, 20, 40, 20);
    expect(context.setLineDash).toHaveBeenCalledWith([5, 3]);
    expect(context.lineDashOffset).toBe(-2);
  });

  test("projects freeze chrome and operation previews into surface coordinates", () => {
    const frame = createFrame();
    const context = createContext();

    paintSheetChrome(
      context,
      frame,
      {
        freezeHandles: { visible: true, hovered: "rowStarter" },
        axisOperationPreview: { axis: "row", offset: 30, label: "Insert row" },
      },
      palette,
    );

    expect(context.fillRect).toHaveBeenCalledWith(0, 44, 156, 1);
    expect(context.fillRect).toHaveBeenCalledWith(36, 53, 120, 2);
    expect(context.fillText).toHaveBeenCalledWith("Insert row", 51, 72);
  });
});
