import { describe, expect, test, vi } from "vitest";
import { isStoredSheetAttachment } from "@sheetcraft/core/sheet-attachments";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import {
  createMemoryAttachmentAssetStore,
  prepareStoredAttachmentAsset,
  readStoredAttachmentBytes,
} from "../../../shared/attachments/attachmentAssetStore";
import { createAttachmentDrawing } from "../../../shared/attachments/create-attachment-drawing";
import {
  downloadWorkbookBundle,
  prepareWorkbookBundleFile,
  stageWorkbookBundleAttachments,
  WorkbookFileError,
} from "../../../modules/workbook-persistence/workbookJsonTransfer";

async function captureDownloadedJson(run: () => Promise<void>): Promise<string> {
  const captured: Blob[] = [];
  const createObjectUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    captured.push(blob as Blob);
    return "blob:test-bundle";
  });
  const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await run();
    expect(captured).toHaveLength(1);
    return await captured[0]!.text();
  } finally {
    createObjectUrl.mockRestore();
    revokeObjectUrl.mockRestore();
    click.mockRestore();
  }
}

describe("attachment portable JSON bundle transfer", () => {
  test("round-trips a stored attachment through export, parse, and import staging", async () => {
    const sourceStore = createMemoryAttachmentAssetStore();
    const targetStore = createMemoryAttachmentAssetStore();
    const workbook = createWorkbook({ id: "wb-bundle-att", sheetId: "sheet-1" });
    const sheet = getActiveSheet(workbook);
    const payload = new TextEncoder().encode("portable attachment payload");
    const { asset, attachment } = await prepareStoredAttachmentAsset(
      new Blob([payload], { type: "text/plain" }),
      { filename: "spec.txt", mimeType: "text/plain", display: "document" },
    );
    await sourceStore.put(asset);
    sheet.drawings = [createAttachmentDrawing("att-1", { row: 0, column: 0 }, attachment)];

    const json = await captureDownloadedJson(() =>
      downloadWorkbookBundle(workbook, undefined, sourceStore),
    );
    const envelope = JSON.parse(json) as {
      format: string;
      version: number;
      snapshot: { sheets: { drawings: { attachment: Record<string, unknown> }[] }[] };
      attachments: { id: string; contentSha256?: string; size: number; data: string }[];
    };
    expect(envelope.format).toBe("sheetcraft-workbook");
    expect(envelope.version).toBe(1);
    expect("data" in envelope.snapshot.sheets[0]!.drawings[0]!.attachment).toBe(false);
    expect(envelope.attachments).toHaveLength(1);
    expect(envelope.attachments[0]!.id).toBe(attachment.assetId);

    const prepared = await prepareWorkbookBundleFile({ text: async () => json });
    expect(prepared.attachmentAssets).toHaveLength(1);
    await stageWorkbookBundleAttachments(prepared.attachmentAssets!, targetStore);

    const restoredDrawing = getActiveSheet(prepared.workbook).drawings![0]!;
    if (
      restoredDrawing.kind !== "attachment" ||
      !isStoredSheetAttachment(restoredDrawing.attachment)
    )
      throw new Error("Expected stored attachment drawing");
    expect(await readStoredAttachmentBytes(restoredDrawing.attachment, targetStore)).toEqual(
      payload,
    );
  });

  test("rejects export when a referenced attachment is missing from storage", async () => {
    const emptyStore = createMemoryAttachmentAssetStore();
    const workbook = createWorkbook({ id: "wb-missing-att", sheetId: "sheet-1" });
    const { attachment } = await prepareStoredAttachmentAsset(
      new Blob(["missing"], { type: "text/plain" }),
      { filename: "missing.txt", mimeType: "text/plain", display: "icon" },
    );
    getActiveSheet(workbook).drawings = [
      createAttachmentDrawing("att-1", { row: 0, column: 0 }, attachment),
    ];

    await expect(downloadWorkbookBundle(workbook, undefined, emptyStore)).rejects.toMatchObject({
      name: "WorkbookFileError",
      code: "missing-attachment",
    });
  });

  test("rejects raw snapshot import without envelope attachments and tampered hash in envelope", async () => {
    const workbook = createWorkbook({ id: "wb-raw-att", sheetId: "sheet-1" });
    const { attachment } = await prepareStoredAttachmentAsset(
      new Blob(["hello"], { type: "text/plain" }),
      { filename: "hello.txt", mimeType: "text/plain", display: "icon" },
    );
    getActiveSheet(workbook).drawings = [
      createAttachmentDrawing("att-1", { row: 0, column: 0 }, attachment),
    ];
    const rawSnapshot = JSON.stringify(serializeWorkbook(workbook));
    await expect(prepareWorkbookBundleFile({ text: async () => rawSnapshot })).rejects.toThrow(
      WorkbookFileError,
    );
    await expect(
      prepareWorkbookBundleFile({ text: async () => rawSnapshot }),
    ).rejects.toMatchObject({ code: "missing-attachment" });

    const tamperedEnvelope = JSON.stringify({
      format: "sheetcraft-workbook",
      version: 1,
      snapshot: serializeWorkbook(workbook),
      images: [],
      attachments: [
        {
          id: attachment.assetId,
          filename: "hello.txt",
          mimeType: "text/plain",
          size: 5,
          contentSha256: "0".repeat(64),
          data: "aGVsbG8=",
        },
      ],
    });
    await expect(
      prepareWorkbookBundleFile({ text: async () => tamperedEnvelope }),
    ).rejects.toMatchObject({ code: "invalid-attachments" });
  });
});
