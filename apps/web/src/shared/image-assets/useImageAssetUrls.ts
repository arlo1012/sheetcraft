import { onBeforeUnmount, readonly, ref, toRaw, watch } from "vue";
import type { Workbook } from "@sheetcraft/core/workbook";
import { collectPictureGroupAssetIds, isPictureGroup } from "@sheetcraft/core/picture-group";
import { getDetailedPictureStyleAssetIds } from "@sheetcraft/core/picture-detailed-style";
import { getShapeStyleAssetIds } from "@sheetcraft/core/shape-style";
import { getShapeTextAssetIds } from "@sheetcraft/core/shape-text";
import { collectShapeGroupAssetIds, isShapeGroupDrawing } from "@sheetcraft/core/shape-group";
import { readStoredImageSource } from "./readEncodedImageSource";
import type { ImageAsset, ImageAssetStore } from "./imageAssetStore";

export function collectWorkbookImageAssetIds(workbook: Workbook): Set<string> {
  const ids = new Set<string>();
  for (const preset of workbook.watermarkPresets ?? []) {
    if (preset.watermark.image) ids.add(preset.watermark.image.assetId);
  }
  for (const sheet of workbook.sheets.values()) {
    if (sheet.pageDecoration?.backgroundAssetId) ids.add(sheet.pageDecoration.backgroundAssetId);
    if (sheet.pageDecoration?.watermark?.image)
      ids.add(sheet.pageDecoration.watermark.image.assetId);
    for (const drawing of sheet.drawings ?? []) {
      if (isShapeGroupDrawing(drawing))
        for (const id of collectShapeGroupAssetIds(drawing)) ids.add(id);
      if (drawing.kind === "shape" || drawing.kind === "textBox")
        for (const id of getShapeStyleAssetIds(drawing.shapeStyle)) ids.add(id);
      if (drawing.kind === "shape" || drawing.kind === "textBox")
        for (const id of getShapeTextAssetIds(drawing.shapeText, drawing.text)) ids.add(id);
    }
    for (const cell of sheet.cells.values()) {
      const content = cell.content;
      if (content?.kind === "image") {
        ids.add(content.image.assetId);
        for (const id of getDetailedPictureStyleAssetIds(
          content.image.transform?.appearance?.detailedStyle,
        ))
          ids.add(id);
      }
    }
    for (const image of sheet.floatingImages) {
      if (isPictureGroup(image)) {
        for (const id of collectPictureGroupAssetIds(image)) ids.add(id);
      } else {
        ids.add(image.assetId);
        for (const id of getDetailedPictureStyleAssetIds(
          image.transform?.appearance?.detailedStyle,
        ))
          ids.add(id);
      }
    }
  }
  return ids;
}

/** With a revision, the owner must advance it whenever image references may change. */
export function useImageAssetUrls(
  getWorkbook: () => Workbook,
  store: ImageAssetStore,
  getAssetRevision?: () => number,
) {
  const urls = ref(new Map<string, string>());
  const sizes = ref(new Map<string, Readonly<{ width: number; height: number }>>());
  const loading = ref(new Set<string>());
  const missing = ref(new Set<string>());
  let generation = 0;
  const reading = new Map<string, Promise<ImageAsset | undefined>>();
  function read(id: string): Promise<ImageAsset | undefined> {
    const existing = reading.get(id);
    if (existing) return existing;
    const pending = (async () => {
      const asset = await store.get(id);
      if (!asset) return;
      const source = await readStoredImageSource(id, asset);
      return {
        ...asset,
        width: source.header.width,
        height: source.header.height,
        blob: source.blob,
      };
    })().finally(() => {
      if (reading.get(id) === pending) reading.delete(id);
    });
    reading.set(id, pending);
    return pending;
  }

  async function refreshIds(ids: ReadonlySet<string>): Promise<void> {
    const current = ++generation;
    const retained = new Map<string, string>();
    const retainedSizes = new Map<string, Readonly<{ width: number; height: number }>>();
    for (const [id, url] of urls.value) {
      if (ids.has(id)) {
        retained.set(id, url);
        const size = sizes.value.get(id);
        if (size) retainedSizes.set(id, size);
      } else URL.revokeObjectURL(url);
    }
    const pendingIds = [...ids].filter((id) => !retained.has(id));
    // A second refresh can switch back before these reads finish. Never let it
    // reuse a revoked URL or observe the next batch before its sizes are ready.
    if (retained.size !== urls.value.size) {
      urls.value = new Map(retained);
      sizes.value = new Map(retainedSizes);
    }
    loading.value = new Set(pendingIds);
    missing.value = new Set();
    if (!pendingIds.length) return;
    const createdUrls = new Set<string>();
    let index = 0;
    const load = async () => {
      while (index < pendingIds.length && current === generation) {
        const id = pendingIds[index++]!;
        try {
          const asset = await read(id);
          if (current !== generation) return;
          if (asset) {
            const url = URL.createObjectURL(asset.blob);
            createdUrls.add(url);
            if (current !== generation) {
              URL.revokeObjectURL(url);
              createdUrls.delete(url);
              return;
            }
            retained.set(id, url);
            retainedSizes.set(id, Object.freeze({ width: asset.width, height: asset.height }));
          } else {
            missing.value = new Set([...missing.value, id]);
          }
        } catch {
          if (current === generation) missing.value = new Set([...missing.value, id]);
        }
      }
    };
    // Header byte reads are bounded, and repeated refreshes reuse the same read.
    await Promise.all([load(), load()]);
    if (current === generation) {
      urls.value = retained;
      sizes.value = retainedSizes;
      loading.value = new Set();
    } else {
      for (const url of createdUrls) URL.revokeObjectURL(url);
    }
  }

  function refresh() {
    return refreshIds(collectWorkbookImageAssetIds(toRaw(getWorkbook())));
  }

  if (getAssetRevision) watch([getWorkbook, getAssetRevision], refresh, { immediate: true });
  else watch(() => collectWorkbookImageAssetIds(getWorkbook()), refreshIds, { immediate: true });
  onBeforeUnmount(() => {
    generation += 1;
    for (const url of urls.value.values()) URL.revokeObjectURL(url);
  });
  return {
    urls: readonly(urls),
    /** Validated encoded-header metadata, published under the same URL generation. */
    sizes: readonly(sizes),
    loading: readonly(loading),
    missing: readonly(missing),
    refresh,
  };
}
