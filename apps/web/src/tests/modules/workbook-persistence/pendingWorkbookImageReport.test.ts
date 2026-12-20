import { createHash, webcrypto } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { createSetCellContentCommand } from "@sheetcraft/core/commands";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook, getActiveSheet, getCell, setCellContent } from "@sheetcraft/core/workbook";
import { createMemoryImageAssetStore } from "../../../modules/image-assets/imageAssetStore";
import { createIndexedDbLocalWorkbookDirectory } from "../../../modules/workbook-persistence/localWorkbookDirectory";
import { inspectPendingWorkbookImages } from "../../../modules/workbook-persistence/pendingWorkbookImageReport";
import { actualPng } from "../image-assets/image-header-fixtures";
import { installLocalDirectoryDatabase } from "./localWorkbookDirectory/fixture";

const sharedId = `image-${createHash("sha256").update(actualPng).digest("hex")}`;
const undoId = `image-unhashed-${"b".repeat(32)}`;
const privateText = "C:/example/quarterly-financial-report";
const address = { row: 0, column: 0 };
const picture = (id: string) => ({
  kind: "image" as const,
  image: { assetId: id, altText: privateText },
});

function makeWorkbook(assetId?: string) {
  const workbook = createWorkbook({ id: privateText, sheetId: "sheet", sheetName: privateText });
  if (assetId) setCellContent(getActiveSheet(workbook), address, picture(assetId));
  return workbook;
}

async function stageAssets(...ids: string[]) {
  const assets = createMemoryImageAssetStore();
  await assets.imports!.stage(
    ids.map((id) => ({
      id,
      mimeType: "image/png",
      width: 8,
      height: 4,
      blob: new Blob([actualPng], { type: "image/png" }),
    })),
  );
  return assets;
}

afterEach(() => vi.unstubAllGlobals());

test("reports shared references across the workbook stores and keeps assets reachable by undo", async () => {
  installLocalDirectoryDatabase();
  const directory = createIndexedDbLocalWorkbookDirectory();
  const snapshot = serializeWorkbook(makeWorkbook(sharedId));
  const blank = serializeWorkbook(makeWorkbook());
  const entry = await directory.create(privateText, "document", { snapshot });
  await directory.saveVersion(entry.id, 1, { snapshot: blank });
  await directory.create(privateText, "template", { snapshot });
  const assets = await stageAssets(sharedId, undoId, privateText);
  const active = makeWorkbook(sharedId);
  setCellContent(getActiveSheet(active), { row: 0, column: 1 }, picture(undoId));
  const session = createWorkbookSession({ workbook: active, idFactory: (prefix) => prefix });
  expect(
    executeWorkbookCommand(
      session,
      createSetCellContentCommand("sheet", { row: 0, column: 1 }, null),
    ),
  ).toBe(true);
  const restore = vi.fn();
  const report = await inspectPendingWorkbookImages({
    getWorkbook: () => session.workbook,
    assets,
    directory,
    store: {
      load: async () => ({ snapshot, revision: 42, savedAt: 1 }),
      history: {
        list: async () => [{ id: privateText, revision: 20, savedAt: 1, reason: "replace" }],
        read: async () => ({ snapshot, revision: 20, savedAt: 1 }),
        restore,
      },
    },
  });
  expect(report).toMatchObject({ markers: "read", omittedMarkers: 1, unreadable: [] });
  expect(report.unobserved).toContain("undo-and-redo");
  expect(report.images).toEqual([
    {
      id: sharedId,
      bytes: "present",
      references: expect.arrayContaining([
        { source: "open-workbook" },
        { source: "saved-current", revision: 42 },
        { source: "saved-history", position: 1, revision: 20 },
        { source: "directory-document", position: 1, revision: 1, previous: true },
        { source: "directory-template", position: 1, revision: 1 },
      ]),
    },
    { id: undoId, bytes: "present", references: [] },
  ]);
  expect(report.images[0]?.references).toHaveLength(5);
  expect(JSON.stringify(report)).not.toContain(privateText);
  expect(restore).not.toHaveBeenCalled();
  expect(await assets.imports!.listPending()).toEqual([sharedId, undoId, privateText]);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(getCell(getActiveSheet(session.workbook), { row: 0, column: 1 })?.content).toEqual(
    picture(undoId),
  );
  expect(await assets.get(undoId)).toBeDefined();
});

test("distinguishes invalid image bytes from missing and unreadable storage records", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const corruptId = `image-${"c".repeat(64)}`;
  const mismatchedId = `image-${"d".repeat(64)}`;
  const missingId = `image-${"e".repeat(64)}`;
  const failedReadId = `image-${"f".repeat(64)}`;
  const unreadableBlobId = `image-${"0".repeat(64)}`;
  const invalidSizeId = `image-${"1".repeat(64)}`;
  const differentBytesId = `image-${"2".repeat(64)}`;
  const pendingIds = [
    sharedId,
    corruptId,
    mismatchedId,
    missingId,
    failedReadId,
    unreadableBlobId,
    invalidSizeId,
    differentBytesId,
  ];
  const assets = await stageAssets(...pendingIds);
  const valid = (await assets.get(sharedId))!;
  const corrupt = { ...valid, id: corruptId, blob: new Blob([privateText]) };
  const unreadableBlob = new Blob([actualPng], { type: "image/png" });
  vi.spyOn(unreadableBlob, "arrayBuffer").mockRejectedValue(new DOMException(privateText));
  await assets.put(corrupt);
  await assets.put({ ...valid, id: invalidSizeId, width: 0 });
  await assets.put({ ...valid, id: unreadableBlobId, blob: unreadableBlob });
  const get = assets.get.bind(assets);
  vi.spyOn(assets, "get").mockImplementation((id) => {
    if (id === mismatchedId) return Promise.resolve(valid);
    if (id === missingId) return Promise.resolve(undefined);
    if (id === failedReadId) return Promise.reject(new Error(privateText));
    return get(id);
  });
  const report = await inspectPendingWorkbookImages({
    getWorkbook: () => makeWorkbook(corruptId),
    assets,
    directory: { inspectEntries: async () => ({ invalidCount: 0, entries: [] }), read: vi.fn() },
    store: { load: async () => undefined },
  });
  expect(report.images).toEqual([
    { id: sharedId, bytes: "present", references: [] },
    { id: corruptId, bytes: "invalid", references: [{ source: "open-workbook" }] },
    { id: mismatchedId, bytes: "invalid", references: [] },
    { id: missingId, bytes: "missing", references: [] },
    { id: failedReadId, bytes: "unavailable", references: [] },
    { id: unreadableBlobId, bytes: "unavailable", references: [] },
    { id: invalidSizeId, bytes: "invalid", references: [] },
    { id: differentBytesId, bytes: "invalid", references: [] },
  ]);
  expect(JSON.stringify(report)).not.toContain(privateText);
  expect(await get(corruptId)).toEqual(corrupt);
  expect(await assets.imports!.listPending()).toEqual(pendingIds);
});

test("records unreadable or vanished snapshots while reporting valid directory references", async () => {
  const { entries } = installLocalDirectoryDatabase();
  const directory = createIndexedDbLocalWorkbookDirectory();
  await directory.create(privateText, "document", {
    snapshot: serializeWorkbook(makeWorkbook(sharedId)),
  });
  entries.set("damaged", privateText);
  const assets = await stageAssets(sharedId);
  const report = await inspectPendingWorkbookImages({
    getWorkbook: () => makeWorkbook(),
    assets,
    directory,
    store: {
      load: async () => {
        throw new Error(privateText);
      },
      history: {
        list: async () => [
          { id: "invalid", revision: 20, savedAt: 2, reason: "replace" },
          { id: "gone", revision: 19, savedAt: 1, reason: "auto" },
        ],
        read: async (id) =>
          id === "invalid" ? { snapshot: { version: -1 }, revision: 20, savedAt: 2 } : undefined,
        restore: vi.fn(),
      },
    },
  });
  expect(report.invalidDirectoryEntries).toBe(1);
  expect(report.unreadable).toEqual([
    { source: "saved-current", reason: "unavailable" },
    { source: "saved-history", position: 1, revision: 20, reason: "invalid-snapshot" },
    { source: "saved-history", position: 2, revision: 19, reason: "unavailable" },
  ]);
  expect(report.images[0]?.references).toEqual([
    { source: "directory-document", position: 1, revision: 1 },
  ]);
  expect(JSON.stringify(report)).not.toContain(privateText);
  expect(await assets.imports!.listPending()).toEqual([sharedId]);
});

test("skips workbook reads when there are no markers and stops scanning after cancellation", async () => {
  const assets = await stageAssets();
  const controller = new AbortController();
  const load = vi.fn(async () => {
    controller.abort();
    return undefined;
  });
  const inspectEntries = vi.fn(async () => ({ invalidCount: 0, entries: [] }));
  const options = {
    getWorkbook: () => makeWorkbook(),
    assets,
    directory: { inspectEntries, read: vi.fn() },
    store: { load },
    signal: controller.signal,
  };
  expect(await inspectPendingWorkbookImages(options)).toMatchObject({
    markers: "read",
    images: [],
  });
  expect(load).not.toHaveBeenCalled();
  await assets.imports!.stage([
    { id: sharedId, mimeType: "image/png", width: 1, height: 1, blob: new Blob(["bytes"]) },
  ]);
  await expect(inspectPendingWorkbookImages(options)).rejects.toThrow(
    expect.objectContaining({ name: "AbortError" }),
  );
  expect(inspectEntries).not.toHaveBeenCalled();
  expect(await assets.imports!.listPending()).toEqual([sharedId]);
});

test("reads directory versions sequentially and reports the number outside the scan limit", async () => {
  const assets = await stageAssets(sharedId);
  const snapshot = serializeWorkbook(makeWorkbook(sharedId));
  const entries = Array.from({ length: 35 }, (_, index) => ({
    id: String(index),
    name: privateText,
    kind: "document" as const,
    revision: 1,
    savedAt: 1,
    history: [],
  }));
  let activeReads = 0;
  let peakReads = 0;
  const read = vi.fn(async () => {
    activeReads += 1;
    peakReads = Math.max(peakReads, activeReads);
    await Promise.resolve();
    activeReads -= 1;
    return { snapshot };
  });
  const report = await inspectPendingWorkbookImages({
    getWorkbook: () => makeWorkbook(),
    assets,
    directory: { inspectEntries: async () => ({ entries, invalidCount: 0 }), read },
    store: { load: async () => undefined },
  });
  expect(peakReads).toBe(1);
  expect(read).toHaveBeenCalledTimes(32);
  expect(report.omittedDirectoryVersions).toBe(3);
  expect(report.images[0]?.references).toHaveLength(32);
});
