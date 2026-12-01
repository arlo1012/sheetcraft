import { canUseSheetPermission } from "@sheetcraft/core/protection";
import type { Sheet, Workbook } from "@sheetcraft/core/workbook";

export interface OwnedFormatLease {
  workbook: Workbook;
  sheet: Sheet;
  generation: number;
  id: string;
  sessionId: string;
}

export interface OwnedFormatHostOptions {
  getWorkbook: () => Workbook;
  getSheet: () => Sheet;
  getGeneration: () => number;
  getRevision?: () => number;
  isBusy: () => boolean;
  flush: () => boolean;
}

/**
 * Shared lease & mutation gate for format pane controllers.
 * Ensures stale workbook/sheet/generation owners or failed flushes never mutate document state.
 */
export function createOwnedFormatSessionGuards(options: OwnedFormatHostOptions) {
  let sequence = 0;

  function nextSessionId(prefix: string): string {
    return `${prefix}-${++sequence}`;
  }

  function isHostCurrent(lease: OwnedFormatLease): boolean {
    return (
      lease.workbook === options.getWorkbook() &&
      lease.sheet === options.getSheet() &&
      lease.generation === options.getGeneration() &&
      lease.workbook.sheets.get(lease.sheet.id) === lease.sheet
    );
  }

  function canMutateHost(lease: OwnedFormatLease): boolean {
    return (
      isHostCurrent(lease) && !options.isBusy() && canUseSheetPermission(lease.sheet, "editObjects")
    );
  }

  function prepareMutation(lease: OwnedFormatLease, isEntityCurrent: () => boolean): boolean {
    if (!canMutateHost(lease) || !isEntityCurrent()) return false;
    if (!options.flush()) return false;
    return canMutateHost(lease) && isEntityCurrent();
  }

  return {
    nextSessionId,
    isHostCurrent,
    canMutateHost,
    prepareMutation,
  };
}
