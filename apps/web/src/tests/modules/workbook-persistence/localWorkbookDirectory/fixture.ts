import { vi } from "vitest";

type Rows = Map<string, unknown>;

/** Model the two object stores and publish staged writes only on commit. */
export function installLocalDirectoryDatabase() {
  const entries: Rows = new Map();
  const snapshots: Rows = new Map();
  const commitError = vi.fn<() => DOMException | undefined>();
  const database = {
    close: vi.fn(),
    transaction(_names: string[], mode: IDBTransactionMode) {
      const staged = { entries: new Map(entries), snapshots: new Map(snapshots) };
      let aborted = false;
      function result(value: unknown): IDBRequest {
        const request = { result: structuredClone(value) } as IDBRequest;
        queueMicrotask(() => request.onsuccess?.(new Event("success")));
        return request;
      }
      const transaction = {
        abort: () => (aborted = true),
        objectStore(name: keyof typeof staged) {
          const rows = staged[name];
          const keyFor = (id: string | [string, number]) => JSON.stringify(id);
          const put = (value: unknown, id?: string | [string, number]) => {
            rows.set(keyFor(id ?? (value as { id: string }).id), structuredClone(value));
          };
          return {
            get: (id: string | [string, number]) => result(rows.get(keyFor(id))),
            getAll: () => result(Array.from(rows.values())),
            index: () => ({
              getKey: ([kind, title]: string[]) =>
                result(
                  Array.from(rows.values()).find((value) => {
                    const entry = value as { kind: string; name: string };
                    return entry.kind === kind && entry.name === title;
                  }),
                ),
            }),
            add(value: unknown, id?: string | [string, number]) {
              if (rows.has(keyFor(id ?? (value as { id: string }).id))) {
                throw new DOMException("Duplicate key", "ConstraintError");
              }
              put(value, id);
            },
            put,
            delete: (id: string | [string, number]) => rows.delete(keyFor(id)),
          };
        },
      } as unknown as IDBTransaction;
      setTimeout(() => {
        if (aborted) return;
        if (mode === "readwrite") {
          const error = commitError();
          if (error) {
            Object.assign(transaction, { error });
            transaction.onabort?.(new Event("abort"));
            return;
          }
          for (const [target, values] of [
            [entries, staged.entries],
            [snapshots, staged.snapshots],
          ]) {
            target!.clear();
            for (const [key, value] of values!) target!.set(key, value);
          }
        }
        transaction.oncomplete?.(new Event("complete"));
      }, 0);
      return transaction;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: vi.fn(() => {
      const request = { result: database } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => request.onsuccess?.(new Event("success")));
      return request;
    }),
  });
  return { entries, snapshots, commitError };
}
