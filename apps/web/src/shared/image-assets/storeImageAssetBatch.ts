import type { ImageAsset, ImageAssetStore } from "./imageAssetStore";
import { assertStoredImageAsset, ImageAssetError } from "./imageAssetValidation";

export class ImageAssetBatchError extends Error {
  constructor(
    readonly code: "invalid" | "storage",
    options?: ErrorOptions,
  ) {
    super(`Image asset batch: ${code}`, options);
    this.name = "ImageAssetBatchError";
  }
}

async function sameBytes(left: Blob, right: Blob): Promise<boolean> {
  if (left.size !== right.size) return false;
  const first = new Uint8Array(await left.arrayBuffer());
  const second = new Uint8Array(await right.arrayBuffer());
  return first.every((byte, index) => byte === second[index]);
}

async function commitImageAssetBatch(
  assets: readonly ImageAsset[],
  store: ImageAssetStore | undefined,
  write: (store: ImageAssetStore, assets: readonly ImageAsset[]) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<void> {
  try {
    signal?.throwIfAborted();
    if (!assets.length) return;
    if (!store) throw new ImageAssetBatchError("storage");
    // A concurrent importer can insert an asset between the read and write. Recheck its
    // bytes before retrying the remaining insertions. Each retry finds at least one new ID.
    let committed = false;
    while (!committed) {
      const unique = new Map<string, ImageAsset>();
      const pending: ImageAsset[] = [];
      for (const asset of assets) {
        const existing = unique.get(asset.id) ?? (await store.get(asset.id));
        signal?.throwIfAborted();
        if (existing !== undefined) {
          assertStoredImageAsset(asset.id, existing);
          if (!(await sameBytes(existing.blob, asset.blob)))
            throw new ImageAssetBatchError("invalid");
        } else pending.push(asset);
        unique.set(asset.id, existing ?? asset);
      }
      signal?.throwIfAborted();
      if (!pending.length) return;
      committed = await write(store, pending);
      signal?.throwIfAborted();
    }
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof ImageAssetBatchError) throw cause;
    if (cause instanceof ImageAssetError) throw new ImageAssetBatchError("invalid", { cause });
    throw new ImageAssetBatchError("storage", { cause });
  }
}

/** Validate the complete batch before writes; commit only new, deduplicated assets atomically. */
export async function storeImageAssetBatch(
  assets: readonly ImageAsset[],
  store?: ImageAssetStore,
  signal?: AbortSignal,
): Promise<void> {
  await commitImageAssetBatch(
    assets,
    store,
    async (target, pending) => {
      if (target.putAll) await target.putAll(pending);
      else if (pending.length === 1) await target.put(pending[0]!);
      else throw new ImageAssetBatchError("storage");
      return true;
    },
    signal,
  );
}

/** Persist bytes with pending markers before a workbook commits in its separate store. */
export async function stageImageAssetImport(
  assets: readonly ImageAsset[],
  store?: ImageAssetStore,
  signal?: AbortSignal,
): Promise<void> {
  await commitImageAssetBatch(
    assets,
    store,
    (target, pending) => {
      if (!target.imports) throw new ImageAssetBatchError("storage");
      return target.imports.stage(pending);
    },
    signal,
  );
}

/** A saved workbook owns these assets, including any staged by an earlier failed attempt. */
export async function markImportedImagesReferenced(
  assets: readonly ImageAsset[],
  store?: ImageAssetStore,
): Promise<void> {
  if (!assets.length || !store?.imports) return;
  try {
    await store.imports.markReferenced([...new Set(assets.map(({ id }) => id))]);
  } catch {
    // The workbook already committed. Keep the markers for later inspection.
  }
}
