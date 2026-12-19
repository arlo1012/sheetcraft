import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  runAutomation,
  type NumberScriptRequest,
} from "../../../modules/automation/run-automation";

const request: NumberScriptRequest = {
  source: "selection.map(v => Math.trunc(v))",
  language: "javascript",
  values: [1.25, -2.5],
};
const created: FakeWorker[] = [];
function last() {
  return created.at(-1)!;
}
class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    created.push(this);
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  created.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("sends the bounded program and a numeric copy exactly once", async () => {
  const controller = new AbortController();
  const result = runAutomation(request, controller.signal);
  const instance = last();
  expect(instance.postMessage.mock.calls).toEqual([[request]]);
  instance.onmessage!({ data: { result: [1, -2] } });
  await expect(result).resolves.toEqual([1, -2]);
  controller.abort();
  expect(instance.terminate).toHaveBeenCalledOnce();
  expect(instance.onmessage).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
test("an active request stops at its deadline, independent of a later request", async () => {
  const first = runAutomation(request, new AbortController().signal);
  const previous = last();
  vi.advanceTimersByTime(2999);
  const second = runAutomation(request, new AbortController().signal);
  vi.advanceTimersByTime(1);
  await expect(first).rejects.toMatchObject({ code: "timeout" });
  expect(previous.terminate).toHaveBeenCalledOnce();
  expect(previous.onmessage).toBeNull();
  expect(last().terminate).not.toHaveBeenCalled();
  last().onmessage!({ data: { result: [1, 2] } });
  await expect(second).resolves.toEqual([1, 2]);
});
test("revokes pending work on cancellation and refuses pre-aborted work", async () => {
  const task = new AbortController();
  const first = runAutomation(request, task.signal);
  const instance = last();
  task.abort();
  await expect(first).rejects.toMatchObject({ code: "aborted" });
  expect(instance.terminate).toHaveBeenCalledOnce();
  await expect(runAutomation(request, task.signal)).rejects.toMatchObject({ code: "aborted" });
  expect(last()).toBe(instance);
});
test.each([
  null,
  { result: [1] },
  { result: [1, Infinity] },
  { result: ["=1", 3] },
  { result: Object.assign([], { length: 2 }) },
  { code: "constructor", line: 1, column: 2 },
])("rejects invalid worker reply %j", async (data) => {
  const task = runAutomation(request, new AbortController().signal);
  last().onmessage!({ data });
  await expect(task).rejects.toMatchObject({ code: "unavailable" });
  expect(last().terminate).toHaveBeenCalledOnce();
});
test("reports safe locations only and disposes unavailable workers", async () => {
  const task = runAutomation(request, new AbortController().signal);
  last().onmessage!({ data: { code: "syntax", line: 3, column: 5, message: "private script" } });
  await expect(task).rejects.toMatchObject({
    code: "syntax",
    line: 3,
    column: 5,
    message: "syntax",
  });
  const broken = runAutomation(request, new AbortController().signal);
  last().onerror!();
  await expect(broken).rejects.toMatchObject({ code: "unavailable" });
  expect(last().terminate).toHaveBeenCalledOnce();
  vi.stubGlobal("Worker", undefined);
  await expect(runAutomation(request, new AbortController().signal)).rejects.toMatchObject({
    code: "unavailable",
  });
});

test("the office subset receives only the chosen sheets and returns typed edits", async () => {
  const task = runAutomation(
    { language: "vba", source: "Sub Example()\nEnd Sub", input: { sheets: [] } },
    new AbortController().signal,
  );
  const change = { kind: "value", sheet: "Summary", row: 1, column: 1, value: 17 };
  last().onmessage!({ data: { result: [change] } });
  await expect(task).resolves.toEqual([change]);
  const invalid = runAutomation(
    { language: "vba", source: "", input: { sheets: [] } },
    new AbortController().signal,
  );
  last().onmessage!({ data: { result: [{ kind: "network" }] } });
  await expect(invalid).rejects.toMatchObject({ code: "unavailable" });
});
