import { mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { Button } from "tdesign-vue-next/es/button";
import { Checkbox } from "tdesign-vue-next/es/checkbox";
import { Dialog } from "tdesign-vue-next/es/dialog";
import { emptyDashboard } from "@sheetcraft/core/dashboard";
import {
  createSheet,
  createWorkbook,
  createWorkbookEvaluator,
  insertSheet,
} from "@sheetcraft/core/workbook";
import DashboardPanel from "../../../modules/dashboards/DashboardPanel.vue";
import {
  readDashboardPreferences,
  writeDashboardPreferences,
} from "../../../modules/dashboards/dashboard-preferences";
import { createAppI18n } from "../../../shared/i18n";

const wrappers: VueWrapper[] = [];

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", createMemoryStorage());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("DashboardPanel settings", () => {
  test("persists snapshot and skipCreate toggles from the Settings dialog", async () => {
    writeDashboardPreferences({ skipCreate: true, defaultSnapshot: true });
    const workbook = createWorkbook({ id: "dash-panel", sheetId: "data" });
    const sheet = createSheet("Board", "board-1");
    sheet.dashboard = { ...emptyDashboard(), snapshot: true };
    insertSheet(workbook, sheet);
    const update = vi.fn(() => true);

    const wrapper = mount(DashboardPanel, {
      attachTo: document.body,
      props: {
        sheet,
        workbook,
        revision: 1,
        evaluator: createWorkbookEvaluator(workbook, sheet.id),
        disabled: false,
        canUndo: false,
        canRedo: false,
        update,
      },
      global: { plugins: [createAppI18n("en-US")] },
    });
    wrappers.push(wrapper);

    const settingsBtn = wrapper
      .findAllComponents(Button)
      .find((btn) => btn.text().includes("Settings"))!;
    await settingsBtn.trigger("click");
    await nextTick();

    const checkboxes = wrapper.findAllComponents(Checkbox);
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]!.props("modelValue")).toBe(true);
    expect(checkboxes[1]!.props("modelValue")).toBe(true);

    checkboxes[0]!.vm.$emit("update:modelValue", false);
    checkboxes[1]!.vm.$emit("update:modelValue", false);
    await nextTick();

    wrapper.getComponent(Dialog).vm.$emit("confirm");
    await nextTick();

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ snapshot: false }));
    expect(readDashboardPreferences()).toEqual({ skipCreate: false, defaultSnapshot: false });
  });
});
