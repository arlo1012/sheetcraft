import { computed, onBeforeUnmount, watch, type CSSProperties, type Ref } from "vue";
import { getFormRadioGroups, type FormRadioGroup } from "@sheetcraft/core/form-radio-groups";
import {
  createPictureSheetMetrics,
  type PictureSheetMetrics,
} from "@sheetcraft/core/picture-axis-metrics";
import type { ReadyShapeConnectorRoute } from "@sheetcraft/core/shape-connector-route";
import {
  isShapeGroupDrawing,
  traverseShapeGroup,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { canEditShapeObject } from "@sheetcraft/core/shape-protection";
import {
  hasShapeObjectFrame,
  isFramedShapeDrawing,
  type SheetDrawing as SourceSheetDrawing,
  type SheetGraphicDrawing,
  type SheetLegacyDrawing as SheetDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type { Sheet } from "@sheetcraft/core/workbook";
import {
  getFloatingImageViewportFragments,
  type FloatingImageViewportFragment,
} from "@sheetcraft/sheet-engine/floating-image-layout";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { cellTextFontRevision } from "../../../shared/cell-text/text-metrics";
import type { ShapePointEditOptions } from "../free-shape-point-layout";
import { resolveShapeDrawing, updateResolvedShapeDrawing } from "../resolved-shape-drawing";
import {
  resolveShapeGroupProjection,
  updateResolvedShapeGroupLeaf,
  type ResolvedShapeGroupLeaf,
} from "../resolved-shape-group";
import {
  resolveShapeForestForRender,
  type ResolvedShapeForestForRender,
  type ResolvedShapeRenderLeaf,
} from "../resolved-shape-render-source";
import type { ShapeDetailedPresentation } from "../shape-detailed-presentation";
import { getDrawingShapeGeometry } from "../shape-geometry";
import { resolveShapeGroupFormatContext } from "../shape-group-format-planning";
import { getShapeGroupFrameFragments } from "../shape-group-fragments";
import { requiresShapeGroupPaint, type ShapeGroupPaintResult } from "../shape-group-paint";
import { getShapePageFragments } from "../shape-page-layout";
import { shapeViewLayout } from "../shape-view-layout";
import { getVisibleShapeNodeIds } from "../shape-visibility";
import { getStandardShapeViewportFragments } from "../standard-shape-layout";
import type { TextBoxReferenceResolver } from "../textbox-reference-display";
import type { ShapeTextEditSnapshot } from "../useShapeTextEditSession";

export type DrawingProjection = {
  source: SourceSheetDrawing;
  view: SheetDrawing;
  metrics: PictureSheetMetrics | undefined;
  rect?: { x: number; y: number; width: number; height: number };
  collapsed: boolean;
  groupLeaf?: ResolvedShapeGroupLeaf;
  renderLeaf?: ResolvedShapeRenderLeaf;
};

export type DrawingFragment = FloatingImageViewportFragment & {
  drawing: SheetDrawing;
  standard: boolean;
  pageKey?: string;
  pageClip?: FloatingImageViewportFragment["rect"];
  connectorRoute?: ReadyShapeConnectorRoute;
  renderPass?: ResolvedShapeForestForRender;
};

export type GroupPaintEntry = {
  source: ShapeGroupDrawing;
  displayed: ShapeGroupDrawing;
  metrics: PictureSheetMetrics;
  stackIndex: number;
  renderPass?: ResolvedShapeForestForRender;
};

export type DrawingLayerRenderPassOptions = {
  getDrawings: () => readonly SourceSheetDrawing[];
  getMetrics: () => PictureSheetMetrics | undefined;
  getPageProjection: () => PageLayoutProjection | undefined;
  getSheet: () => Sheet | undefined;
  getRevision: () => number | undefined;
  getLayout: () => SheetViewportLayout;
  getScale: () => number;
  isReadOnly: () => boolean;
  getTextEditSnapshot: () => ShapeTextEditSnapshot | null | undefined;
  getTextBoxReferenceResolver: () => TextBoxReferenceResolver | undefined;
  rootsPreview: Ref<readonly SourceSheetDrawing[] | undefined>;
  preview: Ref<SheetDrawing | undefined>;
  selectedRoots: Ref<string[]>;
  selectedOwnedId: Ref<string | null>;
  selectionFailure: Ref<boolean>;
};

/**
 * Owns the resolved drawing render pass, group geometry cache, viewport fragment
 * projections, and shape/group presentation caches for SheetDrawingLayer.
 */
export function useDrawingLayerRenderPass(options: DrawingLayerRenderPassOptions) {
  const { rootsPreview, preview, selectedRoots, selectedOwnedId, selectionFailure } = options;

  const rasterDensity = computed(() =>
    Math.max(
      1,
      Math.min(
        8,
        options.getScale() * (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1),
      ),
    ),
  );

  const metrics = computed(() => {
    void options.getRevision();
    const sheet = options.getSheet();
    return options.getMetrics() ?? (sheet ? createPictureSheetMetrics(sheet) : undefined);
  });

  const radioGroupsById = computed(() => {
    void options.getRevision();
    const groups = new Map<string, FormRadioGroup>();
    const sheet = options.getSheet();
    if (sheet) {
      for (const group of getFormRadioGroups(
        sheet,
        options.getDrawings(),
        metrics.value,
      ).values()) {
        for (const member of group.members) groups.set(member.id, group);
      }
    }
    return groups;
  });

  // Resolve the complete relation forest before any group, pane or visibility filter.
  // Static documents retain their existing resolution and admission budgets.
  const renderState = computed(() => {
    const drawings = options.getDrawings();
    const connected = drawings.some((root) =>
      isShapeGroupDrawing(root)
        ? traverseShapeGroup(root).some(
            ({ node }) => "shapeConnector" in node || "textReference" in node,
          )
        : "shapeConnector" in root || "textReference" in root,
    );
    if (!connected) return { pass: undefined, unavailable: false };
    try {
      if (!metrics.value) throw new TypeError("Connector placement requires worksheet metrics.");
      return {
        pass: resolveShapeForestForRender({
          drawings,
          metrics: metrics.value,
          revision: options.getRevision() ?? 0,
          textBoxReferenceResolver: options.getTextBoxReferenceResolver(),
        }),
        unavailable: false,
      };
    } catch {
      // Effective filter/outline/AutoFit metrics may differ from the persisted
      // worksheet metrics. Refuse this whole pass; never paint source carriers.
      return { pass: undefined, unavailable: true };
    }
  });

  const renderPass = computed(() => renderState.value.pass);
  const renderUnavailable = computed(() => renderState.value.unavailable);

  const resolvedDrawings = computed<DrawingProjection[]>(() => {
    if (renderUnavailable.value) return [];
    const currentMetrics = metrics.value;
    const pass = renderPass.value;
    if (pass)
      return pass.leaves.flatMap((leaf): DrawingProjection[] => {
        const carrier = leaf.carrierLeaf ?? leaf.carrierRoot;
        if (!carrier?.view) return [];
        return [
          {
            source: leaf.sourceRoot,
            view: leaf.connector?.status === "ready" ? leaf.connector.paintView : carrier.view,
            metrics: currentMetrics,
            rect: leaf.carrierLeaf?.layout?.rect ?? leaf.carrierRoot?.rect,
            collapsed: carrier.collapsed,
            groupLeaf: leaf.carrierLeaf,
            renderLeaf: leaf,
          },
        ];
      });
    return options.getDrawings().flatMap((source): DrawingProjection[] => {
      if (isShapeGroupDrawing(source)) {
        if (!currentMetrics) throw new Error("Shape group placement requires worksheet metrics.");
        return resolveShapeGroupProjection(source, currentMetrics).leaves.flatMap((leaf) =>
          leaf.view
            ? [
                {
                  source,
                  view: leaf.view,
                  metrics: currentMetrics,
                  rect: leaf.layout!.rect,
                  collapsed: leaf.collapsed,
                  groupLeaf: leaf,
                },
              ]
            : [],
        );
      }
      if (hasShapeObjectFrame(source) && !currentMetrics)
        throw new Error("Shape placement requires current worksheet metrics.");
      return [
        currentMetrics
          ? resolveShapeDrawing(source, currentMetrics)
          : { source, view: source as SheetDrawing, metrics: undefined, collapsed: false },
      ];
    });
  });

  const legacyDrawings = computed(() => resolvedDrawings.value.map((item) => item.view));

  function candidateForView(next: SheetDrawing, resolved: DrawingProjection): SourceSheetDrawing {
    if (resolved.renderLeaf?.connector)
      throw new TypeError("Connector paint views cannot enter carrier update inverses.");
    return resolved.groupLeaf && resolved.metrics
      ? updateResolvedShapeGroupLeaf(
          resolved.groupLeaf,
          next as SheetGraphicDrawing,
          resolved.metrics,
        )
      : resolved.metrics && resolved.rect
        ? updateResolvedShapeDrawing(
            resolved as Parameters<typeof updateResolvedShapeDrawing>[0],
            next,
            resolved.metrics,
          )
        : next;
  }

  const displayedRenderPass = computed(() => {
    const base = renderPass.value;
    if (!base) return undefined;
    const drawings = options.getDrawings();
    let forest = rootsPreview.value ?? drawings;
    if (!rootsPreview.value && preview.value) {
      const owner = projectionById(preview.value);
      if (owner) {
        const next = candidateForView(preview.value, owner);
        forest = drawings.map((root) => (root === owner.source ? next : root));
      }
    }
    const text = options.getTextEditSnapshot();
    if (text && !text.stale && drawings.includes(text.root))
      forest = forest.map((root) => (root === text.root ? text.draftRoot : root));
    return forest === drawings
      ? base
      : resolveShapeForestForRender({
          drawings: forest,
          metrics: base.metrics,
          revision: base.revision,
          textBoxReferenceResolver: options.getTextBoxReferenceResolver(),
        });
  });

  const previewViews = computed(() => {
    const output = new Map<string, SheetDrawing>();
    if (renderUnavailable.value) return output;
    const m = metrics.value;
    const pass = displayedRenderPass.value;
    if (pass) {
      for (const leaf of pass.leaves) {
        const view =
          leaf.connector?.status === "ready"
            ? leaf.connector.paintView
            : (leaf.carrierLeaf?.view ?? leaf.carrierRoot?.view);
        if (view) output.set(view.id, view);
      }
      return output;
    }
    if (!rootsPreview.value || !m) return output;
    for (const root of rootsPreview.value) {
      if (isShapeGroupDrawing(root)) {
        for (const leaf of resolveShapeGroupProjection(root, m).leaves)
          if (leaf.view) output.set(leaf.view.id, leaf.view);
      } else output.set(root.id, resolveShapeDrawing(root, m).view);
    }
    return output;
  });

  function resolvedOwner(drawing: SheetDrawing) {
    return resolvedDrawings.value.find((item) => item.view === drawing);
  }

  function projectionById(drawing: SheetDrawing) {
    return resolvedDrawings.value.find((item) => item.view.id === drawing.id);
  }

  function canonicalOwner(drawing: SheetDrawing): boolean {
    const item = projectionById(drawing);
    return (
      !!item &&
      (!!item.renderLeaf?.connector || !!item.groupLeaf || hasShapeObjectFrame(item.source))
    );
  }

  function hasContinuousView(drawing: SheetDrawing): boolean {
    return (
      canonicalOwner(drawing) ||
      (!!options.getPageProjection() &&
        (drawing.kind === "shape" || drawing.kind === "textBox") &&
        !!metrics.value)
    );
  }

  function isStandard(drawing: SheetDrawing): drawing is SheetGraphicDrawing {
    return (
      (drawing.kind === "shape" &&
        !!(
          drawing.shapeGeometry ||
          drawing.shapePath ||
          drawing.shapeStyle ||
          drawing.shapeText
        )) ||
      (drawing.kind === "textBox" && !!drawing.shapeText) ||
      ((drawing.kind === "shape" || drawing.kind === "textBox") && hasContinuousView(drawing))
    );
  }

  function isSelectedView(drawing: SheetDrawing): boolean {
    const owner = projectionById(drawing);
    return owner?.groupLeaf
      ? selectedRoots.value.length === 1 &&
          selectedRoots.value[0] === owner.source.id &&
          selectedOwnedId.value === drawing.id
      : selectedRoots.value.includes(drawing.id);
  }

  function legacyHitSurface(drawing: SheetDrawing): boolean {
    return (
      hasContinuousView(drawing) &&
      ((drawing.kind === "shape" &&
        !drawing.shapeGeometry &&
        !drawing.shapePath &&
        !drawing.shapeStyle &&
        !drawing.shapeText) ||
        (drawing.kind === "textBox" && !drawing.shapeText))
    );
  }

  function connectorRoute(drawing: SheetDrawing): ReadyShapeConnectorRoute | undefined {
    const connector = (displayedRenderPass.value ?? renderPass.value)?.getLeaf(
      drawing.id,
    )?.connector;
    return connector?.status === "ready" ? connector.route : undefined;
  }

  function connectorBoundState(drawing: SheetDrawing): readonly [boolean, boolean] | undefined {
    const connector = displayedRenderPass.value?.getLeaf(drawing.id)?.connector;
    return connector?.status === "ready"
      ? [connector.connection.begin.kind === "site", connector.connection.end.kind === "site"]
      : undefined;
  }

  function drawingGeometry(drawing: SheetGraphicDrawing) {
    return getDrawingShapeGeometry(
      drawing,
      hasContinuousView(drawing),
      connectorRoute(drawing)?.geometry,
    );
  }

  function sourceOwner(drawing: SheetDrawing): SourceSheetDrawing | undefined {
    return projectionById(drawing)?.source;
  }

  function pointEditOptions(drawing: SheetDrawing): ShapePointEditOptions | undefined {
    const resolved = resolvedOwner(drawing);
    return resolved &&
      (isFramedShapeDrawing(resolved.source) || !!resolved.groupLeaf) &&
      resolved.metrics
      ? { metrics: resolved.metrics }
      : undefined;
  }

  function canChange(drawing: SheetDrawing): boolean {
    const source = sourceOwner(drawing);
    const sheet = options.getSheet();
    return !!source && !options.isReadOnly() && (!sheet || canEditShapeObject(sheet, source));
  }

  function viewLayout(drawing: SheetDrawing): SheetViewportLayout {
    const resolved = projectionById(drawing);
    return resolved && hasContinuousView(drawing) && resolved.metrics
      ? shapeViewLayout(options.getLayout(), resolved.metrics)
      : options.getLayout();
  }

  function passIsCurrent(pass: ResolvedShapeForestForRender | undefined): boolean {
    if (!pass) return true;
    try {
      const base = renderPass.value;
      const drawings = options.getDrawings();
      const revision = options.getRevision() ?? 0;
      base?.assertCurrent(drawings, metrics.value!, revision);
      if (pass !== displayedRenderPass.value) return false;
      pass.assertCurrent(pass.sourceForest, metrics.value!, revision);
      return true;
    } catch {
      return false;
    }
  }

  function groupProjection(root: ShapeGroupDrawing, m: PictureSheetMetrics) {
    const sourcePass = renderPass.value;
    if (!sourcePass) return resolveShapeGroupProjection(root, m);
    const displayed = displayedRenderPass.value?.getGroup(root.id);
    const source = sourcePass.getGroup(root.id);
    const group =
      displayed?.sourceRoot === root ? displayed : source?.sourceRoot === root ? source : undefined;
    if (!group || group.metrics !== m)
      throw new TypeError("Group placement requires its exact full-forest pass.");
    return group;
  }

  function groupContainer(root: ShapeGroupDrawing, path: ShapeGroupPath, m: PictureSheetMetrics) {
    if (!renderPass.value) return resolveShapeGroupFormatContext(root, path, m);
    const owner = groupProjection(root, m).owners.find(
      (candidate) =>
        candidate.path.length === path.length && candidate.path.every((id, i) => id === path[i]),
    );
    if (!owner) throw new TypeError("Group editing requires its exact owner path.");
    return owner;
  }

  function setRootsPreview(next: readonly SourceSheetDrawing[] | undefined): void {
    if (next && renderPass.value)
      resolveShapeForestForRender({
        drawings: next,
        metrics: metrics.value!,
        revision: options.getRevision() ?? 0,
      });
    rootsPreview.value = next;
  }

  function setViewPreview(next: SheetDrawing | undefined): void {
    try {
      if (next && renderPass.value) {
        const owner = projectionById(next);
        if (!owner) throw new TypeError("Drawing preview requires its source owner.");
        const candidate = candidateForView(next, owner);
        resolveShapeForestForRender({
          drawings: options.getDrawings().map((root) => (root === owner.source ? candidate : root)),
          metrics: metrics.value!,
          revision: options.getRevision() ?? 0,
        });
      }
      preview.value = next;
    } catch {
      preview.value = undefined;
      selectionFailure.value = true;
    }
  }

  const visibleNodeIds = computed(() =>
    getVisibleShapeNodeIds(
      displayedRenderPass.value?.sourceForest ?? rootsPreview.value ?? options.getDrawings(),
    ),
  );

  const groupPaintEntries = computed<GroupPaintEntry[]>(() => {
    if (renderUnavailable.value) return [];
    const m = metrics.value;
    if (!m) return [];
    const pass = displayedRenderPass.value;
    return options.getDrawings().flatMap((source, stackIndex) => {
      if (!isShapeGroupDrawing(source) || !visibleNodeIds.value.has(source.id)) return [];
      let displayed =
        pass?.sourceForest.find((root) => root.id === source.id) ??
        rootsPreview.value?.find((root) => root.id === source.id) ??
        source;
      if (!isShapeGroupDrawing(displayed)) return [];
      if (preview.value && !pass) {
        const leaf = resolveShapeGroupProjection(displayed, m).leaves.find(
          (leaf) => leaf.sourceNode.id === preview.value?.id,
        );
        if (leaf && (preview.value.kind === "shape" || preview.value.kind === "textBox"))
          displayed = updateResolvedShapeGroupLeaf(leaf, preview.value, m);
      }
      return requiresShapeGroupPaint(displayed) && !groupProjection(displayed, m).layout.collapsed
        ? [{ source, displayed, metrics: m, stackIndex, renderPass: pass }]
        : [];
    });
  });

  const detailedPresentations = new Map<string, ShapeDetailedPresentation>();
  const groupPresentations = new Map<string, Extract<ShapeGroupPaintResult, { kind: "ready" }>>();

  function groupPaintEntry(drawing: SheetDrawing): GroupPaintEntry | undefined {
    const source = sourceOwner(drawing);
    return groupPaintEntries.value.find((entry) => entry.source === source);
  }

  function acceptGroupPaint(
    entry: GroupPaintEntry,
    result: Extract<ShapeGroupPaintResult, { kind: "ready" }> | undefined,
  ): void {
    if (
      !groupPaintEntries.value.some(
        (current) =>
          current.source === entry.source &&
          current.displayed === entry.displayed &&
          current.metrics === entry.metrics &&
          current.renderPass === entry.renderPass,
      )
    )
      return;
    if (
      result?.sourceRoot === entry.displayed &&
      result.metrics === entry.metrics &&
      result.renderPass === entry.renderPass &&
      passIsCurrent(entry.renderPass)
    )
      groupPresentations.set(entry.source.id, result);
    else groupPresentations.delete(entry.source.id);
  }

  watch(groupPaintEntries, (entries) => {
    for (const [id, result] of groupPresentations)
      if (
        !entries.some(
          (entry) =>
            entry.source.id === id &&
            entry.displayed === result.sourceRoot &&
            entry.metrics === result.metrics &&
            entry.renderPass === result.renderPass,
        )
      )
        groupPresentations.delete(id);
  });

  function drawingStackStyle(drawing: SheetDrawing): CSSProperties {
    const source = sourceOwner(drawing);
    return {
      zIndex:
        Math.max(
          0,
          options.getDrawings().findIndex((root) => root === source),
        ) *
          3 +
        1,
    };
  }

  const fragments = computed<DrawingFragment[]>(
    () => (
      void cellTextFontRevision.value,
      legacyDrawings.value.flatMap((original) => {
        if (!visibleNodeIds.value.has(original.id) || resolvedOwner(original)?.collapsed) return [];
        const pass = displayedRenderPass.value;
        const leaf = pass?.getLeaf(original.id);
        if (leaf?.connector && leaf.connector.status !== "ready") return [];
        const drawing =
          !pass && preview.value?.id === original.id
            ? preview.value
            : (previewViews.value.get(original.id) ?? original);
        const route = leaf?.connector?.status === "ready" ? leaf.connector.route : undefined;
        const paintDrawing = leaf?.paintView ?? drawing;
        const currentLayout = viewLayout(drawing);
        const standard = isStandard(drawing);
        const shape = standard && drawingGeometry(drawing);
        const resolved = resolvedOwner(original);
        const pageProjection = options.getPageProjection();
        const projected =
          pageProjection &&
          standard &&
          resolved?.metrics &&
          (drawing.kind === "shape" || drawing.kind === "textBox")
            ? getShapePageFragments(
                paintDrawing as SheetGraphicDrawing,
                options.getLayout(),
                pageProjection,
                resolved.metrics,
                isSelectedView(drawing),
                route,
              )
            : standard && shape
              ? getStandardShapeViewportFragments(
                  paintDrawing as SheetGraphicDrawing,
                  currentLayout,
                  isSelectedView(drawing),
                  hasContinuousView(drawing),
                  route,
                )
              : getFloatingImageViewportFragments(drawing, currentLayout);
        return projected.map((fragment) => ({
          ...fragment,
          drawing,
          standard,
          connectorRoute: route,
          renderPass: pass,
        }));
      })
    ),
  );

  function acceptDetailedPaint(
    fragment: DrawingFragment,
    presentation: ShapeDetailedPresentation | undefined,
  ) {
    if (
      !fragments.value.some(
        (current) =>
          current.drawing === fragment.drawing &&
          current.paneId === fragment.paneId &&
          current.pageKey === fragment.pageKey,
      ) ||
      !passIsCurrent(fragment.renderPass)
    )
      return;
    const key = `${fragment.drawing.id}:${fragment.pageKey ?? fragment.paneId}`;
    const paintDrawing =
      fragment.renderPass?.getLeaf(fragment.drawing.id)?.paintView ?? fragment.drawing;
    if (presentation?.drawing === paintDrawing) detailedPresentations.set(key, presentation);
    else detailedPresentations.delete(key);
  }

  const groupFragments = computed(() => {
    if (
      renderUnavailable.value ||
      (selectedOwnedId.value && !visibleNodeIds.value.has(selectedOwnedId.value))
    )
      return [];
    const m = metrics.value;
    if (!m) return [];
    const layout = options.getLayout();
    const pageProjection = options.getPageProjection();
    return options.getDrawings().flatMap((source) => {
      if (
        !isShapeGroupDrawing(source) ||
        !selectedRoots.value.includes(source.id) ||
        !visibleNodeIds.value.has(source.id)
      )
        return [];
      const displayed =
        displayedRenderPass.value?.sourceForest.find((d) => d.id === source.id) ??
        rootsPreview.value?.find((d) => d.id === source.id) ??
        source;
      if (!isShapeGroupDrawing(displayed)) return [];
      const projected = groupProjection(displayed, m);
      return projected.owners.flatMap((owner) =>
        owner.layout && visibleNodeIds.value.has(owner.sourceNode.id)
          ? getShapeGroupFrameFragments(owner.layout, layout, m, pageProjection).map(
              (fragment) => ({ source, owner, layout: owner.layout!, fragment }),
            )
          : [],
      );
    });
  });

  const unavailableConnectors = computed(
    () =>
      displayedRenderPass.value?.leaves.flatMap((leaf) =>
        visibleNodeIds.value.has(leaf.sourceNode.id) &&
        leaf.connector &&
        leaf.connector.status !== "ready"
          ? [
              {
                id: leaf.sourceNode.id,
                status: leaf.connector.status,
                reason: leaf.connector.status === "unavailable" ? leaf.connector.reason : undefined,
              },
            ]
          : [],
      ) ?? [],
  );

  function fragmentStyle(
    fragment: FloatingImageViewportFragment & { pageClip?: FloatingImageViewportFragment["rect"] },
  ): CSSProperties {
    const clip = fragment.pageClip;
    const clipX = clip ? clip.x - fragment.clippedRect.x : 0;
    const clipY = clip ? clip.y - fragment.clippedRect.y : 0;
    return {
      clipPath: clip
        ? `polygon(${clipX}px ${clipY}px, ${clipX + clip.width}px ${clipY}px, ${clipX + clip.width}px ${clipY + clip.height}px, ${clipX}px ${clipY + clip.height}px)`
        : undefined,
      left: `${fragment.clippedRect.x}px`,
      top: `${fragment.clippedRect.y}px`,
      width: `${fragment.clippedRect.width}px`,
      height: `${fragment.clippedRect.height}px`,
    };
  }

  function contentStyle(fragment: FloatingImageViewportFragment): CSSProperties {
    return {
      left: `${fragment.rect.x - fragment.clippedRect.x}px`,
      top: `${fragment.rect.y - fragment.clippedRect.y}px`,
      width: `${fragment.rect.width}px`,
      height: `${fragment.rect.height}px`,
    };
  }

  onBeforeUnmount(() => {
    detailedPresentations.clear();
    groupPresentations.clear();
  });

  return {
    rasterDensity,
    metrics,
    radioGroupsById,
    renderPass,
    renderUnavailable,
    resolvedDrawings,
    legacyDrawings,
    displayedRenderPass,
    visibleNodeIds,
    fragments,
    groupPaintEntries,
    groupFragments,
    unavailableConnectors,
    detailedPresentations,
    groupPresentations,
    candidateForView,
    resolvedOwner,
    projectionById,
    hasContinuousView,
    isStandard,
    isSelectedView,
    legacyHitSurface,
    connectorRoute,
    connectorBoundState,
    drawingGeometry,
    sourceOwner,
    pointEditOptions,
    canChange,
    viewLayout,
    passIsCurrent,
    groupProjection,
    groupContainer,
    setRootsPreview,
    setViewPreview,
    groupPaintEntry,
    acceptGroupPaint,
    acceptDetailedPaint,
    drawingStackStyle,
    fragmentStyle,
    contentStyle,
  };
}
