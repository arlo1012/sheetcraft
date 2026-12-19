import { mount } from "@vue/test-utils";
import { defineComponent, ref, shallowRef } from "vue";
import { expect, onTestFinished, test } from "vitest";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
} from "@sheetcraft/core/workbook";
import { useWorkspaceDataRangePickers } from "../../app/composables/useWorkspaceDataRangePickers";
import { useDataToolsController } from "../../modules/data-tools/useDataToolsController";
import { createAppI18n } from "../../shared/i18n";

const range = { start: { row: 0, column: 0 }, end: { row: 1, column: 1 } };
function fixture() {
  const workbook = shallowRef(
    createWorkbook({ id: "workbook", sheetId: "first", sheetName: "First" }),
  );
  insertSheet(workbook.value, createSheet("Other", "other"));
  const generation = ref(0);
  const getWorkbook = () => workbook.value;
  const selectSheet = (id: string) => {
    workbook.value.activeSheetId = id;
  };
  selectSheet("first");
  function setup() {
    const dataTools = useDataToolsController({
      notify: () => {},
      getWorkbook,
      getSelection: () => ({ address: range.start, range }),
      getSheetEvaluator: () =>
        createWorkbookEvaluator(workbook.value, workbook.value.activeSheetId),
      getGeneration: () => generation.value,
      isBusy: () => false,
      execute: () => false,
      flush: () => true,
      focusSheet: () => {},
    });
    const bindings = useWorkspaceDataRangePickers({
      getWorkbook,
      getWorkbookGeneration: () => generation.value,
      getActiveSheet: () => getActiveSheet(workbook.value),
      selectSheet,
      dataTools,
      duplicateErrorOptionsVisible: ref(false),
      editSessionId: "edit",
    });
    return { dataTools, ...bindings };
  }
  let state!: ReturnType<typeof setup>;
  const wrapper = mount(
    defineComponent({
      setup() {
        state = setup();
        return () => null;
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  onTestFinished(() => wrapper.unmount());
  return { ...state, generation, workbook, selectSheet };
}

test("only the current data picker can confirm or cancel a request", async () => {
  const { dataTools, pickers, activeDataRangePicker: active, dataToolsModalOpen } = fixture();
  dataTools.advancedFilterVisible.value = true;
  expect(dataToolsModalOpen.value).toBe(true);
  const first = pickers.pickAdvancedFilterRange("listRange");
  const old = active.value!;
  expect(dataToolsModalOpen.value).toBe(false);
  const second = pickers.pickAdvancedFilterRange("criteriaRange");
  await first;
  old.confirm();
  old.cancel();
  expect(pickers.advancedRangeField).toBe("criteriaRange");
  expect(active.value!.editor.pickReference(range, "end")).toBe(true);
  expect(active.value!.reference).toBe("=First!$A$1:$B$2");
  active.value!.confirm();
  await second;
  expect(dataTools.advancedFilterDraft.value).toMatchObject({
    listRange: "",
    criteriaRange: "=First!$A$1:$B$2",
  });
  expect(active.value).toBeUndefined();
  expect(dataToolsModalOpen.value).toBe(true);
});

test.each(["generation", "workbook", "dialog"])(
  "drops a pending draft update after a %s change",
  async (reason) => {
    const { dataTools, pickers, activeDataRangePicker: active, generation, workbook } = fixture();
    dataTools.advancedFilterVisible.value = true;
    const selection = pickers.pickAdvancedFilterRange("destination");
    active.value!.editor.pickReference(range, "end");
    active.value!.confirm();
    if (reason === "generation") generation.value++;
    else if (reason === "workbook")
      workbook.value = createWorkbook({ id: "other", sheetId: "first" });
    else {
      dataTools.advancedFilterVisible.value = false;
      dataTools.advancedFilterVisible.value = true;
    }
    await selection;
    expect(dataTools.advancedFilterDraft.value.destination).toBe("");
    expect(pickers.advancedRangeField).toBeUndefined();
  },
);

test("switching data tools resets the single-cell constraint and restores only the current owner", async () => {
  const { dataTools, pickers, workbook, selectSheet, activeDataRangePicker: active } = fixture();
  dataTools.validationVisible.value = true;
  const old = pickers.selectValidationReference("");
  const dragEditor = active.value!.editor;
  selectSheet("other");
  active.value!.editor.pickReference(range, "end");
  expect(active.value!.reference).toBe("=Other!$A$1");
  dataTools.dropdownListVisible.value = true;
  const next = pickers.selectDropdownReference("");
  await expect(old).resolves.toBeUndefined();
  expect(workbook.value.activeSheetId).toBe("other");
  expect(dragEditor.canPickReference()).toBe(false);
  expect(dragEditor.pickReference(range, "end")).toBe(false);
  expect(active.value!.reference).toBe("");
  selectSheet("first");
  active.value!.editor.pickReference(range, "end");
  active.value!.confirm();
  await expect(next).resolves.toBe("=First!$A$1:$B$2");
  expect(workbook.value.activeSheetId).toBe("other");
});
