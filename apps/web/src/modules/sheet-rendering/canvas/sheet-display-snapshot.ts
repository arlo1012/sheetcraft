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
  getDefaultRowHeight,
  getEffectiveCellStyle,
  type Cell,
  type CellAddress,
  type Sheet,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import type { FormulaValue } from "@sheetcraft/core/formula";
import { isSingleLineLiteralContent } from "@sheetcraft/core/commands";
import {
  getSheetContentExtent,
  measureSheetNonCellExtent,
  updateSheetContentExtent,
  type GridExtent,
} from "@sheetcraft/sheet-engine/extent";

export type SpillProjection = Readonly<{
  root: CellAddress;
  value: FormulaValue;
}>;

/**
 * Document-derived data used by the sheet surface.
 *
 * The first snapshot evaluates all formulas to discover dependencies and spills.
 * Later revisions can reuse the calculation session's unaffected scalar results.
 * Viewport changes consume this immutable result, so scrolling and zooming never
 * turn into document-wide calculation work.
 */
export type SheetDisplaySnapshot = Readonly<{
  sheet: Sheet;
  evaluator: SheetEvaluator;
  revision: number | undefined;
  theme: WorkbookTheme;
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

// Fill, borders and text color do not alter the measured text or line metrics.
// Unknown style keys must fall back to measuring every potentially affected cell.
export function conditionalFormatsAffectRowHeight(sheet: Sheet): boolean {
  return (
    sheet.conditionalFormats?.some(({ style }) =>
      Object.keys(style).some(
        (key) => !key.startsWith("fill") && !key.startsWith("border") && key !== "textColor",
      ),
    ) ?? false
  );
}

function styleAffectsRowHeight(style: Readonly<CellStyle> | undefined): boolean {
  if (!style) return false;
  return Object.keys(style).some(
    (key) =>
      !key.startsWith("fill") &&
      !key.startsWith("border") &&
      key !== "textColor" &&
      key !== "textColorTheme" &&
      key !== "horizontalAlign" &&
      key !== "verticalAlign" &&
      key !== "unlocked",
  );
}

function axisStylesAffectRowHeight(sheet: Sheet): boolean {
  if (styleAffectsRowHeight(sheet.defaultStyle)) return true;
  if (sheet.rowStyles) {
    for (const style of sheet.rowStyles.values()) {
      if (styleAffectsRowHeight(style)) return true;
    }
  }
  if (sheet.columnStyles) {
    for (const style of sheet.columnStyles.values()) {
      if (styleAffectsRowHeight(style)) return true;
    }
  }
  return false;
}

export function plainSingleLinesFitDefaultHeight(sheet: Sheet): boolean {
  return (
    !sheet.tables?.length &&
    !sheet.duplicateRules?.length &&
    !axisStylesAffectRowHeight(sheet) &&
    !conditionalFormatsAffectRowHeight(sheet) &&
    getDefaultRowHeight(sheet) >= 20
  );
}

export type SheetMutationDelta = {
  fromRevision: number;
  toRevision: number;
  full: boolean;
  nonCellChanged: boolean;
  changedCells: readonly CellAddress[];
  /** Missing for full calculation cycles and edits exceeding the reporting budget. */
  changedFormulaCells?: readonly CellAddress[];
  changedWidthColumns: readonly number[];
  changedHeightRows: readonly number[];
};

export type SheetDisplaySnapshotOptions = {
  getSheet: () => Sheet;
  getEvaluator: () => SheetEvaluator;
  getRevision?: () => number | undefined;
  /** Latest revision that could change occupied coordinates or the row-height candidate set. */
  getStructureRevision?: () => number | undefined;
  getMutationDelta?: (
    sheetId: string,
    fromRevision: number,
    toRevision: number,
  ) => SheetMutationDelta | undefined;
  getDateSystem?: () => ExcelDateSystem;
  getTheme?: () => WorkbookTheme | undefined;
};

type DisplayOptions = {
  sheet: Sheet;
  evaluator: SheetEvaluator;
  revision?: number;
  delta?: SheetMutationDelta;
  reuse?: boolean;
  dateSystem?: ExcelDateSystem;
  theme?: WorkbookTheme;
};

type SnapshotInternalCache = {
  baseContentExtent: GridExtent;
  nonCellExtent: GridExtent;
  formulaKeys: Set<string>;
  autoRowHeightBaseCells: Map<string, Cell> | undefined;
};

const snapshotCache = new WeakMap<SheetDisplaySnapshot, SnapshotInternalCache>();

export function createSheetDisplaySnapshot(options: DisplayOptions): SheetDisplaySnapshot {
  return buildDisplay(options);
}

function buildDisplay(
  options: DisplayOptions,
  previous?: SheetDisplaySnapshot,
): SheetDisplaySnapshot {
  const rawCells =
    options.revision === undefined ? options.sheet.cells : toRaw(options.sheet.cells);
  const cellCount = options.sheet.cells.size;
  const hasTables = Boolean(options.sheet.tables?.length);
  const hasDuplicates = Boolean(options.sheet.duplicateRules?.length);
  const hasConditionalFormats = Boolean(options.sheet.conditionalFormats?.length);
  const supportsSparseHeightCells = plainSingleLinesFitDefaultHeight(options.sheet);

  const prevCache = previous ? snapshotCache.get(previous) : undefined;
  const isReuse = Boolean(options.reuse && previous && prevCache);
  const incrementalDelta =
    !isReuse &&
    previous &&
    prevCache &&
    options.delta &&
    !options.delta.full &&
    // Filters can change the used range without changing any formula or cell.
    (options.delta.changedCells.length > 0 || options.delta.changedFormulaCells?.length === 0) &&
    options.delta.changedWidthColumns.length === 0 &&
    options.delta.changedHeightRows.length === 0
      ? options.delta
      : undefined;

  let baseContentExtent: GridExtent;
  let nonCellExtent: GridExtent;
  let heightCells: Map<string, Cell> | undefined;
  let formulaKeys: Set<string>;
  const computedValues = new Map<string, FormulaValue>();

  if (isReuse && previous && prevCache) {
    baseContentExtent = { ...prevCache.baseContentExtent };
    nonCellExtent = prevCache.nonCellExtent;
    heightCells = prevCache.autoRowHeightBaseCells;
    formulaKeys = prevCache.formulaKeys;
  } else if (incrementalDelta && prevCache) {
    const updatedExtent = updateSheetContentExtent({
      sheet: options.sheet,
      previousExtent: prevCache.baseContentExtent,
      cachedNonCellExtent: prevCache.nonCellExtent,
      changedCells: incrementalDelta.changedCells,
      nonCellChanged: incrementalDelta.nonCellChanged,
    });
    baseContentExtent = updatedExtent.extent;
    nonCellExtent = updatedExtent.nonCellExtent;
    formulaKeys = prevCache.formulaKeys;
    heightCells = supportsSparseHeightCells ? prevCache.autoRowHeightBaseCells : undefined;
    if (heightCells && incrementalDelta.changedCells.length) heightCells = new Map(heightCells);
    const seenKeys = new Set<string>();
    for (const address of incrementalDelta.changedCells) {
      const key = addressKey(address);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const cell = rawCells.get(key);
      const isFormula = cell?.content?.kind === "formula";
      if (isFormula !== formulaKeys.has(key)) {
        if (formulaKeys === prevCache.formulaKeys) formulaKeys = new Set(formulaKeys);
        if (isFormula) formulaKeys.add(key);
        else formulaKeys.delete(key);
      }
      if (!heightCells) continue;
      if (!cell || (!cell.style && !cell.namedStyle && isSingleLineLiteralContent(cell.content))) {
        heightCells.delete(key);
      } else {
        heightCells.set(key, cell);
      }
    }
    if (heightCells && heightCells.size * 2 > cellCount) {
      heightCells = undefined;
    }
  } else {
    nonCellExtent = measureSheetNonCellExtent(options.sheet);
    baseContentExtent = getSheetContentExtent(options.sheet);
    // Plain, single-line General values fit the default row. All formulas are
    // retained in this subset, including roots that do not currently spill.
    heightCells = supportsSparseHeightCells ? new Map<string, Cell>() : undefined;
    formulaKeys = new Set<string>();
    for (const [key, cell] of rawCells) {
      const content = cell.content;
      if (heightCells && !cell.style && !cell.namedStyle && isSingleLineLiteralContent(content))
        continue;
      if (heightCells) {
        heightCells.set(key, cell);
        // Avoid retaining a second large map on text- or format-heavy sheets.
        if (heightCells.size * 2 > cellCount) heightCells = undefined;
      }
      if (content?.kind !== "formula") continue;
      formulaKeys.add(key);
    }
  }

  const changed = isReuse || incrementalDelta ? options.delta?.changedFormulaCells : undefined;
  if (changed) {
    for (const address of changed) {
      const key = addressKey(address);
      if (formulaKeys.has(key))
        computedValues.set(key, options.evaluator.getComputedValue(address));
    }
  } else {
    for (const key of formulaKeys) {
      const address = parseAddress(key);
      if (address) computedValues.set(key, options.evaluator.getComputedValue(address));
    }
  }

  // Spill projection can expand the new extent. Never mutate the preceding snapshot.
  const contentExtent: GridExtent = { ...baseContentExtent };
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
      getEffectiveCellStyle(options.sheet, address) ??
      (spills.size && spills.has(key)
        ? getEffectiveCellStyle(options.sheet, spills.get(key)!.root)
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

  const snapshot: SheetDisplaySnapshot = {
    sheet: options.sheet,
    evaluator: options.evaluator,
    revision: options.revision,
    theme,
    contentExtent,
    autoRowHeightCells: spills.size ? options.sheet.cells : (heightCells ?? options.sheet.cells),
    getComputedValue: (address) =>
      computedValues.get(addressKey(address)) ?? options.evaluator.getComputedValue(address),
    getSpill: (address) => spills.get(addressKey(address)),
    getCellStyle,
    getConditionalFormatVisual: resolveConditionalFormatVisual,
  };
  snapshotCache.set(snapshot, {
    baseContentExtent,
    nonCellExtent,
    formulaKeys,
    autoRowHeightBaseCells: heightCells,
  });
  return snapshot;
}

export function getSnapshotFormulaAddresses(
  snapshot: SheetDisplaySnapshot,
  limit = Infinity,
): readonly CellAddress[] | undefined {
  const cached = snapshotCache.get(snapshot);
  if (!cached || cached.formulaKeys.size > limit) return undefined;
  if (cached.formulaKeys.size === 0) return [];
  const addresses: CellAddress[] = [];
  for (const key of cached.formulaKeys) {
    const address = parseAddress(key);
    if (address) addresses.push(address);
  }
  return addresses;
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
    if (cell.content?.kind === "literal" && cell.content.fontRuns) {
      for (const run of cell.content.fontRuns) {
        void run.start;
        void run.end;
        void run.fontFamily;
        void run.fontTheme;
        void run.fontSize;
        void run.bold;
        void run.italic;
        void run.underline;
        void run.strikethrough;
        void run.fontScript;
        void run.textColor;
        void run.textColorTheme?.slot;
        void run.textColorTheme?.tint;
      }
    }
    void cell.style;
    void cell.note?.text;
    if (cell.threadedComments) {
      for (const comment of cell.threadedComments) {
        void comment.id;
        void comment.text;
        void comment.done;
      }
    }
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
  void sheet.defaultStyle;
  for (const [index, style] of sheet.rowStyles ?? []) {
    void index;
    void style;
  }
  for (const [index, style] of sheet.columnStyles ?? []) {
    void index;
    void style;
  }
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

export function useSheetDisplaySnapshot(
  options: SheetDisplaySnapshotOptions,
): ComputedRef<SheetDisplaySnapshot> {
  return computed<SheetDisplaySnapshot>((previous) => {
    const sheet = options.getSheet();
    const evaluator = options.getEvaluator();
    const revision = options.getRevision?.();
    if (revision === undefined) trackSheetDisplayDocument(sheet);
    const currentTheme = options.getTheme?.() ?? DEFAULT_WORKBOOK_THEME;
    const structure = options.getStructureRevision?.();
    // A skipped render may include several edits. The last structural revision
    // rules out a missed insert, format, deletion, history step or replacement.
    const delta =
      previous?.sheet === sheet &&
      previous.theme === currentTheme &&
      previous.revision !== undefined &&
      revision !== undefined &&
      previous.revision < revision
        ? options.getMutationDelta?.(sheet.id, previous.revision, revision)
        : undefined;
    const reuse =
      previous?.sheet === sheet &&
      previous.theme === currentTheme &&
      previous.revision !== undefined &&
      revision !== undefined &&
      structure !== undefined &&
      previous.revision >= structure &&
      previous.revision < revision &&
      (snapshotCache.get(previous)?.autoRowHeightBaseCells !== undefined ||
        delta?.changedFormulaCells !== undefined);
    return buildDisplay(
      {
        sheet,
        evaluator,
        revision,
        reuse,
        delta,
        dateSystem: options.getDateSystem?.(),
        theme: options.getTheme?.(),
      },
      reuse || delta ? previous : undefined,
    );
  });
}
