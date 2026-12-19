import type {
  NumberScriptError,
  NumberScriptLanguage,
} from "@sheetcraft/core/automation/number-script";

import type {
  OfficeMacroInput,
  OfficeMacroChange,
  OfficeMacroError,
} from "@sheetcraft/core/automation/office-macro";
export interface MacroRequest {
  source: string;
  language: "vba";
  input: OfficeMacroInput;
}
export type AutomationRequest = NumberScriptRequest | MacroRequest;
type AutomationResult = number[] | OfficeMacroChange[];
type ProgramError = NumberScriptError["code"] | OfficeMacroError["code"];
export interface NumberScriptRequest {
  source: string;
  language: NumberScriptLanguage;
  values: readonly number[];
}
const scriptErrors = [
  "syntax",
  "unsupported",
  "limit",
  "invalid-input",
  "invalid-result",
  "out-of-scope",
] as const satisfies readonly ProgramError[];
export class ScriptFailure extends Error {
  constructor(
    readonly code: ProgramError | "timeout" | "unavailable" | "aborted",
    readonly line?: number,
    readonly column?: number,
  ) {
    super(code);
  }
}

function decode(reply: unknown, request: AutomationRequest): AutomationResult {
  if (reply && typeof reply === "object") {
    if ("result" in reply) {
      const result: unknown = reply.result;
      if (Array.isArray(result)) {
        // The host rechecks the scope, values and permitted formats before building a command.
        if (request.language === "vba") {
          if (
            result.length <= 2000 &&
            Array.from(result).every(
              (item) =>
                item &&
                typeof item === "object" &&
                (item.kind === "value" || item.kind === "number-format"),
            )
          )
            return result;
        } else if (
          result.length === request.values.length &&
          Array.from(result).every(Number.isFinite)
        )
          return result;
      }
    } else if ("code" in reply && "line" in reply && "column" in reply) {
      const code = scriptErrors.find((name) => name === reply.code);
      const { line, column } = reply;
      if (
        code &&
        typeof line === "number" &&
        typeof column === "number" &&
        Number.isSafeInteger(line) &&
        Number.isSafeInteger(column) &&
        line >= 1 &&
        column >= 1
      )
        throw new ScriptFailure(code, line, column);
    }
  }
  throw new ScriptFailure("unavailable");
}

/** One worker per request. Terminate on every exit, including a failed structured clone. */
export function runAutomation(
  request: MacroRequest,
  signal: AbortSignal,
): Promise<OfficeMacroChange[]>;
export function runAutomation(request: NumberScriptRequest, signal: AbortSignal): Promise<number[]>;
export async function runAutomation(
  request: AutomationRequest,
  signal: AbortSignal,
): Promise<AutomationResult> {
  if (signal.aborted) throw new ScriptFailure("aborted");
  let worker: Worker;
  try {
    worker = new Worker(new URL("./automation.worker.ts", import.meta.url), {
      type: "module",
      name: "sheetcraft.automation",
    });
  } catch {
    throw new ScriptFailure("unavailable");
  }
  return new Promise<AutomationResult>((resolve, reject) => {
    const abort = () => fail("aborted");
    const timer = setTimeout(() => fail("timeout"), 3000);
    function close() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.onmessage = worker.onmessageerror = worker.onerror = null;
      worker.terminate();
    }
    function fail(reason: "aborted" | "unavailable" | "timeout") {
      close();
      reject(new ScriptFailure(reason));
    }
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      close();
      try {
        resolve(decode(data, request));
      } catch (error) {
        reject(error);
      }
    };
    worker.onerror = worker.onmessageerror = () => fail("unavailable");
    signal.addEventListener("abort", abort, { once: true });
    try {
      worker.postMessage(request);
    } catch {
      fail("unavailable");
    }
  });
}
