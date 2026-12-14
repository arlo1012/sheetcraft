import { syncShapeTextCanvasLanguage } from "./shape-text-language";
import type { SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import {
  FREE_SHAPE_PATH_WORK_BUDGET,
  type ShapePathCommand,
  type ShapePresetGeometry,
} from "@sheetcraft/core/shape-presets";
import type { ShapeLine, ShapePaint } from "@sheetcraft/core/shape-style";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  createDetailedPicturePaintSurface,
  createDetailedPictureRaster,
  getDetailedPictureShadowGeometry,
  type DecodedPicturePaintImage,
  type PictureDetailedRasterPlanOptions,
  type PictureDetailedRasterReadyPlan,
  type PictureDetailedRasterUnavailable,
  type PictureDetailedSurfaceProjector,
} from "../../shared/images/picture-detailed-compositor";
import { getPictureRasterProjection } from "../../shared/images/picture-detailed-render";
import {
  getPictureLineDashIntervals,
  type PictureEffectBounds,
} from "../../shared/images/picture-effect-geometry";
import {
  createPictureGlowLayer,
  createPictureReflectionLayer,
  createPictureRgbaSurface,
  createPictureShadowLayer,
  pictureAlphaMaskFromSurface,
  softenPictureEdges,
  type PictureRasterLayer,
  type PictureRgbaSurface,
} from "../../shared/images/picture-effect-raster";
import { resolvePictureColor } from "../../shared/images/picture-paint-color";
import {
  SHAPE_GLYPH_CONTOUR_LIMITS,
  strokeShapeGlyphSilhouette,
  traceShapeGlyphSilhouette,
  type ShapeGlyphSilhouette,
} from "./shape-glyph-mask";
import { shapeTextCanvasFont, type ShapeTextRun } from "./shape-text-layout";
import { rasterizeTextWarpAlpha } from "./text-warp-mesh";
import {
  intersectShapeTextRunSpans,
  isRichShapeTextLine,
  isVisibleShapeTextLine,
  SHAPE_TEXT_PAINT_LIMITS,
  shapeTextDecorationRect,
  ShapeTextGlyphContourBudgetError,
  ShapeTextPaintPreflightError,
  type ShapeTextFillSpan,
  type ShapeTextLineSpan,
  type ShapeTextPaintOptions,
  type ShapeTextPaintPlan,
} from "./shape-text-paint-source";

export type ShapeTextReadyPlan = ShapeTextPaintPlan & { kind: "ready" };
export type ShapeTextCompositionResult =
  | Readonly<{
      kind: "ready";
      raster: PictureDetailedRasterReadyPlan & Readonly<{ canvas: HTMLCanvasElement }>;
      estimatedPeakBytes: number;
      composedSilhouette?: ShapeGlyphSilhouette;
      actualGlyphGeometry?: ShapePresetGeometry;
    }>
  | Readonly<{
      kind: "unavailable";
      raster: PictureDetailedRasterUnavailable;
    }>;

function traceGlyphSilhouette(surface: PictureRgbaSurface): ShapeGlyphSilhouette {
  try {
    return traceShapeGlyphSilhouette(surface, 1);
  } catch (error) {
    if (
      error instanceof RangeError &&
      [
        "Glyph alpha contour exceeds its boundary edge budget.",
        "Glyph alpha contour exceeds its component budget.",
        "Glyph alpha contour exceeds its simplified point budget.",
      ].includes(error.message)
    )
      throw new ShapeTextGlyphContourBudgetError(error.message, { cause: error });
    throw error;
  }
}

const glyphSourceProfile = Object.freeze({
  kind: "drawing" as const,
  workBudget: FREE_SHAPE_PATH_WORK_BUDGET,
});

function sourceEnvelopeGeometry(
  drawing: SheetGraphicDrawing,
  source: PictureEffectBounds,
): ShapePresetGeometry {
  return {
    width: drawing.width,
    height: drawing.height,
    handles: [],
    adjustments: {},
    paths: [
      {
        filled: true,
        fillMode: "norm",
        stroke: true,
        commands: [
          ["M", source.left, source.top],
          ["L", source.right, source.top],
          ["L", source.right, source.bottom],
          ["L", source.left, source.bottom],
          ["Z"],
        ],
      },
    ],
  };
}

function createGlyphGeometry(
  drawing: SheetGraphicDrawing,
  silhouette: ShapeGlyphSilhouette,
  origin: PictureEffectBounds,
  density: number,
): ShapePresetGeometry | undefined {
  if (!silhouette.contours.length) return undefined;
  const commands: ShapePathCommand[] = [];
  for (const contour of silhouette.contours) {
    for (let index = 0; index < contour.points.length; index++) {
      const point = contour.points[index]!;
      commands.push([
        index === 0 ? "M" : "L",
        (point.x + origin.left) / density,
        (point.y + origin.top) / density,
      ]);
    }
    commands.push(["Z"]);
    if (commands.length > FREE_SHAPE_PATH_WORK_BUDGET.commands)
      throw new ShapeTextGlyphContourBudgetError(
        "Painted glyph projection exceeds its 2048-command contour budget.",
      );
  }
  return Object.freeze({
    width: drawing.width,
    height: drawing.height,
    handles: Object.freeze([]),
    adjustments: Object.freeze({}),
    paths: Object.freeze([
      Object.freeze({
        filled: true,
        fillMode: "norm" as const,
        stroke: true,
        commands: Object.freeze(commands.map((command) => Object.freeze(command))),
      }),
    ]),
  });
}

function nativeMask(
  context: CanvasRenderingContext2D,
  plan: ShapeTextPaintPlan,
  outline?: ShapeLine,
  clip = true,
  runs: readonly Readonly<ShapeTextRun>[] = plan.runs,
  fillColor = "#ffffff",
): void {
  context.save();
  try {
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
    context.fillStyle = fillColor;
    context.strokeStyle = "#ffffff";
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    if (clip && plan.clipRect) {
      context.beginPath();
      context.rect(plan.clipRect.x, plan.clipRect.y, plan.clipRect.width, plan.clipRect.height);
      context.clip();
    }
    if (outline) {
      context.lineWidth = (outline.widthPt * 4) / 3;
      context.lineCap = outline.cap;
      context.lineJoin = outline.join;
      context.miterLimit = outline.miterLimit;
      context.setLineDash([]);
    }
    for (const run of runs) {
      context.save();
      try {
        context.translate(run.x, run.y);
        if (run.angle) context.rotate((run.angle * Math.PI) / 180);
        context.font = shapeTextCanvasFont(run.font);
        context.direction = run.direction;
        if (outline) context.strokeText(run.text, 0, 0);
        else context.fillText(run.text, 0, 0);
        for (const kind of ["underline", "strike"] as const) {
          if (!(run[kind] ?? plan[kind])) continue;
          const rect = shapeTextDecorationRect(run, kind);
          if (outline) context.strokeRect(rect.x, rect.y, rect.width, rect.height);
          else context.fillRect(rect.x, rect.y, rect.width, rect.height);
        }
      } finally {
        context.restore();
      }
    }
  } finally {
    context.restore();
  }
}

/** Warp only genuine native alpha, then sample appearance and stroke contours
 * in the final drawing coordinate system. Four FollowPath choices draw each
 * admitted ASCII grapheme independently with its exact native font and rigid
 * tangent axes; an envelope never substitutes that flexible route for it. */
function warpedNativeMask(
  plan: ShapeTextPaintPlan,
  runs: readonly Readonly<ShapeTextRun>[],
  make: (width: number, height: number) => HTMLCanvasElement,
): PictureRgbaSurface {
  const warp = plan.warpPlan;
  if (!warp) throw new TypeError("A native WordArt mask requires its prepared geometry.");
  const selected = new Set<number>(),
    selectedRuns = new Set(runs);
  for (let index = 0; index < plan.runs.length; index++)
    if (selectedRuns.has(plan.runs[index]!)) selected.add(index);
  const output = createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster);
  if (warp.family === "envelope") {
    for (const group of warp.groups) {
      if (group.kind !== "envelope") continue;
      const groupRuns = group.runIndices
        .filter((index) => selected.has(index))
        .map((index) => plan.runs[index]!);
      if (!groupRuns.length) continue;
      const canvas = make(group.sourcePixelWidth, group.sourcePixelHeight);
      try {
        const context = context2d(canvas);
        context.scale(plan.actualDensity, plan.actualDensity);
        context.translate(-group.sourceRasterRect.left, -group.sourceRasterRect.top);
        nativeMask(context, plan, undefined, false, groupRuns);
        const alpha = rasterizeTextWarpAlpha({
          mesh: group.mesh,
          source: { ...readCanvasSurface(canvas), format: "rgba" },
          budget: group.meshBudget,
        });
        const offsetX = alpha.left - plan.frontBoundsRaster.left,
          offsetY = alpha.top - plan.frontBoundsRaster.top;
        if (
          !Number.isSafeInteger(offsetX) ||
          !Number.isSafeInteger(offsetY) ||
          offsetX < 0 ||
          offsetY < 0 ||
          offsetX + alpha.width > output.width ||
          offsetY + alpha.height > output.height
        )
          throw new ShapeTextPaintPreflightError(
            "Warped native glyphs escaped their prepared front bounds.",
          );
        for (let y = 0; y < alpha.height; y++)
          for (let x = 0; x < alpha.width; x++) {
            const sourceAlpha = alpha.data[y * alpha.width + x]! / 255,
              index = ((y + offsetY) * output.width + x + offsetX) * 4,
              targetAlpha = output.data[index + 3]! / 255;
            output.data[index + 3] = (sourceAlpha + targetAlpha * (1 - sourceAlpha)) * 255;
            if (output.data[index + 3]) output.data.fill(255, index, index + 3);
          }
      } finally {
        releaseShapeTextCanvas(canvas);
      }
    }
    return output;
  }
  const canvas = make(plan.frontWidthRaster, plan.frontHeightRaster);
  try {
    const context = context2d(canvas);
    context.translate(-plan.frontBoundsRaster.left, -plan.frontBoundsRaster.top);
    context.scale(plan.actualDensity, plan.actualDensity);
    context.fillStyle = "#ffffff";
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    context.direction = "ltr";
    for (const glyph of warp.placements) {
      if (!selected.has(glyph.sourceRunIndex) || glyph.text === " ") continue;
      const { inlineAxis, blockAxis } = glyph,
        determinant = inlineAxis.x * blockAxis.y - inlineAxis.y * blockAxis.x;
      context.save();
      try {
        context.translate(glyph.x, glyph.y);
        context.rotate(Math.atan2(inlineAxis.y, inlineAxis.x));
        context.scale(1, determinant);
        context.font = shapeTextCanvasFont(glyph.font);
        // One admitted character per call deliberately excludes cross-character
        // kerning/ligatures; it never claims Canvas exposed a shaped cluster.
        context.fillText(glyph.text, 0, 0);
      } finally {
        context.restore();
      }
    }
    for (const quad of warp.decorationQuads) {
      if (!selected.has(quad.sourceRunIndex)) continue;
      context.beginPath();
      for (let index = 0; index < quad.points.length; index++) {
        const point = quad.points[index]!;
        if (index === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      }
      context.closePath();
      context.fill();
    }
    return readCanvasSurface(canvas);
  } finally {
    releaseShapeTextCanvas(canvas);
  }
}

type OutlineContourTotals = { contours: number; edges: number; points: number; intervals: number };

function addOutlineContourWork(
  totals: OutlineContourTotals,
  silhouette: ShapeGlyphSilhouette,
  line: ShapeLine,
  density: number,
): void {
  totals.contours += silhouette.contours.length;
  totals.edges += silhouette.edgeCount;
  totals.points += silhouette.pointCount;
  if (totals.contours > SHAPE_GLYPH_CONTOUR_LIMITS.contours)
    throw new ShapeTextGlyphContourBudgetError("Glyph alpha contour exceeds its component budget.");
  if (totals.edges > SHAPE_GLYPH_CONTOUR_LIMITS.edges)
    throw new ShapeTextGlyphContourBudgetError(
      "Glyph alpha contour exceeds its boundary edge budget.",
    );
  if (totals.points > SHAPE_GLYPH_CONTOUR_LIMITS.points)
    throw new ShapeTextGlyphContourBudgetError(
      "Glyph alpha contour exceeds its simplified point budget.",
    );
  const width = (line.widthPt * 4 * density) / 3;
  for (const contour of silhouette.contours) {
    totals.intervals += getPictureLineDashIntervals(contour.length, width, line.dash).length;
    if (totals.intervals > SHAPE_GLYPH_CONTOUR_LIMITS.intervals)
      throw new ShapeTextPaintPreflightError(
        "Glyph contour outline exceeds its aggregate dash interval budget.",
      );
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Native glyph Canvas processing is unavailable.");
  return context;
}

export function releaseShapeTextCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export function readCanvasSurface(canvas: HTMLCanvasElement): PictureRgbaSurface {
  return {
    width: canvas.width,
    height: canvas.height,
    data: context2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

export function writeCanvasSurface(canvas: HTMLCanvasElement, surface: PictureRgbaSurface): void {
  const context = context2d(canvas),
    data = context.createImageData(surface.width, surface.height);
  data.data.set(surface.data);
  context.putImageData(data, 0, 0);
}

function masked(paint: PictureRgbaSurface, mask: PictureRgbaSurface): void {
  if (paint.width !== mask.width || paint.height !== mask.height)
    throw new TypeError("Glyph paint and native mask dimensions must match.");
  for (let index = 0; index < paint.data.length; index += 4) {
    paint.data[index + 3] = (paint.data[index + 3]! * mask.data[index + 3]!) / 255;
    if (paint.data[index + 3] === 0) paint.data.fill(0, index, index + 3);
  }
}

/** Match solid paint's byte opacity, once over the native RGBA union. Native
 * colored glyphs keep their RGB; ordinary glyphs already used the authored fill. */
function applyNativeFillOpacity(surface: PictureRgbaSurface, opacity: number): void {
  const alpha = Math.round(opacity * 255) / 255;
  if (alpha === 1) return;
  for (let index = 0; index < surface.data.length; index += 4) {
    surface.data[index + 3] = surface.data[index + 3]! * alpha;
    if (surface.data[index + 3] === 0) surface.data.fill(0, index, index + 3);
  }
}

function clipMask(surface: PictureRgbaSurface, plan: ShapeTextPaintPlan): void {
  if (!plan.clipRect) return;
  const rect = plan.clipRect,
    left = rect.x * plan.actualDensity - plan.frontBoundsRaster.left,
    top = rect.y * plan.actualDensity - plan.frontBoundsRaster.top,
    right = left + rect.width * plan.actualDensity,
    bottom = top + rect.height * plan.actualDensity;
  for (let y = 0; y < surface.height; y++)
    for (let x = 0; x < surface.width; x++) {
      const coverage =
        Math.max(0, Math.min(x + 1, right) - Math.max(x, left)) *
        Math.max(0, Math.min(y + 1, bottom) - Math.max(y, top));
      const index = (y * surface.width + x) * 4;
      surface.data[index + 3] = surface.data[index + 3]! * coverage;
      if (surface.data[index + 3] === 0) surface.data.fill(0, index, index + 3);
    }
}

function over(target: PictureRgbaSurface, input: PictureRgbaSurface): void {
  for (let index = 0; index < target.data.length; index += 4) {
    const sa = input.data[index + 3]! / 255,
      da = target.data[index + 3]! / 255,
      alpha = sa + da * (1 - sa);
    if (alpha === 0) continue;
    for (let channel = 0; channel < 3; channel++)
      target.data[index + channel] =
        (input.data[index + channel]! * sa + target.data[index + channel]! * da * (1 - sa)) / alpha;
    target.data[index + 3] = alpha * 255;
  }
}

/** In-place layer composition. Every offset was settled by the numeric union
 * plan; clipping here is only to transparent support, never subset ownership. */
function overAt(
  target: PictureRgbaSurface,
  input: PictureRgbaSurface,
  left: number,
  top: number,
): void {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(top))
    throw new ShapeTextPaintPreflightError(
      "Character effect layer offsets must be finite integer raster coordinates.",
    );
  for (let y = Math.max(0, top); y < Math.min(target.height, top + input.height); y++)
    for (let x = Math.max(0, left); x < Math.min(target.width, left + input.width); x++) {
      const source = ((y - top) * input.width + x - left) * 4,
        index = (y * target.width + x) * 4,
        sa = input.data[source + 3]! / 255;
      if (!sa) continue;
      const da = target.data[index + 3]! / 255,
        alpha = sa + da * (1 - sa);
      for (let channel = 0; channel < 3; channel++)
        target.data[index + channel] =
          (input.data[source + channel]! * sa + target.data[index + channel]! * da * (1 - sa)) /
          alpha;
      target.data[index + 3] = alpha * 255;
    }
}

type OwnedCharacterFront = Readonly<{
  front: PictureRgbaSurface;
  fill: PictureRgbaSurface;
  outline?: PictureRgbaSurface;
}>;

function applyOwnedInnerShadow(
  body: PictureRgbaSurface,
  shadow: PictureRgbaSurface,
  owner: PictureRgbaSurface = body,
): void {
  if (
    body.width !== shadow.width ||
    body.height !== shadow.height ||
    owner.width !== body.width ||
    owner.height !== body.height
  )
    throw new TypeError("Owned inner shadow must share its genuine glyph front dimensions.");
  for (let index = 0; index < body.data.length; index += 4) {
    const alpha = body.data[index + 3]!;
    if (!alpha) continue;
    const strength = Math.min(1, shadow.data[index + 3]! / owner.data[index + 3]!);
    for (let channel = 0; channel < 3; channel++)
      body.data[index + channel] =
        body.data[index + channel]! * (1 - strength) + shadow.data[index + channel]! * strength;
  }
}

function paintCharacterEffects(
  plan: ShapeTextReadyPlan,
  wholeFront: PictureRgbaSurface,
  paintOwnedSubset: (start: number, end: number) => OwnedCharacterFront,
  theme: WorkbookTheme,
  make: (width: number, height: number) => HTMLCanvasElement,
): Readonly<{ canvas: HTMLCanvasElement; front: PictureRgbaSurface }> {
  // A fixed number of category buffers preserves global compositor layer order
  // while subset scratch is reused. Never retain a canvas/surface per character.
  const shadows = createPictureRgbaSurface(plan.widthRaster, plan.heightRaster),
    glows = createPictureRgbaSurface(plan.widthRaster, plan.heightRaster),
    reflections = createPictureRgbaSurface(plan.widthRaster, plan.heightRaster),
    filledFront = createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster),
    outlinedFront = createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster),
    innerCoverage = new Uint8Array(plan.frontWidthRaster * plan.frontHeightRaster),
    left = plan.frontBoundsRaster.left - plan.outputBoundsRaster.left,
    top = plan.frontBoundsRaster.top - plan.outputBoundsRaster.top;
  let hasInnerShadow = false;
  const addLayer = (target: PictureRgbaSurface, layer: PictureRasterLayer | null) => {
    if (!layer) return;
    if (
      left + layer.left < 0 ||
      top + layer.top < 0 ||
      left + layer.left + layer.surface.width > plan.widthRaster ||
      top + layer.top + layer.surface.height > plan.heightRaster
    )
      throw new ShapeTextPaintPreflightError(
        "Character effects escaped their prepared union raster bounds.",
      );
    overAt(target, layer.surface, left + layer.left, top + layer.top);
  };
  for (const span of plan.effectSpans) {
    // Repaint the OWNED fill, outline and decorations. Masking the already
    // composed whole front here would leak another overlapping character.
    const owned = paintOwnedSubset(span.start, span.end),
      subset = owned.front,
      mask = pictureAlphaMaskFromSurface(subset),
      shadow = span.style.shadow?.kind === "value" ? span.style.shadow.value : undefined,
      glow = span.style.glow?.kind === "value" ? span.style.glow.value : undefined,
      reflection =
        span.style.reflection?.kind === "value" ? span.style.reflection.value : undefined;
    if (shadow && shadow.opacity > 0) {
      const layer = createPictureShadowLayer(mask, {
        ...getDetailedPictureShadowGeometry(
          shadow,
          plan.actualDensity,
          plan.widthPx * plan.actualDensity,
          plan.heightPx * plan.actualDensity,
          plan.frontBoundsRaster,
        ),
        color: resolvePictureColor(shadow.color, theme),
        opacity: shadow.opacity,
      });
      if (shadow.kind === "inner") {
        hasInnerShadow = true;
        if (layer) {
          // A wash is linear in RGB and leaves alpha unchanged. Use the
          // combined OWNED alpha for the same wash on its separate fill and
          // outline, then preserve the established all-fills-before-outlines
          // ordering when rebuilding only affected front pixels.
          applyOwnedInnerShadow(owned.fill, layer.surface, subset);
          if (owned.outline) applyOwnedInnerShadow(owned.outline, layer.surface, subset);
          applyOwnedInnerShadow(subset, layer.surface);
          for (let index = 0; index < innerCoverage.length; index++)
            if (layer.surface.data[index * 4 + 3]) innerCoverage[index] = 1;
        }
      } else addLayer(shadows, layer);
    }
    if (glow && glow.opacity > 0)
      addLayer(
        glows,
        createPictureGlowLayer(mask, {
          color: resolvePictureColor(glow.color, theme),
          opacity: glow.opacity,
          radiusPx: ((glow.sizePt * 4) / 3) * plan.actualDensity,
        }),
      );
    if (reflection && reflection.opacity > 0 && reflection.size > 0)
      // Every owned RGBA source uses the SAME whole-front height/baseline.
      addLayer(
        reflections,
        createPictureReflectionLayer(subset, {
          coverage: reflection.size,
          opacity: reflection.opacity,
          gapPx: ((reflection.distancePt * 4) / 3) * plan.actualDensity,
          blurRadiusPx: ((reflection.blurPt * 4) / 3) * plan.actualDensity,
        }),
      );
    over(filledFront, owned.fill);
    if (owned.outline) over(outlinedFront, owned.outline);
  }
  // The common front is painted exactly once. Without inner wash retain the
  // existing all-fill-then-all-outline front byte-for-byte, including overlap.
  let front = wholeFront;
  if (hasInnerShadow) {
    over(filledFront, outlinedFront);
    for (let index = 0; index < wholeFront.data.length; index += 4) {
      // Uniform translucent fills are one union alpha, not repeated opacity
      // per effect tuple. An inner wash must never change that existing alpha,
      // or alter any pixel outside its actual owned inner-shadow support.
      if (innerCoverage[index / 4] && wholeFront.data[index + 3])
        wholeFront.data.set(filledFront.data.subarray(index, index + 3), index);
    }
    front = wholeFront;
  }
  over(shadows, glows);
  over(shadows, reflections);
  overAt(shadows, front, left, top);
  const canvas = make(plan.widthRaster, plan.heightRaster);
  writeCanvasSurface(canvas, shadows);
  return { canvas, front };
}

/** Compose a single ordered mask without allocating a paint surface per character. */
function overMaskedFill(
  target: PictureRgbaSurface,
  mask: PictureRgbaSurface,
  fill: PictureRgbaSurface | undefined,
  color: string | undefined,
): void {
  if (color === "transparent" || (color === undefined && !fill)) return;
  const rgb =
    color !== undefined
      ? [
          parseInt(color.slice(1, 3), 16),
          parseInt(color.slice(3, 5), 16),
          parseInt(color.slice(5, 7), 16),
        ]
      : undefined;
  for (let index = 0; index < target.data.length; index += 4) {
    const sa = (mask.data[index + 3]! / 255) * (rgb ? 1 : fill!.data[index + 3]! / 255);
    if (!sa) continue;
    const da = target.data[index + 3]! / 255,
      alpha = sa + da * (1 - sa);
    for (let channel = 0; channel < 3; channel++)
      target.data[index + channel] =
        ((rgb ? rgb[channel]! : fill!.data[index + channel]!) * sa +
          target.data[index + channel]! * da * (1 - sa)) /
        alpha;
    target.data[index + 3] = alpha * 255;
  }
}

function paintOutlineSpans(params: {
  plan: ShapeTextReadyPlan;
  spans: readonly ShapeTextLineSpan[];
  emptyMask: PictureRgbaSurface;
  maskCanvas: HTMLCanvasElement;
  paintMask: (runs?: readonly Readonly<ShapeTextRun>[], clip?: boolean, fillColor?: string) => void;
  paintSurface: (paint: ShapePaint) => PictureRgbaSurface;
  makeCanvas: (width: number, height: number) => HTMLCanvasElement;
  totals: OutlineContourTotals;
  reusableSilhouette?: ShapeGlyphSilhouette;
  onOutline: (outline: PictureRgbaSurface) => void;
}): void {
  const {
    plan,
    spans,
    emptyMask,
    maskCanvas,
    paintMask,
    paintSurface,
    makeCanvas,
    totals,
    reusableSilhouette,
    onOutline,
  } = params;
  if (!spans.length) return;
  const canvas = makeCanvas(plan.frontWidthRaster, plan.frontHeightRaster),
    context = context2d(canvas);
  try {
    for (const span of spans) {
      const line = span.line!,
        selected = plan.runs.slice(span.start, span.end);
      writeCanvasSurface(canvas, emptyMask);
      if (isRichShapeTextLine(line) || plan.warpPlan) {
        let localSilhouette = reusableSilhouette;
        if (!localSilhouette) {
          writeCanvasSurface(maskCanvas, emptyMask);
          paintMask(selected, false);
          localSilhouette = traceGlyphSilhouette(readCanvasSurface(maskCanvas));
        }
        addOutlineContourWork(totals, localSilhouette, line, plan.actualDensity);
        strokeShapeGlyphSilhouette(context, localSilhouette, line, plan.actualDensity);
      } else {
        context.save();
        try {
          context.translate(-plan.frontBoundsRaster.left, -plan.frontBoundsRaster.top);
          context.scale(plan.actualDensity, plan.actualDensity);
          nativeMask(context, plan, line, true, selected);
        } finally {
          context.restore();
        }
      }
      const outline = paintSurface(line.paint),
        outlineMask = readCanvasSurface(canvas);
      if (isRichShapeTextLine(line) || plan.warpPlan) clipMask(outlineMask, plan);
      masked(outline, outlineMask);
      onOutline(outline);
    }
  } finally {
    releaseShapeTextCanvas(canvas);
  }
}

function buildGlyph3dProjection(
  plan: ShapeTextReadyPlan,
  drawing: SheetGraphicDrawing,
  theme: WorkbookTheme,
  actualGlyphGeometry: ShapePresetGeometry | undefined,
): Pick<PictureDetailedRasterPlanOptions, "projectedBounds" | "projectSurface"> {
  if (!plan.requiresGlyphProjection) return {};
  const baseProjection = getPictureRasterProjection(
    plan.effectStyle,
    theme,
    actualGlyphGeometry ?? sourceEnvelopeGeometry(drawing, plan.sourceBounds),
    glyphSourceProfile,
  );
  if (actualGlyphGeometry) return baseProjection;
  // Bounds can remain conservative when there is no alpha. The render path
  // itself returns TRANSPARENT pixels and never extrudes a frame/envelope.
  const resolver = baseProjection.projectedBounds;
  if (typeof resolver !== "function")
    throw new TypeError("Glyph projection requires a pure numeric bounds resolver.");
  const projectSurface: PictureDetailedSurfaceProjector = (input, density, frame) => {
    const projected = resolver(
      density,
      {
        left: input.left,
        top: input.top,
        right: input.left + input.surface.width,
        bottom: input.top + input.surface.height,
      },
      { width: frame.widthPx, height: frame.heightPx },
    );
    return {
      surface: createPictureRgbaSurface(
        projected.right - projected.left,
        projected.bottom - projected.top,
      ),
      left: projected.left,
      top: projected.top,
    };
  };
  return { ...baseProjection, projectSurface };
}

/** Rasterize glyph masks, fills, outlines, soft edges, character effects, and 3D projection. */
export function compositeShapeTextPaint(params: {
  options: ShapeTextPaintOptions;
  plan: ShapeTextReadyPlan;
  theme: WorkbookTheme;
  images: ReadonlyMap<string, DecodedPicturePaintImage>;
  makeCanvas: (width: number, height: number) => HTMLCanvasElement;
}): ShapeTextCompositionResult {
  const { options, plan, theme, images, makeCanvas } = params;
  const maskCanvas = makeCanvas(plan.frontWidthRaster, plan.frontHeightRaster),
    maskContext = context2d(maskCanvas);
  maskContext.translate(-plan.frontBoundsRaster.left, -plan.frontBoundsRaster.top);
  maskContext.scale(plan.actualDensity, plan.actualDensity);
  // Only ordinary, unwarped solid text uses native RGBA. Detailed paints and
  // WordArt still intentionally sample their appearance through native alpha.
  const nativeFill = (fill: ShapePaint | undefined, color?: string) => {
    if (plan.warpPlan || color === "transparent") return undefined;
    if (color !== undefined) return { color, opacity: 1 };
    if (fill?.kind !== "solid") return undefined;
    const rgb = resolvePictureColor(fill.color, theme);
    return {
      color: `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`,
      opacity: fill.opacity,
    };
  };
  const fill =
      plan.effectiveStyle.fill?.kind === "value" ? plan.effectiveStyle.fill.value : undefined,
    uniformNativeFill = !plan.attributedFill ? nativeFill(fill) : undefined;
  const paintMask = (
    runs: readonly Readonly<ShapeTextRun>[] = plan.runs,
    clip = true,
    fillColor?: string,
  ) => {
    if (plan.warpPlan) {
      const warped = warpedNativeMask(plan, runs, makeCanvas);
      if (clip) clipMask(warped, plan);
      writeCanvasSurface(maskCanvas, warped);
    } else nativeMask(maskContext, plan, undefined, clip, runs, fillColor);
  };
  paintMask(
    plan.runs,
    !plan.contourRequired && (!options.captureSilhouette || plan.requiresGlyphProjection),
    uniformNativeFill?.color,
  );
  const glyphMask = readCanvasSurface(maskCanvas),
    silhouette =
      plan.contourRequired && !plan.attributedLine ? traceGlyphSilhouette(glyphMask) : undefined;
  if (plan.contourRequired || (options.captureSilhouette && !plan.requiresGlyphProjection))
    clipMask(glyphMask, plan);
  const paintSurface = (paint: ShapePaint) =>
    createDetailedPicturePaintSurface({
      paint,
      theme,
      widthPx: options.drawing.width,
      heightPx: options.drawing.height,
      pixelDensity: plan.actualDensity,
      outerAngleDeg: plan.outerAngleDeg,
      boundsRaster: plan.frontBoundsRaster,
      getAssetImage: (id) => images.get(id),
      canvasFactory: () => makeCanvas(1, 1),
      limits: { memoryBytes: SHAPE_TEXT_PAINT_LIMITS.memoryBytes },
    });
  let source: PictureRgbaSurface;
  const emptyMask = createPictureRgbaSurface(glyphMask.width, glyphMask.height);
  const overFillSpan = (target: PictureRgbaSurface, span: ShapeTextFillSpan) => {
    if (span.color === "transparent" || (span.color === undefined && !span.fill)) return;
    const native = nativeFill(span.fill, span.color);
    writeCanvasSurface(maskCanvas, emptyMask);
    paintMask(plan.runs.slice(span.start, span.end), true, native?.color);
    const pixels = readCanvasSurface(maskCanvas);
    if (native) {
      applyNativeFillOpacity(pixels, native.opacity);
      over(target, pixels);
    } else {
      overMaskedFill(target, pixels, span.fill ? paintSurface(span.fill) : undefined, span.color);
    }
  };
  if (!plan.attributedFill) {
    if (uniformNativeFill) {
      source = glyphMask;
      applyNativeFillOpacity(source, uniformNativeFill.opacity);
    } else if (fill) {
      source = paintSurface(fill);
      masked(source, glyphMask);
    } else source = createPictureRgbaSurface(glyphMask.width, glyphMask.height);
  } else {
    source = createPictureRgbaSurface(glyphMask.width, glyphMask.height);
    // Whole native runs keep shaping; detailed paint sampling stays frame-owned.
    for (const span of plan.fillSpans) overFillSpan(source, span);
  }
  const outlineSpans = plan.lineSpans.filter((span) => isVisibleShapeTextLine(span.line));
  paintOutlineSpans({
    plan,
    spans: outlineSpans,
    emptyMask,
    maskCanvas,
    paintMask,
    paintSurface,
    makeCanvas,
    totals: { contours: 0, edges: 0, points: 0, intervals: 0 },
    reusableSilhouette: silhouette,
    onOutline: (outline) => over(source, outline),
  });
  const ownedOutlineTotals: OutlineContourTotals = {
    contours: 0,
    edges: 0,
    points: 0,
    intervals: 0,
  };
  const paintOwnedSubset = (start: number, end: number): OwnedCharacterFront => {
    const owned = createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster);
    for (const span of intersectShapeTextRunSpans(plan.fillSpans, start, end))
      overFillSpan(owned, span);
    const ownFill = { ...owned, data: new Uint8ClampedArray(owned.data) };
    const lines = intersectShapeTextRunSpans(plan.lineSpans, start, end).filter((span) =>
      isVisibleShapeTextLine(span.line),
    );
    const ownOutline = lines.length
      ? createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster)
      : undefined;
    paintOutlineSpans({
      plan,
      spans: lines,
      emptyMask,
      maskCanvas,
      paintMask,
      paintSurface,
      makeCanvas,
      totals: ownedOutlineTotals,
      onOutline: (outline) => {
        over(owned, outline);
        over(ownOutline!, outline);
      },
    });
    return { front: owned, fill: ownFill, ...(ownOutline ? { outline: ownOutline } : {}) };
  };
  // Match the compositor's order: soft edges first, then text-own3D, then
  // text-owned shadow/glow/reflection. The contour sees that actual front alpha.
  const softEdges =
    plan.effectStyle.softEdges?.kind === "value" ? plan.effectStyle.softEdges.value : undefined;
  if (plan.requiresGlyphProjection && softEdges && softEdges.sizePt > 0)
    source = softenPictureEdges(source, (softEdges.sizePt * 4 * plan.actualDensity) / 3);
  let composedSilhouette =
    plan.requiresGlyphProjection || options.captureSilhouette
      ? traceGlyphSilhouette(source)
      : undefined;
  const actualGlyphGeometry =
    plan.requiresGlyphProjection && composedSilhouette
      ? createGlyphGeometry(
          options.drawing,
          composedSilhouette,
          plan.frontBoundsRaster,
          plan.actualDensity,
        )
      : undefined;
  const projection = buildGlyph3dProjection(plan, options.drawing, theme, actualGlyphGeometry);
  const sourceCanvas = makeCanvas(source.width, source.height);
  writeCanvasSurface(sourceCanvas, source);
  const characterRaster = plan.attributedEffects
    ? paintCharacterEffects(plan, source, paintOwnedSubset, theme, makeCanvas)
    : undefined;
  if (characterRaster && options.captureSilhouette)
    composedSilhouette = traceGlyphSilhouette(characterRaster.front);
  const raster = characterRaster
    ? { ...plan, canvas: characterRaster.canvas }
    : createDetailedPictureRaster({
        widthPx: options.drawing.width,
        heightPx: options.drawing.height,
        pixelDensity: plan.actualDensity,
        style:
          plan.requiresGlyphProjection && softEdges
            ? { ...plan.effectStyle, softEdges: { kind: "none" } }
            : plan.effectStyle,
        theme,
        outerAngleDeg: plan.outerAngleDeg,
        sourceBounds: plan.sourceBounds,
        ...projection,
        limits: { memoryBytes: plan.rasterMemoryBytes },
        sourcePainter: (context) =>
          context.drawImage(
            sourceCanvas,
            plan.frontBoundsRaster.left / plan.actualDensity,
            plan.frontBoundsRaster.top / plan.actualDensity,
            sourceCanvas.width / plan.actualDensity,
            sourceCanvas.height / plan.actualDensity,
          ),
        canvasFactory: () => makeCanvas(1, 1),
      });
  releaseShapeTextCanvas(maskCanvas);
  if (raster.kind === "unavailable") return { kind: "unavailable", raster };
  return {
    kind: "ready",
    raster,
    estimatedPeakBytes: characterRaster
      ? plan.estimatedPeakBytes
      : raster.estimatedPeakBytes + plan.sourceScratchBytes,
    composedSilhouette,
    actualGlyphGeometry,
  };
}

/** Validate compound/dashed native outline contours without decoding paint assets. */
export function preflightShapeTextOutlineBudgets(
  plan: ShapeTextPaintPlan,
  canvasFactory?: () => HTMLCanvasElement,
): Readonly<{ contourCount: number; edgeCount: number; pointCount: number }> {
  const canvases = new Set<HTMLCanvasElement>();
  const make = () => {
    const canvas = canvasFactory?.() ?? document.createElement("canvas");
    if (canvases.has(canvas))
      throw new TypeError("Glyph preflight factory must return a fresh unowned Canvas.");
    canvases.add(canvas);
    syncShapeTextCanvasLanguage(canvas);
    canvas.width = plan.frontWidthRaster;
    canvas.height = plan.frontHeightRaster;
    return canvas;
  };
  try {
    const maskCanvas = make(),
      maskContext = context2d(maskCanvas);
    maskContext.translate(-plan.frontBoundsRaster.left, -plan.frontBoundsRaster.top);
    maskContext.scale(plan.actualDensity, plan.actualDensity);
    const outlineCanvas = make(),
      outlineContext = context2d(outlineCanvas),
      emptyMask = createPictureRgbaSurface(plan.frontWidthRaster, plan.frontHeightRaster),
      totals: OutlineContourTotals = { contours: 0, edges: 0, points: 0, intervals: 0 };
    for (const span of plan.lineSpans) {
      if (!isRichShapeTextLine(span.line)) continue;
      // Same selected unclipped whole-run native alpha as rendering. A line on
      // another range must neither invent a contour nor consume this span's proof.
      writeCanvasSurface(maskCanvas, emptyMask);
      nativeMask(maskContext, plan, undefined, false, plan.runs.slice(span.start, span.end));
      const silhouette = traceGlyphSilhouette(readCanvasSurface(maskCanvas));
      addOutlineContourWork(totals, silhouette, span.line!, plan.actualDensity);
      writeCanvasSurface(outlineCanvas, emptyMask);
      strokeShapeGlyphSilhouette(outlineContext, silhouette, span.line!, plan.actualDensity);
    }
    return {
      contourCount: totals.contours,
      edgeCount: totals.edges,
      pointCount: totals.points,
    };
  } finally {
    for (const canvas of canvases) releaseShapeTextCanvas(canvas);
  }
}
