import { serializeWorkbook } from "@sheetcraft/core/serialization";
import type { Workbook } from "@sheetcraft/core/workbook";
import type {
  SimulationOperation,
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from "./simulation-worker-protocol";

type Work = SimulationOperation & { workbook: Workbook };

let nextId = 0;
/** Solves against a serialized snapshot in an isolated worker so the live workbook never blocks. */
export async function runSimulation({ workbook, ...operation }: Work): Promise<unknown> {
  if (typeof Worker === "undefined") throw new Error("simulation worker unavailable");
  const workbookSnapshot = serializeWorkbook(workbook);
  const worker = new Worker(new URL("../../app/workers/worker-workbook.ts", import.meta.url), {
    type: "module",
  });
  const id = ++nextId;
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("simulation worker timed out")), 5_000);
      worker.addEventListener(
        "message",
        (event: MessageEvent<SimulationWorkerResponse>) => {
          if (event.data.id !== id) return;
          clearTimeout(timeout);
          if ("error" in event.data) reject(new Error(event.data.error));
          else resolve(event.data.result);
        },
        { once: true },
      );
      worker.addEventListener(
        "error",
        () => {
          clearTimeout(timeout);
          reject(new Error("simulation worker failed"));
        },
        { once: true },
      );
      try {
        worker.postMessage({
          ...operation,
          id,
          workbookSnapshot,
        } satisfies SimulationWorkerRequest);
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
  } finally {
    worker.terminate();
  }
}
