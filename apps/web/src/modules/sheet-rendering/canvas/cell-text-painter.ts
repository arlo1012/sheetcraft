import type { CellFontScript, CellStyle, CellUnderlineStyle } from "@sheetcraft/core/style";
import type { MeasuredAttributedTextSegment } from "@sheetcraft/sheet-engine/attributed-text-layout";
import { type AutoRowHeightFont, getCellTextGraphemes } from "@sheetcraft/sheet-engine/text-layout";
import type { CellTextLayout, CellTextLine } from "../../../shared/cell-text/text-presentation";
import { formatCanvasFontFamily } from "../../../shared/cell-text/text-metrics";

type FontMetrics = Readonly<{ ascent: number; descent: number }>;

const MAX_METRICS_CACHE_SIZE = 1024;
const metricsByFont = new Map<string, FontMetrics>();

/** Clears cached font-box measurements after the browser loads a font face. */
export function clearCanvasTextMetrics(): void {
  metricsByFont.clear();
}

function font(value: AutoRowHeightFont): string {
  const family = formatCanvasFontFamily(value.family);
  return `${value.italic ? "italic " : ""}${value.weight} ${value.size}px ${family}`;
}

function fontMetrics(
  ctx: CanvasRenderingContext2D,
  fallbackFontSize: number,
  fontCss: string,
): FontMetrics {
  const cached = metricsByFont.get(fontCss);
  if (cached) return cached;
  const measured = ctx.measureText("Mg");
  const metrics = {
    ascent: measured.fontBoundingBoxAscent || fallbackFontSize * 0.8,
    descent: measured.fontBoundingBoxDescent || fallbackFontSize * 0.2,
  };
  if (metricsByFont.size >= MAX_METRICS_CACHE_SIZE) {
    const oldest = metricsByFont.keys().next().value;
    if (oldest !== undefined) metricsByFont.delete(oldest);
  }
  metricsByFont.set(fontCss, metrics);
  return metrics;
}

function baseline(layout: CellTextLayout, metrics: FontMetrics, y: number): number {
  return y + (layout.lineHeight - metrics.ascent - metrics.descent) / 2 + metrics.ascent;
}

function attributedLineMetrics(
  ctx: CanvasRenderingContext2D,
  line: CellTextLine,
  fallback: FontMetrics,
): FontMetrics {
  if (!line.segments?.length || (line.ascent !== undefined && line.descent !== undefined))
    return fallback;
  let ascent = 0;
  let descent = 0;
  for (const segment of line.segments) {
    const segmentFont = font(segment.font);
    ctx.font = segmentFont;
    const metrics = fontMetrics(ctx, segment.font.size, segmentFont);
    ascent = Math.max(ascent, metrics.ascent);
    descent = Math.max(descent, metrics.descent);
  }
  return { ascent, descent };
}

function lineBaseline(layout: CellTextLayout, metrics: FontMetrics, line: CellTextLine): number {
  if (!line.segments) return baseline(layout, metrics, line.y);
  const ascent = line.ascent ?? metrics.ascent;
  const descent = line.descent ?? metrics.descent;
  return line.y + ((line.height ?? layout.lineHeight) - ascent - descent) / 2 + ascent;
}

function textOrigin(line: CellTextLine, textWidth: number): number {
  return line.align === "right"
    ? line.x + line.width - textWidth
    : line.align === "center"
      ? line.x + (line.width - textWidth) / 2
      : line.x;
}

function justificationParts(text: string): { text: string; expands: boolean }[] {
  const cjk = containsCjk(text);
  const parts = cjk ? getCellTextGraphemes(text) : text.split(/(\s+)/u);
  return parts.map((part, index) => ({
    text: part,
    expands: cjk ? index < parts.length - 1 : /^\s+$/u.test(part),
  }));
}

type SegmentRenderDefaults = {
  baseColor: string;
  perSegmentScript: boolean;
  fallbackUnderline?: CellUnderlineStyle;
  fallbackStrikethrough?: true;
  fallbackScript?: CellFontScript;
};

type DecorationBox = {
  x: number;
  width: number;
  baselineY: number;
  fontSize: number;
  underline?: CellUnderlineStyle;
  strikethrough?: boolean;
  color: string;
};

function getScriptShift(fontScript: CellFontScript | undefined, fontSize: number): number {
  if (fontScript === "superscript") return -fontSize * 0.35;
  if (fontScript === "subscript") return fontSize * 0.2;
  return 0;
}

function resolveSegmentAppearance(
  segment: Pick<
    MeasuredAttributedTextSegment,
    "font" | "underline" | "strikethrough" | "fontScript" | "textColor"
  >,
  defaults: SegmentRenderDefaults,
  lineY: number,
): {
  color: string;
  y: number;
  underline?: CellUnderlineStyle;
  strikethrough?: boolean;
} {
  const color = segment.textColor ?? defaults.baseColor;
  const effectiveScript = segment.fontScript ?? defaults.fallbackScript;
  const y = defaults.perSegmentScript
    ? lineY + getScriptShift(effectiveScript, segment.font.size)
    : lineY;
  return {
    color,
    y,
    underline: segment.underline ?? defaults.fallbackUnderline,
    strikethrough: segment.strikethrough ?? defaults.fallbackStrikethrough,
  };
}

function paintSegmentDecorations(
  ctx: CanvasRenderingContext2D,
  boxes: readonly DecorationBox[],
): void {
  const mergeAndStroke = (kind: "underline" | "strikethrough") => {
    const merged: DecorationBox[] = [];
    for (const box of boxes) {
      const active = kind === "underline" ? Boolean(box.underline) : Boolean(box.strikethrough);
      if (!active || box.width <= 0) continue;
      const last = merged.at(-1);
      if (
        last &&
        Math.abs(last.x + last.width - box.x) < 0.01 &&
        last.baselineY === box.baselineY &&
        last.fontSize === box.fontSize &&
        last.color === box.color &&
        (kind === "underline"
          ? last.underline === box.underline
          : last.strikethrough === box.strikethrough)
      ) {
        last.width += box.width;
      } else {
        merged.push({ ...box });
      }
    }
    for (const box of merged) {
      const thickness = Math.max(1, box.fontSize / 16);
      ctx.lineWidth = thickness;
      ctx.strokeStyle = box.color;
      if (kind === "underline" && box.underline) {
        const accounting =
          box.underline === "singleAccounting" || box.underline === "doubleAccounting";
        const double = box.underline === "double" || box.underline === "doubleAccounting";
        const y = box.baselineY + (accounting ? box.fontSize * 0.18 : 1);
        ctx.beginPath();
        ctx.moveTo(box.x, y);
        ctx.lineTo(box.x + box.width, y);
        ctx.stroke();
        if (double) {
          ctx.beginPath();
          ctx.moveTo(box.x, y + thickness + 1);
          ctx.lineTo(box.x + box.width, y + thickness + 1);
          ctx.stroke();
        }
      } else if (kind === "strikethrough" && box.strikethrough) {
        const y = box.baselineY - box.fontSize * 0.32;
        ctx.beginPath();
        ctx.moveTo(box.x, y);
        ctx.lineTo(box.x + box.width, y);
        ctx.stroke();
      }
    }
  };
  mergeAndStroke("underline");
  mergeAndStroke("strikethrough");
}

/** The source spans stay logical. This path is used only for conservative LTR paragraphs. */
function paintAttributedLine(
  ctx: CanvasRenderingContext2D,
  layout: CellTextLayout,
  metrics: FontMetrics,
  line: CellTextLine,
  defaults: SegmentRenderDefaults,
): DecorationBox[] {
  const segments = line.segments!;
  metrics = attributedLineMetrics(ctx, line, metrics);
  const y = lineBaseline(layout, metrics, line);
  const width = line.textWidth ?? segments.reduce((sum, segment) => sum + segment.width, 0);
  const boxes: DecorationBox[] = [];

  if (segments.length <= 1) {
    const single = segments[0];
    const segFont = single?.font ?? layout.font;
    const appearance = single
      ? resolveSegmentAppearance(single, defaults, y)
      : {
          color: defaults.baseColor,
          y: defaults.perSegmentScript
            ? y + getScriptShift(defaults.fallbackScript, segFont.size)
            : y,
          underline: defaults.fallbackUnderline,
          strikethrough: defaults.fallbackStrikethrough,
        };
    ctx.font = font(segFont);
    ctx.fillStyle = appearance.color;
    if (line.align === "justify") {
      paintJustifiedLine(ctx, layout, metrics, line, layout.direction, appearance.y);
      const naturalWidth = line.textWidth ?? ctx.measureText(line.text).width;
      const expanded = justificationParts(line.text).some((part) => part.expands);
      const boxWidth = expanded ? Math.max(naturalWidth, line.width) : naturalWidth;
      boxes.push({
        x: textOrigin(line, boxWidth),
        width: boxWidth,
        baselineY: appearance.y,
        fontSize: segFont.size,
        underline: appearance.underline,
        strikethrough: appearance.strikethrough,
        color: appearance.color,
      });
    } else {
      ctx.textAlign = line.align;
      const x =
        line.align === "center"
          ? line.x + line.width / 2
          : line.align === "right"
            ? line.x + line.width
            : line.x;
      ctx.fillText(line.text, x, appearance.y);
      boxes.push({
        x: textOrigin(line, width),
        width,
        baselineY: appearance.y,
        fontSize: segFont.size,
        underline: appearance.underline,
        strikethrough: appearance.strikethrough,
        color: appearance.color,
      });
    }
    return boxes;
  }

  ctx.direction = "ltr";
  ctx.textAlign = "left";
  if (line.align !== "justify") {
    let x = textOrigin(line, width);
    for (const segment of segments) {
      const appearance = resolveSegmentAppearance(segment, defaults, y);
      ctx.font = font(segment.font);
      ctx.fillStyle = appearance.color;
      ctx.fillText(segment.text, x, appearance.y);
      boxes.push({
        x,
        width: segment.width,
        baselineY: appearance.y,
        fontSize: segment.font.size,
        underline: appearance.underline,
        strikethrough: appearance.strikethrough,
        color: appearance.color,
      });
      x += segment.width;
    }
    return boxes;
  }

  const start = segments[0]!.start;
  let offset = 0;
  let segmentIndex = 0;
  const parts = justificationParts(line.text).map((part) => {
    const from = start + offset;
    const to = from + part.text.length;
    offset += part.text.length;
    while (segments[segmentIndex] && segments[segmentIndex]!.end <= from) segmentIndex++;
    const fragments: {
      text: string;
      segment: MeasuredAttributedTextSegment;
      width: number;
    }[] = [];
    for (
      let index = segmentIndex;
      index < segments.length && segments[index]!.start < to;
      index++
    ) {
      const segment = segments[index]!;
      const text = segment.text.slice(
        Math.max(from, segment.start) - segment.start,
        Math.min(to, segment.end) - segment.start,
      );
      ctx.font = font(segment.font);
      fragments.push({ text, segment, width: ctx.measureText(text).width });
    }
    return { ...part, fragments };
  });
  const gaps = parts.filter((part) => part.expands).length;
  const naturalWidth = parts.reduce(
    (sum, part) => sum + part.fragments.reduce((total, fragment) => total + fragment.width, 0),
    0,
  );
  const gap = gaps ? Math.max(0, (line.width - naturalWidth) / gaps) : 0;
  let x = line.x;
  for (const part of parts) {
    part.fragments.forEach((fragment, fragmentIndex) => {
      const appearance = resolveSegmentAppearance(fragment.segment, defaults, y);
      ctx.font = font(fragment.segment.font);
      ctx.fillStyle = appearance.color;
      ctx.fillText(fragment.text, x, appearance.y);
      const extraGap = part.expands && fragmentIndex === part.fragments.length - 1 ? gap : 0;
      boxes.push({
        x,
        width: fragment.width + extraGap,
        baselineY: appearance.y,
        fontSize: fragment.segment.font.size,
        underline: appearance.underline,
        strikethrough: appearance.strikethrough,
        color: appearance.color,
      });
      x += fragment.width;
    });
    if (part.expands) x += gap;
  }
  return boxes;
}

function containsCjk(text: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text);
}

function paintJustifiedLine(
  ctx: CanvasRenderingContext2D,
  layout: CellTextLayout,
  metrics: FontMetrics,
  line: CellTextLine,
  direction: CanvasDirection,
  yOverride?: number,
): void {
  const cjk = containsCjk(line.text);
  const parts = cjk ? getCellTextGraphemes(line.text) : line.text.split(/(\s+)/u);
  const gaps = cjk ? parts.length - 1 : parts.filter((part) => /^\s+$/u.test(part)).length;
  const y = yOverride ?? lineBaseline(layout, metrics, line);
  if (gaps < 1) {
    ctx.fillText(line.text, line.x, y);
    return;
  }
  const textWidth = ctx.measureText(line.text).width;
  const gap = Math.max(0, (line.width - textWidth) / gaps);
  if (direction === "rtl") {
    let x = line.x + line.width;
    ctx.textAlign = "right";
    for (const part of parts) {
      ctx.fillText(part, x, y);
      x -= ctx.measureText(part).width + (cjk || /^\s+$/u.test(part) ? gap : 0);
    }
    return;
  }
  let x = line.x;
  for (const part of parts) {
    ctx.fillText(part, x, y);
    x += ctx.measureText(part).width + (cjk || /^\s+$/u.test(part) ? gap : 0);
  }
}

function paintDecorations(
  ctx: CanvasRenderingContext2D,
  layout: CellTextLayout,
  metrics: FontMetrics,
  style: Readonly<CellStyle> | undefined,
  textColor: string,
): void {
  if (!style?.underline && !style?.strikethrough) return;
  const boxes: DecorationBox[] = [];
  for (const line of layout.lines) {
    ctx.font = font(layout.font);
    const currentMetrics = attributedLineMetrics(ctx, line, metrics);
    const naturalWidth = line.textWidth ?? ctx.measureText(line.text).width;
    const expanded =
      line.segments &&
      line.align === "justify" &&
      justificationParts(line.text).some((part) => part.expands);
    const width = expanded ? Math.max(naturalWidth, line.width) : naturalWidth;
    boxes.push({
      x: textOrigin(line, width),
      width,
      baselineY: lineBaseline(layout, currentMetrics, line),
      fontSize: layout.font.size,
      ...(style.underline ? { underline: style.underline } : {}),
      ...(style.strikethrough ? { strikethrough: true } : {}),
      color: textColor,
    });
  }
  paintSegmentDecorations(ctx, boxes);
}

/** Paints an already laid-out cell text run. The caller owns clipping and cell-origin translation. */
export function paintCellText(
  ctx: CanvasRenderingContext2D,
  layout: CellTextLayout,
  style: Readonly<CellStyle> | undefined,
  color: string,
  options?: { attributedBidiMode?: "dom" | "plain"; callerOwnsState?: boolean },
): void {
  if (layout.canvasBidiRequired) {
    // A live grid supplies the native logical-span overlay. Canvas-only consumers
    // retain the whole text with their previous single-family bidi path instead
    // of silently dropping it. Character-font fidelity is unavailable there.
    if (options?.attributedBidiMode === "dom") return;
    paintCellText(
      ctx,
      {
        ...layout,
        canvasBidiRequired: undefined,
        lines: layout.lines.map(({ text, x, y, width, align }) => ({ text, x, y, width, align })),
      },
      style,
      color,
      options?.callerOwnsState ? { callerOwnsState: true } : undefined,
    );
    return;
  }
  const needsSave = !options?.callerOwnsState;
  if (needsSave) ctx.save();
  const baseFont = font(layout.font);
  ctx.font = baseFont;
  const metrics = fontMetrics(ctx, layout.font.size, baseFont);
  const resolvedStyle = style
    ? { ...layout.resolvedBaseStyle, ...style }
    : layout.resolvedBaseStyle;
  const textColor = resolvedStyle?.textColor ?? color;
  ctx.fillStyle = textColor;
  ctx.textBaseline = "alphabetic";
  ctx.direction = layout.direction;
  ctx.translate(layout.x + layout.rotationX, layout.y + layout.rotationY);
  if (layout.angle) ctx.rotate((layout.angle * Math.PI) / 180);

  const allSegments = layout.lines.flatMap((line) => line.segments ?? []);
  const hasAttributedSegments = allSegments.length > 0;
  const hasAnySegUnderline = allSegments.some((segment) => segment.underline !== undefined);
  const hasAnySegStrike = allSegments.some((segment) => segment.strikethrough !== undefined);
  const hasAnySegScript = allSegments.some((segment) => segment.fontScript !== undefined);
  const fallbackUnderline =
    resolvedStyle?.underline && !layout.resolvedBaseStyle?.underline && !hasAnySegUnderline
      ? resolvedStyle.underline
      : undefined;
  const fallbackStrikethrough =
    resolvedStyle?.strikethrough && !layout.resolvedBaseStyle?.strikethrough && !hasAnySegStrike
      ? (true as const)
      : undefined;
  const fallbackScript =
    resolvedStyle?.fontScript && !layout.resolvedBaseStyle?.fontScript && !hasAnySegScript
      ? resolvedStyle.fontScript
      : undefined;
  const globalScript = resolvedStyle?.fontScript;
  const perSegmentScript =
    hasAttributedSegments &&
    allSegments.some((segment) => (segment.fontScript ?? fallbackScript) !== globalScript);
  if (!perSegmentScript) {
    const scriptOffset = getScriptShift(globalScript, layout.font.size);
    if (scriptOffset) ctx.translate(0, scriptOffset);
  }

  const defaults: SegmentRenderDefaults = {
    baseColor: textColor,
    perSegmentScript,
    ...(fallbackUnderline !== undefined ? { fallbackUnderline } : {}),
    ...(fallbackStrikethrough ? { fallbackStrikethrough } : {}),
    ...(fallbackScript !== undefined ? { fallbackScript } : {}),
  };

  let stateDirty = false;
  const attributedDecorationBoxes: DecorationBox[] = [];
  const plainLines: CellTextLine[] = [];
  for (const line of layout.lines) {
    if (line.segments) {
      attributedDecorationBoxes.push(...paintAttributedLine(ctx, layout, metrics, line, defaults));
      stateDirty = true;
      continue;
    }
    if (stateDirty) {
      ctx.font = baseFont;
      ctx.fillStyle = textColor;
      ctx.direction = layout.direction;
      stateDirty = false;
    }
    ctx.textAlign = line.align === "justify" ? "left" : line.align;
    if (line.align === "justify") paintJustifiedLine(ctx, layout, metrics, line, layout.direction);
    else {
      const x =
        line.align === "center"
          ? line.x + line.width / 2
          : line.align === "right"
            ? line.x + line.width
            : line.x;
      ctx.fillText(line.text, x, baseline(layout, metrics, line.y));
    }
    plainLines.push(line);
  }

  if (attributedDecorationBoxes.length) {
    paintSegmentDecorations(ctx, attributedDecorationBoxes);
  }
  if (plainLines.length && (resolvedStyle?.underline || resolvedStyle?.strikethrough)) {
    if (stateDirty) ctx.font = baseFont;
    paintDecorations(ctx, { ...layout, lines: plainLines }, metrics, resolvedStyle, textColor);
  }
  if (needsSave) ctx.restore();
}
