import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { afterEach, expect, test, vi } from "vitest";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { installDatabase } from "../indexedDbWorkbookStore/fixture";
import { createWorkbookWithValue, mountPersistence } from "./fixture";

afterEach(() => vi.unstubAllGlobals());

test.each(["reload", "reset"] as const)(
  "a failed %s cannot let a leave save overwrite an unreadable local copy",
  async (mode) => {
    const { rows, commit } = installDatabase();
    const receipt = { revision: 7, savedAt: Date.now() };
    const snapshot = { version: 999, retained: "original" };
    rows.set("current", { ...receipt, snapshot });
    rows.set("current:meta", { ...receipt, historyCheckedAt: receipt.savedAt });
    const store = createIndexedDbWorkbookStore();
    const f = mountPersistence({ store });
    try {
      await f.persistence.ready;
      expect(f.persistence.error.value).toBe("invalid-snapshot");
      if (mode === "reload") {
        vi.spyOn(store, "load").mockRejectedValueOnce(new WorkbookStoreError("unavailable"));
        expect(await f.persistence.reload()).toBe(false);
      } else {
        commit.mockReturnValueOnce(new DOMException("Full", "QuotaExceededError"));
        expect(await f.persistence.resetDocument()).toBe(false);
      }
      expect(f.persistence.dirty.value).toBe(false);
      expect(await f.persistence.saveNow()).toBe(false);
      if (mode === "reload") expect(f.persistence.error.value).toBe("invalid-snapshot");
      f.edit("draft");
      expect(await f.persistence.saveNow()).toBe(false);
      expect(await f.persistence.readRecoverySnapshot()).toEqual(snapshot);
      expect(await store.history!.list()).toEqual([]);
      expect(await f.persistence.resetDocument()).toBe(true);
      const [backup] = await store.history!.list();
      expect((await store.history!.read(backup!.id))?.snapshot).toEqual(snapshot);
      f.edit("safe to save");
      expect(await f.persistence.saveNow()).toBe(true);
    } finally {
      f.wrapper.unmount();
    }
  },
);

test("a failed reset keeps a malformed record protected until confirmed import", async () => {
  const { rows, commit } = installDatabase();
  rows.set("current", { snapshot: "damaged" });
  const store = createIndexedDbWorkbookStore();
  const f = mountPersistence({ store });
  try {
    await f.persistence.ready;
    expect(f.persistence.error.value).toBe("invalid-record");
    commit.mockReturnValueOnce(new DOMException("Full", "QuotaExceededError"));
    expect(await f.persistence.resetDocument()).toBe(false);
    expect(f.persistence.error.value).toBe("quota");
    expect(await f.persistence.saveNow()).toBe(false);
    expect(await f.persistence.readRecoverySnapshot()).toBe("damaged");
    await f.persistence.replaceDocument(createWorkbookWithValue("imported"));
    expect(f.value()).toBe("imported");
    f.edit("after import");
    expect(await f.persistence.saveNow()).toBe(true);
  } finally {
    f.wrapper.unmount();
  }
});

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

test("a conflicting draft save stops import before staging and preserves both versions", async () => {
  const f = await fixture();
  try {
    const updated = serializeWorkbook(createWorkbookWithValue("other tab"));
    await createIndexedDbWorkbookStore().save(updated, 1);
    f.edit("unsaved here");
    const prepare = vi.fn(async () => {});
    await expect(
      f.persistence.replaceDocument(createWorkbookWithValue("imported"), { prepare }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(prepare).not.toHaveBeenCalled();
    expect(f.persistence.error.value).toBe("conflict");
    expect(f.value()).toBe("unsaved here");
    expect((await f.store.load())?.snapshot).toEqual(updated);
  } finally {
    f.wrapper.unmount();
  }
});

test("import cannot demote a newer tab to history even if the current tab has no local edits", async () => {
  const f = await fixture();
  try {
    const updated = serializeWorkbook(createWorkbookWithValue("other edit during staging"));
    const otherTab = createIndexedDbWorkbookStore();
    const prepare = async () => {
      await otherTab.save(updated, 1);
    };
    await expect(
      f.persistence.replaceDocument(createWorkbookWithValue("imported"), { prepare }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(f.value()).toBe("opened document");
    expect(f.persistence.error.value).toBe("conflict");
    expect((await otherTab.load())?.snapshot).toEqual(updated);
    expect(await f.store.history!.list()).toMatchObject([{ reason: "auto", revision: 1 }]);
  } finally {
    f.wrapper.unmount();
  }
});

test.each(["import", "reset"] as const)(
  "%s cannot overwrite an invalid copy repaired in a different tab",
  async (mode) => {
    const { rows } = installDatabase();
    rows.set("current", { snapshot: "broken" });
    const store = createIndexedDbWorkbookStore();
    const f = mountPersistence({ store });
    try {
      await f.persistence.ready;
      expect(f.persistence.error.value).toBe("invalid-record");
      const recovered = serializeWorkbook(createWorkbookWithValue("recovered elsewhere"));
      await createIndexedDbWorkbookStore().replace(recovered);
      if (mode === "reset") expect(await f.persistence.resetDocument()).toBe(false);
      else
        await expect(
          f.persistence.replaceDocument(createWorkbookWithValue("imported")),
        ).rejects.toMatchObject({ code: "conflict" });
      expect(f.persistence.error.value).toBe("conflict");
      expect((await store.load())?.snapshot).toEqual(recovered);
      expect(await store.history!.list()).toEqual([]);
    } finally {
      f.wrapper.unmount();
    }
  },
);

test.each(["import", "reset"] as const)(
  "explicit %s still recovers an unreadable local copy",
  async (mode) => {
    const { rows } = installDatabase();
    rows.set("current", { snapshot: "broken" });
    const store = createIndexedDbWorkbookStore();
    const f = mountPersistence({ store });
    try {
      await f.persistence.ready;
      expect(f.persistence.error.value).toBe("invalid-record");
      if (mode === "reset") expect(await f.persistence.resetDocument()).toBe(true);
      else await f.persistence.replaceDocument(createWorkbookWithValue("imported"));
      expect(f.value()).toBe(mode === "reset" ? undefined : "imported");
      expect(f.persistence.error.value).toBeUndefined();
      expect((await store.load())?.snapshot).toEqual(serializeWorkbook(f.getWorkbook()));
    } finally {
      f.wrapper.unmount();
    }
  },
);
