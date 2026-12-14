import { computed, nextTick, watch, type ComputedRef, type Ref } from "vue";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import {
  isShapeGroupDrawing,
  traverseShapeGroup,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { isShapeGroupEligibleRoot } from "@sheetcraft/core/shape-group-planning";
import { canEditShapeObject } from "@sheetcraft/core/shape-protection";
import type {
  SheetChartDrawing,
  SheetDrawing as SourceSheetDrawing,
  SheetFramedGraphicDrawing,
  SheetGraphicDrawing,
  SheetLegacyDrawing as SheetDrawing,
} from "@sheetcraft/core/sheet-drawings";
import type { Sheet } from "@sheetcraft/core/workbook";
import type { SheetViewportLayout } from "@sheetcraft/sheet-engine/viewport-layout";
import type { FloatingReference } from "../../../shared/floating/useFloatingPanel";
import type { ChartFormatTarget } from "../../charts/chart-format-pane";
import type ShapeCanvasTextEditor from "../components/ShapeCanvasTextEditor.vue";
import { isDrawingClipboardEligibleRoot } from "../drawing-clipboard-eligibility";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
} from "../equation/useEquationEditSession";
import type { ResolvedShapeForestForRender } from "../resolved-shape-render-source";
import type { ShapeCanvasTextEditRequest } from "../shape-canvas-text-edit-contract";
import { readShapeObjectControlPaths } from "../shape-object-control-planning";
import { ownsShapeTextEditTarget } from "../shape-text-edit-ownership";
import { shapeTextEditorPlacement } from "../shape-text-editor-placement";
import type { ShapeTextEditCallbacks, ShapeTextEditSnapshot } from "../useShapeTextEditSession";
import type { DrawingFragment, DrawingProjection } from "./useDrawingLayerRenderPass";

type GroupFragmentSummary = {
  fragment: { clippedRect: { x: number; y: number; width: number; height: number } };
};

export type DrawingLayerCanvasTextBridgeOptions = {
  getDrawings: () => readonly SourceSheetDrawing[];
  getSheet: () => Sheet | undefined;
  getRevision: () => number | undefined;
  getSelectedDrawingId: () => string | null | undefined;
  getLayout: () => SheetViewportLayout;
  getScale: () => number;
  getLocale: () => string | undefined;
  isReadOnly: () => boolean;
  hasApplyCollection: () => boolean;
  getTextEditSnapshot: () => ShapeTextEditSnapshot | null | undefined;
  getTextEditCallbacks: () => ShapeTextEditCallbacks | undefined;
  getStartTextEdit: () => ((request: ShapeCanvasTextEditRequest) => boolean) | undefined;
  getOpenTextBoxReference: () =>
    | ((root: SourceSheetDrawing, path?: ShapeGroupPath) => boolean)
    | undefined;
  getEquationEditSnapshot: () => EquationEditSnapshot | undefined;
  getEquationEditCallbacks: () => EquationEditCallbacks | undefined;
  translateRejectedTextEdit: () => string;
  metrics: ComputedRef<PictureSheetMetrics | undefined>;
  renderPass: ComputedRef<ResolvedShapeForestForRender | undefined>;
  renderUnavailable: ComputedRef<boolean>;
  legacyDrawings: ComputedRef<readonly SheetDrawing[]>;
  visibleNodeIds: ComputedRef<ReadonlySet<string>>;
  fragments: ComputedRef<readonly DrawingFragment[]>;
  groupFragments: ComputedRef<readonly GroupFragmentSummary[]>;
  layerElement: Ref<HTMLElement | undefined>;
  canvasTextEditor: Ref<InstanceType<typeof ShapeCanvasTextEditor> | undefined>;
  selectedRoots: Ref<string[]>;
  selectedOwnedId: Ref<string | null>;
  selectedId: Ref<string | null>;
  pointEditingId: Ref<string | null>;
  selectionFailure: Ref<boolean>;
  connectorFailure: Ref<boolean>;
  selectionEpoch: Ref<number>;
  resolvedOwner: (drawing: SheetDrawing) => DrawingProjection | undefined;
  projectionById: (drawing: SheetDrawing) => DrawingProjection | undefined;
  sourceOwner: (drawing: SheetDrawing) => SourceSheetDrawing | undefined;
  isSelectedView: (drawing: SheetDrawing) => boolean;
  canChange: (drawing: SheetDrawing) => boolean;
  groupProjection: (
    root: ShapeGroupDrawing,
    metrics: PictureSheetMetrics,
  ) => {
    owners: readonly { sourceNode: { id: string }; path: ShapeGroupPath }[];
    leaves: readonly { sourceNode: { id: string }; path: ShapeGroupPath }[];
  };
  isContextMenuOpen: () => boolean;
  cancelPointerSession: () => void;
  onSelect: () => void;
  onSelectionChange: (id: string | null) => void;
  onObjectSelectionChange: (paths: readonly ShapeGroupPath[]) => void;
  onGroupSelectionChange: (rootId: string | null, path: ShapeGroupPath | null) => void;
  onChartElementSelect: (
    drawing: SheetChartDrawing,
    target: ChartFormatTarget,
    openPane: boolean,
  ) => void;
  onFormat: (drawing: SheetGraphicDrawing | SheetFramedGraphicDrawing) => void;
  onFormatGroup: (root: ShapeGroupDrawing, path: ShapeGroupPath) => void;
};

/**
 * Owns selection state synchronization, DOM focus tracking, object path selection,
 * and the canvas text/equation editing bridge for SheetDrawingLayer.
 */
export function useDrawingLayerCanvasTextBridge(options: DrawingLayerCanvasTextBridgeOptions) {
  const {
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
  } = options;

  let selectionRevision = 0;

  watch(selectedId, (id) => options.onSelectionChange(id), { flush: "sync" });

  watch(
    () => options.getSelectedDrawingId(),
    (id) => {
      if ((id ?? null) !== selectedId.value || !selectedRoots.value.length) {
        selectedRoots.value = id ? [id] : [];
        selectedOwnedId.value = null;
        selectedId.value = id ?? null;
      }
      if (pointEditingId.value && pointEditingId.value !== id) pointEditingId.value = null;
      const sheet = options.getSheet();
      if (id)
        void nextTick(() => {
          if (
            options.getTextEditSnapshot() ||
            options.isContextMenuOpen() ||
            options.getSheet() !== sheet ||
            options.getSelectedDrawingId() !== id ||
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
      const id = owned ?? root;
      const sheet = options.getSheet();
      if (!id) return;
      void nextTick(() => {
        if (
          options.getTextEditSnapshot() ||
          options.isContextMenuOpen() ||
          options.getSheet() !== sheet
        )
          return;
        if ((selectedOwnedId.value ?? selectedId.value) !== id) return;
        const target = [
          ...(layerElement.value?.querySelectorAll<HTMLElement>("[data-sheet-drawing-id]") ?? []),
        ].find((el) => el.dataset.sheetDrawingId === id);
        target?.focus({ preventScroll: true });
      });
    },
  );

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
    const entry = options.resolvedOwner(drawing);
    if (!entry) return false;
    const id = entry.source.id;
    const drawings = options.getDrawings();
    if (
      (event.ctrlKey || event.metaKey || event.shiftKey) &&
      isShapeGroupEligibleRoot(entry.source)
    ) {
      const next = selectedRoots.value.filter((key) =>
        drawings.some((root) => root.id === key && isShapeGroupEligibleRoot(root)),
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
    options.onSelect();
    options.onChartElementSelect(drawing, target, openPane);
  }

  const selectionKey = computed(
    () =>
      `${options.getSheet()?.id ?? "sheet"}:${options.getRevision() ?? 0}:${selectionEpoch.value}:${selectedRoots.value.join("|")}:${selectedOwnedId.value ?? ""}`,
  );

  const selectionDisabled = computed(() => {
    const drawings = options.getDrawings();
    const sheet = options.getSheet();
    return (
      renderUnavailable.value ||
      !options.hasApplyCollection() ||
      !metrics.value ||
      options.isReadOnly() ||
      (selectedOwnedId.value !== null && !visibleNodeIds.value.has(selectedOwnedId.value)) ||
      selectedRoots.value.some((id) => {
        const root = drawings.find((d) => d.id === id);
        return (
          !root ||
          !visibleNodeIds.value.has(id) ||
          !isShapeGroupEligibleRoot(root) ||
          (!!sheet && !canEditShapeObject(sheet, root))
        );
      })
    );
  });

  function objectSelectionPaths(): ShapeGroupPath[] {
    const drawings = options.getDrawings();
    if (selectedRoots.value.length === 1 && selectedOwnedId.value) {
      const root = drawings.find((node) => node.id === selectedRoots.value[0]);
      if (root && isShapeGroupDrawing(root)) {
        const visit = traverseShapeGroup(root).find(
          ({ node }) => node.id === selectedOwnedId.value,
        );
        if (visit) return [[...visit.path]];
      }
    }
    return selectedRoots.value
      .filter((id) =>
        drawings.some((node) => node.id === id && isDrawingClipboardEligibleRoot(node)),
      )
      .map((id) => [id]);
  }

  watch(
    [options.getSheet, () => JSON.stringify(objectSelectionPaths())],
    () => options.onObjectSelectionChange(objectSelectionPaths()),
    { immediate: true, flush: "post" },
  );

  watch(
    () => [selectedRoots.value, selectedOwnedId.value, options.getDrawings()] as const,
    () => {
      const root =
        selectedRoots.value.length === 1
          ? options.getDrawings().find((d) => d.id === selectedRoots.value[0])
          : undefined;
      if (renderUnavailable.value || !root || !isShapeGroupDrawing(root) || !metrics.value) {
        options.onGroupSelectionChange(null, null);
        return;
      }
      const projection = options.groupProjection(root, metrics.value);
      const node = selectedOwnedId.value
        ? [...projection.owners, ...projection.leaves].find(
            (n) => n.sourceNode.id === selectedOwnedId.value,
          )
        : projection.owners[0];
      options.onGroupSelectionChange(root.id, node?.path ?? null);
    },
    { flush: "sync" },
  );

  function selectObjectPaths(pathValues: readonly ShapeGroupPath[]): boolean {
    if (!finishCanvasText() || options.isReadOnly()) return false;
    const drawings = options.getDrawings();
    const sheet = options.getSheet();
    try {
      const paths = readShapeObjectControlPaths(pathValues);
      const roots = paths.map((path) => drawings.find((node) => node.id === path[0]));
      if (
        roots.some(
          (root) =>
            !root ||
            !isDrawingClipboardEligibleRoot(root) ||
            (sheet && !canEditShapeObject(sheet, root)),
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
      options.onSelect();
      return true;
    } catch {
      return false;
    }
  }

  const toolbarAnchor = computed<FloatingReference | null>(() => {
    if (
      selectedRoots.value.length < 2 ||
      !layerElement.value ||
      selectedRoots.value.some((id) => !visibleNodeIds.value.has(id))
    )
      return null;
    const visible = [
      ...fragments.value
        .filter((f) =>
          selectedRoots.value.includes(options.projectionById(f.drawing)?.source.id ?? ""),
        )
        .map((f) => f.clippedRect),
      ...groupFragments.value.map((f) => f.fragment.clippedRect),
    ];
    if (!visible.length) return null;
    const x = Math.min(...visible.map((f) => f.x));
    const y = Math.min(...visible.map((f) => f.y));
    const right = Math.max(...visible.map((f) => f.x + f.width));
    const bottom = Math.max(...visible.map((f) => f.y + f.height));
    const scale = options.getScale();
    return {
      contextElement: layerElement.value,
      getBoundingClientRect: () => {
        const host = layerElement.value?.getBoundingClientRect();
        const left = (host?.left ?? 0) + x * scale;
        const top = (host?.top ?? 0) + y * scale;
        return new DOMRect(left, top, (right - x) * scale, (bottom - y) * scale);
      },
    };
  });

  const formatTarget = computed(() => {
    const visible = fragments.value.filter(
      (f) =>
        options.isSelectedView(f.drawing) &&
        selectedRoots.value.length === 1 &&
        (!options.projectionById(f.drawing)?.groupLeaf ||
          (selectedOwnedId.value === f.drawing.id &&
            !!options.projectionById(f.drawing)?.renderLeaf?.connector)) &&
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
    const clip = f.pageClip ?? options.getLayout().panes[f.paneId].clip;
    return {
      left: `${Math.max(clip.x + 4, Math.min(clip.x + clip.width - 32, f.rect.x + f.rect.width + 12))}px`,
      top: `${Math.max(clip.y + 4, Math.min(clip.y + clip.height - 32, f.rect.y))}px`,
    };
  });

  function formatConnector(drawing: SheetDrawing): boolean {
    const pass = renderPass.value;
    const leaf = pass?.getLeaf(drawing.id);
    if (
      !pass ||
      leaf?.connector?.status !== "ready" ||
      !options.canChange(drawing) ||
      legacyDrawings.value.find((item) => item.id === drawing.id) !== drawing
    )
      return false;
    try {
      pass.assertCurrent(options.getDrawings(), metrics.value!, options.getRevision() ?? 0);
      selectRoots([leaf.sourceRoot.id], leaf.path.length > 1 ? drawing.id : null);
      if (isShapeGroupDrawing(leaf.sourceRoot)) options.onFormatGroup(leaf.sourceRoot, leaf.path);
      else if (leaf.sourceRoot.kind === "shape") options.onFormat(leaf.sourceRoot);
      else return false;
      connectorFailure.value = false;
      return true;
    } catch {
      connectorFailure.value = true;
      return false;
    }
  }

  function formatSelected() {
    const d = formatTarget.value?.drawing;
    if (d && options.projectionById(d)?.renderLeaf?.connector) {
      formatConnector(d);
      return;
    }
    if (
      (d?.kind === "shape" || d?.kind === "textBox") &&
      options.canChange(d) &&
      legacyDrawings.value.find((item) => item.id === d.id) === d
    ) {
      const source = options.sourceOwner(d);
      if (source && (source.kind === "shape" || source.kind === "textBox"))
        options.onFormat(source);
    }
  }

  function beginCanvasText(
    drawing: SheetDrawing,
    selection: "all" | "end",
    text?: string,
  ): boolean {
    const startTextEdit = options.getStartTextEdit();
    if (
      !startTextEdit ||
      !visibleNodeIds.value.has(drawing.id) ||
      !options.canChange(drawing) ||
      (drawing.kind !== "shape" && drawing.kind !== "textBox") ||
      options.projectionById(drawing)?.renderLeaf?.connector
    )
      return false;
    const owner = options.projectionById(drawing);
    const source = options.sourceOwner(drawing);
    if (
      !owner ||
      !source ||
      legacyDrawings.value.find((item) => item.id === drawing.id) !== drawing
    )
      return false;
    if (drawing.kind === "textBox" && drawing.textReference)
      return options.getOpenTextBoxReference()?.(source, owner.groupLeaf?.path) === true;
    selectRoots([source.id], owner.groupLeaf ? drawing.id : null);
    pointEditingId.value = null;
    options.cancelPointerSession();
    if (
      !startTextEdit({
        root: source,
        path: owner.groupLeaf?.path,
        selection,
        ...(text !== undefined ? { text } : {}),
      })
    )
      return false;
    options.onSelect();
    return true;
  }

  const equationEditorFragmentKey = computed(() => {
    const state = options.getEquationEditSnapshot();
    if (!state || !options.getEquationEditCallbacks()?.isActive()) return;
    const candidate = fragments.value
      .filter(
        (f) => f.drawing.id === state.ownerId && options.sourceOwner(f.drawing) === state.root,
      )
      .sort(
        (a, b) =>
          b.clippedRect.width * b.clippedRect.height - a.clippedRect.width * a.clippedRect.height,
      )[0];
    return candidate && `${candidate.drawing.id}-${candidate.pageKey ?? candidate.paneId}`;
  });

  function textDraftPaintView(
    drawing: SheetGraphicDrawing | undefined,
  ): SheetGraphicDrawing | undefined {
    const state = options.getTextEditSnapshot();
    return state &&
      !state.stale &&
      drawing &&
      state.sourceId === drawing.id &&
      options.sourceOwner(drawing) === state.root
      ? state.draftView
      : drawing;
  }

  function equationPaintView(drawing: SheetDrawing): SheetDrawing {
    const state = options.getEquationEditSnapshot();
    return state && drawing.id === state.ownerId && options.sourceOwner(drawing) === state.root
      ? state.view
      : drawing;
  }

  const canvasTextPlacement = computed(() => {
    const state = options.getTextEditSnapshot();
    if (!state || !visibleNodeIds.value.has(state.sourceId)) return;
    const candidates = fragments.value.filter(
      (f) => f.drawing.id === state.sourceId && options.sourceOwner(f.drawing) === state.root,
    );
    const fragment = candidates.sort(
      (a, b) =>
        b.clippedRect.width * b.clippedRect.height - a.clippedRect.width * a.clippedRect.height,
    )[0];
    const layout = options.getLayout();
    const pane = Object.values(layout.panes).sort(
      (a, b) => b.clip.width * b.clip.height - a.clip.width * a.clip.height,
    )[0];
    const clip = fragment?.pageClip ?? (fragment ? layout.panes[fragment.paneId].clip : pane?.clip);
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
      if (options.getSheet() !== sheet || options.getTextEditSnapshot()) return;
      Array.from(layerElement.value?.querySelectorAll<HTMLElement>("[data-sheet-drawing-id]") ?? [])
        .find((element) => element.dataset.sheetDrawingId === id)
        ?.focus({ preventScroll: true });
    });
  }

  function finishCanvasText(restoreObjectFocus = false): boolean {
    const state = options.getTextEditSnapshot();
    const callbacks = options.getTextEditCallbacks();
    if (!state) return true;
    if (callbacks && !callbacks.isActive()) return true;
    if (!callbacks || callbacks.sessionId !== state.sessionId || !callbacks.commit()) {
      void nextTick(() => canvasTextEditor.value?.focus());
      return false;
    }
    if (restoreObjectFocus) restoreCanvasTextObjectFocus(state.sourceId, options.getSheet());
    return true;
  }

  const canvasTextOwnerActions = computed(() => {
    const state = options.getTextEditSnapshot();
    const callbacks = options.getTextEditCallbacks();
    const sheet = options.getSheet();
    const current = () =>
      !!state &&
      !!callbacks &&
      callbacks.isActive() &&
      options.getSheet() === sheet &&
      options.getTextEditCallbacks() === callbacks &&
      options.getTextEditSnapshot()?.sessionId === state.sessionId &&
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
    const state = options.getTextEditSnapshot();
    return (
      !!state &&
      !state.stale &&
      state.sourceId === drawing.id &&
      options.sourceOwner(drawing) === state.root
    );
  }

  const textEditorError = computed(() => {
    const state = options.getTextEditSnapshot();
    if (!state?.error) return undefined;
    return options.getLocale() === "zh-CN"
      ? options.translateRejectedTextEdit()
      : state.error.message;
  });

  function ownsTextEditEventTarget(target: EventTarget | null): boolean {
    const edit = options.getTextEditSnapshot();
    return !!edit && ownsShapeTextEditTarget(target, edit.sessionId);
  }

  return {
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
    getObjectSelectionRevision: () => selectionRevision,
    formatConnector,
    formatSelected,
    beginCanvasText,
    textDraftPaintView,
    equationPaintView,
    finishCanvasText,
    hideCanvasText,
    ownsTextEditEventTarget,
  };
}
