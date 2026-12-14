import { describe, expect, test, vi } from "vitest";
import {
  applyCellFormatCommand,
  createApplyCellFormatCommand,
  createMergeCellsCommand,
} from "../../commands/index.js";
import { WorkbookDomainError } from "../../errors.js";
import { executeWorkbookCommand, redoWorkbookCommand, undoWorkbookCommand } from "../../history.js";
import { serializeWorkbook } from "../../serialization.js";
import {
  createSheetSparseState,
  getActiveSheet,
  getCellStyle,
  getCellValue,
  setCellContent,
  setCellHyperlink,
  setCellNamedStyle,
  setCellNote,
  setCellSparkline,
  setCellStyle,
  setCellValue,
  type Sheet,
} from "../../workbook.js";
import { createTestWorkbookSession } from "../helpers.js";

function populateUnrelatedCells(sheet: Sheet, count = 2_000): void {
  for (let index = 0; index < count; index += 1) {
    const address = { row: 100 + index, column: 10 };
    setCellContent(sheet, address, { kind: "literal", value: `unrelated-${index}` });
    setCellStyle(sheet, address, { bold: true, fillColor: "#f0f4f8" });
  }
}

describe("cell format merge commands", () => {
  test("merges with formatting as one reversible history entry", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const range = { start: { row: 1, column: 1 }, end: { row: 1, column: 2 } };
    setCellValue(sheet, range.start, "anchor");
    setCellValue(sheet, range.end, "discarded");

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(sheet.id, range, {
          style: { horizontalAlign: "center" },
          merge: true,
        }),
      ),
    ).toBe(true);
    expect(session.history.undoStack).toHaveLength(1);
    expect(sheet.mergedCells).toEqual([range]);
    expect(getCellValue(sheet, range.end)).toBeNull();
    expect(getCellStyle(sheet, range.start)).toMatchObject({ horizontalAlign: "center" });

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(sheet.mergedCells).toEqual([]);
    expect(getCellValue(sheet, range.end)).toBe("discarded");
    expect(getCellStyle(sheet, range.start)).toBeUndefined();
  });

  test("rolls formatting back when the requested merge overlaps an existing merge", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const existing = { start: { row: 1, column: 1 }, end: { row: 1, column: 2 } };
    expect(executeWorkbookCommand(session, createMergeCellsCommand(sheet.id, existing))).toBe(true);
    const before = createSheetSparseState(sheet);

    expect(() =>
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(
          sheet.id,
          { start: { row: 1, column: 2 }, end: { row: 1, column: 3 } },
          { style: { bold: true }, merge: true },
        ),
      ),
    ).toThrow(WorkbookDomainError);
    expect(createSheetSparseState(sheet)).toEqual(before);
  });

  test("unmerges before applying the format to every cell in the former merged range", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    const range = { start: { row: 1, column: 1 }, end: { row: 1, column: 2 } };
    expect(executeWorkbookCommand(session, createMergeCellsCommand(sheet.id, range))).toBe(true);

    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(sheet.id, range, {
          style: { horizontalAlign: "right" },
          merge: false,
        }),
      ),
    ).toBe(true);
    expect(sheet.mergedCells).toEqual([]);
    expect(getCellStyle(sheet, range.start)).toEqual({ horizontalAlign: "right" });
    expect(getCellStyle(sheet, range.end)).toEqual({ horizontalAlign: "right" });

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(sheet.mergedCells).toEqual([range]);
    expect(getCellStyle(sheet, range.start)).toBeUndefined();
    expect(getCellStyle(sheet, range.end)).toBeUndefined();
  });

  test("merge: true with style and borders on a 2,000-cell sheet produces a compact restoreMergedCells inverse and byte-identical undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    const range = { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } };
    setCellContent(sheet, range.start, {
      kind: "literal",
      value: "anchor",
      fontRuns: [{ start: 0, end: 3, fontFamily: "Courier New" }],
    });
    setCellHyperlink(sheet, range.start, { target: "https://example.com/anchor" });
    setCellNote(sheet, range.start, { text: "anchor note" });
    setCellContent(sheet, { row: 1, column: 2 }, { kind: "literal", value: "discarded" });
    setCellStyle(sheet, { row: 1, column: 2 }, { italic: true });
    setCellStyle(
      sheet,
      { row: 1, column: 0 },
      { borderRight: { style: "dashed", color: "#998877" } },
    );
    setCellHyperlink(sheet, { row: 1, column: 0 }, { target: "https://example.com/neighbor" });
    setCellSparkline(
      sheet,
      { row: 1, column: 3 },
      {
        type: "line",
        source: { start: { row: 10, column: 0 }, end: { row: 10, column: 3 } },
        color: "#112233",
        negativeColor: "#cc0000",
        markers: false,
        axis: false,
        showHidden: false,
        empty: "gap",
      },
    );
    setCellStyle(
      sheet,
      { row: 1, column: 3 },
      { borderLeft: { style: "dotted", color: "#445566" } },
    );

    const beforeSnapshot = JSON.stringify(serializeWorkbook(session.workbook));
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(sheet.id, range, {
          merge: true,
          style: { horizontalAlign: "center", fontFamily: "Georgia" },
          borders: [{ preset: "outer", border: { style: "thin", color: "#123456" } }],
        }),
      ),
    ).toBe(true);
    const afterSnapshot = JSON.stringify(serializeWorkbook(session.workbook));

    const inverse = session.history.undoStack.at(-1)?.command;
    expect(inverse).toBeDefined();
    expect(inverse!.type).toBe("restoreMergedCells");
    expect(Buffer.byteLength(JSON.stringify(inverse), "utf8")).toBeLessThan(4096);

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(beforeSnapshot);

    const redoInverse = session.history.redoStack.at(-1)?.command;
    expect(redoInverse?.type).toBe("restoreMergedCells");
    expect(Buffer.byteLength(JSON.stringify(redoInverse), "utf8")).toBeLessThan(4096);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(afterSnapshot);
  });

  test("merge: false with style and borders on a 2,000-cell sheet produces a compact restoreMergedCells inverse and byte-identical undo/redo", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    const range = { start: { row: 2, column: 2 }, end: { row: 3, column: 3 } };
    expect(executeWorkbookCommand(session, createMergeCellsCommand(sheet.id, range))).toBe(true);
    setCellContent(sheet, range.start, {
      kind: "literal",
      value: "merged",
      fontRuns: [{ start: 0, end: 6, fontFamily: "Courier New" }],
    });
    setCellNamedStyle(
      sheet,
      range.start,
      { bold: true, borderTop: { style: "thin", color: "#112233" } },
      { styleId: "accent", includes: ["font"] },
    );
    setCellHyperlink(sheet, range.start, { target: "https://example.com/merged" });
    setCellNote(sheet, range.start, { text: "merged note" });
    setCellSparkline(sheet, range.start, {
      type: "column",
      source: { start: { row: 20, column: 0 }, end: { row: 20, column: 2 } },
      color: "#224466",
      negativeColor: "#aa1122",
      markers: true,
      axis: false,
      showHidden: false,
      empty: "zero",
    });
    setCellStyle(
      sheet,
      { row: 2, column: 1 },
      { borderRight: { style: "dashed", color: "#445566" } },
    );

    const beforeSnapshot = JSON.stringify(serializeWorkbook(session.workbook));
    expect(
      executeWorkbookCommand(
        session,
        createApplyCellFormatCommand(sheet.id, range, {
          merge: false,
          style: { horizontalAlign: "right", fontFamily: "Georgia" },
          borders: [{ preset: "all", border: { style: "medium", color: "#334455" } }],
          borderFormat: { color: "#667788" },
        }),
      ),
    ).toBe(true);
    const afterSnapshot = JSON.stringify(serializeWorkbook(session.workbook));

    const inverse = session.history.undoStack.at(-1)?.command;
    expect(inverse).toBeDefined();
    expect(inverse!.type).toBe("restoreMergedCells");
    expect(Buffer.byteLength(JSON.stringify(inverse), "utf8")).toBeLessThan(4096);

    expect(undoWorkbookCommand(session)).toBe(true);
    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(beforeSnapshot);

    const redoInverse = session.history.redoStack.at(-1)?.command;
    expect(redoInverse?.type).toBe("restoreMergedCells");
    expect(Buffer.byteLength(JSON.stringify(redoInverse), "utf8")).toBeLessThan(4096);

    expect(redoWorkbookCommand(session)).toBe(true);
    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(afterSnapshot);
  });

  test("leaves zero partial mutation when merge: true succeeds and a style write fails mid-loop", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    const range = { start: { row: 1, column: 1 }, end: { row: 1, column: 2 } };
    setCellValue(sheet, range.start, "anchor");
    setCellValue(sheet, range.end, "discarded");
    setCellValue(sheet, { row: 1, column: 0 }, "neighbor");
    setCellStyle(
      sheet,
      { row: 1, column: 0 },
      { borderRight: { style: "thin", color: "#111111" } },
    );

    const beforeSnapshot = JSON.stringify(serializeWorkbook(session.workbook));
    const originalSet = sheet.cells.set.bind(sheet.cells);
    let setCalls = 0;
    const spy = vi.spyOn(sheet.cells, "set").mockImplementation((key, value) => {
      setCalls += 1;
      // Call 1 = merge anchor write, Call 2 = anchor style write, Call 3 = neighbor border reconciliation.
      if (setCalls === 3) {
        throw new Error("simulated style write failure");
      }
      return originalSet(key, value);
    });

    try {
      expect(() =>
        applyCellFormatCommand(
          session.workbook,
          createApplyCellFormatCommand(sheet.id, range, {
            merge: true,
            style: { bold: true },
            borders: [{ preset: "outer", border: { style: "medium", color: "#223344" } }],
          }),
        ),
      ).toThrow("simulated style write failure");
    } finally {
      spy.mockRestore();
    }

    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(beforeSnapshot);
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("rolls back both styleInverse and mergeInverse if combining fails after style application", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    const range = { start: { row: 1, column: 1 }, end: { row: 1, column: 2 } };
    setCellValue(sheet, range.start, "anchor");
    setCellValue(sheet, range.end, "discarded");
    setCellValue(sheet, { row: 1, column: 0 }, "neighbor");
    setCellStyle(
      sheet,
      { row: 1, column: 0 },
      { borderRight: { style: "thin", color: "#111111" } },
    );

    const beforeSnapshot = JSON.stringify(serializeWorkbook(session.workbook));
    const originalGet = sheet.cells.get.bind(sheet.cells);
    let sawNeighborClear = false;
    let combinedPhaseGetFired = false;
    const originalSet = sheet.cells.set.bind(sheet.cells);
    const setSpy = vi.spyOn(sheet.cells, "set").mockImplementation((key, value) => {
      if (key === "1:0" && !value.style) {
        sawNeighborClear = true;
      }
      return originalSet(key, value);
    });
    const getSpy = vi.spyOn(sheet.cells, "get").mockImplementation((key) => {
      if (sawNeighborClear && !combinedPhaseGetFired && key === "1:0") {
        combinedPhaseGetFired = true;
        throw new Error("simulated combine snapshot failure");
      }
      return originalGet(key);
    });

    try {
      expect(() =>
        executeWorkbookCommand(
          session,
          createApplyCellFormatCommand(sheet.id, range, {
            merge: true,
            style: { bold: true },
            borders: [{ preset: "outer", border: { style: "medium", color: "#223344" } }],
          }),
        ),
      ).toThrow("simulated combine snapshot failure");
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }

    expect(combinedPhaseGetFired).toBe(true);
    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(beforeSnapshot);
    expect(session.history.undoStack).toHaveLength(0);
  });

  test("leaves zero partial mutation when merge: false succeeds and a style write fails mid-loop", () => {
    const session = createTestWorkbookSession();
    const sheet = getActiveSheet(session.workbook);
    populateUnrelatedCells(sheet, 2_000);

    const range = { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } };
    setCellValue(sheet, range.start, "merged");
    expect(executeWorkbookCommand(session, createMergeCellsCommand(sheet.id, range))).toBe(true);
    const undoDepthBefore = session.history.undoStack.length;
    const beforeSnapshot = JSON.stringify(serializeWorkbook(session.workbook));

    const originalSet = sheet.cells.set.bind(sheet.cells);
    let setCalls = 0;
    const spy = vi.spyOn(sheet.cells, "set").mockImplementation((key, value) => {
      setCalls += 1;
      // Unmerge does not write cells; call 1 = first unmerged cell style, call 2 = second cell fails.
      if (setCalls === 2) {
        throw new Error("simulated unmerge style failure");
      }
      return originalSet(key, value);
    });

    try {
      expect(() =>
        executeWorkbookCommand(
          session,
          createApplyCellFormatCommand(sheet.id, range, {
            merge: false,
            style: { italic: true },
          }),
        ),
      ).toThrow("simulated unmerge style failure");
    } finally {
      spy.mockRestore();
    }

    expect(JSON.stringify(serializeWorkbook(session.workbook))).toBe(beforeSnapshot);
    expect(session.history.undoStack).toHaveLength(undoDepthBefore);
  });
});
