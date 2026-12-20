import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createIndexedDbImageAssetStore,
  type ImageAsset,
} from "../../../modules/image-assets/imageAssetStore";

const asset: ImageAsset = {
  id: "image-original",
  mimeType: "image/png",
  width: 2,
  height: 1,
  blob: new Blob(["original"], { type: "image/png" }),
};

type MockTransaction = IDBTransaction & {
  read: IDBRequest;
  put: ReturnType<typeof vi.fn>;
  add: ReturnType<typeof vi.fn>;
  deleteKey: ReturnType<typeof vi.fn>;
  lookup: Map<IDBValidKey, IDBRequest>;
};

function fixture() {
  const requests: IDBOpenDBRequest[] = [];
  const transactions: MockTransaction[] = [];
  const requestFor = (result: unknown) =>
    ({ result, onsuccess: null, onerror: null }) as unknown as IDBRequest;
  const db = {
    close: vi.fn(),
    onversionchange: null,
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    transaction: vi.fn(() => {
      const read = requestFor(asset);
      const put = vi.fn();
      const add = vi.fn();
      const deleteKey = vi.fn();
      const abort = vi.fn();
      const lookup = new Map<IDBValidKey, IDBRequest>();
      const transaction = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        error: null,
        objectStore: () => ({
          get: () => read,
          getKey(key: IDBValidKey) {
            const request = requestFor(undefined);
            lookup.set(key, request);
            return request;
          },
          put,
          add,
          delete: deleteKey,
        }),
        abort,
        read,
        put,
        add,
        deleteKey,
        lookup,
      } as unknown as MockTransaction;
      transactions.push(transaction);
      return transaction;
    }),
  } as unknown as IDBDatabase;
  const open = vi.fn(() => {
    const request = {
      result: db,
      error: new Error("temporary"),
      onsuccess: null,
      onerror: null,
      onblocked: null,
      onupgradeneeded: null,
    } as unknown as IDBOpenDBRequest;
    requests.push(request);
    return request;
  });
  vi.stubGlobal("indexedDB", { open });
  const store = createIndexedDbImageAssetStore();
  const opened = async (index = requests.length - 1) => {
    requests[index]!.onsuccess?.(new Event("success"));
    await Promise.resolve();
    await Promise.resolve();
  };
  const finishRead = (transaction = transactions.at(-1)!) => {
    (transaction as unknown as { read: IDBRequest }).read.onsuccess?.(new Event("success"));
    transaction.oncomplete?.(new Event("complete"));
  };
  return { store, requests, transactions, db, open, opened, finishRead };
}
afterEach(() => vi.unstubAllGlobals());
describe("recoverable picture asset storage", () => {
  test("puts a complete image batch in one transaction and waits for its commit", async () => {
    const f = fixture();
    let finished = false;
    const second = { ...asset, id: "image-second" };
    const saved = f.store.putAll!([asset, second]).then(() => {
      finished = true;
    });
    await f.opened();
    expect(f.transactions).toHaveLength(1);
    const transaction = f.transactions[0]!;
    expect(transaction.put).toHaveBeenNthCalledWith(1, asset, asset.id);
    expect(transaction.put).toHaveBeenNthCalledWith(2, second, second.id);
    expect(finished).toBe(false);
    transaction.oncomplete?.(new Event("complete"));
    await saved;
    expect(finished).toBe(true);
  });
  test("a batch transaction abort rejects the whole import", async () => {
    const f = fixture();
    const saved = f.store.putAll!([asset, { ...asset, id: "image-second" }]);
    const rejected = expect(saved).rejects.toThrow();
    await f.opened();
    expect(f.transactions).toHaveLength(1);
    f.transactions[0]!.onabort?.(new Event("abort"));
    await rejected;
  });

  test("stores new bytes and their pending marker in one transaction and retires only the marker", async () => {
    const f = fixture();
    const writing = f.store.imports!.stage([asset]);
    await f.opened();
    const transaction = f.transactions[0]!;
    transaction.lookup.get(asset.id)!.onsuccess?.(new Event("success"));
    await vi.waitFor(() => expect(transaction.put).toHaveBeenCalledOnce());
    expect(transaction.add).toHaveBeenCalledExactlyOnceWith(asset, asset.id);
    expect(transaction.put).toHaveBeenCalledWith(asset.id, ["pending-import", asset.id]);
    transaction.oncomplete?.(new Event("complete"));
    await expect(writing).resolves.toBe(true);

    const referencing = f.store.imports!.markReferenced([asset.id]);
    await vi.waitFor(() => expect(f.transactions).toHaveLength(2));
    const cleanup = f.transactions[1]!;
    expect(cleanup.deleteKey).toHaveBeenCalledOnce();
    expect(cleanup.deleteKey).toHaveBeenCalledWith(["pending-import", asset.id]);
    cleanup.oncomplete?.(new Event("complete"));
    await referencing;
  });

  test("an existing asset aborts the staged insertion before any writes", async () => {
    const f = fixture();
    const second = { ...asset, id: "image-second" };
    const staging = f.store.imports!.stage([asset, second]);
    await f.opened();
    const transaction = f.transactions[0]!;
    const existing = transaction.lookup.get(asset.id)!;
    Object.assign(existing, { result: asset.id });
    existing.onsuccess?.(new Event("success"));
    transaction.lookup.get(second.id)!.onsuccess?.(new Event("success"));
    transaction.oncomplete?.(new Event("complete"));
    await expect(staging).resolves.toBe(false);
    expect(transaction.add).not.toHaveBeenCalled();
    expect(transaction.put).not.toHaveBeenCalled();
  });

  test("restages missing picture bytes when a pending marker already exists", async () => {
    const f = fixture();
    const marker = ["pending-import", asset.id];
    const records = new Map<string, unknown>([[JSON.stringify(marker), asset.id]]);
    const staging = f.store.imports!.stage([asset]).catch((cause: unknown) => cause);
    await f.opened();
    const transaction = f.transactions[0]!;
    transaction.add.mockImplementation((value: unknown, key: IDBValidKey) => {
      const encoded = JSON.stringify(key);
      if (records.has(encoded)) throw new DOMException("Key exists", "ConstraintError");
      records.set(encoded, value);
    });
    transaction.put.mockImplementation((value: unknown, key: IDBValidKey) => {
      records.set(JSON.stringify(key), value);
    });
    transaction.lookup.get(asset.id)!.onsuccess?.(new Event("success"));
    await vi.waitFor(() => expect(records.get(JSON.stringify(asset.id))).toEqual(asset));
    transaction.oncomplete?.(new Event("complete"));
    expect(await staging).toBe(true);
    expect(records.get(JSON.stringify(marker))).toBe(asset.id);
  });

  test("an exception while scheduling the marker aborts the transaction holding the image", async () => {
    const f = fixture();
    const staging = expect(f.store.imports!.stage([asset])).rejects.toMatchObject({
      name: "QuotaExceededError",
    });
    await f.opened();
    const transaction = f.transactions[0]!;
    transaction.put.mockImplementationOnce(() => {
      throw new DOMException("Quota", "QuotaExceededError");
    });
    transaction.lookup.get(asset.id)!.onsuccess?.(new Event("success"));
    await staging;
    expect(transaction.abort).toHaveBeenCalledOnce();
  });

  test.each(["error", "blocked"] as const)(
    "retries a temporary %s opening without losing assets",
    async (failure) => {
      const f = fixture();
      const first = f.store.get(asset.id);
      const rejected = expect(first).rejects.toThrow();
      if (failure === "error") f.requests[0]!.onerror?.(new Event("error"));
      else f.requests[0]!.onblocked?.(new Event("blocked") as IDBVersionChangeEvent);
      await rejected;
      const second = f.store.get(asset.id);
      expect(f.open).toHaveBeenCalledTimes(2);
      await f.opened();
      f.finishRead();
      await expect(second).resolves.toEqual(asset);
    },
  );
  test("closes a late successful connection after blocked rejection", async () => {
    const f = fixture();
    const read = f.store.get(asset.id);
    const rejected = expect(read).rejects.toThrow();
    f.requests[0]!.onblocked?.(new Event("blocked") as IDBVersionChangeEvent);
    await rejected;
    f.requests[0]!.onsuccess?.(new Event("success"));
    expect(f.db.close).toHaveBeenCalledOnce();
    expect(f.db.transaction).not.toHaveBeenCalled();
  });
  test("coalesces concurrent opening and keeps both independent transactions", async () => {
    const f = fixture();
    const first = f.store.get(asset.id);
    const second = f.store.get(asset.id);
    expect(f.open).toHaveBeenCalledOnce();
    await f.opened();
    for (const tx of f.transactions) f.finishRead(tx);
    await expect(Promise.all([first, second])).resolves.toEqual([asset, asset]);
  });
  test("a read request success is not success if its transaction later aborts", async () => {
    const f = fixture();
    const read = f.store.get(asset.id);
    const rejected = expect(read).rejects.toThrow();
    await f.opened();
    const tx = f.transactions[0]!;
    (tx as unknown as { read: IDBRequest }).read.onsuccess?.(new Event("success"));
    tx.onabort?.(new Event("abort"));
    await rejected;
  });
  test("a write resolves only on transaction completion", async () => {
    const f = fixture();
    let finished = false;
    const saving = f.store.put(asset).then(() => {
      finished = true;
    });
    await f.opened();
    await Promise.resolve();
    expect(finished).toBe(false);
    f.transactions[0]!.oncomplete?.(new Event("complete"));
    await saving;
    expect(finished).toBe(true);
  });
  test.each(["abort", "error"] as const)(
    "a transaction %s never reports saved",
    async (failure) => {
      const f = fixture();
      const saved = f.store.put(asset);
      const rejected = expect(saved).rejects.toThrow();
      await f.opened();
      if (failure === "abort") f.transactions[0]!.onabort?.(new Event("abort"));
      else f.transactions[0]!.onerror?.(new Event("error"));
      await rejected;
    },
  );
  test("reopens after an unexpected close without replaying the failed write", async () => {
    const f = fixture();
    const first = f.store.put(asset);
    const failed = expect(first).rejects.toThrow();
    await f.opened();
    const closed = f.db.onclose;
    f.transactions[0]!.onabort?.(new Event("abort"));
    closed?.call(f.db, new Event("close"));
    await failed;
    expect(f.open).toHaveBeenCalledOnce();

    const read = f.store.get(asset.id);
    expect(f.open).toHaveBeenCalledTimes(2);
    await f.opened();
    // A late event from the old connection must not invalidate the new one.
    closed?.call(f.db, new Event("close"));
    const next = f.store.get(asset.id);
    await Promise.resolve();
    expect(f.open).toHaveBeenCalledTimes(2);
    expect(f.transactions).toHaveLength(3);
    f.finishRead(f.transactions[1]);
    f.finishRead(f.transactions[2]);
    await expect(Promise.all([read, next])).resolves.toEqual([asset, asset]);
  });

  test("version changes close the old connection and allow a clean reopen", async () => {
    const f = fixture();
    const first = f.store.get(asset.id);
    await f.opened();
    f.finishRead();
    await first;
    f.db.onversionchange?.(new Event("versionchange") as IDBVersionChangeEvent);
    expect(f.db.close).toHaveBeenCalledOnce();
    const second = f.store.get(asset.id);
    expect(f.open).toHaveBeenCalledTimes(2);
    await f.opened();
    f.finishRead();
    await expect(second).resolves.toEqual(asset);
  });
});
