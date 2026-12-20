import {
  getCellDataValidations,
  validateCellContentDataValidation,
  validateCellDataValidation,
} from "../data-validation.js";
import {
  cloneCellContent,
  createCellKey,
  createWorkbookEvaluator,
  type CellValue,
  type Sheet,
  type SheetDataValidation,
  type Workbook,
} from "../workbook.js";
import { isFormulaError, type CellContent } from "../formula/types.js";
import type { SetCellContentsCommand } from "./contracts.js";
import { DataFillError } from "./fill-common.js";

function createValidationShadow(workbook: Workbook, command: SetCellContentsCommand): Workbook {
  const sheets = new Map(workbook.sheets);
  const copies = new Map<string, Sheet>();
  const sheetFor = (sheetId: string): Sheet => {
    const existing = copies.get(sheetId);
    if (existing) return existing;
    const source = workbook.sheets.get(sheetId);
    if (!source) throw new DataFillError("validation", "The fill target sheet no longer exists.");
    const copy: Sheet = { ...source, cells: new Map(source.cells) };
    copies.set(sheetId, copy);
    sheets.set(sheetId, copy);
    return copy;
  };

  for (const change of command.changes) {
    const sheet = sheetFor(change.sheetId);
    const key = createCellKey(change.address);
    const current = sheet.cells.get(key) ?? {};
    if (change.content === null) {
      const { content: _content, ...withoutContent } = current;
      sheet.cells.set(key, withoutContent);
    } else {
      sheet.cells.set(key, { ...current, content: cloneCellContent(change.content) });
    }
  }
  return { ...workbook, sheets };
}

/** Literal lists and numeric limits can be checked without reading other cells. */
export function validationReadsCells(
  rule: SheetDataValidation,
  content: CellContent | null,
): boolean {
  if (content?.kind === "formula" || rule.type === "custom") return true;
  if (rule.type === "list") return !rule.list && Boolean(rule.formula1);
  return (
    (rule.formula1 !== undefined && !Number.isFinite(Number(rule.formula1))) ||
    (rule.formula2 !== undefined && !Number.isFinite(Number(rule.formula2)))
  );
}

function simpleValue(content: CellContent | null): CellValue | undefined {
  if (content === null) return null;
  return content.kind === "literal" ? content.value : undefined;
}

/**
 * Rejects a fill as one atomic operation when its final values violate a stopping
 * data-validation rule. The original workbook is never mutated during validation.
 */
export function assertFillDataValidation(
  workbook: Workbook,
  command: SetCellContentsCommand,
  confirmedInputWarning?: SetCellContentsCommand["inputValidationWarning"],
): void {
  const hasEnabledRule = command.changes.some((change) => {
    const sheet = workbook.sheets.get(change.sheetId);
    return Boolean(
      sheet &&
      getCellDataValidations(sheet, change.address).some((rule) => rule.showError !== false),
    );
  });
  if (!hasEnabledRule) return;
  let shadow: Workbook | undefined;
  const evaluators = new Map<string, ReturnType<typeof createWorkbookEvaluator>>();
  for (const change of command.changes) {
    const sheet = workbook.sheets.get(change.sheetId);
    if (!sheet) throw new DataFillError("validation", "The fill target sheet no longer exists.");
    const content = change.content;
    for (const rule of getCellDataValidations(sheet, change.address)) {
      if (rule.showError === false) continue;
      if (
        confirmedInputWarning &&
        confirmedInputWarning.sheetId === change.sheetId &&
        confirmedInputWarning.address.row === change.address.row &&
        confirmedInputWarning.address.column === change.address.column &&
        (rule.errorStyle === "warning" || rule.errorStyle === "information") &&
        confirmedInputWarning.ruleSignature === JSON.stringify(rule)
      )
        continue;
      const value = simpleValue(content);
      if (content?.kind === "error" || content?.kind === "image")
        throw new DataFillError("validation", "The fill result violates data validation.");
      const view = validationReadsCells(rule, content)
        ? (shadow ??= createValidationShadow(workbook, command))
        : workbook;
      if (content?.kind === "formula") {
        const evaluator =
          evaluators.get(change.sheetId) ?? createWorkbookEvaluator(view, change.sheetId);
        evaluators.set(change.sheetId, evaluator);
        if (isFormulaError(evaluator.getComputedValue(change.address)))
          throw new DataFillError("validation", "The fill result violates data validation.");
      }
      const context = {
        workbook: view,
        sheet: view.sheets.get(change.sheetId)!,
        address: change.address,
      };
      const result =
        rule.type === "custom" || value === undefined
          ? validateCellContentDataValidation(rule, content, context)
          : validateCellDataValidation(rule, value, context);
      if (!result.valid)
        throw new DataFillError("validation", "The fill result violates data validation.");
    }
  }
}
