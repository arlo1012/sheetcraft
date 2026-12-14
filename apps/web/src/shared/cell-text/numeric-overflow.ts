import type { FormulaValue } from "@sheetcraft/core/formula";
import { isTextCellNumberFormat } from "@sheetcraft/core/number-format";
import type { CellStyle, HorizontalCellAlignment } from "@sheetcraft/core/style";
import type { AutoRowHeightFont, TextMeasurer } from "@sheetcraft/sheet-engine/row-height";

/** Upper bound on repeated `#` characters emitted for ultra-wide cells. */
export const MAX_NUMERIC_OVERFLOW_HASHES = 10_000;

export type NumericOverflowOptions = Readonly<{
  /** Formatted display text (after any number-format fill expansion). */
  text: string;
  /** Evaluated cell value; only finite numeric values (including date/time serials) trigger `###`. */
  value?: FormulaValue;
  /** Cell style used to check wrap, shrink-to-fit, alignment, rotation, and text format. */
  style?: Readonly<CellStyle>;
  /** Inner single-line available text width in pixels (cell width minus horizontal insets). */
  availableWidth: number;
  /** Rendered font used to measure both `text` and `"#"`. */
  font: AutoRowHeightFont;
  /** Text measurer matching `layoutCellText`. */
  measurer: TextMeasurer;
  /** Optional pre-measured width of `text` in `font` to avoid duplicate measurement. */
  measuredWidth?: number;
  /** Optional pre-resolved horizontal alignment (falls back to `style.horizontalAlign`). */
  horizontal?: HorizontalCellAlignment | "justify" | "distributed";
}>;

export type NumericOverflowResult = Readonly<{
  /** Whether the value overflowed and was replaced by repeated `#` glyphs. */
  overflowed: boolean;
  /** Display string to render: `"#".repeat(hashCount)` when overflowed, else original `text`. */
  text: string;
  /** Number of `#` characters produced when `overflowed` is true; `0` otherwise. */
  hashCount: number;
}>;

/**
 * Returns true when `value` is a finite numeric cell value (including Excel
 * date/time serial numbers, currency, percentages, and scientific values).
 * Strings, booleans, null/undefined, and formula errors return false.
 */
export function isNumericValueForHashOverflow(value: FormulaValue | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Checks whether an unclipped single-line cell is eligible for Excel/WPS `###`
 * overflow replacement when its rendered text exceeds the available box width.
 *
 * Plain strings, booleans, errors, text-formatted (`@`) values, wrapped or
 * multiline cells, `shrinkToFit` cells, `fill`-aligned cells, and rotated or
 * vertical-stacked cells are excluded.
 */
export function isNumericHashOverflowEligible(
  options: Pick<NumericOverflowOptions, "text" | "value" | "style" | "horizontal">,
): boolean {
  const { text, value, style } = options;
  if (!text || !isNumericValueForHashOverflow(value)) return false;
  if (isTextCellNumberFormat(style?.numberFormat)) return false;
  if (style?.shrinkToFit) return false;
  const horizontal = options.horizontal ?? style?.horizontalAlign;
  if (horizontal === "fill") return false;
  const wrapped =
    Boolean(style?.wrapText) || horizontal === "justify" || horizontal === "distributed";
  if (wrapped || /[\r\n]/u.test(text)) return false;
  if (
    style?.textRotation === "vertical" ||
    (typeof style?.textRotation === "number" && style.textRotation !== 0)
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves Excel/WPS-style `###` overflow for single-line numeric values in
 * narrow columns.
 *
 * When eligible and the rendered width exceeds `availableWidth`, returns `#`
 * repeated to fill `availableWidth` (always at least 1 `#`). Existing negative
 * date/time `######` strings stay unchanged when they fit and narrow cleanly
 * to the fitting `#` count when the column is narrower than six `#` glyphs.
 */
export function resolveNumericHashOverflow(options: NumericOverflowOptions): NumericOverflowResult {
  const { text, availableWidth, font, measurer } = options;
  if (!isNumericHashOverflowEligible(options)) {
    return { overflowed: false, text, hashCount: 0 };
  }
  if (Number.isNaN(availableWidth) || availableWidth === Infinity) {
    return { overflowed: false, text, hashCount: 0 };
  }
  const boxWidth = Math.max(0, availableWidth);
  const renderedWidth = options.measuredWidth ?? measurer.measure(text, font);
  if (!Number.isFinite(renderedWidth) || renderedWidth <= boxWidth) {
    return { overflowed: false, text, hashCount: 0 };
  }
  const hashWidth = measurer.measure("#", font);
  let hashCount =
    Number.isFinite(hashWidth) && hashWidth > 0
      ? Math.min(MAX_NUMERIC_OVERFLOW_HASHES, Math.max(1, Math.floor(boxWidth / hashWidth)))
      : 1;
  while (hashCount > 1 && measurer.measure("#".repeat(hashCount), font) > boxWidth) {
    hashCount -= 1;
  }
  return {
    overflowed: true,
    text: "#".repeat(hashCount),
    hashCount,
  };
}
