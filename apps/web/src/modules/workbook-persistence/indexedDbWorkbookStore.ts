import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";
import {
  readWorkbookLocalMetadata,
  WorkbookStoreError,
  type PersistedWorkbook,
  type WorkbookHistoryEntry,
  type WorkbookHistoryStore,
  type WorkbookLocalMetadata,
  type WorkbookSaveReceipt,
  type WorkbookStore,
} from "./workbookStore";

const DATABASE_NAME = "sheetcraft-workbook";
const DATABASE_VERSION = 1;
const STORE_NAME = "workbooks";
const CURRENT_WORKBOOK_KEY = "current";
const CURRENT_WORKBOOK_META_KEY = "current:meta";

const HISTORY_INDEX_KEY = "history:index";
const HISTORY_LIMIT = 5;
const HISTORY_INTERVAL_MS = 5 * 60_000;

type PersistedWorkbookMeta = WorkbookSaveReceipt & { historyCheckedAt?: number };

function isPersistedWorkbookMeta(value: unknown): value is PersistedWorkbookMeta {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Number.isSafeInteger(record.revision) &&
    (record.revision as number) >= 1 &&
    typeof record.savedAt === "number" &&
    Number.isFinite(new Date(record.savedAt).getTime())
  );
}

function createUnavailableError(cause?: unknown): WorkbookStoreError {
  return new WorkbookStoreError("unavailable", { cause });
}

function createTransactionError(cause?: unknown): WorkbookStoreError {
  return cause instanceof DOMException && cause.name === "QuotaExceededError"
    ? new WorkbookStoreError("quota", { cause })
    : createUnavailableError(cause);
}

function isPersistedWorkbook(value: unknown): value is PersistedWorkbook {
  if (!isPersistedWorkbookMeta(value) || !("snapshot" in value)) return false;
  return (
    Object.hasOwn(value, "snapshot") &&
    value.snapshot !== null &&
    typeof value.snapshot === "object" &&
    !Array.isArray(value.snapshot)
  );
}

function readLocalEnvelope(record: PersistedWorkbook): PersistedWorkbook {
  if (!Object.hasOwn(record, "localMetadata")) return record;
  const { localMetadata: unvalidated, ...envelope } = record;
  const localMetadata = readWorkbookLocalMetadata(unvalidated);
  return localMetadata ? { ...envelope, localMetadata } : envelope;
}

function read(store: IDBObjectStore, key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCurrent(store: IDBObjectStore): Promise<PersistedWorkbook | undefined> {
  const record = await read(store, CURRENT_WORKBOOK_KEY);
  if (record === undefined) return undefined;
  if (!isPersistedWorkbook(record)) throw new WorkbookStoreError("invalid-record");
  return readLocalEnvelope(record);
}

function isHistoryEntry(value: unknown): value is WorkbookHistoryEntry {
  return (
    isPersistedWorkbookMeta(value) &&
    "id" in value &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    "reason" in value &&
    (value.reason === "auto" || value.reason === "replace" || value.reason === "restore")
  );
}

async function readIndex(store: IDBObjectStore): Promise<WorkbookHistoryEntry[]> {
  const index = await read(store, HISTORY_INDEX_KEY);
  if (index === undefined) return [];
  if (!Array.isArray(index) || index.length > HISTORY_LIMIT) {
    throw new WorkbookStoreError("invalid-record");
  }
  const ids = new Set<string>();
  for (const entry of index) {
    if (!isHistoryEntry(entry) || ids.has(entry.id)) throw new WorkbookStoreError("invalid-record");
    ids.add(entry.id);
  }
  return index;
}

function historyKey(id: string): string {
  return `history:snapshot:${id}`;
}

async function readVersion(
  store: IDBObjectStore,
  index: WorkbookHistoryEntry[],
  id: string,
): Promise<PersistedWorkbook | undefined> {
  const entry = index.find((item) => item.id === id);
  if (!entry) return undefined;
  const record = await read(store, historyKey(id));
  if (
    !isPersistedWorkbook(record) ||
    record.revision !== entry.revision ||
    record.savedAt !== entry.savedAt
  ) {
    throw new WorkbookStoreError("invalid-record");
  }
  return readLocalEnvelope(record);
}

function backUp(
  store: IDBObjectStore,
  index: WorkbookHistoryEntry[],
  current: PersistedWorkbook,
  reason: WorkbookHistoryEntry["reason"],
): void {
  // Immutable keys let the UI validate the exact version before a later restore transaction.
  const id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  if (index.some((entry) => entry.id === id)) throw createUnavailableError();
  const entry = { id, revision: current.revision, savedAt: current.savedAt, reason };
  const oldest = index[HISTORY_LIMIT - 1];
  if (oldest) store.delete(historyKey(oldest.id));
  store.add(current, historyKey(id));
  store.put([entry, ...index.slice(0, HISTORY_LIMIT - 1)], HISTORY_INDEX_KEY);
}

function writeCurrent(
  store: IDBObjectStore,
  snapshot: unknown,
  previousRevision: number,
  savedAt: number,
  historyCheckedAt: number | undefined,
  metadata?: WorkbookLocalMetadata,
): WorkbookSaveReceipt {
  const revision = previousRevision === Number.MAX_SAFE_INTEGER ? 1 : previousRevision + 1;
  const receipt = { revision, savedAt };
  const localMetadata = readWorkbookLocalMetadata(metadata);
  store.put(
    { ...receipt, snapshot, ...(localMetadata && { localMetadata }) },
    CURRENT_WORKBOOK_KEY,
  );
  store.put({ ...receipt, historyCheckedAt }, CURRENT_WORKBOOK_META_KEY);
  return receipt;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(createUnavailableError());
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      callback();
    };
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (error) {
      settle(() => reject(createUnavailableError(error)));
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onblocked = () => settle(() => reject(createUnavailableError()));
    request.onerror = () => settle(() => reject(createUnavailableError(request.error)));
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settle(() => resolve(request.result));
    };
  });
}

export function createIndexedDbWorkbookStore(): WorkbookStore {
  let databasePromise: Promise<IDBDatabase> | undefined;

  function getDatabase(): Promise<IDBDatabase> {
    if (!databasePromise) {
      const invalidate = () => {
        if (databasePromise === opening) databasePromise = undefined;
      };
      const opening = openDatabase().then((database) => {
        database.onclose = invalidate;
        database.onversionchange = () => {
          database.close();
          invalidate();
        };
        return database;
      });
      databasePromise = opening;
      void opening.catch(invalidate);
    }
    return databasePromise;
  }

  // Keep all reads and writes of a change in one transaction. Only await IndexedDB
  // requests in the callback, and never acknowledge a write before commit.
  async function transact<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const database = await getDatabase();
    let transaction: IDBTransaction;
    try {
      transaction = database.transaction(STORE_NAME, mode);
    } catch (error) {
      throw createUnavailableError(error);
    }
    const committed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = (event) =>
        reject((event.target as IDBRequest)?.error ?? transaction.error);
    });
    try {
      const [result] = await Promise.all([
        operation(transaction.objectStore(STORE_NAME)),
        committed,
      ]);
      return result;
    } catch (cause) {
      try {
        transaction.abort();
      } catch {
        // An IndexedDB error can have already aborted the transaction.
      }
      throw cause instanceof WorkbookStoreError ? cause : createTransactionError(cause);
    }
  }

  async function save(
    snapshot: WorkbookSnapshot,
    expectedRevision: number | undefined,
    localMetadata?: WorkbookLocalMetadata,
  ): Promise<WorkbookSaveReceipt> {
    let backingUp = false;
    const attempt = (skipBackup: boolean) =>
      transact("readwrite", async (store) => {
        const meta = await read(store, CURRENT_WORKBOOK_META_KEY);
        if (meta !== undefined && !isPersistedWorkbookMeta(meta)) {
          throw new WorkbookStoreError("invalid-record");
        }
        // Stores predating current:meta need a full read once.
        const legacy = meta === undefined ? await readCurrent(store) : undefined;
        const revision = meta?.revision ?? legacy?.revision;
        if (revision === Number.MAX_SAFE_INTEGER) throw new WorkbookStoreError("invalid-record");
        if (revision !== expectedRevision) throw new WorkbookStoreError("conflict");

        const savedAt = Date.now();
        let checkedAt = meta?.historyCheckedAt;
        if (
          revision !== undefined &&
          (checkedAt === undefined ||
            !Number.isFinite(checkedAt) ||
            savedAt < checkedAt ||
            savedAt - checkedAt >= HISTORY_INTERVAL_MS)
        ) {
          if (!skipBackup) {
            const current = legacy ?? (await readCurrent(store));
            if (current?.revision !== revision) throw new WorkbookStoreError("invalid-record");
            backingUp = true;
            backUp(store, await readIndex(store), current, "auto");
          }
          checkedAt = savedAt;
        }
        return writeCurrent(store, snapshot, revision ?? 0, savedAt, checkedAt, localMetadata);
      });

    try {
      return await attempt(false);
    } catch (cause) {
      if (
        backingUp &&
        cause instanceof WorkbookStoreError &&
        (cause.code === "quota" || cause.code === "invalid-record")
      ) {
        // Leave prior history intact and retry once with a fresh revision check.
        return attempt(true);
      }
      throw cause;
    }
  }

  function replace(
    change:
      | {
          reason: "replace";
          snapshot: WorkbookSnapshot;
          localMetadata?: WorkbookLocalMetadata;
          expected?: { revision: number | undefined; recovery?: "discard-invalid" };
        }
      | { reason: "restore"; id: string; expectedRevision?: number },
  ): Promise<WorkbookSaveReceipt> {
    return transact("readwrite", async (store) => {
      const record = await read(store, CURRENT_WORKBOOK_KEY);
      const current = isPersistedWorkbook(record) ? readLocalEnvelope(record) : undefined;
      if (change.reason === "restore" && current?.revision !== change.expectedRevision) {
        throw new WorkbookStoreError("conflict");
      }

      const meta = await read(store, CURRENT_WORKBOOK_META_KEY);
      if (change.reason === "replace" && change.expected) {
        const damaged =
          (record !== undefined && !current) ||
          (meta !== undefined &&
            (!isPersistedWorkbookMeta(meta) || meta.revision !== current?.revision));
        if ((damaged && !change.expected.recovery) || current?.revision === Number.MAX_SAFE_INTEGER)
          throw new WorkbookStoreError("invalid-record");
        if (current?.revision !== change.expected.revision)
          throw new WorkbookStoreError("conflict");
      }
      const index = await readIndex(store);
      let snapshot: unknown;
      let localMetadata: WorkbookLocalMetadata | undefined;
      if (change.reason === "restore") {
        // Read first in case adding the current workbook will evict the selected version.
        const selected = await readVersion(store, index, change.id);
        if (!selected) throw new WorkbookStoreError("conflict");
        snapshot = selected.snapshot;
        localMetadata = selected.localMetadata;
      } else {
        snapshot = change.snapshot;
        localMetadata = change.localMetadata;
      }

      const savedAt = Date.now();
      // A snapshot this build cannot open may still be valid in another version.
      if (current) backUp(store, index, current, change.reason);
      const revision =
        current?.revision ??
        (isPersistedWorkbookMeta(meta) ? meta.revision : (index[0]?.revision ?? 0));
      return writeCurrent(
        store,
        snapshot,
        revision,
        savedAt,
        current ? savedAt : undefined,
        localMetadata,
      );
    });
  }

  const history: WorkbookHistoryStore = {
    list: () => transact("readonly", readIndex),
    read: (id) =>
      transact("readonly", async (store) => readVersion(store, await readIndex(store), id)),
    restore: (id, expectedRevision) => replace({ reason: "restore", id, expectedRevision }),
  };

  return {
    load: () => transact("readonly", readCurrent),
    readRecoverySnapshot: () =>
      transact("readonly", async (store) => {
        const record = await read(store, CURRENT_WORKBOOK_KEY);
        return record &&
          typeof record === "object" &&
          "snapshot" in record &&
          record.snapshot != null
          ? record.snapshot
          : record;
      }),
    save,
    replace: (snapshot, localMetadata) => replace({ reason: "replace", snapshot, localMetadata }),
    replaceIfUnchanged: (snapshot, revision, localMetadata, recovery) =>
      replace({ reason: "replace", snapshot, localMetadata, expected: { revision, recovery } }),
    history,
  };
}
