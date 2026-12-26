import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createSheetFilterHiddenRowIntervals,
  createSetSheetFilterCriteriaCommand,
} from "@sheetcraft/core/commands";
import { executeWorkbookCommand } from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import {
  getCellContent,
  setCellContent,
  setSheetMetadata,
  type CellAddress,
  type CellRange,
} from "@sheetcraft/core/workbook";
import type { CellSelection } from "@sheetcraft/sheet-engine/selection";
import { createSheetGridViewState } from "@sheetcraft/sheet-engine/view-state";
import { useSpreadsheetWorkspaceController } from "../../../app/composables/useSpreadsheetWorkspaceController";
import { createAppI18n } from "../../../shared/i18n";

type Controller = ReturnType<typeof useSpreadsheetWorkspaceController>;

let wrapper: ReturnType<typeof mount> | undefined;

function mountController(locale: "en-US" | "zh-CN" = "en-US"): Controller {
  let controller: Controller | undefined;
  wrapper = mount(
    defineComponent({
      setup() {
        controller = useSpreadsheetWorkspaceController({
          idFactory: createSequentialIdFactory(),
        });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n(locale)] } },
  );
  if (!controller) throw new Error("Workspace controller did not initialize.");
  return controller;
}

function select(controller: Controller, selection: CellSelection): void {
  controller.updateActiveSheetViewState(createSheetGridViewState({ selection }));
}

function cellRangeSelection(range: CellRange, active: CellAddress = range.start): CellSelection {
  return {
    active: { ...active },
    anchor: { ...range.start },
    focus: { ...range.end },
    mode: "cells",
  };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("spreadsheet workspace data tools", () => {
  test("reads filter formulas only on demand and refreshes after a selection drag", () => {
    const controller = mountController();
    const start = { row: 0, column: 0 };
    const end = { row: 1, column: 0 };
    setCellContent(controller.activeSheet.value, end, {
      kind: "formula",
      formula: { source: "=2+3" },
    });
    select(controller, cellRangeSelection({ start, end }));
    const read = vi.spyOn(controller.activeSheetEvaluator.value, "getComputedValue");
    try {
      controller.setSelectionDragging(true);
      const state = controller.dataToolState.value;
      expect(state.filterEnabled).toBe(true);
      expect(read).not.toHaveBeenCalled();
      expect(state.filter.appliedKeys).toEqual([{ kind: "number", value: 5 }]);
      expect(state.filter.options[0]?.label).toBe("5");
      expect(read).toHaveBeenCalledOnce();
      const outside = { row: 5, column: 5 };
      select(controller, cellRangeSelection({ start: outside, end: outside }));
      expect(controller.dataToolState.value).toBe(state);
      controller.setSelectionDragging(false);
      expect(controller.dataToolState.value.filterEnabled).toBe(false);
    } finally {
      read.mockRestore();
    }
  });

  test("projects typed filter values and applies a reversible filter", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "Status" });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: "Open" });
    setCellContent(sheet, { row: 2, column: 0 }, { kind: "literal", value: "Closed" });
    select(
      controller,
      cellRangeSelection({ start: { row: 0, column: 0 }, end: { row: 3, column: 0 } }),
    );

    expect(controller.dataToolState.value).toMatchObject({
      filterEnabled: true,
      filter: {
        active: false,
        options: [
          { key: { kind: "blank" }, label: "blank" },
          { key: { kind: "string", value: "Closed" }, label: "Closed" },
          { key: { kind: "string", value: "Open" }, label: "Open" },
        ],
      },
    });

    controller.applyFilter([{ kind: "string", value: "Open" }]);

    expect(sheet.filter).toEqual({
      range: { start: { row: 0, column: 0 }, end: { row: 3, column: 0 } },
      columns: [{ column: 0, allowedValues: [{ kind: "string", value: "Open" }] }],
    });
    expect(createSheetFilterHiddenRowIntervals(sheet)).toEqual([{ start: 2, end: 3 }]);
    expect(controller.dataToolState.value.filter).toMatchObject({
      active: true,
      appliedKeys: [{ kind: "string", value: "Open" }],
    });
    expect(controller.session.history.undoStack.at(-1)?.operation).toBe("data.filter");
    expect(controller.undo()).toBe(true);
    expect(sheet.filter).toBeNull();
    expect(controller.redo()).toBe(true);
    expect(sheet.filter?.columns).toEqual([
      { column: 0, allowedValues: [{ kind: "string", value: "Open" }] },
    ]);

    controller.sortSelection("ascending");
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({
      kind: "literal",
      value: "Status",
    });
    expect(getCellContent(sheet, { row: 1, column: 0 })).toEqual({
      kind: "literal",
      value: "Closed",
    });

    controller.applyFilter([]);
    expect(sheet.filter?.columns).toEqual([{ column: 0, allowedValues: [] }]);
    expect(createSheetFilterHiddenRowIntervals(sheet)).toEqual([{ start: 1, end: 3 }]);

    controller.clearFilter();
    expect(sheet.filter).toBeNull();
  });

  test("clears the selected table filter or its covering worksheet advanced filter", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const range = { start: { row: 0, column: 0 }, end: { row: 3, column: 0 } };
    const other = {
      range: { start: { row: 6, column: 0 }, end: { row: 8, column: 0 } },
      columns: [{ column: 0, allowedValues: [] }],
    };
    sheet.filter = other;
    sheet.tables = [
      {
        id: "items",
        name: "Items",
        range,
        columns: [{ id: "sku", name: "SKU" }],
        style: createBuiltinTableStyles()[0]!,
        headerRow: true,
        totalRow: false,
        firstColumn: false,
        lastColumn: false,
        bandedRows: true,
        bandedColumns: false,
        filterButton: false,
        filter: null,
      },
    ];
    select(controller, cellRangeSelection(range, range.end));
    controller.clearFilter();
    expect(sheet.filter).toEqual(other);
    expect(controller.session.history.undoStack).toHaveLength(0);
    const filter = {
      range: { start: range.start, end: { row: 2, column: 0 } },
      columns: [{ column: 0, allowedValues: [] }],
    };
    sheet.tables[0]!.filterButton = true;
    sheet.tables[0]!.filter = filter;
    controller.clearFilter();
    expect(sheet.tables[0]?.filter).toEqual({ ...filter, columns: [] });
    expect(sheet.filter).toEqual(other);
    expect(controller.undo()).toBe(true);
    expect(sheet.tables[0]?.filter).toEqual(filter);
    expect(sheet.filter).toEqual(other);

    const emptyTableFilter = { ...filter, columns: [] };
    const advanced = {
      range,
      columns: [],
      advanced: { uniqueOnly: true, hiddenRows: [{ start: 1, end: 1 }] },
    };
    sheet.tables[0]!.filter = emptyTableFilter;
    sheet.filter = advanced;
    controller.clearFilter();
    expect(sheet.filter).toBeNull();
    expect(sheet.tables[0]?.filter).toEqual(emptyTableFilter);
    expect(controller.undo()).toBe(true);
    expect(sheet.filter).toEqual(advanced);
  });

  test("sorts the selected rectangle and clears a stale clipboard outline", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: 2 });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: 1 });
    select(
      controller,
      cellRangeSelection({ start: { row: 0, column: 0 }, end: { row: 1, column: 0 } }),
    );
    const clearClipboard = vi.fn();
    controller.setGridNavigator({
      clearClipboard,
      focusGrid() {},
      navigateToCell() {},
    } as never);

    expect(controller.dataToolState.value.sortEnabled).toBe(true);
    controller.sortSelection("ascending");

    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({ kind: "literal", value: 1 });
    expect(getCellContent(sheet, { row: 1, column: 0 })).toEqual({ kind: "literal", value: 2 });
    expect(clearClipboard).toHaveBeenCalledOnce();
    expect(controller.session.history.undoStack.at(-1)?.operation).toBe("data.sort");
    expect(controller.undo()).toBe(true);
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({ kind: "literal", value: 2 });
    expect(controller.redo()).toBe(true);
    expect(getCellContent(sheet, { row: 0, column: 0 })).toEqual({ kind: "literal", value: 1 });
  });

  test("matches filter state and sort availability to the active target range", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    executeWorkbookCommand(
      controller.session,
      createSetSheetFilterCriteriaCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 3, column: 1 } },
        [{ column: 0, allowedValues: [{ kind: "string", value: "Open" }] }],
      ),
    );

    select(
      controller,
      cellRangeSelection(
        { start: { row: 0, column: 0 }, end: { row: 4, column: 0 } },
        { row: 4, column: 0 },
      ),
    );
    expect(controller.dataToolState.value).toMatchObject({
      sortEnabled: false,
      filter: { active: false },
    });

    select(
      controller,
      cellRangeSelection(
        { start: { row: 1, column: 0 }, end: { row: 3, column: 1 } },
        { row: 1, column: 0 },
      ),
    );
    expect(controller.dataToolState.value).toMatchObject({
      sortEnabled: true,
      filter: {
        active: true,
        appliedKeys: [{ kind: "string", value: "Open" }],
      },
    });
  });

  test("maps every freeze mode and reports a merge-boundary rejection", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    select(
      controller,
      cellRangeSelection(
        { start: { row: 2, column: 3 }, end: { row: 2, column: 3 } },
        { row: 2, column: 3 },
      ),
    );

    controller.freeze("panes");
    expect(sheet.freezePanes).toEqual({ rows: 2, columns: 3 });
    controller.unfreeze();
    expect(sheet.freezePanes).toEqual({ rows: 0, columns: 0 });
    controller.freeze("rows");
    expect(sheet.freezePanes).toEqual({ rows: 2, columns: 0 });
    controller.freeze("columns");
    expect(sheet.freezePanes).toEqual({ rows: 0, columns: 3 });
    expect(controller.undo()).toBe(true);
    expect(sheet.freezePanes).toEqual({ rows: 2, columns: 0 });
    expect(controller.redo()).toBe(true);
    expect(sheet.freezePanes).toEqual({ rows: 0, columns: 3 });

    controller.freeze("top-row");
    expect(sheet.freezePanes).toEqual({ rows: 1, columns: 0 });
    controller.freeze("first-column");
    expect(sheet.freezePanes).toEqual({ rows: 0, columns: 1 });

    setSheetMetadata(sheet, {
      freezePanes: { rows: 0, columns: 0 },
      filter: null,
      mergedCells: [{ start: { row: 0, column: 0 }, end: { row: 1, column: 0 } }],
    });
    controller.freeze("top-row");
    expect(sheet.freezePanes).toEqual({ rows: 0, columns: 0 });
    expect(controller.workspaceStatusText.value).toBe("Frozen panes cannot cross a merged cell.");
  });

  test("merges and unmerges the selection through history-aware commands", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const range = { start: { row: 1, column: 1 }, end: { row: 2, column: 2 } };
    setCellContent(sheet, range.start, { kind: "literal", value: "anchor" });
    setCellContent(sheet, range.end, { kind: "literal", value: "tail" });
    select(controller, cellRangeSelection(range, range.end));
    const clearClipboard = vi.fn();
    controller.setGridNavigator({
      clearClipboard,
      focusGrid() {},
      navigateToCell() {},
    } as never);

    expect(controller.mergeState.value).toMatchObject({ canMerge: true, canUnmerge: false });
    controller.mergeSelection();
    expect(sheet.mergedCells).toEqual([range]);
    expect(getCellContent(sheet, range.start)).toEqual({ kind: "literal", value: "anchor" });
    expect(getCellContent(sheet, range.end)).toBeNull();
    expect(controller.mergeState.value).toMatchObject({ canMerge: false, canUnmerge: true });

    controller.unmergeSelection();
    expect(sheet.mergedCells).toEqual([]);
    expect(clearClipboard).toHaveBeenCalledTimes(2);
    expect(controller.undo()).toBe(true);
    expect(sheet.mergedCells).toEqual([range]);
  });

  test("allows merging across each row when an ordinary merge would cross frozen rows", () => {
    const controller = mountController();
    const sheet = controller.activeSheet.value;
    const range = { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } };
    setCellContent(sheet, range.start, { kind: "literal", value: "first" });
    setCellContent(sheet, range.end, { kind: "literal", value: "last" });
    controller.freeze("top-row");
    select(controller, cellRangeSelection(range));

    expect(controller.mergeState.value.canMerge).toBe(false);
    expect(controller.mergeState.value.availableModes).toMatchObject({
      all: false,
      center: false,
      content: false,
      across: true,
    });
    controller.mergeSelection("across");
    expect(sheet.mergedCells).toEqual([
      { start: { row: 0, column: 0 }, end: { row: 0, column: 1 } },
      { start: { row: 1, column: 0 }, end: { row: 1, column: 1 } },
    ]);
    expect(controller.undo()).toBe(true);
    expect(sheet.mergedCells).toEqual([]);
    expect(getCellContent(sheet, range.end)).toEqual({ kind: "literal", value: "last" });
  });

  test("joins cell contents in row order and restores all inputs in one undo", () => {
    const controller = mountController("zh-CN");
    const sheet = controller.activeSheet.value;
    const range = { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } };
    setCellContent(sheet, { row: 0, column: 0 }, { kind: "literal", value: "甲" });
    setCellContent(sheet, { row: 0, column: 1 }, { kind: "literal", value: 0 });
    setCellContent(sheet, { row: 1, column: 0 }, { kind: "literal", value: false });
    setCellContent(sheet, { row: 1, column: 1 }, { kind: "literal", value: "乙" });
    select(controller, cellRangeSelection(range));

    controller.mergeSelection("content");
    expect(sheet.mergedCells).toEqual([range]);
    expect(getCellContent(sheet, range.start)).toEqual({
      kind: "literal",
      value: "甲\n0\nFALSE\n乙",
    });
    expect(controller.undo()).toBe(true);
    expect(sheet.mergedCells).toEqual([]);
    expect(getCellContent(sheet, { row: 0, column: 1 })).toEqual({ kind: "literal", value: 0 });
    expect(getCellContent(sheet, range.end)).toEqual({ kind: "literal", value: "乙" });
  });

  test("disables data and merge actions for incompatible selections", () => {
    const controller = mountController("zh-CN");
    const sheet = controller.activeSheet.value;
    executeWorkbookCommand(
      controller.session,
      createSetSheetFilterCriteriaCommand(
        sheet.id,
        { start: { row: 0, column: 0 }, end: { row: 2, column: 1 } },
        [],
      ),
    );
    select(
      controller,
      cellRangeSelection({ start: { row: 0, column: 0 }, end: { row: 1, column: 1 } }),
    );

    expect(controller.mergeState.value.canMerge).toBe(false);
    controller.mergeSelection();
    expect(controller.workspaceStatusText.value).toBe("当前选区无法合并或取消合并。");

    select(controller, {
      active: { row: 0, column: 0 },
      anchor: { row: 0, column: 0 },
      focus: { row: 2, column: 0 },
      mode: "rows",
    });
    expect(controller.dataToolState.value).toMatchObject({
      filterEnabled: false,
      sortEnabled: false,
    });
  });
});
