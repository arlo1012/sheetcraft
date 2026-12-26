import { describe, expect, test, vi } from "vitest";
import { isStoredSheetAttachment } from "@sheetcraft/core/sheet-attachments";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import {
  AttachmentAssetError,
  createMemoryAttachmentAssetStore,
  markImportedAttachmentsReferenced,
  prepareStoredAttachmentAsset,
  readStoredAttachmentBytes,
  stageAttachmentAssetImport,
} from "../../../shared/attachments/attachmentAssetStore";
import { useAttachmentActions } from "../../../modules/attachments/useAttachmentActions";
import * as downloadModule from "../../../shared/files/download";

describe("attachmentAssetStore", () => {
  test("prepares content-addressed stored attachment without inline data and verifies integrity", async () => {
    const store = createMemoryAttachmentAssetStore();
    const content = new TextEncoder().encode("hello external attachment");
    const file = new Blob([content], { type: "text/plain" });

    const { asset, attachment, bytes } = await prepareStoredAttachmentAsset(file, {
      filename: "notes.txt",
      mimeType: "text/plain",
      display: "document",
    });

    expect(bytes).toEqual(content);
    expect(isStoredSheetAttachment(attachment)).toBe(true);
    expect("data" in attachment).toBe(false);
    expect(attachment.assetId).toMatch(/^attachment-[0-9a-f]{64}$/);
    expect(attachment.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(attachment.size).toBe(content.length);

    await expect(readStoredAttachmentBytes(attachment, store)).rejects.toMatchObject({
      name: "AttachmentAssetError",
      code: "missing",
    });

    await store.put(asset);
    expect(await readStoredAttachmentBytes(attachment, store)).toEqual(content);

    // Tamper with stored bytes (same size) and verify SHA-256 rejection.
    const tampered = new Uint8Array(content);
    tampered[0] = tampered[0]! ^ 0xff;
    await store.put({ ...asset, blob: new Blob([tampered], { type: "text/plain" }) });
    await expect(readStoredAttachmentBytes(attachment, store)).rejects.toMatchObject({
      name: "AttachmentAssetError",
      code: "corrupted",
    });

    // Tamper with size.
    await store.put({
      ...asset,
      size: content.length + 1,
      blob: new Blob([content], { type: "text/plain" }),
    });
    await expect(readStoredAttachmentBytes(attachment, store)).rejects.toBeInstanceOf(
      AttachmentAssetError,
    );
  });

  test("stages import batches, deduplicates identical content, and clears pending markers", async () => {
    const store = createMemoryAttachmentAssetStore();
    const a = await prepareStoredAttachmentAsset(new Blob(["alpha"], { type: "text/plain" }), {
      filename: "a.txt",
      display: "icon",
    });
    const aDup = await prepareStoredAttachmentAsset(new Blob(["alpha"], { type: "text/plain" }), {
      filename: "a-copy.txt",
      display: "icon",
    });
    const b = await prepareStoredAttachmentAsset(new Blob(["beta"], { type: "text/plain" }), {
      filename: "b.txt",
      display: "icon",
    });

    await stageAttachmentAssetImport([a.asset, aDup.asset, b.asset], store);
    expect(await store.imports!.listPending()).toEqual(
      expect.arrayContaining([a.asset.id, b.asset.id]),
    );

    // Re-staging identical content is a safe no-op.
    await stageAttachmentAssetImport([a.asset], store);

    await markImportedAttachmentsReferenced([a.asset, b.asset], store);
    expect(await store.imports!.listPending()).toEqual([]);
  });

  test("useAttachmentActions stores binary outside snapshot, downloads from store, and fails closed on store error", async () => {
    const store = createMemoryAttachmentAssetStore();
    const workbook = createWorkbook({ id: "wb-att", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const execute = vi.fn((command) => {
      if (command.type === "setSheetDrawings") sheet.drawings = command.drawings;
      return true;
    });
    const onError = vi.fn();
    const downloadSpy = vi.spyOn(downloadModule, "downloadBlob").mockImplementation(() => {});

    try {
      const actions = useAttachmentActions({
        getWorkbook: () => workbook,
        getSheet: () => sheet,
        getAddress: () => ({ row: 0, column: 0 }),
        isBusy: () => false,
        flush: () => true,
        execute,
        attachmentAssetStore: store,
        onError,
      });

      const file = new File(["binary-payload"], "memo.txt", { type: "text/plain" });
      expect(actions.requestInsert("icon", file)).toBe(true);
      await actions.confirmInsert("icon");

      expect(actions.insertError.value).toBe(false);
      expect(sheet.drawings).toHaveLength(1);
      const drawing = sheet.drawings![0]!;
      expect(drawing.kind).toBe("attachment");
      if (drawing.kind !== "attachment") throw new Error("Expected attachment drawing");
      expect(isStoredSheetAttachment(drawing.attachment)).toBe(true);

      const snapshot = serializeWorkbook(workbook);
      expect(JSON.stringify(snapshot)).not.toContain('"data"');

      await actions.download(drawing);
      expect(downloadSpy).toHaveBeenCalledTimes(1);
      const [blob, filename] = downloadSpy.mock.calls[0]!;
      expect(filename).toBe("memo.txt");
      expect(await blob.text()).toBe("binary-payload");

      // Fail closed when store.put rejects (e.g. quota exceeded).
      const putSpy = vi.spyOn(store, "put").mockRejectedValueOnce(new Error("QuotaExceeded"));
      const beforeCount = execute.mock.calls.length;
      expect(actions.requestInsert("icon", new File(["second"], "second.txt"))).toBe(true);
      await actions.confirmInsert("icon");
      expect(putSpy).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls.length).toBe(beforeCount);
      expect(actions.insertError.value).toBe(true);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      downloadSpy.mockRestore();
    }
  });
});
