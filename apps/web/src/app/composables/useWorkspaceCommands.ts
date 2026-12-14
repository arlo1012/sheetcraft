import {
  assertWorkbookShapeSupport,
  assertShapeCommandSupport,
  UnsupportedShapeFrameDocumentError,
} from "../../modules/sheet-drawings/shape-document-support";
import {
  assertWorkbookPictureSupport,
  assertPictureCommandSupport,
} from "../../modules/sheet-images/picture-document-support";
import { UnsupportedPicturePaintError } from "../../modules/sheet-images/picture-paint-effects";
import { ref, toRaw } from "vue";
import { canEditCell } from "@sheetcraft/core";
import {
  createAdjustCellIndentCommand,
  createAdjustCellNumberFormatDecimalsCommand,
  createApplyCellBordersCommand,
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
  createDeleteSheetAxisCommand,
  createInsertSheetAxisCommand,
  FULL_WORKBOOK_MUTATION,
  planFloatingPictureToCell,
  getWorkbookOperation,
  createSetCellContentCommand,
  type WorkbookCommand,
  type WorkbookCommandMutation,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import { createWorkbookCalculationSession } from "@sheetcraft/core/formula";
import {
  executeWorkbookCommandDetailed,
  executeReplaceableWorkbookCommandDetailed,
  replayWorkbookHistoryDetailed,
  type WorkbookSession,
  type ReplaceableWorkbookCommandToken,
} from "@sheetcraft/core/history";
import type { CellAddress, CellRange, Sheet } from "@sheetcraft/core/workbook";
import { validateDuplicateEntries } from "@sheetcraft/core/duplicate-values";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import type { SheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import type { MessageKey } from "../../shared/i18n";
import type { TypedEventBus } from "../../shared/runtime/typed-event-bus";
import type { WorkspaceEvents } from "../../shared/runtime/workspace-runtime";

type CommandOptions = {
  session: WorkbookSession;
  viewStates: Map<string, SheetGridViewState>;
  events?: TypedEventBus<WorkspaceEvents>;
  showWorkspaceStatus: (status: { key: MessageKey }) => void;
};

/** Coordinate command checks, history, calculation and revision events for one workspace. */
export function useWorkspaceCommands(options: CommandOptions) {
  const { session, viewStates, showWorkspaceStatus } = options;
  let lastRepeatable: WorkbookCommand | undefined;
  let calculation = createWorkbookCalculationSession(toRaw(session.workbook));
  const workbookVersion = ref(0);
  const structureRevision = ref(0);
  const calculationVersion = ref(0);
  const workbookGeneration = ref(0);

  function collectCommandSheetIds(command: WorkbookCommand, sheetIds: Set<string>): void {
    if (command.type === "setCellContents") {
      for (const change of command.changes) {
        sheetIds.add(change.sheetId);
      }
      if (command.clearRange) sheetIds.add(command.clearRange.sheetId);
      if (command.tableColumnFill) sheetIds.add(command.tableColumnFill.sheetId);
      for (const item of command.conditionalFormats ?? []) sheetIds.add(item.sheetId);
    } else if (command.type === "addSheet") {
      sheetIds.add(command.sheet.id);
    } else if (command.type === "setSheetsWatermark") {
      for (const sheetId of command.sheetIds) sheetIds.add(sheetId);
    } else if (command.type === "restoreTableTransaction") {
      for (const state of command.states) sheetIds.add(state.sheetId);
    } else if (command.type === "replaceSheetDrawingCollections") {
      for (const collection of command.collections) sheetIds.add(collection.sheetId);
    } else if ("sheetId" in command) {
      sheetIds.add(command.sheetId);
    }
  }

  function pruneViewStates(): void {
    // Only deleted sheets can leave view state whose lifetime depends on history.
    if (!Array.from(viewStates.keys()).some((id) => !session.workbook.sheets.has(id))) return;
    const retainedSheetIds = new Set(session.workbook.sheets.keys());
    for (const entry of [...session.history.undoStack, ...session.history.redoStack]) {
      collectCommandSheetIds(entry.command, retainedSheetIds);
    }
    for (const sheetId of viewStates.keys()) {
      if (!retainedSheetIds.has(sheetId)) {
        viewStates.delete(sheetId);
      }
    }
  }

  function publishMutation(
    source: WorkspaceEvents["command:executed"]["source"],
    command: WorkbookCommand,
    mutation: WorkbookCommandMutation,
    operation = getWorkbookOperation(command),
    replaced?: WorkbookCommand,
  ): void {
    if (mutation.calculationInvalidation === "none") {
      calculation.invalidateCells([]);
    } else if (
      mutation.calculationInvalidation === "cells" &&
      mutation.changedContentCells &&
      calculation.shouldTargetCells(mutation.changedContentCells.length)
    ) {
      calculation.invalidateCells(mutation.changedContentCells);
    } else {
      calculation.invalidate();
    }
    if (!mutation.layoutStable) structureRevision.value = workbookVersion.value + 1;
    workbookVersion.value += 1;
    pruneViewStates();
    if (!options.events) return;
    const targets = new Set<string>();
    if (replaced) collectCommandSheetIds(replaced, targets);
    collectCommandSheetIds(command, targets);
    options.events.emit(
      "command:executed",
      Object.freeze({
        source,
        operation,
        sheetId: session.workbook.activeSheetId,
        activeSheetId: session.workbook.activeSheetId,
        targetSheetIds: Object.freeze([...targets]),
        generation: workbookGeneration.value,
        revision: workbookVersion.value,
      }),
    );
  }

  function canApplyVisuals(command: WorkbookCommand, replaced?: WorkbookCommand): boolean {
    try {
      // Read the current document on every admission, without proxying every
      // cell in a read-only scan. All writes still go through the reactive session.
      const workbook = toRaw(session.workbook);
      assertWorkbookShapeSupport(workbook);
      assertShapeCommandSupport(command);
      if (replaced) {
        assertShapeCommandSupport(replaced);
        assertPictureCommandSupport(replaced, workbook);
      }
      assertWorkbookPictureSupport(workbook);
      assertPictureCommandSupport(command, workbook);
      return true;
    } catch (error) {
      if (error instanceof UnsupportedShapeFrameDocumentError) {
        showWorkspaceStatus({ key: "persistence.unsupportedShapes" });
      } else if (error instanceof UnsupportedPicturePaintError) {
        showWorkspaceStatus({ key: "picture.groupReflectionUnsupported" });
      } else {
        throw error;
      }
      return false;
    }
  }

  function prepareCommand(
    command: WorkbookCommand,
    source: WorkspaceEvents["command:executed"]["source"],
    replaced?: WorkbookCommand,
    allowDuplicateEntry = false,
  ): boolean {
    if (!canApplyVisuals(command, replaced)) return false;
    // History restores previously accepted data, including confirmed duplicates.
    if (
      (source === "execute" || source === "replaceable") &&
      !(allowDuplicateEntry && command.type === "setCellContents" && command.changes.length === 1)
    ) {
      assertDuplicateEntriesAreAllowed(command);
    }
    calculation.prepareMutation(
      command.type === "setWorkbookCalculation" ? command.calculation.mode : undefined,
    );
    return true;
  }

  function execute(
    command: WorkbookCommand,
    operation?: WorkbookOperation,
    executeOptions: {
      allowDuplicateEntry?: boolean;
      suppressRepeat?: boolean;
      acceptUnchanged?: boolean;
    } = {},
  ): boolean {
    let result: ReturnType<typeof executeWorkbookCommandDetailed>;
    try {
      if (!prepareCommand(command, "execute", undefined, executeOptions.allowDuplicateEntry))
        return false;
      result = executeWorkbookCommandDetailed(session, command, operation);
    } catch (error) {
      if (
        error instanceof WorkbookDomainError &&
        (error.data.code === "sheet_protected" ||
          error.data.code === "workbook_protected" ||
          error.data.code === "pivot_result_protected")
      ) {
        showWorkspaceStatus({
          key:
            error.data.code === "pivot_result_protected"
              ? "pivot.resultProtected"
              : error.data.code === "workbook_protected"
                ? "review.workbookProtected"
                : "review.cellsProtected",
        });
        return false;
      }
      throw error;
    }
    if (result.changed) {
      // F4 cannot repeat a matrix. Do not retain the paste payload after the edit.
      if (
        executeOptions.suppressRepeat ||
        (command.type === "setCellContents" && command.changes.length !== 1)
      )
        lastRepeatable = undefined;
      else if (repeatableCommandTypes.has(command.type)) lastRepeatable = command;
      publishMutation("execute", command, result.mutation, operation);
    }
    return result.changed || executeOptions.acceptUnchanged === true;
  }

  function executeReplaceableCommand(
    command: WorkbookCommand,
    token?: ReplaceableWorkbookCommandToken,
  ) {
    const previous = session.history.undoStack.at(-1);
    const replaced =
      token && previous?.replacementToken === token.id ? previous.command : undefined;
    if (!prepareCommand(command, "replaceable", replaced))
      return { changed: false, accepted: false };
    const result = executeReplaceableWorkbookCommandDetailed(session, token, command);
    if (result.changed) {
      publishMutation(
        "replaceable",
        command,
        result.mutation ?? FULL_WORKBOOK_MUTATION,
        undefined,
        replaced,
      );
    }
    const { mutation: _mutation, ...publicResult } = result;
    return publicResult;
  }

  const repeatableCommandTypes = new Set<WorkbookCommand["type"]>([
    "applyCellStyle",
    "applyCellBorders",
    "applyCellFormat",
    "adjustCellNumberFormatDecimals",
    "adjustCellIndent",
    "insertSheetAxis",
    "deleteSheetAxis",
    "setCellContents",
  ]);
  function assertDuplicateEntriesAreAllowed(command: WorkbookCommand): void {
    const changes =
      command.type === "setCellContents"
        ? command.changes
        : command.type === "convertFloatingImageToCell"
          ? (() => {
              const sheet = session.workbook.sheets.get(command.sheetId);
              const plan = sheet
                ? planFloatingPictureToCell(sheet, command.id, command.path)
                : null;
              return plan
                ? [
                    {
                      sheetId: command.sheetId,
                      address: plan.address,
                      content: { kind: "image" as const, image: plan.image },
                    },
                  ]
                : [];
            })()
          : [];
    if (!changes.length) return;
    const result = validateDuplicateEntries(session.workbook, changes);
    if (!result.valid) {
      throw new WorkbookDomainError(
        {
          code: "invalid_command_payload",
          details: { field: "duplicate", sheetId: result.sheetId, ruleId: result.ruleId },
        },
        "A duplicate value is not allowed in this range.",
      );
    }
  }

  function repeatLastAction(sheet: Sheet, address: CellAddress, range: CellRange): void {
    const last = lastRepeatable;
    if (!last) return;
    const sheetId = sheet.id;
    switch (last.type) {
      case "applyCellStyle":
        execute(createApplyCellStyleCommand(sheetId, range, last.patch), "format.cells");
        break;
      case "applyCellBorders":
        execute(createApplyCellBordersCommand(sheetId, range, last.action), "format.borders");
        break;
      case "applyCellFormat":
        execute(createApplyCellFormatCommand(sheetId, range, last.change), "format.cells");
        break;
      case "adjustCellNumberFormatDecimals":
        execute(
          createAdjustCellNumberFormatDecimalsCommand(sheetId, range, last.delta),
          "format.cells",
        );
        break;
      case "adjustCellIndent":
        execute(createAdjustCellIndentCommand(sheetId, range, last.delta), "format.cells");
        break;
      case "insertSheetAxis":
        execute(
          createInsertSheetAxisCommand(
            sheetId,
            last.axis,
            last.axis === "row" ? address.row : address.column,
            last.count,
          ),
          "structure.insert",
        );
        break;
      case "deleteSheetAxis":
        execute(
          createDeleteSheetAxisCommand(
            sheetId,
            last.axis,
            last.axis === "row" ? address.row : address.column,
            last.count,
          ),
          "structure.delete",
        );
        break;
      case "setCellContents":
        if (last.changes.length === 1 && canEditCell(sheet, address)) {
          execute(
            createSetCellContentCommand(sheetId, address, last.changes[0]!.content),
            "cells.edit",
          );
        }
        break;
    }
  }

  function applyHistory(source: "undo" | "redo"): boolean {
    const applied = replayWorkbookHistoryDetailed(session, source, (command) =>
      prepareCommand(command, source),
    );
    if (!applied) return false;
    publishMutation(source, applied.entry.command, applied.mutation, applied.entry.operation);
    return true;
  }

  function onWorkbookReplaced() {
    calculation = createWorkbookCalculationSession(toRaw(session.workbook));
    lastRepeatable = undefined;
    workbookGeneration.value += 1;
    structureRevision.value = workbookVersion.value + 1;
    workbookVersion.value += 1;
    options.events?.emit("workbook:replaced", { generation: workbookGeneration.value });
  }

  function recalculate() {
    calculation.recalculate();
    calculationVersion.value += 1;
    options.events?.emit(
      "calculation:recalculated",
      Object.freeze({
        generation: workbookGeneration.value,
        revision: workbookVersion.value,
        calculationRevision: calculationVersion.value,
      }),
    );
  }

  return {
    workbookVersion,
    structureRevision,
    calculationVersion,
    workbookGeneration,
    getEvaluator: (sheetId: string) => calculation.getEvaluator(sheetId),
    execute,
    executeReplaceableCommand,
    repeatLastAction,
    onWorkbookReplaced,
    recalculate,
    undo: () => applyHistory("undo"),
    redo: () => applyHistory("redo"),
  };
}
