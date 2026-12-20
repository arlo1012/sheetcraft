import { describe, expect, test } from "vitest";
import { createTestSheet } from "../helpers.js";
import {
  getCellRangeValues,
  parseTsvToCellTexts,
  parseTsvToCellValues,
  serializeCellValuesToTsv,
} from "../../clipboard.js";
import { setCellValue } from "../../workbook.js";

describe("workbook TSV clipboard", () => {
  test("serializes a rectangular range with empty cells", () => {
    const sheet = createTestSheet();
    setCellValue(sheet, { row: 1, column: 1 }, "Name");
    setCellValue(sheet, { row: 1, column: 2 }, 42);
    setCellValue(sheet, { row: 2, column: 2 }, true);

    const values = getCellRangeValues(sheet, {
      start: { row: 1, column: 1 },
      end: { row: 2, column: 2 },
    });

    expect(values).toEqual([
      ["Name", 42],
      [null, true],
    ]);
    expect(serializeCellValuesToTsv(values)).toBe("Name\t42\r\n\tTRUE");
  });

  test("quotes tabs, line breaks, and quotes", () => {
    const values = [["A\tB", 'He said "yes"', "Line 1\nLine 2"]];
    const text = serializeCellValuesToTsv(values);

    expect(text).toBe('"A\tB"\t"He said ""yes"""\t"Line 1\nLine 2"');
    expect(parseTsvToCellValues(text)).toEqual(values);
  });

  test("accepts CRLF, LF, trailing empty columns, and uneven rows", () => {
    expect(parseTsvToCellValues("1\t\r\nTRUE\nText\t2\textra\n")).toEqual([
      [1, null, null],
      [true, null, null],
      ["Text", 2, "extra"],
    ]);
  });

  test("parses blank clipboard text as one empty cell", () => {
    expect(parseTsvToCellValues("")).toEqual([[null]]);
  });

  test("keeps raw TSV text for text-formatted paste targets", () => {
    expect(parseTsvToCellTexts('0012\t"Line 1\nLine 2"\r\n"He said ""yes"""\t')).toEqual([
      ["0012", "Line 1\nLine 2"],
      ['He said "yes"', ""],
    ]);
  });

  test("preserves literal quotes without swallowing other rows or quoted fields", () => {
    const text = '"北区\t部门\r\n"南\r\n区"\t"人数\t说明"\n"标"号\t0012\r"未完成\t备注';
    expect(parseTsvToCellTexts(text)).toEqual([
      ['"北区', "部门"],
      ["南\r\n区", "人数\t说明"],
      ['"标"号', "0012"],
      ['"未完成', "备注"],
    ]);
  });

  test("keeps an ordinary trailing separator separate from a quoted trailing newline", () => {
    expect(parseTsvToCellTexts('"first\n"\t""\r\n')).toEqual([["first\n", ""]]);
  });

  test("limits the padded rectangle and accepts the exact cell limit", () => {
    const text = "a\tb\tc\r\nd\n";
    expect(parseTsvToCellTexts(text, 5)).toBeNull();
    expect(parseTsvToCellTexts(text, 6)).toEqual([
      ["a", "b", "c"],
      ["d", "", ""],
    ]);
    const sparseText = "a\n".repeat(2_000) + "\t".repeat(10_000);
    expect(parseTsvToCellTexts(sparseText, 100_000)).toBeNull();
  });
});
