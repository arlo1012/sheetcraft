import { beforeEach, describe, expect, test } from "vitest";
import { createSheet, createWorkbook } from "@sheetcraft/core/workbook";
import {
  applySheetDefaultsToWorkbook,
  getDynamicRowHeaderWidth,
  getSheetDefaultsConfig,
  isUntouchedBlankSheet,
  SHEET_DEFAULTS_PRESETS,
  SHEET_DEFAULTS_STORAGE_KEY,
  useSheetDefaults,
} from "../../shared/workbook/sheet-defaults";

describe("configurable sheet defaults", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SHEET_DEFAULTS_STORAGE_KEY);
    useSheetDefaults().resetDefaults();
  });

  test("defaults to WPS preset (72x22, middle align, 36px base row header, 24px col header)", () => {
    expect(getSheetDefaultsConfig()).toEqual(SHEET_DEFAULTS_PRESETS.wps);
    expect(SHEET_DEFAULTS_PRESETS.wps).toMatchObject({
      preset: "wps",
      defaultColumnWidth: 72,
      defaultRowHeight: 22,
      defaultVerticalAlign: "middle",
      rowHeaderBaseWidth: 36,
      rowHeaderDigitStep: 7,
      columnHeaderHeight: 24,
    });
  });

  test("persists preset switching, partial overrides, and recovers from corrupt storage", () => {
    const defaults = useSheetDefaults();
    defaults.setPreset("excel");
    expect(defaults.config.value.defaultColumnWidth).toBe(64);
    expect(defaults.config.value.defaultRowHeight).toBe(20);
    expect(defaults.config.value.defaultVerticalAlign).toBe("bottom");
    expect(getSheetDefaultsConfig().preset).toBe("excel");

    defaults.updateConfig({ defaultRowHeight: 26, columnHeaderHeight: 28 });
    expect(getSheetDefaultsConfig().defaultRowHeight).toBe(26);
    expect(getSheetDefaultsConfig().columnHeaderHeight).toBe(28);

    window.localStorage.setItem(SHEET_DEFAULTS_STORAGE_KEY, "{not-valid-json");
    expect(getSheetDefaultsConfig()).toEqual(SHEET_DEFAULTS_PRESETS.wps);

    defaults.resetDefaults();
    expect(defaults.config.value).toEqual(SHEET_DEFAULTS_PRESETS.wps);
    expect(window.localStorage.getItem(SHEET_DEFAULTS_STORAGE_KEY)).toBeNull();
  });

  test("widens row header dynamically for 4+ digit row numbers", () => {
    expect(getDynamicRowHeaderWidth(1)).toBe(36);
    expect(getDynamicRowHeaderWidth(999)).toBe(36);
    expect(getDynamicRowHeaderWidth(1000)).toBe(43);
    expect(getDynamicRowHeaderWidth(10000)).toBe(50);
    expect(getDynamicRowHeaderWidth(100000)).toBe(57);
    expect(getDynamicRowHeaderWidth(1000000)).toBe(64);
  });

  test("applies configured defaults to workbooks and detects untouched blank sheets", () => {
    const workbook = createWorkbook({ id: "wb-defaults", sheetId: "sheet-1" });
    const sheet = workbook.sheets.get("sheet-1")!;
    expect(isUntouchedBlankSheet(sheet)).toBe(true);

    applySheetDefaultsToWorkbook(workbook, SHEET_DEFAULTS_PRESETS.wps);
    expect(sheet.defaultColumnWidth).toBe(72);
    expect(sheet.defaultRowHeight).toBe(22);
    expect(isUntouchedBlankSheet(sheet)).toBe(false);

    const custom = createSheet("Custom", "sheet-2");
    custom.cells.set("0:0", { content: { kind: "literal", value: "keep" } });
    expect(isUntouchedBlankSheet(custom)).toBe(false);
  });
});
