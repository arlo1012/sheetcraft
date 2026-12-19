import {
  DEFAULT_CELL_FONT_FAMILY,
  DEFAULT_CELL_FONT_SIZE,
  type CellStyle,
} from "@sheetcraft/core/style";
import type { FormulaValue } from "@sheetcraft/core/formula";
import { formatComputedValueForDisplay } from "@sheetcraft/core/input";
import { type CellTextDocument } from "@sheetcraft/core/text-font-runs";
import { resolveThemeFontFamily, type WorkbookTheme } from "@sheetcraft/core/workbook-theme";
import {
  DEFAULT_COLUMN_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_ROW_HEIGHT,
  type CellAddress,
  type Cell,
} from "@sheetcraft/core/workbook";
import {
  getCellTextGraphemes,
  isCellTextCjkGrapheme,
  splitCellTextLines,
  type TextMeasurer,
} from "./text-layout.js";
import {
  getAttributedTextLineHeight,
  getAttributedTextLayoutLineHeights,
  splitAttributedTextLines,
  type AttributedTextLayoutOptions,
  type AutoRowHeightFont,
} from "./attributed-text-layout.js";

export type { AutoRowHeightFont } from "./attributed-text-layout.js";
export type { TextMeasurer } from "./text-layout.js";

export const WRAPPED_CELL_HORIZONTAL_PADDING = 10;
export const WRAPPED_CELL_VERTICAL_PADDING = 4;
export const WRAPPED_CELL_GRIDLINE_WIDTH = 1;
export const WRAPPED_CELL_LINE_HEIGHT = 1.25;

const NORMAL_STYLE_FONT: AutoRowHeightFont = {
  family: DEFAULT_CELL_FONT_FAMILY,
  size: DEFAULT_CELL_FONT_SIZE,
  weight: 400,
  italic: false,
};

export type AutoRowHeightInput = {
  cells: ReadonlyMap<string, Readonly<Cell>>;
  /**
   * Resolves the current computed value without making sheet-engine evaluate
   * formula expressions or depend on a particular cell-content representation.
   */
  getComputedValue: (address: CellAddress, cell: Readonly<Cell>) => FormulaValue;
  /**
   * Formats a computed value for measuring. This lets runtime adapters use the
   * same presentation text as their rendered cell layer.
   */
  formatValue?: (address: CellAddress, cell: Readonly<Cell>, value: FormulaValue) => string;
  /** Return the displayed text and runs, or null when the current value fits the row floor. */
  formatPresentation?: (
    address: CellAddress,
    cell: Readonly<Cell>,
    value: FormulaValue,
  ) => CellTextDocument | null;
  /** Display-only table/theme/rule formatting, without changing stored cells. */
  getCellStyle?: (address: CellAddress, cell: Readonly<Cell>) => Readonly<CellStyle> | undefined;
  columnWidths: ReadonlyMap<number, number>;
  /** Width used by columns without a stored manual dimension. */
  defaultColumnWidth?: number;
  /** Height floor used by rows without a stored manual dimension. */
  defaultRowHeight?: number;
  rowCount: number;
  columnCount: number;
  defaultFontFamily?: string;
  measurementVersion?: number;
  theme?: WorkbookTheme;
};

export type AutoRowHeightDelta = {
  changedCells?: readonly CellAddress[];
  changedColumns?: readonly number[];
  full?: boolean;
};

export type AutoRowHeightCalculator = {
  reconcile: (input: AutoRowHeightInput) => ReadonlyMap<number, number>;
  reconcileIncremental: (
    input: AutoRowHeightInput,
    delta: AutoRowHeightDelta,
  ) => Map<number, number>;
  clear: () => void;
};

type CachedCellHeight = {
  fingerprint: string;
  height: number;
};

type AutoRowHeightConfigSnapshot = {
  defaultFontFamily: string;
  defaultRowHeight: number;
  defaultColumnWidth: number;
  measurementVersion: number;
  themeFontKey: string;
  rowCount: number;
  columnCount: number;
  columnWidths: Map<number, number>;
};

function parseCellKey(key: string): { row: number; column: number } | null {
  const separator = key.indexOf(":");
  if (separator < 1) {
    return null;
  }
  const row = Number(key.slice(0, separator));
  const column = Number(key.slice(separator + 1));
  return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : null;
}

function getThemeFontKey(theme: WorkbookTheme | undefined): string {
  if (!theme) return "";
  return JSON.stringify({
    headingFont: theme.headingFont,
    bodyFont: theme.bodyFont,
    fonts: theme.fonts
      ? {
          headingEastAsia: theme.fonts.headingEastAsia,
          bodyEastAsia: theme.fonts.bodyEastAsia,
        }
      : undefined,
  });
}

function getCellFont(
  style: Readonly<CellStyle> | undefined,
  defaultFontFamily: string,
  theme?: WorkbookTheme,
): AutoRowHeightFont {
  return {
    family:
      (style?.fontTheme && theme
        ? resolveThemeFontFamily(theme, style.fontTheme)
        : style?.fontFamily) ?? defaultFontFamily,
    size: style?.fontSize ?? DEFAULT_CELL_FONT_SIZE,
    weight: style?.bold ? 700 : 400,
    italic: Boolean(style?.italic),
  };
}

export function measureWrappedCellHeight(
  value: string | CellTextDocument,
  columnWidth: number,
  font: AutoRowHeightFont,
  measurer: TextMeasurer,
  wrapText = true,
  defaultRowHeight = DEFAULT_ROW_HEIGHT,
): number {
  const textDocument = typeof value === "string" ? { text: value } : value;
  const { text } = textDocument;
  if (!text) {
    return defaultRowHeight;
  }
  const availableWidth = Math.max(
    1,
    columnWidth - WRAPPED_CELL_HORIZONTAL_PADDING - WRAPPED_CELL_GRIDLINE_WIDTH,
  );
  if (textDocument.fontRuns?.length || measurer.measureMetrics) {
    return measureAttributedCellHeight(
      textDocument,
      availableWidth,
      undefined,
      font,
      measurer,
      wrapText,
      defaultRowHeight,
    );
  }
  const lineCount = Math.min(
    splitCellTextLines(text, availableWidth, font, measurer, wrapText).length,
    getMaximumLineCount(font),
  );
  return getHeightForLineCount(lineCount, font, defaultRowHeight);
}

function getMaximumLineCount(font: AutoRowHeightFont): number {
  return Math.max(
    1,
    Math.ceil(
      (MAX_ROW_HEIGHT - WRAPPED_CELL_VERTICAL_PADDING - WRAPPED_CELL_GRIDLINE_WIDTH) /
        (font.size * WRAPPED_CELL_LINE_HEIGHT),
    ),
  );
}

function getHeightForLineCount(
  lineCount: number,
  font: AutoRowHeightFont,
  defaultRowHeight: number,
): number {
  return Math.min(
    MAX_ROW_HEIGHT,
    Math.max(
      defaultRowHeight,
      Math.ceil(
        lineCount * font.size * WRAPPED_CELL_LINE_HEIGHT +
          WRAPPED_CELL_VERTICAL_PADDING +
          WRAPPED_CELL_GRIDLINE_WIDTH,
      ),
    ),
  );
}

function getAvailableTextWidth(
  columnWidth: number,
  style: Readonly<CellStyle> | undefined,
  measurer: TextMeasurer,
): number {
  const horizontalAlign = style?.horizontalAlign;
  const indent = style?.indent ?? 0;
  // OOXML defines indentation in units of three spaces of the Normal style,
  // independently of the formatted cell's font.
  let indentAllowance = 0;
  if (
    indent > 0 &&
    (horizontalAlign === "distributed" || horizontalAlign === "left" || horizontalAlign === "right")
  ) {
    const indentWidth = measurer.measure("   ", NORMAL_STYLE_FONT) * indent;
    indentAllowance = horizontalAlign === "distributed" ? indentWidth * 2 : indentWidth;
  }
  return Math.max(
    1,
    columnWidth - WRAPPED_CELL_HORIZONTAL_PADDING - WRAPPED_CELL_GRIDLINE_WIDTH - indentAllowance,
  );
}

function hasExplicitLineBreak(text: string): boolean {
  return /[\r\n]/u.test(text);
}

function shouldWrapText(style: Readonly<CellStyle> | undefined, text: string): boolean {
  const wraps =
    Boolean(style?.wrapText) ||
    style?.horizontalAlign === "justify" ||
    style?.horizontalAlign === "distributed";
  // Excel does not shrink a cell that already has a multiline alignment.
  // Explicit line breaks still form paragraphs when neither alignment wraps.
  if (wraps) return true;
  if (style?.shrinkToFit && !hasExplicitLineBreak(text)) return false;
  return false;
}

function getSingleLineAvailableTextWidth(
  columnWidth: number,
  style: Readonly<CellStyle> | undefined,
  measurer: TextMeasurer,
): number {
  const horizontalAlign = style?.horizontalAlign;
  const indentUnits = style?.indent ?? 0;
  const indent =
    indentUnits > 0 && (horizontalAlign === "left" || horizontalAlign === "right")
      ? indentUnits * measurer.measure("   ", NORMAL_STYLE_FONT)
      : 0;
  const isCentered = horizontalAlign === "center" || horizontalAlign === "centerContinuous";
  return Math.max(1, columnWidth - WRAPPED_CELL_GRIDLINE_WIDTH - (isCentered ? 10 : 5) - indent);
}

function getShrinkToFitFont(
  textDocument: CellTextDocument,
  columnWidth: number,
  style: Readonly<CellStyle> | undefined,
  font: AutoRowHeightFont,
  measurer: TextMeasurer,
  wraps: boolean,
  theme?: WorkbookTheme,
): AutoRowHeightFont {
  const { text } = textDocument;
  const textRotation = style?.textRotation;
  if (
    !style?.shrinkToFit ||
    wraps ||
    hasExplicitLineBreak(text) ||
    textRotation === "vertical" ||
    style?.horizontalAlign === "fill"
  ) {
    return font;
  }
  const radians = typeof textRotation === "number" ? (Math.abs(textRotation) * Math.PI) / 180 : 0;
  const layoutOptions: AttributedTextLayoutOptions | undefined =
    style || theme ? { baseStyle: style, theme } : undefined;
  const naturalLine =
    textDocument.fontRuns?.length || measurer.measureMetrics || style?.fontScript
      ? splitAttributedTextLines(textDocument, Infinity, font, measurer, false, layoutOptions)[0]
      : undefined;
  const naturalWidth = naturalLine?.width ?? measurer.measure(text, font);
  const naturalHeight = naturalLine
    ? getAttributedTextLineHeight(naturalLine, font, WRAPPED_CELL_LINE_HEIGHT)
    : font.size * WRAPPED_CELL_LINE_HEIGHT;
  const rotatedWidth =
    naturalWidth * Math.abs(Math.cos(radians)) + naturalHeight * Math.abs(Math.sin(radians));
  const availableWidth = getSingleLineAvailableTextWidth(columnWidth, style, measurer);
  const factor = rotatedWidth > 0 ? Math.min(1, availableWidth / rotatedWidth) : 1;
  if (factor >= 1) return font;
  return {
    ...font,
    size: Math.max(1, font.size * factor),
    scale: (font.scale ?? 1) * factor,
  };
}

function measureCellHeight(
  textDocument: CellTextDocument,
  columnWidth: number,
  style: Readonly<CellStyle> | undefined,
  font: AutoRowHeightFont,
  measurer: TextMeasurer,
  defaultRowHeight: number,
  theme?: WorkbookTheme,
): number {
  const { text } = textDocument;
  const availableWidth = getAvailableTextWidth(columnWidth, style, measurer);
  const wraps = shouldWrapText(style, text);
  const measuredFont = getShrinkToFitFont(
    textDocument,
    columnWidth,
    style,
    font,
    measurer,
    wraps,
    theme,
  );
  if (textDocument.fontRuns?.length || measurer.measureMetrics || style?.fontScript) {
    return measureAttributedCellHeight(
      textDocument,
      availableWidth,
      style,
      measuredFont,
      measurer,
      wraps,
      defaultRowHeight,
      theme,
    );
  }
  const lines = splitCellTextLines(text, availableWidth, measuredFont, measurer, wraps);
  const textRotation = style?.textRotation;
  if (textRotation === "vertical") {
    const graphemeCount = text
      .replace(/\r\n?/gu, "\n")
      .split("\n")
      .reduce((maximum, paragraph) => Math.max(maximum, getCellTextGraphemes(paragraph).length), 1);
    return getHeightForLineCount(
      Math.min(graphemeCount, getMaximumLineCount(measuredFont)),
      measuredFont,
      defaultRowHeight,
    );
  }
  if (typeof textRotation === "number" && textRotation !== 0) {
    const radians = (Math.abs(textRotation) * Math.PI) / 180;
    const textWidth = wraps ? availableWidth : Math.max(0, ...lines.map((line) => line.width));
    const textHeight =
      Math.min(lines.length, getMaximumLineCount(measuredFont)) *
      measuredFont.size *
      WRAPPED_CELL_LINE_HEIGHT;
    const rotatedHeight = textWidth * Math.sin(radians) + textHeight * Math.cos(radians);
    return Math.min(
      MAX_ROW_HEIGHT,
      Math.max(
        defaultRowHeight,
        Math.ceil(rotatedHeight + WRAPPED_CELL_VERTICAL_PADDING + WRAPPED_CELL_GRIDLINE_WIDTH),
      ),
    );
  }
  return getHeightForLineCount(
    Math.min(lines.length, getMaximumLineCount(measuredFont)),
    measuredFont,
    defaultRowHeight,
  );
}

function getHeightForTextExtent(height: number, defaultRowHeight: number): number {
  return Math.min(
    MAX_ROW_HEIGHT,
    Math.max(
      defaultRowHeight,
      Math.ceil(height + WRAPPED_CELL_VERTICAL_PADDING + WRAPPED_CELL_GRIDLINE_WIDTH),
    ),
  );
}

function getAttributedStackedHeight(
  textDocument: CellTextDocument,
  font: AutoRowHeightFont,
  measurer: TextMeasurer,
  defaultRowHeight: number,
  layoutOptions?: AttributedTextLayoutOptions,
): number {
  let maximum = font.size * WRAPPED_CELL_LINE_HEIGHT;
  for (const paragraph of splitAttributedTextLines(
    textDocument,
    Infinity,
    font,
    measurer,
    false,
    layoutOptions,
  )) {
    let offset = paragraph.start;
    let segmentIndex = 0;
    let height = 0;
    for (const grapheme of getCellTextGraphemes(paragraph.text)) {
      while (
        paragraph.segments[segmentIndex]?.end !== undefined &&
        paragraph.segments[segmentIndex]!.end <= offset
      )
        segmentIndex++;
      const graphemeFont = paragraph.segments[segmentIndex]?.font ?? font;
      const metrics = measurer.measureMetrics?.(grapheme, graphemeFont);
      height += getAttributedTextLineHeight(metrics ?? {}, graphemeFont, WRAPPED_CELL_LINE_HEIGHT);
      offset += grapheme.length;
      if (height >= MAX_ROW_HEIGHT) break;
    }
    maximum = Math.max(maximum, height);
    if (maximum >= MAX_ROW_HEIGHT) break;
  }
  return getHeightForTextExtent(maximum, defaultRowHeight);
}

function measureAttributedCellHeight(
  textDocument: CellTextDocument,
  availableWidth: number,
  style: Readonly<CellStyle> | undefined,
  font: AutoRowHeightFont,
  measurer: TextMeasurer,
  wraps: boolean,
  defaultRowHeight: number,
  theme?: WorkbookTheme,
): number {
  const layoutOptions: AttributedTextLayoutOptions | undefined =
    style || theme ? { baseStyle: style, theme } : undefined;
  if (style?.textRotation === "vertical")
    return getAttributedStackedHeight(
      textDocument,
      font,
      measurer,
      defaultRowHeight,
      layoutOptions,
    );
  const lines = splitAttributedTextLines(
    textDocument,
    availableWidth,
    font,
    measurer,
    wraps,
    layoutOptions,
  );
  const heights = getAttributedTextLayoutLineHeights(
    textDocument,
    lines,
    font,
    WRAPPED_CELL_LINE_HEIGHT,
    style?.textDirection,
    layoutOptions,
  );
  const textHeight = heights.reduce(
    (height, lineHeight) => Math.min(MAX_ROW_HEIGHT, height + lineHeight),
    0,
  );
  const rotation = style?.textRotation;
  if (typeof rotation === "number" && rotation !== 0) {
    const radians = (Math.abs(rotation) * Math.PI) / 180;
    const textWidth = wraps ? availableWidth : Math.max(0, ...lines.map((line) => line.width));
    return getHeightForTextExtent(
      textWidth * Math.sin(radians) + textHeight * Math.cos(radians),
      defaultRowHeight,
    );
  }
  return getHeightForTextExtent(textHeight, defaultRowHeight);
}

function buildCellHeightCacheKey(
  text: string,
  fontRuns: CellTextDocument["fontRuns"],
  columnWidth: number | undefined,
  font: AutoRowHeightFont,
  style: Readonly<CellStyle> | undefined,
  measurementVersion: number,
  defaultRowHeight: number,
  themeFontKey: string,
): string {
  const runsKey = fontRuns?.length ? JSON.stringify(fontRuns) : "";
  return [
    measurementVersion,
    defaultRowHeight,
    columnWidth ?? "",
    `${font.family.length}:${font.family}`,
    font.size,
    font.weight,
    font.italic ? 1 : 0,
    font.scale ?? "",
    style?.fontSize ?? "",
    style?.wrapText ? 1 : 0,
    style?.fontScript ?? "",
    style?.horizontalAlign ?? "",
    style?.indent ?? "",
    style?.shrinkToFit ? 1 : 0,
    style?.textRotation ?? "",
    style?.textDirection ?? "",
    `${themeFontKey.length}:${themeFontKey}`,
    `${runsKey.length}:${runsKey}`,
    text,
  ].join("\0");
}

function normalizeAutoRowHeightConfig(
  input: AutoRowHeightInput,
): Omit<AutoRowHeightConfigSnapshot, "columnWidths"> {
  return {
    defaultFontFamily: input.defaultFontFamily ?? DEFAULT_CELL_FONT_FAMILY,
    defaultRowHeight: input.defaultRowHeight ?? DEFAULT_ROW_HEIGHT,
    defaultColumnWidth: input.defaultColumnWidth ?? DEFAULT_COLUMN_WIDTH,
    measurementVersion: input.measurementVersion ?? 0,
    themeFontKey: getThemeFontKey(input.theme),
    rowCount: input.rowCount,
    columnCount: input.columnCount,
  };
}

function hasGlobalConfigChanged(
  lastConfig: AutoRowHeightConfigSnapshot,
  input: AutoRowHeightInput,
  changedColumns: readonly number[] | undefined,
): boolean {
  const next = normalizeAutoRowHeightConfig(input);
  if (
    lastConfig.defaultFontFamily !== next.defaultFontFamily ||
    lastConfig.defaultRowHeight !== next.defaultRowHeight ||
    lastConfig.defaultColumnWidth !== next.defaultColumnWidth ||
    lastConfig.measurementVersion !== next.measurementVersion ||
    lastConfig.themeFontKey !== next.themeFontKey ||
    lastConfig.rowCount !== next.rowCount ||
    lastConfig.columnCount !== next.columnCount
  ) {
    return true;
  }

  const changedColSet = new Set(changedColumns ?? []);
  for (const [col, prevWidth] of lastConfig.columnWidths) {
    if (changedColSet.has(col)) continue;
    if ((input.columnWidths.get(col) ?? next.defaultColumnWidth) !== prevWidth) {
      return true;
    }
  }
  for (const [col, nextWidth] of input.columnWidths) {
    if (changedColSet.has(col)) continue;
    if ((lastConfig.columnWidths.get(col) ?? lastConfig.defaultColumnWidth) !== nextWidth) {
      return true;
    }
  }
  return false;
}

function measureEligibleCellHeight(
  key: string,
  address: CellAddress,
  cell: Readonly<Cell>,
  input: AutoRowHeightInput,
  config: Omit<AutoRowHeightConfigSnapshot, "columnWidths">,
  measurer: TextMeasurer,
  cellHeights: Map<string, CachedCellHeight>,
): number | null {
  if (cell.content?.kind === "image") return null;
  const value = input.getComputedValue(address, cell);
  const presentation = input.formatPresentation?.(address, cell, value);
  if (presentation === null) return null;
  const textDocument =
    presentation ??
    (() => {
      const text =
        input.formatValue?.(address, cell, value) ?? formatComputedValueForDisplay(value);
      return {
        text,
        ...(!input.formatValue &&
        cell.content?.kind === "literal" &&
        typeof cell.content.value === "string" &&
        cell.content.value === value &&
        text === value &&
        cell.content.fontRuns?.length
          ? { fontRuns: cell.content.fontRuns }
          : {}),
      };
    })();
  const { text } = textDocument;
  if (!text) return null;

  const style = input.getCellStyle?.(address, cell) ?? cell.style;
  const wrapText = shouldWrapText(style, text);
  const hasLineBreak = hasExplicitLineBreak(text);
  const hasTextRotation = style?.textRotation !== undefined && style.textRotation !== 0;
  const hasFontRuns = Boolean(textDocument.fontRuns?.length);
  const fontSize = style?.fontSize ?? DEFAULT_CELL_FONT_SIZE;
  const singleLineFitsDefault =
    Math.ceil(
      fontSize * WRAPPED_CELL_LINE_HEIGHT +
        WRAPPED_CELL_VERTICAL_PADDING +
        WRAPPED_CELL_GRIDLINE_WIDTH,
    ) <= config.defaultRowHeight;
  if (!wrapText && !hasLineBreak && !hasTextRotation && !hasFontRuns && singleLineFitsDefault) {
    return null;
  }

  const needsColumnWidth = wrapText || hasTextRotation || Boolean(style?.shrinkToFit);
  const columnWidth = input.columnWidths.get(address.column) ?? config.defaultColumnWidth;
  const font = getCellFont(style, config.defaultFontFamily, input.theme);
  const fingerprint = buildCellHeightCacheKey(
    text,
    textDocument.fontRuns,
    needsColumnWidth ? columnWidth : undefined,
    font,
    style,
    config.measurementVersion,
    config.defaultRowHeight,
    config.themeFontKey,
  );
  const cached = cellHeights.get(key);
  const height =
    cached?.fingerprint === fingerprint
      ? cached.height
      : measureCellHeight(
          textDocument,
          columnWidth,
          style,
          font,
          measurer,
          config.defaultRowHeight,
          input.theme,
        );
  if (!cached || cached.fingerprint !== fingerprint) {
    cellHeights.set(key, { fingerprint, height });
  }
  return height;
}

export function createAutoRowHeightCalculator(measurer: TextMeasurer): AutoRowHeightCalculator {
  const cellHeights = new Map<string, CachedCellHeight>();
  const rowTallCells = new Map<number, Map<string, number>>();
  const columnCells = new Map<number, Set<string>>();
  const rowHeights = new Map<number, number>();
  let lastConfig: AutoRowHeightConfigSnapshot | null = null;

  const addColumnCell = (column: number, key: string): void => {
    let set = columnCells.get(column);
    if (!set) {
      set = new Set();
      columnCells.set(column, set);
    }
    set.add(key);
  };

  const setTallCell = (row: number, key: string, height: number): void => {
    let map = rowTallCells.get(row);
    if (!map) {
      map = new Map();
      rowTallCells.set(row, map);
    }
    map.set(key, height);
  };

  const removeCellIndices = (key: string, row: number, column: number): void => {
    cellHeights.delete(key);
    const colSet = columnCells.get(column);
    if (colSet) {
      colSet.delete(key);
      if (colSet.size === 0) columnCells.delete(column);
    }
    const rowMap = rowTallCells.get(row);
    if (rowMap) {
      rowMap.delete(key);
      if (rowMap.size === 0) rowTallCells.delete(row);
    }
  };

  const recomputeRowHeight = (row: number): void => {
    const rowMap = rowTallCells.get(row);
    if (!rowMap || rowMap.size === 0) {
      rowHeights.delete(row);
      return;
    }
    let maxHeight = 0;
    for (const height of rowMap.values()) {
      if (height > maxHeight) maxHeight = height;
    }
    rowHeights.set(row, maxHeight);
  };

  const reconcileFull = (input: AutoRowHeightInput): Map<number, number> => {
    const currentCellKeys = new Set<string>();
    const config = normalizeAutoRowHeightConfig(input);
    rowTallCells.clear();
    columnCells.clear();
    rowHeights.clear();

    for (const [key, cell] of input.cells) {
      const address = parseCellKey(key);
      if (
        !address ||
        address.row < 0 ||
        address.row >= input.rowCount ||
        address.column < 0 ||
        address.column >= input.columnCount
      ) {
        continue;
      }
      const height = measureEligibleCellHeight(
        key,
        address,
        cell,
        input,
        config,
        measurer,
        cellHeights,
      );
      if (height === null) continue;

      currentCellKeys.add(key);
      addColumnCell(address.column, key);
      if (height > config.defaultRowHeight) {
        setTallCell(address.row, key, height);
        rowHeights.set(address.row, Math.max(rowHeights.get(address.row) ?? 0, height));
      }
    }

    for (const key of cellHeights.keys()) {
      if (!currentCellKeys.has(key)) {
        cellHeights.delete(key);
      }
    }
    lastConfig = {
      ...config,
      columnWidths: new Map(input.columnWidths),
    };
    return new Map(rowHeights);
  };

  return {
    reconcile(input) {
      return reconcileFull(input);
    },
    reconcileIncremental(input, delta) {
      if (
        !lastConfig ||
        delta.full ||
        hasGlobalConfigChanged(lastConfig, input, delta.changedColumns)
      ) {
        return reconcileFull(input);
      }

      const config = normalizeAutoRowHeightConfig(input);
      const keysToUpdate = new Set<string>();
      for (const address of delta.changedCells ?? []) {
        keysToUpdate.add(`${address.row}:${address.column}`);
      }
      for (const col of delta.changedColumns ?? []) {
        const indexed = columnCells.get(col);
        if (!indexed) continue;
        for (const key of indexed) {
          keysToUpdate.add(key);
        }
      }

      const touchedRows = new Set<number>();
      for (const key of keysToUpdate) {
        const address = parseCellKey(key);
        if (!address) continue;
        const cell = input.cells.get(key);
        const inBounds =
          address.row >= 0 &&
          address.row < input.rowCount &&
          address.column >= 0 &&
          address.column < input.columnCount;
        if (!cell || !inBounds) {
          removeCellIndices(key, address.row, address.column);
          touchedRows.add(address.row);
          continue;
        }
        const height = measureEligibleCellHeight(
          key,
          address,
          cell,
          input,
          config,
          measurer,
          cellHeights,
        );
        if (height === null) {
          removeCellIndices(key, address.row, address.column);
          touchedRows.add(address.row);
          continue;
        }
        addColumnCell(address.column, key);
        if (height > config.defaultRowHeight) {
          setTallCell(address.row, key, height);
        } else {
          const rowMap = rowTallCells.get(address.row);
          if (rowMap) {
            rowMap.delete(key);
            if (rowMap.size === 0) rowTallCells.delete(address.row);
          }
        }
        touchedRows.add(address.row);
      }

      for (const row of touchedRows) {
        recomputeRowHeight(row);
      }
      for (const col of delta.changedColumns ?? []) {
        if (input.columnWidths.has(col)) {
          lastConfig.columnWidths.set(col, input.columnWidths.get(col)!);
        } else {
          lastConfig.columnWidths.delete(col);
        }
      }
      return new Map(rowHeights);
    },
    clear() {
      cellHeights.clear();
      rowTallCells.clear();
      columnCells.clear();
      rowHeights.clear();
      lastConfig = null;
    },
  };
}

export function createApproximateTextMeasurer(): TextMeasurer {
  return {
    measure(text, font) {
      let units = 0;
      for (const grapheme of getCellTextGraphemes(text)) {
        units += isCellTextCjkGrapheme(grapheme) ? 1 : /\s/u.test(grapheme) ? 0.33 : 0.56;
      }
      return units * font.size * (font.weight === 700 ? 1.05 : 1) * (font.italic ? 1.02 : 1);
    },
  };
}

export function mergeRowHeightOverrides(
  automatic: ReadonlyMap<number, number>,
  manual: ReadonlyMap<number, number>,
): Map<number, number> {
  return new Map([...automatic, ...manual]);
}
