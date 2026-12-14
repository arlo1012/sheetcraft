import {
  COLUMN_MAX_DIGIT_WIDTH,
  COLUMN_PADDING_PIXELS,
  getMaximumDigitWidthForFont,
} from "@sheetcraft/core/dimension-units";

const CELL_PADDING_PIXELS = COLUMN_PADDING_PIXELS;
const WIDTH_SCALE = 256;

export type ExcelColumnWidthFont = {
  fontFamily?: string;
  fontSizePt?: number;
};

function resolveMaximumDigitWidth(mdw: number | ExcelColumnWidthFont): number {
  const resolved =
    typeof mdw === "number" ? mdw : getMaximumDigitWidthForFont(mdw.fontFamily, mdw.fontSizePt);
  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new RangeError("Maximum digit width must be a positive, finite number.");
  }
  return resolved;
}

/**
 * Resolves Excel's maximum digit width (MDW) in CSS pixels for a Normal style font.
 */
export function getExcelColumnMaximumDigitWidth(fontFamily?: string, fontSizePt?: number): number {
  return getMaximumDigitWidthForFont(fontFamily, fontSizePt);
}

/**
 * Converts a Core column width in pixels to the XLSX width stored by Excel.
 *
 * Defaults to the Calibri 11 at 96 DPI baseline (MDW 7), while supporting CJK
 * Normal font MDWs (e.g., 宋体 / 等线 11pt via MDW 8 or `getMaximumDigitWidthForFont`).
 * Formula source:
 * https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.column
 */
export function pixelsToExcelColumnWidth(
  pixels: number,
  mdw: number | ExcelColumnWidthFont = COLUMN_MAX_DIGIT_WIDTH,
): number {
  const maxDigitWidth = resolveMaximumDigitWidth(mdw);
  const characters = Math.trunc(((pixels - CELL_PADDING_PIXELS) / maxDigitWidth) * 100 + 0.5) / 100;
  return (
    Math.trunc(((characters * maxDigitWidth + CELL_PADDING_PIXELS) / maxDigitWidth) * WIDTH_SCALE) /
    WIDTH_SCALE
  );
}

/**
 * Converts an XLSX column width to Core pixels using Excel's MDW rounding.
 *
 * Defaults to the MDW 7 baseline and accepts explicit or font-derived MDW values
 * for East Asian Normal fonts. Formula source:
 * https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.column
 */
export function excelColumnWidthToPixels(
  width: number,
  mdw: number | ExcelColumnWidthFont = COLUMN_MAX_DIGIT_WIDTH,
): number {
  const maxDigitWidth = resolveMaximumDigitWidth(mdw);
  return Math.trunc(
    ((WIDTH_SCALE * width + Math.trunc(128 / maxDigitWidth)) / WIDTH_SCALE) * maxDigitWidth,
  );
}
