import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { FILTER_DATE_PERIODS, createFilterDatePeriodCondition } from "@sheetcraft/core/workbook";
import FilterColumnPanel from "../../../../modules/data-tools/components/FilterColumnPanel.vue";
import FilterDatePeriodDialog from "../../../../modules/data-tools/components/FilterDatePeriodDialog.vue";
import { createAppI18n, loadLocaleMessages } from "../../../../shared/i18n";
import { readFilterPanelSettings } from "../../../../shared/filter/filter-panel-settings";

beforeAll(async () => {
  await Promise.all([loadLocaleMessages("en-US"), loadLocaleMessages("zh-CN")]);
});

afterEach(() => vi.useRealTimers());

describe("column relative date periods", () => {
  test.each([
    ["en-US", "Date filters", "Relative dates…", "This month"],
    ["zh-CN", "日期筛选", "相对日期…", "本月"],
  ] as const)(
    "shows the applied period and selects a new one from the %s menu",
    async (locale, menuLabel, actionLabel, periodLabel) => {
      const now = new Date(2026, 11, 20);
      const settings = { ...readFilterPanelSettings(), showCriteria: true };
      vi.setSystemTime(now);
      const wrapper = mount(FilterColumnPanel, {
        attachTo: document.body,
        global: { plugins: [createAppI18n(locale)] },
        props: {
          visible: true,
          columnLabel: "Date (A)",
          values: [],
          appliedKeys: [],
          criteria: createFilterDatePeriodCondition("thisMonth", now, "1904"),
          dateSystem: "1904",
          preferredKind: "date",
          hasCriteria: true,
          canSort: true,
          settings,
          sortActions: {
            sortFilterColumn: vi.fn(),
            openFilterSort: vi.fn(),
            sortFilterColumnColor: vi.fn(),
          },
        },
      });
      try {
        const body = new DOMWrapper(document.body);
        expect(body.get(".filter-column-panel__criteria").text()).toContain(periodLabel);
        await body.get(`[aria-label="${menuLabel}"]`).trigger("click");
        const action = body.get('[data-filter-condition-action="date-period"]');
        expect(action.text()).toBe(actionLabel);
        await action.trigger("keydown", { key: "Enter" });

        const dialog = wrapper.getComponent(FilterDatePeriodDialog);
        const select = dialog.getComponent({ name: "TSelect" });
        expect(select.props("modelValue")).toBe("thisMonth");
        expect(select.props("options").map((entry: { value: string }) => entry.value)).toEqual(
          FILTER_DATE_PERIODS,
        );
        select.vm.$emit("update:modelValue", "nextMonth");
        await wrapper.vm.$nextTick();
        dialog.getComponent({ name: "TDialog" }).vm.$emit("confirm");
        expect(wrapper.emitted("apply")).toEqual([
          [
            {
              allowMergedCells: settings.allowMergedCells,
              includedKeys: [],
              criteria: createFilterDatePeriodCondition("nextMonth", now, "1904"),
            },
          ],
        ]);
      } finally {
        wrapper.unmount();
      }
    },
  );
});
