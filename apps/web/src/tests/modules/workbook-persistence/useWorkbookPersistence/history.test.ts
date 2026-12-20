import { createHash, webcrypto } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { getActiveSheet } from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createMemoryImageAssetStore } from "../../../../modules/image-assets/imageAssetStore";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { installDatabase } from "../indexedDbWorkbookStore/fixture";
import {
  WorkbookStoreError,
  type WorkbookHistoryStore,
} from "../../../../modules/workbook-persistence/workbookStore";
import { actualGif, actualPng } from "../../image-assets/image-header-fixtures";
import { framedPicture } from "../../sheet-images/framed-picture-fixture";
import {
  asReceipt,
  createPersistedWorkbook,
  createStore,
  createWorkbookWithValue,
  deferred,
  mountPersistence,
  savedCellValue,
} from "./fixture";

function historyStore() {
  const history = {
    list: vi.fn<WorkbookHistoryStore["list"]>(async () => [
      { id: "previous", revision: 3, savedAt: 30, reason: "auto" },
    ]),
    read: vi.fn<WorkbookHistoryStore["read"]>(async () =>
      createPersistedWorkbook("previous", 3, 30),
    ),
    restore: vi.fn<WorkbookHistoryStore["restore"]>(async () => asReceipt(9, 90)),
  };
  const load = vi.fn(async () => createPersistedWorkbook("current", 7, 70));
  const save = vi.fn(async (_snapshot: unknown, revision: number | undefined) =>
    asReceipt((revision ?? 0) + 1),
  );
  const replace = vi.fn(async () => asReceipt(9, 90));
  const store = createStore({ history, load, save, replace });
  return { history, load, save, replace, store };
}

describe("local version recovery", () => {
  test("a pending edit survives import, recovery and reopening the same database", async () => {
    installDatabase();
    const f = mountPersistence({ store: createIndexedDbWorkbookStore() });
    try {
      await f.persistence.ready;
      f.edit("first");
      expect(await f.persistence.saveNow()).toBe(true);
      f.edit("last edit before import");
      await f.persistence.replaceDocument(createWorkbookWithValue("imported"));
      const history = f.persistence.history!;
      const [beforeImport] = await history.list();
      expect(beforeImport).toMatchObject({ reason: "replace", revision: 2 });
      expect(await history.restore(beforeImport!.id)).toBe("restored");
      expect(f.value()).toBe("last edit before import");
      const reopened = mountPersistence({ store: createIndexedDbWorkbookStore() });
      try {
        await reopened.persistence.ready;
        expect(reopened.value()).toBe("last edit before import");
        const [beforeRestore] = await reopened.persistence.history!.list();
        expect(beforeRestore).toMatchObject({ reason: "restore", revision: 3 });
        expect(await reopened.persistence.history!.restore(beforeRestore!.id)).toBe("restored");
        expect(reopened.value()).toBe("imported");
        expect(await history.restore(beforeImport!.id)).toBe("conflict");
        expect(f.value()).toBe("last edit before import");
      } finally {
        reopened.wrapper.unmount();
      }
    } finally {
      f.wrapper.unmount();
      vi.unstubAllGlobals();
    }
  });

  test("commits the pending draft first and uses the new revision only after restore commits", async () => {
    const { store, history, save } = historyStore();
    const write = deferred<ReturnType<typeof asReceipt>>();
    history.restore.mockReturnValueOnce(write.promise);
    const f = mountPersistence({ store });
    await f.persistence.ready;
    expect(await f.persistence.history!.list()).toEqual([expect.objectContaining({ revision: 3 })]);
    f.edit("draft");
    const restore = f.persistence.history!.restore("previous");
    await vi.waitFor(() => expect(history.restore).toHaveBeenCalledWith("previous", 8));
    expect(savedCellValue(save, 0)).toBe("draft");
    expect(f.value()).toBe("draft");
    expect(f.persistence.loading.value).toBe(true);
    write.resolve(asReceipt(9, 90));
    expect(await restore).toBe("restored");
    expect(f.value()).toBe("previous");
    expect(f.persistence.savedAt.value).toBe(90);
    expect(f.persistence.dirty.value).toBe(false);
    f.edit("after");
    expect(await f.persistence.saveNow()).toBe(true);
    expect(save.mock.calls[1]?.[1]).toBe(9);
    f.wrapper.unmount();
  });

  test("requests a revision-checked restore even when this build cannot read the snapshot", async () => {
    const { store, history, load } = historyStore();
    load.mockResolvedValueOnce({
      ...createPersistedWorkbook("broken", 7),
      snapshot: { version: -1 },
    });
    const f = mountPersistence({ store });
    await f.persistence.ready;
    expect(f.persistence.error.value).toBe("invalid-snapshot");
    expect(await f.persistence.history!.restore("previous")).toBe("restored");
    expect(history.restore).toHaveBeenCalledWith("previous", 7);
    expect(f.persistence.error.value).toBeUndefined();
    expect(f.value()).toBe("previous");
    f.wrapper.unmount();
  });

  test("a failed reload discards the previous revision token for a malformed record", async () => {
    const { store, history, load } = historyStore();
    const f = mountPersistence({ store });
    await f.persistence.ready;
    load.mockRejectedValueOnce(new WorkbookStoreError("invalid-record"));
    expect(await f.persistence.reload()).toBe(false);
    expect(f.value()).toBe("current");
    expect(await f.persistence.history!.restore("previous")).toBe("restored");
    expect(history.restore).toHaveBeenCalledWith("previous", undefined);
    f.wrapper.unmount();
  });

  test("missing versions, malformed snapshots and missing images leave the current document usable", async () => {
    const { store, history } = historyStore();
    const picture = createWorkbookWithValue("picture");
    getActiveSheet(picture).floatingImages = [framedPicture()];
    history.read
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ revision: 3, savedAt: 30, snapshot: {} })
      .mockResolvedValueOnce({ revision: 3, savedAt: 30, snapshot: serializeWorkbook(picture) });
    const f = mountPersistence({ store });
    await f.persistence.ready;
    for (const result of ["failed", "failed", "missing-image"]) {
      expect(await f.persistence.history!.restore("previous")).toBe(result);
      expect(f.value()).toBe("current");
    }
    expect(history.restore).not.toHaveBeenCalled();
    expect(f.persistence.error.value).toBeUndefined();
    f.edit("after");
    expect(await f.persistence.saveNow()).toBe(true);
    f.wrapper.unmount();
  });

  test("verifies stored picture records and bytes before saving a draft or replacing it", async () => {
    const { store, history, save } = historyStore();
    const picture = createWorkbookWithValue("previous");
    const image = {
      ...framedPicture(),
      assetId: `image-${createHash("sha256").update(actualPng).digest("hex")}`,
    };
    getActiveSheet(picture).floatingImages = [image];
    history.read.mockResolvedValue({
      revision: 3,
      savedAt: 30,
      snapshot: serializeWorkbook(picture),
    });
    const assetStore = createMemoryImageAssetStore();
    const asset = {
      id: image.assetId,
      width: 8,
      height: 4,
      mimeType: "image/png",
      blob: new Blob([actualPng], { type: "image/png" }),
    };
    await assetStore.put(asset);
    const get = vi.spyOn(assetStore, "get");
    const f = mountPersistence({ store, assetStore, debounceMs: 60_000 });
    vi.stubGlobal("crypto", webcrypto);
    try {
      await f.persistence.ready;
      f.edit("keep this edit");
      for (const damaged of [
        { ...asset, id: "other" },
        { ...asset, width: 0 },
        { ...asset, width: 8192, height: 8192 },
        { ...asset, blob: new Blob(["broken"], { type: "image/png" }) },
        { ...asset, blob: new Blob([actualGif], { type: "image/gif" }) },
      ]) {
        get.mockResolvedValueOnce(damaged);
        expect(await f.persistence.history!.restore("previous")).toBe("missing-image");
        expect(history.restore).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        expect(f.persistence.dirty.value).toBe(true);
        expect(f.value()).toBe("keep this edit");
      }
      expect(await f.persistence.history!.restore("previous")).toBe("restored");
      expect(savedCellValue(save, 0)).toBe("keep this edit");
      expect(f.value()).toBe("previous");
    } finally {
      f.wrapper.unmount();
      vi.unstubAllGlobals();
    }
  });

  test("preserves local edits made during validation and honors conflicts from another tab", async () => {
    const { store, history } = historyStore();
    const read = deferred<ReturnType<typeof createPersistedWorkbook>>();
    history.read.mockReturnValueOnce(read.promise);
    const f = mountPersistence({ store });
    await f.persistence.ready;
    const restoring = f.persistence.history!.restore("previous");
    await vi.waitFor(() => expect(history.read).toHaveBeenCalledOnce());
    f.edit("new edit");
    read.resolve(createPersistedWorkbook("previous", 3));
    expect(await restoring).toBe("conflict");
    expect(history.restore).not.toHaveBeenCalled();
    history.restore.mockRejectedValueOnce(new WorkbookStoreError("conflict"));
    expect(await f.persistence.history!.restore("previous")).toBe("conflict");
    expect(f.value()).toBe("new edit");
    expect(f.persistence.error.value).toBe("conflict");
    expect(await f.persistence.saveNow()).toBe(false);
    f.wrapper.unmount();
  });

  test("failed draft saves block both restore and import until a successful retry", async () => {
    const { store, history, save, replace } = historyStore();
    save.mockRejectedValueOnce(new WorkbookStoreError("quota"));
    const f = mountPersistence({ store });
    await f.persistence.ready;
    f.edit("keep me");
    expect(await f.persistence.history!.restore("previous")).toBe("unsaved");
    expect(history.restore).not.toHaveBeenCalled();
    const candidate = createWorkbookWithValue("imported");
    await expect(f.persistence.replaceDocument(candidate)).rejects.toThrow();
    expect(replace).not.toHaveBeenCalled();
    expect(f.persistence.dirty.value).toBe(true);
    expect(f.value()).toBe("keep me");
    expect(await f.persistence.saveNow()).toBe(true);
    f.edit("newest");
    replace.mockRejectedValueOnce(new WorkbookStoreError("quota"));
    await expect(f.persistence.replaceDocument(candidate)).rejects.toMatchObject({ code: "quota" });
    expect(savedCellValue(save, 2)).toBe("newest");
    expect(f.value()).toBe("newest");
    await f.persistence.replaceDocument(candidate);
    expect(f.value()).toBe("imported");
    f.wrapper.unmount();
  });
});
