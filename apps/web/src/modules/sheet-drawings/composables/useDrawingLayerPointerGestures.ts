import {
  computed,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import { pictureFrameLocalToWorld } from "@sheetcraft/core/picture-frame";
import {
  isShapeGroupDrawing,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { isShapeGroupEligibleRoot } from "@sheetcraft/core/shape-group-planning";
import { getShapeObjectProperties } from "@sheetcraft/core/shape-object-properties";
import {
  hasShapeObjectFrame,
  type SheetDrawing as SourceSheetDrawing,
  type SheetGraphicDrawing,
  type SheetLegacyDrawing as SheetDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type { Sheet } from "@sheetcraft/core/workbook";
import {
  getFloatingImageSheetRect,
  moveFloatingImageBy,
  resizeFloatingImageBy,
  type FloatingImageResizeDirection,
} from "@sheetcraft/sheet-engine/floating-image-layout";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import { getPicturePaneTranslation } from "@sheetcraft/sheet-engine/picture-frame-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import {
  startPointerSession,
  type PointerSession,
} from "../../../shared/sheet-input/pointer-session";
import {
  computeSmartGuides,
  type SmartGuideLine,
  type SnapGuideCandidate,
} from "../../../shared/sheet-objects/smart-guides";
import {
  listFreeShapePoints,
  moveFreeShapePoint,
  type FreeShapePointDescriptor,
  type ShapePointEditOptions,
} from "../free-shape-point-layout";
import {
  resolveShapeForestForRender,
  type ResolvedShapeForestForRender,
} from "../resolved-shape-render-source";
import type { ShapeConnectorSiteCandidate } from "../shape-connector-site-picking";
import {
  detailedShapeContainsWorldPoint,
  type ShapeDetailedPresentation,
} from "../shape-detailed-presentation";
import { getShapeLineLocalEndpoints, moveStandardShapeEndpoint } from "../shape-endpoint-layout";
import {
  moveStandardShapeAdjustment,
  standardShapeFlipPoint,
  standardShapeWorldToLocal,
} from "../shape-geometry";
import type { ShapeGroupFrameFragment } from "../shape-group-fragments";
import { hitShapeGroupPaint, type ShapeGroupPaintResult } from "../shape-group-paint";
import { shapeDrawingContainsWorldPoint } from "../shape-line-paint";
import { projectShapePointToViewport, shapePagePointFromViewport } from "../shape-page-layout";
import { moveDrawingShapeTextWarpAdjustment } from "../shape-text-warp-adjustment";
import { shapeViewAtRect } from "../shape-view-layout";
import { resizeStandardShapeBy, standardShapeResizeRect } from "../standard-shape-layout";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
} from "../equation/useEquationEditSession";
import type { ShapeTextEditSnapshot } from "../useShapeTextEditSession";
import { useDrawingConnectorGestures } from "./useDrawingConnectorGestures";
import type {
  DrawingFragment,
  DrawingProjection,
  GroupPaintEntry,
} from "./useDrawingLayerRenderPass";

export type DrawingLayerPointerGesturesOptions = {
  getDrawings: () => readonly SourceSheetDrawing[];
  getSheet: () => Sheet | undefined;
  getRevision: () => number | undefined;
  getLayout: () => SheetViewportLayout;
  getPageProjection: () => PageLayoutProjection | undefined;
  getScale: () => number;
  getApplyUpdate: () =>
    | ((drawing: SourceSheetDrawing, expected: SourceSheetDrawing) => boolean)
    | undefined;
  getApplyCollection: () =>
    | ((
        drawings: readonly SourceSheetDrawing[],
        expected: readonly SourceSheetDrawing[],
        metrics?: PictureSheetMetrics,
        guard?: () => boolean,
      ) => boolean)
    | undefined;
  isReadOnly: () => boolean;
  getEquationEditSnapshot: () => EquationEditSnapshot | undefined;
  getEquationEditCallbacks: () => EquationEditCallbacks | undefined;
  getTextEditSnapshot: () => ShapeTextEditSnapshot | null | undefined;
  ownsSelectedShapeFieldTarget?: (target: EventTarget | null) => boolean;
  ownsTextEditEventTarget: (target: EventTarget | null) => boolean;
  metrics: ComputedRef<PictureSheetMetrics | undefined>;
  renderPass: ComputedRef<ResolvedShapeForestForRender | undefined>;
  renderUnavailable: ComputedRef<boolean>;
  legacyDrawings: ComputedRef<readonly SheetDrawing[]>;
  visibleNodeIds: ComputedRef<ReadonlySet<string>>;
  fragments: ComputedRef<readonly DrawingFragment[]>;
  selectionKey: ComputedRef<string>;
  selectionDisabled: ComputedRef<boolean>;
  selectedRoots: Ref<string[]>;
  selectedOwnedId: Ref<string | null>;
  selectionFailure: Ref<boolean>;
  connectorFailure: Ref<boolean>;
  selectionEpoch: Ref<number>;
  rootsPreview: Ref<readonly SourceSheetDrawing[] | undefined>;
  preview: Ref<SheetDrawing | undefined>;
  pointEditingId: Ref<string | null>;
  activeVertex: Ref<number>;
  pointRejected: Ref<boolean>;
  layerElement: Ref<HTMLElement | undefined>;
  detailedPresentations: Map<string, ShapeDetailedPresentation>;
  groupPresentations: Map<string, Extract<ShapeGroupPaintResult, { kind: "ready" }>>;
  candidateForView: (next: SheetDrawing, resolved: DrawingProjection) => SourceSheetDrawing;
  resolvedOwner: (drawing: SheetDrawing) => DrawingProjection | undefined;
  projectionById: (drawing: SheetDrawing) => DrawingProjection | undefined;
  sourceOwner: (drawing: SheetDrawing) => SourceSheetDrawing | undefined;
  isStandard: (drawing: SheetDrawing) => drawing is SheetGraphicDrawing;
  hasContinuousView: (drawing: SheetDrawing) => boolean;
  drawingGeometry: (
    drawing: SheetGraphicDrawing,
  ) => ReturnType<typeof import("../shape-geometry").getDrawingShapeGeometry>;
  pointEditOptions: (drawing: SheetDrawing) => ShapePointEditOptions | undefined;
  canChange: (drawing: SheetDrawing) => boolean;
  viewLayout: (drawing: SheetDrawing) => SheetViewportLayout;
  passIsCurrent: (pass: ResolvedShapeForestForRender | undefined) => boolean;
  groupProjection: (
    root: ShapeGroupDrawing,
    metrics: PictureSheetMetrics,
  ) => { owners: readonly { sourceNode: { id: string } }[] };
  groupPaintEntry: (drawing: SheetDrawing) => GroupPaintEntry | undefined;
  setRootsPreview: (next: readonly SourceSheetDrawing[] | undefined) => void;
  setViewPreview: (next: SheetDrawing | undefined) => void;
  selectRoots: (ids: string[], owned?: string | null, explicit?: boolean) => void;
  chooseDrawing: (
    drawing: SheetDrawing,
    event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean },
  ) => boolean;
  finishCanvasText: () => boolean;
  beginCanvasText: (drawing: SheetDrawing, selection: "all" | "end") => boolean;
  formatConnector: (drawing: SheetDrawing) => boolean;
  formatGroup: (root: ShapeGroupDrawing, path: ShapeGroupPath) => void;
  startRootGesture: (
    id: string,
    fragment: DrawingFragment | ShapeGroupFrameFragment,
    event: PointerEvent,
    direction?: FloatingImageResizeDirection,
    mode?: "move" | "rotate",
    onClick?: () => void,
    ownedPath?: ShapeGroupPath,
  ) => void;
  startGroupFrame: (
    source: ShapeGroupDrawing,
    fragment: ShapeGroupFrameFragment,
    event: PointerEvent,
    direction?: FloatingImageResizeDirection,
    mode?: "move" | "rotate",
    path?: ShapeGroupPath,
  ) => void;
  shapeContext: (fragment: DrawingFragment, event: MouseEvent | KeyboardEvent) => void;
  groupClipboardContext: (root: ShapeGroupDrawing, path: ShapeGroupPath, event: MouseEvent) => void;
  onUpdate: (drawing: SourceSheetDrawing) => void;
  onEdit: (drawing: SourceSheetDrawing) => void;
  onEditOwned: (root: ShapeGroupDrawing, path: ShapeGroupPath) => void;
  onSelect: () => void;
  onBackgroundPointer: (event: PointerEvent) => void;
};

/**
 * Owns pointer/handle gesture sessions (move, resize, rotate, endpoint, adjustment,
 * free-shape points, connector gestures, smart guides), pixel hit-testing, and
 * outside dismissal for SheetDrawingLayer.
 */
export function useDrawingLayerPointerGestures(options: DrawingLayerPointerGesturesOptions) {
  const {
    metrics,
    renderPass,
    renderUnavailable,
    legacyDrawings,
    visibleNodeIds,
    fragments,
    selectionKey,
    selectionDisabled,
    selectedRoots,
    selectedOwnedId,
    selectionFailure,
    connectorFailure,
    selectionEpoch,
    rootsPreview,
    preview,
    pointEditingId,
    activeVertex,
    pointRejected,
    layerElement,
  } = options;

  const drawingGuides = shallowRef<readonly SmartGuideLine[]>([]);
  const connectorSites = shallowRef<readonly ShapeConnectorSiteCandidate[]>([]);
  let session: PointerSession | undefined;

  function setPointerSession(next: PointerSession | undefined): void {
    session = next;
  }

  function cancelPointerSession(): void {
    session?.cancel();
  }

  function viewportPoint(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const bounds = layerElement.value?.getBoundingClientRect();
    const scale = options.getScale();
    return {
      x: (event.clientX - (bounds?.left ?? 0)) / scale,
      y: (event.clientY - (bounds?.top ?? 0)) / scale,
    };
  }

  function moveView(drawing: SheetDrawing, delta: { x: number; y: number }) {
    const resolved = options.resolvedOwner(drawing);
    if (
      resolved &&
      (hasShapeObjectFrame(resolved.source) || !!resolved.groupLeaf) &&
      resolved.metrics &&
      resolved.rect
    )
      return shapeViewAtRect(
        drawing,
        { ...resolved.rect, x: resolved.rect.x + delta.x, y: resolved.rect.y + delta.y },
        resolved.metrics,
      );
    return moveFloatingImageBy(drawing, delta, options.viewLayout(drawing));
  }

  function resizeView(
    drawing: SheetDrawing,
    direction: FloatingImageResizeDirection,
    delta: { x: number; y: number },
    shift: boolean,
  ) {
    const resolved = options.resolvedOwner(drawing);
    if (
      resolved &&
      (hasShapeObjectFrame(resolved.source) || !!resolved.groupLeaf) &&
      resolved.metrics &&
      resolved.rect
    ) {
      const next = standardShapeResizeRect(
        resolved.rect,
        drawing.rotation,
        direction,
        delta,
        getShapeObjectProperties(
          resolved.groupLeaf?.sourceNode.shapeProperties ??
            (hasShapeObjectFrame(resolved.source) ? resolved.source.shapeProperties : undefined),
        ).lockAspectRatio || shift,
        1,
        true,
      );
      return next ? shapeViewAtRect(drawing, next, resolved.metrics) : undefined;
    }
    return options.isStandard(drawing)
      ? resizeStandardShapeBy(drawing, direction, delta, options.viewLayout(drawing), shift)
      : resizeFloatingImageBy(drawing, direction, delta, options.viewLayout(drawing), {
          minSize: 16,
          maxSize: 16384,
          preserveAspectRatio: direction.length === 2 && shift,
        });
  }

  const connectorSitePorts = computed(() => {
    const m = metrics.value;
    if (!m) return [];
    const layout = options.getLayout();
    const pageProjection = options.getPageProjection();
    return connectorSites.value.flatMap((site) => {
      if (!visibleNodeIds.value.has(site.targetId)) return [];
      if (pageProjection) {
        const projected = projectShapePointToViewport(site.position, layout, pageProjection, m);
        return projected
          ? [
              {
                site,
                point: projected.point,
                key: `${site.targetId}:${site.siteIndex}:${projected.pageKey}`,
              },
            ]
          : [];
      }
      return (Object.keys(layout.panes) as DrawingFragment["paneId"][]).flatMap((paneId) => {
        const translation = getPicturePaneTranslation(paneId, layout);
        const point = { x: site.position.x + translation.x, y: site.position.y + translation.y };
        const clip = layout.panes[paneId].clip;
        return point.x >= clip.x &&
          point.x < clip.x + clip.width &&
          point.y >= clip.y &&
          point.y < clip.y + clip.height
          ? [{ site, point, key: `${site.targetId}:${site.siteIndex}:${paneId}` }]
          : [];
      });
    });
  });

  const { connectorEditSource, commitConnectorPlan, startConnectorGesture } =
    useDrawingConnectorGestures({
      getDrawings: options.getDrawings,
      getSheet: options.getSheet,
      getRevision: options.getRevision,
      getLayout: options.getLayout,
      getPageProjection: options.getPageProjection,
      getScale: options.getScale,
      getApplyCollection: options.getApplyCollection,
      metrics,
      renderPass,
      legacyDrawings,
      visibleNodeIds,
      selectionKey,
      selectionDisabled,
      selectionFailure,
      connectorFailure,
      rootsPreview,
      connectorSites,
      layerElement,
      canChange: options.canChange,
      setRootsPreview: options.setRootsPreview,
      viewportPoint,
      setPointerSession,
      cancelPointerSession,
    });

  function commitUpdate(next: SheetDrawing, owner: SheetDrawing): boolean {
    if (options.projectionById(owner)?.renderLeaf?.connector) {
      connectorFailure.value = true;
      return false;
    }
    if (
      !options.canChange(owner) ||
      legacyDrawings.value.find((item) => item.id === owner.id) !== owner ||
      (options.isStandard(next) && !options.drawingGeometry(next))
    )
      return false;
    if (next === owner) {
      pointRejected.value = false;
      return true;
    }
    let accepted = false;
    try {
      const resolved = options.resolvedOwner(owner);
      const source = resolved?.source;
      if (!source) return false;
      const pass = renderPass.value;
      const drawings = options.getDrawings();
      pass?.assertCurrent(drawings, metrics.value!, options.getRevision() ?? 0);
      const candidate = options.candidateForView(next, resolved!);
      if (pass)
        resolveShapeForestForRender({
          drawings: drawings.map((root) => (root === source ? candidate : root)),
          metrics: pass.metrics,
          revision: pass.revision,
        });
      const applyUpdate = options.getApplyUpdate();
      if (applyUpdate) accepted = applyUpdate(candidate, source) === true;
      else {
        options.onUpdate(candidate);
        accepted = true;
      }
    } catch {
      accepted = false;
    }
    if (pointEditingId.value === owner.id) pointRejected.value = !accepted;
    return accepted;
  }

  function hits(fragment: DrawingFragment, event: MouseEvent): boolean {
    if (!options.passIsCurrent(fragment.renderPass)) return false;
    const composed = options.groupPaintEntry(fragment.drawing);
    if (composed) {
      const result = options.groupPresentations.get(composed.source.id);
      if (
        !result ||
        result.sourceRoot !== composed.displayed ||
        result.renderPass !== composed.renderPass ||
        !options.passIsCurrent(composed.renderPass)
      )
        return false;
      const displayedLeaf = composed.renderPass?.getLeaf(fragment.drawing.id);
      const rect =
        displayedLeaf?.connector?.status === "ready"
          ? displayedLeaf.connector.route.paintLayout.rect
          : (displayedLeaf?.carrierLeaf?.layout?.rect ??
            options.resolvedOwner(fragment.drawing)?.rect);
      const translation = {
        x: fragment.rect.x - (rect?.x ?? fragment.rect.x),
        y: fragment.rect.y - (rect?.y ?? fragment.rect.y),
      };
      const frame = {
        ...result.layout.rect,
        x: result.layout.rect.x + translation.x,
        y: result.layout.rect.y + translation.y,
      };
      const hit = hitShapeGroupPaint(
        result,
        standardShapeWorldToLocal(frame, composed.displayed.rotation, viewportPoint(event)),
      );
      return hit?.kind === "leaf" && hit.path.at(-1) === fragment.drawing.id;
    }
    if (!fragment.standard) return true;
    if (!options.isStandard(fragment.drawing)) return false;
    const shape = options.drawingGeometry(fragment.drawing);
    if (!shape) return event.target instanceof Element && !!event.target.closest('[role="status"]');
    if (
      options.hasContinuousView(fragment.drawing) &&
      !fragment.drawing.shapeText &&
      !fragment.drawing.shapeStyle &&
      event.target instanceof Element &&
      event.target.closest(".drawing-content__text")
    )
      return true;
    if (fragment.drawing.shapeStyle || fragment.drawing.shapeText) {
      if (
        event.target instanceof Element &&
        event.target.closest('[role="status"], [data-standard-shape-text]')
      )
        return true;
      const glyphOrDetailedHit = detailedShapeContainsWorldPoint(
        fragment.renderPass?.getLeaf(fragment.drawing.id)?.paintView ?? fragment.drawing,
        fragment.rect,
        viewportPoint(event),
        options.detailedPresentations.get(
          `${fragment.drawing.id}:${fragment.pageKey ?? fragment.paneId}`,
        ),
      );
      if (fragment.drawing.shapeStyle || glyphOrDetailedHit) return glyphOrDetailedHit;
      // A text model does not replace the unformatted body's real SVG geometry.
      // The independent glyph alpha adds hit coverage, including visible overflow.
    }
    return shapeDrawingContainsWorldPoint(
      fragment.drawing,
      shape,
      fragment.rect,
      viewportPoint(event),
      fragment.connectorRoute,
    );
  }

  function groupHit(entry: GroupPaintEntry, fragment: ShapeGroupFrameFragment, event: MouseEvent) {
    const result = options.groupPresentations.get(entry.source.id);
    if (
      !result ||
      result.sourceRoot !== entry.displayed ||
      result.metrics !== entry.metrics ||
      result.renderPass !== entry.renderPass ||
      !options.passIsCurrent(entry.renderPass)
    )
      return;
    return hitShapeGroupPaint(
      result,
      standardShapeWorldToLocal(fragment.rect, entry.displayed.rotation, viewportPoint(event)),
    );
  }

  function groupLeafFragment(
    entry: GroupPaintEntry,
    fragment: ShapeGroupFrameFragment,
    id: string,
  ): DrawingFragment | undefined {
    return fragments.value.find(
      (candidate) =>
        candidate.drawing.id === id &&
        options.sourceOwner(candidate.drawing) === entry.source &&
        candidate.paneId === fragment.paneId &&
        candidate.pageKey === fragment.pageKey,
    );
  }

  function startGroupPixels(
    entry: GroupPaintEntry,
    fragment: ShapeGroupFrameFragment,
    event: PointerEvent,
  ): void {
    if (!options.finishCanvasText()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const hit = groupHit(entry, fragment, event);
    if (!hit) {
      if (event.target instanceof Element && event.target.closest('[role="status"]'))
        options.startGroupFrame(entry.source, fragment, event);
      else options.onBackgroundPointer(event);
      return;
    }
    if (hit.kind === "owner" && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      const drawings = options.getDrawings();
      const selected = selectedRoots.value.filter((id) =>
        drawings.some((root) => root.id === id && isShapeGroupEligibleRoot(root)),
      );
      options.selectRoots(
        selected.includes(entry.source.id)
          ? selected.filter((id) => id !== entry.source.id)
          : [...selected, entry.source.id],
      );
      options.onSelect();
      return;
    }
    if (hit.kind === "leaf") {
      const target = groupLeafFragment(entry, fragment, hit.path.at(-1)!);
      if (target) start(target, event);
      return;
    }
    options.startGroupFrame(entry.source, fragment, event, undefined, "move", hit.path);
  }

  function editGroupPixels(
    entry: GroupPaintEntry,
    fragment: ShapeGroupFrameFragment,
    event: MouseEvent,
  ): void {
    const hit = groupHit(entry, fragment, event);
    if (!hit) return;
    if (hit.kind === "owner") options.formatGroup(entry.source, hit.path);
    else {
      const target = groupLeafFragment(entry, fragment, hit.path.at(-1)!);
      if (target) edit(target, event);
    }
  }

  function groupPixelContext(
    entry: GroupPaintEntry,
    fragment: ShapeGroupFrameFragment,
    event: MouseEvent,
  ): void {
    const hit = groupHit(entry, fragment, event);
    if (!hit) return;
    if (hit.kind === "leaf") {
      const target = groupLeafFragment(entry, fragment, hit.path.at(-1)!);
      if (target) options.shapeContext(target, event);
    } else {
      options.groupClipboardContext(entry.source, hit.path, event);
    }
  }

  function start(
    fragment: DrawingFragment,
    event: PointerEvent,
    direction?: FloatingImageResizeDirection,
    mode: "move" | "rotate" | "adjust" | "text-warp-adjust" | "endpoint" | "point" = "move",
    index?: number,
    freePoint?: FreeShapePointDescriptor,
  ): void {
    const eqSnapshot = options.getEquationEditSnapshot();
    const eqCallbacks = options.getEquationEditCallbacks();
    if (eqSnapshot && eqCallbacks?.isActive() && !eqCallbacks.commit()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (options.getTextEditSnapshot() && !options.finishCanvasText()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const drawing = fragment.drawing;
    const owner = legacyDrawings.value.find((item) => item.id === drawing.id);
    if (!owner || owner !== drawing || (mode === "point" && pointEditingId.value !== drawing.id))
      return;
    if (event.button !== 0) return;
    if (!direction && mode === "move" && !hits(fragment, event)) {
      options.onBackgroundPointer(event);
      return;
    }
    const maySelectMember =
      !!options.resolvedOwner(drawing)?.groupLeaf &&
      selectedRoots.value.length === 1 &&
      selectedRoots.value[0] === options.sourceOwner(drawing)?.id &&
      !selectedOwnedId.value;
    event.stopPropagation();
    if (!direction && mode === "move" && !options.chooseDrawing(drawing, event)) {
      event.preventDefault();
      options.onSelect();
      return;
    }
    const nativeChartMove =
      drawing.kind === "chart" &&
      !direction &&
      mode === "move" &&
      selectedRoots.value.length <= 1 &&
      !options.projectionById(drawing)?.groupLeaf;
    // Chromium's chart renderer consumes compatibility mouse down/up. Cancelling
    // pointerdown suppresses those events even when capture itself is deferred.
    if (!nativeChartMove) event.preventDefault();
    options.onSelect();
    (event.currentTarget as HTMLElement)?.focus?.();
    if (!options.canChange(drawing)) return;
    const connector = options.projectionById(drawing)?.renderLeaf?.connector;
    if (connector && (direction || !["move", "endpoint", "adjust"].includes(mode))) {
      connectorFailure.value = true;
      return;
    }
    if (
      connector &&
      selectedRoots.value.length === 1 &&
      (!options.projectionById(drawing)?.groupLeaf || selectedOwnedId.value === drawing.id)
    ) {
      startConnectorGesture(fragment, event, mode as "move" | "endpoint" | "adjust", index);
      return;
    }
    if (
      (selectedRoots.value.length > 1 ||
        (options.projectionById(drawing)?.groupLeaf && !selectedOwnedId.value)) &&
      (mode === "move" || mode === "rotate")
    ) {
      options.startRootGesture(
        options.projectionById(drawing)!.source.id,
        fragment,
        event,
        direction,
        mode,
        maySelectMember && !direction && mode === "move"
          ? () => {
              selectedOwnedId.value = drawing.id;
            }
          : undefined,
      );
      return;
    }
    const gestureKey = selectionKey.value;
    const pass = renderPass.value;
    const current = () => {
      try {
        pass?.assertCurrent(options.getDrawings(), metrics.value!, options.getRevision() ?? 0);
        return true;
      } catch {
        return false;
      }
    };
    const sheet = options.getSheet();
    const revision = options.getRevision();
    const layout = options.getLayout();
    const currentLayout = options.viewLayout(drawing);
    const currentMetrics = metrics.value;
    const currentProjection = options.getPageProjection();
    const projection = fragment.pageKey ? currentProjection : undefined;
    const scale = options.getScale();
    const valid = () =>
      gestureKey === selectionKey.value &&
      options.canChange(drawing) &&
      (mode !== "point" || pointEditingId.value === drawing.id) &&
      options.getSheet() === sheet &&
      options.getRevision() === revision &&
      options.getLayout() === layout &&
      options.getPageProjection() === currentProjection &&
      metrics.value === currentMetrics &&
      options.getScale() === scale &&
      current() &&
      legacyDrawings.value.find((item) => item.id === drawing.id) === owner;
    const gesturePoint = (next: MouseEvent) =>
      projection
        ? shapePagePointFromViewport(viewportPoint(next), layout, projection, currentMetrics!)
            ?.point
        : viewportPoint(next);
    const origin = gesturePoint(event);
    const referenceRect = projection
      ? getFloatingImageSheetRect(drawing, currentLayout)
      : fragment.rect;
    if (!origin || !referenceRect) return;
    const center = {
      x: referenceRect.x + drawing.width / 2,
      y: referenceRect.y + drawing.height / 2,
    };
    const endpoint =
      options.isStandard(drawing) && mode === "endpoint" && (index === 0 || index === 1)
        ? getShapeLineLocalEndpoints(drawing)?.[index]
        : undefined;
    const freePosition =
      options.isStandard(drawing) && mode === "point" && freePoint
        ? listFreeShapePoints(drawing).find(
            (p) => p.commandIndex === freePoint.commandIndex && p.role === freePoint.role,
          )?.position
        : undefined;
    const freeOrigin =
      freePosition && options.isStandard(drawing)
        ? pictureFrameLocalToWorld(
            referenceRect,
            drawing.rotation,
            standardShapeFlipPoint(drawing, freePosition),
          )
        : undefined;
    const endpointOrigin =
      endpoint && options.isStandard(drawing)
        ? pictureFrameLocalToWorld(
            referenceRect,
            drawing.rotation,
            standardShapeFlipPoint(drawing, endpoint),
          )
        : undefined;
    const paneTranslation = projection
      ? { x: 0, y: 0 }
      : getPicturePaneTranslation(fragment.paneId, layout);
    const initialAngle = Math.atan2(origin.y - center.y, origin.x - center.x);
    const update = (point: PointerEvent | MouseEvent) => {
      if (!valid()) {
        session?.cancel();
        return;
      }
      const target = gesturePoint(point);
      if (!target) {
        preview.value = undefined;
        return;
      }
      const delta = { x: target.x - origin.x, y: target.y - origin.y };
      let nextView: SheetDrawing | undefined;
      if (options.isStandard(drawing) && mode === "rotate") {
        let rotation =
          drawing.rotation +
          ((Math.atan2(target.y - center.y, target.x - center.x) - initialAngle) * 180) / Math.PI;
        if (point.shiftKey) rotation = Math.round(rotation / 15) * 15;
        rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
        nextView = { ...drawing, rotation };
      } else if (
        options.isStandard(drawing) &&
        mode === "endpoint" &&
        endpointOrigin &&
        (index === 0 || index === 1)
      ) {
        nextView = moveStandardShapeEndpoint(
          drawing,
          index,
          {
            x: endpointOrigin.x + delta.x - paneTranslation.x,
            y: endpointOrigin.y + delta.y - paneTranslation.y,
          },
          currentLayout,
          point.shiftKey,
          options.pointEditOptions(drawing),
        );
      } else if (options.isStandard(drawing) && mode === "point" && freePoint && freeOrigin) {
        nextView = moveFreeShapePoint(
          drawing,
          freePoint,
          {
            x: freeOrigin.x + delta.x - paneTranslation.x,
            y: freeOrigin.y + delta.y - paneTranslation.y,
          },
          currentLayout,
          options.pointEditOptions(drawing),
        );
      } else if (
        options.isStandard(drawing) &&
        mode === "text-warp-adjust" &&
        index !== undefined
      ) {
        nextView = moveDrawingShapeTextWarpAdjustment(
          drawing,
          index,
          standardShapeWorldToLocal(referenceRect, drawing.rotation, target),
        );
      } else if (options.isStandard(drawing) && mode === "adjust" && index !== undefined) {
        const local = standardShapeFlipPoint(
          drawing,
          standardShapeWorldToLocal(referenceRect, drawing.rotation, target),
        );
        const geometry = moveStandardShapeAdjustment(
          drawing.shapeGeometry!,
          drawing.width,
          drawing.height,
          index,
          local,
        );
        nextView = geometry ? { ...drawing, shapeGeometry: geometry } : undefined;
      } else if (direction) {
        drawingGuides.value = [];
        nextView = resizeView(drawing, direction, delta, point.shiftKey) ?? undefined;
      } else {
        let moveDelta = delta;
        if (!point.altKey && !projection) {
          const siblings: SnapGuideCandidate[] = fragments.value
            .filter(
              (item) =>
                item.paneId === fragment.paneId &&
                item.drawing.id !== drawing.id &&
                !selectedRoots.value.includes(item.drawing.id),
            )
            .map((item) => ({ id: item.drawing.id, rect: item.rect }));
          const guideResult = computeSmartGuides(
            {
              x: referenceRect.x + delta.x,
              y: referenceRect.y + delta.y,
              width: drawing.width,
              height: drawing.height,
            },
            siblings,
            { threshold: 5 },
          );
          drawingGuides.value = guideResult.guides;
          moveDelta = { x: delta.x + guideResult.dx, y: delta.y + guideResult.dy };
        } else {
          drawingGuides.value = [];
        }
        nextView = moveView(drawing, moveDelta) ?? undefined;
      }
      options.setViewPreview(nextView);
    };
    session = startPointerSession({
      event,
      // Native chart clicks must reach the inner renderer. Capture by the outer
      // drawing starts only after a real drag, measured in viewport CSS pixels.
      ...(nativeChartMove ? { dragThreshold: 4 } : {}),
      // A page fragment may disappear during preview; capture belongs to the stable layer.
      captureTarget: projection ? layerElement.value : (event.currentTarget as HTMLElement),
      onMove: update,
      onEnd: (point) => {
        update(point);
        const next = preview.value;
        preview.value = undefined;
        drawingGuides.value = [];
        if (valid() && next) commitUpdate(next, owner);
      },
      onCancel: () => {
        preview.value = undefined;
        drawingGuides.value = [];
      },
    });
  }

  function edit(fragment: DrawingFragment, event: MouseEvent): void {
    if (legacyDrawings.value.find((item) => item.id === fragment.drawing.id) !== fragment.drawing)
      return;
    if (
      (!options.canChange(fragment.drawing) && fragment.drawing.kind !== "attachment") ||
      !hits(fragment, event)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (options.projectionById(fragment.drawing)?.renderLeaf?.connector) {
      options.formatConnector(fragment.drawing);
      return;
    }
    if (options.isStandard(fragment.drawing) && fragment.drawing.shapePath) {
      options.selectRoots(
        [options.sourceOwner(fragment.drawing)!.id],
        options.resolvedOwner(fragment.drawing)?.groupLeaf ? fragment.drawing.id : null,
      );
      pointEditingId.value = fragment.drawing.id;
      activeVertex.value = 0;
      options.onSelect();
    } else {
      if (options.beginCanvasText(fragment.drawing, "end")) return;
      const source = options.sourceOwner(fragment.drawing);
      const owned = options.resolvedOwner(fragment.drawing)?.groupLeaf;
      if (owned) options.onEditOwned(owned.sourceRoot, owned.path);
      else if (source) options.onEdit(source);
    }
  }

  function pointContext(fragment: DrawingFragment, event: MouseEvent): void {
    if (
      !options.isStandard(fragment.drawing) ||
      !fragment.drawing.shapePath ||
      !options.canChange(fragment.drawing) ||
      legacyDrawings.value.find((item) => item.id === fragment.drawing.id) !== fragment.drawing ||
      !hits(fragment, event)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    options.selectRoots(
      [options.sourceOwner(fragment.drawing)!.id],
      options.resolvedOwner(fragment.drawing)?.groupLeaf ? fragment.drawing.id : null,
    );
    pointEditingId.value = fragment.drawing.id;
    activeVertex.value = 0;
    options.onSelect();
  }

  function clearOutside(event: PointerEvent) {
    if (selectedRoots.value.length > 0 && options.ownsSelectedShapeFieldTarget?.(event.target))
      return;
    const target = event.target instanceof Element ? event.target : undefined;
    const contextTab = target?.closest(
      '.spreadsheet-ribbon [role="tab"][data-ribbon-category="shape"], .spreadsheet-ribbon [role="tab"][data-ribbon-category="shape-text"]',
    );
    const workspace = layerElement.value?.closest(".spreadsheet-workspace");
    // Context tabs belong to the selected object even before a text-edit lease exists.
    // Keep the boundary local to the current connected Ribbon, not stale/other Workspaces.
    if (
      selectedRoots.value.length > 0 &&
      contextTab?.isConnected &&
      workspace?.isConnected &&
      workspace.contains(contextTab) &&
      contextTab.closest(".spreadsheet-ribbon") === workspace.querySelector(".spreadsheet-ribbon")
    )
      return;
    if (options.ownsTextEditEventTarget(event.target)) return;
    if (
      event.target instanceof Element &&
      !event.target.closest("[data-sheet-drawing-id]") &&
      !event.target.closest(
        '[role="dialog"],[role="menu"],[role="listbox"],[data-chart-tools-toolbar],[data-chart-format-pane],.chart-format-options-popup,.chart-element-options-popup,.chart-source-options-popup,.chart-editor-options-popup,[data-slicer-tools-toolbar],[data-ribbon-category="slicer"],[data-shape-format-pane],[data-shape-format-trigger],[data-shape-selection-toolbar],[data-shape-selection-reference-menu],[data-shape-group-selection],[data-shape-canvas-text-editor],[data-shape-canvas-text-toolbar],[data-shape-tools-toolbar],[data-shape-selection-pane]',
      )
    ) {
      options.selectRoots([]);
    }
  }

  watch(
    () => [
      options.getDrawings(),
      options.getSheet(),
      options.getRevision(),
      metrics.value,
      options.getLayout(),
      options.getPageProjection(),
      options.getScale(),
      selectedRoots.value,
      selectedOwnedId.value,
    ],
    () => {
      selectionEpoch.value++;
      session?.cancel();
      rootsPreview.value = undefined;
      connectorSites.value = [];
    },
    { flush: "sync" },
  );

  watch(pointEditingId, () => {
    session?.cancel();
    preview.value = undefined;
    pointRejected.value = false;
  });

  watch(
    () => options.isReadOnly(),
    (value) => {
      if (value) {
        session?.cancel();
        pointEditingId.value = null;
      }
    },
  );

  watch(
    () => [
      options.getSheet(),
      options.getRevision(),
      options.getLayout(),
      options.getScale(),
      options.getPageProjection(),
      metrics.value,
    ],
    () => {
      session?.cancel();
      preview.value = undefined;
    },
  );

  watch(
    () => options.getSheet(),
    () => {
      pointEditingId.value = null;
    },
  );

  watch(
    () => legacyDrawings.value,
    () => {
      session?.cancel();
      preview.value = undefined;
      const editing = legacyDrawings.value.find((drawing) => drawing.id === pointEditingId.value);
      if (editing?.kind !== "shape" || !editing.shapePath) pointEditingId.value = null;
      else if (
        !listFreeShapePoints(editing).some(
          (p) => p.role === "vertex" && p.commandIndex === activeVertex.value,
        )
      )
        activeVertex.value = 0;
      const drawings = options.getDrawings();
      const surviving = selectedRoots.value.filter((id) => drawings.some((d) => d.id === id));
      if (surviving.length !== selectedRoots.value.length)
        options.selectRoots(surviving, null, false);
      if (
        selectedOwnedId.value &&
        (renderUnavailable.value ||
          (!legacyDrawings.value.some((d) => d.id === selectedOwnedId.value) &&
            !drawings.some(
              (d) =>
                isShapeGroupDrawing(d) &&
                metrics.value &&
                options
                  .groupProjection(d, metrics.value)
                  .owners.some((o) => o.sourceNode.id === selectedOwnedId.value),
            )))
      )
        selectedOwnedId.value = null;
    },
  );

  onMounted(() => document.addEventListener("pointerdown", clearOutside));
  onBeforeUnmount(() => {
    session?.cancel();
    document.removeEventListener("pointerdown", clearOutside);
  });

  return {
    drawingGuides,
    connectorSitePorts,
    connectorEditSource,
    commitConnectorPlan,
    setPointerSession,
    cancelPointerSession,
    viewportPoint,
    moveView,
    commitUpdate,
    hits,
    startGroupPixels,
    editGroupPixels,
    groupPixelContext,
    start,
    edit,
    pointContext,
  };
}
