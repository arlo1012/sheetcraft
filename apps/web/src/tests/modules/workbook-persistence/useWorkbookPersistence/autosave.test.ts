import { afterEach, describe, expect, test, vi } from "vitest";
import { WorkbookStoreError } from "../../../../modules/workbook-persistence/workbookStore";
import { asReceipt, createStore, deferred, mountPersistence, savedCellValue } from "./fixture";

afterEach(() => {
  vi.useRealTimers();
});

describe("useWorkbookPersistence autosave", () => {
  test("writes the current workbook when manually saving an empty store before any edit", async () => {
    const save = vi.fn(async () => asReceipt(1, 10));
    const fixture = mountPersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;

    expect(await fixture.persistence.saveNow()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(fixture.persistence.savedAt.value).toBe(10);
    fixture.wrapper.unmount();
  });

  test.each([0, 1])("saves each edit once with %i ms of debounce elapsed", async (elapsed) => {
    vi.useFakeTimers();
    const firstWrite = deferred<ReturnType<typeof asReceipt>>();
    const secondWrite = deferred<ReturnType<typeof asReceipt>>();
    const save = vi
      .fn()
      .mockImplementationOnce(() => firstWrite.promise)
      .mockImplementationOnce(() => secondWrite.promise);
    const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
    await fixture.persistence.ready;

    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);

    fixture.edit("latest");
    await vi.advanceTimersByTimeAsync(elapsed);
    firstWrite.resolve(asReceipt(1, 10));
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    secondWrite.resolve(asReceipt(2, 20));
    await Promise.resolve();
    await Promise.resolve();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1]).toBe(1);
    expect(savedCellValue(save, 0)).toBe("first");
    expect(savedCellValue(save, 1)).toBe("latest");
    expect(fixture.persistence.dirty.value).toBe(false);
    expect(fixture.persistence.savedAt.value).toBe(20);
    fixture.wrapper.unmount();
  });

  test("joins overlapping saves and skips obsolete intermediate edits", async () => {
    vi.useFakeTimers();
    const first = deferred<ReturnType<typeof asReceipt>>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(asReceipt(2));
    const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
    await fixture.persistence.ready;
    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(1);
    fixture.edit("intermediate");
    const manual = fixture.persistence.saveNow();
    await vi.advanceTimersByTimeAsync(1);
    fixture.edit("latest");
    expect(save).toHaveBeenCalledOnce();
    first.resolve(asReceipt(1));

    expect(await manual).toBe(true);
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(2);
    expect(savedCellValue(save, 1)).toBe("latest");
    expect(save.mock.calls[1]?.[1]).toBe(1);
    fixture.wrapper.unmount();
  });

  test("repeated leave saves share one write for an unchanged revision", async () => {
    vi.useFakeTimers();
    const first = deferred<ReturnType<typeof asReceipt>>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(asReceipt(2));
    const fixture = mountPersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;
    fixture.edit("only");
    const requests = [fixture.persistence.saveNow(), fixture.persistence.saveNow()];
    await vi.advanceTimersByTimeAsync(0);
    first.resolve(asReceipt(1));

    expect(await Promise.all(requests)).toEqual([true, true]);
    expect(save).toHaveBeenCalledOnce();
    fixture.wrapper.unmount();
  });

  test("captures a leave save before the workspace unmounts in the same turn", async () => {
    const save = vi.fn(async () => asReceipt(1));
    const fixture = mountPersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;
    fixture.edit("last edit");
    const leaving = fixture.persistence.saveNow();
    fixture.wrapper.unmount();
    await leaving;

    expect(save).toHaveBeenCalledOnce();
    expect(savedCellValue(save, 0)).toBe("last edit");
  });

  test("preserves a new edit made just as the previous receipt arrives", async () => {
    vi.useFakeTimers();
    const first = deferred<ReturnType<typeof asReceipt>>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(asReceipt(2));
    const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
    await fixture.persistence.ready;
    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(1);
    first.resolve(asReceipt(1));
    await Promise.resolve();
    expect(fixture.persistence.dirty.value).toBe(false);
    fixture.edit("latest");
    const leaving = fixture.persistence.saveNow();
    fixture.wrapper.unmount();
    await leaving;
    expect(save).toHaveBeenCalledTimes(2);
    expect(savedCellValue(save, 1)).toBe("latest");
  });

  test.each(["success", "conflict"] as const)(
    "flushes the last edit after unmount only on previous write success (%s)",
    async (outcome) => {
      vi.useFakeTimers();
      const first = deferred<ReturnType<typeof asReceipt>>();
      const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(asReceipt(2));
      const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
      await fixture.persistence.ready;
      fixture.edit("first");
      await vi.advanceTimersByTimeAsync(1);
      fixture.edit("at exit");
      const leaving = fixture.persistence.saveNow();
      fixture.wrapper.unmount();
      fixture.edit("after unmount");
      expect(save).toHaveBeenCalledOnce();
      if (outcome === "success") first.resolve(asReceipt(1));
      else first.reject(new WorkbookStoreError("conflict"));
      await leaving;
      await vi.runAllTimersAsync();

      expect(save).toHaveBeenCalledTimes(outcome === "success" ? 2 : 1);
      if (outcome === "success") {
        expect(savedCellValue(save, 1)).toBe("at exit");
        expect(save.mock.calls[1]?.[1]).toBe(1);
      }
    },
  );

  test("resumes saving dirty local edits when a reload finds no stored document", async () => {
    vi.useFakeTimers();
    const save = vi.fn(async () => asReceipt(1));
    const fixture = mountPersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;
    fixture.edit("local");
    expect(await fixture.persistence.reload()).toBe(false);
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledOnce();
    expect(savedCellValue(save, 0)).toBe("local");
    expect(fixture.persistence.dirty.value).toBe(false);
    fixture.wrapper.unmount();
  });

  test("allows a manual retry after a quota failure without scheduling retries", async () => {
    vi.useFakeTimers();
    const save = vi
      .fn()
      .mockRejectedValueOnce(new WorkbookStoreError("quota"))
      .mockResolvedValueOnce(asReceipt(1, 10));
    const fixture = mountPersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;
    fixture.edit("retry");

    expect(await fixture.persistence.saveNow()).toBe(false);
    expect(fixture.persistence.error.value).toBe("quota");
    fixture.edit("latest");
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    expect(await fixture.persistence.saveNow()).toBe(true);
    expect(fixture.persistence.error.value).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(2);
    expect(savedCellValue(save, 1)).toBe("latest");
    fixture.wrapper.unmount();
  });

  test("retries the latest draft once when the user saves and immediately leaves after failure", async () => {
    vi.useFakeTimers();
    const first = deferred<ReturnType<typeof asReceipt>>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(asReceipt(1));
    const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
    await fixture.persistence.ready;
    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(1);
    fixture.edit("latest");
    await vi.advanceTimersByTimeAsync(1);
    first.reject(new WorkbookStoreError("quota"));
    await vi.runAllTimersAsync();

    expect(fixture.persistence.error.value).toBe("quota");
    expect(fixture.persistence.dirty.value).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    const retry = fixture.persistence.saveNow();
    fixture.wrapper.unmount();
    await retry;
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1]).toBeUndefined();
    expect(savedCellValue(save, 1)).toBe("latest");
  });

  test("stops automatic writes after a compare-and-swap conflict", async () => {
    vi.useFakeTimers();
    const save = vi.fn(async () => {
      throw new WorkbookStoreError("conflict");
    });
    const fixture = mountPersistence({ store: createStore({ save }), debounceMs: 1 });
    await fixture.persistence.ready;
    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
    fixture.edit("second");
    await vi.advanceTimersByTimeAsync(1);

    expect(fixture.persistence.error.value).toBe("conflict");
    expect(save).toHaveBeenCalledTimes(1);
    fixture.wrapper.unmount();
  });
});
