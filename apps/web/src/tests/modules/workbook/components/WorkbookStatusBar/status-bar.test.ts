import { defineComponent, nextTick } from "vue";
import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import WorkbookStatusBar from "../../../../../modules/workbook/components/WorkbookStatusBar.vue";
import { createSheet } from "@sheetcraft/core/workbook";
import { createAppI18nAsync } from "../../../../../shared/i18n";
import { createStatusBarActions } from "./fixture";
import { STATUS_BAR_SETTINGS_STORAGE_KEY } from "../../../../../modules/workbook/composables/useStatusBarSettings";

beforeEach(() => localStorage.removeItem(STATUS_BAR_SETTINGS_STORAGE_KEY));
afterEach(() => localStorage.removeItem(STATUS_BAR_SETTINGS_STORAGE_KEY));

async function mountStatusBar(locale: "en-US" | "zh-CN" = "en-US", failCompact = false) {
  const sheets = [createSheet("Sheet1", "sheet-1"), createSheet("Sheet2", "sheet-2")];
  return mount(WorkbookStatusBar, {
    global: {
      plugins: [await createAppI18nAsync(locale)],
      stubs: failCompact
        ? {
            CompactSelectionStatistics: defineComponent({
              setup() {
                throw new Error("layout fault");
              },
            }),
          }
        : {},
    },
    props: {
      ...createStatusBarActions(),
      sheets,
      activeSheetId: "sheet-2",
      selectionSummary: {
        average: 15,
        count: 3,
        maximum: 20,
        minimum: 10,
        numericCount: 2,
        selectedCellCount: 3,
        sum: 30,
      },
    },
  });
}

describe("WorkbookStatusBar", () => {
  test("restores readable statistics on a compact view error without rewriting preferences", async () => {
    const preferences = JSON.stringify({ compact: true });
    localStorage.setItem(STATUS_BAR_SETTINGS_STORAGE_KEY, preferences);
    const wrapper = await mountStatusBar("en-US", true);
    try {
      await nextTick();
      expect(wrapper.get("dl[data-selection-summary]").text()).toContain("Sum=30");
      expect(wrapper.find('[role="tablist"]').exists()).toBe(true);
      expect(localStorage.getItem(STATUS_BAR_SETTINGS_STORAGE_KEY)).toBe(preferences);
    } finally {
      wrapper.unmount();
    }
  });
  test.each(["zh-CN", "en-US"] as const)(
    "switches statistics without remounting tabs or controls in %s",
    async (locale) => {
      const wrapper = await mountStatusBar(locale);
      const statsForSummary = (bar: typeof wrapper) =>
        bar
          .findAll("[data-stat-key]")
          .map((node) => [node.attributes("data-stat-key"), node.text()]);
      const standard = statsForSummary(wrapper);
      expect(standard).toHaveLength(3);
      const tab = wrapper.get('[role="tab"]').element;
      const scrollbar = wrapper.get(".workbook-status-bar__horizontal-scrollbar").element;
      await wrapper.get("[data-status-bar-settings-trigger]").trigger("click");
      const toggle = new DOMWrapper(document.body).get("[data-status-bar-compact]");
      await toggle.trigger("click");
      expect(statsForSummary(wrapper)).toEqual(standard);
      expect(wrapper.get('[role="tab"]').element).toBe(tab);
      expect(wrapper.get(".workbook-status-bar__horizontal-scrollbar").element).toBe(scrollbar);
      const sum = wrapper.get('button[data-stat-key="sum"]');
      await sum.trigger("click");
      expect(sum.attributes("data-copied")).toBe("true");
      wrapper.unmount();
      const restored = await mountStatusBar(locale);
      expect(restored.find('button[data-stat-key="sum"]').exists()).toBe(true);
      expect(statsForSummary(restored)).toEqual(standard);
      await restored.get("[data-status-bar-settings-trigger]").trigger("click");
      await new DOMWrapper(document.body).get("[data-status-bar-compact]").trigger("click");
      expect(restored.find("dl[data-selection-summary]").exists()).toBe(true);
      restored.unmount();
    },
  );
  test("shows zero numeric count for a text-only selection when configured", async () => {
    localStorage.setItem(
      STATUS_BAR_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        count: false,
        average: false,
        sum: false,
        numericCount: true,
      }),
    );
    const wrapper = await mountStatusBar();
    await wrapper.setProps({
      selectionSummary: {
        selectedCellCount: 2,
        count: 2,
        numericCount: 0,
        average: 0,
        sum: 0,
        minimum: 0,
        maximum: 0,
      },
    });
    expect(wrapper.get("[data-selection-summary]").text()).toBe("Numeric count=0");
    wrapper.unmount();
  });
  test("keeps sheet tabs and the supplied horizontal scrollbar in the top row", async () => {
    const sheets = [createSheet("Sheet1", "sheet-1")];
    const wrapper = mount(WorkbookStatusBar, {
      global: { plugins: [await createAppI18nAsync("en-US")] },
      props: {
        ...createStatusBarActions(),
        sheets,
        activeSheetId: "sheet-1",
        selectionSummary: {
          average: 0,
          count: 0,
          maximum: 0,
          minimum: 0,
          numericCount: 0,
          selectedCellCount: 1,
          sum: 0,
        },
      },
      slots: {
        "horizontal-scrollbar": '<div data-horizontal-scrollbar="true" />',
      },
    });

    const topRow = wrapper.get(".workbook-status-bar__top-row");
    expect(topRow.get(".workbook-status-bar__sheets").find('[role="tablist"]').exists()).toBe(true);
    expect(topRow.find('[data-horizontal-scrollbar="true"]').exists()).toBe(true);
    expect(
      wrapper.get(".workbook-status-bar__bottom-row").find("[data-selection-summary]").exists(),
    ).toBe(false);
    expect(
      wrapper.get(".workbook-status-bar__bottom-row").get('[aria-label="Zoom 100%"]').text(),
    ).toBe("100%");
  });

  test("renders workbook state and runs the supplied sheet actions", async () => {
    const wrapper = await mountStatusBar();

    expect(wrapper.get("footer").attributes("aria-label")).toBe("Workbook status");
    expect(wrapper.find('[aria-live="polite"]').exists()).toBe(false);
    expect(wrapper.get("[data-selection-summary]").attributes("aria-label")).toBe(
      "Selection summary",
    );
    expect(wrapper.get("[data-selection-summary]").text()).toContain("Count=3");
    expect(wrapper.get("[data-selection-summary]").text()).toContain("Average=15");
    expect(wrapper.get("[data-selection-summary]").text()).toContain("Sum=30");

    await wrapper.get('[aria-label="Add sheet"]').trigger("click");
    await wrapper.get('[title="Sheet1 (double-click to rename)"]').trigger("click");
    await wrapper
      .get('[role="tab"][title="Sheet1 (double-click to rename)"]')
      .trigger("contextmenu");
    await new DOMWrapper(document.body).get('[data-sheet-tab-action="delete"]').trigger("click");
    await wrapper
      .get('[role="tab"][title="Sheet1 (double-click to rename)"]')
      .trigger("contextmenu");
    await new DOMWrapper(document.body).get('[data-sheet-tab-action="duplicate"]').trigger("click");
    await wrapper
      .get('[title="Sheet1 (double-click to rename)"]')
      .trigger("keydown", { key: "ArrowRight", altKey: true, shiftKey: true });

    const { sheetActions } = wrapper.props();
    expect(sheetActions.add).toHaveBeenCalledExactlyOnceWith();
    expect(sheetActions.select).toHaveBeenCalledExactlyOnceWith("sheet-1");
    expect(sheetActions.delete).toHaveBeenCalledExactlyOnceWith("sheet-1");
    expect(sheetActions.duplicate).toHaveBeenCalledExactlyOnceWith("sheet-1");
    expect(sheetActions.move).toHaveBeenCalledExactlyOnceWith({ sheetId: "sheet-1", toIndex: 1 });
    wrapper.unmount();
  });

  test("runs view actions and updates display and highlight models from the status bar", async () => {
    const wrapper = await mountStatusBar();
    const { viewActions } = wrapper.props();
    try {
      await wrapper.get('[data-view-control="page-layout-view"]').trigger("click");
      await wrapper.get('[data-view-control="zoom-in"]').trigger("click");
      await wrapper.get('[data-view-control="eye-comfort"]').trigger("click");
      expect(viewActions.setViewMode).toHaveBeenCalledExactlyOnceWith("page-layout");
      expect(viewActions.setZoom).toHaveBeenCalledExactlyOnceWith(110);
      expect(viewActions.setEyeComfort).toHaveBeenCalledExactlyOnceWith(true);

      await wrapper.setProps({ fullscreenAvailable: true });
      await wrapper.get('[data-view-control="fullscreen"]').trigger("click");
      expect(viewActions.toggleFullscreen).toHaveBeenCalledTimes(1);

      const body = new DOMWrapper(document.body);
      await wrapper.get('[data-view-control="zoom-menu"]').trigger("click");
      await body.get("[data-zoom-fit-selection]").trigger("click");
      expect(viewActions.fitSelection).toHaveBeenCalledExactlyOnceWith();

      await wrapper.get('[data-view-control="display-settings"]').trigger("click");
      const displayMenu = body.get("[data-display-settings-menu]");
      await displayMenu.get('[data-display-option="headers"]').trigger("click");
      await displayMenu.get('[data-display-option="grid-lines"]').trigger("click");
      await displayMenu.get('[data-display-option="axis-quick-tools"]').trigger("click");
      expect(wrapper.emitted("update:showHeaders")).toEqual([[false]]);
      expect(wrapper.emitted("update:showGridLines")).toEqual([[false]]);
      expect(wrapper.emitted("update:showAxisQuickTools")).toEqual([[true]]);

      await wrapper.get('[data-view-control="highlight-color"]').trigger("click");
      await body.get('[data-color-swatch="#d6e5ff"]').trigger("click");
      expect(wrapper.emitted("update:highlightColor")).toEqual([["#d6e5ff"]]);
      expect(wrapper.emitted("update:highlightEnabled")).toEqual([[true]]);
    } finally {
      wrapper.unmount();
    }
  });

  test("copies a selection summary stat on click", async () => {
    const wrapper = await mountStatusBar();
    const sumStat = wrapper.get('[data-stat-key="sum"]');
    await sumStat.trigger("click");
    expect(sumStat.attributes("data-copied")).toBe("true");
    wrapper.unmount();
  });

  test("localizes status labels without changing sheet content", async () => {
    const wrapper = await mountStatusBar("zh-CN");

    expect(wrapper.get("footer").attributes("aria-label")).toBe("工作簿状态");
    expect(wrapper.get("[data-selection-summary]").text()).toContain("均值=15");
    expect(wrapper.get("[data-selection-summary]").text()).toContain("计数=3");
    expect(wrapper.get("[data-selection-summary]").text()).toContain("求和=30");
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("Sheet2");
  });

  test("keeps the status quiet when a single empty cell is selected", async () => {
    const wrapper = mount(WorkbookStatusBar, {
      global: { plugins: [await createAppI18nAsync("en-US")] },
      props: {
        ...createStatusBarActions(),
        sheets: [createSheet("Sheet1", "sheet-1")],
        activeSheetId: "sheet-1",
        selectionSummary: {
          average: 0,
          count: 0,
          maximum: 0,
          minimum: 0,
          numericCount: 0,
          selectedCellCount: 1,
          sum: 0,
        },
      },
    });

    expect(wrapper.find("[data-selection-summary]").exists()).toBe(false);
    expect(wrapper.find('[aria-live="polite"]').exists()).toBe(false);
    expect(wrapper.get('[aria-label="Zoom 100%"]').text()).toBe("100%");
    expect(wrapper.get('[aria-label="Add sheet"]').attributes("aria-disabled")).toBe("false");
    expect(wrapper.findAll('.workbook-sheet-tabs__scroll[aria-disabled="true"]')).toHaveLength(4);
  });

  test("shows count alone for a multi-cell text selection", async () => {
    const wrapper = mount(WorkbookStatusBar, {
      global: { plugins: [await createAppI18nAsync("en-US")] },
      props: {
        ...createStatusBarActions(),
        sheets: [createSheet("Sheet1", "sheet-1")],
        activeSheetId: "sheet-1",
        selectionSummary: {
          average: 0,
          count: 2,
          maximum: 0,
          minimum: 0,
          numericCount: 0,
          selectedCellCount: 2,
          sum: 0,
        },
      },
    });

    const summary = wrapper.get("[data-selection-summary]").text();
    expect(summary).toContain("Count=2");
    expect(summary).not.toContain("Average=");
    expect(summary).not.toContain("Sum=");
  });

  test("configures displayed statistics and persists the selection", async () => {
    const wrapper = await mountStatusBar();

    await wrapper.get("[data-status-bar-settings-trigger]").trigger("click");
    const menu = new DOMWrapper(document.body).get("[data-status-bar-settings-menu]");
    expect(menu.get('[data-status-bar-statistic="average"]').attributes("aria-checked")).toBe(
      "true",
    );
    expect(menu.get('[data-status-bar-statistic="minimum"]').attributes("aria-checked")).toBe(
      "false",
    );

    await menu.get('[data-status-bar-statistic="minimum"]').trigger("click");
    await menu.get('[data-status-bar-statistic="average"]').trigger("click");
    await menu.get('[data-status-bar-number-format="thousands"]').trigger("click");

    const summary = wrapper.get("[data-selection-summary]").text();
    expect(summary).toContain("Minimum=10");
    expect(summary).not.toContain("Average=");
    expect(localStorage.getItem(STATUS_BAR_SETTINGS_STORAGE_KEY)).toContain('"minimum":true');
    expect(localStorage.getItem(STATUS_BAR_SETTINGS_STORAGE_KEY)).toContain(
      '"numberFormat":"thousands"',
    );

    await menu.get('[data-status-bar-number-format="thousands"]').trigger("click");
    expect(menu.get('[data-status-bar-number-format="thousands"]').attributes("aria-checked")).toBe(
      "false",
    );
    expect(localStorage.getItem(STATUS_BAR_SETTINGS_STORAGE_KEY)).toContain(
      '"numberFormat":"none"',
    );
  });
});
