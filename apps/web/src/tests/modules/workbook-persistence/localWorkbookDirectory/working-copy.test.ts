import { createHash, webcrypto } from "node:crypto";
import { flushPromises, mount } from "@vue/test-utils";
import { effectScope, ref } from "vue";
import { afterEach, expect, test, vi } from "vitest";
import { createWorkbook, getActiveSheet, setCellContent } from "@sheetcraft/core/workbook";
import { deserializeWorkbook, serializeWorkbook } from "@sheetcraft/core/serialization";
import { createMemoryImageAssetStore } from "../../../../modules/image-assets/imageAssetStore";
import { createAppI18n } from "../../../../shared/i18n";
import LocalWorkbookDocumentsDialog from "../../../../modules/workbook-persistence/components/LocalWorkbookDocumentsDialog.vue";
import { createIndexedDbLocalWorkbookDirectory } from "../../../../modules/workbook-persistence/localWorkbookDirectory";
import { useLocalWorkbookDocuments } from "../../../../modules/workbook-persistence/useLocalWorkbookDocuments";
import type { useWorkbookPersistence } from "../../../../modules/workbook-persistence/useWorkbookPersistence";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { actualGif, actualPng } from "../../image-assets/image-header-fixtures";
import { installLocalDirectoryDatabase } from "./fixture";

const localMetadata = { xlsxWorksheetExtensionLoss: { count: 1, locations: ["Data extLst"] } };

function fixture() {
  installLocalDirectoryDatabase();
  const directory = createIndexedDbLocalWorkbookDirectory();
  const current = createWorkbook({ id: "original", sheetId: "data" });
  const getWorkbook = () => current;
  const replaceDocument = vi
    .fn<ReturnType<typeof useWorkbookPersistence>["replaceDocument"]>()
    .mockImplementation(async (_workbook, replacement) => {
      await replacement?.prepare?.();
    });
  const assetStore = createMemoryImageAssetStore();
  const options = {
    persistence: {
      loading: ref(false),
      getLocalMetadata: () => localMetadata,
      inspectPendingImages:
        vi.fn<ReturnType<typeof useWorkbookPersistence>["inspectPendingImages"]>(),
      replaceDocument,
    },
    getWorkbook,
    directory,
    assetStore,
    flushPendingEdits: vi.fn(() => true),
  };
  return { directory, current, replaceDocument, assetStore, options };
}

afterEach(() => vi.unstubAllGlobals());

test("opens a template as an independent working workbook with the same assets and XLSX advisory", async () => {
  const f = fixture();
  const scope = effectScope();
  const files = scope.run(() => useLocalWorkbookDocuments(f.options))!;
  try {
    const pictureId = "image-shared";
    setCellContent(
      getActiveSheet(f.current),
      { row: 0, column: 0 },
      {
        kind: "image",
        image: { assetId: pictureId, altText: "" },
      },
    );
    await f.assetStore.put({
      id: pictureId,
      width: 1,
      height: 1,
      mimeType: "image/png",
      blob: new Blob(
        [
          Uint8Array.from(
            atob(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1FcAAAAASUVORK5CYII=",
            ),
            (byte) => byte.charCodeAt(0),
          ),
        ],
        { type: "image/png" },
      ),
    });
    await files.open();
    await files.saveAs("Budget", "template");
    const [template] = files.entries.value;
    expect(template).toMatchObject({ name: "Budget", kind: "template", revision: 1 });
    expect(files.savedCopy.value).toBe(true);
    expect(f.replaceDocument).not.toHaveBeenCalled();
    files.requestOverwrite(template!);
    expect(files.pending.value).toBeUndefined();

    files.requestOpen(template!);
    files.cancelConfirmation();
    await files.confirm();
    expect(f.replaceDocument).not.toHaveBeenCalled();
    files.requestOpen(template!);
    await files.confirm();
    const [working, replacement] = f.replaceDocument.mock.calls[0]!;
    expect(replacement).toMatchObject({ localMetadata, preserveCurrent: true });
    expect(working.id).not.toBe(f.current.id);
    expect(serializeWorkbook(working)).toEqual({ ...serializeWorkbook(f.current), id: working.id });
    const saved = await f.directory.read(template!.id, 1);
    expect(deserializeWorkbook(saved.snapshot).id).toBe(f.current.id);
    expect((await f.directory.list())[0]?.lastOpenedAt).toEqual(expect.any(Number));
    expect(files.visible.value).toBe(false);
  } finally {
    scope.stop();
  }
});

test.each([
  { damage: "unreadable bytes", height: 1, blob: new Blob(["damaged bytes"]) },
  { damage: "invalid dimensions", height: 0, blob: new Blob([actualPng]) },
  { damage: "different valid bytes", height: 1, blob: new Blob([actualGif]) },
])("keeps the current workbook when a candidate picture has $damage", async ({ height, blob }) => {
  vi.stubGlobal("crypto", webcrypto);
  const f = fixture();
  const scope = effectScope();
  const files = scope.run(() => useLocalWorkbookDocuments(f.options))!;
  try {
    const candidate = createWorkbook({ id: "candidate", sheetId: "sheet" });
    const assetId = `image-${createHash("sha256").update(actualPng).digest("hex")}`;
    setCellContent(
      getActiveSheet(candidate),
      { row: 0, column: 0 },
      { kind: "image", image: { assetId, altText: "" } },
    );
    const stored = {
      id: assetId,
      width: 1,
      height,
      mimeType: "image/png",
      blob,
    };
    await f.assetStore.put(stored);
    const template = await f.directory.create("Damaged template", "template", {
      snapshot: serializeWorkbook(candidate),
    });
    await files.open();
    files.requestOpen(template);
    await files.confirm();
    expect(files.error.value).toBe("invalid-image");
    expect(f.replaceDocument).not.toHaveBeenCalled();
    expect((await f.directory.list())[0]?.lastOpenedAt).toBeUndefined();
    expect(await f.assetStore.get(assetId)).toBe(stored);

    await f.assetStore.put({ ...stored, height: 1, blob: new Blob([actualPng]) });
    files.requestOpen(template);
    await files.confirm();
    expect(files.error.value).toBeUndefined();
    expect(f.replaceDocument).toHaveBeenCalledOnce();
  } finally {
    scope.stop();
  }
});

test("new blank requires confirmation and keeps the dialog and workbook after a failed archive", async () => {
  const f = fixture();
  const scope = effectScope();
  const files = scope.run(() => useLocalWorkbookDocuments(f.options))!;
  try {
    await files.open();
    files.requestBlank();
    expect(files.pending.value).toEqual({ kind: "blank" });
    files.cancelConfirmation();
    await files.confirm();
    expect(f.replaceDocument).not.toHaveBeenCalled();
    f.replaceDocument.mockRejectedValueOnce(new WorkbookStoreError("quota"));
    files.requestBlank();
    await files.confirm();
    expect(files.error.value).toBe("quota");
    expect(files.visible.value).toBe(true);
    files.requestBlank();
    await files.confirm();
    expect(files.visible.value).toBe(false);
    const [blank, options] = f.replaceDocument.mock.lastCall!;
    expect(blank.id).not.toBe(f.current.id);
    expect(getActiveSheet(blank).cells.size).toBe(0);
    expect(options).toMatchObject({ preserveCurrent: true });
    expect(await f.directory.list()).toEqual([]);
  } finally {
    scope.stop();
  }
});

test("retains the active workbook when a saved copy has a missing picture or a save is stale", async () => {
  const f = fixture();
  const scope = effectScope();
  const files = scope.run(() => useLocalWorkbookDocuments(f.options))!;
  try {
    setCellContent(
      getActiveSheet(f.current),
      { row: 0, column: 0 },
      {
        kind: "image",
        image: { assetId: "missing-image", altText: "" },
      },
    );
    const recorded = await f.directory.create("Unavailable", "document", {
      snapshot: serializeWorkbook(f.current),
    });
    await files.open();
    files.requestOpen(recorded);
    await files.confirm();
    expect(files.error.value).toBe("missing-image");
    expect(f.replaceDocument).not.toHaveBeenCalled();
    expect((await f.directory.list())[0]?.lastOpenedAt).toBeUndefined();

    setCellContent(
      getActiveSheet(f.current),
      { row: 0, column: 0 },
      { kind: "literal", value: "safe" },
    );
    await f.directory.saveVersion(recorded.id, 1, { snapshot: serializeWorkbook(f.current) });
    files.requestOverwrite(recorded);
    await files.confirm();
    expect(files.error.value).toBe("conflict");
    expect(files.entries.value[0]?.revision).toBe(2);
    expect(f.replaceDocument).not.toHaveBeenCalled();
  } finally {
    scope.stop();
  }
});

test("refuses a queued open if another operation changes the active workbook", async () => {
  const f = fixture();
  const scope = effectScope();
  let active = f.current;
  f.replaceDocument.mockImplementation(async (_workbook, replacement) => {
    active = createWorkbook({ id: "new-active-workbook", sheetId: "data" });
    await replacement?.prepare?.();
  });
  const files = scope.run(() =>
    useLocalWorkbookDocuments({ ...f.options, getWorkbook: () => active }),
  )!;
  try {
    await files.open();
    await files.saveAs("Budget", "document");
    files.requestOpen(files.entries.value[0]!);
    await files.confirm();
    expect(files.error.value).toBe("conflict");
    expect(files.visible.value).toBe(true);
    expect((await f.directory.list())[0]?.lastOpenedAt).toBeUndefined();
  } finally {
    scope.stop();
  }
});

test("dialog requires confirmation for a named update and closes when opening the existing current history", async () => {
  const f = fixture();
  const saved = await f.directory.create("Budget", "document", {
    snapshot: serializeWorkbook(f.current),
  });
  const wrapper = mount(LocalWorkbookDocumentsDialog, {
    props: { options: f.options },
    global: {
      plugins: [createAppI18n("en-US")],
      stubs: {
        Dialog: { template: '<section><slot /><slot name="footer" /></section>' },
      },
    },
  });
  try {
    await vi.waitFor(() => expect(wrapper.find("[data-local-overwrite]").exists()).toBe(true));
    expect(wrapper.text()).toContain("On this device");
    expect(f.options.persistence.inspectPendingImages).not.toHaveBeenCalled();
    await wrapper.get("[data-local-overwrite]").trigger("click");
    expect(wrapper.get("[data-local-workbook-confirmation]").text()).toContain("new version");
    expect((await f.directory.list())[0]?.revision).toBe(saved.revision);
    await wrapper.get("[data-local-confirm]").trigger("click");
    await vi.waitFor(async () => expect((await f.directory.list())[0]?.revision).toBe(2));
    await flushPromises();
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "Current workbook history")!
      .trigger("click");
    expect(wrapper.emitted("history")).toHaveLength(1);
    expect(wrapper.emitted("close")).toHaveLength(1);
  } finally {
    wrapper.unmount();
  }
});

test("downloads a local image report only after the user requests it", async () => {
  const f = fixture();
  const createObjectURL = vi.fn(() => "blob:pending-images");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
  const downloaded: string[] = [];
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloaded.push(this.download);
    });
  f.options.persistence.inspectPendingImages.mockResolvedValue({
    version: 1,
    observedAt: "2026-01-01T00:00:00.000Z",
    coverage: "observed-references-only",
    unobserved: [],
    markers: "read",
    omittedMarkers: 0,
    omittedDirectoryVersions: 0,
    invalidDirectoryEntries: 0,
    unreadable: [],
    images: [],
  });
  const wrapper = mount(LocalWorkbookDocumentsDialog, {
    props: { options: f.options },
    global: {
      plugins: [createAppI18n("en-US")],
      stubs: {
        Dialog: { template: '<section><slot /><slot name="footer" /></section>' },
      },
    },
  });
  try {
    await vi.waitFor(() =>
      expect(wrapper.get("[data-local-image-report]").attributes("disabled")).toBeUndefined(),
    );
    expect(f.options.persistence.inspectPendingImages).not.toHaveBeenCalled();
    await wrapper.get("[data-local-image-report]").trigger("click");
    await vi.waitFor(() => expect(downloaded).toEqual(["sheetcraft-pending-images.json"]));
    await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:pending-images"));
    expect(f.options.persistence.inspectPendingImages).toHaveBeenCalledWith(
      f.directory,
      expect.any(AbortSignal),
    );
  } finally {
    wrapper.unmount();
    click.mockRestore();
  }
});
