import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, reactive } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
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
  createSheetEvaluator,
  getActiveSheet,
  setCellContent,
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
  wrapper = mount(
    defineComponent({
      setup() {
        const controller = useDataToolsController({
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
    selection,
    flush,
    clear: wrapper.get('[data-data-action="clear-filter"]'),
    reapply: wrapper.get('[data-data-action="reapply-filter"]'),
  };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("Show All for structured tables", () => {
  test("clears a table-only rank filter through the Ribbon and can undo the change", async () => {
    const table = rankTable("Sales", 0);
    const f = fixture(table, { row: 3, column: 1 });
    expect(createSheetFilterHiddenRowIntervals(f.sheet)).toEqual([{ start: 1, end: 2 }]);
    expect(f.clear.attributes("aria-disabled")).toBe("false");
    expect(f.reapply.attributes("aria-disabled")).toBe("true");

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
