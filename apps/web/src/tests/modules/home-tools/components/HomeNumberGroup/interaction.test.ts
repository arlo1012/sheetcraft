import { mockHomeToolActions } from "../../home-tool-actions";
import { DOMWrapper, mount } from "@vue/test-utils";
import { afterEach, describe, expect, test } from "vitest";
import HomeNumberGroup from "../../../../../modules/home-tools/components/HomeNumberGroup.vue";
import type { CellNumberFormat } from "@sheetcraft/core/style";
import { createDefaultSelectionCellStyleState } from "@sheetcraft/core/style-state";
import { createAppI18n, type AppLocale } from "../../../../../shared/i18n";

const wrappers: ReturnType<typeof mount>[] = [];

function mountNumberGroup(
  locale: AppLocale = "en-US",
  mixed = false,
  value: CellNumberFormat | undefined = mixed ? { kind: "number", fractionDigits: 2 } : undefined,
) {
  const state = createDefaultSelectionCellStyleState();
  state.numberFormat = {
    value,
    mixed,
  };
  const { actions, provide } = mockHomeToolActions();
  const wrapper = mount(HomeNumberGroup, {
    attachTo: document.body,
    global: { provide, plugins: [createAppI18n(locale)] },
    props: { state, disabled: false },
  });
  wrappers.push(wrapper);
  return Object.assign(wrapper, { actions });
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

describe("HomeNumberGroup", () => {
  test("offers currency and accounting from the split menu", async () => {
    const wrapper = mountNumberGroup("zh-CN");
    expect(wrapper.get('[data-ribbon-action="percent-format"]').attributes("aria-label")).toBe(
      "百分比",
    );
    await wrapper
      .get('[data-ribbon-action="currency-format"] [data-ribbon-split-menu]')
      .trigger("click");
    const menu = new DOMWrapper(document.body);
    expect(menu.get('[data-currency-format="currency"]').text()).toBe("货币");
    expect(menu.get('[data-currency-format="accounting"]').text()).toBe("会计专用");
    await menu.get('[data-currency-format="accounting"]').trigger("click");
    expect(wrapper.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "accounting", currency: "CNY", fractionDigits: 2 } }],
    ]);
    expect(document.body.querySelector('[data-currency-format="accounting"]')).toBeNull();
  });

  test("repeats the last currency choice after changing the selection", async () => {
    const wrapper = mountNumberGroup();
    const arrow = wrapper.get('[data-ribbon-action="currency-format"] [data-ribbon-split-menu]');
    const main = wrapper.get('[data-ribbon-action="currency-format"] [data-ribbon-split-main]');
    await arrow.trigger("click");
    await new DOMWrapper(document.body).get('[data-currency-format="accounting"]').trigger("click");
    await wrapper.setProps({ state: createDefaultSelectionCellStyleState() });
    expect(main.attributes("aria-label")).toBe("Accounting");
    expect(main.find(".lucide-calculator").exists()).toBe(true);
    await main.trigger("click");
    expect(wrapper.actions.format.applyCellStyle.mock.calls.at(-1)).toEqual([
      { numberFormat: { kind: "accounting", currency: "USD", fractionDigits: 2 } },
    ]);
    await arrow.trigger("click");
    await new DOMWrapper(document.body).get('[data-currency-format="currency"]').trigger("click");
    expect(main.attributes("aria-label")).toBe("Currency");
    expect(main.find(".lucide-coins").exists()).toBe(true);
    await main.trigger("click");
    expect(wrapper.actions.format.applyCellStyle.mock.calls.at(-1)).toEqual([
      { numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 } },
    ]);
  });

  test("applies thousands grouping and preserves existing number precision", async () => {
    const general = mountNumberGroup();
    await general.get('[data-ribbon-action="thousands-separator"]').trigger("click");
    expect(general.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "number", fractionDigits: 2, useGrouping: true } }],
    ]);
    const number = mountNumberGroup("en-US", false, {
      kind: "number",
      fractionDigits: 0,
      negativeStyle: "parentheses",
    });
    await number.get('[data-ribbon-action="thousands-separator"]').trigger("click");
    expect(number.actions.format.applyCellStyle.mock.calls).toEqual([
      [
        {
          numberFormat: {
            kind: "number",
            fractionDigits: 0,
            negativeStyle: "parentheses",
            useGrouping: true,
          },
        },
      ],
    ]);
    await number.setProps({ disabled: true });
    await number.get('[data-ribbon-action="thousands-separator"]').trigger("click");
    expect(number.actions.format.applyCellStyle).toHaveBeenCalledTimes(1);
  });

  test("applies each format from the accessible format menu", async () => {
    const wrapper = mountNumberGroup();

    await wrapper.get("[data-number-format-trigger]").trigger("click");
    const menu = new DOMWrapper(document.body).get('ul[aria-label="Number format"]');
    expect(menu.findAll("[data-number-format-option]")).toHaveLength(11);
    expect(menu.findAll('[role="menuitemradio"]')).toHaveLength(11);
    expect(menu.find('[role="radio"], input[type="radio"], .t-radio').exists()).toBe(false);
    for (const option of menu.findAll("[data-number-format-option]")) {
      expect(option.find("svg").exists()).toBe(true);
    }
    expect(menu.get('[data-number-format-option="currency"] .lucide-coins')).toBeTruthy();
    expect(menu.get('[data-number-format-option="accounting"] .lucide-calculator')).toBeTruthy();
    expect(menu.get('[data-number-format-option="general"]').attributes("aria-checked")).toBe(
      "true",
    );

    await menu.get('[data-number-format-option="number"]').trigger("click");
    expect(wrapper.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "number", fractionDigits: 2 } }],
    ]);
  });

  test("opens at the last option from ArrowUp and returns focus on Escape", async () => {
    const wrapper = mountNumberGroup();
    const trigger = wrapper.get<HTMLElement>("[data-number-format-trigger]");
    trigger.element.focus();

    await trigger.trigger("keydown", { key: "ArrowUp" });
    const more = new DOMWrapper(document.body).get<HTMLElement>("[data-number-format-more]");
    expect(document.activeElement).toBe(more.element);

    await more.trigger("keydown", { key: "Escape" });
    expect(document.activeElement).toBe(trigger.element);
  });

  test("uses locale-derived currency defaults without making mixed selections look uniform", async () => {
    const english = mountNumberGroup("en-US", true);
    const chinese = mountNumberGroup("zh-CN");
    const existingCurrency = mountNumberGroup("en-US", false, {
      kind: "currency",
      currency: "CNY",
      fractionDigits: 4,
    });

    expect(english.get("[data-number-format-trigger]").attributes("aria-label")).toBe(
      "Number format, mixed",
    );
    await english
      .get('[data-ribbon-action="currency-format"] [data-ribbon-split-main]')
      .trigger("click");
    await chinese
      .get('[data-ribbon-action="currency-format"] [data-ribbon-split-main]')
      .trigger("click");
    await existingCurrency
      .get('[data-ribbon-action="currency-format"] [data-ribbon-split-main]')
      .trigger("click");

    expect(english.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "currency", currency: "USD", fractionDigits: 2 } }],
    ]);
    expect(chinese.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "currency", currency: "CNY", fractionDigits: 2 } }],
    ]);
    expect(existingCurrency.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "currency", currency: "CNY", fractionDigits: 2 } }],
    ]);
  });

  test("exposes direct percent and decimal commands and respects disabled state", async () => {
    const wrapper = mountNumberGroup();
    await wrapper.get('[data-ribbon-action="percent-format"]').trigger("click");
    await wrapper.get('[data-ribbon-action="decrease-decimal"]').trigger("click");
    await wrapper.get('[data-ribbon-action="increase-decimal"]').trigger("click");

    expect(wrapper.actions.format.applyCellStyle.mock.calls).toEqual([
      [{ numberFormat: { kind: "percent", fractionDigits: 0 } }],
    ]);
    expect(wrapper.actions.format.adjustNumberFormatDecimals.mock.calls).toEqual([[-1], [1]]);

    await wrapper.setProps({ disabled: true });
    expect(wrapper.get("[data-number-format-trigger]").attributes("aria-disabled")).toBe("true");
    expect(wrapper.get('[data-ribbon-action="percent-format"]').attributes("aria-disabled")).toBe(
      "true",
    );
  });

  test("keeps format choices available for dates while disabling decimal adjustments", async () => {
    const wrapper = mountNumberGroup("en-US", false, { kind: "date", code: "yyyy-mm-dd" });

    expect(wrapper.get("[data-number-format-trigger]").attributes("aria-disabled")).toBe("false");
    expect(wrapper.get('[data-ribbon-action="percent-format"]').attributes("aria-disabled")).toBe(
      "false",
    );
    expect(wrapper.get('[data-ribbon-action="decrease-decimal"]').attributes("aria-disabled")).toBe(
      "true",
    );
    expect(wrapper.get('[data-ribbon-action="increase-decimal"]').attributes("aria-disabled")).toBe(
      "true",
    );

    await wrapper.get("[data-number-format-trigger]").trigger("click");
    expect(
      new DOMWrapper(document.body).find('[data-number-format-option="general"]').exists(),
    ).toBe(true);
  });
  test("forwards conversion and more-format actions, keeping conversion enabled for large selections", async () => {
    const wrapper = mountNumberGroup();
    await wrapper.get("[data-number-format-trigger]").trigger("click");
    await new DOMWrapper(document.body).get("[data-number-format-more]").trigger("click");
    expect(wrapper.actions.format.openCellFormat).toHaveBeenCalledExactlyOnceWith("number");

    await wrapper.setProps({ disabled: true, conversionDisabled: false });
    expect(wrapper.get("[data-number-format-trigger]").attributes("aria-disabled")).toBe("true");
    const trigger = wrapper.get<HTMLElement>('[data-ribbon-action="convert-number"]');
    expect(trigger.attributes("aria-disabled")).toBe("false");
    await trigger.trigger("keydown", { key: "ArrowUp" });
    const last = new DOMWrapper(document.body).get<HTMLElement>(
      '[data-number-conversion="number-to-text"]',
    );
    expect(document.activeElement).toBe(last.element);
    await last.trigger("click");
    expect(wrapper.actions.format.convertNumberType).toHaveBeenCalledExactlyOnceWith(
      "number-to-text",
    );
    expect(document.activeElement).toBe(trigger.element);

    await trigger.trigger("click");
    await wrapper.setProps({ conversionDisabled: true });
    expect(document.body.querySelector("[data-number-conversion]")).toBeNull();
    expect(trigger.attributes("aria-disabled")).toBe("true");
  });
});
