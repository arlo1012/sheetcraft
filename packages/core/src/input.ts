import {
  createFormulaError,
  FORMULA_ERROR_TOKENS,
  formulaErrorCodeFromToken,
  isFormulaError,
  type CellContent,
  type FormulaValue,
} from "./formula/types.js";
import type { CellValue } from "./workbook.js";
import type { ExcelDateSystem } from "./formula/date-system.js";
import { formatCalendarDateInput, parseCalendarDateInput } from "./date-input.js";
import { calendarDateFormat } from "./number-format.js";
import type { CellNumberFormat } from "./style.js";

type CalendarInputOptions = {
  calendarDateSystem?: ExcelDateSystem;
  numberFormat?: CellNumberFormat;
};

function parseDateWithFormat(input: string, options?: CalendarInputOptions): number | undefined {
  if (!options?.calendarDateSystem) return;
  const value = parseCalendarDateInput(input, options.calendarDateSystem);
  return value !== undefined &&
    (!options.numberFormat || calendarDateFormat(options.numberFormat, value))
    ? value
    : undefined;
}

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** Recognizes numeric text independently of the precision limit used for cell input. */
export function isNumericText(value: string): boolean {
  const trimmed = value.trim();
  return NUMBER_PATTERN.test(trimmed) && Number.isFinite(Number(trimmed));
}

function exceedsSpreadsheetPrecision(value: string): boolean {
  const significantDigits = value
    .replace(/^[+-]/, "")
    .replace(/e.*$/i, "")
    .replace(".", "")
    .replace(/^0+/, "");
  return significantDigits.length > 15;
}

export function parseCellInput(input: string): CellValue {
  if (input === "") {
    return null;
  }

  if (input.startsWith("'")) {
    return input.slice(1);
  }

  const trimmedInput = input.trim();
  if (/^true$/i.test(trimmedInput)) {
    return true;
  }
  if (/^false$/i.test(trimmedInput)) {
    return false;
  }

  if (NUMBER_PATTERN.test(trimmedInput) && !exceedsSpreadsheetPrecision(trimmedInput)) {
    const numberValue = Number(trimmedInput);
    if (Number.isFinite(numberValue)) {
      return numberValue;
    }
  }

  return input;
}

export function parseCellContent(
  input: string,
  options?: CalendarInputOptions & { asText?: boolean },
): CellContent | null {
  if (input === "") return null;
  if (options?.asText) {
    return { kind: "literal", value: input.startsWith("'") ? input.slice(1) : input };
  }
  if (input.startsWith("'")) return { kind: "literal", value: input.slice(1) };
  if (input.startsWith("=")) return { kind: "formula", formula: { source: input } };
  const errorCode = formulaErrorCodeFromToken(input);
  if (errorCode) return { kind: "error", error: createFormulaError(errorCode) };
  const date = parseDateWithFormat(input, options);
  const value = date ?? parseCellInput(input);
  return value === null ? null : { kind: "literal", value };
}

export function formatCellValueForDisplay(value: CellValue): string {
  if (value === null) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }

  return String(value);
}

/** Converts a computed result to display text, including stable formula error tokens. */
export function formatComputedValueForDisplay(value: FormulaValue): string {
  if (isFormulaError(value)) return FORMULA_ERROR_TOKENS[value.code];
  return formatCellValueForDisplay(value);
}

export function formatCellValueForInput(value: CellValue): string {
  if (typeof value === "string" && !Object.is(parseCellInput(value), value)) {
    return `'${value}`;
  }

  return formatCellValueForDisplay(value);
}

export function formatCellContentForInput(
  content: CellContent | null | undefined,
  options?: CalendarInputOptions,
): string {
  if (!content) return "";
  if (content.kind === "formula") return content.formula.source;
  if (content.kind === "error") return FORMULA_ERROR_TOKENS[content.error.code];
  if (content.kind === "image") return "";
  if (
    typeof content.value === "string" &&
    (content.value.startsWith("=") ||
      content.value.startsWith("'") ||
      formulaErrorCodeFromToken(content.value) !== null ||
      parseDateWithFormat(content.value, options) !== undefined)
  ) {
    return `'${content.value}`;
  }
  if (
    typeof content.value === "number" &&
    options?.calendarDateSystem &&
    (!options.numberFormat || calendarDateFormat(options.numberFormat, content.value))
  ) {
    const date = formatCalendarDateInput(content.value, options.calendarDateSystem);
    if (date !== undefined) return date;
  }
  return formatCellValueForInput(content.value);
}
