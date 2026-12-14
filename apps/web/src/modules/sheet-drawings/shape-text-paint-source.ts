import type { SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import type { ShapePresetGeometry } from "@sheetcraft/core/shape-presets";
import {
  normalizeShapeStyle,
  type ShapeDetailedStyle,
  type ShapeLine,
  type ShapePaint,
} from "@sheetcraft/core/shape-style";
import type {
  PictureDetailedRasterPlan,
  PictureDetailedRasterReadyPlan,
  PictureDetailedRasterUnavailable,
} from "../../shared/images/picture-detailed-compositor";
import type { PicturePaintResources } from "../../shared/images/picture-detailed-render";
import type { PictureEffectBounds } from "../../shared/images/picture-effect-geometry";
import type { ShapeGlyphSilhouette } from "./shape-glyph-mask";
import {
  shapeTextCanvasFont,
  type ShapeTextLayoutResult,
  type ShapeTextRect,
  type ShapeTextRun,
} from "./shape-text-layout";
import type { ShapeTextWarpPlan } from "./shape-text-warp-plan";

export const SHAPE_TEXT_PAINT_LIMITS = Object.freeze({
  side: 4096,
  pixels: 4_000_000,
  memoryBytes: 64 * 1024 * 1024,
  cacheBytes: 32 * 1024 * 1024,
  cacheEntries: 32,
  liveCanvasBytes: 64 * 1024 * 1024,
  runs: 100_000,
  textUnits: 100_000,
  /** Full-raster span scans, including clear/read/composition, are explicitly bounded. */
  rasterWork: 128_000_000,
});
export type ShapeTextPaintOptions = Readonly<{
  drawing: SheetGraphicDrawing;
  /** Ready numeric layout, measured with the exact ready font resources used by native Canvas. */
  layout: ShapeTextLayoutResult;
  density: number;
  resources?: PicturePaintResources;
  /** Preview override; absence inherits only drawing.shapeText.style. */
  style?: ShapeDetailedStyle;
  angleDeg?: number;
  /** Capture quantized native alpha loops for an explicitly owned projection consumer. */
  captureSilhouette?: boolean;
}>;
export type ShapeTextFillSpan = Readonly<{
  start: number;
  end: number;
  color?: string;
  fill?: ShapePaint;
}>;
export type ShapeTextLineSpan = Readonly<{ start: number; end: number; line?: ShapeLine }>;
export type ShapeTextEffectStyle = Pick<ShapeDetailedStyle, "shadow" | "reflection" | "glow">;
export type ShapeTextEffectSpan = Readonly<{
  start: number;
  end: number;
  /** Resolved sparse tuple: absence inherited before batching, explicit None stays None. */
  style: ShapeTextEffectStyle;
}>;
export type ShapeTextPaintSource = Readonly<{
  runs: readonly Readonly<ShapeTextRun>[];
  clipRect: Readonly<ShapeTextRect> | null;
  overflow: boolean;
  underline: boolean;
  strike: boolean;
  effectiveStyle: ShapeDetailedStyle;
  /** Contiguous native-run ranges; all paints retain the one drawing/frame coordinate system. */
  fillSpans: readonly ShapeTextFillSpan[];
  lineSpans: readonly ShapeTextLineSpan[];
  attributedFill: boolean;
  attributedLine: boolean;
  attributedEffects: boolean;
  effectSpans: readonly ShapeTextEffectSpan[];
  /** Conservative visible glyph/decoration envelope, before glyph effects or body projection. */
  sourceBounds: PictureEffectBounds;
  /** Effects contain no fill/line/body categories. Native glyph paint is a separate source. */
  effectStyle: ShapeDetailedStyle;
  contourRequired: boolean;
  sourceScratchBytes: number;
  rasterMemoryBytes: number;
  requiresGlyphProjection: boolean;
  sourceNumericBytes: number;
  /** A prepared, native-source-owned geometry consumer. Never a document field. */
  warpPlan?: ShapeTextWarpPlan;
}>;
export type PreparedShapeTextPaintSource = {
  runs: readonly Readonly<ShapeTextRun>[];
  clipRect: Readonly<ShapeTextRect> | null;
  overflow: boolean;
  underline: boolean;
  strike: boolean;
  effectiveStyle: ShapeDetailedStyle;
  fillSpans: readonly ShapeTextFillSpan[];
  lineSpans: readonly ShapeTextLineSpan[];
  attributedFill: boolean;
  attributedLine: boolean;
  attributedEffects: boolean;
  effectSpans: readonly ShapeTextEffectSpan[];
  sourceBounds: PictureEffectBounds;
  effectStyle: ShapeDetailedStyle;
  contourRequired: boolean;
  requiresGlyphProjection: boolean;
  sourceNumericBytes: number;
  warpPlan?: ShapeTextWarpPlan;
};
export type ShapeTextPaintPlan = PictureDetailedRasterPlan & ShapeTextPaintSource;
export type ShapeTextPaintReady = PictureDetailedRasterReadyPlan &
  ShapeTextPaintSource &
  Readonly<{
    canvas: HTMLCanvasElement;
    /** Optional real native alpha contours in front-raster coordinates. Never a body rectangle. */
    silhouette?: ShapeGlyphSilhouette;
    /** Real transient painted glyph geometry used by text-own3D, never document geometry. */
    glyphGeometry?: ShapePresetGeometry;
    /** Quantized-alpha contour envelope error at the actual chosen raster density. */
    glyphContourErrorLogicalPx?: number;
    /** Caller owns this Canvas; disposing it cannot invalidate another caller/cache entry. */
    dispose: () => void;
  }>;
export type ShapeTextPaintRaster =
  | ShapeTextPaintReady
  | (PictureDetailedRasterUnavailable & ShapeTextPaintSource);
export type ShapeTextGlyphBudgetPreflight =
  | Readonly<{
      kind: "ready";
      /** This result proves glyph budgets; normal paint-resource availability stays separate. */
      proof:
        | "numeric-source"
        | "painted-alpha-character-effects"
        | "native-alpha-outline"
        | "native-alpha-warp"
        | "painted-alpha-projection";
      actualDensity: number;
      estimatedPeakBytes: number;
      contourCount: number;
      edgeCount: number;
      pointCount: number;
      glyphCommandCount: number;
    }>
  | Readonly<{
      kind: "unavailable";
      reason: PictureDetailedRasterUnavailable["reason"];
      missingAssetIds: readonly string[];
    }>;

export class ShapeTextPaintPreflightError extends RangeError {
  readonly code = "shape-text-paint-preflight";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShapeTextPaintPreflightError";
  }
}

/** Only native alpha complexity can justify the bounded density-1 retry. */
export class ShapeTextGlyphContourBudgetError extends ShapeTextPaintPreflightError {}

export function rectToBounds(rect: ShapeTextRect): PictureEffectBounds {
  return { left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height };
}

function checkShapeTextRect(rect: ShapeTextRect): void {
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.width < 0 ||
    rect.height < 0 ||
    Math.max(Math.abs(rect.x), Math.abs(rect.y), rect.width, rect.height) > 10_000_000
  )
    throw new ShapeTextPaintPreflightError(
      "Glyph layout bounds exceed their finite coordinate budget.",
    );
}

export function unionEffectBounds(
  a: PictureEffectBounds | undefined,
  b: PictureEffectBounds,
): PictureEffectBounds {
  if (!a) return { ...b };
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function intersectEffectBounds(
  a: PictureEffectBounds,
  b: PictureEffectBounds,
): PictureEffectBounds | undefined {
  const result = {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
  return result.right > result.left && result.bottom > result.top ? result : undefined;
}

export function shapeTextDecorationRect(
  run: Readonly<ShapeTextRun>,
  kind: "underline" | "strike",
): ShapeTextRect {
  const thickness = Math.max(1, run.font.size / 16);
  const center =
    kind === "underline" ? Math.max(thickness, run.descentPx * 0.5) : -run.ascentPx * 0.35;
  return { x: 0, y: center - thickness / 2, width: run.advancePx, height: thickness };
}

export function transformedShapeTextDecoration(
  run: Readonly<ShapeTextRun>,
  rect: ShapeTextRect,
): PictureEffectBounds {
  if (run.angle === 180)
    return {
      left: run.x - rect.x - rect.width,
      top: run.y - rect.y - rect.height,
      right: run.x - rect.x,
      bottom: run.y - rect.y,
    };
  if (run.angle === 90)
    return {
      left: run.x - rect.y - rect.height,
      top: run.y + rect.x,
      right: run.x - rect.y,
      bottom: run.y + rect.x + rect.width,
    };
  if (run.angle === 270)
    return {
      left: run.x + rect.y,
      top: run.y - rect.x - rect.width,
      right: run.x + rect.y + rect.height,
      bottom: run.y - rect.x,
    };
  return {
    left: run.x + rect.x,
    top: run.y + rect.y,
    right: run.x + rect.x + rect.width,
    bottom: run.y + rect.y + rect.height,
  };
}

/** Sparse text categories inherit the base drawing COLOR, never its body paint/effects. */
export function resolveShapeTextPaintStyle(
  drawing: SheetGraphicDrawing,
  style: ShapeDetailedStyle | undefined = drawing.shapeText?.style,
): ShapeDetailedStyle {
  if (drawing.kind !== "shape" && drawing.kind !== "textBox")
    throw new TypeError("Shape text paint requires a shape or text box.");
  const result = { ...normalizeShapeStyle(style) };
  if (result.fill === undefined) {
    if (drawing.color.toLowerCase() === "transparent") result.fill = { kind: "none" };
    else {
      if (!/^#[\da-f]{6}$/i.test(drawing.color))
        throw new TypeError("Glyph source color requires RGB or transparent.");
      result.fill = {
        kind: "value",
        value: { kind: "solid", color: { kind: "rgb", rgb: drawing.color }, opacity: 1 },
      };
    }
  }
  if (result.line === undefined) result.line = { kind: "none" };
  return normalizeShapeStyle(result)!;
}

export function isVisibleShapeTextLine(line: ShapeLine | undefined): line is ShapeLine {
  return !!line && line.widthPt > 0 && line.paint.opacity > 0;
}

export function isRichShapeTextLine(line: ShapeLine | undefined): boolean {
  return isVisibleShapeTextLine(line) && (line.compound !== "single" || line.dash !== "solid");
}

function freezeAppearance<T extends object>(value: T): T {
  for (const child of Object.values(value))
    if (child && typeof child === "object") freezeAppearance(child);
  return Object.freeze(value);
}

/** Sorted span intersection keeps subset paint work linear in actual intersections,
 * rather than effect-count times the entire drawing's appearance span count. */
export function intersectShapeTextRunSpans<T extends Readonly<{ start: number; end: number }>>(
  spans: readonly T[],
  start: number,
  end: number,
): T[] {
  let low = 0,
    high = spans.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (spans[middle]!.end <= start) low = middle + 1;
    else high = middle;
  }
  const selected: T[] = [];
  for (let index = low; index < spans.length && spans[index]!.start < end; index++) {
    const span = spans[index]!;
    selected.push({ ...span, start: Math.max(start, span.start), end: Math.min(end, span.end) });
  }
  return selected;
}

/** Validate and normalize native runs, appearance spans, and conservative ink bounds. */
export function prepareShapeTextPaintSource(
  options: ShapeTextPaintOptions,
): PreparedShapeTextPaintSource {
  const style = resolveShapeTextPaintStyle(options.drawing, options.style);
  const requiresGlyphProjection =
    style.format3d?.kind === "value" || style.rotation3d?.kind === "value";
  const { layout } = options;
  if (!Array.isArray(layout.runs) || layout.runs.length > SHAPE_TEXT_PAINT_LIMITS.runs)
    throw new ShapeTextPaintPreflightError("Glyph layout exceeds its ordered run budget.");
  if (typeof layout.overflow !== "boolean" || (layout.overflow && layout.clipRect !== null))
    throw new TypeError("Glyph layout overflow and clip ownership conflict.");
  if (layout.clipRect) checkShapeTextRect(layout.clipRect);
  let units = 0,
    appearanceBytes = 0,
    effectTupleBytes = 0,
    source: PictureEffectBounds | undefined;
  const attributedFill = layout.runs.some(
      (run) => run.color !== undefined || run.fill !== undefined,
    ),
    attributedLine = layout.runs.some((run) => run.line !== undefined),
    attributedEffects = layout.runs.some(
      (run) => run.shadow !== undefined || run.reflection !== undefined || run.glow !== undefined,
    ),
    hasRunAppearance = layout.runs.some((run) => run.fill !== undefined || run.line !== undefined),
    fillSpans: ShapeTextFillSpan[] = [],
    lineSpans: ShapeTextLineSpan[] = [],
    effectSpans: ShapeTextEffectSpan[] = [];
  let previousFillKey: string | undefined,
    previousLineKey: string | undefined,
    previousEffectKey: string | undefined,
    contourRequired = false;
  const underline = options.drawing.shapeText?.underline === true,
    strike = options.drawing.shapeText?.strike === true;
  const runs = Object.freeze(
    layout.runs.map((run, index) => {
      units += typeof run.text === "string" ? run.text.length : Infinity;
      if (
        units > SHAPE_TEXT_PAINT_LIMITS.textUnits ||
        ![run.x, run.y, run.advancePx, run.inlineAdvancePx, run.ascentPx, run.descentPx].every(
          Number.isFinite,
        ) ||
        [run.advancePx, run.inlineAdvancePx, run.ascentPx, run.descentPx].some((n) => n < 0) ||
        ![0, 90, 180, 270].includes(run.angle) ||
        !["ltr", "rtl"].includes(run.direction) ||
        Math.max(Math.abs(run.x), Math.abs(run.y)) > 10_000_000 ||
        (run.underline !== undefined && typeof run.underline !== "boolean") ||
        (run.strike !== undefined && typeof run.strike !== "boolean") ||
        (run.color !== undefined && !/^(?:#[\da-f]{6}|transparent)$/iu.test(run.color))
      )
        throw new ShapeTextPaintPreflightError(
          "Glyph layout contains invalid native run coordinates.",
        );
      // Shared formatter validates/resolves the same font identity as measurement.
      if (
        typeof run.font.family !== "string" ||
        !run.font.family ||
        !Number.isFinite(run.font.size) ||
        run.font.size < 1 ||
        run.font.size > 512 ||
        ![400, 700].includes(run.font.weight) ||
        typeof run.font.italic !== "boolean"
      )
        throw new TypeError("Glyph layout requires a valid resolved native font.");
      shapeTextCanvasFont(run.font);
      checkShapeTextRect(run.inkBounds);
      const appearance =
        normalizeShapeStyle({
          ...(run.fill !== undefined ? { fill: run.fill } : {}),
          ...(run.line !== undefined ? { line: run.line } : {}),
          ...(run.shadow !== undefined ? { shadow: run.shadow } : {}),
          ...(run.reflection !== undefined ? { reflection: run.reflection } : {}),
          ...(run.glow !== undefined ? { glow: run.glow } : {}),
        }) ?? {};
      freezeAppearance(appearance);
      appearanceBytes += JSON.stringify(appearance).length * 8;
      if (appearanceBytes > SHAPE_TEXT_PAINT_LIMITS.memoryBytes / 4)
        throw new ShapeTextPaintPreflightError(
          "Glyph run appearance exceeds its numeric memory budget.",
        );
      const fillChoice = appearance.fill ?? style.fill,
        fill =
          run.color === undefined && fillChoice?.kind === "value" ? fillChoice.value : undefined,
        lineChoice = appearance.line ?? style.line,
        line = lineChoice?.kind === "value" ? lineChoice.value : undefined,
        fillKey = JSON.stringify([run.color, fill]),
        lineKey = JSON.stringify(line);
      const previousFill = fillSpans.at(-1),
        previousLine = lineSpans.at(-1);
      if (previousFill && previousFillKey === fillKey)
        fillSpans[fillSpans.length - 1] = { ...previousFill, end: index + 1 };
      else
        fillSpans.push({
          start: index,
          end: index + 1,
          ...(run.color !== undefined ? { color: run.color } : {}),
          ...(fill ? { fill } : {}),
        });
      if (previousLine && previousLineKey === lineKey)
        lineSpans[lineSpans.length - 1] = { ...previousLine, end: index + 1 };
      else lineSpans.push({ start: index, end: index + 1, ...(line ? { line } : {}) });
      if (attributedEffects) {
        const effectStyle: ShapeTextEffectStyle = {
          ...((appearance.shadow ?? style.shadow)
            ? { shadow: appearance.shadow ?? style.shadow }
            : {}),
          ...((appearance.reflection ?? style.reflection)
            ? { reflection: appearance.reflection ?? style.reflection }
            : {}),
          ...((appearance.glow ?? style.glow) ? { glow: appearance.glow ?? style.glow } : {}),
        };
        freezeAppearance(effectStyle);
        const effectKey = JSON.stringify(effectStyle),
          previous = effectSpans.at(-1);
        if (previous && previousEffectKey === effectKey)
          effectSpans[effectSpans.length - 1] = { ...previous, end: index + 1 };
        else {
          effectTupleBytes += effectKey.length * 8 + 128;
          if (appearanceBytes + effectTupleBytes > SHAPE_TEXT_PAINT_LIMITS.memoryBytes / 4)
            throw new ShapeTextPaintPreflightError(
              "Glyph character effect tuples exceed their numeric memory budget.",
            );
          effectSpans.push({ start: index, end: index + 1, style: effectStyle });
        }
        previousEffectKey = effectKey;
      }
      previousFillKey = fillKey;
      previousLineKey = lineKey;
      contourRequired ||= isRichShapeTextLine(line);
      if (
        !hasRunAppearance ||
        (run.color !== undefined ? run.color !== "transparent" : !!fill && fill.opacity > 0) ||
        isVisibleShapeTextLine(line)
      ) {
        let runBounds = rectToBounds(run.inkBounds);
        if (run.underline ?? underline)
          runBounds = unionEffectBounds(
            runBounds,
            transformedShapeTextDecoration(run, shapeTextDecorationRect(run, "underline")),
          );
        if (run.strike ?? strike)
          runBounds = unionEffectBounds(
            runBounds,
            transformedShapeTextDecoration(run, shapeTextDecorationRect(run, "strike")),
          );
        if (isVisibleShapeTextLine(line)) {
          const radius = (line.widthPt * 4) / 3 / 2,
            padding = radius * Math.max(line.miterLimit, line.cap === "square" ? Math.SQRT2 : 1);
          runBounds = {
            left: runBounds.left - padding,
            top: runBounds.top - padding,
            right: runBounds.right + padding,
            bottom: runBounds.bottom + padding,
          };
        }
        source = unionEffectBounds(source, runBounds);
      }
      return Object.freeze({
        ...run,
        ...appearance,
        font: Object.freeze({ ...run.font }),
        inkBounds: Object.freeze({ ...run.inkBounds }),
      });
    }),
  );
  // Rich-outline contours must see original glyph alpha, rather than inventing
  // an outline along a clipped rectangle edge. Clip their final paint instead.
  if (
    source &&
    layout.clipRect &&
    !contourRequired &&
    (!options.captureSilhouette || requiresGlyphProjection)
  )
    source = intersectEffectBounds(source, rectToBounds(layout.clipRect));
  // Empty text is transparent; a finite nonempty bound lets the compositor retain its frame.
  source ??= { left: 0, top: 0, right: 1, bottom: 1 };
  const effectStyle =
    normalizeShapeStyle({
      ...(style.shadow ? { shadow: style.shadow } : {}),
      ...(style.reflection ? { reflection: style.reflection } : {}),
      ...(style.glow ? { glow: style.glow } : {}),
      ...(style.softEdges ? { softEdges: style.softEdges } : {}),
      ...(style.format3d ? { format3d: style.format3d } : {}),
      ...(style.rotation3d ? { rotation3d: style.rotation3d } : {}),
    }) ?? {};
  if (attributedEffects && requiresGlyphProjection)
    throw new ShapeTextPaintPreflightError(
      "Per-character shadow, reflection and glow cannot be combined with text 3D format or rotation. Remove text 3D before applying character effects.",
    );
  if (attributedEffects && style.softEdges?.kind === "value" && style.softEdges.value.sizePt > 0)
    throw new ShapeTextPaintPreflightError(
      "Per-character shadow, reflection and glow cannot be combined with shared text soft edges. Remove text soft edges before applying character effects.",
    );
  return {
    runs,
    underline,
    strike,
    overflow: layout.overflow,
    clipRect: layout.clipRect ? Object.freeze({ ...layout.clipRect }) : null,
    effectiveStyle: style,
    fillSpans: Object.freeze(fillSpans.map((span) => Object.freeze(span))),
    lineSpans: Object.freeze(lineSpans.map((span) => Object.freeze(span))),
    attributedFill,
    attributedLine,
    attributedEffects,
    effectSpans: Object.freeze(effectSpans.map((span) => Object.freeze(span))),
    effectStyle,
    sourceBounds: source,
    contourRequired,
    requiresGlyphProjection,
    sourceNumericBytes: runs.length * 640 + units * 4 + appearanceBytes + effectTupleBytes + 8192,
    warpPlan: undefined as ShapeTextWarpPlan | undefined,
  };
}
