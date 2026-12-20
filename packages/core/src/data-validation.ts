import {
  createCellKey,
  createWorkbookEvaluator,
  getDefinedName,
  type CellAddress,
  type CellRange,
  type CellValue,
  type Sheet,
  type SheetDataValidation,
  type Workbook,
} from "./workbook.js";
import type { CellContent } from "./formula/types.js";
import { parseFormulaReference } from "./formula/reference-model.js";
import { translateFormulaForCopy } from "./formula/references.js";
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from "./workbook.js";

export type DataValidationResult =
  | { valid: true }
  | { valid: false; reason: "blank" | "type" | "operator" | "list" | "custom" };
export type DataValidationEvaluationContext = {
  workbook?: Workbook;
  sheet?: Sheet;
  address: CellAddress;
  /** Values are supplied by the caller when formulas need calculation. */
  resolveReference?: (reference: string, origin: CellAddress) => CellValue | null;
  evaluateCustom?: (formula: string, origin: CellAddress, value: CellValue) => boolean | undefined;
};

function inRange(address: CellAddress, range: CellRange): boolean {
  const top = Math.min(range.start.row, range.end.row),
    bottom = Math.max(range.start.row, range.end.row);
  const left = Math.min(range.start.column, range.end.column),
    right = Math.max(range.start.column, range.end.column);
  return (
    address.row >= top && address.row <= bottom && address.column >= left && address.column <= right
  );
}
export function getCellDataValidation(
  sheet: Sheet,
  address: CellAddress,
): SheetDataValidation | undefined {
  return sheet.dataValidations?.find((rule) => inRange(address, rule.range));
}
export function getCellDataValidations(sheet: Sheet, address: CellAddress): SheetDataValidation[] {
  return (sheet.dataValidations ?? []).filter((rule) => inRange(address, rule.range));
}

/** XLSX omits the leading "=". Preserve the stored spelling when moving a rule. */
export function mapDataValidationFormulas(
  rule: SheetDataValidation,
  range: CellRange,
  rewrite: (formula: string) => string,
): SheetDataValidation {
  const result = { ...rule, range };
  const map = (value: string) =>
    value.startsWith("=") ? rewrite(value) : rewrite(`=${value}`).slice(1);
  if (rule.formula1 !== undefined) result.formula1 = map(rule.formula1);
  if (rule.formula2 !== undefined) result.formula2 = map(rule.formula2);
  return result;
}

function formulaAt(source: string, origin: CellAddress, address: CellAddress): string {
  const row = address.row - origin.row;
  const column = address.column - origin.column;
  if (!source.startsWith("=")) source = `=${source}`;
  return row || column
    ? translateFormulaForCopy(source, { row, column }, { includeSheetQualifiedReferences: true })
    : source;
}

/** A validation's relative references are anchored at its first cell. */
export function rebaseDataValidation(
  rule: SheetDataValidation,
  range: CellRange,
): SheetDataValidation {
  return mapDataValidationFormulas(rule, range, (source) =>
    formulaAt(source, rule.range.start, range.start),
  );
}

export function resolveDataValidationListValues(
  rule: SheetDataValidation,
  context: DataValidationEvaluationContext,
): (string | number | boolean)[] {
  if (rule.list) return [...rule.list];
  if (!rule.formula1) return [];
  if (context.workbook && context.sheet) {
    const source = formulaAt(rule.formula1, rule.range.start, context.address).slice(1);
    const reference = parseFormulaReference(source, {
      currentSheetId: context.sheet.id,
      resolveSheetId: (name) =>
        [...context.workbook!.sheets.values()].find(
          (sheet) => sheet.name.toLowerCase() === name.toLowerCase(),
        )?.id ?? null,
    });
    const named = reference
      ? undefined
      : getDefinedName(context.workbook, source, context.sheet.id)?.reference;
    const target =
      reference?.target ??
      (named
        ? {
            sheetId: named.sheetId,
            range: { start: named.start, end: named.end },
          }
        : undefined);
    if (target) {
      const targetSheet = context.workbook.sheets.get(target.sheetId);
      if (!targetSheet) return [];
      const evaluator = createWorkbookEvaluator(context.workbook, targetSheet.id);
      const values: (string | number | boolean)[] = [];
      for (let row = target.range.start.row; row <= target.range.end.row; row++)
        for (let column = target.range.start.column; column <= target.range.end.column; column++) {
          const value = evaluator.getComputedValue({ row, column });
          if (value !== null && typeof value !== "object") values.push(value);
        }
      return values;
    }
  }
  const value = context.resolveReference?.(rule.formula1, context.address);
  if (value == null) return [];
  return typeof value === "string" ? value.split(",").map((entry) => entry.trim()) : [value];
}
function compare(
  operator: NonNullable<SheetDataValidation["operator"]>,
  value: number,
  first: number,
  second?: number,
): boolean {
  switch (operator) {
    case "between":
      return (
        second !== undefined && value >= Math.min(first, second) && value <= Math.max(first, second)
      );
    case "notBetween":
      return (
        second !== undefined && (value < Math.min(first, second) || value > Math.max(first, second))
      );
    case "equal":
      return value === first;
    case "notEqual":
      return value !== first;
    case "greaterThan":
      return value > first;
    case "greaterThanOrEqual":
      return value >= first;
    case "lessThan":
      return value < first;
    case "lessThanOrEqual":
      return value <= first;
  }
}

function copyValidationWorkbook(workbook: Workbook, sheet: Sheet) {
  const shadowSheet: Sheet = { ...sheet, cells: new Map(sheet.cells) };
  const shadowWorkbook: Workbook = { ...workbook, sheets: new Map(workbook.sheets) };
  shadowWorkbook.sheets.set(shadowSheet.id, shadowSheet);
  return { workbook: shadowWorkbook, sheet: shadowSheet };
}

function evaluateValidationFormula(
  source: string,
  rule: SheetDataValidation,
  address: CellAddress,
  shadow: ReturnType<typeof copyValidationWorkbook>,
) {
  const probe = { row: MAX_SHEET_ROWS - 1, column: MAX_SHEET_COLUMNS - 1 };
  const key = createCellKey(probe);
  const cells = shadow.sheet.cells;
  const original = cells.get(key);
  cells.set(key, {
    content: {
      kind: "formula",
      formula: { source: formulaAt(source, rule.range.start, address) },
    },
  });
  try {
    return createWorkbookEvaluator(shadow.workbook, shadow.sheet.id).getComputedValue(probe);
  } finally {
    if (original) cells.set(key, original);
    else cells.delete(key);
  }
}

function evaluateDataValidationBound(
  formula: string,
  rule: SheetDataValidation,
  context: DataValidationEvaluationContext,
  getShadow?: () => ReturnType<typeof copyValidationWorkbook>,
): number | undefined {
  formula = formula.trim();
  if (!formula) return undefined;
  const literal = Number(formula);
  if (Number.isFinite(literal)) return literal;
  const { workbook, sheet, address } = context;
  if (!workbook || !sheet) {
    const resolved = context.resolveReference?.(formula, address);
    return typeof resolved === "number" && Number.isFinite(resolved) ? resolved : undefined;
  }
  const shadow =
    getShadow?.() ?? copyValidationWorkbook(workbook, workbook.sheets.get(sheet.id) ?? sheet);
  const result = evaluateValidationFormula(formula, rule, address, shadow);
  return typeof result === "number" && Number.isFinite(result) ? result : undefined;
}

export function validateCellDataValidation(
  rule: SheetDataValidation,
  value: CellValue,
  context: DataValidationEvaluationContext,
): DataValidationResult {
  if ((value === null || value === "") && rule.allowBlank) return { valid: true };
  if (value === null || value === "") return { valid: false, reason: "blank" };
  if (rule.type === "list")
    return resolveDataValidationListValues(rule, context).some(
      (candidate) => String(candidate) === String(value),
    )
      ? { valid: true }
      : { valid: false, reason: "list" };
  if (rule.type === "custom")
    return context.evaluateCustom?.(rule.formula1 ?? "", context.address, value)
      ? { valid: true }
      : { valid: false, reason: "custom" };
  const numeric =
    rule.type === "textLength"
      ? String(value).length
      : typeof value === "number"
        ? value
        : Number(value);
  if (!Number.isFinite(numeric) || (rule.type === "whole" && !Number.isInteger(numeric)))
    return { valid: false, reason: "type" };
  if (!rule.operator) return { valid: true };
  const first = rule.formula1
    ? evaluateDataValidationBound(rule.formula1, rule, context)
    : undefined;
  const second = rule.formula2
    ? evaluateDataValidationBound(rule.formula2, rule, context)
    : undefined;
  if (first === undefined || (rule.formula2 !== undefined && second === undefined))
    return { valid: false, reason: "type" };
  return compare(rule.operator, numeric, first, second)
    ? { valid: true }
    : { valid: false, reason: "operator" };
}
/** Validates a pending edit without mutating the workbook. */
export function validateCellContentDataValidation(
  rule: SheetDataValidation,
  content: CellContent | null,
  context: DataValidationEvaluationContext,
): DataValidationResult {
  if ((content === null || (content.kind === "literal" && content.value === "")) && rule.allowBlank)
    return { valid: true };
  const { workbook, sheet, address } = context;
  if (!workbook || !sheet)
    return content?.kind === "literal"
      ? validateCellDataValidation(rule, content.value, context)
      : { valid: false, reason: "type" };
  if (content?.kind !== "formula" && content?.kind !== "literal")
    return rule.allowBlank ? { valid: true } : { valid: false, reason: "blank" };

  let shadow: ReturnType<typeof copyValidationWorkbook> | undefined;
  const getShadow = () => {
    if (!shadow) {
      shadow = copyValidationWorkbook(workbook, sheet);
      const key = createCellKey(address);
      shadow.sheet.cells.set(key, { ...shadow.sheet.cells.get(key), content });
    }
    return shadow;
  };
  const value =
    content.kind === "formula"
      ? createWorkbookEvaluator(getShadow().workbook, sheet.id).getComputedValue(address)
      : content.value;
  if (value === null || value === "")
    return rule.allowBlank ? { valid: true } : { valid: false, reason: "blank" };
  if (rule.type === "custom" && rule.formula1) {
    const result = evaluateValidationFormula(rule.formula1, rule, address, getShadow());
    return result === true ? { valid: true } : { valid: false, reason: "custom" };
  }
  if (rule.operator && rule.formula1) {
    const first = evaluateDataValidationBound(rule.formula1, rule, context, getShadow);
    const second =
      rule.formula2 === undefined
        ? undefined
        : evaluateDataValidationBound(rule.formula2, rule, context, getShadow);
    const numeric =
      rule.type === "textLength"
        ? String(value).length
        : typeof value === "number"
          ? value
          : Number(value);
    if (
      !Number.isFinite(numeric) ||
      (rule.type === "whole" && !Number.isInteger(numeric)) ||
      first === undefined ||
      (rule.formula2 !== undefined && second === undefined)
    )
      return { valid: false, reason: "type" };
    return compare(rule.operator, numeric, first, second)
      ? { valid: true }
      : { valid: false, reason: "operator" };
  }
  return validateCellDataValidation(rule, typeof value === "object" ? null : value, context);
}
