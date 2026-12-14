import { applyWorkbookCommandDetailed } from "./commands/apply.js";
import {
  getWorkbookOperation,
  type WorkbookCommand,
  type WorkbookOperation,
} from "./commands/contracts.js";
import {
  mergeWorkbookCommandMutations,
  type WorkbookCommandMutation,
} from "./commands/mutation.js";
import type { IdFactory } from "./runtime.js";
import { createWorkbook, type Workbook } from "./workbook.js";

export type { WorkbookCommandMutation };

export type HistoryEntry = {
  command: WorkbookCommand;
  operation: WorkbookOperation;
  replacementToken?: number;
};

export type WorkbookHistory = {
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  maxEntries: number;
  revision: number;
  nextReplacementToken: number;
  replacementScope: number;
  /** The one replaceable interaction that may still alter the newest entry. */
  activeReplacementToken?: number;
};

let nextReplacementScope = 1;

export type WorkbookSession = {
  workbook: Workbook;
  history: WorkbookHistory;
  idFactory: IdFactory;
};

// WorkbookSession is intentionally mutable so hosts can load another document into
// it. Keep this runtime association out of persisted history, and use non-enumerable
// symbol tokens rather than WeakMap object identity (Vue may proxy the session,
// workbook, and history objects; symbol reads/writes pass through Proxy traps to the
// underlying target).
const WORKBOOK_INSTANCE_TOKEN = Symbol("sheetcraft.history.workbookToken");
const HISTORY_WORKBOOK_TOKEN = Symbol("sheetcraft.history.boundWorkbookToken");
let nextWorkbookInstanceToken = 1;

type TokenTaggedObject = object & Record<symbol, number | undefined>;

function getWorkbookInstanceToken(workbook: Workbook): number {
  const tagged = workbook as TokenTaggedObject;
  const existing = tagged[WORKBOOK_INSTANCE_TOKEN];
  if (typeof existing === "number") return existing;
  const assigned = nextWorkbookInstanceToken++;
  Object.defineProperty(workbook, WORKBOOK_INSTANCE_TOKEN, {
    value: assigned,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  return assigned;
}

function getBoundWorkbookToken(history: WorkbookHistory): number | undefined {
  return (history as TokenTaggedObject)[HISTORY_WORKBOOK_TOKEN];
}

function setBoundWorkbookToken(history: WorkbookHistory, token: number): void {
  Object.defineProperty(history, HISTORY_WORKBOOK_TOKEN, {
    value: token,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

function syncHistoryWorkbook(session: WorkbookSession): void {
  const currentToken = getWorkbookInstanceToken(session.workbook);
  const trackedToken = getBoundWorkbookToken(session.history);
  if (trackedToken === undefined) {
    setBoundWorkbookToken(session.history, currentToken);
    return;
  }
  if (trackedToken === currentToken) return;
  session.history.undoStack.splice(0);
  session.history.redoStack.splice(0);
  session.history.revision += 1;
  session.history.activeReplacementToken = undefined;
  setBoundWorkbookToken(session.history, currentToken);
}

function trimEntries(entries: HistoryEntry[], maxEntries: number): void {
  const overflow = entries.length - Math.max(0, maxEntries);
  if (overflow > 0) entries.splice(0, overflow);
}

function pushEntry(entries: HistoryEntry[], entry: HistoryEntry, maxEntries: number): void {
  entries.push(entry);
  trimEntries(entries, maxEntries);
}

export function createWorkbookHistory(maxEntries = 100): WorkbookHistory {
  return {
    undoStack: [],
    redoStack: [],
    maxEntries,
    revision: 0,
    nextReplacementToken: 1,
    replacementScope: nextReplacementScope++,
  };
}

export function createWorkbookSession(options: {
  workbook?: Workbook;
  idFactory: IdFactory;
}): WorkbookSession {
  return {
    workbook: options.workbook ?? createWorkbook({ idFactory: options.idFactory }),
    history: createWorkbookHistory(),
    idFactory: options.idFactory,
  };
}

export type ExecuteWorkbookCommandResult =
  | { changed: false }
  | { changed: true; mutation: WorkbookCommandMutation };

export function executeWorkbookCommandDetailed(
  session: WorkbookSession,
  command: WorkbookCommand,
  operation: WorkbookOperation = getWorkbookOperation(command),
): ExecuteWorkbookCommandResult {
  syncHistoryWorkbook(session);
  const applied = applyWorkbookCommandDetailed(session.workbook, command);
  if (!applied) return { changed: false };
  pushEntry(
    session.history.undoStack,
    { command: applied.inverse, operation },
    session.history.maxEntries,
  );
  session.history.redoStack.splice(0);
  session.history.revision += 1;
  session.history.activeReplacementToken = undefined;
  return { changed: true, mutation: applied.mutation };
}

export function executeWorkbookCommand(
  session: WorkbookSession,
  command: WorkbookCommand,
  operation: WorkbookOperation = getWorkbookOperation(command),
): boolean {
  return executeWorkbookCommandDetailed(session, command, operation).changed;
}

export type ReplaceableWorkbookCommandToken = Readonly<{
  scope: number;
  revision: number;
  id: number;
}>;
export type ReplaceableWorkbookCommandResult = Readonly<{
  changed: boolean;
  /** False means the token belongs to an older workbook/history state. */
  accepted: boolean;
  token?: ReplaceableWorkbookCommandToken;
}>;

function createReplacementToken(
  history: WorkbookHistory,
): ReplaceableWorkbookCommandToken | undefined {
  if (history.maxEntries <= 0) return undefined;
  const id = history.nextReplacementToken++;
  history.activeReplacementToken = id;
  return { scope: history.replacementScope, id, revision: history.revision };
}

function currentReplacementToken(
  history: WorkbookHistory,
): ReplaceableWorkbookCommandToken | undefined {
  return history.activeReplacementToken === undefined
    ? undefined
    : {
        scope: history.replacementScope,
        id: history.activeReplacementToken,
        revision: history.revision,
      };
}

function isCurrentReplacementToken(
  history: WorkbookHistory,
  token: ReplaceableWorkbookCommandToken,
): boolean {
  return (
    token.scope === history.replacementScope &&
    token.revision === history.revision &&
    token.id === history.activeReplacementToken
  );
}

export type ReplaceableWorkbookCommandDetailedResult = ReplaceableWorkbookCommandResult & {
  mutation?: WorkbookCommandMutation;
};

/** Replaces only the newest matching operation, preserving its original undo state. */
export function executeReplaceableWorkbookCommandDetailed(
  session: WorkbookSession,
  token: ReplaceableWorkbookCommandToken | undefined,
  command: WorkbookCommand,
  operation: WorkbookOperation = getWorkbookOperation(command),
): ReplaceableWorkbookCommandDetailedResult {
  syncHistoryWorkbook(session);
  const history = session.history;
  const newest = history.undoStack.at(-1);
  if (token && !isCurrentReplacementToken(history, token)) {
    return { changed: false, accepted: false };
  }

  if (token && newest?.replacementToken === token.id) {
    // First restore the captured pre-fill state. A failed replacement must put the
    // workbook back exactly where it was, with the original history entry intact.
    const rollback = applyWorkbookCommandDetailed(session.workbook, newest.command, {
      fromHistory: true,
    });
    if (!rollback) return { changed: false, accepted: false };
    let applied: { inverse: WorkbookCommand; mutation: WorkbookCommandMutation } | null;
    try {
      applied = applyWorkbookCommandDetailed(session.workbook, command);
    } catch (error) {
      applyWorkbookCommandDetailed(session.workbook, rollback.inverse, { fromHistory: true });
      throw error;
    }
    if (!applied) {
      // The chosen mode is the original state. Remove the entry so one undo still
      // restores the state before the fill, rather than re-applying a no-op.
      history.undoStack.pop();
      history.revision += 1;
      return {
        changed: true,
        accepted: true,
        token: currentReplacementToken(history),
        mutation: rollback.mutation,
      };
    }
    newest.command = applied.inverse;
    newest.operation = operation;
    history.revision += 1;
    return {
      changed: true,
      accepted: true,
      token: currentReplacementToken(history),
      mutation: mergeWorkbookCommandMutations(rollback.mutation, applied.mutation),
    };
  }

  // A token can be issued for an initially unchanged fill (or after selecting the
  // original mode), so a later mode choice still owns a single undo entry.
  const applied = applyWorkbookCommandDetailed(session.workbook, command);
  if (!applied) {
    const issued = token ?? createReplacementToken(history);
    return { changed: false, accepted: true, token: issued };
  }
  const issued = token ?? createReplacementToken(history);
  if (!issued) {
    history.redoStack.splice(0);
    history.revision += 1;
    return { changed: true, accepted: true, mutation: applied.mutation };
  }
  pushEntry(
    history.undoStack,
    { command: applied.inverse, operation, replacementToken: issued.id },
    history.maxEntries,
  );
  history.redoStack.splice(0);
  history.revision += 1;
  return {
    changed: true,
    accepted: true,
    token: currentReplacementToken(history),
    mutation: applied.mutation,
  };
}

/** Replaces only the newest matching operation, preserving its original undo state. */
export function executeReplaceableWorkbookCommand(
  session: WorkbookSession,
  token: ReplaceableWorkbookCommandToken | undefined,
  command: WorkbookCommand,
  operation: WorkbookOperation = getWorkbookOperation(command),
): ReplaceableWorkbookCommandResult {
  const { mutation: _mutation, ...result } = executeReplaceableWorkbookCommandDetailed(
    session,
    token,
    command,
    operation,
  );
  return result;
}

export type ReplayWorkbookHistoryResult = {
  entry: HistoryEntry;
  mutation: WorkbookCommandMutation;
};

/** Check each candidate before replay, including those exposed by stale no-ops.
 * A rejected or failed command stays on its stack. Only an applied edit is returned.
 */
export function replayWorkbookHistoryDetailed(
  session: WorkbookSession,
  direction: "undo" | "redo",
  beforeApply?: (command: WorkbookCommand) => boolean,
): ReplayWorkbookHistoryResult | undefined {
  syncHistoryWorkbook(session);
  const history = session.history;
  const source = direction === "undo" ? history.undoStack : history.redoStack;
  const target = direction === "undo" ? history.redoStack : history.undoStack;
  const initialLength = source.length;
  try {
    while (source.length) {
      const entry = source.at(-1)!;
      if (beforeApply && !beforeApply(entry.command)) break;
      const applied = applyWorkbookCommandDetailed(session.workbook, entry.command, {
        fromHistory: true,
      });
      source.pop();
      if (!applied) continue;
      pushEntry(
        target,
        { command: applied.inverse, operation: entry.operation },
        history.maxEntries,
      );
      return { entry, mutation: applied.mutation };
    }
    return undefined;
  } finally {
    if (source.length !== initialLength) {
      history.revision += 1;
      history.activeReplacementToken = undefined;
    }
  }
}

/** Check each candidate before replay, including those exposed by stale no-ops.
 * A rejected or failed command stays on its stack. Only an applied edit is returned.
 */
export function replayWorkbookHistory(
  session: WorkbookSession,
  direction: "undo" | "redo",
  beforeApply?: (command: WorkbookCommand) => boolean,
): HistoryEntry | undefined {
  return replayWorkbookHistoryDetailed(session, direction, beforeApply)?.entry;
}

export function undoWorkbookCommand(session: WorkbookSession): boolean {
  return replayWorkbookHistory(session, "undo") !== undefined;
}

export function redoWorkbookCommand(session: WorkbookSession): boolean {
  return replayWorkbookHistory(session, "redo") !== undefined;
}

export function canUndoWorkbookCommand(session: WorkbookSession): boolean {
  syncHistoryWorkbook(session);
  return session.history.undoStack.length > 0;
}

export function canRedoWorkbookCommand(session: WorkbookSession): boolean {
  syncHistoryWorkbook(session);
  return session.history.redoStack.length > 0;
}
