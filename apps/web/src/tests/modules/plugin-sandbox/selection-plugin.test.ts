import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createSelectionPluginSandbox,
  parseSelectionPluginManifest,
  selectionStatisticsExample,
  selectionTruncateExample,
} from "../../../modules/plugin-sandbox";

const example = JSON.parse(selectionStatisticsExample) as Record<string, unknown>;
const truncate = JSON.parse(selectionTruncateExample) as Record<string, unknown>;

class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  close = vi.fn();

  receive(data: unknown) {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

const channels: Array<{ port1: TestPort; port2: TestPort }> = [];
class TestChannel {
  port1 = new TestPort();
  port2 = new TestPort();
  constructor() {
    channels.push(this);
  }
}

beforeEach(() => {
  channels.length = 0;
  vi.stubGlobal("MessageChannel", TestChannel);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function openFrame() {
  const frame = document.querySelector("iframe")!;
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  const documentToken = /<script nonce="([a-f0-9]{32})"/u.exec(frame.srcdoc)?.[1];
  frame.dispatchEvent(new Event("load"));
  return { frame, documentToken, post, channel: channels.at(-1)! };
}

function hello(documentToken: string | undefined, protocolVersion = 1) {
  return { type: "selection-plugin:ready", protocolVersion, documentToken };
}

describe("selection plug-in manifests", () => {
  test("parses a versioned set of typed numeric capabilities and freezes the resulting data", () => {
    const manifest = parseSelectionPluginManifest(selectionStatisticsExample);
    expect(manifest.id).toBe("selection-statistics");
    expect(manifest.permissions).toEqual(["selection:read:numbers"]);
    expect(manifest.program.kind).toBe("statistics");
    if (manifest.program.kind === "statistics")
      expect(Object.isFrozen(manifest.program.metrics)).toBe(true);
  });

  test.each([
    ["source instead of JSON", "<script>0</script>"],
    [
      "extra permission",
      JSON.stringify({ ...example, permissions: ["selection:read:numbers", "selection:write"] }),
    ],
    ["third-party entry point", JSON.stringify({ ...example, entry: "third-party.js" })],
    [
      "program containing source",
      JSON.stringify({
        ...example,
        program: { kind: "statistics", metrics: ["count"], html: "third-party.html" },
      }),
    ],
    [
      "navigation instruction",
      JSON.stringify({ ...example, program: { kind: "navigate", metrics: ["count"] } }),
    ],
    [
      "repeated result",
      JSON.stringify({ ...example, program: { kind: "statistics", metrics: ["count", "count"] } }),
    ],
    ["unbounded package", " ".repeat(4097)],
  ])("rejects %s before attaching a frame", async (_label, manifest) => {
    const grant = vi.fn(() => [1]);
    await expect(createSelectionPluginSandbox().run(manifest, grant)).rejects.toMatchObject({
      code: "invalid-manifest",
    });
    expect(grant).not.toHaveBeenCalled();
    expect(channels).toHaveLength(0);
    expect(document.querySelector("iframe")).toBeNull();
  });

  test("rejects unknown manifest formats explicitly", () => {
    expect(() =>
      parseSelectionPluginManifest(JSON.stringify({ ...example, manifestVersion: 2 })),
    ).toThrow(expect.objectContaining({ code: "unsupported-manifest-version" }));
  });

  test("parses the fixed truncate request with its own permission", () => {
    const manifest = parseSelectionPluginManifest(selectionTruncateExample);
    expect(manifest.permissions).toEqual(["selection:preview:truncate"]);
    expect(manifest.program).toEqual({ kind: "truncate" });
    expect(Object.isFrozen(manifest.program)).toBe(true);
  });

  test.each([
    { permissions: ["selection:write"] },
    { permissions: ["selection:read:numbers"] },
    { permissions: ["selection:preview:truncate", "selection:read:numbers"] },
    { program: { kind: "truncate", digits: 0 } },
    { program: { kind: "truncate", values: [1.5] } },
    { program: { kind: "truncate", apply: true } },
    { program: { kind: "statistics", metrics: ["count"] } },
  ])("rejects a broader preview manifest before mounting: %j", async (changes) => {
    const manifest = JSON.stringify({ ...truncate, ...changes });
    await expect(createSelectionPluginSandbox().requestPreview(manifest)).rejects.toMatchObject({
      code: "invalid-manifest",
    });
    expect(channels).toHaveLength(0);
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("selection plug-in sandbox runner", () => {
  test("transfers only a separate port at bootstrap, reads once and returns only the declared statistics", async () => {
    const runner = createSelectionPluginSandbox();
    const grant = vi.fn(() => [2, 3]);
    const pending = runner.run(selectionStatisticsExample, grant);
    const { frame, documentToken, post, channel } = openFrame();
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.srcdoc).toContain("connect-src 'none'");
    expect(frame.srcdoc).toContain("form-action 'none'");
    expect(post).toHaveBeenCalledExactlyOnceWith(
      { type: "selection-plugin:init", protocolVersion: 1 },
      "*",
      [channel.port2],
    );
    expect(grant).not.toHaveBeenCalled();
    channel.port1.receive(hello(documentToken));
    expect(grant).toHaveBeenCalledOnce();
    const request = channel.port1.postMessage.mock.calls[0]?.[0] as { requestId: string };
    expect(request).toEqual({
      type: "selection-plugin:run",
      protocolVersion: 1,
      requestId: expect.stringMatching(/^[a-f0-9]{32}$/u),
      metrics: ["count", "sum", "min", "max", "mean"],
      values: [2, 3],
    });
    const result = { count: 2, sum: 5, min: 2, max: 3, mean: 2.5 };
    channel.port1.receive({
      type: "selection-plugin:result",
      protocolVersion: 1,
      requestId: request.requestId,
      result,
    });
    expect(await pending).toEqual(result);
    expect(channel.port1.close).toHaveBeenCalledOnce();
    expect(channel.port2.close).not.toHaveBeenCalled();
    expect(frame.isConnected).toBe(false);
  });

  test.each([
    ["version", (token: string | undefined) => hello(token, 2), "unsupported-protocol"],
    ["document token", () => hello("not-the-trusted-document"), "invalid-protocol"],
    [
      "inappropriate data",
      (token: string | undefined) => ({ ...hello(token), values: [9] }),
      "invalid-protocol",
    ],
  ])("rejects a mismatched %s without obtaining the selection", async (_label, reply, code) => {
    const grant = vi.fn(() => [1]);
    const pending = createSelectionPluginSandbox().run(selectionStatisticsExample, grant);
    const { documentToken, channel } = openFrame();
    channel.port1.receive(reply(documentToken));
    await expect(pending).rejects.toMatchObject({ code });
    expect(grant).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });

  test.each([
    [
      "unauthorized",
      () => {
        throw new Error("revoked grant");
      },
    ],
    ["invalid-selection", () => Array.from({ length: 101 }, () => 1)],
    ["invalid-selection", () => [Number.POSITIVE_INFINITY]],
    ["invalid-selection", () => Array<number>(2)],
  ])("tears down without sending cell data on %s", async (code, grant) => {
    const pending = createSelectionPluginSandbox().run(selectionStatisticsExample, grant);
    const { documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    await expect(pending).rejects.toMatchObject({ code });
    expect(channel.port1.postMessage).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });

  test("rejects a second handshake and never reads a grant twice", async () => {
    const grant = vi.fn(() => [2]);
    const pending = createSelectionPluginSandbox().run(selectionStatisticsExample, grant);
    const { documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    channel.port1.receive(hello(documentToken));
    await expect(pending).rejects.toMatchObject({ code: "invalid-protocol" });
    expect(grant).toHaveBeenCalledOnce();
  });

  test("closes on an unexpected reload before obtaining the selection", async () => {
    const grant = vi.fn(() => [2]);
    const pending = createSelectionPluginSandbox().run(selectionStatisticsExample, grant);
    const { frame, channel } = openFrame();
    frame.dispatchEvent(new Event("load"));
    await expect(pending).rejects.toMatchObject({ code: "invalid-protocol" });
    expect(channel.port1.close).toHaveBeenCalledOnce();
    expect(grant).not.toHaveBeenCalled();
  });

  test.each([
    { count: 3, sum: 5, min: 2, max: 3, mean: 2.5 },
    { count: 2, sum: 5, min: 2, max: 3, mean: 2.5, proposal: "unexpected" },
    { count: 2, sum: 5, min: null, max: 3, mean: 2.5 },
  ])("rejects an inconsistent result without returning data", async (result) => {
    const pending = createSelectionPluginSandbox().run(selectionStatisticsExample, () => [2, 3]);
    const { documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    const request = channel.port1.postMessage.mock.calls[0]?.[0] as { requestId: string };
    channel.port1.receive({
      type: "selection-plugin:result",
      protocolVersion: 1,
      requestId: request.requestId,
      result,
    });
    await expect(pending).rejects.toMatchObject({ code: "invalid-protocol" });
  });

  test("times out and aborts active frames, admits only one invocation and permanently disables on disposal", async () => {
    vi.useFakeTimers();
    const runner = createSelectionPluginSandbox();
    const grant = vi.fn(() => [1]);
    const pending = runner.run(selectionStatisticsExample, grant, { timeoutMs: 10 });
    const timeout = expect(pending).rejects.toMatchObject({ code: "timeout" });
    await expect(runner.run(selectionStatisticsExample, grant)).rejects.toMatchObject({
      code: "busy",
    });
    await vi.advanceTimersByTimeAsync(10);
    await timeout;
    expect(channels[0]!.port1.close).toHaveBeenCalledOnce();
    const controller = new AbortController();
    const aborting = runner.run(selectionStatisticsExample, grant, { signal: controller.signal });
    controller.abort();
    await expect(aborting).rejects.toMatchObject({ code: "aborted" });
    const disposing = runner.run(selectionStatisticsExample, grant);
    runner.dispose();
    await expect(disposing).rejects.toMatchObject({ code: "disabled" });
    await expect(runner.run(selectionStatisticsExample, grant)).rejects.toMatchObject({
      code: "disabled",
    });
    expect(grant).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("selection plug-in truncate request", () => {
  test("separates statistics and truncate entry points", async () => {
    const runner = createSelectionPluginSandbox();
    const read = vi.fn(() => [1.25]);
    await expect(runner.run(selectionTruncateExample, read)).rejects.toMatchObject({
      code: "invalid-manifest",
    });
    await expect(runner.requestPreview(selectionStatisticsExample)).rejects.toMatchObject({
      code: "invalid-manifest",
    });
    expect(read).not.toHaveBeenCalled();
    expect(channels).toHaveLength(0);
  });

  test("sends only the declared preview kind and returns a frozen host intent", async () => {
    const runner = createSelectionPluginSandbox();
    const pending = runner.requestPreview(selectionTruncateExample);
    const { frame, documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    expect(channel.port1.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "selection-plugin:preview",
      protocolVersion: 1,
      requestId: expect.stringMatching(/^[a-f0-9]{32}$/u),
      program: { kind: "truncate" },
    });
    const request = channel.port1.postMessage.mock.calls[0]?.[0] as { requestId: string };
    channel.port1.receive({
      type: "selection-plugin:result",
      protocolVersion: 1,
      requestId: request.requestId,
      result: { kind: "truncate" },
    });
    const result = await pending;
    expect(result).toEqual({ kind: "truncate" });
    expect(Object.isFrozen(result)).toBe(true);
    expect(frame.isConnected).toBe(false);
  });

  test.each([
    { kind: "truncate", approved: true },
    { kind: "truncate", values: [1] },
    { kind: "statistics", count: 1 },
    { kind: "other" },
  ])("rejects an out-of-scope iframe reply: %j", async (result) => {
    const pending = createSelectionPluginSandbox().requestPreview(selectionTruncateExample);
    const { documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    const request = channel.port1.postMessage.mock.calls[0]?.[0] as { requestId: string };
    channel.port1.receive({
      type: "selection-plugin:result",
      protocolVersion: 1,
      requestId: request.requestId,
      result,
    });
    await expect(pending).rejects.toMatchObject({ code: "invalid-protocol" });
    expect(document.querySelector("iframe")).toBeNull();
  });

  test("shares the single in-flight slot and drops an aborted preview reply", async () => {
    const runner = createSelectionPluginSandbox();
    const controller = new AbortController();
    const pending = runner.requestPreview(selectionTruncateExample, { signal: controller.signal });
    const { frame, documentToken, channel } = openFrame();
    channel.port1.receive(hello(documentToken));
    await expect(runner.run(selectionStatisticsExample, () => [1])).rejects.toMatchObject({
      code: "busy",
    });
    const request = channel.port1.postMessage.mock.calls[0]?.[0] as { requestId: string };
    controller.abort();
    channel.port1.receive({
      type: "selection-plugin:result",
      protocolVersion: 1,
      requestId: request.requestId,
      result: { kind: "truncate" },
    });
    await expect(pending).rejects.toMatchObject({ code: "aborted" });
    expect(channel.port1.close).toHaveBeenCalledOnce();
    expect(frame.isConnected).toBe(false);
  });
});
