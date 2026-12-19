import { watch } from "vue";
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
import type { CellContent } from "@sheetcraft/core/formula";
import { cloneCellStyle, areCellStylesEqual, type CellStyle } from "@sheetcraft/core/style";
import type { createBrowserIdFactory } from "../shared/runtime/browser-id-factory";
import type { WorkspaceRuntime } from "../shared/runtime/workspace-runtime";

export type HostActions = {
  hasStableSelection: () => boolean;
  apply: (command: SetCellContentsCommand) => boolean;
};
type Receipt = Readonly<{ planId: string; count: number; revision: number }>;
export type SelectionPermission = "read" | "preview" | "commit";
export const SELECTION_GRANT_DURATION_MS = 60_000;

export function requireCondition(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

export function requirePlainSheet(sheet: Sheet) {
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
}

export type SelectionReader<T> = Readonly<{
  readValue: (content: CellContent) => T;
  allowPresentation?: true;
}>;

// These direct settings do not hide or replace text. Never forward them to a tool.
const presentationKeys = new Set<keyof CellStyle>([
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "fontSize",
  "wrapText",
  "horizontalAlign",
  "verticalAlign",
  "indent",
  "numberFormat",
  "borderTop",
  "borderBottom",
  "borderLeft",
  "borderRight",
]);
function supportsPresentation(style: CellStyle) {
  const kind = style.numberFormat?.kind;
  return (
    (!kind || kind === "currency" || kind === "accounting" || kind === "number") &&
    Object.keys(style).every((key) => presentationKeys.has(key as keyof CellStyle))
  );
}

function readPlainCells<T extends Value>(
  sheet: Sheet,
  { start, end }: CellRange,
  reader: SelectionReader<T>,
) {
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
  requirePlainSheet(sheet);
  const cells = [];
  const styles: (CellStyle | undefined)[] = [];
  for (let row = start.row; row <= end.row; row++) {
    requireCondition(getRowHeight(sheet, row) > 0, "hidden-row");
    for (let column = start.column; column <= end.column; column++) {
      requireCondition(getColumnWidth(sheet, column) > 0, "hidden-column");
      const cell = getCell(sheet, { row, column });
      requireCondition(
        cell?.content &&
          (!cell.style || (reader.allowPresentation && supportsPresentation(cell.style))) &&
          !cell.namedStyle &&
          !cell.hyperlink &&
          !cell.note &&
          !cell.threadedComments?.length &&
          !cell.sparkline,
        "unsupported-cell",
      );
      cells.push(Object.freeze({ row, column, value: reader.readValue(cell.content) }));
      styles.push(cloneCellStyle(cell.style));
    }
  }
  return { cells: Object.freeze(cells), styles };
}

export function requireReady(runtime: WorkspaceRuntime, actions: HostActions) {
  requireCondition(!runtime.isBusy() && !runtime.coordinator.hasActiveEdit(), "busy");
  requireCondition(actions.hasStableSelection(), "selection-unavailable");
}

function captureSelection<T extends Value>(
  runtime: WorkspaceRuntime,
  actions: HostActions,
  reader: SelectionReader<T>,
) {
  requireReady(runtime, actions);
  const sheet = runtime.getActiveSheet();
  const range = runtime.getSelectionRange();
  requireCondition(isCellInRange(runtime.getActiveAddress(), range), "invalid-selection");
  const { cells, styles } = readPlainCells(sheet, range, reader);
  const size = Object.freeze({
    rowCount: range.end.row - range.start.row + 1,
    columnCount: range.end.column - range.start.column + 1,
  });
  const sheetId = sheet.id;
  const generation = runtime.workbookGeneration.value;
  const revision = runtime.workbookRevision.value;
  const snapshot = Object.freeze({ generation, revision, sheetId, cells });
  const expiresAt = Date.now() + SELECTION_GRANT_DURATION_MS;
  return { runtime, actions, sheet, snapshot, size, expiresAt, reader, styles };
}

type Value = string | number;
type ProposedChange<T extends Value> = Readonly<{
  row: number;
  column: number;
  before: T;
  after: T;
}>;
type Plan<T extends Value> = Readonly<{
  planId: string;
  generation: number;
  revision: number;
  expiresAt: number;
  sheetId: string;
  changes: readonly ProposedChange<T>[];
}>;

export function createSelectionGrant<T extends Value>(
  runtime: WorkspaceRuntime,
  actions: HostActions,
  reader: SelectionReader<T>,
  permissions: ReadonlySet<SelectionPermission>,
  nextId: ReturnType<typeof createBrowserIdFactory>,
  cleanup: () => void,
) {
  return bindSelection(captureSelection(runtime, actions, reader), permissions, nextId, cleanup);
}

// When revoked, even a retained handle must release the host, worksheet and snapshot together.
function bindSelection<T extends Value>(
  initial: ReturnType<typeof captureSelection<T>>,
  permissions: ReadonlySet<SelectionPermission>,
  nextId: ReturnType<typeof createBrowserIdFactory>,
  cleanup: () => void,
) {
  let state: typeof initial | "expired" | "stale" = initial;
  const revocation = new AbortController();
  const { expiresAt } = initial;
  let receipt: Receipt | undefined;
  let submitting = false;
  let plan: Plan<T> | undefined;
  const timer = setTimeout(dispose, Math.max(0, expiresAt - Date.now()));
  const unsubscribe = unsubscribeOnce(
    watch(
      () => {
        const { start, end } = initial.runtime.getSelectionRange();
        return [start.row, start.column, end.row, end.column].join(",");
      },
      () => revoke("stale"),
      { flush: "sync" },
    ),
  );
  const release = unsubscribeOnce(cleanup);

  function revoke(error: "expired" | "stale") {
    if (typeof state === "string") return;
    state = error;
    plan = undefined;
    clearTimeout(timer);
    unsubscribe();
    release();
    revocation.abort(error);
  }

  function dispose() {
    revoke("expired");
  }

  function checkAccess(permission: SelectionPermission) {
    if (Date.now() >= expiresAt) dispose();
    if (typeof state === "string") throw new Error(state);
    requireCondition(permissions.has(permission), "permission-denied");
    const { runtime, sheet, snapshot } = state;
    requireCondition(
      snapshot.generation === runtime.workbookGeneration.value &&
        sheet === runtime.getActiveSheet(),
      "stale",
    );
    return state;
  }

  function readSelection() {
    const selectionState = checkAccess("read");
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
    const live = readPlainCells(sheet, selection, selectionState.reader);
    requireCondition(
      live.cells.every(
        (cell, index) =>
          cell.value === cells[index]!.value &&
          areCellStylesEqual(live.styles[index], selectionState.styles[index]),
      ),
      "stale",
    );
    return selectionState;
  }

  function preview(values: readonly T[], baseRevision: number) {
    checkAccess("preview");
    const { snapshot } = readSelection();
    requireCondition(snapshot.revision === baseRevision, "stale");
    plan = undefined;
    requireCondition(values.length === snapshot.cells.length, "invalid-result");
    const changes: ProposedChange<T>[] = [];
    snapshot.cells.forEach(({ row, column, value: before }, index) => {
      const after = values[index]!;
      requireCondition(
        typeof after === typeof before &&
          (typeof after === "number"
            ? Number.isFinite(after)
            : typeof after === "string" && after.length <= 32767),
        "invalid-result",
      );
      if (before !== after) changes.push(Object.freeze({ row, column, before, after }));
    });
    if (changes.length)
      plan = Object.freeze({
        planId: nextId("selection"),
        sheetId: snapshot.sheetId,
        generation: snapshot.generation,
        revision: baseRevision,
        expiresAt,
        changes: Object.freeze(changes),
      });
    return plan;
  }

  function approve(planId: string) {
    const { runtime, actions } = checkAccess("commit");
    requireCondition(plan && plan.planId === planId, "missing-plan");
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

  return {
    read: () => readSelection().snapshot,
    preview,
    review: () => {
      checkAccess("preview");
      readSelection();
      return plan;
    },
    approve,
    dispose,
    revoke,
    generation: initial.snapshot.generation,
    size: initial.size,
    signal: revocation.signal,
  };
}

// Hosts can retain a stop handle after unmount. Drop its link to the listener and workspace.
export function unsubscribeOnce(cleanup: (() => void) | undefined) {
  return () => {
    const release = cleanup;
    cleanup = undefined;
    release?.();
  };
}
