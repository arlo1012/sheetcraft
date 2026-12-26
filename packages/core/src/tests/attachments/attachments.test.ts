import { describe, expect, test } from "vitest";
import {
  collectSheetAttachmentAssetIds,
  collectWorkbookAttachmentAssetIds,
  isInlineSheetAttachment,
  isStoredSheetAttachment,
  MAX_ATTACHMENT_ASSET_ID_LENGTH,
  MAX_ATTACHMENT_BYTES,
  normalizeSheetAttachment,
  type SheetStoredAttachment,
} from "../../sheet-attachments.js";
import {
  normalizeSheetDrawing,
  normalizeSheetDrawings,
  type SheetAttachmentDrawing,
} from "../../sheet-drawings.js";
import { createSetSheetDrawingsCommand } from "../../commands/drawings.js";
import { executeWorkbookCommand, undoWorkbookCommand, redoWorkbookCommand } from "../../history.js";
import { getActiveSheet } from "../../workbook.js";
import {
  serializeWorkbook,
  deserializeWorkbook,
  serializeSheet,
  deserializeSheet,
} from "../../serialization.js";
import { createTestWorkbookSession } from "../helpers.js";

function drawing(): SheetAttachmentDrawing {
  return {
    id: "attachment",
    kind: "attachment",
    name: "Report",
    anchor: { row: 1, column: 1 },
    offsetX: 0,
    offsetY: 0,
    width: 220,
    height: 80,
    text: "",
    shape: "rectangle",
    fill: "#ffffff",
    stroke: "#000000",
    strokeWidth: 1,
    color: "#000000",
    fontSize: 14,
    bold: false,
    italic: false,
    rotation: 0,
    attachment: {
      filename: "report.txt",
      mimeType: "text/plain",
      size: 3,
      data: "YWJj",
      display: "icon",
    },
  };
}
describe("embedded attachments", () => {
  test.each([
    { filename: "" },
    { filename: "../report.txt" },
    { filename: "a\\b.txt" },
    { filename: "a\n.txt" },
    { filename: "a".repeat(256) },
    { mimeType: "text" },
    { mimeType: "text/plain; charset=utf-8" },
    { size: -1 },
    { size: 1.5 },
    { size: MAX_ATTACHMENT_BYTES + 1 },
    { size: 2 },
    { data: "a*bc" },
    { data: "YWJ=" },
    { data: "YWJj====" },
    { display: "other" },
  ])("rejects malformed attachment fields", (patch) => {
    expect(() =>
      normalizeSheetAttachment({
        ...drawing().attachment,
        ...patch,
      } as SheetAttachmentDrawing["attachment"]),
    ).toThrow();
  });
  test.each([
    { size: 0, data: "" },
    { size: 1, data: "YQ==" },
    { size: 2, data: "YWI=" },
    { size: 3, data: "YWJj" },
  ])("accepts base64 padding for $size bytes", (bytes) => {
    expect(
      normalizeSheetAttachment({ ...drawing().attachment, ...bytes, display: "document" }),
    ).toMatchObject(bytes);
  });
  test("clones attachment payloads and anchors", () => {
    const source = drawing();
    const clone = normalizeSheetDrawing(source) as SheetAttachmentDrawing;
    clone.attachment.filename = "other.txt";
    clone.anchor.row = 5;
    expect(source.attachment.filename).toBe("report.txt");
    expect(source.anchor.row).toBe(1);
  });
  test("enforces the aggregate sheet attachment byte limit", () => {
    const size = MAX_ATTACHMENT_BYTES;
    const data = "A".repeat(Math.ceil(size / 3) * 4 - 2) + "==";
    const entries = Array.from({ length: 6 }, (_, i) => ({
      ...drawing(),
      id: `file-${i}`,
      attachment: { ...drawing().attachment, size, data },
    }));
    expect(normalizeSheetDrawings(entries.slice(0, 5))).toHaveLength(5);
    expect(() => normalizeSheetDrawings(entries)).toThrow("sheet limit");
  });
  test("inserts attachment bytes atomically and restores them through undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    executeWorkbookCommand(session, createSetSheetDrawingsCommand(sheet.id, [drawing()]));
    expect(sheet.drawings).toEqual([drawing()]);
    undoWorkbookCommand(session);
    expect(sheet.drawings).toEqual([]);
    redoWorkbookCommand(session);
    expect(sheet.drawings).toEqual([drawing()]);
    const snapshot = serializeWorkbook(session.workbook);
    expect(snapshot.version).toBe(116);
    expect(serializeWorkbook(deserializeWorkbook(snapshot))).toEqual(snapshot);
    expect(() => deserializeWorkbook({ ...snapshot, version: 28 })).toThrow();
    const standalone = serializeSheet(sheet);
    expect(serializeSheet(deserializeSheet(standalone))).toEqual(standalone);
  });
});

describe("stored externalized attachments", () => {
  const validSha = "a".repeat(64);
  function storedDrawing(
    overrides: Partial<SheetStoredAttachment> = {},
    id = "stored-attachment",
  ): SheetAttachmentDrawing {
    return {
      ...drawing(),
      id,
      attachment: {
        filename: "report.pdf",
        mimeType: "application/pdf",
        size: 1024,
        assetId: `attachment-${validSha}`,
        contentSha256: validSha,
        display: "icon",
        ...overrides,
      },
    };
  }

  test("accepts valid stored attachments with or without contentSha256 and clones fields", () => {
    const withHash = normalizeSheetAttachment(storedDrawing().attachment);
    expect(isStoredSheetAttachment(withHash)).toBe(true);
    expect(isInlineSheetAttachment(withHash)).toBe(false);
    expect(withHash).toEqual({
      filename: "report.pdf",
      mimeType: "application/pdf",
      size: 1024,
      assetId: `attachment-${validSha}`,
      contentSha256: validSha,
      display: "icon",
    });

    const withoutHash = normalizeSheetAttachment({
      filename: "video.webm",
      mimeType: "video/webm",
      size: 512,
      assetId: "attachment-unhashed-123",
      display: "icon",
    });
    expect(isStoredSheetAttachment(withoutHash)).toBe(true);
    expect("contentSha256" in withoutHash).toBe(false);
    expect("data" in withoutHash).toBe(false);

    const source = storedDrawing();
    const clone = normalizeSheetDrawing(source) as SheetAttachmentDrawing;
    if (!isStoredSheetAttachment(clone.attachment)) throw new Error("Expected stored attachment");
    clone.attachment.assetId = "mutated";
    expect((source.attachment as SheetStoredAttachment).assetId).toBe(`attachment-${validSha}`);
  });

  test.each([
    { assetId: "" },
    { assetId: "bad id" },
    { assetId: "bad/id" },
    { assetId: "bad\\id" },
    { assetId: "bad?id" },
    { assetId: "bad#id" },
    { assetId: "bad:id" },
    { assetId: "x".repeat(MAX_ATTACHMENT_ASSET_ID_LENGTH + 1) },
    { contentSha256: "short" },
    { contentSha256: "A".repeat(64) },
    { contentSha256: "g".repeat(64) },
  ])("rejects malformed stored attachment fields (%j)", (patch) => {
    expect(() => normalizeSheetAttachment({ ...storedDrawing().attachment, ...patch })).toThrow();
  });

  test("rejects attachments that provide both data and assetId or neither", () => {
    expect(() =>
      normalizeSheetAttachment({
        filename: "both.txt",
        mimeType: "text/plain",
        size: 3,
        data: "YWJj",
        assetId: "attachment-both",
        display: "icon",
      } as unknown as SheetAttachmentDrawing["attachment"]),
    ).toThrow();
    expect(() =>
      normalizeSheetAttachment({
        filename: "neither.txt",
        mimeType: "text/plain",
        size: 0,
        display: "icon",
      } as unknown as SheetAttachmentDrawing["attachment"]),
    ).toThrow();
  });

  test("collects stored attachment asset IDs without including inline attachments", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const storedA = storedDrawing({ assetId: "att-1" }, "d1");
    const storedB = storedDrawing({ assetId: "att-2" }, "d2");
    const storedADup = storedDrawing({ assetId: "att-1" }, "d3");
    const inline = { ...drawing(), id: "d4" };
    sheet.drawings = [storedA, storedB, storedADup, inline];
    expect(collectSheetAttachmentAssetIds(sheet.drawings)).toEqual(new Set(["att-1", "att-2"]));
    expect(collectWorkbookAttachmentAssetIds(session.workbook)).toEqual(
      new Set(["att-1", "att-2"]),
    );
  });

  test("enforces aggregate sheet attachment byte limit across mixed inline and stored items", () => {
    const size = MAX_ATTACHMENT_BYTES;
    const data = "A".repeat(Math.ceil(size / 3) * 4 - 2) + "==";
    const entries = [
      { ...drawing(), id: "inline-0", attachment: { ...drawing().attachment, size, data } },
      storedDrawing({ assetId: "s-1", size }, "s-1"),
      storedDrawing({ assetId: "s-2", size }, "s-2"),
      storedDrawing({ assetId: "s-3", size }, "s-3"),
      storedDrawing({ assetId: "s-4", size }, "s-4"),
    ];
    expect(normalizeSheetDrawings(entries)).toHaveLength(5);
    expect(() =>
      normalizeSheetDrawings([...entries, storedDrawing({ assetId: "s-5", size: 1 }, "s-5")]),
    ).toThrow("sheet limit");
  });

  test("persists stored attachments through undo/redo and snapshot round-trip without inline data", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const entry = storedDrawing();
    executeWorkbookCommand(session, createSetSheetDrawingsCommand(sheet.id, [entry]));
    expect(sheet.drawings).toEqual([entry]);
    undoWorkbookCommand(session);
    expect(sheet.drawings).toEqual([]);
    redoWorkbookCommand(session);
    expect(sheet.drawings).toEqual([entry]);
    const snapshot = serializeWorkbook(session.workbook);
    expect(snapshot.version).toBe(116);
    const serializedAttachment = snapshot.sheets[0]!.drawings![0]!;
    expect(serializedAttachment.kind).toBe("attachment");
    if (serializedAttachment.kind === "attachment") {
      expect("data" in serializedAttachment.attachment).toBe(false);
      expect(isStoredSheetAttachment(serializedAttachment.attachment)).toBe(true);
    }
    expect(serializeWorkbook(deserializeWorkbook(snapshot))).toEqual(snapshot);
  });
});
