import { vi } from "vitest";
import type { WorkbookViewActions } from "../../../../../modules/workbook/workbook-status-bar-actions";
import { createSheetTabActions } from "../WorkbookSheetTabs/fixture";

export function createStatusBarActions() {
  return {
    sheetActions: createSheetTabActions(),
    viewActions: {
      setZoom: vi.fn<WorkbookViewActions["setZoom"]>(),
      setViewMode: vi.fn<WorkbookViewActions["setViewMode"]>(),
      setEyeComfort: vi.fn<WorkbookViewActions["setEyeComfort"]>(),
      toggleFullscreen: vi.fn<WorkbookViewActions["toggleFullscreen"]>(),
      fitSelection: vi.fn<WorkbookViewActions["fitSelection"]>(),
    },
  };
}
