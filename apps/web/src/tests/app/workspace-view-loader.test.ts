import { expect, onTestFinished, test, vi } from "vitest";
import { loadWorkspaceView } from "../../app/workspace-view-loader";

test("a missing stylesheet is retried for its owner and stops blocking after it loads", async () => {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  // Dispatch events ourselves. An href would make the DOM emulator start a network request.
  style.media = "screen";
  style.crossOrigin = "anonymous";
  style.dataset.testView = "compact";
  const current = () =>
    document.head.querySelector<HTMLLinkElement>('link[data-test-view="compact"]')!;
  onTestFinished(() => current()?.remove());

  await expect(
    loadWorkspaceView("compact", async () => {
      document.head.append(style);
      style.dispatchEvent(new Event("error"));
      throw new Error("offline");
    }),
  ).rejects.toThrow("offline");
  await expect(loadWorkspaceView("assistant", async () => 1)).resolves.toBe(1);
  expect(current()).toBe(style);

  const failed = loadWorkspaceView("compact", async () => 2);
  const retry = current();
  expect(retry).not.toBe(style);
  expect(retry.media).toBe(style.media);
  expect(retry.crossOrigin).toBe(style.crossOrigin);
  retry.dispatchEvent(new Event("error"));
  await expect(failed).rejects.toThrow("Stylesheet unavailable");

  const pending = loadWorkspaceView("compact", async () => 3);
  const loaded = current();
  expect(loaded).not.toBe(retry);
  loaded.dispatchEvent(new Event("load"));
  await expect(pending).resolves.toBe(3);
  await expect(loadWorkspaceView("compact", async () => 4)).resolves.toBe(4);
  expect(current()).toBe(loaded);
});

test("an unresponsive view times out and cannot replace a later retry", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  let resolve!: (value: string) => void;
  const stalled = new Promise<string>((done) => {
    resolve = done;
  });
  const result = vi.fn();
  const timed = loadWorkspaceView("assistant", () => stalled).then(result);
  const rejected = expect(timed).rejects.toThrow("View load timed out");
  await vi.advanceTimersByTimeAsync(15_000);
  await rejected;
  await loadWorkspaceView("assistant", async () => "retry").then(result);
  resolve("stale");
  await vi.runAllTimersAsync();
  expect(result.mock.calls).toEqual([["retry"]]);
  expect(vi.getTimerCount()).toBe(0);
});
