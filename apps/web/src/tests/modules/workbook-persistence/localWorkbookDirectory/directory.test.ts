import { afterEach, expect, test, vi } from "vitest";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createWorkbook } from "@sheetcraft/core/workbook";
import { createIndexedDbLocalWorkbookDirectory } from "../../../../modules/workbook-persistence/localWorkbookDirectory";
import { installLocalDirectoryDatabase } from "./fixture";

const write = (id: string) => ({
  snapshot: serializeWorkbook(createWorkbook({ id, sheetId: "sheet" })),
  localMetadata: { xlsxWorksheetExtensionLoss: { count: 1, locations: ["Sheet extLst"] } },
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("lists metadata, opens prior versions and tracks recent reads with independent revisions", async () => {
  const database = installLocalDirectoryDatabase();
  const clock = vi.spyOn(Date, "now").mockReturnValue(1);
  const first = createIndexedDbLocalWorkbookDirectory();
  const second = createIndexedDbLocalWorkbookDirectory();
  const doc = await first.create("  Budget ", "document", write("same-id"));
  clock.mockReturnValue(2);
  const template = await first.create("Budget", "template", write("same-id"));
  expect(doc.id).not.toBe(template.id);
  expect(await second.list()).toEqual([template, doc]);
  expect((await first.list())[0]).not.toHaveProperty("snapshot");

  clock.mockReturnValue(3);
  expect(await second.read(doc.id, 1)).toEqual(write("same-id"));
  await second.markOpened(doc.id);
  expect((await first.list()).map(({ id, revision }) => [id, revision])).toEqual([
    [doc.id, 1],
    [template.id, 1],
  ]);
  const updated = await second.saveVersion(doc.id, 1, write("updated"));
  expect(updated.history).toEqual([{ revision: 1, savedAt: 1 }]);
  await expect(first.saveVersion(doc.id, 1, write("stale"))).rejects.toMatchObject({
    code: "conflict",
  });
  await expect(first.create("Budget", "document", write("duplicate"))).rejects.toMatchObject({
    code: "duplicate-name",
  });
  await expect(
    first.saveVersion(template.id, 1, write("overwrite-template")),
  ).rejects.toMatchObject({ code: "read-only-template" });
  expect(await first.read(doc.id, 1)).toEqual(write("same-id"));
  expect(await first.read(doc.id, 2)).toEqual(write("updated"));
  expect(await first.read(template.id, 1)).toEqual(write("same-id"));
  expect(database.snapshots.size).toBe(3);
});

test("quota failure preserves current and historical directory records before a later retry", async () => {
  const { snapshots, commitError } = installLocalDirectoryDatabase();
  const directory = createIndexedDbLocalWorkbookDirectory();
  const doc = await directory.create("Model", "document", write("first"));
  for (let revision = 1; revision <= 5; revision++) {
    await directory.saveVersion(doc.id, revision, write(`rev-${revision + 1}`));
  }
  const before = await directory.list();
  commitError.mockReturnValueOnce(new DOMException("Quota", "QuotaExceededError"));
  await expect(directory.saveVersion(doc.id, 6, write("too-large"))).rejects.toMatchObject({
    code: "quota",
  });
  expect(await directory.list()).toEqual(before);
  expect(await directory.read(doc.id, 1)).toEqual(write("first"));
  expect(await directory.read(doc.id, 6)).toEqual(write("rev-6"));
  expect(snapshots.size).toBe(6);
  expect((await directory.saveVersion(doc.id, 6, write("rev-7"))).revision).toBe(7);
  await expect(directory.read(doc.id, 1)).rejects.toMatchObject({ code: "missing-document" });
  expect(await directory.read(doc.id, 7)).toEqual(write("rev-7"));
  expect(snapshots.size).toBe(6);
});
