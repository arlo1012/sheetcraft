import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, describe, expect, test } from "vitest";
import FontFormatControls from "../../../../../modules/home-tools/components/FontFormatControls.vue";
import { createDefaultSelectionCellStyleState } from "@sheetcraft/core/style-state";
import { createAppI18n } from "../../../../../shared/i18n";

const wrappers: VueWrapper[] = [];

function mountControls(
  fontSize: { value: number | undefined; mixed: boolean } = { value: undefined, mixed: false },
) {
  const state = createDefaultSelectionCellStyleState();
  state.fontSize = fontSize;
  const wrapper = mount(FontFormatControls, {
    attachTo: document.body,
    props: { state, disabled: false },
    global: { plugins: [createAppI18n("en-US")] },
  });
  wrappers.push(wrapper);
  return wrapper;
}

function sizeMenu() {
  return new DOMWrapper(document.body).get(".font-format-field__menu");
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.innerHTML = "";
});

describe("font size in formatting controls", () => {
  test("commits fractional font sizes like 10.5 and 7.5 via Enter and blur, while rejecting invalid values", async () => {
    const wrapper = mountControls();
    const input = wrapper.get<HTMLInputElement>(".font-format-controls__size input");

    await input.setValue("10.5");
    await input.trigger("keydown", { key: "Enter", code: "Enter" });
    await flushPromises();
    expect(wrapper.emitted("applyStyle")).toEqual([[{ fontSize: 10.5 }]]);

    await input.setValue("7.5");
    await input.trigger("blur");
    await flushPromises();
    expect(wrapper.emitted("applyStyle")).toEqual([[{ fontSize: 10.5 }], [{ fontSize: 7.5 }]]);

    for (const invalid of ["0", "-1", "0.5", "NaN", "Infinity", "abc"]) {
      await input.setValue(invalid);
      await input.trigger("keydown", { key: "Enter", code: "Enter" });
      await flushPromises();
    }
    expect(wrapper.emitted("applyStyle")).toHaveLength(2);
    expect(input.element.value).toBe("13");
  });

  test("displays fractional size 10.5 in the combobox and sorted dropdown list", async () => {
    const wrapper = mountControls({ value: 10.5, mixed: false });
    const input = wrapper.get<HTMLInputElement>(".font-format-controls__size input");
    expect(input.element.value).toBe("10.5");

    await input.setValue("10.5");
    await input.trigger("keydown", { key: "Enter", code: "Enter" });
    await flushPromises();
    expect(wrapper.emitted("applyStyle")).toBeUndefined();

    await wrapper.get(".font-format-controls__size .font-format-field__arrow").trigger("click");
    await flushPromises();

    const items = sizeMenu().findAll('[role="menuitemradio"]');
    const labels = items.map((item) => item.text());
    const index10 = labels.indexOf("10");
    expect(index10).toBeGreaterThan(-1);
    expect(labels[index10 + 1]).toBe("10.5");
    expect(labels[index10 + 2]).toBe("11");

    const selected = items.find((item) => item.text() === "10.5")!;
    expect(selected.attributes("aria-checked")).toBe("true");

    await items.find((item) => item.text() === "13")!.trigger("click");
    await flushPromises();
    expect(wrapper.emitted("applyStyle")).toEqual([[{ fontSize: null }]]);
  });

  test("commits 10.5 from a mixed selection state", async () => {
    const wrapper = mountControls({ value: 10.5, mixed: true });
    const input = wrapper.get<HTMLInputElement>(".font-format-controls__size input");
    expect(input.element.value).toBe("");

    await input.setValue("10.5");
    await input.trigger("keydown", { key: "Enter", code: "Enter" });
    await flushPromises();
    expect(wrapper.emitted("applyStyle")).toEqual([[{ fontSize: 10.5 }]]);
  });
});
