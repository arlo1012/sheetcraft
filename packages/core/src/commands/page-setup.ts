import {
  cloneSheetPageSetup,
  DEFAULT_SHEET_PAGE_SETUP,
  normalizeSheetPageSetup,
  type SheetPageSetup,
} from "../page-setup.js";
import type { Workbook } from "../workbook.js";
import type { SetSheetPageSetupCommand } from "./contracts.js";
import { getSheetOrThrow, validateCommandPayload } from "./helpers.js";

export function createSetSheetPageSetupCommand(
  sheetId: string,
  pageSetup: SheetPageSetup,
): SetSheetPageSetupCommand {
  return { type: "setSheetPageSetup", sheetId, pageSetup: cloneSheetPageSetup(pageSetup) };
}

export function applySetSheetPageSetupCommand(
  workbook: Workbook,
  command: SetSheetPageSetupCommand,
): SetSheetPageSetupCommand | null {
  const sheet = getSheetOrThrow(workbook, command.sheetId);
  const pageSetup = validateCommandPayload("pageSetup", command.pageSetup, () =>
    normalizeSheetPageSetup(command.pageSetup),
  );
  const previous = cloneSheetPageSetup(sheet.pageSetup ?? DEFAULT_SHEET_PAGE_SETUP);
  if (JSON.stringify(previous) === JSON.stringify(pageSetup)) return null;
  sheet.pageSetup = pageSetup;
  return createSetSheetPageSetupCommand(command.sheetId, previous);
}
