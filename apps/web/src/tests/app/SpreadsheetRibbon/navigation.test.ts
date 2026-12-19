import { mount, type VueWrapper } from "@vue/test-utils";
import { h, nextTick, ref } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import SpreadsheetRibbon from "../../../app/SpreadsheetRibbon.vue";
import type {
  RibbonCategory,
  RibbonNavigationProps,
} from "../../../app/composables/useRibbonNavigation";
import { createAppI18n } from "../../../shared/i18n";

const mounted: VueWrapper[] = [];
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
});

function mountRibbon(props: RibbonNavigationProps = {}) {
  const wrapper = mount(SpreadsheetRibbon, {
    attachTo: document.body,
    props,
    global: { plugins: [createAppI18n("en-US")] },
    slots: {
      "review-tools": ({ openProofreading }: { openProofreading: () => void }) =>
        h("button", { type: "button", "data-open-proofreading": "", onClick: openProofreading }),
      "proofreading-tools": ({ close }: { close: () => void }) =>
        h("button", { type: "button", "data-close-proofreading": "", onClick: close }),
    },
  });
  mounted.push(wrapper);
  return wrapper;
}

function tab(wrapper: VueWrapper, category: RibbonCategory) {
  return wrapper.get<HTMLButtonElement>(`[data-ribbon-category="${category}"]`);
}

function expectSelectedTab(wrapper: VueWrapper, category: RibbonCategory) {
  const selected = tab(wrapper, category);
  const panel = wrapper.get('[role="tabpanel"]');
  expect(selected.attributes("aria-selected")).toBe("true");
  expect(selected.attributes("tabindex")).toBe("0");
  expect(wrapper.findAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
  expect(selected.attributes("aria-controls")).toBe(panel.attributes("id"));
  expect(panel.attributes("aria-labelledby")).toBe(selected.attributes("id"));
  return selected.element;
}

describe("SpreadsheetRibbon tab navigation", () => {
  test("keeps every category reachable from compact controls without changing layouts", async () => {
    const compact = ref(true);
    const wrapper = mount(
      {
        setup: () => () =>
          h(
            SpreadsheetRibbon,
            { hasTable: true },
            {
              ...(compact.value ? { "quick-actions": () => h("span", "Quick tools") } : {}),
              "data-tools": () => h("span", "Filter values"),
            },
          ),
      },
      { attachTo: document.body, global: { plugins: [createAppI18n("en-US")] } },
    );
    mounted.push(wrapper);
    const toggle = wrapper.get<HTMLButtonElement>("[data-ribbon-expand]");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false);
    toggle.element.focus();
    await toggle.trigger("click");
    expect(document.activeElement).toBe(toggle.element);
    expect(toggle.attributes("aria-controls")).toBe(
      wrapper.get('[role="tabpanel"]').attributes("id"),
    );
    for (const category of ["insert", "review", "view", "table", "data"] as const) {
      await tab(wrapper, category).trigger("click");
      expectSelectedTab(wrapper, category);
    }
    expect(wrapper.text()).toContain("Filter values");
    await toggle.trigger("click");
    expect(wrapper.text()).toContain("Quick tools");
    expect(wrapper.find('[role="tabpanel"]').exists()).toBe(false);
    await toggle.trigger("click");
    expectSelectedTab(wrapper, "data");
    compact.value = false;
    await nextTick();
    expect(wrapper.find("[data-ribbon-expand]").exists()).toBe(false);
    expectSelectedTab(wrapper, "data");
    compact.value = true;
    await nextTick();
    expect(wrapper.text()).toContain("Quick tools");
  });

  test("prefetches once without mounting the formulas panel until selected", async () => {
    const prefetchFormulas = vi.fn();
    const formulas = vi.fn(() => h("div", { "data-formulas-panel": "" }));
    const wrapper = mount(SpreadsheetRibbon, {
      props: { prefetchFormulas },
      global: { plugins: [createAppI18n("en-US")] },
      slots: { "formulas-tools": formulas },
    });
    mounted.push(wrapper);
    const button = tab(wrapper, "formulas");
    await button.trigger("pointerenter");
    await button.trigger("pointerenter");
    expect(prefetchFormulas).toHaveBeenCalledTimes(1);
    expect(formulas).not.toHaveBeenCalled();
    await button.trigger("click");
    expect(wrapper.find("[data-formulas-panel]").exists()).toBe(true);
    await tab(wrapper, "home").trigger("click");
    expect(wrapper.find("[data-formulas-panel]").exists()).toBe(false);
  });

  test("restores Review when a picture selection closes proofreading", async () => {
    const wrapper = mountRibbon();
    await tab(wrapper, "review").trigger("click");
    await wrapper.get("[data-open-proofreading]").trigger("click");
    await nextTick();
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "proofreading"));

    await wrapper.setProps({ hasImage: true });
    expectSelectedTab(wrapper, "image");
    expect(wrapper.find('[data-ribbon-category="proofreading"]').exists()).toBe(false);

    await wrapper.setProps({ hasImage: false });
    expectSelectedTab(wrapper, "review");
    expect(wrapper.find("[data-open-proofreading]").exists()).toBe(true);

    await wrapper.get("[data-open-proofreading]").trigger("click");
    await wrapper.get("[data-close-proofreading]").trigger("click");
    await nextTick();
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "review"));
  });

  test("uses the order of visible buttons for Arrow, Home and End keys", async () => {
    const wrapper = mountRibbon();
    const tabList = wrapper.get('[role="tablist"]');
    const insert = tab(wrapper, "insert").element;
    tabList.element.insertBefore(tab(wrapper, "view").element, insert);

    await tab(wrapper, "home").trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "view"));
    await tab(wrapper, "view").trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "insert"));
    await tab(wrapper, "insert").trigger("keydown", { key: "Home" });
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "home"));
    await tab(wrapper, "home").trigger("keydown", { key: "End" });
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "review"));
    await tab(wrapper, "review").trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "home"));
  });

  test("keeps the shape text tab active when the editing guard rejects navigation", async () => {
    const beforeShapeContextChange = vi.fn(() => false);
    const wrapper = mountRibbon({
      hasShape: true,
      hasShapeText: true,
      shapeTextSessionId: 1,
      beforeShapeContextChange,
    });
    const shapeText = tab(wrapper, "shape-text");
    shapeText.element.focus();

    await tab(wrapper, "shape").trigger("click");
    await shapeText.trigger("keydown", { key: "Home" });
    expect(beforeShapeContextChange).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "shape-text"));

    beforeShapeContextChange.mockReturnValue(true);
    await shapeText.trigger("keydown", { key: "Home" });
    expect(beforeShapeContextChange).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(expectSelectedTab(wrapper, "home"));
  });
});
