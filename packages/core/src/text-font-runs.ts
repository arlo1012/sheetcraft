import type { CellTextFontRun, CellTextRunStyle } from "./formula/types.js";
import {
  normalizeCellStyle,
  normalizeFontFamily,
  type CellFontScript,
  type CellUnderlineStyle,
} from "./style.js";
import {
  normalizeThemeColorReference,
  type ThemeColorReference,
  type ThemeFontRole,
} from "./workbook-theme.js";

export type { CellTextFontRun, CellTextRunStyle } from "./formula/types.js";

export const CELL_TEXT_RUN_STYLE_KEYS = [
  "fontFamily",
  "fontTheme",
  "fontSize",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "fontScript",
  "textColor",
  "textColorTheme",
] as const satisfies readonly (keyof CellTextRunStyle)[];

const CELL_TEXT_RUN_STYLE_KEY_SET = new Set<string>(CELL_TEXT_RUN_STYLE_KEYS);
const CELL_TEXT_FONT_RUN_KEY_SET = new Set<string>(["start", "end", ...CELL_TEXT_RUN_STYLE_KEYS]);

export type CellTextDocument = Readonly<{
  text: string;
  fontRuns?: readonly CellTextFontRun[];
}>;

/** UTF-16 offsets may not split a Unicode scalar. Grapheme affinity belongs to the editor. */
export function isCellTextBoundary(text: string, offset: number): boolean {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return false;
  const previous = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return !(previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneCellTextRunStyle(style: CellTextRunStyle): CellTextRunStyle {
  return {
    ...(style.fontFamily !== undefined ? { fontFamily: style.fontFamily } : {}),
    ...(style.fontTheme !== undefined ? { fontTheme: style.fontTheme } : {}),
    ...(style.fontSize !== undefined ? { fontSize: style.fontSize } : {}),
    ...(style.bold !== undefined ? { bold: style.bold } : {}),
    ...(style.italic !== undefined ? { italic: style.italic } : {}),
    ...(style.underline !== undefined ? { underline: style.underline } : {}),
    ...(style.strikethrough !== undefined ? { strikethrough: style.strikethrough } : {}),
    ...(style.fontScript !== undefined ? { fontScript: style.fontScript } : {}),
    ...(style.textColor !== undefined ? { textColor: style.textColor } : {}),
    ...(style.textColorTheme !== undefined ? { textColorTheme: { ...style.textColorTheme } } : {}),
  };
}

function extractNormalizedRunStyle(source: Record<string, unknown>): CellTextRunStyle {
  const result: { -readonly [K in keyof CellTextRunStyle]?: CellTextRunStyle[K] } = {};
  if (source.fontFamily !== undefined) {
    result.fontFamily = normalizeFontFamily(source.fontFamily);
  }
  if (source.fontTheme !== undefined) {
    const normalized = normalizeCellStyle({ fontTheme: source.fontTheme as ThemeFontRole });
    if (normalized?.fontTheme === undefined) {
      throw new TypeError("Cell text run fontTheme is invalid.");
    }
    result.fontTheme = normalized.fontTheme;
  }
  if (source.fontSize !== undefined) {
    const normalized = normalizeCellStyle({ fontSize: source.fontSize as number });
    if (normalized?.fontSize === undefined) {
      throw new TypeError("Cell text run fontSize is invalid.");
    }
    result.fontSize = normalized.fontSize;
  }
  if (source.bold !== undefined) {
    if (typeof source.bold !== "boolean") {
      throw new TypeError("Cell text run bold must be a boolean.");
    }
    result.bold = source.bold;
  }
  if (source.italic !== undefined) {
    if (typeof source.italic !== "boolean") {
      throw new TypeError("Cell text run italic must be a boolean.");
    }
    result.italic = source.italic;
  }
  if (source.underline !== undefined) {
    if (source.underline === false) {
      result.underline = false;
    } else {
      const normalized = normalizeCellStyle({
        underline: source.underline as CellUnderlineStyle,
      });
      if (normalized?.underline === undefined) {
        throw new TypeError("Cell text run underline is invalid.");
      }
      result.underline = normalized.underline;
    }
  }
  if (source.strikethrough !== undefined) {
    if (typeof source.strikethrough !== "boolean") {
      throw new TypeError("Cell text run strikethrough must be a boolean.");
    }
    result.strikethrough = source.strikethrough;
  }
  if (source.fontScript !== undefined) {
    if (source.fontScript === false) {
      result.fontScript = false;
    } else {
      const normalized = normalizeCellStyle({
        fontScript: source.fontScript as CellFontScript,
      });
      if (normalized?.fontScript === undefined) {
        throw new TypeError("Cell text run fontScript is invalid.");
      }
      result.fontScript = normalized.fontScript;
    }
  }
  if (source.textColor !== undefined) {
    const normalized = normalizeCellStyle({ textColor: source.textColor as string });
    if (normalized?.textColor === undefined) {
      throw new TypeError("Cell text run textColor is invalid.");
    }
    result.textColor = normalized.textColor;
  }
  if (source.textColorTheme !== undefined) {
    result.textColorTheme = normalizeThemeColorReference(
      source.textColorTheme as ThemeColorReference,
    );
  }
  return result;
}

export function normalizeCellTextRunStyle(value: unknown): CellTextRunStyle {
  if (!isPlainRecord(value)) {
    throw new TypeError("Cell text run style must be a plain object.");
  }
  for (const key of Object.keys(value)) {
    if (!CELL_TEXT_RUN_STYLE_KEY_SET.has(key)) {
      throw new TypeError(`Unsupported cell text run style property "${key}".`);
    }
  }
  return extractNormalizedRunStyle(value);
}

function hasCellTextRunStyle(style: CellTextRunStyle): boolean {
  return CELL_TEXT_RUN_STYLE_KEYS.some((key) => style[key] !== undefined);
}

export function areCellTextRunStylesEqual(
  left: CellTextRunStyle | undefined,
  right: CellTextRunStyle | undefined,
): boolean {
  const normalizedLeft = left === undefined ? {} : normalizeCellTextRunStyle(left);
  const normalizedRight = right === undefined ? {} : normalizeCellTextRunStyle(right);
  return (
    normalizedLeft.fontFamily === normalizedRight.fontFamily &&
    normalizedLeft.fontTheme === normalizedRight.fontTheme &&
    normalizedLeft.fontSize === normalizedRight.fontSize &&
    normalizedLeft.bold === normalizedRight.bold &&
    normalizedLeft.italic === normalizedRight.italic &&
    normalizedLeft.underline === normalizedRight.underline &&
    normalizedLeft.strikethrough === normalizedRight.strikethrough &&
    normalizedLeft.fontScript === normalizedRight.fontScript &&
    normalizedLeft.textColor === normalizedRight.textColor &&
    normalizedLeft.textColorTheme?.slot === normalizedRight.textColorTheme?.slot &&
    normalizedLeft.textColorTheme?.tint === normalizedRight.textColorTheme?.tint
  );
}

function areNormalizedRunStylesEqual(left: CellTextRunStyle, right: CellTextRunStyle): boolean {
  return (
    left.fontFamily === right.fontFamily &&
    left.fontTheme === right.fontTheme &&
    left.fontSize === right.fontSize &&
    left.bold === right.bold &&
    left.italic === right.italic &&
    left.underline === right.underline &&
    left.strikethrough === right.strikethrough &&
    left.fontScript === right.fontScript &&
    left.textColor === right.textColor &&
    left.textColorTheme?.slot === right.textColorTheme?.slot &&
    left.textColorTheme?.tint === right.textColorTheme?.tint
  );
}

/** Validates without sorting or repairing invalid intervals; returns independent metadata. */
export function normalizeCellTextFontRuns(
  text: string,
  value: unknown,
): CellTextFontRun[] | undefined {
  if (typeof text !== "string") throw new TypeError("Font runs require text.");
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError("Cell font runs must be an array.");
  const result: CellTextFontRun[] = [];
  let previousEnd = 0;
  for (const item of value) {
    if (!isPlainRecord(item)) {
      throw new TypeError("Cell font runs must contain range objects.");
    }
    if (Object.keys(item).some((key) => !CELL_TEXT_FONT_RUN_KEY_SET.has(key))) {
      throw new TypeError("Cell font runs contain unsupported properties.");
    }
    const start = item.start;
    const end = item.end;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !isCellTextBoundary(text, start) ||
      !isCellTextBoundary(text, end) ||
      start >= end ||
      start < previousEnd
    ) {
      throw new RangeError(
        "Cell font runs must be ordered, non-overlapping UTF-16 scalar ranges within the text.",
      );
    }
    previousEnd = end;
    const style = extractNormalizedRunStyle(item);
    if (!hasCellTextRunStyle(style)) continue;
    const previous = result.at(-1);
    if (previous && previous.end === start && areNormalizedRunStylesEqual(previous, style)) {
      result[result.length - 1] = { start: previous.start, end, ...cloneCellTextRunStyle(style) };
    } else {
      result.push({ start, end, ...cloneCellTextRunStyle(style) });
    }
  }
  return result.length ? result : undefined;
}

export function cloneCellTextFontRuns(
  runs: readonly CellTextFontRun[] | undefined,
): CellTextFontRun[] | undefined {
  return runs?.length
    ? runs.map((run) => ({
        start: run.start,
        end: run.end,
        ...cloneCellTextRunStyle(run),
      }))
    : undefined;
}

export function areCellTextFontRunsEqual(
  left: readonly CellTextFontRun[] | undefined,
  right: readonly CellTextFontRun[] | undefined,
): boolean {
  return (
    (left?.length ?? 0) === (right?.length ?? 0) &&
    (left ?? []).every((run, index) => {
      const other = right?.[index];
      return (
        other !== undefined &&
        other.start === run.start &&
        other.end === run.end &&
        areNormalizedRunStylesEqual(
          extractNormalizedRunStyle(run as Record<string, unknown>),
          extractNormalizedRunStyle(other as Record<string, unknown>),
        )
      );
    })
  );
}

/** Returns an explicit run style override only; gaps and outer boundaries inherit the cell style. */
export function getCellTextRunStyleOverride(
  textDocument: CellTextDocument,
  offset: number,
  affinity: "backward" | "forward" = "backward",
): CellTextRunStyle | undefined {
  if (!isCellTextBoundary(textDocument.text, offset)) throw new RangeError("Invalid text offset.");
  const run = normalizeCellTextFontRuns(textDocument.text, textDocument.fontRuns)?.find((entry) =>
    affinity === "backward"
      ? entry.start < offset && offset <= entry.end
      : entry.start <= offset && offset < entry.end,
  );
  return run ? cloneCellTextRunStyle(run) : undefined;
}

/** Returns an explicit override only; gaps and outer boundaries inherit the cell font. */
export function getCellTextFontOverride(
  textDocument: CellTextDocument,
  offset: number,
  affinity: "backward" | "forward" = "backward",
): string | undefined {
  return getCellTextRunStyleOverride(textDocument, offset, affinity)?.fontFamily;
}

/** No insertionStyle means inherited style. Callers may explicitly supply their typing affinity. */
export function replaceCellTextRange(
  textDocument: CellTextDocument,
  start: number,
  end: number,
  insertion: string,
  insertionStyle?: CellTextRunStyle | string,
): CellTextDocument & { caret: number } {
  const runs = normalizeCellTextFontRuns(textDocument.text, textDocument.fontRuns) ?? [];
  if (
    !isCellTextBoundary(textDocument.text, start) ||
    !isCellTextBoundary(textDocument.text, end) ||
    start > end
  ) {
    throw new RangeError("Invalid text replacement range.");
  }
  if (typeof insertion !== "string") throw new TypeError("Inserted text must be a string.");
  const normalizedInsertionStyle =
    insertionStyle === undefined
      ? undefined
      : typeof insertionStyle === "string"
        ? { fontFamily: normalizeFontFamily(insertionStyle) }
        : normalizeCellTextRunStyle(insertionStyle);
  const text = textDocument.text.slice(0, start) + insertion + textDocument.text.slice(end);
  const delta = insertion.length - (end - start);
  const next: CellTextFontRun[] = [];
  for (const run of runs) {
    if (run.start < start) {
      next.push({ ...cloneCellTextRunStyle(run), start: run.start, end: Math.min(run.end, start) });
    }
  }
  if (
    insertion.length &&
    normalizedInsertionStyle &&
    hasCellTextRunStyle(normalizedInsertionStyle)
  ) {
    next.push({
      start,
      end: start + insertion.length,
      ...cloneCellTextRunStyle(normalizedInsertionStyle),
    });
  }
  for (const run of runs) {
    if (run.end > end) {
      next.push({
        ...cloneCellTextRunStyle(run),
        start: Math.max(run.start, end) + delta,
        end: run.end + delta,
      });
    }
  }
  const fontRuns = normalizeCellTextFontRuns(text, next);
  return { text, ...(fontRuns ? { fontRuns } : {}), caret: start + insertion.length };
}

export type CellTextStyleSegment = {
  start: number;
  end: number;
  text: string;
} & CellTextRunStyle;

/** Complete style segments, including inherited gaps; useful before rich display-text projection. */
export function getCellTextStyleSegments(textDocument: CellTextDocument): CellTextStyleSegment[] {
  const result: CellTextStyleSegment[] = [];
  let start = 0;
  for (const run of normalizeCellTextFontRuns(textDocument.text, textDocument.fontRuns) ?? []) {
    if (start < run.start) {
      result.push({ start, end: run.start, text: textDocument.text.slice(start, run.start) });
    }
    result.push({
      start: run.start,
      end: run.end,
      text: textDocument.text.slice(run.start, run.end),
      ...cloneCellTextRunStyle(run),
    });
    start = run.end;
  }
  if (start < textDocument.text.length) {
    result.push({ start, end: textDocument.text.length, text: textDocument.text.slice(start) });
  }
  return result;
}

/** Complete segments, including inherited gaps; useful before display-text projection. */
export function getCellTextFontSegments(textDocument: CellTextDocument): Array<{
  start: number;
  end: number;
  text: string;
  fontFamily?: string;
}> {
  const result: Array<{ start: number; end: number; text: string; fontFamily?: string }> = [];
  for (const segment of getCellTextStyleSegments(textDocument)) {
    const previous = result.at(-1);
    if (previous && previous.fontFamily === segment.fontFamily) {
      result[result.length - 1] = {
        start: previous.start,
        end: segment.end,
        text: previous.text + segment.text,
        ...(segment.fontFamily !== undefined ? { fontFamily: segment.fontFamily } : {}),
      };
    } else {
      result.push({
        start: segment.start,
        end: segment.end,
        text: segment.text,
        ...(segment.fontFamily !== undefined ? { fontFamily: segment.fontFamily } : {}),
      });
    }
  }
  return result;
}

/** Deterministic single-range plain edit. Ambiguous repeated text uses longest prefix first. */
export function replaceCellTextByDiff(
  textDocument: CellTextDocument,
  text: string,
  options: { inheritInsertionFont?: boolean } = {},
): CellTextDocument {
  if (text === textDocument.text) {
    const fontRuns = normalizeCellTextFontRuns(text, textDocument.fontRuns);
    return { text, ...(fontRuns ? { fontRuns } : {}) };
  }
  let start = 0;
  while (
    start < text.length &&
    start < textDocument.text.length &&
    text[start] === textDocument.text[start]
  ) {
    start++;
  }
  while (!isCellTextBoundary(text, start) || !isCellTextBoundary(textDocument.text, start)) start--;
  let suffix = 0;
  while (
    suffix < text.length - start &&
    suffix < textDocument.text.length - start &&
    text[text.length - 1 - suffix] === textDocument.text[textDocument.text.length - 1 - suffix]
  ) {
    suffix++;
  }
  while (
    !isCellTextBoundary(text, text.length - suffix) ||
    !isCellTextBoundary(textDocument.text, textDocument.text.length - suffix)
  ) {
    suffix--;
  }
  return replaceCellTextRange(
    textDocument,
    start,
    textDocument.text.length - suffix,
    text.slice(start, text.length - suffix),
    options.inheritInsertionFont
      ? getCellTextRunStyleOverride(
          textDocument,
          start,
          start === textDocument.text.length - suffix ? "backward" : "forward",
        )
      : undefined,
  );
}

/** Preserve only the source portion of a trimmed caption with an optional uniqueness suffix. */
export function normalizeCellTextCaption(
  textDocument: CellTextDocument,
  caption: string,
): CellTextDocument {
  const trimmed = textDocument.text.trim();
  if (!caption.startsWith(trimmed)) return { text: caption };
  const start = textDocument.text.length - textDocument.text.trimStart().length;
  let result = replaceCellTextRange(
    textDocument,
    start + trimmed.length,
    textDocument.text.length,
    "",
  );
  result = replaceCellTextRange(result, 0, start, "");
  return replaceCellTextRange(
    result,
    trimmed.length,
    trimmed.length,
    caption.slice(trimmed.length),
  );
}
