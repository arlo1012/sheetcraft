import { describe, expect, test, vi } from "vitest";
import { loadAppMessages } from "../../../app/i18n/catalog";
import type { AppLocale } from "../../../shared/i18n";

describe("application dictionary loading without pre-seeded messages", () => {
  test("loads one locale on boot, shares concurrent requests and retries failed chunks", async () => {
    vi.resetModules();
    const { createAppI18nAsync, loadLocaleMessages } = await import("../../../shared/i18n");
    const loader = vi.fn((locale: AppLocale) => loadAppMessages(locale));
    const originalLang = document.documentElement.lang;
    try {
      const app = await createAppI18nAsync("zh-CN", loader);
      expect(app.global.t("common.ok")).toBe("确定");
      expect(app.global.t("chart.defaultTitle")).toBe("图表标题");
      expect(loader.mock.calls).toEqual([["zh-CN"]]);

      loader.mockRejectedValueOnce(new Error("chunk unavailable"));
      await expect(loadLocaleMessages("en-US")).rejects.toThrow("chunk unavailable");
      const [first, second] = await Promise.all([
        loadLocaleMessages("en-US"),
        loadLocaleMessages("en-US"),
      ]);
      expect(first).toBe(second);
      expect(first.common.ok).toBe("OK");
      expect(await loadLocaleMessages("zh-CN")).toHaveProperty("common.ok", "确定");
      expect(loader.mock.calls).toEqual([["zh-CN"], ["en-US"], ["en-US"]]);
    } finally {
      document.documentElement.lang = originalLang;
    }
  });
});
