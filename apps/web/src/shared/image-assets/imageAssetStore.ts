export type ImageAsset = {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  blob: Blob;
};

export type ImageAssetStore = {
  get(id: string): Promise<ImageAsset | undefined>;
  put(asset: ImageAsset): Promise<void>;
  /** Atomically persist a complete import batch, or leave the store unchanged. */
  putAll?(assets: readonly ImageAsset[]): Promise<void>;
  imports?: {
    /** Atomically insert new assets with pending markers. A concurrent insertion leaves the batch unchanged. */
    stage(assets: readonly ImageAsset[]): Promise<boolean>;
    listPending(): Promise<string[]>;
    markReferenced(ids: readonly string[]): Promise<void>;
  };
};

const DATABASE_NAME = "sheetcraft-image-assets";
const STORE_NAME = "assets";
const PENDING_IMPORT_KEY = "pending-import";

export function createMemoryImageAssetStore(): ImageAssetStore {
  const assets = new Map<string, ImageAsset>();
  const pendingImports = new Set<string>();
  return {
    async get(id) {
      return assets.get(id);
    },
    async put(asset) {
      assets.set(asset.id, asset);
    },
    async putAll(batch) {
      for (const asset of batch) assets.set(asset.id, asset);
    },
    imports: {
      async stage(batch) {
        if (batch.some(({ id }) => assets.has(id))) return false;
        for (const asset of batch) {
          assets.set(asset.id, asset);
          pendingImports.add(asset.id);
        }
        return true;
      },
      async listPending() {
        return Array.from(pendingImports);
      },
      async markReferenced(ids) {
        for (const id of ids) pendingImports.delete(id);
      },
    },
  };
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("IndexedDB is unavailable."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME))
        request.result.createObjectStore(STORE_NAME);
    };
    request.onerror = () => fail(request.error ?? new Error("Could not open image storage."));
    request.onblocked = () => fail(new Error("Image storage is blocked."));
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
  });
}

export function createIndexedDbImageAssetStore(): ImageAssetStore {
  let database: Promise<IDBDatabase> | undefined;
  const getDatabase = () => {
    if (database) return database;
    const opening = openDatabase()
      .then((db) => {
        db.onversionchange = () => {
          db.close();
          if (database === opening) database = undefined;
        };
        return db;
      })
      .catch((error) => {
        if (database === opening) database = undefined;
        throw error;
      });
    database = opening;
    return opening;
  };
  async function transact<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => T | Promise<T>,
  ): Promise<T> {
    const db = await getDatabase();
    const transaction = db.transaction(STORE_NAME, mode);
    const committed = new Promise<void>((resolve, reject) => {
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not access image storage."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Could not access image storage."));
      transaction.oncomplete = () => resolve();
    });
    try {
      const [value] = await Promise.all([
        (async () => operation(transaction.objectStore(STORE_NAME)))(),
        committed,
      ]);
      return value;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // The browser can abort the transaction before reporting the rejected request.
      }
      throw error;
    }
  }

  const putAll = (assets: readonly ImageAsset[]): Promise<void> => {
    return transact("readwrite", (store) => {
      for (const asset of assets) store.put(asset, asset.id);
    });
  };
  return {
    async get(id) {
      const db = await getDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).get(id);
        let result: ImageAsset | undefined;
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("Could not read image asset."));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Could not read image asset."));
        transaction.oncomplete = () => resolve(result);
        request.onerror = () => reject(request.error ?? new Error("Could not read image asset."));
        request.onsuccess = () => {
          result = request.result as ImageAsset | undefined;
        };
      });
    },
    async put(asset) {
      await putAll([asset]);
    },
    putAll,
    imports: {
      stage: (assets) =>
        transact("readwrite", async (store) => {
          const existing = await Promise.all(assets.map(({ id }) => readRequest(store.getKey(id))));
          if (existing.some((key) => key !== undefined)) return false;
          for (const asset of assets) {
            store.add(asset, asset.id);
            // Array keys keep metadata outside the existing string asset ID space.
            store.add(asset.id, [PENDING_IMPORT_KEY, asset.id]);
          }
          return true;
        }),
      listPending: () =>
        transact("readonly", async (store) => {
          const range = IDBKeyRange.bound([PENDING_IMPORT_KEY], [PENDING_IMPORT_KEY, []]);
          const keys = await readRequest(store.getAllKeys(range));
          return keys.map((key) => (key as [string, string])[1]);
        }),
      markReferenced: (ids) =>
        transact("readwrite", (store) => {
          for (const id of ids) store.delete([PENDING_IMPORT_KEY, id]);
        }),
    },
  };
}

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
