import { expect, test } from "vitest";
import {
  createBatchSetCellContentsCommand,
  createPasteCellContentsCommand,
} from "../../commands/index.js";
import { executeWorkbookCommand, undoWorkbookCommand, redoWorkbookCommand } from "../../history.js";
import {
  createSheetSparseState,
  getActiveSheet,
  getCell,
  getCellNamedStyle,
  getCellStyle,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellStyle,
  setCellValue,
} from "../../workbook.js";
import { DEFAULT_CELL_TEXT_COLOR } from "../../style.js";
import { createTestWorkbookSession } from "../helpers.js";

test("a mixed batch keeps omitted metadata and clears explicit nulls through undo and redo", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const left = { row: 0, column: 0 };
  const right = { row: 0, column: 1 };
  const fields = {
    style: { bold: true as const },
    note: { text: "original" },
    hyperlink: { target: "https://example.com" },
  };
  for (const address of [left, right]) {
    setCellStyle(sheet, address, fields.style);
    setCellNote(sheet, address, fields.note);
    setCellHyperlink(sheet, address, fields.hyperlink);
  }
  const before = createSheetSparseState(sheet);
  const edit = {
    sheetId: sheet.id,
    address: left,
    content: { kind: "literal" as const, value: 8 },
  };
  const clear = {
    ...edit,
    address: right,
    style: null,
    note: null,
    hyperlink: null,
    namedStyle: null,
    sparkline: null,
    threadedComments: null,
  };
  const command = createBatchSetCellContentsCommand([edit, clear]);
  expect(command.changes).toStrictEqual([edit, clear]);
  edit.content.value = 9;
  expect(executeWorkbookCommand(session, command)).toBe(true);
  expect(getCell(sheet, left)).toMatchObject({ ...fields, content: { value: 8 } });
  expect(getCell(sheet, right)).toEqual({ content: { kind: "literal", value: 8 } });
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});

test.each(["binding only", "style and binding"])(
  "preserves a definition-owned default font color through %s, undo and redo",
  (mode) => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const address = { row: 0, column: 0 };
    const style = { textColor: DEFAULT_CELL_TEXT_COLOR };
    setCellValue(sheet, address, 1);
    setCellNamedStyle(sheet, address, style, { styleId: "first", includes: ["font"] });
    const before = createSheetSparseState(sheet);
    const command = createBatchSetCellContentsCommand([
      {
        sheetId: sheet.id,
        address,
        content: { kind: "literal", value: 1 },
        ...(mode === "style and binding" && { style }),
        namedStyle: { styleId: "second", includes: ["font"] },
      },
    ]);
    expect(executeWorkbookCommand(session, command)).toBe(true);
    expect(getCellNamedStyle(sheet, address)?.styleId).toBe("second");
    expect(getCellStyle(sheet, address)).toEqual(style);
    const after = createSheetSparseState(sheet);
    expect(undoWorkbookCommand(session)).toBe(true);
    expect(createSheetSparseState(sheet)).toEqual(before);
    expect(redoWorkbookCommand(session)).toBe(true);
    expect(createSheetSparseState(sheet)).toEqual(after);
  },
);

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

test("paste preserves the adjacent font binding when clearing a shared border", () => {
  const session = createTestWorkbookSession();
  const sheet = getActiveSheet(session.workbook);
  const left = { row: 0, column: 0 };
  const right = { row: 0, column: 1 };
  const font = { textColor: DEFAULT_CELL_TEXT_COLOR };
  setCellNamedStyle(
    sheet,
    right,
    { ...font, borderLeft: { style: "thin", color: "#123456" } },
    { styleId: "neighbor", includes: ["font"] },
  );
  const before = createSheetSparseState(sheet);
  executeWorkbookCommand(
    session,
    createPasteCellContentsCommand(sheet.id, left, [[{ kind: "literal", value: 3 }]], {
      styles: [[font]],
      namedStyles: [[{ styleId: "pasted", includes: ["font"] }]],
    }),
  );
  expect(getCellStyle(sheet, left)).toEqual(font);
  expect(getCellNamedStyle(sheet, left)?.styleId).toBe("pasted");
  expect(getCellStyle(sheet, right)).toEqual(font);
  expect(getCellNamedStyle(sheet, right)?.styleId).toBe("neighbor");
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
  expect(getCellNamedStyle(sheet, right)?.styleId).toBe("good");
  expect(getCellStyle(sheet, right)).toEqual({ bold: true });
  const after = createSheetSparseState(sheet);
  expect(undoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(before);
  expect(redoWorkbookCommand(session)).toBe(true);
  expect(createSheetSparseState(sheet)).toEqual(after);
});
