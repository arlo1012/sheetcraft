import { hasWorkbookTextReferencesToSheet } from "./text-references.js";
import { createCalculatedColumnPlanningWorkbook } from "../table-calculated-columns.js";
import {
  applyWorkbookCommand,
  applyWorkbookCommandDetailed,
  type ApplyWorkbookCommandOptions,
} from "./apply.js";
import { mergeWorkbookCommandMutations, type WorkbookCommandMutation } from "./mutation.js";
import type {
  BatchCommandsCommand,
  BatchDeleteSheetAxesCommand,
  DeleteSheetAxisCommand,
  RestoreSheetAxisSliceCommand,
  WorkbookCommand,
} from "./contracts.js";
import { invalidCommandPayload } from "./helpers.js";
import type { Workbook } from "../workbook.js";

export function createBatchDeleteSheetAxesCommand(
  commands: readonly DeleteSheetAxisCommand[],
): BatchDeleteSheetAxesCommand {
  if (!commands.length)
    throw invalidCommandPayload("commands", commands, "A batch must not be empty.");
  const sheetId = commands[0]!.sheetId;
  if (
    commands.some((command) => command.type !== "deleteSheetAxis" || command.sheetId !== sheetId)
  ) {
    throw invalidCommandPayload(
      "commands",
      commands,
      "All batch deletions must target the same sheet.",
    );
  }
  return { type: "batchDeleteSheetAxes", sheetId, commands: [...commands] };
}

function isBatchMember(
  command: WorkbookCommand,
): command is DeleteSheetAxisCommand | RestoreSheetAxisSliceCommand {
  return (
    command.type === "deleteSheetAxis" ||
    (command.type === "restoreSheetState" && "axis" in command && command.operation === "delete")
  );
}

/** Applies disjoint axis deletes atomically and records one history entry. */
export function applyBatchDeleteSheetAxesCommand(
  workbook: Workbook,
  command: BatchDeleteSheetAxesCommand,
  options?: ApplyWorkbookCommandOptions,
): BatchDeleteSheetAxesCommand | null {
  if (!command.commands.length) {
    throw invalidCommandPayload("commands", command.commands, "A batch must not be empty.");
  }
  if (
    command.commands.some((nested) => nested.sheetId !== command.sheetId || !isBatchMember(nested))
  ) {
    throw invalidCommandPayload(
      "commands",
      command.commands,
      "Only deletes and their structural inverses are supported in this batch.",
    );
  }

  if (hasWorkbookTextReferencesToSheet(workbook, command.sheetId)) {
    // The strict planning clone deeply detaches sheet state and names. Axis commands
    // never write shared workbook theme/style catalogs. Admit the entire referenced
    // batch before the first live cell, dimension, metadata or owner assignment.
    const planning = createCalculatedColumnPlanningWorkbook(workbook);
    for (const nested of command.commands) applyWorkbookCommand(planning, nested);
  }

  const inverses: Array<DeleteSheetAxisCommand | RestoreSheetAxisSliceCommand> = [];
  try {
    for (const nested of command.commands) {
      const inverse = applyWorkbookCommand(workbook, nested, options);
      if (inverse) {
        if (!isBatchMember(inverse)) throw new Error("Unexpected axis delete inverse.");
        inverses.push(inverse);
      }
    }
  } catch (error) {
    for (const inverse of inverses.reverse()) applyWorkbookCommand(workbook, inverse, { fromHistory: true });
    throw error;
  }
  return inverses.length
    ? {
        type: "batchDeleteSheetAxes",
        sheetId: command.sheetId,
        commands: inverses.reverse(),
      }
    : null;
}

export function createBatchCommandsCommand(
  commands: readonly WorkbookCommand[],
  sheetId?: string,
): BatchCommandsCommand {
  if (!Array.isArray(commands)) {
    throw invalidCommandPayload("commands", commands, "Expected an array of commands.");
  }
  if (sheetId !== undefined && (typeof sheetId !== "string" || !sheetId.trim())) {
    throw invalidCommandPayload("sheetId", sheetId);
  }
  return sheetId !== undefined
    ? { type: "batchCommands", sheetId, commands: [...commands] }
    : { type: "batchCommands", commands: [...commands] };
}

export function applyBatchCommandsCommandDetailed(
  workbook: Workbook,
  command: BatchCommandsCommand,
  options?: ApplyWorkbookCommandOptions,
): { inverse: BatchCommandsCommand; mutation: WorkbookCommandMutation } | null {
  if (!Array.isArray(command.commands)) {
    throw invalidCommandPayload("commands", command.commands, "Expected an array of commands.");
  }
  const batchSheetId = "sheetId" in command ? command.sheetId : undefined;
  if (
    batchSheetId !== undefined &&
    (typeof batchSheetId !== "string" || !batchSheetId.trim())
  ) {
    throw invalidCommandPayload("sheetId", batchSheetId);
  }
  const inverses: WorkbookCommand[] = [];
  let mutation: WorkbookCommandMutation | null = null;
  try {
    for (const nested of command.commands) {
      const applied = applyWorkbookCommandDetailed(workbook, nested, options);
      if (!applied) continue;
      inverses.push(applied.inverse);
      mutation = mutation
        ? mergeWorkbookCommandMutations(mutation, applied.mutation)
        : applied.mutation;
    }
  } catch (error) {
    for (const inverse of inverses.reverse()) {
      applyWorkbookCommand(workbook, inverse, { fromHistory: true });
    }
    throw error;
  }
  if (inverses.length === 0 || !mutation) return null;
  return {
    inverse:
      batchSheetId !== undefined
        ? {
            type: "batchCommands",
            sheetId: batchSheetId,
            commands: inverses.reverse(),
          }
        : {
            type: "batchCommands",
            commands: inverses.reverse(),
          },
    mutation,
  };
}
