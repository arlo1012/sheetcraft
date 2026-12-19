import {
  exactRecord,
  MAX_SELECTION_NUMBERS,
  parseSelectionPluginManifest,
  PLUGIN_PROTOCOL_VERSION,
  PluginSandboxError,
  type PluginSandboxErrorCode,
  type SelectionPluginMetric,
} from "./manifest";
import { createSandboxDocument } from "./sandbox-document";

export {
  MAX_SELECTION_NUMBERS,
  parseSelectionPluginManifest,
  PluginSandboxError,
  type PluginSandboxErrorCode,
  type SelectionPluginManifest,
  type SelectionPluginMetric,
} from "./manifest";
export { selectionStatisticsExample } from "./selection-statistics-example";

export type SelectionStatistics = Readonly<Partial<Record<SelectionPluginMetric, number | null>>>;

export type SelectionPluginSandbox = Readonly<{
  run: (
    manifest: string,
    readSelection: () => readonly number[],
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ) => Promise<SelectionStatistics>;
  dispose: () => void;
}>;

const DEFAULT_TIMEOUT_MS = 2500;
const MAX_TIMEOUT_MS = 5000;

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function readInputs(readSelection: () => readonly number[]): number[] {
  let source: readonly number[];
  try {
    source = readSelection();
  } catch {
    throw new PluginSandboxError("unauthorized");
  }
  if (!Array.isArray(source)) throw new PluginSandboxError("invalid-selection");
  const length = source.length;
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_SELECTION_NUMBERS)
    throw new PluginSandboxError("invalid-selection");
  const input: number[] = [];
  for (let index = 0; index < length; index += 1) {
    const field = Object.getOwnPropertyDescriptor(source, index);
    if (
      !field ||
      !("value" in field) ||
      typeof field.value !== "number" ||
      !Number.isFinite(field.value)
    ) {
      throw new PluginSandboxError("invalid-selection");
    }
    input.push(field.value);
  }
  return input;
}

function readResult(
  value: unknown,
  metrics: readonly SelectionPluginMetric[],
  count: number,
): SelectionStatistics {
  if (!exactRecord(value, metrics)) throw new PluginSandboxError("invalid-protocol");
  const output: Partial<Record<SelectionPluginMetric, number | null>> = {};
  for (const metric of metrics) {
    const entry = value[metric];
    if (entry === null) {
      if (count !== 0 || metric === "count" || metric === "sum")
        throw new PluginSandboxError("invalid-protocol");
    } else if (
      typeof entry !== "number" ||
      !Number.isFinite(entry) ||
      (metric === "count" && entry !== count) ||
      (count === 0 && ((metric !== "count" && metric !== "sum") || entry !== 0))
    ) {
      throw new PluginSandboxError("invalid-protocol");
    }
    output[metric] = entry;
  }
  return Object.freeze(output);
}

/** A host-owned runner. The read callback represents the host's revocable, per-run grant. */
export function createSelectionPluginSandbox(): SelectionPluginSandbox {
  let disabled = false;
  let stopActive: ((code: PluginSandboxErrorCode) => void) | undefined;

  async function run(
    json: string,
    readSelection: () => readonly number[],
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<SelectionStatistics> {
    if (disabled) throw new PluginSandboxError("disabled");
    if (stopActive) throw new PluginSandboxError("busy");
    if (options.signal?.aborted) throw new PluginSandboxError("aborted");
    const {
      program: { metrics },
    } = parseSelectionPluginManifest(json);
    if (typeof readSelection !== "function") throw new PluginSandboxError("unauthorized");
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS)
      throw new PluginSandboxError("unavailable");
    const origin = globalThis.location?.origin;
    if (!origin || origin === "null" || !globalThis.document?.body)
      throw new PluginSandboxError("unavailable");
    const body = document.body;

    return new Promise<SelectionStatistics>((resolve, reject) => {
      let channel: MessageChannel;
      let documentToken: string;
      let requestId: string;
      try {
        channel = new MessageChannel();
        documentToken = randomToken();
        requestId = randomToken();
      } catch {
        reject(new PluginSandboxError("unavailable"));
        return;
      }
      const frame = document.createElement("iframe");
      let phase: "loading" | "ready" | "result" | "closed" = "loading";
      let timer: ReturnType<typeof setTimeout> | undefined;
      let portTransferred = false;
      let count = 0;

      function close(): boolean {
        if (phase === "closed") return false;
        phase = "closed";
        stopActive = undefined;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        frame.removeEventListener("load", loaded);
        frame.removeEventListener("error", unavailable);
        channel.port1.onmessage = null;
        channel.port1.onmessageerror = null;
        channel.port1.close();
        if (!portTransferred) channel.port2.close();
        frame.remove();
        return true;
      }

      function stop(code: PluginSandboxErrorCode): void {
        if (close()) reject(new PluginSandboxError(code));
      }

      function abort(): void {
        stop("aborted");
      }
      function unavailable(): void {
        stop("unavailable");
      }

      function loaded(): void {
        if (phase !== "loading") return stop("invalid-protocol");
        const child = frame.contentWindow;
        if (!child) return unavailable();
        phase = "ready";
        try {
          // The receiving document is opaque. Only transfer the port here, without any input.
          child.postMessage(
            { type: "selection-plugin:init", protocolVersion: PLUGIN_PROTOCOL_VERSION },
            "*",
            [channel.port2],
          );
          portTransferred = true;
        } catch {
          unavailable();
        }
      }

      channel.port1.onmessage = (event) => {
        const message: unknown = event.data;
        if (event.ports.length) {
          for (const port of event.ports) port.close();
          stop("invalid-protocol");
          return;
        }
        if (phase === "ready") {
          if (
            !exactRecord(message, ["type", "protocolVersion", "documentToken"]) ||
            message.documentToken !== documentToken
          )
            return stop("invalid-protocol");
          if (
            message.type === "selection-plugin:unsupported" ||
            message.protocolVersion !== PLUGIN_PROTOCOL_VERSION
          )
            return stop("unsupported-protocol");
          if (message.type !== "selection-plugin:ready") return stop("invalid-protocol");
          try {
            const values = readInputs(readSelection);
            if (options.signal?.aborted || disabled) return;
            phase = "result";
            count = values.length;
            channel.port1.postMessage({
              type: "selection-plugin:run",
              protocolVersion: PLUGIN_PROTOCOL_VERSION,
              requestId,
              metrics,
              values,
            });
          } catch (error) {
            stop(error instanceof PluginSandboxError ? error.code : "unavailable");
          }
          return;
        }
        if (phase !== "result") return stop("invalid-protocol");
        if (
          exactRecord(message, ["type", "protocolVersion", "requestId"]) &&
          message.type === "selection-plugin:overflow" &&
          message.protocolVersion === PLUGIN_PROTOCOL_VERSION &&
          message.requestId === requestId
        )
          return stop("numeric-overflow");
        if (
          !exactRecord(message, ["type", "protocolVersion", "requestId", "result"]) ||
          message.type !== "selection-plugin:result" ||
          message.protocolVersion !== PLUGIN_PROTOCOL_VERSION ||
          message.requestId !== requestId
        )
          return stop("invalid-protocol");
        try {
          const result = readResult(message.result, metrics, count);
          if (close()) resolve(result);
        } catch {
          stop("invalid-protocol");
        }
      };
      channel.port1.onmessageerror = () => stop("invalid-protocol");
      stopActive = stop;
      options.signal?.addEventListener("abort", abort, { once: true });
      frame.addEventListener("load", loaded);
      frame.addEventListener("error", unavailable);
      timer = setTimeout(() => stop("timeout"), timeoutMs);
      try {
        frame.title = "Selection plug-in interpreter";
        frame.hidden = true;
        frame.setAttribute("sandbox", "allow-scripts");
        frame.referrerPolicy = "no-referrer";
        frame.srcdoc = createSandboxDocument(documentToken, origin);
        body.append(frame);
      } catch {
        unavailable();
      }
    });
  }

  return Object.freeze({
    run,
    dispose() {
      disabled = true;
      stopActive?.("disabled");
    },
  });
}
