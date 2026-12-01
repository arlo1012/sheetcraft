import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { describe, expect, test } from "vitest";
import { cellTextFontRevision } from "../../../shared/cell-text/text-metrics";
import {
  APP_LOCALE_STORAGE_KEY,
  createAppI18n,
  createAppI18nAsync,
  hasLoadedFormulaFunctionMessages,
  loadFormulaFunctionMessages,
  loadLocaleMessages,
  resolveInitialLocale,
  useAppI18n,
} from "../../../shared/i18n";

function collectLeafKeys(record: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...collectLeafKeys(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

describe("application locale resolution", () => {
  test("language changes invalidate native font metrics without repeating identical initialization", () => {
    const previous = document.documentElement.lang;
    const revision = cellTextFontRevision.value;
    try {
      document.documentElement.lang = "en-US";
      createAppI18n("zh-CN");
      expect(document.documentElement.lang).toBe("zh-CN");
      expect(cellTextFontRevision.value).toBe(revision + 1);
      createAppI18n("zh-CN");
      expect(cellTextFontRevision.value).toBe(revision + 1);
      createAppI18n("en-US");
      expect(cellTextFontRevision.value).toBe(revision + 2);
    } finally {
      document.documentElement.lang = previous;
    }
  });

  test("prefers a supported stored locale over browser languages", () => {
    expect(resolveInitialLocale({ storedLocale: "zh-CN", browserLocales: ["en-US"] })).toBe(
      "zh-CN",
    );
  });

  test("maps the first supported browser language when storage is invalid", () => {
    expect(
      resolveInitialLocale({ storedLocale: "invalid", browserLocales: ["fr-FR", "zh-Hans"] }),
    ).toBe("zh-CN");
  });

  test("falls back to English when no configured locale matches", () => {
    expect(resolveInitialLocale({ storedLocale: null, browserLocales: ["fr-FR"] })).toBe("en-US");
  });
});

describe("on-demand single-locale loading and key parity", () => {
  test("boot locale dictionaries keep 100% key parity, include common, and exclude formula catalog", async () => {
    const [enMessages, zhMessages] = await Promise.all([
      loadLocaleMessages("en-US"),
      loadLocaleMessages("zh-CN"),
    ]);

    expect(enMessages.common.ok).toBe("OK");
    expect(zhMessages.common.ok).toBe("确定");
    expect(enMessages.common.drawingTools).toBe("Drawing Tools");
    expect(zhMessages.common.drawingTools).toBe("绘图工具");
    expect("formulaFunctions" in enMessages).toBe(false);
    expect("formulaArguments" in enMessages).toBe(false);
    expect("formulaFunctions" in zhMessages).toBe(false);
    expect("formulaArguments" in zhMessages).toBe(false);
    expect("unavailableFeature" in enMessages.app).toBe(false);
    expect("insertChartTodo" in enMessages.dataTools.duplicates).toBe(false);

    const enKeys = collectLeafKeys(enMessages).sort();
    const zhKeys = collectLeafKeys(zhMessages).sort();
    expect(zhKeys).toEqual(enKeys);
  });

  test("createAppI18nAsync boots directly with the requested locale without cloning", async () => {
    const previous = document.documentElement.lang;
    try {
      const i18n = await createAppI18nAsync("zh-CN");
      const Harness = defineComponent({
        setup() {
          return useAppI18n();
        },
        template: "<div>{{ locale }}|{{ t('common.cancel') }}|{{ t('chart.defaultTitle') }}</div>",
      });
      const wrapper = mount(Harness, { global: { plugins: [i18n] } });
      expect(wrapper.text()).toBe("zh-CN|取消|图表标题");
      wrapper.unmount();
    } finally {
      document.documentElement.lang = previous;
    }
  });

  test("loadFormulaFunctionMessages merges formula docs on demand and setLocale keeps them synced", async () => {
    const previous = document.documentElement.lang;
    localStorage.removeItem(APP_LOCALE_STORAGE_KEY);
    try {
      const i18n = await createAppI18nAsync("en-US");
      const Harness = defineComponent({
        setup() {
          return useAppI18n();
        },
        template: "<div>{{ t('common.ok') }}|{{ t('formulaArguments.number1') }}</div>",
      });
      const wrapper = mount(Harness, { global: { plugins: [i18n] } });

      expect(wrapper.text()).toContain("OK|");

      await loadFormulaFunctionMessages("en-US");
      await wrapper.vm.$nextTick();
      expect(hasLoadedFormulaFunctionMessages("en-US")).toBe(true);
      expect(wrapper.text()).toBe("OK|number 1");
      expect(i18n.global.t("formulaFunctions.SUM.signature")).toMatch(/^SUM\(/);

      await wrapper.vm.setLocale("zh-CN");
      await wrapper.vm.$nextTick();
      expect(wrapper.vm.locale).toBe("zh-CN");
      expect(document.documentElement.lang).toBe("zh-CN");
      expect(localStorage.getItem(APP_LOCALE_STORAGE_KEY)).toBe("zh-CN");
      expect(hasLoadedFormulaFunctionMessages("zh-CN")).toBe(true);
      expect(wrapper.text()).toBe("确定|数值 1");

      wrapper.unmount();
    } finally {
      document.documentElement.lang = previous;
      localStorage.removeItem(APP_LOCALE_STORAGE_KEY);
    }
  });
});
