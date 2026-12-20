import { createHash, webcrypto } from "node:crypto";
import { createSetFloatingImageCommand } from "@sheetcraft/core/commands";
import { deserializeWorkbook } from "@sheetcraft/core/serialization";
import type { FloatingImage } from "@sheetcraft/core/workbook";
import { mount } from "@vue/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import { defineComponent, h } from "vue";
import { useWorkspaceSession } from "../../../app/composables/useWorkspaceSession";
import { createMemoryImageAssetStore } from "../../../modules/image-assets/imageAssetStore";
import { createIndexedDbWorkbookStore } from "../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { createIndexedDbLocalWorkbookDirectory } from "../../../modules/workbook-persistence/localWorkbookDirectory";
import { useLocalWorkbookDocuments } from "../../../modules/workbook-persistence/useLocalWorkbookDocuments";
import { useWorkbookFileActions } from "../../../modules/workbook-persistence/useWorkbookFileActions";
import { createAppI18n } from "../../../shared/i18n";
import { actualPng } from "../../modules/image-assets/image-header-fixtures";
import { installDatabase } from "../../modules/workbook-persistence/indexedDbWorkbookStore/fixture";
import { installLocalDirectoryDatabase } from "../../modules/workbook-persistence/localWorkbookDirectory/fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("redo from another sheet preserves original picture bytes through a workbook switch and recovery", async () => {
  vi.stubGlobal("crypto", webcrypto);
  installDatabase();
  const openWorkbook = indexedDB.open.bind(indexedDB);
  installLocalDirectoryDatabase();
  const openDirectory = indexedDB.open.bind(indexedDB);
  vi.stubGlobal("indexedDB", {
    open: (name: string, version?: number) =>
      (name === "sheetcraft-local-documents" ? openDirectory : openWorkbook)(name, version),
  });
  const workbookStore = createIndexedDbWorkbookStore();
  const directory = createIndexedDbLocalWorkbookDirectory();
  const imageAssetStore = createMemoryImageAssetStore();
  const assetId = `image-${createHash("sha256").update(actualPng).digest("hex")}`;
  const blob = new Blob([actualPng], { type: "image/png" });
  await imageAssetStore.imports!.stage([
    { id: assetId, mimeType: blob.type, width: 8, height: 4, blob },
  ]);

  let workspace!: ReturnType<typeof useWorkspaceSession>;
  let documents!: ReturnType<typeof useLocalWorkbookDocuments>;
  let fileActions!: ReturnType<typeof useWorkbookFileActions>;
  const wrapper = mount(
    defineComponent({
      setup() {
        workspace = useWorkspaceSession({
          workbookStore,
          imageAssetStore,
          isFileBusy: () => false,
          notify: vi.fn(),
        });
        const { persistence, runtime, cellEditSession } = workspace;
        const fileOptions = {
          persistence,
          assetStore: imageAssetStore,
          getWorkbook: runtime.getWorkbook,
          flushPendingEdits: () => cellEditSession.finish(),
        };
        documents = useLocalWorkbookDocuments({ ...fileOptions, directory });
        fileActions = useWorkbookFileActions({
          ...fileOptions,
          hasPendingEdits: () => cellEditSession.hasPendingEdit(),
        });
        return () => h("main");
      },
    }),
    { global: { plugins: [createAppI18n()] } },
  );

  try {
    const { controller, runtime, persistence } = workspace;
    await persistence.ready;
    const firstSheetId = controller.activeSheet.value.id;
    controller.addSheet();
    const secondSheetId = controller.activeSheet.value.id;
    expect(secondSheetId).not.toBe(firstSheetId);
    runtime.selectSheet(firstSheetId);
    const picture: FloatingImage = {
      id: "saved-picture",
      assetId,
      altText: "Original PNG",
      anchor: { row: 1, column: 0 },
      offsetX: 0,
      offsetY: 0,
      width: 80,
      height: 40,
    };
    expect(runtime.executeCommand(createSetFloatingImageCommand(firstSheetId, picture))).toBe(true);
    expect(runtime.undo()).toBe(true);
    expect(controller.activeSheet.value.floatingImages).toEqual([]);
    expect(controller.canRedo.value).toBe(true);
    expect(await persistence.saveNow()).toBe(true);

    const report = await persistence.inspectPendingImages(directory, new AbortController().signal);
    expect(report.unobserved).toContain("undo-and-redo");
    expect(report.images).toEqual([{ id: assetId, bytes: "present", references: [] }]);

    runtime.selectSheet(secondSheetId);
    expect(controller.activeSheet.value.id).toBe(secondSheetId);
    expect(runtime.redo()).toBe(true);
    expect(runtime.getWorkbook().sheets.get(firstSheetId)?.floatingImages).toEqual([picture]);
    expect(runtime.getWorkbook().sheets.get(secondSheetId)?.floatingImages).toEqual([]);

    const originalWorkbookId = runtime.getWorkbook().id;
    await documents.open();
    documents.requestBlank();
    expect(persistence.dirty.value).toBe(true);
    await documents.confirm();
    expect(documents.error.value).toBeUndefined();
    expect(runtime.getWorkbook().id).not.toBe(originalWorkbookId);
    expect(controller.canUndo.value).toBe(false);
    expect(controller.canRedo.value).toBe(false);

    await fileActions.requestHistory();
    const [previous] = fileActions.versions.value;
    expect(previous?.reason).toBe("replace");
    await fileActions.confirm(previous!.id);
    expect(fileActions.feedback.value).toEqual({ key: "persistence.restored", error: false });
    expect(runtime.getWorkbook().id).toBe(originalWorkbookId);
    expect(runtime.getWorkbook().sheets.get(firstSheetId)?.floatingImages).toEqual([picture]);
    const restored = deserializeWorkbook((await workbookStore.load())?.snapshot);
    expect(restored.sheets.get(firstSheetId)?.floatingImages).toEqual([picture]);
    expect(controller.canUndo.value).toBe(false);
    expect(controller.canRedo.value).toBe(false);

    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture-recovery");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await fileActions.exportJson();
    expect(fileActions.feedback.value).toEqual({ key: "persistence.exportStarted", error: false });
    expect(createUrl).toHaveBeenCalledOnce();
    const [download] = createUrl.mock.calls[0]!;
    if (!(download instanceof Blob)) throw new Error("Expected a JSON Blob download.");
    const exported = JSON.parse(await download.text()) as {
      snapshot: unknown;
      images: { id: string; data: string }[];
    };
    expect(deserializeWorkbook(exported.snapshot).sheets.get(firstSheetId)?.floatingImages).toEqual(
      [picture],
    );
    expect(exported.images.map(({ id }) => id)).toEqual([assetId]);
    expect(Uint8Array.from(atob(exported.images[0]!.data), (byte) => byte.charCodeAt(0))).toEqual(
      actualPng,
    );
  } finally {
    wrapper.unmount();
  }
});
