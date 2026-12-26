import type { CSSProperties } from "vue";
import { DEFAULT_CELL_VERTICAL_ALIGNMENT, type CellStyle } from "@sheetcraft/core/style";
import type { FormulaValue } from "@sheetcraft/core/formula";
import {
  resolveCellHorizontalAlignment,
  resolveCellTextDirection,
  getCellIndentPixels,
  getCellTextRenderFont,
} from "../../shared/cell-text/text-presentation";
import { browserCellTextMeasurer } from "../../shared/cell-text/text-metrics";
import {
  getCellTextRenderFontSize,
  getCellTextTypographyStyle,
} from "../../shared/cell-text/font-presentation";
import { WRAPPED_CELL_LINE_HEIGHT } from "@sheetcraft/sheet-engine/row-height";
import { getCellFillStyle } from "../../shared/cell-fill/fill-presentation";

const VERTICAL_ALIGNMENT = {
  top: "flex-start",
  middle: "center",
  bottom: "flex-end",
  justify: "flex-start",
  distributed: "center",
} as const;

export function getCellEditorStyle(
  style: Readonly<CellStyle> | undefined,
  value?: FormulaValue,
  text = "",
): CSSProperties {
  const direction = resolveCellTextDirection(text, style?.textDirection);
  const alignment = resolveCellHorizontalAlignment(style?.horizontalAlign, value, direction);
  const indent = getCellIndentPixels(style, browserCellTextMeasurer);
  const font = getCellTextRenderFont(style);
  return {
    fontFamily: font.family,
    fontSize: `${font.size}px`,
    fontWeight: font.weight,
    lineHeight: String(WRAPPED_CELL_LINE_HEIGHT),
    ...getCellTextTypographyStyle(style),
    ...(style?.fontSize || style?.fontScript
      ? { minHeight: `${getCellTextRenderFontSize(style) + 2}px` }
      : {}),
    textAlign:
      alignment === "fill" || alignment === "justify" || alignment === "distributed"
        ? direction === "rtl"
          ? "right"
          : "left"
        : alignment,
    direction,
    ...(indent
      ? {
          paddingLeft: `${(alignment === "left" || alignment === "distributed" ? indent : 0) + 5}px`,
          paddingRight: `max(0px, ${(alignment === "right" || alignment === "distributed" ? indent : 0) + 6}px - var(--editor-edge))`,
        }
      : {}),
  };
}

export function getCellEditorFrameStyle(style: Readonly<CellStyle> | undefined): CSSProperties {
  return {
    ...getCellFillStyle(style),
    alignItems: VERTICAL_ALIGNMENT[style?.verticalAlign ?? DEFAULT_CELL_VERTICAL_ALIGNMENT],
  };
}
