import { defineComponent, h, ref } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  setCellContent,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  useWorkbookPersistence,
  type UseWorkbookPersistenceOptions,
} from "../../../../modules/workbook-persistence/useWorkbookPersistence";
import type { WorkbookStore } from "../../../../modules/workbook-persistence/workbookStore";
import { asReceipt, createStore, savedCellValue } from "./fixture";

function createLargeMultiSheetWorkbook(): Workbook {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory() });
  const sheet1 = getActiveSheet(workbook);
  setCellContent(sheet1, { row: 0, column: 0 }, { kind: "literal", value: "s1" });
  const sheet2 = createSheet("Second", "sheet-2");
  insertSheet(workbook, sheet2);
  setCellContent(sheet2, { row: 0, column: 0 }, { kind: "literal", value: "s2" });
  const sheet3 = createSheet("Third", "sheet-3");
  insertSheet(workbook, sheet3);
  setCellContent(sheet3, { row: 0, column: 0 }, { kind: "literal", value: "s3" });
  return workbook;
}

function mountLargePersistence(options: {
  store: WorkbookStore;
  workbook?: Workbook;
  debounceMs?: number;
  largeWorkbookCellThreshold?: number;
  largeWorkbookDebounceMs?: number;
  idleTimeoutMs?: number;
  yieldBudgetMs?: number;
}) {
  let workbook = options.workbook ?? createLargeMultiSheetWorkbook();
  const revision = ref(0);
  let persistence: ReturnType<typeof useWorkbookPersistence> | undefined;
  const controllerOptions: UseWorkbookPersistenceOptions = {
    store: options.store,
    getWorkbook: () => workbook,
    getRevision: () => revision.value,
    replaceWorkbook: (nextWorkbook) => {
      workbook = nextWorkbook;
      revision.value += 1;
    },
    debounceMs: options.debounceMs ?? 10,
    largeWorkbookCellThreshold: options.largeWorkbookCellThreshold ?? 2,
    largeWorkbookDebounceMs: options.largeWorkbookDebounceMs ?? 50,
    idleTimeoutMs: options.idleTimeoutMs ?? 200,
    yieldBudgetMs: options.yieldBudgetMs ?? 8,
    channelName: null,
  };
  const wrapper = mount(
    defineComponent({
      setup() {
        persistence = useWorkbookPersistence(controllerOptions);
        return () => h("div");
      },
    }),
  );
  if (!persistence) {
    throw new Error("Workbook persistence did not initialize.");
  }

  function edit(value: string): void {
    setCellContent(getActiveSheet(workbook), { row: 0, column: 0 }, { kind: "literal", value });
    revision.value += 1;
  }

  return { edit, persistence, wrapper };
}

function mockIdleCallback() {
  const callbacks = new Map<number, () => void>();
  let nextId = 1;
  const requestIdleCallback = vi.fn((cb: IdleRequestCallback) => {
    const id = nextId++;
    callbacks.set(id, () => cb({ didTimeout: false, timeRemaining: () => 50 }));
    return id;
  });
  const cancelIdleCallback = vi.fn((id: number) => {
    callbacks.delete(id);
  });
  Object.defineProperty(globalThis, "requestIdleCallback", {
    configurable: true,
    writable: true,
    value: requestIdleCallback,
  });
  Object.defineProperty(globalThis, "cancelIdleCallback", {
    configurable: true,
    writable: true,
    value: cancelIdleCallback,
  });
  return {
    requestIdleCallback,
    cancelIdleCallback,
    flushIdle() {
      const pending = [...callbacks.values()];
      callbacks.clear();
      for (const run of pending) run();
    },
    pendingCount: () => callbacks.size,
  };
}

const originalRequestIdle = globalThis.requestIdleCallback;
const originalCancelIdle = globalThis.cancelIdleCallback;

afterEach(() => {
  vi.useRealTimers();
  if (originalRequestIdle === undefined) {
    Reflect.deleteProperty(globalThis, "requestIdleCallback");
  } else {
    Object.defineProperty(globalThis, "requestIdleCallback", {
      configurable: true,
      writable: true,
      value: originalRequestIdle,
    });
  }
  if (originalCancelIdle === undefined) {
    Reflect.deleteProperty(globalThis, "cancelIdleCallback");
  } else {
    Object.defineProperty(globalThis, "cancelIdleCallback", {
      configurable: true,
      writable: true,
      value: originalCancelIdle,
    });
  }
});

describe("useWorkbookPersistence idle & async large-workbook saving", () => {
  test("uses longer debounce and waits for requestIdleCallback on large workbooks", async () => {
    vi.useFakeTimers();
    const idle = mockIdleCallback();
    const save = vi.fn(async () => asReceipt(1, 100));
    const fixture = mountLargePersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;

    fixture.edit("idle-edit");
    await vi.advanceTimersByTimeAsync(10);
    expect(idle.requestIdleCallback).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(40);
    expect(idle.requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(idle.requestIdleCallback.mock.calls[0]?.[1]).toEqual({ timeout: 200 });
    expect(save).not.toHaveBeenCalled();

    idle.flushIdle();
    await vi.runAllTimersAsync();
    expect(save).toHaveBeenCalledTimes(1);
    expect(savedCellValue(save, 0)).toBe("idle-edit");
    expect(fixture.persistence.dirty.value).toBe(false);
    expect(fixture.persistence.savedAt.value).toBe(100);
    fixture.wrapper.unmount();
  });

  test("saveNow cancels a pending idle callback and flushes immediately", async () => {
    vi.useFakeTimers();
    const idle = mockIdleCallback();
    const save = vi.fn(async () => asReceipt(1, 200));
    const fixture = mountLargePersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;

    fixture.edit("urgent");
    await vi.advanceTimersByTimeAsync(50);
    expect(idle.pendingCount()).toBe(1);
    expect(save).not.toHaveBeenCalled();

    const ok = await fixture.persistence.saveNow();
    expect(ok).toBe(true);
    expect(idle.cancelIdleCallback).toHaveBeenCalledTimes(1);
    expect(idle.pendingCount()).toBe(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(savedCellValue(save, 0)).toBe("urgent");
    fixture.wrapper.unmount();
  });

  test("aborts stale async serialization when a newer edit arrives mid-yield", async () => {
    vi.useFakeTimers();
    const idle = mockIdleCallback();
    const save = vi.fn(async () => asReceipt(1, 300));
    const fixture = mountLargePersistence({
      store: createStore({ save }),
      yieldBudgetMs: 0,
    });
    await fixture.persistence.ready;

    fixture.edit("first");
    await vi.advanceTimersByTimeAsync(50);
    idle.flushIdle();
    // Newer edit arrives while serializeWorkbookAsync is yielded between sheets.
    fixture.edit("latest");
    await vi.runAllTimersAsync();

    expect(save).toHaveBeenCalledTimes(1);
    expect(savedCellValue(save, 0)).toBe("latest");
    expect(fixture.persistence.dirty.value).toBe(false);
    fixture.wrapper.unmount();
  });

  test("unmount cancels pending idle callback and synchronously flushes the last edit", async () => {
    vi.useFakeTimers();
    const idle = mockIdleCallback();
    const save = vi.fn(async () => asReceipt(1, 400));
    const fixture = mountLargePersistence({ store: createStore({ save }) });
    await fixture.persistence.ready;

    fixture.edit("before-unmount");
    await vi.advanceTimersByTimeAsync(50);
    expect(idle.pendingCount()).toBe(1);
    expect(save).not.toHaveBeenCalled();

    fixture.wrapper.unmount();
    expect(idle.cancelIdleCallback).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(savedCellValue(save, 0)).toBe("before-unmount");
  });
});
