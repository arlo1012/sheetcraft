import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createWorkbook,
  getActiveSheet,
  insertSheet,
  setCellValue,
} from "@sheetcraft/core/workbook";
import { serializeWorkbook, type WorkbookSnapshot } from "@sheetcraft/core/serialization";
import SpreadsheetWorkspace from "../../../app/SpreadsheetWorkspace.vue";
import SpreadsheetRibbon from "../../../app/SpreadsheetRibbon.vue";
import DataToolbar from "../../../modules/data-tools/components/DataToolbar.vue";
import DataValidationDialog from "../../../modules/data-tools/components/DataValidationDialog.vue";
import SheetGrid from "../../../modules/sheet-grid/components/SheetGrid.vue";
import WorkbookStatusBar from "../../../modules/workbook/components/WorkbookStatusBar.vue";
import RangeReferencePicker from "../../../shared/range-reference/RangeReferencePicker.vue";
import { createAppI18n } from "../../../shared/i18n";
import { triggerCanvasCell } from "../canvas-interaction";
import type { WorkbookStore } from "../../../modules/workbook-persistence/workbookStore";

const mounted: Array<{ unmount(): void }> = [];

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.innerHTML = "";
});

function createSnapshot(): WorkbookSnapshot {
  const workbook = createWorkbook({
    idFactory: createSequentialIdFactory(),
    sheetName: "Summary",
  });
  const summary = getActiveSheet(workbook);
  setCellValue(summary, { row: 0, column: 1 }, 2);
  const details = createSheet("Details", "details");
  setCellValue(details, { row: 0, column: 1 }, 8);
  insertSheet(workbook, details);
  return serializeWorkbook(workbook);
}

function createStore(snapshot = createSnapshot()): WorkbookStore {
  let record = { revision: 1, savedAt: 1, snapshot };
  return {
    load: vi.fn(async () => record),
    save: vi.fn(async (next: WorkbookSnapshot, revision: number | undefined) => {
      record = { revision: (revision ?? 0) + 1, savedAt: 2, snapshot: next };
      return { revision: record.revision, savedAt: record.savedAt };
    }),
    replace: vi.fn(async (next: WorkbookSnapshot) => {
      record = { revision: record.revision + 1, savedAt: 2, snapshot: next };
      return { revision: record.revision, savedAt: record.savedAt };
    }),
  };
}

async function mountWorkspace() {
  const wrapper = mount(SpreadsheetWorkspace, {
    attachTo: document.body,
    props: { workbookStore: createStore() },
    global: { plugins: [createAppI18n("en-US")] },
  });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

async function openWholeValidation(
  wrapper: Awaited<ReturnType<typeof mountWorkspace>>,
  validationType = "whole",
) {
  await wrapper
    .getComponent(SpreadsheetRibbon)
    .get('[data-ribbon-category="data"]')
    .trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(DataToolbar).exists()).toBe(true), {
    timeout: 10000,
  });
  await wrapper.getComponent(DataToolbar).get('[data-data-action="validation"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(DataValidationDialog).exists()).toBe(true), {
    timeout: 10000,
  });
  const dialog = wrapper.getComponent(DataValidationDialog);
  const type = dialog.findAllComponents({ name: "TSelect" })[0]!;
  type.vm.$emit("update:modelValue", validationType);
  await flushPromises();
  return dialog;
}

function boundInput(index: 0 | 1): HTMLInputElement {
  const input = [
    ...document.body.querySelectorAll<HTMLInputElement>(".validation-dialog .t-input__inner"),
  ].at(-(2 - index));
  if (!input) throw new Error(`Missing validation bound input ${index}.`);
  return input;
}

test("uses a picked cell as a validation bound without changing the validation target", async () => {
  const wrapper = await mountWorkspace();
  const dialog = await openWholeValidation(wrapper);
  await new DOMWrapper(boundInput(1)).setValue("10");
  await flushPromises();

  await dialog.get('[aria-label="Select minimum cell"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(RangeReferencePicker).exists()).toBe(true), {
    timeout: 10000,
  });
  expect(dialog.props("suspended")).toBe(true);
  await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mousedown", { button: 0, buttons: 1 });
  await triggerCanvasCell(wrapper, { row: 1, column: 2 }, "mousemove", { buttons: 1 });
  await triggerCanvasCell(wrapper, { row: 1, column: 2 }, "mouseup", { button: 0 });
  const picker = wrapper.getComponent(RangeReferencePicker);
  expect(picker.props("reference")).toBe("=Summary!$B$1");
  picker.vm.$emit("confirm");
  await flushPromises();

  expect(dialog.props("suspended")).toBe(false);
  expect(boundInput(0).value).toBe("=Summary!$B$1");
  expect(boundInput(1).value).toBe("10");
  expect(wrapper.getComponent(SheetGrid).props("sheet").dataValidations ?? []).toEqual([]);

  const confirm = dialog.get<HTMLButtonElement>(
    ".sheetcraft-dialog-footer button.t-button--theme-primary",
  );
  expect(confirm.element.disabled).toBe(false);
  await confirm.trigger("click");
  await flushPromises();

  const sheet = wrapper.getComponent(SheetGrid).props("sheet");
  expect(sheet.dataValidations).toEqual([
    expect.objectContaining({
      range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      type: "whole",
      formula1: "=Summary!$B$1",
      formula2: "10",
    }),
  ]);
}, 15000);

test("cancels a validation bound pick and returns from another sheet before confirming", async () => {
  const wrapper = await mountWorkspace();
  const dialog = await openWholeValidation(wrapper);
  await dialog.get('[aria-label="Select minimum cell"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(RangeReferencePicker).exists()).toBe(true), {
    timeout: 10000,
  });
  await wrapper
    .getComponent(WorkbookStatusBar)
    .get('[role="tab"][title="Details (double-click to rename)"]')
    .trigger("click");
  await flushPromises();
  await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mousedown", { button: 0, buttons: 1 });
  await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mouseup", { button: 0 });
  const picker = wrapper.getComponent(RangeReferencePicker);
  expect(picker.props("reference")).toBe("=Details!$B$1");
  picker.vm.$emit("confirm");
  await flushPromises();
  expect(wrapper.getComponent(SheetGrid).props("sheet").name).toBe("Summary");
  expect(boundInput(0).value).toBe("=Details!$B$1");

  await dialog.get('[aria-label="Select minimum cell"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(RangeReferencePicker).exists()).toBe(true), {
    timeout: 10000,
  });
  await triggerCanvasCell(wrapper, { row: 0, column: 0 }, "mousedown", { button: 0, buttons: 1 });
  await triggerCanvasCell(wrapper, { row: 0, column: 0 }, "mouseup", { button: 0 });
  wrapper.getComponent(RangeReferencePicker).vm.$emit("cancel");
  await flushPromises();
  expect(boundInput(0).value).toBe("=Details!$B$1");
}, 15000);

test.each([
  ["list", "Select source range", "Red, Green", "=Summary!$B$1:$B$3"],
  ["custom", "Select formula reference", "=SUM()>0", "=SUM(Summary!$B$1:$B$3)>0"],
] as const)(
  "picks a full range for %s validation and preserves formula text",
  async (type, label, initial, expected) => {
    const wrapper = await mountWorkspace();
    const dialog = await openWholeValidation(wrapper, type);
    const input = [
      ...document.body.querySelectorAll<HTMLInputElement>(".validation-dialog .t-input__inner"),
    ].at(-1)!;
    await new DOMWrapper(input).setValue(initial);
    if (type === "custom") {
      input.focus();
      input.setSelectionRange(5, 5);
      await new DOMWrapper(input).trigger("select");
    }
    await dialog.get(`[aria-label="${label}"]`).trigger("click");
    await vi.waitFor(
      () => expect(wrapper.findComponent(RangeReferencePicker).exists()).toBe(true),
      {
        timeout: 10000,
      },
    );
    await triggerCanvasCell(wrapper, { row: 0, column: 1 }, "mousedown", { button: 0, buttons: 1 });
    await triggerCanvasCell(wrapper, { row: 2, column: 1 }, "mousemove", { buttons: 1 });
    await triggerCanvasCell(wrapper, { row: 2, column: 1 }, "mouseup", { button: 0 });
    const picker = wrapper.getComponent(RangeReferencePicker);
    expect(picker.props("reference")).toBe("=Summary!$B$1:$B$3");
    picker.vm.$emit("confirm");
    await flushPromises();
    expect(input.value).toBe(expected);
    await dialog.get(".sheetcraft-dialog-footer button.t-button--theme-primary").trigger("click");
    await flushPromises();
    expect(wrapper.getComponent(SheetGrid).props("sheet").dataValidations).toEqual([
      expect.objectContaining({
        type,
        formula1: expected,
        range: { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
      }),
    ]);
  },
);
