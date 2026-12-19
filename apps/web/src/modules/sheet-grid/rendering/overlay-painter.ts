import type { Point, Rect } from "@sheetcraft/sheet-engine/geometry";
import type { SheetViewportRangeFragment } from "@sheetcraft/sheet-engine/viewport-layout";
import type { SheetRenderFrame } from "../../sheet-rendering/sheet-render-frame";
import type {
  FreezeHandleTarget,
  SheetAuditArrowOverlay,
  SheetOverlayPalette,
  SheetOverlayState,
} from "./overlay-types";

import { paintGripIcon } from "./grip-painter";
import { createCanvasPixelGrid } from "../../../shared/canvas/pixel-grid";

const BODY_PANES = ["topLeft", "top", "left", "body"] as const;

type Edge = "top" | "right" | "bottom" | "left";

function overlap(start: number, size: number, otherStart: number, otherSize: number): boolean {
  return otherStart < start + size && start < otherStart + otherSize;
}

function hasNeighbour(
  rect: Rect,
  fragments: readonly SheetViewportRangeFragment[],
  edge: Edge,
): boolean {
  return fragments.some(({ rect: other }) => {
    if (other === rect) return false;
    if (edge === "left")
      return (
        other.x + other.width === rect.x && overlap(rect.y, rect.height, other.y, other.height)
      );
    if (edge === "right")
      return rect.x + rect.width === other.x && overlap(rect.y, rect.height, other.y, other.height);
    if (edge === "top")
      return other.y + other.height === rect.y && overlap(rect.x, rect.width, other.x, other.width);
    return rect.y + rect.height === other.y && overlap(rect.x, rect.width, other.x, other.width);
  });
}

function withBodyFragment(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  fragment: SheetViewportRangeFragment,
  paint: () => void,
): void {
  const clip = frame.panes[fragment.paneId].clip;
  if (clip.width <= 0 || clip.height <= 0 || fragment.rect.width <= 0 || fragment.rect.height <= 0)
    return;
  context.save();
  context.translate(frame.body.x, frame.body.y);
  context.beginPath();
  const alignedClip = createCanvasPixelGrid(context).snapRect(clip);
  context.rect(alignedClip.x, alignedClip.y, alignedClip.width, alignedClip.height);
  context.clip();
  paint();
  context.restore();
}

function subtractRect(subject: Rect, cutter: Rect): Rect[] {
  const left = Math.max(subject.x, cutter.x);
  const right = Math.min(subject.x + subject.width, cutter.x + cutter.width);
  const top = Math.max(subject.y, cutter.y);
  const bottom = Math.min(subject.y + subject.height, cutter.y + cutter.height);
  if (left >= right || top >= bottom) return [subject];
  const pieces: Rect[] = [];
  if (subject.y < top) {
    pieces.push({ x: subject.x, y: subject.y, width: subject.width, height: top - subject.y });
  }
  if (bottom < subject.y + subject.height) {
    pieces.push({
      x: subject.x,
      y: bottom,
      width: subject.width,
      height: subject.y + subject.height - bottom,
    });
  }
  if (subject.x < left) {
    pieces.push({ x: subject.x, y: top, width: left - subject.x, height: bottom - top });
  }
  if (right < subject.x + subject.width) {
    pieces.push({
      x: right,
      y: top,
      width: subject.x + subject.width - right,
      height: bottom - top,
    });
  }
  return pieces;
}

function unionDisjointRects(rects: readonly Rect[]): Rect[] {
  if (rects.length <= 1) return [...rects];
  const sorted = [...rects].sort((left, right) => left.x - right.x || left.y - right.y);
  const finished: Rect[] = [];
  let active: Rect[] = [];
  for (const rect of sorted) {
    const nextActive: Rect[] = [];
    for (const candidate of active) {
      if (candidate.x + candidate.width <= rect.x) finished.push(candidate);
      else nextActive.push(candidate);
    }
    active = nextActive;
    let pieces: Rect[] = [rect];
    for (const existing of active) {
      if (pieces.length === 0) break;
      pieces = pieces.flatMap((piece) => subtractRect(piece, existing));
    }
    active.push(...pieces);
  }
  return [...finished, ...active];
}

function paintRangeGroupsFill(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  groups: readonly (readonly SheetViewportRangeFragment[])[],
  color: string,
  alpha: number,
  active: readonly SheetViewportRangeFragment[] = [],
): void {
  context.save();
  context.globalAlpha = alpha;
  context.fillStyle = color;
  for (const paneId of BODY_PANES) {
    const clip = frame.panes[paneId].clip;
    if (clip.width <= 0 || clip.height <= 0) continue;
    const paneRects: Rect[] = [];
    for (const group of groups) {
      for (const fragment of group) {
        if (fragment.paneId === paneId && fragment.rect.width > 0 && fragment.rect.height > 0) {
          paneRects.push(fragment.rect);
        }
      }
    }
    if (paneRects.length === 0) continue;
    let disjoint = unionDisjointRects(paneRects);
    // Leave the active cell in its original fill, even across frozen panes.
    for (const cell of active) {
      if (cell.paneId === paneId)
        disjoint = disjoint.flatMap((rect) => subtractRect(rect, cell.rect));
    }
    context.save();
    context.translate(frame.body.x, frame.body.y);
    context.beginPath();
    const alignedClip = createCanvasPixelGrid(context).snapRect(clip);
    context.rect(alignedClip.x, alignedClip.y, alignedClip.width, alignedClip.height);
    context.clip();
    for (const rect of disjoint) {
      context.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    context.restore();
  }
  context.restore();
}

function paintRangeFill(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  fragments: readonly SheetViewportRangeFragment[],
  color: string,
  alpha: number,
): void {
  context.save();
  context.globalAlpha = alpha;
  context.fillStyle = color;
  for (const fragment of fragments) {
    withBodyFragment(context, frame, fragment, () => {
      const { x, y, width, height } = fragment.rect;
      context.fillRect(x, y, width, height);
    });
  }
  context.restore();
}

function paintRangeOutline(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  fragments: readonly SheetViewportRangeFragment[],
  color: string,
  width: number,
  dash?: readonly number[],
  dashOffset = 0,
  openRight = false,
): void {
  context.save();
  context.strokeStyle = color;
  context.lineCap = "square";
  context.setLineDash(dash ? dash.map((length) => length / frame.scale) : []);
  context.lineDashOffset = dashOffset / frame.scale;
  for (const fragment of fragments) {
    const { rect } = fragment;
    withBodyFragment(context, frame, fragment, () => {
      // Keep the border box's one-screen-pixel outer inset and align its edges
      // using the body translation as well as the backing density.
      const pixels = createCanvasPixelGrid(context, frame.scale);
      const strokeWidth = pixels.screenStrokeWidth(width);
      const inset = pixels.screenStrokeWidth(1);
      const half = strokeWidth / 2;
      const hasLeft = hasNeighbour(rect, fragments, "left");
      const hasTop = hasNeighbour(rect, fragments, "top");
      const hasRight = hasNeighbour(rect, fragments, "right");
      const hasBottom = hasNeighbour(rect, fragments, "bottom");
      const left = hasLeft ? pixels.snapX(rect.x) : pixels.snapX(rect.x) - inset + half;
      const top = hasTop ? pixels.snapY(rect.y) : pixels.snapY(rect.y) - inset + half;
      const right = hasRight
        ? pixels.snapX(rect.x + rect.width)
        : pixels.snapX(rect.x + rect.width) - half;
      const bottom = hasBottom
        ? pixels.snapY(rect.y + rect.height)
        : pixels.snapY(rect.y + rect.height) - half;
      context.lineWidth = strokeWidth;
      if (!dash) {
        context.beginPath();
        if (!hasTop) {
          context.moveTo(left, top);
          context.lineTo(right, top);
        }
        if (!hasRight && !openRight) {
          context.moveTo(right, top);
          context.lineTo(right, bottom);
        }
        if (!hasBottom) {
          context.moveTo(right, bottom);
          context.lineTo(left, bottom);
        }
        if (!hasLeft) {
          context.moveTo(left, bottom);
          context.lineTo(left, top);
        }
        context.stroke();
      } else {
        if (!hasTop) {
          context.beginPath();
          context.moveTo(left, top);
          context.lineTo(right, top);
          context.stroke();
        }
        if (!hasRight) {
          context.beginPath();
          context.moveTo(right, top);
          context.lineTo(right, bottom);
          context.stroke();
        }
        if (!hasBottom) {
          context.beginPath();
          context.moveTo(right, bottom);
          context.lineTo(left, bottom);
          context.stroke();
        }
        if (!hasLeft) {
          context.beginPath();
          context.moveTo(left, bottom);
          context.lineTo(left, top);
          context.stroke();
        }
      }
    });
  }
  context.restore();
}

function matchesActiveRange(
  group: readonly SheetViewportRangeFragment[],
  active: readonly SheetViewportRangeFragment[],
) {
  return (
    active.length === group.length &&
    active.every(({ paneId, rect }) =>
      group.some(
        (range) =>
          range.paneId === paneId &&
          range.rect.x === rect.x &&
          range.rect.y === rect.y &&
          range.rect.width === rect.width &&
          range.rect.height === rect.height,
      ),
    )
  );
}

/** Paint below explicit cell borders. */
export function paintSheetUnderlay(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  state: SheetOverlayState,
  palette: SheetOverlayPalette,
): void {
  if (state.readingRects?.length) {
    paintRangeFill(
      context,
      frame,
      state.readingRects,
      state.readingColor ?? palette.readingColor ?? palette.actionPrimary,
      0.12,
    );
  }
  if (!state.editing) {
    const groups = state.rangeRectGroups?.length
      ? state.rangeRectGroups
      : state.rangeRects?.length
        ? [state.rangeRects]
        : [];
    if (
      groups.length === 1 &&
      state.activeRects &&
      matchesActiveRange(groups[0]!, state.activeRects)
    )
      return;
    if (groups.length) {
      paintRangeGroupsFill(context, frame, groups, palette.actionPrimary, 0.08, state.activeRects);
    }
  }
}

const DEFAULT_AUDIT_ARROW_COLOR = "#2563eb";
const DEFAULT_AUDIT_ERROR_COLOR = "#dc2626";
const DEFAULT_SPILL_BORDER_COLOR = "#2563eb";

function paintCrossSheetBadge(
  context: CanvasRenderingContext2D,
  center: Point,
  color: string,
  panelColor: string,
  scale: number,
): void {
  const size = 12 / scale;
  const half = size / 2;
  const left = center.x - half;
  const top = center.y - half;
  const strokeWidth = Math.max(1 / scale, 0.75);

  context.save();
  context.fillStyle = panelColor;
  context.strokeStyle = color;
  context.lineWidth = strokeWidth;
  context.setLineDash([]);
  context.fillRect(left, top, size, size);
  context.strokeRect(left, top, size, size);

  const third = size / 3;
  context.beginPath();
  for (let i = 1; i <= 2; i += 1) {
    const offset = third * i;
    context.moveTo(left + offset, top);
    context.lineTo(left + offset, top + size);
    context.moveTo(left, top + offset);
    context.lineTo(left + size, top + offset);
  }
  context.stroke();
  context.restore();
}

function paintAuditArrows(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  arrows: readonly SheetAuditArrowOverlay[],
  palette: SheetOverlayPalette,
): void {
  if (frame.body.width <= 0 || frame.body.height <= 0) return;

  for (const arrow of arrows) {
    if (!arrow.sourceRangeRects?.length) continue;
    const color = arrow.isError
      ? (palette.auditErrorColor ?? DEFAULT_AUDIT_ERROR_COLOR)
      : (palette.auditArrowColor ?? DEFAULT_AUDIT_ARROW_COLOR);
    paintRangeFill(context, frame, arrow.sourceRangeRects, color, 0.05);
    paintRangeOutline(context, frame, arrow.sourceRangeRects, color, 1);
  }

  context.save();
  context.translate(frame.body.x, frame.body.y);
  context.beginPath();
  context.rect(0, 0, frame.body.width, frame.body.height);
  context.clip();

  const invScale = 1 / (frame.scale || 1);
  const dotRadius = 3 * invScale;
  const headLength = 7 * invScale;
  const headHalfAngle = Math.PI / 7;

  for (const arrow of arrows) {
    const color = arrow.isError
      ? (palette.auditErrorColor ?? DEFAULT_AUDIT_ERROR_COLOR)
      : (palette.auditArrowColor ?? DEFAULT_AUDIT_ARROW_COLOR);

    const dx = arrow.toPoint.x - arrow.fromPoint.x;
    const dy = arrow.toPoint.y - arrow.fromPoint.y;
    const distance = Math.hypot(dx, dy);

    context.save();
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = 1.5 * invScale;
    context.setLineDash(arrow.crossSheet ? [4 * invScale, 3 * invScale] : []);

    if (distance > 0.5) {
      const angle = Math.atan2(dy, dx);
      const lineEndOffset = Math.min(headLength * 0.7, distance * 0.45);
      const lineEndX = arrow.toPoint.x - Math.cos(angle) * lineEndOffset;
      const lineEndY = arrow.toPoint.y - Math.sin(angle) * lineEndOffset;

      context.beginPath();
      context.moveTo(arrow.fromPoint.x, arrow.fromPoint.y);
      context.lineTo(lineEndX, lineEndY);
      context.stroke();

      context.setLineDash([]);
      context.beginPath();
      context.moveTo(arrow.toPoint.x, arrow.toPoint.y);
      context.lineTo(
        arrow.toPoint.x - headLength * Math.cos(angle - headHalfAngle),
        arrow.toPoint.y - headLength * Math.sin(angle - headHalfAngle),
      );
      context.lineTo(
        arrow.toPoint.x - headLength * Math.cos(angle + headHalfAngle),
        arrow.toPoint.y - headLength * Math.sin(angle + headHalfAngle),
      );
      context.closePath();
      context.fill();
    }

    context.setLineDash([]);
    if (arrow.crossSheet) {
      if (arrow.direction === "precedents") {
        paintCrossSheetBadge(context, arrow.fromPoint, color, palette.panel, frame.scale || 1);
      } else {
        context.beginPath();
        context.arc(arrow.fromPoint.x, arrow.fromPoint.y, dotRadius, 0, Math.PI * 2);
        context.fill();
        paintCrossSheetBadge(context, arrow.toPoint, color, palette.panel, frame.scale || 1);
      }
    } else {
      context.beginPath();
      context.arc(arrow.fromPoint.x, arrow.fromPoint.y, dotRadius, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  context.restore();
}

function paintSpillBorder(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  fragments: readonly SheetViewportRangeFragment[],
  isError: boolean,
  palette: SheetOverlayPalette,
): void {
  const color = isError
    ? (palette.auditErrorColor ?? DEFAULT_AUDIT_ERROR_COLOR)
    : (palette.spillBorderColor ?? DEFAULT_SPILL_BORDER_COLOR);
  context.save();
  context.globalAlpha = 0.24;
  paintRangeOutline(context, frame, fragments, color, 4, isError ? [4, 3] : undefined);
  context.globalAlpha = 1;
  paintRangeOutline(context, frame, fragments, color, 1.5, isError ? [4, 3] : undefined);
  context.restore();
}

/** Paint after explicit borders and before native editors. */
export function paintSheetForeground(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  state: SheetOverlayState,
  palette: SheetOverlayPalette,
  time: number,
): void {
  if (state.editing && state.activeRects?.length) {
    paintRangeOutline(
      context,
      frame,
      state.activeRects,
      palette.actionPrimary,
      1,
      undefined,
      0,
      state.editingOverflowRight,
    );
  } else if (!state.editing) {
    const groups = state.rangeRectGroups?.length
      ? state.rangeRectGroups
      : state.rangeRects?.length
        ? [state.rangeRects]
        : [];
    for (const group of groups) {
      if (group.length) {
        paintRangeOutline(context, frame, group, palette.actionPrimary, 1);
      }
    }
    if (state.activeRects?.length) {
      if (!groups.length)
        paintRangeOutline(context, frame, state.activeRects, palette.actionPrimary, 1);
    }
  }
  if (state.spillBorderRects?.length) {
    paintSpillBorder(
      context,
      frame,
      state.spillBorderRects,
      Boolean(state.spillBorderIsError),
      palette,
    );
  }
  for (const group of state.referenceGroups ?? []) {
    const color =
      palette.formulaReferenceColors[group.colorIndex % palette.formulaReferenceColors.length];
    if (!color) continue;
    if (group.active) paintRangeFill(context, frame, group.rects, color, 0.12);
    paintRangeOutline(context, frame, group.rects, color, 2);
  }
  if (state.clipboardRects?.length) {
    paintRangeOutline(
      context,
      frame,
      state.clipboardRects,
      palette.actionPrimary,
      2,
      [5, 3],
      -(time / 60),
    );
  }
  if (state.fillPreviewRects?.length) {
    paintRangeFill(context, frame, state.fillPreviewRects, palette.actionPrimary, 0.06);
    paintRangeOutline(context, frame, state.fillPreviewRects, palette.actionPrimary, 2, [4, 3]);
  }
  if (state.auditArrows?.length) {
    paintAuditArrows(context, frame, state.auditArrows, palette);
  }
}

function isHandleActive(state: SheetOverlayState, target: FreezeHandleTarget): boolean {
  const handles = state.freezeHandles;
  return Boolean(
    handles && !handles.disabled && (handles.hovered === target || handles.focused === target),
  );
}

function fillScreenRule(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  axis: "row" | "column",
  position: number,
  start: number,
  length: number,
  width: number,
): void {
  const pixels = createCanvasPixelGrid(context, frame.scale);
  const thickness = pixels.screenStrokeWidth(width);
  if (axis === "row") {
    const x = pixels.snapX(start);
    context.fillRect(
      x,
      pixels.strokeY(position, thickness) - thickness / 2,
      pixels.snapX(start + length) - x,
      thickness,
    );
  } else {
    const y = pixels.snapY(start);
    context.fillRect(
      pixels.strokeX(position, thickness) - thickness / 2,
      y,
      thickness,
      pixels.snapY(start + length) - y,
    );
  }
}

function paintFreezeHandles(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  state: SheetOverlayState,
  palette: SheetOverlayPalette,
): void {
  const handles = state.freezeHandles;
  if (!handles?.visible) return;
  const rowStarter = { x: frame.headerSize.width - 10, y: 10 };
  const columnStarter = { x: 10, y: frame.headerSize.height - 10 };
  const disabled = handles.disabled;
  for (const [target, point, horizontal] of [
    ["rowStarter", rowStarter, true],
    ["columnStarter", columnStarter, false],
  ] as const) {
    const active = isHandleActive(state, target);
    context.save();
    if (active) {
      context.fillStyle = palette.iconHover;
      context.beginPath();
      context.roundRect(point.x - 8, point.y - 8, 16, 16, 3);
      context.fill();
    }
    const color = disabled ? palette.mutedText : active ? palette.actionPrimary : palette.mutedText;
    context.globalAlpha = disabled ? 0.45 : 1;
    paintGripIcon(context, point.x, point.y, horizontal, color, frame.scale);
    context.restore();
  }
  const rowBoundary = frame.body.y + frame.layout.frozenSize.height;
  const columnBoundary = frame.body.x + frame.layout.frozenSize.width;
  if (frame.layout.freeze.rows > 0 && isHandleActive(state, "rowBoundary")) {
    context.fillStyle = palette.actionPrimary;
    fillScreenRule(context, frame, "row", rowBoundary, 0, frame.size.width, 1);
  }
  if (frame.layout.freeze.columns > 0 && isHandleActive(state, "columnBoundary")) {
    context.fillStyle = palette.actionPrimary;
    fillScreenRule(context, frame, "column", columnBoundary, 0, frame.size.height, 1);
  }
}

function paintLabel(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  palette: SheetOverlayPalette,
  screenScale: number,
): void {
  context.save();
  context.font = "12px sans-serif";
  context.textBaseline = "middle";
  const width = Math.ceil(context.measureText(label).width) + 14;
  context.fillStyle = palette.panel;
  context.strokeStyle = palette.actionPrimary;
  const pixels = createCanvasPixelGrid(context, screenScale);
  const lineWidth = pixels.screenStrokeWidth(1);
  context.lineWidth = lineWidth;
  context.beginPath();
  const left = pixels.strokeX(x, lineWidth);
  const top = pixels.strokeY(y, lineWidth);
  context.roundRect(
    left,
    top,
    pixels.strokeX(x + width, lineWidth) - left,
    pixels.strokeY(y + 24, lineWidth) - top,
    3,
  );
  context.fill();
  context.stroke();
  context.fillStyle = palette.actionPrimary;
  context.fillText(label, x + 7, y + 12);
  context.restore();
}

function paintFreezeDragLabel(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  palette: SheetOverlayPalette,
): void {
  context.save();
  context.font = "12px sans-serif";
  context.textBaseline = "middle";
  const width = Math.ceil(context.measureText(label).width) + 12;
  context.fillStyle = palette.actionPrimary;
  context.beginPath();
  context.roundRect(x, y, width, 22, 3);
  context.fill();
  context.fillStyle = palette.inverseText;
  context.fillText(label, x + 6, y + 11);
  context.restore();
}

/** Paint above floating images and headers. */
export function paintSheetChrome(
  context: CanvasRenderingContext2D,
  frame: SheetRenderFrame,
  state: SheetOverlayState,
  palette: SheetOverlayPalette,
): void {
  if (frame.layout.freeze.rows > 0 || frame.layout.freeze.columns > 0) {
    context.save();
    context.fillStyle = palette.mutedText;
    context.globalAlpha = 0.72;
    if (frame.layout.freeze.rows > 0)
      fillScreenRule(
        context,
        frame,
        "row",
        frame.body.y + frame.layout.frozenSize.height,
        0,
        frame.size.width,
        1,
      );
    if (frame.layout.freeze.columns > 0)
      fillScreenRule(
        context,
        frame,
        "column",
        frame.body.x + frame.layout.frozenSize.width,
        0,
        frame.size.height,
        1,
      );
    context.restore();
  }

  paintFreezeHandles(context, frame, state, palette);
  const freezeDrag = state.freezeDrag;
  if (freezeDrag) {
    context.fillStyle = palette.actionPrimary;
    if (freezeDrag.axis === "row") {
      const y = frame.body.y + freezeDrag.previewPosition;
      fillScreenRule(context, frame, "row", y, frame.body.x, frame.body.width, 2);
      context.save();
      context.font = "12px sans-serif";
      const width = Math.ceil(context.measureText(freezeDrag.label).width) + 12;
      context.restore();
      paintFreezeDragLabel(context, frame.size.width - width - 8, y + 4, freezeDrag.label, palette);
    } else {
      const x = frame.body.x + freezeDrag.previewPosition;
      fillScreenRule(context, frame, "column", x, frame.body.y, frame.body.height, 2);
      paintFreezeDragLabel(context, x + 4, frame.size.height - 30, freezeDrag.label, palette);
    }
    return;
  }
  const preview = state.axisOperationPreview;
  if (!preview) return;
  context.fillStyle = palette.actionPrimary;
  if (preview.axis === "row") {
    const y = frame.body.y + preview.offset;
    fillScreenRule(context, frame, "row", y, frame.body.x, frame.body.width, 2);
    paintLabel(
      context,
      frame.body.x + 8,
      frame.body.y + Math.min(preview.offset + 6, Math.max(0, frame.body.height - 28)),
      preview.label,
      palette,
      frame.scale,
    );
  } else {
    const x = frame.body.x + preview.offset;
    fillScreenRule(context, frame, "column", x, frame.body.y, frame.body.height, 2);
    paintLabel(
      context,
      frame.body.x + Math.min(preview.offset + 6, Math.max(0, frame.body.width - 180)),
      frame.body.y + 8,
      preview.label,
      palette,
      frame.scale,
    );
  }
}

export const sheetOverlayPaneOrder = BODY_PANES;
