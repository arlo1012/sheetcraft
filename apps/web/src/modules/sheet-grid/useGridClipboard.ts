import { copySparklineGroups } from "@sheetcraft/core/sparklines";
import { normalizeCellRange } from "@sheetcraft/core/coordinates";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { computed, ref, shallowRef, watch, type ComputedRef } from "vue";
import {
  getCellMatrixSize,
  getCellRangeContents,
  getCellRangeNotes,
  getCellRangeSparklines,
  parseTsvToCellTexts,
  serializeCellValuesToTsv,
  tileCellMatrix,
  transposeMatrix,
  type CellComputedValueMatrix,
  type CellContentMatrix,
  type CellNoteMatrix,
  type CellSparklineMatrix,
  type CellValueMatrix,
  type GridPasteSpecialOptions,
  type PastePlan,
} from "@sheetcraft/core/clipboard";
import {
  createSheetEvaluator,
  getCellStyle,
  getCellContent,
  getCellHyperlink,
  getCellNamedStyle,
  getDefaultColumnWidth,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  cloneCellHyperlink,
  cloneCellNamedStyleBinding,
  type CellHyperlink,
  type CellNamedStyleBinding,
  type CellRange,
  type CellValue,
  type Sheet,
  type SheetDataValidation,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { isFormulaError, type FormulaValue } from "@sheetcraft/core/formula";
import { formatComputedValueForDisplay, parseCellInput } from "@sheetcraft/core/input";
import { cloneCellStyle, type CellStyle } from "@sheetcraft/core/style";
import {
  cloneConditionalFormatRule,
  type SheetConditionalFormatRule,
} from "@sheetcraft/core/conditional-formatting";
import {
  getSelectionMode,
  getSelectionRange,
  isMultiRangeSelection,
  type CellSelection,
} from "@sheetcraft/sheet-engine/selection";
import type { HiddenRowInterval } from "@sheetcraft/sheet-engine/visibility";
import type { MessageKey } from "../../shared/i18n";
import { createBrowserGridClipboardPort } from "./gridClipboardPort";
import {
  areGridClipboardTextsEqual,
  SHEETCRAFT_CLIPBOARD_TYPE,
  readGridClipboardLocalToken,
  type GridClipboardPort,
  type GridClipboardTransfer,
} from "../../shared/clipboard/grid-clipboard";
import {
  createGridClipboardRowVisibility,
  createVisibleGridPastePlan,
  getAxisClipboardRange,
  getContainedMergedCells,
  getVisibleClipboardRows,
  MAX_GRID_CLIPBOARD_CELLS,
  rangeContainsHiddenClipboardRows,
  rangeIntersectsMergedCells,
  rangeSplitsMergedCells,
  rangeTouchesHiddenClipboardRows,
} from "./gridClipboardRows";

export type CellStyleMatrix = Array<Array<CellStyle | null>>;
export type CellNamedStyleMatrix = Array<Array<CellNamedStyleBinding | null>>;
export type CellHyperlinkMatrix = Array<Array<CellHyperlink | null>>;

export type GridPastePlan = PastePlan & {
  /** Physical destination row for each row in values; omitted for ordinary rectangular pastes. */
  rows?: number[];
  /** Filtered pastes must not reconcile borders by changing hidden neighbors. */
  preserveHiddenRows?: boolean;
};

export type GridPasteResult = { ok: true } | { ok: false; reason: GridClipboardFeedback };

export type PasteSpecialContext = {
  localCopy: boolean;
  cutMode: boolean;
  canLink: boolean;
  canPaste: boolean;
};

export type GridPastePayload =
  | {
      kind: "all";
      plan: GridPastePlan;
      /** Local cut source. Its presence requires an atomic workbook move rather than a paste. */
      moveSource?: CellRange;
      /** Raw local source, retained to preserve formulas across an internal paste. */
      contents?: CellContentMatrix;
      computedValues?: CellComputedValueMatrix;
      sourceRange?: CellRange;
      /** Physical source rows before filtered copies compact their value matrix. */
      sourceRows?: number[];
      styles?: CellStyleMatrix;
      namedStyles?: CellNamedStyleMatrix;
      hyperlinks?: CellHyperlinkMatrix;
      notes?: CellNoteMatrix;
      sparklines?: CellSparklineMatrix;
      conditionalFormats?: SheetConditionalFormatRule[];
      dataValidations?: SheetDataValidation[];
      /** Relative merged cell ranges completely contained in the copied/cut selection. */
      mergedRanges?: CellRange[];
      sourceMergedRanges?: CellRange[];
      columnWidths?: number[];
      sourceSheetId?: string;
      sourceSheetName?: string;
      special?: GridPasteSpecialOptions;
      /** Original external TSV fields for Text-number-format targets. */
      rawTextValues?: string[][];
    }
  | {
      kind: "values";
      plan: GridPastePlan;
      rawTextValues?: string[][];
      contents?: CellContentMatrix;
      computedValues?: CellComputedValueMatrix;
      sourceRange?: CellRange;
      sourceRows?: number[];
      special?: GridPasteSpecialOptions;
    }
  | {
      kind: "formats";
      plan: GridPastePlan;
      styles: CellStyleMatrix;
      namedStyles?: CellNamedStyleMatrix;
      conditionalFormats?: SheetConditionalFormatRule[];
      mergedRanges?: CellRange[];
      sourceMergedRanges?: CellRange[];
      contents?: CellContentMatrix;
      sourceRange?: CellRange;
      sourceRows?: number[];
      special?: GridPasteSpecialOptions;
    };

type GridPasteKind = GridPastePayload["kind"];

export type GridClipboardFeedback =
  | "unavailable"
  | "axisCopyUnsupported"
  | "readyToMove"
  | "copied"
  | "axisPasteUnsupported"
  | "missingText"
  | "rangeMismatch"
  | "moved"
  | "pasted"
  | "valuesPasted"
  | "formatsPasted"
  | "formatsUnavailable"
  | "filteredCutUnsupported"
  | "mergedRangeUnsupported"
  | "noVisibleCells"
  | "rangeTooLarge"
  | "pasteRejected"
  | "pivotResultProtected"
  | "duplicate"
  | "documentChanged";

export function gridClipboardMessageKey(feedback: GridClipboardFeedback): MessageKey {
  if (feedback === "pivotResultProtected") return "pivot.resultProtected";
  if (feedback === "duplicate") return "dataTools.duplicates.duplicateRejected";
  return `clipboard.${feedback}`;
}

type PendingClipboard = {
  sheetId: string;
  sourceSheetName: string;
  mode: "copy" | "cut";
  range: CellRange;
  token: string;
  text: string;
  contents: CellContentMatrix;
  values: CellValueMatrix;
  computedValues: CellComputedValueMatrix;
  styles: CellStyleMatrix;
  namedStyles: CellNamedStyleMatrix;
  hyperlinks: CellHyperlinkMatrix;
  notes: CellNoteMatrix;
  sparklines: CellSparklineMatrix;
  conditionalFormats: SheetConditionalFormatRule[];
  dataValidations: SheetDataValidation[];
  mergedRanges: CellRange[];
  columnWidths: number[];
  sourceRows?: number[];
  revision: number;
  localTokenWritten: boolean;
};

function cloneDataValidationRule(rule: SheetDataValidation): SheetDataValidation {
  return {
    ...rule,
    range: normalizeCellRange(rule.range),
    ...(rule.list ? { list: [...rule.list] } : {}),
  };
}

function captureIntersectingDataValidations(
  sheet: Sheet,
  range: CellRange,
  visibleRows: readonly number[],
): SheetDataValidation[] {
  return (sheet.dataValidations ?? [])
    .filter((rule) => {
      const normalized = normalizeCellRange(rule.range);
      if (
        normalized.end.row < range.start.row ||
        normalized.start.row > range.end.row ||
        normalized.end.column < range.start.column ||
        normalized.start.column > range.end.column
      ) {
        return false;
      }
      return visibleRows.some((row) => row >= normalized.start.row && row <= normalized.end.row);
    })
    .map(cloneDataValidationRule);
}

function isLocalOnlySpecial(special: GridPasteSpecialOptions): boolean {
  return (
    Boolean(special.link) ||
    special.what === "formulas" ||
    special.what === "formats" ||
    special.what === "notes" ||
    special.what === "validations" ||
    special.what === "column-widths" ||
    special.what === "all-except-borders"
  );
}

function specialToPasteKind(special: GridPasteSpecialOptions): GridPasteKind {
  if (special.link) return "all";
  if (special.what === "values") return "values";
  if (special.what === "formats") return "formats";
  return "all";
}

export function getCellRangeStyles(sheet: Sheet, range: CellRange): CellStyleMatrix {
  const startRow = Math.min(range.start.row, range.end.row);
  const endRow = Math.max(range.start.row, range.end.row);
  const startColumn = Math.min(range.start.column, range.end.column);
  const endColumn = Math.max(range.start.column, range.end.column);
  const styles: Array<Array<CellStyle | null>> = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const rowStyles: Array<CellStyle | null> = [];
    for (let column = startColumn; column <= endColumn; column += 1) {
      rowStyles.push(
        cloneCellStyle(getCellStyle(sheet, { row, column }) as CellStyle | undefined) ?? null,
      );
    }
    styles.push(rowStyles);
  }
  return styles;
}

export function getCellRangeNamedStyles(sheet: Sheet, range: CellRange): CellNamedStyleMatrix {
  const startRow = Math.min(range.start.row, range.end.row);
  const endRow = Math.max(range.start.row, range.end.row);
  const startColumn = Math.min(range.start.column, range.end.column);
  const endColumn = Math.max(range.start.column, range.end.column);
  const styles: CellNamedStyleMatrix = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const rowStyles: Array<CellNamedStyleBinding | null> = [];
    for (let column = startColumn; column <= endColumn; column += 1) {
      rowStyles.push(cloneCellNamedStyleBinding(getCellNamedStyle(sheet, { row, column })) ?? null);
    }
    styles.push(rowStyles);
  }
  return styles;
}

export function getCellRangeHyperlinks(sheet: Sheet, range: CellRange): CellHyperlinkMatrix {
  const startRow = Math.min(range.start.row, range.end.row);
  const endRow = Math.max(range.start.row, range.end.row);
  const startColumn = Math.min(range.start.column, range.end.column);
  const endColumn = Math.max(range.start.column, range.end.column);
  const hyperlinks: CellHyperlinkMatrix = [];
  for (let row = startRow; row <= endRow; row += 1) {
    const rowHyperlinks: Array<CellHyperlink | null> = [];
    for (let column = startColumn; column <= endColumn; column += 1) {
      rowHyperlinks.push(cloneCellHyperlink(getCellHyperlink(sheet, { row, column })) ?? null);
    }
    hyperlinks.push(rowHyperlinks);
  }
  return hyperlinks;
}

export function useGridClipboard(options: {
  getSheet: () => Sheet;
  getWorkbook?: () => Workbook | undefined;
  resolveSheetName?: (sheetId: string) => string | undefined;
  /** Uses workbook-scoped calculation when the caller owns a workbook. */
  getEvaluator?: () => SheetEvaluator;
  getHiddenRowIntervals?: () => readonly HiddenRowInterval[];
  getSelection: () => CellSelection;
  getRevision?: () => number;
  isEditing: () => boolean;
  isComposing: () => boolean;
  onPaste: (payload: GridPastePayload) => GridPasteResult;
  onFeedback: (feedback: GridClipboardFeedback) => void;
  clipboardPort?: GridClipboardPort;
  onPasteImage?: (transfer: GridClipboardTransfer, selection: CellSelection) => void;
  onReadUnavailable?: (selection: CellSelection) => boolean;
  onReadTransfer?: (transfer: GridClipboardTransfer) => void;
  /** A document-local object token is claimed before text/cell parsing. */
  onPasteTransfer?: (
    transfer: GridClipboardTransfer,
    selection: CellSelection,
    kind: GridPasteKind,
  ) => boolean;
  onPreparedSelection?: () => void;
  capturePreparedSelection?: () => (() => void) | undefined;
}) {
  const clipboardPort = options.clipboardPort ?? createBrowserGridClipboardPort();
  const pendingClipboard = shallowRef<PendingClipboard | null>(null);
  const pasteSpecialDialogOpen = ref(false);
  const rowVisibility = computed(() => {
    void options.getRevision?.();
    return createGridClipboardRowVisibility(
      options.getSheet(),
      options.getEvaluator?.(),
      options.getHiddenRowIntervals?.(),
    );
  });
  const getRevision = () => options.getRevision?.() ?? 0;
  let clipboardOperation = 0;
  let nativeWrite: Promise<void> | undefined;
  const clipboardRange: ComputedRef<CellRange | null> = computed(() => {
    const pending = pendingClipboard.value;
    return pending?.sheetId === options.getSheet().id ? pending.range : null;
  });
  const clipboardMode = computed(() => {
    const pending = pendingClipboard.value;
    return pending?.sheetId === options.getSheet().id ? pending.mode : null;
  });
  const cutDisabledReason = computed<GridClipboardFeedback | undefined>(() => {
    void options.getRevision?.();
    const selection = options.getSelection();
    if (isMultiRangeSelection(selection)) return "rangeMismatch";
    const mode = getSelectionMode(selection);
    if (mode === "all") return "axisCopyUnsupported";
    const range =
      mode === "cells"
        ? getSelectionRange(selection)
        : getAxisClipboardRange(options.getSheet(), mode, getSelectionRange(selection));
    if (!range) return "rangeTooLarge";
    if (mode !== "cells" && rangeTouchesHiddenClipboardRows(rowVisibility.value, range)) {
      return "filteredCutUnsupported";
    }
    const rows = getVisibleClipboardRows(rowVisibility.value, range);
    if (!rows) return "rangeTooLarge";
    if (!rows.length) return "noVisibleCells";
    if (rangeSplitsMergedCells(options.getSheet(), range)) return "mergedRangeUnsupported";
    if (rangeTouchesHiddenClipboardRows(rowVisibility.value, range))
      return "filteredCutUnsupported";
    return undefined;
  });

  function createToken(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function prepareSelection(mode: "copy" | "cut"): PendingClipboard | undefined {
    if (options.isEditing() || options.isComposing()) {
      return undefined;
    }

    const selection = options.getSelection();
    if (isMultiRangeSelection(selection)) {
      options.onFeedback("rangeMismatch");
      return undefined;
    }
    const selectionMode = getSelectionMode(selection);
    if (selectionMode === "all") {
      options.onFeedback("axisCopyUnsupported");
      return undefined;
    }

    const sheet = options.getSheet();
    const range =
      selectionMode === "cells"
        ? getSelectionRange(selection)
        : getAxisClipboardRange(sheet, selectionMode, getSelectionRange(selection));
    if (!range) {
      options.onFeedback("rangeTooLarge");
      return undefined;
    }
    if (selectionMode !== "cells" && rangeContainsHiddenClipboardRows(rowVisibility.value, range)) {
      options.onFeedback("filteredCutUnsupported");
      return undefined;
    }
    if (mode === "cut" && rangeTouchesHiddenClipboardRows(rowVisibility.value, range)) {
      options.onFeedback("filteredCutUnsupported");
      return undefined;
    }
    const rows = getVisibleClipboardRows(rowVisibility.value, range);
    if (!rows || rows.length === 0) {
      options.onFeedback(rows ? "noVisibleCells" : "rangeTooLarge");
      return undefined;
    }
    const compressed = rows.length !== range.end.row - range.start.row + 1;
    if (
      rangeSplitsMergedCells(sheet, range) ||
      (compressed && rangeIntersectsMergedCells(sheet, range))
    ) {
      options.onFeedback("mergedRangeUnsupported");
      return undefined;
    }
    const mergedRanges = compressed ? [] : getContainedMergedCells(sheet, range);
    const contents: CellContentMatrix = [];
    const values: CellValueMatrix = [];
    const computedValues: CellComputedValueMatrix = [];
    const styles: CellStyleMatrix = [];
    const namedStyles: CellNamedStyleMatrix = [];
    const hyperlinks: CellHyperlinkMatrix = [];
    const notes: CellNoteMatrix = [];
    const sparklines: CellSparklineMatrix = [];
    const evaluator = options.getEvaluator?.() ?? createSheetEvaluator(sheet);
    const columnCount = range.end.column - range.start.column + 1;
    for (const row of rows) {
      const rowRange = {
        start: { row, column: range.start.column },
        end: { row, column: range.end.column },
      };
      contents.push(getCellRangeContents(sheet, rowRange)[0]!);
      const rowValues: CellValue[] = [];
      const rowComputedValues: FormulaValue[] = [];
      for (let offset = 0; offset < columnCount; offset += 1) {
        const address = { row, column: range.start.column + offset };
        if (getCellContent(sheet, address)?.kind === "image") {
          rowValues.push(null);
          rowComputedValues.push(null);
        } else {
          const value = evaluator.getComputedValue(address);
          rowComputedValues.push(value);
          rowValues.push(isFormulaError(value) ? formatComputedValueForDisplay(value) : value);
        }
      }
      values.push(rowValues);
      computedValues.push(rowComputedValues);
      styles.push(getCellRangeStyles(sheet, rowRange)[0]!);
      namedStyles.push(getCellRangeNamedStyles(sheet, rowRange)[0]!);
      hyperlinks.push(getCellRangeHyperlinks(sheet, rowRange)[0]!);
      notes.push(getCellRangeNotes(sheet, rowRange)[0]!);
      sparklines.push(getCellRangeSparklines(sheet, rowRange)[0]!);
    }
    const defaultWidth = getDefaultColumnWidth(sheet);
    const columnWidths = Array.from(
      { length: columnCount },
      (_, offset) => sheet.columnWidths.get(range.start.column + offset) ?? defaultWidth,
    );
    const dataValidations = captureIntersectingDataValidations(sheet, range, rows);
    const text = serializeCellValuesToTsv(values);
    const token = createToken();
    return {
      sheetId: sheet.id,
      sourceSheetName: sheet.name,
      mode,
      range,
      token,
      text,
      contents,
      values,
      computedValues,
      styles,
      namedStyles,
      hyperlinks,
      notes,
      sparklines,
      conditionalFormats: (sheet.conditionalFormats ?? []).map(cloneConditionalFormatRule),
      dataValidations,
      mergedRanges,
      columnWidths,
      sourceRows: compressed ? rows : undefined,
      revision: getRevision(),
      localTokenWritten: false,
    };
  }

  function commitPreparedSelection(prepared: PendingClipboard, accepted?: () => void): void {
    accepted?.();
    options.onPreparedSelection?.();
    pendingClipboard.value = prepared;
    options.onFeedback(prepared.mode === "cut" ? "readyToMove" : "copied");
  }

  function writeSelection(event: ClipboardEvent, mode: "copy" | "cut"): void {
    if (options.isEditing() || options.isComposing()) {
      return;
    }
    event.preventDefault();
    if (!event.clipboardData) {
      options.onFeedback("unavailable");
      return;
    }

    const prepared = prepareSelection(mode);
    if (!prepared) {
      return;
    }

    const accepted = options.capturePreparedSelection?.();
    event.clipboardData.setData("text/plain", prepared.text);
    event.clipboardData.setData(SHEETCRAFT_CLIPBOARD_TYPE, prepared.token);
    clipboardOperation += 1;
    commitPreparedSelection({ ...prepared, localTokenWritten: true }, accepted);
    // Native MIME data is not exposed by every browser's Async Clipboard API.
    // Keep the successful event payload if the optional rich write is unsupported.
    nativeWrite = clipboardPort
      .writeNativeRich?.({ text: prepared.text, localToken: prepared.token })
      .catch(() => {});
  }

  async function writeSelectionToClipboard(mode: "copy" | "cut"): Promise<void> {
    const prepared = prepareSelection(mode);
    if (!prepared) {
      return;
    }
    const accepted = options.capturePreparedSelection?.();
    const operation = ++clipboardOperation;
    const sheetId = options.getSheet().id;
    let localTokenWritten: boolean;
    try {
      if (nativeWrite) await nativeWrite;
      if (operation !== clipboardOperation || options.getSheet().id !== sheetId) return;
      ({ localTokenWritten } = await clipboardPort.write({
        text: prepared.text,
        localToken: prepared.token,
      }));
    } catch {
      if (operation === clipboardOperation && options.getSheet().id === sheetId) {
        // Browser clipboard denial must not discard the in-memory menu copy/cut.
        commitPreparedSelection(prepared, accepted);
      }
      return;
    }
    if (operation !== clipboardOperation || options.getSheet().id !== sheetId) {
      return;
    }
    if (mode === "cut" && prepared.revision !== getRevision()) {
      options.onFeedback("documentChanged");
      return;
    }
    commitPreparedSelection(
      {
        ...prepared,
        mode,
        localTokenWritten,
      },
      accepted,
    );
  }

  function onCopy(event: ClipboardEvent): void {
    writeSelection(event, "copy");
  }

  function onCut(event: ClipboardEvent): void {
    writeSelection(event, "cut");
  }

  function canPaste(): boolean {
    if (options.isEditing() || options.isComposing()) {
      return false;
    }
    const selection = options.getSelection();
    if (isMultiRangeSelection(selection)) {
      options.onFeedback("rangeMismatch");
      return false;
    }
    if (getSelectionMode(selection) === "all") {
      options.onFeedback("axisPasteUnsupported");
      return false;
    }
    return true;
  }

  function resolvePendingSheetName(pending: PendingClipboard): string | undefined {
    const activeSheet = options.getSheet();
    if (pending.sheetId === activeSheet.id) return activeSheet.name;
    const resolvedFromHook = options.resolveSheetName?.(pending.sheetId);
    if (resolvedFromHook !== undefined) return resolvedFromHook;
    const workbook = options.getWorkbook?.();
    if (workbook) {
      return workbook.sheets.get(pending.sheetId)?.name;
    }
    return pending.sourceSheetName;
  }

  function getPasteSpecialContext(): PasteSpecialContext {
    const pending = pendingClipboard.value;
    const cutMode = Boolean(pending?.mode === "cut");
    const localCopy = Boolean(pending?.mode === "copy" && pending.localTokenWritten);
    const selection = options.getSelection();
    const canPasteTarget =
      !options.isEditing() &&
      !options.isComposing() &&
      getSelectionMode(selection) !== "all" &&
      !isMultiRangeSelection(selection);
    return {
      localCopy,
      cutMode,
      canLink: localCopy && !cutMode,
      canPaste: canPasteTarget,
    };
  }

  function cloneSelection(selection: CellSelection): CellSelection {
    return {
      active: { ...selection.active },
      anchor: { ...selection.anchor },
      focus: { ...selection.focus },
      mode: selection.mode,
      ...(selection.additionalRanges
        ? {
            additionalRanges: selection.additionalRanges.map((range) => ({
              start: { ...range.start },
              end: { ...range.end },
            })),
          }
        : {}),
    };
  }

  function getAxisPasteTarget(
    selection: CellSelection,
    size: { rowCount: number; columnCount: number },
    isLocalCut: boolean,
  ): { range: CellRange; active: { row: number; column: number } } | null {
    const selected = getSelectionRange(selection);
    const mode = getSelectionMode(selection);
    if (mode === "cells") return { range: selected, active: selection.active };
    if (mode === "all") return null;

    if (mode === "rows") {
      const selectedCount = selected.end.row - selected.start.row + 1;
      const rowCount = isLocalCut || selectedCount === 1 ? size.rowCount : selectedCount;
      if (
        (!isLocalCut && selectedCount > 1 && selectedCount % size.rowCount !== 0) ||
        rowCount * size.columnCount > MAX_GRID_CLIPBOARD_CELLS ||
        selected.start.row + rowCount > MAX_SHEET_ROWS ||
        size.columnCount > MAX_SHEET_COLUMNS
      ) {
        return null;
      }
      const range: CellRange = {
        start: { row: selected.start.row, column: 0 },
        end: {
          row: selected.start.row + rowCount - 1,
          column: size.columnCount - 1,
        },
      };
      for (const key of options.getSheet().cells.keys()) {
        const separator = key.indexOf(":");
        const row = Number(key.slice(0, separator));
        const column = Number(key.slice(separator + 1));
        if (row >= range.start.row && row <= range.end.row)
          range.end.column = Math.max(range.end.column, column);
      }
      if (
        range.end.column >= MAX_SHEET_COLUMNS ||
        rowCount * (range.end.column - range.start.column + 1) > MAX_GRID_CLIPBOARD_CELLS
      ) {
        return null;
      }
      return {
        range,
        active: { row: selected.start.row, column: 0 },
      };
    }

    const selectedCount = selected.end.column - selected.start.column + 1;
    const columnCount = isLocalCut || selectedCount === 1 ? size.columnCount : selectedCount;
    if (
      (!isLocalCut && selectedCount > 1 && selectedCount % size.columnCount !== 0) ||
      size.rowCount * columnCount > MAX_GRID_CLIPBOARD_CELLS ||
      size.rowCount > MAX_SHEET_ROWS ||
      selected.start.column + columnCount > MAX_SHEET_COLUMNS
    ) {
      return null;
    }
    const range: CellRange = {
      start: { row: 0, column: selected.start.column },
      end: {
        row: size.rowCount - 1,
        column: selected.start.column + columnCount - 1,
      },
    };
    for (const key of options.getSheet().cells.keys()) {
      const separator = key.indexOf(":");
      const row = Number(key.slice(0, separator));
      const column = Number(key.slice(separator + 1));
      if (column >= range.start.column && column <= range.end.column)
        range.end.row = Math.max(range.end.row, row);
    }
    if (
      range.end.row >= MAX_SHEET_ROWS ||
      (range.end.row - range.start.row + 1) * columnCount > MAX_GRID_CLIPBOARD_CELLS
    ) {
      return null;
    }
    return {
      range,
      active: { row: 0, column: selected.start.column },
    };
  }

  function extendAxisMatrix<Value>(
    matrix: readonly (readonly Value[])[],
    axis: "rows" | "columns",
    target: CellRange,
    empty: Value,
  ): Value[][] {
    if (axis === "rows") {
      const width = target.end.column + 1;
      return matrix.map((row) => [
        ...row,
        ...Array.from({ length: width - row.length }, () => empty),
      ]);
    }
    const width = matrix[0]?.length ?? 0;
    const height = target.end.row + 1;
    return [
      ...matrix.map((row) => [...row]),
      ...Array.from({ length: height - matrix.length }, () =>
        Array.from({ length: width }, () => empty),
      ),
    ];
  }

  function extendAxisRange(
    source: CellRange,
    axis: "rows" | "columns",
    target: CellRange,
  ): CellRange {
    return axis === "rows"
      ? {
          start: { ...source.start },
          end: { row: source.end.row, column: target.end.column },
        }
      : {
          start: { ...source.start },
          end: { row: target.end.row, column: source.end.column },
        };
  }

  function pasteTransfer(
    transfer: GridClipboardTransfer,
    selection: CellSelection,
    kind: GridPasteKind,
    special?: GridPasteSpecialOptions,
  ): void {
    if (options.onPasteTransfer?.(transfer, selection, kind)) return;
    if (transfer.invalidFloatingImage) {
      options.onFeedback("pasteRejected");
      return;
    }
    if (
      !special &&
      kind === "all" &&
      (transfer.imageFile || transfer.floatingImage) &&
      options.onPasteImage
    ) {
      options.onPasteImage(transfer, selection);
      return;
    }
    const text = transfer.text;
    const localToken = transfer.localToken;
    const pending = pendingClipboard.value;
    const isMatchingLocalClipboard = Boolean(
      pending &&
      (pending.mode === "copy" || pending.sheetId === options.getSheet().id) &&
      localToken &&
      localToken === pending.token,
    );
    if (special && isMatchingLocalClipboard && pending?.mode === "cut") {
      options.onFeedback("pasteRejected");
      return;
    }
    const matchingFormatSource =
      isMatchingLocalClipboard && pending?.mode === "copy" && pending.localTokenWritten
        ? pending
        : undefined;
    if ((kind === "formats" || (special && isLocalOnlySpecial(special))) && !matchingFormatSource) {
      options.onFeedback(
        kind === "formats" && !special?.link ? "formatsUnavailable" : "pasteRejected",
      );
      return;
    }
    if (special?.what === "column-widths" && special.transpose) {
      options.onFeedback("pasteRejected");
      return;
    }
    const resolvedSourceSheetName = matchingFormatSource
      ? resolvePendingSheetName(matchingFormatSource)
      : undefined;
    if (special?.link && resolvedSourceSheetName === undefined) {
      options.onFeedback("pasteRejected");
      return;
    }
    const rawTextValues =
      !isMatchingLocalClipboard && text !== undefined
        ? parseTsvToCellTexts(text, MAX_GRID_CLIPBOARD_CELLS)
        : undefined;
    if (rawTextValues === null) {
      options.onFeedback("rangeTooLarge");
      return;
    }
    const rawSource = isMatchingLocalClipboard ? pending?.values : rawTextValues;
    if (!rawSource) {
      options.onFeedback("missingText");
      return;
    }
    const isLocalCut = Boolean(
      !special && kind === "all" && isMatchingLocalClipboard && pending?.mode === "cut",
    );
    if (isLocalCut && pending?.revision !== getRevision()) {
      options.onFeedback("documentChanged");
      return;
    }
    const transpose = Boolean(special?.transpose);
    const decodedValues = rawTextValues
      ? rawTextValues.map((row) => row.map(parseCellInput))
      : rawSource;
    const values = transpose ? transposeMatrix(decodedValues) : decodedValues;
    const orientedRawTextValues =
      rawTextValues && transpose ? transposeMatrix(rawTextValues) : rawTextValues;
    const orientedContents =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.contents)
          : pending.contents
        : undefined;
    const orientedComputedValues =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.computedValues)
          : pending.computedValues
        : undefined;
    const orientedStyles =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.styles)
          : pending.styles
        : undefined;
    const orientedNamedStyles =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.namedStyles)
          : pending.namedStyles
        : undefined;
    const orientedHyperlinks =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.hyperlinks)
          : pending.hyperlinks
        : undefined;
    const orientedNotes =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.notes)
          : pending.notes
        : undefined;
    const orientedSparklines =
      isMatchingLocalClipboard && pending
        ? transpose
          ? transposeMatrix(pending.sparklines)
          : pending.sparklines
        : undefined;

    const size = getCellMatrixSize(values);
    if (size.rowCount * size.columnCount > MAX_GRID_CLIPBOARD_CELLS) {
      options.onFeedback("rangeTooLarge");
      return;
    }
    const selectionMode = getSelectionMode(selection);
    let targetRange: CellRange;
    let plan: GridPastePlan | null;
    let targetRawTextValues: string[][] | undefined;
    let plannedContents = orientedContents;
    let plannedComputedValues = orientedComputedValues;
    let plannedStyles = orientedStyles;
    let plannedNamedStyles = orientedNamedStyles;
    let plannedHyperlinks = orientedHyperlinks;
    let plannedNotes = orientedNotes;
    let plannedSparklines = orientedSparklines;
    let plannedSourceRange = isMatchingLocalClipboard && pending ? pending.range : undefined;

    if (special?.what === "column-widths" && selectionMode === "columns") {
      const selected = getSelectionRange(selection);
      const selectedCount = selected.end.column - selected.start.column + 1;
      const columnCount = selectedCount === 1 ? size.columnCount : selectedCount;
      if (
        (selectedCount > 1 && selectedCount % size.columnCount !== 0) ||
        columnCount > MAX_GRID_CLIPBOARD_CELLS ||
        selected.start.column + columnCount > MAX_SHEET_COLUMNS
      ) {
        options.onFeedback("rangeMismatch");
        return;
      }
      targetRange = {
        start: { row: 0, column: selected.start.column },
        end: { row: 0, column: selected.start.column + columnCount - 1 },
      };
      plan = {
        anchor: { row: 0, column: selected.start.column },
        range: targetRange,
        values: [
          Array.from({ length: columnCount }, (_, col) => values[0]![col % size.columnCount]!),
        ],
      };
    } else {
      const target = getAxisPasteTarget(selection, size, isLocalCut);
      if (!target) {
        options.onFeedback("rangeMismatch");
        return;
      }
      targetRange = target.range;
      const axis =
        selectionMode === "rows" || selectionMode === "columns" ? selectionMode : undefined;
      // Decode TSV once and keep the original fields for Text-formatted destinations.
      const plannedValues = axis ? extendAxisMatrix(values, axis, targetRange, null) : values;
      plannedContents =
        axis && orientedContents
          ? extendAxisMatrix(orientedContents, axis, targetRange, null)
          : orientedContents;
      plannedComputedValues =
        axis && orientedComputedValues
          ? extendAxisMatrix(orientedComputedValues, axis, targetRange, null)
          : orientedComputedValues;
      plannedStyles =
        axis && orientedStyles
          ? extendAxisMatrix(orientedStyles, axis, targetRange, null)
          : orientedStyles;
      plannedNamedStyles =
        axis && orientedNamedStyles
          ? extendAxisMatrix(orientedNamedStyles, axis, targetRange, null)
          : orientedNamedStyles;
      plannedHyperlinks =
        axis && orientedHyperlinks
          ? extendAxisMatrix(orientedHyperlinks, axis, targetRange, null)
          : orientedHyperlinks;
      plannedNotes =
        axis && orientedNotes
          ? extendAxisMatrix(orientedNotes, axis, targetRange, null)
          : orientedNotes;
      plannedSparklines =
        axis && orientedSparklines
          ? extendAxisMatrix(orientedSparklines, axis, targetRange, null)
          : orientedSparklines;
      plannedSourceRange =
        axis && !transpose && isMatchingLocalClipboard && pending
          ? extendAxisRange(pending.range, axis, targetRange)
          : pending?.range;
      if (
        selectionMode !== "cells" &&
        rangeContainsHiddenClipboardRows(rowVisibility.value, targetRange)
      ) {
        options.onFeedback("filteredCutUnsupported");
        return;
      }
      if (!isLocalCut && special?.what !== "column-widths") {
        const targetRows = getVisibleClipboardRows(rowVisibility.value, targetRange);
        if (!targetRows || targetRows.length === 0) {
          options.onFeedback(targetRows ? "noVisibleCells" : "rangeTooLarge");
          return;
        }
      }
      plan = createVisibleGridPastePlan(
        plannedValues,
        targetRange,
        target.active,
        rowVisibility.value,
        { pasteFromActiveCell: isLocalCut },
      );
      if (!plan) {
        options.onFeedback("rangeMismatch");
        return;
      }
      if (special?.what !== "column-widths") {
        const hasSourceMerges = Boolean(
          isMatchingLocalClipboard && pending?.mergedRanges.length,
        );
        const destSplits = rangeSplitsMergedCells(options.getSheet(), plan.range);
        const filteredMergeConflict =
          Boolean(plan.rows) &&
          (rangeIntersectsMergedCells(options.getSheet(), plan.range) || hasSourceMerges);
        if (destSplits || filteredMergeConflict) {
          options.onFeedback("mergedRangeUnsupported");
          return;
        }
      }
      targetRawTextValues =
        axis && orientedRawTextValues
          ? extendAxisMatrix(orientedRawTextValues, axis, targetRange, "")
          : orientedRawTextValues;
      if (
        targetRawTextValues &&
        (targetRawTextValues.length !== plan.values.length ||
          targetRawTextValues[0]?.length !== plan.values[0]?.length)
      ) {
        targetRawTextValues = tileCellMatrix(targetRawTextValues, getCellMatrixSize(plan.values));
      }
      if (isLocalCut && pending) {
        if (
          rangeTouchesHiddenClipboardRows(
            rowVisibility.value,
            plannedSourceRange ?? pending.range,
          ) ||
          rangeTouchesHiddenClipboardRows(rowVisibility.value, plan.range)
        ) {
          options.onFeedback("filteredCutUnsupported");
          return;
        }
      }
    }

    const planSize = getCellMatrixSize(plan.values);
    let payload: GridPastePayload;
    if (kind === "formats" && matchingFormatSource) {
      payload = {
        kind,
        plan,
        styles: tileCellMatrix(plannedStyles ?? matchingFormatSource.styles, planSize),
        namedStyles: tileCellMatrix(
          plannedNamedStyles ?? matchingFormatSource.namedStyles,
          planSize,
        ),
        conditionalFormats: matchingFormatSource.conditionalFormats,
        ...(matchingFormatSource.mergedRanges.length
          ? {
              sourceMergedRanges: transpose
                ? matchingFormatSource.mergedRanges.map((m) => ({
                    start: { row: m.start.column, column: m.start.row },
                    end: { row: m.end.column, column: m.end.row },
                  }))
                : matchingFormatSource.mergedRanges,
              mergedRanges: transpose
                ? matchingFormatSource.mergedRanges.map((m) => ({
                    start: { row: m.start.column, column: m.start.row },
                    end: { row: m.end.column, column: m.end.row },
                  }))
                : matchingFormatSource.mergedRanges,
            }
          : {}),
        sourceRange: plannedSourceRange ?? matchingFormatSource.range,
        sourceRows: matchingFormatSource.sourceRows,
        ...(special ? { special, contents: plannedContents } : {}),
      };
    } else if (kind === "values") {
      payload = {
        kind,
        plan,
        ...(targetRawTextValues ? { rawTextValues: targetRawTextValues } : {}),
        ...(special
          ? {
              special,
              ...(matchingFormatSource && plannedContents
                ? {
                    contents: plannedContents,
                    computedValues: tileCellMatrix(
                      plannedComputedValues ?? matchingFormatSource.computedValues,
                      planSize,
                    ),
                    sourceRange: plannedSourceRange ?? matchingFormatSource.range,
                    ...(matchingFormatSource.sourceRows
                      ? { sourceRows: matchingFormatSource.sourceRows }
                      : {}),
                  }
                : {}),
            }
          : {}),
      };
    } else if (isLocalCut && pending) {
      payload = {
        kind: "all",
        plan,
        moveSource: plannedSourceRange ?? pending.range,
        ...(pending.mergedRanges.length ? { mergedRanges: pending.mergedRanges } : {}),
      };
    } else if (special?.link && matchingFormatSource) {
      payload = {
        kind: "all",
        plan,
        special,
        contents: plannedContents,
        sourceRange: plannedSourceRange ?? matchingFormatSource.range,
        ...(matchingFormatSource.sourceRows ? { sourceRows: matchingFormatSource.sourceRows } : {}),
        sourceSheetId: matchingFormatSource.sheetId,
        sourceSheetName: resolvedSourceSheetName,
      };
    } else if (special?.what === "column-widths" && matchingFormatSource) {
      payload = {
        kind: "all",
        plan,
        special,
        columnWidths: [...matchingFormatSource.columnWidths],
      };
    } else if (special?.what === "notes" && matchingFormatSource) {
      payload = {
        kind: "all",
        plan,
        special,
        contents: plannedContents,
        notes: tileCellMatrix(plannedNotes ?? matchingFormatSource.notes, planSize),
      };
    } else if (special?.what === "validations" && matchingFormatSource) {
      payload = {
        kind: "all",
        plan,
        special,
        contents: plannedContents,
        sourceRange: plannedSourceRange ?? matchingFormatSource.range,
        ...(matchingFormatSource.sourceRows ? { sourceRows: matchingFormatSource.sourceRows } : {}),
        dataValidations: matchingFormatSource.dataValidations.map(cloneDataValidationRule),
      };
    } else if (special?.what === "formulas" && matchingFormatSource) {
      payload = {
        kind: "all",
        plan,
        special,
        contents: plannedContents,
        computedValues: tileCellMatrix(
          plannedComputedValues ?? matchingFormatSource.computedValues,
          planSize,
        ),
        sourceRange: plannedSourceRange ?? matchingFormatSource.range,
        ...(matchingFormatSource.sourceRows ? { sourceRows: matchingFormatSource.sourceRows } : {}),
        ...(targetRawTextValues ? { rawTextValues: targetRawTextValues } : {}),
      };
    } else {
      payload = {
        kind: "all",
        plan,
        ...(special ? { special } : {}),
        contents: isMatchingLocalClipboard && pending ? plannedContents : undefined,
        computedValues:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedComputedValues ?? pending.computedValues, planSize)
            : undefined,
        sourceRange: isMatchingLocalClipboard && pending ? plannedSourceRange : undefined,
        ...(isMatchingLocalClipboard && pending?.sourceRows
          ? { sourceRows: pending.sourceRows }
          : {}),
        styles:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedStyles ?? pending.styles, planSize)
            : undefined,
        namedStyles:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedNamedStyles ?? pending.namedStyles, planSize)
            : undefined,
        hyperlinks:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedHyperlinks ?? pending.hyperlinks, planSize)
            : undefined,
        sparklines:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedSparklines ?? pending.sparklines, planSize)
            : undefined,
        notes:
          isMatchingLocalClipboard && pending
            ? tileCellMatrix(plannedNotes ?? pending.notes, planSize)
            : undefined,
        ...(isMatchingLocalClipboard && pending
          ? {
              conditionalFormats: pending.conditionalFormats,
              dataValidations: pending.dataValidations.map(cloneDataValidationRule),
              ...(pending.mergedRanges.length
                ? {
                    mergedRanges: transpose
                      ? pending.mergedRanges.map((m) => ({
                          start: { row: m.start.column, column: m.start.row },
                          end: { row: m.end.column, column: m.end.row },
                        }))
                      : pending.mergedRanges,
                  }
                : {}),
              sourceSheetId: pending.sheetId,
              sourceSheetName: resolvedSourceSheetName ?? pending.sourceSheetName,
            }
          : {}),
        ...(targetRawTextValues ? { rawTextValues: targetRawTextValues } : {}),
      };
    }
    if (payload.kind === "all" && payload.sparklines && !payload.moveSource) {
      payload.sparklines = copySparklineGroups(payload.sparklines, createBrowserIdFactory());
    }
    let result: GridPasteResult;
    try {
      result = options.onPaste(payload);
    } catch {
      result = { ok: false, reason: "pasteRejected" };
    }
    if (!result.ok) {
      options.onFeedback(result.reason);
      return;
    }
    if (isLocalCut) {
      pendingClipboard.value = null;
    }
    options.onFeedback(
      isLocalCut
        ? "moved"
        : kind === "values"
          ? "valuesPasted"
          : kind === "formats"
            ? "formatsPasted"
            : "pasted",
    );
  }

  async function pasteClipboardEventTransfer(
    eventTransfer: GridClipboardTransfer,
    selection: CellSelection,
    operation: number,
    sheetId: string,
    revision: number,
  ): Promise<void> {
    let transfer = eventTransfer;
    try {
      if (nativeWrite) await nativeWrite;
      const asyncTransfer = await clipboardPort.read({ preferAsync: true });
      const matches = areGridClipboardTextsEqual(eventTransfer.text, asyncTransfer.text);
      transfer = {
        text: eventTransfer.text,
        // A later clipboard item must not turn captured external text into a local cut.
        localToken:
          matches && !asyncTransfer.invalidFloatingImage ? asyncTransfer.localToken : undefined,
        ...(matches && asyncTransfer.invalidFloatingImage
          ? {
              invalidFloatingImage: true,
              ...(asyncTransfer.unsupportedFloatingImage ? { unsupportedFloatingImage: true } : {}),
            }
          : {}),
      };
    } catch {
      // The synchronous event payload remains the safe text-only fallback.
    }
    if (operation !== clipboardOperation || options.getSheet().id !== sheetId) {
      return;
    }
    if (revision !== getRevision()) {
      options.onFeedback("documentChanged");
      return;
    }
    if (
      !transfer.unsupportedFloatingImage &&
      pendingClipboard.value &&
      transfer.localToken !== pendingClipboard.value.token
    ) {
      pendingClipboard.value = null;
    }
    options.onReadTransfer?.(transfer);
    pasteTransfer(transfer, selection, "all");
  }

  function onPaste(event: ClipboardEvent): void {
    if (options.isEditing() || options.isComposing()) {
      return;
    }
    event.preventDefault();
    if (!canPaste()) {
      return;
    }

    const data = event.clipboardData;
    if (!data) {
      options.onFeedback("unavailable");
      return;
    }
    const types = Array.from(data.types);
    const operation = ++clipboardOperation;
    const sheetId = options.getSheet().id;
    const revision = getRevision();
    const selection = cloneSelection(options.getSelection());
    const transfer: GridClipboardTransfer = {
      text: types.includes("text/plain") ? data.getData("text/plain") : undefined,
      localToken: readGridClipboardLocalToken(data),
      imageFile: data.files
        ? Array.from(data.files).find((file) => file.type.startsWith("image/"))
        : undefined,
    };
    if (!transfer.localToken && pendingClipboard.value?.localTokenWritten) {
      void pasteClipboardEventTransfer(transfer, selection, operation, sheetId, revision);
      return;
    }
    if (
      !transfer.unsupportedFloatingImage &&
      pendingClipboard.value &&
      transfer.localToken !== pendingClipboard.value.token
    ) {
      pendingClipboard.value = null;
    }
    options.onReadTransfer?.(transfer);
    pasteTransfer(transfer, selection, "all");
  }

  async function pasteSelection(
    kind: GridPasteKind = "all",
    special?: GridPasteSpecialOptions,
  ): Promise<void> {
    if (!canPaste()) {
      return;
    }
    if (special?.what === "column-widths" && special.transpose) {
      options.onFeedback("pasteRejected");
      return;
    }
    const operation = ++clipboardOperation;
    const sheetId = options.getSheet().id;
    const revision = getRevision();
    const selection = cloneSelection(options.getSelection());
    let transfer: GridClipboardTransfer;
    try {
      if (nativeWrite) await nativeWrite;
      transfer = await clipboardPort.read();
    } catch {
      if (operation !== clipboardOperation || options.getSheet().id !== sheetId) return;
      if (revision !== getRevision()) {
        options.onFeedback("documentChanged");
        return;
      }
      const pending = pendingClipboard.value;
      if (
        pending &&
        (pending.mode === "copy" || (pending.sheetId === sheetId && pending.revision === revision))
      ) {
        pasteTransfer({ text: pending.text, localToken: pending.token }, selection, kind, special);
      } else if (!options.onReadUnavailable?.(selection)) {
        options.onFeedback("unavailable");
      }
      return;
    }
    if (operation !== clipboardOperation || options.getSheet().id !== sheetId) {
      return;
    }
    if (revision !== getRevision()) {
      options.onFeedback("documentChanged");
      return;
    }
    if (
      !transfer.unsupportedFloatingImage &&
      pendingClipboard.value &&
      transfer.localToken !== pendingClipboard.value.token
    ) {
      pendingClipboard.value = null;
    }
    options.onReadTransfer?.(transfer);
    pasteTransfer(transfer, selection, kind, special);
  }

  async function pasteSpecial(special: GridPasteSpecialOptions): Promise<void> {
    const normalized: GridPasteSpecialOptions = {
      what: special.what,
      operation: special.operation ?? "none",
      skipBlanks: Boolean(special.skipBlanks),
      transpose: Boolean(special.transpose),
      link: Boolean(special.link),
    };
    await pasteSelection(specialToPasteKind(normalized), normalized);
  }

  function requestPasteSpecialDialog(): boolean {
    if (!canPaste()) return false;
    if (pendingClipboard.value?.mode === "cut") {
      options.onFeedback("pasteRejected");
      return false;
    }
    pasteSpecialDialogOpen.value = true;
    return true;
  }

  function closePasteSpecialDialog(): void {
    pasteSpecialDialogOpen.value = false;
  }

  function clearPendingClipboard(): void {
    clipboardOperation += 1;
    pendingClipboard.value = null;
  }

  watch(
    () => options.getSheet().id,
    () => {
      clipboardOperation++;
      pasteSpecialDialogOpen.value = false;
      if (pendingClipboard.value?.mode === "cut") pendingClipboard.value = null;
    },
    { flush: "sync" },
  );

  return {
    hasPendingClipboard: computed(() =>
      Boolean(
        pendingClipboard.value &&
        (pendingClipboard.value.mode === "copy" ||
          pendingClipboard.value.sheetId === options.getSheet().id),
      ),
    ),
    canPasteFormats: computed(() => {
      const pending = pendingClipboard.value;
      return Boolean(pending?.mode === "copy" && pending.localTokenWritten);
    }),
    pasteSpecialDialogOpen,
    clipboardMode,
    clipboardRange,
    cutDisabledReason,
    getPasteSpecialContext,
    requestPasteSpecialDialog,
    closePasteSpecialDialog,
    clearPendingClipboard,
    copySelection: () => writeSelectionToClipboard("copy"),
    cutSelection: () => writeSelectionToClipboard("cut"),
    onCopy,
    onCut,
    onPaste,
    pasteCapturedText: (text: string) => {
      if (!canPaste()) return;
      clearPendingClipboard();
      options.onReadTransfer?.({ text });
      pasteTransfer({ text }, cloneSelection(options.getSelection()), "all");
    },
    pasteSelection,
    pasteSpecial,
    pasteFormatsSelection: () => pasteSelection("formats"),
    pasteValuesSelection: () => pasteSelection("values"),
  };
}
