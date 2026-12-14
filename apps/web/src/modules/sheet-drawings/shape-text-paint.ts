import { getShapeTextLanguage, syncShapeTextCanvasLanguage } from "./shape-text-language";
import type { ShapePresetGeometry } from "@sheetcraft/core/shape-presets";
import { normalizeShapeStyle } from "@sheetcraft/core/shape-style";
import { DEFAULT_WORKBOOK_THEME } from "@sheetcraft/core/workbook-theme";
import {
  PicturePaintAssetReadError,
  type DecodedPicturePaintImage,
} from "../../shared/images/picture-detailed-compositor";
import type { PictureRgbaSurface } from "../../shared/images/picture-effect-raster";
import type { ShapeGlyphSilhouette } from "./shape-glyph-mask";
import type { ShapeTextRun } from "./shape-text-layout";
import {
  compositeShapeTextPaint,
  preflightShapeTextOutlineBudgets,
  readCanvasSurface,
  releaseShapeTextCanvas,
  writeCanvasSurface,
} from "./shape-text-paint-compositor";
import { planShapeTextPaint } from "./shape-text-paint-plan";
import {
  SHAPE_TEXT_PAINT_LIMITS,
  ShapeTextGlyphContourBudgetError,
  ShapeTextPaintPreflightError,
  type ShapeTextGlyphBudgetPreflight,
  type ShapeTextPaintOptions,
  type ShapeTextPaintPlan,
  type ShapeTextPaintRaster,
  type ShapeTextPaintReady,
} from "./shape-text-paint-source";

export { resolveShapeTextPaintStyle } from "./shape-text-paint-source";
export {
  SHAPE_TEXT_PAINT_LIMITS,
  ShapeTextPaintPreflightError,
  planShapeTextPaint,
  type ShapeTextGlyphBudgetPreflight,
  type ShapeTextPaintOptions,
  type ShapeTextPaintPlan,
  type ShapeTextPaintRaster,
  type ShapeTextPaintReady,
};

const identities = new WeakMap<object, number>();
let nextIdentity = 1,
  cachedBytes = 0,
  liveCanvasBytes = 0,
  liveResultBytes = 0;

function cacheRaster(plan: ShapeTextPaintPlan & { kind: "ready" }) {
  return {
    actualDensity: plan.actualDensity,
    logicalBounds: Object.freeze({ ...plan.logicalBounds }),
    bodyBoundsRaster: Object.freeze({ ...plan.bodyBoundsRaster }),
    frontBoundsRaster: Object.freeze({ ...plan.frontBoundsRaster }),
    outputBoundsRaster: Object.freeze({ ...plan.outputBoundsRaster }),
    widthRaster: plan.widthRaster,
    heightRaster: plan.heightRaster,
    bodyWidthRaster: plan.bodyWidthRaster,
    bodyHeightRaster: plan.bodyHeightRaster,
    frontWidthRaster: plan.frontWidthRaster,
    frontHeightRaster: plan.frontHeightRaster,
    isProjected: plan.isProjected,
    estimatedPeakBytes: plan.estimatedPeakBytes,
    style: normalizeShapeStyle(plan.style),
  };
}

type CacheEntry = Readonly<{
  pixels: PictureRgbaSurface;
  raster: ReturnType<typeof cacheRaster>;
  glyphGeometry?: ShapePresetGeometry;
  bytes: number;
}>;
const cache = new Map<string, CacheEntry>();

function identity(object: object): number {
  let value = identities.get(object);
  if (value === undefined) {
    value = nextIdentity++;
    identities.set(object, value);
  }
  return value;
}

function removeCache(key: string): void {
  const entry = cache.get(key);
  if (!entry) return;
  cachedBytes -= entry.bytes;
  cache.delete(key);
}

export function clearShapeTextPaintCache(): void {
  cache.clear();
  cachedBytes = 0;
}

export function getShapeTextPaintOwnedBytes(): Readonly<{
  cached: number;
  liveCanvases: number;
  liveResults: number;
}> {
  return { cached: cachedBytes, liveCanvases: liveCanvasBytes, liveResults: liveResultBytes };
}

function layoutSignature(runs: readonly Readonly<ShapeTextRun>[]): string {
  // Bounded retained key; never keep100000-character text or100000-run JSON in
  // each LRU entry. Source/layout identities also partition this content digest.
  let a = 0x811c9dc5,
    b = 0x9e3779b9;
  for (const run of runs) {
    const part = JSON.stringify(run);
    for (let index = 0; index < part.length; index++) {
      const value = part.charCodeAt(index);
      a = Math.imul(a ^ value, 0x01000193);
      b = Math.imul(b ^ value, 0x85ebca6b);
    }
  }
  return `${a >>> 0}:${b >>> 0}`;
}

function ownedResult(
  plan: ShapeTextPaintPlan & { kind: "ready" },
  canvas: HTMLCanvasElement,
  silhouette?: ShapeGlyphSilhouette,
  actualGlyphGeometry?: ShapePresetGeometry,
): ShapeTextPaintReady {
  const bytes = canvas.width * canvas.height * 4;
  const ownedBytes =
    bytes +
    plan.sourceNumericBytes +
    (actualGlyphGeometry?.paths[0]?.commands.length ?? 0) * 64 +
    (silhouette ? silhouette.pointCount * 64 + silhouette.contours.length * 256 : 0);
  if (liveResultBytes + ownedBytes > SHAPE_TEXT_PAINT_LIMITS.liveCanvasBytes) {
    releaseShapeTextCanvas(canvas);
    throw new ShapeTextPaintPreflightError(
      "Live glyph canvases exceed their 64MiB ownership budget.",
    );
  }
  liveCanvasBytes += bytes;
  liveResultBytes += ownedBytes;
  let disposed = false;
  return {
    ...plan,
    canvas,
    ...(silhouette ? { silhouette } : {}),
    ...(actualGlyphGeometry
      ? {
          glyphGeometry: actualGlyphGeometry,
          glyphContourErrorLogicalPx: Math.SQRT2 / plan.actualDensity,
        }
      : {}),
    dispose() {
      if (disposed) return;
      disposed = true;
      liveCanvasBytes -= bytes;
      liveResultBytes -= ownedBytes;
      releaseShapeTextCanvas(canvas);
    },
  };
}

/** Concrete independent glyph raster. Native Canvas shapes whole runs; fill,
 * outline, decorations and effects never inherit body fill/shadow/glow. The
 * returned local raster includes text-own 3D, but has no body 3D or ordinary 2D
 * rotation baked into pixels. 3D extrusion follows bounded real glyph contours,
 * preserving holes; pixel-cell quantization is not vector font/WPS parity.
 * Overall drawing opacity belongs to the final body/text presentation once.
 * Explicit key must include the caller's ready-font resource revision to cache. */
export function prepareShapeTextPaint(
  options: Parameters<typeof prepareShapeTextPaintAtDensity>[0],
): ShapeTextPaintRaster {
  try {
    return prepareShapeTextPaintAtDensity(options);
  } catch (error) {
    if (options.density <= 1 || !(error instanceof ShapeTextGlyphContourBudgetError)) throw error;
    // Higher DPR can introduce native-alpha staircase vertices that were absent
    // in the pre-command density-1 proof. Exactly one matching retry is allowed;
    // the failed attempt's finally has already released every owned Canvas.
    // Density-1 failure remains explicit, including its adaptive actual density.
    return prepareShapeTextPaintAtDensity({ ...options, density: 1 });
  }
}

function prepareShapeTextPaintAtDensity(
  options: ShapeTextPaintOptions &
    Readonly<{
      key?: string;
      sourceIdentity?: object;
      canvasFactory?: () => HTMLCanvasElement;
    }>,
): ShapeTextPaintRaster {
  const plan = planShapeTextPaint(options);
  if (plan.kind === "unavailable") return plan;
  if (
    liveResultBytes + plan.sourceNumericBytes + plan.widthRaster * plan.heightRaster * 4 >
    SHAPE_TEXT_PAINT_LIMITS.liveCanvasBytes
  )
    throw new ShapeTextPaintPreflightError(
      "Live glyph canvases exceed their 64MiB ownership budget.",
    );
  const images = new Map<string, DecodedPicturePaintImage>();
  for (const id of plan.assetIds) {
    const image = options.resources?.getAssetImage?.(id);
    if (image) images.set(id, image);
  }
  const missingAssetIds = plan.assetIds.filter((id) => !images.has(id));
  if (missingAssetIds.length)
    return { ...plan, kind: "unavailable", reason: "asset-unavailable", missingAssetIds };
  const theme = options.resources?.theme ?? DEFAULT_WORKBOOK_THEME,
    cacheable = options.key !== undefined && !options.canvasFactory && !options.captureSilhouette,
    key = JSON.stringify([
      getShapeTextLanguage(),
      identity(options.sourceIdentity ?? options.drawing),
      identity(options.layout),
      options.key,
      layoutSignature(plan.runs),
      plan.clipRect,
      plan.underline,
      plan.strike,
      plan.effectiveStyle,
      options.drawing.shapeText?.warp,
      plan.actualDensity,
      plan.outerAngleDeg,
      options.drawing.width,
      options.drawing.height,
      theme,
      [...images].map(([id, image]) => [id, identity(image)]),
    ]),
    canvases = new Set<HTMLCanvasElement>();
  let resultCanvas: HTMLCanvasElement | undefined;
  let returned = false;
  const make = (width: number, height: number) => {
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > SHAPE_TEXT_PAINT_LIMITS.side ||
      height > SHAPE_TEXT_PAINT_LIMITS.side ||
      width * height > SHAPE_TEXT_PAINT_LIMITS.pixels
    )
      throw new ShapeTextPaintPreflightError(
        "Glyph Canvas allocation exceeds its pure plan budget.",
      );
    const canvas = options.canvasFactory?.() ?? document.createElement("canvas");
    if (canvases.has(canvas) || [...images.values()].includes(canvas))
      throw new TypeError("Glyph canvas factory must return a fresh unowned Canvas.");
    canvases.add(canvas);
    syncShapeTextCanvasLanguage(canvas);
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
  try {
    const existing = cacheable ? cache.get(key) : undefined;
    if (existing) {
      cache.delete(key);
      cache.set(key, existing);
      resultCanvas = make(existing.pixels.width, existing.pixels.height);
      writeCanvasSurface(resultCanvas, existing.pixels);
      const result = ownedResult(
        { ...plan, ...existing.raster },
        resultCanvas,
        undefined,
        existing.glyphGeometry,
      );
      returned = true;
      return result;
    }
    const composition = compositeShapeTextPaint({
      options,
      plan,
      theme,
      images,
      makeCanvas: make,
    });
    if (composition.kind === "unavailable") return { ...plan, ...composition.raster };
    resultCanvas = composition.raster.canvas;
    const renderedPlan = {
      ...plan,
      ...composition.raster,
      assetIds: plan.assetIds,
      estimatedPeakBytes: composition.estimatedPeakBytes,
    };
    if (cacheable) {
      const pixels = readCanvasSurface(resultCanvas),
        bytes =
          pixels.data.byteLength +
          key.length * 2 +
          4096 +
          (composition.actualGlyphGeometry?.paths[0]?.commands.length ?? 0) * 64;
      while (
        cache.size >= SHAPE_TEXT_PAINT_LIMITS.cacheEntries ||
        cachedBytes + bytes > SHAPE_TEXT_PAINT_LIMITS.cacheBytes
      ) {
        const first = cache.keys().next().value;
        if (first === undefined) break;
        removeCache(first);
      }
      if (bytes <= SHAPE_TEXT_PAINT_LIMITS.cacheBytes) {
        cache.set(key, {
          pixels,
          raster: cacheRaster(renderedPlan),
          bytes,
          ...(composition.actualGlyphGeometry
            ? { glyphGeometry: composition.actualGlyphGeometry }
            : {}),
        });
        cachedBytes += bytes;
      }
    }
    const result = ownedResult(
      renderedPlan,
      resultCanvas,
      options.captureSilhouette ? composition.composedSilhouette : undefined,
      composition.actualGlyphGeometry,
    );
    returned = true;
    return result;
  } catch (error) {
    if (error instanceof PicturePaintAssetReadError)
      return {
        ...plan,
        kind: "unavailable",
        reason: "asset-pixels-unavailable",
        missingAssetIds: [error.assetId],
      };
    throw error;
  } finally {
    for (const canvas of canvases)
      if (canvas !== resultCanvas || !returned) releaseShapeTextCanvas(canvas);
  }
}

/** Before publishing a Core command, prove budgets that require ACTUAL native
 * glyph alpha. The caller must already have resolved the same ready fonts and
 * revalidate its owner/resource revision after this work. No drawing mutation.
 *
 * Ordinary single/solid uniform text has no contour expansion and uses numeric proof.
 * Attributed shadow/reflection/glow always proves actual owned painted RGBA/effects.
 * Compound/dashed outlines draw native masks and validate real contours/shared
 * dash phases WITHOUT decoding/reading paint assets. For text-own3D, paint alpha
 * can add holes/components (including picture textures), so actual composed
 * fill/outline/soft alpha and projective work must be checked. That route needs
 * the same resources as rendering and reports missing assets explicitly.
 * Every temporary/returned Canvas is disposed before this function returns or
 * throws. A pure numeric projection envelope never counts as this proof. */
export function preflightShapeTextGlyphBudgets(
  options: ShapeTextPaintOptions & Readonly<{ canvasFactory?: () => HTMLCanvasElement }>,
): ShapeTextGlyphBudgetPreflight {
  const plan = planShapeTextPaint(options);
  const summary = (
    proof: Extract<ShapeTextGlyphBudgetPreflight, { kind: "ready" }>["proof"],
    silhouette?: ShapeGlyphSilhouette,
    commands = 0,
    density = plan.actualDensity,
    peakBytes = plan.estimatedPeakBytes,
  ): Extract<ShapeTextGlyphBudgetPreflight, { kind: "ready" }> => ({
    kind: "ready",
    proof,
    actualDensity: density,
    estimatedPeakBytes: peakBytes,
    contourCount: silhouette?.contours.length ?? 0,
    edgeCount: silhouette?.edgeCount ?? 0,
    pointCount: silhouette?.pointCount ?? 0,
    glyphCommandCount: commands,
  });
  if (plan.requiresGlyphProjection || plan.warpPlan || plan.attributedEffects) {
    // No cache key: a previously rendered envelope cannot bypass current native
    // glyph/paint-alpha budget proof. Owned output is released in all cases.
    const raster = prepareShapeTextPaint({ ...options, captureSilhouette: true });
    if (raster.kind === "unavailable")
      return {
        kind: "unavailable",
        reason: raster.reason,
        missingAssetIds: [...raster.missingAssetIds],
      };
    try {
      return summary(
        plan.requiresGlyphProjection
          ? "painted-alpha-projection"
          : plan.attributedEffects
            ? "painted-alpha-character-effects"
            : "native-alpha-warp",
        raster.silhouette,
        raster.glyphGeometry?.paths.reduce((sum, path) => sum + path.commands.length, 0) ?? 0,
        raster.actualDensity,
        raster.estimatedPeakBytes,
      );
    } finally {
      raster.dispose();
    }
  }
  if (!plan.contourRequired) return summary("numeric-source");
  const totals = preflightShapeTextOutlineBudgets(plan, options.canvasFactory);
  return {
    ...summary("native-alpha-outline"),
    contourCount: totals.contourCount,
    edgeCount: totals.edgeCount,
    pointCount: totals.pointCount,
  };
}
