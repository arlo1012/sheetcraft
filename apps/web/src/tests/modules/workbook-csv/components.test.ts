import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { h, nextTick } from "vue";
import { BaseTable } from "tdesign-vue-next/es/table";
import { Select as TSelect } from "tdesign-vue-next/es/select";
import CsvFileActions from "../../../modules/workbook-csv/components/CsvFileActions.vue";
import CsvFileFeedback from "../../../modules/workbook-csv/components/CsvFileFeedback.vue";
import CsvImportDialog from "../../../modules/workbook-csv/components/CsvImportDialog.vue";
import type { CsvImportPreview } from "../../../modules/workbook-csv/useWorkbookCsvActions";
import WorkbookFileActions from "../../../modules/workbook-persistence/components/WorkbookFileActions.vue";
import { createAppI18n, type AppLocale, type MessageSchema } from "../../../shared/i18n";

const mounted: Array<{ unmount(): void }> = [];

const FALLBACK_CSV_EN_US = {
  actions: {
    import: "Import CSV / TSV",
    exportCsv: "Export CSV",
    exportTsv: "Export TSV",
  },
  import: {
    title: "Import CSV / TSV",
    fileSummary: "{filename} · {rows} rows × {columns} columns",
    encoding: "File encoding",
    encodingAuto: "Auto ({detected})",
    encodingUtf8: "UTF-8",
    encodingGb18030: "GB18030",
    encodingGbk: "GBK",
    encodingUtf16le: "UTF-16 LE",
    delimiter: "Delimiter",
    delimiterComma: "Comma (,)",
    delimiterTab: "Tab (\\t)",
    delimiterSemicolon: "Semicolon (;)",
    target: "Import destination",
    targetNewSheet: "New worksheet",
    targetReplaceWorkbook: "Replace workbook",
    preserveLeadingZeros: "Preserve leading zeros (such as ZIP codes or IDs)",
    previewTitle: "Data preview",
    previewTruncated:
      "Showing first {shownRows} of {totalRows} rows and {shownColumns} of {totalColumns} columns",
    previewEmpty: "This file contains no rows to preview.",
    confirm: "Import",
    cancel: "Cancel",
  },
  feedback: {
    errorTitle: "CSV operation could not be completed",
    imported: "CSV imported.",
    importedUnsavedTitle: "Imported, not yet saved",
    importedUnsaved: "Imported workbook is open, but could not be saved locally.",
    exported: "CSV download started.",
    exportedTsv: "TSV download started.",
    tooLarge: "This file exceeds the 20 MB import limit.",
    stale: "The workbook changed while reading the file.",
    structureProtected: "Workbook structure is protected; cannot add a worksheet.",
    dashboardUnsupported: "Dashboard sheets cannot be exported as CSV or TSV.",
    failed: "CSV processing failed.",
  },
};

const FALLBACK_CSV_ZH_CN = {
  actions: {
    import: "导入 CSV / TSV",
    exportCsv: "导出 CSV",
    exportTsv: "导出 TSV",
  },
  import: {
    title: "导入 CSV / TSV",
    fileSummary: "{filename} · {rows} 行 × {columns} 列",
    encoding: "文件编码",
    encodingAuto: "自动检测（{detected}）",
    encodingUtf8: "UTF-8",
    encodingGb18030: "GB18030",
    encodingGbk: "GBK",
    encodingUtf16le: "UTF-16 LE",
    delimiter: "分隔符",
    delimiterComma: "逗号 (,)",
    delimiterTab: "制表符 (\\t)",
    delimiterSemicolon: "分号 (;)",
    target: "导入目标",
    targetNewSheet: "新建工作表",
    targetReplaceWorkbook: "替换当前工作簿",
    preserveLeadingZeros: "保留前导零（如邮编或编号）",
    previewTitle: "数据预览",
    previewTruncated: "当前显示前 {shownRows}/{totalRows} 行、前 {shownColumns}/{totalColumns} 列",
    previewEmpty: "文件中没有可预览的数据行。",
    confirm: "导入",
    cancel: "取消",
  },
  feedback: {
    errorTitle: "无法完成 CSV 操作",
    imported: "已导入 CSV。",
    importedUnsavedTitle: "已导入，但尚未保存",
    importedUnsaved: "导入的工作簿已打开，但本地副本未能保存。",
    exported: "已开始下载 CSV。",
    exportedTsv: "已开始下载 TSV。",
    tooLarge: "文件超过 20 MB 导入限制。",
    stale: "读取文件期间工作簿已变更。",
    structureProtected: "工作簿结构受保护，无法新建工作表。",
    dashboardUnsupported: "看板工作表不支持导出为 CSV 或 TSV。",
    failed: "CSV 处理失败。",
  },
};

function createCsvI18n(locale: AppLocale) {
  const i18n = createAppI18n(locale);
  const existing = i18n.global.getLocaleMessage(locale) as Record<string, unknown>;
  if (!("csv" in existing)) {
    i18n.global.setLocaleMessage(locale, {
      ...existing,
      csv: locale === "zh-CN" ? FALLBACK_CSV_ZH_CN : FALLBACK_CSV_EN_US,
    } as unknown as MessageSchema);
  }
  return i18n;
}

function gt(i18n: ReturnType<typeof createCsvI18n>, key: string): string {
  return (i18n.global.t as unknown as (k: string) => string)(key);
}

function createHost(): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

function makePreview(overrides?: Partial<CsvImportPreview>): CsvImportPreview {
  return {
    filename: "orders.csv",
    encoding: "auto",
    detectedEncoding: "utf-8",
    delimiter: ",",
    target: "new-sheet",
    preserveLeadingZeros: true,
    rows: [
      ["ID", "Amount"],
      ["001", "42"],
    ],
    totalRows: 2,
    totalColumns: 2,
    shownRows: 2,
    shownColumns: 2,
    truncated: false,
    ...overrides,
  };
}

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe("CsvFileActions", () => {
  function mountFileMenu(locale: AppLocale = "en-US") {
    const i18n = createCsvI18n(locale);
    const wrapper = mount(WorkbookFileActions, {
      props: { status: "idle", disabled: false },
      slots: {
        "extra-menu-actions": ({ close }: { close: () => void }) =>
          h(CsvFileActions, {
            busy: false,
            disabled: false,
            onClose: close,
          }),
      },
      global: { plugins: [i18n] },
    });
    mounted.push(wrapper);
    return { wrapper, i18n };
  }

  test("renders import, export CSV, and export TSV menu items when file menu opens", async () => {
    const { wrapper, i18n } = mountFileMenu("en-US");
    expect(wrapper.find("[data-csv-import]").exists()).toBe(false);

    await wrapper.get('[data-workbook-file="menu"]').trigger("click");
    await nextTick();

    const menu = new DOMWrapper(document.body).get('[role="menu"]');
    expect(menu.get("[data-csv-import]").text()).toContain(gt(i18n, "csv.actions.import"));
    expect(menu.get("[data-csv-export-csv]").text()).toContain(gt(i18n, "csv.actions.exportCsv"));
    expect(menu.get("[data-csv-export-tsv]").text()).toContain(gt(i18n, "csv.actions.exportTsv"));
    expect(menu.text()).not.toContain("csv.actions.");
  });

  test("closes menu on import/export selection, emits file change, and blocks disabled/busy clicks", async () => {
    const { wrapper } = mountFileMenu();
    await wrapper.get('[data-workbook-file="menu"]').trigger("click");
    await nextTick();

    const menu = new DOMWrapper(document.body).get('[role="menu"]');
    const actions = wrapper.findComponent(CsvFileActions);
    const input = menu.get<HTMLInputElement>("[data-csv-file-input]");
    const clickSpy = vi.spyOn(input.element, "click");
    await menu.get("[data-csv-import]").trigger("click");

    expect(menu.attributes("aria-hidden")).toBe("true");
    expect(clickSpy).toHaveBeenCalledOnce();
    const file = new File(["a,b\n1,2"], "test.csv", { type: "text/csv" });
    Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
    await input.trigger("change");
    expect(actions.emitted("importCsv")).toEqual([[file]]);
    expect(input.element.value).toBe("");

    await wrapper.get('[data-workbook-file="menu"]').trigger("click");
    await nextTick();
    await menu.get("[data-csv-export-csv]").trigger("click");
    expect(actions.emitted("exportCsv")).toEqual([[]]);

    await wrapper.get('[data-workbook-file="menu"]').trigger("click");
    await nextTick();
    await menu.get("[data-csv-export-tsv]").trigger("click");
    expect(actions.emitted("exportTsv")).toEqual([[]]);

    for (const props of [
      { disabled: true, busy: false },
      { disabled: false, busy: true },
    ]) {
      const blocked = mount(CsvFileActions, {
        props,
        global: { plugins: [createCsvI18n("en-US")] },
      });
      mounted.push(blocked);
      await blocked.get("[data-csv-import]").trigger("click");
      await blocked.get("[data-csv-export-csv]").trigger("click");
      await blocked.get("[data-csv-export-tsv]").trigger("click");
      expect(blocked.emitted("close")).toBeUndefined();
      expect(blocked.emitted("importCsv")).toBeUndefined();
      expect(blocked.emitted("exportCsv")).toBeUndefined();
      expect(blocked.emitted("exportTsv")).toBeUndefined();
    }
  });
});

describe("CsvImportDialog", () => {
  test.each(["en-US", "zh-CN"] as const)(
    "renders summary, bounded mini BaseTable preview, truncation notice, and emits option updates (%s)",
    async (locale) => {
      const i18n = createCsvI18n(locale);
      const preview = makePreview({
        totalRows: 120,
        totalColumns: 25,
        shownRows: 50,
        shownColumns: 20,
        truncated: true,
      });
      const wrapper = mount(CsvImportDialog, {
        attachTo: createHost(),
        props: {
          preview,
          busy: false,
          structureProtected: false,
        },
        global: {
          plugins: [i18n],
          stubs: { TableHeightWrapper: { template: '<div><slot :height="220" /></div>' } },
        },
      });
      mounted.push(wrapper);
      await flushPromises();

      expect(wrapper.get("[data-csv-file-summary]").text()).toContain("orders.csv");
      expect(wrapper.get("[data-csv-preview-truncated]").text()).toContain("50");
      expect(wrapper.get("[data-csv-preview-truncated]").text()).toContain("120");
      expect(wrapper.text()).not.toContain("csv.import.");

      const table = wrapper.getComponent(BaseTable);
      expect(table.classes()).toContain("sheetcraft-table--mini");
      expect(table.props("size")).toBe("small");
      expect(table.props("data")).toHaveLength(2);

      const selects = wrapper.findAllComponents(TSelect);
      expect(selects).toHaveLength(2);
      selects[0]!.vm.$emit("change", "gb18030");
      selects[1]!.vm.$emit("change", ";");
      expect(wrapper.emitted("updateOptions")).toEqual([
        [{ encoding: "gb18030" }],
        [{ delimiter: ";" }],
      ]);

      await wrapper.get("[data-csv-import-cancel]").trigger("click");
      expect(wrapper.emitted("cancel")).toHaveLength(1);
      await wrapper.get("[data-csv-import-confirm]").trigger("click");
      expect(wrapper.emitted("confirm")).toHaveLength(1);
    },
  );

  test("renders empty preview state and disables new-sheet target when structureProtected is true", async () => {
    const i18n = createCsvI18n("en-US");
    const wrapper = mount(CsvImportDialog, {
      attachTo: createHost(),
      props: {
        preview: makePreview({
          rows: [],
          totalRows: 0,
          totalColumns: 0,
          shownRows: 0,
          shownColumns: 0,
          target: "replace-workbook",
        }),
        busy: false,
        structureProtected: true,
      },
      global: {
        plugins: [i18n],
        stubs: { TableHeightWrapper: { template: '<div><slot :height="220" /></div>' } },
      },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.find("[data-csv-preview-truncated]").exists()).toBe(false);
    expect(wrapper.getComponent(BaseTable).props("data")).toEqual([]);
    expect(wrapper.text()).toContain(gt(i18n, "csv.import.previewEmpty"));

    const newSheetRadio = wrapper.find('input[type="radio"][value="new-sheet"]');
    expect((newSheetRadio.element as HTMLInputElement).disabled).toBe(true);
  });
});

describe("CsvFileFeedback", () => {
  test("shows error dialog without footer and ignores success feedback", async () => {
    const i18n = createCsvI18n("en-US");
    const wrapper = mount(CsvFileFeedback, {
      attachTo: createHost(),
      props: {
        busy: false,
        feedback: { key: "csv.feedback.exported", error: false },
      },
      global: { plugins: [i18n] },
    });
    mounted.push(wrapper);
    await flushPromises();

    const body = new DOMWrapper(document.body);
    expect(body.find("[data-csv-error]").exists()).toBe(false);

    await wrapper.setProps({ feedback: { key: "csv.feedback.tooLarge", error: true } });
    await flushPromises();
    expect(body.get("[data-csv-error]").text()).toBe(gt(i18n, "csv.feedback.tooLarge"));
    expect(body.find(".t-dialog__footer").exists()).toBe(false);

    await body.get(".t-dialog__close").trigger("click");
    expect(wrapper.emitted("dismiss")).toHaveLength(1);
  });
});
