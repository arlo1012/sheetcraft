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

/** Created by SpreadsheetWorkspace. Only the two tools of an explicit grant may cross an agent bridge. */
export function createWorkspaceExtensions(runtime: WorkspaceRuntime, actions: HostActions) {
  const nextId = createBrowserIdFactory();
  const subscriptions = new Set<() => void>();
  let closed = false;
  let currentGrant: symbol | undefined;
  onScopeDispose(() => {
    closed = true;
    for (const off of subscriptions) off();
    subscriptions.clear();
  });

  function watchChanges(listener: (change: Revision) => unknown) {
    requireCondition(!closed, "closed");
    const off = runtime.events.on("command:executed", async ({ generation, revision }) => {
      // Deliver after the command stack unwinds. The bus isolates rejected observers.
      await Promise.resolve();
      if (subscriptions.has(off) && generation === runtime.workbookGeneration.value) {
        await listener(Object.freeze({ generation, revision }));
      }
    });
    subscriptions.add(off);
    return () => {
      subscriptions.delete(off);
      off();
    };
  }

  function ready() {
    requireCondition(!closed, "closed");
    requireCondition(!runtime.isBusy() && !runtime.coordinator.hasActiveEdit(), "busy");
    requireCondition(actions.hasStableSelection(), "selection-unavailable");
  }

  function openNumberSelection() {
    ready();
    const sheet = runtime.getActiveSheet();
    const range = runtime.getSelectionRange();
    requireCondition(isCellInRange(runtime.getActiveAddress(), range), "invalid-selection");
    const cells = readPlainNumbers(sheet, range);
    const sheetId = sheet.id;
    const generation = runtime.workbookGeneration.value;
    const revision = runtime.workbookRevision.value;
    const snapshot = Object.freeze({ generation, revision, sheetId, cells });
    const grant = Symbol();
    currentGrant = grant;
    const expiresAt = Date.now() + 60_000;
    let receipt: Receipt | undefined;
    let submitting = false;

    function checkAccess() {
      requireCondition(!closed && currentGrant === grant && Date.now() < expiresAt, "expired");
      requireCondition(
        generation === runtime.workbookGeneration.value && sheet === runtime.getActiveSheet(),
        "stale",
      );
    }

    function readNumbers() {
      checkAccess();
      ready();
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
      return snapshot;
    }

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
    let proposed = false;

    function previewTruncate(baseRevision: number) {
      requireCondition(readNumbers().revision === baseRevision, "stale");
      proposed = true;
      return plan;
    }

    function approve(planId: string) {
      checkAccess();
      requireCondition(proposed && plan && plan.planId === planId, "missing-plan");
      if (receipt) return receipt;
      readNumbers();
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

    return Object.freeze({
      tools: Object.freeze({ readNumbers, previewTruncate }),
      review: () => {
        readNumbers();
        return proposed ? plan : undefined;
      },
      approve,
      dispose: () => {
        if (currentGrant === grant) currentGrant = undefined;
      },
    });
  }

  return Object.freeze({ watchChanges, openNumberSelection });
}
