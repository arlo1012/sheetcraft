import { normalizeCellRange } from "./coordinates.js";
import {
  DEFAULT_CELL_HORIZONTAL_ALIGNMENT,
  DEFAULT_CELL_INDENT,
  DEFAULT_CELL_TEXT_DIRECTION,
  DEFAULT_CELL_TEXT_ROTATION,
  DEFAULT_CELL_VERTICAL_ALIGNMENT,
  MAX_CELL_STYLE_PATCH_CELLS,
  areCellFillGradientsEqual,
  areCellNumberFormatsEqual,
  cloneCellFillGradient,
  cloneCellNumberFormat,
  type CellFontScript,
  type CellFillGradient,
  type CellFillPatternStyle,
  type CellNumberFormat,
  type CellTextDirection,
  type CellTextRotation,
  type CellBorder,
  type CellStyle,
  type CellUnderlineStyle,
  type HorizontalCellAlignment,
  type VerticalCellAlignment,
} from "./style.js";
import { MergedCellRangeResolver } from "./merged-cells.js";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  getAxisBaseStyle,
  getEffectiveCellStyle,
  isCellAddressInBounds,
  type CellRange,
  type Sheet,
} from "./workbook.js";

export type StyleRangeKind = "sheet" | "rows" | "columns" | "cells";

/** Classifies a normalized or unnormalized range into sheet, whole-row, whole-column, or cell rectangle. */
export function classifyStyleRange(range: CellRange): StyleRangeKind {
  const normalized = normalizeCellRange(range);
  const wholeRows =
    normalized.start.column === 0 && normalized.end.column === MAX_SHEET_COLUMNS - 1;
  const wholeColumns = normalized.start.row === 0 && normalized.end.row === MAX_SHEET_ROWS - 1;
  if (wholeRows && wholeColumns) return "sheet";
  if (wholeRows) return "rows";
  if (wholeColumns) return "columns";
  return "cells";
}

export type ToggleStyleState = "on" | "off" | "mixed";

export type StyleValueState<Value> = {
  value: Value | undefined;
  mixed: boolean;
};

export type SelectionCellStyleState = {
  fontFamily: StyleValueState<string>;
  fontSize: StyleValueState<number>;
  bold: ToggleStyleState;
  italic: ToggleStyleState;
  underline: ToggleStyleState;
  underlineStyle: StyleValueState<CellUnderlineStyle>;
  strikethrough: ToggleStyleState;
  fontScript: StyleValueState<CellFontScript>;
  textColor: StyleValueState<string>;
  fillColor: StyleValueState<string>;
  fillPattern: StyleValueState<CellFillPatternStyle>;
  fillPatternColor: StyleValueState<string>;
  fillGradient: StyleValueState<CellFillGradient>;
  horizontalAlign: StyleValueState<HorizontalCellAlignment>;
  verticalAlign: StyleValueState<VerticalCellAlignment>;
  indent: StyleValueState<number>;
  shrinkToFit: ToggleStyleState;
  textDirection: StyleValueState<CellTextDirection>;
  textRotation: StyleValueState<CellTextRotation>;
  wrapText: ToggleStyleState;
  numberFormat: StyleValueState<CellNumberFormat>;
};

export type SelectionBorderState = {
  top: StyleValueState<CellBorder>;
  right: StyleValueState<CellBorder>;
  bottom: StyleValueState<CellBorder>;
  left: StyleValueState<CellBorder>;
  innerHorizontal: StyleValueState<CellBorder>;
  innerVertical: StyleValueState<CellBorder>;
  diagonalUp: StyleValueState<CellBorder>;
  diagonalDown: StyleValueState<CellBorder>;
};

type ValueAccumulator<Value> = {
  initialized: boolean;
  value: Value | undefined;
  mixed: boolean;
};

function addValue<Value>(
  accumulator: ValueAccumulator<Value>,
  value: Value | undefined,
  equals: (left: Value | undefined, right: Value | undefined) => boolean = Object.is,
): void {
  if (!accumulator.initialized) {
    accumulator.initialized = true;
    accumulator.value = value;
  } else if (!equals(accumulator.value, value)) {
    accumulator.mixed = true;
  }
}

function createAccumulator<Value>(): ValueAccumulator<Value> {
  return { initialized: false, value: undefined, mixed: false };
}

function areBordersEqual(left: CellBorder | undefined, right: CellBorder | undefined): boolean {
  return left?.style === right?.style && left?.color === right?.color;
}

function cloneBorder(border: CellBorder | undefined): CellBorder | undefined {
  return border && { ...border };
}

function toValueState<Value>(accumulator: ValueAccumulator<Value>): StyleValueState<Value> {
  return { value: accumulator.value, mixed: accumulator.mixed };
}

function toToggleState(accumulator: ValueAccumulator<true>): ToggleStyleState {
  if (accumulator.mixed) {
    return "mixed";
  }
  return accumulator.value ? "on" : "off";
}

function parseCellKey(key: string): { row: number; column: number } {
  const separator = key.indexOf(":");
  return {
    row: Number(key.slice(0, separator)),
    column: Number(key.slice(separator + 1)),
  };
}

export function createDefaultSelectionCellStyleState(): SelectionCellStyleState {
  return {
    fontFamily: { value: undefined, mixed: false },
    fontSize: { value: undefined, mixed: false },
    bold: "off",
    italic: "off",
    underline: "off",
    underlineStyle: { value: undefined, mixed: false },
    strikethrough: "off",
    fontScript: { value: undefined, mixed: false },
    textColor: { value: undefined, mixed: false },
    fillColor: { value: undefined, mixed: false },
    fillPattern: { value: undefined, mixed: false },
    fillPatternColor: { value: undefined, mixed: false },
    fillGradient: { value: undefined, mixed: false },
    horizontalAlign: { value: DEFAULT_CELL_HORIZONTAL_ALIGNMENT, mixed: false },
    verticalAlign: { value: DEFAULT_CELL_VERTICAL_ALIGNMENT, mixed: false },
    indent: { value: DEFAULT_CELL_INDENT, mixed: false },
    shrinkToFit: "off",
    textDirection: { value: DEFAULT_CELL_TEXT_DIRECTION, mixed: false },
    textRotation: { value: DEFAULT_CELL_TEXT_ROTATION, mixed: false },
    wrapText: "off",
    numberFormat: { value: undefined, mixed: false },
  };
}

export function getCellRangeSize(range: CellRange): number {
  const normalized = normalizeCellRange(range);
  return (
    (normalized.end.row - normalized.start.row + 1) *
    (normalized.end.column - normalized.start.column + 1)
  );
}

export function isCellStyleRangeSupported(range: CellRange): boolean {
  const normalized = normalizeCellRange(range);
  const kind = classifyStyleRange(normalized);
  if (kind === "sheet") return true;
  if (kind === "rows")
    return normalized.end.row - normalized.start.row + 1 <= MAX_CELL_STYLE_PATCH_CELLS;
  if (kind === "columns")
    return normalized.end.column - normalized.start.column + 1 <= MAX_CELL_STYLE_PATCH_CELLS;
  return getCellRangeSize(normalized) <= MAX_CELL_STYLE_PATCH_CELLS;
}

function createStyleStateCollector() {
  const fontFamily = createAccumulator<string>();
  const fontSize = createAccumulator<number>();
  const bold = createAccumulator<true>();
  const italic = createAccumulator<true>();
  const underline = createAccumulator<true>();
  const underlineStyle = createAccumulator<CellUnderlineStyle>();
  const strikethrough = createAccumulator<true>();
  const fontScript = createAccumulator<CellFontScript>();
  const textColor = createAccumulator<string>();
  const fillColor = createAccumulator<string>();
  const fillPattern = createAccumulator<CellFillPatternStyle>();
  const fillPatternColor = createAccumulator<string>();
  const fillGradient = createAccumulator<CellFillGradient>();
  const horizontalAlign = createAccumulator<HorizontalCellAlignment>();
  const verticalAlign = createAccumulator<VerticalCellAlignment>();
  const indent = createAccumulator<number>();
  const shrinkToFit = createAccumulator<true>();
  const textDirection = createAccumulator<CellTextDirection>();
  const textRotation = createAccumulator<CellTextRotation>();
  const wrapText = createAccumulator<true>();
  const numberFormat = createAccumulator<CellNumberFormat>();

  const addStyle = (style: Readonly<CellStyle> | undefined) => {
    addValue(fontFamily, style?.fontFamily);
    addValue(fontSize, style?.fontSize);
    addValue(bold, style?.bold);
    addValue(italic, style?.italic);
    addValue(underline, style?.underline ? true : undefined);
    addValue(underlineStyle, style?.underline);
    addValue(strikethrough, style?.strikethrough);
    addValue(fontScript, style?.fontScript);
    addValue(textColor, style?.textColor);
    addValue(fillColor, style?.fillColor);
    addValue(fillPattern, style?.fillPattern);
    addValue(fillPatternColor, style?.fillPatternColor);
    addValue(fillGradient, cloneCellFillGradient(style?.fillGradient), areCellFillGradientsEqual);
    addValue(horizontalAlign, style?.horizontalAlign ?? DEFAULT_CELL_HORIZONTAL_ALIGNMENT);
    addValue(verticalAlign, style?.verticalAlign ?? DEFAULT_CELL_VERTICAL_ALIGNMENT);
    addValue(indent, style?.indent ?? DEFAULT_CELL_INDENT);
    addValue(shrinkToFit, style?.shrinkToFit);
    addValue(textDirection, style?.textDirection ?? DEFAULT_CELL_TEXT_DIRECTION);
    addValue(textRotation, style?.textRotation ?? DEFAULT_CELL_TEXT_ROTATION);
    addValue(wrapText, style?.wrapText);
    addValue(numberFormat, cloneCellNumberFormat(style?.numberFormat), areCellNumberFormatsEqual);
  };

  const build = (): SelectionCellStyleState => ({
    fontFamily: toValueState(fontFamily),
    fontSize: toValueState(fontSize),
    bold: toToggleState(bold),
    italic: toToggleState(italic),
    underline: toToggleState(underline),
    underlineStyle: toValueState(underlineStyle),
    strikethrough: toToggleState(strikethrough),
    fontScript: toValueState(fontScript),
    textColor: toValueState(textColor),
    fillColor: toValueState(fillColor),
    fillPattern: toValueState(fillPattern),
    fillPatternColor: toValueState(fillPatternColor),
    fillGradient: toValueState(fillGradient),
    horizontalAlign: toValueState(horizontalAlign),
    verticalAlign: toValueState(verticalAlign),
    indent: toValueState(indent),
    shrinkToFit: toToggleState(shrinkToFit),
    textDirection: toValueState(textDirection),
    textRotation: toValueState(textRotation),
    wrapText: toToggleState(wrapText),
    numberFormat: toValueState(numberFormat),
  });

  return { addStyle, build };
}

function collectRangeCellStyles(
  sheet: Sheet,
  range: CellRange,
  addStyle: (style: Readonly<CellStyle> | undefined) => void,
): void {
  const normalized = normalizeCellRange(range);
  const kind = classifyStyleRange(normalized);
  const hasAxisOrDefault = Boolean(
    sheet.defaultStyle || sheet.rowStyles?.size || sheet.columnStyles?.size,
  );

  if (kind === "cells") {
    const rangeSize = getCellRangeSize(normalized);
    if (rangeSize <= sheet.cells.size && !hasAxisOrDefault) {
      for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
        for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
          addStyle(getEffectiveCellStyle(sheet, { row, column }));
        }
      }
      return;
    }
    if (rangeSize <= 256) {
      for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
        for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
          addStyle(getEffectiveCellStyle(sheet, { row, column }));
        }
      }
      return;
    }
    let materializedCellCount = 0;
    for (const [key, cell] of sheet.cells) {
      const address = parseCellKey(key);
      if (
        address.row < normalized.start.row ||
        address.row > normalized.end.row ||
        address.column < normalized.start.column ||
        address.column > normalized.end.column
      ) {
        continue;
      }
      materializedCellCount += 1;
      addStyle(
        cell.style !== undefined
          ? cell.style
          : cell.styleReset
            ? undefined
            : getAxisBaseStyle(sheet, address),
      );
    }
    if (materializedCellCount < rangeSize) {
      if (!hasAxisOrDefault) {
        addStyle(undefined);
        return;
      }
      let unstyledRowPresent = false;
      let unstyledColPresent = false;
      if (sheet.rowStyles?.size) {
        for (const [row, rowStyle] of sheet.rowStyles) {
          if (row < normalized.start.row || row > normalized.end.row) continue;
          addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...rowStyle } : rowStyle);
        }
        const rowSpan = normalized.end.row - normalized.start.row + 1;
        unstyledRowPresent =
          rowSpan > sheet.rowStyles.size ||
          [...sheet.rowStyles.keys()].filter(
            (r) => r >= normalized.start.row && r <= normalized.end.row,
          ).length < rowSpan;
      } else {
        unstyledRowPresent = true;
      }
      if (unstyledRowPresent && sheet.columnStyles?.size) {
        let styledColsInRange = 0;
        for (const [col, colStyle] of sheet.columnStyles) {
          if (col < normalized.start.column || col > normalized.end.column) continue;
          styledColsInRange += 1;
          addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...colStyle } : colStyle);
        }
        unstyledColPresent =
          styledColsInRange < normalized.end.column - normalized.start.column + 1;
      } else {
        unstyledColPresent = unstyledRowPresent;
      }
      if (unstyledRowPresent && unstyledColPresent) {
        addStyle(sheet.defaultStyle);
      }
    }
    return;
  }

  // Axis or whole-sheet ranges: visit materialized cells in range + sample unmaterialized layers sparsely.
  const materializedRowCounts = kind === "rows" ? new Map<number, number>() : undefined;
  const materializedColCounts = kind === "columns" ? new Map<number, number>() : undefined;
  let materializedCount = 0;
  for (const [key, cell] of sheet.cells) {
    const address = parseCellKey(key);
    if (
      address.row < normalized.start.row ||
      address.row > normalized.end.row ||
      address.column < normalized.start.column ||
      address.column > normalized.end.column
    ) {
      continue;
    }
    materializedCount += 1;
    if (materializedRowCounts) {
      materializedRowCounts.set(address.row, (materializedRowCounts.get(address.row) ?? 0) + 1);
    }
    if (materializedColCounts) {
      materializedColCounts.set(
        address.column,
        (materializedColCounts.get(address.column) ?? 0) + 1,
      );
    }
    addStyle(
      cell.style !== undefined
        ? cell.style
        : cell.styleReset
          ? undefined
          : getAxisBaseStyle(sheet, address),
    );
  }

  if (!hasAxisOrDefault) {
    const total = getCellRangeSize(normalized);
    if (materializedCount < total) addStyle(undefined);
    return;
  }

  if (kind === "sheet") {
    const rowStyleCount = sheet.rowStyles?.size ?? 0;
    const colStyleCount = sheet.columnStyles?.size ?? 0;
    if (sheet.rowStyles) {
      for (const rowStyle of sheet.rowStyles.values()) {
        addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...rowStyle } : rowStyle);
      }
    }
    if (rowStyleCount < MAX_SHEET_ROWS) {
      if (sheet.columnStyles) {
        for (const colStyle of sheet.columnStyles.values()) {
          addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...colStyle } : colStyle);
        }
      }
      if (colStyleCount < MAX_SHEET_COLUMNS) {
        addStyle(sheet.defaultStyle);
      }
    }
    return;
  }

  if (kind === "rows") {
    const rowSpan = normalized.end.row - normalized.start.row + 1;
    let styledRowCount = 0;
    const styledRowsInRange: Array<[number, CellStyle]> = [];
    if (sheet.rowStyles) {
      for (const [row, rowStyle] of sheet.rowStyles) {
        if (row < normalized.start.row || row > normalized.end.row) continue;
        styledRowCount += 1;
        styledRowsInRange.push([row, rowStyle]);
        if ((materializedRowCounts?.get(row) ?? 0) < MAX_SHEET_COLUMNS) {
          addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...rowStyle } : rowStyle);
        }
      }
    }
    const anyUnstyledRow = styledRowCount < rowSpan;
    if (anyUnstyledRow) {
      if (sheet.columnStyles) {
        for (const colStyle of sheet.columnStyles.values()) {
          addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...colStyle } : colStyle);
        }
      }
      if ((sheet.columnStyles?.size ?? 0) < MAX_SHEET_COLUMNS) {
        addStyle(sheet.defaultStyle);
      }
    } else if (sheet.columnStyles?.size) {
      for (const [row, rowStyle] of styledRowsInRange) {
        for (const [col, colStyle] of sheet.columnStyles) {
          if (sheet.cells.has(`${row}:${col}`)) continue;
          addStyle({ ...sheet.defaultStyle, ...colStyle, ...rowStyle });
        }
      }
    }
    return;
  }

  // kind === "columns"
  const colSpan = normalized.end.column - normalized.start.column + 1;
  let styledColCount = 0;
  const styledColsInRange: Array<[number, CellStyle]> = [];
  if (sheet.columnStyles) {
    for (const [col, colStyle] of sheet.columnStyles) {
      if (col < normalized.start.column || col > normalized.end.column) continue;
      styledColCount += 1;
      styledColsInRange.push([col, colStyle]);
      if ((materializedColCounts?.get(col) ?? 0) < MAX_SHEET_ROWS) {
        addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...colStyle } : colStyle);
      }
    }
  }
  const anyUnstyledCol = styledColCount < colSpan;
  if (anyUnstyledCol) {
    if (sheet.rowStyles) {
      for (const rowStyle of sheet.rowStyles.values()) {
        addStyle(sheet.defaultStyle ? { ...sheet.defaultStyle, ...rowStyle } : rowStyle);
      }
    }
    if ((sheet.rowStyles?.size ?? 0) < MAX_SHEET_ROWS) {
      addStyle(sheet.defaultStyle);
    }
  } else if (sheet.rowStyles?.size) {
    for (const [col, colStyle] of styledColsInRange) {
      for (const [row, rowStyle] of sheet.rowStyles) {
        if (sheet.cells.has(`${row}:${col}`)) continue;
        addStyle({ ...sheet.defaultStyle, ...colStyle, ...rowStyle });
      }
    }
  }
}

export function getSelectionCellStyleState(
  sheet: Sheet,
  range: CellRange,
): SelectionCellStyleState {
  const collector = createStyleStateCollector();
  collectRangeCellStyles(sheet, range, collector.addStyle);
  return collector.build();
}

export function getMultiRangeSelectionCellStyleState(
  sheet: Sheet,
  ranges: readonly CellRange[],
): SelectionCellStyleState {
  if (ranges.length === 0) return createDefaultSelectionCellStyleState();
  if (ranges.length === 1) return getSelectionCellStyleState(sheet, ranges[0]!);
  const collector = createStyleStateCollector();
  for (const range of ranges) {
    collectRangeCellStyles(sheet, range, collector.addStyle);
  }
  return collector.build();
}

export function getSelectionBorderState(sheet: Sheet, range: CellRange): SelectionBorderState {
  const normalized = normalizeCellRange(range);
  const kind = classifyStyleRange(normalized);
  const mergeResolver = new MergedCellRangeResolver(sheet.mergedCells);
  const top = createAccumulator<CellBorder>();
  const right = createAccumulator<CellBorder>();
  const bottom = createAccumulator<CellBorder>();
  const left = createAccumulator<CellBorder>();
  const innerHorizontal = createAccumulator<CellBorder>();
  const innerVertical = createAccumulator<CellBorder>();
  const diagonalUp = createAccumulator<CellBorder>();
  const diagonalDown = createAccumulator<CellBorder>();
  const add = (accumulator: ValueAccumulator<CellBorder>, border: CellBorder | undefined) =>
    addValue(accumulator, cloneBorder(border), areBordersEqual);

  if (kind !== "cells") {
    // Sparse border sampling for whole-row, whole-column, and whole-sheet selections.
    const rowStyles = sheet.rowStyles;
    const colStyles = sheet.columnStyles;
    const def = sheet.defaultStyle;
    const sampleAxisStyle = (row: number, col: number): Readonly<CellStyle> | undefined => {
      const rStyle = rowStyles?.get(row);
      const cStyle = colStyles?.get(col);
      if (!def && !cStyle && !rStyle) return undefined;
      return { ...def, ...cStyle, ...rStyle };
    };
    const r0 = normalized.start.row;
    const r1 = normalized.end.row;
    const c0 = normalized.start.column;
    const c1 = normalized.end.column;
    const rowSpan = r1 - r0 + 1;
    const colSpan = c1 - c0 + 1;
    if (kind === "rows") {
      add(
        top,
        sampleAxisStyle(r0, c0)?.borderTop ??
          (r0 > 0 ? sampleAxisStyle(r0 - 1, c0)?.borderBottom : undefined),
      );
      add(
        bottom,
        sampleAxisStyle(r1, c0)?.borderBottom ??
          (r1 < MAX_SHEET_ROWS - 1 ? sampleAxisStyle(r1 + 1, c0)?.borderTop : undefined),
      );
      if (rowSpan > 1) {
        for (let r = r0; r < r1; r += 1) {
          add(
            innerHorizontal,
            sampleAxisStyle(r, c0)?.borderBottom ?? sampleAxisStyle(r + 1, c0)?.borderTop,
          );
        }
      }
      for (let r = r0; r <= r1; r += 1) {
        const s = sampleAxisStyle(r, c0);
        add(innerVertical, s?.borderRight ?? s?.borderLeft);
        add(left, s?.borderLeft);
        add(right, s?.borderRight);
        add(diagonalUp, s?.borderDiagonalUp);
        add(diagonalDown, s?.borderDiagonalDown);
      }
    } else if (kind === "columns") {
      add(
        left,
        sampleAxisStyle(r0, c0)?.borderLeft ??
          (c0 > 0 ? sampleAxisStyle(r0, c0 - 1)?.borderRight : undefined),
      );
      add(
        right,
        sampleAxisStyle(r0, c1)?.borderRight ??
          (c1 < MAX_SHEET_COLUMNS - 1 ? sampleAxisStyle(r0, c1 + 1)?.borderLeft : undefined),
      );
      if (colSpan > 1) {
        for (let c = c0; c < c1; c += 1) {
          add(
            innerVertical,
            sampleAxisStyle(r0, c)?.borderRight ?? sampleAxisStyle(r0, c + 1)?.borderLeft,
          );
        }
      }
      for (let c = c0; c <= c1; c += 1) {
        const s = sampleAxisStyle(r0, c);
        add(innerHorizontal, s?.borderBottom ?? s?.borderTop);
        add(top, s?.borderTop);
        add(bottom, s?.borderBottom);
        add(diagonalUp, s?.borderDiagonalUp);
        add(diagonalDown, s?.borderDiagonalDown);
      }
    } else {
      add(top, def?.borderTop);
      add(right, def?.borderRight);
      add(bottom, def?.borderBottom);
      add(left, def?.borderLeft);
      add(innerHorizontal, def?.borderBottom ?? def?.borderTop);
      add(innerVertical, def?.borderRight ?? def?.borderLeft);
      add(diagonalUp, def?.borderDiagonalUp);
      add(diagonalDown, def?.borderDiagonalDown);
    }
    return {
      top: toValueState(top),
      right: toValueState(right),
      bottom: toValueState(bottom),
      left: toValueState(left),
      innerHorizontal: toValueState(innerHorizontal),
      innerVertical: toValueState(innerVertical),
      diagonalUp: toValueState(diagonalUp),
      diagonalDown: toValueState(diagonalDown),
    };
  }

  const styleAt = (row: number, column: number) => {
    const address = { row, column };
    if (!isCellAddressInBounds(address)) return undefined;
    return getEffectiveCellStyle(sheet, mergeResolver.getAnchor(address) ?? address);
  };
  const horizontal = (rowEdge: number, column: number) => {
    const upperAddress = { row: rowEdge - 1, column };
    const lowerAddress = { row: rowEdge, column };
    const upperRange = mergeResolver.getRangeAtAddress(upperAddress);
    const lowerRange = mergeResolver.getRangeAtAddress(lowerAddress);
    const upper =
      isCellAddressInBounds(upperAddress) &&
      (!upperRange || upperRange.end.row === upperAddress.row)
        ? styleAt(upperAddress.row, upperAddress.column)?.borderBottom
        : undefined;
    const lower =
      isCellAddressInBounds(lowerAddress) &&
      (!lowerRange || lowerRange.start.row === lowerAddress.row)
        ? styleAt(lowerAddress.row, lowerAddress.column)?.borderTop
        : undefined;
    return upper ?? lower;
  };
  const vertical = (row: number, columnEdge: number) => {
    const leftAddress = { row, column: columnEdge - 1 };
    const rightAddress = { row, column: columnEdge };
    const leftRange = mergeResolver.getRangeAtAddress(leftAddress);
    const rightRange = mergeResolver.getRangeAtAddress(rightAddress);
    const left =
      isCellAddressInBounds(leftAddress) &&
      (!leftRange || leftRange.end.column === leftAddress.column)
        ? styleAt(leftAddress.row, leftAddress.column)?.borderRight
        : undefined;
    const right =
      isCellAddressInBounds(rightAddress) &&
      (!rightRange || rightRange.start.column === rightAddress.column)
        ? styleAt(rightAddress.row, rightAddress.column)?.borderLeft
        : undefined;
    return left ?? right;
  };

  for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
    add(top, horizontal(normalized.start.row, column));
    add(bottom, horizontal(normalized.end.row + 1, column));
  }
  const diagonalAnchors = new Set<string>();
  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    add(left, vertical(row, normalized.start.column));
    add(right, vertical(row, normalized.end.column + 1));
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      const address = { row, column };
      const anchor = mergeResolver.getAnchor(address) ?? address;
      const key = `${anchor.row}:${anchor.column}`;
      if (diagonalAnchors.has(key)) continue;
      diagonalAnchors.add(key);
      const style = styleAt(anchor.row, anchor.column);
      add(diagonalUp, style?.borderDiagonalUp);
      add(diagonalDown, style?.borderDiagonalDown);
    }
  }
  for (let row = normalized.start.row + 1; row <= normalized.end.row; row += 1) {
    for (let column = normalized.start.column; column <= normalized.end.column; column += 1) {
      add(innerHorizontal, horizontal(row, column));
    }
  }
  for (let row = normalized.start.row; row <= normalized.end.row; row += 1) {
    for (let column = normalized.start.column + 1; column <= normalized.end.column; column += 1) {
      add(innerVertical, vertical(row, column));
    }
  }
  return {
    top: toValueState(top),
    right: toValueState(right),
    bottom: toValueState(bottom),
    left: toValueState(left),
    innerHorizontal: toValueState(innerHorizontal),
    innerVertical: toValueState(innerVertical),
    diagonalUp: toValueState(diagonalUp),
    diagonalDown: toValueState(diagonalDown),
  };
}
