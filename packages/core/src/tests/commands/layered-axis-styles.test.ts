import { describe, expect, test } from "vitest";
import { createTestWorkbookSession } from "../helpers.js";
import {
  createAdjustCellIndentCommand,
  createAdjustCellNumberFormatDecimalsCommand,
  createApplyCellBordersCommand,
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
  createDeleteSheetAxisCommand,
  createInsertSheetAxisCommand,
  createMoveSheetAxisCommand,
} from "../../commands/index.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { deserializeWorkbook, serializeWorkbook } from "../../serialization.js";
import {
  classifyStyleRange,
  getMultiRangeSelectionCellStyleState,
  getSelectionBorderState,
  getSelectionCellStyleState,
  isCellStyleRangeSupported,
} from "../../style-state.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  getActiveSheet,
  getCellStyle,
  getColumnStyle,
  getDefaultSheetStyle,
  getEffectiveCellStyle,
  getRowStyle,
  setCellValue,
} from "../../workbook.js";

const wholeRows = (start: number, end = start) => ({
  start: { row: start, column: 0 },
  end: { row: end, column: MAX_SHEET_COLUMNS - 1 },
});

const wholeCols = (start: number, end = start) => ({
  start: { row: 0, column: start },
  end: { row: MAX_SHEET_ROWS - 1, column: end },
});

const wholeSheet = () => ({
  start: { row: 0, column: 0 },
  end: { row: MAX_SHEET_ROWS - 1, column: MAX_SHEET_COLUMNS - 1 },
});

describe("layered row, column, and sheet styles", () => {
  test("classifies and permits whole-row, whole-column, and whole-sheet style ranges", () => {
    expect(classifyStyleRange(wholeRows(0, 9))).toBe("rows");
    expect(classifyStyleRange(wholeCols(2, 4))).toBe("columns");
    expect(classifyStyleRange(wholeSheet())).toBe("sheet");
    expect(classifyStyleRange({ start: { row: 0, column: 0 }, end: { row: 5, column: 5 } })).toBe(
      "cells",
    );

    expect(isCellStyleRangeSupported(wholeRows(0, 9))).toBe(true);
    expect(isCellStyleRangeSupported(wholeCols(0))).toBe(true);
    expect(isCellStyleRangeSupported(wholeSheet())).toBe(true);
    expect(
      isCellStyleRangeSupported({ start: { row: 0, column: 0 }, end: { row: 1000, column: 100 } }),
    ).toBe(false);
  });

  test("styles 10 whole rows, 1 whole column, and whole sheet without materializing blank cells", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);

    // 10 rows = 163,840 cells (previously rejected by 100,000 cap).
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(sheet.id, wholeRows(0, 9), {
          bold: true,
          fillColor: "#FEF08A",
        }),
      ),
    ).toBe(true);
    expect(sheet.cells.size).toBe(0);
    expect(getRowStyle(sheet, 0)).toEqual({ bold: true, fillColor: "#fef08a" });
    expect(getRowStyle(sheet, 9)).toEqual({ bold: true, fillColor: "#fef08a" });
    expect(getEffectiveCellStyle(sheet, { row: 5, column: 1200 })).toEqual({
      bold: true,
      fillColor: "#fef08a",
    });

    // Undo restores completely cleanly.
    undoWorkbookCommand(session);
    expect(sheet.rowStyles).toBeUndefined();
    expect(getEffectiveCellStyle(sheet, { row: 5, column: 1200 })).toBeUndefined();

    // Redo reapplies.
    redoWorkbookCommand(session);
    expect(getEffectiveCellStyle(sheet, { row: 5, column: 1200 })).toEqual({
      bold: true,
      fillColor: "#fef08a",
    });

    // Single whole column (1,048,576 cells).
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(sheet.id, wholeCols(2), { italic: true, textColor: "#dc2626" }),
      ),
    ).toBe(true);
    expect(getColumnStyle(sheet, 2)).toEqual({ italic: true, textColor: "#dc2626" });
    // Unstyled row in column C inherits column style.
    expect(getEffectiveCellStyle(sheet, { row: 500_000, column: 2 })).toEqual({
      italic: true,
      textColor: "#dc2626",
    });
    // Latest column style wins at intersection with earlier row style (row 5, col 2).
    expect(getEffectiveCellStyle(sheet, { row: 5, column: 2 })).toEqual({
      bold: true,
      fillColor: "#fef08a",
      italic: true,
      textColor: "#dc2626",
    });

    // Whole sheet font family update.
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellStyleCommand(sheet.id, wholeSheet(), { fontSize: 11 }),
      ),
    ).toBe(true);
    expect(getDefaultSheetStyle(sheet)).toEqual({ fontSize: 11 });
    expect(getEffectiveCellStyle(sheet, { row: 999_999, column: 16_000 })).toEqual({
      fontSize: 11,
    });
    expect(getEffectiveCellStyle(sheet, { row: 500_000, column: 2 })).toEqual({
      italic: true,
      textColor: "#dc2626",
      fontSize: 11,
    });
  });

  test("supports single-cell unbold and full styleReset inside a styled column with lossless undo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    setCellValue(sheet, { row: 1, column: 0 }, "Header");

    executeWorkbookCommand(
      session,
      createApplyCellStyleCommand(sheet.id, wholeCols(0), { bold: true, fillColor: "#DBEAFE" }),
    );
    expect(getEffectiveCellStyle(sheet, { row: 1, column: 0 })).toEqual({
      bold: true,
      fillColor: "#dbeafe",
    });

    // Unbold only A2 — keeps fillColor!
    executeWorkbookCommand(
      session,
      createApplyCellStyleCommand(
        sheet.id,
        { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
        { bold: false },
      ),
    );
    expect(getEffectiveCellStyle(sheet, { row: 1, column: 0 })).toEqual({ fillColor: "#dbeafe" });
    expect(getEffectiveCellStyle(sheet, { row: 2, column: 0 })).toEqual({
      bold: true,
      fillColor: "#dbeafe",
    });

    // Clear all style on A2 — sets styleReset so it no longer inherits column style.
    executeWorkbookCommand(
      session,
      createApplyCellStyleCommand(
        sheet.id,
        { start: { row: 1, column: 0 }, end: { row: 1, column: 0 } },
        { bold: null, fillColor: null },
      ),
    );
    expect(getCellStyle(sheet, { row: 1, column: 0 })).toBeUndefined();
    expect(getEffectiveCellStyle(sheet, { row: 1, column: 0 })).toBeUndefined();
    expect(sheet.cells.get("1:0")?.styleReset).toBe(true);

    // Serialization preserves styleReset and columnStyles.
    const roundTripped = deserializeWorkbook(serializeWorkbook(session.workbook));
    const rtSheet = getActiveSheet(roundTripped);
    expect(getColumnStyle(rtSheet, 0)).toEqual({ bold: true, fillColor: "#dbeafe" });
    expect(getEffectiveCellStyle(rtSheet, { row: 1, column: 0 })).toBeUndefined();
    expect(rtSheet.cells.get("1:0")?.styleReset).toBe(true);

    // Undo restores A2 back to { fillColor }, then back to inheriting column style.
    undoWorkbookCommand(session);
    expect(getEffectiveCellStyle(sheet, { row: 1, column: 0 })).toEqual({ fillColor: "#dbeafe" });
    undoWorkbookCommand(session);
    expect(getCellStyle(sheet, { row: 1, column: 0 })).toBeUndefined();
    expect(getEffectiveCellStyle(sheet, { row: 1, column: 0 })).toEqual({
      bold: true,
      fillColor: "#dbeafe",
    });
  });

  test("supports borders, decimals, indent, and cell format dialog on whole axes", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const border = { style: "thin" as const, color: "#111827" };

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellBordersCommand(sheet.id, wholeCols(1, 2), { preset: "outer", border }),
      ),
    ).toBe(true);
    expect(getColumnStyle(sheet, 1)?.borderLeft).toEqual(border);
    expect(getColumnStyle(sheet, 2)?.borderRight).toEqual(border);

    expect(
      executeWorkbookCommand(session, createAdjustCellIndentCommand(sheet.id, wholeRows(0), 1)),
    ).toBe(true);
    expect(getRowStyle(sheet, 0)?.indent).toBe(1);

    expect(
      executeWorkbookCommand(
        session,
        createAdjustCellNumberFormatDecimalsCommand(sheet.id, wholeCols(1), 1),
      ),
    ).toBe(true);
    expect(getColumnStyle(sheet, 1)?.numberFormat).toEqual({ kind: "number", fractionDigits: 1 });

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(sheet.id, wholeCols(1), {
          style: { bold: true },
          borderFormat: { color: "#EF4444" },
        }),
      ),
    ).toBe(true);
    expect(getColumnStyle(sheet, 1)?.bold).toBe(true);
    expect(getColumnStyle(sheet, 1)?.borderLeft?.color).toBe("#ef4444");

    // Sparse style-state & border-state queries finish instantaneously with accurate state.
    const colState = getSelectionCellStyleState(sheet, wholeCols(1));
    expect(colState.bold).toBe("on");
    expect(colState.indent.mixed).toBe(true); // row 0 has indent 1, other rows have 0.

    const multiState = getMultiRangeSelectionCellStyleState(sheet, [wholeCols(1), wholeCols(3)]);
    expect(multiState.bold).toBe("mixed");

    const borderState = getSelectionBorderState(sheet, wholeCols(1, 2));
    expect(borderState.left.value?.color).toBe("#ef4444");
    expect(borderState.right.value?.color).toBe("#111827");
  });

  test("shifts, deletes, and moves rowStyles and columnStyles losslessly", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);

    executeWorkbookCommand(
      session,
      createApplyCellStyleCommand(sheet.id, wholeRows(2), { fillColor: "#BBF7D0" }),
    );
    executeWorkbookCommand(
      session,
      createApplyCellStyleCommand(sheet.id, wholeCols(1), { italic: true }),
    );

    // Insert 2 rows at row 1 -> row 2 shifts to row 4.
    executeWorkbookCommand(session, createInsertSheetAxisCommand(sheet.id, "row", 1, 2));
    expect(getRowStyle(sheet, 2)).toBeUndefined();
    expect(getRowStyle(sheet, 4)).toEqual({ fillColor: "#bbf7d0" });
    undoWorkbookCommand(session);
    expect(getRowStyle(sheet, 2)).toEqual({ fillColor: "#bbf7d0" });

    // Delete row 2 -> style removed, undo restores it.
    executeWorkbookCommand(session, createDeleteSheetAxisCommand(sheet.id, "row", 2, 1));
    expect(getRowStyle(sheet, 2)).toBeUndefined();
    undoWorkbookCommand(session);
    expect(getRowStyle(sheet, 2)).toEqual({ fillColor: "#bbf7d0" });

    // Move column 1 to column 3 -> column style moves with it.
    executeWorkbookCommand(session, createMoveSheetAxisCommand(sheet.id, "column", 1, 1, 3));
    expect(getColumnStyle(sheet, 1)).toBeUndefined();
    expect(getColumnStyle(sheet, 3)).toEqual({ italic: true });
    undoWorkbookCommand(session);
    expect(getColumnStyle(sheet, 1)).toEqual({ italic: true });
    expect(getColumnStyle(sheet, 3)).toBeUndefined();
  });
});
