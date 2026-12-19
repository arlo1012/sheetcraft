import type { WorkbookSnapshot } from "@sheetcraft/core/serialization";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createIndexedDbWorkbookStore } from "../../../../modules/workbook-persistence/indexedDbWorkbookStore";
import { installDatabase, validRecord } from "./fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("IndexedDB workbook store", () => {
  test("exports an unreadable snapshot verbatim without changing the recovery record", async () => {
    const { rows, put } = installDatabase();
    const store = createIndexedDbWorkbookStore();
    const damaged = { revision: 4, savedAt: 10, snapshot: '{"version":117,' };
    rows.set("current", damaged);
    await expect(store.load()).rejects.toMatchObject({ code: "invalid-record" });
    expect(await store.readRecoverySnapshot!()).toBe(damaged.snapshot);
    expect(rows.get("current")).toEqual(damaged);
    const envelope = { revision: -1, extra: "unrecognized" };
    rows.set("current", envelope);
    expect(await store.readRecoverySnapshot!()).toEqual(envelope);
    expect(put).not.toHaveBeenCalled();
  });

  test("reopens an unexpectedly closed connection and retains revision checks", async () => {
    const { database } = installDatabase(validRecord(3));
    const store = createIndexedDbWorkbookStore();
    expect((await store.load())?.revision).toBe(3);
    vi.mocked(database.transaction).mockImplementation(() => {
      throw new DOMException("Database closed", "InvalidStateError");
    });
    database.onclose?.(new Event("close"));

    const { put } = installDatabase(validRecord(4));
    await expect(store.save({} as WorkbookSnapshot, 3)).rejects.toMatchObject({ code: "conflict" });
    expect(put).not.toHaveBeenCalled();
    expect((await store.load())?.revision).toBe(4);
    expect((await store.save({} as WorkbookSnapshot, 4)).revision).toBe(5);
    expect(indexedDB.open).toHaveBeenCalledOnce();
  });

  test("rejects a blocked open even when the request error getter cannot be read", async () => {
    const request = {
      onblocked: null,
      onerror: null,
      onupgradeneeded: null,
      onsuccess: null,
    } as unknown as IDBOpenDBRequest;
    Object.defineProperty(request, "error", {
      get: () => {
        throw new DOMException("Pending request", "InvalidStateError");
      },
    });
    vi.stubGlobal("indexedDB", { open: vi.fn(() => request) });

    const loading = createIndexedDbWorkbookStore().load();
    request.onblocked?.(new Event("blocked") as IDBVersionChangeEvent);

    await expect(loading).rejects.toMatchObject({ code: "unavailable" });
  });

  test("does not overflow a normal save revision", async () => {
    const { abort, put } = installDatabase(validRecord(Number.MAX_SAFE_INTEGER));

    await expect(
      createIndexedDbWorkbookStore().save({} as WorkbookSnapshot, Number.MAX_SAFE_INTEGER),
    ).rejects.toMatchObject({ code: "invalid-record" });

    expect(abort).toHaveBeenCalledOnce();
    expect(put).not.toHaveBeenCalled();
  });

  test("recovers a maximum revision through an explicit replacement", async () => {
    const { put } = installDatabase(validRecord(Number.MAX_SAFE_INTEGER));

    const receipt = await createIndexedDbWorkbookStore().replace({} as WorkbookSnapshot);

    expect(receipt.revision).toBe(1);
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ revision: 1 }), "current");
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ revision: 1 }), "current:meta");
  });

  test("checks revision via current:meta on save without reading the full snapshot", async () => {
    const { get, put, rows } = installDatabase(validRecord(3));
    rows.set("current:meta", { revision: 3, savedAt: 10, historyCheckedAt: Date.now() });

    const receipt = await createIndexedDbWorkbookStore().save({} as WorkbookSnapshot, 3);
    expect(receipt.revision).toBe(4);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("current:meta");
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 }), "current:meta");
  });
});
