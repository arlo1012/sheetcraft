import { vi } from "vitest";
import type {
  XlsxWorkerFactory,
  XlsxWorkerPort,
} from "../../../../modules/workbook-xlsx/workbookXlsxWorker";
import type {
  XlsxWorkerRequest,
  XlsxWorkerResponse,
} from "../../../../modules/workbook-xlsx/xlsxWorkerProtocol";

export function emptyReport() {
  return { issues: [] };
}

export function createWorkerFactory(
  respond: (request: XlsxWorkerRequest, worker: XlsxWorkerPort) => void,
): XlsxWorkerFactory {
  return () => {
    const worker: XlsxWorkerPort = {
      onerror: null,
      onmessage: null,
      onmessageerror: null,
      postMessage: (request) => respond(request, worker),
      terminate: vi.fn(),
    };
    return worker;
  };
}

export function response(worker: XlsxWorkerPort, value: XlsxWorkerResponse): void {
  queueMicrotask(() => worker.onmessage?.({ data: value } as MessageEvent<XlsxWorkerResponse>));
}

export function file(size = 3): Pick<File, "arrayBuffer" | "size"> {
  return { size, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
}
