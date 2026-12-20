import { defineComponent, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { describe, expect, test } from "vitest";
import { getCanvasLayout, mountSheetGrid } from "./fixture";
import { createSetSheetProtectionCommand } from "@sheetcraft/core/commands";
import { executeWorkbookCommand, undoWorkbookCommand } from "@sheetcraft/core/history";
import { createBuiltinTableStyles } from "@sheetcraft/core/table-styles";
import { createSheetEvaluator, setCellValue } from "@sheetcraft/core/workbook";
import SheetSurface from "../../../../../modules/sheet-grid/components/SheetSurface.vue";
import { useDataToolsController } from "../../../../../modules/data-tools/useDataToolsController";
import { createAppI18n } from "../../../../../shared/i18n";
import MenuItem from "../../../../../shared/menu/MenuItem.vue";
import type { SheetRenderFrame } from "../../../../../modules/sheet-rendering/sheet-render-frame";

function inlineOffset(element: HTMLElement): number {
  let offset = 0;
  let current: HTMLElement | null = element;
  while (current && !current.classList.contains("sheet-data-controls")) {
    offset += Number.parseFloat(current.style.top || "0");
    current = current.parentElement;
  }
  return offset;
}

describe("SheetGrid data controls", () => {
  test("anchors a request to the visible filter header cell and reflects an applied column", async () => {
    const { actions, sheet, wrapper } = mountSheetGrid({
      beforeMount(target) {
        target.filter = {
          range: { start: { row: 0, column: 0 }, end: { row: 6, column: 2 } },
          columns: [{ column: 1, allowedValues: [{ kind: "string", value: "open" }] }],
        };
      },
    });
    await nextTick();

    const buttons = wrapper.findAll(".sheet-data-controls__filter");
    expect(buttons).toHaveLength(3);
    expect(buttons[1]!.classes()).toContain("is-active");
    await buttons[1]!.trigger("click");
    expect(actions.data.filterColumnRequest.mock.calls[0]?.[0]).toMatchObject({ column: 1 });
    expect(sheet.filter?.range.start.row).toBe(0);
  });

  test("opens and updates the stored table filter subrange through its header control", async () => {
    const range = { start: { row: 0, column: 1 }, end: { row: 3, column: 2 } };
    const region = { column: 1, allowedValues: [{ kind: "string" as const, value: "East" }] };
    const oldAmount = { column: 2, allowedValues: [{ kind: "number" as const, value: 10 }] };
    const { actions, session, sheet, wrapper } = mountSheetGrid({
      beforeMount(target) {
        for (const [row, values] of [
          ["Name", "Region", "Amount", "Status"],
          ["A", "East", 10, "Open"],
          ["B", "East", 20, "Open"],
          ["C", "West", 30, "Closed"],
          ["D", "East", 100, "Open"],
          ["Total", "East", 160, ""],
        ].entries()) {
          for (const [column, value] of values.entries())
            setCellValue(target, { row, column }, value);
        }
        target.tables = [
          {
            id: "sales",
            name: "SalesTable",
            range: { start: { row: 0, column: 0 }, end: { row: 5, column: 3 } },
            columns: ["Name", "Region", "Amount", "Status"].map((name) => ({ id: name, name })),
            style: createBuiltinTableStyles()[0]!,
            headerRow: true,
            totalRow: true,
            firstColumn: false,
            lastColumn: false,
            bandedRows: true,
            bandedColumns: false,
            filterButton: true,
            filter: { range, columns: [region, oldAmount] },
          },
        ];
      },
    });
    const address = { row: 0, column: 2 };
    let controller!: ReturnType<typeof useDataToolsController>;
    const host = mount(
      defineComponent({
        setup() {
          controller = useDataToolsController({
            notify: () => {},
            getWorkbook: () => session.workbook,
            getSelection: () => ({ address, range: { start: address, end: address } }),
            getSheetEvaluator: () => createSheetEvaluator(sheet),
            getGeneration: () => 0,
            getRevision: () => session.history.revision,
            isBusy: () => false,
            execute: (command) => executeWorkbookCommand(session, command),
            flush: () => true,
            focusSheet: () => {},
          });
          return () => null;
        },
      }),
      { global: { plugins: [createAppI18n("en-US")] } },
    );
    try {
      actions.data.filterColumnRequest.mockImplementation(controller.openColumnFilter);
      executeWorkbookCommand(
        session,
        createSetSheetProtectionCommand(sheet.id, true, { editableRanges: [], autoFilter: true }),
      );
      await nextTick();
      const buttons = wrapper.findAll(".sheet-data-controls__filter");
      expect(buttons.map((button) => button.attributes("data-filter-column"))).toEqual(["1", "2"]);
      expect(buttons[1]!.classes()).toContain("is-active");
      await buttons[1]!.trigger("click");
      expect(actions.data.filterColumnRequest).toHaveBeenCalledWith(
        expect.objectContaining({ column: 2, range, tableId: "sales" }),
      );
      expect(controller.filterState.value).toMatchObject({
        columnLabel: "Amount (C)",
        appliedKeys: oldAmount.allowedValues,
        values: [{ key: { kind: "number", value: 10 } }, { key: { kind: "number", value: 20 } }],
      });
      const includedKeys = [{ kind: "number" as const, value: 20 }];
      controller.applyColumnFilter({ includedKeys });
      expect(sheet.tables?.[0]?.filter).toMatchObject({
        range,
        columns: [region, { column: 2, allowedValues: includedKeys }],
      });
      expect(undoWorkbookCommand(session)).toBe(true);
      expect(sheet.tables?.[0]?.filter).toMatchObject({ range, columns: [region, oldAmount] });
    } finally {
      host.unmount();
      wrapper.unmount();
    }
  });

  test("keeps a collapsed group reopen control on a visible header boundary", async () => {
    const { actions, wrapper } = mountSheetGrid({
      beforeMount(sheet) {
        sheet.outlineGroups = [{ id: "rows-1-3", axis: "row", start: 1, end: 3, collapsed: true }];
      },
    });
    await nextTick();

    expect(getCanvasLayout(wrapper).panes.body.rows.map((item) => item.index)).not.toEqual(
      expect.arrayContaining([1, 2, 3]),
    );
    const control = wrapper.get(".sheet-data-controls__outline");
    await control.trigger("click");
    expect(actions.data.outlineToggle.mock.calls[0]?.[0]).toEqual({
      id: "rows-1-3",
      collapsed: false,
    });
  });

  test("shows three row levels when subtotal detail groups have a total parent group", async () => {
    const { actions, wrapper } = mountSheetGrid({
      beforeMount(sheet) {
        sheet.outlineGroups = [
          { id: "subtotal-total", axis: "row", start: 1, end: 6, collapsed: false },
          { id: "subtotal-a", axis: "row", start: 1, end: 2, collapsed: false },
          { id: "subtotal-b", axis: "row", start: 4, end: 5, collapsed: false },
        ];
      },
    });
    await nextTick();

    const levels = wrapper.findAll(".sheet-data-controls__outline-levels--rows button");
    expect(levels.map((level) => level.text())).toEqual(["1", "2", "3"]);
    expect(wrapper.get(".sheet-grid").attributes("style")).toContain(
      "--sheet-row-header-width: 112px",
    );
    await levels[0]!.trigger("click");
    await levels[1]!.trigger("click");
    await levels[2]!.trigger("click");
    expect(actions.data.outlineLevel.mock.calls.map(([payload]) => payload)).toEqual([
      { axis: "row", level: 0 },
      { axis: "row", level: 1 },
      { axis: "row", level: 2 },
    ]);
  });

  test("reserves separate outline space when row and column quick tools are enabled", async () => {
    const { wrapper } = mountSheetGrid({
      showAxisQuickTools: true,
      beforeMount(sheet) {
        sheet.freezePanes = { rows: 1, columns: 1 };
        sheet.outlineGroups = [
          { id: "row-total", axis: "row", start: 1, end: 6, collapsed: false },
          { id: "row-detail", axis: "row", start: 1, end: 2, collapsed: false },
          { id: "column-total", axis: "column", start: 1, end: 6, collapsed: false },
          { id: "column-detail", axis: "column", start: 1, end: 2, collapsed: false },
        ];
      },
    });
    await nextTick();

    expect(wrapper.get(".sheet-grid").attributes("style")).toContain(
      "--sheet-row-header-width: 132px",
    );
    expect(wrapper.get(".sheet-grid").attributes("style")).toContain(
      "--sheet-column-header-height: 112px",
    );
    expect(
      wrapper.get(".sheet-data-controls__outline-levels--rows").element.getAttribute("style"),
    ).toContain("left: 22px");
    expect(
      wrapper.get(".sheet-data-controls__outline-levels--rows").element.getAttribute("style"),
    ).toContain("top: 94px");
    expect(
      wrapper.get(".sheet-data-controls__outline-levels--columns").element.getAttribute("style"),
    ).toContain("top: 22px");
    const frame = wrapper.getComponent(SheetSurface).props("frame") as SheetRenderFrame;
    expect(frame.headerSize).toEqual({ width: 132, height: 112 });
    expect(frame.body).toMatchObject({ x: 132, y: 112 });
    expect(frame.layout.freeze).toEqual({ rows: 1, columns: 1 });
    const columnControls = wrapper.findAll(".sheet-data-controls__outline--column");
    expect(columnControls).toHaveLength(2);
    expect(
      columnControls.every((control) =>
        control.element.parentElement?.classList.contains(
          "sheet-data-controls__column-outline-track",
        ),
      ),
    ).toBe(true);
  });

  test("shows only the collapsed total control until it is expanded", async () => {
    const { actions, sheet, wrapper } = mountSheetGrid({
      beforeMount(target) {
        target.outlineGroups = [
          { id: "total", axis: "row", start: 1, end: 6, collapsed: true },
          { id: "detail-a", axis: "row", start: 1, end: 2, collapsed: true },
          { id: "detail-b", axis: "row", start: 4, end: 5, collapsed: true },
        ];
      },
    });
    await nextTick();

    expect(wrapper.findAll(".sheet-data-controls__outline")).toHaveLength(1);
    await wrapper.get(".sheet-data-controls__outline").trigger("click");
    expect(actions.data.outlineToggle.mock.calls[0]?.[0]).toEqual({
      id: "total",
      collapsed: false,
    });

    sheet.outlineGroups![0]!.collapsed = false;
    await nextTick();
    expect(wrapper.findAll(".sheet-data-controls__outline")).toHaveLength(3);
  });

  test.each([
    { id: "below", start: 1, end: 2, summaryRow: 3, summaryBelow: true, collapsed: true },
    { id: "below", start: 1, end: 2, summaryRow: 3, summaryBelow: true, collapsed: false },
    { id: "above", start: 2, end: 3, summaryRow: 1, summaryBelow: false, collapsed: true },
    { id: "above", start: 2, end: 3, summaryRow: 1, summaryBelow: false, collapsed: false },
  ])(
    "anchors a subtotal control on its summary row (%s)",
    async ({ id, start, end, summaryRow, summaryBelow, collapsed }) => {
      const { sheet, wrapper } = mountSheetGrid({
        beforeMount(target) {
          target.outlineGroups = [{ id: `${id}-group-0`, axis: "row", start, end, collapsed }];
          target.subtotalMetadata = [
            {
              id,
              range: { start: { row: 0, column: 0 }, end: { row: 4, column: 1 } },
              generatedRows: [summaryRow],
              summaryBelow,
            },
          ];
        },
      });
      await nextTick();

      expect(sheet.subtotalMetadata?.[0]?.summaryBelow).toBe(summaryBelow);
      const frame = wrapper.getComponent(SheetSurface).props("frame") as SheetRenderFrame;
      const summaryItem = frame.rowHeaders
        .flatMap((pane) => pane.items)
        .find((item) => item.index === summaryRow)!;
      const control = wrapper.get(".sheet-data-controls__outline--row");
      expect(inlineOffset(control.element as HTMLElement) + 8).toBe(
        summaryItem.offset + summaryItem.size / 2,
      );
    },
  );

  test("passes a selected validation literal to the action without changing the cell directly", async () => {
    const { actions, wrapper } = mountSheetGrid({
      validationInfo: { values: ["=literal", 7, true], prompt: { message: "Choose a status" } },
    });
    await nextTick();

    await wrapper.get(".sheet-data-controls__validation").trigger("click");
    await wrapper.findAllComponents(MenuItem)[0]!.trigger("click");
    expect(actions.data.validationChoose.mock.calls[0]?.[0]).toEqual({
      address: { row: 0, column: 0 },
      value: "=literal",
    });
  });

  test.each([7, true, "=literal"])(
    "preserves the selected validation value type (%j)",
    async (value) => {
      const { actions, wrapper } = mountSheetGrid({
        validationInfo: { values: [value] },
      });
      await nextTick();

      await wrapper.get(".sheet-data-controls__validation").trigger("click");
      await wrapper.getComponent(MenuItem).trigger("click");
      expect(actions.data.validationChoose.mock.calls[0]?.[0]).toEqual({
        address: { row: 0, column: 0 },
        value,
      });
    },
  );

  test("keeps the first value and its type when display-equivalent choices are deduplicated", async () => {
    const { actions, wrapper } = mountSheetGrid({
      validationInfo: { values: [7, "7", true, "true", false, ""] },
    });
    await nextTick();

    await wrapper.get(".sheet-data-controls__validation").trigger("click");
    const items = wrapper.findAllComponents(MenuItem);
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.text())).toEqual(["7", "true", "false"]);
    await items[0]!.trigger("click");
    expect(actions.data.validationChoose.mock.calls[0]?.[0]).toEqual({
      address: { row: 0, column: 0 },
      value: 7,
    });
  });
});
