import { vi } from "vitest";

export function validRecord(revision: number) {
  return { revision, savedAt: 10, snapshot: {} };
}

// Simulate request callbacks and publish staged changes only when a transaction commits.
export function installDatabase(existing?: ReturnType<typeof validRecord>) {
  const rows = new Map<string, unknown>();
  if (existing) {
    rows.set("current", existing);
    rows.set("current:meta", { revision: existing.revision, savedAt: existing.savedAt });
  }

  const abort = vi.fn();
  const get = vi.fn();
  const put = vi.fn();
  const commit = vi.fn<() => DOMException | undefined>();
  const database = {
    close: vi.fn(),
    transaction: vi.fn((_name: string, mode: IDBTransactionMode) => {
      let aborted = false;
      const pending = new Map(rows);
      const store = {
        get(key: string) {
          get(key);
          const request = { result: structuredClone(pending.get(key)) } as IDBRequest;
          queueMicrotask(() => request.onsuccess?.(new Event("success")));
          return request;
        },
        put(value: unknown, key: string) {
          put(value, key);
          pending.set(key, structuredClone(value));
        },
        add(value: unknown, key: string) {
          if (pending.has(key)) throw new DOMException("Duplicate key", "ConstraintError");
          pending.set(key, structuredClone(value));
        },
        delete(key: string) {
          pending.delete(key);
        },
      };
      const transaction = {
        abort() {
          aborted = true;
          abort();
        },
        objectStore: () => store,
      } as unknown as IDBTransaction;
      setTimeout(() => {
        if (aborted) return;
        if (mode === "readwrite") {
          const error = commit();
          if (error) {
            Object.assign(transaction, { error });
            transaction.onabort?.(new Event("abort"));
            return;
          }
          rows.clear();
          for (const [key, value] of pending) rows.set(key, value);
        }
        transaction.oncomplete?.(new Event("complete"));
      }, 0);
      return transaction;
    }),
  } as unknown as IDBDatabase;
  vi.stubGlobal("indexedDB", {
    open: vi.fn(() => {
      const request = { result: database } as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.(new Event("success")));
      return request;
    }),
  });

  return { abort, commit, database, get, put, rows };
}
