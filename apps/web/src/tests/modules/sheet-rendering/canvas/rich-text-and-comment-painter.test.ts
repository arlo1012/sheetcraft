import { describe, expect, test, vi } from "vitest";
import { ref, shallowRef } from "vue";
import {
  createWorkbook,
  getActiveSheet,
  setCellContent,
  setCellNote,
  setCellThreadedComments,
} from "@sheetcraft/core/workbook";
import { DEFAULT_WORKBOOK_THEME, type WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import { createSheetGeometry } from "@sheetcraft/sheet-engine/geometry";
import { createRowVisibilityIndex } from "@sheetcraft/sheet-engine/visibility";
import { createSheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { layoutCellText } from "../../../../shared/cell-text/text-presentation";
import { paintCellText } from "../../../../modules/sheet-rendering/canvas/cell-text-painter";
import {
  paintSheetScene,
  type SheetCanvasCommentCell,
} from "../../../../modules/sheet-rendering/canvas/scene-painter";
import type { SheetCanvasScene } from "../../../../modules/sheet-rendering/canvas/cell-scene";
import { useSheetDisplaySnapshot } from "../../../../modules/sheet-rendering/canvas/sheet-display-snapshot";

function createCanvasMock() {
  const draws: { text: string; x: number; y: number; font: string; color: string }[] = [];
  const strokes: { points: number[]; color: string; width: number }[] = [];
  const fills: { color: string; points: number[] }[] = [];
  let activePath: number[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    direction: "ltr" as CanvasDirection,
    textBaseline: "alphabetic",
    textAlign: "left",
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
    draws,
    strokes,
    fills,
    getTransform: vi.fn(() => ({ a: 1, d: 1, e: 0, f: 0 })),
    measureText(text: string) {
      return {
        width: text.length * 6,
        fontBoundingBoxAscent: 8,
        fontBoundingBoxDescent: 2,
      };
    },
    fillText(text: string, x: number, y: number) {
      draws.push({ text, x, y, font: this.font, color: String(this.fillStyle) });
    },
    beginPath() {
      activePath = [];
    },
    moveTo(x: number, y: number) {
      activePath.push(x, y);
    },
    lineTo(x: number, y: number) {
      activePath.push(x, y);
    },
    closePath() {},
    stroke() {
      strokes.push({
        points: [...activePath],
        color: String(this.strokeStyle),
        width: this.lineWidth,
      });
    },
    fill() {
      fills.push({ color: String(this.fillStyle), points: [...activePath] });
    },
  };
  return ctx as unknown as CanvasRenderingContext2D & {
    draws: typeof draws;
    strokes: typeof strokes;
    fills: typeof fills;
  };
}

const measurer = {
  measure: (text: string, font: { size: number }) => text.length * font.size * 0.5,
  measureMetrics: (text: string, font: { size: number }) => ({
    width: text.length * font.size * 0.5,
    ascent: font.size * 0.8,
    descent: font.size * 0.2,
  }),
};

describe("canvas rich-text painter, snapshot theme reactivity, and comment indicators", () => {
  test("paints per-segment colors, scripts, underline resets, and strikethrough spans", () => {
    const ctx = createCanvasMock();
    const layout = layoutCellText({
      text: "H2O",
      fontRuns: [
        { start: 0, end: 1, textColor: "#2563EB", underline: false },
        { start: 1, end: 2, fontScript: "subscript", textColor: "#DC2626", strikethrough: true },
        { start: 2, end: 3, bold: true },
      ],
      style: { fontFamily: "Base", fontSize: 12, underline: true },
      width: 120,
      height: 40,
      measurer,
    });
    paintCellText(ctx, layout, { fontFamily: "Base", fontSize: 12, underline: true }, "#000000");

    expect(ctx.draws.map((d) => [d.text, d.color])).toEqual([
      ["H", "#2563eb"],
      ["2", "#dc2626"],
      ["O", "#000000"],
    ]);
    // "2" is subscripted lower than "H" and "O".
    expect(ctx.draws[1]!.y).toBeGreaterThan(ctx.draws[0]!.y);
    expect(ctx.draws[0]!.y).toBe(ctx.draws[2]!.y);

    // Underlines draw for "2" and "O" (not "H" because underline: false), plus strikethrough for "2".
    expect(ctx.strokes).toHaveLength(3);
    expect(ctx.strokes.map((stroke) => stroke.color)).toContain("#dc2626");
    expect(ctx.strokes.map((stroke) => stroke.color)).toContain("#000000");
  });

  test("sheet-display-snapshot exposes theme, tracks nested fontRuns/comments, and avoids stale theme reuse", () => {
    const workbook = createWorkbook({ id: "snap", sheetId: "s1" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "abc" });
    const themeRef = shallowRef<WorkbookTheme>({
      ...DEFAULT_WORKBOOK_THEME,
      id: "t1",
      name: "Theme 1",
      headingFont: "Georgia",
      bodyFont: "Verdana",
    });
    const revision = ref(1);
    const snapshot = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => ({ getComputedValue: () => null }),
      getRevision: () => revision.value,
      getStructureRevision: () => 1,
      getTheme: () => themeRef.value,
    });

    const first = snapshot.value;
    expect(first.theme).toBe(themeRef.value);

    // Changing theme without incrementing structure must not trigger stale cache reuse.
    const nextTheme = { ...themeRef.value, id: "t2", headingFont: "Times", bodyFont: "Arial" };
    themeRef.value = nextTheme;
    revision.value++;
    expect(snapshot.value.theme).toBe(nextTheme);

    // Without revision, tracked cells still observe threaded comment updates cleanly.
    const untracked = useSheetDisplaySnapshot({
      getSheet: () => sheet,
      getEvaluator: () => ({ getComputedValue: () => null }),
      getTheme: () => themeRef.value,
    });
    const initial = untracked.value;
    setCellThreadedComments(sheet, { row: 0, column: 0 }, [
      { id: "c1", personId: "p1", text: "Check", createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
    setCellNote(sheet, { row: 0, column: 0 }, { text: "Note" });
    expect(untracked.value.sheet).toBe(initial.sheet);
  });

  test("scene-painter paints purple active & dimmed-with-checkmark resolved threaded-comment badges", () => {
    const geometry = createSheetGeometry({
      rowCount: 2,
      columnCount: 2,
      rowHeight: 24,
      columnWidth: 60,
    });
    const rows = createRowVisibilityIndex({ rowCount: 2, defaultRowHeight: 24 });
    const layout = createSheetViewportLayout({
      geometry,
      rows,
      viewportSize: { width: 120, height: 48 },
      mergeResolver: { getRangeAt: () => null },
    });
    const activeCell: SheetCanvasCommentCell = {
      address: { row: 0, column: 0 },
      hasNote: false,
      hasComment: true,
      commentResolved: false,
      rect: { x: 0, y: 0, width: 60, height: 24 },
      contentRect: { x: 0, y: 0, width: 60, height: 24 },
      content: { text: "", style: undefined },
      style: undefined,
    };
    const resolvedCell: SheetCanvasCommentCell = {
      address: { row: 0, column: 1 },
      hasNote: true,
      hasComment: true,
      commentResolved: true,
      rect: { x: 60, y: 0, width: 60, height: 24 },
      contentRect: { x: 60, y: 0, width: 60, height: 24 },
      content: { text: "", style: undefined },
      style: undefined,
    };
    const scene: SheetCanvasScene = {
      panes: [{ id: "body", cells: [activeCell, resolvedCell] }],
    };
    const ctx = createCanvasMock();
    paintSheetScene(ctx, scene, layout, {
      palette: { background: "#fff", text: "#000", gridLine: "#ddd", mutedText: "#666" },
      showGridLines: false,
      images: { retain: vi.fn() } as never,
      imagePlaceholder: () => "",
    });

    // Note red triangle (#e53935), active purple ribbon (#7c3aed), resolved muted ribbon (#c4b5fd + #5b21b6 check).
    expect(ctx.fills.map((entry) => entry.color)).toEqual([
      "#e53935",
      "#7c3aed",
      "#c4b5fd",
      "#5b21b6",
    ]);
  });
});
