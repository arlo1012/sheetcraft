import type { Workbook } from "@sheetcraft/core/workbook";

export const DEFAULT_LARGE_WORKBOOK_CELL_THRESHOLD = 2_000;
export const DEFAULT_LARGE_WORKBOOK_DEBOUNCE_MS = 800;
export const DEFAULT_IDLE_SAVE_TIMEOUT_MS = 2_000;
export const DEFAULT_SERIALIZATION_YIELD_BUDGET_MS = 8;

export function countWorkbookCells(workbook: Workbook): number {
  let total = 0;
  for (const sheet of workbook.sheets.values()) {
    total += sheet.cells.size;
  }
  return total;
}

export function canScheduleIdleCallback(): boolean {
  return typeof globalThis.requestIdleCallback === "function";
}

export function scheduleIdleCallback(callback: () => void, timeoutMs: number): () => void {
  if (typeof globalThis.requestIdleCallback === "function") {
    const id = globalThis.requestIdleCallback(() => callback(), { timeout: timeoutMs });
    return () => {
      if (typeof globalThis.cancelIdleCallback === "function") {
        globalThis.cancelIdleCallback(id);
      }
    };
  }
  const timer = setTimeout(callback, 0);
  return () => clearTimeout(timer);
}
