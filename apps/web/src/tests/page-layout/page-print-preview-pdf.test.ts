import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { MessagePlugin } from "tdesign-vue-next/es/message";
import { cloneSheetPageSetup, DEFAULT_SHEET_PAGE_SETUP } from "@sheetcraft/core/page-setup";
import { serializeWorkbook } from "@sheetcraft/core/serialization";
import { createSheetEvaluator, createWorkbook, getActiveSheet } from "@sheetcraft/core/workbook";
import PagePrintPreview from "../../modules/page-layout/components/PagePrintPreview.vue";
import * as printRenderer from "../../modules/page-layout/page-print-renderer";
import * as downloadModule from "../../shared/files/download";
import { createAppI18n, loadLocaleMessages } from "../../shared/i18n";

const mockedRenderer = vi.hoisted(() => ({
  render: vi.fn(),
  chartsReady: () => true,
  clearCharts: vi.fn(),
  prepareChartFonts: vi.fn(),
  prepareCharts: vi.fn(),
  equationsReady: () => true,
  prepareEquations: vi.fn(),
  prepareImages: vi.fn(),
  prepareShapes: vi.fn(),
  getShapePaintResources: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("../../modules/page-layout/page-print-renderer", async (original) => {
  const actual = await original<typeof printRenderer>();
  return {
    ...actual,
    createPrintPreviewRenderer: () => mockedRenderer,
  };
});

beforeAll(async () => {
  await Promise.all([loadLocaleMessages("en-US"), loadLocaleMessages("zh-CN")]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe("PagePrintPreview Export PDF UI action", () => {
  test("renders Export PDF button in en-US and zh-CN and exports selected pages without opening a popup or mutating workbook", async () => {
    const workbook = createWorkbook({ id: "preview-pdf", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    sheet.cells.set("0:0", { content: { kind: "literal", value: "Alpha" } });
    sheet.cells.set("2:0", { content: { kind: "literal", value: "Beta" } });
    const setup = cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP);
    setup.printArea = { start: { row: 0, column: 0 }, end: { row: 3, column: 0 } };
    setup.rowBreaks = [2];
    sheet.pageSetup = setup;
    const before = serializeWorkbook(workbook);

    const downloadSpy = vi.spyOn(downloadModule, "downloadBlob").mockImplementation(() => {});
    const openSpy = vi.spyOn(window, "open");

    const wrapper = mount(PagePrintPreview, {
      props: {
        visible: true,
        sheet,
        evaluator: createSheetEvaluator(sheet),
        setup,
        fileName: "Budget.xlsx",
      },
      global: {
        plugins: [createAppI18n("en-US")],
        stubs: {
          TDialog: { template: '<section><slot /><slot name="footer" /></section>' },
          TButton: { template: "<button><slot /></button>" },
        },
      },
    });
    try {
      await flushPromises();
      const exportBtn = wrapper
        .findAll("button")
        .find((candidate) => candidate.text() === "Export PDF");
      expect(exportBtn).toBeDefined();
      expect((exportBtn!.element as HTMLButtonElement).disabled).toBe(false);

      await exportBtn!.trigger("click");
      await flushPromises();

      expect(openSpy).not.toHaveBeenCalled();
      expect(downloadSpy).toHaveBeenCalledOnce();
      expect(downloadSpy.mock.calls[0]![1]).toBe("Budget.pdf");
      expect(serializeWorkbook(workbook)).toEqual(before);
    } finally {
      wrapper.unmount();
    }

    const zhWrapper = mount(PagePrintPreview, {
      props: {
        visible: true,
        sheet,
        evaluator: createSheetEvaluator(sheet),
        setup,
        locale: "zh-CN",
      },
      global: {
        plugins: [createAppI18n("zh-CN")],
        stubs: {
          TDialog: { template: '<section><slot /><slot name="footer" /></section>' },
          TButton: { template: "<button><slot /></button>" },
        },
      },
    });
    try {
      await flushPromises();
      const zhExportBtn = zhWrapper
        .findAll("button")
        .find((candidate) => candidate.text() === "导出 PDF");
      expect(zhExportBtn).toBeDefined();
    } finally {
      zhWrapper.unmount();
    }
  });

  test("reports export error via MessagePlugin when PDF generation throws", async () => {
    const workbook = createWorkbook({ id: "preview-pdf-err", sheetId: "sheet" });
    const sheet = getActiveSheet(workbook);
    const setup = cloneSheetPageSetup(DEFAULT_SHEET_PAGE_SETUP);
    const errorSpy = vi
      .spyOn(MessagePlugin, "error")
      .mockImplementation(() => Promise.resolve({} as never));
    vi.spyOn(downloadModule, "downloadBlob").mockImplementation(() => {
      throw new Error("Disk full");
    });

    const wrapper = mount(PagePrintPreview, {
      props: {
        visible: true,
        sheet,
        evaluator: createSheetEvaluator(sheet),
        setup,
      },
      global: {
        plugins: [createAppI18n("en-US")],
        stubs: {
          TDialog: { template: '<section><slot /><slot name="footer" /></section>' },
          TButton: { template: "<button><slot /></button>" },
        },
      },
    });
    try {
      await flushPromises();
      const exportBtn = wrapper
        .findAll("button")
        .find((candidate) => candidate.text() === "Export PDF")!;
      await exportBtn.trigger("click");
      await flushPromises();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Could not export PDF."));
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Disk full"));
    } finally {
      wrapper.unmount();
    }
  });
});
