import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { buildPivotResult, type SheetPivotTable } from "@sheetcraft/core/pivot-tables";
import { undoWorkbookCommand, redoWorkbookCommand } from "@sheetcraft/core/history";
import { setCellContent } from "@sheetcraft/core/workbook";
import PivotAnalysisToolbar, {
  type PivotAnalysisToolbarActions,
} from "../../../modules/pivot-tables/components/PivotAnalysisToolbar.vue";
import PivotCalculatedFieldDialog from "../../../modules/pivot-tables/components/PivotCalculatedFieldDialog.vue";
import { createAppI18n } from "../../../shared/i18n";
import { fixture } from "./fixture";

const mounted: Array<{ unmount(): void }> = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

function setupDialog(overrides: Partial<SheetPivotTable> = {}, activeField?: number) {
  const f = fixture();
  setCellContent(f.source, { row: 0, column: 2 }, { kind: "literal", value: "Unit Price" });
  f.actions.open();
  f.actions.confirm(f.actions.editing.value!);
  f.actions.update({
    ...f.sheet.pivotTables![0]!,
    rowFields: [0],
    columnFields: [1],
    values: [{ field: 2, aggregate: "sum", caption: "Unit Price" }],
    ...overrides,
  });
  const table = f.sheet.pivotTables![0]!;
  const wrapper = mount(PivotCalculatedFieldDialog, {
    attachTo: document.body,
    props: { table, workbook: f.workbook, revision: 1, activeField },
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  return { ...f, table, wrapper };
}

function dialogDom() {
  return new DOMWrapper(document.querySelector(".t-dialog")!);
}

describe("pivot calculated fields and items", () => {
  test("creates, edits, quotes field inserts, validates errors, and deletes calculated fields", async () => {
    const { wrapper } = setupDialog();
    const root = dialogDom();

    // Insert spaced field name via Available Fields helper -> auto-quotes as 'Unit Price'.
    await root.get('[data-option-list-value="Unit Price"]').trigger("click");
    await root.get('[data-pivot-calc-insert="field"]').trigger("click");
    expect(
      (root.get("[data-pivot-calc-field-formula] input").element as HTMLInputElement).value,
    ).toBe("='Unit Price'");

    // Invalid syntax is rejected cleanly in the footer status alert without closing.
    await root.get("[data-pivot-calc-field-name] input").setValue("Tax");
    await root.get("[data-pivot-calc-field-formula] input").setValue("='Unit Price' +");
    await root.get('[data-pivot-calc-save="field"]').trigger("click");
    expect(root.get('[role="alert"]').text()).toBeTruthy();
    expect(wrapper.emitted("confirm")).toBeUndefined();

    // Valid calculated field is added and automatically queued for Values area.
    await root.get("[data-pivot-calc-field-formula] input").setValue("='Unit Price' * 0.1");
    await root.get('[data-pivot-calc-save="field"]').trigger("click");
    expect(root.findAll('[role="alert"]')).toHaveLength(0);

    // Selecting the defined calculated field allows modifying and confirming.
    await root.get('[data-option-list-value="0"]').trigger("click");
    await root.get("[data-pivot-calc-field-name] input").setValue("SalesTax");
    await root.get('[data-pivot-calc-save="field"]').trigger("click");
    await root.get("[data-pivot-calc-confirm]").trigger("click");

    const emitted = wrapper.emitted("confirm")?.[0]?.[0] as SheetPivotTable;
    expect(emitted.calculatedFields).toEqual([
      { name: "SalesTax", formula: "='Unit Price' * 0.1" },
    ]);
    expect(emitted.values).toContainEqual(
      expect.objectContaining({ calculatedField: "SalesTax", caption: "SalesTax" }),
    );
  });

  test("deletes calculated field and clears dependent value entry cleanly", async () => {
    const { wrapper } = setupDialog({
      calculatedFields: [{ name: "Bonus", formula: "='Unit Price' * 0.2" }],
      values: [
        { field: 2, aggregate: "sum", caption: "Unit Price" },
        { field: -1, calculatedField: "Bonus", aggregate: "sum", caption: "Bonus" },
      ],
    });
    const root = dialogDom();
    await root.get('[data-option-list-value="0"]').trigger("click");
    await root.get('[data-pivot-calc-delete="field"]').trigger("click");
    await root.get("[data-pivot-calc-confirm]").trigger("click");
    const emitted = wrapper.emitted("confirm")?.[0]?.[0] as SheetPivotTable;
    expect(emitted.calculatedFields).toBeUndefined();
    expect(emitted.values).toEqual([{ field: 2, aggregate: "sum", caption: "Unit Price" }]);
  });

  test("creates calculated items with item insertion and solveOrder on selected axis field", async () => {
    const { wrapper, workbook } = setupDialog(
      {
        calculatedItems: [{ field: 0, name: "AllRegions", formula: "=East + West", solveOrder: 1 }],
      },
      1,
    );
    const root = dialogDom();
    await root.findAll(".t-tabs__nav-item")[1]!.trigger("click");
    await flushPromises();

    await root.get("[data-pivot-calc-item-name] input").setValue("Growth");
    await root.get('[data-option-list-value="Q2"]').trigger("click");
    await root.get('[data-pivot-calc-insert="item"]').trigger("click");
    await root.get("[data-pivot-calc-item-formula] input").setValue("=(Q2 - Q1) / Q1");
    wrapper.findComponent({ name: "TInputNumber" }).vm.$emit("update:modelValue", 2);
    await flushPromises();

    await root.get("[data-pivot-calc-confirm]").trigger("click");
    const emitted = wrapper.emitted("confirm")?.[0]?.[0] as SheetPivotTable;
    expect(emitted.calculatedItems).toEqual([
      { field: 0, name: "AllRegions", formula: "=East + West", solveOrder: 1 },
      { field: 1, name: "Growth", formula: "=(Q2 - Q1) / Q1", solveOrder: 2 },
    ]);
    const result = buildPivotResult(workbook, emitted);
    expect(result.matrix[1]).toEqual(["Region", "Growth", "Q1", "Q2", "Grand Total"]);
    expect(result.matrix.find((row) => row[0] === "AllRegions")).toEqual([
      "AllRegions",
      -0.6,
      50,
      20,
      70,
    ]);

    wrapper.findComponent(Dialog).vm.$emit("close");
    expect(wrapper.emitted("close")).toEqual([[]]);
  });

  test("toolbar launcher and usePivotActions execute reversible calculated edits with undo and redo", async () => {
    const f = fixture();
    f.actions.open();
    f.actions.confirm(f.actions.editing.value!);
    f.actions.update({
      ...f.sheet.pivotTables![0]!,
      rowFields: [0],
      values: [{ field: 2, aggregate: "sum", caption: "Amount" }],
    });
    const table = f.sheet.pivotTables![0]!;
    const spy = vi.fn(() => f.actions.openCalculatedFields(table.id, 0));
    const noop = () => {};
    const actions: PivotAnalysisToolbarActions = {
      rename: noop,
      settings: noop,
      refresh: noop,
      source: noop,
      clear: noop,
      move: noop,
      remove: noop,
      chart: noop,
      insertSlicer: noop,
      fields: noop,
      convert: noop,
      group: noop,
      ungroup: noop,
      calculatedFields: spy,
    };
    const toolbar = mount(PivotAnalysisToolbar, {
      attachTo: document.body,
      props: {
        actions,
        table,
        disabled: false,
        fieldsVisible: false,
        activeField: "Region",
      },
      global: { plugins: [createAppI18n("en-US")] },
    });
    mounted.push(toolbar);
    await toolbar.get('[data-pivot-action="calculated-fields"]').trigger("click");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(f.actions.calculatedDialog.value).toEqual({ tableId: table.id, activeField: 0 });

    const before = f.session.history.undoStack.length;
    expect(
      f.actions.confirmCalculatedFields({
        ...table,
        calculatedFields: [{ name: "Double", formula: "=Amount * 2" }],
        values: [
          ...table.values,
          { field: -1, calculatedField: "Double", aggregate: "sum", caption: "Double" },
        ],
      }),
    ).toBe(true);
    expect(f.actions.calculatedDialog.value).toBeUndefined();
    expect(f.sheet.pivotTables![0]!.calculatedFields).toEqual([
      { name: "Double", formula: "=Amount * 2" },
    ]);
    expect(f.session.history.undoStack).toHaveLength(before + 1);
    undoWorkbookCommand(f.session);
    expect(f.sheet.pivotTables![0]!.calculatedFields).toBeUndefined();
    redoWorkbookCommand(f.session);
    expect(f.sheet.pivotTables![0]!.calculatedFields).toHaveLength(1);
  });
});
