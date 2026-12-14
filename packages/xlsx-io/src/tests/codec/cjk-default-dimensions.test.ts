import { getMaximumDigitWidthForFont } from "@sheetcraft/core/dimension-units";
import { describe, expect, test } from "vitest";
import {
  excelColumnWidthToPixels,
  getExcelColumnMaximumDigitWidth,
  pixelsToExcelColumnWidth,
} from "../../column-width.js";

describe("XLSX CJK column-width MDW conversions", () => {
  test("preserves default MDW 7 behavior while supporting CJK MDW 8 and font options", () => {
    expect(pixelsToExcelColumnWidth(61)).toBe(8.7109375);
    expect(excelColumnWidthToPixels(8.7109375)).toBe(61);

    const song11Mdw = getExcelColumnMaximumDigitWidth("宋体", 11);
    expect(song11Mdw).toBe(8);
    expect(getMaximumDigitWidthForFont("等线", 11)).toBe(8);

    expect(pixelsToExcelColumnWidth(85, song11Mdw)).toBe(10.625);
    expect(excelColumnWidthToPixels(10.625, song11Mdw)).toBe(85);
    expect(pixelsToExcelColumnWidth(85, { fontFamily: "等线", fontSizePt: 11 })).toBe(10.625);
    expect(excelColumnWidthToPixels(10.625, { fontFamily: "SimSun", fontSizePt: 11 })).toBe(85);
  });

  test("round-trips every valid integer Core column width for CJK 11pt and 10.5pt Normal fonts", () => {
    for (const mdw of [
      getExcelColumnMaximumDigitWidth("宋体", 11),
      getExcelColumnMaximumDigitWidth("等线", 11),
      getExcelColumnMaximumDigitWidth("宋体", 10.5),
      getExcelColumnMaximumDigitWidth("微软雅黑", 12),
    ]) {
      for (let pixels = 32; pixels <= 640; pixels += 1) {
        expect(excelColumnWidthToPixels(pixelsToExcelColumnWidth(pixels, mdw), mdw)).toBe(pixels);
      }
    }
  });

  test("rejects non-positive or non-finite maximum digit widths", () => {
    expect(() => pixelsToExcelColumnWidth(96, 0)).toThrow(RangeError);
    expect(() => excelColumnWidthToPixels(10, Number.NaN)).toThrow(RangeError);
    expect(() => pixelsToExcelColumnWidth(96, -8)).toThrow(RangeError);
  });
});
