import type { SheetIconId } from "@sheetcraft/core/sheet-icons";
import {
  assertChartDrawingPreserved,
  captureChartDrawingForest,
  assertChartForestPreserved,
  detachChartDrawingForest,
} from "../charts/chart-source-ownership";
import { computed, ref } from "vue";
import {
  assertEquationSourcePreserved,
  assertEquationForestSourcesPreserved,
  assertEquationForestGeometryPreserved,
  assertEquationGeometryPreserved,
} from "./equation/equation-source-ownership";
import { createGraphicDrawing } from "./drawing-defaults";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { createSetSheetDrawingsCommand, type WorkbookCommand } from "@sheetcraft/core/commands";
import { prepareFormRadioDrawings } from "@sheetcraft/core/form-radio-groups";
import {
  isFramedShapeDrawing,
  type SheetFramedGraphicDrawing,
  type SheetDrawing,
  type SheetGraphicDrawing,
  type SheetGraphicKind,
  normalizeSheetDrawings,
  normalizeSheetDrawing,
  isFramedEquationDrawing,
} from "@sheetcraft/core/sheet-drawings";
import {
  canEditShapeObject,
  canEditSheetDrawingCollection,
} from "@sheetcraft/core/shape-protection";
import {
  isShapeGroupDrawing,
  traverseShapeGroup,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
  type ShapeGroupNode,
} from "@sheetcraft/core/shape-group";
import {
  resolveShapeForestForRender,
  type ResolvedShapeForestForRender,
} from "./resolved-shape-render-source";
import {
  normalizeShapeDrawingForest,
  promoteEquationRootFrame,
} from "@sheetcraft/core/shape-group-planning";
import { planDeleteShapeGroupNodes } from "@sheetcraft/core/shape-group-delete";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import { frameShapeView } from "./shape-view-layout";
import {
  resolveShapeDrawing,
  updateResolvedShapeDrawing,
  type ResolvedShapeDrawing,
} from "./resolved-shape-drawing";
import {
  resolveShapeGroupProjection,
  updateResolvedShapeGroupLeaf,
  type ResolvedShapeGroupLeaf,
} from "./resolved-shape-group";
import { useDrawingDialogTarget } from "../../shared/drawing-dialog/useDrawingDialogTarget";
import type { Workbook, Sheet, CellAddress } from "@sheetcraft/core/workbook";
import type { ShapeTextPreparationMode } from "./prepare-shape-text-update";
/** Strip only the newly owned visibility metadata from already normalized trees. */
function withoutShapeVisibility(node: SheetDrawing | ShapeGroupNode): unknown {
  if (
    node.kind !== "shape" &&
    node.kind !== "textBox" &&
    node.kind !== "equation" &&
    node.kind !== "shapeGroup"
  )
    return node;
  const { hidden: _hidden, ...source } = node;
  return node.kind === "shapeGroup"
    ? { ...source, members: node.members.map(withoutShapeVisibility) }
    : source;
}

export function useDrawingActions(options: {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getGeneration?: () => number;
  getRevision?: () => number;
  getAddress: () => CellAddress;
  flush: () => boolean;
  execute: (command: WorkbookCommand) => unknown;
  isBusy: () => boolean;
  iconName?: (id: SheetIconId) => string;
  onIconInserted?: (drawingId: string) => void;
  name: (kind: SheetGraphicKind) => string;
  getMetrics?: () => PictureSheetMetrics | undefined;
  prepareDrawing?: (
    drawing: SheetDrawing,
    owner?: SheetDrawing,
    forest?: readonly SheetDrawing[],
    mode?: ShapeTextPreparationMode,
  ) => SheetDrawing;
  /** Actual final route appearance, after every changed root has been prepared. */
  preflightConnectedCollection?: (pass: ResolvedShapeForestForRender) => boolean;
}) {
  const idFactory = createBrowserIdFactory();
  const targets = useDrawingDialogTarget<SheetGraphicDrawing, []>({
    ...options,
    canEditExisting: canEditShapeObject,
  });
  const { dialog, editing, close } = targets;
  const projectionRevision = ref(0);
  const dialogProjections = new WeakMap<object, ResolvedShapeDrawing>();
  const groupDialogProjections = new WeakMap<
    object,
    { leaf: ResolvedShapeGroupLeaf; revision: number | undefined }
  >();
  function validGroupDialog(
    target: NonNullable<typeof dialog.value>,
    projection: {
      leaf: ResolvedShapeGroupLeaf;
      revision: number | undefined;
    },
  ): boolean {
    const { leaf, revision } = projection;
    return (
      dialog.value === target &&
      !options.isBusy() &&
      canEditShapeObject(target.sheet, leaf.sourceRoot) &&
      target.existing === leaf.sourceRoot &&
      options.getWorkbook() === target.workbook &&
      options.getSheet() === target.sheet &&
      target.workbook.sheets.get(target.sheet.id) === target.sheet &&
      options.getGeneration?.() === target.generation &&
      options.getRevision?.() === revision &&
      options.getMetrics?.() === leaf.metrics &&
      target.sheet.drawings?.includes(leaf.sourceRoot) === true
    );
  }
  const normalizeDialogDrawing = computed(() => {
    void projectionRevision.value;
    const target = dialog.value,
      resolved = target && dialogProjections.get(target),
      group = target && groupDialogProjections.get(target);
    if (target && group) {
      return (view: SheetGraphicDrawing): SheetGraphicDrawing => {
        if (!validGroupDialog(target, group))
          throw new Error("The shape group editor owner is stale.");
        const root = updateResolvedShapeGroupLeaf(group.leaf, view, group.leaf.metrics);
        const leaf = resolveShapeGroupProjection(root, group.leaf.metrics).leaves.find(
          (item) =>
            item.path.length === group.leaf.path.length &&
            item.path.every((id, index) => id === group.leaf.path[index]),
        );
        if (!validGroupDialog(target, group) || !leaf?.view)
          throw new Error("The shape group editor owner is stale.");
        return leaf.view;
      };
    }
    if (!resolved) return undefined;
    return (view: SheetGraphicDrawing): SheetGraphicDrawing => {
      if (
        dialog.value !== target ||
        options.getMetrics?.() !== resolved.metrics ||
        options.getSheet().drawings?.find((item) => item.id === resolved.source.id) !==
          resolved.source
      )
        throw new Error("The shape editor owner is stale.");
      return resolveShapeDrawing(
        updateResolvedShapeDrawing(resolved, view, resolved.metrics),
        resolved.metrics,
      ).view as SheetGraphicDrawing;
    };
  });
  const allowed = (drawing?: SheetDrawing) =>
    !options.isBusy() &&
    (drawing
      ? canEditShapeObject(options.getSheet(), drawing)
      : canUseSheetPermission(options.getSheet(), "editObjects"));
  const canEditDialog = computed(() => {
    void projectionRevision.value;
    const target = dialog.value;
    const group = target && groupDialogProjections.get(target);
    return !!target && allowed(target.existing) && (!group || validGroupDialog(target, group));
  });
  function insert(kind: SheetGraphicKind, direction?: "horizontal" | "vertical") {
    const target = targets.prepare();
    if (!target) return;
    const initial = createGraphicDrawing(
      idFactory("drawing"),
      kind,
      options.name(kind),
      options.getAddress(),
      direction,
    );
    targets.open(target, initial, (current, next) => confirm(next, current));
  }
  function insertIcon(id: SheetIconId): boolean {
    const target = targets.prepare();
    if (!target) return false;
    const anchor = options.getAddress();
    const existingAtAnchor = (target.sheet.drawings ?? []).filter(
      (item) =>
        item.kind === "icon" &&
        item.anchor.row === anchor.row &&
        item.anchor.column === anchor.column,
    ).length;
    const initial = createGraphicDrawing(
      idFactory("drawing"),
      "icon",
      options.name("icon"),
      anchor,
    );
    initial.offsetX += existingAtAnchor * 20;
    initial.offsetY += existingAtAnchor * 20;
    initial.iconId = id;
    initial.name = options.iconName?.(id) ?? options.name("icon");
    initial.fill = "#2563eb";
    initial.stroke = "#1e3a8a";
    initial.strokeWidth = 0;
    targets.open(target, initial, (current, next) => confirm(next, current));
    const current = dialog.value;
    const accepted = confirm(initial, current);
    if (accepted) options.onIconInserted?.(initial.id);
    else close(current);
    return accepted;
  }
  function requestTextBox(direction: "horizontal" | "vertical", target = dialog.value): boolean {
    let accepted = false;
    targets.run(target, () => {
      accepted = true;
    });
    if (!accepted) return false;
    const before = dialog.value;
    insert("textBox", direction);
    return dialog.value !== before && dialog.value?.initial.kind === "textBox";
  }
  function edit(drawing: SheetGraphicDrawing | SheetFramedGraphicDrawing) {
    // Flushing an active cell can change worksheet geometry. Capture the view
    // only after target preparation has verified the surviving source owner.
    if ("shapeConnector" in drawing) return;
    const target = targets.prepare(drawing);
    if (!target) return;
    const metrics = options.getMetrics?.();
    if (isFramedShapeDrawing(drawing) && !metrics) return;
    const resolved =
      metrics && isFramedShapeDrawing(drawing) ? resolveShapeDrawing(drawing, metrics) : undefined;
    const view = resolved
      ? (resolved.view as SheetGraphicDrawing)
      : (drawing as SheetGraphicDrawing);
    if (
      resolved &&
      (options.getMetrics?.() !== metrics ||
        options.getSheet().drawings?.find((item) => item.id === drawing.id) !== drawing)
    )
      return;
    targets.open(target, view, (current, next) => confirm(next, current, resolved));
    if (resolved && dialog.value) {
      dialogProjections.set(dialog.value, resolved);
      projectionRevision.value++;
    }
  }
  function editGroupLeaf(root: ShapeGroupDrawing, path: ShapeGroupPath): boolean {
    const target = targets.prepare(root);
    if (!target) return false;
    const metrics = options.getMetrics?.(),
      revision = options.getRevision?.();
    if (!metrics) return false;
    try {
      const leaf = resolveShapeGroupProjection(root, metrics).leaves.find(
        (item) =>
          item.path.length === path.length && item.path.every((id, index) => id === path[index]),
      );
      if (
        !leaf?.view ||
        leaf.collapsed ||
        options.getMetrics?.() !== metrics ||
        options.getRevision?.() !== revision ||
        options.getSheet() !== target.sheet ||
        options.getWorkbook() !== target.workbook ||
        options.getGeneration?.() !== target.generation ||
        !target.sheet.drawings?.includes(root)
      )
        return false;
      targets.open(target, leaf.view, (current, next) => confirm(next, current));
      const opened = dialog.value;
      if (!opened || opened.existing !== root || opened.initial !== leaf.view) return false;
      groupDialogProjections.set(opened, { leaf, revision });
      projectionRevision.value++;
      return true;
    } catch {
      return false;
    }
  }
  type CollectionBinding = {
    workbook: Workbook;
    sheet: Sheet;
    generation: number | undefined;
    revision: number | undefined;
    metrics: PictureSheetMetrics | undefined;
    expected: readonly SheetDrawing[];
    guard?: () => boolean;
  };
  let replacing = false;
  function currentCollection(binding: CollectionBinding): boolean {
    const current = binding.sheet.drawings ?? [];
    return (
      !options.isBusy() &&
      options.getWorkbook() === binding.workbook &&
      options.getSheet() === binding.sheet &&
      binding.workbook.sheets.get(binding.sheet.id) === binding.sheet &&
      options.getGeneration?.() === binding.generation &&
      options.getRevision?.() === binding.revision &&
      options.getMetrics?.() === binding.metrics &&
      current.length === binding.expected.length &&
      current.every((drawing, index) => drawing === binding.expected[index]) &&
      (binding.guard?.() ?? true)
    );
  }
  function bindCollection(
    expected: readonly SheetDrawing[],
    expectedMetrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ): CollectionBinding | undefined {
    const binding: CollectionBinding = {
      workbook: options.getWorkbook(),
      sheet: options.getSheet(),
      generation: options.getGeneration?.(),
      revision: options.getRevision?.(),
      metrics: options.getMetrics?.(),
      expected: [...expected],
      guard,
    };
    if ((expectedMetrics && binding.metrics !== expectedMetrics) || !currentCollection(binding))
      return undefined;
    return binding;
  }
  function applyCollection(
    next: readonly SheetDrawing[],
    binding: CollectionBinding,
    visibilityOnly = false,
    preparationMode?: ShapeTextPreparationMode,
    rawEquationEditorOwner?: SheetDrawing,
  ): boolean {
    if (replacing) return false;
    replacing = true;
    try {
      const sheetProtected = () =>
        !!binding.sheet.properties.protected && !binding.sheet.protection?.editObjects;
      if (
        !currentCollection(binding) ||
        ((sheetProtected() || !!options.prepareDrawing) &&
          !canEditSheetDrawingCollection(binding.sheet, next)) ||
        !currentCollection(binding)
      )
        return false;
      // Equal canonical data is a legitimate no-op, including a detached clone.
      const proposed = detachChartDrawingForest(next);
      assertEquationForestSourcesPreserved(binding.expected, proposed, rawEquationEditorOwner);
      const capturedCharts = captureChartDrawingForest(proposed);
      if (visibilityOnly) {
        const nextVisibility = normalizeShapeDrawingForest(proposed);
        const oldVisibility = normalizeShapeDrawingForest(binding.expected).map((root, index) => {
          const nextRoot = nextVisibility[index];
          if (
            root.kind === "equation" &&
            !isFramedEquationDrawing(root) &&
            nextRoot?.id === root.id &&
            isFramedEquationDrawing(nextRoot)
          ) {
            if (!binding.metrics)
              throw new TypeError("Equation visibility promotion requires current metrics.");
            return promoteEquationRootFrame(root, binding.metrics);
          }
          return root;
        });
        if (
          JSON.stringify(nextVisibility.map(withoutShapeVisibility)) !==
          JSON.stringify(oldVisibility.map(withoutShapeVisibility))
        )
          return false;
      }

      const currentDrawings = binding.sheet.drawings ?? [];
      if (
        proposed.length === currentDrawings.length &&
        proposed.every((drawing, index) => drawing === currentDrawings[index])
      )
        return currentCollection(binding);
      if (
        proposed.length === currentDrawings.length &&
        JSON.stringify(normalizeSheetDrawings(proposed)) === JSON.stringify(currentDrawings)
      )
        return currentCollection(binding);
      const owners = new Map<string, SheetDrawing>();
      for (const drawing of binding.expected) owners.set(drawing.id, drawing);
      let canonicalOwners: Map<string, string> | undefined;
      const getCanonicalOwner = (id: string) => {
        if (!canonicalOwners) {
          canonicalOwners = new Map(
            normalizeSheetDrawings([...binding.expected]).map((drawing) => [
              drawing.id,
              JSON.stringify(drawing),
            ]),
          );
        }
        return canonicalOwners.get(id);
      };
      const prepared: SheetDrawing[] = visibilityOnly ? [...proposed] : [];
      for (const drawing of visibilityOnly ? [] : proposed) {
        const id = drawing.id,
          kind = drawing.kind;
        const owner = owners.get(id);
        if (owner && owner !== rawEquationEditorOwner)
          assertEquationSourcePreserved(owner, drawing);
        const unchanged =
          !!owner &&
          (drawing === owner ||
            getCanonicalOwner(id) === JSON.stringify(normalizeSheetDrawing(drawing)));
        const preparationOwner = owner?.kind === "chart" ? normalizeSheetDrawing(owner) : owner;
        let candidate = drawing;
        if (unchanged) {
          candidate = owner;
        } else if (options.prepareDrawing) {
          candidate =
            (preparationMode
              ? options.prepareDrawing(drawing, preparationOwner, proposed, preparationMode)
              : options.prepareDrawing(drawing, preparationOwner, proposed)) ?? drawing;
          if (!currentCollection(binding)) return false;
        }
        if (candidate.id !== id || candidate.kind !== kind) return false;
        assertEquationGeometryPreserved(drawing, candidate);
        assertChartDrawingPreserved(drawing, candidate);
        prepared.push(candidate);
      }
      assertEquationForestGeometryPreserved(proposed, prepared);
      if (capturedCharts.length) assertChartForestPreserved(capturedCharts, prepared);
      const command = createSetSheetDrawingsCommand(
        binding.sheet.id,
        prepareFormRadioDrawings(binding.sheet, prepared),
      );
      const connected = command.drawings.some((root) =>
        isShapeGroupDrawing(root)
          ? traverseShapeGroup(root).some(({ node }) => "shapeConnector" in node)
          : "shapeConnector" in root,
      );
      if (connected) {
        if (!binding.metrics) return false;
        const pass = resolveShapeForestForRender({
          drawings: detachChartDrawingForest(command.drawings),
          metrics: binding.metrics,
          revision: binding.revision ?? 0,
        });
        if (!visibilityOnly && options.preflightConnectedCollection?.(pass) === false) return false;
      }
      if (
        !currentCollection(binding) ||
        (sheetProtected() && !canEditSheetDrawingCollection(binding.sheet, command.drawings)) ||
        !currentCollection(binding)
      )
        return false;
      if (capturedCharts.length) assertChartForestPreserved(capturedCharts, command.drawings);
      let appliedData: string | undefined;
      const applied = () => {
        if (
          options.getWorkbook() !== binding.workbook ||
          options.getSheet() !== binding.sheet ||
          binding.workbook.sheets.get(binding.sheet.id) !== binding.sheet ||
          options.getGeneration?.() !== binding.generation
        )
          return false;
        const drawings = binding.sheet.drawings ?? [];
        if (drawings.length !== command.drawings.length) return false;
        if (
          drawings === command.drawings ||
          drawings.every((drawing, index) => drawing === command.drawings[index])
        )
          return true;
        appliedData ??= JSON.stringify(command.drawings);
        return JSON.stringify(drawings) === appliedData;
      };
      if (applied()) return true;
      // Recheck the complete lease immediately before the single atomic command.
      if (!currentCollection(binding)) return false;
      if (capturedCharts.length) assertChartForestPreserved(capturedCharts, command.drawings);
      try {
        options.execute(command);
      } catch {
        return applied();
      }
      return applied();
    } catch {
      return false;
    } finally {
      replacing = false;
    }
  }
  function replaceCollection(
    next: readonly SheetDrawing[],
    expected: readonly SheetDrawing[],
    expectedMetrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ): boolean {
    try {
      const binding = bindCollection(expected, expectedMetrics, guard);
      return !!binding && applyCollection(next, binding);
    } catch {
      return false;
    }
  }
  /** Placement/ownership transfers retain their captured geometry and AutoFit.
   * Changed/new roots still pass genuine text/layout/paint preparation and CAS. */
  function replaceCollectionPreservingGeometry(
    next: readonly SheetDrawing[],
    expected: readonly SheetDrawing[],
    expectedMetrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ): boolean {
    try {
      const binding = bindCollection(expected, expectedMetrics, guard);
      return !!binding && applyCollection(next, binding, false, "preserve-geometry");
    } catch {
      return false;
    }
  }
  /** Hide/show never changes content, placement, appearance, ordering or identity, even on unready resources. */
  function replaceVisibilityCollection(
    next: readonly SheetDrawing[],
    expected: readonly SheetDrawing[],
    expectedMetrics?: PictureSheetMetrics,
    guard?: () => boolean,
  ): boolean {
    try {
      const sourceFingerprint = JSON.stringify(normalizeShapeDrawingForest(expected));
      // The strict reader rejects accessors/custom iterators before this identity-preserving copy.
      const sourceRoots = expected.slice();
      const proposed = normalizeShapeDrawingForest(next);
      const sourceCurrent = () =>
        (guard?.() ?? true) &&
        JSON.stringify(normalizeShapeDrawingForest(options.getSheet().drawings ?? [])) ===
          sourceFingerprint;
      const binding = bindCollection(sourceRoots, expectedMetrics, sourceCurrent);
      return !!binding && applyCollection(proposed, binding, true);
    } catch {
      return false;
    }
  }
  function update(
    drawing: SheetDrawing,
    expected?: SheetDrawing,
    preparationMode?: ShapeTextPreparationMode,
  ): boolean {
    const current = options.getSheet().drawings ?? [];
    const owner = current.find((item) => item.id === drawing.id);
    if (!owner || (expected && owner !== expected) || drawing.kind !== owner.kind) return false;
    const replace =
      preparationMode === "preserve-geometry"
        ? replaceCollectionPreservingGeometry
        : replaceCollection;
    return replace(
      current.map((item) => (item === owner ? drawing : item)),
      current,
    );
  }
  function confirm(
    drawing: SheetGraphicDrawing,
    target = dialog.value,
    resolved?: ResolvedShapeDrawing,
  ) {
    resolved ??= target && dialogProjections.get(target);
    let accepted = false;
    targets.run(target, (currentTarget) => {
      if (drawing.id !== currentTarget.initial.id || drawing.kind !== currentTarget.initial.kind)
        return;
      const current = currentTarget.sheet.drawings ?? [];
      const group = groupDialogProjections.get(currentTarget);
      if (group && !validGroupDialog(currentTarget, group)) return;
      const binding = bindCollection(
        current,
        group?.leaf.metrics ?? resolved?.metrics,
        () => dialog.value === currentTarget && (!group || validGroupDialog(currentTarget, group)),
      );
      if (!binding) return;
      let candidate: SheetDrawing;
      try {
        if (group) {
          candidate = updateResolvedShapeGroupLeaf(group.leaf, drawing, group.leaf.metrics);
        } else if (currentTarget.existing && isFramedShapeDrawing(currentTarget.existing)) {
          if (
            !resolved ||
            resolved.source !== currentTarget.existing ||
            binding.metrics !== resolved.metrics
          )
            return;
          candidate = updateResolvedShapeDrawing(resolved, drawing, resolved.metrics);
        } else {
          candidate = drawing;
          if (
            !currentTarget.existing &&
            (drawing.kind === "shape" || drawing.kind === "textBox") &&
            options.getMetrics
          ) {
            if (!binding.metrics) return;
            candidate = frameShapeView(drawing, binding.metrics);
          }
        }
      } catch {
        return;
      }
      accepted = applyCollection(
        currentTarget.existing
          ? current.map((item) => (item === currentTarget.existing ? candidate : item))
          : [...current, candidate],
        binding,
        false,
        undefined,
        currentTarget.existing?.kind === "equation" &&
          drawing.kind === "equation" &&
          !currentTarget.existing.equationDocument &&
          !drawing.equationDocument
          ? currentTarget.existing
          : undefined,
      );
      if (accepted) close(currentTarget);
    });
    return accepted;
  }
  function remove(id: string) {
    const current = options.getSheet().drawings ?? [];
    if (!current.some((drawing) => drawing.id === id)) return;
    const metrics = options.getMetrics?.();
    try {
      const connected = current.some((root) =>
        isShapeGroupDrawing(root)
          ? traverseShapeGroup(root).some(({ node }) => "shapeConnector" in node)
          : "shapeConnector" in root,
      );
      const next =
        metrics && connected
          ? planDeleteShapeGroupNodes(current, [[id]], metrics)
          : current.filter((drawing) => drawing.id !== id);
      return replaceCollection(next, current, metrics);
    } catch {
      return false;
    }
  }
  return {
    dialog,
    editing,
    canEditDialog,
    normalizeDialogDrawing,
    insert,
    insertIcon,
    edit,
    editGroupLeaf,
    update,
    replaceCollection,
    replaceCollectionPreservingGeometry,
    replaceVisibilityCollection,
    confirm,
    remove,
    close,
    requestTextBox,
  };
}
