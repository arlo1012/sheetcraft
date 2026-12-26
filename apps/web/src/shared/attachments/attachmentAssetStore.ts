import { inject, provide, type InjectionKey } from "vue";
import {
  MAX_ATTACHMENT_BYTES,
  normalizeSheetAttachment,
  type SheetAttachment,
  type SheetStoredAttachment,
} from "@sheetcraft/core/sheet-attachments";
import { createIndexedDbConnection } from "../storage/indexedDbConnection";

export type AttachmentAssetErrorCode =
  | "invalid"
  | "too-large"
  | "missing"
  | "corrupted"
  | "storage-unavailable";

export class AttachmentAssetError extends Error {
  readonly code: AttachmentAssetErrorCode;
  constructor(code: AttachmentAssetErrorCode, options?: ErrorOptions) {
    super(`Attachment asset: ${code}`, options);
    this.name = "AttachmentAssetError";
    this.code = code;
  }
}

export type AttachmentAsset = {
  id: string;
  mimeType: string;
  size: number;
  contentSha256?: string;
  blob: Blob;
};

export type AttachmentAssetStore = {
  get(id: string): Promise<AttachmentAsset | undefined>;
  put(asset: AttachmentAsset): Promise<void>;
  /** Atomically persist a complete import batch, or leave the store unchanged. */
  putAll?(assets: readonly AttachmentAsset[]): Promise<void>;
  imports?: {
    /** Atomically insert new assets with pending markers. A concurrent insertion leaves the batch unchanged. */
    stage(assets: readonly AttachmentAsset[]): Promise<boolean>;
    listPending(): Promise<string[]>;
    markReferenced(ids: readonly string[]): Promise<void>;
  };
};

const DATABASE_NAME = "sheetcraft-attachment-assets";
const STORE_NAME = "assets";
const PENDING_IMPORT_KEY = "pending-import";
export const CONTENT_ATTACHMENT_ID = /^attachment-[\da-f]{64}$/;

const ATTACHMENT_ASSET_STORE_KEY: InjectionKey<AttachmentAssetStore> = Symbol(
  "sheetcraft-attachment-asset-store",
);

export function provideAttachmentAssetStore(store: AttachmentAssetStore): void {
  provide(ATTACHMENT_ASSET_STORE_KEY, store);
}

export function useAttachmentAssetStore(): AttachmentAssetStore | undefined {
  return inject(ATTACHMENT_ASSET_STORE_KEY, undefined);
}

function randomId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  if (!bytes.some((byte) => byte !== 0)) {
    for (let index = 0; index < bytes.length; index += 1)
      bytes[index] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getAttachmentSha256(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sanitizeFilename(filename: string): string {
  const sanitized = Array.from(filename.replaceAll(/[\\/]/g, "_"), (char) =>
    char.charCodeAt(0) < 32 ? "_" : char,
  )
    .join("")
    .trim()
    .slice(0, 255);
  return sanitized || "attachment.bin";
}

function sanitizeMimeType(mimeType: string | undefined): string {
  return mimeType && mimeType.length <= 255 && /^[\w.+-]+\/[\w.+-]+$/.test(mimeType)
    ? mimeType
    : "application/octet-stream";
}

export function createMemoryAttachmentAssetStore(): AttachmentAssetStore {
  const assets = new Map<string, AttachmentAsset>();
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
    request.onerror = () => fail(request.error ?? new Error("Could not open attachment storage."));
    request.onblocked = () => fail(new Error("Attachment storage is blocked."));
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

function readRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function createIndexedDbAttachmentAssetStore(): AttachmentAssetStore {
  const getDatabase = createIndexedDbConnection(openDatabase);

  async function transact<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => T | Promise<T>,
  ): Promise<T> {
    const db = await getDatabase();
    const transaction = db.transaction(STORE_NAME, mode);
    const committed = new Promise<void>((resolve, reject) => {
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Could not access attachment storage."));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Could not access attachment storage."));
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

  const putAll = (assets: readonly AttachmentAsset[]): Promise<void> =>
    transact("readwrite", (store) => {
      for (const asset of assets) store.put(asset, asset.id);
    });

  return {
    async get(id) {
      const db = await getDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).get(id);
        let result: AttachmentAsset | undefined;
        transaction.onerror = () =>
          reject(transaction.error ?? new Error("Could not read attachment asset."));
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Could not read attachment asset."));
        transaction.oncomplete = () => resolve(result);
        request.onerror = () =>
          reject(request.error ?? new Error("Could not read attachment asset."));
        request.onsuccess = () => {
          result = request.result as AttachmentAsset | undefined;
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
            store.put(asset.id, [PENDING_IMPORT_KEY, asset.id]);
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

export async function prepareStoredAttachmentAsset(
  file: Blob,
  options: { filename: string; mimeType?: string; display: SheetAttachment["display"] },
  signal?: AbortSignal,
): Promise<{
  asset: AttachmentAsset;
  attachment: SheetStoredAttachment;
  bytes: Uint8Array<ArrayBuffer>;
}> {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new AttachmentAssetError("invalid");
  if (file.size > MAX_ATTACHMENT_BYTES) throw new AttachmentAssetError("too-large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  if (bytes.length !== file.size) throw new AttachmentAssetError("invalid");
  const filename = sanitizeFilename(options.filename);
  const mimeType = sanitizeMimeType(options.mimeType ?? file.type);
  const contentSha256 = await getAttachmentSha256(bytes);
  signal?.throwIfAborted();
  const id = contentSha256
    ? `attachment-${contentSha256}`
    : `attachment-unhashed-${globalThis.crypto?.randomUUID?.() ?? randomId()}`;
  const blob = file.type === mimeType ? file : new Blob([bytes], { type: mimeType });
  const asset: AttachmentAsset = {
    id,
    mimeType,
    size: bytes.length,
    ...(contentSha256 !== undefined ? { contentSha256 } : {}),
    blob,
  };
  const attachment = normalizeSheetAttachment({
    filename,
    mimeType,
    size: bytes.length,
    assetId: id,
    ...(contentSha256 !== undefined ? { contentSha256 } : {}),
    display: options.display,
  }) as SheetStoredAttachment;
  return { asset, attachment, bytes };
}

function expectedHashForAttachment(id: string, contentSha256?: string): string | undefined {
  return (
    contentSha256 ?? (CONTENT_ATTACHMENT_ID.test(id) ? id.slice("attachment-".length) : undefined)
  );
}

async function verifyAssetIntegrity(
  id: string,
  expectedSize: number,
  expectedSha256: string | undefined,
  asset: AttachmentAsset,
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    !asset ||
    asset.id !== id ||
    !(asset.blob instanceof Blob) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size !== expectedSize ||
    asset.size > MAX_ATTACHMENT_BYTES
  ) {
    throw new AttachmentAssetError("corrupted");
  }
  const bytes = new Uint8Array(await asset.blob.arrayBuffer());
  if (bytes.length !== expectedSize) throw new AttachmentAssetError("corrupted");
  const targetHash = expectedHashForAttachment(id, expectedSha256 ?? asset.contentSha256);
  if (targetHash !== undefined) {
    const actualHash = await getAttachmentSha256(bytes);
    if (actualHash !== undefined && actualHash !== targetHash) {
      throw new AttachmentAssetError("corrupted");
    }
  }
  return bytes;
}

export async function readStoredAttachmentBytes(
  attachment: SheetStoredAttachment,
  store: AttachmentAssetStore,
  options?: { verifyHash?: boolean },
): Promise<Uint8Array<ArrayBuffer>> {
  let asset: AttachmentAsset | undefined;
  try {
    asset = await store.get(attachment.assetId);
  } catch (cause) {
    throw new AttachmentAssetError("storage-unavailable", { cause });
  }
  if (!asset) throw new AttachmentAssetError("missing");
  if (options?.verifyHash === false) {
    if (
      asset.id !== attachment.assetId ||
      !(asset.blob instanceof Blob) ||
      asset.size !== attachment.size
    )
      throw new AttachmentAssetError("corrupted");
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    if (bytes.length !== attachment.size) throw new AttachmentAssetError("corrupted");
    return bytes;
  }
  return verifyAssetIntegrity(attachment.assetId, attachment.size, attachment.contentSha256, asset);
}

async function sameBytes(left: Blob, right: Blob): Promise<boolean> {
  if (left.size !== right.size) return false;
  const first = new Uint8Array(await left.arrayBuffer());
  const second = new Uint8Array(await right.arrayBuffer());
  return first.every((byte, index) => byte === second[index]);
}

export async function stageAttachmentAssetImport(
  assets: readonly AttachmentAsset[],
  store?: AttachmentAssetStore,
  signal?: AbortSignal,
): Promise<void> {
  try {
    signal?.throwIfAborted();
    if (!assets.length) return;
    if (!store) throw new AttachmentAssetError("storage-unavailable");
    let committed = false;
    while (!committed) {
      const unique = new Map<string, AttachmentAsset>();
      const pending: AttachmentAsset[] = [];
      for (const asset of assets) {
        const existing = unique.get(asset.id) ?? (await store.get(asset.id));
        signal?.throwIfAborted();
        if (existing !== undefined) {
          await verifyAssetIntegrity(asset.id, asset.size, asset.contentSha256, existing);
          if (!(await sameBytes(existing.blob, asset.blob)))
            throw new AttachmentAssetError("corrupted");
        } else {
          pending.push(asset);
        }
        unique.set(asset.id, existing ?? asset);
      }
      signal?.throwIfAborted();
      if (!pending.length) return;
      if (store.imports) {
        committed = await store.imports.stage(pending);
      } else if (store.putAll) {
        await store.putAll(pending);
        committed = true;
      } else {
        for (const asset of pending) {
          await store.put(asset);
          signal?.throwIfAborted();
        }
        committed = true;
      }
      signal?.throwIfAborted();
    }
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof AttachmentAssetError) throw cause;
    throw new AttachmentAssetError("storage-unavailable", { cause });
  }
}

export async function markImportedAttachmentsReferenced(
  assets: readonly AttachmentAsset[],
  store?: AttachmentAssetStore,
): Promise<void> {
  if (!assets.length || !store?.imports) return;
  try {
    await store.imports.markReferenced([...new Set(assets.map(({ id }) => id))]);
  } catch {
    // The workbook already committed. Keep the markers for later inspection.
  }
}
