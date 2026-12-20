import { webcrypto } from "node:crypto";
import { effectScope, ref } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createWorkbook,
  getActiveSheet,
  getCellContent,
  setCellContent,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import {
  createMemoryImageAssetStore,
  type ImageAssetStore,
} from "../../../../modules/image-assets/imageAssetStore";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { useWorkbookXlsxActions } from "../../../../modules/workbook-xlsx/useWorkbookXlsxActions";
import type { XlsxWorkerImportedImage } from "../../../../modules/workbook-xlsx/xlsxWorkerProtocol";
import type { XlsxWorkerPort } from "../../../../modules/workbook-xlsx/workbookXlsxWorker";
import { actualPng, actualGif } from "../../image-assets/image-header-fixtures";
import { framedPicture } from "../../sheet-images/framed-picture-fixture";

const mounted: Array<{ stop(): void }> = [];
afterEach(() => {
  for (const scope of mounted.splice(0)) scope.stop();
  vi.unstubAllGlobals();
});

function image(assetId = "temporary-image", bytes = actualPng): XlsxWorkerImportedImage {
  return { assetId, bytes: new Uint8Array(bytes).buffer, extension: "png" };
}

function fixture(images: readonly XlsxWorkerImportedImage[] = [image()], store?: ImageAssetStore) {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:decoded"), revokeObjectURL: vi.fn() });
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 2;
      naturalHeight = 1;
      onload?: () => void;
      onerror?: () => void;
      set src(value: string) {
        if (value) queueMicrotask(() => this.onload?.());
      }
    },
  );
  const incoming = createWorkbook({ id: "incoming", sheetId: "images" });
  const sheet = getActiveSheet(incoming);
  const floating = framedPicture();
  floating.assetId = "temporary-image";
  floating.frame.angleDeg = 0;
  sheet.floatingImages = [floating];
  sheet.pageDecoration = { backgroundAssetId: "temporary-image" };
  let workbook = createWorkbook({ id: "original", sheetId: "original-sheet" });
  const original = workbook;
  let revision = 1;
  const commit = vi.fn(async (next: Workbook) => {
    workbook = next;
    revision++;
  });
  const loading = ref(false);
  async function replaceDocument(next: Workbook, options?: { prepare?: () => Promise<void> }) {
    loading.value = true;
    try {
      await options?.prepare?.();
      await commit(next);
    } finally {
      loading.value = false;
    }
  }
  const assetStore = store ?? createMemoryImageAssetStore();
  const put = vi.spyOn(assetStore, "put");
  const stageImages = assetStore.imports?.stage;
  const stage = assetStore.imports && vi.spyOn(assetStore.imports, "stage");
  const scope = effectScope();
  mounted.push(scope);
  const port: XlsxWorkerPort = {
    onerror: null,
    onmessage: null,
    onmessageerror: null,
    terminate: vi.fn(),
    postMessage(request) {
      queueMicrotask(() =>
        port.onmessage?.({
          data: {
            id: request.id,
            ok: true,
            type: "decode",
            snapshot: serializeWorkbook(incoming),
            images,
            report: { issues: [] },
          },
        } as MessageEvent),
      );
    },
  };
  const actions = scope.run(() =>
    useWorkbookXlsxActions({
      persistence: { loading, replaceDocument } as never,
      getWorkbook: () => workbook,
      getRevision: () => revision,
      flushPendingEdits: () => true,
      hasPendingEdits: () => false,
      workerFactory: () => port,
      assetStore,
    }),
  )!;
  const start = () =>
    actions.importXlsx({ size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  return {
    actions,
    original,
    incoming,
    getWorkbook: () => workbook,
    start,
    commit,
    stageImages,
    assetStore,
    put,
    stage,
    changeRevision: () => {
      revision++;
    },
  };
}

describe("XLSX imported picture resources", () => {
  test("decodes and remaps floating/background pictures, then stores before replacement only after confirmation", async () => {
    const f = fixture();
    await f.start();
    expect(f.actions.confirmation.value).toBe("import");
    expect(f.getWorkbook()).toBe(f.original);
    expect(f.put).not.toHaveBeenCalled();
    expect(f.stage).not.toHaveBeenCalled();
    const imports = f.assetStore.imports!;
    let atCommit: string[] = [];
    f.commit.mockImplementationOnce(async () => {
      atCommit = await imports.listPending();
    });
    await f.actions.confirm();
    expect(f.stage).toHaveBeenCalledOnce();
    const next = f.commit.mock.calls[0]![0];
    const sheet = getActiveSheet(next);
    const floating = sheet.floatingImages[0]!;
    expect(floating).toMatchObject({
      assetId: expect.stringMatching(/^image-[a-f0-9]{64}$/),
      frame: { anchor: { mode: "fixed" } },
    });
    expect(sheet.pageDecoration?.backgroundAssetId).toBe(
      "assetId" in floating ? floating.assetId : undefined,
    );
    expect(f.stage?.mock.calls[0]?.[0]).toHaveLength(1);
    expect(atCommit).toEqual([sheet.pageDecoration?.backgroundAssetId]);
    expect(await f.assetStore.get(atCommit[0]!)).toBeDefined();
    expect(await imports.listPending()).toEqual([]);
  });

  test("decodes and remaps in-cell images alongside floating and background pictures", async () => {
    const f = fixture([
      image(),
      { assetId: "cell-image", extension: "gif", bytes: new Uint8Array(actualGif).buffer },
    ]);
    setCellContent(
      getActiveSheet(f.incoming),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId: "cell-image", altText: "In cell" } },
    );
    await f.start();
    expect(f.actions.confirmation.value).toBe("import");
    await f.actions.confirm();
    expect(f.stage).toHaveBeenCalledOnce();
    const next = f.commit.mock.calls[0]![0];
    const sheet = getActiveSheet(next);
    const cell = getCellContent(sheet, { row: 0, column: 0 });
    expect(cell).toEqual({
      kind: "image",
      image: {
        assetId: expect.stringMatching(/^image-[a-f0-9]{64}$/),
        altText: "In cell",
      },
    });
    expect(cell?.kind === "image" && (await f.assetStore.get(cell.image.assetId))).toBeDefined();
    expect(sheet.floatingImages[0]).toMatchObject({
      assetId: expect.stringMatching(/^image-[a-f0-9]{64}$/),
    });
    expect(sheet.pageDecoration?.backgroundAssetId).toMatch(/^image-[a-f0-9]{64}$/);
    expect(f.stage?.mock.calls[0]?.[0]).toHaveLength(2);
  });

  test("cancelled imports do not write any assets or change the workbook", async () => {
    const f = fixture();
    await f.start();
    f.actions.cancel();
    await f.actions.confirm();
    expect(f.stage).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.getWorkbook()).toBe(f.original);
  });

  test.each([
    { images: [] },
    { images: [image(), image()] },
    { images: [image(), image("unused")] },
    { images: [image("temporary-image", Uint8Array.of(1, 2, 3))] },
    { images: [{ ...image(), extension: "gif" as const }] },
  ])(
    "rejects missing, duplicate, unreferenced, corrupt or mismatched image data without writes",
    async ({ images }) => {
      const f = fixture(images);
      await f.start();
      expect(f.actions.feedback.value).toEqual({ key: "xlsx.feedback.invalidImages", error: true });
      expect(f.actions.confirmation.value).toBeUndefined();
      expect(f.stage).not.toHaveBeenCalled();
      expect(f.put).not.toHaveBeenCalled();
      expect(f.commit).not.toHaveBeenCalled();
      expect(f.getWorkbook()).toBe(f.original);
    },
  );

  test("a stale tab journals new image bytes until a successful retry", async () => {
    const f = fixture();
    const imports = f.assetStore.imports!;
    f.commit.mockRejectedValueOnce(new WorkbookStoreError("conflict"));
    await f.start();
    await f.actions.confirm();
    expect(f.actions.feedback.value?.key).toBe("persistence.conflict");
    expect(f.getWorkbook()).toBe(f.original);
    const pending = await imports.listPending();
    expect(pending).toHaveLength(1);
    const asset = await f.assetStore.get(pending[0]!);
    expect(asset).toBeDefined();

    const retry = fixture([image()], f.assetStore);
    await retry.start();
    await retry.actions.confirm();
    expect(retry.actions.feedback.value).toEqual({ key: "xlsx.feedback.imported", error: false });
    expect(await imports.listPending()).toEqual([]);
    expect(await f.assetStore.get(pending[0]!)).toBe(asset);
    expect(f.stage).toHaveBeenCalledOnce();
  });

  test("cancelling after image staging leaves a marker and does not replace the workbook", async () => {
    const f = fixture();
    f.stage!.mockImplementationOnce(async (assets) => {
      const inserted = await f.stageImages!(assets);
      f.actions.cancel();
      return inserted;
    });
    await f.start();
    await f.actions.confirm();
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.getWorkbook()).toBe(f.original);
    expect(f.actions.feedback.value).toBeUndefined();
    expect(await f.assetStore.imports!.listPending()).toHaveLength(1);
  });

  test("a cleanup failure preserves the committed import and its diagnostic marker", async () => {
    const f = fixture();
    vi.spyOn(f.assetStore.imports!, "markReferenced").mockRejectedValueOnce(new Error("quota"));
    await f.start();
    await f.actions.confirm();
    expect(f.actions.feedback.value).toEqual({ key: "xlsx.feedback.imported", error: false });
    expect(f.getWorkbook().id).toBe("incoming");
    expect(await f.assetStore.imports!.listPending()).toHaveLength(1);
  });

  test("a batch save failure never replaces the workbook", async () => {
    const store = createMemoryImageAssetStore();
    store.imports!.stage = vi.fn(async () => {
      throw new Error("quota");
    });
    const f = fixture([image()], store);
    await f.start();
    await f.actions.confirm();
    expect(f.actions.feedback.value).toEqual({
      key: "xlsx.feedback.imageStorageFailed",
      error: true,
    });
    expect(f.actions.confirmation.value).toBeUndefined();
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.getWorkbook()).toBe(f.original);
  });

  test("old stores without atomic batch support fail before a multi-image write", async () => {
    const f = fixture(
      [
        image(),
        { assetId: "background", extension: "gif", bytes: new Uint8Array(actualGif).buffer },
      ],
      { get: vi.fn(async () => undefined), put: vi.fn() },
    );
    getActiveSheet(f.incoming).pageDecoration = { backgroundAssetId: "background" };
    await f.start();
    await f.actions.confirm();
    expect(f.actions.feedback.value?.key).toBe("xlsx.feedback.imageStorageFailed");
    expect(f.put).not.toHaveBeenCalled();
    expect(f.commit).not.toHaveBeenCalled();
  });

  test("checks for edits again after saving resources", async () => {
    const f = fixture();
    f.stage!.mockImplementationOnce(async (assets) => {
      const inserted = await f.stageImages!(assets);
      f.changeRevision();
      return inserted;
    });
    await f.start();
    await f.actions.confirm();
    expect(f.actions.feedback.value?.key).toBe("xlsx.feedback.stale");
    expect(await f.assetStore.imports!.listPending()).toHaveLength(1);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.getWorkbook()).toBe(f.original);
  });
});
