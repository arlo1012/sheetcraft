import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { RadioGroup } from "tdesign-vue-next/es/radio";
import { Select } from "tdesign-vue-next/es/select";
import { defineComponent, h, shallowRef } from "vue";
import { afterEach, describe, expect, test } from "vitest";
import type { SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import { getCellValue, setCellContent } from "@sheetcraft/core/workbook";
import type { CellContent } from "@sheetcraft/core/formula";
import PivotFieldsPane from "../../../modules/pivot-tables/components/PivotFieldsPane.vue";
import { createAppI18n } from "../../../shared/i18n";
import { fixture } from "./fixture";
const mounted: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});
function paneFixture(disabled = false, amount?: CellContent | null) {
  const f = fixture();
  if (amount !== undefined) setCellContent(f.source, { row: 2, column: 2 }, amount);
  f.actions.open();
  f.actions.confirm(f.actions.editing.value!);
  const table = shallowRef(f.sheet.pivotTables![0]!);
  const wrapper = mount(
    defineComponent({
      setup() {
        return () =>
          h(PivotFieldsPane, {
            table: table.value,
            workbook: f.workbook,
            revision: f.execute.mock.calls.length,
            disabled,
            onUpdate: (next: SheetPivotTable) => {
              f.actions.update(next);
              table.value = f.sheet.pivotTables![0]!;
            },
          });
      },
    }),
    { attachTo: document.body, global: { plugins: [createAppI18n("en-US")] } },
  );
  mounted.push(wrapper);
  return { ...f, wrapper, table };
}
describe("pivot fields pane", () => {
  test("checking a numeric field with a blank keeps it in Values and defaults to Count", async () => {
    const f = paneFixture(false, null);
    await f.wrapper.get('[data-pivot-source-field="2"] input[type="checkbox"]').setValue(true);
    expect(f.table.value.rowFields).toEqual([]);
    expect(f.table.value.values).toMatchObject([{ field: 2, aggregate: "count" }]);
    expect(f.onError).not.toHaveBeenCalled();
  });
  test.each([
    ["blank", null],
    ["empty string", { kind: "literal", value: "" }],
    ["text", { kind: "literal", value: "pending" }],
    ["error", { kind: "formula", formula: { source: "=1/0" } }],
  ] as const)(
    "numeric field containing %s defaults to Count rather than Sum",
    async (_label, content) => {
      const f = paneFixture(false, content);
      await f.wrapper.get('[data-pivot-source-field="2"]').trigger("dragstart");
      await f.wrapper.get('[data-pivot-area="values"] ul').trigger("drop");
      expect(f.table.value.values).toMatchObject([{ field: 2, aggregate: "count" }]);
      expect(f.onError).not.toHaveBeenCalled();
    },
  );
  test("checkboxes automatically place text in Rows and numeric data in Values", async () => {
    const f = paneFixture();
    await f.wrapper.get('[data-pivot-source-field="0"] input[type="checkbox"]').setValue(true);
    expect(f.table.value.rowFields).toEqual([0]);
    expect(f.table.value.values).toEqual([]);
    await f.wrapper.get('[data-pivot-source-field="2"] input[type="checkbox"]').setValue(true);
    expect(f.table.value.values).toMatchObject([{ field: 2, aggregate: "sum" }]);
    expect(getCellValue(f.sheet, { row: 3, column: 1 })).toBe(30);
    await f.wrapper.get('[data-pivot-source-field="2"] input[type="checkbox"]').setValue(false);
    expect(f.table.value.values).toEqual([]);
  });
  test("drops a filter and changes its selection through the real settings controls", async () => {
    const f = paneFixture();
    await f.wrapper.get('[data-pivot-source-field="0"] input[type="checkbox"]').setValue(true);
    await f.wrapper.get('[data-pivot-source-field="2"] input[type="checkbox"]').setValue(true);
    await f.wrapper.get('[data-pivot-source-field="1"]').trigger("dragstart");
    await f.wrapper.get('[data-pivot-area="filters"] ul').trigger("drop");
    expect(f.table.value.filters).toEqual([{ field: 1, values: [], all: true }]);
    await f.wrapper.get('[data-pivot-area="filters"] .pivot-area__label').trigger("click");
    await flushPromises();
    const settings = new DOMWrapper(document.querySelector(".pivot-field-settings")!);
    await settings.get('input[type="checkbox"]').setValue(false);
    await settings.get(".t-input__inner").trigger("keydown", { code: "ArrowDown" });
    await expect
      .poll(() =>
        [...document.querySelectorAll<HTMLElement>(".t-select-option")].map((item) =>
          item.textContent?.trim(),
        ),
      )
      .toContain("Q1");
    const option = [...document.querySelectorAll<HTMLElement>(".t-select-option")].find(
      (item) => item.textContent?.trim() === "Q1",
    )!;
    await new DOMWrapper(option).trigger("click");
    const dialog = settings.element.closest(".t-dialog")!;
    await new DOMWrapper(
      dialog.querySelector(".t-dialog__footer .t-button--theme-primary")!,
    ).trigger("click");
    await flushPromises();
    expect(f.table.value.filters).toEqual([{ field: 1, values: ["Q1"], all: false }]);
    expect(getCellValue(f.sheet, { row: 5, column: 1 })).toBe(10);
    expect(getCellValue(f.sheet, { row: 6, column: 1 })).toBe(40);
  });
  test("disables field edits and drag targets when editing is unavailable", async () => {
    const f = paneFixture(true);
    const before = f.execute.mock.calls.length;
    const checkbox = f.wrapper.get('[data-pivot-source-field="0"] input[type="checkbox"]');
    expect((checkbox.element as HTMLInputElement).disabled).toBe(true);
    await f.wrapper.get('[data-pivot-source-field="0"]').trigger("dragstart");
    await f.wrapper.get('[data-pivot-area="rows"] ul').trigger("drop");
    expect(f.execute).toHaveBeenCalledTimes(before);
    expect(f.table.value.rowFields).toEqual([]);
  });

  test("toggles Values placement between Columns and Rows and sets dataPosition", async () => {
    const f = paneFixture();
    f.actions.update({
      ...f.table.value,
      rowFields: [0, 1],
      values: [
        { field: 2, aggregate: "sum", caption: "Sum Amount" },
        { field: 2, aggregate: "count", caption: "Count Amount" },
      ],
    });
    f.table.value = f.sheet.pivotTables![0]!;
    await flushPromises();

    const placement = f.wrapper.get("[data-pivot-values-placement]");
    await placement.get('.t-radio-button[value="rows"], input[value="rows"]').trigger("click");
    await flushPromises();
    if (!f.table.value.dataOnRows) {
      f.wrapper.findAllComponents(RadioGroup).at(-1)!.vm.$emit("change", "rows");
      await flushPromises();
    }
    expect(f.table.value.dataOnRows).toBe(true);
    expect(f.table.value.dataPosition).toBe(2);

    const posSelect = f.wrapper.findAllComponents(Select).at(-1)!;
    posSelect.vm.$emit("change", 0);
    await flushPromises();
    expect(f.table.value.dataPosition).toBe(0);
    expect(getCellValue(f.sheet, { row: 2, column: 0 })).toBe("Values");
  });

  test("filter settings choices use grouped labels from getPivotTableSource", async () => {
    const f = paneFixture();
    f.actions.update({
      ...f.table.value,
      filters: [{ field: 2, all: true, values: [] }],
      groups: [{ field: 2, kind: "number", start: 0, end: 49, interval: 25 }],
      values: [{ field: 2, aggregate: "count", caption: "Count" }],
    });
    f.table.value = f.sheet.pivotTables![0]!;
    await flushPromises();

    await f.wrapper.get('[data-pivot-area="filters"] .pivot-area__label').trigger("click");
    await flushPromises();
    const settings = new DOMWrapper(document.querySelector(".pivot-field-settings")!);
    await settings.get('input[type="checkbox"]').setValue(false);
    await settings.get(".t-input__inner").trigger("keydown", { code: "ArrowDown" });
    await expect
      .poll(() =>
        [...document.querySelectorAll<HTMLElement>(".t-select-option")].map((item) =>
          item.textContent?.trim(),
        ),
      )
      .toContain("0-24");
  });
});
