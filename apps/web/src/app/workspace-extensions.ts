import { onScopeDispose } from "vue";
import {
  createBatchSetCellContentsCommand,
  type SetCellContentsCommand,
} from "@sheetcraft/core/commands";
import {
  getCell,
  getColumnWidth,
  getRowHeight,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type CellRange,
  type Sheet,
} from "@sheetcraft/core/workbook";
import { isCellInRange } from "@sheetcraft/sheet-engine/selection";
import { createBrowserIdFactory } from "../shared/runtime/browser-id-factory";
import type { WorkspaceRuntime } from "../shared/runtime/workspace-runtime";

type HostActions = {
  hasStableSelection: () => boolean;
  apply: (command: SetCellContentsCommand) => boolean;
};
type Revision = Readonly<{ generation: number; revision: number }>;
type Receipt = Readonly<{ planId: string; count: number; revision: number }>;

function requireCondition(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

function readPlainNumbers(sheet: Sheet, { start, end }: CellRange) {
  const height = end.row - start.row + 1;
  const width = end.column - start.column + 1;
  requireCondition(
    [start.row, start.column, end.row, end.column].every(Number.isSafeInteger) &&
      start.row >= 0 &&
      start.column >= 0 &&
      end.row < MAX_SHEET_ROWS &&
      end.column < MAX_SHEET_COLUMNS &&
      height > 0 &&
      width > 0 &&
      height * width <= 100,
    "invalid-selection",
  );
  // Even a single edit adjacent to a table can expand it. Conditional formats can hide values.
  requireCondition(
    !sheet.properties.hidden &&
      !sheet.properties.protected &&
      !sheet.dashboard &&
      !sheet.filter &&
      ![
        sheet.tables,
        sheet.pivotTables,
        sheet.mergedCells,
        sheet.dataValidations,
        sheet.duplicateRules,
        sheet.outlineGroups,
        sheet.conditionalFormats,
        sheet.subtotalMetadata,
      ].some((items) => items?.length),
    "unsupported-sheet",
  );
  const cells = [];
  for (let row = start.row; row <= end.row; row++) {
    requireCondition(getRowHeight(sheet, row) > 0, "hidden-row");
    for (let column = start.column; column <= end.column; column++) {
      requireCondition(getColumnWidth(sheet, column) > 0, "hidden-column");
      const cell = getCell(sheet, { row, column });
      requireCondition(
        cell?.content?.kind === "literal" &&
          typeof cell.content.value === "number" &&
          Number.isFinite(cell.content.value) &&
          !cell.style &&
          !cell.namedStyle &&
          !cell.hyperlink &&
          !cell.note &&
          !cell.sparkline,
        "unsupported-cell",
      );
      cells.push(Object.freeze({ row, column, value: cell.content.value }));
    }
  }
  return Object.freeze(cells);
}

function requireReady(runtime: WorkspaceRuntime, actions: HostActions) {
  requireCondition(!runtime.isBusy() && !runtime.coordinator.hasActiveEdit(), "busy");
  requireCondition(actions.hasStableSelection(), "selection-unavailable");
}

function captureNumberSelection(
  runtime: WorkspaceRuntime,
  actions: HostActions,
  nextId: ReturnType<typeof createBrowserIdFactory>,
) {
  requireReady(runtime, actions);
  const sheet = runtime.getActiveSheet();
  const range = runtime.getSelectionRange();
  requireCondition(isCellInRange(runtime.getActiveAddress(), range), "invalid-selection");
  const cells = readPlainNumbers(sheet, range);
  const sheetId = sheet.id;
  const generation = runtime.workbookGeneration.value;
  const revision = runtime.workbookRevision.value;
  const snapshot = Object.freeze({ generation, revision, sheetId, cells });
  const expiresAt = Date.now() + 60_000;
  const changes = Object.freeze(
    cells.flatMap(({ row, column, value: before }) => {
      const after = Math.trunc(before) || 0;
      return before === after ? [] : [Object.freeze({ row, column, before, after })];
    }),
  );
  const plan = changes.length
    ? Object.freeze({
        planId: nextId("truncate"),
        sheetId,
        generation,
        revision,
        expiresAt,
        changes,
      })
    : undefined;
  return { runtime, actions, sheet, snapshot, plan, expiresAt };
}

// Retained tool references must release the sheet, snapshot and host together on revocation.
function createNumberGrant(initial: ReturnType<typeof captureNumberSelection>) {
  let state: typeof initial | "expired" | "stale" = initial;
  const { expiresAt } = initial;
  let receipt: Receipt | undefined;
  let submitting = false;
  let proposed = false;
  const timer = setTimeout(dispose, Math.max(0, expiresAt - Date.now()));

  function revoke(error: "expired" | "stale") {
    if (state === "expired") return;
    if (state !== "stale") clearTimeout(timer);
    state = error;
  }

  function dispose() {
    revoke("expired");
  }

  function checkAccess() {
    if (Date.now() >= expiresAt) dispose();
    if (typeof state === "string") throw new Error(state);
    const { runtime, sheet, snapshot } = state;
    requireCondition(
      snapshot.generation === runtime.workbookGeneration.value &&
        sheet === runtime.getActiveSheet(),
      "stale",
    );
    return state;
  }

  function readSelection() {
    const selectionState = checkAccess();
    const {
      runtime,
      actions,
      sheet,
      snapshot: { cells, revision },
    } = selectionState;
    requireReady(runtime, actions);
    requireCondition(!submitting && revision === runtime.workbookRevision.value, "stale");
    const selection = runtime.getSelectionRange();
    const first = cells[0]!;
    const last = cells[cells.length - 1]!;
    requireCondition(
      selection.start.row === first.row &&
        selection.start.column === first.column &&
        selection.end.row === last.row &&
        selection.end.column === last.column &&
        isCellInRange(runtime.getActiveAddress(), selection),
      "selection-changed",
    );
    const live = readPlainNumbers(sheet, selection);
    requireCondition(
      live.every((cell, index) => cell.value === cells[index]!.value),
      "stale",
    );
    return selectionState;
  }

  function previewTruncate(baseRevision: number) {
    const { snapshot, plan } = readSelection();
    requireCondition(snapshot.revision === baseRevision, "stale");
    proposed = true;
    return plan;
  }

  function approve(planId: string) {
    const { runtime, actions, plan } = checkAccess();
    requireCondition(proposed && plan && plan.planId === planId, "missing-plan");
    if (receipt) return receipt;
    readSelection();
    const { changes, sheetId } = plan;
    const command = createBatchSetCellContentsCommand(
      changes.map(({ row, column, after }) => ({
        sheetId,
        address: { row, column },
        content: { kind: "literal", value: after },
      })),
    );
    submitting = true;
    try {
      requireCondition(actions.apply(command), "rejected");
      receipt = Object.freeze({
        planId,
        count: changes.length,
        revision: runtime.workbookRevision.value,
      });
      return receipt;
    } finally {
      submitting = false;
    }
  }

  const grant = Object.freeze({
    tools: Object.freeze({ readNumbers: () => readSelection().snapshot, previewTruncate }),
    review: () => {
      const { plan } = readSelection();
      return proposed ? plan : undefined;
    },
    approve,
    dispose,
  });
  return { grant, revoke, generation: initial.snapshot.generation };
}

// Hosts can retain a stop handle after unmount. Drop its link to the listener and workspace.
function unsubscribeOnce(cleanup: (() => void) | undefined) {
  return () => {
    const release = cleanup;
    cleanup = undefined;
    release?.();
  };
}

/** Created by SpreadsheetWorkspace. Only the two tools of an explicit grant may cross an agent bridge. */
export function createWorkspaceExtensions(runtime: WorkspaceRuntime, actions: HostActions) {
  const nextId = createBrowserIdFactory();
  const subscriptions = new Set<() => void>();
  let closed = false;
  let currentGrant: ReturnType<typeof createNumberGrant> | undefined;
  const stopReplacement = runtime.events.on("workbook:replaced", ({ generation }) => {
    if (currentGrant && currentGrant.generation !== generation) currentGrant.revoke("stale");
  });
  onScopeDispose(() => {
    closed = true;
    currentGrant?.revoke("expired");
    stopReplacement();
    for (const off of subscriptions) off();
    subscriptions.clear();
  });

  function watchChanges(listener: (change: Revision) => unknown) {
    requireCondition(!closed, "closed");
    const off = runtime.events.on("command:executed", async ({ generation, revision }) => {
      // Deliver after the command stack unwinds. The bus isolates rejected observers.
      await Promise.resolve();
      if (subscriptions.has(stop) && generation === runtime.workbookGeneration.value) {
        await listener(Object.freeze({ generation, revision }));
      }
    });
    const stop = unsubscribeOnce(() => {
      subscriptions.delete(stop);
      off();
    });
    subscriptions.add(stop);
    return stop;
  }

  function openNumberSelection() {
    requireCondition(!closed, "closed");
    const selection = captureNumberSelection(runtime, actions, nextId);
    currentGrant?.revoke("expired");
    currentGrant = createNumberGrant(selection);
    return currentGrant.grant;
  }

  return Object.freeze({ watchChanges, openNumberSelection });
}
