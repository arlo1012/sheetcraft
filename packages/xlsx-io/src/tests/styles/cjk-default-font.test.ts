import { strFromU8, strToU8, unzipSync, zipSync } from "fflate/browser";
import {
  createWorkbook,
  getActiveSheet,
  getCellStyle,
  setCellContent,
  setCellStyle,
} from "@sheetcraft/core/workbook";
import { DEFAULT_CELL_FONT_SIZE, DEFAULT_CELL_TEXT_COLOR } from "@sheetcraft/core/style";
import { describe, expect, test } from "vitest";
import { decodeXlsx, encodeXlsx } from "../../index.js";
import { finalizeXlsxExport } from "../../export-finalizer.js";
import {
  createNativeNormalFont,
  getNormalFontDefaultRowHeightPixels,
  getNormalFontDefaultRowHeightPoints,
  getNormalFontMaximumDigitWidth,
  isSupportedNormalFontName,
  isValidNormalFontPreset,
} from "../../native/default-font.js";
import { CompatibilityReportBuilder } from "../../report.js";
import { readStyle, writeStyle } from "../../style-mapper.js";

describe("XLSX CJK default font presets and export finalizer validation", () => {
  test("creates Calibri 11 default Normal font identically and supports CJK presets", () => {
    expect(createNativeNormalFont()).toEqual({
      size: 11,
      color: { argb: "FF20242C" },
      name: "Calibri",
      family: 2,
    });
    expect(createNativeNormalFont("宋体")).toEqual({
      size: 11,
      color: { argb: "FF20242C" },
      name: "宋体",
      family: 1,
    });
    expect(createNativeNormalFont({ name: "等线", size: 10.5 })).toEqual({
      size: 10.5,
      color: { argb: "FF20242C" },
      name: "等线",
      family: 2,
    });
    expect(createNativeNormalFont({ name: "微软雅黑", size: 11, charset: 134 })).toEqual({
      size: 11,
      color: { argb: "FF20242C" },
      name: "微软雅黑",
      family: 2,
      charset: 134,
    });
    expect(() => createNativeNormalFont({ name: "UnsupportedFont", size: 11 })).toThrow(RangeError);
    expect(() => createNativeNormalFont({ name: "宋体", size: 0 })).toThrow(RangeError);
  });

  test("aligns CJK MDW and default row-height ratios with Core dimension units", () => {
    expect(getNormalFontMaximumDigitWidth("Calibri", 11)).toBe(7);
    expect(getNormalFontMaximumDigitWidth("宋体", 11)).toBe(8);
    expect(getNormalFontMaximumDigitWidth("等线", 11)).toBe(8);
    expect(getNormalFontMaximumDigitWidth("微软雅黑", 11)).toBe(8);

    const song11Px = getNormalFontDefaultRowHeightPixels("宋体", 11);
    const song11Pt = getNormalFontDefaultRowHeightPoints("宋体", 11);
    expect(song11Px).toBe(18);
    expect(song11Pt).toBe(13.5);
    expect((song11Px * 3) / 4).toBe(song11Pt);

    const song105Px = getNormalFontDefaultRowHeightPixels("宋体", 10.5);
    expect(song105Px).toBe(18);
    expect(getNormalFontDefaultRowHeightPixels("宋体", 12)).toBe(20);
    expect(getNormalFontDefaultRowHeightPoints("宋体", 12)).toBe(15);

    expect(isSupportedNormalFontName("SimSun")).toBe(true);
    expect(isSupportedNormalFontName("DengXian")).toBe(true);
    expect(isSupportedNormalFontName("Comic Sans MS")).toBe(false);
    expect(isValidNormalFontPreset("宋体", 10.5)).toBe(true);
    expect(isValidNormalFontPreset("宋体", -1)).toBe(false);
  });

  test("allows valid CJK Normal font presets in finalizeXlsxExport while rejecting malformed entries", async () => {
    const workbook = createWorkbook({ id: "cjk-normal-finalizer", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "中文" });
    const baseline = await encodeXlsx(workbook);

    for (const preset of [
      { name: "宋体", size: 11 },
      { name: "SimSun", size: 11 },
      { name: "等线", size: 11 },
      { name: "DengXian", size: 10.5 },
      { name: "微软雅黑", size: 12 },
    ]) {
      const archive = unzipSync(baseline.bytes);
      archive["xl/styles.xml"] = strToU8(
        strFromU8(archive["xl/styles.xml"]!).replace(
          /<font>.*?<\/font>/s,
          `<font><sz val="${preset.size}"/><color rgb="FF20242C"/><name val="${preset.name}"/><family val="1"/><scheme val="minor"/></font>`,
        ),
      );
      const finalized = finalizeXlsxExport(zipSync(archive), []);
      const styles = strFromU8(unzipSync(finalized)["xl/styles.xml"]!);
      expect(styles).toContain(`<name val="${preset.name}"/>`);
      expect(styles).toContain(`<sz val="${preset.size}"/>`);
      expect(styles).not.toContain("<scheme");
    }

    for (const invalidFont of [
      "<font/>",
      '<font><name val="Arial"/><sz val="11"/></font>',
      '<font><name val="宋体"/></font>',
      '<font><sz val="11"/></font>',
      '<font><name val="宋体"/><sz val="0"/></font>',
      '<font><name val="Calibri"/><sz val="abc"/></font>',
    ]) {
      const archive = unzipSync(baseline.bytes);
      archive["xl/styles.xml"] = strToU8(
        strFromU8(archive["xl/styles.xml"]!).replace(/<font>.*?<\/font>/s, invalidFont),
      );
      expect(() => finalizeXlsxExport(zipSync(archive), [])).toThrow(
        "Unexpected generated XLSX Normal font.",
      );
    }

    const emptyFonts = unzipSync(baseline.bytes);
    emptyFonts["xl/styles.xml"] = strToU8(
      strFromU8(emptyFonts["xl/styles.xml"]!).replace(
        /<fonts\b[^>]*>.*?<\/fonts>/s,
        '<fonts count="0"/>',
      ),
    );
    expect(() => finalizeXlsxExport(zipSync(emptyFonts), [])).toThrow(
      "Missing generated XLSX Normal font.",
    );
  });

  test("preserves CJK font names and fractional sizes in style-mapper without distorting default ratios", async () => {
    const report = new CompatibilityReportBuilder();
    const songNormal = createNativeNormalFont("宋体");
    const cell: { style: Record<string, unknown>; numFmt?: string } = { style: {} };
    writeStyle(cell, { fontSize: 10.5 }, "Sheet1!A1", report, songNormal);
    expect(cell.style).toEqual({
      font: {
        size: 10.5,
        color: { argb: `FF${DEFAULT_CELL_TEXT_COLOR.slice(1).toUpperCase()}` },
        name: "宋体",
        family: 1,
      },
    });

    const plainCell: { style: Record<string, unknown>; numFmt?: string } = { style: {} };
    writeStyle(plainCell, undefined, "Sheet1!B1", report, songNormal);
    expect(plainCell.style).toEqual({
      font: {
        size: DEFAULT_CELL_FONT_SIZE,
        color: { argb: `FF${DEFAULT_CELL_TEXT_COLOR.slice(1).toUpperCase()}` },
        name: "宋体",
        family: 1,
      },
    });
    expect(readStyle(cell.style, undefined, "Sheet1!A1", report)).toEqual({
      fontFamily: "宋体",
      fontSize: 10.5,
      textColor: DEFAULT_CELL_TEXT_COLOR,
    });

    const workbook = createWorkbook({ id: "cjk-roundtrip", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "你好" });
    setCellStyle(sheet, { row: 0, column: 0 }, { fontFamily: "等线", fontSize: 10.5 });
    const encoded = await encodeXlsx(workbook);
    const decoded = await decodeXlsx(encoded.bytes);
    expect(getCellStyle(getActiveSheet(decoded.workbook), { row: 0, column: 0 })).toEqual({
      fontFamily: "等线",
      fontSize: 10.5,
    });
  });
});
