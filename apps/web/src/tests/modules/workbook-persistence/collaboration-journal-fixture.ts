import { vi } from "vitest";

/** Model separate connections and serialize read/write transactions against one backing store. */
export function createJournalDatabase() {
  const records = new Map<string, unknown>();
  const beforeCommit = vi.fn<() => Promise<void> | void>();
  const close = vi.fn();
  let tail = Promise.resolve();

  function createTransaction(mode: IDBTransactionMode): IDBTransaction {
    const writes = new Map<string, unknown>();
    let read: { request: IDBRequest; key: string } | undefined;
    let aborted = false;
    const transaction = {
      objectStore: () => ({
        get(key: IDBValidKey) {
          const request = {} as IDBRequest;
          read = { request, key: JSON.stringify(key) };
          return request;
        },
        put(record: unknown, key: IDBValidKey) {
          writes.set(JSON.stringify(key), structuredClone(record));
          return {} as IDBRequest;
        },
      }),
      abort() {
        aborted = true;
      },
    } as unknown as IDBTransaction;

    tail = tail.then(async () => {
      if (!read) throw new Error("Expected a journal read.");
      Object.assign(read.request, { result: structuredClone(records.get(read.key)) });
      read.request.onsuccess?.(new Event("success"));
      if (!aborted && mode === "readwrite" && writes.size) {
        try {
          await beforeCommit();
        } catch (error) {
          Object.assign(transaction, { error });
          aborted = true;
        }
      }
      if (aborted) {
        transaction.onabort?.(new Event("abort"));
      } else {
        for (const [key, value] of writes) records.set(key, value);
        transaction.oncomplete?.(new Event("complete"));
      }
    });
    return transaction;
  }

  const factory = {
    open: vi.fn(() => {
      const request = {
        result: {
          close,
          transaction: (_store: string, mode: IDBTransactionMode) => createTransaction(mode),
        },
      } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.(new Event("success")));
      return request;
    }),
  } as unknown as IDBFactory;

  return { factory, records, beforeCommit, close };
}
