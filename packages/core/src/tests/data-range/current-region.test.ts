import { describe, expect, test, vi } from "vitest";
import { resolveContiguousDataRange, resolveDataRange } from "../../data-range.js";
import { setCellContent, setCellStyle, setCellValue } from "../../workbook.js";
import { createTestSheet } from "../helpers.js";

const at = (row: number, column: number) => ({ row, column });

describe("current data region", () => {
  test("returns an empty or style-only anchor without scanning the sheet", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, at(1, 1), 5);
    setCellStyle(sheet, at(1, 2), { bold: true });
    const scan = vi.spyOn(sheet.cells, Symbol.iterator);
    for (const anchor of [at(1, 0), at(1, 2)]) {
      expect(resolveContiguousDataRange(sheet, anchor)).toEqual({ start: anchor, end: anchor });
    }
    expect(scan).not.toHaveBeenCalled();
  });

  test("revisits boundaries after expansion without crossing gaps between distant cells", () => {
    const sheet = createTestSheet();
    const anchor = at(4, 4);
    setCellValue(sheet, anchor, false);
    setCellValue(sheet, at(4, 5), 0);
    setCellContent(sheet, at(3, 5), { kind: "formula", formula: { source: '=""' } });
    for (const cell of [at(3, 3), at(5, 3), at(5, 6), at(2, 6), at(2, 2)]) {
      setCellValue(sheet, cell, 1);
    }
    for (const cell of [at(1, 1), at(1, 7), at(6, 1), at(6, 7)]) {
      setCellValue(sheet, cell, 2);
    }
    setCellStyle(sheet, at(1, 4), { bold: true });
    expect(resolveDataRange(sheet, { start: anchor, end: anchor })).toEqual({
      start: at(2, 2),
      end: at(5, 6),
    });
    expect(resolveDataRange(sheet, { start: at(5, 5), end: anchor })).toEqual({
      start: anchor,
      end: at(5, 5),
    });
  });

  test("expands both directions in a long column and stops at the first gap", () => {
    const sheet = createTestSheet();
    const length = 25_000;
    for (let row = length - 1; row >= 0; row--) setCellValue(sheet, at(row, 0), row);
    setCellValue(sheet, at(length + 1, 0), 1);
    expect(resolveContiguousDataRange(sheet, at(length / 2, 0))).toEqual({
      start: at(0, 0),
      end: at(length - 1, 0),
    });
  });

  test("resolves deferred edges in either insertion order and excludes diagonal islands", () => {
    const start = at(0, 0);
    const end = at(3, 2);
    const path = [start, at(1, 0), at(1, 1), at(2, 1), at(2, 2), end, at(4, 3)];
    for (const cells of [path, [...path].reverse()]) {
      const sheet = createTestSheet();
      for (const address of cells) setCellValue(sheet, address, 1);
      expect(resolveContiguousDataRange(sheet, start)).toEqual({ start, end });
    }
  });
});
