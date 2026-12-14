import type { SheetGraphicDrawing } from "@sheetcraft/core/sheet-drawings";
import { getShapeStyleAssetIds, type ShapeDetailedStyle } from "@sheetcraft/core/shape-style";
import { DEFAULT_WORKBOOK_THEME, type WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  getDetailedPictureShadowGeometry,
  planDetailedPictureRaster,
  type PictureDetailedRasterPlan,
  type PictureDetailedRasterPlanOptions,
} from "../../shared/images/picture-detailed-compositor";
import type { PicturePaintResources } from "../../shared/images/picture-detailed-render";
import {
  expandPictureEffectBounds,
  getPictureReflectionBounds,
  getPictureShadowBounds,
  integerPictureEffectBounds,
  type PictureEffectBounds,
} from "../../shared/images/picture-effect-geometry";
import { createPictureProjectiveGeometry } from "../../shared/images/picture-projective-geometry";
import { projectPictureShapePoint } from "../../shared/images/picture-shape-extrusion";
import { SHAPE_GLYPH_CONTOUR_LIMITS } from "./shape-glyph-mask";
import { getDrawingShapeTextNativeWarpSource } from "./shape-text-runtime";
import { prepareShapeTextWarpPlan } from "./shape-text-warp-plan";
import { getShapeTextWarpNativeSource } from "./shape-text-warp-source";
import {
  intersectShapeTextRunSpans,
  isVisibleShapeTextLine,
  prepareShapeTextPaintSource,
  rectToBounds,
  SHAPE_TEXT_PAINT_LIMITS,
  shapeTextDecorationRect,
  ShapeTextPaintPreflightError,
  transformedShapeTextDecoration,
  unionEffectBounds,
  type PreparedShapeTextPaintSource,
  type ShapeTextEffectSpan,
  type ShapeTextPaintOptions,
  type ShapeTextPaintPlan,
} from "./shape-text-paint-source";

function conservativeGlyphProjection(
  _drawing: SheetGraphicDrawing,
  style: ShapeDetailedStyle,
  _theme: WorkbookTheme,
) {
  return {
    projectedBounds: (
      density: number,
      front: PictureEffectBounds,
      frame: { width: number; height: number },
    ) => {
      // Rounded native-alpha cells can reach the front raster edge. Project its
      // entire envelope at BOTH depth planes, also when glyph overflow lies
      // beyond the durable frame. Geometry is only used for numeric preflight.
      // Analytic vertices only. Shared extrusion pixel/work preflight must run
      // AFTER adaptive density settles, not reject an oversized first trial.
      const format = style.format3d?.kind === "value" ? style.format3d.value : undefined,
        rotation = style.rotation3d?.kind === "value" ? style.rotation3d.value : undefined,
        geometry = createPictureProjectiveGeometry({
          widthPx: frame.width,
          heightPx: frame.height,
          depthPx: (((format?.depthPt ?? 0) * 4) / 3) * density,
          rotation: rotation
            ? {
                ...rotation,
                distanceFromGroundPx: ((rotation.distanceFromGroundPt * 4) / 3) * density,
              }
            : { projection: "parallel", xDeg: 0, yDeg: 0, zDeg: 0, distanceFromGroundPx: 0 },
        });
      const corners = [
          { x: front.left, y: front.top },
          { x: front.right, y: front.top },
          { x: front.right, y: front.bottom },
          { x: front.left, y: front.bottom },
        ],
        points = corners.flatMap((point) => [
          projectPictureShapePoint(geometry, point),
          projectPictureShapePoint(geometry, point, -geometry.depthPx),
        ]),
        width = Math.max(
          (((format?.contourPt ?? 0) * 4) / 3) * density,
          format?.material === "wire-frame" ? density : 0,
        ),
        margin = width / 2 + 1;
      return {
        left: Math.floor(Math.min(...points.map((point) => point.x)) - margin),
        top: Math.floor(Math.min(...points.map((point) => point.y)) - margin),
        right: Math.ceil(Math.max(...points.map((point) => point.x)) + margin),
        bottom: Math.ceil(Math.max(...points.map((point) => point.y)) + margin),
      };
    },
    projectSurface: () => {
      throw new TypeError("A conservative glyph envelope must never render pixels.");
    },
  };
}

/** Settle all character-effect envelopes at ONE shared density before any native
 * allocation. Whole-front bounds are conservative subset support and preserve
 * frame-relative shadow anchors and one common reflection baseline. */
function planCharacterEffectsRaster(
  options: PictureDetailedRasterPlanOptions,
  spans: readonly ShapeTextEffectSpan[],
): PictureDetailedRasterPlan {
  let density = options.pixelDensity;
  for (const { style } of spans) {
    const shadow = style.shadow?.kind === "value" ? style.shadow.value : undefined,
      reflection = style.reflection?.kind === "value" ? style.reflection.value : undefined,
      glow = style.glow?.kind === "value" ? style.glow.value : undefined;
    const radius =
      (Math.max(
        shadow && shadow.opacity > 0 ? shadow.blurPt : 0,
        reflection && reflection.opacity > 0 && reflection.size > 0 ? reflection.blurPt : 0,
        glow && glow.opacity > 0 ? glow.sizePt : 0,
      ) *
        4) /
      3;
    const distance =
      (Math.max(
        shadow && shadow.opacity > 0 ? shadow.distancePt : 0,
        reflection && reflection.opacity > 0 && reflection.size > 0 ? reflection.distancePt : 0,
      ) *
        4) /
      3;
    density = Math.min(
      density,
      radius > 0 ? 256 / radius : Infinity,
      distance > 0 ? 4096 / distance : Infinity,
    );
  }
  for (let attempt = 0; attempt < 32; attempt++) {
    const base = planDetailedPictureRaster({ ...options, pixelDensity: density, style: {} });
    density = base.actualDensity;
    const body = base.bodyBoundsRaster,
      local = { left: 0, top: 0, right: base.bodyWidthRaster, bottom: base.bodyHeightRaster };
    let output = body,
      maxPixels = base.frontWidthRaster * base.frontHeightRaster,
      maxSide = Math.max(base.frontWidthRaster, base.frontHeightRaster);
    const add = (extent: PictureEffectBounds | null) => {
      if (!extent) return;
      const rounded = integerPictureEffectBounds(extent);
      maxPixels = Math.max(
        maxPixels,
        (rounded.right - rounded.left) * (rounded.bottom - rounded.top),
      );
      maxSide = Math.max(maxSide, rounded.right - rounded.left, rounded.bottom - rounded.top);
      output = unionEffectBounds(output, {
        left: rounded.left + body.left,
        top: rounded.top + body.top,
        right: rounded.right + body.left,
        bottom: rounded.bottom + body.top,
      });
    };
    for (const { style } of spans) {
      const shadow = style.shadow?.kind === "value" ? style.shadow.value : undefined,
        reflection = style.reflection?.kind === "value" ? style.reflection.value : undefined,
        glow = style.glow?.kind === "value" ? style.glow.value : undefined;
      if (shadow && shadow.opacity > 0) {
        const geometry = getDetailedPictureShadowGeometry(
          shadow,
          density,
          options.widthPx * density,
          options.heightPx * density,
          body,
        );
        add(getPictureShadowBounds(local, geometry));
        if (shadow.kind === "inner") {
          const scratch = expandPictureEffectBounds(local, Math.ceil(geometry.blurRadiusPx));
          maxPixels = Math.max(
            maxPixels,
            (scratch.right - scratch.left) * (scratch.bottom - scratch.top),
          );
          maxSide = Math.max(maxSide, scratch.right - scratch.left, scratch.bottom - scratch.top);
        }
      }
      if (glow && glow.opacity > 0 && glow.sizePt > 0)
        add(expandPictureEffectBounds(local, Math.ceil(((glow.sizePt * 4) / 3) * density)));
      if (reflection && reflection.opacity > 0 && reflection.size > 0)
        add(
          getPictureReflectionBounds(
            local,
            reflection.size,
            ((reflection.distancePt * 4) / 3) * density,
            ((reflection.blurPt * 4) / 3) * density,
          ),
        );
    }
    output = integerPictureEffectBounds(output);
    const widthRaster = output.right - output.left,
      heightRaster = output.bottom - output.top;
    maxPixels = Math.max(maxPixels, widthRaster * heightRaster);
    maxSide = Math.max(maxSide, widthRaster, heightRaster);
    // Category buffers, detached readback, masks and one reused effect operation.
    const estimatedPeakBytes = maxPixels * 64 + 4096,
      ratio = Math.min(
        1,
        SHAPE_TEXT_PAINT_LIMITS.side / maxSide,
        Math.sqrt(SHAPE_TEXT_PAINT_LIMITS.pixels / maxPixels),
        Math.sqrt(
          Math.max(0, (options.limits?.memoryBytes ?? SHAPE_TEXT_PAINT_LIMITS.memoryBytes) - 4096) /
            (maxPixels * 64),
        ),
      );
    if (ratio < 1) {
      density *= ratio * 0.99;
      continue;
    }
    return {
      ...base,
      style: options.style,
      outputBoundsRaster: output,
      widthRaster,
      heightRaster,
      logicalBounds: {
        left: output.left / density,
        top: output.top / density,
        right: output.right / density,
        bottom: output.bottom / density,
      },
      estimatedPeakBytes,
    };
  }
  throw new ShapeTextPaintPreflightError(
    "Per-character effects cannot settle their bounded union raster density.",
  );
}

function collectAndValidateAssetIds(
  source: PreparedShapeTextPaintSource,
  resources: PicturePaintResources | undefined,
): { assetIds: string[]; missingAssetIds: string[] } {
  const assetIds = [
      ...new Set([
        ...source.fillSpans.flatMap((span) =>
          getShapeStyleAssetIds(span.fill ? { fill: { kind: "value", value: span.fill } } : {}),
        ),
        ...source.lineSpans.flatMap((span) =>
          getShapeStyleAssetIds(
            isVisibleShapeTextLine(span.line) ? { line: { kind: "value", value: span.line } } : {},
          ),
        ),
      ]),
    ],
    missingAssetIds: string[] = [];
  for (const id of assetIds) {
    const size = resources?.getAssetSize?.(id);
    if (!size) missingAssetIds.push(id);
    else if (
      !Number.isSafeInteger(size.width) ||
      !Number.isSafeInteger(size.height) ||
      size.width <= 0 ||
      size.height <= 0 ||
      size.width > 10_000_000 ||
      size.height > 10_000_000
    )
      throw new ShapeTextPaintPreflightError("Glyph paint asset metadata is invalid.");
  }
  return { assetIds, missingAssetIds };
}

function attachWarpPlan(
  options: ShapeTextPaintOptions,
  source: PreparedShapeTextPaintSource,
  contourBytes: number,
  priorAllocatedWarpBytes: number,
): void {
  const warp = options.drawing.shapeText?.warp;
  if (!warp) return;
  const native = getDrawingShapeTextNativeWarpSource(options.drawing, options.layout);
  const normalization = getShapeTextWarpNativeSource(options.layout);
  const nativeBounds =
    normalization.kind === "native-text"
      ? unionEffectBounds(source.sourceBounds, {
          left: normalization.left,
          top: normalization.top,
          right: normalization.left + normalization.width,
          bottom: normalization.top + normalization.height,
        })
      : source.sourceBounds;
  const sourceWidth = nativeBounds.right - nativeBounds.left,
    sourceHeight = nativeBounds.bottom - nativeBounds.top;
  // Source Canvas limits apply before allocation. Four texels cover both
  // independent floor/ceil edges and the sampler's transparent support.
  const fitsNativeSource = (density: number) =>
    sourceWidth * density + 4 <= SHAPE_TEXT_PAINT_LIMITS.side &&
    sourceHeight * density + 4 <= SHAPE_TEXT_PAINT_LIMITS.side &&
    (sourceWidth * density + 4) * (sourceHeight * density + 4) <= SHAPE_TEXT_PAINT_LIMITS.pixels;
  let sourceDensity = options.density;
  if (!fitsNativeSource(sourceDensity)) {
    let low = 0,
      high = sourceDensity;
    for (let index = 0; index < 48; index++) {
      const middle = (low + high) / 2;
      if (fitsNativeSource(middle)) low = middle;
      else high = middle;
    }
    sourceDensity = low;
  }
  if (!(sourceDensity > 0))
    throw new ShapeTextPaintPreflightError("WordArt native source cannot fit its Canvas budget.");
  source.warpPlan = prepareShapeTextWarpPlan({
    warp,
    textRect: native.textRect,
    layout: options.layout,
    rasterDensity: sourceDensity,
    sourceText: native.text,
    measurer: native.measurer,
    font: native.font,
    normalLineMetrics: native.normalLineMetrics,
    resolveNormalLineMetrics: native.resolveNormalLineMetrics,
    horizontalFlip: options.drawing.shapeFlipX === true,
    verticalFlip: options.drawing.shapeFlipY === true,
    reflectionRect: { x: 0, y: 0, width: options.drawing.width, height: options.drawing.height },
    decorations: source.runs.flatMap((run, sourceRunIndex) =>
      (["underline", "strike"] as const).flatMap((kind) => {
        if (!(run[kind] ?? source[kind])) return [];
        const rect = transformedShapeTextDecoration(run, shapeTextDecorationRect(run, kind));
        return [
          {
            sourceRunIndex,
            bounds: {
              x: rect.left,
              y: rect.top,
              width: rect.right - rect.left,
              height: rect.bottom - rect.top,
            },
          },
        ];
      }),
    ),
    budget: {
      reservedBytes: source.sourceNumericBytes + contourBytes + priorAllocatedWarpBytes,
      maxBytes: SHAPE_TEXT_PAINT_LIMITS.memoryBytes,
      maxWork: SHAPE_TEXT_PAINT_LIMITS.rasterWork,
      maxSourceSide: SHAPE_TEXT_PAINT_LIMITS.side,
      maxSourcePixels: SHAPE_TEXT_PAINT_LIMITS.pixels,
    },
  });
  const destination = source.warpPlan.destinationBounds;
  if (source.clipRect)
    source.clipRect = Object.freeze({
      ...source.clipRect,
      x: options.drawing.shapeFlipX
        ? options.drawing.width - source.clipRect.x - source.clipRect.width
        : source.clipRect.x,
      y: options.drawing.shapeFlipY
        ? options.drawing.height - source.clipRect.y - source.clipRect.height
        : source.clipRect.y,
    });
  source.sourceBounds = destination
    ? rectToBounds(destination)
    : { left: 0, top: 0, right: 1, bottom: 1 };
  // Outline widths are applied to the finished glyph contour, rather than
  // being stretched by a text envelope. Reserve their real destination units.
  const padding = Math.max(
    0,
    ...source.lineSpans.map(({ line }) =>
      isVisibleShapeTextLine(line)
        ? ((line.widthPt * 4) / 3 / 2) *
          Math.max(line.miterLimit, line.cap === "square" ? Math.SQRT2 : 1)
        : 0,
    ),
  );
  source.sourceBounds = {
    left: source.sourceBounds.left - padding,
    top: source.sourceBounds.top - padding,
    right: source.sourceBounds.right + padding,
    bottom: source.sourceBounds.bottom + padding,
  };
  source.sourceNumericBytes += source.warpPlan.proof.retainedNumericBytes;
}

function assertAttributedWorkBudgets(
  source: PreparedShapeTextPaintSource,
  raster: PictureDetailedRasterPlan,
): void {
  if (source.attributedFill || source.attributedLine) {
    // Bound every span clear/read/sample/mask/compose and contour scan. Scratch
    // surfaces are reused, so appearance diversity increases work, not live pixels.
    const scans =
      4 +
      (source.attributedFill ? source.fillSpans.length * 8 : 0) +
      source.lineSpans.filter((span) => isVisibleShapeTextLine(span.line)).length * 12;
    if (
      raster.frontWidthRaster * raster.frontHeightRaster * scans >
      SHAPE_TEXT_PAINT_LIMITS.rasterWork
    )
      throw new ShapeTextPaintPreflightError(
        "Attributed glyph fill/outline exceeds its bounded raster-span work budget.",
      );
  }
  if (source.attributedEffects) {
    let maskPasses =
        1 +
        (source.attributedFill ? source.fillSpans.length : 0) +
        source.lineSpans.filter((span) => isVisibleShapeTextLine(span.line)).length,
      scans =
        8 +
        (source.attributedFill ? source.fillSpans.length * 8 : 0) +
        source.lineSpans.filter((span) => isVisibleShapeTextLine(span.line)).length * 16;
    for (const span of source.effectSpans) {
      const fills = intersectShapeTextRunSpans(source.fillSpans, span.start, span.end).filter(
        (fill) => fill.color !== "transparent" && (fill.color !== undefined || fill.fill),
      );
      const lines = intersectShapeTextRunSpans(source.lineSpans, span.start, span.end).filter(
        (line) => isVisibleShapeTextLine(line.line),
      );
      maskPasses += 1 + fills.length + lines.length;
      // Native clear/read/fill/outline plus own alpha, inner wash and final front.
      scans += 12 + fills.length * 8 + lines.length * 16;
      if (span.style.shadow?.kind === "value" && span.style.shadow.value.opacity > 0) scans += 20;
      if (span.style.glow?.kind === "value" && span.style.glow.value.opacity > 0) scans += 20;
      if (span.style.reflection?.kind === "value" && span.style.reflection.value.opacity > 0)
        scans += 24;
    }
    const frontPixels = raster.frontWidthRaster * raster.frontHeightRaster,
      outputPixels = raster.widthRaster * raster.heightRaster,
      nativeWork = source.warpPlan
        ? source.warpPlan.proof.preparationWork +
          source.warpPlan.proof.rasterWork * maskPasses +
          source.warpPlan.proof.sourceRasterBytes * (maskPasses - 1)
        : source.runs.reduce((sum, run) => sum + run.text.length * 64, 0) * maskPasses;
    if (
      frontPixels * scans + outputPixels * (8 + source.effectSpans.length * 64) + nativeWork >
      SHAPE_TEXT_PAINT_LIMITS.rasterWork
    )
      throw new ShapeTextPaintPreflightError(
        "Per-character shadow, reflection and glow exceed the aggregate native/effect raster work budget.",
      );
  }
}

function assertWarpMaskWorkBudget(
  source: PreparedShapeTextPaintSource,
  raster: PictureDetailedRasterPlan,
): void {
  if (!source.warpPlan) return;
  const maskPasses =
    1 +
    (source.attributedFill ? source.fillSpans.length : 0) +
    (source.attributedLine
      ? source.lineSpans.filter((span) => isVisibleShapeTextLine(span.line)).length
      : 0);
  const work =
    source.warpPlan.proof.preparationWork +
    source.warpPlan.proof.rasterWork * maskPasses +
    source.warpPlan.proof.sourceRasterBytes * (maskPasses - 1) +
    raster.frontWidthRaster * raster.frontHeightRaster * (4 + maskPasses * 8);
  if (work > SHAPE_TEXT_PAINT_LIMITS.rasterWork)
    throw new ShapeTextPaintPreflightError(
      "WordArt native masks exceed the aggregate raster-span work budget.",
    );
}

/** Pure preflight: no Canvas, font lookup, image decoding or paint callbacks. */
export function planShapeTextPaint(options: ShapeTextPaintOptions): ShapeTextPaintPlan {
  return planShapeTextPaintAtWarpDensity(options, 0, 0);
}

function planShapeTextPaintAtWarpDensity(
  options: ShapeTextPaintOptions,
  attempt: number,
  priorAllocatedWarpBytes: number,
): ShapeTextPaintPlan {
  if (!Number.isFinite(options.density) || options.density <= 0 || options.density > 64)
    throw new ShapeTextPaintPreflightError("Glyph pixel density must be finite within (0,64].");
  const source = prepareShapeTextPaintSource(options),
    { assetIds, missingAssetIds } = collectAndValidateAssetIds(source, options.resources);
  if (options.drawing.shapeText?.warp)
    source.contourRequired ||= source.lineSpans.some((span) => isVisibleShapeTextLine(span.line));
  const contourBytes =
    source.contourRequired || source.requiresGlyphProjection || options.captureSilhouette
      ? SHAPE_GLYPH_CONTOUR_LIMITS.scratchBytes
      : 0;
  attachWarpPlan(options, source, contourBytes, priorAllocatedWarpBytes);
  // Compositor reserves 64 bytes/pixel. Glyph masks, two paint surfaces, own source
  // Canvas/readback and cache detach additionally reserve 32 bytes/front pixel.
  const memoryBytes = Math.floor(
    (SHAPE_TEXT_PAINT_LIMITS.memoryBytes -
      contourBytes -
      source.sourceNumericBytes -
      priorAllocatedWarpBytes -
      (source.warpPlan?.proof.estimatedPeakBytes ?? 0)) /
      (source.attributedEffects ? 2 : 1.5),
  );
  if (memoryBytes < 8192)
    throw new ShapeTextPaintPreflightError(
      "Glyph ordered numeric source exceeds its aggregate memory budget.",
    );
  const format =
      source.effectiveStyle.format3d?.kind === "value"
        ? source.effectiveStyle.format3d.value
        : undefined,
    rotation =
      source.effectiveStyle.rotation3d?.kind === "value"
        ? source.effectiveStyle.rotation3d.value
        : undefined;
  // Keep the first projective trial finite for far-overflow ink. This only
  // lowers density; shared adaptive preflight still owns final pixel/memory limits.
  const initialDensity = source.requiresGlyphProjection
    ? Math.min(
        options.density,
        source.warpPlan?.rasterDensity ?? options.density,
        4096 /
          Math.max(
            1,
            options.drawing.width,
            options.drawing.height,
            ...Object.values(source.sourceBounds).map(Math.abs),
            ((format?.depthPt ?? 0) * 4) / 3,
            ((rotation?.distanceFromGroundPt ?? 0) * 4) / 3,
          ),
      )
    : Math.min(options.density, source.warpPlan?.rasterDensity ?? options.density);
  const rasterOptions = {
    widthPx: options.drawing.width,
    heightPx: options.drawing.height,
    pixelDensity: initialDensity,
    style: source.effectStyle,
    outerAngleDeg: options.angleDeg ?? options.drawing.rotation,
    sourceBounds: source.sourceBounds,
    // PURE conservative envelope only. This projector is never invoked; actual
    // pixels use the composed glyph-alpha contour geometry below instead.
    ...(source.requiresGlyphProjection
      ? conservativeGlyphProjection(
          options.drawing,
          source.effectStyle,
          options.resources?.theme ?? DEFAULT_WORKBOOK_THEME,
        )
      : {}),
    limits: { memoryBytes },
  };
  const planRaster = (planOptions: PictureDetailedRasterPlanOptions) =>
    source.attributedEffects
      ? planCharacterEffectsRaster(planOptions, source.effectSpans)
      : planDetailedPictureRaster(planOptions);
  let raster = planRaster(rasterOptions);
  if (source.warpPlan && raster.actualDensity < source.warpPlan.rasterDensity * (1 - 1e-9)) {
    if (attempt >= 3)
      throw new ShapeTextPaintPreflightError(
        "WordArt cannot settle its bounded native raster density.",
      );
    return planShapeTextPaintAtWarpDensity(
      { ...options, density: raster.actualDensity },
      attempt + 1,
      priorAllocatedWarpBytes + source.warpPlan.proof.preparationAllocatedNumericBytes,
    );
  }
  if (source.contourRequired) {
    // Quantized alpha cells add at most sqrt(2) raster pixels beyond the
    // mathematical ink contour. Reserve two pixels after adaptive sampling;
    // four at the first density leaves room for the second bounded preflight.
    const padding = 4 / raster.actualDensity,
      base = source.sourceBounds;
    source.sourceBounds = {
      left: base.left - padding,
      top: base.top - padding,
      right: base.right + padding,
      bottom: base.bottom + padding,
    };
    raster = planRaster({ ...rasterOptions, sourceBounds: source.sourceBounds });
    if (padding * raster.actualDensity < 2)
      throw new ShapeTextPaintPreflightError(
        "Glyph contour reconstruction cannot fit its conservative bounds budget.",
      );
  }
  if (source.warpPlan && raster.actualDensity < source.warpPlan.rasterDensity * (1 - 1e-9)) {
    if (attempt >= 3)
      throw new ShapeTextPaintPreflightError(
        "WordArt cannot settle its bounded contour raster density.",
      );
    return planShapeTextPaintAtWarpDensity(
      { ...options, density: raster.actualDensity },
      attempt + 1,
      priorAllocatedWarpBytes + source.warpPlan.proof.preparationAllocatedNumericBytes,
    );
  }
  assertAttributedWorkBudgets(source, raster);
  const sourceScratchBytes =
    raster.frontWidthRaster * raster.frontHeightRaster * (source.attributedEffects ? 64 : 32) +
    contourBytes +
    source.sourceNumericBytes +
    priorAllocatedWarpBytes +
    (source.warpPlan?.proof.estimatedPeakBytes ?? 0);
  const estimatedPeakBytes = raster.estimatedPeakBytes + sourceScratchBytes;
  if (estimatedPeakBytes > SHAPE_TEXT_PAINT_LIMITS.memoryBytes)
    throw new ShapeTextPaintPreflightError(
      "Glyph paint exceeds its aggregate 64MiB presentation budget.",
    );
  assertWarpMaskWorkBudget(source, raster);
  const result = {
    ...raster,
    ...source,
    sourceScratchBytes,
    rasterMemoryBytes: memoryBytes,
    estimatedPeakBytes,
    assetIds: Object.freeze([...assetIds]),
  };
  return missingAssetIds.length
    ? { ...result, kind: "unavailable", reason: "asset-unavailable", missingAssetIds }
    : result;
}
