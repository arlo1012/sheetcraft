import { vi } from "vitest";
import {
  homeToolActionsKey,
  type HomeToolActions,
} from "../../../modules/home-tools/home-tool-actions";

export function mockHomeToolActions() {
  const actions = {
    history: { undo: vi.fn(), redo: vi.fn() },
    format: {
      applyCellStyle: vi.fn(),
      applyCellBorders: vi.fn(),
      updateBorderFormat: vi.fn(),
      openCellFormat: vi.fn(),
      activateFormatPainter: vi.fn(),
      adjustIndent: vi.fn(),
      adjustNumberFormatDecimals: vi.fn(),
      convertNumberType: vi.fn(),
      mergeSelection: vi.fn(),
      unmergeSelection: vi.fn(),
    },
    data: {
      autoSum: vi.fn(),
      sortSelection: vi.fn(),
      applyFilter: vi.fn(),
      clearFilter: vi.fn(),
      freeze: vi.fn(),
      unfreeze: vi.fn(),
      toggleProtection: vi.fn(),
    },
    conditionalFormatting: { open: vi.fn(), clear: vi.fn() },
    cellStyles: {
      applyStyle: vi.fn(),
      createStyle: vi.fn(),
      editStyle: vi.fn(),
      deleteStyle: vi.fn(),
      openMerge: vi.fn(),
    },
    tableStyles: {
      applyStyle: vi.fn(),
      openStyle: vi.fn(),
      deleteStyle: vi.fn(),
      openPivotStyle: vi.fn(),
      deletePivotStyle: vi.fn(),
      clearStyle: vi.fn(),
      openSettings: vi.fn(),
    },
    insertImage: vi.fn(),
    insertHyperlink: vi.fn(),
    print: vi.fn(),
  } satisfies HomeToolActions;
  return { actions, provide: { [homeToolActionsKey]: actions } };
}
