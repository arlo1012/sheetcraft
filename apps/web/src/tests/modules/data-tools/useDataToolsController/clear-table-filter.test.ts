import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, reactive } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createSetCellContentCommand,
  createSetSheetProtectionCommand,
  createSheetFilterHiddenRowIntervals,
} from "@sheetcraft/core/commands";
import {
  createWorkbookSession,
  executeWorkbookCommand,
  undoWorkbookCommand,
} from "@sheetcraft/core/history";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import { canUseSheetPermission } from "@sheetcraft/core/protection";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import {
  createFilterDatePeriodCondition,
  createSheetEvaluator,
  getActiveSheet,
  setCellContent,
  setCellStyle,
  type CellAddress,
  type SheetFilter,
  type SheetTable,
} from "@sheetcraft/core/workbook";
import DataToolbar from "../../../../modules/data-tools/components/DataToolbar.vue";
import { useDataToolsController } from "../../../../modules/data-tools/useDataToolsController";
import { createAppI18n } from "../../../../shared/i18n";

function rankFilter(range: SheetFilter["range"]): SheetFilter {
  return {
    range,
    columns: [
      {
        column: range.end.column,
        allowedValues: [],
        condition: { kind: "rank", count: 1, bottom: false, percent: false },
      },
    ],
    allowMergedCells: true,
  };
}

function rankTable(id: string, row: number, totalRow = false): SheetTable {
  const start = { row, column: 0 };
  const end = { row: row + 3, column: 1 };
  return {
    id,
    name: id,
    range: { start, end: { ...end, row: end.row + Number(totalRow) } },
    columns: [
      { id: "name", name: "Name" },
      { id: "amount", name: "Amount" },
    ],
    style: createBuiltinTableStyles()[0]!,
    headerRow: true,
    totalRow,
    firstColumn: false,
    lastColumn: false,
    bandedRows: true,
    bandedColumns: false,
    filterButton: true,
    filter: rankFilter({ start, end }),
  };
}

let wrapper: ReturnType<typeof mount> | undefined;

function fixture(table: SheetTable, address: CellAddress, otherTable?: SheetTable) {
  const session = reactive(createWorkbookSession({ idFactory: createSequentialIdFactory() }));
  const sheet = getActiveSheet(session.workbook);
  sheet.tables = otherTable ? [table, otherTable] : [table];
  for (const [offset, value] of ["Amount", 10, 20, 30].entries()) {
    setCellContent(
      sheet,
      { row: table.range.start.row + offset, column: table.range.end.column },
      { kind: "literal", value },
    );
  }
  const selection = reactive({ address, range: { start: address, end: address } });
  const flush = vi.fn(() => true);
  let controller!: ReturnType<typeof useDataToolsController>;
  wrapper = mount(
    defineComponent({
      setup() {
        controller = useDataToolsController({
          notify: () => {},
          getWorkbook: () => session.workbook,
          getSelection: () => selection,
          getSheetEvaluator: () => createSheetEvaluator(sheet),
          getGeneration: () => 0,
          getRevision: () => session.history.revision,
          isBusy: () => false,
          execute: (command) => executeWorkbookCommand(session, command),
          flush,
          focusSheet: () => {},
        });
        return () =>
          h(DataToolbar, {
            actions: controller,
            errorCheckOptions: () => {},
            fill: () => {},
            disabled: controller.disabled.value,
            filterCriteriaDisabled: !canUseSheetPermission(sheet, "autoFilter"),
            capabilities: controller.capabilities.value,
            filterActive: controller.filterActive.value,
          });
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  return {
    session,
    sheet,
    controller,
    selection,
    flush,
    clear: wrapper.get('[data-data-action="clear-filter"]'),
    reapply: wrapper.get('[data-data-action="reapply-filter"]'),
  };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
});

describe("Show All for structured tables", () => {
  test("clears a table-only rank filter through the Ribbon and can undo the change", async () => {
    const table = rankTable("Sales", 0);
    const f = fixture(table, { row: 3, column: 1 });
    expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 1, end: 2 }]);
    expect(f.clear.attributes("aria-disabled")).toBe("false");
    expect(f.reapply.attributes("aria-disabled")).toBe("false");

    await f.clear.trigger("click");

    expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([]);
    expect(f.sheet.tables).toEqual([{ ...table, filter: { ...table.filter, columns: [] } }]);
    expect(f.sheet.filter).toBeNull();
    expect(f.clear.attributes("aria-disabled")).toBe("true");
    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(f.sheet.tables).toEqual([table]);
    expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 1, end: 2 }]);
  });

  test.each([
    ["header", 8],
    ["totals row", 12],
  ] as const)(
    "keeps other filters when the active cell is in the table %s",
    async (_label, row) => {
      const table = {
        ...rankTable("Sales", 8, true),
        filter: rankFilter({ start: { row: 8, column: 1 }, end: { row: 11, column: 1 } }),
      };
      const otherTable = rankTable("Costs", 0);
      const worksheetFilter = rankFilter({
        start: { row: 16, column: 0 },
        end: { row: 19, column: 1 },
      });
      const f = fixture(table, { row, column: 1 }, otherTable);
      f.sheet.filter = worksheetFilter;
      f.selection.range = { start: { row: 0, column: 0 }, end: { row: 19, column: 1 } };
      await nextTick();

      await f.clear.trigger("click");

      expect(f.sheet.tables).toEqual([
        { ...table, filter: { ...table.filter, columns: [] } },
        otherTable,
      ]);
      expect(f.sheet.filter).toEqual(worksheetFilter);
      expect(f.clear.attributes("aria-disabled")).toBe("true");

      const address = { row: 17, column: 1 };
      f.selection.address = address;
      f.selection.range = { start: address, end: address };
      await nextTick();
      expect(f.clear.attributes("aria-disabled")).toBe("false");
      await f.clear.trigger("click");
      expect(f.sheet.filter).toEqual({ ...worksheetFilter, columns: [] });
      expect(f.sheet.tables?.[1]).toEqual(otherTable);
    },
  );

  test("requires a successful edit flush and honors AutoFilter permission", async () => {
    const table = rankTable("Sales", 0);
    const f = fixture(table, { row: 3, column: 1 });
    f.flush.mockReturnValueOnce(false);
    await f.clear.trigger("click");
    expect(f.flush).toHaveBeenCalledOnce();
    expect(f.sheet.tables).toEqual([table]);

    executeWorkbookCommand(f.session, createSetSheetProtectionCommand(f.sheet.id, true));
    await nextTick();
    expect(f.clear.attributes("aria-disabled")).toBe("true");
    await f.clear.trigger("click");
    expect(f.sheet.tables).toEqual([table]);

    executeWorkbookCommand(
      f.session,
      createSetSheetProtectionCommand(f.sheet.id, true, { editableRanges: [], autoFilter: true }),
    );
    await nextTick();
    expect(f.clear.attributes("aria-disabled")).toBe("false");
    await f.clear.trigger("click");
    expect(f.sheet.tables?.[0]?.filter?.columns).toEqual([]);
  });
});

describe("Reapply filter for the selected target", () => {
  test.each(["missing", "empty"] as const)(
    "reapplies and clears a covering worksheet advanced filter when table criteria are %s",
    async (tableConditions) => {
      const table = rankTable("Sales", 0);
      table.filter = tableConditions === "empty" ? { range: table.range, columns: [] } : null;
      const f = fixture(table, { row: 1, column: 0 });
      for (const [row, value] of ["Team", "East", "East", "West"].entries()) {
        setCellContent(f.sheet, { row, column: 0 }, { kind: "literal", value });
      }
      f.controller.openAdvancedFilter();
      f.controller.applyAdvancedFilter({
        mode: "inPlace",
        listRange: "A1:B4",
        criteriaRange: "",
        destination: "",
        uniqueOnly: true,
        overwrite: false,
      });
      expect(f.sheet.filter?.advanced).toMatchObject({ uniqueOnly: true, hiddenRows: [] });
      executeWorkbookCommand(
        f.session,
        createSetCellContentCommand(
          f.sheet.id,
          { row: 2, column: 1 },
          { kind: "literal", value: 10 },
        ),
      );
      await nextTick();
      expect(f.reapply.attributes("aria-disabled")).toBe("false");
      expect(f.clear.attributes("aria-disabled")).toBe("false");

      await f.reapply.trigger("click");
      expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 2, end: 2 }]);
      expect(undoWorkbookCommand(f.session)).toBe(true);
      expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([]);
      await f.reapply.trigger("click");
      await f.clear.trigger("click");

      expect(f.sheet.filter).toBeNull();
      expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([]);
      expect(f.sheet.tables).toEqual([table]);
      expect(undoWorkbookCommand(f.session)).toBe(true);
      expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 2, end: 2 }]);
    },
  );

  test("keeps the advanced filter untouched for active table criteria or a cell outside its range", async () => {
    const table = rankTable("Sales", 8);
    const f = fixture(table, { row: 9, column: 1 });
    const advanced = {
      range: table.range,
      columns: [],
      advanced: { uniqueOnly: true, hiddenRows: [] },
    };
    f.sheet.filter = advanced;
    await nextTick();
    await f.clear.trigger("click");
    expect(f.sheet.tables?.[0]?.filter?.columns).toEqual([]);
    expect(f.sheet.filter).toEqual(advanced);

    const unrelated = {
      ...advanced,
      range: { start: { row: 0, column: 0 }, end: { row: 3, column: 1 } },
    };
    f.sheet.filter = unrelated;
    await nextTick();
    expect(f.clear.attributes("aria-disabled")).toBe("true");
    f.controller.clearFilter();
    f.controller.reapplyFilter();
    expect(f.sheet.filter).toEqual(unrelated);
    expect(f.sheet.tables?.[0]?.filter?.range).toEqual(table.range);
  });

  test("keeps worksheet advanced operations behind sheet protection", async () => {
    const table = rankTable("Sales", 0);
    table.filter = null;
    const f = fixture(table, { row: 1, column: 0 });
    f.sheet.filter = {
      range: table.range,
      columns: [],
      advanced: { uniqueOnly: true, hiddenRows: [{ start: 2, end: 2 }] },
    };
    executeWorkbookCommand(
      f.session,
      createSetSheetProtectionCommand(f.sheet.id, true, { editableRanges: [], autoFilter: true }),
    );
    await nextTick();
    expect(f.clear.attributes("aria-disabled")).toBe("true");
    expect(f.reapply.attributes("aria-disabled")).toBe("true");
    await f.clear.trigger("click");
    await f.reapply.trigger("click");
    expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 2, end: 2 }]);
  });

  test.each([
    ["yyyy-mm-dd hh:mm:ss", "date"],
    ["[>=40000]yyyy-mm-dd;0.00", "number"],
    ["[>=100]0.00;yyyy-mm-dd", "date"],
    ["[h]:mm:ss", "number"],
    ["0.00", "number"],
  ])("chooses the menu for custom format %s from a date-bearing value", (code, preferredKind) => {
    const table = rankTable("Calendar", 0);
    const f = fixture(table, { row: 1, column: 1 });
    setCellStyle(f.sheet, { row: 1, column: 1 }, { numberFormat: { kind: "custom", code } });
    f.controller.openColumnFilter({ column: 1, range: table.range, tableId: table.id });
    expect(f.controller.filterState.value?.preferredKind).toBe(preferredKind);
  });

  test("refreshes the date period within a table's filter subrange and leaves other filters alone", async () => {
    vi.setSystemTime(new Date(2026, 11, 20));
    const table = rankTable("Sales", 8, true);
    const otherTable = rankTable("Costs", 0);
    const range = { start: { row: 8, column: 1 }, end: { row: 10, column: 1 } };
    const oldPeriod = createFilterDatePeriodCondition("thisMonth", new Date(2026, 10, 20), "1900");
    const column = { column: 1, allowedValues: [], condition: oldPeriod };
    table.filter = { range, columns: [column], allowMergedCells: true };
    const f = fixture(table, { row: 12, column: 1 }, otherTable);
    const worksheetFilter = rankFilter({
      start: { row: 16, column: 0 },
      end: { row: 19, column: 1 },
    });
    f.sheet.filter = worksheetFilter;
    const refreshedPeriod = createFilterDatePeriodCondition("thisMonth", new Date(), "1900");
    await nextTick();
    expect(f.reapply.attributes("aria-disabled")).toBe("false");
    expect(f.controller.filterActive.value).toBe(true);

    await f.reapply.trigger("click");

    expect(f.sheet.tables?.[0]).toEqual({
      ...table,
      filter: { ...table.filter, columns: [{ ...column, condition: refreshedPeriod }] },
    });
    expect(f.sheet.tables?.[1]).toEqual(otherTable);
    expect(f.sheet.filter).toEqual(worksheetFilter);
    expect(f.session.history.undoStack).toHaveLength(1);
    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(f.sheet.tables).toEqual([table, otherTable]);
  });

  test("refreshes the worksheet filter independently of a table with the same range", async () => {
    vi.setSystemTime(new Date(2026, 11, 20));
    const table = rankTable("Sales", 8);
    const f = fixture(table, { row: 0, column: 4 });
    f.session.workbook.dateSystem = "1904";
    const otherColumn = { column: 0, allowedValues: [{ kind: "string", value: "East" }] } as const;
    const condition = createFilterDatePeriodCondition("today", new Date(2026, 11, 19), "1904");
    f.sheet.filter = {
      range: table.range,
      columns: [
        { ...otherColumn, allowedValues: [...otherColumn.allowedValues] },
        { column: 1, allowedValues: [], condition },
      ],
    };
    await nextTick();

    await f.reapply.trigger("click");

    const refreshed = createFilterDatePeriodCondition("today", new Date(), "1904");
    expect(f.sheet.filter?.columns).toEqual([
      otherColumn,
      { column: 1, allowedValues: [], condition: refreshed },
    ]);
    expect(f.sheet.tables).toEqual([table]);
    expect(f.session.history.undoStack).toHaveLength(1);
    expect(undoWorkbookCommand(f.session)).toBe(true);
    expect(f.sheet.filter?.columns[1]?.condition).toEqual(condition);
    expect(f.sheet.tables).toEqual([table]);
  });

  test("reads and writes the filter opened from a header even when both filters share its range", () => {
    const table = rankTable("Sales", 8);
    const tableCategory = {
      column: 0,
      allowedValues: [{ kind: "string" as const, value: "West" }],
    };
    table.filter!.columns.push(tableCategory);
    const f = fixture(table, { row: 0, column: 4 });
    for (const [offset, value] of ["East", "West", "West"].entries()) {
      setCellContent(f.sheet, { row: 9 + offset, column: 0 }, { kind: "literal", value });
    }
    const worksheetCategory = {
      column: 0,
      allowedValues: [{ kind: "string" as const, value: "East" }],
    };
    const condition = createFilterDatePeriodCondition("today", new Date(2026, 11, 19), "1900");
    f.sheet.filter = {
      range: table.range,
      columns: [worksheetCategory, { column: 1, allowedValues: [], condition }],
    };
    const header = { column: 1, range: table.range };
    f.controller.openColumnFilter(header);
    expect(f.controller.filterState.value).toMatchObject({
      preferredKind: "date",
      criteria: condition,
      values: [{ key: { kind: "number", value: 10 } }],
    });
    f.controller.clearColumnFilter();
    expect(f.sheet.filter?.columns).toEqual([worksheetCategory]);
    expect(f.sheet.tables).toEqual([table]);

    f.controller.openColumnFilter({ ...header, tableId: table.id });
    expect(f.controller.filterState.value).toMatchObject({
      criteria: { kind: "rank" },
      values: [{ key: { kind: "number", value: 20 } }, { key: { kind: "number", value: 30 } }],
    });
    f.controller.applyColumnFilter({ includedKeys: [], criteria: condition });
    expect(f.sheet.filter?.columns).toEqual([worksheetCategory]);
    expect(f.sheet.tables?.[0]?.filter?.columns).toEqual([
      tableCategory,
      { column: 1, allowedValues: [], condition },
    ]);
  });

  test("keeps reapplying a table behind the edit flush and AutoFilter permission", async () => {
    const table = rankTable("Sales", 0);
    const f = fixture(table, { row: 3, column: 1 });
    expect(f.controller.filterActive.value).toBe(false);
    expect(f.reapply.attributes("aria-disabled")).toBe("false");
    f.flush.mockReturnValueOnce(false);
    await f.reapply.trigger("click");
    expect(f.flush).toHaveBeenCalledOnce();
    expect(f.sheet.tables).toEqual([table]);

    executeWorkbookCommand(f.session, createSetSheetProtectionCommand(f.sheet.id, true));
    await nextTick();
    expect(f.reapply.attributes("aria-disabled")).toBe("true");
    await f.reapply.trigger("click");
    expect(f.flush).toHaveBeenCalledOnce();

    executeWorkbookCommand(
      f.session,
      createSetSheetProtectionCommand(f.sheet.id, true, { editableRanges: [], autoFilter: true }),
    );
    await nextTick();
    expect(f.reapply.attributes("aria-disabled")).toBe("false");
    await f.reapply.trigger("click");
    expect(f.flush).toHaveBeenCalledTimes(2);
    expect(f.sheet.tables).toEqual([table]);
  });
});
