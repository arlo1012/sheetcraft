import type { XlsmInspection } from "@sheetcraft/xlsx-io";
import {
  createWorkbookXlsxWorker,
  runXlsxWorker,
  XlsxWorkerAbortError,
  XlsxWorkerFailure,
} from "./workbookXlsxWorker";

const maxFileBytes = 25 * 1024 * 1024;
const inspectionTimeoutMs = 15_000;

export class XlsmFileTooLargeError extends Error {
  constructor() {
    super("The XLSM file exceeds 25 MiB.");
    this.name = "XlsmFileTooLargeError";
  }
}

export async function inspectXlsmFile(file: File, signal: AbortSignal): Promise<XlsmInspection> {
  if (signal.aborted) throw new XlsxWorkerAbortError();
  if (!/\.xlsm$/i.test(file.name)) throw new XlsxWorkerFailure("Select an XLSM file.");
  if (file.size > maxFileBytes) throw new XlsmFileTooLargeError();
  const bytes = await file.arrayBuffer();
  if (signal.aborted) throw new XlsxWorkerAbortError();
  const result = await runXlsxWorker(
    createWorkbookXlsxWorker,
    { id: "inspect", type: "inspect-xlsm", bytes },
    { timeoutMs: inspectionTimeoutMs, signal },
  );
  if (result.type !== "inspect-xlsm") throw new XlsxWorkerFailure("XLSM inspection failed.");
  return result.inspection;
}
