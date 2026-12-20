import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createSheet } from "@sheetcraft/core/workbook";
import WorkbookSheetTabs from "../../../../../modules/workbook/components/WorkbookSheetTabs.vue";
import { createAppI18n } from "../../../../../shared/i18n";
import { createSheetTabActions } from "./fixture";

const mounted: Array<{ unmount(): void }> = [];

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

function mountTabs(compact: boolean) {
  const overview = createSheet("Overview", "overview");
  const archive = createSheet("Archive", "archive");
  archive.properties.hidden = true;
  const budget = createSheet("Budget", "budget");
  const actions = { ...createSheetTabActions(), selectGroup: vi.fn(), ungroup: vi.fn() };
  const wrapper = mount(WorkbookSheetTabs, {
    attachTo: document.body,
    global: { plugins: [createAppI18n("en-US")] },
    props: { actions, compact, sheets: [overview, archive, budget], activeSheetId: overview.id },
  });
  mounted.push(wrapper);
  return { wrapper, actions };
}

function menu() {
  return new DOMWrapper(document.body).get('[role="menu"]');
}

describe("compact sheet switching", () => {
  test("switches among visible sheets and retains search, grouping, and hidden sheets", async () => {
    const { wrapper, actions } = mountTabs(true);
    const previous = wrapper.get('[aria-label="Previous worksheet"]');
    const next = wrapper.get('[aria-label="Next worksheet"]');
    expect(wrapper.findAll('[role="tab"]').map((tab) => tab.text())).toEqual(["Overview"]);
    expect(previous.attributes("aria-disabled")).toBe("true");
    await next.trigger("click");
    expect(actions.select).toHaveBeenLastCalledWith("budget");
    await wrapper.setProps({ activeSheetId: "budget", groupedSheetIds: ["overview", "budget"] });
    expect(next.attributes("aria-disabled")).toBe("true");
    expect(wrapper.get('[role="tab"]').text()).toBe("Budget");
    expect(wrapper.get("[data-sheet-group-badge]").text()).toBe("Group (2)");
    await previous.trigger("click");
    expect(actions.select).toHaveBeenLastCalledWith("overview");
    await wrapper.get('[aria-label="Add sheet"]').trigger("click");
    expect(actions.add).toHaveBeenCalledOnce();

    const navigator = wrapper.get('[aria-label="All sheets"]');
    await navigator.trigger("click");
    const overview = menu().get('[data-workbook-sheet-id="overview"]');
    expect(overview.attributes("data-sheet-grouped")).toBe("true");
    await overview.trigger("click", { ctrlKey: true });
    expect(actions.selectGroup).toHaveBeenCalledWith("overview", {
      ctrlKey: true,
      shiftKey: false,
    });

    await navigator.trigger("click");
    await menu().get('input[type="search"]').setValue("arch");
    expect(menu().find('[data-workbook-sheet-id="overview"]').exists()).toBe(false);
    await menu().get('[data-workbook-hidden-sheet-id="archive"]').trigger("click");
    expect(actions.restore).toHaveBeenCalledWith("archive");
  });

  test("preserves the rename input, focus, and draft across both layout changes", async () => {
    const { wrapper, actions } = mountTabs(false);
    await wrapper.get('[title="Budget (double-click to rename)"]').trigger("dblclick");
    const input = wrapper.get<HTMLInputElement>('input[aria-label="Rename Budget"]');
    await input.setValue("Budget draft");

    await wrapper.setProps({ compact: true });
    expect(wrapper.get('input[aria-label="Rename Budget"]').element).toBe(input.element);
    expect(document.activeElement).toBe(input.element);
    expect(input.element.value).toBe("Budget draft");
    await wrapper.setProps({ compact: false });
    expect(wrapper.get('input[aria-label="Rename Budget"]').element).toBe(input.element);
    expect(document.activeElement).toBe(input.element);
    expect(actions.rename).not.toHaveBeenCalled();
    await input.trigger("keydown", { key: "Enter" });
    expect(actions.rename.mock.calls).toEqual([[{ sheetId: "budget", name: "Budget draft" }]]);
  });

  test("opens the existing actions menu and respects workbook structure protection", async () => {
    const { wrapper, actions } = mountTabs(true);
    const trigger = wrapper.get('[aria-label="Actions for Overview"]');
    await trigger.trigger("click");
    await menu().get('[data-sheet-tab-action="rename"]').trigger("click");
    expect(document.activeElement).toBe(wrapper.get('input[aria-label="Rename Overview"]').element);
    await wrapper.get('input[aria-label="Rename Overview"]').trigger("keydown", { key: "Escape" });

    await wrapper.setProps({ structureProtected: true });
    await wrapper.get('[aria-label="Add sheet"]').trigger("click");
    await trigger.trigger("click");
    const rename = menu().get('[data-sheet-tab-action="rename"]');
    expect(rename.attributes("aria-disabled")).toBe("true");
    await rename.trigger("click");
    expect(wrapper.find('input[aria-label="Rename Overview"]').exists()).toBe(false);
    expect(actions.add).not.toHaveBeenCalled();
    await menu().trigger("keydown", { key: "Escape" });
    expect(document.activeElement).toBe(trigger.element);

    await wrapper.get('[aria-label="All sheets"]').trigger("click");
    const hidden = menu().get('[data-workbook-hidden-sheet-id="archive"]');
    expect(hidden.attributes("aria-disabled")).toBe("true");
    await hidden.trigger("click");
    expect(actions.restore).not.toHaveBeenCalled();
  });
});
