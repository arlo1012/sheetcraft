<script setup lang="ts">
const EquationCanvasEditor = defineAsyncComponent(
  () => import("../equation/EquationCanvasEditor.vue"),
);
import { SlidersHorizontal } from "lucide-vue-next";
import { defineAsyncComponent, ref, shallowRef } from "vue";
import { canEditShapeObject } from "@sheetcraft/core/shape-protection";
import { type PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import {
  isShapeGroupDrawing,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { isShapeGroupEligibleRoot } from "@sheetcraft/core/shape-group-planning";
import { getShapeObjectProperties } from "@sheetcraft/core/shape-object-properties";
import {
  hasShapeObjectFrame,
  isFramedShapeDrawing,
  type SheetDrawing as SourceSheetDrawing,
  type SheetFramedGraphicDrawing,
  type SheetGraphicDrawing,
  type SheetLegacyDrawing as SheetDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type { Sheet, SheetEvaluator } from "@sheetcraft/core/workbook";
import type { WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import type { PageLayoutProjection } from "@sheetcraft/sheet-engine/page-layout";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import { useAppI18n } from "../../../shared/i18n";
import RibbonButton from "../../../shared/ribbon/RibbonButton.vue";
import { createBrowserIdFactory } from "../../../shared/runtime/browser-id-factory";
import FloatingObjectSelectionToolbar from "../../../shared/sheet-objects/FloatingObjectSelectionToolbar.vue";
import SheetObjectSelection from "../../../shared/sheet-objects/SheetObjectSelection.vue";
import SmartGuidesOverlay from "../../../shared/sheet-objects/SmartGuidesOverlay.vue";
import type { ChartFormatTarget } from "../../charts/chart-format-pane";
import type { ChartElementSelection } from "../../charts/chart-format-selection";
import type { ChartLayoutPreview } from "../../charts/chart-layout-preview";
import {
  useDrawingContextMenus,
  type DrawingZOrderDirection,
} from "../composables/useDrawingContextMenus";
import { useDrawingKeyboardAndPoints } from "../composables/useDrawingKeyboardAndPoints";
import { useDrawingLayerCanvasTextBridge } from "../composables/useDrawingLayerCanvasTextBridge";
import { useDrawingLayerPointerGestures } from "../composables/useDrawingLayerPointerGestures";
import {
  useDrawingLayerRenderPass,
  type DrawingFragment,
} from "../composables/useDrawingLayerRenderPass";
import { useDrawingSelectionOperations } from "../composables/useDrawingSelectionOperations";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
} from "../equation/useEquationEditSession";
import type { ShapeCanvasTextEditRequest } from "../shape-canvas-text-edit-contract";
import { updateOwnedShapeContainer } from "../shape-group-container-editing";
import { moveSelectedShapeRoots } from "../shape-root-selection-planning";
import type { ShapeAlignmentReference } from "../shape-selection-actions";
import type { TextBoxReferenceResolver } from "../textbox-reference-display";
import type { ShapeTextEditCallbacks, ShapeTextEditSnapshot } from "../useShapeTextEditSession";
import DrawingContent from "./DrawingContent.vue";
import DrawingContextMenu from "./DrawingContextMenu.vue";
import FreeShapePointSelection from "./FreeShapePointSelection.vue";
import ShapeCanvasTextEditor from "./ShapeCanvasTextEditor.vue";
import ShapeGroupDetailedContent from "./ShapeGroupDetailedContent.vue";
import ShapeGroupSelection from "./ShapeGroupSelection.vue";
import StandardShapeSelection from "./StandardShapeSelection.vue";
import type { SheetChartDrawing } from "@sheetcraft/core/sheet-drawings";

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
const layerElement = ref<HTMLElement>();
const canvasTextEditor = ref<InstanceType<typeof ShapeCanvasTextEditor>>();
const contextMenuRef = ref<InstanceType<typeof DrawingContextMenu> | null>(null);

const selectedRoots = shallowRef<string[]>([]);
const selectedOwnedId = ref<string | null>(null);
const selectedId = ref<string | null>(null);
const pointEditingId = ref<string | null>(null);
const activeVertex = ref(0);
const pointRejected = ref(false);
const selectionFailure = ref(false);
const connectorFailure = ref(false);
const alignmentReference = ref<ShapeAlignmentReference>("selection");
const selectionEpoch = ref(0);
const rootsPreview = shallowRef<readonly SourceSheetDrawing[]>();
const preview = shallowRef<SheetDrawing>();

const {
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
} = useDrawingLayerRenderPass({
  getDrawings: () => props.drawings,
  getMetrics: () => props.metrics,
  getPageProjection: () => props.pageProjection,
  getSheet: () => props.sheet,
  getRevision: () => props.revision,
  getLayout: () => props.layout,
  getScale: () => props.scale,
  isReadOnly: () => props.readOnly,
  getTextEditSnapshot: () => props.textEditSnapshot,
  getTextBoxReferenceResolver: () => props.textBoxReferenceResolver,
  rootsPreview,
  preview,
  selectedRoots,
  selectedOwnedId,
  selectionFailure,
});

const {
  selectionKey,
  selectionDisabled,
  toolbarAnchor,
  formatTarget,
  formatTriggerStyle,
  equationEditorFragmentKey,
  canvasTextPlacement,
  canvasTextOwnerActions,
  textEditorError,
  selectRoots,
  chooseDrawing,
  selectChartDrawingElement,
  objectSelectionPaths,
  selectObjectPaths,
  getObjectSelectionRevision,
  formatConnector,
  formatSelected,
  beginCanvasText,
  textDraftPaintView,
  equationPaintView,
  finishCanvasText,
  hideCanvasText,
  ownsTextEditEventTarget,
} = useDrawingLayerCanvasTextBridge({
  getDrawings: () => props.drawings,
  getSheet: () => props.sheet,
  getRevision: () => props.revision,
  getSelectedDrawingId: () => props.selectedDrawingId,
  getLayout: () => props.layout,
  getScale: () => props.scale,
  getLocale: () => props.locale,
  isReadOnly: () => props.readOnly,
  hasApplyCollection: () => Boolean(props.applyCollection),
  getTextEditSnapshot: () => props.textEditSnapshot,
  getTextEditCallbacks: () => props.textEditCallbacks,
  getStartTextEdit: () => props.startTextEdit,
  getOpenTextBoxReference: () => props.openTextBoxReference,
  getEquationEditSnapshot: () => props.equationEditSnapshot,
  getEquationEditCallbacks: () => props.equationEditCallbacks,
  translateRejectedTextEdit: () => t("drawing.textEditRejected"),
  metrics,
  renderPass,
  renderUnavailable,
  legacyDrawings,
  visibleNodeIds,
  fragments,
  groupFragments,
  layerElement,
  canvasTextEditor,
  selectedRoots,
  selectedOwnedId,
  selectedId,
  pointEditingId,
  selectionFailure,
  connectorFailure,
  selectionEpoch,
  resolvedOwner,
  projectionById,
  sourceOwner,
  isSelectedView,
  canChange,
  groupProjection,
  isContextMenuOpen: () => Boolean(contextMenuRef.value?.isOpen()),
  cancelPointerSession: () => cancelPointerSession(),
  onSelect: () => emit("select"),
  onSelectionChange: (id) => emit("selectionChange", id),
  onObjectSelectionChange: (paths) => emit("objectSelectionChange", paths),
  onGroupSelectionChange: (rootId, path) => emit("groupSelectionChange", rootId, path),
  onChartElementSelect: (drawing, target, openPane) =>
    emit("chartElementSelect", drawing, target, openPane),
  onFormat: (drawing) => emit("format", drawing),
  onFormatGroup: (root, path) => emit("formatGroup", root, path),
});

defineExpose({
  selectObjectPaths,
  getObjectSelectionPaths: objectSelectionPaths,
  getObjectSelectionRevision,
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
  viewportPoint: (event) => viewportPoint(event),
  finishCanvasText: () => finishCanvasText(),
  formatConnector,
  setPointerSession: (next) => setPointerSession(next),
  cancelPointerSession: () => cancelPointerSession(),
  onFormatGroup: (source, path) => emit("formatGroup", source, path),
  onSelect: () => emit("select"),
});

function shapeContext(fragment: DrawingFragment, event: MouseEvent | KeyboardEvent): void {
  contextMenuRef.value?.shapeContext(fragment, event);
}

function groupClipboardContext(
  root: ShapeGroupDrawing,
  path: ShapeGroupPath,
  event: MouseEvent,
): void {
  contextMenuRef.value?.groupClipboardContext(root, path, event);
}

const {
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
} = useDrawingLayerPointerGestures({
  getDrawings: () => props.drawings,
  getSheet: () => props.sheet,
  getRevision: () => props.revision,
  getLayout: () => props.layout,
  getPageProjection: () => props.pageProjection,
  getScale: () => props.scale,
  getApplyUpdate: () => props.applyUpdate,
  getApplyCollection: () => props.applyCollection,
  isReadOnly: () => props.readOnly,
  getEquationEditSnapshot: () => props.equationEditSnapshot,
  getEquationEditCallbacks: () => props.equationEditCallbacks,
  getTextEditSnapshot: () => props.textEditSnapshot,
  ownsSelectedShapeFieldTarget: (target) => props.ownsSelectedShapeFieldTarget?.(target) === true,
  ownsTextEditEventTarget,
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
  detailedPresentations,
  groupPresentations,
  candidateForView,
  resolvedOwner,
  projectionById,
  sourceOwner,
  isStandard,
  hasContinuousView,
  drawingGeometry,
  pointEditOptions,
  canChange,
  viewLayout,
  passIsCurrent,
  groupProjection,
  groupPaintEntry,
  setRootsPreview,
  setViewPreview,
  selectRoots,
  chooseDrawing,
  finishCanvasText,
  beginCanvasText,
  formatConnector,
  formatGroup,
  startRootGesture,
  startGroupFrame,
  shapeContext,
  groupClipboardContext,
  onUpdate: (drawing) => emit("update", drawing),
  onEdit: (drawing) => emit("edit", drawing),
  onEditOwned: (root, path) => emit("editOwned", root, path),
  onSelect: () => emit("select"),
  onBackgroundPointer: (event) => emit("backgroundPointer", event),
});

function reorderDrawingRoot(rootId: string, direction: DrawingZOrderDirection): boolean {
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
}

const contextMenuOptions: Omit<
  Parameters<typeof useDrawingContextMenus<DrawingFragment>>[0],
  "shapeTextMenuSurface"
> = {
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
  onReorder: reorderDrawingRoot,
  onDelete: (rootId) => emit("delete", rootId),
  onSelect: () => emit("select"),
};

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

function nudgeGroupRotation(
  source: ShapeGroupDrawing,
  path: ShapeGroupPath,
  degrees: number,
): void {
  runSelectionPlan(() => {
    if (path.length === 1) return rotateRootSelection(degrees);
    const layout = groupContainer(source, path, metrics.value!).layout!;
    const next = updateOwnedShapeContainer(
      source,
      path,
      { rect: layout.rect, angleDeg: layout.angleDeg + degrees },
      metrics.value!,
    );
    return props.drawings.map((d) => (d === source ? next : d));
  });
}

function objectAriaLabel(drawing: SheetDrawing): string | undefined {
  const owner = sourceOwner(drawing);
  return (
    (owner && isFramedShapeDrawing(owner)
      ? getShapeObjectProperties((owner as SheetFramedGraphicDrawing).shapeProperties).altTitle
      : undefined) || drawing.name
  );
}

function objectAriaDescription(drawing: SheetDrawing): string | undefined {
  const owner = sourceOwner(drawing);
  return owner && isFramedShapeDrawing(owner)
    ? getShapeObjectProperties((owner as SheetFramedGraphicDrawing).shapeProperties).altDescription
    : undefined;
}

function fragmentPaneClip(fragment: DrawingFragment) {
  return fragment.pageClip ?? props.layout.panes[fragment.paneId].clip;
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
      :aria-label="objectAriaLabel(fragment.drawing)"
      :aria-description="objectAriaDescription(fragment.drawing)"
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
        :pane-clip="fragmentPaneClip(fragment)"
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
        :pane-clip="fragmentPaneClip(fragment)"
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
        @nudge-rotation="(degrees) => nudgeGroupRotation(item.source, item.owner.path, degrees)"
        @ungroup="ungroupSelected(item.source, item.owner.path)"
        @format="formatGroup(item.source, item.owner.path)"
      />
    </div>
    <DrawingContextMenu
      ref="contextMenuRef"
      :menu-options="contextMenuOptions"
      :can-paste-objects="canPasteObjects"
    />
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
        :error="textEditorError"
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
