import { expect, test } from "vitest";
import { createSortSheetRangeCommand } from "../../commands/index.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import {
  createSheetSparseState,
  getActiveSheet,
  getCellContent,
  getCellStyle,
  setCellContent,
  setCellStyle,
  setCellValue,
} from "../../workbook.js";
import { createTestWorkbookSession } from "../helpers.js";

const first = { row: 0, column: 0 };
const second = { row: 1, column: 0 };

test("stores only changed contents for plain rows with equivalent translated formulas", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  for (const [row, quantity] of [2, 1].entries()) {
    setCellValue(sheet, { row, column: 0 }, quantity);
    setCellContent(
      sheet,
      { row, column: 1 },
      { kind: "formula", formula: { source: `=A${row + 1}*10` } },
    );
  }
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createSortSheetRangeCommand(sheet.id, { start: first, end: { row: 1, column: 1 } }, 0),
  );
  const inverse = session.history.undoStack.at(-1)?.command;
  expect(inverse).toEqual({
    type: "setCellContents",
    changes: [
      { sheetId: sheet.id, address: first, content: { kind: "literal", value: 2 } },
      { sheetId: sheet.id, address: second, content: { kind: "literal", value: 1 } },
    ],
  });
  const after = createSheetSparseState(sheet);
  expect(getCellContent(sheet, first)).toEqual({ kind: "literal", value: 1 });
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});

test("preserves holes and recovers the original formula after translating outside the grid", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const third = { row: 2, column: 0 };
  const source = { row: 2, column: 1 };
  const target = { row: 0, column: 1 };
  setCellValue(sheet, first, 2);
  setCellValue(sheet, second, 3);
  setCellValue(sheet, third, 1);
  setCellContent(sheet, source, { kind: "formula", formula: { source: "=A1" } });
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createSortSheetRangeCommand(sheet.id, { start: first, end: source }, 0),
  );
  expect(getCellContent(sheet, target)).toEqual({ kind: "formula", formula: { source: "=#REF!" } });
  expect(getCellContent(sheet, source)).toBeNull();
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});

test("reconciles a shared edge even if only the cell outside the sort has a border", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const outer = { row: 0, column: 1 };
  setCellValue(sheet, first, 2);
  setCellValue(sheet, second, 1);
  setCellStyle(sheet, outer, { bold: true, borderLeft: { style: "thin", color: "#112233" } });
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createSortSheetRangeCommand(sheet.id, { start: first, end: second }, 0),
  );
  expect(getCellStyle(sheet, outer)).toEqual({ bold: true });
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});
