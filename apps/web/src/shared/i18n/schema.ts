export type AppLocale = "zh-CN" | "en-US";

/** The application augments this contract with its boot dictionary at compile time. */
export interface MessageSchema {
  formulaFunctions: Record<string, { description: string; signature: string; example: string }>;
  formulaArguments: Record<string, string>;
}

type LeafPath<T> = {
  [Key in keyof T & string]: T[Key] extends string
    ? Key
    : T[Key] extends Record<string, unknown>
      ? `${Key}.${LeafPath<T[Key]>}`
      : never;
}[keyof T & string];

export type BootMessageSchema = Omit<MessageSchema, "formulaFunctions" | "formulaArguments">;
export type FormulaFunctionMessages = Pick<MessageSchema, "formulaFunctions" | "formulaArguments">;

export type MessageKey = LeafPath<MessageSchema>;
export type MessageParams = Record<string, string | number>;
