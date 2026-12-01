export interface SmartGuideRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapGuideCandidate {
  id: string;
  rect: SmartGuideRect;
}

export interface SmartGuideLine {
  orientation: "vertical" | "horizontal";
  position: number;
  start: number;
  end: number;
  kind: "object" | "grid";
}

export interface SmartGuideResult {
  dx: number;
  dy: number;
  guides: readonly SmartGuideLine[];
}

export interface SmartGuideOptions {
  /** Candidate vertical gridline X positions in layout coordinates. */
  gridX?: readonly number[];
  /** Candidate horizontal gridline Y positions in layout coordinates. */
  gridY?: readonly number[];
  /** Snap tolerance in px (defaults to 5px). */
  threshold?: number;
  /** Disable snapping (e.g. when holding Alt during drag). */
  disabled?: boolean;
}

type AxisAnchor = {
  value: number;
  minCross: number;
  maxCross: number;
  kind: "object" | "grid";
};

function axisEdges(value: number, span: number): readonly [number, number, number] {
  return [value, value + span / 2, value + span];
}

function resolveAxisSnap(
  movingValues: readonly [number, number, number],
  movingCrossMin: number,
  movingCrossMax: number,
  anchors: readonly AxisAnchor[],
  threshold: number,
  orientation: "vertical" | "horizontal",
): { delta: number; guides: SmartGuideLine[] } {
  let bestAbs = threshold + Number.EPSILON;
  let bestDelta = 0;
  let matched = false;

  for (const moving of movingValues) {
    for (const anchor of anchors) {
      const diff = anchor.value - moving;
      const absDiff = Math.abs(diff);
      if (absDiff < bestAbs) {
        bestAbs = absDiff;
        bestDelta = diff;
        matched = true;
      }
    }
  }

  if (!matched) {
    return { delta: 0, guides: [] };
  }

  const guides: SmartGuideLine[] = [];
  const seen = new Set<string>();
  const snappedValues = movingValues.map((value) => value + bestDelta);
  for (const snapped of snappedValues) {
    for (const anchor of anchors) {
      if (Math.abs(anchor.value - snapped) > 0.5) continue;
      const start = Math.min(movingCrossMin, anchor.minCross);
      const end = Math.max(movingCrossMax, anchor.maxCross);
      const key = `${anchor.kind}:${Math.round(anchor.value * 2)}:${Math.round(start)}:${Math.round(end)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      guides.push({
        orientation,
        position: anchor.value,
        start,
        end,
        kind: anchor.kind,
      });
    }
  }

  return { delta: bestDelta, guides };
}

/**
 * Compute alignment snap offsets and visible guide segments for a moving floating object
 * relative to sibling objects (edges + centers) and optional worksheet gridlines.
 */
export function computeSmartGuides(
  movingRect: SmartGuideRect,
  siblings: readonly SnapGuideCandidate[],
  options: SmartGuideOptions = {},
): SmartGuideResult {
  if (options.disabled) {
    return { dx: 0, dy: 0, guides: [] };
  }
  const threshold = options.threshold ?? 5;
  if (threshold <= 0) {
    return { dx: 0, dy: 0, guides: [] };
  }

  const xAnchors: AxisAnchor[] = [];
  const yAnchors: AxisAnchor[] = [];

  for (const sibling of siblings) {
    const { x, y, width, height } = sibling.rect;
    for (const value of axisEdges(x, width)) {
      xAnchors.push({ value, minCross: y, maxCross: y + height, kind: "object" });
    }
    for (const value of axisEdges(y, height)) {
      yAnchors.push({ value, minCross: x, maxCross: x + width, kind: "object" });
    }
  }

  if (options.gridX?.length) {
    const minY = movingRect.y - 24;
    const maxY = movingRect.y + movingRect.height + 24;
    for (const value of options.gridX) {
      xAnchors.push({ value, minCross: minY, maxCross: maxY, kind: "grid" });
    }
  }
  if (options.gridY?.length) {
    const minX = movingRect.x - 24;
    const maxX = movingRect.x + movingRect.width + 24;
    for (const value of options.gridY) {
      yAnchors.push({ value, minCross: minX, maxCross: maxX, kind: "grid" });
    }
  }

  const xSnap = resolveAxisSnap(
    axisEdges(movingRect.x, movingRect.width),
    movingRect.y,
    movingRect.y + movingRect.height,
    xAnchors,
    threshold,
    "vertical",
  );
  const ySnap = resolveAxisSnap(
    axisEdges(movingRect.y, movingRect.height),
    movingRect.x,
    movingRect.x + movingRect.width,
    yAnchors,
    threshold,
    "horizontal",
  );

  return {
    dx: xSnap.delta,
    dy: ySnap.delta,
    guides: [...xSnap.guides, ...ySnap.guides],
  };
}
