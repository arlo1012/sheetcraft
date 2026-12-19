export type ScriptChange = Readonly<{
  address: string;
  before: string;
  after: string;
  format?: boolean;
}>;

/** Host only. The worker receives a copy of the numbers and returns candidate values. */
export interface ScriptSelection {
  readonly cells: readonly Readonly<{ address: string; value: number }>[];
  readonly signal: AbortSignal;
  preview(values: readonly number[]): readonly ScriptChange[];
  approve(): boolean;
  dispose(): void;
}
