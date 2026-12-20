import {
  isCollaborationProtocolVersion,
  replayCollaboration,
  type CollaborationBaseline,
  type CollaborationOperation,
} from "@sheetcraft/core/collaboration";
import {
  CURRENT_SNAPSHOT_VERSION,
  serializeWorkbook,
  type WorkbookSnapshot,
} from "@sheetcraft/core/serialization";

const DATABASE = "sheetcraft-collaboration";
const STORE = "journals";
const VERSION = 1 as const;
const SERVER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type CollaborationJournalKey = Readonly<{ documentId: string; replicaId: string }>;

type JournalRecord = Readonly<{
  version: typeof VERSION;
  revision: number;
  baseline: CollaborationBaseline;
  snapshot: WorkbookSnapshot;
  operations: readonly CollaborationOperation[];
  confirmedOperationIds: readonly string[];
  serverCheckpoint?: Readonly<{ revision: number; cursor: number }>;
}>;

export type CollaborationJournalState = JournalRecord &
  Readonly<{ pendingOperationIds: readonly string[] }>;

export class CollaborationJournalError extends Error {
  constructor(
    readonly code:
      | "unavailable"
      | "quota"
      | "conflict"
      | "invalid-record"
      | "unsupported-version"
      | "unconfirmed"
      | "unresolved-conflicts",
    cause?: unknown,
  ) {
    super(`Collaboration journal: ${code}`, { cause });
    this.name = "CollaborationJournalError";
  }
}

function databaseError(cause?: unknown): CollaborationJournalError {
  if (cause instanceof CollaborationJournalError) return cause;
  if (cause instanceof DOMException && cause.name === "QuotaExceededError")
    return new CollaborationJournalError("quota", cause);
  if (cause instanceof DOMException && cause.name === "VersionError")
    return new CollaborationJournalError("unsupported-version", cause);
  return new CollaborationJournalError("unavailable", cause);
}

function readRecord(value: unknown, key: CollaborationJournalKey): JournalRecord | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || !("version" in value))
    throw new CollaborationJournalError("invalid-record");
  if (value.version !== VERSION) throw new CollaborationJournalError("unsupported-version");
  const record = value as JournalRecord;
  if (
    !Number.isSafeInteger(record.revision) ||
    record.revision < 1 ||
    !record.baseline ||
    !record.snapshot ||
    !Array.isArray(record.operations) ||
    !Array.isArray(record.confirmedOperationIds) ||
    (record.serverCheckpoint !== undefined &&
      (!record.serverCheckpoint || !validServerPosition(record.serverCheckpoint)))
  ) {
    throw new CollaborationJournalError("invalid-record");
  }
  const projected = project(record.baseline, key, record.operations);
  checkSnapshotVersion(record.snapshot);
  const operationIds = new Set(record.operations.map(({ id }) => id));
  if (
    operationIds.size !== record.operations.length ||
    new Set(record.confirmedOperationIds).size !== record.confirmedOperationIds.length ||
    record.confirmedOperationIds.some((id) => !operationIds.has(id)) ||
    !equalData(record.snapshot, projected)
  ) {
    throw new CollaborationJournalError("invalid-record");
  }
  return record;
}

function validServerPosition(position: { revision: number; cursor: number }): boolean {
  return (
    Number.isSafeInteger(position.revision) &&
    position.revision >= 1 &&
    Number.isSafeInteger(position.cursor) &&
    position.cursor >= 0
  );
}

function checkSnapshotVersion(snapshot: WorkbookSnapshot): void {
  if (!snapshot || typeof snapshot !== "object" || !("version" in snapshot))
    throw new CollaborationJournalError("invalid-record");
  if (snapshot.version !== CURRENT_SNAPSHOT_VERSION)
    throw new CollaborationJournalError("unsupported-version");
}

function project(
  baseline: CollaborationBaseline,
  key: CollaborationJournalKey,
  operations: readonly CollaborationOperation[],
): WorkbookSnapshot {
  checkSnapshotVersion(baseline?.snapshot);
  if (baseline.snapshot.id !== key.documentId)
    throw new CollaborationJournalError("invalid-record");
  if (
    operations.some(
      (operation) => !operation || !isCollaborationProtocolVersion(operation.protocolVersion),
    )
  ) {
    throw new CollaborationJournalError("unsupported-version");
  }
  try {
    return serializeWorkbook(replayCollaboration(baseline, operations).workbook);
  } catch (error) {
    throw new CollaborationJournalError("invalid-record", error);
  }
}

function equalData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || !left || !right) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!equalData(left[index], right[index])) return false;
    }
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  // The service's JSON snapshots omit optional fields that Core may store as undefined in IDB.
  const presentKeys = (record: Record<string, unknown>) =>
    Object.keys(record).filter((key) => record[key] !== undefined);
  const keys = presentKeys(leftRecord);
  return (
    keys.length === presentKeys(rightRecord).length &&
    keys.every(
      (key) => Object.hasOwn(rightRecord, key) && equalData(leftRecord[key], rightRecord[key]),
    )
  );
}

export type CollaborationEditBasis = Pick<CollaborationJournalState, "baseline" | "operations">;

// Each journal revision appends operations. A draft can depend on a previous
// revision even if IndexedDB or JSON has cloned its records.
export function isJournalPrefix(
  basis: CollaborationEditBasis,
  current: CollaborationEditBasis,
): boolean {
  if (basis === current) return true;
  if (
    !Array.isArray(basis.operations) ||
    basis.operations.length > current.operations.length ||
    !equalData(basis.baseline, current.baseline)
  )
    return false;
  for (let index = 0; index < basis.operations.length; index++) {
    if (!equalData(basis.operations[index], current.operations[index])) return false;
  }
  return true;
}

function publicState(
  record: JournalRecord,
  key: CollaborationJournalKey,
): CollaborationJournalState {
  const confirmed = new Set(record.confirmedOperationIds);
  return {
    ...record,
    pendingOperationIds: record.operations
      .filter((operation) => operation.replicaId === key.replicaId && !confirmed.has(operation.id))
      .map(({ id }) => id),
  };
}

function checkRevision(
  record: JournalRecord | undefined,
  expectedRevision: number | undefined,
): void {
  if (record?.revision !== expectedRevision) throw new CollaborationJournalError("conflict");
}

function nextRevision(record: JournalRecord | undefined): number {
  if (record?.revision === Number.MAX_SAFE_INTEGER)
    throw new CollaborationJournalError("invalid-record");
  return (record?.revision ?? 0) + 1;
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, VERSION);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onblocked = () => {
      blocked = true;
      reject(new CollaborationJournalError("unavailable"));
    };
    request.onerror = () => reject(databaseError(request.error));
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) database.close();
      else {
        database.onversionchange = () => database.close();
        resolve(database);
      }
    };
  });
}

export function createIndexedDbCollaborationJournal(
  factory: IDBFactory | undefined = globalThis.indexedDB,
) {
  async function transact<T>(
    key: CollaborationJournalKey,
    mode: "readonly" | "readwrite",
    visit: (value: unknown, put: (record: JournalRecord) => void) => T,
  ): Promise<T> {
    if (!factory) throw new CollaborationJournalError("unavailable");
    if (!key.documentId || !key.replicaId) throw new CollaborationJournalError("invalid-record");
    let database: IDBDatabase | undefined;
    try {
      database = await openDatabase(factory);
      const transaction = database.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      const compoundKey = [key.documentId, key.replicaId];
      return await new Promise<T>((resolve, reject) => {
        let result: T;
        let failure: unknown;
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(databaseError(failure ?? transaction.error));
        const request = store.get(compoundKey);
        request.onerror = () => {
          failure = request.error;
        };
        request.onsuccess = () => {
          try {
            result = visit(request.result, (record) => {
              const write = store.put(record, compoundKey);
              write.onerror = () => {
                failure = write.error;
              };
            });
          } catch (error) {
            failure = error;
            try {
              transaction.abort();
            } catch {
              reject(databaseError(failure));
            }
          }
        };
      });
    } catch (error) {
      throw databaseError(error);
    } finally {
      database?.close();
    }
  }

  return {
    load(key: CollaborationJournalKey): Promise<CollaborationJournalState | undefined> {
      return transact(key, "readonly", (value) => {
        const record = readRecord(value, key);
        return record === undefined ? undefined : publicState(record, key);
      });
    },

    readOriginal(key: CollaborationJournalKey): Promise<unknown> {
      return transact(key, "readonly", (value) => value);
    },

    save(
      key: CollaborationJournalKey,
      input: Readonly<{
        expectedRevision?: number;
        baseline: CollaborationBaseline;
        snapshot?: WorkbookSnapshot;
        operations: readonly CollaborationOperation[];
      }>,
    ): Promise<CollaborationJournalState> {
      return transact(key, "readwrite", (value, put) => {
        const record = readRecord(value, key);
        checkRevision(record, input.expectedRevision);
        if (record && !equalData(record.baseline, input.baseline))
          throw new CollaborationJournalError("conflict");
        const operations = [...(record?.operations ?? []), ...input.operations];
        const snapshot = project(input.baseline, key, operations);
        if (input.snapshot && !equalData(snapshot, input.snapshot))
          throw new CollaborationJournalError("conflict");
        const distinct = new Map(operations.map((operation) => [operation.id, operation]));
        if (record && distinct.size === record.operations.length) return publicState(record, key);
        const next: JournalRecord = {
          version: VERSION,
          revision: nextRevision(record),
          baseline: input.baseline,
          snapshot,
          operations: [...distinct.values()],
          confirmedOperationIds: record?.confirmedOperationIds ?? [],
          ...(record?.serverCheckpoint && { serverCheckpoint: record.serverCheckpoint }),
        };
        put(next);
        return publicState(next, key);
      });
    },

    acceptServerCheckpoint(
      key: CollaborationJournalKey,
      input: Readonly<{
        expectedRevision: number | undefined;
        baseline: CollaborationBaseline;
        position: Readonly<{ revision: number; cursor: number }>;
        previous?: Readonly<{ baselineId: string; confirmedOperationIds: readonly string[] }>;
      }>,
    ): Promise<CollaborationJournalState> {
      return transact(key, "readwrite", (value, put) => {
        const record = readRecord(value, key);
        checkRevision(record, input.expectedRevision);
        const { baseline, position, previous } = input;
        if (
          !validServerPosition(position) ||
          typeof baseline?.id !== "string" ||
          !SERVER_ID.test(baseline.id)
        )
          throw new CollaborationJournalError("invalid-record");
        const observed = record?.serverCheckpoint;
        if (
          observed &&
          (position.revision < observed.revision || position.cursor < observed.cursor)
        )
          throw new CollaborationJournalError("conflict");

        if (record?.baseline.id === baseline.id) {
          if (
            !equalData(record.baseline, baseline) ||
            (observed && position.cursor !== observed.cursor)
          )
            throw new CollaborationJournalError("conflict");
          if (observed?.revision === position.revision) return publicState(record, key);
          const next = { ...record, revision: nextRevision(record), serverCheckpoint: position };
          put(next);
          return publicState(next, key);
        }

        const snapshot = project(baseline, key, []);
        if (!equalData(snapshot, baseline.snapshot))
          throw new CollaborationJournalError("invalid-record");
        if (record) {
          if (!previous || previous.baselineId !== record.baseline.id)
            throw new CollaborationJournalError("conflict");
          const covered = new Set(previous.confirmedOperationIds);
          if (
            covered.size !== previous.confirmedOperationIds.length ||
            position.revision <= 1 ||
            position.cursor < covered.size ||
            (observed &&
              (position.revision <= observed.revision ||
                position.cursor - observed.cursor !== covered.size))
          )
            throw new CollaborationJournalError("conflict");
          if (
            record.confirmedOperationIds.length !== record.operations.length ||
            !record.operations.every(({ id }) => covered.has(id))
          )
            throw new CollaborationJournalError("unconfirmed");
          const replay = replayCollaboration(record.baseline, record.operations);
          if (replay.pendingOperationIds.length) throw new CollaborationJournalError("unconfirmed");
          if (replay.conflicts.length) throw new CollaborationJournalError("unresolved-conflicts");
          if (record.operations.length === covered.size && !equalData(record.snapshot, snapshot))
            throw new CollaborationJournalError("conflict");
        }

        const next: JournalRecord = {
          version: VERSION,
          revision: nextRevision(record),
          baseline,
          snapshot,
          operations: [],
          confirmedOperationIds: [],
          serverCheckpoint: position,
        };
        put(next);
        return publicState(next, key);
      });
    },

    acknowledge(
      key: CollaborationJournalKey,
      input: Readonly<{
        expectedRevision: number;
        baselineId: string;
        operationIds: readonly string[];
      }>,
    ): Promise<CollaborationJournalState> {
      return transact(key, "readwrite", (value, put) => {
        const record = readRecord(value, key);
        if (!record || record.baseline.id !== input.baselineId)
          throw new CollaborationJournalError("conflict");
        const known = new Set(record.operations.map(({ id }) => id));
        if (input.operationIds.some((id) => !known.has(id)))
          throw new CollaborationJournalError("invalid-record");
        const confirmed = new Set([...record.confirmedOperationIds, ...input.operationIds]);
        if (confirmed.size === record.confirmedOperationIds.length) return publicState(record, key);
        checkRevision(record, input.expectedRevision);
        const next: JournalRecord = {
          ...record,
          revision: nextRevision(record),
          confirmedOperationIds: [...confirmed].sort(),
        };
        put(next);
        return publicState(next, key);
      });
    },

    compact(
      key: CollaborationJournalKey,
      input: Readonly<{
        expectedRevision: number;
        baselineId: string;
        checkpoint: CollaborationBaseline;
        confirmedOperationIds: readonly string[];
      }>,
    ): Promise<CollaborationJournalState> {
      return transact(key, "readwrite", (value, put) => {
        const record = readRecord(value, key);
        if (!record || record.baseline.id !== input.baselineId)
          throw new CollaborationJournalError("conflict");
        checkRevision(record, input.expectedRevision);
        const covered = new Set(input.confirmedOperationIds);
        const replay = replayCollaboration(record.baseline, record.operations);
        if (
          record.operations.length !== covered.size ||
          record.confirmedOperationIds.length !== record.operations.length ||
          !record.operations.every(({ id }) => covered.has(id)) ||
          replay.pendingOperationIds.length
        ) {
          throw new CollaborationJournalError("unconfirmed");
        }
        if (replay.conflicts.length) throw new CollaborationJournalError("unresolved-conflicts");
        const snapshot = project(input.checkpoint, key, []);
        if (record.baseline.id === input.checkpoint.id || !equalData(record.snapshot, snapshot)) {
          throw new CollaborationJournalError("conflict");
        }
        const next: JournalRecord = {
          version: VERSION,
          revision: nextRevision(record),
          baseline: input.checkpoint,
          snapshot,
          operations: [],
          confirmedOperationIds: [],
        };
        put(next);
        return publicState(next, key);
      });
    },
  };
}
