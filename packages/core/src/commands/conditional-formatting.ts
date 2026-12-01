import {
  cloneConditionalFormatRule,
  normalizeConditionalFormatRules,
  type SheetConditionalFormatRule,
} from "../conditional-formatting.js";
import { clearConditionalFormatRanges } from "../conditional-formatting-transfer.js";
import { type CellRange, type Workbook } from "../workbook.js";
import type {
  ClearSheetConditionalFormatsCommand,
  SetSheetConditionalFormatsCommand,
} from "./contracts.js";
import { assertCellRange, getSheetOrThrow, normalizeRange } from "./helpers.js";

export function createSetSheetConditionalFormatsCommand(
  sheetId: string,
  rules: readonly SheetConditionalFormatRule[],
): SetSheetConditionalFormatsCommand {
  return {
    type: "setSheetConditionalFormats",
    sheetId,
    rules: normalizeConditionalFormatRules(rules),
  };
}

export function createClearSheetConditionalFormatsCommand(
  sheetId: string,
  range?: CellRange,
): ClearSheetConditionalFormatsCommand {
  return {
    type: "clearSheetConditionalFormats",
    sheetId,
    ...(range ? { range: normalizeRange(range) } : {}),
  };
}

export function applySetSheetConditionalFormatsCommand(
  workbook: Workbook,
  command: SetSheetConditionalFormatsCommand,
): SetSheetConditionalFormatsCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const previous = (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule);
  const rules = normalizeConditionalFormatRules(command.rules);
  if (JSON.stringify(previous) === JSON.stringify(rules)) return null;
  sheet.conditionalFormats = rules.map(cloneConditionalFormatRule);
  return { type: "setSheetConditionalFormats", sheetId: sheet.id, rules: previous };
}

export function applyClearSheetConditionalFormatsCommand(
  workbook: Workbook,
  command: ClearSheetConditionalFormatsCommand,
): SetSheetConditionalFormatsCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const rules = (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule);
  if (!rules.length) return null;
  if (!command.range) {
    sheet.conditionalFormats = [];
    return { type: "setSheetConditionalFormats", sheetId: sheet.id, rules };
  }

  const cut = normalizeRange(command.range);
  assertCellRange(cut);
  const next = normalizeConditionalFormatRules(clearConditionalFormatRanges(rules, [cut]));
  if (JSON.stringify(next) === JSON.stringify(rules)) return null;
  sheet.conditionalFormats = next.map(cloneConditionalFormatRule);
  return { type: "setSheetConditionalFormats", sheetId: sheet.id, rules };
}
