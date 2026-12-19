import type { OfficeMacroChange, OfficeMacroInput } from "@sheetcraft/core/automation/office-macro";
import type { ScriptChange } from "./script-selection";

/** Only these explicit area lists can be used to capture a macro input. */
export type MacroScope = Readonly<{ read: string; write: string }>;
export interface MacroSelection {
  readonly input: OfficeMacroInput;
  readonly signal: AbortSignal;
  preview(changes: readonly OfficeMacroChange[]): readonly ScriptChange[];
  approve(): boolean;
  dispose(): void;
}
