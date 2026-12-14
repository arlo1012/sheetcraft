import {
  CELL_FILL_PATTERNS,
  DEFAULT_CELL_FONT_SIZE,
  MAX_CELL_FONT_SIZE,
  MIN_CELL_FONT_SIZE,
  type CellFillGradient,
  type CellStyle,
} from "@sheetcraft/core/style";
import { readExcelBorder, writeExcelBorder } from "./border.js";
import { addWarning } from "./codec-shared.js";
import { createNativeNormalFont } from "./native/default-font.js";
import type { NativeStyle } from "./native/model.js";
import { fromExcelNumberFormat, toExcelNumberFormat } from "./number-format.js";
import type { CompatibilityReportBuilder } from "./report.js";

const EXCEL_FILL_PATTERNS = new Set<string>(CELL_FILL_PATTERNS);
const NATIVE_NORMAL_FONT: NativeStyle = Object.freeze(createNativeNormalFont());
const DEFAULT_CELL_NATIVE_FONT: NativeStyle = Object.freeze({
  ...NATIVE_NORMAL_FONT,
  name: "Calibri",
  size: DEFAULT_CELL_FONT_SIZE,
});
const DEFAULT_CELL_NATIVE_STYLE: NativeStyle = Object.freeze({
  font: DEFAULT_CELL_NATIVE_FONT,
});

function hasOwnKeys(record: object): boolean {
  for (const key in record) {
    if (Object.hasOwn(record, key)) return true;
  }
  return false;
}

function hasExplicitFontProperty(style: CellStyle): boolean {
  return (
    style.fontFamily !== undefined ||
    style.fontSize !== undefined ||
    style.bold === true ||
    style.italic === true ||
    style.underline !== undefined ||
    style.strikethrough === true ||
    style.fontScript !== undefined ||
    style.textColor !== undefined ||
    style.textColorTheme !== undefined
  );
}

export function readStyle(
  style: Record<string, unknown> | undefined,
  rawNumberFormat: unknown,
  issueLocation: string,
  report: CompatibilityReportBuilder,
  rawTextDirection?: "context" | "ltr" | "rtl",
): CellStyle | undefined {
  if (!style) return undefined;
  if (!hasOwnKeys(style) && rawNumberFormat === undefined && rawTextDirection === undefined) {
    return undefined;
  }
  const font = style.font as Record<string, unknown> | undefined;
  const alignment = style.alignment as Record<string, unknown> | undefined;
  const fill = style.fill as Record<string, unknown> | undefined;
  const border = style.border as Record<string, unknown> | undefined;
  const color = (value: unknown): string | undefined => {
    const argb = (value as Record<string, unknown> | undefined)?.argb;
    return typeof argb === "string" && /^ff[0-9a-f]{6}$/i.test(argb)
      ? `#${argb.slice(2).toLowerCase()}`
      : undefined;
  };
  const patternFill = fill?.type === "pattern" ? fill : undefined;
  const fillPattern =
    typeof patternFill?.pattern === "string" && EXCEL_FILL_PATTERNS.has(patternFill.pattern)
      ? (patternFill.pattern as NonNullable<CellStyle["fillPattern"]>)
      : undefined;
  const gradientStops = (value: unknown): CellFillGradient["stops"] | undefined => {
    if (!Array.isArray(value) || value.length < 2) return undefined;
    const stops = value.map((stop) => {
      const source = stop as Record<string, unknown>;
      const stopColor = color(source.color);
      return typeof source.position === "number" &&
        Number.isFinite(source.position) &&
        source.position >= 0 &&
        source.position <= 1 &&
        stopColor
        ? { position: source.position, color: stopColor }
        : undefined;
    });
    if (stops.some((stop) => !stop)) return undefined;
    const sorted = stops as CellFillGradient["stops"];
    sorted.sort((left, right) => left.position - right.position);
    return sorted[0]?.position === 0 &&
      sorted.at(-1)?.position === 1 &&
      sorted.every((stop, index) => index === 0 || sorted[index - 1]!.position < stop.position)
      ? sorted
      : undefined;
  };
  const fillGradient = (): CellFillGradient | undefined => {
    if (fill?.type !== "gradient") return undefined;
    const stops = gradientStops(fill.stops);
    if (!stops) return undefined;
    if (
      fill.gradient === "angle" &&
      typeof fill.degree === "number" &&
      Number.isFinite(fill.degree)
    )
      return { type: "linear", angle: fill.degree, stops };
    if (fill.gradient !== "path") return undefined;
    const center = fill.center as Record<string, unknown> | undefined;
    const coordinate = (key: "left" | "right" | "top" | "bottom", fallback: number) => {
      const value = center?.[key];
      return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
        ? value
        : fallback;
    };
    const left = coordinate("left", 0);
    const top = coordinate("top", 0);
    const right = coordinate("right", left);
    const bottom = coordinate("bottom", top);
    return { type: "path", left, right, top, bottom, stops };
  };
  const result: CellStyle = {};
  const fontName =
    typeof font?.name === "string" && font.name.length >= 1 && font.name.length <= 80
      ? font.name
      : undefined;
  const fontSize =
    typeof font?.size === "number" &&
    Number.isFinite(font.size) &&
    font.size >= MIN_CELL_FONT_SIZE &&
    font.size <= MAX_CELL_FONT_SIZE
      ? font.size
      : undefined;
  if (fontName) result.fontFamily = fontName;
  if (fontSize) result.fontSize = fontSize;
  if (font?.bold === true) result.bold = true;
  if (font?.italic === true) result.italic = true;
  if (font?.underline === true || font?.underline === "single") result.underline = true;
  else if (
    font?.underline === "double" ||
    font?.underline === "singleAccounting" ||
    font?.underline === "doubleAccounting"
  )
    result.underline = font.underline;
  if (font?.strike === true) result.strikethrough = true;
  if (font?.vertAlign === "superscript" || font?.vertAlign === "subscript")
    result.fontScript = font.vertAlign;
  const textColor = color(font?.color);
  if (textColor) result.textColor = textColor;
  if (fill?.type === "pattern" && fill.pattern === "solid") {
    const fillColor = color(fill.fgColor);
    if (fillColor) result.fillColor = fillColor;
  } else if (fillPattern) {
    result.fillPattern = fillPattern;
    const fillColor = color(patternFill?.bgColor);
    const patternColor = color(patternFill?.fgColor);
    if (fillColor) result.fillColor = fillColor;
    if (patternColor) result.fillPatternColor = patternColor;
  } else {
    const gradient = fillGradient();
    if (gradient) result.fillGradient = gradient;
  }
  if (
    alignment?.horizontal === "left" ||
    alignment?.horizontal === "center" ||
    alignment?.horizontal === "right" ||
    alignment?.horizontal === "fill" ||
    alignment?.horizontal === "justify" ||
    alignment?.horizontal === "centerContinuous" ||
    alignment?.horizontal === "distributed"
  )
    result.horizontalAlign = alignment.horizontal;
  if (
    alignment?.vertical === "top" ||
    alignment?.vertical === "middle" ||
    alignment?.vertical === "bottom" ||
    alignment?.vertical === "justify" ||
    alignment?.vertical === "distributed"
  )
    result.verticalAlign = alignment.vertical;
  if ((style.protection as { locked?: boolean } | undefined)?.locked === false)
    result.unlocked = true;
  if (alignment?.wrapText === true) result.wrapText = true;
  if (
    typeof alignment?.indent === "number" &&
    Number.isInteger(alignment.indent) &&
    alignment.indent > 0
  )
    result.indent = alignment.indent;
  if (alignment?.shrinkToFit === true) result.shrinkToFit = true;
  if (
    alignment?.textRotation === "vertical" ||
    (typeof alignment?.textRotation === "number" &&
      Number.isInteger(alignment.textRotation) &&
      alignment.textRotation !== 0)
  )
    result.textRotation = alignment.textRotation;
  const textDirection =
    rawTextDirection ??
    (alignment?.readingOrder === "ltr" || alignment?.readingOrder === "rtl"
      ? alignment.readingOrder
      : undefined);
  if (textDirection === "ltr" || textDirection === "rtl") result.textDirection = textDirection;
  const numberFormat = fromExcelNumberFormat(rawNumberFormat ?? style.numFmt);
  if (numberFormat) result.numberFormat = numberFormat;
  const borderEntries: Array<
    [keyof Pick<CellStyle, "borderTop" | "borderRight" | "borderBottom" | "borderLeft">, string]
  > = [
    ["borderTop", "top"],
    ["borderRight", "right"],
    ["borderBottom", "bottom"],
    ["borderLeft", "left"],
  ];
  let hasUnsupportedBorder = false;
  if (
    Object.entries(border ?? {}).some(
      ([key, value]) =>
        !["top", "right", "bottom", "left", "diagonal"].includes(key) &&
        (typeof value !== "object" || value === null || Object.keys(value).length > 0),
    )
  )
    hasUnsupportedBorder = true;
  for (const [styleKey, excelKey] of borderEntries) {
    const source = border?.[excelKey];
    if (source === undefined) continue;
    const mapped = readExcelBorder(source);
    if (mapped) result[styleKey] = mapped;
    else if (Object.keys((source as Record<string, unknown>) ?? {}).length)
      hasUnsupportedBorder = true;
  }
  const diagonal = readExcelBorder(border?.diagonal);
  const diagonalUp = (border?.diagonal as Record<string, unknown> | undefined)?.up === true;
  const diagonalDown = (border?.diagonal as Record<string, unknown> | undefined)?.down === true;
  if (diagonal && diagonalUp) result.borderDiagonalUp = diagonal;
  if (diagonal && diagonalDown) result.borderDiagonalDown = diagonal;
  if ((diagonalUp || diagonalDown) && !diagonal) hasUnsupportedBorder = true;
  const hasSupportedNoopFill = fill?.type === "pattern" && fill.pattern === "none";
  const hasUnmappablePatternColor =
    fillPattern !== undefined &&
    [patternFill?.fgColor, patternFill?.bgColor].some(
      (patternColor) => patternColor !== undefined && color(patternColor) === undefined,
    );
  const hasSupportedFill =
    hasSupportedNoopFill ||
    (fill?.type === "pattern" && fill.pattern === "solid" && color(fill.fgColor) !== undefined) ||
    fillPattern !== undefined ||
    fillGradient() !== undefined;
  const hasUnsupportedFill = fill !== undefined && (!hasSupportedFill || hasUnmappablePatternColor);
  const hasUnsupportedFont =
    (font !== undefined &&
      ["outline", "shadow", "condense", "extend"].some((key) => font[key] !== undefined)) ||
    (typeof font?.name === "string" && fontName === undefined) ||
    (typeof font?.size === "number" && fontSize === undefined);
  const hasUnsupportedAlignment =
    alignment !== undefined && ["justifyLastLine"].some((key) => alignment[key] !== undefined);
  const hasUnsupportedStyle =
    hasUnsupportedBorder || hasUnsupportedFill || hasUnsupportedFont || hasUnsupportedAlignment;
  if (hasUnsupportedStyle) addWarning(report, "style-omitted", issueLocation);
  if (typeof (rawNumberFormat ?? style.numFmt) === "string" && numberFormat === undefined)
    addWarning(report, "number-format-omitted", issueLocation);
  if (
    Object.keys(style).length &&
    Object.keys(result).length === 0 &&
    !hasUnsupportedStyle &&
    !hasSupportedNoopFill &&
    border === undefined
  )
    addWarning(report, "style-omitted", issueLocation);
  return Object.keys(result).length ? result : undefined;
}

export function writeStyle(
  cell: { style: Record<string, unknown>; numFmt?: string },
  style: CellStyle | undefined,
  issueLocation: string,
  report: CompatibilityReportBuilder,
  normalFont: NativeStyle = NATIVE_NORMAL_FONT,
): void {
  const defaultFontName =
    typeof normalFont.name === "string" && normalFont.name.length > 0
      ? normalFont.name
      : (NATIVE_NORMAL_FONT.name as string);
  const isDefaultNormalFont = normalFont === NATIVE_NORMAL_FONT;
  if (!style || !hasOwnKeys(style)) {
    cell.style = isDefaultNormalFont
      ? DEFAULT_CELL_NATIVE_STYLE
      : { font: { ...normalFont, name: defaultFontName, size: DEFAULT_CELL_FONT_SIZE } };
    return;
  }
  const next: Record<string, unknown> = {};
  if (hasExplicitFontProperty(style)) {
    // Preserve the font-size control's number across applications. Excel stores
    // points, but the product contract is numeric parity, not CSS-pixel conversion.
    // Complete an implicit-color font from its own Normal base. Real Excel/WPS
    // size-only fonts retain the base's color/family metadata; omitting them can
    // turn the default into a table-color override. Keep explicit RGB/theme
    // colors in their existing sparse representation, distinct from that base.
    const font: Record<string, unknown> = {
      ...(!style.textColor && !style.textColorTheme ? normalFont : {}),
      name: style.fontFamily ?? defaultFontName,
      size: style.fontSize ?? DEFAULT_CELL_FONT_SIZE,
    };
    if (style.bold) font.bold = true;
    if (style.italic) font.italic = true;
    if (style.underline) font.underline = style.underline;
    if (style.strikethrough) font.strike = true;
    if (style.fontScript) font.vertAlign = style.fontScript;
    if (style.textColor) font.color = { argb: `FF${style.textColor.slice(1).toUpperCase()}` };
    next.font = font;
  } else {
    next.font = isDefaultNormalFont
      ? DEFAULT_CELL_NATIVE_FONT
      : { ...normalFont, name: defaultFontName, size: DEFAULT_CELL_FONT_SIZE };
  }
  if (style.fillGradient) {
    next.fill =
      style.fillGradient.type === "linear"
        ? {
            type: "gradient",
            gradient: "angle",
            degree: style.fillGradient.angle,
            stops: style.fillGradient.stops.map((stop) => ({
              position: stop.position,
              color: { argb: `FF${stop.color.slice(1).toUpperCase()}` },
            })),
          }
        : {
            type: "gradient",
            gradient: "path",
            center: {
              left: style.fillGradient.left,
              right: style.fillGradient.right,
              top: style.fillGradient.top,
              bottom: style.fillGradient.bottom,
            },
            stops: style.fillGradient.stops.map((stop) => ({
              position: stop.position,
              color: { argb: `FF${stop.color.slice(1).toUpperCase()}` },
            })),
          };
  } else if (style.fillPattern) {
    next.fill = {
      type: "pattern",
      pattern: style.fillPattern,
      ...(style.fillPatternColor
        ? {
            fgColor: {
              argb: `FF${style.fillPatternColor.slice(1).toUpperCase()}`,
            },
          }
        : {}),
      ...(style.fillColor
        ? { bgColor: { argb: `FF${style.fillColor.slice(1).toUpperCase()}` } }
        : {}),
    };
  } else if (style.fillColor)
    next.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: `FF${style.fillColor.slice(1).toUpperCase()}` },
    };
  if (
    (style.horizontalAlign && style.horizontalAlign !== "general") ||
    style.verticalAlign ||
    style.wrapText ||
    style.indent ||
    style.shrinkToFit ||
    style.textRotation ||
    style.textDirection === "ltr" ||
    style.textDirection === "rtl"
  ) {
    const alignment: Record<string, unknown> = {};
    if (style.horizontalAlign && style.horizontalAlign !== "general")
      alignment.horizontal = style.horizontalAlign;
    if (style.verticalAlign) alignment.vertical = style.verticalAlign;
    if (style.wrapText) alignment.wrapText = true;
    if (style.indent) alignment.indent = style.indent;
    if (style.shrinkToFit) alignment.shrinkToFit = true;
    if (style.textRotation) alignment.textRotation = style.textRotation;
    if (style.textDirection === "ltr" || style.textDirection === "rtl")
      alignment.readingOrder = style.textDirection;
    next.alignment = alignment;
  }
  const diagonalConflict =
    style.borderDiagonalUp &&
    style.borderDiagonalDown &&
    (style.borderDiagonalUp.style !== style.borderDiagonalDown.style ||
      style.borderDiagonalUp.color !== style.borderDiagonalDown.color);
  if (
    style.borderTop ||
    style.borderRight ||
    style.borderBottom ||
    style.borderLeft ||
    (!diagonalConflict && (style.borderDiagonalUp || style.borderDiagonalDown))
  ) {
    const border: Record<string, unknown> = {};
    if (style.borderTop) border.top = writeExcelBorder(style.borderTop);
    if (style.borderRight) border.right = writeExcelBorder(style.borderRight);
    if (style.borderBottom) border.bottom = writeExcelBorder(style.borderBottom);
    if (style.borderLeft) border.left = writeExcelBorder(style.borderLeft);
    if (!diagonalConflict && (style.borderDiagonalUp || style.borderDiagonalDown)) {
      border.diagonal = {
        ...writeExcelBorder(style.borderDiagonalUp ?? style.borderDiagonalDown!),
        up: style.borderDiagonalUp !== undefined,
        down: style.borderDiagonalDown !== undefined,
      };
    }
    next.border = border;
  }
  if (style.unlocked) next.protection = { locked: false };
  cell.style = next;
  if (style.numberFormat) cell.numFmt = toExcelNumberFormat(style.numberFormat);
  // XLSX number-format codes cannot distinguish WPS's compact Chinese upper
  // preset from ordinary DBNum2. Export its portable DBNum2 code and record
  // that the compact presentation was intentionally downgraded.
  if (style.numberFormat?.kind === "special" && style.numberFormat.chineseUpperStyle === "compact")
    addWarning(report, "number-format-degraded", issueLocation);
  if (diagonalConflict) addWarning(report, "style-omitted", issueLocation);
}
