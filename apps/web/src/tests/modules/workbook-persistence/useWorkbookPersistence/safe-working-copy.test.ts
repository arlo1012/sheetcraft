import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { afterEach, expect, test, vi } from "vitest";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { installDatabase } from "../indexedDbWorkbookStore/fixture";
import { createWorkbookWithValue, mountPersistence } from "./fixture";

afterEach(() => vi.unstubAllGlobals());

async function fixture() {
  const database = installDatabase();
  const store = createIndexedDbWorkbookStore();
  await store.save(serializeWorkbook(createWorkbookWithValue("opened document")), undefined);
  const mounted = mountPersistence({ store, debounceMs: 60_000 });
  await mounted.persistence.ready;
  return { ...mounted, ...database, store };
}

test("a protected blank switch flushes recent edits and keeps the previous workbook restorable", async () => {
  const f = await fixture();
  try {
    f.edit("recent edit before the debounce");
    await f.persistence.replaceDocument(createWorkbookWithValue(), { preserveCurrent: true });
    expect(f.value()).toBeUndefined();
    const [previous] = await f.persistence.history!.list();
    expect(previous).toMatchObject({ reason: "replace", revision: 2 });
    expect(await f.persistence.history!.restore(previous!.id)).toBe("restored");
    expect(f.value()).toBe("recent edit before the debounce");
  } finally {
    f.wrapper.unmount();
  }
});

test("an already saved stale tab cannot replace the more recent current record", async () => {
  const f = await fixture();
  try {
    const otherTab = createIndexedDbWorkbookStore();
    const updated = serializeWorkbook(createWorkbookWithValue("newer tab"));
    await otherTab.save(updated, 1);
    const history = await f.store.history!.list();
    await expect(
      f.persistence.replaceDocument(createWorkbookWithValue(), { preserveCurrent: true }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(f.value()).toBe("opened document");
    expect(f.persistence.error.value).toBe("conflict");
    expect((await otherTab.load())?.snapshot).toEqual(updated);
    expect(await f.store.history!.list()).toEqual(history);
  } finally {
    f.wrapper.unmount();
  }
});

test("archive transaction quota failure keeps the most recent edit in memory and on disk", async () => {
  const f = await fixture();
  try {
    f.edit("edit saved before the attempted switch");
    f.commit
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(new DOMException("Full", "QuotaExceededError"));
    await expect(
      f.persistence.replaceDocument(createWorkbookWithValue(), { preserveCurrent: true }),
    ).rejects.toMatchObject({ code: "quota" });
    expect(f.value()).toBe("edit saved before the attempted switch");
    expect((await f.store.load())?.snapshot).toEqual(serializeWorkbook(f.getWorkbook()));
    expect(await f.store.history!.list()).toMatchObject([{ reason: "auto", revision: 1 }]);
  } finally {
    f.wrapper.unmount();
  }
});

test("the checked replacement refuses to discard an unarchivable raw record", async () => {
  const { rows } = installDatabase();
  const raw = { snapshot: "damaged original without a valid revision" };
  rows.set("current", raw);
  const store = createIndexedDbWorkbookStore();
  await expect(
    store.replaceIfUnchanged!(serializeWorkbook(createWorkbookWithValue()), undefined),
  ).rejects.toMatchObject({ code: "invalid-record" });
  expect(rows.get("current")).toEqual(raw);
  expect(await store.history!.list()).toEqual([]);
});
