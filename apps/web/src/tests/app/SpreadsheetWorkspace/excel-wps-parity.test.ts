import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  getCellValue,
  getColumnStyle,
  getDefaultColumnWidth,
  getDefaultRowHeight,
  getEffectiveCellStyle,
  getRowStyle,
  setCellValue,
  setColumnStyle,
  type CellAddress,
  type CellRange,
} from "@sheetcraft/core/workbook";
import { createMultiRangeSelection, type CellSelection } from "@sheetcraft/sheet-engine/selection";
import { createSheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { useSpreadsheetWorkspaceController } from "../../../app/composables/useSpreadsheetWorkspaceController";
import { createGridPasteCommand } from "../../../modules/sheet-grid/createGridPasteCommand";
import {
  getContainedMergedCells,
  rangeSplitsMergedCells,
} from "../../../modules/sheet-grid/gridClipboardRows";
import { createSheetGridEditorKeydownHandler } from "../../../modules/sheet-grid/useSheetGridEditorKeydown";
import { plainSingleLinesFitDefaultHeight } from "../../../modules/sheet-rendering/canvas/sheet-display-snapshot";
import { formatCanvasFontFamily } from "../../../shared/cell-text/text-metrics";
import { useSheetDefaults } from "../../../shared/workbook/sheet-defaults";
import { createAppI18n } from "../../../shared/i18n";

type Controller = ReturnType<typeof useSpreadsheetWorkspaceController>;

let wrapper: ReturnType<typeof mount> | undefined;

function mountController(): Controller {
  let controller: Controller | undefined;
  wrapper = mount(
    defineComponent({
      setup() {
        controller = useSpreadsheetWorkspaceController({ idFactory: createSequentialIdFactory() });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  if (!controller) throw new Error("Workspace controller did not initialize.");
  return controller;
}

function select(controller: Controller, selection: CellSelection): void {
  controller.updateActiveSheetViewState(createSheetGridViewState({ selection }));
}

function rangeSel(
  range: CellRange,
  mode: CellSelection["mode"] = "cells",
  active: CellAddress = range.start,
): CellSelection {
  return {
    active: { ...active },
    anchor: { ...range.start },
    focus: { ...range.end },
    mode,
  };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("Excel / WPS parity interactions", () => {
  test("Enter pastes pending clipboard once and Backspace edits active cell without wiping selection", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, "A1");
    setCellValue(sheet, { row: 0, column: 1 }, "B1");

    const beginEdit = vi.fn();
    const onClearSelections = vi.fn();
    const onPastePendingClipboard = vi.fn();
    const traverseSelection = vi.fn();
    let hasPendingClipboard = true;

    const handler = createSheetGridEditorKeydownHandler({
      rowHeaderWidth: 36,
      getSheet: () => sheet,
      getSelection: () => rangeSel({ start: { row: 0, column: 0 }, end: { row: 0, column: 1 } }),
      getSelectedRange: () => ({ start: { row: 0, column: 0 }, end: { row: 0, column: 1 } }),
      getActiveCell: () => ({ row: 0, column: 0 }),
      getLayout: () => ({ getAnchorForAddress: (a: CellAddress) => a }) as never,
      getRenderFrame: () => ({}) as never,
      getRootElement: () => null,
      getScale: () => 1,
      isEditing: () => false,
      isComposing: () => false,
      isReadOnly: () => false,
      isCellReadOnly: () => false,
      isSelectionReadOnly: () => false,
      isFormatPainterActive: () => false,
      isFlashFillBlocked: () => false,
      editSession: {
        state: { asText: false, selection: { start: 0, end: 0 } },
        setSelection: vi.fn(),
      } as never,
      getEditingValue: () => "",
      setEditingValue: vi.fn(),
      insertEditorLineBreak: vi.fn(),
      handleHistoryShortcut: () => false,
      handleReferenceKeydown: () => false,
      openActiveCellContextMenu: vi.fn(),
      openAxisContextMenu: vi.fn(),
      beginEdit,
      cancelEdit: vi.fn(),
      traverseSelection,
      moveSelection: vi.fn(),
      selectAxis: vi.fn(),
      fillSelection: vi.fn(),
      clearPendingClipboard: () => {
        hasPendingClipboard = false;
      },
      hasPendingClipboardRange: () => hasPendingClipboard,
      onPastePendingClipboard,
      onOpenHyperlink: vi.fn(),
      onChooseFromColumn: vi.fn(),
      onFormatPainterTarget: vi.fn(),
      onUnlockRange: vi.fn(),
      onFlashFill: vi.fn(),
      onClearCells: vi.fn(),
      onClearSelections,
      onEditNote: vi.fn(),
    });

    // Enter pastes when clipboard is pending.
    handler(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(onPastePendingClipboard).toHaveBeenCalledTimes(1);
    expect(traverseSelection).not.toHaveBeenCalled();

    // Backspace clears pending clipboard and enters edit mode on active cell only.
    handler(new KeyboardEvent("keydown", { key: "Backspace", cancelable: true }));
    expect(beginEdit).toHaveBeenCalledWith("replace", "");
    expect(onClearSelections).not.toHaveBeenCalled();

    // Enter now traverses normally since clipboard was cleared.
    handler(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    expect(traverseSelection).toHaveBeenCalledWith("Enter", false, false);

    // Delete clears the entire selected range.
    handler(new KeyboardEvent("keydown", { key: "Delete", cancelable: true }));
    expect(onClearSelections).toHaveBeenCalledTimes(1);
  });

  test("single-cell and whole-column selections auto-detect CurrentRegion for Sort and Filter", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, "Name");
    setCellValue(sheet, { row: 0, column: 1 }, "Score");
    setCellValue(sheet, { row: 1, column: 0 }, "Bob");
    setCellValue(sheet, { row: 1, column: 1 }, 20);
    setCellValue(sheet, { row: 2, column: 0 }, "Alice");
    setCellValue(sheet, { row: 2, column: 1 }, 10);

    // Single cell inside region enables Sort & Filter.
    select(controller, rangeSel({ start: { row: 1, column: 0 }, end: { row: 1, column: 0 } }));
    expect(controller.dataToolState.value.sortEnabled).toBe(true);
    expect(controller.dataToolState.value.filterEnabled).toBe(true);

    // Whole column selection enables Sort & Filter over used rows.
    select(
      controller,
      rangeSel(
        { start: { row: 0, column: 1 }, end: { row: MAX_SHEET_ROWS - 1, column: 1 } },
        "columns",
      ),
    );
    expect(controller.dataToolState.value.sortEnabled).toBe(true);
    expect(controller.dataToolState.value.filterEnabled).toBe(true);
  });

  test("toolbar mixed style state and multi-range Ctrl+1 dialog formatting", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, "A1");
    setCellValue(sheet, { row: 0, column: 1 }, "B1");

    // Style A1 bold, leave B1 regular.
    select(controller, rangeSel({ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }));
    controller.applyCellStyle({ bold: true });

    // Multi-cell range A1:B1 reports mixed bold in toolbar.
    select(controller, rangeSel({ start: { row: 0, column: 0 }, end: { row: 0, column: 1 } }));
    expect(controller.activeSelectionStyle.value.bold).toBe("mixed");

    // Non-contiguous Ctrl+select A1 and C3 -> Ctrl+1 applies to both ranges.
    select(
      controller,
      createMultiRangeSelection(
        [
          { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
          { start: { row: 2, column: 2 }, end: { row: 2, column: 2 } },
        ],
        { row: 0, column: 0 },
      ),
    );
    const target = controller.captureCellFormatSelection()!;
    expect(target.ranges).toHaveLength(2);
    expect(controller.applyCellFormat({ style: { italic: true } }, target)).toBe(true);
    expect(getEffectiveCellStyle(sheet, { row: 0, column: 0 })?.italic).toBe(true);
    expect(getEffectiveCellStyle(sheet, { row: 2, column: 2 })?.italic).toBe(true);
  });

  test("whole-row and whole-column Format Painter copies and applies axis styles in O(1)", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;

    const col0 = { start: { row: 0, column: 0 }, end: { row: MAX_SHEET_ROWS - 1, column: 0 } };
    const col2 = { start: { row: 0, column: 2 }, end: { row: MAX_SHEET_ROWS - 1, column: 2 } };
    select(controller, rangeSel(col0, "columns"));
    controller.applyCellStyle({ bold: true, fillColor: "#FEF08A" });
    expect(getColumnStyle(sheet, 0)).toEqual({ bold: true, fillColor: "#fef08a" });

    controller.activateFormatPainter();
    expect(controller.formatPainterActive.value).toBe(true);
    controller.applyFormatPainterTarget(col2);
    expect(getColumnStyle(sheet, 2)).toEqual({ bold: true, fillColor: "#fef08a" });
    expect(controller.formatPainterActive.value).toBe(false);

    const row1 = { start: { row: 1, column: 0 }, end: { row: 1, column: MAX_SHEET_COLUMNS - 1 } };
    const row4 = { start: { row: 4, column: 0 }, end: { row: 4, column: MAX_SHEET_COLUMNS - 1 } };
    select(controller, rangeSel(row1, "rows"));
    controller.applyCellStyle({ italic: true });
    controller.activateFormatPainter();
    controller.applyFormatPainterTarget(row4);
    expect(getRowStyle(sheet, 4)).toEqual({ italic: true });
  });

  test("sparse row height accepts WPS 22px default and fill-only axis styles, CJK fallback keeps style clean", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    sheet.defaultRowHeight = 22;
    expect(plainSingleLinesFitDefaultHeight(sheet)).toBe(true);
    setColumnStyle(sheet, 0, { fillColor: "#dbeafe", horizontalAlign: "center" });
    expect(plainSingleLinesFitDefaultHeight(sheet)).toBe(true);
    setColumnStyle(sheet, 1, { fontSize: 18 });
    expect(plainSingleLinesFitDefaultHeight(sheet)).toBe(false);

    sheet.defaultRowHeight = 16;
    setColumnStyle(sheet, 1, undefined);
    expect(plainSingleLinesFitDefaultHeight(sheet)).toBe(false);

    expect(formatCanvasFontFamily("Inter")).toContain("Microsoft YaHei");
    expect(formatCanvasFontFamily("Arial")).toBe('"Arial"');
    expect(formatCanvasFontFamily('"Foo", sans-serif')).toBe('"Foo", sans-serif');
  });

  test("grid preset switcher updates active blank sheet dimensions reactively and resets cleanly", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    try {
      controller.setSheetDefaultsPreset("excel");
      expect(controller.sheetDefaultsPreset.value).toBe("excel");
      expect(getDefaultColumnWidth(sheet)).toBe(64);
      expect(getDefaultRowHeight(sheet)).toBe(20);

      controller.setSheetDefaultsPreset("comfortable");
      expect(getDefaultColumnWidth(sheet)).toBe(96);
      expect(getDefaultRowHeight(sheet)).toBe(24);
    } finally {
      useSheetDefaults().resetDefaults();
    }
  });

  test("allows enclosed merged-cell copy/cut/paste and rejects split merges", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, "Header");
    select(controller, rangeSel({ start: { row: 0, column: 0 }, end: { row: 0, column: 1 } }));
    controller.mergeSelection();
    const fullBox = { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } };
    const splitBox = { start: { row: 0, column: 1 }, end: { row: 1, column: 2 } };
    expect(rangeSplitsMergedCells(sheet, fullBox)).toBe(false);
    expect(rangeSplitsMergedCells(sheet, splitBox)).toBe(true);
    const contained = getContainedMergedCells(sheet, fullBox);
    expect(contained).toEqual([{ start: { row: 0, column: 0 }, end: { row: 0, column: 1 } }]);

    const cmd = createGridPasteCommand(sheet, {
      kind: "all",
      plan: {
        anchor: { row: 3, column: 0 },
        range: { start: { row: 3, column: 0 }, end: { row: 4, column: 1 } },
        values: [
          ["Header", null],
          [null, null],
        ],
      },
      mergedRanges: contained,
    });
    expect(cmd.type).toBe("batchCommands");
  });

  test("Shift+Drag border move performs atomic insert-move with single undo", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellValue(sheet, { row: 0, column: 0 }, "First");
    setCellValue(sheet, { row: 1, column: 0 }, "Second");
    setCellValue(sheet, { row: 2, column: 0 }, "Third");

    controller.moveSelectionRange({
      source: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      target: { start: { row: 2, column: 0 }, end: { row: 2, column: 0 } },
      copy: false,
      insert: true,
    });
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("Second");
    expect(getCellValue(sheet, { row: 1, column: 0 })).toBe("First");
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe("Third");

    controller.undo();
    expect(getCellValue(sheet, { row: 0, column: 0 })).toBe("First");
    expect(getCellValue(sheet, { row: 1, column: 0 })).toBe("Second");
    expect(getCellValue(sheet, { row: 2, column: 0 })).toBe("Third");
  });
});
