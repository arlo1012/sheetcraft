import type { ComputedRef, Ref } from "vue";
import { doMergedCellRangesIntersect } from "@sheetcraft/core";
import {
  getCellMatrixSize,
  tileCellMatrix,
  type CellValueMatrix,
} from "@sheetcraft/core/clipboard";
import {
  createAdjustCellIndentCommand,
  createAdjustCellNumberFormatDecimalsCommand,
  createApplyCellBordersCommand,
  createApplyCellFormatCommand,
  createApplyCellStyleCommand,
  createBatchCommandsCommand,
  createClearSheetConditionalFormatsCommand,
  createConvertCellValueTypeCommand,
  createMergeCellsCommand,
  createSetSheetConditionalFormatsCommand,
  createUnmergeCellsCommand,
  type CellFormatChange,
  type CellMergeMode,
  type CellValueConversionMode,
  type CellValueConversionOptions,
  type WorkbookCommand,
  type WorkbookOperation,
} from "@sheetcraft/core/commands";
import {
  cloneConditionalFormatRule,
  type SheetConditionalFormatRule,
} from "@sheetcraft/core/conditional-formatting";
import type { ExcelDateSystem } from "@sheetcraft/core/formula";
import { formatComputedValueForDisplay } from "@sheetcraft/core/input";
import {
  CELL_STYLE_KEYS,
  cloneCellStyle,
  type CellBorderAction,
  type CellBorderFormatPatch,
  type CellStyle,
  type CellStylePatch,
} from "@sheetcraft/core/style";
import {
  classifyStyleRange,
  getMultiRangeSelectionCellStyleState,
  getSelectionBorderState,
  isCellStyleRangeSupported,
  type SelectionBorderState,
  type SelectionCellStyleState,
} from "@sheetcraft/core/style-state";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  getColumnStyle,
  getDefaultSheetStyle,
  getRowStyle,
  type CellAddress,
  type CellRange,
  type Sheet,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import {
  getCellFormatBorderCapabilities,
  type CellFormatBorderCapabilities,
} from "../../modules/cell-format/border-capabilities";
import type { ConditionalFormatSheetChange } from "../../modules/conditional-formatting/conditional-format-manager-types";
import type { MergeCellsState } from "../../modules/home-tools/components/data-tool-state";
import {
  createGridClipboardRowVisibility,
  createVisibleGridPastePlan,
  getContainedMergedCells,
  getVisibleClipboardRows,
  rangeIntersectsMergedCells,
  rangeSplitsMergedCells,
} from "../../modules/sheet-grid/gridClipboardRows";
import {
  getCellRangeStyles,
  gridClipboardMessageKey,
  type CellStyleMatrix,
  type GridPastePayload,
  type GridPasteResult,
} from "../../modules/sheet-grid/useGridClipboard";
import type { MessageKey, MessageParams } from "../../shared/i18n";

export type FormatPainterSource = {
  values: CellValueMatrix;
  styles: CellStyleMatrix;
  axis?: "rows" | "columns";
  axisStyles?: Array<CellStyle | undefined>;
  mergedRanges?: CellRange[];
};

export type CellFormatSelection = {
  sheetId: string;
  range: CellRange;
  ranges?: CellRange[];
  generation: number;
  state: SelectionCellStyleState;
  borderState: SelectionBorderState;
  borderCapabilities: CellFormatBorderCapabilities;
  mergeState: {
    canMerge: boolean;
    canUnmerge: boolean;
    merged: "on" | "off" | "mixed";
  };
  sampleValue: string | number | boolean | null;
  dateSystem: ExcelDateSystem;
};

export type ConditionalFormattingSelection = {
  sheetId: string;
  generation: number;
  range: CellRange;
  rules: SheetConditionalFormatRule[];
  sampleValue?: string | number | boolean | null;
};

type FeedbackState = {
  key: MessageKey;
  params?: MessageParams;
};

type WorkspaceControllerFormattingOptions = {
  getWorkbook: () => Workbook;
  activeSheet: ComputedRef<Sheet>;
  activeAddress: ComputedRef<CellAddress>;
  activeSelectionRange: ComputedRef<CellRange>;
  activeSelectionRanges?: ComputedRef<readonly CellRange[]>;
  activeSheetEvaluator: ComputedRef<SheetEvaluator>;
  isFormattingSupported: ComputedRef<boolean>;
  mergeState: ComputedRef<MergeCellsState>;
  workbookGeneration: Ref<number>;
  formatPainterSource: Ref<FormatPainterSource | undefined>;
  formatPainterSticky?: Ref<boolean>;
  locale: Ref<string>;
  getCellFormatMergeState: (sheet: Sheet, range: CellRange) => CellFormatSelection["mergeState"];
  execute: (command: WorkbookCommand, operation?: WorkbookOperation) => boolean;
  executeFeature: (
    createCommand: () => WorkbookCommand,
    operation: WorkbookOperation,
    unavailableKey: MessageKey,
  ) => boolean;
  pasteCells: (payload: GridPastePayload) => GridPasteResult;
  flushPendingGridEdit: () => boolean;
  clearGridClipboard: () => void;
  focusGrid: () => void;
  showWorkspaceStatus: (status: FeedbackState) => void;
  clearWorkspaceStatus: () => void;
};

/** Owns cell merge, styling, borders, number conversion, conditional formatting, and format-painter commands for WorkspaceController. */
export function useWorkspaceControllerFormatting(options: WorkspaceControllerFormattingOptions) {
  const {
    activeSheet,
    activeAddress,
    activeSelectionRange,
    activeSheetEvaluator,
    isFormattingSupported,
    mergeState,
    workbookGeneration,
    formatPainterSource,
    locale,
  } = options;

  function getTargetRanges(): readonly CellRange[] {
    const ranges = options.activeSelectionRanges?.value;
    return ranges && ranges.length > 0 ? ranges : [activeSelectionRange.value];
  }

  function mergeSelection(mode: CellMergeMode = "all"): void {
    if (!(mergeState.value.availableModes?.[mode] ?? mergeState.value.canMerge)) {
      options.showWorkspaceStatus({ key: "workspace.mergeUnavailable" });
      return;
    }
    if (
      options.executeFeature(
        () =>
          createMergeCellsCommand(
            activeSheet.value.id,
            activeSelectionRange.value,
            mode,
            mode === "content" ? locale.value : undefined,
          ),
        "cells.merge",
        "workspace.mergeUnavailable",
      )
    ) {
      options.clearGridClipboard();
    }
  }

  function unmergeSelection(): void {
    if (!mergeState.value.canUnmerge) {
      options.showWorkspaceStatus({ key: "workspace.mergeUnavailable" });
      return;
    }
    if (
      options.executeFeature(
        () => createUnmergeCellsCommand(activeSheet.value.id, activeSelectionRange.value),
        "cells.unmerge",
        "workspace.mergeUnavailable",
      )
    ) {
      options.clearGridClipboard();
    }
  }

  function applyCellStyle(patch: CellStylePatch): void {
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const ranges = getTargetRanges();
    const sheetId = activeSheet.value.id;
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) => createApplyCellStyleCommand(sheetId, range, patch)),
          )
        : createApplyCellStyleCommand(sheetId, ranges[0]!, patch);
    options.execute(command, "format.cells");
    options.clearWorkspaceStatus();
  }

  function convertNumberType(
    mode: CellValueConversionMode,
    scope: "cell" | "selection" | "sheet" = "selection",
    conversionOptions?: CellValueConversionOptions,
  ): void {
    if (activeSheet.value.properties.protected || !options.flushPendingGridEdit()) return;
    try {
      const range =
        scope === "cell"
          ? { start: activeAddress.value, end: activeAddress.value }
          : scope === "sheet"
            ? {
                start: { row: 0, column: 0 },
                end: { row: MAX_SHEET_ROWS - 1, column: MAX_SHEET_COLUMNS - 1 },
              }
            : activeSelectionRange.value;
      const command = createConvertCellValueTypeCommand(
        activeSheet.value,
        range,
        mode,
        conversionOptions,
      );
      if (command.changes.length === 0) {
        options.showWorkspaceStatus({ key: "workspace.conversionNoMatch" });
        return;
      }
      if (options.execute(command, "cells.edit")) {
        options.showWorkspaceStatus({
          key: "workspace.conversionCompleted",
          params: { count: command.changes.length },
        });
      }
    } catch {
      options.showWorkspaceStatus({ key: "workspace.conversionUnavailable" });
    }
  }

  function applyCellBorders(action: CellBorderAction): void {
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const ranges = getTargetRanges();
    const sheetId = activeSheet.value.id;
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) => createApplyCellBordersCommand(sheetId, range, action)),
          )
        : createApplyCellBordersCommand(sheetId, ranges[0]!, action);
    options.execute(command, "format.borders");
    options.clearWorkspaceStatus();
  }

  function captureCellFormatSelection(): CellFormatSelection | undefined {
    if (
      !isFormattingSupported.value ||
      (activeSheet.value.properties.protected && !activeSheet.value.protection?.formatCells)
    )
      return;
    const sheet = activeSheet.value;
    const ranges = getTargetRanges().map((entry) => ({
      start: { ...entry.start },
      end: { ...entry.end },
    }));
    const range = ranges[0]!;
    const value = activeSheetEvaluator.value.getComputedValue(activeAddress.value);
    return {
      sheetId: sheet.id,
      range,
      ranges,
      generation: workbookGeneration.value,
      state: getMultiRangeSelectionCellStyleState(sheet, ranges),
      borderState: getSelectionBorderState(sheet, range),
      borderCapabilities: getCellFormatBorderCapabilities(range, sheet.mergedCells),
      mergeState: {
        ...options.getCellFormatMergeState(sheet, range),
        ...(sheet.properties.protected ? { canMerge: false, canUnmerge: false } : {}),
      },
      sampleValue:
        typeof value === "object" && value !== null ? formatComputedValueForDisplay(value) : value,
      dateSystem: options.getWorkbook().dateSystem,
    };
  }

  function captureConditionalFormattingSelection(): ConditionalFormattingSelection | undefined {
    if (activeSheet.value.properties.protected) return;
    const range = activeSelectionRange.value;
    const value = activeSheetEvaluator.value.getComputedValue(range.start);
    return {
      sheetId: activeSheet.value.id,
      generation: workbookGeneration.value,
      sampleValue:
        typeof value === "object" && value !== null ? formatComputedValueForDisplay(value) : value,
      range: { start: { ...range.start }, end: { ...range.end } },
      rules: (activeSheet.value.conditionalFormats ?? []).map(cloneConditionalFormatRule),
    };
  }

  function setConditionalFormats(
    rules: readonly SheetConditionalFormatRule[],
    target: ConditionalFormattingSelection,
  ): boolean {
    const sheet = options.getWorkbook().sheets.get(target.sheetId);
    if (target.generation !== workbookGeneration.value || !sheet || sheet.properties.protected) {
      return false;
    }
    options.execute(createSetSheetConditionalFormatsCommand(target.sheetId, rules), "format.cells");
    return true;
  }

  /**
   * Applies the manager's changed sheets as individual Core commands. Validate and
   * construct every command before mutation so a later protected/missing sheet
   * cannot leave an earlier sheet saved on its own.
   */
  function setConditionalFormatsForSheets(
    changes: readonly ConditionalFormatSheetChange[],
    generation: number,
  ): boolean {
    if (generation !== workbookGeneration.value) return false;

    const commands: WorkbookCommand[] = [];
    const workbook = options.getWorkbook();
    for (const change of changes) {
      const sheet = workbook.sheets.get(change.sheetId);
      if (!sheet || sheet.properties.protected) return false;
      if (JSON.stringify(sheet.conditionalFormats ?? []) === JSON.stringify(change.rules)) continue;
      commands.push(createSetSheetConditionalFormatsCommand(change.sheetId, change.rules));
    }

    for (const command of commands) options.execute(command, "format.cells");
    return true;
  }

  function clearConditionalFormats(scope: "selection" | "sheet"): boolean {
    const sheet = activeSheet.value;
    if (sheet.properties.protected) return false;
    if (scope === "selection") {
      const ranges = getTargetRanges();
      const command =
        ranges.length > 1
          ? createBatchCommandsCommand(
              ranges.map((range) => createClearSheetConditionalFormatsCommand(sheet.id, range)),
            )
          : createClearSheetConditionalFormatsCommand(sheet.id, ranges[0]!);
      return options.execute(command, "format.cells");
    }
    return options.execute(
      createClearSheetConditionalFormatsCommand(sheet.id, undefined),
      "format.cells",
    );
  }

  function applyCellFormat(change: CellFormatChange, target: CellFormatSelection): boolean {
    const sheet = options.getWorkbook().sheets.get(target.sheetId);
    if (
      target.generation !== workbookGeneration.value ||
      !sheet ||
      (sheet.properties.protected && !sheet.protection?.formatCells)
    ) {
      return false;
    }
    const ranges = target.ranges?.length ? target.ranges : [target.range];
    if (!ranges.every((range) => isCellStyleRangeSupported(range))) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return false;
    }
    if (change.merge === true && !target.mergeState.canMerge) {
      options.showWorkspaceStatus({ key: "workspace.mergeUnavailable" });
      return false;
    }
    if (
      Object.keys(change.style ?? {}).length === 0 &&
      (change.borders?.length ?? 0) === 0 &&
      Object.keys(change.borderFormat ?? {}).length === 0 &&
      change.merge === undefined
    )
      return true;
    const mergeWillChange =
      change.merge !== undefined &&
      ranges.some((range) =>
        change.merge
          ? !sheet.mergedCells.some((merged) => doMergedCellRangesIntersect(merged, range))
          : sheet.mergedCells.some((merged) => doMergedCellRangesIntersect(merged, range)),
      );
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) => createApplyCellFormatCommand(target.sheetId, range, change)),
          )
        : createApplyCellFormatCommand(target.sheetId, ranges[0]!, change);
    const changed = options.execute(command, "format.cells");
    if (changed && mergeWillChange) options.clearGridClipboard();
    options.clearWorkspaceStatus();
    return true;
  }

  function updateBorderFormat(patch: CellBorderFormatPatch): void {
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const ranges = getTargetRanges();
    const sheetId = activeSheet.value.id;
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) =>
              createApplyCellFormatCommand(sheetId, range, { borderFormat: patch }),
            ),
          )
        : createApplyCellFormatCommand(sheetId, ranges[0]!, { borderFormat: patch });
    options.execute(command, "format.borders");
    options.clearWorkspaceStatus();
  }

  function adjustNumberFormatDecimals(delta: -1 | 1): void {
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const ranges = getTargetRanges();
    const sheetId = activeSheet.value.id;
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) =>
              createAdjustCellNumberFormatDecimalsCommand(sheetId, range, delta),
            ),
          )
        : createAdjustCellNumberFormatDecimalsCommand(sheetId, ranges[0]!, delta);
    options.execute(command, "format.cells");
    options.clearWorkspaceStatus();
  }

  function adjustIndent(delta: -1 | 1): void {
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const ranges = getTargetRanges();
    const sheetId = activeSheet.value.id;
    const command =
      ranges.length > 1
        ? createBatchCommandsCommand(
            ranges.map((range) => createAdjustCellIndentCommand(sheetId, range, delta)),
          )
        : createAdjustCellIndentCommand(sheetId, ranges[0]!, delta);
    options.execute(command, "format.cells");
    options.clearWorkspaceStatus();
  }

  function cancelFormatPainter(): void {
    formatPainterSource.value = undefined;
    if (options.formatPainterSticky) options.formatPainterSticky.value = false;
    options.clearWorkspaceStatus();
  }

  function styleToReplacePatch(style: CellStyle | undefined): CellStylePatch {
    const patch: CellStylePatch = {};
    for (const key of CELL_STYLE_KEYS) {
      const value = style?.[key];
      Object.assign(patch, { [key]: value === undefined ? null : value });
    }
    return patch;
  }

  function activateFormatPainter(sticky = false): void {
    if (formatPainterSource.value && !sticky) {
      cancelFormatPainter();
      return;
    }
    if (!isFormattingSupported.value) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const sheet = activeSheet.value;
    const range = activeSelectionRange.value;
    const rangeKind = classifyStyleRange(range);
    if (rangeKind === "rows" || rangeKind === "columns") {
      const def = getDefaultSheetStyle(sheet);
      const axisStyles: Array<CellStyle | undefined> = [];
      if (rangeKind === "rows") {
        for (let r = range.start.row; r <= range.end.row; r += 1) {
          const rStyle = getRowStyle(sheet, r);
          const merged = def || rStyle ? { ...def, ...rStyle } : undefined;
          axisStyles.push(cloneCellStyle(merged));
        }
      } else {
        for (let c = range.start.column; c <= range.end.column; c += 1) {
          const cStyle = getColumnStyle(sheet, c);
          const merged = def || cStyle ? { ...def, ...cStyle } : undefined;
          axisStyles.push(cloneCellStyle(merged));
        }
      }
      formatPainterSource.value = {
        values: [[null]],
        styles: [[axisStyles[0] ?? null]],
        axis: rangeKind,
        axisStyles,
      };
      if (options.formatPainterSticky) options.formatPainterSticky.value = sticky;
      options.clearWorkspaceStatus();
      options.focusGrid();
      return;
    }
    const rows = getVisibleClipboardRows(
      createGridClipboardRowVisibility(sheet, activeSheetEvaluator.value),
      range,
    );
    const compressed = Boolean(rows && rows.length !== range.end.row - range.start.row + 1);
    if (
      !rows?.length ||
      rangeSplitsMergedCells(sheet, range) ||
      (compressed && rangeIntersectsMergedCells(sheet, range))
    ) {
      options.showWorkspaceStatus({
        key: rows?.length ? "clipboard.mergedRangeUnsupported" : "clipboard.noVisibleCells",
      });
      return;
    }
    const mergedRanges = compressed ? [] : getContainedMergedCells(sheet, range);
    const rowRanges = rows.map((row) => ({
      start: { row, column: range.start.column },
      end: { row, column: range.end.column },
    }));
    const styles = rowRanges.flatMap((rowRange) => getCellRangeStyles(sheet, rowRange));
    formatPainterSource.value = {
      values: styles.map((row) => row.map(() => null)),
      styles,
      ...(mergedRanges.length ? { mergedRanges } : {}),
    };
    if (options.formatPainterSticky) options.formatPainterSticky.value = sticky;
    options.clearWorkspaceStatus();
    options.focusGrid();
  }

  function applyFormatPainterTarget(range: CellRange): void {
    const source = formatPainterSource.value;
    if (!source) {
      return;
    }
    if (!isCellStyleRangeSupported(range)) {
      options.showWorkspaceStatus({ key: "format.selectionTooLarge" });
      return;
    }
    const targetKind = classifyStyleRange(range);
    if (targetKind !== "cells" || source.axisStyles) {
      const sheetId = activeSheet.value.id;
      const sampleStyles = source.axisStyles ?? [source.styles[0]?.[0] ?? undefined];
      const commands: WorkbookCommand[] = [];
      if (targetKind === "rows") {
        const start = Math.min(range.start.row, range.end.row);
        const end = Math.max(range.start.row, range.end.row);
        for (let r = start; r <= end; r += 1) {
          const s = sampleStyles[(r - start) % sampleStyles.length];
          commands.push(
            createApplyCellStyleCommand(
              sheetId,
              { start: { row: r, column: 0 }, end: { row: r, column: MAX_SHEET_COLUMNS - 1 } },
              styleToReplacePatch(s),
            ),
          );
        }
      } else if (targetKind === "columns") {
        const start = Math.min(range.start.column, range.end.column);
        const end = Math.max(range.start.column, range.end.column);
        for (let c = start; c <= end; c += 1) {
          const s = sampleStyles[(c - start) % sampleStyles.length];
          commands.push(
            createApplyCellStyleCommand(
              sheetId,
              { start: { row: 0, column: c }, end: { row: MAX_SHEET_ROWS - 1, column: c } },
              styleToReplacePatch(s),
            ),
          );
        }
      } else {
        commands.push(
          createApplyCellStyleCommand(sheetId, range, styleToReplacePatch(sampleStyles[0])),
        );
      }
      const command =
        commands.length === 1 ? commands[0]! : createBatchCommandsCommand(commands);
      options.execute(command, "format.cells");
      if (!options.formatPainterSticky?.value) {
        formatPainterSource.value = undefined;
      }
      options.clearWorkspaceStatus();
      return;
    }
    const plan = createVisibleGridPastePlan(
      source.values,
      range,
      range.start,
      createGridClipboardRowVisibility(activeSheet.value, activeSheetEvaluator.value),
    );
    if (!plan) {
      options.showWorkspaceStatus({ key: "workspace.formatPainterRangeMismatch" });
      return;
    }
    const result = options.pasteCells({
      kind: "formats",
      plan,
      styles: tileCellMatrix(source.styles, getCellMatrixSize(plan.values)),
      ...(source.mergedRanges?.length ? { mergedRanges: source.mergedRanges } : {}),
    });
    if (!result.ok) {
      options.showWorkspaceStatus({ key: gridClipboardMessageKey(result.reason) });
      return;
    }
    if (!options.formatPainterSticky?.value) {
      formatPainterSource.value = undefined;
    }
    options.clearWorkspaceStatus();
  }

  return {
    mergeSelection,
    unmergeSelection,
    applyCellStyle,
    convertNumberType,
    applyCellBorders,
    captureCellFormatSelection,
    captureConditionalFormattingSelection,
    setConditionalFormats,
    setConditionalFormatsForSheets,
    clearConditionalFormats,
    applyCellFormat,
    updateBorderFormat,
    adjustNumberFormatDecimals,
    adjustIndent,
    activateFormatPainter,
    cancelFormatPainter,
    applyFormatPainterTarget,
  };
}
