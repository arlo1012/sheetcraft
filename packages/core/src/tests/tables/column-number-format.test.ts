import { expect, test } from "vitest";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { serializeWorkbook, deserializeWorkbook } from "../../serialization.js";
import { createCreateTableCommand } from "../../tables.js";
import { getActiveSheet, getCellStyle } from "../../workbook.js";
import { calculatedColumnFixture } from "./calculated-column-fixture.js";

test("the table's data format survives snapshots and calculated-column edits without restyling cells", () => {
  const { workbook, sheet, session, formula } = calculatedColumnFixture();
  const code = String.raw`yyyy\-mm\-dd\ hh:mm:ss`;
  sheet.tables![0]!.columns[2]!.dataNumberFormatCode = code;
  const before = serializeWorkbook(workbook);
  executeWorkbookCommand(session, formula(1));
  const after = serializeWorkbook(workbook);
  const restored = getActiveSheet(deserializeWorkbook(after));
  expect(restored.tables![0]!.columns[2]).toMatchObject({
    dataNumberFormatCode: code,
    calculatedColumnFormula: "=B2*2",
  });
  expect(getCellStyle(restored, { row: 1, column: 2 })?.numberFormat).toBeUndefined();
  undoWorkbookCommand(session);
  expect(serializeWorkbook(workbook)).toEqual(before);
  redoWorkbookCommand(session);
  expect(serializeWorkbook(workbook)).toEqual(after);
});

test("a malformed column format is rejected before a table command can change the document", () => {
  const { workbook, sheet, session } = calculatedColumnFixture();
  const table = sheet.tables![0]!;
  sheet.tables = [];
  table.columns[1]!.dataNumberFormatCode = "0\n0";
  const before = serializeWorkbook(workbook);
  expect(() =>
    executeWorkbookCommand(session, createCreateTableCommand(sheet.id, table)),
  ).toThrow();
  expect(serializeWorkbook(workbook)).toEqual(before);
  expect(session.history.undoStack).toHaveLength(0);
});

test("unusable table number formats cannot silently disappear on snapshot restore", () => {
  const { workbook } = calculatedColumnFixture();
  const snapshot = serializeWorkbook(workbook);
  const col = snapshot.sheets[0]!.tables![0]!.columns[1]!;
  for (const code of [null, 10, "", "0\n0", "0".repeat(256)]) {
    Object.assign(col, { dataNumberFormatCode: code });
    expect(() => deserializeWorkbook(snapshot)).toThrow();
  }
});
