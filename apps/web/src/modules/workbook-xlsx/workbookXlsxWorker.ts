import type {
  XlsxCompatibilityReport,
  XlsxWorkerRequest,
  XlsxWorkerResponse,
} from "./xlsxWorkerProtocol";
import type { XlsmInspection } from "@sheetcraft/xlsx-io";

export type XlsxWorkerPort = {
  onerror: ((event: ErrorEvent) => void) | null;
  onmessage: ((event: MessageEvent<XlsxWorkerResponse>) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage: (message: XlsxWorkerRequest, transfer?: Transferable[]) => void;
  terminate: () => void;
};

export type XlsxWorkerFactory = () => XlsxWorkerPort;

export class XlsxWorkerFailure extends Error {
  constructor(
    message: string,
    readonly report?: XlsxCompatibilityReport,
    readonly code?: import("./xlsxWorkerProtocol").XlsxWorkerError["code"],
  ) {
    super(message);
    this.name = "XlsxWorkerFailure";
  }
}

export class XlsxWorkerTimeoutError extends Error {
  constructor() {
    super("XLSX conversion timed out.");
    this.name = "XlsxWorkerTimeoutError";
  }
}

export class XlsxWorkerAbortError extends Error {
  constructor() {
    super("XLSX conversion was cancelled.");
    this.name = "XlsxWorkerAbortError";
  }
}

export function createWorkbookXlsxWorker(): XlsxWorkerPort {
  return new Worker(new URL("../../app/workers/worker-workbook.ts", import.meta.url), {
    type: "module",
  }) as unknown as XlsxWorkerPort;
}

function isCompatibilityReport(value: unknown): value is XlsxCompatibilityReport {
  if (
    !value ||
    typeof value !== "object" ||
    !Array.isArray((value as XlsxCompatibilityReport).issues)
  )
    return false;
  return (value as XlsxCompatibilityReport).issues.every(
    (issue) =>
      issue &&
      typeof issue.code === "string" &&
      issue.code.length > 0 &&
      (issue.severity === "warning" || issue.severity === "block") &&
      Number.isSafeInteger(issue.count) &&
      issue.count > 0 &&
      Array.isArray(issue.locations) &&
      issue.locations.every((location) => typeof location === "string"),
  );
}

function isXlsmInspection(value: unknown): value is XlsmInspection {
  if (!value || typeof value !== "object") return false;
  const inspection = value as XlsmInspection;
  return (
    inspection.canSaveMacroEnabled === false &&
    ["present", "absent", "incomplete"].includes(inspection.macroProject) &&
    ["present", "absent", "unknown"].includes(inspection.signaturePart) &&
    Number.isSafeInteger(inspection.macroSheetCount) &&
    inspection.macroSheetCount >= 0 &&
    Array.isArray(inspection.worksheets) &&
    inspection.worksheets.length >= 1 &&
    inspection.worksheets.length <= 10_000 &&
    inspection.macroSheetCount <= inspection.worksheets.length &&
    inspection.worksheets.every(
      (sheet) =>
        typeof sheet?.name === "string" &&
        sheet.name.trim().length > 0 &&
        sheet.name.length <= 31 &&
        ["visible", "hidden", "veryHidden"].includes(sheet.visibility),
    )
  );
}

function executeWorkerRequest(
  worker: XlsxWorkerPort,
  request: XlsxWorkerRequest,
  options: { timeoutMs: number; signal?: AbortSignal },
  onSettled: (reason: "success" | "failure" | "abort" | "timeout") => void,
): Promise<Extract<XlsxWorkerResponse, { ok: true }>> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(
      () => settle("timeout", new XlsxWorkerTimeoutError()),
      options.timeoutMs,
    );

    function cleanup(): void {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
    }

    function settle(
      reason: "success" | "failure" | "abort" | "timeout",
      error?: Error,
      response?: Extract<XlsxWorkerResponse, { ok: true }>,
    ): void {
      if (settled) return;
      settled = true;
      cleanup();
      onSettled(reason);
      if (error) reject(error);
      else if (response) resolve(response);
    }

    function onAbort(): void {
      settle("abort", new XlsxWorkerAbortError());
    }

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    options.signal?.addEventListener("abort", onAbort, { once: true });
    worker.onerror = (event) =>
      settle("failure", new XlsxWorkerFailure(event.message || "XLSX worker failed."));
    worker.onmessageerror = () =>
      settle("failure", new XlsxWorkerFailure("XLSX worker returned an invalid message."));
    worker.onmessage = (event) => {
      const response = event.data;
      if (!response || typeof response !== "object" || Array.isArray(response)) {
        settle("failure", new XlsxWorkerFailure("XLSX worker returned an invalid message."));
        return;
      }
      if (response.id !== request.id) return;
      if (response.ok !== true && response.ok !== false) {
        settle("failure", new XlsxWorkerFailure("XLSX worker returned an invalid message."));
        return;
      }
      if (!response.ok) {
        if (
          !response.error ||
          typeof response.error.message !== "string" ||
          (response.error.report !== undefined && !isCompatibilityReport(response.error.report))
        ) {
          settle("failure", new XlsxWorkerFailure("XLSX worker returned an invalid message."));
          return;
        }
        settle(
          "failure",
          new XlsxWorkerFailure(response.error.message, response.error.report, response.error.code),
        );
        return;
      }
      if (response.type !== request.type) {
        settle("failure", new XlsxWorkerFailure("XLSX worker returned an unexpected response."));
        return;
      }
      if (response.type === "inspect-xlsm" && !isXlsmInspection(response.inspection)) {
        settle("failure", new XlsxWorkerFailure("The worker returned invalid XLSM metadata."));
        return;
      }
      if (response.type !== "inspect-xlsm" && !isCompatibilityReport(response.report)) {
        settle(
          "failure",
          new XlsxWorkerFailure("XLSX worker returned an invalid compatibility report."),
        );
        return;
      }
      settle("success", undefined, response);
    };
    const transfer =
      request.type === "encode"
        ? [...new Set(request.images?.map((image) => image.bytes) ?? [])]
        : [request.bytes];
    try {
      worker.postMessage(request, transfer);
    } catch (cause) {
      settle(
        "failure",
        new XlsxWorkerFailure(
          cause instanceof Error ? cause.message : "XLSX worker could not start.",
        ),
      );
    }
  });
}

export function runXlsxWorker(
  factory: XlsxWorkerFactory,
  request: XlsxWorkerRequest,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<Extract<XlsxWorkerResponse, { ok: true }>> {
  const worker = factory();
  return executeWorkerRequest(worker, request, options, () => {
    worker.terminate();
  });
}

const DEFAULT_WORKER_IDLE_TIMEOUT_MS = 30_000;

/**
 * Reuses one XLSX worker across consecutive import/export calls and terminates
 * it after an idle period or on timeout/abort/unexpected worker failure.
 */
export function createXlsxWorkerRunner(
  factory: XlsxWorkerFactory,
  options: { idleTimeoutMs?: number } = {},
) {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_WORKER_IDLE_TIMEOUT_MS;
  let activeWorker: XlsxWorkerPort | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  function clearIdleTimer(): void {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  }

  function dispose(): void {
    clearIdleTimer();
    const worker = activeWorker;
    activeWorker = undefined;
    worker?.terminate();
  }

  function scheduleIdleCleanup(): void {
    clearIdleTimer();
    if (idleTimeoutMs <= 0) {
      dispose();
      return;
    }
    idleTimer = setTimeout(() => {
      dispose();
    }, idleTimeoutMs);
  }

  function run(
    request: XlsxWorkerRequest,
    runOptions: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<Extract<XlsxWorkerResponse, { ok: true }>> {
    clearIdleTimer();
    const worker = activeWorker ?? factory();
    activeWorker = worker;
    return executeWorkerRequest(worker, request, runOptions, (reason) => {
      if (reason === "success") {
        scheduleIdleCleanup();
        return;
      }
      if (reason === "failure") {
        // Keep a healthy worker alive only when it returned a structured domain error;
        // terminate on transport/timeout/abort or unexpected worker faults.
        scheduleIdleCleanup();
        return;
      }
      dispose();
    });
  }

  return {
    run,
    dispose,
  };
}
