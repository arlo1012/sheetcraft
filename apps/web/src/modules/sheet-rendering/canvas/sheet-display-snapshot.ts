import { createDuplicateHighlightResolver } from "@sheetcraft/core/duplicate-values";
import {
  applyConditionalFormatStyle,
  createConditionalFormatResolver,
  createConditionalFormatVisualResolver,
} from "@sheetcraft/core/conditional-formatting";
import type { ConditionalFormatVisual } from "@sheetcraft/core/conditional-formatting";
import { mergeCellStyle, type CellStyle } from "@sheetcraft/core/style";
import {
  DEFAULT_WORKBOOK_THEME,
  resolveThemeColor,
  resolveThemeFontFamily,
  type WorkbookTheme,
} from "@sheetcraft/core/workbook-theme";
import { getTableAtAddress, resolveTableCellStyle } from "@sheetcraft/core/table-styles";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { computed, toRaw, type ComputedRef } from "vue";
import {
  DEFAULT_ROW_HEIGHT,
  getDefaultRowHeight,
  type Cell,
  type CellAddress,
  type Sheet,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import type { FormulaValue } from "@sheetcraft/core/formula";
import { getSheetContentExtent, type GridExtent } from "@sheetcraft/sheet-engine/extent";

export type SpillProjection = Readonly<{
  root: CellAddress;
  value: FormulaValue;
}>;

/**
 * Document-derived data used by the sheet surface.
 *
 * Building a snapshot is deliberately the only place that walks every formula.
 * Viewport changes consume this immutable result, so scrolling and zooming never
 * turn into document-wide calculation work.
 */
export type SheetDisplaySnapshot = Readonly<{
  sheet: Sheet;
  evaluator: SheetEvaluator;
  revision: number | undefined;
  contentExtent: GridExtent;
  autoRowHeightCells: ReadonlyMap<string, Readonly<Cell>>;
  getComputedValue: (address: CellAddress) => FormulaValue;
  getSpill: (address: CellAddress) => SpillProjection | undefined;
  getCellStyle: (address: CellAddress) => Readonly<CellStyle> | undefined;
  getConditionalFormatVisual: (address: CellAddress) => ConditionalFormatVisual | undefined;
}>;

function addressKey(address: CellAddress): string {
  return `${address.row}:${address.column}`;
}

function parseAddress(key: string): CellAddress | undefined {
  const separator = key.indexOf(":");
  if (separator < 1) return undefined;
  const row = Number(key.slice(0, separator));
  const column = Number(key.slice(separator + 1));
  return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : undefined;
}

export function createSheetDisplaySnapshot(options: {
  sheet: Sheet;
  evaluator: SheetEvaluator;
  revision?: number;
  dateSystem?: ExcelDateSystem;
  theme?: WorkbookTheme;
}): SheetDisplaySnapshot {
  const contentExtent = getSheetContentExtent(options.sheet);
  const hasTables = Boolean(options.sheet.tables?.length);
  const hasDuplicates = Boolean(options.sheet.duplicateRules?.length);
  const hasConditionalFormats = Boolean(options.sheet.conditionalFormats?.length);
  // Plain, single-line General values fit the default row. Collect exceptions
  // during the formula scan, never across revisions.
  let heightCells =
    !hasTables &&
    !hasDuplicates &&
    !hasConditionalFormats &&
    getDefaultRowHeight(options.sheet) >= DEFAULT_ROW_HEIGHT
      ? new Map<string, Cell>()
      : undefined;
  // Track Map replacements even on a same-size edit. With a revision, the
  // controller already invalidates nested edits; avoid a Vue proxy per cell.
  const cellCount = options.sheet.cells.size;
  const cells = options.revision === undefined ? options.sheet.cells : toRaw(options.sheet.cells);

  // Evaluation creates the evaluator's spill projection index. This belongs to
  // document refreshes, never to canvas scene construction.
  const computedValues = new Map<string, FormulaValue>();
  for (const [key, cell] of cells) {
    const content = cell.content;
    if (
      heightCells &&
      content?.kind === "literal" &&
      !cell.style &&
      !cell.namedStyle &&
      (typeof content.value !== "string" ||
        (!content.fontRuns?.length && !/[\r\n\v\f\u0085\u2028\u2029]/u.test(content.value)))
    )
      continue;
    if (heightCells) {
      heightCells.set(key, cell);
      // Avoid retaining a second large map on text- or format-heavy sheets.
      if (heightCells.size * 2 > cellCount) heightCells = undefined;
    }
    if (content?.kind !== "formula") continue;
    const address = parseAddress(key);
    if (address) computedValues.set(key, options.evaluator.getComputedValue(address));
  }

  const spills = new Map<string, SpillProjection>();
  for (const projection of options.evaluator.getSpillProjections?.() ?? []) {
    spills.set(addressKey(projection.address), {
      root: projection.root,
      value: projection.value,
    });
    contentExtent.rowCount = Math.max(contentExtent.rowCount, projection.address.row + 1);
    contentExtent.columnCount = Math.max(contentExtent.columnCount, projection.address.column + 1);
  }

  const resolveHighlight = createDuplicateHighlightResolver(options.sheet, options.evaluator);
  const resolveConditionalFormat = createConditionalFormatResolver(
    options.sheet,
    options.evaluator,
    { dateSystem: options.dateSystem },
  );
  const resolveConditionalFormatVisual = createConditionalFormatVisualResolver(
    options.sheet,
    options.evaluator,
    { dateSystem: options.dateSystem },
  );
  const theme = options.theme ?? DEFAULT_WORKBOOK_THEME;
  const minorThemeFont = options.theme ? resolveThemeFontFamily(theme, "minor") : undefined;
  const defaultThemeStyle: Readonly<CellStyle> | undefined = minorThemeFont
    ? { fontFamily: minorThemeFont }
    : undefined;
  const styles = new Map<string, Readonly<CellStyle> | undefined>();
  function getCellStyle(address: CellAddress): Readonly<CellStyle> | undefined {
    const key = addressKey(address);
    const cached = styles.get(key);
    if (cached !== undefined || styles.has(key)) return cached;
    const direct =
      options.sheet.cells.get(key)?.style ??
      (spills.size && spills.has(key)
        ? options.sheet.cells.get(addressKey(spills.get(key)!.root))?.style
        : undefined);
    const table = hasTables ? getTableAtAddress(options.sheet, address) : undefined;
    if (!direct && !table && !hasDuplicates && !hasConditionalFormats) {
      styles.set(key, defaultThemeStyle);
      return defaultThemeStyle;
    }
    const base = table
      ? mergeCellStyle(resolveTableCellStyle(table, address), direct ?? {})
      : direct;
    let style = base ? { ...base } : undefined;
    if (style?.textColorTheme) style.textColor = resolveThemeColor(theme, style.textColorTheme);
    if (style?.fillColorTheme) style.fillColor = resolveThemeColor(theme, style.fillColorTheme);
    if (style?.fontTheme) style.fontFamily = resolveThemeFontFamily(theme, style.fontTheme);
    if (minorThemeFont && !style?.fontFamily) {
      style = style ? { ...style, fontFamily: minorThemeFont } : { fontFamily: minorThemeFont };
    }
    const highlight = hasDuplicates ? resolveHighlight(address) : undefined;
    if (highlight) {
      style = { ...style, ...highlight };
      if (highlight.fillColor) {
        delete style.fillGradient;
        delete style.fillPattern;
        delete style.fillPatternColor;
      }
    }
    // Conditional rules override product duplicate highlights, while the stored
    // manual style stays untouched and is revealed again when no rule matches.
    const effectiveStyle = hasConditionalFormats
      ? applyConditionalFormatStyle(style, resolveConditionalFormat(address))
      : style;
    styles.set(key, effectiveStyle);
    return effectiveStyle;
  }

  return {
    sheet: options.sheet,
    evaluator: options.evaluator,
    revision: options.revision,
    contentExtent,
    autoRowHeightCells: heightCells && !spills.size ? heightCells : options.sheet.cells,
    getComputedValue: (address) =>
      computedValues.get(addressKey(address)) ?? options.evaluator.getComputedValue(address),
    getSpill: (address) => spills.get(addressKey(address)),
    getCellStyle,
    getConditionalFormatVisual: resolveConditionalFormatVisual,
  };
}

/**
 * Tracks the persisted sheet members that can change calculation input or the
 * reachable document extent. `workbookRevision` remains the authoritative
 * invalidation signal when it is supplied; this tracking keeps isolated Grid
 * mounts correct when they omit that prop.
 */
function trackSheetDisplayDocument(sheet: Sheet): void {
  for (const [key, cell] of sheet.cells) {
    void key;
    void cell.content;
    void cell.style;
  }
  for (const [index, size] of sheet.rowHeights) {
    void index;
    void size;
  }
  for (const [index, size] of sheet.columnWidths) {
    void index;
    void size;
  }
  void sheet.defaultColumnWidth;
  void sheet.defaultRowHeight;
  for (const row of sheet.hiddenRows ?? []) void row;
  for (const column of sheet.hiddenColumns ?? []) void column;
  void sheet.mergedCells;
  void sheet.freezePanes;
  void sheet.filter;
  void sheet.outlineGroups;
  void sheet.floatingImages;
  void sheet.duplicateRules;
  void sheet.conditionalFormats;
  void sheet.tables;
}

export function useSheetDisplaySnapshot(options: {
  getSheet: () => Sheet;
  getEvaluator: () => SheetEvaluator;
  getRevision?: () => number | undefined;
  getDateSystem?: () => ExcelDateSystem;
  getTheme?: () => WorkbookTheme | undefined;
}): ComputedRef<SheetDisplaySnapshot> {
  return computed(() => {
    const sheet = options.getSheet();
    const evaluator = options.getEvaluator();
    const revision = options.getRevision?.();
    if (revision === undefined) trackSheetDisplayDocument(sheet);
    return createSheetDisplaySnapshot({
      sheet,
      evaluator,
      revision,
      dateSystem: options.getDateSystem?.(),
      theme: options.getTheme?.(),
    });
  });
}
