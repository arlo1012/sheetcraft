import type { FormulaSheetReference } from "../formula/reference-model.js";
import type { CellContent } from "../formula/types.js";
import type { WorkbookSnapshot } from "../serialization.js";
import type { CellAddress } from "../workbook.js";
import { getFormulaAst } from "../formula/parser.js";
import type { CollaborationRowIdentity, CollaborationRowSpan } from "./row-intervals.js";

export const COLLABORATION_PROTOCOL_VERSION = 2;

export function isCollaborationProtocolVersion(value: unknown): value is 1 | 2 {
  return value === 1 || value === COLLABORATION_PROTOCOL_VERSION;
}

export type CollaborationBaseline = Readonly<{ id: string; snapshot: WorkbookSnapshot }>;
export type CollaborationAuthor = Readonly<{ actorId: string; replicaId: string }>;
export type CollaborationOrigin = CollaborationAuthor & Readonly<{ id: string }>;

export type CollaborationCell = Readonly<{
  sheetId: string;
  row: CollaborationRowIdentity;
  column: number;
}>;

export type CollaborationValue =
  | Readonly<{ kind: "literal"; value: string | number | boolean }>
  | Readonly<{ kind: "blank" }>
  | Readonly<{ kind: "aggregate"; source: string }>
  | Readonly<{
      kind: "reference";
      reference: FormulaSheetReference;
      row: CollaborationRowIdentity;
    }>;

type Reply = Readonly<{
  parentId: string;
  displayName: string;
  text: string;
  createdAt: string;
}>;

export type CollaborationIntent =
  | Readonly<{
      kind: "insert-rows";
      sheetId: string;
      before: CollaborationRowIdentity;
      count: number;
    }>
  | Readonly<{ kind: "delete-rows"; sheetId: string; spans: readonly CollaborationRowSpan[] }>
  | Readonly<{ kind: "write-cell"; target: CollaborationCell; value: CollaborationValue }>
  | Readonly<{ kind: "restore-write"; target: CollaborationCell; sourceOperationId: string }>
  | Readonly<{ kind: "undo-write"; sourceOperationId: string }>
  | (Readonly<{ kind: "threaded-comment-reply"; target: CollaborationCell }> & Reply);

const supportedIntents: Record<CollaborationIntent["kind"], true> = {
  "insert-rows": true,
  "delete-rows": true,
  "write-cell": true,
  "restore-write": true,
  "undo-write": true,
  "threaded-comment-reply": true,
};

export type CollaborationOperation = CollaborationOrigin &
  Readonly<{
    protocolVersion: 1 | typeof COLLABORATION_PROTOCOL_VERSION;
    documentId: string;
    baselineId: string;
    dependencies: readonly string[];
    intent: CollaborationIntent;
  }>;

type AtCell = Readonly<{ sheetId: string; address: CellAddress }>;

export type CollaborationEdit =
  | Readonly<{ kind: "insert-rows" | "delete-rows"; sheetId: string; index: number; count: number }>
  | (AtCell & Readonly<{ kind: "write-cell"; value: string | number | boolean | null }>)
  | (AtCell & Readonly<{ kind: "write-reference"; source: string }>)
  | (AtCell & Readonly<{ kind: "restore-write"; sourceOperationId: string }>)
  | Readonly<{ kind: "restore-original"; sourceOperationId: string }>
  | Readonly<{ kind: "undo-write"; sourceOperationId: string }>
  | (AtCell & Readonly<{ kind: "threaded-comment-reply" }> & Reply);

export type CollaborationWriteCandidate = CollaborationOrigin &
  Readonly<{
    target: CollaborationCell;
    value: CollaborationValue;
    restoredFrom?: string;
  }>;

export type CollaborationConflictLocation = Readonly<{
  address: CellAddress;
  deleted: boolean;
}>;

export type CollaborationConflictCandidate = CollaborationWriteCandidate &
  Readonly<{ content: CellContent | null }>;

export type CollaborationResolvedConflict = Readonly<{
  target: CollaborationCell;
  location?: CollaborationConflictLocation;
  candidates: readonly CollaborationConflictCandidate[];
}>;

export type CollaborationConflict =
  | Readonly<{
      kind: "concurrent-writes";
      target: CollaborationCell;
      location: CollaborationConflictLocation;
      candidates: readonly CollaborationConflictCandidate[];
      visibleOperationId: string;
    }>
  | Readonly<{
      kind: "deleted-row-write";
      candidate: CollaborationConflictCandidate;
      location?: CollaborationConflictLocation;
      deletions: readonly CollaborationOrigin[];
    }>;

export class CollaborationProtocolError extends Error {
  constructor(
    readonly code:
      | "baseline-mismatch"
      | "invalid-operation"
      | "duplicate-operation-id"
      | "causal-cycle"
      | "unavailable-row"
      | "unauthorized-undo",
    message: string,
  ) {
    super(message);
    this.name = "CollaborationProtocolError";
  }
}

export function invalidOperation(message: string): never {
  throw new CollaborationProtocolError("invalid-operation", message);
}

export function assertAggregate(source: string): void {
  // Even a pair of maximum-size absolute references fits well within this limit.
  const expression =
    typeof source === "string" && source.length <= 128
      ? getFormulaAst(source)?.expression
      : undefined;
  if (
    expression?.kind !== "function" ||
    !["SUM", "AVERAGE", "MIN", "MAX"].includes(expression.name.toUpperCase()) ||
    expression.args.length !== 1 ||
    expression.args[0]?.kind !== "range" ||
    expression.args[0].range.start.sheetName ||
    expression.args[0].range.end.sheetName
  ) {
    invalidOperation("Expected a single A1 reference or a supported local range aggregate.");
  }
}

export function versionForIntent(intent: CollaborationIntent): 1 | 2 {
  return intent.kind === "write-cell" && intent.value?.kind === "aggregate" ? 2 : 1;
}

export function assertIdentifier(value: unknown, name: string): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value !== value.trim() ||
    value.length > 255
  ) {
    invalidOperation(`${name} must be a non-empty identifier of at most 255 characters.`);
  }
}

function canonicalize(value: unknown, depth = 0): string {
  if (depth > 16) return invalidOperation("Operation data nesting exceeds the protocol limit.");
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const values = Array.from(value, (entry) => canonicalize(entry, depth + 1));
    return `[${values.join(",")}]`;
  }
  if (
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  ) {
    const record = value as Record<string, unknown>;
    const properties = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key], depth + 1)}`);
    return `{${properties.join(",")}}`;
  }
  return invalidOperation("Operation fields must contain JSON data.");
}

function compareIdentifier(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

export function originOf(operation: CollaborationOperation): CollaborationOrigin {
  return { id: operation.id, actorId: operation.actorId, replicaId: operation.replicaId };
}

function validateOperations(
  baseline: CollaborationBaseline,
  operations: readonly CollaborationOperation[],
) {
  assertIdentifier(baseline.id, "Baseline ID");
  assertIdentifier(baseline.snapshot.id, "Document ID");
  const byId = new Map<string, CollaborationOperation>();
  const fingerprints = new Map<string, string>();
  for (const operation of operations) {
    if (
      !operation ||
      typeof operation !== "object" ||
      !isCollaborationProtocolVersion(operation.protocolVersion)
    ) {
      invalidOperation("Unsupported collaboration protocol version.");
    }
    if (operation.documentId !== baseline.snapshot.id || operation.baselineId !== baseline.id) {
      throw new CollaborationProtocolError(
        "baseline-mismatch",
        "Operation belongs to another document or baseline.",
      );
    }
    assertIdentifier(operation.id, "Operation ID");
    assertIdentifier(operation.actorId, "Actor ID");
    assertIdentifier(operation.replicaId, "Replica ID");
    if (
      !Array.isArray(operation.dependencies) ||
      !operation.intent ||
      typeof operation.intent.kind !== "string"
    ) {
      invalidOperation("Operation must include dependencies and an intent.");
    }
    // Validate every discriminator before scheduling. A future operation with a missing
    // predecessor must not enter the log as an accepted but permanently unapplied edit.
    if (!Object.hasOwn(supportedIntents, operation.intent.kind))
      invalidOperation("Unsupported collaboration intent.");
    if (operation.protocolVersion !== versionForIntent(operation.intent))
      invalidOperation("Collaboration intent does not match its protocol version.");
    if (operation.intent.kind === "write-cell" && operation.intent.value?.kind === "aggregate")
      assertAggregate(operation.intent.value.source);
    const dependencies = new Set<string>();
    for (const dependency of operation.dependencies) {
      assertIdentifier(dependency, "Dependency ID");
      if (dependency === operation.id || dependencies.has(dependency))
        invalidOperation("Invalid causal dependencies.");
      dependencies.add(dependency);
    }
    const fingerprint = canonicalize(operation);
    const previous = fingerprints.get(operation.id);
    if (previous !== undefined && previous !== fingerprint) {
      throw new CollaborationProtocolError(
        "duplicate-operation-id",
        "Operation ID was reused for different data.",
      );
    }
    if (previous === undefined) {
      fingerprints.set(operation.id, fingerprint);
      byId.set(operation.id, operation);
    }
  }
  return byId;
}

export function arrangeOperations(
  baseline: CollaborationBaseline,
  operations: readonly CollaborationOperation[],
) {
  const byId = validateOperations(baseline, operations);
  const ranked = [...byId.values()].sort(
    (left, right) =>
      compareIdentifier(left.actorId, right.actorId) ||
      compareIdentifier(left.replicaId, right.replicaId) ||
      compareIdentifier(left.id, right.id),
  );
  const children = new Map<string, number[]>();
  const remaining = new Uint32Array(ranked.length);
  const ready: number[] = [];
  for (const [index, operation] of ranked.entries()) {
    let count = 0;
    for (const id of operation.dependencies) {
      if (!byId.has(id)) continue;
      const dependents = children.get(id);
      if (dependents) dependents.push(index);
      else children.set(id, [index]);
      count++;
    }
    if (count) remaining[index] = count;
    else ready.push(index); // Already in rank order, so this is a valid min-heap.
  }

  const ordered: CollaborationOperation[] = [];
  const applied = new Set<string>();
  const frontier = new Set<string>();
  let visited = 0;
  while (ready.length) {
    const operation = ranked[takeFirst(ready)]!;
    visited++;
    // Traverse all known edges for cycle detection. Missing ancestors block
    // application of this operation and all of its descendants.
    if (operation.dependencies.every((id) => applied.has(id))) {
      ordered.push(operation);
      applied.add(operation.id);
      for (const dependency of operation.dependencies) frontier.delete(dependency);
      frontier.add(operation.id);
    }
    for (const index of children.get(operation.id) ?? []) {
      if (--remaining[index]! === 0) addReady(ready, index);
    }
  }
  if (visited !== ranked.length)
    throw new CollaborationProtocolError("causal-cycle", "Operation dependencies contain a cycle.");
  return {
    byId,
    ordered,
    applied,
    frontier: [...frontier].sort(),
    pendingOperationIds:
      applied.size === ranked.length
        ? []
        : ranked.filter(({ id }) => !applied.has(id)).map(({ id }) => id),
  };
}

// Newly enabled operations may precede older ready entries. Keep the same
// actor/replica/id tie-break without repeatedly scanning the entire log.
function addReady(ready: number[], rank: number): void {
  let index = ready.length;
  while (index > 0) {
    const parent = (index - 1) >>> 1;
    if (ready[parent]! < rank) break;
    ready[index] = ready[parent]!;
    index = parent;
  }
  ready[index] = rank;
}

function takeFirst(ready: number[]): number {
  const first = ready[0]!;
  const last = ready.pop()!;
  if (!ready.length) return first;
  let index = 0;
  while (index * 2 + 1 < ready.length) {
    let child = index * 2 + 1;
    if (child + 1 < ready.length && ready[child + 1]! < ready[child]!) child++;
    if (last < ready[child]!) break;
    ready[index] = ready[child]!;
    index = child;
  }
  ready[index] = last;
  return first;
}

export function dependsOn(
  operation: CollaborationOperation,
  ancestorId: string,
  byId: ReadonlyMap<string, CollaborationOperation>,
): boolean {
  const pending = [...operation.dependencies];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === ancestorId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const dependency = byId.get(id);
    if (dependency) for (const predecessor of dependency.dependencies) pending.push(predecessor);
  }
  return false;
}
