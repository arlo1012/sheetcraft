import { computed, getCurrentScope, onScopeDispose, shallowRef, ref, watch } from "vue";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import {
  applyWorkbookCommand,
  createSetSheetDrawingsCommand,
  type WorkbookCommand,
} from "@sheetcraft/core/commands";
import {
  normalizeSheetChart,
  getSheetChartData,
  getSheetChartSourceData,
  type ChartType,
  type SheetChart,
} from "@sheetcraft/core/sheet-charts";
import type { SheetChartDrawing, SheetDrawing } from "@sheetcraft/core/sheet-drawings";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  type Workbook,
  type Sheet,
  type CellAddress,
  type CellRange,
  type SheetEvaluator,
} from "@sheetcraft/core/workbook";
import { resolveDataRange } from "@sheetcraft/core/data-range";
import {
  normalizeChartComboSeriesChanges,
  planChartColumnLineCombo,
  type ChartComboSeriesChange,
} from "@sheetcraft/core/chart-combo";
import { inferChartInsertHeaders } from "./chart-insert-headers";
import { reconcileChartRangeSeriesForRange } from "@sheetcraft/core/chart-range-series";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import { resolveRangeReference } from "../../shared/range-reference/formatRangeReference";
import { preflightChartDataTable } from "./chart-data-table-preflight";
import {
  applyChartDesignIntent,
  normalizeChartInsertIntent,
  applyScatterInsertChoice,
  applyPieInsertChoice,
  type ChartInsertIntent,
} from "./chart-design-intents";

type ChartTarget = {
  workbook: Workbook;
  generation: number | undefined;
  sheet: Sheet;
  report?: SheetPivotTable;
  existing?: SheetChartDrawing;
  existingFingerprint?: string;
};
type ChartDialog = ChartTarget & {
  dialogId: number;
  drawingId: string;
  initial: SheetChartDrawing;
  comboRecipe: boolean;
  sourceFingerprint: string;
  isCurrent: () => boolean;
  confirm: (
    drawing: SheetChartDrawing,
    source: string,
    comboChanges?: readonly ChartComboSeriesChange[],
  ) => Promise<void>;
  close: () => void;
  editPivot: (id: string) => void;
};
/** Place a newly inserted chart beside (or below) its source range and stagger stacked anchors. */
export function resolveNewChartAnchor(
  sheet: Sheet,
  range: CellRange | null,
  fallback: CellAddress,
): { anchor: CellAddress; offsetX: number; offsetY: number } {
  let anchor: CellAddress;
  if (range) {
    if (range.end.column + 2 < MAX_SHEET_COLUMNS) {
      anchor = { row: range.start.row, column: range.end.column + 2 };
    } else if (range.end.row + 2 < MAX_SHEET_ROWS) {
      anchor = { row: range.end.row + 2, column: range.start.column };
    } else {
      anchor = { ...fallback };
    }
  } else {
    anchor = { ...fallback };
  }
  const existingAtAnchor = (sheet.drawings ?? []).filter(
    (item) =>
      item.kind === "chart" &&
      item.anchor.row === anchor.row &&
      item.anchor.column === anchor.column,
  ).length;
  return {
    anchor,
    offsetX: 8 + existingAtAnchor * 24,
    offsetY: 8 + existingAtAnchor * 24,
  };
}

export function useChartActions(options: {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getRange: () => CellRange;
  getEvaluator: () => SheetEvaluator;
  getGeneration?: () => number;
  getRevision?: () => number;
  isBusy: () => boolean;
  flush: () => boolean;
  execute: (command: WorkbookCommand) => unknown;
  name: () => string;
  title?: () => string;
  onInserted?: (drawingId: string) => void;
  onEditPivot?: (id: string) => void;
}) {
  const dialog = shallowRef<ChartDialog>();
  const editing = computed(() => dialog.value?.initial);
  const error = ref(false);
  const idFactory = createBrowserIdFactory();
  let dialogId = 0;
  let operation = 0;
  let confirming = false;
  let disposed = false;
  const allowed = (sheet: Sheet) =>
    !disposed && !options.isBusy() && canUseSheetPermission(sheet, "editObjects");
  function chartFingerprint(chart: SheetChart): string {
    return JSON.stringify(normalizeSheetChart(chart));
  }
  function hasTargetIdentity(target: ChartTarget): boolean {
    if (target.existing) {
      try {
        if (chartFingerprint(target.existing.chart) !== target.existingFingerprint) return false;
      } catch {
        return false;
      }
    }
    return (
      !disposed &&
      target.workbook === options.getWorkbook() &&
      target.generation === options.getGeneration?.() &&
      target.sheet === options.getSheet() &&
      target.workbook.sheets.get(target.sheet.id) === target.sheet &&
      (!target.report || target.sheet.pivotTables?.includes(target.report) === true) &&
      (!target.existing || target.sheet.drawings?.includes(target.existing) === true)
    );
  }
  function isCurrent(target: ChartDialog): boolean {
    return dialog.value === target && hasTargetIdentity(target);
  }
  if (getCurrentScope()) {
    watch([options.getWorkbook, options.getSheet, () => options.getGeneration?.()], () => close(), {
      flush: "sync",
    });
    watch(
      () => {
        void options.getRevision?.();
        return !dialog.value || hasTargetIdentity(dialog.value);
      },
      (valid) => {
        if (!valid && !confirming) close();
      },
      { flush: "sync" },
    );
    onScopeDispose(() => {
      disposed = true;
      close();
    });
  }
  function capture(reportId?: string, existing?: SheetChartDrawing): ChartTarget | undefined {
    const workbook = options.getWorkbook(),
      sheet = options.getSheet();
    const report = reportId ? sheet.pivotTables?.find((item) => item.id === reportId) : undefined;
    if (reportId && !report) return;
    let existingFingerprint: string | undefined;
    try {
      if (existing) existingFingerprint = chartFingerprint(existing.chart);
    } catch {
      return;
    }
    const target = {
      workbook,
      sheet,
      generation: options.getGeneration?.(),
      report,
      existing,
      existingFingerprint,
    };
    return hasTargetIdentity(target) ? target : undefined;
  }
  function prepare(target: ChartTarget): boolean {
    const request = ++operation;
    return (
      !confirming &&
      allowed(target.sheet) &&
      options.flush() &&
      request === operation &&
      hasTargetIdentity(target) &&
      allowed(target.sheet)
    );
  }
  function open(target: ChartTarget, initial: SheetChartDrawing, comboRecipe = false): void {
    const next: ChartDialog = {
      ...target,
      dialogId: ++dialogId,
      drawingId: initial.id,
      initial,
      comboRecipe,
      sourceFingerprint:
        initial.chart.source !== undefined
          ? JSON.stringify(normalizeSheetChart(initial.chart).source ?? null)
          : "null",
      isCurrent: () => isCurrent(next),
      confirm: (drawing, source, comboChanges) => confirm(drawing, source, comboChanges, next),
      close: () => close(next),
      editPivot: (id) => {
        if (!isCurrent(next) || next.report?.id !== id) return;
        close(next);
        options.onEditPivot?.(id);
      },
    };
    error.value = false;
    dialog.value = next;
  }
  function createDrawing(
    type: ChartType,
    name: string,
    range: CellRange | null,
    placement: { anchor: SheetChartDrawing["anchor"]; offsetX?: number; offsetY?: number },
    title = name,
  ): SheetChartDrawing {
    return {
      id: idFactory("chart"),
      kind: "chart",
      name,
      anchor: { ...placement.anchor },
      offsetX: placement.offsetX ?? 8,
      offsetY: placement.offsetY ?? 8,
      width: 480,
      height: 300,
      text: "",
      shape: "rectangle",
      fill: "#ffffff",
      stroke: "#d1d5db",
      strokeWidth: 1,
      color: "#111827",
      fontSize: 14,
      bold: false,
      italic: false,
      rotation: 0,
      chart: {
        type,
        range: range ? { start: { ...range.start }, end: { ...range.end } } : null,
        title,
        headerRow: true,
        headerColumn: type !== "scatter" && type !== "bubble",
        seriesBy: "columns",
        legend: true,
        ...(type === "pie" || type === "doughnut" || type === "stock"
          ? { elements: { legendPosition: "right" as const } }
          : {}),
        labels: false,
        stacked: false,
        showHidden: false,
      },
    };
  }
  function insert(intent: ChartInsertIntent) {
    let request: ChartInsertIntent;
    try {
      request = normalizeChartInsertIntent(intent);
    } catch {
      error.value = true;
      return;
    }
    const target = capture();
    if (!target || !prepare(target)) return;
    const selection = options.getRange();
    const range = resolveDataRange(target.sheet, selection) ?? selection;
    const type = typeof request === "string" ? request : request.type;
    const placement = resolveNewChartAnchor(target.sheet, range, selection.start);
    const drawing = createDrawing(type, options.name(), range, placement, options.title?.());
    let invalidSelection = false;
    try {
      drawing.chart = normalizeSheetChart({
        ...drawing.chart,
        ...inferChartInsertHeaders(target.sheet, drawing.chart, options.getEvaluator()),
      });
    } catch {
      // A too-large selection remains a recoverable source edit, never an
      // invalid chart model passed into the editor's setup or persisted data.
      drawing.chart = normalizeSheetChart({ ...drawing.chart, range: null });
      invalidSelection = true;
    }
    if (typeof request !== "string" && "style" in request) {
      drawing.chart = applyChartDesignIntent(drawing.chart, {
        kind: "style",
        style: request.style,
      });
      drawing.chart.labels = request.labels;
      drawing.chart.presentation = { ...drawing.chart.presentation, animated: true };
    } else if (typeof request !== "string" && "pieFamily" in request) {
      drawing.chart = applyPieInsertChoice(drawing.chart, request);
    } else if (typeof request !== "string" && "scatterStyle" in request) {
      drawing.chart = applyScatterInsertChoice(drawing.chart, request);
    } else if (typeof request !== "string")
      drawing.chart = applyChartDesignIntent(drawing.chart, {
        kind: "variant",
        variant: request.variant,
      });
    open(target, drawing, type === "combo");
    if (invalidSelection) error.value = true;
  }
  function insertPivot(id: string) {
    const target = capture(id);
    if (!target || !prepare(target) || !target.report) return;
    const report = target.report,
      range = report.outputRange;
    const placement = resolveNewChartAnchor(target.sheet, range, {
      row: report.anchor.row,
      column: Math.min(MAX_SHEET_COLUMNS - 1, report.anchor.column + 2),
    });
    const drawing = createDrawing("column", report.name, range, placement);
    drawing.chart.pivotTableId = report.id;
    drawing.chart.showHidden = true;
    open(target, drawing);
  }
  function edit(drawing: SheetChartDrawing) {
    const target = capture(drawing.chart.pivotTableId, drawing);
    if (!target || !prepare(target)) return;
    open(target, drawing);
  }
  function isUnchangedEdit(
    target: ChartDialog,
    command: ReturnType<typeof createSetSheetDrawingsCommand>,
  ): boolean {
    if (!target.existing) return false;
    const sheets = new Map(target.workbook.sheets);
    // This command only replaces drawings on its destination. Keep the real sheet untouched during planning.
    sheets.set(target.sheet.id, { ...target.sheet });
    return applyWorkbookCommand({ ...target.workbook, sheets }, command) === null;
  }
  async function confirm(
    drawing: SheetChartDrawing,
    source: string,
    comboChanges?: readonly ChartComboSeriesChange[],
    target = dialog.value,
  ): Promise<void> {
    if (!target || dialog.value !== target || confirming || disposed) return;
    if (!hasTargetIdentity(target)) {
      close(target);
      return;
    }
    if (!allowed(target.sheet)) return;
    if (
      drawing.id !== target.drawingId ||
      drawing.chart.pivotTableId !== target.report?.id ||
      (target.report && drawing.chart.dataCache !== undefined)
    ) {
      error.value = true;
      return;
    }
    confirming = true;
    try {
      if (!options.flush() || !isCurrent(target) || !allowed(target.sheet)) return;
      // Linked charts read the captured report's materialized output, never its source or the disabled source text.
      const reference = target.report
        ? undefined
        : resolveRangeReference(target.workbook, source, target.sheet.id);
      if (
        !target.report &&
        !drawing.chart.dataCache &&
        !drawing.chart.source &&
        (!reference || reference.sheetId !== target.sheet.id)
      ) {
        error.value = true;
        return;
      }
      let next: SheetChartDrawing = {
        ...drawing,
        chart: normalizeSheetChart({
          ...reconcileChartRangeSeriesForRange(
            target.report ? { ...drawing.chart, range: target.report.outputRange } : drawing.chart,
            drawing.chart.source
              ? null
              : target.report
                ? target.report.outputRange
                : (reference?.range ?? drawing.chart.range),
          ),
          ...(target.report
            ? {
                pivotTableId: target.report.id,
                range: target.report.outputRange,
                headerRow: true,
                headerColumn: true,
                seriesBy: "columns",
              }
            : {}),
        }),
      };
      if (JSON.stringify(next.chart.source ?? null) !== target.sourceFingerprint) {
        error.value = true;
        return;
      }
      const changes = normalizeChartComboSeriesChanges(comboChanges ?? []);
      if (changes.length) {
        if (next.chart.type !== "combo" || next.chart.pivotTableId || next.chart.dataCache) {
          error.value = true;
          return;
        }
        next = { ...next, chart: planChartColumnLineCombo(next.chart, changes) };
      }
      // Source and owner checks precede detached planning; the final paint/table
      // option is prepared only after settings and any necessary identities agree.
      if (!isCurrent(target) || !allowed(target.sheet)) return;
      const data = getSheetChartData(target.sheet, next.chart, options.getEvaluator(), (sheetId) =>
        target.workbook.sheets.get(sheetId),
      );
      if (
        data.diagnostics?.some(
          (item) => item.code === "broken-reference" || item.code === "length-mismatch",
        )
      ) {
        error.value = true;
        return;
      }
      const rawData = getSheetChartSourceData(
        target.sheet,
        next.chart,
        options.getEvaluator(),
        (sheetId) => target.workbook.sheets.get(sheetId),
      );
      if (
        !rawData.series.some((series) => series.values.some((value) => value !== null)) &&
        !(next.chart.source?.kind === "series" && next.chart.source.series.length === 0) &&
        next.chart.type !== "sankey"
      ) {
        error.value = true;
        return;
      }
      if (
        (next.chart.type === "scatter" && data.series.length < 2) ||
        (next.chart.type === "sankey" &&
          (target.report ||
            (reference
              ? reference.range.end.column - reference.range.start.column < 2
              : !next.chart.dataCache)))
      ) {
        error.value = true;
        return;
      }
      const [{ createChartOption }] = await Promise.all([
        import("./chart-option"),
        import("./chart-runtime"),
      ]);
      if (!isCurrent(target) || !allowed(target.sheet)) return;
      createChartOption(next.chart, data, { ...next, theme: target.workbook.theme });
      preflightChartDataTable(next.chart, data, { ...next, theme: target.workbook.theme }, rawData);
      if (!isCurrent(target) || !allowed(target.sheet)) return;
      const current = target.sheet.drawings ?? [];
      let drawings: SheetDrawing[];
      if (target.existing) {
        drawings = current.map((item) => (item === target.existing ? next : item));
      } else {
        if (current.some((item) => item.id === next.id)) {
          error.value = true;
          return;
        }
        drawings = [...current, next];
      }
      const command = createSetSheetDrawingsCommand(target.sheet.id, drawings);
      const unchanged = isUnchangedEdit(target, command);
      if (options.execute(command) === false) {
        if (unchanged && isCurrent(target) && isUnchangedEdit(target, command)) close(target);
        else if (dialog.value === target) error.value = true;
        return;
      }
      const selectInserted = !target.existing && isCurrent(target);
      close(target);
      // Selection is a view action after the single successful document command.
      // Never select into a replacement document or superseding dialog.
      if (selectInserted && !dialog.value && hasTargetIdentity(target))
        options.onInserted?.(target.drawingId);
    } catch {
      if (dialog.value === target) error.value = true;
    } finally {
      confirming = false;
      if (dialog.value === target && !hasTargetIdentity(target)) close(target);
    }
  }
  function close(target = dialog.value) {
    if (target !== dialog.value) return;
    operation++;
    dialog.value = undefined;
    error.value = false;
  }
  return { dialog, editing, error, insert, insertPivot, edit, confirm, close };
}
