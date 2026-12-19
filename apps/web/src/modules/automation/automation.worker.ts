import { runNumberScript, NumberScriptError } from "@sheetcraft/core/automation/number-script";
import { OfficeMacroError, planOfficeMacro } from "@sheetcraft/core/automation/office-macro";
import type { AutomationRequest } from "./run-automation";

// This is a first-party interpreter. Never evaluate the editor text as JavaScript.
self.onmessage = ({ data }: MessageEvent<AutomationRequest>) => {
  try {
    const result =
      data.language === "vba"
        ? planOfficeMacro(data.source, data.input)
        : runNumberScript(data.source, data.language, data.values);
    self.postMessage({ result });
  } catch (error) {
    if (error instanceof NumberScriptError || error instanceof OfficeMacroError) {
      const { code, line, column } = error;
      self.postMessage({ code, line, column });
    } else {
      self.postMessage({ code: "unavailable" });
    }
  }
};
