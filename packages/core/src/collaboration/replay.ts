import {
  applyWorkbookCommand,
  createDeleteSheetAxisCommand,
  createInsertSheetAxisCommand,
  createSetCellThreadedCommentCommand,
} from "../commands/index.js";
import { formatFormulaReference } from "../formula/reference-model.js";
import type { CellContent } from "../formula/types.js";
import { deserializeWorkbook } from "../serialization.js";
import {
  getCellThreadedComments,
  getWorkbookPerson,
  MAX_SHEET_COLUMNS,
  type CellAddress,
  type Workbook,
} from "../workbook.js";
import {
  arrangeOperations,
  assertIdentifier,
  CollaborationProtocolError,
  dependsOn,
  invalidOperation,
  originOf,
  type CollaborationBaseline,
  type CollaborationCell,
  type CollaborationConflict,
  type CollaborationConflictCandidate,
  type CollaborationConflictLocation,
  type CollaborationOperation,
  type CollaborationResolvedConflict,
  type CollaborationWriteCandidate,
} from "./protocol.js";
import {
  assertRowRange,
  rowInSpan,
  RowIntervals,
  type CollaborationRowIdentity,
} from "./row-intervals.js";
import { changeRows, projectAggregate, type RowEvent } from "./aggregate.js";
import { createWritePreflight } from "./preflight.js";

export type CollaborationProjection = Readonly<{
  workbook: Workbook;
  conflicts: readonly CollaborationConflict[];
  resolvedConflicts: readonly CollaborationResolvedConflict[];
  frontier: readonly string[];
  pendingOperationIds: readonly string[];
}>;

export function validateColumn(column: number): void {
  if (!Number.isInteger(column) || column < 0 || column >= MAX_SHEET_COLUMNS) {
    invalidOperation("Collaboration column is outside the worksheet.");
  }
}

function validateIdentity(
  row: CollaborationRowIdentity,
  sheetId: string,
  operation: CollaborationOperation,
  byId: ReadonlyMap<string, CollaborationOperation>,
): void {
  if (!row) invalidOperation("Operation is missing a row identity.");
  assertRowRange(row.offset, 1);
  if (row.operationId === null) return;
  assertIdentifier(row.operationId, "Row operation ID");
  const source = byId.get(row.operationId);
  if (
    !source ||
    (source.intent.kind !== "insert-rows" && source.intent.kind !== "delete-rows") ||
    source.intent.sheetId !== sheetId ||
    !dependsOn(operation, source.id, byId)
  ) {
    invalidOperation("A generated row must reference a prior structural operation.");
  }
}

function unavailableRow(message: string): never {
  throw new CollaborationProtocolError("unavailable-row", message);
}

function renderContent(
  workbook: Workbook,
  rowsFor: (sheetId: string) => RowIntervals,
  aggregateSource: (id: string, sheetId: string, source: string) => string,
  { id, target, value }: CollaborationWriteCandidate,
): CellContent | null {
  switch (value.kind) {
    case "blank":
      return null;
    case "literal":
      return { kind: "literal", value: value.value };
    case "aggregate":
      return {
        kind: "formula",
        formula: { source: aggregateSource(id, target.sheetId, value.source) },
      };
    case "reference": {
      const { reference } = value;
      const { sheetId, range } = reference.target;
      const row = rowsFor(sheetId).indexOf(value.row);
      if (row === undefined) return { kind: "formula", formula: { source: "=#REF!" } };
      const address = { ...range.start, row };
      const formatted = formatFormulaReference(
        { ...reference, target: { sheetId, range: { start: address, end: address } } },
        (id) => workbook.sheets.get(id)?.name,
      );
      if (!formatted) return invalidOperation("Unable to format the projected formula target.");
      const source =
        reference.source.sheetName === null && target.sheetId === sheetId
          ? formatted.slice(formatted.lastIndexOf("!") + 1)
          : formatted;
      return { kind: "formula", formula: { source: `=${source}` } };
    }
    default:
      return invalidOperation("Unsupported collaboration cell content.");
  }
}

export function replayProjection(
  baseline: CollaborationBaseline,
  operations: readonly CollaborationOperation[],
  previous?: readonly CollaborationOperation[],
) {
  const { byId, ordered, frontier, pendingOperationIds } = arrangeOperations(baseline, operations);
  const { rowsFor, writeById, ...content } = replayInOrder(baseline, byId, ordered, previous);
  const projection: CollaborationProjection = { ...content, frontier, pendingOperationIds };
  return { projection, rowsFor, writeById, byId };
}

function replayInOrder(
  baseline: CollaborationBaseline,
  byId: ReadonlyMap<string, CollaborationOperation>,
  ordered: readonly CollaborationOperation[],
  previous?: readonly CollaborationOperation[],
) {
  const workbook = deserializeWorkbook(baseline.snapshot);
  const preflight = previous && createWritePreflight(workbook, previous, ordered, readPrefix);

  function readPrefix(
    prefix: readonly CollaborationOperation[],
    target: CollaborationCell,
  ): { workbook: Workbook; address: CellAddress } {
    // A later activated write and all its descendants are omitted together.
    // Every retained dependency is present, in the same validated order.
    const prior = replayInOrder(baseline, byId, prefix);
    const row = prior.rowsFor(target.sheetId).indexOf(target.row);
    if (row === undefined) unavailableRow("The validated row is no longer available.");
    return { workbook: prior.workbook, address: { row, column: target.column } };
  }

  const rowsBySheet = new Map([...workbook.sheets.keys()].map((id) => [id, new RowIntervals()]));
  const rowEvents = new Map<string, RowEvent[]>();
  const aggregateOrigins = new Map<string, CollaborationOperation>();
  const candidatesByCell = new Map<string, CollaborationWriteCandidate[]>();
  const writeById = new Map<string, CollaborationWriteCandidate>();
  const undone = new Set<string>();
  const conflicted = new Map<string, Map<string, CollaborationWriteCandidate>>();
  const unmarkedByCell = new Map<string, CollaborationWriteCandidate[]>();
  const deletions: Array<{
    operation: CollaborationOperation;
    intent: Extract<CollaborationOperation["intent"], { kind: "delete-rows" }>;
  }> = [];

  function rowsFor(sheetId: string): RowIntervals {
    return rowsBySheet.get(sheetId) ?? invalidOperation(`Unknown collaboration sheet ${sheetId}.`);
  }

  function aggregateSource(id: string, sheetId: string, source: string): string {
    return projectAggregate(source, aggregateOrigins.get(id)!, rowEvents.get(sheetId) ?? [], byId);
  }

  function validateTarget(target: CollaborationCell, operation: CollaborationOperation): void {
    if (!target) invalidOperation("Operation is missing a target cell.");
    rowsFor(target.sheetId);
    validateColumn(target.column);
    validateIdentity(target.row, target.sheetId, operation, byId);
  }

  // Removing only the selected writer's operation before replay preserves later edits and lets
  // Core move any original or alternate formulas through the same structural commands.
  for (const operation of ordered) {
    if (operation.intent.kind !== "undo-write") continue;
    const source = byId.get(operation.intent.sourceOperationId);
    if (
      !source ||
      (source.intent.kind !== "write-cell" && source.intent.kind !== "restore-write") ||
      !dependsOn(operation, source.id, byId)
    ) {
      invalidOperation("Undo must causally follow a known cell write.");
    }
    if (source.actorId !== operation.actorId) {
      throw new CollaborationProtocolError(
        "unauthorized-undo",
        "Only the author of a cell write can undo it.",
      );
    }
    undone.add(source.id);
  }

  // With no undos, the visible frontier already contains all applied writes.
  // When a write was undone, the second frontier still records the earlier conflict.
  const historicalFrontiers = undone.size
    ? new Map<string, CollaborationWriteCandidate[]>()
    : undefined;

  function rememberConflicts(
    key: string,
    incoming: CollaborationWriteCandidate,
    hasConcurrentHead: boolean,
    follows: (id: string) => boolean,
  ): void {
    let unmarked = unmarkedByCell.get(key);
    if (!unmarked) {
      unmarked = [];
      unmarkedByCell.set(key, unmarked);
    }
    // Unmarked writes form a causal chain. The incoming write's ancestors are a
    // prefix; each concurrent predecessor is removed once, even if superseded
    // by another head before the incoming write's place in the stable replay.
    const concurrent: CollaborationWriteCandidate[] = [];
    while (unmarked.length && !follows(unmarked.at(-1)!.id)) concurrent.push(unmarked.pop()!);
    if (!hasConcurrentHead && concurrent.length === 0) {
      unmarked.push(incoming);
      return;
    }
    let history = conflicted.get(key);
    if (!history) {
      history = new Map();
      conflicted.set(key, history);
    }
    for (const candidate of concurrent.reverse()) history.set(candidate.id, candidate);
    history.set(incoming.id, incoming);
  }

  for (const operation of ordered) {
    const { intent } = operation;
    switch (intent.kind) {
      case "insert-rows":
      case "delete-rows": {
        if (intent.kind === "insert-rows") {
          validateIdentity(intent.before, intent.sheetId, operation, byId);
        } else {
          if (!Array.isArray(intent.spans) || !intent.spans.length)
            invalidOperation("A deletion must identify rows.");
          for (const span of intent.spans) {
            validateIdentity(span, intent.sheetId, operation, byId);
            assertRowRange(span.offset, span.count);
          }
          deletions.push({ operation, intent });
        }
        const edit = { id: operation.id, intent };
        const changes = changeRows(
          rowsFor(intent.sheetId),
          edit,
          (deletionId) => !dependsOn(operation, deletionId, byId),
        );
        const events = rowEvents.get(intent.sheetId) ?? [];
        events.push({ ...edit, changes });
        rowEvents.set(intent.sheetId, events);
        preflight?.spillFreeSheets.clear();
        for (const change of changes) {
          const command =
            change.operation === "insert"
              ? createInsertSheetAxisCommand
              : createDeleteSheetAxisCommand;
          applyWorkbookCommand(
            workbook,
            command(intent.sheetId, "row", change.index, change.count),
          );
        }
        break;
      }
      case "write-cell":
      case "restore-write": {
        validateTarget(intent.target, operation);
        let candidate: CollaborationWriteCandidate;
        if (intent.kind === "restore-write") {
          const source = writeById.get(intent.sourceOperationId);
          if (!source || !dependsOn(operation, source.id, byId)) {
            invalidOperation("Restoration must causally follow a known cell write.");
          }
          if (source.value.kind === "aggregate") {
            if (source.target.sheetId !== intent.target.sheetId)
              invalidOperation("A local aggregate must be restored on its original sheet.");
            aggregateOrigins.set(operation.id, aggregateOrigins.get(source.id)!);
          }
          candidate = {
            ...originOf(operation),
            target: intent.target,
            value: source.value,
            restoredFrom: source.id,
          };
        } else {
          if (!intent.value) invalidOperation("A cell write must include content.");
          if (intent.value.kind === "reference") {
            const { reference, row } = intent.value;
            if (!reference || reference.source.endReference !== null)
              invalidOperation("New formulas must contain a single A1 reference.");
            validateColumn(reference.target.range.start.column);
            validateIdentity(row, reference.target.sheetId, operation, byId);
          } else if (intent.value.kind === "literal") {
            const { value } = intent.value;
            if (
              typeof value !== "string" &&
              typeof value !== "number" &&
              typeof value !== "boolean"
            ) {
              invalidOperation("Unsupported collaboration literal type.");
            }
          } else if (intent.value.kind === "aggregate") {
            aggregateOrigins.set(operation.id, operation);
          } else if (intent.value.kind !== "blank") {
            invalidOperation("Unsupported collaboration cell content.");
          }
          candidate = { ...originOf(operation), target: intent.target, value: intent.value };
        }
        writeById.set(operation.id, candidate);
        const { sheetId, row, column } = intent.target;
        const key = JSON.stringify([sheetId, row.operationId, row.offset, column]);
        const precedes = new Map<string, boolean>();
        const follows = (id: string) => {
          const known = precedes.get(id) ?? dependsOn(operation, id, byId);
          precedes.set(id, known);
          return known;
        };
        const advance = (
          frontiers: Map<string, CollaborationWriteCandidate[]>,
          trackHistory: boolean,
        ) => {
          const remaining = (frontiers.get(key) ?? []).filter(({ id }) => !follows(id));
          if (trackHistory) rememberConflicts(key, candidate, remaining.length > 0, follows);
          remaining.push(candidate);
          frontiers.set(key, remaining);
        };
        if (historicalFrontiers) advance(historicalFrontiers, true);
        preflight?.trackUndo(key, candidate);
        if (undone.has(operation.id)) break;
        advance(candidatesByCell, !historicalFrontiers);
        const rowIndex = rowsFor(sheetId).indexOf(row);
        if (rowIndex !== undefined) {
          const content = renderContent(workbook, rowsFor, aggregateSource, candidate);
          const change = { sheetId, address: { row: rowIndex, column }, content };
          preflight?.beforeWrite(operation.id, change);
          applyWorkbookCommand(workbook, { type: "setCellContents", changes: [change] });
        }
        break;
      }
      case "threaded-comment-reply": {
        validateTarget(intent.target, operation);
        const { sheetId, row, column } = intent.target;
        const rowIndex = rowsFor(sheetId).indexOf(row);
        if (rowIndex === undefined)
          unavailableRow("The comment thread row is no longer available.");
        const address = { row: rowIndex, column };
        const previous = getCellThreadedComments(workbook.sheets.get(sheetId)!, address) ?? [];
        if (!previous.some(({ id, parentId }) => id === intent.parentId && !parentId))
          invalidOperation("A reply needs an existing thread root.");
        if (previous.some(({ id }) => id === operation.id))
          invalidOperation("Reply ID already identifies a comment.");
        applyWorkbookCommand(
          workbook,
          createSetCellThreadedCommentCommand(
            workbook,
            sheetId,
            address,
            [
              ...previous,
              {
                id: operation.id,
                parentId: intent.parentId,
                personId: operation.actorId,
                text: intent.text,
                createdAt: intent.createdAt,
              },
            ],
            [
              {
                ...getWorkbookPerson(workbook, operation.actorId),
                id: operation.actorId,
                displayName: intent.displayName,
              },
            ],
          ),
        );
        break;
      }
      case "undo-write":
        break;
      default:
        invalidOperation("Unsupported collaboration intent.");
    }
  }

  function displayCandidate(
    candidate: CollaborationWriteCandidate,
  ): CollaborationConflictCandidate {
    return {
      ...candidate,
      content: renderContent(workbook, rowsFor, aggregateSource, candidate),
    };
  }

  function conflictLocation(target: CollaborationCell): CollaborationConflictLocation | undefined {
    const rows = rowsFor(target.sheetId);
    const live = rows.indexOf(target.row);
    if (live !== undefined)
      return { address: { row: live, column: target.column }, deleted: false };
    const gap = rows.deletedGapOf(target.row);
    return gap === undefined
      ? undefined
      : { address: { row: gap, column: target.column }, deleted: true };
  }

  if (preflight) {
    for (const [key, target] of preflight.undoTargets) {
      const location = conflictLocation(target);
      if (location && !location.deleted)
        preflight.checkUndo(
          target.sheetId,
          location.address,
          candidatesByCell.get(key)?.at(-1)?.id,
        );
    }
  }

  const conflicts: CollaborationConflict[] = [];
  const activeConflictIds = new Set<string>();
  for (const candidates of candidatesByCell.values()) {
    const { target, id } = candidates.at(-1)!;
    const location = conflictLocation(target);
    if (location && !location.deleted) {
      preflight?.checkVisibleWrite(id, target, location.address);
      if (candidates.length > 1) {
        for (const candidate of candidates) activeConflictIds.add(candidate.id);
        conflicts.push({
          kind: "concurrent-writes",
          target,
          location,
          candidates: candidates.map(displayCandidate),
          visibleOperationId: id,
        });
      }
      continue;
    }
    const covering = deletions.filter(
      ({ intent }) =>
        intent.sheetId === target.sheetId &&
        intent.spans.some((span) => rowInSpan(target.row, span)),
    );
    if (!covering.length) unavailableRow("A written row position is no longer in the worksheet.");
    for (const candidate of candidates) {
      const source = byId.get(candidate.id)!;
      const concurrent = covering.filter(
        ({ operation }) =>
          !dependsOn(operation, source.id, byId) && !dependsOn(source, operation.id, byId),
      );
      if (concurrent.length) {
        activeConflictIds.add(candidate.id);
        conflicts.push({
          kind: "deleted-row-write",
          candidate: displayCandidate(candidate),
          location,
          deletions: concurrent.map(({ operation }) => originOf(operation)),
        });
      }
    }
  }

  const resolvedConflicts: CollaborationResolvedConflict[] = [];
  for (const candidates of conflicted.values()) {
    const resolved = [...candidates.values()].filter(({ id }) => !activeConflictIds.has(id));
    const target = resolved[0]?.target;
    if (target)
      resolvedConflicts.push({
        target,
        location: conflictLocation(target),
        candidates: resolved.map(displayCandidate),
      });
  }

  return { workbook, conflicts, resolvedConflicts, rowsFor, writeById };
}
