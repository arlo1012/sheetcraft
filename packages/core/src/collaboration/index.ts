import { parseFormulaReference } from "../formula/reference-model.js";
import type { CellAddress } from "../workbook.js";
import {
  assertIdentifier,
  assertAggregate,
  versionForIntent,
  CollaborationProtocolError,
  invalidOperation,
  type CollaborationAuthor,
  type CollaborationBaseline,
  type CollaborationCell,
  type CollaborationEdit,
  type CollaborationIntent,
  type CollaborationOperation,
} from "./protocol.js";
import { replayProjection, validateColumn, type CollaborationProjection } from "./replay.js";
import { assertRowRange } from "./row-intervals.js";

export {
  COLLABORATION_PROTOCOL_VERSION,
  isCollaborationProtocolVersion,
  CollaborationProtocolError,
  type CollaborationAuthor,
  type CollaborationBaseline,
  type CollaborationCell,
  type CollaborationConflict,
  type CollaborationConflictCandidate,
  type CollaborationConflictLocation,
  type CollaborationResolvedConflict,
  type CollaborationEdit,
  type CollaborationIntent,
  type CollaborationOperation,
  type CollaborationOrigin,
  type CollaborationValue,
  type CollaborationWriteCandidate,
} from "./protocol.js";
export type { CollaborationProjection } from "./replay.js";
export type { CollaborationRowIdentity, CollaborationRowSpan } from "./row-intervals.js";

export function replayCollaboration(
  baseline: CollaborationBaseline,
  operations: readonly CollaborationOperation[],
): CollaborationProjection {
  return replayProjection(baseline, operations).projection;
}

/** Check newly applicable edits before accepting a batch. Reading a saved log stays lossless. */
export function preflightCollaborationOperations(
  baseline: CollaborationBaseline,
  previous: readonly CollaborationOperation[],
  additions: readonly CollaborationOperation[],
): CollaborationProjection {
  return replayProjection(baseline, [...previous, ...additions], previous).projection;
}

/** Convert an edit in the caller's current projection to a stable, JSON-compatible operation. */
export function createCollaborationOperation(
  baseline: CollaborationBaseline,
  operations: readonly CollaborationOperation[],
  author: CollaborationAuthor,
  id: string,
  edit: CollaborationEdit,
): CollaborationOperation {
  assertIdentifier(id, "Operation ID");
  assertIdentifier(author.actorId, "Actor ID");
  assertIdentifier(author.replicaId, "Replica ID");
  const state = replayProjection(baseline, operations);
  if (state.byId.has(id))
    throw new CollaborationProtocolError(
      "duplicate-operation-id",
      "Operation ID is already present.",
    );

  function atCell(sheetId: string, address: CellAddress): CollaborationCell {
    validateColumn(address.column);
    return { sheetId, row: state.rowsFor(sheetId).identityAt(address.row), column: address.column };
  }

  let intent: CollaborationIntent;
  switch (edit.kind) {
    case "insert-rows":
      assertRowRange(edit.index, edit.count);
      intent = {
        kind: "insert-rows",
        sheetId: edit.sheetId,
        before: state.rowsFor(edit.sheetId).identityAt(edit.index),
        count: edit.count,
      };
      break;
    case "delete-rows":
      intent = {
        kind: "delete-rows",
        sheetId: edit.sheetId,
        spans: state.rowsFor(edit.sheetId).identitiesInRange(edit.index, edit.count),
      };
      break;
    case "write-cell":
      if (typeof edit.value === "number" && !Number.isFinite(edit.value))
        invalidOperation("A cell number must be finite.");
      intent = {
        kind: "write-cell",
        target: atCell(edit.sheetId, edit.address),
        value: edit.value === null ? { kind: "blank" } : { kind: "literal", value: edit.value },
      };
      break;
    case "write-reference": {
      const reference = edit.source.startsWith("=")
        ? parseFormulaReference(edit.source.slice(1), {
            currentSheetId: edit.sheetId,
            resolveSheetId: (name) =>
              [...state.projection.workbook.sheets.values()].find(
                (sheet) => sheet.name.toLowerCase() === name.toLowerCase(),
              )?.id,
          })
        : null;
      if (!reference || reference.source.endReference) {
        assertAggregate(edit.source);
        intent = {
          kind: "write-cell",
          target: atCell(edit.sheetId, edit.address),
          value: { kind: "aggregate", source: edit.source },
        };
        break;
      }
      intent = {
        kind: "write-cell",
        target: atCell(edit.sheetId, edit.address),
        value: {
          kind: "reference",
          reference,
          row: state.rowsFor(reference.target.sheetId).identityAt(reference.target.range.start.row),
        },
      };
      break;
    }
    case "restore-original":
    case "restore-write":
    case "undo-write": {
      const source = state.writeById.get(edit.sourceOperationId);
      if (!source) invalidOperation("The selected cell write must be available locally.");
      if (edit.kind === "undo-write" && source.actorId !== author.actorId) {
        throw new CollaborationProtocolError(
          "unauthorized-undo",
          "Only the author of a cell write can undo it.",
        );
      }
      if (edit.kind === "restore-original") {
        if (state.rowsFor(source.target.sheetId).indexOf(source.target.row) === undefined)
          throw new CollaborationProtocolError(
            "unavailable-row",
            "The original cell has been deleted.",
          );
        intent = { kind: "restore-write", sourceOperationId: source.id, target: source.target };
      } else if (edit.kind === "restore-write") {
        if (source.value.kind === "aggregate" && edit.sheetId !== source.target.sheetId)
          invalidOperation("A local aggregate must be restored on its original sheet.");
        intent = {
          kind: "restore-write",
          sourceOperationId: source.id,
          target: atCell(edit.sheetId, edit.address),
        };
      } else {
        intent = { kind: "undo-write", sourceOperationId: source.id };
      }
      break;
    }
    case "threaded-comment-reply":
      intent = {
        kind: "threaded-comment-reply",
        target: atCell(edit.sheetId, edit.address),
        parentId: edit.parentId,
        displayName: edit.displayName,
        text: edit.text,
        createdAt: edit.createdAt,
      };
      break;
    default:
      return invalidOperation("Unsupported collaboration edit.");
  }
  return {
    protocolVersion: versionForIntent(intent),
    id,
    actorId: author.actorId,
    replicaId: author.replicaId,
    documentId: baseline.snapshot.id,
    baselineId: baseline.id,
    dependencies: state.projection.frontier,
    intent,
  };
}
