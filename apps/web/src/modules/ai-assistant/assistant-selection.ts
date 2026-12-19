export type AssistantPurpose = "explain" | "clean" | "chart" | "report";
export const MAX_ASSISTANT_CELLS = 100;

export type AssistantCell = Readonly<{ address: string; value: string | number }>;
export type AssistantChange = Readonly<{ address: string; before: string; after: string }>;
export type AssistantSelectionSize = Readonly<{ rowCount: number; columnCount: number }>;

export interface AssistantSelection {
  readonly cells: readonly AssistantCell[];
  readonly size: AssistantSelectionSize;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  previewClean(values: readonly string[]): readonly AssistantChange[];
  approve(): boolean;
  dispose(): void;
}
