import { DOMWrapper, mount } from "@vue/test-utils";
import { beforeAll, describe, expect, test, vi } from "vitest";
import DataToolbar from "../../../../modules/data-tools/components/DataToolbar.vue";
import { createAppI18n, loadLocaleMessages } from "../../../../shared/i18n";

function createToolbarActions() {
  return {
    sort: vi.fn(),
    openSort: vi.fn(),
    openGoalSeek: vi.fn(),
    openPlanning: vi.fn(),
    openDataTable: vi.fn(),
    openDataProofreading: vi.fn(),
    toggleFilter: vi.fn(),
    openAdvancedFilter: vi.fn(),
    clearFilter: vi.fn(),
    reapplyFilter: vi.fn(),
    openTextToColumns: vi.fn(),
    openRemoveDuplicates: vi.fn(),
    openDuplicateValues: vi.fn(),
    openConsolidate: vi.fn(),
    openLookupFill: vi.fn(),
    openComparison: vi.fn(),
    clearDuplicateHighlights: vi.fn(),
    clearDuplicateRejections: vi.fn(),
    openValidation: vi.fn(),
    openDropdownList: vi.fn(),
    openFillSeries: vi.fn(),
    fillCurrentDate: vi.fn(),
    openFillBlanks: vi.fn(),
    openFillText: vi.fn(),
    openFillNumberSequence: vi.fn(),
    openFillRank: vi.fn(),
    flashFill: vi.fn(),
    group: vi.fn(),
    ungroup: vi.fn(),
    clearOutline: vi.fn(),
    openSubtotal: vi.fn(),
    setGroupsCollapsed: vi.fn(),
  };
}

beforeAll(async () => {
  await loadLocaleMessages("en-US");
});

const capabilities = {
  sort: true,
  split: true,
  removeDuplicates: true,
  subtotal: true,
  ungroupRows: true,
  ungroupColumns: true,
  clearOutline: true,
  expand: true,
  collapse: true,
  clearFilter: true,
  reapplyFilter: true,
};
describe("DataToolbar", () => {
  test("opens both simulation tools and proofreading through their concrete controls", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    try {
      await wrapper.get('[data-data-action="simulation"]').trigger("click");
      await new DOMWrapper(document.body)
        .get('[data-data-simulation="goal-seek"]')
        .trigger("click");
      expect(wrapper.props("actions").openGoalSeek).toHaveBeenCalledExactlyOnceWith();
      await wrapper.get('[data-data-action="simulation"]').trigger("click");
      await new DOMWrapper(document.body).get('[data-data-simulation="planning"]').trigger("click");
      expect(wrapper.props("actions").openPlanning).toHaveBeenCalledExactlyOnceWith();
      await wrapper.get('[data-data-action="proofreading"]').trigger("click");
      expect(wrapper.props("actions").openDataProofreading).toHaveBeenCalledExactlyOnceWith();
      await wrapper.setProps({ disabled: true, comparisonDisabled: false });
      expect(wrapper.get('[data-data-action="simulation"]').attributes("aria-disabled")).toBe(
        "true",
      );
      expect(wrapper.get('[data-data-action="proofreading"]').attributes("aria-disabled")).toBe(
        "false",
      );
    } finally {
      wrapper.unmount();
    }
  });

  test("opens the list shortcut independently of general validation", async () => {
    const wrapper = mount(DataToolbar, {
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    await wrapper.get('[data-data-action="dropdown-list"]').trigger("click");
    expect(wrapper.props("actions").openDropdownList).toHaveBeenCalledExactlyOnceWith();
    expect(wrapper.props("actions").openValidation).not.toHaveBeenCalled();
    await wrapper.setProps({ disabled: true });
    expect(wrapper.get('[data-data-action="dropdown-list"]').attributes("aria-disabled")).toBe(
      "true",
    );
    wrapper.unmount();
  });

  test.each(["down", "right", "up", "left"])(
    "dispatches %s fill and dismisses the menu",
    async (direction) => {
      const wrapper = mount(DataToolbar, {
        attachTo: document.body,
        global: { plugins: [createAppI18n("en-US")] },
        props: {
          actions: createToolbarActions(),
          errorCheckOptions: vi.fn(),
          fill: vi.fn(),
          capabilities,
          canFillRows: true,
          canFillColumns: true,
        },
      });
      await wrapper.get('[data-data-action="fill"]').trigger("click");
      await new DOMWrapper(document.body).get(`[data-data-fill="${direction}"]`).trigger("click");
      expect(wrapper.props("fill")).toHaveBeenCalledExactlyOnceWith(direction);
      expect(new DOMWrapper(document.body).find('[data-data-fill="down"]').exists()).toBe(false);
      wrapper.unmount();
    },
  );

  test("disables unavailable fill axes while keeping additional tools available", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
        canFillRows: true,
      },
    });
    await wrapper.get('[data-data-action="fill"]').trigger("click");
    const right = new DOMWrapper(document.body).get('[data-data-fill="right"]');
    expect(right.attributes("aria-disabled")).toBe("true");
    await right.trigger("click");
    expect(wrapper.props("fill")).not.toHaveBeenCalled();
    await wrapper.setProps({ canFillRows: false });
    expect(wrapper.get('[data-data-action="fill"]').attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  test.each([
    ["series", "openFillSeries", undefined],
    ["current-date", "fillCurrentDate", "yyyy年m月d日"],
    ["blanks", "openFillBlanks", undefined],
    ["insert-text", "openFillText", "start"],
    ["flash-fill", "flashFill", undefined],
  ] as const)("opens %s for a single cell", async (action, event, payload) => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    await wrapper.get('[data-data-action="fill"]').trigger("click");
    await new DOMWrapper(document.body).get(`[data-data-fill="${action}"]`).trigger("click");
    if (action === "current-date") {
      await new DOMWrapper(document.body)
        .get('[data-data-fill="date-format-chinese"]')
        .trigger("click");
    }
    if (action === "insert-text") {
      await new DOMWrapper(document.body)
        .get('[data-data-fill="insert-at-start"]')
        .trigger("click");
    }
    expect(vi.mocked(wrapper.props("actions")[event]).mock.calls).toEqual(
      payload === undefined ? [[]] : [[payload]],
    );
    expect(new DOMWrapper(document.body).find('[data-data-fill="series"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test("opens and closes the Group menu after selecting columns", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    expect(new DOMWrapper(document.body).find('[data-data-group="columns"]').exists()).toBe(false);
    await wrapper.get('[data-data-action="group"]').trigger("click");
    const item = new DOMWrapper(document.body).get('[data-data-group="columns"]');
    await item.trigger("click");
    expect(wrapper.props("actions").group).toHaveBeenCalledExactlyOnceWith("columns");
    expect(new DOMWrapper(document.body).find('[data-data-group="columns"]').exists()).toBe(false);
    wrapper.unmount();
  });
  test("keeps Clear Outline available when the selection cannot be ungrouped", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities: { ...capabilities, ungroupRows: false, ungroupColumns: false },
      },
    });
    await wrapper.get('[data-data-action="ungroup"]').trigger("click");
    const menu = new DOMWrapper(document.body);
    expect(menu.get("[data-data-ungroup]").attributes("aria-disabled")).toBe("true");
    await menu.get("[data-data-clear-outline]").trigger("click");
    expect(wrapper.props("actions").clearOutline).toHaveBeenCalledExactlyOnceWith();
    wrapper.unmount();
  });

  test("opens Ungroup selection and forwards the chosen axis", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    await wrapper.get('[data-data-action="ungroup"]').trigger("click");
    await new DOMWrapper(document.body).get("[data-data-ungroup]").trigger("click");
    expect(new DOMWrapper(document.body).get(".outline-ungroup-dialog").text()).toContain(
      "Select what to ungroup",
    );
    await wrapper.findComponent({ name: "OutlineUngroupDialog" }).vm.$emit("confirm", "columns");
    expect(wrapper.props("actions").ungroup).toHaveBeenCalledExactlyOnceWith("columns");
    wrapper.unmount();
  });
  test("opens the Filter split menu and forwards Advanced Filter", async () => {
    const wrapper = mount(DataToolbar, {
      attachTo: document.body,
      global: { plugins: [createAppI18n("en-US")] },
      props: {
        actions: createToolbarActions(),
        errorCheckOptions: vi.fn(),
        fill: vi.fn(),
        capabilities,
      },
    });
    await wrapper.get('[data-data-action="filter"] [data-ribbon-split-menu]').trigger("click");
    await new DOMWrapper(document.body).get('[data-data-filter="advanced"]').trigger("click");
    expect(wrapper.props("actions").openAdvancedFilter).toHaveBeenCalledExactlyOnceWith();
    wrapper.unmount();
  });
});
