/// <reference lib="webworker" />

import type {
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from "../../modules/data-tools/simulation-worker-protocol";
import type {
  XlsxWorkerError,
  XlsxWorkerRequest,
  XlsxWorkerResponse,
} from "../../modules/workbook-xlsx/xlsxWorkerProtocol";

const worker = self as unknown as DedicatedWorkerGlobalScope;

// Each caller owns its worker instance. The shared entry lets the build deduplicate Core.
worker.addEventListener(
  "message",
  ({ data }: MessageEvent<SimulationWorkerRequest | XlsxWorkerRequest>) => void dispatch(data),
);

async function dispatch(request: SimulationWorkerRequest | XlsxWorkerRequest): Promise<void> {
  if ("kind" in request) {
    try {
      const { runSimulationTask } = await import("../../modules/data-tools/simulation-worker-task");
      respond({ id: request.id, result: runSimulationTask(request) });
    } catch (error) {
      respond({ id: request.id, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  try {
    const { runXlsxTask } = await import("../../modules/workbook-xlsx/workbookXlsxWorkerTask");
    await runXlsxTask(request, respond);
  } catch (cause) {
    const error = cause as Partial<XlsxWorkerError> | null;
    respond({
      id: request.id,
      ok: false,
      error: {
        ...(error?.code ? { code: error.code } : {}),
        message: typeof error?.message === "string" ? error.message : "XLSX conversion failed.",
        ...(error?.report && typeof error.report === "object" ? { report: error.report } : {}),
      },
    });
  }
}

function respond(
  response: SimulationWorkerResponse | XlsxWorkerResponse,
  transfer: Transferable[] = [],
): void {
  worker.postMessage(response, transfer);
}
