import { computed, nextTick, ref, shallowRef, type ComputedRef, type ShallowRef } from "vue";
import type { WorkbookCommand } from "@sheetcraft/core/commands";
import type { PictureSheetMetrics } from "@sheetcraft/core/picture-axis-metrics";
import {
  findShapeGroupNode,
  isShapeGroupDrawing,
  isSheetGroupedEquationDrawing,
  type ShapeGroupDrawing,
  type ShapeGroupPath,
} from "@sheetcraft/core/shape-group";
import { normalizeSheetDrawing, type SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { CellAddress, Sheet, Workbook } from "@sheetcraft/core/workbook";
import type {
  EquationPresetId,
  EquationSymbolInsertion,
} from "../../modules/sheet-drawings/equation/equation-catalog";
import type { EquationDraftAction } from "../../modules/sheet-drawings/equation/equation-draft";
import type {
  EquationEditCallbacks,
  EquationEditSnapshot,
  EquationRootEditSource,
  useEquationEditSession,
} from "../../modules/sheet-drawings/equation/useEquationEditSession";

type EquationSessionModule =
  typeof import("../../modules/sheet-drawings/equation/useEquationEditSession");
type EquationCatalogModule =
  typeof import("../../modules/sheet-drawings/equation/equation-catalog");

export type EquationEditFacade = {
  readonly snapshot: ComputedRef<EquationEditSnapshot | undefined>;
  readonly callbacks: ComputedRef<EquationEditCallbacks | undefined>;
  readonly selectedStructure: ComputedRef<
    ReturnType<typeof useEquationEditSession>["selectedStructure"]["value"]
  >;
  createId: () => string;
  insert: (doc: Parameters<ReturnType<typeof useEquationEditSession>["insert"]>[0]) => boolean;
  begin: (source: EquationRootEditSource) => boolean;
  beginOwned: (root: ShapeGroupDrawing, path: ShapeGroupPath) => boolean;
};

type WorkspaceEquationEditingOptions = {
  getWorkbook: () => Workbook;
  getActiveSheet: () => Sheet;
  getWorkbookGeneration: () => number;
  getWorkbookRevision: () => number;
  getActiveAddress: () => CellAddress;
  getMetrics: () => PictureSheetMetrics | undefined;
  isBusy: () => boolean;
  flush: () => boolean;
  executeCommand: (command: WorkbookCommand) => boolean;
  getEquationName: () => string;
  closeCompetingDrawingsAndPanes: () => void;
  editGroupLeafDrawing: (root: ShapeGroupDrawing, path: ShapeGroupPath) => boolean;
};

/** Owns lazy equation edit session lifecycle, owned-group equation opening, preset/template/symbol insertion, and matrix slot lookup. */
export function useWorkspaceEquationEditing(options: WorkspaceEquationEditingOptions) {
  const equationPlaceholdersHidden = ref(false);
  let equationOpenRequest = 0;

  const sessionRef: ShallowRef<ReturnType<typeof useEquationEditSession> | null> = shallowRef(null);
  let catalogModule: EquationCatalogModule | null = null;
  let loadPromise: Promise<{
    session: ReturnType<typeof useEquationEditSession>;
    catalog: EquationCatalogModule;
  }> | null = null;

  function ensureEquationLoaded() {
    if (sessionRef.value && catalogModule) {
      return Promise.resolve({ session: sessionRef.value, catalog: catalogModule });
    }
    if (!loadPromise) {
      loadPromise = Promise.all([
        import("../../modules/sheet-drawings/equation/useEquationEditSession") as Promise<EquationSessionModule>,
        import("../../modules/sheet-drawings/equation/equation-catalog") as Promise<EquationCatalogModule>,
      ]).then(([sessionMod, catalogMod]) => {
        catalogModule = catalogMod;
        if (!sessionRef.value) {
          sessionRef.value = sessionMod.useEquationEditSession({
            getWorkbook: options.getWorkbook,
            getSheet: options.getActiveSheet,
            getGeneration: options.getWorkbookGeneration,
            getRevision: options.getWorkbookRevision,
            getAddress: options.getActiveAddress,
            getMetrics: options.getMetrics,
            isBusy: options.isBusy,
            flush: options.flush,
            execute: options.executeCommand,
            name: options.getEquationName,
            openInserted: (source) =>
              beginPreparedEquation(++equationOpenRequest, source, undefined, true),
          });
        }
        return { session: sessionRef.value, catalog: catalogMod };
      });
    }
    return loadPromise;
  }

  const equationEdit: EquationEditFacade = {
    snapshot: computed(() => sessionRef.value?.snapshot.value),
    callbacks: computed(() => sessionRef.value?.callbacks.value),
    selectedStructure: computed(() => sessionRef.value?.selectedStructure.value),
    createId: () => sessionRef.value?.createId() ?? "",
    insert: (doc) => sessionRef.value?.insert(doc) ?? false,
    begin: (source) => sessionRef.value?.begin(source) ?? false,
    beginOwned: (root, path) => sessionRef.value?.beginOwned(root, path) ?? false,
  };

  function cancelPendingEquationOpen(): void {
    equationOpenRequest++;
  }

  /** A completed source edit replaces all roots. Let the grid consume that revision
   * before taking its exact geometry lease, and reject any intervening owner change. */
  function beginPreparedEquation(
    request: number,
    root: SheetDrawing,
    path: ShapeGroupPath | undefined,
    afterCommit: boolean,
  ): boolean {
    const sheet = options.getActiveSheet(),
      workbook = options.getWorkbook(),
      generation = options.getWorkbookGeneration(),
      revision = options.getWorkbookRevision(),
      fingerprint = JSON.stringify(normalizeSheetDrawing(root));
    const open = () => {
      try {
        const session = sessionRef.value;
        if (
          !session ||
          request !== equationOpenRequest ||
          options.getActiveSheet() !== sheet ||
          options.getWorkbook() !== workbook ||
          options.getWorkbookGeneration() !== generation ||
          options.getWorkbookRevision() !== revision ||
          !sheet.drawings?.includes(root) ||
          JSON.stringify(normalizeSheetDrawing(root)) !== fingerprint
        )
          return false;
        const opened = path
          ? isShapeGroupDrawing(root) && session.beginOwned(root, path)
          : root.kind === "equation" && session.begin(root);
        if (!opened) return false;
        options.closeCompetingDrawingsAndPanes();
        return true;
      } catch {
        return false;
      }
    };
    if (afterCommit) {
      void nextTick(open);
      return true;
    }
    return open();
  }

  function beginEquationEditWithSession(
    request: number,
    drawing: EquationRootEditSource,
    sheet: Sheet,
    workbook: Workbook,
    generation: number,
    revision: number,
    fingerprint: string,
  ): boolean {
    const session = sessionRef.value;
    if (!session || request !== equationOpenRequest) return false;
    const current = session.snapshot.value;
    if (current && current.source !== drawing && !session.callbacks.value?.commit()) return false;
    const target = sheet.drawings?.find((root) => root.id === drawing.id);
    if (
      options.getActiveSheet() !== sheet ||
      options.getWorkbook() !== workbook ||
      options.getWorkbookGeneration() !== generation ||
      target?.kind !== "equation" ||
      JSON.stringify(normalizeSheetDrawing(target)) !== fingerprint
    )
      return false;
    return beginPreparedEquation(
      request,
      target,
      undefined,
      options.getWorkbookRevision() !== revision,
    );
  }

  function beginEquationEdit(drawing: EquationRootEditSource): boolean {
    const request = ++equationOpenRequest,
      sheet = options.getActiveSheet(),
      workbook = options.getWorkbook(),
      generation = options.getWorkbookGeneration(),
      revision = options.getWorkbookRevision();
    if (!sheet.drawings?.includes(drawing)) return false;
    const fingerprint = JSON.stringify(normalizeSheetDrawing(drawing));
    if (sessionRef.value) {
      return beginEquationEditWithSession(
        request,
        drawing,
        sheet,
        workbook,
        generation,
        revision,
        fingerprint,
      );
    }
    void ensureEquationLoaded().then(() => {
      beginEquationEditWithSession(
        request,
        drawing,
        sheet,
        workbook,
        generation,
        revision,
        fingerprint,
      );
    });
    return true;
  }

  function editOwnedDrawingWithSession(
    request: number,
    root: ShapeGroupDrawing,
    path: ShapeGroupPath,
    node: ReturnType<typeof findShapeGroupNode> extends infer R
      ? R extends { node: infer N }
        ? N
        : never
      : never,
    sheet: Sheet,
    workbook: Workbook,
    generation: number,
    revision: number,
    fingerprint: string,
  ): boolean {
    const session = sessionRef.value;
    if (!session || request !== equationOpenRequest) return false;
    const current = session.snapshot.value;
    if (
      current &&
      (current.root !== root || current.source !== node) &&
      !session.callbacks.value?.commit()
    )
      return false;
    const owner = sheet.drawings?.find((drawing) => drawing.id === root.id);
    if (
      options.getActiveSheet() !== sheet ||
      options.getWorkbook() !== workbook ||
      options.getWorkbookGeneration() !== generation ||
      !isShapeGroupDrawing(owner) ||
      JSON.stringify(findShapeGroupNode(owner, path)?.node) !== fingerprint
    )
      return false;
    return beginPreparedEquation(
      request,
      owner,
      [...path],
      options.getWorkbookRevision() !== revision,
    );
  }

  function editOwnedDrawing(root: ShapeGroupDrawing, path: ShapeGroupPath): boolean {
    const request = ++equationOpenRequest;
    const node = findShapeGroupNode(root, path)?.node;
    if (!isSheetGroupedEquationDrawing(node)) return options.editGroupLeafDrawing(root, path);
    const sheet = options.getActiveSheet(),
      workbook = options.getWorkbook(),
      generation = options.getWorkbookGeneration(),
      revision = options.getWorkbookRevision(),
      fingerprint = JSON.stringify(node);
    if (!sheet.drawings?.includes(root)) return false;
    if (sessionRef.value) {
      return editOwnedDrawingWithSession(
        request,
        root,
        path,
        node,
        sheet,
        workbook,
        generation,
        revision,
        fingerprint,
      );
    }
    void ensureEquationLoaded().then(() => {
      editOwnedDrawingWithSession(
        request,
        root,
        path,
        node,
        sheet,
        workbook,
        generation,
        revision,
        fingerprint,
      );
    });
    return true;
  }

  const equationInsertHandler = computed(() => {
    const workbook = options.getWorkbook(),
      sheet = options.getActiveSheet(),
      generation = options.getWorkbookGeneration(),
      revision = options.getWorkbookRevision();
    const applyInsert = (
      preset: EquationPresetId | null,
      session: ReturnType<typeof useEquationEditSession>,
      catalog: EquationCatalogModule,
    ): boolean => {
      if (
        options.getWorkbook() !== workbook ||
        options.getActiveSheet() !== sheet ||
        options.getWorkbookGeneration() !== generation ||
        options.getWorkbookRevision() !== revision
      )
        return false;
      if (session.snapshot.value && !session.callbacks.value?.commit()) return false;
      const textDocument = preset
        ? catalog.createEquationPreset(preset, session.createId)
        : {
            kind: "equation-document-v1" as const,
            body: { kind: "sequence" as const, id: session.createId(), children: [] },
          };
      return session.insert(textDocument);
    };
    return (preset: EquationPresetId | null): boolean => {
      if (sessionRef.value && catalogModule) {
        return applyInsert(preset, sessionRef.value, catalogModule);
      }
      void ensureEquationLoaded().then(({ session, catalog }) => {
        applyInsert(preset, session, catalog);
      });
      return true;
    };
  });

  const equationMatrixCell = computed(() => {
    const state = equationEdit.snapshot.value,
      node = equationEdit.selectedStructure.value;
    if (!state?.draft || node?.kind !== "matrix") return { row: 0, column: 0 };
    for (let row = 0; row < node.rows.length; row++)
      for (let column = 0; column < node.rows[row]!.length; column++) {
        if (node.rows[row]![column]!.id === state.draft.selection.slotId) return { row, column };
      }
    return { row: 0, column: 0 };
  });

  function insertEquationTemplate(id: string): boolean {
    const session = sessionRef.value,
      state = session?.snapshot.value;
    if (!session || !catalogModule || !state?.draft || state.mode !== "structured") return false;
    try {
      return (
        session.callbacks.value?.action({
          type: "insert-nodes",
          selection: state.draft.selection,
          nodes: [catalogModule.createEquationTemplate(id, session.createId)],
        }) === true
      );
    } catch {
      return false;
    }
  }

  function insertEquationSymbol(payload: EquationSymbolInsertion): boolean {
    const session = sessionRef.value,
      state = session?.snapshot.value;
    if (!session || !state?.draft || state.mode !== "structured") return false;
    return (
      session.callbacks.value?.action({
        type: "insert-nodes",
        selection: state.draft.selection,
        nodes: [{ kind: payload.kind, id: session.createId(), value: payload.value }],
      }) === true
    );
  }

  function insertEquationNormalText(): boolean {
    return equationEdit.callbacks.value?.toggleNormalText() === true;
  }

  function editEquationMathOption(action: EquationDraftAction): boolean {
    return equationEdit.callbacks.value?.action(action) === true;
  }

  return {
    equationEdit,
    equationPlaceholdersHidden,
    cancelPendingEquationOpen,
    beginEquationEdit,
    editOwnedDrawing,
    equationInsertHandler,
    equationMatrixCell,
    insertEquationTemplate,
    insertEquationSymbol,
    insertEquationNormalText,
    editEquationMathOption,
  };
}
