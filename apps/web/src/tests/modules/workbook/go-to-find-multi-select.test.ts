import { defineComponent, h, ref } from "vue";
import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createSequentialIdFactory } from "@sheetcraft/core/runtime";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  getActiveSheet,
  setCellValue,
  type CellAddress,
  type Workbook,
} from "@sheetcraft/core/workbook";
import WorkbookFindDialog from "../../../modules/workbook/components/WorkbookFindDialog.vue";
import WorkbookFindResults from "../../../modules/workbook/components/WorkbookFindResults.vue";
import { useWorkbookFindController } from "../../../modules/workbook/composables/useWorkbookFindController";
import { useWorkbookGoToController } from "../../../modules/workbook/composables/useWorkbookGoToController";
import type { WorkbookFindResult } from "../../../modules/workbook/workbook-find-types";
import { createAppI18n } from "../../../shared/i18n";

const mounted: Array<{ unmount(): void }> = [];

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  localStorage.removeItem("sheetcraft.findHistory");
});

function createMultiSheetWorkbook(): Workbook {
  const workbook = createWorkbook({
    idFactory: createSequentialIdFactory(),
    sheetName: "Sheet1",
  });
  workbook.sheets.set("beta", createSheet("Beta", "beta"));
  workbook.sheets.set("gamma", createSheet("Gamma", "gamma"));
  return workbook;
}

describe("Go To Special & Find All multi-range select-all", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 240, 32),
    );
  });

  test("Go To Special passes all found non-object ranges to navigateToRanges and supports selectAllResults", () => {
    const workbook = createMultiSheetWorkbook();
    const sheet = getActiveSheet(workbook);
    for (let row = 0; row < 205; row += 1) {
      setCellValue(sheet, { row, column: 0 }, row + 1);
    }
    const navigate = vi.fn();
    const navigateToRanges = vi.fn();
    let controller!: ReturnType<typeof useWorkbookGoToController>;
    mounted.push(
      mount(
        defineComponent({
          setup() {
            controller = useWorkbookGoToController({
              getWorkbook: () => workbook,
              getRevision: () => 0,
              getAddress: () => ({ row: 0, column: 0 }),
              getSelection: () => ({ start: { row: 0, column: 0 }, end: { row: 0, column: 0 } }),
              getEvaluator: (sheetId) => createWorkbookEvaluator(workbook, sheetId),
              navigate,
              navigateToRanges,
            });
            return () => h("div");
          },
        }),
        { global: { plugins: [createAppI18n("en-US")] } },
      ),
    );

    controller.locate({
      kind: "data",
      constants: true,
      formulas: false,
      valueTypes: ["number", "text", "logical", "error"],
    });
    expect(controller.results.value).toHaveLength(200);
    expect(controller.foundTargets.value).toHaveLength(205);
    expect(controller.canSelectAll.value).toBe(true);
    expect(navigateToRanges).toHaveBeenCalledTimes(1);
    expect(navigateToRanges.mock.calls[0]![0]).toHaveLength(205);
    expect(navigateToRanges.mock.calls[0]![1]).toEqual({ row: 0, column: 0 });
    expect(navigate).not.toHaveBeenCalled();

    // Clicking a single result focuses that row; selectAllResults restores all 205 ranges.
    controller.selectResult(controller.results.value[5]!);
    expect(navigate).toHaveBeenCalledTimes(1);
    controller.selectAllResults();
    expect(navigateToRanges).toHaveBeenCalledTimes(2);
    expect(navigateToRanges.mock.calls[1]![0]).toHaveLength(205);

    // Object targets do not use navigateToRanges.
    sheet.floatingImages.push({
      id: "img-1",
      assetId: "asset-1",
      altText: "Logo",
      anchor: { row: 1, column: 1 },
      offsetX: 0,
      offsetY: 0,
      width: 40,
      height: 40,
    });
    controller.locate({
      kind: "objects",
      constants: true,
      formulas: true,
      valueTypes: ["number", "text", "logical", "error"],
    });
    expect(controller.canSelectAll.value).toBe(false);
    expect(navigateToRanges).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenLastCalledWith(sheet.id, {
      range: { start: { row: 1, column: 1 }, end: { row: 1, column: 1 } },
      imageId: "img-1",
    });
  });

  test("Find controller exposes canSelectAll and selectAllMatches selects active sheet hits or switches to first matched sheet", () => {
    const workbook = createMultiSheetWorkbook();
    const sheet1 = getActiveSheet(workbook);
    const beta = workbook.sheets.get("beta")!;
    const gamma = workbook.sheets.get("gamma")!;

    setCellValue(sheet1, { row: 0, column: 0 }, "match");
    setCellValue(sheet1, { row: 3, column: 2 }, "match");
    setCellValue(beta, { row: 1, column: 1 }, "match");
    setCellValue(beta, { row: 2, column: 4 }, "match");
    setCellValue(gamma, { row: 0, column: 0 }, "match");

    const navigate = vi.fn();
    const navigateToRanges = vi.fn();
    const selectSheet = vi.fn((sheetId: string) => {
      workbook.activeSheetId = sheetId;
    });
    const activeAddress = ref<CellAddress>({ row: 0, column: 0 });
    let controller!: ReturnType<typeof useWorkbookFindController>;
    mounted.push(
      mount(
        defineComponent({
          setup() {
            controller = useWorkbookFindController({
              getWorkbook: () => workbook,
              getRevision: () => 0,
              getAddress: () => activeAddress.value,
              getEvaluator: (sheetId) => createWorkbookEvaluator(workbook, sheetId),
              navigate,
              navigateToRanges,
              selectSheet,
              feedback: vi.fn(),
              applyReplacements: () => true,
            });
            return () => h("div");
          },
        }),
        { global: { plugins: [createAppI18n("en-US")] } },
      ),
    );

    expect(controller.canSelectAll.value).toBe(false);
    controller.updateQuery("match");
    controller.updateOptions({ scope: "workbook" });
    expect(controller.canSelectAll.value).toBe(false);

    controller.findAll();
    expect(controller.canSelectAll.value).toBe(true);
    controller.selectAllMatches();
    expect(selectSheet).not.toHaveBeenCalled();
    expect(navigateToRanges).toHaveBeenLastCalledWith(
      [
        { start: { row: 0, column: 0 }, end: { row: 0, column: 0 } },
        { start: { row: 3, column: 2 }, end: { row: 3, column: 2 } },
      ],
      { row: 0, column: 0 },
    );

    // When active sheet has 0 matches, switches to the first matched sheet ("beta") and selects its matches.
    workbook.activeSheetId = gamma.id;
    controller.updateQuery("only-in-beta");
    setCellValue(beta, { row: 4, column: 0 }, "only-in-beta");
    setCellValue(beta, { row: 5, column: 1 }, "only-in-beta");
    setCellValue(sheet1, { row: 1, column: 1 }, "only-in-beta");
    controller.findAll();
    // Active sheet is gamma (0 matches); first matched sheet in workbook order is sheet1.
    controller.selectAllMatches();
    expect(selectSheet).toHaveBeenCalledWith(sheet1.id);
    expect(navigateToRanges).toHaveBeenLastCalledWith(
      [{ start: { row: 1, column: 1 }, end: { row: 1, column: 1 } }],
      { row: 1, column: 1 },
    );

    // When only beta and gamma match and sheet1 is active (0 matches on sheet1), switches to beta.
    workbook.activeSheetId = sheet1.id;
    controller.updateQuery("beta-only");
    setCellValue(beta, { row: 6, column: 0 }, "beta-only");
    setCellValue(beta, { row: 7, column: 1 }, "beta-only");
    setCellValue(gamma, { row: 2, column: 2 }, "beta-only");
    controller.findAll();
    controller.selectAllMatches();
    expect(selectSheet).toHaveBeenLastCalledWith("beta");
    expect(navigateToRanges).toHaveBeenLastCalledWith(
      [
        { start: { row: 6, column: 0 }, end: { row: 6, column: 0 } },
        { start: { row: 7, column: 1 }, end: { row: 7, column: 1 } },
      ],
      { row: 6, column: 0 },
    );
  });

  test("WorkbookFindResults and WorkbookFindDialog trigger Select All via button click and Ctrl+A/Cmd+A", async () => {
    const sampleResults: WorkbookFindResult[] = [
      {
        id: "r1",
        workbookName: "Workbook",
        sheetId: "sheet-1",
        sheetName: "Sheet1",
        definedName: "",
        address: { row: 0, column: 0 },
        addressLabel: "$A$1",
        value: "hit",
        formula: "",
      },
      {
        id: "r2",
        workbookName: "Workbook",
        sheetId: "sheet-1",
        sheetName: "Sheet1",
        definedName: "",
        address: { row: 2, column: 1 },
        addressLabel: "$B$3",
        value: "hit",
        formula: "",
      },
    ];
    const selectAll = vi.fn();
    const resultsWrapper = mount(WorkbookFindResults, {
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        results: sampleResults,
        resultCount: 2,
        selectResult: vi.fn(),
        canSelectAll: true,
        selectAll,
      },
    });
    mounted.push(resultsWrapper);

    const button = resultsWrapper.get("[data-find-select-all]");
    await button.trigger("click");
    expect(selectAll).toHaveBeenCalledTimes(1);
    expect(resultsWrapper.emitted("selectAll")).toHaveLength(1);

    const ctrlA = new KeyboardEvent("keydown", {
      key: "a",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    resultsWrapper.element.dispatchEvent(ctrlA);
    expect(ctrlA.defaultPrevented).toBe(true);
    expect(selectAll).toHaveBeenCalledTimes(2);

    const cmdA = new KeyboardEvent("keydown", {
      key: "A",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    resultsWrapper.element.dispatchEvent(cmdA);
    expect(cmdA.defaultPrevented).toBe(true);
    expect(selectAll).toHaveBeenCalledTimes(3);

    const selectAllFindResults = vi.fn();
    const dialogWrapper = mount(WorkbookFindDialog, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        visible: true,
        query: "hit",
        hasSearchedAll: true,
        canSelectAll: true,
        results: sampleResults,
        resultCount: 2,
        navigationActions: {
          locate: vi.fn(),
          selectFindResult: vi.fn(),
          selectGoToResult: vi.fn(),
          selectAllFindResults,
        },
      },
    });
    mounted.push(dialogWrapper);
    const body = new DOMWrapper(document.body);
    await body.get("[data-find-select-all]").trigger("click");
    expect(selectAllFindResults).toHaveBeenCalledOnce();
    expect(dialogWrapper.emitted("selectAll")).toEqual([[]]);
  });
});
