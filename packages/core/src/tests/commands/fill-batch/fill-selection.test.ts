import { describe, expect, test, vi } from "vitest";
import { createFillSelectionContentCommand } from "../../../commands/index.js";
import { executeWorkbookCommand, undoWorkbookCommand } from "../../../history.js";
import {
  createSheet,
  getActiveSheet,
  getCellContent,
  insertSheet,
  setCellContent,
  setCellStyle,
  setCellValue,
} from "../../../workbook.js";
import { createTestWorkbookSession } from "../../helpers.js";

const at = (column: number, row = 0) => ({ column, row });
const a1 = at(0),
  b1 = at(1);
const pair = { start: a1, end: b1 };

describe("selection content fill", () => {
  test("uses one undo entry, one change per merge and the same formula at every address", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    sheet.mergedCells = [{ start: a1, end: at(1, 1) }];
    setCellValue(sheet, a1, 12);
    const content = { kind: "formula" as const, formula: { source: "=D1+1" } };
    const command = createFillSelectionContentCommand(
      session.workbook,
      sheet.id,
      { start: at(2, 1), end: a1 },
      content,
    );
    expect(command).not.toHaveProperty("inputIntent");
    expect(command.changes).toEqual(
      [a1, at(2), at(2, 1)].map((address) => ({
        sheetId: sheet.id,
        address,
        content,
      })),
    );
    executeWorkbookCommand(session, command);
    expect(getCellContent(sheet, at(2, 1))).toEqual(content);
    expect(session.history.undoStack).toHaveLength(1);
    undoWorkbookCommand(session);
    expect(getCellContent(sheet, a1)).toEqual({ kind: "literal", value: 12 });
    expect(getCellContent(sheet, at(2, 1))).toBeNull();
  });

  test("checks the final values together before touching the first cell", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    setCellValue(sheet, a1, 10);
    sheet.dataValidations = [
      {
        id: "limit",
        range: { start: b1, end: b1 },
        type: "whole",
        operator: "lessThan",
        formula1: "=A1",
        allowBlank: false,
      },
    ];
    const fill = () =>
      createFillSelectionContentCommand(session.workbook, sheet.id, pair, {
        kind: "literal",
        value: 5,
      });
    expect(fill).toThrow(expect.objectContaining({ reason: "validation" }));
    expect(getCellContent(sheet, a1)).toEqual({ kind: "literal", value: 10 });
    expect(getCellContent(sheet, b1)).toBeNull();
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("rejects partial merges, mixed locks, filtered rows and oversized clears", () => {
    const { workbook } = createTestWorkbookSession();
    const sheet = getActiveSheet(workbook);
    const fill = (range = pair) =>
      createFillSelectionContentCommand(workbook, sheet.id, range, null);
    expect(() => fill({ start: a1, end: at(0, 100_000) })).toThrow(
      expect.objectContaining({ reason: "tooLarge" }),
    );
    sheet.mergedCells = [{ start: b1, end: at(2) }];
    expect(() => fill()).toThrow(expect.objectContaining({ reason: "mergedCells" }));
    sheet.mergedCells = [];
    setCellStyle(sheet, a1, { unlocked: true });
    sheet.properties.protected = true;
    expect(() => fill()).toThrow(expect.objectContaining({ reason: "protected" }));
    sheet.properties.protected = false;
    sheet.filter = {
      range: { start: a1, end: at(1, 2) },
      columns: [],
      advanced: { uniqueOnly: false, hiddenRows: [{ start: 1, end: 1 }] },
    };
    expect(() => fill({ start: a1, end: at(1, 1) })).toThrow(
      expect.objectContaining({ reason: "hiddenCells" }),
    );
  });

  test("blocks projections originating outside the target on a sheet with a delimiter in its ID", () => {
    const { workbook } = createTestWorkbookSession();
    const sheet = createSheet("Data", "data|1");
    insertSheet(workbook, sheet);
    setCellContent(sheet, a1, { kind: "formula", formula: { source: "=SEQUENCE(2,3)" } });
    expect(() =>
      createFillSelectionContentCommand(workbook, sheet.id, { start: b1, end: at(2) }, null),
    ).toThrow(expect.objectContaining({ reason: "spillCells" }));
  });

  test("overwrites populated cells without scanning the sheet for projections", () => {
    const { workbook } = createTestWorkbookSession();
    const sheet = getActiveSheet(workbook);
    setCellValue(sheet, a1, 1);
    setCellValue(sheet, b1, 2);
    const scan = vi.spyOn(sheet.cells, Symbol.iterator);
    const command = createFillSelectionContentCommand(workbook, sheet.id, pair, null);
    expect(command.changes.map((item) => item.content)).toEqual([null, null]);
    expect(scan).not.toHaveBeenCalled();
  });
});
