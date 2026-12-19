import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { computed } from "vue";
import type { WorkspaceNotifier } from "../../shared/runtime/workspace-runtime";
import type { WorkbookCommand } from "@sheetcraft/core/commands";
import { resolveDataRange } from "@sheetcraft/core/data-range";
import { WorkbookDomainError } from "@sheetcraft/core/errors";
import {
  getActiveSheet,
  type CellAddress,
  type CellRange,
  type SheetEvaluator,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { useAppI18n } from "../../shared/i18n";
import { createBrowserIdFactory } from "../../shared/runtime/browser-id-factory";
import type { DataToolColumn, DataToolRangeSnapshot } from "./data-tools-types";
import type { OutlineSelection } from "./outline-selection";

export type DataToolTarget = DataToolRangeSnapshot & { permission?: "sort" | "autoFilter" };

export type DataToolControllerOptions = {
  notify: WorkspaceNotifier;
  getWorkbook: () => Workbook;
  getSelection: () => OutlineSelection & { address: CellAddress };
  getSheetEvaluator: () => SheetEvaluator;
  getGeneration: () => number;
  getRevision?: () => number;
  navigateToCell?: (sheetId: string, address: CellAddress) => void;
  isBusy: () => boolean;
  execute: (command: WorkbookCommand) => boolean;
  flush: () => boolean;
  focusSheet: () => void;
  recalculate?: () => void;
};

export function columnName(column: number): string {
  let value = column + 1;
  let result = "";
  while (value > 0) {
    result = String.fromCharCode(65 + ((value - 1) % 26)) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

export function cloneRange(range: CellRange): CellRange {
  return { start: { ...range.start }, end: { ...range.end } };
}

export function intersects(left: CellRange, right: CellRange): boolean {
  return (
    left.start.row <= right.end.row &&
    left.end.row >= right.start.row &&
    left.start.column <= right.end.column &&
    left.end.column >= right.start.column
  );
}

export function rangeLabel(range: CellRange): string {
  return `${columnName(range.start.column)}${range.start.row + 1}:${columnName(range.end.column)}${range.end.row + 1}`;
}

/** Shared range-capture, stale-generation guard, and error notification context for data tools. */
export function useDataToolTarget(options: DataToolControllerOptions) {
  const { t, locale } = useAppI18n();
  const createId = createBrowserIdFactory();
  const activeSheet = computed(() => {
    void options.getRevision?.();
    return getActiveSheet(options.getWorkbook());
  });
  const disabled = computed(() => {
    void options.getRevision?.();
    return options.isBusy() || activeSheet.value.properties.protected;
  });

  function error(message = t("dataTools.common.operationFailed")): void {
    options.notify("warning", message);
  }

  function capture(
    dataRegion = true,
    permission?: "sort" | "autoFilter",
  ): DataToolTarget | undefined {
    if (options.isBusy() || !options.flush()) return undefined;
    const sheet = activeSheet.value;
    if (sheet.properties.protected && (!permission || !canUseSheetPermission(sheet, permission))) {
      return undefined;
    }
    const selection = options.getSelection();
    const range = dataRegion
      ? sheet.filter && intersects(sheet.filter.range, selection.range)
        ? sheet.filter.range
        : resolveDataRange(sheet, selection.range)
      : selection.range;
    return {
      sheetId: sheet.id,
      generation: options.getGeneration(),
      range: cloneRange(range),
      permission,
    };
  }

  function valid(target: DataToolTarget | undefined): target is DataToolTarget {
    return Boolean(
      target &&
      !options.isBusy() &&
      options.getGeneration() === target.generation &&
      activeSheet.value.id === target.sheetId &&
      (!activeSheet.value.properties.protected ||
        (target.permission && canUseSheetPermission(activeSheet.value, target.permission))),
    );
  }

  function execute(target: DataToolTarget | undefined, command: () => WorkbookCommand): boolean {
    if (!valid(target)) {
      error(t("dataTools.common.rangeChanged"));
      return false;
    }
    try {
      options.execute(command());
      return true;
    } catch (cause) {
      error(
        cause instanceof WorkbookDomainError && cause.data.details?.field === "overwrite"
          ? t("dataTools.textToColumns.overwriteRequired")
          : undefined,
      );
      return false;
    }
  }

  function columnsFor(target?: DataToolTarget): DataToolColumn[] {
    const range =
      target?.range ??
      activeSheet.value.filter?.range ??
      resolveDataRange(activeSheet.value, options.getSelection().range);
    const evaluator = options.getSheetEvaluator();
    return Array.from({ length: range.end.column - range.start.column + 1 }, (_, offset) => {
      const column = range.start.column + offset;
      const value = evaluator.getComputedValue({ row: range.start.row, column });
      return {
        column,
        label: columnName(column),
        ...(value === null || typeof value === "object" ? {} : { header: String(value) }),
      };
    });
  }

  return {
    t,
    locale,
    createId,
    activeSheet,
    disabled,
    error,
    capture,
    valid,
    execute,
    columnsFor,
  };
}

export type DataToolTargetContext = ReturnType<typeof useDataToolTarget>;
