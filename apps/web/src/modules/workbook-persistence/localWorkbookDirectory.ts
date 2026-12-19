import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { readWorkbookLocalMetadata, type WorkbookLocalMetadata } from "./workbookStore";

const DATABASE_NAME = "sheetcraft-local-documents";
const ENTRY_STORE = "entries";
const SNAPSHOT_STORE = "snapshots";
const NAME_INDEX = "kindAndName";
const HISTORY_LIMIT = 5;
export const MAX_LOCAL_DOCUMENT_NAME_LENGTH = 120;

export type LocalDocumentKind = "document" | "template";
export type LocalDocumentVersion = { revision: number; savedAt: number };
export type LocalDocumentEntry = LocalDocumentVersion & {
  id: string;
  name: string;
  kind: LocalDocumentKind;
  lastOpenedAt?: number;
  history: readonly LocalDocumentVersion[];
};

export type LocalDocumentSnapshot = {
  snapshot: unknown;
  localMetadata?: WorkbookLocalMetadata;
};
export type LocalDocumentWrite = LocalDocumentSnapshot & { snapshot: WorkbookSnapshot };
export type LocalDirectoryErrorCode =
  | "unavailable"
  | "quota"
  | "conflict"
  | "duplicate-name"
  | "missing-document"
  | "invalid-record"
  | "invalid-name"
  | "read-only-template";

export class LocalDirectoryError extends Error {
  constructor(
    readonly code: LocalDirectoryErrorCode,
    options?: ErrorOptions,
  ) {
    super(`Local workbook directory: ${code}`, options);
    this.name = "LocalDirectoryError";
  }
}

export type LocalWorkbookDirectory = {
  list(): Promise<LocalDocumentEntry[]>;
  inspectEntries(): Promise<{ entries: LocalDocumentEntry[]; invalidCount: number }>;
  create(
    name: string,
    kind: LocalDocumentKind,
    value: LocalDocumentWrite,
  ): Promise<LocalDocumentEntry>;
  saveVersion(
    id: string,
    expectedRevision: number,
    value: LocalDocumentWrite,
  ): Promise<LocalDocumentEntry>;
  read(id: string, revision: number): Promise<LocalDocumentSnapshot>;
  markOpened(id: string): Promise<void>;
};

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime());
}

function isVersion(value: unknown): value is LocalDocumentVersion {
  if (!value || typeof value !== "object") return false;
  const { revision, savedAt } = value as Partial<LocalDocumentVersion>;
  return (
    typeof revision === "number" &&
    Number.isSafeInteger(revision) &&
    revision > 0 &&
    isTimestamp(savedAt)
  );
}

function isEntry(value: unknown): value is LocalDocumentEntry {
  if (!isVersion(value)) return false;
  const entry = value as Partial<LocalDocumentEntry>;
  return (
    typeof entry.id === "string" &&
    !!entry.id &&
    typeof entry.name === "string" &&
    entry.name.trim() === entry.name &&
    !!entry.name &&
    entry.name.length <= MAX_LOCAL_DOCUMENT_NAME_LENGTH &&
    (entry.kind === "document" || entry.kind === "template") &&
    (entry.lastOpenedAt === undefined || isTimestamp(entry.lastOpenedAt)) &&
    Array.isArray(entry.history) &&
    entry.history.length <= HISTORY_LIMIT &&
    entry.history.every(
      (version, index) =>
        isVersion(version) &&
        version.revision < (entry.history![index - 1]?.revision ?? value.revision),
    )
  );
}

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDirectory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE_NAME, 1);
    let blocked = false;
    opening.onupgradeneeded = () => {
      const entries = opening.result.createObjectStore(ENTRY_STORE, { keyPath: "id" });
      entries.createIndex(NAME_INDEX, ["kind", "name"], { unique: true });
      opening.result.createObjectStore(SNAPSHOT_STORE);
    };
    opening.onblocked = () => {
      blocked = true;
      reject(new LocalDirectoryError("unavailable"));
    };
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      if (blocked) opening.result.close();
      else resolve(opening.result);
    };
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  operation: (entries: IDBObjectStore, snapshots: IDBObjectStore) => Promise<T>,
): Promise<T> {
  let database: IDBDatabase | undefined;
  let transaction: IDBTransaction | undefined;
  try {
    database = await openDirectory();
    transaction = database.transaction([ENTRY_STORE, SNAPSHOT_STORE], mode);
    const write = transaction;
    const committed = new Promise<void>((resolve, reject) => {
      write.oncomplete = () => resolve();
      write.onabort = () => reject(write.error);
      write.onerror = (event) => reject((event.target as IDBRequest)?.error ?? write.error);
    });
    const [value] = await Promise.all([
      operation(transaction.objectStore(ENTRY_STORE), transaction.objectStore(SNAPSHOT_STORE)),
      committed,
    ]);
    return value;
  } catch (cause) {
    try {
      transaction?.abort();
    } catch {
      // The browser may have aborted the transaction when the request failed.
    }
    if (cause instanceof LocalDirectoryError) throw cause;
    if (cause instanceof DOMException && cause.name === "QuotaExceededError") {
      throw new LocalDirectoryError("quota", { cause });
    }
    throw new LocalDirectoryError("unavailable", { cause });
  } finally {
    database?.close();
  }
}

async function readEntry(entries: IDBObjectStore, id: string): Promise<LocalDocumentEntry> {
  const value: unknown = await readRequest(entries.get(id));
  if (value === undefined) throw new LocalDirectoryError("missing-document");
  if (!isEntry(value) || value.id !== id) throw new LocalDirectoryError("invalid-record");
  return value;
}

function readSnapshot(value: unknown): LocalDocumentSnapshot {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "snapshot")) {
    throw new LocalDirectoryError("invalid-record");
  }
  const { snapshot, localMetadata } = value as LocalDocumentSnapshot;
  const metadata = readWorkbookLocalMetadata(localMetadata);
  return { snapshot, ...(metadata && { localMetadata: metadata }) };
}

export function createIndexedDbLocalWorkbookDirectory(): LocalWorkbookDirectory {
  const nextId = createBrowserIdFactory();
  const inspectEntries = () =>
    transact("readonly", async (entries) => {
      const records: unknown[] = await readRequest(entries.getAll());
      const valid = records.filter(isEntry);
      valid.sort(
        (a, b) =>
          (b.lastOpenedAt ?? b.savedAt) - (a.lastOpenedAt ?? a.savedAt) || a.id.localeCompare(b.id),
      );
      return { entries: valid, invalidCount: records.length - valid.length };
    });
  return {
    list: async () => (await inspectEntries()).entries,
    inspectEntries,
    create: (input, kind, value) =>
      transact("readwrite", async (entries, snapshots) => {
        const name = input.trim();
        if (!name || name.length > MAX_LOCAL_DOCUMENT_NAME_LENGTH)
          throw new LocalDirectoryError("invalid-name");
        if ((await readRequest(entries.index(NAME_INDEX).getKey([kind, name]))) !== undefined) {
          throw new LocalDirectoryError("duplicate-name");
        }
        const entry: LocalDocumentEntry = {
          id: nextId("document"),
          name,
          kind,
          revision: 1,
          savedAt: Date.now(),
          history: [],
        };
        entries.add(entry);
        snapshots.add(readSnapshot(value), [entry.id, entry.revision]);
        return entry;
      }),
    saveVersion: (id, expectedRevision, value) =>
      transact("readwrite", async (entries, snapshots) => {
        const current = await readEntry(entries, id);
        if (current.kind === "template") throw new LocalDirectoryError("read-only-template");
        if (current.revision !== expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) {
          throw new LocalDirectoryError("conflict");
        }
        const history = [
          { revision: current.revision, savedAt: current.savedAt },
          ...current.history,
        ];
        const evicted = history.splice(HISTORY_LIMIT);
        const next = { ...current, revision: current.revision + 1, savedAt: Date.now(), history };
        entries.put(next);
        snapshots.add(readSnapshot(value), [id, next.revision]);
        for (const version of evicted) snapshots.delete([id, version.revision]);
        return next;
      }),
    read: (id, revision) =>
      transact("readonly", async (entries, snapshots) => {
        const entry = await readEntry(entries, id);
        if (
          entry.revision !== revision &&
          !entry.history.some((version) => version.revision === revision)
        ) {
          throw new LocalDirectoryError("missing-document");
        }
        return readSnapshot(await readRequest(snapshots.get([id, revision])));
      }),
    markOpened: (id) =>
      transact("readwrite", async (entries) => {
        const current = await readEntry(entries, id);
        entries.put({ ...current, lastOpenedAt: Date.now() });
      }),
  };
}
