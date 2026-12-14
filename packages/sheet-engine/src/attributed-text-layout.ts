import { normalizeCellTextFontRuns, type CellTextDocument } from "@sheetcraft/core/text-font-runs";
import type {
  CellFontScript,
  CellStyle,
  CellTextDirection,
  CellUnderlineStyle,
} from "@sheetcraft/core/style";
import {
  resolveThemeColor,
  resolveThemeFontFamily,
  type WorkbookTheme,
} from "@sheetcraft/core/workbook-theme";
import {
  getCellTextGraphemes,
  getCellTextWrapTokens,
  MAX_CELL_TEXT_LAYOUT_LINES,
  type AutoRowHeightFont as BaseAutoRowHeightFont,
  type TextMeasurer,
} from "./text-layout.js";

/** Relative font scale applied to superscript and subscript text segments. */
export const ATTRIBUTED_TEXT_SCRIPT_SCALE = 0.75;

export type AutoRowHeightFont = BaseAutoRowHeightFont & {
  /** Optional shrink-to-fit multiplier applied relative to unshrunk run sizes. */
  scale?: number;
};

export type AttributedTextLayoutOptions = {
  baseStyle?: Readonly<CellStyle>;
  theme?: WorkbookTheme;
};

export type AttributedTextSegment = {
  text: string;
  /** UTF-16 offsets into the original document, never a newline-normalized copy. */
  start: number;
  end: number;
  font: AutoRowHeightFont;
  underline?: CellUnderlineStyle;
  strikethrough?: boolean;
  fontScript?: CellFontScript;
  textColor?: string;
  baseFontSize?: number;
};

export type MeasuredAttributedTextSegment = AttributedTextSegment & {
  width: number;
  ascent?: number;
  descent?: number;
};

export type AttributedTextLine = {
  text: string;
  start: number;
  end: number;
  width: number;
  paragraphEnd: boolean;
  segments: MeasuredAttributedTextSegment[];
  /** Maximal segment extents. Omitted when the measurer does not provide valid extents. */
  ascent?: number;
  descent?: number;
};

type ResolvedSegmentStyle = {
  font: AutoRowHeightFont;
  underline?: CellUnderlineStyle;
  strikethrough?: boolean;
  fontScript?: CellFontScript;
  textColor?: string;
  baseFontSize?: number;
  signature: string;
};

type FontInterval = { start: number; end: number; style: ResolvedSegmentStyle };

export type AttributedTextLayoutContext = {
  document: CellTextDocument;
  baseFont: AutoRowHeightFont;
  intervals: FontInterval[];
  boundaries: ReadonlySet<number>;
};

/** Without Intl.Segmenter, the shared fallback protects scalars, not full clusters. */
export function supportsAttributedGraphemeSegmentation(): boolean {
  return typeof Intl.Segmenter === "function";
}

/** Nominal leading is retained, but actual glyph extents may require a taller advance. */
export function getAttributedTextLineHeight(
  line: Pick<AttributedTextLine, "ascent" | "descent"> & {
    segments?: readonly Pick<AttributedTextSegment, "font">[];
  },
  baseFont: AutoRowHeightFont,
  nominalLineHeight = 1.25,
): number {
  const ascent = Number.isFinite(line.ascent) && line.ascent! >= 0 ? line.ascent! : 0;
  const descent = Number.isFinite(line.descent) && line.descent! >= 0 ? line.descent! : 0;
  let nominalFontSize = baseFont.size;
  if (line.segments?.length) {
    nominalFontSize = 0;
    for (const segment of line.segments) {
      if (segment.font.size > nominalFontSize) nominalFontSize = segment.font.size;
    }
  }
  return Math.max(nominalFontSize * nominalLineHeight, ascent + descent);
}

type BaseResolvedStyle = {
  family: string;
  bold: boolean;
  italic: boolean;
  underline?: CellUnderlineStyle;
  strikethrough?: true;
  fontScript?: CellFontScript;
  textColor?: string;
  preScriptSize: number;
  scale?: number;
  theme?: WorkbookTheme;
};

function resolveBaseStyle(
  baseFont: AutoRowHeightFont,
  options?: AttributedTextLayoutOptions,
): BaseResolvedStyle {
  const baseStyle = options?.baseStyle;
  const theme = options?.theme;
  const scale = baseFont.scale;
  const family =
    (baseStyle?.fontTheme && theme
      ? resolveThemeFontFamily(theme, baseStyle.fontTheme)
      : baseStyle?.fontFamily) ?? baseFont.family;
  const bold = baseStyle?.bold ?? baseFont.weight === 700;
  const italic = baseStyle?.italic ?? baseFont.italic;
  const textColor =
    baseStyle?.textColorTheme && theme
      ? resolveThemeColor(theme, baseStyle.textColorTheme)
      : baseStyle?.textColor;
  const preScriptSize =
    baseStyle?.fontSize !== undefined
      ? scale !== undefined
        ? Math.max(1, baseStyle.fontSize * scale)
        : baseStyle.fontSize
      : baseFont.size;
  return {
    family,
    bold,
    italic,
    underline: baseStyle?.underline,
    strikethrough: baseStyle?.strikethrough,
    fontScript: baseStyle?.fontScript,
    textColor,
    preScriptSize,
    scale,
    theme,
  };
}

function resolveSegmentStyle(
  run: NonNullable<CellTextDocument["fontRuns"]>[number] | undefined,
  base: BaseResolvedStyle,
): ResolvedSegmentStyle {
  const family =
    run?.fontTheme && base.theme
      ? resolveThemeFontFamily(base.theme, run.fontTheme)
      : (run?.fontFamily ?? base.family);
  const bold = run?.bold !== undefined ? run.bold : base.bold;
  const italic = run?.italic !== undefined ? run.italic : base.italic;
  const underline = run?.underline === false ? undefined : (run?.underline ?? base.underline);
  const strikethrough =
    run?.strikethrough !== undefined
      ? run.strikethrough || undefined
      : base.strikethrough || undefined;
  const fontScript: CellFontScript | undefined =
    run?.fontScript === false ? undefined : (run?.fontScript ?? base.fontScript);
  const textColor =
    run?.textColorTheme && base.theme
      ? resolveThemeColor(base.theme, run.textColorTheme)
      : (run?.textColor ?? base.textColor);
  const preScriptSize =
    run?.fontSize !== undefined
      ? base.scale !== undefined
        ? Math.max(1, run.fontSize * base.scale)
        : run.fontSize
      : base.preScriptSize;
  const size = fontScript ? preScriptSize * ATTRIBUTED_TEXT_SCRIPT_SCALE : preScriptSize;
  const baseFontSize = fontScript ? preScriptSize : undefined;
  const weight: 400 | 700 = bold ? 700 : 400;
  const font: AutoRowHeightFont = {
    family,
    size,
    weight,
    italic,
    ...(base.scale !== undefined ? { scale: base.scale } : {}),
  };
  const signature = [
    `${family.length}:${family}`,
    size,
    weight,
    italic ? 1 : 0,
    base.scale ?? "",
    underline === true ? "1" : (underline ?? ""),
    strikethrough ? 1 : 0,
    fontScript ?? "",
    textColor ?? "",
    baseFontSize ?? "",
  ].join("\0");
  return {
    font,
    ...(underline !== undefined ? { underline } : {}),
    ...(strikethrough ? { strikethrough } : {}),
    ...(fontScript !== undefined ? { fontScript } : {}),
    ...(textColor !== undefined ? { textColor } : {}),
    ...(baseFontSize !== undefined ? { baseFontSize } : {}),
    signature,
  };
}

/**
 * Resolves full per-run typography overrides relative to the cell's base font and style.
 * If scalar-safe stored runs divide a grapheme, the style at its leading scalar governs
 * the entire cluster. This avoids splitting combining/ZWJ shaping without rewriting stored
 * metadata. This partition is logical order, not a bidi algorithm. Full cluster safety
 * requires Intl.Segmenter; the inherited fallback is scalar-only.
 */
export function createLayoutContext(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  options?: AttributedTextLayoutOptions,
): AttributedTextLayoutContext {
  const runs = normalizeCellTextFontRuns(textDocument.text, textDocument.fontRuns) ?? [];
  const base = resolveBaseStyle(baseFont, options);
  const resolvedBaseStyle = resolveSegmentStyle(undefined, base);
  const intervals: FontInterval[] = [];
  const boundaries = new Set<number>([0]);
  let start = 0;
  let runIndex = 0;
  for (const grapheme of getCellTextGraphemes(textDocument.text)) {
    const end = start + grapheme.length;
    while (runIndex < runs.length && runs[runIndex]!.end <= start) runIndex++;
    const run = runs[runIndex];
    const activeRun = run && run.start <= start ? run : undefined;
    const style = activeRun ? resolveSegmentStyle(activeRun, base) : resolvedBaseStyle;
    const previous = intervals.at(-1);
    if (previous?.style.signature === style.signature) previous.end = end;
    else intervals.push({ start, end, style });
    boundaries.add(end);
    start = end;
  }
  return { document: textDocument, baseFont: resolvedBaseStyle.font, intervals, boundaries };
}

function assertRange(context: AttributedTextLayoutContext, start: number, end: number): void {
  if (start > end || !context.boundaries.has(start) || !context.boundaries.has(end)) {
    throw new RangeError(
      "Attributed text measurement ranges must be grapheme-aligned UTF-16 offsets.",
    );
  }
}

function getSegments(
  context: AttributedTextLayoutContext,
  start: number,
  end: number,
): AttributedTextSegment[] {
  // Locate the first intersecting interval without rescanning a large document for each line.
  let low = 0;
  let high = context.intervals.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (context.intervals[middle]!.end <= start) low = middle + 1;
    else high = middle;
  }
  const segments: AttributedTextSegment[] = [];
  for (let index = low; index < context.intervals.length; index++) {
    const interval = context.intervals[index]!;
    if (interval.start >= end) break;
    const segmentStart = Math.max(start, interval.start);
    const segmentEnd = Math.min(end, interval.end);
    const { font, underline, strikethrough, fontScript, textColor, baseFontSize } = interval.style;
    segments.push({
      text: context.document.text.slice(segmentStart, segmentEnd),
      start: segmentStart,
      end: segmentEnd,
      font,
      ...(underline !== undefined ? { underline } : {}),
      ...(strikethrough ? { strikethrough } : {}),
      ...(fontScript !== undefined ? { fontScript } : {}),
      ...(textColor !== undefined ? { textColor } : {}),
      ...(baseFontSize !== undefined ? { baseFontSize } : {}),
    });
  }
  return segments;
}

/**
 * Complete effective-style segments, including inherited gaps, merged for shaping.
 * A run boundary inside a grapheme uses its leading scalar's style for the whole
 * cluster, leaving stored runs untouched. Full cluster safety requires Intl.Segmenter;
 * supportsAttributedGraphemeSegmentation reports when the scalar-only fallback applies.
 * Segments are logical-order spans; this function does not implement bidi layout.
 */
export function getAttributedTextSegments(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  options?: AttributedTextLayoutOptions,
): AttributedTextSegment[];
export function getAttributedTextSegments(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  start?: number,
  end?: number,
  options?: AttributedTextLayoutOptions,
): AttributedTextSegment[];
export function getAttributedTextSegments(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  startOrOptions: number | AttributedTextLayoutOptions = 0,
  end = textDocument.text.length,
  options?: AttributedTextLayoutOptions,
): AttributedTextSegment[] {
  const start = typeof startOrOptions === "number" ? startOrOptions : 0;
  const resolvedOptions = typeof startOrOptions === "number" ? options : startOrOptions;
  const context = createLayoutContext(textDocument, baseFont, resolvedOptions);
  assertRange(context, start, end);
  return getSegments(context, start, end);
}

function getSegmentStyleSignature(segment: AttributedTextSegment): string {
  return [
    `${segment.font.family.length}:${segment.font.family}`,
    segment.font.size,
    segment.font.weight,
    segment.font.italic ? 1 : 0,
    segment.font.scale ?? "",
    segment.underline === true ? "1" : (segment.underline ?? ""),
    segment.strikethrough ? 1 : 0,
    segment.fontScript ?? "",
    segment.textColor ?? "",
    segment.baseFontSize ?? "",
  ].join("\0");
}

/**
 * Conservative native-layout signal for text using multiple effective segment styles.
 * This is not a Unicode bidi algorithm or a Unicode-version conformance claim.
 * Inherited gaps and leading-grapheme style affinity match attributed measurement;
 * a style assigned only to CR/LF delimiters does not add an effective text span.
 */
export function requiresAttributedNativeBidiLayout(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  direction?: CellTextDirection,
  options?: AttributedTextLayoutOptions,
): boolean {
  if (
    !textDocument.fontRuns?.length ||
    (direction !== "rtl" &&
      !/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}\u200e\u200f\u202a-\u202e\u2066-\u206f]/u.test(
        textDocument.text,
      ))
  )
    return false;
  const signatures = new Set<string>();
  for (const segment of getAttributedTextSegments(textDocument, baseFont, options)) {
    if (!segment.text.replace(/[\r\n]/gu, "")) continue;
    signatures.add(getSegmentStyleSignature(segment));
    if (signatures.size > 1) return true;
  }
  return false;
}

/**
 * Shared measured advances for renderer and automatic dimensions. Native
 * multi-style bidi paragraphs inherit one CSS line-height, so every estimated
 * line conservatively reserves the largest measured advance in that document.
 * Other attributed layouts retain per-line extents. Browser-native wrapping,
 * justification and rotated bounding boxes are not pixel-exact guarantees here.
 * Stacked glyph layouts use their own per-grapheme advances instead.
 */
export function getAttributedTextLayoutLineHeights(
  textDocument: CellTextDocument,
  lines: readonly (Pick<AttributedTextLine, "ascent" | "descent"> & {
    segments?: readonly Pick<AttributedTextSegment, "font">[];
  })[],
  baseFont: AutoRowHeightFont,
  nominalLineHeight = 1.25,
  direction?: CellTextDirection,
  options?: AttributedTextLayoutOptions,
): number[] {
  const context = createLayoutContext(textDocument, baseFont, options);
  const heights = lines.map((line) =>
    getAttributedTextLineHeight(line, context.baseFont, nominalLineHeight),
  );
  if (!requiresAttributedNativeBidiLayout(textDocument, baseFont, direction, options))
    return heights;
  const maximum = heights.reduce(
    (height, current) => Math.max(height, current),
    context.baseFont.size * nominalLineHeight,
  );
  return heights.map(() => maximum);
}

function measureRange(
  context: AttributedTextLayoutContext,
  start: number,
  end: number,
  measurer: TextMeasurer,
  paragraphEnd: boolean,
): AttributedTextLine {
  let width = 0;
  let ascent = 0;
  let descent = 0;
  let hasMetrics = Boolean(measurer.measureMetrics);
  const segments = getSegments(context, start, end).map((segment) => {
    const metrics = measurer.measureMetrics?.(segment.text, segment.font);
    const segmentWidth =
      metrics && Number.isFinite(metrics.width)
        ? metrics.width
        : measurer.measure(segment.text, segment.font);
    const validExtents = Boolean(
      metrics &&
      Number.isFinite(metrics.ascent) &&
      metrics.ascent >= 0 &&
      Number.isFinite(metrics.descent) &&
      metrics.descent >= 0,
    );
    if (validExtents) {
      ascent = Math.max(ascent, metrics!.ascent);
      descent = Math.max(descent, metrics!.descent);
    } else hasMetrics = false;
    width += segmentWidth;
    return {
      ...segment,
      width: segmentWidth,
      ...(validExtents ? { ascent: metrics!.ascent, descent: metrics!.descent } : {}),
    };
  });
  if (!segments.length) {
    const metrics = measurer.measureMetrics?.("", context.baseFont);
    width =
      metrics && Number.isFinite(metrics.width)
        ? metrics.width
        : measurer.measure("", context.baseFont);
    hasMetrics = Boolean(
      metrics &&
      Number.isFinite(metrics.ascent) &&
      metrics.ascent >= 0 &&
      Number.isFinite(metrics.descent) &&
      metrics.descent >= 0,
    );
    ascent = metrics?.ascent ?? 0;
    descent = metrics?.descent ?? 0;
  }
  return {
    text: context.document.text.slice(start, end),
    start,
    end,
    width,
    paragraphEnd,
    segments,
    ...(hasMetrics ? { ascent, descent } : {}),
  };
}

/**
 * Measure each complete effective-style span once, preserving kerning within that span.
 * Ranges must be grapheme-aligned. Style affinity and fallback limitations match
 * getAttributedTextSegments; exact per-scalar mixed fonts inside a cluster are not promised.
 */
export function measureAttributedText(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  measurer: TextMeasurer,
  options?: AttributedTextLayoutOptions,
): number;
export function measureAttributedText(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  measurer: TextMeasurer,
  start?: number,
  end?: number,
  options?: AttributedTextLayoutOptions,
): number;
export function measureAttributedText(
  textDocument: CellTextDocument,
  baseFont: AutoRowHeightFont,
  measurer: TextMeasurer,
  startOrOptions: number | AttributedTextLayoutOptions = 0,
  end = textDocument.text.length,
  options?: AttributedTextLayoutOptions,
): number {
  const start = typeof startOrOptions === "number" ? startOrOptions : 0;
  const resolvedOptions = typeof startOrOptions === "number" ? options : startOrOptions;
  const context = createLayoutContext(textDocument, baseFont, resolvedOptions);
  assertRange(context, start, end);
  return measureRange(context, start, end, measurer, true).width;
}

function* getParagraphs(text: string): Generator<{ start: number; end: number }> {
  let start = 0;
  for (const match of text.matchAll(/\r\n|\r|\n/gu)) {
    yield { start, end: match.index };
    start = match.index + match[0].length;
  }
  yield { start, end: text.length };
}

/**
 * Word/CJK/grapheme wrapping is independent of font boundaries. Candidate lines
 * are remeasured as whole effective-style spans instead of adding per-character widths.
 * Explicit CRLF/CR/LF delimiters are omitted from lines without shifting offsets.
 * Style affinity and Intl.Segmenter fallback limitations match getAttributedTextSegments.
 */
export function splitAttributedTextLines(
  textDocument: CellTextDocument,
  availableWidth: number,
  baseFont: AutoRowHeightFont,
  measurer: TextMeasurer,
  wrapText: boolean,
  options?: AttributedTextLayoutOptions,
): AttributedTextLine[] {
  const context = createLayoutContext(textDocument, baseFont, options);
  const lines: AttributedTextLine[] = [];
  const normalizedWidth = Math.max(1, availableWidth);
  const measure = (start: number, end: number, paragraphEnd = false) =>
    measureRange(context, start, end, measurer, paragraphEnd);
  const append = (line: AttributedTextLine): boolean => {
    if (lines.length >= MAX_CELL_TEXT_LAYOUT_LINES) return false;
    lines.push(line);
    return lines.length < MAX_CELL_TEXT_LAYOUT_LINES;
  };

  for (const paragraph of getParagraphs(textDocument.text)) {
    if (!wrapText || paragraph.start === paragraph.end) {
      if (!append(measure(paragraph.start, paragraph.end, true))) break;
      continue;
    }
    let lineStart = paragraph.start;
    let lineEnd = paragraph.start;
    let line: AttributedTextLine | undefined;
    let tokenStart = paragraph.start;
    for (const token of getCellTextWrapTokens(
      textDocument.text.slice(paragraph.start, paragraph.end),
    )) {
      const tokenEnd = tokenStart + token.length;
      const candidate = measure(lineStart, tokenEnd);
      if (candidate.width <= normalizedWidth) {
        line = candidate;
        lineEnd = tokenEnd;
        tokenStart = tokenEnd;
        continue;
      }
      if (lineEnd > lineStart) {
        if (!append(line!)) return lines;
        lineStart = lineEnd;
        line = undefined;
      }
      const tokenLine = measure(tokenStart, tokenEnd);
      if (tokenLine.width <= normalizedWidth) {
        line = tokenLine;
        lineEnd = tokenEnd;
      } else {
        let graphemeStart = tokenStart;
        for (const grapheme of getCellTextGraphemes(token)) {
          const graphemeEnd = graphemeStart + grapheme.length;
          const next = measure(lineStart, graphemeEnd);
          if (lineEnd > lineStart && next.width > normalizedWidth) {
            if (!append(line!)) return lines;
            lineStart = lineEnd;
            line = measure(lineStart, graphemeEnd);
          } else line = next;
          lineEnd = graphemeEnd;
          graphemeStart = graphemeEnd;
        }
      }
      tokenStart = tokenEnd;
    }
    if (!append({ ...line!, paragraphEnd: true })) break;
  }
  return lines;
}
