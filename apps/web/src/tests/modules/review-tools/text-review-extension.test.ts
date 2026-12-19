import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createWorkbook, getActiveSheet, setCellValue } from "@sheetcraft/core/workbook";
import { useTextReviewExtension } from "../../../modules/review-tools/useTextReviewExtension";

class FakeWorker {
  static workers = new Set<FakeWorker>();
  onmessage?: (event: MessageEvent) => void;
  onerror?: () => void;
  postMessage = vi.fn();
  terminate = vi.fn(() => FakeWorker.workers.delete(this));
  constructor() {
    FakeWorker.workers.add(this);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeWorker.workers.clear();
});

function mountExtension() {
  const workbook = createWorkbook({ id: "book", sheetId: "one" });
  const sheet = getActiveSheet(workbook);
  const start = { row: 0, column: 0 };
  setCellValue(sheet, start, "teh");
  const generation = ref(0);
  const focus = vi.fn();
  const execute = vi.fn(() => true);
  const notifyError = vi.fn();
  const getSheet = vi.fn(() => sheet);
  const owner = effectScope();
  const extension = owner.run(() =>
    useTextReviewExtension({
      t: (key) => key,
      notifyError,
      focus,
      getWorkbook: () => workbook,
      getSheet,
      getGeneration: () => generation.value,
      getRevision: () => 0,
      getSelection: () => ({ start, end: start }),
      isBusy: () => false,
      finishEditing: () => true,
      execute,
    }),
  )!;
  return { extension, generation, getSheet, owner, focus, execute, notifyError };
}

test("fifty activation cycles leave no watchers, workers, stale callbacks or timeouts", async () => {
  const { extension, owner, getSheet, generation, focus, execute, notifyError } = mountExtension();
  expect(extension.active.value).toBeUndefined();
  for (let i = 0; i < 50; i++) {
    extension.setEnabled(true);
    await extension.open("spelling");
    expect(extension.mode.value).toBe("spelling");
    expect(FakeWorker.workers.size).toBe(1);
    const worker = [...FakeWorker.workers][0]!;
    expect(worker.postMessage).toHaveBeenCalledOnce();
    const callback = worker.onmessage!;
    const failure = worker.onerror!;
    const stale = extension.active.value!;
    extension.setEnabled(false);
    expect(FakeWorker.workers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(extension.active.value).toBeUndefined();
    expect(worker.terminate).toHaveBeenCalledOnce();
    callback(
      new MessageEvent("message", {
        data: {
          ok: true,
          result: { conversions: [{ cell: 0, text: "changed" }], issues: [], truncated: false },
        },
      }),
    );
    failure();
    stale.open("to-traditional");
    await extension.open("spelling");
    expect(FakeWorker.workers.size).toBe(0);
    getSheet.mockClear();
    generation.value++;
    await nextTick();
    expect(getSheet).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(i + 1);
  }
  expect(execute).not.toHaveBeenCalled();
  expect(notifyError).not.toHaveBeenCalled();
  owner.stop();
});

test("discard load completion after deactivation, document switch or owner disposal", async () => {
  const { extension, owner, generation } = mountExtension();
  const pending = extension.open("spelling");
  extension.setEnabled(false);
  await pending;
  extension.setEnabled(true);
  const oldBook = extension.open("spelling");
  generation.value++;
  await oldBook;
  const last = extension.open("spelling");
  owner.stop();
  await last;
  expect(extension.active.value).toBeUndefined();
  expect(FakeWorker.workers.size).toBe(0);
});

test("one activation wins concurrent requests and failure to create a worker is recoverable", async () => {
  const { extension, owner } = mountExtension();
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        throw new Error("offline");
      }
    },
  );
  await Promise.all([extension.open("spelling"), extension.open("spelling")]);
  expect(extension.active.value?.error.value).toBe("review.textReviewFailed");
  expect(extension.active.value?.busy.value).toBe(false);
  vi.stubGlobal("Worker", FakeWorker);
  extension.active.value!.run();
  expect(FakeWorker.workers.size).toBe(1);
  owner.stop();
  expect(FakeWorker.workers.size).toBe(0);
});
