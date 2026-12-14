import type { CSSProperties } from "vue";
import {
  DEFAULT_CELL_FONT_SIZE,
  type CellFontScript,
  type CellStyle,
  type CellUnderlineStyle,
} from "@sheetcraft/core/style";
import type { CellTextRunStyle } from "@sheetcraft/core/formula";
import {
  DEFAULT_WORKBOOK_THEME,
  resolveThemeColor,
  resolveThemeFontFamily,
  type WorkbookTheme,
} from "@sheetcraft/core/workbook-theme";

/** Relative font size for a cell displayed as superscript or subscript. */
export const CELL_TEXT_SCRIPT_SCALE = 0.75;

/** Resolve theme-backed cell font family and text color against a workbook theme. */
export function resolveCellStyleWithTheme(
  style?: Readonly<CellStyle>,
  theme?: WorkbookTheme,
): CellStyle | undefined {
  if (!style) return undefined;
  const resolvedTheme = theme ?? DEFAULT_WORKBOOK_THEME;
  const fontFamily =
    style.fontTheme && (theme || !style.fontFamily)
      ? resolveThemeFontFamily(resolvedTheme, style.fontTheme)
      : style.fontFamily;
  const textColor =
    style.textColorTheme && (theme || !style.textColor)
      ? resolveThemeColor(resolvedTheme, style.textColorTheme)
      : style.textColor;
  if (fontFamily === style.fontFamily && textColor === style.textColor) {
    return { ...style };
  }
  return {
    ...style,
    ...(fontFamily !== undefined ? { fontFamily } : {}),
    ...(textColor !== undefined ? { textColor } : {}),
  };
}

export function getCellTextRenderFontSize(style?: Readonly<CellStyle>): number {
  const size = style?.fontSize ?? DEFAULT_CELL_FONT_SIZE;
  return style?.fontScript ? size * CELL_TEXT_SCRIPT_SCALE : size;
}

export function getCellTextDecorationStyle(
  style?: Readonly<CellStyle>,
): Pick<CSSProperties, "textDecoration" | "textUnderlineOffset"> {
  if (style?.underline && style.strikethrough) {
    const double = style.underline === "double" || style.underline === "doubleAccounting";
    return {
      textDecoration: double ? "underline line-through double" : "underline line-through",
      ...(style.underline === "singleAccounting" || style.underline === "doubleAccounting"
        ? { textUnderlineOffset: "0.18em" }
        : {}),
    };
  }
  return {
    ...getCellTextUnderlineStyle(style),
    ...getCellTextStrikethroughStyle(style),
  };
}

export function getCellTextUnderlineStyle(
  style?: Readonly<CellStyle>,
): Pick<CSSProperties, "textDecoration" | "textUnderlineOffset"> {
  const underline = style?.underline;
  if (!underline) return {};

  const double = underline === "double" || underline === "doubleAccounting";
  const accounting = underline === "singleAccounting" || underline === "doubleAccounting";
  return {
    textDecoration: double ? "underline double" : "underline",
    // Accounting underlines sit a little farther from the glyphs in spreadsheet apps.
    ...(accounting ? { textUnderlineOffset: "0.18em" } : {}),
  };
}

export function getCellTextStrikethroughStyle(
  style?: Readonly<CellStyle>,
): Pick<CSSProperties, "textDecoration"> {
  return style?.strikethrough ? { textDecoration: "line-through" } : {};
}

export function getCellTextTypographyStyle(
  style?: Readonly<CellStyle>,
  options?: { includeDecorations?: boolean; theme?: WorkbookTheme },
): Pick<
  CSSProperties,
  | "fontFamily"
  | "fontSize"
  | "fontWeight"
  | "fontStyle"
  | "color"
  | "textDecoration"
  | "textUnderlineOffset"
> {
  const resolved = options?.theme ? resolveCellStyleWithTheme(style, options.theme) : style;
  if (!resolved) return {};
  const fontFamily = resolved.fontFamily;
  const textColor = resolved.textColor;
  return {
    ...(fontFamily ? { fontFamily } : {}),
    ...(resolved.fontSize || resolved.fontScript
      ? { fontSize: `${getCellTextRenderFontSize(resolved)}px` }
      : {}),
    ...(resolved.bold ? { fontWeight: 700 } : {}),
    ...(resolved.italic ? { fontStyle: "italic" } : {}),
    ...(options?.includeDecorations === false ? {} : getCellTextDecorationStyle(resolved)),
    ...(textColor ? { color: textColor } : {}),
  };
}

export function getCellTextScriptStyle(
  style?: Readonly<CellStyle>,
): Pick<CSSProperties, "transform"> {
  if (style?.fontScript === "superscript") return { transform: "translateY(-0.35em)" };
  if (style?.fontScript === "subscript") return { transform: "translateY(0.2em)" };
  return {};
}

/** Inline CSS shift suitable for `<span>` elements where `transform` does not apply. */
export function getCellTextInlineScriptStyle(
  fontScript?: CellFontScript,
): Pick<CSSProperties, "position" | "top"> {
  if (fontScript === "superscript") return { position: "relative", top: "-0.35em" };
  if (fontScript === "subscript") return { position: "relative", top: "0.2em" };
  return {};
}

export type CellTextSegmentStyleDescriptor = {
  fontFamily: string;
  fontSize?: number;
  weight?: 400 | 700;
  italic?: boolean;
  underline?: CellUnderlineStyle;
  strikethrough?: boolean;
  fontScript?: CellFontScript;
  textColor?: string;
};

/** Compute inline CSS properties for a resolved rich-text display segment. */
export function getCellTextSegmentCssStyle(
  segment: CellTextSegmentStyleDescriptor,
  options?: {
    includeUnderline?: boolean;
    includeStrikethrough?: boolean;
    includeScript?: boolean;
  },
): CSSProperties {
  const decoration =
    options?.includeUnderline || options?.includeStrikethrough
      ? getCellTextDecorationStyle({
          ...(options.includeUnderline && segment.underline
            ? { underline: segment.underline }
            : {}),
          ...(options.includeStrikethrough && segment.strikethrough ? { strikethrough: true } : {}),
        })
      : {};
  return {
    fontFamily: segment.fontFamily,
    ...(segment.fontSize !== undefined ? { fontSize: `${segment.fontSize}px` } : {}),
    ...(segment.weight !== undefined ? { fontWeight: segment.weight } : {}),
    ...(segment.italic !== undefined ? { fontStyle: segment.italic ? "italic" : "normal" } : {}),
    ...(segment.textColor ? { color: segment.textColor } : {}),
    ...decoration,
    ...(options?.includeScript ? getCellTextInlineScriptStyle(segment.fontScript) : {}),
  };
}

/** Compute inline CSS properties for an editable rich-text run segment over optional baseStyle. */
export function getCellTextRunInputCssStyle(
  run: Readonly<CellTextRunStyle>,
  options?: {
    baseStyle?: Readonly<CellStyle>;
    theme?: WorkbookTheme;
    includeDecorations?: boolean;
  },
): CSSProperties {
  const theme = options?.theme ?? DEFAULT_WORKBOOK_THEME;
  const baseStyle = options?.baseStyle;
  const fontFamily =
    run.fontTheme && (options?.theme || !run.fontFamily)
      ? resolveThemeFontFamily(theme, run.fontTheme)
      : run.fontFamily;
  const textColor =
    run.textColorTheme && (options?.theme || !run.textColor)
      ? resolveThemeColor(theme, run.textColorTheme)
      : run.textColor;

  let fontSize: string | undefined;
  const effectiveScript: CellFontScript | undefined =
    run.fontScript === false ? undefined : (run.fontScript ?? baseStyle?.fontScript);
  if (run.fontSize !== undefined || run.fontScript !== undefined) {
    const preScript = run.fontSize ?? baseStyle?.fontSize ?? DEFAULT_CELL_FONT_SIZE;
    const renderSize = effectiveScript ? preScript * CELL_TEXT_SCRIPT_SCALE : preScript;
    fontSize = `${renderSize}px`;
  }

  let scriptCss: CSSProperties = {};
  if (run.fontScript === "superscript" || run.fontScript === "subscript") {
    scriptCss = getCellTextInlineScriptStyle(run.fontScript);
  } else if (run.fontScript === false) {
    scriptCss = { position: "relative", top: "0px" };
  }

  const effectiveUnderline =
    run.underline === false ? undefined : (run.underline ?? baseStyle?.underline);
  const effectiveStrikethrough =
    run.strikethrough === false ? undefined : (run.strikethrough ?? baseStyle?.strikethrough);
  const decoration =
    options?.includeDecorations === false
      ? {}
      : getCellTextDecorationStyle({
          ...(effectiveUnderline ? { underline: effectiveUnderline } : {}),
          ...(effectiveStrikethrough ? { strikethrough: true } : {}),
        });

  return {
    ...(fontFamily ? { fontFamily } : {}),
    ...(fontSize ? { fontSize } : {}),
    ...(run.bold !== undefined ? { fontWeight: run.bold ? 700 : 400 } : {}),
    ...(run.italic !== undefined ? { fontStyle: run.italic ? "italic" : "normal" } : {}),
    ...(textColor ? { color: textColor } : {}),
    ...decoration,
    ...scriptCss,
  };
}
