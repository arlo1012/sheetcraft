import { expect, test, vi } from "vitest";
import { validateCellContentDataValidation } from "../../data-validation.js";
import {
  getActiveSheet,
  getCellContent,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  setCellContent,
  type SheetDataValidation,
} from "../../workbook.js";
import { createTestWorkbook } from "../helpers.js";

test("validates literal edits without scanning the sheet for fixed bounds and lists", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const address = { row: 0, column: 0 };
  const context = { workbook, sheet, address };
  const rule: SheetDataValidation = {
    id: "rule",
    range: { start: address, end: address },
    type: "whole",
    operator: "between",
    formula1: " 10 ",
    formula2: "1",
    allowBlank: false,
  };
  const list: SheetDataValidation = {
    id: "list",
    range: rule.range,
    type: "list",
    list: ["10"],
    allowBlank: false,
  };
  setCellContent(sheet, address, { kind: "literal", value: "old" });
  setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: "other" });
  const iterate = vi.spyOn(sheet.cells, Symbol.iterator);
  const keys = vi.spyOn(sheet.cells, "keys");
  const ten = { kind: "literal", value: 10 } as const;
  const blank = { kind: "literal", value: "" } as const;
  const previousValues = { ...list, list: undefined, formula1: "$A$1:$A$2" };

  expect(validateCellContentDataValidation(rule, ten, context)).toEqual({ valid: true });
  expect(validateCellContentDataValidation({ ...rule, formula2: "" }, ten, context)).toEqual({
    valid: false,
    reason: "type",
  });
  expect(validateCellContentDataValidation(list, ten, context)).toEqual({ valid: true });
  expect(validateCellContentDataValidation(list, blank, context)).toEqual({
    valid: false,
    reason: "blank",
  });
  expect(validateCellContentDataValidation(list, null, context)).toEqual({
    valid: false,
    reason: "blank",
  });
  expect(validateCellContentDataValidation({ ...list, allowBlank: true }, null, context)).toEqual({
    valid: true,
  });
  expect(validateCellContentDataValidation(previousValues, ten, context)).toEqual({
    valid: false,
    reason: "list",
  });
  expect(
    validateCellContentDataValidation(previousValues, { kind: "literal", value: "old" }, context),
  ).toEqual({ valid: true });
  expect(iterate).not.toHaveBeenCalled();
  expect(keys).not.toHaveBeenCalled();
});

test("evaluates an edit before computing bounds that read the pending cell", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const address = { row: 0, column: 0 };
  const context = { workbook, sheet, address };
  const probe = { row: MAX_SHEET_ROWS - 1, column: MAX_SHEET_COLUMNS - 1 };
  const old = { kind: "literal", value: 100 } as const;
  const edge = { kind: "literal", value: "edge" } as const;
  setCellContent(sheet, address, old);
  setCellContent(sheet, probe, edge);
  const rule: SheetDataValidation = {
    id: "relative",
    range: { start: address, end: address },
    type: "whole",
    operator: "between",
    formula1: "=A1-1",
    formula2: "=A1+1",
    allowBlank: false,
  };

  expect(
    validateCellContentDataValidation(
      rule,
      { kind: "formula", formula: { source: "=2+3" } },
      context,
    ),
  ).toEqual({ valid: true });
  expect(
    validateCellContentDataValidation(
      { ...rule, formula2: "=A1-2" },
      { kind: "literal", value: 5 },
      context,
    ),
  ).toEqual({ valid: false, reason: "operator" });
  expect(getCellContent(sheet, address)).toEqual(old);
  expect(getCellContent(sheet, probe)).toEqual(edge);
});

test("validates a formula result against the stored list and applies its blank policy", () => {
  const workbook = createTestWorkbook();
  const sheet = getActiveSheet(workbook);
  const address = { row: 0, column: 0 };
  const context = { workbook, sheet, address };
  const stored = { kind: "literal", value: "open" } as const;
  setCellContent(sheet, address, stored);
  const rule: SheetDataValidation = {
    id: "self-list",
    range: { start: address, end: address },
    type: "list",
    formula1: "$A$1",
    allowBlank: false,
  };
  const closed = { kind: "formula", formula: { source: '="closed"' } } as const;
  const blank = { kind: "formula", formula: { source: '=""' } } as const;

  expect(validateCellContentDataValidation(rule, closed, context)).toEqual({
    valid: false,
    reason: "list",
  });
  expect(validateCellContentDataValidation(rule, blank, context)).toEqual({
    valid: false,
    reason: "blank",
  });
  expect(validateCellContentDataValidation({ ...rule, allowBlank: true }, blank, context)).toEqual({
    valid: true,
  });
  expect(getCellContent(sheet, address)).toEqual(stored);
});
