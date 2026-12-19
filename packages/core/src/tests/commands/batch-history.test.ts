import { expect, test } from "vitest";
import { createBatchSetCellContentsCommand } from "../../commands/index.js";
import { executeWorkbookCommand, undoWorkbookCommand, redoWorkbookCommand } from "../../history.js";
import {
  createSheetSparseState,
  getActiveSheet,
  getCellNamedStyle,
  setCellNamedStyle,
  setCellValue,
} from "../../workbook.js";
import { createTestWorkbookSession } from "../helpers.js";

test("undo restores a named style displaced by a batch format and redo clears it again", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const address = { row: 0, column: 0 };
  setCellValue(sheet, address, 1);
  setCellNamedStyle(sheet, address, { bold: true }, { styleId: "good", includes: ["font"] });
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createBatchSetCellContentsCommand([
      {
        sheetId: sheet.id,
        address,
        content: { kind: "literal", value: 2 },
        style: { italic: true },
      },
    ]),
  );
  expect(getCellNamedStyle(sheet, address)).toBeUndefined();
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});

test("one undo covers the value and shared edge of the same neighboring cell", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const left = { row: 2, column: 0 };
  const right = { row: 2, column: 1 };
  setCellValue(sheet, right, "old");
  setCellNamedStyle(
    sheet,
    right,
    { bold: true, borderLeft: { style: "thin", color: "#123456" } },
    { styleId: "good", includes: ["font"] },
  );
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createBatchSetCellContentsCommand(
      [
        { sheetId: sheet.id, address: left, content: { kind: "literal", value: 5 }, style: null },
        { sheetId: sheet.id, address: right, content: { kind: "literal", value: "new" } },
      ],
      { reconcileBorders: true },
    ),
  );
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});
