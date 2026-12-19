import { runNumberScript, NumberScriptError } from "@sheetcraft/core/automation/number-script";
import type { NumberScriptRequest } from "./run-automation";

// This is a first-party interpreter. Never evaluate the editor text as JavaScript.
self.onmessage = ({ data }: MessageEvent<NumberScriptRequest>) => {
  try {
    const result = runNumberScript(data.source, data.language, data.values);
    self.postMessage({ result });
  } catch (error) {
    if (error instanceof NumberScriptError) {
      const { code, line, column } = error;
      self.postMessage({ code, line, column });
    } else {
      self.postMessage({ code: "unavailable" });
    }
  }
};
