import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { installDatabase, validRecord } from "./fixture";

const interval = 5 * 60_000;
const quota = new DOMException("Storage full", "QuotaExceededError");

function snapshot(value: string): WorkbookSnapshot {
  return { value } as unknown as WorkbookSnapshot;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("IndexedDB workbook history", () => {
  test("backs up the first overwritten version and then at most once per five minutes", async () => {
    const { get } = installDatabase();
    const now = vi.spyOn(Date, "now").mockReturnValue(10);
    const store = createIndexedDbWorkbookStore();
    await store.save(snapshot("A"), undefined);
    expect(await store.history!.list()).toEqual([]);

    now.mockReturnValue(2 * interval);
    await store.save(snapshot("B"), 1);
    now.mockReturnValue(3 * interval - 1);
    get.mockClear();
    await store.save(snapshot("C"), 2);
    expect(get.mock.calls).toEqual([["current:meta"]]);

    now.mockReturnValue(3 * interval);
    await store.save(snapshot("D"), 3);
    get.mockClear();
    const history = createIndexedDbWorkbookStore().history!;
    const entries = await history.list();
    expect(get.mock.calls).toEqual([["history:index"]]);
    expect(entries).toEqual([
      { id: expect.any(String), revision: 3, savedAt: 3 * interval - 1, reason: "auto" },
      { id: expect.any(String), revision: 1, savedAt: 10, reason: "auto" },
    ]);
    expect((await history.read(entries[0]!.id))?.snapshot).toEqual(snapshot("C"));
    expect((await history.read(entries[1]!.id))?.snapshot).toEqual(snapshot("A"));
  });

  test("upgrades a legacy current-only record in one read and checks its revision", async () => {
    const { get, rows } = installDatabase(validRecord(7));
    rows.delete("current:meta");
    const store = createIndexedDbWorkbookStore();
    await expect(store.save(snapshot("A"), 5)).rejects.toMatchObject({ code: "conflict" });
    get.mockClear();
    await store.save(snapshot("A"), 7);
    expect(get.mock.calls).toEqual([["current:meta"], ["current"], ["history:index"]]);
    expect(await store.history!.list()).toMatchObject([{ revision: 7, reason: "auto" }]);
    expect(rows.get("current:meta")).toMatchObject({ revision: 8 });
  });

  test("can restore the oldest of five entries while its slot is evicted", async () => {
    const { rows } = installDatabase();
    vi.spyOn(Date, "now").mockReturnValue(100);
    const store = createIndexedDbWorkbookStore();
    const history = store.history!;
    for (const value of ["A", "B", "C", "D", "E", "F"]) {
      await store.replace(snapshot(value));
    }
    const before = await history.list();
    expect(before.map((entry) => entry.revision)).toEqual([5, 4, 3, 2, 1]);
    expect(before.every((entry) => entry.reason === "replace")).toBe(true);
    const oldest = before[4]!.id;
    expect(await history.restore(oldest, 6)).toEqual({ revision: 7, savedAt: 100 });
    expect(await store.load()).toEqual({ revision: 7, savedAt: 100, snapshot: snapshot("A") });
    const after = await history.list();
    expect(after.map((entry) => entry.revision)).toEqual([6, 5, 4, 3, 2]);
    expect(after[0]!.reason).toBe("restore");
    expect((await history.read(after[0]!.id))?.snapshot).toEqual(snapshot("F"));
    expect(await history.read(oldest)).toBeUndefined();
    expect([...rows.keys()].filter((key) => key.startsWith("history:snapshot:"))).toHaveLength(5);
    await expect(history.restore(oldest, 7)).rejects.toMatchObject({ code: "conflict" });
    expect((await store.load())?.revision).toBe(7);
  });

  test("rechecks the current revision even if the caller expects no valid record", async () => {
    installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    await store.replace(snapshot("B"));
    const history = store.history!;
    const [entry] = await history.list();
    await createIndexedDbWorkbookStore().save(snapshot("C"), 2);
    await expect(history.restore(entry!.id, 2)).rejects.toMatchObject({ code: "conflict" });
    await expect(history.restore(entry!.id, undefined)).rejects.toMatchObject({ code: "conflict" });
    expect((await store.load())?.snapshot).toEqual(snapshot("C"));
    expect(await history.list()).toEqual([entry]);
  });

  test("recovers from a corrupt or missing current envelope without retaining invalid data", async () => {
    const { rows } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    const history = store.history!;
    await store.save(snapshot("B"), 1);
    const [entry] = await history.list();
    rows.set("current", { revision: 2, savedAt: 20, snapshot: null });
    await expect(store.load()).rejects.toMatchObject({ code: "invalid-record" });
    expect((await history.restore(entry!.id, undefined)).revision).toBe(3);
    rows.delete("current");
    expect((await history.restore(entry!.id, undefined)).revision).toBe(4);
    expect(await history.list()).toEqual([entry]);
  });

  test("preserves an unrecognized snapshot only after verifying its envelope revision", async () => {
    installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    const newer = { ...snapshot("Newer app"), version: 999 } as unknown as WorkbookSnapshot;
    await store.save(newer, 1);
    const history = store.history!;
    const [entry] = await history.list();
    await expect(history.restore(entry!.id, 1)).rejects.toMatchObject({ code: "conflict" });
    expect((await history.restore(entry!.id, 2)).revision).toBe(3);
    const [backup] = await history.list();
    expect((await history.read(backup!.id))?.snapshot).toEqual(newer);
  });

  test("rejects a damaged history record before touching the current copy", async () => {
    const { rows } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    const history = store.history!;
    await store.replace(snapshot("B"));
    const [entry] = await history.list();
    rows.set(`history:snapshot:${entry!.id}`, validRecord(8));
    await expect(history.read(entry!.id)).rejects.toMatchObject({ code: "invalid-record" });
    await expect(history.restore(entry!.id, 2)).rejects.toMatchObject({ code: "invalid-record" });
    expect((await store.load())?.snapshot).toEqual(snapshot("B"));
  });

  test("retries a failed automatic backup once and throttles further attempts", async () => {
    const { commit, get } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    commit.mockReturnValueOnce(quota);
    expect((await store.save(snapshot("B"), 1)).revision).toBe(2);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(await store.history!.list()).toEqual([]);
    get.mockClear();
    await store.save(snapshot("C"), 2);
    expect(get.mock.calls).toEqual([["current:meta"]]);
  });

  test("reports persistent quota failures and keeps the previous workbook", async () => {
    const { commit } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    commit.mockReturnValue(quota);
    await expect(store.save(snapshot("B"), 1)).rejects.toMatchObject({ code: "quota" });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(await store.load()).toEqual(validRecord(1));
    expect(await store.history!.list()).toEqual([]);
  });

  test("preserves a broken index without blocking normal saves", async () => {
    const { rows } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    const damaged = [{ id: "broken" }];
    rows.set("history:index", damaged);
    await expect(store.history!.list()).rejects.toMatchObject({ code: "invalid-record" });
    await expect(store.replace(snapshot("B"))).rejects.toMatchObject({ code: "invalid-record" });
    expect(await store.load()).toEqual(validRecord(1));
    expect((await store.save(snapshot("C"), 1)).revision).toBe(2);
    expect(rows.get("history:index")).toEqual(damaged);
  });

  test("checks for a competing write again before a quota retry", async () => {
    const { commit, rows } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    commit.mockImplementationOnce(() => {
      rows.set("current", validRecord(2));
      rows.set("current:meta", { revision: 2, savedAt: 10 });
      return quota;
    });
    await expect(store.save(snapshot("B"), 1)).rejects.toMatchObject({ code: "conflict" });
    expect(await store.load()).toEqual(validRecord(2));
    expect(await store.history!.list()).toEqual([]);
  });

  test("never silently drops a backup on explicit replacement or restore", async () => {
    const { commit, rows } = installDatabase(validRecord(1));
    const store = createIndexedDbWorkbookStore();
    for (let i = 0; i < 5; i++) await store.replace(snapshot(String(i)));
    const before = new Map(rows);
    const [entry] = await store.history!.list();
    commit.mockReturnValue(quota);
    await expect(store.replace(snapshot("C"))).rejects.toMatchObject({ code: "quota" });
    await expect(store.history!.restore(entry!.id, 6)).rejects.toMatchObject({ code: "quota" });
    expect(rows).toEqual(before);
  });
});
