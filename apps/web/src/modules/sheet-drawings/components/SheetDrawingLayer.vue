<script setup lang="ts">
const EquationCanvasEditor = defineAsyncComponent(
  () => import("../equation/EquationCanvasEditor.vue"),
);
import { SlidersHorizontal } from "lucide-vue-next";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import type { ChartElementSelection } from "../../charts/chart-format-selection";
import type { ChartFormatTarget } from "../../charts/chart-format-pane";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";
import type { ChartLayoutPreview } from "../../charts/chart-layout-preview";
import type {
  EquationEditSnapshot,
  EquationEditCallbacks,
} from "../equation/useEquationEditSession";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type CSSProperties,
} from "vue";
import type { Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  createPictureSheetMetrics,
  type PictureSheetMetrics,
} from "@sheetcraft/core/picture-axis-metrics";
import {
  isShapeGroupDrawing,
  traverseShapeGroup,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { isShapeGroupEligibleRoot } from "@sheetcraft/core/shape-group-planning";
import type { ReadyShapeConnectorRoute } from "@sheetcraft/core/shape-connector-route";
import {
  resolveShapeForestForRender,
  type ResolvedShapeForestForRender,
  type ResolvedShapeRenderLeaf,
} from "../resolved-shape-render-source";
import type { ShapeConnectorSiteCandidate } from "../shape-connector-site-picking";
import {
  resolveShapeGroupProjection,
  updateResolvedShapeGroupLeaf,
  type ResolvedShapeGroupLeaf,
} from "../resolved-shape-group";
import {
  getShapeGroupFrameFragments,
  type ShapeGroupFrameFragment,
} from "../shape-group-fragments";
import { updateOwnedShapeContainer } from "../shape-group-container-editing";
import { resolveShapeGroupFormatContext } from "../shape-group-format-planning";
import { readShapeObjectControlPaths } from "../shape-object-control-planning";
import { getVisibleShapeNodeIds } from "../shape-visibility";
import type { ShapeAlignmentReference } from "../shape-selection-actions";
import { moveSelectedShapeRoots } from "../shape-root-selection-planning";
import { createBrowserIdFactory } from "../../../shared/runtime/browser-id-factory";
import { useAppI18n } from "../../../shared/i18n";
import {
  computeSmartGuides,
  type SmartGuideLine,
  type SnapGuideCandidate,
} from "../../../shared/sheet-objects/smart-guides";
import SmartGuidesOverlay from "../../../shared/sheet-objects/SmartGuidesOverlay.vue";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import type { ShapeTextEditSnapshot, ShapeTextEditCallbacks } from "../useShapeTextEditSession";
import { ownsShapeTextEditTarget } from "../shape-text-edit-ownership";
import type { ShapeCanvasTextEditRequest } from "../shape-canvas-text-edit-contract";
import { shapeTextEditorPlacement } from "../shape-text-editor-placement";
import { moveDrawingShapeTextWarpAdjustment } from "../shape-text-warp-adjustment";
import ShapeCanvasTextEditor from "./ShapeCanvasTextEditor.vue";
import MenuItem from "../../../shared/menu/MenuItem.vue";
import MenuSurface from "../../../shared/menu/MenuSurface.vue";
import FloatingObjectSelectionToolbar from "../../../shared/sheet-objects/FloatingObjectSelectionToolbar.vue";
import ShapeGroupSelection from "./ShapeGroupSelection.vue";
import { canEditShapeObject } from "@sheetcraft/core/shape-protection";
import { isDrawingClipboardEligibleRoot } from "../drawing-clipboard-eligibility";
import { getFormRadioGroups, type FormRadioGroup } from "@sheetcraft/core/form-radio-groups";
import { getShapeObjectProperties } from "@sheetcraft/core/shape-object-properties";
import { resolveShapeDrawing, updateResolvedShapeDrawing } from "../resolved-shape-drawing";
import { shapeViewLayout, shapeViewAtRect } from "../shape-view-layout";
import { cellTextFontRevision } from "../../../shared/cell-text/text-metrics";
import {
  isFramedShapeDrawing,
  hasShapeObjectFrame,
  type SheetLegacyDrawing as SheetDrawing,
  type SheetDrawing as SourceSheetDrawing,
  type SheetGraphicDrawing,
  type SheetFramedGraphicDrawing,
} from "@sheetcraft/core/sheet-drawings";
import {
  getFloatingImageViewportFragments,
  getFloatingImageSheetRect,
  moveFloatingImageBy,
  resizeFloatingImageBy,
  type FloatingImageResizeDirection,
  type FloatingImageViewportFragment,
} from "@sheetcraft/sheet-engine/floating-image-layout";
import { getPicturePaneTranslation } from "@sheetcraft/sheet-engine/picture-frame-layout";
import { pictureFrameLocalToWorld } from "@sheetcraft/core/picture-frame";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import {
  getShapePageFragments,
  projectShapePointToViewport,
  shapePagePointFromViewport,
} from "../shape-page-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import {
  startPointerSession,
  type PointerSession,
} from "../../../shared/sheet-input/pointer-session";
import SheetObjectSelection from "../../../shared/sheet-objects/SheetObjectSelection.vue";
import FreeShapePointSelection from "./FreeShapePointSelection.vue";
import StandardShapeSelection from "./StandardShapeSelection.vue";
import {
  getDrawingShapeGeometry,
  moveStandardShapeAdjustment,
  standardShapeWorldToLocal,
  standardShapeFlipPoint,
} from "../shape-geometry";
import {
  getStandardShapeViewportFragments,
  resizeStandardShapeBy,
  standardShapeResizeRect,
} from "../standard-shape-layout";
import { getShapeLineLocalEndpoints, moveStandardShapeEndpoint } from "../shape-endpoint-layout";
import {
  listFreeShapePoints,
  moveFreeShapePoint,
  type FreeShapePointDescriptor,
  type ShapePointEditOptions,
} from "../free-shape-point-layout";
import DrawingContent from "./DrawingContent.vue";
import ShapeGroupDetailedContent from "./ShapeGroupDetailedContent.vue";
import {
  requiresShapeGroupPaint,
  hitShapeGroupPaint,
  type ShapeGroupPaintResult,
} from "../shape-group-paint";
import { shapeDrawingContainsWorldPoint } from "../shape-line-paint";
import {
  detailedShapeContainsWorldPoint,
  type ShapeDetailedPresentation,
} from "../shape-detailed-presentation";
import { useDrawingSelectionOperations } from "../composables/useDrawingSelectionOperations";
import { useDrawingConnectorGestures } from "../composables/useDrawingConnectorGestures";
import { useDrawingContextMenus } from "../composables/useDrawingContextMenus";
import { useDrawingKeyboardAndPoints } from "../composables/useDrawingKeyboardAndPoints";
import type { TextBoxReferenceResolver } from "../textbox-reference-display";
const props = defineProps<{
  drawings: readonly SourceSheetDrawing[];
  chartLayoutPreview?: ChartLayoutPreview;
  chartElementSelection?: ChartElementSelection;
  applyUpdate?: (drawing: SourceSheetDrawing, expected: SourceSheetDrawing) => boolean;
  applyCollection?: (
    drawings: readonly SourceSheetDrawing[],
    expected: readonly SourceSheetDrawing[],
    metrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ) => boolean;
  metrics?: PictureSheetMetrics;
  pageProjection?: PageLayoutProjection;
  selectedDrawingId?: string | null;
  sheet?: Sheet;
  evaluator?: SheetEvaluator;
  resolveSheet?: (sheetId: string) => Sheet | undefined;
  revision?: number;
  theme?: WorkbookTheme;
  imageAssetUrls?: ReadonlyMap<string, string>;
  loadingImageAssetIds?: ReadonlySet<string>;
  missingImageAssetIds?: ReadonlySet<string>;
  locale?: string;
  dateSystem?: "1900" | "1904";
  layout: SheetViewportLayout;
  scale: number;
  readOnly: boolean;
  copyObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
  cutObjects?: (paths: readonly ShapeGroupPath[]) => boolean;
  pasteObjects?: () => boolean;
  canPasteObjects?: boolean;
  equationPlaceholdersHidden?: boolean;
  equationEditSnapshot?: EquationEditSnapshot;
  equationEditCallbacks?: EquationEditCallbacks;
  ownsSelectedShapeFieldTarget?: (target: EventTarget | null) => boolean;
  textEditSnapshot?: ShapeTextEditSnapshot | null;
  textEditCallbacks?: ShapeTextEditCallbacks;
  startTextEdit?: (request: ShapeCanvasTextEditRequest) => boolean;
  textEditSelection?: { start: number; end: number };
  textBoxReferenceResolver?: TextBoxReferenceResolver;
  openTextBoxReference?: (root: SourceSheetDrawing, path?: ShapeGroupPath) => boolean;
}>();
const emit = defineEmits<{
  update: [drawing: SourceSheetDrawing];
  delete: [id: string];
  edit: [drawing: SourceSheetDrawing];
  editOwned: [root: ShapeGroupDrawing, path: ShapeGroupPath];
  formatGroup: [root: ShapeGroupDrawing, path: ShapeGroupPath];
  groupSelectionChange: [rootId: string | null, path: ShapeGroupPath | null];
  select: [];
  selectionChange: [id: string | null];
  objectSelectionChange: [paths: readonly ShapeGroupPath[]];
  format: [drawing: SheetGraphicDrawing | SheetFramedGraphicDrawing];
  backgroundPointer: [event: PointerEvent];
  controlChange: [id: string, value: unknown];
  clipboardCopy: [];
  chartElementSelect: [drawing: SheetChartDrawing, target: ChartFormatTarget, openPane: boolean];
}>();
const { t } = useAppI18n();
const createId = createBrowserIdFactory();
const selectedRoots = shallowRef<string[]>([]);
let selectionRevision = 0;
const selectedOwnedId = ref<string | null>(null);
const selectionFailure = ref(false);
const connectorFailure = ref(false);
const alignmentReference = ref<ShapeAlignmentReference>("selection");
const selectionEpoch = ref(0);
const rootsPreview = shallowRef<readonly SourceSheetDrawing[]>();
const rasterDensity = computed(() =>
  Math.max(
    1,
    Math.min(8, props.scale * (typeof window === "undefined" ? 1 : window.devicePixelRatio || 1)),
  ),
);
const layerElement = ref<HTMLElement>();
const selectedId = ref<string | null>(null);
watch(selectedId, (id) => emit("selectionChange", id), { flush: "sync" });
const pointEditingId = ref<string | null>(null);
const activeVertex = ref(0);
const pointRejected = ref(false);
watch(
  () => props.selectedDrawingId,
  (id) => {
    if ((id ?? null) !== selectedId.value || !selectedRoots.value.length) {
      selectedRoots.value = id ? [id] : [];
      selectedOwnedId.value = null;
      selectedId.value = id ?? null;
    }
    if (pointEditingId.value && pointEditingId.value !== id) pointEditingId.value = null;
    const sheet = props.sheet;
    if (id)
      void nextTick(() => {
        if (
          props.textEditSnapshot ||
          shapeTextMenu.value ||
          props.sheet !== sheet ||
          props.selectedDrawingId !== id ||
          selectedId.value !== id
        )
          return;
        const element = [
          ...(layerElement.value?.querySelectorAll<HTMLElement>("[data-sheet-drawing-id]") ?? []),
        ].find((item) => item.dataset.sheetDrawingId === id);
        element?.focus({ preventScroll: true });
      });
  },
  { immediate: true },
);
watch(
  () => [selectedId.value, selectedOwnedId.value],
  ([root, owned]) => {
    const id = owned ?? root,
      sheet = props.sheet;
    if (!id) return;
    void nextTick(() => {
      if (props.textEditSnapshot || shapeTextMenu.value || props.sheet !== sheet) return;
      if ((selectedOwnedId.value ?? selectedId.value) !== id) return;
      const target = [
        ...(layerElement.value?.querySelectorAll<HTMLElement>("[data-sheet-drawing-id]") ?? []),
      ].find((el) => el.dataset.sheetDrawingId === id);
      target?.focus({ preventScroll: true });
    });
  },
);
function isStandard(drawing: SheetDrawing): drawing is SheetGraphicDrawing {
  return (
    (drawing.kind === "shape" &&
      !!(drawing.shapeGeometry || drawing.shapePath || drawing.shapeStyle || drawing.shapeText)) ||
    (drawing.kind === "textBox" && !!drawing.shapeText) ||
    ((drawing.kind === "shape" || drawing.kind === "textBox") && hasContinuousView(drawing))
  );
}
const metrics = computed(() => {
  void props.revision;
  return props.metrics ?? (props.sheet ? createPictureSheetMetrics(props.sheet) : undefined);
});
const radioGroupsById = computed(() => {
  void props.revision;
  const groups = new Map<string, FormRadioGroup>();
  if (props.sheet) {
    for (const group of getFormRadioGroups(props.sheet, props.drawings, metrics.value).values())
      for (const member of group.members) groups.set(member.id, group);
  }
  return groups;
});
// Resolve the complete relation forest before any group, pane or visibility filter.
// Static documents retain their existing resolution and admission budgets.
const renderState = computed(() => {
  const connected = props.drawings.some((root) =>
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
        drawings: props.drawings,
        metrics: metrics.value,
        revision: props.revision ?? 0,
        textBoxReferenceResolver: props.textBoxReferenceResolver,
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

type DrawingProjection = {
  source: SourceSheetDrawing;
  view: SheetDrawing;
  metrics: PictureSheetMetrics | undefined;
  rect?: { x: number; y: number; width: number; height: number };
  collapsed: boolean;
  groupLeaf?: ResolvedShapeGroupLeaf;
  renderLeaf?: ResolvedShapeRenderLeaf;
};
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
  return props.drawings.flatMap((source): DrawingProjection[] => {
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
  let forest = rootsPreview.value ?? props.drawings;
  if (!rootsPreview.value && preview.value) {
    const owner = projectionById(preview.value);
    if (owner) {
      const next = candidateForView(preview.value, owner);
      forest = props.drawings.map((root) => (root === owner.source ? next : root));
    }
  }
  const text = props.textEditSnapshot;
  if (text && !text.stale && props.drawings.includes(text.root))
    forest = forest.map((root) => (root === text.root ? text.draftRoot : root));
  return forest === props.drawings
    ? base
    : resolveShapeForestForRender({
        drawings: forest,
        metrics: base.metrics,
        revision: base.revision,
        textBoxReferenceResolver: props.textBoxReferenceResolver,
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
    !!item && (!!item.renderLeaf?.connector || !!item.groupLeaf || hasShapeObjectFrame(item.source))
  );
}
function hasContinuousView(drawing: SheetDrawing): boolean {
  return (
    canonicalOwner(drawing) ||
    (!!props.pageProjection &&
      (drawing.kind === "shape" || drawing.kind === "textBox") &&
      !!metrics.value)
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
function selectRoots(ids: string[], owned: string | null = null, explicit = true) {
  if (explicit) selectionRevision++;
  selectedRoots.value = ids;
  selectedOwnedId.value = owned;
  selectedId.value = ids.at(-1) ?? null;
  pointEditingId.value = null;
  selectionFailure.value = false;
  connectorFailure.value = false;
}
function chooseDrawing(
  drawing: SheetDrawing,
  event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean },
): boolean {
  const entry = resolvedOwner(drawing);
  if (!entry) return false;
  const id = entry.source.id;
  if (
    (event.ctrlKey || event.metaKey || event.shiftKey) &&
    isShapeGroupEligibleRoot(entry.source)
  ) {
    const next = selectedRoots.value.filter((key) =>
      props.drawings.some((root) => root.id === key && isShapeGroupEligibleRoot(root)),
    );
    selectRoots(next.includes(id) ? next.filter((key) => key !== id) : [...next, id]);
    return false;
  }
  if (selectedRoots.value.length > 1 && selectedRoots.value.includes(id)) return true;
  const owned =
    entry.groupLeaf &&
    selectedRoots.value.length === 1 &&
    selectedRoots.value[0] === id &&
    selectedOwnedId.value
      ? drawing.id
      : null;
  if (
    selectedRoots.value.length !== 1 ||
    selectedRoots.value[0] !== id ||
    selectedOwnedId.value !== owned
  )
    selectRoots([id], owned);
  return true;
}
function selectChartDrawingElement(
  drawing: SheetDrawing,
  target: ChartFormatTarget,
  openPane: boolean,
): void {
  if (drawing.kind !== "chart" || !chooseDrawing(drawing, {})) return;
  emit("select");
  emit("chartElementSelect", drawing, target, openPane);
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
function drawingGeometry(drawing: SheetGraphicDrawing) {
  return getDrawingShapeGeometry(
    drawing,
    hasContinuousView(drawing),
    connectorRoute(drawing)?.geometry,
  );
}
function connectorRoute(drawing: SheetDrawing): ReadyShapeConnectorRoute | undefined {
  const connector = (displayedRenderPass.value ?? renderPass.value)?.getLeaf(drawing.id)?.connector;
  return connector?.status === "ready" ? connector.route : undefined;
}
function connectorBoundState(drawing: SheetDrawing): readonly [boolean, boolean] | undefined {
  const connector = displayedRenderPass.value?.getLeaf(drawing.id)?.connector;
  return connector?.status === "ready"
    ? [connector.connection.begin.kind === "site", connector.connection.end.kind === "site"]
    : undefined;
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
  return !!source && !props.readOnly && (!props.sheet || canEditShapeObject(props.sheet, source));
}
function viewLayout(drawing: SheetDrawing): SheetViewportLayout {
  const resolved = projectionById(drawing);
  return resolved && hasContinuousView(drawing) && resolved.metrics
    ? shapeViewLayout(props.layout, resolved.metrics)
    : props.layout;
}
function moveView(drawing: SheetDrawing, delta: { x: number; y: number }) {
  const resolved = resolvedOwner(drawing);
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
  return moveFloatingImageBy(drawing, delta, viewLayout(drawing));
}
function resizeView(
  drawing: SheetDrawing,
  direction: FloatingImageResizeDirection,
  delta: { x: number; y: number },
  shift: boolean,
) {
  const resolved = resolvedOwner(drawing);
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
  return isStandard(drawing)
    ? resizeStandardShapeBy(drawing, direction, delta, viewLayout(drawing), shift)
    : resizeFloatingImageBy(drawing, direction, delta, viewLayout(drawing), {
        minSize: 16,
        maxSize: 16384,
        preserveAspectRatio: direction.length === 2 && shift,
      });
}
const drawingGuides = shallowRef<readonly SmartGuideLine[]>([]);
const detailedPresentations = new Map<string, ShapeDetailedPresentation>();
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
type DrawingFragment = FloatingImageViewportFragment & {
  drawing: SheetDrawing;
  standard: boolean;
  pageKey?: string;
  pageClip?: FloatingImageViewportFragment["rect"];
  connectorRoute?: ReadyShapeConnectorRoute;
  renderPass?: ResolvedShapeForestForRender;
};
const preview = shallowRef<SheetDrawing>();
let session: PointerSession | undefined;
function passIsCurrent(pass: ResolvedShapeForestForRender | undefined): boolean {
  if (!pass) return true;
  try {
    const base = renderPass.value;
    base?.assertCurrent(props.drawings, metrics.value!, props.revision ?? 0);
    if (pass !== displayedRenderPass.value) return false;
    pass.assertCurrent(pass.sourceForest, metrics.value!, props.revision ?? 0);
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
      revision: props.revision ?? 0,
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
        drawings: props.drawings.map((root) => (root === owner.source ? candidate : root)),
        metrics: metrics.value!,
        revision: props.revision ?? 0,
      });
    }
    preview.value = next;
  } catch {
    preview.value = undefined;
    selectionFailure.value = true;
  }
}
type GroupPaintEntry = {
  source: ShapeGroupDrawing;
  displayed: ShapeGroupDrawing;
  metrics: PictureSheetMetrics;
  stackIndex: number;
  renderPass?: ResolvedShapeForestForRender;
};
const visibleNodeIds = computed(() =>
  getVisibleShapeNodeIds(
    displayedRenderPass.value?.sourceForest ?? rootsPreview.value ?? props.drawings,
  ),
);
const groupPaintEntries = computed<GroupPaintEntry[]>(() => {
  if (renderUnavailable.value) return [];
  const m = metrics.value;
  if (!m) return [];
  const pass = displayedRenderPass.value;
  return props.drawings.flatMap((source, stackIndex) => {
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
        props.drawings.findIndex((root) => root === source),
      ) *
        3 +
      1,
  };
}
function groupHit(entry: GroupPaintEntry, fragment: ShapeGroupFrameFragment, event: MouseEvent) {
  const result = groupPresentations.get(entry.source.id);
  if (
    !result ||
    result.sourceRoot !== entry.displayed ||
    result.metrics !== entry.metrics ||
    result.renderPass !== entry.renderPass ||
    !passIsCurrent(entry.renderPass)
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
      sourceOwner(candidate.drawing) === entry.source &&
      candidate.paneId === fragment.paneId &&
      candidate.pageKey === fragment.pageKey,
  );
}
function startGroupPixels(
  entry: GroupPaintEntry,
  fragment: ShapeGroupFrameFragment,
  event: PointerEvent,
): void {
  if (!finishCanvasText()) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const hit = groupHit(entry, fragment, event);
  if (!hit) {
    if (event.target instanceof Element && event.target.closest('[role="status"]'))
      startGroupFrame(entry.source, fragment, event);
    else emit("backgroundPointer", event);
    return;
  }
  if (hit.kind === "owner" && (event.ctrlKey || event.metaKey || event.shiftKey)) {
    event.preventDefault();
    event.stopPropagation();
    const selected = selectedRoots.value.filter((id) =>
      props.drawings.some((root) => root.id === id && isShapeGroupEligibleRoot(root)),
    );
    selectRoots(
      selected.includes(entry.source.id)
        ? selected.filter((id) => id !== entry.source.id)
        : [...selected, entry.source.id],
    );
    emit("select");
    return;
  }
  if (hit.kind === "leaf") {
    const target = groupLeafFragment(entry, fragment, hit.path.at(-1)!);
    if (target) start(target, event);
    return;
  }
  startGroupFrame(entry.source, fragment, event, undefined, "move", hit.path);
}
function editGroupPixels(
  entry: GroupPaintEntry,
  fragment: ShapeGroupFrameFragment,
  event: MouseEvent,
): void {
  const hit = groupHit(entry, fragment, event);
  if (!hit) return;
  if (hit.kind === "owner") formatGroup(entry.source, hit.path);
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
    if (target) shapeContext(target, event);
  } else {
    groupClipboardContext(entry.source, hit.path, event);
  }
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
      const projected =
        props.pageProjection &&
        standard &&
        resolved?.metrics &&
        (drawing.kind === "shape" || drawing.kind === "textBox")
          ? getShapePageFragments(
              paintDrawing as SheetGraphicDrawing,
              props.layout,
              props.pageProjection,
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
const formatTarget = computed(() => {
  const visible = fragments.value.filter(
    (f) =>
      isSelectedView(f.drawing) &&
      selectedRoots.value.length === 1 &&
      (!projectionById(f.drawing)?.groupLeaf ||
        (selectedOwnedId.value === f.drawing.id &&
          !!projectionById(f.drawing)?.renderLeaf?.connector)) &&
      (f.drawing.kind === "shape" || f.drawing.kind === "textBox") &&
      f.drawing.id !== pointEditingId.value,
  );
  return visible.sort(
    (a, b) =>
      b.clippedRect.width * b.clippedRect.height - a.clippedRect.width * a.clippedRect.height,
  )[0];
});
const formatTriggerStyle = computed(() => {
  const f = formatTarget.value;
  if (!f) return {};
  const clip = f.pageClip ?? props.layout.panes[f.paneId].clip;
  return {
    left: `${Math.max(clip.x + 4, Math.min(clip.x + clip.width - 32, f.rect.x + f.rect.width + 12))}px`,
    top: `${Math.max(clip.y + 4, Math.min(clip.y + clip.height - 32, f.rect.y))}px`,
  };
});
function formatSelected() {
  const d = formatTarget.value?.drawing;
  if (d && projectionById(d)?.renderLeaf?.connector) {
    formatConnector(d);
    return;
  }
  if (
    (d?.kind === "shape" || d?.kind === "textBox") &&
    canChange(d) &&
    legacyDrawings.value.find((item) => item.id === d.id) === d
  ) {
    const source = sourceOwner(d);
    if (source && (source.kind === "shape" || source.kind === "textBox")) emit("format", source);
  }
}
function beginCanvasText(drawing: SheetDrawing, selection: "all" | "end", text?: string): boolean {
  if (
    !props.startTextEdit ||
    !visibleNodeIds.value.has(drawing.id) ||
    !canChange(drawing) ||
    (drawing.kind !== "shape" && drawing.kind !== "textBox") ||
    projectionById(drawing)?.renderLeaf?.connector
  )
    return false;
  const owner = projectionById(drawing),
    source = sourceOwner(drawing);
  if (!owner || !source || legacyDrawings.value.find((item) => item.id === drawing.id) !== drawing)
    return false;
  if (drawing.kind === "textBox" && drawing.textReference)
    return props.openTextBoxReference?.(source, owner.groupLeaf?.path) === true;
  selectRoots([source.id], owner.groupLeaf ? drawing.id : null);
  pointEditingId.value = null;
  session?.cancel();
  if (
    !props.startTextEdit({
      root: source,
      path: owner.groupLeaf?.path,
      selection,
      ...(text !== undefined ? { text } : {}),
    })
  )
    return false;
  emit("select");
  return true;
}
const equationEditorFragmentKey = computed(() => {
  const state = props.equationEditSnapshot;
  if (!state || !props.equationEditCallbacks?.isActive()) return;
  const candidate = fragments.value
    .filter((f) => f.drawing.id === state.ownerId && sourceOwner(f.drawing) === state.root)
    .sort(
      (a, b) =>
        b.clippedRect.width * b.clippedRect.height - a.clippedRect.width * a.clippedRect.height,
    )[0];
  return candidate && `${candidate.drawing.id}-${candidate.pageKey ?? candidate.paneId}`;
});
function textDraftPaintView(
  drawing: SheetGraphicDrawing | undefined,
): SheetGraphicDrawing | undefined {
  const state = props.textEditSnapshot;
  return state &&
    !state.stale &&
    drawing &&
    state.sourceId === drawing.id &&
    sourceOwner(drawing) === state.root
    ? state.draftView
    : drawing;
}
function equationPaintView(drawing: SheetDrawing): SheetDrawing {
  const state = props.equationEditSnapshot;
  return state && drawing.id === state.ownerId && sourceOwner(drawing) === state.root
    ? state.view
    : drawing;
}
const canvasTextEditor = ref<InstanceType<typeof ShapeCanvasTextEditor>>();
const canvasTextPlacement = computed(() => {
  const state = props.textEditSnapshot;
  if (!state || !visibleNodeIds.value.has(state.sourceId)) return;
  const candidates = fragments.value.filter(
    (f) => f.drawing.id === state.sourceId && sourceOwner(f.drawing) === state.root,
  );
  const fragment = candidates.sort(
    (a, b) =>
      b.clippedRect.width * b.clippedRect.height - a.clippedRect.width * a.clippedRect.height,
  )[0];
  const pane = Object.values(props.layout.panes).sort(
    (a, b) => b.clip.width * b.clip.height - a.clip.width * a.clip.height,
  )[0];
  const clip =
    fragment?.pageClip ?? (fragment ? props.layout.panes[fragment.paneId].clip : pane?.clip);
  if (!clip) return;
  const placement = fragment && shapeTextEditorPlacement(state.draftView, fragment);
  return {
    clip: {
      left: `${clip.x}px`,
      top: `${clip.y}px`,
      width: `${clip.width}px`,
      height: `${clip.height}px`,
    },
    frame: placement
      ? {
          ...placement.frame,
          left: `${fragment!.rect.x - clip.x}px`,
          top: `${fragment!.rect.y - clip.y}px`,
        }
      : {
          left: "16px",
          top: "16px",
          width: `${Math.max(80, Math.min(420, clip.width - 32))}px`,
          height: "160px",
        },
    input: placement?.input ?? { left: "0px", top: "0px", width: "100%", height: "100%" },
  };
});
function restoreCanvasTextObjectFocus(id: string, sheet: Sheet | undefined): void {
  void nextTick(() => {
    if (props.sheet !== sheet || props.textEditSnapshot) return;
    Array.from(layerElement.value?.querySelectorAll<HTMLElement>("[data-sheet-drawing-id]") ?? [])
      .find((element) => element.dataset.sheetDrawingId === id)
      ?.focus({ preventScroll: true });
  });
}
function finishCanvasText(restoreObjectFocus = false): boolean {
  const state = props.textEditSnapshot,
    callbacks = props.textEditCallbacks;
  if (!state) return true;
  if (callbacks && !callbacks.isActive()) return true;
  if (!callbacks || callbacks.sessionId !== state.sessionId || !callbacks.commit()) {
    void nextTick(() => canvasTextEditor.value?.focus());
    return false;
  }
  if (restoreObjectFocus) restoreCanvasTextObjectFocus(state.sourceId, props.sheet);
  return true;
}
const canvasTextOwnerActions = computed(() => {
  const state = props.textEditSnapshot,
    callbacks = props.textEditCallbacks,
    sheet = props.sheet;
  const current = () =>
    !!state &&
    !!callbacks &&
    callbacks.isActive() &&
    props.sheet === sheet &&
    props.textEditCallbacks === callbacks &&
    props.textEditSnapshot?.sessionId === state.sessionId &&
    callbacks.sessionId === state.sessionId;
  const finish = (restoreFocus: boolean): boolean => {
    if (!current() || !state || !callbacks) return false;
    if (!callbacks.commit()) {
      void nextTick(() => canvasTextEditor.value?.focus());
      return false;
    }
    if (restoreFocus) restoreCanvasTextObjectFocus(state.sourceId, sheet);
    return true;
  };
  return {
    commit: () => finish(true),
    escape: () => finish(true),
    blur: () => finish(false),
    cancel: () => {
      if (current() && state && callbacks?.cancel())
        restoreCanvasTextObjectFocus(state.sourceId, sheet);
    },
  };
});
function hideCanvasText(drawing: SheetDrawing): boolean {
  const state = props.textEditSnapshot;
  return (
    !!state && !state.stale && state.sourceId === drawing.id && sourceOwner(drawing) === state.root
  );
}
function formatConnector(drawing: SheetDrawing): boolean {
  const pass = renderPass.value,
    leaf = pass?.getLeaf(drawing.id);
  if (
    !pass ||
    leaf?.connector?.status !== "ready" ||
    !canChange(drawing) ||
    legacyDrawings.value.find((item) => item.id === drawing.id) !== drawing
  )
    return false;
  try {
    pass.assertCurrent(props.drawings, metrics.value!, props.revision ?? 0);
    selectRoots([leaf.sourceRoot.id], leaf.path.length > 1 ? drawing.id : null);
    if (isShapeGroupDrawing(leaf.sourceRoot)) emit("formatGroup", leaf.sourceRoot, leaf.path);
    else if (leaf.sourceRoot.kind === "shape") emit("format", leaf.sourceRoot);
    else return false;
    connectorFailure.value = false;
    return true;
  } catch {
    connectorFailure.value = true;
    return false;
  }
}
function commitUpdate(next: SheetDrawing, owner: SheetDrawing): boolean {
  if (projectionById(owner)?.renderLeaf?.connector) {
    connectorFailure.value = true;
    return false;
  }
  if (
    !canChange(owner) ||
    legacyDrawings.value.find((item) => item.id === owner.id) !== owner ||
    (isStandard(next) && !drawingGeometry(next))
  )
    return false;
  if (next === owner) {
    pointRejected.value = false;
    return true;
  }
  let accepted = false;
  try {
    const resolved = resolvedOwner(owner);
    const source = resolved?.source;
    if (!source) return false;
    const pass = renderPass.value;
    pass?.assertCurrent(props.drawings, metrics.value!, props.revision ?? 0);
    const candidate = candidateForView(next, resolved!);
    if (pass)
      resolveShapeForestForRender({
        drawings: props.drawings.map((root) => (root === source ? candidate : root)),
        metrics: pass.metrics,
        revision: pass.revision,
      });
    if (props.applyUpdate) accepted = props.applyUpdate(candidate, source) === true;
    else {
      emit("update", candidate);
      accepted = true;
    }
  } catch {
    accepted = false;
  }
  if (pointEditingId.value === owner.id) pointRejected.value = !accepted;
  return accepted;
}
const selectionKey = computed(
  () =>
    `${props.sheet?.id ?? "sheet"}:${props.revision ?? 0}:${selectionEpoch.value}:${selectedRoots.value.join("|")}:${selectedOwnedId.value ?? ""}`,
);
const selectionDisabled = computed(
  () =>
    renderUnavailable.value ||
    !props.applyCollection ||
    !metrics.value ||
    props.readOnly ||
    (selectedOwnedId.value !== null && !visibleNodeIds.value.has(selectedOwnedId.value)) ||
    selectedRoots.value.some((id) => {
      const root = props.drawings.find((d) => d.id === id);
      return (
        !root ||
        !visibleNodeIds.value.has(id) ||
        !isShapeGroupEligibleRoot(root) ||
        (!!props.sheet && !canEditShapeObject(props.sheet, root))
      );
    }),
);
function objectSelectionPaths(): ShapeGroupPath[] {
  if (selectedRoots.value.length === 1 && selectedOwnedId.value) {
    const root = props.drawings.find((node) => node.id === selectedRoots.value[0]);
    if (root && isShapeGroupDrawing(root)) {
      const visit = traverseShapeGroup(root).find(({ node }) => node.id === selectedOwnedId.value);
      if (visit) return [[...visit.path]];
    }
  }
  return selectedRoots.value
    .filter((id) =>
      props.drawings.some((node) => node.id === id && isDrawingClipboardEligibleRoot(node)),
    )
    .map((id) => [id]);
}
watch(
  [() => props.sheet, () => JSON.stringify(objectSelectionPaths())],
  () => emit("objectSelectionChange", objectSelectionPaths()),
  { immediate: true, flush: "post" },
);
function selectObjectPaths(pathValues: readonly ShapeGroupPath[]): boolean {
  if (!finishCanvasText() || props.readOnly) return false;
  try {
    const paths = readShapeObjectControlPaths(pathValues);
    const roots = paths.map((path) => props.drawings.find((node) => node.id === path[0]));
    if (
      roots.some(
        (root) =>
          !root ||
          !isDrawingClipboardEligibleRoot(root) ||
          (props.sheet && !canEditShapeObject(props.sheet, root)),
      )
    )
      return false;
    if (paths.some((path) => path.length > 1)) {
      if (paths.length !== 1 || !isShapeGroupDrawing(roots[0]!)) return false;
      const target = traverseShapeGroup(roots[0]!).find(
        ({ path }) => JSON.stringify(path) === JSON.stringify(paths[0]),
      );
      if (!target) return false;
      selectRoots([roots[0]!.id], target.node.id);
    } else selectRoots(roots.map((root) => root!.id));
    emit("select");
    return true;
  } catch {
    return false;
  }
}
defineExpose({
  selectObjectPaths,
  getObjectSelectionPaths: objectSelectionPaths,
  getObjectSelectionRevision: () => selectionRevision,
});
const groupFragments = computed(() => {
  if (
    renderUnavailable.value ||
    (selectedOwnedId.value && !visibleNodeIds.value.has(selectedOwnedId.value))
  )
    return [];
  const m = metrics.value;
  if (!m) return [];
  return props.drawings.flatMap((source) => {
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
        ? getShapeGroupFrameFragments(owner.layout, props.layout, m, props.pageProjection).map(
            (fragment) => ({ source, owner, layout: owner.layout!, fragment }),
          )
        : [],
    );
  });
});
watch(
  () => [selectedRoots.value, selectedOwnedId.value, props.drawings] as const,
  () => {
    const root =
      selectedRoots.value.length === 1
        ? props.drawings.find((d) => d.id === selectedRoots.value[0])
        : undefined;
    if (renderUnavailable.value || !root || !isShapeGroupDrawing(root) || !metrics.value) {
      emit("groupSelectionChange", null, null);
      return;
    }
    const projection = groupProjection(root, metrics.value);
    const node = selectedOwnedId.value
      ? [...projection.owners, ...projection.leaves].find(
          (n) => n.sourceNode.id === selectedOwnedId.value,
        )
      : projection.owners[0];
    emit("groupSelectionChange", root.id, node?.path ?? null);
  },
  { flush: "sync" },
);
const toolbarAnchor = computed<FloatingReference | null>(() => {
  if (
    selectedRoots.value.length < 2 ||
    !layerElement.value ||
    selectedRoots.value.some((id) => !visibleNodeIds.value.has(id))
  )
    return null;
  const visible = [
    ...fragments.value
      .filter((f) => selectedRoots.value.includes(projectionById(f.drawing)?.source.id ?? ""))
      .map((f) => f.clippedRect),
    ...groupFragments.value.map((f) => f.fragment.clippedRect),
  ];
  if (!visible.length) return null;
  const x = Math.min(...visible.map((f) => f.x)),
    y = Math.min(...visible.map((f) => f.y));
  const right = Math.max(...visible.map((f) => f.x + f.width)),
    bottom = Math.max(...visible.map((f) => f.y + f.height));
  return {
    contextElement: layerElement.value,
    getBoundingClientRect: () => {
      const host = layerElement.value?.getBoundingClientRect();
      const left = (host?.left ?? 0) + x * props.scale,
        top = (host?.top ?? 0) + y * props.scale;
      return new DOMRect(left, top, (right - x) * props.scale, (bottom - y) * props.scale);
    },
  };
});
const {
  runSelectionPlan,
  alignSelected,
  equalizeSelected,
  formatGroup,
  groupSelected,
  ungroupSelected,
  deleteSelected,
  rotateRootSelection,
  startRootGesture,
  startGroupFrame,
  groupKeydown,
} = useDrawingSelectionOperations({
  getDrawings: () => props.drawings,
  getSheet: () => props.sheet,
  getRevision: () => props.revision,
  getLayout: () => props.layout,
  getPageProjection: () => props.pageProjection,
  getScale: () => props.scale,
  getApplyCollection: () => props.applyCollection,
  metrics,
  renderPass,
  resolvedDrawings,
  legacyDrawings,
  selectedRoots,
  selectedOwnedId,
  selectionKey,
  selectionDisabled,
  selectionFailure,
  connectorFailure,
  alignmentReference,
  rootsPreview,
  pointEditingId,
  layerElement,
  createId,
  groupNameLabel: () => t("drawing.groupName"),
  selectRoots,
  setRootsPreview,
  groupProjection,
  groupContainer,
  viewportPoint,
  finishCanvasText: () => finishCanvasText(),
  formatConnector,
  setPointerSession: (next) => {
    session = next;
  },
  cancelPointerSession: () => {
    session?.cancel();
  },
  onFormatGroup: (source, path) => emit("formatGroup", source, path),
  onSelect: () => emit("select"),
});
watch(
  () => [
    props.drawings,
    props.sheet,
    props.revision,
    metrics.value,
    props.layout,
    props.pageProjection,
    props.scale,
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
function viewportPoint(event: { clientX: number; clientY: number }): {
  x: number;
  y: number;
} {
  const bounds = layerElement.value?.getBoundingClientRect();
  return {
    x: (event.clientX - (bounds?.left ?? 0)) / props.scale,
    y: (event.clientY - (bounds?.top ?? 0)) / props.scale,
  };
}
function hits(fragment: DrawingFragment, event: MouseEvent): boolean {
  if (!passIsCurrent(fragment.renderPass)) return false;
  const composed = groupPaintEntry(fragment.drawing);
  if (composed) {
    const result = groupPresentations.get(composed.source.id);
    if (
      !result ||
      result.sourceRoot !== composed.displayed ||
      result.renderPass !== composed.renderPass ||
      !passIsCurrent(composed.renderPass)
    )
      return false;
    const displayedLeaf = composed.renderPass?.getLeaf(fragment.drawing.id);
    const rect =
      displayedLeaf?.connector?.status === "ready"
        ? displayedLeaf.connector.route.paintLayout.rect
        : (displayedLeaf?.carrierLeaf?.layout?.rect ?? resolvedOwner(fragment.drawing)?.rect);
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
  if (!isStandard(fragment.drawing)) return false;
  const shape = drawingGeometry(fragment.drawing);
  if (!shape) return event.target instanceof Element && !!event.target.closest('[role="status"]');
  if (
    hasContinuousView(fragment.drawing) &&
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
      detailedPresentations.get(`${fragment.drawing.id}:${fragment.pageKey ?? fragment.paneId}`),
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
const connectorSites = shallowRef<readonly ShapeConnectorSiteCandidate[]>([]);
const connectorSitePorts = computed(() => {
  const m = metrics.value;
  if (!m) return [];
  return connectorSites.value.flatMap((site) => {
    if (!visibleNodeIds.value.has(site.targetId)) return [];
    if (props.pageProjection) {
      const projected = projectShapePointToViewport(
        site.position,
        props.layout,
        props.pageProjection,
        m,
      );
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
    return (Object.keys(props.layout.panes) as DrawingFragment["paneId"][]).flatMap((paneId) => {
      const translation = getPicturePaneTranslation(paneId, props.layout);
      const point = { x: site.position.x + translation.x, y: site.position.y + translation.y };
      const clip = props.layout.panes[paneId].clip;
      return point.x >= clip.x &&
        point.x < clip.x + clip.width &&
        point.y >= clip.y &&
        point.y < clip.y + clip.height
        ? [{ site, point, key: `${site.targetId}:${site.siteIndex}:${paneId}` }]
        : [];
    });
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
const { connectorEditSource, commitConnectorPlan, startConnectorGesture } =
  useDrawingConnectorGestures({
    getDrawings: () => props.drawings,
    getSheet: () => props.sheet,
    getRevision: () => props.revision,
    getLayout: () => props.layout,
    getPageProjection: () => props.pageProjection,
    getScale: () => props.scale,
    getApplyCollection: () => props.applyCollection,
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
    canChange,
    setRootsPreview,
    viewportPoint,
    setPointerSession: (next) => {
      session = next;
    },
    cancelPointerSession: () => {
      session?.cancel();
    },
  });
function start(
  fragment: DrawingFragment,
  event: PointerEvent,
  direction?: FloatingImageResizeDirection,
  mode: "move" | "rotate" | "adjust" | "text-warp-adjust" | "endpoint" | "point" = "move",
  index?: number,
  freePoint?: FreeShapePointDescriptor,
): void {
  if (
    props.equationEditSnapshot &&
    props.equationEditCallbacks?.isActive() &&
    !props.equationEditCallbacks.commit()
  ) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (props.textEditSnapshot && !finishCanvasText()) {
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
    emit("backgroundPointer", event);
    return;
  }
  const maySelectMember =
    !!resolvedOwner(drawing)?.groupLeaf &&
    selectedRoots.value.length === 1 &&
    selectedRoots.value[0] === sourceOwner(drawing)?.id &&
    !selectedOwnedId.value;
  event.stopPropagation();
  if (!direction && mode === "move" && !chooseDrawing(drawing, event)) {
    event.preventDefault();
    emit("select");
    return;
  }
  const nativeChartMove =
    drawing.kind === "chart" &&
    !direction &&
    mode === "move" &&
    selectedRoots.value.length <= 1 &&
    !projectionById(drawing)?.groupLeaf;
  // Chromium's chart renderer consumes compatibility mouse down/up. Cancelling
  // pointerdown suppresses those events even when capture itself is deferred.
  if (!nativeChartMove) event.preventDefault();
  emit("select");
  (event.currentTarget as HTMLElement)?.focus?.();
  if (!canChange(drawing)) return;
  const connector = projectionById(drawing)?.renderLeaf?.connector;
  if (connector && (direction || !["move", "endpoint", "adjust"].includes(mode))) {
    connectorFailure.value = true;
    return;
  }
  if (
    connector &&
    selectedRoots.value.length === 1 &&
    (!projectionById(drawing)?.groupLeaf || selectedOwnedId.value === drawing.id)
  ) {
    startConnectorGesture(fragment, event, mode as "move" | "endpoint" | "adjust", index);
    return;
  }
  if (
    (selectedRoots.value.length > 1 ||
      (projectionById(drawing)?.groupLeaf && !selectedOwnedId.value)) &&
    (mode === "move" || mode === "rotate")
  ) {
    startRootGesture(
      projectionById(drawing)!.source.id,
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
      pass?.assertCurrent(props.drawings, metrics.value!, props.revision ?? 0);
      return true;
    } catch {
      return false;
    }
  };
  const sheet = props.sheet,
    revision = props.revision,
    layout = props.layout,
    currentLayout = viewLayout(drawing),
    currentMetrics = metrics.value,
    currentProjection = props.pageProjection,
    projection = fragment.pageKey ? currentProjection : undefined,
    scale = props.scale;
  const valid = () =>
    gestureKey === selectionKey.value &&
    canChange(drawing) &&
    (mode !== "point" || pointEditingId.value === drawing.id) &&
    props.sheet === sheet &&
    props.revision === revision &&
    props.layout === layout &&
    props.pageProjection === currentProjection &&
    metrics.value === currentMetrics &&
    props.scale === scale &&
    current() &&
    legacyDrawings.value.find((item) => item.id === drawing.id) === owner;
  const gesturePoint = (next: MouseEvent) =>
    projection
      ? shapePagePointFromViewport(viewportPoint(next), layout, projection, currentMetrics!)?.point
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
    isStandard(drawing) && mode === "endpoint" && (index === 0 || index === 1)
      ? getShapeLineLocalEndpoints(drawing)?.[index]
      : undefined;
  const freePosition =
    isStandard(drawing) && mode === "point" && freePoint
      ? listFreeShapePoints(drawing).find(
          (p) => p.commandIndex === freePoint.commandIndex && p.role === freePoint.role,
        )?.position
      : undefined;
  const freeOrigin =
    freePosition && isStandard(drawing)
      ? pictureFrameLocalToWorld(
          referenceRect,
          drawing.rotation,
          standardShapeFlipPoint(drawing, freePosition),
        )
      : undefined;
  const endpointOrigin =
    endpoint && isStandard(drawing)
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
    if (isStandard(drawing) && mode === "rotate") {
      let rotation =
        drawing.rotation +
        ((Math.atan2(target.y - center.y, target.x - center.x) - initialAngle) * 180) / Math.PI;
      if (point.shiftKey) rotation = Math.round(rotation / 15) * 15;
      rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
      nextView = { ...drawing, rotation };
    } else if (
      isStandard(drawing) &&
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
        pointEditOptions(drawing),
      );
    } else if (isStandard(drawing) && mode === "point" && freePoint && freeOrigin) {
      nextView = moveFreeShapePoint(
        drawing,
        freePoint,
        {
          x: freeOrigin.x + delta.x - paneTranslation.x,
          y: freeOrigin.y + delta.y - paneTranslation.y,
        },
        currentLayout,
        pointEditOptions(drawing),
      );
    } else if (isStandard(drawing) && mode === "text-warp-adjust" && index !== undefined) {
      nextView = moveDrawingShapeTextWarpAdjustment(
        drawing,
        index,
        standardShapeWorldToLocal(referenceRect, drawing.rotation, target),
      );
    } else if (isStandard(drawing) && mode === "adjust" && index !== undefined) {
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
    setViewPreview(nextView);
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
    (!canChange(fragment.drawing) && fragment.drawing.kind !== "attachment") ||
    !hits(fragment, event)
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  if (projectionById(fragment.drawing)?.renderLeaf?.connector) {
    formatConnector(fragment.drawing);
    return;
  }
  if (isStandard(fragment.drawing) && fragment.drawing.shapePath) {
    selectRoots(
      [sourceOwner(fragment.drawing)!.id],
      resolvedOwner(fragment.drawing)?.groupLeaf ? fragment.drawing.id : null,
    );
    pointEditingId.value = fragment.drawing.id;
    activeVertex.value = 0;
    emit("select");
  } else {
    if (beginCanvasText(fragment.drawing, "end")) return;
    const source = sourceOwner(fragment.drawing);
    const owned = resolvedOwner(fragment.drawing)?.groupLeaf;
    if (owned) emit("editOwned", owned.sourceRoot, owned.path);
    else if (source) emit("edit", source);
  }
}
function pointContext(fragment: DrawingFragment, event: MouseEvent): void {
  if (
    !isStandard(fragment.drawing) ||
    !fragment.drawing.shapePath ||
    !canChange(fragment.drawing) ||
    legacyDrawings.value.find((item) => item.id === fragment.drawing.id) !== fragment.drawing ||
    !hits(fragment, event)
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  selectRoots(
    [sourceOwner(fragment.drawing)!.id],
    resolvedOwner(fragment.drawing)?.groupLeaf ? fragment.drawing.id : null,
  );
  pointEditingId.value = fragment.drawing.id;
  activeVertex.value = 0;
  emit("select");
}
const shapeTextMenuSurface = ref<InstanceType<typeof MenuSurface> | null>(null);
const { shapeTextMenu, shapeTextMenuStyles, groupClipboardContext, shapeContext } =
  useDrawingContextMenus({
    getDrawings: () => props.drawings,
    getSheet: () => props.sheet,
    getRevision: () => props.revision,
    isReadOnly: () => Boolean(props.readOnly),
    metrics,
    selectionKey,
    selectedRoots,
    selectedOwnedId,
    selectionFailure,
    pointEditingId,
    activeVertex,
    shapeTextMenuSurface,
    legacyDrawings,
    getCopyObjects: () => props.copyObjects,
    getCutObjects: () => props.cutObjects,
    getPasteObjects: () => props.pasteObjects,
    canPasteObjects: () => props.canPasteObjects === true,
    hasStartTextEdit: () => Boolean(props.startTextEdit),
    getOpenTextBoxReference: () => props.openTextBoxReference,
    selectRoots,
    objectSelectionPaths,
    sourceOwner,
    resolvedOwner,
    projectionById,
    canChange,
    hits,
    finishCanvasText,
    beginCanvasText,
    formatConnector,
    formatGroup,
    pointContext,
    onEdit: (drawing) => emit("edit", drawing),
    onEditOwned: (root, path) => emit("editOwned", root, path),
    onFormat: (drawing) => emit("format", drawing),
    onFormatChart: (drawing) => emit("chartElementSelect", drawing, { kind: "chart" }, true),
    onFormatGroup: (root, path) => emit("formatGroup", root, path),
    onUngroup: (root, path) => {
      ungroupSelected(root, path);
      return true;
    },
    onReorder: (rootId, direction) => {
      if (props.readOnly || !props.applyCollection) return false;
      const index = props.drawings.findIndex((item) => item.id === rootId);
      if (index < 0 || props.drawings.length < 2) return false;
      const nextIndex =
        direction === "front"
          ? props.drawings.length - 1
          : direction === "back"
            ? 0
            : direction === "forward"
              ? Math.min(props.drawings.length - 1, index + 1)
              : Math.max(0, index - 1);
      if (nextIndex === index) return false;
      const next = [...props.drawings];
      const [moved] = next.splice(index, 1);
      next.splice(nextIndex, 0, moved!);
      return props.applyCollection(next, props.drawings, metrics.value);
    },
    onDelete: (rootId) => emit("delete", rootId),
    onSelect: () => emit("select"),
  });

function cloneDrawingForDuplicate(drawing: SourceSheetDrawing): SourceSheetDrawing {
  const clone = structuredClone(drawing);
  clone.id = createId(drawing.kind);
  if (isShapeGroupDrawing(clone)) {
    const remapChild = (
      child: ShapeGroupDrawing["members"][number],
    ): ShapeGroupDrawing["members"][number] =>
      child.kind === "shapeGroup"
        ? { ...child, id: createId("shapeGroup"), members: child.members.map(remapChild) }
        : { ...child, id: createId(child.kind) };
    return {
      ...clone,
      members: clone.members.map(remapChild),
    };
  }
  return clone;
}

function duplicateSelected(): void {
  if (props.readOnly || !props.applyCollection || !selectedRoots.value.length) return;
  const targets = props.drawings.filter((drawing) => selectedRoots.value.includes(drawing.id));
  if (
    !targets.length ||
    !targets.every((target) =>
      props.sheet
        ? canEditShapeObject(props.sheet, target)
        : !(hasShapeObjectFrame(target) && getShapeObjectProperties(target.shapeProperties).locked),
    )
  )
    return;
  const currentMetrics = metrics.value;
  const clones = targets.map((target) => {
    const cloned = cloneDrawingForDuplicate(target);
    if (isShapeGroupEligibleRoot(cloned) && currentMetrics) {
      const moved = moveSelectedShapeRoots([cloned], [cloned.id], { x: 16, y: 16 }, currentMetrics);
      return moved[0] ?? cloned;
    }
    if ("offsetX" in cloned && typeof cloned.offsetX === "number") {
      return { ...cloned, offsetX: cloned.offsetX + 16, offsetY: cloned.offsetY + 16 };
    }
    return cloned;
  });
  const next = [...props.drawings, ...clones];
  if (props.applyCollection(next, props.drawings, currentMetrics)) {
    selectRoots(clones.map((item) => item.id));
  }
}

const { pointHandler, keydown, freeSelectionHandlers, standardSelectionHandlers } =
  useDrawingKeyboardAndPoints({
    getDrawings: () => props.drawings,
    hasApplyCollection: () => Boolean(props.applyCollection),
    metrics,
    renderPass,
    legacyDrawings,
    fragments,
    selectionKey,
    selectedRoots,
    selectedOwnedId,
    pointEditingId,
    activeVertex,
    pointRejected,
    selectionFailure,
    connectorFailure,
    isStandard,
    isSelectedView,
    canChange,
    selectRoots,
    sourceOwner,
    resolvedOwner,
    projectionById,
    viewLayout,
    pointEditOptions,
    drawingGeometry,
    connectorEditSource,
    connectorRoute,
    commitConnectorPlan,
    commitUpdate,
    moveView,
    rotateRootSelection,
    runSelectionPlan,
    deleteSelected,
    duplicateSelected,
    formatConnector,
    beginCanvasText,
    shapeContext,
    startGesture: start,
    onEdit: (drawing) => emit("edit", drawing),
    onEditOwned: (root, path) => emit("editOwned", root, path),
    onDelete: (id) => emit("delete", id),
  });
function clearOutside(event: PointerEvent) {
  if (selectedRoots.value.length > 0 && props.ownsSelectedShapeFieldTarget?.(event.target)) return;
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
  const edit = props.textEditSnapshot;
  if (edit && ownsShapeTextEditTarget(event.target, edit.sessionId)) return;
  if (
    event.target instanceof Element &&
    !event.target.closest("[data-sheet-drawing-id]") &&
    !event.target.closest(
      '[role="dialog"],[role="menu"],[role="listbox"],[data-chart-tools-toolbar],[data-chart-format-pane],.chart-format-options-popup,.chart-element-options-popup,.chart-source-options-popup,.chart-editor-options-popup,[data-slicer-tools-toolbar],[data-ribbon-category="slicer"],[data-shape-format-pane],[data-shape-format-trigger],[data-shape-selection-toolbar],[data-shape-selection-reference-menu],[data-shape-group-selection],[data-shape-canvas-text-editor],[data-shape-canvas-text-toolbar],[data-shape-tools-toolbar],[data-shape-selection-pane]',
    )
  ) {
    selectRoots([]);
  }
}
onMounted(() => document.addEventListener("pointerdown", clearOutside));
onBeforeUnmount(() => {
  detailedPresentations.clear();
  groupPresentations.clear();
  session?.cancel();
  document.removeEventListener("pointerdown", clearOutside);
});
watch(pointEditingId, () => {
  session?.cancel();
  preview.value = undefined;
  pointRejected.value = false;
});
watch(
  () => props.readOnly,
  (value) => {
    if (value) {
      session?.cancel();
      pointEditingId.value = null;
    }
  },
);
watch(
  () => [
    props.sheet,
    props.revision,
    props.layout,
    props.scale,
    props.pageProjection,
    metrics.value,
  ],
  () => {
    session?.cancel();
    preview.value = undefined;
  },
);
watch(
  () => props.sheet,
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
    const surviving = selectedRoots.value.filter((id) => props.drawings.some((d) => d.id === id));
    if (surviving.length !== selectedRoots.value.length) selectRoots(surviving, null, false);
    if (
      selectedOwnedId.value &&
      (renderUnavailable.value ||
        (!legacyDrawings.value.some((d) => d.id === selectedOwnedId.value) &&
          !props.drawings.some(
            (d) =>
              isShapeGroupDrawing(d) &&
              metrics.value &&
              groupProjection(d, metrics.value).owners.some(
                (o) => o.sourceNode.id === selectedOwnedId.value,
              ),
          )))
    )
      selectedOwnedId.value = null;
  },
);
</script>
<template>
  <div ref="layerElement" class="sheet-drawing-layer">
    <div
      v-if="renderUnavailable"
      role="status"
      class="sheet-drawing-layer__connector-status"
      data-shape-connector-layout-unavailable
    >
      {{ t("drawing.connectorLayoutUnavailable") }}
    </div>
    <div
      v-if="connectorFailure"
      role="status"
      class="sheet-drawing-layer__point-feedback"
      data-shape-connector-operation-unavailable
    >
      {{ t("drawing.connectorOperationUnavailable") }}
    </div>
    <div
      v-for="connector in unavailableConnectors"
      :key="`connector-status-${connector.id}`"
      role="status"
      class="sheet-drawing-layer__connector-status"
      :data-shape-connector-status="connector.status"
      :data-shape-connector-id="connector.id"
      :data-shape-connector-unavailable-reason="connector.reason"
    >
      {{
        t(
          connector.status === "suspended"
            ? "drawing.connectorSuspended"
            : connector.status === "degenerate"
              ? "drawing.connectorDegenerate"
              : "drawing.connectorPresentationUnavailable",
        )
      }}
    </div>
    <span
      v-for="port in connectorSitePorts"
      :key="port.key"
      class="sheet-drawing-layer__connector-port"
      :data-shape-connector-target="port.site.targetId"
      :data-shape-connector-site="port.site.siteIndex"
      :style="{ left: `${port.point.x}px`, top: `${port.point.y}px` }"
      aria-hidden="true"
    />
    <FloatingObjectSelectionToolbar
      v-if="toolbarAnchor"
      attr-kind="shape"
      :anchor="toolbarAnchor"
      :selection-key="selectionKey"
      :count="selectedRoots.length"
      :disabled="selectionDisabled"
      :can-group="
        !!applyCollection && (!sheet?.properties.protected || !!sheet.protection?.editObjects)
      "
      :alignment-reference="alignmentReference"
      :label="t('drawing.selectionShortcuts')"
      :failure="selectionFailure ? t('drawing.collectionRejected') : undefined"
      @align="alignSelected"
      @equalize="equalizeSelected"
      @group="groupSelected"
      @reference="
        (reference, key) => {
          if (key === selectionKey) alignmentReference = reference;
        }
      "
      @dismiss="
        (key) => {
          if (key === selectionKey) selectRoots([]);
        }
      "
    />
    <div
      v-if="selectionFailure && !toolbarAnchor"
      role="status"
      class="sheet-drawing-layer__point-feedback"
      data-shape-collection-rejected
    >
      {{ t("drawing.collectionRejected") }}
    </div>
    <div
      v-if="formatTarget && canChange(formatTarget.drawing)"
      class="sheet-drawing-layer__format-position"
      :style="formatTriggerStyle"
      @pointerdown.stop
      @click.stop
    >
      <RibbonButton
        :label="t('drawing.formatShape')"
        :disabled="!canChange(formatTarget.drawing)"
        data-shape-format-trigger
        @activate="formatSelected"
      >
        <SlidersHorizontal />
      </RibbonButton>
    </div>
    <div
      v-if="pointEditingId && pointRejected"
      role="status"
      class="sheet-drawing-layer__point-feedback"
      data-free-shape-update-rejected
    >
      {{ t("drawing.pointChangeRejected") }}
    </div>
    <div
      v-for="fragment in fragments"
      :key="`${fragment.drawing.id}-${fragment.pageKey ?? fragment.paneId}`"
      class="sheet-drawing-layer__object"
      :class="{
        'is-standard': fragment.standard,
        'is-chart': fragment.drawing.kind === 'chart',
        'is-composed-group-leaf': !!groupPaintEntry(fragment.drawing),
      }"
      :data-sheet-drawing-id="fragment.drawing.id"
      :style="[fragmentStyle(fragment), drawingStackStyle(fragment.drawing)]"
      tabindex="0"
      role="group"
      :aria-label="
        (sourceOwner(fragment.drawing) && isFramedShapeDrawing(sourceOwner(fragment.drawing)!)
          ? getShapeObjectProperties(
              (sourceOwner(fragment.drawing) as SheetFramedGraphicDrawing).shapeProperties,
            ).altTitle
          : undefined) || fragment.drawing.name
      "
      :aria-description="
        sourceOwner(fragment.drawing) && isFramedShapeDrawing(sourceOwner(fragment.drawing)!)
          ? getShapeObjectProperties(
              (sourceOwner(fragment.drawing) as SheetFramedGraphicDrawing).shapeProperties,
            ).altDescription
          : undefined
      "
      @pointerdown="start(fragment, $event)"
      @dblclick="edit(fragment, $event)"
      @contextmenu="shapeContext(fragment, $event)"
      @keydown="keydown(fragment.drawing, $event)"
    >
      <div class="sheet-drawing-layer__clip">
        <div class="sheet-drawing-layer__content" :style="contentStyle(fragment)">
          <EquationCanvasEditor
            v-if="
              equationEditSnapshot &&
              equationEditCallbacks &&
              equationEditorFragmentKey ===
                `${fragment.drawing.id}-${fragment.pageKey ?? fragment.paneId}`
            "
            :snapshot="equationEditSnapshot"
            :callbacks="equationEditCallbacks"
            :hide-placeholders="equationPlaceholdersHidden"
            :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
          />
          <DrawingContent
            v-else-if="!groupPaintEntry(fragment.drawing)"
            @detailed-paint="acceptDetailedPaint(fragment, $event)"
            :change-control="(value) => emit('controlChange', fragment.drawing.id, value)"
            :select-chart-element="
              (target, openPane) => selectChartDrawingElement(fragment.drawing, target, openPane)
            "
            :drawing="equationPaintView(fragment.drawing)"
            :radio-group="
              fragment.drawing.kind === 'control' && fragment.drawing.control.type === 'radio'
                ? radioGroupsById.get(fragment.drawing.id)
                : undefined
            "
            :chart-editing="!readOnly"
            :chart-selected-element="
              chartElementSelection &&
              chartElementSelection.owner === sourceOwner(fragment.drawing) &&
              selectedDrawingId === fragment.drawing.id
                ? chartElementSelection.target
                : undefined
            "
            :paint-chart="
              chartLayoutPreview?.owner === sourceOwner(fragment.drawing)
                ? chartLayoutPreview?.chart
                : undefined
            "
            :paint-drawing="
              textDraftPaintView(displayedRenderPass?.getLeaf(fragment.drawing.id)?.paintView)
            "
            :text-reference-unavailable="
              displayedRenderPass?.getLeaf(fragment.drawing.id)?.textReference?.status ===
              'unavailable'
            "
            :hide-text="hideCanvasText(fragment.drawing)"
            :connector-route="fragment.connectorRoute"
            :legacy-hit-surface="legacyHitSurface(fragment.drawing)"
            :density="rasterDensity"
            :sheet="sheet"
            :evaluator="evaluator"
            :resolve-sheet="resolveSheet"
            :revision="revision"
            :theme="theme"
            :image-asset-urls="imageAssetUrls"
            :loading-image-asset-ids="loadingImageAssetIds"
            :missing-image-asset-ids="missingImageAssetIds"
            :locale="locale"
            :date-system="dateSystem"
          />
        </div>
      </div>
      <FreeShapePointSelection
        v-if="
          isSelectedView(fragment.drawing) &&
          pointEditingId === fragment.drawing.id &&
          canChange(fragment.drawing) &&
          isStandard(fragment.drawing) &&
          fragment.drawing.shapePath
        "
        :drawing="fragment.drawing"
        :fragment="fragment"
        :pane-clip="fragment.pageClip ?? layout.panes[fragment.paneId].clip"
        :active-vertex="activeVertex"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :handler="pointHandler(fragment.drawing)"
        v-on="freeSelectionHandlers(fragment)"
      />
      <StandardShapeSelection
        v-else-if="
          isSelectedView(fragment.drawing) &&
          canChange(fragment.drawing) &&
          isStandard(fragment.drawing)
        "
        :drawing="fragment.drawing"
        :connector-route="fragment.connectorRoute"
        :bound-endpoints="connectorBoundState(fragment.drawing)"
        :fragment="fragment"
        :pane-clip="fragment.pageClip ?? layout.panes[fragment.paneId].clip"
        v-on="standardSelectionHandlers(fragment)"
      />
      <SheetObjectSelection
        v-else-if="isSelectedView(fragment.drawing) && canChange(fragment.drawing)"
        :fragment="fragment"
        target="object"
        @resize="(direction, event) => start(fragment, event, direction)"
      />
    </div>
    <ShapeGroupDetailedContent
      v-for="entry in groupPaintEntries"
      :key="entry.source.id"
      :root="entry.displayed"
      :metrics="entry.metrics"
      :render-pass="entry.renderPass"
      :layout="layout"
      :page-projection="pageProjection"
      :density="rasterDensity"
      :theme="theme"
      :asset-urls="imageAssetUrls"
      :stack-index="entry.stackIndex"
      :editing-text-id="
        textEditSnapshot && !textEditSnapshot.stale && textEditSnapshot.root === entry.source
          ? textEditSnapshot.sourceId
          : undefined
      "
      @paint="acceptGroupPaint(entry, $event)"
      @pointerdown="(fragment, event) => startGroupPixels(entry, fragment, event)"
      @doubleclick="(fragment, event) => editGroupPixels(entry, fragment, event)"
      @contextmenu="(fragment, event) => groupPixelContext(entry, fragment, event)"
      @keydown="groupKeydown(entry.source, $event)"
    />
    <div
      v-for="item in groupFragments"
      :key="`group-${item.owner.sourceNode.id}-${item.fragment.pageKey ?? item.fragment.paneId}`"
      class="sheet-drawing-layer__group"
      :data-sheet-drawing-id="item.owner.sourceNode.id"
      :data-shape-group-id="item.owner.sourceNode.id"
      :style="[
        fragmentStyle(item.fragment),
        { zIndex: props.drawings.indexOf(item.source) * 3 + 2 },
      ]"
      tabindex="0"
      role="group"
      :aria-label="item.owner.sourceNode.name"
      @keydown="groupKeydown(item.source, $event, item.owner.path)"
    >
      <ShapeGroupSelection
        :rect="item.layout.rect"
        :rotation="item.layout.angleDeg"
        :fragment="item.fragment"
        :pane-clip="item.fragment.pageClip ?? layout.panes[item.fragment.paneId].clip"
        :show-action="
          groupFragments
            .filter((g) => g.owner.sourceNode.id === item.owner.sourceNode.id)
            .sort(
              (a, b) =>
                b.fragment.clippedRect.width * b.fragment.clippedRect.height -
                a.fragment.clippedRect.width * a.fragment.clippedRect.height,
            )[0] === item
        "
        :disabled="selectionDisabled"
        :show-handles="
          selectedOwnedId
            ? selectedOwnedId === item.owner.sourceNode.id
            : item.owner.path.length === 1
        "
        show-format
        :selection-key="selectionKey"
        :locale="locale"
        @move="
          (event) =>
            startGroupFrame(item.source, item.fragment, event, undefined, 'move', item.owner.path)
        "
        @resize="
          (direction, event) =>
            startGroupFrame(item.source, item.fragment, event, direction, 'move', item.owner.path)
        "
        @rotate="
          (event) =>
            startGroupFrame(item.source, item.fragment, event, undefined, 'rotate', item.owner.path)
        "
        @nudge-rotation="
          (degrees) =>
            runSelectionPlan(() => {
              if (item.owner.path.length === 1) return rotateRootSelection(degrees);
              const layout = groupContainer(item.source, item.owner.path, metrics!).layout!;
              const next = updateOwnedShapeContainer(
                item.source,
                item.owner.path,
                { rect: layout.rect, angleDeg: layout.angleDeg + degrees },
                metrics!,
              );
              return drawings.map((d) => (d === item.source ? next : d));
            })
        "
        @ungroup="ungroupSelected(item.source, item.owner.path)"
        @format="formatGroup(item.source, item.owner.path)"
      />
    </div>
    <Teleport to="body">
      <MenuSurface
        v-if="shapeTextMenu"
        ref="shapeTextMenuSurface"
        :style="shapeTextMenuStyles"
        :label="
          t(
            shapeTextMenu.kind === 'control'
              ? 'control.title'
              : shapeTextMenu.kind === 'chart'
                ? 'drawing.chartActions'
                : 'drawing.shapeActions',
          )
        "
      >
        <MenuItem v-if="shapeTextMenu.actions.copy" v-on="{ select: shapeTextMenu.actions.copy }">{{
          t("cellMenu.copy")
        }}</MenuItem>
        <MenuItem v-if="shapeTextMenu.actions.cut" v-on="{ select: shapeTextMenu.actions.cut }">{{
          t("cellMenu.cut")
        }}</MenuItem>
        <MenuItem
          v-if="shapeTextMenu.actions.paste"
          :disabled="!canPasteObjects"
          v-on="{ select: shapeTextMenu.actions.paste }"
          >{{ t("cellMenu.paste") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.reference"
          v-on="{ select: shapeTextMenu.actions.reference }"
          >{{ t("drawing.textBoxReferenceMenu") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.kind === 'shape' || shapeTextMenu.kind === 'textBox'"
          :disabled="!shapeTextMenu.canText"
          v-on="{ select: shapeTextMenu.actions.text }"
          >{{ t("drawing.editText") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.kind === 'shape' || shapeTextMenu.kind === 'textBox'"
          :disabled="!shapeTextMenu.canObject"
          v-on="{ select: shapeTextMenu.actions.object }"
          >{{
            t(shapeTextMenu.kind === "shape" ? "drawing.changeShape" : "drawing.objectProperties")
          }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.points"
          v-on="{ select: shapeTextMenu.actions.points }"
          >{{ t("drawing.editPoints") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.kind === 'chart'"
          v-on="{ select: shapeTextMenu.actions.format }"
          >{{ t("chart.formatPane") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.selectData"
          v-on="{ select: shapeTextMenu.actions.selectData }"
          >{{ t("chart.selectData") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.changeChartType"
          v-on="{ select: shapeTextMenu.actions.changeChartType }"
          >{{ t("chart.changeType") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.kind !== 'chart'"
          v-on="{ select: shapeTextMenu.actions.format }"
          >{{
            t(
              shapeTextMenu.kind === "control"
                ? "control.format"
                : shapeTextMenu.kind === "shapeGroup"
                  ? "drawing.formatGroup"
                  : shapeTextMenu.kind === "shape" || shapeTextMenu.kind === "textBox"
                    ? "drawing.formatShape"
                    : "common.edit",
            )
          }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.ungroup"
          v-on="{ select: shapeTextMenu.actions.ungroup }"
          >{{ t("picture.ungroup") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.bringToFront"
          v-on="{ select: shapeTextMenu.actions.bringToFront }"
          >{{ t("picture.front") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.bringForward"
          v-on="{ select: shapeTextMenu.actions.bringForward }"
          >{{ t("picture.forward") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.sendBackward"
          v-on="{ select: shapeTextMenu.actions.sendBackward }"
          >{{ t("picture.backward") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.sendToBack"
          v-on="{ select: shapeTextMenu.actions.sendToBack }"
          >{{ t("picture.back") }}</MenuItem
        >
        <MenuItem
          v-if="shapeTextMenu.actions.delete"
          v-on="{ select: shapeTextMenu.actions.delete }"
          >{{ t("common.delete") }}</MenuItem
        >
      </MenuSurface>
    </Teleport>
    <div
      v-if="textEditSnapshot && textEditCallbacks && canvasTextPlacement"
      class="sheet-drawing-layer__text-editor-clip"
      :style="[canvasTextPlacement.clip, { zIndex: props.drawings.length * 3 + 3 }]"
    >
      <ShapeCanvasTextEditor
        ref="canvasTextEditor"
        :key="textEditSnapshot.sessionId"
        :drawing="textEditSnapshot.draftView"
        :theme="theme"
        :session-id="textEditSnapshot.sessionId"
        :draft="textEditSnapshot.draftText"
        :rich="textEditSnapshot.rich"
        :pending-format="textEditSnapshot.pendingFormat"
        :update-rich="textEditCallbacks.updateRich"
        :format="textEditCallbacks.format"
        :set-selection="textEditCallbacks.setSelection"
        :composing="textEditSnapshot.composing"
        :stale="textEditSnapshot.stale"
        :disabled="readOnly"
        :locale="locale === 'zh-CN' ? 'zh-CN' : 'en-US'"
        :error="
          textEditSnapshot.error
            ? locale === 'zh-CN'
              ? t('drawing.textEditRejected')
              : textEditSnapshot.error.message
            : undefined
        "
        :frame-style="canvasTextPlacement.frame"
        :textarea-style="canvasTextPlacement.input"
        :initial-selection="textEditSnapshot.selection"
        :update="textEditCallbacks.update"
        :composition="textEditCallbacks.setComposing"
        :commit="canvasTextOwnerActions.commit"
        :history-step="textEditCallbacks.historyStep"
        :focus-field-draft="textEditCallbacks.focusFieldDraft"
        :escape="canvasTextOwnerActions.escape"
        :cancel="canvasTextOwnerActions.cancel"
        v-on="{
          requestCommit: canvasTextOwnerActions.blur,
          clipboardCopy: () => emit('clipboardCopy'),
        }"
      />
    </div>
    <SmartGuidesOverlay :guides="drawingGuides" />
  </div>
</template>
<style scoped lang="scss">
.sheet-drawing-layer {
  &__text-editor-clip {
    position: absolute;
    overflow: hidden;
    pointer-events: none;
  }
  position: absolute;
  inset: 0;
  pointer-events: none;
  &__connector-port {
    position: absolute;
    z-index: var(--sheetcraft-layer-toolbar);
    width: 6px;
    height: 6px;
    border: 1px solid var(--sheetcraft-border-strong);
    border-radius: 50%;
    background: var(--sheetcraft-surface-panel);
    transform: translate(-50%, -50%);
  }
  &__connector-status {
    position: relative;
    width: fit-content;
    max-width: min(420px, calc(100% - 24px));
    margin: 4px 12px;
    padding: 4px 8px;
    color: var(--sheetcraft-text-secondary);
    background: var(--sheetcraft-surface-panel);
    font-size: 12px;
  }
  &__format-position {
    position: absolute;
    z-index: var(--sheetcraft-layer-toolbar);
    pointer-events: auto;
  }
  &__object {
    position: absolute;
    pointer-events: auto;
    outline: none;
    cursor: move;
    touch-action: none;
    &.is-chart {
      user-select: none;
    }
    &.is-composed-group-leaf {
      pointer-events: none;
    }
    &.is-standard {
      pointer-events: none;
      overflow: hidden;
      .sheet-drawing-layer__clip {
        overflow: visible;
      }
    }
  }
  &__group {
    position: absolute;
    pointer-events: none;
    outline: none;
  }
  &__clip {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  &__content {
    position: absolute;
    pointer-events: none;
  }
}
</style>

<style scoped>
.sheet-drawing-layer__point-feedback {
  position: absolute;
  z-index: 30;
  left: 12px;
  bottom: 12px;
  max-width: min(360px, calc(100% - 24px));
  padding: 8px 12px;
  background: var(--sheetcraft-surface-panel);
  color: var(--sheetcraft-text-secondary);
  border: 1px solid var(--sheetcraft-border-control);
  border-radius: 6px;
  pointer-events: none;
  font-size: 12px;
}
</style>
