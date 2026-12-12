import { h, nextTick, reactive } from "vue";
import HomeFormatToolbar from "../../../modules/home-tools/components/HomeFormatToolbar.vue";
import { mockHomeToolActions } from "../../modules/home-tools/home-tool-actions";
import { DOMWrapper, mount } from "@vue/test-utils";
import { describe, expect, test } from "vitest";
import SpreadsheetRibbon from "../../../app/SpreadsheetRibbon.vue";
import { createDefaultSelectionCellStyleState } from "@sheetcraft/core/style-state";
import { createAppI18n } from "../../../shared/i18n";
import type {
  HomeDataToolState,
  MergeCellsState,
} from "../../../modules/home-tools/components/data-tool-state";

function mountRibbon(
  locale: "en-US" | "zh-CN" = "en-US",
  toolState?: { dataState?: HomeDataToolState; mergeState?: MergeCellsState },
) {
  const { actions, provide } = mockHomeToolActions();
  const home = reactive({
    state: createDefaultSelectionCellStyleState(),
    disabled: false,
    readOnly: false,
    ...toolState,
  });
  const wrapper = mount(SpreadsheetRibbon, {
    global: { plugins: [createAppI18n(locale)], provide },
    slots: {
      "home-tools": ({ openDataTools }: { openDataTools: () => void }) =>
        h(HomeFormatToolbar, { ...home, openDataTools }),
    },
  });
  return Object.assign(wrapper, { actions, home });
}

describe("SpreadsheetRibbon", () => {
  test("exposes implemented categories and concrete Home tools", async () => {
    const wrapper = mountRibbon();

    expect(wrapper.get("header").attributes("aria-label")).toBe("Workbook tools");
    expect(wrapper.get("nav").attributes("aria-label")).toBe("Ribbon categories");
    expect(wrapper.get('[data-ribbon-category="home"]').text()).toBe("Home");
    expect(wrapper.findAll(".spreadsheet-ribbon__category")).toHaveLength(7);
    expect(
      wrapper
        .findAll(".spreadsheet-ribbon__category")
        .slice(0, 2)
        .map((tab) => tab.attributes("data-ribbon-category")),
    ).toEqual(["home", "insert"]);
    expect(wrapper.get(".spreadsheet-ribbon__panel").attributes("aria-labelledby")).toBe(
      wrapper.get('[data-ribbon-category="home"]').attributes("id"),
    );
    expect(wrapper.get(".home-format-toolbar").attributes("aria-label")).toBe("Cell formatting");
    expect(
      wrapper.get("[data-ribbon-tools] > [data-ribbon-scroll-viewport] > [data-ribbon-rail]"),
    ).toBeTruthy();
    expect(
      new Set(
        wrapper
          .get("[data-ribbon-tools]")
          .findAll("[data-ribbon-row]")
          .map((row) => row.attributes("data-ribbon-row")),
      ),
    ).toEqual(new Set(["1", "2"]));
    expect(
      wrapper
        .get('[data-ribbon-group="cell"]')
        .findAll(":scope > [data-ribbon-row]")
        .map((row) => row.attributes("data-ribbon-row")),
    ).toEqual(["1", "2"]);
    const cellGroup = wrapper.get('[data-ribbon-group="cell"]');
    expect(cellGroup.get(':scope > [data-ribbon-row="1"] [data-font-format-control]')).toBeTruthy();
    expect(cellGroup.get(':scope > [data-ribbon-row="2"] [data-cell-border-control]')).toBeTruthy();
    expect(cellGroup.get(':scope > [data-ribbon-row="2"] .text-format-controls')).toBeTruthy();
    expect(
      cellGroup.get(':scope > [data-ribbon-row="2"] [data-cell-color-control="text"]'),
    ).toBeTruthy();
    expect(
      cellGroup.get(':scope > [data-ribbon-row="2"] [data-cell-color-control="fill"]'),
    ).toBeTruthy();
    expect(cellGroup.get(':scope > [data-ribbon-dialog-launcher="font"]')).toBeTruthy();
    expect(wrapper.get('[data-ribbon-group="history"] [data-ribbon-row="2"]')).toBeTruthy();
    expect(wrapper.get("[data-locale-select] input").element).toBeInstanceOf(HTMLInputElement);

    await wrapper.get('[aria-label="Bold"]').trigger("click");
    expect(wrapper.actions.format.applyCellStyle.mock.calls[0]).toEqual([{ bold: true }]);

    const autoSum = wrapper.get('[data-ribbon-action="auto-sum"]');
    expect(autoSum.attributes()).toMatchObject({
      role: "button",
      "aria-label": "AutoSum",
      "aria-disabled": "false",
    });
    await autoSum.trigger("click");
    expect(wrapper.actions.data.autoSum).toHaveBeenCalledExactlyOnceWith();

    await wrapper.get("[data-cell-border-control] [data-ribbon-split-menu]").trigger("click");
    await new DOMWrapper(document.body).get('[data-border-preset="outer"]').trigger("click");
    expect(wrapper.actions.format.applyCellBorders.mock.calls[0]).toEqual([
      { preset: "outer", border: { style: "thin", color: "#20242c" } },
    ]);

    await wrapper.get("[data-cell-border-control] [data-ribbon-split-menu]").trigger("click");
    await new DOMWrapper(document.body).get('[data-border-menu-row="style"]').trigger("click");
    await new DOMWrapper(document.body)
      .get('[data-border-line-option="mediumDashDot"]')
      .trigger("click");
    expect(wrapper.actions.format.updateBorderFormat.mock.calls[0]).toEqual([
      { style: "mediumDashDot" },
    ]);

    await new DOMWrapper(document.body).get('[data-border-menu-row="color"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-color-swatch="#4472c4"]').trigger("click");
    expect(wrapper.actions.format.updateBorderFormat.mock.calls[1]).toEqual([{ color: "#4472c4" }]);

    await new DOMWrapper(document.body).get('[data-border-menu-row="settings"]').trigger("click");
    expect(wrapper.actions.format.openCellFormat).toHaveBeenCalledExactlyOnceWith("border");
  });

  test("allows number conversion for large selections and blocks it in read-only mode", async () => {
    const wrapper = mountRibbon();
    wrapper.home.disabled = true;
    await nextTick();
    const convert = wrapper.get('[data-ribbon-action="convert-number"]');
    expect(convert.attributes("aria-disabled")).toBe("false");
    await convert.trigger("click");
    await new DOMWrapper(document.body)
      .get('[data-number-conversion="text-to-number"]')
      .trigger("click");
    expect(wrapper.actions.format.convertNumberType).toHaveBeenCalledExactlyOnceWith(
      "text-to-number",
    );
    wrapper.home.readOnly = true;
    await nextTick();
    expect(convert.attributes("aria-disabled")).toBe("true");
  });

  test("keeps concrete history actions and no unavailable placeholders in the ribbon", async () => {
    const wrapper = mountRibbon();

    await wrapper.get('[data-ribbon-action="undo"]').trigger("click");
    await wrapper.get('[data-ribbon-action="redo"]').trigger("click");

    expect(wrapper.actions.history.undo).toHaveBeenCalledTimes(1);
    expect(wrapper.actions.history.redo).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll("[data-vertical-alignment-action]")).toHaveLength(3);
    const clearFormatting = wrapper.get('[data-ribbon-action="clear-formatting"]');
    expect(clearFormatting.element).toBeInstanceOf(HTMLSpanElement);
    expect(clearFormatting.attributes("role")).toBe("button");
    expect(clearFormatting.attributes("aria-disabled")).toBe("false");
    expect(wrapper.get('[data-ribbon-action="wrap-text"]').attributes("aria-pressed")).toBe(
      "false",
    );
    expect(wrapper.findAll("[data-ribbon-placeholder]")).toHaveLength(0);
    expect(
      wrapper.get('[data-ribbon-action="conditional-formatting"]').attributes("aria-disabled"),
    ).toBe("false");
  });

  test("keeps AutoSum available when formatting is disabled for a large selection", async () => {
    const wrapper = mountRibbon();
    wrapper.home.disabled = true;
    await nextTick();

    expect(wrapper.get('[aria-label="Bold"]').attributes("aria-disabled")).toBe("true");
    const formatLaunchers = wrapper.findAll("[data-ribbon-dialog-launcher]");
    expect(formatLaunchers).toHaveLength(3);
    for (const launcher of formatLaunchers) {
      expect(launcher.attributes("aria-disabled")).toBe("true");
      await launcher.trigger("click");
    }
    expect(wrapper.actions.format.openCellFormat).not.toHaveBeenCalled();
    const autoSum = wrapper.get('[data-ribbon-action="auto-sum"]');
    expect(autoSum.attributes("aria-disabled")).toBe("false");
    await autoSum.trigger("click");
    expect(wrapper.actions.data.autoSum).toHaveBeenCalledExactlyOnceWith();
  });

  test("connects data, merge and image tools to workspace actions", async () => {
    const wrapper = mountRibbon("en-US", {
      dataState: {
        activeCell: { row: 2, column: 3 },
        sortEnabled: true,
        filterEnabled: true,
        freezeEnabled: true,
        filter: {
          active: true,
          options: [{ key: { kind: "string", value: "Open" }, label: "Open" }],
          appliedKeys: [{ kind: "string", value: "Open" }],
        },
        freeze: { rows: 0, columns: 0 },
      },
      mergeState: { canMerge: true, canUnmerge: false },
    });

    await wrapper.get('[data-ribbon-action="sort"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-sort-direction="ascending"]').trigger("click");
    expect(wrapper.actions.data.sortSelection).toHaveBeenCalledExactlyOnceWith("ascending");

    await wrapper.get('[data-ribbon-action="filter"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-filter-action="clear-filter"]').trigger("click");
    expect(wrapper.actions.data.clearFilter).toHaveBeenCalledExactlyOnceWith();

    await wrapper.get('[data-ribbon-action="filter"]').trigger("click");
    await new DOMWrapper(document.body)
      .get('[data-filter-action="clear-selection"]')
      .trigger("click");
    await new DOMWrapper(document.body).get('[data-filter-action="apply"]').trigger("click");
    expect(wrapper.actions.data.applyFilter).toHaveBeenCalledExactlyOnceWith([]);

    await wrapper.get('[data-ribbon-action="freeze"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-freeze-action="top-row"]').trigger("click");
    expect(wrapper.actions.data.freeze).toHaveBeenCalledExactlyOnceWith("top-row");

    await wrapper
      .get('[data-ribbon-action="merge-cells"] [data-ribbon-split-main]')
      .trigger("click");
    expect(wrapper.actions.format.mergeSelection).toHaveBeenCalledExactlyOnceWith("all");

    await wrapper.get('[data-ribbon-action="image"]').trigger("click");
    await new DOMWrapper(document.body).get('[data-image-insert-mode="floating"]').trigger("click");
    expect(wrapper.actions.insertImage).toHaveBeenCalledExactlyOnceWith("floating");
  });

  test("localizes the category, surface, and concrete data tool labels", () => {
    const wrapper = mountRibbon("zh-CN");

    expect(wrapper.get("header").attributes("aria-label")).toBe("工作簿工具");
    expect(wrapper.get('[data-ribbon-category="home"]').text()).toBe("开始");
    expect(wrapper.get('[data-ribbon-category="insert"]').text()).toBe("插入");
    expect(wrapper.get('[data-ribbon-category="data"]').text()).toBe("数据");
    expect(wrapper.get(".spreadsheet-ribbon__panel").attributes("aria-labelledby")).toBe(
      wrapper.get('[data-ribbon-category="home"]').attributes("id"),
    );
    expect(wrapper.get('[data-ribbon-action="clear-formatting"]').attributes("aria-label")).toBe(
      "清除格式",
    );
    expect(wrapper.get('[data-ribbon-action="wrap-text"]').attributes("aria-label")).toBe(
      "自动换行",
    );
    expect(wrapper.get('[data-ribbon-action="filter"]').attributes("aria-label")).toBe("筛选");
    expect(wrapper.get('[data-ribbon-action="freeze"]').attributes("aria-label")).toBe("冻结");
    expect(wrapper.get('[data-ribbon-action="sort"]').attributes("aria-label")).toBe("排序");
    expect(
      wrapper
        .get('[data-ribbon-action="merge-cells"] [data-ribbon-split-main]')
        .attributes("aria-label"),
    ).toBe("合并单元格");
    expect(wrapper.get(".font-format-controls__family input").element).toHaveProperty(
      "value",
      "默认字体",
    );
  });

  test("navigates all categories with the keyboard and opens Data from Home", async () => {
    const wrapper = mountRibbon();
    await wrapper.get('[data-ribbon-action="open-data-tools"]').trigger("click");
    expect(wrapper.get('[data-ribbon-category="data"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="data"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="review"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="review"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="view"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="view"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="home"]').trigger("keydown", { key: "End" });
    expect(wrapper.get('[data-ribbon-category="view"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="view"]').trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get('[data-ribbon-category="review"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="review"]').trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get('[data-ribbon-category="data"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="data"]').trigger("keydown", { key: "Home" });
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="home"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="insert"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="insert"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="page"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="page"]').trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get('[data-ribbon-category="insert"]').attributes("aria-selected")).toBe("true");
  });

  test("opens contextual Image tools on selection and restores the previous category", async () => {
    const wrapper = mount(SpreadsheetRibbon, {
      global: { plugins: [createAppI18n("zh-CN")] },
      slots: {
        "image-tools": "<div data-image-panel>图片设置</div>",
        "insert-tools": "<div data-insert-panel>插入工具</div>",
      },
    });
    expect(wrapper.find('[data-ribbon-category="image"]').exists()).toBe(false);
    await wrapper.get('[data-ribbon-category="insert"]').trigger("click");
    expect(wrapper.get("[data-insert-panel]").text()).toBe("插入工具");
    await wrapper.setProps({ hasImage: true });
    expect(wrapper.findAll(".spreadsheet-ribbon__category")).toHaveLength(8);
    expect(wrapper.get('[data-ribbon-category="image"]').attributes("aria-selected")).toBe("true");
    expect(wrapper.get("[data-image-panel]").text()).toBe("图片设置");
    expect(wrapper.get('[role="tabpanel"]').attributes("aria-labelledby")).toBe(
      wrapper.get('[data-ribbon-category="image"]').attributes("id"),
    );
    await wrapper.get('[data-ribbon-category="image"]').trigger("keydown", { key: "Home" });
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="home"]').trigger("keydown", { key: "End" });
    expect(wrapper.get('[data-ribbon-category="image"]').attributes("aria-selected")).toBe("true");
    await wrapper.setProps({ hasImage: false });
    expect(wrapper.find('[data-ribbon-category="image"]').exists()).toBe(false);
    expect(wrapper.find("[data-image-panel]").exists()).toBe(false);
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="insert"]').trigger("click");
    await wrapper.setProps({ hasImage: true });
    await wrapper.setProps({ hasImage: false });
    expect(wrapper.get('[data-ribbon-category="insert"]').attributes("aria-selected")).toBe("true");
    wrapper.unmount();
  });

  test.each(["en-US", "zh-CN"] as const)(
    "shape contextual tools preserve category and keyboard navigation (%s)",
    async (locale) => {
      const wrapper = mount(SpreadsheetRibbon, {
        global: { plugins: [createAppI18n(locale)] },
        slots: {
          "shape-tools": "<div data-shape-panel>Shape controls</div>",
          "insert-tools": "<div data-insert-panel>Insert controls</div>",
        },
      });
      await wrapper.get('[data-ribbon-category="insert"]').trigger("click");
      await wrapper.setProps({ hasShape: true });
      const shape = wrapper.get('[data-ribbon-category="shape"]');
      expect(shape.text()).toBe(locale === "zh-CN" ? "绘图工具" : "Drawing Tools");
      expect(shape.attributes("aria-selected")).toBe("true");
      expect(wrapper.get('[role="tabpanel"]').attributes("aria-labelledby")).toBe(
        shape.attributes("id"),
      );
      expect(wrapper.find("[data-shape-panel]").exists()).toBe(true);
      await wrapper.setProps({ pivotId: "pivot-does-not-reclaim-shape" });
      expect(shape.attributes("aria-selected")).toBe("true");
      await wrapper.setProps({ hasShape: false });
      expect(wrapper.find('[data-ribbon-category="shape"]').exists()).toBe(false);
      expect(wrapper.get('[data-ribbon-category="insert"]').attributes("aria-selected")).toBe(
        "true",
      );
      await wrapper.setProps({ hasShape: true, pivotId: undefined });
      await wrapper.get('[data-ribbon-category="shape"]').trigger("keydown", { key: "Home" });
      expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
      await wrapper.get('[data-ribbon-category="home"]').trigger("keydown", { key: "End" });
      expect(wrapper.get('[data-ribbon-category="shape"]').attributes("aria-selected")).toBe(
        "true",
      );
      wrapper.unmount();
    },
  );

  test("shows contextual Table tools and restores the previous category on leaving a table", async () => {
    const wrapper = mount(SpreadsheetRibbon, {
      global: { plugins: [createAppI18n("zh-CN")] },
      slots: {
        "table-tools": "<div data-table-panel>表格快捷设置</div>",
        "view-tools": "<div data-view-panel>视图设置</div>",
      },
    });
    expect(wrapper.find('[data-ribbon-category="table"]').exists()).toBe(false);
    await wrapper.setProps({ hasTable: true });
    expect(wrapper.get('[data-ribbon-category="table"]').text()).toBe("表格工具");
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="data"]').trigger("click");
    await wrapper.get('[data-ribbon-category="data"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="review"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="review"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get("[data-view-panel]").text()).toBe("视图设置");
    await wrapper.get('[data-ribbon-category="view"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get("[data-table-panel]").text()).toBe("表格快捷设置");
    expect(wrapper.get('[role="tabpanel"]').attributes("aria-labelledby")).toBe(
      wrapper.get('[data-ribbon-category="table"]').attributes("id"),
    );
    await wrapper.setProps({ hasTable: false });
    expect(wrapper.find('[data-ribbon-category="table"]').exists()).toBe(false);
    expect(wrapper.find("[data-table-panel]").exists()).toBe(false);
    expect(wrapper.get('[data-ribbon-category="view"]').attributes("aria-selected")).toBe("true");
    await wrapper.get('[data-ribbon-category="view"]').trigger("keydown", { key: "ArrowRight" });
    expect(wrapper.get('[data-ribbon-category="home"]').attributes("aria-selected")).toBe("true");
    wrapper.unmount();
  });
});
