import { describe, expect, test } from "vitest";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { serializeWorkbook } from "../../serialization.js";
import { createResizeTableCommand, createUpdateTableCommand } from "../../tables.js";
import {
  getCell,
  getCellContent,
  getCellStyle,
  setCellContent,
  setCellNamedStyle,
  setCellStyle,
} from "../../workbook.js";
import { calculatedColumnFixture } from "./calculated-column-fixture.js";

const rangeEnding = (row: number) => ({ start: { row: 0, column: 0 }, end: { row, column: 2 } });

describe("table data row append", () => {
  test.each([false, true])(
    "copies only last-row number formats with totals=%s in one edit",
    (totalRow) => {
      const { workbook, sheet, session, formula } = calculatedColumnFixture();
      executeWorkbookCommand(session, formula(1));
      if (totalRow) {
        executeWorkbookCommand(session, createUpdateTableCommand(sheet.id, "sales", { totalRow }));
        setCellStyle(
          sheet,
          { row: 4, column: 2 },
          { numberFormat: { kind: "number", fractionDigits: 4 } },
        );
      }
      const numberFormats = [
        { kind: "date", code: "yyyy-mm-dd" },
        { kind: "custom", code: "yyyy-mm-dd hh:mm:ss" },
        { kind: "percent", fractionDigits: 2 },
      ] as const;
      setCellStyle(
        sheet,
        { row: 2, column: 2 },
        { numberFormat: { kind: "percent", fractionDigits: 0 } },
      );
      for (const [column, numberFormat] of numberFormats.entries()) {
        setCellStyle(sheet, { row: 3, column }, { numberFormat, bold: true });
      }
      setCellContent(sheet, { row: 5, column: 0 }, { kind: "literal", value: "Following content" });
      const before = serializeWorkbook(workbook);
      const revision = session.history.revision;

      executeWorkbookCommand(
        session,
        createResizeTableCommand(sheet.id, "sales", rangeEnding(totalRow ? 5 : 4), {
          appendDataRow: true,
        }),
      );

      expect(session.history.revision).toBe(revision + 1);
      for (const [column, numberFormat] of numberFormats.entries()) {
        expect(getCellStyle(sheet, { row: 4, column })).toEqual({ numberFormat });
      }
      expect(getCellContent(sheet, { row: 4, column: 1 })).toBeNull();
      expect(getCellContent(sheet, { row: 4, column: 2 })).toMatchObject({
        formula: { source: "=B5*2" },
      });
      expect(getCellContent(sheet, { row: totalRow ? 6 : 5, column: 0 })).toMatchObject({
        value: "Following content",
      });
      if (totalRow) {
        expect(getCell(sheet, { row: 5, column: 2 })).toMatchObject({
          content: { formula: { source: "=SUBTOTAL(109,C2:C5)" } },
          style: { numberFormat: { kind: "number", fractionDigits: 4 } },
        });
      }
      const after = serializeWorkbook(workbook);
      undoWorkbookCommand(session);
      expect(serializeWorkbook(workbook)).toEqual(before);
      redoWorkbookCommand(session);
      expect(serializeWorkbook(workbook)).toEqual(after);
    },
  );

  test("preserves occupied cells, explicit number formats and named styles in the destination", () => {
    const { workbook, sheet, session } = calculatedColumnFixture();
    const numberFormat = { kind: "date", code: "yyyy-mm-dd" } as const;
    for (let column = 0; column <= 2; column += 1) {
      setCellStyle(sheet, { row: 3, column }, { numberFormat });
    }
    setCellContent(sheet, { row: 4, column: 0 }, { kind: "literal", value: 42 });
    setCellStyle(sheet, { row: 4, column: 1 }, { numberFormat: { kind: "text" } });
    setCellNamedStyle(
      sheet,
      { row: 4, column: 2 },
      { bold: true },
      { styleId: "heading", includes: ["font"] },
    );
    const before = serializeWorkbook(workbook);

    executeWorkbookCommand(
      session,
      createResizeTableCommand(sheet.id, "sales", rangeEnding(4), { appendDataRow: true }),
    );

    expect(getCell(sheet, { row: 4, column: 0 })).toEqual({
      content: { kind: "literal", value: 42 },
    });
    expect(getCellStyle(sheet, { row: 4, column: 1 })).toEqual({ numberFormat: { kind: "text" } });
    expect(getCell(sheet, { row: 4, column: 2 })).toEqual({
      style: { bold: true, numberFormat },
      namedStyle: { styleId: "heading", includes: ["font"], overrides: ["numberFormat"] },
    });
    undoWorkbookCommand(session);
    expect(serializeWorkbook(workbook)).toEqual(before);
  });

  test("ordinary resize and rejected appends never inherit cell formats", () => {
    const { workbook, sheet, session } = calculatedColumnFixture();
    setCellStyle(
      sheet,
      { row: 3, column: 1 },
      { numberFormat: { kind: "percent", fractionDigits: 0 } },
    );
    const before = serializeWorkbook(workbook);
    expect(() =>
      executeWorkbookCommand(
        session,
        createResizeTableCommand(sheet.id, "sales", rangeEnding(5), { appendDataRow: true }),
      ),
    ).toThrow(/append adds one data row/i);
    expect(serializeWorkbook(workbook)).toEqual(before);

    sheet.properties.protected = true;
    expect(() =>
      executeWorkbookCommand(
        session,
        createResizeTableCommand(sheet.id, "sales", rangeEnding(4), { appendDataRow: true }),
      ),
    ).toThrow(/protected/i);
    sheet.properties.protected = false;
    expect(serializeWorkbook(workbook)).toEqual(before);

    executeWorkbookCommand(session, createResizeTableCommand(sheet.id, "sales", rangeEnding(4)));
    expect(getCellStyle(sheet, { row: 4, column: 1 })).toBeUndefined();
  });
});
