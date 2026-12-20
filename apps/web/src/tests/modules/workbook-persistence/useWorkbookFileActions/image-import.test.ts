import { createHash } from "node:crypto";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, setCellContent } from "@sheetcraft/core/workbook";
import { createMemoryImageAssetStore } from "../../../../modules/image-assets/imageAssetStore";
import { useWorkbookFileActions } from "../../../../modules/workbook-persistence/useWorkbookFileActions";
import { useWorkbookPersistence } from "../../../../modules/workbook-persistence/useWorkbookPersistence";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { actualPng, pngChunk } from "../../image-assets/image-header-fixtures";
import { setupGroupJsonBrowser } from "../group-json-fixture";
import { asReceipt, createStore } from "../useWorkbookPersistence/fixture";
import { createWorkbookFile, deferred } from "./fixture";

const annotatedPng = (comment: string) =>
  new Uint8Array([
    ...actualPng.slice(0, -12),
    ...pngChunk("tEXt", new TextEncoder().encode(`Comment\0${comment}`)),
    ...actualPng.slice(-12),
  ]);
const newPng = annotatedPng("new image");
const unreferencedPng = annotatedPng("unreferenced image");
const idFor = (bytes: Uint8Array) => `image-${createHash("sha256").update(bytes).digest("hex")}`;

function workbookWithImages(id: string, assetIds: string[]) {
  const workbook = createWorkbook({ id, sheetId: `${id}-sheet` });
  assetIds.forEach((assetId, row) =>
    setCellContent(
      getActiveSheet(workbook),
      { row, column: 0 },
      { kind: "image", image: { assetId, altText: "" } },
    ),
  );
  return workbook;
}

const wrappers: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setupImport() {
  setupGroupJsonBrowser();
  const sharedId = idFor(actualPng);
  const newId = idFor(newPng);
  const unreferencedId = idFor(unreferencedPng);
  const original = workbookWithImages("original", [sharedId]);
  const historical = workbookWithImages("historical", [sharedId]);
  const assetStore = createMemoryImageAssetStore();
  const imports = assetStore.imports!;
  const shared = {
    id: sharedId,
    mimeType: "image/png",
    width: 1,
    height: 1,
    blob: new Blob([new Uint8Array(actualPng)], { type: "image/png" }),
  };
  await assetStore.put(shared);
  const originalRecord = { ...asReceipt(2), snapshot: serializeWorkbook(original) };
  const history = {
    list: async () => [{ id: "previous", ...asReceipt(1), reason: "auto" as const }],
    read: async () => ({ ...asReceipt(1), snapshot: serializeWorkbook(historical) }),
    restore: vi.fn(async () => asReceipt(4)),
  };
  const store = createStore({ history, load: async () => originalRecord });
  const replace = vi.spyOn(store, "replace").mockResolvedValue(asReceipt(3));
  const commitImages = imports.stage;
  const stage = vi.spyOn(imports, "stage");
  const getAsset = vi.spyOn(assetStore, "get");
  let workbook = original;
  const revision = ref(0);
  let persistence!: ReturnType<typeof useWorkbookPersistence>;
  let actions!: ReturnType<typeof useWorkbookFileActions>;
  const wrapper = mount(
    defineComponent({
      setup() {
        const getWorkbook = () => workbook;
        persistence = useWorkbookPersistence({
          store,
          assetStore,
          getWorkbook,
          getRevision: () => revision.value,
          replaceWorkbook(next) {
            workbook = next;
            revision.value += 1;
          },
        });
        actions = useWorkbookFileActions({
          persistence,
          assetStore,
          getWorkbook,
          flushPendingEdits: () => true,
          hasPendingEdits: () => false,
        });
        return () => h("div");
      },
    }),
  );
  wrappers.push(wrapper);
  await persistence.ready;

  const candidate = workbookWithImages("candidate", ["new", "shared", "duplicate-new"]);
  const images = [
    { id: "new", bytes: newPng },
    { id: "shared", bytes: actualPng },
    { id: "duplicate-new", bytes: newPng },
    { id: "unused", bytes: unreferencedPng },
  ].map(({ id, bytes }) => ({
    id,
    mimeType: "image/png",
    width: 1,
    height: 1,
    data: Buffer.from(bytes).toString("base64"),
  }));
  const file = createWorkbookFile(async () =>
    JSON.stringify({
      format: "sheetcraft-workbook",
      version: 1,
      snapshot: serializeWorkbook(candidate),
      images,
    }),
  );

  function unmount() {
    wrapper.unmount();
    wrappers.splice(wrappers.indexOf(wrapper), 1);
  }

  return {
    actions,
    assetStore,
    commitImages,
    file,
    getAsset,
    imports,
    newId,
    persistence,
    replace,
    shared,
    stage,
    unmount,
    unreferencedId,
    workbookId: () => workbook.id,
  };
}

test("prepares and cancels a bundle without touching image storage", async () => {
  const f = await setupImport();
  await f.actions.importJson(f.file);
  expect(f.actions.confirmation.value).toBe("import");
  f.actions.cancel();
  await f.actions.confirm();
  expect(f.getAsset).not.toHaveBeenCalled();
  expect(f.stage).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.workbookId()).toBe("original");
});

test("deduplicates repeated confirmation, repeated imports, and bundled aliases", async () => {
  const f = await setupImport();
  await f.actions.importJson(f.file);
  await Promise.all([f.actions.confirm(), f.actions.confirm()]);
  expect(f.replace).toHaveBeenCalledOnce();
  expect(f.workbookId()).toBe("candidate");
  expect(f.stage).toHaveBeenCalledWith([expect.objectContaining({ id: f.newId })]);
  expect(await f.imports.listPending()).toEqual([]);
  expect(await f.assetStore.get(f.unreferencedId)).toBeUndefined();
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.replace).toHaveBeenCalledTimes(2);
  expect(f.stage).toHaveBeenCalledOnce();
  expect(await f.assetStore.get(f.shared.id)).toBe(f.shared);
});

test("does not reuse an unreadable local record even when its bytes match the import", async () => {
  const f = await setupImport();
  const damaged = { ...f.shared, width: 0 };
  await f.assetStore.put(damaged);
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.actions.feedback.value).toEqual({ key: "persistence.importNotSaved", error: true });
  expect(f.stage).not.toHaveBeenCalled();
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.workbookId()).toBe("original");
  expect(await f.assetStore.get(f.shared.id)).toBe(damaged);
  expect(await f.assetStore.get(f.newId)).toBeUndefined();
});

test("leaves the full batch untouched when an existing ID contains different valid bytes", async () => {
  const f = await setupImport();
  const conflicting = { ...f.shared, blob: new Blob([newPng], { type: "image/png" }) };
  await f.assetStore.put(conflicting);
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.actions.feedback.value).toEqual({ key: "persistence.importNotSaved", error: true });
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.workbookId()).toBe("original");
  expect(f.stage).not.toHaveBeenCalled();
  expect(await f.assetStore.get(f.shared.id)).toBe(conflicting);
  expect(await f.assetStore.get(f.newId)).toBeUndefined();
  expect(await f.imports.listPending()).toEqual([]);
});

test("image storage quota failure keeps the active document and history", async () => {
  const f = await setupImport();
  f.stage.mockRejectedValueOnce(new DOMException("Image quota", "QuotaExceededError"));
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.actions.feedback.value).toEqual({ key: "persistence.importNotSaved", error: true });
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.workbookId()).toBe("original");
  expect(await f.imports.listPending()).toEqual([]);
  expect(await f.assetStore.get(f.newId)).toBeUndefined();
  expect(await f.persistence.history!.restore("previous")).toBe("restored");
  expect(f.workbookId()).toBe("historical");
});

test("workbook failure after the image commit preserves shared bytes and journals the new image", async () => {
  const f = await setupImport();
  f.replace.mockRejectedValueOnce(new WorkbookStoreError("quota"));
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.actions.feedback.value).toEqual({ key: "persistence.importNotSaved", error: true });
  expect(f.workbookId()).toBe("original");
  expect(await f.assetStore.get(f.shared.id)).toBe(f.shared);
  expect(await f.assetStore.get(f.newId)).toBeDefined();
  expect(await f.imports.listPending()).toEqual([f.newId]);
  expect(await f.persistence.history!.restore("previous")).toBe("restored");
  await f.actions.importJson(f.file);
  await f.actions.confirm();
  expect(f.workbookId()).toBe("candidate");
  expect(f.stage).toHaveBeenCalledOnce();
  expect(await f.imports.listPending()).toEqual([]);
});

test("unmount after image storage commits leaves a journaled asset and preserves the workbook", async () => {
  const f = await setupImport();
  const receipt = deferred<void>();
  f.stage.mockImplementationOnce(async (assets) => {
    const result = await f.commitImages(assets);
    await receipt.promise;
    return result;
  });
  await f.actions.importJson(f.file);
  const confirming = f.actions.confirm();
  await vi.waitFor(async () => expect(await f.imports.listPending()).toEqual([f.newId]));
  f.unmount();
  receipt.resolve();
  await confirming;
  expect(f.replace).not.toHaveBeenCalled();
  expect(f.workbookId()).toBe("original");
  expect(await f.imports.listPending()).toEqual([f.newId]);
});
