import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import { resolvePictureLayout } from "@sheetcraft/core/picture-frame";
import type { ResolvedShapeFrame } from "@sheetcraft/core/shape-frame";
import {
  isShapeGroupEligibleRoot,
  resolveShapeRootLayout,
  type ShapeGroupEligibleRoot,
} from "@sheetcraft/core/shape-group-planning";
import type {
  SheetAttachmentDrawing,
  SheetCameraDrawing,
  SheetChartDrawing,
  SheetControlDrawing,
  SheetDrawing,
  SheetGraphicDrawing,
  SheetSlicerDrawing,
} from "@sheetcraft/core/sheet-drawings";
import {
  isFramedEquationDrawing,
  type SheetFramedEquationDrawing,
} from "@sheetcraft/core/sheet-drawings";
import { resolveShapeFrame } from "@sheetcraft/core/shape-frame";

export type DrawingClipboardEligibleRoot =
  | ShapeGroupEligibleRoot
  | SheetChartDrawing
  | SheetControlDrawing
  | SheetSlicerDrawing
  | SheetCameraDrawing
  | SheetAttachmentDrawing
  | SheetFramedEquationDrawing
  | (SheetGraphicDrawing & { kind: "equation" });

const WIDGET_CLIPBOARD_KINDS = new Set([
  "equation",
  "chart",
  "control",
  "slicer",
  "camera",
  "attachment",
]);

/** Clipboard admission preserves Chart, Slicer, Camera, Attachment, Control, and Equation sources. */
export function isDrawingClipboardEligibleRoot(
  value: SheetDrawing,
): value is DrawingClipboardEligibleRoot {
  return isShapeGroupEligibleRoot(value) || WIDGET_CLIPBOARD_KINDS.has(value.kind);
}

/** Legacy widget/equation placement is resolved without promoting it into a shape frame or member. */
export function resolveDrawingClipboardRootLayout(
  value: DrawingClipboardEligibleRoot,
  metrics: PictureSheetMetrics,
): ResolvedShapeFrame {
  if (!WIDGET_CLIPBOARD_KINDS.has(value.kind)) {
    return resolveShapeRootLayout(value as ShapeGroupEligibleRoot, metrics);
  }
  if (value.kind === "equation" && isFramedEquationDrawing(value)) {
    return resolveShapeFrame(value.shapeFrame, metrics, value.rotation);
  }
  const legacy = value as Exclude<
    DrawingClipboardEligibleRoot,
    ShapeGroupEligibleRoot | SheetFramedEquationDrawing
  >;
  return resolvePictureLayout(
    {
      x: metrics.columns.visiblePrefix(legacy.anchor.column) + legacy.offsetX,
      y: metrics.rows.visiblePrefix(legacy.anchor.row) + legacy.offsetY,
      width: legacy.width,
      height: legacy.height,
    },
    legacy.rotation,
  );
}

/** Check all admitted roots, including unselected equation siblings in a collection proposal. */
export function assertDrawingClipboardForestLayouts(
  values: readonly SheetDrawing[],
  metrics: PictureSheetMetrics,
): void {
  for (const value of values) {
    if (isDrawingClipboardEligibleRoot(value)) resolveDrawingClipboardRootLayout(value, metrics);
  }
}
