import {
  getDefaultRowHeightPixelsForFont,
  getMaximumDigitWidthForFont,
} from "@sheetcraft/core/dimension-units";
import { DEFAULT_CELL_TEXT_COLOR } from "@sheetcraft/core/style";
import type { NativeStyle } from "./model.js";

export const DEFAULT_NORMAL_FONT_NAME = "Calibri";
export const DEFAULT_NORMAL_FONT_SIZE_PT = 11;
const MIN_NORMAL_FONT_SIZE_PT = 1;
const MAX_NORMAL_FONT_SIZE_PT = 4096;

const CJK_NORMAL_FONT_FAMILIES: ReadonlyMap<string, { family: number }> = new Map([
  ["宋体", { family: 1 }],
  ["simsun", { family: 1 }],
  ["新宋体", { family: 1 }],
  ["nsimsun", { family: 1 }],
  ["等线", { family: 2 }],
  ["dengxian", { family: 2 }],
  ["等线 light", { family: 2 }],
  ["dengxian light", { family: 2 }],
  ["微软雅黑", { family: 2 }],
  ["microsoft yahei", { family: 2 }],
  ["microsoft yahei ui", { family: 2 }],
  ["黑体", { family: 2 }],
  ["simhei", { family: 2 }],
]);

const SUPPORTED_NORMAL_FONT_FAMILIES: ReadonlyMap<string, { family: number }> = new Map([
  ["calibri", { family: 2 }],
  ...CJK_NORMAL_FONT_FAMILIES,
]);

export type NativeNormalFontPreset = {
  name?: string;
  size?: number;
  family?: number;
  charset?: number;
  color?: NativeStyle["color"];
};

export function isSupportedNormalFontName(name: string): boolean {
  if (typeof name !== "string") return false;
  return SUPPORTED_NORMAL_FONT_FAMILIES.has(name.trim().toLowerCase());
}

export function isValidNormalFontPreset(name: string, sizePt: number): boolean {
  return (
    isSupportedNormalFontName(name) &&
    typeof sizePt === "number" &&
    Number.isFinite(sizePt) &&
    sizePt >= MIN_NORMAL_FONT_SIZE_PT &&
    sizePt <= MAX_NORMAL_FONT_SIZE_PT
  );
}

export function getNormalFontDefaultRowHeightPixels(
  fontFamily = DEFAULT_NORMAL_FONT_NAME,
  fontSizePt = DEFAULT_NORMAL_FONT_SIZE_PT,
): number {
  return getDefaultRowHeightPixelsForFont(fontFamily, fontSizePt);
}

export function getNormalFontDefaultRowHeightPoints(
  fontFamily = DEFAULT_NORMAL_FONT_NAME,
  fontSizePt = DEFAULT_NORMAL_FONT_SIZE_PT,
): number {
  return (getDefaultRowHeightPixelsForFont(fontFamily, fontSizePt) * 3) / 4;
}

export function getNormalFontMaximumDigitWidth(
  fontFamily = DEFAULT_NORMAL_FONT_NAME,
  fontSizePt = DEFAULT_NORMAL_FONT_SIZE_PT,
): number {
  return getMaximumDigitWidthForFont(fontFamily, fontSizePt);
}

/** Core's fixed default color; Calibri 11 still defines the MDW 7 width baseline. */
export function createNativeNormalFont(preset?: NativeNormalFontPreset | string): NativeStyle {
  if (preset === undefined) {
    return {
      size: DEFAULT_NORMAL_FONT_SIZE_PT,
      color: { argb: `FF${DEFAULT_CELL_TEXT_COLOR.slice(1).toUpperCase()}` },
      name: DEFAULT_NORMAL_FONT_NAME,
      family: 2,
    };
  }
  const options = typeof preset === "string" ? { name: preset } : preset;
  const name = (options.name ?? DEFAULT_NORMAL_FONT_NAME).trim();
  const size = options.size ?? DEFAULT_NORMAL_FONT_SIZE_PT;
  if (!isValidNormalFontPreset(name, size)) {
    throw new RangeError(`Unsupported XLSX Normal font preset: ${name} ${size}.`);
  }
  const defaults = SUPPORTED_NORMAL_FONT_FAMILIES.get(name.toLowerCase())!;
  return {
    size,
    color: options.color ?? { argb: `FF${DEFAULT_CELL_TEXT_COLOR.slice(1).toUpperCase()}` },
    name,
    family: options.family ?? defaults.family,
    ...(options.charset !== undefined ? { charset: options.charset } : {}),
  };
}
