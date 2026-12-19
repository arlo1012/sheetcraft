import { defineComponent, h, nextTick, ref, shallowRef } from "vue";
import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  insertSheet,
  setCellContent,
  setCellValue,
  type CellAddress,
  type Workbook,
} from "@sheetcraft/core/workbook";
import { createAppI18n, loadLocaleMessages } from "../../shared/i18n";
import { useCellEditSession } from "../../shared/cell-editing/useCellEditSession";
import { useFormulaAuditing } from "../../modules/formula-tools/useFormulaAuditing";
import { useFormulaToolsController } from "../../modules/formula-tools/useFormulaToolsController";
import { useWatchReferenceEditor } from "../../modules/formula-tools/useWatchReferenceEditor";
import EvaluateFormulaDialog from "../../modules/formula-tools/components/EvaluateFormulaDialog.vue";
import WatchWindowPane from "../../modules/formula-tools/components/WatchWindowPane.vue";
import FormulaToolbar from "../../modules/formula-tools/components/FormulaToolbar.vue";
import CompactWatchWindow from "../../app/compact/CompactWatchWindow.vue";

const mounted: Array<{ unmount(): void }> = [];

beforeAll(async () => {
  await Promise.all([loadLocaleMessages("en-US"), loadLocaleMessages("zh-CN")]);
});

afterEach(() => {
  for (const item of mounted.splice(0)) item.unmount();
  document.body.innerHTML = "";
});

function setFormula(sheet: ReturnType<typeof createSheet>, address: CellAddress, source: string) {
  setCellContent(sheet, address, { kind: "formula", formula: { source } });
}

function buildAuditingWorkbook() {
  const workbook = createWorkbook({ idFactory: createSequentialIdFactory(), sheetName: "Sheet1" });
  const sheet1 = getActiveSheet(workbook);
  setCellValue(sheet1, { row: 0, column: 0 }, 4); // A1 = 4
  setFormula(sheet1, { row: 0, column: 1 }, "=A1*2"); // B1 = 8
  setFormula(sheet1, { row: 0, column: 2 }, "=B1+5"); // C1 = 13
  setFormula(sheet1, { row: 1, column: 0 }, "=1/0"); // A2 = #DIV/0!
  setFormula(sheet1, { row: 1, column: 1 }, "=A2+1"); // B2 = #DIV/0!

  const sheet2 = createSheet("Sheet2", "sheet-2");
  setCellValue(sheet2, { row: 0, column: 0 }, 10); // Sheet2!A1 = 10
  setFormula(sheet2, { row: 0, column: 1 }, "=Sheet1!A1+3"); // Sheet2!B1 = 7
  insertSheet(workbook, sheet2);

  setFormula(sheet1, { row: 2, column: 0 }, "=Sheet2!A1+1"); // A3 = 11
  return { workbook, sheet1, sheet2 };
}

function mountAuditingComposable(
  workbook: Workbook,
  selectionRef: {
    value: { address: CellAddress; range: { start: CellAddress; end: CellAddress } };
  },
  onNavigate = vi.fn(),
) {
  const revision = ref(0);
  let auditing!: ReturnType<typeof useFormulaAuditing>;
  const wrapper = mount(
    defineComponent({
      setup() {
        auditing = useFormulaAuditing({
          getWorkbook: () => workbook,
          getRevision: () => revision.value,
          getSelection: () => selectionRef.value,
          getSheetEvaluator: (sheetId) =>
            createWorkbookEvaluator(workbook, sheetId ?? workbook.activeSheetId),
          onNavigate,
        });
        return () => h("div");
      },
    }),
    { global: { plugins: [createAppI18n("en-US")] } },
  );
  mounted.push(wrapper);
  return { auditing, revision, onNavigate };
}

describe("useFormulaAuditing", () => {
  test("traces precedents step-in levels, dependents, error paths, cross-sheet edges, and removeArrows", () => {
    const { workbook, sheet2 } = buildAuditingWorkbook();
    const selection = ref({
      address: { row: 0, column: 2 },
      range: { start: { row: 0, column: 2 }, end: { row: 0, column: 2 } },
    });
    const { auditing } = mountAuditingComposable(workbook, selection);

    // Step 1 on C1 (=B1+5): B1 -> C1
    expect(auditing.tracePrecedents()).toBe(true);
    expect(auditing.hasArrows.value).toBe(true);
    expect(auditing.activeArrows.value).toHaveLength(1);
    expect(auditing.activeArrows.value[0]).toMatchObject({
      direction: "precedents",
      fromCell: { row: 0, column: 1 },
      toCell: { row: 0, column: 2 },
      crossSheet: false,
      isError: false,
    });

    // Step 2 on C1: adds A1 -> B1
    expect(auditing.tracePrecedents()).toBe(true);
    expect(auditing.activeArrows.value).toHaveLength(2);
    expect(
      auditing.activeArrows.value.some(
        (arrow) => arrow.fromCell.column === 0 && arrow.toCell.column === 1,
      ),
    ).toBe(true);

    // No further precedent depth
    expect(auditing.tracePrecedents()).toBe(false);

    // Error edge detection on B2 (=A2+1 where A2 = #DIV/0!)
    selection.value.address = { row: 1, column: 1 };
    expect(auditing.tracePrecedents()).toBe(true);
    expect(
      auditing.activeArrows.value.find(
        (arrow) => arrow.toCell.row === 1 && arrow.toCell.column === 1,
      ),
    ).toMatchObject({ isError: true, crossSheet: false });

    // Cross-sheet precedent on A3 (=Sheet2!A1+1)
    selection.value.address = { row: 2, column: 0 };
    expect(auditing.tracePrecedents()).toBe(true);
    expect(
      auditing.activeArrows.value.find(
        (arrow) => arrow.direction === "precedents" && arrow.crossSheet,
      ),
    ).toMatchObject({
      crossSheet: true,
      externalSheetId: sheet2.id,
      externalSheetName: "Sheet2",
      toCell: { row: 2, column: 0 },
    });

    // Trace dependents on A1 (finds B1 + cross-sheet Sheet2!B1)
    auditing.removeArrows();
    expect(auditing.hasArrows.value).toBe(false);
    selection.value.address = { row: 0, column: 0 };
    expect(auditing.traceDependents()).toBe(true);
    expect(auditing.activeArrows.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          direction: "dependents",
          fromCell: { row: 0, column: 0 },
          toCell: { row: 0, column: 1 },
          crossSheet: false,
        }),
        expect.objectContaining({
          direction: "dependents",
          fromCell: { row: 0, column: 0 },
          crossSheet: true,
          externalSheetId: sheet2.id,
        }),
      ]),
    );
  });

  test("manages showFormulas per sheet and watch window entries across sheets", () => {
    const { workbook, sheet1, sheet2 } = buildAuditingWorkbook();
    workbook.definedNames.set("rate", {
      id: "rate",
      name: "InputRate",
      reference: {
        sheetId: sheet1.id,
        start: { row: 0, column: 0 },
        end: { row: 0, column: 0 },
      },
    });
    const selection = ref({
      address: { row: 0, column: 1 },
      range: { start: { row: 0, column: 1 }, end: { row: 0, column: 1 } },
    });
    const { auditing, revision, onNavigate } = mountAuditingComposable(workbook, selection);

    expect(auditing.showFormulas.value).toBe(false);
    expect(auditing.toggleShowFormulas()).toBe(true);
    expect(auditing.showFormulas.value).toBe(true);
    expect(auditing.getShowFormulasForSheet(sheet2.id)).toBe(false);

    expect(auditing.addWatch()).toEqual({ ok: true, added: 1 });
    expect(auditing.addWatch("Sheet2!A1")).toEqual({ ok: true, added: 1 });
    expect(auditing.addWatch("InputRate")).toEqual({ ok: true, added: 1 });
    expect(auditing.addWatch("BAD_REF!!")).toEqual({ ok: false, added: 0 });

    expect(auditing.watchRows.value).toHaveLength(3);
    expect(auditing.watchRows.value[0]).toMatchObject({
      sheetName: "Sheet1",
      cellLabel: "B1",
      value: "8",
      formula: "=A1*2",
      hasError: false,
    });
    expect(auditing.watchRows.value[2]).toMatchObject({
      sheetName: "Sheet1",
      name: "InputRate",
      cellLabel: "A1",
      value: "4",
    });

    // Live reactive refresh on workbook change
    setCellValue(sheet1, { row: 0, column: 0 }, 7);
    revision.value += 1;
    expect(auditing.watchRows.value[0]?.value).toBe("14");

    auditing.navigateToWatch(auditing.watchRows.value[1]!);
    expect(onNavigate).toHaveBeenCalledWith({
      sheetId: sheet2.id,
      address: { row: 0, column: 0 },
    });

    auditing.deleteWatch(auditing.watchRows.value[0]!.id);
    expect(auditing.watchRows.value).toHaveLength(2);
  });
});

describe("useFormulaToolsController auditing contract", () => {
  test("exposes auditing state, showFormulas, Evaluate dialog, and Watch Window actions", () => {
    const { workbook } = buildAuditingWorkbook();
    const editSession = useCellEditSession({ onCommit: () => true });
    let controller!: ReturnType<typeof useFormulaToolsController>;
    const wrapper = mount(
      defineComponent({
        setup() {
          controller = useFormulaToolsController({
            notify: () => {},
            getWorkbook: () => workbook,
            getGeneration: () => 0,
            getSelection: () => ({
              address: { row: 0, column: 2 },
              range: { start: { row: 0, column: 2 }, end: { row: 0, column: 2 } },
            }),
            getSheetEvaluator: () => createWorkbookEvaluator(workbook, workbook.activeSheetId),
            editSession,
            isBusy: () => false,
            execute: () => true,
            focusFormulaBar: vi.fn(),
            recalculate: vi.fn(),
          });
          return () => h("div");
        },
      }),
      { global: { plugins: [createAppI18n("en-US")] } },
    );
    mounted.push(wrapper);

    controller.tracePrecedents();
    expect(controller.hasAuditArrows.value).toBe(true);
    controller.removeArrows();
    expect(controller.hasAuditArrows.value).toBe(false);

    expect(controller.toggleShowFormulas()).toBe(true);
    expect(controller.showFormulas.value).toBe(true);

    controller.openEvaluateFormula();
    expect(controller.evaluateDialogVisible.value).toBe(true);
    controller.closeEvaluateFormula();
    expect(controller.evaluateDialogVisible.value).toBe(false);

    expect(controller.toggleWatchWindow()).toBe(true);
    expect(controller.watchWindowVisible.value).toBe(true);
  });
});

describe("EvaluateFormulaDialog", () => {
  test("underlines active subexpression and supports Evaluate, Step In, Step Out, and Restart", async () => {
    const { workbook } = buildAuditingWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const evaluator = createWorkbookEvaluator(workbook, sheet1.id);

    const wrapper = mount(EvaluateFormulaDialog, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        visible: true,
        workbook,
        sheetId: sheet1.id,
        address: { row: 0, column: 2 }, // C1 = =B1+5
        evaluator,
      },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(document.querySelector("[data-evaluate-reference]")?.textContent).toBe("Sheet1!C1");
    expect(document.querySelector("[data-evaluate-underline]")?.textContent).toBe("B1");

    // Step In to B1 (=A1*2)
    document.querySelector<HTMLButtonElement>("[data-evaluate-action='step-in']")!.click();
    await flushPromises();
    expect(document.querySelector("[data-evaluate-step-location]")?.textContent).toContain(
      "Sheet1!B1",
    );
    expect(document.querySelector("[data-evaluate-underline]")?.textContent).toBe("A1");

    // Evaluate A1 -> 4 inside B1
    document.querySelector<HTMLButtonElement>("[data-evaluate-action='evaluate']")!.click();
    await flushPromises();
    expect(document.querySelector("[data-evaluate-expression]")?.textContent).toContain("4*2");

    // Step Out back to C1 (=8+5)
    document.querySelector<HTMLButtonElement>("[data-evaluate-action='step-out']")!.click();
    await flushPromises();
    expect(document.querySelector("[data-evaluate-expression]")?.textContent).toContain("8+5");

    // Evaluate final expression -> 13
    document.querySelector<HTMLButtonElement>("[data-evaluate-action='evaluate']")!.click();
    await flushPromises();
    expect(document.querySelector("[data-evaluate-result]")?.textContent).toBe("13");
    expect(document.querySelector("[data-evaluate-complete]")).not.toBeNull();

    // Restart resets expression back to =B1+5
    document.querySelector<HTMLButtonElement>("[data-evaluate-action='restart']")!.click();
    await flushPromises();
    expect(document.querySelector("[data-evaluate-underline]")?.textContent).toBe("B1");
    expect(document.querySelector("[data-evaluate-complete]")).toBeNull();
  });
});

describe("WatchWindowPane", () => {
  test("renders live columns, submits a reference, and emits navigate, delete, and close", async () => {
    const rows = [
      {
        id: "sheet-1:0:1",
        sheetId: "sheet-1",
        sheetName: "Sheet1",
        address: { row: 0, column: 1 },
        cellLabel: "B1",
        name: "Total",
        value: "8",
        formula: "=A1*2",
        hasError: false,
      },
      {
        id: "sheet-1:1:0",
        sheetId: "sheet-1",
        sheetName: "Sheet1",
        address: { row: 1, column: 0 },
        cellLabel: "A2",
        name: "",
        value: "#DIV/0!",
        formula: "=1/0",
        hasError: true,
      },
    ];
    const onAddWatch = vi.fn(() => ({ ok: true, added: 1 }));
    const wrapper = mount(WatchWindowPane, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        visible: true,
        rows,
        selectionLabel: "Sheet1!C1",
        referenceEditor: useWatchReferenceEditor(onAddWatch),
      },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.text()).toContain("Sheet1");
    expect(wrapper.text()).toContain("Total");
    expect(wrapper.text()).toContain("=A1*2");
    expect(wrapper.get(".watch-window-pane__value.is-error").text()).toBe("#DIV/0!");

    const input = wrapper.get("[data-watch-reference-input] input");
    await input.setValue("Sheet2!C3");
    await wrapper.get("[data-watch-action='add']").trigger("click");
    expect(onAddWatch).toHaveBeenCalledWith("Sheet2!C3");

    const tableRows = wrapper.findAll("tbody tr");
    expect(tableRows.length).toBeGreaterThanOrEqual(2);
    await tableRows[0]!.trigger("dblclick");
    expect(wrapper.emitted("navigate")?.[0]?.[0]).toEqual(rows[0]);

    await wrapper.get("[data-watch-row-delete]").trigger("click");
    expect(wrapper.emitted("delete")?.[0]).toEqual(["sheet-1:0:1"]);

    await wrapper.get("[data-watch-close]").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});

function mountWatchWindowLayouts() {
  const workbook = shallowRef(buildAuditingWorkbook().workbook);
  const generation = ref(0);
  const compact = ref(false);
  const address = { row: 0, column: 2 };
  const editSession = useCellEditSession({ onCommit: () => true });
  const wrapper = mount(
    defineComponent({
      setup() {
        const controller = useFormulaToolsController({
          notify: () => {},
          getWorkbook: () => workbook.value,
          getGeneration: () => generation.value,
          getSelection: () => ({ address, range: { start: address, end: address } }),
          getSheetEvaluator: () =>
            createWorkbookEvaluator(workbook.value, workbook.value.activeSheetId),
          editSession,
          isBusy: () => false,
          execute: () => true,
          focusFormulaBar: vi.fn(),
          recalculate: vi.fn(),
        });
        controller.toggleWatchWindow(true);
        return () => {
          const watchProps = {
            key: generation.value,
            rows: controller.watchRows.value,
            referenceEditor: controller.watchReferenceEditor,
            selectionLabel: "Sheet1!C1",
            onDelete: controller.deleteWatch,
            onClose: () => controller.toggleWatchWindow(false),
          };
          return h("div", [
            h("button", { onClick: () => controller.toggleWatchWindow(true), id: "watch-reopen" }),
            controller.watchWindowVisible.value &&
              (compact.value ? h(CompactWatchWindow, watchProps) : h(WatchWindowPane, watchProps)),
          ]);
        };
      },
    }),
    { attachTo: document.body, global: { plugins: [createAppI18n("en-US")] } },
  );
  mounted.push(wrapper);
  const body = new DOMWrapper(document.body);
  return {
    wrapper,
    body,
    standardInput: () => wrapper.get<HTMLInputElement>("[data-watch-reference-input] input"),
    dialogInput: () => body.get<HTMLInputElement>("[data-compact-watch-reference] input"),
    async toggleLayout(value: boolean) {
      compact.value = value;
      await nextTick();
    },
    async replaceWorkbook() {
      // Workbook IDs can be reused while replacing a snapshot in the same workspace.
      workbook.value = buildAuditingWorkbook().workbook;
      generation.value++;
      await nextTick();
    },
  };
}

describe("Watch Window layout handoff", () => {
  test("carries an unsubmitted default reference into compact and adds the original cell", async () => {
    const { wrapper, body, standardInput, dialogInput, toggleLayout } = mountWatchWindowLayouts();
    await standardInput().setValue("  B7  ");
    await toggleLayout(true);

    const add = wrapper.get("[data-compact-watch-add]");
    await add.trigger("click");
    expect(dialogInput().element.value).toBe("  B7  ");
    expect(wrapper.find("[data-compact-watch] li").exists()).toBe(false);
    await body.get("[data-compact-watch-confirm]").trigger("click");

    expect(wrapper.get("[data-compact-watch] li").text()).toContain("B7");
    expect(document.activeElement).toBe(add.element);
    await toggleLayout(false);
    expect(standardInput().element.value).toBe("");
  });

  test("carries validation both ways, clears it on edit, and cancels to the current selection", async () => {
    const { wrapper, body, standardInput, dialogInput, toggleLayout } = mountWatchWindowLayouts();
    const invalidReference = "Enter a valid cell or range reference.";
    await standardInput().setValue("BAD_REF!!");
    await wrapper.get("[data-watch-action='add']").trigger("click");
    expect(wrapper.get("[role='status']").text()).toBe(invalidReference);

    await toggleLayout(true);
    const add = wrapper.get("[data-compact-watch-add]");
    await add.trigger("click");
    expect(dialogInput().element.value).toBe("BAD_REF!!");
    expect(body.get("[role='alert']").text()).toBe(invalidReference);
    await dialogInput().setValue("ALSO_BAD!!");
    expect(body.find("[role='alert']").exists()).toBe(false);
    await body.get("[data-compact-watch-confirm]").trigger("click");

    await toggleLayout(false);
    expect(standardInput().element.value).toBe("ALSO_BAD!!");
    expect(wrapper.get("[role='status']").text()).toBe(invalidReference);
    await toggleLayout(true);
    const compactAdd = wrapper.get("[data-compact-watch-add]");
    await compactAdd.trigger("click");
    await body
      .findAll(".t-dialog button")
      .find((button) => button.text() === "Cancel")!
      .trigger("click");
    expect(document.activeElement).toBe(compactAdd.element);

    await compactAdd.trigger("click");
    expect(dialogInput().element.value).toBe("");
    expect(body.find("[role='alert']").exists()).toBe(false);
    await body.get("[data-compact-watch-confirm]").trigger("click");
    expect(wrapper.get("[data-compact-watch] li").text()).toContain("C1");
  });

  test("discards the draft on manual close and same-ID workbook replacement", async () => {
    const { wrapper, body, standardInput, dialogInput, toggleLayout, replaceWorkbook } =
      mountWatchWindowLayouts();
    await standardInput().setValue("B7");
    await wrapper.get("[data-watch-close]").trigger("click");
    await wrapper.get("#watch-reopen").trigger("click");
    expect(standardInput().element.value).toBe("");

    await toggleLayout(true);
    await wrapper.get("[data-compact-watch-add]").trigger("click");
    await dialogInput().setValue("BAD_REF!!");
    await body.get("[data-compact-watch-confirm]").trigger("click");
    await replaceWorkbook();
    expect(body.find(".t-dialog input").exists()).toBe(false);
    await wrapper.get("[data-compact-watch-add]").trigger("click");
    expect(dialogInput().element.value).toBe("");
    expect(body.find("[role='alert']").exists()).toBe(false);
  });
});

describe("FormulaToolbar auditing controls", () => {
  test("wires auditing ribbon buttons in en-US and zh-CN", async () => {
    const actions = {
      insertFunction: vi.fn(),
      aggregate: vi.fn(),
      openNames: vi.fn(),
      createNamesFromSelection: vi.fn(),
      updateCalculationSettings: vi.fn(),
      recalculate: vi.fn(),
      focusFormulaBar: vi.fn(),
      tracePrecedents: vi.fn(),
      traceDependents: vi.fn(),
      removeArrows: vi.fn(),
      toggleShowFormulas: vi.fn(),
      openEvaluateFormula: vi.fn(),
      toggleWatchWindow: vi.fn(),
    };
    const wrapper = mount(FormulaToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions,
        showFormulas: true,
        hasAuditArrows: true,
        watchWindowOpen: true,
      },
    });
    mounted.push(wrapper);

    await wrapper.get("[data-formula-audit='trace-precedents']").trigger("click");
    await wrapper.get("[data-formula-audit='trace-dependents']").trigger("click");
    await wrapper.get("[data-formula-audit='remove-arrows']").trigger("click");
    await wrapper.get("[data-formula-audit='show-formulas']").trigger("click");
    await wrapper.get("[data-formula-audit='evaluate-formula']").trigger("click");
    await wrapper.get("[data-formula-audit='watch-window']").trigger("click");

    expect(actions.tracePrecedents).toHaveBeenCalledOnce();
    expect(actions.traceDependents).toHaveBeenCalledOnce();
    expect(actions.removeArrows).toHaveBeenCalledOnce();
    expect(actions.toggleShowFormulas).toHaveBeenCalledOnce();
    expect(actions.openEvaluateFormula).toHaveBeenCalledOnce();
    expect(actions.toggleWatchWindow).toHaveBeenCalledOnce();
    expect(wrapper.get("[data-formula-audit='show-formulas']").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(wrapper.get("[data-formula-audit='watch-window']").attributes("aria-pressed")).toBe(
      "true",
    );

    const zhWrapper = mount(FormulaToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("zh-CN")] },
      props: { actions },
    });
    mounted.push(zhWrapper);
    expect(zhWrapper.text()).toContain("追踪引用单元格");
    expect(zhWrapper.text()).toContain("显示公式");
    expect(zhWrapper.text()).toContain("公式求值");
    expect(zhWrapper.text()).toContain("监视窗口");
  });
});
