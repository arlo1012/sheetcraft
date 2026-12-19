import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import {
  NumberScriptError,
  runNumberScript,
} from "../../packages/core/dist/automation/number-script.js";

if (!isMainThread) {
  const { source, language, values } = workerData;
  try {
    parentPort.postMessage({ status: "ok", values: runNumberScript(source, language, values) });
  } catch (error) {
    parentPort.postMessage(
      error instanceof NumberScriptError
        ? { status: "script-error", code: error.code }
        : { status: "worker-error" },
    );
  }
}

/** Each invocation has a private, short-lived worker. It receives only one script and numeric input. */
export function runInNumberScriptWorker(payload, { timeoutMs = 1000, WorkerClass = Worker } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2000)
    throw new RangeError("Invalid automation worker deadline.");
  return new Promise((resolve) => {
    const worker = new WorkerClass(new URL(import.meta.url), {
      workerData: payload,
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
    });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().then(
        () => resolve(result),
        () => resolve({ status: "worker-error" }),
      );
    };
    const timer = setTimeout(() => finish({ status: "timeout" }), timeoutMs);
    worker.once("message", finish);
    worker.once("error", () => finish({ status: "worker-error" }));
    worker.once("exit", () => finish({ status: "worker-error" }));
  });
}
